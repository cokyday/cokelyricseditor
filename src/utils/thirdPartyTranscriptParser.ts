import { KaraokeLine, KaraokeProject, KaraokeWord } from '../types/karaoke';
import { isSrtContent, parseSrt, ParsedSrtCue } from './srtParser';
import { isLrcContent, parseLrc } from './lrcParser';
import {
  segmentJapaneseText,
  offlineTranslateWord,
  ensureCompleteLyricReadings,
  classifyLineTokensEnglishVsRomaji,
  joinJapaneseTokensSmart,
  distributeMoraWordTimings,
  estimateVocalMoraCount,
} from './offlineJapaneseTranslator';

export interface ParsedTranscriptWord {
  text: string;
  startTime: number;
  endTime: number;
}

export interface ParsedTranscriptCue {
  index: number;
  startTime: number;
  endTime: number;
  text: string;
  words?: ParsedTranscriptWord[];
}

export interface ParsedImportResult {
  kind: 'native-project' | 'third-party-transcript';
  formatLabel: string;
  nativeProject?: any;
  title?: string;
  artist?: string;
  duration?: number;
  cues: ParsedTranscriptCue[];
  estimatedTimings?: boolean;
}

const DEFAULT_WORD_COLOR = '#FF2A85';

export const THIRD_PARTY_IMPORT_ACCEPT =
  '.json,.json3,.srt,.vtt,.lrc,.ass,.ssa,.sbv,.ttml,.dfxp,.xml,.srv1,.srv2,.srv3,.csv,.tsv,.txt,application/json,text/vtt,text/plain,text/csv,application/xml,text/xml';

function decodeEntities(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    });
}

function cleanCueText(raw: string): string {
  return decodeEntities(raw || '')
    .replace(/<[^>]*>/g, '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses timestamps in HH:MM:SS.mmm, MM:SS.mmm, ASS H:MM:SS.cc, or seconds strings ("12.34s").
 */
export function parseUniversalTimestamp(raw: string | number | undefined | null): number | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return null;
    return Number(raw.toFixed(2));
  }
  if (typeof raw !== 'string') return null;
  let str = raw.trim();
  if (!str) return null;

  // Suffix seconds e.g. "12.34s" or milliseconds "12340ms"
  const msMatch = str.match(/^(\d+(?:\.\d+)?)ms$/i);
  if (msMatch) {
    const val = parseFloat(msMatch[1]);
    return Number.isFinite(val) ? Number((val / 1000).toFixed(2)) : null;
  }
  const secSuffixMatch = str.match(/^(\d+(?:\.\d+)?)s?$/i);
  if (secSuffixMatch && !str.includes(':')) {
    const val = parseFloat(secSuffixMatch[1]);
    return Number.isFinite(val) ? Number(val.toFixed(2)) : null;
  }

  // Handle colon-separated timestamps: HH:MM:SS.mmm / H:MM:SS.cc / MM:SS.xx / HH:MM:SS:FF
  str = str.replace(/,/g, '.');
  const parts = str.split(':');
  if (parts.length === 2) {
    const mins = parseInt(parts[0], 10);
    const secs = parseFloat(parts[1]);
    if (isNaN(mins) || isNaN(secs)) return null;
    return Number((mins * 60 + secs).toFixed(2));
  }
  if (parts.length === 3) {
    const hrs = parseInt(parts[0], 10);
    const mins = parseInt(parts[1], 10);
    const secs = parseFloat(parts[2]);
    if (isNaN(hrs) || isNaN(mins) || isNaN(secs)) return null;
    return Number((hrs * 3600 + mins * 60 + secs).toFixed(2));
  }
  if (parts.length === 4) {
    // SMPTE HH:MM:SS:FF (assume 30fps)
    const hrs = parseInt(parts[0], 10);
    const mins = parseInt(parts[1], 10);
    const secs = parseInt(parts[2], 10);
    const frames = parseInt(parts[3], 10);
    if ([hrs, mins, secs, frames].some((n) => isNaN(n))) return null;
    return Number((hrs * 3600 + mins * 60 + secs + frames / 30).toFixed(2));
  }
  return null;
}

function finalizeCues(
  rawCues: Array<{
    startTime: number;
    endTime?: number;
    text: string;
    words?: ParsedTranscriptWord[];
  }>
): ParsedTranscriptCue[] {
  const cleaned = rawCues
    .map((c) => ({
      startTime: Math.max(0, Number(c.startTime.toFixed(2))),
      endTime: typeof c.endTime === 'number' && c.endTime > c.startTime ? Number(c.endTime.toFixed(2)) : undefined,
      text: c.text.replace(/\s+/g, ' ').trim(),
      words: c.words && c.words.length > 0 ? c.words : undefined,
    }))
    .filter((c) => c.text.length > 0 && !/^\[(?:music|applause|laughter|silence|instrumental)\]$/i.test(c.text));

  cleaned.sort((a, b) => a.startTime - b.startTime);

  // Deduplicate rolling/overlapping YouTube caption duplicates
  const deduped: typeof cleaned = [];
  for (const cue of cleaned) {
    const prev = deduped[deduped.length - 1];
    if (
      prev &&
      prev.text.toLowerCase() === cue.text.toLowerCase() &&
      Math.abs(cue.startTime - prev.startTime) <= 0.65
    ) {
      if (cue.endTime && (!prev.endTime || cue.endTime > prev.endTime)) {
        prev.endTime = cue.endTime;
      }
      if (cue.words && (!prev.words || cue.words.length > prev.words.length)) {
        prev.words = cue.words;
      }
      continue;
    }
    deduped.push(cue);
  }

  return deduped.map((c, idx) => {
    const next = deduped[idx + 1];
    const moraCount = estimateVocalMoraCount(c.text);
    const naturalMaxDur = Math.max(3.2, Math.min(8.0, moraCount * 0.36 + 1.2));
    let endTime = typeof c.endTime === 'number' ? c.endTime : c.startTime + naturalMaxDur;
    if (typeof c.endTime !== 'number' && next && next.startTime > c.startTime) {
      endTime = Math.min(next.startTime - 0.03, c.startTime + naturalMaxDur);
    }
    const safeEnd = Number(Math.max(c.startTime + 0.15, endTime).toFixed(2));

    let safeWords = c.words;
    if (safeWords && safeWords.length > 0) {
      safeWords = safeWords
        .map((w, wIdx) => {
          const wStart = Math.max(c.startTime, Math.min(safeEnd - 0.04, Number(w.startTime.toFixed(2))));
          const nextW = safeWords![wIdx + 1];
          let wEnd = w.endTime > wStart ? w.endTime : nextW ? nextW.startTime : safeEnd;
          wEnd = Math.min(safeEnd, Math.max(wStart + 0.04, Number(wEnd.toFixed(2))));
          return {
            text: w.text.trim(),
            startTime: wStart,
            endTime: wEnd,
          };
        })
        .filter((w) => w.text.length > 0);
    }

    return {
      index: idx + 1,
      startTime: c.startTime,
      endTime: safeEnd,
      text: c.text,
      ...(safeWords && safeWords.length > 0 ? { words: safeWords } : {}),
    };
  });
}

