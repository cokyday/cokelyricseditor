import * as wanakana from 'wanakana';
import { KaraokeLine, KaraokeWord } from '../types/karaoke';
import {
  applyWikiColorsToFormattedWords,
  HelloProWikiLyricsResult,
  WikiColorSegment,
} from './helloProLyricsWiki';

export interface WikiLookupApiResult {
  title: string;
  jpTitle?: string;
  artist: string;
  wikiUrl: string;
  romajiLines: string[];
  japaneseLines: string[];
  englishLines: string[];
  englishLyrics?: string;
  pairedEnglishByLine?: string[];
  hasEnglishTranslation?: boolean;
  hasColorCoding: boolean;
  coloredLines: WikiColorSegment[][];
  romajiColoredLines: WikiColorSegment[][];
  japaneseColoredLines: WikiColorSegment[][];
  formattedLyrics: string;
}

const JP_CHAR_RE = /[\u3040-\u30ff\u4e00-\u9faf]/;
const HEX_COLOR_RE = /^#[0-9a-f]{3,8}$/i;

function normStr(input: string): string {
  return (input || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf]/g, '');
}

function toCompRom(text: string): string {
  const s = (text || '').normalize('NFKC');
  const rom = JP_CHAR_RE.test(s) ? wanakana.toRomaji(s) : s;
  return rom
    .toLowerCase()
    .replace(/[āàáâ]/g, 'a')
    .replace(/[ēèéê]/g, 'e')
    .replace(/[īìíî]/g, 'i')
    .replace(/[ōòóô]/g, 'o')
    .replace(/[ūùúû]/g, 'u')
    .replace(/ou/g, 'o')
    .replace(/oo/g, 'o')
    .replace(/[^a-z0-9]/g, '');
}

function diceBigramSimilarity(aRaw: string, bRaw: string): number {
  const a = normStr(aRaw);
  const b = normStr(bRaw);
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
  return (2 * hits) / (a.length - 1 + (b.length - 1));
}

function lineSimilarityFlexible(
  cueText: string,
  cueRomaji: string | undefined,
  wikiRomLine: string,
  wikiJpLine?: string
): number {
  const cueIsJp = JP_CHAR_RE.test(cueText);
  let best = 0;

  if (cueIsJp && wikiJpLine) {
    best = Math.max(best, diceBigramSimilarity(cueText, wikiJpLine));
  }

  const cueRom =
    cueRomaji && !JP_CHAR_RE.test(cueRomaji)
      ? toCompRom(cueRomaji)
      : toCompRom(cueText);
  const wikiRom = toCompRom(wikiRomLine);
  if (cueRom && wikiRom) {
    best = Math.max(best, diceBigramSimilarity(cueRom, wikiRom));
  }

  return best;
}

function projectColorsFromSegmentsOntoWords<
  T extends { text: string; romanization?: string; japaneseText?: string; color?: string }
>(words: T[], segments: WikiColorSegment[]): T[] {
  if (!Array.isArray(words) || words.length === 0 || !Array.isArray(segments) || segments.length === 0) {
    return words;
  }

  const voicedSegs = segments.filter((s) => /[\p{L}\p{N}]/u.test(s.text));
  const uniqueColors = new Set(
    (voicedSegs.length > 0 ? voicedSegs : segments).map((s) => s.color || '#FFFFFF')
  );

  if (uniqueColors.size === 1) {
    const uniformColor = [...uniqueColors][0] || '#FFFFFF';
    return words.map((w) => ({ ...w, color: uniformColor }));
  }

  const spans: Array<{ start: number; end: number; color: string }> = [];
  let fullNorm = '';
  for (const seg of segments) {
    const segNorm = normStr(JP_CHAR_RE.test(seg.text) ? seg.text : toCompRom(seg.text));
    if (!segNorm) continue;
    const start = fullNorm.length;
    fullNorm += segNorm;
    spans.push({
      start,
      end: fullNorm.length,
      color: seg.color || '#FFFFFF',
    });
  }

  if (spans.length === 0 || fullNorm.length === 0) {
    const fallback = segments[0]?.color || '#FFFFFF';
    return words.map((w) => ({ ...w, color: fallback }));
  }

  const colorAtPos = (pos: number): string => {
    const clamped = Math.max(0, Math.min(fullNorm.length - 0.001, pos));
    for (const sp of spans) {
      if (clamped >= sp.start && clamped < sp.end) return sp.color;
    }
    return spans[spans.length - 1].color;
  };

  const weights = words.map((w) => Math.max(1, (w.romanization || w.text || '').replace(/\s+/g, '').length));
  const totalWeight = Math.max(1, weights.reduce((s, n) => s + n, 0));

  let accWeight = 0;
  let cursor = 0;
  let lastColor = spans[0].color;

  return words.map((w, idx) => {
    const wt = weights[idx];
    const wSrc = JP_CHAR_RE.test(w.text || '') ? w.text : w.romanization || w.text || '';
    const wNorm = normStr(JP_CHAR_RE.test(wSrc) ? wSrc : toCompRom(wSrc));

    let chosen = lastColor;
    if (wNorm.length > 0) {
      const searchStart = Math.max(0, cursor - 2);
      const foundAt = fullNorm.indexOf(wNorm, searchStart);
      if (foundAt !== -1 && foundAt <= cursor + 18) {
        chosen = colorAtPos(foundAt + wNorm.length * 0.5);
        cursor = foundAt + wNorm.length;
      } else {
        const prop = (accWeight + wt * 0.5) / totalWeight;
        chosen = colorAtPos(prop * fullNorm.length);
        cursor = Math.max(cursor, Math.round(((accWeight + wt) / totalWeight) * fullNorm.length));
      }
    }

    accWeight += wt;
    lastColor = chosen;
    return { ...w, color: chosen };
  });
}

