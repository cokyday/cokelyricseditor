import React, { Suspense, useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  Upload,
  Music,
  Sparkles,
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  X,
  FileText,
  Clock,
  RefreshCw,
  Info,
  Youtube,
  Link2,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Check,
  Lock,
  Search,
  MousePointerClick,
  KeyRound,
} from 'lucide-react';
import { KaraokeLine, KaraokeProject, KaraokeWord } from '../types/karaoke';
import {
  getAudioDurationAndPeaks,
  prepareOptimizedAudioPayload,
  formatSeconds,
  recalculateAndCalibrateTimings,
  refineTimingsWithAudioEnvelope,
  alignDraftLinesToAudioWaveform,
  acousticAlignLyrics,
} from '../utils/audioHelpers';
import {
  ensureCompleteLyricReadings,
  offlineTranslateWord,
  segmentJapaneseText,
  classifyLineTokensEnglishVsRomaji,
  joinJapaneseTokensSmart,
  estimateVocalMoraCount,
  distributeMoraWordTimings,
} from '../utils/offlineJapaneseTranslator';
import { isSrtContent, srtToProject, srtCuesToKaraokeLines, ParsedSrtCue } from '../utils/srtParser';
import { isLrcContent, lrcToProject } from '../utils/lrcParser';
import {
  parseAnyTranscriptOrProjectFile,
  parsedCuesToKaraokeLines,
  formatCuesAsTimestampedText,
  ParsedTranscriptCue,
  THIRD_PARTY_IMPORT_ACCEPT,
} from '../utils/thirdPartyTranscriptParser';
import { getLocalFilePath } from '../utils/desktopFilePath';
import { WikiColorSegment } from '../utils/helloProLyricsWiki';
import {
  WikiLookupApiResult,
  applyWikiResultToKaraokeLines,
  buildOfficialWikiLinesWithImportedTimings,
  extractSongMetaHintsFromFileName,
  fetchHelloProWikiColors,
} from '../utils/wikiColorAutoSync';
import { YouTubeMiniPlayer } from './YouTubeMiniPlayer';
const AiConfigModal = React.lazy(() =>
  import('./AiConfigModal').then((m) => ({ default: m.AiConfigModal }))
);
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

interface TranscribeModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultLyricFormat?: 'romaji' | 'nihongo';
  onTranscriptionSuccess: (project: KaraokeProject, audioFile?: File, audioBuffer?: AudioBuffer) => void;
  isExternalSongLocked?: boolean;
  externalSongSummary?: {
    title?: string;
    artist?: string;
    fileName?: string;
    youtubeUrl?: string;
    spotifyUrl?: string;
    coverUrl?: string;
    duration?: number;
    lyricFormat?: 'romaji' | 'nihongo';
    lines?: KaraokeLine[];
  };
  onResetAll?: () => void;
  onOpenAiConfig?: () => void;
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

const JP_CHAR_REGEX = /[\u3040-\u30ff\u4e00-\u9faf]/;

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

function projectHasTargetScript(lines: KaraokeLine[], format: 'romaji' | 'nihongo'): boolean {
  if (!lines || lines.length === 0) return false;
  if (format === 'romaji') {
    return lines.every((l) => {
      const candidate = (l.romanization || l.text || '').trim();
      return candidate.length > 0 && !JP_CHAR_REGEX.test(candidate);
    });
  }
  return lines.every((l) => {
    const candidate = (l.japaneseText || '').trim();
    return candidate.length > 0;
  });
}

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

interface WikiColorBoxState {
  hasColorCoding: boolean;
  lineTexts: string[];
  coloredLines: WikiColorSegment[][];
  byNormLine: Map<string, WikiColorSegment[]>;
}