function isVttContent(content: string): boolean {
  if (/^\s*(?:\uFEFF)?WEBVTT\b/i.test(content)) return true;
  return /\b\d{1,2}:\d{2}\.\d{3}\s*-->\s*\d{1,2}:\d{2}\.\d{3}/.test(content);
}

function parseVttInlineWords(
  rawLines: string[],
  cueStart: number,
  cueEnd: number
): ParsedTranscriptWord[] | undefined {
  const joined = rawLines.join(' ').trim();
  const hasInlineTs = /<\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3}>/.test(joined);
  if (!hasInlineTs) return undefined;

  // Tokenize <HH:MM:SS.mmm> tags paired with text segments
  const parts: Array<{ time: number; text: string }> = [];
  const tagRegex = /<(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})>/g;
  let lastIndex = 0;
  let currentTime = cueStart;
  let match: RegExpExecArray | null;

  while ((match = tagRegex.exec(joined)) !== null) {
    const slice = cleanCueText(joined.slice(lastIndex, match.index));
    if (slice) {
      parts.push({ time: currentTime, text: slice });
    }
    const parsedTs = parseUniversalTimestamp(match[1]);
    if (parsedTs !== null) currentTime = parsedTs;
    lastIndex = tagRegex.lastIndex;
  }
  const tail = cleanCueText(joined.slice(lastIndex));
  if (tail) {
    parts.push({ time: currentTime, text: tail });
  }

  if (parts.length < 2) return undefined;
  return parts.map((p, idx) => ({
    text: p.text,
    startTime: p.time,
    endTime: idx < parts.length - 1 ? Math.max(p.time + 0.04, parts[idx + 1].time) : Math.max(p.time + 0.04, cueEnd),
  }));
}

function parseVtt(content: string): ParsedTranscriptCue[] {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n\s*\n/);
  const rawCues: Array<{ startTime: number; endTime?: number; text: string; words?: ParsedTranscriptWord[] }> = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;
    if (/^(?:WEBVTT(?:\s.*)?|STYLE|REGION|NOTE(?:\s.*)?)$/i.test(lines[0])) continue;

    let timeLineIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes('-->')) {
        timeLineIdx = i;
        break;
      }
    }
    if (timeLineIdx === -1) continue;

    const match = lines[timeLineIdx].match(
      /^((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)/
    );
    if (!match) continue;

    const startTime = parseUniversalTimestamp(match[1]);
    const endTime = parseUniversalTimestamp(match[2]);
    if (startTime === null) continue;

    const textLines = lines.slice(timeLineIdx + 1).filter((l) => !/^(?:Kind|Language):/i.test(l));
    if (textLines.length === 0) continue;

    const safeEnd = endTime !== null && endTime > startTime ? endTime : startTime + 2.5;
    const inlineWords = parseVttInlineWords(textLines, startTime, safeEnd);
    const cleanedText = cleanCueText(textLines.join(' ').replace(/<\/?(?:c(?:\.[^>]*)?|v(?:\s+[^>]*)?|b|i|u|lang[^>]*)>/gi, ' '));
    if (!cleanedText) continue;

    rawCues.push({
      startTime,
      endTime: safeEnd,
      text: cleanedText,
      words: inlineWords,
    });
  }

  return finalizeCues(rawCues);
}

function isAssSsaContent(content: string): boolean {
  return (
    /\[Script Info\]/i.test(content) ||
    /\[Events\]/i.test(content) ||
    /^Dialogue:\s*\d+,/im.test(content)
  );
}

function parseAssSsa(content: string): { cues: ParsedTranscriptCue[]; title?: string } {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n');

  let title = '';
  let formatFields: string[] = ['Layer', 'Start', 'End', 'Style', 'Name', 'MarginL', 'MarginR', 'MarginV', 'Effect', 'Text'];
  const rawCues: Array<{ startTime: number; endTime?: number; text: string; words?: ParsedTranscriptWord[] }> = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^Title:\s*/i.test(line) && !title) {
      const candidate = line.replace(/^Title:\s*/i, '').trim();
      if (candidate && !/^Default Aegisub file$/i.test(candidate)) {
        title = candidate;
      }
      continue;
    }

    if (/^Format:\s*/i.test(line)) {
      const cols = line
        .replace(/^Format:\s*/i, '')
        .split(',')
        .map((c) => c.trim());
      if (cols.some((c) => /^Start$/i.test(c)) && cols.some((c) => /^Text$/i.test(c))) {
        formatFields = cols;
      }
      continue;
    }

    if (/^Dialogue:\s*/i.test(line)) {
      const payload = line.replace(/^Dialogue:\s*/i, '');
      const textColIdx = formatFields.findIndex((f) => /^Text$/i.test(f));
      const startColIdx = formatFields.findIndex((f) => /^Start$/i.test(f));
      const endColIdx = formatFields.findIndex((f) => /^End$/i.test(f));

      if (startColIdx === -1 || textColIdx === -1) continue;

      // Split only up to textColIdx commas so commas inside Dialogue text remain intact
      const cols: string[] = [];
      let cursor = 0;
      for (let i = 0; i < textColIdx; i++) {
        const commaIdx = payload.indexOf(',', cursor);
        if (commaIdx === -1) break;
        cols.push(payload.slice(cursor, commaIdx).trim());
        cursor = commaIdx + 1;
      }
      cols.push(payload.slice(cursor));
      if (cols.length <= textColIdx) continue;

      const startTime = parseUniversalTimestamp(cols[startColIdx]);
      const endTime = endColIdx !== -1 ? parseUniversalTimestamp(cols[endColIdx]) : null;
      if (startTime === null) continue;

      const rawTextField = cols[textColIdx].replace(/\\N|\\n/g, ' ').replace(/\\h/g, ' ');

      // Detect ASS karaoke tags (\k, \kf, \ko, \K) in centiseconds
      let words: ParsedTranscriptWord[] | undefined;
      if (/\{\\[^}]*\\[kK][fo]?(\d+)/.test(rawTextField) || /\{\\[kK][fo]?\d+/.test(rawTextField)) {
        const kSegments: ParsedTranscriptWord[] = [];
        const kRegex = /\{\\[^}]*?[kK][fo]?(\d+)[^}]*\}([^{]*)/g;
        let kCursorSec = startTime;
        let kMatch: RegExpExecArray | null;
        while ((kMatch = kRegex.exec(rawTextField)) !== null) {
          const cs = parseInt(kMatch[1], 10);
          const durSec = Number.isFinite(cs) ? cs / 100 : 0.2;
          const segText = kMatch[2].replace(/\{[^}]*\}/g, '').trim();
          if (segText) {
            kSegments.push({
              text: segText,
              startTime: Number(kCursorSec.toFixed(2)),
              endTime: Number((kCursorSec + Math.max(0.04, durSec)).toFixed(2)),
            });
          }
          kCursorSec += Math.max(0, durSec);
        }
        if (kSegments.length >= 2) {
          words = kSegments;
        }
      }

      const cleanedText = cleanCueText(rawTextField);
      if (!cleanedText) continue;

      rawCues.push({
        startTime,
        endTime: endTime !== null && endTime > startTime ? endTime : undefined,
        text: cleanedText,
        words,
      });
    }
  }

  return {
    cues: finalizeCues(rawCues),
    ...(title ? { title } : {}),
  };
}

