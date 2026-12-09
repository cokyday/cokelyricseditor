import React, { useState, useRef, useEffect } from 'react';
import { KaraokeProject, KaraokeLine } from '../types/karaoke';
import {
  Zap,
  Music,
  Upload,
  Search,
  FileText,
  Keyboard,
  Play,
  Pause,
  RotateCcw,
  Undo2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowRight,
  ShieldCheck,
  Globe,
  Sliders,
  HelpCircle,
  Sparkles,
  ChevronRight,
  Info,
  Check,
} from 'lucide-react';
import {
  parseLrcLyrics,
  formatSeconds,
  recalculateAndCalibrateTimings,
} from '../utils/audioHelpers';
import { ensureCompleteLyricReadings } from '../utils/offlineJapaneseTranslator';

interface UnlimitedTranscriberPageProps {
  onTranscriptionSuccess: (
    project: KaraokeProject,
    audioFile?: File,
    audioBuffer?: AudioBuffer
  ) => void;
  onBackToStudio: () => void;
}

interface TappedWord {
  text: string;
  startTime: number;
  endTime: number;
}

interface TappedLine {
  text: string;
  startTime: number;
  endTime: number;
  words: TappedWord[];
}

export const UnlimitedTranscriberPage: React.FC<UnlimitedTranscriberPageProps> = ({
  onTranscriptionSuccess,
  onBackToStudio,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'tapStudio' | 'openDb' | 'lrcFile'>('tapStudio');

  // Metadata
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioUrl, setAudioUrl] = useState<string>('');
  const [songTitle, setSongTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [lyricFormat, setLyricFormat] = useState<'romaji' | 'nihongo'>('romaji');

  // Tap-to-Sync State
  const [tapLyricsRaw, setTapLyricsRaw] = useState(
    `Yume naraba dore hodo yokatta deshou\nImada ni anata no koto wo yume ni miru\nWasureta mono wo tori ni kaeru you ni\nFuroubita omoide no hokori wo harau`
  );
  const [tapParsedLines, setTapParsedLines] = useState<string[][]>([]);
  const [tapMode, setTapMode] = useState<'line' | 'word'>('line'); // Default to 'line' because it is much simpler and easier for beginners!
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [isTapPlaying, setIsTapPlaying] = useState(false);
  const [tapCurrentTime, setTapCurrentTime] = useState(0);
  const [tapAudioDuration, setTapAudioDuration] = useState(0);
  const [currentLineIdx, setCurrentLineIdx] = useState(0);
  const [currentWordIdx, setCurrentWordIdx] = useState(0);
  const [recordedLines, setRecordedLines] = useState<TappedLine[]>([]);
  const [showHowToGuide, setShowHowToGuide] = useState(true);

  // Press-and-Hold (Tahan & Lepas) States
  const [isHolding, setIsHolding] = useState(false);
  const holdStartTimeRef = useRef<number | null>(null);
  const [heldDuration, setHeldDuration] = useState<number>(0);
  const holdAnimRef = useRef<number | null>(null);

  // Open Database State
  const [searchQuery, setSearchQuery] = useState('');
  const [isSearchingDb, setIsSearchingDb] = useState(false);
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  // LRC File State
  const [rawLrcText, setRawLrcText] = useState('');

  // Result state
  const [generatedLines, setGeneratedLines] = useState<KaraokeLine[]>([]);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const lrcFileInputRef = useRef<HTMLInputElement>(null);
  const tapAudioRef = useRef<HTMLAudioElement | null>(null);

  const isRomaji = lyricFormat === 'romaji';

  // Handle local audio file selection
  const handleAudioSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const f = e.target.files[0];
      setAudioFile(f);
      const url = URL.createObjectURL(f);
      setAudioUrl(url);
      if (!songTitle) {
        setSongTitle(f.name.replace(/\.[^/.]+$/, ''));
      }
      if (!searchQuery) {
        setSearchQuery(f.name.replace(/\.[^/.]+$/, ''));
      }
      setStatusMessage(`Audio file selected: ${f.name}`);
    }
  };

  // Prepare lyrics into tokenized lines
  const handlePrepareTapLyrics = () => {
    const raw = tapLyricsRaw.split('\n').map((l) => l.trim()).filter(Boolean);
    if (raw.length === 0) {
      setStatusMessage('Please enter the song lyrics first.');
      return;
    }

    const tokenized = raw.map((lineText) => {
      if (isRomaji) {
        return lineText.split(/\s+/).filter(Boolean);
      } else {
        const tokens = lineText.split(/(\s+|[、。！？])/).map((s) => s.trim()).filter(Boolean);
        return tokens.length > 0 ? tokens : [lineText];
      }
    });

    setTapParsedLines(tokenized);
    setCurrentLineIdx(0);
    setCurrentWordIdx(0);
    setRecordedLines([]);
    setStatusMessage(`Ready! ${raw.length} lyric lines loaded. Click "Play Audio", then press and hold SPACE when the vocals start.`);
  };

  // Keyboard shortcut listener for Hold-and-Release Tap (Spacebar down = start, Spacebar up = release)
  useEffect(() => {
    if (activeSubTab !== 'tapStudio' || tapParsedLines.length === 0) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat && !isHolding) {
          handleHoldStart();
        }
      } else if (e.code === 'Backspace') {
        e.preventDefault();
        handleUndoTap();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        handleHoldRelease();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [activeSubTab, tapParsedLines, currentLineIdx, currentWordIdx, tapMode, isTapPlaying, isHolding]);

  const handleTapTimeUpdate = () => {
    if (tapAudioRef.current) {
      setTapCurrentTime(tapAudioRef.current.currentTime);
    }
  };

  const handleToggleTapPlayback = () => {
    if (!tapAudioRef.current) return;
    if (isTapPlaying) {
      tapAudioRef.current.pause();
      setIsTapPlaying(false);
    } else {
      tapAudioRef.current.playbackRate = playbackSpeed;
      tapAudioRef.current.play().catch(console.warn);
      setIsTapPlaying(true);
    }
  };

  const handleChangeSpeed = (speed: number) => {
    setPlaybackSpeed(speed);
    if (tapAudioRef.current) {
      tapAudioRef.current.playbackRate = speed;
    }
  };

  // 1. TAHAN (Hold Start): Record Start Time
  const handleHoldStart = () => {
    if (currentLineIdx >= tapParsedLines.length) return;
    if (isHolding) return;

    const time = tapAudioRef.current ? tapAudioRef.current.currentTime : tapCurrentTime;
    const startTime = Number(time.toFixed(2));
    holdStartTimeRef.current = startTime;
    setIsHolding(true);
    setHeldDuration(0);

    // Auto-play audio if paused so user can hear the singing while holding
    if (!isTapPlaying && tapAudioRef.current && audioUrl) {
      tapAudioRef.current.playbackRate = playbackSpeed;
      tapAudioRef.current.play().catch(console.warn);
      setIsTapPlaying(true);
    }

    const tick = () => {
      if (holdStartTimeRef.current !== null && tapAudioRef.current) {
        const diff = Math.max(0, tapAudioRef.current.currentTime - holdStartTimeRef.current);
        setHeldDuration(Number(diff.toFixed(2)));
        holdAnimRef.current = requestAnimationFrame(tick);
      }
    };
    holdAnimRef.current = requestAnimationFrame(tick);
  };

  // 2. LEPAS (Hold Release): Record End Time and lock timing
  const handleHoldRelease = () => {
    if (!isHolding || holdStartTimeRef.current === null) return;

    if (holdAnimRef.current) {
      cancelAnimationFrame(holdAnimRef.current);
      holdAnimRef.current = null;
    }

    const time = tapAudioRef.current ? tapAudioRef.current.currentTime : tapCurrentTime;
    const start = holdStartTimeRef.current;
    holdStartTimeRef.current = null;
    setIsHolding(false);
    setHeldDuration(0);

    const end = Math.max(Number((start + 0.12).toFixed(2)), Number(time.toFixed(2)));

    if (currentLineIdx >= tapParsedLines.length) return;
    const lineWords = tapParsedLines[currentLineIdx];

    if (tapMode === 'word') {
      const wordText = lineWords[currentWordIdx];

      setRecordedLines((prev) => {
        const next = [...prev];
        let targetLine = next[currentLineIdx];
        if (!targetLine) {
          targetLine = {
            text: lineWords.join(' '),
            startTime: start,
            endTime: end,
            words: [],
          };
          next[currentLineIdx] = targetLine;
        }

        targetLine.words.push({
          text: wordText,
          startTime: start,
          endTime: end,
        });

        targetLine.endTime = Math.max(targetLine.endTime, end);
        return next;
      });

      if (currentWordIdx + 1 < lineWords.length) {
        setCurrentWordIdx((prev) => prev + 1);
      } else {
        setCurrentLineIdx((prev) => prev + 1);
        setCurrentWordIdx(0);
      }
    } else {
      // Tap per Line (Hold from start of sung line until end of sung line)
      const lineText = lineWords.join(' ');
      const wordsCount = Math.max(1, lineWords.length);
      const totalLineDuration = Math.max(0.4, end - start);
      const timePerWord = totalLineDuration / wordsCount;

      const newWords: TappedWord[] = lineWords.map((w, wIdx) => ({
        text: w,
        startTime: Number((start + wIdx * timePerWord).toFixed(2)),
        endTime: Number((start + (wIdx + 1) * timePerWord).toFixed(2)),
      }));

      setRecordedLines((prev) => {
        const next = [...prev];
        if (next.length > 0 && next[next.length - 1]) {
          next[next.length - 1].endTime = Math.min(start, next[next.length - 1].endTime);
        }
        next.push({
          text: lineText,
          startTime: start,
          endTime: end,
          words: newWords,
        });
        return next;
      });

      setCurrentLineIdx((prev) => prev + 1);
      setCurrentWordIdx(0);
    }
  };

  const handleUndoTap = () => {
    if (isHolding) {
      if (holdAnimRef.current) {
        cancelAnimationFrame(holdAnimRef.current);
        holdAnimRef.current = null;
      }
      holdStartTimeRef.current = null;
      setIsHolding(false);
      setHeldDuration(0);
    }

    if (tapMode === 'word') {
      if (currentWordIdx > 0) {
        setCurrentWordIdx((prev) => prev - 1);
        setRecordedLines((prev) => {
          const next = [...prev];
          const curr = next[currentLineIdx];
          if (curr && curr.words.length > 0) {
            curr.words.pop();
          }
          return next;
        });
      } else if (currentLineIdx > 0) {
        const prevLineIdx = currentLineIdx - 1;
        const prevWords = tapParsedLines[prevLineIdx];
        setCurrentLineIdx(prevLineIdx);
        setCurrentWordIdx(prevWords.length - 1);
        setRecordedLines((prev) => {
          const next = [...prev];
          const curr = next[prevLineIdx];
          if (curr && curr.words.length > 0) {
            curr.words.pop();
          }
          return next;
        });
      }
    } else {
      if (currentLineIdx > 0) {
        setCurrentLineIdx((prev) => prev - 1);
        setRecordedLines((prev) => prev.slice(0, -1));
      }
    }
  };

  const handleFinishTapStudio = () => {
    if (recordedLines.length === 0) {
      setStatusMessage('No lyrics have been tapped yet.');
      return;
    }

    const nowTimestamp = Date.now();
    const formatted: KaraokeLine[] = recordedLines.map((line, lIdx) => {
      const words = line.words.map((w, wIdx) => ({
        id: `tap-word-${lIdx}-${wIdx}-${nowTimestamp}`,
        text: w.text,
        ruby: '',
        romanization: isRomaji ? w.text : '',
        japaneseText: isRomaji ? '' : w.text,
        translation: '',
        startTime: w.startTime,
        endTime: Math.max(Number((w.startTime + 0.08).toFixed(2)), w.endTime),
        color: 'default',
      }));

      return {
        id: `tap-line-${lIdx}-${nowTimestamp}`,
        text: line.text,
        romanization: isRomaji ? line.text : '',
        japaneseText: isRomaji ? '' : line.text,
        translation: '',
        startTime: line.startTime,
        endTime: Math.max(Number((line.startTime + 0.5).toFixed(2)), line.endTime),
        leadInDuration: 1.8,
        words,
      };
    });

    const calibrated = recalculateAndCalibrateTimings(formatted);
    const enriched = ensureCompleteLyricReadings(calibrated);
    setGeneratedLines(enriched);
    setStatusMessage(`Finished! Successfully recorded timings for ${enriched.length} lines. Click "Open in Karaoke Tester" to continue.`);
  };

  // Open Database Search
  const handleSearchOpenDb = async () => {
    const q = searchQuery.trim() || songTitle.trim();
    if (!q && !songTitle.trim()) {
      setSearchError('Please enter a song title or artist name.');
      return;
    }

    setIsSearchingDb(true);
    setSearchError(null);
    setSearchResults([]);

    try {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (songTitle.trim()) params.set('track_name', songTitle.trim());
      if (artist.trim()) params.set('artist_name', artist.trim());

      const res = await fetch(`/api/search-open-lyrics?${params.toString()}`);
      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Lyrics database is currently busy.');
      }

      const list = Array.isArray(data.results) ? data.results : [];
      if (list.length === 0) {
        setSearchError('Song not found in the open database. You can use Tap-to-Sync or import an LRC file.');
      } else {
        setSearchResults(list);
      }
    } catch (err: any) {
      console.warn('Open DB search error:', err);
      setSearchError(err?.message || 'Failed to search for song. Please try Tap-to-Sync with your audio.');
    } finally {
      setIsSearchingDb(false);
    }
  };

  const handleSelectLrcResult = (item: any) => {
    if (item.syncedLyrics) {
      const parsed = parseLrcLyrics(item.syncedLyrics, isRomaji);
      if (parsed.length > 0) {
        setGeneratedLines(parsed);
        if (!songTitle) setSongTitle(item.trackName || item.name || '');
        if (!artist) setArtist(item.artistName || '');
        setStatusMessage(
          `Successfully loaded ${parsed.length} timestamped lines from database (${item.trackName || item.name})! Ready to send to Studio.`
        );
        return;
      }
    }

    if (item.plainLyrics) {
      setTapLyricsRaw(item.plainLyrics);
      if (!songTitle) setSongTitle(item.trackName || item.name || '');
      if (!artist) setArtist(item.artistName || '');
      setActiveSubTab('tapStudio');
      setStatusMessage(`Lyrics for "${item.trackName || item.name}" copied to Tap Studio! Click "Start Tap Session".`);
    }
  };

  // LRC file load
  const handleLrcFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const f = e.target.files[0];
      const reader = new FileReader();
      reader.onload = () => {
        const text = reader.result as string;
        setRawLrcText(text);
        const parsed = parseLrcLyrics(text, isRomaji);
        if (parsed.length > 0) {
          setGeneratedLines(parsed);
          setStatusMessage(`Successfully parsed ${parsed.length} lines from file ${f.name}!`);
        } else {
          setStatusMessage('Timestamp format [mm:ss.xx] not found in this file.');
        }
      };
      reader.readAsText(f);
    }
  };

  const handleParseRawLrc = () => {
    if (!rawLrcText.trim()) return;
    const parsed = parseLrcLyrics(rawLrcText, isRomaji);
    if (parsed.length > 0) {
      setGeneratedLines(parsed);
      setStatusMessage(`Successfully parsed ${parsed.length} lines with timestamps!`);
    } else {
      setStatusMessage('Invalid timestamp format. Ensure [00:00.00] timestamps are present.');
    }
  };

  // Final apply
  const handleApplyToStudio = () => {
    if (generatedLines.length === 0) {
      setStatusMessage('No timestamped lyrics ready to send yet.');
      return;
    }

    const enriched = ensureCompleteLyricReadings(generatedLines);
    const calibrated = recalculateAndCalibrateTimings(enriched);
    const maxTime = calibrated.reduce((max, l) => Math.max(max, l.endTime), 0);

    const project: KaraokeProject = {
      version: '1.0',
      app: 'cokyday-karaoke-studio',
      type: 'word-sync-project',
      exportedAt: new Date().toISOString(),
      playbackRate: 1,
      activeLineIndex: 0,
      activeWordIndex: 0,
      song: {
        id: `unlimited-${Date.now()}`,
        title: songTitle || (audioFile ? audioFile.name.replace(/\.[^/.]+$/, '') : 'Transcribed Song Project'),
        artist: artist || 'Unknown Artist',
        audioUrl: audioFile ? URL.createObjectURL(audioFile) : (audioUrl || ''),
        audioFileName: audioFile?.name || '',
        duration: maxTime > 0 ? maxTime + 3 : 240,
        theme: 'black',
        wipeColor: 'pink',
        ambientEffect: 'none',
        hitSoundMode: 'soft',
        hitSoundVolume: 50,
        cursorStyle: 'music',
        lyricFormat: lyricFormat,
        backgroundSettings: {
          type: 'black',
          brightness: 100,
          contrast: 100,
          blur: 0,
          overlayOpacity: 50,
          ambientEffect: 'none',
        },
        lines: calibrated,
        translationLanguage: '',
        textEffect: 'static',
      },
    };

    onTranscriptionSuccess(project, audioFile || undefined);
    onBackToStudio();
  };

  return (
    <div className="space-y-6 animate-fadeIn pb-12">
      {/* Top Banner & Navigation */}
      <div className="bg-gradient-to-r from-emerald-950/60 via-zinc-900 to-cyan-950/60 border border-emerald-500/30 rounded-3xl p-6 shadow-2xl relative overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex items-center gap-2">
              <span className="px-3 py-1 rounded-full text-xs font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>100% Unlimited • No AI Server Quota Needed</span>
              </span>
            </div>
            <h2 className="text-2xl font-black text-white tracking-tight flex items-center gap-2.5">
              <span>Unlimited Song Transcriber Editor</span>
            </h2>
            <p className="text-xs text-zinc-300 leading-relaxed">
              Transcribe and synchronize song lyrics accurately without AI queue limitations. Choose your preferred method: <strong>Tap-to-Sync</strong>, <strong>Search Lyrics Database</strong>, or <strong>Upload .LRC File</strong>.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBackToStudio}
              className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-xl text-xs font-bold border border-zinc-700 transition"
            >
              Back to Karaoke Tester
            </button>
            <button
              type="button"
              onClick={handleApplyToStudio}
              disabled={generatedLines.length === 0}
              className="px-5 py-2 bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-black font-extrabold text-xs rounded-xl shadow-lg shadow-emerald-500/25 transition active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5"
            >
              <Check className="w-4 h-4 stroke-[3]" />
              <span>Open in Karaoke Tester ({generatedLines.length} Lines)</span>
            </button>
          </div>
        </div>

        {/* Global Metadata Inputs */}
        <div className="mt-5 pt-4 border-t border-zinc-800/80 grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">
              Song Title
            </label>
            <input
              type="text"
              value={songTitle}
              onChange={(e) => setSongTitle(e.target.value)}
              placeholder="e.g. Lemon"
              className="w-full bg-zinc-950/80 border border-zinc-700 rounded-xl px-3 py-2 text-zinc-100 font-medium focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>

          <div>
            <label className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">
              Artist / Singer
            </label>
            <input
              type="text"
              value={artist}
              onChange={(e) => setArtist(e.target.value)}
              placeholder="e.g. Kenshi Yonezu"
              className="w-full bg-zinc-950/80 border border-zinc-700 rounded-xl px-3 py-2 text-zinc-100 font-medium focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>

          <div>
            <label className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">
              Audio File
            </label>
            <input
              type="file"
              ref={fileInputRef}
              accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg"
              onChange={handleAudioSelect}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full bg-zinc-950/80 hover:bg-zinc-800 border border-zinc-700 rounded-xl px-3 py-2 text-zinc-200 flex items-center justify-between transition truncate"
              title={audioFile ? audioFile.name : 'Select audio file'}
            >
              <span className="truncate">{audioFile ? audioFile.name : 'Choose Audio File (.mp3, .wav)'}</span>
              <Upload className="w-3.5 h-3.5 text-emerald-400 ml-1.5 shrink-0" />
            </button>
          </div>

          <div>
            <label className="text-[11px] font-bold text-zinc-400 uppercase tracking-wider block mb-1">
              Primary Lyric Format
            </label>
            <div className="grid grid-cols-2 bg-zinc-950/80 border border-zinc-700 rounded-xl p-0.5 font-semibold">
              <button
                type="button"
                onClick={() => setLyricFormat('romaji')}
                className={`py-1.5 rounded-lg transition ${
                  lyricFormat === 'romaji'
                    ? 'bg-emerald-600 text-white font-bold shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Romaji
              </button>
              <button
                type="button"
                onClick={() => setLyricFormat('nihongo')}
                className={`py-1.5 rounded-lg transition ${
                  lyricFormat === 'nihongo'
                    ? 'bg-emerald-600 text-white font-bold shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                Japanese
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Method Switcher Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSubTab('tapStudio')}
            className={`px-4 py-2 rounded-2xl text-xs font-bold flex items-center gap-2 transition ${
              activeSubTab === 'tapStudio'
                ? 'bg-gradient-to-r from-cyan-600 to-teal-600 text-white shadow-lg shadow-cyan-600/25 ring-1 ring-cyan-400/50'
                : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
            }`}
          >
            <Keyboard className="w-4 h-4 text-cyan-300" />
            <span>1. Tap-to-Sync Studio (Follow Rhythm)</span>
            <span className="px-2 py-0.5 rounded-md text-[10px] font-mono bg-cyan-950 text-cyan-300 border border-cyan-800/60">
              Most Accurate
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('openDb')}
            className={`px-4 py-2 rounded-2xl text-xs font-bold flex items-center gap-2 transition ${
              activeSubTab === 'openDb'
                ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-lg shadow-emerald-600/25 ring-1 ring-emerald-400/50'
                : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
            }`}
          >
            <Search className="w-4 h-4" />
            <span>2. Search Lyrics Database (Automatic)</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSubTab('lrcFile')}
            className={`px-4 py-2 rounded-2xl text-xs font-bold flex items-center gap-2 transition ${
              activeSubTab === 'lrcFile'
                ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-lg shadow-emerald-600/25 ring-1 ring-emerald-400/50'
                : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
            }`}
          >
            <FileText className="w-4 h-4" />
            <span>3. Import .LRC File</span>
          </button>
        </div>

        {/* How to Guide Toggle Button */}
        <button
          type="button"
          onClick={() => setShowHowToGuide(!showHowToGuide)}
          className="text-xs text-cyan-300 hover:text-cyan-200 flex items-center gap-1.5 font-medium px-3 py-1.5 rounded-xl bg-cyan-950/40 border border-cyan-500/30 transition"
        >
          <HelpCircle className="w-3.5 h-3.5" />
          <span>{showHowToGuide ? 'Hide Guide' : 'How to Use Tap-to-Sync'}</span>
        </button>
      </div>

      {/* Visual Step-by-Step Guide Box (Explains Tap-to-Sync simply!) */}
      {showHowToGuide && activeSubTab === 'tapStudio' && (
        <div className="bg-zinc-900/90 border border-cyan-500/30 rounded-2xl p-5 space-y-3.5 shadow-xl animate-fadeIn">
          <div className="flex items-center gap-2 text-cyan-300 font-bold text-sm">
            <Info className="w-4 h-4" />
            <span>Quick Guide: How Does Tap-to-Sync Work?</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div className="p-3 bg-zinc-950/80 rounded-xl border border-zinc-800 space-y-1">
              <span className="font-mono font-bold text-cyan-400">Step 1:</span>
              <p className="font-semibold text-zinc-200">Paste Lyrics</p>
              <p className="text-zinc-400 text-[11px] leading-relaxed">
                Copy & paste the song lyrics below (one line per vocal sentence).
              </p>
            </div>

            <div className="p-3 bg-zinc-950/80 rounded-xl border border-zinc-800 space-y-1">
              <span className="font-mono font-bold text-cyan-400">Step 2:</span>
              <p className="font-semibold text-zinc-200">Play Audio</p>
              <p className="text-zinc-400 text-[11px] leading-relaxed">
                Select your audio file above, then click the <strong>"Play Audio"</strong> button.
              </p>
            </div>

            <div className="p-3 bg-zinc-950/80 rounded-xl border border-cyan-500/40 bg-cyan-950/30 space-y-1">
              <span className="font-mono font-bold text-cyan-300">Step 3 (Hold & Release):</span>
              <p className="font-semibold text-cyan-200">Hold SPACE & Release</p>
              <p className="text-zinc-300 text-[11px] leading-relaxed">
                <strong>HOLD</strong> SPACE when the vocals begin, and <strong>RELEASE</strong> when the note ends! Start time and duration are captured automatically.
              </p>
            </div>

            <div className="p-3 bg-zinc-950/80 rounded-xl border border-zinc-800 space-y-1">
              <span className="font-mono font-bold text-cyan-400">Step 4:</span>
              <p className="font-semibold text-zinc-200">Made a mistake? Undo</p>
              <p className="text-zinc-400 text-[11px] leading-relaxed">
                If you tapped too early or late, press <strong>Backspace</strong> on your keyboard to undo the last tap.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 1: Tap-to-Sync Studio */}
      {activeSubTab === 'tapStudio' && (
        <div className="space-y-4">
          {tapParsedLines.length === 0 ? (
            /* Phase 1: Input Lyrics */
            <div className="bg-zinc-900 border border-zinc-800 rounded-3xl p-6 space-y-4 shadow-xl">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <h3 className="font-bold text-white text-base flex items-center gap-2">
                    <span>1. Enter Song Lyrics</span>
                    <span className="text-xs bg-zinc-800 text-zinc-300 px-2 py-0.5 rounded-full font-mono">
                      {tapLyricsRaw.split('\n').filter((l) => l.trim()).length} Lines
                    </span>
                  </h3>
                  <p className="text-xs text-zinc-400">
                    One lyric line per singing line. You can type, paste text, or try the sample lyrics below:
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTapLyricsRaw(
                        `Yume naraba dore hodo yokatta deshou\nImada ni anata no koto wo yume ni miru\nWasureta mono wo tori ni kaeru you ni\nFuroubita omoide no hokori wo harau`
                      );
                      setSongTitle('Lemon');
                      setArtist('Kenshi Yonezu');
                    }}
                    className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-cyan-300 text-xs font-semibold rounded-xl border border-zinc-700 transition"
                  >
                    Load "Lemon" Sample Lyrics
                  </button>
                </div>
              </div>

              <textarea
                value={tapLyricsRaw}
                onChange={(e) => setTapLyricsRaw(e.target.value)}
                placeholder="Paste your song lyrics here..."
                rows={9}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-2xl p-4 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-cyan-500 leading-relaxed shadow-inner"
              />

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-800">
                <div className="text-xs text-zinc-400">
                  {audioFile ? (
                    <span className="text-emerald-400 font-semibold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Audio loaded: {audioFile.name}</span>
                    </span>
                  ) : (
                    <span className="text-amber-400 flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4" />
                      <span>Tip: Select an audio file (.mp3/.wav) above to listen while tapping.</span>
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handlePrepareTapLyrics}
                  disabled={!tapLyricsRaw.trim()}
                  className="px-6 py-3 bg-gradient-to-r from-cyan-500 via-teal-500 to-emerald-500 hover:from-cyan-400 hover:to-emerald-400 text-black font-extrabold text-sm rounded-2xl shadow-xl shadow-cyan-500/25 flex items-center gap-2 transition active:scale-95 disabled:opacity-40"
                >
                  <span>Start Tap Session</span>
                  <ArrowRight className="w-4 h-4 stroke-[2.5]" />
                </button>
              </div>
            </div>
          ) : (
            /* Phase 2: Interactive Real-Time Tap Player */
            <div className="bg-zinc-900 border border-cyan-500/40 rounded-3xl p-6 space-y-5 shadow-2xl">
              {/* Audio Element */}
              {audioUrl && (
                <audio
                  ref={tapAudioRef}
                  src={audioUrl}
                  onLoadedMetadata={(e) => setTapAudioDuration((e.target as HTMLAudioElement).duration || 0)}
                  onTimeUpdate={handleTapTimeUpdate}
                  onEnded={() => setIsTapPlaying(false)}
                />
              )}

              {/* Top Controls Bar */}
              <div className="flex flex-wrap items-center justify-between gap-4 p-4 bg-zinc-950 rounded-2xl border border-zinc-800">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleToggleTapPlayback}
                    disabled={!audioUrl}
                    className={`px-5 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-2 shadow-lg transition active:scale-95 ${
                      isTapPlaying
                        ? 'bg-amber-600 text-white hover:bg-amber-500 shadow-amber-600/30'
                        : 'bg-emerald-500 text-black hover:bg-emerald-400 shadow-emerald-500/30'
                    } disabled:opacity-40`}
                  >
                    {isTapPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                    <span>{isTapPlaying ? 'Pause Audio' : 'Play Audio'}</span>
                  </button>

                  <div className="font-mono text-base font-bold text-zinc-100 bg-zinc-900 px-3 py-1.5 rounded-xl border border-zinc-800">
                    {formatSeconds(tapCurrentTime)}
                  </div>
                </div>

                {/* Speed selector (Allows slowing down fast songs) */}
                <div className="flex items-center gap-2 bg-zinc-900 px-3 py-1.5 rounded-xl border border-zinc-800">
                  <span className="text-xs text-zinc-400 font-semibold flex items-center gap-1">
                    <Sliders className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Speed:</span>
                  </span>
                  {[0.5, 0.75, 1.0].map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => handleChangeSpeed(spd)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition ${
                        playbackSpeed === spd
                          ? 'bg-cyan-600 text-white shadow-sm'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                      title={spd < 1.0 ? `Play slower (${spd}x) for fast songs` : 'Normal speed'}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>

                {/* Mode Selector */}
                <div className="flex items-center gap-1 bg-zinc-900 p-1 rounded-xl border border-zinc-800 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => setTapMode('line')}
                    className={`px-3 py-1.5 rounded-lg transition ${
                      tapMode === 'line'
                        ? 'bg-cyan-600 text-white shadow-sm font-bold'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Mode: Line-by-Line (Easy & Relaxed)
                  </button>
                  <button
                    type="button"
                    onClick={() => setTapMode('word')}
                    className={`px-3 py-1.5 rounded-lg transition ${
                      tapMode === 'word'
                        ? 'bg-cyan-600 text-white shadow-sm font-bold'
                        : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Mode: Word-by-Word (Precise)
                  </button>
                </div>

                {/* Interactive Audio Time Scrubber Bar Slider */}
                <div className="w-full flex items-center gap-3 pt-3 border-t border-zinc-800/80">
                  <span className="font-mono text-xs text-cyan-300 font-bold min-w-[55px]">
                    {formatSeconds(tapCurrentTime)}
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={tapAudioDuration > 0 ? tapAudioDuration : 100}
                    step={0.05}
                    value={tapCurrentTime}
                    onChange={(e) => {
                      const val = parseFloat(e.target.value);
                      setTapCurrentTime(val);
                      if (tapAudioRef.current) {
                        tapAudioRef.current.currentTime = val;
                      }
                    }}
                    className="flex-1 accent-cyan-400 bg-zinc-800 h-2 rounded-lg cursor-pointer transition hover:bg-zinc-700"
                    title="Seek audio position"
                  />
                  <span className="font-mono text-xs text-zinc-400 min-w-[55px] text-right">
                    {formatSeconds(tapAudioDuration)}
                  </span>
                </div>
              </div>

              {/* Center Teleprompter Screen */}
              <div className="p-8 bg-gradient-to-b from-zinc-950 to-zinc-900 border border-cyan-500/30 rounded-3xl text-center space-y-6 shadow-inner relative">
                <div className="flex items-center justify-between text-xs text-zinc-400 border-b border-zinc-800/80 pb-3">
                  <span className="font-semibold">
                    Active Line: <strong className="text-cyan-300 font-mono text-sm">{Math.min(currentLineIdx + 1, tapParsedLines.length)}</strong> of {tapParsedLines.length}
                  </span>
                  <span className="font-mono text-emerald-400 font-bold bg-emerald-950/60 border border-emerald-500/30 px-2.5 py-0.5 rounded-lg">
                    {recordedLines.length} lines recorded
                  </span>
                </div>

                {/* Lyrics Visualizer */}
                {currentLineIdx < tapParsedLines.length ? (
                  <div className="py-4 space-y-4">
                    <div className="flex items-center justify-center gap-3">
                      <p className="text-xs uppercase tracking-widest font-bold text-cyan-400 font-mono">
                        {tapMode === 'word' ? 'Hold down for the highlighted word:' : 'Hold down when this line is sung:'}
                      </p>
                      {isHolding && (
                        <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-pink-950/80 border border-pink-500/50 text-pink-300 text-xs font-mono font-bold animate-pulse shadow-lg shadow-pink-500/20">
                          <span className="w-2.5 h-2.5 rounded-full bg-pink-400 animate-ping" />
                          <span>HOLDING: {heldDuration.toFixed(2)}s</span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-2.5 max-w-2xl mx-auto">
                      {tapParsedLines[currentLineIdx].map((w, wIdx) => {
                        const isCurrent = tapMode === 'word' ? wIdx === currentWordIdx : true;
                        const isPast = tapMode === 'word' ? wIdx < currentWordIdx : false;

                        return (
                          <span
                            key={wIdx}
                            className={`px-3 py-2 rounded-2xl font-bold transition-all duration-150 ${
                              isCurrent
                                ? isHolding
                                  ? 'bg-gradient-to-r from-pink-500 to-rose-500 text-white text-xl sm:text-2xl scale-110 shadow-2xl shadow-pink-500/50 ring-4 ring-pink-300 animate-pulse font-mono'
                                  : 'bg-cyan-400 text-black text-xl sm:text-2xl scale-110 shadow-2xl shadow-cyan-400/50 ring-4 ring-cyan-200 animate-pulse font-mono'
                                : isPast
                                ? 'text-zinc-500 text-base line-through opacity-60'
                                : 'text-zinc-100 text-lg bg-zinc-800/80'
                            }`}
                          >
                            {w}
                          </span>
                        );
                      })}
                    </div>

                    {/* Next line preview */}
                    {currentLineIdx + 1 < tapParsedLines.length && (
                      <div className="pt-4 text-xs text-zinc-500 flex items-center justify-center gap-2">
                        <span className="text-zinc-600 font-mono">Next line:</span>
                        <span className="text-zinc-400 italic font-medium">"{tapParsedLines[currentLineIdx + 1].join(' ')}"</span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="py-8 space-y-3">
                    <CheckCircle2 className="w-12 h-12 text-emerald-400 mx-auto animate-bounce" />
                    <h4 className="text-lg font-black text-white">
                      All Lyric Lines Recorded!
                    </h4>
                    <p className="text-xs text-zinc-400 max-w-md mx-auto">
                      Start times and vocal durations are completely recorded. Click the green "Finish & Apply Timings" button below.
                    </p>
                  </div>
                )}

                {/* Big Interactive Hold & Release Button */}
                <div className="pt-2">
                  <button
                    type="button"
                    onMouseDown={handleHoldStart}
                    onMouseUp={handleHoldRelease}
                    onMouseLeave={() => {
                      if (isHolding) handleHoldRelease();
                    }}
                    onTouchStart={(e) => {
                      e.preventDefault();
                      handleHoldStart();
                    }}
                    onTouchEnd={(e) => {
                      e.preventDefault();
                      handleHoldRelease();
                    }}
                    onTouchCancel={(e) => {
                      e.preventDefault();
                      handleHoldRelease();
                    }}
                    disabled={currentLineIdx >= tapParsedLines.length}
                    className={`w-full max-w-xl mx-auto py-5 px-8 font-black text-base sm:text-lg rounded-3xl shadow-2xl flex items-center justify-center gap-3 transition-all transform select-none cursor-pointer ${
                      isHolding
                        ? 'bg-gradient-to-r from-pink-500 via-rose-500 to-amber-400 text-white ring-4 ring-pink-300 scale-[1.03] shadow-pink-500/50 animate-pulse'
                        : 'bg-gradient-to-r from-cyan-400 via-teal-400 to-emerald-400 hover:from-cyan-300 hover:to-emerald-300 text-black shadow-cyan-400/30 active:scale-95'
                    }`}
                  >
                    {isHolding ? (
                      <>
                        <div className="w-3.5 h-3.5 rounded-full bg-white animate-ping mr-1" />
                        <span>HOLDING... ({heldDuration.toFixed(2)}s) — RELEASE TO LOCK TIMING</span>
                      </>
                    ) : (
                      <>
                        <Keyboard className="w-6 h-6 stroke-[2.5]" />
                        <span>HOLD [SPACE] WHILE SUNG, RELEASE WHEN FINISHED</span>
                      </>
                    )}
                  </button>
                  <p className="text-xs text-zinc-400 mt-2.5 font-medium">
                    {isHolding ? (
                      <span className="text-pink-300 font-bold animate-pulse">
                        🔴 Recording note ({heldDuration.toFixed(2)}s) — Release button or Spacebar when singing stops!
                      </span>
                    ) : (
                      <span>
                        Press & <strong className="text-cyan-300">HOLD</strong> <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200 border border-zinc-700 font-mono text-[11px]">Spacebar</kbd> when singing starts, then <strong className="text-emerald-300">RELEASE</strong> when note ends!
                      </span>
                    )}
                  </p>
                </div>

                {/* Bottom Action Buttons */}
                <div className="flex flex-wrap items-center justify-center gap-3 pt-4 border-t border-zinc-800">
                  <button
                    type="button"
                    onClick={handleUndoTap}
                    disabled={currentLineIdx === 0 && currentWordIdx === 0}
                    className="px-4 py-2 text-xs text-zinc-300 hover:text-white bg-zinc-800 hover:bg-zinc-700 rounded-xl flex items-center gap-1.5 transition disabled:opacity-40"
                    title="Undo last tap if mistaken (Backspace)"
                  >
                    <Undo2 className="w-4 h-4" />
                    <span>Undo Last Tap (Backspace)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setTapParsedLines([]);
                      setRecordedLines([]);
                      setCurrentLineIdx(0);
                      setCurrentWordIdx(0);
                    }}
                    className="px-4 py-2 text-xs text-zinc-300 hover:text-red-400 bg-zinc-800 hover:bg-zinc-700 rounded-xl flex items-center gap-1.5 transition"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Edit / Change Lyrics</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleFinishTapStudio}
                    disabled={recordedLines.length === 0}
                    className="px-5 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 rounded-xl flex items-center gap-2 transition shadow-lg shadow-emerald-600/30 active:scale-95 disabled:opacity-40"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Finish & Apply Timings ({recordedLines.length} Lines)</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: Open Database Search */}
      {activeSubTab === 'openDb' && (
        <div className="bg-zinc-900 border border-zinc-800 rounded-3xl p-6 space-y-5 shadow-xl">
          <div className="p-4 bg-emerald-950/30 border border-emerald-500/20 rounded-2xl text-xs text-emerald-200 flex items-start gap-3">
            <Globe className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold text-emerald-300 text-sm">
                Search Open Lyrics Database (Automatic & Instant)
              </p>
              <p className="text-zinc-300 text-xs leading-relaxed">
                This open database contains millions of synced lyrics with millisecond timestamps. Simply enter a song title or artist to import with 1 click without manual tapping!
              </p>
            </div>
          </div>

          <div className="flex gap-2">
            <div className="relative flex-1">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSearchOpenDb()}
                placeholder="Type song title or artist (e.g. Lemon, Pretender, Idol, Gurenge)..."
                className="w-full bg-zinc-950 border border-zinc-700 rounded-2xl pl-10 pr-4 py-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-emerald-500 font-medium"
              />
              <Search className="w-5 h-5 text-zinc-500 absolute left-3.5 top-3.5" />
            </div>
            <button
              type="button"
              onClick={handleSearchOpenDb}
              disabled={isSearchingDb}
              className="px-6 py-3 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-2xl text-xs font-bold flex items-center gap-2 transition shadow-lg shadow-emerald-600/20 active:scale-95 disabled:opacity-50"
            >
              {isSearchingDb ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Searching...</span>
                </>
              ) : (
                <>
                  <Search className="w-4 h-4" />
                  <span>Search Database</span>
                </>
              )}
            </button>
          </div>

          {searchError && (
            <div className="p-4 bg-zinc-950 border border-amber-500/40 rounded-2xl text-xs space-y-2">
              <div className="flex items-start gap-2.5 text-amber-300">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <p className="leading-relaxed">{searchError}</p>
              </div>
              <div className="flex items-center gap-2 pt-1 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setActiveSubTab('tapStudio')}
                  className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg font-bold text-xs flex items-center gap-1.5 transition"
                >
                  <Keyboard className="w-3.5 h-3.5" />
                  <span>Use Tap-to-Sync with Your Audio</span>
                </button>
              </div>
            </div>
          )}

          {searchResults.length > 0 && (
            <div className="space-y-2 pt-2">
              <span className="text-xs font-bold text-zinc-300">
                Found {searchResults.length} Songs in Database:
              </span>
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {searchResults.map((item) => (
                  <div
                    key={item.id}
                    onClick={() => handleSelectLrcResult(item)}
                    className="p-4 bg-zinc-950/80 border border-zinc-800 hover:border-emerald-500/60 hover:bg-emerald-950/20 rounded-2xl flex items-center justify-between cursor-pointer transition group"
                  >
                    <div className="space-y-1 max-w-[65%]">
                      <p className="text-sm font-bold text-zinc-100 group-hover:text-emerald-300 transition truncate">
                        {item.trackName || item.name}
                      </p>
                      <p className="text-xs text-zinc-400 truncate">
                        {item.artistName} {item.albumName ? `• ${item.albumName}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-xs font-mono text-zinc-500">
                        {item.duration ? formatSeconds(item.duration) : ''}
                      </span>
                      {item.syncedLyrics ? (
                        <span className="px-3 py-1.5 text-xs font-bold rounded-xl bg-emerald-600/20 text-emerald-300 border border-emerald-500/30 group-hover:bg-emerald-600 group-hover:text-white transition flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Load Synced Lyrics (LRC)</span>
                        </span>
                      ) : (
                        <span className="px-3 py-1.5 text-xs font-bold rounded-xl bg-cyan-600/20 text-cyan-300 border border-cyan-500/30 group-hover:bg-cyan-600 group-hover:text-white transition flex items-center gap-1.5">
                          <Keyboard className="w-3.5 h-3.5" />
                          <span>Copy to Tap Studio</span>
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: LRC File Import */}
      {activeSubTab === 'lrcFile' && (
        <div className="bg-zinc-900 border border-zinc-800 rounded-3xl p-6 space-y-4 shadow-xl">
          <div className="p-4 bg-cyan-950/30 border border-cyan-500/20 rounded-2xl text-xs text-cyan-200 flex items-start gap-3">
            <FileText className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold text-cyan-300 text-sm">
                Import Standard .LRC Lyric File
              </p>
              <p className="text-zinc-300 text-xs leading-relaxed">
                If you have an `.lrc` file from lyric websites or other karaoke tools, you can upload the file or paste its text below.
              </p>
            </div>
          </div>

          <input
            type="file"
            ref={lrcFileInputRef}
            accept=".lrc,.txt"
            onChange={handleLrcFileUpload}
            className="hidden"
          />

          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => lrcFileInputRef.current?.click()}
              className="px-4 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded-xl text-xs font-semibold flex items-center gap-2 border border-zinc-700 transition"
            >
              <Upload className="w-4 h-4 text-cyan-400" />
              <span>Select .LRC File from Computer</span>
            </button>

            <button
              type="button"
              onClick={handleParseRawLrc}
              disabled={!rawLrcText.trim()}
              className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded-xl text-xs font-bold transition disabled:opacity-40"
            >
              Parse LRC Text
            </button>
          </div>

          <textarea
            value={rawLrcText}
            onChange={(e) => setRawLrcText(e.target.value)}
            placeholder={`[00:15.20] Yume naraba dore hodo yokatta deshou
[00:22.40] Imada ni anata no koto wo yume ni miru
[00:29.80] Wasureta mono wo tori ni kaeru you ni`}
            rows={9}
            className="w-full bg-zinc-950 border border-zinc-800 rounded-2xl p-4 font-mono text-xs text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:ring-1 focus:ring-cyan-500 leading-relaxed shadow-inner"
          />
        </div>
      )}

      {/* Generated Ready-to-Sync Review Card */}
      {generatedLines.length > 0 && (
        <div className="bg-zinc-900 border border-emerald-500/40 rounded-3xl p-6 space-y-4 shadow-2xl animate-fadeIn">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-emerald-500/20 text-emerald-400 rounded-xl border border-emerald-500/30">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <h4 className="font-extrabold text-white text-base">
                  Transcription Ready: {generatedLines.length} Timestamped Lines
                </h4>
                <p className="text-xs text-zinc-400">
                  Total {generatedLines.reduce((acc, l) => acc + l.words.length, 0)} words calibrated with precision.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleApplyToStudio}
              className="px-6 py-2.5 bg-gradient-to-r from-emerald-500 via-teal-500 to-cyan-500 hover:from-emerald-400 hover:to-cyan-400 text-black font-black text-xs rounded-xl shadow-xl shadow-emerald-500/30 transition active:scale-95 flex items-center gap-2"
            >
              <Check className="w-4 h-4 stroke-[3]" />
              <span>Open in Karaoke Tester Now</span>
            </button>
          </div>

          {/* Quick list preview */}
          <div className="p-4 bg-zinc-950 rounded-2xl border border-zinc-800 max-h-48 overflow-y-auto space-y-2 text-xs font-mono">
            {generatedLines.slice(0, 6).map((l, i) => (
              <div key={i} className="flex items-center justify-between text-zinc-200 py-0.5 border-b border-zinc-900/60">
                <span className="truncate pr-3">
                  <strong className="text-emerald-400 mr-2">#{i + 1}</strong>
                  {l.text}
                </span>
                <span className="text-zinc-500 shrink-0 font-medium">
                  {formatSeconds(l.startTime)} → {formatSeconds(l.endTime)}
                </span>
              </div>
            ))}
            {generatedLines.length > 6 && (
              <p className="text-[11px] text-zinc-500 italic pt-1 text-center">
                ...and {generatedLines.length - 6} more synchronized lyric lines.
              </p>
            )}
          </div>
        </div>
      )}

      {statusMessage && (
        <div className="p-4 bg-emerald-950/40 border border-emerald-500/30 rounded-2xl text-xs text-emerald-200 font-medium flex items-center gap-2 animate-fadeIn">
          <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}
    </div>
  );
};
