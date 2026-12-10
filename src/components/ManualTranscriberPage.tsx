import React, { Suspense, useState, useRef, useEffect, useMemo, forwardRef, useImperativeHandle } from 'react';
import { InstrumentalSceneMarker, KaraokeProject, KaraokeLine, KaraokeWord } from '../types/karaoke';
import {
  Sliders,
  Play,
  Pause,
  RotateCcw,
  Upload,
  Music,
  Check,
  CheckCircle2,
  Trash2,
  GripVertical,
  Volume2,
  ZoomIn,
  ZoomOut,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  Lock,
  HelpCircle,
  Clock,
  ChevronRight,
  ChevronLeft,
  FastForward,
  Repeat,
  Scissors,
  Split,
  Edit2,
  MoveHorizontal,
  X,
  Gauge,
  Eye,
  Maximize2,
  RefreshCw,
  Save,
  FolderOpen,
  Copy,
  Clipboard,
  Palette,
  AudioLines,
  Zap,
  Languages,
  Loader2,
  Pencil,
  AlertCircle,
  Globe,
  FileEdit,
  FileText,
  Youtube,
  Link2,
  MicOff,
} from 'lucide-react';
import {
  formatSeconds,
  recalculateAndCalibrateTimings,
  generateSyntheticPeaks,
  getAudioDurationAndPeaks,
  parseAudioFileName,
} from '../utils/audioHelpers';
import {
  segmentJapaneseText,
  offlineTranslateWord,
  ensureCompleteLyricReadings,
  classifyLineTokensEnglishVsRomaji,
  joinJapaneseTokensSmart,
} from '../utils/offlineJapaneseTranslator';
import { KanjiRubyText } from './KanjiRubyText';
import { countKanjiChars, sanitizeKanjiOnlyFurigana } from '../utils/japaneseRuby';
import * as wanakana from 'wanakana';
import {
  isSrtContent,
  parseSrt,
  srtCuesToKaraokeLines,
  srtToProject,
} from '../utils/srtParser';
import {
  isLrcContent,
  parseLrc,
  lrcToKaraokeLines,
  lrcToProject,
} from '../utils/lrcParser';
import {
  parseAnyTranscriptOrProjectFile,
  parsedCuesToKaraokeLines,
  parsedTranscriptToProject,
  THIRD_PARTY_IMPORT_ACCEPT,
} from '../utils/thirdPartyTranscriptParser';
import {
  applyWikiResultToKaraokeLines,
  extractSongMetaHintsFromFileName,
  fetchHelloProWikiColors,
} from '../utils/wikiColorAutoSync';
import { TRANSLATION_LANGUAGES } from '../types/karaoke';
const ManualTranslationModal = React.lazy(() =>
  import('./ManualTranslationModal').then((m) => ({ default: m.ManualTranslationModal }))
);
const TranscribeModal = React.lazy(() =>
  import('./TranscribeModal').then((m) => ({ default: m.TranscribeModal }))
);
const YouTubeTranscriptModal = React.lazy(() =>
  import('./YouTubeTranscriptModal').then((m) => ({ default: m.YouTubeTranscriptModal }))
);
import { YouTubeMiniPlayer, YouTubeMiniPlayerHandle } from './YouTubeMiniPlayer';
import { InlineEditableTime } from './InlineEditableTime';
import { FuriganaZoomPreview } from './FuriganaZoomPreview';
import { tryBrowserGtxTranslateMissing } from '../utils/clientTranslateFallback';
import { getLocalFilePath } from '../utils/desktopFilePath';
import type { MissingAudioPromptInfo } from './MissingAudioModal';

interface ManualTranscriberPageProps {
  onTranscriptionSuccess: (
    project: KaraokeProject,
    audioFile?: File,
    audioBuffer?: AudioBuffer
  ) => void;
  onBackToStudio: (prebuiltSnapshot?: { project: KaraokeProject; audioFile?: File }) => void;
  onOpenInstrumentalTab?: () => void;
  onResetApp?: (options?: { keepTranscribeModalOpen?: boolean }) => void;
  onMissingAudioDetected?: (info: MissingAudioPromptInfo) => void;
  onCheckProjectInstrumentalAudio?: (info: {
    projectFileName: string;
    songId?: string;
    songTitle?: string;
    artist?: string;
    expectedFileName?: string;
    expectedLocation?: string;
    instrumentalYoutubeVideoId?: string;
    instrumentalYoutubeUrl?: string;
  }) => void;
  onMediaLoadError?: (detail: { kind: 'audio' | 'youtube'; errorCode?: number }) => void;
  initialAudioFile?: File | null;
  initialAudioUrl?: string | null;
  initialSongTitle?: string;
  initialArtist?: string;
  currentProject?: KaraokeProject;
  testerEditNonce?: number;
}

export interface MainMediaAttachmentPatch {
  audioFile?: File | null;
  audioUrl?: string;
  audioFileName?: string;
  audioFilePath?: string;
  youtubeVideoId?: string;
  youtubeUrl?: string;
  spotifyTrackId?: string;
  spotifyUrl?: string;
  spotifyCoverUrl?: string;
  duration?: number;
  title?: string;
  artist?: string;
}

export interface ManualTranscriberPageHandle {
  buildCurrentProjectForTester: () => { project: KaraokeProject; audioFile?: File } | null;
  getActiveMainSource: () => {
    audioFile: File | null;
    audioUrl: string;
    audioDuration: number;
    youtubeVideoId: string;
    youtubeUrl: string;
    spotifyTrackId: string;
    spotifyUrl: string;
    spotifyCoverUrl: string;
  };
  attachMainMediaSource: (media: MainMediaAttachmentPatch) => void;
  pausePlayback: () => void;
  closeModals: () => void;
  getCurrentTime: () => number;
  seekToTime: (seconds: number) => void;
}

interface DraggableLyricLine {
  id: string;
  text: string;
  romanization?: string;
  japaneseText?: string;
  ruby?: string;
  furigana?: string;
  translation?: string;
  startTime: number | null;
  endTime: number | null;
  words?: KaraokeWord[];
}

const DEFAULT_WORD_COLOR = '#FF2A85';

export const ManualTranscriberPage = React.memo(forwardRef<ManualTranscriberPageHandle, ManualTranscriberPageProps>(({
  onTranscriptionSuccess,
  onBackToStudio,
  onOpenInstrumentalTab,
  onResetApp,
  onMissingAudioDetected,
  onCheckProjectInstrumentalAudio,
  onMediaLoadError,
  initialAudioFile = null,
  initialAudioUrl = null,
  initialSongTitle = '',
  initialArtist = '',
  currentProject,
  testerEditNonce = 0,
}, ref) => {
  // Audio & YouTube source state
  const [audioFile, setAudioFile] = useState<File | null>(initialAudioFile);
  const [audioUrl, setAudioUrl] = useState<string>(initialAudioUrl || '');
  const [youtubeVideoId, setYoutubeVideoId] = useState<string>(currentProject?.song?.youtubeVideoId || '');
  const [youtubeUrl, setYoutubeUrl] = useState<string>(currentProject?.song?.youtubeUrl || '');
  const [spotifyTrackId, setSpotifyTrackId] = useState<string>(currentProject?.song?.spotifyTrackId || '');
  const [spotifyUrl, setSpotifyUrl] = useState<string>(currentProject?.song?.spotifyUrl || '');
  const [spotifyCoverUrl, setSpotifyCoverUrl] = useState<string>(currentProject?.song?.spotifyCoverUrl || '');
  const [instrumentalYoutubeVideoId, setInstrumentalYoutubeVideoId] = useState<string>(
    currentProject?.song?.instrumentalYoutubeVideoId || ''
  );
  const [instrumentalYoutubeUrl, setInstrumentalYoutubeUrl] = useState<string>(
    currentProject?.song?.instrumentalYoutubeUrl || ''
  );
  const [instrumentalAudioFileName, setInstrumentalAudioFileName] = useState<string>(
    currentProject?.song?.instrumentalAudioFileName || ''
  );
  const [instrumentalAudioFilePath, setInstrumentalAudioFilePath] = useState<string>(
    currentProject?.song?.instrumentalAudioFilePath || ''
  );
  const [instrumentalOffsetSec, setInstrumentalOffsetSec] = useState<number>(
    typeof currentProject?.song?.instrumentalOffsetSec === 'number'
      ? currentProject.song.instrumentalOffsetSec
      : 0
  );
  const [instrumentalTrimStartSec, setInstrumentalTrimStartSec] = useState<number>(
    typeof currentProject?.song?.instrumentalTrimStartSec === 'number'
      ? Math.max(0, currentProject.song.instrumentalTrimStartSec)
      : 0
  );
  const [instrumentalTrimEndSec, setInstrumentalTrimEndSec] = useState<number | undefined>(
    typeof currentProject?.song?.instrumentalTrimEndSec === 'number' &&
      currentProject.song.instrumentalTrimEndSec > 0
      ? currentProject.song.instrumentalTrimEndSec
      : undefined
  );
  const [instrumentalSceneMarkers, setInstrumentalSceneMarkers] = useState<InstrumentalSceneMarker[]>(
    Array.isArray(currentProject?.song?.instrumentalSceneMarkers)
      ? currentProject.song.instrumentalSceneMarkers
      : []
  );
  const [loadedAudioFileName, setLoadedAudioFileName] = useState<string>(currentProject?.song?.audioFileName || '');
  const [loadedAudioFilePath, setLoadedAudioFilePath] = useState<string>(currentProject?.song?.audioFilePath || '');
  const [audioDuration, setAudioDuration] = useState<number>(180);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const currentTimeRef = useRef<number>(0);
  currentTimeRef.current = currentTime;
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [zoomLevel, setZoomLevel] = useState<number>(1.0);
  const [viewStartTime, setViewStartTime] = useState<number>(0);

  const isYouTubeMode = Boolean(youtubeVideoId && !audioUrl);
  const hasMediaSource = Boolean(audioUrl || youtubeVideoId);
  const isSongSourceLocked = Boolean(
    audioFile || audioUrl || youtubeVideoId || youtubeUrl || spotifyTrackId || spotifyUrl
  );

  // Waveform peaks (high resolution for crisp zoomed detail)
  const [peaks, setPeaks] = useState<number[]>(() => generateSyntheticPeaks(1800));
  const [isExtractingPeaks, setIsExtractingPeaks] = useState<boolean>(false);

  // Region Selection Marker A and Marker B (in seconds)
  const [markerA, setMarkerA] = useState<number>(2.0);
  const [markerB, setMarkerB] = useState<number>(6.5);
  const [activeDraggingHandle, setActiveDraggingHandle] = useState<
    'A' | 'B' | 'playhead' | 'region' | 'word-divider' | 'trimmed-playhead' | null
  >(null);
  const activeDraggingHandleRef = useRef<
    'A' | 'B' | 'playhead' | 'region' | 'word-divider' | 'trimmed-playhead' | null
  >(null);
  activeDraggingHandleRef.current = activeDraggingHandle;
  const [dragOffset, setDragOffset] = useState<number>(0);
  const regionDragOriginRef = useRef<{ startA: number; startB: number; dragStartTime: number } | null>(null);
  const mainWaveformClickMetaRef = useRef<{
    clientX: number;
    clientY: number;
    time: number;
    mode: 'region' | 'playhead-handle' | 'playhead-seek';
    hasDragged: boolean;
    wasPlaying: boolean;
  } | null>(null);
  const [draggingWordDividerIndex, setDraggingWordDividerIndex] = useState<number | null>(null);
  const draggingWordDividerIndexRef = useRef<number | null>(null);
  draggingWordDividerIndexRef.current = draggingWordDividerIndex;
  const [draggingWordDividerPreview, setDraggingWordDividerPreview] = useState<{
    divIdx: number;
    time: number;
  } | null>(null);
  const draggingWordDividerPreviewRef = useRef<{ divIdx: number; time: number } | null>(null);
  const draggingDividerBoundsRef = useRef<{ minTime: number; maxTime: number } | null>(null);
  const trimmedWaveformRectRef = useRef<DOMRect | null>(null);
  const pendingTrimmedSeekRef = useRef<number | null>(null);
  const dragRafRef = useRef<number | null>(null);
  const latestMouseClientXRef = useRef<number>(0);
  const suppressWaveformClickUntilRef = useRef<number>(0);
  const waveformMouseDownPosRef = useRef<{ x: number; y: number } | null>(null);

  // Input Lyrics (locked on initial page load; unlockable via Edit or populated when loading a song)
  const [rawLyricsText, setRawLyricsText] = useState<string>('');
  const [lyricLines, setLyricLines] = useState<DraggableLyricLine[]>([]);
  const [activeLineId, setActiveLineId] = useState<string | null>(null);
  const activeLineIdRef = useRef<string | null>(null);
  activeLineIdRef.current = activeLineId;
  const [isLoadLyricsLocked, setIsLoadLyricsLocked] = useState<boolean>(true);
  const kuromojiLoadReqIdRef = useRef<number>(0);
  const noAiTranslateReqIdRef = useRef<number>(0);
  const baseEnglishTranslationsRef = useRef<Map<string, string>>(new Map());

  // Box 1 (Lyric Text Input) helpers
  const rawLyricsStats = useMemo(() => {
    if (!rawLyricsText || rawLyricsText === 'input lyrics here') {
      return { lines: 0, chars: 0 };
    }
    const lines = rawLyricsText.split('\n').filter((l) => l.trim().length > 0).length;
    const chars = rawLyricsText.length;
    return { lines, chars };
  }, [rawLyricsText]);

  // Trimmed Player (Detail Per Kata) state
  const [trimmedIsLooping, setTrimmedIsLooping] = useState<boolean>(false);
  const [activeWordIdAuditioning, setActiveWordIdAuditioning] = useState<string | null>(null);
  const [selectedWordId, setSelectedWordId] = useState<string | null>(null);
  const [editingWordId, setEditingWordId] = useState<string | null>(null);
  const [editingWordText, setEditingWordText] = useState<string>('');
  const [copiedWordColor, setCopiedWordColor] = useState<string | null>(null);
  const [justCopiedWordId, setJustCopiedWordId] = useState<string | null>(null);
  const [justPastedWordId, setJustPastedWordId] = useState<string | null>(null);

  // Metadata
  const [songTitle, setSongTitle] = useState<string>(initialSongTitle || '');
  const [artist, setArtist] = useState<string>(initialArtist || '');
  const [lyricFormat, setLyricFormat] = useState<'romaji' | 'nihongo'>('romaji');

  // Drag-and-drop state
  const [isDragOverWaveform, setIsDragOverWaveform] = useState<boolean>(false);
  const [draggedLineId, setDraggedLineId] = useState<string | null>(null);
  const [statusNotification, setStatusNotification] = useState<string | null>(null);

  // Reset confirmation state
  const [isConfirmingReset, setIsConfirmingReset] = useState<boolean>(false);

  // Tap to Sync states for Zoomed Word-Level Waveform
  const [isTapSyncActive, setIsTapSyncActive] = useState<boolean>(false);
  const [tapWordIndex, setTapWordIndex] = useState<number>(0);
  const [tapTimestamps, setTapTimestamps] = useState<number[]>([]);

  // Sync audio file from parent if updated
  useEffect(() => {
    if (initialAudioFile) {
      setAudioFile(initialAudioFile);
      getAudioDurationAndPeaks(initialAudioFile, 1800)
        .then(({ duration, peaks: newPeaks }) => {
          if (duration > 0) setAudioDuration(duration);
          if (newPeaks && newPeaks.length > 0) setPeaks(newPeaks);
        })
        .catch(console.error);
    }
  }, [initialAudioFile]);

  // Sync audio URL from parent if updated
  useEffect(() => {
    if (initialAudioUrl) {
      setAudioUrl(initialAudioUrl);
    }
  }, [initialAudioUrl]);

  // Ref tracking last synchronized project & tester nonce to prevent redundant overrides
  const lastLoadedProjectKeyRef = useRef<string>('');
  const lastSyncedTesterNonceRef = useRef<number>(0);

  // Automatically sync and populate all boxes in Transcriber Editor when a project is available/transcribed by AI
  useEffect(() => {
    if (testerEditNonce && testerEditNonce !== lastSyncedTesterNonceRef.current) {
      return;
    }
    if (
      currentProject &&
      currentProject.song &&
      Array.isArray(currentProject.song.lines) &&
      currentProject.song.lines.length > 0
    ) {
      const song = currentProject.song;
      const projectKey = `${song.id || 'proj'}_${song.title || ''}_${song.lines.length}_${currentProject.exportedAt || ''}`;
      if (lastLoadedProjectKeyRef.current === projectKey) {
        return;
      }
      lastLoadedProjectKeyRef.current = projectKey;

      if (song.title) setSongTitle(song.title);
      if (song.artist) setArtist(song.artist);
      setLoadedAudioFileName(song.audioFileName || '');
      setLoadedAudioFilePath(song.audioFilePath || '');
      if (song.lyricFormat === 'romaji' || song.lyricFormat === 'nihongo') {
        setLyricFormat(song.lyricFormat as 'romaji' | 'nihongo');
      }
      if (typeof song.duration === 'number' && song.duration > 0) {
        setAudioDuration(song.duration);
      }
      if (song.audioUrl && !audioUrl) {
        setAudioUrl(song.audioUrl);
        setYoutubeVideoId('');
        setYoutubeUrl('');
        setSpotifyTrackId('');
        setSpotifyUrl('');
        setSpotifyCoverUrl('');
        setInstrumentalYoutubeVideoId('');
        setInstrumentalYoutubeUrl('');
        setInstrumentalAudioFileName(song.instrumentalAudioFileName || '');
        setInstrumentalAudioFilePath(song.instrumentalAudioFilePath || '');
        setInstrumentalOffsetSec(
          typeof song.instrumentalOffsetSec === 'number' ? song.instrumentalOffsetSec : 0
        );
        setInstrumentalTrimStartSec(
          typeof song.instrumentalTrimStartSec === 'number'
            ? Math.max(0, song.instrumentalTrimStartSec)
            : 0
        );
        setInstrumentalTrimEndSec(
          typeof song.instrumentalTrimEndSec === 'number' && song.instrumentalTrimEndSec > 0
            ? song.instrumentalTrimEndSec
            : undefined
        );
        setInstrumentalSceneMarkers(
          Array.isArray(song.instrumentalSceneMarkers) ? song.instrumentalSceneMarkers : []
        );
      } else if ((song.youtubeVideoId || song.spotifyTrackId) && !song.audioUrl && !audioUrl && !audioFile) {
        setYoutubeVideoId(song.youtubeVideoId || '');
        setYoutubeUrl(song.youtubeUrl || (song.youtubeVideoId ? `https://www.youtube.com/watch?v=${song.youtubeVideoId}` : ''));
        setSpotifyTrackId(song.spotifyTrackId || '');
        setSpotifyUrl(song.spotifyUrl || '');
        setSpotifyCoverUrl(song.spotifyCoverUrl || '');
        setInstrumentalYoutubeVideoId(song.instrumentalYoutubeVideoId || '');
        setInstrumentalYoutubeUrl(
          song.instrumentalYoutubeUrl ||
            (song.instrumentalYoutubeVideoId
              ? `https://www.youtube.com/watch?v=${song.instrumentalYoutubeVideoId}`
              : '')
        );
        setInstrumentalAudioFileName(song.instrumentalAudioFileName || '');
        setInstrumentalAudioFilePath(song.instrumentalAudioFilePath || '');
        setInstrumentalOffsetSec(
          typeof song.instrumentalOffsetSec === 'number' ? song.instrumentalOffsetSec : 0
        );
        setInstrumentalTrimStartSec(
          typeof song.instrumentalTrimStartSec === 'number'
            ? Math.max(0, song.instrumentalTrimStartSec)
            : 0
        );
        setInstrumentalTrimEndSec(
          typeof song.instrumentalTrimEndSec === 'number' && song.instrumentalTrimEndSec > 0
            ? song.instrumentalTrimEndSec
            : undefined
        );
        setInstrumentalSceneMarkers(
          Array.isArray(song.instrumentalSceneMarkers) ? song.instrumentalSceneMarkers : []
        );
      }

      // Guarantee complete readings (Romaji, Japanese, Ruby/Furigana) on every line and word
      const fullyEnriched = ensureCompleteLyricReadings(song.lines);

      const loadedLines: DraggableLyricLine[] = fullyEnriched.map((sl, idx) => {
        const enrichedWords: KaraokeWord[] = (sl.words || []).map((w, wIdx) => ({
          id: w.id || `word-${idx}-${wIdx}-${Date.now()}`,
          text: w.text,
          romanization: w.romanization || '',
          japaneseText: w.japaneseText || '',
          ruby: w.ruby || w.furigana || '',
          furigana: w.furigana || w.ruby || '',
          translation: w.translation || '',
          startTime: w.startTime,
          endTime: w.endTime,
          color: w.color || DEFAULT_WORD_COLOR,
        }));

        return {
          id: sl.id || `line-${idx}-${Date.now()}`,
          text: sl.text || '',
          romanization: sl.romanization || '',
          japaneseText: sl.japaneseText || '',
          ruby: sl.furigana || '',
          furigana: sl.furigana || '',
          translation: sl.translation || '',
          startTime: typeof sl.startTime === 'number' ? sl.startTime : null,
          endTime: typeof sl.endTime === 'number' ? sl.endTime : null,
          words: enrichedWords,
        };
      });

      setLyricLines(loadedLines);
      setRawLyricsText(loadedLines.map((l) => l.text).join('\n'));
      setIsLoadLyricsLocked(true);
      if (loadedLines.length > 0) {
        setActiveLineId(loadedLines[0].id);
        if (loadedLines[0].startTime !== null) setMarkerA(loadedLines[0].startTime);
        if (loadedLines[0].endTime !== null) setMarkerB(loadedLines[0].endTime);
      }

      const incomingTransLang = (song.translationLanguage || '').trim();
      const loadedHasAnyTranslations = loadedLines.some((l) => Boolean((l.translation || '').trim()));
      if ((incomingTransLang === 'English (US)' || (!incomingTransLang && loadedHasAnyTranslations)) && loadedHasAnyTranslations) {
        seedBaseEnglishTranslations(loadedLines);
      }
      if (incomingTransLang && incomingTransLang !== selectedLanguageRef.current) {
        setSelectedLanguage(incomingTransLang);
        selectedLanguageRef.current = incomingTransLang;
      }
      const effectiveTargetLang = incomingTransLang || selectedLanguageRef.current || 'English (US)';
      const sameLanguageAsLoaded = effectiveTargetLang === (incomingTransLang || 'English (US)');
      const needsAutoTranslate =
        loadedLines.length > 0 &&
        (!sameLanguageAsLoaded ||
          loadedLines.some(
            (l) => !(l.translation || '').trim() && /[A-Za-z\u3040-\u30ff\u4e00-\u9faf]/.test(l.text || '')
          ));
      if (needsAutoTranslate) {
        void autoTranslateLinesNoAi(loadedLines, effectiveTargetLang, {
          onlyMissing: sameLanguageAsLoaded && loadedHasAnyTranslations,
        });
      }
    }
  }, [currentProject, audioUrl]);

  // Determine default text format (Romaji or Japanese) from lyric lines
  const isDefaultJapanese = useMemo(() => {
    return lyricLines.some((l) =>
      /[\u3040-\u30ff\u4e00-\u9faf]/.test(l.text || l.japaneseText || '')
    );
  }, [lyricLines]);
  const isDefaultRomaji = !isDefaultJapanese;
  const targetReadFormat: 'japanese' | 'romaji' = isDefaultRomaji ? 'japanese' : 'romaji';
  const targetReadLabel = isDefaultRomaji ? 'Japanese' : 'Romaji';

  // Read to Target states & Per-Word Editing states
  const [isConvertingReading, setIsConvertingReading] = useState<boolean>(false);
  const [readingFeedback, setReadingFeedback] = useState<string | null>(null);
  const [editingLineReadingsId, setEditingLineReadingsId] = useState<string | null>(null);

  interface WordReadingsItem {
    id: string;
    romaji: string;
    japanese: string;
    ruby: string;
    startTime?: number;
    endTime?: number;
    color?: string;
  }
  const [editingLineWords, setEditingLineWords] = useState<WordReadingsItem[]>([]);

  // Single word quick modal state
  const [editingSingleWordModal, setEditingSingleWordModal] = useState<{
    lineId: string;
    wordId: string;
    wordIndex: number;
    romaji: string;
    japanese: string;
    ruby: string;
  } | null>(null);

  // Delete confirmation popup states for lines and words
  const [confirmDeleteLineId, setConfirmDeleteLineId] = useState<string | null>(null);
  const [confirmDeleteWordIdx, setConfirmDeleteWordIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!confirmDeleteLineId && confirmDeleteWordIdx === null) return;
    const handleClickOutside = () => {
      setConfirmDeleteLineId(null);
      setConfirmDeleteWordIdx(null);
    };
    window.addEventListener('click', handleClickOutside);
    return () => window.removeEventListener('click', handleClickOutside);
  }, [confirmDeleteLineId, confirmDeleteWordIdx]);

  // Convert reading for manual transcriber lines with word-by-word precision
  // Reads ONLY existing words and adds furigana/ruby strictly when Kanji is present
  const handleConvertReadingLines = async () => {
    if (lyricLines.length === 0 || isConvertingReading) return;
    setIsConvertingReading(true);
    setReadingFeedback(null);

    try {
      // Ensure each line sends only its existing words to minimize token consumption
      const preparedLines = lyricLines.map((l) => {
        let existingWords = l.words && l.words.length > 0 ? l.words : [];
        if (existingWords.length === 0) {
          const tokens = isDefaultRomaji
            ? l.text.trim().split(/\s+/).filter(Boolean)
            : segmentJapaneseText(l.text);
          existingWords = tokens.map((tok, wIdx) => ({
            id: `word-${l.id}-${wIdx}-${Date.now()}`,
            text: tok,
            startTime: l.startTime ?? 0,
            endTime: l.endTime ?? 0,
            romanization: isDefaultRomaji ? tok : '',
            japaneseText: !isDefaultRomaji ? tok : '',
            ruby: '',
            furigana: '',
            translation: '',
            color: DEFAULT_WORD_COLOR,
          }));
        }

        // Only send the existing words as simple text items to save tokens
        return {
          id: l.id,
          text: l.text,
          romanization: l.romanization || (isDefaultRomaji ? l.text : ''),
          japaneseText: l.japaneseText || (!isDefaultRomaji ? l.text : ''),
          words: existingWords.map((w) => ({
            id: w.id,
            text: (isDefaultRomaji ? (w.romanization || w.text) : (w.japaneseText || w.text)).trim(),
            romanization: (w.romanization || (isDefaultRomaji ? w.text : '')).trim(),
            japaneseText: (w.japaneseText || (!isDefaultRomaji ? w.text : '')).trim(),
          })),
        };
      });

      const res = await fetch('/api/convert-reading', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: preparedLines,
          targetFormat: targetReadFormat,
          songTitle,
          artist,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to convert reading');
      }

      const kanjiRegex = /[\u4e00-\u9faf\u3400-\u4dbf]/;

      const updated = lyricLines.map((line, idx) => {
        const conv = data.lines?.[idx];
        if (!conv) return line;

        let baseWords = line.words && line.words.length > 0 ? line.words : [];
        if (baseWords.length === 0) {
          const tokens = isDefaultRomaji
            ? line.text.trim().split(/\s+/).filter(Boolean)
            : segmentJapaneseText(line.text);
          baseWords = tokens.map((tok, wi) => ({
            id: `word-${line.id}-${wi}-${Date.now()}`,
            text: tok,
            startTime: line.startTime ?? 0,
            endTime: line.endTime ?? 0,
            romanization: isDefaultRomaji ? tok : '',
            japaneseText: !isDefaultRomaji ? tok : '',
            ruby: '',
            furigana: '',
            translation: '',
            color: DEFAULT_WORD_COLOR,
          }));
        }

        const convWords = Array.isArray(conv.words) ? conv.words : [];
        const updatedWords: KaraokeWord[] = baseWords.map((origW, wi) => {
          const cw = convWords[wi];

          let finalRomaji = origW.romanization || '';
          let finalJapanese = origW.japaneseText || '';

          if (isDefaultRomaji) {
            // Target is Japanese: keep Romaji in romanization, write converted Japanese to japaneseText
            finalRomaji = (origW.romanization || origW.text || '').trim();
            finalJapanese = (cw?.japaneseText || cw?.t || origW.japaneseText || '').trim();
          } else {
            // Target is Romaji: keep Japanese in japaneseText, write converted Romaji to romanization
            finalJapanese = (origW.japaneseText || origW.text || '').trim();
            finalRomaji = (
              cw?.romanization ||
              cw?.t ||
              origW.romanization ||
              (wanakana?.toRomaji ? wanakana.toRomaji(finalJapanese) : origW.text) ||
              ''
            ).trim();
          }

          const hasKanji = kanjiRegex.test(finalJapanese);
          const rawFuri = (
            cw
              ? (cw.furigana ?? cw.f ?? cw.ruby ?? '')
              : (origW.furigana || origW.ruby || '')
          ).trim();
          // Furigana ONLY if this word's Japanese text contains Kanji and is not identical to the word itself
          const wFuri =
            hasKanji && rawFuri && rawFuri !== finalJapanese && rawFuri !== finalRomaji && !kanjiRegex.test(rawFuri)
              ? rawFuri
              : '';

          return {
            ...origW,
            text: origW.text,
            romanization: finalRomaji,
            japaneseText: finalJapanese,
            ruby: wFuri,
            furigana: wFuri,
          };
        });

        // Line-level readings from word boxes
        const convRomaji = isDefaultRomaji
          ? (line.romanization || line.text)
          : (updatedWords.map((w) => w.romanization || w.text).filter(Boolean).join(' ') || conv.romanization || line.text);
        const convJapanese = isDefaultRomaji
          ? (updatedWords.map((w) => w.japaneseText).filter(Boolean).join('') || conv.japaneseText || line.japaneseText || '')
          : (line.japaneseText || line.text);

        const hasLineKanji = kanjiRegex.test(convJapanese || '');
        const convRuby = hasLineKanji ? updatedWords.map((w) => w.furigana || '').filter(Boolean).join(' ') : '';

        return {
          ...line,
          text: line.text,
          romanization: convRomaji,
          japaneseText: convJapanese,
          ruby: convRuby,
          furigana: convRuby,
          words: updatedWords,
        };
      });

      setLyricLines(updated);
      setReadingFeedback(`Word readings successfully converted to ${targetReadLabel} (timing preserved, Furigana applied only to Kanji)!`);
      setTimeout(() => setReadingFeedback(null), 4000);
    } catch (err: any) {
      console.error('Convert reading error in ManualTranscriber:', err);
      setReadingFeedback(err?.message || 'Error converting reading');
      setTimeout(() => setReadingFeedback(null), 5000);
    } finally {
      setIsConvertingReading(false);
    }
  };

  // Translation states & handlers
  const [selectedLanguage, setSelectedLanguage] = useState<string>('English (US)');
  const selectedLanguageRef = useRef<string>(selectedLanguage);
  selectedLanguageRef.current = selectedLanguage;
  const [isAutoTranslatingNoAi, setIsAutoTranslatingNoAi] = useState<boolean>(false);
  const [translateFeedback, setTranslateFeedback] = useState<string | null>(null);
  const [isManualTranslateOpen, setIsManualTranslateOpen] = useState<boolean>(false);
  const [editingTranslationLineId, setEditingTranslationLineId] = useState<string | null>(null);
  const [editingTranslationText, setEditingTranslationText] = useState<string>('');

  const normalizeTranslationLookupKey = (raw: string | undefined): string =>
    (raw || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();

  const seedBaseEnglishTranslations = (lines: DraggableLyricLine[]) => {
    const map = baseEnglishTranslationsRef.current;
    for (const l of lines) {
      const en = (l.translation || '').trim();
      if (!en) continue;
      if (l.id) map.set(`id:${l.id}`, en);
      const tKey = normalizeTranslationLookupKey(l.text);
      if (tKey) map.set(`txt:${tKey}`, en);
      const jKey = normalizeTranslationLookupKey(l.japaneseText);
      if (jKey) map.set(`jp:${jKey}`, en);
      const rKey = normalizeTranslationLookupKey(l.romanization);
      if (rKey) map.set(`rom:${rKey}`, en);
    }
  };

  const getBaseEnglishForLine = (line: {
    id?: string;
    text?: string;
    japaneseText?: string;
    romanization?: string;
  }): string => {
    const map = baseEnglishTranslationsRef.current;
    if (line.id && map.has(`id:${line.id}`)) return map.get(`id:${line.id}`) || '';
    const tKey = normalizeTranslationLookupKey(line.text);
    if (tKey && map.has(`txt:${tKey}`)) return map.get(`txt:${tKey}`) || '';
    const jKey = normalizeTranslationLookupKey(line.japaneseText);
    if (jKey && map.has(`jp:${jKey}`)) return map.get(`jp:${jKey}`) || '';
    const rKey = normalizeTranslationLookupKey(line.romanization);
    if (rKey && map.has(`rom:${rKey}`)) return map.get(`rom:${rKey}`) || '';
    return '';
  };

  const autoTranslateLinesNoAi = async (
    targetLines: DraggableLyricLine[],
    targetLanguage: string,
    opts?: { onlyMissing?: boolean }
  ) => {
    if (!targetLines || targetLines.length === 0) return;

    const reqId = ++noAiTranslateReqIdRef.current;
    const onlyMissing = Boolean(opts?.onlyMissing);
    const targetEntries = onlyMissing
      ? targetLines.map((l, idx) => ({ l, idx })).filter(({ l }) => !(l.translation || '').trim())
      : targetLines.map((l, idx) => ({ l, idx }));

    if (onlyMissing && targetEntries.length === 0) {
      setTranslateFeedback('All lines already have translations.');
      setTimeout(() => setTranslateFeedback(null), 2500);
      return;
    }

    const linesToSend = targetEntries.map(({ l, idx }) => {
      const baseEn =
        getBaseEnglishForLine(l) ||
        (selectedLanguageRef.current === 'English (US)' ? (l.translation || '').trim() : '');
      return {
        id: l.id || `line-idx-${idx}`,
        index: idx,
        text: l.text,
        japaneseText: l.japaneseText || '',
        romanization: l.romanization || '',
        englishTranslation: baseEn,
      };
    });

    // Fast 0-network restore when target is English (US) and every target line already has Fandom/base English
    if (
      targetLanguage === 'English (US)' &&
      linesToSend.every((item) => Boolean(item.englishTranslation) || !/[A-Za-z\u3040-\u30ff\u4e00-\u9faf]/.test(item.text || ''))
    ) {
      const restoredCount = linesToSend.filter((item) => Boolean(item.englishTranslation)).length;
      setLyricLines((prev) =>
        prev.map((line, idx) => {
          if (onlyMissing && (line.translation || '').trim()) return line;
          const baseEn =
            getBaseEnglishForLine(line) ||
            linesToSend.find((s) => s.id === (line.id || `line-idx-${idx}`))?.englishTranslation ||
            linesToSend.find((s) => s.index === idx)?.englishTranslation ||
            '';
          return baseEn ? { ...line, translation: baseEn } : line;
        })
      );
      setTranslateFeedback(
        onlyMissing
          ? restoredCount > 0
            ? `Filled ${restoredCount} missing translation${restoredCount === 1 ? '' : 's'} in English (US)!`
            : 'All lines already have translations.'
          : `Loaded ${targetLines.length} lines in English (US)!`
      );
      setTimeout(() => setTranslateFeedback(null), 3000);
      return;
    }

    setIsAutoTranslatingNoAi(true);
    setTranslateFeedback(null);
    try {
      const byId = new Map<string, string>();
      const byIndex = new Map<number, string>();
      const recordTranslation = (origIdx: number, id: string | undefined, trRaw: string) => {
        const tr = String(trRaw || '').trim();
        if (!tr) return;
        if (id) byId.set(String(id), tr);
        byIndex.set(origIdx, tr);
      };

      // Tier 1: Server No-AI lookup (cache + server GTX/MyMemory)
      const response = await fetch('/api/translate-lyrics-no-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: linesToSend,
          targetLanguage,
        }),
      }).catch(() => null);
      if (reqId !== noAiTranslateReqIdRef.current) return;

      if (response && response.ok) {
        const data = await response.json().catch(() => null);
        if (data?.success && Array.isArray(data.lines)) {
          data.lines.forEach((item: any, sentPos: number) => {
            const origIdx = targetEntries[sentPos]?.idx;
            if (typeof origIdx === 'number') {
              recordTranslation(origIdx, item?.id || linesToSend[sentPos]?.id, item?.translation);
            }
          });
        }
      }

      const getRemainingUntranslated = () =>
        linesToSend.filter((item) => {
          if (byIndex.has(item.index) || byId.has(item.id)) return false;
          const src = item.englishTranslation || item.japaneseText || item.text || item.romanization || '';
          return /[A-Za-z0-9\u3040-\u30ff\u4e00-\u9faf]/.test(src);
        });

      // Tier 2: Browser-direct GTX (0 AI tokens, uses visitor network IP when server public IP is rate-limited)
      let remaining = getRemainingUntranslated();
      if (remaining.length > 0) {
        const browserMap = await tryBrowserGtxTranslateMissing(remaining, targetLanguage).catch(
          () => new Map<number, string>()
        );
        if (reqId !== noAiTranslateReqIdRef.current) return;
        remaining.forEach((item) => {
          const tr = browserMap.get(item.index);
          if (tr) recordTranslation(item.index, item.id, tr);
        });
      }

      setLyricLines((prev) =>
        prev.map((line, idx) => {
          if (onlyMissing && (line.translation || '').trim()) return line;
          const matchedTr =
            byId.get(line.id) ||
            byId.get(`line-idx-${idx}`) ||
            (prev.length === targetLines.length ? byIndex.get(idx) : undefined);
          if (!matchedTr) return line;
          return {
            ...line,
            translation: matchedTr,
          };
        })
      );

      if (targetLanguage === 'English (US)') {
        const enrichedForCache = targetLines.map((l, idx) => ({
          ...l,
          translation: byId.get(l.id) || byId.get(`line-idx-${idx}`) || byIndex.get(idx) || l.translation || '',
        }));
        seedBaseEnglishTranslations(enrichedForCache);
      }

      const countTranslated = byIndex.size;
      if (countTranslated > 0) {
        const msg = onlyMissing
          ? `Filled ${countTranslated} missing translation${countTranslated === 1 ? '' : 's'} to ${targetLanguage} (No AI)!`
          : `Auto-translated ${countTranslated} lines to ${targetLanguage} (No AI)!`;
        setTranslateFeedback(msg);
        notify(msg);
        setTimeout(() => setTranslateFeedback(null), 3500);
      } else if (onlyMissing) {
        const msg = 'Free translation unavailable right now (No AI). Try again or use Translation Editor.';
        setTranslateFeedback(msg);
        notify(msg);
        setTimeout(() => setTranslateFeedback(null), 4000);
      }
    } catch {
      // Non-fatal: keep existing translations cleanly
    } finally {
      if (reqId === noAiTranslateReqIdRef.current) {
        setIsAutoTranslatingNoAi(false);
      }
    }
  };

  const handleTranslateMissingLines = async () => {
    if (lyricLines.length === 0 || isAutoTranslatingNoAi) return;
    const missingCount = lyricLines.filter(
      (l) =>
        !(l.translation || '').trim() &&
        /[A-Za-z0-9\u3040-\u30ff\u4e00-\u9faf]/.test(l.japaneseText || l.text || l.romanization || '')
    ).length;
    if (missingCount === 0) {
      const msg = 'All lines already have translations.';
      setTranslateFeedback(msg);
      notify(msg);
      setTimeout(() => setTranslateFeedback(null), 2500);
      return;
    }
    await autoTranslateLinesNoAi(lyricLines, selectedLanguage, { onlyMissing: true });
  };

  const handleSelectTranslationLanguage = (nextLanguage: string) => {
    if (selectedLanguageRef.current === 'English (US)' && lyricLines.length > 0) {
      seedBaseEnglishTranslations(lyricLines);
    }
    setSelectedLanguage(nextLanguage);
    selectedLanguageRef.current = nextLanguage;
    if (lyricLines.length > 0) {
      void autoTranslateLinesNoAi(lyricLines, nextLanguage);
    }
  };

  const handleSaveLineTranslation = (lineId: string) => {
    noAiTranslateReqIdRef.current += 1;
    const savedText = editingTranslationText.trim();
    setLyricLines((prev) =>
      prev.map((l) => (l.id === lineId ? { ...l, translation: savedText } : l))
    );
    if (selectedLanguage === 'English (US)' && savedText) {
      const targetLine = lyricLines.find((l) => l.id === lineId);
      if (targetLine) {
        seedBaseEnglishTranslations([{ ...targetLine, translation: savedText }]);
      }
    }
    setEditingTranslationLineId(null);
  };

  const handleApplyManualTranslations = (translations: string[], language?: string) => {
    noAiTranslateReqIdRef.current += 1;
    const effectiveLang = language || selectedLanguage;
    if (language) {
      setSelectedLanguage(language);
      selectedLanguageRef.current = language;
    }
    const nextLinesSnapshot = lyricLines.map((l, idx) => ({
      ...l,
      translation: translations[idx] !== undefined ? translations[idx] : l.translation,
    }));
    setLyricLines(nextLinesSnapshot);
    if (effectiveLang === 'English (US)') {
      seedBaseEnglishTranslations(nextLinesSnapshot);
    }
    setIsManualTranslateOpen(false);
    setTranslateFeedback(`Applied manual translations (${translations.filter(Boolean).length} lines)!`);
    setTimeout(() => setTranslateFeedback(null), 3000);
  };

  // AI Transcribe Song modal state & handler
  const [isAITranscribeModalOpen, setIsAITranscribeModalOpen] = useState<boolean>(false);
  const [isYouTubeModalOpen, setIsYouTubeModalOpen] = useState<boolean>(false);
  const [isSongSourceModalOpen, setIsSongSourceModalOpen] = useState<boolean>(false);
  const [songSourceYtInput, setSongSourceYtInput] = useState<string>('');
  const [songSourceYtError, setSongSourceYtError] = useState<string | null>(null);
  const [songSourceYtMeta, setSongSourceYtMeta] = useState<{
    provider: 'youtube' | 'spotify';
    title: string;
    author: string;
    thumbnailUrl?: string;
    duration?: number;
    youtubeVideoId?: string;
    youtubeUrl?: string;
    spotifyTrackId?: string;
    spotifyUrl?: string;
    audioPreviewUrl?: string;
  } | null>(null);
  const [isSongSourceResolving, setIsSongSourceResolving] = useState<boolean>(false);
  const [isSongSourceSubmitting, setIsSongSourceSubmitting] = useState<boolean>(false);

  const extractYouTubeIdForSource = (input: string): string | null => {
    const trimmed = (input || '').trim();
    if (!trimmed) return null;
    if (!/(?:youtube\.com|youtu\.be|youtube-nocookie\.com)/i.test(trimmed)) return null;
    try {
      const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const url = new URL(normalized);
      const host = url.hostname.toLowerCase();
      if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
        const id = url.pathname.replace(/^\/+/, '').split('/')[0];
        return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
      }
      if (
        host === 'youtube.com' ||
        host.endsWith('.youtube.com') ||
        host === 'youtube-nocookie.com' ||
        host.endsWith('.youtube-nocookie.com')
      ) {
        const v = url.searchParams.get('v');
        if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
        const parts = url.pathname.split('/').filter(Boolean);
        const markerIdx = parts.findIndex((p) => ['shorts', 'embed', 'live', 'v'].includes(p));
        if (markerIdx !== -1 && parts[markerIdx + 1] && /^[a-zA-Z0-9_-]{11}$/.test(parts[markerIdx + 1])) {
          return parts[markerIdx + 1];
        }
      }
    } catch {
      // fallback regex
    }
    const match = trimmed.match(
      /(?:youtu\.be\/|(?:www\.|m\.|music\.)?youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#\s]*&)?v=|shorts\/|embed\/|live\/|v\/))([a-zA-Z0-9_-]{11})/i
    );
    return match ? match[1] : null;
  };

  const extractSpotifyTrackIdForSource = (input: string): string | null => {
    const trimmed = (input || '').trim();
    if (!trimmed) return null;
    if (!/spotify\.com/i.test(trimmed)) return null;
    try {
      const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const url = new URL(normalized);
      const host = url.hostname.toLowerCase();
      if (host === 'spotify.com' || host.endsWith('.spotify.com')) {
        const parts = url.pathname.split('/').filter(Boolean);
        const trackIdx = parts.findIndex((p) => p.toLowerCase() === 'track');
        if (trackIdx !== -1 && parts[trackIdx + 1] && /^[a-zA-Z0-9]{22}$/.test(parts[trackIdx + 1])) {
          return parts[trackIdx + 1];
        }
      }
    } catch {
      // fallback
    }
    const m = trimmed.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([a-zA-Z0-9]{22})/i);
    return m ? m[1] : null;
  };

  const isSpotifyShortLinkForSource = (input: string): boolean => {
    return /^https?:\/\/(?:spotify\.link|spoti\.fi)\/[a-zA-Z0-9]+/i.test((input || '').trim());
  };

  const handleLoadYouTubeAsSongSource = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const rawInput = songSourceYtInput.trim();
    const spIdDirect = extractSpotifyTrackIdForSource(rawInput);
    const spShort = isSpotifyShortLinkForSource(rawInput);
    const ytIdDirect = !spIdDirect && !spShort ? extractYouTubeIdForSource(rawInput) : null;

    if (!spIdDirect && !spShort && !ytIdDirect) {
      setSongSourceYtError('Please enter a valid YouTube or Spotify track link.');
      return;
    }

    if (spIdDirect || spShort) {
      setIsSongSourceSubmitting(true);
      setSongSourceYtError(null);
      try {
        let meta = songSourceYtMeta?.provider === 'spotify' && (!spIdDirect || songSourceYtMeta.spotifyTrackId === spIdDirect)
          ? songSourceYtMeta
          : null;

        if (!meta) {
          const res = await fetch(`/api/resolve-song-link?url=${encodeURIComponent(rawInput)}`);
          const data = await res.json().catch(() => ({}));
          if (!res.ok || data.provider !== 'spotify') {
            throw new Error(data?.error || 'Could not load Spotify track link.');
          }
          meta = {
            provider: 'spotify',
            title: data.title || 'Spotify Track',
            author: data.artist || 'Spotify Artist',
            thumbnailUrl: data.thumbnailUrl || '',
            duration: Number(data.duration) || 0,
            youtubeVideoId: data.youtubeVideoId || '',
            youtubeUrl: data.youtubeUrl || '',
            spotifyTrackId: data.spotifyTrackId || '',
            spotifyUrl: data.spotifyUrl || rawInput,
            audioPreviewUrl: data.audioPreviewUrl || '',
          };
        }

        const matchedYtId = meta.youtubeVideoId || '';
        const previewAudio = !matchedYtId ? (meta.audioPreviewUrl || '') : '';
        if (!matchedYtId && !previewAudio) {
          throw new Error('Could not find a playable audio stream for this Spotify track.');
        }

        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current.currentTime = 0;
        }
        if (audioUrl && audioUrl.startsWith('blob:')) {
          try {
            URL.revokeObjectURL(audioUrl);
          } catch {
            // ignore
          }
        }
        if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);
        playRangeTargetRef.current = null;
        setIsPlaying(false);
        setCurrentTime(0);
        setAudioFile(null);
        setAudioUrl(previewAudio);
        setPeaks(generateSyntheticPeaks(300));

        setYoutubeVideoId(matchedYtId);
        setYoutubeUrl(meta.youtubeUrl || (matchedYtId ? `https://music.youtube.com/watch?v=${matchedYtId}` : ''));
        setSpotifyTrackId(meta.spotifyTrackId || spIdDirect || '');
        setSpotifyUrl(meta.spotifyUrl || rawInput);
        setSpotifyCoverUrl(meta.thumbnailUrl || '');
        setInstrumentalYoutubeVideoId('');
        setInstrumentalYoutubeUrl('');
        setInstrumentalOffsetSec(0);
        if (meta.duration && meta.duration > 0) {
          setAudioDuration(meta.duration);
        }
        if (!songTitle.trim() && meta.title) {
          setSongTitle(meta.title);
        }
        if (!artist.trim() && meta.author) {
          setArtist(meta.author);
        }
        setSongSourceYtError(null);
        setIsSongSourceModalOpen(false);
        notify(`Spotify song loaded: ${meta.title}!`);
      } catch (err: any) {
        setSongSourceYtError(err?.message || 'Failed to load Spotify track link.');
      } finally {
        setIsSongSourceSubmitting(false);
      }
      return;
    }

    if (!ytIdDirect) return;

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (audioUrl && audioUrl.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(audioUrl);
      } catch {
        // ignore
      }
    }
    if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);
    playRangeTargetRef.current = null;
    setIsPlaying(false);
    setCurrentTime(0);
    setAudioFile(null);
    setAudioUrl('');
    setPeaks(generateSyntheticPeaks(300));

    const canonicalYtUrl = `https://www.youtube.com/watch?v=${ytIdDirect}`;
    setYoutubeVideoId(ytIdDirect);
    setYoutubeUrl(canonicalYtUrl);
    setSpotifyTrackId('');
    setSpotifyUrl('');
    setSpotifyCoverUrl('');
    setInstrumentalYoutubeVideoId('');
    setInstrumentalYoutubeUrl('');
    setInstrumentalOffsetSec(0);
    setSongSourceYtError(null);
    setIsSongSourceModalOpen(false);
    notify(`YouTube song source loaded (${ytIdDirect})!`);

    // Non-blocking metadata lookup to auto-fill empty title/artist
    const hadTitle = Boolean(songTitle.trim());
    const hadArtist = Boolean(artist.trim());
    if (!hadTitle || !hadArtist) {
      fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalYtUrl)}&format=json`)
        .then((res) => (res.ok ? res.json() : null))
        .then((meta) => {
          if (!meta) return;
          if (!hadTitle && typeof meta.title === 'string' && meta.title.trim()) {
            setSongTitle(meta.title.trim());
          }
          if (!hadArtist && typeof meta.author_name === 'string' && meta.author_name.trim()) {
            setArtist(meta.author_name.trim());
          }
        })
        .catch(() => {
          // ignore metadata fetch failures
        });
    }
  };

  useEffect(() => {
    if (!isSongSourceModalOpen) return;
    const raw = songSourceYtInput.trim();
    const spId = extractSpotifyTrackIdForSource(raw);
    const spShort = isSpotifyShortLinkForSource(raw);
    const ytId = !spId && !spShort ? extractYouTubeIdForSource(raw) : null;

    if (!spId && !spShort && !ytId) {
      setSongSourceYtMeta(null);
      setIsSongSourceResolving(false);
      return;
    }

    let cancelled = false;
    setSongSourceYtMeta(null);

    if (spId || spShort) {
      setIsSongSourceResolving(true);
      fetch(`/api/resolve-song-link?url=${encodeURIComponent(raw)}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled || !data || data.provider !== 'spotify') return;
          setSongSourceYtMeta({
            provider: 'spotify',
            title: data.title || 'Spotify Track',
            author: data.artist || 'Spotify Artist',
            thumbnailUrl: data.thumbnailUrl || '',
            duration: Number(data.duration) || 0,
            youtubeVideoId: data.youtubeVideoId || '',
            youtubeUrl: data.youtubeUrl || '',
            spotifyTrackId: data.spotifyTrackId || spId || '',
            spotifyUrl: data.spotifyUrl || raw,
            audioPreviewUrl: data.audioPreviewUrl || '',
          });
        })
        .catch(() => {
          if (!cancelled) setSongSourceYtMeta(null);
        })
        .finally(() => {
          if (!cancelled) setIsSongSourceResolving(false);
        });
      return () => {
        cancelled = true;
      };
    }

    fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${ytId}`)}&format=json`)
      .then((res) => (res.ok ? res.json() : null))
      .then((meta) => {
        if (cancelled || !meta) return;
        setSongSourceYtMeta({
          provider: 'youtube',
          title: typeof meta.title === 'string' ? meta.title.trim() : '',
          author: typeof meta.author_name === 'string' ? meta.author_name.trim() : '',
          youtubeVideoId: ytId || '',
        });
      })
      .catch(() => {
        if (!cancelled) setSongSourceYtMeta(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isSongSourceModalOpen, songSourceYtInput]);

  const handleYouTubeTranscriptLoaded = (ytProject: KaraokeProject) => {
    if (ytProject.song) {
      const song = ytProject.song;
      const projectKey = `${song.id || 'proj'}_${song.title || ''}_${song.lines.length}_${ytProject.exportedAt || ''}`;
      lastLoadedProjectKeyRef.current = projectKey;

      // Stop any active local audio so link video becomes the primary synchronized source
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
      if (audioUrl && audioUrl.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(audioUrl);
        } catch {
          // ignore
        }
      }
      if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);
      playRangeTargetRef.current = null;
      setIsPlaying(false);
      setCurrentTime(0);
      setAudioFile(null);
      setAudioUrl('');
      setPeaks(generateSyntheticPeaks(300));

      const ytId = song.youtubeVideoId || '';
      const ytLink = song.youtubeUrl || (ytId ? `https://www.youtube.com/watch?v=${ytId}` : '');
      setYoutubeVideoId(ytId);
      setYoutubeUrl(ytLink);
      setSpotifyTrackId(song.spotifyTrackId || '');
      setSpotifyUrl(song.spotifyUrl || '');
      setSpotifyCoverUrl(song.spotifyCoverUrl || '');
      setInstrumentalYoutubeVideoId(song.instrumentalYoutubeVideoId || '');
      setInstrumentalYoutubeUrl(
        song.instrumentalYoutubeUrl ||
          (song.instrumentalYoutubeVideoId
            ? `https://www.youtube.com/watch?v=${song.instrumentalYoutubeVideoId}`
            : '')
      );
      setInstrumentalAudioFileName(song.instrumentalAudioFileName || '');
      setInstrumentalAudioFilePath(song.instrumentalAudioFilePath || '');
      setInstrumentalOffsetSec(
        typeof song.instrumentalOffsetSec === 'number' ? song.instrumentalOffsetSec : 0
      );
      setInstrumentalTrimStartSec(
        typeof song.instrumentalTrimStartSec === 'number'
          ? Math.max(0, song.instrumentalTrimStartSec)
          : 0
      );
      setInstrumentalTrimEndSec(
        typeof song.instrumentalTrimEndSec === 'number' && song.instrumentalTrimEndSec > 0
          ? song.instrumentalTrimEndSec
          : undefined
      );
      setInstrumentalSceneMarkers(
        Array.isArray(song.instrumentalSceneMarkers) ? song.instrumentalSceneMarkers : []
      );

      if (song.title) setSongTitle(song.title);
      if (song.artist) setArtist(song.artist);
      if (song.lyricFormat === 'romaji' || song.lyricFormat === 'nihongo') {
        setLyricFormat(song.lyricFormat as 'romaji' | 'nihongo');
      }

      if (song.lines && Array.isArray(song.lines)) {
        const loadedLines: DraggableLyricLine[] = song.lines.map((sl, idx) => ({
          id: sl.id || `yt-line-${idx}-${Date.now()}`,
          text: sl.text || '',
          romanization: sl.romanization,
          japaneseText: sl.japaneseText,
          ruby: sl.furigana,
          furigana: sl.furigana,
          translation: sl.translation,
          startTime: typeof sl.startTime === 'number' ? sl.startTime : null,
          endTime: typeof sl.endTime === 'number' ? sl.endTime : null,
          words: (sl.words || []).map((w, wIdx) => ({
            id: w.id || `yt-w-${idx}-${wIdx}`,
            text: w.text,
            romanization: w.romanization || '',
            japaneseText: w.japaneseText || '',
            ruby: w.ruby || w.furigana || '',
            furigana: w.furigana || w.ruby || '',
            translation: w.translation || '',
            startTime: w.startTime,
            endTime: w.endTime,
            color: w.color || DEFAULT_WORD_COLOR,
          })),
        }));

        setLyricLines(loadedLines);
        setRawLyricsText(loadedLines.map((l) => l.text).join('\n'));
        setIsLoadLyricsLocked(true);

        if (loadedLines.length > 0) {
          setActiveLineId(loadedLines[0].id);
          if (loadedLines[0].startTime !== null) setMarkerA(loadedLines[0].startTime);
          if (loadedLines[0].endTime !== null) setMarkerB(loadedLines[0].endTime);
        }

        // Preserve Fandom English translations as high-quality base, then auto-translate to selectedLanguage without AI
        if (song.translationLanguage === 'English (US)' || loadedLines.some((l) => Boolean((l.translation || '').trim()))) {
          seedBaseEnglishTranslations(loadedLines);
        }
        const activeTargetLang = selectedLanguageRef.current || 'English (US)';
        const needsLinkAutoTrans =
          loadedLines.length > 0 &&
          (activeTargetLang !== 'English (US)' ||
            loadedLines.some(
              (l) => !(l.translation || '').trim() && /[A-Za-z\u3040-\u30ff\u4e00-\u9faf]/.test(l.text || '')
            ));
        if (needsLinkAutoTrans) {
          void autoTranslateLinesNoAi(loadedLines, activeTargetLang);
        }
      }

      if (typeof song.duration === 'number' && song.duration > 0) {
        setAudioDuration(song.duration);
      }

      const projectToSync: KaraokeProject = {
        ...ytProject,
        song: {
          ...ytProject.song,
          audioUrl: '',
          audioFileName: '',
          youtubeVideoId: ytId,
          youtubeUrl: ytLink,
          spotifyTrackId: song.spotifyTrackId || '',
          spotifyUrl: song.spotifyUrl || '',
          spotifyCoverUrl: song.spotifyCoverUrl || '',
          duration: ytProject.song.duration,
        },
      };
      onTranscriptionSuccess(projectToSync, undefined);
    }

    setIsYouTubeModalOpen(false);
    notify(`Loaded ${ytProject.song?.lines?.length || 0} ${ytProject.song?.spotifyTrackId ? 'Spotify' : 'YouTube'} transcript lines & timestamps!`);
  };

  const handleAITranscriptionSuccess = (
    transcribedProject: KaraokeProject,
    uploadedAudioFile?: File,
    audioBuffer?: AudioBuffer
  ) => {
    // If TranscribeModal loaded a YouTube or Spotify link project, reuse the link-loader handler cleanly
    if (
      !uploadedAudioFile &&
      (transcribedProject.song?.youtubeVideoId || transcribedProject.song?.spotifyTrackId)
    ) {
      handleYouTubeTranscriptLoaded(transcribedProject);
      setIsAITranscribeModalOpen(false);
      return;
    }

    if (transcribedProject.song) {
      const song = transcribedProject.song;
      const projectKey = `${song.id || 'proj'}_${song.title || ''}_${song.lines?.length || 0}_${transcribedProject.exportedAt || ''}`;
      lastLoadedProjectKeyRef.current = projectKey;

      if (song.title) setSongTitle(song.title);
      if (song.artist) setArtist(song.artist);
      if (song.lyricFormat === 'romaji' || song.lyricFormat === 'nihongo') {
        setLyricFormat(song.lyricFormat as 'romaji' | 'nihongo');
      }
      setInstrumentalYoutubeVideoId(song.instrumentalYoutubeVideoId || '');
      setInstrumentalYoutubeUrl(
        song.instrumentalYoutubeUrl ||
          (song.instrumentalYoutubeVideoId
            ? `https://www.youtube.com/watch?v=${song.instrumentalYoutubeVideoId}`
            : '')
      );
      setInstrumentalAudioFileName(song.instrumentalAudioFileName || '');
      setInstrumentalAudioFilePath(song.instrumentalAudioFilePath || '');
      setInstrumentalOffsetSec(
        typeof song.instrumentalOffsetSec === 'number' ? song.instrumentalOffsetSec : 0
      );
      setInstrumentalTrimStartSec(
        typeof song.instrumentalTrimStartSec === 'number'
          ? Math.max(0, song.instrumentalTrimStartSec)
          : 0
      );
      setInstrumentalTrimEndSec(
        typeof song.instrumentalTrimEndSec === 'number' && song.instrumentalTrimEndSec > 0
          ? song.instrumentalTrimEndSec
          : undefined
      );
      setInstrumentalSceneMarkers(
        Array.isArray(song.instrumentalSceneMarkers) ? song.instrumentalSceneMarkers : []
      );
      if (song.lines && Array.isArray(song.lines)) {
        const loadedLines: DraggableLyricLine[] = song.lines.map((sl, idx) => ({
          id: sl.id || `line-${idx}-${Date.now()}`,
          text: sl.text || '',
          romanization: sl.romanization,
          japaneseText: sl.japaneseText,
          ruby: sl.furigana,
          furigana: sl.furigana,
          translation: sl.translation,
          startTime: typeof sl.startTime === 'number' ? sl.startTime : null,
          endTime: typeof sl.endTime === 'number' ? sl.endTime : null,
          words: (sl.words || []).map((w, wIdx) => ({
            id: w.id || `w-${idx}-${wIdx}`,
            text: w.text,
            romanization: w.romanization || '',
            japaneseText: w.japaneseText || '',
            ruby: w.ruby || w.furigana || '',
            furigana: w.furigana || w.ruby || '',
            translation: w.translation || '',
            startTime: w.startTime,
            endTime: w.endTime,
            color: w.color || DEFAULT_WORD_COLOR,
          })),
        }));
        setLyricLines(loadedLines);
        setRawLyricsText(loadedLines.map((l) => l.text).join('\n'));
        setIsLoadLyricsLocked(true);
        if (loadedLines.length > 0) {
          setActiveLineId(loadedLines[0].id);
          if (loadedLines[0].startTime !== null) setMarkerA(loadedLines[0].startTime);
          if (loadedLines[0].endTime !== null) setMarkerB(loadedLines[0].endTime);
        }

        if (song.translationLanguage === 'English (US)' || loadedLines.some((l) => Boolean((l.translation || '').trim()))) {
          seedBaseEnglishTranslations(loadedLines);
        }
        const activeTargetLang = selectedLanguageRef.current || 'English (US)';
        const needsAudioAutoTrans =
          loadedLines.length > 0 &&
          (activeTargetLang !== 'English (US)' ||
            loadedLines.some(
              (l) => !(l.translation || '').trim() && /[A-Za-z\u3040-\u30ff\u4e00-\u9faf]/.test(l.text || '')
            ));
        if (needsAudioAutoTrans) {
          void autoTranslateLinesNoAi(loadedLines, activeTargetLang);
        }
      }
      if (typeof song.duration === 'number' && song.duration > 0) {
        setAudioDuration(song.duration);
      }
    }

    if (uploadedAudioFile) {
      setYoutubeVideoId('');
      setYoutubeUrl('');
      setSpotifyTrackId('');
      setSpotifyUrl('');
      setSpotifyCoverUrl('');
      setAudioFile(uploadedAudioFile);
      setLoadedAudioFileName(uploadedAudioFile.name);
      setLoadedAudioFilePath(getLocalFilePath(uploadedAudioFile) || transcribedProject.song?.audioFilePath || '');
      const url = URL.createObjectURL(uploadedAudioFile);
      setAudioUrl(url);
    }

    // Propagate to parent so global app state is updated
    onTranscriptionSuccess(transcribedProject, uploadedAudioFile, audioBuffer);
    setIsAITranscribeModalOpen(false);
    const isManualSource = transcribedProject.song?.id?.startsWith('manual-');
    notify(
      isManualSource
        ? `Manual transcript (${transcribedProject.song?.lines?.length || 0} lines) loaded into Transcriber Editor!`
        : 'Song successfully transcribed with AI and loaded into Transcriber Editor!'
    );
  };

  // Start editing line with per-word fields
  const handleStartEditLine = (item: DraggableLyricLine) => {
    setEditingLineReadingsId(item.id);

    const furiTokens = (item.ruby || item.furigana || '').trim().split(/\s+/).filter(Boolean);
    const secTokens = (isDefaultRomaji ? item.japaneseText : item.romanization || '')
      ?.trim().split(/\s+/).filter(Boolean) || [];

    if (item.words && item.words.length > 0) {
      const wordsToEdit: WordReadingsItem[] = item.words.map((w, idx) => ({
        id: w.id || `word-${item.id}-${idx}`,
        romaji: w.romanization || (isDefaultRomaji ? w.text : (secTokens[idx] || '')),
        japanese: w.japaneseText || (!isDefaultRomaji ? w.text : (secTokens[idx] || '')),
        ruby: w.ruby || w.furigana || furiTokens[idx] || '',
        startTime: w.startTime,
        endTime: w.endTime,
        color: w.color,
      }));
      setEditingLineWords(wordsToEdit);
    } else {
      const t1 = isDefaultRomaji
        ? (item.romanization || item.text || '')
        : (item.japaneseText || item.text || '');
      const baseTokens = t1.trim().split(/\s+/).filter(Boolean);
      const tokens = baseTokens.length > 0 ? baseTokens : item.text.trim().split(/\s+/).filter(Boolean);

      const wordsToEdit: WordReadingsItem[] = tokens.map((tok, idx) => ({
        id: `word-${item.id}-${idx}-${Date.now()}`,
        romaji: isDefaultRomaji ? tok : (secTokens[idx] || ''),
        japanese: !isDefaultRomaji ? tok : (secTokens[idx] || ''),
        ruby: furiTokens[idx] || '',
      }));
      setEditingLineWords(wordsToEdit);
    }
  };

  // Save all per-word fields of the edited line
  const handleSaveEditLine = (lineId: string) => {
    setLyricLines((prev) =>
      prev.map((line) => {
        if (line.id !== lineId) return line;

        const updatedWords: KaraokeWord[] = editingLineWords.map((ew, wi) => {
          const origW = line.words?.[wi];
          const primaryText = isDefaultRomaji
            ? (ew.romaji.trim() || origW?.text || '')
            : (ew.japanese.trim() || origW?.text || '');
          const finalRomaji = ew.romaji.trim();
          const finalJapanese = ew.japanese.trim();
          const finalRuby = sanitizeKanjiOnlyFurigana(finalJapanese || primaryText, ew.ruby);

          return {
            id: origW?.id || ew.id || `word-${line.id}-${wi}-${Date.now()}`,
            text: primaryText,
            romanization: finalRomaji,
            japaneseText: finalJapanese,
            ruby: finalRuby,
            furigana: finalRuby,
            translation: origW?.translation || '',
            startTime: origW?.startTime ?? ew.startTime ?? 0,
            endTime: origW?.endTime ?? ew.endTime ?? 0,
            color: origW?.color ?? ew.color ?? DEFAULT_WORD_COLOR,
          };
        });

        const linePrimary = updatedWords.map((w) => w.text).filter(Boolean).join(' ').trim();
        const lineRomaji = updatedWords.map((w) => w.romanization || w.text).filter(Boolean).join(' ').trim();
        const lineJapanese = updatedWords.map((w) => w.japaneseText || w.text).filter(Boolean).join(' ').trim();
        const lineRuby = updatedWords.map((w) => w.ruby || w.furigana || '').filter(Boolean).join(' ').trim();

        return {
          ...line,
          text: linePrimary || line.text,
          romanization: lineRomaji,
          japaneseText: lineJapanese,
          ruby: lineRuby,
          furigana: lineRuby,
          words: updatedWords,
        };
      })
    );

    setEditingLineReadingsId(null);
    setEditingLineWords([]);
    notify('Word readings updated successfully!');
  };

  const handleCancelEditLine = () => {
    setEditingLineReadingsId(null);
    setEditingLineWords([]);
  };

  const handleDeleteWordFromEditingLine = (wordIndex: number) => {
    setEditingLineWords((prev) => prev.filter((_, idx) => idx !== wordIndex));
  };

  // Open single word quick modal
  const handleOpenSingleWordModal = (lineId: string, word: any, wordIndex: number) => {
    const curRomaji = word.romanization || (isDefaultRomaji ? (word.text || word.main) : (word.secondary || ''));
    const curJapanese = word.japaneseText || (!isDefaultRomaji ? (word.text || word.main) : (word.secondary || ''));
    const curRuby = word.ruby || word.furigana || '';

    setEditingSingleWordModal({
      lineId,
      wordId: word.id || `word-${wordIndex}`,
      wordIndex,
      romaji: curRomaji,
      japanese: curJapanese,
      ruby: curRuby,
    });
  };

  // Save single word quick modal
  const handleSaveSingleWordModal = () => {
    if (!editingSingleWordModal) return;
    const { lineId, wordIndex, romaji, japanese, ruby } = editingSingleWordModal;

    setLyricLines((prev) =>
      prev.map((line) => {
        if (line.id !== lineId) return line;

        let lineWords = line.words && line.words.length > 0 ? [...line.words] : [];
        if (lineWords.length === 0) {
          const tokens = line.text.trim().split(/\s+/).filter(Boolean);
          lineWords = tokens.map((tok, wi) => ({
            id: `word-${line.id}-${wi}-${Date.now()}`,
            text: tok,
            startTime: line.startTime ?? 0,
            endTime: line.endTime ?? 0,
            romanization: isDefaultRomaji ? tok : '',
            japaneseText: !isDefaultRomaji ? tok : '',
            ruby: '',
            furigana: '',
            translation: '',
            color: DEFAULT_WORD_COLOR,
          }));
        }

        if (wordIndex >= 0 && wordIndex < lineWords.length) {
          const curW = lineWords[wordIndex];
          const newPrimary = isDefaultRomaji
            ? (romaji.trim() || curW.text)
            : (japanese.trim() || curW.text);

          const cleanWordFuri = sanitizeKanjiOnlyFurigana(japanese.trim() || curW.text, ruby);
          lineWords[wordIndex] = {
            ...curW,
            text: newPrimary,
            romanization: romaji.trim(),
            japaneseText: japanese.trim(),
            ruby: cleanWordFuri,
            furigana: cleanWordFuri,
          };
        }

        const linePrimary = lineWords.map((w) => w.text).filter(Boolean).join(' ').trim();
        const lineRomaji = lineWords.map((w) => w.romanization || w.text).filter(Boolean).join(' ').trim();
        const lineJapanese = lineWords.map((w) => w.japaneseText || w.text).filter(Boolean).join(' ').trim();
        const lineRuby = lineWords.map((w) => w.ruby || w.furigana || '').filter(Boolean).join(' ').trim();

        return {
          ...line,
          text: linePrimary || line.text,
          romanization: lineRomaji,
          japaneseText: lineJapanese,
          ruby: lineRuby,
          furigana: lineRuby,
          words: lineWords,
        };
      })
    );

    setEditingSingleWordModal(null);
    notify(`Word #${wordIndex + 1} updated!`);
  };

  // Refs
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ytPlayerRef = useRef<YouTubeMiniPlayerHandle | null>(null);
  const waveformContainerRef = useRef<HTMLDivElement | null>(null);
  const trimmedWaveformRef = useRef<HTMLDivElement | null>(null);
  const overviewPlayerSectionRef = useRef<HTMLDivElement | null>(null);
  const detailPlayerSectionRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const projectFileInputRef = useRef<HTMLInputElement>(null);
  const lyricTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const loopTimeoutRef = useRef<number | null>(null);
  const playRangeTargetRef = useRef<{
    endTime: number;
    loop?: boolean;
    loopStart?: number;
    clearWordAudition?: boolean;
    hasEnteredRange?: boolean;
    startedAt?: number;
  } | null>(null);

  // Waveform container width for responsive collision detection between Marker A & B
  const [waveformWidth, setWaveformWidth] = useState<number>(800);

  useEffect(() => {
    if (!waveformContainerRef.current) return;
    const updateWidth = () => {
      if (waveformContainerRef.current) {
        setWaveformWidth(waveformContainerRef.current.clientWidth || 800);
      }
    };
    updateWidth();
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setWaveformWidth(entry.contentRect.width);
        }
      }
    });
    observer.observe(waveformContainerRef.current);
    return () => observer.disconnect();
  }, []);

  const isRomaji = lyricFormat === 'romaji';

  // Active Line selection
  const activeLine = useMemo(() => {
    return lyricLines.find((l) => l.id === activeLineId) || null;
  }, [lyricLines, activeLineId]);

  const activeLineIndex = useMemo(() => {
    return lyricLines.findIndex((l) => l.id === activeLineId);
  }, [lyricLines, activeLineId]);

  // Show status notification
  const notify = (msg: string) => {
    setStatusNotification(msg);
    setTimeout(() => setStatusNotification(null), 3500);
  };

  // Complete clean reset (like a browser page refresh, clearing all cache, audio, and processes)
  const handleFullCleanReset = (keepModalOpen = false) => {
    // 1. Stop audio/YouTube playback & speech synthesis immediately
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (ytPlayerRef.current) {
      ytPlayerRef.current.pause();
      ytPlayerRef.current.seekTo(0, true);
    }
    playRangeTargetRef.current = null;
    if (loopTimeoutRef.current) {
      clearTimeout(loopTimeoutRef.current);
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (audioUrl && audioUrl.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(audioUrl);
      } catch (e) {
        // ignore
      }
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    // 2. Clear all audio, YouTube, Spotify & track metadata
    setAudioFile(null);
    setAudioUrl('');
    setYoutubeVideoId('');
    setYoutubeUrl('');
    setSpotifyTrackId('');
    setSpotifyUrl('');
    setSpotifyCoverUrl('');
    setInstrumentalYoutubeVideoId('');
    setInstrumentalYoutubeUrl('');
    setInstrumentalOffsetSec(0);
    setInstrumentalTrimStartSec(0);
    setInstrumentalTrimEndSec(undefined);
    setInstrumentalSceneMarkers([]);
    setLoadedAudioFileName('');
    setLoadedAudioFilePath('');
    setSongSourceYtInput('');
    setSongSourceYtMeta(null);
    setSongSourceYtError(null);
    setIsSongSourceModalOpen(false);
    setAudioDuration(180);
    setCurrentTime(0);
    setIsPlaying(false);
    setZoomLevel(1.0);
    setViewStartTime(0);
    setPeaks(generateSyntheticPeaks(1800));
    setSongTitle('');
    setArtist('');

    // 3. Clear all lyrics, timing, and marker states (keep 1. Lyric Text locked on clean reset)
    kuromojiLoadReqIdRef.current += 1;
    noAiTranslateReqIdRef.current += 1;
    baseEnglishTranslationsRef.current.clear();
    setLyricLines([]);
    setRawLyricsText('');
    setIsLoadLyricsLocked(true);
    setActiveLineId(null);
    setMarkerA(0);
    setMarkerB(4.0);

    // 4. Clear word-level detail, editing, and tap sync processes
    setEditingLineReadingsId(null);
    setEditingSingleWordModal(null);
    setCopiedWordColor(null);
    setSelectedWordId(null);
    setEditingWordId(null);
    setEditingWordText('');
    setActiveWordIdAuditioning(null);
    setTrimmedIsLooping(false);
    setIsTapSyncActive(false);
    setTapWordIndex(0);
    setTapTimestamps([]);
    setIsConfirmingReset(false);
    setIsYouTubeModalOpen(false);
    lastLoadedProjectKeyRef.current = '';

    try {
      localStorage.removeItem('karaoke_transcriber_autosave');
      localStorage.clear();
      sessionStorage.clear();
    } catch {
      // ignore storage errors
    }

    // 5. Trigger root application reset if available
    if (onResetApp) {
      onResetApp({ keepTranscribeModalOpen: keepModalOpen });
    }

    notify('All data, cache, and active processes have been cleanly reset!');
  };

  const handleResetData = () => handleFullCleanReset(false);
  const handleResetLyricsInput = () => handleFullCleanReset(false);

  // Ensure all active playback, timers, and speech synthesis are cleaned up on unmount/remount
  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      if (ytPlayerRef.current) {
        ytPlayerRef.current.pause();
      }
      playRangeTargetRef.current = null;
      if (loopTimeoutRef.current) {
        clearTimeout(loopTimeoutRef.current);
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  // Extract real peaks when audio file changes
  useEffect(() => {
    if (audioFile) {
      setIsExtractingPeaks(true);
      getAudioDurationAndPeaks(audioFile, 1800)
        .then(({ duration, peaks: realPeaks }) => {
          setAudioDuration(duration);
          setPeaks(realPeaks);
          setIsExtractingPeaks(false);
          const a = Math.min(2.0, duration * 0.05);
          const b = Math.min(a + 4.5, duration);
          setMarkerA(Number(a.toFixed(2)));
          setMarkerB(Number(b.toFixed(2)));
        })
        .catch((err) => {
          console.warn('Failed to extract real audio peaks:', err);
          setIsExtractingPeaks(false);
        });
    }
  }, [audioFile]);

  // Audio URL update
  useEffect(() => {
    if (initialAudioUrl && !audioUrl) {
      setAudioUrl(initialAudioUrl);
    }
    if (initialAudioFile && !audioFile) {
      setAudioFile(initialAudioFile);
      if (!initialSongTitle || initialSongTitle === 'Lemon') {
        const parsed = parseAudioFileName(initialAudioFile.name);
        setSongTitle(parsed.title);
        if (parsed.artist) setArtist(parsed.artist);
      }
    }
  }, [initialAudioUrl, initialAudioFile]);

  // Initialize lyric lines from raw text on mount
  useEffect(() => {
    if (rawLyricsText && rawLyricsText !== 'input lyrics here') {
      handleLoadLyricsIntoCards();
    }
  }, []);

  // Enrich loaded lyric cards using 0-token server Kuromoji (preserves existing line timings & word colors)
  const enrichLoadedCardsWithKuromoji = async (
    targetLines: DraggableLyricLine[],
    formatMode: 'romaji' | 'nihongo'
  ): Promise<DraggableLyricLine[]> => {
    const jpOrKanjiRegex = /[\u3040-\u30ff\u4e00-\u9faf\u3400-\u4dbf]/;
    const kanjiRegex = /[\u4e00-\u9faf\u3400-\u4dbf]/;
    const needsEnrich = targetLines.some((l) => {
      const hasJpText = jpOrKanjiRegex.test(l.text || '');
      const hasCompJp = jpOrKanjiRegex.test(l.japaneseText || '');
      if (!hasJpText && !hasCompJp) return false;
      const ws = l.words || [];
      if (ws.length === 0) return true;
      return ws.some((w) => {
        const wJp = (w.japaneseText || w.text || '').trim();
        const wFuri = (w.furigana || w.ruby || '').trim();
        const wHasKanji = kanjiRegex.test(wJp);
        return (wHasKanji && (!wFuri || kanjiRegex.test(wFuri))) || !w.romanization;
      });
    });
    if (!needsEnrich || targetLines.length === 0) return targetLines;

    const reqId = ++kuromojiLoadReqIdRef.current;
    try {
      const res = await fetch('/api/kuromoji-cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: targetLines.map((l) => ({
            text: l.text,
            existingJapaneseText: l.japaneseText || '',
          })),
          lyricFormat: formatMode,
        }),
      });
      if (!res.ok) return targetLines;
      const data = await res.json();
      if (!data?.success || !Array.isArray(data.lines)) return targetLines;
      if (reqId !== kuromojiLoadReqIdRef.current) return targetLines;

      const enrichedById = new Map<string, any>();
      targetLines.forEach((tl, idx) => {
        if (data.lines[idx]) {
          enrichedById.set(tl.id, data.lines[idx]);
        }
      });

      const applyEnrichmentToLine = (line: DraggableLyricLine): DraggableLyricLine => {
        const enr = enrichedById.get(line.id);
        if (!enr || !Array.isArray(enr.words) || enr.words.length === 0) return line;

        const enrWords: any[] = enr.words;
        const lineStart = line.startTime;
        const lineEnd = line.endTime;
        const hasTiming = typeof lineStart === 'number' && typeof lineEnd === 'number';
        const lineSpan = hasTiming ? Math.max(0.05, lineEnd - lineStart) : 0;
        const totalWeight = enrWords.reduce(
          (sum, w) => sum + Math.max(1, String(w.furigana || w.romanization || w.text || '').length),
          0
        );
        let accW = 0;

        const mergedWords: KaraokeWord[] = enrWords.map((ew, wIdx) => {
          const origSameCount = line.words && line.words.length === enrWords.length ? line.words[wIdx] : undefined;
          const prevColor = line.words?.[wIdx]?.color || DEFAULT_WORD_COLOR;
          let wStart = origSameCount?.startTime ?? 0;
          let wEnd = origSameCount?.endTime ?? 0;

          if (hasTiming && (!origSameCount || !(origSameCount.endTime > origSameCount.startTime))) {
            const tokW = Math.max(1, String(ew.furigana || ew.romanization || ew.text || '').length);
            wStart = wIdx === 0 ? lineStart : Number((lineStart + (accW / totalWeight) * lineSpan).toFixed(2));
            accW += tokW;
            wEnd =
              wIdx === enrWords.length - 1
                ? lineEnd
                : Number((lineStart + (accW / totalWeight) * lineSpan).toFixed(2));
            if (wStart > lineEnd) wStart = Math.max(lineStart, Number((lineEnd - 0.02).toFixed(2)));
            if (wEnd <= wStart) {
              wEnd =
                wIdx === enrWords.length - 1
                  ? Math.max(Number((wStart + 0.02).toFixed(2)), lineEnd)
                  : Math.min(lineEnd, Number((wStart + 0.02).toFixed(2)));
            }
          }

          const wFuri = sanitizeKanjiOnlyFurigana(String(ew.japaneseText || ew.text || ''), ew.furigana || ew.ruby);
          return {
            id: origSameCount?.id || `word-${line.id}-${wIdx}-${Date.now()}`,
            text: String(ew.text || ew.japaneseText || ew.romanization || ''),
            romanization: String(ew.romanization || ''),
            japaneseText: String(ew.japaneseText || ''),
            ruby: wFuri,
            furigana: wFuri,
            translation: origSameCount?.translation || '',
            startTime: wStart,
            endTime: wEnd,
            color: origSameCount?.color || prevColor,
          };
        });

        const finalFuri = sanitizeKanjiOnlyFurigana(enr.japaneseText || line.japaneseText || '', enr.furigana || enr.ruby);
        return {
          ...line,
          romanization: enr.romanization || line.romanization,
          japaneseText: enr.japaneseText || line.japaneseText,
          ruby: finalFuri,
          furigana: finalFuri,
          words: mergedWords,
        };
      };

      const enrichedTargets = targetLines.map(applyEnrichmentToLine);
      setLyricLines((prev) => prev.map(applyEnrichmentToLine));
      return enrichedTargets;
    } catch {
      // Non-fatal: client fallback readings remain intact
      return targetLines;
    }
  };

  // Parse raw text into cards (supporting plain lyrics, .SRT subtitle format, and .LRC format)
  const handleLoadLyricsIntoCards = () => {
    if (!rawLyricsText.trim() || rawLyricsText.trim() === 'input lyrics here') {
      return;
    }
    const jpOrKanjiRegex = /[\u3040-\u30ff\u4e00-\u9faf\u3400-\u4dbf]/;
    const kanjiRegex = /[\u4e00-\u9faf\u3400-\u4dbf]/;

    // If text contains SRT timestamps (-->), automatically parse all cues and exact line/word timers!
    if (isSrtContent(rawLyricsText)) {
      const cues = parseSrt(rawLyricsText);
      if (cues.length > 0) {
        const lines = srtCuesToKaraokeLines(cues, lyricFormat === 'romaji');
        const loadedLines: DraggableLyricLine[] = lines.map((l) => ({
          id: l.id,
          text: l.text,
          romanization: l.romanization,
          japaneseText: l.japaneseText,
          ruby: l.furigana,
          furigana: l.furigana,
          translation: l.translation,
          startTime: l.startTime,
          endTime: l.endTime,
          words: l.words,
        }));

        const srtHasJp = loadedLines.some((l) => jpOrKanjiRegex.test(l.text || ''));
        if (srtHasJp) setLyricFormat('nihongo');
        setLyricLines(loadedLines);
        if (loadedLines.length > 0) {
          setActiveLineId(loadedLines[0].id);
          if (loadedLines[0].startTime !== null) setMarkerA(loadedLines[0].startTime);
          if (loadedLines[0].endTime !== null) setMarkerB(loadedLines[0].endTime);
        }

        const maxEnd = cues[cues.length - 1].endTime;
        if (maxEnd > 0) {
          setAudioDuration((prev) => Math.max(prev, Math.ceil(maxEnd + 5)));
        }

        // Synchronize with root project so Karaoke Tester is populated concurrently
        const srtProj = srtToProject(rawLyricsText, songTitle);
        onTranscriptionSuccess(srtProj);

        void (async () => {
          const enrichedSrt = srtHasJp ? await enrichLoadedCardsWithKuromoji(loadedLines, 'nihongo') : loadedLines;
          const targetLang = selectedLanguageRef.current || 'English (US)';
          if (
            enrichedSrt.some(
              (l) => !(l.translation || '').trim() && /[A-Za-z\u3040-\u30ff\u4e00-\u9faf]/.test(l.text || '')
            )
          ) {
            await autoTranslateLinesNoAi(enrichedSrt, targetLang, { onlyMissing: true });
          }
        })();

        setIsLoadLyricsLocked(true);
        notify(`SRT parsed: ${loadedLines.length} lines & timers loaded into Transcriber Editor!`);
        return;
      }
    }

    // If text contains LRC timestamps ([mm:ss.xx]), automatically parse all cues and exact line/word timers!
    if (isLrcContent(rawLyricsText)) {
      const parsedLrc = parseLrc(rawLyricsText);
      if (parsedLrc.lines.length > 0) {
        if (parsedLrc.metadata.title) setSongTitle(parsedLrc.metadata.title);
        if (parsedLrc.metadata.artist) setArtist(parsedLrc.metadata.artist);

        const lines = lrcToKaraokeLines(parsedLrc, lyricFormat === 'romaji');
        const loadedLines: DraggableLyricLine[] = lines.map((l) => ({
          id: l.id,
          text: l.text,
          romanization: l.romanization,
          japaneseText: l.japaneseText,
          ruby: l.furigana,
          furigana: l.furigana,
          translation: l.translation,
          startTime: l.startTime,
          endTime: l.endTime,
          words: l.words,
        }));

        const lrcHasJp = loadedLines.some((l) => jpOrKanjiRegex.test(l.text || ''));
        if (lrcHasJp) setLyricFormat('nihongo');
        setLyricLines(loadedLines);
        if (loadedLines.length > 0) {
          setActiveLineId(loadedLines[0].id);
          if (loadedLines[0].startTime !== null) setMarkerA(loadedLines[0].startTime);
          if (loadedLines[0].endTime !== null) setMarkerB(loadedLines[0].endTime);
        }

        const maxEnd = parsedLrc.lines[parsedLrc.lines.length - 1].endTime;
        if (maxEnd > 0) {
          setAudioDuration((prev) => Math.max(prev, Math.ceil(maxEnd + 5)));
        }

        // Synchronize with root project so Karaoke Tester is populated concurrently
        const lrcProj = lrcToProject(rawLyricsText, songTitle);
        onTranscriptionSuccess(lrcProj);

        void (async () => {
          const enrichedLrc = lrcHasJp ? await enrichLoadedCardsWithKuromoji(loadedLines, 'nihongo') : loadedLines;
          const targetLang = selectedLanguageRef.current || 'English (US)';
          if (
            enrichedLrc.some(
              (l) => !(l.translation || '').trim() && /[A-Za-z\u3040-\u30ff\u4e00-\u9faf]/.test(l.text || '')
            )
          ) {
            await autoTranslateLinesNoAi(enrichedLrc, targetLang, { onlyMissing: true });
          }
        })();

        setIsLoadLyricsLocked(true);
        notify(`LRC parsed: ${loadedLines.length} lines & timers loaded into Transcriber Editor!`);
        return;
      }
    }

    // If pasted text matches any 3rd-party timestamped transcript (.vtt, .ass, .sbv, .xml, .json, .csv, .txt with timestamps)
    const thirdPartyParsed = parseAnyTranscriptOrProjectFile(rawLyricsText);
    if (
      thirdPartyParsed &&
      thirdPartyParsed.kind === 'third-party-transcript' &&
      !thirdPartyParsed.estimatedTimings &&
      thirdPartyParsed.cues.length > 0
    ) {
      if (thirdPartyParsed.title && !songTitle.trim()) setSongTitle(thirdPartyParsed.title);
      if (thirdPartyParsed.artist && !artist.trim()) setArtist(thirdPartyParsed.artist);

      const importedLines = parsedCuesToKaraokeLines(thirdPartyParsed.cues, lyricFormat === 'romaji');
      const loadedLines: DraggableLyricLine[] = importedLines.map((l) => ({
        id: l.id,
        text: l.text,
        romanization: l.romanization,
        japaneseText: l.japaneseText,
        ruby: l.furigana,
        furigana: l.furigana,
        translation: l.translation,
        startTime: l.startTime,
        endTime: l.endTime,
        words: l.words,
      }));

      const hasJp = loadedLines.some((l) => jpOrKanjiRegex.test(l.text || ''));
      if (hasJp) setLyricFormat('nihongo');
      setLyricLines(loadedLines);
      if (loadedLines.length > 0) {
        setActiveLineId(loadedLines[0].id);
        if (loadedLines[0].startTime !== null) setMarkerA(loadedLines[0].startTime);
        if (loadedLines[0].endTime !== null) setMarkerB(loadedLines[0].endTime);
      }

      const maxEnd = thirdPartyParsed.cues[thirdPartyParsed.cues.length - 1].endTime;
      if (maxEnd > 0) {
        setAudioDuration((prev) => Math.max(prev, Math.ceil(maxEnd + 5)));
      }

      const importedProj = parsedTranscriptToProject(thirdPartyParsed, songTitle, !hasJp && lyricFormat === 'romaji');
      onTranscriptionSuccess(importedProj);

      void (async () => {
        const enriched = hasJp ? await enrichLoadedCardsWithKuromoji(loadedLines, 'nihongo') : loadedLines;
        const targetLang = selectedLanguageRef.current || 'English (US)';
        if (
          enriched.some(
            (l) => !(l.translation || '').trim() && /[A-Za-z\u3040-\u30ff\u4e00-\u9faf]/.test(l.text || '')
          )
        ) {
          await autoTranslateLinesNoAi(enriched, targetLang, { onlyMissing: true });
        }
      })();

      setIsLoadLyricsLocked(true);
      notify(`${thirdPartyParsed.formatLabel} parsed: ${loadedLines.length} lines & timers loaded!`);
      return;
    }

    const lines = rawLyricsText.split('\n').map((l) => l.trim()).filter(Boolean);
    const anyLineHasJapanese = lines.some((l) => jpOrKanjiRegex.test(l));
    const now = Date.now();
    let preservedTimedLineCount = 0;

    // Match lines cleanly against existing lyricLines (by index or exact text) so existing Furigana & AI Kanji readings never vanish
    const usedExistingIdx = new Set<number>();
    const normLineText = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

    const newItems: DraggableLyricLine[] = lines.map((text, idx) => {
      let matchedExisting: DraggableLyricLine | undefined;
      const atIdx = lyricLines[idx];
      if (atIdx && !usedExistingIdx.has(idx) && normLineText(atIdx.text) === normLineText(text)) {
        matchedExisting = atIdx;
        usedExistingIdx.add(idx);
      } else {
        const foundIdx = lyricLines.findIndex(
          (cand, ci) => !usedExistingIdx.has(ci) && normLineText(cand.text) === normLineText(text)
        );
        if (foundIdx !== -1) {
          matchedExisting = lyricLines[foundIdx];
          usedExistingIdx.add(foundIdx);
        } else if (atIdx && !usedExistingIdx.has(idx)) {
          matchedExisting = atIdx;
          usedExistingIdx.add(idx);
        }
      }

      const existingLine = matchedExisting;
      const lineId = existingLine?.id || `line-${idx}-${now}`;
      const hasExistingTiming =
        existingLine !== undefined &&
        typeof existingLine.startTime === 'number' &&
        typeof existingLine.endTime === 'number';
      const lineStart = hasExistingTiming && existingLine ? (existingLine.startTime as number) : null;
      const lineEnd = hasExistingTiming && existingLine ? (existingLine.endTime as number) : null;

      if (hasExistingTiming) {
        preservedTimedLineCount++;
      }

      // Preserve complete existing words & Furigana verbatim when the line text matches and readings exist
      const sameExactText = Boolean(existingLine && normLineText(existingLine.text) === normLineText(text));
      const existingWords = existingLine?.words || [];
      const existingHasNoAdjacentDup = existingWords.every((w, wi) => {
        if (wi === 0) return true;
        const curJ = (w.japaneseText || '').trim();
        const prevJ = (existingWords[wi - 1].japaneseText || '').trim();
        return !(curJ && prevJ && jpOrKanjiRegex.test(curJ) && curJ === prevJ);
      });
      const existingHasUsefulReadings =
        sameExactText &&
        existingWords.length > 0 &&
        existingHasNoAdjacentDup &&
        existingWords.some((w) => Boolean((w.furigana || w.ruby || '').trim()) || kanjiRegex.test(w.japaneseText || ''));

      if (existingHasUsefulReadings) {
        const preservedWords: KaraokeWord[] = existingWords.map((w, wIdx) => {
          const wFuri = (w.furigana || w.ruby || '').trim();
          const cleanFuri = kanjiRegex.test(w.japaneseText || w.text) && !kanjiRegex.test(wFuri) ? wFuri : '';
          return {
            ...w,
            id: w.id || `word-${lineId}-${wIdx}-${now}`,
            ruby: cleanFuri,
            furigana: cleanFuri,
          };
        });
        const lineFuri = preservedWords.map((w) => w.furigana || '').filter(Boolean).join(' ').trim();
        return {
          id: lineId,
          text,
          startTime: lineStart,
          endTime: lineEnd,
          romanization: existingLine!.romanization || preservedWords.map((w) => w.romanization || w.text).join(' ').trim(),
          japaneseText: existingLine!.japaneseText || joinJapaneseTokensSmart(preservedWords.map((w) => w.japaneseText || w.text)),
          ruby: lineFuri || existingLine!.ruby || existingLine!.furigana || '',
          furigana: lineFuri || existingLine!.furigana || existingLine!.ruby || '',
          translation: existingLine!.translation || '',
          words: preservedWords,
        };
      }

      // Detect script per line so English or Romaji lines inside any song stay properly tokenized
      const lineHasJp = /[\u3040-\u30ff]/.test(text) || kanjiRegex.test(text);
      const lineIsRomaji = !lineHasJp && lyricFormat === 'romaji';
      const tokens = !lineHasJp
        ? text.split(/\s+/).filter(Boolean)
        : segmentJapaneseText(text);
      const safeTokens = tokens.length > 0 ? tokens : [text];
      const tokenIsEn = classifyLineTokensEnglishVsRomaji(safeTokens, existingLine?.japaneseText);

      // Distribute word timings across existing [lineStart, lineEnd] without modifying line timings
      const lineSpan =
        lineStart !== null && lineEnd !== null
          ? Math.max(0.05, lineEnd - lineStart)
          : 0;
      const totalWeight = safeTokens.reduce((sum, tok) => sum + Math.max(1, tok.length), 0);
      let accumulatedWeight = 0;

      const words: KaraokeWord[] = safeTokens.map((tok, wIdx) => {
        const isTokJapaneseScript = /[\u3040-\u30ff\u4e00-\u9faf]/.test(tok);
        const isEnToken = !isTokJapaneseScript && Boolean(tokenIsEn[wIdx]);
        const trans = offlineTranslateWord(tok, lineIsRomaji, isEnToken);
        const hasWordKanji = kanjiRegex.test(tok);
        const wordRomaji = isEnToken
          ? tok
          : lineIsRomaji
            ? tok
            : (trans.romanization || (wanakana?.toRomaji ? wanakana.toRomaji(tok) : tok)).trim();
        const wordJapanese = isEnToken
          ? tok
          : lineIsRomaji
            ? (trans.japaneseText || tok)
            : tok;
        const rawWordFuri = isEnToken
          ? ''
          : (!lineIsRomaji && hasWordKanji)
            ? (trans.furigana || '').trim()
            : (lineIsRomaji && kanjiRegex.test(wordJapanese) ? (trans.furigana || '').trim() : '');
        const wordFurigana = rawWordFuri && !kanjiRegex.test(rawWordFuri) ? rawWordFuri : '';

        let wStart = 0;
        let wEnd = 0;
        if (lineStart !== null && lineEnd !== null) {
          const tokWeight = Math.max(1, tok.length);
          wStart =
            wIdx === 0
              ? lineStart
              : Number((lineStart + (accumulatedWeight / totalWeight) * lineSpan).toFixed(2));
          accumulatedWeight += tokWeight;
          wEnd =
            wIdx === safeTokens.length - 1
              ? lineEnd
              : Number((lineStart + (accumulatedWeight / totalWeight) * lineSpan).toFixed(2));

          if (wStart > lineEnd) {
            wStart = Math.max(lineStart, Number((lineEnd - 0.02).toFixed(2)));
          }
          if (wEnd <= wStart) {
            wEnd =
              wIdx === safeTokens.length - 1
                ? Math.max(Number((wStart + 0.02).toFixed(2)), lineEnd)
                : Math.min(lineEnd, Number((wStart + 0.02).toFixed(2)));
          }
        }

        const preservedColor = existingLine?.words?.[wIdx]?.color || DEFAULT_WORD_COLOR;

        return {
          id: `word-${lineId}-${wIdx}-${now}`,
          text: tok,
          startTime: wStart,
          endTime: wEnd,
          romanization: wordRomaji,
          japaneseText: wordJapanese,
          ruby: wordFurigana,
          furigana: wordFurigana,
          translation: '',
          color: preservedColor,
        };
      });

      const lineRomaji = words.map((w) => w.romanization || w.text).filter(Boolean).join(' ').trim();
      const carriedCompanionJp =
        lineIsRomaji && sameExactText && existingLine?.japaneseText && jpOrKanjiRegex.test(existingLine.japaneseText)
          ? existingLine.japaneseText
          : '';
      const lineJapanese = carriedCompanionJp || (lineIsRomaji
        ? joinJapaneseTokensSmart(words.map((w) => w.japaneseText || w.text))
        : text);
      const lineFurigana = words.map((w) => w.furigana || '').filter(Boolean).join(' ').trim();

      return {
        id: lineId,
        text,
        startTime: lineStart,
        endTime: lineEnd,
        romanization: lineRomaji,
        japaneseText: lineJapanese,
        ruby: lineFurigana,
        furigana: lineFurigana,
        translation: existingLine?.translation || '',
        words,
      };
    });

    if (anyLineHasJapanese) {
      setLyricFormat('nihongo');
    }

    setLyricLines(newItems);
    setSelectedWordId(null);
    setEditingWordId(null);
    if (newItems.length > 0) {
      const keptActive = newItems.find((item) => item.id === activeLineId) || newItems[0];
      setActiveLineId(keptActive.id);
      if (keptActive.startTime !== null) setMarkerA(keptActive.startTime);
      if (keptActive.endTime !== null) setMarkerB(keptActive.endTime);
    } else {
      setActiveLineId(null);
    }

    // Automatic 0-token Kuromoji pass fills Kanji readings & Furigana, then 0-AI auto-translation fills missing translations
    void (async () => {
      const enriched = await enrichLoadedCardsWithKuromoji(newItems, anyLineHasJapanese ? 'nihongo' : lyricFormat);
      const targetLang = selectedLanguageRef.current || 'English (US)';
      if (
        enriched.some(
          (l) => !(l.translation || '').trim() && /[A-Za-z\u3040-\u30ff\u4e00-\u9faf]/.test(l.text || '')
        )
      ) {
        await autoTranslateLinesNoAi(enriched, targetLang, { onlyMissing: true });
      }
    })();

    setIsLoadLyricsLocked(true);
    if (preservedTimedLineCount > 0) {
      notify(
        `Loaded ${newItems.length} lyric lines (${preservedTimedLineCount} line timings kept & word timings redistributed)!`
      );
    } else {
      notify(`Loaded ${newItems.length} lyric lines with Japanese word segmentation!`);
    }
  };

  // Helper to ensure line has valid words structure and rescale proportionately if timestamps shift
  const ensureLineWords = (
    line: DraggableLyricLine,
    start: number,
    end: number,
    forceRescale = false
  ): KaraokeWord[] => {
    const lineDuration = Math.max(0.2, end - start);

    if (line.words && line.words.length > 0) {
      const hasRealTimings = line.words.some((w) => w.endTime > w.startTime);
      if (!forceRescale && hasRealTimings) {
        return line.words;
      }

      if (!hasRealTimings) {
        const timePerWord = lineDuration / line.words.length;
        return line.words.map((w, wIdx) => ({
          ...w,
          startTime: Number((start + wIdx * timePerWord).toFixed(2)),
          endTime: Number((start + (wIdx + 1) * timePerWord).toFixed(2)),
        }));
      }

      const oldStart = line.startTime ?? start;
      const oldEnd = line.endTime ?? end;
      const oldDuration = Math.max(0.1, oldEnd - oldStart);

      return line.words.map((w) => {
        const relStart = Math.max(0, (w.startTime - oldStart) / oldDuration);
        const relEnd = Math.min(1, Math.max(relStart + 0.04, (w.endTime - oldStart) / oldDuration));
        return {
          ...w,
          startTime: Number((start + relStart * lineDuration).toFixed(2)),
          endTime: Number((start + relEnd * lineDuration).toFixed(2)),
        };
      });
    }

    const kanjiRegex = /[\u4e00-\u9faf\u3400-\u4dbf]/;
    const lineHasJapanese = /[\u3040-\u30ff]/.test(line.text || line.japaneseText || '') || kanjiRegex.test(line.text || line.japaneseText || '');
    const lineIsRomaji = !lineHasJapanese && isRomaji;

    const rawTokens = !lineHasJapanese
      ? line.text.split(/\s+/).filter(Boolean)
      : segmentJapaneseText(line.text);
    const tokens = rawTokens.length > 0 ? rawTokens : [line.text];
    const tokenIsEn = classifyLineTokensEnglishVsRomaji(tokens, line.japaneseText);
    const timePerWord = lineDuration / tokens.length;

    return tokens.map((w, wIdx) => {
      const isTokJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(w);
      const isEnToken = !isTokJp && Boolean(tokenIsEn[wIdx]);
      const trans = offlineTranslateWord(w, lineIsRomaji, isEnToken);
      const hasWordKanji = kanjiRegex.test(w);
      const wordRomaji = isEnToken
        ? w
        : lineIsRomaji
          ? w
          : (trans.romanization || (wanakana?.toRomaji ? wanakana.toRomaji(w) : w)).trim();
      const wordJapanese = isEnToken ? w : lineIsRomaji ? (trans.japaneseText || w) : w;
      const wordFurigana = isEnToken
        ? ''
        : (!lineIsRomaji && hasWordKanji)
          ? (trans.furigana || '').trim()
          : (lineIsRomaji && kanjiRegex.test(wordJapanese) ? (trans.furigana || '').trim() : '');

      return {
        id: `word-${line.id}-${wIdx}-${Date.now()}`,
        text: w,
        ruby: wordFurigana,
        furigana: wordFurigana,
        romanization: wordRomaji,
        japaneseText: wordJapanese,
        translation: '',
        startTime: Number((start + wIdx * timePerWord).toFixed(2)),
        endTime: Number((start + (wIdx + 1) * timePerWord).toFixed(2)),
        color: DEFAULT_WORD_COLOR,
      };
    });
  };

  // Synchronize or initialize words whenever an active line has timestamps
  useEffect(() => {
    if (activeLine && activeLine.startTime !== null && activeLine.endTime !== null) {
      if (!activeLine.words || activeLine.words.length === 0) {
        const words = ensureLineWords(activeLine, activeLine.startTime, activeLine.endTime);
        setLyricLines((prev) =>
          prev.map((l) => (l.id === activeLine.id ? { ...l, words } : l))
        );
      }
    }
  }, [activeLineId, activeLine?.startTime, activeLine?.endTime]);

  // Unified media control helpers (works seamlessly across local Audio and YouTube video player)
  const getMediaCurrentTime = (): number => {
    if (audioRef.current && audioUrl) return audioRef.current.currentTime;
    if (ytPlayerRef.current && isYouTubeMode) return ytPlayerRef.current.getCurrentTime();
    return currentTimeRef.current;
  };

  const mediaSeek = (seconds: number) => {
    const clamped = Math.max(0, Math.min(seconds, audioDuration || seconds));
    setCurrentTime(clamped);
    if (audioRef.current && audioUrl) {
      audioRef.current.currentTime = clamped;
    }
    if (ytPlayerRef.current && isYouTubeMode) {
      ytPlayerRef.current.seekTo(clamped, true);
    }
  };

  const mediaPlay = (rate: number = playbackSpeed) => {
    if (audioRef.current && audioUrl) {
      audioRef.current.playbackRate = rate;
      audioRef.current.play().catch(console.warn);
    } else if (ytPlayerRef.current && isYouTubeMode) {
      ytPlayerRef.current.setPlaybackRate(rate);
      ytPlayerRef.current.play();
    }
  };

  const mediaPause = () => {
    if (audioRef.current) {
      audioRef.current.pause();
    }
    if (ytPlayerRef.current) {
      ytPlayerRef.current.pause();
    }
  };

  const mediaSetRate = (rate: number) => {
    setPlaybackSpeed(rate);
    if (audioRef.current) audioRef.current.playbackRate = rate;
    if (ytPlayerRef.current && isYouTubeMode) ytPlayerRef.current.setPlaybackRate(rate);
  };

  const handleMediaTimeUpdate = (cur: number) => {
    if (
      activeDraggingHandleRef.current === 'trimmed-playhead' ||
      activeDraggingHandleRef.current === 'playhead'
    ) {
      return;
    }
    setCurrentTime(cur);
    if (isPlaying && selectedWordId) {
      setSelectedWordId(null);
    }
    if (isTapSyncActive && activeLine && activeLine.endTime !== null && cur >= activeLine.endTime) {
      handleFinishTapSyncAtLineEnd();
      return;
    }
    const targetRange = playRangeTargetRef.current;
    if (targetRange) {
      if (!targetRange.hasEnteredRange) {
        if (cur < targetRange.endTime - 0.03) {
          targetRange.hasEnteredRange = true;
        } else if (!targetRange.startedAt || Date.now() - targetRange.startedAt < 1500) {
          return;
        }
      }
      if (cur >= targetRange.endTime) {
        if (targetRange.loop && targetRange.loopStart !== undefined) {
          targetRange.hasEnteredRange = false;
          targetRange.startedAt = Date.now();
          mediaSeek(targetRange.loopStart);
        } else {
          playRangeTargetRef.current = null;
          mediaPause();
          if (audioRef.current && audioUrl) {
            audioRef.current.currentTime = targetRange.endTime;
          }
          setCurrentTime(targetRange.endTime);
          setIsPlaying(false);
          if (targetRange.clearWordAudition) {
            setActiveWordIdAuditioning(null);
          }
        }
      }
    }
  };

  // Audio / Video Playback controls
  const togglePlay = () => {
    if (!hasMediaSource) return;
    playRangeTargetRef.current = null;
    if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);

    if (isPlaying) {
      mediaPause();
      setIsPlaying(false);
    } else {
      mediaPlay(playbackSpeed);
      setIsPlaying(true);
    }
  };

  const playFromTime = (targetTime: number) => {
    const clamped = Math.max(0, Math.min(targetTime, audioDuration || targetTime));
    if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);
    playRangeTargetRef.current = null;
    mediaSeek(clamped);
    if (hasMediaSource) {
      mediaPlay(playbackSpeed);
      setIsPlaying(true);
    }
  };

  const playFromTimeRef = useRef(playFromTime);
  playFromTimeRef.current = playFromTime;
  const pauseFromPlayheadRef = useRef(() => {
    playRangeTargetRef.current = null;
    if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);
    mediaPause();
    setIsPlaying(false);
  });
  pauseFromPlayheadRef.current = () => {
    playRangeTargetRef.current = null;
    if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);
    mediaPause();
    setIsPlaying(false);
  };

  // Play selection [Marker A to Marker B]
  const handlePlaySelection = () => {
    if (!hasMediaSource) return;
    if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);

    const segStart = Math.max(0, markerA);
    const segEnd = Math.max(segStart + 0.15, markerB);

    mediaSeek(segStart);
    playRangeTargetRef.current = {
      endTime: segEnd,
      hasEnteredRange: false,
      startedAt: Date.now(),
    };
    mediaPlay(playbackSpeed);
    setIsPlaying(true);

    if (audioRef.current && audioUrl) {
      const durationMs = Math.max(80, (segEnd - segStart) * 1000 * (1 / playbackSpeed));
      loopTimeoutRef.current = window.setTimeout(() => {
        if (audioRef.current && audioUrl) {
          playRangeTargetRef.current = null;
          audioRef.current.pause();
          audioRef.current.currentTime = segEnd;
          setCurrentTime(segEnd);
          setIsPlaying(false);
        }
      }, durationMs);
    }
  };

  // Play/Pause trimmed line [startTime -> endTime]
  const handleTogglePlayTrimmedLine = () => {
    if (!hasMediaSource || !activeLine || activeLine.startTime === null || activeLine.endTime === null) return;

    if (isPlaying) {
      playRangeTargetRef.current = null;
      if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);
      mediaPause();
      setIsPlaying(false);
      return;
    }

    handlePlayTrimmedLine(trimmedIsLooping, true);
  };

  const handlePlayTrimmedLine = (loop = trimmedIsLooping, allowResume = false) => {
    if (!hasMediaSource || !activeLine || activeLine.startTime === null || activeLine.endTime === null) return;
    if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);

    const lineStart = Math.max(0, activeLine.startTime);
    const lineEnd = Math.max(lineStart + 0.15, activeLine.endTime);

    let startPos = lineStart;
    if (allowResume && currentTime >= lineStart && currentTime < lineEnd - 0.08) {
      startPos = currentTime;
    }

    mediaSeek(startPos);
    playRangeTargetRef.current = {
      endTime: lineEnd,
      loop,
      loopStart: lineStart,
      hasEnteredRange: false,
      startedAt: Date.now(),
    };
    mediaPlay(playbackSpeed);
    setIsPlaying(true);

    if (audioRef.current && audioUrl) {
      const durationMs = Math.max(100, (lineEnd - startPos) * 1000 * (1 / playbackSpeed));
      loopTimeoutRef.current = window.setTimeout(() => {
        if (audioRef.current && audioUrl) {
          if (loop && activeLineId === activeLine.id) {
            handlePlayTrimmedLine(true, false);
          } else {
            playRangeTargetRef.current = null;
            audioRef.current.pause();
            audioRef.current.currentTime = lineEnd;
            setCurrentTime(lineEnd);
            setIsPlaying(false);
          }
        }
      }, durationMs);
    }
  };

  // Play single isolated word
  const playSingleWord = (word: KaraokeWord) => {
    if (!hasMediaSource) return;
    if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);

    const wStart = Math.max(0, word.startTime);
    const wEnd = Math.max(wStart + 0.1, word.endTime);

    mediaSeek(wStart);
    playRangeTargetRef.current = {
      endTime: wEnd,
      clearWordAudition: true,
      hasEnteredRange: false,
      startedAt: Date.now(),
    };
    mediaPlay(playbackSpeed);
    setIsPlaying(true);
    setActiveWordIdAuditioning(word.id);

    if (audioRef.current && audioUrl) {
      const durationMs = Math.max(80, (wEnd - wStart) * 1000 * (1 / playbackSpeed));
      loopTimeoutRef.current = window.setTimeout(() => {
        if (audioRef.current && audioUrl) {
          playRangeTargetRef.current = null;
          audioRef.current.pause();
          setIsPlaying(false);
          setActiveWordIdAuditioning(null);
        }
      }, durationMs);
    }
  };

  // Direct zoomed player above to this word's exact timing and scroll view to it
  const handleWordCardClick = (word: KaraokeWord) => {
    setSelectedWordId(word.id);
    handleSeek(word.startTime);
    const el = trimmedWaveformRef.current || detailPlayerSectionRef.current || document.getElementById('zoomed-word-level-waveform');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  // Direct to small word card below when player's word slice above is clicked
  const handleSelectWordFromPlayer = (word: KaraokeWord) => {
    setSelectedWordId(word.id);
    handleSeek(word.startTime);
    const cardEl = document.getElementById(`word-card-${word.id}`);
    cardEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  // Word Color Handlers: Update, Copy, Paste, Reset
  const handleUpdateWordColor = (wordId: string, color: string) => {
    setLyricLines((prev) =>
      prev.map((l) => {
        if (l.id === activeLineId && l.words) {
          return {
            ...l,
            words: l.words.map((w) => (w.id === wordId ? { ...w, color } : w)),
          };
        }
        return l;
      })
    );
  };

  const handleCopyWordColor = (wordId: string, color: string) => {
    const c = color && color !== 'default' ? color : DEFAULT_WORD_COLOR;
    setCopiedWordColor(c);
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(c).catch(() => {});
    }
    setJustCopiedWordId(wordId);
    setTimeout(() => setJustCopiedWordId(null), 1500);
    notify(`Copied color ${c.toUpperCase()}`);
  };

  const handlePasteWordColor = (wordId: string) => {
    if (!copiedWordColor) {
      notify('No color copied yet. Click Copy on a word first.');
      return;
    }
    handleUpdateWordColor(wordId, copiedWordColor);
    setJustPastedWordId(wordId);
    setTimeout(() => setJustPastedWordId(null), 1500);
    notify(`Pasted color ${copiedWordColor.toUpperCase()} to word`);
  };

  const handleResetWordColor = (wordId: string) => {
    handleUpdateWordColor(wordId, DEFAULT_WORD_COLOR);
    notify(`Reset color to default (${DEFAULT_WORD_COLOR})`);
  };

  // Tap to Sync for Zoomed Word-Level Waveform: Handlers
  const finalizeTapTimings = (timestamps: number[]) => {
    if (!activeLine || activeLine.startTime === null || activeLine.endTime === null) return;
    const lineStart = activeLine.startTime;
    const lineEnd = activeLine.endTime;
    const words = activeLine.words && activeLine.words.length > 0
      ? activeLine.words
      : ensureLineWords(activeLine, lineStart, lineEnd, true);

    if (words.length === 0) return;

    const n = words.length;
    const boundaries: number[] = [lineStart];

    timestamps.forEach((t) => {
      const clamped = Number(Math.max(lineStart + 0.04, Math.min(lineEnd - 0.04, t)).toFixed(2));
      const last = boundaries[boundaries.length - 1];
      if (clamped > last + 0.03 && boundaries.length < n) {
        boundaries.push(clamped);
      }
    });

    while (boundaries.length < n) {
      const last = boundaries[boundaries.length - 1];
      const remainingSlots = n - boundaries.length;
      const step = Math.max(0.08, (lineEnd - last) / (remainingSlots + 1));
      boundaries.push(Number((last + step).toFixed(2)));
    }
    boundaries.push(lineEnd);

    const updatedWords: KaraokeWord[] = words.map((w, i) => {
      const wStart = boundaries[i];
      const wEnd = Math.max(wStart + 0.04, boundaries[i + 1]);
      return {
        ...w,
        startTime: Number(wStart.toFixed(2)),
        endTime: Number(wEnd.toFixed(2)),
      };
    });

    setLyricLines((prev) =>
      prev.map((l) => (l.id === activeLine.id ? { ...l, words: updatedWords } : l))
    );

    playRangeTargetRef.current = null;
    mediaPause();
    mediaSeek(lineEnd);
    setIsPlaying(false);
    if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);
    setIsTapSyncActive(false);
    setTapWordIndex(0);
    setTapTimestamps([]);

    notify(`Word synchronization applied to Line #${activeLineIndex + 1}!`);
  };

  const handleFinishTapSyncAtLineEnd = () => {
    playRangeTargetRef.current = null;
    mediaPause();
    if (activeLine && activeLine.endTime !== null) {
      mediaSeek(activeLine.endTime);
    }
    setIsPlaying(false);
    if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);

    if (isTapSyncActive && activeLine) {
      finalizeTapTimings(tapTimestamps);
    }
  };

  const handleStartTapSync = () => {
    if (!hasMediaSource || !activeLine || activeLine.startTime === null || activeLine.endTime === null) {
      notify('Please load an audio/YouTube source and select a line with valid timing first.');
      return;
    }

    if (isTapSyncActive) {
      handleStopTapSync();
      return;
    }

    const words = activeLine.words && activeLine.words.length > 0
      ? activeLine.words
      : ensureLineWords(activeLine, activeLine.startTime, activeLine.endTime, true);

    if (words.length === 0) {
      notify('This line has no words to sync.');
      return;
    }

    if (words.length === 1) {
      finalizeTapTimings([]);
      return;
    }

    if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);

    setIsTapSyncActive(true);
    setTapWordIndex(1);
    setTapTimestamps([]);

    mediaSeek(activeLine.startTime);
    playRangeTargetRef.current = { endTime: activeLine.endTime };
    mediaPlay(playbackSpeed);
    setIsPlaying(true);

    if (audioRef.current && audioUrl) {
      const durationMs = Math.max(100, (activeLine.endTime - activeLine.startTime) * 1000 * (1 / playbackSpeed));
      loopTimeoutRef.current = window.setTimeout(() => {
        handleFinishTapSyncAtLineEnd();
      }, durationMs);
    }
  };

  const handleTapNextWord = () => {
    if (!isTapSyncActive || !activeLine || activeLine.startTime === null || activeLine.endTime === null) return;
    const nowTime = getMediaCurrentTime();
    const time = Number(Math.min(activeLine.endTime, Math.max(activeLine.startTime, nowTime)).toFixed(2));

    const words =
      activeLine.words && activeLine.words.length > 0
        ? activeLine.words
        : ensureLineWords(activeLine, activeLine.startTime, activeLine.endTime, true);
    const currentIdx = Math.max(1, tapWordIndex);
    const newTimestamps = [...tapTimestamps, time];
    setTapTimestamps(newTimestamps);

    const nextIdx = currentIdx + 1;
    setTapWordIndex(nextIdx);

    if (nextIdx >= words.length) {
      finalizeTapTimings(newTimestamps);
    }
  };

  const handleStopTapSync = () => {
    playRangeTargetRef.current = null;
    if (isPlaying) {
      mediaPause();
      setIsPlaying(false);
    }
    if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);
    setIsTapSyncActive(false);
    setTapWordIndex(0);
    setTapTimestamps([]);
  };

  const handleRestartTapSync = () => {
    if (!hasMediaSource || !activeLine || activeLine.startTime === null || activeLine.endTime === null) return;
    const words =
      activeLine.words && activeLine.words.length > 0
        ? activeLine.words
        : ensureLineWords(activeLine, activeLine.startTime, activeLine.endTime, true);
    if (words.length <= 1) {
      finalizeTapTimings([]);
      return;
    }
    if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);

    setTapWordIndex(1);
    setTapTimestamps([]);
    setIsTapSyncActive(true);

    mediaSeek(activeLine.startTime);
    playRangeTargetRef.current = { endTime: activeLine.endTime };
    mediaPlay(playbackSpeed);
    setIsPlaying(true);

    if (audioRef.current && audioUrl) {
      const durationMs = Math.max(100, (activeLine.endTime - activeLine.startTime) * 1000 * (1 / playbackSpeed));
      loopTimeoutRef.current = window.setTimeout(() => {
        handleFinishTapSyncAtLineEnd();
      }, durationMs);
    }
  };

  // Reset tap sync if active line changes
  useEffect(() => {
    if (isTapSyncActive) {
      playRangeTargetRef.current = null;
      if (isPlaying) {
        mediaPause();
        setIsPlaying(false);
      }
      if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);
    }
    setIsTapSyncActive(false);
    setTapWordIndex(0);
    setTapTimestamps([]);
  }, [activeLineId]);

  // Seek time
  const handleSeek = (newTime: number) => {
    mediaSeek(newTime);
  };

  // Audio file selection with automatic song title and artist detection
  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const f = e.target.files[0];
      setYoutubeVideoId('');
      setYoutubeUrl('');
      setSpotifyTrackId('');
      setSpotifyUrl('');
      setSpotifyCoverUrl('');
      setAudioFile(f);
      setLoadedAudioFileName(f.name);
      setLoadedAudioFilePath(getLocalFilePath(f));
      const url = URL.createObjectURL(f);
      setAudioUrl(url);

      const parsed = parseAudioFileName(f.name);
      if (!songTitle.trim() && parsed.title) setSongTitle(parsed.title);
      if (!artist.trim() && parsed.artist) setArtist(parsed.artist);

      notify(
        parsed.artist
          ? `Audio file loaded: ${songTitle.trim() || parsed.title} - ${artist.trim() || parsed.artist}`
          : `Audio file loaded: ${songTitle.trim() || parsed.title}`
      );
    }
  };

  // Zoom & visible time window for Player Line visual waveform
  const safeDuration = audioDuration > 0 ? audioDuration : 1;
  const clampedZoom = Math.max(1, Math.min(80, zoomLevel));
  const visibleDuration =
    clampedZoom <= 1.01 ? safeDuration : Math.max(0.25, safeDuration / clampedZoom);
  const effectiveViewStart =
    clampedZoom <= 1.01
      ? 0
      : Math.max(0, Math.min(viewStartTime, Math.max(0, safeDuration - visibleDuration)));
  const effectiveViewEnd = Math.min(safeDuration, effectiveViewStart + visibleDuration);

  const zoomViewportRef = useRef({
    safeDuration,
    clampedZoom,
    visibleDuration,
    effectiveViewStart,
    effectiveViewEnd,
    markerA,
    markerB,
    currentTime,
  });
  zoomViewportRef.current = {
    safeDuration,
    clampedZoom,
    visibleDuration,
    effectiveViewStart,
    effectiveViewEnd,
    markerA,
    markerB,
    currentTime,
  };

  const applyWaveformZoom = (
    targetZoom: number,
    anchorTime?: number,
    anchorRatio?: number
  ) => {
    const snap = zoomViewportRef.current;
    const dur = snap.safeDuration;
    let nextZoom = Math.max(1, Math.min(80, targetZoom));
    if (nextZoom < 1.06) nextZoom = 1.0;

    if (nextZoom <= 1.01) {
      setZoomLevel(1.0);
      setViewStartTime(0);
      return;
    }

    const prevStart = snap.effectiveViewStart;
    const prevSpan = snap.visibleDuration;
    const nextSpan = Math.max(0.25, dur / nextZoom);

    let chosenTime = anchorTime;
    let chosenRatio = anchorRatio;

    if (chosenTime === undefined) {
      const abMid = (snap.markerA + snap.markerB) / 2;
      if (snap.currentTime >= prevStart && snap.currentTime <= prevStart + prevSpan) {
        chosenTime = snap.currentTime;
        chosenRatio = (chosenTime - prevStart) / (prevSpan || 1);
      } else if (abMid >= prevStart && abMid <= prevStart + prevSpan) {
        chosenTime = abMid;
        chosenRatio = (chosenTime - prevStart) / (prevSpan || 1);
      } else {
        chosenTime = prevStart + prevSpan / 2;
        chosenRatio = 0.5;
      }
    }

    const ratio = Math.max(0, Math.min(1, chosenRatio ?? 0.5));
    const nextStart = Math.max(0, Math.min(chosenTime - ratio * nextSpan, Math.max(0, dur - nextSpan)));
    setZoomLevel(Number(nextZoom.toFixed(2)));
    setViewStartTime(Number(nextStart.toFixed(3)));
  };

  const handleZoomStep = (direction: 'in' | 'out') => {
    const snap = zoomViewportRef.current;
    const factor = 1.45;
    const nextZoom = direction === 'in' ? snap.clampedZoom * factor : snap.clampedZoom / factor;
    applyWaveformZoom(nextZoom);
  };

  const handleZoomFocusSelection = () => {
    const dur = safeDuration;
    const abSpan = Math.max(0.25, markerB - markerA);
    const targetSpan = Math.min(dur, Math.max(0.4, abSpan * 1.6));
    const nextZoom = Math.max(1, Math.min(80, dur / targetSpan));
    if (nextZoom <= 1.06) {
      applyWaveformZoom(1.0);
      return;
    }
    const nextSpan = Math.max(0.25, dur / nextZoom);
    const mid = (markerA + markerB) / 2;
    const nextStart = Math.max(0, Math.min(mid - nextSpan / 2, Math.max(0, dur - nextSpan)));
    setZoomLevel(Number(nextZoom.toFixed(2)));
    setViewStartTime(Number(nextStart.toFixed(3)));
  };

  const scrollWaveformToTime = (targetTime: number) => {
    const snap = zoomViewportRef.current;
    if (snap.clampedZoom <= 1.01) return;
    const nextStart = Math.max(
      0,
      Math.min(targetTime - snap.visibleDuration / 2, Math.max(0, snap.safeDuration - snap.visibleDuration))
    );
    setViewStartTime(Number(nextStart.toFixed(3)));
  };

  // Native non-passive mouse wheel zoom & horizontal pan on Player Line waveform
  useEffect(() => {
    const el = waveformContainerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const snap = zoomViewportRef.current;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;

      const isHorizontalPan =
        snap.clampedZoom > 1.01 &&
        (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY));

      if (isHorizontalPan) {
        e.preventDefault();
        e.stopPropagation();
        const rawDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const panSec = (rawDelta / rect.width) * snap.visibleDuration * 0.9;
        const nextStart = Math.max(
          0,
          Math.min(snap.effectiveViewStart + panSec, Math.max(0, snap.safeDuration - snap.visibleDuration))
        );
        setViewStartTime(Number(nextStart.toFixed(3)));
        return;
      }

      if (Math.abs(e.deltaY) < 0.5) return;
      e.preventDefault();
      e.stopPropagation();

      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const anchorTime = snap.effectiveViewStart + ratio * snap.visibleDuration;
      const stepIntensity = Math.min(1.5, Math.max(1.12, 1 + Math.abs(e.deltaY) * 0.0022));
      const nextZoom =
        e.deltaY < 0 ? snap.clampedZoom * stepIntensity : snap.clampedZoom / stepIntensity;
      applyWaveformZoom(nextZoom, anchorTime, ratio);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // High-resolution visible bars within the current zoomed window
  const visibleWaveformBars = useMemo(() => {
    const barCount = 180;
    const total = peaks.length || 1;
    const bars: Array<{ heightPct: number; time: number }> = [];
    for (let i = 0; i < barCount; i++) {
      const frac = (i + 0.5) / barCount;
      const barTime = effectiveViewStart + frac * visibleDuration;
      const pIdx = Math.max(0, Math.min(total - 1, Math.floor((barTime / safeDuration) * total)));
      bars.push({
        heightPct: Math.max(8, (peaks[pIdx] ?? 0.3) * 85),
        time: barTime,
      });
    }
    return bars;
  }, [peaks, safeDuration, effectiveViewStart, visibleDuration]);

  // Convert client X to time (in seconds) on main waveform respecting live zoom viewport
  const getTimeFromClientX = (clientX: number): number => {
    if (!waveformContainerRef.current) return 0;
    const snap = zoomViewportRef.current;
    const rect = waveformContainerRef.current.getBoundingClientRect();
    const offsetX = Math.max(0, Math.min(clientX - rect.left, rect.width));
    const ratio = rect.width > 0 ? offsetX / rect.width : 0;
    const rawTime = snap.effectiveViewStart + ratio * snap.visibleDuration;
    return Number(Math.max(0, Math.min(snap.safeDuration, rawTime)).toFixed(2));
  };

  // Main Waveform viewport ratios & collision detection
  const spanDenom = visibleDuration || 1;
  const aRatioRaw = (markerA - effectiveViewStart) / spanDenom;
  const bRatioRaw = (markerB - effectiveViewStart) / spanDenom;
  const playheadRatioRaw = (currentTime - effectiveViewStart) / spanDenom;

  const aRatio = Math.max(0, Math.min(aRatioRaw, 1));
  const bRatio = Math.max(0, Math.min(bRatioRaw, 1));
  const selLeftPct = Math.max(0, Math.min(1, aRatioRaw)) * 100;
  const selRightPct = Math.max(0, Math.min(1, bRatioRaw)) * 100;
  const selWidthPct = Math.max(0, selRightPct - selLeftPct);
  const showMarkerA = aRatioRaw >= -0.02 && aRatioRaw <= 1.02;
  const showMarkerB = bRatioRaw >= -0.02 && bRatioRaw <= 1.02;
  const showPlayhead = playheadRatioRaw >= -0.005 && playheadRatioRaw <= 1.005;

  // Keep newly selected lyric line visible if user is zoomed in elsewhere
  useEffect(() => {
    if (!activeLine || activeLine.startTime === null || activeLine.endTime === null) return;
    const snap = zoomViewportRef.current;
    if (snap.clampedZoom <= 1.01) return;
    const lineMid = (activeLine.startTime + activeLine.endTime) / 2;
    if (lineMid < snap.effectiveViewStart || lineMid > snap.effectiveViewEnd) {
      const nextStart = Math.max(
        0,
        Math.min(lineMid - snap.visibleDuration / 2, Math.max(0, snap.safeDuration - snap.visibleDuration))
      );
      setViewStartTime(Number(nextStart.toFixed(3)));
    }
  }, [activeLineId]);

  // Detect when Marker B overlaps / covers Marker A horizontally
  // When pixel distance is under 28px, Marker B's badge drops slightly below Marker A
  const isMarkersOverlapping = useMemo(() => {
    if (!showMarkerA || !showMarkerB) return false;
    const pixelDistance = Math.abs(bRatioRaw - aRatioRaw) * (waveformWidth || 800);
    return (
      pixelDistance < 28 ||
      (visibleDuration > 0 && (markerB - markerA) <= 0.8 && pixelDistance < 36)
    );
  }, [showMarkerA, showMarkerB, aRatioRaw, bRatioRaw, waveformWidth, visibleDuration, markerB, markerA]);

  // Mouse down on main waveform
  const handleWaveformMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const time = getTimeFromClientX(e.clientX);

    const aXRatio = aRatioRaw;
    const bXRatio = bRatioRaw;
    const clickRatio = (time - effectiveViewStart) / spanDenom;
    const threshold = Math.max(0.015, 14 / (waveformWidth || 800));

    const handleEl = target.closest('[data-handle]') as HTMLElement | null;
    const handleType = handleEl?.getAttribute('data-handle');

    // 1. Direct click on Marker A, Marker B, Playhead, or Region grab pill
    if (handleType === 'A') {
      mainWaveformClickMetaRef.current = null;
      setActiveDraggingHandle('A');
      return;
    }
    if (handleType === 'B') {
      mainWaveformClickMetaRef.current = null;
      setActiveDraggingHandle('B');
      return;
    }
    if (handleType === 'playhead') {
      mainWaveformClickMetaRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        time: currentTime,
        mode: 'playhead-handle',
        hasDragged: false,
        wasPlaying: isPlaying,
      };
      setActiveDraggingHandle('playhead');
      return;
    }
    if (handleType === 'region-pill') {
      mainWaveformClickMetaRef.current = null;
      regionDragOriginRef.current = {
        startA: markerA,
        startB: markerB,
        dragStartTime: time,
      };
      setDragOffset(time - markerA);
      setActiveDraggingHandle('region');
      return;
    }

    // 2. Click near markers on the waveform container
    const rect = waveformContainerRef.current?.getBoundingClientRect();
    const offsetY = rect ? e.clientY - rect.top : 0;
    const distToA = showMarkerA ? Math.abs(clickRatio - aXRatio) : Infinity;
    const distToB = showMarkerB ? Math.abs(clickRatio - bXRatio) : Infinity;
    const distToPlayhead = showPlayhead ? Math.abs(clickRatio - playheadRatioRaw) : Infinity;

    // Prioritize white playhead if clicking directly on the white line inside A-B
    if (distToPlayhead < Math.min(threshold, distToA, distToB) && distToPlayhead < 0.012) {
      mainWaveformClickMetaRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        time: currentTime,
        mode: 'playhead-handle',
        hasDragged: false,
        wasPlaying: isPlaying,
      };
      setActiveDraggingHandle('playhead');
      return;
    }

    if (isMarkersOverlapping && (distToA < 0.04 || distToB < 0.04)) {
      mainWaveformClickMetaRef.current = null;
      // In overlapping mode, Marker A badge is at the top (y <= 22), Marker B badge is slightly below (y > 22)
      if (offsetY <= 22) {
        setActiveDraggingHandle('A');
        return;
      }
      if (offsetY > 22 && offsetY <= 48) {
        setActiveDraggingHandle('B');
        return;
      }
      // Below the badges, on the waveform canvas:
      if (bXRatio > 0.94 && clickRatio <= bXRatio) {
        setActiveDraggingHandle('A');
        return;
      }
      if (aXRatio < 0.06 && clickRatio >= aXRatio) {
        setActiveDraggingHandle('B');
        return;
      }
      if (distToA <= distToB) {
        setActiveDraggingHandle('A');
      } else {
        setActiveDraggingHandle('B');
      }
      return;
    }

    // Inside [A..B], limit the edge-grab margin so narrow regions still leave the middle draggable
    const innerEdgeMargin =
      bXRatio > aXRatio ? Math.min(threshold, (bXRatio - aXRatio) * 0.25) : threshold;

    // Standard non-overlapping handle selection
    if (
      (clickRatio <= aXRatio && distToA < threshold) ||
      (clickRatio > aXRatio && distToA < innerEdgeMargin && distToA <= distToB)
    ) {
      mainWaveformClickMetaRef.current = null;
      setActiveDraggingHandle('A');
    } else if (
      (clickRatio >= bXRatio && distToB < threshold) ||
      (clickRatio < bXRatio && distToB < innerEdgeMargin)
    ) {
      mainWaveformClickMetaRef.current = null;
      if (bXRatio > 0.94 && clickRatio <= aXRatio + 0.01) {
        setActiveDraggingHandle('A');
      } else {
        setActiveDraggingHandle('B');
      }
    } else if ((clickRatio > aXRatio && clickRatio < bXRatio) || handleType === 'region') {
      // Between A and B: quick click jumps playhead & plays from clicked time; drag shifts both A & B together
      regionDragOriginRef.current = {
        startA: markerA,
        startB: markerB,
        dragStartTime: time,
      };
      mainWaveformClickMetaRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        time,
        mode: 'region',
        hasDragged: false,
        wasPlaying: isPlaying,
      };
      setDragOffset(time - markerA);
      setActiveDraggingHandle('region');
    } else {
      // Clicking outside [A..B] moves playhead and plays on click (or scrubs when dragged)
      mainWaveformClickMetaRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        time,
        mode: 'playhead-seek',
        hasDragged: false,
        wasPlaying: isPlaying,
      };
      handleSeek(time);
      setActiveDraggingHandle('playhead');
    }
  };

  // Global mouse move for handles and word dividers
  const handleMouseMove = (e: MouseEvent) => {
    const draggingHandle = activeDraggingHandleRef.current;
    if (!draggingHandle) return;

    // Word divider dragging on Trimmed Waveform (rAF-coalesced preview, committed on mouseup)
    if (draggingHandle === 'word-divider') {
      const idx = draggingWordDividerIndexRef.current;
      if (
        idx !== null &&
        activeLine &&
        activeLine.startTime !== null &&
        activeLine.endTime !== null
      ) {
        latestMouseClientXRef.current = e.clientX;
        if (!dragRafRef.current) {
          dragRafRef.current = requestAnimationFrame(() => {
            dragRafRef.current = null;
            const rect =
              trimmedWaveformRectRef.current ||
              trimmedWaveformRef.current?.getBoundingClientRect() ||
              null;
            if (
              !rect ||
              rect.width <= 0 ||
              activeLine.startTime === null ||
              activeLine.endTime === null
            ) {
              return;
            }
            const offsetX = Math.max(0, Math.min(latestMouseClientXRef.current - rect.left, rect.width));
            const ratio = offsetX / rect.width;
            const lineDuration = activeLine.endTime - activeLine.startTime;
            const rawTime = activeLine.startTime + ratio * lineDuration;

            const bounds = draggingDividerBoundsRef.current;
            let minTime = bounds?.minTime;
            let maxTime = bounds?.maxTime;
            if (minTime === undefined || maxTime === undefined) {
              const words = activeLine.words || [];
              const w1 = words[idx];
              const w2 = words[idx + 1];
              if (!w1 || !w2) return;
              minTime = w1.startTime + 0.04;
              maxTime = w2.endTime - 0.04;
              draggingDividerBoundsRef.current = { minTime, maxTime };
            }
            const clampedTime = Number(Math.max(minTime, Math.min(maxTime, rawTime)).toFixed(2));
            const prevPreview = draggingWordDividerPreviewRef.current;
            if (!prevPreview || prevPreview.divIdx !== idx || prevPreview.time !== clampedTime) {
              const nextPreview = { divIdx: idx, time: clampedTime };
              draggingWordDividerPreviewRef.current = nextPreview;
              setDraggingWordDividerPreview(nextPreview);
            }
          });
        }
      }
      return;
    }

    // Trimmed playhead dragging on Zoomed Word-Level Waveform (rAF-coalesced visual scrub, mediaSeek on mouseup)
    if (draggingHandle === 'trimmed-playhead') {
      if (activeLine && activeLine.startTime !== null && activeLine.endTime !== null) {
        latestMouseClientXRef.current = e.clientX;
        if (!dragRafRef.current) {
          dragRafRef.current = requestAnimationFrame(() => {
            dragRafRef.current = null;
            const rect =
              trimmedWaveformRectRef.current ||
              trimmedWaveformRef.current?.getBoundingClientRect() ||
              null;
            if (
              !rect ||
              rect.width <= 0 ||
              activeLine.startTime === null ||
              activeLine.endTime === null
            ) {
              return;
            }
            const offsetX = Math.max(0, Math.min(latestMouseClientXRef.current - rect.left, rect.width));
            const ratio = offsetX / rect.width;
            const lineDuration = activeLine.endTime - activeLine.startTime;
            const roundedTime = Number((activeLine.startTime + ratio * lineDuration).toFixed(2));
            const clampedTime = Math.max(activeLine.startTime, Math.min(activeLine.endTime, roundedTime));
            pendingTrimmedSeekRef.current = clampedTime;
            if (currentTimeRef.current !== clampedTime) {
              currentTimeRef.current = clampedTime;
              setCurrentTime(clampedTime);
            }
          });
        }
      }
      return;
    }

    // Main waveform handles
    if (!waveformContainerRef.current) return;
    const time = getTimeFromClientX(e.clientX);
    const meta = mainWaveformClickMetaRef.current;

    if (draggingHandle === 'A') {
      const newA = Math.max(0, Math.min(time, markerB - 0.2));
      setMarkerA(Number(newA.toFixed(2)));
    } else if (draggingHandle === 'B') {
      const newB = Math.min(audioDuration, Math.max(time, markerA + 0.2));
      setMarkerB(Number(newB.toFixed(2)));
    } else if (draggingHandle === 'region') {
      if (meta && meta.mode === 'region' && !meta.hasDragged) {
        const movedDist = Math.hypot(e.clientX - meta.clientX, e.clientY - meta.clientY);
        if (movedDist <= 4) return;
        meta.hasDragged = true;
      }
      const origin = regionDragOriginRef.current;
      const startA = origin ? origin.startA : markerA;
      const regionSpan = origin ? origin.startB - origin.startA : markerB - markerA;
      const delta = origin ? time - origin.dragStartTime : time - dragOffset - markerA;
      let newA = startA + delta;
      if (newA < 0) newA = 0;
      if (newA + regionSpan > audioDuration) newA = Math.max(0, audioDuration - regionSpan);
      const roundedA = Number(newA.toFixed(2));
      const roundedB = Number(Math.min(audioDuration, roundedA + regionSpan).toFixed(2));
      setMarkerA(roundedA);
      setMarkerB(roundedB);
    } else if (draggingHandle === 'playhead') {
      if (meta && !meta.hasDragged) {
        const movedDist = Math.hypot(e.clientX - meta.clientX, e.clientY - meta.clientY);
        if (movedDist <= 4) return;
        meta.hasDragged = true;
      }
      handleSeek(time);
    }
  };

  const handleMouseUp = () => {
    if (dragRafRef.current) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = null;
    }

    const draggingHandle = activeDraggingHandleRef.current;
    if (draggingHandle === 'word-divider') {
      suppressWaveformClickUntilRef.current = Date.now() + 250;
      const committedPreview = draggingWordDividerPreviewRef.current;
      const targetLineId = activeLine?.id;
      if (committedPreview && targetLineId) {
        setLyricLines((prev) =>
          prev.map((item) => {
            if (item.id === targetLineId && item.words && item.words[committedPreview.divIdx] && item.words[committedPreview.divIdx + 1]) {
              const updated = [...item.words];
              updated[committedPreview.divIdx] = {
                ...updated[committedPreview.divIdx],
                endTime: committedPreview.time,
              };
              updated[committedPreview.divIdx + 1] = {
                ...updated[committedPreview.divIdx + 1],
                startTime: committedPreview.time,
              };
              return { ...item, words: updated };
            }
            return item;
          })
        );
      }
      draggingWordDividerPreviewRef.current = null;
      draggingDividerBoundsRef.current = null;
      trimmedWaveformRectRef.current = null;
      setDraggingWordDividerPreview(null);
    } else if (draggingHandle === 'trimmed-playhead') {
      suppressWaveformClickUntilRef.current = Date.now() + 250;
      const finalSeekTime = pendingTrimmedSeekRef.current;
      pendingTrimmedSeekRef.current = null;
      trimmedWaveformRectRef.current = null;
      if (finalSeekTime !== null) {
        mediaSeek(finalSeekTime);
      }
    }

    const meta = mainWaveformClickMetaRef.current;
    mainWaveformClickMetaRef.current = null;

    if (meta && !meta.hasDragged) {
      if (meta.mode === 'region' || meta.mode === 'playhead-seek') {
        playFromTimeRef.current(meta.time);
      } else if (meta.mode === 'playhead-handle') {
        if (meta.wasPlaying) {
          pauseFromPlayheadRef.current();
        } else {
          playFromTimeRef.current(meta.time);
        }
      }
    }

    regionDragOriginRef.current = null;
    setActiveDraggingHandle(null);
    setDraggingWordDividerIndex(null);
  };

  const mouseMoveHandlerRef = useRef<(e: MouseEvent) => void>(handleMouseMove);
  mouseMoveHandlerRef.current = handleMouseMove;
  const mouseUpHandlerRef = useRef<() => void>(handleMouseUp);
  mouseUpHandlerRef.current = handleMouseUp;

  const isDraggingAnyHandle = activeDraggingHandle !== null;
  useEffect(() => {
    if (!isDraggingAnyHandle) return;
    const onMove = (e: MouseEvent) => mouseMoveHandlerRef.current(e);
    const onUp = () => mouseUpHandlerRef.current();
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isDraggingAnyHandle]);

  // Spacebar to Play/Pause or Tap next word in Tap to Sync mode
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (isTapSyncActive) {
          handleTapNextWord();
        } else {
          togglePlay();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isPlaying, isTapSyncActive, tapWordIndex, tapTimestamps, activeLine, hasMediaSource, isYouTubeMode, audioUrl, youtubeVideoId]);

  // Check if active line is synced and if Marker A/B differ from line start/end
  const isLineSynced = Boolean(activeLine && activeLine.startTime !== null && activeLine.endTime !== null);
  const isMarkerModified = Boolean(
    isLineSynced &&
      activeLine &&
      activeLine.startTime !== null &&
      activeLine.endTime !== null &&
      (Math.abs(activeLine.startTime - markerA) > 0.02 ||
        Math.abs(activeLine.endTime - markerB) > 0.02)
  );

  const scrollToOverviewPlayer = () => {
    const el = overviewPlayerSectionRef.current || document.getElementById('overview-player-section');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => {
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  // Directly apply or update Marker A & B for the current active line without moving Marker A-B away
  const handleApplyOrUpdateMarkerToActiveLine = () => {
    if (!activeLine) return;
    const start = markerA;
    const end = markerB;
    if (end <= start) {
      notify('Marker B must be greater than Marker A.');
      return;
    }

    setLyricLines((prev) =>
      prev.map((item) => {
        if (item.id === activeLine.id) {
          const words = ensureLineWords(item, start, end, true);
          return {
            ...item,
            startTime: start,
            endTime: end,
            words,
          };
        }
        return item;
      })
    );

    notify(
      `Marker range [${formatSeconds(start)} ➔ ${formatSeconds(end)}] saved to Line #${activeLineIndex + 1}!`
    );

    handleSeek(start);

    const scrollToZoomedWaveform = () => {
      const el = detailPlayerSectionRef.current || document.getElementById('zoomed-word-level-waveform');
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    scrollToZoomedWaveform();
    setTimeout(scrollToZoomedWaveform, 60);
    setTimeout(scrollToZoomedWaveform, 220);
  };

  // Assign timestamps [Marker A, Marker B] to a specific line (e.g. from cards or drop)
  const assignSelectionToLine = (lineId: string, openDetail = true) => {
    const start = markerA;
    const end = markerB;
    if (end <= start) {
      notify('Marker B must be greater than Marker A.');
      return;
    }

    setLyricLines((prev) =>
      prev.map((item) => {
        if (item.id === lineId) {
          const words = ensureLineWords(item, start, end, true);
          return {
            ...item,
            startTime: start,
            endTime: end,
            words,
          };
        }
        return item;
      })
    );

    setActiveLineId(lineId);
    notify(`Lyrics assigned to [${formatSeconds(start)} - ${formatSeconds(end)}]!`);

    // Auto-advance selection for the next line
    const nextStart = Number(Math.min(audioDuration - 0.5, end + 0.1).toFixed(2));
    const nextEnd = Number(Math.min(audioDuration, nextStart + 3.5).toFixed(2));
    setMarkerA(nextStart);
    setMarkerB(nextEnd);

    if (openDetail) {
      const scrollToZoomedWaveform = () => {
        const el = detailPlayerSectionRef.current || document.getElementById('zoomed-word-level-waveform');
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
      scrollToZoomedWaveform();
      setTimeout(scrollToZoomedWaveform, 100);
    }
  };

  // Drag and Drop events
  const handleDragStart = (e: React.DragEvent, lineId: string) => {
    e.dataTransfer.setData('text/plain', lineId);
    setDraggedLineId(lineId);
  };

  const handleWaveformDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOverWaveform(true);
  };

  const handleWaveformDragLeave = () => {
    setIsDragOverWaveform(false);
  };

  const handleWaveformDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOverWaveform(false);
    const lineId = e.dataTransfer.getData('text/plain') || draggedLineId;
    if (lineId) {
      assignSelectionToLine(lineId);
      setDraggedLineId(null);
    }
  };

  // Nudge Marker A / B
  const nudgeA = (delta: number) => {
    setMarkerA((prev) => Number(Math.max(0, Math.min(prev + delta, markerB - 0.1)).toFixed(2)));
  };

  const nudgeB = (delta: number) => {
    setMarkerB((prev) =>
      Number(Math.min(audioDuration, Math.max(prev + delta, markerA + 0.1)).toFixed(2))
    );
  };

  const handleSetMarkerA = (rawSec: number) => {
    setMarkerA(Number(Math.max(0, Math.min(rawSec, markerB - 0.1)).toFixed(2)));
  };

  const handleSetMarkerB = (rawSec: number) => {
    const maxAllowed = audioDuration > 0 ? audioDuration : Infinity;
    setMarkerB(Number(Math.min(maxAllowed, Math.max(rawSec, markerA + 0.1)).toFixed(2)));
  };

  const rescaleWordsProportionally = (
    words: KaraokeWord[],
    oldStart: number,
    oldEnd: number,
    newStart: number,
    newEnd: number
  ): KaraokeWord[] => {
    if (!words || words.length === 0) return words;
    const oldSpan = Math.max(0.05, oldEnd - oldStart);
    const newSpan = Math.max(0.05, newEnd - newStart);
    return words.map((w, idx) => {
      const relStart = Math.max(0, Math.min(1, (w.startTime - oldStart) / oldSpan));
      const relEnd = Math.max(relStart, Math.min(1, (w.endTime - oldStart) / oldSpan));
      const wStart = idx === 0 ? newStart : Number((newStart + relStart * newSpan).toFixed(2));
      const wEnd =
        idx === words.length - 1
          ? newEnd
          : Math.max(Number((wStart + 0.02).toFixed(2)), Number((newStart + relEnd * newSpan).toFixed(2)));
      return {
        ...w,
        startTime: Math.min(newEnd, wStart),
        endTime: Math.min(newEnd, wEnd),
      };
    });
  };

  const handleSetLineStartEnd = (lineId: string, edge: 'start' | 'end', rawSec: number) => {
    const syncedSorted = lyricLines
      .filter((l) => l.startTime !== null && l.endTime !== null)
      .sort((a, b) => (a.startTime as number) - (b.startTime as number));
    const sortedIdx = syncedSorted.findIndex((l) => l.id === lineId);
    const target = lyricLines.find((l) => l.id === lineId);
    if (!target || target.startTime === null || target.endTime === null) return;

    const prevLine = sortedIdx > 0 ? syncedSorted[sortedIdx - 1] : null;
    const nextLine = sortedIdx >= 0 && sortedIdx < syncedSorted.length - 1 ? syncedSorted[sortedIdx + 1] : null;
    const minStart = prevLine ? Math.min(target.startTime, prevLine.endTime!) : 0;
    const maxEnd = nextLine
      ? Math.max(target.endTime, nextLine.startTime!)
      : audioDuration > 0
      ? Math.max(audioDuration, target.endTime)
      : Infinity;

    let newStart = target.startTime;
    let newEnd = target.endTime;

    if (edge === 'start') {
      const maxStart = maxEnd < Infinity ? Math.max(minStart, Number((maxEnd - 0.05).toFixed(2))) : Infinity;
      newStart = Math.min(maxStart, Math.max(minStart, Number(rawSec.toFixed(2))));
      if (newEnd < newStart + 0.05) {
        newEnd = Math.min(maxEnd, Number((newStart + 0.05).toFixed(2)));
      }
    } else {
      const minEnd = Math.min(maxEnd, Number((target.startTime + 0.05).toFixed(2)));
      newEnd = Math.min(maxEnd, Math.max(minEnd, Number(rawSec.toFixed(2))));
    }

    const updatedWords =
      target.words && target.words.length > 0
        ? rescaleWordsProportionally(target.words, target.startTime, target.endTime, newStart, newEnd)
        : ensureLineWords(target, newStart, newEnd, true);

    setLyricLines((prev) =>
      prev.map((l) =>
        l.id === lineId
          ? { ...l, startTime: newStart, endTime: newEnd, words: updatedWords }
          : l
      )
    );

    if (lineId === activeLineId) {
      setMarkerA(newStart);
      setMarkerB(newEnd);
    }
  };

  const handleSetActiveWordStartEnd = (wordIndex: number, edge: 'start' | 'end', rawSec: number) => {
    if (!activeLine || !activeLine.words || !activeLine.words[wordIndex]) return;
    const words = activeLine.words;
    const targetWord = words[wordIndex];
    const prevWord = wordIndex > 0 ? words[wordIndex - 1] : null;
    const nextWord = wordIndex < words.length - 1 ? words[wordIndex + 1] : null;

    const syncedSorted = lyricLines
      .filter((l) => l.startTime !== null && l.endTime !== null)
      .sort((a, b) => (a.startTime as number) - (b.startTime as number));
    const sortedIdx = syncedSorted.findIndex((l) => l.id === activeLine.id);
    const prevLine = sortedIdx > 0 ? syncedSorted[sortedIdx - 1] : null;
    const nextLine = sortedIdx >= 0 && sortedIdx < syncedSorted.length - 1 ? syncedSorted[sortedIdx + 1] : null;

    const minAllowedStart = prevWord
      ? prevWord.endTime
      : prevLine
      ? Math.min(targetWord.startTime, prevLine.endTime!)
      : 0;
    const maxAllowedEnd = nextWord
      ? nextWord.startTime
      : nextLine
      ? Math.max(targetWord.endTime, nextLine.startTime!)
      : audioDuration > 0
      ? Math.max(audioDuration, targetWord.endTime)
      : Infinity;

    let newStart = targetWord.startTime;
    let newEnd = targetWord.endTime;

    if (edge === 'start') {
      const maxAllowedStart =
        maxAllowedEnd < Infinity
          ? Math.max(minAllowedStart, Number((maxAllowedEnd - 0.05).toFixed(2)))
          : Infinity;
      newStart = Math.min(maxAllowedStart, Math.max(minAllowedStart, Number(rawSec.toFixed(2))));
      if (newEnd < newStart + 0.05) {
        newEnd = Math.min(maxAllowedEnd, Number((newStart + 0.05).toFixed(2)));
      }
    } else {
      const minAllowedEnd = Math.min(maxAllowedEnd, Number((targetWord.startTime + 0.05).toFixed(2)));
      newEnd = Math.min(maxAllowedEnd, Math.max(minAllowedEnd, Number(rawSec.toFixed(2))));
    }

    const updatedWords = words.map((w, idx) =>
      idx === wordIndex ? { ...w, startTime: newStart, endTime: newEnd } : w
    );
    const minWordStart = Math.min(...updatedWords.map((w) => w.startTime));
    const maxWordEnd = Math.max(...updatedWords.map((w) => w.endTime));
    const nextLineStart = activeLine.startTime !== null ? Math.min(activeLine.startTime, minWordStart) : minWordStart;
    const nextLineEnd = activeLine.endTime !== null ? Math.max(activeLine.endTime, maxWordEnd) : maxWordEnd;

    setLyricLines((prev) =>
      prev.map((l) =>
        l.id === activeLine.id
          ? {
              ...l,
              startTime: nextLineStart,
              endTime: nextLineEnd,
              words: updatedWords,
            }
          : l
      )
    );
    setMarkerA(nextLineStart);
    setMarkerB(nextLineEnd);
  };

  // Trimmed Waveform Click to Seek
  const handleTrimmedWaveformClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (Date.now() < suppressWaveformClickUntilRef.current) return;
    if (
      target.closest('[data-is-divider-handle="true"]') ||
      target.closest('[data-trimmed-playhead="true"]')
    ) {
      return;
    }
    if (waveformMouseDownPosRef.current) {
      const movedDist = Math.hypot(
        e.clientX - waveformMouseDownPosRef.current.x,
        e.clientY - waveformMouseDownPosRef.current.y
      );
      waveformMouseDownPosRef.current = null;
      if (movedDist > 4) return;
    }
    if (!activeLine || activeLine.startTime === null || activeLine.endTime === null || !trimmedWaveformRef.current)
      return;

    const rect = trimmedWaveformRef.current.getBoundingClientRect();
    const offsetX = Math.max(0, Math.min(e.clientX - rect.left, rect.width));
    const ratio = offsetX / rect.width;
    const lineDuration = activeLine.endTime - activeLine.startTime;
    const seekTarget = Number((activeLine.startTime + ratio * lineDuration).toFixed(2));
    if (activeLine.words && activeLine.words.length > 0) {
      const matched = activeLine.words.find((w, idx) => {
        const isLast = idx === activeLine.words!.length - 1;
        return seekTarget >= w.startTime && (isLast ? seekTarget <= w.endTime : seekTarget < w.endTime);
      });
      if (matched) {
        setSelectedWordId(matched.id);
        const cardEl = document.getElementById(`word-card-${matched.id}`);
        cardEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } else {
        setSelectedWordId(null);
      }
    }
    handleSeek(seekTarget);
  };

  // Auto-equalize words evenly across the line
  const handleEqualizeWords = () => {
    if (!activeLine || activeLine.startTime === null || activeLine.endTime === null || !activeLine.words) return;
    const start = activeLine.startTime;
    const end = activeLine.endTime;
    const count = activeLine.words.length;
    if (count === 0) return;

    const perWord = (end - start) / count;
    const equalized = activeLine.words.map((w, idx) => ({
      ...w,
      startTime: Number((start + idx * perWord).toFixed(2)),
      endTime: Number((start + (idx + 1) * perWord).toFixed(2)),
    }));

    setLyricLines((prev) =>
      prev.map((l) => (l.id === activeLine.id ? { ...l, words: equalized } : l))
    );
    notify('All words automatically equalized across line duration!');
  };

  // Nudge word boundary by index
  const nudgeWordBoundary = (dividerIdx: number, delta: number) => {
    if (!activeLine || !activeLine.words) return;
    const words = activeLine.words;
    const w1 = words[dividerIdx];
    const w2 = words[dividerIdx + 1];
    if (!w1 || !w2) return;

    const minTime = w1.startTime + 0.04;
    const maxTime = w2.endTime - 0.04;
    const newBoundary = Number(Math.max(minTime, Math.min(maxTime, w1.endTime + delta)).toFixed(2));

    const updated = [...words];
    updated[dividerIdx] = { ...w1, endTime: newBoundary };
    updated[dividerIdx + 1] = { ...w2, startTime: newBoundary };

    setLyricLines((prev) =>
      prev.map((l) => (l.id === activeLine.id ? { ...l, words: updated } : l))
    );
  };

  // Save edited word text
  const handleSaveWordText = (wordId: string) => {
    if (!activeLine || !activeLine.words || !editingWordText.trim()) {
      setEditingWordId(null);
      return;
    }
    const trimmed = editingWordText.trim();
    const updated = activeLine.words.map((w) =>
      w.id === wordId
        ? {
            ...w,
            text: trimmed,
            romanization: isRomaji ? trimmed : w.romanization,
            japaneseText: !isRomaji ? trimmed : w.japaneseText,
          }
        : w
    );
    const newLineText = updated.map((w) => w.text).filter(Boolean).join(' ').trim();
    const newLineRomaji = updated.map((w) => w.romanization || w.text).filter(Boolean).join(' ').trim();
    const newLineJapanese = updated.map((w) => w.japaneseText || w.text).filter(Boolean).join(' ').trim();

    setLyricLines((prev) =>
      prev.map((l) =>
        l.id === activeLine.id
          ? {
              ...l,
              text: newLineText || l.text,
              romanization: newLineRomaji || l.romanization,
              japaneseText: newLineJapanese || l.japaneseText,
              words: updated,
            }
          : l
      )
    );
    setEditingWordId(null);
    notify('Word text updated successfully!');
  };

  // Switch to previous / next line
  const handleNavigateLine = (direction: -1 | 1) => {
    const targetIdx = activeLineIndex + direction;
    if (targetIdx >= 0 && targetIdx < lyricLines.length) {
      const targetLine = lyricLines[targetIdx];
      setActiveLineId(targetLine.id);
      setSelectedWordId(null);
      if (targetLine.startTime !== null && targetLine.endTime !== null) {
        setMarkerA(targetLine.startTime);
        setMarkerB(targetLine.endTime);
        handleSeek(targetLine.startTime);
      }
    }
  };

  // Save Transcriber Project to unified JSON file (Works across all tabs)
  const handleSaveProject = () => {
    const isRomaji = lyricFormat === 'romaji';
    const formattedLines: KaraokeLine[] = lyricLines.map((line, idx) => {
      const enrichedWords: KaraokeWord[] = (line.words || []).map((w, wIdx) => {
        const wordText = (w.text || (isRomaji ? w.romanization : w.japaneseText) || '').trim();
        const wordRomaji = (w.romanization || (isRomaji ? wordText : '')).trim();
        const wordJapanese = (w.japaneseText || (!isRomaji ? wordText : '')).trim();
        const rawFurigana = (w.ruby || w.furigana || '').trim();
        const wordFurigana = sanitizeKanjiOnlyFurigana(wordJapanese || wordText, rawFurigana);

        return {
          id: w.id || `word-${idx}-${wIdx}-${Date.now()}`,
          text: wordText,
          romanization: wordRomaji,
          japaneseText: wordJapanese,
          ruby: wordFurigana,
          furigana: wordFurigana,
          translation: w.translation || '',
          startTime: typeof w.startTime === 'number' ? Number(w.startTime.toFixed(2)) : 0,
          endTime: typeof w.endTime === 'number' ? Number(w.endTime.toFixed(2)) : 0,
          color: w.color || DEFAULT_WORD_COLOR,
        };
      });

      const lineText = (line.text || (isRomaji ? line.romanization : line.japaneseText) || '').trim();
      const lineRomaji = (line.romanization || (isRomaji ? lineText : '')).trim();
      const lineJapanese = (line.japaneseText || (!isRomaji ? lineText : '')).trim();

      return {
        id: line.id || `line-${idx}-${Date.now()}`,
        text: lineText,
        romanization: lineRomaji,
        japaneseText: lineJapanese,
        ruby: line.ruby || line.furigana || '',
        furigana: line.furigana || line.ruby || '',
        translation: line.translation || '',
        startTime: typeof line.startTime === 'number' ? Number(line.startTime.toFixed(2)) : 0,
        endTime: typeof line.endTime === 'number' ? Number(line.endTime.toFixed(2)) : (typeof line.startTime === 'number' ? Number((line.startTime + 3).toFixed(2)) : 3),
        leadInDuration: 1.8,
        words: enrichedWords,
      };
    });

    const enrichedLines = ensureCompleteLyricReadings(formattedLines);
    const duration = audioDuration && audioDuration > 0 ? audioDuration : 180;

    const unifiedProject = {
      version: '1.0',
      app: 'cokyday-karaoke-studio',
      type: 'cokesync-project',
      savedAt: new Date().toISOString(),
      exportedAt: new Date().toISOString(),
      songTitle: songTitle || '',
      artist: artist || '',
      lyricFormat,
      rawLyricsText: rawLyricsText || lyricLines.map((l) => l.text).join('\n'),
      audioFileName: audioFile?.name || loadedAudioFileName || '',
      audioFilePath: getLocalFilePath(audioFile) || loadedAudioFilePath || '',
      audioDuration: duration,
      markerA,
      markerB,
      mainVolume: 100,
      instrumentalVolume: 100,
      lyricLines,
      song: {
        id: `cokesync-${Date.now()}`,
        title: songTitle || (audioFile ? audioFile.name.replace(/\.[^/.]+$/, '') : 'Karaoke Project'),
        artist: artist || 'Unknown Artist',
        audioUrl: audioFile ? URL.createObjectURL(audioFile) : audioUrl || '',
        audioFileName: audioFile?.name || loadedAudioFileName || '',
        audioFilePath: getLocalFilePath(audioFile) || loadedAudioFilePath || '',
        youtubeVideoId: youtubeVideoId || undefined,
        youtubeUrl: youtubeUrl || undefined,
        spotifyTrackId: spotifyTrackId || undefined,
        spotifyUrl: spotifyUrl || undefined,
        spotifyCoverUrl: spotifyCoverUrl || undefined,
        instrumentalYoutubeVideoId: instrumentalYoutubeVideoId || undefined,
        instrumentalYoutubeUrl: instrumentalYoutubeUrl || undefined,
        instrumentalAudioFileName: instrumentalAudioFileName || undefined,
        instrumentalAudioFilePath: instrumentalAudioFilePath || undefined,
        instrumentalOffsetSec: (instrumentalYoutubeVideoId || instrumentalAudioFileName)
          ? Number((instrumentalOffsetSec || 0).toFixed(2))
          : undefined,
        instrumentalTrimStartSec:
          (instrumentalYoutubeVideoId || instrumentalAudioFileName) && instrumentalTrimStartSec > 0
            ? Number(instrumentalTrimStartSec.toFixed(2))
            : undefined,
        instrumentalTrimEndSec:
          (instrumentalYoutubeVideoId || instrumentalAudioFileName) && instrumentalTrimEndSec && instrumentalTrimEndSec > 0
            ? Number(instrumentalTrimEndSec.toFixed(2))
            : undefined,
        instrumentalSceneMarkers:
          (instrumentalYoutubeVideoId || instrumentalAudioFileName) && instrumentalSceneMarkers.length > 0
            ? instrumentalSceneMarkers
            : undefined,
        mainVolume: 100,
        instrumentalVolume: 100,
        duration,
        theme: 'black',
        wipeColor: 'pink',
        ambientEffect: 'none',
        hitSoundMode: 'soft',
        hitSoundVolume: 50,
        cursorStyle: 'music',
        lyricFormat,
        backgroundSettings: {
          type: 'black',
          brightness: 100,
          contrast: 100,
          blur: 0,
          overlayOpacity: 50,
          ambientEffect: 'none',
        },
        lines: enrichedLines,
        translationLanguage: selectedLanguage,
        textEffect: 'static',
      },
    };

    const jsonStr = JSON.stringify(unifiedProject, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeTitle = (songTitle || 'cokesync_project').replace(/[/\\?%*:|"<>]/g, '_').trim();
    const safeArtist = (artist || '').replace(/[/\\?%*:|"<>]/g, '_').trim();
    a.download = safeArtist ? `${safeArtist}_-_${safeTitle}.cokesync.json` : `${safeTitle}.cokesync.json`;
    a.href = url;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    try {
      localStorage.setItem('karaoke_transcriber_autosave', jsonStr);
    } catch (e) {
      console.warn('LocalStorage save failed:', e);
    }

    notify(`Project saved successfully: ${a.download}`);
  };

  // Load Transcriber Project or 3rd-party transcript file
  const handleLoadProjectFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const content = event.target?.result as string;
        const result = parseAnyTranscriptOrProjectFile(content, file.name);

        if (!result) {
          notify(
            'Unrecognized format. Supported: .json, .json3, .srt, .vtt, .lrc, .ass/.ssa, .sbv, .ttml/.xml, .csv/.tsv, .txt'
          );
          return;
        }

        if (result.kind === 'native-project' && result.nativeProject) {
          const parsed = result.nativeProject;
          const hasActiveOfflineAudio = Boolean(audioFile || audioUrl);
          const hasActiveLinkSource = Boolean(!hasActiveOfflineAudio && (youtubeVideoId || spotifyTrackId));

          // Case 2A: Transcriber save format (lyricLines)
          if (parsed.lyricLines && Array.isArray(parsed.lyricLines)) {
            if (parsed.songTitle) setSongTitle(parsed.songTitle);
            if (parsed.artist !== undefined) setArtist(parsed.artist);
            if (parsed.lyricFormat === 'romaji' || parsed.lyricFormat === 'nihongo') {
              setLyricFormat(parsed.lyricFormat);
            }
            if (!hasActiveOfflineAudio) {
              setLoadedAudioFileName(parsed.song?.audioFileName || parsed.audioFileName || file.name);
              setLoadedAudioFilePath(parsed.song?.audioFilePath || parsed.audioFilePath || '');
            }
            const ytIdJson =
              hasActiveOfflineAudio || hasActiveLinkSource
                ? youtubeVideoId
                : parsed.song?.youtubeVideoId || parsed.youtubeVideoId || '';
            const ytUrlJson =
              hasActiveOfflineAudio || hasActiveLinkSource
                ? youtubeUrl
                : parsed.song?.youtubeUrl ||
                  parsed.youtubeUrl ||
                  (ytIdJson ? `https://www.youtube.com/watch?v=${ytIdJson}` : '');
            const spIdJson =
              hasActiveOfflineAudio || hasActiveLinkSource
                ? spotifyTrackId
                : parsed.song?.spotifyTrackId || parsed.spotifyTrackId || '';
            const spUrlJson =
              hasActiveOfflineAudio || hasActiveLinkSource
                ? spotifyUrl
                : parsed.song?.spotifyUrl || parsed.spotifyUrl || '';
            const spCoverJson =
              hasActiveOfflineAudio || hasActiveLinkSource
                ? spotifyCoverUrl
                : parsed.song?.spotifyCoverUrl || parsed.spotifyCoverUrl || '';
            const instIdJson = parsed.song?.instrumentalYoutubeVideoId || parsed.instrumentalYoutubeVideoId || '';
            const instUrlJson =
              parsed.song?.instrumentalYoutubeUrl ||
              parsed.instrumentalYoutubeUrl ||
              (instIdJson ? `https://www.youtube.com/watch?v=${instIdJson}` : '');
            const instFileJson = parsed.song?.instrumentalAudioFileName || parsed.instrumentalAudioFileName || '';
            const instFilePathJson =
              parsed.song?.instrumentalAudioFilePath || parsed.instrumentalAudioFilePath || '';
            const instOffsetJson =
              typeof parsed.song?.instrumentalOffsetSec === 'number'
                ? parsed.song.instrumentalOffsetSec
                : typeof parsed.instrumentalOffsetSec === 'number'
                  ? parsed.instrumentalOffsetSec
                  : 0;
            const instTrimStartJson =
              typeof parsed.song?.instrumentalTrimStartSec === 'number'
                ? Math.max(0, parsed.song.instrumentalTrimStartSec)
                : typeof parsed.instrumentalTrimStartSec === 'number'
                  ? Math.max(0, parsed.instrumentalTrimStartSec)
                  : 0;
            const instTrimEndJson =
              typeof parsed.song?.instrumentalTrimEndSec === 'number'
                ? parsed.song.instrumentalTrimEndSec
                : typeof parsed.instrumentalTrimEndSec === 'number'
                  ? parsed.instrumentalTrimEndSec
                  : undefined;
            const instMarkersJson = Array.isArray(parsed.song?.instrumentalSceneMarkers)
              ? parsed.song.instrumentalSceneMarkers
              : Array.isArray(parsed.instrumentalSceneMarkers)
                ? parsed.instrumentalSceneMarkers
                : [];
            if (!hasActiveOfflineAudio && !hasActiveLinkSource) {
              setYoutubeVideoId(ytIdJson);
              setYoutubeUrl(ytUrlJson);
              setSpotifyTrackId(spIdJson);
              setSpotifyUrl(spUrlJson);
              setSpotifyCoverUrl(spCoverJson);
            }
            setInstrumentalYoutubeVideoId(instIdJson);
            setInstrumentalYoutubeUrl(instUrlJson);
            setInstrumentalAudioFileName(instFileJson);
            setInstrumentalAudioFilePath(instFilePathJson);
            setInstrumentalOffsetSec(instOffsetJson);
            setInstrumentalTrimStartSec(instTrimStartJson);
            setInstrumentalTrimEndSec(instTrimEndJson);
            setInstrumentalSceneMarkers(instMarkersJson);
            if (parsed.rawLyricsText) {
              setRawLyricsText(parsed.rawLyricsText);
            } else {
              setRawLyricsText(parsed.lyricLines.map((l: DraggableLyricLine) => l.text).join('\n'));
            }
            setLyricLines(parsed.lyricLines);
            if (typeof parsed.markerA === 'number') setMarkerA(parsed.markerA);
            if (typeof parsed.markerB === 'number') setMarkerB(parsed.markerB);
            if (!hasActiveOfflineAudio && typeof parsed.audioDuration === 'number' && parsed.audioDuration > 0 && !audioDuration) {
              setAudioDuration(parsed.audioDuration);
            }
            if (parsed.lyricLines.length > 0) {
              setActiveLineId(parsed.lyricLines[0].id);
            }
            setIsLoadLyricsLocked(true);
            if (!hasActiveOfflineAudio && !hasActiveLinkSource && !ytIdJson && !spIdJson) {
              onMissingAudioDetected?.({
                targetRole: 'main',
                projectFileName: file.name,
                songTitle: parsed.songTitle || file.name.replace(/\.[^/.]+$/, ''),
                artist: parsed.artist || '',
                expectedFileName: parsed.song?.audioFileName || parsed.audioFileName || '',
                expectedLocation:
                  parsed.song?.audioFilePath ||
                  parsed.audioFilePath ||
                  (typeof parsed.song?.audioUrl === 'string' ? parsed.song.audioUrl : ''),
                reason: 'missing-local-file',
              });
            }
            if ((instFileJson || instFilePathJson) && !instIdJson) {
              onCheckProjectInstrumentalAudio?.({
                projectFileName: file.name,
                songId: parsed.song?.id,
                songTitle: parsed.songTitle || file.name.replace(/\.[^/.]+$/, ''),
                artist: parsed.artist || '',
                expectedFileName: instFileJson,
                expectedLocation: instFilePathJson,
                instrumentalYoutubeVideoId: instIdJson,
                instrumentalYoutubeUrl: instUrlJson,
              });
            } else if (instIdJson) {
              onCheckProjectInstrumentalAudio?.({
                projectFileName: file.name,
                songId: parsed.song?.id,
                songTitle: parsed.songTitle || file.name.replace(/\.[^/.]+$/, ''),
                artist: parsed.artist || '',
                instrumentalYoutubeVideoId: instIdJson,
                instrumentalYoutubeUrl: instUrlJson,
              });
            }
            notify(
              hasActiveOfflineAudio
                ? `Project loaded (${parsed.lyricLines.length} lines) — kept active offline audio & ignored JSON YouTube link`
                : hasActiveLinkSource
                  ? `Project loaded (${parsed.lyricLines.length} lines) — kept active link source & ignored JSON YouTube link`
                  : `Project loaded successfully (${parsed.lyricLines.length} lyric lines)`
            );
            return;
          }

          // Case 2B: Full KaraokeProject studio format (song.lines)
          if (parsed.song?.lines && Array.isArray(parsed.song.lines)) {
            const song = parsed.song;
            if (song.title) setSongTitle(song.title);
            if (song.artist) setArtist(song.artist);
            if (!hasActiveOfflineAudio) {
              setLoadedAudioFileName(song.audioFileName || file.name);
              setLoadedAudioFilePath(song.audioFilePath || parsed.audioFilePath || '');
            }
            if (!hasActiveOfflineAudio && !hasActiveLinkSource) {
              setYoutubeVideoId(song.youtubeVideoId || '');
              setYoutubeUrl(song.youtubeUrl || (song.youtubeVideoId ? `https://www.youtube.com/watch?v=${song.youtubeVideoId}` : ''));
              setSpotifyTrackId(song.spotifyTrackId || '');
              setSpotifyUrl(song.spotifyUrl || '');
              setSpotifyCoverUrl(song.spotifyCoverUrl || '');
            }
            setInstrumentalYoutubeVideoId(song.instrumentalYoutubeVideoId || '');
            setInstrumentalYoutubeUrl(
              song.instrumentalYoutubeUrl ||
                (song.instrumentalYoutubeVideoId
                  ? `https://www.youtube.com/watch?v=${song.instrumentalYoutubeVideoId}`
                  : '')
            );
            setInstrumentalAudioFileName(song.instrumentalAudioFileName || '');
            setInstrumentalAudioFilePath(song.instrumentalAudioFilePath || parsed.instrumentalAudioFilePath || '');
            setInstrumentalOffsetSec(
              typeof song.instrumentalOffsetSec === 'number' ? song.instrumentalOffsetSec : 0
            );
            setInstrumentalTrimStartSec(
              typeof song.instrumentalTrimStartSec === 'number'
                ? Math.max(0, song.instrumentalTrimStartSec)
                : 0
            );
            setInstrumentalTrimEndSec(
              typeof song.instrumentalTrimEndSec === 'number' && song.instrumentalTrimEndSec > 0
                ? song.instrumentalTrimEndSec
                : undefined
            );
            setInstrumentalSceneMarkers(
              Array.isArray(song.instrumentalSceneMarkers) ? song.instrumentalSceneMarkers : []
            );
            if (song.lyricFormat === 'romaji' || song.lyricFormat === 'nihongo') {
              setLyricFormat(song.lyricFormat);
            }
            const loadedLines: DraggableLyricLine[] = song.lines.map((sl: KaraokeLine, idx: number) => ({
              id: sl.id || `line-${idx}-${Date.now()}`,
              text: sl.text || '',
              romanization: sl.romanization || '',
              japaneseText: sl.japaneseText || '',
              ruby: sl.furigana || (sl as any).ruby || '',
              furigana: sl.furigana || (sl as any).ruby || '',
              translation: sl.translation || '',
              startTime: typeof sl.startTime === 'number' ? sl.startTime : null,
              endTime: typeof sl.endTime === 'number' ? sl.endTime : null,
              words: sl.words || [],
            }));
            setLyricLines(loadedLines);
            setRawLyricsText(loadedLines.map((l) => l.text).join('\n'));
            if (!hasActiveOfflineAudio && typeof song.duration === 'number' && song.duration > 0 && !audioDuration) {
              setAudioDuration(song.duration);
            }
            if (loadedLines.length > 0) {
              setActiveLineId(loadedLines[0].id);
              if (loadedLines[0].startTime !== null) setMarkerA(loadedLines[0].startTime);
              if (loadedLines[0].endTime !== null) setMarkerB(loadedLines[0].endTime);
            }
            const cleanedProject: KaraokeProject = {
              ...parsed,
              song: {
                ...song,
                audioUrl: hasActiveOfflineAudio
                  ? audioUrl
                  : typeof song.audioUrl === 'string' && song.audioUrl.startsWith('blob:')
                    ? ''
                    : song.audioUrl || '',
                audioFileName: hasActiveOfflineAudio
                  ? audioFile?.name || loadedAudioFileName || song.audioFileName || ''
                  : song.audioFileName || '',
                duration: hasActiveOfflineAudio && audioDuration > 0 ? audioDuration : song.duration,
                youtubeVideoId: hasActiveOfflineAudio
                  ? ''
                  : hasActiveLinkSource
                    ? youtubeVideoId
                    : song.youtubeVideoId || '',
                youtubeUrl: hasActiveOfflineAudio
                  ? ''
                  : hasActiveLinkSource
                    ? youtubeUrl
                    : song.youtubeUrl || (song.youtubeVideoId ? `https://www.youtube.com/watch?v=${song.youtubeVideoId}` : ''),
                spotifyTrackId: hasActiveOfflineAudio
                  ? ''
                  : hasActiveLinkSource
                    ? spotifyTrackId
                    : song.spotifyTrackId || '',
                spotifyUrl: hasActiveOfflineAudio
                  ? ''
                  : hasActiveLinkSource
                    ? spotifyUrl
                    : song.spotifyUrl || '',
                spotifyCoverUrl: hasActiveOfflineAudio
                  ? ''
                  : hasActiveLinkSource
                    ? spotifyCoverUrl
                    : song.spotifyCoverUrl || '',
              },
            };
            onTranscriptionSuccess(cleanedProject, audioFile || undefined);
            setIsLoadLyricsLocked(true);
            if (
              !hasActiveOfflineAudio &&
              !hasActiveLinkSource &&
              !cleanedProject.song.audioUrl &&
              !cleanedProject.song.youtubeVideoId &&
              !cleanedProject.song.spotifyTrackId
            ) {
              onMissingAudioDetected?.({
                targetRole: 'main',
                projectFileName: file.name,
                songTitle: cleanedProject.song.title,
                artist: cleanedProject.song.artist,
                expectedFileName: song.audioFileName || '',
                expectedLocation:
                  song.audioFilePath ||
                  parsed.audioFilePath ||
                  (typeof song.audioUrl === 'string' ? song.audioUrl : ''),
                reason: 'missing-local-file',
              });
            }
            const instFileJsonB = song.instrumentalAudioFileName || parsed.instrumentalAudioFileName || '';
            const instFilePathJsonB =
              song.instrumentalAudioFilePath || parsed.instrumentalAudioFilePath || '';
            if (instFileJsonB || instFilePathJsonB || song.instrumentalYoutubeVideoId) {
              onCheckProjectInstrumentalAudio?.({
                projectFileName: file.name,
                songId: cleanedProject.song.id,
                songTitle: cleanedProject.song.title,
                artist: cleanedProject.song.artist,
                expectedFileName: instFileJsonB,
                expectedLocation: instFilePathJsonB,
                instrumentalYoutubeVideoId: song.instrumentalYoutubeVideoId || '',
                instrumentalYoutubeUrl: song.instrumentalYoutubeUrl || '',
              });
            }
            notify(
              hasActiveOfflineAudio
                ? `Project loaded (${loadedLines.length} lines) — kept active offline audio & ignored JSON YouTube link`
                : hasActiveLinkSource
                  ? `Project loaded (${loadedLines.length} lines) — kept active link source & ignored JSON YouTube link`
                  : `Project loaded successfully (${loadedLines.length} lyric lines)`
            );
            return;
          }
        }

        // Case 3: Any 3rd-party transcript format (.vtt, .srt, .lrc, .ass, .sbv, .ttml/.xml, .json3, Whisper/Deepgram/AssemblyAI JSON, CSV/TSV, TXT)
        if (result.kind === 'third-party-transcript' && result.cues.length > 0) {
          const hasJp = result.cues.some((c) => /[\u3040-\u30ff\u4e00-\u9faf]/.test(c.text));
          const isRomajiDefault = !hasJp && lyricFormat === 'romaji';
          if (hasJp) setLyricFormat('nihongo');

          const importedProject = parsedTranscriptToProject(result, file.name, isRomajiDefault);
          setSongTitle(importedProject.song.title);
          if (importedProject.song.artist) setArtist(importedProject.song.artist);

          const loadedLines: DraggableLyricLine[] = importedProject.song.lines.map((l) => ({
            id: l.id,
            text: l.text,
            romanization: l.romanization,
            japaneseText: l.japaneseText,
            ruby: l.furigana,
            furigana: l.furigana,
            translation: l.translation,
            startTime: l.startTime,
            endTime: l.endTime,
            words: l.words,
          }));

          setLyricLines(loadedLines);
          setRawLyricsText(loadedLines.map((l) => l.text).join('\n'));
          if (loadedLines.length > 0) {
            setActiveLineId(loadedLines[0].id);
            if (loadedLines[0].startTime !== null) setMarkerA(loadedLines[0].startTime);
            if (loadedLines[0].endTime !== null) setMarkerB(loadedLines[0].endTime);
          }

          const maxEnd = result.cues[result.cues.length - 1].endTime;
          if (maxEnd > 0) {
            setAudioDuration((prev) => Math.max(prev, Math.ceil(maxEnd + 10)));
          }

          onTranscriptionSuccess(importedProject);

          setLoadedAudioFileName(file.name);
          setYoutubeVideoId('');
          setYoutubeUrl('');
          setSpotifyTrackId('');
          setSpotifyUrl('');
          setSpotifyCoverUrl('');
          setInstrumentalYoutubeVideoId('');
          setInstrumentalYoutubeUrl('');
          setInstrumentalAudioFileName('');
          setInstrumentalAudioFilePath('');
          setInstrumentalOffsetSec(0);
          const thirdPartyLoadKey = `tp_${Date.now()}_${file.name}`;
          lastLoadedProjectKeyRef.current = thirdPartyLoadKey;
          setIsLoadLyricsLocked(true);
          if (!audioFile && !audioUrl) {
            onMissingAudioDetected?.({
              targetRole: 'main',
              projectFileName: file.name,
              songTitle: importedProject.song.title,
              artist: importedProject.song.artist,
              expectedFileName: '',
              expectedLocation: '',
              reason: 'transcript-no-audio',
            });
          }
          notify(
            `${result.formatLabel} loaded (${loadedLines.length} lines)! Checking Hello! Project Wiki for member colors...`
          );

          const hints = extractSongMetaHintsFromFileName(file.name);
          const sampleText = loadedLines
            .slice(0, 4)
            .map((l) => l.text)
            .filter(Boolean)
            .join(' ');
          void fetchHelloProWikiColors({
            title: result.title || hints.titleHint || songTitle || importedProject.song.title,
            artist: result.artist || hints.artistHint || artist || importedProject.song.artist,
            referenceSample: sampleText,
            format: hasJp ? 'nihongo' : isRomajiDefault ? 'romaji' : 'nihongo',
          }).then((wikiMatch) => {
            if (!wikiMatch || !wikiMatch.hasColorCoding) return;
            if (lastLoadedProjectKeyRef.current !== thirdPartyLoadKey) return;
            const colored = applyWikiResultToKaraokeLines(importedProject.song.lines, wikiMatch);
            if (colored.coloredLineCount === 0) return;

            const updatedDraggable: DraggableLyricLine[] = colored.lines.map((l) => ({
              id: l.id,
              text: l.text,
              romanization: l.romanization,
              japaneseText: l.japaneseText,
              ruby: l.furigana,
              furigana: l.furigana,
              translation: l.translation,
              startTime: l.startTime,
              endTime: l.endTime,
              words: l.words,
            }));
            setLyricLines(updatedDraggable);
            if (wikiMatch.title && (!result.title || updatedDraggable.length > 0)) {
              setSongTitle((prev) => prev || wikiMatch.title);
            }
            if (wikiMatch.artist) {
              setArtist((prev) => prev || wikiMatch.artist);
            }
            onTranscriptionSuccess({
              ...importedProject,
              song: {
                ...importedProject.song,
                title: result.title || importedProject.song.title || wikiMatch.title,
                artist: result.artist || importedProject.song.artist || wikiMatch.artist,
                lines: colored.lines,
              },
            });
            notify(
              `Wiki Fandom member colors auto-applied to ${colored.coloredLineCount} lines (${wikiMatch.title || file.name})!`
            );
          });
          return;
        }

        notify('No valid transcript or lyric lines found in the file.');
      } catch (err) {
        console.error('Failed to parse loaded project file:', err);
        notify('Failed to read file. Please verify that the project or transcript file is valid!');
      } finally {
        if (projectFileInputRef.current) {
          projectFileInputRef.current.value = '';
        }
      }
    };
    reader.readAsText(file);
  };

  // Build unified KaraokeProject snapshot from current Transcriber Editor state
  const buildProjectSnapshot = (allowEmptySynced: boolean = false): { project: KaraokeProject; audioFile?: File } | null => {
    const syncedOnly = lyricLines.filter(
      (l) => typeof l.startTime === 'number' && typeof l.endTime === 'number'
    );

    if (syncedOnly.length === 0 && !allowEmptySynced) {
      return null;
    }

    const sorted = [...syncedOnly].sort((a, b) => (a.startTime || 0) - (b.startTime || 0));

    const rawFormattedLines: KaraokeLine[] = sorted.map((line, idx) => {
      const enrichedWords: KaraokeWord[] = (line.words || []).map((w, wIdx) => ({
        id: w.id || `word-manual-${idx}-${wIdx}-${Date.now()}`,
        text: w.text,
        romanization: w.romanization || '',
        japaneseText: w.japaneseText || '',
        ruby: w.ruby || w.furigana || '',
        furigana: w.furigana || w.ruby || '',
        translation: w.translation || '',
        startTime: w.startTime,
        endTime: w.endTime,
        color: w.color || DEFAULT_WORD_COLOR,
      }));

      const lineStart = typeof line.startTime === 'number' ? line.startTime : 0;
      const lineEnd = typeof line.endTime === 'number' ? line.endTime : lineStart + 3;
      return {
        id: line.id || `manual-line-${idx}-${Date.now()}`,
        text: line.text,
        romanization: line.romanization || '',
        japaneseText: line.japaneseText || '',
        furigana: line.furigana || line.ruby || '',
        translation: line.translation || '',
        startTime: lineStart,
        endTime: lineEnd,
        leadInDuration: 1.8,
        words: enrichedWords,
      };
    });

    const enrichedLines = rawFormattedLines.length > 0 ? ensureCompleteLyricReadings(rawFormattedLines) : [];
    const calibrated = enrichedLines.length > 0 ? recalculateAndCalibrateTimings(enrichedLines) : [];
    const maxTime = calibrated.reduce((max, l) => Math.max(max, l.endTime), 0);

    const resolvedTitle = songTitle || (audioFile ? audioFile.name.replace(/\.[^/.]+$/, '') : (calibrated.length > 0 ? 'Manual Transcribed Song' : ''));
    const resolvedArtist = artist || '';
    const resolvedExportedAt = new Date().toISOString();
    const resolvedId = currentProject?.song?.id || `manual-proj-${Date.now()}`;

    const projectSnapshot: KaraokeProject = {
      version: '1.0',
      app: 'cokyday-karaoke-studio',
      type: 'word-sync-project',
      exportedAt: resolvedExportedAt,
      playbackRate: 1,
      activeLineIndex: 0,
      activeWordIndex: 0,
      song: {
        id: resolvedId,
        title: resolvedTitle,
        artist: resolvedArtist,
        audioUrl: audioUrl || (audioFile ? URL.createObjectURL(audioFile) : ''),
        audioFileName: audioFile?.name || loadedAudioFileName || currentProject?.song?.audioFileName || '',
        audioFilePath: getLocalFilePath(audioFile) || loadedAudioFilePath || currentProject?.song?.audioFilePath || '',
        youtubeVideoId: youtubeVideoId || undefined,
        youtubeUrl: youtubeUrl || undefined,
        spotifyTrackId: spotifyTrackId || undefined,
        spotifyUrl: spotifyUrl || undefined,
        spotifyCoverUrl: spotifyCoverUrl || undefined,
        instrumentalYoutubeVideoId: instrumentalYoutubeVideoId || undefined,
        instrumentalYoutubeUrl: instrumentalYoutubeUrl || undefined,
        instrumentalAudioFileName: instrumentalAudioFileName || undefined,
        instrumentalAudioFilePath: instrumentalAudioFilePath || undefined,
        instrumentalOffsetSec: (instrumentalYoutubeVideoId || instrumentalAudioFileName)
          ? Number((instrumentalOffsetSec || 0).toFixed(2))
          : undefined,
        instrumentalTrimStartSec:
          (instrumentalYoutubeVideoId || instrumentalAudioFileName) && instrumentalTrimStartSec > 0
            ? Number(instrumentalTrimStartSec.toFixed(2))
            : undefined,
        instrumentalTrimEndSec:
          (instrumentalYoutubeVideoId || instrumentalAudioFileName) && instrumentalTrimEndSec && instrumentalTrimEndSec > 0
            ? Number(instrumentalTrimEndSec.toFixed(2))
            : undefined,
        instrumentalSceneMarkers:
          (instrumentalYoutubeVideoId || instrumentalAudioFileName) && instrumentalSceneMarkers.length > 0
            ? instrumentalSceneMarkers
            : undefined,
        mainVolume: 100,
        instrumentalVolume: 100,
        duration: maxTime > 0 ? Math.max(maxTime + 2, audioDuration) : audioDuration,
        theme: 'black',
        wipeColor: 'pink',
        ambientEffect: 'none',
        hitSoundMode: 'soft',
        hitSoundVolume: 50,
        cursorStyle: 'music',
        lyricFormat,
        backgroundSettings: {
          type: 'black',
          brightness: 100,
          contrast: 100,
          blur: 0,
          overlayOpacity: 50,
          ambientEffect: 'none',
        },
        lines: calibrated,
        translationLanguage: selectedLanguage,
        textEffect: 'static',
      },
    };

    lastLoadedProjectKeyRef.current = `${resolvedId}_${resolvedTitle}_${calibrated.length}_${resolvedExportedAt}`;
    return { project: projectSnapshot, audioFile: audioFile || undefined };
  };

  // Expose snapshot builder, pause handler, & playback timer sync to parent App
  useImperativeHandle(ref, () => ({
    buildCurrentProjectForTester: () => buildProjectSnapshot(true),
    getActiveMainSource: () => ({
      audioFile,
      audioUrl,
      audioDuration,
      youtubeVideoId,
      youtubeUrl,
      spotifyTrackId,
      spotifyUrl,
      spotifyCoverUrl,
    }),
    attachMainMediaSource: (media: MainMediaAttachmentPatch) => {
      playRangeTargetRef.current = null;
      if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
      }
      if (ytPlayerRef.current) {
        ytPlayerRef.current.pause();
      }
      setIsPlaying(false);
      setCurrentTime(0);

      if (media.audioFile) {
        setYoutubeVideoId('');
        setYoutubeUrl('');
        setSpotifyTrackId('');
        setSpotifyUrl('');
        setSpotifyCoverUrl('');
        setAudioFile(media.audioFile);
        setLoadedAudioFileName(media.audioFileName || media.audioFile.name);
        setLoadedAudioFilePath(
          media.audioFilePath || getLocalFilePath(media.audioFile) || ''
        );
        setAudioUrl(media.audioUrl || URL.createObjectURL(media.audioFile));
      } else if (media.youtubeVideoId || media.spotifyTrackId) {
        setAudioFile(null);
        setAudioUrl(media.audioUrl || '');
        setLoadedAudioFileName(media.audioFileName || '');
        setLoadedAudioFilePath('');
        setYoutubeVideoId(media.youtubeVideoId || '');
        setYoutubeUrl(
          media.youtubeUrl ||
            (media.youtubeVideoId ? `https://www.youtube.com/watch?v=${media.youtubeVideoId}` : '')
        );
        setSpotifyTrackId(media.spotifyTrackId || '');
        setSpotifyUrl(media.spotifyUrl || '');
        setSpotifyCoverUrl(media.spotifyCoverUrl || '');
        setPeaks(generateSyntheticPeaks(300));
      } else if (media.audioUrl) {
        setAudioFile(null);
        setYoutubeVideoId('');
        setYoutubeUrl('');
        setSpotifyTrackId('');
        setSpotifyUrl('');
        setSpotifyCoverUrl('');
        setAudioUrl(media.audioUrl);
        setLoadedAudioFileName(media.audioFileName || '');
        setLoadedAudioFilePath(media.audioFilePath || '');
        setPeaks(generateSyntheticPeaks(300));
      }

      if (typeof media.duration === 'number' && media.duration > 0) {
        setAudioDuration(media.duration);
      }
      if (media.title && !songTitle.trim()) {
        setSongTitle(media.title);
      }
      if (media.artist && !artist.trim()) {
        setArtist(media.artist);
      }
    },
    pausePlayback: () => {
      playRangeTargetRef.current = null;
      if (loopTimeoutRef.current) clearTimeout(loopTimeoutRef.current);
      mediaPause();
      setIsPlaying(false);
    },
    closeModals: () => {
      setIsAITranscribeModalOpen(false);
      setIsYouTubeModalOpen(false);
      setIsSongSourceModalOpen(false);
      setIsManualTranslateOpen(false);
      setEditingSingleWordModal(null);
    },
    getCurrentTime: () => getMediaCurrentTime(),
    seekToTime: (seconds: number) => {
      mediaSeek(seconds);
    },
  }));

  // Keep a ref to latest lyricLines for pure side-effect sync
  const lyricLinesRef = useRef<DraggableLyricLine[]>(lyricLines);
  useEffect(() => {
    lyricLinesRef.current = lyricLines;
  }, [lyricLines]);

  // Keep Box 1 rawLyricsText aligned whenever lyrics are locked & edited in Transcriber Editor
  useEffect(() => {
    if (isLoadLyricsLocked && lyricLines.length > 0) {
      const nextText = lyricLines.map((l) => l.text).join('\n');
      setRawLyricsText((prev) => (prev === nextText ? prev : nextText));
    }
  }, [lyricLines, isLoadLyricsLocked]);

  // Sync edits made in Karaoke Tester / Instrumental Tab back into Transcriber Editor
  useEffect(() => {
    if (!testerEditNonce || testerEditNonce === lastSyncedTesterNonceRef.current) return;
    lastSyncedTesterNonceRef.current = testerEditNonce;
    if (!currentProject?.song) return;

    const song = currentProject.song;
    if (song.title !== undefined) setSongTitle(song.title);
    if (song.artist !== undefined) setArtist(song.artist);
    if (song.lyricFormat === 'romaji' || song.lyricFormat === 'nihongo') {
      setLyricFormat(song.lyricFormat as 'romaji' | 'nihongo');
    }
    if (song.translationLanguage) {
      setSelectedLanguage(song.translationLanguage);
      selectedLanguageRef.current = song.translationLanguage;
    }
    if (typeof song.duration === 'number' && song.duration > 0) {
      setAudioDuration(song.duration);
    }
    setInstrumentalYoutubeVideoId(song.instrumentalYoutubeVideoId || '');
    setInstrumentalYoutubeUrl(
      song.instrumentalYoutubeUrl ||
        (song.instrumentalYoutubeVideoId
          ? `https://www.youtube.com/watch?v=${song.instrumentalYoutubeVideoId}`
          : '')
    );
    setInstrumentalAudioFileName(song.instrumentalAudioFileName || '');
    setInstrumentalAudioFilePath(song.instrumentalAudioFilePath || '');
    setInstrumentalOffsetSec(
      typeof song.instrumentalOffsetSec === 'number' ? song.instrumentalOffsetSec : 0
    );
    setInstrumentalTrimStartSec(
      typeof song.instrumentalTrimStartSec === 'number'
        ? Math.max(0, song.instrumentalTrimStartSec)
        : 0
    );
    setInstrumentalTrimEndSec(
      typeof song.instrumentalTrimEndSec === 'number' && song.instrumentalTrimEndSec > 0
        ? song.instrumentalTrimEndSec
        : undefined
    );
    setInstrumentalSceneMarkers(
      Array.isArray(song.instrumentalSceneMarkers) ? song.instrumentalSceneMarkers : []
    );

    const fullyEnriched = ensureCompleteLyricReadings(song.lines || []);
    const updatedSyncedLines: DraggableLyricLine[] = fullyEnriched.map((sl, idx) => ({
      id: sl.id || `line-${idx}-${Date.now()}`,
      text: sl.text || '',
      romanization: sl.romanization || '',
      japaneseText: sl.japaneseText || '',
      ruby: sl.furigana || (sl as any).ruby || '',
      furigana: sl.furigana || (sl as any).ruby || '',
      translation: sl.translation || '',
      startTime: typeof sl.startTime === 'number' ? sl.startTime : null,
      endTime: typeof sl.endTime === 'number' ? sl.endTime : null,
      words: (sl.words || []).map((w, wIdx) => ({
        id: w.id || `word-${idx}-${wIdx}-${Date.now()}`,
        text: w.text,
        romanization: w.romanization || '',
        japaneseText: w.japaneseText || '',
        ruby: w.ruby || w.furigana || '',
        furigana: w.furigana || w.ruby || '',
        translation: w.translation || '',
        startTime: w.startTime,
        endTime: w.endTime,
        color: w.color || DEFAULT_WORD_COLOR,
      })),
    }));

    lastLoadedProjectKeyRef.current = `${song.id || 'proj'}_${song.title || ''}_${(song.lines || []).length}_${currentProject.exportedAt || ''}`;

    const updatedIds = new Set(updatedSyncedLines.map((l) => l.id));
    const unsyncedLines = lyricLinesRef.current.filter(
      (l) =>
        !updatedIds.has(l.id) &&
        (typeof l.startTime !== 'number' || typeof l.endTime !== 'number')
    );
    const combined = [...updatedSyncedLines, ...unsyncedLines];

    setEditingLineReadingsId(null);
    setEditingSingleWordModal(null);
    setEditingWordId(null);
    setSelectedWordId(null);
    setLyricLines(combined);
    setRawLyricsText(combined.map((l) => l.text).join('\n'));
    if (combined.length > 0) {
      const currentActive = combined.find((l) => l.id === activeLineIdRef.current) || combined[0];
      setActiveLineId(currentActive.id);
      if (currentActive.startTime !== null) setMarkerA(currentActive.startTime);
      if (currentActive.endTime !== null) setMarkerB(currentActive.endTime);
    } else {
      setActiveLineId(null);
    }
  }, [testerEditNonce, currentProject]);

  // Apply to Studio
  const handleApplyToKaraokeStudio = () => {
    const snapshot = buildProjectSnapshot(false);
    if (!snapshot) {
      notify('No synced lyrics yet. Drag lyrics onto waveform or set Markers A and B.');
      return;
    }

    onBackToStudio(snapshot);
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    setTimeout(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }, 50);
  };

  // High-Resolution Peaks specifically zoomed to the active line
  const activeLineStartTime = activeLine?.startTime ?? null;
  const activeLineEndTime = activeLine?.endTime ?? null;
  const trimmedPeaks = useMemo(() => {
    if (activeLineStartTime === null || activeLineEndTime === null || peaks.length === 0) {
      return Array(100).fill(0.35);
    }
    const startRatio = activeLineStartTime / (audioDuration || 1);
    const endRatio = activeLineEndTime / (audioDuration || 1);
    const startIdx = Math.max(0, Math.floor(startRatio * peaks.length));
    const endIdx = Math.min(peaks.length, Math.ceil(endRatio * peaks.length));
    const slice = peaks.slice(startIdx, Math.max(startIdx + 4, endIdx));

    const targetBars = 100;
    if (slice.length === 0) return Array(targetBars).fill(0.35);
    const result: number[] = [];
    for (let i = 0; i < targetBars; i++) {
      const origIndex = Math.min(slice.length - 1, Math.floor((i / targetBars) * slice.length));
      result.push(slice[origIndex]);
    }
    return result;
  }, [activeLineStartTime, activeLineEndTime, peaks, audioDuration]);

  const trimmedPeaksBarsContent = useMemo(
    () =>
      trimmedPeaks.map((peak, idx) => (
        <div
          key={idx}
          style={{ height: `${Math.max(12, peak * 90)}%` }}
          className="w-full bg-gradient-to-t from-rose-900/40 via-rose-700/30 to-rose-500/30 rounded-full"
        />
      )),
    [trimmedPeaks]
  );

  // Live merged word timings when dragging a pink divider (skips full lyricLines tree updates)
  const effectiveActiveWords = useMemo(() => {
    const baseWords = activeLine?.words;
    if (!baseWords || baseWords.length === 0) return baseWords;
    if (
      draggingWordDividerPreview &&
      baseWords[draggingWordDividerPreview.divIdx] &&
      baseWords[draggingWordDividerPreview.divIdx + 1]
    ) {
      const updated = [...baseWords];
      updated[draggingWordDividerPreview.divIdx] = {
        ...updated[draggingWordDividerPreview.divIdx],
        endTime: draggingWordDividerPreview.time,
      };
      updated[draggingWordDividerPreview.divIdx + 1] = {
        ...updated[draggingWordDividerPreview.divIdx + 1],
        startTime: draggingWordDividerPreview.time,
      };
      return updated;
    }
    return baseWords;
  }, [activeLine?.words, draggingWordDividerPreview]);

  // Memoize Box 2 lyric cards so scrubbing currentTime or word dividers skips re-rendering 50+ lines & 400+ word chips
  const box2LyricCards = useMemo(() => {
    if (lyricLines.length === 0) {
      return (
        <p className="text-xs text-zinc-500 italic text-center py-8">
          No lyrics yet
        </p>
      );
    }
    return lyricLines.map((item, idx) => {
      const isSynced = item.startTime !== null && item.endTime !== null;
      const isSelected = activeLineId === item.id;
      const isEditingThisLine = editingLineReadingsId === item.id;

      if (isEditingThisLine) {
        return (
          <div
            key={item.id}
            onClick={(e) => e.stopPropagation()}
            className="p-4 rounded-2xl border border-rose-500 bg-zinc-950 space-y-3.5 shadow-xl"
          >
            {/* Header with Title and Save / Cancel */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-2.5">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-bold text-rose-400">
                  Edit Line #{idx + 1} Per Word
                </span>
                <span className="text-[10px] bg-rose-500/20 text-rose-300 px-2 py-0.5 rounded-full font-mono">
                  {editingLineWords.length} Words • Default: {isDefaultRomaji ? 'Romaji' : 'Japanese'}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => handleSaveEditLine(item.id)}
                  className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center gap-1.5 shadow-sm transition active:scale-95"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Save Words</span>
                </button>
                <button
                  type="button"
                  onClick={handleCancelEditLine}
                  className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 font-bold text-xs flex items-center gap-1 border border-zinc-800 transition active:scale-95"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
              </div>
            </div>

            {/* Word-by-word list */}
            <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
              {editingLineWords.length === 0 ? (
                <div className="p-4 text-center text-zinc-500 text-xs italic">
                  No words in this line.
                </div>
              ) : (
                editingLineWords.map((ew, wIdx) => (
                  <div
                    key={ew.id || wIdx}
                    className="p-3 rounded-xl bg-zinc-900/80 border border-zinc-800/80 space-y-2 hover:border-zinc-700 transition"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-rose-400">
                        Word #{wIdx + 1}
                      </span>
                      {editingLineWords.length > 1 && (
                        <div className="relative inline-flex items-center">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteWordIdx(confirmDeleteWordIdx === wIdx ? null : wIdx)}
                            className={`p-1 rounded transition ${
                              confirmDeleteWordIdx === wIdx
                                ? 'text-rose-400 bg-rose-950/60 ring-1 ring-rose-500/50'
                                : 'text-zinc-500 hover:text-rose-400'
                            }`}
                            title={`Delete Word #${wIdx + 1}`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>

                          {confirmDeleteWordIdx === wIdx && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className="absolute right-0 top-full mt-1 z-30 flex items-center gap-1 p-1 bg-zinc-950 border border-zinc-750 rounded-lg shadow-xl animate-in fade-in zoom-in-95"
                            >
                              <div className="absolute right-2 bottom-full w-0 h-0 border-x-3 border-x-transparent border-b-3 border-b-zinc-750" />
                              <button
                                type="button"
                                onClick={() => {
                                  handleDeleteWordFromEditingLine(wIdx);
                                  setConfirmDeleteWordIdx(null);
                                }}
                                className="p-1 rounded bg-zinc-850 hover:bg-zinc-800 text-emerald-400 hover:text-emerald-300 border border-zinc-750 transition active:scale-90 cursor-pointer"
                              >
                                <Check className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteWordIdx(null)}
                                className="p-1 rounded bg-zinc-850 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 border border-zinc-750 transition active:scale-90 cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {/* Kotak 1: Romaji or Japanese */}
                      <div>
                        <label className="block text-[10px] font-bold text-rose-300 uppercase tracking-wider mb-1">
                          1. {isDefaultRomaji ? 'Romaji (Primary)' : 'Japanese (Primary)'}
                        </label>
                        <input
                          type="text"
                          value={isDefaultRomaji ? ew.romaji : ew.japanese}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEditingLineWords((prev) =>
                              prev.map((w, i) =>
                                i === wIdx ? { ...w, [isDefaultRomaji ? 'romaji' : 'japanese']: val } : w
                              )
                            );
                          }}
                          className="w-full px-2.5 py-1.5 bg-black border border-zinc-750 focus:border-rose-500 rounded-lg text-xs text-white outline-none"
                          placeholder={isDefaultRomaji ? 'e.g. Yume' : 'e.g. 夢'}
                        />
                      </div>

                      {/* Kotak 2: Japanese or Romaji */}
                      <div>
                        <label className="block text-[10px] font-bold text-pink-300 uppercase tracking-wider mb-1">
                          2. {isDefaultRomaji ? 'Japanese' : 'Romaji'}
                        </label>
                        <input
                          type="text"
                          value={isDefaultRomaji ? ew.japanese : ew.romaji}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEditingLineWords((prev) =>
                              prev.map((w, i) =>
                                i === wIdx ? { ...w, [isDefaultRomaji ? 'japanese' : 'romaji']: val } : w
                              )
                            );
                          }}
                          className="w-full px-2.5 py-1.5 bg-black border border-zinc-750 focus:border-pink-500 rounded-lg text-xs text-white outline-none"
                          placeholder={isDefaultRomaji ? 'e.g. 夢' : 'e.g. Yume'}
                        />
                      </div>

                      {/* Kotak 3: Ruby / Furigana */}
                      <div>
                        <label className="block text-[10px] font-bold text-amber-300 uppercase tracking-wider mb-1">
                          3. Ruby / Furigana
                        </label>
                        <input
                          type="text"
                          value={ew.ruby}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEditingLineWords((prev) =>
                              prev.map((w, i) => (i === wIdx ? { ...w, ruby: val } : w))
                            );
                          }}
                          className="w-full px-2.5 py-1.5 bg-black border border-zinc-750 focus:border-amber-500 rounded-lg text-xs text-amber-200 outline-none font-mono"
                          placeholder="e.g. ゆめ"
                        />
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        );
      }

      return (
        <div
          key={item.id}
          draggable={true}
          onDragStart={(e) => handleDragStart(e, item.id)}
          onClick={() => {
            setActiveLineId(item.id);
            if (isSynced) {
              setMarkerA(item.startTime!);
              setMarkerB(item.endTime!);
              handleSeek(item.startTime!);
            }
            scrollToOverviewPlayer();
          }}
          className={`p-3 rounded-2xl border transition-all flex flex-wrap sm:flex-nowrap items-start justify-between gap-3 cursor-pointer group ${
            isSelected
              ? 'bg-rose-950/25 border-rose-500/60 ring-1 ring-rose-500/30 shadow-sm'
              : isSynced
              ? 'bg-black/90 border-zinc-800/80 hover:border-rose-500/40'
              : 'bg-black/60 border-zinc-800/80 hover:border-zinc-700'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <span title="Drag this card onto waveform" className="pt-1">
              <GripVertical className="w-4 h-4 text-zinc-600 group-hover:text-rose-400 shrink-0 transition" />
            </span>
            <div className="space-y-1.5 min-w-0 flex-1">
              {/* Header: Line # and Status */}
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-mono text-xs font-bold text-rose-400 shrink-0">
                  Line #{idx + 1}
                </span>
                {isSelected && (
                  <span className="text-[10px] bg-rose-600/90 text-white font-extrabold px-1.5 py-0.5 rounded shrink-0">
                    Active
                  </span>
                )}

                {/* Timing info */}
                {isSynced ? (
                  <span className="text-[11px] font-mono text-zinc-400 shrink-0 inline-flex items-center gap-1 flex-wrap">
                    <span>Range:</span>
                    <InlineEditableTime
                      value={item.startTime!}
                      onCommit={(newSec) => handleSetLineStartEnd(item.id, 'start', newSec)}
                      className="text-emerald-400 text-[11px] px-1 py-0"
                      title="Click to edit line Start Time (MM:SS.xx or seconds)"
                    />
                    <span>➔</span>
                    <InlineEditableTime
                      value={item.endTime!}
                      onCommit={(newSec) => handleSetLineStartEnd(item.id, 'end', newSec)}
                      className="text-amber-400 text-[11px] px-1 py-0"
                      title="Click to edit line End Time (MM:SS.xx or seconds)"
                    />
                    <span>({formatSeconds(item.endTime! - item.startTime!)})</span>
                  </span>
                ) : (
                  <span className="text-[11px] text-zinc-500 italic shrink-0">
                    (Unsynced — click or drag onto waveform)
                  </span>
                )}
              </div>

              {/* Per-word chips spaced by word with furigana if present & click to edit per word */}
              <div className="flex flex-wrap items-end gap-1.5 pt-0.5">
                {(() => {
                  const kanjiRegex = /[\u4e00-\u9faf\u3400-\u4dbf]/;
                  const t1 = isDefaultRomaji
                    ? (item.romanization || item.text || '')
                    : (item.japaneseText || item.text || '');
                  const t2 = isDefaultRomaji
                    ? (item.japaneseText || '')
                    : (item.romanization || '');

                  const mainTokens = t1.trim().split(/\s+/).filter(Boolean);
                  const secTokens = t2.trim().split(/\s+/).filter(Boolean);

                  const wordItems = item.words && item.words.length > 0
                    ? item.words.map((w, i) => {
                        const wMain = isDefaultRomaji
                          ? (w.romanization || w.text)
                          : (w.japaneseText || w.text);
                        const fallbackSec = secTokens.length === item.words!.length ? (secTokens[i] || '') : '';
                        const wSec = isDefaultRomaji
                          ? (w.japaneseText || fallbackSec)
                          : (w.romanization || (wMain && wanakana?.toRomaji ? wanakana.toRomaji(wMain) : '') || fallbackSec);
                        const japCandidate = isDefaultRomaji ? (w.japaneseText || '') : (w.japaneseText || w.text || wMain);
                        const hasKanji = kanjiRegex.test(japCandidate);
                        // Furigana ONLY for words whose Japanese text contains Kanji
                        const rawFuri = (w.furigana || w.ruby || '').trim();
                        const wFuri = (hasKanji && rawFuri && rawFuri !== japCandidate && rawFuri !== wMain && !kanjiRegex.test(rawFuri)) ? rawFuri : '';
                        return { id: w.id || `w-${i}`, main: wMain, secondary: wSec, furigana: wFuri, text: w.text, rawWord: w, hasKanji };
                      })
                    : (() => {
                        const rawFallbackTokens = isDefaultRomaji
                          ? (mainTokens.length > 0 ? mainTokens : (item.text || '').trim().split(/\s+/).filter(Boolean))
                          : !(/[\u3040-\u30ff\u4e00-\u9faf]/.test(item.text || ''))
                            ? (item.text || '').trim().split(/\s+/).filter(Boolean)
                            : segmentJapaneseText(item.text || '');
                        const fallbackIsEn = classifyLineTokensEnglishVsRomaji(
                          rawFallbackTokens,
                          item.japaneseText
                        );
                        return rawFallbackTokens.map((tok, i) => {
                          const isTokJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(tok);
                          const isEnTok = !isTokJp && Boolean(fallbackIsEn[i]);
                          const trans = offlineTranslateWord(tok, isDefaultRomaji, isEnTok);
                          const wMain = isEnTok ? tok : isDefaultRomaji ? tok : (trans.japaneseText || tok);
                          const wSec = isEnTok
                            ? tok
                            : isDefaultRomaji
                              ? (trans.japaneseText || tok)
                              : (trans.romanization || (wanakana?.toRomaji ? wanakana.toRomaji(tok) : ''));
                          const japCandidate = isDefaultRomaji ? wSec : wMain;
                          const hasKanji = kanjiRegex.test(japCandidate);
                          const wFuri = !isEnTok && hasKanji ? (trans.furigana || '') : '';
                          return {
                            id: `tok-${i}`,
                            main: wMain,
                            secondary: wSec,
                            furigana: wFuri,
                            text: tok,
                            rawWord: null,
                            hasKanji,
                          };
                        });
                      })();

                  if (wordItems.length === 0) {
                    return (
                      <span className="text-xs text-zinc-500 italic">
                        No words loaded
                      </span>
                    );
                  }

                  return wordItems.map((word, wIdx) => (
                    <div
                      key={word.id || wIdx}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenSingleWordModal(item.id, word, wIdx);
                      }}
                      className="px-2.5 py-1.5 rounded-xl bg-zinc-900/90 border border-zinc-800 hover:border-rose-500/60 flex flex-col items-center justify-center text-center shadow-sm cursor-pointer group/wbox transition min-w-[38px] relative"
                      title="Click to edit Romaji, Japanese, and Furigana for this word"
                    >
                      {/* Primary Word Text (Romaji or Japanese with Kanji-only Furigana directly above Kanji) */}
                      <div className="flex items-center gap-1">
                        {!isDefaultRomaji ? (
                          <KanjiRubyText
                            text={word.main}
                            furigana={word.hasKanji ? word.furigana : ''}
                            className="text-xs sm:text-sm font-bold text-zinc-100 group-hover/wbox:text-rose-200 transition leading-tight"
                            rtClassName="text-[10px] font-mono font-medium text-amber-300 leading-none mb-0.5 select-none"
                          />
                        ) : (
                          <span className="text-xs sm:text-sm font-bold text-zinc-100 group-hover/wbox:text-rose-200 transition leading-tight">
                            {word.main}
                          </span>
                        )}
                        <Pencil className="w-2.5 h-2.5 text-zinc-500 group-hover/wbox:text-rose-400 transition opacity-0 group-hover/wbox:opacity-100 shrink-0" />
                      </div>

                      {/* Secondary Text: If Default Romaji => Japanese with Kanji-only Furigana; If Default Japanese => Romaji */}
                      {word.secondary && word.secondary !== word.main ? (
                        isDefaultRomaji ? (
                          <div className="mt-1 leading-none">
                            <KanjiRubyText
                              text={word.secondary}
                              furigana={word.hasKanji ? word.furigana : ''}
                              className="text-[10px] text-pink-300/90 leading-tight font-medium"
                              rtClassName="text-[9px] font-mono font-medium text-amber-300 leading-none mb-0.5 select-none"
                            />
                          </div>
                        ) : (
                          <span className="text-[10px] text-pink-300/80 leading-none mt-0.5 font-medium">
                            {word.secondary}
                          </span>
                        )
                      ) : null}
                    </div>
                  ));
                })()}
              </div>

              {/* Hasil Translasi di paling bawah kotak words per line */}
              <div className="pt-2 border-t border-zinc-800/60 mt-1.5">
                {editingTranslationLineId === item.id ? (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex items-center gap-1.5 bg-zinc-950 p-1 rounded-xl border border-sky-500/60 shadow-inner"
                  >
                    <input
                      type="text"
                      value={editingTranslationText}
                      onChange={(e) => setEditingTranslationText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleSaveLineTranslation(item.id);
                        else if (e.key === 'Escape') setEditingTranslationLineId(null);
                      }}
                      className="bg-zinc-900 px-2.5 py-1 text-xs text-sky-200 focus:outline-none rounded-lg font-medium flex-1 min-w-[180px]"
                      placeholder={`Type translation (${selectedLanguage})...`}
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => handleSaveLineTranslation(item.id)}
                      className="px-2.5 py-1 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-semibold shrink-0"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingTranslationLineId(null)}
                      className="px-2 py-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-400 text-xs rounded-lg shrink-0"
                    >
                      Cancel
                    </button>
                  </div>
                ) : item.translation && item.translation.trim().length > 0 ? (
                  <div
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingTranslationLineId(item.id);
                      setEditingTranslationText(item.translation || '');
                    }}
                    className="flex items-start gap-2 px-2.5 py-1.5 rounded-xl bg-sky-950/40 border border-sky-500/30 hover:border-sky-400/60 text-xs cursor-pointer group/trans transition shadow-sm w-fit max-w-full"
                    title="Click to edit line translation"
                  >
                    <span className="text-[10px] font-bold font-mono tracking-wider uppercase px-1.5 py-0.5 rounded bg-sky-900/80 text-sky-300 shrink-0 mt-0.5">
                      Translate ({selectedLanguage})
                    </span>
                    <span className="font-medium text-sky-200 group-hover/trans:text-white transition italic whitespace-normal break-words leading-relaxed min-w-0">
                      "{item.translation}"
                    </span>
                    <Pencil className="w-2.5 h-2.5 text-sky-400 opacity-0 group-hover/trans:opacity-100 transition shrink-0 ml-1 mt-1" />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingTranslationLineId(item.id);
                      setEditingTranslationText('');
                    }}
                    className="text-[11px] text-zinc-500 hover:text-sky-300 transition flex items-center gap-1 font-mono"
                    title="Add translation for this line"
                  >
                    <Pencil className="w-2.5 h-2.5 text-zinc-500" />
                    <span>+ Add Translation ({selectedLanguage})</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 self-start pt-1">
            {/* Edit button */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleStartEditLine(item);
              }}
              className="p-1.5 text-zinc-400 hover:text-rose-300 hover:bg-zinc-900 rounded-lg transition"
              title="Edit Romaji, Japanese, and Ruby/Furigana texts"
            >
              <Edit2 className="w-3.5 h-3.5" />
            </button>

            {/* Delete line button with yes/cancel confirmation popup */}
            <div className="relative inline-flex items-center">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setConfirmDeleteLineId(confirmDeleteLineId === item.id ? null : item.id);
                }}
                className={`p-1.5 rounded-lg transition ${
                  confirmDeleteLineId === item.id
                    ? 'text-rose-400 bg-rose-950/60 ring-1 ring-rose-500/50'
                    : 'text-zinc-600 hover:text-rose-400 hover:bg-zinc-900'
                }`}
                title="Delete this line"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              {confirmDeleteLineId === item.id && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 top-full mt-1.5 z-30 flex items-center gap-1 p-1 bg-zinc-950 border border-zinc-750 rounded-xl shadow-2xl animate-in fade-in zoom-in-95"
                >
                  <div className="absolute right-2.5 bottom-full w-0 h-0 border-x-[4px] border-x-transparent border-b-[5px] border-b-zinc-750" />
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setLyricLines((prev) => prev.filter((l) => l.id !== item.id));
                      if (activeLineId === item.id) setActiveLineId(null);
                      setConfirmDeleteLineId(null);
                    }}
                    className="p-1 rounded-lg bg-zinc-850 hover:bg-zinc-800 text-emerald-400 hover:text-emerald-300 border border-zinc-750 transition active:scale-90 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setConfirmDeleteLineId(null);
                    }}
                    className="p-1 rounded-lg bg-zinc-850 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 border border-zinc-750 transition active:scale-90 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      );
    });
  }, [
    lyricLines,
    activeLineId,
    editingLineReadingsId,
    editingLineWords,
    confirmDeleteWordIdx,
    isDefaultRomaji,
    selectedLanguage,
    editingTranslationLineId,
    editingTranslationText,
    confirmDeleteLineId,
    audioDuration,
  ]);

  // Trimmed Playhead ratio within activeLine
  const trimmedPlayheadRatio = useMemo(() => {
    if (!activeLine || activeLine.startTime === null || activeLine.endTime === null) return -1;
    const dur = activeLine.endTime - activeLine.startTime;
    if (dur <= 0) return -1;
    if (currentTime < activeLine.startTime || currentTime > activeLine.endTime) {
      return -1; // outside trimmed range
    }
    return (currentTime - activeLine.startTime) / dur;
  }, [currentTime, activeLine]);

  const syncedCount = lyricLines.filter((l) => l.startTime !== null).length;

  return (
    <div className="space-y-6 animate-fadeIn pb-12 font-['Plus_Jakarta_Sans',sans-serif]">
      {/* Hidden audio element */}
      {audioUrl && (
        <audio
          ref={audioRef}
          src={audioUrl}
          onTimeUpdate={() => {
            if (audioRef.current) {
              handleMediaTimeUpdate(audioRef.current.currentTime);
            }
          }}
          onLoadedMetadata={(e) => {
            const dur = (e.target as HTMLAudioElement).duration;
            if (dur && !isNaN(dur)) setAudioDuration(dur);
          }}
          onEnded={() => {
            playRangeTargetRef.current = null;
            setIsPlaying(false);
          }}
          onError={() => {
            setIsPlaying(false);
            playRangeTargetRef.current = null;
            onMediaLoadError?.({ kind: 'audio' });
          }}
        />
      )}

      {/* Header Banner - Elegant Studio Control Deck */}
      <div className="relative bg-gradient-to-b from-zinc-900/90 via-zinc-950/95 to-black border border-zinc-800/80 rounded-2xl p-4 sm:p-5 shadow-2xl backdrop-blur-xl overflow-hidden before:absolute before:inset-x-0 before:top-0 before:h-[1px] before:bg-gradient-to-r before:from-transparent before:via-rose-500/40 before:to-transparent">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 relative z-10">
          {/* Left: Studio Identity & AI Action */}
          <div className="flex flex-wrap items-center gap-3 sm:gap-4">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-400 shrink-0 shadow-sm">
                <Sliders className="w-4 h-4" />
              </div>
              <div>
                <h2 className="font-extrabold text-sm text-white tracking-tight leading-none">
                  Transcriber Editor
                </h2>
                <p className="text-[10px] text-zinc-400 font-medium mt-1">Timing & AI Word-Level Sync</p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsAITranscribeModalOpen(true)}
              className="px-3.5 py-2 text-xs font-bold text-white bg-gradient-to-r from-rose-600 via-rose-500 to-pink-600 hover:from-rose-500 hover:to-pink-500 rounded-xl shadow-md shadow-rose-950/40 flex items-center gap-1.5 transition transform active:scale-95 border border-rose-400/30 shrink-0 cursor-pointer"
              title="Transcribe song from audio file or YouTube / Spotify link"
            >
              <Sparkles className="w-3.5 h-3.5 text-pink-100" />
              <span>Transcribe Song</span>
            </button>
          </div>

          {/* Right: Track Meta (Title and Artist sejajar) */}
          <div className="flex flex-wrap md:flex-nowrap items-center gap-2.5 flex-1 min-w-0">
            <input
              type="file"
              ref={fileInputRef}
              accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg"
              onChange={handleFileSelect}
              className="hidden"
            />
            <input
              type="file"
              ref={projectFileInputRef}
              accept={THIRD_PARTY_IMPORT_ACCEPT}
              onChange={handleLoadProjectFile}
              className="hidden"
            />

            {/* Song Title and Artist Sejajar (Side-by-side) */}
            <div className="flex items-center gap-2.5 flex-1 min-w-0">
              <div className="flex items-center gap-2 bg-black/75 border border-zinc-800/90 rounded-xl px-3 py-2 flex-1 shadow-inner focus-within:border-rose-500/60 focus-within:ring-1 focus-within:ring-rose-500/20 transition-all min-w-0">
                <Music className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider select-none shrink-0">Title:</span>
                <input
                  type="text"
                  value={songTitle}
                  onChange={(e) => setSongTitle(e.target.value)}
                  placeholder="Song title..."
                  className="bg-transparent text-xs text-white placeholder:text-zinc-600 font-bold focus:outline-none w-full min-w-0"
                  title="Song Title"
                />
              </div>

              <div className="flex items-center gap-2 bg-black/75 border border-zinc-800/90 rounded-xl px-3 py-2 flex-1 shadow-inner focus-within:border-rose-500/60 focus-within:ring-1 focus-within:ring-rose-500/20 transition-all min-w-0">
                <span className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider select-none shrink-0">Artist:</span>
                <input
                  type="text"
                  value={artist}
                  onChange={(e) => setArtist(e.target.value)}
                  placeholder="Artist name..."
                  className="bg-transparent text-xs text-zinc-200 placeholder:text-zinc-600 font-medium focus:outline-none w-full min-w-0"
                  title="Artist"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* KOTAK 1: INPUT TEKS LIRIK & KOTAK 2: DAFTAR LIRIK (SIDE-BY-SIDE) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Box 1: Lyric Text Input (5 cols) - Elegant Studio Design */}
        <div className="lg:col-span-5 relative bg-gradient-to-b from-zinc-950 via-zinc-900/90 to-zinc-950 border border-zinc-800/80 rounded-3xl p-5 space-y-3.5 shadow-xl flex flex-col justify-between overflow-hidden before:absolute before:inset-x-0 before:top-0 before:h-[1px] before:bg-gradient-to-r before:from-transparent before:via-rose-500/40 before:to-transparent">
          {/* Header & Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-xl bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-400 shrink-0 shadow-sm">
                <FileText className="w-4 h-4" />
              </div>
              <h3 className="font-extrabold text-white text-sm tracking-tight">
                1. Lyric Text
              </h3>
            </div>

            {/* Default Lyrics Format Selector */}
            <div className="flex items-center gap-1.5 bg-black/60 border border-zinc-800/80 p-0.5 rounded-xl shadow-inner">
              <span className="text-[10px] uppercase font-bold tracking-wider text-zinc-500 pl-2 pr-1 select-none">
                Default Lyrics Format:
              </span>
              <button
                type="button"
                onClick={() => setLyricFormat('romaji')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-all ${
                  lyricFormat === 'romaji'
                    ? 'bg-rose-600/90 text-white font-bold shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
                title="Default format: Romaji"
              >
                Romaji
              </button>
              <button
                type="button"
                onClick={() => setLyricFormat('nihongo')}
                className={`px-2.5 py-1 text-xs font-semibold rounded-lg transition-all ${
                  lyricFormat === 'nihongo'
                    ? 'bg-rose-600/90 text-white font-bold shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
                title="Default format: Japanese"
              >
                Japanese
              </button>
            </div>
          </div>

          {/* Editor Container & Micro Toolbar */}
          <div className="space-y-2 flex-1 flex flex-col">
            <div className="flex items-center justify-between text-[11px] px-1 text-zinc-400">
              <div className="flex items-center gap-2 font-mono text-[11px]">
                <span className="text-zinc-300 font-medium">{rawLyricsStats.lines} lines</span>
                <span className="text-zinc-600">·</span>
                <span className="text-zinc-400">{rawLyricsStats.chars} chars</span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={isLoadLyricsLocked}
                  onClick={() => {
                    setIsLoadLyricsLocked(false);
                    if (lyricFormat === 'nihongo') {
                      setRawLyricsText(
                        `夢ならばどれほどよかったでしょう\n未だにあなたのことを夢にみる\n忘れた物を取りに帰るように\n古びた思い出の埃を払う`
                      );
                    } else {
                      setRawLyricsText(
                        `Yume naraba dore hodo yokatta deshou\nImada ni anata no koto wo yume ni miru\nWasureta mono wo tori ni kaeru you ni\nFuroubita omoide no hokori wo harau`
                      );
                    }
                    setSongTitle('Lemon');
                    setArtist('Kenshi Yonezu');
                  }}
                  className={`text-[11px] font-medium flex items-center gap-1 transition px-2.5 py-1 rounded-lg border ${
                    isLoadLyricsLocked
                      ? 'bg-zinc-950/40 text-zinc-600 border-zinc-850/80 cursor-not-allowed opacity-50'
                      : 'bg-zinc-900/90 hover:bg-zinc-850 text-zinc-300 hover:text-rose-300 border-zinc-800 shadow-sm active:scale-95'
                  }`}
                  title={
                    isLoadLyricsLocked
                      ? 'Sample button is disabled while locked. Click Reset or load a new project to unlock.'
                      : 'Load sample lyrics: Lemon by Kenshi Yonezu'
                  }
                >
                  <Sparkles className={`w-3.5 h-3.5 ${isLoadLyricsLocked ? 'text-zinc-600' : 'text-rose-400'}`} />
                  <span>Sample: Lemon</span>
                </button>

                {/* Edit / Unlock button right next to Reset */}
                {(() => {
                  const hasLyricsData = Boolean(
                    rawLyricsText.trim() && rawLyricsText.trim() !== 'input lyrics here'
                  );
                  const canEditLyrics = isLoadLyricsLocked && hasLyricsData;
                  return (
                    <button
                      type="button"
                      disabled={!canEditLyrics}
                      onClick={() => {
                        setIsLoadLyricsLocked(false);
                        setTimeout(() => {
                          lyricTextareaRef.current?.focus();
                        }, 0);
                        notify('Lyric Text unlocked! Edit lyrics and click "Load to Lyric Cards" to update words while keeping existing line timings.');
                      }}
                      className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border flex items-center gap-1.5 transition active:scale-95 ${
                        canEditLyrics
                          ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/40 shadow-sm cursor-pointer'
                          : 'bg-zinc-900/60 text-zinc-500 border-zinc-800/80 opacity-50 cursor-not-allowed'
                      }`}
                      title={
                        !hasLyricsData
                          ? 'No Data Lyrics, Please go to Transcribe Song'
                          : isLoadLyricsLocked
                            ? 'Unlock 1. Lyric Text to edit lyrics (keeps existing line timings when reloaded)'
                            : '1. Lyric Text is currently unlocked for editing'
                      }
                    >
                      <Edit2 className={`w-3.5 h-3.5 ${canEditLyrics ? 'text-amber-400' : 'text-zinc-500'}`} />
                      <span>Edit</span>
                    </button>
                  );
                })()}

                {/* Reset button clearly styled as a colorful, prominent button */}
                <button
                  type="button"
                  onClick={() => handleFullCleanReset(false)}
                  className="px-2.5 py-1 text-[11px] font-bold rounded-lg bg-gradient-to-r from-rose-600 to-rose-500 hover:from-rose-500 hover:to-rose-400 text-white border border-rose-400/60 flex items-center gap-1.5 transition shadow-sm shadow-rose-950/40 active:scale-95 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-white" />
                  <span>Reset</span>
                </button>
              </div>
            </div>

            <textarea
              ref={lyricTextareaRef}
              value={rawLyricsText}
              readOnly={isLoadLyricsLocked}
              spellCheck={false}
              onFocus={() => {
                if (!isLoadLyricsLocked && rawLyricsText === 'input lyrics here') {
                  setRawLyricsText('');
                }
              }}
              onClick={() => {
                if (!isLoadLyricsLocked && rawLyricsText === 'input lyrics here') {
                  setRawLyricsText('');
                }
              }}
              onChange={(e) => setRawLyricsText(e.target.value)}
              placeholder={
                isLoadLyricsLocked
                  ? 'No Data Lyrics, Please go to Transcribe Song'
                  : 'input lyrics here...'
              }
              rows={8}
              className={`w-full flex-1 min-h-[170px] bg-black/85 border rounded-2xl p-3.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none leading-relaxed shadow-inner transition-all resize-y ${
                isLoadLyricsLocked
                  ? 'border-zinc-800/70 opacity-85 cursor-not-allowed select-text'
                  : 'hover:bg-black/95 focus:bg-black border-zinc-800/90 hover:border-zinc-700/90 focus:border-rose-500/60 focus:ring-2 focus:ring-rose-500/20'
              }`}
              title={
                isLoadLyricsLocked
                  ? rawLyricsText.trim()
                    ? 'Locked. Click "Edit" above to unlock and edit lyrics.'
                    : 'No Data Lyrics, Please go to Transcribe Song'
                  : undefined
              }
            />
          </div>

          {/* Action Button */}
          <div className="pt-1">
            <button
              type="button"
              onClick={handleLoadLyricsIntoCards}
              disabled={isLoadLyricsLocked || !rawLyricsText.trim() || rawLyricsText.trim() === 'input lyrics here'}
              className={`w-full py-2.5 px-4 font-bold text-xs rounded-xl shadow-md flex items-center justify-center gap-2 transition-all active:scale-[0.99] ${
                isLoadLyricsLocked
                  ? 'bg-zinc-900/90 text-zinc-500 border border-zinc-800/90 cursor-not-allowed shadow-none'
                  : 'bg-gradient-to-r from-rose-600 via-rose-500 to-pink-600 hover:from-rose-500 hover:to-pink-500 text-white shadow-rose-950/40 disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none'
              }`}
              title={
                isLoadLyricsLocked
                  ? 'Lyrics are locked. Click "Edit" above to unlock and edit without losing line timings, or click Reset.'
                  : 'Load lyrics text into Lyric Cards'
              }
            >
              {isLoadLyricsLocked ? (
                <>
                  <Lock className="w-3.5 h-3.5 text-zinc-500" />
                  <span>Load to Lyric Cards</span>
                </>
              ) : (
                <>
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Load to Lyric Cards</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Box 2: Lyric Lines List (7 cols) */}
        <div className="lg:col-span-7 bg-zinc-950 border border-zinc-850 rounded-3xl p-5 space-y-3.5 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
            <div>
              <h3 className="font-extrabold text-white text-sm flex items-center gap-2">
                <GripVertical className="w-4 h-4 text-rose-400" />
                <span>2. Lyric Lines (Click Line for Word-Level Detail)</span>
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Click a lyric line (e.g. <strong>Line 1</strong>) to open the trimmed word-level waveform player below. Drag onto waveform for instant timing.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-mono font-bold px-3 py-1 rounded-xl bg-zinc-900 border border-zinc-800 text-rose-300">
                {syncedCount} / {lyricLines.length} Synced
              </span>

              {/* Format Info Badge */}
              <span
                className="text-xs font-bold uppercase tracking-wider px-2.5 py-1 rounded-xl bg-zinc-900 border border-zinc-800 text-rose-300 flex items-center gap-1.5 shadow-sm"
                title={`Format: ${isDefaultRomaji ? 'Romaji' : 'Japanese'}`}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-rose-400" />
                <span>{isDefaultRomaji ? 'Romaji' : 'Japanese'}</span>
              </span>

              {/* Read to Target (AI) button with hover floating badge "limited use per day" */}
              <div className="group relative inline-flex items-center">
                {/* Floating badge saat hover */}
                <div className="absolute -top-4 left-1/2 -translate-x-1/2 pointer-events-none z-20 whitespace-nowrap opacity-0 scale-90 translate-y-1.5 group-hover:opacity-100 group-hover:scale-100 group-hover:-translate-y-0.5 transition-all duration-300 ease-out">
                  <div className="flex flex-col items-center">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-gradient-to-r from-amber-600 via-orange-600 to-rose-600 text-white shadow-lg shadow-black/80 border border-amber-300/50 text-[9px] font-black uppercase tracking-wider">
                      <AlertCircle className="w-2.5 h-2.5 text-amber-200 shrink-0 animate-pulse" />
                      <span className="inline-flex items-center tracking-wider">
                        {'limited use per day'.split('').map((char, idx) => (
                          <span
                            key={idx}
                            className="inline-block animate-bounce"
                            style={{
                              animationDelay: `${idx * 45}ms`,
                              animationDuration: '1.1s',
                              animationIterationCount: 'infinite',
                            }}
                          >
                            {char === ' ' ? '\u00A0' : char}
                          </span>
                        ))}
                      </span>
                    </span>
                    <div className="w-0 h-0 border-x-[3.5px] border-x-transparent border-t-[3.5px] border-t-amber-600 -mt-[0.5px]" />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleConvertReadingLines}
                  disabled={isConvertingReading || lyricLines.length === 0}
                  className="px-3 py-1 text-xs font-bold rounded-xl bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 text-white flex items-center gap-1.5 shadow-sm transition active:scale-95 disabled:opacity-40"
                  title={`Convert word readings to ${targetReadLabel} with Furigana only on Kanji characters (without re-transcribing audio or changing timing)`}
                >
                  {isConvertingReading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Reading (AI)...</span>
                    </>
                  ) : (
                    <>
                      <Languages className="w-3.5 h-3.5" />
                      <span>Read to {targetReadLabel} (AI)</span>
                    </>
                  )}
                </button>
              </div>

              {/* Unified Translation Box: Language Dropdown (No AI) + Translation Editor */}
              <div className="flex flex-wrap items-center gap-1.5 bg-zinc-900/90 border border-sky-500/30 rounded-2xl px-2.5 py-1.5 shadow-sm">
                <button
                  type="button"
                  onClick={() => void handleTranslateMissingLines()}
                  disabled={lyricLines.length === 0 || isAutoTranslatingNoAi}
                  className="flex items-center gap-1.5 px-2 py-1 rounded-xl hover:bg-sky-500/15 active:scale-95 text-sky-300 hover:text-sky-200 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  title={`Fill empty translations in ${selectedLanguage} (No AI)`}
                >
                  {isAutoTranslatingNoAi ? (
                    <Loader2 className="w-3.5 h-3.5 text-sky-400 shrink-0 animate-spin" />
                  ) : (
                    <Globe className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  )}
                  <span className="text-[11px] font-bold uppercase tracking-wider">
                    Translate
                  </span>
                </button>

                <select
                  value={selectedLanguage}
                  onChange={(e) => handleSelectTranslationLanguage(e.target.value)}
                  className="bg-zinc-950 border border-zinc-800 hover:border-sky-500/40 text-zinc-200 text-xs font-medium rounded-xl px-2.5 py-1 focus:outline-none focus:ring-1 focus:ring-sky-500/60 cursor-pointer transition"
                  title="Select Target Translation Language (auto-translates without AI)"
                >
                  {TRANSLATION_LANGUAGES.map((lang) => (
                    <option key={lang} value={lang} className="bg-zinc-900 text-zinc-100">
                      {lang}
                    </option>
                  ))}
                </select>

                <span className="h-4 w-px bg-zinc-800 hidden sm:inline-block" />

                {/* Translation Editor Modal button */}
                <button
                  type="button"
                  onClick={() => setIsManualTranslateOpen(true)}
                  disabled={lyricLines.length === 0}
                  className="px-2.5 py-1 text-xs font-medium rounded-xl bg-zinc-950 hover:bg-zinc-850 border border-zinc-800 text-zinc-300 hover:text-white flex items-center gap-1.5 transition active:scale-95 disabled:opacity-40 shadow-sm cursor-pointer"
                  title="Open Translation Editor to edit or input line-by-line translations"
                >
                  <FileEdit className="w-3.5 h-3.5 text-sky-400" />
                  <span>Translation Editor</span>
                </button>
              </div>
            </div>
          </div>

          {translateFeedback && (
            <div className="p-2.5 rounded-xl bg-sky-950/40 border border-sky-500/30 text-sky-300 text-xs flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Globe className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span>{translateFeedback}</span>
              </div>
              <button onClick={() => setTranslateFeedback(null)} className="text-sky-400 hover:text-white">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {readingFeedback && (
            <div className="p-2.5 rounded-xl bg-rose-950/40 border border-rose-500/30 text-rose-300 text-xs flex items-center justify-between">
              <span>{readingFeedback}</span>
              <button
                type="button"
                onClick={() => setReadingFeedback(null)}
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Cards List */}
          <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
            {box2LyricCards}
          </div>
        </div>
      </div>

      {/* 1. MAIN OVERVIEW WAVEFORM PLAYER CONTAINER */}
      <div
        ref={overviewPlayerSectionRef}
        id="overview-player-section"
        className="scroll-mt-20 sm:scroll-mt-24 bg-[#0a0a0d] border border-zinc-850 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl relative"
      >
        {/* PLAYER LINE TITLE & LINE INFO */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 border-b border-zinc-800/80">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="px-3 py-1 rounded-xl text-xs font-mono font-bold bg-zinc-900 text-rose-300 border border-zinc-800 flex items-center gap-2 shadow-sm shrink-0">
              <AudioLines className="w-4 h-4 text-rose-400" />
              <span>Player Line</span>
            </span>
            {activeLine && (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-rose-400 font-mono text-xs font-bold shrink-0">
                  Line #{activeLineIndex + 1} of {lyricLines.length}
                </span>
                <span className="text-zinc-600 text-xs hidden sm:inline">•</span>
                <span
                  className={`text-xs sm:text-sm font-extrabold text-white truncate ${
                    isYouTubeMode ? 'max-w-xs lg:max-w-sm' : 'max-w-xs sm:max-w-xl'
                  }`}
                >
                  "{activeLine.text}"
                </span>
              </div>
            )}
          </div>
          {isMarkerModified && (
            <span className="text-[11px] font-mono text-rose-300/90 bg-rose-950/40 border border-rose-500/30 px-2 py-0.5 rounded-lg flex items-center gap-1 shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-ping" />
              New Markers A/B ready to update
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-end justify-between gap-3 pb-3 border-b border-zinc-800">
          <div className="flex flex-wrap items-center lg:items-end gap-2.5">
            <button
              type="button"
              onClick={togglePlay}
              disabled={!hasMediaSource}
              className="px-5 py-2 bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs rounded-xl shadow-sm flex items-center gap-2 transition active:scale-95 disabled:opacity-40 shrink-0"
            >
              {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
              <span>
                {isPlaying
                  ? isYouTubeMode
                    ? 'Pause Video (Space)'
                    : 'Pause Audio (Space)'
                  : isYouTubeMode
                    ? 'Play Video (Space)'
                    : 'Play Audio (Space)'}
              </span>
            </button>

            <button
              type="button"
              onClick={handlePlaySelection}
              disabled={!hasMediaSource}
              className="px-4 py-2 bg-zinc-900 hover:bg-zinc-850 text-rose-300 hover:text-rose-200 font-bold text-xs rounded-xl border border-zinc-800 flex items-center gap-1.5 transition active:scale-95 disabled:opacity-40 shrink-0"
              title="Play vocal section between Marker A and Marker B"
            >
              <AudioLines className="w-3.5 h-3.5 text-rose-400" />
              <span>Play Line [A ➔ B]</span>
            </button>

            {/* APPLY / UPDATE MARKER [A ➔ B] BUTTON NEXT TO PLAY LINE */}
            {activeLine && (
              <button
                type="button"
                onClick={handleApplyOrUpdateMarkerToActiveLine}
                className={`px-3 py-2 text-xs font-bold rounded-xl border transition flex items-center gap-1.5 shadow-sm shrink-0 active:scale-95 ${
                  isMarkerModified
                    ? 'bg-rose-600 hover:bg-rose-500 text-white border-rose-400/50 ring-2 ring-rose-500/30'
                    : !isLineSynced
                    ? 'bg-rose-600 hover:bg-rose-500 text-white border-rose-500/40'
                    : 'bg-zinc-900 hover:bg-zinc-850 text-rose-300 hover:text-white border-zinc-800'
                }`}
                title={
                  isMarkerModified
                    ? `Marker A/B (${formatSeconds(markerA)} - ${formatSeconds(markerB)}) differs from line timing (${formatSeconds(activeLine.startTime!)} - ${formatSeconds(activeLine.endTime!)}). Click to update!`
                    : !isLineSynced
                    ? `Apply Marker range [A: ${formatSeconds(markerA)} ➔ B: ${formatSeconds(markerB)}] to this line`
                    : `Update line range with Markers [A: ${formatSeconds(markerA)} ➔ B: ${formatSeconds(markerB)}]`
                }
              >
                {isMarkerModified ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 text-white" />
                    <span>Update Markers [A ➔ B]</span>
                  </>
                ) : !isLineSynced ? (
                  <>
                    <Sparkles className="w-3.5 h-3.5 text-rose-200" />
                    <span>Apply Markers [A ➔ B]</span>
                  </>
                ) : (
                  <>
                    <Check className="w-3.5 h-3.5 text-rose-300" />
                    <span>Update Markers [A ➔ B]</span>
                  </>
                )}
              </button>
            )}

            {/* PREV & NEXT BUTTONS NEXT TO APPLY/UPDATE MARKERS */}
            {activeLine && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => handleNavigateLine(-1)}
                  disabled={activeLineIndex <= 0}
                  className="px-2.5 py-2 bg-zinc-900 hover:bg-zinc-850 disabled:opacity-30 disabled:cursor-not-allowed text-zinc-200 rounded-xl text-xs font-bold border border-zinc-800 transition flex items-center gap-1 active:scale-95"
                  title="Previous Line"
                >
                  <ChevronLeft className="w-3.5 h-3.5 text-rose-400" />
                  <span>Prev</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleNavigateLine(1)}
                  disabled={activeLineIndex >= lyricLines.length - 1}
                  className="px-2.5 py-2 bg-zinc-900 hover:bg-zinc-850 disabled:opacity-30 disabled:cursor-not-allowed text-zinc-200 rounded-xl text-xs font-bold border border-zinc-800 transition flex items-center gap-1 active:scale-95"
                  title="Next Line"
                >
                  <span>Next</span>
                  <ChevronRight className="w-3.5 h-3.5 text-rose-400" />
                </button>
              </div>
            )}

            {/* COMPACT YOUTUBE MINI VIDEO NEXT TO NEXT BUTTON, OVERLAPPING UPPER DIVIDER LINE */}
            {isYouTubeMode && (
              <div className="relative z-20 lg:-mt-16 shrink-0 w-44 sm:w-48 flex flex-col gap-1 bg-[#0a0a0d] p-1.5 rounded-xl border border-zinc-800/80 shadow-lg">
                <div className="flex items-center justify-between px-0.5">
                  <span className={`inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider font-mono ${spotifyTrackId ? 'text-emerald-400' : 'text-red-400'}`}>
                    {spotifyTrackId ? <Music className="w-2.5 h-2.5" /> : <Youtube className="w-2.5 h-2.5" />}
                    <span>{spotifyTrackId ? 'Spotify Track Sync' : 'YouTube Video Sync'}</span>
                  </span>
                  <span className="text-[9px] font-mono text-zinc-500 truncate max-w-[60px]">{spotifyTrackId ? 'Spotify' : youtubeVideoId}</span>
                </div>
                <YouTubeMiniPlayer
                  ref={ytPlayerRef}
                  videoId={youtubeVideoId}
                  onDurationChange={(dur) => {
                    if (dur > 0) setAudioDuration(dur);
                  }}
                  onTimeUpdate={(cur) => handleMediaTimeUpdate(cur)}
                  onPlayStateChange={(playing) => {
                    setIsPlaying(playing);
                    if (!playing) {
                      playRangeTargetRef.current = null;
                    }
                  }}
                  onEnded={() => {
                    playRangeTargetRef.current = null;
                    setIsPlaying(false);
                  }}
                  onError={(code) => {
                    playRangeTargetRef.current = null;
                    setIsPlaying(false);
                    onMediaLoadError?.({ kind: 'youtube', errorCode: code });
                  }}
                  className="w-full aspect-video"
                />
              </div>
            )}
          </div>

          {/* Right slot: Jump to Instrumental tab */}
          {onOpenInstrumentalTab && (
            <button
              type="button"
              onClick={onOpenInstrumentalTab}
              className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 transition active:scale-95 shrink-0 cursor-pointer ${
                instrumentalYoutubeVideoId || instrumentalAudioFileName
                  ? 'bg-emerald-950/60 hover:bg-emerald-900/60 text-emerald-300 border-emerald-500/40'
                  : 'bg-zinc-900 hover:bg-zinc-850 text-zinc-300 hover:text-white border-zinc-800'
              }`}
              title={
                instrumentalYoutubeVideoId || instrumentalAudioFileName
                  ? `Open Instrumental tab (${instrumentalAudioFileName || instrumentalYoutubeVideoId}, offset ${instrumentalOffsetSec >= 0 ? '+' : ''}${instrumentalOffsetSec.toFixed(2)}s)`
                  : 'Open Instrumental tab to configure Off Vocal track'
              }
            >
              <MicOff className={`w-3.5 h-3.5 ${(instrumentalYoutubeVideoId || instrumentalAudioFileName) ? 'text-emerald-400' : 'text-zinc-400'}`} />
              <span>
                {instrumentalYoutubeVideoId || instrumentalAudioFileName
                  ? `Instrumental (${instrumentalOffsetSec >= 0 ? '+' : ''}${instrumentalOffsetSec.toFixed(1)}s)`
                  : 'Instrumental'}
              </span>
            </button>
          )}
        </div>

        {/* FULL-WIDTH INTERACTIVE WAVEFORM CANVAS */}
        <div className="flex flex-col gap-3 items-stretch">
          {/* INTERACTIVE VISUAL WAVEFORM PLAYER WITH SELECTION A-B, FLOATING PLAYHEAD, & BUILT-IN ZOOM/PAN */}
          <div
            className={`flex-1 min-w-0 flex flex-col bg-[#07070a] rounded-xl border transition-all overflow-hidden select-none ${
              isDragOverWaveform
                ? 'border-rose-400/80 bg-rose-950/20'
                : 'border-zinc-850 hover:border-zinc-800'
            }`}
          >
            {/* Interactive Waveform Canvas */}
            <div
              ref={waveformContainerRef}
              onMouseDown={handleWaveformMouseDown}
              onDragOver={handleWaveformDragOver}
              onDragLeave={handleWaveformDragLeave}
              onDrop={handleWaveformDrop}
              className={`relative h-44 sm:h-52 w-full overflow-hidden select-none ${
                activeDraggingHandle === 'region'
                  ? 'cursor-grabbing'
                  : activeDraggingHandle === 'A' ||
                    activeDraggingHandle === 'B' ||
                    activeDraggingHandle === 'playhead'
                  ? 'cursor-ew-resize'
                  : 'cursor-crosshair'
              }`}
              title="Click anywhere to play from that spot, or drag between A & B to move both markers. Scroll mouse wheel to zoom!"
            >
              {/* Subtle Grid Lines & Zoom-Aware Time Markers */}
              <div className="absolute inset-0 pointer-events-none flex justify-between px-2">
                {[0, 0.25, 0.5, 0.75, 1].map((pct) => (
                  <div
                    key={pct}
                    className="h-full border-r border-zinc-800/40 flex flex-col justify-end pb-1 text-[10px] font-mono text-zinc-600"
                  >
                    {formatSeconds(effectiveViewStart + visibleDuration * pct)}
                  </div>
                ))}
              </div>

              {/* High-Resolution Visible Waveform Bars */}
              <div className="absolute inset-0 flex items-center justify-between px-1 pointer-events-none gap-[1px]">
                {visibleWaveformBars.map((bar, idx) => {
                  const isInsideSelection = bar.time >= markerA && bar.time <= markerB;
                  const isPastPlayhead = bar.time <= currentTime;

                  return (
                    <div
                      key={idx}
                      style={{ height: `${bar.heightPct}%` }}
                      className={`w-full rounded-full ${
                        isInsideSelection
                          ? 'bg-gradient-to-t from-rose-600/80 to-rose-400/80'
                          : isPastPlayhead
                          ? 'bg-rose-950/30'
                          : 'bg-zinc-800/80'
                      }`}
                    />
                  );
                })}
              </div>

              {/* THE SELECTION REGION HIGHLIGHT [A ➔ B] */}
              {selWidthPct > 0 && (
                <div
                  data-handle="region"
                  style={{
                    left: `${selLeftPct}%`,
                    width: `${selWidthPct}%`,
                  }}
                  className={`absolute top-0 bottom-0 z-10 pointer-events-auto transition-colors ${
                    activeDraggingHandle === 'region'
                      ? 'bg-rose-500/25 cursor-grabbing'
                      : 'bg-rose-500/15 hover:bg-rose-500/20 cursor-grab'
                  }`}
                  title="Click to play from clicked spot, or drag to shift both Markers A & B together"
                >
                  {isDragOverWaveform && (
                    <div className="absolute inset-0 flex items-center justify-center bg-rose-600/30 text-white font-extrabold text-xs tracking-wider animate-pulse uppercase pointer-events-none">
                      Drop here to assign lyrics!
                    </div>
                  )}
                  {selWidthPct >= 8 && (
                    <div
                      data-handle="region-pill"
                      className="pointer-events-auto absolute top-1 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded bg-zinc-950/75 hover:bg-rose-950/90 border border-rose-500/40 text-[9px] font-mono font-bold text-rose-300 cursor-grab active:cursor-grabbing opacity-70 hover:opacity-100 transition whitespace-nowrap shadow-sm"
                      title="Drag to shift both Markers A & B together"
                    >
                      A↔B
                    </div>
                  )}
                </div>
              )}

              {/* MARKER A HANDLE */}
              {showMarkerA && (
                <div
                  style={{ left: `clamp(12px, ${aRatio * 100}%, calc(100% - 12px))` }}
                  className="absolute top-0 bottom-0 w-0 -translate-x-1/2 pointer-events-none z-40 flex flex-col items-center select-none"
                >
                  <div
                    data-handle="A"
                    className="pointer-events-auto cursor-grab active:cursor-grabbing font-extrabold text-[11px] px-2 py-0.5 rounded shadow-lg border transition-all duration-150 select-none bg-rose-600 hover:bg-rose-500 text-white border-rose-300/80 ring-1 ring-black/40 -translate-y-0.5 hover:scale-110 active:scale-95 whitespace-nowrap"
                    title={`Marker A (Start): ${formatSeconds(markerA)}`}
                  >
                    A
                  </div>
                  <div
                    data-handle="A"
                    className={`w-2 flex-1 flex justify-center ${
                      isMarkersOverlapping ? 'pointer-events-none' : 'pointer-events-auto cursor-ew-resize'
                    }`}
                  >
                    <div className="w-[2px] h-full bg-rose-400/80 pointer-events-none" />
                  </div>
                </div>
              )}

              {/* MARKER B HANDLE */}
              {showMarkerB && (
                <div
                  style={{ left: `clamp(12px, ${bRatio * 100}%, calc(100% - 12px))` }}
                  className={`absolute top-0 bottom-0 w-0 -translate-x-1/2 pointer-events-none ${
                    isMarkersOverlapping ? 'z-30' : 'z-35'
                  } flex flex-col items-center select-none`}
                >
                  {isMarkersOverlapping && <div className="h-[22px] w-[2px] bg-rose-400/80 pointer-events-none" />}
                  <div
                    data-handle="B"
                    className={`pointer-events-auto cursor-grab active:cursor-grabbing font-extrabold text-[11px] px-2 py-0.5 rounded shadow-lg transition-all duration-150 select-none whitespace-nowrap ${
                      isMarkersOverlapping
                        ? 'bg-rose-700 hover:bg-rose-600 text-white border border-rose-300/90 ring-1 ring-black/50 hover:scale-110 active:scale-95'
                        : '-translate-y-0.5 bg-rose-600 hover:bg-rose-500 text-white border border-rose-400/50 hover:scale-110 active:scale-95'
                    }`}
                    title={`Marker B (End): ${formatSeconds(markerB)}`}
                  >
                    B
                  </div>
                  <div
                    data-handle="B"
                    className={`w-2 flex-1 flex justify-center ${
                      isMarkersOverlapping ? 'pointer-events-none' : 'pointer-events-auto cursor-ew-resize'
                    }`}
                  >
                    <div className="w-[2px] h-full bg-rose-400/80 pointer-events-none" />
                  </div>
                </div>
              )}

              {/* Off-screen Marker Jump Indicators when zoomed in */}
              {clampedZoom > 1.01 && !showMarkerA && (
                <button
                  type="button"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    scrollWaveformToTime(markerA);
                  }}
                  className={`absolute top-2 ${aRatioRaw < 0 ? 'left-2' : 'right-2'} z-40 px-2 py-0.5 rounded-md bg-rose-950/90 hover:bg-rose-800 text-rose-200 border border-rose-500/50 text-[10px] font-mono font-bold shadow-lg transition`}
                  title={`Jump view to Marker A (${formatSeconds(markerA)})`}
                >
                  {aRatioRaw < 0 ? '◀ A' : 'A ▶'}
                </button>
              )}
              {clampedZoom > 1.01 && !showMarkerB && (
                <button
                  type="button"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    scrollWaveformToTime(markerB);
                  }}
                  className={`absolute ${!showMarkerA && ((aRatioRaw < 0 && bRatioRaw < 0) || (aRatioRaw > 1 && bRatioRaw > 1)) ? 'top-8' : 'top-2'} ${bRatioRaw < 0 ? 'left-2' : 'right-2'} z-40 px-2 py-0.5 rounded-md bg-rose-950/90 hover:bg-rose-800 text-rose-200 border border-rose-500/50 text-[10px] font-mono font-bold shadow-lg transition`}
                  title={`Jump view to Marker B (${formatSeconds(markerB)})`}
                >
                  {bRatioRaw < 0 ? '◀ B' : 'B ▶'}
                </button>
              )}

              {/* PLAYHEAD SCRUBBER WITH TIME BADGE IN THE CENTER OF THE LINE */}
              {showPlayhead && (
                <div
                  style={{ left: `${Math.max(0, Math.min(1, playheadRatioRaw)) * 100}%` }}
                  className="absolute top-0 bottom-0 w-0 z-30 pointer-events-none flex items-center justify-center"
                >
                  <div
                    data-handle="playhead"
                    className="absolute top-0 bottom-0 w-2.5 -translate-x-1/2 pointer-events-auto cursor-ew-resize flex justify-center"
                    title="Click to play/pause from here, or drag to scrub"
                  >
                    <div className="w-[2px] h-full bg-white pointer-events-none" />
                  </div>
                  <div
                    data-handle="playhead"
                    className="relative z-10 pointer-events-auto cursor-pointer hover:ring-2 hover:ring-pink-400/70 transition bg-white text-black font-black font-mono text-[11px] px-2 py-0.5 rounded shadow-md border border-zinc-300 whitespace-nowrap select-none"
                    title="Click to play/pause from here, or drag to scrub"
                  >
                    {formatSeconds(currentTime)}
                  </div>
                </div>
              )}
            </div>

            {/* BUILT-IN VISUAL PLAYER ZOOM (- / +) & HORIZONTAL PAN STRIP */}
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 bg-zinc-950/95 border-t border-zinc-850/90 text-[11px] font-mono"
            >
              {/* Left: View range readout + Interactive Mini Pan Bar when zoomed */}
              <div className="flex items-center gap-2 flex-1 min-w-[140px]">
                <span className="text-[10px] text-zinc-400 whitespace-nowrap shrink-0">
                  {clampedZoom <= 1.01
                    ? 'Scroll mouse to zoom'
                    : `${formatSeconds(effectiveViewStart)} – ${formatSeconds(effectiveViewEnd)}`}
                </span>

                {clampedZoom > 1.01 && (
                  <div
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      const track = e.currentTarget;
                      const updatePanFromClientX = (cx: number) => {
                        const rect = track.getBoundingClientRect();
                        if (rect.width <= 0) return;
                        const r = Math.max(0, Math.min(1, (cx - rect.left) / rect.width));
                        const centerSec = r * safeDuration;
                        const nextStart = Math.max(
                          0,
                          Math.min(centerSec - visibleDuration / 2, Math.max(0, safeDuration - visibleDuration))
                        );
                        setViewStartTime(Number(nextStart.toFixed(3)));
                      };
                      updatePanFromClientX(e.clientX);
                      const onMove = (ev: MouseEvent) => updatePanFromClientX(ev.clientX);
                      const onUp = () => {
                        window.removeEventListener('mousemove', onMove);
                        window.removeEventListener('mouseup', onUp);
                      };
                      window.addEventListener('mousemove', onMove);
                      window.addEventListener('mouseup', onUp);
                    }}
                    className="relative flex-1 h-2.5 bg-zinc-900 rounded-full border border-zinc-800 cursor-pointer overflow-hidden min-w-[64px]"
                    title="Click or drag to pan horizontally across the full waveform"
                  >
                    {/* A-B indicator on full overview */}
                    <div
                      style={{
                        left: `${Math.max(0, Math.min(100, (markerA / safeDuration) * 100))}%`,
                        width: `${Math.max(1, ((markerB - markerA) / safeDuration) * 100)}%`,
                      }}
                      className="absolute top-0 bottom-0 bg-rose-500/35 pointer-events-none"
                    />
                    {/* Visible Viewport Thumb */}
                    <div
                      style={{
                        left: `${(effectiveViewStart / safeDuration) * 100}%`,
                        width: `${Math.max(4, (visibleDuration / safeDuration) * 100)}%`,
                      }}
                      className="absolute top-0 bottom-0 bg-rose-500/80 border border-rose-300/80 rounded-full pointer-events-none"
                    />
                    {/* Playhead Tick */}
                    <div
                      style={{ left: `${Math.max(0, Math.min(100, (currentTime / safeDuration) * 100))}%` }}
                      className="absolute top-0 bottom-0 w-[2px] bg-white pointer-events-none"
                    />
                  </div>
                )}
              </div>

              {/* Right: - [Zoom] + & Focus [A-B] */}
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={handleZoomFocusSelection}
                  className="px-2 py-0.5 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-rose-300 rounded border border-zinc-800 text-[10px] font-bold transition active:scale-95"
                  title="Zoom tightly onto Marker [A ➔ B]"
                >
                  Fit A-B
                </button>

                <div className="flex items-center bg-zinc-900 rounded-lg border border-zinc-800 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => handleZoomStep('out')}
                    disabled={clampedZoom <= 1.01}
                    className="px-2 py-0.5 hover:bg-zinc-800 disabled:opacity-35 disabled:cursor-not-allowed text-zinc-200 flex items-center gap-1 transition active:scale-95 border-r border-zinc-800"
                    title="Zoom Out (-)"
                  >
                    <ZoomOut className="w-3 h-3 text-rose-400" />
                    <span className="font-bold">-</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => applyWaveformZoom(1.0)}
                    disabled={clampedZoom <= 1.01}
                    className={`px-2 py-0.5 text-[10px] font-bold transition min-w-[42px] text-center ${
                      clampedZoom > 1.01
                        ? 'text-rose-300 hover:bg-zinc-800 cursor-pointer'
                        : 'text-zinc-400 cursor-default'
                    }`}
                    title={clampedZoom > 1.01 ? 'Click to reset zoom to 1.0x' : 'Zoom level: 1.0x'}
                  >
                    {clampedZoom.toFixed(1)}x
                  </button>

                  <button
                    type="button"
                    onClick={() => handleZoomStep('in')}
                    disabled={clampedZoom >= 80}
                    className="px-2 py-0.5 hover:bg-zinc-800 disabled:opacity-35 disabled:cursor-not-allowed text-zinc-200 flex items-center gap-1 transition active:scale-95 border-l border-zinc-800"
                    title="Zoom In (+)"
                  >
                    <span className="font-bold">+</span>
                    <ZoomIn className="w-3 h-3 text-rose-400" />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* TIME SCRUBBER SLIDER BAR */}
        <div className="flex items-center gap-3 pt-2">
          <span className="font-mono text-xs text-rose-400 font-bold min-w-[55px]">
            {formatSeconds(currentTime)}
          </span>
          <input
            type="range"
            min={0}
            max={audioDuration > 0 ? audioDuration : 100}
            step={0.02}
            value={currentTime}
            onChange={(e) => handleSeek(parseFloat(e.target.value))}
            className="flex-1 accent-rose-500 bg-zinc-900 h-2 rounded-lg cursor-pointer transition hover:bg-zinc-800"
            title="Scrub audio timeline"
          />
          <span className="font-mono text-xs text-zinc-500 min-w-[55px] text-right">
            {formatSeconds(audioDuration)}
          </span>
        </div>

        {/* TIMER INFO AB & NUDGE AB (BELOW SLIDER PLAYER) */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-850/80">
          <div className="flex flex-wrap items-center gap-2.5 text-xs font-mono">
            {/* Region A & B Timestamps Display */}
            <div className="bg-zinc-950 px-3 py-1.5 rounded-xl border border-zinc-800 flex items-center gap-2 text-zinc-300 shadow-inner">
              <span className="bg-rose-600 text-white font-extrabold px-1.5 py-0.5 rounded text-[10px]">A</span>
              <InlineEditableTime
                value={markerA}
                onCommit={handleSetMarkerA}
                className="text-rose-300 text-xs px-1 py-0"
                title="Click to edit Marker A Start Time (MM:SS.xx or seconds)"
              />
              <span className="text-zinc-600">➔</span>
              <span className="bg-rose-600 text-white font-extrabold px-1.5 py-0.5 rounded text-[10px]">B</span>
              <InlineEditableTime
                value={markerB}
                onCommit={handleSetMarkerB}
                className="text-rose-300 text-xs px-1 py-0"
                title="Click to edit Marker B End Time (MM:SS.xx or seconds)"
              />
              <span className="text-zinc-500 text-[11px]">({formatSeconds(markerB - markerA)})</span>
            </div>

            {/* Quick Nudge Buttons */}
            <div className="flex items-center gap-1 bg-zinc-950 p-1 rounded-xl border border-zinc-800 text-[11px] shadow-inner">
              <span className="text-zinc-500 px-1 font-semibold">A:</span>
              <button
                type="button"
                onClick={() => nudgeA(-0.05)}
                className="px-2 py-0.5 bg-zinc-900 hover:bg-zinc-850 text-zinc-300 rounded font-mono transition active:scale-95 border border-zinc-800/60"
                title="Nudge Marker A -50ms"
              >
                -
              </button>
              <button
                type="button"
                onClick={() => nudgeA(0.05)}
                className="px-2 py-0.5 bg-zinc-900 hover:bg-zinc-850 text-zinc-300 rounded font-mono transition active:scale-95 border border-zinc-800/60"
                title="Nudge Marker A +50ms"
              >
                +
              </button>
              <span className="text-zinc-500 px-1 ml-1.5 font-semibold">B:</span>
              <button
                type="button"
                onClick={() => nudgeB(-0.05)}
                className="px-2 py-0.5 bg-zinc-900 hover:bg-zinc-850 text-zinc-300 rounded font-mono transition active:scale-95 border border-zinc-800/60"
                title="Nudge Marker B -50ms"
              >
                -
              </button>
              <button
                type="button"
                onClick={() => nudgeB(0.05)}
                className="px-2 py-0.5 bg-zinc-900 hover:bg-zinc-850 text-zinc-300 rounded font-mono transition active:scale-95 border border-zinc-800/60"
                title="Nudge Marker B +50ms"
              >
                +
              </button>
            </div>

            {isMarkersOverlapping &&
              (markerA <= 1.0 || aRatio < 0.08 ? (
                <button
                  type="button"
                  onClick={() => nudgeB(1.0)}
                  className="px-2.5 py-1 bg-rose-950/80 hover:bg-rose-900 text-rose-200 rounded-xl font-mono text-[11px] font-bold border border-rose-500/40 transition active:scale-95 flex items-center gap-1.5 shadow-sm"
                  title="Shift Marker B forward by 1 second to separate from Marker A"
                >
                  <span>Split B (+1s)</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => nudgeA(-1.0)}
                  className="px-2.5 py-1 bg-rose-950/80 hover:bg-rose-900 text-rose-200 rounded-xl font-mono text-[11px] font-bold border border-rose-500/40 transition active:scale-95 flex items-center gap-1.5 shadow-sm"
                  title="Shift Marker A backward by 1 second to separate from Marker B"
                >
                  <span>Split A (-1s)</span>
                </button>
              ))}
          </div>

          <div className="text-[11px] text-zinc-500 font-mono hidden sm:flex items-center gap-1.5">
            <span>Drag waveform handles or use nudge buttons to adjust [A ➔ B]</span>
          </div>
        </div>
      </div>

      {/* 2. DEDICATED TRIMMED WORD-LEVEL DETAIL PLAYER (When line is clicked) */}
      <div
        ref={detailPlayerSectionRef}
        id="zoomed-word-level-waveform"
        className="scroll-mt-20 sm:scroll-mt-24 bg-[#0a0a0d] border border-zinc-850 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl relative overflow-hidden transition-all"
      >
        {activeLine ? (
          <>
            {/* Header with Navigation and Info */}
            <div className="flex flex-col gap-2.5 border-b border-zinc-850 pb-3 relative z-10">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                {/* Badge, Baris #x dari x, Tombol Terapkan/Update Marker, and Prev/Next buttons all adjacent */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-0.5 text-[10px] font-mono font-bold rounded-full bg-zinc-900 text-rose-300 border border-zinc-800 uppercase tracking-widest flex items-center gap-1 shadow-sm shrink-0">
                    <Maximize2 className="w-3 h-3 text-rose-400" />
                    <span>Zoomed Word-Level Waveform</span>
                  </span>
                  <span className="text-zinc-600 text-xs hidden sm:inline">•</span>

                  {/* Text: Line #x of x */}
                  <span className="text-rose-400 font-mono text-xs font-bold shrink-0">
                    Line #{activeLineIndex + 1} of {lyricLines.length}
                  </span>

                  {/* UPDATE MARKER [A ➔ B] BUTTON */}
                  <button
                    type="button"
                    onClick={handleApplyOrUpdateMarkerToActiveLine}
                    className={`px-3 py-1 text-xs font-bold rounded-xl border transition flex items-center gap-1.5 shadow-sm shrink-0 active:scale-95 ${
                      isMarkerModified
                        ? 'bg-rose-600 hover:bg-rose-500 text-white border-rose-400/50 ring-2 ring-rose-500/30'
                        : !isLineSynced
                        ? 'bg-rose-600 hover:bg-rose-500 text-white border-rose-500/40'
                        : 'bg-zinc-900 hover:bg-zinc-850 text-rose-300 hover:text-white border-zinc-800'
                    }`}
                    title={
                      isMarkerModified
                        ? `Marker A/B (${formatSeconds(markerA)} - ${formatSeconds(markerB)}) differs from line timing (${formatSeconds(activeLine.startTime!)} - ${formatSeconds(activeLine.endTime!)}). Click to update!`
                        : !isLineSynced
                        ? `Apply Marker range [A: ${formatSeconds(markerA)} ➔ B: ${formatSeconds(markerB)}] to this line`
                        : `Update line range with Markers [A: ${formatSeconds(markerA)} ➔ B: ${formatSeconds(markerB)}]`
                    }
                  >
                    {isMarkerModified ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 text-white" />
                        <span>Update Markers [A ➔ B]</span>
                      </>
                    ) : !isLineSynced ? (
                      <>
                        <Sparkles className="w-3.5 h-3.5 text-rose-200" />
                        <span>Apply Markers [A ➔ B]</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-3.5 h-3.5 text-rose-300" />
                        <span>Update Markers [A ➔ B]</span>
                      </>
                    )}
                  </button>

                  {/* PREV & NEXT BUTTONS */}
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleNavigateLine(-1)}
                      disabled={activeLineIndex <= 0}
                      className="px-2.5 py-1 bg-zinc-900 hover:bg-zinc-850 disabled:opacity-30 disabled:cursor-not-allowed text-zinc-200 rounded-xl text-xs font-bold border border-zinc-800 transition flex items-center gap-1 active:scale-95"
                      title="Previous Line"
                    >
                      <ChevronLeft className="w-3.5 h-3.5 text-rose-400" />
                      <span>Prev</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleNavigateLine(1)}
                      disabled={activeLineIndex >= lyricLines.length - 1}
                      className="px-2.5 py-1 bg-zinc-900 hover:bg-zinc-850 disabled:opacity-30 disabled:cursor-not-allowed text-zinc-200 rounded-xl text-xs font-bold border border-zinc-800 transition flex items-center gap-1 active:scale-95"
                      title="Next Line"
                    >
                      <span>Next</span>
                      <ChevronRight className="w-3.5 h-3.5 text-rose-400" />
                    </button>
                  </div>
                </div>

                {/* Status indicator on the right if modified */}
                {isMarkerModified && (
                  <span className="text-[11px] font-mono text-rose-300/90 bg-rose-950/40 border border-rose-500/30 px-2 py-0.5 rounded-lg flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-ping" />
                    New Markers A/B ready to update
                  </span>
                )}
              </div>

              {/* Line text & time details */}
              <div className="space-y-0.5 pt-0.5">
                <h3 className="text-lg sm:text-xl font-black text-white tracking-tight flex items-center gap-2">
                  <span>"{activeLine.text}"</span>
                </h3>
                <p className="text-xs text-zinc-400 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 flex-wrap">
                    <span>Range:</span>
                    {activeLine.startTime !== null ? (
                      <InlineEditableTime
                        value={activeLine.startTime}
                        onCommit={(newSec) => handleSetLineStartEnd(activeLine.id, 'start', newSec)}
                        className="text-rose-300 font-mono text-xs px-1 py-0"
                        title="Click to edit line Start Time (MM:SS.xx or seconds)"
                      />
                    ) : (
                      <strong className="text-rose-300 font-mono">Not synced yet</strong>
                    )}
                    <span>➔</span>
                    {activeLine.endTime !== null ? (
                      <InlineEditableTime
                        value={activeLine.endTime}
                        onCommit={(newSec) => handleSetLineStartEnd(activeLine.id, 'end', newSec)}
                        className="text-rose-300 font-mono text-xs px-1 py-0"
                        title="Click to edit line End Time (MM:SS.xx or seconds)"
                      />
                    ) : (
                      <strong className="text-rose-300 font-mono">Not synced yet</strong>
                    )}
                  </span>
                  {activeLine.startTime !== null && activeLine.endTime !== null && (
                    <span className="text-zinc-400 font-mono">
                      (Total Time: <strong className="text-rose-300 font-bold">{formatSeconds(activeLine.endTime - activeLine.startTime)}</strong> •{' '}
                      {activeLine.words?.length || 0} Words)
                    </span>
                  )}
                </p>
              </div>
            </div>

            {/* Check if line has timestamps */}
            {activeLine.startTime === null || activeLine.endTime === null ? (
              <div className="p-8 text-center bg-black/40 rounded-2xl border border-dashed border-zinc-800 space-y-3">
                <Music className="w-10 h-10 text-rose-400 mx-auto opacity-70 animate-bounce" />
                <h4 className="text-sm font-bold text-white">
                  This line does not have an audio timestamp range yet
                </h4>
                <p className="text-xs text-zinc-400 max-w-md mx-auto">
                  Apply current Marker range [A: {formatSeconds(markerA)} ➔ B: {formatSeconds(markerB)}] to Line #{activeLineIndex + 1} to open the trimmed word-level waveform player.
                </p>
                <button
                  type="button"
                  onClick={handleApplyOrUpdateMarkerToActiveLine}
                  className="px-5 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs rounded-xl shadow-sm border border-rose-500/30 transition active:scale-95 inline-flex items-center gap-2"
                >
                  <Sparkles className="w-4 h-4" />
                  <span>Apply Markers [A ➔ B] & Open Word Detail</span>
                </button>
              </div>
            ) : (
              <>
                {/* Trimmed Controls Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-zinc-950 p-3 pt-4 rounded-2xl border border-zinc-850">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleTogglePlayTrimmedLine}
                      className={`px-4 py-2 font-bold text-xs rounded-xl shadow-sm flex items-center gap-1.5 transition active:scale-95 ${
                        isPlaying && !isTapSyncActive
                          ? 'bg-amber-600 hover:bg-amber-500 text-white shadow-amber-600/30'
                          : 'bg-rose-600 hover:bg-rose-500 text-white shadow-rose-600/30'
                      }`}
                      title={isPlaying ? 'Pause line playback' : 'Play this line from start to end'}
                    >
                      {isPlaying && !isTapSyncActive ? (
                        <>
                          <Pause className="w-3.5 h-3.5 fill-current" />
                          <span>Pause Line</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 fill-current" />
                          <span>Play Line</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const nextLoop = !trimmedIsLooping;
                        setTrimmedIsLooping(nextLoop);
                        if (nextLoop) handlePlayTrimmedLine(true);
                        else if (isPlaying) togglePlay();
                      }}
                      className={`px-3 py-2 rounded-xl text-xs font-bold border transition flex items-center gap-1.5 ${
                        trimmedIsLooping
                          ? 'bg-rose-950/40 text-rose-300 border-rose-500/50 shadow-sm'
                          : 'bg-zinc-900 text-zinc-300 border-zinc-800 hover:bg-zinc-850 hover:text-white'
                      }`}
                      title="Loop this line continuously to fine-tune word timings"
                    >
                      <Repeat className="w-3.5 h-3.5" />
                      <span>Loop Line {trimmedIsLooping ? '(On)' : ''}</span>
                    </button>

                    {/* SPEED CONTROLS NEXT TO LOOP LINE */}
                    <div className="flex items-center gap-1.5 bg-zinc-900 px-2.5 py-1 rounded-xl border border-zinc-800">
                      <span className="text-[11px] font-bold text-zinc-400 flex items-center gap-1">
                        <Gauge className="w-3.5 h-3.5 text-rose-400" />
                        <span>Speed:</span>
                      </span>
                      {[0.5, 0.75, 1.0].map((rate) => (
                        <button
                          key={rate}
                          type="button"
                          onClick={() => mediaSetRate(rate)}
                          className={`px-2 py-0.5 text-xs font-mono font-bold rounded-lg border transition ${
                            playbackSpeed === rate
                              ? 'bg-rose-600/90 text-white border-rose-500/50 shadow-sm'
                              : 'bg-zinc-950 text-zinc-400 border-zinc-800 hover:text-zinc-200'
                          }`}
                        >
                          {rate}x
                        </button>
                      ))}
                    </div>

                    {/* TAP TO SYNC FEATURE BUTTON WITH HOVER ANIMATED FLOATING BADGE "ADDITIONAL FEATURE" */}
                    <div className="group relative inline-flex items-center">
                      <div className="absolute -top-4 left-1/2 -translate-x-1/2 pointer-events-none z-20 whitespace-nowrap opacity-0 scale-90 translate-y-1.5 group-hover:opacity-100 group-hover:scale-100 group-hover:-translate-y-0.5 transition-all duration-300 ease-out">
                        <div className="flex flex-col items-center">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-gradient-to-r from-rose-600 via-pink-600 to-rose-500 text-white shadow-lg shadow-rose-950/80 border border-rose-400/60 text-[9px] font-black uppercase tracking-wider">
                            <Sparkles className="w-2.5 h-2.5 text-amber-300 animate-pulse shrink-0" />
                            <span className="inline-flex items-center tracking-wider">
                              {'additional feature'.split('').map((char, idx) => (
                                <span
                                  key={idx}
                                  className="inline-block animate-bounce"
                                  style={{
                                    animationDelay: `${idx * 45}ms`,
                                    animationDuration: '1.1s',
                                    animationIterationCount: 'infinite',
                                  }}
                                >
                                  {char === ' ' ? '\u00A0' : char}
                                </span>
                              ))}
                            </span>
                          </span>
                          <div className="w-0 h-0 border-x-[3.5px] border-x-transparent border-t-[3.5px] border-t-rose-500 -mt-[0.5px]" />
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleStartTapSync}
                        className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition flex items-center gap-1.5 shadow-sm active:scale-95 ${
                          isTapSyncActive
                            ? 'bg-rose-600 text-white border-rose-400/80 ring-2 ring-rose-500/40 animate-pulse'
                            : 'bg-zinc-900 hover:bg-zinc-850 text-rose-300 hover:text-white border-zinc-800'
                        }`}
                        title="Tap to syncronize words timings"
                      >
                        <Zap className="w-3.5 h-3.5 text-rose-400" />
                        <span>{isTapSyncActive ? 'Tapping Active...' : 'Tap to Sync'}</span>
                      </button>
                    </div>
                  </div>

                  {isTapSyncActive && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleRestartTapSync}
                        className="px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-850 text-zinc-300 hover:text-white rounded-xl text-xs font-bold border border-zinc-800 transition flex items-center gap-1 active:scale-95"
                        title="Restart tapping from beginning of this line"
                      >
                        <RotateCcw className="w-3 h-3 text-rose-400" />
                        <span>Restart Tap</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleStopTapSync}
                        className="px-2.5 py-1.5 bg-zinc-900 hover:bg-zinc-850 text-zinc-400 hover:text-rose-300 rounded-xl text-xs font-bold border border-zinc-800 transition flex items-center gap-1 active:scale-95"
                      >
                        <X className="w-3 h-3" />
                        <span>Cancel</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* TAP TO SYNC INTERACTIVE PANEL */}
                {isTapSyncActive && activeLine && (
                  <div className="bg-gradient-to-b from-rose-950/40 via-black/85 to-black/95 p-4 rounded-2xl border-2 border-rose-500/60 shadow-xl space-y-3.5 animate-fadeIn">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-500/30 pb-2.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-400 animate-ping" />
                        <span className="text-xs font-bold uppercase tracking-wider text-rose-300">
                          Tap To Sync — Line #{activeLineIndex + 1}
                        </span>
                        <span className="text-zinc-500 text-xs">•</span>
                        <span className="text-xs font-mono text-zinc-400 inline-flex items-center gap-1 flex-wrap">
                          <span>Range:</span>
                          <InlineEditableTime
                            value={activeLine.startTime!}
                            onCommit={(newSec) => handleSetLineStartEnd(activeLine.id, 'start', newSec)}
                            className="text-rose-300 text-xs px-1 py-0"
                            title="Click to edit line Start Time (MM:SS.xx or seconds)"
                          />
                          <span>➔</span>
                          <InlineEditableTime
                            value={activeLine.endTime!}
                            onCommit={(newSec) => handleSetLineStartEnd(activeLine.id, 'end', newSec)}
                            className="text-rose-300 text-xs px-1 py-0"
                            title="Click to edit line End Time (MM:SS.xx or seconds)"
                          />
                          <span>(Auto-pauses at end)</span>
                        </span>
                      </div>
                      <div className="text-xs font-mono text-rose-300 font-bold">
                        Word <strong className="text-white text-sm">{Math.min(tapWordIndex + 1, (activeLine.words?.length || 0))}</strong> of {activeLine.words?.length || 0}
                      </div>
                    </div>

                    {/* Word Chips Display */}
                    <div className="flex flex-wrap gap-2 items-center min-h-[44px]">
                      {(activeLine.words || []).map((w, idx) => {
                        const isDone = idx < tapWordIndex;
                        const isCurrent = idx === tapWordIndex;
                        return (
                          <div
                            key={w.id || idx}
                            className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition-all duration-150 flex items-center gap-1.5 ${
                              isDone
                                ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-300'
                                : isCurrent
                                ? 'bg-rose-600 text-white border-rose-400 shadow-md shadow-rose-600/40 scale-105 ring-2 ring-rose-400/50'
                                : 'bg-zinc-900/80 border-zinc-800 text-zinc-500'
                            }`}
                          >
                            <span>{w.text}</span>
                            {isDone && <Check className="w-3 h-3 text-emerald-400" />}
                          </div>
                        );
                      })}
                    </div>

                    {/* Giant Tap Action Button */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <button
                        type="button"
                        onClick={handleTapNextWord}
                        className="flex-1 py-3.5 px-6 rounded-2xl bg-gradient-to-r from-rose-600 via-pink-600 to-rose-500 hover:from-rose-500 hover:to-pink-500 text-white font-black text-sm shadow-lg shadow-rose-600/30 flex items-center justify-center gap-3 transform active:scale-98 transition cursor-pointer select-none"
                      >
                        <Zap className="w-5 h-5 fill-current animate-bounce" />
                        <span>
                          {tapWordIndex < (activeLine.words?.length || 0)
                            ? `TAP WORD: "${activeLine.words?.[tapWordIndex]?.text}" (Space / Click)`
                            : `FINISH & SAVE LINE TIMINGS`}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={handleRestartTapSync}
                        className="px-4 py-3.5 bg-zinc-900 hover:bg-zinc-850 text-zinc-300 hover:text-white rounded-2xl text-xs font-bold border border-zinc-800 transition flex items-center gap-1.5 active:scale-95"
                        title="Restart from beginning of this line"
                      >
                        <RotateCcw className="w-3.5 h-3.5 text-rose-400" />
                        <span>Restart</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* ZOOMED & TRIMMED WAVEFORM CANVAS FOR WORDS */}
                <div
                  ref={trimmedWaveformRef}
                  onMouseDown={(e) => {
                    waveformMouseDownPosRef.current = { x: e.clientX, y: e.clientY };
                  }}
                  onClick={handleTrimmedWaveformClick}
                  className="relative h-44 sm:h-48 w-full bg-[#060609] rounded-2xl border border-zinc-850 overflow-hidden select-none cursor-pointer group shadow-inner"
                  title="Click to seek within this line. Drag vertical dividers between words to adjust timings!"
                >
                  {/* Background high-resolution zoomed waveform bars */}
                  <div className="absolute inset-0 flex items-center justify-between px-1 pointer-events-none gap-[1px] opacity-25">
                    {trimmedPeaksBarsContent}
                  </div>

                  {/* WORD SLICES OVERLAY */}
                  {effectiveActiveWords && effectiveActiveWords.length > 0 && (
                    <div className="absolute inset-0 flex">
                      {effectiveActiveWords.map((w, wIdx) => {
                        const lineDuration = activeLine.endTime! - activeLine.startTime!;
                        const wordLeftPct =
                          ((w.startTime - activeLine.startTime!) / (lineDuration || 1)) * 100;
                        const wordWidthPct =
                          ((w.endTime - w.startTime) / (lineDuration || 1)) * 100;
                        const isLastWord = wIdx === effectiveActiveWords.length - 1;
                        const isTimeMatch =
                          currentTime >= w.startTime &&
                          (isLastWord ? currentTime <= w.endTime : currentTime < w.endTime);
                        const isCurrentWordActive = selectedWordId ? selectedWordId === w.id : isTimeMatch;
                        const isAuditioning = activeWordIdAuditioning === w.id;
                        const wordColor = w.color && w.color !== 'default' ? w.color : DEFAULT_WORD_COLOR;

                        return (
                          <div
                            key={w.id}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (Date.now() < suppressWaveformClickUntilRef.current) return;
                              if (waveformMouseDownPosRef.current) {
                                const movedDist = Math.hypot(
                                  e.clientX - waveformMouseDownPosRef.current.x,
                                  e.clientY - waveformMouseDownPosRef.current.y
                                );
                                waveformMouseDownPosRef.current = null;
                                if (movedDist > 4) return;
                              }
                              handleSelectWordFromPlayer(w);
                            }}
                            style={{
                              left: `${wordLeftPct}%`,
                              width: `${wordWidthPct}%`,
                            }}
                            className={`absolute top-0 bottom-0 border-r border-zinc-800/80 flex flex-col justify-between p-2 pointer-events-auto cursor-pointer transition-colors group/slice ${
                              isAuditioning || isCurrentWordActive
                                ? 'bg-rose-500/20 border-r-2 border-rose-400 shadow-inner'
                                : 'bg-transparent hover:bg-rose-500/10 hover:border-r hover:border-rose-400/40'
                            }`}
                            title={`Click word "${w.text}" (${formatSeconds(w.startTime)} ➔ ${formatSeconds(w.endTime)}) to jump to its detail card below`}
                          >
                            {/* Word Index Pill & Small Box Total Time directly next to #x */}
                            <div className="flex items-center justify-start gap-1.5">
                              <span
                                className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-zinc-900/90 border border-zinc-800 shrink-0"
                                style={{ color: wordColor }}
                              >
                                #{wIdx + 1}
                              </span>
                              <span
                                className="font-mono text-[9px] font-bold px-1.5 py-0.5 rounded bg-zinc-900/95 text-white border border-zinc-800 shadow-sm shrink-0"
                                title={`Word duration "${w.text}": ${formatSeconds(w.endTime - w.startTime)}`}
                              >
                                {formatSeconds(w.endTime - w.startTime)}
                              </span>
                            </div>

                            {/* Centered Word Text */}
                            <div className="text-center truncate px-1">
                              <span
                                className={`font-black text-sm sm:text-base tracking-wide transition-colors ${
                                  isCurrentWordActive || isAuditioning
                                    ? 'text-white'
                                    : 'text-zinc-200'
                                }`}
                                style={
                                  isCurrentWordActive || isAuditioning
                                    ? { color: wordColor, textShadow: `0 0 12px ${wordColor}88` }
                                    : undefined
                                }
                              >
                                {w.text}
                              </span>
                            </div>

                            {/* Bottom timestamp */}
                            <div className="text-center font-mono text-[9px] text-zinc-500">
                              {formatSeconds(w.startTime)}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* DRAGGABLE WORD DIVIDER HANDLES BETWEEN WORDS */}
                  {effectiveActiveWords &&
                    effectiveActiveWords.slice(0, -1).map((w, divIdx) => {
                      const lineDuration = activeLine.endTime! - activeLine.startTime!;
                      const dividerTime = w.endTime; // boundary between word[divIdx] and word[divIdx+1]
                      const dividerLeftPct =
                        ((dividerTime - activeLine.startTime!) / (lineDuration || 1)) * 100;
                      const isBeingDragged =
                        activeDraggingHandle === 'word-divider' && draggingWordDividerIndex === divIdx;

                      return (
                        <div
                          key={`divider-${divIdx}`}
                          data-is-divider-handle="true"
                          onClick={(e) => e.stopPropagation()}
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            suppressWaveformClickUntilRef.current = Date.now() + 250;
                            trimmedWaveformRectRef.current =
                              trimmedWaveformRef.current?.getBoundingClientRect() || null;
                            const nextWord = effectiveActiveWords[divIdx + 1];
                            draggingDividerBoundsRef.current = nextWord
                              ? { minTime: w.startTime + 0.04, maxTime: nextWord.endTime - 0.04 }
                              : null;
                            const initialPreview = { divIdx, time: w.endTime };
                            draggingWordDividerPreviewRef.current = initialPreview;
                            setDraggingWordDividerPreview(initialPreview);
                            setActiveDraggingHandle('word-divider');
                            setDraggingWordDividerIndex(divIdx);
                          }}
                          style={{ left: `${dividerLeftPct}%` }}
                          className={`absolute top-0 bottom-0 w-6 -ml-3 cursor-ew-resize flex flex-col items-center justify-between group/handle pointer-events-auto ${
                            isBeingDragged ? 'z-50' : 'z-30'
                          }`}
                          title={`Drag boundary between "${w.text}" and "${effectiveActiveWords[divIdx + 1]?.text}" (${formatSeconds(dividerTime)})`}
                        >
                          {/* Top Red Dot Handle */}
                          <div
                            className={`w-6 h-6 shrink-0 rounded-full flex items-center justify-center text-[11px] font-black shadow-md transition-transform ${
                              isBeingDragged
                                ? 'bg-white text-black scale-110 ring-2 ring-rose-500'
                                : 'bg-rose-600/95 text-white ring-1 ring-rose-300/40 group-hover/handle:scale-110 group-hover/handle:bg-rose-500'
                            }`}
                          >
                            ❖
                          </div>

                          {/* Boundary Timestamp Tooltip on Hover/Drag */}
                          <div
                            className={`shrink-0 bg-zinc-950 text-rose-300 font-mono text-[9px] font-bold px-1.5 py-0.5 rounded border border-zinc-800 shadow-md pointer-events-none transition-opacity ${
                              isBeingDragged ? 'opacity-100 scale-105' : 'opacity-0 group-hover/handle:opacity-100'
                            }`}
                          >
                            {formatSeconds(dividerTime)}
                          </div>

                          {/* Vertical Line */}
                          <div
                            className={`w-[2px] flex-1 transition-colors ${
                              isBeingDragged
                                ? 'bg-rose-300'
                                : 'bg-rose-500/50 group-hover/handle:bg-rose-400 group-hover/handle:w-[3px]'
                            }`}
                          />

                          {/* Bottom handle marker */}
                          <div className="w-2 h-2 shrink-0 rounded-full bg-rose-500 group-hover/handle:scale-125 transition-transform" />
                        </div>
                      );
                    })}

                  {/* TRIMMED WAVEFORM PLAYHEAD */}
                  {trimmedPlayheadRatio >= 0 && trimmedPlayheadRatio <= 1 && (
                    <>
                      {/* Playhead vertical white line (lower priority z-20 than red word-dividers z-30 when overlapping) */}
                      <div
                        style={{ left: `${trimmedPlayheadRatio * 100}%` }}
                        className="absolute top-0 bottom-0 w-0 pointer-events-none z-20"
                      >
                        <div
                          data-trimmed-playhead="true"
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            suppressWaveformClickUntilRef.current = Date.now() + 250;
                            trimmedWaveformRectRef.current =
                              trimmedWaveformRef.current?.getBoundingClientRect() || null;
                            pendingTrimmedSeekRef.current = currentTimeRef.current;
                            setSelectedWordId(null);
                            setActiveDraggingHandle('trimmed-playhead');
                          }}
                          onClick={(e) => e.stopPropagation()}
                          className="absolute top-0 bottom-0 w-3 -translate-x-1/2 pointer-events-auto cursor-ew-resize flex justify-center group/playhead"
                          title="Drag white line to scrub within this line"
                        >
                          <div
                            className={`w-[2px] h-full pointer-events-none ${
                              activeDraggingHandle === 'trimmed-playhead'
                                ? 'bg-rose-200 shadow-[0_0_8px_rgba(255,255,255,0.9)]'
                                : 'bg-white group-hover/playhead:bg-rose-200'
                            }`}
                          />
                        </div>
                      </div>

                      {/* Draggable white timer badge (higher priority z-40 so dragging the white timer still scrubs even on a red divider) */}
                      <div
                        style={{ left: `${trimmedPlayheadRatio * 100}%` }}
                        className="absolute top-0 bottom-0 w-0 pointer-events-none z-40"
                      >
                        <div
                          data-trimmed-playhead="true"
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            suppressWaveformClickUntilRef.current = Date.now() + 250;
                            trimmedWaveformRectRef.current =
                              trimmedWaveformRef.current?.getBoundingClientRect() || null;
                            pendingTrimmedSeekRef.current = currentTimeRef.current;
                            setSelectedWordId(null);
                            setActiveDraggingHandle('trimmed-playhead');
                          }}
                          onClick={(e) => e.stopPropagation()}
                          style={{ top: '34px' }}
                          className={`absolute ${
                            trimmedPlayheadRatio < 0.05
                              ? 'translate-x-0'
                              : trimmedPlayheadRatio > 0.95
                              ? '-translate-x-full'
                              : '-translate-x-1/2'
                          } pointer-events-auto cursor-ew-resize bg-white text-black font-black font-mono text-[10px] px-1.5 py-0.5 rounded shadow border border-zinc-300 whitespace-nowrap select-none transition-shadow ${
                            activeDraggingHandle === 'trimmed-playhead'
                              ? 'ring-2 ring-rose-400'
                              : 'hover:ring-2 hover:ring-rose-400/70'
                          }`}
                          title="Drag white timer to scrub within this line"
                        >
                          {formatSeconds(currentTime)}
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* TIME SCRUBBER SLIDER BAR FOR ZOOMED WORD-LEVEL WAVEFORM */}
                <div className="flex items-center gap-3 pt-1">
                  <div className="font-mono text-xs text-rose-400 font-bold min-w-[70px] flex items-center gap-1" title="Current Time">
                    <span className="text-zinc-500 font-normal text-[10px]">Time:</span>
                    <span>{formatSeconds(currentTime)}</span>
                  </div>
                  <input
                    type="range"
                    min={activeLine.startTime}
                    max={activeLine.endTime}
                    step={0.01}
                    value={Math.max(activeLine.startTime, Math.min(currentTime, activeLine.endTime))}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      setSelectedWordId(null);
                      handleSeek(val);
                    }}
                    className="flex-1 accent-rose-500 bg-zinc-900 h-2 rounded-lg cursor-pointer transition hover:bg-zinc-800"
                    title="Scrub line detail timeline"
                  />
                  <div className="font-mono text-xs text-zinc-300 min-w-[95px] text-right font-bold flex items-center justify-end gap-1" title="Total Line Duration (MM:SS.xx)">
                    <span className="text-zinc-500 font-normal text-[10px]">Total:</span>
                    <span className="text-rose-300">{formatSeconds(activeLine.endTime - activeLine.startTime)}</span>
                  </div>
                </div>

                {/* WORD CARDS STRIP: Audition and Nudge Each Word */}
                <div className="space-y-3 pt-3">
                  <div className="flex items-center justify-between text-xs px-1">
                    <span className="font-extrabold text-white flex items-center gap-1.5">
                      <Volume2 className="w-4 h-4 text-rose-400" />
                      <span>Audition & Precision Timing for Words ({effectiveActiveWords?.length || 0} Words)</span>
                    </span>
                    <span className="text-zinc-500 text-[11px]">
                      Click play on a word to audition that word individually
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 max-h-[400px] overflow-y-auto pt-3 pb-3 px-2">
                    {effectiveActiveWords?.map((word, wIdx) => {
                      const isAuditioning = activeWordIdAuditioning === word.id;
                      const isLastWord = wIdx === (effectiveActiveWords?.length || 0) - 1;
                      const isTimeMatch =
                        currentTime >= word.startTime &&
                        (isLastWord ? currentTime <= word.endTime : currentTime < word.endTime);
                      const isCurrent = selectedWordId ? selectedWordId === word.id : isTimeMatch;
                      const currentColor = word.color && word.color !== 'default' ? word.color : DEFAULT_WORD_COLOR;

                      return (
                        <div
                          key={word.id}
                          id={`word-card-${word.id}`}
                          onClick={() => handleWordCardClick(word)}
                          className={`p-3 rounded-xl border transition-colors cursor-pointer group/wcard select-none relative scroll-mt-3 ${
                            isAuditioning || isCurrent
                              ? 'bg-rose-950/40 border-rose-500 shadow-lg ring-2 ring-rose-500/50 scale-[1.02]'
                              : 'bg-zinc-950/80 border-zinc-850 hover:border-rose-500/50 hover:bg-zinc-900/80 hover:shadow-sm'
                          }`}
                          title={`Click to jump the player to word "${word.text}" (${formatSeconds(word.startTime)})`}
                        >
                          <div className="flex items-center justify-between gap-1 mb-1.5">
                            <span
                              className="text-[10px] font-mono font-bold"
                              style={{ color: currentColor }}
                            >
                              Word #{wIdx + 1}
                            </span>
                            <span
                              className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 shadow-sm"
                              style={{ color: currentColor }}
                              title={`Word duration "${word.text}": ${formatSeconds(word.endTime - word.startTime)}`}
                            >
                              Total: {formatSeconds(word.endTime - word.startTime)}
                            </span>
                          </div>

                          {/* Word Readings & Edit Button */}
                          <div className="space-y-1 my-1.5">
                            <div className="flex items-center justify-between gap-1.5">
                              <div className="min-w-0 flex-1">
                                {(() => {
                                  const wordRom = (word.romanization || word.text || '').trim();
                                  const wordJap = (isDefaultRomaji ? (word.japaneseText || '') : (word.japaneseText || word.text || '')).trim();
                                  const wordFuri = sanitizeKanjiOnlyFurigana(wordJap, word.furigana || word.ruby);

                                  if (isDefaultRomaji) {
                                    return (
                                      <>
                                        <span
                                          className="font-extrabold text-sm truncate transition-colors block"
                                          style={{ color: isAuditioning || isCurrent ? currentColor : '#f4f4f5' }}
                                        >
                                          {wordRom}
                                        </span>
                                        {wordJap && wordJap !== wordRom && (
                                          <div className="mt-1 leading-tight">
                                            <KanjiRubyText
                                              text={wordJap}
                                              furigana={wordFuri}
                                              className="text-[10px] text-pink-300/90 leading-tight"
                                              rtClassName="text-[9px] font-mono font-medium text-amber-300 leading-none mb-0.5 select-none"
                                            />
                                          </div>
                                        )}
                                      </>
                                    );
                                  }

                                  return (
                                    <>
                                      <div className="leading-tight">
                                        <KanjiRubyText
                                          text={wordJap}
                                          furigana={wordFuri}
                                          className="font-extrabold text-sm transition-colors"
                                          rtClassName="text-[10px] font-mono font-medium text-amber-300 leading-none mb-0.5 select-none"
                                          style={{ color: isAuditioning || isCurrent ? currentColor : '#f4f4f5' }}
                                        />
                                      </div>
                                      {wordRom && wordRom !== wordJap && (
                                        <span className="block text-[10px] text-pink-300/80 leading-tight truncate mt-0.5">
                                          {wordRom}
                                        </span>
                                      )}
                                    </>
                                  );
                                })()}
                              </div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleOpenSingleWordModal(activeLine.id, word, wIdx);
                                }}
                                className="text-zinc-400 hover:text-rose-300 transition p-1 rounded-lg hover:bg-zinc-900 shrink-0"
                                title="Edit Romaji, Japanese, and Furigana for this word"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {/* Timestamps in MM:SS.xx */}
                          <div className="text-[11px] font-mono text-zinc-400 flex items-center justify-between py-1 border-t border-zinc-850 my-1">
                            <InlineEditableTime
                              value={word.startTime}
                              onCommit={(newSec) => handleSetActiveWordStartEnd(wIdx, 'start', newSec)}
                              className="text-emerald-400 text-[11px] px-1 py-0"
                              title="Click to edit word Start Time (MM:SS.xx or seconds)"
                            />
                            <span className="text-zinc-600">➔</span>
                            <InlineEditableTime
                              value={word.endTime}
                              onCommit={(newSec) => handleSetActiveWordStartEnd(wIdx, 'end', newSec)}
                              className="text-amber-400 text-[11px] px-1 py-0"
                              title="Click to edit word End Time (MM:SS.xx or seconds)"
                            />
                          </div>

                          {/* Audition Button & Nudge */}
                          <div className="flex items-center justify-between gap-1 pt-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                playSingleWord(word);
                              }}
                              className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition active:scale-95 ${
                                isAuditioning
                                  ? 'bg-rose-600 text-white shadow-sm'
                                  : 'bg-zinc-900 hover:bg-zinc-850 text-rose-300 border border-zinc-800'
                              }`}
                              title="Play this word only"
                            >
                              <Play className="w-3 h-3 fill-current" />
                              <span>{isAuditioning ? 'Playing...' : 'Play'}</span>
                            </button>

                            {/* Divider Nudge Buttons */}
                            {wIdx < activeLine.words!.length - 1 && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="flex items-center gap-0.5 bg-zinc-900 p-0.5 rounded-lg border border-zinc-800 text-[10px]"
                              >
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    nudgeWordBoundary(wIdx, -0.02);
                                  }}
                                  className="px-1.5 py-0.5 hover:bg-zinc-800 text-zinc-400 hover:text-white rounded"
                                  title="Nudge word end boundary -20ms"
                                >
                                  -
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    nudgeWordBoundary(wIdx, 0.02);
                                  }}
                                  className="px-1.5 py-0.5 hover:bg-zinc-800 text-zinc-400 hover:text-white rounded"
                                  title="Nudge word end boundary +20ms"
                                >
                                  +
                                </button>
                              </div>
                            )}
                          </div>

                          {/* Word Color Control Bar: Color Wheel (#FF2A85 default), Copy, Paste, Reset */}
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="mt-2 pt-2 border-t border-zinc-850/80 flex items-center justify-between gap-1"
                          >
                            {/* Color Wheel Picker & Hex code label */}
                            <label
                              className="flex items-center gap-1.5 cursor-pointer group/color px-2 py-1 rounded-lg bg-zinc-900/90 hover:bg-zinc-850 border border-zinc-800 transition flex-1 min-w-0"
                              title="Click to open color wheel & choose word color"
                            >
                              {/* Color Wheel preview circle */}
                              <div
                                className="relative w-4.5 h-4.5 rounded-full shrink-0 flex items-center justify-center p-[2px] shadow-sm transition-transform group-hover/color:scale-110"
                                style={{
                                  background: 'conic-gradient(from 0deg, red, yellow, lime, aqua, blue, magenta, red)',
                                }}
                              >
                                <div
                                  className="w-full h-full rounded-full border border-black/40 shadow-inner"
                                  style={{ backgroundColor: currentColor }}
                                />
                                <input
                                  type="color"
                                  value={currentColor}
                                  onChange={(e) => handleUpdateWordColor(word.id, e.target.value)}
                                  className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                                  title="Pick color"
                                />
                              </div>

                              <span className="font-mono text-xs sm:text-[13px] font-black text-white truncate uppercase tracking-wider select-none">
                                {currentColor}
                              </span>
                            </label>

                            {/* Action Buttons: Copy, Paste, Reset */}
                            <div className="flex items-center gap-1 shrink-0">
                              {/* Copy Button */}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleCopyWordColor(word.id, currentColor);
                                }}
                                className={`px-1.5 py-1 rounded-lg border text-[10px] font-bold transition flex items-center gap-1 ${
                                  justCopiedWordId === word.id
                                    ? 'bg-emerald-950/80 text-emerald-300 border-emerald-500/50'
                                    : 'bg-zinc-900 hover:bg-zinc-850 text-zinc-300 hover:text-white border-zinc-800'
                                }`}
                                title={`Copy color (${currentColor})`}
                              >
                                {justCopiedWordId === word.id ? (
                                  <Check className="w-3 h-3 text-emerald-400" />
                                ) : (
                                  <Copy className="w-3 h-3 text-zinc-400 hover:text-white" />
                                )}
                                <span className="hidden xl:inline text-[9px]">Copy</span>
                              </button>

                              {/* Paste Button */}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handlePasteWordColor(word.id);
                                }}
                                disabled={!copiedWordColor}
                                className={`px-1.5 py-1 rounded-lg border text-[10px] font-bold transition flex items-center gap-1 ${
                                  justPastedWordId === word.id
                                    ? 'bg-emerald-950/80 text-emerald-300 border-emerald-500/50'
                                    : copiedWordColor
                                    ? 'bg-zinc-900 hover:bg-zinc-850 text-rose-300 hover:text-rose-200 border-zinc-800'
                                    : 'bg-zinc-900/40 text-zinc-600 border-zinc-850 cursor-not-allowed'
                                }`}
                                title={
                                  copiedWordColor
                                    ? `Paste copied color (${copiedWordColor})`
                                    : 'No color copied yet'
                                }
                              >
                                {justPastedWordId === word.id ? (
                                  <Check className="w-3 h-3 text-emerald-400" />
                                ) : (
                                  <Clipboard className="w-3 h-3" />
                                )}
                                <span className="hidden xl:inline text-[9px]">Paste</span>
                              </button>

                              {/* Reset Button */}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleResetWordColor(word.id);
                                }}
                                className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-850 text-zinc-400 hover:text-rose-300 border border-zinc-800 transition flex items-center justify-center"
                                title="Reset color to default (#FF2A85)"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </>
        ) : (
          <div className="p-8 text-center text-zinc-500 text-xs">
            Select a lyric line above to open the Trimmed Word-Level Waveform Player.
          </div>
        )}
      </div>

      {/* KOTAK PALING BAWAH: FINISH TRANSCRIPTION & OPEN IN STUDIO */}
      <div className="bg-gradient-to-r from-zinc-950 via-zinc-900 to-zinc-950 border border-zinc-800 hover:border-rose-500/40 rounded-3xl p-6 shadow-2xl transition">
        <div className="flex flex-col md:flex-row items-center justify-between gap-5">
          <div className="space-y-1.5 text-center md:text-left">
            <div className="flex items-center justify-center md:justify-start gap-2.5 flex-wrap">
              <div className="w-8 h-8 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400">
                <CheckCircle2 className="w-4 h-4 text-rose-400" />
              </div>
              <h3 className="text-base font-extrabold text-white tracking-wide">
                Finish Transcription & Open in Karaoke Tester
              </h3>
              <span className="text-xs font-mono font-bold px-2.5 py-0.5 rounded-full bg-rose-600/20 text-rose-300 border border-rose-500/30">
                {syncedCount} / {lyricLines.length} Synced
              </span>
            </div>
            <p className="text-xs text-zinc-400 max-w-2xl leading-relaxed">
              Transfer all synchronized audio timestamps, word segmentations, and reading annotations into Karaoke Tester for live playback, full timeline editing, and video production.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0 w-full md:w-auto justify-center md:justify-end">
            <button
              type="button"
              onClick={handleApplyToKaraokeStudio}
              disabled={syncedCount === 0}
              className="px-6 py-3 bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 text-white font-extrabold text-xs sm:text-sm rounded-2xl shadow-lg shadow-rose-950/80 border border-rose-400/40 transition active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2.5 group cursor-pointer"
            >
              <Check className="w-4 h-4 stroke-[3] group-hover:scale-110 transition-transform" />
              <span>Open in Karaoke Tester ({syncedCount})</span>
              <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
            </button>
          </div>
        </div>
      </div>
      {editingSingleWordModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-zinc-950 border border-zinc-800 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 animate-scaleUp"
          >
            <div className="flex items-center justify-between border-b border-zinc-850 pb-3">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-rose-400" />
                <h3 className="text-sm font-bold text-white">
                  Edit Word #{editingSingleWordModal.wordIndex + 1} Readings
                </h3>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300">
                  Default: {isDefaultRomaji ? 'Romaji' : 'Japanese'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditingSingleWordModal(null)}
                className="text-zinc-500 hover:text-white p-1 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              {/* Kotak 1: Romaji or Japanese */}
              <div>
                <label className="block text-xs font-bold text-rose-300 uppercase tracking-wider mb-1">
                  1. {isDefaultRomaji ? 'Romaji (Primary)' : 'Japanese (Primary)'}
                </label>
                <input
                  type="text"
                  value={isDefaultRomaji ? editingSingleWordModal.romaji : editingSingleWordModal.japanese}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEditingSingleWordModal((prev) =>
                      prev ? { ...prev, [isDefaultRomaji ? 'romaji' : 'japanese']: val } : null
                    );
                  }}
                  autoFocus
                  className="w-full px-3 py-2 bg-zinc-900 border border-zinc-750 focus:border-rose-500 rounded-xl text-xs text-white outline-none"
                  placeholder={isDefaultRomaji ? 'e.g. Yume' : 'e.g. 夢'}
                />
              </div>

              {/* Kotak 2: Japanese or Romaji */}
              <div>
                <label className="block text-xs font-bold text-pink-300 uppercase tracking-wider mb-1">
                  2. {isDefaultRomaji ? 'Japanese' : 'Romaji'}
                </label>
                <input
                  type="text"
                  value={isDefaultRomaji ? editingSingleWordModal.japanese : editingSingleWordModal.romaji}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEditingSingleWordModal((prev) =>
                      prev ? { ...prev, [isDefaultRomaji ? 'japanese' : 'romaji']: val } : null
                    );
                  }}
                  className="w-full px-3 py-2 bg-zinc-900 border border-zinc-750 focus:border-pink-500 rounded-xl text-xs text-white outline-none"
                  placeholder={isDefaultRomaji ? 'e.g. 夢' : 'e.g. Yume'}
                />
              </div>

              {/* Kotak 3: Ruby / Furigana */}
              <div>
                <label className="block text-xs font-bold text-amber-300 uppercase tracking-wider mb-1">
                  3. Ruby / Furigana
                </label>
                <input
                  type="text"
                  value={editingSingleWordModal.ruby}
                  onChange={(e) => {
                    const val = e.target.value;
                    setEditingSingleWordModal((prev) =>
                      prev ? { ...prev, ruby: val } : null
                    );
                  }}
                  className="w-full px-3 py-2 bg-zinc-900 border border-zinc-750 focus:border-amber-500 rounded-xl text-xs text-amber-200 outline-none font-mono"
                  placeholder={
                    countKanjiChars(editingSingleWordModal.japanese) >= 2
                      ? 'e.g. せいしゅん or せい・しゅん per kanji'
                      : 'e.g. ゆめ'
                  }
                />
              </div>

              <FuriganaZoomPreview
                japanese={editingSingleWordModal.japanese}
                ruby={editingSingleWordModal.ruby}
                accent="amber"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-850">
              <button
                type="button"
                onClick={() => setEditingSingleWordModal(null)}
                className="px-4 py-2 bg-zinc-900 hover:bg-zinc-850 text-zinc-300 rounded-xl text-xs font-bold border border-zinc-800 transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveSingleWordModal}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm transition active:scale-95"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save Word</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Translation Modal Popup */}
      {isManualTranslateOpen && (
        <Suspense fallback={null}>
          <ManualTranslationModal
            isOpen={isManualTranslateOpen}
            onClose={() => setIsManualTranslateOpen(false)}
            lines={lyricLines.map(
              (l) =>
                ({
                  id: l.id,
                  text: l.text,
                  romanization: l.romanization,
                  japaneseText: l.japaneseText,
                  furigana: l.furigana || l.ruby,
                  translation: l.translation || '',
                  startTime: l.startTime || 0,
                  endTime: l.endTime || 0,
                  words: l.words || [],
                } as KaraokeLine)
            )}
            onApplyTranslations={handleApplyManualTranslations}
            currentLanguage={selectedLanguage}
            getBaseEnglishForLine={getBaseEnglishForLine}
          />
        </Suspense>
      )}

      {/* Transcribe Song Modal */}
      {isAITranscribeModalOpen && (
        <Suspense fallback={null}>
          <TranscribeModal
            isOpen={isAITranscribeModalOpen}
            onClose={() => setIsAITranscribeModalOpen(false)}
            defaultLyricFormat={lyricFormat}
            onTranscriptionSuccess={handleAITranscriptionSuccess}
            isExternalSongLocked={
              isSongSourceLocked ||
              (isLoadLyricsLocked && lyricLines.some((l) => l.startTime !== null && l.endTime !== null))
            }
            externalSongSummary={{
              title: songTitle,
              artist,
              fileName: audioFile?.name || loadedAudioFileName || currentProject?.song?.audioFileName || '',
              youtubeUrl: youtubeUrl || (youtubeVideoId ? `https://www.youtube.com/watch?v=${youtubeVideoId}` : ''),
              spotifyUrl,
              coverUrl: spotifyCoverUrl,
              duration: audioDuration,
              lyricFormat,
              lines: lyricLines.map((l) => ({
                id: l.id,
                text: l.text,
                romanization: l.romanization || '',
                japaneseText: l.japaneseText || '',
                furigana: l.furigana || l.ruby || '',
                translation: l.translation || '',
                startTime: typeof l.startTime === 'number' ? l.startTime : 0,
                endTime: typeof l.endTime === 'number' ? l.endTime : 0,
                leadInDuration: 1.8,
                words: (l.words || []).map((w) => ({
                  id: w.id,
                  text: w.text,
                  romanization: w.romanization || '',
                  japaneseText: w.japaneseText || '',
                  ruby: w.ruby || w.furigana || '',
                  furigana: w.furigana || w.ruby || '',
                  translation: w.translation || '',
                  startTime: w.startTime,
                  endTime: w.endTime,
                  color: w.color,
                })),
              })),
            }}
            onResetAll={() => handleFullCleanReset(true)}
          />
        </Suspense>
      )}

      {/* Load from YouTube Transcript Modal */}
      {isYouTubeModalOpen && (
        <Suspense fallback={null}>
          <YouTubeTranscriptModal
            isOpen={isYouTubeModalOpen}
            onClose={() => setIsYouTubeModalOpen(false)}
            defaultLyricFormat={lyricFormat}
            onTranscriptLoaded={handleYouTubeTranscriptLoaded}
          />
        </Suspense>
      )}

      {/* Choose Song Source Popup Modal */}
      {isSongSourceModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
          onClick={() => setIsSongSourceModalOpen(false)}
        >
          <div
            className="relative w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-zinc-950/80">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-rose-500/15 text-rose-400 border border-rose-500/30 rounded-xl shrink-0">
                  <Music className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-white text-sm sm:text-base leading-tight">
                    Choose Song File
                  </h3>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    Load an audio file or YouTube video as your song playback source
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsSongSourceModalOpen(false)}
                className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition cursor-pointer"
                title="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body Options */}
            <div className="p-5 space-y-3.5">
              {/* Option 1: Load Song File */}
              <button
                type="button"
                onClick={() => {
                  setIsSongSourceModalOpen(false);
                  fileInputRef.current?.click();
                }}
                className="w-full p-4 rounded-xl bg-zinc-950/80 hover:bg-zinc-900 border border-zinc-800 hover:border-rose-500/50 text-left flex items-center gap-3.5 transition group cursor-pointer active:scale-[0.99] shadow-sm"
              >
                <div className="w-11 h-11 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400 group-hover:scale-105 transition shrink-0">
                  <Upload className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-white group-hover:text-rose-300 transition">
                      Load Song File
                    </span>
                    {audioFile && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-500/15 border border-rose-500/30 text-rose-300 truncate max-w-[140px]">
                        {audioFile.name}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Choose an audio file from your device (.mp3, .wav, .flac, .m4a, .ogg)
                  </p>
                </div>
                <ArrowRight className="w-4 h-4 text-zinc-600 group-hover:text-rose-400 group-hover:translate-x-0.5 transition shrink-0" />
              </button>

              {/* Divider */}
              <div className="flex items-center gap-2.5 px-1">
                <div className="h-px flex-1 bg-zinc-800" />
                <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">or</span>
                <div className="h-px flex-1 bg-zinc-800" />
              </div>

              {/* Header text */}
              <div className="hidden" />
              {/* Option 2: Input YouTube or Spotify URL (song playback source only) */}
              <form
                onSubmit={handleLoadYouTubeAsSongSource}
                className="p-4 rounded-xl bg-zinc-950/80 border border-zinc-800 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-red-500/15 to-emerald-500/15 border border-zinc-700 flex items-center justify-center text-pink-400 shrink-0">
                      <Link2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs font-bold text-white block leading-tight">
                        Load Song from YouTube / Spotify URL
                      </span>
                      <span className="text-[11px] text-zinc-400 block leading-tight mt-0.5">
                        Loads YouTube or Spotify track as song playback only (without changing lyrics)
                      </span>
                    </div>
                  </div>
                </div>

                {songSourceYtError && (
                  <div className="p-2 rounded-lg bg-red-950/50 border border-red-800/70 text-[11px] text-red-200 flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                    <span>{songSourceYtError}</span>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <div className="flex-1 flex items-center gap-2 bg-zinc-900 border border-zinc-800 focus-within:border-pink-500/60 rounded-xl px-2.5 py-2 transition min-w-0">
                    <Link2 className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                    <input
                      type="text"
                      value={songSourceYtInput}
                      onChange={(e) => {
                        setSongSourceYtInput(e.target.value);
                        if (songSourceYtError) setSongSourceYtError(null);
                      }}
                      placeholder="https://www.youtube.com/watch?v=... or https://open.spotify.com/track/..."
                      className="flex-1 bg-transparent text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none min-w-0"
                    />
                    {(extractSpotifyTrackIdForSource(songSourceYtInput) || isSpotifyShortLinkForSource(songSourceYtInput)) ? (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 shrink-0 flex items-center gap-1">
                        <CheckCircle2 className="w-2.5 h-2.5" />
                        Spotify
                      </span>
                    ) : extractYouTubeIdForSource(songSourceYtInput) ? (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 shrink-0 flex items-center gap-1">
                        <CheckCircle2 className="w-2.5 h-2.5" />
                        {extractYouTubeIdForSource(songSourceYtInput)}
                      </span>
                    ) : null}
                  </div>

                  <button
                    type="submit"
                    disabled={
                      isSongSourceSubmitting ||
                      (!extractYouTubeIdForSource(songSourceYtInput) &&
                        !extractSpotifyTrackIdForSource(songSourceYtInput) &&
                        !isSpotifyShortLinkForSource(songSourceYtInput))
                    }
                    className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold transition shadow-sm active:scale-95 cursor-pointer shrink-0 inline-flex items-center gap-1.5"
                  >
                    {isSongSourceSubmitting && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>{isSongSourceSubmitting ? 'Loading...' : 'Load'}</span>
                  </button>
                </div>

                {(() => {
                  const previewSpId = extractSpotifyTrackIdForSource(songSourceYtInput);
                  const previewSpShort = isSpotifyShortLinkForSource(songSourceYtInput);
                  const previewYtId = !previewSpId && !previewSpShort ? extractYouTubeIdForSource(songSourceYtInput) : null;

                  if (previewSpId || previewSpShort) {
                    return (
                      <div className="flex items-center gap-3 p-2 rounded-xl bg-zinc-900/75 border border-emerald-500/25">
                        {songSourceYtMeta?.thumbnailUrl ? (
                          <img
                            src={songSourceYtMeta.thumbnailUrl}
                            alt="Spotify cover art"
                            className="w-14 h-14 rounded-lg object-cover border border-zinc-800 bg-black shrink-0"
                          />
                        ) : (
                          <div className="w-14 h-14 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                            {isSongSourceResolving ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Music className="w-4 h-4" />
                            )}
                          </div>
                        )}
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="text-[11px] font-semibold text-zinc-100 truncate">
                            {isSongSourceResolving
                              ? 'Loading Spotify track info...'
                              : songSourceYtMeta?.title || 'Spotify Track Ready'}
                          </p>
                          {songSourceYtMeta?.author && (
                            <p className="text-[10px] text-zinc-400 truncate">
                              {songSourceYtMeta.author}
                            </p>
                          )}
                          <p className="text-[10px] font-mono text-emerald-300 truncate">
                            {songSourceYtMeta?.duration
                              ? `Duration: ${formatSeconds(songSourceYtMeta.duration)}`
                              : previewSpId
                                ? `Spotify Track: ${previewSpId}`
                                : 'Resolving Spotify link...'}
                          </p>
                        </div>
                      </div>
                    );
                  }

                  if (!previewYtId) return null;
                  return (
                    <div className="flex items-center gap-3 p-2 rounded-xl bg-zinc-900/75 border border-zinc-800/80">
                      <img
                        src={`https://i.ytimg.com/vi/${previewYtId}/mqdefault.jpg`}
                        alt="YouTube video thumbnail"
                        onError={(e) => {
                          const img = e.currentTarget;
                          if (!img.dataset.fallbackTried) {
                            img.dataset.fallbackTried = '1';
                            img.src = `https://i.ytimg.com/vi/${previewYtId}/hqdefault.jpg`;
                          }
                        }}
                        className="w-24 aspect-video rounded-lg object-cover border border-zinc-800 bg-black shrink-0"
                      />
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="text-[11px] font-semibold text-zinc-100 truncate">
                          {songSourceYtMeta?.title || 'YouTube Video Ready'}
                        </p>
                        {songSourceYtMeta?.author && (
                          <p className="text-[10px] text-zinc-400 truncate">
                            {songSourceYtMeta.author}
                          </p>
                        )}
                        <p className="text-[10px] font-mono text-zinc-500 truncate">
                          https://www.youtube.com/watch?v={previewYtId}
                        </p>
                      </div>
                    </div>
                  );
                })()}
              </form>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end px-5 py-3 border-t border-zinc-800 bg-zinc-950/60">
              <button
                type="button"
                onClick={() => setIsSongSourceModalOpen(false)}
                className="px-4 py-1.5 text-xs font-semibold text-zinc-400 hover:text-white rounded-xl hover:bg-zinc-800 transition cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Status Notification */}
      {statusNotification && (
        <div className="fixed bottom-6 right-6 z-50 p-3.5 bg-zinc-900 border border-zinc-750 text-white rounded-2xl shadow-xl flex items-center gap-2.5 text-xs font-bold animate-fadeIn">
          <Sparkles className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{statusNotification}</span>
        </div>
      )}
    </div>
  );
}));

ManualTranscriberPage.displayName = 'ManualTranscriberPage';