function normWikiBoxLine(text: string): string {
  return (text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function toReadableWikiBoxHex(rawHex: string | undefined): string {
  const hex = (rawHex || '#F4F4F5').trim();
  const m = hex.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (m) {
    const r = parseInt(m[1], 16);
    const g = parseInt(m[2], 16);
    const b = parseInt(m[3], 16);
    if (r * 0.299 + g * 0.587 + b * 0.114 < 48) {
      return '#F4F4F5';
    }
  }
  return hex || '#F4F4F5';
}

function buildWikiColorBoxState(
  formattedLyrics: string,
  coloredLinesRaw: unknown,
  hasColorCodingFlag: boolean
): WikiColorBoxState | null {
  if (!hasColorCodingFlag || !Array.isArray(coloredLinesRaw) || coloredLinesRaw.length === 0) {
    return null;
  }
  const lineTexts = formattedLyrics.split('\n');
  const coloredLines: WikiColorSegment[][] = coloredLinesRaw.map((segs: any) =>
    Array.isArray(segs)
      ? segs.map((s: any) => ({
          text: String(s?.text || ''),
          color: String(s?.color || '#FFFFFF'),
        }))
      : []
  );
  const byNormLine = new Map<string, WikiColorSegment[]>();
  lineTexts.forEach((lt, idx) => {
    const norm = normWikiBoxLine(lt);
    const segs = coloredLines[idx];
    if (norm && Array.isArray(segs) && segs.length > 0 && !byNormLine.has(norm)) {
      byNormLine.set(norm, segs);
    }
  });
  return {
    hasColorCoding: true,
    lineTexts,
    coloredLines,
    byNormLine,
  };
}

function resolveWikiLineSegments(
  lineText: string,
  lineIdx: number,
  colorState: WikiColorBoxState | null
): WikiColorSegment[] | null {
  if (!colorState?.hasColorCoding) return null;
  const norm = normWikiBoxLine(lineText);
  if (!norm) return null;
  const directText = colorState.lineTexts[lineIdx];
  if (typeof directText === 'string' && normWikiBoxLine(directText) === norm && colorState.coloredLines[lineIdx]?.length) {
    return colorState.coloredLines[lineIdx];
  }
  return colorState.byNormLine.get(norm) || null;
}

function renderColoredLineSegmentsExact(
  lineStr: string,
  segs: WikiColorSegment[],
  lineKey: string
): React.ReactNode {
  const joinedSegText = segs.map((s) => s.text).join('');
  if (joinedSegText === lineStr) {
    return segs.map((seg, sIdx) => (
      <span key={`${lineKey}-${sIdx}`} style={{ color: toReadableWikiBoxHex(seg.color) }}>
        {seg.text}
      </span>
    ));
  }
  const trimmed = lineStr.trim();
  if (joinedSegText === trimmed) {
    const leadLen = lineStr.indexOf(trimmed);
    const lead = lineStr.slice(0, Math.max(0, leadLen));
    const trail = lineStr.slice(Math.max(0, leadLen) + trimmed.length);
    return (
      <>
        {lead}
        {segs.map((seg, sIdx) => (
          <span key={`${lineKey}-${sIdx}`} style={{ color: toReadableWikiBoxHex(seg.color) }}>
            {seg.text}
          </span>
        ))}
        {trail}
      </>
    );
  }
  // Proportional character projection keeps 1:1 exact string length for textarea caret alignment
  const totalSegChars = Math.max(1, joinedSegText.length);
  const chars = Array.from(lineStr);
  let cursor = 0;
  let segAcc = 0;
  return segs.map((seg, sIdx) => {
    segAcc += seg.text.length;
    const nextCursor =
      sIdx === segs.length - 1
        ? chars.length
        : Math.max(cursor, Math.min(chars.length, Math.round((segAcc / totalSegChars) * chars.length)));
    const slice = chars.slice(cursor, nextCursor).join('');
    cursor = nextCursor;
    if (!slice) return null;
    return (
      <span key={`${lineKey}-${sIdx}`} style={{ color: toReadableWikiBoxHex(seg.color) }}>
        {slice}
      </span>
    );
  });
}

function parseClockTimestampSeconds(rawTs: string): number | null {
  const m = rawTs.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/);
  if (!m) return null;
  const hrs = m[1] ? parseInt(m[1], 10) : 0;
  const mins = parseInt(m[2], 10);
  const secs = parseInt(m[3], 10);
  const ms = m[4] ? parseInt(m[4].padEnd(3, '0').slice(0, 3), 10) : 0;
  if ([hrs, mins, secs, ms].some((n) => isNaN(n))) return null;
  return Number((hrs * 3600 + mins * 60 + secs + ms / 1000).toFixed(2));
}

function parseImportedTranscriptCues(raw: string): ParsedSrtCue[] {
  const tpParsed = parseAnyTranscriptOrProjectFile(raw);
  if (
    tpParsed &&
    tpParsed.kind === 'third-party-transcript' &&
    !tpParsed.estimatedTimings &&
    tpParsed.cues.length > 0
  ) {
    return tpParsed.cues.map((c) => ({
      index: c.index,
      startTime: c.startTime,
      endTime: c.endTime,
      text: c.text,
    }));
  }

  const normalized = (raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n').map((l) => l.trim());
  const rawCues: Array<{ startTime: number; endTime?: number; text: string }> = [];
  let active: { startTime: number; endTime?: number; text: string } | null = null;
  let inVttBlock = false;

  const cleanTxt = (s: string) =>
    s
      .replace(/<[^>]*>/g, '')
      .replace(/\{[^}]*\}/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const commit = () => {
    if (active && active.text.trim().length > 0) {
      rawCues.push({
        startTime: active.startTime,
        endTime: active.endTime,
        text: active.text.trim(),
      });
    }
    active = null;
  };

  for (const line of lines) {
    if (!line) {
      inVttBlock = false;
      if (active && active.text.trim().length > 0) commit();
      continue;
    }
    if (/^(?:WEBVTT(?:\s.*)?|STYLE|REGION|NOTE(?:\s.*)?)$/i.test(line)) {
      if (/^(?:STYLE|REGION|NOTE)$/i.test(line)) inVttBlock = true;
      continue;
    }
    if (inVttBlock) continue;
    if (/^(?:Kind|Language):/i.test(line)) continue;
    if (/^\d+$/.test(line)) {
      if (active && active.text.trim().length > 0) commit();
      continue;
    }

    const rangeMatch = line.match(
      /^((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)(?:\s+.*)?$/
    );
    if (rangeMatch) {
      commit();
      const s = parseClockTimestampSeconds(rangeMatch[1]);
      const e = parseClockTimestampSeconds(rangeMatch[2]);
      if (s !== null) {
        active = { startTime: s, endTime: e !== null && e > s ? e : undefined, text: '' };
      }
      continue;
    }

    const inlineRange = line.match(
      /^\[?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\]?\s*(?:-|to|–|—)\s*\[?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\]?\s+(.+)$/i
    );
    if (inlineRange) {
      const s = parseClockTimestampSeconds(inlineRange[1]);
      const e = parseClockTimestampSeconds(inlineRange[2]);
      const txt = cleanTxt(inlineRange[3].replace(/^[-•–—|]\s+/, ''));
      if (s !== null && txt) {
        commit();
        active = { startTime: s, endTime: e !== null && e > s ? e : undefined, text: txt };
        continue;
      }
    }

    const inlineTs = line.match(/^\[?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\]?\s+(.+)$/);
    if (inlineTs) {
      const s = parseClockTimestampSeconds(inlineTs[1]);
      const txt = cleanTxt(inlineTs[2].replace(/^[-•–—|]\s+/, ''));
      if (s !== null && txt) {
        commit();
        active = { startTime: s, text: txt };
        continue;
      }
    }

    const soloTs = line.match(/^\[?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\]?$/);
    if (soloTs) {
      const s = parseClockTimestampSeconds(soloTs[1]);
      if (s !== null) {
        commit();
        active = { startTime: s, text: '' };
      }
      continue;
    }

    if (active) {
      const txt = cleanTxt(line);
      if (txt) {
        active.text = active.text ? `${active.text} ${txt}`.trim() : txt;
      }
    }
  }
  commit();

  rawCues.sort((a, b) => a.startTime - b.startTime);
  return rawCues.map((c, idx) => {
    const next = rawCues[idx + 1];
    let endTime = typeof c.endTime === 'number' && c.endTime > c.startTime ? c.endTime : c.startTime + 3.5;
    if (typeof c.endTime !== 'number' && next && next.startTime > c.startTime) {
      endTime = Math.min(next.startTime - 0.03, c.startTime + 6.0);
    }
    return {
      index: idx + 1,
      startTime: c.startTime,
      endTime: Number(Math.max(c.startTime + 0.25, endTime).toFixed(2)),
      text: c.text,
    };
  });
}

function renderWikiColoredOverlayContent(
  textValue: string,
  colorState: WikiColorBoxState | null
): React.ReactNode {
  const rawLines = textValue.split('\n');
  return rawLines.map((lineStr, idx) => {
    const segs = resolveWikiLineSegments(lineStr, idx, colorState);
    const suffix = idx < rawLines.length - 1 ? '\n' : textValue.endsWith('\n') ? ' ' : '';
    if (!segs || segs.length === 0) {
      return (
        <React.Fragment key={idx}>
          <span className="text-zinc-100">{lineStr}</span>
          {suffix}
        </React.Fragment>
      );
    }
    return (
      <React.Fragment key={idx}>
        {renderColoredLineSegmentsExact(lineStr, segs, String(idx))}
        {suffix}
      </React.Fragment>
    );
  });
}

function pickWordColorFromSegments(
  wordIdx: number,
  totalWords: number,
  wordText: string,
  segs: WikiColorSegment[]
): string {
  const nonEmpty = segs.filter((s) => s.text.trim().length > 0);
  if (nonEmpty.length === 0) return '#F4F4F5';
  const unique = new Set(nonEmpty.map((s) => toReadableWikiBoxHex(s.color)));
  if (unique.size === 1) return [...unique][0];
  const fullJoined = segs.map((s) => s.text).join('').toLowerCase();
  const cleanWord = wordText.trim().toLowerCase();
  if (cleanWord) {
    let pos = 0;
    const approxStart = Math.floor((wordIdx / Math.max(1, totalWords)) * fullJoined.length);
    const hitIdx = fullJoined.indexOf(cleanWord, Math.max(0, approxStart - 8));
    if (hitIdx !== -1) {
      const targetPos = hitIdx + cleanWord.length * 0.5;
      for (const seg of segs) {
        const nextPos = pos + seg.text.length;
        if (targetPos >= pos && targetPos <= nextPos) {
          return toReadableWikiBoxHex(seg.color);
        }
        pos = nextPos;
      }
    }
  }
  const frac = (wordIdx + 0.5) / Math.max(1, totalWords);
  const targetChar = frac * Math.max(1, segs.reduce((a, s) => a + s.text.length, 0));
  let acc = 0;
  for (const seg of segs) {
    acc += seg.text.length;
    if (targetChar <= acc) return toReadableWikiBoxHex(seg.color);
  }
  return toReadableWikiBoxHex(nonEmpty[nonEmpty.length - 1].color);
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

function buildTranscriptColorState(
  lines: KaraokeLine[],
  format: 'romaji' | 'nihongo',
  fallbackWikiColorState?: WikiColorBoxState | null
): TranscriptColorState | null {
  if (!Array.isArray(lines) || lines.length === 0) return null;
  const hasRealWordColors = lines.some(
    (l) =>
      Array.isArray(l.words) &&
      l.words.some((w) => typeof w.color === 'string' && w.color.trim() !== '' && w.color !== 'default')
  );
  const hasFallbackWikiColors = Boolean(fallbackWikiColorState?.hasColorCoding);
  if (!hasRealWordColors && !hasFallbackWikiColors) return null;

  const isRomaji = format === 'romaji';
  const formattedLines: string[] = [];
  const lineSegments: TranscriptColorSegment[][] = [];
  const byNormBody = new Map<string, TranscriptColorSegment[]>();
  let anyColored = false;

  lines.forEach((l, lineIdx) => {
    const txt = (
      isRomaji
        ? l.romanization || l.text || l.japaneseText
        : l.japaneseText || l.text || l.romanization
    )?.trim();
    if (!txt) return;

    const words = Array.isArray(l.words) ? l.words : [];
    const lineHasWordColors = words.some(
      (w) => typeof w.color === 'string' && w.color.trim() !== '' && w.color !== 'default'
    );
    const wordSegs: TranscriptColorSegment[] = [];

    if (lineHasWordColors && words.length > 0) {
      anyColored = true;
      let cursor = 0;
      const lowerLine = txt.toLowerCase();
      for (const w of words) {
        const wTxt = (isRomaji ? w.romanization || w.text : w.japaneseText || w.text || '').trim();
        const wColor = toReadableWikiBoxHex(w.color === 'default' ? undefined : w.color);
        if (!wTxt) continue;
        const foundAt = lowerLine.indexOf(wTxt.toLowerCase(), cursor);
        if (foundAt !== -1 && foundAt <= cursor + 12) {
          if (foundAt > cursor) {
            wordSegs.push({
              text: txt.slice(cursor, foundAt),
              color: wordSegs[wordSegs.length - 1]?.color || '#E4E4E7',
            });
          }
          wordSegs.push({ text: txt.slice(foundAt, foundAt + wTxt.length), color: wColor });
          cursor = foundAt + wTxt.length;
        }
      }
      if (cursor < txt.length) {
        const tailColor = words[words.length - 1]?.color;
        if (cursor === 0) {
          const chars = Array.from(txt);
          const totalWordChars = Math.max(
            1,
            words.reduce(
              (acc, w) =>
                acc + ((isRomaji ? w.romanization || w.text : w.japaneseText || w.text || '').trim().length || 1),
              0
            )
          );
          let cPos = 0;
          let wAcc = 0;
          words.forEach((w, wIdx) => {
            const wLen =
              (isRomaji ? w.romanization || w.text : w.japaneseText || w.text || '').trim().length || 1;
            wAcc += wLen;
            const nextPos =
              wIdx === words.length - 1
                ? chars.length
                : Math.max(cPos, Math.min(chars.length, Math.round((wAcc / totalWordChars) * chars.length)));
            const slice = chars.slice(cPos, nextPos).join('');
            cPos = nextPos;
            if (slice) {
              wordSegs.push({
                text: slice,
                color: toReadableWikiBoxHex(w.color === 'default' ? undefined : w.color),
              });
            }
          });
        } else {
          wordSegs.push({
            text: txt.slice(cursor),
            color: toReadableWikiBoxHex(tailColor === 'default' ? undefined : tailColor),
          });
        }
      }
    } else if (hasFallbackWikiColors) {
      const wikiSegs = resolveWikiLineSegments(txt, lineIdx, fallbackWikiColorState || null);
      if (wikiSegs && wikiSegs.length > 0) {
        anyColored = true;
        for (const ws of wikiSegs) {
          wordSegs.push({ text: ws.text, color: toReadableWikiBoxHex(ws.color) });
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
  });

  return anyColored && formattedLines.length > 0
    ? { hasColors: true, formattedLines, lineSegments, byNormBody }
    : null;
}

function renderTranscriptColoredOverlay(textValue: string, colorState: TranscriptColorState): React.ReactNode {
  const lines = textValue.split('\n');
  return lines.map((lineStr, idx) => {
    const suffix = idx < lines.length - 1 ? '\n' : textValue.endsWith('\n') ? ' ' : '';
    const tsMatch = lineStr.match(
      /^(\[?\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?\]?(?:\s*[-–—]\s*\[?\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?\]?)?\s+)(.*)$/
    );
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
        const nextCursor =
          sIdx === matchedSegs!.length - 1
            ? chars.length
            : Math.max(cursor, Math.min(chars.length, Math.round((acc / totalSegChars) * chars.length)));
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

export const TranscribeModal: React.FC<TranscribeModalProps> = ({
  isOpen,
  onClose,
  defaultLyricFormat = 'romaji',
  onTranscriptionSuccess,
  isExternalSongLocked = false,
  externalSongSummary,
  onResetAll,
  onOpenAiConfig,
}) => {
  // Audio file upload states
  const [file, setFile] = useState<File | null>(null);
  const [detectedDuration, setDetectedDuration] = useState<number | null>(null);
  const [cachedAudioData, setCachedAudioData] = useState<{ duration: number; audioBuffer: AudioBuffer } | null>(null);
  const [lyricsGuide, setLyricsGuide] = useState('');

  // Shared metadata & UI states
  const [songTitle, setSongTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [lyricFormat, setLyricFormat] = useState<'romaji' | 'nihongo'>(defaultLyricFormat);
  const [theme] = useState('black');
  const [wipeColor] = useState('pink');
  const [isDragOverDropBar, setIsDragOverDropBar] = useState(false);
  const [showFormatInfo, setShowFormatInfo] = useState(false);
  const [showDisclaimer, setShowDisclaimer] = useState(false);
  const [showReferenceModal, setShowReferenceModal] = useState(false);
  const [showManualModal, setShowManualModal] = useState(false);
  const [showAiConfigModal, setShowAiConfigModal] = useState(false);
  const [manualLyricsDraft, setManualLyricsDraft] = useState('');
  const [manualLyricsError, setManualLyricsError] = useState<string | null>(null);
  const [isConfirmingReset, setIsConfirmingReset] = useState(false);
  const [confirmCloseTarget, setConfirmCloseTarget] = useState<'header' | 'footer' | null>(null);

  // Audio AI transcription progress states
  const [isLoading, setIsLoading] = useState(false);
  const [currentStep, setCurrentStep] = useState<number>(0);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [estimatedTotalSeconds, setEstimatedTotalSeconds] = useState<number>(20);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [retryNotice, setRetryNotice] = useState<string | null>(null);

  // Link (YouTube / Spotify) states (same capabilities as Load from Link)
  const [linkInput, setLinkInput] = useState('');
  const [resolvedShortSpotify, setResolvedShortSpotify] = useState<SpotifyPreviewInfo | null>(null);
  const [spotifyPreview, setSpotifyPreview] = useState<SpotifyPreviewInfo | null>(null);
  const [spotifyPreviewLoading, setSpotifyPreviewLoading] = useState(false);
  const [ytOembedTitle, setYtOembedTitle] = useState<string>('');
  const [ytOembedAuthor, setYtOembedAuthor] = useState<string>('');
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
  const [previewDuration, setPreviewDuration] = useState<number>(0);
  const [isFetchingWikiLyrics, setIsFetchingWikiLyrics] = useState(false);
  const [wikiLookupNotice, setWikiLookupNotice] = useState<{ type: 'success' | 'info'; message: string } | null>(null);
  const [wikiLinkModalTarget, setWikiLinkModalTarget] = useState<'reference' | 'manual' | 'transcript' | null>(null);
  const [wikiLinkInput, setWikiLinkInput] = useState('');
  const [wikiLinkError, setWikiLinkError] = useState<string | null>(null);
  const [refWikiColorState, setRefWikiColorState] = useState<WikiColorBoxState | null>(null);
  const [manualWikiColorState, setManualWikiColorState] = useState<WikiColorBoxState | null>(null);
  const manualWikiEnglishRef = useRef<{ lineTexts: string[]; byNorm: Map<string, string> } | null>(null);
  const [transcriptColorState, setTranscriptColorState] = useState<TranscriptColorState | null>(null);
  const [wikiMatchForBanner, setWikiMatchForBanner] = useState<WikiLookupApiResult | null>(null);
  const [guideToLoadBtn, setGuideToLoadBtn] = useState(false);

  const audioFileInputRef = useRef<HTMLInputElement>(null);
  const transcriptFileInputRef = useRef<HTMLInputElement>(null);
  const importedRichCuesRef = useRef<{ textSnapshot: string; cues: ParsedTranscriptCue[] } | null>(null);
  const importedNativeProjectRef = useRef<{ textSnapshot: string; project: KaraokeProject } | null>(null);
  const importedWikiMatchRef = useRef<{ textSnapshot: string; result: WikiLookupApiResult } | null>(null);
  const inFlightWikiColorRef = useRef<Promise<WikiLookupApiResult | null> | null>(null);
  const transcriptTextareaRef = useRef<HTMLTextAreaElement>(null);
  const transcriptOverlayRef = useRef<HTMLDivElement>(null);
  const loadTranscriptBtnRef = useRef<HTMLButtonElement>(null);
  const refOverlayRef = useRef<HTMLDivElement>(null);
  const manualOverlayRef = useRef<HTMLDivElement>(null);
  const resetPopupRef = useRef<HTMLDivElement>(null);
  const headerClosePopupRef = useRef<HTMLDivElement>(null);
  const footerCancelPopupRef = useRef<HTMLDivElement>(null);
  const wasOpenRef = useRef(false);
  const prevTranscriptFilledRef = useRef(false);
  const transcriptPastedRef = useRef(false);
  const lyricFormatRef = useRef(lyricFormat);
  const lyricsGuideRef = useRef(lyricsGuide);
  const refWikiColorStateRef = useRef(refWikiColorState);
  refWikiColorStateRef.current = refWikiColorState;
  const songTitleRef = useRef(songTitle);
  songTitleRef.current = songTitle;
  const artistRef = useRef(artist);
  artistRef.current = artist;
  const wikiSourceUrlRef = useRef<string>('');
  const hasManualEditsRef = useRef(hasManualEdits);
  const activeLinkKeyRef = useRef<string | null>(null);
  const prevLinkKeyRef = useRef<string | null>(null);
  const hydratingLinkTargetRef = useRef<{ targetKey: string | null } | null>(null);
  const mediaDurationRef = useRef<number>(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const lastFetchModeRef = useRef<'ai' | 'no-ai' | 'auto' | null>(null);
  const cachedAutoRef = useRef<{
    linkKey: string;
    mode: 'ai' | 'no-ai' | 'auto';
    format: 'romaji' | 'nihongo';
    usedLyricsGuide: string;
    usedWikiUrl?: string;
    project: KaraokeProject;
    source?: string;
    usedDuration: number;
  } | null>(null);
  const inFlightAutoRef = useRef<{
    linkKey: string;
    mode: 'ai' | 'no-ai' | 'auto';
    format: 'romaji' | 'nihongo';
    usedLyricsGuide: string;
    usedWikiUrl?: string;
    promise: Promise<{ project: KaraokeProject; source?: string } | null>;
  } | null>(null);

  lyricFormatRef.current = lyricFormat;
  lyricsGuideRef.current = lyricsGuide;
  hasManualEditsRef.current = hasManualEdits;

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      const targetFmt = externalSongSummary?.lyricFormat || defaultLyricFormat;
      setLyricFormat(targetFmt);
      setErrorMessage(null);
      setShowFormatInfo(false);
      setShowReferenceModal(false);
      setShowManualModal(false);
      setWikiLinkModalTarget(null);
      setWikiLinkInput('');
      setWikiLinkError(null);
      setManualLyricsError(null);
      setIsConfirmingReset(false);
      setConfirmCloseTarget(null);
      setGuideToLoadBtn(false);

      const hasExtSummaryData = Boolean(
        isExternalSongLocked ||
          externalSongSummary?.lines?.length ||
          externalSongSummary?.youtubeUrl ||
          externalSongSummary?.spotifyUrl ||
          externalSongSummary?.fileName ||
          externalSongSummary?.title
      );

      if (hasExtSummaryData && externalSongSummary) {
        if (externalSongSummary.title !== undefined) {
          setSongTitle(externalSongSummary.title || '');
        }
        if (externalSongSummary.artist !== undefined) {
          setArtist(externalSongSummary.artist || '');
        }
        if (typeof externalSongSummary.duration === 'number' && externalSongSummary.duration > 0) {
          setDetectedDuration(externalSongSummary.duration);
          mediaDurationRef.current = Math.round(externalSongSummary.duration);
          setPreviewDuration(Math.round(externalSongSummary.duration));
        }

        const extLink = (externalSongSummary.spotifyUrl || externalSongSummary.youtubeUrl || '').trim();
        const extDetected = extLink ? detectLinkClient(extLink) : null;
        const extKey = extDetected?.key || null;
        if (activeLinkKeyRef.current !== extKey) {
          hydratingLinkTargetRef.current = { targetKey: extKey };
        } else {
          hydratingLinkTargetRef.current = null;
        }
        prevLinkKeyRef.current = extKey;
        setResolvedShortSpotify(null);
        setLinkInput(extLink);
        if (extDetected?.kind === 'youtube') {
          setYtOembedTitle(externalSongSummary.title || '');
          setYtOembedAuthor(externalSongSummary.artist || '');
        } else {
          setYtOembedTitle('');
          setYtOembedAuthor('');
        }

        const extLines = Array.isArray(externalSongSummary.lines) ? externalSongSummary.lines : [];
        if (extLines.length > 0) {
          const formattedText = formatLinesToTranscriptText(extLines, targetFmt);
          setTranscriptText(formattedText);
          setTranscriptColorState(buildTranscriptColorState(extLines, targetFmt));
          setAutoFetchLineCount(extLines.length);
          setAutoFetchUnsynced(false);
          setAutoFetchStatus('ready');
          setHasManualEdits(false);
          hasManualEditsRef.current = false;
          setShowTranscriptBox(true);
          setAutoFetchNotice(null);
          prevTranscriptFilledRef.current = formattedText.trim().length > 0;
        }
      }
    }
    if (!isOpen && wasOpenRef.current) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      inFlightAutoRef.current = null;
      hydratingLinkTargetRef.current = null;
      setActiveFetchMode(null);
      setIsConfirmingReset(false);
      setConfirmCloseTarget(null);
      setWikiLinkModalTarget(null);
      setWikiLinkError(null);
      setAutoFetchStatus((prev) => (prev === 'fetching' ? 'idle' : prev));
      prevTranscriptFilledRef.current = false;
      transcriptPastedRef.current = false;
      setGuideToLoadBtn(false);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, defaultLyricFormat, isExternalSongLocked, externalSongSummary]);

  // Guide cursor & focus to Load Transcript button whenever Transcript Timestamps is filled
  useEffect(() => {
    if (!isOpen) return;
    if (isExternalSongLocked) {
      setGuideToLoadBtn(false);
      transcriptPastedRef.current = false;
      return;
    }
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
  }, [isOpen, transcriptText, autoFetchStatus, isExternalSongLocked]);

  // Close reset / close confirmation popups on outside click or Escape key
  useEffect(() => {
    if (!isConfirmingReset && !confirmCloseTarget) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const targetNode = e.target as Node;
      if (isConfirmingReset && resetPopupRef.current && !resetPopupRef.current.contains(targetNode)) {
        setIsConfirmingReset(false);
      }
      if (confirmCloseTarget) {
        const insideHeader = headerClosePopupRef.current?.contains(targetNode);
        const insideFooter = footerCancelPopupRef.current?.contains(targetNode);
        if (!insideHeader && !insideFooter) {
          setConfirmCloseTarget(null);
        }
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsConfirmingReset(false);
        setConfirmCloseTarget(null);
      }
    };
    window.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isConfirmingReset, confirmCloseTarget]);

  const hasTranscriptContent = Boolean(transcriptText.trim() || manualLyricsDraft.trim());

  useEffect(() => {
    if (!hasTranscriptContent && confirmCloseTarget) {
      setConfirmCloseTarget(null);
    }
  }, [hasTranscriptContent, confirmCloseTarget]);

  const handleRequestCloseModal = (source: 'header' | 'footer') => {
    if (isLoading) return;
    if (hasTranscriptContent) {
      setConfirmCloseTarget((prev) => (prev === source ? null : source));
      return;
    }
    setConfirmCloseTarget(null);
    onClose();
  };

  const directDetected = useMemo(() => detectLinkClient(linkInput), [linkInput]);

  // Resolve Spotify shortlinks / preview & YouTube oEmbed metadata
  useEffect(() => {
    if (!isOpen) return;
    const trimmed = linkInput.trim();
    if (!trimmed) {
      setResolvedShortSpotify(null);
      setSpotifyPreview(null);
      setSpotifyPreviewLoading(false);
      setYtOembedTitle('');
      setYtOembedAuthor('');
      return;
    }

    if (directDetected?.kind === 'youtube') {
      setResolvedShortSpotify(null);
      setSpotifyPreview(null);
      setSpotifyPreviewLoading(false);
      let cancelled = false;
      const metaPromise = directDetected.isYouTubeMusic
        ? fetch(`/api/resolve-song-link?url=${encodeURIComponent(directDetected.url)}`)
            .then((res) => (res.ok ? res.json() : null))
            .catch(() => null)
        : fetch(
            `https://www.youtube.com/oembed?url=${encodeURIComponent(
              `https://www.youtube.com/watch?v=${directDetected.id}`
            )}&format=json`
          )
            .then((res) => (res.ok ? res.json() : null))
            .catch(() => null);

      metaPromise
        .then((meta) => {
          if (cancelled || !meta) return;
          const t = typeof meta.title === 'string' ? meta.title.trim() : '';
          const a =
            typeof meta.artist === 'string'
              ? meta.artist.trim()
              : typeof meta.author_name === 'string'
                ? meta.author_name.trim()
                : '';
          const dur = Number(meta.duration) || 0;
          setYtOembedTitle(t);
          setYtOembedAuthor(a);
          if (dur > 0 && mediaDurationRef.current === 0) {
            mediaDurationRef.current = Math.round(dur);
            setPreviewDuration(Math.round(dur));
          }
          setSongTitle((prev) => (prev.trim() ? prev : t));
          setArtist((prev) => (prev.trim() ? prev : a));
        })
        .catch(() => {
          if (!cancelled) {
            setYtOembedTitle('');
            setYtOembedAuthor('');
          }
        });
      return () => {
        cancelled = true;
      };
    }

    if (directDetected?.kind === 'spotify' || isSpotifyShortLink(trimmed)) {
      let cancelled = false;
      setSpotifyPreviewLoading(true);
      setYtOembedTitle('');
      setYtOembedAuthor('');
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
          if (info.title) setSongTitle((prev) => (prev.trim() ? prev : info.title));
          if (info.artist) setArtist((prev) => (prev.trim() ? prev : info.artist));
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
    setYtOembedTitle('');
    setYtOembedAuthor('');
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
      const currentGuide = fetchMode === 'no-ai' ? '' : lyricsGuideRef.current.trim();
      const currentWikiUrl = wikiSourceUrlRef.current.trim();
      const cached =
        cachedAutoRef.current?.linkKey === targetLink.key &&
        cachedAutoRef.current.mode === fetchMode &&
        (cachedAutoRef.current.usedLyricsGuide || '') === currentGuide &&
        (cachedAutoRef.current.usedWikiUrl || '') === currentWikiUrl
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
        lastFetchModeRef.current = fetchMode;
        setTranscriptText(formatted);
        setTranscriptColorState(
          buildTranscriptColorState(finalizedCached.song?.lines || [], targetFormat, refWikiColorStateRef.current)
        );
        setAutoFetchLineCount(finalizedCached.song?.lines?.length || 0);
        setAutoFetchStatus('ready');
        setAutoFetchNotice('Restored saved transcript session (cached for 30 min — no extra quota used).');
        setShowTranscriptBox(true);
        return { project: finalizedCached, source: cached.source };
      }

      const persisted = getCachedExtractedSession(targetLink.key, fetchMode, currentGuide);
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
          usedLyricsGuide: currentGuide,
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
        lastFetchModeRef.current = fetchMode;
        setTranscriptText(formatted);
        setTranscriptColorState(
          buildTranscriptColorState(finalizedPersisted.song?.lines || [], targetFormat, refWikiColorStateRef.current)
        );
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
        inFlightAutoRef.current.mode === fetchMode &&
        (inFlightAutoRef.current.usedLyricsGuide || '') === currentGuide &&
        (inFlightAutoRef.current.usedWikiUrl || '') === currentWikiUrl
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
      lastFetchModeRef.current = fetchMode;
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
              lyricsGuide: currentGuide,
              wikiUrl: currentWikiUrl,
              songTitle: songTitleRef.current.trim(),
              artist: artistRef.current.trim(),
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
            usedLyricsGuide: currentGuide,
            usedWikiUrl: currentWikiUrl,
            project: fetchedProject,
            source: data.source,
            usedDuration: knownPlayerDur || usedDuration,
          };

          if (!data?.fallbackUsed && (fetchedProject.song?.lines?.length || 0) > 0) {
            setCachedExtractedSession({
              linkKey: targetLink.key,
              mode: fetchMode,
              format: activeFmt,
              usedLyricsGuide: currentGuide,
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
            setTranscriptColorState(
              buildTranscriptColorState(fetchedProject.song?.lines || [], activeFmt, refWikiColorStateRef.current)
            );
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
        usedLyricsGuide: currentGuide,
        usedWikiUrl: currentWikiUrl,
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
    if (hydratingLinkTargetRef.current) {
      if (hydratingLinkTargetRef.current.targetKey === nextKey) {
        hydratingLinkTargetRef.current = null;
        prevLinkKeyRef.current = nextKey;
      }
      return;
    }
    if (prevLinkKeyRef.current !== nextKey) {
      if (prevLinkKeyRef.current && nextKey) {
        wikiSourceUrlRef.current = '';
      }
      prevLinkKeyRef.current = nextKey;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      inFlightAutoRef.current = null;
      cachedAutoRef.current = null;
      mediaDurationRef.current = 0;
      lastFetchModeRef.current = null;
      setPreviewDuration(0);
      setActiveFetchMode(null);
      setAutoFetchUnsynced(false);
      setAutoFetchStatus('idle');
      setAutoFetchLineCount(0);
      setAutoFetchNotice(null);
      setAvailableCaptions([]);
      if (!hasManualEditsRef.current) {
        const currentGuide = lyricsGuideRef.current.trim();
        const activeFmt = lyricFormatRef.current;
        const restored = nextKey
          ? getCachedExtractedSession(nextKey, 'ai', currentGuide) ||
            getCachedExtractedSession(nextKey, 'no-ai') ||
            getCachedExtractedSession(nextKey, 'auto', currentGuide)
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
            usedLyricsGuide: restored.usedLyricsGuide || '',
            project: finalizedRestored,
            source: restored.source,
            usedDuration: restored.usedDuration || 0,
          };
          lastFetchModeRef.current = restored.mode;
          if (restored.usedDuration > 0) {
            mediaDurationRef.current = restored.usedDuration;
            setPreviewDuration(restored.usedDuration);
          }
          setTranscriptText(formatted);
          setTranscriptColorState(
            buildTranscriptColorState(finalizedRestored.song?.lines || [], activeFmt, refWikiColorStateRef.current)
          );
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

  if (!isOpen) return null;

  const steps = [
    'Reading audio file & analyzing duration...',
    'Processing Transcribe',
    'Synchronizing word-level timestamps...',
    'Aligning lyrics with audio timestamps...',
    'Finishing, It takes time awhile, Please wait.',
  ];

  const remainingSeconds = Math.max(0, estimatedTotalSeconds - elapsedSeconds);
  const progressPercent = Math.min(
    96,
    Math.max(6, Math.round((elapsedSeconds / Math.max(1, estimatedTotalSeconds)) * 100))
  );

  const formatSecondsPretty = (totalSec: number) => {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    if (mins > 0) {
      return `${mins}m ${secs.toString().padStart(2, '0')}s`;
    }
    return `${secs}s`;
  };

  const MAX_FILE_SIZE_MB = 25;
  const MAX_FILE_SIZE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;
  const isSpotifyLink = detectedLink?.kind === 'spotify' || isSpotifyShortLink(linkInput);
  const isLinkMode = Boolean(detectedLink || isSpotifyLink);
  const isModalCompletelyLocked = Boolean(isExternalSongLocked);
  const isSourceInputLocked = Boolean(
    isModalCompletelyLocked || file
  );

  const clearAudioFile = () => {
    setFile(null);
    setDetectedDuration(null);
    setCachedAudioData(null);
    wikiSourceUrlRef.current = '';
    if (audioFileInputRef.current) audioFileInputRef.current.value = '';
  };

  const clearLinkInput = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    inFlightAutoRef.current = null;
    mediaDurationRef.current = 0;
    wikiSourceUrlRef.current = '';
    setLinkInput('');
    setSongTitle('');
    setArtist('');
    setResolvedShortSpotify(null);
    setSpotifyPreview(null);
    setSpotifyPreviewLoading(false);
    setPreviewDuration(0);
    setYtOembedTitle('');
    setYtOembedAuthor('');
    setAutoFetchStatus('idle');
    setAutoFetchUnsynced(false);
    setAutoFetchLineCount(0);
    setAutoFetchNotice(null);
    setAvailableCaptions([]);
    setTranscriptText('');
    setTranscriptColorState(null);
    lastFetchModeRef.current = null;
    setHasManualEdits(false);
    hasManualEditsRef.current = false;
    importedRichCuesRef.current = null;
    importedNativeProjectRef.current = null;
    importedWikiMatchRef.current = null;
    inFlightWikiColorRef.current = null;
    setWikiMatchForBanner(null);
  };

  const handleConfirmFullReset = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    inFlightAutoRef.current = null;
    cachedAutoRef.current = null;
    lastFetchModeRef.current = null;
    hydratingLinkTargetRef.current = null;
    mediaDurationRef.current = 0;

    setFile(null);
    setDetectedDuration(null);
    setCachedAudioData(null);
    setLyricsGuide('');
    setSongTitle('');
    setArtist('');
    setLinkInput('');
    setResolvedShortSpotify(null);
    setSpotifyPreview(null);
    setSpotifyPreviewLoading(false);
    setYtOembedTitle('');
    setYtOembedAuthor('');
    setTranscriptText('');
    setTranscriptColorState(null);
    setWikiMatchForBanner(null);
    setHasManualEdits(false);
    hasManualEditsRef.current = false;
    setAutoFetchStatus('idle');
    setAutoFetchUnsynced(false);
    setActiveFetchMode(null);
    setAutoFetchLineCount(0);
    setAutoFetchNotice(null);
    setAvailableCaptions([]);
    setPreviewDuration(0);
    setManualLyricsDraft('');
    setManualLyricsError(null);
    setShowReferenceModal(false);
    setShowManualModal(false);
    setWikiLinkModalTarget(null);
    setWikiLinkInput('');
    setWikiLinkError(null);
    setShowFormatInfo(false);
    setErrorMessage(null);
    setRetryNotice(null);
    setIsConfirmingReset(false);
    setWikiLookupNotice(null);
    setRefWikiColorState(null);
    setManualWikiColorState(null);
    manualWikiEnglishRef.current = null;
    wikiSourceUrlRef.current = '';
    importedRichCuesRef.current = null;
    importedNativeProjectRef.current = null;
    importedWikiMatchRef.current = null;
    inFlightWikiColorRef.current = null;
    setIsFetchingWikiLyrics(false);

    if (audioFileInputRef.current) audioFileInputRef.current.value = '';
    if (transcriptFileInputRef.current) transcriptFileInputRef.current.value = '';

    if (onResetAll) {
      onResetAll();
    }
  };

  const validateAndProcessAudioFile = (selected: File) => {
    if (isSourceInputLocked || isLoading) return false;
    if (selected.size > MAX_FILE_SIZE_BYTES) {
      const sizeMB = (selected.size / (1024 * 1024)).toFixed(1);
      setErrorMessage(
        `File size (${sizeMB} MB) exceeds the maximum limit of ${MAX_FILE_SIZE_MB} MB. Please use an audio file under ${MAX_FILE_SIZE_MB} MB for fast and optimal transcription performance.`
      );
      clearAudioFile();
      return false;
    }

    // Switching to audio file clears link input
    const hadLink = Boolean(linkInput.trim());
    if (hadLink) {
      clearLinkInput();
    }

    setErrorMessage(null);
    setFile(selected);
    setDetectedDuration(null);
    setCachedAudioData(null);

    getAudioDurationAndPeaks(selected)
      .then((res) => {
        setDetectedDuration(res.duration);
        setCachedAudioData({ duration: res.duration, audioBuffer: res.audioBuffer });
      })
      .catch((err) => {
        console.warn('Audio duration pre-detection note:', err);
      });

    const cleanName = selected.name.replace(/\.[^/.]+$/, '');
    if (!songTitle || hadLink) {
      if (cleanName.includes(' - ')) {
        const parts = cleanName.split(' - ');
        setSongTitle(parts[0].trim());
        setArtist(parts[1]?.trim() || '');
      } else {
        setSongTitle(cleanName);
        if (hadLink) setArtist('');
      }
    }
    return true;
  };

  const handleFetchFromHelloProWiki = async (
    targetBox: 'reference' | 'manual' | 'transcript',
    directWikiUrl?: string
  ): Promise<boolean> => {
    const trimmedDirectUrl = (directWikiUrl || '').trim();
    const isDirectUrlMode = directWikiUrl !== undefined;

    if (isDirectUrlMode && !trimmedDirectUrl) {
      setWikiLinkError('Please enter a Hello! Project Lyrics Wiki link first.');
      return false;
    }

    const fileHints = file ? extractSongMetaHintsFromFileName(file.name) : { titleHint: '', artistHint: '' };
    const resolvedTitle =
      songTitle.trim() ||
      (file
        ? fileHints.titleHint || file.name.replace(/\.[^/.]+$/, '')
        : detectedLink?.kind === 'spotify'
          ? spotifyPreview?.title || ''
          : ytOembedTitle || '');
    const resolvedArtist =
      artist.trim() ||
      (file
        ? fileHints.artistHint || ''
        : detectedLink?.kind === 'spotify'
          ? spotifyPreview?.artist || ''
          : ytOembedAuthor || '');

    const rawSampleSource =
      targetBox === 'reference'
        ? lyricsGuide
        : targetBox === 'manual'
          ? manualLyricsDraft
          : transcriptText;
    const currentSample = rawSampleSource
      .split('\n')
      .map((l) =>
        l
          .trim()
          .replace(
            /^\[?(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?\]?(?:\s*[-–—]\s*\[?(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?\]?)?\s*/,
            ''
          )
          .trim()
      )
      .filter(Boolean)
      .slice(0, 4)
      .join(' ');

    if (!isDirectUrlMode && !resolvedTitle && !resolvedArtist && !currentSample && !(detectedLink?.kind === 'spotify')) {
      const needTitleMsg =
        'Please enter a Song Title (or upload/paste a song first) before searching Hello! Project Lyrics Wiki.';
      if (targetBox === 'transcript') {
        setAutoFetchNotice(needTitleMsg);
      } else {
        setWikiLookupNotice({
          type: 'info',
          message: needTitleMsg,
        });
      }
      return false;
    }

    setIsFetchingWikiLyrics(true);
    setWikiLookupNotice(null);
    if (isDirectUrlMode) setWikiLinkError(null);
    try {
      const res = await fetch('/api/hellopro-lyrics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          isDirectUrlMode
            ? {
                wikiUrl: trimmedDirectUrl,
                format: lyricFormat,
              }
            : {
                title: resolvedTitle,
                artist: resolvedArtist,
                q: [resolvedArtist, resolvedTitle].filter(Boolean).join(' '),
                spotifyTrackId: detectedLink?.kind === 'spotify' ? detectedLink.id : '',
                referenceSample: currentSample,
                format: lyricFormat,
              }
        ),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || data?.error) {
        const errMsg = data?.error || 'Could not fetch lyrics from that Hello! Project Wiki link.';
        if (isDirectUrlMode) {
          setWikiLinkError(errMsg);
        } else if (targetBox === 'transcript') {
          setAutoFetchNotice(errMsg);
        } else {
          setWikiLookupNotice({ type: 'info', message: errMsg });
        }
        return false;
      }
      if (data?.found && data?.result?.formattedLyrics) {
        const wikiResult = data.result as WikiLookupApiResult;
        const cleanWikiTitle = String(wikiResult.title || wikiResult.jpTitle || '').trim();
        const cleanWikiArtist = String(wikiResult.artist || '').trim();
        const resolvedWikiPageUrl = String(wikiResult.wikiUrl || trimmedDirectUrl || '').trim();
        if (resolvedWikiPageUrl) {
          wikiSourceUrlRef.current = resolvedWikiPageUrl;
        }

        if (isDirectUrlMode) {
          if (cleanWikiTitle) {
            setSongTitle(cleanWikiTitle);
            songTitleRef.current = cleanWikiTitle;
          }
          if (cleanWikiArtist) {
            setArtist(cleanWikiArtist);
            artistRef.current = cleanWikiArtist;
          }
          cachedAutoRef.current = null;
          inFlightAutoRef.current = null;
        } else {
          const looksNoisyTitle =
            !songTitle.trim() ||
            /【[^】]*】|\[\s*official\s*(?:music\s*)?video\s*\]|promotion\s*edit/i.test(songTitle);
          const looksGenericArtist =
            !artist.trim() ||
            /^(?:youtube artist|spotify artist|japanese artist|various artists|unknown artist)$/i.test(artist.trim()) ||
            /\s*-\s*topic$/i.test(artist.trim());
          if (looksNoisyTitle && cleanWikiTitle) {
            setSongTitle(cleanWikiTitle);
            songTitleRef.current = cleanWikiTitle;
          }
          if (looksGenericArtist && cleanWikiArtist) {
            setArtist(cleanWikiArtist);
            artistRef.current = cleanWikiArtist;
          }
        }

        if (targetBox === 'transcript') {
          applyOfficialWikiSyncToTranscript(wikiResult, cleanWikiTitle, cleanWikiArtist);
          if (isDirectUrlMode) {
            setWikiLinkModalTarget(null);
            setWikiLinkError(null);
          }
          return true;
        }

        const nextColorState = buildWikiColorBoxState(
          wikiResult.formattedLyrics,
          wikiResult.coloredLines,
          Boolean(wikiResult.hasColorCoding)
        );
        if (targetBox === 'reference') {
          setLyricsGuide(wikiResult.formattedLyrics);
          setRefWikiColorState(nextColorState);
        } else {
          setManualLyricsDraft(wikiResult.formattedLyrics);
          setManualWikiColorState(nextColorState);
          const formattedArr = String(wikiResult.formattedLyrics || '')
            .split('\n')
            .map((s: string) => s.trim())
            .filter(Boolean);
          const pairedEnArr: string[] = Array.isArray(wikiResult.pairedEnglishByLine)
            ? wikiResult.pairedEnglishByLine
            : Array.isArray(wikiResult.englishLines)
              ? wikiResult.englishLines
              : [];
          if (pairedEnArr.some((s) => Boolean(s && s.trim()))) {
            const byNorm = new Map<string, string>();
            formattedArr.forEach((lt, lIdx) => {
              const enLine = String(pairedEnArr[lIdx] || '').trim();
              const norm = normWikiBoxLine(lt);
              if (norm && enLine && !byNorm.has(norm)) byNorm.set(norm, enLine);
            });
            manualWikiEnglishRef.current = { lineTexts: formattedArr, byNorm };
          } else {
            manualWikiEnglishRef.current = null;
          }
          setManualLyricsError(null);
        }

        const lineCount = wikiResult.formattedLyrics.split('\n').filter(Boolean).length;
        setWikiLookupNotice({
          type: 'success',
          message: `Loaded "${cleanWikiTitle || wikiResult.title}" (${cleanWikiArtist || wikiResult.artist || 'Hello! Project'}) — ${lineCount} clean lines${nextColorState ? ' with member color codes' : ''} from Hello! Project Lyrics Wiki.`,
        });
        if (isDirectUrlMode) {
          setWikiLinkModalTarget(null);
          setWikiLinkError(null);
        }
        return true;
      } else {
        const notFoundMsg = isDirectUrlMode
          ? 'No lyrics found at that Hello! Project Lyrics Wiki link. Please verify the song page URL.'
          : 'No matching page found on Hello! Project Lyrics Wiki for this title/artist. Try clicking "Input Wiki Link" to paste the Fandom URL directly.';
        if (isDirectUrlMode) {
          setWikiLinkError(notFoundMsg);
        } else if (targetBox === 'transcript') {
          setAutoFetchNotice(notFoundMsg);
        } else {
          setWikiLookupNotice({
            type: 'info',
            message: notFoundMsg,
          });
        }
        return false;
      }
    } catch {
      const netErr = 'Could not reach Hello! Project Lyrics Wiki right now. Please paste your lyrics manually.';
      if (isDirectUrlMode) {
        setWikiLinkError(netErr);
      } else if (targetBox === 'transcript') {
        setAutoFetchNotice(netErr);
      } else {
        setWikiLookupNotice({
          type: 'info',
          message: netErr,
        });
      }
      return false;
    } finally {
      setIsFetchingWikiLyrics(false);
    }
  };

  const renderWikiLookupNotice = () => {
    if (!wikiLookupNotice) return null;
    const isSuccess = wikiLookupNotice.type === 'success';
    return (
      <div
        role="status"
        className={`flex items-start gap-2.5 px-3 py-2.5 mb-2 rounded-xl border shadow-sm ${
          isSuccess
            ? 'bg-emerald-950/55 border-emerald-500/45 text-emerald-100'
            : 'bg-sky-950/60 border-sky-400/50 text-sky-50'
        }`}
      >
        {isSuccess ? (
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
        ) : (
          <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
        )}
        <div className="flex-1 min-w-0">
          <p
            className={`text-[11px] font-bold uppercase tracking-wider mb-0.5 ${
              isSuccess ? 'text-emerald-300' : 'text-sky-300'
            }`}
          >
            {isSuccess ? 'Hello! Pro Wiki Loaded' : 'Information'}
          </p>
          <p className="text-xs leading-relaxed text-zinc-100">
            {wikiLookupNotice.message}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setWikiLookupNotice(null)}
          className={`p-1 rounded-lg transition cursor-pointer shrink-0 ${
            isSuccess
              ? 'text-emerald-300/75 hover:text-emerald-100 hover:bg-emerald-500/15'
              : 'text-sky-300/75 hover:text-sky-100 hover:bg-sky-500/15'
          }`}
          title="Dismiss notice"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isSourceInputLocked || isLoading) return;
    if (e.target.files && e.target.files[0]) {
      validateAndProcessAudioFile(e.target.files[0]);
    }
  };

  const applyImportedTranscriptFile = async (picked: File) => {
    const content = await picked.text().catch(() => '');
    if (!content || !content.trim()) return;

    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    inFlightAutoRef.current = null;
    importedNativeProjectRef.current = null;
    importedWikiMatchRef.current = null;
    inFlightWikiColorRef.current = null;
    setWikiMatchForBanner(null);

    let nextText = content;
    let nextColorState: TranscriptColorState | null = null;
    let nextNotice: string | null = null;
    const parsed = parseAnyTranscriptOrProjectFile(content, picked.name);

    if (parsed?.kind === 'native-project' && parsed.nativeProject) {
      const rawProj = parsed.nativeProject as any;
      let normalizedNative: KaraokeProject | null = null;

      if (rawProj.song?.lines && Array.isArray(rawProj.song.lines)) {
        normalizedNative = {
          ...rawProj,
          song: {
            ...rawProj.song,
            audioUrl:
              typeof rawProj.song.audioUrl === 'string' && rawProj.song.audioUrl.startsWith('blob:')
                ? ''
                : rawProj.song.audioUrl || '',
            mainVolume: 100,
            instrumentalVolume: 100,
          },
        } as KaraokeProject;
      } else if (Array.isArray(rawProj.lyricLines)) {
        const mappedLines: KaraokeLine[] = rawProj.lyricLines
          .filter((l: any) => l && typeof l.text === 'string' && l.text.trim())
          .map((l: any, idx: number) => ({
            id: l.id || `native-line-${idx}-${Date.now()}`,
            text: l.text.trim(),
            romanization: l.romanization || '',
            japaneseText: l.japaneseText || '',
            furigana: l.furigana || l.ruby || '',
            translation: l.translation || '',
            startTime: typeof l.startTime === 'number' ? l.startTime : idx * 3,
            endTime: typeof l.endTime === 'number' ? l.endTime : idx * 3 + 2.5,
            leadInDuration: 1.8,
            words: Array.isArray(l.words)
              ? l.words.map((w: any, wIdx: number) => ({
                  id: w.id || `native-w-${idx}-${wIdx}`,
                  text: String(w.text || ''),
                  romanization: w.romanization || '',
                  japaneseText: w.japaneseText || '',
                  ruby: w.ruby || w.furigana || '',
                  furigana: w.furigana || w.ruby || '',
                  translation: w.translation || '',
                  startTime: Number(w.startTime || 0),
                  endTime: Number(w.endTime || 0),
                  color: w.color || 'default',
                }))
              : [],
          }));
        normalizedNative = {
          version: '1.0',
          app: 'cokyday-karaoke-studio',
          type: 'word-sync-project',
          exportedAt: new Date().toISOString(),
          playbackRate: 1,
          activeLineIndex: 0,
          activeWordIndex: 0,
          song: {
            id: `imported-native-${Date.now()}`,
            title: rawProj.songTitle || rawProj.song?.title || picked.name.replace(/\.[^/.]+$/, ''),
            artist: rawProj.artist || rawProj.song?.artist || '',
            audioUrl: '',
            audioFileName: rawProj.song?.audioFileName || rawProj.audioFileName || '',
            audioFilePath: rawProj.song?.audioFilePath || rawProj.audioFilePath || '',
            youtubeVideoId: rawProj.song?.youtubeVideoId || rawProj.youtubeVideoId || '',
            youtubeUrl: rawProj.song?.youtubeUrl || rawProj.youtubeUrl || '',
            spotifyTrackId: rawProj.song?.spotifyTrackId || rawProj.spotifyTrackId || '',
            spotifyUrl: rawProj.song?.spotifyUrl || rawProj.spotifyUrl || '',
            spotifyCoverUrl: rawProj.song?.spotifyCoverUrl || rawProj.spotifyCoverUrl || '',
            instrumentalYoutubeVideoId:
              rawProj.song?.instrumentalYoutubeVideoId || rawProj.instrumentalYoutubeVideoId || '',
            instrumentalYoutubeUrl:
              rawProj.song?.instrumentalYoutubeUrl || rawProj.instrumentalYoutubeUrl || '',
            instrumentalAudioFileName:
              rawProj.song?.instrumentalAudioFileName || rawProj.instrumentalAudioFileName || '',
            instrumentalAudioFilePath:
              rawProj.song?.instrumentalAudioFilePath || rawProj.instrumentalAudioFilePath || '',
            instrumentalOffsetSec:
              typeof rawProj.song?.instrumentalOffsetSec === 'number'
                ? rawProj.song.instrumentalOffsetSec
                : typeof rawProj.instrumentalOffsetSec === 'number'
                  ? rawProj.instrumentalOffsetSec
                  : 0,
            instrumentalTrimStartSec:
              typeof rawProj.song?.instrumentalTrimStartSec === 'number'
                ? rawProj.song.instrumentalTrimStartSec
                : typeof rawProj.instrumentalTrimStartSec === 'number'
                  ? rawProj.instrumentalTrimStartSec
                  : 0,
            instrumentalTrimEndSec:
              typeof rawProj.song?.instrumentalTrimEndSec === 'number'
                ? rawProj.song.instrumentalTrimEndSec
                : typeof rawProj.instrumentalTrimEndSec === 'number'
                  ? rawProj.instrumentalTrimEndSec
                  : undefined,
            instrumentalSceneMarkers: Array.isArray(rawProj.song?.instrumentalSceneMarkers)
              ? rawProj.song.instrumentalSceneMarkers
              : Array.isArray(rawProj.instrumentalSceneMarkers)
                ? rawProj.instrumentalSceneMarkers
                : [],
            mainVolume: 100,
            instrumentalVolume: 100,
            duration: Number(rawProj.audioDuration || rawProj.song?.duration || 180),
            theme,
            wipeColor,
            ambientEffect: 'particles',
            hitSoundMode: 'tick',
            hitSoundVolume: 0.5,
            cursorStyle: 'pointer',
            lyricFormat: rawProj.lyricFormat === 'nihongo' ? 'nihongo' : 'romaji',
            translationLanguage: 'English (US)',
            textEffect: 'clean',
            backgroundSettings: {
              type: theme,
              brightness: 1,
              contrast: 1,
              blur: 0,
              overlayOpacity: 0.4,
              ambientEffect: 'particles',
            },
            lines: mappedLines,
          },
        };
      }

      if (normalizedNative && normalizedNative.song.lines.length > 0) {
        const nativeFmt: 'romaji' | 'nihongo' =
          normalizedNative.song.lyricFormat === 'nihongo' ? 'nihongo' : lyricFormatRef.current;
        if (
          normalizedNative.song.lyricFormat === 'romaji' ||
          normalizedNative.song.lyricFormat === 'nihongo'
        ) {
          setLyricFormat(normalizedNative.song.lyricFormat);
          lyricFormatRef.current = normalizedNative.song.lyricFormat;
        }
        if (normalizedNative.song.title) {
          setSongTitle(normalizedNative.song.title);
          songTitleRef.current = normalizedNative.song.title;
        }
        if (normalizedNative.song.artist) {
          setArtist(normalizedNative.song.artist);
          artistRef.current = normalizedNative.song.artist;
        }

        nextText = formatLinesToTranscriptText(normalizedNative.song.lines, nativeFmt);
        nextColorState = buildTranscriptColorState(normalizedNative.song.lines, nativeFmt, null);
        importedNativeProjectRef.current = {
          textSnapshot: nextText.trim(),
          project: normalizedNative,
        };
        importedRichCuesRef.current = null;

        nextNotice = `Project "${picked.name}" imported (${normalizedNative.song.lines.length} lines)`;
      } else {
        importedRichCuesRef.current = null;
      }
    } else if (parsed?.kind === 'third-party-transcript' && parsed.cues.length > 0) {
      const fileHints = extractSongMetaHintsFromFileName(picked.name);
      const effectiveTitle = (parsed.title || songTitle.trim() || fileHints.titleHint || '').trim();
      const effectiveArtist = (parsed.artist || artist.trim() || fileHints.artistHint || '').trim();
      if (parsed.title && !songTitle.trim()) setSongTitle(parsed.title);
      if (parsed.artist && !artist.trim()) setArtist(parsed.artist);

      const hasJpCues = parsed.cues.some((c) => JP_CHAR_REGEX.test(c.text));
      const targetFmt: 'romaji' | 'nihongo' = hasJpCues ? 'nihongo' : lyricFormatRef.current;
      if (hasJpCues && lyricFormatRef.current !== 'nihongo') {
        setLyricFormat('nihongo');
        lyricFormatRef.current = 'nihongo';
      }

      if (!parsed.estimatedTimings) {
        nextText = formatCuesAsTimestampedText(parsed.cues);
        importedRichCuesRef.current = {
          textSnapshot: nextText.trim(),
          cues: parsed.cues,
        };
      } else {
        nextText = parsed.cues.map((c) => c.text).join('\n');
        importedRichCuesRef.current = null;
      }

      const snapshotKey = nextText.trim();
      const sampleText = parsed.cues
        .slice(0, 4)
        .map((c) => c.text)
        .filter(Boolean)
        .join(' ');
      nextNotice = `Imported ${parsed.formatLabel} (${parsed.cues.length} lines) — checking Hello! Project Wiki for member lyric colors...`;

      inFlightWikiColorRef.current = fetchHelloProWikiColors({
        title: effectiveTitle,
        artist: effectiveArtist,
        spotifyTrackId: detectedLink?.kind === 'spotify' ? detectedLink.id : '',
        referenceSample: sampleText,
        format: targetFmt,
      }).then((wikiMatch) => {
        if (!wikiMatch || !wikiMatch.hasColorCoding) {
          setAutoFetchNotice((prev) =>
            prev && prev.includes('checking Hello! Project Wiki')
              ? `Imported ${parsed.formatLabel} (${parsed.cues.length} lines).`
              : prev
          );
          return null;
        }

        importedWikiMatchRef.current = {
          textSnapshot: snapshotKey,
          result: wikiMatch,
        };
        setWikiMatchForBanner(wikiMatch);
        if (wikiMatch.wikiUrl && !wikiSourceUrlRef.current.trim()) {
          wikiSourceUrlRef.current = wikiMatch.wikiUrl;
        }
        if (wikiMatch.title && !songTitleRef.current.trim()) {
          setSongTitle(wikiMatch.title);
          songTitleRef.current = wikiMatch.title;
        }
        if (wikiMatch.artist && !artistRef.current.trim()) {
          setArtist(wikiMatch.artist);
          artistRef.current = wikiMatch.artist;
        }

        const previewBaseLines = parsedCuesToKaraokeLines(parsed.cues, targetFmt === 'romaji');
        const coloredPreview = applyWikiResultToKaraokeLines(previewBaseLines, wikiMatch);
        const wikiBoxFallback = buildWikiColorBoxState(
          wikiMatch.formattedLyrics || '',
          wikiMatch.coloredLines,
          wikiMatch.hasColorCoding
        );
        const coloredState = buildTranscriptColorState(
          coloredPreview.lines,
          targetFmt,
          wikiBoxFallback
        );
        setTranscriptColorState(coloredState);
        setAutoFetchNotice(
          `Imported ${parsed.formatLabel} (${parsed.cues.length} lines) + auto-detected Wiki Fandom member colors (${wikiMatch.artist ? `${wikiMatch.artist} — ` : ''}${wikiMatch.title || picked.name})!`
        );
        return wikiMatch;
      });
    } else {
      importedRichCuesRef.current = null;
    }

    setTranscriptText(nextText);
    setTranscriptColorState(nextColorState);
    setHasManualEdits(true);
    hasManualEditsRef.current = true;
    setShowTranscriptBox(true);
    setAutoFetchNotice(nextNotice);
    setErrorMessage(null);
  };

  const applyOfficialWikiSyncToTranscript = (
    wikiApi: WikiLookupApiResult,
    overrideTitle?: string,
    overrideArtist?: string
  ) => {
    const fmt = lyricFormatRef.current;
    const baseCues =
      importedRichCuesRef.current?.cues && importedRichCuesRef.current.cues.length > 0
        ? importedRichCuesRef.current.cues
        : parseImportedTranscriptCues(transcriptText);
    const sourceLines: KaraokeLine[] =
      baseCues.length > 0
        ? parsedCuesToKaraokeLines(
            baseCues.map((c, idx) => ({
              index: idx + 1,
              startTime: c.startTime,
              endTime: c.endTime,
              text: c.text,
            })),
            fmt === 'romaji'
          )
        : importedNativeProjectRef.current?.project?.song?.lines || [];

    const officialLines = buildOfficialWikiLinesWithImportedTimings({
      sourceLines,
      wikiApi,
      format: fmt,
    });
    if (officialLines.length === 0) return;

    const existingSong = importedNativeProjectRef.current?.project?.song;
    const maxEnd = officialLines.reduce((m, l) => Math.max(m, l.endTime || 0), 0);
    const syncedProject: KaraokeProject = {
      version: '1.0',
      app: 'cokyday-karaoke-studio',
      type: 'word-sync-project',
      exportedAt: new Date().toISOString(),
      playbackRate: 1,
      activeLineIndex: 0,
      activeWordIndex: 0,
      song: {
        ...(existingSong || {}),
        id: existingSong?.id || `wiki-synced-${Date.now()}`,
        title: overrideTitle || songTitle.trim() || wikiApi.title || 'Untitled Song',
        artist: overrideArtist || artist.trim() || wikiApi.artist || '',
        audioUrl: '',
        audioFileName: file?.name || existingSong?.audioFileName || '',
        duration:
          detectedDuration ||
          cachedAudioData?.duration ||
          existingSong?.duration ||
          Math.max(60, Math.ceil(maxEnd + 5)),
        theme,
        wipeColor,
        ambientEffect: existingSong?.ambientEffect || 'particles',
        hitSoundMode: existingSong?.hitSoundMode || 'tick',
        hitSoundVolume: typeof existingSong?.hitSoundVolume === 'number' ? existingSong.hitSoundVolume : 0.5,
        cursorStyle: existingSong?.cursorStyle || 'pointer',
        lyricFormat: fmt,
        translationLanguage: officialLines.some((l) => Boolean((l.translation || '').trim()))
          ? 'English (US)'
          : existingSong?.translationLanguage || '',
        textEffect: existingSong?.textEffect || 'clean',
        backgroundSettings: existingSong?.backgroundSettings || {
          type: theme,
          brightness: 1,
          contrast: 1,
          blur: 0,
          overlayOpacity: 0.4,
          ambientEffect: 'particles',
        },
        lines: officialLines,
      },
    };

    const nextText = formatLinesToTranscriptText(officialLines, fmt);
    const nextColors = buildTranscriptColorState(officialLines, fmt, null);
    importedNativeProjectRef.current = {
      textSnapshot: nextText.trim(),
      project: syncedProject,
    };
    importedWikiMatchRef.current = {
      textSnapshot: nextText.trim(),
      result: wikiApi,
    };
    importedRichCuesRef.current = null;
    setTranscriptText(nextText);
    setTranscriptColorState(nextColors);
    setHasManualEdits(true);
    hasManualEditsRef.current = true;
    setWikiMatchForBanner(null);
    setAutoFetchNotice(
      `Synced ${officialLines.length} official Wiki Fandom lines + member colors (kept imported song timings)!`
    );
  };

  const handleSyncOfficialWikiFromImportedBanner = () => {
    if (isLoading || isFetchingWikiLyrics) return;
    if (wikiMatchForBanner?.formattedLyrics) {
      applyOfficialWikiSyncToTranscript(wikiMatchForBanner);
      return;
    }
    void handleFetchFromHelloProWiki('transcript');
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOverDropBar(false);
    if (isLoading || isModalCompletelyLocked) return;

    // Check dropped files first
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const droppedFile = e.dataTransfer.files[0];
      const lowerName = droppedFile.name.toLowerCase();
      if (
        /\.(json|json3|vtt|srt|lrc|ass|ssa|sbv|ttml|dfxp|xml|srv1|srv2|srv3|csv|tsv|txt)$/i.test(lowerName) &&
        (isLinkMode || Boolean(file))
      ) {
        await applyImportedTranscriptFile(droppedFile);
        return;
      }
      if (isSourceInputLocked) return;
      validateAndProcessAudioFile(droppedFile);
      return;
    }

    if (isSourceInputLocked) return;

    // Check dropped URL/text
    const droppedText = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    if (droppedText && droppedText.trim()) {
      clearAudioFile();
      setLinkInput(droppedText.trim());
      setErrorMessage(null);
    }
  };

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
        setTranscriptColorState(
          buildTranscriptColorState(finalizedForFormat.song?.lines || [], nextFormat, refWikiColorStateRef.current)
        );
        setAutoFetchLineCount(finalizedForFormat.song?.lines?.length || 0);
        setAutoFetchStatus('ready');
        return;
      }
      runFetchTranscript(detectedLink, linkInput.trim(), nextFormat, cached.mode, true);
    }
  };

  const applyCustomTitleArtist = (proj: KaraokeProject): KaraokeProject => {
    if (!proj.song) return proj;
    return {
      ...proj,
      song: {
        ...proj.song,
        title: songTitle.trim() || proj.song.title,
        artist: artist.trim() || proj.song.artist,
      },
    };
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Branch 1: Link mode (YouTube or Spotify)
    if (detectedLink) {
      if (!transcriptText.trim()) {
        return;
      }
      setIsLoading(true);
      setErrorMessage(null);

      try {
        if (hasManualEdits && transcriptText.trim().length > 0) {
          abortControllerRef.current?.abort();
          abortControllerRef.current = null;
          inFlightAutoRef.current = null;

          const trimmedSnapshot = transcriptText.trim();
          if (
            importedNativeProjectRef.current &&
            importedNativeProjectRef.current.textSnapshot === trimmedSnapshot &&
            importedNativeProjectRef.current.project.song?.lines?.length > 0
          ) {
            const nativeProj = importedNativeProjectRef.current.project;
            const nativeSong = nativeProj.song;
            const linkFieldsForNative =
              detectedLink.kind === 'youtube'
                ? {
                    youtubeVideoId: detectedLink.id,
                    youtubeUrl: detectedLink.url,
                    spotifyTrackId: '',
                    spotifyUrl: '',
                    spotifyCoverUrl: '',
                  }
                : {
                    spotifyTrackId: detectedLink.id,
                    spotifyUrl: detectedLink.url,
                    spotifyCoverUrl: spotifyPreview?.thumbnailUrl || '',
                    youtubeVideoId: spotifyPreview?.youtubeVideoId || '',
                    youtubeUrl: spotifyPreview?.youtubeVideoId
                      ? `https://music.youtube.com/watch?v=${spotifyPreview.youtubeVideoId}`
                      : '',
                  };
            const mergedNative: KaraokeProject = {
              ...nativeProj,
              song: {
                ...nativeSong,
                ...linkFieldsForNative,
                instrumentalYoutubeVideoId: nativeSong.instrumentalYoutubeVideoId || '',
                instrumentalYoutubeUrl:
                  nativeSong.instrumentalYoutubeUrl ||
                  (nativeSong.instrumentalYoutubeVideoId
                    ? `https://www.youtube.com/watch?v=${nativeSong.instrumentalYoutubeVideoId}`
                    : ''),
                instrumentalAudioFileName: nativeSong.instrumentalAudioFileName || '',
                instrumentalAudioFilePath: nativeSong.instrumentalAudioFilePath || '',
                instrumentalOffsetSec:
                  typeof nativeSong.instrumentalOffsetSec === 'number'
                    ? nativeSong.instrumentalOffsetSec
                    : 0,
                instrumentalTrimStartSec:
                  typeof nativeSong.instrumentalTrimStartSec === 'number'
                    ? Math.max(0, nativeSong.instrumentalTrimStartSec)
                    : 0,
                instrumentalTrimEndSec:
                  typeof nativeSong.instrumentalTrimEndSec === 'number' && nativeSong.instrumentalTrimEndSec > 0
                    ? nativeSong.instrumentalTrimEndSec
                    : undefined,
                instrumentalSceneMarkers: Array.isArray(nativeSong.instrumentalSceneMarkers)
                  ? nativeSong.instrumentalSceneMarkers
                  : [],
                mainVolume: 100,
                instrumentalVolume: 100,
              },
            };
            const finalizedNative = applyCustomTitleArtist(
              applyFormatAndFinalizeProject(mergedNative, lyricFormat)
            );
            onTranscriptionSuccess(finalizedNative);
            onClose();
            return;
          }

          if (inFlightWikiColorRef.current) {
            await Promise.race([
              inFlightWikiColorRef.current.catch(() => null),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
            ]);
          }
          const matchedWikiForImport =
            importedWikiMatchRef.current &&
            importedWikiMatchRef.current.textSnapshot === trimmedSnapshot
              ? importedWikiMatchRef.current.result
              : null;

          const response = await fetch('/api/link-transcript', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              linkUrl: linkInput.trim() || detectedLink.url,
              youtubeUrl: linkInput.trim() || detectedLink.url,
              lyricFormat,
              manualTranscriptText: transcriptText,
              wikiUrl: wikiSourceUrlRef.current.trim() || matchedWikiForImport?.wikiUrl || '',
              songTitle: songTitle.trim(),
              artist: artist.trim(),
              videoDuration: mediaDurationRef.current || 0,
              mode: lastFetchModeRef.current === 'no-ai' ? 'no-ai' : 'auto',
            }),
          });

          const data = await response.json().catch(() => ({}));
          if (!response.ok || !data?.project) {
            throw new Error(data?.error || 'Failed to load transcript.');
          }

          let finalized = applyCustomTitleArtist(applyFormatAndFinalizeProject(data.project, lyricFormat));
          if (matchedWikiForImport?.hasColorCoding) {
            const alreadyColored = finalized.song.lines.some((l) =>
              (l.words || []).some((w) => Boolean(w.color && /^#[0-9a-f]{3,8}$/i.test(w.color)))
            );
            if (!alreadyColored) {
              const coloredRes = applyWikiResultToKaraokeLines(finalized.song.lines, matchedWikiForImport);
              finalized = {
                ...finalized,
                song: {
                  ...finalized.song,
                  lines: coloredRes.lines,
                },
              };
            }
          }
          onTranscriptionSuccess(finalized);
          onClose();
          return;
        }

        const currentGuide = lyricsGuideRef.current.trim();
        const currentWikiUrl = wikiSourceUrlRef.current.trim();
        const cached = cachedAutoRef.current;
        if (
          cached &&
          cached.linkKey === detectedLink.key &&
          (cached.mode === 'no-ai' || (cached.usedLyricsGuide || '') === currentGuide) &&
          (cached.usedWikiUrl || '') === currentWikiUrl &&
          (cached.format === lyricFormat ||
            projectHasTargetScript(cached.project.song?.lines || [], lyricFormat))
        ) {
          const finalized = applyCustomTitleArtist(applyFormatAndFinalizeProject(cached.project, lyricFormat));
          onTranscriptionSuccess(finalized);
          onClose();
          return;
        }

        const persistedSubmit =
          !currentWikiUrl
            ? getCachedExtractedSession(detectedLink.key, 'ai', currentGuide) ||
              getCachedExtractedSession(detectedLink.key, 'no-ai') ||
              getCachedExtractedSession(detectedLink.key, 'auto', currentGuide)
            : null;
        if (
          persistedSubmit &&
          (persistedSubmit.format === lyricFormat ||
            projectHasTargetScript(persistedSubmit.project.song?.lines || [], lyricFormat))
        ) {
          const finalized = applyCustomTitleArtist(
            applyFormatAndFinalizeProject(persistedSubmit.project, lyricFormat)
          );
          onTranscriptionSuccess(finalized);
          onClose();
          return;
        }

        if (
          inFlightAutoRef.current &&
          inFlightAutoRef.current.linkKey === detectedLink.key &&
          (inFlightAutoRef.current.mode === 'no-ai' ||
            (inFlightAutoRef.current.usedLyricsGuide || '') === currentGuide) &&
          (inFlightAutoRef.current.usedWikiUrl || '') === currentWikiUrl
        ) {
          const resolved = await inFlightAutoRef.current.promise;
          if (resolved?.project) {
            const finalized = applyCustomTitleArtist(applyFormatAndFinalizeProject(resolved.project, lyricFormat));
            onTranscriptionSuccess(finalized);
            onClose();
            return;
          }
        }

        const response = await fetch('/api/link-transcript', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            linkUrl: linkInput.trim() || detectedLink.url,
            youtubeUrl: linkInput.trim() || detectedLink.url,
            lyricFormat,
            manualTranscriptText: '',
            lyricsGuide: currentGuide,
            wikiUrl: currentWikiUrl,
            songTitle: songTitle.trim(),
            artist: artist.trim(),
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

        const finalized = applyCustomTitleArtist(applyFormatAndFinalizeProject(data.project, lyricFormat));
        cachedAutoRef.current = {
          linkKey: detectedLink.key,
          mode: 'auto',
          format: lyricFormat,
          usedLyricsGuide: currentGuide,
          project: finalized,
          source: data.source,
          usedDuration: mediaDurationRef.current || 0,
        };
        if (!data?.fallbackUsed && (finalized.song?.lines?.length || 0) > 0) {
          setCachedExtractedSession({
            linkKey: detectedLink.key,
            mode: 'auto',
            format: lyricFormat,
            usedLyricsGuide: currentGuide,
            project: finalized,
            source: data.source,
            hasSyncedAnchors: data?.hasSyncedAnchors,
            fallbackUsed: Boolean(data?.fallbackUsed),
            usedDuration: mediaDurationRef.current || 0,
          });
        }
        onTranscriptionSuccess(finalized);
        onClose();
      } catch (err: any) {
        const msg = err?.message || 'Unable to load transcript from this link.';
        setErrorMessage(msg);
        setShowTranscriptBox(true);
      } finally {
        setIsLoading(false);
      }
      return;
    }

    // Branch 1B: Audio File Upload with Imported / Pasted Transcript
    if (file && transcriptText.trim().length > 0) {
      await handleManualTranscriptSubmit(transcriptText);
      return;
    }

    // Branch 2: Audio File AI Transcription mode
    if (!lyricsGuide.trim()) {
      setShowReferenceModal(true);
      return;
    }
    await startAudioAiTranscription();
  };

  const handleManualTranscriptSubmit = async (overrideRawText?: string) => {
    const isTranscriptBoxOverride = typeof overrideRawText === 'string';
    const trimmed = (isTranscriptBoxOverride ? overrideRawText : manualLyricsDraft).trim();
    if (!trimmed) {
      if (isTranscriptBoxOverride) {
        setErrorMessage('Please paste or import your transcript text first.');
      } else {
        setManualLyricsError('Please enter or paste your song lyrics text first.');
      }
      return;
    }

    setManualLyricsError(null);
    setErrorMessage(null);

    let resolvedDuration =
      detectedDuration ||
      cachedAudioData?.duration ||
      (isLinkMode ? mediaDurationRef.current || spotifyPreview?.duration || previewDuration || 0 : 0);
    let resolvedBuffer = cachedAudioData?.audioBuffer;

    if (file && (!resolvedBuffer || !resolvedDuration)) {
      try {
        const res = await getAudioDurationAndPeaks(file);
        resolvedDuration = res.duration;
        resolvedBuffer = res.audioBuffer;
        setDetectedDuration(res.duration);
        setCachedAudioData({ duration: res.duration, audioBuffer: res.audioBuffer });
      } catch {
        // fallback duration below
      }
    }

    const fallbackTitle =
      songTitle.trim() ||
      (file
        ? file.name.replace(/\.[^/.]+$/, '')
        : detectedLink?.kind === 'spotify'
          ? spotifyPreview?.title || 'Untitled Song'
          : ytOembedTitle || 'Untitled Song');
    const fallbackArtist =
      artist.trim() ||
      (detectedLink?.kind === 'spotify'
        ? spotifyPreview?.artist || ''
        : ytOembedAuthor || '');

    const linkSongFields =
      isLinkMode && detectedLink && !file
        ? detectedLink.kind === 'youtube'
          ? {
              youtubeVideoId: detectedLink.id,
              youtubeUrl: detectedLink.url,
            }
          : {
              spotifyTrackId: detectedLink.id,
              spotifyUrl: detectedLink.url,
              spotifyCoverUrl: spotifyPreview?.thumbnailUrl || undefined,
              youtubeVideoId: spotifyPreview?.youtubeVideoId || undefined,
              youtubeUrl: spotifyPreview?.youtubeVideoId
                ? `https://music.youtube.com/watch?v=${spotifyPreview.youtubeVideoId}`
                : undefined,
            }
        : {};

    let manualProject: KaraokeProject | null = null;
    let isNativeProjectImport = false;

    if (
      isTranscriptBoxOverride &&
      importedNativeProjectRef.current &&
      importedNativeProjectRef.current.textSnapshot === trimmed &&
      importedNativeProjectRef.current.project.song?.lines?.length > 0
    ) {
      isNativeProjectImport = true;
      const nativeProj = importedNativeProjectRef.current.project;
      const nativeSong = nativeProj.song;
      const instUrlResolved =
        nativeSong.instrumentalYoutubeUrl ||
        (nativeSong.instrumentalYoutubeVideoId
          ? `https://www.youtube.com/watch?v=${nativeSong.instrumentalYoutubeVideoId}`
          : '');
      manualProject = {
        ...nativeProj,
        song: {
          ...nativeSong,
          title: songTitle.trim() || nativeSong.title || fallbackTitle,
          artist: artist.trim() || nativeSong.artist || fallbackArtist,
          audioUrl: '',
          audioFileName: file?.name || nativeSong.audioFileName || '',
          ...(file
            ? {
                youtubeVideoId: '',
                youtubeUrl: '',
                spotifyTrackId: '',
                spotifyUrl: '',
                spotifyCoverUrl: '',
              }
            : linkSongFields),
          instrumentalYoutubeVideoId: nativeSong.instrumentalYoutubeVideoId || '',
          instrumentalYoutubeUrl: instUrlResolved,
          instrumentalAudioFileName: nativeSong.instrumentalAudioFileName || '',
          instrumentalAudioFilePath: nativeSong.instrumentalAudioFilePath || '',
          instrumentalOffsetSec:
            typeof nativeSong.instrumentalOffsetSec === 'number'
              ? nativeSong.instrumentalOffsetSec
              : 0,
          instrumentalTrimStartSec:
            typeof nativeSong.instrumentalTrimStartSec === 'number'
              ? Math.max(0, nativeSong.instrumentalTrimStartSec)
              : 0,
          instrumentalTrimEndSec:
            typeof nativeSong.instrumentalTrimEndSec === 'number' && nativeSong.instrumentalTrimEndSec > 0
              ? nativeSong.instrumentalTrimEndSec
              : undefined,
          instrumentalSceneMarkers: Array.isArray(nativeSong.instrumentalSceneMarkers)
            ? nativeSong.instrumentalSceneMarkers
            : [],
          mainVolume: 100,
          instrumentalVolume: 100,
          duration:
            resolvedDuration > 0
              ? resolvedDuration
              : nativeSong.duration > 0
                ? nativeSong.duration
                : 180,
          lyricFormat,
        },
      };
    } else if (
      importedRichCuesRef.current &&
      importedRichCuesRef.current.textSnapshot === trimmed &&
      importedRichCuesRef.current.cues.length > 0
    ) {
      const richCues = importedRichCuesRef.current.cues;
      const timedLines = parsedCuesToKaraokeLines(richCues, lyricFormat === 'romaji');
      const maxCueEnd = richCues[richCues.length - 1].endTime;
      manualProject = {
        version: '1.0',
        app: 'cokyday-karaoke-studio',
        type: 'word-sync-project',
        exportedAt: new Date().toISOString(),
        playbackRate: 1,
        activeLineIndex: 0,
        activeWordIndex: 0,
        song: {
          id: `imported-${Date.now()}`,
          title: fallbackTitle,
          artist: fallbackArtist,
          audioUrl: '',
          audioFileName: file?.name || '',
          ...linkSongFields,
          duration: resolvedDuration > 0 ? resolvedDuration : Math.max(60, Math.ceil(maxCueEnd + 5)),
          theme,
          wipeColor,
          ambientEffect: 'particles',
          hitSoundMode: 'tick',
          hitSoundVolume: 0.5,
          cursorStyle: 'pointer',
          lyricFormat,
          translationLanguage: '',
          textEffect: 'clean',
          backgroundSettings: {
            type: theme,
            brightness: 1,
            contrast: 1,
            blur: 0,
            overlayOpacity: 0.4,
            ambientEffect: 'particles',
          },
          lines: timedLines,
        },
      };
    } else if (isSrtContent(trimmed)) {
      const srtProj = srtToProject(trimmed, file?.name || fallbackTitle);
      if (srtProj.song.lines.length > 0) {
        manualProject = {
          ...srtProj,
          song: {
            ...srtProj.song,
            id: `manual-${Date.now()}`,
            title: fallbackTitle,
            artist: fallbackArtist,
            duration: resolvedDuration > 0 ? resolvedDuration : srtProj.song.duration,
            audioFileName: file?.name || '',
            ...linkSongFields,
            lyricFormat,
          },
        };
      }
    } else if (isLrcContent(trimmed)) {
      const lrcProj = lrcToProject(trimmed, file?.name || fallbackTitle);
      if (lrcProj.song.lines.length > 0) {
        manualProject = {
          ...lrcProj,
          song: {
            ...lrcProj.song,
            id: `manual-${Date.now()}`,
            title: songTitle.trim() || lrcProj.song.title || fallbackTitle,
            artist: fallbackArtist || lrcProj.song.artist || '',
            duration: resolvedDuration > 0 ? resolvedDuration : lrcProj.song.duration,
            audioFileName: file?.name || '',
            ...linkSongFields,
            lyricFormat,
          },
        };
      }
    } else {
      const importedTimedCues = parseImportedTranscriptCues(trimmed);
      if (importedTimedCues.length > 0) {
        const timedLines = srtCuesToKaraokeLines(importedTimedCues, lyricFormat === 'romaji');
        const maxCueEnd = importedTimedCues[importedTimedCues.length - 1].endTime;
        manualProject = {
          version: '1.0',
          app: 'cokyday-karaoke-studio',
          type: 'word-sync-project',
          exportedAt: new Date().toISOString(),
          playbackRate: 1,
          activeLineIndex: 0,
          activeWordIndex: 0,
          song: {
            id: `imported-${Date.now()}`,
            title: fallbackTitle,
            artist: fallbackArtist,
            audioUrl: '',
            audioFileName: file?.name || '',
            ...linkSongFields,
            duration: resolvedDuration > 0 ? resolvedDuration : Math.max(60, Math.ceil(maxCueEnd + 5)),
            theme,
            wipeColor,
            ambientEffect: 'particles',
            hitSoundMode: 'tick',
            hitSoundVolume: 0.5,
            cursorStyle: 'pointer',
            lyricFormat,
            translationLanguage: '',
            textEffect: 'clean',
            backgroundSettings: {
              type: theme,
              brightness: 1,
              contrast: 1,
              blur: 0,
              overlayOpacity: 0.4,
              ambientEffect: 'particles',
            },
            lines: timedLines,
          },
        };
      }
    }

    if (!manualProject) {
      const rawLines = trimmed
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);

      if (rawLines.length === 0) {
        if (isTranscriptBoxOverride) {
          setErrorMessage('No valid lyric lines detected.');
        } else {
          setManualLyricsError('No valid lyric lines detected.');
        }
        return;
      }

      const targetDuration =
        resolvedDuration > 0 ? resolvedDuration : Math.max(60, rawLines.length * 4);
      const acousticSeedLines = resolvedBuffer
        ? acousticAlignLyrics(resolvedBuffer, rawLines, lyricFormat === 'romaji')
        : null;
      const usableSpan = Math.max(rawLines.length * 1.2, targetDuration - 1.0);
      const weights = rawLines.map((l) => Math.max(2, estimateVocalMoraCount(l)));
      const totalWeight = weights.reduce((sum, w) => sum + w, 0) || rawLines.length;
      const now = Date.now();
      let cursorTime = 0.5;

      const karaokeLines: KaraokeLine[] = rawLines.map((lineText, idx) => {
        const seed = acousticSeedLines?.[idx];
        const lineDur = Math.max(1.0, Number(((weights[idx] / totalWeight) * usableSpan).toFixed(2)));
        const lineStart = seed ? seed.startTime : Number(cursorTime.toFixed(2));
        const lineEnd = seed
          ? seed.endTime
          : idx === rawLines.length - 1
            ? Number(Math.max(lineStart + 1.0, targetDuration - 0.3).toFixed(2))
            : Number((lineStart + lineDur - 0.1).toFixed(2));
        cursorTime += lineDur;

        const hasJp = JP_CHAR_REGEX.test(lineText);
        const lineIsRomaji = !hasJp && lyricFormat === 'romaji';
        const tokens = !hasJp
          ? lineText.split(/\s+/).filter(Boolean)
          : segmentJapaneseText(lineText);
        const safeTokens = tokens.length > 0 ? tokens : [lineText];
        const tokenIsEn = classifyLineTokensEnglishVsRomaji(safeTokens);
        const distributed = distributeMoraWordTimings(safeTokens, lineStart, lineEnd);

        const matchedWikiSegs = resolveWikiLineSegments(lineText, idx, manualWikiColorState);
        const words: KaraokeWord[] = safeTokens.map((tok, wIdx) => {
          const dw = distributed[wIdx];
          const wStart = dw ? dw.startTime : lineStart;
          const wEnd = dw ? dw.endTime : Math.max(Number((wStart + 0.05).toFixed(2)), lineEnd);
          const isTokJp = JP_CHAR_REGEX.test(tok);
          const isEnTok = !isTokJp && Boolean(tokenIsEn[wIdx]);
          const trans = offlineTranslateWord(tok, lineIsRomaji, isEnTok);
          const wordColor =
            matchedWikiSegs && matchedWikiSegs.length > 0
              ? pickWordColorFromSegments(wIdx, safeTokens.length, tok, matchedWikiSegs)
              : '#FF2A85';
          return {
            id: `word-${idx}-${wIdx}-${now}`,
            text: tok,
            startTime: wStart,
            endTime: Math.max(Number((wStart + 0.05).toFixed(2)), wEnd),
            romanization: isEnTok ? tok : (trans.romanization || (lineIsRomaji ? tok : '')),
            japaneseText: isEnTok ? tok : (trans.japaneseText || (lineIsRomaji ? tok : tok)),
            ruby: isEnTok ? '' : (trans.furigana || ''),
            furigana: isEnTok ? '' : (trans.furigana || ''),
            translation: '',
            color: wordColor,
          };
        });

        const lineRomaji = words.map((w) => w.romanization || w.text).filter(Boolean).join(' ').trim();
        const lineJapanese = lineIsRomaji
          ? joinJapaneseTokensSmart(words.map((w) => w.japaneseText || w.text))
          : lineText;

        const wikiEnState = manualWikiEnglishRef.current;
        const normTxt = normWikiBoxLine(lineText);
        const lineEnglishTrans = wikiEnState
          ? (wikiEnState.byNorm.get(normTxt) || '')
          : '';

        return {
          id: `manual-line-${idx}-${now}`,
          text: lineText,
          romanization: lineRomaji || lineText,
          japaneseText: lineJapanese || lineText,
          furigana: '',
          translation: lineEnglishTrans,
          startTime: lineStart,
          endTime: lineEnd,
          leadInDuration: seed?.leadInDuration ?? (idx === 0 ? 0.5 : 0.4),
          words,
        };
      });

      const hasManualWikiEn = karaokeLines.some((kl) => Boolean(kl.translation && kl.translation.trim()));

      manualProject = {
        version: '1.0',
        app: 'cokyday-karaoke-studio',
        type: 'word-sync-project',
        exportedAt: new Date().toISOString(),
        playbackRate: 1,
        activeLineIndex: 0,
        activeWordIndex: 0,
        song: {
          id: `manual-${now}`,
          title: fallbackTitle,
          artist: fallbackArtist,
          audioUrl: '',
          audioFileName: file?.name || '',
          ...linkSongFields,
          duration: targetDuration,
          theme,
          wipeColor,
          ambientEffect: 'particles',
          hitSoundMode: 'tick',
          hitSoundVolume: 0.5,
          cursorStyle: 'pointer',
          lyricFormat,
          translationLanguage: hasManualWikiEn ? 'English (US)' : '',
          textEffect: 'clean',
          backgroundSettings: {
            type: theme,
            brightness: 1,
            contrast: 1,
            blur: 0,
            overlayOpacity: 0.4,
            ambientEffect: 'particles',
          },
          lines: karaokeLines,
        },
      };
    }

    if (!manualProject) return;

    // For 3rd-party transcript imports (not native JSON which already preserves colors),
    // wait briefly if background Hello! Project Wiki Fandom color lookup is still in flight, then auto-apply member colors.
    if (isTranscriptBoxOverride && !isNativeProjectImport) {
      if (inFlightWikiColorRef.current) {
        setIsLoading(true);
        await Promise.race([
          inFlightWikiColorRef.current.catch(() => null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
        ]);
        setIsLoading(false);
      }
      const matchedWiki =
        importedWikiMatchRef.current && importedWikiMatchRef.current.textSnapshot === trimmed
          ? importedWikiMatchRef.current.result
          : null;
      if (matchedWiki?.hasColorCoding) {
        const colored = applyWikiResultToKaraokeLines(manualProject.song.lines, matchedWiki);
        if (colored.coloredLineCount > 0) {
          const hasTranslations = colored.lines.some((l) => Boolean((l.translation || '').trim()));
          manualProject = {
            ...manualProject,
            song: {
              ...manualProject.song,
              title: songTitle.trim() || manualProject.song.title || matchedWiki.title,
              artist: artist.trim() || manualProject.song.artist || matchedWiki.artist,
              translationLanguage:
                manualProject.song.translationLanguage || (hasTranslations ? 'English (US)' : ''),
              lines: colored.lines,
            },
          };
        }
      }
    }

    const finalized = applyFormatAndFinalizeProject(manualProject, lyricFormat);
    setShowManualModal(false);
    onTranscriptionSuccess(finalized, file || undefined, resolvedBuffer);
    onClose();
  };

  const startAudioAiTranscription = async () => {
    if (!file) {
      setErrorMessage('Please drop/upload an audio song file first or enter a valid YouTube / Spotify URL.');
      return;
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      setErrorMessage(`File size exceeds the maximum limit of ${MAX_FILE_SIZE_MB} MB.`);
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);
    setCurrentStep(0);
    setElapsedSeconds(0);
    setEstimatedTotalSeconds(20);

    const startTime = Date.now();
    let progressTimer: any = null;
    let etaTimer: any = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startTime) / 1000);
      setElapsedSeconds(elapsed);
    }, 1000);

    try {
      setCurrentStep(0);
      const { duration, audioBuffer } = cachedAudioData || (await getAudioDurationAndPeaks(file));
      setDetectedDuration(duration);

      if (duration && duration > 0) {
        const dynamicEta = Math.max(12, Math.min(30, Math.round(duration * 0.06 + 8)));
        setEstimatedTotalSeconds(dynamicEta);
      }

      const { base64: audioBase64, mimeType } = await prepareOptimizedAudioPayload(file, audioBuffer);

      setCurrentStep(1);
      progressTimer = setInterval(() => {
        setCurrentStep((prev) => (prev < 4 ? prev + 1 : prev));
      }, 3500);

      const MAX_RETRIES = 3;
      let responseData: any = null;
      let lastFetchError: any = null;

      for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        try {
          if (attempt > 1) {
            setRetryNotice(`Reconnecting to transcriber (Attempt ${attempt}/${MAX_RETRIES})...`);
            await new Promise((resolve) => setTimeout(resolve, Math.min(3000, 1000 * (attempt - 1))));
          }

          const response = await fetch('/api/transcribe-song', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64,
              mimeType,
              audioDuration: duration,
              audioFileName: file.name,
              songTitle,
              artist,
              lyricsGuide,
              wikiUrl: wikiSourceUrlRef.current.trim(),
              theme,
              wipeColor,
              lyricFormat,
            }),
          });

          const responseText = await response.text();
          const isServerStartingOrGateway =
            responseText.includes('Starting Server') ||
            responseText.includes('starting up') ||
            response.status === 502 ||
            response.status === 503 ||
            response.status === 504;

          if (isServerStartingOrGateway) {
            setRetryNotice(`Server busy, reconnecting (Attempt ${attempt}/${MAX_RETRIES})...`);
            lastFetchError = new Error('Server is starting up or temporarily busy. Please try again.');
            if (attempt < MAX_RETRIES) continue;
          }

          let parsedJson: any = null;
          try {
            parsedJson = JSON.parse(responseText);
          } catch {
            if (response.status === 413 || responseText.includes('413') || responseText.toLowerCase().includes('entity too large')) {
              throw new Error('Audio file payload is too large for cloud processing. Please use standard MP3 or shorter audio track.');
            }
            setRetryNotice(`Server warming up, retrying (Attempt ${attempt}/${MAX_RETRIES})...`);
            lastFetchError = new Error('Server returned unexpected response. Retrying...');
            if (attempt < MAX_RETRIES) continue;
            throw lastFetchError;
          }

          if (!response.ok) {
            const errMessage = parsedJson?.error || 'Transcription error occurred';
            const lowerErr = errMessage.toLowerCase();
            const isNonRetryable =
              response.status === 400 ||
              response.status === 401 ||
              response.status === 403 ||
              response.status === 413 ||
              lowerErr.includes('api key') ||
              lowerErr.includes('api_key') ||
              lowerErr.includes('permission') ||
              lowerErr.includes('exceeds');

            const isTransientError =
              !isNonRetryable &&
              (lowerErr.includes('busy') ||
                lowerErr.includes('demand') ||
                lowerErr.includes('unavailable') ||
                lowerErr.includes('timeout') ||
                lowerErr.includes('exhausted') ||
                response.status === 429 ||
                response.status >= 500);

            if (isTransientError && attempt < MAX_RETRIES) {
              setRetryNotice(`Reconnecting to transcriber (Attempt ${attempt}/${MAX_RETRIES})...`);
              lastFetchError = new Error(errMessage);
              continue;
            }

            throw new Error(errMessage);
          }

          responseData = parsedJson;
          setRetryNotice(null);
          break;
        } catch (fetchErr: any) {
          lastFetchError = fetchErr;
          const isNetworkOrGlitch =
            fetchErr?.message?.includes('Failed to fetch') ||
            fetchErr?.message?.includes('NetworkError') ||
            fetchErr?.message?.includes('Starting Server') ||
            fetchErr?.name === 'TypeError';

          if (isNetworkOrGlitch && attempt < MAX_RETRIES) {
            setRetryNotice(`Connection interrupted, reconnecting (Attempt ${attempt}/${MAX_RETRIES})...`);
            continue;
          }

          throw fetchErr;
        }
      }

      if (!responseData?.project) {
        throw new Error(lastFetchError?.message || 'Failed to complete transcription after automatic engine retries.');
      }

      clearInterval(progressTimer);
      setCurrentStep(4);
      const project: KaraokeProject = responseData.project;

      if (duration > 0 && project.song) {
        project.song.duration = duration;
      }
      project.song.audioFileName = file.name;
      const resolvedLocalPath = getLocalFilePath(file);
      if (resolvedLocalPath) {
        project.song.audioFilePath = resolvedLocalPath;
      }
      if (project.song) {
        project.song.lyricFormat = lyricFormat;
        project.song.translationLanguage =
          project.song.translationLanguage ||
          (Array.isArray(project.song.lines) && project.song.lines.some((l) => Boolean((l.translation || '').trim()))
            ? 'English (US)'
            : '');
        const isRomaji = lyricFormat === 'romaji';

        if (Array.isArray(project.song.lines)) {
          project.song.lines = project.song.lines.map((l) => {
            const rawText = (l.text || (isRomaji ? l.romanization : l.japaneseText) || '').trim();
            return {
              ...l,
              text: rawText,
              romanization: l.romanization || (isRomaji ? rawText : ''),
              japaneseText: l.japaneseText || (isRomaji ? '' : rawText),
              translation: (l.translation || '').trim(),
              words: (l.words || []).map((w) => {
                const rawWordText = (w.text || (isRomaji ? w.romanization : w.japaneseText) || '').trim();
                return {
                  ...w,
                  text: rawWordText,
                  ruby: w.ruby || w.furigana || '',
                  furigana: w.furigana || w.ruby || '',
                  romanization: w.romanization || (isRomaji ? rawWordText : ''),
                  japaneseText: w.japaneseText || (isRomaji ? '' : rawWordText),
                  translation: '',
                };
              }),
            };
          });
        }
      }

      const hasSyncedAnchors =
        typeof responseData?.hasSyncedAnchors === 'boolean'
          ? responseData.hasSyncedAnchors
          : !responseData?.fallbackUsed;
      project.song.lines = alignDraftLinesToAudioWaveform(project.song.lines, audioBuffer, hasSyncedAnchors);
      project.song.lines = recalculateAndCalibrateTimings(project.song.lines, duration);
      project.song.lines = ensureCompleteLyricReadings(project.song.lines);

      onTranscriptionSuccess(project, file, audioBuffer);
      onClose();
    } catch (err: any) {
      console.error(err);
      setErrorMessage(err.message || 'Failed to transcribe song. Please ensure the audio format is valid.');
    } finally {
      if (progressTimer) clearInterval(progressTimer);
      if (etaTimer) clearInterval(etaTimer);
      setIsLoading(false);
      setRetryNotice(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="relative w-full max-w-2xl max-h-[92vh] flex flex-col bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden">
        {/* Header: Transcribe Song + Song Title & Artist beside it */}
        <div className="relative z-20 flex flex-col md:flex-row md:items-center justify-between gap-3 px-5 py-3.5 border-b border-zinc-800 bg-zinc-950/80 shrink-0">
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="p-2 bg-pink-500/10 text-pink-400 border border-pink-500/20 rounded-xl shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-white text-sm sm:text-base leading-tight">Transcribe Song</h3>
              <p className="text-[11px] text-zinc-400">
                Upload audio file or paste YouTube / Spotify link
              </p>
            </div>
          </div>

          {/* Song Title (Optional) & Artist / Singer (Optional) beside the title */}
          <div className="flex items-center gap-2 flex-1 md:max-w-md w-full">
            <div className="flex-1 min-w-0">
              <input
                type="text"
                value={songTitle}
                onChange={(e) => setSongTitle(e.target.value)}
                placeholder="Song Title (Optional)"
                disabled={isLoading || isModalCompletelyLocked}
                className="w-full bg-zinc-900/90 border border-zinc-800 focus:border-pink-500 rounded-xl px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none transition truncate disabled:opacity-50 disabled:cursor-not-allowed"
                title="Song Title (Optional)"
              />
            </div>
            <div className="flex-1 min-w-0">
              <input
                type="text"
                value={artist}
                onChange={(e) => setArtist(e.target.value)}
                placeholder="Artist / Singer (Optional)"
                disabled={isLoading || isModalCompletelyLocked}
                className="w-full bg-zinc-900/90 border border-zinc-800 focus:border-pink-500 rounded-xl px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:outline-none transition truncate disabled:opacity-50 disabled:cursor-not-allowed"
                title="Artist / Singer (Optional)"
              />
            </div>
            <div className="relative flex items-center shrink-0" ref={headerClosePopupRef}>
              <button
                type="button"
                onClick={() => handleRequestCloseModal('header')}
                disabled={isLoading}
                className={`p-1.5 rounded-lg transition shrink-0 cursor-pointer disabled:opacity-40 ${
                  confirmCloseTarget === 'header'
                    ? 'text-rose-300 bg-rose-950/60 ring-1 ring-rose-500/50'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
                }`}
                title="Close modal"
              >
                <X className="w-5 h-5" />
              </button>

              {confirmCloseTarget === 'header' && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 top-full mt-1.5 z-50 flex items-center gap-1 p-1 bg-zinc-950 border border-zinc-700 rounded-xl shadow-2xl"
                >
                  <div className="absolute right-2.5 bottom-full w-0 h-0 border-x-[4px] border-x-transparent border-b-[5px] border-b-zinc-700" />
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmCloseTarget(null);
                      onClose();
                    }}
                    title="Confirm close"
                    aria-label="Confirm close"
                    className="p-1.5 rounded-lg bg-zinc-900 hover:bg-emerald-950/60 text-emerald-400 hover:text-emerald-300 border border-zinc-700 hover:border-emerald-500/50 transition active:scale-90 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmCloseTarget(null)}
                    title="Cancel"
                    aria-label="Cancel"
                    className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 border border-zinc-700 transition active:scale-90 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4 overflow-y-auto flex-1">
          {errorMessage && (
            <div className="p-3 bg-red-950/50 border border-red-800 text-red-200 rounded-xl text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-400 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* Hidden Audio File Input */}
          <input
            ref={audioFileInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg,.aac"
            onChange={handleFileChange}
            className="hidden"
            disabled={isLoading || isSourceInputLocked}
          />

          {/* Sleek Drop File or Enter URL Bar (Matching Screenshot) */}
          <div className="space-y-2 relative">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!isSourceInputLocked && !isLoading) {
                  setIsDragOverDropBar(true);
                }
              }}
              onDragLeave={() => setIsDragOverDropBar(false)}
              onDrop={handleDrop}
              className={`rounded-2xl p-1.5 border transition-all ${
                isSourceInputLocked
                  ? 'bg-zinc-950/70 border-zinc-800/90'
                  : isDragOverDropBar
                    ? 'bg-pink-950/20 border-pink-500/70 ring-2 ring-pink-500/20'
                    : 'bg-zinc-950/95 border-zinc-800/90'
              }`}
            >
              <div className="flex items-center gap-2 rounded-xl border border-zinc-800/80 bg-zinc-950 px-3 py-1.5 focus-within:border-zinc-700 transition">
                {isSourceInputLocked && (
                  <span title="Reset for load new song" className="inline-flex shrink-0">
                    <Lock className="w-3.5 h-3.5 text-zinc-500" />
                  </span>
                )}
                <input
                  type="text"
                  value={linkInput}
                  onChange={(e) => {
                    if (isSourceInputLocked) return;
                    const nextUrl = e.target.value;
                    setLinkInput(nextUrl);
                    if (nextUrl.trim() && file) {
                      clearAudioFile();
                    }
                    if (hasManualEdits && !nextUrl.trim()) {
                      setHasManualEdits(false);
                    }
                    if (errorMessage) setErrorMessage(null);
                  }}
                  placeholder={
                    isSourceInputLocked
                      ? 'Reset for load new song'
                      : isDragOverDropBar
                        ? 'Drop audio file or link here...'
                        : 'Drop your file here or enter URL'
                  }
                  disabled={isLoading || isSourceInputLocked}
                  className="flex-1 bg-transparent text-xs sm:text-sm text-zinc-100 placeholder-zinc-500 focus:outline-none min-w-0 py-1 disabled:opacity-60 disabled:cursor-not-allowed"
                />

                {detectedLink && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-md border bg-emerald-500/15 border-emerald-500/30 text-emerald-300 shrink-0 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" />
                    {detectedLink.kind === 'spotify'
                      ? 'Spotify'
                      : detectedLink.isYouTubeMusic
                        ? 'YouTube Music'
                        : 'YouTube'}
                  </span>
                )}

                {linkInput && !isLoading && !isSourceInputLocked && (
                  <button
                    type="button"
                    onClick={clearLinkInput}
                    className="p-1 text-zinc-500 hover:text-zinc-200 rounded-md hover:bg-zinc-800/80 transition cursor-pointer shrink-0"
                    title="Clear URL"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}

                {/* Right Icon Buttons: (i) Info, Upload Audio File, & Reset */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowFormatInfo((prev) => !prev)}
                    className={`w-8 h-8 rounded-lg border flex items-center justify-center transition cursor-pointer ${
                      showFormatInfo
                        ? 'bg-zinc-800 border-pink-500/50 text-pink-300'
                        : 'bg-zinc-900/80 hover:bg-zinc-800 border-zinc-800 hover:border-zinc-700 text-zinc-300'
                    }`}
                    title="Supported audio formats & YouTube / Spotify URL info"
                  >
                    <Info className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => audioFileInputRef.current?.click()}
                    disabled={isLoading || isSourceInputLocked}
                    className="w-8 h-8 rounded-lg border border-zinc-800 hover:border-pink-500/50 bg-zinc-900/80 hover:bg-zinc-800 text-zinc-200 flex items-center justify-center transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    title={
                      isSourceInputLocked
                        ? 'Reset for load new song'
                        : 'Upload audio file (.mp3, .wav, .flac, .m4a, .ogg, .aac - Max 25 MB)'
                    }
                  >
                    {isSourceInputLocked ? (
                      <Lock className="w-3.5 h-3.5 text-zinc-500" />
                    ) : (
                      <Upload className="w-4 h-4" />
                    )}
                  </button>

                  {/* Reset button with Checkmark & Cancel confirmation popup */}
                  <div className="relative flex items-center" ref={resetPopupRef}>
                    <button
                      type="button"
                      onClick={() => setIsConfirmingReset((prev) => !prev)}
                      disabled={isLoading}
                      className={`w-8 h-8 rounded-lg border flex items-center justify-center transition cursor-pointer disabled:opacity-40 ${
                        isConfirmingReset || isSourceInputLocked
                          ? 'bg-rose-600/20 hover:bg-rose-600/30 border-rose-500/60 text-rose-300 shadow-sm'
                          : 'bg-zinc-900/80 hover:bg-zinc-800 border-zinc-800 hover:border-rose-500/50 text-zinc-300 hover:text-rose-300'
                      }`}
                      title="Reset for load new song"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>

                    {isConfirmingReset && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute right-0 top-full mt-1.5 z-40 flex items-center gap-1 p-1 bg-zinc-950 border border-zinc-700 rounded-xl shadow-2xl"
                      >
                        <div className="absolute right-2.5 bottom-full w-0 h-0 border-x-[4px] border-x-transparent border-b-[5px] border-b-zinc-700" />
                        <button
                          type="button"
                          onClick={handleConfirmFullReset}
                          title="Confirm Reset (Clear everything & unlock)"
                          className="p-1.5 rounded-lg bg-zinc-900 hover:bg-emerald-950/60 text-emerald-400 hover:text-emerald-300 border border-zinc-700 hover:border-emerald-500/50 transition active:scale-90 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsConfirmingReset(false)}
                          title="Cancel Reset"
                          className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 border border-zinc-700 transition active:scale-90 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Info Popover Box toggled by (i) icon */}
            {showFormatInfo && (
              <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 text-[11px] text-zinc-300 space-y-1.5 shadow-lg">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-white flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 text-pink-400" />
                    Supported Sources
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowFormatInfo(false)}
                    className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <p className="text-zinc-400">
                  <strong className="text-zinc-200">Audio Upload:</strong> Drag &amp; drop or click the upload icon for{' '}
                  <span className="font-mono text-pink-300">.mp3, .wav, .flac, .m4a, .ogg, .aac</span> (Max. 25 MB).
                </p>
                <p className="text-zinc-400">
                  <strong className="text-zinc-200">YouTube / Spotify Link:</strong> Paste a YouTube URL (
                  <span className="font-mono text-zinc-300">youtube.com / youtu.be</span>) or Spotify track URL (
                  <span className="font-mono text-emerald-300">open.spotify.com/track/...</span>) to preview and extract synced lyrics with or without AI.
                </p>
              </div>
            )}

            {/* Selected Audio File Card (when a local song file is chosen/dropped) */}
            {file && !isLinkMode && (
              <div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-emerald-500/40 bg-emerald-950/20">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="p-1.5 bg-emerald-500/20 text-emerald-400 rounded-lg shrink-0">
                    <CheckCircle2 className="w-4 h-4" />
                  </div>
                  <div className="text-left min-w-0">
                    <p className="text-xs font-semibold text-zinc-100 truncate">{file.name}</p>
                    <p className="text-[11px] text-zinc-400">
                      {(file.size / (1024 * 1024)).toFixed(2)} MB
                      {detectedDuration ? ` • Track Duration: ${formatSeconds(detectedDuration)}` : ''} • Ready — Reset for load new song
                    </p>
                  </div>
                </div>
                {!isSourceInputLocked && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => audioFileInputRef.current?.click()}
                      disabled={isLoading}
                      className="text-[11px] text-zinc-200 hover:text-white bg-zinc-800/90 hover:bg-zinc-700 px-2.5 py-1 rounded-lg transition cursor-pointer"
                    >
                      Change file
                    </button>
                    <button
                      type="button"
                      onClick={clearAudioFile}
                      disabled={isLoading}
                      className="p-1 text-zinc-400 hover:text-red-300 bg-zinc-800/60 hover:bg-zinc-800 rounded-lg transition cursor-pointer"
                      title="Remove file"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Loaded Project / File Card (when loaded from Load Project without YouTube/Spotify URL or local File handle) */}
            {!file &&
              !isLinkMode &&
              isModalCompletelyLocked &&
              (externalSongSummary?.fileName ||
                externalSongSummary?.title ||
                (externalSongSummary?.lines?.length || 0) > 0) && (
                <div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-emerald-500/40 bg-emerald-950/20">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-1.5 bg-emerald-500/20 text-emerald-400 rounded-lg shrink-0">
                      <CheckCircle2 className="w-4 h-4" />
                    </div>
                    <div className="text-left min-w-0">
                      <p className="text-xs font-semibold text-zinc-100 truncate">
                        {externalSongSummary?.fileName || externalSongSummary?.title || 'Loaded Project'}
                      </p>
                      <p className="text-[11px] text-zinc-400">
                        {(externalSongSummary?.lines?.length || 0) > 0
                          ? `${externalSongSummary?.lines?.length} lines`
                          : 'Project active'}
                        {detectedDuration ? ` • Track Duration: ${formatSeconds(detectedDuration)}` : ''} • Ready — Reset for load new song
                      </p>
                    </div>
                  </div>
                </div>
              )}

            {/* Live Compact YouTube Video Preview (when YouTube link detected) */}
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
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-red-500/15 border border-red-500/30 text-red-300">
                      {detectedLink.isYouTubeMusic ? 'YouTube Music' : 'YouTube Video'}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-zinc-100 truncate">
                    {ytOembedTitle || (detectedLink.isYouTubeMusic ? 'YouTube Music Track Ready' : 'YouTube Video Ready')}
                  </p>
                  <p className="text-[11px] font-mono text-zinc-400 truncate">
                    {ytOembedAuthor ? `${ytOembedAuthor} • ` : ''}{detectedLink.url}
                  </p>
                  {previewDuration > 0 && (
                    <p className="text-[10px] font-mono text-emerald-300">
                      Duration: {formatSeconds(previewDuration)}
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Live Compact Spotify Track Preview (when Spotify link detected) */}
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

          {/* Default Lyrics Format Selector */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="inline-flex flex-wrap items-center gap-2.5 px-3 py-1.5 bg-gradient-to-r from-pink-950/20 via-zinc-950/80 to-rose-950/20 border border-pink-500/30 rounded-xl">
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
                    disabled={isLoading || isModalCompletelyLocked}
                    className={`py-1 px-2.5 rounded-lg border text-[11px] font-bold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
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
                    disabled={isLoading || isModalCompletelyLocked}
                    className={`py-1 px-2.5 rounded-lg border text-[11px] font-bold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                      lyricFormat === 'nihongo'
                        ? 'bg-gradient-to-r from-pink-600 to-rose-600 text-white border-pink-400 shadow-sm shadow-pink-600/30'
                        : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-white hover:border-zinc-700'
                    }`}
                  >
                    <span className="font-['Noto_Sans_JP',sans-serif]">Japanese</span>
                  </button>
                </div>
              </div>

              <>
                <input
                  ref={transcriptFileInputRef}
                  type="file"
                  accept={THIRD_PARTY_IMPORT_ACCEPT}
                  className="hidden"
                  onChange={async (e) => {
                    const picked = e.target.files?.[0];
                    if (!picked) return;
                    try {
                      await applyImportedTranscriptFile(picked);
                    } finally {
                      e.target.value = '';
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => transcriptFileInputRef.current?.click()}
                  disabled={isLoading || isModalCompletelyLocked || (!isLinkMode && !file)}
                  title={
                    !isLinkMode && !file
                      ? 'Upload an audio file or enter a YouTube / Spotify URL first'
                      : 'Import 3rd-party transcript (.vtt, .srt, .lrc, .ass, .sbv, .ttml/.xml, .json/.json3, .csv/.tsv, .txt)'
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-800/90 hover:bg-zinc-700 border border-zinc-700 text-xs font-mono font-bold text-zinc-200 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                >
                  <Upload className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                  <span>Import Transcript</span>
                </button>
              </>
            </div>

            {/* Non-Link Mode (Initial Load & Audio File Upload): Hidden inline Reference Lyrics; show Transcribe (AI) & Manual Transcript buttons */}
            {!isLinkMode && (
              <div className="space-y-2">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="group relative flex w-full">
                    {/* Floating hover badge (only when enabled) */}
                    {file && !isModalCompletelyLocked && (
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
                    )}

                    <button
                      type="button"
                      disabled={isLoading || isModalCompletelyLocked || !file}
                      onClick={() => {
                        setErrorMessage(null);
                        setWikiLookupNotice(null);
                        setShowReferenceModal(true);
                      }}
                      title={
                        isModalCompletelyLocked
                          ? 'Reset for load new song'
                          : !file
                            ? 'Upload an audio file or enter a YouTube / Spotify URL first'
                            : 'Open Reference Lyrics popup & run AI audio transcription (limited daily AI quota)'
                      }
                      className="w-full py-2.5 px-3.5 rounded-xl border border-rose-400/35 bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-sm hover:shadow-md hover:shadow-pink-500/25 transition active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-pink-100 shrink-0" />
                      <span>Transcribe (AI)</span>
                      {lyricsGuide.split('\n').map((l) => l.trim()).filter(Boolean).length > 0 && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-black/30 text-pink-100 border border-white/15">
                          {lyricsGuide.split('\n').map((l) => l.trim()).filter(Boolean).length} ref
                        </span>
                      )}
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={isLoading || isModalCompletelyLocked || !file}
                    onClick={() => {
                      setErrorMessage(null);
                      setManualLyricsError(null);
                      setWikiLookupNotice(null);
                      setShowManualModal(true);
                    }}
                    title={
                      isModalCompletelyLocked
                        ? 'Reset for load new song'
                        : !file
                          ? 'Upload an audio file or enter a YouTube / Spotify URL first'
                          : 'Enter lyrics text manually without using AI (0% AI usage)'
                    }
                    className="py-2.5 px-3.5 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 hover:border-zinc-600 text-zinc-100 text-xs font-bold flex items-center justify-center gap-2 transition active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <FileText className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                    <span>Manual Transcript</span>
                    {manualLyricsDraft.split('\n').map((l) => l.trim()).filter(Boolean).length > 0 && (
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700">
                        {manualLyricsDraft.split('\n').map((l) => l.trim()).filter(Boolean).length} lines
                      </span>
                    )}
                  </button>
                </div>

                {detectedDuration && (
                  <div className="flex items-center justify-end text-[11px] text-zinc-400 px-1">
                    <span className="font-mono">
                      Song duration: <strong className="text-pink-300">{formatSeconds(detectedDuration)}</strong>
                    </span>
                  </div>
                )}
              </div>
            )}

            {/* Link Mode: Hidden inline Reference Lyrics; show 2 buttons (Transcript (AI) -> opens Reference popup, Transcript No AI -> runs directly) & Transcript Timestamps */}
            {isLinkMode && (
              <>
                <div className="flex flex-col sm:flex-row sm:items-stretch gap-2">
                  <div className="group relative flex w-full sm:w-auto sm:shrink-0">
                    {/* Floating hover badge */}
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
                      disabled={isLoading || autoFetchStatus === 'fetching' || !detectedLink || isModalCompletelyLocked}
                      onClick={() => {
                        if (!detectedLink) return;
                        setErrorMessage(null);
                        setWikiLookupNotice(null);
                        setShowReferenceModal(true);
                      }}
                      title="Open Reference Lyrics popup & extract transcript using AI (limited daily AI quota)"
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
                          {lyricsGuide.split('\n').map((l) => l.trim()).filter(Boolean).length > 0 && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-black/30 text-pink-100 border border-white/15">
                              {lyricsGuide.split('\n').map((l) => l.trim()).filter(Boolean).length} ref
                            </span>
                          )}
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex-1 min-w-0 flex items-center gap-1 rounded-xl border border-zinc-700 bg-zinc-900 p-1">
                    <button
                      type="button"
                      disabled={isLoading || autoFetchStatus === 'fetching' || !detectedLink || isModalCompletelyLocked}
                      onClick={() => {
                        if (!detectedLink) return;
                        runFetchTranscript(detectedLink, linkInput.trim(), lyricFormatRef.current, 'no-ai', true);
                      }}
                      title="Fetch existing YouTube captions or synced LRC lyrics directly without AI (0% AI usage)"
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

                {/* Manual Transcript button in Link Mode (same experience as upload audio file) */}
                <button
                  type="button"
                  disabled={isLoading || isModalCompletelyLocked}
                  onClick={() => {
                    setErrorMessage(null);
                    setManualLyricsError(null);
                    setWikiLookupNotice(null);
                    setShowManualModal(true);
                  }}
                  title={
                    isModalCompletelyLocked
                      ? 'Reset for load new song'
                      : 'Enter lyrics text manually without using AI (0% AI usage)'
                  }
                  className="w-full py-2 px-3 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 hover:border-zinc-600 text-zinc-100 text-xs font-bold flex items-center justify-center gap-2 transition active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <FileText className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                  <span>Manual Transcript</span>
                  {manualLyricsDraft.split('\n').map((l) => l.trim()).filter(Boolean).length > 0 && (
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700">
                      {manualLyricsDraft.split('\n').map((l) => l.trim()).filter(Boolean).length} lines
                    </span>
                  )}
                </button>
              </>
            )}

            {/* Transcript Timestamps Box (shown in Link Mode OR when imported/loaded transcript lines exist) */}
            {(isLinkMode || transcriptText.trim().length > 0) && (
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
                        <strong className="text-zinc-200">Transcript (No AI — 0% AI)</strong> above for YouTube or Spotify, paste timestamped lines (e.g.{' '}
                        <code className="text-pink-300">00:00:12.762 WOW WOW</code>), or import a <strong className="text-zinc-200">.VTT / .SRT / .LRC / .TXT</strong> file.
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
                            <p className="text-sky-200/90 leading-snug break-words">{extractorCooldown.message}</p>
                          </div>
                        </div>
                      )}

                      {!isModalCompletelyLocked && (
                        <div className="flex flex-wrap items-center justify-between gap-2 p-2 rounded-lg bg-zinc-900/90 border border-emerald-500/25">
                          <span className="text-[11px] text-zinc-300">
                            {wikiMatchForBanner?.hasColorCoding
                              ? `Wiki match ready (${wikiMatchForBanner.title || 'Hello! Project Wiki'})`
                              : 'Sync clean Hello! Project Wiki lyrics & member colors onto timings:'}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={isLoading || isFetchingWikiLyrics || !transcriptText.trim()}
                              onClick={handleSyncOfficialWikiFromImportedBanner}
                              title="Sync clean Hello! Project Wiki Fandom lyrics + member colors while keeping imported song timings"
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[10px] font-bold transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                wikiMatchForBanner?.hasColorCoding
                                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-900/40'
                                  : 'bg-emerald-950/70 hover:bg-emerald-800/80 border border-emerald-500/45 text-emerald-200'
                              }`}
                            >
                              {isFetchingWikiLyrics && wikiLinkModalTarget !== 'reference' && wikiLinkModalTarget !== 'manual' ? (
                                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                              ) : (
                                <Sparkles className="w-3 h-3 shrink-0" />
                              )}
                              <span>Sync Fandom Wiki Lyrics + Colors</span>
                            </button>
                            <button
                              type="button"
                              disabled={isLoading || isFetchingWikiLyrics || !transcriptText.trim()}
                              onClick={() => {
                                setWikiLinkError(null);
                                setWikiLinkModalTarget('transcript');
                              }}
                              title="Paste a Hello! Project Lyrics Wiki URL to sync lyrics + member colors onto these timings"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-zinc-800 hover:bg-zinc-700 border border-pink-500/35 text-[10px] font-bold text-pink-200 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <Link2 className="w-3 h-3 text-pink-400 shrink-0" />
                              <span>Input Wiki Link</span>
                            </button>
                          </div>
                        </div>
                      )}

                      {autoFetchNotice && (
                        <div className="p-2.5 rounded-lg bg-amber-950/30 border border-amber-500/30 text-[11px] text-amber-200 flex items-start justify-between gap-2 flex-wrap">
                          <div className="flex items-start gap-2 min-w-0 flex-1">
                            <AlertCircle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                            <span className="break-words">{autoFetchNotice}</span>
                          </div>
                          {detectedLink && autoFetchStatus === 'error' && !isModalCompletelyLocked && (
                            <button
                              type="button"
                              disabled={isLoading}
                              onClick={() =>
                                runFetchTranscript(detectedLink, linkInput.trim(), lyricFormatRef.current, 'ai', true)
                              }
                              className="shrink-0 px-2.5 py-1 rounded-md bg-rose-600/90 hover:bg-rose-500 text-white text-[10px] font-bold transition cursor-pointer disabled:opacity-40"
                            >
                              Retry AI
                            </button>
                          )}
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
                          disabled={isLoading || isModalCompletelyLocked}
                          placeholder={
                            detectedLink
                              ? autoFetchStatus === 'fetching'
                                ? activeFetchMode === 'ai'
                                  ? 'Analyzing track with AI (~15–45s)...'
                                  : 'Fetching synced lyrics / captions without AI...'
                                : 'Click "Transcript (AI)" or "Transcript (No AI)" above, or paste/import timestamps here...'
                              : 'Paste a YouTube or Spotify link above, or paste/import timestamped transcript lines...'
                          }
                          className={`relative w-full bg-transparent p-2.5 text-xs font-mono leading-relaxed placeholder:text-zinc-600 focus:outline-none overflow-y-scroll block disabled:opacity-60 disabled:cursor-not-allowed ${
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
            )}
          </div>

          {/* Loading Progress Display (Audio File AI mode) */}
          {isLoading && !isLinkMode && (
            <div className="p-3.5 bg-zinc-950/90 border border-pink-500/30 rounded-xl space-y-2.5 shadow-2xl ring-1 ring-pink-500/20">
              {retryNotice && (
                <div className="p-2.5 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-center gap-2 text-amber-300 text-xs animate-pulse">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" />
                  <span className="font-medium">{retryNotice}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium">
                <span className="text-pink-400 flex items-center gap-2 font-semibold">
                  <Loader2 className="w-4 h-4 animate-spin text-pink-400 shrink-0" />
                  <span>Transcribing &amp; Synchronizing...</span>
                </span>

                <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
                  <span className="text-[11px] font-mono text-zinc-400 px-2 py-1 rounded-lg bg-zinc-900 border border-zinc-800 shrink-0">
                    Step {currentStep + 1} of 5
                  </span>
                  <div className="flex items-center gap-2 bg-pink-500/10 border border-pink-500/30 text-pink-300 font-mono text-[11px] px-2.5 py-1 rounded-lg font-semibold shadow-sm shrink-0">
                    <Clock className="w-3.5 h-3.5 text-pink-400 animate-pulse shrink-0" />
                    <span>
                      ETA: ~{remainingSeconds > 1 ? formatSecondsPretty(remainingSeconds) : 'almost done...'}
                    </span>
                    <span className="text-zinc-600">•</span>
                    <span className="text-zinc-400 font-normal">
                      Elapsed: {formatSecondsPretty(elapsedSeconds)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-mono">
                  <span className="text-zinc-300 truncate max-w-xs sm:max-w-md">
                    {steps[currentStep]}
                  </span>
                  <span className="text-pink-400 font-bold ml-2 shrink-0">
                    {currentStep === 4 ? '98%' : `${progressPercent}%`}
                  </span>
                </div>
                <div className="w-full bg-zinc-800/90 h-2 rounded-full overflow-hidden p-0.5 border border-zinc-700/60">
                  <div
                    className="bg-gradient-to-r from-pink-500 via-rose-500 to-amber-400 h-full rounded-full transition-all duration-300 shadow-sm shadow-pink-500/50"
                    style={{ width: `${currentStep === 4 ? 98 : progressPercent}%` }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Loading Status (Link Mode) */}
          {isLoading && isLinkMode && (
            <div className="p-3 bg-zinc-950 border border-pink-500/30 rounded-xl flex items-center gap-2.5 text-xs text-pink-200">
              <Loader2 className="w-4 h-4 animate-spin text-pink-400 shrink-0" />
              <span>Extracting &amp; aligning all lyric lines and timestamps (may take ~15–45s for AI analysis)...</span>
            </div>
          )}

          {/* Footer Actions */}
          <div className="flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-zinc-800">
            <div className="relative flex items-center" ref={footerCancelPopupRef}>
              <button
                type="button"
                onClick={() => handleRequestCloseModal('footer')}
                disabled={isLoading}
                className={`px-4 py-2 text-xs font-semibold rounded-xl transition cursor-pointer disabled:opacity-40 ${
                  confirmCloseTarget === 'footer'
                    ? 'text-rose-300 bg-rose-950/60 ring-1 ring-rose-500/50'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800'
                }`}
              >
                Cancel
              </button>

              {confirmCloseTarget === 'footer' && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute right-0 bottom-full mb-1.5 z-50 flex items-center gap-1 p-1 bg-zinc-950 border border-zinc-700 rounded-xl shadow-2xl"
                >
                  <div className="absolute right-4 top-full w-0 h-0 border-x-[4px] border-x-transparent border-t-[5px] border-t-zinc-700" />
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmCloseTarget(null);
                      onClose();
                    }}
                    title="Confirm close"
                    aria-label="Confirm close"
                    className="p-1.5 rounded-lg bg-zinc-900 hover:bg-emerald-950/60 text-emerald-400 hover:text-emerald-300 border border-zinc-700 hover:border-emerald-500/50 transition active:scale-90 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmCloseTarget(null)}
                    title="Cancel"
                    aria-label="Cancel"
                    className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 border border-zinc-700 transition active:scale-90 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {(isLinkMode || (Boolean(file) && transcriptText.trim().length > 0)) && (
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
                  disabled={isLoading || (!detectedLink && !file) || isModalCompletelyLocked || !transcriptText.trim()}
                  title={
                    isModalCompletelyLocked
                      ? 'Reset for load new song'
                      : !transcriptText.trim()
                        ? 'Transcript Timestamps must be filled before loading'
                        : 'Load transcript into Transcriber Editor'
                  }
                  className={`px-5 py-2.5 text-xs font-bold text-white bg-gradient-to-r from-red-600 via-rose-600 to-pink-600 hover:from-red-500 hover:to-pink-500 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-lg shadow-red-950/30 flex items-center gap-2 transition cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-pink-300 ${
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
                      ) : detectedLink?.kind === 'youtube' ? (
                        <Link2 className="w-4 h-4" />
                      ) : (
                        <FileText className="w-4 h-4" />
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
            )}
          </div>
        </form>

        {/* Sub-Popup 1: Reference Lyrics Popup (when user clicks Transcribe (AI)) */}
        {showReferenceModal && (
          <div
            className="fixed inset-0 z-[65] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md"
            onClick={() => !isLoading && setShowReferenceModal(false)}
          >
            <div
              className="relative w-full max-w-2xl max-h-[88vh] flex flex-col bg-zinc-900 border border-pink-500/40 rounded-2xl shadow-2xl shadow-pink-950/40 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800 bg-zinc-950/90 shrink-0 gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="p-2 rounded-xl bg-pink-500/15 border border-pink-500/30 text-pink-400 shrink-0">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-sm font-bold text-white leading-tight">
                        Transcribe (AI)
                      </h4>
                      <button
                        type="button"
                        onClick={() => setShowDisclaimer(true)}
                        className="px-2.5 py-1 text-[11px] font-bold text-amber-400 hover:text-amber-300 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/35 hover:border-amber-500/55 rounded-lg flex items-center gap-1 transition shadow-sm active:scale-95 cursor-pointer"
                        title="View Transcriber AI Disclaimer"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span>DISCLAIMER</span>
                      </button>
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      Please enter accurate reference lyrics so AI can match and align every line properly.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowReferenceModal(false)}
                  disabled={isLoading}
                  className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition cursor-pointer disabled:opacity-40 shrink-0"
                  title="Close popup"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-3.5 overflow-y-auto flex-1">
                {isLinkMode && detectedLink ? (
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-emerald-500/35 bg-emerald-950/20">
                    <div className="flex items-center gap-2 min-w-0">
                      {detectedLink.kind === 'spotify' ? (
                        <Music className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <Youtube className="w-4 h-4 text-red-400 shrink-0" />
                      )}
                      <span className="text-xs text-zinc-100 font-medium truncate">
                        {detectedLink.kind === 'spotify'
                          ? (spotifyPreview?.title ? `${spotifyPreview.title}${spotifyPreview.artist ? ` — ${spotifyPreview.artist}` : ''}` : 'Spotify Track Ready')
                          : (ytOembedTitle || 'YouTube Video Ready')}
                      </span>
                    </div>
                    {(spotifyPreview?.duration || previewDuration) > 0 && (
                      <span className="text-[11px] font-mono text-emerald-300 shrink-0">
                        {formatSeconds(spotifyPreview?.duration || previewDuration)}
                      </span>
                    )}
                  </div>
                ) : file ? (
                  <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-emerald-500/35 bg-emerald-950/20">
                    <div className="flex items-center gap-2 min-w-0">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span className="text-xs text-zinc-100 font-medium truncate">{file.name}</span>
                    </div>
                    {detectedDuration ? (
                      <span className="text-[11px] font-mono text-emerald-300 shrink-0">
                        {formatSeconds(detectedDuration)}
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-3 p-3 rounded-xl border border-amber-500/35 bg-amber-950/20">
                    <div className="flex items-start gap-2 min-w-0">
                      <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <p className="text-[11px] text-amber-200 leading-snug">
                        No audio file selected yet. Upload an audio file to run AI transcription, or save your reference lyrics first.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => audioFileInputRef.current?.click()}
                      className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-[11px] font-bold shrink-0 cursor-pointer transition"
                    >
                      Select Audio
                    </button>
                  </div>
                )}

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <label className="block text-xs font-bold text-zinc-200 leading-tight">
                      Reference Lyrics &quot;{lyricFormat === 'romaji' ? 'Romaji' : 'Japanese'}&quot;
                      <br />
                      <span className="text-zinc-400 font-semibold">(required for AI)</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => (onOpenAiConfig ? onOpenAiConfig() : setShowAiConfigModal(true))}
                      className="px-3.5 py-2 text-xs font-bold text-amber-200 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/45 rounded-xl flex items-center gap-2 transition active:scale-95 shadow-sm cursor-pointer shrink-0"
                      title="Configure AI API Keys & Offline Whisper"
                    >
                      <KeyRound className="w-4 h-4 text-amber-400" />
                      <span>API Key</span>
                    </button>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleFetchFromHelloProWiki('reference')}
                        disabled={isLoading || isFetchingWikiLyrics}
                        title="Search & auto-fill clean lyrics from Hello! Project Lyrics Wiki (helloprolyrics.fandom.com)"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-800 hover:bg-zinc-700 border border-pink-500/35 text-[10px] font-bold text-pink-200 transition cursor-pointer disabled:opacity-40"
                      >
                        {isFetchingWikiLyrics ? (
                          <Loader2 className="w-3 h-3 animate-spin text-pink-400" />
                        ) : (
                          <Search className="w-3 h-3 text-pink-400" />
                        )}
                        <span>Fetch Hello! Pro Wiki</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setWikiLinkError(null);
                          setWikiLinkModalTarget('reference');
                        }}
                        disabled={isLoading || isFetchingWikiLyrics}
                        title="Enter a Hello! Project Lyrics Wiki URL (helloprolyrics.fandom.com/wiki/...)"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-800 hover:bg-zinc-700 border border-pink-500/35 text-[10px] font-bold text-pink-200 transition cursor-pointer disabled:opacity-40"
                      >
                        <Link2 className="w-3 h-3 text-pink-400" />
                        <span>Input Link Hello! Pro Wiki</span>
                      </button>
                    </div>
                  </div>
                  {renderWikiLookupNotice()}
                  <div className="relative bg-zinc-950 border border-zinc-800 focus-within:border-pink-500 rounded-xl overflow-hidden">
                    {refWikiColorState?.hasColorCoding && lyricsGuide.length > 0 && (
                      <div
                        ref={refOverlayRef}
                        aria-hidden="true"
                        className="absolute inset-0 p-3 text-xs font-mono leading-relaxed whitespace-pre-wrap break-words pointer-events-none overflow-y-scroll select-none"
                      >
                        {renderWikiColoredOverlayContent(lyricsGuide, refWikiColorState)}
                      </div>
                    )}
                    <textarea
                      value={lyricsGuide}
                      onChange={(e) => {
                        const val = e.target.value;
                        setLyricsGuide(val);
                        if (!val.trim()) setRefWikiColorState(null);
                      }}
                      onScroll={(e) => {
                        if (refOverlayRef.current) {
                          refOverlayRef.current.scrollTop = e.currentTarget.scrollTop;
                          refOverlayRef.current.scrollLeft = e.currentTarget.scrollLeft;
                        }
                      }}
                      placeholder={`Paste the complete, accurate lyrics for this song here (required)...\nPlease ensure the lyric text matches the song so AI can synchronize it accurately. Website tags, [Verse]/[Chorus] labels, timestamps, and singer names are auto-cleaned.`}
                      rows={7}
                      disabled={isLoading}
                      autoFocus
                      className={`relative w-full min-h-[160px] bg-transparent p-3 text-xs placeholder-zinc-600 focus:outline-none font-mono resize-y leading-relaxed overflow-y-scroll block ${
                        refWikiColorState?.hasColorCoding && lyricsGuide.length > 0
                          ? 'text-transparent caret-white selection:bg-pink-500/35'
                          : 'text-zinc-100'
                      }`}
                    />
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-1.5 px-0.5">
                    {lyricsGuide.trim().length > 0
                      ? 'Reference ready: website tags, [Verse]/[Chorus], & singer/member names are automatically cleaned, and AI matches your cleaned lyrics 100%.'
                      : 'Please enter accurate reference lyrics above (or click Fetch Hello! Pro Wiki) so AI can match your song properly.'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-3.5 border-t border-zinc-800 bg-zinc-950/70 shrink-0">
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setShowReferenceModal(false)}
                    disabled={isLoading}
                    className="px-4 py-2 text-xs font-semibold text-zinc-400 hover:text-white rounded-xl hover:bg-zinc-800 transition cursor-pointer"
                  >
                    Cancel
                  </button>
                  {isLinkMode && detectedLink ? (
                    <button
                      type="button"
                      disabled={isLoading || autoFetchStatus === 'fetching' || !lyricsGuide.trim()}
                      title={
                        !lyricsGuide.trim()
                          ? 'Please enter reference lyrics first'
                          : 'Start AI transcript matching using your reference lyrics'
                      }
                      onClick={() => {
                        setShowReferenceModal(false);
                        runFetchTranscript(detectedLink, linkInput.trim(), lyricFormatRef.current, 'ai', true);
                      }}
                      className="px-5 py-2 text-xs font-bold text-white bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 rounded-xl shadow-lg shadow-pink-500/20 flex items-center gap-2 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Start Transcript (AI)</span>
                    </button>
                  ) : file ? (
                    <button
                      type="button"
                      disabled={isLoading || !lyricsGuide.trim()}
                      title={
                        !lyricsGuide.trim()
                          ? 'Please enter reference lyrics first'
                          : 'Start AI audio transcription using your reference lyrics'
                      }
                      onClick={() => {
                        setShowReferenceModal(false);
                        startAudioAiTranscription();
                      }}
                      className="px-5 py-2 text-xs font-bold text-white bg-gradient-to-r from-pink-500 to-rose-600 hover:from-pink-600 hover:to-rose-700 rounded-xl shadow-lg shadow-pink-500/20 flex items-center gap-2 transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Start Automatic Transcription</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowReferenceModal(false)}
                      className="px-5 py-2 text-xs font-bold text-white bg-gradient-to-r from-pink-500 to-rose-600 hover:from-pink-600 hover:to-rose-700 rounded-xl shadow-lg shadow-pink-500/20 transition cursor-pointer"
                    >
                      Save Reference
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Sub-Popup 2: Manual Transcript Popup (enter lyrics text manually without AI) */}
        {showManualModal && (
          <div
            className="fixed inset-0 z-[65] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md"
            onClick={() => setShowManualModal(false)}
          >
            <div
              className="relative w-full max-w-lg max-h-[88vh] flex flex-col bg-zinc-900 border border-zinc-700 rounded-2xl shadow-2xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800 bg-zinc-950/90 shrink-0">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-zinc-800 border border-zinc-700 text-pink-400">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-white leading-tight">
                      Manual Transcript
                    </h4>
                    <p className="text-[11px] text-zinc-400">
                      Enter lyric text manually to sync in Transcriber Editor (0% AI)
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowManualModal(false)}
                  className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition cursor-pointer"
                  title="Close popup"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-3.5 overflow-y-auto flex-1">
                {manualLyricsError && (
                  <div className="p-2.5 bg-red-950/50 border border-red-800 text-red-200 rounded-xl text-xs flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 text-red-400 mt-0.5" />
                    <span>{manualLyricsError}</span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-zinc-950/80 border border-zinc-800">
                  <div className="flex items-center gap-2 min-w-0">
                    {isLinkMode && detectedLink?.kind === 'youtube' ? (
                      <Youtube className="w-3.5 h-3.5 text-red-400 shrink-0" />
                    ) : (
                      <Music className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    )}
                    <span className="text-[11px] text-zinc-300 truncate">
                      {file
                        ? `${file.name}${detectedDuration ? ` • ${formatSeconds(detectedDuration)}` : ''}`
                        : isLinkMode && detectedLink
                          ? `${
                              detectedLink.kind === 'spotify'
                                ? spotifyPreview?.title
                                  ? `${spotifyPreview.title}${spotifyPreview.artist ? ` — ${spotifyPreview.artist}` : ''}`
                                  : 'Spotify Track Ready'
                                : ytOembedTitle || 'YouTube Video Ready'
                            }${(spotifyPreview?.duration || previewDuration) > 0 ? ` • ${formatSeconds(spotifyPreview?.duration || previewDuration)}` : ''}`
                          : 'No audio attached (optional)'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleFetchFromHelloProWiki('manual')}
                      disabled={isFetchingWikiLyrics}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-pink-500/35 text-[10px] font-bold text-pink-200 cursor-pointer transition disabled:opacity-40"
                      title="Fetch clean lyrics from Hello! Project Lyrics Wiki (helloprolyrics.fandom.com)"
                    >
                      {isFetchingWikiLyrics ? (
                        <Loader2 className="w-3 h-3 animate-spin text-pink-400" />
                      ) : (
                        <Search className="w-3 h-3 text-pink-400" />
                      )}
                      <span>Fetch Hello! Pro Wiki</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setWikiLinkError(null);
                        setWikiLinkModalTarget('manual');
                      }}
                      disabled={isFetchingWikiLyrics}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-pink-500/35 text-[10px] font-bold text-pink-200 cursor-pointer transition disabled:opacity-40"
                      title="Enter a Hello! Project Lyrics Wiki URL (helloprolyrics.fandom.com/wiki/...)"
                    >
                      <Link2 className="w-3 h-3 text-pink-400" />
                      <span>Input Link Hello! Pro Wiki</span>
                    </button>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-bold text-zinc-200">
                      Lyrics Text ({lyricFormat === 'romaji' ? 'Romaji' : 'Japanese'})
                    </label>
                    <div className="flex items-center gap-1.5">
                      {manualLyricsDraft.split('\n').map((l) => l.trim()).filter(Boolean).length > 0 && (
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-pink-500/15 border border-pink-500/30 text-pink-300 font-semibold flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3 text-pink-400" />
                          {manualLyricsDraft.split('\n').map((l) => l.trim()).filter(Boolean).length} lines
                        </span>
                      )}
                    </div>
                  </div>
                  {renderWikiLookupNotice()}
                  <div className="relative bg-zinc-950 border border-zinc-800 focus-within:border-pink-500 rounded-xl overflow-hidden">
                    {manualWikiColorState?.hasColorCoding && manualLyricsDraft.length > 0 && (
                      <div
                        ref={manualOverlayRef}
                        aria-hidden="true"
                        className="absolute inset-0 p-3 text-xs font-mono leading-relaxed whitespace-pre-wrap break-words pointer-events-none overflow-y-scroll select-none"
                      >
                        {renderWikiColoredOverlayContent(manualLyricsDraft, manualWikiColorState)}
                      </div>
                    )}
                    <textarea
                      value={manualLyricsDraft}
                      onChange={(e) => {
                        const val = e.target.value;
                        setManualLyricsDraft(val);
                        if (!val.trim()) setManualWikiColorState(null);
                        if (manualLyricsError) setManualLyricsError(null);
                      }}
                      onScroll={(e) => {
                        if (manualOverlayRef.current) {
                          manualOverlayRef.current.scrollTop = e.currentTarget.scrollTop;
                          manualOverlayRef.current.scrollLeft = e.currentTarget.scrollLeft;
                        }
                      }}
                      placeholder={`Paste or type your song lyrics here (1 line per lyric phrase)...\n\nTip: Plain lyrics or .SRT / .LRC timestamps are supported.`}
                      rows={8}
                      autoFocus
                      className={`relative w-full min-h-[185px] bg-transparent p-3 text-xs placeholder-zinc-600 focus:outline-none font-mono resize-y leading-relaxed overflow-y-scroll block ${
                        manualWikiColorState?.hasColorCoding && manualLyricsDraft.length > 0
                          ? 'text-transparent caret-white selection:bg-pink-500/35'
                          : 'text-zinc-100'
                      }`}
                    />
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-1.5 px-0.5">
                    Loads your lyrics into Transcriber Editor immediately without AI so you can fine-tune timings on the waveform.
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-zinc-800 bg-zinc-950/70 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowManualModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-zinc-400 hover:text-white rounded-xl hover:bg-zinc-800 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleManualTranscriptSubmit()}
                  disabled={!manualLyricsDraft.trim()}
                  className="px-5 py-2 text-xs font-bold text-white bg-gradient-to-r from-pink-500 to-rose-600 hover:from-pink-600 hover:to-rose-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-xl shadow-lg shadow-pink-500/20 flex items-center gap-2 transition cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Load Manual Transcript</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Disclaimer Popup Modal */}
        {showDisclaimer && (
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md"
            onClick={() => setShowDisclaimer(false)}
          >
            <div
              className="relative w-full max-w-lg bg-gradient-to-b from-zinc-900 via-zinc-950 to-black border border-amber-500/40 rounded-2xl p-5 sm:p-6 shadow-2xl shadow-amber-950/50 space-y-4 overflow-hidden before:absolute before:inset-x-0 before:top-0 before:h-[2px] before:bg-gradient-to-r before:from-transparent before:via-amber-400 before:to-transparent"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between pb-3 border-b border-zinc-800/90">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 shadow-sm">
                    <AlertTriangle className="w-5 h-5 text-amber-400" />
                  </div>
                  <div>
                    <h4 className="text-sm sm:text-base font-extrabold text-white tracking-wide flex items-center gap-2">
                      DISCLAIMER
                      <span className="text-[10px] uppercase font-mono px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30">
                        Important
                      </span>
                    </h4>
                    <p className="text-[11px] text-zinc-400">
                      Transcriber AI Usage Guidelines &amp; Limitations
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDisclaimer(false)}
                  className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800/80 transition cursor-pointer"
                  title="Close disclaimer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex items-start gap-3 p-3 rounded-xl bg-zinc-900/70 border border-zinc-800/80 hover:border-amber-500/30 transition">
                  <span className="flex items-center justify-center w-5 h-5 rounded-full bg-amber-500/20 text-amber-400 text-xs font-bold shrink-0 mt-0.5 border border-amber-500/30">
                    !
                  </span>
                  <p className="text-zinc-200 leading-relaxed">
                    <mark className="bg-yellow-300/95 text-zinc-950 font-bold px-1.5 py-0.5 rounded-[3px] box-decoration-clone shadow-sm">
                      An API Key input is required to run AI features (Local AI is recommended)
                    </mark>
                    . To keep the application fast, it does not scan your entire hard drive automatically—please kindly move or copy your Whisper files into the{' '}
                    <span className="font-mono text-amber-300">whisper\</span> folder next to the .exe, or run your local server and enter its URL via the{' '}
                    <span className="font-semibold text-zinc-100">Edit URL</span> button.
                  </p>
                </div>

                <div className="flex items-start gap-3 p-3 rounded-xl bg-zinc-900/70 border border-zinc-800/80 hover:border-amber-500/30 transition">
                  <span className="flex items-center justify-center w-5 h-5 rounded-full bg-amber-500/20 text-amber-400 text-xs font-bold shrink-0 mt-0.5 border border-amber-500/30">
                    !
                  </span>
                  <p className="text-zinc-200 leading-relaxed">
                    <mark className="bg-yellow-300/95 text-zinc-950 font-bold px-1.5 py-0.5 rounded-[3px] box-decoration-clone shadow-sm">
                      Daily usage of Transcriber AI is limited
                    </mark>{' '}
                    because available AI processing tokens are strictly capped each day. Please use it thoughtfully.
                  </p>
                </div>

                <div className="flex items-start gap-3 p-3 rounded-xl bg-zinc-900/70 border border-zinc-800/80 hover:border-amber-500/30 transition">
                  <span className="flex items-center justify-center w-5 h-5 rounded-full bg-amber-500/20 text-amber-400 text-xs font-bold shrink-0 mt-0.5 border border-amber-500/30">
                    !
                  </span>
                  <p className="text-zinc-200 leading-relaxed">
                    <mark className="bg-yellow-300/95 text-zinc-950 font-bold px-1.5 py-0.5 rounded-[3px] box-decoration-clone shadow-sm">
                      Transcription results are not 100% accurate
                    </mark>
                    . We kindly recommend reviewing and fine-tuning the lyrics and timings in the Transcriber Editor.
                  </p>
                </div>

                <div className="flex items-start gap-3 p-3 rounded-xl bg-zinc-900/70 border border-zinc-800/80 hover:border-amber-500/30 transition">
                  <span className="flex items-center justify-center w-5 h-5 rounded-full bg-amber-500/20 text-amber-400 text-xs font-bold shrink-0 mt-0.5 border border-amber-500/30">
                    !
                  </span>
                  <p className="text-zinc-200 leading-relaxed">
                    <mark className="bg-yellow-300/95 text-zinc-950 font-bold px-1.5 py-0.5 rounded-[3px] box-decoration-clone shadow-sm">
                      This feature is not recommended for fast-paced or high-tempo songs
                    </mark>
                    , as rapid vocals may reduce word-level synchronization accuracy.
                  </p>
                </div>

                <div className="flex items-start gap-3 p-3 rounded-xl bg-zinc-900/70 border border-zinc-800/80 hover:border-amber-500/30 transition">
                  <span className="flex items-center justify-center w-5 h-5 rounded-full bg-amber-500/20 text-amber-400 text-xs font-bold shrink-0 mt-0.5 border border-amber-500/30">
                    !
                  </span>
                  <p className="text-zinc-200 leading-relaxed">
                    <mark className="bg-yellow-300/95 text-zinc-950 font-bold px-1.5 py-0.5 rounded-[3px] box-decoration-clone shadow-sm">
                      Please keep in mind
                    </mark>{' '}
                    that this is only an assistive tool to speed up your workflow and should not be relied upon completely.
                  </p>
                </div>
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowDisclaimer(false)}
                  className="w-full sm:w-auto px-5 py-2 text-xs font-bold text-zinc-950 bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 rounded-xl transition shadow-lg shadow-amber-950/40 active:scale-95 cursor-pointer"
                >
                  I Understand
                </button>
              </div>
            </div>
          </div>
        )}
        {/* Sub-Popup 3: Input Hello! Pro Wiki Link Popup */}
        {wikiLinkModalTarget && (
          <div
            className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
            onClick={() => !isFetchingWikiLyrics && setWikiLinkModalTarget(null)}
          >
            <div
              className="relative w-full max-w-md bg-zinc-900 border border-pink-500/40 rounded-2xl shadow-2xl shadow-pink-950/40 overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800 bg-zinc-950/90">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="p-2 rounded-xl bg-pink-500/15 border border-pink-500/30 text-pink-400 shrink-0">
                    <Link2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-white leading-tight truncate">
                      Input Hello! Pro Wiki Link
                    </h4>
                    <p className="text-[11px] text-zinc-400 truncate">
                      Paste a helloprolyrics.fandom.com page link to fetch lyrics
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setWikiLinkModalTarget(null)}
                  disabled={isFetchingWikiLyrics}
                  className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition cursor-pointer disabled:opacity-40"
                  title="Close popup"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-3">
                <div>
                  <label className="block text-xs font-bold text-zinc-200 mb-1.5">
                    Hello! Pro Wiki URL
                  </label>
                  <div className="flex items-center gap-2 bg-zinc-950 border border-zinc-800 focus-within:border-pink-500 rounded-xl px-3 py-2 transition">
                    <Link2 className="w-3.5 h-3.5 text-pink-400 shrink-0" />
                    <input
                      type="url"
                      value={wikiLinkInput}
                      onChange={(e) => {
                        setWikiLinkInput(e.target.value);
                        if (wikiLinkError) setWikiLinkError(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (!isFetchingWikiLyrics && wikiLinkInput.trim()) {
                            void handleFetchFromHelloProWiki(wikiLinkModalTarget, wikiLinkInput);
                          }
                        }
                      }}
                      placeholder="https://helloprolyrics.fandom.com/wiki/..."
                      disabled={isFetchingWikiLyrics}
                      autoFocus
                      className="flex-1 bg-transparent text-xs text-zinc-100 placeholder-zinc-600 focus:outline-none min-w-0"
                    />
                    {wikiLinkInput && !isFetchingWikiLyrics && (
                      <button
                        type="button"
                        onClick={() => {
                          setWikiLinkInput('');
                          setWikiLinkError(null);
                        }}
                        className="p-0.5 text-zinc-500 hover:text-zinc-200 rounded cursor-pointer"
                        title="Clear URL"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {wikiLinkError && (
                  <div className="p-2.5 bg-red-950/50 border border-red-800 text-red-200 rounded-xl text-[11px] flex items-start gap-2">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 text-red-400 mt-0.5" />
                    <span>{wikiLinkError}</span>
                  </div>
                )}

                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  Fetches clean <strong className="text-zinc-200">{lyricFormat === 'romaji' ? 'Romaji' : 'Japanese'}</strong> lyrics, song title, artist name, and member color codes directly from the wiki page you enter.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t border-zinc-800 bg-zinc-950/70">
                <button
                  type="button"
                  onClick={() => setWikiLinkModalTarget(null)}
                  disabled={isFetchingWikiLyrics}
                  className="px-4 py-2 text-xs font-semibold text-zinc-400 hover:text-white rounded-xl hover:bg-zinc-800 transition cursor-pointer disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleFetchFromHelloProWiki(wikiLinkModalTarget, wikiLinkInput)}
                  disabled={isFetchingWikiLyrics || !wikiLinkInput.trim()}
                  className="px-4 py-2 text-xs font-bold text-white bg-gradient-to-r from-rose-600 to-pink-600 hover:from-rose-500 hover:to-pink-500 disabled:opacity-40 disabled:cursor-not-allowed rounded-xl shadow-lg shadow-pink-500/20 flex items-center gap-1.5 transition cursor-pointer"
                >
                  {isFetchingWikiLyrics ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Fetching...</span>
                    </>
                  ) : (
                    <>
                      <Search className="w-3.5 h-3.5" />
                      <span>Fetch Lyrics</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <ExtractorStatusModal
        isOpen={showExtractorStatusModal}
        onClose={() => setShowExtractorStatusModal(false)}
        status={extractorCooldown}
        nowMs={cooldownNow}
        isRefreshing={isRefreshingExtractorStatus}
        onRefresh={refreshExtractorStatus}
      />

      {showAiConfigModal && (
        <Suspense fallback={null}>
          <AiConfigModal
            isOpen={showAiConfigModal}
            onClose={() => setShowAiConfigModal(false)}
          />
        </Suspense>
      )}
    </div>
  );
};
