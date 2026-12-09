import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Info,
  Link2,
  Loader2,
  Mic,
  MicOff,
  MousePointerClick,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Scissors,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { InstrumentalSceneMarker, KaraokeLine, KaraokeProject } from '../types/karaoke';
import { YouTubeMiniPlayer, YouTubeMiniPlayerHandle } from './YouTubeMiniPlayer';
import {
  formatCompareTime,
  mapMainToInstrumentalTime,
  normalizeSceneMarkers,
} from '../utils/instrumentalSync';

interface SearchCandidate {
  videoId: string;
  url: string;
  title: string;
  channel: string;
  durationSec: number;
  thumbnailUrl: string;
  suggestedOffsetSec: number;
}

export interface InstrumentalPatch {
  instrumentalYoutubeVideoId?: string;
  instrumentalYoutubeUrl?: string;
  instrumentalAudioFileName?: string;
  instrumentalOffsetSec?: number;
  instrumentalTrimStartSec?: number;
  instrumentalTrimEndSec?: number;
  instrumentalSceneMarkers?: InstrumentalSceneMarker[];
}

interface InstrumentalStudioPageProps {
  project: KaraokeProject;
  audioUrl: string | null;
  instrumentalAudioUrl?: string | null;
  onSelectInstrumentalAudioFile: (file: File | null, url: string | null) => void;
  onClearInstrumentalAudio: () => void;
  onUpdateInstrumental: (patch: InstrumentalPatch) => void;
  onNotify: (msg: string) => void;
}

type MonitorMode = 'mix' | 'main' | 'inst';

type DragState =
  | {
      kind: 'slide-inst';
      startClientX: number;
      origOffset: number;
    }
  | {
      kind: 'trim-in';
      startClientX: number;
      origTrimStart: number;
      origOffset: number;
      maxTrimEnd: number;
    }
  | {
      kind: 'trim-out';
      startClientX: number;
      origTrimEnd: number;
      minTrimStart: number;
      maxInstDur: number;
    }
  | {
      kind: 'marker-start' | 'marker-end' | 'marker-move';
      markerId: string;
      startClientX: number;
      origStart: number;
      origEnd: number;
    };

function extractYouTubeId(raw: string): string {
  const input = (raw || '').trim();
  if (!input) return '';
  if (/^[a-zA-Z0-9_-]{11}$/.test(input)) return input;
  try {
    const u = new URL(input.startsWith('http') ? input : `https://${input}`);
    if (u.hostname.includes('youtu.be')) {
      const seg = u.pathname.replace(/^\/+/, '').split('/')[0];
      if (seg && /^[a-zA-Z0-9_-]{11}$/.test(seg)) return seg;
    }
    const v = u.searchParams.get('v');
    if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
    const match = u.pathname.match(/\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{11})/);
    if (match) return match[1];
  } catch {
    const m = input.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([a-zA-Z0-9_-]{11})/);
    if (m) return m[1];
  }
  return '';
}

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function buildLyricEnvelopePeaks(lines: KaraokeLine[], durationSec: number, buckets = 280): number[] {
  const dur = Math.max(10, durationSec);
  const arr = new Array<number>(buckets).fill(0.08);
  for (let i = 0; i < buckets; i++) {
    const t = ((i + 0.5) / buckets) * dur;
    const hit = lines.find((l) => t >= (l.startTime || 0) && t <= (l.endTime || 0));
    if (hit) {
      const span = Math.max(0.2, (hit.endTime || 0) - (hit.startTime || 0));
      const pos = (t - (hit.startTime || 0)) / span;
      const arch = Math.sin(pos * Math.PI);
      const wave = 0.45 + 0.42 * arch + 0.1 * Math.abs(Math.sin(i * 0.9));
      arr[i] = Math.min(0.95, wave);
    } else {
      arr[i] = 0.08 + 0.04 * Math.abs(Math.sin(i * 0.45));
    }
  }
  return arr;
}

interface WaveformData {
  peaks: number[];
  rms?: number[];
}

function normalizeWaveArrays(rawPeak: number[], rawRms: number[]): WaveformData {
  const buckets = rawPeak.length;
  const sortedPeak = [...rawPeak].sort((a, b) => a - b);
  const sortedRms = [...rawRms].sort((a, b) => a - b);
  const floorPeak = sortedPeak[Math.floor(buckets * 0.03)] || 0;
  const ceilPeak = Math.max(floorPeak + 0.005, sortedPeak[Math.floor(buckets * 0.99)] || 0.35);
  const floorRms = sortedRms[Math.floor(buckets * 0.04)] || 0;
  const ceilRms = Math.max(floorRms + 0.005, sortedRms[Math.floor(buckets * 0.97)] || 0.25);

  const peaks = rawPeak.map((v) => {
    const t = Math.max(0, Math.min(1, (v - floorPeak) / (ceilPeak - floorPeak)));
    return Number((0.03 + 0.97 * Math.pow(t, 1.2)).toFixed(3));
  });
  const rms = rawRms.map((v) => {
    const t = Math.max(0, Math.min(1, (v - floorRms) / (ceilRms - floorRms)));
    return Number((0.02 + 0.92 * Math.pow(t, 1.45)).toFixed(3));
  });
  return { peaks, rms };
}

const WaveformSvg: React.FC<{
  peaks: number[];
  rms?: number[];
  color: string;
  coreColor?: string;
  opacity?: number;
  coreOpacity?: number;
}> = React.memo(({ peaks, rms, color, coreColor, opacity = 0.38, coreOpacity = 0.92 }) => {
  const { peakPath, rmsPath } = useMemo(() => {
    if (!peaks || peaks.length === 0) return { peakPath: '', rmsPath: '' };
    const n = peaks.length;
    const pParts: string[] = [];
    const rParts: string[] = [];
    const hasRms = Array.isArray(rms) && rms.length === n;

    for (let i = 0; i < n; i++) {
      const pAmp = Math.max(0.025, Math.min(1, peaks[i] || 0));
      const pH = pAmp * 94;
      const pY = 50 - pH / 2;
      const x = i + 0.1;
      pParts.push(`M${x.toFixed(2)},${pY.toFixed(1)}h0.8v${pH.toFixed(1)}h-0.8Z`);

      if (hasRms) {
        const rAmp = Math.max(0.015, Math.min(pAmp, rms[i] || 0));
        const rH = rAmp * 90;
        const rY = 50 - rH / 2;
        const rx = i + 0.18;
        rParts.push(`M${rx.toFixed(2)},${rY.toFixed(1)}h0.64v${rH.toFixed(1)}h-0.64Z`);
      }
    }
    return { peakPath: pParts.join(''), rmsPath: rParts.join('') };
  }, [peaks, rms]);

  if (!peaks || peaks.length === 0) return null;

  return (
    <svg
      viewBox={`0 0 ${peaks.length} 100`}
      preserveAspectRatio="none"
      className="w-full h-full pointer-events-none block"
      aria-hidden="true"
    >
      <line
        x1="0"
        y1="25"
        x2={peaks.length}
        y2="25"
        stroke={color}
        strokeOpacity={0.1}
        strokeWidth="0.4"
      />
      <line
        x1="0"
        y1="50"
        x2={peaks.length}
        y2="50"
        stroke={color}
        strokeOpacity={0.32}
        strokeWidth="0.6"
      />
      <line
        x1="0"
        y1="75"
        x2={peaks.length}
        y2="75"
        stroke={color}
        strokeOpacity={0.1}
        strokeWidth="0.4"
      />
      <path d={peakPath} fill={color} fillOpacity={opacity} />
      {rmsPath && (
        <path d={rmsPath} fill={coreColor || color} fillOpacity={coreOpacity} />
      )}
    </svg>
  );
});