function isSbvContent(content: string): boolean {
  return /^\s*\d{1,2}:\d{2}:\d{2}\.\d{1,3},\s*\d{1,2}:\d{2}:\d{2}\.\d{1,3}\s*$/m.test(content);
}

function parseSbv(content: string): ParsedTranscriptCue[] {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n\s*\n/);
  const rawCues: Array<{ startTime: number; endTime?: number; text: string }> = [];

  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) continue;
    const m = lines[0].match(/^((?:\d+:)?\d{1,2}:\d{2}\.\d{1,3}),\s*((?:\d+:)?\d{1,2}:\d{2}\.\d{1,3})$/);
    if (!m) continue;
    const startTime = parseUniversalTimestamp(m[1]);
    const endTime = parseUniversalTimestamp(m[2]);
    if (startTime === null) continue;
    const text = cleanCueText(lines.slice(1).join(' '));
    if (!text) continue;
    rawCues.push({
      startTime,
      endTime: endTime !== null && endTime > startTime ? endTime : undefined,
      text,
    });
  }

  return finalizeCues(rawCues);
}

function isXmlTranscriptContent(content: string): boolean {
  return (
    /<(?:transcript|timedtext|tt)\b/i.test(content) ||
    /<text\s+[^>]*start=/i.test(content) ||
    /<p\s+[^>]*begin=/i.test(content) ||
    /<p\s+[^>]*t="\d+"/i.test(content)
  );
}

function parseXmlTranscript(content: string): ParsedTranscriptCue[] {
  const rawCues: Array<{ startTime: number; endTime?: number; text: string; words?: ParsedTranscriptWord[] }> = [];

  // 1. YouTube srv3 (<p t="12340" d="3560">...<s>...</s></p>)
  if (/<p\s+[^>]*t="\d+"/i.test(content)) {
    const pRegex = /<p\s+([^>]*)>([\s\S]*?)<\/p>/gi;
    let pMatch: RegExpExecArray | null;
    while ((pMatch = pRegex.exec(content)) !== null) {
      const attrs = pMatch[1];
      const inner = pMatch[2];
      const tAttr = attrs.match(/\bt="(\d+(?:\.\d+)?)"/i);
      const dAttr = attrs.match(/\bd="(\d+(?:\.\d+)?)"/i);
      if (!tAttr) continue;
      const startTime = Number((parseFloat(tAttr[1]) / 1000).toFixed(2));
      const durSec = dAttr ? parseFloat(dAttr[1]) / 1000 : 3.0;
      const endTime = Number((startTime + Math.max(0.15, durSec)).toFixed(2));

      const words: ParsedTranscriptWord[] = [];
      const sRegex = /<s(?:\s+([^>]*))?>([\s\S]*?)<\/s>/gi;
      let sMatch: RegExpExecArray | null;
      while ((sMatch = sRegex.exec(inner)) !== null) {
        const sAttrs = sMatch[1] || '';
        const offMatch = sAttrs.match(/\bt="(\d+(?:\.\d+)?)"/i);
        const wOffset = offMatch ? parseFloat(offMatch[1]) / 1000 : 0;
        const wText = cleanCueText(sMatch[2]);
        if (wText) {
          words.push({
            text: wText,
            startTime: Number((startTime + wOffset).toFixed(2)),
            endTime,
          });
        }
      }
      for (let i = 0; i < words.length - 1; i++) {
        words[i].endTime = Math.max(Number((words[i].startTime + 0.04).toFixed(2)), words[i + 1].startTime);
      }

      const fullText = cleanCueText(inner.replace(/<[^>]*>/g, ' '));
      if (!fullText) continue;
      rawCues.push({
        startTime,
        endTime,
        text: fullText,
        words: words.length >= 2 ? words : undefined,
      });
    }
    if (rawCues.length > 0) return finalizeCues(rawCues);
  }

  // 2. YouTube srv1 / timedtext XML (<text start="12.34" dur="3.56">...</text>)
  const textRegex = /<text\s+([^>]*)>([\s\S]*?)<\/text>/gi;
  let tMatch: RegExpExecArray | null;
  while ((tMatch = textRegex.exec(content)) !== null) {
    const attrs = tMatch[1];
    const inner = tMatch[2];
    const startAttr = attrs.match(/\bstart="([^"]+)"/i);
    const durAttr = attrs.match(/\bdur="([^"]+)"/i);
    if (!startAttr) continue;
    const startTime = parseUniversalTimestamp(startAttr[1]);
    if (startTime === null) continue;
    const dur = durAttr ? parseFloat(durAttr[1]) : 3.0;
    const endTime = Number.isFinite(dur) && dur > 0 ? startTime + dur : undefined;
    const text = cleanCueText(inner.replace(/\n/g, ' '));
    if (!text) continue;
    rawCues.push({ startTime, endTime, text });
  }
  if (rawCues.length > 0) return finalizeCues(rawCues);

  // 3. TTML / DFXP (<p begin="..." end="..." dur="...">...</p>)
  const ttmlRegex = /<p\s+([^>]*)>([\s\S]*?)<\/p>/gi;
  let m: RegExpExecArray | null;
  while ((m = ttmlRegex.exec(content)) !== null) {
    const attrs = m[1];
    const inner = m[2].replace(/<br\s*\/?>/gi, ' ');
    const beginAttr = attrs.match(/\bbegin="([^"]+)"/i);
    const endAttr = attrs.match(/\bend="([^"]+)"/i);
    const durAttr = attrs.match(/\bdur="([^"]+)"/i);
    if (!beginAttr) continue;

    const startTime = parseUniversalTimestamp(beginAttr[1]);
    if (startTime === null) continue;
    let endTime = endAttr ? parseUniversalTimestamp(endAttr[1]) : null;
    if (endTime === null && durAttr) {
      const durSec = parseUniversalTimestamp(durAttr[1]);
      if (durSec !== null && durSec > 0) endTime = startTime + durSec;
    }

    const text = cleanCueText(inner);
    if (!text) continue;
    rawCues.push({
      startTime,
      endTime: endTime !== null && endTime > startTime ? endTime : undefined,
      text,
    });
  }

  return finalizeCues(rawCues);
}

