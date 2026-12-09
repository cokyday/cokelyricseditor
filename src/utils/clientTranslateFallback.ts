import * as wanakana from 'wanakana';
import {
  offlineTranslateWord,
  isLikelyEnglishText,
  classifyLineTokensEnglishVsRomaji,
  joinJapaneseTokensSmart,
} from './offlineJapaneseTranslator';

export interface ClientTranslatableLine {
  id?: string;
  index: number;
  text: string;
  japaneseText?: string;
  romanization?: string;
  englishTranslation?: string;
}

export function mapUiLanguageToClientTranslateCode(targetLanguage: string): string {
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

const hasJapaneseScript = (s: string) => /[\u3040-\u30ff\u4e00-\u9faf]/.test(s || '');
const hasReadableWords = (s: string) => /[A-Za-z0-9\u3040-\u30ff\u4e00-\u9faf]/.test(s || '');

function convertRomajiLineToJapaneseForTranslate(rawRomaji: string): string {
  const trimmed = (rawRomaji || '').trim();
  if (!trimmed || isLikelyEnglishText(trimmed)) return '';
  const toks = trimmed.split(/\s+/).filter(Boolean);
  const enFlags = classifyLineTokensEnglishVsRomaji(toks);
  const converted = joinJapaneseTokensSmart(
    toks.map((tok, idx) => {
      if (enFlags[idx]) return tok;
      const tr = offlineTranslateWord(tok, true, false);
      if (tr.japaneseText && hasJapaneseScript(tr.japaneseText)) {
        return tr.japaneseText;
      }
      const cleaned = tok.replace(/[^a-zA-Z'-]/g, '');
      if (!cleaned) return tok;
      const hira = wanakana.toHiragana(cleaned, { IMEMode: false });
      return hasJapaneseScript(hira) ? hira : tok;
    })
  );
  return hasJapaneseScript(converted) ? converted : '';
}

function pickSourceTextAndLang(
  line: ClientTranslatableLine,
  targetCode: string
): { sourceText: string; sourceLang: 'en' | 'ja' | 'auto' } | null {
  const enBase = (line.englishTranslation || '').trim();
  if (enBase && targetCode !== 'en') {
    return { sourceText: enBase, sourceLang: 'en' };
  }
  const jp = (line.japaneseText || '').trim();
  if (jp && hasJapaneseScript(jp)) {
    return { sourceText: jp, sourceLang: 'ja' };
  }
  const txt = (line.text || '').trim();
  if (txt && hasJapaneseScript(txt)) {
    return { sourceText: txt, sourceLang: 'ja' };
  }
  const fallback = txt || (line.romanization || '').trim();
  if (!fallback || !hasReadableWords(fallback)) return null;

  if (isLikelyEnglishText(fallback)) {
    return { sourceText: fallback, sourceLang: 'en' };
  }

  const romajiAsJp = convertRomajiLineToJapaneseForTranslate(fallback);
  if (romajiAsJp) {
    return { sourceText: romajiAsJp, sourceLang: 'ja' };
  }

  return { sourceText: fallback, sourceLang: 'auto' };
}

async function fetchBrowserGoogleGtx(
  text: string,
  sourceLang: string,
  targetLang: string,
  timeoutMs = 5000
): Promise<{ text: string | null; blocked: boolean }> {
  // Primary browser-CORS endpoint: clients5.google.com (Access-Control-Allow-Origin: *)
  let c5Blocked = false;
  try {
    const c5Controller = new AbortController();
    const c5Timer = setTimeout(() => c5Controller.abort(), timeoutMs);
    const c5Url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(
      sourceLang || 'auto'
    )}&tl=${encodeURIComponent(targetLang)}&q=${encodeURIComponent(text)}`;
    const c5Res = await fetch(c5Url, { signal: c5Controller.signal }).finally(() => clearTimeout(c5Timer));
    if (c5Res.status === 429 || c5Res.status === 403) {
      c5Blocked = true;
    } else if (c5Res.ok) {
      const c5Data = await c5Res.json().catch(() => null);
      if (Array.isArray(c5Data)) {
        const out = c5Data
          .map((item) =>
            typeof item === 'string'
              ? item
              : Array.isArray(item) && typeof item[0] === 'string'
                ? item[0]
                : ''
          )
          .join('')
          .trim();
        if (out) return { text: out, blocked: false };
      }
    }
  } catch {
    // Fall through to translate.googleapis.com
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(
      sourceLang || 'auto'
    )}&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(text)}`;
    const res = await fetch(url, { signal: controller.signal }).finally(() => clearTimeout(timer));
    if (res.status === 429 || res.status === 403) {
      return { text: null, blocked: c5Blocked };
    }
    if (!res.ok) return { text: null, blocked: false };
    const data = await res.json().catch(() => null);
    if (!Array.isArray(data) || !Array.isArray(data[0])) return { text: null, blocked: false };
    const joined = (data[0] as unknown[])
      .map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
      .join('')
      .trim();
    return { text: joined || null, blocked: false };
  } catch {
    return { text: null, blocked: false };
  }
}

async function fetchBrowserMyMemory(
  text: string,
  sourceLang: string,
  targetLang: string,
  timeoutMs = 5000
): Promise<{ text: string | null; blocked: boolean }> {
  try {
    const sl = sourceLang === 'auto' || !sourceLang ? 'ja' : sourceLang.split('-')[0];
    const tl = targetLang === 'zh-CN' ? 'zh-CN' : targetLang.split('-')[0];
    if (sl === tl) return { text, blocked: false };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const res = await fetch(
      `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(
        `${sl}|${tl}`
      )}`,
      { signal: controller.signal }
    ).finally(() => clearTimeout(timer));
    if (res.status === 429 || res.status === 403) {
      return { text: null, blocked: true };
    }
    if (!res.ok) return { text: null, blocked: false };
    const j = await res.json().catch(() => null);
    const out = String(j?.responseData?.translatedText || '').trim();
    if (!out || /MYMEMORY WARNING/i.test(out)) {
      return { text: null, blocked: /MYMEMORY WARNING/i.test(out) };
    }
    return { text: out, blocked: false };
  } catch {
    return { text: null, blocked: false };
  }
}

/**
 * Browser-side strictly zero-AI translation lookup using the visitor's own network IP
 * (Google Translate GTX + MyMemory public APIs) when server public IP is rate-limited.
 */
export async function tryBrowserGtxTranslateMissing(
  lines: ClientTranslatableLine[],
  targetLanguage: string
): Promise<Map<number, string>> {
  const results = new Map<number, string>();
  if (!lines || lines.length === 0) return results;

  const targetCode = mapUiLanguageToClientTranslateCode(targetLanguage);
  const bySource = new Map<'en' | 'ja' | 'auto', Array<{ index: number; cleanText: string }>>();

  for (const line of lines) {
    if (targetCode === 'en' && (line.englishTranslation || '').trim()) {
      results.set(line.index, line.englishTranslation!.trim());
      continue;
    }
    const picked = pickSourceTextAndLang(line, targetCode);
    if (!picked) continue;
    const cleanText = picked.sourceText.replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleanText) continue;
    if (picked.sourceLang === targetCode) {
      results.set(line.index, cleanText);
      continue;
    }
    const arr = bySource.get(picked.sourceLang) || [];
    arr.push({ index: line.index, cleanText });
    bySource.set(picked.sourceLang, arr);
  }

  let googleBlocked = false;
  let myMemoryBlocked = false;

  for (const [sourceLang, groupItems] of bySource.entries()) {
    if (googleBlocked && myMemoryBlocked) break;
    const uniqueToIndices = new Map<string, number[]>();
    for (const gi of groupItems) {
      const list = uniqueToIndices.get(gi.cleanText) || [];
      list.push(gi.index);
      uniqueToIndices.set(gi.cleanText, list);
    }
    const uniqueTexts = Array.from(uniqueToIndices.keys());

    // Compact batches of max 10 lines for clean 1:1 newline alignment
    const batches: string[][] = [];
    let cur: string[] = [];
    let curLen = 0;
    for (const txt of uniqueTexts) {
      if (cur.length > 0 && (cur.length >= 10 || curLen + txt.length + 1 > 750)) {
        batches.push(cur);
        cur = [];
        curLen = 0;
      }
      cur.push(txt);
      curLen += txt.length + 1;
    }
    if (cur.length > 0) batches.push(cur);

    for (const batch of batches) {
      if (googleBlocked && myMemoryBlocked) break;

      let batchHandled = false;
      if (batch.length > 1 && !googleBlocked) {
        const out = await fetchBrowserGoogleGtx(batch.join('\n'), sourceLang, targetCode);
        if (out.blocked) {
          googleBlocked = true;
        } else if (out.text) {
          const splitOut = out.text.split(/\r?\n/).map((s) => s.trim());
          if (splitOut.length === batch.length && splitOut.every((s) => s.length > 0)) {
            batch.forEach((srcText, i) => {
              const tr = splitOut[i];
              if (tr) {
                (uniqueToIndices.get(srcText) || []).forEach((idx) => results.set(idx, tr));
              }
            });
            batchHandled = true;
          }
        }
      }

      if (!batchHandled) {
        // Fallback to single-line GTX -> MyMemory (4 concurrent max)
        for (let i = 0; i < batch.length; i += 4) {
          if (googleBlocked && myMemoryBlocked) break;
          const slice = batch.slice(i, i + 4);
          await Promise.all(
            slice.map(async (srcText) => {
              let tr: string | null = null;
              if (!googleBlocked) {
                const gOut = await fetchBrowserGoogleGtx(srcText, sourceLang, targetCode);
                if (gOut.blocked) googleBlocked = true;
                else tr = gOut.text;
              }
              if (!tr && !myMemoryBlocked) {
                const mOut = await fetchBrowserMyMemory(srcText, sourceLang, targetCode);
                if (mOut.blocked) myMemoryBlocked = true;
                else tr = mOut.text;
              }
              if (tr) {
                (uniqueToIndices.get(srcText) || []).forEach((idx) => results.set(idx, tr!));
              }
            })
          );
        }
      }
    }
  }

  return results;
}
