import React, { Suspense, useState, useRef, useEffect, useCallback } from 'react';
import { KaraokeProject, KaraokeLine } from './types/karaoke';
import { ManualTranscriberPage, ManualTranscriberPageHandle } from './components/ManualTranscriberPage';
import { YouTubeMiniPlayer, YouTubeMiniPlayerHandle } from './components/YouTubeMiniPlayer';
import type { InstrumentalPatch } from './components/InstrumentalStudioPage';
import type {
  MissingAudioPromptInfo,
  SelectedMediaUrlPayload,
} from './components/MissingAudioModal';

const TimelineEditor = React.lazy(() =>
  import('./components/TimelineEditor').then((m) => ({ default: m.TimelineEditor }))
);
const TranscribeModal = React.lazy(() =>
  import('./components/TranscribeModal').then((m) => ({ default: m.TranscribeModal }))
);
const InstrumentalStudioPage = React.lazy(() =>
  import('./components/InstrumentalStudioPage').then((m) => ({ default: m.InstrumentalStudioPage }))
);
const JsonExportModal = React.lazy(() =>
  import('./components/JsonExportModal').then((m) => ({ default: m.JsonExportModal }))
);
const AiConfigModal = React.lazy(() =>
  import('./components/AiConfigModal').then((m) => ({ default: m.AiConfigModal }))
);
const MissingAudioModal = React.lazy(() =>
  import('./components/MissingAudioModal').then((m) => ({ default: m.MissingAudioModal }))
);
const KonamiEasterEgg = React.lazy(() =>
  import('./components/KonamiEasterEgg').then((m) => ({ default: m.KonamiEasterEgg }))
);
import { generateSyntheticPeaks, getAudioDurationAndPeaks, formatSeconds, recalculateAndCalibrateTimings } from './utils/audioHelpers';
import {
  extractFileNameFromUrl,
  getLocalFilePath,
  tryAutoLoadSavedLocalAudio,
} from './utils/desktopFilePath';
import { mapMainToInstrumentalTime, normalizeSceneMarkers } from './utils/instrumentalSync';
import { ensureCompleteLyricReadings } from './utils/offlineJapaneseTranslator';
import {
  parseAnyTranscriptOrProjectFile,
  parsedTranscriptToProject,
  THIRD_PARTY_IMPORT_ACCEPT,
} from './utils/thirdPartyTranscriptParser';
import {
  applyWikiResultToKaraokeLines,
  extractSongMetaHintsFromFileName,
  fetchHelloProWikiColors,
} from './utils/wikiColorAutoSync';
import { refreshGlobalExtractorStatus } from './utils/extractorStatusStore';
import {
  Sparkles,
  Sliders,
  Music,
  Mic,
  MicOff,
  Download,
  Upload,
  Play,
  Pause,
  RotateCcw,
  Volume2,
  FileJson,
  Layers,
  Settings2,
  CheckCircle2,
  FolderOpen,
  Save,
} from 'lucide-react';

const initialEmptyProject: KaraokeProject = {
  version: '1.0',
  app: 'cokyday-karaoke-studio',
  type: 'word-sync-project',
  exportedAt: new Date().toISOString(),
  playbackRate: 1,
  activeLineIndex: 0,
  activeWordIndex: 0,
  song: {
    id: 'project-new',
    title: '',
    artist: '',
    audioUrl: '',
    audioFileName: '',
    duration: 0,
    theme: 'black',
    wipeColor: 'pink',
    ambientEffect: 'none',
    hitSoundMode: 'soft',
    hitSoundVolume: 50,
    cursorStyle: 'music',
    lyricFormat: 'romaji',
    backgroundSettings: {
      type: 'black',
      brightness: 100,
      contrast: 100,
      blur: 0,
      overlayOpacity: 50,
      ambientEffect: 'none',
    },
    lines: [],
    translationLanguage: '',
    textEffect: 'static',
  },
};