function sliceSegmentsByFraction(
  segments: WikiColorSegment[],
  startFrac: number,
  endFrac: number
): WikiColorSegment[] {
  if (!segments || segments.length === 0) return [];
  const fullText = segments.map((s) => s.text).join('');
  const totalLen = Math.max(1, fullText.length);
  const startChar = Math.max(0, Math.floor(startFrac * totalLen));
  const endChar = Math.min(totalLen, Math.max(startChar + 1, Math.ceil(endFrac * totalLen)));

  const sliced: WikiColorSegment[] = [];
  let cursor = 0;
  for (const seg of segments) {
    const segLen = seg.text.length;
    const segStart = cursor;
    const segEnd = cursor + segLen;
    cursor = segEnd;
    const overlapStart = Math.max(startChar, segStart);
    const overlapEnd = Math.min(endChar, segEnd);
    if (overlapEnd > overlapStart) {
      const part = seg.text.slice(overlapStart - segStart, overlapEnd - segStart);
      if (part) sliced.push({ text: part, color: seg.color || '#FFFFFF' });
    }
  }
  return sliced.length > 0 ? sliced : segments;
}

export function extractSongMetaHintsFromFileName(fileName: string): {
  titleHint: string;
  artistHint: string;
  queryHint: string;
} {
  const cleanName = (fileName || '')
    .replace(/\.[^/.]+$/, '')
    .replace(/\([^)]*(?:official|audio|mv|lyric|off[\s_-]*vocal|inst(?:rumental)?|karaoke)[^)]*\)/gi, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanName) {
    return { titleHint: '', artistHint: '', queryHint: '' };
  }

  const dashParts = cleanName.split(/\s+-\s+/);
  if (dashParts.length >= 2) {
    return {
      artistHint: dashParts[0].trim(),
      titleHint: dashParts.slice(1).join(' - ').trim(),
      queryHint: cleanName,
    };
  }

  return {
    titleHint: cleanName,
    artistHint: '',
    queryHint: cleanName,
  };
}

