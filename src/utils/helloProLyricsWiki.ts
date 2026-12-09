import * as wanakana from 'wanakana';
import { estimateVocalMoraCount, isLikelyEnglishText } from './offlineJapaneseTranslator';

export interface WikiColorSegment {
  text: string;
  color: string;
}

export interface HelloProWikiLyricsResult {
  pageTitle: string;
  title: string;
  jpTitle: string;
  artist: string;
  wikiUrl: string;
  spotifyTrackId?: string;
  coverUrl?: string;
  japaneseLines: string[];
  romajiLines: string[];
  englishLines: string[];
  japaneseStanzaBreaks: boolean[];
  romajiStanzaBreaks: boolean[];
  englishStanzaBreaks: boolean[];
  romajiColoredLines: WikiColorSegment[][];
  japaneseColoredLines: WikiColorSegment[][];
  hasColorCoding: boolean;
  pairedRomajiToJp: Map<number, string>;
  pairedJpToRomaji: Map<number, string>;
  pairedRomajiToJpIdx: Map<number, number>;
  pairedJpToRomajiIdx: Map<number, number>;
  pairedRomajiToEnglish: Map<number, string>;
  pairedJpToEnglish: Map<number, string>;
}

const WIKI_API_BASE = 'https://helloprolyrics.fandom.com/api.php';
const WIKI_BASE_URL = 'https://helloprolyrics.fandom.com/wiki/';
const WIKI_CACHE_TTL_MS = 30 * 60 * 1000;
const WIKI_NEG_CACHE_TTL_MS = 20 * 1000;

const wikiSearchCache = new Map<
  string,
  { result: HelloProWikiLyricsResult | null; cachedAt: number }
>();
const wikiPageCache = new Map<
  string,
  { result: HelloProWikiLyricsResult | null; cachedAt: number }
>();

/**
 * Canonical artist/group aliases mapping Japanese / short / year-suffixed names
 * (e.g. "モーニング娘。'24", "アンジュルム", "℃-ute") to Hello! Project Lyrics Wiki names.
 */
const HELLO_PRO_GROUP_ALIASES: Array<{ pattern: RegExp; canonical: string; tokens: string[] }> = [
  {
    pattern: /モーニング娘|morning\s*musume|momusu/i,
    canonical: 'Morning Musume',
    tokens: ['morning', 'musume', 'momusu', 'モーニング娘'],
  },
  {
    pattern: /アンジュルム|angerme|スマイレージ|s\/?mileage/i,
    canonical: 'ANGERME',
    tokens: ['angerme', 'smileage', 's/mileage', 'アンジュルム', 'スマイレージ'],
  },
  {
    pattern: /juice\s*[=＝]\s*juice|ジュース\s*[=＝・]?\s*ジュース/i,
    canonical: 'Juice=Juice',
    tokens: ['juice=juice', 'juice', 'ジュース'],
  },
  {
    pattern: /つばきファクトリー|tsubaki\s*factory/i,
    canonical: 'Tsubaki Factory',
    tokens: ['tsubaki', 'factory', 'つばきファクトリー'],
  },
  {
    pattern: /beyooooonds|ビヨーンズ|chica\s*tetsu|雨ノ森|seasoningS/i,
    canonical: 'BEYOOOOONDS',
    tokens: ['beyooooonds', 'beyooonds', 'ビヨーンズ'],
  },
  {
    pattern: /ocha\s*norma|オチャノーマ|おちゃのーま/i,
    canonical: 'OCHA NORMA',
    tokens: ['ocha', 'norma', 'オチャノーマ'],
  },
  {
    pattern: /ロージークロニクル|rosy\s*chronicle/i,
    canonical: 'Rosy Chronicle',
    tokens: ['rosy', 'chronicle', 'ロージークロニクル'],
  },
  {
    pattern: /℃-ute|c-ute|°c-ute|キュート/i,
    canonical: '°C-ute',
    tokens: ['c-ute', '°c-ute', '℃-ute', 'cute', 'キュート'],
  },
  {
    pattern: /berryz工房|berryz\s*koubou|ベリーズ工房/i,
    canonical: 'Berryz Koubou',
    tokens: ['berryz', 'koubou', 'berryz工房'],
  },
  {
    pattern: /こぶしファクトリー|kobushi\s*factory/i,
    canonical: 'Kobushi Factory',
    tokens: ['kobushi', 'factory', 'こぶしファクトリー'],
  },
  {
    pattern: /カントリー[・\s]?ガールズ|country\s*girls|カントリー娘/i,
    canonical: 'Country Girls',
    tokens: ['country', 'girls', 'musume', 'カントリー'],
  },
  {
    pattern: /buono!|ボーノ/i,
    canonical: 'Buono!',
    tokens: ['buono', 'ボーノ'],
  },
  {
    pattern: /メロン記念日|melon\s*kinenbi/i,
    canonical: 'Melon Kinenbi',
    tokens: ['melon', 'kinenbi', 'メロン記念日'],
  },
  {
    pattern: /松浦亜弥|matsuura\s*aya|ayaya/i,
    canonical: 'Matsuura Aya',
    tokens: ['matsuura', 'aya', '松浦亜弥'],
  },
  {
    pattern: /後藤真希|goto\s*maki|gomaki/i,
    canonical: 'Goto Maki',
    tokens: ['goto', 'maki', '後藤真希'],
  },
  {
    pattern: /藤本美貴|fujimoto\s*miki|mikitty/i,
    canonical: 'Fujimoto Miki',
    tokens: ['fujimoto', 'miki', '藤本美貴'],
  },
  {
    pattern: /ハロプロ研修生|hello\s*pro\s*kenshuusei/i,
    canonical: 'Hello Pro Kenshuusei',
    tokens: ['kenshuusei', 'ハロプロ研修生'],
  },
  {
    pattern: /ドリーム\s*モーニング娘|dream\s*morning\s*musume/i,
    canonical: 'Dream Morning Musume',
    tokens: ['dream', 'morning', 'musume'],
  },
  {
    pattern: /タンポポ|tanpopo/i,
    canonical: 'Tanpopo',
    tokens: ['tanpopo', 'タンポポ'],
  },
  {
    pattern: /プッチモニ|petitmoni/i,
    canonical: 'Petitmoni',
    tokens: ['petitmoni', 'プッチモニ'],
  },
  {
    pattern: /ミニモニ|minimoni/i,
    canonical: 'Minimoni',
    tokens: ['minimoni', 'ミニモニ'],
  },
  {
    pattern: /美勇伝|v-u-den|biyuuden/i,
    canonical: 'v-u-den',
    tokens: ['v-u-den', 'biyuuden', '美勇伝'],
  },
  {
    pattern: /道重さゆみ|michishige\s*sayumi/i,
    canonical: 'Michishige Sayumi',
    tokens: ['michishige', 'sayumi', '道重さゆみ'],
  },
  {
    pattern: /鈴木愛理|suzuki\s*airi/i,
    canonical: 'Suzuki Airi',
    tokens: ['suzuki', 'airi', '鈴木愛理'],
  },
  {
    pattern: /宮本佳林|miyamoto\s*karin/i,
    canonical: 'Miyamoto Karin',
    tokens: ['miyamoto', 'karin', '宮本佳林'],
  },
  {
    pattern: /佐藤優樹|sato\s*masaki/i,
    canonical: 'Sato Masaki',
    tokens: ['sato', 'masaki', '佐藤優樹'],
  },
  {
    pattern: /太陽とシスコムーン|taiyou\s*to\s*ciscomoon/i,
    canonical: 'Taiyou to Ciscomoon',
    tokens: ['taiyou', 'ciscomoon', '太陽とシスコムーン'],
  },
  {
    pattern: /真野恵里菜|mano\s*erina/i,
    canonical: 'Mano Erina',
    tokens: ['mano', 'erina', '真野恵里菜'],
  },
];

function decodeHtmlEntitiesBasic(str: string): string {
  return (str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    });
}

