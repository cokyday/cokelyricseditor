import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  Youtube,
  X,
  Sparkles,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Link2,
  FileText,
  ChevronDown,
  ChevronUp,
  Upload,
  Music,
  MousePointerClick,
  Clock,
} from 'lucide-react';
import { KaraokeLine, KaraokeProject } from '../types/karaoke';
import { YouTubeMiniPlayer } from './YouTubeMiniPlayer';
import { formatSeconds, recalculateAndCalibrateTimings } from '../utils/audioHelpers';
import { ensureCompleteLyricReadings } from '../utils/offlineJapaneseTranslator';
import {
  parseAnyTranscriptOrProjectFile,
  formatCuesAsTimestampedText,
  THIRD_PARTY_IMPORT_ACCEPT,
} from '../utils/thirdPartyTranscriptParser';
import {
  ExtractorStatusModal,
  ExtractorCooldownStatus,
  formatExtractorCooldownRemaining,
} from './ExtractorStatusModal';
import {
  getSnapshotExtractorStatus,
  setGlobalExtractorStatus,
  subscribeExtractorStatus,
  refreshGlobalExtractorStatus,
} from '../utils/extractorStatusStore';
import {
  getCachedExtractedSession,
  setCachedExtractedSession,
} from '../utils/extractedSessionCache';

interface YouTubeTranscriptModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultLyricFormat?: 'romaji' | 'nihongo';
  onTranscriptLoaded: (project: KaraokeProject, source?: string) => void;
}

type DetectedLink =
  | { kind: 'youtube'; id: string; key: string; url: string; isYouTubeMusic?: boolean }
  | { kind: 'spotify'; id: string; key: string; url: string }
  | null;

interface SpotifyPreviewInfo {
  trackId: string;
  spotifyUrl: string;
  title: string;
  artist: string;
  duration: number;
  thumbnailUrl: string;
  youtubeVideoId: string;
}

function extractVideoIdClient(input: string): string | null {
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
}

function extractSpotifyTrackIdClient(input: string): string | null {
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
    // fallback regex
  }
  const regexMatch = trimmed.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([a-zA-Z0-9]{22})/i);
  return regexMatch ? regexMatch[1] : null;
}

function isSpotifyShortLink(input: string): boolean {
  return /^https?:\/\/(?:spotify\.link|spoti\.fi)\/[a-zA-Z0-9]+/i.test((input || '').trim());
}

function isYouTubeMusicUrlClient(input: string): boolean {
  const trimmed = (input || '').trim();
  if (!trimmed) return false;
  try {
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(normalized);
    return url.hostname.toLowerCase() === 'music.youtube.com';
  } catch {
    return /(?:^|\/\/)music\.youtube\.com(?:\/|$)/i.test(trimmed);
  }
}

function detectLinkClient(input: string): DetectedLink {
  const spId = extractSpotifyTrackIdClient(input);
  if (spId) {
    return {
      kind: 'spotify',
      id: spId,
      key: `sp:${spId}`,
      url: `https://open.spotify.com/track/${spId}`,
    };
  }
  const ytId = extractVideoIdClient(input);
  if (ytId) {
    const isYtm = isYouTubeMusicUrlClient(input);
    return {
      kind: 'youtube',
      isYouTubeMusic: isYtm,
      id: ytId,
      key: isYtm ? `ytm:${ytId}` : `yt:${ytId}`,
      url: isYtm ? `https://music.youtube.com/watch?v=${ytId}` : `https://www.youtube.com/watch?v=${ytId}`,
    };
  }
  return null;
}

function formatLinesToTranscriptText(lines: KaraokeLine[], format: 'romaji' | 'nihongo'): string {
  const isRomaji = format === 'romaji';
  return (lines || [])
    .map((l) => {
      const txt = (
        isRomaji
          ? l.romanization || l.text || l.japaneseText
          : l.japaneseText || l.text || l.romanization
      )?.trim();
      if (!txt) return '';
      const ts = formatSeconds(typeof l.startTime === 'number' ? l.startTime : 0);
      return `${ts} ${txt}`;
    })
    .filter(Boolean)
    .join('\n');
}

interface TranscriptColorSegment {
  text: string;
  color: string;
}

interface TranscriptColorState {
  hasColors: boolean;
  formattedLines: string[];
  lineSegments: TranscriptColorSegment[][];
  byNormBody: Map<string, TranscriptColorSegment[]>;
}

function toReadableHexColor(raw: string | undefined): string {
  const hex = (raw || '#F4F4F5').trim();
  if (!hex || hex === 'default') return '#F4F4F5';
  const m = hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (m) {
    const r = parseInt(m[1], 16);
    const g = parseInt(m[2], 16);
    const b = parseInt(m[3], 16);
    if (r * 0.299 + g * 0.587 + b * 0.114 < 48) {
      return '#F4F4F5';
    }
  }
  return hex;
}

function buildTranscriptColorState(lines: KaraokeLine[], format: 'romaji' | 'nihongo'): TranscriptColorState | null {
  if (!Array.isArray(lines) || lines.length === 0) return null;
  const hasRealWordColors = lines.some((l) =>
    Array.isArray(l.words) && l.words.some((w) => typeof w.color === 'string' && w.color.trim() !== '' && w.color !== 'default')
  );
  if (!hasRealWordColors) return null;

  const isRomaji = format === 'romaji';
  const formattedLines: string[] = [];
  const lineSegments: TranscriptColorSegment[][] = [];
  const byNormBody = new Map<string, TranscriptColorSegment[]>();

  for (const l of lines) {
    const txt = (
      isRomaji
        ? l.romanization || l.text || l.japaneseText
        : l.japaneseText || l.text || l.romanization
    )?.trim();
    if (!txt) continue;

    const words = Array.isArray(l.words) ? l.words : [];
    const wordSegs: TranscriptColorSegment[] = [];
    if (words.length > 0) {
      let cursor = 0;
      const lowerLine = txt.toLowerCase();
      for (const w of words) {
        const wTxt = (isRomaji ? w.romanization || w.text : w.japaneseText || w.text || '').trim();
        const wColor = toReadableHexColor(w.color);
        if (!wTxt) continue;
        const foundAt = lowerLine.indexOf(wTxt.toLowerCase(), cursor);
        if (foundAt !== -1 && foundAt <= cursor + 12) {
          if (foundAt > cursor) {
            wordSegs.push({ text: txt.slice(cursor, foundAt), color: wordSegs[wordSegs.length - 1]?.color || '#E4E4E7' });
          }
          wordSegs.push({ text: txt.slice(foundAt, foundAt + wTxt.length), color: wColor });
          cursor = foundAt + wTxt.length;
        }
      }
      if (cursor < txt.length) {
        const tailColor = words[words.length - 1]?.color;
        if (cursor === 0) {
          // Proportional word color distribution across exact txt characters
          const chars = Array.from(txt);
          const totalWordChars = Math.max(1, words.reduce((acc, w) => acc + ((isRomaji ? w.romanization || w.text : w.japaneseText || w.text || '').trim().length || 1), 0));
          let cPos = 0;
          let wAcc = 0;
          words.forEach((w, wIdx) => {
            const wLen = (isRomaji ? w.romanization || w.text : w.japaneseText || w.text || '').trim().length || 1;
            wAcc += wLen;
            const nextPos = wIdx === words.length - 1 ? chars.length : Math.max(cPos, Math.min(chars.length, Math.round((wAcc / totalWordChars) * chars.length)));
            const slice = chars.slice(cPos, nextPos).join('');
            cPos = nextPos;
            if (slice) wordSegs.push({ text: slice, color: toReadableHexColor(w.color) });
          });
        } else {
          wordSegs.push({ text: txt.slice(cursor), color: toReadableHexColor(tailColor) });
        }
      }
    }
    const segs = wordSegs.length > 0 ? wordSegs : [{ text: txt, color: '#F4F4F5' }];
    const ts = formatSeconds(typeof l.startTime === 'number' ? l.startTime : 0);
    formattedLines.push(`${ts} ${txt}`);
    lineSegments.push(segs);
    const normBody = txt.toLowerCase().replace(/\s+/g, ' ').trim();
    if (normBody && !byNormBody.has(normBody)) {
      byNormBody.set(normBody, segs);
    }
  }

  return formattedLines.length > 0 ? { hasColors: true, formattedLines, lineSegments, byNormBody } : null;
}