export const InstrumentalStudioPage: React.FC<InstrumentalStudioPageProps> = ({
  project,
  audioUrl,
  instrumentalAudioUrl,
  onSelectInstrumentalAudioFile,
  onClearInstrumentalAudio,
  onUpdateInstrumental,
  onNotify,
}) => {
  const song = project.song;
  const mainYoutubeVideoId = song.youtubeVideoId || '';
  const isMainYouTube = Boolean(mainYoutubeVideoId && !audioUrl);
  const isMainLocalAudio = Boolean(audioUrl);

  const isInstLocalAudio = Boolean(instrumentalAudioUrl);
  const instVideoId = isInstLocalAudio ? '' : song.instrumentalYoutubeVideoId || '';
  const hasInstTrack = Boolean(instrumentalAudioUrl || instVideoId);
  const instAudioFileName = song.instrumentalAudioFileName || '';
  const instUrl =
    song.instrumentalYoutubeUrl ||
    (instVideoId ? `https://www.youtube.com/watch?v=${instVideoId}` : '');
  const propOffsetSec = typeof song.instrumentalOffsetSec === 'number' ? song.instrumentalOffsetSec : 0;
  const propTrimStartSec =
    typeof song.instrumentalTrimStartSec === 'number' ? Math.max(0, song.instrumentalTrimStartSec) : 0;
  const propTrimEndSec =
    typeof song.instrumentalTrimEndSec === 'number' && song.instrumentalTrimEndSec > 0
      ? song.instrumentalTrimEndSec
      : undefined;
  const propSceneMarkers = useMemo(
    () => normalizeSceneMarkers(song.instrumentalSceneMarkers),
    [song.instrumentalSceneMarkers]
  );

  // Local 60fps drag draft (prevents parent App re-renders & YouTube seek spam while dragging)
  const [dragDraft, setDragDraft] = useState<{
    offsetSec?: number;
    trimStartSec?: number;
    trimEndSec?: number;
    sceneMarkers?: InstrumentalSceneMarker[];
    lockedTotalSec?: number;
  } | null>(null);
  const dragDraftRef = useRef(dragDraft);
  dragDraftRef.current = dragDraft;

  const offsetSec = dragDraft?.offsetSec ?? propOffsetSec;
  const trimStartSec = dragDraft?.trimStartSec ?? propTrimStartSec;
  const trimEndSec = dragDraft?.trimEndSec ?? propTrimEndSec;
  const sceneMarkers = dragDraft?.sceneMarkers ?? propSceneMarkers;

  // Source search & Link / Upload Audio state
  const [urlInput, setUrlInput] = useState<string>(instUrl);
  const [resolvedTitle, setResolvedTitle] = useState<string>('');
  const [instDurationSec, setInstDurationSec] = useState<number>(0);
  const [isResolvingLink, setIsResolvingLink] = useState<boolean>(false);
  const [showFormatInfo, setShowFormatInfo] = useState<boolean>(false);
  const [isDragOverDropBar, setIsDragOverDropBar] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>(() => {
    const cleanArtist = (song.artist || '')
      .replace(/^(?:Unknown Artist|YouTube Artist|Audio Track)$/i, '')
      .trim();
    const cleanTitle = (song.title || '').trim();
    return [cleanArtist, cleanTitle, 'instrumental'].filter(Boolean).join(' ');
  });
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [searchResults, setSearchResults] = useState<SearchCandidate[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [instEmbedError, setInstEmbedError] = useState<number | null>(null);

  // Playback & monitor state
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [mainTime, setMainTime] = useState<number>(0);
  const [monitorMode, setMonitorMode] = useState<MonitorMode>('mix');
  const [mainVol, setMainVol] = useState<number>(() =>
    typeof song.mainVolume === 'number' ? song.mainVolume : 100
  );
  const [instVol, setInstVol] = useState<number>(() =>
    typeof song.instrumentalVolume === 'number' ? song.instrumentalVolume : 100
  );
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [wheelMode, setWheelMode] = useState<'zoom' | 'pan'>('zoom');
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null);
  const [pendingSceneStart, setPendingSceneStart] = useState<number | null>(null);

  // Audio waveform graphs for both bars (dual peaks + rms arrays)
  const [mainWaveData, setMainWaveData] = useState<WaveformData | null>(null);
  const [mainWaveSource, setMainWaveSource] = useState<'audio' | 'youtube' | 'lyrics' | 'loading'>('lyrics');
  const [mainWaveRetryTick, setMainWaveRetryTick] = useState<number>(0);
  const [instWaveData, setInstWaveData] = useState<WaveformData | null>(null);
  const [instWaveLoading, setInstWaveLoading] = useState<boolean>(false);
  const [instWaveRetryTick, setInstWaveRetryTick] = useState<number>(0);

  const ytMainRef = useRef<YouTubeMiniPlayerHandle | null>(null);
  const ytInstRef = useRef<YouTubeMiniPlayerHandle | null>(null);
  const localAudioRef = useRef<HTMLAudioElement | null>(null);
  const localInstAudioRef = useRef<HTMLAudioElement | null>(null);
  const instWaveFileInputRef = useRef<HTMLInputElement | null>(null);
  const instUploadInputRef = useRef<HTMLInputElement | null>(null);
  const timelineWrapRef = useRef<HTMLDivElement | null>(null);
  const timelineTrackRef = useRef<HTMLDivElement | null>(null);
  const hoverGuideRef = useRef<HTMLDivElement | null>(null);
  const hoverLabelRef = useRef<HTMLSpanElement | null>(null);

  const isPlayingRef = useRef<boolean>(isPlaying);
  isPlayingRef.current = isPlaying;
  const mainTimeRef = useRef<number>(mainTime);
  mainTimeRef.current = mainTime;
  const zoomLevelRef = useRef<number>(zoomLevel);
  zoomLevelRef.current = zoomLevel;
  const wheelModeRef = useRef<'zoom' | 'pan'>(wheelMode);
  wheelModeRef.current = wheelMode;
  const lastSyncAttemptRef = useRef<number>(0);
  const simRafRef = useRef<number | null>(null);
  const simLastTickRef = useRef<number>(Date.now());
  const dragStateRef = useRef<DragState | null>(null);

  useEffect(() => {
    setUrlInput(instUrl);
    setInstEmbedError(null);
  }, [instUrl, instVideoId]);

  useEffect(() => {
    const cleanArtist = (song.artist || '')
      .replace(/^(?:Unknown Artist|YouTube Artist|Audio Track)$/i, '')
      .trim();
    const cleanTitle = (song.title || '').trim();
    setSearchQuery((prev) =>
      prev.trim() ? prev : [cleanArtist, cleanTitle, 'instrumental'].filter(Boolean).join(' ')
    );
  }, [song.title, song.artist]);

  // Decode local audio OR fetch high-res YouTube PCM waveform (peaks + rms) for Bar 1 (Main Song)
  useEffect(() => {
    let cancelled = false;
    if (isMainLocalAudio && audioUrl) {
      setMainWaveSource('loading');
      (async () => {
        try {
          const resp = await fetch(audioUrl);
          const arrBuf = await resp.arrayBuffer();
          const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          const ctx = new AudioCtx();
          const decoded = await ctx.decodeAudioData(arrBuf);
          const channel = decoded.getChannelData(0);
          const buckets = 1000;
          const step = Math.max(1, Math.floor(channel.length / buckets));
          const rawPeak: number[] = new Array(buckets).fill(0);
          const rawRms: number[] = new Array(buckets).fill(0);
          for (let i = 0; i < buckets; i++) {
            const start = i * step;
            const end = Math.min(channel.length, start + step);
            let maxAbs = 0;
            let sumSq = 0;
            for (let j = start; j < end; j++) {
              const v = Math.abs(channel[j]);
              if (v > maxAbs) maxAbs = v;
              sumSq += v * v;
            }
            const rmsVal = end > start ? Math.sqrt(sumSq / (end - start)) : 0;
            rawPeak[i] = maxAbs;
            rawRms[i] = rmsVal;
          }
          const normalized = normalizeWaveArrays(rawPeak, rawRms);
          await ctx.close().catch(() => {});
          if (!cancelled) {
            setMainWaveData(normalized);
            setMainWaveSource('audio');
          }
        } catch {
          if (!cancelled) {
            setMainWaveData(null);
            setMainWaveSource('lyrics');
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    if (isMainYouTube && mainYoutubeVideoId) {
      setMainWaveSource('loading');
      fetch(`/api/audio-waveform?videoId=${encodeURIComponent(mainYoutubeVideoId)}&buckets=1000&duration=${Math.round(song.duration || 0)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (cancelled) return;
          if (Array.isArray(data?.peaks) && data.peaks.length > 0) {
            setMainWaveData({
              peaks: data.peaks,
              rms: Array.isArray(data.rms) && data.rms.length === data.peaks.length ? data.rms : undefined,
            });
            setMainWaveSource('youtube');
          } else {
            setMainWaveData(null);
            setMainWaveSource('lyrics');
          }
        })
        .catch(() => {
          if (!cancelled) {
            setMainWaveData(null);
            setMainWaveSource('lyrics');
          }
        });
      return () => {
        cancelled = true;
      };
    }

    setMainWaveData(null);
    setMainWaveSource('lyrics');
    return () => {
      cancelled = true;
    };
  }, [isMainLocalAudio, audioUrl, isMainYouTube, mainYoutubeVideoId, song.duration, mainWaveRetryTick]);

  // Decode local instrumental audio OR fetch YouTube PCM waveform (peaks + rms) for Bar 2
  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    if (isInstLocalAudio && instrumentalAudioUrl) {
      setInstWaveLoading(true);
      (async () => {
        try {
          const resp = await fetch(instrumentalAudioUrl);
          const arrBuf = await resp.arrayBuffer();
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          const ctx = new AudioCtx();
          const decoded = await ctx.decodeAudioData(arrBuf);
          const channel = decoded.getChannelData(0);
          const buckets = 1000;
          const step = Math.max(1, Math.floor(channel.length / buckets));
          const rawPeak: number[] = new Array(buckets).fill(0);
          const rawRms: number[] = new Array(buckets).fill(0);
          for (let i = 0; i < buckets; i++) {
            const start = i * step;
            const end = Math.min(channel.length, start + step);
            let maxAbs = 0;
            let sumSq = 0;
            for (let j = start; j < end; j++) {
              const v = Math.abs(channel[j]);
              if (v > maxAbs) maxAbs = v;
              sumSq += v * v;
            }
            const rmsVal = end > start ? Math.sqrt(sumSq / (end - start)) : 0;
            rawPeak[i] = maxAbs;
            rawRms[i] = rmsVal;
          }
          const normalized = normalizeWaveArrays(rawPeak, rawRms);
          await ctx.close().catch(() => {});
          if (!cancelled) {
            setInstWaveData(normalized);
            if (decoded.duration > 0) {
              setInstDurationSec(Math.round(decoded.duration));
            }
          }
        } catch {
          if (!cancelled) setInstWaveData(null);
        } finally {
          if (!cancelled) setInstWaveLoading(false);
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    if (!instVideoId) {
      setInstWaveData(null);
      setInstWaveLoading(false);
      return;
    }

    const fetchInstWave = async (attempt: number) => {
      if (cancelled) return;
      setInstWaveLoading(true);
      try {
        const res = await fetch(
          `/api/audio-waveform?videoId=${encodeURIComponent(instVideoId)}&buckets=1000&duration=${Math.round(instDurationSec || song.duration || 0)}`
        );
        const data = res.ok ? await res.json() : null;
        if (cancelled) return;
        if (Array.isArray(data?.peaks) && data.peaks.length > 0) {
          setInstWaveData({
            peaks: data.peaks,
            rms: Array.isArray(data.rms) && data.rms.length === data.peaks.length ? data.rms : undefined,
          });
          if (typeof data.durationSec === 'number' && data.durationSec > 0 && instDurationSec <= 0) {
            setInstDurationSec(data.durationSec);
          }
          setInstWaveLoading(false);
          return;
        }
      } catch {
        // fall through to retry/clear
      }
      if (cancelled) return;
      if (attempt < 1) {
        retryTimer = setTimeout(() => {
          if (!cancelled) void fetchInstWave(attempt + 1);
        }, 1200);
      } else {
        setInstWaveData(null);
        setInstWaveLoading(false);
      }
    };

    void fetchInstWave(0);
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [isInstLocalAudio, instrumentalAudioUrl, instVideoId, instWaveRetryTick]);

  const handleLoadLocalInstWave = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setInstWaveLoading(true);
    try {
      const arrBuf = await file.arrayBuffer();
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const decoded = await ctx.decodeAudioData(arrBuf);
      const channel = decoded.getChannelData(0);
      const buckets = 1000;
      const step = Math.max(1, Math.floor(channel.length / buckets));
      const rawPeak: number[] = new Array(buckets).fill(0);
      const rawRms: number[] = new Array(buckets).fill(0);
      for (let i = 0; i < buckets; i++) {
        const start = i * step;
        const end = Math.min(channel.length, start + step);
        let maxAbs = 0;
        let sumSq = 0;
        for (let j = start; j < end; j++) {
          const v = Math.abs(channel[j]);
          if (v > maxAbs) maxAbs = v;
          sumSq += v * v;
        }
        const rmsVal = end > start ? Math.sqrt(sumSq / (end - start)) : 0;
        rawPeak[i] = maxAbs;
        rawRms[i] = rmsVal;
      }
      const normalized = normalizeWaveArrays(rawPeak, rawRms);
      if (decoded.duration > 0 && instDurationSec <= 0) {
        setInstDurationSec(Math.round(decoded.duration));
      }
      await ctx.close().catch(() => {});
      setInstWaveData(normalized);
      onNotify(`Audio wave loaded from ${file.name}`);
    } catch {
      onNotify('Failed to decode audio file for waveform.');
    } finally {
      setInstWaveLoading(false);
    }
  };

  const effectiveMainDuration = useMemo(() => {
    const maxLine = (song.lines || []).reduce(
      (max, l) => Math.max(max, Number(l.endTime) || 0),
      0
    );
    return Math.max(song.duration || 0, maxLine + 2, 60);
  }, [song.duration, song.lines]);

  const effectiveInstDuration = useMemo(() => {
    if (instDurationSec > 0) return instDurationSec;
    if (trimEndSec && trimEndSec > trimStartSec) return trimEndSec;
    return effectiveMainDuration;
  }, [instDurationSec, trimEndSec, trimStartSec, effectiveMainDuration]);

  const activeTrimEnd = useMemo(() => {
    if (trimEndSec && trimEndSec > trimStartSec + 0.2) {
      return Math.min(trimEndSec, effectiveInstDuration || trimEndSec);
    }
    return effectiveInstDuration;
  }, [trimEndSec, trimStartSec, effectiveInstDuration]);

  const mappedPosition = useMemo(
    () =>
      mapMainToInstrumentalTime(
        mainTime,
        {
          offsetSec,
          trimStartSec,
          trimEndSec: activeTrimEnd,
          sceneMarkers,
        },
        effectiveInstDuration,
        isPlaying
      ),
    [mainTime, offsetSec, trimStartSec, activeTrimEnd, sceneMarkers, effectiveInstDuration, isPlaying]
  );

  // Latest config refs for low-latency RAF & callbacks
  const configRef = useRef({
    offsetSec,
    trimStartSec,
    trimEndSec: activeTrimEnd,
    sceneMarkers,
    effectiveInstDuration,
    monitorMode,
    mainVol,
    instVol,
  });
  configRef.current = {
    offsetSec,
    trimStartSec,
    trimEndSec: activeTrimEnd,
    sceneMarkers,
    effectiveInstDuration,
    monitorMode,
    mainVol,
    instVol,
  };

  // Sync audio volumes + mute states cleanly
  const applyMonitorAudioLevels = useCallback(() => {
    const cfg = configRef.current;
    const hearMain = cfg.monitorMode === 'mix' || cfg.monitorMode === 'main';
    const hearInst = cfg.monitorMode === 'mix' || cfg.monitorMode === 'inst';

    if (ytMainRef.current) {
      if (hearMain) {
        ytMainRef.current.unMute();
        ytMainRef.current.setVolume(cfg.mainVol);
      } else {
        ytMainRef.current.mute();
      }
    }
    if (localAudioRef.current) {
      localAudioRef.current.muted = !hearMain;
      localAudioRef.current.volume = Math.max(0, Math.min(1, cfg.mainVol / 100));
    }
    if (ytInstRef.current) {
      if (hearInst) {
        ytInstRef.current.unMute();
        ytInstRef.current.setVolume(cfg.instVol);
      } else {
        ytInstRef.current.mute();
      }
    }
    if (localInstAudioRef.current) {
      localInstAudioRef.current.muted = !hearInst;
      localInstAudioRef.current.volume = Math.max(0, Math.min(1, cfg.instVol / 100));
    }
  }, []);

  useEffect(() => {
    applyMonitorAudioLevels();
  }, [monitorMode, mainVol, instVol, applyMonitorAudioLevels]);

  const syncInstrumentalPlayer = useCallback(
    (curMain: number, playing: boolean, forceSeek: boolean = false) => {
      if (!hasInstTrack) return;
      const cfg = configRef.current;
      const mapped = mapMainToInstrumentalTime(
        curMain,
        {
          offsetSec: cfg.offsetSec,
          trimStartSec: cfg.trimStartSec,
          trimEndSec: cfg.trimEndSec,
          sceneMarkers: cfg.sceneMarkers,
        },
        cfg.effectiveInstDuration,
        playing
      );

      applyMonitorAudioLevels();

      if (isInstLocalAudio && localInstAudioRef.current) {
        const el = localInstAudioRef.current;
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

      if (!instVideoId || !ytInstRef.current) return;
      const state = ytInstRef.current.getPlayerState();
      const rawCur = ytInstRef.current.getRawCurrentTime();
      const now = Date.now();

      if (
        forceSeek ||
        (state !== 3 &&
          state !== -1 &&
          Math.abs(rawCur - mapped.instTime) > 0.45 &&
          now - lastSyncAttemptRef.current > 1200)
      ) {
        const idleAtStart = !playing && (state === -1 || state === 5) && mapped.instTime <= 0.15;
        if (!idleAtStart) {
          lastSyncAttemptRef.current = now;
          ytInstRef.current.seekTo(mapped.instTime, true);
        }
      }

      if (mapped.shouldInstPlay) {
        if (state !== 1 && state !== 3) {
          ytInstRef.current.play();
        }
      } else if (state === 1 || state === 3) {
        ytInstRef.current.pause();
      }
    },
    [hasInstTrack, isInstLocalAudio, instVideoId, applyMonitorAudioLevels]
  );

  // Keep instrumental locked when config settles (skip YouTube iframe seeks mid-drag for 60fps smoothness)
  useEffect(() => {
    if (dragStateRef.current) return;
    syncInstrumentalPlayer(mainTimeRef.current, isPlayingRef.current, isPlayingRef.current);
  }, [propOffsetSec, propTrimStartSec, propTrimEndSec, propSceneMarkers, instVideoId, instrumentalAudioUrl, syncInstrumentalPlayer]);

  // Fallback synthetic timer when neither main YouTube nor local audio is loaded (e.g. imported SRT/LRC + instrumental)
  useEffect(() => {
    if (!isPlaying || isMainYouTube || isMainLocalAudio) {
      if (simRafRef.current !== null) {
        cancelAnimationFrame(simRafRef.current);
        simRafRef.current = null;
      }
      return;
    }
    simLastTickRef.current = Date.now();
    let t = mainTimeRef.current;
    const tick = () => {
      const now = Date.now();
      const dt = (now - simLastTickRef.current) / 1000;
      simLastTickRef.current = now;
      t += dt;
      if (t >= effectiveMainDuration) {
        t = effectiveMainDuration;
        mainTimeRef.current = t;
        setMainTime(t);
        setIsPlaying(false);
        ytInstRef.current?.pause();
        localInstAudioRef.current?.pause();
        return;
      }
      mainTimeRef.current = t;
      setMainTime(t);
      syncInstrumentalPlayer(t, true, false);
      simRafRef.current = requestAnimationFrame(tick);
    };
    simRafRef.current = requestAnimationFrame(tick);
    return () => {
      if (simRafRef.current !== null) cancelAnimationFrame(simRafRef.current);
    };
  }, [isPlaying, isMainYouTube, isMainLocalAudio, effectiveMainDuration, syncInstrumentalPlayer]);

  // Local MP3/WAV RAF loop when Main Song is local audio file
  useEffect(() => {
    if (!isPlaying || !isMainLocalAudio || !localAudioRef.current) return;
    let rafId: number | null = null;
    const tick = () => {
      if (!localAudioRef.current) return;
      const t = localAudioRef.current.currentTime;
      mainTimeRef.current = t;
      setMainTime(t);
      syncInstrumentalPlayer(t, true, false);
      if (isPlayingRef.current) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [isPlaying, isMainLocalAudio, syncInstrumentalPlayer]);

  const handleMainYouTubeTimeUpdate = useCallback(
    (cur: number) => {
      mainTimeRef.current = cur;
      setMainTime(cur);
      if (isPlayingRef.current) {
        syncInstrumentalPlayer(cur, true, false);
      }
    },
    [syncInstrumentalPlayer]
  );

  const startPlayMode = (mode: MonitorMode) => {
    setMonitorMode(mode);
    configRef.current.monitorMode = mode;
    applyMonitorAudioLevels();

    if (isMainYouTube && ytMainRef.current) {
      ytMainRef.current.play();
    } else if (isMainLocalAudio && localAudioRef.current) {
      localAudioRef.current.play().catch(() => {});
    }
    if (hasInstTrack) {
      const cfg = configRef.current;
      const mapped = mapMainToInstrumentalTime(
        mainTimeRef.current,
        {
          offsetSec: cfg.offsetSec,
          trimStartSec: cfg.trimStartSec,
          trimEndSec: cfg.trimEndSec,
          sceneMarkers: cfg.sceneMarkers,
        },
        cfg.effectiveInstDuration,
        true
      );
      if (isInstLocalAudio && localInstAudioRef.current) {
        try {
          localInstAudioRef.current.currentTime = mapped.instTime;
        } catch {
          // ignore
        }
        if (mapped.shouldInstPlay) {
          localInstAudioRef.current.play().catch(() => {});
        } else {
          localInstAudioRef.current.pause();
        }
      } else if (instVideoId && ytInstRef.current) {
        lastSyncAttemptRef.current = Date.now();
        ytInstRef.current.seekTo(mapped.instTime, true);
        if (mapped.shouldInstPlay) {
          ytInstRef.current.play();
        } else {
          ytInstRef.current.pause();
        }
      }
    }
    setIsPlaying(true);
  };

  const handlePauseAll = () => {
    ytMainRef.current?.pause();
    localAudioRef.current?.pause();
    ytInstRef.current?.pause();
    localInstAudioRef.current?.pause();
    setIsPlaying(false);
  };

  const togglePlayMode = (mode: MonitorMode) => {
    if (isPlaying && monitorMode === mode) {
      handlePauseAll();
      return;
    }
    startPlayMode(mode);
  };

  const handleSeekMain = useCallback(
    (targetTime: number) => {
      const clamped = Math.max(0, Math.min(effectiveMainDuration, targetTime));
      mainTimeRef.current = clamped;
      setMainTime(clamped);
      if (isMainYouTube && ytMainRef.current) {
        ytMainRef.current.seekTo(clamped, true);
      }
      if (isMainLocalAudio && localAudioRef.current) {
        localAudioRef.current.currentTime = clamped;
      }
      syncInstrumentalPlayer(clamped, isPlayingRef.current, true);
    },
    [effectiveMainDuration, isMainYouTube, isMainLocalAudio, syncInstrumentalPlayer]
  );

  // Auto-search YouTube instrumental candidates
  const handleSearchInstrumental = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setIsSearching(true);
    setSearchError(null);
    try {
      const res = await fetch('/api/search-instrumental', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: song.title,
          artist: song.artist,
          query: searchQuery.trim() || undefined,
          mainVideoId: mainYoutubeVideoId,
          mainDurationSec: effectiveMainDuration,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSearchError(data?.error || 'Failed to search YouTube instrumental tracks.');
        setSearchResults([]);
      } else {
        const list: SearchCandidate[] = Array.isArray(data?.results) ? data.results : [];
        setSearchResults(list);
        if (list.length === 0) {
          setSearchError('No instrumental candidates found. Try different keywords or paste a YouTube URL.');
        }
      }
    } catch {
      setSearchError('Network error while searching instrumental tracks.');
    } finally {
      setIsSearching(false);
    }
  };

  const applyPatch = useCallback(
    (partial: Partial<InstrumentalPatch>) => {
      onUpdateInstrumental({
        instrumentalYoutubeVideoId:
          partial.instrumentalYoutubeVideoId !== undefined
            ? partial.instrumentalYoutubeVideoId
            : instVideoId || undefined,
        instrumentalYoutubeUrl:
          partial.instrumentalYoutubeUrl !== undefined
            ? partial.instrumentalYoutubeUrl
            : instUrl || undefined,
        instrumentalAudioFileName:
          partial.instrumentalAudioFileName !== undefined
            ? partial.instrumentalAudioFileName
            : instAudioFileName || undefined,
        instrumentalOffsetSec:
          partial.instrumentalOffsetSec !== undefined
            ? Number(partial.instrumentalOffsetSec.toFixed(2))
            : Number(offsetSec.toFixed(2)),
        instrumentalTrimStartSec:
          partial.instrumentalTrimStartSec !== undefined
            ? Number(Math.max(0, partial.instrumentalTrimStartSec).toFixed(2))
            : Number(trimStartSec.toFixed(2)),
        instrumentalTrimEndSec:
          partial.instrumentalTrimEndSec !== undefined
            ? partial.instrumentalTrimEndSec
            : trimEndSec,
        instrumentalSceneMarkers:
          partial.instrumentalSceneMarkers !== undefined
            ? partial.instrumentalSceneMarkers
            : sceneMarkers,
      });
    },
    [instVideoId, instUrl, instAudioFileName, offsetSec, trimStartSec, trimEndSec, sceneMarkers, onUpdateInstrumental]
  );

  const handleSelectCandidate = (cand: SearchCandidate) => {
    onClearInstrumentalAudio();
    setUrlInput(cand.url);
    setResolvedTitle(cand.title);
    setInstDurationSec(cand.durationSec);
    setInstEmbedError(null);
    applyPatch({
      instrumentalYoutubeVideoId: cand.videoId,
      instrumentalYoutubeUrl: cand.url,
      instrumentalAudioFileName: '',
      instrumentalOffsetSec: cand.suggestedOffsetSec || 0,
      instrumentalTrimStartSec: 0,
      instrumentalTrimEndSec: cand.durationSec > 0 ? cand.durationSec : undefined,
    });
    onNotify(`Instrumental loaded: ${cand.title}`);
  };

  const handleResolvePastedUrl = async (raw: string) => {
    setUrlInput(raw);
    const trimmed = raw.trim();
    if (!trimmed) return;

    const ytVid = extractYouTubeId(trimmed);
    const isSpotifyLink = /spotify\.com\/(?:intl-[a-z-]+\/)?track\/[a-zA-Z0-9]{22}/i.test(trimmed) ||
      /^https?:\/\/(?:spotify\.link|spoti\.fi)\/[a-zA-Z0-9]+/i.test(trimmed);
    if (!ytVid && !isSpotifyLink) return;

    onClearInstrumentalAudio();
    setInstEmbedError(null);
    setIsResolvingLink(true);
    let resolvedVid = ytVid;
    let nextDur = 0;
    try {
      const res = await fetch(`/api/resolve-song-link?url=${encodeURIComponent(trimmed)}`);
      if (res.ok) {
        const data = await res.json();
        if (data?.youtubeVideoId && !resolvedVid) {
          resolvedVid = String(data.youtubeVideoId);
        }
        if (data?.title) setResolvedTitle(String(data.title));
        nextDur = Number(data?.duration || 0);
        if (nextDur > 0) setInstDurationSec(nextDur);
      }
    } catch {
      // ignore metadata lookup failure
    } finally {
      setIsResolvingLink(false);
    }

    if (!resolvedVid) {
      onNotify('Could not resolve link to an instrumental track. Try another YouTube/Spotify URL or upload an audio file.');
      return;
    }

    const estOffset =
      effectiveMainDuration > 0 && nextDur > 0 && Math.abs(nextDur - effectiveMainDuration) <= 45
        ? Number((nextDur - effectiveMainDuration).toFixed(2))
        : offsetSec;

    applyPatch({
      instrumentalYoutubeVideoId: resolvedVid,
      instrumentalYoutubeUrl: trimmed || `https://www.youtube.com/watch?v=${resolvedVid}`,
      instrumentalAudioFileName: '',
      instrumentalOffsetSec: estOffset,
      instrumentalTrimStartSec: 0,
      instrumentalTrimEndSec: nextDur > 0 ? nextDur : undefined,
    });
  };

  const handleInstAudioFileSelected = (file: File) => {
    const MAX_BYTES = 35 * 1024 * 1024;
    if (file.size > MAX_BYTES) {
      onNotify(`File size (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds 35 MB limit.`);
      return;
    }
    setIsPlaying(false);
    ytInstRef.current?.pause();
    localInstAudioRef.current?.pause();
    setInstEmbedError(null);
    setUrlInput('');
    setResolvedTitle(file.name);
    setInstDurationSec(0);
    const objUrl = URL.createObjectURL(file);
    onSelectInstrumentalAudioFile(file, objUrl);
    applyPatch({
      instrumentalYoutubeVideoId: '',
      instrumentalYoutubeUrl: '',
      instrumentalAudioFileName: file.name,
      instrumentalOffsetSec: 0,
      instrumentalTrimStartSec: 0,
      instrumentalTrimEndSec: undefined,
    });
    onNotify(`Instrumental audio "${file.name}" loaded!`);
  };

  const handleInstUploadChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) handleInstAudioFileSelected(file);
  };

  const handleInstDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOverDropBar(false);
    const droppedFile = e.dataTransfer.files?.[0];
    if (droppedFile && (droppedFile.type.startsWith('audio/') || /\.(mp3|wav|flac|m4a|ogg|aac)$/i.test(droppedFile.name))) {
      handleInstAudioFileSelected(droppedFile);
      return;
    }
    const text = e.dataTransfer.getData('text/plain')?.trim();
    if (text) {
      void handleResolvePastedUrl(text);
    }
  };

  // Timeline Geometry: total seconds displayed on compare ruler (locked during drag so reference bar never jitters)
  const computedTotalTimelineSec = useMemo(() => {
    const visualStart = -offsetSec;
    const visualClipLen = Math.max(0, activeTrimEnd - trimStartSec);
    const pausedSpan = sceneMarkers.reduce((acc, m) => acc + (m.mainEndTime - m.mainStartTime), 0);
    return Math.max(effectiveMainDuration, visualStart + visualClipLen + pausedSpan + 5, 60);
  }, [effectiveMainDuration, offsetSec, activeTrimEnd, trimStartSec, sceneMarkers]);
  const totalTimelineSec = dragDraft?.lockedTotalSec ?? computedTotalTimelineSec;

  // Split trimmed instrumental into visual audible segments across Scene Markers so user sees scene holds directly
  const visualInstSegments = useMemo(() => {
    const visualStart = -offsetSec;
    const clipDuration = Math.max(0.2, activeTrimEnd - trimStartSec);
    const segments: Array<{
      mainFrom: number;
      mainTo: number;
      instFrom: number;
      instTo: number;
    }> = [];

    let cursorMain = visualStart;
    let remainingInst = clipDuration;
    let cursorInst = trimStartSec;

    for (const marker of sceneMarkers) {
      if (remainingInst <= 0.05) break;
      if (marker.mainEndTime <= cursorMain) continue;
      if (marker.mainStartTime > cursorMain) {
        const segLen = Math.min(remainingInst, marker.mainStartTime - cursorMain);
        segments.push({
          mainFrom: cursorMain,
          mainTo: cursorMain + segLen,
          instFrom: cursorInst,
          instTo: cursorInst + segLen,
        });
        cursorInst += segLen;
        remainingInst -= segLen;
        cursorMain += segLen;
      }
      if (remainingInst > 0.05 && marker.mainEndTime > cursorMain) {
        cursorMain = marker.mainEndTime;
      }
    }

    if (remainingInst > 0.05) {
      segments.push({
        mainFrom: cursorMain,
        mainTo: cursorMain + remainingInst,
        instFrom: cursorInst,
        instTo: cursorInst + remainingInst,
      });
    }

    return {
      segments,
      visualStart,
      visualEnd:
        segments.length > 0 ? segments[segments.length - 1].mainTo : visualStart + clipDuration,
    };
  }, [offsetSec, activeTrimEnd, trimStartSec, sceneMarkers]);

  // Pre-memoize Bar 1 & Bar 2 dual-layer waveforms so dragging/trimming performs ZERO SVG path work
  const mainFallbackPeaks = useMemo(
    () => buildLyricEnvelopePeaks(song.lines || [], effectiveMainDuration, 400),
    [song.lines, effectiveMainDuration]
  );
  const mainWaveformNode = useMemo(
    () => (
      <WaveformSvg
        peaks={mainWaveData?.peaks || mainFallbackPeaks}
        rms={mainWaveData?.rms}
        color="#ec4899"
        coreColor="#f9a8d4"
        opacity={mainWaveData ? 0.36 : 0.28}
        coreOpacity={mainWaveData ? 0.92 : 0.48}
      />
    ),
    [mainWaveData, mainFallbackPeaks]
  );
  const fullInstWaveformNode = useMemo(() => {
    if (!instWaveData || instWaveData.peaks.length === 0) return null;
    return (
      <WaveformSvg
        peaks={instWaveData.peaks}
        rms={instWaveData.rms}
        color="#10b981"
        coreColor="#6ee7b7"
        opacity={0.38}
        coreOpacity={0.95}
      />
    );
  }, [instWaveData]);

  // 60fps RAF-throttled local drag preview; commits once to parent + YouTube on pointerup
  useEffect(() => {
    let rafPending = false;
    let latestClientX = 0;

    const flushDragFrame = () => {
      rafPending = false;
      const drag = dragStateRef.current;
      const trackEl = timelineTrackRef.current;
      if (!drag || !trackEl) return;
      const width = trackEl.getBoundingClientRect().width;
      if (width <= 0) return;

      const baseTotalSec = dragDraftRef.current?.lockedTotalSec ?? computedTotalTimelineSec;
      const deltaPx = latestClientX - drag.startClientX;
      const deltaSec = (deltaPx / width) * baseTotalSec;

      if (drag.kind === 'slide-inst') {
        const nextOffset = Number((drag.origOffset - deltaSec).toFixed(2));
        setDragDraft((prev) => ({
          ...(prev || {}),
          lockedTotalSec: prev?.lockedTotalSec ?? baseTotalSec,
          offsetSec: nextOffset,
        }));
      } else if (drag.kind === 'trim-in') {
        const maxDelta = Math.max(0, drag.maxTrimEnd - 0.5 - drag.origTrimStart);
        const minDelta = -drag.origTrimStart;
        const clampedDelta = Math.max(minDelta, Math.min(maxDelta, deltaSec));
        const nextTrimStart = Number((drag.origTrimStart + clampedDelta).toFixed(2));
        const nextOffset = Number((drag.origOffset - clampedDelta).toFixed(2));
        setDragDraft((prev) => ({
          ...(prev || {}),
          lockedTotalSec: prev?.lockedTotalSec ?? baseTotalSec,
          trimStartSec: nextTrimStart,
          offsetSec: nextOffset,
        }));
      } else if (drag.kind === 'trim-out') {
        const minEnd = drag.minTrimStart + 0.5;
        const maxEnd = drag.maxInstDur > minEnd ? drag.maxInstDur : drag.origTrimEnd + 60;
        const nextTrimEnd = Number(
          Math.max(minEnd, Math.min(maxEnd, drag.origTrimEnd + deltaSec)).toFixed(2)
        );
        setDragDraft((prev) => ({
          ...(prev || {}),
          lockedTotalSec: prev?.lockedTotalSec ?? baseTotalSec,
          trimEndSec: nextTrimEnd,
        }));
      } else if (drag.kind === 'marker-start') {
        const nextStart = Number(
          Math.max(0, Math.min(drag.origEnd - 0.25, drag.origStart + deltaSec)).toFixed(2)
        );
        setDragDraft((prev) => ({
          ...(prev || {}),
          lockedTotalSec: prev?.lockedTotalSec ?? baseTotalSec,
          sceneMarkers: propSceneMarkers.map((m) =>
            m.id === drag.markerId ? { ...m, mainStartTime: nextStart } : m
          ),
        }));
      } else if (drag.kind === 'marker-end') {
        const nextEnd = Number(
          Math.max(drag.origStart + 0.25, Math.min(effectiveMainDuration, drag.origEnd + deltaSec)).toFixed(2)
        );
        setDragDraft((prev) => ({
          ...(prev || {}),
          lockedTotalSec: prev?.lockedTotalSec ?? baseTotalSec,
          sceneMarkers: propSceneMarkers.map((m) =>
            m.id === drag.markerId ? { ...m, mainEndTime: nextEnd } : m
          ),
        }));
      } else if (drag.kind === 'marker-move') {
        const len = drag.origEnd - drag.origStart;
        const nextStart = Number(
          Math.max(0, Math.min(effectiveMainDuration - len, drag.origStart + deltaSec)).toFixed(2)
        );
        setDragDraft((prev) => ({
          ...(prev || {}),
          lockedTotalSec: prev?.lockedTotalSec ?? baseTotalSec,
          sceneMarkers: propSceneMarkers.map((m) =>
            m.id === drag.markerId
              ? { ...m, mainStartTime: nextStart, mainEndTime: Number((nextStart + len).toFixed(2)) }
              : m
          ),
        }));
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!dragStateRef.current) return;
      latestClientX = e.clientX;
      if (!rafPending) {
        rafPending = true;
        requestAnimationFrame(flushDragFrame);
      }
    };

    const handlePointerUp = () => {
      const activeDrag = dragStateRef.current;
      dragStateRef.current = null;
      if (!activeDrag) return;
      const draft = dragDraftRef.current;
      setDragDraft(null);
      if (!draft) return;

      const patch: Partial<InstrumentalPatch> = {};
      if (typeof draft.offsetSec === 'number') patch.instrumentalOffsetSec = draft.offsetSec;
      if (typeof draft.trimStartSec === 'number') patch.instrumentalTrimStartSec = draft.trimStartSec;
      if (typeof draft.trimEndSec === 'number') patch.instrumentalTrimEndSec = draft.trimEndSec;
      if (Array.isArray(draft.sceneMarkers)) patch.instrumentalSceneMarkers = draft.sceneMarkers;
      if (Object.keys(patch).length > 0) {
        applyPatch(patch);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [computedTotalTimelineSec, effectiveMainDuration, propSceneMarkers, applyPatch]);

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const trackEl = timelineTrackRef.current;
    if (!trackEl) return;
    const rect = trackEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    handleSeekMain(ratio * totalTimelineSec);
  };

  // Non-passive wheel handler on Dual Bars so mouse wheel zooms anchored at cursor or scrolls horizontally
  useEffect(() => {
    const wrapEl = timelineWrapRef.current;
    if (!wrapEl) return;

    const handleNativeWheel = (e: WheelEvent) => {
      const wantsZoom =
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        (wheelModeRef.current === 'zoom' && Math.abs(e.deltaY) >= Math.abs(e.deltaX));

      if (wantsZoom) {
        if (Math.abs(e.deltaY) < 0.5) return;
        e.preventDefault();
        const prevZoom = zoomLevelRef.current;
        const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
        const nextZoom = Math.max(1, Math.min(8, Number((prevZoom * factor).toFixed(2))));
        if (nextZoom === prevZoom) return;

        const wrapRect = wrapEl.getBoundingClientRect();
        const pointerOffsetX = Math.max(0, e.clientX - wrapRect.left);
        const contentX = wrapEl.scrollLeft + pointerOffsetX;
        const ratio = wrapEl.scrollWidth > 0 ? contentX / wrapEl.scrollWidth : 0;

        zoomLevelRef.current = nextZoom;
        setZoomLevel(nextZoom);

        requestAnimationFrame(() => {
          if (!timelineWrapRef.current) return;
          const newScrollWidth = timelineWrapRef.current.scrollWidth;
          timelineWrapRef.current.scrollLeft = Math.max(0, ratio * newScrollWidth - pointerOffsetX);
        });
        return;
      }

      // Horizontal scroll on zoomed bars (trackpad deltaX, Shift+Wheel, or Pan wheel mode)
      if (zoomLevelRef.current > 1) {
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (Math.abs(delta) > 0) {
          e.preventDefault();
          wrapEl.scrollLeft += delta;
        }
      }
    };

    wrapEl.addEventListener('wheel', handleNativeWheel, { passive: false });
    return () => {
      wrapEl.removeEventListener('wheel', handleNativeWheel);
    };
  }, []);

  // Add Mid-Song Scene Marker helpers
  const handleAddSceneMarkerAtPlayhead = () => {
    const start = Number(Math.max(0, mainTimeRef.current).toFixed(2));
    const end = Number(Math.min(effectiveMainDuration, start + 5).toFixed(2));
    if (end - start < 0.25) {
      onNotify('Move playhead earlier than the end of the song to add a scene marker.');
      return;
    }
    const newMarker: InstrumentalSceneMarker = {
      id: `scene-${Date.now()}`,
      label: `Scene ${sceneMarkers.length + 1}`,
      mainStartTime: start,
      mainEndTime: end,
    };
    setSelectedMarkerId(newMarker.id);
    applyPatch({
      instrumentalSceneMarkers: [...sceneMarkers, newMarker],
    });
    onNotify(`Added scene break ${formatCompareTime(start)} – ${formatCompareTime(end)}`);
  };

  const handleToggleMarkSceneRange = () => {
    if (pendingSceneStart === null) {
      setPendingSceneStart(Number(mainTimeRef.current.toFixed(2)));
      return;
    }
    const s = Math.min(pendingSceneStart, mainTimeRef.current);
    const e = Math.max(pendingSceneStart, mainTimeRef.current);
    setPendingSceneStart(null);
    if (e - s < 0.2) {
      onNotify('Scene start and end are too close (< 0.2s). Play forward to mark the end of the extra scene.');
      return;
    }
    const newMarker: InstrumentalSceneMarker = {
      id: `scene-${Date.now()}`,
      label: `Scene ${sceneMarkers.length + 1}`,
      mainStartTime: Number(s.toFixed(2)),
      mainEndTime: Number(e.toFixed(2)),
    };
    setSelectedMarkerId(newMarker.id);
    applyPatch({
      instrumentalSceneMarkers: [...sceneMarkers, newMarker],
    });
    onNotify(`Scene break locked: ${formatCompareTime(s)} – ${formatCompareTime(e)}`);
  };

  const updateMarkerField = (
    id: string,
    patch: Partial<Pick<InstrumentalSceneMarker, 'label' | 'mainStartTime' | 'mainEndTime'>>
  ) => {
    const next = sceneMarkers.map((m) => {
      if (m.id !== id) return m;
      const merged = { ...m, ...patch };
      if (merged.mainEndTime <= merged.mainStartTime + 0.1) {
        merged.mainEndTime = Number((merged.mainStartTime + 0.25).toFixed(2));
      }
      return merged;
    });
    applyPatch({ instrumentalSceneMarkers: next });
  };

  const deleteMarker = (id: string) => {
    if (selectedMarkerId === id) setSelectedMarkerId(null);
    applyPatch({
      instrumentalSceneMarkers: sceneMarkers.filter((m) => m.id !== id),
    });
  };

  const tickStepSec = zoomLevel >= 4 ? 5 : zoomLevel >= 2 ? 10 : totalTimelineSec > 240 ? 30 : totalTimelineSec > 120 ? 15 : 10;
  const ticks = useMemo(() => {
    const arr: number[] = [];
    for (let t = 0; t <= totalTimelineSec; t += tickStepSec) {
      arr.push(t);
    }
    return arr;
  }, [totalTimelineSec, tickStepSec]);

  const handleTimelineHoverMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const trackEl = timelineTrackRef.current;
    const guideEl = hoverGuideRef.current;
    const labelEl = hoverLabelRef.current;
    if (!trackEl || !guideEl) return;
    const rect = trackEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const sec = ratio * totalTimelineSec;
    guideEl.style.left = `${ratio * 100}%`;
    guideEl.style.opacity = '1';
    if (labelEl) {
      labelEl.textContent = formatCompareTime(sec);
    }
  };

  const handleTimelineHoverLeave = () => {
    if (hoverGuideRef.current) {
      hoverGuideRef.current.style.opacity = '0';
    }
  };

  return (
    <div className="space-y-5">
      {/* Hidden local audio element if main song is MP3/WAV */}
      {isMainLocalAudio && audioUrl && (
        <audio
          ref={localAudioRef}
          src={audioUrl}
          onEnded={() => {
            setIsPlaying(false);
            ytInstRef.current?.pause();
            localInstAudioRef.current?.pause();
          }}
          className="hidden"
        />
      )}

      {/* Hidden local audio element for uploaded instrumental audio */}
      {isInstLocalAudio && instrumentalAudioUrl && (
        <audio
          ref={localInstAudioRef}
          src={instrumentalAudioUrl}
          onLoadedMetadata={() => {
            if (localInstAudioRef.current && Number.isFinite(localInstAudioRef.current.duration) && localInstAudioRef.current.duration > 0) {
              setInstDurationSec(Math.round(localInstAudioRef.current.duration));
            }
            syncInstrumentalPlayer(mainTimeRef.current, isPlayingRef.current, true);
          }}
          onEnded={() => {
            if (localInstAudioRef.current) localInstAudioRef.current.pause();
          }}
          className="hidden"
        />
      )}

      {/* Top Header Strip */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <MicOff className="w-5 h-5 text-emerald-400 shrink-0" />
            <h2 className="text-lg font-bold tracking-tight text-white truncate">
              Instrumental & Off-Vocal Sync Studio
            </h2>
          </div>
          <p className="text-xs text-zinc-400 mt-1 flex flex-wrap items-center gap-2">
            <span>{song.title || 'Untitled Song'}</span>
            <span aria-hidden="true">·</span>
            <span>{song.artist || 'Unknown Artist'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Main {formatClock(effectiveMainDuration)}
            </span>
            {hasInstTrack && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-emerald-300">
                  Inst {formatClock(effectiveInstDuration)}
                </span>
              </>
            )}
          </p>
        </div>

        {hasInstTrack && (
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-950/50 border border-emerald-500/40 text-emerald-300 text-xs font-semibold shrink-0">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            <span>Auto-synced to Karaoke Tester &amp; JSON</span>
          </div>
        )}
      </div>

      {/* Section 1: Find or Link / Upload Instrumental Source */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-zinc-100">
            01. Select Instrumental / Off-Vocal (Link or Audio)
          </h3>
          {hasInstTrack && (
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                ytInstRef.current?.pause();
                localInstAudioRef.current?.pause();
                onClearInstrumentalAudio();
                setUrlInput('');
                setResolvedTitle('');
                setInstDurationSec(0);
                onUpdateInstrumental({
                  instrumentalYoutubeVideoId: undefined,
                  instrumentalYoutubeUrl: undefined,
                  instrumentalAudioFileName: undefined,
                  instrumentalOffsetSec: 0,
                  instrumentalTrimStartSec: 0,
                  instrumentalTrimEndSec: undefined,
                  instrumentalSceneMarkers: [],
                });
                onNotify('Instrumental track removed.');
              }}
              className="px-3 py-1.5 rounded-lg bg-zinc-950 hover:bg-red-950/50 text-zinc-400 hover:text-red-300 border border-zinc-800 hover:border-red-500/40 text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remove Instrumental</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Search YouTube Instrumental */}
          <div className="space-y-2.5">
            <form onSubmit={handleSearchInstrumental} className="flex items-center gap-2">
              <div className="flex-1 flex items-center gap-2 bg-zinc-950 border border-zinc-800 focus-within:border-emerald-500/60 rounded-xl px-3 py-2">
                <Search className="w-4 h-4 text-zinc-500 shrink-0" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Artist + song title + instrumental / off vocal..."
                  className="w-full bg-transparent text-xs text-white placeholder:text-zinc-600 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={isSearching}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 transition whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isSearching ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>{isSearching ? 'Searching...' : 'Find on YouTube'}</span>
              </button>
            </form>

            {searchError && (
              <p className="text-xs text-red-400">{searchError}</p>
            )}

            {searchResults.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                {searchResults.map((cand) => {
                  const selected = instVideoId === cand.videoId;
                  return (
                    <button
                      key={cand.videoId}
                      type="button"
                      onClick={() => handleSelectCandidate(cand)}
                      className={`flex items-center gap-2.5 p-2 rounded-xl border text-left transition cursor-pointer ${
                        selected
                          ? 'bg-emerald-950/40 border-emerald-500/60'
                          : 'bg-zinc-950 hover:bg-zinc-800/70 border-zinc-800'
                      }`}
                    >
                      <img
                        src={cand.thumbnailUrl}
                        alt={cand.title}
                        referrerPolicy="no-referrer"
                        className="w-16 h-10 object-cover rounded-lg bg-zinc-900 shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-bold text-white truncate">{cand.title}</p>
                        <p className="text-[10px] text-zinc-400 truncate">
                          {cand.channel} · <span className="font-mono tabular-nums">{formatClock(cand.durationSec)}</span>
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Unified Link or Upload Audio Bar (like Transcribe Song) */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragOverDropBar(true);
            }}
            onDragLeave={() => setIsDragOverDropBar(false)}
            onDrop={handleInstDrop}
            className="space-y-2"
          >
            <input
              ref={instUploadInputRef}
              type="file"
              accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg,.aac"
              onChange={handleInstUploadChange}
              className="hidden"
            />

            <div
              className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 transition ${
                isDragOverDropBar
                  ? 'border-emerald-400 bg-emerald-950/35'
                  : 'border-zinc-800 bg-zinc-950 focus-within:border-emerald-500/60'
              }`}
            >
              <Link2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <input
                type="text"
                value={isInstLocalAudio && instAudioFileName ? instAudioFileName : urlInput}
                onChange={(e) => {
                  if (isInstLocalAudio) {
                    onClearInstrumentalAudio();
                    onUpdateInstrumental({ instrumentalAudioFileName: '' });
                  }
                  void handleResolvePastedUrl(e.target.value);
                }}
                placeholder={
                  isDragOverDropBar
                    ? 'Drop audio file or YouTube / Spotify URL here...'
                    : 'Drop audio file here or paste YouTube / Spotify URL...'
                }
                className="flex-1 bg-transparent text-xs text-white placeholder:text-zinc-500 focus:outline-none min-w-0 py-1 font-mono"
              />

              {isResolvingLink && <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400 shrink-0" />}

              {isInstLocalAudio ? (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md border bg-emerald-500/15 border-emerald-500/30 text-emerald-300 shrink-0 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  Audio File
                </span>
              ) : instVideoId ? (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-md border bg-emerald-500/15 border-emerald-500/30 text-emerald-300 shrink-0 flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  {/spotify/i.test(urlInput) ? 'Spotify' : /music\.youtube/i.test(urlInput) ? 'YT Music' : 'YouTube'}
                </span>
              ) : null}

              {(urlInput || isInstLocalAudio) && (
                <button
                  type="button"
                  onClick={() => {
                    onClearInstrumentalAudio();
                    setUrlInput('');
                    setResolvedTitle('');
                    setInstDurationSec(0);
                    onUpdateInstrumental({
                      instrumentalYoutubeVideoId: undefined,
                      instrumentalYoutubeUrl: undefined,
                      instrumentalAudioFileName: undefined,
                    });
                  }}
                  className="p-1 text-zinc-500 hover:text-zinc-200 rounded-md hover:bg-zinc-800/80 transition cursor-pointer shrink-0"
                  title="Clear link or file"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowFormatInfo((prev) => !prev)}
                  className={`w-8 h-8 rounded-lg border flex items-center justify-center transition cursor-pointer ${
                    showFormatInfo
                      ? 'bg-zinc-800 border-emerald-500/50 text-emerald-300'
                      : 'bg-zinc-900/80 hover:bg-zinc-800 border-zinc-800 text-zinc-300'
                  }`}
                  title="Supported instrumental links & audio formats"
                >
                  <Info className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => instUploadInputRef.current?.click()}
                  className="px-2.5 h-8 rounded-lg border border-zinc-800 hover:border-emerald-500/50 bg-zinc-900 hover:bg-zinc-800 text-emerald-300 text-xs font-bold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                  title="Upload instrumental audio (.mp3, .wav, .flac, .m4a, .ogg - Max 35 MB)"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload Audio</span>
                </button>
              </div>
            </div>

            {showFormatInfo && (
              <div className="px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-400">
                Supports <strong className="text-zinc-200">YouTube / YouTube Music / Spotify</strong> links or upload local audio{' '}
                <strong className="text-emerald-300">.mp3, .wav, .flac, .m4a, .ogg</strong> (max 35 MB) for instant HD waveform display.
              </div>
            )}

            <div className="text-xs text-zinc-400 flex flex-wrap items-center justify-between gap-2 px-1">
              <span className="truncate">
                {isInstLocalAudio
                  ? `Local Audio: ${instAudioFileName || resolvedTitle || 'Loaded'}`
                  : instVideoId
                    ? resolvedTitle || `Active YouTube ID: ${instVideoId}`
                    : 'No instrumental link or audio file attached yet'}
              </span>
              {instEmbedError !== null && !isInstLocalAudio && (
                <span className="text-red-400 font-semibold">
                  Embed blocked (Err {instEmbedError}) — try another link or Upload Audio
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Section 2: Unified Drag-to-Align Bar, Trim, Playback & Mid-Song Scene Markers */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 sm:p-5 space-y-4">
        {/* Header + Compact Mini Players (small visible frames keep iframe audio active without taking vertical space) */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0 flex-1">
            <h3 className="text-sm font-bold text-zinc-100">
              02. Drag-to-Align Bar, Trim &amp; Scene Breaks
            </h3>
            <p className="text-xs text-zinc-400">
              Compare players together or solo, use the audio waveforms behind both bars to align beats, drag edges to trim, and mark MV scene breaks.
            </p>
            <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums pt-0.5">
              <span className="text-zinc-400">
                Main: <strong className="text-pink-300">{formatCompareTime(mainTime)}</strong>
              </span>
              <span className="text-zinc-700">·</span>
              <span className="text-zinc-400">
                Inst:{' '}
                <strong className="text-emerald-300">
                  {formatCompareTime(mappedPosition.instTime)}
                </strong>
              </span>
              <span className="text-zinc-700">·</span>
              <span className="text-zinc-400">
                Offset:{' '}
                <strong className="text-emerald-300">
                  {offsetSec >= 0 ? `+${offsetSec.toFixed(2)}s` : `${offsetSec.toFixed(2)}s`}
                </strong>
              </span>
              <span className="text-zinc-700">·</span>
              <span className="text-zinc-400">
                Trim:{' '}
                <strong className="text-zinc-200">
                  {formatCompareTime(trimStartSec)} – {formatCompareTime(activeTrimEnd)}
                </strong>
              </span>
              {mappedPosition.inSceneHold && (
                <>
                  <span className="text-zinc-700">·</span>
                  <span className="text-amber-300 font-semibold">
                    Paused ({mappedPosition.activeMarker?.label})
                  </span>
                </>
              )}
            </div>
          </div>

          {(isMainYouTube || hasInstTrack) && (
            <div className="flex items-center gap-2 shrink-0">
              {isMainYouTube && (
                <div className="relative w-24 sm:w-28 aspect-video shrink-0">
                  <YouTubeMiniPlayer
                    ref={ytMainRef}
                    videoId={mainYoutubeVideoId}
                    initialTime={mainTime}
                    muted={monitorMode === 'inst'}
                    volume={mainVol}
                    onTimeUpdate={handleMainYouTubeTimeUpdate}
                    onPlayStateChange={(playing) => {
                      setIsPlaying(playing);
                      if (!playing) {
                        ytInstRef.current?.pause();
                        localInstAudioRef.current?.pause();
                      }
                    }}
                    onEnded={() => {
                      setIsPlaying(false);
                      ytInstRef.current?.pause();
                      localInstAudioRef.current?.pause();
                    }}
                    className={`w-full h-full ${
                      monitorMode === 'inst' ? 'border-zinc-800 opacity-55' : 'border-pink-500/40'
                    }`}
                  />
                  <span className="pointer-events-none absolute top-1 left-1 px-1 py-0.5 rounded bg-black/80 text-[9px] font-mono text-pink-300">
                    Main
                  </span>
                </div>
              )}

              {isInstLocalAudio ? (
                <div
                  className={`relative w-24 sm:w-28 aspect-video rounded-xl border bg-zinc-950 p-1.5 flex flex-col justify-between shrink-0 ${
                    monitorMode === 'main' ? 'border-zinc-800 opacity-55' : 'border-emerald-500/40'
                  }`}
                >
                  <span className="self-start px-1 py-0.5 rounded bg-emerald-950/90 text-[9px] font-mono text-emerald-300 border border-emerald-500/40">
                    Inst Audio
                  </span>
                  <span className="text-[9px] font-mono text-zinc-400 truncate">
                    {instAudioFileName || 'Local Audio'}
                  </span>
                </div>
              ) : instVideoId ? (
                <div className="relative w-24 sm:w-28 aspect-video shrink-0">
                  <YouTubeMiniPlayer
                    ref={ytInstRef}
                    videoId={instVideoId}
                    initialTime={mappedPosition.instTime}
                    muted={monitorMode === 'main'}
                    volume={instVol}
                    onDurationChange={(dur) => {
                      if (dur > 0) setInstDurationSec(dur);
                    }}
                    onReady={(dur) => {
                      if (dur > 0) setInstDurationSec(dur);
                      setInstEmbedError(null);
                      syncInstrumentalPlayer(
                        mainTimeRef.current,
                        isPlayingRef.current,
                        isPlayingRef.current
                      );
                    }}
                    onError={(code) => setInstEmbedError(code)}
                    className={`w-full h-full ${
                      monitorMode === 'main' ? 'border-zinc-800 opacity-55' : 'border-emerald-500/40'
                    }`}
                  />
                  <span className="pointer-events-none absolute top-1 left-1 px-1 py-0.5 rounded bg-black/80 text-[9px] font-mono text-emerald-300">
                    Inst
                  </span>
                </div>
              ) : null}
            </div>
          )}
        </div>

        {/* Play/Pause Toggle Controls + Volumes + Scroll/Zoom Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-zinc-950 border border-zinc-800 rounded-xl p-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Play / Pause Both */}
            <button
              type="button"
              onClick={() => togglePlayMode('mix')}
              disabled={!hasInstTrack && !isMainYouTube && !isMainLocalAudio}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                isPlaying && monitorMode === 'mix'
                  ? 'bg-pink-600 hover:bg-pink-500 text-white shadow-sm shadow-pink-500/25'
                  : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-100 border border-zinc-800'
              }`}
              title={
                isPlaying && monitorMode === 'mix'
                  ? 'Pause Both'
                  : 'Play Main Song & Instrumental together to compare sync'
              }
            >
              {isPlaying && monitorMode === 'mix' ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pause Both</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>Play Both</span>
                </>
              )}
            </button>

            {/* Play / Pause Main */}
            <button
              type="button"
              onClick={() => togglePlayMode('main')}
              disabled={!isMainYouTube && !isMainLocalAudio && song.lines.length === 0}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                isPlaying && monitorMode === 'main'
                  ? 'bg-pink-600 hover:bg-pink-500 text-white shadow-sm shadow-pink-500/25'
                  : 'bg-zinc-900 hover:bg-zinc-800 text-pink-300 border border-zinc-800'
              }`}
              title={isPlaying && monitorMode === 'main' ? 'Pause Main Song' : 'Play & hear Main Song only'}
            >
              {isPlaying && monitorMode === 'main' ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pause Main</span>
                </>
              ) : (
                <>
                  <Mic className="w-3.5 h-3.5" />
                  <span>Play Main</span>
                </>
              )}
            </button>

            {/* Play / Pause Instrumental */}
            <button
              type="button"
              onClick={() => togglePlayMode('inst')}
              disabled={!hasInstTrack}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                isPlaying && monitorMode === 'inst'
                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-500/25'
                  : 'bg-zinc-900 hover:bg-zinc-800 text-emerald-300 border border-zinc-800'
              }`}
              title={
                isPlaying && monitorMode === 'inst'
                  ? 'Pause Instrumental'
                  : 'Play & hear Instrumental track only'
              }
            >
              {isPlaying && monitorMode === 'inst' ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>Pause Instrumental</span>
                </>
              ) : (
                <>
                  <MicOff className="w-3.5 h-3.5" />
                  <span>Play Instrumental</span>
                </>
              )}
            </button>

            <div className="flex items-center gap-1 border-l border-zinc-800 pl-2 ml-1">
              <button
                type="button"
                onClick={() => handleSeekMain(0)}
                className="px-2 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 text-xs font-mono cursor-pointer"
                title="Jump to 0:00"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleSeekMain(mainTime - 5)}
                className="px-2 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 font-mono text-[11px] cursor-pointer"
              >
                -5s
              </button>
              <button
                type="button"
                onClick={() => handleSeekMain(mainTime + 5)}
                className="px-2 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 font-mono text-[11px] cursor-pointer"
              >
                +5s
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              <Volume2 className="w-3.5 h-3.5 text-pink-400 shrink-0" />
              <span>Main</span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={mainVol}
                onChange={(e) => setMainVol(Number(e.target.value))}
                className="w-14 h-1.5 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-pink-500"
              />
              <span className="font-mono tabular-nums text-[10px] w-7">{mainVol}%</span>
            </div>

            <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              <Volume2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>Inst</span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={instVol}
                onChange={(e) => setInstVol(Number(e.target.value))}
                className="w-14 h-1.5 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-emerald-400"
              />
              <span className="font-mono tabular-nums text-[10px] w-7">{instVol}%</span>
            </div>

            <div className="flex items-center gap-1.5 border-l border-zinc-800 pl-2">
              <button
                type="button"
                onClick={() => setWheelMode((m) => (m === 'zoom' ? 'pan' : 'zoom'))}
                className={`px-2 py-1 rounded-lg border text-[10px] font-semibold flex items-center gap-1 cursor-pointer transition ${
                  wheelMode === 'zoom'
                    ? 'bg-zinc-900 border-emerald-500/40 text-emerald-300'
                    : 'bg-zinc-900 border-pink-500/40 text-pink-300'
                }`}
                title="Switch mouse scroll wheel behavior over timeline bars (Ctrl+Scroll always zooms; Shift+Scroll always pans)"
              >
                <MousePointerClick className="w-3 h-3" />
                <span>{wheelMode === 'zoom' ? 'Scroll: Zoom' : 'Scroll: Pan ↔'}</span>
              </button>

              <button
                type="button"
                onClick={() => setZoomLevel((z) => Math.max(1, Number((z / 1.4).toFixed(2))))}
                className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 cursor-pointer"
                title="Zoom out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>

              <input
                type="range"
                min={1}
                max={8}
                step={0.2}
                value={zoomLevel}
                onChange={(e) => setZoomLevel(Number(e.target.value))}
                className="w-16 h-1.5 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-emerald-400"
                title="Drag to zoom dual bars"
              />

              <span className="font-mono tabular-nums text-[11px] text-zinc-200 w-9 text-center">
                {zoomLevel.toFixed(1)}x
              </span>

              <button
                type="button"
                onClick={() => setZoomLevel((z) => Math.min(8, Number((z * 1.4).toFixed(2))))}
                className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 cursor-pointer"
                title="Zoom in"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Dual Track Canvas (supports native wheel zoom & horizontal scroll) */}
        <div
          ref={timelineWrapRef}
          className="overflow-x-auto bg-zinc-950 border border-zinc-800 rounded-xl p-3 pb-3.5 select-none"
        >
          <div
            ref={timelineTrackRef}
            onPointerMove={handleTimelineHoverMove}
            onPointerLeave={handleTimelineHoverLeave}
            style={{ width: `${zoomLevel * 100}%`, minWidth: '100%' }}
            className="relative space-y-3"
          >
            {/* Clickable Time Ruler */}
            <div
              onPointerDown={handleRulerPointerDown}
              className="relative h-6 border-b border-zinc-800 cursor-pointer"
              title="Click anywhere on ruler to move playhead · Scroll to zoom/pan"
            >
              {ticks.map((t) => (
                <div
                  key={t}
                  style={{ left: `${(t / totalTimelineSec) * 100}%` }}
                  className="absolute top-0 bottom-0 border-l border-zinc-800 pl-1 text-[10px] font-mono tabular-nums text-zinc-500 pointer-events-none"
                >
                  {formatClock(t)}
                </div>
              ))}
            </div>

            {/* BAR 1: Main Song Track + Dual-Layer HD Audio Waveform + Lyrics + Scene Markers */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-zinc-400 px-0.5">
                <span className="font-semibold text-pink-300 flex items-center gap-2">
                  <span>Main Song Bar (Reference)</span>
                  <span className="text-[10px] font-normal text-zinc-400 flex items-center gap-1.5">
                    {mainWaveSource === 'loading' ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin text-pink-400" />
                        <span>Decoding audio wave...</span>
                      </>
                    ) : mainWaveSource === 'audio' || mainWaveSource === 'youtube' ? (
                      <span className="text-pink-300/90">HD Audio Wave</span>
                    ) : (
                      <>
                        <span>Vocal Contour</span>
                        {isMainYouTube && (
                          <button
                            type="button"
                            onClick={() => setMainWaveRetryTick((n) => n + 1)}
                            className="px-1.5 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-pink-500/40 text-pink-300 text-[10px] font-semibold cursor-pointer"
                          >
                            Retry Wave
                          </button>
                        )}
                      </>
                    )}
                  </span>
                </span>
                <span className="font-mono tabular-nums">
                  {song.lines.length} lyric lines · {sceneMarkers.length} scene markers
                </span>
              </div>

              <div
                onPointerDown={handleRulerPointerDown}
                className="relative h-20 rounded-lg bg-zinc-900 border border-zinc-800 overflow-hidden cursor-pointer"
              >
                {/* Continuous Vertical Alignment Gridlines */}
                {ticks.map((t) => (
                  <div
                    key={`g1-${t}`}
                    style={{ left: `${(t / totalTimelineSec) * 100}%` }}
                    className="absolute inset-y-0 border-l border-zinc-800/75 pointer-events-none"
                  />
                ))}

                {/* Main duration coverage block + Pre-memoized HD Audio Waveform Graph */}
                <div
                  style={{ width: `${Math.min(100, (effectiveMainDuration / totalTimelineSec) * 100)}%` }}
                  className="absolute inset-y-0 left-0 bg-pink-500/5 border-r border-pink-500/30 pointer-events-none overflow-hidden"
                >
                  {mainWaveformNode}
                </div>

                {/* Subtle lyric phrase strip along bottom edge so center waveform stays crystal clear */}
                {(song.lines || []).map((line: KaraokeLine) => {
                  const s = Math.max(0, Number(line.startTime) || 0);
                  const e = Math.max(s + 0.1, Number(line.endTime) || s + 0.5);
                  const leftPct = (s / totalTimelineSec) * 100;
                  const widthPct = Math.max(0.2, ((e - s) / totalTimelineSec) * 100);
                  return (
                    <div
                      key={line.id}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      title={`${formatCompareTime(s)} - ${line.text}`}
                      className="absolute bottom-1 h-1.5 rounded-sm bg-pink-400/40 border border-pink-400/30 pointer-events-none"
                    />
                  );
                })}

                {/* Scene Markers rendered right on the Main Song Bar */}
                {sceneMarkers.map((m) => {
                  const leftPct = (m.mainStartTime / totalTimelineSec) * 100;
                  const widthPct = Math.max(
                    0.5,
                    ((m.mainEndTime - m.mainStartTime) / totalTimelineSec) * 100
                  );
                  const isSelected = selectedMarkerId === m.id;
                  return (
                    <div
                      key={m.id}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      onPointerDown={(ev) => {
                        ev.stopPropagation();
                        setSelectedMarkerId(m.id);
                        dragStateRef.current = {
                          kind: 'marker-move',
                          markerId: m.id,
                          startClientX: ev.clientX,
                          origStart: m.mainStartTime,
                          origEnd: m.mainEndTime,
                        };
                      }}
                      className={`absolute inset-y-0.5 rounded-md border flex items-center justify-center cursor-grab active:cursor-grabbing ${
                        isSelected
                          ? 'bg-amber-500/35 border-amber-400 z-10'
                          : 'bg-amber-500/20 border-amber-500/60 hover:bg-amber-500/30'
                      }`}
                      title={`${m.label}: ${formatCompareTime(m.mainStartTime)} – ${formatCompareTime(m.mainEndTime)} (drag to move, edges to resize)`}
                    >
                      <div
                        onPointerDown={(ev) => {
                          ev.stopPropagation();
                          setSelectedMarkerId(m.id);
                          dragStateRef.current = {
                            kind: 'marker-start',
                            markerId: m.id,
                            startClientX: ev.clientX,
                            origStart: m.mainStartTime,
                            origEnd: m.mainEndTime,
                          };
                        }}
                        className="absolute left-0 inset-y-0 w-2 cursor-ew-resize bg-amber-400/75 hover:bg-amber-300 rounded-l"
                      />
                      <span className="text-[10px] font-bold text-amber-100 bg-black/55 rounded px-1.5 truncate mx-2 pointer-events-none">
                        {m.label}
                      </span>
                      <div
                        onPointerDown={(ev) => {
                          ev.stopPropagation();
                          setSelectedMarkerId(m.id);
                          dragStateRef.current = {
                            kind: 'marker-end',
                            markerId: m.id,
                            startClientX: ev.clientX,
                            origStart: m.mainStartTime,
                            origEnd: m.mainEndTime,
                          };
                        }}
                        className="absolute right-0 inset-y-0 w-2 cursor-ew-resize bg-amber-400/75 hover:bg-amber-300 rounded-r"
                      />
                    </div>
                  );
                })}
              </div>
            </div>

            {/* BAR 2: Instrumental Track + HD Dual-Layer Audio Waveform per Segment + Slide/Trim */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-zinc-400 px-0.5">
                <span className="font-semibold text-emerald-300 flex items-center gap-2">
                  <span>Instrumental Bar (Drag Clip to Shift · Drag Edges to Trim)</span>
                  {hasInstTrack && (
                    <span className="text-[10px] font-normal text-zinc-400 flex items-center gap-1.5">
                      {instWaveLoading ? (
                        <>
                          <Loader2 className="w-3 h-3 animate-spin text-emerald-400" />
                          <span>Loading audio wave...</span>
                        </>
                      ) : instWaveData ? (
                        <span className="text-emerald-300/90">HD Audio Wave</span>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => setInstWaveRetryTick((n) => n + 1)}
                            className="px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 border border-amber-500/40 text-amber-200 text-[10px] font-semibold cursor-pointer"
                            title="YouTube may block cloud waveform extraction on some videos"
                          >
                            YouTube Blocked Wave · Retry
                          </button>
                          <button
                            type="button"
                            onClick={() => instWaveFileInputRef.current?.click()}
                            className="px-1.5 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-emerald-500/40 text-emerald-300 text-[10px] font-semibold flex items-center gap-1 cursor-pointer"
                            title="Pick local MP3/WAV instrumental file to render waveform locally"
                          >
                            <Upload className="w-2.5 h-2.5" />
                            <span>Load MP3/WAV Wave</span>
                          </button>
                        </>
                      )}
                      <input
                        ref={instWaveFileInputRef}
                        type="file"
                        accept="audio/*"
                        onChange={handleLoadLocalInstWave}
                        className="hidden"
                      />
                    </span>
                  )}
                </span>
                <span className="font-mono tabular-nums">
                  {hasInstTrack ? `Starts @ Main ${(-offsetSec).toFixed(2)}s` : 'No instrumental loaded'}
                </span>
              </div>

              <div
                onPointerDown={handleRulerPointerDown}
                className="relative h-24 rounded-lg bg-zinc-900 border border-zinc-800 overflow-hidden cursor-pointer"
              >
                {/* Continuous Vertical Alignment Gridlines */}
                {ticks.map((t) => (
                  <div
                    key={`g2-${t}`}
                    style={{ left: `${(t / totalTimelineSec) * 100}%` }}
                    className="absolute inset-y-0 border-l border-zinc-800/75 pointer-events-none"
                  />
                ))}

                {hasInstTrack && (
                  <>
                    {/* Scene hold bridge indicators on Track 2 */}
                    {sceneMarkers.map((m) => {
                      const leftPct = Math.max(0, (m.mainStartTime / totalTimelineSec) * 100);
                      const widthPct = Math.max(
                        0.4,
                        ((m.mainEndTime - m.mainStartTime) / totalTimelineSec) * 100
                      );
                      return (
                        <div
                          key={`gap-${m.id}`}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          className="absolute top-2 bottom-2 border border-dashed border-amber-500/60 bg-amber-950/25 rounded flex items-center justify-center pointer-events-none"
                        >
                          <span className="text-[9px] font-mono text-amber-300 truncate px-1">
                            Pause
                          </span>
                        </div>
                      );
                    })}

                    {/* Audible Trimmed Instrumental Segments with zero-recompute CSS-cropped HD Waveform */}
                    {visualInstSegments.segments.map((seg, idx) => {
                      const clippedFrom = Math.max(0, seg.mainFrom);
                      const clippedTo = Math.max(clippedFrom, seg.mainTo);
                      const leftPct = (clippedFrom / totalTimelineSec) * 100;
                      const widthPct = Math.max(
                        0.5,
                        ((clippedTo - clippedFrom) / totalTimelineSec) * 100
                      );
                      const isFirst = idx === 0;
                      const isLast = idx === visualInstSegments.segments.length - 1;
                      const hiddenLeftSec = clippedFrom - seg.mainFrom;
                      const visibleInstFrom = seg.instFrom + hiddenLeftSec;
                      const visibleInstDur = Math.max(0.1, clippedTo - clippedFrom);
                      const instDurRef = Math.max(visibleInstFrom + visibleInstDur, effectiveInstDuration);
                      const waveWidthPct = (instDurRef / visibleInstDur) * 100;
                      const waveLeftPct = -(visibleInstFrom / visibleInstDur) * 100;

                      return (
                        <div
                          key={`seg-${idx}`}
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          onPointerDown={(ev) => {
                            ev.stopPropagation();
                            dragStateRef.current = {
                              kind: 'slide-inst',
                              startClientX: ev.clientX,
                              origOffset: offsetSec,
                            };
                          }}
                          className="absolute top-1.5 bottom-1.5 rounded-md bg-emerald-950/55 hover:bg-emerald-950/70 border border-emerald-400/75 cursor-grab active:cursor-grabbing overflow-hidden touch-none will-change-[left,width]"
                          title={`Drag to slide instrumental (${formatCompareTime(seg.instFrom)} – ${formatCompareTime(seg.instTo)})`}
                        >
                          {/* Background real instrumental audio waveform (rendered once, cropped via CSS) */}
                          {fullInstWaveformNode && (
                            <div
                              style={{
                                width: `${waveWidthPct}%`,
                                left: `${waveLeftPct}%`,
                              }}
                              className="absolute inset-y-0 pointer-events-none"
                            >
                              {fullInstWaveformNode}
                            </div>
                          )}

                          {isFirst && (
                            <div
                              onPointerDown={(ev) => {
                                ev.stopPropagation();
                                dragStateRef.current = {
                                  kind: 'trim-in',
                                  startClientX: ev.clientX,
                                  origTrimStart: trimStartSec,
                                  origOffset: offsetSec,
                                  maxTrimEnd: activeTrimEnd,
                                };
                              }}
                              title="Drag left edge to Trim Intro (In)"
                              className="absolute left-0 inset-y-0 w-2.5 bg-emerald-300 hover:bg-white rounded-l cursor-ew-resize z-10 flex items-center justify-center"
                            />
                          )}

                          {/* Corner badge keeps center waveform 100% unobstructed */}
                          <span className="absolute top-1 left-3.5 z-10 text-[9px] font-mono tabular-nums font-bold text-emerald-100 bg-black/65 px-1.5 py-0.5 rounded truncate pointer-events-none max-w-[90%]">
                            {isFirst ? `In ${formatClock(seg.instFrom)}` : formatClock(seg.instFrom)}
                            {' → '}
                            {formatClock(seg.instTo)}
                          </span>

                          {isLast && (
                            <div
                              onPointerDown={(ev) => {
                                ev.stopPropagation();
                                dragStateRef.current = {
                                  kind: 'trim-out',
                                  startClientX: ev.clientX,
                                  origTrimEnd: activeTrimEnd,
                                  minTrimStart: trimStartSec,
                                  maxInstDur: effectiveInstDuration,
                                };
                              }}
                              title="Drag right edge to Trim Outro (Out)"
                              className="absolute right-0 inset-y-0 w-2.5 bg-emerald-300 hover:bg-white rounded-r cursor-ew-resize z-10 flex items-center justify-center"
                            />
                          )}
                        </div>
                      );
                    })}
                  </>
                )}
              </div>
            </div>

            {/* Interactive Hover Alignment Hairline (0 React re-renders) */}
            <div
              ref={hoverGuideRef}
              style={{ opacity: 0 }}
              className="absolute top-0 bottom-0 w-px bg-amber-300/75 pointer-events-none z-10 transition-opacity duration-75"
            >
              <span
                ref={hoverLabelRef}
                className="absolute top-0.5 left-1 px-1 py-0.5 rounded bg-amber-500 text-black text-[9px] font-mono font-bold tabular-nums whitespace-nowrap"
              >
                0:00.00
              </span>
            </div>

            {/* Unified Vertical Playhead Line across Ruler + Bar 1 + Bar 2 */}
            <div
              style={{
                left: `${Math.max(0, Math.min(100, (mainTime / totalTimelineSec) * 100))}%`,
              }}
              className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.75)] pointer-events-none z-20"
            />
          </div>
        </div>

        {/* Trim Controls Row (Offset alignment works via dragging the bar & inside Karaoke player) */}
        <div className="pt-1">
          {/* Trim In / Trim Out Controls */}
          <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
                <Scissors className="w-3.5 h-3.5 text-emerald-400" />
                <span>Trim Instrumental (In / Out)</span>
              </span>
              <button
                type="button"
                disabled={!hasInstTrack}
                onClick={() =>
                  applyPatch({
                    instrumentalTrimStartSec: 0,
                    instrumentalTrimEndSec: instDurationSec > 0 ? instDurationSec : undefined,
                  })
                }
                className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-zinc-800 text-zinc-300 text-[11px] font-semibold cursor-pointer"
              >
                Reset Trim
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-zinc-400 w-12 shrink-0">Trim In</span>
                <input
                  type="number"
                  min={0}
                  max={Math.max(0, activeTrimEnd - 0.5)}
                  step={0.1}
                  disabled={!hasInstTrack}
                  value={trimStartSec}
                  onChange={(e) => {
                    const v = Math.max(0, parseFloat(e.target.value) || 0);
                    applyPatch({
                      instrumentalTrimStartSec: Math.min(v, activeTrimEnd - 0.5),
                    });
                  }}
                  className="w-20 bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-1 text-xs font-mono tabular-nums text-white focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!hasInstTrack}
                  onClick={() => {
                    const instT = mappedPosition.instTime;
                    const delta = instT - trimStartSec;
                    applyPatch({
                      instrumentalTrimStartSec: Math.min(instT, activeTrimEnd - 0.5),
                      instrumentalOffsetSec: offsetSec - delta,
                    });
                  }}
                  className="px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-zinc-800 text-[10px] font-semibold text-emerald-300 cursor-pointer"
                  title="Set Trim In to current Instrumental playhead"
                >
                  Set In
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-zinc-400 w-14 shrink-0">Trim Out</span>
                <input
                  type="number"
                  min={trimStartSec + 0.5}
                  max={effectiveInstDuration}
                  step={0.1}
                  disabled={!hasInstTrack}
                  value={Number(activeTrimEnd.toFixed(2))}
                  onChange={(e) => {
                    const v = Math.max(trimStartSec + 0.5, parseFloat(e.target.value) || activeTrimEnd);
                    applyPatch({
                      instrumentalTrimEndSec: Math.min(v, effectiveInstDuration),
                    });
                  }}
                  className="w-20 bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-1 text-xs font-mono tabular-nums text-white focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!hasInstTrack}
                  onClick={() => {
                    const instT = mappedPosition.instTime;
                    if (instT > trimStartSec + 0.5) {
                      applyPatch({ instrumentalTrimEndSec: instT });
                    }
                  }}
                  className="px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 disabled:opacity-40 border border-zinc-800 text-[10px] font-semibold text-emerald-300 cursor-pointer"
                  title="Set Trim Out to current Instrumental playhead"
                >
                  Set Out
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Integrated Mid-Song Scene Markers Subsection */}
        <div className="border-t border-zinc-800 pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-xs font-bold text-amber-300">
                Mid-Song Scene Markers (Extra MV Scenes)
              </h4>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                Mark dialogue or extra scenes in the middle of the MV. Instrumental auto-pauses during each marker and resumes on beat right after.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleToggleMarkSceneRange}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition whitespace-nowrap cursor-pointer ${
                  pendingSceneStart !== null
                    ? 'bg-amber-500 text-zinc-950 border-amber-400'
                    : 'bg-zinc-950 hover:bg-zinc-800 text-amber-300 border-amber-500/40'
                }`}
              >
                {pendingSceneStart !== null
                  ? `Finish Scene @ ${formatCompareTime(mainTime)} (from ${formatCompareTime(pendingSceneStart)})`
                  : 'Mark Scene Start → End'}
              </button>

              <button
                type="button"
                onClick={handleAddSceneMarkerAtPlayhead}
                className="px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-amber-200 text-xs font-bold flex items-center gap-1.5 transition whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Scene Marker (+5s)</span>
              </button>
            </div>
          </div>

          {sceneMarkers.length === 0 ? (
            <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3.5 text-center text-xs text-zinc-500">
              No mid-song MV scene markers yet. Play until an extra scene starts in the MV and click{' '}
              <strong className="text-amber-300">Add Scene Marker (+5s)</strong> or{' '}
              <strong className="text-amber-300">Mark Scene Start → End</strong>.
            </div>
          ) : (
            <div className="divide-y divide-zinc-800 border border-zinc-800 rounded-xl bg-zinc-950 overflow-hidden">
              {sceneMarkers.map((marker) => {
                const durationHeld = marker.mainEndTime - marker.mainStartTime;
                return (
                  <div
                    key={marker.id}
                    className={`flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs ${
                      selectedMarkerId === marker.id ? 'bg-amber-950/20' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-[160px] flex-1">
                      <input
                        type="text"
                        value={marker.label}
                        onChange={(e) => updateMarkerField(marker.id, { label: e.target.value })}
                        className="bg-zinc-900 border border-zinc-800 focus:border-amber-500/60 rounded-lg px-2.5 py-1 text-xs font-semibold text-white w-44 focus:outline-none"
                      />
                      <span className="font-mono tabular-nums text-[11px] text-amber-300">
                        -{durationHeld.toFixed(2)}s hold
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                      <label className="flex items-center gap-1.5 text-zinc-400">
                        <span>Start</span>
                        <input
                          type="number"
                          min={0}
                          max={marker.mainEndTime - 0.1}
                          step={0.1}
                          value={marker.mainStartTime}
                          onChange={(e) =>
                            updateMarkerField(marker.id, {
                              mainStartTime: Math.max(0, parseFloat(e.target.value) || 0),
                            })
                          }
                          className="w-20 bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-1 text-xs text-white focus:outline-none"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => updateMarkerField(marker.id, { mainStartTime: Number(mainTime.toFixed(2)) })}
                        className="px-2 py-1 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[10px] text-zinc-300 cursor-pointer"
                        title="Set Start to current Main playhead"
                      >
                        Set Now
                      </button>

                      <label className="flex items-center gap-1.5 text-zinc-400 ml-1">
                        <span>End</span>
                        <input
                          type="number"
                          min={marker.mainStartTime + 0.1}
                          max={effectiveMainDuration}
                          step={0.1}
                          value={marker.mainEndTime}
                          onChange={(e) =>
                            updateMarkerField(marker.id, {
                              mainEndTime: Math.max(
                                marker.mainStartTime + 0.1,
                                parseFloat(e.target.value) || marker.mainEndTime
                              ),
                            })
                          }
                          className="w-20 bg-zinc-900 border border-zinc-800 rounded-lg px-2 py-1 text-xs text-white focus:outline-none"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => updateMarkerField(marker.id, { mainEndTime: Number(mainTime.toFixed(2)) })}
                        className="px-2 py-1 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[10px] text-zinc-300 cursor-pointer"
                        title="Set End to current Main playhead"
                      >
                        Set Now
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleSeekMain(Math.max(0, marker.mainStartTime - 2))}
                        className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                        title="Jump 2s before marker to preview"
                      >
                        <Play className="w-3 h-3" />
                        <span>Preview</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteMarker(marker.id)}
                        className="p-1.5 rounded-lg bg-zinc-900 hover:bg-red-950/60 border border-zinc-800 hover:border-red-500/40 text-zinc-400 hover:text-red-300 cursor-pointer"
                        title="Delete marker"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