function normalizeMatchStr(str: string): string {
  return (str || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/℃/g, 'c')
    .replace(/['’]\d{2}\b/g, '') // strip apostrophe-year suffixes like '24, '25 without stripping standalone numbers like "21"
    .replace(/[^\p{L}\p{N}]/gu, '');
}

function tokenizeWords(str: string): string[] {
  return (str || '')
    .toLowerCase()
    .replace(/['’]?\d{2}\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

const WIKI_NOISE_TAG_RE =
  /(?:official\s*(?:music\s*)?video|official\s*(?:lyric\s*)?video|official\s*audio|official\s*visualizer|music\s*(?:video|clip)|lyric\s*video|lyrics?|promotion\s*edit|promo(?:tional)?\s*(?:edit|ver\.?)|special\s*(?:edit|ver\.?(?:sion)?)|close[- ]?up(?:\s*(?:edit|ver\.?))?|limited\s*edit(?:ion)?|director'?s\s*cut|dance\s*(?:shot|practice|ver\.?)(?:\s*ver\.?)?|solo\s*(?:angle\s*)?ver\.?|another\s*ver\.?|lip\s*ver\.?|new\s*vocal\s*ver\.?|vocal\s*ver\.?|album\s*ver\.?|single\s*ver\.?|original\s*ver\.?|full\s*ver\.?(?:sion)?|short\s*ver\.?(?:sion)?|1\s*chorus(?:\s*ver\.?)?|tv\s*size(?:\s*ver\.?)?|movie\s*edit|stage\s*mix|4k(?:\s*ai)?\s*upscale|live\s*(?:at|ver\.?)|concert(?:\s+\d{4})?|\bm\/?v\b|\bopv\b|\bpv\b|off\s*vocal|instrumental|ショート\s*ver\.?|プロモーション|スペシャル|ミュージック\s*ビデオ|歌詞(?:付き)?|歌割り|パート(?:分け|・歌詞)?|現メンバー中心|リップ)/i;

function cleanWikiNoiseFromTitle(raw: string): string {
  let out = (raw || '')
    .replace(/【[^】]*】/g, ' ')
    .replace(/［[^］]*］/g, ' ');

  // Iteratively strip innermost parens/brackets that contain YouTube release/edit noise tags (handles nested parens!)
  for (let pass = 0; pass < 4; pass++) {
    const prev = out;
    out = out
      .replace(/[（(]([^()（）]*)[)）]/g, (full, inner) => {
        const t = String(inner || '').trim();
        if (!t) return ' ';
        if (WIKI_NOISE_TAG_RE.test(t) && t.length <= 120) return ' ';
        // Also strip enclosing paren left behind when inner noise paren was removed, e.g. "(Juice=Juice [Pop Music])"
        if (/\[[^\]]+\]/.test(t) && /『[^』]+』|「[^」]+」/.test(out)) return ' ';
        return full;
      })
      .replace(/\[([^\[\]]*)\]/g, (full, inner) => {
        const t = String(inner || '').trim();
        if (!t) return ' ';
        if (WIKI_NOISE_TAG_RE.test(t) && t.length <= 100) return ' ';
        return full;
      });
    if (out === prev) break;
  }

  return out
    .replace(/(?:^|[\s\-–—\/|~〜]+)(?:official\s*(?:music\s*)?video|music\s*(?:clip|video)|lyric\s*video|promotion\s*edit|promo\s*edit|special\s*edit|close[- ]?up(?:\s*(?:edit|ver\.?))?|dance\s*(?:shot|practice)(?:\s*ver\.?)?|1\s*chorus|short\s*ver\.?|full\s*ver\.?|\bm\/?v\b|\bopv\b|\bpv\b)(?=$|[\s\-–—\/|~〜(（\[])/gi, ' ')
    .replace(/[\s\-–—]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveHelloProArtistCanonical(rawArtist: string): {
  canonical: string;
  tokens: string[];
} | null {
  const trimmed = (rawArtist || '').trim();
  if (!trimmed) return null;
  for (const entry of HELLO_PRO_GROUP_ALIASES) {
    if (entry.pattern.test(trimmed)) {
      return { canonical: entry.canonical, tokens: entry.tokens };
    }
  }
  return null;
}

/**
 * Strips Hello! Project member color tags ([Na/Is/Ii/...], <small>[...]</small>),
 * section headers, and HTML markup from a single lyric line while preserving
 * backing vocals like (Wow×4), (fu-fu-), (Yeah).
 */
export function cleanHelloProWikiLine(rawHtmlLine: string): string {
  let line = rawHtmlLine || '';

  // Remove <small>[...]</small> member callout tags cleanly BEFORE stripping HTML tags
  line = line.replace(/<small[^>]*>\s*\[[\s\S]*?\]\s*<\/small>/gi, ' ');
  line = line.replace(/<[^>]+>/g, '');
  line = decodeHtmlEntitiesBasic(line);

  line = line
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u00A0/g, ' ')
    .trim();
  if (!line) return '';

  // Remove any remaining bracketed/lenticular/curly member or note tags anywhere in the line
  line = line
    .replace(/\[[^\]]{1,160}\]/g, ' ')
    .replace(/【[^】]{1,160}】/g, ' ')
    .replace(/\{[^}]{1,160}\}/g, ' ')
    .trim();

  if (!line) return '';

  // Clean standalone section/group annotations
  if (
    /^(?:all|everyone|both|全員|みんな|solo|chorus|verse(?:\s*\d+)?|pre-?chorus|bridge|intro|outro|interlude|instrumental|note:|translation|japanese|romaji)$/i.test(
      line
    )
  ) {
    return '';
  }

  // Strip leading "Member:" speaker prefix and normalize spacing
  line = line
    .replace(/^(?:All|Everyone|Both|全員|みんな)\s*[:：]\s+/i, '')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (/^[-=_*~♪♫★☆•・\s]+$/.test(line)) return '';
  return line;
}

const CSS_COLOR_NAME_TO_HEX: Record<string, string> = {
  white: '#FFFFFF',
  black: '#000000',
  red: '#FF0000',
  blue: '#0000FF',
  green: '#008000',
  yellow: '#FFFF00',
  orange: '#FFA500',
  pink: '#FFC0CB',
  purple: '#800080',
  hotpink: '#FF69B4',
  deeppink: '#FF1493',
  lightpink: '#FFB6C1',
  skyblue: '#87CEEB',
  lightblue: '#ADD8E6',
  deepskyblue: '#00BFFF',
  dodgerblue: '#1E90FF',
  royalblue: '#4169E1',
  lavender: '#E6E6FA',
  violet: '#EE82EE',
  plum: '#DDA0DD',
  magenta: '#FF00FF',
  fuchsia: '#FF00FF',
  cyan: '#00FFFF',
  aqua: '#00FFFF',
  turquoise: '#40E0D0',
  teal: '#008080',
  lime: '#00FF00',
  limegreen: '#32CD32',
  lightgreen: '#90EE90',
  gold: '#FFD700',
  coral: '#FF7F50',
  salmon: '#FA8072',
  crimson: '#DC143C',
  indigo: '#4B0082',
  maroon: '#800000',
  navy: '#000080',
  olive: '#808000',
  khaki: '#F0E68C',
  silver: '#C0C0C0',
  gray: '#808080',
  grey: '#808080',
  lightgray: '#D3D3D3',
  lightgrey: '#D3D3D3',
};

function normalizeCssColorToHex(rawColor: string | null | undefined): string | null {
  const c = (rawColor || '').trim().replace(/\s*!important$/i, '').trim().toLowerCase();
  if (!c || c === 'inherit' || c === 'initial' || c === 'unset' || c === 'transparent' || c === 'currentcolor') {
    return null;
  }
  const hex6 = c.match(/^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/i);
  if (hex6) return `#${hex6[1].toUpperCase()}`;

  const hex3 = c.match(/^#([0-9a-f])([0-9a-f])([0-9a-f])$/i);
  if (hex3) {
    return `#${hex3[1]}${hex3[1]}${hex3[2]}${hex3[2]}${hex3[3]}${hex3[3]}`.toUpperCase();
  }

  const rgb = c.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i);
  if (rgb) {
    const clampHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0').toUpperCase();
    return `#${clampHex(Number(rgb[1]))}${clampHex(Number(rgb[2]))}${clampHex(Number(rgb[3]))}`;
  }

  if (CSS_COLOR_NAME_TO_HEX[c]) {
    return CSS_COLOR_NAME_TO_HEX[c];
  }
  return null;
}

function finalizeColoredSegmentLine(rawSegments: WikiColorSegment[]): {
  lineText: string;
  segments: WikiColorSegment[];
} | null {
  if (!rawSegments || rawSegments.length === 0) return null;

  // Step 1: Normalize whitespace and strip stray inline bracket tags per segment
  let cleanedSegs: WikiColorSegment[] = rawSegments
    .map((seg) => ({
      text: seg.text
        .replace(/\[[^\]]{1,160}\]/g, ' ')
        .replace(/【[^】]{1,160}】/g, ' ')
        .replace(/\{[^}]{1,160}\}/g, ' ')
        .replace(/\s+/g, ' '),
      color: seg.color || '#FFFFFF',
    }))
    .filter((s) => s.text.length > 0);

  if (cleanedSegs.length === 0) return null;

  // Step 2: Trim leading and trailing whitespace across the line
  while (cleanedSegs.length > 0) {
    cleanedSegs[0].text = cleanedSegs[0].text.replace(/^\s+/, '');
    if (cleanedSegs[0].text.length === 0) cleanedSegs.shift();
    else break;
  }
  while (cleanedSegs.length > 0) {
    const lastIdx = cleanedSegs.length - 1;
    cleanedSegs[lastIdx].text = cleanedSegs[lastIdx].text.replace(/\s+$/, '');
    if (cleanedSegs[lastIdx].text.length === 0) cleanedSegs.pop();
    else break;
  }
  if (cleanedSegs.length === 0) return null;

  // Step 3: Strip leading "All:" / "Everyone:" / "Both:" prefix on the first segment
  cleanedSegs[0].text = cleanedSegs[0].text.replace(/^(?:All|Everyone|Both|全員|みんな)\s*[:：]\s+/i, '');

  // Step 4: Normalize "( " and " )" across segments and collapse duplicate boundary spaces
  for (let i = 0; i < cleanedSegs.length; i++) {
    cleanedSegs[i].text = cleanedSegs[i].text
      .replace(/\(\s+/g, '(')
      .replace(/\s+\)/g, ')');
    if (i > 0) {
      const prev = cleanedSegs[i - 1].text;
      if ((/\s$/.test(prev) || /\($/.test(prev)) && /^\s+/.test(cleanedSegs[i].text)) {
        cleanedSegs[i].text = cleanedSegs[i].text.replace(/^\s+/, '');
      }
      if (/\s$/.test(prev) && /^\)/.test(cleanedSegs[i].text)) {
        cleanedSegs[i - 1].text = prev.replace(/\s+$/, '');
      }
    }
  }

  cleanedSegs = cleanedSegs.filter((s) => s.text.length > 0);
  if (cleanedSegs.length === 0) return null;

  // Step 5: Merge adjacent segments sharing the exact same color
  const merged: WikiColorSegment[] = [];
  for (const seg of cleanedSegs) {
    if (merged.length > 0 && merged[merged.length - 1].color === seg.color) {
      merged[merged.length - 1].text += seg.text;
    } else {
      merged.push({ ...seg });
    }
  }

  const lineText = merged
    .map((s) => s.text)
    .join('')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!lineText) return null;

  if (
    /^(?:all|everyone|both|全員|みんな|solo|chorus|verse(?:\s*\d+)?|pre-?chorus|bridge|intro|outro|interlude|instrumental|note:|translation|japanese|romaji)$/i.test(
      lineText
    ) ||
    /^[-=_*~♪♫★☆•・\s]+$/.test(lineText)
  ) {
    return null;
  }

  return { lineText, segments: merged };
}

function extractColoredPoemLines(poemHtml: string): {
  lines: string[];
  stanzaBreaks: boolean[];
  coloredLines: WikiColorSegment[][];
  sawColorSpan: boolean;
} {
  if (!poemHtml) return { lines: [], stanzaBreaks: [], coloredLines: [], sawColorSpan: false };

  // Strip <small>[...]</small> member callout tags cleanly without crossing into unrelated </small> tags
  let workHtml = poemHtml
    .replace(/<small\b[^>]*>\s*\[(?:(?!<\/small>)[\s\S])*?\]\s*<\/small>/gi, ' ')
    .replace(/<rp\b[^>]*>[\s\S]*?<\/rp>/gi, '')
    .replace(/<rt\b[^>]*>[\s\S]*?<\/rt>/gi, '');

  const lines: string[] = [];
  const stanzaBreaks: boolean[] = [];
  const coloredLines: WikiColorSegment[][] = [];
  let currentLineSegs: WikiColorSegment[] = [];
  const tagStack: Array<{ tag: 'span' | 'font'; color: string | null }> = [];
  let sawColorSpan = false;
  let pendingStanzaBreak = false;

  const flushLine = () => {
    const hadContent = currentLineSegs.some((s) => s.text.trim().length > 0);
    const finalized = finalizeColoredSegmentLine(currentLineSegs);
    currentLineSegs = [];
    if (finalized) {
      lines.push(finalized.lineText);
      stanzaBreaks.push(lines.length > 1 ? pendingStanzaBreak : false);
      coloredLines.push(finalized.segments);
      pendingStanzaBreak = false;
    } else if (!hadContent && lines.length > 0) {
      pendingStanzaBreak = true;
    }
  };

  const tokenRegex = /<[^>]+>|[^<]+/g;
  let m: RegExpExecArray | null;
  while ((m = tokenRegex.exec(workHtml)) !== null) {
    const token = m[0];
    if (token.startsWith('<')) {
      const lower = token.toLowerCase();
      if (/^<br\b/.test(lower)) {
        flushLine();
      } else if (/^<\/?(?:p|div|li|h[1-6])\b/.test(lower)) {
        flushLine();
        if (/^<p\b/.test(lower) && lines.length > 0) {
          pendingStanzaBreak = true;
        }
      } else if (/^<(span|font)\b/.test(lower) && !/\/>\s*$/.test(lower)) {
        const tagName = lower.startsWith('<font') ? 'font' : 'span';
        const styleColorMatch = token.match(/\bstyle\s*=\s*["'][^"']*\bcolor\s*:\s*([^;"']+)/i);
        const attrColorMatch = tagName === 'font' ? token.match(/\bcolor\s*=\s*["']?([^"'\s>]+)/i) : null;
        const parsedHex = normalizeCssColorToHex(styleColorMatch?.[1] || attrColorMatch?.[1]);
        if (parsedHex !== null) {
          sawColorSpan = true;
        }
        const parentColor = tagStack.length > 0 ? tagStack[tagStack.length - 1].color : null;
        tagStack.push({
          tag: tagName,
          color: parsedHex !== null ? parsedHex : parentColor,
        });
      } else if (/^<\/(span|font)\b/.test(lower)) {
        const closeTag = lower.startsWith('</font') ? 'font' : 'span';
        for (let idx = tagStack.length - 1; idx >= 0; idx--) {
          if (tagStack[idx].tag === closeTag) {
            tagStack.splice(idx, 1);
            break;
          }
        }
      }
      continue;
    }

    const decoded = decodeHtmlEntitiesBasic(token)
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/\r?\n/g, ' ');
    if (!decoded) continue;

    const activeColor = (tagStack.length > 0 ? tagStack[tagStack.length - 1].color : null) || '#FFFFFF';
    currentLineSegs.push({ text: decoded, color: activeColor });
  }
  flushLine();

  return { lines, stanzaBreaks, coloredLines, sawColorSpan };
}

function extractPoemLinesFromHtmlSegment(poemHtml: string): {
  lines: string[];
  stanzaBreaks: boolean[];
} {
  if (!poemHtml) return { lines: [], stanzaBreaks: [] };
  const normalized = poemHtml
    .replace(/<\/p>\s*<p[^>]*>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?p[^>]*>/gi, '\n');

  const lines: string[] = [];
  const stanzaBreaks: boolean[] = [];
  let sawBlank = false;
  for (const rawLine of normalized.split(/\r?\n/)) {
    const cleaned = cleanHelloProWikiLine(rawLine);
    if (cleaned) {
      lines.push(cleaned);
      stanzaBreaks.push(lines.length > 1 ? sawBlank : false);
      sawBlank = false;
    } else if (lines.length > 0) {
      sawBlank = true;
    }
  }
  return { lines, stanzaBreaks };
}

function stripBalancedDivFromIndex(html: string, startIdx: number): string {
  if (startIdx < 0 || startIdx >= html.length) return '';
  let depth = 0;
  let i = startIdx;
  while (i < html.length) {
    const nextOpen = html.indexOf('<div', i);
    const nextClose = html.indexOf('</div>', i);
    if (nextClose === -1) break;
    if (nextOpen !== -1 && nextOpen < nextClose) {
      depth++;
      i = nextOpen + 4;
    } else {
      depth--;
      i = nextClose + 6;
      if (depth <= 0) {
        return html.slice(startIdx, i);
      }
    }
  }
  return html.slice(startIdx, startIdx + 25000);
}

/**
 * Normalizes a line into approximate phonetics/romaji for fuzzy cross-script pairing
 * between Japanese and Romaji columns on the same Hello! Project Lyrics Wiki page.
 */
function lineToComparisonRomaji(line: string): string {
  const clean = (line || '').trim();
  if (!clean) return '';
  const hasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(clean);
  if (!hasJp) {
    return clean.toLowerCase().replace(/[^a-z0-9]/g, '');
  }
  // Convert kana portion to romaji + keep English substrings
  const rom = wanakana.toRomaji(clean);
  return rom.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function bigramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) {
    return a[0] === b[0] ? 0.5 : 0;
  }
  const setA = new Set<string>();
  for (let i = 0; i < a.length - 1; i++) setA.add(a.slice(i, i + 2));
  let hits = 0;
  for (let i = 0; i < b.length - 1; i++) {
    if (setA.has(b.slice(i, i + 2))) hits++;
  }
  return (2 * hits) / (a.length - 1 + (b.length - 1));
}

function buildCrossScriptLineMaps(
  japaneseLines: string[],
  romajiLines: string[]
): {
  pairedRomajiToJp: Map<number, string>;
  pairedJpToRomaji: Map<number, string>;
  pairedRomajiToJpIdx: Map<number, number>;
  pairedJpToRomajiIdx: Map<number, number>;
} {
  const pairedRomajiToJp = new Map<number, string>();
  const pairedJpToRomaji = new Map<number, string>();
  const pairedRomajiToJpIdx = new Map<number, number>();
  const pairedJpToRomajiIdx = new Map<number, number>();

  if (japaneseLines.length === 0 || romajiLines.length === 0) {
    return { pairedRomajiToJp, pairedJpToRomaji, pairedRomajiToJpIdx, pairedJpToRomajiIdx };
  }

  if (japaneseLines.length === romajiLines.length) {
    for (let i = 0; i < romajiLines.length; i++) {
      pairedRomajiToJp.set(i, japaneseLines[i]);
      pairedJpToRomaji.set(i, romajiLines[i]);
      pairedRomajiToJpIdx.set(i, i);
      pairedJpToRomajiIdx.set(i, i);
    }
    return { pairedRomajiToJp, pairedJpToRomaji, pairedRomajiToJpIdx, pairedJpToRomajiIdx };
  }

  const N = romajiLines.length;
  const M = japaneseLines.length;
  const jpComp = japaneseLines.map(lineToComparisonRomaji);
  const romComp = romajiLines.map(lineToComparisonRomaji);
  const jpHasKanjiOrKana = japaneseLines.map((l) => /[\u3040-\u30ff\u4e00-\u9faf]/.test(l));
  const romIsPureEn = romajiLines.map((l) => isLikelyEnglishText(l));
  const isRomRepeat = romajiLines.map(
    (l, i) => i > 0 && normalizeStrictCompact(l) !== '' && normalizeStrictCompact(l) === normalizeStrictCompact(romajiLines[i - 1])
  );

  // Monotonic DP alignment between Romaji (N) and Japanese (M) so lines never go backward or collide
  const NEG_INF = -1e9;
  const cols = M + 1;
  const dp = new Float64Array((N + 1) * (M + 1)).fill(NEG_INF);
  const bt = new Uint8Array((N + 1) * (M + 1)); // 1 = 1:1, 2 = skip romaji, 3 = skip jp
  dp[0] = 0;

  for (let i = 0; i <= N; i++) {
    for (let j = 0; j <= M; j++) {
      const cur = dp[i * cols + j];
      if (cur <= NEG_INF / 2) continue;

      if (i < N && j < M) {
        const rawSim = bigramSimilarity(romComp[i], jpComp[j]);
        const posDiff = Math.abs(i / Math.max(1, N - 1) - j / Math.max(1, M - 1));
        const mismatchPenalty = romIsPureEn[i] && jpHasKanjiOrKana[j] && rawSim < 0.5 ? -0.9 : 0;
        const matchScore = rawSim >= 0.25 ? rawSim * 2.8 : rawSim * 0.8 - 0.15;
        const nextVal = cur + matchScore + mismatchPenalty - posDiff * 0.12;
        const idxNext = (i + 1) * cols + (j + 1);
        if (nextVal > dp[idxNext]) {
          dp[idxNext] = nextVal;
          bt[idxNext] = 1;
        }
      }

      if (i < N) {
        // Pure English lines (like rap verses) or consecutive repeats skip cleanly with minimal penalty
        const skipPenalty = romIsPureEn[i] ? 0.01 : isRomRepeat[i] ? 0.02 : 0.28;
        const nextVal = cur - skipPenalty;
        const idxNext = (i + 1) * cols + j;
        if (nextVal > dp[idxNext]) {
          dp[idxNext] = nextVal;
          bt[idxNext] = 2;
        }
      }

      if (j < M) {
        const nextVal = cur - 0.28;
        const idxNext = i * cols + (j + 1);
        if (nextVal > dp[idxNext]) {
          dp[idxNext] = nextVal;
          bt[idxNext] = 3;
        }
      }
    }
  }

  let ci = N;
  let cj = M;
  while (ci > 0 || cj > 0) {
    const op = bt[ci * cols + cj];
    if (op === 1 && ci > 0 && cj > 0) {
      const rIdx = ci - 1;
      const jIdx = cj - 1;
      const rawSim = bigramSimilarity(romComp[rIdx], jpComp[jIdx]);
      const blockedEnOnJp = romIsPureEn[rIdx] && jpHasKanjiOrKana[jIdx] && rawSim < 0.5;
      if (!blockedEnOnJp && rawSim >= 0.2) {
        pairedRomajiToJp.set(rIdx, japaneseLines[jIdx]);
        pairedRomajiToJpIdx.set(rIdx, jIdx);
        pairedJpToRomaji.set(jIdx, romajiLines[rIdx]);
        pairedJpToRomajiIdx.set(jIdx, rIdx);
      }
      ci -= 1;
      cj -= 1;
    } else if (op === 2 && ci > 0) {
      ci -= 1;
    } else if (op === 3 && cj > 0) {
      cj -= 1;
    } else {
      break;
    }
  }

  // Inherit JP line strictly for consecutive identical repeats (e.g., "Good bye..." x3)
  for (let i = 1; i < N; i++) {
    if (!pairedRomajiToJp.has(i) && isRomRepeat[i] && pairedRomajiToJp.has(i - 1)) {
      pairedRomajiToJp.set(i, pairedRomajiToJp.get(i - 1)!);
      const prevJ = pairedRomajiToJpIdx.get(i - 1);
      if (typeof prevJ === 'number') pairedRomajiToJpIdx.set(i, prevJ);
    }
  }

  return { pairedRomajiToJp, pairedJpToRomaji, pairedRomajiToJpIdx, pairedJpToRomajiIdx };
}

const VOCALIZATION_ONLY_RE =
  /^(?:[\(\[]?\s*(?:woah|whoa|oh+|ah+|ooh+|eh+|uh+|hmm+|la+|na+|da+|ra+|fu+|hey|yeah|ye+ah+|uh-?huh|wow+)\s*[\)\]]?[\s~!?.…×x0-9\-]*)+$/i;

function isVocalizationLine(line: string): boolean {
  const clean = (line || '').trim();
  return clean.length > 0 && VOCALIZATION_ONLY_RE.test(clean);
}

function extractLoanAndEnglishWords(line: string): string[] {
  return (line || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
}

function computeSourceToEnglishAnchorSim(
  srcLine: string,
  enLine: string,
  companionLine?: string
): number {
  const srcCompact = normalizeStrictCompact(srcLine);
  const enCompact = normalizeStrictCompact(enLine);
  if (!srcCompact || !enCompact) return 0;

  let best = 0;

  // 1. Direct English/Latin comparison (handles rap verses, "Good bye...", "(Just Breaking My Heart)")
  const srcAscii = srcLine.toLowerCase().replace(/\([^)]*(?:uh-?huh|yeah|ah|ooh)[^)]*\)/gi, ' ').replace(/[^a-z0-9]/g, '');
  const enAscii = enLine.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (srcAscii.length >= 4 && enAscii.length >= 4) {
    const asciiSim = bigramSimilarity(srcAscii, enAscii);
    if (isLikelyEnglishText(srcLine)) {
      best = Math.max(best, asciiSim);
    } else if (asciiSim >= 0.45) {
      best = Math.max(best, asciiSim * 0.9);
    }
  }

  // 2. Parenthetical English phrase match (e.g. "sayounara (Just Breaking My Heart)" <-> "Goodbye (just breaking my heart)")
  const srcParens = [...srcLine.matchAll(/[（(]([^()（）]{4,})[)）]/g)].map((m) =>
    m[1].toLowerCase().replace(/[^a-z0-9]/g, '')
  );
  const enParens = [...enLine.matchAll(/[（(]([^()（）]{4,})[)）]/g)].map((m) =>
    m[1].toLowerCase().replace(/[^a-z0-9]/g, '')
  );
  for (const sp of srcParens) {
    if (sp.length < 4) continue;
    for (const ep of enParens) {
      if (ep.length >= 4) {
        best = Math.max(best, bigramSimilarity(sp, ep) * 0.92);
      }
    }
    if (enAscii.includes(sp)) {
      best = Math.max(best, 0.78);
    }
  }

  // 3. Shared English/katakana loanwords (e.g., MEMORII <-> Memory, MEMO <-> note/memo, Good bye <-> goodbye)
  const romEquivalent = /[\u3040-\u30ff\u4e00-\u9faf]/.test(srcLine)
    ? companionLine || wanakana.toRomaji(srcLine)
    : srcLine;
  const srcWords = extractLoanAndEnglishWords(`${srcLine} ${romEquivalent}`);
  const enWords = extractLoanAndEnglishWords(enLine);
  if (srcWords.length > 0 && enWords.length > 0) {
    let wordHits = 0;
    for (const sw of srcWords) {
      for (const ew of enWords) {
        if (sw === ew || (sw.length >= 4 && ew.length >= 4 && sw.slice(0, 4) === ew.slice(0, 4))) {
          wordHits += 1;
          break;
        }
      }
    }
    if (wordHits > 0) {
      const tokenSim = Math.min(0.88, (wordHits * 2) / (srcWords.length + enWords.length) + wordHits * 0.12);
      best = Math.max(best, tokenSim);
    }
  }

  // 4. Vocalization match ("Woah Woah" <-> "Whoa whoa" / "Ooh") vs penalty against substantive lines
  const srcVoc = isVocalizationLine(srcLine);
  const enVoc = isVocalizationLine(enLine);
  if (srcVoc && enVoc) {
    best = Math.max(best, 0.85);
  } else if (srcVoc !== enVoc) {
    best = Math.min(best, 0.05);
  }

  return best;
}

function buildSourceToEnglishMap(params: {
  sourceLines: string[];
  sourceStanzaBreaks: boolean[];
  englishLines: string[];
  englishStanzaBreaks: boolean[];
  companionLines?: Map<number, string>;
  skipEnglishPredicate?: (enIdx: number) => boolean;
}): Map<number, string> {
  const {
    sourceLines,
    sourceStanzaBreaks,
    englishLines,
    englishStanzaBreaks,
    companionLines,
    skipEnglishPredicate,
  } = params;

  const out = new Map<number, string>();
  const N = sourceLines.length;
  const M = englishLines.length;
  if (N === 0 || M === 0) return out;

  if (N === M) {
    for (let i = 0; i < N; i++) {
      if (englishLines[i]) out.set(i, englishLines[i]);
    }
    return out;
  }

  const isSrcRepeat = sourceLines.map(
    (l, i) => i > 0 && normalizeStrictCompact(l) !== '' && normalizeStrictCompact(l) === normalizeStrictCompact(sourceLines[i - 1])
  );
  const isSrcVoc = sourceLines.map((l) => isVocalizationLine(l));
  const isEnVoc = englishLines.map((l) => isVocalizationLine(l));
  const isEnSkipPreferred = englishLines.map((_, j) => Boolean(skipEnglishPredicate?.(j)));

  const simMatrix: number[][] = Array.from({ length: N }, (_, i) =>
    Array.from({ length: M }, (_, j) =>
      computeSourceToEnglishAnchorSim(sourceLines[i], englishLines[j], companionLines?.get(i))
    )
  );

  // Compute normalized stanza positions for gentle structural tie-breaking
  const computeStanzaFracs = (len: number, breaks: boolean[]) => {
    const ids: number[] = [];
    let sId = 0;
    for (let i = 0; i < len; i++) {
      if (i > 0 && breaks[i]) sId++;
      ids.push(sId);
    }
    const maxS = Math.max(1, sId);
    return ids.map((id) => id / maxS);
  };
  const srcStanzaFrac = computeStanzaFracs(N, sourceStanzaBreaks);
  const enStanzaFrac = computeStanzaFracs(M, englishStanzaBreaks);

  const NEG_INF = -1e9;
  const cols = M + 1;
  const dp = new Float64Array((N + 1) * (M + 1)).fill(NEG_INF);
  const bt = new Uint8Array((N + 1) * (M + 1)); // 1 = 1:1, 2 = skip src, 3 = skip en
  dp[0] = 0;

  for (let i = 0; i <= N; i++) {
    for (let j = 0; j <= M; j++) {
      const cur = dp[i * cols + j];
      if (cur <= NEG_INF / 2) continue;

      if (i < N && j < M) {
        const s = simMatrix[i][j];
        const vocMismatchPenalty = isSrcVoc[i] !== isEnVoc[j] ? -0.85 : 0;
        const stanzaMatchBonus =
          Boolean(sourceStanzaBreaks[i]) === Boolean(englishStanzaBreaks[j]) ? 0.08 : 0;
        const stanzaDrift = Math.abs(srcStanzaFrac[i] - enStanzaFrac[j]) * 0.25;
        const matchReward = 0.36 + s * 2.8 + stanzaMatchBonus + vocMismatchPenalty - stanzaDrift;
        const idxNext = (i + 1) * cols + (j + 1);
        if (cur + matchReward > dp[idxNext]) {
          dp[idxNext] = cur + matchReward;
          bt[idxNext] = 1;
        }
      }

      if (i < N) {
        // Repeated hooks ("Good bye..." x3) and pure vocalizations ("Woah Woah") skip without shifting following lines
        const skipSrcCost = isSrcRepeat[i] ? 0.01 : isSrcVoc[i] ? 0.03 : 0.42;
        const idxNext = (i + 1) * cols + j;
        if (cur - skipSrcCost > dp[idxNext]) {
          dp[idxNext] = cur - skipSrcCost;
          bt[idxNext] = 2;
        }
      }

      if (j < M) {
        const skipEnCost = isEnSkipPreferred[j] ? 0.01 : isEnVoc[j] ? 0.03 : 0.42;
        const idxNext = i * cols + (j + 1);
        if (cur - skipEnCost > dp[idxNext]) {
          dp[idxNext] = cur - skipEnCost;
          bt[idxNext] = 3;
        }
      }
    }
  }

  let ci = N;
  let cj = M;
  while (ci > 0 || cj > 0) {
    const op = bt[ci * cols + cj];
    if (op === 1 && ci > 0 && cj > 0) {
      const sIdx = ci - 1;
      const eIdx = cj - 1;
      const vocMismatch = isSrcVoc[sIdx] !== isEnVoc[eIdx] && simMatrix[sIdx][eIdx] < 0.2;
      if (!vocMismatch && englishLines[eIdx]) {
        out.set(sIdx, englishLines[eIdx]);
      }
      ci -= 1;
      cj -= 1;
    } else if (op === 2 && ci > 0) {
      ci -= 1;
    } else if (op === 3 && cj > 0) {
      cj -= 1;
    } else {
      break;
    }
  }

  // Clean handling for skipped source lines WITHOUT ever duplicating unrelated neighboring translations:
  // 1) Consecutive identical line repeats (e.g. "Good bye..." x3) reuse their preceding line's translation
  // 2) Skipped pure vocalizations ("Woah Woah") or already-English lines preserve their own vocalization/English text
  for (let i = 0; i < N; i++) {
    if (out.has(i)) continue;
    if (isSrcRepeat[i] && i > 0 && out.has(i - 1)) {
      out.set(i, out.get(i - 1)!);
    } else if (isSrcVoc[i] || isLikelyEnglishText(sourceLines[i])) {
      out.set(i, sourceLines[i].trim());
    } else {
      out.set(i, '');
    }
  }

  return out;
}

export function parseHelloProWikiHtml(
  html: string,
  pageTitle: string
): HelloProWikiLyricsResult | null {
  if (!html) return null;

  // Skip disambiguation / album / category / non-song pages cleanly
  if (/disambiguation|This article is a stub/i.test(html) && !/id="Lyrics"/i.test(html)) {
    return null;
  }

  const cleanWikiTitleValue = (raw: string): string =>
    decodeHtmlEntitiesBasic((raw || '').replace(/<[^>]+>/g, ' '))
      .replace(/\u3000/g, ' ')
      .replace(/[’‘]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/\[\d+\]|\[[a-z]\]/gi, '')
      .replace(/\s+/g, ' ')
      .replace(/^["'「『]+|["'」』]+$/g, '')
      .trim();

  const stripWikiPageDisambiguation = (raw: string): string =>
    cleanWikiTitleValue(raw)
      .replace(/\s*\/\s*Other\s+Versions?$/i, '')
      .replace(/\s*\(\s*(?:song|single|album|lyrics|track)\s*\)$/i, '')
      .trim();

  // Extract Song Infobox title + Japanese title
  const fallbackPageTitle = stripWikiPageDisambiguation(pageTitle.replace(/_/g, ' '));
  let title = fallbackPageTitle;
  let jpTitle = '';
  const infoboxNameMatch = html.match(/<h2[^>]*data-source="name"[^>]*>([\s\S]*?)<\/h2>/i);
  if (infoboxNameMatch) {
    // Strip ruby furigana <rp>/<rt> BEFORE matching outer parentheses so "(うたかた)" doesn't truncate the Japanese title!
    const nameBlock = infoboxNameMatch[1]
      .replace(/<rp\b[^>]*>[\s\S]*?<\/rp>/gi, '')
      .replace(/<rt\b[^>]*>[\s\S]*?<\/rt>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n');
    const boldMatches = Array.from(nameBlock.matchAll(/<b>([\s\S]*?)<\/b>/gi))
      .map((m) => cleanWikiTitleValue(m[1]))
      .filter(Boolean);
    const nonParensBold = boldMatches.find(
      (b) => !/^[（(][\s\S]*[)）]$/.test(b) && !/^[（(][\u3040-\u30ff\u4e00-\u9faf]/.test(b)
    );
    if (nonParensBold) {
      title = nonParensBold;
    } else if (boldMatches[0]) {
      title = boldMatches[0].replace(/\s*[（(][^()（）]*[\u3040-\u30ff\u4e00-\u9faf][^()（）]*[)）]\s*$/, '').trim() || boldMatches[0];
    } else {
      const firstLine = cleanWikiTitleValue(nameBlock.split('\n')[0] || '');
      const strippedFirst = firstLine
        .replace(/\s*[（(][^()（）]*[\u3040-\u30ff\u4e00-\u9faf][^()（）]*[)）]\s*$/, '')
        .trim();
      if (strippedFirst) title = strippedFirst;
    }

    const namePlain = cleanWikiTitleValue(nameBlock);
    const jpMatch =
      nameBlock.match(/<span[^>]*>\s*(?:<b>)?\s*[（(]([^()（）]+)[)）]\s*(?:<\/b>)?\s*<\/span>/i) ||
      namePlain.match(/[（(]([^()（）]*[\u3040-\u30ff\u4e00-\u9faf][^()（）]*)[)）]/);
    if (jpMatch?.[1]) {
      jpTitle = cleanWikiTitleValue(jpMatch[1]);
    }
  } else {
    // No infobox name block (page title fallback): strip disambiguation group suffix if page title ends with "(Group)"
    title = title.replace(/\s*\([^()]+\)\s*$/, (paren) => {
      const inner = paren.slice(1, -1).trim();
      return resolveHelloProArtistCanonical(inner) ? '' : paren;
    }).trim() || fallbackPageTitle;
  }

  // Extract clean Artist from Infobox or Breadcrumb ("Main Index ➤ Morning Musume ➤ ...")
  const cleanHtmlArtistFragment = (fragment: string): string => {
    const prepped = (fragment || '')
      .replace(/<sup\b[^>]*>[\s\S]*?<\/sup>/gi, '')
      .replace(/<rp\b[^>]*>[\s\S]*?<\/rp>/gi, '')
      .replace(/<rt\b[^>]*>[\s\S]*?<\/rt>/gi, '')
      .replace(/<(?:br\s*\/?|\/p|\/li|\/div)>/gi, ', ')
      .replace(/<a\b[^>]*>/gi, ' ')
      .replace(/<\/a>/gi, ' ');
    const decoded = decodeHtmlEntitiesBasic(prepped.replace(/<[^>]+>/g, ''))
      .replace(/\u3000/g, ' ')
      .replace(/[’‘]/g, "'")
      .replace(/\[\d+\]|\[[a-z]\]/gi, '')
      .replace(/\s*,\s*/g, ', ')
      .replace(/(?:,\s*)+/g, ', ')
      .replace(/^,\s*|,\s*$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!decoded || /^(?:hello!\s*project\s*wiki|up-?front\s*group\s*wiki|main\s*index)$/i.test(decoded)) {
      return '';
    }
    const parts = Array.from(
      new Set(
        decoded
          .split(/\s*,\s*/)
          .map((p) => p.trim())
          .filter(
            (p) =>
              p.length > 0 &&
              !/^(?:hello!\s*project\s*wiki|up-?front\s*group\s*wiki|main\s*index)$/i.test(p)
          )
      )
    );
    return parts.join(', ');
  };

  let artist = '';
  const artistSources = ['artist1', 'artist', 'group', 'unit', 'performer', 'singer'];
  for (const srcKey of artistSources) {
    const match = html.match(
      new RegExp(
        `data-source="${srcKey}\\d*"[^>]*>[\\s\\S]*?<div[^>]*class="[^"]*pi-data-value[^"]*"[^>]*>([\\s\\S]*?)<\\/div>`,
        'i'
      )
    );
    if (match?.[1]) {
      const cleaned = cleanHtmlArtistFragment(match[1]);
      if (cleaned) {
        artist = cleaned;
        break;
      }
    }
  }
  if (!artist) {
    const breadcrumbMatch = html.match(/Main Index<\/a>\s*➤\s*<a[^>]*>([\s\S]*?)<\/a>/i);
    if (breadcrumbMatch?.[1]) {
      artist = cleanHtmlArtistFragment(breadcrumbMatch[1]);
    }
  }

  // Extract optional Spotify Track ID and Cover Image
  const spotifyMatch = html.match(/open\.spotify\.com\/(?:embed\/)?track\/([a-zA-Z0-9]{22})/i);
  const spotifyTrackId = spotifyMatch?.[1] || undefined;

  const coverMatch = html.match(/class="pi-image-thumbnail"[^>]*src="([^"]+)"/i);
  const coverUrl = coverMatch?.[1] ? decodeHtmlEntitiesBasic(coverMatch[1]) : undefined;

  // Locate Japanese Lyrics, Romaji Lyrics, Translation (English) & Color Code blocks from the parsed wiki HTML
  let japaneseLines: string[] = [];
  let romajiLines: string[] = [];
  let englishLines: string[] = [];
  let officialEnglishLines: string[] = [];
  let japaneseStanzaBreaks: boolean[] = [];
  let romajiStanzaBreaks: boolean[] = [];
  let englishStanzaBreaks: boolean[] = [];
  let officialEnglishStanzaBreaks: boolean[] = [];
  let romajiColoredLines: WikiColorSegment[][] = [];
  let japaneseColoredLines: WikiColorSegment[][] = [];
  let jpSawColorSpan = false;
  let hasColorCoding = false;

  const headerRegex = /<div class="lyrics-header"[^>]*>([\s\S]*?)<\/div>/gi;
  let hMatch: RegExpExecArray | null;
  while ((hMatch = headerRegex.exec(html)) !== null) {
    const label = decodeHtmlEntitiesBasic(hMatch[1].replace(/<[^>]+>/g, '')).trim().toLowerCase();
    const afterHeader = html.slice(hMatch.index + hMatch[0].length);
    const bodyRelIdx = afterHeader.search(/<div class="lyrics-body"[^>]*>/i);
    if (bodyRelIdx === -1 || bodyRelIdx > 180) continue;

    const bodyDiv = stripBalancedDivFromIndex(afterHeader, bodyRelIdx);
    const poemRelIdx = bodyDiv.search(/<div class="poem"[^>]*>/i);
    if (poemRelIdx === -1) continue;
    const poemDivFull = stripBalancedDivFromIndex(bodyDiv, poemRelIdx);
    const poemInner = poemDivFull.replace(/^<div[^>]*>/i, '').replace(/<\/div>\s*$/i, '');

    if (label.includes('japanese') && japaneseLines.length === 0) {
      const jpColoredParsed = extractColoredPoemLines(poemInner);
      if (jpColoredParsed.lines.length >= 3) {
        japaneseLines = jpColoredParsed.lines;
        japaneseStanzaBreaks = jpColoredParsed.stanzaBreaks;
        japaneseColoredLines = jpColoredParsed.coloredLines;
        jpSawColorSpan = jpColoredParsed.sawColorSpan || label.includes('color');
      } else {
        const extracted = extractPoemLinesFromHtmlSegment(poemInner);
        if (extracted.lines.length >= 3) {
          japaneseLines = extracted.lines;
          japaneseStanzaBreaks = extracted.stanzaBreaks;
        }
      }
    } else if (label.includes('romaji') && romajiLines.length === 0) {
      const coloredParsed = extractColoredPoemLines(poemInner);
      if (coloredParsed.lines.length >= 3) {
        romajiLines = coloredParsed.lines;
        romajiStanzaBreaks = coloredParsed.stanzaBreaks;
        romajiColoredLines = coloredParsed.coloredLines;
        hasColorCoding = coloredParsed.sawColorSpan || label.includes('color');
      }
    } else if (
      (label === 'translation' ||
        label === 'english' ||
        label.includes('english lyrics') ||
        label.includes('english translation') ||
        (label.includes('translation') && !label.includes('official'))) &&
      englishLines.length === 0
    ) {
      const extractedEn = extractPoemLinesFromHtmlSegment(poemInner);
      if (extractedEn.lines.length >= 3) {
        englishLines = extractedEn.lines;
        englishStanzaBreaks = extractedEn.stanzaBreaks;
      }
    } else if (label.includes('official translation') && officialEnglishLines.length === 0) {
      const extractedOff = extractPoemLinesFromHtmlSegment(poemInner);
      if (extractedOff.lines.length >= 3) {
        officialEnglishLines = extractedOff.lines;
        officialEnglishStanzaBreaks = extractedOff.stanzaBreaks;
      }
    }
  }

  if (englishLines.length === 0 && officialEnglishLines.length > 0) {
    englishLines = officialEnglishLines;
    englishStanzaBreaks = officialEnglishStanzaBreaks;
  }

  hasColorCoding = hasColorCoding || jpSawColorSpan;

  if (japaneseLines.length === 0 && romajiLines.length === 0) {
    return null;
  }

  let {
    pairedRomajiToJp,
    pairedJpToRomaji,
    pairedRomajiToJpIdx,
    pairedJpToRomajiIdx,
  } = buildCrossScriptLineMaps(japaneseLines, romajiLines);

  // Merge English-only lines (e.g. English rap verses present in Romaji + Translation columns but omitted from Japanese Wiki column)
  if (japaneseLines.length > 0 && romajiLines.length > japaneseLines.length) {
    const normalizeEnglishProbe = (s: string) =>
      (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

    const missingEnInserts: Array<{ beforeJpIdx: number; text: string; stanzaBreak: boolean; rIdx: number }> = [];
    for (let rIdx = 0; rIdx < romajiLines.length; rIdx++) {
      if (pairedRomajiToJp.has(rIdx)) continue;
      const rLine = (romajiLines[rIdx] || '').trim();
      if (!rLine || /[\u3040-\u30ff\u4e00-\u9faf]/.test(rLine)) continue;
      if (!/[a-zA-Z]{3,}/.test(rLine) || !isLikelyEnglishText(rLine)) continue;

      let prevJ = -1;
      for (let p = rIdx - 1; p >= 0; p--) {
        const j = pairedRomajiToJpIdx.get(p);
        if (typeof j === 'number') {
          prevJ = j;
          break;
        }
      }
      let nextJ = japaneseLines.length;
      for (let n = rIdx + 1; n < romajiLines.length; n++) {
        const j = pairedRomajiToJpIdx.get(n);
        if (typeof j === 'number') {
          nextJ = j;
          break;
        }
      }
      if (prevJ > nextJ) continue;

      const rComp = normalizeEnglishProbe(rLine);
      let alreadyPresent = false;
      const winStart = Math.max(0, prevJ);
      const winEnd = Math.min(japaneseLines.length - 1, nextJ);
      for (let j = winStart; j <= winEnd; j++) {
        const jComp = normalizeEnglishProbe(japaneseLines[j] || '');
        if (jComp.length >= 4 && rComp.length >= 4 && bigramSimilarity(rComp, jComp) >= 0.55) {
          alreadyPresent = true;
          break;
        }
      }
      if (alreadyPresent) continue;

      const insertBefore = Math.max(0, Math.min(japaneseLines.length, prevJ + 1));
      missingEnInserts.push({
        beforeJpIdx: insertBefore,
        text: rLine,
        stanzaBreak: Boolean(romajiStanzaBreaks[rIdx]),
        rIdx,
      });
    }

    if (missingEnInserts.length > 0) {
      const hasColorRows = japaneseColoredLines.length === japaneseLines.length;
      const mergedJp: string[] = [];
      const mergedBreaks: boolean[] = [];
      const mergedColors: WikiColorSegment[][] = [];

      const insertsByPos = new Map<number, typeof missingEnInserts>();
      for (const ins of missingEnInserts) {
        const list = insertsByPos.get(ins.beforeJpIdx) || [];
        list.push(ins);
        insertsByPos.set(ins.beforeJpIdx, list);
      }

      for (let j = 0; j <= japaneseLines.length; j++) {
        const pending = insertsByPos.get(j);
        if (pending) {
          for (const ins of pending) {
            mergedJp.push(ins.text);
            mergedBreaks.push(ins.stanzaBreak);
            if (hasColorRows) {
              const romSegs = romajiColoredLines[ins.rIdx];
              mergedColors.push(
                romSegs && romSegs.length > 0 ? romSegs : [{ text: ins.text, color: '#FFFFFF' }]
              );
            }
          }
        }
        if (j < japaneseLines.length) {
          mergedJp.push(japaneseLines[j]);
          mergedBreaks.push(Boolean(japaneseStanzaBreaks[j]));
          if (hasColorRows) {
            mergedColors.push(japaneseColoredLines[j]);
          }
        }
      }

      japaneseLines = mergedJp;
      japaneseStanzaBreaks = mergedBreaks;
      if (hasColorRows) {
        japaneseColoredLines = mergedColors;
      }

      ({
        pairedRomajiToJp,
        pairedJpToRomaji,
        pairedRomajiToJpIdx,
        pairedJpToRomajiIdx,
      } = buildCrossScriptLineMaps(japaneseLines, romajiLines));
    }
  }

  let pairedRomajiToEnglish = new Map<number, string>();
  let pairedJpToEnglish = new Map<number, string>();
  if (englishLines.length > 0) {
    if (romajiLines.length > 0) {
      pairedRomajiToEnglish = buildSourceToEnglishMap({
        sourceLines: romajiLines,
        sourceStanzaBreaks: romajiStanzaBreaks,
        englishLines,
        englishStanzaBreaks,
        companionLines: pairedRomajiToJp,
      });
    }
    if (japaneseLines.length > 0) {
      // Detect English-only lines (e.g., rap verses present in Romaji + Translation but omitted in Japanese column)
      const romajiMissingJpEnComps = romajiLines
        .filter((rLine, rIdx) => !pairedRomajiToJp.has(rIdx) && isLikelyEnglishText(rLine))
        .map((rLine) => normalizeStrictCompact(rLine));
      const skipEnglishForJp = (enIdx: number): boolean => {
        if (romajiMissingJpEnComps.length === 0) return false;
        const enComp = normalizeStrictCompact(englishLines[enIdx] || '');
        if (!enComp || enComp.length < 6) return false;
        return romajiMissingJpEnComps.some((rc) => bigramSimilarity(rc, enComp) >= 0.72);
      };

      pairedJpToEnglish = buildSourceToEnglishMap({
        sourceLines: japaneseLines,
        sourceStanzaBreaks: japaneseStanzaBreaks,
        englishLines,
        englishStanzaBreaks,
        companionLines: pairedJpToRomaji,
        skipEnglishPredicate: skipEnglishForJp,
      });
    }
  }

  // If Japanese wiki column had no inline colors but Romaji has member colors, project paired Romaji colors onto Japanese lines
  if (hasColorCoding && !jpSawColorSpan && japaneseLines.length > 0 && romajiColoredLines.length > 0) {
    japaneseColoredLines = japaneseLines.map((jpText, jpIdx) => {
      const romIdx =
        pairedJpToRomajiIdx.get(jpIdx) ??
        (japaneseLines.length === romajiColoredLines.length ? jpIdx : -1);
      const romSegs = romIdx >= 0 && romIdx < romajiColoredLines.length ? romajiColoredLines[romIdx] : null;
      if (!romSegs || romSegs.length === 0) {
        return [{ text: jpText, color: '#FFFFFF' }];
      }
      const voicedSegs = romSegs.filter((s) => s.text.trim().length > 0);
      const uniqueColors = new Set((voicedSegs.length > 0 ? voicedSegs : romSegs).map((s) => s.color || '#FFFFFF'));
      if (uniqueColors.size === 1) {
        return [{ text: jpText, color: [...uniqueColors][0] || '#FFFFFF' }];
      }
      const totalRomChars = Math.max(
        1,
        romSegs.reduce((acc, s) => acc + s.text.replace(/\s+/g, '').length, 0)
      );
      const jpChars = Array.from(jpText);
      const outSegs: WikiColorSegment[] = [];
      let charCursor = 0;
      let romAcc = 0;
      romSegs.forEach((seg, sIdx) => {
        romAcc += seg.text.replace(/\s+/g, '').length;
        const nextCursor =
          sIdx === romSegs.length - 1
            ? jpChars.length
            : Math.max(charCursor, Math.min(jpChars.length, Math.round((romAcc / totalRomChars) * jpChars.length)));
        const sliceText = jpChars.slice(charCursor, nextCursor).join('');
        charCursor = nextCursor;
        if (sliceText.length > 0) {
          outSegs.push({ text: sliceText, color: seg.color || '#FFFFFF' });
        }
      });
      return outSegs.length > 0 ? outSegs : [{ text: jpText, color: romSegs[0]?.color || '#FFFFFF' }];
    });
  } else if (japaneseLines.length > 0 && japaneseColoredLines.length === 0) {
    japaneseColoredLines = japaneseLines.map((t) => [{ text: t, color: '#FFFFFF' }]);
  }

  return {
    pageTitle,
    title,
    jpTitle,
    artist,
    wikiUrl: `${WIKI_BASE_URL}${encodeURIComponent(pageTitle.replace(/ /g, '_'))}`,
    spotifyTrackId,
    coverUrl,
    japaneseLines,
    romajiLines,
    englishLines,
    japaneseStanzaBreaks,
    romajiStanzaBreaks,
    englishStanzaBreaks,
    romajiColoredLines,
    japaneseColoredLines,
    hasColorCoding,
    pairedRomajiToJp,
    pairedJpToRomaji,
    pairedRomajiToJpIdx,
    pairedJpToRomajiIdx,
    pairedRomajiToEnglish,
    pairedJpToEnglish,
  };
}

async function fetchFandomApiJson(url: string, timeoutMs: number): Promise<any | null> {
  const attempts: Array<Record<string, string>> = [
    {
      'User-Agent':
        'Mozilla/5.0 (compatible; CokeLyricsSync/1.0; +https://helloprolyrics.fandom.com)',
      Accept: 'application/json',
      'Accept-Language': 'en-US,en;q=0.9,ja;q=0.8',
    },
    {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'en-US,en;q=0.9,ja;q=0.8',
    },
  ];
  for (const headers of attempts) {
    try {
      const res = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        const json = await res.json().catch(() => null);
        if (json) return json;
      }
      if (res.status !== 403 && res.status !== 429 && res.status < 500) {
        return null;
      }
    } catch {
      // retry next UA / timeout
    }
  }
  return null;
}

async function fetchAndParseHelloProPage(pageTitle: string): Promise<HelloProWikiLyricsResult | null> {
  const cacheKey = pageTitle.trim().toLowerCase();
  const cached = wikiPageCache.get(cacheKey);
  if (cached) {
    const ttl = cached.result ? WIKI_CACHE_TTL_MS : WIKI_NEG_CACHE_TTL_MS;
    if (Date.now() - cached.cachedAt < ttl) {
      return cached.result;
    }
  }

  try {
    const json = await fetchFandomApiJson(
      `${WIKI_API_BASE}?action=parse&page=${encodeURIComponent(pageTitle)}&prop=text&redirects=1&format=json`,
      6500
    );
    const html = json?.parse?.text?.['*'];
    const resolvedTitle = String(json?.parse?.title || pageTitle).trim();
    if (typeof html !== 'string' || !html) {
      wikiPageCache.set(cacheKey, { result: null, cachedAt: Date.now() });
      return null;
    }
    const parsed = parseHelloProWikiHtml(html, resolvedTitle);
    wikiPageCache.set(cacheKey, { result: parsed, cachedAt: Date.now() });
    return parsed;
  } catch {
    return null;
  }
}

async function searchHelloProWikiTitles(query: string, limit = 7): Promise<string[]> {
  const clean = (query || '').trim();
  if (clean.length < 2) return [];
  try {
    const json = await fetchFandomApiJson(
      `${WIKI_API_BASE}?action=query&list=search&srsearch=${encodeURIComponent(clean)}&srnamespace=0&srlimit=${limit}&format=json`,
      5800
    );
    const list = Array.isArray(json?.query?.search) ? json.query.search : [];
    return list
      .map((item: any) => String(item?.title || '').trim())
      .filter(
        (t: string) =>
          t.length > 0 &&
          !/\/(?:Other Versions|Albums|Singles|Discography|Gallery|Members|History|Concerts?|Tracklist|Lineup)$/i.test(t)
      );
  } catch {
    return [];
  }
}

function buildHelloProSearchQueries(params: {
  title?: string;
  artist?: string;
  rawQuery?: string;
  referenceSample?: string;
}): string[] {
  const queries: string[] = [];
  const push = (q: string) => {
    const c = (q || '').replace(/\s+/g, ' ').trim();
    if (c.length >= 2 && !queries.includes(c)) queries.push(c);
  };

  const rawTitle = cleanWikiNoiseFromTitle(params.title || '');
  const rawArtist = (params.artist || '').trim();
  const alias = resolveHelloProArtistCanonical(rawArtist || params.rawQuery || '');
  const canonicalArtist = alias?.canonical || rawArtist;
  const hasKnownArtist =
    Boolean(canonicalArtist) && !/youtube artist|spotify artist|various artists|unknown/i.test(canonicalArtist);

  // Extract quoted Japanese/English song title inside 『...』 FIRST (handles nested 「...」 inside 『...』), then 「...」
  const rawSrcForQuote = params.rawQuery || params.title || '';
  const quotedMatch =
    rawSrcForQuote.match(/『([^』]+)』/) ||
    rawSrcForQuote.match(/「([^」]+)」/);
  const quotedTitle = quotedMatch?.[1] ? cleanWikiNoiseFromTitle(quotedMatch[1]) : '';

  // Extract bracketed English/Romaji title from official Hello! Project YT titles: Artist『JP Title』(Artist [English Title])
  const bracketTitles = [...rawSrcForQuote.matchAll(/\[([^[\]]{2,70})\]/g)]
    .map((m) => cleanWikiNoiseFromTitle(m[1]))
    .filter((t) => t.length >= 2 && !/^(?:jp|en|eng|romaji|kanji|hd|4k|hq)$/i.test(t));

  if (quotedTitle) {
    if (hasKnownArtist) push(`${quotedTitle} ${canonicalArtist}`);
    push(quotedTitle);
  }
  for (const bt of bracketTitles) {
    if (hasKnownArtist) push(`${bt} ${canonicalArtist}`);
    push(bt);
  }

  if (rawTitle) {
    const strippedParens = cleanWikiNoiseFromTitle(rawTitle.replace(/[（(][^()（）]*[)）]|\[[^\]]*\]/g, ' '));
    const strippedSymbols = rawTitle
      .replace(/[♡♥❤★☆♪♫〜～~・!！?？「」『』]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (hasKnownArtist) {
      push(`${rawTitle} ${canonicalArtist}`);
      if (strippedParens && strippedParens !== rawTitle) {
        push(`${strippedParens} ${canonicalArtist}`);
      }
    }
    push(rawTitle);
    if (strippedParens && strippedParens !== rawTitle) push(strippedParens);
    if (strippedSymbols && strippedSymbols !== rawTitle && strippedSymbols.length >= 3) {
      push(strippedSymbols);
    }
    // If title contains Hiragana/Katakana with no Kanji, add Romaji variant for English/Romaji wiki title indexing
    if (/[\u3040-\u30ff]/.test(rawTitle) && !/[\u4e00-\u9faf]/.test(rawTitle)) {
      const rom = wanakana.toRomaji(strippedSymbols || rawTitle).trim();
      if (rom.length >= 3) push(rom);
    }
  }

  if (params.rawQuery) {
    const cleanedRaw = cleanWikiNoiseFromTitle(
      params.rawQuery.replace(/[「」『』]/g, ' ').replace(/\.[^/.]+$/, '')
    );
    if (cleanedRaw) push(cleanedRaw);
  }

  if (params.referenceSample) {
    const sampleLines = params.referenceSample
      .split(/\r?\n/)
      .map((s) => s.replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim())
      .filter((s) => s.length >= 6);
    for (const sLine of sampleLines.slice(0, 2)) {
      const clipped = sLine.slice(0, 55).trim();
      if (clipped.length >= 6) push(clipped);
    }
  }

  return queries.slice(0, 8);
}

function verifyHelloProCandidateMatch(
  candidate: HelloProWikiLyricsResult,
  params: {
    title?: string;
    artist?: string;
    rawQuery?: string;
    spotifyTrackId?: string;
    referenceSample?: string;
  }
): number {
  if (
    params.spotifyTrackId &&
    candidate.spotifyTrackId &&
    params.spotifyTrackId === candidate.spotifyTrackId
  ) {
    return 1000;
  }

  const candTitleNoParens = candidate.title.replace(/\([^)]*\)\s*$/, '').trim();
  const candPageNoParens = candidate.pageTitle.replace(/\([^)]*\)\s*$/, '').trim();
  const candTitleNorm = normalizeMatchStr(candidate.title);
  const candTitleBaseNorm = normalizeMatchStr(candTitleNoParens);
  const candPageBaseNorm = normalizeMatchStr(candPageNoParens);
  const candJpTitleNorm = normalizeMatchStr(candidate.jpTitle);
  const candArtistNorm = normalizeMatchStr(candidate.artist);

  // Extract quoted title (`『...』` before `「...」`) or bracketed English title from rawQuery
  const rawQuery = params.rawQuery || '';
  const quotedMatch = rawQuery.match(/『([^』]+)』/) || rawQuery.match(/「([^」]+)」/);
  const bracketMatch = rawQuery.match(/\[([^[\]]{2,70})\]/);
  const targetTitleRaw = cleanWikiNoiseFromTitle(
    params.title || quotedMatch?.[1] || rawQuery.replace(/\.[^/.]+$/, '')
  );
  const targetTitleNorm = normalizeMatchStr(targetTitleRaw);
  const targetTitleNoParensNorm = normalizeMatchStr(
    cleanWikiNoiseFromTitle(targetTitleRaw.replace(/[（(][^()（）]*[)）]|\[[^\]]*\]/g, ' '))
  );
  const quotedTitleNorm = quotedMatch?.[1] ? normalizeMatchStr(cleanWikiNoiseFromTitle(quotedMatch[1])) : '';
  const bracketTitleRaw = bracketMatch?.[1] ? cleanWikiNoiseFromTitle(bracketMatch[1]) : '';
  const bracketTitleNorm = bracketTitleRaw ? normalizeMatchStr(bracketTitleRaw) : '';

  // Check if referenceSample lines appear directly inside the wiki song lyrics (supports BOTH Romaji & Japanese!)
  let lyricOverlapScore = 0;
  if (params.referenceSample && params.referenceSample.trim().length >= 8) {
    const allWikiLines = [...candidate.japaneseLines, ...candidate.romajiLines];
    const wikiTextNorm = normalizeMatchStr(allWikiLines.join(' '));

    // Line-by-line cross-script lyric check (handles Kanji/Kana captions vs Wiki Japanese/Romaji!)
    const sampleLines = params.referenceSample
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 4 && !/^[♪♫\-\s]+$/.test(s));

    if (sampleLines.length >= 2) {
      let matchedLines = 0;
      let simSum = 0;
      for (const sLine of sampleLines.slice(0, 6)) {
        const sNorm = normalizeMatchStr(sLine);
        if (sNorm.length >= 4 && wikiTextNorm.includes(sNorm)) {
          matchedLines++;
          simSum += 1;
          continue;
        }
        let bestLineSim = 0;
        for (const wLine of allWikiLines) {
          const sim = computeCrossScriptPairSim(sLine, wLine, '');
          if (sim > bestLineSim) bestLineSim = sim;
          if (bestLineSim >= 0.85) break;
        }
        if (bestLineSim >= 0.56) {
          matchedLines++;
          simSum += bestLineSim;
        }
      }
      const checkedCount = Math.min(6, sampleLines.length);
      if (matchedLines >= 2 && (matchedLines / checkedCount >= 0.5 || matchedLines >= 3)) {
        lyricOverlapScore = Math.max(lyricOverlapScore, Math.round((simSum / checkedCount) * 320));
      }
    }

    // Token-based check for space-delimited Romaji/English lyric samples
    const refTokens = tokenizeWords(params.referenceSample);
    if (refTokens.length >= 3) {
      const hits = refTokens.filter((t) => wikiTextNorm.includes(normalizeMatchStr(t))).length;
      const ratio = hits / refTokens.length;
      if (ratio >= 0.65) {
        lyricOverlapScore = Math.max(lyricOverlapScore, Math.round(ratio * 300));
      }
    }
  }

  // Artist verification (computed before fuzzy title threshold so same-artist fuzzy titles pass reliably)
  let artistMatched = false;
  let hasExplicitDifferentArtist = false;
  const targetArtistSource = [params.artist || '', rawQuery].filter(Boolean).join(' ').trim();
  const alias = resolveHelloProArtistCanonical(targetArtistSource);

  if (alias) {
    const aliasCanonNorm = normalizeMatchStr(alias.canonical);
    artistMatched =
      candArtistNorm.includes(aliasCanonNorm) ||
      aliasCanonNorm.includes(candArtistNorm) ||
      alias.tokens.some((tok) => candArtistNorm.includes(normalizeMatchStr(tok)));
  } else if (
    params.artist &&
    !/youtube artist|spotify artist|japanese artist|unknown/i.test(params.artist)
  ) {
    const tArtistNorm = normalizeMatchStr(params.artist);
    if (tArtistNorm.length >= 2 && candArtistNorm.length >= 2) {
      if (candArtistNorm.includes(tArtistNorm) || tArtistNorm.includes(candArtistNorm)) {
        artistMatched = true;
      } else {
        hasExplicitDifferentArtist = true;
      }
    }
  }

  // Title verification across English/Romaji title, disambiguation-stripped title, and Japanese title
  const candTitleVariants = [candTitleNorm, candTitleBaseNorm, candPageBaseNorm].filter(Boolean);
  const checkExactOrClose = (tNorm: string, rawVariant?: string) => {
    if (!tNorm) return 0;
    if (candTitleVariants.includes(tNorm) || (candJpTitleNorm && tNorm === candJpTitleNorm)) {
      return 320;
    }
    const targetRom = normalizeMatchStr(wanakana.toRomaji(rawVariant || targetTitleRaw));
    if (targetRom && candTitleVariants.includes(targetRom)) {
      return 280;
    }
    for (const cVar of [...candTitleVariants, candJpTitleNorm].filter(Boolean)) {
      const minLen = Math.min(tNorm.length, cVar.length);
      const maxLen = Math.max(tNorm.length, cVar.length);
      if (minLen >= 3 && minLen / maxLen >= 0.68 && (cVar.includes(tNorm) || tNorm.includes(cVar))) {
        return 210;
      }
      if (artistMatched || lyricOverlapScore >= 140) {
        const sim = Math.max(
          bigramSimilarity(tNorm, cVar),
          targetRom ? bigramSimilarity(targetRom, cVar) : 0
        );
        if (sim >= 0.72) {
          return 190;
        }
      }
    }
    return 0;
  };

  const titleScore = Math.max(
    checkExactOrClose(targetTitleNorm, targetTitleRaw),
    checkExactOrClose(targetTitleNoParensNorm, targetTitleRaw),
    checkExactOrClose(quotedTitleNorm, quotedMatch?.[1] || ''),
    checkExactOrClose(bracketTitleNorm, bracketTitleRaw)
  );

  if (lyricOverlapScore >= 190) {
    return lyricOverlapScore + titleScore + (artistMatched ? 120 : 0);
  }

  if (titleScore === 0) return -1;
  if (hasExplicitDifferentArtist && titleScore < 280) return -1;
  if (hasExplicitDifferentArtist && !artistMatched) {
    // Reject same-name songs by non-Hello! Project artists (e.g., "Lemon" by Kenshi Yonezu)
    return -1;
  }

  return titleScore + (artistMatched ? 140 : 0);
}