function renderTranscriptColoredOverlay(textValue: string, colorState: TranscriptColorState): React.ReactNode {
  const lines = textValue.split('\n');
  return lines.map((lineStr, idx) => {
    const suffix = idx < lines.length - 1 ? '\n' : textValue.endsWith('\n') ? ' ' : '';
    const tsMatch = lineStr.match(/^(\[?\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?\]?\s+)(.*)$/);
    const tsPrefix = tsMatch ? tsMatch[1] : '';
    const bodyText = tsMatch ? tsMatch[2] : lineStr;

    let matchedSegs: TranscriptColorSegment[] | undefined;
    if (colorState.formattedLines[idx] === lineStr) {
      matchedSegs = colorState.lineSegments[idx];
    } else if (bodyText.trim()) {
      matchedSegs = colorState.byNormBody.get(bodyText.trim().toLowerCase().replace(/\s+/g, ' '));
    }

    if (!matchedSegs || matchedSegs.length === 0) {
      return (
        <React.Fragment key={idx}>
          <span className="text-zinc-200">{lineStr}</span>
          {suffix}
        </React.Fragment>
      );
    }

    const joined = matchedSegs.map((s) => s.text).join('');
    let bodyNodes: React.ReactNode;
    if (joined === bodyText) {
      bodyNodes = matchedSegs.map((s, sIdx) => (
        <span key={`${idx}-${sIdx}`} style={{ color: s.color }}>
          {s.text}
        </span>
      ));
    } else {
      const chars = Array.from(bodyText);
      const totalSegChars = Math.max(1, joined.length);
      let cursor = 0;
      let acc = 0;
      bodyNodes = matchedSegs.map((s, sIdx) => {
        acc += s.text.length;
        const nextCursor = sIdx === matchedSegs!.length - 1 ? chars.length : Math.max(cursor, Math.min(chars.length, Math.round((acc / totalSegChars) * chars.length)));
        const slice = chars.slice(cursor, nextCursor).join('');
        cursor = nextCursor;
        if (!slice) return null;
        return (
          <span key={`${idx}-${sIdx}`} style={{ color: s.color }}>
            {slice}
          </span>
        );
      });
    }

    return (
      <React.Fragment key={idx}>
        {tsPrefix && <span className="text-zinc-400">{tsPrefix}</span>}
        {bodyNodes}
        {suffix}
      </React.Fragment>
    );
  });
}

function projectHasTargetScript(lines: KaraokeLine[], format: 'romaji' | 'nihongo'): boolean {
  if (!lines || lines.length === 0) return false;
  if (format === 'romaji') {
    return lines.every((l) => {
      const candidate = (l.romanization || l.text || '').trim();
      return candidate.length > 0 && !/[\u3040-\u30ff\u4e00-\u9faf]/.test(candidate);
    });
  }
  return lines.every((l) => {
    const candidate = (l.japaneseText || '').trim();
    return candidate.length > 0;
  });
}

const JP_CHAR_REGEX = /[\u3040-\u30ff\u4e00-\u9faf]/;

function applyFormatAndFinalizeProject(
  baseProject: KaraokeProject,
  lyricFormat: 'romaji' | 'nihongo'
): KaraokeProject {
  const isRomaji = lyricFormat === 'romaji';
  const preparedLines = (baseProject.song?.lines || []).map((l) => {
    const rawText = (l.text || '').trim();
    const rawRom = (l.romanization || '').trim();
    const rawJap = (l.japaneseText || '').trim();

    const safeRom = rawRom && !JP_CHAR_REGEX.test(rawRom) ? rawRom : '';
    const safeJap =
      rawJap || (JP_CHAR_REGEX.test(rawText) ? rawText : '') || (JP_CHAR_REGEX.test(rawRom) ? rawRom : '');
    const displayBase = (isRomaji ? safeRom || rawText : safeJap || rawText).trim();

    return {
      ...l,
      text: displayBase,
      romanization: safeRom,
      japaneseText: safeJap,
      words: (l.words || []).map((w) => {
        const wRawText = (w.text || '').trim();
        const wRawRom = (w.romanization || '').trim();
        const wRawJap = (w.japaneseText || '').trim();
        const wSafeRom = wRawRom && !JP_CHAR_REGEX.test(wRawRom) ? wRawRom : '';
        const wSafeJap =
          wRawJap ||
          (JP_CHAR_REGEX.test(wRawText) ? wRawText : '') ||
          (JP_CHAR_REGEX.test(wRawRom) ? wRawRom : '');
        return {
          ...w,
          text: (isRomaji ? wSafeRom || wRawText : wSafeJap || wRawText).trim(),
          romanization: wSafeRom,
          japaneseText: wSafeJap,
        };
      }),
    };
  });

  const cloned: KaraokeProject = {
    ...baseProject,
    song: {
      ...baseProject.song,
      lyricFormat,
      lines: preparedLines,
    },
  };

  if (cloned.song.lines.length > 0) {
    const maxLineEnd = cloned.song.lines.reduce((m, l) => Math.max(m, l.endTime || 0), 0);
    const safeDuration =
      cloned.song.duration && cloned.song.duration > 0
        ? Math.max(cloned.song.duration, Math.ceil(maxLineEnd))
        : Math.max(15, Math.ceil(maxLineEnd + 1));
    cloned.song.duration = safeDuration;
    let finalizedLines = recalculateAndCalibrateTimings(
      cloned.song.lines,
      safeDuration
    );
    finalizedLines = ensureCompleteLyricReadings(finalizedLines).map((l) => {
      const targetText = (isRomaji ? l.romanization || l.text : l.japaneseText || l.text).trim();
      return {
        ...l,
        text: targetText,
        words: (l.words || []).map((w) => ({
          ...w,
          text: (isRomaji ? w.romanization || w.text : w.japaneseText || w.text).trim(),
        })),
      };
    });
    cloned.song.lines = finalizedLines;
  }
  return cloned;
}

