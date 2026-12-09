import * as wanakana from 'wanakana';

export const KANJI_CHAR_REGEX = /[\u4e00-\u9faf\u3400-\u4dbf]/;
export const KANJI_RUN_REGEX = /[\u4e00-\u9faf\u3400-\u4dbf々]+/g;
const COMBINING_KANA_REGEX = /^[ゃゅょぁぃぅぇぉャュョァィゥェォっッー]$/;

export interface RubySegment {
  text: string;
  rt: string;
  isKanji: boolean;
}

export function hasKanjiChars(text: string): boolean {
  return KANJI_CHAR_REGEX.test(text || '');
}

export function countKanjiChars(text: string): number {
  const matches = (text || '').match(/[\u4e00-\u9faf\u3400-\u4dbf]/g);
  return matches ? matches.length : 0;
}

/**
 * Ensures furigana is strictly kept ONLY when `japaneseText` contains Kanji
 * and the reading itself does not contain Kanji or duplicate the raw text.
 */
export function sanitizeKanjiOnlyFurigana(japaneseText: string, furigana?: string): string {
  const jp = (japaneseText || '').trim();
  const furi = (furigana || '').trim();
  if (!jp || !furi || !KANJI_CHAR_REGEX.test(jp)) return '';
  if (furi === jp || KANJI_CHAR_REGEX.test(furi)) return '';
  return furi;
}

function splitIntoKanjiAndNonKanjiRuns(japaneseText: string): Array<{ text: string; isKanji: boolean; hiraMatch: string }> {
  const runs: Array<{ text: string; isKanji: boolean; hiraMatch: string }> = [];
  const chars = Array.from(japaneseText);
  let buf = '';
  let curIsKanji: boolean | null = null;

  const isKanjiOrIter = (ch: string) => /[\u4e00-\u9faf\u3400-\u4dbf々]/.test(ch);

  for (const ch of chars) {
    const k = isKanjiOrIter(ch);
    if (curIsKanji === null || curIsKanji === k) {
      buf += ch;
      curIsKanji = k;
    } else {
      runs.push({
        text: buf,
        isKanji: curIsKanji,
        hiraMatch: curIsKanji ? '' : toMatchableHiragana(buf),
      });
      buf = ch;
      curIsKanji = k;
    }
  }
  if (buf && curIsKanji !== null) {
    runs.push({
      text: buf,
      isKanji: curIsKanji,
      hiraMatch: curIsKanji ? '' : toMatchableHiragana(buf),
    });
  }
  return runs;
}

function toMatchableHiragana(text: string): string {
  const stripped = (text || '').replace(/[^\u3040-\u30ffー]/g, '');
  if (!stripped) return '';
  return wanakana.toHiragana(stripped);
}

/**
 * Splits a Japanese word + its furigana reading into segments so `<rt>` furigana
 * ONLY renders above Kanji characters (never above okurigana, hiragana, katakana, or English).
 *
 * Examples:
 * - "知らない" + "しらない" -> "知[し]" + "らない"
 * - "砕け散った" + "くだけちった" -> "砕[くだ]" + "け" + "散[ち]" + "った"
 * - "愛し合おう" + "あいしあおう" -> "愛[あい]" + "し" + "合[あ]" + "おう"
 * - "思い出" + "おもいで" -> "思[おも]" + "い" + "出[で]"
 * - "青春" + "せいしゅん" -> "青春[せいしゅん]"
 * - "青春" + "せい・しゅん" -> "青[せい]" + "春[しゅん]"
 * - "ありがとう" + "ありがとう" -> "ありがとう" (no rt)
 */
const RUBY_SEGMENT_CACHE = new Map<string, RubySegment[]>();
const RUBY_CACHE_MAX = 4000;

function cacheAndReturnSegments(key: string, segs: RubySegment[]): RubySegment[] {
  if (RUBY_SEGMENT_CACHE.size >= RUBY_CACHE_MAX) {
    RUBY_SEGMENT_CACHE.clear();
  }
  RUBY_SEGMENT_CACHE.set(key, segs);
  return segs;
}