/**
 * Primary Hello! Project Lyrics Wiki search & fetch function.
 * Used as the #1 lyric reference across file upload, YouTube/Spotify AI & No-AI modes, and open lyric search.
 */
export async function searchAndFetchHelloProLyrics(params: {
  title?: string;
  artist?: string;
  rawQuery?: string;
  spotifyTrackId?: string;
  referenceSample?: string;
}): Promise<HelloProWikiLyricsResult | null> {
  const cacheKey = [
    params.spotifyTrackId || '',
    normalizeMatchStr(params.title || ''),
    normalizeMatchStr(params.artist || ''),
    normalizeMatchStr(params.rawQuery || ''),
    normalizeMatchStr((params.referenceSample || '').slice(0, 64)),
  ].join('|');

  if (!cacheKey.replace(/\|/g, '')) return null;

  const cached = wikiSearchCache.get(cacheKey);
  if (cached) {
    const ttl = cached.result ? WIKI_CACHE_TTL_MS : WIKI_NEG_CACHE_TTL_MS;
    if (Date.now() - cached.cachedAt < ttl) {
      return cached.result;
    }
  }

  const queries = buildHelloProSearchQueries(params);
  if (queries.length === 0) {
    wikiSearchCache.set(cacheKey, { result: null, cachedAt: Date.now() });
    return null;
  }

  const rawTitleClean = cleanWikiNoiseFromTitle(params.title || params.rawQuery || '');
  const targetNorm = normalizeMatchStr(rawTitleClean);
  const targetRomNorm = normalizeMatchStr(wanakana.toRomaji(rawTitleClean));
  const alias = resolveHelloProArtistCanonical([params.artist || '', params.rawQuery || ''].join(' '));
  const canonicalArtistNorm = normalizeMatchStr(alias?.canonical || params.artist || '');

  const scoreTitleCandidate = (candPageTitle: string): number => {
    const na = normalizeMatchStr(candPageTitle);
    const naBase = normalizeMatchStr(candPageTitle.replace(/\([^)]*\)\s*$/, ''));
    let s = 0;
    if (na === targetNorm || naBase === targetNorm) s += 100;
    if (targetRomNorm && (na === targetRomNorm || naBase === targetRomNorm)) s += 90;
    s += Math.max(
      bigramSimilarity(naBase || na, targetNorm),
      targetRomNorm ? bigramSimilarity(naBase || na, targetRomNorm) : 0
    ) * 50;
    if (canonicalArtistNorm && na === canonicalArtistNorm) s -= 60; // pure group/artist overview page
    if (/\//.test(candPageTitle)) s -= 25;
    if (alias && alias.tokens.some((tok) => na.includes(normalizeMatchStr(tok)))) s += 12;
    return s;
  };

  // Collect candidate wiki titles from top queries
  const searchResponses = await Promise.allSettled(
    queries.slice(0, 2).map((q) => searchHelloProWikiTitles(q, 7))
  );
  const candidateTitles: string[] = [];
  for (const r of searchResponses) {
    if (r.status !== 'fulfilled') continue;
    for (const t of r.value) {
      if (!candidateTitles.includes(t)) candidateTitles.push(t);
    }
  }

  const fetchedSet = new Set<string>();
  let bestResult: HelloProWikiLyricsResult | null = null;
  let bestScore = 0;

  if (candidateTitles.length > 0) {
    const sortedCandidates = [...candidateTitles].sort((a, b) => scoreTitleCandidate(b) - scoreTitleCandidate(a));
    const batch = sortedCandidates.slice(0, 5);
    batch.forEach((t) => fetchedSet.add(t));

    const parsedCandidates = await Promise.all(batch.map((t) => fetchAndParseHelloProPage(t)));
    for (const cand of parsedCandidates) {
      if (!cand) continue;
      const score = verifyHelloProCandidateMatch(cand, params);
      if (score > bestScore) {
        bestScore = score;
        bestResult = cand;
      }
    }
  }

  // Fallback to remaining queries (bare title / stripped symbols / referenceSample lyrics) if no strong verified hit yet
  if ((!bestResult || bestScore < 180) && queries.length > 2) {
    const moreResponses = await Promise.allSettled(
      queries.slice(2, 7).map((q) => searchHelloProWikiTitles(q, 6))
    );
    const extraTitles: string[] = [];
    for (const r of moreResponses) {
      if (r.status !== 'fulfilled') continue;
      for (const t of r.value) {
        if (!fetchedSet.has(t) && !extraTitles.includes(t)) extraTitles.push(t);
      }
    }
    if (extraTitles.length > 0) {
      const sortedExtra = extraTitles.sort((a, b) => scoreTitleCandidate(b) - scoreTitleCandidate(a)).slice(0, 6);
      const parsedExtra = await Promise.all(sortedExtra.map((t) => fetchAndParseHelloProPage(t)));
      for (const cand of parsedExtra) {
        if (!cand) continue;
        const score = verifyHelloProCandidateMatch(cand, params);
        if (score > bestScore) {
          bestScore = score;
          bestResult = cand;
        }
      }
    }
  }

  wikiSearchCache.set(cacheKey, { result: bestResult, cachedAt: Date.now() });
  return bestResult;
}