export const YouTubeTranscriptModal: React.FC<YouTubeTranscriptModalProps> = ({
  isOpen,
  onClose,
  defaultLyricFormat = 'romaji',
  onTranscriptLoaded,
}) => {
  const [linkInput, setLinkInput] = useState('');
  const [resolvedShortSpotify, setResolvedShortSpotify] = useState<SpotifyPreviewInfo | null>(null);
  const [spotifyPreview, setSpotifyPreview] = useState<SpotifyPreviewInfo | null>(null);
  const [spotifyPreviewLoading, setSpotifyPreviewLoading] = useState(false);
  const [lyricFormat, setLyricFormat] = useState<'romaji' | 'nihongo'>(defaultLyricFormat);
  const [showTranscriptBox, setShowTranscriptBox] = useState(true);
  const [transcriptText, setTranscriptText] = useState('');
  const [hasManualEdits, setHasManualEdits] = useState(false);
  const [autoFetchStatus, setAutoFetchStatus] = useState<'idle' | 'fetching' | 'ready' | 'error'>('idle');
  const [autoFetchUnsynced, setAutoFetchUnsynced] = useState<boolean>(false);
  const [activeFetchMode, setActiveFetchMode] = useState<'ai' | 'no-ai' | null>(null);
  const [autoFetchLineCount, setAutoFetchLineCount] = useState<number>(0);
  const [autoFetchNotice, setAutoFetchNotice] = useState<string | null>(null);
  const [extractorCooldown, setExtractorCooldown] = useState<ExtractorCooldownStatus | null>(() =>
    getSnapshotExtractorStatus()
  );
  const [cooldownNow, setCooldownNow] = useState<number>(() => Date.now());
  const [showExtractorStatusModal, setShowExtractorStatusModal] = useState(false);
  const [isRefreshingExtractorStatus, setIsRefreshingExtractorStatus] = useState(false);
  const [availableCaptions, setAvailableCaptions] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [previewDuration, setPreviewDuration] = useState<number>(0);
  const [guideToLoadBtn, setGuideToLoadBtn] = useState(false);
  const [transcriptColorState, setTranscriptColorState] = useState<TranscriptColorState | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const transcriptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const transcriptOverlayRef = useRef<HTMLDivElement | null>(null);
  const loadTranscriptBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);
  const prevTranscriptFilledRef = useRef(false);
  const transcriptPastedRef = useRef(false);
  const lyricFormatRef = useRef(lyricFormat);
  const hasManualEditsRef = useRef(hasManualEdits);
  const activeLinkKeyRef = useRef<string | null>(null);
  const prevLinkKeyRef = useRef<string | null>(null);
  const mediaDurationRef = useRef<number>(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const cachedAutoRef = useRef<{
    linkKey: string;
    mode: 'ai' | 'no-ai' | 'auto';
    format: 'romaji' | 'nihongo';
    project: KaraokeProject;
    source?: string;
    usedDuration: number;
  } | null>(null);
  const inFlightAutoRef = useRef<{
    linkKey: string;
    mode: 'ai' | 'no-ai' | 'auto';
    format: 'romaji' | 'nihongo';
    promise: Promise<{ project: KaraokeProject; source?: string } | null>;
  } | null>(null);

  lyricFormatRef.current = lyricFormat;
  hasManualEditsRef.current = hasManualEdits;

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setLyricFormat(defaultLyricFormat);
      setErrorMessage(null);
      setGuideToLoadBtn(false);
    }
    if (!isOpen && wasOpenRef.current) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      inFlightAutoRef.current = null;
      setActiveFetchMode(null);
      setAutoFetchStatus((prev) => (prev === 'fetching' ? 'idle' : prev));
      prevTranscriptFilledRef.current = false;
      transcriptPastedRef.current = false;
      setGuideToLoadBtn(false);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, defaultLyricFormat]);

  // Guide cursor & focus to Load Transcript button whenever Transcript Timestamps is filled
  useEffect(() => {
    if (!isOpen) return;
    const isNowFilled = transcriptText.trim().length > 0;
    const wasFilled = prevTranscriptFilledRef.current;
    prevTranscriptFilledRef.current = isNowFilled;

    if (!isNowFilled) {
      setGuideToLoadBtn(false);
      transcriptPastedRef.current = false;
      return;
    }

    const becameFilled = !wasFilled;
    const pastedNow = transcriptPastedRef.current;
    const autoReady = autoFetchStatus === 'ready';

    if (becameFilled || pastedNow || autoReady) {
      transcriptPastedRef.current = false;
      setGuideToLoadBtn(true);

      const isUserTypingManually =
        document.activeElement === transcriptTextareaRef.current && !pastedNow && becameFilled && autoFetchStatus !== 'ready';

      const timer = window.setTimeout(() => {
        const btn = loadTranscriptBtnRef.current;
        if (!btn || btn.disabled) return;
        btn.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        if (!isUserTypingManually) {
          btn.focus({ preventScroll: true });
        }
      }, 60);

      const hideCueTimer = window.setTimeout(() => {
        setGuideToLoadBtn(false);
      }, 6000);

      return () => {
        window.clearTimeout(timer);
        window.clearTimeout(hideCueTimer);
      };
    }
  }, [isOpen, transcriptText, autoFetchStatus]);

  const directDetected = useMemo(() => detectLinkClient(linkInput), [linkInput]);

  // Resolve spotify.link / spoti.fi shortlinks & Spotify track metadata preview
  useEffect(() => {
    if (!isOpen) return;
    const trimmed = linkInput.trim();
    if (!trimmed) {
      setResolvedShortSpotify(null);
      setSpotifyPreview(null);
      setSpotifyPreviewLoading(false);
      return;
    }

    if (directDetected?.kind === 'youtube') {
      setResolvedShortSpotify(null);
      setSpotifyPreview(null);
      setSpotifyPreviewLoading(false);
      return;
    }

    if (directDetected?.kind === 'spotify' || isSpotifyShortLink(trimmed)) {
      let cancelled = false;
      setSpotifyPreviewLoading(true);
      fetch(`/api/resolve-song-link?url=${encodeURIComponent(trimmed)}`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled || !data || data.provider !== 'spotify') {
            if (!cancelled) setSpotifyPreview(null);
            return;
          }
          const info: SpotifyPreviewInfo = {
            trackId: data.spotifyTrackId,
            spotifyUrl: data.spotifyUrl,
            title: data.title || 'Spotify Track',
            artist: data.artist || 'Spotify Artist',
            duration: Number(data.duration) || 0,
            thumbnailUrl: data.thumbnailUrl || '',
            youtubeVideoId: data.youtubeVideoId || '',
          };
          setSpotifyPreview(info);
          if (isSpotifyShortLink(trimmed)) {
            setResolvedShortSpotify(info);
          }
          if (info.duration > 0) {
            mediaDurationRef.current = info.duration;
            setPreviewDuration(info.duration);
          }
        })
        .catch(() => {
          if (!cancelled) setSpotifyPreview(null);
        })
        .finally(() => {
          if (!cancelled) setSpotifyPreviewLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }

    setResolvedShortSpotify(null);
    setSpotifyPreview(null);
    setSpotifyPreviewLoading(false);
  }, [isOpen, linkInput, directDetected?.key]);

  const detectedLink: DetectedLink = useMemo(() => {
    if (directDetected) return directDetected;
    if (resolvedShortSpotify?.trackId) {
      return {
        kind: 'spotify',
        id: resolvedShortSpotify.trackId,
        key: `sp:${resolvedShortSpotify.trackId}`,
        url: resolvedShortSpotify.spotifyUrl,
      };
    }
    return null;
  }, [directDetected, resolvedShortSpotify]);

  activeLinkKeyRef.current = detectedLink?.key || null;

  const runFetchTranscript = useCallback(
    async (
      targetLink: NonNullable<DetectedLink>,
      rawUrlString: string,
      targetFormat: 'romaji' | 'nihongo',
      fetchMode: 'ai' | 'no-ai' | 'auto',
      forceRefresh: boolean = false
    ): Promise<{ project: KaraokeProject; source?: string } | null> => {
      const cached =
        cachedAutoRef.current?.linkKey === targetLink.key &&
        cachedAutoRef.current.mode === fetchMode
          ? cachedAutoRef.current
          : null;
      if (
        cached &&
        (cached.format === targetFormat ||
          projectHasTargetScript(cached.project.song?.lines || [], targetFormat))
      ) {
        const finalizedCached = applyFormatAndFinalizeProject(cached.project, targetFormat);
        const formatted = formatLinesToTranscriptText(finalizedCached.song?.lines || [], targetFormat);
        setHasManualEdits(false);
        hasManualEditsRef.current = false;
        setTranscriptText(formatted);
        setTranscriptColorState(buildTranscriptColorState(finalizedCached.song?.lines || [], targetFormat));
        setAutoFetchLineCount(finalizedCached.song?.lines?.length || 0);
        setAutoFetchStatus('ready');
        setAutoFetchNotice('Restored saved transcript session (cached for 30 min — no extra quota used).');
        setShowTranscriptBox(true);
        return { project: finalizedCached, source: cached.source };
      }

      const persisted = getCachedExtractedSession(targetLink.key, fetchMode);
      if (
        persisted &&
        (persisted.format === targetFormat ||
          projectHasTargetScript(persisted.project.song?.lines || [], targetFormat))
      ) {
        const finalizedPersisted = applyFormatAndFinalizeProject(persisted.project, targetFormat);
        const formatted = formatLinesToTranscriptText(finalizedPersisted.song?.lines || [], targetFormat);
        cachedAutoRef.current = {
          linkKey: targetLink.key,
          mode: fetchMode,
          format: targetFormat,
          project: finalizedPersisted,
          source: persisted.source,
          usedDuration: mediaDurationRef.current || persisted.usedDuration || 0,
        };
        if (persisted.usedDuration > 0 && mediaDurationRef.current === 0) {
          mediaDurationRef.current = persisted.usedDuration;
          setPreviewDuration(persisted.usedDuration);
        }
        setErrorMessage(null);
        setHasManualEdits(false);
        hasManualEditsRef.current = false;
        setTranscriptText(formatted);
        setTranscriptColorState(buildTranscriptColorState(finalizedPersisted.song?.lines || [], targetFormat));
        setAutoFetchLineCount(finalizedPersisted.song?.lines?.length || 0);
        setAutoFetchUnsynced(persisted.hasSyncedAnchors === false);
        setAutoFetchStatus('ready');
        setAutoFetchNotice('Restored saved transcript session from the last 30 minutes (no quota used).');
        setAvailableCaptions([]);
        setShowTranscriptBox(true);
        void refreshGlobalExtractorStatus(false);
        return { project: finalizedPersisted, source: persisted.source };
      }

      if (
        !forceRefresh &&
        inFlightAutoRef.current &&
        inFlightAutoRef.current.linkKey === targetLink.key &&
        inFlightAutoRef.current.mode === fetchMode
      ) {
        return inFlightAutoRef.current.promise;
      }

      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setErrorMessage(null);
      setHasManualEdits(false);
      hasManualEditsRef.current = false;
      setTranscriptText('');
      setTranscriptColorState(null);
      setAutoFetchLineCount(0);
      setActiveFetchMode(fetchMode === 'auto' ? null : fetchMode);
      setAutoFetchUnsynced(false);
      setAutoFetchStatus('fetching');
      setAutoFetchNotice(null);
      setShowTranscriptBox(true);

      let fetchPromise: Promise<{ project: KaraokeProject; source?: string } | null> | null = null;
      const usedDuration = mediaDurationRef.current || 0;
      fetchPromise = (async (): Promise<{ project: KaraokeProject; source?: string } | null> => {
        try {
          const response = await fetch('/api/link-transcript', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              linkUrl: rawUrlString || targetLink.url,
              youtubeUrl: rawUrlString || targetLink.url,
              lyricFormat: targetFormat,
              manualTranscriptText: '',
              videoDuration: usedDuration,
              mode: fetchMode,
            }),
            signal: controller.signal,
          });

          const data = await response.json().catch(() => ({}));
          if (data?.extractorCooldown) {
            const updated = setGlobalExtractorStatus(data.extractorCooldown);
            setExtractorCooldown(updated);
            setCooldownNow(Date.now());
          }
          if (data?.needsTranscriptInput) {
            if (activeLinkKeyRef.current === targetLink.key) {
              if (Array.isArray(data.availableCaptions)) {
                setAvailableCaptions(data.availableCaptions);
              }
              if (typeof data.duration === 'number' && data.duration > 0 && mediaDurationRef.current === 0) {
                mediaDurationRef.current = Math.round(data.duration);
                setPreviewDuration(Math.round(data.duration));
              }
              setAutoFetchStatus('error');
              setAutoFetchNotice(
                data.error ||
                  'Could not retrieve captions/synced lyrics automatically. Try "Transcript (AI)" or paste/import a .VTT / .SRT / .LRC / .TXT file.'
              );
            }
            return null;
          }

          if (!response.ok || !data?.project) {
            throw new Error(data?.error || 'Could not fetch transcript for this link.');
          }

          const activeFmt = lyricFormatRef.current;
          const fetchedProject = applyFormatAndFinalizeProject(data.project, activeFmt);
          const knownPlayerDur = mediaDurationRef.current;
          if (
            knownPlayerDur > 0 &&
            (!fetchedProject.song.duration || Math.abs(fetchedProject.song.duration - knownPlayerDur) > 3)
          ) {
            fetchedProject.song.duration = Math.max(
              knownPlayerDur,
              Math.ceil(
                (fetchedProject.song.lines || []).reduce((m, l) => Math.max(m, l.endTime || 0), 0)
              )
            );
          }

          cachedAutoRef.current = {
            linkKey: targetLink.key,
            mode: fetchMode,
            format: activeFmt,
            project: fetchedProject,
            source: data.source,
            usedDuration: knownPlayerDur || usedDuration,
          };

          if (!data?.fallbackUsed && (fetchedProject.song?.lines?.length || 0) > 0) {
            setCachedExtractedSession({
              linkKey: targetLink.key,
              mode: fetchMode,
              format: activeFmt,
              project: fetchedProject,
              source: data.source,
              hasSyncedAnchors: data?.hasSyncedAnchors,
              fallbackUsed: Boolean(data?.fallbackUsed),
              aiRefined: Boolean(data?.aiRefined),
              hybridNoAiFirst: Boolean(data?.hybridNoAiFirst),
              aiWordDetailed: Boolean(data?.aiWordDetailed),
              audioWordTranscribed: Boolean(data?.audioWordTranscribed),
              spotifyTimestampsUsed: Boolean(data?.spotifyTimestampsUsed),
              usedDuration: knownPlayerDur || usedDuration,
            });
          }

          if (activeLinkKeyRef.current === targetLink.key) {
            const formattedText = formatLinesToTranscriptText(fetchedProject.song?.lines || [], activeFmt);
            setTranscriptText(formattedText);
            setTranscriptColorState(buildTranscriptColorState(fetchedProject.song?.lines || [], activeFmt));
            setAutoFetchLineCount(fetchedProject.song?.lines?.length || 0);
            setAutoFetchUnsynced(data?.hasSyncedAnchors === false);
            setAutoFetchStatus('ready');
            setAutoFetchNotice(
              data?.fallbackUsed
                ? data?.aiRefined
                  ? 'AI servers are busy right now — processed with detailed No-AI background data (Wiki / Captions / Calibrated Timings) and refined with AI.'
                  : 'AI servers are experiencing high demand right now — automatically processed with detailed No-AI fallback (Wiki / Captions / Calibrated Timings).'
                : data?.hasSyncedAnchors === false
                  ? targetLink.kind === 'youtube' && !targetLink.isYouTubeMusic
                    ? 'YouTube captions/transcript could not be retrieved automatically — showing estimated timings from lyrics. Click "Transcript (AI)" or paste YouTube\'s transcript timestamps below for exact sync.'
                    : 'Synced Spotify/LRCLIB timestamps are unavailable for this track — showing estimated timings from plain lyrics. Click "Transcript (AI)" or import a .LRC file for exact timing.'
                  : data?.hybridNoAiFirst && data?.aiWordDetailed
                    ? data?.audioWordTranscribed
                      ? 'Built clean line lyrics in background (Wiki / Captions) and transcribed word-by-word timings directly from extracted audio.'
                      : 'Built clean line lyrics from background data (Wiki / Captions / Calibrated Timings) and detailed word-by-word timings with AI.'
                    : data?.audioWordTranscribed
                      ? 'Transcribed lyrics and word-by-word timings directly from extracted audio (audio-only).'
                      : targetLink.kind === 'youtube' && targetLink.isYouTubeMusic && data?.spotifyTimestampsUsed
                        ? 'Loaded synced timestamps from Spotify for this YouTube Music track.'
                        : null
            );
            setAvailableCaptions([]);
          }

          return { project: fetchedProject, source: data.source };
        } catch (err: any) {
          if (err?.name === 'AbortError') return null;
          if (activeLinkKeyRef.current === targetLink.key) {
            setAutoFetchStatus('error');
            setAutoFetchNotice(
              err?.message ||
                'Failed to fetch transcript. You can retry with Transcript (AI), paste timestamped lines manually, or import a .VTT/.SRT/.LRC/.TXT file.'
            );
          }
          return null;
        } finally {
          if (inFlightAutoRef.current?.promise === fetchPromise) {
            inFlightAutoRef.current = null;
          }
          setActiveFetchMode(null);
        }
      })();

      inFlightAutoRef.current = {
        linkKey: targetLink.key,
        mode: fetchMode,
        format: targetFormat,
        promise: fetchPromise,
      };

      return fetchPromise;
    },
    []
  );

  // Reset per-link transcript state when link changes
  useEffect(() => {
    if (!isOpen) return;
    const nextKey = detectedLink?.key || null;
    if (prevLinkKeyRef.current !== nextKey) {
      prevLinkKeyRef.current = nextKey;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      inFlightAutoRef.current = null;
      cachedAutoRef.current = null;
      mediaDurationRef.current = 0;
      setPreviewDuration(0);
      setActiveFetchMode(null);
      setAutoFetchUnsynced(false);
      setAutoFetchStatus('idle');
      setAutoFetchLineCount(0);
      setAutoFetchNotice(null);
      setAvailableCaptions([]);
      if (!hasManualEditsRef.current) {
        const activeFmt = lyricFormatRef.current;
        const restored = nextKey
          ? getCachedExtractedSession(nextKey, 'ai') ||
            getCachedExtractedSession(nextKey, 'no-ai') ||
            getCachedExtractedSession(nextKey, 'auto')
          : null;
        if (
          restored &&
          (restored.format === activeFmt ||
            projectHasTargetScript(restored.project.song?.lines || [], activeFmt))
        ) {
          const finalizedRestored = applyFormatAndFinalizeProject(restored.project, activeFmt);
          const formatted = formatLinesToTranscriptText(finalizedRestored.song?.lines || [], activeFmt);
          cachedAutoRef.current = {
            linkKey: restored.linkKey,
            mode: restored.mode,
            format: activeFmt,
            project: finalizedRestored,
            source: restored.source,
            usedDuration: restored.usedDuration || 0,
          };
          if (restored.usedDuration > 0) {
            mediaDurationRef.current = restored.usedDuration;
            setPreviewDuration(restored.usedDuration);
          }
          setTranscriptText(formatted);
          setTranscriptColorState(buildTranscriptColorState(finalizedRestored.song?.lines || [], activeFmt));
          setAutoFetchLineCount(finalizedRestored.song?.lines?.length || 0);
          setAutoFetchUnsynced(restored.hasSyncedAnchors === false);
          setAutoFetchStatus('ready');
          setAutoFetchNotice('Restored saved transcript session from the last 30 minutes (no quota used).');
          setShowTranscriptBox(true);
        } else {
          setTranscriptText('');
          setTranscriptColorState(null);
        }
      }
    }
  }, [isOpen, detectedLink?.key]);

  const refreshExtractorStatus = useCallback(async () => {
    setIsRefreshingExtractorStatus(true);
    try {
      const updated = await refreshGlobalExtractorStatus(true);
      if (updated) {
        setExtractorCooldown(updated);
        setCooldownNow(Date.now());
      }
    } catch {
      // ignore transient network errors
    } finally {
      setIsRefreshingExtractorStatus(false);
    }
  }, []);

  // Subscribe to global page-load extractor status and refresh live when modal opens
  useEffect(() => {
    const sync = (next: ExtractorCooldownStatus | null) => {
      setExtractorCooldown(next);
      setCooldownNow(Date.now());
    };
    const latest = getSnapshotExtractorStatus();
    if (latest) sync(latest);
    const unsub = subscribeExtractorStatus(sync);
    void refreshGlobalExtractorStatus(false);
    return unsub;
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    void refreshGlobalExtractorStatus(true);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !extractorCooldown?.active) return;
    const updateTick = () => {
      const now = Date.now();
      setCooldownNow(now);
      if (now >= extractorCooldown.cooldownUntil) {
        const finished: ExtractorCooldownStatus = {
          ...extractorCooldown,
          active: false,
          skipped: false,
          justExhausted: false,
          cooldownUntil: 0,
          remainingSeconds: 0,
          fallbackTarget: 'none',
          message:
            'Cooldown finished — caption extractor is ready again (auto-switches to LRCLIB if quota runs out).',
        };
        setGlobalExtractorStatus(finished);
        setExtractorCooldown(finished);
        void refreshGlobalExtractorStatus(true);
      }
    };
    updateTick();
    const timer = window.setInterval(updateTick, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, extractorCooldown]);

  // Update transcript preview when toggling Romaji / Japanese (instant switch without redundant re-fetch)
  const handleSelectLyricFormat = (nextFormat: 'romaji' | 'nihongo') => {
    setLyricFormat(nextFormat);
    lyricFormatRef.current = nextFormat;
    if (!detectedLink || hasManualEdits) return;

    if (cachedAutoRef.current?.linkKey === detectedLink.key) {
      const cached = cachedAutoRef.current;
      if (
        cached.format === nextFormat ||
        projectHasTargetScript(cached.project.song?.lines || [], nextFormat)
      ) {
        const finalizedForFormat = applyFormatAndFinalizeProject(cached.project, nextFormat);
        const updatedText = formatLinesToTranscriptText(finalizedForFormat.song?.lines || [], nextFormat);
        setTranscriptText(updatedText);
        setTranscriptColorState(buildTranscriptColorState(finalizedForFormat.song?.lines || [], nextFormat));
        setAutoFetchLineCount(finalizedForFormat.song?.lines?.length || 0);
        setAutoFetchStatus('ready');
        return;
      }
      runFetchTranscript(detectedLink, linkInput.trim(), nextFormat, cached.mode, true);
    }
  };

  if (!isOpen) return null;

  const isSpotifyLink = detectedLink?.kind === 'spotify' || isSpotifyShortLink(linkInput);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detectedLink) {
      setErrorMessage('Please enter a valid YouTube or Spotify track URL.');
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      // Case 1: User manually edited, pasted, or imported custom transcript timestamps
      if (hasManualEdits && transcriptText.trim().length > 0) {
        abortControllerRef.current?.abort();
        abortControllerRef.current = null;
        inFlightAutoRef.current = null;

        const response = await fetch('/api/link-transcript', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            linkUrl: linkInput.trim() || detectedLink.url,
            youtubeUrl: linkInput.trim() || detectedLink.url,
            lyricFormat,
            manualTranscriptText: transcriptText,
            videoDuration: mediaDurationRef.current || 0,
            mode: 'auto',
          }),
        });

        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data?.project) {
          throw new Error(data?.error || 'Failed to load transcript.');
        }

        const finalized = applyFormatAndFinalizeProject(data.project, lyricFormat);
        onTranscriptLoaded(finalized, data.source);
        onClose();
        return;
      }

      // Case 2: Reuse ready fetched project if it matches the selected link & script
      const cached = cachedAutoRef.current;
      if (
        cached &&
        cached.linkKey === detectedLink.key &&
        (cached.format === lyricFormat ||
          projectHasTargetScript(cached.project.song?.lines || [], lyricFormat))
      ) {
        const finalized = applyFormatAndFinalizeProject(cached.project, lyricFormat);
        onTranscriptLoaded(finalized, cached.source);
        onClose();
        return;
      }

      const persistedSubmit =
        getCachedExtractedSession(detectedLink.key, 'ai') ||
        getCachedExtractedSession(detectedLink.key, 'no-ai') ||
        getCachedExtractedSession(detectedLink.key, 'auto');
      if (
        persistedSubmit &&
        (persistedSubmit.format === lyricFormat ||
          projectHasTargetScript(persistedSubmit.project.song?.lines || [], lyricFormat))
      ) {
        const finalized = applyFormatAndFinalizeProject(persistedSubmit.project, lyricFormat);
        onTranscriptLoaded(finalized, persistedSubmit.source);
        onClose();
        return;
      }

      // Case 3: Wait for active in-flight fetch if matching
      if (
        inFlightAutoRef.current &&
        inFlightAutoRef.current.linkKey === detectedLink.key
      ) {
        const resolved = await inFlightAutoRef.current.promise;
        if (resolved?.project) {
          const finalized = applyFormatAndFinalizeProject(resolved.project, lyricFormat);
          onTranscriptLoaded(finalized, resolved.source);
          onClose();
          return;
        }
      }

      // Case 4: Fresh server fetch
      const response = await fetch('/api/link-transcript', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          linkUrl: linkInput.trim() || detectedLink.url,
          youtubeUrl: linkInput.trim() || detectedLink.url,
          lyricFormat,
          manualTranscriptText: '',
          videoDuration: mediaDurationRef.current || 0,
          mode: 'auto',
        }),
      });

      const data = await response.json().catch(() => ({}));
      if (data?.extractorCooldown) {
        const updated = setGlobalExtractorStatus(data.extractorCooldown);
        setExtractorCooldown(updated);
        setCooldownNow(Date.now());
      }
      if (data?.needsTranscriptInput) {
        if (Array.isArray(data.availableCaptions)) {
          setAvailableCaptions(data.availableCaptions);
        }
        setAutoFetchStatus('error');
        setAutoFetchNotice(data.error);
        setShowTranscriptBox(true);
        throw new Error(data.error);
      }
      if (!response.ok || !data?.project) {
        throw new Error(data?.error || 'Failed to load transcript.');
      }

      const finalized = applyFormatAndFinalizeProject(data.project, lyricFormat);
      cachedAutoRef.current = {
        linkKey: detectedLink.key,
        mode: 'auto',
        format: lyricFormat,
        project: finalized,
        source: data.source,
        usedDuration: mediaDurationRef.current || 0,
      };
      if (!data?.fallbackUsed && (finalized.song?.lines?.length || 0) > 0) {
        setCachedExtractedSession({
          linkKey: detectedLink.key,
          mode: 'auto',
          format: lyricFormat,
          project: finalized,
          source: data.source,
          hasSyncedAnchors: data?.hasSyncedAnchors,
          fallbackUsed: Boolean(data?.fallbackUsed),
          usedDuration: mediaDurationRef.current || 0,
        });
      }
      onTranscriptLoaded(finalized, data.source);
      onClose();
    } catch (err: any) {
      const msg = err?.message || 'Unable to load transcript from this link.';
      setErrorMessage(msg);
      setShowTranscriptBox(true);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
      <div className="relative w-full max-w-xl bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden my-8">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-zinc-950/80">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-gradient-to-br from-red-500/15 to-emerald-500/15 text-pink-400 border border-pink-500/30 rounded-xl shrink-0">
              <Link2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-white text-sm sm:text-base leading-tight">
                Load from Link
              </h3>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                Load YouTube or Spotify track &amp; extract transcript lines into Transcriber Editor
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isLoading}
            className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition cursor-pointer disabled:opacity-40"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-3.5">
          {errorMessage && (
            <div className="p-3 bg-red-950/50 border border-red-800 text-red-200 rounded-xl text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-400 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* YouTube or Spotify URL Input */}
          <div className="space-y-2">
            <label className="block text-xs font-bold text-zinc-200">
              YouTube or Spotify Track URL
            </label>
            <div className="flex items-center gap-2 bg-zinc-950 border border-zinc-800 focus-within:border-pink-500/70 rounded-xl px-3 py-2.5 transition">
              <Link2 className={`w-4 h-4 shrink-0 ${isSpotifyLink ? 'text-emerald-400' : 'text-red-400'}`} />
              <input
                type="text"
                value={linkInput}
                onChange={(e) => {
                  const nextUrl = e.target.value;
                  setLinkInput(nextUrl);
                  if (hasManualEdits && !nextUrl.trim()) {
                    setHasManualEdits(false);
                  }
                  if (errorMessage) setErrorMessage(null);
                }}
                placeholder="https://www.youtube.com/watch?v=... or https://open.spotify.com/track/..."
                disabled={isLoading}
                className="flex-1 bg-transparent text-xs sm:text-sm text-zinc-100 placeholder-zinc-600 focus:outline-none min-w-0"
              />
              {detectedLink && (
                <span
                  className={`text-[10px] font-mono px-2 py-0.5 rounded-md border shrink-0 flex items-center gap-1 ${
                    detectedLink.kind === 'spotify'
                      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                      : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  }`}
                >
                  <CheckCircle2 className="w-3 h-3" />
                  {detectedLink.kind === 'spotify'
                    ? 'Spotify'
                    : detectedLink.isYouTubeMusic
                      ? 'YouTube Music'
                      : detectedLink.id}
                </span>
              )}
            </div>

            {/* Live Compact YouTube Video Preview */}
            {detectedLink?.kind === 'youtube' && (
              <div className="flex items-center gap-3 p-2.5 rounded-xl bg-zinc-950/80 border border-zinc-800/80">
                <div className="w-32 aspect-video shrink-0">
                  <YouTubeMiniPlayer
                    videoId={detectedLink.id}
                    onReady={(dur) => {
                      if (dur > 0) {
                        const rounded = Math.round(dur);
                        mediaDurationRef.current = rounded;
                        setPreviewDuration(rounded);
                        if (cachedAutoRef.current?.linkKey === detectedLink.key) {
                          cachedAutoRef.current.project.song.duration = Math.max(
                            rounded,
                            cachedAutoRef.current.project.song.duration || 0
                          );
                        }
                      }
                    }}
                    onDurationChange={(dur) => {
                      if (dur > 0) {
                        const rounded = Math.round(dur);
                        mediaDurationRef.current = rounded;
                        setPreviewDuration(rounded);
                        if (cachedAutoRef.current?.linkKey === detectedLink.key) {
                          cachedAutoRef.current.project.song.duration = Math.max(
                            rounded,
                            cachedAutoRef.current.project.song.duration || 0
                          );
                        }
                      }
                    }}
                    className="w-full h-full border-zinc-800"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-xs font-semibold text-zinc-200 truncate">
                    {detectedLink.isYouTubeMusic ? 'YouTube Music Ready' : 'YouTube Video Ready'}
                  </p>
                  <p className="text-[11px] font-mono text-zinc-400 truncate">
                    {detectedLink.url}
                  </p>
                  {previewDuration > 0 && (
                    <p className="text-[10px] font-mono text-emerald-300">
                      Duration: {formatSeconds(previewDuration)}
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Live Compact Spotify Track Preview */}
            {isSpotifyLink && (
              <div className="flex items-center gap-3 p-2.5 rounded-xl bg-zinc-950/80 border border-emerald-500/25">
                {spotifyPreview?.thumbnailUrl ? (
                  <img
                    src={spotifyPreview.thumbnailUrl}
                    alt="Spotify cover art"
                    className="w-16 h-16 rounded-lg object-cover border border-zinc-800 bg-black shrink-0"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                    {spotifyPreviewLoading ? (
                      <Loader2 className="w-5 h-5 animate-spin" />
                    ) : (
                      <Music className="w-5 h-5" />
                    )}
                  </div>
                )}

                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300">
                      Spotify Track
                    </span>
                    {spotifyPreview?.youtubeVideoId && (
                      <span className="text-[10px] font-mono text-zinc-400 truncate">
                        Full Audio Sync Ready
                      </span>
                    )}
                  </div>
                  <p className="text-xs font-semibold text-zinc-100 truncate">
                    {spotifyPreviewLoading
                      ? 'Loading Spotify track info...'
                      : spotifyPreview?.title || 'Spotify Track Ready'}
                  </p>
                  {spotifyPreview?.artist && (
                    <p className="text-[11px] text-zinc-400 truncate">
                      {spotifyPreview.artist}
                    </p>
                  )}
                  {(spotifyPreview?.duration || previewDuration) > 0 && (
                    <p className="text-[10px] font-mono text-emerald-300">
                      Duration: {formatSeconds(spotifyPreview?.duration || previewDuration)}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Compact Default Lyrics Format Selector */}
          <div className="space-y-3">
            <div className="inline-flex flex-wrap items-center gap-2.5 px-3 py-1.5 bg-gradient-to-r from-red-950/20 via-zinc-950/80 to-emerald-950/20 border border-pink-500/25 rounded-xl">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                <span className="text-[11px] font-bold text-pink-300 uppercase tracking-wider font-mono whitespace-nowrap">
                  Default Lyrics Format:
                </span>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleSelectLyricFormat('romaji')}
                  disabled={isLoading}
                  className={`py-1 px-2.5 rounded-lg border text-[11px] font-bold transition-all cursor-pointer ${
                    lyricFormat === 'romaji'
                      ? 'bg-gradient-to-r from-pink-600 to-rose-600 text-white border-pink-400 shadow-sm shadow-pink-600/30'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-700'
                  }`}
                >
                  Romaji
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectLyricFormat('nihongo')}
                  disabled={isLoading}
                  className={`py-1 px-2.5 rounded-lg border text-[11px] font-bold transition-all cursor-pointer ${
                    lyricFormat === 'nihongo'
                      ? 'bg-gradient-to-r from-pink-600 to-rose-600 text-white border-pink-400 shadow-sm shadow-pink-600/30'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-700'
                  }`}
                >
                  <span className="font-['Noto_Sans_JP',sans-serif]">Japanese</span>
                </button>
              </div>
            </div>

            {/* Action Buttons Below Default Lyrics Format: Transcript (AI) & Transcript without AI */}
            <div className="flex flex-col sm:flex-row sm:items-stretch gap-2">
              <div className="group relative flex w-full sm:w-auto sm:shrink-0">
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
                  disabled={isLoading || autoFetchStatus === 'fetching' || !detectedLink}
                  onClick={() => {
                    if (!detectedLink) return;
                    runFetchTranscript(detectedLink, linkInput.trim(), lyricFormatRef.current, 'ai', true);
                  }}
                  title="Extract & sync transcript from YouTube or Spotify using AI (limited use per day)"
                  className="w-full sm:w-auto py-2 px-3 rounded-xl border border-rose-400/35 bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap shadow-sm hover:shadow-md hover:shadow-pink-500/25 transition active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {autoFetchStatus === 'fetching' && activeFetchMode === 'ai' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-pink-100 shrink-0" />
                      <span>Fetching (AI)...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5 text-pink-100 shrink-0" />
                      <span>Transcript (AI)</span>
                    </>
                  )}
                </button>
              </div>

              <div className="flex-1 min-w-0 flex items-center gap-1 rounded-xl border border-zinc-700 bg-zinc-900 p-1">
                <button
                  type="button"
                  disabled={isLoading || autoFetchStatus === 'fetching' || !detectedLink}
                  onClick={() => {
                    if (!detectedLink) return;
                    runFetchTranscript(detectedLink, linkInput.trim(), lyricFormatRef.current, 'no-ai', true);
                  }}
                  className="flex-1 min-w-0 py-1 px-2.5 rounded-lg hover:bg-zinc-800 text-zinc-100 text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {autoFetchStatus === 'fetching' && activeFetchMode === 'no-ai' ? (
                    <>
                      <Loader2 className={`w-3.5 h-3.5 animate-spin shrink-0 ${detectedLink?.kind === 'spotify' ? 'text-emerald-400' : 'text-red-400'}`} />
                      <span className="truncate">
                        {detectedLink?.kind === 'spotify'
                          ? 'Fetching Spotify...'
                          : detectedLink?.kind === 'youtube' && detectedLink.isYouTubeMusic
                            ? 'Fetching YT Music...'
                            : 'Fetching YouTube...'}
                      </span>
                    </>
                  ) : detectedLink?.kind === 'spotify' ? (
                    <>
                      <Music className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="truncate">Transcript Spotify (No AI)</span>
                    </>
                  ) : detectedLink?.kind === 'youtube' ? (
                    <>
                      <Youtube className="w-3.5 h-3.5 text-red-400 shrink-0" />
                      <span className="truncate">
                        {detectedLink.isYouTubeMusic
                          ? 'Transcript YT Music (No AI)'
                          : 'Transcript YouTube (No AI)'}
                      </span>
                    </>
                  ) : (
                    <>
                      <Link2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="truncate">Transcript Link (No AI)</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowExtractorStatusModal(true);
                    refreshExtractorStatus();
                  }}
                  title="Open Status"
                  className={`shrink-0 px-2 py-1 rounded-lg border text-[10px] font-mono font-bold flex items-center gap-1 whitespace-nowrap transition cursor-pointer ${
                    extractorCooldown?.active && extractorCooldown.cooldownUntil > cooldownNow
                      ? 'border-sky-500/45 bg-sky-950/60 hover:bg-sky-900/60 text-sky-200'
                      : typeof extractorCooldown?.freeLimit === 'number' &&
                          typeof extractorCooldown?.freeRemaining === 'number'
                        ? extractorCooldown.freeRemaining <= 2
                          ? 'border-amber-500/40 bg-amber-950/45 hover:bg-amber-900/50 text-amber-200'
                          : 'border-emerald-500/35 bg-emerald-950/40 hover:bg-emerald-900/50 text-emerald-300'
                        : 'border-zinc-700/90 bg-zinc-800/80 hover:bg-zinc-700 text-zinc-300'
                  }`}
                >
                  <Clock className="w-3 h-3 shrink-0" />
                  <span>
                    {extractorCooldown?.active && extractorCooldown.cooldownUntil > cooldownNow
                      ? formatExtractorCooldownRemaining((extractorCooldown.cooldownUntil - cooldownNow) / 1000)
                      : typeof extractorCooldown?.freeLimit === 'number' &&
                          typeof extractorCooldown?.freeRemaining === 'number'
                        ? `${extractorCooldown.freeRemaining}/${extractorCooldown.freeLimit} left`
                        : 'Status'}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Link Transcript Timestamps Preview / Manual Paste */}
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 overflow-hidden">
            <div className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-zinc-300">
              <button
                type="button"
                onClick={() => setShowTranscriptBox((prev) => !prev)}
                disabled={isLoading}
                className="flex items-center gap-2 text-left hover:text-white transition cursor-pointer flex-1 min-w-0"
              >
                <FileText className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                <span className="truncate">Transcript Timestamps</span>
                {autoFetchStatus === 'fetching' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-pink-500/15 border border-pink-500/30 text-[10px] font-mono text-pink-300 shrink-0">
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                    {activeFetchMode === 'ai' ? 'AI extracting...' : 'Fetching...'}
                  </span>
                )}
                {autoFetchStatus === 'ready' && !hasManualEdits && (
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-mono shrink-0 ${
                      autoFetchUnsynced
                        ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                        : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                    }`}
                  >
                    {autoFetchUnsynced ? (
                      <AlertCircle className="w-2.5 h-2.5" />
                    ) : (
                      <CheckCircle2 className="w-2.5 h-2.5" />
                    )}
                    {autoFetchUnsynced ? `Estimated (${autoFetchLineCount} lines)` : `Ready (${autoFetchLineCount} lines)`}
                  </span>
                )}
                {hasManualEdits && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-[10px] font-mono text-amber-300 shrink-0">
                    Custom / Imported
                  </span>
                )}
              </button>

              <div className="flex items-center gap-1.5 shrink-0">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={THIRD_PARTY_IMPORT_ACCEPT}
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const content = await file.text();
                      if (content && content.trim().length > 0) {
                        abortControllerRef.current?.abort();
                        abortControllerRef.current = null;
                        inFlightAutoRef.current = null;
                        const parsed = parseAnyTranscriptOrProjectFile(content, file.name);
                        let nextText = content;
                        if (parsed?.kind === 'third-party-transcript' && parsed.cues.length > 0) {
                          nextText = parsed.estimatedTimings
                            ? parsed.cues.map((c) => c.text).join('\n')
                            : formatCuesAsTimestampedText(parsed.cues);
                        }
                        setTranscriptText(nextText);
                        setHasManualEdits(true);
                        hasManualEditsRef.current = true;
                        setShowTranscriptBox(true);
                        setAutoFetchNotice(null);
                        setErrorMessage(null);
                      }
                    } finally {
                      e.target.value = '';
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isLoading}
                  title="Import 3rd-party transcript (.vtt, .srt, .lrc, .ass, .sbv, .ttml/.xml, .json/.json3, .csv/.tsv, .txt)"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-zinc-800/90 hover:bg-zinc-700 border border-zinc-700 text-[10px] font-mono text-zinc-200 transition cursor-pointer disabled:opacity-40"
                >
                  <Upload className="w-3 h-3 text-pink-400" />
                  <span>Import Transcript</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowTranscriptBox((prev) => !prev)}
                  disabled={isLoading}
                  className="p-1 text-zinc-400 hover:text-white rounded-md hover:bg-zinc-800 transition cursor-pointer"
                >
                  {showTranscriptBox ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {showTranscriptBox && (
              <div className="px-3.5 pb-3.5 space-y-2 border-t border-zinc-800/70 pt-2.5">
                <p className="text-[11px] text-zinc-400">
                  Choose <strong className="text-pink-300">Transcript (AI)</strong> or{' '}
                  <strong className="text-zinc-200">Transcript (No AI)</strong> above for YouTube or Spotify, paste timestamped lines (e.g.{' '}
                  <code className="text-pink-300">00:00:12.762 WOW WOW</code>), or import a <strong className="text-zinc-200">.VTT / .SRT / .LRC / .ASS / .JSON / .CSV / .TXT</strong> file.
                </p>

                {availableCaptions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="text-zinc-400 font-mono">YouTube CC detected:</span>
                    {availableCaptions.slice(0, 6).map((label) => (
                      <span
                        key={label}
                        className="px-1.5 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-zinc-200 font-mono"
                      >
                        {label}
                      </span>
                    ))}
                  </div>
                )}

                {extractorCooldown?.active && extractorCooldown.cooldownUntil > cooldownNow && (
                  <div className="p-2.5 rounded-lg bg-sky-950/35 border border-sky-500/35 text-[11px] text-sky-200 flex items-start gap-2">
                    <Clock className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-semibold text-sky-100 flex flex-wrap items-center gap-1.5">
                        <span>
                          {extractorCooldown.justExhausted
                            ? 'Caption Extractor Quota Exhausted'
                            : extractorCooldown.skipped
                              ? 'Caption Extractor On Cooldown — Auto-Bypassed'
                              : 'Caption Extractor Quota Limit Detected'}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-400/30 font-mono text-[10px] text-sky-200">
                          {formatExtractorCooldownRemaining((extractorCooldown.cooldownUntil - cooldownNow) / 1000)} left
                        </span>
                        {extractorCooldown.fallbackTarget === 'lrclib' && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/30 font-mono text-[10px] text-emerald-200">
                            LRCLIB Synced
                          </span>
                        )}
                      </div>
                      <p className="text-sky-200/90 leading-snug">{extractorCooldown.message}</p>
                    </div>
                  </div>
                )}

                {autoFetchNotice && (
                  <div className="p-2.5 rounded-lg bg-amber-950/30 border border-amber-500/30 text-[11px] text-amber-200 flex items-start gap-2">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    <span>{autoFetchNotice}</span>
                  </div>
                )}

                <div className="relative bg-zinc-900 border border-zinc-800 focus-within:border-pink-500/60 rounded-xl overflow-hidden">
                  {transcriptColorState?.hasColors && transcriptText.length > 0 && (
                    <div
                      ref={transcriptOverlayRef}
                      aria-hidden="true"
                      className="absolute inset-0 p-2.5 text-xs font-mono leading-relaxed whitespace-pre-wrap break-words pointer-events-none overflow-y-scroll select-none"
                    >
                      {renderTranscriptColoredOverlay(transcriptText, transcriptColorState)}
                    </div>
                  )}
                  <textarea
                    ref={transcriptTextareaRef}
                    value={transcriptText}
                    onPaste={() => {
                      transcriptPastedRef.current = true;
                    }}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTranscriptText(val);
                      const hasVal = val.trim().length > 0;
                      setHasManualEdits(hasVal);
                      hasManualEditsRef.current = hasVal;
                      if (!hasVal) {
                        setTranscriptColorState(null);
                      }
                      if (hasVal) {
                        abortControllerRef.current?.abort();
                        abortControllerRef.current = null;
                        inFlightAutoRef.current = null;
                        setErrorMessage(null);
                      }
                    }}
                    onScroll={(e) => {
                      if (transcriptOverlayRef.current) {
                        transcriptOverlayRef.current.scrollTop = e.currentTarget.scrollTop;
                        transcriptOverlayRef.current.scrollLeft = e.currentTarget.scrollLeft;
                      }
                    }}
                    spellCheck={false}
                    rows={5}
                    disabled={isLoading}
                    placeholder={
                      detectedLink
                        ? autoFetchStatus === 'fetching'
                          ? activeFetchMode === 'ai'
                            ? 'Analyzing track with AI (~15–45s)...'
                            : 'Fetching synced lyrics / captions without AI...'
                          : 'Click "Transcript (AI)" or "Transcript (No AI)" above, or paste/import timestamps here...'
                        : 'Paste a YouTube or Spotify link above, or paste/import timestamped transcript lines...'
                    }
                    className={`relative w-full bg-transparent p-2.5 text-xs font-mono leading-relaxed placeholder:text-zinc-600 focus:outline-none overflow-y-scroll block ${
                      transcriptColorState?.hasColors && transcriptText.length > 0
                        ? 'text-transparent caret-white selection:bg-pink-500/35'
                        : 'text-zinc-200'
                    }`}
                  />
                  {autoFetchStatus === 'fetching' && !transcriptText && (
                    <div className="absolute inset-0 flex items-center justify-center bg-zinc-900/80 rounded-xl pointer-events-none px-4 text-center">
                      <div className="flex items-center gap-2 text-xs text-pink-300 font-medium">
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span>
                          {activeFetchMode === 'ai'
                            ? `Analyzing ${detectedLink?.kind === 'spotify' ? 'Spotify track' : 'YouTube video'} with AI (~15–45s)...`
                            : `Fetching transcript from ${detectedLink?.kind === 'spotify' ? 'Spotify' : 'YouTube'} without AI...`}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Loading Status */}
          {isLoading && (
            <div className="p-3 bg-zinc-950 border border-pink-500/30 rounded-xl flex items-center gap-2.5 text-xs text-pink-200">
              <Loader2 className="w-4 h-4 animate-spin text-pink-400 shrink-0" />
              <span>Extracting &amp; aligning all lyric lines and timestamps (may take ~15–45s for AI analysis)...</span>
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-zinc-800">
            <button
              type="button"
              onClick={onClose}
              disabled={isLoading}
              className="px-4 py-2 text-xs font-semibold text-zinc-400 hover:text-white rounded-xl hover:bg-zinc-800 transition cursor-pointer disabled:opacity-40"
            >
              Cancel
            </button>
            <div className="relative inline-flex items-center">
              {guideToLoadBtn && !isLoading && detectedLink && transcriptText.trim().length > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 whitespace-nowrap inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-pink-500/25 border border-pink-400/60 text-[10px] font-bold text-pink-100 shadow-lg shadow-pink-950/50 animate-bounce pointer-events-none z-20"
                >
                  <MousePointerClick className="w-3.5 h-3.5 text-pink-300" />
                  <span>Load here</span>
                </span>
              )}
              <button
                ref={loadTranscriptBtnRef}
                type="submit"
                onMouseEnter={() => {
                  if (guideToLoadBtn) setGuideToLoadBtn(false);
                }}
                onClick={() => {
                  if (guideToLoadBtn) setGuideToLoadBtn(false);
                }}
                disabled={isLoading || !detectedLink}
                className={`px-5 py-2 text-xs font-bold text-white bg-gradient-to-r from-red-600 via-rose-600 to-pink-600 hover:from-red-500 hover:to-pink-500 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-lg shadow-red-950/30 flex items-center gap-2 transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-pink-300 ${
                  guideToLoadBtn && !isLoading && detectedLink && transcriptText.trim()
                    ? 'ring-2 ring-pink-300 ring-offset-2 ring-offset-zinc-900 shadow-pink-500/40'
                    : ''
                }`}
              >
                {isLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Loading Transcript...</span>
                  </>
                ) : (
                  <>
                    {detectedLink?.kind === 'spotify' ? (
                      <Music className="w-4 h-4 text-emerald-200" />
                    ) : (
                      <Link2 className="w-4 h-4" />
                    )}
                    <span>
                      {detectedLink?.kind === 'spotify'
                        ? 'Load Spotify Transcript'
                        : detectedLink?.kind === 'youtube'
                          ? 'Load YouTube Transcript'
                          : 'Load Transcript'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>

      <ExtractorStatusModal
        isOpen={showExtractorStatusModal}
        onClose={() => setShowExtractorStatusModal(false)}
        status={extractorCooldown}
        nowMs={cooldownNow}
        isRefreshing={isRefreshingExtractorStatus}
        onRefresh={refreshExtractorStatus}
      />
    </div>
  );
};