function parseCsvRows(content: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (ch === '"') {
      if (inQuotes && content[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      row.push(cell.trim());
      cell = '';
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && content[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

function isCsvOrTsvContent(content: string, ext: string): 'csv' | 'tsv' | null {
  if (ext === 'tsv') return 'tsv';
  if (ext === 'csv') return 'csv';
  const firstLines = content.replace(/^\uFEFF/, '').split(/\r?\n/).slice(0, 4).filter(Boolean);
  if (firstLines.length < 2) return null;
  if (firstLines.every((l) => l.includes('\t'))) return 'tsv';
  if (
    /^(?:start|begin|from|time|tc\s*in|speaker)[,;].*(?:text|transcript|lyric|caption|word|content)/i.test(
      firstLines[0]
    )
  ) {
    return 'csv';
  }
  return null;
}

function parseCsvOrTsv(content: string, kind: 'csv' | 'tsv'): ParsedTranscriptCue[] {
  const clean = content.replace(/^\uFEFF/, '');
  const delimiter = kind === 'tsv' ? '\t' : ',';
  const rows = parseCsvRows(clean, delimiter);
  if (rows.length === 0) return [];

  const header = rows[0].map((h) => h.toLowerCase().replace(/[_-]/g, ' ').trim());
  let startIdx = header.findIndex((h) => /\b(start|begin|from|tc in|timestamp|time)\b/.test(h));
  let endIdx = header.findIndex((h) => /\b(end|stop|to|tc out|finish|duration)\b/.test(h));
  let textIdx = header.findIndex((h) => /\b(text|transcript|lyric|caption|content|word|sentence|utterance)\b/.test(h));
  const isMsHeader =
    startIdx !== -1 && /(?:ms|milli)/i.test(header[startIdx]);
  const isDurationEnd =
    endIdx !== -1 && /duration/i.test(header[endIdx]);

  let dataStartRow = 1;
  if (startIdx === -1 || textIdx === -1) {
    // Headerless fallback: detect columns from first row
    dataStartRow = 0;
    const first = rows[0];
    if (first.length >= 3 && parseUniversalTimestamp(first[0]) !== null && parseUniversalTimestamp(first[1]) !== null) {
      startIdx = 0;
      endIdx = 1;
      textIdx = first.length - 1;
    } else if (first.length >= 2 && parseUniversalTimestamp(first[0]) !== null) {
      startIdx = 0;
      endIdx = -1;
      textIdx = first.length - 1;
    } else {
      return [];
    }
  }

  const rawCues: Array<{ startTime: number; endTime?: number; text: string }> = [];
  for (let r = dataStartRow; r < rows.length; r++) {
    const row = rows[r];
    if (row.length <= Math.max(startIdx, textIdx)) continue;
    let start = parseUniversalTimestamp(row[startIdx]);
    if (start === null) continue;
    if (isMsHeader) start = Number((start / 1000).toFixed(2));

    let end: number | undefined;
    if (endIdx !== -1 && row[endIdx]) {
      let parsedEnd = parseUniversalTimestamp(row[endIdx]);
      if (parsedEnd !== null) {
        if (/(?:ms|milli)/i.test(header[endIdx] || '')) parsedEnd = Number((parsedEnd / 1000).toFixed(2));
        end = isDurationEnd ? Number((start + parsedEnd).toFixed(2)) : parsedEnd;
      }
    }

    const txt = cleanCueText(row[textIdx]);
    if (!txt) continue;
    rawCues.push({ startTime: start, endTime: end, text: txt });
  }

  return finalizeCues(rawCues);
}

function groupWordsIntoCues(
  words: Array<{ text: string; startTime: number; endTime: number }>
): ParsedTranscriptCue[] {
  const valid = words
    .map((w) => ({
      text: cleanCueText(w.text),
      startTime: Math.max(0, Number(w.startTime.toFixed(2))),
      endTime: Math.max(0.05, Number(w.endTime.toFixed(2))),
    }))
    .filter((w) => w.text.length > 0);
  if (valid.length === 0) return [];

  const rawCues: Array<{ startTime: number; endTime?: number; text: string; words?: ParsedTranscriptWord[] }> = [];
  let bucket: ParsedTranscriptWord[] = [];

  const flushBucket = () => {
    if (bucket.length === 0) return;
    rawCues.push({
      startTime: bucket[0].startTime,
      endTime: bucket[bucket.length - 1].endTime,
      text: bucket.map((b) => b.text).join(' '),
      words: [...bucket],
    });
    bucket = [];
  };

  for (let i = 0; i < valid.length; i++) {
    const w = valid[i];
    const prev = bucket[bucket.length - 1];
    if (prev && (w.startTime - prev.endTime > 0.75 || bucket.length >= 8)) {
      flushBucket();
    }
    bucket.push(w);
    if (/[.!?。！？]$/.test(w.text) && bucket.length >= 2) {
      flushBucket();
    }
  }
  flushBucket();

  return finalizeCues(rawCues);
}

function parseThirdPartyJson(
  parsed: any
): {
  kind: 'native-project' | 'third-party-transcript';
  formatLabel: string;
  nativeProject?: any;
  title?: string;
  artist?: string;
  duration?: number;
  cues: ParsedTranscriptCue[];
} | null {
  if (!parsed || typeof parsed !== 'object') return null;

  // 1. Native Cokelyrics / KaraokeStudio project JSON
  if (parsed.song?.lines && Array.isArray(parsed.song.lines)) {
    return {
      kind: 'native-project',
      formatLabel: 'Cokelyrics Project (.json)',
      nativeProject: parsed,
      cues: [],
    };
  }
  if (parsed.lyricLines && Array.isArray(parsed.lyricLines)) {
    return {
      kind: 'native-project',
      formatLabel: 'Transcriber Project (.json)',
      nativeProject: parsed,
      cues: [],
    };
  }

  // 2. YouTube TimedText JSON3 ({ events: [{ tStartMs, dDurationMs, segs: [{ utf8, tOffsetMs }] }] })
  if (Array.isArray(parsed.events)) {
    const rawCues: Array<{ startTime: number; endTime?: number; text: string; words?: ParsedTranscriptWord[] }> = [];
    for (const ev of parsed.events) {
      if (!ev || typeof ev.tStartMs !== 'number' || !Array.isArray(ev.segs)) continue;
      const lineStart = Number((ev.tStartMs / 1000).toFixed(2));
      const lineEnd =
        typeof ev.dDurationMs === 'number' && ev.dDurationMs > 0
          ? Number(((ev.tStartMs + ev.dDurationMs) / 1000).toFixed(2))
          : lineStart + 3.0;

      const segWords: ParsedTranscriptWord[] = [];
      let fullText = '';
      for (let sIdx = 0; sIdx < ev.segs.length; sIdx++) {
        const seg = ev.segs[sIdx];
        const rawUtf8 = typeof seg?.utf8 === 'string' ? seg.utf8 : '';
        fullText += rawUtf8;
        const cleanTok = rawUtf8.replace(/\n/g, ' ').trim();
        if (!cleanTok) continue;
        const wOffsetMs = typeof seg.tOffsetMs === 'number' ? seg.tOffsetMs : 0;
        const wStart = Number(((ev.tStartMs + wOffsetMs) / 1000).toFixed(2));
        segWords.push({
          text: cleanTok,
          startTime: wStart,
          endTime: lineEnd,
        });
      }
      for (let i = 0; i < segWords.length - 1; i++) {
        segWords[i].endTime = Math.max(Number((segWords[i].startTime + 0.04).toFixed(2)), segWords[i + 1].startTime);
      }

      const cleaned = cleanCueText(fullText.replace(/\n/g, ' '));
      if (!cleaned) continue;
      rawCues.push({
        startTime: lineStart,
        endTime: lineEnd,
        text: cleaned,
        words: segWords.length >= 2 ? segWords : undefined,
      });
    }
    const cues = finalizeCues(rawCues);
    if (cues.length > 0) {
      return {
        kind: 'third-party-transcript',
        formatLabel: 'YouTube TimedText (.json3)',
        cues,
      };
    }
  }

  // 3. Whisper / WhisperX / OpenAI verbose_json / TurboScribe ({ segments: [...] })
  const segmentArr = Array.isArray(parsed.segments)
    ? parsed.segments
    : Array.isArray(parsed.chunks)
      ? parsed.chunks
      : null;
  if (segmentArr && segmentArr.length > 0) {
    const rawCues: Array<{ startTime: number; endTime?: number; text: string; words?: ParsedTranscriptWord[] }> = [];
    for (const seg of segmentArr) {
      if (!seg || typeof seg !== 'object') continue;
      const start =
        parseUniversalTimestamp(seg.start ?? seg.timestamp?.[0] ?? seg.startTime) ?? 0;
      const end = parseUniversalTimestamp(seg.end ?? seg.timestamp?.[1] ?? seg.endTime) ?? undefined;
      const text = cleanCueText(String(seg.text || seg.transcript || ''));
      if (!text) continue;

      let words: ParsedTranscriptWord[] | undefined;
      if (Array.isArray(seg.words) && seg.words.length > 0) {
        const parsedWords: ParsedTranscriptWord[] = [];
        for (const w of seg.words) {
          const wTxt = cleanCueText(String(w?.word ?? w?.text ?? ''));
          const wS = parseUniversalTimestamp(w?.start ?? w?.startTime);
          const wE = parseUniversalTimestamp(w?.end ?? w?.endTime);
          if (wTxt && wS !== null) {
            parsedWords.push({
              text: wTxt,
              startTime: wS,
              endTime: wE !== null && wE > wS ? wE : wS + 0.2,
            });
          }
        }
        if (parsedWords.length > 0) words = parsedWords;
      }

      rawCues.push({ startTime: start, endTime: end, text, words });
    }
    const cues = finalizeCues(rawCues);
    if (cues.length > 0) {
      return {
        kind: 'third-party-transcript',
        formatLabel: 'Whisper / WhisperX JSON',
        duration: typeof parsed.duration === 'number' ? parsed.duration : undefined,
        cues,
      };
    }
  }

  // 4. Deepgram JSON (results.channels[0].alternatives[0])
  const dgAlt = parsed.results?.channels?.[0]?.alternatives?.[0];
  if (dgAlt) {
    const dgParagraphs = dgAlt.paragraphs?.paragraphs;
    if (Array.isArray(dgParagraphs) && dgParagraphs.length > 0) {
      const sentences: any[] = [];
      for (const p of dgParagraphs) {
        if (Array.isArray(p.sentences)) sentences.push(...p.sentences);
      }
      if (sentences.length > 0) {
        const cues = finalizeCues(
          sentences.map((s) => ({
            startTime: Number(s.start || 0),
            endTime: Number(s.end || 0) || undefined,
            text: cleanCueText(String(s.text || '')),
          }))
        );
        if (cues.length > 0) {
          return {
            kind: 'third-party-transcript',
            formatLabel: 'Deepgram Transcript JSON',
            duration: typeof parsed.metadata?.duration === 'number' ? parsed.metadata.duration : undefined,
            cues,
          };
        }
      }
    }
    if (Array.isArray(dgAlt.words) && dgAlt.words.length > 0) {
      const cues = groupWordsIntoCues(
        dgAlt.words.map((w: any) => ({
          text: String(w.punctuated_word || w.word || ''),
          startTime: Number(w.start || 0),
          endTime: Number(w.end || 0),
        }))
      );
      if (cues.length > 0) {
        return {
          kind: 'third-party-transcript',
          formatLabel: 'Deepgram Words JSON',
          cues,
        };
      }
    }
  }

  // 5. AssemblyAI JSON (utterances or ms-based words)
  if (Array.isArray(parsed.utterances) && parsed.utterances.length > 0) {
    const isMs = parsed.utterances.some((u: any) => Number(u?.end) > 300 && !String(u?.end).includes('.'));
    const div = isMs ? 1000 : 1;
    const cues = finalizeCues(
      parsed.utterances.map((u: any) => ({
        startTime: Number(u.start || 0) / div,
        endTime: Number(u.end || 0) / div,
        text: cleanCueText(String(u.text || '')),
        words: Array.isArray(u.words)
          ? u.words.map((w: any) => ({
              text: cleanCueText(String(w.text || '')),
              startTime: Number(w.start || 0) / div,
              endTime: Number(w.end || 0) / div,
            }))
          : undefined,
      }))
    );
    if (cues.length > 0) {
      return {
        kind: 'third-party-transcript',
        formatLabel: 'AssemblyAI Transcript JSON',
        cues,
      };
    }
  }

  // 6. Top-level words array (OpenAI / AssemblyAI / WhisperX)
  if (Array.isArray(parsed.words) && parsed.words.length > 0) {
    const sampleMax = Math.max(...parsed.words.slice(0, 10).map((w: any) => Number(w?.end || w?.start || 0)));
    const isMs = parsed.words.some((w: any) => Number.isInteger(w?.start) && Number.isInteger(w?.end)) && sampleMax > 600;
    const div = isMs ? 1000 : 1;
    const cues = groupWordsIntoCues(
      parsed.words.map((w: any) => ({
        text: String(w.word ?? w.text ?? ''),
        startTime: Number(w.start ?? w.startTime ?? 0) / div,
        endTime: Number(w.end ?? w.endTime ?? 0) / div,
      }))
    );
    if (cues.length > 0) {
      return {
        kind: 'third-party-transcript',
        formatLabel: 'Word-Timed JSON',
        cues,
      };
    }
  }

  // 7. Embedded LRC string in JSON (LRCLib / NetEase / Spotify lyrics JSON)
  const lrcStr =
    typeof parsed.syncedLyrics === 'string'
      ? parsed.syncedLyrics
      : typeof parsed.lrc?.lyric === 'string'
        ? parsed.lrc.lyric
        : '';
  if (lrcStr && isLrcContent(lrcStr)) {
    const lrcParsed = parseLrc(lrcStr);
    if (lrcParsed.lines.length > 0) {
      return {
        kind: 'third-party-transcript',
        formatLabel: 'Synced Lyrics JSON (.lrc)',
        title: parsed.trackName || parsed.name || lrcParsed.metadata.title,
        artist: parsed.artistName || parsed.artist || lrcParsed.metadata.artist,
        duration: typeof parsed.duration === 'number' ? parsed.duration : lrcParsed.metadata.length,
        cues: lrcParsed.lines.map((l, idx) => ({
          index: idx + 1,
          startTime: l.startTime,
          endTime: l.endTime,
          text: l.text,
          words: l.wordTimings,
        })),
      };
    }
  }

  // 8. Generic cue array or { lines / cues / results / captions / transcript } JSON
  const genericArr = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.lines)
      ? parsed.lines
      : Array.isArray(parsed.cues)
        ? parsed.cues
        : Array.isArray(parsed.captions)
          ? parsed.captions
          : Array.isArray(parsed.transcript)
            ? parsed.transcript
            : null;
  if (genericArr && genericArr.length > 0) {
    const rawCues: Array<{ startTime: number; endTime?: number; text: string; words?: ParsedTranscriptWord[] }> = [];
    for (const item of genericArr) {
      if (!item || typeof item !== 'object') continue;
      let start: number | null = null;
      let end: number | undefined;

      if (typeof item.startTimeMs === 'number' || typeof item.startTimeMs === 'string') {
        start = Number((parseFloat(String(item.startTimeMs)) / 1000).toFixed(2));
        if (item.endTimeMs) end = Number((parseFloat(String(item.endTimeMs)) / 1000).toFixed(2));
      } else {
        start = parseUniversalTimestamp(item.startTime ?? item.start ?? item.begin ?? item.from ?? item.offset ?? item.time);
        const rawEnd = parseUniversalTimestamp(item.endTime ?? item.end ?? item.stop ?? item.to);
        if (rawEnd !== null) end = rawEnd;
        else if (typeof item.dur === 'number' && start !== null) end = Number((start + item.dur).toFixed(2));
        else if (typeof item.duration === 'number' && start !== null) end = Number((start + item.duration).toFixed(2));
      }

      const txt = cleanCueText(String(item.text ?? item.words ?? item.lyric ?? item.caption ?? item.content ?? ''));
      if (start === null || !txt) continue;

      let words: ParsedTranscriptWord[] | undefined;
      if (Array.isArray(item.words) && item.words.length > 0) {
        const wList = item.words
          .map((w: any) => ({
            text: cleanCueText(String(w?.text ?? w?.word ?? '')),
            startTime: parseUniversalTimestamp(w?.startTime ?? w?.start) ?? start!,
            endTime: parseUniversalTimestamp(w?.endTime ?? w?.end) ?? (end ?? start! + 0.2),
          }))
          .filter((w: ParsedTranscriptWord) => w.text.length > 0);
        if (wList.length > 0) words = wList;
      }

      rawCues.push({ startTime: start, endTime: end, text: txt, words });
    }
    const cues = finalizeCues(rawCues);
    if (cues.length > 0) {
      return {
        kind: 'third-party-transcript',
        formatLabel: '3rd-Party JSON Transcript',
        title: typeof parsed.title === 'string' ? parsed.title : typeof parsed.songTitle === 'string' ? parsed.songTitle : undefined,
        artist: typeof parsed.artist === 'string' ? parsed.artist : undefined,
        duration: typeof parsed.duration === 'number' ? parsed.duration : undefined,
        cues,
      };
    }
  }

  return null;
}

function parseTimestampedTextOrPlain(content: string): {
  cues: ParsedTranscriptCue[];
  formatLabel: string;
  estimatedTimings: boolean;
} {
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n').map((l) => l.trim());
  const rawCues: Array<{ startTime: number; endTime?: number; text: string }> = [];
  let pendingTs: number | null = null;

  for (const line of lines) {
    if (!line) continue;

    // Style A: [00:00.000 --> 00:04.200] lyric text (Whisper CLI / TurboScribe .txt)
    const bracketArrow = line.match(
      /^\[((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)\]\s*(.+)$/
    );
    if (bracketArrow) {
      const s = parseUniversalTimestamp(bracketArrow[1]);
      const e = parseUniversalTimestamp(bracketArrow[2]);
      const txt = cleanCueText(bracketArrow[3]);
      if (s !== null && txt) {
        pendingTs = null;
        rawCues.push({ startTime: s, endTime: e !== null && e > s ? e : undefined, text: txt });
        continue;
      }
    }

    // Style B: [00:12] - [00:15] text OR 0:12 - 0:15 text
    const inlineRange = line.match(
      /^[\[(]?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)[\])]?\s*(?:-|to|–|—|-->)\s*[\[(]?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)[\])]?\s+(.+)$/i
    );
    if (inlineRange) {
      const s = parseUniversalTimestamp(inlineRange[1]);
      const e = parseUniversalTimestamp(inlineRange[2]);
      const txt = cleanCueText(inlineRange[3].replace(/^[-•–—|:]\s*/, ''));
      if (s !== null && txt) {
        pendingTs = null;
        rawCues.push({ startTime: s, endTime: e !== null && e > s ? e : undefined, text: txt });
        continue;
      }
    }

    // Style C: Speaker (0:12): text  OR  Speaker 0:12 text  OR  0:12 Speaker: text
    const speakerTs = line.match(/^(?:[^:\d\n]{1,40}?\s+)?[\[(]?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)[\])]?[:\-\s]+(.+)$/);
    if (speakerTs && /^[\[(]?\d/.test(line.replace(/^[^:\d\n]{1,40}?\s+/, ''))) {
      // Check timestamp-first or speaker+timestamp carefully
      const tsFirst = line.match(/^[\[(]?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)[\])]?(?:\s*[-–—|:]\s*|\s+)(.+)$/);
      if (tsFirst) {
        const s = parseUniversalTimestamp(tsFirst[1]);
        const txt = cleanCueText(tsFirst[2].replace(/^[-•–—|:]\s*/, ''));
        if (s !== null && txt) {
          pendingTs = null;
          rawCues.push({ startTime: s, text: txt });
          continue;
        }
      }
    }

    // Style D: Solo timestamp on its own line (e.g. YouTube transcript copy-paste "0:12\nlyrics")
    const soloTs = line.match(/^[\[(]?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)[\])]?$/);
    if (soloTs) {
      const s = parseUniversalTimestamp(soloTs[1]);
      if (s !== null) {
        pendingTs = s;
        continue;
      }
    }

    // Style E: Speaker label + solo timestamp "Speaker 1  0:12" followed by text line
    const speakerSoloTs = line.match(/^.{1,40}\s+[\[(]?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?)[\])]?$/);
    if (speakerSoloTs) {
      const s = parseUniversalTimestamp(speakerSoloTs[1]);
      if (s !== null) {
        pendingTs = s;
        continue;
      }
    }

    if (pendingTs !== null) {
      const txt = cleanCueText(line);
      if (txt) {
        rawCues.push({ startTime: pendingTs, text: txt });
        pendingTs = null;
      }
    }
  }

  if (rawCues.length > 0) {
    return {
      cues: finalizeCues(rawCues),
      formatLabel: 'Timestamped Transcript (.txt)',
      estimatedTimings: false,
    };
  }

  // Fallback: Plain untimed lyrics lines (.txt)
  const plainLines = lines
    .map((l) => cleanCueText(l))
    .filter((l) => l.length > 0 && !/^(?:verse|chorus|bridge|intro|outro|pre-chorus)\s*\d*:?$/i.test(l));

  let cursor = 2.0;
  const estimatedCues = plainLines.map((txt, idx) => {
    const moraCount = estimateVocalMoraCount(txt);
    const dur = Number(Math.max(2.2, Math.min(6.0, moraCount * 0.28 + 0.8)).toFixed(2));
    const cue: ParsedTranscriptCue = {
      index: idx + 1,
      startTime: Number(cursor.toFixed(2)),
      endTime: Number((cursor + dur).toFixed(2)),
      text: txt,
    };
    cursor += dur + 0.25;
    return cue;
  });

  return {
    cues: estimatedCues,
    formatLabel: 'Plain Text Lyrics (.txt)',
    estimatedTimings: true,
  };
}

/**
 * Universal parser supporting BOTH existing app JSON exports AND 3rd-party transcript exports:
 * .json, .json3, .srt, .vtt, .lrc, .ass, .ssa, .sbv, .ttml, .dfxp, .xml, .srv1/.srv2/.srv3, .csv, .tsv, .txt
 */
export function parseAnyTranscriptOrProjectFile(
  content: string,
  fileName: string = ''
): ParsedImportResult | null {
  if (!content || typeof content !== 'string' || !content.trim()) return null;

  const trimmed = content.replace(/^\uFEFF/, '').trim();
  const ext = (fileName.split('.').pop() || '').toLowerCase();

  // 1. JSON / JSON3 detection
  if (ext === 'json' || ext === 'json3' || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const jsonRes = parseThirdPartyJson(parsed);
      if (jsonRes) return jsonRes;
    } catch {
      // Not valid JSON — continue to text subtitle sniffers
    }
  }

  // 2. WebVTT (.vtt)
  if (ext === 'vtt' || isVttContent(trimmed)) {
    const cues = parseVtt(trimmed);
    if (cues.length > 0) {
      return {
        kind: 'third-party-transcript',
        formatLabel: 'WebVTT (.vtt)',
        cues,
      };
    }
  }

  // 3. SubStation Alpha (.ass / .ssa)
  if (ext === 'ass' || ext === 'ssa' || isAssSsaContent(trimmed)) {
    const assRes = parseAssSsa(trimmed);
    if (assRes.cues.length > 0) {
      return {
        kind: 'third-party-transcript',
        formatLabel: `SubStation Alpha (.${ext === 'ssa' ? 'ssa' : 'ass'})`,
        title: assRes.title,
        cues: assRes.cues,
      };
    }
  }

  // 4. YouTube SubViewer (.sbv)
  if (ext === 'sbv' || isSbvContent(trimmed)) {
    const cues = parseSbv(trimmed);
    if (cues.length > 0) {
      return {
        kind: 'third-party-transcript',
        formatLabel: 'YouTube SubViewer (.sbv)',
        cues,
      };
    }
  }

  // 5. XML / TTML / DFXP / YouTube TimedText (srv1, srv2, srv3)
  if (
    ['xml', 'ttml', 'dfxp', 'srv1', 'srv2', 'srv3'].includes(ext) ||
    isXmlTranscriptContent(trimmed)
  ) {
    const cues = parseXmlTranscript(trimmed);
    if (cues.length > 0) {
      return {
        kind: 'third-party-transcript',
        formatLabel: ext === 'ttml' || /<tt\b/i.test(trimmed) ? 'TTML / DFXP' : 'TimedText XML',
        cues,
      };
    }
  }

  // 6. SubRip (.srt)
  if (ext === 'srt' || isSrtContent(trimmed)) {
    const cues = parseSrt(trimmed);
    if (cues.length > 0) {
      return {
        kind: 'third-party-transcript',
        formatLabel: 'SubRip (.srt)',
        cues: cues.map((c: ParsedSrtCue) => ({ ...c })),
      };
    }
  }

  // 7. LRC & Enhanced LRC (.lrc)
  if (ext === 'lrc' || isLrcContent(trimmed)) {
    const lrcParsed = parseLrc(trimmed);
    if (lrcParsed.lines.length > 0) {
      return {
        kind: 'third-party-transcript',
        formatLabel: 'Synced Lyrics (.lrc)',
        title: lrcParsed.metadata.title,
        artist: lrcParsed.metadata.artist,
        duration: lrcParsed.metadata.length,
        cues: lrcParsed.lines.map((l, idx) => ({
          index: idx + 1,
          startTime: l.startTime,
          endTime: l.endTime,
          text: l.text,
          words: l.wordTimings,
        })),
      };
    }
  }

  // 8. CSV / TSV transcript exports
  const tableKind = isCsvOrTsvContent(trimmed, ext);
  if (tableKind) {
    const cues = parseCsvOrTsv(trimmed, tableKind);
    if (cues.length > 0) {
      return {
        kind: 'third-party-transcript',
        formatLabel: tableKind === 'tsv' ? 'TSV Transcript (.tsv)' : 'CSV Transcript (.csv)',
        cues,
      };
    }
  }

  // 9. Timestamped .txt (YouTube copy-paste, Whisper CLI, Tactiq, Notta, Descript) or plain lyrics .txt
  const textRes = parseTimestampedTextOrPlain(trimmed);
  if (textRes.cues.length > 0) {
    return {
      kind: 'third-party-transcript',
      formatLabel: textRes.formatLabel,
      cues: textRes.cues,
      estimatedTimings: textRes.estimatedTimings,
    };
  }

  return null;
}