export function buildKanjiRubySegments(japaneseText: string, furigana?: string): RubySegment[] {
  const jp = (japaneseText || '').trim();
  if (!jp) return [];

  const cleanFuri = sanitizeKanjiOnlyFurigana(jp, furigana);
  const cacheKey = `${jp}\u0000${cleanFuri}`;
  const cached = RUBY_SEGMENT_CACHE.get(cacheKey);
  if (cached) return cached;

  const runs = splitIntoKanjiAndNonKanjiRuns(jp);

  if (!cleanFuri || !KANJI_CHAR_REGEX.test(jp)) {
    return cacheAndReturnSegments(
      cacheKey,
      runs.map((r) => ({ text: r.text, rt: '', isKanji: r.isKanji }))
    );
  }

  // Support explicit per-kanji reading delimiter (`・`, `/`, or whitespace) when user explicitly provides it
  const explicitParts = cleanFuri
    .split(/[・\/\s]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const kanjiRuns = runs.filter((r) => r.isKanji);
  const totalSingleKanji = countKanjiChars(jp);

  if (explicitParts.length > 1) {
    if (explicitParts.length === kanjiRuns.length) {
      let kIdx = 0;
      return cacheAndReturnSegments(
        cacheKey,
        runs.map((r) => ({
          text: r.text,
          rt: r.isKanji ? explicitParts[kIdx++] || '' : '',
          isKanji: r.isKanji,
        }))
      );
    }
    if (explicitParts.length === totalSingleKanji) {
      let cIdx = 0;
      const expanded: RubySegment[] = [];
      for (const r of runs) {
        if (!r.isKanji) {
          expanded.push({ text: r.text, rt: '', isKanji: false });
        } else {
          for (const ch of Array.from(r.text)) {
            if (KANJI_CHAR_REGEX.test(ch)) {
              expanded.push({ text: ch, rt: explicitParts[cIdx++] || '', isKanji: true });
            } else {
              expanded.push({ text: ch, rt: '', isKanji: true });
            }
          }
        }
      }
      return cacheAndReturnSegments(cacheKey, expanded);
    }
  }

  const furiHira = wanakana.toHiragana(cleanFuri.replace(/[・\/\s]+/g, ''));
  if (!furiHira) {
    return cacheAndReturnSegments(
      cacheKey,
      runs.map((r) => ({ text: r.text, rt: '', isKanji: r.isKanji }))
    );
  }

  // Fast path: pure single Kanji run (e.g. "夢", "青春", "今日")
  if (runs.length === 1 && runs[0].isKanji) {
    return cacheAndReturnSegments(cacheKey, [{ text: runs[0].text, rt: furiHira, isKanji: true }]);
  }

  // Recursive backtracking matcher aligning non-Kanji kana runs cleanly inside `furiHira`
  const furiChars = Array.from(furiHira);
  const assignedRt = new Array<string>(runs.length).fill('');

  const matchRuns = (runIdx: number, fPos: number): boolean => {
    if (runIdx === runs.length) {
      return fPos === furiChars.length;
    }

    const run = runs[runIdx];
    if (!run.isKanji) {
      const mChars = Array.from(run.hiraMatch);
      if (mChars.length === 0) {
        // Pure punctuation / symbol inside word (consumes 0 reading chars)
        return matchRuns(runIdx + 1, fPos);
      }
      if (fPos + mChars.length > furiChars.length) return false;
      for (let i = 0; i < mChars.length; i++) {
        if (furiChars[fPos + i] !== mChars[i]) return false;
      }
      assignedRt[runIdx] = '';
      return matchRuns(runIdx + 1, fPos + mChars.length);
    }

    // Kanji run: compute minimum remaining chars needed by subsequent runs
    let minRem = 0;
    for (let k = runIdx + 1; k < runs.length; k++) {
      if (runs[k].isKanji) minRem += Math.max(1, Array.from(runs[k].text).length);
      else minRem += Array.from(runs[k].hiraMatch).length;
    }

    const minTake = Math.max(1, Array.from(run.text).filter((c) => c !== '々').length);
    const maxPos = furiChars.length - minRem;

    // If this is the last run, it must consume all remaining reading characters
    if (runIdx === runs.length - 1) {
      if (fPos + 1 > furiChars.length) return false;
      assignedRt[runIdx] = furiChars.slice(fPos).join('');
      return true;
    }

    // Try all valid split points, avoiding splitting right before a small combining kana
    const startTake = Math.min(minTake, Math.max(1, maxPos - fPos));
    for (let len = startTake; fPos + len <= maxPos; len++) {
      const nextBoundaryChar = furiChars[fPos + len];
      if (nextBoundaryChar && COMBINING_KANA_REGEX.test(nextBoundaryChar)) continue;
      if (matchRuns(runIdx + 1, fPos + len)) {
        assignedRt[runIdx] = furiChars.slice(fPos, fPos + len).join('');
        return true;
      }
    }

    // Retry with relaxed minTake=1 in case of contracted/1-mora Kanji reading
    for (let len = 1; fPos + len <= maxPos; len++) {
      if (matchRuns(runIdx + 1, fPos + len)) {
        assignedRt[runIdx] = furiChars.slice(fPos, fPos + len).join('');
        return true;
      }
    }

    return false;
  };

  if (matchRuns(0, 0)) {
    return cacheAndReturnSegments(
      cacheKey,
      runs.map((r, i) => ({
        text: r.text,
        rt: r.isKanji ? assignedRt[i] : '',
        isKanji: r.isKanji,
      }))
    );
  }

  // Fallback when custom/gikun reading doesn't share exact okurigana spelling:
  // still strip leading/trailing non-kana punctuation and attach reading only over the Kanji core
  let firstKanjiIdx = runs.findIndex((r) => r.isKanji);
  let lastKanjiIdx = runs.length - 1;
  while (lastKanjiIdx > firstKanjiIdx && !runs[lastKanjiIdx].isKanji) {
    lastKanjiIdx--;
  }
  const lead = runs.slice(0, firstKanjiIdx).map((r) => r.text).join('');
  const mid = runs.slice(firstKanjiIdx, lastKanjiIdx + 1).map((r) => r.text).join('');
  const tail = runs.slice(lastKanjiIdx + 1).map((r) => r.text).join('');
  const result: RubySegment[] = [];
  if (lead) result.push({ text: lead, rt: '', isKanji: false });
  if (mid) result.push({ text: mid, rt: furiHira, isKanji: true });
  if (tail) result.push({ text: tail, rt: '', isKanji: false });
  return cacheAndReturnSegments(cacheKey, result);
}