export function wikiApiResultToWikiLyricsResult(res: WikiLookupApiResult): HelloProWikiLyricsResult {
  const rawRomLines = Array.isArray(res.romajiLines) ? res.romajiLines : [];
  const rawJpLines = Array.isArray(res.japaneseLines) ? res.japaneseLines : [];
  const rawEnLines = Array.isArray(res.englishLines) ? res.englishLines : [];
  const rawRomColored = Array.isArray(res.romajiColoredLines) ? res.romajiColoredLines : [];
  const rawJpColored = Array.isArray(res.japaneseColoredLines) ? res.japaneseColoredLines : [];

  const effectiveRomLines = rawRomLines.length > 0 ? rawRomLines : rawJpLines;
  const effectiveRomColored =
    rawRomColored.length > 0
      ? rawRomColored
      : rawJpColored.length > 0
        ? rawJpColored
        : Array.isArray(res.coloredLines)
          ? res.coloredLines
          : [];

  const pairedRomajiToJp = new Map<number, string>();
  const pairedJpToRomaji = new Map<number, string>();
  const pairedRomajiToJpIdx = new Map<number, number>();
  const pairedJpToRomajiIdx = new Map<number, number>();
  const pairedRomajiToEnglish = new Map<number, string>();
  const pairedJpToEnglish = new Map<number, string>();

  const maxLen = Math.max(effectiveRomLines.length, rawJpLines.length);
  if (effectiveRomLines.length === rawJpLines.length && rawJpLines.length > 0) {
    for (let i = 0; i < effectiveRomLines.length; i++) {
      pairedRomajiToJp.set(i, rawJpLines[i]);
      pairedJpToRomaji.set(i, effectiveRomLines[i]);
      pairedRomajiToJpIdx.set(i, i);
      pairedJpToRomajiIdx.set(i, i);
    }
  } else if (effectiveRomLines.length > 0 && rawJpLines.length > 0) {
    for (let j = 0; j < rawJpLines.length; j++) {
      const proportional = Math.min(
        effectiveRomLines.length - 1,
        Math.round((j / Math.max(1, rawJpLines.length - 1)) * Math.max(0, effectiveRomLines.length - 1))
      );
      const jpComp = toCompRom(rawJpLines[j]);
      let bestIdx = proportional;
      let bestScore = -1;
      const start = Math.max(0, proportional - 5);
      const end = Math.min(effectiveRomLines.length - 1, proportional + 5);
      for (let r = start; r <= end; r++) {
        const rComp = toCompRom(effectiveRomLines[r]);
        if (!jpComp || !rComp) continue;
        const exactBonus = jpComp === rComp ? 1 : 0;
        const overlap =
          jpComp.includes(rComp) || rComp.includes(jpComp)
            ? Math.min(jpComp.length, rComp.length) / Math.max(jpComp.length, rComp.length)
            : 0;
        const score = exactBonus + overlap - Math.abs(r - proportional) * 0.03;
        if (score > bestScore) {
          bestScore = score;
          bestIdx = r;
        }
      }
      pairedJpToRomajiIdx.set(j, bestIdx);
      pairedJpToRomaji.set(j, effectiveRomLines[bestIdx]);
      if (!pairedRomajiToJpIdx.has(bestIdx)) {
        pairedRomajiToJpIdx.set(bestIdx, j);
        pairedRomajiToJp.set(bestIdx, rawJpLines[j]);
      }
    }
  }

  const pairedEn = Array.isArray(res.pairedEnglishByLine) ? res.pairedEnglishByLine : [];
  for (let i = 0; i < maxLen; i++) {
    const enStr = (pairedEn[i] || rawEnLines[i] || '').trim();
    if (enStr) {
      if (i < effectiveRomLines.length) pairedRomajiToEnglish.set(i, enStr);
      if (i < rawJpLines.length) pairedJpToEnglish.set(i, enStr);
    }
  }

  return {
    pageTitle: res.title || '',
    title: res.title || '',
    jpTitle: res.jpTitle || '',
    artist: res.artist || '',
    wikiUrl: res.wikiUrl || '',
    japaneseLines: rawJpLines,
    romajiLines: effectiveRomLines,
    englishLines: rawEnLines,
    japaneseStanzaBreaks: [],
    romajiStanzaBreaks: [],
    englishStanzaBreaks: [],
    romajiColoredLines: effectiveRomColored,
    japaneseColoredLines: rawJpColored,
    hasColorCoding: Boolean(res.hasColorCoding && effectiveRomColored.length > 0),
    pairedRomajiToJp,
    pairedJpToRomaji,
    pairedRomajiToJpIdx,
    pairedJpToRomajiIdx,
    pairedRomajiToEnglish,
    pairedJpToEnglish,
  };
}

export async function fetchHelloProWikiColors(params: {
  title?: string;
  artist?: string;
  spotifyTrackId?: string;
  referenceSample?: string;
  format?: 'romaji' | 'nihongo';
  signal?: AbortSignal;
}): Promise<WikiLookupApiResult | null> {
  const title = (params.title || '').trim();
  const artist = (params.artist || '').trim();
  const referenceSample = (params.referenceSample || '').trim();
  const spotifyTrackId = (params.spotifyTrackId || '').trim();

  if (!title && !artist && !referenceSample && !spotifyTrackId) {
    return null;
  }

  try {
    const res = await fetch('/api/hellopro-lyrics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        title,
        artist,
        q: [artist, title].filter(Boolean).join(' '),
        spotifyTrackId,
        referenceSample,
        format: params.format || 'romaji',
      }),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (data?.found && data?.result) {
      return data.result as WikiLookupApiResult;
    }
    return null;
  } catch {
    return null;
  }
}