export function extractHelloProWikiPageTitleFromUrl(input: string): string | null {
  const raw = (input || '').trim();
  if (!raw) return null;

  const looksLikeUrl = /^https?:\/\//i.test(raw) || /\.[a-z]{2,}\//i.test(raw);
  if (looksLikeUrl) {
    try {
      const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
      const u = new URL(normalized);
      const host = u.hostname.toLowerCase();
      if (host !== 'helloprolyrics.fandom.com' && !host.endsWith('.helloprolyrics.fandom.com')) {
        return null;
      }
      const titleParam = u.searchParams.get('title');
      const match = u.pathname.match(/\/(?:[a-z-]+\/)?wiki\/(.+)$/i);
      const rawTitle = (match?.[1] || titleParam || '').replace(/\/+$/, '');
      if (!rawTitle) return null;
      try {
        return decodeURIComponent(rawTitle).replace(/_/g, ' ').trim();
      } catch {
        return rawTitle.replace(/_/g, ' ').trim();
      }
    } catch {
      return null;
    }
  }

  return raw.replace(/_/g, ' ').trim();
}

export async function fetchHelloProLyricsByUrl(wikiUrlOrTitle: string): Promise<HelloProWikiLyricsResult | null> {
  const pageTitle = extractHelloProWikiPageTitleFromUrl(wikiUrlOrTitle);
  if (!pageTitle) return null;
  const parsed = await fetchAndParseHelloProPage(pageTitle);
  if (!parsed) return null;
  if (parsed.romajiLines.length === 0 && parsed.japaneseLines.length === 0) {
    return null;
  }
  return parsed;
}

