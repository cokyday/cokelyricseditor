import { KaraokeLine, KaraokeProject, KaraokeWord } from '../types/karaoke';
import {
  segmentJapaneseText,
  offlineTranslateWord,
  ensureCompleteLyricReadings,
  classifyLineTokensEnglishVsRomaji,
  joinJapaneseTokensSmart,
  distributeMoraWordTimings,
  estimateVocalMoraCount,
} from './offlineJapaneseTranslator';

export interface ParsedLrcLine {
  startTime: number;
  endTime: number;
  text: string;
  wordTimings?: { text: string; startTime: number; endTime: number }[];
}

export interface ParsedLrcMetadata {
  title?: string;
  artist?: string;
  album?: string;
  length?: number;
  offsetMs?: number;
}

export interface ParsedLrcResult {
  metadata: ParsedLrcMetadata;
  lines: ParsedLrcLine[];
}

/**
 * Parses an LRC timestamp string "[mm:ss.xx]" or "<mm:ss.xx>" into seconds (floating point).
 */
export function parseLrcTimestamp(tag: string): number {
  if (!tag) return 0;
  // Match mm:ss.xx or mm:ss.xxx or mm:ss
  const match = tag.match(/(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?/);
  if (!match) return 0;

  const minutes = parseInt(match[1], 10);
  const seconds = parseInt(match[2], 10);
  let millis = 0;
  if (match[3]) {
    const rawMillis = match[3];
    if (rawMillis.length === 1) millis = parseInt(rawMillis, 10) * 100;
    else if (rawMillis.length === 2) millis = parseInt(rawMillis, 10) * 10;
    else millis = parseInt(rawMillis.slice(0, 3), 10);
  }

  return Number((minutes * 60 + seconds + millis / 1000).toFixed(2));
}

/**
 * Checks if a string contains LRC format timestamps like [01:23.45].
 */
export function isLrcContent(content: string): boolean {
  if (!content || typeof content !== 'string') return false;
  return /\[\s*\d{1,3}:\d{2}(?:[.:]\d{1,3})?\s*\]/.test(content);
}

/**
 * Parses raw LRC string content into structured metadata and timed lines.
 * Supports:
 * - Metadata tags: [ti:Title], [ar:Artist], [al:Album], [length:03:45], [offset:+200]
 * - Multi-timestamp lines: [00:12.00][00:24.00] Repeat chorus
 * - Enhanced word-level LRC tags: [00:12.00] <00:12.00> Word1 <00:12.50> Word2 <00:13.20>
 */
export function parseLrc(content: string): ParsedLrcResult {
  const metadata: ParsedLrcMetadata = {};
  const rawLines: { startTime: number; text: string; wordTimings?: { text: string; startTime: number; endTime: number }[] }[] = [];

  if (!content || typeof content !== 'string') {
    return { metadata, lines: [] };
  }

  const normalized = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  let offsetSec = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    // Check for metadata tags e.g. [ti:Lemon], [ar:Kenshi Yonezu], [offset:200]
    const metaMatch = trimmed.match(/^\[(ti|ar|al|by|offset|length):([^\]]+)\]/i);
    if (metaMatch) {
      const key = metaMatch[1].toLowerCase();
      const val = metaMatch[2].trim();
      if (key === 'ti') metadata.title = val;
      else if (key === 'ar') metadata.artist = val;
      else if (key === 'al') metadata.album = val;
      else if (key === 'offset') {
        const offsetVal = parseInt(val, 10);
        if (!isNaN(offsetVal)) {
          offsetSec = offsetVal / 1000;
          metadata.offsetMs = offsetVal;
        }
      } else if (key === 'length') {
        const lenSec = parseLrcTimestamp(val);
        if (lenSec > 0) metadata.length = lenSec;
      }
      continue;
    }

    // Match all leading timestamps e.g. [00:12.34][00:24.56] Lyric text
    const timestampRegex = /\[(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)\]/g;
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;

    while ((match = timestampRegex.exec(trimmed)) !== null) {
      timestamps.push(parseLrcTimestamp(match[1]));
    }

    if (timestamps.length === 0) continue;

    // Strip leading timestamp brackets
    let lyricText = trimmed.replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g, '').trim();

    // Check for Enhanced Word-Level LRC tags e.g. <00:12.00> Word1 <00:12.50> Word2 <00:13.20>
    const wordTagsRegex = /<(\d{1,3}:\d{2}(?:[.:]\d{1,3})?)>\s*([^<]*)/g;
    const hasWordTags = /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/.test(lyricText);

    let wordTimings: { text: string; startTime: number; endTime: number }[] | undefined = undefined;

    if (hasWordTags) {
      wordTimings = [];
      let wMatch: RegExpExecArray | null;
      const rawWords: { time: number; text: string }[] = [];

      while ((wMatch = wordTagsRegex.exec(lyricText)) !== null) {
        rawWords.push({
          time: parseLrcTimestamp(wMatch[1]),
          text: wMatch[2].trim(),
        });
      }

      for (let i = 0; i < rawWords.length; i++) {
        const current = rawWords[i];
        if (!current.text) continue;
        const nextTime = i < rawWords.length - 1 ? rawWords[i + 1].time : current.time + 0.8;
        wordTimings.push({
          text: current.text,
          startTime: current.time,
          endTime: Math.max(current.time + 0.05, nextTime),
        });
      }

      // Clean lyricText to plain words without <tags>
      lyricText = lyricText.replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').replace(/\s+/g, ' ').trim();
    }

    if (!lyricText) continue;

    // For each timestamp (in case line had multiple tags like [00:10][00:20])
    for (const ts of timestamps) {
      const adjustedStart = Math.max(0, Number((ts + offsetSec).toFixed(2)));
      rawLines.push({
        startTime: adjustedStart,
        text: lyricText,
        wordTimings: wordTimings ? wordTimings.map((w) => ({
          ...w,
          startTime: Math.max(0, Number((w.startTime + offsetSec).toFixed(2))),
          endTime: Math.max(0.05, Number((w.endTime + offsetSec).toFixed(2))),
        })) : undefined,
      });
    }
  }

  // Sort lines chronologically
  rawLines.sort((a, b) => a.startTime - b.startTime);

  // Skip leading title/artist/credit header line at [00:00.00]
  if (rawLines.length > 3 && rawLines[0].startTime <= 2.5) {
    const firstTxt = rawLines[0].text;
    const isMetaHeader =
      /(?:作詞|作曲|編曲|歌[：:]|lyric|composed|arranged|lrc\s*by)/i.test(firstTxt) ||
      (metadata.title && firstTxt.toLowerCase().includes(metadata.title.toLowerCase()) && /[-–—\/]/.test(firstTxt));
    if (isMetaHeader) {
      rawLines.shift();
    }
  }

  // Compute realistic endTime for each line without stretching across 15-20s instrumental solos
  const parsedLines: ParsedLrcLine[] = rawLines.map((line, idx) => {
    const moraCount = estimateVocalMoraCount(line.text);
    const naturalMaxDur = Math.max(4.0, Math.min(8.5, moraCount * 0.36 + 1.4));
    let computedEnd = line.startTime + Math.min(5.0, naturalMaxDur);
    if (idx < rawLines.length - 1) {
      const nextStart = rawLines[idx + 1].startTime;
      if (nextStart > line.startTime) {
        computedEnd = Math.min(nextStart - 0.03, line.startTime + naturalMaxDur);
      }
    }
    const safeEnd = Math.max(Number((line.startTime + 0.25).toFixed(2)), Number(computedEnd.toFixed(2)));

    return {
      startTime: line.startTime,
      endTime: safeEnd,
      text: line.text,
      wordTimings: line.wordTimings,
    };
  });

  return {
    metadata,
    lines: parsedLines,
  };
}