export function applyWikiResultToKaraokeLines(
  lines: KaraokeLine[],
  wikiApi: WikiLookupApiResult
): { lines: KaraokeLine[]; coloredLineCount: number; coloredWordCount: number } {
  if (!Array.isArray(lines) || lines.length === 0 || !wikiApi?.hasColorCoding) {
    return { lines, coloredLineCount: 0, coloredWordCount: 0 };
  }

  const wiki = wikiApiResultToWikiLyricsResult(wikiApi);
  if (!wiki.hasColorCoding || wiki.romajiColoredLines.length === 0) {
    return { lines, coloredLineCount: 0, coloredWordCount: 0 };
  }

  const enByNormLine = new Map<string, string>();
  const pairedEn = Array.isArray(wikiApi.pairedEnglishByLine) ? wikiApi.pairedEnglishByLine : [];
  wiki.romajiLines.forEach((rl, idx) => {
    const en = String(pairedEn[idx] || wiki.englishLines[idx] || '').trim();
    const n = normStr(rl);
    if (n && en && !enByNormLine.has(n)) enByNormLine.set(n, en);
  });
  wiki.japaneseLines.forEach((jl, idx) => {
    const mappedRom = wiki.pairedJpToRomajiIdx.get(idx);
    const en = String(
      (typeof mappedRom === 'number' ? pairedEn[mappedRom] : '') ||
        pairedEn[idx] ||
        wiki.englishLines[idx] ||
        ''
    ).trim();
    const n = normStr(jl);
    if (n && en && !enByNormLine.has(n)) enByNormLine.set(n, en);
  });

  let coloredLineCount = 0;
  let coloredWordCount = 0;
  let wikiCursor = 0;

  const updatedLines = lines.map((line, lineIdx) => {
    const baseWords = Array.isArray(line.words) ? line.words : [];
    let nextWords = applyWikiColorsToFormattedWords({
      lineText: line.text || '',
      lineRomanization: line.romanization || '',
      lineJapaneseText: line.japaneseText || '',
      words: baseWords.map((w) => ({ ...w })),
      lineIdx,
      totalLines: lines.length,
      wiki,
    });

    const hasHexAfterPass1 = nextWords.some((w) => Boolean(w.color && HEX_COLOR_RE.test(w.color)));

    if (!hasHexAfterPass1 && baseWords.length > 0) {
      // Pass 2: Handle CJK direct matches, merged Wiki lines (2..3 Wiki lines -> 1 SRT cue),
      // and split Wiki lines (1 Wiki line -> multiple SRT cues) around monotonic cursor
      const expectedIdx = Math.min(
        wiki.romajiLines.length - 1,
        Math.max(
          wikiCursor,
          Math.round((lineIdx / Math.max(1, lines.length - 1)) * Math.max(0, wiki.romajiLines.length - 1))
        )
      );
      const searchStart = Math.max(0, Math.min(wikiCursor, expectedIdx) - 5);
      const searchEnd = Math.min(wiki.romajiLines.length - 1, Math.max(wikiCursor, expectedIdx) + 8);
      const cueIsJp = JP_CHAR_RE.test(line.text || '');

      let bestSegs: WikiColorSegment[] | null = null;
      let bestScore = 0;
      let bestMatchedEndCursor = wikiCursor;

      // 2a. Merged Wiki lines (1, 2, or 3 consecutive lines combined into one 3rd-party cue)
      for (let i = searchStart; i <= searchEnd; i++) {
        for (const span of [1, 2, 3]) {
          if (i + span > wiki.romajiLines.length) break;
          const combinedRom = wiki.romajiLines.slice(i, i + span).join(' ');
          const combinedJp =
            wiki.japaneseLines.length >= i + span
              ? wiki.japaneseLines.slice(i, i + span).join(' ')
              : undefined;
          const sim = lineSimilarityFlexible(line.text || '', line.romanization, combinedRom, combinedJp);
          const threshold = span === 1 ? 0.36 : 0.44;
          const score = sim - Math.abs(i - expectedIdx) * 0.012;
          if (sim >= threshold && score > bestScore) {
            bestScore = score;
            bestMatchedEndCursor = i + span;
            const segSrc =
              cueIsJp && wiki.japaneseColoredLines.length >= i + span
                ? wiki.japaneseColoredLines.slice(i, i + span)
                : wiki.romajiColoredLines.slice(i, i + span);
            bestSegs = segSrc.flatMap((arr, sIdx) =>
              sIdx < segSrc.length - 1 ? [...arr, { text: ' ', color: arr[arr.length - 1]?.color || '#FFFFFF' }] : arr
            );
          }
        }
      }

      // 2b. Split cue check: cue text is a substring/portion of a single longer Wiki line
      const normCue = normStr(cueIsJp ? line.text || '' : toCompRom(line.romanization || line.text || ''));
      if (!bestSegs && normCue.length >= 5) {
        for (let i = searchStart; i <= searchEnd; i++) {
          const wikiLineStr = cueIsJp && wiki.japaneseLines[i] ? wiki.japaneseLines[i] : wiki.romajiLines[i];
          const normWiki = normStr(cueIsJp ? wikiLineStr : toCompRom(wikiLineStr));
          if (!normWiki || normWiki.length <= normCue.length) continue;
          const subIdx = normWiki.indexOf(normCue);
          if (subIdx !== -1) {
            const startFrac = subIdx / normWiki.length;
            const endFrac = (subIdx + normCue.length) / normWiki.length;
            const rawSegs =
              cueIsJp && wiki.japaneseColoredLines[i]?.length
                ? wiki.japaneseColoredLines[i]
                : wiki.romajiColoredLines[i] || [];
            bestSegs = sliceSegmentsByFraction(rawSegs, startFrac, endFrac);
            bestMatchedEndCursor = i;
            break;
          }
        }
      }

      if (bestSegs && bestSegs.length > 0) {
        nextWords = projectColorsFromSegmentsOntoWords(baseWords.map((w) => ({ ...w })), bestSegs);
        wikiCursor = Math.min(wiki.romajiLines.length - 1, bestMatchedEndCursor);
      }
    } else if (hasHexAfterPass1) {
      wikiCursor = Math.min(wiki.romajiLines.length - 1, Math.max(wikiCursor, Math.round((lineIdx / Math.max(1, lines.length)) * wiki.romajiLines.length)));
    }

    const lineHadMatch = nextWords.some(
      (w, idx) => Boolean(w.color && w.color !== 'default') && w.color !== baseWords[idx]?.color
    );
    const lineAlreadyHex = nextWords.some((w) => Boolean(w.color && HEX_COLOR_RE.test(w.color)));
    if (lineHadMatch || lineAlreadyHex) {
      coloredLineCount++;
      coloredWordCount += nextWords.filter((w) => Boolean(w.color && HEX_COLOR_RE.test(w.color))).length;
    }

    let nextTranslation = (line.translation || '').trim();
    if (!nextTranslation) {
      const romNorm = normStr(line.romanization || line.text || '');
      const jpNorm = normStr(line.japaneseText || line.text || '');
      nextTranslation = enByNormLine.get(romNorm) || enByNormLine.get(jpNorm) || '';
    }

    return {
      ...line,
      translation: nextTranslation || line.translation || '',
      words: nextWords,
    };
  });

  return {
    lines: updatedLines,
    coloredLineCount,
    coloredWordCount,
  };
}