/**
 * Converts parsed cues (preserving word timings if available) into full KaraokeLine[].
 */
export function parsedCuesToKaraokeLines(
  cues: ParsedTranscriptCue[],
  isRomajiDefault: boolean = true
): KaraokeLine[] {
  const now = Date.now();

  const lines: KaraokeLine[] = cues.map((cue, lineIdx) => {
    const lineId = `imp-line-${lineIdx}-${now + lineIdx}`;
    const lineStart = cue.startTime;
    const lineEnd = Math.max(Number((lineStart + 0.15).toFixed(2)), cue.endTime);

    const hasJapaneseChars = /[\u3040-\u30ff\u4e00-\u9faf]/.test(cue.text);
    const isRomaji = !hasJapaneseChars && isRomajiDefault;

    let words: KaraokeWord[];

    if (cue.words && cue.words.length > 0) {
      const wtTokens = cue.words.map((w) => w.text);
      const wtIsEn = classifyLineTokensEnglishVsRomaji(wtTokens);
      words = cue.words.map((wt, wIdx) => {
        const isTokJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(wt.text);
        const isEnTok = !isTokJp && Boolean(wtIsEn[wIdx]);
        const trans = offlineTranslateWord(wt.text, isRomaji, isEnTok);
        return {
          id: `word-${lineIdx}-${wIdx}-${now + lineIdx}`,
          text: wt.text,
          startTime: wt.startTime,
          endTime: Math.max(Number((wt.startTime + 0.04).toFixed(2)), wt.endTime),
          romanization: isEnTok ? wt.text : trans.romanization || (isRomaji ? wt.text : ''),
          japaneseText: isEnTok ? wt.text : trans.japaneseText || wt.text,
          ruby: isEnTok ? '' : trans.furigana || '',
          furigana: isEnTok ? '' : trans.furigana || '',
          translation: '',
          color: DEFAULT_WORD_COLOR,
        };
      });
    } else {
      const tokens = isRomaji
        ? cue.text.split(/\s+/).filter(Boolean)
        : segmentJapaneseText(cue.text);
      const safeTokens = tokens.length > 0 ? tokens : [cue.text];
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
          romanization: isEnTok ? tok : trans.romanization || (isRomaji ? tok : ''),
          japaneseText: isEnTok ? tok : trans.japaneseText || tok,
          ruby: isEnTok ? '' : trans.furigana || '',
          furigana: isEnTok ? '' : trans.furigana || '',
          translation: '',
          color: DEFAULT_WORD_COLOR,
        };
      });
    }

    const leadInDuration =
      lineIdx === 0
        ? lineStart >= 2.0
          ? 1.8
          : 0.5
        : lineStart - cues[lineIdx - 1].endTime >= 2.0
          ? 1.8
          : 0.4;

    const lineJapanese = isRomaji
      ? joinJapaneseTokensSmart(words.map((w) => w.japaneseText || w.text))
      : cue.text;
    const lineRomaji = words
      .map((w) => w.romanization || w.text)
      .filter(Boolean)
      .join(' ')
      .trim();

    return {
      id: lineId,
      text: cue.text,
      romanization: lineRomaji || cue.text,
      japaneseText: lineJapanese || cue.text,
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
 * Builds a complete KaraokeProject from any parsed 3rd-party transcript result.
 */
export function parsedTranscriptToProject(
  result: ParsedImportResult,
  fileName?: string,
  isRomajiDefault: boolean = true
): KaraokeProject {
  const now = Date.now();
  const cleanName = fileName ? fileName.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim() : '';
  const title = result.title || cleanName || 'Imported Transcript';
  const artist = result.artist || '';
  const lines = parsedCuesToKaraokeLines(result.cues, isRomajiDefault);
  const maxEnd = lines.length > 0 ? lines[lines.length - 1].endTime : 180;
  const duration =
    result.duration && result.duration > maxEnd ? result.duration : Math.max(180, Math.ceil(maxEnd + 5));

  const hasJpLines = lines.some((l) => /[\u3040-\u30ff\u4e00-\u9faf]/.test(l.text));

  return {
    version: '1.0',
    app: 'cokyday-karaoke-studio',
    type: 'word-sync-project',
    exportedAt: new Date().toISOString(),
    playbackRate: 1,
    activeLineIndex: 0,
    activeWordIndex: 0,
    song: {
      id: `imported-${now}`,
      title,
      artist,
      audioUrl: '',
      audioFileName: fileName || '',
      duration,
      theme: 'black',
      wipeColor: 'pink',
      ambientEffect: 'none',
      hitSoundMode: 'soft',
      hitSoundVolume: 50,
      cursorStyle: 'music',
      lyricFormat: hasJpLines ? 'nihongo' : isRomajiDefault ? 'romaji' : 'nihongo',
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

/**
 * Formats parsed cues into clean timestamped lines (HH:MM:SS.xx text) for transcript editors.
 */
export function formatCuesAsTimestampedText(cues: ParsedTranscriptCue[]): string {
  const fmt = (sec: number) => {
    const safe = Math.max(0, sec);
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const rem = (safe % 60).toFixed(2).padStart(5, '0');
    if (hrs > 0) {
      return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${rem}`;
    }
    return `${String(mins).padStart(2, '0')}:${rem}`;
  };
  return cues.map((c) => `${fmt(c.startTime)} - ${fmt(c.endTime)}  ${c.text}`).join('\n');
}