export default function App() {
  const [project, setProject] = useState<KaraokeProject>(initialEmptyProject);
  const [editorProject, setEditorProject] = useState<KaraokeProject>(initialEmptyProject);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);

  // Audio & YouTube media handling
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [peaks, setPeaks] = useState<number[]>(() => generateSyntheticPeaks(180));
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const ytTesterPlayerRef = useRef<YouTubeMiniPlayerHandle | null>(null);
  const ytInstPlayerRef = useRef<YouTubeMiniPlayerHandle | null>(null);
  const lastInstSyncAttemptRef = useRef<number>(0);
  const animFrameRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number>(Date.now());
  const playUntilRef = useRef<number | null>(null);
  const pendingAudioSeekRef = useRef<number | null>(null);

  // Navigation Page View: Transcriber Editor by default
  const [activePageView, setActivePageView] = useState<'studio' | 'manual' | 'instrumental'>('manual');
  // Session key incremented on Reset or Load Project to force full clean remount (like browser refresh)
  const [editorSessionKey, setEditorSessionKey] = useState<number>(0);
  // Nonce incremented whenever user edits data in Karaoke Tester so Transcriber Editor updates too
  const [testerEditNonce, setTesterEditNonce] = useState<number>(0);
  const pendingTesterSyncRef = useRef<boolean>(false);
  const manualEditorRef = useRef<ManualTranscriberPageHandle | null>(null);

  // Modals & Vocal / No-Vocal toggle
  const [isTranscribeOpen, setIsTranscribeOpen] = useState<boolean>(false);
  const [isJsonModalOpen, setIsJsonModalOpen] = useState<boolean>(false);
  const [isAiConfigOpen, setIsAiConfigOpen] = useState<boolean>(false);
  const [missingAudioQueue, setMissingAudioQueue] = useState<MissingAudioPromptInfo[]>([]);
  const missingAudioPrompt = missingAudioQueue[0] || null;
  const recentlyLoadedMediaWatchRef = useRef<{ info: MissingAudioPromptInfo; expiresAt: number } | null>(null);
  const recentlyLoadedInstWatchRef = useRef<{ info: MissingAudioPromptInfo; expiresAt: number } | null>(null);
  const [isInstrumentalMode, setIsInstrumentalMode] = useState<boolean>(false);
  const [instVolume, setInstVolume] = useState<number>(100);
  const [instEmbedError, setInstEmbedError] = useState<number | null>(null);
  const [instrumentalAudioFile, setInstrumentalAudioFile] = useState<File | null>(null);
  const [instrumentalAudioUrl, setInstrumentalAudioUrl] = useState<string | null>(null);
  const instAudioRef = useRef<HTMLAudioElement | null>(null);
  const instrumentalAudioUrlRef = useRef<string | null>(instrumentalAudioUrl);
  instrumentalAudioUrlRef.current = instrumentalAudioUrl;
  const [notification, setNotification] = useState<string | null>(null);

  const audioUploadInputRef = useRef<HTMLInputElement>(null);
  const appProjectFileInputRef = useRef<HTMLInputElement>(null);

  const showNotification = useCallback((msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(null), 4000);
  }, []);

  const enqueueMissingAudioPrompt = useCallback((info: MissingAudioPromptInfo) => {
    const normalizedRole: 'main' | 'instrumental' =
      info.targetRole === 'instrumental' ? 'instrumental' : 'main';
    setMissingAudioQueue((prev) => {
      if (prev.some((item) => (item.targetRole || 'main') === normalizedRole)) {
        return prev;
      }
      const next: MissingAudioPromptInfo[] = [...prev, { ...info, targetRole: normalizedRole }];
      return next.sort((a, b) =>
        (a.targetRole || 'main') === (b.targetRole || 'main')
          ? 0
          : (a.targetRole || 'main') === 'main'
            ? -1
            : 1
      );
    });
  }, []);

  const dismissCurrentMissingAudioPrompt = useCallback(() => {
    setMissingAudioQueue((prev) => prev.slice(1));
  }, []);

  // Sync audio / video duration & YouTube / Instrumental mode
  const songDuration = project.song?.duration || 0;
  const youtubeVideoId = project.song?.youtubeVideoId || '';
  const isYouTubeMode = Boolean(youtubeVideoId && !audioUrl);
  const instrumentalVideoId = project.song?.instrumentalYoutubeVideoId || '';
  const instrumentalOffsetSec =
    typeof project.song?.instrumentalOffsetSec === 'number'
      ? project.song.instrumentalOffsetSec
      : 0;
  const instrumentalTrimStartSec =
    typeof project.song?.instrumentalTrimStartSec === 'number'
      ? Math.max(0, project.song.instrumentalTrimStartSec)
      : 0;
  const instrumentalTrimEndSec =
    typeof project.song?.instrumentalTrimEndSec === 'number' && project.song.instrumentalTrimEndSec > 0
      ? project.song.instrumentalTrimEndSec
      : undefined;
  const instrumentalSceneMarkers = normalizeSceneMarkers(project.song?.instrumentalSceneMarkers);
  const hasInstrumental = Boolean((isYouTubeMode || audioUrl) && (instrumentalAudioUrl || instrumentalVideoId));
  const isNoVocalActive = hasInstrumental && isInstrumentalMode;

  const hasInstrumentalRef = useRef<boolean>(hasInstrumental);
  hasInstrumentalRef.current = hasInstrumental;
  const isNoVocalActiveRef = useRef<boolean>(isNoVocalActive);
  isNoVocalActiveRef.current = isNoVocalActive;
  const instrumentalOffsetRef = useRef<number>(instrumentalOffsetSec);
  instrumentalOffsetRef.current = instrumentalOffsetSec;
  const instTrimStartRef = useRef<number>(instrumentalTrimStartSec);
  instTrimStartRef.current = instrumentalTrimStartSec;
  const instTrimEndRef = useRef<number | undefined>(instrumentalTrimEndSec);
  instTrimEndRef.current = instrumentalTrimEndSec;
  const instSceneMarkersRef = useRef(instrumentalSceneMarkers);
  instSceneMarkersRef.current = instrumentalSceneMarkers;
  const instVolumeRef = useRef<number>(instVolume);
  instVolumeRef.current = instVolume;
  const playbackRateRef = useRef<number>(playbackRate);
  playbackRateRef.current = playbackRate;
  const isPlayingRef = useRef<boolean>(isPlaying);
  isPlayingRef.current = isPlaying;

  useEffect(() => {
    setInstEmbedError(null);
  }, [instrumentalVideoId, instrumentalAudioUrl]);

  const syncInstToMainTime = useCallback(
    (mainT: number, shouldPlay: boolean, forceSeek: boolean = false, activeOverride?: boolean) => {
      if (!hasInstrumentalRef.current) return;
      const useLocalInst = Boolean(instrumentalAudioUrlRef.current && instAudioRef.current);
      const useYtInst = Boolean(!instrumentalAudioUrlRef.current && ytInstPlayerRef.current);
      if (!useLocalInst && !useYtInst) return;

      const noVocal = typeof activeOverride === 'boolean' ? activeOverride : isNoVocalActiveRef.current;

      // In Vocal: ON standby mode, keep instrumental muted & paused cleanly
      if (!noVocal) {
        if (audioRef.current) audioRef.current.muted = false;
        if (instAudioRef.current) {
          instAudioRef.current.muted = true;
          if (!instAudioRef.current.paused) instAudioRef.current.pause();
        }
        if (ytInstPlayerRef.current) {
          ytInstPlayerRef.current.mute();
          const state = ytInstPlayerRef.current.getPlayerState();
          if (state === 1 || state === 3) {
            ytInstPlayerRef.current.pause();
          }
        }
        return;
      }

      // Enforce main muted + instrumental audible cleanly
      if (audioRef.current) audioRef.current.muted = true;
      ytTesterPlayerRef.current?.mute();

      if (useLocalInst && instAudioRef.current) {
        ytInstPlayerRef.current?.pause();
        const el = instAudioRef.current;
        el.muted = false;
        el.volume = Math.max(0, Math.min(1, instVolumeRef.current / 100));
        el.playbackRate = playbackRateRef.current;
        const instDur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0;
        const mapped = mapMainToInstrumentalTime(
          mainT,
          {
            offsetSec: instrumentalOffsetRef.current,
            trimStartSec: instTrimStartRef.current,
            trimEndSec: instTrimEndRef.current,
            sceneMarkers: instSceneMarkersRef.current,
          },
          instDur,
          shouldPlay
        );
        if (forceSeek || Math.abs(el.currentTime - mapped.instTime) > 0.35) {
          try {
            el.currentTime = mapped.instTime;
          } catch {
            // ignore before metadata
          }
        }
        if (mapped.shouldInstPlay) {
          if (el.paused) el.play().catch(() => {});
        } else if (!el.paused) {
          el.pause();
        }
        return;
      }

      if (useYtInst && ytInstPlayerRef.current) {
        ytInstPlayerRef.current.unMute();
        ytInstPlayerRef.current.setVolume(instVolumeRef.current);

        const instDur = ytInstPlayerRef.current.getDuration();
        const mapped = mapMainToInstrumentalTime(
          mainT,
          {
            offsetSec: instrumentalOffsetRef.current,
            trimStartSec: instTrimStartRef.current,
            trimEndSec: instTrimEndRef.current,
            sceneMarkers: instSceneMarkersRef.current,
          },
          instDur,
          shouldPlay
        );

        const state = ytInstPlayerRef.current.getPlayerState();
        const rawInst = ytInstPlayerRef.current.getRawCurrentTime();
        const now = Date.now();
        // Only re-seek on drift when NOT currently buffering (3) or unstarted (-1) unless forced
        if (
          forceSeek ||
          (state !== 3 &&
            state !== -1 &&
            Math.abs(rawInst - mapped.instTime) > 0.45 &&
            now - lastInstSyncAttemptRef.current > 1400)
        ) {
          lastInstSyncAttemptRef.current = now;
          ytInstPlayerRef.current.seekTo(mapped.instTime, true);
        }

        ytInstPlayerRef.current.setPlaybackRate(playbackRateRef.current);
        if (mapped.shouldInstPlay) {
          if (state !== 1 && state !== 3) {
            ytInstPlayerRef.current.play();
          }
        } else {
          if (state === 1 || state === 3) {
            ytInstPlayerRef.current.pause();
          }
        }
      }
    },
    []
  );

  const lastCommittedTimeRef = useRef<number>(0);
  const handleTesterMediaTimeUpdate = useCallback(
    (cur: number) => {
      if (playUntilRef.current !== null && cur >= playUntilRef.current) {
        const stopPoint = playUntilRef.current;
        playUntilRef.current = null;
        if (ytTesterPlayerRef.current) {
          ytTesterPlayerRef.current.pause();
          ytTesterPlayerRef.current.seekTo(stopPoint, true);
        }
        if (ytInstPlayerRef.current) {
          ytInstPlayerRef.current.pause();
        }
        if (instAudioRef.current) {
          instAudioRef.current.pause();
        }
        lastCommittedTimeRef.current = stopPoint;
        setCurrentTime(stopPoint);
        setIsPlaying(false);
        return;
      }
      if (isPlayingRef.current && hasInstrumentalRef.current && isNoVocalActiveRef.current) {
        syncInstToMainTime(cur, true, false, true);
      }
      if (Math.abs(cur - lastCommittedTimeRef.current) >= 0.04) {
        lastCommittedTimeRef.current = cur;
        setCurrentTime(cur);
      }
    },
    [syncInstToMainTime]
  );

  // Real-time playback synchronization
  useEffect(() => {
    if (isPlaying) {
      if (audioRef.current && audioUrl) {
        // Native audio element playback
        audioRef.current.playbackRate = playbackRate;
        audioRef.current.play().catch(() => {});
        const updateFromAudio = () => {
          if (audioRef.current) {
            const currentAudioTime = audioRef.current.currentTime;

            // Auto-pause when reaching part's end timer
            if (playUntilRef.current !== null && currentAudioTime >= playUntilRef.current) {
              const stopPoint = playUntilRef.current;
              playUntilRef.current = null;
              audioRef.current.pause();
              audioRef.current.currentTime = stopPoint;
              ytInstPlayerRef.current?.pause();
              instAudioRef.current?.pause();
              lastCommittedTimeRef.current = stopPoint;
              setCurrentTime(stopPoint);
              setIsPlaying(false);
              return;
            }

            if (hasInstrumentalRef.current && isNoVocalActiveRef.current) {
              syncInstToMainTime(currentAudioTime, true, false, true);
            }

            if (Math.abs(currentAudioTime - lastCommittedTimeRef.current) >= 0.04) {
              lastCommittedTimeRef.current = currentAudioTime;
              setCurrentTime(currentAudioTime);
            }
          }
          animFrameRef.current = requestAnimationFrame(updateFromAudio);
        };
        audioRef.current.muted = isNoVocalActiveRef.current;
        animFrameRef.current = requestAnimationFrame(updateFromAudio);
      } else if (isYouTubeMode && ytTesterPlayerRef.current) {
        // Synchronized YouTube Mini Player playback (updates via onTimeUpdate rAF)
        ytTesterPlayerRef.current.setPlaybackRate(playbackRate);
        ytTesterPlayerRef.current.play();
        if (hasInstrumentalRef.current) {
          syncInstToMainTime(lastCommittedTimeRef.current, true, false);
        }
      } else {
        // Synthetic simulated playback when neither audio file nor YouTube video is loaded
        lastTimeRef.current = Date.now();
        let simTime = lastCommittedTimeRef.current;
        const updateSimulated = () => {
          const now = Date.now();
          const delta = (now - lastTimeRef.current) / 1000;
          lastTimeRef.current = now;
          simTime += delta * playbackRate;

          // Auto-pause when reaching part's end timer
          if (playUntilRef.current !== null && simTime >= playUntilRef.current) {
            const stopPoint = playUntilRef.current;
            playUntilRef.current = null;
            lastCommittedTimeRef.current = stopPoint;
            setCurrentTime(stopPoint);
            setIsPlaying(false);
            return;
          }

          if (simTime >= songDuration) {
            lastCommittedTimeRef.current = songDuration;
            setCurrentTime(songDuration);
            setIsPlaying(false);
            playUntilRef.current = null;
            return;
          }

          if (Math.abs(simTime - lastCommittedTimeRef.current) >= 0.04) {
            lastCommittedTimeRef.current = simTime;
            setCurrentTime(simTime);
          }

          animFrameRef.current = requestAnimationFrame(updateSimulated);
        };
        animFrameRef.current = requestAnimationFrame(updateSimulated);
      }
    } else {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      if (isYouTubeMode && ytTesterPlayerRef.current) {
        ytTesterPlayerRef.current.pause();
      }
      if (ytInstPlayerRef.current) {
        ytInstPlayerRef.current.pause();
      }
      if (instAudioRef.current) {
        instAudioRef.current.pause();
      }
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
      }
    }

    return () => {
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
      }
    };
  }, [isPlaying, audioUrl, isYouTubeMode, playbackRate, songDuration, syncInstToMainTime]);

  // Keep secondary instrumental track synced immediately on toggle, config change, or tab entry
  useEffect(() => {
    if (activePageView === 'studio' && hasInstrumental) {
      syncInstToMainTime(lastCommittedTimeRef.current, isPlayingRef.current, false);
    }
  }, [
    activePageView,
    hasInstrumental,
    isInstrumentalMode,
    instrumentalOffsetSec,
    instrumentalTrimStartSec,
    instrumentalTrimEndSec,
    instrumentalVideoId,
    instrumentalAudioUrl,
    syncInstToMainTime,
  ]);

  const handleTogglePlay = useCallback(() => {
    playUntilRef.current = null;
    const willPlay = !isPlayingRef.current;
    // Trigger unMute + play synchronously inside click handler so browser grants audio activation
    if (willPlay && hasInstrumentalRef.current && (isYouTubeMode || audioUrl)) {
      if (isNoVocalActiveRef.current) {
        if (audioRef.current) audioRef.current.muted = true;
        ytTesterPlayerRef.current?.mute();
        ytInstPlayerRef.current?.unMute();
        ytInstPlayerRef.current?.setVolume(instVolumeRef.current);
        lastInstSyncAttemptRef.current = Date.now();
        syncInstToMainTime(lastCommittedTimeRef.current, true, true, true);
      } else {
        if (audioRef.current) audioRef.current.muted = false;
        ytTesterPlayerRef.current?.unMute();
        ytInstPlayerRef.current?.mute();
        ytInstPlayerRef.current?.pause();
        if (instAudioRef.current) {
          instAudioRef.current.muted = true;
          instAudioRef.current.pause();
        }
      }
    }
    setIsPlaying(willPlay);
  }, [isYouTubeMode, audioUrl, syncInstToMainTime]);

  const handleSeek = useCallback((time: number) => {
    playUntilRef.current = null;
    const maxDur = songDuration > 0 ? songDuration : 9999;
    const clamped = Math.max(0, Math.min(maxDur, time));
    lastCommittedTimeRef.current = clamped;
    setCurrentTime(clamped);
    if (audioRef.current) {
      audioRef.current.currentTime = clamped;
      if (hasInstrumentalRef.current && isNoVocalActiveRef.current) {
        syncInstToMainTime(clamped, isPlayingRef.current, true, true);
      }
    } else if (isYouTubeMode && ytTesterPlayerRef.current) {
      ytTesterPlayerRef.current.seekTo(clamped, true);
      if (hasInstrumentalRef.current && isNoVocalActiveRef.current) {
        syncInstToMainTime(clamped, isPlayingRef.current, true, true);
      }
    }
  }, [songDuration, isYouTubeMode, syncInstToMainTime]);

  const handlePlayFromTime = useCallback((startTime: number, stopTime?: number) => {
    const maxDur = songDuration > 0 ? songDuration : 9999;
    const clampedStart = Math.max(0, Math.min(maxDur, startTime));
    if (typeof stopTime === 'number') {
      const validStop = Math.max(clampedStart + 0.05, Math.min(maxDur, stopTime));
      playUntilRef.current = validStop;
    } else {
      playUntilRef.current = null;
    }

    lastCommittedTimeRef.current = clampedStart;
    setCurrentTime(clampedStart);
    setIsPlaying(true);
    lastTimeRef.current = Date.now();

    if (audioRef.current) {
      audioRef.current.muted = isNoVocalActiveRef.current;
      audioRef.current.currentTime = clampedStart;
      audioRef.current.play().catch(() => {});
      if (hasInstrumentalRef.current && isNoVocalActiveRef.current) {
        ytInstPlayerRef.current?.unMute();
        ytInstPlayerRef.current?.setVolume(instVolumeRef.current);
        syncInstToMainTime(clampedStart, true, true, true);
      }
    } else if (isYouTubeMode && ytTesterPlayerRef.current) {
      if (isNoVocalActiveRef.current && hasInstrumentalRef.current) {
        ytTesterPlayerRef.current.mute();
        ytInstPlayerRef.current?.unMute();
        ytInstPlayerRef.current?.setVolume(instVolumeRef.current);
      } else {
        ytTesterPlayerRef.current.unMute();
      }
      ytTesterPlayerRef.current.seekTo(clampedStart, true);
      ytTesterPlayerRef.current.setPlaybackRate(playbackRate);
      ytTesterPlayerRef.current.play();
      if (hasInstrumentalRef.current && isNoVocalActiveRef.current) {
        syncInstToMainTime(clampedStart, true, true, true);
      }
    }
  }, [songDuration, isYouTubeMode, playbackRate, syncInstToMainTime]);

  const handleAudioFileAttach = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      const MAX_ATTACH_BYTES = 25 * 1024 * 1024;
      if (file.size > MAX_ATTACH_BYTES) {
        showNotification(`File size (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds the 25 MB maximum limit.`);
        return;
      }
      ytTesterPlayerRef.current?.pause();
      ytInstPlayerRef.current?.pause();
      instAudioRef.current?.pause();
      if (instrumentalAudioUrl && instrumentalAudioUrl.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(instrumentalAudioUrl);
        } catch {
          // ignore
        }
      }
      setInstrumentalAudioFile(null);
      setInstrumentalAudioUrl(null);
      setIsInstrumentalMode(false);
      setAudioFile(file);
      const url = URL.createObjectURL(file);
      setAudioUrl(url);

      try {
        const { duration, peaks: newPeaks } = await getAudioDurationAndPeaks(file);
        setPeaks(newPeaks);
        setProject((prev) => ({
          ...prev,
          song: {
            ...prev.song,
            duration: duration > 0 ? duration : prev.song.duration,
            audioFileName: file.name,
            audioFilePath: getLocalFilePath(file) || prev.song.audioFilePath || '',
            youtubeVideoId: '',
            youtubeUrl: '',
            spotifyTrackId: '',
            spotifyUrl: '',
            spotifyCoverUrl: '',
            instrumentalYoutubeVideoId: '',
            instrumentalYoutubeUrl: '',
            instrumentalAudioFileName: '',
            instrumentalAudioFilePath: '',
            instrumentalOffsetSec: 0,
            instrumentalTrimStartSec: 0,
            instrumentalTrimEndSec: undefined,
            instrumentalSceneMarkers: [],
          },
        }));
        showNotification(`Audio "${file.name}" loaded successfully!`);
      } catch (err) {
        console.error(err);
      }
    }
  };

  // Clear all browser caches, audio playback, timers, and active processes (like a browser refresh)
  const clearAllCachesAndProcesses = (preserveMainMedia: boolean = false) => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    if (ytTesterPlayerRef.current) {
      ytTesterPlayerRef.current.pause();
      ytTesterPlayerRef.current.seekTo(0, true);
    }
    if (ytInstPlayerRef.current) {
      ytInstPlayerRef.current.pause();
      ytInstPlayerRef.current.seekTo(0, true);
    }
    if (instAudioRef.current) {
      instAudioRef.current.pause();
      instAudioRef.current.currentTime = 0;
    }
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
    playUntilRef.current = null;

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }

    if (!preserveMainMedia && audioUrl && audioUrl.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(audioUrl);
      } catch {
        // ignore
      }
    }
    if (instrumentalAudioUrl && instrumentalAudioUrl.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(instrumentalAudioUrl);
      } catch {
        // ignore
      }
    }

    try {
      const preservedExtractorStatus = localStorage.getItem('cokesync_extractor_status_v1');
      const preservedExtractedSessions = localStorage.getItem('cokesync_extracted_sessions_v2');
      localStorage.removeItem('karaoke_transcriber_autosave');
      localStorage.clear();
      if (preservedExtractorStatus) {
        localStorage.setItem('cokesync_extractor_status_v1', preservedExtractorStatus);
      }
      if (preservedExtractedSessions) {
        localStorage.setItem('cokesync_extracted_sessions_v2', preservedExtractedSessions);
      }
      sessionStorage.clear();
    } catch {
      // ignore storage access issues
    }
    void refreshGlobalExtractorStatus(true);

    if (typeof window !== 'undefined' && 'caches' in window) {
      window.caches
        .keys()
        .then((keys) => Promise.all(keys.map((k) => window.caches.delete(k))))
        .catch(() => {});
    }

    if (!preserveMainMedia) {
      setAudioFile(null);
      setAudioUrl(null);
      setPeaks(generateSyntheticPeaks(180));
    }
    setInstrumentalAudioFile(null);
    setInstrumentalAudioUrl(null);
    lastCommittedTimeRef.current = 0;
    setCurrentTime(0);
    setIsPlaying(false);
    setPlaybackRate(1);
    setTesterEditNonce(0);
    setIsInstrumentalMode(false);
    setIsTranscribeOpen(false);
    setIsJsonModalOpen(false);
  };

  // Immediately load IP extractor quota / cooldown status when page loads and when tab regains focus
  useEffect(() => {
    void refreshGlobalExtractorStatus(true);
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'hidden') return;
      void refreshGlobalExtractorStatus(false);
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, []);

  // Pull the latest state and playback timer from Transcriber Editor into Karaoke Tester
  const syncFromTranscriberEditorToTester = (prebuiltSnapshot?: { project: KaraokeProject; audioFile?: File }) => {
    const snapshot = prebuiltSnapshot || manualEditorRef.current?.buildCurrentProjectForTester();
    if (!snapshot) return;
    const { project: editorSnap, audioFile: editorAudioFile } = snapshot;
    pendingTesterSyncRef.current = false;
    setProject(editorSnap);
    setEditorProject(editorSnap);

    const editorTime = manualEditorRef.current?.getCurrentTime() ?? 0;
    const maxDur = editorSnap.song.duration > 0 ? editorSnap.song.duration : editorTime;
    const syncedTime = Math.max(0, Math.min(maxDur || 0, editorTime));
    lastCommittedTimeRef.current = syncedTime;
    setCurrentTime(syncedTime);
    setIsPlaying(false);
    playUntilRef.current = null;

    if (editorAudioFile) {
      if (editorAudioFile !== audioFile) {
        setAudioFile(editorAudioFile);
        const url = editorSnap.song.audioUrl || URL.createObjectURL(editorAudioFile);
        setAudioUrl(url);
        pendingAudioSeekRef.current = syncedTime;
      } else if (audioRef.current) {
        if (audioRef.current.readyState >= 1) {
          audioRef.current.currentTime = syncedTime;
          pendingAudioSeekRef.current = null;
        } else {
          pendingAudioSeekRef.current = syncedTime;
        }
      }
    } else if (editorSnap.song.audioUrl) {
      setAudioFile(null);
      if (editorSnap.song.audioUrl !== audioUrl) {
        setAudioUrl(editorSnap.song.audioUrl);
        pendingAudioSeekRef.current = syncedTime;
      } else if (audioRef.current) {
        if (audioRef.current.readyState >= 1) {
          audioRef.current.currentTime = syncedTime;
          pendingAudioSeekRef.current = null;
        } else {
          pendingAudioSeekRef.current = syncedTime;
        }
      }
    } else {
      // Switching to YouTube or no local audio: clear stale MP3 refs
      setAudioFile(null);
      setAudioUrl(null);
      pendingAudioSeekRef.current = null;
    }

    if (!editorSnap.song.instrumentalYoutubeVideoId && !instrumentalAudioUrlRef.current) {
      setIsInstrumentalMode(false);
    }
    if (editorSnap.song.youtubeVideoId && ytTesterPlayerRef.current) {
      ytTesterPlayerRef.current.seekTo(syncedTime, true);
    }
    if ((editorSnap.song.instrumentalYoutubeVideoId || instrumentalAudioUrlRef.current) && (ytInstPlayerRef.current || instAudioRef.current)) {
      const mapped = mapMainToInstrumentalTime(
        syncedTime,
        {
          offsetSec: typeof editorSnap.song.instrumentalOffsetSec === 'number' ? editorSnap.song.instrumentalOffsetSec : 0,
          trimStartSec: typeof editorSnap.song.instrumentalTrimStartSec === 'number' ? editorSnap.song.instrumentalTrimStartSec : 0,
          trimEndSec: editorSnap.song.instrumentalTrimEndSec,
          sceneMarkers: normalizeSceneMarkers(editorSnap.song.instrumentalSceneMarkers),
        },
        instAudioRef.current && Number.isFinite(instAudioRef.current.duration) ? instAudioRef.current.duration : 0,
        false
      );
      if (instrumentalAudioUrlRef.current && instAudioRef.current) {
        try {
          instAudioRef.current.currentTime = mapped.instTime;
        } catch {
          // ignore unready audio element
        }
      } else if (editorSnap.song.instrumentalYoutubeVideoId && ytInstPlayerRef.current) {
        ytInstPlayerRef.current.seekTo(mapped.instTime, true);
      }
    }
  };

  // Full clean reset matching a fresh browser reload
  const handleFullResetApp = (options?: { keepTranscribeModalOpen?: boolean }) => {
    const keepTranscribe = Boolean(options?.keepTranscribeModalOpen);
    clearAllCachesAndProcesses();
    setMissingAudioQueue([]);
    recentlyLoadedMediaWatchRef.current = null;
    recentlyLoadedInstWatchRef.current = null;
    pendingTesterSyncRef.current = false;
    const resetProject: KaraokeProject = {
      ...initialEmptyProject,
      song: {
        ...initialEmptyProject.song,
        backgroundSettings: { ...initialEmptyProject.song.backgroundSettings },
        lines: [],
      },
    };
    setProject(resetProject);
    setEditorProject(resetProject);
    setActivePageView('manual');
    if (!keepTranscribe) {
      setEditorSessionKey((prev) => prev + 1);
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    setTimeout(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }, 50);
    showNotification('All previous data, cache, and active processes have been cleanly reset!');
  };

  const handleTranscriptionSuccess = (
    newProject: KaraokeProject,
    uploadedAudioFile?: File
  ) => {
    // Calibrate all transcribed lines to guarantee strictly non-overlapping, non-duplicate MM:SS.xx timings within song duration
    const songDuration = newProject.song?.duration;
    const calibratedLines = recalculateAndCalibrateTimings(newProject.song.lines, songDuration);
    // Guarantee that every line and word has complete Romaji, Japanese, and Furigana/Ruby
    const fullyEnrichedLines = ensureCompleteLyricReadings(calibratedLines);

    const calibratedProject: KaraokeProject = {
      ...newProject,
      song: {
        ...newProject.song,
        mainVolume: 100,
        instrumentalVolume: 100,
        duration: songDuration && songDuration > 0 ? songDuration : newProject.song.duration,
        lines: fullyEnrichedLines,
      },
    };

    const hasInst = Boolean(
      calibratedProject.song.instrumentalYoutubeVideoId ||
        calibratedProject.song.instrumentalAudioFileName ||
        instrumentalAudioUrlRef.current
    );

    pendingTesterSyncRef.current = false;
    setInstVolume(100);
    instVolumeRef.current = 100;
    setIsInstrumentalMode(hasInst);
    setProject(calibratedProject);
    setEditorProject(calibratedProject);
    lastCommittedTimeRef.current = 0;
    setCurrentTime(0);
    setIsPlaying(false);
    setActivePageView('manual');
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    setTimeout(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }, 50);

    const hasNewLinkSource = Boolean(
      calibratedProject.song?.youtubeVideoId || calibratedProject.song?.spotifyTrackId
    );
    if (uploadedAudioFile) {
      if (uploadedAudioFile !== audioFile) {
        setAudioFile(uploadedAudioFile);
        const url = calibratedProject.song.audioUrl || URL.createObjectURL(uploadedAudioFile);
        setAudioUrl(url);
      }
    } else if (calibratedProject.song.audioUrl) {
      setAudioFile(null);
      if (calibratedProject.song.audioUrl !== audioUrl) {
        setAudioUrl(calibratedProject.song.audioUrl);
      }
    } else if (hasNewLinkSource) {
      setAudioFile(null);
      setAudioUrl(null);
    }

    const isManualSource = newProject.song?.id?.startsWith('manual-');
    showNotification(
      isManualSource
        ? `Manual transcript loaded! ${calibratedLines.length} lyric lines ready in Transcriber Editor.`
        : `Transcription complete! Detected ${calibratedLines.length} lyric lines in Transcriber Editor.`
    );
  };

  const checkLoadedProjectInstrumental = useCallback(
    (params: {
      projectFileName: string;
      songId?: string;
      songTitle?: string;
      artist?: string;
      expectedFileName?: string;
      expectedLocation?: string;
      instrumentalYoutubeVideoId?: string;
      instrumentalYoutubeUrl?: string;
    }) => {
      const {
        projectFileName,
        songId,
        songTitle,
        artist,
        expectedFileName = '',
        expectedLocation = '',
        instrumentalYoutubeVideoId = '',
        instrumentalYoutubeUrl = '',
      } = params;

      if (instrumentalAudioUrlRef.current) return;

      if (instrumentalYoutubeVideoId) {
        recentlyLoadedInstWatchRef.current = {
          info: {
            targetRole: 'instrumental',
            projectFileName,
            songTitle,
            artist,
            expectedFileName,
            expectedLocation:
              instrumentalYoutubeUrl || `https://www.youtube.com/watch?v=${instrumentalYoutubeVideoId}`,
            reason: 'media-load-failed',
          },
          expiresAt: Date.now() + 25000,
        };
        return;
      }

      if (!expectedFileName && !expectedLocation) {
        return;
      }

      const instMissingInfo: MissingAudioPromptInfo = {
        targetRole: 'instrumental',
        projectFileName,
        songTitle,
        artist,
        expectedFileName,
        expectedLocation,
        reason: 'missing-local-file',
      };

      if (expectedLocation) {
        void tryAutoLoadSavedLocalAudio(expectedLocation, expectedFileName).then((resolved) => {
          if (!resolved) {
            enqueueMissingAudioPrompt(instMissingInfo);
            return;
          }
          recentlyLoadedInstWatchRef.current = null;
          setInstEmbedError(null);
          setInstrumentalAudioFile(resolved.file);
          setInstrumentalAudioUrl(resolved.objectUrl);
          setIsInstrumentalMode(true);
          const patchSong = (song: KaraokeProject['song']) => ({
            ...song,
            instrumentalAudioFileName: resolved.file.name,
            instrumentalAudioFilePath: resolved.resolvedPath,
            instrumentalYoutubeVideoId: '',
            instrumentalYoutubeUrl: '',
          });
          setProject((prev) =>
            !songId || prev.song?.id === songId ? { ...prev, song: patchSong(prev.song) } : prev
          );
          setEditorProject((prev) =>
            !songId || prev.song?.id === songId ? { ...prev, song: patchSong(prev.song) } : prev
          );
          setTesterEditNonce((n) => n + 1);
          showNotification(`Instrumental audio "${resolved.file.name}" loaded from saved location!`);
        });
      } else {
        enqueueMissingAudioPrompt(instMissingInfo);
      }
    },
    [enqueueMissingAudioPrompt, showNotification]
  );

  const handleUploadProjectFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const content = event.target?.result as string;
        const result = parseAnyTranscriptOrProjectFile(content, file.name);

        if (!result) {
          showNotification(
            'Unrecognized format. Supported: .json, .json3, .srt, .vtt, .lrc, .ass/.ssa, .sbv, .ttml/.xml, .csv/.tsv, .txt'
          );
          return;
        }

        const editorMedia = manualEditorRef.current?.getActiveMainSource();
        const existingAudioFile = audioFile || editorMedia?.audioFile || null;
        const existingAudioUrl =
          audioUrl ||
          editorMedia?.audioUrl ||
          (existingAudioFile ? URL.createObjectURL(existingAudioFile) : '');
        const hasExistingOfflineAudio = Boolean(existingAudioFile || existingAudioUrl);
        const existingYtId = !hasExistingOfflineAudio
          ? project.song?.youtubeVideoId || editorMedia?.youtubeVideoId || ''
          : '';
        const existingYtUrl = !hasExistingOfflineAudio
          ? project.song?.youtubeUrl ||
            editorMedia?.youtubeUrl ||
            (existingYtId ? `https://www.youtube.com/watch?v=${existingYtId}` : '')
          : '';
        const existingSpId = !hasExistingOfflineAudio
          ? project.song?.spotifyTrackId || editorMedia?.spotifyTrackId || ''
          : '';
        const existingSpUrl = !hasExistingOfflineAudio
          ? project.song?.spotifyUrl || editorMedia?.spotifyUrl || ''
          : '';
        const existingSpCover = !hasExistingOfflineAudio
          ? project.song?.spotifyCoverUrl || editorMedia?.spotifyCoverUrl || ''
          : '';
        const hasExistingLinkSource = Boolean(!hasExistingOfflineAudio && (existingYtId || existingSpId));

        let loadedProject: KaraokeProject | null = null;
        let loadedNotice = '';
        let rawAudioLocationFromFile = '';
        let savedAudioFileNameFromFile = '';
        let savedAudioFilePathFromFile = '';
        let savedInstFileNameFromFile = '';
        let savedInstFilePathFromFile = '';

        if (result.kind === 'native-project' && result.nativeProject) {
          const parsed = result.nativeProject;
          savedAudioFilePathFromFile =
            (typeof parsed.song?.audioFilePath === 'string' ? parsed.song.audioFilePath : '') ||
            (typeof parsed.audioFilePath === 'string' ? parsed.audioFilePath : '');
          savedInstFileNameFromFile =
            (typeof parsed.song?.instrumentalAudioFileName === 'string'
              ? parsed.song.instrumentalAudioFileName
              : '') ||
            (typeof parsed.instrumentalAudioFileName === 'string'
              ? parsed.instrumentalAudioFileName
              : '');
          savedInstFilePathFromFile =
            (typeof parsed.song?.instrumentalAudioFilePath === 'string'
              ? parsed.song.instrumentalAudioFilePath
              : '') ||
            (typeof parsed.instrumentalAudioFilePath === 'string'
              ? parsed.instrumentalAudioFilePath
              : '');

          if (parsed.song?.lines && Array.isArray(parsed.song.lines)) {
            const songDuration =
              hasExistingOfflineAudio && editorMedia?.audioDuration && editorMedia.audioDuration > 0
                ? editorMedia.audioDuration
                : parsed.song?.duration;
            const calibratedLines = recalculateAndCalibrateTimings(parsed.song.lines, songDuration);
            const fullyEnriched = ensureCompleteLyricReadings(calibratedLines);
            rawAudioLocationFromFile = typeof parsed.song.audioUrl === 'string' ? parsed.song.audioUrl : '';
            savedAudioFileNameFromFile = parsed.song.audioFileName || '';
            const cleanAudioUrl = hasExistingOfflineAudio
              ? existingAudioUrl
              : typeof parsed.song.audioUrl === 'string' && parsed.song.audioUrl.startsWith('blob:')
                ? ''
                : parsed.song.audioUrl || '';
            loadedProject = {
              ...parsed,
              song: {
                ...parsed.song,
                audioUrl: cleanAudioUrl,
                audioFileName: hasExistingOfflineAudio
                  ? existingAudioFile?.name || parsed.song.audioFileName || ''
                  : parsed.song.audioFileName || '',
                audioFilePath: hasExistingOfflineAudio
                  ? getLocalFilePath(existingAudioFile) || savedAudioFilePathFromFile || ''
                  : savedAudioFilePathFromFile,
                instrumentalAudioFileName: savedInstFileNameFromFile || parsed.song.instrumentalAudioFileName || '',
                instrumentalAudioFilePath: savedInstFilePathFromFile,
                youtubeVideoId: hasExistingOfflineAudio
                  ? ''
                  : hasExistingLinkSource
                    ? existingYtId
                    : parsed.song.youtubeVideoId || '',
                youtubeUrl: hasExistingOfflineAudio
                  ? ''
                  : hasExistingLinkSource
                    ? existingYtUrl
                    : parsed.song.youtubeUrl ||
                      (parsed.song.youtubeVideoId
                        ? `https://www.youtube.com/watch?v=${parsed.song.youtubeVideoId}`
                        : ''),
                spotifyTrackId: hasExistingOfflineAudio
                  ? ''
                  : hasExistingLinkSource
                    ? existingSpId
                    : parsed.song.spotifyTrackId || '',
                spotifyUrl: hasExistingOfflineAudio
                  ? ''
                  : hasExistingLinkSource
                    ? existingSpUrl
                    : parsed.song.spotifyUrl || '',
                spotifyCoverUrl: hasExistingOfflineAudio
                  ? ''
                  : hasExistingLinkSource
                    ? existingSpCover
                    : parsed.song.spotifyCoverUrl || '',
                mainVolume: 100,
                instrumentalVolume: 100,
                duration: songDuration && songDuration > 0 ? songDuration : 180,
                lines: fullyEnriched,
              },
            };
            loadedNotice = hasExistingOfflineAudio
              ? `Project "${file.name}" loaded (${fullyEnriched.length} lines) — kept active offline song & ignored JSON YouTube link!`
              : hasExistingLinkSource
                ? `Project "${file.name}" loaded (${fullyEnriched.length} lines) — kept active link source & ignored JSON YouTube link!`
                : `Project "${file.name}" loaded (${fullyEnriched.length} lines)`;
          } else if (parsed.lyricLines && Array.isArray(parsed.lyricLines)) {
            const rawLines: KaraokeLine[] = parsed.lyricLines.map((l: any, idx: number) => ({
              id: l.id || `line-${idx}-${Date.now()}`,
              text: l.text || '',
              romanization: l.romanization || '',
              japaneseText: l.japaneseText || '',
              furigana: l.furigana || l.ruby || '',
              ruby: l.ruby || l.furigana || '',
              translation: l.translation || '',
              startTime: typeof l.startTime === 'number' ? l.startTime : 0,
              endTime: typeof l.endTime === 'number' ? l.endTime : 3,
              leadInDuration: 1.8,
              words: (l.words || []).map((w: any, wIdx: number) => ({
                id: w.id || `word-${idx}-${wIdx}-${Date.now()}`,
                text: w.text || '',
                romanization: w.romanization || '',
                japaneseText: w.japaneseText || '',
                ruby: w.ruby || w.furigana || '',
                furigana: w.furigana || w.ruby || '',
                translation: w.translation || '',
                startTime: typeof w.startTime === 'number' ? w.startTime : 0,
                endTime: typeof w.endTime === 'number' ? w.endTime : 0,
                color: w.color || 'default',
              })),
            }));
            const duration =
              hasExistingOfflineAudio && editorMedia?.audioDuration && editorMedia.audioDuration > 0
                ? editorMedia.audioDuration
                : parsed.audioDuration || 180;
            const calibrated = recalculateAndCalibrateTimings(rawLines, duration);
            const fullyEnriched = ensureCompleteLyricReadings(calibrated);
            const rawSongAudio = parsed.song?.audioUrl || parsed.audioUrl || '';
            rawAudioLocationFromFile = typeof rawSongAudio === 'string' ? rawSongAudio : '';
            savedAudioFileNameFromFile = parsed.song?.audioFileName || parsed.audioFileName || '';
            const cleanAudioUrl = hasExistingOfflineAudio
              ? existingAudioUrl
              : typeof rawSongAudio === 'string' && rawSongAudio.startsWith('blob:')
                ? ''
                : rawSongAudio;
            loadedProject = {
              ...initialEmptyProject,
              song: {
                ...initialEmptyProject.song,
                title: parsed.songTitle || file.name.replace(/\.[^/.]+$/, ''),
                artist: parsed.artist || '',
                audioUrl: cleanAudioUrl,
                audioFileName: hasExistingOfflineAudio
                  ? existingAudioFile?.name || parsed.song?.audioFileName || parsed.audioFileName || ''
                  : savedAudioFileNameFromFile,
                audioFilePath: hasExistingOfflineAudio
                  ? getLocalFilePath(existingAudioFile) || savedAudioFilePathFromFile || ''
                  : savedAudioFilePathFromFile,
                duration,
                lyricFormat: parsed.lyricFormat || 'romaji',
                youtubeVideoId: hasExistingOfflineAudio
                  ? ''
                  : hasExistingLinkSource
                    ? existingYtId
                    : parsed.song?.youtubeVideoId || parsed.youtubeVideoId || '',
                youtubeUrl: hasExistingOfflineAudio
                  ? ''
                  : hasExistingLinkSource
                    ? existingYtUrl
                    : parsed.song?.youtubeUrl || parsed.youtubeUrl || '',
                spotifyTrackId: hasExistingOfflineAudio
                  ? ''
                  : hasExistingLinkSource
                    ? existingSpId
                    : parsed.song?.spotifyTrackId || parsed.spotifyTrackId || '',
                spotifyUrl: hasExistingOfflineAudio
                  ? ''
                  : hasExistingLinkSource
                    ? existingSpUrl
                    : parsed.song?.spotifyUrl || parsed.spotifyUrl || '',
                spotifyCoverUrl: hasExistingOfflineAudio
                  ? ''
                  : hasExistingLinkSource
                    ? existingSpCover
                    : parsed.song?.spotifyCoverUrl || parsed.spotifyCoverUrl || '',
                instrumentalYoutubeVideoId:
                  parsed.song?.instrumentalYoutubeVideoId || parsed.instrumentalYoutubeVideoId || '',
                instrumentalYoutubeUrl:
                  parsed.song?.instrumentalYoutubeUrl || parsed.instrumentalYoutubeUrl || '',
                instrumentalAudioFileName: savedInstFileNameFromFile,
                instrumentalAudioFilePath: savedInstFilePathFromFile,
                instrumentalOffsetSec:
                  typeof parsed.song?.instrumentalOffsetSec === 'number'
                    ? parsed.song.instrumentalOffsetSec
                    : typeof parsed.instrumentalOffsetSec === 'number'
                      ? parsed.instrumentalOffsetSec
                      : 0,
                instrumentalTrimStartSec:
                  typeof parsed.song?.instrumentalTrimStartSec === 'number'
                    ? parsed.song.instrumentalTrimStartSec
                    : typeof parsed.instrumentalTrimStartSec === 'number'
                      ? parsed.instrumentalTrimStartSec
                      : 0,
                instrumentalTrimEndSec:
                  typeof parsed.song?.instrumentalTrimEndSec === 'number'
                    ? parsed.song.instrumentalTrimEndSec
                    : typeof parsed.instrumentalTrimEndSec === 'number'
                      ? parsed.instrumentalTrimEndSec
                      : undefined,
                instrumentalSceneMarkers: Array.isArray(parsed.song?.instrumentalSceneMarkers)
                  ? parsed.song.instrumentalSceneMarkers
                  : Array.isArray(parsed.instrumentalSceneMarkers)
                    ? parsed.instrumentalSceneMarkers
                    : [],
                mainVolume: 100,
                instrumentalVolume: 100,
                lines: fullyEnriched,
              },
            };
            loadedNotice = hasExistingOfflineAudio
              ? `Project "${file.name}" loaded (${loadedProject.song.lines.length} lines) — kept active offline song & ignored JSON YouTube link!`
              : hasExistingLinkSource
                ? `Project "${file.name}" loaded (${loadedProject.song.lines.length} lines) — kept active link source & ignored JSON YouTube link!`
                : `Project "${file.name}" loaded cleanly (${loadedProject.song.lines.length} lines)!`;
          }
        } else if (result.kind === 'third-party-transcript' && result.cues.length > 0) {
          const isRomajiDefault = project.song?.lyricFormat !== 'nihongo';
          const importedProject = parsedTranscriptToProject(result, file.name, isRomajiDefault);
          const calibratedLines = recalculateAndCalibrateTimings(
            importedProject.song.lines,
            hasExistingOfflineAudio && editorMedia?.audioDuration ? editorMedia.audioDuration : importedProject.song.duration
          );
          const fullyEnriched = ensureCompleteLyricReadings(calibratedLines);
          loadedProject = {
            ...importedProject,
            song: {
              ...importedProject.song,
              ...(hasExistingOfflineAudio
                ? {
                    audioUrl: existingAudioUrl,
                    audioFileName: existingAudioFile?.name || importedProject.song.audioFileName,
                    audioFilePath: getLocalFilePath(existingAudioFile) || '',
                    duration: editorMedia?.audioDuration || importedProject.song.duration,
                    youtubeVideoId: '',
                    youtubeUrl: '',
                    spotifyTrackId: '',
                    spotifyUrl: '',
                    spotifyCoverUrl: '',
                  }
                : hasExistingLinkSource
                  ? {
                      youtubeVideoId: existingYtId,
                      youtubeUrl: existingYtUrl,
                      spotifyTrackId: existingSpId,
                      spotifyUrl: existingSpUrl,
                      spotifyCoverUrl: existingSpCover,
                    }
                  : {
                      audioFileName: '',
                    }),
              lines: fullyEnriched,
            },
          };
          loadedNotice = `${result.formatLabel} "${file.name}" imported (${fullyEnriched.length} lines) — checking Hello! Project Wiki for member colors...`;
        }

        if (loadedProject) {
          clearAllCachesAndProcesses(hasExistingOfflineAudio);
          setMissingAudioQueue([]);
          recentlyLoadedMediaWatchRef.current = null;
          recentlyLoadedInstWatchRef.current = null;
          if (hasExistingOfflineAudio) {
            setAudioFile(existingAudioFile);
            setAudioUrl(existingAudioUrl || null);
          }
          pendingTesterSyncRef.current = false;
          setInstVolume(100);
          instVolumeRef.current = 100;
          setIsInstrumentalMode(
            Boolean(
              loadedProject.song.instrumentalYoutubeVideoId ||
                loadedProject.song.instrumentalAudioFileName ||
                instrumentalAudioUrlRef.current
            )
          );
          setProject(loadedProject);
          setEditorProject(loadedProject);
          setActivePageView('manual');
          setEditorSessionKey((prev) => prev + 1);
          window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
          setTimeout(() => {
            window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
          }, 50);
          showNotification(loadedNotice);

          const hasLoadedAudioSource = Boolean(
            hasExistingOfflineAudio ||
              hasExistingLinkSource ||
              loadedProject.song.audioUrl ||
              loadedProject.song.youtubeVideoId ||
              loadedProject.song.spotifyTrackId
          );

          if (!hasLoadedAudioSource) {
            const missingInfo: MissingAudioPromptInfo = {
              targetRole: 'main',
              projectFileName: file.name,
              songTitle: loadedProject.song.title,
              artist: loadedProject.song.artist,
              expectedFileName:
                result.kind === 'third-party-transcript'
                  ? ''
                  : savedAudioFileNameFromFile || loadedProject.song.audioFileName || '',
              expectedLocation:
                savedAudioFilePathFromFile ||
                (rawAudioLocationFromFile && !rawAudioLocationFromFile.startsWith('blob:')
                  ? rawAudioLocationFromFile
                  : rawAudioLocationFromFile || ''),
              reason:
                result.kind === 'third-party-transcript'
                  ? 'transcript-no-audio'
                  : 'missing-local-file',
            };

            const targetSongId = loadedProject.song.id;
            if (savedAudioFilePathFromFile) {
              void tryAutoLoadSavedLocalAudio(
                savedAudioFilePathFromFile,
                savedAudioFileNameFromFile || loadedProject.song.audioFileName
              ).then(async (resolved) => {
                if (!resolved) {
                  enqueueMissingAudioPrompt(missingInfo);
                  return;
                }
                try {
                  const { duration, peaks: newPeaks } = await getAudioDurationAndPeaks(resolved.file);
                  setAudioFile(resolved.file);
                  setAudioUrl(resolved.objectUrl);
                  setPeaks(newPeaks);
                  const patchSong = (song: KaraokeProject['song']) => ({
                    ...song,
                    audioUrl: resolved.objectUrl,
                    audioFileName: resolved.file.name,
                    audioFilePath: resolved.resolvedPath,
                    duration: duration > 0 ? duration : song.duration,
                  });
                  setProject((prev) =>
                    prev.song?.id === targetSongId ? { ...prev, song: patchSong(prev.song) } : prev
                  );
                  setEditorProject((prev) =>
                    prev.song?.id === targetSongId ? { ...prev, song: patchSong(prev.song) } : prev
                  );
                  manualEditorRef.current?.attachMainMediaSource({
                    audioFile: resolved.file,
                    audioUrl: resolved.objectUrl,
                    audioFileName: resolved.file.name,
                    audioFilePath: resolved.resolvedPath,
                    duration: duration > 0 ? duration : undefined,
                  });
                  showNotification(`Audio "${resolved.file.name}" loaded from saved location!`);
                } catch {
                  enqueueMissingAudioPrompt(missingInfo);
                }
              });
            } else {
              enqueueMissingAudioPrompt(missingInfo);
            }
          } else if (!hasExistingOfflineAudio && !hasExistingLinkSource) {
            recentlyLoadedMediaWatchRef.current = {
              info: {
                targetRole: 'main',
                projectFileName: file.name,
                songTitle: loadedProject.song.title,
                artist: loadedProject.song.artist,
                expectedFileName:
                  savedAudioFileNameFromFile || loadedProject.song.audioFileName || '',
                expectedLocation:
                  loadedProject.song.youtubeUrl ||
                  loadedProject.song.spotifyUrl ||
                  loadedProject.song.audioUrl ||
                  savedAudioFilePathFromFile ||
                  '',
                reason: 'media-load-failed',
              },
              expiresAt: Date.now() + 25000,
            };
          }

          if (result.kind === 'native-project') {
            checkLoadedProjectInstrumental({
              projectFileName: file.name,
              songId: loadedProject.song.id,
              songTitle: loadedProject.song.title,
              artist: loadedProject.song.artist,
              expectedFileName:
                savedInstFileNameFromFile || loadedProject.song.instrumentalAudioFileName || '',
              expectedLocation:
                savedInstFilePathFromFile || loadedProject.song.instrumentalAudioFilePath || '',
              instrumentalYoutubeVideoId: loadedProject.song.instrumentalYoutubeVideoId || '',
              instrumentalYoutubeUrl: loadedProject.song.instrumentalYoutubeUrl || '',
            });
          }

          if (result.kind === 'third-party-transcript') {
            const targetSongId = loadedProject.song.id;
            const targetProjectSnap = loadedProject;
            const hints = extractSongMetaHintsFromFileName(file.name);
            const sampleText = loadedProject.song.lines
              .slice(0, 4)
              .map((l) => l.text)
              .filter(Boolean)
              .join(' ');
            const hasJp = loadedProject.song.lines.some((l) => /[\u3040-\u30ff\u4e00-\u9faf]/.test(l.text));

            void fetchHelloProWikiColors({
              title: result.title || hints.titleHint || targetProjectSnap.song.title,
              artist: result.artist || hints.artistHint || targetProjectSnap.song.artist,
              referenceSample: sampleText,
              format: hasJp ? 'nihongo' : 'romaji',
            }).then((wikiMatch) => {
              if (!wikiMatch || !wikiMatch.hasColorCoding) return;
              const colored = applyWikiResultToKaraokeLines(targetProjectSnap.song.lines, wikiMatch);
              if (colored.coloredLineCount === 0) return;

              const applyWikiToPrev = (prev: KaraokeProject): KaraokeProject => ({
                ...prev,
                exportedAt: new Date().toISOString(),
                song: {
                  ...prev.song,
                  title: result.title || prev.song.title || wikiMatch.title,
                  artist: result.artist || prev.song.artist || wikiMatch.artist,
                  lines: colored.lines,
                },
              });
              setProject((prev) => (prev.song?.id === targetSongId ? applyWikiToPrev(prev) : prev));
              setEditorProject((prev) => (prev.song?.id === targetSongId ? applyWikiToPrev(prev) : prev));
              setTesterEditNonce((n) => n + 1);
              showNotification(
                `Wiki Fandom member colors auto-applied to ${colored.coloredLineCount} lines (${wikiMatch.title || file.name})!`
              );
            });
          }
        } else {
          showNotification('No valid lyric lines found in the selected file.');
        }
      } catch (err) {
        console.error('Failed to parse uploaded project:', err);
        showNotification('Failed to read file. Please check that the project or transcript file is valid!');
      } finally {
        if (appProjectFileInputRef.current) {
          appProjectFileInputRef.current.value = '';
        }
      }
    };
    reader.readAsText(file);
  };

  const handleLoadedMediaError = useCallback(
    (detail: { kind: 'audio' | 'youtube'; errorCode?: number; role?: 'main' | 'instrumental' }) => {
      const role = detail.role === 'instrumental' ? 'instrumental' : 'main';
      if (role === 'instrumental') {
        const instWatch = recentlyLoadedInstWatchRef.current;
        const activeInstFallback: MissingAudioPromptInfo | null =
          instWatch && Date.now() <= instWatch.expiresAt
            ? instWatch.info
            : project.song?.instrumentalAudioFileName ||
                project.song?.instrumentalAudioFilePath ||
                project.song?.instrumentalYoutubeVideoId
              ? {
                  targetRole: 'instrumental',
                  songTitle: project.song.title,
                  artist: project.song.artist,
                  expectedFileName: project.song.instrumentalAudioFileName || '',
                  expectedLocation:
                    project.song.instrumentalAudioFilePath ||
                    project.song.instrumentalYoutubeUrl ||
                    (project.song.instrumentalYoutubeVideoId
                      ? `https://www.youtube.com/watch?v=${project.song.instrumentalYoutubeVideoId}`
                      : ''),
                  reason: 'media-load-failed',
                }
              : null;
        if (!activeInstFallback) return;
        recentlyLoadedInstWatchRef.current = null;
        const errorDetail =
          detail.kind === 'youtube'
            ? detail.errorCode === 101 || detail.errorCode === 150
              ? `The saved instrumental YouTube video blocks embedding (Error ${detail.errorCode}). Choose a local instrumental file or enter another URL.`
              : `The saved instrumental YouTube video failed to load (Error ${detail.errorCode || 'unavailable'}). Choose a local instrumental file or enter another URL.`
            : 'The saved instrumental audio failed to load or cannot be played. Choose a local instrumental file or enter a working URL.';
        enqueueMissingAudioPrompt({
          ...activeInstFallback,
          targetRole: 'instrumental',
          reason: 'media-load-failed',
          errorDetail,
        });
        return;
      }

      const watch = recentlyLoadedMediaWatchRef.current;
      if (!watch || Date.now() > watch.expiresAt) return;
      recentlyLoadedMediaWatchRef.current = null;
      const errorDetail =
        detail.kind === 'youtube'
          ? detail.errorCode === 101 || detail.errorCode === 150
            ? `The saved YouTube video blocks embedding (Error ${detail.errorCode}). Choose a local audio file or enter another URL.`
            : `The saved YouTube video failed to load (Error ${detail.errorCode || 'unavailable'}). Choose a local audio file or enter another URL.`
          : 'The saved audio URL failed to load or cannot be streamed. Choose a local song file or enter a working URL.';
      enqueueMissingAudioPrompt({
        ...watch.info,
        targetRole: 'main',
        reason: 'media-load-failed',
        errorDetail,
      });
    },
    [enqueueMissingAudioPrompt, project.song]
  );

  const handleMissingAudioFileSelected = async (file: File) => {
    const activeTargetRole = missingAudioPrompt?.targetRole === 'instrumental' ? 'instrumental' : 'main';

    if (activeTargetRole === 'instrumental') {
      ytInstPlayerRef.current?.pause();
      instAudioRef.current?.pause();
      if (instrumentalAudioUrl && instrumentalAudioUrl.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(instrumentalAudioUrl);
        } catch {
          // ignore
        }
      }
      const nextUrl = URL.createObjectURL(file);
      const localPath = getLocalFilePath(file);
      recentlyLoadedInstWatchRef.current = null;
      setInstEmbedError(null);
      setInstrumentalAudioFile(file);
      setInstrumentalAudioUrl(nextUrl);
      setIsInstrumentalMode(true);

      const patchSong = (song: KaraokeProject['song']): KaraokeProject['song'] => ({
        ...song,
        instrumentalAudioFileName: file.name,
        instrumentalAudioFilePath: localPath || '',
        instrumentalYoutubeVideoId: '',
        instrumentalYoutubeUrl: '',
      });

      setProject((prev) => ({ ...prev, song: patchSong(prev.song) }));
      setEditorProject((prev) => ({ ...prev, song: patchSong(prev.song) }));
      setTesterEditNonce((n) => n + 1);
      dismissCurrentMissingAudioPrompt();
      showNotification(`Instrumental audio "${file.name}" attached to project!`);
      return;
    }

    ytTesterPlayerRef.current?.pause();
    ytInstPlayerRef.current?.pause();
    instAudioRef.current?.pause();
    if (audioUrl && audioUrl.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(audioUrl);
      } catch {
        // ignore
      }
    }

    const nextUrl = URL.createObjectURL(file);
    const localPath = getLocalFilePath(file);
    recentlyLoadedMediaWatchRef.current = null;
    setAudioFile(file);
    setAudioUrl(nextUrl);

    let extractedDuration = 0;
    try {
      const { duration, peaks: newPeaks } = await getAudioDurationAndPeaks(file);
      extractedDuration = duration;
      setPeaks(newPeaks);
    } catch {
      // Allow playback even if Web Audio peak extraction fails for unusual codecs
    }

    const patchSong = (song: KaraokeProject['song']): KaraokeProject['song'] => ({
      ...song,
      title: song.title || file.name.replace(/\.[^/.]+$/, ''),
      audioUrl: nextUrl,
      audioFileName: file.name,
      audioFilePath: localPath || '',
      duration: extractedDuration > 0 ? extractedDuration : song.duration,
      youtubeVideoId: '',
      youtubeUrl: '',
      spotifyTrackId: '',
      spotifyUrl: '',
      spotifyCoverUrl: '',
    });

    setProject((prev) => ({ ...prev, song: patchSong(prev.song) }));
    setEditorProject((prev) => ({ ...prev, song: patchSong(prev.song) }));
    manualEditorRef.current?.attachMainMediaSource({
      audioFile: file,
      audioUrl: nextUrl,
      audioFileName: file.name,
      audioFilePath: localPath || '',
      duration: extractedDuration > 0 ? extractedDuration : undefined,
    });
    dismissCurrentMissingAudioPrompt();
    showNotification(`Audio "${file.name}" attached to project!`);
  };

  const handleMissingMediaUrlSelected = async (payload: SelectedMediaUrlPayload) => {
    const activeTargetRole = missingAudioPrompt?.targetRole === 'instrumental' ? 'instrumental' : 'main';

    if (activeTargetRole === 'instrumental') {
      ytInstPlayerRef.current?.pause();
      instAudioRef.current?.pause();
      if (instrumentalAudioUrl && instrumentalAudioUrl.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(instrumentalAudioUrl);
        } catch {
          // ignore
        }
      }
      recentlyLoadedInstWatchRef.current = null;
      setInstEmbedError(null);
      setInstrumentalAudioFile(null);

      if (payload.kind === 'direct-audio') {
        const derivedName = extractFileNameFromUrl(payload.url) || payload.url;
        setInstrumentalAudioUrl(payload.url);
        setIsInstrumentalMode(true);
        const patchSong = (song: KaraokeProject['song']): KaraokeProject['song'] => ({
          ...song,
          instrumentalAudioFileName: derivedName,
          instrumentalAudioFilePath: '',
          instrumentalYoutubeVideoId: '',
          instrumentalYoutubeUrl: '',
        });
        setProject((prev) => ({ ...prev, song: patchSong(prev.song) }));
        setEditorProject((prev) => ({ ...prev, song: patchSong(prev.song) }));
        setTesterEditNonce((n) => n + 1);
        dismissCurrentMissingAudioPrompt();
        showNotification(`Instrumental audio URL attached: ${derivedName}`);
        return;
      }

      const nextInstAudioUrl = payload.audioPreviewUrl || '';
      setInstrumentalAudioUrl(nextInstAudioUrl || null);
      setIsInstrumentalMode(Boolean(payload.youtubeVideoId || nextInstAudioUrl));
      const patchSong = (song: KaraokeProject['song']): KaraokeProject['song'] => ({
        ...song,
        instrumentalAudioFileName: nextInstAudioUrl ? payload.title || 'Instrumental Track' : '',
        instrumentalAudioFilePath: '',
        instrumentalYoutubeVideoId: payload.youtubeVideoId || '',
        instrumentalYoutubeUrl: payload.youtubeUrl || payload.spotifyUrl || '',
      });
      setProject((prev) => ({ ...prev, song: patchSong(prev.song) }));
      setEditorProject((prev) => ({ ...prev, song: patchSong(prev.song) }));
      setTesterEditNonce((n) => n + 1);
      dismissCurrentMissingAudioPrompt();
      showNotification(
        payload.kind === 'spotify'
          ? `Instrumental Spotify track attached: ${payload.title || payload.spotifyTrackId}`
          : `Instrumental YouTube video attached (${payload.youtubeVideoId})`
      );
      return;
    }

    ytTesterPlayerRef.current?.pause();
    ytInstPlayerRef.current?.pause();
    instAudioRef.current?.pause();
    if (audioUrl && audioUrl.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(audioUrl);
      } catch {
        // ignore
      }
    }

    recentlyLoadedMediaWatchRef.current = null;
    setAudioFile(null);

    if (payload.kind === 'direct-audio') {
      const derivedName = extractFileNameFromUrl(payload.url) || payload.url;
      setAudioUrl(payload.url);
      const patchSong = (song: KaraokeProject['song']): KaraokeProject['song'] => ({
        ...song,
        audioUrl: payload.url,
        audioFileName: derivedName,
        audioFilePath: '',
        youtubeVideoId: '',
        youtubeUrl: '',
        spotifyTrackId: '',
        spotifyUrl: '',
        spotifyCoverUrl: '',
      });
      setProject((prev) => ({ ...prev, song: patchSong(prev.song) }));
      setEditorProject((prev) => ({ ...prev, song: patchSong(prev.song) }));
      manualEditorRef.current?.attachMainMediaSource({
        audioUrl: payload.url,
        audioFileName: derivedName,
      });
      dismissCurrentMissingAudioPrompt();
      showNotification(`Audio URL attached: ${derivedName}`);
      return;
    }

    const nextAudioUrl = payload.audioPreviewUrl || '';
    setAudioUrl(nextAudioUrl || null);
    const patchSong = (song: KaraokeProject['song']): KaraokeProject['song'] => ({
      ...song,
      title: song.title || payload.title || song.title,
      artist: song.artist || payload.artist || song.artist,
      audioUrl: nextAudioUrl,
      audioFileName: '',
      audioFilePath: '',
      youtubeVideoId: payload.youtubeVideoId || '',
      youtubeUrl: payload.youtubeUrl || '',
      spotifyTrackId: payload.spotifyTrackId || '',
      spotifyUrl: payload.spotifyUrl || '',
      spotifyCoverUrl: payload.spotifyCoverUrl || '',
      duration:
        typeof payload.duration === 'number' && payload.duration > 0
          ? payload.duration
          : song.duration,
    });
    setProject((prev) => ({ ...prev, song: patchSong(prev.song) }));
    setEditorProject((prev) => ({ ...prev, song: patchSong(prev.song) }));
    manualEditorRef.current?.attachMainMediaSource({
      audioUrl: nextAudioUrl,
      youtubeVideoId: payload.youtubeVideoId || '',
      youtubeUrl: payload.youtubeUrl || '',
      spotifyTrackId: payload.spotifyTrackId || '',
      spotifyUrl: payload.spotifyUrl || '',
      spotifyCoverUrl: payload.spotifyCoverUrl || '',
      duration: payload.duration,
      title: payload.title,
      artist: payload.artist,
    });
    dismissCurrentMissingAudioPrompt();
    showNotification(
      payload.kind === 'spotify'
        ? `Spotify song attached: ${payload.title || payload.spotifyTrackId}`
        : `YouTube video attached (${payload.youtubeVideoId})`
    );
  };

  const handleUpdateLines = useCallback((newLines: KaraokeLine[]) => {
    pendingTesterSyncRef.current = true;
    setProject((prev) => ({
      ...prev,
      exportedAt: new Date().toISOString(),
      song: {
        ...prev.song,
        lines: newLines,
      },
    }));
  }, []);

  const handleChangeTheme = (theme: string) => {
    setProject((prev) => ({
      ...prev,
      song: {
        ...prev.song,
        theme,
        backgroundSettings: { ...prev.song.backgroundSettings, type: theme },
      },
    }));
  };

  const handleChangeWipeColor = (wipeColor: string) => {
    setProject((prev) => ({
      ...prev,
      song: {
        ...prev.song,
        wipeColor,
      },
    }));
  };

  const handleChangeLyricFormat = useCallback((lyricFormat: string) => {
    pendingTesterSyncRef.current = true;
    setProject((prev) => {
      const isRomaji = lyricFormat === 'romaji';
      const updatedLines = (prev.song.lines || []).map((l) => {
        const lRomaji = l.romanization || l.text || '';
        const lJap = l.japaneseText || l.text || '';
        const lText = isRomaji ? (lRomaji || l.text) : (lJap || l.text || lRomaji);
        return {
          ...l,
          text: lText,
          words: (l.words || []).map((w) => {
            const wRomaji = w.romanization || w.text || '';
            const wJap = w.japaneseText || w.text || '';
            const wText = isRomaji ? (wRomaji || w.text) : (wJap || w.text || wRomaji);
            return {
              ...w,
              text: wText,
            };
          }),
        };
      });

      return {
        ...prev,
        exportedAt: new Date().toISOString(),
        song: {
          ...prev.song,
          lyricFormat,
          lines: updatedLines,
        },
      };
    });
  }, []);

  const handleUpdateTranslationLanguage = useCallback((lang: string) => {
    pendingTesterSyncRef.current = true;
    setProject((prev) => ({
      ...prev,
      exportedAt: new Date().toISOString(),
      song: {
        ...prev.song,
        translationLanguage: lang,
      },
    }));
  }, []);

  const handleTranscriptionSuccessRef = useRef(handleTranscriptionSuccess);
  handleTranscriptionSuccessRef.current = handleTranscriptionSuccess;
  const stableOnTranscriptionSuccess = useCallback(
    (newProject: KaraokeProject, uploadedAudioFile?: File) => {
      handleTranscriptionSuccessRef.current(newProject, uploadedAudioFile);
    },
    []
  );

  const handleFullResetRef = useRef(handleFullResetApp);
  handleFullResetRef.current = handleFullResetApp;
  const stableOnResetApp = useCallback((options?: { keepTranscribeModalOpen?: boolean }) => {
    handleFullResetRef.current(options);
  }, []);

  const syncToTesterRef = useRef(syncFromTranscriberEditorToTester);
  syncToTesterRef.current = syncFromTranscriberEditorToTester;
  const stableOnBackToStudio = useCallback((prebuiltSnapshot?: { project: KaraokeProject; audioFile?: File }) => {
    manualEditorRef.current?.pausePlayback();
    syncToTesterRef.current(prebuiltSnapshot);
    setActivePageView('studio');
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    setTimeout(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }, 50);
  }, []);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col font-['Plus_Jakarta_Sans',sans-serif] selection:bg-pink-500 selection:text-white">
      {/* Hidden audio element */}
      {audioUrl && (
        <audio
          ref={audioRef}
          src={audioUrl}
          onLoadedMetadata={() => {
            recentlyLoadedMediaWatchRef.current = null;
            if (audioRef.current && pendingAudioSeekRef.current !== null) {
              const target = pendingAudioSeekRef.current;
              pendingAudioSeekRef.current = null;
              audioRef.current.currentTime = target;
            }
          }}
          onError={() => {
            setIsPlaying(false);
            playUntilRef.current = null;
            handleLoadedMediaError({ kind: 'audio' });
          }}
          onEnded={() => {
            setIsPlaying(false);
            playUntilRef.current = null;
          }}
          onTimeUpdate={() => {
            if (audioRef.current && playUntilRef.current !== null && audioRef.current.currentTime >= playUntilRef.current) {
              const stopPoint = playUntilRef.current;
              playUntilRef.current = null;
              audioRef.current.pause();
              audioRef.current.currentTime = stopPoint;
              ytInstPlayerRef.current?.pause();
              instAudioRef.current?.pause();
              lastCommittedTimeRef.current = stopPoint;
              setCurrentTime(stopPoint);
              setIsPlaying(false);
            }
          }}
          className="hidden"
        />
      )}

      {/* Hidden local audio element for Instrumental / Off-Vocal uploaded file */}
      {instrumentalAudioUrl && (
        <audio
          ref={instAudioRef}
          src={instrumentalAudioUrl}
          onLoadedMetadata={() => {
            recentlyLoadedInstWatchRef.current = null;
            if (hasInstrumentalRef.current) {
              syncInstToMainTime(lastCommittedTimeRef.current, isPlayingRef.current, true);
            }
          }}
          onError={() => {
            handleLoadedMediaError({ kind: 'audio', role: 'instrumental' });
          }}
          onEnded={() => {
            if (instAudioRef.current) instAudioRef.current.pause();
          }}
          className="hidden"
        />
      )}

      {/* Hidden file input for attaching audio */}
      <input
        ref={audioUploadInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg"
        onChange={handleAudioFileAttach}
        className="hidden"
      />

      {/* Top Navigation */}
      <header className="sticky top-0 z-40 bg-zinc-950/95 border-b border-zinc-800/80 px-4 sm:px-6 py-3">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-3">
          {/* Logo Brand Home Link (Left-click refreshes/returns to Home, right-click shows link options) */}
          <a
            href="/"
            className="flex items-center gap-3 group transition-transform active:scale-95 cursor-pointer select-none"
            title="Home"
          >
            <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-pink-500 via-rose-500 to-amber-400 flex items-center justify-center text-white shadow-lg shadow-pink-500/20 group-hover:scale-105 group-hover:shadow-pink-500/40 transition-all">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h1 className="font-extrabold text-base tracking-tight text-white group-hover:text-pink-300 transition-colors">
                cokelyrics sync
              </h1>
              <p className="text-[11px] text-zinc-400 group-hover:text-zinc-300 transition-colors">
                song transcriber
              </p>
            </div>
          </a>

          {/* Navigation Page View Tabs: Transcriber Editor · Karaoke Tester · Instrumental */}
          <div className="flex items-center gap-1.5 bg-zinc-900 border border-zinc-800 p-1 rounded-2xl shadow-inner">
            <button
              type="button"
              onClick={() => {
                if (activePageView !== 'manual') {
                  ytTesterPlayerRef.current?.pause();
                  ytInstPlayerRef.current?.pause();
                  instAudioRef.current?.pause();
                  if (audioRef.current) audioRef.current.pause();
                  setIsPlaying(false);
                  playUntilRef.current = null;
                  if (pendingTesterSyncRef.current) {
                    pendingTesterSyncRef.current = false;
                    setEditorProject(project);
                    setTesterEditNonce((n) => n + 1);
                  }
                  manualEditorRef.current?.seekToTime(lastCommittedTimeRef.current);
                  setActivePageView('manual');
                }
              }}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-xl flex items-center gap-2 transition whitespace-nowrap shrink-0 cursor-pointer ${
                activePageView === 'manual'
                  ? 'bg-zinc-800 text-rose-300 shadow-sm border border-rose-500/30'
                  : 'text-zinc-400 hover:text-rose-300'
              }`}
            >
              <Sliders className="w-3.5 h-3.5 text-rose-400" />
              <span>Transcriber Editor</span>
            </button>

            <button
              type="button"
              onClick={() => {
                if (activePageView === 'manual') {
                  manualEditorRef.current?.pausePlayback();
                  syncFromTranscriberEditorToTester();
                }
                setActivePageView('studio');
                window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
              }}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-xl flex items-center gap-2 transition whitespace-nowrap shrink-0 cursor-pointer ${
                activePageView === 'studio'
                  ? 'bg-zinc-800 text-pink-300 shadow-sm border border-pink-500/30'
                  : 'text-zinc-400 hover:text-pink-300'
              }`}
            >
              <Music className="w-3.5 h-3.5 text-pink-400" />
              <span>Karaoke Tester</span>
            </button>

            <button
              type="button"
              onClick={() => {
                ytTesterPlayerRef.current?.pause();
                ytInstPlayerRef.current?.pause();
                instAudioRef.current?.pause();
                if (audioRef.current) audioRef.current.pause();
                setIsPlaying(false);
                playUntilRef.current = null;
                if (activePageView === 'manual') {
                  manualEditorRef.current?.pausePlayback();
                  syncFromTranscriberEditorToTester();
                }
                setActivePageView('instrumental');
                window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
              }}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-xl flex items-center gap-2 transition whitespace-nowrap shrink-0 cursor-pointer ${
                activePageView === 'instrumental'
                  ? 'bg-zinc-800 text-emerald-300 shadow-sm border border-emerald-500/30'
                  : 'text-zinc-400 hover:text-emerald-300'
              }`}
            >
              <MicOff className="w-3.5 h-3.5 text-emerald-400" />
              <span>Instrumental</span>
            </button>
          </div>

          {/* Action buttons: Load Project & Save Project (Unified for all tabs) */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Hidden file input for Load Project & 3rd-party transcripts */}
            <input
              type="file"
              ref={appProjectFileInputRef}
              accept={THIRD_PARTY_IMPORT_ACCEPT}
              onChange={handleUploadProjectFile}
              className="hidden"
            />

            <button
              onClick={() => appProjectFileInputRef.current?.click()}
              className="px-3 py-1.5 text-xs font-semibold text-zinc-200 bg-zinc-800 hover:bg-zinc-700 hover:text-white border border-zinc-700 hover:border-pink-500/50 rounded-xl flex items-center gap-1.5 transition active:scale-95 shadow-sm cursor-pointer"
              title="Load project or 3rd-party transcript (.json, .vtt, .srt, .lrc, .ass, .sbv, .xml, .csv, .tsv, .txt)"
            >
              <FolderOpen className="w-3.5 h-3.5 text-pink-400" />
              <span>Load Project</span>
            </button>

            <button
              onClick={() => {
                if (activePageView === 'manual') {
                  syncFromTranscriberEditorToTester();
                }
                setIsJsonModalOpen(true);
              }}
              className="px-3 py-1.5 text-xs font-semibold text-zinc-200 bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 rounded-xl flex items-center gap-1.5 transition active:scale-95 shadow-sm cursor-pointer"
              title="Save project (.json / .srt / .lrc / .txt)"
            >
              <Save className="w-3.5 h-3.5 text-pink-400" />
              <span>Save Project</span>
            </button>
          </div>
        </div>
      </header>

      {/* Floating toast notification */}
      {notification && (
        <div className="fixed bottom-6 right-6 z-50 p-3.5 bg-zinc-900 border border-pink-500/40 text-zinc-100 rounded-xl shadow-lg flex items-center gap-2.5 text-xs font-medium animate-bounce">
          <CheckCircle2 className="w-4 h-4 text-pink-400 shrink-0" />
          <span>{notification}</span>
        </div>
      )}

      {/* Main Content Workspace - Tabs are preserved in DOM so user work is never lost */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto p-4 sm:p-6 space-y-6">
        {/* Tab 1: Karaoke Tester (only mounted when active so background editing stays instant) */}
        {activePageView === 'studio' && (
          <div className="space-y-6">
            {/* Active Song Banner & Compact Audio Controller */}
            <div className="sticky top-[61px] z-20 relative bg-zinc-950 border border-zinc-800/80 rounded-2xl px-4 sm:px-5 pt-2.5 pb-4 sm:pt-3 sm:pb-4 space-y-3 overflow-hidden">
              {/* Song Details & Small Synchronized YouTube Video */}
              <div className="flex flex-wrap sm:flex-nowrap items-start justify-start gap-3 sm:gap-4 min-w-0">
                <div className="flex items-start gap-3 min-w-0 max-w-full pt-1">
                  <div className="w-10 h-10 rounded-xl bg-pink-500/10 border border-pink-500/30 flex items-center justify-center text-pink-400 shrink-0">
                    <Music className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="font-extrabold text-sm text-zinc-100 tracking-tight truncate">
                        {project.song.title || 'No song selected'}
                      </h2>
                      {!project.song.title && (
                        <button
                          type="button"
                          onClick={() => {
                            setActivePageView('manual');
                            window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
                          }}
                          className="text-[11px] font-mono text-pink-300/90 bg-pink-950/40 hover:bg-pink-950/70 border border-pink-500/30 hover:border-pink-400/50 px-2 py-0.5 rounded-lg flex items-center gap-1.5 shrink-0 cursor-pointer"
                          title="Open Transcriber Editor to add a song"
                        >
                          <span className="w-1.5 h-1.5 rounded-full bg-pink-400 animate-ping" />
                          <span>add song in transcriber editor</span>
                        </button>
                      )}
                      {project.song.artist && (
                        <span className="text-xs text-pink-300 font-medium bg-pink-950/40 px-2 py-0.5 rounded-full border border-pink-500/20">
                          {project.song.artist}
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-zinc-400 font-mono flex flex-wrap items-center gap-2 mt-1">
                      <span>
                        {project.song.spotifyTrackId
                          ? `Spotify: ${project.song.title || project.song.spotifyTrackId}`
                          : isYouTubeMode
                            ? `YouTube: ${youtubeVideoId}`
                            : `File: ${project.song.audioFileName || 'No audio file'}`}
                      </span>
                      <span>•</span>
                      <span>Duration: {formatSeconds(songDuration)}</span>
                      <span>•</span>
                      <span>Format: {project.song.lyricFormat}</span>
                    </p>
                  </div>
                </div>

                {(isYouTubeMode || hasInstrumental) && (
                  <div className="flex items-start gap-2.5 shrink-0 -mt-0.5 self-start">
                    {isYouTubeMode && (
                      <div className="relative w-36 sm:w-44 aspect-video shrink-0">
                        <YouTubeMiniPlayer
                          ref={ytTesterPlayerRef}
                          videoId={youtubeVideoId}
                          initialTime={currentTime}
                          muted={isNoVocalActive}
                          volume={100}
                          onTimeUpdate={handleTesterMediaTimeUpdate}
                          onPlayStateChange={(playing) => {
                            if (!playing) playUntilRef.current = null;
                            setIsPlaying(playing);
                          }}
                          onEnded={() => {
                            playUntilRef.current = null;
                            ytInstPlayerRef.current?.pause();
                            instAudioRef.current?.pause();
                            setIsPlaying(false);
                          }}
                          onReady={() => {
                            recentlyLoadedMediaWatchRef.current = null;
                          }}
                          onError={(code) => {
                            playUntilRef.current = null;
                            setIsPlaying(false);
                            handleLoadedMediaError({ kind: 'youtube', errorCode: code });
                          }}
                          onDurationChange={(dur) => {
                            if (dur > 0) {
                              pendingTesterSyncRef.current = true;
                              setProject((prev) => ({
                                ...prev,
                                song: {
                                  ...prev.song,
                                  duration: prev.song.duration > 0 ? prev.song.duration : dur,
                                },
                              }));
                            }
                          }}
                          className={`w-full h-full ${isNoVocalActive ? 'border-zinc-800 opacity-90' : 'border-red-500/30'}`}
                        />
                        {hasInstrumental && (
                          <span className="pointer-events-none absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[9px] font-mono font-bold text-zinc-200 border border-zinc-700/80">
                            {isNoVocalActive ? 'MV (Muted)' : 'MV (Vocal)'}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Visible compact synchronized Off-Vocal player powered by Instrumental tab config */}
                    {hasInstrumental && instrumentalAudioUrl ? (
                      <div
                        className={`relative w-32 sm:w-36 aspect-video rounded-xl border bg-zinc-900/90 p-2 flex flex-col justify-between shrink-0 transition ${
                          isNoVocalActive
                            ? 'border-emerald-500/70 ring-1 ring-emerald-500/30'
                            : 'border-zinc-800 opacity-70'
                        }`}
                      >
                        <span
                          className={`self-start px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border ${
                            isNoVocalActive
                              ? 'bg-emerald-950/90 text-emerald-300 border-emerald-500/50'
                              : 'bg-black/75 text-zinc-400 border-zinc-700/80'
                          }`}
                        >
                          {isNoVocalActive ? 'OFF VOCAL' : 'Inst Standby'}
                        </span>
                        <span className="text-[10px] font-mono text-zinc-300 truncate">
                          {project.song.instrumentalAudioFileName || instrumentalAudioFile?.name || 'Local Audio'}
                        </span>
                      </div>
                    ) : hasInstrumental && instrumentalVideoId ? (
                      <div className="relative w-32 sm:w-36 aspect-video shrink-0">
                        <YouTubeMiniPlayer
                          ref={ytInstPlayerRef}
                          videoId={instrumentalVideoId}
                          initialTime={
                            mapMainToInstrumentalTime(
                              currentTime,
                              {
                                offsetSec: instrumentalOffsetSec,
                                trimStartSec: instrumentalTrimStartSec,
                                trimEndSec: instrumentalTrimEndSec,
                                sceneMarkers: instrumentalSceneMarkers,
                              },
                              0,
                              false
                            ).instTime
                          }
                          muted={!isNoVocalActive}
                          volume={instVolume}
                          onReady={() => {
                            recentlyLoadedInstWatchRef.current = null;
                            setInstEmbedError(null);
                            syncInstToMainTime(
                              lastCommittedTimeRef.current,
                              isPlayingRef.current,
                              isPlayingRef.current
                            );
                          }}
                          onError={(code) => {
                            setInstEmbedError(code);
                            handleLoadedMediaError({ kind: 'youtube', errorCode: code, role: 'instrumental' });
                          }}
                          className={`w-full h-full transition ${
                            isNoVocalActive
                              ? 'border-emerald-500/70 ring-1 ring-emerald-500/30 shadow-emerald-950/50'
                              : 'border-zinc-800 opacity-55 hover:opacity-90'
                          }`}
                        />
                        <span
                          className={`pointer-events-none absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border ${
                            isNoVocalActive
                              ? 'bg-emerald-950/90 text-emerald-300 border-emerald-500/50'
                              : 'bg-black/75 text-zinc-400 border-zinc-700/80'
                          }`}
                        >
                          {isNoVocalActive ? 'OFF VOCAL' : 'Inst Standby'}
                        </span>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>

              {/* Timeline player (Scrubber bar) */}
              <div className="flex items-center gap-3 pt-1">
                <input
                  type="range"
                  min={0}
                  max={songDuration || 1}
                  step={0.1}
                  value={currentTime}
                  onChange={(e) => handleSeek(parseFloat(e.target.value))}
                  className="w-full h-2 bg-zinc-800/80 rounded-lg appearance-none cursor-pointer accent-pink-500 hover:bg-zinc-700"
                  title={`Position: ${formatSeconds(currentTime)}`}
                />
              </div>

              {/* Compact Audio Playback Controls - Positioned below the timeline player */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-0.5">
                <div className="flex items-center gap-2 bg-black/75 border border-zinc-800/90 rounded-xl px-3 py-1.5">
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    className="w-8 h-8 rounded-lg bg-pink-600 hover:bg-pink-500 text-white flex items-center justify-center cursor-pointer"
                    title={isPlaying ? 'Pause Audio' : 'Play Audio'}
                  >
                    {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSeek(0)}
                    className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 cursor-pointer"
                    title="Replay from Beginning"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>

                  {/* Time display */}
                  <div className="font-mono text-xs text-zinc-300 px-1.5">
                    <span className="text-zinc-100 font-bold">{formatSeconds(currentTime)}</span>
                    <span className="text-zinc-500 mx-1">/</span>
                    <span className="text-zinc-400">{formatSeconds(songDuration)}</span>
                  </div>

                  {/* Playback speed */}
                  <div className="flex items-center gap-1 border-l border-zinc-800 pl-2">
                    {[0.75, 1, 1.25].map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => {
                          setPlaybackRate(rate);
                          playbackRateRef.current = rate;
                          if (audioRef.current) audioRef.current.playbackRate = rate;
                          if (isYouTubeMode && ytTesterPlayerRef.current) {
                            ytTesterPlayerRef.current.setPlaybackRate(rate);
                          }
                          if (hasInstrumental && ytInstPlayerRef.current) {
                            ytInstPlayerRef.current.setPlaybackRate(rate);
                          }
                          if (hasInstrumental && instAudioRef.current) {
                            instAudioRef.current.playbackRate = rate;
                          }
                        }}
                        className={`px-1.5 py-0.5 text-[11px] font-mono rounded cursor-pointer ${
                          playbackRate === rate
                            ? 'bg-zinc-800 text-pink-400 font-bold border border-pink-500/30'
                            : 'text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        {rate}x
                      </button>
                    ))}
                  </div>
                </div>

                {/* Vocal ON / OFF Vocal Toggle powered by Instrumental tab */}
                <div className="flex flex-wrap items-center gap-2">
                  {(isYouTubeMode || audioUrl) && (
                    hasInstrumental ? (
                      <div className="flex flex-wrap items-center gap-1.5 bg-zinc-900/90 border border-zinc-800 rounded-xl px-2 py-1">
                        <button
                          type="button"
                          onClick={() => {
                            const nextMode = !isInstrumentalMode;
                            const nextActive = nextMode && hasInstrumental;
                            isNoVocalActiveRef.current = nextActive;
                            setIsInstrumentalMode(nextMode);
                            if (nextActive) {
                              if (audioRef.current) audioRef.current.muted = true;
                              ytTesterPlayerRef.current?.mute();
                              ytInstPlayerRef.current?.unMute();
                              ytInstPlayerRef.current?.setVolume(instVolumeRef.current);
                              lastInstSyncAttemptRef.current = Date.now();
                              syncInstToMainTime(lastCommittedTimeRef.current, isPlayingRef.current, true, true);
                            } else {
                              ytInstPlayerRef.current?.mute();
                              ytInstPlayerRef.current?.pause();
                              if (instAudioRef.current) {
                                instAudioRef.current.muted = true;
                                instAudioRef.current.pause();
                              }
                              if (audioRef.current) audioRef.current.muted = false;
                              ytTesterPlayerRef.current?.unMute();
                              ytTesterPlayerRef.current?.setVolume(100);
                            }
                          }}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer ${
                            isNoVocalActive
                              ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-500/25'
                              : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
                          }`}
                          title={
                            isNoVocalActive
                              ? 'Off Vocal active (plays Instrumental tab track with trim & scene markers). Click for Vocal ON.'
                              : 'Vocal ON active. Click to switch to Off Vocal (Instrumental tab).'
                          }
                        >
                          {isNoVocalActive ? (
                            <>
                              <MicOff className="w-3.5 h-3.5" />
                              <span>Off Vocal</span>
                            </>
                          ) : (
                            <>
                              <Mic className="w-3.5 h-3.5 text-pink-400" />
                              <span>Vocal: ON</span>
                            </>
                          )}
                        </button>

                        {isNoVocalActive && (
                          <div
                            className="flex items-center gap-1 border-l border-zinc-800 pl-1.5"
                            title={`Instrumental Volume: ${instVolume}%`}
                          >
                            <Volume2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <input
                              type="range"
                              min={0}
                              max={100}
                              step={5}
                              value={instVolume}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                setInstVolume(v);
                                instVolumeRef.current = v;
                                ytInstPlayerRef.current?.unMute();
                                ytInstPlayerRef.current?.setVolume(v);
                                if (instAudioRef.current) {
                                  instAudioRef.current.muted = false;
                                  instAudioRef.current.volume = Math.max(0, Math.min(1, v / 100));
                                }
                              }}
                              className="w-14 h-1.5 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-emerald-400"
                            />
                          </div>
                        )}

                        {instEmbedError !== null && !instrumentalAudioUrl && (
                          <button
                            type="button"
                            onClick={() => {
                              ytTesterPlayerRef.current?.pause();
                              ytInstPlayerRef.current?.pause();
                              instAudioRef.current?.pause();
                              if (audioRef.current) audioRef.current.pause();
                              setIsPlaying(false);
                              setActivePageView('instrumental');
                            }}
                            className="px-2 py-0.5 rounded-lg bg-red-950/70 hover:bg-red-900/70 border border-red-500/40 text-red-300 text-[10px] font-bold cursor-pointer"
                            title="Open Instrumental tab to pick another YouTube video"
                          >
                            Change Video (Err {instEmbedError})
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            ytTesterPlayerRef.current?.pause();
                            ytInstPlayerRef.current?.pause();
                            instAudioRef.current?.pause();
                            if (audioRef.current) audioRef.current.pause();
                            setIsPlaying(false);
                            setActivePageView('instrumental');
                          }}
                          className="px-2 py-1 text-[11px] font-mono text-emerald-300 hover:text-emerald-200 hover:bg-zinc-800 rounded-lg border-l border-zinc-800 pl-2 cursor-pointer"
                          title="Open Instrumental tab to adjust bar alignment, trim, or scene markers"
                        >
                          Edit Sync
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          ytTesterPlayerRef.current?.pause();
                          if (audioRef.current) audioRef.current.pause();
                          setIsPlaying(false);
                          setActivePageView('instrumental');
                        }}
                        className="px-2.5 py-1.5 text-xs font-semibold text-zinc-300 hover:text-white bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 hover:border-emerald-500/40 rounded-xl flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer"
                        title="Open Instrumental tab to set up Off Vocal track"
                      >
                        <MicOff className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Setup Off Vocal</span>
                      </button>
                    )
                  )}

                  <div className="flex items-center gap-2 text-xs font-mono text-zinc-400 pl-1">
                    <span className={`inline-block w-2 h-2 rounded-full ${isPlaying ? 'bg-pink-400 animate-pulse shadow-sm shadow-pink-500' : 'bg-zinc-600'}`} />
                    <span className={isPlaying ? 'text-pink-300 font-semibold' : 'text-zinc-400'}>{isPlaying ? 'Playing' : 'Paused'}</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Detailed Timeline & Word-level Sync Editor */}
            <Suspense fallback={null}>
              <TimelineEditor
                key={`timeline-${editorSessionKey}`}
                lines={project.song.lines}
                currentTime={currentTime}
                isPlaying={isPlaying}
                onSeek={handleSeek}
                onPlayFromTime={handlePlayFromTime}
                onTogglePlay={handleTogglePlay}
                onUpdateLines={handleUpdateLines}
                wipeColor={project.song.wipeColor}
                lyricFormat={project.song.lyricFormat}
                translationLanguage={project.song.translationLanguage}
                onUpdateTranslationLanguage={handleUpdateTranslationLanguage}
                onChangeLyricFormat={handleChangeLyricFormat}
                songTitle={project.song.title}
                artist={project.song.artist}
              />
            </Suspense>
          </div>
        )}

        {/* Tab 2: Instrumental Sync & Compare Studio */}
        {activePageView === 'instrumental' && (
          <Suspense fallback={null}>
            <InstrumentalStudioPage
              project={project}
              audioUrl={audioUrl}
              instrumentalAudioUrl={instrumentalAudioUrl}
              onSelectInstrumentalAudioFile={(file, url) => {
                if (instrumentalAudioUrl && instrumentalAudioUrl.startsWith('blob:') && instrumentalAudioUrl !== url) {
                  try {
                    URL.revokeObjectURL(instrumentalAudioUrl);
                  } catch {
                    // ignore
                  }
                }
                recentlyLoadedInstWatchRef.current = null;
                setInstEmbedError(null);
                setInstrumentalAudioFile(file);
                setInstrumentalAudioUrl(url);
                if (url) {
                  setIsInstrumentalMode(true);
                }
              }}
              onClearInstrumentalAudio={() => {
                if (instAudioRef.current) {
                  instAudioRef.current.pause();
                  instAudioRef.current.currentTime = 0;
                }
                if (instrumentalAudioUrl && instrumentalAudioUrl.startsWith('blob:')) {
                  try {
                    URL.revokeObjectURL(instrumentalAudioUrl);
                  } catch {
                    // ignore
                  }
                }
                setInstrumentalAudioFile(null);
                setInstrumentalAudioUrl(null);
              }}
              onUpdateInstrumental={(patch: InstrumentalPatch) => {
                pendingTesterSyncRef.current = true;
                if (typeof patch.instrumentalOffsetSec === 'number') {
                  instrumentalOffsetRef.current = patch.instrumentalOffsetSec;
                }
                if (typeof patch.instrumentalTrimStartSec === 'number') {
                  instTrimStartRef.current = patch.instrumentalTrimStartSec;
                }
                if ('instrumentalTrimEndSec' in patch) {
                  instTrimEndRef.current = patch.instrumentalTrimEndSec;
                }
                if (Array.isArray(patch.instrumentalSceneMarkers)) {
                  instSceneMarkersRef.current = normalizeSceneMarkers(patch.instrumentalSceneMarkers);
                }

                const updatedProject: KaraokeProject = {
                  ...project,
                  exportedAt: new Date().toISOString(),
                  song: {
                    ...project.song,
                    ...patch,
                  },
                };
                const nextHasInst = Boolean(
                  updatedProject.song.instrumentalYoutubeVideoId ||
                    updatedProject.song.instrumentalAudioFileName ||
                    instrumentalAudioUrlRef.current
                );
                if (nextHasInst && (patch.instrumentalYoutubeVideoId || patch.instrumentalAudioFileName)) {
                  setIsInstrumentalMode(true);
                } else if (!nextHasInst) {
                  setIsInstrumentalMode(false);
                }
                setProject(updatedProject);
                setEditorProject(updatedProject);
                setTesterEditNonce((n) => n + 1);
              }}
              onInstrumentalMediaFailed={(detail) =>
                handleLoadedMediaError({ ...detail, role: 'instrumental' })
              }
              onNotify={showNotification}
            />
          </Suspense>
        )}

        {/* Tab 3: Transcriber Editor */}
        <div className={activePageView === 'manual' ? 'block' : 'hidden'}>
          <ManualTranscriberPage
            ref={manualEditorRef}
            key={`manual-${editorSessionKey}`}
            currentProject={editorProject}
            testerEditNonce={testerEditNonce}
            onTranscriptionSuccess={stableOnTranscriptionSuccess}
            onResetApp={stableOnResetApp}
            onBackToStudio={stableOnBackToStudio}
            onMissingAudioDetected={enqueueMissingAudioPrompt}
            onCheckProjectInstrumentalAudio={checkLoadedProjectInstrumental}
            onMediaLoadError={handleLoadedMediaError}
            onOpenInstrumentalTab={() => {
              manualEditorRef.current?.pausePlayback();
              syncFromTranscriberEditorToTester();
              setActivePageView('instrumental');
              window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
            }}
            initialAudioFile={audioFile}
            initialAudioUrl={audioUrl}
            initialSongTitle={editorProject.song.title}
            initialArtist={editorProject.song.artist}
          />
        </div>
      </main>

      {/* Footer */}
      <footer className="mt-auto border-t border-zinc-900 bg-zinc-950 py-4 px-6 text-center text-xs text-zinc-500 font-mono">
        • cokelyrics sync •
      </footer>

      {/* Modals */}
      {isTranscribeOpen && (
        <Suspense fallback={null}>
          <TranscribeModal
            isOpen={isTranscribeOpen}
            onClose={() => setIsTranscribeOpen(false)}
            defaultLyricFormat={project.song.lyricFormat === 'nihongo' ? 'nihongo' : 'romaji'}
            onTranscriptionSuccess={stableOnTranscriptionSuccess}
            isExternalSongLocked={Boolean(
              audioFile ||
                audioUrl ||
                project.song.youtubeVideoId ||
                project.song.youtubeUrl ||
                project.song.spotifyTrackId ||
                project.song.spotifyUrl ||
                project.song.lines.length > 0
            )}
            externalSongSummary={{
              title: project.song.title,
              artist: project.song.artist,
              fileName: audioFile?.name || project.song.audioFileName || '',
              youtubeUrl:
                project.song.youtubeUrl ||
                (project.song.youtubeVideoId ? `https://www.youtube.com/watch?v=${project.song.youtubeVideoId}` : ''),
              spotifyUrl: project.song.spotifyUrl || '',
              coverUrl: project.song.spotifyCoverUrl || '',
              duration: project.song.duration,
              lyricFormat: project.song.lyricFormat === 'nihongo' ? 'nihongo' : 'romaji',
              lines: project.song.lines,
            }}
            onResetAll={() => handleFullResetApp({ keepTranscribeModalOpen: true })}
            onOpenAiConfig={() => setIsAiConfigOpen(true)}
          />
        </Suspense>
      )}

      {isJsonModalOpen && (
        <Suspense fallback={null}>
          <JsonExportModal
            isOpen={isJsonModalOpen}
            onClose={() => setIsJsonModalOpen(false)}
            project={project}
          />
        </Suspense>
      )}

      {isAiConfigOpen && (
        <Suspense fallback={null}>
          <AiConfigModal
            isOpen={isAiConfigOpen}
            onClose={() => setIsAiConfigOpen(false)}
            onConfigSaved={(summary) => {
              const label =
                summary.activeProviders.length > 0
                  ? summary.activeProviders.map((p) => p.toUpperCase()).join(', ')
                  : 'Manual / No-AI Mode';
              showNotification(`API Key saved (${label})`);
            }}
          />
        </Suspense>
      )}

      {missingAudioPrompt && (
        <Suspense fallback={null}>
          <MissingAudioModal
            isOpen={true}
            info={missingAudioPrompt}
            onClose={dismissCurrentMissingAudioPrompt}
            onSelectAudioFile={handleMissingAudioFileSelected}
            onSelectMediaUrl={handleMissingMediaUrlSelected}
          />
        </Suspense>
      )}

      <Suspense fallback={null}>
        <KonamiEasterEgg />
      </Suspense>
    </div>
  );
}