const DEFAULT_WORD_COLOR = '#FF2A85';

/**
 * Converts parsed LRC data into standard KaraokeLines.
 */
export function lrcToKaraokeLines(
  parsed: ParsedLrcResult,
  isRomajiDefault: boolean = true
): KaraokeLine[] {
  const now = Date.now();

  const lines: KaraokeLine[] = parsed.lines.map((lrcLine, lineIdx) => {
    const lineId = `lrc-line-${lineIdx}-${now + lineIdx}`;
    const lineStart = lrcLine.startTime;
    const lineEnd = lrcLine.endTime;
    const lineSpan = Math.max(0.1, Number((lineEnd - lineStart).toFixed(2)));

    const hasJapaneseChars = /[\u3040-\u30ff\u4e00-\u9faf]/.test(lrcLine.text);
    const isRomaji = !hasJapaneseChars && isRomajiDefault;

    let words: KaraokeWord[] = [];

    // If enhanced word-level LRC tags were present in the file
    if (lrcLine.wordTimings && lrcLine.wordTimings.length > 0) {
      const wtTokens = lrcLine.wordTimings.map((wt) => wt.text);
      const wtIsEn = classifyLineTokensEnglishVsRomaji(wtTokens);
      words = lrcLine.wordTimings.map((wt, wIdx) => {
        const isTokJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(wt.text);
        const isEnTok = !isTokJp && Boolean(wtIsEn[wIdx]);
        const trans = offlineTranslateWord(wt.text, isRomaji, isEnTok);
        return {
          id: `word-${lineIdx}-${wIdx}-${now + lineIdx}`,
          text: wt.text,
          startTime: wt.startTime,
          endTime: wt.endTime,
          romanization: isEnTok ? wt.text : (trans.romanization || (isRomaji ? wt.text : '')),
          japaneseText: isEnTok ? wt.text : (trans.japaneseText || (isRomaji ? wt.text : wt.text)),
          ruby: isEnTok ? '' : (trans.furigana || ''),
          furigana: isEnTok ? '' : (trans.furigana || ''),
          translation: '',
          color: DEFAULT_WORD_COLOR,
        };
      });
    } else {
      // Line-level: segment into words and distribute timings proportional to singing mora weight
      const tokens = isRomaji
        ? lrcLine.text.split(/\s+/).filter(Boolean)
        : segmentJapaneseText(lrcLine.text);

      const safeTokens = tokens.length > 0 ? tokens : [lrcLine.text];
      const tokenIsEn = classifyLineTokensEnglishVsRomaji(safeTokens);
      const distributed = distributeMoraWordTimings(safeTokens, lineStart, lineEnd);

      words = safeTokens.map((tok, wIdx) => {
        const dw = distributed[wIdx];
        const wStart = dw ? dw.startTime : lineStart;
        const safeEnd = dw ? dw.endTime : Math.max(Number((wStart + 0.05).toFixed(2)), lineEnd);

        const isTokJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(tok);
        const isEnTok = !isTokJp && Boolean(tokenIsEn[wIdx]);
        const trans = offlineTranslateWord(tok, isRomaji, isEnTok);

        return {
          id: `word-${lineIdx}-${wIdx}-${now + lineIdx}`,
          text: tok,
          startTime: wStart,
          endTime: safeEnd,
          romanization: isEnTok ? tok : (trans.romanization || (isRomaji ? tok : '')),
          japaneseText: isEnTok ? tok : (trans.japaneseText || (isRomaji ? tok : tok)),
          ruby: isEnTok ? '' : (trans.furigana || ''),
          furigana: isEnTok ? '' : (trans.furigana || ''),
          translation: '',
          color: DEFAULT_WORD_COLOR,
        };
      });
    }

    const leadInDuration = lineIdx === 0
      ? (lineStart >= 2.0 ? 1.8 : 0.5)
      : (lineStart - parsed.lines[lineIdx - 1].endTime >= 2.0 ? 1.8 : 0.4);

    const lineJapanese = isRomaji
      ? joinJapaneseTokensSmart(words.map((w) => w.japaneseText || w.text))
      : lrcLine.text;
    const lineRomaji = words.map((w) => w.romanization || w.text).filter(Boolean).join(' ').trim();

    return {
      id: lineId,
      text: lrcLine.text,
      romanization: lineRomaji || lrcLine.text,
      japaneseText: lineJapanese || lrcLine.text,
      furigana: '',
      translation: '',
      startTime: lineStart,
      endTime: lineEnd,
      leadInDuration,
      words,
    };
  });

  return ensureCompleteLyricReadings(lines);
}