/**
 * Replaces 3rd-party transcript text with exact official Wiki Fandom lines & member colors
 * while mapping timing spans from the imported 3rd-party cues cleanly!
 */
export function buildOfficialWikiLinesWithImportedTimings(params: {
  sourceLines: KaraokeLine[];
  wikiApi: WikiLookupApiResult;
  format: 'romaji' | 'nihongo';
}): KaraokeLine[] {
  const { sourceLines, wikiApi, format } = params;
  const useRomaji =
    format === 'romaji' ? wikiApi.romajiLines.length > 0 : wikiApi.japaneseLines.length === 0;
  const officialTexts = useRomaji ? wikiApi.romajiLines : wikiApi.japaneseLines;
  const officialColored = useRomaji
    ? wikiApi.romajiColoredLines
    : wikiApi.japaneseColoredLines.length > 0
      ? wikiApi.japaneseColoredLines
      : wikiApi.romajiColoredLines;

  if (!officialTexts || officialTexts.length === 0) return sourceLines;

  const firstStart =
    sourceLines.length > 0 && typeof sourceLines[0].startTime === 'number'
      ? Math.max(0, sourceLines[0].startTime)
      : 0;
  const lastEnd =
    sourceLines.length > 0 && typeof sourceLines[sourceLines.length - 1].endTime === 'number'
      ? Math.max(firstStart + officialTexts.length * 1.2, sourceLines[sourceLines.length - 1].endTime)
      : firstStart + officialTexts.length * 3.5;

  const totalSpan = Math.max(officialTexts.length * 1.2, lastEnd - firstStart);
  const now = Date.now();
  const wikiRes = wikiApiResultToWikiLyricsResult(wikiApi);
  const pairedEn = Array.isArray(wikiApi.pairedEnglishByLine) ? wikiApi.pairedEnglishByLine : [];

  return officialTexts.map((txt, idx) => {
    // Anchor timing from nearest matched source line if available, else smooth song span interpolation
    const fracStart = idx / officialTexts.length;
    const fracEnd = (idx + 1) / officialTexts.length;
    let startTime = Number((firstStart + fracStart * totalSpan).toFixed(2));
    let endTime = Number(Math.max(startTime + 0.6, firstStart + fracEnd * totalSpan - 0.08).toFixed(2));

    if (sourceLines.length > 0) {
      const approxSrcIdx = Math.min(
        sourceLines.length - 1,
        Math.round((idx / Math.max(1, officialTexts.length - 1)) * Math.max(0, sourceLines.length - 1))
      );
      const srcLine = sourceLines[approxSrcIdx];
      if (srcLine && typeof srcLine.startTime === 'number' && typeof srcLine.endTime === 'number') {
        const sim = lineSimilarityFlexible(
          srcLine.text || '',
          srcLine.romanization,
          wikiRes.romajiLines[idx] || txt,
          wikiRes.japaneseLines[idx]
        );
        if (sim >= 0.45 && srcLine.endTime > srcLine.startTime) {
          startTime = Number(srcLine.startTime.toFixed(2));
          endTime = Number(srcLine.endTime.toFixed(2));
        }
      }
    }

    const lineIsJp = JP_CHAR_RE.test(txt);
    const rawTokens = lineIsJp
      ? txt.match(/[\u4e00-\u9faf\u3400-\u4dbf]+|[ぁ-ん]+|[ァ-ヶー]+|[a-zA-Z0-9']+|\S/g) || [txt]
      : txt.split(/\s+/).filter(Boolean);
    const tokens = rawTokens.length > 0 ? rawTokens : [txt];
    const wDur = Math.max(0.08, (endTime - startTime) / tokens.length);

    const baseWords: KaraokeWord[] = tokens.map((tok, wIdx) => {
      const wStart = Number((startTime + wIdx * wDur).toFixed(2));
      const wEnd = Number(
        (wIdx === tokens.length - 1 ? endTime : Math.max(wStart + 0.05, startTime + (wIdx + 1) * wDur - 0.01)).toFixed(2)
      );
      return {
        id: `wiki-w-${idx}-${wIdx}-${now}`,
        text: tok,
        startTime: wStart,
        endTime: wEnd,
        romanization: useRomaji ? tok : '',
        japaneseText: !useRomaji ? tok : '',
        ruby: '',
        furigana: '',
        translation: '',
        color: '#FFFFFF',
      };
    });

    const segs = officialColored[idx] || [];
    const coloredWords = segs.length > 0 ? projectColorsFromSegmentsOntoWords(baseWords, segs) : baseWords;

    const romLine = wikiApi.romajiLines[idx] || (!lineIsJp ? txt : '');
    const jpIdx = wikiRes.pairedRomajiToJpIdx.get(idx);
    const jpLine = useRomaji
      ? (typeof jpIdx === 'number' ? wikiApi.japaneseLines[jpIdx] : wikiApi.japaneseLines[idx]) || ''
      : txt;
    const enTrans = String(pairedEn[idx] || wikiApi.englishLines[idx] || '').trim();

    return {
      id: `wiki-line-${idx}-${now}`,
      text: txt,
      romanization: romLine || txt,
      japaneseText: jpLine || txt,
      furigana: '',
      translation: enTrans,
      startTime,
      endTime,
      leadInDuration: idx === 0 ? 0.5 : 0.4,
      words: coloredWords,
    };
  });
}