/**
 * Searches Hello! Project Lyrics Wiki for multiple song matches (used by /api/search-open-lyrics).
 */
export async function searchMultipleHelloProLyrics(
  query: string,
  limit = 4
): Promise<HelloProWikiLyricsResult[]> {
  const titles = await searchHelloProWikiTitles(query, limit + 2);
  if (titles.length === 0) return [];
  const parsed = await Promise.all(titles.slice(0, limit).map((t) => fetchAndParseHelloProPage(t)));
  return parsed.filter((item): item is HelloProWikiLyricsResult => Boolean(item));
}

function normalizePhoneticSkeleton(line: string): string {
  return lineToComparisonRomaji(line)
    .replace(/ou/g, 'o')
    .replace(/oo/g, 'o')
    .replace(/uu/g, 'u')
    .replace(/ei/g, 'e')
    .replace(/wo/g, 'o')
    .replace(/du/g, 'zu')
    .replace(/di/g, 'ji')
    .replace(/si/g, 'shi')
    .replace(/ti/g, 'chi')
    .replace(/tu/g, 'tsu')
    .replace(/hu/g, 'fu')
    .replace(/([bcdfghjklmnpqrstvwxyz])\1+/g, '$1');
}

function normalizeStrictCompact(line: string): string {
  return (line || '')
    .toLowerCase()
    .replace(/[\s()\[\]{}<>「」『』【】.,!?'"`・…—–\-♪♫★☆、。\u3000]+/g, '');
}

export function computeCrossScriptPairSim(
  syncText: string,
  wikiPrim: string,
  wikiAlt: string,
  syncReading?: string,
  wikiReading?: string,
  wikiTranslation?: string
): number {
  const sStrict = normalizeStrictCompact(syncText);
  const pStrict = normalizeStrictCompact(wikiPrim);
  const aStrict = normalizeStrictCompact(wikiAlt);
  const srStrict = syncReading ? normalizeStrictCompact(syncReading) : '';
  const wrStrict = wikiReading ? normalizeStrictCompact(wikiReading) : '';

  let best = 0;
  if (sStrict && pStrict) best = Math.max(best, bigramSimilarity(sStrict, pStrict));
  if (sStrict && aStrict) best = Math.max(best, bigramSimilarity(sStrict, aStrict));
  if (sStrict && wrStrict) best = Math.max(best, bigramSimilarity(sStrict, wrStrict));
  if (srStrict && pStrict) best = Math.max(best, bigramSimilarity(srStrict, pStrict));
  if (srStrict && aStrict) best = Math.max(best, bigramSimilarity(srStrict, aStrict));
  if (srStrict && wrStrict) best = Math.max(best, bigramSimilarity(srStrict, wrStrict));

  // When synced captions are translated English (e.g. YouTube 'en' subtitle track on a Japanese song),
  // match directly against Wiki's paired English translation line so DP locks onto true timestamps!
  const syncHasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(syncText || '');
  if (!syncHasJp && wikiTranslation && sStrict) {
    const trStrict = normalizeStrictCompact(wikiTranslation);
    if (trStrict) {
      best = Math.max(best, bigramSimilarity(sStrict, trStrict));
      const sWords = (syncText || '').toLowerCase().replace(/[^a-z0-9'\s]+/g, ' ').split(/\s+/).filter((w) => w.length >= 2);
      const tWords = (wikiTranslation || '').toLowerCase().replace(/[^a-z0-9'\s]+/g, ' ').split(/\s+/).filter((w) => w.length >= 2);
      if (sWords.length > 0 && tWords.length > 0) {
        const tPool = [...tWords];
        let wordHits = 0;
        for (const sw of sWords) {
          const hitIdx = tPool.findIndex(
            (tw) => tw === sw || (sw.length >= 4 && tw.length >= 4 && (tw.startsWith(sw.slice(0, 4)) || sw.startsWith(tw.slice(0, 4))))
          );
          if (hitIdx >= 0) {
            wordHits++;
            tPool.splice(hitIdx, 1);
          }
        }
        const wordDice = (2 * wordHits) / (sWords.length + tWords.length);
        best = Math.max(best, wordDice * 0.94);
      }
    }
  }

  const sPhon = normalizePhoneticSkeleton(syncText);
  const pPhon = normalizePhoneticSkeleton(wikiPrim);
  const aPhon = normalizePhoneticSkeleton(wikiAlt);
  const srPhon = syncReading ? normalizePhoneticSkeleton(syncReading) : '';
  const wrPhon = wikiReading ? normalizePhoneticSkeleton(wikiReading) : '';

  if (sPhon && pPhon) best = Math.max(best, bigramSimilarity(sPhon, pPhon));
  if (sPhon && aPhon) best = Math.max(best, bigramSimilarity(sPhon, aPhon));
  if (sPhon && wrPhon) best = Math.max(best, bigramSimilarity(sPhon, wrPhon));
  if (srPhon && pPhon) best = Math.max(best, bigramSimilarity(srPhon, pPhon));
  if (srPhon && aPhon) best = Math.max(best, bigramSimilarity(srPhon, aPhon));
  if (srPhon && wrPhon) best = Math.max(best, bigramSimilarity(srPhon, wrPhon));

  return best;
}

function tokenizeSegmentForCheckpointWords(
  text: string,
  segStart: number,
  segEnd: number,
  reading?: string
): Array<{ text: string; startTime: number; endTime: number }> {
  const clean = (text || '').trim();
  if (!clean) return [];
  const sourceForSplit = /\s/.test(clean)
    ? clean
    : reading && /\s/.test(reading.trim())
      ? reading.trim()
      : clean;

  let rawTokens: string[];
  if (/\s/.test(sourceForSplit)) {
    rawTokens = sourceForSplit.split(/\s+/).filter((t) => t.length > 0);
  } else {
    const chars = Array.from(clean);
    const chunkSize = chars.length > 6 ? 2 : 1;
    rawTokens = [];
    for (let k = 0; k < chars.length; k += chunkSize) {
      rawTokens.push(chars.slice(k, k + chunkSize).join(''));
    }
  }
  if (rawTokens.length === 0) return [];

  const weights = rawTokens.map((t) => Math.max(0.5, estimateVocalMoraCount(t)));
  const totalW = weights.reduce((a, b) => a + b, 0) || rawTokens.length;
  const span = Math.max(0.12, segEnd - segStart);
  let cursor = segStart;
  return rawTokens.map((tok, idx) => {
    const dur = (weights[idx] / totalW) * span;
    const wStart = cursor;
    const wEnd = idx === rawTokens.length - 1 ? segEnd : Math.max(wStart + 0.03, cursor + dur);
    cursor = wEnd;
    return {
      text: tok,
      startTime: Number(wStart.toFixed(3)),
      endTime: Number(wEnd.toFixed(3)),
    };
  });
}

function synthesizeWordsFromSyncedGroup(
  segs: Array<{
    text: string;
    startTime: number;
    endTime: number;
    reading?: string;
    words?: Array<{ text: string; startTime: number; endTime: number }>;
  }>
): Array<{ text: string; startTime: number; endTime: number }> | undefined {
  const out: Array<{ text: string; startTime: number; endTime: number }> = [];
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const nextSeg = i + 1 < segs.length ? segs[i + 1] : null;
    const sStart = seg.startTime;
    const sEnd = nextSeg
      ? Math.max(sStart + 0.12, Math.min(seg.endTime, nextSeg.startTime - 0.02))
      : Math.max(sStart + 0.15, seg.endTime);
    if (Array.isArray(seg.words) && seg.words.length > 0) {
      out.push(...seg.words);
    } else {
      out.push(...tokenizeSegmentForCheckpointWords(seg.text, sStart, sEnd, seg.reading));
    }
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Transfers synced line timestamps (from YouTube captions or LRCLIB) onto clean, authoritative
 * Hello! Project Lyrics Wiki lines using monotonic cross-script DP alignment so No-AI mode
 * gets BOTH accurate vocal timing (even across guitar solos & merged/split cues) AND exact wiki lyrics.
 */
export function alignSyncedTimingsToWikiLyrics(
  syncedLines: Array<{
    text: string;
    startTime: number;
    endTime: number;
    words?: Array<{ text: string; startTime: number; endTime: number }>;
  }>,
  wiki: HelloProWikiLyricsResult,
  isRomaji: boolean,
  options?: {
    allowMoraCheckpointFallback?: boolean;
    syncedReadings?: string[];
    wikiReadings?: string[];
  }
): Array<{
  text: string;
  romanization: string;
  japaneseText: string;
  furigana: string;
  translation: string;
  startTime: number;
  endTime: number;
  words?: Array<{ text: string; startTime: number; endTime: number }>;
}> | null {
  const primaryLines = isRomaji
    ? wiki.romajiLines.length > 0
      ? wiki.romajiLines
      : wiki.japaneseLines
    : wiki.japaneseLines.length > 0
      ? wiki.japaneseLines
      : wiki.romajiLines;

  if (primaryLines.length === 0 || syncedLines.length < 2) return null;

  const getPair = (idx: number) => {
    const raw = primaryLines[idx];
    if (isRomaji && wiki.romajiLines.length > 0) {
      return {
        text: raw,
        romanization: raw,
        japaneseText: wiki.pairedRomajiToJp.get(idx) || '',
        translation: wiki.pairedRomajiToEnglish.get(idx) || '',
      };
    }
    if (!isRomaji && wiki.japaneseLines.length > 0) {
      return {
        text: raw,
        romanization: wiki.pairedJpToRomaji.get(idx) || '',
        japaneseText: raw,
        translation: wiki.pairedJpToEnglish.get(idx) || '',
      };
    }
    const hasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(raw);
    return {
      text: raw,
      romanization: hasJp ? '' : raw,
      japaneseText: hasJp ? raw : '',
      translation: (hasJp ? wiki.pairedJpToEnglish.get(idx) : wiki.pairedRomajiToEnglish.get(idx)) || '',
    };
  };

  const pairs = primaryLines.map((_, i) => getPair(i));
  const wikiReads = primaryLines.map((_, i) => options?.wikiReadings?.[i] || '');

  // Filter out empty markers and intro/outro LRC attribution credits that do not match lyrics
  let cleanSynced = syncedLines
    .map((l, origIdx) => ({
      ...l,
      reading: options?.syncedReadings?.[origIdx] || '',
    }))
    .filter((l) => l && typeof l.text === 'string' && l.text.trim().length > 0 && !/^[♪♫\-\s]+$/.test(l.text))
    .map((l) => ({
      ...l,
      text: l.text.trim(),
      startTime: Number(l.startTime) || 0,
      endTime: Math.max((Number(l.startTime) || 0) + 0.15, Number(l.endTime) || (Number(l.startTime) || 0) + 2.5),
    }))
    .sort((a, b) => a.startTime - b.startTime);

  if (cleanSynced.length > 3) {
    const first = cleanSynced[0];
    const looksLikeHeaderCredit =
      first.startTime <= 2.5 &&
      (/(?:作詞|作曲|編曲|歌[：:]|lyric|composed|arranged|lrc\s*by)/i.test(first.text) ||
        (/.+\s[-–—\/]\s.+/.test(first.text) &&
          computeCrossScriptPairSim(
            first.text,
            pairs[0].text,
            pairs[0].japaneseText || pairs[0].romanization,
            first.reading,
            wikiReads[0],
            pairs[0].translation
          ) < 0.25));
    if (looksLikeHeaderCredit) {
      cleanSynced = cleanSynced.slice(1);
    }
  }
  if (cleanSynced.length > 3) {
    const last = cleanSynced[cleanSynced.length - 1];
    const lastPair = pairs[pairs.length - 1];
    const looksLikeOutroCredit =
      /(?:作詞|作曲|編曲|lyric\s*by|composed\s*by|arranged\s*by|end\s*of\s*lyrics)/i.test(last.text) &&
      computeCrossScriptPairSim(
        last.text,
        lastPair.text,
        lastPair.japaneseText || lastPair.romanization,
        last.reading,
        wikiReads[pairs.length - 1],
        lastPair.translation
      ) < 0.28;
    if (looksLikeOutroCredit) {
      cleanSynced = cleanSynced.slice(0, -1);
    }
  }

  if (cleanSynced.length < 2) return null;

  const N = primaryLines.length;
  const M = cleanSynced.length;
  const ratio = N / M;
  const extremeCountRatio = ratio > 4.5 || ratio < 0.2;

  const mapViaMoraCheckpoints = () => {
    const totalSyncMora = cleanSynced.reduce((acc, l) => acc + Math.max(2, estimateVocalMoraCount(l.text, l.reading || undefined)), 0);
    const totalWikiMora = pairs.reduce(
      (acc, p, idx) => acc + Math.max(2, estimateVocalMoraCount(p.text, p.romanization || wikiReads[idx] || undefined)),
      0
    );

    const segCheckpoints: Array<{ fracStart: number; fracEnd: number; start: number; end: number }> = [];
    let accSync = 0;
    for (const sLine of cleanSynced) {
      const mWeight = Math.max(2, estimateVocalMoraCount(sLine.text, sLine.reading || undefined));
      const f0 = accSync / totalSyncMora;
      accSync += mWeight;
      const f1 = accSync / totalSyncMora;
      segCheckpoints.push({ fracStart: f0, fracEnd: f1, start: sLine.startTime, end: sLine.endTime });
    }

    const mapFracToTime = (frac: number): number => {
      const clamped = Math.max(0, Math.min(1, frac));
      for (const seg of segCheckpoints) {
        if (clamped <= seg.fracEnd + 1e-6) {
          const localSpan = Math.max(1e-6, seg.fracEnd - seg.fracStart);
          const ratioInSeg = Math.max(0, Math.min(1, (clamped - seg.fracStart) / localSpan));
          return seg.start + ratioInSeg * (seg.end - seg.start);
        }
      }
      return cleanSynced[cleanSynced.length - 1].endTime;
    };

    let accWiki = 0;
    let prevFallbackEnd = 0;
    return pairs.map((pair, idx) => {
      const m = Math.max(2, estimateVocalMoraCount(pair.text, pair.romanization || wikiReads[idx] || undefined));
      const f0 = accWiki / totalWikiMora;
      accWiki += m;
      const f1 = accWiki / totalWikiMora;

      let sTime = mapFracToTime(f0);
      let eTime = mapFracToTime(f1);
      if (idx > 0 && sTime < prevFallbackEnd + 0.03) {
        sTime = prevFallbackEnd + 0.03;
      }
      const maxBelievable = sTime + Math.max(4.5, Math.min(9.5, m * 0.42 + 1.8));
      eTime = Math.max(sTime + 0.35, Math.min(eTime, maxBelievable));
      prevFallbackEnd = eTime;
      return {
        ...pair,
        furigana: '',
        startTime: Number(sTime.toFixed(3)),
        endTime: Number(eTime.toFixed(3)),
      };
    });
  };

  const allowFallback = options?.allowMoraCheckpointFallback !== false;

  if (extremeCountRatio) {
    return allowFallback ? mapViaMoraCheckpoints() : null;
  }

  const pairSimSpan = (wStart: number, wCount: number, sStart: number, sCount: number): number => {
    const syncText = cleanSynced.slice(sStart, sStart + sCount).map((s) => s.text).join(' ');
    const syncRead = cleanSynced.slice(sStart, sStart + sCount).map((s) => s.reading || s.text).join(' ');
    const wPrim = pairs.slice(wStart, wStart + wCount).map((p) => p.text).join(' ');
    const wAlt = pairs.slice(wStart, wStart + wCount).map((p) => p.japaneseText || p.romanization).join(' ');
    const wRead = wikiReads.slice(wStart, wStart + wCount).filter(Boolean).join(' ');
    const wTr = pairs.slice(wStart, wStart + wCount).map((p) => p.translation).filter(Boolean).join(' ');
    return computeCrossScriptPairSim(syncText, wPrim, wAlt, syncRead, wRead || undefined, wTr || undefined);
  };

  // Compute DP alignment matrix when counts differ or even when equal (if tracks have intro noise)
  const simMatrix: number[][] = Array.from({ length: N }, (_, i) =>
    Array.from({ length: M }, (_, j) =>
      computeCrossScriptPairSim(
        cleanSynced[j].text,
        pairs[i].text,
        pairs[i].japaneseText || pairs[i].romanization,
        cleanSynced[j].reading,
        wikiReads[i] || undefined,
        pairs[i].translation || undefined
      )
    )
  );

  // Fast check: when counts are identical and diagonal matches solidly across nearly all rows, preserve 1:1 directly
  if (N === M) {
    const diagAvg = simMatrix.reduce((s, row, i) => s + row[i], 0) / N;
    const solidCount = simMatrix.filter((row, i) => row[i] >= 0.18).length;
    if ((diagAvg >= 0.35 && solidCount >= Math.floor(N * 0.7)) || simMatrix.every((row, i) => row[i] >= 0.2)) {
      return pairs.map((pair, idx) => {
        const sLine = cleanSynced[idx];
        const mora = estimateVocalMoraCount(pair.text, pair.romanization || wikiReads[idx] || undefined);
        const rawEnd = sLine.endTime;
        const maxBelievable = sLine.words && sLine.words.length > 0
          ? rawEnd
          : sLine.startTime + Math.max(4.5, Math.min(9.5, mora * 0.42 + 1.8));
        const endTime = Number(Math.max(sLine.startTime + 0.25, Math.min(rawEnd, maxBelievable)).toFixed(3));
        return {
          ...pair,
          furigana: '',
          startTime: Number(sLine.startTime.toFixed(3)),
          endTime,
          ...(sLine.words && sLine.words.length > 0 ? { words: sLine.words } : {}),
        };
      });
    }
  }

  // Monotonic DP alignment supporting 1:1, 2:1, 3:1 (wiki splits), 1:2, 1:3, 1:4 (sync splits), and skip transitions
  const NEG_INF = -1e9;
  const dp = new Float64Array((N + 1) * (M + 1)).fill(NEG_INF);
  // op codes: 1 = 1:1, 2 = 2:1, 3 = 1:2, 4 = skip wiki, 5 = skip sync, 6 = 1:3, 7 = 3:1, 8 = 1:4
  const bt = new Uint8Array((N + 1) * (M + 1));
  const cols = M + 1;
  dp[0] = 0;

  for (let i = 0; i <= N; i++) {
    for (let j = 0; j <= M; j++) {
      const cur = dp[i * cols + j];
      if (cur <= NEG_INF / 2) continue;

      const posDiff = Math.abs(i / Math.max(1, N) - j / Math.max(1, M));
      const posPenalty = posDiff * 0.16;

      if (i < N && j < M) {
        const s = simMatrix[i][j];
        const matchReward = s >= 0.26 ? s * 2.2 : s * 0.7 - 0.12;
        const nextVal = cur + matchReward - posPenalty;
        const idxNext = (i + 1) * cols + (j + 1);
        if (nextVal > dp[idxNext]) {
          dp[idxNext] = nextVal;
          bt[idxNext] = 1;
        }
      }

      // 2:1 -> two consecutive wiki lines sung inside one synced caption/LRC line
      if (i + 1 < N && j < M) {
        const sA = simMatrix[i][j];
        const sB = simMatrix[i + 1][j];
        const maxSingle = Math.max(sA, sB);
        const minSingle = Math.min(sA, sB);
        const combinedSim = pairSimSpan(i, 2, j, 1);
        if (combinedSim >= 0.34 && minSingle >= 0.12 && combinedSim >= maxSingle - 0.04) {
          const nextVal = cur + combinedSim * 2.75 - 0.13 - posPenalty;
          const idxNext = (i + 2) * cols + (j + 1);
          if (nextVal > dp[idxNext]) {
            dp[idxNext] = nextVal;
            bt[idxNext] = 2;
          }
        }
      }

      // 3:1 -> three consecutive wiki lines sung inside one synced caption/LRC line
      if (i + 2 < N && j < M) {
        const subSims = [simMatrix[i][j], simMatrix[i + 1][j], simMatrix[i + 2][j]];
        const maxSingle = Math.max(...subSims);
        const contribCount = subSims.filter((v) => v >= 0.12).length;
        const combinedSim = pairSimSpan(i, 3, j, 1);
        if (combinedSim >= 0.42 && contribCount >= 2 && combinedSim >= maxSingle - 0.02) {
          const nextVal = cur + combinedSim * 3.3 - 0.17 - posPenalty;
          const idxNext = (i + 3) * cols + (j + 1);
          if (nextVal > dp[idxNext]) {
            dp[idxNext] = nextVal;
            bt[idxNext] = 7;
          }
        }
      }

      // 1:2 -> one wiki line split across two consecutive synced caption/LRC segments
      if (i < N && j + 1 < M && cleanSynced[j + 1].startTime - cleanSynced[j].endTime <= 4.5) {
        const combinedSim = pairSimSpan(i, 1, j, 2);
        if (combinedSim >= 0.34) {
          const nextVal = cur + combinedSim * 2.75 - 0.13 - posPenalty;
          const idxNext = (i + 1) * cols + (j + 2);
          if (nextVal > dp[idxNext]) {
            dp[idxNext] = nextVal;
            bt[idxNext] = 3;
          }
        }
      }

      // 1:3 -> one wiki line split across three consecutive synced caption/LRC segments
      if (
        i < N &&
        j + 2 < M &&
        cleanSynced[j + 1].startTime - cleanSynced[j].endTime <= 4.0 &&
        cleanSynced[j + 2].startTime - cleanSynced[j + 1].endTime <= 4.0
      ) {
        const combinedSim = pairSimSpan(i, 1, j, 3);
        if (combinedSim >= 0.40) {
          const nextVal = cur + combinedSim * 3.3 - 0.17 - posPenalty;
          const idxNext = (i + 1) * cols + (j + 3);
          if (nextVal > dp[idxNext]) {
            dp[idxNext] = nextVal;
            bt[idxNext] = 6;
          }
        }
      }

      // 1:4 -> one wiki line split across four consecutive synced caption/LRC segments
      if (
        i < N &&
        j + 3 < M &&
        cleanSynced[j + 1].startTime - cleanSynced[j].endTime <= 3.5 &&
        cleanSynced[j + 2].startTime - cleanSynced[j + 1].endTime <= 3.5 &&
        cleanSynced[j + 3].startTime - cleanSynced[j + 2].endTime <= 3.5
      ) {
        const combinedSim = pairSimSpan(i, 1, j, 4);
        if (combinedSim >= 0.44) {
          const nextVal = cur + combinedSim * 3.85 - 0.21 - posPenalty;
          const idxNext = (i + 1) * cols + (j + 4);
          if (nextVal > dp[idxNext]) {
            dp[idxNext] = nextVal;
            bt[idxNext] = 8;
          }
        }
      }

      if (i < N) {
        const idxNext = (i + 1) * cols + j;
        const nextVal = cur - 0.24;
        if (nextVal > dp[idxNext]) {
          dp[idxNext] = nextVal;
          bt[idxNext] = 4;
        }
      }

      if (j < M) {
        const idxNext = i * cols + (j + 1);
        const nextVal = cur - 0.2;
        if (nextVal > dp[idxNext]) {
          dp[idxNext] = nextVal;
          bt[idxNext] = 5;
        }
      }
    }
  }

  // Backtrack DP path
  interface AssignedTiming {
    startTime: number;
    endTime: number;
    sim: number;
    syncStartIdx: number;
    syncEndIdx: number;
    hasMergedSpan?: boolean;
    words?: Array<{ text: string; startTime: number; endTime: number }>;
  }
  const assigned = new Array<AssignedTiming | null>(N).fill(null);

  let ci = N;
  let cj = M;
  let strongAnchorCount = 0;
  let totalSimSum = 0;

  while (ci > 0 || cj > 0) {
    const op = bt[ci * cols + cj];
    if (op === 1 && ci > 0 && cj > 0) {
      const sLine = cleanSynced[cj - 1];
      const sVal = simMatrix[ci - 1][cj - 1];
      if (sVal >= 0.20) {
        assigned[ci - 1] = {
          startTime: sLine.startTime,
          endTime: sLine.endTime,
          sim: sVal,
          syncStartIdx: cj - 1,
          syncEndIdx: cj - 1,
          words: sLine.words,
        };
        strongAnchorCount++;
        totalSimSum += sVal;
      }
      ci -= 1;
      cj -= 1;
    } else if (op === 2 && ci >= 2 && cj > 0) {
      const sLine = cleanSynced[cj - 1];
      const w1 = Math.max(1, estimateVocalMoraCount(pairs[ci - 2].text, pairs[ci - 2].romanization || wikiReads[ci - 2] || undefined));
      const w2 = Math.max(1, estimateVocalMoraCount(pairs[ci - 1].text, pairs[ci - 1].romanization || wikiReads[ci - 1] || undefined));
      const span = Math.max(0.5, sLine.endTime - sLine.startTime);
      let splitTime = sLine.startTime + (w1 / (w1 + w2)) * span;
      let words1: Array<{ text: string; startTime: number; endTime: number }> | undefined;
      let words2: Array<{ text: string; startTime: number; endTime: number }> | undefined;
      if (Array.isArray(sLine.words) && sLine.words.length >= 2) {
        const wSplitIdx = Math.max(
          1,
          Math.min(sLine.words.length - 1, Math.round((w1 / (w1 + w2)) * sLine.words.length))
        );
        words1 = sLine.words.slice(0, wSplitIdx);
        words2 = sLine.words.slice(wSplitIdx);
        splitTime = words2[0].startTime;
      }
      assigned[ci - 2] = {
        startTime: sLine.startTime,
        endTime: Math.max(sLine.startTime + 0.2, splitTime - 0.03),
        sim: 0.62,
        syncStartIdx: cj - 1,
        syncEndIdx: cj - 1,
        ...(words1 ? { words: words1 } : {}),
      };
      assigned[ci - 1] = {
        startTime: Math.min(sLine.endTime - 0.2, splitTime + 0.02),
        endTime: sLine.endTime,
        sim: 0.62,
        syncStartIdx: cj - 1,
        syncEndIdx: cj - 1,
        ...(words2 ? { words: words2 } : {}),
      };
      strongAnchorCount += 2;
      totalSimSum += 1.24;
      ci -= 2;
      cj -= 1;
    } else if (op === 7 && ci >= 3 && cj > 0) {
      const sLine = cleanSynced[cj - 1];
      const wArr = [
        Math.max(1, estimateVocalMoraCount(pairs[ci - 3].text, pairs[ci - 3].romanization || wikiReads[ci - 3] || undefined)),
        Math.max(1, estimateVocalMoraCount(pairs[ci - 2].text, pairs[ci - 2].romanization || wikiReads[ci - 2] || undefined)),
        Math.max(1, estimateVocalMoraCount(pairs[ci - 1].text, pairs[ci - 1].romanization || wikiReads[ci - 1] || undefined)),
      ];
      const wTotal = wArr[0] + wArr[1] + wArr[2];
      const span = Math.max(0.6, sLine.endTime - sLine.startTime);
      const t0 = sLine.startTime;
      const t1 = t0 + (wArr[0] / wTotal) * span;
      const t2 = t1 + (wArr[1] / wTotal) * span;
      const t3 = sLine.endTime;
      const bounds = [
        [t0, Math.max(t0 + 0.18, t1 - 0.02)],
        [t1, Math.max(t1 + 0.18, t2 - 0.02)],
        [t2, Math.max(t2 + 0.18, t3)],
      ];
      for (let k = 0; k < 3; k++) {
        assigned[ci - 3 + k] = {
          startTime: bounds[k][0],
          endTime: bounds[k][1],
          sim: 0.65,
          syncStartIdx: cj - 1,
          syncEndIdx: cj - 1,
        };
      }
      strongAnchorCount += 3;
      totalSimSum += 1.95;
      ci -= 3;
      cj -= 1;
    } else if ((op === 3 || op === 6 || op === 8) && ci > 0) {
      const segCount = op === 3 ? 2 : op === 6 ? 3 : 4;
      if (cj < segCount) break;
      const segs = cleanSynced.slice(cj - segCount, cj);
      const mergedWords = synthesizeWordsFromSyncedGroup(segs);
      const mergedSim = pairSimSpan(ci - 1, 1, cj - segCount, segCount);
      assigned[ci - 1] = {
        startTime: segs[0].startTime,
        endTime: Math.max(segs[0].startTime + 0.3, segs[segs.length - 1].endTime),
        sim: Math.max(0.6, mergedSim),
        syncStartIdx: cj - segCount,
        syncEndIdx: cj - 1,
        hasMergedSpan: true,
        words: mergedWords,
      };
      strongAnchorCount++;
      totalSimSum += Math.max(0.6, mergedSim);
      ci -= 1;
      cj -= segCount;
    } else if (op === 4 && ci > 0) {
      ci -= 1;
    } else if (op === 5 && cj > 0) {
      cj -= 1;
    } else {
      break;
    }
  }

  const avgSim = strongAnchorCount > 0 ? totalSimSum / strongAnchorCount : 0;

  // Smart partial-difference preservation:
  // Even if part of an LRCLIB file has wrong/misheard lyrics (e.g. a rap section or alternate verse),
  // keep Hello! Project Wiki lyrics & lining anchored to all real matching anchors as long as
  // we have solid surrounding anchors (>= 3 and >= 16% overlap with avgSim >= 0.35, or standard >= 24%).
  const meetsStandardThreshold = strongAnchorCount >= Math.max(2, Math.floor(Math.min(N, M) * 0.24)) && avgSim >= 0.24;
  const meetsPartialAnchorThreshold = strongAnchorCount >= Math.max(3, Math.floor(Math.min(N, M) * 0.16)) && avgSim >= 0.35;
  if (!meetsStandardThreshold && !meetsPartialAnchorThreshold) {
    return allowFallback ? mapViaMoraCheckpoints() : null;
  }

  // Cap excessive solo/interlude tails on unmerged matched anchors BEFORE gap-filling so gaps use true vocal boundaries
  for (let i = 0; i < N; i++) {
    const slot = assigned[i];
    if (!slot || slot.hasMergedSpan || (slot.words && slot.words.length > 0)) continue;
    const mora = estimateVocalMoraCount(pairs[i].text, pairs[i].romanization || wikiReads[i] || undefined);
    const maxBelievable = slot.startTime + Math.max(4.5, Math.min(9.5, mora * 0.42 + 1.8));
    if (slot.endTime > maxBelievable) {
      slot.endTime = Number(Math.max(slot.startTime + 0.3, maxBelievable).toFixed(3));
    }
  }

  // Fill any unmatched Wiki gaps strictly inside nearest matched anchor boundaries weighted by vocal morae
  const songStartFloor = Math.max(0, cleanSynced[0].startTime - 0.1);
  const songEndCeil = cleanSynced[cleanSynced.length - 1].endTime;

  let idx = 0;
  while (idx < N) {
    if (assigned[idx]) {
      idx++;
      continue;
    }
    const gapStartIdx = idx;
    while (idx < N && !assigned[idx]) idx++;
    const gapEndIdx = idx - 1;

    const prevAnchor = gapStartIdx > 0 ? assigned[gapStartIdx - 1] : null;
    const nextAnchor = idx < N ? assigned[idx] : null;

    const gapWeights: number[] = [];
    for (let k = gapStartIdx; k <= gapEndIdx; k++) {
      gapWeights.push(Math.max(2, estimateVocalMoraCount(pairs[k].text, pairs[k].romanization || wikiReads[k] || undefined)));
    }
    const sumW = gapWeights.reduce((a, b) => a + b, 0) || gapWeights.length;
    const avgNaturalDur = gapWeights.reduce((a, w) => a + Math.max(1.4, Math.min(4.8, w * 0.28 + 0.5)), 0);

    // Leading Wiki lines BEFORE the first matched anchor belong strictly before nextAnchor.startTime (never push nextAnchor forward!)
    let spanStart: number;
    let spanEnd: number;
    if (!prevAnchor && nextAnchor) {
      spanEnd = Math.max((gapEndIdx - gapStartIdx + 1) * 0.35, nextAnchor.startTime - 0.04);
      const leadSpan = Math.min(Math.max(0.4, spanEnd - 0.05), Math.max((gapEndIdx - gapStartIdx + 1) * 0.5, avgNaturalDur));
      spanStart = Math.max(0.05, spanEnd - leadSpan);
    } else {
      spanStart = prevAnchor ? prevAnchor.endTime + 0.04 : songStartFloor;
      spanEnd = nextAnchor
        ? Math.max(spanStart + (gapEndIdx - gapStartIdx + 1) * 0.35, nextAnchor.startTime - 0.04)
        : Math.max(spanStart + (gapEndIdx - gapStartIdx + 1) * 2.5, songEndCeil);
    }

    // Check if cleanSynced has skipped vocal cues strictly inside this gap
    const syncGapStart = prevAnchor ? prevAnchor.syncEndIdx + 1 : 0;
    const syncGapEnd = nextAnchor ? nextAnchor.syncStartIdx - 1 : M - 1;
    const betweenSync =
      syncGapEnd >= syncGapStart
        ? cleanSynced
            .slice(syncGapStart, syncGapEnd + 1)
            .filter((s) =>
              !prevAnchor && nextAnchor
                ? s.endTime <= nextAnchor.startTime + 0.1
                : s.endTime >= spanStart - 0.25 && s.startTime <= spanEnd + 0.25
            )
        : [];

    if (betweenSync.length >= 1) {
      // Anchor unmatched differing verse onto the actual vocal timing span present between anchors
      const bTotalMora = betweenSync.reduce((acc, s) => acc + Math.max(2, estimateVocalMoraCount(s.text, s.reading || undefined)), 0);
      const bCheckpoints: Array<{ f0: number; f1: number; s: number; e: number }> = [];
      let bAcc = 0;
      const effGapFloor = !prevAnchor && nextAnchor ? Math.max(0, betweenSync[0].startTime - 0.05) : spanStart;
      for (let bIdx = 0; bIdx < betweenSync.length; bIdx++) {
        const seg = betweenSync[bIdx];
        const mw = Math.max(2, estimateVocalMoraCount(seg.text, seg.reading || undefined));
        const f0 = bAcc / bTotalMora;
        bAcc += mw;
        const f1 = bAcc / bTotalMora;
        const sClamped = Math.max(effGapFloor, Math.min(spanEnd - 0.15, seg.startTime));
        const nextSegStart = bIdx + 1 < betweenSync.length ? betweenSync[bIdx + 1].startTime : spanEnd;
        const eClamped = Math.max(
          sClamped + 0.15,
          Math.min(spanEnd, bIdx + 1 < betweenSync.length ? Math.min(seg.endTime, nextSegStart) : seg.endTime)
        );
        bCheckpoints.push({ f0, f1, s: sClamped, e: eClamped });
      }
      const mapLocalFrac = (f: number): number => {
        const cl = Math.max(0, Math.min(1, f));
        for (const cp of bCheckpoints) {
          if (cl <= cp.f1 + 1e-6) {
            const loc = Math.max(1e-6, cp.f1 - cp.f0);
            return cp.s + Math.max(0, Math.min(1, (cl - cp.f0) / loc)) * (cp.e - cp.s);
          }
        }
        return bCheckpoints[bCheckpoints.length - 1].e;
      };
      let wCursor = 0;
      let localPrevEnd = effGapFloor - 0.04;
      for (let k = gapStartIdx; k <= gapEndIdx; k++) {
        const w = gapWeights[k - gapStartIdx];
        const wf0 = wCursor / sumW;
        wCursor += w;
        const wf1 = wCursor / sumW;
        let sTime = Math.max(effGapFloor, localPrevEnd + 0.03, mapLocalFrac(wf0));
        const remainingMin = (gapEndIdx - k) * 0.22;
        if (sTime > spanEnd - remainingMin - 0.15) {
          sTime = Math.max(localPrevEnd + 0.02, spanEnd - remainingMin - 0.15);
        }
        let eTime = Math.min(spanEnd - remainingMin, mapLocalFrac(wf1));
        const maxDur = Math.max(4.0, Math.min(9.0, w * 0.4 + 1.5));
        eTime = Math.max(sTime + 0.18, Math.min(eTime, sTime + maxDur));
        localPrevEnd = eTime;
        assigned[k] = {
          startTime: Number(sTime.toFixed(3)),
          endTime: Number(eTime.toFixed(3)),
          sim: 0,
          syncStartIdx: syncGapStart,
          syncEndIdx: syncGapEnd,
        };
      }
      continue;
    }

    const spanTotal = Math.max(0.4, spanEnd - spanStart);
    // Prevent unmatched lines near a long instrumental interlude from expanding across 15s of silence
    const effectiveSpan = prevAnchor && nextAnchor && spanTotal > avgNaturalDur * 1.9
      ? Math.max(0.4, Math.min(spanTotal, avgNaturalDur))
      : spanTotal;

    // Place lines cleanly without stretching across instrumental solo or overshooting nextAnchor
    let cur = spanStart;
    for (let k = gapStartIdx; k <= gapEndIdx; k++) {
      const localIdx = k - gapStartIdx;
      const w = gapWeights[localIdx];
      const rawSlice = (w / sumW) * effectiveSpan;
      const maxDur = Math.max(2.6, Math.min(6.5, w * 0.35 + 1.0));
      const slice = Math.min(rawSlice, maxDur);
      const rawEnd = Math.max(cur + 0.2, cur + slice - 0.04);
      const clampedEnd = nextAnchor
        ? Math.min(rawEnd, nextAnchor.startTime - (gapEndIdx - k) * 0.25 - 0.03)
        : rawEnd;
      assigned[k] = {
        startTime: Number(cur.toFixed(3)),
        endTime: Number(Math.max(cur + 0.15, clampedEnd).toFixed(3)),
        sim: 0,
        syncStartIdx: syncGapStart,
        syncEndIdx: syncGapEnd,
      };
      cur += rawSlice;
    }
  }

  // Final monotonic + solo-tail calibration pass across all Wiki lines
  let lastEnd = 0;
  return pairs.map((pair, i) => {
    const slot = assigned[i]!;
    const mora = estimateVocalMoraCount(pair.text, pair.romanization || wikiReads[i] || undefined);
    let sTime = slot.startTime;
    let eTime = slot.endTime;

    if (i > 0 && sTime < lastEnd + 0.02) {
      sTime = lastEnd + 0.02;
    }
    if (!slot.hasMergedSpan && (!slot.words || slot.words.length === 0)) {
      const maxBelievable = sTime + Math.max(4.5, Math.min(9.5, mora * 0.42 + 1.8));
      eTime = Math.min(eTime, maxBelievable);
    }
    eTime = Math.max(sTime + 0.25, eTime);
    lastEnd = eTime;

    return {
      ...pair,
      furigana: '',
      startTime: Number(sTime.toFixed(3)),
      endTime: Number(eTime.toFixed(3)),
      ...(slot.words && slot.words.length > 0 ? { words: slot.words } : {}),
    };
  });
}

/**
 * Looks up complementary Japanese/Romaji reading for a user-provided reference line
 * from a matched Hello! Project Lyrics Wiki page (preserves 100% of user text!).
 */
export function findComplementaryWikiReading(
  userLineText: string,
  lineIdx: number,
  totalUserLines: number,
  wiki: HelloProWikiLyricsResult,
  targetIsRomaji: boolean
): { romanization?: string; japaneseText?: string; translation?: string } {
  const userHasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(userLineText);
  const sourceList = userHasJp ? wiki.japaneseLines : wiki.romajiLines;
  const pairMap = userHasJp ? wiki.pairedJpToRomaji : wiki.pairedRomajiToJp;
  const enMap = userHasJp ? wiki.pairedJpToEnglish : wiki.pairedRomajiToEnglish;
  if (sourceList.length === 0) return {};

  const expectedIdx = Math.round(
    (lineIdx / Math.max(1, totalUserLines - 1)) * (sourceList.length - 1)
  );
  const compWindow = Math.max(6, Math.min(20, Math.abs(sourceList.length - totalUserLines) + 4));
  const windowStart = Math.max(0, expectedIdx - compWindow);
  const windowEnd = Math.min(sourceList.length - 1, expectedIdx + compWindow);

  const userComp = lineToComparisonRomaji(userLineText);
  let bestIdx = -1;
  let bestSim = 0;

  if (totalUserLines === sourceList.length && lineIdx >= 0 && lineIdx < sourceList.length) {
    const directSim = bigramSimilarity(userComp, lineToComparisonRomaji(sourceList[lineIdx]));
    if (directSim >= 0.58) {
      bestIdx = lineIdx;
      bestSim = directSim;
    }
  }

  if (bestIdx === -1) {
    let bestScore = -1;
    for (let i = windowStart; i <= windowEnd; i++) {
      const candComp = lineToComparisonRomaji(sourceList[i]);
      const sim = bigramSimilarity(userComp, candComp);
      const score = sim - Math.abs(i - expectedIdx) * 0.015;
      if (score > bestScore) {
        bestScore = score;
        bestSim = sim;
        bestIdx = i;
      }
    }
  }

  if (bestIdx !== -1 && bestSim >= 0.45) {
    const matchedCompanion = pairMap.get(bestIdx);
    const matchedEn = enMap.get(bestIdx) || '';
    if (matchedCompanion || matchedEn) {
      return userHasJp
        ? {
            ...(matchedCompanion ? { romanization: matchedCompanion } : {}),
            japaneseText: userLineText,
            ...(matchedEn ? { translation: matchedEn } : {}),
          }
        : {
            ...(matchedCompanion ? { japaneseText: matchedCompanion } : {}),
            romanization: userLineText,
            ...(matchedEn ? { translation: matchedEn } : {}),
          };
    }
  }
  return {};
}

function normColorMatchStr(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function findMatchingWikiColorLineIdx(params: {
  lineText: string;
  lineRomanization?: string;
  lineIdx: number;
  totalLines: number;
  wiki: HelloProWikiLyricsResult;
}): number {
  const { lineText, lineRomanization, lineIdx, totalLines, wiki } = params;
  if (!wiki.hasColorCoding || wiki.romajiColoredLines.length === 0) return -1;

  const lineHasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(lineText || '');
  const romCandidate = (lineRomanization && !/[\u3040-\u30ff\u4e00-\u9faf]/.test(lineRomanization))
    ? lineRomanization
    : lineText;
  const lineRomComp = lineToComparisonRomaji(romCandidate);
  const lineTextComp = lineToComparisonRomaji(lineText);

  // Fast exact 1:1 index alignment check (prevents repeated choruses from picking wrong chorus color)
  if (!lineHasJp && totalLines === wiki.romajiLines.length && lineIdx < wiki.romajiLines.length) {
    const sim = bigramSimilarity(lineRomComp, lineToComparisonRomaji(wiki.romajiLines[lineIdx]));
    if (sim >= 0.42) return lineIdx;
  }
  if (lineHasJp && totalLines === wiki.japaneseLines.length && lineIdx < wiki.japaneseLines.length) {
    const sim = bigramSimilarity(lineTextComp, lineToComparisonRomaji(wiki.japaneseLines[lineIdx]));
    if (sim >= 0.42) {
      const mapped = wiki.pairedJpToRomajiIdx.get(lineIdx);
      if (typeof mapped === 'number' && mapped < wiki.romajiColoredLines.length) {
        return mapped;
      }
      if (wiki.japaneseLines.length === wiki.romajiColoredLines.length) {
        return lineIdx;
      }
    }
  }

  // Sliding positional window across Romaji lines
  let bestRomIdx = -1;
  let bestRomScore = -1;
  const expectedRomIdx = Math.round(
    (lineIdx / Math.max(1, totalLines - 1)) * Math.max(0, wiki.romajiLines.length - 1)
  );
  const romStart = Math.max(0, expectedRomIdx - 7);
  const romEnd = Math.min(wiki.romajiLines.length - 1, expectedRomIdx + 7);
  for (let i = romStart; i <= romEnd; i++) {
    const rawSim = bigramSimilarity(lineRomComp, lineToComparisonRomaji(wiki.romajiLines[i]));
    if (rawSim < 0.42) continue;
    const score = rawSim - Math.abs(i - expectedRomIdx) * 0.025;
    if (score > bestRomScore) {
      bestRomScore = score;
      bestRomIdx = i;
    }
  }

  // Also check Japanese lines when output line is Japanese
  if (lineHasJp && wiki.japaneseLines.length > 0) {
    const expectedJpIdx = Math.round(
      (lineIdx / Math.max(1, totalLines - 1)) * Math.max(0, wiki.japaneseLines.length - 1)
    );
    const jpStart = Math.max(0, expectedJpIdx - 7);
    const jpEnd = Math.min(wiki.japaneseLines.length - 1, expectedJpIdx + 7);
    let bestJpIdx = -1;
    let bestJpScore = -1;
    for (let j = jpStart; j <= jpEnd; j++) {
      const rawSim = bigramSimilarity(lineTextComp, lineToComparisonRomaji(wiki.japaneseLines[j]));
      if (rawSim < 0.42) continue;
      const score = rawSim - Math.abs(j - expectedJpIdx) * 0.025;
      if (score > bestJpScore) {
        bestJpScore = score;
        bestJpIdx = j;
      }
    }
    if (bestJpIdx !== -1 && bestJpScore >= bestRomScore) {
      const mapped = wiki.pairedJpToRomajiIdx.get(bestJpIdx);
      if (typeof mapped === 'number' && mapped < wiki.romajiColoredLines.length) {
        return mapped;
      }
    }
  }

  if (bestRomIdx !== -1) return bestRomIdx;

  // Wide fallback scan across whole song for offset/reordered transcripts (prefer closest to expectedRomIdx)
  let fallbackIdx = -1;
  let fallbackScore = -1;
  for (let i = 0; i < wiki.romajiLines.length; i++) {
    const rawSim = bigramSimilarity(lineRomComp, lineToComparisonRomaji(wiki.romajiLines[i]));
    if (rawSim < 0.65) continue;
    const score = rawSim - Math.abs(i - expectedRomIdx) * 0.008;
    if (score > fallbackScore) {
      fallbackScore = score;
      fallbackIdx = i;
    }
  }
  return fallbackIdx;
}

/**
 * Applies Hello! Project Lyrics Wiki member color codes (and #FFFFFF for white/unison parts)
 * to word tokens in a line, supporting both Romaji and Japanese lines and multi-member mid-line handoffs.
 */
export function applyWikiColorsToFormattedWords<
  T extends {
    text: string;
    romanization?: string;
    japaneseText?: string;
    color?: string;
  }
>(params: {
  lineText: string;
  lineRomanization?: string;
  lineJapaneseText?: string;
  words: T[];
  lineIdx: number;
  totalLines: number;
  wiki: HelloProWikiLyricsResult;
}): T[] {
  const { lineText, lineRomanization, words, lineIdx, totalLines, wiki } = params;
  if (!wiki || !wiki.hasColorCoding || wiki.romajiColoredLines.length === 0 || !Array.isArray(words) || words.length === 0) {
    return words;
  }

  const matchedIdx = findMatchingWikiColorLineIdx({
    lineText,
    lineRomanization,
    lineIdx,
    totalLines,
    wiki,
  });

  if (matchedIdx < 0 || matchedIdx >= wiki.romajiColoredLines.length) {
    return words;
  }

  const segments = wiki.romajiColoredLines[matchedIdx];
  if (!segments || segments.length === 0) return words;

  const voicedSegments = segments.filter((s) => /[\p{L}\p{N}]/u.test(s.text));
  const uniqueColors = new Set(
    (voicedSegments.length > 0 ? voicedSegments : segments).map((s) => s.color || '#FFFFFF')
  );

  if (uniqueColors.size === 1) {
    const uniformColor = [...uniqueColors][0] || '#FFFFFF';
    return words.map((w) => ({
      ...w,
      color: uniformColor,
    }));
  }

  // Multi-color line: build contiguous normalized character spans across segments
  const spans: Array<{ start: number; end: number; color: string }> = [];
  let fullNorm = '';
  for (const seg of segments) {
    const segNorm = normColorMatchStr(seg.text);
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
    const fallbackColor = segments[0]?.color || '#FFFFFF';
    return words.map((w) => ({ ...w, color: fallbackColor }));
  }

  const colorAtPos = (pos: number): string => {
    const clamped = Math.max(0, Math.min(fullNorm.length - 0.001, pos));
    for (const sp of spans) {
      if (clamped >= sp.start && clamped < sp.end) return sp.color;
    }
    return spans[spans.length - 1].color;
  };

  const wordWeights = words.map((w) =>
    Math.max(1, (w.romanization || w.text || '').replace(/\s+/g, '').length)
  );
  const totalWeight = Math.max(1, wordWeights.reduce((sum, wt) => sum + wt, 0));

  let accWeight = 0;
  let cursor = 0;
  let lastAssignedColor = spans[0].color;

  return words.map((w, wIdx) => {
    const wWt = wordWeights[wIdx];
    const wRomSrc =
      w.romanization && !/[\u3040-\u30ff\u4e00-\u9faf]/.test(w.romanization)
        ? w.romanization
        : !/[\u3040-\u30ff\u4e00-\u9faf]/.test(w.text || '')
          ? w.text || ''
          : wanakana.toRomaji(w.text || '');
    const wNorm = normColorMatchStr(wRomSrc);

    let chosenColor = lastAssignedColor;
    if (wNorm.length > 0) {
      const searchStart = Math.max(0, cursor - 2);
      const foundAt = fullNorm.indexOf(wNorm, searchStart);
      if (foundAt !== -1 && foundAt <= cursor + 18) {
        chosenColor = colorAtPos(foundAt + wNorm.length * 0.5);
        cursor = foundAt + wNorm.length;
      } else {
        const propFrac = (accWeight + wWt * 0.5) / totalWeight;
        chosenColor = colorAtPos(propFrac * fullNorm.length);
        cursor = Math.max(cursor, Math.round(((accWeight + wWt) / totalWeight) * fullNorm.length));
      }
    }

    accWeight += wWt;
    lastAssignedColor = chosenColor;
    return {
      ...w,
      color: chosenColor,
    };
  });
}
