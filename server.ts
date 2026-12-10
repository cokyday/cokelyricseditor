import express from 'express';
import path from 'path';
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import crypto from 'crypto';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import kuromoji from 'kuromoji';
import * as wanakana from 'wanakana';
import { Type, ThinkingLevel } from '@google/genai';
import {
  createMultiProviderAiClient,
  hasAnyConfiguredAiProvider,
  getConfiguredAiProviders,
  getAiConfigStatusSummary,
  validateSafeAiBaseUrl,
  cleanEnvKey,
} from './src/utils/multiAiProvider';
import {
  detectLocalWhisperStatus,
  downloadWhisperEngine,
  downloadWhisperModel,
  getWhisperDownloadProgress,
  resolveWhisperModelPresetId,
  transcribeWithLocalWhisperCli,
} from './src/utils/localWhisperManager';

const execFileAsync = promisify(execFile);

function getFfmpegBinaryPath(): string {
  const exeName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const resPath = typeof (process as any).resourcesPath === 'string' ? (process as any).resourcesPath : '';
  const selfDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.FFMPEG_PATH || '',
    resPath ? path.join(resPath, 'bin', exeName) : '',
    resPath ? path.join(resPath, exeName) : '',
    resPath ? path.join(resPath, 'app.asar.unpacked', 'node_modules', 'ffmpeg-static', exeName) : '',
    process.env.PORTABLE_EXECUTABLE_DIR ? path.join(process.env.PORTABLE_EXECUTABLE_DIR, exeName) : '',
    process.versions?.electron ? path.join(path.dirname(process.execPath), exeName) : '',
    path.join(selfDir, 'bin', exeName),
    path.join(process.cwd(), 'dist-electron', 'bin', exeName),
    path.join(process.cwd(), 'node_modules', 'ffmpeg-static', exeName),
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // Ignore unreadable candidate
    }
  }
  return 'ffmpeg';
}
import {
  offlineTranslateWord,
  segmentJapaneseText,
  isLikelyEnglishText,
  classifyLineTokensEnglishVsRomaji,
  joinJapaneseTokensSmart,
  estimateVocalMoraCount,
  distributeMoraWordTimings,
} from './src/utils/offlineJapaneseTranslator';
import {
  searchAndFetchHelloProLyrics,
  fetchHelloProLyricsByUrl,
  extractHelloProWikiPageTitleFromUrl,
  searchMultipleHelloProLyrics,
  alignSyncedTimingsToWikiLyrics,
  findComplementaryWikiReading,
  applyWikiColorsToFormattedWords,
  computeCrossScriptPairSim,
  HelloProWikiLyricsResult,
} from './src/utils/helloProLyricsWiki';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolvePortableEnvPaths(): string[] {
  const candidates = [
    process.env.PORTABLE_ENV_PATH || '',
    process.env.PORTABLE_EXECUTABLE_DIR ? path.join(process.env.PORTABLE_EXECUTABLE_DIR, '.env') : '',
    process.versions?.electron ? path.join(path.dirname(process.execPath), '.env') : '',
    path.join(process.cwd(), '.env'),
  ];
  return Array.from(new Set(candidates.map((p) => p.trim()).filter(Boolean)));
}

function loadPortableEnv(): void {
  dotenv.config();
  for (const envPath of resolvePortableEnvPaths()) {
    try {
      if (fs.existsSync(envPath)) {
        dotenv.config({ path: envPath, override: true });
      }
    } catch {
      // Ignore unreadable env candidate
    }
  }
}

loadPortableEnv();

const app = express();
const PORT = process.env.NODE_ENV === 'production' ? (Number(process.env.PORT) || 3000) : 3000;

// Increase JSON body limits for audio data
app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ limit: '100mb', extended: true }));

const ai = createMultiProviderAiClient(
  loadPortableEnv,
  async (p) =>
    transcribeWithLocalWhisperCli({
      envFilePath: resolveWritableEnvPath(),
      ffmpegPath: getFfmpegBinaryPath(),
      audioBase64: p.audioBase64,
      mimeType: p.mimeType,
      requestedModel: p.model,
      promptHint: p.promptHint,
      languageHint: p.languageHint,
    }),
  async (jpText: string) => {
    try {
      const tok = await getKuromojiTokenizer().catch(() => null);
      if (!tok) return '';
      return convertJapaneseLineWithKuromoji(tok, jpText).romanization || '';
    } catch {
      return '';
    }
  }
);

function isFatalApiError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  const status = err?.status || err?.code;
  return (
    status === 401 ||
    status === 403 ||
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('permission_denied') ||
    (msg.includes('invalid_argument') && msg.includes('api key'))
  );
}

function isQuotaError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  const status = err?.status || err?.code;
  return (
    status === 429 ||
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTimeoutError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('timed out') ||
    msg.includes('timeout') ||
    err?.name === 'AbortError' ||
    err?.name === 'TimeoutError'
  );
}

function isHighDemand503Error(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  const status = err?.status || err?.code;
  return (
    status === 503 ||
    msg.includes('"code":503') ||
    msg.includes(' 503') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded')
  );
}

function isTransientAiError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  const status = err?.status || err?.code;
  return (
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    isHighDemand503Error(err) ||
    isQuotaError(err) ||
    msg.includes('"code":500') ||
    msg.includes('"code":502') ||
    msg.includes('"code":504') ||
    msg.includes('temporar') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('socket hang up') ||
    msg.includes('fetch failed')
  );
}

function extractCleanAiErrorMessage(err: any): string {
  const raw = String(err?.message || err || '').trim();
  if (!raw) return 'Unexpected AI service error';

  const jsonStart = raw.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsedErr = JSON.parse(raw.slice(jsonStart));
      const nestedMsg = parsedErr?.error?.message || parsedErr?.message;
      const nestedCode = parsedErr?.error?.code || parsedErr?.code;
      if (typeof nestedMsg === 'string' && nestedMsg.trim()) {
        const cleanNested = nestedMsg.trim().replace(/\s+/g, ' ');
        if (nestedCode === 503 || /high demand|unavailable|overloaded/i.test(cleanNested)) {
          return 'AI server temporarily experiencing high demand (503)';
        }
        if (nestedCode === 429 || /quota|rate limit|resource_exhausted/i.test(cleanNested)) {
          return 'AI quota or rate limit reached (429)';
        }
        return cleanNested.length > 140 ? `${cleanNested.slice(0, 137)}...` : cleanNested;
      }
    } catch {
      // Fall through to pattern detection
    }
  }

  if (isHighDemand503Error(err)) {
    return 'AI server temporarily experiencing high demand (503)';
  }
  if (isQuotaError(err)) {
    return 'AI quota or rate limit reached (429)';
  }
  if (isTimeoutError(err)) {
    return 'AI request timed out';
  }

  const singleLine = raw.replace(/\s+/g, ' ').trim();
  return singleLine.length > 140 ? `${singleLine.slice(0, 137)}...` : singleLine;
}

function parseModelJson<T = any>(rawText: string): T {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch (err) {
    // Recover bounded JSON object/array if surrounding text exists
    const objStart = cleaned.indexOf('{');
    const objEnd = cleaned.lastIndexOf('}');
    if (objStart !== -1 && objEnd > objStart) {
      try {
        return JSON.parse(cleaned.slice(objStart, objEnd + 1)) as T;
      } catch {
        // continue to partial line salvage
      }
    }
    const arrStart = cleaned.indexOf('[');
    const arrEnd = cleaned.lastIndexOf(']');
    if (arrStart !== -1 && arrEnd > arrStart) {
      try {
        return JSON.parse(cleaned.slice(arrStart, arrEnd + 1)) as T;
      } catch {
        // continue
      }
    }
    throw err;
  }
}

/**
 * Cleans user-pasted lyric text (which often comes from lyric websites containing
 * group member / singer labels, [Verse]/[Chorus] tags, Genius headers, timestamps,
 * or web junk) into clean 100% lyric lines ready for strict AI timestamp alignment.
 */
function sanitizeReferenceLyricsForGuide(rawGuide: unknown): string[] {
  if (typeof rawGuide !== 'string' || !rawGuide.trim()) return [];
  const junkStandaloneRegex =
    /^(?:you might also like|see .+ live|get tickets.*|embed|\d*\s*embed|share|contributors?|\d+\s+contributors?.*|lyrics? powered by.*|submit corrections|how to format lyrics|add to favorites|translations?|romanization|romaji|kanji|hiragana|katakana|japanese|english|indonesian|instrumental|interlude|guitar solo|piano solo|intro|outro|verse(?:\s*\d+)?|pre-?chorus(?:\s*\d+)?|post-?chorus(?:\s*\d+)?|chorus(?:\s*\d+)?|bridge(?:\s*\d+)?|hook(?:\s*\d+)?|refrain|rap|solo|all|both|everyone|全員|みんな|サビ|aメロ|bメロ|cメロ|イントロ|アウトロ|間奏|genius|azlyrics|musixmatch|lyrical nonsense|uta-net|utamap|j-lyric|all rights reserved)$/i;

  const cleaned: string[] = [];
  for (const rawLine of rawGuide.split(/\r?\n/)) {
    let line = rawLine
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\u00A0/g, ' ')
      .trim();
    if (!line) continue;

    // Strip LRC / leading timestamps & Enhanced LRC inline word timestamps if present
    line = line.replace(/^(?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]\s*)+/, '').trim();
    line = line.replace(/^(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?\s+(?=\S)/, '').trim();
    line = line.replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, ' ').trim();
    if (!line) continue;

    // Skip URLs, copyright credits, Genius contributor headers, or pure decorative dividers
    if (
      /^https?:\/\//i.test(line) ||
      /^[-=_*~♪♫★☆•・\s]+$/.test(line) ||
      /^\d+\s+contributors?/i.test(line) ||
      /^(?:written|composed|arranged|produced|lyrics)\s+by\s*:/i.test(line) ||
      /^[©℗]/i.test(line) ||
      /^[^\n]{1,70}\s+-\s+[^\n]{1,70}\s+lyrics$/i.test(line)
    ) {
      continue;
    }

    // Strip trailing Genius Embed suffix glued onto final line (e.g. "arigatou42Embed")
    line = line.replace(/\d*Embed$/, '').trim();
    if (!line) continue;

    // Strip ALL bracketed/lenticular/curly singer, member-code, or section tags ANYWHERE in the line
    // e.g. "[Na/Is/Ii/Ab/Fu/Yas/Yag/Ic] MEMORII [Na/Is/Ii/Fu/Yas/Yag/Ic] satte yuku kedo" -> "MEMORII satte yuku kedo"
    line = line
      .replace(/\[[^\]]{1,160}\]/g, ' ')
      .replace(/【[^】]{1,160}】/g, ' ')
      .replace(/\{[^}]{1,160}\}/g, ' ')
      .trim();
    if (!line) continue;

    // Strip parenthesized singer/group/section markers ANYWHERE in the line while keeping real backing vocals like "(Yeah!)" / "(Oh oh)"
    line = line
      .replace(/\(([^()]{1,160})\)/g, (full, innerRaw: string) => {
        const inner = innerRaw.trim();
        if (!inner) return ' ';
        if (
          /^(?:verse|pre-?chorus|post-?chorus|chorus|bridge|intro|outro|hook|instrumental|interlude|solo|rap|all|both|everyone|ensemble|choir|全員|みんな|サビ|aメロ|bメロ|cメロ|x\d+|\d+x)(?:[\s:：-].*)?$/i.test(
            inner
          )
        ) {
          return ' ';
        }
        const slashCount = (inner.match(/\//g) || []).length;
        if (slashCount >= 2 && !/[!?。、]/.test(inner)) {
          return ' ';
        }
        if (
          slashCount === 1 &&
          /^[A-Z\u3040-\u30ff\u4e00-\u9faf][^/!?。、]{0,18}\s*\/\s*[A-Z\u3040-\u30ff\u4e00-\u9faf][^/!?。、]{0,18}$/.test(
            inner
          )
        ) {
          return ' ';
        }
        if (/^[A-Z][A-Za-z0-9._-]{0,14}(?:\s*[,&・]\s*[A-Z][A-Za-z0-9._-]{0,14})+$/.test(inner)) {
          return ' ';
        }
        return full;
      })
      .trim();

    // Strip bare unbracketed 3+ member-initial slash clusters anywhere in a line (e.g. "Na/Is/Ii/Fu/Yas")
    line = line.replace(/(?:^|\s)(?:[A-Z\u3040-\u30ff\u4e00-\u9faf][A-Za-z0-9\u3040-\u30ff\u4e00-\u9faf._-]{0,8}\s*\/\s*){2,}[A-Z\u3040-\u30ff\u4e00-\u9faf][A-Za-z0-9\u3040-\u30ff\u4e00-\u9faf._-]{0,8}:?(?=\s|$)/g, ' ');

    // Strip leading single-singer parenthesis prefix before lyric (e.g. "(Miku) lyric")
    line = line
      .replace(/^\((?!yeah|oh|ah|uh|wow|hey|la|na|oo+h?|a+h+)[A-Za-z0-9\u3040-\u30ff\u4e00-\u9faf\s&/,.-]{1,40}\)\s+(?=\S)/i, '')
      .trim();

    // Strip inline group/section colon tags anywhere (e.g. "All: ...", "全員: ...")
    line = line.replace(/\b(?:all|both|everyone|solo|rap|chorus|verse\s*\d*|pre-?chorus\s*\d*|bridge|全員|みんな)[:：]\s*/gi, ' ');

    // Strip leading "Singer Name: actual lyric" or "Member 1 & Member 2: actual lyric" (ignoring timestamps like "0:12")
    const colonPrefix = line.match(/^([^:：]{1,65})[:：]\s*(.*)$/);
    if (colonPrefix) {
      const prefix = colonPrefix[1].trim();
      const rest = colonPrefix[2].trim();
      const looksLikeTime = /^\d+$/.test(prefix);
      const wordCount = prefix.split(/\s+/).filter(Boolean).length;
      if (!looksLikeTime && wordCount <= 5 && !/[!?。、]/.test(prefix)) {
        if (!rest) continue; // Standalone "Member A:" label
        line = rest;
      }
    }

    line = line.replace(/\s+/g, ' ').trim();
    if (!line || junkStandaloneRegex.test(line)) continue;
    cleaned.push(line);
  }
  return cleaned;
}

function serverPhoneticNorm(line: string): string {
  const clean = (line || '').trim();
  if (!clean) return '';
  const rom = /[\u3040-\u30ff\u4e00-\u9faf]/.test(clean) ? wanakana.toRomaji(clean) : clean;
  return rom
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/ou/g, 'o')
    .replace(/oo/g, 'o')
    .replace(/uu/g, 'u')
    .replace(/ei/g, 'e')
    .replace(/wo/g, 'o')
    .replace(/si/g, 'shi')
    .replace(/ti/g, 'chi')
    .replace(/tu/g, 'tsu')
    .replace(/hu/g, 'fu')
    .replace(/([bcdfghjklmnpqrstvwxyz])\1+/g, '$1');
}

function serverBigramSim(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return a[0] === b[0] ? 0.5 : 0;
  const setA = new Set<string>();
  for (let i = 0; i < a.length - 1; i++) setA.add(a.slice(i, i + 2));
  let hits = 0;
  for (let i = 0; i < b.length - 1; i++) {
    if (setA.has(b.slice(i, i + 2))) hits++;
  }
  return (2 * hits) / (a.length - 1 + (b.length - 1));
}

function serverLinePairSim(a: string, b: string): number {
  const sa = (a || '').toLowerCase().replace(/[\s()\[\]{}<>「」『』.,!?'"`・…—–\-♪♫、。\u3000]+/g, '');
  const sb = (b || '').toLowerCase().replace(/[\s()\[\]{}<>「」『』.,!?'"`・…—–\-♪♫、。\u3000]+/g, '');
  const pa = serverPhoneticNorm(a);
  const pb = serverPhoneticNorm(b);
  return Math.max(serverBigramSim(sa, sb), serverBigramSim(pa, pb));
}

function tokenizeLineForWords(text: string, isRomaji: boolean): string[] {
  const clean = (text || '').trim();
  if (!clean) return [];
  const hasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(clean);
  if (isRomaji || !hasJp) {
    const ws = clean.split(/\s+/).filter(Boolean);
    return ws.length > 0 ? ws : [clean];
  }
  if (clean.split(/\s+/).filter(Boolean).length > 1) {
    return clean.split(/\s+/).filter(Boolean);
  }
  const seg = segmentJapaneseText(clean);
  return seg.length > 0 ? seg : [clean];
}

/**
 * Eliminates extreme per-word AI timing glitches (e.g. a 4-mora word collapsed to 40ms
 * or a 1-mora particle stalled past 2s) while preserving genuine held notes and breath gaps.
 */
function balanceAiWordDurations<T extends { startTime: number; endTime: number }>(
  words: T[],
  tokens: string[],
  lineStart: number,
  lineEnd: number,
  readingHints?: Array<string | undefined>
): T[] {
  if (!Array.isArray(words) || words.length <= 1) return words;
  const n = words.length;
  const firstS = Math.max(lineStart, words[0].startTime);
  const lastE = Math.min(lineEnd, Math.max(firstS + 0.12, words[n - 1].endTime));
  const activeSpan = Math.max(0.12, lastE - firstS);
  const morae = tokens.map((tok, i) => Math.max(0.4, estimateVocalMoraCount(tok, readingHints?.[i])));
  const totalMora = morae.reduce((a, b) => a + b, 0) || n;
  const meanRate = activeSpan / totalMora;

  // Preserve original inter-word gaps (breaths) proportionally while correcting word durations
  const rawGaps = words.slice(0, -1).map((w, i) => Math.max(0, words[i + 1].startTime - w.endTime));
  const rawDurs = words.map((w, i) => Math.max(0.03, w.endTime - w.startTime));
  const gapTotal = rawGaps.reduce((a, b) => a + b, 0);
  const sungBudget = Math.max(0.08, activeSpan - gapTotal);

  const floors = morae.map((m) =>
    Math.min((sungBudget / n) * 0.72, Math.max(0.095, m * Math.min(meanRate, 0.28) * 0.45))
  );
  const ceils = morae.map((m, i) =>
    i === n - 1
      ? Math.max(1.15, m * Math.max(meanRate, 0.35) * 2.05)
      : Math.max(0.75, m * Math.max(meanRate, 0.32) * 1.8)
  );

  // Only adjust if at least one word clearly breaches believable vocal pace bounds
  const hasOutlier = rawDurs.some((d, i) => d < floors[i] - 0.015 || d > ceils[i] + 0.05);
  if (!hasOutlier) return words;

  const adjusted = [...rawDurs];
  for (let pass = 0; pass < 3; pass++) {
    let excess = 0;
    const free: number[] = [];
    for (let i = 0; i < n; i++) {
      if (adjusted[i] < floors[i]) {
        excess -= floors[i] - adjusted[i];
        adjusted[i] = floors[i];
      } else if (adjusted[i] > ceils[i]) {
        excess += adjusted[i] - ceils[i];
        adjusted[i] = ceils[i];
      } else {
        free.push(i);
      }
    }
    if (Math.abs(excess) < 0.005 || free.length === 0) break;
    const freeMoraSum = free.reduce((acc, idx) => acc + morae[idx], 0) || free.length;
    for (const idx of free) {
      adjusted[idx] = Math.max(floors[idx], Math.min(ceils[idx], adjusted[idx] + excess * (morae[idx] / freeMoraSum)));
    }
  }

  const adjSum = adjusted.reduce((a, b) => a + b, 0) || sungBudget;
  const scale = sungBudget / adjSum;
  let cursor = firstS;
  return words.map((w, i) => {
    const dur = Math.max(0.04, adjusted[i] * scale);
    const sTime = cursor;
    const eTime = i === n - 1 ? Math.max(sTime + 0.04, lastE) : Math.max(sTime + 0.04, sTime + dur);
    cursor = eTime + (i < n - 1 ? rawGaps[i] : 0);
    return {
      ...w,
      startTime: Number(sTime.toFixed(3)),
      endTime: Number(eTime.toFixed(3)),
    };
  });
}

function remapAiWordsToTargetTokens(
  aiWords: any[] | undefined,
  targetTokens: string[],
  lineStart: number,
  lineEnd: number,
  readingHints?: Array<string | undefined>
): any[] | undefined {
  if (!Array.isArray(aiWords) || aiWords.length === 0 || targetTokens.length === 0) {
    return undefined;
  }

  // Clean & validate AI words relative to lineStart..lineEnd
  let sorted = [...aiWords]
    .filter((w) => w && (w.text === undefined || String(w.text).trim().length > 0))
    .map((w) => ({
      text: String(w.text || '').trim(),
      startTime: Number(w.startTime),
      endTime: Number(w.endTime),
      color: w.color,
    }))
    .filter((w) => Number.isFinite(w.startTime) && Number.isFinite(w.endTime))
    .sort((a, b) => a.startTime - b.startTime);

  if (sorted.length === 0) return undefined;

  const lineSpan = Math.max(0.15, lineEnd - lineStart);

  // Detect 0-based relative word timestamps inside an offset line (e.g. words=[0.0..2.8] while lineStart=42.1)
  if (lineStart > 2.0 && sorted[0].startTime < 0.8 && sorted[sorted.length - 1].endTime <= lineSpan + 1.2) {
    sorted = sorted.map((w) => ({
      ...w,
      startTime: Number((w.startTime + lineStart).toFixed(3)),
      endTime: Number((w.endTime + lineStart).toFixed(3)),
    }));
  }

  // Reject wildly out-of-bounds or collapsed AI word timings
  const inBoundsCount = sorted.filter(
    (w) => w.endTime >= lineStart - 0.6 && w.startTime <= lineEnd + 0.6 && w.endTime > w.startTime
  ).length;
  if (inBoundsCount < Math.max(1, Math.floor(sorted.length * 0.5))) {
    return undefined;
  }

  // Clamp sorted AI words smoothly inside [lineStart, lineEnd] while preserving natural inter-word breath pauses
  let wCursor = lineStart;
  const clampedAi = sorted.map((w, idx) => {
    const rem = sorted.length - 1 - idx;
    const maxEnd = Math.max(lineStart + 0.03, lineEnd - rem * 0.025);
    const s = Math.max(wCursor, Math.min(w.startTime, maxEnd - 0.025));
    const rawDur = w.endTime > w.startTime ? Math.max(0.03, w.endTime - w.startTime) : 0.08;
    const candidateEnd = Math.max(s + 0.03, Math.min(maxEnd, w.endTime > s ? w.endTime : s + rawDur));
    const e = idx === sorted.length - 1
      ? Math.max(s + 0.03, Math.min(lineEnd, w.endTime > s ? w.endTime : Math.max(s + 0.05, lineEnd - 0.1)))
      : candidateEnd;
    wCursor = e;
    return { ...w, startTime: Number(s.toFixed(3)), endTime: Number(e.toFixed(3)) };
  });

  // Only reject genuinely degenerate timestamps (all collapsed near zero span on a long line)
  const aiTotalSpan = Math.max(0.01, clampedAi[clampedAi.length - 1].endTime - clampedAi[0].startTime);
  if (clampedAi.length >= 3 && lineSpan >= 1.0 && aiTotalSpan < 0.08) {
    return undefined;
  }

  const targetWeights = targetTokens.map((t, idx) =>
    Math.max(0.2, estimateVocalMoraCount(readingHints?.[idx] || t))
  );
  const targetTotalMora = targetWeights.reduce((a, b) => a + b, 0) || targetTokens.length;

  if (clampedAi.length === targetTokens.length) {
    return balanceAiWordDurations(
      clampedAi.map((w, idx) => ({
        ...w,
        text: targetTokens[idx],
      })),
      targetTokens,
      lineStart,
      lineEnd,
      readingHints
    );
  }

  // Remap targetTokens onto AI's real vocal timing curve using cumulative mora progress
  const aiTotalMora = clampedAi.reduce((acc, w) => acc + Math.max(0.2, estimateVocalMoraCount(w.text || 'a')), 0) || clampedAi.length;

  const aiAnchors: Array<{ frac0: number; frac1: number; start: number; end: number }> = [];
  let accAi = 0;
  for (const w of clampedAi) {
    const m = Math.max(0.2, estimateVocalMoraCount(w.text || 'a'));
    const f0 = accAi / aiTotalMora;
    accAi += m;
    const f1 = accAi / aiTotalMora;
    aiAnchors.push({ frac0: f0, frac1: f1, start: w.startTime, end: w.endTime });
  }

  const interpAiTime = (frac: number): number => {
    const f = Math.max(0, Math.min(1, frac));
    for (const seg of aiAnchors) {
      if (f <= seg.frac1 + 1e-6) {
        const local = Math.max(1e-6, seg.frac1 - seg.frac0);
        const r = Math.max(0, Math.min(1, (f - seg.frac0) / local));
        return seg.start + r * (seg.end - seg.start);
      }
    }
    return clampedAi[clampedAi.length - 1].endTime;
  };

  let accTgt = 0;
  let prevEnd = lineStart;
  const mapped = targetTokens.map((tok, idx) => {
    const sTime = idx === 0 ? Math.max(lineStart, clampedAi[0].startTime) : prevEnd;
    accTgt += targetWeights[idx];
    const f1 = accTgt / targetTotalMora;
    const rawEnd = idx === targetTokens.length - 1
      ? Math.max(sTime + 0.03, clampedAi[clampedAi.length - 1].endTime)
      : Math.max(sTime + 0.03, interpAiTime(f1));
    const maxEnd = lineEnd - (targetTokens.length - 1 - idx) * 0.025;
    const finalEnd = Math.min(Math.max(sTime + 0.03, maxEnd), rawEnd);
    prevEnd = finalEnd;
    return {
      text: tok,
      startTime: Number(sTime.toFixed(3)),
      endTime: Number(finalEnd.toFixed(3)),
    };
  });
  return balanceAiWordDurations(mapped, targetTokens, lineStart, lineEnd, readingHints);
}

/**
 * Enforces 100% alignment to cleaned user reference lines while preserving
 * AI vocal onset/offset timestamps using monotonic phonetic DP alignment
 * (so off-by-1 or merged AI lines never cascade drift across the song).
 */
function alignAiLinesToExactReference(
  aiLines: any[],
  referenceLines: string[],
  isRomaji: boolean,
  maxAllowedTime: number = 0,
  options?: {
    pairedTranslations?: string[];
    pairedAlts?: string[];
    pairedReadings?: string[];
  }
): any[] {
  if (!Array.isArray(referenceLines) || referenceLines.length === 0) return aiLines;

  const refHasAnyJp = referenceLines.some((l) => /[\u3040-\u30ff\u4e00-\u9faf]/.test(l));
  const shouldUseExactRefText = isRomaji ? !refHasAnyJp : refHasAnyJp;

  const rawList = Array.isArray(aiLines) ? aiLines : [];
  if (rawList.length === 0) return [];

  // Convert compact `wordStarts` array (if model emitted it) into standard `words` objects
  const normalizedAi = rawList.map((aiLine) => {
    const lineStart = Number(aiLine?.startTime) || 0;
    const lineEnd = Math.max(lineStart + 0.2, Number(aiLine?.endTime) || lineStart + 2.5);
    let words = Array.isArray(aiLine?.words) ? aiLine.words : undefined;

    if ((!words || words.length === 0) && Array.isArray(aiLine?.wordStarts) && aiLine.wordStarts.length > 0) {
      const tokens = tokenizeLineForWords(String(aiLine?.text || ''), isRomaji);
      const ws = aiLine.wordStarts.map((v: any) => Number(v)).filter((v: number) => Number.isFinite(v));
      if (ws.length >= 2 && Math.abs(ws.length - tokens.length) <= Math.max(2, Math.floor(tokens.length * 0.3))) {
        const useCount = Math.min(ws.length, tokens.length);
        const built: any[] = [];
        for (let k = 0; k < useCount; k++) {
          const s = ws[k];
          const e = k < useCount - 1 ? Math.max(s + 0.04, ws[k + 1]) : Math.max(s + 0.06, lineEnd);
          built.push({ text: tokens[k], startTime: s, endTime: e });
        }
        words = built;
      }
    }

    return {
      ...aiLine,
      startTime: lineStart,
      endTime: lineEnd,
      ...(words ? { words } : {}),
    };
  });

  // Sort chronologically
  const sortedAi = [...normalizedAi].sort((a, b) => a.startTime - b.startTime);
  const N = referenceLines.length;
  const M = sortedAi.length;

  const hasTranslations = Boolean(options?.pairedTranslations?.some((t) => Boolean(t && t.trim())));
  const aiLooksMostlyEnglish =
    M >= 2 &&
    !sortedAi.some((l) => /[\u3040-\u30ff\u4e00-\u9faf]/.test(String(l?.text || ''))) &&
    sortedAi.filter((l) => isLikelyEnglishText(String(l?.text || ''))).length >= Math.max(2, Math.floor(M * 0.55));
  const refLooksJapaneseOrRomaji =
    N >= 2 &&
    (refHasAnyJp ||
      referenceLines.filter((l) => isLikelyEnglishText(l)).length < Math.max(1, Math.floor(N * 0.45)));
  const isCrossLangNoTranslation = aiLooksMostlyEnglish && refLooksJapaneseOrRomaji && !hasTranslations;

  const refVsAiSim = (rStart: number, rCount: number, aiText: string): number => {
    const refJoined = referenceLines.slice(rStart, rStart + rCount).join(' ');
    let best = serverLinePairSim(refJoined, aiText);
    if (options?.pairedTranslations || options?.pairedAlts || options?.pairedReadings) {
      const altJoined = options.pairedAlts
        ? options.pairedAlts.slice(rStart, rStart + rCount).filter(Boolean).join(' ')
        : '';
      const readJoined = options.pairedReadings
        ? options.pairedReadings.slice(rStart, rStart + rCount).filter(Boolean).join(' ')
        : '';
      const trJoined = options.pairedTranslations
        ? options.pairedTranslations.slice(rStart, rStart + rCount).filter(Boolean).join(' ')
        : '';
      if (altJoined || readJoined || trJoined) {
        best = Math.max(
          best,
          computeCrossScriptPairSim(aiText, refJoined, altJoined, undefined, readJoined || undefined, trJoined || undefined)
        );
      }
    }
    return best;
  };

  // Fast 1:1 path ONLY when counts match AND diagonal similarity confirms zero shifted/split lines
  if (M === N) {
    const diagAvg =
      sortedAi.reduce((sum, aiL, idx) => sum + refVsAiSim(idx, 1, String(aiL?.text || '')), 0) /
      Math.max(1, N);
    if (diagAvg >= 0.28 || !shouldUseExactRefText || isCrossLangNoTranslation) {
      return sortedAi.map((aiLine, idx) => {
        const refText = referenceLines[idx];
        const finalText = shouldUseExactRefText ? refText : (String(aiLine?.text || '').trim() || refText);
        const refTokens = tokenizeLineForWords(finalText, isRomaji);
        const mappedWords = remapAiWordsToTargetTokens(aiLine?.words, refTokens, aiLine.startTime, aiLine.endTime);

        return {
          ...aiLine,
          text: finalText,
          ...(mappedWords ? { words: mappedWords } : {}),
        };
      });
    }
  }

  // Monotonic DP alignment supporting 1:1, 2:1 (AI merged 2 ref lines), 1:2 (AI split 1 ref line), and skips
  const simMatrix: number[][] = Array.from({ length: N }, (_, i) =>
    Array.from({ length: M }, (_, j) => refVsAiSim(i, 1, String(sortedAi[j]?.text || '')))
  );

  const NEG_INF = -1e9;
  const cols = M + 1;
  const dp = new Float64Array((N + 1) * cols).fill(NEG_INF);
  const bt = new Uint8Array((N + 1) * cols);
  dp[0] = 0;

  for (let i = 0; i <= N; i++) {
    for (let j = 0; j <= M; j++) {
      const cur = dp[i * cols + j];
      if (cur <= NEG_INF / 2) continue;

      const posPenalty = Math.abs(i / Math.max(1, N) - j / Math.max(1, M)) * 0.16;

      if (i < N && j < M) {
        const s = simMatrix[i][j];
        const reward = s >= 0.25 ? s * 2.2 : s * 0.75 - 0.1;
        const nv = cur + reward - posPenalty;
        const idxNext = (i + 1) * cols + (j + 1);
        if (nv > dp[idxNext]) {
          dp[idxNext] = nv;
          bt[idxNext] = 1;
        }
      }

      if (i + 1 < N && j < M) {
        const combSim = refVsAiSim(i, 2, String(sortedAi[j]?.text || ''));
        if (combSim >= 0.35) {
          const nv = cur + combSim * 2.6 - 0.12 - posPenalty;
          const idxNext = (i + 2) * cols + (j + 1);
          if (nv > dp[idxNext]) {
            dp[idxNext] = nv;
            bt[idxNext] = 2;
          }
        }
      }

      if (i < N && j + 1 < M && sortedAi[j + 1].startTime - sortedAi[j].endTime <= 4.5) {
        const combSim = refVsAiSim(i, 1, `${sortedAi[j]?.text || ''} ${sortedAi[j + 1]?.text || ''}`);
        if (combSim >= 0.35) {
          const nv = cur + combSim * 2.6 - 0.12 - posPenalty;
          const idxNext = (i + 1) * cols + (j + 2);
          if (nv > dp[idxNext]) {
            dp[idxNext] = nv;
            bt[idxNext] = 3;
          }
        }
      }

      if (i < N) {
        const idxNext = (i + 1) * cols + j;
        if (cur - 0.24 > dp[idxNext]) {
          dp[idxNext] = cur - 0.24;
          bt[idxNext] = 4;
        }
      }

      if (j < M) {
        const idxNext = i * cols + (j + 1);
        if (cur - 0.18 > dp[idxNext]) {
          dp[idxNext] = cur - 0.18;
          bt[idxNext] = 5;
        }
      }
    }
  }

  const assigned: Array<{ text?: string; startTime: number; endTime: number; words?: any[] } | null> = new Array(N).fill(null);
  let ci = N;
  let cj = M;
  let anchorHits = 0;

  while (ci > 0 || cj > 0) {
    const op = bt[ci * cols + cj];
    if (op === 1 && ci > 0 && cj > 0) {
      const s = simMatrix[ci - 1][cj - 1];
      const aiL = sortedAi[cj - 1];
      if (s >= 0.2) {
        const refText = referenceLines[ci - 1];
        const finalText = shouldUseExactRefText ? refText : (String(aiL?.text || '').trim() || refText);
        const refTokens = tokenizeLineForWords(finalText, isRomaji);
        assigned[ci - 1] = {
          text: finalText,
          startTime: aiL.startTime,
          endTime: aiL.endTime,
          words: remapAiWordsToTargetTokens(aiL?.words, refTokens, aiL.startTime, aiL.endTime),
        };
        anchorHits++;
      }
      ci -= 1;
      cj -= 1;
    } else if (op === 2 && ci >= 2 && cj > 0) {
      const aiL = sortedAi[cj - 1];
      const m1 = Math.max(1, estimateVocalMoraCount(referenceLines[ci - 2]));
      const m2 = Math.max(1, estimateVocalMoraCount(referenceLines[ci - 1]));
      const span = Math.max(0.5, aiL.endTime - aiL.startTime);
      const splitT = aiL.startTime + (m1 / (m1 + m2)) * span;
      assigned[ci - 2] = {
        text: shouldUseExactRefText ? referenceLines[ci - 2] : referenceLines[ci - 2],
        startTime: aiL.startTime,
        endTime: Math.max(aiL.startTime + 0.25, splitT - 0.03),
      };
      assigned[ci - 1] = {
        text: shouldUseExactRefText ? referenceLines[ci - 1] : referenceLines[ci - 1],
        startTime: Math.min(aiL.endTime - 0.25, splitT + 0.02),
        endTime: aiL.endTime,
      };
      anchorHits += 2;
      ci -= 2;
      cj -= 1;
    } else if (op === 3 && ci > 0 && cj >= 2) {
      const a1 = sortedAi[cj - 2];
      const a2 = sortedAi[cj - 1];
      const refText = referenceLines[ci - 1];
      const mergedWords = a1.words && a2.words ? [...a1.words, ...a2.words] : undefined;
      const refTokens = tokenizeLineForWords(refText, isRomaji);
      const sT = a1.startTime;
      const eT = Math.max(a1.startTime + 0.3, a2.endTime);
      assigned[ci - 1] = {
        text: refText,
        startTime: sT,
        endTime: eT,
        words: remapAiWordsToTargetTokens(mergedWords, refTokens, sT, eT),
      };
      anchorHits++;
      ci -= 1;
      cj -= 2;
    } else if (op === 4 && ci > 0) {
      ci -= 1;
    } else if (op === 5 && cj > 0) {
      cj -= 1;
    } else {
      break;
    }
  }

  // Fallback if text completely mismatches (e.g. translated English captions vs Romaji/Japanese without Wiki translations):
  // Map mora-proportionally across actual vocal cues instead of blind linear index mapping or ignoring instrumental gaps!
  if (anchorHits < Math.max(2, Math.floor(N * 0.2)) || (isCrossLangNoTranslation && anchorHits < Math.floor(N * 0.35))) {
    const syncMoraWeights = sortedAi.map((l) => Math.max(2, estimateVocalMoraCount(String(l?.text || ''))));
    const totalSyncMora = syncMoraWeights.reduce((a, b) => a + b, 0) || sortedAi.length;
    const syncCheckpoints: Array<{ f0: number; f1: number; start: number; end: number }> = [];
    let accS = 0;
    for (let k = 0; k < M; k++) {
      const f0 = accS / totalSyncMora;
      accS += syncMoraWeights[k];
      const f1 = accS / totalSyncMora;
      syncCheckpoints.push({ f0, f1, start: sortedAi[k].startTime, end: sortedAi[k].endTime });
    }
    const mapFrac = (f: number): number => {
      const cl = Math.max(0, Math.min(1, f));
      for (const cp of syncCheckpoints) {
        if (cl <= cp.f1 + 1e-6) {
          const loc = Math.max(1e-6, cp.f1 - cp.f0);
          return cp.start + Math.max(0, Math.min(1, (cl - cp.f0) / loc)) * (cp.end - cp.start);
        }
      }
      return syncCheckpoints[syncCheckpoints.length - 1].end;
    };
    const refWeights = referenceLines.map((rt) => Math.max(2, estimateVocalMoraCount(rt)));
    const totalRefMora = refWeights.reduce((a, b) => a + b, 0) || N;
    let accR = 0;
    let prevEnd = 0;
    return referenceLines.map((refText, i) => {
      const f0 = accR / totalRefMora;
      accR += refWeights[i];
      const f1 = accR / totalRefMora;
      let startTime = Number(mapFrac(f0).toFixed(2));
      let endTime = Number(mapFrac(f1).toFixed(2));
      if (i > 0 && startTime < prevEnd + 0.03) startTime = Number((prevEnd + 0.03).toFixed(2));
      const maxBelievable = startTime + Math.max(4.5, Math.min(9.5, refWeights[i] * 0.42 + 1.8));
      endTime = Number(Math.max(startTime + 0.35, Math.min(endTime, maxBelievable)).toFixed(2));
      if (maxAllowedTime > 0) {
        if (startTime > maxAllowedTime - 0.2) startTime = Math.max(0, Number((maxAllowedTime - 0.25).toFixed(2)));
        if (endTime > maxAllowedTime) endTime = Number(maxAllowedTime.toFixed(2));
        if (endTime <= startTime) startTime = Math.max(0, Number((endTime - 0.15).toFixed(2)));
      }
      prevEnd = endTime;
      return { text: refText, startTime, endTime };
    });
  }

  // Cap excessive solo/interlude tails on matched anchors BEFORE gap-filling so gaps stay aligned to vocal boundaries
  for (let i = 0; i < N; i++) {
    const slot = assigned[i];
    if (!slot || (slot.words && slot.words.length > 0)) continue;
    const mora = estimateVocalMoraCount(slot.text || referenceLines[i]);
    const maxBelievable = slot.startTime + Math.max(4.5, Math.min(9.5, mora * 0.42 + 1.8));
    if (slot.endTime > maxBelievable) {
      slot.endTime = Number(Math.max(slot.startTime + 0.3, maxBelievable).toFixed(2));
    }
  }

  // Interpolate local unmatched reference lines cleanly inside enclosing matched anchors weighted by vocal morae
  const startFloor = Math.max(0, sortedAi[0].startTime);
  const endCeil = maxAllowedTime > 0 ? Math.min(maxAllowedTime, sortedAi[M - 1].endTime) : sortedAi[M - 1].endTime;
  let kIdx = 0;
  while (kIdx < N) {
    if (assigned[kIdx]) {
      kIdx++;
      continue;
    }
    const gStart = kIdx;
    while (kIdx < N && !assigned[kIdx]) kIdx++;
    const gEnd = kIdx - 1;
    const prevA = gStart > 0 ? assigned[gStart - 1] : null;
    const nextA = kIdx < N ? assigned[kIdx] : null;
    const spanS = prevA ? prevA.endTime + 0.04 : startFloor;
    const spanE = nextA ? Math.max(spanS + (gEnd - gStart + 1) * 0.45, nextA.startTime - 0.04) : Math.max(spanS + 1.5, endCeil);
    const weights = Array.from({ length: gEnd - gStart + 1 }, (_, d) => Math.max(2, estimateVocalMoraCount(referenceLines[gStart + d])));
    const totalW = weights.reduce((a, b) => a + b, 0) || weights.length;
    const avgNatural = weights.reduce((a, w) => a + Math.max(1.8, Math.min(5.2, w * 0.28 + 0.6)), 0);
    const rawSpan = Math.max(0.4, spanE - spanS);
    const effSpan = prevA && nextA && rawSpan > avgNatural * 1.9 ? Math.min(rawSpan, avgNatural) : rawSpan;

    let cur = spanS;
    for (let d = 0; d < weights.length; d++) {
      const slice = (weights[d] / totalW) * effSpan;
      assigned[gStart + d] = {
        text: referenceLines[gStart + d],
        startTime: Number(cur.toFixed(2)),
        endTime: Number(Math.max(cur + 0.3, cur + slice - 0.04).toFixed(2)),
      };
      cur += slice;
    }
  }

  let prevEnd = 0;
  return assigned.map((slot, i) => {
    const refText = slot?.text || referenceLines[i];
    const mora = estimateVocalMoraCount(refText);
    let sT = Number((slot?.startTime ?? prevEnd + 0.04).toFixed(2));
    let eT = Number((slot?.endTime ?? sT + 2.5).toFixed(2));
    if (i > 0 && sT < prevEnd + 0.02) sT = Number((prevEnd + 0.02).toFixed(2));
    if (!slot?.words || slot.words.length === 0) {
      const maxBelievable = sT + Math.max(4.5, Math.min(9.5, mora * 0.42 + 1.8));
      eT = Math.min(eT, Number(maxBelievable.toFixed(2)));
    }
    if (eT <= sT + 0.25) eT = Number((sT + 0.3).toFixed(2));
    if (maxAllowedTime > 0) {
      if (sT > maxAllowedTime - 0.2) sT = Math.max(0, Number((maxAllowedTime - 0.25).toFixed(2)));
      if (eT > maxAllowedTime) eT = Number(maxAllowedTime.toFixed(2));
      if (eT <= sT) sT = Math.max(0, Number((eT - 0.15).toFixed(2)));
    }
    prevEnd = eT;
    return {
      text: refText,
      startTime: sT,
      endTime: eT,
      ...(slot?.words ? { words: slot.words } : {}),
    };
  });
}

interface ExtractedYouTubeAudio {
  base64: string;
  mimeType: string;
  durationSec: number;
}

const YT_AUDIO_CACHE_TTL_MS = 5 * 60 * 1000;
const ytAudioOnlyCache = new Map<string, { data: ExtractedYouTubeAudio; cachedAt: number }>();

/**
 * Extracts ONLY the compressed audio stream in the background from a YouTube video ID
 * via InnerTube audio-only adaptiveFormats + chunked range download + ffmpeg mono MP3 transcode.
 * Never downloads or sends video frames.
 */
async function extractYouTubeAudioOnly(
  videoId: string,
  hintDurationSec = 0
): Promise<ExtractedYouTubeAudio | null> {
  if (!videoId) return null;
  const cached = ytAudioOnlyCache.get(videoId);
  if (cached && Date.now() - cached.cachedAt < YT_AUDIO_CACHE_TTL_MS) {
    return cached.data;
  }

  const t0 = Date.now();
  let apiKey = '';
  try {
    const watchRes = await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(5500),
    });
    if (watchRes.ok) {
      const watchHtml = await watchRes.text();
      const keyMatch = watchHtml.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
      if (keyMatch?.[1]) apiKey = keyMatch[1];
    }
  } catch (err: any) {
    console.warn(`YouTube watch metadata check failed for audio-only (${videoId}):`, err?.message || err);
  }
  if (!apiKey) return null;

  const clientProfiles = [
    {
      name: 'ANDROID_VR',
      clientName: 'ANDROID_VR',
      clientVersion: '1.60.19',
      userAgent: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
      osName: 'Android',
      osVersion: '12L',
    },
    {
      name: 'IOS',
      clientName: 'IOS',
      clientVersion: '20.10.4',
      userAgent: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
      osName: 'iPhone',
      osVersion: '18.3.2',
    },
    {
      name: 'ANDROID',
      clientName: 'ANDROID',
      clientVersion: '20.10.38',
      userAgent: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
      osName: 'Android',
      osVersion: '14',
    },
    {
      name: 'TVHTML5',
      clientName: 'TVHTML5',
      clientVersion: '7.20250219.16.00',
      userAgent: 'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.81 TV Safari/537.36',
      osName: 'Tizen',
      osVersion: '6.0',
    },
  ];

  let pickedStream: {
    url: string;
    mimeType: string;
    contentLength: number;
    durationSec: number;
    ua: string;
  } | null = null;
  let rawBuffer: Buffer | null = null;

  for (const prof of clientProfiles) {
    try {
      const clientPayload: Record<string, any> = {
        clientName: prof.clientName,
        clientVersion: prof.clientVersion,
        osName: prof.osName,
        osVersion: prof.osVersion,
        hl: 'en',
        gl: 'US',
      };
      const contextPayload: Record<string, any> = { client: clientPayload };
      const playerRes = await fetch(
        `https://www.youtube.com/youtubei/v1/player?key=${encodeURIComponent(apiKey)}&prettyPrint=false`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': prof.userAgent,
          },
          body: JSON.stringify({
            videoId,
            context: contextPayload,
            contentCheckOk: true,
            racyCheckOk: true,
          }),
          signal: AbortSignal.timeout(6500),
        }
      );
      if (!playerRes.ok) continue;
      const pData: any = await playerRes.json();
      const status = pData?.playabilityStatus?.status;
      if (status !== 'OK') {
        console.log(`YouTube audio-only (${prof.name}) status=${status} for ${videoId}; trying next client.`);
        continue;
      }

      const adaptive: any[] = Array.isArray(pData?.streamingData?.adaptiveFormats)
        ? pData.streamingData.adaptiveFormats
        : [];
      const audioCandidates = adaptive
        .filter((f) => {
          const mt = String(f?.mimeType || '').toLowerCase();
          const len = Number(f?.contentLength) || 0;
          return mt.startsWith('audio/') && typeof f?.url === 'string' && f.url.length > 0 && len <= 20 * 1024 * 1024;
        })
        .sort((a, b) => {
          const aMp4 = String(a?.mimeType || '').includes('audio/mp4') ? 0 : 1;
          const bMp4 = String(b?.mimeType || '').includes('audio/mp4') ? 0 : 1;
          if (aMp4 !== bMp4) return aMp4 - bMp4;
          return (Number(a?.bitrate) || 999999) - (Number(b?.bitrate) || 999999);
        });

      const best = audioCandidates[0];
      if (!best?.url) continue;

      const durSec =
        Number(pData?.videoDetails?.lengthSeconds) ||
        Math.round((Number(best?.approxDurationMs) || 0) / 1000) ||
        hintDurationSec ||
        0;
      const candidateStream = {
        url: best.url as string,
        mimeType: String(best.mimeType || 'audio/mp4').split(';')[0].trim(),
        contentLength: Number(best.contentLength) || 0,
        durationSec: durSec,
        ua: prof.userAgent,
      };

      let downloaded: Buffer | null = null;
      try {
        if (candidateStream.contentLength > 0) {
          const total = candidateStream.contentLength;
          const chunkSize = 512 * 1024;
          const ranges: Array<[number, number]> = [];
          for (let s = 0; s < total; s += chunkSize) {
            ranges.push([s, Math.min(total - 1, s + chunkSize - 1)]);
          }
          const chunks: Array<Buffer | null> = new Array(ranges.length).fill(null);
          const BATCH_SIZE = 4;
          for (let b = 0; b < ranges.length; b += BATCH_SIZE) {
            const slice = ranges.slice(b, b + BATCH_SIZE);
            await Promise.all(
              slice.map(async ([s, e], offset) => {
                const sep = candidateStream.url.includes('?') ? '&' : '?';
                const rUrl = `${candidateStream.url}${sep}range=${s}-${e}`;
                const rRes = await fetch(rUrl, {
                  headers: { 'User-Agent': candidateStream.ua },
                  signal: AbortSignal.timeout(8000),
                });
                if (!rRes.ok) {
                  throw new Error(`Audio chunk ${s}-${e} HTTP ${rRes.status}`);
                }
                const ab = await rRes.arrayBuffer();
                chunks[b + offset] = Buffer.from(ab);
              })
            );
          }
          if (chunks.every((c) => c !== null)) {
            downloaded = Buffer.concat(chunks as Buffer[]);
          }
        } else {
          const rRes = await fetch(candidateStream.url, {
            headers: { 'User-Agent': candidateStream.ua },
            signal: AbortSignal.timeout(10000),
          });
          if (rRes.ok) {
            const ab = await rRes.arrayBuffer();
            if (ab.byteLength <= 20 * 1024 * 1024) {
              downloaded = Buffer.from(ab);
            }
          }
        }
      } catch (err: any) {
        console.warn(`Audio-only download (${prof.name}) failed for ${videoId}:`, err?.message || err);
        downloaded = null;
      }

      if (downloaded && downloaded.length > 0) {
        pickedStream = candidateStream;
        rawBuffer = downloaded;
        break;
      }
    } catch {
      // Try next InnerTube profile
    }
  }

  if (!pickedStream || !rawBuffer || rawBuffer.length === 0) return null;

  const tmpId = `${videoId.replace(/[^a-zA-Z0-9_-]/g, '')}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const inExt = pickedStream.mimeType.includes('webm') ? 'webm' : 'm4a';
  const inPath = path.join(os.tmpdir(), `yt_aud_in_${tmpId}.${inExt}`);
  const outPath = path.join(os.tmpdir(), `yt_aud_out_${tmpId}.mp3`);

  let result: ExtractedYouTubeAudio | null = null;
  try {
    await fs.promises.writeFile(inPath, rawBuffer);
    const bitrate = (pickedStream.durationSec || hintDurationSec) > 300 ? '48k' : '64k';
    await execFileAsync(
      getFfmpegBinaryPath(),
      ['-y', '-i', inPath, '-vn', '-ac', '1', '-ar', '22050', '-b:a', bitrate, '-f', 'mp3', outPath],
      { timeout: 15000 }
    );
    const mp3Buf = await fs.promises.readFile(outPath);
    if (mp3Buf.length > 0 && mp3Buf.length <= 18 * 1024 * 1024) {
      result = {
        base64: mp3Buf.toString('base64'),
        mimeType: 'audio/mp3',
        durationSec: pickedStream.durationSec,
      };
    }
  } catch (err: any) {
    console.warn(`ffmpeg audio-only transcode skipped for ${videoId}:`, err?.message || err);
    if (rawBuffer.length <= 7 * 1024 * 1024) {
      result = {
        base64: rawBuffer.toString('base64'),
        mimeType: pickedStream.mimeType,
        durationSec: pickedStream.durationSec,
      };
    }
  } finally {
    fs.promises.unlink(inPath).catch(() => {});
    fs.promises.unlink(outPath).catch(() => {});
  }

  if (result) {
    if (ytAudioOnlyCache.size >= 6) {
      const oldest = ytAudioOnlyCache.keys().next().value;
      if (oldest) ytAudioOnlyCache.delete(oldest);
    }
    ytAudioOnlyCache.set(videoId, { data: result, cachedAt: Date.now() });
    console.log(
      `Background audio-only ready for ${videoId}: ${result.mimeType}, ${(result.base64.length * 0.75 / 1024).toFixed(0)} KB in ${Date.now() - t0}ms`
    );
  }
  return result;
}

interface DraftLyricLine {
  text: string;
  romanization?: string;
  japaneseText?: string;
  furigana?: string;
  translation?: string;
  startTime: number;
  endTime: number;
  hasAuthenticWordTimings?: boolean;
  words?: Array<{
    text: string;
    startTime: number;
    endTime: number;
    color?: string;
    romanization?: string;
    japaneseText?: string;
    furigana?: string;
  }>;
}

/**
 * Refines a draft already built by the No-AI background pipeline (Wiki / Captions / LRCLIB / Calibrated Timings)
 * OR Pass-1 audio lines with precision AI word-by-word ("ws", "we") timestamps:
 * 1. Pre-segments lines with Kuromoji/Romaji tokens so AI word boxes match final karaoke words 1:1.
 * 2. When unsynced draft + audio/video are available, runs a lean Pass 1 line-timing pass first so every chunk has tight vocal anchors.
 * 3. Runs Pass 2 in parallel ~26-line chunks outputting lean { i, s, e, ws, we } directly from the sung vocals.
 */
async function refineNoAiDraftWithAi(
  draftLines: DraftLyricLine[],
  opts: {
    songTitle?: string;
    artist?: string;
    duration?: number;
    isRomaji: boolean;
    sourceLabel?: string;
    hasSyncedAnchors: boolean;
    preserveExactLineText: boolean;
    audioData?: { base64: string; mimeType: string } | null;
    fallbackFileUri?: string;
  }
): Promise<{ lines: DraftLyricLine[]; refinedByAi: boolean; refinedModel?: string; usedAudio: boolean; quotaHit?: boolean }> {
  loadPortableEnv();
  if (!Array.isArray(draftLines) || draftLines.length === 0 || !hasAnyConfiguredAiProvider()) {
    return { lines: draftLines, refinedByAi: false, usedAudio: false };
  }

  // Zero-token short-circuit when ALL lines already carry authentic word-level timestamps (enhanced LRC / YouTube tOffsetMs)
  if (
    draftLines.every(
      (l) =>
        l.hasAuthenticWordTimings === true &&
        Array.isArray(l.words) &&
        l.words.length > 0 &&
        l.words.every((w) => typeof w.startTime === 'number' && typeof w.endTime === 'number' && w.endTime > w.startTime)
    )
  ) {
    return { lines: draftLines, refinedByAi: true, refinedModel: 'native-word-sync', usedAudio: false };
  }

  const jpRegex = /[\u3040-\u30ff\u4e00-\u9faf]/;
  const maxAllowed =
    typeof opts.duration === 'number' && Number.isFinite(opts.duration) && opts.duration > 1
      ? Math.max(1, opts.duration - 0.15)
      : 0;

  // Step A: Pre-segment word boxes deterministically (Kuromoji for JP, clean whitespace for Romaji)
  // so `w[]` matches final karaoke word boxes 1:1 AND Step 6 won't overwrite AI timestamps later.
  const tokenizer = await getKuromojiTokenizer().catch(() => null);

  interface WordSlotMeta {
    text: string;
    romanization: string;
    japaneseText: string;
    furigana: string;
  }

  const lineWordMetas: WordSlotMeta[][] = draftLines.map((l) => {
    const rawLineText = String(l.text || '').trim();
    const rawHasJp = jpRegex.test(rawLineText);
    const jpSource =
      l.japaneseText && jpRegex.test(l.japaneseText)
        ? l.japaneseText
        : rawHasJp
          ? rawLineText
          : '';
    const lineEn = !rawHasJp && isLikelyEnglishText(rawLineText, jpSource || undefined);

    if (
      Array.isArray(l.words) &&
      l.words.length > 0 &&
      l.words.every((w) => String(w?.text || '').trim().length > 0 && Boolean(w?.romanization) && Boolean(w?.japaneseText))
    ) {
      return l.words.map((w) => ({
        text: String(w.text).trim(),
        romanization: String(w.romanization || '').trim(),
        japaneseText: String(w.japaneseText || '').trim(),
        furigana: String(w.furigana || '').trim(),
      }));
    }

    if (!opts.isRomaji && rawHasJp && tokenizer && !rawLineText.includes(' ')) {
      const conv = convertJapaneseLineWithKuromoji(tokenizer, rawLineText);
      if (conv.words.length > 0) {
        return conv.words.map((kw) => ({
          text: kw.japaneseText || kw.text,
          romanization: kw.romanization || '',
          japaneseText: kw.japaneseText || kw.text,
          furigana: kw.furigana || '',
        }));
      }
    }

    const kuroCompanion = jpSource && tokenizer ? convertJapaneseLineWithKuromoji(tokenizer, jpSource) : null;

    const rawToks = tokenizeLineForWords(rawLineText, opts.isRomaji);
    const safeToks = rawToks.length > 0 ? rawToks : [rawLineText || '...'];
    const tokEnFlags = classifyLineTokensEnglishVsRomaji(safeToks, jpSource || undefined);

    if (opts.isRomaji && jpSource && (tokenizer || (kuroCompanion && kuroCompanion.words.length > 0))) {
      const aligned = alignRomajiTokensToJapaneseWithKuromoji(
        tokenizer,
        safeToks,
        jpSource,
        tokEnFlags,
        kuroCompanion?.words
      );
      return safeToks.map((tok, tIdx) => ({
        text: tok,
        romanization: tok,
        japaneseText: aligned[tIdx]?.japaneseText || tok,
        furigana: aligned[tIdx]?.furigana || '',
      }));
    }

    return safeToks.map((tok, tIdx) => {
      const isTokJp = jpRegex.test(tok);
      const isEn = !isTokJp && (lineEn || Boolean(tokEnFlags[tIdx]));
      if (isEn) {
        return { text: tok, romanization: tok, japaneseText: tok, furigana: '' };
      }
      if (isTokJp && tokenizer) {
        const kt = convertJapaneseLineWithKuromoji(tokenizer, tok);
        return {
          text: tok,
          romanization: kt.romanization || tok,
          japaneseText: tok,
          furigana: kt.furigana || '',
        };
      }
      const tr = offlineTranslateWord(tok, !isTokJp && opts.isRomaji, false);
      return {
        text: tok,
        romanization: tr.romanization || (isTokJp ? '' : tok),
        japaneseText: isTokJp ? tok : (tr.japaneseText || tok),
        furigana: tr.furigana || '',
      };
    });
  });

  const lineTokensList: string[][] = lineWordMetas.map((metas) => metas.map((m) => m.text));

  const hasInlineAudio = Boolean(opts.audioData?.base64 && opts.audioData?.mimeType);
  const hasFileUriAudio = !hasInlineAudio && Boolean(opts.fallbackFileUri);
  const hasAnyAudioMedia = hasInlineAudio || hasFileUriAudio;

  const audioMediaPart: any = hasInlineAudio
    ? {
        inlineData: {
          mimeType: opts.audioData!.mimeType,
          data: opts.audioData!.base64,
        },
      }
    : hasFileUriAudio
      ? {
          fileData: {
            fileUri: opts.fallbackFileUri!,
            mimeType: 'video/mp4',
          },
          videoMetadata: {
            fps: 0.05,
          },
        }
      : null;

  // Working line boundaries (may be upgraded by Pass 1 if draft had NO synced anchors)
  let workingBounds: Array<{ s: number; e: number }> = draftLines.map((l) => ({
    s: Number((Number(l.startTime) || 0).toFixed(2)),
    e: Number((Number(l.endTime) || (Number(l.startTime) || 0) + 2.5).toFixed(2)),
  }));
  let lineAnchorsReliable = opts.hasSyncedAnchors;

  // Pass 1 (Line Window Anchoring): When draft came from plain/Wiki/mora estimates without synced timestamps
  // AND we have real audio/video media, quickly lock [s, e] per line first using flash-lite MINIMAL (zero thinking tokens).
  if (hasAnyAudioMedia && audioMediaPart && !opts.hasSyncedAnchors && draftLines.length >= 4) {
    try {
      const pass1Input = draftLines.map((l, idx) => ({
        i: idx,
        t: String(l.text || '').trim(),
      }));
      const pass1Schema = {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            i: { type: Type.INTEGER },
            s: { type: Type.NUMBER },
            e: { type: Type.NUMBER },
          },
          required: ['i', 's', 'e'],
        },
      };
      const pass1Prompt = `Align vocal start ("s") and end ("e") in seconds (${maxAllowed > 0 ? `0..${opts.duration?.toFixed(2)}s` : 'start..end'}) for "${opts.songTitle || 'Song'}" (0..${pass1Input.length - 1}):
${JSON.stringify(pass1Input)}`;
      const activePrimaryProvider = getConfiguredAiProviders()[0];
      const isWhisperPass1 = activePrimaryProvider === 'whisper';
      const pass1Models = isWhisperPass1
        ? [
            {
              model: 'whisper-local',
              thinking: ThinkingLevel.LOW,
              timeoutMs: 0,
            },
          ]
        : [
            { model: 'gemini-3.1-flash-lite', thinking: ThinkingLevel.LOW, timeoutMs: 28000 },
            { model: 'gemini-4-hydrogen', thinking: ThinkingLevel.LOW, timeoutMs: 36000 },
          ];
      for (const p1Cfg of pass1Models) {
        try {
          const p1Res = await withTimeout(
            ai.models.generateContent({
              model: p1Cfg.model,
              contents: { parts: [audioMediaPart, { text: pass1Prompt }] },
              config: {
                systemInstruction:
                  'Align each lyric line 1:1 to vocal onset "s" and offset "e" (decimal seconds). Output JSON array.',
                responseMimeType: 'application/json',
                responseSchema: pass1Schema,
                thinkingConfig: { thinkingLevel: p1Cfg.thinking },
              },
            }),
            p1Cfg.timeoutMs,
            `Pass-1 audio line sync (${p1Cfg.model})`
          );
          const p1Parsed = p1Res.text ? parseModelJson<Array<{ i: number; s: number; e: number }>>(p1Res.text) : null;
          if (Array.isArray(p1Parsed) && p1Parsed.length >= Math.max(2, Math.floor(draftLines.length * 0.65))) {
            let applied = 0;
            for (const row of p1Parsed) {
              if (typeof row?.i === 'number' && row.i >= 0 && row.i < workingBounds.length && Number.isFinite(row.s) && Number.isFinite(row.e) && row.e > row.s) {
                workingBounds[row.i] = {
                  s: Number(Math.max(0, row.s).toFixed(2)),
                  e: Number(Math.max(row.s + 0.18, maxAllowed > 0 ? Math.min(maxAllowed, row.e) : row.e).toFixed(2)),
                };
                applied++;
              }
            }
            if (applied >= Math.max(2, Math.floor(draftLines.length * 0.6))) {
              lineAnchorsReliable = true;
              console.log(`Pass-1 audio line anchors locked ${applied}/${draftLines.length} lines via ${p1Cfg.model}.`);
            }
            break;
          }
        } catch (p1Err: any) {
          console.warn(`Pass-1 audio line sync (${p1Cfg.model}) skipped:`, p1Err?.message || p1Err);
          if (isFatalApiError(p1Err) || isQuotaError(p1Err)) break;
        }
      }
    } catch {
      // Proceed with initial workingBounds
    }
  }

  // Pass 2: Token-efficient word-by-word ("ws", "we") alignment in focused chunks
  // Slice inline audio via ffmpeg OR fileData via videoMetadata startOffset/endOffset (fps=0.05) into focused ~8-line windows (~20-32s audio) to prevent long-clip drift & timeouts!
  const numChunks = hasAnyAudioMedia
    ? Math.max(1, Math.ceil(draftLines.length / 8))
    : Math.max(1, Math.ceil(draftLines.length / 55));
  const CHUNK_SIZE = Math.max(1, Math.ceil(draftLines.length / numChunks));

  const refinedMap = new Map<
    number,
    { s: number; e: number; ws: number[]; we: number[] }
  >();
  let usedModelName: string | undefined;
  let usedAudioSuccessfully = false;
  let abortQuotaError = false;

  const wordAlignSchema = {
    type: Type.ARRAY,
    items: {
      type: Type.OBJECT,
      properties: {
        i: { type: Type.INTEGER },
        s: { type: Type.NUMBER },
        e: { type: Type.NUMBER },
        ws: { type: Type.ARRAY, items: { type: Type.NUMBER } },
        we: { type: Type.ARRAY, items: { type: Type.NUMBER } },
      },
      required: ['i', 's', 'e', 'ws', 'we'],
    },
  };

  const activePass2Provider = getConfiguredAiProviders()[0];
  const isWhisperPass2 = activePass2Provider === 'whisper';
  const modelsToTry: Array<{ model: string; thinking: ThinkingLevel; useAudio: boolean; timeoutMs: number }> = hasAnyAudioMedia
    ? isWhisperPass2
      ? [
          { model: 'whisper-local', thinking: ThinkingLevel.LOW, useAudio: true, timeoutMs: 0 },
        ]
      : [
          { model: 'gemini-4-hydrogen', thinking: ThinkingLevel.LOW, useAudio: true, timeoutMs: 42000 },
          { model: 'gemini-3.1-flash-lite', thinking: ThinkingLevel.LOW, useAudio: true, timeoutMs: 36000 },
        ]
    : opts.hasSyncedAnchors
      ? []
      : [
          { model: 'gemini-3.1-flash-lite', thinking: ThinkingLevel.MINIMAL, useAudio: false, timeoutMs: 14000 },
        ];

  const buildSystemInstruction = (listeningAudio: boolean, clipLocalRange?: string) => `Karaoke word synchronizer. Preserve "i". Output compact JSON {i,s,e,ws,we} rounded to 2 decimals; ws/we length must equal w length 1:1.
- ${clipLocalRange ? `Clip is local ${clipLocalRange}; timestamps in 0..clipDur.` : listeningAudio ? 'Listen carefully to the actual vocals in the audio/video and adjust s/e (typically within +/-1.4s of draft) to match real vocal onset and decay.' : 'Trim s/e within +/-0.55s of draft.'}
- Match actual singing pace per syllable/word: avoid collapsing multi-syllable words under 0.14s or stalling short particles past ~0.9s; hold genuine sustained vowels/endings and leave natural inter-word breath gaps (ws[k+1]>we[k]).`;

  const chunkStarts: number[] = [];
  for (let startIdx = 0; startIdx < draftLines.length; startIdx += CHUNK_SIZE) {
    chunkStarts.push(startIdx);
  }

  // Write full inline audio once to /tmp if we can slice per-chunk windows for multi-chunk audio tracks
  // (Skip slicing for Offline Whisper so Pass-2 reuses the full-song cached Whisper tokens in 0ms instead of running CLI 12x!)
  let inlineTmpAudioPath: string | null = null;
  const sliceCleanupPaths: string[] = [];
  const shouldSliceInlineAudio = hasInlineAudio && !isWhisperPass2 && lineAnchorsReliable && chunkStarts.length > 1;
  if (shouldSliceInlineAudio && opts.audioData?.base64) {
    try {
      const mimeLower = opts.audioData.mimeType.toLowerCase();
      const ext = mimeLower.includes('wav') ? 'wav' : mimeLower.includes('ogg') ? 'ogg' : mimeLower.includes('webm') ? 'webm' : mimeLower.includes('mp4') || mimeLower.includes('m4a') ? 'm4a' : 'mp3';
      const p = path.join(os.tmpdir(), `chunk_src_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`);
      await fs.promises.writeFile(p, Buffer.from(opts.audioData.base64, 'base64'));
      inlineTmpAudioPath = p;
      sliceCleanupPaths.push(p);
    } catch {
      inlineTmpAudioPath = null;
    }
  }

  const processChunk = async (startIdx: number) => {
    if (abortQuotaError) return;
    const endIdx = Math.min(draftLines.length, startIdx + CHUNK_SIZE);

    // Zero-token chunk skip if every line in this chunk already has authentic word timings
    const chunkAlreadyWordSynced = draftLines
      .slice(startIdx, endIdx)
      .every(
        (l) =>
          l.hasAuthenticWordTimings === true &&
          Array.isArray(l.words) &&
          l.words.length > 0
      );
    if (chunkAlreadyWordSynced) {
      for (let i = startIdx; i < endIdx; i++) {
        const l = draftLines[i];
        refinedMap.set(i, {
          s: l.startTime,
          e: l.endTime,
          ws: (l.words || []).map((w) => w.startTime),
          we: (l.words || []).map((w) => w.endTime),
        });
      }
      return;
    }

    const absBounds = workingBounds.slice(startIdx, endIdx);
    const minChunkS = Math.max(0, Math.min(...absBounds.map((b) => b.s)));
    const maxChunkE = Math.max(...absBounds.map((b) => b.e));

    // Optionally slice inline MP3 for this exact phrase window
    let chunkClipOffset = 0;
    let chunkClipDur = 0;
    let chunkMediaPart: any = audioMediaPart;
    let chunkIsClipLocal = false;

    if (inlineTmpAudioPath && maxChunkE > minChunkS + 0.5) {
      const sliceStart = Math.max(0, Number((minChunkS - 1.25).toFixed(2)));
      const sliceEnd = maxAllowed > 0
        ? Math.min(maxAllowed, Number((maxChunkE + 1.25).toFixed(2)))
        : Number((maxChunkE + 1.25).toFixed(2));
      const sliceDur = Number((sliceEnd - sliceStart).toFixed(2));
      if (sliceDur >= 2.0) {
        const slicePath = path.join(os.tmpdir(), `chunk_sl_${startIdx}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.mp3`);
        sliceCleanupPaths.push(slicePath);
        try {
          await execFileAsync(
            getFfmpegBinaryPath(),
            ['-y', '-ss', String(sliceStart), '-t', String(sliceDur), '-i', inlineTmpAudioPath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', '-f', 'mp3', slicePath],
            { timeout: 8000 }
          );
          const slBuf = await fs.promises.readFile(slicePath);
          if (slBuf.length > 512) {
            chunkClipOffset = sliceStart;
            chunkClipDur = sliceDur;
            chunkIsClipLocal = true;
            chunkMediaPart = {
              inlineData: {
                mimeType: 'audio/mp3',
                data: slBuf.toString('base64'),
              },
            };
          }
        } catch {
          // Fall back cleanly to full inline audio
        }
      }
    } else if (hasFileUriAudio && lineAnchorsReliable && chunkStarts.length > 1 && maxChunkE > minChunkS + 0.5) {
      const clipStartSec = Math.max(0, Math.floor(minChunkS - 1.5));
      const clipEndSec = maxAllowed > 0
        ? Math.min(Math.ceil(maxAllowed), Math.ceil(maxChunkE + 1.5))
        : Math.ceil(maxChunkE + 1.5);
      if (clipEndSec > clipStartSec + 2) {
        chunkClipOffset = clipStartSec;
        chunkClipDur = clipEndSec - clipStartSec;
        chunkMediaPart = {
          fileData: {
            fileUri: opts.fallbackFileUri!,
            mimeType: 'video/mp4',
          },
          videoMetadata: {
            startOffset: `${clipStartSec}s`,
            endOffset: `${clipEndSec}s`,
            fps: 0.05,
          },
        };
      }
    }

    const absChunk = draftLines.slice(startIdx, endIdx).map((l, offset) => {
      const absIdx = startIdx + offset;
      const b = workingBounds[absIdx];
      return {
        i: absIdx,
        s: chunkIsClipLocal ? Number(Math.max(0, b.s - chunkClipOffset).toFixed(2)) : b.s,
        e: chunkIsClipLocal ? Number(Math.max(0.2, b.e - chunkClipOffset).toFixed(2)) : b.e,
        w: lineTokensList[absIdx],
      };
    });

    const absPromptChunk = chunkIsClipLocal
      ? draftLines.slice(startIdx, endIdx).map((l, offset) => {
          const absIdx = startIdx + offset;
          const b = workingBounds[absIdx];
          return { i: absIdx, s: b.s, e: b.e, w: absChunk[offset].w };
        })
      : absChunk;

    const absMeanS = absBounds.reduce((acc, b) => acc + b.s, 0) / Math.max(1, absBounds.length);
    const relMeanS = absMeanS - chunkClipOffset;

    for (const cfg of modelsToTry) {
      if (abortQuotaError) return;
      const attemptsAllowed = cfg.useAudio ? 1 : 2;
      const useLocalNow = cfg.useAudio && chunkIsClipLocal;
      const promptInputChunk = useLocalNow ? absChunk : absPromptChunk;
      const prompt = `${opts.songTitle || 'Song'} (${startIdx}..${endIdx - 1}, ${useLocalNow ? `0..${chunkClipDur.toFixed(1)}s` : maxAllowed > 0 ? `0..${opts.duration?.toFixed(1)}s` : 'auto'}):
${JSON.stringify(promptInputChunk)}`;

      for (let attempt = 1; attempt <= attemptsAllowed; attempt++) {
        try {
          const genCfg: any = {
            systemInstruction: buildSystemInstruction(
              cfg.useAudio,
              useLocalNow ? `0.00..${chunkClipDur.toFixed(2)}s` : undefined
            ),
            responseMimeType: 'application/json',
            responseSchema: wordAlignSchema,
            thinkingConfig: { thinkingLevel: cfg.thinking },
          };
          const contentsPayload: any =
            cfg.useAudio && chunkMediaPart
              ? { parts: [chunkMediaPart, { text: prompt }] }
              : prompt;

          const resAi = await withTimeout(
            ai.models.generateContent({
              model: cfg.model,
              contents: contentsPayload,
              config: genCfg,
            }),
            cfg.timeoutMs,
            `Word-detail ${cfg.useAudio ? 'audio' : 'text'} (${cfg.model})`
          );

          if (resAi.text) {
            const parsedChunk = parseModelJson<
              Array<{ i: number; s: number; e: number; ws?: number[]; we?: number[] }>
            >(resAi.text);
            if (Array.isArray(parsedChunk) && parsedChunk.length > 0) {
              // Detect whether Gemini returned clip-relative or song-absolute timestamps
              const validS = parsedChunk.map((p) => Number(p?.s)).filter((v) => Number.isFinite(v));
              const parsedMeanS = validS.reduce((a, b) => a + b, 0) / Math.max(1, validS.length);
              const needAddClipOffset =
                cfg.useAudio &&
                chunkClipOffset > 0 &&
                (useLocalNow ||
                  (chunkClipOffset > 4 && Math.abs(parsedMeanS - relMeanS) + 2.0 < Math.abs(parsedMeanS - absMeanS)));
              const addShift = needAddClipOffset ? chunkClipOffset : 0;

              for (const item of parsedChunk) {
                if (typeof item?.i === 'number' && item.i >= 0 && item.i < draftLines.length) {
                  const wsClean = Array.isArray(item.ws)
                    ? item.ws.map((v: any) => Number(v) + addShift).filter((v: number) => Number.isFinite(v))
                    : [];
                  const weClean = Array.isArray(item.we)
                    ? item.we.map((v: any) => Number(v) + addShift).filter((v: number) => Number.isFinite(v))
                    : [];
                  refinedMap.set(item.i, {
                    s: Number(item.s) + addShift,
                    e: Number(item.e) + addShift,
                    ws: wsClean,
                    we: weClean,
                  });
                }
              }
              if (cfg.useAudio) {
                usedModelName = cfg.model;
                usedAudioSuccessfully = true;
              } else if (!usedModelName) {
                usedModelName = cfg.model;
              }
              return;
            }
          }
          throw new Error(`Empty JSON from ${cfg.model}`);
        } catch (err: any) {
          console.warn(
            `Word-detail ${cfg.useAudio ? 'audio' : 'text'} (${cfg.model} chunk ${startIdx} attempt ${attempt}) skipped:`,
            err?.message || err
          );
          if (isFatalApiError(err) || isQuotaError(err)) {
            abortQuotaError = true;
            return;
          }
          if (!cfg.useAudio && attempt === 1 && isTransientAiError(err) && !isTimeoutError(err)) {
            await sleep(600);
            continue;
          }
          break;
        }
      }
    }
  };

  try {
    // Execute chunks in batches of 3 to balance RPM/TPM quota limits with reliable completion under request timeouts
    for (let b = 0; b < chunkStarts.length; b += 3) {
      if (abortQuotaError) break;
      await Promise.all(chunkStarts.slice(b, b + 3).map((startIdx) => processChunk(startIdx)));
    }
  } finally {
    for (const p of sliceCleanupPaths) {
      fs.promises.unlink(p).catch(() => {});
    }
  }

  console.log(
    `Pass-2 word sync finished: ${refinedMap.size}/${draftLines.length} lines (model=${usedModelName || 'none'}, usedAudio=${usedAudioSuccessfully}, chunks=${chunkStarts.length}, quotaHit=${abortQuotaError}).`
  );

  if (refinedMap.size === 0) {
    return { lines: draftLines, refinedByAi: false, usedAudio: false, quotaHit: abortQuotaError };
  }

  // Allow AI audio listening to refine line boundaries cleanly (wider allowance for Wiki DP alignment or Pass-1 AI bounds)
  const syncClampWindow = opts.hasSyncedAnchors
    ? (usedAudioSuccessfully
        ? (opts.sourceLabel === 'hellopro-wiki-match' ? 1.45 : 0.85)
        : 0.22)
    : (usedAudioSuccessfully ? 1.65 : 0.6);
  const resultLines: DraftLyricLine[] = draftLines.map((orig, idx) => {
    const ref = refinedMap.get(idx);
    if (!ref) return orig;

    const anchor = workingBounds[idx];
    const origS = Number.isFinite(anchor?.s) ? anchor.s : (Number.isFinite(orig.startTime) ? orig.startTime : 0);
    const origE = Number.isFinite(anchor?.e) && anchor.e > origS
      ? anchor.e
      : (Number.isFinite(orig.endTime) && orig.endTime > origS ? orig.endTime : origS + 2.5);

    let newS = Number.isFinite(ref.s) ? Math.max(0, ref.s) : origS;
    let newE = Number.isFinite(ref.e) ? ref.e : origE;

    if (lineAnchorsReliable) {
      newS = Math.max(origS - syncClampWindow, Math.min(origS + syncClampWindow, newS));
      newE = Math.max(origE - syncClampWindow, Math.min(origE + syncClampWindow, newE));
    }

    if (maxAllowed > 0) {
      newS = Math.min(maxAllowed - 0.2, newS);
      newE = Math.min(maxAllowed, newE);
    }
    if (newE <= newS + 0.16) {
      newE = Number((newS + Math.max(0.25, origE - origS)).toFixed(2));
      if (maxAllowed > 0 && newE > maxAllowed) {
        newE = maxAllowed;
        newS = Math.max(0, Number((newE - 0.2).toFixed(2)));
      }
    }

    newS = Number(newS.toFixed(2));
    newE = Number(newE.toFixed(2));

    // Only keep pre-existing word timings if they came from AUTHENTIC inline enhanced LRC/VTT tags and AI had no audio
    const origHasAuthenticWords =
      orig.hasAuthenticWordTimings === true &&
      !usedAudioSuccessfully &&
      Array.isArray(orig.words) &&
      orig.words.length > 0 &&
      orig.words.every((w) => typeof w.startTime === 'number' && typeof w.endTime === 'number' && w.endTime > w.startTime);

    const metas = lineWordMetas[idx];
    const tokens = lineTokensList[idx];
    const count = tokens.length;
    let nextWords: DraftLyricLine['words'] = orig.words;

    if (origHasAuthenticWords && Array.isArray(orig.words) && origE > origS + 0.05) {
      const origSpan = Math.max(0.05, (orig.endTime || origE) - (orig.startTime || origS));
      const newSpan = newE - newS;
      nextWords = orig.words.map((w) => {
        const wsFrac = Math.max(0, Math.min(1, ((w.startTime ?? origS) - origS) / origSpan));
        const weFrac = Math.max(wsFrac, Math.min(1, ((w.endTime ?? origE) - origS) / origSpan));
        const rs = Number((newS + wsFrac * newSpan).toFixed(3));
        const re = Number(Math.max(rs + 0.02, newS + weFrac * newSpan).toFixed(3));
        return { ...w, startTime: rs, endTime: re };
      });
    } else if (ref.ws.length >= 1) {
      if (count === 1) {
        nextWords = [
          {
            text: tokens[0],
            romanization: metas[0].romanization,
            japaneseText: metas[0].japaneseText,
            furigana: metas[0].furigana,
            startTime: newS,
            endTime: newE,
          },
        ];
      } else if (ref.ws.length === count) {
        // 1:1 exact word timings from AI (preserving real inter-word breath pauses via ref.we)
        const wsMin = ref.ws[0];
        const wsMax = ref.ws[ref.ws.length - 1];
        const looksRelative = wsMin >= 0 && wsMax < newS - 1.0 && wsMax <= newE - newS + 0.6;
        const rawWs = looksRelative ? ref.ws.map((t) => newS + t) : ref.ws;
        const hasValidWe = ref.we.length === count;
        const rawWe = hasValidWe ? (looksRelative ? ref.we.map((t) => newS + t) : ref.we) : [];

        const minWordDur = 0.035;
        let prevEndCursor = newS;
        const builtWords: NonNullable<DraftLyricLine['words']> = [];

        for (let k = 0; k < count; k++) {
          const remaining = count - 1 - k;
          const floorStart = k === 0 ? newS : Math.max(newS, prevEndCursor);
          const ceilStart = Math.max(floorStart, newE - (remaining + 1) * minWordDur);
          const wS = k === 0
            ? Number(Math.max(newS, Math.min(rawWs[0], Math.max(newS, newE - count * minWordDur))).toFixed(3))
            : Number(Math.min(Math.max(floorStart, rawWs[k]), ceilStart).toFixed(3));

          const nextTargetS = k < count - 1
            ? Math.max(wS + minWordDur, Math.min(newE - remaining * minWordDur, rawWs[k + 1]))
            : newE;

          let wE: number;
          if (hasValidWe && Number.isFinite(rawWe[k]) && rawWe[k] > wS) {
            const ceilEnd = k < count - 1 ? nextTargetS : newE;
            wE = Number(Math.max(wS + minWordDur, Math.min(ceilEnd, rawWe[k])).toFixed(3));
          } else {
            wE = Number(Math.max(wS + minWordDur, nextTargetS).toFixed(3));
          }

          prevEndCursor = wE;
          builtWords.push({
            text: tokens[k],
            romanization: metas[k].romanization,
            japaneseText: metas[k].japaneseText,
            furigana: metas[k].furigana,
            startTime: wS,
            endTime: wE,
          });
        }
        nextWords = balanceAiWordDurations(
          builtWords,
          tokens,
          newS,
          newE,
          metas.map((m) => m.furigana || m.romanization || undefined)
        );
      } else {
        // Count differs slightly: map AI's real onset/offset curve onto exact final tokens (NEVER discard!)
        const syntheticAiWords = ref.ws.map((wsVal, k) => {
          const looksRel = ref.ws[0] >= 0 && ref.ws[ref.ws.length - 1] < newS - 1.0;
          const absS = looksRel ? newS + wsVal : wsVal;
          const rawNextS = k < ref.ws.length - 1 ? (looksRel ? newS + ref.ws[k + 1] : ref.ws[k + 1]) : newE;
          const rawEnd = ref.we[k] !== undefined ? (looksRel ? newS + ref.we[k] : ref.we[k]) : rawNextS;
          const absE = Math.max(absS + 0.04, Math.min(newE, rawEnd));
          return { text: 'a', startTime: absS, endTime: absE };
        });
        const remapped = remapAiWordsToTargetTokens(
          syntheticAiWords,
          tokens,
          newS,
          newE,
          metas.map((m) => m.furigana || m.romanization || undefined)
        );
        if (remapped && remapped.length === count) {
          nextWords = remapped.map((rw, k) => ({
            text: tokens[k],
            romanization: metas[k].romanization,
            japaneseText: metas[k].japaneseText,
            furigana: metas[k].furigana,
            startTime: rw.startTime,
            endTime: rw.endTime,
          }));
        }
      }
    }

    return {
      ...orig,
      startTime: newS,
      endTime: newE,
      ...(nextWords ? { words: nextWords } : {}),
    };
  });

  // Strict monotonic non-overlapping enforcement across chunks (keeping word arrays inside line span)
  let prevEnd = 0;
  for (let i = 0; i < resultLines.length; i++) {
    const cur = resultLines[i];
    if (i > 0 && cur.startTime < prevEnd + 0.02) {
      const prev = resultLines[i - 1];
      if (cur.startTime >= prev.startTime + 0.2) {
        prev.endTime = Number(Math.max(prev.startTime + 0.12, cur.startTime - 0.02).toFixed(2));
        if (Array.isArray(prev.words) && prev.words.length > 0) {
          prev.words = prev.words.map((w) => ({
            ...w,
            endTime: Math.min(w.endTime, prev.endTime),
            startTime: Math.min(w.startTime, Math.max(prev.startTime, Math.min(w.endTime, prev.endTime) - 0.02)),
          }));
        }
      } else {
        cur.startTime = Number((prevEnd + 0.02).toFixed(2));
        if (cur.endTime <= cur.startTime + 0.15) {
          cur.endTime = Number((cur.startTime + 0.25).toFixed(2));
        }
      }
      if (maxAllowed > 0 && cur.endTime > maxAllowed) {
        cur.endTime = maxAllowed;
        cur.startTime = Math.min(cur.startTime, Math.max(0, Number((cur.endTime - 0.15).toFixed(2))));
      }
      if (Array.isArray(cur.words) && cur.words.length > 0) {
        cur.words = cur.words.map((w) => {
          const wS = Math.max(cur.startTime, Math.min(cur.endTime - 0.02, w.startTime));
          const wE = Math.max(wS + 0.02, Math.min(cur.endTime, w.endTime));
          return { ...w, startTime: Number(wS.toFixed(3)), endTime: Number(wE.toFixed(3)) };
        });
      }
    }
    prevEnd = cur.endTime;
  }

  console.log(
    `AI refinement (${usedModelName || 'gemini'}, audio=${usedAudioSuccessfully}) polished ${refinedMap.size}/${draftLines.length} lines + word timings.`
  );
  return { lines: resultLines, refinedByAi: true, refinedModel: usedModelName, usedAudio: usedAudioSuccessfully };
}

const audioTranscribeCache = new Map<string, { payload: any; cachedAt: number }>();
const AUDIO_CACHE_TTL_MS = 30 * 60 * 1000;

// Transcription endpoint
app.post('/api/transcribe-song', async (req, res) => {
  req.setTimeout(0);
  res.setTimeout(0);
  try {
    const {
      audioBase64,
      mimeType = 'audio/mp3',
      audioDuration,
      songTitle,
      artist,
      lyricsGuide,
      wikiUrl = '',
      audioFileName,
      theme = 'black',
      wipeColor = 'pink',
      lyricFormat = 'romaji',
    } = req.body;

    if (!audioBase64) {
      return res.status(400).json({ error: 'audioBase64 data is required' });
    }

    let cleanBase64 = audioBase64.replace(/^data:[^;]+;base64,/, '');
    let effectiveMimeType = mimeType || 'audio/mp3';

    // Enforce 25 MB maximum payload limit to maintain fast transcription performance
    const approxByteLength = (cleanBase64.length * 3) / 4;
    const MAX_ALLOWED_BYTES = 25 * 1024 * 1024;
    if (approxByteLength > MAX_ALLOWED_BYTES) {
      return res.status(400).json({
        error: 'Audio file size exceeds the 25 MB limit for optimal transcription performance.',
      });
    }

    const isRomaji = (lyricFormat || 'romaji').toLowerCase() === 'romaji';
    const numericDuration = typeof audioDuration === 'number' && !isNaN(audioDuration) && audioDuration > 0 ? audioDuration : 0;
    const userReferenceLines = sanitizeReferenceLyricsForGuide(lyricsGuide);
    const refSig = userReferenceLines.length > 0
      ? `${userReferenceLines.length}:${crypto.createHash('sha1').update(userReferenceLines.join('\n')).digest('hex').slice(0, 12)}`
      : 'noref';
    const cleanAudioWikiUrl = typeof wikiUrl === 'string' ? wikiUrl.trim() : '';
    const wikiUrlSig = cleanAudioWikiUrl
      ? crypto.createHash('sha1').update(cleanAudioWikiUrl).digest('hex').slice(0, 8)
      : 'nowiki';
    loadPortableEnv();
    const activeProvidersNow = getConfiguredAiProviders();
    const primaryAudioProvider = activeProvidersNow[0] || 'none';
    const isWhisperPrimary = primaryAudioProvider === 'whisper';
    const providerSig = isWhisperPrimary
      ? `whisper:${process.env.LOCAL_WHISPER_MODEL || 'default'}`
      : primaryAudioProvider;

    const audioHash = crypto.createHash('sha256').update(cleanBase64).digest('hex').slice(0, 24);
    const audioCacheKey = `${audioHash}|${providerSig}|${isRomaji ? 'romaji' : 'nihongo'}|${refSig}|${wikiUrlSig}|${theme}|${wipeColor}`;
    const cachedAudio = audioTranscribeCache.get(audioCacheKey);
    if (cachedAudio && Date.now() - cachedAudio.cachedAt < AUDIO_CACHE_TTL_MS) {
      return res.json(cachedAudio.payload);
    }

    // Compress heavy/uncompressed uploads (>1.2MB or wav/flac/m4a) once to lightweight 32kbps mono MP3 for cloud API transport (skip for local Whisper so vocals stay crisp)
    if (!isWhisperPrimary && (approxByteLength > 1.2 * 1024 * 1024 || /wav|flac|aiff|ogg/i.test(effectiveMimeType))) {
      const tmpIn = path.join(os.tmpdir(), `up_in_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const tmpOut = path.join(os.tmpdir(), `up_out_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.mp3`);
      try {
        await fs.promises.writeFile(tmpIn, Buffer.from(cleanBase64, 'base64'));
        await execFileAsync(
          getFfmpegBinaryPath(),
          ['-y', '-i', tmpIn, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '32k', '-f', 'mp3', tmpOut],
          { timeout: 15000 }
        );
        const compressedBuf = await fs.promises.readFile(tmpOut);
        if (compressedBuf.length > 1024 && compressedBuf.length < approxByteLength) {
          cleanBase64 = compressedBuf.toString('base64');
          effectiveMimeType = 'audio/mp3';
        }
      } catch {
        // Keep original audio buffer cleanly if ffmpeg unavailable
      } finally {
        fs.promises.unlink(tmpIn).catch(() => {});
        fs.promises.unlink(tmpOut).catch(() => {});
      }
    }

    // Primary Hello! Project Lyrics Wiki lookup (runs in parallel with Gemini when user already provided reference lines)
    const helloProWikiPromise: Promise<HelloProWikiLyricsResult | null> = (async () => {
      if (cleanAudioWikiUrl) {
        const byUrl = await fetchHelloProLyricsByUrl(cleanAudioWikiUrl).catch(() => null);
        if (byUrl) return byUrl;
      }
      return searchAndFetchHelloProLyrics({
        title: songTitle,
        artist,
        rawQuery: audioFileName,
        referenceSample: userReferenceLines.slice(0, 4).join(' '),
      }).catch(() => null);
    })();

    let earlyWikiMatch: HelloProWikiLyricsResult | null = null;
    let wikiAutoRefLines: string[] = [];
    if (userReferenceLines.length === 0) {
      earlyWikiMatch = await Promise.race([
        helloProWikiPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 7500)),
      ]);
      if (earlyWikiMatch) {
        wikiAutoRefLines = isRomaji
          ? earlyWikiMatch.romajiLines.length > 0
            ? earlyWikiMatch.romajiLines
            : earlyWikiMatch.japaneseLines
          : earlyWikiMatch.japaneseLines.length > 0
            ? earlyWikiMatch.japaneseLines
            : earlyWikiMatch.romajiLines;
        if (wikiAutoRefLines.length > 0) {
          console.log(
            `Using Hello! Project Lyrics Wiki ("${earlyWikiMatch.title}" by ${earlyWikiMatch.artist}, ${wikiAutoRefLines.length} lines) as primary reference for audio transcription`
          );
        }
      }
    }

    let referenceLines = userReferenceLines.length > 0 ? userReferenceLines : wikiAutoRefLines;
    let hasReferenceLines = referenceLines.length > 0;

    let parsed: any = null;
    let lastError: any = null;
    let audioFallbackUsed = false;
    let audioFallbackReason = '';
    let audioAiRefined = false;
    let audioHasSyncedAnchors = true;

    // Background No-AI First (0 Pass-1 AI tokens): check LRCLIB synced timestamps before calling full-song Gemini Pass 1.
    // Skip this pre-bypass when Offline Whisper is explicitly primary so local audio transcription actually runs on the uploaded track.
    if (!isWhisperPrimary && (songTitle || artist || audioFileName || earlyWikiMatch)) {
      try {
        const cleanBgTitle = (earlyWikiMatch?.title || songTitle || audioFileName || '')
          .replace(/\.[^/.]+$/, '')
          .replace(/[\[\(].*?[\]\)]/g, ' ')
          .trim();
        const bgQuery = [cleanBgTitle, earlyWikiMatch?.artist || artist || ''].filter(Boolean).join(' ').trim();
        if (bgQuery.length >= 2) {
          const lrcRes = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(bgQuery)}`, {
            headers: { 'User-Agent': 'AudioTranscriberAI/1.0 (https://github.com/karaoke-studio)' },
            signal: AbortSignal.timeout(3200),
          });
          if (lrcRes.ok) {
            const lrcArr = (await lrcRes.json().catch(() => [])) as any[];
            if (Array.isArray(lrcArr) && lrcArr.length > 0) {
              const durMatch = lrcArr.find(
                (it) =>
                  typeof it?.syncedLyrics === 'string' &&
                  it.syncedLyrics.trim().length > 20 &&
                  (numericDuration === 0 || !it.duration || Math.abs(it.duration - numericDuration) <= 15)
              );
              if (durMatch) {
                const bgSynced = parseLrcSyncedLines(durMatch.syncedLyrics, numericDuration || durMatch.duration);
                if (bgSynced.length >= 3) {
                  let bgLines: any[] = bgSynced.map((sl) => ({
                    text: sl.text,
                    startTime: sl.startTime,
                    endTime: sl.endTime,
                  }));
                  if (earlyWikiMatch && userReferenceLines.length === 0) {
                    const wikiBg = alignSyncedTimingsToWikiLyrics(bgSynced, earlyWikiMatch, isRomaji);
                    if (wikiBg && wikiBg.length > 0) {
                      bgLines = wikiBg;
                    }
                  } else if (userReferenceLines.length > 0) {
                    bgLines = alignAiLinesToExactReference(bgLines, userReferenceLines, isRomaji, numericDuration > 0 ? Math.max(0.5, numericDuration - 0.2) : 0);
                  }
                  parsed = {
                    title: earlyWikiMatch?.title || songTitle || durMatch.trackName || '',
                    artist: earlyWikiMatch?.artist || artist || durMatch.artistName || '',
                    lines: bgLines,
                  };
                  audioHasSyncedAnchors = true;
                  console.log(
                    `Skipping Pass-1 audio AI (0 Pass-1 tokens): using No-AI LRCLIB synced anchors (${bgLines.length} lines) directly for AI word detailing!`
                  );
                }
              }
            }
          }
        }
      } catch {
        // Non-fatal: proceed to Pass 1 if LRCLIB background check fails
      }
    }

    // Pass 1 outputs ONLY line windows (no bloated words[] array since Pass 2 generates crisp sliced ws/we), saving ~75% output tokens!
    const promptText = hasReferenceLines
      ? `Align vocal startTime and endTime (seconds${numericDuration > 0 ? `, strictly <= ${numericDuration.toFixed(2)}s` : ''}) for "${songTitle || 'Song'}"${artist ? ` by ${artist}` : ''} against these ${referenceLines.length} numbered lines [0]..[${referenceLines.length - 1}] in exact order:
${referenceLines.map((rl, idx) => `[${idx}] ${rl}`).join('\n')}`
      : `Transcribe all sung vocal lyric lines in order (${isRomaji ? 'Hepburn Romaji, keep English verbatim' : 'Japanese Kanji/Kana, keep English verbatim'}) for "${songTitle || 'Song'}"${artist ? ` by ${artist}` : ''}${numericDuration > 0 ? ` (0..${numericDuration.toFixed(2)}s)` : ''}. Output short 1-4.5s vocal phrases with startTime and endTime.`;

    const audioPart = {
      inlineData: {
        mimeType: effectiveMimeType,
        data: cleanBase64,
      },
    };

    // Smart model routing: when Offline Whisper is primary, run once until finished (no artificial timeout);
    // otherwise use fast flash-lite + hydrogen fallback.
    const candidateModels: Array<{ model: string; thinking: ThinkingLevel; timeoutMs: number }> = isWhisperPrimary
      ? [
          {
            model: 'whisper-local',
            thinking: ThinkingLevel.LOW,
            timeoutMs: 0,
          },
        ]
      : hasReferenceLines
        ? [
            { model: 'gemini-3.1-flash-lite', thinking: ThinkingLevel.MINIMAL, timeoutMs: 34000 },
            { model: 'gemini-4-hydrogen', thinking: ThinkingLevel.LOW, timeoutMs: 46000 },
          ]
        : [
            { model: 'gemini-4-hydrogen', thinking: ThinkingLevel.LOW, timeoutMs: 46000 },
            { model: 'gemini-3.1-flash-lite', thinking: ThinkingLevel.MINIMAL, timeoutMs: 34000 },
          ];

    const acousticSystemInstruction = hasReferenceLines
      ? `Vocal line synchronizer. Match every numbered reference line [0]..[${referenceLines.length - 1}] 1:1 with exact vocal startTime and endTime (decimal seconds). Output JSON.${numericDuration > 0 ? ` Max=${numericDuration.toFixed(2)}s.` : ''}`
      : `Vocal lyric transcriber. Transcribe the entire song from start to end in ${isRomaji ? 'Romaji' : 'Japanese Kanji/Kana'} (keep English verbatim) with accurate vocal startTime and endTime per line. Output JSON.${numericDuration > 0 ? ` Max=${numericDuration.toFixed(2)}s.` : ''}`;

    const transcriptionResponseSchema = hasReferenceLines
      ? {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            artist: { type: Type.STRING },
            lines: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  i: { type: Type.INTEGER },
                  startTime: { type: Type.NUMBER },
                  endTime: { type: Type.NUMBER },
                },
                required: ['i', 'startTime', 'endTime'],
              },
            },
          },
          required: ['lines'],
        }
      : {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            artist: { type: Type.STRING },
            lines: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  text: { type: Type.STRING },
                  startTime: { type: Type.NUMBER },
                  endTime: { type: Type.NUMBER },
                },
                required: ['text', 'startTime', 'endTime'],
              },
            },
          },
          required: ['lines'],
        };

    loadPortableEnv();
    const hasAiProvider = hasAnyConfiguredAiProvider();
    if (!parsed && !hasAiProvider) {
      lastError = new Error('No AI API key configured. Add GEMINI_API_KEY, GROQ_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY, or CUSTOM_AI_BASE_URL in .env (next to the app .exe or in Vercel Environment Variables).');
    }

    if (!parsed && hasAiProvider) for (const cfgEntry of candidateModels) {
      try {
        console.log(`Attempting audio transcription Pass-1 with model: ${cfgEntry.model} (primary=${primaryAudioProvider})`);
        const modelConfig: any = {
          systemInstruction: acousticSystemInstruction,
          responseMimeType: 'application/json',
          responseSchema: transcriptionResponseSchema,
          thinkingConfig: { thinkingLevel: cfgEntry.thinking },
        };

        const response = await withTimeout(
          ai.models.generateContent({
            model: cfgEntry.model,
            contents: { parts: [audioPart, { text: promptText }] },
            config: modelConfig,
          }),
          cfgEntry.timeoutMs,
          `Audio transcription (${cfgEntry.model})`
        );

        if (response.text) {
          const candidateParsed = parseModelJson(response.text);
          if (candidateParsed && Array.isArray(candidateParsed.lines) && candidateParsed.lines.length > 0) {
            if (hasReferenceLines) {
              const mappedLines = candidateParsed.lines
                .filter((row: any) => typeof row?.startTime === 'number' && typeof row?.endTime === 'number')
                .map((row: any, rIdx: number) => {
                  const refIdx = typeof row.i === 'number' && row.i >= 0 && row.i < referenceLines.length ? row.i : Math.min(rIdx, referenceLines.length - 1);
                  return {
                    text: referenceLines[refIdx],
                    startTime: row.startTime,
                    endTime: row.endTime,
                  };
                });
              candidateParsed.lines = mappedLines;
            }
            parsed = candidateParsed;
            console.log(`Successfully generated Pass-1 transcription using ${response.providerUsed || cfgEntry.model}`);
            break;
          }
        }
        throw new Error(`Model ${cfgEntry.model} returned empty or invalid transcription structure`);
      } catch (err: any) {
        console.warn(`Audio transcription (${cfgEntry.model}) unavailable:`, err?.message || err);
        lastError = err;
        if (isFatalApiError(err)) {
          return res.status(403).json({
            error: extractCleanAiErrorMessage(err) || 'API authentication or permission error.',
          });
        }
        // Surface explicit Offline Whisper setup errors instead of silently substituting LRCLIB
        const errMsg = String(err?.message || '');
        if (
          isWhisperPrimary &&
          (/not installed yet|No Offline Whisper model/i.test(errMsg))
        ) {
          return res.status(400).json({ error: errMsg });
        }
        if (isQuotaError(err)) break;
        await sleep(250);
      }
    }

    if (!parsed) {
      // Heavy multimodal audio AI failed (e.g., 503 high demand / timeout): check No-AI background sources (User Ref / Hello! Project Wiki / LRCLIB) + lightly polish via lightweight AI text server
      let fallbackWikiMatch: HelloProWikiLyricsResult | null = earlyWikiMatch;
      if (!fallbackWikiMatch) {
        fallbackWikiMatch = await Promise.race([
          helloProWikiPromise,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 3500)),
        ]);
      }

      if (fallbackWikiMatch && userReferenceLines.length === 0 && referenceLines.length === 0) {
        const autoWiki = isRomaji
          ? fallbackWikiMatch.romajiLines.length > 0
            ? fallbackWikiMatch.romajiLines
            : fallbackWikiMatch.japaneseLines
          : fallbackWikiMatch.japaneseLines.length > 0
            ? fallbackWikiMatch.japaneseLines
            : fallbackWikiMatch.romajiLines;
        if (autoWiki.length > 0) {
          earlyWikiMatch = fallbackWikiMatch;
          referenceLines = autoWiki;
          hasReferenceLines = true;
        }
      }

      let draftFallbackLines: DraftLyricLine[] = [];
      let fallbackHasSynced = false;
      let fallbackSourceTag = 'reference-lyrics';

      // Optional quick LRCLIB lookup if no Wiki/User reference yet and title/filename looks searchable
      if (referenceLines.length === 0 && (songTitle || audioFileName)) {
        try {
          const cleanBaseTitle = (songTitle || audioFileName || '')
            .replace(/\.[^/.]+$/, '')
            .replace(/[\[\(].*?[\]\)]/g, ' ')
            .trim();
          const qStr = [cleanBaseTitle, artist || ''].filter(Boolean).join(' ').trim();
          if (qStr.length >= 2) {
            const lrcRes = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(qStr)}`, {
              headers: { 'User-Agent': 'AudioTranscriberAI/1.0 (https://github.com/karaoke-studio)' },
              signal: AbortSignal.timeout(3500),
            });
            if (lrcRes.ok) {
              const lrcArr = (await lrcRes.json().catch(() => [])) as any[];
              if (Array.isArray(lrcArr) && lrcArr.length > 0) {
                const durMatch = lrcArr.find(
                  (it) =>
                    typeof it?.syncedLyrics === 'string' &&
                    it.syncedLyrics.trim().length > 20 &&
                    (numericDuration === 0 || !it.duration || Math.abs(it.duration - numericDuration) <= 15)
                );
                const plainMatch = lrcArr.find((it) => typeof it?.plainLyrics === 'string' && it.plainLyrics.trim().length > 20);
                if (durMatch) {
                  draftFallbackLines = parseLrcSyncedLines(durMatch.syncedLyrics, numericDuration || durMatch.duration);
                  fallbackHasSynced = draftFallbackLines.length > 0;
                  fallbackSourceTag = 'lrclib-synced';
                } else if (plainMatch) {
                  draftFallbackLines = distributePlainLyricsTimings(plainMatch.plainLyrics, numericDuration || plainMatch.duration);
                  fallbackSourceTag = 'lrclib-plain';
                }
              }
            }
          }
        } catch {
          // Ignore transient LRCLIB failure
        }
      }

      if (draftFallbackLines.length === 0 && referenceLines.length > 0) {
        const useWikiRomaji = Boolean(
          fallbackWikiMatch &&
            userReferenceLines.length === 0 &&
            (isRomaji ? fallbackWikiMatch.romajiLines.length > 0 : fallbackWikiMatch.japaneseLines.length === 0)
        );
        const stanzaBreaks =
          fallbackWikiMatch && userReferenceLines.length === 0
            ? useWikiRomaji
              ? fallbackWikiMatch.romajiStanzaBreaks
              : fallbackWikiMatch.japaneseStanzaBreaks
            : undefined;
        const readingHints =
          fallbackWikiMatch && userReferenceLines.length === 0
            ? referenceLines.map((rl, idx) =>
                useWikiRomaji ? rl : fallbackWikiMatch!.pairedJpToRomaji.get(idx) || undefined
              )
            : undefined;

        const distributed = distributePlainLyricsTimings(referenceLines.join('\n'), numericDuration, {
          readingHints,
          stanzaBreaks,
        });
        draftFallbackLines = distributed.map((item) => ({
          text: item.text,
          startTime: item.startTime,
          endTime: item.endTime,
        }));
        fallbackSourceTag = fallbackWikiMatch && userReferenceLines.length === 0 ? 'hellopro-wiki-match' : 'reference-lyrics';
      }

      if (draftFallbackLines.length > 0) {
        console.log(
          `Audio multimodal AI busy (${lastError ? extractCleanAiErrorMessage(lastError) : 'unavailable'}); using No-AI background draft (${fallbackSourceTag}, ${draftFallbackLines.length} lines) + lightweight AI refinement...`
        );
        const refineOut = await refineNoAiDraftWithAi(draftFallbackLines, {
          songTitle: songTitle || fallbackWikiMatch?.title || audioFileName || '',
          artist: artist || fallbackWikiMatch?.artist || '',
          duration: numericDuration,
          isRomaji,
          sourceLabel: fallbackSourceTag,
          hasSyncedAnchors: fallbackHasSynced,
          preserveExactLineText: referenceLines.length > 0,
          audioData: { base64: cleanBase64, mimeType: mimeType || 'audio/mp3' },
        });
        parsed = {
          title: songTitle || fallbackWikiMatch?.title || '',
          artist: artist || fallbackWikiMatch?.artist || '',
          lines: refineOut.lines,
        };
        audioFallbackUsed = true;
        audioFallbackReason = isHighDemand503Error(lastError) ? 'ai-503' : isQuotaError(lastError) ? 'ai-quota' : 'ai-unavailable';
        audioAiRefined = refineOut.refinedByAi;
        audioHasSyncedAnchors = fallbackHasSynced;
      } else {
        const friendlyErr = lastError ? extractCleanAiErrorMessage(lastError) : 'Transcriber service is currently busy.';
        throw new Error(`${friendlyErr} Please try again in a few seconds, or paste Reference Lyrics so background timing & AI polish can run automatically.`);
      }
    }

    const nowTimestamp = Date.now();
    const generatedId = `custom-${nowTimestamp}`;

    // Second-chance Hello! Project Lyrics Wiki lookup using AI-transcribed title/artist/lines when initial lookup didn't match
    let wikiMatchForAudio: HelloProWikiLyricsResult | null = earlyWikiMatch;
    if (!wikiMatchForAudio) {
      wikiMatchForAudio = await Promise.race([
        helloProWikiPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
      ]);
    }

    let rawLines: any[] = Array.isArray(parsed.lines) ? parsed.lines : [];
    if (!wikiMatchForAudio && rawLines.length >= 2) {
      const audioSample = rawLines
        .map((l: any) => String(l?.text || '').trim())
        .filter((t: string) => t.length >= 4 && !/^[♪♫\-\s]+$/.test(t))
        .slice(0, 5)
        .join('\n');
      if (audioSample) {
        wikiMatchForAudio = await Promise.race([
          searchAndFetchHelloProLyrics({
            title: songTitle || parsed.title || '',
            artist: artist || parsed.artist || '',
            rawQuery: audioFileName,
            referenceSample: audioSample,
          }).catch(() => null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 7000)),
        ]);
      }
      if (wikiMatchForAudio && userReferenceLines.length === 0) {
        const secondChanceLines = isRomaji
          ? wikiMatchForAudio.romajiLines.length > 0
            ? wikiMatchForAudio.romajiLines
            : wikiMatchForAudio.japaneseLines
          : wikiMatchForAudio.japaneseLines.length > 0
            ? wikiMatchForAudio.japaneseLines
            : wikiMatchForAudio.romajiLines;
        if (secondChanceLines.length > 0) {
          referenceLines = secondChanceLines;
          hasReferenceLines = true;
          console.log(
            `Second-chance Hello! Project Lyrics Wiki match ("${wikiMatchForAudio.title}", ${secondChanceLines.length} lines) applied to audio transcription`
          );
        }
      }
    }

    // Enforce 100% exact reference lines when provided (user reference OR Hello! Project Wiki)
    if (hasReferenceLines && rawLines.length > 0) {
      rawLines = alignAiLinesToExactReference(rawLines, referenceLines, isRomaji, numericDuration > 0 ? Math.max(0.5, numericDuration - 0.2) : 0);
    } else {
      // Sort lines by startTime to enforce absolute temporal order
      rawLines.sort((a, b) => (Number(a.startTime) || 0) - (Number(b.startTime) || 0));
    }

    // Pass 2 Precision Word-Level Audio Alignment:
    // Now that full-song line anchors are locked & matched 1:1 against Wiki/Reference lyrics, run parallel ~26-line
    // chunked word-by-word ("ws", "we") refinement directly against the uploaded audio so every single word token
    // gets focused vocal onset/decay synchronization instead of long-horizon song drift.
    if (!audioFallbackUsed && rawLines.length >= 2) {
      try {
        const pass2Draft: DraftLyricLine[] = rawLines.map((l: any) => ({
          text: String(l?.text || '').trim(),
          romanization: l?.romanization,
          japaneseText: l?.japaneseText,
          furigana: l?.furigana,
          startTime: Number(l?.startTime) || 0,
          endTime: Math.max((Number(l?.startTime) || 0) + 0.25, Number(l?.endTime) || (Number(l?.startTime) || 0) + 2.5),
          words: Array.isArray(l?.words) ? l.words : undefined,
        }));
        const pass2Out = await refineNoAiDraftWithAi(pass2Draft, {
          songTitle: songTitle || wikiMatchForAudio?.title || parsed.title || '',
          artist: artist || wikiMatchForAudio?.artist || parsed.artist || '',
          duration: numericDuration,
          isRomaji,
          sourceLabel: 'uploaded-audio-pass2',
          hasSyncedAnchors: true,
          preserveExactLineText: true,
          audioData: { base64: cleanBase64, mimeType: effectiveMimeType || mimeType || 'audio/mp3' },
        });
        if (pass2Out.refinedByAi && pass2Out.lines.length === rawLines.length) {
          rawLines = pass2Out.lines;
          console.log(`Pass-2 parallel audio word-detail refined ${rawLines.length} lines for uploaded audio.`);
        }
      } catch (pass2Err: any) {
        console.warn('Pass-2 uploaded audio word-detail skipped cleanly:', pass2Err?.message || pass2Err);
      }
    }

    // Global Proportional Scaling if AI timestamps exceed audio duration
    const maxAllowedTime = numericDuration > 0 ? Math.max(0.5, numericDuration - 0.2) : 0;
    if (maxAllowedTime > 0) {
      let maxDetectedEnd = 0;
      for (const line of rawLines) {
        if (typeof line.endTime === 'number' && !isNaN(line.endTime)) {
          maxDetectedEnd = Math.max(maxDetectedEnd, line.endTime);
        }
        if (Array.isArray(line.words)) {
          for (const w of line.words) {
            if (typeof w.endTime === 'number' && !isNaN(w.endTime)) {
              maxDetectedEnd = Math.max(maxDetectedEnd, w.endTime);
            }
          }
        }
      }

      if (maxDetectedEnd > maxAllowedTime) {
        const scale = maxAllowedTime / maxDetectedEnd;
        rawLines.forEach((l) => {
          if (typeof l.startTime === 'number') l.startTime = Number((l.startTime * scale).toFixed(2));
          if (typeof l.endTime === 'number') l.endTime = Number((l.endTime * scale).toFixed(2));
          if (Array.isArray(l.words)) {
            l.words.forEach((w: any) => {
              if (typeof w.startTime === 'number') w.startTime = Number((w.startTime * scale).toFixed(2));
              if (typeof w.endTime === 'number') w.endTime = Number((w.endTime * scale).toFixed(2));
            });
          }
        });
      }
    }

    // Load Kuromoji once so Audio File AI gets the same clean word segmentation, Furigana & dual readings as No-AI
    const audioTokenizer = await getKuromojiTokenizer();
    const audioUsesWikiExact = Boolean(wikiMatchForAudio && userReferenceLines.length === 0 && hasReferenceLines);

    // High-Precision Acoustic Timing Calibration & Alignment Pipeline (zero snowball drift!)
    let previousLineEndTime = 0;
    const formattedLines: any[] = [];
    for (let lineIdx = 0; lineIdx < rawLines.length; lineIdx++) {
      const line = rawLines[lineIdx];
      const lineId = `line-${lineIdx}-${nowTimestamp + lineIdx}`;
      const rawLineText = (line.text || '').trim();

      let lineStart = typeof line.startTime === 'number' && !isNaN(line.startTime) ? Math.max(0, line.startTime) : lineIdx * 4;
      let lineEnd = typeof line.endTime === 'number' && !isNaN(line.endTime) ? Math.max(lineStart + 0.3, line.endTime) : lineStart + 3.5;

      // Handle song duration upper limit
      if (maxAllowedTime > 0 && lineStart >= maxAllowedTime - 0.15) {
        lineStart = Math.max(0, maxAllowedTime - 0.2);
      }

      // Prevent overlapping timestamps by trimming PREVIOUS line tail instead of pushing this line late
      if (lineIdx > 0 && lineStart < previousLineEndTime + 0.02) {
        const prevLine = formattedLines[lineIdx - 1];
        if (prevLine && lineStart >= prevLine.startTime + 0.1) {
          const trimmedPrevEnd = Number(Math.max(prevLine.startTime + 0.06, lineStart - 0.02).toFixed(3));
          prevLine.endTime = trimmedPrevEnd;
          if (Array.isArray(prevLine.words) && prevLine.words.length > 0) {
            prevLine.words = prevLine.words.map((pw: any) => {
              const clampedEnd = Math.min(pw.endTime, trimmedPrevEnd);
              const clampedStart = Math.min(pw.startTime, Math.max(prevLine.startTime, clampedEnd - 0.02));
              return {
                ...pw,
                startTime: Number(clampedStart.toFixed(3)),
                endTime: Number(Math.max(clampedStart + 0.02, clampedEnd).toFixed(3)),
              };
            });
          }
          previousLineEndTime = trimmedPrevEnd;
        } else {
          if (maxAllowedTime > 0 && previousLineEndTime >= maxAllowedTime - 0.2) {
            lineStart = Math.min(maxAllowedTime - 0.08, Number((previousLineEndTime + 0.02).toFixed(2)));
          } else {
            lineStart = Number((previousLineEndTime + 0.04).toFixed(2));
          }
          lineEnd = Math.max(lineEnd, Number((lineStart + 0.3).toFixed(2)));
        }
      } else if (lineIdx === 0 && lineStart < 0) {
        lineStart = 0;
        lineEnd = Math.max(lineEnd, 0.5);
      }

      // Enforce strict upper bound
      if (maxAllowedTime > 0 && lineEnd > maxAllowedTime) {
        lineEnd = maxAllowedTime;
        if (lineStart >= lineEnd) {
          lineStart = Math.max(0, lineEnd - 0.15);
        }
      }

      // Companion readings & English translation from Hello! Project Lyrics Wiki + Kuromoji morphological decomposition
      const wikiPaired = wikiMatchForAudio
        ? findComplementaryWikiReading(rawLineText, lineIdx, rawLines.length, wikiMatchForAudio, isRomaji)
        : {};
      const directAudioWikiEn =
        audioUsesWikiExact && wikiMatchForAudio && wikiMatchForAudio.englishLines.length > 0
          ? (() => {
              const enMap = isRomaji
                ? wikiMatchForAudio.pairedRomajiToEnglish
                : wikiMatchForAudio.pairedJpToEnglish;
              return enMap.has(lineIdx) ? (enMap.get(lineIdx) || '') : (wikiMatchForAudio.englishLines[lineIdx] || '');
            })()
          : '';
      const lineTranslation = (wikiPaired.translation || directAudioWikiEn || (line as any).translation || '').trim();
      const rawHasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(rawLineText);
      const preliminaryJp = wikiPaired.japaneseText || line.japaneseText || '';
      const rawLineIsEnglish = !rawHasJp && isLikelyEnglishText(rawLineText, preliminaryJp || undefined);

      let lineRom = wikiPaired.romanization || line.romanization || (isRomaji || rawLineIsEnglish ? rawLineText : '');
      let lineJap = wikiPaired.japaneseText || line.japaneseText || (!isRomaji || rawHasJp || rawLineIsEnglish ? rawLineText : '');
      let lineFuri = line.furigana || '';

      const jpForKuromoji = rawHasJp ? rawLineText : (lineJap && /[\u3040-\u30ff\u4e00-\u9faf]/.test(lineJap) ? lineJap : '');
      const kuroConv = jpForKuromoji ? convertJapaneseLineWithKuromoji(audioTokenizer, jpForKuromoji) : null;

      if (kuroConv) {
        if (!lineRom || /[\u3040-\u30ff\u4e00-\u9faf]/.test(lineRom)) {
          lineRom = kuroConv.romanization;
        }
        if (!lineJap) lineJap = kuroConv.japaneseText;
        lineFuri = kuroConv.furigana || '';
      }

      // Build clean target word tokens & per-word reading hints identical to No-AI quality
      interface TargetWordSpec {
        text: string;
        romanization: string;
        japaneseText: string;
        furigana: string;
        hint?: string;
      }
      let wordSpecs: TargetWordSpec[] = [];

      if (kuroConv && kuroConv.words.length > 0 && rawHasJp && (!rawLineText.includes(' ') || isRomaji)) {
        wordSpecs = kuroConv.words.map((kw) => ({
          text: isRomaji ? (kw.romanization || kw.text) : (kw.japaneseText || kw.text),
          romanization: kw.romanization,
          japaneseText: kw.japaneseText || kw.text,
          furigana: kw.furigana || '',
          hint: isRomaji ? (kw.romanization || kw.furigana) : (kw.furigana || kw.romanization),
        }));
      } else {
        const rawTokens = tokenizeLineForWords(rawLineText, isRomaji);
        const safeTokens = rawTokens.length > 0 ? rawTokens : [rawLineText];
        const tokEnFlags = classifyLineTokensEnglishVsRomaji(safeTokens, jpForKuromoji || undefined);
        const hasAudioCompanionAligned =
          isRomaji &&
          !rawHasJp &&
          Boolean(jpForKuromoji) &&
          Boolean(audioTokenizer || (kuroConv && kuroConv.words.length > 0));
        if (hasAudioCompanionAligned) {
          const aligned = alignRomajiTokensToJapaneseWithKuromoji(
            audioTokenizer,
            safeTokens,
            jpForKuromoji,
            tokEnFlags,
            kuroConv?.words
          );
          wordSpecs = safeTokens.map((tok, wIdx) => ({
            text: tok,
            romanization: tok,
            japaneseText: aligned[wIdx]?.japaneseText || tok,
            furigana: aligned[wIdx]?.furigana || '',
            hint: aligned[wIdx]?.hint || tok,
          }));
        } else {
          wordSpecs = safeTokens.map((tok, wIdx) => {
            const isTokJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(tok);
            const isEn = !isTokJp && (rawLineIsEnglish || Boolean(tokEnFlags[wIdx]));
            if (isEn) {
              return { text: tok, romanization: tok, japaneseText: tok, furigana: '' };
            }
            if (isTokJp && audioTokenizer) {
              const kTok = convertJapaneseLineWithKuromoji(audioTokenizer, tok);
              return {
                text: tok,
                romanization: kTok.romanization || tok,
                japaneseText: tok,
                furigana: kTok.furigana || '',
                hint: kTok.furigana || kTok.romanization,
              };
            }
            const tr = offlineTranslateWord(tok, !isTokJp && isRomaji, false);
            return {
              text: tok,
              romanization: tr.romanization || (isTokJp ? '' : tok),
              japaneseText: isTokJp ? tok : (tr.japaneseText || tok),
              furigana: tr.furigana || '',
              hint: tr.furigana || tr.romanization || (!isTokJp ? tok : undefined),
            };
          });
        }
      }

      if (!lineJap && !rawLineIsEnglish) {
        lineJap = joinJapaneseTokensSmart(wordSpecs.map((w) => w.japaneseText || w.text));
      }
      if (!lineFuri && !rawLineIsEnglish) {
        lineFuri = wordSpecs.map((w) => w.furigana).filter(Boolean).join(' ').trim();
      }

      const targetTokensList = wordSpecs.map((s) => s.text);
      const readingHintsList = wordSpecs.map((s) => s.hint);
      const remappedWords = remapAiWordsToTargetTokens(
        line.words,
        targetTokensList,
        lineStart,
        lineEnd,
        readingHintsList
      );

      let words: any[] = [];
      if (remappedWords && remappedWords.length === wordSpecs.length) {
        words = remappedWords.map((rw: any, wordIdx: number) => {
          const spec = wordSpecs[wordIdx];
          return {
            id: `word-${lineIdx}-${wordIdx}-${nowTimestamp + lineIdx}`,
            text: spec.text,
            ruby: spec.furigana,
            furigana: spec.furigana,
            romanization: spec.romanization,
            japaneseText: spec.japaneseText,
            translation: '',
            startTime: Number(rw.startTime.toFixed(3)),
            endTime: Number(rw.endTime.toFixed(3)),
            color: rw.color || 'default',
          };
        });
      } else {
        const distributed = distributeMoraWordTimings(targetTokensList, lineStart, lineEnd, readingHintsList);
        words = distributed.map((dw, wIdx) => {
          const spec = wordSpecs[wIdx];
          return {
            id: `word-${lineIdx}-${wIdx}-${nowTimestamp + lineIdx}`,
            text: spec.text,
            ruby: spec.furigana,
            furigana: spec.furigana,
            romanization: spec.romanization,
            japaneseText: spec.japaneseText,
            translation: '',
            startTime: dw.startTime,
            endTime: dw.endTime,
            color: 'default',
          };
        });
      }

      // Intelligent Lead-in Calibration
      const gapBeforeLine = lineStart - previousLineEndTime;
      let calibratedLeadIn = 1.8;
      if (gapBeforeLine >= 2.0) {
        calibratedLeadIn = 1.8;
      } else if (gapBeforeLine > 0.6) {
        calibratedLeadIn = Number((gapBeforeLine * 0.75).toFixed(2));
      } else {
        calibratedLeadIn = 0.4;
      }

      previousLineEndTime = lineEnd;

      const finalLineText = audioUsesWikiExact
        ? rawLineText
        : isRomaji
          ? (lineRom || rawLineText)
          : (lineJap || rawLineText);

      formattedLines.push({
        id: lineId,
        text: finalLineText,
        romanization: lineRom || rawLineText,
        japaneseText: lineJap || rawLineText,
        furigana: lineFuri,
        translation: lineTranslation,
        startTime: Number(lineStart.toFixed(2)),
        endTime: Number(lineEnd.toFixed(2)),
        leadInDuration: calibratedLeadIn,
        words,
      });
    }

    if (wikiMatchForAudio && wikiMatchForAudio.hasColorCoding) {
      formattedLines.forEach((fl, lineIdx) => {
        if (Array.isArray(fl.words) && fl.words.length > 0) {
          fl.words = applyWikiColorsToFormattedWords({
            lineText: fl.text,
            lineRomanization: fl.romanization || (isRomaji ? fl.text : ''),
            lineJapaneseText: fl.japaneseText || '',
            words: fl.words,
            lineIdx,
            totalLines: formattedLines.length,
            wiki: wikiMatchForAudio!,
          });
        }
      });
    }

    // Final Strict Clamping against audio track duration
    if (numericDuration > 0) {
      formattedLines.forEach((fl) => {
        fl.endTime = Math.min(numericDuration, fl.endTime);
        fl.startTime = Math.min(fl.endTime - 0.05, Math.max(0, fl.startTime));
        if (Array.isArray(fl.words)) {
          fl.words.forEach((w: any) => {
            w.endTime = Math.min(fl.endTime, w.endTime);
            w.startTime = Math.min(w.endTime - 0.02, Math.max(fl.startTime, w.startTime));
          });
        }
      });
    }

    // Determine final song duration
    const maxEndTime = formattedLines.reduce((max: number, l: any) => Math.max(max, l.endTime || 0), 0);
    const finalSongDuration = numericDuration > 0 ? numericDuration : (maxEndTime > 0 ? maxEndTime + 3 : 240);

    const fullProjectJson = {
      version: '1.0',
      app: 'cokyday-karaoke-studio',
      type: 'word-sync-project',
      exportedAt: new Date().toISOString(),
      playbackRate: 1,
      activeLineIndex: 0,
      activeWordIndex: 0,
      song: {
        id: generatedId,
        title:
          songTitle ||
          wikiMatchForAudio?.title ||
          parsed.title ||
          (audioFileName ? audioFileName.replace(/\.[^/.]+$/, '') : 'Japanese Song Project'),
        artist: artist || wikiMatchForAudio?.artist || parsed.artist || 'Japanese Artist',
        audioUrl: '',
        audioFileName: audioFileName || 'song-audio.mp3',
        duration: finalSongDuration,
        theme: theme || 'black',
        wipeColor: wipeColor || 'pink',
        ambientEffect: 'none',
        hitSoundMode: 'soft',
        hitSoundVolume: 50,
        cursorStyle: 'music',
        lyricFormat: lyricFormat || 'romaji',
        backgroundSettings: {
          type: theme || 'black',
          brightness: 100,
          contrast: 100,
          blur: 0,
          overlayOpacity: 50,
          ambientEffect: 'none',
        },
        lines: formattedLines,
        translationLanguage: formattedLines.some((l: any) => Boolean(l.translation && l.translation.trim()))
          ? 'English (US)'
          : '',
        textEffect: 'static',
      },
    };

    const audioResponsePayload = {
      success: true,
      hasSyncedAnchors: audioHasSyncedAnchors,
      ...(audioFallbackUsed
        ? { fallbackUsed: true, fallbackReason: audioFallbackReason, aiRefined: audioAiRefined }
        : {}),
      project: fullProjectJson,
    };

    if (formattedLines.length > 0) {
      if (audioTranscribeCache.size >= 30) {
        const oldestKey = audioTranscribeCache.keys().next().value;
        if (oldestKey) audioTranscribeCache.delete(oldestKey);
      }
      audioTranscribeCache.set(audioCacheKey, { payload: audioResponsePayload, cachedAt: Date.now() });
    }

    return res.json(audioResponsePayload);
  } catch (error: any) {
    console.error('Transcription error:', error);
    return res.status(500).json({
      error: 'Failed to transcribe song audio: ' + extractCleanAiErrorMessage(error),
    });
  }
});

const readingConversionCache = new Map<string, { payload: any; cachedAt: number }>();
const translationCache = new Map<string, { payload: any; cachedAt: number }>();

// Endpoint to convert lyrics reading (Romaji -> Japanese Kanji/Kana OR Japanese Kanji/Kana -> Romaji)
// Optimized to read ONLY existing words per line and add Furigana/Ruby ONLY where needed (Kanji)
app.post('/api/convert-reading', async (req, res) => {
  try {
    const { lines, targetFormat = 'japanese', songTitle, artist } = req.body;
    if (!lines || !Array.isArray(lines)) {
      return res.status(400).json({ error: 'Lines array is required' });
    }

    const isTargetJapanese = (targetFormat || '').toLowerCase() === 'japanese' || (targetFormat || '').toLowerCase() === 'nihongo';
    const convHash = crypto
      .createHash('sha1')
      .update(JSON.stringify(lines.map((l: any) => l?.text || '')) + '|' + (isTargetJapanese ? 'jp' : 'rom'))
      .digest('hex')
      .slice(0, 20);
    const cachedConv = readingConversionCache.get(convHash);
    if (cachedConv && Date.now() - cachedConv.cachedAt < AUDIO_CACHE_TTL_MS) {
      return res.json(cachedConv.payload);
    }

    // Extract strictly the existing words for each line (plus full line text for context)
    const linesData = lines.map((l: any, i: number) => {
      let wordList: string[] = [];
      if (Array.isArray(l.words) && l.words.length > 0) {
        wordList = l.words.map((w: any) => {
          if (typeof w === 'string') return w.trim();
          return (w.text || (isTargetJapanese ? w.romanization : w.japaneseText) || '').trim();
        }).filter(Boolean);
      }
      if (wordList.length === 0 && l.text) {
        wordList = String(l.text).trim().split(/\s+/).filter(Boolean);
      }
      const lineContext = String(
        (isTargetJapanese ? (l.romanization || l.text) : (l.japaneseText || l.text)) || wordList.join(' ')
      ).trim();
      return { i, line: lineContext, w: wordList };
    });

    const prompt = isTargetJapanese
      ? `Convert each Romaji word in array 'w' 1:1 into authentic Japanese Kanji/Kana script with Hiragana Furigana.
Song Context: ${songTitle || ''} - ${artist || ''}
Rules:
1. Keep a strict 1:1 correspondence with array 'w' for each line: output the exact same number of items in the exact same order. Do NOT merge or split words.
2. Use the full "line" context to choose the natural Japanese Kanji/Kana spelling for each word (e.g. "Yume" -> "夢", "naraba" -> "ならば", "harau" -> "払う"). If a word is pure English, symbol, or bracket tag (e.g. "[Ya/Ak]", "love"), keep it unchanged in "t" with "f": "".
3. For each word item:
   - "t": ONLY the Japanese Kanji/Hiragana/Katakana text for that word (NO Romaji, NO parentheses, NO inline furigana).
   - "f": Pure Hiragana Furigana reading ONLY if "t" contains at least one Kanji character (e.g. "t": "夢", "f": "ゆめ"; "t": "忘れた", "f": "わすれた"). If "t" contains NO Kanji (pure Hiragana, Katakana, or English), "f" MUST strictly be "".
Lines:
${JSON.stringify(linesData)}`
      : `Convert existing Japanese word boxes into clean Hepburn Romaji reading and Hiragana Furigana.
Song Context: ${songTitle || ''} - ${artist || ''}
Rules:
1. ONLY read the existing words in array 'w' 1:1. Match each word box exactly. Do NOT transcribe audio, do NOT merge or split words, and do NOT alter word counts.
2. For each word box:
   - "t": clean Hepburn Romaji reading for this exact word box (e.g. 夢 -> "yume", ならば -> "naraba")
   - "f": Hiragana Furigana ONLY if this word box contains Kanji (e.g. 夢 -> "ゆめ"). If the word box contains NO Kanji (pure Hiragana, Katakana, Latin), "f" MUST strictly be "".
Lines:
${JSON.stringify(linesData)}`;

    const candidateModels = [
      'gemini-3.1-flash-lite',
      'gemini-4-hydrogen',
    ];
    let parsed: Array<{
      i: number;
      w: Array<{ t: string; f: string }>;
    }> | null = null;
    let lastError: any = null;
    let convQuotaHit = false;

    for (const modelName of candidateModels) {
      if (convQuotaHit) break;
      const maxAttempts = 2;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const modelConfig: any = {
            systemInstruction: isTargetJapanese
              ? 'Expert Japanese lyric reader and transliterator. Strictly for reading conversion only (NO audio transcription). Convert existing Romaji words into authentic Japanese Kanji/Kana using line context. Put ONLY Japanese Kanji/Kana in "t" (never Romaji), and provide pure Hiragana Furigana in "f" ONLY for words with Kanji; for all words without Kanji, "f" must strictly be "". Output strictly valid JSON matching schema.'
              : 'Expert Japanese lyric reader and transliterator. Strictly for reading conversion only (NO audio transcription). Convert existing Japanese words into clean Hepburn Romaji. Provide Hiragana Furigana ONLY for words with Kanji; for all words without Kanji, "f" must strictly be "". Output strictly valid JSON matching schema.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  i: { type: Type.INTEGER, description: 'Line index' },
                  w: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        t: { type: Type.STRING, description: 'Target reading for this word box' },
                        f: { type: Type.STRING, description: 'Furigana/ruby ONLY if this word contains Kanji, else empty string ""' },
                      },
                      required: ['t', 'f'],
                    },
                  },
                },
                required: ['i', 'w'],
              },
            },
          };

          if (modelName === 'gemini-4-hydrogen') {
            modelConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          } else if (attempt === 1) {
            modelConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
          }

          const response = await withTimeout(
            ai.models.generateContent({
              model: modelName,
              contents: prompt,
              config: modelConfig,
            }),
            22000,
            `Convert reading (${modelName})`
          );

          if (response.text) {
            const candidateParsed = parseModelJson<Array<{ i: number; w: Array<{ t: string; f: string }> }>>(response.text);
            if (Array.isArray(candidateParsed)) {
              parsed = candidateParsed;
              break;
            }
          }
          throw new Error(`Convert reading model ${modelName} returned empty or invalid JSON`);
        } catch (err: any) {
          console.warn(`Convert reading model ${modelName} (attempt ${attempt}) unavailable or busy:`, err?.message || err);
          lastError = err;
          if (isFatalApiError(err)) {
            return res.status(403).json({ error: extractCleanAiErrorMessage(err) || 'API authentication or permission error.' });
          }
          if (isQuotaError(err)) {
            convQuotaHit = true;
            break;
          }
          if (attempt < maxAttempts && isTransientAiError(err) && !isTimeoutError(err)) {
            await sleep(700);
            continue;
          }
          break;
        }
      }
      if (parsed || convQuotaHit) break;
    }

    if (!parsed) {
      const friendlyErr = lastError ? extractCleanAiErrorMessage(lastError) : 'Reading conversion service is currently busy.';
      throw new Error(`${friendlyErr} Please try again.`);
    }

    const parsedMap = new Map<number, Array<{ t: string; f: string }>>();
    parsed.forEach((item) => {
      parsedMap.set(item.i, Array.isArray(item.w) ? item.w : []);
    });

    const kanjiRegex = /[\u4e00-\u9faf\u3400-\u4dbf]/;
    const jpCharRegex = /[\u3040-\u30ff\u4e00-\u9faf\u3400-\u4dbf]/;
    const convTokenizer = await getKuromojiTokenizer().catch(() => null);

    const updatedLines = lines.map((line: any, idx: number) => {
      const convWords = parsedMap.get(idx) || [];
      const baseWords = Array.isArray(line.words) && line.words.length > 0 ? line.words : [];

      let updatedWords = baseWords.map((origW: any, wIdx: number) => {
        const cw = convWords[wIdx];
        const targetReading = (cw?.t || '').trim();
        const rawFurigana = (cw?.f || '').trim();

        let finalRomaji = origW.romanization || '';
        let finalJapanese = origW.japaneseText || '';

        if (isTargetJapanese) {
          finalRomaji = origW.romanization || origW.text;
          finalJapanese = targetReading || origW.japaneseText || '';
        } else {
          finalJapanese = origW.japaneseText || origW.text;
          finalRomaji = targetReading || origW.romanization || origW.text;
        }

        // Rule: Furigana/Ruby is added ONLY if the word contains Kanji
        const hasKanji = kanjiRegex.test(finalJapanese || '');
        let finalFurigana = '';
        if (hasKanji && rawFurigana) {
          if (rawFurigana !== finalJapanese && rawFurigana !== finalRomaji && !kanjiRegex.test(rawFurigana)) {
            finalFurigana = rawFurigana;
          }
        }
        if (hasKanji && !finalFurigana && convTokenizer) {
          const kt = convertJapaneseLineWithKuromoji(convTokenizer, finalJapanese);
          if (kt.furigana && !kanjiRegex.test(kt.furigana)) {
            finalFurigana = kt.furigana.replace(/\s+/g, '');
          }
        }

        return {
          ...origW,
          text: origW.text, // preserve base text!
          romanization: finalRomaji,
          japaneseText: finalJapanese,
          furigana: finalFurigana,
          ruby: finalFurigana,
          translation: '',
        };
      });

      // Duplicate-word guard: if AI ever returned the exact same compound Japanese text on adjacent words,
      // re-align 1:1 with Kuromoji DP so each Romaji box owns its exact non-duplicated morpheme(s).
      if (isTargetJapanese && updatedWords.length > 1) {
        let hasAdjacentDup = false;
        const dedupedJpParts: string[] = [];
        for (let k = 0; k < updatedWords.length; k++) {
          const curJp = String(updatedWords[k].japaneseText || '').trim();
          const prevJp = k > 0 ? String(updatedWords[k - 1].japaneseText || '').trim() : '';
          if (k > 0 && curJp && prevJp && jpCharRegex.test(curJp) && (curJp === prevJp || (prevJp.length >= 3 && curJp.length >= 2 && prevJp.includes(curJp)))) {
            hasAdjacentDup = true;
          } else if (curJp) {
            dedupedJpParts.push(curJp);
          }
        }
        const joinedDedupedJp = dedupedJpParts.join('');
        if (hasAdjacentDup && jpCharRegex.test(joinedDedupedJp)) {
          const romToks = updatedWords.map((w: any) => String(w.romanization || w.text || '').trim());
          const aligned = alignRomajiTokensToJapaneseWithKuromoji(convTokenizer, romToks, joinedDedupedJp);
          updatedWords = updatedWords.map((w: any, wIdx: number) => ({
            ...w,
            japaneseText: aligned[wIdx]?.japaneseText || w.japaneseText,
            furigana: aligned[wIdx]?.furigana || '',
            ruby: aligned[wIdx]?.furigana || '',
          }));
        }
      }

      const lineRomaji = isTargetJapanese
        ? (line.romanization || line.text)
        : (updatedWords.map((w: any) => w.romanization || w.text).filter(Boolean).join(' ') || line.text);

      const lineJapanese = isTargetJapanese
        ? (updatedWords.map((w: any) => w.japaneseText || w.text).filter(Boolean).join('') || line.text)
        : (line.japaneseText || line.text);

      const lineHasKanji = kanjiRegex.test(lineJapanese);
      let finalLineFurigana = '';
      if (lineHasKanji) {
        finalLineFurigana = updatedWords.map((w: any) => w.furigana || '').filter(Boolean).join(' ');
      }

      return {
        ...line,
        text: line.text, // preserve base text
        romanization: lineRomaji,
        japaneseText: lineJapanese,
        furigana: finalLineFurigana,
        ruby: finalLineFurigana,
        translation: line.translation || '',
        words: updatedWords,
      };
    });

    const convPayload = {
      success: true,
      lines: updatedLines,
      targetFormat: isTargetJapanese ? 'japanese' : 'romaji',
    };
    if (readingConversionCache.size >= 40) {
      const oldestKey = readingConversionCache.keys().next().value;
      if (oldestKey) readingConversionCache.delete(oldestKey);
    }
    readingConversionCache.set(convHash, { payload: convPayload, cachedAt: Date.now() });
    return res.json(convPayload);
  } catch (error: any) {
    console.error('Convert reading error:', error);
    return res.status(500).json({ error: error.message || 'Error converting reading' });
  }
});

// Zero-token deterministic Kuromoji endpoint for Load to Lyric Cards
app.post('/api/kuromoji-cards', async (req, res) => {
  try {
    const { lines, lyricFormat = 'nihongo' } = req.body || {};
    if (!Array.isArray(lines)) {
      return res.status(400).json({ error: 'Lines array is required' });
    }

    const tokenizer = await getKuromojiTokenizer().catch(() => null);
    const jpRegex = /[\u3040-\u30ff\u4e00-\u9faf\u3400-\u4dbf]/;
    const kanjiRegex = /[\u4e00-\u9faf\u3400-\u4dbf]/;
    const preferRomajiPrimary = String(lyricFormat || '').toLowerCase() === 'romaji';

    const enrichedLines = lines.map((item: any) => {
      const rawText = String(typeof item === 'string' ? item : (item?.text || '')).trim();
      const existingJp = String(typeof item === 'object' ? (item?.existingJapaneseText || '') : '').trim();
      if (!rawText) {
        return { text: '', romanization: '', japaneseText: '', furigana: '', ruby: '', words: [] };
      }

      const lineHasJp = jpRegex.test(rawText);

      // 1) Input line contains Japanese Kanji/Kana -> morphological Kuromoji tokenization + exact Furigana & Romaji
      if (lineHasJp) {
        const conv = convertJapaneseLineWithKuromoji(tokenizer, rawText);
        const isRomPrimary = preferRomajiPrimary && !lineHasJp;
        const words = conv.words.map((kw) => ({
          text: isRomPrimary ? kw.romanization : kw.japaneseText,
          romanization: kw.romanization,
          japaneseText: kw.japaneseText,
          furigana: kw.furigana,
          ruby: kw.furigana,
        }));
        const lineFuri = kanjiRegex.test(conv.japaneseText || rawText)
          ? words.map((w) => w.furigana || '').filter(Boolean).join(' ').trim()
          : '';
        return {
          text: rawText,
          romanization: conv.romanization,
          japaneseText: conv.japaneseText || rawText,
          furigana: lineFuri,
          ruby: lineFuri,
          words,
        };
      }

      // 2) Romaji line paired with existing Japanese line -> 1:1 DP alignment without duplicating compounds
      const romTokens = tokenizeLineForWords(rawText, true);
      const safeRomTokens = romTokens.length > 0 ? romTokens : [rawText];
      const enFlags = classifyLineTokensEnglishVsRomaji(
        safeRomTokens,
        existingJp && jpRegex.test(existingJp) ? existingJp : undefined
      );

      if (existingJp && jpRegex.test(existingJp)) {
        const aligned = alignRomajiTokensToJapaneseWithKuromoji(tokenizer, safeRomTokens, existingJp, enFlags);
        const words = safeRomTokens.map((rTok, idx) => {
          const isEn = Boolean(enFlags[idx]);
          const wJap = isEn ? rTok : (aligned[idx]?.japaneseText || rTok);
          const wFuri = !isEn && kanjiRegex.test(wJap) ? (aligned[idx]?.furigana || '') : '';
          return {
            text: rTok,
            romanization: rTok,
            japaneseText: wJap,
            furigana: wFuri,
            ruby: wFuri,
          };
        });
        const lineJp = joinJapaneseTokensSmart(words.map((w) => w.japaneseText || w.text));
        const lineFuri = kanjiRegex.test(lineJp)
          ? words.map((w) => w.furigana || '').filter(Boolean).join(' ').trim()
          : '';
        return {
          text: rawText,
          romanization: rawText,
          japaneseText: lineJp,
          furigana: lineFuri,
          ruby: lineFuri,
          words,
        };
      }

      // 3) Pure Romaji/English line with no companion Japanese yet -> offline dictionary + wanakana
      const words = safeRomTokens.map((rTok, idx) => {
        const isEn = Boolean(enFlags[idx]);
        const tr = offlineTranslateWord(rTok, true, isEn);
        const wJap = isEn ? rTok : (tr.japaneseText || rTok);
        const wFuri = !isEn && kanjiRegex.test(wJap) && !kanjiRegex.test(tr.furigana || '') ? (tr.furigana || '') : '';
        return {
          text: rTok,
          romanization: rTok,
          japaneseText: wJap,
          furigana: wFuri,
          ruby: wFuri,
        };
      });
      const lineJp = joinJapaneseTokensSmart(words.map((w) => w.japaneseText || w.text));
      const lineFuri = kanjiRegex.test(lineJp)
        ? words.map((w) => w.furigana || '').filter(Boolean).join(' ').trim()
        : '';
      return {
        text: rawText,
        romanization: rawText,
        japaneseText: lineJp,
        furigana: lineFuri,
        ruby: lineFuri,
        words,
      };
    });

    return res.json({ success: true, lines: enrichedLines });
  } catch (error: any) {
    console.error('Kuromoji cards error:', error);
    return res.status(500).json({ error: error?.message || 'Failed to enrich lyric cards' });
  }
});

// Endpoint to translate lyrics into one of the 10 supported languages
app.post('/api/translate-lyrics', async (req, res) => {
  try {
    const { lines, targetLanguage = 'English (US)', songTitle, artist } = req.body;
    if (!lines || !Array.isArray(lines)) {
      return res.status(400).json({ error: 'Lines array is required' });
    }

    const transHash = crypto
      .createHash('sha1')
      .update(JSON.stringify(lines.map((l: any) => l.japaneseText || l.text || l.romanization || '')) + '|' + targetLanguage)
      .digest('hex')
      .slice(0, 20);
    const cachedTrans = translationCache.get(transHash);
    let parsed: Array<{
      index: number;
      translation: string;
    }> | null =
      cachedTrans && Date.now() - cachedTrans.cachedAt < AUDIO_CACHE_TTL_MS && Array.isArray(cachedTrans.payload)
        ? cachedTrans.payload
        : null;

    const compactLines = lines.map((l: any, i: number) => ({
      i,
      t: l.japaneseText || l.text || l.romanization || '',
      ...(l.englishTranslation && !String(targetLanguage).toLowerCase().includes('english')
        ? { en: String(l.englishTranslation).trim() }
        : {}),
    }));

    const prompt = `Translate each song lyric line (Japanese Kanji/Kana, Romaji, or English) naturally into ${targetLanguage} preserving poetic mood and exact "i" indices (${songTitle || 'Song'} - ${artist || 'Artist'}):
${JSON.stringify(compactLines)}`;

    const candidateModels = [
      'gemini-3.1-flash-lite',
      'gemini-4-hydrogen',
    ];
    let lastError: any = null;

    let transQuotaHit = false;
    if (!parsed) {
      for (const modelName of candidateModels) {
        if (transQuotaHit) break;
        const maxAttempts = 2;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          try {
            console.log(`Translating lyrics to ${targetLanguage} using model: ${modelName} (attempt ${attempt}/${maxAttempts})`);
            const modelConfig: any = {
              systemInstruction: `Lyric translator into natural ${targetLanguage}. Output JSON array matching schema.`,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    index: { type: Type.INTEGER },
                    translation: { type: Type.STRING },
                  },
                  required: ['index', 'translation'],
                },
              },
            };

            if (modelName === 'gemini-4-hydrogen') {
              modelConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
            } else {
              modelConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
            }

            const response = await withTimeout(
              ai.models.generateContent({
                model: modelName,
                contents: prompt,
                config: modelConfig,
              }),
              20000,
              `Translation (${modelName})`
            );

            if (response.text) {
              const candidateParsed = parseModelJson<Array<{ index: number; translation: string }>>(response.text);
              if (Array.isArray(candidateParsed)) {
                parsed = candidateParsed;
                break;
              }
            }
            throw new Error(`Translation model ${modelName} returned empty or invalid JSON`);
          } catch (err: any) {
            console.warn(`Translation model ${modelName} (attempt ${attempt}) unavailable or busy:`, err?.message || err);
            lastError = err;
            if (isFatalApiError(err)) {
              return res.status(403).json({ error: extractCleanAiErrorMessage(err) || 'API authentication or permission error.' });
            }
            if (isQuotaError(err)) {
              transQuotaHit = true;
              break;
            }
            if (attempt < maxAttempts && isTransientAiError(err) && !isTimeoutError(err)) {
              await sleep(700);
              continue;
            }
            break;
          }
        }
        if (parsed || transQuotaHit) break;
      }

      if (parsed && parsed.length > 0) {
        if (translationCache.size >= 40) {
          const oldestKey = translationCache.keys().next().value;
          if (oldestKey) translationCache.delete(oldestKey);
        }
        translationCache.set(transHash, { payload: parsed, cachedAt: Date.now() });
      }
    }

    if (!parsed) {
      const friendlyErr = lastError ? extractCleanAiErrorMessage(lastError) : 'Translation service currently busy.';
      throw new Error(`${friendlyErr} Please try again shortly.`);
    }

    const parsedMap = new Map<number, string>();
    parsed.forEach((item) => {
      parsedMap.set(item.index, item.translation || '');
    });

    const updatedLines = lines.map((line: any, idx: number) => {
      const lineTranslation = parsedMap.get(idx) || line.translation || '';

      const updatedWords = (line.words || []).map((word: any) => {
        return {
          ...word,
          translation: '', // Kosongkan translate per word
          furigana: word.furigana || word.ruby || '',
          ruby: word.ruby || word.furigana || '',
          romanization: word.romanization || '',
          japaneseText: word.japaneseText || '',
        };
      });

      return {
        ...line,
        translation: lineTranslation,
        romanization: line.romanization || '',
        japaneseText: line.japaneseText || '',
        furigana: line.furigana || '',
        words: updatedWords,
      };
    });

    return res.json({
      success: true,
      lines: updatedLines,
      targetLanguage,
    });
  } catch (error: any) {
    console.error('Translation error:', error);
    return res.status(500).json({ error: error.message || 'Error translating lyrics' });
  }
});

// Zero-AI translation cache & language mapper for automatic 10-language translation
const noAiTranslateCache = new Map<string, { translation: string; cachedAt: number }>();
const NO_AI_TRANSLATE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function mapUiLanguageToTranslateCode(targetLanguage: string): string {
  const lower = (targetLanguage || '').toLowerCase().trim();
  if (!lower || lower.includes('english')) return 'en';
  if (lower.includes('indonesia')) return 'id';
  if (lower.includes('spanish') || lower.includes('español')) return 'es';
  if (lower.includes('france') || lower.includes('français') || lower.includes('french')) return 'fr';
  if (lower.includes('german') || lower.includes('deutsch')) return 'de';
  if (lower.includes('korean') || lower.includes('한글')) return 'ko';
  if (lower.includes('chinese') || lower.includes('中文') || lower.includes('mandarin')) return 'zh-CN';
  if (lower.includes('portuguese') || lower.includes('português')) return 'pt';
  if (lower.includes('vietnamese') || lower.includes('tiếng việt')) return 'vi';
  if (lower.includes('thailand') || lower.includes('thai') || lower.includes('ภาษาไทย')) return 'th';
  return 'en';
}

async function fetchClients5GoogleTranslate(
  text: string,
  sourceLang: string,
  targetLang: string,
  timeoutMs = 7000
): Promise<{ text: string | null; blocked: boolean }> {
  try {
    const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(
      sourceLang || 'auto'
    )}&tl=${encodeURIComponent(targetLang)}&q=${encodeURIComponent(text)}`;
    const r = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (r.status === 429 || r.status === 403) {
      return { text: null, blocked: true };
    }
    if (!r.ok) return { text: null, blocked: false };
    const data = await r.json().catch(() => null);
    if (!Array.isArray(data)) return { text: null, blocked: false };
    const out = data
      .map((item: any) =>
        typeof item === 'string'
          ? item
          : Array.isArray(item) && typeof item[0] === 'string'
            ? item[0]
            : ''
      )
      .join('')
      .trim();
    return { text: out || null, blocked: false };
  } catch {
    return { text: null, blocked: false };
  }
}

async function fetchGoogleGtxSingleOrBatch(
  text: string,
  sourceLang: string,
  targetLang: string,
  timeoutMs = 7000
): Promise<{ text: string | null; blocked: boolean }> {
  const c5 = await fetchClients5GoogleTranslate(text, sourceLang, targetLang, timeoutMs);
  if (c5.text) return c5;

  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
      sourceLang || 'auto'
    )}&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(text)}`;
    const r = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; CokeLyricsSync/1.0)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (r.status === 429 || r.status === 403) {
      return { text: null, blocked: c5.blocked };
    }
    if (!r.ok) return { text: null, blocked: false };
    const data = await r.json().catch(() => null);
    if (!Array.isArray(data) || !Array.isArray(data[0])) return { text: null, blocked: false };
    const out = (data[0] as any[])
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
      .join('')
      .trim();
    return { text: out || null, blocked: false };
  } catch {
    return { text: null, blocked: false };
  }
}

async function fetchMyMemorySingle(
  text: string,
  sourceLang: string,
  targetLang: string
): Promise<{ text: string | null; blocked: boolean }> {
  try {
    const sl = sourceLang === 'auto' || !sourceLang ? 'ja' : sourceLang.split('-')[0];
    const tl = targetLang === 'zh-CN' ? 'zh-CN' : targetLang.split('-')[0];
    if (sl === tl) return { text, blocked: false };
    const r = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(
        `${sl}|${tl}`
      )}`,
      { signal: AbortSignal.timeout(5500) }
    );
    if (r.status === 429 || r.status === 403) {
      return { text: null, blocked: true };
    }
    if (!r.ok) return { text: null, blocked: false };
    const j = await r.json().catch(() => null);
    const out = decodeHtmlEntities(String(j?.responseData?.translatedText || '').trim());
    if (!out || /MYMEMORY WARNING/i.test(out)) {
      return { text: null, blocked: /MYMEMORY WARNING/i.test(out) };
    }
    return { text: out, blocked: false };
  } catch {
    return { text: null, blocked: false };
  }
}

async function translateLinesNoAiBatch(
  items: Array<{ idx: number; text: string; sourceLang: 'en' | 'ja' | 'auto' }>,
  targetLangCode: string
): Promise<Map<number, string>> {
  const results = new Map<number, string>();
  if (items.length === 0) return results;

  const bySource = new Map<'en' | 'ja' | 'auto', Array<{ idx: number; cleanText: string }>>();
  const now = Date.now();

  for (const item of items) {
    const cleanText = String(item.text || '').replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleanText) {
      results.set(item.idx, '');
      continue;
    }
    const cacheKey = `${item.sourceLang}->${targetLangCode}|${cleanText}`;
    const cached = noAiTranslateCache.get(cacheKey);
    if (cached && now - cached.cachedAt < NO_AI_TRANSLATE_CACHE_TTL_MS) {
      results.set(item.idx, cached.translation);
      continue;
    }
    const arr = bySource.get(item.sourceLang) || [];
    arr.push({ idx: item.idx, cleanText });
    bySource.set(item.sourceLang, arr);
  }

  const saveCache = (sourceLang: string, srcText: string, translated: string) => {
    if (!translated) return;
    if (noAiTranslateCache.size >= 4000) {
      const oldest = noAiTranslateCache.keys().next().value;
      if (oldest) noAiTranslateCache.delete(oldest);
    }
    noAiTranslateCache.set(`${sourceLang}->${targetLangCode}|${srcText}`, {
      translation: translated,
      cachedAt: Date.now(),
    });
  };

  let googleBlocked = false;
  let myMemoryBlocked = false;

  for (const [sourceLang, groupItems] of bySource.entries()) {
    if (googleBlocked && myMemoryBlocked) break;

    // Deduplicate identical lines within the same batch
    const uniqueTextToIndices = new Map<string, number[]>();
    for (const gi of groupItems) {
      const list = uniqueTextToIndices.get(gi.cleanText) || [];
      list.push(gi.idx);
      uniqueTextToIndices.set(gi.cleanText, list);
    }
    const uniqueList = Array.from(uniqueTextToIndices.keys());

    // Build compact newline-delimited batches (~950 chars max, max 16 lines per batch)
    const batches: string[][] = [];
    let curBatch: string[] = [];
    let curLen = 0;
    for (const txt of uniqueList) {
      if (curBatch.length > 0 && (curBatch.length >= 16 || curLen + txt.length + 1 > 950)) {
        batches.push(curBatch);
        curBatch = [];
        curLen = 0;
      }
      curBatch.push(txt);
      curLen += txt.length + 1;
    }
    if (curBatch.length > 0) batches.push(curBatch);

    // Run up to 3 batches concurrently for fast response
    for (let bStart = 0; bStart < batches.length; bStart += 3) {
      if (googleBlocked && myMemoryBlocked) break;
      const sliceBatches = batches.slice(bStart, bStart + 3);
      await Promise.all(
        sliceBatches.map(async (batch) => {
          if (batch.length > 1 && !googleBlocked) {
            const joined = batch.join('\n');
            const batchRes = await fetchGoogleGtxSingleOrBatch(joined, sourceLang, targetLangCode, 6000);
            if (batchRes.blocked) {
              googleBlocked = true;
            } else if (batchRes.text) {
              const splitOut = batchRes.text.split(/\r?\n/).map((s) => s.trim());
              if (splitOut.length === batch.length && splitOut.every((s) => s.length > 0)) {
                batch.forEach((srcText, i) => {
                  const tr = splitOut[i];
                  saveCache(sourceLang, srcText, tr);
                  (uniqueTextToIndices.get(srcText) || []).forEach((idx) => results.set(idx, tr));
                });
                return;
              }
            }
          }

          // Single-line Google gtx -> MyMemory fallback (bounded concurrency 4 per batch)
          for (let i = 0; i < batch.length; i += 4) {
            if (googleBlocked && myMemoryBlocked) break;
            const mini = batch.slice(i, i + 4);
            await Promise.all(
              mini.map(async (srcText) => {
                let tr: string | null = null;
                if (!googleBlocked) {
                  const gRes = await fetchGoogleGtxSingleOrBatch(srcText, sourceLang, targetLangCode, 4500);
                  if (gRes.blocked) googleBlocked = true;
                  else tr = gRes.text;
                }
                if (!tr && !myMemoryBlocked) {
                  const mRes = await fetchMyMemorySingle(srcText, sourceLang, targetLangCode);
                  if (mRes.blocked) myMemoryBlocked = true;
                  else tr = mRes.text;
                }
                if (tr) {
                  saveCache(sourceLang, srcText, tr);
                  (uniqueTextToIndices.get(srcText) || []).forEach((idx) => results.set(idx, tr!));
                }
              })
            );
          }
        })
      );
    }
  }

  return results;
}

// Zero-AI endpoint to automatically translate lyrics into the selected language (0 Gemini AI tokens)
app.post('/api/translate-lyrics-no-ai', async (req, res) => {
  try {
    const { lines, targetLanguage = 'English (US)' } = req.body || {};
    if (!lines || !Array.isArray(lines)) {
      return res.status(400).json({ error: 'Lines array is required' });
    }

    const targetCode = mapUiLanguageToTranslateCode(targetLanguage);
    const itemsToTranslate: Array<{ idx: number; text: string; sourceLang: 'en' | 'ja' | 'auto' }> = [];
    const directEnglishResults = new Map<number, string>();

    lines.forEach((l: any, idx: number) => {
      const englishBase = String(l?.englishTranslation || '').trim();
      if (targetCode === 'en' && englishBase) {
        directEnglishResults.set(idx, englishBase);
        return;
      }

      const rawJp = String(l?.japaneseText || '').trim();
      const rawText = String(l?.text || '').trim();
      const rawRom = String(l?.romanization || l?.romaji || '').trim();

      if (englishBase) {
        itemsToTranslate.push({ idx, text: englishBase, sourceLang: 'en' });
      } else if (/[\u3040-\u30ff\u4e00-\u9faf]/.test(rawJp)) {
        itemsToTranslate.push({ idx, text: rawJp, sourceLang: 'ja' });
      } else if (/[\u3040-\u30ff\u4e00-\u9faf]/.test(rawText)) {
        itemsToTranslate.push({ idx, text: rawText, sourceLang: 'ja' });
      } else {
        const fallbackSrc = rawText || rawRom || '';
        if (fallbackSrc && !isLikelyEnglishText(fallbackSrc)) {
          const toks = fallbackSrc.split(/\s+/).filter(Boolean);
          const enFlags = classifyLineTokensEnglishVsRomaji(toks);
          const jpConverted = joinJapaneseTokensSmart(
            toks.map((t, tIdx) => {
              if (enFlags[tIdx]) return t;
              const tr = offlineTranslateWord(t, true, false);
              return tr.japaneseText || t;
            })
          );
          if (/[\u3040-\u30ff\u4e00-\u9faf]/.test(jpConverted)) {
            itemsToTranslate.push({ idx, text: jpConverted, sourceLang: 'ja' });
            return;
          }
        }
        itemsToTranslate.push({
          idx,
          text: fallbackSrc,
          sourceLang: fallbackSrc && isLikelyEnglishText(fallbackSrc) ? 'en' : 'auto',
        });
      }
    });

    const translatedMap = await translateLinesNoAiBatch(itemsToTranslate, targetCode);

    const outLines = lines.map((l: any, idx: number) => {
      const resolved =
        directEnglishResults.get(idx) ??
        translatedMap.get(idx) ??
        String(l?.translation || '');
      return {
        index: idx,
        id: l?.id,
        translation: resolved,
      };
    });

    return res.json({
      success: true,
      targetLanguage,
      targetCode,
      lines: outLines,
    });
  } catch (error: any) {
    console.error('No-AI translation error:', error);
    return res.status(500).json({ error: error?.message || 'Error translating lyrics without AI' });
  }
});

function extractYouTubeVideoId(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;
  // Require a valid YouTube link (youtube.com, youtu.be, youtube-nocookie.com) — never treat bare 11-char random text as a video ID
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
    // Fallback URL-anchored regex
  }
  const match = trimmed.match(
    /(?:youtu\.be\/|(?:www\.|m\.|music\.)?youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#\s]*&)?v=|shorts\/|embed\/|live\/|v\/))([a-zA-Z0-9_-]{11})/i
  );
  return match ? match[1] : null;
}

function isYouTubeMusicUrl(input: string): boolean {
  const trimmed = (input || '').trim();
  if (!trimmed) return false;
  try {
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(normalized);
    return url.hostname.toLowerCase() === 'music.youtube.com';
  } catch {
    return /(?:^|https?:\/\/)music\.youtube\.com\//i.test(trimmed);
  }
}

interface YouTubeMusicResolvedMeta {
  title: string;
  artist: string;
  durationSec: number;
  lyricsBrowseId: string;
  plainLyricsLines: string[];
  studioTitle?: string;
  studioArtist?: string;
  studioDurationSec?: number;
}

const ytmMetaCache = new Map<string, { data: YouTubeMusicResolvedMeta; cachedAt: number }>();

async function lookupStreamingCatalogMetadata(
  title: string,
  artist: string,
  targetDurationSec: number
): Promise<{ title: string; artist: string; durationSec: number } | null> {
  const cleanTitle = cleanYouTubeNoise(title || '').replace(/[「」『』]/g, ' ').trim();
  const cleanArtist = (artist || '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\b(?:Various Artists|YouTube Artist)\b/gi, '')
    .trim();
  if (!cleanTitle) return null;

  const norm = (s: string) =>
    (s || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s「」『』\[\]()【】［］\-_/.,!?'"`~:：\u3000]/g, '');

  const splitTitleOptions = cleanTitle
    .split(/\s+[-\u2013\u2014\/]\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  const queryTitle = splitTitleOptions[0] || cleanTitle;
  const term = [cleanArtist, queryTitle].filter(Boolean).join(' ');
  const hasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(term);

  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&country=${hasJp ? 'JP' : 'US'}&entity=song&limit=6`,
      { signal: AbortSignal.timeout(2600) }
    );
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    const items = Array.isArray(json?.results) ? json.results : [];
    if (items.length === 0) return null;

    const targetNorms = Array.from(new Set([norm(cleanTitle), ...splitTitleOptions.map(norm)].filter((x) => x.length >= 2)));
    const targetArtistNorm = norm(cleanArtist);

    let best: { title: string; artist: string; durationSec: number; score: number } | null = null;
    for (const it of items) {
      const t = String(it?.trackName || '').trim();
      const a = String(it?.artistName || '').trim();
      const dur = typeof it?.trackTimeMillis === 'number' && it.trackTimeMillis > 0 ? Math.round(it.trackTimeMillis / 1000) : 0;
      if (!t) continue;
      const tNorm = norm(t);
      const aNorm = norm(a);
      const exactTitle = targetNorms.some((tn) => tn === tNorm);
      const partTitle = targetNorms.some((tn) => tNorm.includes(tn) || tn.includes(tNorm));
      if (!exactTitle && !partTitle) continue;

      let score = exactTitle ? 100 : 40;
      if (targetArtistNorm && aNorm) {
        if (aNorm.includes(targetArtistNorm) || targetArtistNorm.includes(aNorm)) score += 60;
        else score -= 35;
      }
      if (targetDurationSec > 0 && dur > 0) {
        const diff = Math.abs(dur - targetDurationSec);
        if (diff <= 4) score += 70;
        else if (diff <= 12) score += 30;
        else if (diff > 30) score -= 90;
      }
      if (score > 60 && (!best || score > best.score)) {
        best = { title: t, artist: a, durationSec: dur, score };
      }
    }
    return best ? { title: best.title, artist: best.artist, durationSec: best.durationSec } : null;
  } catch {
    return null;
  }
}

async function resolveYouTubeMusicMetadata(videoId: string): Promise<YouTubeMusicResolvedMeta | null> {
  if (!videoId) return null;
  const cached = ytmMetaCache.get(videoId);
  if (cached && Date.now() - cached.cachedAt < SPOTIFY_CACHE_TTL_MS) {
    return cached.data;
  }

  let title = '';
  let artist = '';
  let durationSec = 0;
  let lyricsBrowseId = '';
  const plainLyricsLines: string[] = [];

  try {
    const embRes = await fetch(`https://www.youtube.com/embed/${videoId}`, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(2800),
    });
    if (embRes.ok) {
      const embHtml = await embRes.text();
      const apiKey = embHtml.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1];
      if (apiKey) {
        const nextRes = await fetch(`https://music.youtube.com/youtubei/v1/next?key=${apiKey}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            context: {
              client: {
                clientName: 'WEB_REMIX',
                clientVersion: '1.20241113.01.00',
                hl: 'ja',
                gl: 'JP',
              },
            },
            videoId,
          }),
          signal: AbortSignal.timeout(3000),
        });
        if (nextRes.ok) {
          const nextJson = await nextRes.json().catch(() => null);
          const visited = new Set<any>();
          const walkYtm = (node: any) => {
            if (!node || typeof node !== 'object' || visited.has(node)) return;
            visited.add(node);

            if (node.playlistPanelVideoRenderer) {
              const p = node.playlistPanelVideoRenderer;
              const pVid = String(p.videoId || '');
              if (!pVid || pVid === videoId || !title) {
                const rawPanelTitle = Array.isArray(p.title?.runs)
                  ? p.title.runs.map((r: any) => r.text || '').join('').trim()
                  : '';
                const shortArtist = Array.isArray(p.shortBylineText?.runs)
                  ? String(p.shortBylineText.runs[0]?.text || '').trim()
                  : '';
                const longArtist = Array.isArray(p.longBylineText?.runs)
                  ? String(p.longBylineText.runs[0]?.text || '').trim()
                  : '';
                const durText = Array.isArray(p.lengthText?.runs)
                  ? p.lengthText.runs.map((r: any) => r.text || '').join('').trim()
                  : '';
                if (rawPanelTitle && !title) title = rawPanelTitle;
                const candArtist = (shortArtist || longArtist)
                  .replace(/\s*-\s*Topic$/i, '')
                  .trim();
                if (candArtist && !/^various artists$/i.test(candArtist) && !artist) {
                  artist = candArtist;
                }
                const parsedDur = parseClockDurationToSeconds(durText);
                if (parsedDur > 0 && durationSec === 0) {
                  durationSec = parsedDur;
                }
              }
            }

            if (
              typeof node.browseId === 'string' &&
              node.browseId.startsWith('MPLYt_') &&
              !lyricsBrowseId
            ) {
              lyricsBrowseId = node.browseId;
            }

            if (Array.isArray(node)) {
              for (const child of node) walkYtm(child);
            } else {
              for (const val of Object.values(node)) {
                if (val && typeof val === 'object') walkYtm(val);
              }
            }
          };
          walkYtm(nextJson);

          if (lyricsBrowseId) {
            try {
              const brRes = await fetch(`https://music.youtube.com/youtubei/v1/browse?key=${apiKey}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  context: {
                    client: {
                      clientName: 'WEB_REMIX',
                      clientVersion: '1.20241113.01.00',
                      hl: 'ja',
                      gl: 'JP',
                    },
                  },
                  browseId: lyricsBrowseId,
                }),
                signal: AbortSignal.timeout(2200),
              });
              if (brRes.ok) {
                const brJson = await brRes.json().catch(() => null);
                const rawRuns =
                  brJson?.contents?.sectionListRenderer?.contents?.[0]?.musicDescriptionShelfRenderer?.description?.runs;
                if (Array.isArray(rawRuns)) {
                  const fullLyrics = rawRuns.map((r: any) => r?.text || '').join('');
                  for (const line of fullLyrics.replace(/\r\n/g, '\n').split('\n')) {
                    const lt = line.trim();
                    if (lt) plainLyricsLines.push(lt);
                  }
                }
              }
            } catch {
              // Optional YTM plain lyrics browse
            }
          }
        }
      }
    }
  } catch {
    // Optional YTM metadata
  }

  if (!title && !artist && durationSec === 0 && plainLyricsLines.length === 0) {
    return null;
  }

  const studio = title ? await lookupStreamingCatalogMetadata(title, artist, durationSec) : null;
  const resolved: YouTubeMusicResolvedMeta = {
    title,
    artist,
    durationSec,
    lyricsBrowseId,
    plainLyricsLines,
    ...(studio
      ? {
          studioTitle: studio.title,
          studioArtist: studio.artist,
          studioDurationSec: studio.durationSec,
        }
      : {}),
  };
  if (ytmMetaCache.size >= 50) {
    const oldest = ytmMetaCache.keys().next().value;
    if (oldest) ytmMetaCache.delete(oldest);
  }
  ytmMetaCache.set(videoId, { data: resolved, cachedAt: Date.now() });
  return resolved;
}

function extractSpotifyTrackId(input: string): string | null {
  const trimmed = (input || '').trim();
  if (!trimmed) return null;
  // Require a valid Spotify link (spotify.com/.../track/...) — never treat bare IDs or URIs as links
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
    // Fallback regex
  }
  const regexMatch = trimmed.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([a-zA-Z0-9]{22})/i);
  return regexMatch ? regexMatch[1] : null;
}

async function resolveShortSpotifyLinkIfNeeded(rawInput: string): Promise<string> {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return trimmed;
  if (/^https?:\/\/(?:spotify\.link|spoti\.fi)\//i.test(trimmed)) {
    try {
      const res = await fetch(trimmed, { redirect: 'follow', signal: AbortSignal.timeout(4500) });
      if (res.url) return res.url;
    } catch {
      // ignore shortlink resolve error
    }
  }
  return trimmed;
}

function parseClockDurationToSeconds(text: string): number {
  const parts = String(text || '').trim().split(':').map(Number);
  if (parts.some((n) => isNaN(n) || n < 0)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

interface SpotifyTrackResolved {
  trackId: string;
  spotifyUrl: string;
  title: string;
  artist: string;
  durationSec: number;
  thumbnailUrl: string;
  audioPreviewUrl: string;
  matchedYoutubeVideoId: string;
  matchedYoutubeUrl: string;
}

const spotifyTrackCache = new Map<string, { data: SpotifyTrackResolved; cachedAt: number }>();
const SPOTIFY_CACHE_TTL_MS = 30 * 60 * 1000;

let cachedYtmInnertubeKey: { key: string; fetchedAt: number } | null = null;
const YTM_KEY_TTL_MS = 6 * 60 * 60 * 1000;

async function getYtmInnertubeApiKey(): Promise<string> {
  if (cachedYtmInnertubeKey && Date.now() - cachedYtmInnertubeKey.fetchedAt < YTM_KEY_TTL_MS) {
    return cachedYtmInnertubeKey.key;
  }
  try {
    const res = await fetch('https://music.youtube.com/', {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9,ja;q=0.8',
      },
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const html = await res.text();
      const key = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1] || '';
      if (key) {
        cachedYtmInnertubeKey = { key, fetchedAt: Date.now() };
        return key;
      }
    }
  } catch {
    // ignore YTM key fetch failure
  }
  return '';
}

function normalizeTrackMatchText(raw: string): string {
  return (raw || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s「」『』\[\]()【】（）\-_/.,!?'"`~:!！?\u3000。]/g, '');
}

function stripTrackTitleDecorations(raw: string): string {
  return (raw || '')
    .replace(/\([^)]*(?:feat\.?|ft\.?|with|ver\.?|version|edit|mv|official|audio|video|lyrics?|sub|kan\/rom|rom\/eng|한글자막)[^)]*\)/gi, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/【[^】]*】/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeTrackTitleWords(raw: string, artist: string): string[] {
  const artistLower = (artist || '').toLowerCase();
  const stopWords = new Set([
    'official', 'audio', 'video', 'music', 'clip', 'lyric', 'lyrics', 'mv', 'pv',
    'ver', 'version', 'edit', 'promotion', 'dance', 'practice', 'shot', 'hd', '4k',
    'topic', 'provided', 'youtube', 'feat', 'ft', 'the', 'and', 'no', 'ni', 'wa', 'ga', 'wo',
  ]);
  const rom = /[\u3040-\u30ff\u4e00-\u9faf]/.test(raw) ? wanakana.toRomaji(raw) : raw;
  return `${raw} ${rom}`
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !stopWords.has(t) && !artistLower.includes(t));
}

function doesCandidateTitleMatchTarget(
  candidateTitle: string,
  targetTitle: string,
  cleanTargetTitle: string,
  artist: string
): boolean {
  const candStripped = stripTrackTitleDecorations(candidateTitle);
  const candForms = Array.from(
    new Set(
      [
        normalizeTrackMatchText(candidateTitle),
        normalizeTrackMatchText(candStripped),
        normalizeTrackMatchText(wanakana.toRomaji(candidateTitle)),
        normalizeTrackMatchText(wanakana.toRomaji(candStripped)),
      ].filter((x) => x.length >= 2)
    )
  );
  const targetForms = Array.from(
    new Set(
      [
        normalizeTrackMatchText(targetTitle),
        normalizeTrackMatchText(cleanTargetTitle),
        normalizeTrackMatchText(wanakana.toRomaji(targetTitle)),
        normalizeTrackMatchText(wanakana.toRomaji(cleanTargetTitle)),
      ].filter((x) => x.length >= 2)
    )
  );
  if (candForms.length === 0 || targetForms.length === 0) return false;

  for (const tf of targetForms) {
    for (const cf of candForms) {
      if (cf === tf) return true;
      if (tf.length >= 3 && cf.includes(tf)) return true;
      if (cf.length >= 4 && cf.length >= tf.length * 0.65 && tf.includes(cf)) return true;
    }
  }

  const targetTokens = Array.from(new Set(tokenizeTrackTitleWords(cleanTargetTitle || targetTitle, artist)));
  const candTokenSet = new Set(tokenizeTrackTitleWords(candStripped || candidateTitle, artist));
  if (targetTokens.length === 0 || candTokenSet.size === 0) return false;

  let hits = 0;
  for (const tt of targetTokens) {
    if (candTokenSet.has(tt) || (tt.length >= 4 && [...candTokenSet].some((ct) => ct.includes(tt) || tt.includes(ct)))) {
      hits++;
    }
  }
  return hits >= Math.max(1, Math.ceil(targetTokens.length * 0.6));
}

async function searchYouTubeMusicSongsForSpotify(
  title: string,
  artist: string,
  targetDurationSec: number
): Promise<{ videoId: string; title: string; durationSec: number } | null> {
  if (!title) return null;
  const apiKey = await getYtmInnertubeApiKey();
  if (!apiKey) return null;

  const splitArtists = (raw: string) =>
    (raw || '')
      .split(/\s*,\s*|\s+&\s+|\s{2,}|\s+\/\s+|、/)
      .map((a) => a.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim())
      .filter((a) => a.length >= 2);
  const artistList = splitArtists(artist);
  const primaryArtist = artistList[0] || (artist || '').split(',')[0].trim();
  const cleanTitle = title.replace(/\s*\((?:feat\.?|ft\.?|with|ver\.?)[^)]*\)/gi, '').trim() || title;
  const queries = Array.from(
    new Set(
      [
        primaryArtist ? `${primaryArtist} ${title}` : title,
        artist && artist !== primaryArtist ? `${artist} ${cleanTitle}` : '',
        cleanTitle !== title && primaryArtist ? `${primaryArtist} ${cleanTitle}` : '',
      ].filter((q) => q.trim().length >= 2)
    )
  ).slice(0, 3);

  const ytmCandidates: Array<{
    videoId: string;
    title: string;
    artistLine: string;
    metaLine: string;
    durationSec: number;
    musicVideoType: string;
  }> = [];
  const seen = new Set<string>();

  await Promise.all(
    queries.map(async (query) => {
      try {
        const res = await fetch(`https://music.youtube.com/youtubei/v1/search?key=${apiKey}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://music.youtube.com',
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          },
          body: JSON.stringify({
            context: {
              client: {
                clientName: 'WEB_REMIX',
                clientVersion: '1.20241113.01.00',
                hl: 'en',
                gl: 'JP',
              },
            },
            query,
            // Songs tab filter on YouTube Music
            params: 'EgWKAQIIAWoKEAMQBBAJEAoQBQ%3D%3D',
          }),
          signal: AbortSignal.timeout(4500),
        });
        if (!res.ok) return;
        const json = await res.json().catch(() => null);
        if (!json) return;

        const walk = (node: any) => {
          if (!node || typeof node !== 'object') return;
          if (node.musicResponsiveListItemRenderer) {
            const m = node.musicResponsiveListItemRenderer;
            const watchEp =
              m.overlay?.musicItemThumbnailOverlayRenderer?.content?.musicPlayButtonRenderer?.playNavigationEndpoint
                ?.watchEndpoint;
            const vid = String(m.playlistItemData?.videoId || watchEp?.videoId || '');
            if (vid && !seen.has(vid)) {
              const cols: string[] = Array.isArray(m.flexColumns)
                ? m.flexColumns.map((c: any) =>
                    Array.isArray(c?.musicResponsiveListItemFlexColumnRenderer?.text?.runs)
                      ? c.musicResponsiveListItemFlexColumnRenderer.text.runs.map((r: any) => r?.text || '').join('')
                      : ''
                  )
                : [];
              const itemTitle = (cols[0] || '').trim();
              const metaLine = cols.slice(1).join(' • ').trim();
              const parts = metaLine.split('•').map((p) => p.trim()).filter(Boolean);
              const artistLine = parts[0] || '';
              let durSec = 0;
              for (const part of parts) {
                if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(part)) {
                  durSec = parseClockDurationToSeconds(part);
                  if (durSec > 0) break;
                }
              }
              const musicVideoType = String(
                watchEp?.watchEndpointMusicSupportedConfigs?.watchEndpointMusicConfig?.musicVideoType || ''
              );
              if (itemTitle) {
                seen.add(vid);
                ytmCandidates.push({
                  videoId: vid,
                  title: itemTitle,
                  artistLine,
                  metaLine,
                  durationSec: durSec,
                  musicVideoType,
                });
              }
            }
          }
          if (Array.isArray(node)) {
            for (const c of node) walk(c);
          } else {
            for (const v of Object.values(node)) {
              if (v && typeof v === 'object') walk(v);
            }
          }
        };
        walk(json);
      } catch {
        // ignore YTM search error
      }
    })
  );

  if (ytmCandidates.length === 0) return null;

  const lowerTarget = `${title} ${artist}`.toLowerCase();
  const wantsInstrumental = /\b(instrumental|off\s*vocal|karaoke|inst\.?)\b|オフボーカル|インスト/i.test(lowerTarget);
  const wantsLive = /\b(live|concert|tour|dome|arena|budokan)\b|ライブ|コンサート|ツアー|武道館/i.test(lowerTarget);
  const wantsRemix = /\b(remix|cover|acoustic|nightcore|sped\s*up|slowed|updated)\b|歌ってみた|カバー|リミックス/i.test(lowerTarget);
  const wantsUpdatedVer = /(?:updated|re-?recorded|\'\d{2}\s*ver\.?|\(\d{4}\s*ver\.?\))/i.test(lowerTarget);
  const wantsMv = /\b(mv|music\s*video|music\s*clip|video\s*clip|dance\s*shot|promotion\s*edit)\b|ミュージックビデオ/i.test(lowerTarget);

  const norm = (s: string) =>
    (s || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s「」『』\[\]()【】（）\-_/.,!?'"`~:!！?\u3000。]/g, '');
  const normTitle = norm(title);
  const normCleanTitle = norm(cleanTitle);
  const normArtistTokens = Array.from(new Set([norm(primaryArtist), ...artistList.map(norm)].filter((x) => x.length >= 2)));

  const scored = ytmCandidates
    .map((item) => {
      const fullText = `${item.title} ${item.artistLine} ${item.metaLine}`.toLowerCase();
      if (!wantsInstrumental && /(?:\binstrumental\b|\boff\s*vocal\b|\bkaraoke\b|\bminus\s*one\b|\btribute\b|オフボーカル|カラオケ|オルゴール|ピアノver)/i.test(fullText)) {
        return { item, score: -999 };
      }
      if (!wantsLive && /(?:\blive\b|\bconcert\b|\bdome\s*live\b|\barena\s*tour\b|\bbudokan\b|\bfirst\s*take\b|ライブ|コンサート|ツアー|武道館)/i.test(fullText)) {
        return { item, score: -999 };
      }
      if (!wantsRemix && /(?:\bremix\b|\bnightcore\b|\bsped\s*up\b|\bslowed\b|\b8d\s*audio\b|\bmashup\b|\bcover\s*ver\b|歌ってみた|カバー)/i.test(fullText)) {
        return { item, score: -999 };
      }
      if (!wantsUpdatedVer && /(?:\bupdated\b|\'\d{2}\s*ver\.?|\b20\d{2}\s*ver\.?)/i.test(item.title)) {
        return { item, score: -999 };
      }

      // Reject mismatched duration early on YTM so ATV studio bonuses can NEVER pick an edited/extended version >15s off Spotify
      if (targetDurationSec > 0 && item.durationSec > 0) {
        const durDiff = Math.abs(item.durationSec - targetDurationSec);
        if (durDiff > 16) {
          return { item, score: -999 };
        }
      }

      let score = 0;
      const isAtv = item.musicVideoType === 'MUSIC_VIDEO_TYPE_ATV';
      const isOmv = item.musicVideoType === 'MUSIC_VIDEO_TYPE_OMV';

      if (isAtv) score += 320;
      else if (isOmv) score -= 240;
      else score += 90;

      if (!wantsMv && /(?:\bmv\b|\bm\/v\b|\bpv\b|\bmusic\s*video\b|\bmusic\s*clip\b|\bvideo\s*clip\b|\bdance\s*(?:shot|practice)\b|\bpromotion\s*edit\b|\bshort\s*ver\b|\bteaser\b|\bdigest\b|ミュージックビデオ|ショートver)/i.test(fullText)) {
        score -= 360;
      }

      if (!doesCandidateTitleMatchTarget(item.title, title, cleanTitle, artist)) {
        return { item, score: -999 };
      }

      const itemNorm = norm(item.title);
      const artNorm = norm(`${item.artistLine} ${item.metaLine}`);
      const itemArtistNorm = norm(item.artistLine);
      if (normTitle && itemNorm === normTitle) score += 140;
      else if (normCleanTitle && itemNorm === normCleanTitle) score += 120;
      else if (normTitle && (itemNorm.includes(normTitle) || normTitle.includes(itemNorm))) score += 75;
      else if (normCleanTitle && (itemNorm.includes(normCleanTitle) || normCleanTitle.includes(itemNorm))) score += 60;
      else score += 25;

      const hasArtistMatch = normArtistTokens.some(
        (na) => artNorm.includes(na) || (itemArtistNorm && na.includes(itemArtistNorm))
      );
      if (hasArtistMatch) {
        score += 95;
      } else if (normArtistTokens.length > 0 && item.artistLine) {
        // Only small penalty when duration is exact (handles cross-script artist names like Morning Musume vs モーニング娘。)
        const exactDur = targetDurationSec > 0 && item.durationSec > 0 && Math.abs(item.durationSec - targetDurationSec) <= 3;
        score -= exactDur ? 10 : 75;
      }

      if (targetDurationSec > 0 && item.durationSec > 0) {
        const diff = Math.abs(item.durationSec - targetDurationSec);
        if (diff <= 2) score += 240;
        else if (diff <= 4) score += 170;
        else if (diff <= 7) score += 80;
        else if (diff <= 11) score -= 40;
        else score -= 180;
      }

      return { item, score };
    })
    .filter((x) => x.score >= 220)
    .sort((a, b) => b.score - a.score);

  const best = scored[0]?.item;
  return best ? { videoId: best.videoId, title: best.title, durationSec: best.durationSec } : null;
}

async function findMatchingYouTubeVideo(
  title: string,
  artist: string,
  targetDurationSec: number
): Promise<{ videoId: string; title: string; durationSec: number } | null> {
  if (!title) return null;

  // Always prefer YouTube Music studio audio track (MUSIC_VIDEO_TYPE_ATV) so timing matches Spotify without MV/Dance Shot extra scenes
  const ytmMatch = await searchYouTubeMusicSongsForSpotify(title, artist, targetDurationSec);
  if (ytmMatch) {
    return ytmMatch;
  }
  const primaryArtist = (artist || '').split(',')[0].replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  const cleanTitle = title.replace(/\s*\((?:feat\.?|ft\.?|with)[^)]*\)/gi, '').trim() || title;
  const queries = Array.from(
    new Set(
      [
        primaryArtist ? `"Provided to YouTube" ${cleanTitle} ${primaryArtist}` : `"Provided to YouTube" ${cleanTitle}`,
        primaryArtist ? `${primaryArtist} ${cleanTitle} audio` : `${cleanTitle} audio`,
        primaryArtist ? `${primaryArtist} ${cleanTitle}` : cleanTitle,
      ].filter((q) => q.trim().length >= 2)
    )
  ).slice(0, 3);

  const collected: Array<{
    videoId: string;
    title: string;
    channel: string;
    durationSec: number;
    hasAudioBadge: boolean;
    hasVerifiedBadge: boolean;
    snippet: string;
  }> = [];
  const seen = new Set<string>();

  await Promise.all(
    queries.map(async (query) => {
      try {
        const res = await fetch(
          `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
          {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              'Accept-Language': 'en-US,en;q=0.9,ja;q=0.8',
            },
            signal: AbortSignal.timeout(4500),
          }
        );
        if (!res.ok) return;
        const html = await res.text();
        const match = html.match(/var ytInitialData = (\{.*?\});<\/script>/);
        if (!match) return;
        const json = JSON.parse(match[1]);

        const walk = (node: any) => {
          if (!node || typeof node !== 'object') return;
          if (node.videoRenderer?.videoId) {
            const vr = node.videoRenderer;
            const vid = String(vr.videoId || '');
            if (vid && !seen.has(vid)) {
              const vTitle = Array.isArray(vr.title?.runs)
                ? vr.title.runs.map((r: any) => r.text || '').join('')
                : String(vr.title?.simpleText || '');
              const channel = Array.isArray(vr.ownerText?.runs)
                ? vr.ownerText.runs.map((r: any) => r.text || '').join('')
                : Array.isArray(vr.longBylineText?.runs)
                  ? vr.longBylineText.runs.map((r: any) => r.text || '').join('')
                  : '';
              const badges = Array.isArray(vr.ownerBadges)
                ? vr.ownerBadges
                    .map((b: any) => String(b?.metadataBadgeRenderer?.icon?.iconType || b?.metadataBadgeRenderer?.style || ''))
                    .join(' ')
                : '';
              const hasAudioBadge = /AUDIO_BADGE|OFFICIAL_ARTIST/i.test(badges);
              const hasVerifiedBadge = /CHECK_CIRCLE/i.test(badges);
              const snippet = Array.isArray(vr.detailedMetadataSnippets)
                ? vr.detailedMetadataSnippets
                    .flatMap((s: any) => (Array.isArray(s?.snippetText?.runs) ? s.snippetText.runs.map((r: any) => r.text || '') : []))
                    .join('')
                : '';
              const durSec = parseClockDurationToSeconds(vr.lengthText?.simpleText || '');
              if (durSec > 0) {
                seen.add(vid);
                collected.push({
                  videoId: vid,
                  title: vTitle,
                  channel,
                  durationSec: durSec,
                  hasAudioBadge,
                  hasVerifiedBadge,
                  snippet,
                });
              }
            }
          }
          if (Array.isArray(node)) {
            for (const c of node) walk(c);
          } else {
            for (const v of Object.values(node)) {
              if (v && typeof v === 'object') walk(v);
            }
          }
        };
        walk(json);
      } catch {
        // ignore search error
      }
    })
  );

  if (collected.length === 0) return null;

  const lowerTarget = `${title} ${artist}`.toLowerCase();
  const wantsInstrumental = /\b(instrumental|off\s*vocal|karaoke|inst\.?)\b|オフボーカル|インスト/i.test(lowerTarget);
  const wantsLive = /\b(live|concert|tour|dome|arena)\b|ライブ|コンサート|ツアー|武道館/i.test(lowerTarget);
  const wantsRemix = /\b(remix|cover|acoustic|nightcore|sped\s*up|slowed)\b|歌ってみた|カバー|リミックス/i.test(lowerTarget);
  const wantsMvFallback = /\b(mv|music\s*video|music\s*clip|video\s*clip|dance\s*shot|promotion\s*edit)\b|ミュージックビデオ/i.test(lowerTarget);
  const norm = (s: string) =>
    (s || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s「」『』\[\]()【】（）\-_/.,!?'"`~:\u3000]/g, '');
  const normTitle = norm(cleanTitle);
  const normArtistTokens = (artist || '')
    .split(/\s*,\s*|\s+&\s+|\s{2,}|\s+\/\s+|、/)
    .map((a) => norm(a.replace(/\s*\([^)]*\)\s*/g, ' ')))
    .filter((a) => a.length >= 2);

  const scored = collected
    .map((item) => {
      const fullText = `${item.title} ${item.channel} ${item.snippet}`.toLowerCase();
      if (!wantsInstrumental && /(?:\binstrumental\b|\boff\s*vocal\b|\bkaraoke\b|\bminus\s*one\b|\bin\s+the\s+style\s+of\b|\btribute\b|オフボーカル|カラオケ|オルゴール|ピアノ)/i.test(fullText)) {
        return { item, score: -999 };
      }
      if (!wantsLive && /(?:\blive\b|\bconcert\b|\bdome\s*live\b|\barena\s*tour\b|\bcover\b|\breaction\b|\bpiano\s*ver\b|\bfirst\s*take\b|\bshorts?\b|ライブ|コンサート|ツアー|武道館|歌ってみた|カバー)/i.test(fullText)) {
        return { item, score: -999 };
      }
      if (!wantsRemix && /(?:\bnightcore\b|\bsped\s*up\b|\bslowed\b|\b8d\s*audio\b|\b1\s*hour\b|\bloop\b|\bmashup\b)/i.test(fullText)) {
        return { item, score: -999 };
      }
      if (targetDurationSec > 0 && Math.abs(item.durationSec - targetDurationSec) > 16) {
        return { item, score: -999 };
      }

      if (!doesCandidateTitleMatchTarget(item.title, title, cleanTitle, artist)) {
        return { item, score: -999 };
      }

      let score = 0;
      const itemNorm = norm(item.title);
      const chanNorm = norm(item.channel);
      const snipNorm = norm(item.snippet);
      if (normTitle && itemNorm.includes(normTitle)) score += 75;
      else score += 25;

      const hasArtistMatch = normArtistTokens.some(
        (na) => itemNorm.includes(na) || chanNorm.includes(na) || snipNorm.includes(na)
      );
      if (hasArtistMatch) score += 55;

      const isProvidedToYouTube = /provided to youtube/i.test(item.snippet) || /-\s*topic$/i.test(item.channel);
      const isChannelArtistMatch = normArtistTokens.some(
        (na) => chanNorm.includes(na) || (chanNorm.length >= 2 && na.includes(chanNorm))
      );

      if (item.hasAudioBadge) score += 170;
      if (isProvidedToYouTube) score += 150;
      if (item.hasVerifiedBadge) score += 75;
      if (isChannelArtistMatch) score += 55;

      // Penalize random fan reuploads / lyrics videos / AMVs unless it's an official artist/verified channel
      const looksFanReupload = /(?:lyrics?\s*video|kan\/rom|rom\/eng|eng\s*sub|sub\s*indo|amv|color\s*coded|中日字幕|terjemahan|lirik|fan\s*made)/i.test(item.title);
      if (looksFanReupload && !item.hasAudioBadge && !item.hasVerifiedBadge && !isChannelArtistMatch) {
        score -= 180;
      } else if (!item.hasAudioBadge && !item.hasVerifiedBadge && !isProvidedToYouTube && !isChannelArtistMatch) {
        score -= 60;
      }

      if (!wantsMvFallback && /(?:\bmv\b|\bm\/v\b|\bpv\b|\bmusic\s*video\b|\bmusic\s*clip\b|\bvideo\s*clip\b|\bdance\s*(?:shot|practice)\b|\bpromotion\s*edit\b|\bpromo\s*ver\b|\bshort\s*ver\b|\bteaser\b|\bdigest\b|\bbehind\s*the\s*scenes\b|\bmaking\b|ミュージックビデオ|ショートver)/i.test(fullText)) {
        score -= 320;
      }
      if (/official\s*audio/i.test(item.title) && (item.hasAudioBadge || item.hasVerifiedBadge || isChannelArtistMatch || isProvidedToYouTube)) {
        score += 85;
      }

      if (targetDurationSec > 0) {
        const diff = Math.abs(item.durationSec - targetDurationSec);
        if (diff <= 2) score += 180;
        else if (diff <= 5) score += 120;
        else if (diff <= 9) score += 35;
        else if (diff <= 14) score -= 70;
        else score -= 220;
      }

      return { item, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length > 0) {
    const best = scored[0].item;
    return { videoId: best.videoId, title: best.title, durationSec: best.durationSec };
  }

  // Last-resort fallback ONLY if title matches AND duration matches Spotify closely (never pick an unrelated song)
  if (targetDurationSec > 0) {
    const durationCloseFallback = collected
      .filter((c) => doesCandidateTitleMatchTarget(c.title, title, cleanTitle, artist) && Math.abs(c.durationSec - targetDurationSec) <= 8)
      .sort((a, b) => Math.abs(a.durationSec - targetDurationSec) - Math.abs(b.durationSec - targetDurationSec))[0];
    if (durationCloseFallback) {
      return {
        videoId: durationCloseFallback.videoId,
        title: durationCloseFallback.title,
        durationSec: durationCloseFallback.durationSec,
      };
    }
  }
  const titleMatchedFirst = collected.find((c) => doesCandidateTitleMatchTarget(c.title, title, cleanTitle, artist));
  return titleMatchedFirst && targetDurationSec === 0
    ? { videoId: titleMatchedFirst.videoId, title: titleMatchedFirst.title, durationSec: titleMatchedFirst.durationSec }
    : null;
}

async function findDurationMatchedYouTubeCaptionVideo(
  title: string,
  artist: string,
  targetDurationSec: number,
  excludeVideoId?: string
): Promise<{ videoId: string; title: string; durationSec: number } | null> {
  if (!title) return null;
  const primaryArtist = (artist || '').split(',')[0].replace(/\s*\([^)]*\)\s*/g, ' ').trim();
  const cleanTitle = title.replace(/\s*\((?:feat\.?|ft\.?|with)[^)]*\)/gi, '').trim() || title;
  const queries = Array.from(
    new Set(
      [
        primaryArtist ? `${primaryArtist} ${cleanTitle}` : cleanTitle,
        primaryArtist ? `${cleanTitle} ${primaryArtist} 歌詞` : `${cleanTitle} 歌詞`,
      ].filter((q) => q.trim().length >= 2)
    )
  ).slice(0, 2);

  const collected: Array<{
    videoId: string;
    title: string;
    channel: string;
    durationSec: number;
    hasCcBadge: boolean;
    isTopicAudio: boolean;
  }> = [];
  const seen = new Set<string>();

  await Promise.all(
    queries.map(async (query) => {
      try {
        const res = await fetch(
          `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
          {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
            },
            signal: AbortSignal.timeout(4000),
          }
        );
        if (!res.ok) return;
        const html = await res.text();
        const match = html.match(/var ytInitialData = (\{.*?\});<\/script>/);
        if (!match) return;
        const json = JSON.parse(match[1]);

        const walk = (node: any) => {
          if (!node || typeof node !== 'object') return;
          if (node.videoRenderer?.videoId) {
            const vr = node.videoRenderer;
            const vid = String(vr.videoId || '');
            if (vid && vid !== excludeVideoId && !seen.has(vid)) {
              const vTitle = Array.isArray(vr.title?.runs)
                ? vr.title.runs.map((r: any) => r.text || '').join('')
                : String(vr.title?.simpleText || '');
              const channel = Array.isArray(vr.ownerText?.runs)
                ? vr.ownerText.runs.map((r: any) => r.text || '').join('')
                : Array.isArray(vr.longBylineText?.runs)
                  ? vr.longBylineText.runs.map((r: any) => r.text || '').join('')
                  : '';
              const ownerBadges = Array.isArray(vr.ownerBadges)
                ? vr.ownerBadges
                    .map((b: any) => String(b?.metadataBadgeRenderer?.icon?.iconType || b?.metadataBadgeRenderer?.style || ''))
                    .join(' ')
                : '';
              const itemBadges = Array.isArray(vr.badges)
                ? vr.badges
                    .map((b: any) => String(b?.metadataBadgeRenderer?.label || b?.metadataBadgeRenderer?.style || ''))
                    .join(' ')
                : '';
              const hasCcBadge = /(?:\bCC\b|字幕|BADGE_STYLE_TYPE_SIMPLE.*SUBTITLES)/i.test(itemBadges);
              const isTopicAudio = /-\s*topic$/i.test(channel) || /AUDIO_BADGE/i.test(ownerBadges);
              const durSec = parseClockDurationToSeconds(vr.lengthText?.simpleText || '');
              if (durSec > 0 && vTitle) {
                seen.add(vid);
                collected.push({
                  videoId: vid,
                  title: vTitle,
                  channel,
                  durationSec: durSec,
                  hasCcBadge,
                  isTopicAudio,
                });
              }
            }
          }
          if (Array.isArray(node)) {
            for (const c of node) walk(c);
          } else {
            for (const v of Object.values(node)) {
              if (v && typeof v === 'object') walk(v);
            }
          }
        };
        walk(json);
      } catch {
        // ignore search errors
      }
    })
  );

  if (collected.length === 0) return null;

  const lowerTarget = `${title} ${artist}`.toLowerCase();
  const wantsInstrumental = /\b(instrumental|off\s*vocal|karaoke|inst\.?)\b|オフボーカル|インスト/i.test(lowerTarget);
  const wantsLive = /\b(live|concert|tour|dome|arena|fest(?:ival)?)\b|ライブ|コンサート|ツアー|武道館|ひなフェス|ホール/i.test(lowerTarget);
  const wantsRemix = /\b(remix|cover|acoustic|nightcore|sped\s*up|slowed)\b|歌ってみた|カバー|リミックス/i.test(lowerTarget);

  const scored = collected
    .map((item) => {
      if (item.isTopicAudio) return { item, score: -999 };
      const fullText = `${item.title} ${item.channel}`.toLowerCase();
      if (!wantsInstrumental && /(?:\binstrumental\b|\boff\s*vocal\b|\bkaraoke\b|\bminus\s*one\b|\btribute\b|オフボーカル|カラオケ|オルゴール|ピアノ)/i.test(fullText)) {
        return { item, score: -999 };
      }
      if (!wantsLive && /(?:\blive\b|\bconcert\b|\bdome\s*live\b|\barena\s*tour\b|\bfirst\s*take\b|\bshorts?\b|\bdance\s*practice\b|\bpromotion\s*edit\b|\bshort\s*ver\b|\bteaser\b|ライブ|コンサート|ツアー|武道館|ひなフェス|ホール|歌ってみた|カバー|ボーカルrec|一本繋ぎ)/i.test(fullText)) {
        return { item, score: -999 };
      }
      if (!wantsRemix && /(?:\bremix\b|\bnightcore\b|\bsped\s*up\b|\bslowed\b|\b8d\s*audio\b|\bmashup\b)/i.test(fullText)) {
        return { item, score: -999 };
      }
      if (targetDurationSec > 0 && Math.abs(item.durationSec - targetDurationSec) > 4) {
        return { item, score: -999 };
      }
      if (!doesCandidateTitleMatchTarget(item.title, title, cleanTitle, artist)) {
        return { item, score: -999 };
      }

      let score = 100;
      if (item.hasCcBadge) score += 120;
      if (/(?:lyrics?|歌詞|歌割り|sub|字幕)/i.test(item.title)) score += 30;
      if (targetDurationSec > 0) {
        const diff = Math.abs(item.durationSec - targetDurationSec);
        if (diff <= 1) score += 180;
        else if (diff <= 2) score += 140;
        else if (diff <= 3) score += 90;
        else score += 40;
      }
      return { item, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  const best = scored[0]?.item;
  return best ? { videoId: best.videoId, title: best.title, durationSec: best.durationSec } : null;
}

async function resolveSpotifyTrackWithPlayback(trackId: string): Promise<SpotifyTrackResolved | null> {
  const hit = spotifyTrackCache.get(trackId);
  if (hit && Date.now() - hit.cachedAt < SPOTIFY_CACHE_TTL_MS) {
    return hit.data;
  }

  const spotifyUrl = `https://open.spotify.com/track/${trackId}`;
  let title = '';
  let artist = '';
  let durationSec = 0;
  let thumbnailUrl = '';
  let audioPreviewUrl = '';

  const [embedRes, oembedRes] = await Promise.allSettled([
    fetch(`https://open.spotify.com/embed/track/${trackId}`, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(5500),
    }),
    fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(spotifyUrl)}`, {
      signal: AbortSignal.timeout(4500),
    }),
  ]);

  if (embedRes.status === 'fulfilled' && embedRes.value.ok) {
    try {
      const html = await embedRes.value.text();
      const nextMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
      if (nextMatch) {
        const nextJson = JSON.parse(nextMatch[1]);
        const entity = nextJson?.props?.pageProps?.state?.data?.entity;
        if (entity) {
          title = String(entity.name || entity.title || '').trim();
          if (Array.isArray(entity.artists)) {
            artist = entity.artists
              .map((a: any) => String(a?.name || '').trim())
              .filter(Boolean)
              .join(', ');
          }
          if (typeof entity.duration === 'number' && entity.duration > 0) {
            durationSec = Math.round(entity.duration / 1000);
          }
          if (typeof entity.audioPreview?.url === 'string') {
            audioPreviewUrl = entity.audioPreview.url.trim();
          }
          const imgs = entity.visualIdentity?.image;
          if (Array.isArray(imgs) && imgs.length > 0) {
            thumbnailUrl = String(imgs[0]?.url || '').trim();
          }
        }
      }
    } catch {
      // ignore embed parse error
    }
  }

  if (oembedRes.status === 'fulfilled' && oembedRes.value.ok) {
    try {
      const oembed = await oembedRes.value.json();
      if (!title && typeof oembed?.title === 'string') {
        title = oembed.title.trim();
      }
      if (!thumbnailUrl && typeof oembed?.thumbnail_url === 'string') {
        thumbnailUrl = oembed.thumbnail_url.trim();
      }
    } catch {
      // ignore oembed parse error
    }
  }

  if (!title) return null;

  const matchedYt = await findMatchingYouTubeVideo(title, artist, durationSec);
  const resolved: SpotifyTrackResolved = {
    trackId,
    spotifyUrl,
    title,
    artist: artist || 'Spotify Artist',
    durationSec: durationSec || matchedYt?.durationSec || 0,
    thumbnailUrl,
    audioPreviewUrl,
    matchedYoutubeVideoId: matchedYt?.videoId || '',
    matchedYoutubeUrl: matchedYt?.videoId ? `https://music.youtube.com/watch?v=${matchedYt.videoId}` : '',
  };

  if (spotifyTrackCache.size >= 40) {
    const oldest = spotifyTrackCache.keys().next().value;
    if (oldest) spotifyTrackCache.delete(oldest);
  }
  spotifyTrackCache.set(trackId, { data: resolved, cachedAt: Date.now() });
  return resolved;
}

function decodeHtmlEntities(text: string): string {
  return (text || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\s+/g, ' ')
    .trim();
}

function parseTimestampSec(ts: string): number | null {
  const clean = (ts || '').trim().replace(',', '.');
  const m = clean.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (!m) return null;
  const hrs = m[1] ? Number(m[1]) : 0;
  const mins = Number(m[2]);
  const secs = Number(m[3]);
  if (isNaN(hrs) || isNaN(mins) || isNaN(secs)) return null;
  return Number((hrs * 3600 + mins * 60 + secs).toFixed(3));
}

function cleanCueText(rawLine: string): string {
  const withoutTags = (rawLine || '')
    // Strip WebVTT inline word timestamps like <00:00:16.222>
    .replace(/<\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d+)?>/g, '')
    // Strip WebVTT/SRT styling & ruby tags while keeping their inner text
    .replace(/<\/?(?:c|i|b|u|v|lang|ruby|rt|font)(?:\.[^>]*)?(?:\s+[^>]*)?>/gi, '');
  return decodeHtmlEntities(withoutTags).replace(/\s+/g, ' ').trim();
}

function parseManualYouTubeTranscriptText(raw: string): Array<{ text: string; startTime: number; endTime: number }> {
  const normalizedRaw = (raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');

  // If raw payload is YouTube timedtext XML (<text start="..." dur="...">)
  if (/<text\s+start=/i.test(normalizedRaw)) {
    const xmlItems: Array<{ text: string; startTime: number; endTime: number }> = [];
    const matches = normalizedRaw.matchAll(/<text\s+start="([^"]+)"(?:\s+dur="([^"]+)")?[^>]*>([\s\S]*?)<\/text>/g);
    for (const m of matches) {
      const startSec = Number(parseFloat(m[1]).toFixed(3));
      const durSec = Number((parseFloat(m[2] || '2.5') || 2.5).toFixed(3));
      const txt = cleanCueText(m[3].replace(/<[^>]+>/g, ''));
      if (!txt || isNaN(startSec)) continue;
      xmlItems.push({
        text: txt,
        startTime: startSec,
        endTime: Number((startSec + Math.max(0.25, durSec)).toFixed(3)),
      });
    }
    if (xmlItems.length > 0) return xmlItems;
  }

  const lines = normalizedRaw.split('\n').map((l) => l.trim());
  const items: Array<{ text: string; startTime: number; endTime?: number }> = [];
  let activeCue: { text: string; startTime: number; endTime?: number } | null = null;
  let inVttHeaderBlock = false;

  const commitActiveCue = () => {
    if (activeCue && activeCue.text.trim().length > 0) {
      items.push({
        text: activeCue.text.trim(),
        startTime: activeCue.startTime,
        endTime: activeCue.endTime,
      });
    }
    activeCue = null;
  };

  for (const line of lines) {
    if (!line) {
      inVttHeaderBlock = false;
      if (activeCue && activeCue.text.trim().length > 0) {
        commitActiveCue();
      }
      continue;
    }

    if (/^(?:WEBVTT(?:\s.*)?|STYLE|REGION|NOTE(?:\s.*)?)$/i.test(line)) {
      if (/^(?:STYLE|REGION|NOTE)$/i.test(line)) {
        inVttHeaderBlock = true;
      }
      continue;
    }
    if (inVttHeaderBlock) continue;
    if (/^(?:Kind|Language):/i.test(line)) continue;
    if (/^\d+$/.test(line)) {
      // SRT/VTT cue index separates cues
      if (activeCue && activeCue.text.trim().length > 0) {
        commitActiveCue();
      }
      continue;
    }

    // 1) Range timestamp e.g. "00:00:12.762 --> 00:00:13.846 align:start"
    const rangeMatch = line.match(/^((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)(?:\s+.*)?$/);
    if (rangeMatch) {
      commitActiveCue();
      const s = parseTimestampSec(rangeMatch[1]);
      const e = parseTimestampSec(rangeMatch[2]);
      if (s !== null) {
        activeCue = {
          text: '',
          startTime: s,
          endTime: e !== null && e > s ? e : undefined,
        };
      }
      continue;
    }

    // 2) Inline range + text e.g. "00:00:12.762 - 00:00:13.846 WOW WOW" or "[00:12.76 - 00:13.84] WOW WOW"
    const inlineRangeMatch = line.match(/^\[?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\]?\s*(?:-|to|–|—)\s*\[?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\]?\s+(.+)$/i);
    if (inlineRangeMatch) {
      const s = parseTimestampSec(inlineRangeMatch[1]);
      const e = parseTimestampSec(inlineRangeMatch[2]);
      const txt = cleanCueText(inlineRangeMatch[3].replace(/^[-•–—|]\s+/, ''));
      if (s !== null && txt) {
        commitActiveCue();
        activeCue = {
          text: txt,
          startTime: s,
          endTime: e !== null && e > s ? e : undefined,
        };
        continue;
      }
    }

    // 3) Inline timestamp + text e.g. "00:00:12.762   WOW WOW" or "[00:12.34] lyrics" or "0:12 - lyrics"
    const inlineMatch = line.match(/^\[?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\]?\s+(.+)$/);
    if (inlineMatch) {
      const s = parseTimestampSec(inlineMatch[1]);
      const txt = cleanCueText(inlineMatch[2].replace(/^[-•–—|]\s+/, ''));
      if (s !== null && txt) {
        commitActiveCue();
        activeCue = { text: txt, startTime: s };
        continue;
      }
    }

    // 4) Standalone timestamp e.g. "0:12" or "00:00:12.762" (YouTube transcript panel format)
    const soloMatch = line.match(/^\[?((?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d+)?)\]?$/);
    if (soloMatch) {
      const s = parseTimestampSec(soloMatch[1]);
      if (s !== null) {
        commitActiveCue();
        activeCue = { text: '', startTime: s };
      }
      continue;
    }

    // 5) Continuation text line for active cue (handles multi-line captions cleanly without dropping lines)
    if (activeCue) {
      const txt = cleanCueText(line);
      if (txt) {
        activeCue.text = activeCue.text ? `${activeCue.text} ${txt}`.trim() : txt;
      }
    }
  }

  commitActiveCue();

  items.sort((a, b) => a.startTime - b.startTime);

  return items.map((item, idx) => {
    const next = items[idx + 1];
    let endTime: number;
    if (typeof item.endTime === 'number' && item.endTime > item.startTime) {
      endTime = Number(item.endTime.toFixed(3));
    } else if (next && next.startTime > item.startTime) {
      const gapUntilNext = next.startTime - item.startTime;
      if (gapUntilNext > 6.5) {
        const mora = Math.max(2, estimateVocalMoraCount(item.text));
        const maxPhraseDur = Math.max(4.5, Math.min(8.5, mora * 0.42 + 1.8));
        endTime = Number(Math.min(next.startTime - 0.02, item.startTime + maxPhraseDur).toFixed(3));
      } else {
        endTime = Number(Math.max(item.startTime + 0.05, next.startTime - 0.02).toFixed(3));
      }
    } else {
      endTime = Number((item.startTime + 3.5).toFixed(3));
    }
    return {
      text: item.text,
      startTime: Number(item.startTime.toFixed(3)),
      endTime,
    };
  });
}

function parseThirdPartyTranscriptSegments(
  segments: Array<{ start?: number; duration?: number; dur?: number; text?: string }>
): Array<{ text: string; startTime: number; endTime: number }> {
  if (!Array.isArray(segments) || segments.length === 0) return [];
  const parsed: Array<{ text: string; startTime: number; endTime: number }> = [];

  for (const seg of segments) {
    const txt = cleanCueText(String(seg?.text || ''));
    if (!txt || /^\[.*\]$/.test(txt) || /^[♪♫\s]+$/.test(txt)) continue;
    const startVal = Number(seg?.start);
    if (!Number.isFinite(startVal) || startVal < 0) continue;
    const startSec = Number(startVal.toFixed(3));
    const durRaw = Number(seg?.duration ?? seg?.dur ?? 2.5);
    const durSec = Number.isFinite(durRaw) && durRaw > 0 ? Math.max(0.25, durRaw) : 2.5;
    parsed.push({
      text: txt,
      startTime: startSec,
      endTime: Number((startSec + durSec).toFixed(3)),
    });
  }

  parsed.sort((a, b) => a.startTime - b.startTime);
  for (let i = 0; i < parsed.length - 1; i++) {
    const nextStart = parsed[i + 1].startTime;
    if (nextStart > parsed[i].startTime && parsed[i].endTime > nextStart - 0.02) {
      parsed[i].endTime = Number(Math.max(parsed[i].startTime + 0.1, nextStart - 0.02).toFixed(3));
    }
  }
  return parsed;
}

const PURE_VOCAL_CHANT_REGEX =
  /^(?:wow|yeah|oh+|ah+|ooh+|hey|la+|na+|sha+|da+|doo+|uh+|ha+|hu+|mm+|hm+)(?:[\s,!?.]+(?:wow|yeah|oh+|ah+|ooh+|hey|la+|na+|sha+|da+|doo+|uh+|ha+|hu+|mm+|hm+))*[!?.]*$/i;

let kuromojiTokenizerPromise: Promise<kuromoji.Tokenizer<kuromoji.IpadicFeatures> | null> | null = null;

function getKuromojiTokenizer(): Promise<kuromoji.Tokenizer<kuromoji.IpadicFeatures> | null> {
  if (!kuromojiTokenizerPromise) {
    const resPath = typeof (process as any).resourcesPath === 'string' ? (process as any).resourcesPath : '';
    const candidateDictDirs = [
      process.env.KUROMOJI_DICT_DIR || '',
      resPath ? path.join(resPath, 'kuromoji/dict') : '',
      resPath ? path.join(resPath, 'app.asar.unpacked/node_modules/kuromoji/dict') : '',
      path.join(process.cwd(), 'node_modules/kuromoji/dict'),
      path.join(__dirname, 'node_modules/kuromoji/dict'),
      path.join(__dirname, '../node_modules/kuromoji/dict'),
    ].filter(Boolean);
    const dicPath = candidateDictDirs.find((dir) => fs.existsSync(dir)) || candidateDictDirs[0];
    kuromojiTokenizerPromise = new Promise((resolve) => {
      kuromoji.builder({ dicPath }).build((err, tokenizer) => {
        if (err) {
          console.warn('Kuromoji tokenizer init failed, falling back to basic dictionary:', err?.message || err);
          resolve(null);
          return;
        }
        resolve(tokenizer);
      });
    });
  }
  return kuromojiTokenizerPromise;
}

function convertJapaneseLineWithKuromoji(
  tokenizer: kuromoji.Tokenizer<kuromoji.IpadicFeatures> | null,
  jpText: string
): {
  romanization: string;
  japaneseText: string;
  furigana: string;
  words: Array<{ text: string; romanization: string; japaneseText: string; furigana: string }>;
} {
  const cleanJp = (jpText || '').trim();
  if (!cleanJp) {
    return { romanization: '', japaneseText: '', furigana: '', words: [] };
  }

  if (!tokenizer) {
    const tokens = segmentJapaneseText(cleanJp);
    const converted = tokens.map((tok) => {
      const c = offlineTranslateWord(tok, false);
      return {
        text: tok,
        romanization: c.romanization || tok,
        japaneseText: tok,
        furigana: c.furigana || '',
      };
    });
    return {
      romanization: converted.map((c) => c.romanization).filter(Boolean).join(' ').trim(),
      japaneseText: cleanJp,
      furigana: converted.map((c) => c.furigana).filter(Boolean).join(' ').trim(),
      words: converted,
    };
  }

  const rawTokens = tokenizer.tokenize(cleanJp);
  const groups: Array<{
    surface: string;
    hira: string;
    pos: string;
    isAscii?: boolean;
  }> = [];

  const RARE_KANJI_READING_MAP: Record<string, string> = {
    '昏': 'くら',
    '謳': 'うた',
    '繋': 'つな',
    '辿': 'たど',
    '滲': 'にじ',
    '呟': 'つぶや',
    '囁': 'ささや',
    '煌': 'きら',
    '刹': 'せつ',
    '那': 'な',
    '凛': 'りん',
    '蒼': 'あお',
    '碧': 'あお',
    '紅': 'くれない',
    '儚': 'はかな',
    '濡': 'ぬ',
    '溢': 'あふ',
    '零': 'こぼ',
    '翳': 'かざ',
    '揺': 'ゆ',
    '騙': 'だま',
  };

  for (let idx = 0; idx < rawTokens.length; idx++) {
    const tk = rawTokens[idx];
    let surf = String(tk.surface_form || '');
    if (!surf || /^\s+$/.test(surf)) continue;

    if (/^[、。！？!?,.「」『』()（）\[\]【】〈〉《》“”‘’：；・…—\-~～♪★☆]+$/.test(surf)) {
      if (groups.length > 0) {
        groups[groups.length - 1].surface += surf;
      }
      continue;
    }

    if (!/[\u3040-\u30ff\u4e00-\u9faf\u3400-\u4dbf]/.test(surf)) {
      const prevGroup = groups[groups.length - 1];
      if (
        prevGroup?.isAscii &&
        (surf === "'" ||
          surf === '’' ||
          ((prevGroup.surface.endsWith("'") || prevGroup.surface.endsWith('’')) && /^[A-Za-z]+$/.test(surf)) ||
          (prevGroup.surface.endsWith('.') && /^[A-Za-z0-9]+$/.test(surf)))
      ) {
        prevGroup.surface += surf;
        prevGroup.hira += surf;
      } else {
        groups.push({ surface: surf, hira: surf, pos: tk.pos || '名詞', isAscii: true });
      }
      continue;
    }

    let readingKata = tk.reading && tk.reading !== '*' ? tk.reading : '';
    let hira = '';

    // Handle 一 + 人 -> ひとり and 二 + 人 -> ふたり when followed by non-counter context
    if (surf === '一' && rawTokens[idx + 1]?.surface_form === '人') {
      const afterSurf = String(rawTokens[idx + 2]?.surface_form || '');
      if (!/^[目年間つ回番]/.test(afterSurf)) {
        surf = '一人';
        hira = 'ひとり';
        idx += 1;
      }
    } else if (surf === '二' && rawTokens[idx + 1]?.surface_form === '人') {
      const afterSurf = String(rawTokens[idx + 2]?.surface_form || '');
      if (!/^(?:称|三脚|羽|枚)/.test(afterSurf)) {
        surf = '二人';
        hira = 'ふたり';
        idx += 1;
      }
    }

    // Handle 昏 + い -> 昏い (くらい) and 昏 + いま + ま -> 昏い (くらい) + まま
    if (!hira && surf === '昏') {
      const nextSurf = String(rawTokens[idx + 1]?.surface_form || '');
      if (nextSurf === 'い') {
        surf = '昏い';
        hira = 'くらい';
        idx += 1;
      } else if (nextSurf === 'いま' && rawTokens[idx + 2]?.surface_form === 'ま') {
        groups.push({ surface: '昏い', hira: 'くらい', pos: '形容詞' });
        groups.push({ surface: 'まま', hira: 'まま', pos: '名詞' });
        idx += 2;
        continue;
      }
    }

    if (!hira) {
      if (readingKata) {
        hira = wanakana.toHiragana(readingKata);
      } else {
        const offlineFallback = offlineTranslateWord(surf, false);
        if (offlineFallback.furigana && !/[\u4e00-\u9faf\u3400-\u4dbf]/.test(offlineFallback.furigana)) {
          hira = offlineFallback.furigana;
        } else {
          const mappedChars = Array.from(surf)
            .map((ch) => RARE_KANJI_READING_MAP[ch] || ch)
            .join('');
          hira = wanakana.toHiragana(mappedChars);
        }
      }
    }

    if (/[\u4e00-\u9faf\u3400-\u4dbf]/.test(hira)) {
      hira = Array.from(hira)
        .map((ch) => {
          if (/[\u4e00-\u9faf\u3400-\u4dbf]/.test(ch)) {
            if (RARE_KANJI_READING_MAP[ch]) return RARE_KANJI_READING_MAP[ch];
            const charFallback = offlineTranslateWord(ch, false);
            if (charFallback.furigana && !/[\u4e00-\u9faf\u3400-\u4dbf]/.test(charFallback.furigana)) {
              return charFallback.furigana;
            }
          }
          return ch;
        })
        .join('');
    }

    if (surf === '降り' && rawTokens[idx + 1]?.surface_form?.startsWith('止')) {
      hira = 'ふり';
    }
    if (tk.pos === '助詞') {
      if (surf === 'は') hira = 'わ';
      else if (surf === 'へ') hira = 'え';
      else if (surf === 'を') hira = 'を';
    }

    const prev = groups[groups.length - 1];
    const prevIsVerbOrAdj = prev && (prev.pos === '動詞' || prev.pos === '形容詞' || prev.pos === '助動詞');
    const shouldMergeWithPrev =
      prev &&
      !prev.isAscii &&
      (
        (tk.pos === '助動詞' && prevIsVerbOrAdj && !((surf === 'だ' || surf === 'です') && prev.pos === '助動詞')) ||
        tk.pos_detail_1 === '接尾' ||
        (tk.pos_detail_1 === '非自立' && prevIsVerbOrAdj) ||
        (tk.pos === '助詞' && tk.pos_detail_1 === '接続助詞' && prevIsVerbOrAdj) ||
        /^[っんゃゅょぁぃぅぇぉー]$/.test(hira) ||
        prev.hira.endsWith('っ')
      );

    if (shouldMergeWithPrev) {
      prev.surface += surf;
      prev.hira += hira;
      prev.pos = tk.pos || prev.pos;
    } else {
      groups.push({ surface: surf, hira, pos: tk.pos || '' });
    }
  }

  const words = groups.map((g) => {
    if (g.isAscii) {
      return {
        text: g.surface,
        romanization: g.surface,
        japaneseText: g.surface,
        furigana: '',
      };
    }
    const rom =
      g.hira === 'を'
        ? 'wo'
        : wanakana.toRomaji(g.hira).replace(/[\u3040-\u30ff\u4e00-\u9faf\u3400-\u4dbf]/g, '').trim();
    const hasKanji = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(g.surface);
    const cleanFuri = hasKanji && !/[\u4e00-\u9faf\u3400-\u4dbf]/.test(g.hira) && g.hira !== g.surface ? g.hira : '';
    return {
      text: g.surface,
      romanization: rom || g.surface,
      japaneseText: g.surface,
      furigana: cleanFuri,
    };
  });

  return {
    romanization: words.map((w) => w.romanization).filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(),
    japaneseText: cleanJp,
    furigana: words.map((w) => w.furigana).filter(Boolean).join(' ').trim(),
    words,
  };
}

interface AtomicKuromojiMorpheme {
  surface: string;
  hira: string;
  rom: string;
  isAscii: boolean;
  hasKanji: boolean;
}

function extractKuromojiAtomicMorphemes(
  tokenizer: kuromoji.Tokenizer<kuromoji.IpadicFeatures> | null,
  jpText: string,
  fallbackWords?: Array<{ text: string; romanization: string; japaneseText: string; furigana: string }>
): AtomicKuromojiMorpheme[] {
  const cleanJp = (jpText || '').trim();
  if (!cleanJp) return [];
  if (!tokenizer) {
    if (Array.isArray(fallbackWords) && fallbackWords.length > 0) {
      return fallbackWords.map((w) => ({
        surface: w.japaneseText || w.text,
        hira: w.furigana || wanakana.toHiragana(w.romanization || ''),
        rom: w.romanization || w.text,
        isAscii: !/[\u3040-\u30ff\u4e00-\u9faf\u3400-\u4dbf]/.test(w.japaneseText || w.text),
        hasKanji: /[\u4e00-\u9faf\u3400-\u4dbf]/.test(w.japaneseText || w.text),
      }));
    }
    return segmentJapaneseText(cleanJp).map((tok) => {
      const c = offlineTranslateWord(tok, false);
      return {
        surface: tok,
        hira: c.furigana || (tok === 'を' ? 'を' : wanakana.toHiragana(tok)),
        rom: c.romanization || tok,
        isAscii: !/[\u3040-\u30ff\u4e00-\u9faf\u3400-\u4dbf]/.test(tok),
        hasKanji: /[\u4e00-\u9faf\u3400-\u4dbf]/.test(tok),
      };
    });
  }

  const RARE_KANJI_MAP: Record<string, string> = {
    '昏': 'くら', '謳': 'うた', '繋': 'つな', '辿': 'たど', '滲': 'にじ',
    '呟': 'つぶや', '囁': 'ささや', '煌': 'きら', '刹': 'せつ', '那': 'な',
    '凛': 'りん', '蒼': 'あお', '碧': 'あお', '紅': 'くれない', '儚': 'はかな',
    '濡': 'ぬ', '溢': 'あふ', '零': 'こぼ', '翳': 'かざ', '揺': 'ゆ', '騙': 'だま',
  };

  const rawTokens = tokenizer.tokenize(cleanJp);
  const morphs: Array<{ surface: string; hira: string; isAscii: boolean }> = [];
  let pendingLeadPunct = '';

  for (let idx = 0; idx < rawTokens.length; idx++) {
    const tk = rawTokens[idx];
    let surf = String(tk.surface_form || '');
    if (!surf || /^\s+$/.test(surf)) continue;

    if (/^[、。！？!?,.「」『』()（）\[\]【】〈〉《》“”‘’：；・…—\-~～♪★☆]+$/.test(surf)) {
      if (morphs.length > 0 && !/^[「『(\[（【〈《“‘]$/.test(surf)) {
        morphs[morphs.length - 1].surface += surf;
      } else {
        pendingLeadPunct += surf;
      }
      continue;
    }

    if (!/[\u3040-\u30ff\u4e00-\u9faf\u3400-\u4dbf]/.test(surf)) {
      const prev = morphs[morphs.length - 1];
      if (
        prev?.isAscii &&
        (surf === "'" ||
          surf === '’' ||
          ((prev.surface.endsWith("'") || prev.surface.endsWith('’')) && /^[A-Za-z]+$/.test(surf)) ||
          (prev.surface.endsWith('.') && /^[A-Za-z0-9]+$/.test(surf)))
      ) {
        prev.surface += surf;
        prev.hira += surf;
      } else {
        morphs.push({ surface: pendingLeadPunct + surf, hira: surf, isAscii: true });
        pendingLeadPunct = '';
      }
      continue;
    }

    let readingKata = tk.reading && tk.reading !== '*' ? tk.reading : '';
    let hira = '';

    if (surf === '一' && rawTokens[idx + 1]?.surface_form === '人') {
      const afterSurf = String(rawTokens[idx + 2]?.surface_form || '');
      if (!/^[目年間つ回番]/.test(afterSurf)) {
        surf = '一人';
        hira = 'ひとり';
        idx += 1;
      }
    } else if (surf === '二' && rawTokens[idx + 1]?.surface_form === '人') {
      const afterSurf = String(rawTokens[idx + 2]?.surface_form || '');
      if (!/^(?:称|三脚|羽|枚)/.test(afterSurf)) {
        surf = '二人';
        hira = 'ふたり';
        idx += 1;
      }
    }
    if (!hira && surf === '昏') {
      const nextSurf = String(rawTokens[idx + 1]?.surface_form || '');
      if (nextSurf === 'い') {
        surf = '昏い';
        hira = 'くらい';
        idx += 1;
      } else if (nextSurf === 'いま' && rawTokens[idx + 2]?.surface_form === 'ま') {
        morphs.push({ surface: pendingLeadPunct + '昏い', hira: 'くらい', isAscii: false });
        morphs.push({ surface: 'まま', hira: 'まま', isAscii: false });
        pendingLeadPunct = '';
        idx += 2;
        continue;
      }
    }

    if (!hira) {
      if (readingKata) {
        hira = wanakana.toHiragana(readingKata);
      } else {
        const offlineFallback = offlineTranslateWord(surf, false);
        if (offlineFallback.furigana && !/[\u4e00-\u9faf\u3400-\u4dbf]/.test(offlineFallback.furigana)) {
          hira = offlineFallback.furigana;
        } else {
          const mappedChars = Array.from(surf).map((ch) => RARE_KANJI_MAP[ch] || ch).join('');
          hira = wanakana.toHiragana(mappedChars);
        }
      }
    }

    if (/[\u4e00-\u9faf\u3400-\u4dbf]/.test(hira)) {
      hira = Array.from(hira)
        .map((ch) => {
          if (/[\u4e00-\u9faf\u3400-\u4dbf]/.test(ch)) {
            if (RARE_KANJI_MAP[ch]) return RARE_KANJI_MAP[ch];
            const charFallback = offlineTranslateWord(ch, false);
            if (charFallback.furigana && !/[\u4e00-\u9faf\u3400-\u4dbf]/.test(charFallback.furigana)) {
              return charFallback.furigana;
            }
          }
          return ch;
        })
        .join('');
    }

    if (surf === '降り' && rawTokens[idx + 1]?.surface_form?.startsWith('止')) {
      hira = 'ふり';
    }
    if (tk.pos === '助詞') {
      if (surf === 'は') hira = 'わ';
      else if (surf === 'へ') hira = 'え';
      else if (surf === 'を') hira = 'を';
    }

    const prev = morphs[morphs.length - 1];
    // Keep only combining small kana/sokuon/prolonged mark fused; keep grammatical auxiliaries separate for 1:1 Romaji DP alignment
    if (prev && !prev.isAscii && (/^[っゃゅょぁぃぅぇぉー]$/.test(hira) || prev.hira.endsWith('っ'))) {
      prev.surface += surf;
      prev.hira += hira;
    } else {
      morphs.push({ surface: pendingLeadPunct + surf, hira, isAscii: false });
      pendingLeadPunct = '';
    }
  }

  if (pendingLeadPunct && morphs.length > 0) {
    morphs[morphs.length - 1].surface += pendingLeadPunct;
  }

  return morphs.map((m) => {
    const hasKanji = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(m.surface);
    const rom = m.isAscii
      ? m.surface
      : m.hira === 'を'
        ? 'wo'
        : wanakana.toRomaji(m.hira).replace(/[\u3040-\u30ff\u4e00-\u9faf\u3400-\u4dbf]/g, '').trim() || m.surface;
    return {
      surface: m.surface,
      hira: m.hira,
      rom,
      isAscii: m.isAscii,
      hasKanji,
    };
  });
}

function normalizeRomForAlign(s: string): string {
  return (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function toPhoneticSkeleton(romLower: string): string {
  return romLower
    .replace(/shi/g, 'si')
    .replace(/chi/g, 'ti')
    .replace(/tsu/g, 'tu')
    .replace(/fu/g, 'hu')
    .replace(/ji/g, 'zi')
    .replace(/j([auo])/g, 'zy$1')
    .replace(/sh([auo])/g, 'sy$1')
    .replace(/ch([auo])/g, 'ty$1')
    .replace(/ou|oo|oh/g, 'o')
    .replace(/uu/g, 'u')
    .replace(/ei|ee/g, 'e')
    .replace(/wo/g, 'o')
    .replace(/nn|mm/g, 'n');
}

function bigramDiceSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const mapA = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    mapA.set(bg, (mapA.get(bg) || 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const cnt = mapA.get(bg) || 0;
    if (cnt > 0) {
      hits++;
      mapA.set(bg, cnt - 1);
    }
  }
  return (2 * hits) / ((a.length - 1) + (b.length - 1));
}

function alignRomajiTokensToJapaneseWithKuromoji(
  tokenizer: kuromoji.Tokenizer<kuromoji.IpadicFeatures> | null,
  romTokens: string[],
  jpText: string,
  romIsEnFlags?: boolean[],
  fallbackWords?: Array<{ text: string; romanization: string; japaneseText: string; furigana: string }>
): Array<{ japaneseText: string; furigana: string; hint: string }> {
  const enFlags = romIsEnFlags || classifyLineTokensEnglishVsRomaji(romTokens, jpText);
  const morphs = extractKuromojiAtomicMorphemes(tokenizer, jpText, fallbackWords);

  const makeFallback = (rTok: string, isEn: boolean) => {
    const tr = offlineTranslateWord(rTok, !isEn, isEn);
    const jpOut = tr.japaneseText || rTok;
    const furiOut = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(jpOut) ? (tr.furigana || '') : '';
    return {
      japaneseText: jpOut,
      furigana: furiOut,
      hint: furiOut || tr.romanization || rTok,
    };
  };

  if (romTokens.length === 0 || morphs.length === 0) {
    return romTokens.map((tok, i) => makeFallback(tok, Boolean(enFlags[i])));
  }

  const M = romTokens.length;
  const N = morphs.length;

  const scoreSlice = (rStart: number, rLen: number, kStart: number, kLen: number): number => {
    const rSlice = romTokens.slice(rStart, rStart + rLen);
    const kSlice = morphs.slice(kStart, kStart + kLen);
    const anyEn = rSlice.some((_, idx) => Boolean(enFlags[rStart + idx]));

    if (anyEn) {
      if (rLen === 1 && kLen === 1 && kSlice[0].isAscii) {
        const rn = normalizeRomForAlign(rSlice[0]);
        const kn = normalizeRomForAlign(kSlice[0].surface);
        if (rn && rn === kn) return 1020;
      }
      return -999;
    }

    const rNorm = rSlice.map(normalizeRomForAlign).join('');
    const kNorm = kSlice.map((m) => normalizeRomForAlign(m.rom)).join('');
    if (!rNorm || !kNorm) return -999;

    if (rNorm === kNorm) {
      if (rLen === 1 && kLen === 1) return 1020;
      if (rLen === 1) return 1000;
      return 860;
    }

    if (rLen === 1 && kLen === 1) {
      if (kSlice[0].surface === 'は' && rNorm === 'ha') return 960;
      if (kSlice[0].surface === 'へ' && rNorm === 'he') return 960;
    }

    const rHira = wanakana.toHiragana(rSlice.join('').toLowerCase().replace(/[^a-z0-9']/g, ''), {
      customKanaMapping: { "n'": 'ん' },
    });
    const kHira = kSlice.map((m) => m.hira).join('');
    if (rHira && kHira && rHira === kHira) {
      return rLen === 1 ? 980 : 840;
    }

    const rSkel = toPhoneticSkeleton(rNorm);
    const kSkel = toPhoneticSkeleton(kNorm);
    if (rSkel && rSkel === kSkel) {
      return rLen === 1 ? 920 : 800;
    }

    if (rLen === 1) {
      const sim = bigramDiceSimilarity(rSkel, kSkel);
      if (sim >= 0.72) {
        return Math.round(620 * sim);
      }
      // 1-to-1 gikun/pun Kanji song reading fallback (e.g. Utakata <-> 泡沫, Sora <-> 宇宙)
      if (kLen === 1 && kSlice[0].hasKanji && rNorm.length >= 2) {
        return 140;
      }
    }

    return -999;
  };

  type StepChoice = {
    prevI: number;
    prevJ: number;
    rLen: number;
    kLen: number;
    stepScore: number;
  };

  const NEG_INF = -1e9;
  const dp: number[][] = Array.from({ length: M + 1 }, () => new Array(N + 1).fill(NEG_INF));
  const back: Array<Array<StepChoice | null>> = Array.from({ length: M + 1 }, () => new Array(N + 1).fill(null));
  dp[0][0] = 0;

  for (let i = 0; i <= M; i++) {
    for (let j = 0; j <= N; j++) {
      const cur = dp[i][j];
      if (cur <= NEG_INF / 2) continue;

      // Skip 1 Romaji token (English loanword / inserted vocal / unmatched word)
      if (i < M) {
        const nextScore = cur - 10;
        if (nextScore > dp[i + 1][j]) {
          dp[i + 1][j] = nextScore;
          back[i + 1][j] = { prevI: i, prevJ: j, rLen: 1, kLen: 0, stepScore: -10 };
        }
      }

      // Skip 1 Japanese morpheme
      if (j < N) {
        const nextScore = cur - 15;
        if (nextScore > dp[i][j + 1]) {
          dp[i][j + 1] = nextScore;
          back[i][j + 1] = { prevI: i, prevJ: j, rLen: 0, kLen: 1, stepScore: -15 };
        }
      }

      // 1 Romaji token -> 1..5 consecutive Japanese morphemes (e.g. aishiaou -> 愛し合お+う, janai -> じゃ+ない)
      if (i < M && j < N) {
        const maxK = Math.min(5, N - j);
        for (let kLen = 1; kLen <= maxK; kLen++) {
          const s = scoreSlice(i, 1, j, kLen);
          if (s > 0) {
            const nextScore = cur + s;
            if (nextScore > dp[i + 1][j + kLen]) {
              dp[i + 1][j + kLen] = nextScore;
              back[i + 1][j + kLen] = { prevI: i, prevJ: j, rLen: 1, kLen, stepScore: s };
            }
          }
        }
      }

      // 2..3 consecutive Romaji tokens -> 1 morpheme (ONLY when their combined Romaji matches, cleanly slicing surface without duplicating)
      if (i + 1 < M && j < N) {
        const maxR = Math.min(3, M - i);
        for (let rLen = 2; rLen <= maxR; rLen++) {
          const s = scoreSlice(i, rLen, j, 1);
          if (s > 0) {
            const nextScore = cur + s;
            if (nextScore > dp[i + rLen][j + 1]) {
              dp[i + rLen][j + 1] = nextScore;
              back[i + rLen][j + 1] = { prevI: i, prevJ: j, rLen, kLen: 1, stepScore: s };
            }
          }
        }
      }
    }
  }

  const results: Array<{ japaneseText: string; furigana: string; hint: string }> = new Array(M);
  let ci = M;
  let cj = N;
  while (ci > 0 || cj > 0) {
    const ch = back[ci][cj];
    if (!ch) break;
    if (ch.rLen === 1 && ch.kLen >= 1) {
      const rTok = romTokens[ch.prevI];
      const isEn = Boolean(enFlags[ch.prevI]);
      const kSlice = morphs.slice(ch.prevJ, ch.prevJ + ch.kLen);
      if (isEn) {
        results[ch.prevI] = { japaneseText: rTok, furigana: '', hint: rTok };
      } else {
        const jpSurface = kSlice.map((m) => m.surface).join('');
        const hasKanji = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(jpSurface);
        let furi = '';
        if (hasKanji) {
          if (ch.stepScore >= 500) {
            furi = kSlice.map((m) => m.hira).join('');
          } else {
            const sungHira = wanakana.toHiragana(rTok.toLowerCase().replace(/[^a-z0-9']/g, ''), {
              customKanaMapping: { "n'": 'ん' },
            });
            furi = sungHira && !/[a-z0-9]/i.test(sungHira) ? sungHira : kSlice.map((m) => m.hira).join('');
          }
        }
        const hintStr = furi || kSlice.map((m) => m.hira).join('') || rTok;
        results[ch.prevI] = {
          japaneseText: jpSurface,
          furigana: furi,
          hint: hintStr,
        };
      }
    } else if (ch.rLen > 1 && ch.kLen === 1) {
      // Disjointly slice single compound morpheme across split Romaji tokens (never duplicate whole surface or cut small kana)
      const m = morphs[ch.prevJ];
      const surfChars = Array.from(m.surface);
      const hiraChars = Array.from(m.hira);
      const subRomLens = romTokens.slice(ch.prevI, ch.prevI + ch.rLen).map((rt) => Math.max(1, normalizeRomForAlign(rt).length));
      const totalRomLen = Math.max(1, subRomLens.reduce((a, b) => a + b, 0));
      let sCursor = 0;
      let hCursor = 0;
      let accR = 0;
      for (let off = 0; off < ch.rLen; off++) {
        const absI = ch.prevI + off;
        const rTok = romTokens[absI];
        accR += subRomLens[off];
        const remSlots = ch.rLen - 1 - off;

        let nextH: number;
        if (off === ch.rLen - 1) {
          nextH = hiraChars.length;
        } else {
          // Prefer exact Hiragana prefix match when Romaji sub-token converts cleanly
          const subHiraGuess = Array.from(
            wanakana.toHiragana(rTok.toLowerCase().replace(/[^a-z0-9']/g, ''), { customKanaMapping: { "n'": 'ん' } })
          );
          const remainingHiraStr = hiraChars.slice(hCursor).join('');
          const guessStr = subHiraGuess.join('');
          if (
            subHiraGuess.length > 0 &&
            !/[a-z0-9]/i.test(guessStr) &&
            remainingHiraStr.startsWith(guessStr) &&
            hCursor + subHiraGuess.length <= hiraChars.length - remSlots
          ) {
            nextH = hCursor + subHiraGuess.length;
          } else {
            nextH = Math.min(
              hiraChars.length - remSlots,
              Math.max(hCursor + (hiraChars.length >= ch.rLen ? 1 : 0), Math.round((accR / totalRomLen) * hiraChars.length))
            );
            // Snap boundary off small combining kana / sokuon / prolonged vowel mark
            while (nextH < hiraChars.length - remSlots && /^[ゃゅょぁぃぅぇぉっー]$/.test(hiraChars[nextH] || '')) {
              nextH++;
            }
          }
        }

        const nextS =
          off === ch.rLen - 1
            ? surfChars.length
            : Math.min(surfChars.length - remSlots, Math.max(sCursor + (surfChars.length >= ch.rLen ? 1 : 0), Math.round((accR / totalRomLen) * surfChars.length)));
        const subSurf = surfChars.slice(sCursor, Math.max(sCursor, nextS)).join('');
        const subHira = hiraChars.slice(hCursor, Math.max(hCursor, nextH)).join('');
        sCursor = Math.max(sCursor, nextS);
        hCursor = Math.max(hCursor, nextH);
        if (subSurf) {
          const hasK = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(subSurf);
          results[absI] = {
            japaneseText: subSurf,
            furigana: hasK && !/[\u4e00-\u9faf\u3400-\u4dbf]/.test(subHira) ? subHira : '',
            hint: subHira || rTok,
          };
        } else {
          results[absI] = makeFallback(rTok, Boolean(enFlags[absI]));
        }
      }
    } else if (ch.rLen === 1 && ch.kLen === 0) {
      results[ch.prevI] = makeFallback(romTokens[ch.prevI], Boolean(enFlags[ch.prevI]));
    }
    ci = ch.prevI;
    cj = ch.prevJ;
  }

  for (let i = 0; i < M; i++) {
    if (!results[i]) {
      results[i] = makeFallback(romTokens[i], Boolean(enFlags[i]));
    }
  }
  return results;
}

async function translateLinesToJapaneseNoAi(
  uniqueTexts: string[],
  sourceLang: string = 'en'
): Promise<Map<string, string>> {
  const translatedMap = new Map<string, string>();
  if (uniqueTexts.length === 0) return translatedMap;

  const cleanSourceLang = (sourceLang || 'en').split('-')[0].toLowerCase().replace(/[^a-z]/g, '') || 'en';
  const langPair = `${cleanSourceLang === 'ja' ? 'en' : cleanSourceLang}|ja`;

  const batches: string[][] = [];
  let curBatch: string[] = [];
  let curLen = 0;

  for (const raw of uniqueTexts) {
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean) continue;
    if (curBatch.length > 0 && curLen + clean.length + 1 > 380) {
      batches.push(curBatch);
      curBatch = [];
      curLen = 0;
    }
    curBatch.push(clean);
    curLen += clean.length + 1;
  }
  if (curBatch.length > 0) batches.push(curBatch);

  const translateSingle = async (txt: string): Promise<string | null> => {
    try {
      const r = await fetch(
        `https://api.mymemory.translated.net/get?q=${encodeURIComponent(txt)}&langpair=${encodeURIComponent(langPair)}&de=cokyday@app.local`,
        { signal: AbortSignal.timeout(4500) }
      );
      if (!r.ok) return null;
      const j = await r.json().catch(() => null);
      const out = decodeHtmlEntities(String(j?.responseData?.translatedText || '').trim());
      return out && out.length > 0 ? out : null;
    } catch {
      return null;
    }
  };

  await Promise.all(
    batches.map(async (batch) => {
      try {
        const joined = batch.join('\n');
        const r = await fetch(
          `https://api.mymemory.translated.net/get?q=${encodeURIComponent(joined)}&langpair=${encodeURIComponent(langPair)}&de=cokyday@app.local`,
          { signal: AbortSignal.timeout(5500) }
        );
        if (r.ok) {
          const j = await r.json().catch(() => null);
          const rawOut = String(j?.responseData?.translatedText || '');
          const parts = rawOut.split('\n').map((s) => decodeHtmlEntities(s.trim()));
          if (parts.length === batch.length && parts.every((p) => p.length > 0)) {
            batch.forEach((src, i) => translatedMap.set(src, parts[i]));
            return;
          }
        }
      } catch {
        // fallback to single-line lookup below
      }

      await Promise.all(
        batch.map(async (src) => {
          const single = await translateSingle(src);
          if (single) translatedMap.set(src, single);
        })
      );
    })
  );

  return translatedMap;
}

const YOUTUBE_NOISE_TAG_RE =
  /(?:official\s*(?:music\s*)?video|official\s*(?:lyric\s*)?video|official\s*audio|official\s*visualizer|music\s*(?:video|clip)|lyric\s*video|lyrics?|promotion\s*edit|promo(?:tional)?\s*(?:edit|ver\.?)|special\s*(?:edit|ver\.?(?:sion)?)|close[- ]?up(?:\s*(?:edit|ver\.?))?|limited\s*edit(?:ion)?|director'?s\s*cut|dance\s*(?:shot|practice|ver\.?)(?:\s*ver\.?)?|solo\s*(?:angle\s*)?ver\.?|another\s*ver\.?|lip\s*ver\.?|new\s*vocal\s*ver\.?|vocal\s*ver\.?|album\s*ver\.?|single\s*ver\.?|original\s*ver\.?|full\s*ver\.?(?:sion)?|short\s*ver\.?(?:sion)?|1\s*chorus(?:\s*ver\.?)?|tv\s*size(?:\s*ver\.?)?|movie\s*edit|stage\s*mix|4k(?:\s*ai)?\s*upscale|live\s*(?:at|ver\.?)|concert(?:\s+\d{4})?|\bm\/?v\b|\bopv\b|\bpv\b|off\s*vocal|instrumental|ショート\s*ver\.?|プロモーション|スペシャル|ミュージック\s*ビデオ|歌詞(?:付き)?|歌割り|パート(?:分け|・歌詞)?|現メンバー中心|リップ)/i;

function cleanYouTubeNoise(str: string): string {
  let out = (str || '')
    .replace(/【[^】]*】/g, ' ')
    .replace(/［[^］]*］/g, ' ');

  for (let pass = 0; pass < 4; pass++) {
    const prev = out;
    out = out
      .replace(/[（(]([^()（）]*)[)）]/g, (full, inner) => {
        const t = String(inner || '').trim();
        if (!t) return ' ';
        if (YOUTUBE_NOISE_TAG_RE.test(t) && t.length <= 120) return ' ';
        if (/\[[^\]]+\]/.test(t) && /『[^』]+』|「[^」]+」/.test(out)) return ' ';
        return full;
      })
      .replace(/\[([^\[\]]*)\]/g, (full, inner) => {
        const t = String(inner || '').trim();
        if (!t) return ' ';
        if (YOUTUBE_NOISE_TAG_RE.test(t) && t.length <= 100) return ' ';
        return full;
      });
    if (out === prev) break;
  }

  return out
    .replace(/(?:^|[\s\-–—\/|~〜]+)(?:official\s*(?:music\s*)?video|music\s*(?:clip|video)|lyric\s*video|promotion\s*edit|promo\s*edit|special\s*edit|close[- ]?up(?:\s*(?:edit|ver\.?))?|dance\s*(?:shot|practice)(?:\s*ver\.?)?|1\s*chorus|short\s*ver\.?|full\s*ver\.?|\bm\/?v\b|\bopv\b|\bpv\b)(?=$|[\s\-–—\/|~〜(（\[])/gi, ' ')
    .replace(/[\s\-–—\/|]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitTitleAndArtist(rawTitle: string, authorName: string): { title: string; artist: string } {
  const raw = (rawTitle || '').trim();
  const cleanAuthor = (authorName || '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/\s*(?:Official\s*(?:YouTube\s*)?Channel|VEVO)$/i, '')
    .trim();

  // Check 『...』 BEFORE 「...」 so titles containing inner 「...」 (e.g. 『「ひとりで生きられそう」...』) stay intact!
  const jpQuoteMatch = raw.match(/^(.*?)『([^』]+)』/) || raw.match(/^(.*?)「([^」]+)」/);
  if (jpQuoteMatch) {
    const preArtist = cleanYouTubeNoise(jpQuoteMatch[1]).replace(/[-\/\s]+$/, '').trim();
    const quotedTitle = cleanYouTubeNoise(jpQuoteMatch[2]).trim() || jpQuoteMatch[2].trim();
    const postRaw = raw.slice(jpQuoteMatch[0].length);
    const postArtistMatch = !preArtist ? postRaw.match(/[\/｜|]\s*([^()（）\[\]]{2,50})\s*$/) : null;
    const resolvedArtist =
      preArtist ||
      (postArtistMatch?.[1] ? cleanYouTubeNoise(postArtistMatch[1]) : '') ||
      cleanAuthor ||
      'YouTube Artist';
    if (quotedTitle) {
      return {
        artist: resolvedArtist,
        title: quotedTitle,
      };
    }
  }

  const cleaned = cleanYouTubeNoise(raw);
  const dashParts = cleaned
    .split(/\s+[-\u2013\u2014\/]\s+|(?<=[^\s])\s*\/\s*(?=[^\s])/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !YOUTUBE_NOISE_TAG_RE.test(p));
  if (dashParts.length >= 2) {
    const left = dashParts[0];
    const right = dashParts.slice(1).join(' - ').trim();
    const looksLikeKnownGroup = (s: string) =>
      /モーニング娘|morning\s*musume|アンジュルム|angerme|juice\s*[=＝]\s*juice|つばき|tsubaki|beyooooonds|ocha\s*norma|c-ute|℃-ute|berryz|こぶし|buono|カントリー|ロージークロニクル/i.test(
        s
      ) ||
      (cleanAuthor.length >= 2 && s.toLowerCase().replace(/\s+/g, '') === cleanAuthor.toLowerCase().replace(/\s+/g, ''));

    // Handle "Title / Artist" or "Title - Artist" uploads where right side is clearly the artist
    if (dashParts.length === 2 && looksLikeKnownGroup(right) && !looksLikeKnownGroup(left)) {
      return {
        artist: right,
        title: left || cleaned,
      };
    }
    return {
      artist: left || cleanAuthor || 'YouTube Artist',
      title: right || cleaned,
    };
  }
  return {
    title: cleaned || raw || 'YouTube Song',
    artist: cleanAuthor || 'YouTube Artist',
  };
}

function buildYouTubeSearchQueries(rawTitle: string, metaTitle: string, metaArtist: string): string[] {
  const candidates: string[] = [];
  const pushUnique = (q: string) => {
    const clean = q.replace(/\s+/g, ' ').trim();
    if (clean.length >= 2 && !candidates.includes(clean)) {
      candidates.push(clean);
    }
  };

  const stripParens = (s: string) =>
    (s || '')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/\b(?:feat\.?|ft\.?|featuring)\s+[^-/]+/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const cleanMetaTitle = stripParens(metaTitle);

  if (metaArtist && metaTitle) {
    pushUnique(`${metaArtist} ${metaTitle}`);
    if (cleanMetaTitle && cleanMetaTitle !== metaTitle) {
      pushUnique(`${metaArtist} ${cleanMetaTitle}`);
    }
    // Handle dual-language & comma-joined multi-artists like "月刊偶像, 島倉りか (BEYOOOOONDS)" or "米津玄師  Kenshi Yonezu"
    const artistTokens = metaArtist
      .split(/\s*,\s*|\s+&\s+|\s{2,}|\s+\/\s+|、/)
      .map((t) => t.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim())
      .filter((t) => t.length >= 2);
    for (const a of artistTokens) {
      pushUnique(`${a} ${cleanMetaTitle || metaTitle}`);
      if (cleanMetaTitle && cleanMetaTitle !== metaTitle) {
        pushUnique(`${a} ${metaTitle}`);
      }
    }
  }
  if (cleanMetaTitle) pushUnique(cleanMetaTitle);
  if (metaTitle) pushUnique(metaTitle);
  const cleanedRaw = stripParens(cleanYouTubeNoise(rawTitle).replace(/[「」『』]/g, ' '));
  if (cleanedRaw) pushUnique(cleanedRaw);
  return candidates;
}

function distributePlainLyricsTimings(
  plainLyrics: string,
  totalDuration?: number,
  options?: {
    readingHints?: Array<string | undefined>;
    stanzaBreaks?: boolean[];
  }
): Array<{ text: string; startTime: number; endTime: number }> {
  const rawSplit = (plainLyrics || '').replace(/\r\n/g, '\n').split('\n');
  const lines: string[] = [];
  const derivedStanzaBreaks: boolean[] = [];
  let sawBlank = false;
  for (const raw of rawSplit) {
    const trimmed = raw.trim();
    if (!trimmed || /^[♪♫\-\s]+$/.test(trimmed)) {
      if (lines.length > 0) sawBlank = true;
      continue;
    }
    lines.push(trimmed);
    derivedStanzaBreaks.push(lines.length > 1 ? sawBlank : false);
    sawBlank = false;
  }
  if (lines.length === 0) return [];

  const stanzaBreaks =
    Array.isArray(options?.stanzaBreaks) && options!.stanzaBreaks.length === lines.length
      ? [...options!.stanzaBreaks]
      : [...derivedStanzaBreaks];

  // Detect repeated chorus/hook lines so refrains get musical drive and stanza transitions get authentic pauses
  const normCounts = new Map<string, number>();
  const lineNorms = lines.map((l) =>
    l
      .toLowerCase()
      .replace(/[\s()\[\]{}<>「」『』.,!?'"`~～ー♪♫★☆、。]+/g, '')
  );
  for (const nk of lineNorms) {
    if (nk.length >= 4) normCounts.set(nk, (normCounts.get(nk) || 0) + 1);
  }

  // If caller provided zero explicit blank-line stanza breaks, infer musical section transitions (e.g. Verse -> Chorus)
  if (!stanzaBreaks.some(Boolean) && lines.length >= 10) {
    for (let i = 3; i < lines.length; i++) {
      const curHook = (normCounts.get(lineNorms[i]) || 0) >= 2 && lineNorms[i].length >= 6;
      const prevHook = (normCounts.get(lineNorms[i - 1]) || 0) >= 2 && lineNorms[i - 1].length >= 6;
      if (curHook !== prevHook && i % 4 >= 2) {
        stanzaBreaks[i] = true;
      }
    }
  }

  const lineMoraWeights = lines.map((line, idx) => {
    const hint = options?.readingHints?.[idx];
    const baseMora = Math.max(1.5, estimateVocalMoraCount(line, hint));
    const isShortCall =
      baseMora <= 4.5 &&
      (/^(?:\(|\[).*(?:\)|\])$/.test(line) || /^(?:wow|yeah|hey|oh|ah|fu+)[!?\s×x0-9~]*$/i.test(line));
    const isRepeatedHook = (normCounts.get(lineNorms[idx]) || 0) >= 2 && baseMora >= 5;
    const isStanzaFinal = idx === lines.length - 1 || Boolean(stanzaBreaks[idx + 1]);
    const hasHoldEnd = /[~～ー…\.]{1,3}\s*$/.test(line);

    let weight = baseMora;
    if (isShortCall) weight *= 0.8;
    else if (isRepeatedHook) weight *= isStanzaFinal ? 1.12 : 0.96;
    if (isStanzaFinal && !isShortCall) weight += 0.7;
    if (hasHoldEnd) weight += 1.05;
    return Math.max(1.2, weight);
  });
  const totalMoraWeight = lineMoraWeights.reduce((a, b) => a + b, 0) || lines.length * 4;

  // Estimate realistic J-Pop vocal duration (~0.242s/mora natural phrasing) vs song length
  const rawVocalIdeal = totalMoraWeight * 0.242;
  const stanzaBreakCount = stanzaBreaks.filter(Boolean).length;
  const estimatedNaturalSpan = rawVocalIdeal + (lines.length - 1) * 0.14 + stanzaBreakCount * 0.9;
  const duration =
    typeof totalDuration === 'number' && totalDuration > 25
      ? totalDuration
      : Math.max(45, Math.round(estimatedNaturalSpan + 18));

  // Allocate realistic Intro + Outro + possible mid-song Instrumental Interlude(s) from spare non-vocal budget
  const minRequiredForVocals = Math.max(lines.length * 0.88, totalMoraWeight * 0.145);
  const rawSpare = Math.max(0, duration - estimatedNaturalSpan);

  let leadIn = Math.min(18, Math.max(2.0, duration * 0.048));
  let outroTail = Math.min(16, Math.max(2.5, duration * 0.042));
  let interludeIdx = -1;
  let interludeDuration = 0;
  let secondaryBreakIdx = -1;
  let secondaryBreakDuration = 0;

  if (rawSpare >= 14) {
    leadIn = Math.min(22, Math.max(4.5, 4.5 + rawSpare * 0.25));
    outroTail = Math.min(20, Math.max(4.0, 4.0 + rawSpare * 0.23));
    const afterEndsSpare = Math.max(0, rawSpare - (leadIn - 3) - (outroTail - 3));
    if (afterEndsSpare >= 8 && lines.length >= 12) {
      // Place main solo/interlude at a stanza break nearest 58% into the song (between Chorus 1 and Verse 2/Bridge)
      let bestDist = 999;
      for (let i = Math.floor(lines.length * 0.4); i <= Math.floor(lines.length * 0.76); i++) {
        if (stanzaBreaks[i]) {
          const d = Math.abs(i / lines.length - 0.58);
          if (d < bestDist) {
            bestDist = d;
            interludeIdx = i;
          }
        }
      }
      if (interludeIdx === -1) {
        interludeIdx = Math.round(lines.length * 0.58);
      }
      interludeDuration = Math.min(23, Math.max(7.5, afterEndsSpare * 0.54));

      // Distribute an authentic secondary turnaround break if substantial spare instrumentals remain
      if (afterEndsSpare >= 24 && lines.length >= 18) {
        let bestSecDist = 999;
        for (let i = Math.floor(lines.length * 0.22); i <= Math.floor(lines.length * 0.45); i++) {
          if (stanzaBreaks[i] && i !== interludeIdx) {
            const d = Math.abs(i / lines.length - 0.34);
            if (d < bestSecDist) {
              bestSecDist = d;
              secondaryBreakIdx = i;
            }
          }
        }
        if (secondaryBreakIdx !== -1) {
          secondaryBreakDuration = Math.min(7.5, Math.max(2.5, afterEndsSpare * 0.16));
        }
      }
    }
  } else if (duration - minRequiredForVocals < leadIn + outroTail) {
    const safeMargin = Math.max(1.0, (duration - minRequiredForVocals) * 0.45);
    leadIn = Math.min(leadIn, safeMargin);
    outroTail = Math.min(outroTail, safeMargin);
  }

  const usableSpan = Math.max(lines.length * 0.85, duration - leadIn - outroTail);

  // Build inter-line breathing & phrase-shift pauses
  const rawGaps = lines.map((_, i) => {
    if (i === 0) return 0;
    if (i === interludeIdx) return interludeDuration;
    if (i === secondaryBreakIdx) return secondaryBreakDuration;
    if (stanzaBreaks[i]) return rawSpare >= 8 ? 1.2 : 0.78;
    const prevHook = (normCounts.get(lineNorms[i - 1]) || 0) >= 2;
    if (/[!?…\.]{1,3}\s*$/.test(lines[i - 1])) return 0.22;
    if (prevHook) return 0.1;
    return 0.15;
  });
  const totalRawGap = rawGaps.reduce((a, b) => a + b, 0);
  const maxGapBudget = Math.max(0, usableSpan - minRequiredForVocals);
  const gapScale = totalRawGap > maxGapBudget && totalRawGap > 0 ? maxGapBudget / totalRawGap : 1;
  const scaledGaps = rawGaps.map((g) => g * gapScale);
  const totalGapSum = scaledGaps.reduce((a, b) => a + b, 0);

  // Calibrate sung vocal span (avoid sluggish 7s single lines if spare budget remains; absorb cleanly into outro)
  const remainingForVocals = Math.max(lines.length * 0.7, usableSpan - totalGapSum);
  const maxNaturalVocal = totalMoraWeight * 0.33;
  const sungBudget = Math.min(remainingForVocals, maxNaturalVocal);

  let cursor = leadIn;
  return lines.map((text, idx) => {
    if (idx > 0) {
      cursor += scaledGaps[idx];
    }
    const w = lineMoraWeights[idx];
    const lineDur = Math.max(0.55, (w / totalMoraWeight) * sungBudget);
    const startTime = Number(cursor.toFixed(3));
    const maxEnd = idx === lines.length - 1 ? Math.max(startTime + 0.4, duration - 0.2) : duration - 0.3;
    const endTime = Number(Math.min(maxEnd, startTime + lineDur).toFixed(3));
    cursor = endTime;
    return {
      text,
      startTime,
      endTime: Math.max(Number((startTime + 0.45).toFixed(3)), endTime),
    };
  });
}

function parseLrcSyncedLines(
  syncedLyrics: string,
  totalDuration?: number
): Array<{
  text: string;
  startTime: number;
  endTime: number;
  words?: Array<{ text: string; startTime: number; endTime: number; romanization?: string; japaneseText?: string; furigana?: string }>;
}> {
  const rawLines = (syncedLyrics || '').replace(/\r\n/g, '\n').split('\n');
  const parsed: Array<{
    text: string;
    startTime: number;
    isEndMarker?: boolean;
    words?: Array<{ text: string; startTime: number; endTime: number }>;
  }> = [];

  const parseTagSeconds = (minsStr: string, secsStr: string, fracRaw: string = '0') => {
    const mins = Number(minsStr);
    const secs = Number(secsStr);
    const frac = Number(fracRaw) / Math.pow(10, fracRaw.length);
    return Number((mins * 60 + secs + frac).toFixed(3));
  };

  let metaTitle = '';
  let offsetSec = 0;
  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const metaM = trimmed.match(/^\[(ti|ar|al|au|by|length|offset|re|ve):([^\]]*)\]/i);
    if (metaM) {
      const mKey = metaM[1].toLowerCase();
      if (mKey === 'ti') metaTitle = metaM[2].trim();
      else if (mKey === 'offset') {
        const offsetMs = parseInt(metaM[2].trim(), 10);
        if (!isNaN(offsetMs)) offsetSec = offsetMs / 1000;
      }
      continue;
    }

    const tagMatches = [...trimmed.matchAll(/\[(\d{1,3}):(\d{2})(?:[.,:](\d{1,3}))?\]/g)];
    if (tagMatches.length === 0) continue;
    let text = trimmed.replace(/\[(\d{1,3}):(\d{2})(?:[.,:](\d{1,3}))?\]/g, '').trim();

    // Parse Enhanced LRC inline word timestamps <mm:ss.xx> if present
    let enhancedWords: Array<{ text: string; startTime: number; endTime: number }> | undefined;
    if (/<\d{1,3}:\d{2}(?:[.,:]\d{1,3})?>/.test(text)) {
      const wMatches = [...text.matchAll(/<(\d{1,3}):(\d{2})(?:[.,:](\d{1,3}))?>\s*([^<]*)/g)];
      const rawWords: Array<{ time: number; text: string }> = [];
      for (const wm of wMatches) {
        const t = Math.max(0, Number((parseTagSeconds(wm[1], wm[2], wm[3] || '0') + offsetSec).toFixed(3)));
        const wTxt = (wm[4] || '').trim();
        if (!isNaN(t) && wTxt) {
          rawWords.push({ time: t, text: wTxt });
        }
      }
      if (rawWords.length > 0) {
        enhancedWords = rawWords.map((rw, idx) => {
          const nextTime = idx < rawWords.length - 1 ? rawWords[idx + 1].time : rw.time + 0.6;
          return {
            text: rw.text,
            startTime: rw.time,
            endTime: Number(Math.max(rw.time + 0.05, nextTime).toFixed(3)),
          };
        });
      }
      text = text.replace(/<\d{1,3}:\d{2}(?:[.,:]\d{1,3})?>/g, ' ').replace(/\s+/g, ' ').trim();
    }

    const isEndMarker = !text || /^[♪♫\-\s]+$/.test(text);

    for (const m of tagMatches) {
      const rawT = parseTagSeconds(m[1], m[2], m[3] || '0');
      if (!isNaN(rawT)) {
        const adjustedT = Math.max(0, Number((rawT + offsetSec).toFixed(3)));
        parsed.push({
          text: isEndMarker ? '' : text,
          startTime: adjustedT,
          isEndMarker,
          words: enhancedWords,
        });
      }
    }
  }

  parsed.sort((a, b) => a.startTime - b.startTime);

  // Skip leading metadata credit lines at [00:00.00] e.g. "[00:00.00] Artist - Title"
  if (parsed.length > 3 && !parsed[0].isEndMarker && parsed[0].startTime <= 2.5) {
    const firstTxt = parsed[0].text;
    const isMetaHeader =
      /(?:作詞|作曲|編曲|歌[：:]|lyric|composed|arranged|lrc\s*by)/i.test(firstTxt) ||
      (metaTitle && firstTxt.toLowerCase().includes(metaTitle.toLowerCase()) && /[-–—\/]/.test(firstTxt));
    if (isMetaHeader) {
      parsed.shift();
    }
  }

  const results: Array<{
    text: string;
    startTime: number;
    endTime: number;
    words?: Array<{ text: string; startTime: number; endTime: number }>;
  }> = [];
  for (let idx = 0; idx < parsed.length; idx++) {
    const item = parsed[idx];
    if (item.isEndMarker || !item.text) continue;

    const next = parsed[idx + 1];
    const moraCount = estimateVocalMoraCount(item.text);
    const naturalMaxDur = Math.max(2.0, Math.min(8.0, moraCount * 0.3 + 1.0));

    let endTime: number;
    if (item.words && item.words.length > 0) {
      const lastWordEnd = item.words[item.words.length - 1].endTime;
      const gapCeiling = next && next.startTime > item.startTime ? next.startTime - 0.04 : lastWordEnd + 0.4;
      endTime = Number(Math.max(item.startTime + 0.4, Math.min(gapCeiling, Math.max(lastWordEnd, item.startTime + 0.5))).toFixed(3));
    } else if (next && next.startTime > item.startTime) {
      // Stop cleanly before long instrumental interludes/guitar solos instead of stretching a 4s line across 20s
      endTime = Number(Math.max(item.startTime + 0.4, Math.min(next.startTime - 0.04, item.startTime + naturalMaxDur)).toFixed(3));
    } else if (typeof totalDuration === 'number' && totalDuration > item.startTime + 0.5) {
      endTime = Number(Math.min(item.startTime + naturalMaxDur, totalDuration - 0.2).toFixed(3));
    } else {
      endTime = Number((item.startTime + Math.min(5.0, naturalMaxDur)).toFixed(3));
    }

    const clampedWords = item.words?.map((w, wIdx) => ({
      ...w,
      startTime: Number(Math.max(item.startTime, Math.min(w.startTime, endTime - 0.05)).toFixed(3)),
      endTime:
        wIdx === item.words!.length - 1
          ? Number(Math.max(w.startTime + 0.05, Math.min(w.endTime, endTime)).toFixed(3))
          : Number(Math.max(w.startTime + 0.04, Math.min(w.endTime, endTime - 0.02)).toFixed(3)),
    }));
    results.push({
      text: item.text,
      startTime: item.startTime,
      endTime,
      ...(clampedWords && clampedWords.length > 0
        ? { words: clampedWords, hasAuthenticWordTimings: true }
        : {}),
    });
  }

  return results;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) {
    return promise;
  }
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`));
    }, ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

const ytTranscriptCache = new Map<string, { payload: any; cachedAt: number }>();
const YT_CACHE_TTL_MS = 30 * 60 * 1000;

interface ExtractorCooldownInfo {
  extractor: 'getyoutubetranscript' | 'ytbtranscript';
  label: string;
  reason: string;
  triggeredAt: number;
  cooldownUntil: number;
  freeLimit?: number;
  freeRemaining?: number;
}

const EXTRACTOR_QUOTA_COOLDOWN_MS = 15 * 60 * 1000;
const EXTRACTOR_QUOTA_TTL_MS = 24 * 60 * 60 * 1000;
const EXTRACTOR_STATE_CACHE_FILE = path.join(os.tmpdir(), 'cokesync-extractor-state.json');
const extractorCooldownMap = new Map<'getyoutubetranscript' | 'ytbtranscript', ExtractorCooldownInfo>();
let lastObservedPrimaryQuota: { freeLimit?: number; freeRemaining?: number; updatedAt: number } | null = null;

function saveExtractorStateToDisk(): void {
  try {
    const payload = {
      lastObservedPrimaryQuota,
      cooldowns: Array.from(extractorCooldownMap.entries()),
    };
    fs.writeFileSync(EXTRACTOR_STATE_CACHE_FILE, JSON.stringify(payload), 'utf8');
  } catch {
    // ignore transient disk write errors
  }
}

function loadExtractorStateFromDisk(): void {
  try {
    if (!fs.existsSync(EXTRACTOR_STATE_CACHE_FILE)) return;
    const raw = fs.readFileSync(EXTRACTOR_STATE_CACHE_FILE, 'utf8');
    if (!raw) return;
    const parsed = JSON.parse(raw);
    const now = Date.now();
    if (
      parsed?.lastObservedPrimaryQuota &&
      typeof parsed.lastObservedPrimaryQuota.updatedAt === 'number' &&
      now - parsed.lastObservedPrimaryQuota.updatedAt < EXTRACTOR_QUOTA_TTL_MS
    ) {
      lastObservedPrimaryQuota = parsed.lastObservedPrimaryQuota;
    }
    if (Array.isArray(parsed?.cooldowns)) {
      for (const item of parsed.cooldowns) {
        if (!Array.isArray(item) || item.length !== 2) continue;
        const [key, info] = item;
        if (
          (key === 'getyoutubetranscript' || key === 'ytbtranscript') &&
          info &&
          typeof info.cooldownUntil === 'number' &&
          info.cooldownUntil > now
        ) {
          const cleanLabel =
            key === 'getyoutubetranscript'
              ? 'Primary Caption Extractor'
              : 'Backup Caption Extractor';
          extractorCooldownMap.set(key, {
            ...info,
            label: cleanLabel,
          });
        }
      }
    }
  } catch {
    // ignore corrupt/stale cache file
  }
}

loadExtractorStateFromDisk();

function getActiveExtractorCooldown(
  key: 'getyoutubetranscript' | 'ytbtranscript'
): ExtractorCooldownInfo | null {
  const entry = extractorCooldownMap.get(key);
  if (!entry) return null;
  if (Date.now() >= entry.cooldownUntil) {
    extractorCooldownMap.delete(key);
    saveExtractorStateToDisk();
    return null;
  }
  return entry;
}

function setExtractorCooldown(
  key: 'getyoutubetranscript' | 'ytbtranscript',
  label: string,
  reason: string,
  durationMs = EXTRACTOR_QUOTA_COOLDOWN_MS,
  extra?: { freeLimit?: number; freeRemaining?: number }
): ExtractorCooldownInfo {
  const now = Date.now();
  const safeDurationMs = Math.min(60 * 60 * 1000, Math.max(60 * 1000, durationMs));
  const resolvedLimit =
    extra?.freeLimit !== undefined
      ? extra.freeLimit
      : key === 'getyoutubetranscript'
        ? (lastObservedPrimaryQuota?.freeLimit ?? 7)
        : undefined;
  const resolvedRemaining =
    extra?.freeRemaining !== undefined
      ? extra.freeRemaining
      : key === 'getyoutubetranscript'
        ? 0
        : undefined;
  const entry: ExtractorCooldownInfo = {
    extractor: key,
    label,
    reason,
    triggeredAt: now,
    cooldownUntil: now + safeDurationMs,
    ...(resolvedLimit !== undefined ? { freeLimit: resolvedLimit } : {}),
    ...(resolvedRemaining !== undefined ? { freeRemaining: resolvedRemaining } : {}),
  };
  extractorCooldownMap.set(key, entry);
  saveExtractorStateToDisk();
  return entry;
}

function parseCooldownMsFromResponse(res: Response, fallbackMs = EXTRACTOR_QUOTA_COOLDOWN_MS): number {
  const ra = res.headers.get('retry-after');
  if (!ra) return fallbackMs;
  const numSec = Number(ra);
  if (Number.isFinite(numSec) && numSec > 0) {
    return Math.min(60 * 60 * 1000, Math.max(60 * 1000, numSec * 1000));
  }
  const dt = Date.parse(ra);
  if (Number.isFinite(dt) && dt > Date.now()) {
    return Math.min(60 * 60 * 1000, Math.max(60 * 1000, dt - Date.now()));
  }
  return fallbackMs;
}

function formatCooldownDurationShort(remainingSec: number): string {
  const s = Math.max(1, Math.ceil(remainingSec));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return mins > 0 ? `${mins}m ${secs.toString().padStart(2, '0')}s` : `${secs}s`;
}

function buildExtractorCooldownPayload(opts: {
  primarySkipped?: ExtractorCooldownInfo | null;
  secondarySkipped?: ExtractorCooldownInfo | null;
  primaryTriggered?: ExtractorCooldownInfo | null;
  secondaryTriggered?: ExtractorCooldownInfo | null;
  justExhaustedLastCall?: boolean;
  sourceLabel?: string;
  hasSyncedAnchors?: boolean;
  needsInput?: boolean;
}) {
  const livePrimary = getActiveExtractorCooldown('getyoutubetranscript');
  const liveSecondary = getActiveExtractorCooldown('ytbtranscript');
  const entry =
    opts.primarySkipped ||
    opts.primaryTriggered ||
    opts.secondarySkipped ||
    opts.secondaryTriggered ||
    livePrimary ||
    liveSecondary;
  if (!entry) {
    const quotaFresh =
      lastObservedPrimaryQuota && Date.now() - lastObservedPrimaryQuota.updatedAt < EXTRACTOR_QUOTA_TTL_MS
        ? lastObservedPrimaryQuota
        : null;
    const hasQuotaNums =
      quotaFresh &&
      typeof quotaFresh.freeLimit === 'number' &&
      typeof quotaFresh.freeRemaining === 'number';
    return {
      active: false,
      extractor: 'Primary Caption Extractor',
      skipped: false,
      justExhausted: false,
      cooldownUntil: 0,
      remainingSeconds: 0,
      fallbackTarget: 'none' as const,
      ...(hasQuotaNums
        ? { freeLimit: quotaFresh!.freeLimit, freeRemaining: quotaFresh!.freeRemaining }
        : {}),
      ...(quotaFresh?.updatedAt ? { lastUpdatedAt: quotaFresh.updatedAt } : {}),
      message: hasQuotaNums
        ? `No active cooldown (${quotaFresh!.freeRemaining}/${quotaFresh!.freeLimit} free extractor requests left). Automatically starts a 15m cooldown & switches to LRCLIB if quota runs out.`
        : 'No active cooldown — automatically starts a 15m countdown & switches to LRCLIB if YouTube caption extractor quota runs out.',
    };
  }

  const now = Date.now();
  const remainingSeconds = Math.max(1, Math.ceil((entry.cooldownUntil - now) / 1000));
  const remLabel = formatCooldownDurationShort(remainingSeconds);
  const skipped = Boolean(opts.primarySkipped || opts.secondarySkipped);
  const justExhausted = Boolean(opts.justExhaustedLastCall);
  const lrclibUsed =
    opts.sourceLabel === 'youtube-synced-match' || opts.sourceLabel === 'spotify-synced-match';
  const fallbackTarget: 'lrclib' | 'secondary-extractor' | 'wiki-or-ai' | 'none' = opts.needsInput
    ? 'none'
    : lrclibUsed
      ? 'lrclib'
      : opts.sourceLabel === 'youtube-captions'
        ? 'secondary-extractor'
        : 'wiki-or-ai';

  const cleanExtractorLabel =
    entry.extractor === 'getyoutubetranscript'
      ? 'Primary Caption Extractor'
      : 'Backup Caption Extractor';

  let message = '';
  if (justExhausted) {
    message = `Caption extractor reached its free quota limit (0 remaining). Automatic ${remLabel} cooldown activated for subsequent YouTube links.`;
  } else if (skipped) {
    if (fallbackTarget === 'lrclib') {
      message = `Caption extractor quota is on cooldown (${remLabel} left) — skipped straight to LRCLIB and loaded synced timestamps.`;
    } else if (fallbackTarget === 'secondary-extractor') {
      message = `Primary caption extractor quota is on cooldown (${remLabel} left) — skipped directly to backup YouTube captions.`;
    } else if (fallbackTarget === 'none') {
      message = `Caption extractor quota is on cooldown (${remLabel} left) — skipped extractor and checked LRCLIB, but no synced LRCLIB match was found.`;
    } else {
      message = `Caption extractor quota is on cooldown (${remLabel} left) — skipped straight to LRCLIB (no synced match) and continued to ${opts.hasSyncedAnchors ? 'AI' : 'Wiki/estimated'} fallback.`;
    }
  } else {
    if (fallbackTarget === 'lrclib') {
      message = `Caption extractor quota limit detected — activated ${remLabel} cooldown and fell back directly to LRCLIB synced lyrics.`;
    } else if (fallbackTarget === 'secondary-extractor') {
      message = `Primary caption extractor hit its quota limit — activated ${remLabel} cooldown and loaded backup YouTube captions.`;
    } else if (fallbackTarget === 'none') {
      message = `Caption extractor hit its quota limit — activated ${remLabel} cooldown and checked LRCLIB, but no synced match was found.`;
    } else {
      message = `Caption extractor hit its quota limit — activated ${remLabel} cooldown, checked LRCLIB (no synced match), and continued to ${opts.hasSyncedAnchors ? 'AI' : 'Wiki/estimated'} fallback.`;
    }
  }

  const effectiveLimit =
    entry.freeLimit ?? lastObservedPrimaryQuota?.freeLimit ?? 7;
  const effectiveRemaining =
    entry.freeRemaining ??
    (entry.extractor === 'getyoutubetranscript' ? 0 : lastObservedPrimaryQuota?.freeRemaining);

  return {
    active: true,
    extractor: cleanExtractorLabel,
    skipped,
    justExhausted,
    cooldownUntil: entry.cooldownUntil,
    remainingSeconds,
    reason: entry.reason,
    fallbackTarget,
    lastUpdatedAt: entry.triggeredAt,
    ...(liveSecondary
      ? {
          secondaryCooldown: {
            active: true,
            extractor: 'Backup Caption Extractor',
            cooldownUntil: liveSecondary.cooldownUntil,
            remainingSeconds: Math.max(1, Math.ceil((liveSecondary.cooldownUntil - now) / 1000)),
            reason: liveSecondary.reason,
          },
        }
      : {}),
    ...(effectiveLimit !== undefined ? { freeLimit: effectiveLimit } : {}),
    ...(effectiveRemaining !== undefined ? { freeRemaining: effectiveRemaining } : {}),
    message,
  };
}

app.get('/api/extractor-status', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const activePayload = buildExtractorCooldownPayload({});
  return res.json({
    extractorCooldown: activePayload,
  });
});

async function handleResolveSongLink(rawUrlInput: string) {
  const resolvedInput = await resolveShortSpotifyLinkIfNeeded(rawUrlInput);
  const spotifyTrackId = extractSpotifyTrackId(resolvedInput);
  if (spotifyTrackId) {
    const sp = await resolveSpotifyTrackWithPlayback(spotifyTrackId);
    if (!sp) {
      return { status: 404, body: { error: 'Could not read metadata for this Spotify track link.' } };
    }
    return {
      status: 200,
      body: {
        success: true,
        provider: 'spotify',
        spotifyTrackId: sp.trackId,
        spotifyUrl: sp.spotifyUrl,
        title: sp.title,
        artist: sp.artist,
        duration: sp.durationSec,
        thumbnailUrl: sp.thumbnailUrl,
        audioPreviewUrl: sp.audioPreviewUrl,
        youtubeVideoId: sp.matchedYoutubeVideoId,
        youtubeUrl: sp.matchedYoutubeUrl,
      },
    };
  }

  const ytId = extractYouTubeVideoId(resolvedInput);
  if (ytId) {
    const isYtm = isYouTubeMusicUrl(resolvedInput);
    const canonicalUrl = `https://www.youtube.com/watch?v=${ytId}`;
    let title = '';
    let author = '';
    let duration = 0;
    let thumbnailUrl = `https://i.ytimg.com/vi/${ytId}/mqdefault.jpg`;
    const [oembedRes, ytmMeta] = await Promise.all([
      fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`, {
        signal: AbortSignal.timeout(4500),
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      isYtm ? resolveYouTubeMusicMetadata(ytId).catch(() => null) : Promise.resolve(null),
    ]);
    if (oembedRes) {
      const split = splitTitleAndArtist(String(oembedRes?.title || ''), String(oembedRes?.author_name || ''));
      title = split.title || String(oembedRes?.title || '').trim();
      author = split.artist || String(oembedRes?.author_name || '').trim();
      if (typeof oembedRes?.thumbnail_url === 'string' && oembedRes.thumbnail_url.trim()) {
        thumbnailUrl = oembedRes.thumbnail_url.trim();
      }
    }
    if (ytmMeta) {
      if (ytmMeta.studioTitle) title = ytmMeta.studioTitle;
      else if (ytmMeta.title && (!title || title.startsWith('YouTube'))) {
        title = splitTitleAndArtist(ytmMeta.title, ytmMeta.artist).title || ytmMeta.title;
      }
      if (ytmMeta.studioArtist) author = ytmMeta.studioArtist;
      else if (ytmMeta.artist && (!author || /youtube artist|various artists/i.test(author))) {
        author = ytmMeta.artist;
      }
      if (ytmMeta.durationSec > 0) duration = ytmMeta.durationSec;
      else if (ytmMeta.studioDurationSec && ytmMeta.studioDurationSec > 0) duration = ytmMeta.studioDurationSec;
    }
    if (duration <= 0) {
      try {
        const watchHtml = await fetch(canonicalUrl, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9,ja;q=0.8',
          },
          signal: AbortSignal.timeout(3500),
        }).then((r) => (r.ok ? r.text() : ''));
        const lenMatch = watchHtml.match(/"lengthSeconds":"(\d+)"/);
        if (lenMatch) {
          const parsedDur = Number(lenMatch[1]);
          if (parsedDur > 0) duration = parsedDur;
        }
      } catch {
        // ignore optional duration lookup error
      }
    }
    return {
      status: 200,
      body: {
        success: true,
        provider: 'youtube',
        isYouTubeMusic: isYtm,
        youtubeVideoId: ytId,
        youtubeUrl: isYtm ? `https://music.youtube.com/watch?v=${ytId}` : canonicalUrl,
        title,
        artist: author,
        duration,
        thumbnailUrl,
      },
    };
  }

  return {
    status: 400,
    body: { error: 'Please enter a valid YouTube or Spotify track link.' },
  };
}

app.get('/api/resolve-song-link', async (req, res) => {
  try {
    const rawUrl = String(req.query.url || '').trim();
    const out = await handleResolveSongLink(rawUrl);
    return res.status(out.status).json(out.body);
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to resolve song link.' });
  }
});

app.post('/api/resolve-song-link', async (req, res) => {
  try {
    const rawUrl = String(req.body?.url || '').trim();
    const out = await handleResolveSongLink(rawUrl);
    return res.status(out.status).json(out.body);
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to resolve song link.' });
  }
});

const YT_WAVEFORM_CACHE_TTL_MS = 30 * 60 * 1000;
const ytWaveformCache = new Map<
  string,
  { peaks: number[]; rms: number[]; durationSec: number; buckets: number; cachedAt: number }
>();

app.get('/api/audio-waveform', async (req, res) => {
  const videoId = String(req.query.videoId || '').trim();
  const bucketsRaw = Number(req.query.buckets || 1000);
  const buckets = Math.max(120, Math.min(1600, Number.isFinite(bucketsRaw) ? Math.round(bucketsRaw) : 1000));
  const hintDurationSec = Number(req.query.duration || 0) || 0;

  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return res.status(400).json({ error: 'Invalid YouTube videoId.' });
  }

  const cacheKey = `${videoId}:${buckets}`;
  const cached = ytWaveformCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < YT_WAVEFORM_CACHE_TTL_MS) {
    return res.json({
      peaks: cached.peaks,
      rms: cached.rms,
      durationSec: cached.durationSec,
      source: 'youtube-pcm-cache',
    });
  }

  try {
    const audioData = await extractYouTubeAudioOnly(videoId, hintDurationSec);
    if (!audioData || !audioData.base64) {
      return res.json({
        peaks: null,
        rms: null,
        durationSec: hintDurationSec,
        source: 'unavailable',
      });
    }

    const tmpId = `wf_${videoId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const ext = audioData.mimeType.includes('webm')
      ? 'webm'
      : audioData.mimeType.includes('mp3')
        ? 'mp3'
        : 'm4a';
    const inPath = path.join(os.tmpdir(), `${tmpId}.${ext}`);
    const outPath = path.join(os.tmpdir(), `${tmpId}.f32`);

    try {
      const audioBuf = Buffer.from(audioData.base64, 'base64');
      await fs.promises.writeFile(inPath, audioBuf);
      await execFileAsync(
        getFfmpegBinaryPath(),
        ['-y', '-i', inPath, '-vn', '-ac', '1', '-ar', '8000', '-f', 'f32le', outPath],
        { timeout: 14000 }
      );
      const pcmBuf = await fs.promises.readFile(outPath);
      const totalSamples = Math.floor(pcmBuf.length / 4);
      if (totalSamples < buckets) {
        return res.json({
          peaks: null,
          rms: null,
          durationSec: audioData.durationSec || hintDurationSec,
          source: 'unavailable',
        });
      }

      const samples = new Float32Array(
        pcmBuf.buffer,
        pcmBuf.byteOffset,
        totalSamples
      );
      const rawPeak: number[] = new Array(buckets).fill(0);
      const rawRms: number[] = new Array(buckets).fill(0);
      const step = totalSamples / buckets;

      for (let i = 0; i < buckets; i++) {
        const start = Math.floor(i * step);
        const end = Math.min(totalSamples, Math.floor((i + 1) * step));
        let maxAbs = 0;
        let sumSq = 0;
        let count = 0;
        for (let j = start; j < end; j++) {
          const v = Math.abs(samples[j]);
          if (v > maxAbs) maxAbs = v;
          sumSq += v * v;
          count++;
        }
        rawPeak[i] = maxAbs;
        rawRms[i] = count > 0 ? Math.sqrt(sumSq / count) : 0;
      }

      const sortedPeak = [...rawPeak].sort((a, b) => a - b);
      const peakFloor = sortedPeak[Math.floor(sortedPeak.length * 0.03)] || 0;
      const peakCeil = Math.max(peakFloor + 0.01, sortedPeak[Math.floor(sortedPeak.length * 0.99)] || 0.4);

      const sortedRms = [...rawRms].sort((a, b) => a - b);
      const rmsFloor = sortedRms[Math.floor(sortedRms.length * 0.04)] || 0;
      const rmsCeil = Math.max(rmsFloor + 0.01, sortedRms[Math.floor(sortedRms.length * 0.97)] || 0.25);

      const peaks = rawPeak.map((v) => {
        const norm = Math.max(0, Math.min(1, (v - peakFloor) / (peakCeil - peakFloor)));
        return Number(Math.max(0.03, Math.pow(norm, 1.2)).toFixed(3));
      });
      const rms = rawRms.map((v, idx) => {
        const norm = Math.max(0, Math.min(1, (v - rmsFloor) / (rmsCeil - rmsFloor)));
        const shaped = Math.max(0.02, Math.pow(norm, 1.45));
        return Number(Math.min(peaks[idx], shaped).toFixed(3));
      });

      const resolvedDur =
        audioData.durationSec > 0
          ? audioData.durationSec
          : Number((totalSamples / 8000).toFixed(2)) || hintDurationSec;

      if (ytWaveformCache.size >= 24) {
        const oldest = ytWaveformCache.keys().next().value;
        if (oldest) ytWaveformCache.delete(oldest);
      }
      ytWaveformCache.set(cacheKey, {
        peaks,
        rms,
        durationSec: resolvedDur,
        buckets,
        cachedAt: Date.now(),
      });

      return res.json({
        peaks,
        rms,
        durationSec: resolvedDur,
        source: 'youtube-pcm',
      });
    } finally {
      fs.promises.unlink(inPath).catch(() => {});
      fs.promises.unlink(outPath).catch(() => {});
    }
  } catch (err: any) {
    console.warn(`Waveform extraction failed for ${videoId}:`, err?.message || err);
    return res.json({
      peaks: null,
      rms: null,
      durationSec: hintDurationSec,
      source: 'unavailable',
    });
  }
});

app.post('/api/search-instrumental', async (req, res) => {
  try {
    const title = String(req.body?.title || '').trim();
    const artist = String(req.body?.artist || '').trim();
    const customQuery = String(req.body?.query || '').trim();
    const mainVideoId = String(req.body?.mainVideoId || '').trim();
    const mainDurationSec = Number(req.body?.mainDurationSec || 0) || 0;

    if (!title && !customQuery) {
      return res.status(400).json({ error: 'Please enter a song title or search query.' });
    }

    const primaryArtist = artist
      .replace(/^(?:Unknown Artist|YouTube Artist|Audio Track)$/i, '')
      .split(',')[0]
      .replace(/\s*\([^)]*\)\s*/g, ' ')
      .trim();
    const cleanTitle = title.replace(/\s*\((?:feat\.?|ft\.?|with)[^)]*\)/gi, '').trim() || title;

    const queries = Array.from(
      new Set(
        customQuery
          ? [customQuery]
          : [
              primaryArtist ? `${primaryArtist} ${cleanTitle} instrumental` : `${cleanTitle} instrumental`,
              primaryArtist ? `${primaryArtist} ${cleanTitle} off vocal` : `${cleanTitle} off vocal`,
              primaryArtist ? `${cleanTitle} ${primaryArtist} オフボーカル` : `${cleanTitle} オフボーカル`,
            ].filter((q) => q.trim().length >= 2)
      )
    ).slice(0, 3);

    const collected: Array<{
      videoId: string;
      url: string;
      title: string;
      channel: string;
      durationSec: number;
      thumbnailUrl: string;
      score: number;
      suggestedOffsetSec: number;
    }> = [];
    const seen = new Set<string>();

    await Promise.all(
      queries.map(async (query) => {
        try {
          const r = await fetch(
            `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
            {
              headers: {
                'User-Agent':
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
                'Accept-Language': 'en-US,en;q=0.9,ja;q=0.8',
              },
              signal: AbortSignal.timeout(4500),
            }
          );
          if (!r.ok) return;
          const html = await r.text();
          const match = html.match(/var ytInitialData = (\{.*?\});<\/script>/);
          if (!match) return;
          const json = JSON.parse(match[1]);

          const walk = (node: any) => {
            if (!node || typeof node !== 'object') return;
            if (node.videoRenderer?.videoId) {
              const vr = node.videoRenderer;
              const vid = String(vr.videoId || '');
              if (vid && vid !== mainVideoId && !seen.has(vid)) {
                const vTitle = Array.isArray(vr.title?.runs)
                  ? vr.title.runs.map((x: any) => x.text || '').join('')
                  : String(vr.title?.simpleText || '');
                const channel = Array.isArray(vr.ownerText?.runs)
                  ? vr.ownerText.runs.map((x: any) => x.text || '').join('')
                  : Array.isArray(vr.longBylineText?.runs)
                    ? vr.longBylineText.runs.map((x: any) => x.text || '').join('')
                    : '';
                const durSec = parseClockDurationToSeconds(vr.lengthText?.simpleText || '');
                if (durSec > 20 && vTitle) {
                  seen.add(vid);
                  const lower = `${vTitle} ${channel}`.toLowerCase();
                  let score = 0;
                  if (/(?:\binstrumental\b|\boff\s*vocal\b|\boffvocal\b|\binst\.?\b|\bbacking\s*track\b|オフボーカル|インスト|カラオケ)/i.test(lower)) {
                    score += 180;
                  }
                  if (/(?:\bmv\b|\bmusic\s*video\b|\breaction\b|\bcover\b|\bnightcore\b|\b1\s*hour\b|\bloop\b|\bslowed\b|\bsped\s*up\b)/i.test(lower)) {
                    score -= 120;
                  }
                  if (cleanTitle && lower.includes(cleanTitle.toLowerCase())) score += 80;
                  if (primaryArtist && lower.includes(primaryArtist.toLowerCase())) score += 50;
                  if (mainDurationSec > 0) {
                    const diff = Math.abs(durSec - mainDurationSec);
                    if (diff <= 3) score += 90;
                    else if (diff <= 15) score += 55;
                    else if (diff <= 45) score += 20;
                    else score -= 80;
                  }
                  const suggestedOffsetSec =
                    mainDurationSec > 0 && durSec > 0 && Math.abs(durSec - mainDurationSec) <= 45
                      ? Number((durSec - mainDurationSec).toFixed(2))
                      : 0;
                  collected.push({
                    videoId: vid,
                    url: `https://www.youtube.com/watch?v=${vid}`,
                    title: vTitle,
                    channel,
                    durationSec: durSec,
                    thumbnailUrl: `https://i.ytimg.com/vi/${vid}/mqdefault.jpg`,
                    score,
                    suggestedOffsetSec,
                  });
                }
              }
            }
            if (Array.isArray(node)) {
              for (const c of node) walk(c);
            } else {
              for (const v of Object.values(node)) {
                if (v && typeof v === 'object') walk(v);
              }
            }
          };
          walk(json);
        } catch {
          // ignore search fetch failure
        }
      })
    );

    const results = collected.sort((a, b) => b.score - a.score).slice(0, 6);
    return res.json({ success: true, results });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to search instrumental tracks.' });
  }
});

// Unified endpoint to load transcript & timestamps from a YouTube or Spotify URL
const handleLinkTranscriptRequest = async (req: express.Request, res: express.Response) => {
  const tStart = Date.now();
  try {
    const {
      youtubeUrl,
      linkUrl,
      lyricFormat = 'romaji',
      manualTranscriptText = '',
      lyricsGuide = '',
      wikiUrl = '',
      songTitle: customSongTitle = '',
      artist: customArtist = '',
      videoDuration = 0,
      mode = 'auto',
      pureAi = false,
      refineManualWithAi = false,
    } = req.body || {};

    const normalizedMode: 'ai' | 'no-ai' | 'auto' =
      mode === 'ai' ? 'ai' : mode === 'no-ai' ? 'no-ai' : 'auto';
    const isPureAi = normalizedMode === 'ai' && Boolean(pureAi);
    const shouldRefineManualWithAi = normalizedMode === 'ai' && Boolean(refineManualWithAi);
    const cleanCustomTitle = String(customSongTitle || '').trim();
    const cleanCustomArtist = String(customArtist || '').trim();
    const cleanWikiUrl = String(wikiUrl || '').trim();

    const rawInputUrl = await resolveShortSpotifyLinkIfNeeded(String(linkUrl || youtubeUrl || '').trim());
    const spotifyTrackId = extractSpotifyTrackId(rawInputUrl);
    let videoId = spotifyTrackId ? '' : (extractYouTubeVideoId(rawInputUrl) || '');
    const isYouTubeMusic = !spotifyTrackId && Boolean(videoId) && isYouTubeMusicUrl(rawInputUrl);

    if (!spotifyTrackId && !videoId) {
      return res.status(400).json({
        error: 'Please enter a valid YouTube or Spotify track link.',
      });
    }

    const isRomaji = (lyricFormat || 'romaji').toLowerCase() === 'romaji';
    const hasManualInput = typeof manualTranscriptText === 'string' && manualTranscriptText.trim().length > 0;
    const userReferenceLines = sanitizeReferenceLyricsForGuide(lyricsGuide);
    const hasUserReferenceLines = userReferenceLines.length > 0;
    const refSignature = hasUserReferenceLines
      ? `${userReferenceLines.length}:${userReferenceLines[0].slice(0, 16)}:${userReferenceLines[userReferenceLines.length - 1].slice(-16)}`
      : 'noref';
    const wikiUrlSig = cleanWikiUrl
      ? crypto.createHash('sha1').update(cleanWikiUrl).digest('hex').slice(0, 8)
      : cleanCustomTitle || cleanCustomArtist
        ? crypto.createHash('sha1').update(`${cleanCustomTitle}|${cleanCustomArtist}`).digest('hex').slice(0, 8)
        : 'nowiki';
    const durBucket = Number(videoDuration) > 0 ? Math.round(Number(videoDuration)) : 0;
    const cacheId = spotifyTrackId ? `sp:${spotifyTrackId}` : isYouTubeMusic ? `ytm:${videoId}` : videoId;
    const cacheKey = `${cacheId}|${normalizedMode}${isPureAi ? ':pure' : ''}|${isRomaji ? 'romaji' : 'nihongo'}|${durBucket}|${refSignature}|${wikiUrlSig}`;
    if (!hasManualInput) {
      const hit = ytTranscriptCache.get(cacheKey);
      if (hit) {
        const effectiveCacheTtl = hit.payload?.fallbackUsed
          ? 30 * 1000
          : YT_CACHE_TTL_MS;
        if (Date.now() - hit.cachedAt < effectiveCacheTtl) {
          const liveCooldown = buildExtractorCooldownPayload({
            sourceLabel: hit.payload?.source,
            hasSyncedAnchors: hit.payload?.hasSyncedAnchors,
          });
          return res.json({
            ...hit.payload,
            ...(liveCooldown ? { extractorCooldown: liveCooldown } : {}),
          });
        }
      }
    }

    let rawOembedTitle = '';
    let metaTitle = '';
    let metaArtist = '';
    let spotifyMeta: SpotifyTrackResolved | null = null;
    let ytmMeta: YouTubeMusicResolvedMeta | null = null;
    let detectedDuration = Number(videoDuration) > 0 ? Math.round(Number(videoDuration)) : 0;

    if (spotifyTrackId) {
      spotifyMeta = await resolveSpotifyTrackWithPlayback(spotifyTrackId);
      if (!spotifyMeta) {
        return res.status(404).json({
          error: 'Could not resolve metadata for this Spotify track link.',
        });
      }
      metaTitle = spotifyMeta.title;
      metaArtist = spotifyMeta.artist;
      rawOembedTitle = `${spotifyMeta.artist} - ${spotifyMeta.title}`;
      if (spotifyMeta.durationSec > 0) {
        detectedDuration = spotifyMeta.durationSec;
      }
      if (spotifyMeta.matchedYoutubeVideoId) {
        videoId = spotifyMeta.matchedYoutubeVideoId;
      }
    }

    const canonicalUrl = videoId
      ? `https://www.youtube.com/watch?v=${videoId}`
      : (spotifyMeta?.spotifyUrl || rawInputUrl);

    // Step 1: For direct YouTube / YouTube Music URLs, fetch title/artist via oEmbed (+ YouTube Music metadata & Spotify/studio catalog match)
    if (!spotifyTrackId && videoId) {
      const [oembedJson, resolvedYtm] = await Promise.all([
        fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`, {
          signal: AbortSignal.timeout(4500),
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        isYouTubeMusic ? resolveYouTubeMusicMetadata(videoId).catch(() => null) : Promise.resolve(null),
      ]);
      if (oembedJson) {
        rawOembedTitle = String(oembedJson.title || '').trim();
        const split = splitTitleAndArtist(rawOembedTitle, oembedJson.author_name || '');
        metaTitle = split.title;
        metaArtist = split.artist;
      }
      if (resolvedYtm) {
        ytmMeta = resolvedYtm;
        if (resolvedYtm.title && (!metaTitle || metaTitle.startsWith('YouTube'))) {
          const splitYtm = splitTitleAndArtist(resolvedYtm.title, resolvedYtm.artist || '');
          metaTitle = splitYtm.title || resolvedYtm.title;
          if (!rawOembedTitle) rawOembedTitle = resolvedYtm.title;
        }
        if (resolvedYtm.artist && (!metaArtist || /youtube artist|various artists/i.test(metaArtist))) {
          metaArtist = resolvedYtm.artist;
        }
        if (detectedDuration === 0 && resolvedYtm.durationSec > 0) {
          detectedDuration = resolvedYtm.durationSec;
        }
        if (!resolvedYtm.studioTitle && (metaTitle || metaArtist)) {
          const fallbackStudio = await lookupStreamingCatalogMetadata(metaTitle, metaArtist, detectedDuration);
          if (fallbackStudio) {
            resolvedYtm.studioTitle = fallbackStudio.title;
            resolvedYtm.studioArtist = fallbackStudio.artist;
            resolvedYtm.studioDurationSec = fallbackStudio.durationSec;
          }
        }
      }
    }

    if (cleanCustomTitle) {
      metaTitle = cleanCustomTitle;
    }
    if (cleanCustomArtist) {
      metaArtist = cleanCustomArtist;
    }

    const initialSampleText =
      userReferenceLines.slice(0, 4).join(' ') ||
      (ytmMeta?.plainLyricsLines?.slice(0, 4).join(' ') || '');

    // Start Primary Hello! Project Lyrics Wiki lookup AND audio-only extraction immediately in background
    const helloProWikiPromise: Promise<HelloProWikiLyricsResult | null> = (async () => {
      if (cleanWikiUrl) {
        const directWiki = await fetchHelloProLyricsByUrl(cleanWikiUrl).catch(() => null);
        if (directWiki) return directWiki;
      }
      return searchAndFetchHelloProLyrics({
        title: cleanCustomTitle || ytmMeta?.studioTitle || metaTitle,
        artist: cleanCustomArtist || ytmMeta?.studioArtist || metaArtist,
        rawQuery: cleanCustomTitle
          ? `${cleanCustomArtist} ${cleanCustomTitle}`.trim()
          : (rawOembedTitle || ytmMeta?.title || ''),
        spotifyTrackId: spotifyTrackId || undefined,
        referenceSample: initialSampleText,
      }).catch(() => null);
    })();

    const ytAudioPromise: Promise<ExtractedYouTubeAudio | null> =
      normalizedMode === 'ai' && videoId && (!hasManualInput || shouldRefineManualWithAi)
        ? extractYouTubeAudioOnly(videoId, detectedDuration).catch(() => null)
        : Promise.resolve(null);

    let effectiveWikiMatch: HelloProWikiLyricsResult | null = null;
    let referenceLines: string[] = [...userReferenceLines];
    let hasReferenceLines = referenceLines.length > 0;

    let extractedLines: Array<{
      text: string;
      romanization?: string;
      japaneseText?: string;
      furigana?: string;
      translation?: string;
      startTime: number;
      endTime: number;
      hasAuthenticWordTimings?: boolean;
      words?: Array<{
        text: string;
        romanization?: string;
        japaneseText?: string;
        furigana?: string;
        startTime: number;
        endTime: number;
        color?: string;
      }>;
    }> = [];
    let detectedCaptionLang = '';
    let plainDescHint = '';
    let availableCaptionLabels: string[] = [];
    let deferredSyncedFallback: any = null;
    let deferredPlainFallback: any = null;
    let fallbackFromAiError = false;
    let fallbackReason = '';
    let aiRefinedFromFallback = false;
    let aiWordDetailed = false;
    let audioWordTranscribed = false;
    let hybridNoAiFirst = false;
    let aiWordDetailModel = '';
    let didAlignWikiToSynced = false;
    let plainLrcUsed = false;
    let usedSpotifyTimestamps = false;
    let hasSyncedAnchorsFinal = true;
    let sourceLabel:
      | 'manual-transcript'
      | 'youtube-captions'
      | 'youtube-synced-match'
      | 'youtube-audio-ai'
      | 'youtube-video-ai'
      | 'spotify-synced-match'
      | 'spotify-ai'
      | 'hellopro-wiki-match' = spotifyTrackId || isYouTubeMusic ? 'spotify-synced-match' : 'youtube-captions';

    let primaryExtractorSkipped: ExtractorCooldownInfo | null = null;
    let secondaryExtractorSkipped: ExtractorCooldownInfo | null = null;
    let primaryExtractorTriggered: ExtractorCooldownInfo | null = null;
    let secondaryExtractorTriggered: ExtractorCooldownInfo | null = null;
    let extractorJustExhaustedLastCall = false;

    // Step 2: Manual transcript override if user pasted copied YouTube transcript
    if (typeof manualTranscriptText === 'string' && manualTranscriptText.trim().length > 0) {
      const parsedManual = parseManualYouTubeTranscriptText(manualTranscriptText);
      if (parsedManual.length === 0) {
        return res.status(400).json({
          error: 'Could not detect timestamped lines in the pasted YouTube transcript. Expected lines like "0:12 Lyrics..."',
        });
      }
      sourceLabel = 'manual-transcript';
      extractedLines = parsedManual.map((item) => ({
        text: item.text,
        startTime: item.startTime,
        endTime: item.endTime || item.startTime + 3.5,
      }));
    }

    // Step 2B-4B helper: non-AI lookup for synced LRCLIB (Spotify timestamps), YouTube captionTracks, Invidious mirror, 3rd-party extractors & description timestamps
    const runNonAiCaptionAndLrcLookup = async (allowPlainLrcFallback: boolean) => {
      const preferSpotifyTimestamps = Boolean(spotifyTrackId || isYouTubeMusic);
      const lrcHeaders = {
        'User-Agent': 'CokeLyricsSync/1.0 (https://github.com/cokyday/karaoke-studio; contact@cokyday.app)',
        Accept: 'application/json',
      };

      const runDirectSpotifyGetLookup = async (
        lookupPairs: Array<{ track: string; artist: string; duration?: number }>
      ) => {
        for (const pair of lookupPairs) {
          if (extractedLines.length > 0) break;
          const cleanT = (pair.track || '').trim();
          if (!cleanT) continue;
          try {
            const getParams = new URLSearchParams({
              track_name: cleanT,
              artist_name:
                pair.artist && !/^(?:Spotify Artist|YouTube Artist|Various Artists)$/i.test(pair.artist)
                  ? pair.artist
                  : '',
            });
            if (pair.duration && pair.duration > 0) {
              getParams.set('duration', String(Math.round(pair.duration)));
            }
            const directRes = await fetch(`https://lrclib.net/api/get?${getParams.toString()}`, {
              headers: lrcHeaders,
              signal: AbortSignal.timeout(4000),
            });
            if (directRes.ok) {
              const item = await directRes.json().catch(() => null);
              if (item?.syncedLyrics && typeof item.syncedLyrics === 'string' && item.syncedLyrics.trim().length > 20) {
                const parsedLrc = parseLrcSyncedLines(item.syncedLyrics, detectedDuration || pair.duration || item.duration);
                if (parsedLrc.length > 0) {
                  // If Wiki lyrics exist, check whether another LRCLIB /api/search candidate matches Wiki lyrics & lining better
                  let shouldCheckSearchAlternatives = false;
                  if (effectiveWikiMatch && parsedLrc.length >= 4) {
                    const wikiTargetCount =
                      effectiveWikiMatch.romajiLines.length || effectiveWikiMatch.japaneseLines.length;
                    const normLrcBody = item.syncedLyrics
                      .replace(/\[\d{1,3}:\d{2}(?:[.,:]\d{1,3})?\]/g, '')
                      .toLowerCase()
                      .replace(/[\s「」『』\[\]()【】［］\-_/.,!?'"`~:：\u3000]/g, '');
                    const wikiSamples = [
                      ...effectiveWikiMatch.japaneseLines.slice(0, 6),
                      ...effectiveWikiMatch.romajiLines.slice(0, 6),
                    ]
                      .map((s) => s.toLowerCase().replace(/[\s「」『』\[\]()【】［］\-_/.,!?'"`~:：\u3000]/g, ''))
                      .filter((s) => s.length >= 5);
                    const overlapHits = wikiSamples.filter((s) => normLrcBody.includes(s)).length;
                    const ratio =
                      wikiTargetCount >= 4
                        ? Math.max(parsedLrc.length, wikiTargetCount) / Math.max(1, Math.min(parsedLrc.length, wikiTargetCount))
                        : 1;
                    if (overlapHits < 2 || ratio > 1.45) {
                      shouldCheckSearchAlternatives = true;
                    }
                  }

                  if (shouldCheckSearchAlternatives) {
                    deferredSyncedFallback = item;
                  } else {
                    sourceLabel = 'spotify-synced-match';
                    usedSpotifyTimestamps = true;
                    extractedLines = parsedLrc;
                    console.log(`Loaded ${parsedLrc.length} exact Spotify/LRCLIB synced lines for "${cleanT}" in ${Date.now() - tStart}ms`);
                    break;
                  }
                }
              } else if (!deferredPlainFallback && item?.plainLyrics && typeof item.plainLyrics === 'string' && item.plainLyrics.trim().length > 20) {
                deferredPlainFallback = item;
              }
            }
          } catch {
            // ignore and try next pair
          }
        }
      };

      // Step 2B: Strictly for Spotify links, prioritize Spotify/LRCLIB synced timestamps (never pull YouTube video captions)
      if (spotifyTrackId && !effectiveWikiMatch) {
        const earlyWiki = await Promise.race([
          helloProWikiPromise,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 1800)),
        ]);
        if (earlyWiki) effectiveWikiMatch = earlyWiki;
      }

      const stripTrackTitleNoise = (rawT: string) =>
        (rawT || '')
          .replace(/\s*\((?:feat\.?|ft\.?|featuring|with|remaster(?:ed)?|live|ver\.?|version|studio)[^)]*\)/gi, '')
          .replace(/\s*\[(?:feat\.?|ft\.?|featuring|with|remaster(?:ed)?|live|ver\.?|version)[^\]]*\]/gi, '')
          .replace(/\s*[-〜~–—]\s*(?:\d{4}\s*)?(?:remaster(?:ed)?|ver\.?|version|studio|mix)\s*$/gi, '')
          .replace(/\s+/g, ' ')
          .trim();
      const splitSpotifyArtists = (rawA: string) =>
        (rawA || '')
          .split(/\s*,\s*|\s+&\s+|\s{2,}|\s+\/\s+|、/)
          .map((a) => a.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim())
          .filter((a) => a.length >= 2 && !/^(?:Spotify Artist|YouTube Artist|Various Artists)$/i.test(a));

      if (extractedLines.length === 0 && spotifyTrackId) {
        const directPairs: Array<{ track: string; artist: string; duration?: number }> = [];
        const pushDirectPair = (t: string, a: string, dur?: number) => {
          const ct = t.trim();
          const ca = a.trim();
          if (!ct) return;
          if (!directPairs.some((p) => p.track === ct && p.artist === ca)) {
            directPairs.push({ track: ct, artist: ca, duration: dur });
          }
        };

        const spPrimaryArtist = splitSpotifyArtists(metaArtist)[0] || metaArtist;
        const spCleanTitle = stripTrackTitleNoise(metaTitle);

        if (metaTitle) {
          pushDirectPair(metaTitle, metaArtist, detectedDuration);
          if (spPrimaryArtist && spPrimaryArtist !== metaArtist) {
            pushDirectPair(metaTitle, spPrimaryArtist, detectedDuration);
          }
          if (spCleanTitle && spCleanTitle !== metaTitle) {
            pushDirectPair(spCleanTitle, spPrimaryArtist || metaArtist, detectedDuration);
          }
        }
        await runDirectSpotifyGetLookup(directPairs.slice(0, 5));
      }

      // Shared Spotify/LRCLIB synced-timestamp search helper (used BEFORE YouTube captions for YouTube Music/Spotify links, and as Step 4 for regular YouTube)
      const runSpotifyLrclibSyncedSearch = async (
        overrideTitle?: string,
        overrideArtist?: string,
        overrideQueries?: string[]
      ) => {
        if (extractedLines.length > 0) return;
        const effTitle = (overrideTitle || metaTitle || '').trim();
        const effArtist = (overrideArtist || metaArtist || '').trim();
        const effRaw = rawOembedTitle || ytmMeta?.title || effTitle;
        if (!effRaw && !effTitle && !(overrideQueries && overrideQueries.length > 0)) return;

        try {
          const extraYtmQueries: string[] = [];
          if (ytmMeta?.studioTitle) {
            extraYtmQueries.push(`${ytmMeta.studioArtist || effArtist} ${ytmMeta.studioTitle}`.trim());
            extraYtmQueries.push(ytmMeta.studioTitle);
          }
          if (ytmMeta?.title && ytmMeta.title.includes(' - ')) {
            for (const part of ytmMeta.title.split(/\s+[-\u2013\u2014\/]\s+/)) {
              if (part.trim().length >= 2) {
                extraYtmQueries.push(`${effArtist} ${part.trim()}`.trim());
                extraYtmQueries.push(part.trim());
              }
            }
          }
          const searchCandidates = Array.from(
            new Set([
              ...(overrideQueries || []),
              ...buildYouTubeSearchQueries(effRaw, effTitle, effArtist),
              ...extraYtmQueries,
            ].filter((q) => q && q.trim().length >= 2))
          );

          const normalizeRawStr = (s: string) =>
            (s || '')
              .toLowerCase()
              .replace(/[\s「」『』\[\]()【】［］\-_/.,!?'"`~:：\u3000]/g, '');

          const normalizeMatchStr = (s: string) => normalizeRawStr(cleanYouTubeNoise(s || ''));

          const rawTitleLower = `${effRaw} ${effTitle} ${ytmMeta?.studioTitle || ''}`.toLowerCase();
          const wantsInstrumental = /\b(instrumental|off\s*vocal|karaoke|inst\.?)\b|オフボーカル|インスト/i.test(rawTitleLower);
          const wantsTvSize = /\b(tv\s*size|short\s*ver|anime\s*op|opening\s*ver)\b/i.test(rawTitleLower);
          const wantsRemixOrCover = /\b(remix|cover|acoustic|live|nightcore|sped\s*up|slowed)\b/i.test(rawTitleLower);
          const wantsEnglishVer = /\b(english\s*ver|eng\s*ver|english\s*version)\b/i.test(rawTitleLower);
          const rawOembedHasMvTag = /(official\s*(?:music\s*)?video|music\s*clip|\bmv\b)/i.test(effRaw);
          const targetLooksJapanese = /[\u3040-\u30ff\u4e00-\u9faf]/.test(`${effRaw} ${effTitle} ${effArtist} ${ytmMeta?.studioTitle || ''}`);

          const rawOembedNorm = normalizeRawStr(effRaw);
          const cleanEffTitle = stripTrackTitleNoise(effTitle);
          const titleNormSet = Array.from(
            new Set(
              [
                normalizeMatchStr(effTitle || effRaw),
                ...(cleanEffTitle ? [normalizeMatchStr(cleanEffTitle)] : []),
                ...(ytmMeta?.studioTitle ? [normalizeMatchStr(ytmMeta.studioTitle)] : []),
                ...(ytmMeta?.title
                  ? ytmMeta.title.split(/\s+[-\u2013\u2014\/]\s+/).map((p) => normalizeMatchStr(p))
                  : []),
              ].filter((t) => t.length >= 2)
            )
          );
          const targetArtistNorm = normalizeMatchStr(effArtist);
          const isGenericArtist =
            !targetArtistNorm ||
            targetArtistNorm.includes('youtubeartist') ||
            targetArtistNorm.includes('variousartists') ||
            targetArtistNorm.includes('spotifyartist');
          const targetArtistTokens = (effArtist || '')
            .split(/\s*,\s*|\s+&\s+|\s{2,}|\s+\/\s+|、|\s+/)
            .map((t) => normalizeMatchStr(t))
            .filter((t) => t.length >= 2 && !t.includes('youtubeartist') && !t.includes('variousartists') && !t.includes('spotifyartist'));

          const lyricFingerprints: string[] = [];
          const wikiSamplePool: string[] = [];
          if (effectiveWikiMatch?.japaneseLines?.length) {
            const jp = effectiveWikiMatch.japaneseLines;
            const step = Math.max(1, Math.floor(jp.length / 8));
            for (let wi = 0; wi < jp.length && wikiSamplePool.length < 8; wi += step) {
              wikiSamplePool.push(jp[wi]);
            }
          }
          if (effectiveWikiMatch?.romajiLines?.length) {
            const rm = effectiveWikiMatch.romajiLines;
            const step = Math.max(1, Math.floor(rm.length / 8));
            for (let wi = 0; wi < rm.length && wikiSamplePool.length < 16; wi += step) {
              wikiSamplePool.push(rm[wi]);
            }
          }
          const rawLyricSample = ytmMeta?.plainLyricsLines?.length
            ? [...ytmMeta.plainLyricsLines.slice(0, 6), ...wikiSamplePool]
            : wikiSamplePool;
          for (const fl of rawLyricSample) {
            const nf = normalizeRawStr(fl);
            if (nf.length >= 5) lyricFingerprints.push(nf);
          }
          const wikiTargetLineCount = effectiveWikiMatch
            ? effectiveWikiMatch.romajiLines.length || effectiveWikiMatch.japaneseLines.length
            : 0;

          const isRejectedTrack = (it: any) => {
            const fullLabel = `${it?.trackName || ''} ${it?.name || ''} ${it?.albumName || ''}`.toLowerCase();
            if (!wantsInstrumental && /\b(instrumental|off\s*vocal|karaoke|minus\s*one)\b|オフボーカル|カラオケ/i.test(fullLabel)) return true;
            if (!wantsTvSize && /\b(tv\s*size|short\s*ver)\b/i.test(fullLabel)) return true;
            if (!wantsRemixOrCover && /\b(nightcore|sped\s*up|8d\s*audio)\b/i.test(fullLabel)) return true;
            return false;
          };

          const scoreCandidate = (it: any): number => {
            const rawTrackName = String(it?.trackName || it?.name || '').trim();
            const rawArtistName = String(it?.artistName || '').trim();
            const parsedTrack = splitTitleAndArtist(rawTrackName, rawArtistName);

            const rawTrackNorm = normalizeRawStr(rawTrackName);
            const trackNorm = normalizeMatchStr(rawTrackName);
            const parsedTrackTitleNorm = normalizeMatchStr(parsedTrack.title);
            const artistNorm = normalizeMatchStr(rawArtistName);
            if (!trackNorm || titleNormSet.length === 0) return -999;

            const exactRawTitle = Boolean(rawOembedNorm && rawTrackNorm && rawTrackNorm === rawOembedNorm);
            const exactTitle = titleNormSet.some((tn) => trackNorm === tn || parsedTrackTitleNorm === tn);
            const partialTitle = titleNormSet.some(
              (tn) =>
                trackNorm.includes(tn) ||
                tn.includes(trackNorm) ||
                (parsedTrackTitleNorm.length > 0 &&
                  (parsedTrackTitleNorm.includes(tn) || tn.includes(parsedTrackTitleNorm)))
            );

            const syncedStrRaw = typeof it?.syncedLyrics === 'string' ? it.syncedLyrics : '';
            let lyricOverlapHits = 0;
            if (syncedStrRaw && lyricFingerprints.length > 0) {
              const strippedSyncedText = syncedStrRaw.replace(/\[\d{1,3}:\d{2}(?:[.,:]\d{1,3})?\]/g, '');
              const normSyncedBody = normalizeRawStr(strippedSyncedText);
              const romSyncedBody = normalizeRawStr(wanakana.toRomaji(strippedSyncedText));
              for (const fp of lyricFingerprints) {
                if (normSyncedBody.includes(fp) || (romSyncedBody && romSyncedBody.includes(fp))) {
                  lyricOverlapHits++;
                }
              }
            }

            if (!exactRawTitle && !exactTitle && !partialTitle && lyricOverlapHits < 2) return -999;
            if (isRejectedTrack(it)) return -999;

            if (detectedDuration > 0 && typeof it?.duration === 'number' && it.duration > 0) {
              const strictCap = preferSpotifyTimestamps ? 14 : Math.max(16, detectedDuration * 0.12);
              const capWithLyrics = lyricOverlapHits >= 2 ? strictCap + 4 : strictCap;
              if (Math.abs(it.duration - detectedDuration) > capWithLyrics) return -999;
            }

            let score = exactRawTitle ? 180 : exactTitle ? 85 : partialTitle ? 32 : 20;
            if (lyricOverlapHits >= 2) {
              score += 90 + Math.min(60, lyricOverlapHits * 10);
            }

            if (rawOembedHasMvTag && /(official\s*(?:music\s*)?video|music\s*clip|\bmv\b)/i.test(rawTrackName)) {
              score += 35;
            }

            let artistMatch = false;
            if (!isGenericArtist) {
              artistMatch =
                artistNorm.includes(targetArtistNorm) ||
                targetArtistNorm.includes(artistNorm) ||
                trackNorm.includes(targetArtistNorm) ||
                targetArtistTokens.some((tok) => artistNorm.includes(tok) || rawTrackNorm.includes(tok));
              if (!artistMatch && lyricOverlapHits < 2) {
                const durDiff = detectedDuration > 0 && typeof it?.duration === 'number' ? Math.abs(it.duration - detectedDuration) : 999;
                if (durDiff > (preferSpotifyTimestamps ? 5 : 4) && !exactRawTitle && !exactTitle) return -999;
              }
              score += artistMatch ? 65 : lyricOverlapHits >= 2 ? 0 : -45;
            }

            if (detectedDuration > 0 && typeof it?.duration === 'number' && it.duration > 0) {
              const diff = Math.abs(it.duration - detectedDuration);
              if (diff <= 1.5) score += 200;
              else if (diff <= 3) score += 150;
              else if (diff <= 6) score += 80;
              else if (diff <= 10) score += 10;
              else if (diff <= 14) score -= 90;
              else score -= 260;
            }

            if (syncedStrRaw.trim().length > 20) {
              score += 30;
              if (/<\d{1,3}:\d{2}(?:[.,:]\d{1,3})?>/.test(syncedStrRaw)) {
                score += 30;
              }
              // Prefer LRCLIB uploads whose line structure ("lining") closely mirrors authoritative Wiki lyrics
              if (wikiTargetLineCount >= 4) {
                const lrcLineCount = String(syncedStrRaw)
                  .split('\n')
                  .map((s: string) => s.replace(/\[\d{1,3}:\d{2}(?:[.,:]\d{1,3})?\]/g, '').trim())
                  .filter((s: string) => s.length >= 2 && !/^[♪♫\-]+$/.test(s)).length;
                if (lrcLineCount >= 4) {
                  const liningRatio =
                    Math.max(lrcLineCount, wikiTargetLineCount) /
                    Math.max(1, Math.min(lrcLineCount, wikiTargetLineCount));
                  if (liningRatio <= 1.2) score += 45;
                  else if (liningRatio <= 1.45) score += 20;
                  else if (liningRatio >= 2.2) score -= 25;
                }
              }
              const hasJpInLyrics = /[\u3040-\u30ff\u4e00-\u9faf]/.test(syncedStrRaw);
              if (targetLooksJapanese && !wantsEnglishVer) {
                score += hasJpInLyrics ? 45 : -25;
              }
              if (/^\[00:00[.,]00\]\s*[^\n]*(?:-|\u2013)/.test(syncedStrRaw.trim())) {
                score -= 20;
              }
            }
            return score;
          };

          const allItemsMap = new Map<string, any>();
          const primaryArtForFieldSearch = splitSpotifyArtists(effArtist)[0] || effArtist;
          const fieldTrackSearchUrl =
            effTitle && primaryArtForFieldSearch && !isGenericArtist
              ? `https://lrclib.net/api/search?track_name=${encodeURIComponent(cleanEffTitle || effTitle)}&artist_name=${encodeURIComponent(primaryArtForFieldSearch)}`
              : '';
          const searchUrls = [
            ...(fieldTrackSearchUrl ? [fieldTrackSearchUrl] : []),
            ...searchCandidates.slice(0, 4).map((q) => `https://lrclib.net/api/search?q=${encodeURIComponent(q)}`),
          ];
          const lrcResponses = await Promise.allSettled(
            searchUrls.map((url) =>
              fetch(url, {
                headers: lrcHeaders,
                signal: AbortSignal.timeout(3500),
              }).then((r) => (r.ok ? r.json() : []))
            )
          );
          for (const resItem of lrcResponses) {
            if (resItem.status !== 'fulfilled' || !Array.isArray(resItem.value)) continue;
            for (const it of resItem.value) {
              const key = String(it?.id || `${it?.trackName}-${it?.artistName}-${it?.duration}`);
              if (!allItemsMap.has(key)) allItemsMap.set(key, it);
            }
          }

          const rankedSynced = [...allItemsMap.values()]
            .filter((it) => typeof it?.syncedLyrics === 'string' && it.syncedLyrics.trim().length > 20)
            .map((it) => ({ it, score: scoreCandidate(it) }))
            .filter((x) => x.score > 0)
            .sort((a, b) => b.score - a.score);

          const bestSyncedEntry = rankedSynced[0];
          if (bestSyncedEntry) {
            const bestSynced = bestSyncedEntry.it;
            const durationDiff =
              detectedDuration > 0 && typeof bestSynced.duration === 'number' && bestSynced.duration > 0
                ? Math.abs(bestSynced.duration - detectedDuration)
                : 0;

            if (detectedDuration === 0 || durationDiff <= (preferSpotifyTimestamps ? 10 : 9)) {
              const parsedLrc = parseLrcSyncedLines(bestSynced.syncedLyrics, detectedDuration || bestSynced.duration);
              if (parsedLrc.length > 0) {
                sourceLabel = preferSpotifyTimestamps ? 'spotify-synced-match' : 'youtube-synced-match';
                if (preferSpotifyTimestamps) usedSpotifyTimestamps = true;
                if (!detectedDuration && typeof bestSynced.duration === 'number' && bestSynced.duration > 0) {
                  detectedDuration = Math.round(bestSynced.duration);
                }
                extractedLines = parsedLrc;
                console.log(`Loaded ${parsedLrc.length} duration-verified LRC lines (id=${bestSynced.id}, track="${bestSynced.trackName}", diff=${durationDiff}s, spotifyTs=${preferSpotifyTimestamps}) in ${Date.now() - tStart}ms`);
              }
            } else if (durationDiff <= 14) {
              deferredSyncedFallback = bestSynced;
              console.log(`Deferred LRC synced match (duration diff=${durationDiff}s vs track ${detectedDuration}s)`);
            }
          }

          if (extractedLines.length === 0) {
            const rankedPlain = [...allItemsMap.values()]
              .filter((it) => typeof it?.plainLyrics === 'string' && it.plainLyrics.trim().length > 20)
              .map((it) => ({ it, score: scoreCandidate(it) }))
              .filter((x) => x.score > 0)
              .sort((a, b) => b.score - a.score);

            if (rankedPlain[0]?.it && !deferredPlainFallback) {
              deferredPlainFallback = rankedPlain[0].it;
            }
          }
        } catch (lrcErr: any) {
          console.log('Synced LRC lookup skipped:', lrcErr?.message || lrcErr);
        }
      };

      // Helper: cross-title LRCLIB lookup via Wiki & catalog metadata (used immediately on Spotify, or as fallback on YouTube when no YouTube transcript exists)
      const runSpotifyLrclibWithCrossTitleFallback = async () => {
        if (extractedLines.length > 0) return;
        await runSpotifyLrclibSyncedSearch();

        if (extractedLines.length === 0) {
          const [wikiWait, studioMetaWait] = await Promise.all([
            !effectiveWikiMatch
              ? Promise.race([helloProWikiPromise, new Promise<null>((resolve) => setTimeout(() => resolve(null), 2400))])
              : Promise.resolve(effectiveWikiMatch),
            metaTitle
              ? lookupStreamingCatalogMetadata(metaTitle, splitSpotifyArtists(metaArtist)[0] || metaArtist, detectedDuration).catch(() => null)
              : Promise.resolve(null),
          ]);
          if (wikiWait && !effectiveWikiMatch) effectiveWikiMatch = wikiWait;

          const altPairs: Array<{ track: string; artist: string; duration?: number }> = [];
          const altQueries: string[] = [];

          if (effectiveWikiMatch?.title || effectiveWikiMatch?.jpTitle) {
            const wikiTitleList = Array.from(
              new Set([effectiveWikiMatch.title, effectiveWikiMatch.jpTitle].filter((t): t is string => Boolean(t && t.trim())))
            );
            const wikiArtist = effectiveWikiMatch.artist || splitSpotifyArtists(metaArtist)[0] || metaArtist;
            for (const wt of wikiTitleList) {
              altPairs.push({ track: wt, artist: wikiArtist, duration: detectedDuration });
              altQueries.push(`${wikiArtist} ${wt}`.trim(), wt);
            }
          }
          if (studioMetaWait?.title) {
            altPairs.push({
              track: studioMetaWait.title,
              artist: studioMetaWait.artist || splitSpotifyArtists(metaArtist)[0] || metaArtist,
              duration: studioMetaWait.durationSec || detectedDuration,
            });
            altQueries.push(`${studioMetaWait.artist || metaArtist} ${studioMetaWait.title}`.trim(), studioMetaWait.title);
          }

          if (altPairs.length > 0) {
            await runDirectSpotifyGetLookup(altPairs.slice(0, 4));
            if (extractedLines.length === 0) {
              const primaryAltTitle = effectiveWikiMatch?.jpTitle || effectiveWikiMatch?.title || studioMetaWait?.title || metaTitle;
              const primaryAltArtist = effectiveWikiMatch?.artist || studioMetaWait?.artist || metaArtist;
              await runSpotifyLrclibSyncedSearch(primaryAltTitle, primaryAltArtist, altQueries);
            }
          }
        }
      };

      // Strictly for Spotify links, run Spotify/LRCLIB search (+ cross-title fallback) first
      if (extractedLines.length === 0 && spotifyTrackId) {
        await runSpotifyLrclibWithCrossTitleFallback();
      }

      // If a Spotify track has no synced LRCLIB lyrics, look up at most 1 exact-duration YouTube caption video (<= 4s diff)
      let captionLookupVideoId = !spotifyTrackId ? videoId : '';
      let captionLookupUrl = captionLookupVideoId ? `https://www.youtube.com/watch?v=${captionLookupVideoId}` : '';
      if (spotifyTrackId && extractedLines.length === 0 && metaTitle) {
        const captionMatched = await findDurationMatchedYouTubeCaptionVideo(
          metaTitle,
          metaArtist,
          detectedDuration,
          videoId
        ).catch(() => null);
        if (captionMatched?.videoId) {
          captionLookupVideoId = captionMatched.videoId;
          captionLookupUrl = `https://www.youtube.com/watch?v=${captionLookupVideoId}`;
          console.log(
            `Spotify track "${metaTitle}" has no LRCLIB synced match — checking YouTube captions on duration-matched video ${captionLookupVideoId} ("${captionMatched.title}", ${captionMatched.durationSec}s vs ${detectedDuration}s)...`
          );
        }
      }

      // Step 3: Attempt direct YouTube captionTracks extraction via watch page & InnerTube
      if (extractedLines.length === 0 && captionLookupVideoId) {
        try {
          const watchRes = await fetch(`${captionLookupUrl}&hl=ja`, {
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              'Accept-Language': 'ja,en-US;q=0.9,en;q=0.8',
            },
            signal: AbortSignal.timeout(4500),
          });
          const html = await watchRes.text();
          const apiKeyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);

          let captionTracks: any[] = [];
          let playerVideoDetails: any = null;
          let loginRequired = false;

          const playerMatch = html.match(/ytInitialPlayerResponse\s*=\s*(\{.+?\});\s*(?:var|const|let|<\/script>)/s);
          if (playerMatch) {
            try {
              const pr = JSON.parse(playerMatch[1]);
              captionTracks = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
              playerVideoDetails = pr?.videoDetails || null;
              if (pr?.playabilityStatus?.status === 'LOGIN_REQUIRED') {
                loginRequired = true;
              }
            } catch {
              // ignore
            }
          }

          // Only try Android InnerTube if watch page did not already block with LOGIN_REQUIRED
          if (captionTracks.length === 0 && !loginRequired && apiKeyMatch?.[1]) {
            const playerRes = await fetch(
              `https://www.youtube.com/youtubei/v1/player?key=${apiKeyMatch[1]}`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'User-Agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 14)',
                },
                body: JSON.stringify({
                  context: {
                    client: {
                      clientName: 'ANDROID',
                      clientVersion: '20.10.38',
                      hl: 'ja',
                      gl: 'JP',
                    },
                  },
                  videoId: captionLookupVideoId,
                }),
                signal: AbortSignal.timeout(4000),
              }
            );
            if (playerRes.ok) {
              const pj = await playerRes.json();
              captionTracks = pj?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
              if (!playerVideoDetails) playerVideoDetails = pj?.videoDetails || null;
            }
          }

          if (playerVideoDetails) {
            if (!metaTitle && playerVideoDetails.title) {
              const split = splitTitleAndArtist(playerVideoDetails.title, playerVideoDetails.author || '');
              metaTitle = split.title;
              metaArtist = metaArtist || split.artist;
            }
            if (playerVideoDetails.lengthSeconds && !detectedDuration) {
              detectedDuration = Number(playerVideoDetails.lengthSeconds) || 0;
            }
          }

          if (captionTracks.length > 0) {
            availableCaptionLabels = captionTracks
              .map((t: any) => String(t?.name?.simpleText || t?.languageCode || '').trim())
              .filter(Boolean);

            const preferredTrack =
              captionTracks.find((t: any) => t.languageCode === 'ja' && t.kind !== 'asr') ||
              captionTracks.find((t: any) => t.languageCode?.startsWith('ja') && t.kind !== 'asr') ||
              captionTracks.find((t: any) => t.languageCode?.startsWith('ja')) ||
              captionTracks.find((t: any) => !t.kind) ||
              captionTracks[0];

            if (preferredTrack?.baseUrl) {
              const json3Res = await fetch(`${preferredTrack.baseUrl}&fmt=json3`, {
                signal: AbortSignal.timeout(4500),
              });
              const rawCaptionSegments: Array<{
                text: string;
                startTime: number;
                endTime: number;
                hasAuthenticWordTimings?: boolean;
                words?: Array<{ text: string; startTime: number; endTime: number }>;
              }> = [];

              if (json3Res.ok) {
                const json3Text = await json3Res.text();
                if (json3Text.trim().startsWith('{')) {
                  const json3 = JSON.parse(json3Text);
                  const events = Array.isArray(json3?.events) ? json3.events : [];
                  for (const ev of events) {
                    if (!Array.isArray(ev.segs)) continue;
                    const evStartMs = Number(ev.tStartMs || 0);
                    const evDurMs = Math.max(250, Number(ev.dDurationMs || 2500));
                    const evEndSec = Number(((evStartMs + evDurMs) / 1000).toFixed(3));
                    const txt = decodeHtmlEntities(ev.segs.map((s: any) => s.utf8 || '').join(''));
                    if (!txt || /^\[.*\]$/.test(txt) || /^[♪♫\s]+$/.test(txt)) continue;
                    const startSec = Number((evStartMs / 1000).toFixed(3));

                    const hasSegOffsets = ev.segs.some((s: any) => typeof s?.tOffsetMs === 'number' && s.tOffsetMs > 0);
                    let segWords: Array<{ text: string; startTime: number; endTime: number }> | undefined;
                    if (hasSegOffsets) {
                      const timedSegs = ev.segs
                        .map((s: any) => ({
                          t: decodeHtmlEntities(s?.utf8 || '').trim(),
                          ms: evStartMs + Number(s?.tOffsetMs || 0),
                        }))
                        .filter((x: any) => x.t.length > 0 && !/^[♪♫\s]+$/.test(x.t));
                      if (timedSegs.length > 0) {
                        segWords = timedSegs.map((x: any, si: number) => {
                          const wStart = Number((x.ms / 1000).toFixed(3));
                          const nextMs = timedSegs[si + 1]?.ms;
                          const wEnd = nextMs && nextMs > x.ms
                            ? Number((nextMs / 1000).toFixed(3))
                            : Number(Math.max(wStart + 0.08, evEndSec).toFixed(3));
                          return { text: x.t, startTime: wStart, endTime: wEnd };
                        });
                      }
                    }

                    rawCaptionSegments.push({
                      text: txt,
                      startTime: startSec,
                      endTime: evEndSec,
                      ...(segWords && segWords.length > 0
                        ? { words: segWords, hasAuthenticWordTimings: true }
                        : {}),
                    });
                  }
                }
              }

              if (rawCaptionSegments.length === 0) {
                const xmlRes = await fetch(preferredTrack.baseUrl, {
                  signal: AbortSignal.timeout(4500),
                });
                if (xmlRes.ok) {
                  const xml = await xmlRes.text();
                  const matches = xml.matchAll(/<text\s+start="([^"]+)"(?:\s+dur="([^"]+)")?[^>]*>([\s\S]*?)<\/text>/g);
                  for (const m of matches) {
                    const startSec = Number(parseFloat(m[1]).toFixed(3));
                    const durSec = Number((parseFloat(m[2] || '2.5') || 2.5).toFixed(3));
                    const txt = decodeHtmlEntities(m[3].replace(/<[^>]+>/g, ''));
                    if (!txt || /^\[.*\]$/.test(txt) || /^[♪♫\s]+$/.test(txt) || isNaN(startSec)) continue;
                    rawCaptionSegments.push({
                      text: txt,
                      startTime: startSec,
                      endTime: Number((startSec + Math.max(0.25, durSec)).toFixed(3)),
                    });
                  }
                }
              }

              if (rawCaptionSegments.length > 0) {
                rawCaptionSegments.sort((a, b) => a.startTime - b.startTime);
                for (let i = 0; i < rawCaptionSegments.length - 1; i++) {
                  const nextStart = rawCaptionSegments[i + 1].startTime;
                  if (nextStart > rawCaptionSegments[i].startTime && rawCaptionSegments[i].endTime > nextStart - 0.02) {
                    rawCaptionSegments[i].endTime = Number(Math.max(rawCaptionSegments[i].startTime + 0.1, nextStart - 0.02).toFixed(3));
                  }
                }
                sourceLabel = 'youtube-captions';
                extractedLines = rawCaptionSegments;
              }
            }
          }
        } catch (capErr: any) {
          console.warn(`YouTube captionTracks lookup (${Date.now() - tStart}ms) skipped:`, capErr?.message || capErr);
        }
      }

      // Step 3B: Check Invidious caption track mirror for track list + VTT download (if direct YouTube blocked)
      if (extractedLines.length === 0 && captionLookupVideoId) {
        try {
          const capMetaRes = await fetch(`https://inv.nadeko.net/api/v1/captions/${captionLookupVideoId}`, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(1800),
          });
          if (capMetaRes.ok) {
            const capMeta = await capMetaRes.json().catch(() => null);
            const capList = Array.isArray(capMeta?.captions) ? capMeta.captions : [];
            if (capList.length > 0) {
              const getCapCode = (c: any) => String(c?.languageCode || c?.language_code || '').trim();
              if (availableCaptionLabels.length === 0) {
                availableCaptionLabels = capList
                  .map((c: any) => String(c?.label || getCapCode(c)).trim())
                  .filter(Boolean);
              }
              const pickTrack =
                capList.find((c: any) => getCapCode(c) === 'ja' && !/auto/i.test(c.label || '')) ||
                capList.find((c: any) => getCapCode(c).startsWith('ja')) ||
                capList.find((c: any) => !/auto/i.test(c.label || '') && /^en/i.test(getCapCode(c))) ||
                capList.find((c: any) => !/auto/i.test(c.label || '')) ||
                capList[0];

              if (pickTrack?.url) {
                const trackUrl = pickTrack.url.startsWith('http')
                  ? pickTrack.url
                  : `https://inv.nadeko.net${pickTrack.url.startsWith('/') ? '' : '/'}${pickTrack.url}`;
                const vttRes = await fetch(trackUrl, { signal: AbortSignal.timeout(2800) });
                if (vttRes.ok) {
                  const vttBody = await vttRes.text();
                  if (vttBody && vttBody.trim().length > 40) {
                    const parsedMirror = parseManualYouTubeTranscriptText(vttBody);
                    if (parsedMirror.length >= 2) {
                      sourceLabel = 'youtube-captions';
                      extractedLines = parsedMirror;
                      console.log(`Loaded ${parsedMirror.length} YouTube captions via caption mirror (${pickTrack.label || getCapCode(pickTrack)}) in ${Date.now() - tStart}ms`);
                    }
                  }
                }
              }
            }
          }
        } catch {
          // Optional caption mirror skipped
        }
      }

    // Step 4A: Try 3rd-party YouTube transcript extractors BEFORE any plain/Wiki estimated fallback
    if (extractedLines.length === 0 && captionLookupVideoId) {
      const targetLooksJapanese = /[\u3040-\u30ff\u4e00-\u9faf]/.test(`${rawOembedTitle} ${metaTitle} ${metaArtist}`);
      const hasWrongForeignAsrScript = (langCode: string, segList: any[]) => {
        if (!targetLooksJapanese) return false;
        const lang = (langCode || '').toLowerCase();
        if (!lang || lang.startsWith('ja') || lang.startsWith('en')) return false;
        const sampleTxt = segList.slice(0, 5).map((s: any) => String(s?.text || '')).join(' ');
        const hasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(sampleTxt);
        const hasHangulOrOther = /[\uac00-\ud7af\u0400-\u04ff]/.test(sampleTxt);
        return !hasJp && (hasHangulOrOther || lang.startsWith('ko'));
      };

      let backupNonJaTranscript: {
        segs: Array<{ text: string; startTime: number; endTime: number; words?: any[] }>;
        lang: string;
        durationSeconds?: number;
        meta?: any;
      } | null = null;

      // Primary 3rd-party extractor (returns millisecond start/duration segments + duration_seconds + metadata)
      const activePrimaryCd = getActiveExtractorCooldown('getyoutubetranscript');
      if (activePrimaryCd) {
        primaryExtractorSkipped = activePrimaryCd;
        const remSec = Math.max(1, Math.ceil((activePrimaryCd.cooldownUntil - Date.now()) / 1000));
        console.log(
          `Skipping primary YouTube transcript extractor (${activePrimaryCd.label}) — cooldown ${formatCooldownDurationShort(remSec)} left; falling back to backup/LRCLIB.`
        );
      } else {
        try {
          const tpRes = await fetch(
            `https://www.getyoutubetranscript.com/api/transcript?url=${encodeURIComponent(captionLookupUrl)}&timestamps=1`,
            {
              headers: {
                Origin: 'https://www.getyoutubetranscript.com',
                Referer: 'https://www.getyoutubetranscript.com/',
                'User-Agent':
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              },
              signal: AbortSignal.timeout(6500),
            }
          );
          const tpRawText = await tpRes.text().catch(() => '');
          let tpJson: any = null;
          try {
            tpJson = tpRawText ? JSON.parse(tpRawText) : null;
          } catch {
            tpJson = null;
          }
          const rawFreeLimit = tpJson?.free_limit ?? tpJson?.freeLimit ?? tpJson?.limit;
          const rawFreeRem =
            tpJson?.free_remaining ?? tpJson?.freeRemaining ?? tpJson?.remaining ?? tpJson?.quota_remaining;
          const freeLimit = typeof rawFreeLimit === 'number' ? rawFreeLimit : undefined;
          const freeRemaining = typeof rawFreeRem === 'number' ? rawFreeRem : undefined;
          if (freeLimit !== undefined || freeRemaining !== undefined) {
            lastObservedPrimaryQuota = {
              ...(freeLimit !== undefined
                ? { freeLimit }
                : lastObservedPrimaryQuota?.freeLimit !== undefined
                  ? { freeLimit: lastObservedPrimaryQuota.freeLimit }
                  : {}),
              ...(freeRemaining !== undefined ? { freeRemaining } : {}),
              updatedAt: Date.now(),
            };
            saveExtractorStateToDisk();
          }
          const tpErrCandidate =
            (typeof tpJson?.error === 'object' && tpJson?.error?.message) ||
            tpJson?.error ||
            tpJson?.message ||
            tpJson?.detail ||
            tpJson?.msg ||
            tpJson?.reason ||
            tpJson?.code ||
            (!tpRes.ok ? tpRawText.slice(0, 240) : '');
          const tpErrMsg = String(tpErrCandidate || '').trim();
          const isQuotaHitPrimary =
            tpRes.status === 429 ||
            tpRes.status === 402 ||
            freeRemaining === 0 ||
            (tpRes.status === 403 && /just a moment|challenge|cloudflare|blocked|rate|limit/i.test(tpErrMsg)) ||
            ((!tpRes.ok || tpJson?.success === false) &&
              /limit|quota|exceeded|rate|too many|free|exhausted|credit|upgrade|subscribe|paywall|used\s*all|daily/i.test(tpErrMsg));

          if (isQuotaHitPrimary) {
            const cdMs = parseCooldownMsFromResponse(tpRes, EXTRACTOR_QUOTA_COOLDOWN_MS);
            const reasonText =
              tpErrMsg || (tpRes.status === 429 ? 'HTTP 429 quota exceeded' : 'Free daily/IP limit reached (0 remaining)');
            const updatedLimit = freeLimit ?? lastObservedPrimaryQuota?.freeLimit ?? 7;
            const updatedRem = typeof freeRemaining === 'number' ? freeRemaining : 0;
            lastObservedPrimaryQuota = {
              freeLimit: updatedLimit,
              freeRemaining: updatedRem,
              updatedAt: Date.now(),
            };
            saveExtractorStateToDisk();
            primaryExtractorTriggered = setExtractorCooldown(
              'getyoutubetranscript',
              'Primary Caption Extractor',
              reasonText,
              cdMs,
              { freeLimit: updatedLimit, freeRemaining: updatedRem }
            );
            console.log(
              `Primary caption extractor quota exhausted (${reasonText}) — activated ${formatCooldownDurationShort(cdMs / 1000)} cooldown.`
            );
          }

          if (tpRes.ok && tpJson) {
            const tpLang = String(tpJson?.language_code || '').toLowerCase();
            const skipWrongLangAsr =
              Array.isArray(tpJson?.segments) && hasWrongForeignAsrScript(tpLang, tpJson.segments);
            if (tpJson?.success && !skipWrongLangAsr && Array.isArray(tpJson.segments) && tpJson.segments.length >= 2) {
              const parsedSegs = parseThirdPartyTranscriptSegments(tpJson.segments);
              if (parsedSegs.length >= 2) {
                if (isQuotaHitPrimary) {
                  extractorJustExhaustedLastCall = true;
                }
                const segsHaveJp = parsedSegs.some((s) => /[\u3040-\u30ff\u4e00-\u9faf]/.test(s.text || ''));
                // On Japanese videos, if primary extractor returned a translated English track, try secondary extractor for native Japanese first while keeping this as backup
                if (targetLooksJapanese && !tpLang.startsWith('ja') && !segsHaveJp) {
                  backupNonJaTranscript = {
                    segs: parsedSegs,
                    lang: tpLang || 'en',
                    durationSeconds: tpJson.duration_seconds,
                    meta: tpJson.video_metadata,
                  };
                } else {
                  sourceLabel = 'youtube-captions';
                  extractedLines = parsedSegs;
                  if (!detectedDuration && typeof tpJson.duration_seconds === 'number' && tpJson.duration_seconds > 0) {
                    detectedDuration = Math.round(tpJson.duration_seconds);
                  }
                  if (tpJson.video_metadata?.title && !metaTitle) {
                    const split = splitTitleAndArtist(
                      String(tpJson.video_metadata.title),
                      String(tpJson.video_metadata.author_name || '')
                    );
                    metaTitle = split.title;
                    metaArtist = metaArtist || split.artist;
                  }
                  if (tpJson.language_code) {
                    detectedCaptionLang = String(tpJson.language_code);
                    if (availableCaptionLabels.length === 0) {
                      availableCaptionLabels = [String(tpJson.language_code)];
                    }
                  }
                  console.log(`Loaded ${parsedSegs.length} YouTube transcript segments via 3rd-party extractor (${tpLang || 'unknown'}) in ${Date.now() - tStart}ms`);
                }
              }
            } else if (skipWrongLangAsr) {
              console.log(`Skipped mismatched YouTube auto-ASR (${tpLang}) on Japanese video in ${Date.now() - tStart}ms`);
            }
          }
        } catch (tpErr: any) {
          console.log('Primary 3rd-party YouTube transcript skipped:', tpErr?.message || tpErr);
        }
      }

      // Secondary 3rd-party extractor (skips Turnstile challenge & broken wrong-language -orig ASR)
      if (extractedLines.length === 0) {
        const activeSecondaryCd = getActiveExtractorCooldown('ytbtranscript');
        if (activeSecondaryCd) {
          secondaryExtractorSkipped = activeSecondaryCd;
          const remSec = Math.max(1, Math.ceil((activeSecondaryCd.cooldownUntil - Date.now()) / 1000));
          console.log(
            `Skipping secondary YouTube transcript extractor (${activeSecondaryCd.label}) — cooldown ${formatCooldownDurationShort(remSec)} left; moving directly to LRCLIB.`
          );
        } else {
          try {
            const ytbRes = await fetch('https://ytbtranscript.com/api/youtube/transcript', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Origin: 'https://ytbtranscript.com',
                Referer: 'https://ytbtranscript.com/',
                'User-Agent':
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
              },
              body: JSON.stringify({ videoUrl: captionLookupUrl }),
              signal: AbortSignal.timeout(5000),
            });
            const ytbJson = await ytbRes.json().catch(() => null);
            const ytbErrMsg = String(ytbJson?.msg || ytbJson?.message || ytbJson?.error || '');
            const isQuotaHitSecondary =
              ytbRes.status === 429 ||
              ((!ytbRes.ok || (ytbJson && ytbJson.code !== 0)) &&
                /limit|quota|exceeded|rate|too many/i.test(ytbErrMsg));

            if (isQuotaHitSecondary) {
              const cdMs = parseCooldownMsFromResponse(ytbRes, EXTRACTOR_QUOTA_COOLDOWN_MS);
              secondaryExtractorTriggered = setExtractorCooldown(
                'ytbtranscript',
                'Backup Caption Extractor',
                ytbErrMsg || `HTTP ${ytbRes.status} rate limit`,
                cdMs
              );
              console.log(
                `Secondary caption extractor quota limit hit — activated ${formatCooldownDurationShort(cdMs / 1000)} cooldown.`
              );
            }

            if (ytbRes.ok && ytbJson) {
              const segs = ytbJson?.data?.segments;
              const segLang = String(ytbJson?.data?.language || '').toLowerCase();
              const isWrongAutoAsr =
                (targetLooksJapanese && segLang.includes('-orig') && !segLang.startsWith('ja')) ||
                (Array.isArray(segs) && hasWrongForeignAsrScript(segLang, segs));
              if (ytbJson?.code === 0 && Array.isArray(segs) && segs.length >= 2 && !isWrongAutoAsr) {
                const parsedSegs = parseThirdPartyTranscriptSegments(segs);
                if (parsedSegs.length >= 2) {
                  sourceLabel = 'youtube-captions';
                  extractedLines = parsedSegs;
                  if (segLang) {
                    detectedCaptionLang = segLang;
                    if (availableCaptionLabels.length === 0) {
                      availableCaptionLabels = [segLang];
                    }
                  }
                  console.log(`Loaded ${parsedSegs.length} YouTube transcript segments via secondary 3rd-party extractor (${segLang}) in ${Date.now() - tStart}ms`);
                }
              }
            }
          } catch (ytbErr: any) {
            console.log('Secondary 3rd-party YouTube transcript skipped:', ytbErr?.message || ytbErr);
          }
        }
      }

      // Restore primary extractor's non-Japanese YouTube caption track (e.g. official 'en' captions) when native 'ja' was unavailable
      if (extractedLines.length === 0 && backupNonJaTranscript) {
        sourceLabel = 'youtube-captions';
        extractedLines = backupNonJaTranscript.segs;
        if (!detectedDuration && typeof backupNonJaTranscript.durationSeconds === 'number' && backupNonJaTranscript.durationSeconds > 0) {
          detectedDuration = Math.round(backupNonJaTranscript.durationSeconds);
        }
        if (backupNonJaTranscript.meta?.title && !metaTitle) {
          const split = splitTitleAndArtist(
            String(backupNonJaTranscript.meta.title),
            String(backupNonJaTranscript.meta.author_name || '')
          );
          metaTitle = split.title;
          metaArtist = metaArtist || split.artist;
        }
        detectedCaptionLang = backupNonJaTranscript.lang;
        if (availableCaptionLabels.length === 0) {
          availableCaptionLabels = [backupNonJaTranscript.lang];
        }
        console.log(`Using primary YouTube transcript segments (${backupNonJaTranscript.lang}, ${backupNonJaTranscript.segs.length} lines) in ${Date.now() - tStart}ms`);
      }
    }

    // Step 4: ONLY when a YouTube link exposed NO usable YouTube transcript above, fall back to duration-verified LRCLIB synced match
    if (extractedLines.length === 0 && !spotifyTrackId) {
      if (!effectiveWikiMatch) {
        const ytEarlyWiki = await Promise.race([
          helloProWikiPromise,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
        ]);
        if (ytEarlyWiki) effectiveWikiMatch = ytEarlyWiki;
      }
      if (isYouTubeMusic) {
        await runSpotifyLrclibWithCrossTitleFallback();
      } else {
        await runSpotifyLrclibSyncedSearch();
      }
    }

    // Step 4C: Resolve deferred LRC synced/plain matches ONLY when duration matches within tight threshold
    const deferredDurDiff =
      detectedDuration > 0 && typeof deferredSyncedFallback?.duration === 'number' && deferredSyncedFallback.duration > 0
        ? Math.abs(deferredSyncedFallback.duration - detectedDuration)
        : 0;
    if (extractedLines.length === 0 && deferredSyncedFallback?.syncedLyrics && deferredDurDiff <= 12) {
      const parsedFallback = parseLrcSyncedLines(
        deferredSyncedFallback.syncedLyrics,
        detectedDuration || deferredSyncedFallback.duration
      );
      if (parsedFallback.length > 0) {
        sourceLabel = spotifyTrackId || isYouTubeMusic ? 'spotify-synced-match' : 'youtube-synced-match';
        if (spotifyTrackId || isYouTubeMusic) usedSpotifyTimestamps = true;
        extractedLines = parsedFallback;
        console.log(`Using deferred synced LRC match (${parsedFallback.length} lines, diff=${deferredDurDiff}s) in ${Date.now() - tStart}ms`);
      }
    }

    if (extractedLines.length === 0 && allowPlainLrcFallback && deferredPlainFallback?.plainLyrics) {
      const distributed = distributePlainLyricsTimings(
        deferredPlainFallback.plainLyrics,
        detectedDuration || deferredPlainFallback.duration
      );
      if (distributed.length > 0) {
        sourceLabel = spotifyTrackId || isYouTubeMusic ? 'spotify-synced-match' : 'youtube-synced-match';
        plainLrcUsed = true;
        extractedLines = distributed;
        console.log(`Using deferred plain LRC lyrics (${distributed.length} lines) in ${Date.now() - tStart}ms`);
      }
    }

    if (extractedLines.length === 0 && allowPlainLrcFallback && isYouTubeMusic && ytmMeta?.plainLyricsLines?.length) {
      const distributedYtm = distributePlainLyricsTimings(ytmMeta.plainLyricsLines.join('\n'), detectedDuration);
      if (distributedYtm.length > 0) {
        sourceLabel = 'youtube-synced-match';
        plainLrcUsed = true;
        extractedLines = distributedYtm;
        console.log(`Using YouTube Music plain lyrics (${distributedYtm.length} lines) fallback in ${Date.now() - tStart}ms`);
      }
    }
    };

    const applyNoAiWikiAndRefFallback = async () => {
      if (!effectiveWikiMatch) {
        effectiveWikiMatch = await Promise.race([
          helloProWikiPromise,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
        ]);
      }

      // Second-chance Wiki lookup using extracted caption/LRCLIB lines when title/uploader metadata alone didn't match
      if (!effectiveWikiMatch && extractedLines.length >= 2) {
        const sampleCandidates = extractedLines
          .filter((l, i) => {
            const txt = (l.text || '').trim();
            if (txt.length < 4 || /^[♪♫\-\s]+$/.test(txt)) return false;
            if (i === 0 && (l.startTime || 0) <= 2.5 && /(?:作詞|作曲|編曲|lyric|composed|arranged|\s[-–—\/]\s)/i.test(txt)) {
              return false;
            }
            return true;
          })
          .slice(0, 5)
          .map((l) => l.text.trim());

        if (sampleCandidates.length >= 2) {
          effectiveWikiMatch = await Promise.race([
            searchAndFetchHelloProLyrics({
              title: metaTitle,
              artist: metaArtist,
              rawQuery: rawOembedTitle,
              spotifyTrackId: spotifyTrackId || undefined,
              referenceSample: sampleCandidates.join('\n'),
            }).catch(() => null),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 7500)),
          ]);
        }
      }

      if (effectiveWikiMatch) {
        if (!metaTitle || metaTitle.startsWith('YouTube') || metaTitle.startsWith('Spotify')) {
          metaTitle = effectiveWikiMatch.title;
        }
        if (!metaArtist || /youtube artist|spotify artist/i.test(metaArtist)) {
          metaArtist = effectiveWikiMatch.artist;
        }
      }

      // If the user explicitly supplied custom reference lyrics, preserve those exact lines
      if (hasUserReferenceLines && userReferenceLines.length > 0) {
        if (extractedLines.length > 0) {
          const refAlts: string[] = [];
          const refTranslations: string[] = [];
          const refReadings: string[] = [];
          if (effectiveWikiMatch) {
            for (let ri = 0; ri < userReferenceLines.length; ri++) {
              const comp = findComplementaryWikiReading(
                userReferenceLines[ri],
                ri,
                userReferenceLines.length,
                effectiveWikiMatch,
                isRomaji
              );
              refAlts.push(comp.japaneseText || comp.romanization || '');
              refTranslations.push(comp.translation || '');
              refReadings.push(comp.romanization || '');
            }
          }
          extractedLines = alignAiLinesToExactReference(
            extractedLines,
            userReferenceLines,
            isRomaji,
            detectedDuration,
            effectiveWikiMatch
              ? { pairedAlts: refAlts, pairedTranslations: refTranslations, pairedReadings: refReadings }
              : undefined
          );
        } else {
          const distributedRef = distributePlainLyricsTimings(userReferenceLines.join('\n'), detectedDuration);
          extractedLines = distributedRef.map((item, idx) => {
            const companion = effectiveWikiMatch
              ? findComplementaryWikiReading(item.text, idx, distributedRef.length, effectiveWikiMatch, isRomaji)
              : {};
            return {
              text: item.text,
              romanization: companion.romanization || (isRomaji ? item.text : ''),
              japaneseText: companion.japaneseText || (!isRomaji ? item.text : ''),
              furigana: '',
              translation: companion.translation || '',
              startTime: item.startTime,
              endTime: item.endTime,
            };
          });
        }
        return;
      }

      if (effectiveWikiMatch) {
        const hasVerifiedSyncedInput = extractedLines.length > 0 && !plainLrcUsed;
        let syncedReadings: string[] | undefined;
        let wikiReadings: string[] | undefined;
        if (extractedLines.length > 0) {
          const wikiPrimaryList = isRomaji
            ? (effectiveWikiMatch.romajiLines.length > 0 ? effectiveWikiMatch.romajiLines : effectiveWikiMatch.japaneseLines)
            : (effectiveWikiMatch.japaneseLines.length > 0 ? effectiveWikiMatch.japaneseLines : effectiveWikiMatch.romajiLines);
          const hasAnyJpForAlign =
            extractedLines.some((l) => /[\u3040-\u30ff\u4e00-\u9faf]/.test(l.text || '')) ||
            wikiPrimaryList.some((w) => /[\u3040-\u30ff\u4e00-\u9faf]/.test(w || ''));
          if (hasAnyJpForAlign) {
            const kuro = await getKuromojiTokenizer().catch(() => null);
            if (kuro) {
              const lineToReading = (raw: string) => {
                if (!raw || !/[\u3040-\u30ff\u4e00-\u9faf]/.test(raw)) return raw;
                const conv = convertJapaneseLineWithKuromoji(kuro, raw);
                return conv.romanization || conv.furigana || raw;
              };
              syncedReadings = extractedLines.map((l) => lineToReading(l.text || ''));
              wikiReadings = wikiPrimaryList.map((w, wIdx) => {
                if (!/[\u3040-\u30ff\u4e00-\u9faf]/.test(w || '')) return w;
                const existingRom = !isRomaji ? effectiveWikiMatch!.pairedJpToRomaji.get(wIdx) : '';
                return existingRom || lineToReading(w);
              });
            }
          }
        }
        const wikiAligned =
          extractedLines.length > 0
            ? alignSyncedTimingsToWikiLyrics(extractedLines, effectiveWikiMatch, isRomaji, {
                allowMoraCheckpointFallback: !hasVerifiedSyncedInput,
                syncedReadings,
                wikiReadings,
              })
            : null;

        if (wikiAligned && wikiAligned.length > 0) {
          // Synced timings exist (captions / LRCLIB): transfer exact vocal timestamps onto clean Hello! Project Wiki lyrics
          didAlignWikiToSynced = !plainLrcUsed;
          extractedLines = wikiAligned;
          sourceLabel = 'hellopro-wiki-match';
          console.log(
            `Aligned ${wikiAligned.length} lines from Hello! Project Lyrics Wiki ("${effectiveWikiMatch.title}") with synced timestamps in ${Date.now() - tStart}ms`
          );
        } else if (hasVerifiedSyncedInput) {
          // DP didn't meet confidence threshold to remap Wiki lines cleanly: preserve 100% of verified synced LRCLIB/Caption timestamps
          // and only enrich missing Romanization / Japanese / English translation from Wiki!
          extractedLines = extractedLines.map((line, idx) => {
            const comp = findComplementaryWikiReading(line.text, idx, extractedLines.length, effectiveWikiMatch!, isRomaji);
            return {
              ...line,
              romanization: line.romanization || comp.romanization || '',
              japaneseText: line.japaneseText || comp.japaneseText || '',
              translation: line.translation || comp.translation || '',
            };
          });
          console.log(
            `Preserved ${extractedLines.length} verified synced timestamps while enriching Wiki readings ("${effectiveWikiMatch.title}") in ${Date.now() - tStart}ms`
          );
        } else {
          // Serve authoritative Hello! Project Lyrics Wiki lines directly with mora-calibrated timings
          const wikiLines = isRomaji
            ? effectiveWikiMatch.romajiLines.length > 0
              ? effectiveWikiMatch.romajiLines
              : effectiveWikiMatch.japaneseLines
            : effectiveWikiMatch.japaneseLines.length > 0
              ? effectiveWikiMatch.japaneseLines
              : effectiveWikiMatch.romajiLines;

          if (wikiLines.length > 0) {
            const useWikiRomaji = isRomaji ? effectiveWikiMatch.romajiLines.length > 0 : effectiveWikiMatch.japaneseLines.length === 0;
            const wikiStanzaBreaks = useWikiRomaji
              ? effectiveWikiMatch.romajiStanzaBreaks
              : effectiveWikiMatch.japaneseStanzaBreaks;
            const wikiReadingHints = wikiLines.map((_, idx) =>
              useWikiRomaji ? wikiLines[idx] : effectiveWikiMatch!.pairedJpToRomaji.get(idx) || undefined
            );
            const distributed = distributePlainLyricsTimings(wikiLines.join('\n'), detectedDuration, {
              readingHints: wikiReadingHints,
              stanzaBreaks: wikiStanzaBreaks,
            });
            extractedLines = distributed.map((item, idx) => {
              const pairedRom = isRomaji
                ? effectiveWikiMatch!.romajiLines.length > 0
                  ? item.text
                  : ''
                : effectiveWikiMatch!.pairedJpToRomaji.get(idx) || '';
              const pairedJp = !isRomaji
                ? effectiveWikiMatch!.japaneseLines.length > 0
                  ? item.text
                  : ''
                : effectiveWikiMatch!.pairedRomajiToJp.get(idx) || '';
              const pairedEnMap = useWikiRomaji
                ? effectiveWikiMatch!.pairedRomajiToEnglish
                : effectiveWikiMatch!.pairedJpToEnglish;
              const pairedEn = pairedEnMap.has(idx)
                ? (pairedEnMap.get(idx) || '')
                : (effectiveWikiMatch!.englishLines[idx] || '');
              return {
                text: item.text,
                romanization: pairedRom,
                japaneseText: pairedJp,
                furigana: '',
                translation: pairedEn,
                startTime: item.startTime,
                endTime: item.endTime,
              };
            });
            didAlignWikiToSynced = false;
            sourceLabel = 'hellopro-wiki-match';
            console.log(
              `Loaded ${extractedLines.length} lines directly from Hello! Project Lyrics Wiki ("${effectiveWikiMatch.title}") in background No-AI pipeline (${Date.now() - tStart}ms)`
            );
          }
        }
      }
    };

    // ALWAYS run the detailed No-AI background pipeline first (unless pureAi was explicitly requested)
    if (extractedLines.length === 0 && !hasManualInput && !isPureAi) {
      await runNonAiCaptionAndLrcLookup(true);
    }

    if (!hasManualInput && !isPureAi && (extractedLines.length > 0 || normalizedMode === 'no-ai')) {
      await applyNoAiWikiAndRefFallback();
    }

    // Step 4B: Automatic YouTube description timestamp extraction & metadata description hint via youtubei/v1/next
    if (extractedLines.length === 0 && videoId) {
      try {
        const embRes = await fetch(`https://www.youtube.com/embed/${videoId}`, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          },
          signal: AbortSignal.timeout(3500),
        });
        if (embRes.ok) {
          const embHtml = await embRes.text();
          const apiKey = embHtml.match(/"INNERTUBE_API_KEY":"([^"]+)"/)?.[1];
          const visitorData = embHtml.match(/"visitorData":"([^"]+)"/)?.[1] || '';
          if (apiKey) {
            const nextRes = await fetch(`https://www.youtube.com/youtubei/v1/next?key=${apiKey}`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(visitorData ? { 'X-Goog-Visitor-Id': visitorData } : {}),
              },
              body: JSON.stringify({
                context: {
                  client: {
                    clientName: 'WEB',
                    clientVersion: '2.20241114.00.00',
                    visitorData,
                    hl: 'ja',
                    gl: 'JP',
                  },
                },
                videoId,
              }),
              signal: AbortSignal.timeout(4000),
            });
            if (nextRes.ok) {
              const nextJson = await nextRes.json().catch(() => null);
              if (nextJson) {
                const descSet = new Set<string>();
                const chapterMap = new Map<string, { text: string; startTime: number }>();
                const visited = new Set<any>();

                const walkNextTree = (node: any) => {
                  if (!node || typeof node !== 'object' || visited.has(node)) return;
                  visited.add(node);

                  if (typeof node.attributedDescription?.content === 'string') {
                    const c = node.attributedDescription.content.trim();
                    if (c) descSet.add(c);
                  } else if (typeof node.description?.simpleText === 'string') {
                    const c = node.description.simpleText.trim();
                    if (c) descSet.add(c);
                  }

                  if (node.macroMarkersListItemRenderer) {
                    const m = node.macroMarkersListItemRenderer;
                    const chTitle =
                      m?.title?.simpleText ||
                      (Array.isArray(m?.title?.runs) ? m.title.runs.map((r: any) => r.text || '').join('') : '');
                    const chTimeStr = m?.timeDescription?.simpleText || '';
                    const chSec = parseTimestampSec(chTimeStr);
                    if (chTitle && chSec !== null) {
                      const cleanChTitle = chTitle.trim();
                      const dedupKey = `${chSec}|${cleanChTitle.toLowerCase()}`;
                      if (!chapterMap.has(dedupKey)) {
                        chapterMap.set(dedupKey, { text: cleanChTitle, startTime: chSec });
                      }
                    }
                  }

                  if (Array.isArray(node)) {
                    for (const child of node) walkNextTree(child);
                  } else {
                    for (const val of Object.values(node)) {
                      if (val && typeof val === 'object') walkNextTree(val);
                    }
                  }
                };

                walkNextTree(nextJson);

                const desc = [...descSet].join('\n').trim();
                const chapterItems = [...chapterMap.values()];
                if (desc.length > 0) {
                  plainDescHint = desc.slice(0, 2500);
                  const parsedDescTs = parseManualYouTubeTranscriptText(desc);
                  if (parsedDescTs.length >= 2) {
                    sourceLabel = 'youtube-captions';
                    extractedLines = parsedDescTs.map((item) => ({
                      text: item.text,
                      startTime: item.startTime,
                      endTime: item.endTime || item.startTime + 3.5,
                    }));
                    console.log(`Extracted ${extractedLines.length} timestamped lines from YouTube description in ${Date.now() - tStart}ms`);
                  }
                }

                if (extractedLines.length === 0 && chapterItems.length >= 2) {
                  chapterItems.sort((a, b) => a.startTime - b.startTime);
                  sourceLabel = 'youtube-captions';
                  extractedLines = chapterItems.map((ch, idx) => {
                    const nxt = chapterItems[idx + 1];
                    const end = nxt && nxt.startTime > ch.startTime ? Number((nxt.startTime - 0.05).toFixed(2)) : Number((ch.startTime + 4.0).toFixed(2));
                    return { text: ch.text, startTime: ch.startTime, endTime: end };
                  });
                  console.log(`Extracted ${extractedLines.length} timestamped chapter lines from YouTube next API in ${Date.now() - tStart}ms`);
                }

                if (extractedLines.length > 0 && !hasManualInput) {
                  await applyNoAiWikiAndRefFallback();
                } else if (!hasManualInput && normalizedMode === 'no-ai' && extractedLines.length === 0) {
                  await applyNoAiWikiAndRefFallback();
                }
              }
            }
          }
        }
      } catch (descErr: any) {
        console.log('YouTube description transcript check skipped:', descErr?.message || descErr);
      }
    }

    // Determine whether background draft has real synced timestamps (vs plain mora-distributed estimates)
    const curSrcStr: string = sourceLabel;
    const hasSyncedAnchors =
      curSrcStr === 'youtube-captions' ||
      curSrcStr === 'manual-transcript' ||
      ((curSrcStr === 'youtube-synced-match' || curSrcStr === 'spotify-synced-match') && !plainLrcUsed) ||
      (curSrcStr === 'hellopro-wiki-match' && didAlignWikiToSynced);
    hasSyncedAnchorsFinal = hasSyncedAnchors;

    // Hybrid Step: If background No-AI succeeded (or manual anchors were paired with refineManualWithAi) AND user selected Transcript (AI)
    // (or auto mode with custom reference / plain draft), pass the prepared line draft + audio/video stream
    // to AI so it listens directly to the vocals and details exact word-by-word ("ws", "we") timings!
    if (extractedLines.length > 0 && normalizedMode !== 'no-ai' && (!hasManualInput || shouldRefineManualWithAi)) {
      const shouldRunAiWordDetail = normalizedMode === 'ai' || (normalizedMode === 'auto' && !hasSyncedAnchors);
      if (shouldRunAiWordDetail) {
        const preserveExactLineText =
          hasUserReferenceLines ||
          Boolean(
            effectiveWikiMatch &&
              ((sourceLabel as string) === 'hellopro-wiki-match' || (hasReferenceLines && !hasUserReferenceLines))
          );
        const extractedAudio = await ytAudioPromise;
        if (extractedAudio?.durationSec && extractedAudio.durationSec > 0 && detectedDuration === 0) {
          detectedDuration = extractedAudio.durationSec;
        }
        console.log(
          `Running Hybrid AI Word-Detail pass on ${extractedLines.length} No-AI background lines (source=${sourceLabel}, synced=${hasSyncedAnchors}, audioReady=${Boolean(extractedAudio)})...`
        );
        const aiWordRes = await refineNoAiDraftWithAi(extractedLines, {
          songTitle: metaTitle,
          artist: metaArtist,
          duration: detectedDuration,
          isRomaji,
          sourceLabel,
          hasSyncedAnchors,
          preserveExactLineText,
          audioData: extractedAudio,
          fallbackFileUri: !extractedAudio && videoId ? canonicalUrl : undefined,
        });
        if (aiWordRes.refinedByAi) {
          extractedLines = aiWordRes.lines;
          aiWordDetailed = true;
          audioWordTranscribed = Boolean(aiWordRes.usedAudio);
          hybridNoAiFirst = true;
          aiWordDetailModel = aiWordRes.refinedModel || '';
        } else {
          // Even if lightweight AI polish is busy (503/quota), the detailed No-AI background draft completes cleanly
          fallbackFromAiError = true;
          fallbackReason = aiWordRes.quotaHit ? 'ai-quota' : 'ai-503';
        }
      }
    }

    if (extractedLines.length === 0 && normalizedMode === 'no-ai') {
      const noAiCd = buildExtractorCooldownPayload({
        primarySkipped: primaryExtractorSkipped,
        secondarySkipped: secondaryExtractorSkipped,
        primaryTriggered: primaryExtractorTriggered,
        secondaryTriggered: secondaryExtractorTriggered,
        justExhaustedLastCall: extractorJustExhaustedLastCall,
        needsInput: true,
      });
      return res.status(200).json({
        success: false,
        needsTranscriptInput: true,
        provider: spotifyTrackId ? 'spotify' : 'youtube',
        videoId,
        spotifyTrackId: spotifyTrackId || '',
        title: metaTitle || rawOembedTitle || '',
        artist: metaArtist || '',
        duration: detectedDuration,
        availableCaptions: availableCaptionLabels,
        ...(noAiCd ? { extractorCooldown: noAiCd } : {}),
        error: spotifyTrackId
          ? 'Could not find downloadable synced lyrics/captions for this Spotify track without AI. Click "Transcript (AI)" above, paste timestamped lyrics below, or import a .VTT / .SRT / .LRC / .TXT file.'
          : 'YouTube does not expose downloadable captions/synced lyrics for this video without AI. Click "Transcript (AI)" above, paste YouTube / 3rd-party transcript timestamps, or import a .VTT / .SRT / .TXT file.',
      });
    }

    if (extractedLines.length === 0) {
      if (!videoId && !spotifyMeta?.audioPreviewUrl) {
        return res.status(200).json({
          success: false,
          needsTranscriptInput: true,
          provider: 'spotify',
          videoId: '',
          spotifyTrackId: spotifyTrackId || '',
          title: metaTitle || '',
          artist: metaArtist || '',
          duration: detectedDuration,
          availableCaptions: [],
          error: 'Could not locate full-length audio stream for AI transcription of this Spotify track, and no captions, LRCLIB, or Wiki lyrics were found. Paste timestamped lyrics or import a .VTT / .SRT / .LRC / .TXT file.',
        });
      }
      if (extractedLines.length === 0 && (videoId || spotifyMeta?.audioPreviewUrl)) {
      // Ensure Hello! Project Lyrics Wiki lookup is resolved cleanly (8s wait, matching No-AI) as primary reference for Link AI
      if (!effectiveWikiMatch) {
        effectiveWikiMatch = await Promise.race([
          helloProWikiPromise,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
        ]);
      }
      if (effectiveWikiMatch) {
        if (!metaTitle || metaTitle.startsWith('YouTube') || metaTitle.startsWith('Spotify')) {
          metaTitle = effectiveWikiMatch.title;
        }
        if (!metaArtist || /youtube artist|spotify artist/i.test(metaArtist)) {
          metaArtist = effectiveWikiMatch.artist;
        }
        // Only auto-use wiki lines as AI reference when the user didn't supply custom reference lines
        if (referenceLines.length === 0) {
          const autoWikiRef = isRomaji
            ? effectiveWikiMatch.romajiLines.length > 0
              ? effectiveWikiMatch.romajiLines
              : effectiveWikiMatch.japaneseLines
            : effectiveWikiMatch.japaneseLines.length > 0
              ? effectiveWikiMatch.japaneseLines
              : effectiveWikiMatch.romajiLines;
          if (autoWikiRef.length > 0) {
            referenceLines = autoWikiRef;
            hasReferenceLines = true;
          }
        }
      }

      // Step 5: Audio-only extraction first; if YouTube blocks server IP with LOGIN_REQUIRED, fall back seamlessly
      // to Spotify preview audio or Gemini direct URL processing so links continue working reliably.
      let extractedAudio: ExtractedYouTubeAudio | null = videoId
        ? ((await ytAudioPromise) || (await extractYouTubeAudioOnly(videoId, detectedDuration).catch(() => null)))
        : null;
      if (extractedAudio?.durationSec && extractedAudio.durationSec > 0 && detectedDuration === 0) {
        detectedDuration = extractedAudio.durationSec;
      }

      if (!extractedAudio && spotifyMeta?.audioPreviewUrl && !videoId) {
        try {
          const spPrevRes = await fetch(spotifyMeta.audioPreviewUrl, { signal: AbortSignal.timeout(8000) });
          if (spPrevRes.ok) {
            const ab = await spPrevRes.arrayBuffer();
            if (ab.byteLength > 0 && ab.byteLength <= 10 * 1024 * 1024) {
              extractedAudio = {
                base64: Buffer.from(ab).toString('base64'),
                mimeType: 'audio/mp3',
                durationSec: detectedDuration || 30,
              };
            }
          }
        } catch {
          // ignore preview fetch error
        }
      }

      if (!extractedAudio && !videoId) {
        return res.status(200).json({
          success: false,
          needsTranscriptInput: true,
          provider: 'spotify',
          videoId: '',
          spotifyTrackId: spotifyTrackId || '',
          title: metaTitle || rawOembedTitle || '',
          artist: metaArtist || '',
          duration: detectedDuration,
          availableCaptions: availableCaptionLabels,
          error:
            'Could not extract audio-only stream for this link, and no captions, LRCLIB, or Wiki lyrics were found. Fill Reference Lyrics so timing can be built automatically, or paste/import a .VTT / .SRT / .LRC / .TXT file below.',
        });
      }

      const usingAudioOnlyPart = Boolean(extractedAudio);
      sourceLabel = spotifyTrackId ? 'spotify-ai' : usingAudioOnlyPart ? 'youtube-audio-ai' : 'youtube-video-ai';

      const songLabel = `${metaTitle || rawOembedTitle || videoId}${metaArtist ? ` by ${metaArtist}` : ''}`;
      const targetDurationHint = detectedDuration > 0 ? detectedDuration : 300;
      const ytAudioPrompt = hasReferenceLines
        ? `Align vocal startTime and endTime (decimal seconds within 0..${targetDurationHint}s) for "${songLabel}" against these ${referenceLines.length} numbered lines [0]..[${referenceLines.length - 1}] in exact order:
${referenceLines.map((rl, idx) => `[${idx}] ${rl}`).join('\n')}`
        : `Transcribe EVERY sung phrase of "${songLabel}" (0..${targetDurationHint}s) in order (${isRomaji ? 'Hepburn Romaji, keep English verbatim' : 'Japanese Kanji/Kana, keep English verbatim'}). Short 1-4.5s lines with startTime and endTime.${plainDescHint ? `\nContext:\n${plainDescHint.slice(0, 400)}` : ''}`;

      // When AI Pass 2 runs right after, omit redundant wordStarts from Step 5 schema to cut output tokens by ~70%
      const includeStep5WordStarts = normalizedMode !== 'ai' && !hasReferenceLines;
      const ytSchema = hasReferenceLines
        ? {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              artist: { type: Type.STRING },
              duration: { type: Type.NUMBER },
              lines: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    i: { type: Type.INTEGER },
                    startTime: { type: Type.NUMBER },
                    endTime: { type: Type.NUMBER },
                  },
                  required: ['i', 'startTime', 'endTime'],
                },
              },
            },
            required: ['lines'],
          }
        : {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              artist: { type: Type.STRING },
              duration: { type: Type.NUMBER },
              lines: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    text: { type: Type.STRING },
                    startTime: { type: Type.NUMBER },
                    endTime: { type: Type.NUMBER },
                    ...(includeStep5WordStarts
                      ? {
                          wordStarts: {
                            type: Type.ARRAY,
                            items: { type: Type.NUMBER },
                          },
                        }
                      : {}),
                  },
                  required: includeStep5WordStarts ? ['text', 'startTime', 'endTime', 'wordStarts'] : ['text', 'startTime', 'endTime'],
                },
              },
            },
            required: ['lines'],
          };

      const step5Models: Array<{
        model: string;
        thinking?: ThinkingLevel;
        timeoutMs: number;
      }> = hasReferenceLines
        ? [
            { model: 'gemini-3.1-flash-lite', thinking: ThinkingLevel.MINIMAL, timeoutMs: 30000 },
            { model: 'gemini-4-hydrogen', thinking: ThinkingLevel.LOW, timeoutMs: 40000 },
          ]
        : [
            { model: 'gemini-4-hydrogen', thinking: ThinkingLevel.LOW, timeoutMs: 40000 },
            { model: 'gemini-3.1-flash-lite', thinking: ThinkingLevel.LOW, timeoutMs: 30000 },
          ];

      let ytParsed: any = null;
      let ytStep5Model = '';
      let quotaHit = false;
      let overload503Hit = false;
      let lastAiError = '';
      const step5Start = Date.now();
      const mediaPart: any = extractedAudio
        ? {
            inlineData: {
              mimeType: extractedAudio.mimeType,
              data: extractedAudio.base64,
            },
          }
        : {
            fileData: {
              fileUri: canonicalUrl,
              mimeType: 'video/mp4',
            },
            videoMetadata: {
              fps: 0.05,
            },
          };

      const systemPromptStep5 = hasReferenceLines
        ? `Vocal line synchronizer. Align [0]..[${referenceLines.length - 1}] 1:1 to exact vocal startTime and endTime (seconds). Output JSON.`
        : `Vocal lyric transcriber. Transcribe full track in ${isRomaji ? 'Romaji' : 'Japanese Kanji/Kana'} (keep English verbatim) with vocal startTime and endTime. Output JSON.`;

      for (const cfgEntry of step5Models) {
        if (Date.now() - step5Start > 75000) break;
        try {
          console.log(
            `No-AI captions unavailable; transcribing via ${usingAudioOnlyPart ? 'extracted audio-only stream' : 'Gemini link fallback'} (${cfgEntry.model}) for ${videoId || spotifyTrackId} (${Date.now() - tStart}ms elapsed)...`
          );
          const genConfig: any = {
            systemInstruction: systemPromptStep5,
            responseMimeType: 'application/json',
            responseSchema: ytSchema,
          };
          if (cfgEntry.thinking) {
            genConfig.thinkingConfig = { thinkingLevel: cfgEntry.thinking };
          }

          const ytRes = await withTimeout(
            ai.models.generateContent({
              model: cfgEntry.model,
              contents: { parts: [mediaPart, { text: ytAudioPrompt }] },
              config: genConfig,
            }),
            cfgEntry.timeoutMs,
            `${usingAudioOnlyPart ? 'YouTube audio-only extraction' : 'YouTube link extraction'} (${cfgEntry.model})`
          );

          if (ytRes.text) {
            const candidate = parseModelJson(ytRes.text);
            if (candidate && Array.isArray(candidate.lines) && candidate.lines.length >= 2) {
              if (hasReferenceLines) {
                candidate.lines = candidate.lines.map((row: any, rIdx: number) => {
                  const refIdx = typeof row?.i === 'number' && row.i >= 0 && row.i < referenceLines.length ? row.i : Math.min(rIdx, referenceLines.length - 1);
                  return {
                    text: referenceLines[refIdx],
                    startTime: row.startTime,
                    endTime: row.endTime,
                  };
                });
              }
              ytParsed = candidate;
              ytStep5Model = cfgEntry.model;
              hasSyncedAnchorsFinal = true;
              if (usingAudioOnlyPart || Boolean(videoId)) audioWordTranscribed = true;
              console.log(`Extracted ${candidate.lines.length} transcript lines via ${cfgEntry.model} (audioOnly=${usingAudioOnlyPart}) in ${Date.now() - tStart}ms`);
              break;
            }
            lastAiError = `${cfgEntry.model}: returned ${Array.isArray(candidate?.lines) ? candidate.lines.length : 0} lines`;
          } else {
            lastAiError = `${cfgEntry.model}: empty response text`;
          }
        } catch (err: any) {
          const cleanErr = extractCleanAiErrorMessage(err);
          lastAiError = `${cfgEntry.model}: ${cleanErr}`;
          console.log(`Step 5 link transcription (${cfgEntry.model}) skipped cleanly:`, err?.message || err);

          if (isFatalApiError(err)) {
            return res.status(403).json({
              error: cleanErr || 'API authentication or permission error.',
            });
          }
          if (isHighDemand503Error(err)) overload503Hit = true;
          if (isQuotaError(err)) {
            quotaHit = true;
            break;
          }
        }
      }

      if (!ytParsed && extractedLines.length === 0) {
        const aiFailCd = buildExtractorCooldownPayload({
          primarySkipped: primaryExtractorSkipped,
          secondarySkipped: secondaryExtractorSkipped,
          primaryTriggered: primaryExtractorTriggered,
          secondaryTriggered: secondaryExtractorTriggered,
          justExhaustedLastCall: extractorJustExhaustedLastCall,
          needsInput: true,
        });
        return res.status(200).json({
          success: false,
          needsTranscriptInput: true,
          videoId,
          title: metaTitle || rawOembedTitle || '',
          artist: metaArtist || '',
          duration: detectedDuration,
          availableCaptions: availableCaptionLabels,
          ...(aiFailCd ? { extractorCooldown: aiFailCd } : {}),
          error: overload503Hit
            ? 'Gemini AI transcription servers are temporarily experiencing high demand (503), and No-AI lookup could not find YouTube captions, LRCLIB lyrics, or a Hello! Project Wiki match for this song. Fill Reference Lyrics so timing & AI word detail can be built automatically, or paste/import a .VTT / .SRT / .LRC / .TXT file below.'
            : quotaHit
              ? 'AI quota limit reached right now and No-AI lookup found no captions, LRCLIB lyrics, or Wiki match. Fill Reference Lyrics or paste/import a .VTT / .SRT / .LRC / .TXT file below.'
              : `No YouTube captions, LRCLIB, or Wiki lyrics were found and AI transcription could not finish${lastAiError ? ` (${lastAiError})` : ''}. Fill Reference Lyrics so timing can be built automatically, or paste/import a .VTT / .SRT / .LRC / .TXT file below.`,
        });
      }

      if (ytParsed) {
        if (ytParsed.title && !metaTitle) metaTitle = String(ytParsed.title).trim();
        if (ytParsed.artist && !metaArtist) metaArtist = String(ytParsed.artist).trim();
        if (!detectedDuration && typeof ytParsed.duration === 'number' && ytParsed.duration > 0) {
          detectedDuration = ytParsed.duration;
        }

        // Second-chance Hello! Project Wiki lookup using AI-extracted lines if initial title/uploader lookup missed
        if (!effectiveWikiMatch && Array.isArray(ytParsed.lines) && ytParsed.lines.length >= 2) {
          const aiSample = ytParsed.lines
            .map((l: any) => String(l?.text || '').trim())
            .filter((t: string) => t.length >= 4 && !/^[♪♫\-\s]+$/.test(t))
            .slice(0, 5)
            .join('\n');
          if (aiSample) {
            effectiveWikiMatch = await Promise.race([
              searchAndFetchHelloProLyrics({
                title: metaTitle,
                artist: metaArtist,
                rawQuery: rawOembedTitle,
                spotifyTrackId: spotifyTrackId || undefined,
                referenceSample: aiSample,
              }).catch(() => null),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 6500)),
            ]);
            if (effectiveWikiMatch && !hasUserReferenceLines) {
              const autoWikiRef = isRomaji
                ? effectiveWikiMatch.romajiLines.length > 0
                  ? effectiveWikiMatch.romajiLines
                  : effectiveWikiMatch.japaneseLines
                : effectiveWikiMatch.japaneseLines.length > 0
                  ? effectiveWikiMatch.japaneseLines
                  : effectiveWikiMatch.romajiLines;
              if (autoWikiRef.length > 0) {
                referenceLines = autoWikiRef;
                hasReferenceLines = true;
              }
            }
          }
        }

        const normalizedYtLines = ytParsed.lines.map((l: any) => {
          const lineStart = Number(l.startTime) || 0;
          const lineEnd = Math.max(lineStart + 0.25, Number(l.endTime) || lineStart + 3.0);
          let words = Array.isArray(l.words) ? l.words : undefined;
          if ((!words || words.length === 0) && Array.isArray(l.wordStarts) && l.wordStarts.length >= 2) {
            const tokens = tokenizeLineForWords(String(l.text || ''), isRomaji);
            const ws = l.wordStarts.map((v: any) => Number(v)).filter((v: number) => Number.isFinite(v));
            if (ws.length >= 2) {
              const built: any[] = [];
              for (let k = 0; k < ws.length; k++) {
                const s = ws[k];
                const e = k < ws.length - 1 ? Math.max(s + 0.04, ws[k + 1]) : Math.max(s + 0.06, lineEnd);
                const tokText = tokens.length > 0 ? tokens[Math.min(k, tokens.length - 1)] : 'a';
                built.push({ text: tokText, startTime: s, endTime: e });
              }
              words = built;
            }
          }
          return {
            ...l,
            startTime: lineStart,
            endTime: lineEnd,
            ...(words ? { words } : {}),
          };
        });

        const alignedYtLines = hasReferenceLines
          ? alignAiLinesToExactReference(normalizedYtLines, referenceLines, isRomaji, detectedDuration)
          : normalizedYtLines;

        extractedLines = alignedYtLines.map((l: any, lIdx: number) => {
          const raw = String(l.text || '').trim();
          const hasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(raw);
          const refRaw = hasReferenceLines ? (referenceLines[lIdx] || '') : '';
          const refHasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(refRaw);
          const wikiCompanion = effectiveWikiMatch
            ? findComplementaryWikiReading(raw, lIdx, alignedYtLines.length, effectiveWikiMatch, isRomaji)
            : {};
          return {
            text: raw,
            romanization: hasJp
              ? wikiCompanion.romanization || (refRaw && !refHasJp ? refRaw : '')
              : wikiCompanion.romanization || raw,
            japaneseText: hasJp
              ? raw
              : wikiCompanion.japaneseText || (refRaw && refHasJp ? refRaw : ''),
            furigana: '',
            translation: wikiCompanion.translation || l.translation || '',
            startTime: Number(l.startTime) || 0,
            endTime: Number(l.endTime) || (Number(l.startTime) || 0) + 3.0,
            words: Array.isArray(l.words) ? l.words : undefined,
          };
        });

        // Pass 2 Surgical Word-Detail Pass on Step 5 lines using parallel ~26-line chunks with explicit word onset/offset (ws, we)
        if (normalizedMode === 'ai' && extractedLines.length >= 2 && (extractedAudio || videoId)) {
          const pass2YtRes = await refineNoAiDraftWithAi(extractedLines, {
            songTitle: metaTitle,
            artist: metaArtist,
            duration: detectedDuration,
            isRomaji,
            sourceLabel,
            hasSyncedAnchors: true,
            preserveExactLineText: true,
            audioData: extractedAudio,
            fallbackFileUri: !extractedAudio && videoId ? canonicalUrl : undefined,
          });
          if (pass2YtRes.refinedByAi) {
            extractedLines = pass2YtRes.lines;
            aiWordDetailed = true;
            audioWordTranscribed = Boolean(pass2YtRes.usedAudio) || usingAudioOnlyPart || Boolean(videoId);
            aiWordDetailModel = pass2YtRes.refinedModel || ytStep5Model || '';
          } else if (ytStep5Model) {
            aiWordDetailModel = ytStep5Model;
          }
        } else if (ytStep5Model) {
          aiWordDetailModel = ytStep5Model;
        }
      }
      }

      // Final fallback when Step 5 AI could not run/complete (e.g. AI error/quota) — fall back cleanly to Wiki/Reference plain draft
      if (extractedLines.length === 0 && !hasManualInput) {
        await applyNoAiWikiAndRefFallback();
        if (extractedLines.length > 0) {
          fallbackFromAiError = true;
          hasSyncedAnchorsFinal = false;
        }
      }
    }

    // Step 6: Script normalization (Romaji <-> Japanese + Furigana) with fast single-pass AI + offline safety fallback
    // Step 6: Script normalization (Romaji <-> Japanese + Furigana)
    // - AI mode: uses Gemini batch conversion with deterministic kuromoji fallback
    // - No-AI mode: uses non-AI translation (for non-Japanese transcripts) + deterministic kuromoji + wanakana transliteration (zero Gemini calls)
    if (extractedLines.length > 0) {
      const needsConversion = extractedLines.some((l) => {
        const hasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(l.text);
        if (normalizedMode === 'no-ai') {
          return !l.romanization || !l.japaneseText || hasJp || isLikelyEnglishText(l.text);
        }
        if (isRomaji) return hasJp;
        return !hasJp || !l.romanization || !l.furigana;
      });

      if (needsConversion) {
        const allInputsHaveJp = extractedLines.every((l) => /[\u3040-\u30ff\u4e00-\u9faf]/.test(l.text));
        const wikiAlreadyExact =
          Boolean(effectiveWikiMatch) &&
          ((sourceLabel as string) === 'hellopro-wiki-match' || (hasReferenceLines && !hasUserReferenceLines));

        if (normalizedMode !== 'no-ai' && !wikiAlreadyExact && !fallbackFromAiError && !aiRefinedFromFallback && !aiWordDetailed && !allInputsHaveJp) {
        try {
          // Single-pass up to 85 lines keeps request count minimal and latency fast (~4-10s)
          const CHUNK_SIZE = extractedLines.length <= 85 ? extractedLines.length : 55;
          const convMap = new Map<number, { romaji: string; japaneseText: string; furigana: string }>();

          const convSchema = allInputsHaveJp
            ? {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    i: { type: Type.INTEGER },
                    r: { type: Type.STRING, description: 'Clean Hepburn Romaji' },
                    f: { type: Type.STRING, description: 'Hiragana reading if Kanji, else empty string' },
                  },
                  required: ['i', 'r'],
                },
              }
            : {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    i: { type: Type.INTEGER },
                    r: { type: Type.STRING, description: 'Clean Hepburn Romaji' },
                    j: { type: Type.STRING, description: 'Authentic Japanese Kanji/Kana' },
                    f: { type: Type.STRING, description: 'Hiragana reading if Kanji, else empty string' },
                  },
                  required: ['i', 'r', 'j'],
                },
              };

          for (let startIdx = 0; startIdx < extractedLines.length; startIdx += CHUNK_SIZE) {
            const chunk = extractedLines
              .slice(startIdx, startIdx + CHUNK_SIZE)
              .map((l, offset) => ({ i: startIdx + offset, text: l.text }));

            const convPrompt = allInputsHaveJp
              ? `Convert each Japanese line into natural Hepburn Romaji ("r") with spaces between words, and optional Hiragana reading ("f") if line has Kanji. Keep genuine English words verbatim. Preserve exact "i" indices (${chunk.length} items):
${JSON.stringify(chunk)}`
              : `Convert each line into natural Hepburn Romaji ("r") AND authentic Japanese Kanji/Kana ("j") + optional Hiragana reading ("f"). Keep genuine English phrases verbatim in both "r" and "j" with f="". Preserve exact "i" indices (${chunk.length} items):
${JSON.stringify(chunk)}`;

            // If target is already nihongo and inputs already have Japanese, try fast single model with short timeout (instant offline fallback handles readings)
            const convModels: Array<{ model: string; thinking: ThinkingLevel; timeoutMs: number }> =
              !isRomaji && allInputsHaveJp
                ? [{ model: 'gemini-3.1-flash-lite', thinking: ThinkingLevel.MINIMAL, timeoutMs: 9000 }]
                : [
                    { model: 'gemini-3.1-flash-lite', thinking: ThinkingLevel.MINIMAL, timeoutMs: 14000 },
                    { model: 'gemini-4-hydrogen', thinking: ThinkingLevel.LOW, timeoutMs: 15000 },
                  ];

            let step6QuotaHit = false;
            for (const cfgEntry of convModels) {
              if (step6QuotaHit) break;
              let convSuccess = false;
              for (let attempt = 1; attempt <= 2; attempt++) {
                try {
                  const resConv = await withTimeout(
                    ai.models.generateContent({
                      model: cfgEntry.model,
                      contents: convPrompt,
                      config: {
                        systemInstruction:
                          'Expert Japanese lyric transliterator. Convert every item 1:1 preserving exact "i" indices. Output strictly valid JSON.',
                        responseMimeType: 'application/json',
                        responseSchema: convSchema,
                        thinkingConfig: { thinkingLevel: cfgEntry.thinking },
                      },
                    }),
                    cfgEntry.timeoutMs,
                    `Reading conversion (${cfgEntry.model})`
                  );
                  if (resConv.text) {
                    const parsedChunk = parseModelJson<Array<{ i: number; r?: string; j?: string; f?: string }>>(resConv.text);
                    if (Array.isArray(parsedChunk) && parsedChunk.length > 0) {
                      for (const c of parsedChunk) {
                        if (typeof c?.i === 'number') {
                          const orig = extractedLines[c.i]?.text || '';
                          convMap.set(c.i, {
                            romaji: (c.r || '').trim(),
                            japaneseText: (c.j || (/[\u3040-\u30ff\u4e00-\u9faf]/.test(orig) ? orig : '')).trim(),
                            furigana: (c.f || '').trim(),
                          });
                        }
                      }
                      convSuccess = true;
                      break;
                    }
                  }
                } catch (e: any) {
                  console.warn(`Step 6 conversion (${cfgEntry.model} attempt ${attempt}) skipped:`, e?.message || e);
                  if (isFatalApiError(e) || isQuotaError(e)) {
                    step6QuotaHit = true;
                    break;
                  }
                  if (attempt === 1 && isTransientAiError(e) && !isTimeoutError(e)) {
                    await sleep(750);
                    continue;
                  }
                  break;
                }
              }
              if (convSuccess || step6QuotaHit) break;
            }
            if (step6QuotaHit) break;
          }

          if (convMap.size > 0) {
            const refHasAnyJp = hasReferenceLines && referenceLines.some((rl) => /[\u3040-\u30ff\u4e00-\u9faf]/.test(rl));
            const keepExactRefInStep6 = hasReferenceLines && (isRomaji ? !refHasAnyJp : refHasAnyJp);
            extractedLines = extractedLines.map((l, idx) => {
              const c = convMap.get(idx);
              if (!c) return l;
              const romajiStr = (c.romaji || '').trim();
              const jpStr = (c.japaneseText || '').trim();
              const exactRefLine = keepExactRefInStep6 ? (referenceLines[idx] || l.text) : '';
              return {
                ...l,
                text: exactRefLine || (isRomaji ? (romajiStr || l.text) : (jpStr || l.text)),
                romanization: (isRomaji && exactRefLine) ? exactRefLine : (romajiStr || l.romanization || ''),
                japaneseText: (!isRomaji && exactRefLine) ? exactRefLine : (jpStr || l.japaneseText || ''),
                furigana: (c.furigana || '').trim() || l.furigana || '',
              };
            });
          }
        } catch (step6Err: any) {
          console.warn('Step 6 batch conversion error:', step6Err?.message || step6Err);
        }
        } else {
          // Non-AI path: preserve pure English lines verbatim ONLY when no companion Japanese text exists
          extractedLines = extractedLines.map((l) => {
            const raw = (l.text || '').trim();
            const hasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(raw);
            const existingHasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(l.japaneseText || '');
            if (!hasJp && !existingHasJp && (isLikelyEnglishText(raw) || PURE_VOCAL_CHANT_REGEX.test(raw))) {
              return {
                ...l,
                romanization: raw,
                japaneseText: raw,
                furigana: '',
              };
            }
            return l;
          });
        }

        // Deterministic morphological Japanese <-> Romaji + Furigana converter (kuromoji + wanakana)
        const needsKuromoji = extractedLines.some((l) => {
          const jpCandidate = l.japaneseText || (/[\u3040-\u30ff\u4e00-\u9faf]/.test(l.text || '') ? l.text : '');
          const romHasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(l.romanization || '');
          return Boolean(jpCandidate) && (!l.romanization || romHasJp || !l.furigana || !Array.isArray(l.words) || l.words.length === 0);
        });
        const tokenizer = needsKuromoji ? await getKuromojiTokenizer() : null;

        extractedLines = extractedLines.map((l) => {
          const lineHasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(l.text || '');
          const jpSource = (l.japaneseText && /[\u3040-\u30ff\u4e00-\u9faf]/.test(l.japaneseText))
            ? l.japaneseText
            : lineHasJp
              ? l.text
              : '';
          const romHasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(l.romanization || '');

          // 1) Pure English lines & pure vocal chants (e.g. "WOW WOW", "I love you") stay verbatim in English
          const lineLooksEnglish =
            !lineHasJp && isLikelyEnglishText(l.text || '', jpSource || undefined);

          if (!jpSource && l.text && (lineLooksEnglish || PURE_VOCAL_CHANT_REGEX.test(l.text.trim()))) {
            return {
              ...l,
              romanization: l.romanization || l.text,
              japaneseText: l.japaneseText || l.text,
              furigana: '',
            };
          }

          // 2) Any line with Japanese text -> kuromoji Romaji + Furigana + Word tokens (ASCII English words kept verbatim)
          if (jpSource) {
            const hasKuroWords =
              Array.isArray(l.words) &&
              l.words.length > 0 &&
              l.words.every((w: any) => Boolean(w?.romanization) && Boolean(w?.japaneseText));
            const needConv =
              !l.romanization ||
              romHasJp ||
              (isRomaji && /[\u3040-\u30ff\u4e00-\u9faf]/.test(l.text || '')) ||
              (!isRomaji && l.text !== jpSource) ||
              !l.furigana ||
              !hasKuroWords;

            if (needConv) {
              const conv = convertJapaneseLineWithKuromoji(tokenizer, jpSource);
              const isWikiMatched =
                (sourceLabel as string) === 'hellopro-wiki-match' ||
                Boolean(effectiveWikiMatch && hasReferenceLines && !hasUserReferenceLines);
              const finalRom = (!l.romanization || romHasJp) ? conv.romanization : l.romanization;
              const finalJap = (isWikiMatched && /[\u3040-\u30ff\u4e00-\u9faf]/.test(l.japaneseText || l.text || ''))
                ? (l.japaneseText || l.text)
                : conv.japaneseText;
              const finalHasKanji = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(finalJap);
              const finalFuri = finalHasKanji ? (l.furigana || conv.furigana) : '';
              const hasTimedWords =
                Array.isArray(l.words) &&
                l.words.length > 0 &&
                l.words.every((w) => typeof w.startTime === 'number' && typeof w.endTime === 'number' && w.endTime > w.startTime);

              let proportionalWords = l.words;
              if (conv.words.length > 0) {
                const lineS = l.startTime || 0;
                const lineE = Math.max(lineS + 0.15, l.endTime || lineS + 3);
                if (!isRomaji || lineHasJp) {
                  const tokensList = conv.words.map((w) => isRomaji ? w.romanization : w.japaneseText);
                  const hintsList = conv.words.map((w) => w.furigana || w.romanization);
                  const kuroEnFlags = conv.words.map(
                    (w) => !/[\u3040-\u30ff\u4e00-\u9faf]/.test(w.japaneseText || w.text) && isLikelyEnglishText(w.text)
                  );
                  const remappedKuro = hasTimedWords
                    ? remapAiWordsToTargetTokens(l.words, tokensList, lineS, lineE, hintsList)
                    : undefined;
                  const distWords = remappedKuro || distributeMoraWordTimings(tokensList, lineS, lineE, hintsList, kuroEnFlags);
                  proportionalWords = conv.words.map((w, wIdx) => ({
                    text: isRomaji ? w.romanization : w.japaneseText,
                    romanization: w.romanization,
                    japaneseText: w.japaneseText,
                    furigana: w.furigana,
                    startTime: distWords[wIdx]?.startTime ?? lineS,
                    endTime: distWords[wIdx]?.endTime ?? lineE,
                  }));
                } else {
                  // Romaji line paired with Wiki/companion Japanese: enrich Romaji tokens with exact Kuromoji Kanji/Furigana & mora reading hints!
                  const romBase = isWikiMatched ? (l.romanization || l.text) : (finalRom || l.text);
                  const romTokens = tokenizeLineForWords(romBase, true);
                  if (romTokens.length > 0) {
                    const romEnFlags = classifyLineTokensEnglishVsRomaji(romTokens, jpSource);
                    const mappedMeta = alignRomajiTokensToJapaneseWithKuromoji(
                      tokenizer,
                      romTokens,
                      jpSource,
                      romEnFlags,
                      conv.words
                    );
                    const romHints = mappedMeta.map((m) => m.hint);
                    const remappedRom = hasTimedWords
                      ? remapAiWordsToTargetTokens(l.words, romTokens, lineS, lineE, romHints)
                      : undefined;
                    const distRom = remappedRom || distributeMoraWordTimings(romTokens, lineS, lineE, romHints, romEnFlags);
                    proportionalWords = romTokens.map((rTok, rIdx) => ({
                      text: rTok,
                      romanization: rTok,
                      japaneseText: mappedMeta[rIdx].japaneseText,
                      furigana: mappedMeta[rIdx].furigana,
                      startTime: distRom[rIdx]?.startTime ?? lineS,
                      endTime: distRom[rIdx]?.endTime ?? lineE,
                    }));
                  }
                }
              }

              return {
                ...l,
                text: isWikiMatched
                  ? (isRomaji ? (l.romanization || finalRom || l.text) : (finalJap || l.text))
                  : (isRomaji ? (finalRom || l.text) : finalJap),
                romanization: finalRom || l.romanization || '',
                japaneseText: finalJap,
                furigana: finalFuri,
                words: proportionalWords,
              };
            }
          }

          // 3) Pure/mixed Romaji input (preserve genuine English tokens verbatim while converting Japanese tokens)
          if (!lineHasJp && l.text) {
            if (lineLooksEnglish) {
              return {
                ...l,
                romanization: l.romanization || l.text,
                japaneseText: l.japaneseText || l.text,
                furigana: '',
              };
            }
            const tokens = l.text.split(/\s+/).filter(Boolean);
            const tokenIsEn = classifyLineTokensEnglishVsRomaji(tokens);
            const converted = tokens.map((tok, tIdx) =>
              offlineTranslateWord(tok, true, Boolean(tokenIsEn[tIdx]))
            );
            const jpLine = joinJapaneseTokensSmart(converted.map((c) => c.japaneseText || c.main));
            const furiLine = converted.map((c) => c.furigana || '').filter(Boolean).join(' ').trim();
            return {
              ...l,
              text: isRomaji ? (l.romanization || l.text) : (jpLine || l.text),
              romanization: l.romanization || l.text,
              japaneseText: jpLine || l.japaneseText || '',
              furigana: l.furigana || furiLine,
            };
          }

          return l;
        });
      }
    }

    // Step 6: Build calibrated KaraokeProject payload with sequential non-overlapping lines & word tokens
    extractedLines = extractedLines
      .filter((l) => l.text && l.text.trim().length > 0)
      .sort((a, b) => (a.startTime || 0) - (b.startTime || 0));

    if (!effectiveWikiMatch) {
      effectiveWikiMatch = await Promise.race([
        helloProWikiPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
      ]);
    }

    const nowTs = Date.now();
    let prevEnd = 0;
    const formattedLines: any[] = [];

    for (let idx = 0; idx < extractedLines.length; idx++) {
      const line = extractedLines[idx];
      const lineId = `yt-line-${idx}-${nowTs + idx}`;
      const rawText = (line.text || '').trim();
      let start = typeof line.startTime === 'number' && !isNaN(line.startTime) ? Math.max(0, line.startTime) : idx * 3.5;
      let end = typeof line.endTime === 'number' && !isNaN(line.endTime) ? Math.max(start + 0.08, line.endTime) : start + 3.0;

      // Trim previous touching cue endTime instead of shifting this cue's real timestamp forward
      if (idx > 0 && start < prevEnd + 0.015) {
        const prevLine = formattedLines[idx - 1];
        if (prevLine && start >= prevLine.startTime + 0.06) {
          const trimmedPrevEnd = Number(Math.max(prevLine.startTime + 0.04, start - 0.015).toFixed(3));
          prevLine.endTime = trimmedPrevEnd;
          if (Array.isArray(prevLine.words) && prevLine.words.length > 0) {
            prevLine.words = prevLine.words.map((pw: any) => {
              const clampedEnd = Math.min(pw.endTime, trimmedPrevEnd);
              const clampedStart = Math.min(pw.startTime, Math.max(prevLine.startTime, clampedEnd - 0.02));
              return {
                ...pw,
                startTime: Number(clampedStart.toFixed(3)),
                endTime: Number(Math.max(clampedStart + 0.02, clampedEnd).toFixed(3)),
              };
            });
          }
          prevEnd = trimmedPrevEnd;
        } else {
          start = Number((prevEnd + 0.02).toFixed(3));
          end = Math.max(end, Number((start + 0.2).toFixed(3)));
        }
      }

      let words: any[] = [];
      if (Array.isArray(line.words) && line.words.length > 0) {
        const filteredWords = line.words
          .filter((w) => (w.text || '').trim().length > 0)
          .sort((a, b) => (Number(a.startTime) || 0) - (Number(b.startTime) || 0));

        const companionLineJp = (line.japaneseText && /[\u3040-\u30ff\u4e00-\u9faf]/.test(line.japaneseText))
          ? line.japaneseText
          : undefined;
        const preTimedLineIsEnglish =
          !/[\u3040-\u30ff\u4e00-\u9faf]/.test(rawText) &&
          isLikelyEnglishText(rawText, companionLineJp);
        const rawPreTokens = filteredWords.map((w) =>
          String(isRomaji ? (w.romanization || w.text) : (w.japaneseText || w.text)).trim()
        );
        const hasWrongScript = isRomaji
          ? rawPreTokens.some((t) => /[\u3040-\u30ff\u4e00-\u9faf]/.test(t))
          : !rawPreTokens.some((t) => /[\u3040-\u30ff\u4e00-\u9faf]/.test(t)) && /[\u3040-\u30ff\u4e00-\u9faf]/.test(rawText);
        const hasMorphologicalWords =
          !hasWrongScript &&
          filteredWords.every((w) => Boolean(w.romanization) && Boolean(w.japaneseText));

        const targetTokens = hasMorphologicalWords ? rawPreTokens : tokenizeLineForWords(rawText, isRomaji);
        const useTargetTokens =
          !hasMorphologicalWords &&
          (hasWrongScript || (filteredWords.length !== targetTokens.length && targetTokens.length > 0));
        const chosenTokens = useTargetTokens ? targetTokens : rawPreTokens;
        const chosenReadingHints = chosenTokens.map((tok, wIdx) => {
          const origW = !useTargetTokens ? filteredWords[wIdx] : undefined;
          if (origW?.furigana || origW?.romanization) return origW.furigana || origW.romanization;
          const isTokJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(tok);
          if (!isTokJp && !companionLineJp && (preTimedLineIsEnglish || isLikelyEnglishText(tok))) return undefined;
          const tr = offlineTranslateWord(tok, isRomaji && !isTokJp, false);
          return tr.furigana || tr.romanization;
        });
        const remapped = remapAiWordsToTargetTokens(filteredWords, chosenTokens, start, end, chosenReadingHints);

        if (remapped && remapped.length === chosenTokens.length) {
          const chosenIsEn = classifyLineTokensEnglishVsRomaji(chosenTokens, companionLineJp);
          words = chosenTokens.map((wText, wIdx) => {
            const origW = !useTargetTokens ? filteredWords[wIdx] : undefined;
            const rw = remapped[wIdx];
            const origJapHasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(origW?.japaneseText || '');
            const wIsEnglish =
              !/[\u3040-\u30ff\u4e00-\u9faf]/.test(wText) &&
              !origJapHasJp &&
              (preTimedLineIsEnglish || Boolean(chosenIsEn[wIdx]));
            let wJap = String(origW?.japaneseText || (!isRomaji || wIsEnglish ? wText : '')).trim();
            let wFuri = String(origW?.furigana || '').trim();
            let wRom = String(origW?.romanization || (isRomaji || wIsEnglish ? wText : '')).trim();
            if (!wIsEnglish && (!wJap || !/[\u3040-\u30ff\u4e00-\u9faf]/.test(wJap) || !wRom)) {
              const tr = offlineTranslateWord(wText, isRomaji && !/[\u3040-\u30ff\u4e00-\u9faf]/.test(wText), false);
              if (!wJap || !/[\u3040-\u30ff\u4e00-\u9faf]/.test(wJap)) wJap = tr.japaneseText || wText;
              if (!wRom) wRom = tr.romanization || (isRomaji ? wText : '');
              if (!wFuri) wFuri = tr.furigana || '';
            }
            const wordHasKanji = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(wJap);
            if (!wordHasKanji || /[\u4e00-\u9faf\u3400-\u4dbf]/.test(wFuri) || wFuri === wJap) {
              wFuri = '';
            }
            return {
              id: `yt-word-${idx}-${wIdx}-${nowTs + idx}`,
              text: wText,
              romanization: wRom,
              japaneseText: wJap,
              ruby: wFuri,
              furigana: wFuri,
              translation: '',
              startTime: rw.startTime,
              endTime: rw.endTime,
              color: origW?.color || rw.color || 'default',
            };
          });
        }
      }

      if (words.length === 0) {
        const finalTokens = tokenizeLineForWords(rawText, isRomaji);
        const safeTokens = finalTokens.length > 0 ? finalTokens : [rawText];

        const companionLineJpFallback = (line.japaneseText && /[\u3040-\u30ff\u4e00-\u9faf]/.test(line.japaneseText))
          ? line.japaneseText
          : undefined;
        const rawLineIsEnglish =
          !/[\u3040-\u30ff\u4e00-\u9faf]/.test(rawText) &&
          isLikelyEnglishText(rawText, companionLineJpFallback);
        const finalTokenIsEn = classifyLineTokensEnglishVsRomaji(safeTokens, companionLineJpFallback);
        const isEnPerTok = safeTokens.map(
          (tok, wIdx) => !/[\u3040-\u30ff\u4e00-\u9faf]/.test(tok) && (rawLineIsEnglish || Boolean(finalTokenIsEn[wIdx]))
        );
        const readingHints = safeTokens.map((tok, wIdx) => {
          if (isEnPerTok[wIdx]) return undefined;
          const tr = offlineTranslateWord(tok, isRomaji, false);
          return tr.furigana || tr.romanization;
        });

        const distributedWords = distributeMoraWordTimings(safeTokens, start, end, readingHints, isEnPerTok);

        words = safeTokens.map((tok, wIdx) => {
          const dw = distributedWords[wIdx];
          const tokIsEnglish =
            !/[\u3040-\u30ff\u4e00-\u9faf]/.test(tok) &&
            (rawLineIsEnglish || Boolean(finalTokenIsEn[wIdx]));
          let wJap = !isRomaji || tokIsEnglish ? tok : '';
          let wFuri = '';
          if (!tokIsEnglish && isRomaji) {
            const tr = offlineTranslateWord(tok, true, false);
            wJap = tr.japaneseText || tok;
            wFuri = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(wJap) ? (tr.furigana || '') : '';
          }
          return {
            id: `yt-word-${idx}-${wIdx}-${nowTs + idx}`,
            text: tok,
            romanization: isRomaji || tokIsEnglish ? tok : '',
            japaneseText: wJap,
            ruby: wFuri,
            furigana: wFuri,
            translation: '',
            startTime: dw?.startTime ?? Number(start.toFixed(3)),
            endTime: dw?.endTime ?? Number(end.toFixed(3)),
            color: 'default',
          };
        });
      }

      const gapBefore = start - prevEnd;
      const leadInDuration = gapBefore >= 2.0 ? 1.8 : gapBefore > 0.6 ? Number((gapBefore * 0.75).toFixed(2)) : 0.4;
      prevEnd = Number(end.toFixed(3));

      const rawJapText =
        line.japaneseText ||
        (!isRomaji || isLikelyEnglishText(rawText)
          ? rawText
          : joinJapaneseTokensSmart(words.map((w) => w.japaneseText || w.text)));

      if (effectiveWikiMatch && effectiveWikiMatch.hasColorCoding && words.length > 0) {
        words = applyWikiColorsToFormattedWords({
          lineText: rawText,
          lineRomanization: line.romanization || (isRomaji ? rawText : ''),
          lineJapaneseText: rawJapText,
          words,
          lineIdx: idx,
          totalLines: extractedLines.length,
          wiki: effectiveWikiMatch,
        });
      }

      let lineTranslation = (line.translation || '').trim();
      if (!lineTranslation && effectiveWikiMatch && effectiveWikiMatch.englishLines.length > 0) {
        const comp = findComplementaryWikiReading(rawText, idx, extractedLines.length, effectiveWikiMatch, isRomaji);
        lineTranslation = (comp.translation || '').trim();
      }

      const lineHasKanjiFinal = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(rawJapText);
      const safeLineFuri = lineHasKanjiFinal
        ? (words.map((w) => w.furigana || '').filter(Boolean).join(' ').trim() || line.furigana || '')
        : '';

      formattedLines.push({
        id: lineId,
        text: rawText,
        romanization: line.romanization || (isRomaji ? rawText : ''),
        japaneseText: rawJapText,
        furigana: safeLineFuri,
        translation: lineTranslation,
        startTime: Number(start.toFixed(3)),
        endTime: Number(end.toFixed(3)),
        leadInDuration,
        words,
      });
    }

    const maxLineEnd = formattedLines.reduce((m, l) => Math.max(m, l.endTime), 0);
    const finalDuration =
      detectedDuration > 0
        ? Math.max(detectedDuration, Math.ceil(maxLineEnd))
        : Math.max(15, Math.ceil(maxLineEnd + 3));

    const project = {
      version: '1.0',
      app: 'cokyday-karaoke-studio',
      type: 'word-sync-project',
      exportedAt: new Date().toISOString(),
      playbackRate: 1,
      activeLineIndex: 0,
      activeWordIndex: 0,
      song: {
        id: spotifyTrackId ? `sp-${spotifyTrackId}-${nowTs}` : `yt-${videoId}-${nowTs}`,
        title:
          cleanCustomTitle ||
          (cleanWikiUrl && effectiveWikiMatch?.title ? effectiveWikiMatch.title : '') ||
          metaTitle ||
          (spotifyTrackId ? `Spotify (${spotifyTrackId})` : `YouTube (${videoId})`),
        artist:
          cleanCustomArtist ||
          (cleanWikiUrl && effectiveWikiMatch?.artist ? effectiveWikiMatch.artist : '') ||
          metaArtist ||
          (spotifyTrackId ? 'Spotify Artist' : 'YouTube Artist'),
        audioUrl: '',
        audioFileName: '',
        youtubeVideoId: videoId,
        youtubeUrl: videoId ? `https://www.youtube.com/watch?v=${videoId}` : '',
        spotifyTrackId: spotifyTrackId || '',
        spotifyUrl: spotifyMeta?.spotifyUrl || '',
        spotifyCoverUrl: spotifyMeta?.thumbnailUrl || '',
        duration: finalDuration,
        theme: 'black',
        wipeColor: 'pink',
        ambientEffect: 'none',
        hitSoundMode: 'soft',
        hitSoundVolume: 50,
        cursorStyle: 'music',
        lyricFormat: isRomaji ? 'romaji' : 'nihongo',
        backgroundSettings: {
          type: 'black',
          brightness: 100,
          contrast: 100,
          blur: 0,
          overlayOpacity: 50,
          ambientEffect: 'none',
        },
        lines: formattedLines,
        translationLanguage: formattedLines.some((l) => Boolean(l.translation && l.translation.trim()))
          ? 'English (US)'
          : '',
        textEffect: 'static',
      },
    };

    const extractorCooldownSummary = !hasManualInput
      ? buildExtractorCooldownPayload({
          primarySkipped: primaryExtractorSkipped,
          secondarySkipped: secondaryExtractorSkipped,
          primaryTriggered: primaryExtractorTriggered,
          secondaryTriggered: secondaryExtractorTriggered,
          justExhaustedLastCall: extractorJustExhaustedLastCall,
          sourceLabel,
          hasSyncedAnchors: hasSyncedAnchorsFinal,
        })
      : null;

    const responsePayload = {
      success: true,
      provider: spotifyTrackId ? 'spotify' : 'youtube',
      source: sourceLabel,
      hasSyncedAnchors: hasSyncedAnchorsFinal,
      ...(isYouTubeMusic ? { isYouTubeMusic: true } : {}),
      ...(usedSpotifyTimestamps ? { spotifyTimestampsUsed: true } : {}),
      ...(audioWordTranscribed ? { audioWordTranscribed: true } : {}),
      ...(hybridNoAiFirst ? { hybridNoAiFirst: true } : {}),
      ...(aiWordDetailed ? { aiWordDetailed: true } : {}),
      ...(aiWordDetailModel ? { aiRefinedModel: aiWordDetailModel } : {}),
      ...(fallbackFromAiError ? { fallbackUsed: true, fallbackReason, aiRefined: aiRefinedFromFallback } : {}),
      ...(extractorCooldownSummary ? { extractorCooldown: extractorCooldownSummary } : {}),
      videoId,
      spotifyTrackId: spotifyTrackId || '',
      project,
    };

    if (!hasManualInput && !fallbackFromAiError && Array.isArray(formattedLines) && formattedLines.length > 0) {
      if (ytTranscriptCache.size >= 80) {
        const oldestKey = ytTranscriptCache.keys().next().value;
        if (oldestKey) ytTranscriptCache.delete(oldestKey);
      }
      ytTranscriptCache.set(cacheKey, { payload: responsePayload, cachedAt: Date.now() });
    }

    return res.json(responsePayload);
  } catch (error: any) {
    console.error('Link transcript error:', error);
    return res.status(500).json({
      error: error?.message || 'Failed to load transcript from link.',
    });
  }
};

app.post('/api/youtube-transcript', handleLinkTranscriptRequest);
app.post('/api/link-transcript', handleLinkTranscriptRequest);

// Dedicated Primary Hello! Project Lyrics Wiki lookup endpoint (used by Reference Lyrics & Manual Transcript auto-fill)
const handleHelloProLyricsLookup = async (req: express.Request, res: express.Response) => {
  try {
    const src = req.method === 'GET' ? req.query : req.body || {};
    const wikiUrl = String(src.wikiUrl || src.url || '').trim();
    const title = String(src.title || src.track_name || '').trim();
    const artist = String(src.artist || src.artist_name || '').trim();
    const q = String(src.q || '').trim();
    const spotifyTrackId = String(src.spotifyTrackId || '').trim();
    const referenceSample = String(src.referenceSample || '').trim();
    const format = String(src.format || 'romaji').toLowerCase() === 'nihongo' ? 'nihongo' : 'romaji';

    if (!wikiUrl && !title && !q && !spotifyTrackId && !referenceSample) {
      return res.status(400).json({ success: false, found: false, error: 'Song title, Wiki URL, or query is required' });
    }

    let match: HelloProWikiLyricsResult | null = null;
    if (wikiUrl) {
      const extractedTitle = extractHelloProWikiPageTitleFromUrl(wikiUrl);
      if (!extractedTitle) {
        return res.status(400).json({
          success: false,
          found: false,
          error: 'Please enter a valid Hello! Project Lyrics Wiki URL (https://helloprolyrics.fandom.com/wiki/...).',
        });
      }
      match = await fetchHelloProLyricsByUrl(wikiUrl);
    } else {
      match = await searchAndFetchHelloProLyrics({
        title: title || q,
        artist,
        rawQuery: q || [artist, title].filter(Boolean).join(' '),
        spotifyTrackId: spotifyTrackId || undefined,
        referenceSample: referenceSample || undefined,
      });
    }

    if (!match) {
      return res.json({ success: true, found: false });
    }

    const useRomajiLines = format === 'romaji'
      ? match.romajiLines.length > 0
      : match.japaneseLines.length === 0;

    const chosenLines = useRomajiLines ? match.romajiLines : match.japaneseLines;
    const chosenColoredLines = useRomajiLines
      ? match.romajiColoredLines
      : match.japaneseColoredLines;

    const pairedEnglishByLine = chosenLines.map((_, idx) => {
      const enMap = useRomajiLines ? match.pairedRomajiToEnglish : match.pairedJpToEnglish;
      return enMap.has(idx) ? (enMap.get(idx) || '') : (match.englishLines[idx] || '');
    });

    return res.json({
      success: true,
      found: true,
      result: {
        title: match.title,
        jpTitle: match.jpTitle,
        artist: match.artist,
        wikiUrl: match.wikiUrl,
        romajiLines: match.romajiLines,
        japaneseLines: match.japaneseLines,
        englishLines: match.englishLines,
        englishLyrics: match.englishLines.join('\n'),
        pairedEnglishByLine,
        hasEnglishTranslation: match.englishLines.length > 0,
        hasColorCoding: Boolean(match.hasColorCoding),
        coloredLines: chosenColoredLines,
        romajiColoredLines: match.romajiColoredLines,
        japaneseColoredLines: match.japaneseColoredLines,
        formattedLyrics: chosenLines.join('\n'),
      },
    });
  } catch (err: any) {
    return res.status(200).json({
      success: false,
      found: false,
      error: err?.message || 'Failed to look up Hello! Project Lyrics Wiki',
    });
  }
};

app.get('/api/hellopro-lyrics', handleHelloProLyricsLookup);
app.post('/api/hellopro-lyrics', handleHelloProLyricsLookup);

// Endpoint to search lyrics prioritizing Hello! Project Lyrics Wiki first, then open synced LRCLIB fallback
app.get('/api/search-open-lyrics', async (req, res) => {
  try {
    const q = ((req.query.q as string) || '').trim();
    const trackName = ((req.query.track_name as string) || '').trim();
    const artistName = ((req.query.artist_name as string) || '').trim();

    if (!q && !trackName) {
      return res.status(400).json({ error: 'Song title or search query is required' });
    }

    const headers = {
      'User-Agent': 'CokeLyricsSync/1.0 (https://github.com/cokyday/karaoke-studio; contact@cokyday.app)',
      'Accept': 'application/json',
    };

    const results: any[] = [];
    const seenIds = new Set<number | string>();

    // Primary Strategy 0: Hello! Project Lyrics Wiki (helloprolyrics.fandom.com)
    try {
      const wikiSearchTerm = [trackName || q, artistName].filter(Boolean).join(' ').trim();
      const wikiMatches = await searchMultipleHelloProLyrics(wikiSearchTerm, 4);
      for (const wm of wikiMatches) {
        const wId = `hpwiki:${wm.pageTitle}`;
        if (!seenIds.has(wId)) {
          seenIds.add(wId);
          results.push({
            id: wId,
            trackName: wm.title,
            name: wm.jpTitle ? `${wm.title} (${wm.jpTitle})` : wm.title,
            artistName: wm.artist || 'Hello! Project',
            albumName: 'Hello! Project Lyrics Wiki',
            plainLyrics: (wm.romajiLines.length > 0 ? wm.romajiLines : wm.japaneseLines).join('\n'),
            romajiLyrics: wm.romajiLines.join('\n'),
            japaneseLyrics: wm.japaneseLines.join('\n'),
            wikiUrl: wm.wikiUrl,
            source: 'hellopro-wiki',
          });
        }
      }
    } catch {
      // Proceed to lrclib fallback
    }

    // Strategy 1: Targeted indexed lookup (/api/get) which avoids 503 overload on /api/search
    const directQueries: Array<{ track: string; artist: string }> = [];

    if (trackName) {
      directQueries.push({ track: trackName, artist: artistName });
    }

    if (q) {
      directQueries.push({ track: q, artist: artistName || '' });

      const parts = q.split(/\s+/);
      if (parts.length >= 2) {
        directQueries.push({ track: parts[0], artist: parts.slice(1).join(' ') });
        directQueries.push({ track: parts.slice(0, 2).join(' '), artist: parts.slice(2).join(' ') });
        directQueries.push({ track: parts.slice(0, -1).join(' '), artist: parts.slice(-1).join(' ') });
      }
    }

    // Run direct queries
    for (const { track, artist } of directQueries) {
      try {
        let url = `https://lrclib.net/api/get?track_name=${encodeURIComponent(track)}`;
        if (artist) url += `&artist_name=${encodeURIComponent(artist)}`;

        const r = await fetch(url, { headers, signal: AbortSignal.timeout(4500) });
        if (r.ok) {
          const item = await r.json();
          if (item && item.id && !seenIds.has(item.id)) {
            seenIds.add(item.id);
            results.push(item);
          }
        }
      } catch (e) {
        // Continue
      }
    }

    // Strategy 2: If no lrclib direct results found, try /api/search
    if (!results.some((r) => typeof r.id === 'number')) {
      const searchTerms = [q, trackName ? `${trackName} ${artistName}`.trim() : ''].filter(Boolean);
      for (const term of searchTerms) {
        try {
          const searchUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(term)}`;
          const r = await fetch(searchUrl, { headers, signal: AbortSignal.timeout(5000) });
          if (r.ok) {
            const list = await r.json();
            if (Array.isArray(list)) {
              for (const item of list) {
                if (item && item.id && !seenIds.has(item.id)) {
                  seenIds.add(item.id);
                  results.push(item);
                }
              }
            }
            if (results.some((r) => typeof r.id === 'number')) break;
          }
        } catch (e) {
          // Continue
        }
      }
    }

    return res.json({
      success: true,
      results,
      count: results.length,
    });
  } catch (error: any) {
    console.error('Open lyrics search proxy error:', error);
    return res.status(200).json({
      success: false,
      results: [],
      error: 'Open database is temporarily busy. Please use "Local Acoustic Aligner" or paste your lyrics/LRC file below.',
    });
  }
});

const ALLOWED_AI_PROVIDERS = new Set(['auto', 'gemini', 'groq', 'openrouter', 'openai', 'custom', 'whisper']);

function resolveWritableEnvPath(): string {
  const candidates = resolvePortableEnvPaths();
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // Continue checking
    }
  }
  return candidates[0] || path.join(process.cwd(), '.env');
}

function isLocalEnvEditableRequest(req: express.Request): boolean {
  if (Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NOW_REGION)) {
    return false;
  }
  const host = String(req.hostname || '').toLowerCase();
  const isLocalHostHeader = host === '127.0.0.1' || host === 'localhost' || host === '::1';
  const remote = String(req.socket?.remoteAddress || req.ip || '').trim();
  const isLoopbackIp = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  return isLocalHostHeader && isLoopbackIp;
}

function sanitizeEnvValue(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\r\n\0"']/g, '')
    .trim();
}

function upsertEnvFileValues(filePath: string, updates: Record<string, string>): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  let existingLines: string[] = [];
  if (fs.existsSync(filePath)) {
    existingLines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  }

  const remainingKeys = new Set(Object.keys(updates));
  const nextLines = existingLines.map((line) => {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    if (match && remainingKeys.has(match[1])) {
      const key = match[1];
      remainingKeys.delete(key);
      return `${key}="${updates[key]}"`;
    }
    return line;
  });

  if (remainingKeys.size > 0) {
    if (nextLines.length > 0 && nextLines[nextLines.length - 1].trim() !== '') {
      nextLines.push('');
    }
    for (const key of remainingKeys) {
      nextLines.push(`${key}="${updates[key]}"`);
    }
  }

  const finalContent = `${nextLines.join('\n').replace(/\n+$/, '')}\n`;
  fs.writeFileSync(filePath, finalContent, 'utf8');

  for (const [key, value] of Object.entries(updates)) {
    process.env[key] = value;
  }
  loadPortableEnv();
}

app.get('/api/ai-config', async (req, res) => {
  loadPortableEnv();
  const canEditLocalEnv = isLocalEnvEditableRequest(req);
  const envFilePath = resolveWritableEnvPath();
  let whisperStatus = null;

  if (canEditLocalEnv) {
    try {
      whisperStatus = await detectLocalWhisperStatus(envFilePath);
      const envUpdates: Record<string, string> = {};

      // Auto-configure LOCAL_WHISPER_BASE_URL if Whisper is detected locally & not set yet
      if (!validateSafeAiBaseUrl(process.env.LOCAL_WHISPER_BASE_URL) && whisperStatus.autoBaseUrl) {
        envUpdates.LOCAL_WHISPER_BASE_URL = whisperStatus.autoBaseUrl;
      }
      // If a downloaded model exists and none is set (or current preset isn't installed), select first installed model;
      // otherwise pre-select hardware-recommended preset when LOCAL_WHISPER_MODEL is empty
      if (whisperStatus.installedModels.length > 0) {
        const currentPreset = resolveWhisperModelPresetId(process.env.LOCAL_WHISPER_MODEL);
        const hasCurrent =
          currentPreset && whisperStatus.installedModels.some((m) => m.id === currentPreset);
        if (!hasCurrent) {
          envUpdates.LOCAL_WHISPER_MODEL = `Systran/faster-whisper-${whisperStatus.installedModels[0].id}`;
        }
      } else if (!(process.env.LOCAL_WHISPER_MODEL || '').trim() && whisperStatus.hardware?.recommendedModelValue) {
        envUpdates.LOCAL_WHISPER_MODEL = whisperStatus.hardware.recommendedModelValue;
      }
      if (Object.keys(envUpdates).length > 0) {
        upsertEnvFileValues(envFilePath, envUpdates);
      }
    } catch {
      // Ignore detection error and keep status non-blocking
    }
  }

  const summary = getAiConfigStatusSummary();
  return res.json({
    success: true,
    canEditLocalEnv,
    whisperStatus,
    ...summary,
  });
});

app.get('/api/whisper/status', async (req, res) => {
  loadPortableEnv();
  const canEditLocalEnv = isLocalEnvEditableRequest(req);
  if (!canEditLocalEnv) {
    return res.json({
      success: true,
      canEditLocalEnv: false,
      whisperStatus: null,
      ...getAiConfigStatusSummary(),
    });
  }
  const envFilePath = resolveWritableEnvPath();
  const whisperStatus = await detectLocalWhisperStatus(envFilePath);
  return res.json({
    success: true,
    canEditLocalEnv: true,
    whisperStatus,
    ...getAiConfigStatusSummary(),
  });
});

app.post('/api/whisper/download-engine', (req, res) => {
  if (!isLocalEnvEditableRequest(req)) {
    return res.status(403).json({
      success: false,
      error: 'Offline Whisper download is only enabled in the local desktop app or localhost.',
    });
  }

  const current = getWhisperDownloadProgress();
  if (current.active) {
    return res.json({
      success: true,
      alreadyActive: true,
      download: current,
    });
  }

  const envFilePath = resolveWritableEnvPath();
  void downloadWhisperEngine(envFilePath, (autoUrl) => {
    upsertEnvFileValues(envFilePath, { LOCAL_WHISPER_BASE_URL: autoUrl });
  }).catch((err: any) => {
    console.warn('Offline Whisper engine download failed:', err?.message || err);
  });

  return res.json({
    success: true,
    started: true,
    download: getWhisperDownloadProgress(),
  });
});

app.post('/api/whisper/download-model', (req, res) => {
  if (!isLocalEnvEditableRequest(req)) {
    return res.status(403).json({
      success: false,
      error: 'Offline Whisper model download is only enabled in the local desktop app or localhost.',
    });
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;
  const presetId = resolveWhisperModelPresetId(String(body.model || 'small'));
  if (!presetId) {
    return res.status(400).json({
      success: false,
      error: 'Select a valid Whisper preset model (tiny, base, small, medium, large-v3-turbo, or large-v3) to download.',
    });
  }

  const current = getWhisperDownloadProgress();
  if (current.active) {
    return res.json({
      success: true,
      alreadyActive: true,
      download: current,
    });
  }

  const envFilePath = resolveWritableEnvPath();
  void downloadWhisperModel(envFilePath, presetId, (resolvedModel, autoBaseUrl) => {
    const updates: Record<string, string> = { LOCAL_WHISPER_MODEL: resolvedModel };
    if (!validateSafeAiBaseUrl(process.env.LOCAL_WHISPER_BASE_URL) && autoBaseUrl) {
      updates.LOCAL_WHISPER_BASE_URL = autoBaseUrl;
    }
    upsertEnvFileValues(envFilePath, updates);
  }).catch((err: any) => {
    console.warn('Offline Whisper model download failed:', err?.message || err);
  });

  return res.json({
    success: true,
    started: true,
    download: getWhisperDownloadProgress(),
  });
});

app.post('/api/ai-config', (req, res) => {
  if (!isLocalEnvEditableRequest(req)) {
    return res.status(403).json({
      success: false,
      error:
        'In-app .env editing is only active in the local desktop app or localhost. For cloud deployments (Vercel), configure keys in Environment Variables.',
    });
  }

  try {
    loadPortableEnv();
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, any>;

    const requestedProvider = String(body.aiProvider ?? process.env.AI_PROVIDER ?? 'auto')
      .trim()
      .toLowerCase();
    if (!ALLOWED_AI_PROVIDERS.has(requestedProvider)) {
      return res.status(400).json({
        success: false,
        error: 'Invalid AI_PROVIDER selection.',
      });
    }

    const updates: Record<string, string> = {
      AI_PROVIDER: requestedProvider,
    };

    const resolveSecretUpdate = (
      envKey: string,
      inputField: string,
      clearField: string
    ) => {
      if (body[clearField] === true) {
        updates[envKey] = '';
        return;
      }
      const nextVal = sanitizeEnvValue(body[inputField]);
      if (nextVal) {
        updates[envKey] = nextVal;
      } else {
        updates[envKey] = cleanEnvKey(process.env[envKey]);
      }
    };

    resolveSecretUpdate('GEMINI_API_KEY', 'geminiApiKey', 'clearGemini');
    resolveSecretUpdate('GROQ_API_KEY', 'groqApiKey', 'clearGroq');
    resolveSecretUpdate('OPENROUTER_API_KEY', 'openrouterApiKey', 'clearOpenrouter');
    resolveSecretUpdate('OPENAI_API_KEY', 'openaiApiKey', 'clearOpenai');

    if (body.clearCustom === true) {
      updates.CUSTOM_AI_BASE_URL = '';
      updates.CUSTOM_AI_MODEL = '';
      updates.CUSTOM_AI_API_KEY = '';
    } else {
      if (typeof body.customBaseUrl === 'string') {
        const rawCustomUrl = sanitizeEnvValue(body.customBaseUrl);
        if (rawCustomUrl) {
          const validatedUrl = validateSafeAiBaseUrl(rawCustomUrl);
          if (!validatedUrl) {
            return res.status(400).json({
              success: false,
              error:
                'Invalid or unsafe Custom AI Base URL. Use a public https:// URL or http://127.0.0.1 / http://localhost for local AI servers.',
            });
          }
          updates.CUSTOM_AI_BASE_URL = validatedUrl;
        } else {
          updates.CUSTOM_AI_BASE_URL = '';
        }
      }

      if (typeof body.customModel === 'string') {
        updates.CUSTOM_AI_MODEL = sanitizeEnvValue(body.customModel);
      }

      resolveSecretUpdate('CUSTOM_AI_API_KEY', 'customApiKey', 'clearCustomApiKey');
    }

    if (body.clearLocalWhisper === true) {
      updates.LOCAL_WHISPER_BASE_URL = '';
      updates.LOCAL_WHISPER_MODEL = '';
    } else {
      if (typeof body.localWhisperBaseUrl === 'string') {
        const rawWhisperUrl = sanitizeEnvValue(body.localWhisperBaseUrl);
        if (rawWhisperUrl) {
          const validatedWhisperUrl = validateSafeAiBaseUrl(rawWhisperUrl);
          if (!validatedWhisperUrl) {
            return res.status(400).json({
              success: false,
              error:
                'Invalid or unsafe Offline Whisper URL. Use a public https:// URL or http://127.0.0.1 / http://localhost.',
            });
          }
          updates.LOCAL_WHISPER_BASE_URL = validatedWhisperUrl;
        } else {
          updates.LOCAL_WHISPER_BASE_URL = '';
        }
      }

      if (typeof body.localWhisperModel === 'string') {
        updates.LOCAL_WHISPER_MODEL = sanitizeEnvValue(body.localWhisperModel) || 'Systran/faster-whisper-small';
      }
    }

    const envFilePath = resolveWritableEnvPath();
    upsertEnvFileValues(envFilePath, updates);

    const summary = getAiConfigStatusSummary();
    return res.json({
      success: true,
      canEditLocalEnv: true,
      ...summary,
    });
  } catch (err: any) {
    console.error('Failed to update local .env configuration:', err);
    return res.status(500).json({
      success: false,
      error: 'Failed to save configuration to local .env file. Ensure the application folder is writable.',
    });
  }
});

const ALLOWED_LOCAL_AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.wav',
  '.flac',
  '.m4a',
  '.aac',
  '.ogg',
  '.opus',
  '.wma',
  '.webm',
  '.mp4',
  '.mov',
]);

function resolveAllowedLocalAudioPath(rawPath: unknown): string | null {
  if (typeof rawPath !== 'string') return null;
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0')) return null;
  const normalized = path.resolve(trimmed);
  const ext = path.extname(normalized).toLowerCase();
  if (!ALLOWED_LOCAL_AUDIO_EXTENSIONS.has(ext)) return null;
  return normalized;
}

app.get('/api/local-audio/check', async (req, res) => {
  if (!isLocalEnvEditableRequest(req)) {
    return res.status(403).json({ exists: false });
  }
  const targetPath = resolveAllowedLocalAudioPath(req.query.path);
  if (!targetPath) {
    return res.json({ exists: false });
  }
  try {
    const stat = await fs.promises.stat(targetPath);
    if (!stat.isFile() || stat.size <= 0) {
      return res.json({ exists: false });
    }
    return res.json({
      exists: true,
      resolvedPath: targetPath,
      fileName: path.basename(targetPath),
      sizeBytes: stat.size,
    });
  } catch {
    return res.json({ exists: false });
  }
});

app.get('/api/local-audio/stream', async (req, res) => {
  if (!isLocalEnvEditableRequest(req)) {
    return res.status(403).json({ error: 'Local file streaming is only allowed on localhost/desktop.' });
  }
  const targetPath = resolveAllowedLocalAudioPath(req.query.path);
  if (!targetPath) {
    return res.status(400).json({ error: 'Invalid or unsupported audio file path.' });
  }
  try {
    const stat = await fs.promises.stat(targetPath);
    if (!stat.isFile()) {
      return res.status(404).json({ error: 'Audio file not found.' });
    }
    return res.sendFile(targetPath);
  } catch {
    return res.status(404).json({ error: 'Audio file not found.' });
  }
});

// Start server with Vite middleware in dev or static files in prod
async function startServer(overridePort?: number): Promise<{ server: import('http').Server; port: number }> {
  const isElectron = process.env.IS_ELECTRON_APP === '1';

  if (process.env.NODE_ENV !== 'production' && !isElectron) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const resPath = typeof (process as any).resourcesPath === 'string' ? (process as any).resourcesPath : '';
    const candidateDistDirs = [
      process.env.KARAOKE_DIST_DIR || '',
      resPath ? path.join(resPath, 'dist') : '',
      path.resolve(__dirname, 'dist'),
      path.resolve(__dirname, '../dist'),
      path.resolve(process.cwd(), 'dist'),
    ].filter(Boolean);
    const resolvedDistDir =
      candidateDistDirs.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) ||
      path.resolve(__dirname, 'dist');

    app.use(express.static(resolvedDistDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(resolvedDistDir, 'index.html'));
    });
  }

  const targetHost = isElectron ? '127.0.0.1' : '0.0.0.0';
  const targetPort = typeof overridePort === 'number' ? overridePort : PORT;

  return await new Promise((resolve, reject) => {
    const bindPort = (portToTry: number, allowFallbackToZero: boolean) => {
      const server = app.listen(portToTry, targetHost, () => {
        server.requestTimeout = 0;
        server.timeout = 0;
        const addr = server.address();
        const boundPort = typeof addr === 'object' && addr ? addr.port : portToTry;
        console.log(`Server listening on http://${targetHost}:${boundPort}`);
        resolve({ server, port: boundPort });
      });
      server.once('error', (err: any) => {
        if (allowFallbackToZero && err && err.code === 'EADDRINUSE') {
          console.warn(`Port ${portToTry} already in use; switching to an automatic free port.`);
          bindPort(0, false);
          return;
        }
        reject(err);
      });
    };
    bindPort(targetPort, isElectron || targetPort !== 0);
  });
}

const isVercelServerless = Boolean(
  process.env.VERCEL ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.NOW_REGION
);
const isElectronMainControlled = process.env.IS_ELECTRON_APP === '1';

if (!isVercelServerless && !isElectronMainControlled) {
  startServer();
}

export { app, startServer };
export default app;