/**
 * Builds a complete KaraokeProject directly from raw LRC content.
 */
export function lrcToProject(lrcContent: string, fileName?: string): KaraokeProject {
  const parsed = parseLrc(lrcContent);
  const now = Date.now();

  const fileCleanName = fileName ? fileName.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ') : '';
  const title = parsed.metadata.title || fileCleanName || 'LRC Project';
  const artist = parsed.metadata.artist || 'LRC Lyrics';

  const lines = lrcToKaraokeLines(parsed);

  const maxEndTime = lines.length > 0 ? lines[lines.length - 1].endTime : 180;
  const songDuration = parsed.metadata.length && parsed.metadata.length > maxEndTime
    ? parsed.metadata.length
    : Math.max(180, Math.ceil(maxEndTime + 5));

  return {
    version: '1.0',
    app: 'cokyday-karaoke-studio',
    type: 'word-sync-project',
    exportedAt: new Date().toISOString(),
    playbackRate: 1,
    activeLineIndex: 0,
    activeWordIndex: 0,
    song: {
      id: `lrc-${now}`,
      title,
      artist,
      audioUrl: '',
      audioFileName: fileName || 'audio.mp3',
      duration: songDuration,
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
      lines,
      translationLanguage: '',
      textEffect: 'static',
    },
  };
}
