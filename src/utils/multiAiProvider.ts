import crypto from 'crypto';
import * as wanakana from 'wanakana';
import { GoogleGenAI } from '@google/genai';
import { estimateVocalMoraCount } from './offlineJapaneseTranslator';

export type AiProviderId = 'gemini' | 'groq' | 'openrouter' | 'openai' | 'custom' | 'whisper';

export interface GenerateContentLikeParams {
  model: string;
  contents: any;
  config?: {
    systemInstruction?: string;
    responseMimeType?: string;
    responseSchema?: any;
    thinkingConfig?: any;
  };
}

export interface GenerateContentLikeResult {
  text: string;
  providerUsed?: AiProviderId;
}

const PLACEHOLDER_KEYS = new Set(['', 'MY_GEMINI_API_KEY', 'YOUR_API_KEY', 'NONE', 'NULL']);

export function cleanEnvKey(val: string | undefined): string {
  const trimmed = (val || '').trim().replace(/^["']|["']$/g, '').trim();
  if (!trimmed || PLACEHOLDER_KEYS.has(trimmed.toUpperCase())) return '';
  return trimmed;
}

export function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 8) return '••••' + secret.slice(-2);
  return `${secret.slice(0, 4)}••••${secret.slice(-4)}`;
}

export function validateSafeAiBaseUrl(rawUrl: string | undefined): string | null {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  if (trimmed === 'local://whisper-cli') return trimmed;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    if (parsed.protocol === 'https:') {
      // Block cloud metadata / private RFC1918 targets over HTTPS just in case
      if (
        host === '169.254.169.254' ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
      ) {
        return null;
      }
      return trimmed;
    }
    if (parsed.protocol === 'http:' && isLocalHost) {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

export function getConfiguredAiProviders(): AiProviderId[] {
  const geminiKey = cleanEnvKey(process.env.GEMINI_API_KEY);
  const groqKey = cleanEnvKey(process.env.GROQ_API_KEY);
  const openrouterKey = cleanEnvKey(process.env.OPENROUTER_API_KEY);
  const openaiKey = cleanEnvKey(process.env.OPENAI_API_KEY);
  const customBaseUrl = validateSafeAiBaseUrl(process.env.CUSTOM_AI_BASE_URL);
  const whisperBaseUrl = validateSafeAiBaseUrl(process.env.LOCAL_WHISPER_BASE_URL);

  const available: AiProviderId[] = [];
  if (geminiKey) available.push('gemini');
  if (groqKey) available.push('groq');
  if (openrouterKey) available.push('openrouter');
  if (openaiKey) available.push('openai');
  if (customBaseUrl) available.push('custom');
  if (whisperBaseUrl) available.push('whisper');

  const preferredRaw = (process.env.AI_PROVIDER || 'auto').trim().toLowerCase() as AiProviderId | 'auto';
  if (preferredRaw !== 'auto' && available.includes(preferredRaw)) {
    return [preferredRaw, ...available.filter((p) => p !== preferredRaw)];
  }
  return available;
}

export function hasAnyConfiguredAiProvider(): boolean {
  return getConfiguredAiProviders().length > 0;
}

export function getAiConfigStatusSummary() {
  const geminiKey = cleanEnvKey(process.env.GEMINI_API_KEY);
  const groqKey = cleanEnvKey(process.env.GROQ_API_KEY);
  const openrouterKey = cleanEnvKey(process.env.OPENROUTER_API_KEY);
  const openaiKey = cleanEnvKey(process.env.OPENAI_API_KEY);
  const customBaseUrl = validateSafeAiBaseUrl(process.env.CUSTOM_AI_BASE_URL) || '';
  const customApiKey = cleanEnvKey(process.env.CUSTOM_AI_API_KEY);
  const customModel = (process.env.CUSTOM_AI_MODEL || '').trim();
  const localWhisperBaseUrl = validateSafeAiBaseUrl(process.env.LOCAL_WHISPER_BASE_URL) || '';
  const localWhisperModel =
    (process.env.LOCAL_WHISPER_MODEL || process.env.CUSTOM_WHISPER_MODEL || '').trim() ||
    'Systran/faster-whisper-small';
  const rawPreferred = (process.env.AI_PROVIDER || 'auto').trim().toLowerCase();
  const aiProvider = ['auto', 'gemini', 'groq', 'openrouter', 'openai', 'custom', 'whisper'].includes(rawPreferred)
    ? rawPreferred
    : 'auto';

  return {
    aiProvider,
    activeProviders: getConfiguredAiProviders(),
    providers: {
      gemini: { configured: Boolean(geminiKey), masked: maskSecret(geminiKey) },
      groq: { configured: Boolean(groqKey), masked: maskSecret(groqKey) },
      openrouter: { configured: Boolean(openrouterKey), masked: maskSecret(openrouterKey) },
      openai: { configured: Boolean(openaiKey), masked: maskSecret(openaiKey) },
      custom: {
        configured: Boolean(customBaseUrl),
        baseUrl: customBaseUrl,
        model: customModel,
        hasApiKey: Boolean(customApiKey),
        maskedApiKey: maskSecret(customApiKey),
      },
      whisper: {
        configured: Boolean(localWhisperBaseUrl),
        baseUrl: localWhisperBaseUrl,
        model: localWhisperModel,
      },
    },
  };
}

function getProviderConfig(provider: AiProviderId): {
  baseUrl: string;
  apiKey: string;
  chatModel: string;
  audioModel: string;
  whisperModel?: string;
} {
  switch (provider) {
    case 'groq':
      return {
        baseUrl: 'https://api.groq.com/openai/v1',
        apiKey: cleanEnvKey(process.env.GROQ_API_KEY),
        chatModel: (process.env.GROQ_MODEL || '').trim() || 'llama-3.3-70b-versatile',
        audioModel: (process.env.GROQ_WHISPER_MODEL || '').trim() || 'whisper-large-v3',
        whisperModel: (process.env.GROQ_WHISPER_MODEL || '').trim() || 'whisper-large-v3',
      };
    case 'openrouter':
      return {
        baseUrl: 'https://openrouter.ai/api/v1',
        apiKey: cleanEnvKey(process.env.OPENROUTER_API_KEY),
        chatModel: (process.env.OPENROUTER_MODEL || '').trim() || 'google/gemini-2.5-flash',
        audioModel:
          (process.env.OPENROUTER_AUDIO_MODEL || process.env.OPENROUTER_MODEL || '').trim() ||
          'google/gemini-2.5-flash',
      };
    case 'openai':
      return {
        baseUrl: 'https://api.openai.com/v1',
        apiKey: cleanEnvKey(process.env.OPENAI_API_KEY),
        chatModel: (process.env.OPENAI_MODEL || '').trim() || 'gpt-4o-mini',
        audioModel: (process.env.OPENAI_AUDIO_MODEL || '').trim() || 'whisper-1',
        whisperModel: (process.env.OPENAI_WHISPER_MODEL || '').trim() || 'whisper-1',
      };
    case 'custom': {
      const safeBase = validateSafeAiBaseUrl(process.env.CUSTOM_AI_BASE_URL) || 'http://127.0.0.1:11434/v1';
      return {
        baseUrl: safeBase,
        apiKey: cleanEnvKey(process.env.CUSTOM_AI_API_KEY) || 'local-ai',
        chatModel: (process.env.CUSTOM_AI_MODEL || '').trim() || 'llama3.1',
        audioModel: (process.env.CUSTOM_AI_AUDIO_MODEL || process.env.CUSTOM_AI_MODEL || '').trim() || 'whisper-1',
        whisperModel: (process.env.CUSTOM_WHISPER_MODEL || '').trim() || 'whisper-1',
      };
    }
    case 'whisper': {
      const safeBase = validateSafeAiBaseUrl(process.env.LOCAL_WHISPER_BASE_URL) || 'http://127.0.0.1:8000/v1';
      const modelChoice =
        (process.env.LOCAL_WHISPER_MODEL || process.env.CUSTOM_WHISPER_MODEL || '').trim() ||
        'Systran/faster-whisper-small';
      return {
        baseUrl: safeBase,
        apiKey: cleanEnvKey(process.env.CUSTOM_AI_API_KEY) || 'local-ai',
        chatModel: '',
        audioModel: modelChoice,
        whisperModel: modelChoice,
      };
    }
    case 'gemini':
    default:
      return {
        baseUrl: '',
        apiKey: cleanEnvKey(process.env.GEMINI_API_KEY),
        chatModel: 'gemini-3.1-flash-lite',
        audioModel: 'gemini-4-hydrogen',
      };
  }
}

function normalizeGeminiContentsParts(contents: any): Array<{
  text?: string;
  inlineData?: { mimeType: string; data: string };
  fileData?: { fileUri: string; mimeType: string };
}> {
  if (typeof contents === 'string') {
    return [{ text: contents }];
  }
  if (contents && Array.isArray(contents.parts)) {
    return contents.parts;
  }
  if (Array.isArray(contents)) {
    const out: any[] = [];
    for (const item of contents) {
      if (typeof item === 'string') out.push({ text: item });
      else if (item?.parts && Array.isArray(item.parts)) out.push(...item.parts);
      else if (item && (item.text || item.inlineData || item.fileData)) out.push(item);
    }
    return out;
  }
  return [{ text: String(contents || '') }];
}

function sanitizeJsonResponseText(raw: string): string {
  let clean = (raw || '').trim();
  const fenced = clean.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    clean = fenced[1].trim();
  }
  return clean;
}

function describeSchemaCompact(schema: any, depth = 0): string {
  if (!schema || depth > 5) return 'any';
  const rawType = String(schema.type || '').toUpperCase();
  if (rawType === 'ARRAY') {
    return `[${describeSchemaCompact(schema.items, depth + 1)}]`;
  }
  if (rawType === 'OBJECT' && schema.properties) {
    const entries = Object.entries(schema.properties).map(
      ([k, v]) => `"${k}": ${describeSchemaCompact(v, depth + 1)}`
    );
    return `{ ${entries.join(', ')} }`;
  }
  if (rawType === 'INTEGER' || rawType === 'NUMBER') return 'number';
  if (rawType === 'BOOLEAN') return 'boolean';
  return 'string';
}

function getAudioFormatExtension(mimeType: string): string {
  const m = (mimeType || '').toLowerCase();
  if (m.includes('wav')) return 'wav';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('webm')) return 'webm';
  if (m.includes('flac')) return 'flac';
  if (m.includes('m4a') || m.includes('mp4')) return 'm4a';
  return 'mp3';
}

async function callOpenAiCompatibleChat(params: {
  provider: AiProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  systemInstruction?: string;
  messages: Array<{ role: 'system' | 'user'; content: any }>;
  expectJsonObject?: boolean;
  schemaHint?: string;
}): Promise<string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (params.apiKey && params.apiKey !== 'local-ai') {
    headers.Authorization = `Bearer ${params.apiKey}`;
  }
  if (params.provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://cokesync.local';
    headers['X-Title'] = 'Coke Sync Karaoke Studio';
  }

  const sysMsg = [
    params.systemInstruction || '',
    params.schemaHint
      ? `IMPORTANT: Respond ONLY with raw valid JSON matching this exact structure (no markdown code fences, no extra explanation): ${params.schemaHint}`
      : 'Respond ONLY with valid JSON.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const body: any = {
    model: params.model,
    temperature: 0.15,
    messages: [{ role: 'system', content: sysMsg }, ...params.messages],
  };

  if (params.expectJsonObject && params.provider !== 'custom') {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetch(`${params.baseUrl}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45000),
  });

  const rawText = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(rawText);
  } catch {
    json = null;
  }

  if (!res.ok) {
    const errDetail = json?.error?.message || json?.message || rawText.slice(0, 220) || `HTTP ${res.status}`;
    const err: any = new Error(`${params.provider.toUpperCase()} API error (${res.status}): ${errDetail}`);
    err.status = res.status;
    throw err;
  }

  const content = json?.choices?.[0]?.message?.content;
  const textContent = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((c: any) => c?.text || '').join('')
      : '';
  return sanitizeJsonResponseText(textContent);
}

export interface WhisperVerboseResult {
  text: string;
  duration?: number;
  segments: Array<{ start: number; end: number; text: string }>;
  words: Array<{ word: string; start: number; end: number }>;
}

const HTTP_WHISPER_CACHE_TTL_MS = 10 * 60 * 1000;
const httpWhisperCache = new Map<string, { ts: number; data: WhisperVerboseResult }>();
const inFlightHttpWhisper = new Map<string, Promise<WhisperVerboseResult>>();

function extractWhisperHintsFromPrompt(
  promptText: string,
  systemInstruction?: string
): { promptHint: string; languageHint: string } {
  const raw = String(promptText || '');
  const numbered = Array.from(raw.matchAll(/^\[\d+\]\s+(.+)$/gm)).map((m) => m[1].trim());
  const sampleLyrics = numbered.slice(0, 6).join(' ');

  const combinedText = `${raw}\n${systemInstruction || ''}`;
  const hasJapaneseChars = /[\u3040-\u30ff\u4e00-\u9faf]/.test(sampleLyrics || raw);
  const hintsRomajiOrJapanese =
    /Japanese|Romaji|Hepburn|Kanji|Kana/i.test(combinedText) ||
    numbered.some((line) => /\b(wa|wo|ga|no|ni|kara|made|kimi|boku|watashi|ai|koi|suk[iy]|da|yo|ne|na|tte|shite)\b/i.test(line));

  let languageHint = 'auto';
  if (hasJapaneseChars || hintsRomajiOrJapanese) {
    languageHint = 'ja';
  } else if (
    numbered.length >= 2 &&
    numbered.every((l) => /^[\x00-\x7F]+$/.test(l)) &&
    /\b(the|and|you|love|my|this|with|for|that|what|when)\b/i.test(sampleLyrics)
  ) {
    languageHint = 'en';
  }

  // Never feed Romaji or pre-song lyrics as --prompt prefix (causes intro hallucinations & Romaji garbling with -l ja).
  // Instead, provide a minimal script style guide matching the target vocal language.
  const promptHint =
    languageHint === 'ja'
      ? '日本語の歌詞。English words verbatim.'
      : languageHint === 'en'
        ? 'English song lyrics.'
        : '';

  return {
    promptHint,
    languageHint,
  };
}

async function callWhisperTranscription(params: {
  provider: AiProviderId;
  baseUrl: string;
  apiKey: string;
  whisperModel: string;
  audioBase64: string;
  mimeType: string;
  promptHint?: string;
  languageHint?: string;
}): Promise<WhisperVerboseResult> {
  const cleanB64 = params.audioBase64.replace(/^data:[^;]+;base64,/, '');
  const audioBuf = Buffer.from(cleanB64, 'base64');
  const langArg =
    params.languageHint && /^[a-z]{2,4}$/i.test(params.languageHint.trim()) && params.languageHint !== 'auto'
      ? params.languageHint.trim().toLowerCase()
      : '';
  const hash = crypto.createHash('sha1').update(audioBuf).digest('hex');
  const cacheKey = `${hash}::${params.baseUrl}::${params.whisperModel}::${langArg || 'auto'}`;

  const cached = httpWhisperCache.get(cacheKey);
  if (cached && Date.now() - cached.ts <= HTTP_WHISPER_CACHE_TTL_MS) {
    return cached.data;
  }
  const existing = inFlightHttpWhisper.get(cacheKey);
  if (existing) {
    return await existing;
  }

  const job = (async (): Promise<WhisperVerboseResult> => {
    const ext = getAudioFormatExtension(params.mimeType);

    const form = new FormData();
    const blob = new Blob([audioBuf], { type: params.mimeType || 'audio/mp3' });
    form.append('file', blob, `audio.${ext}`);
    form.append('model', params.whisperModel);
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'segment');
    form.append('timestamp_granularities[]', 'word');
    if (langArg) {
      form.append('language', langArg);
    }
    if (params.promptHint && params.promptHint.trim()) {
      form.append('prompt', params.promptHint.trim().slice(0, 180));
    }

    const headers: Record<string, string> = {};
    if (params.apiKey && params.apiKey !== 'local-ai') {
      headers.Authorization = `Bearer ${params.apiKey}`;
    }

    const res = await fetch(`${params.baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers,
      body: form,
      ...(params.provider === 'whisper' ? {} : { signal: AbortSignal.timeout(120000) }),
    });

    const rawText = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(rawText);
    } catch {
      json = null;
    }

    if (!res.ok) {
      const errDetail = json?.error?.message || json?.message || rawText.slice(0, 220) || `HTTP ${res.status}`;
      const err: any = new Error(`${params.provider.toUpperCase()} Whisper error (${res.status}): ${errDetail}`);
      err.status = res.status;
      throw err;
    }

    const segments: Array<{ start: number; end: number; text: string }> = Array.isArray(json?.segments)
      ? json.segments
          .filter((s: any) => typeof s?.start === 'number' && typeof s?.end === 'number' && String(s?.text || '').trim())
          .map((s: any) => ({
            start: Number(Number(s.start).toFixed(2)),
            end: Number(Math.max(Number(s.start) + 0.2, Number(s.end)).toFixed(2)),
            text: String(s.text || '').trim(),
          }))
      : [];

    const words: Array<{ word: string; start: number; end: number }> = Array.isArray(json?.words)
      ? json.words
          .filter((w: any) => typeof w?.start === 'number' && typeof w?.end === 'number' && String(w?.word || '').trim())
          .map((w: any) => ({
            word: String(w.word || '').trim(),
            start: Number(Number(w.start).toFixed(2)),
            end: Number(Math.max(Number(w.start) + 0.04, Number(w.end)).toFixed(2)),
          }))
      : [];

    if (segments.length === 0 && typeof json?.text === 'string' && json.text.trim()) {
      const dur = typeof json.duration === 'number' && json.duration > 0 ? json.duration : 120;
      const rawPieces = json.text
        .split(/[\n。!?]+/)
        .map((s: string) => s.trim())
        .filter(Boolean);
      const step = dur / Math.max(1, rawPieces.length);
      rawPieces.forEach((txt: string, idx: number) => {
        segments.push({
          start: Number((idx * step).toFixed(2)),
          end: Number(Math.max(idx * step + 0.4, (idx + 1) * step - 0.1).toFixed(2)),
          text: txt,
        });
      });
    }

    const result: WhisperVerboseResult = {
      text: String(json?.text || ''),
      duration: typeof json?.duration === 'number' ? json.duration : undefined,
      segments,
      words,
    };
    if (httpWhisperCache.size >= 6) {
      const oldest = httpWhisperCache.keys().next().value;
      if (oldest) httpWhisperCache.delete(oldest);
    }
    httpWhisperCache.set(cacheKey, { ts: Date.now(), data: result });
    return result;
  })();

  inFlightHttpWhisper.set(cacheKey, job);
  try {
    return await job;
  } finally {
    inFlightHttpWhisper.delete(cacheKey);
  }
}

function projectWhisperWordsOntoPass2Chunk(
  promptText: string,
  whisper: WhisperVerboseResult
): string | null {
  const jsonStart = promptText.indexOf('[');
  if (jsonStart === -1) return null;
  let chunkItems: Array<{ i: number; s: number; e: number; w: string[] }> = [];
  try {
    chunkItems = JSON.parse(promptText.slice(jsonStart));
  } catch {
    return null;
  }
  if (!Array.isArray(chunkItems) || chunkItems.length === 0) return null;

  const out = chunkItems.map((item, itemIdx) => {
    const wordsArr = Array.isArray(item.w) && item.w.length > 0 ? item.w : ['a'];
    const baseS = Number(item.s) || 0;
    const baseE = Math.max(baseS + 0.25, Number(item.e) || baseS + 2);
    const prevItemE = itemIdx > 0 ? Number(chunkItems[itemIdx - 1].e) : 0;
    const nextItemS = itemIdx + 1 < chunkItems.length ? Number(chunkItems[itemIdx + 1].s) : Infinity;

    const minWinS =
      itemIdx > 0 && Number.isFinite(prevItemE)
        ? Math.max(0, baseS - 0.16, (prevItemE + baseS) / 2)
        : Math.max(0, baseS - 0.2);
    const maxWinE = Number.isFinite(nextItemS)
      ? Math.min(baseE + 0.16, Math.max(baseE, (baseE + nextItemS) / 2))
      : baseE + 0.2;

    // Match Whisper words whose midpoint falls strictly inside this line's non-overlapping boundary window
    const matchedWords = whisper.words.filter((w) => {
      const mid = (w.start + w.end) / 2;
      return mid >= minWinS && mid <= maxWinE;
    });

    let lineS =
      matchedWords.length > 0
        ? Number(Math.max(minWinS, Math.min(baseS + 0.22, Math.max(baseS - 0.22, matchedWords[0].start))).toFixed(2))
        : Number(baseS.toFixed(2));
    let lineE =
      matchedWords.length > 0
        ? Number(
            Math.max(
              lineS + 0.25,
              Math.min(maxWinE, Math.max(baseE - 0.22, Math.min(baseE + 0.22, matchedWords[matchedWords.length - 1].end)))
            ).toFixed(2)
          )
        : Number(baseE.toFixed(2));

    if (Number.isFinite(nextItemS) && lineE > nextItemS - 0.04 && nextItemS > lineS + 0.25) {
      lineE = Number(Math.max(lineS + 0.2, nextItemS - 0.04).toFixed(2));
    }

    const totalMoraUnits = wordsArr.reduce((acc, w) => acc + Math.max(1, estimateVocalMoraCount(w)), 0);
    const ws: number[] = [];
    const we: number[] = [];

    const distinctWordStarts = new Set(matchedWords.map((mw) => mw.start.toFixed(2))).size;
    const matchedSpan =
      matchedWords.length >= 2
        ? matchedWords[matchedWords.length - 1].end - matchedWords[0].start
        : 0;
    const hasReliableWordTiming =
      matchedWords.length >= 2 &&
      distinctWordStarts >= 2 &&
      matchedSpan >= Math.max(0.22, (lineE - lineS) * 0.35);

    if (hasReliableWordTiming) {
      // Interpolate target words monotonically across actual Whisper word checkpoints to keep real vocal rhythm & holds
      const wWeights = matchedWords.map((mw) => Math.max(1, estimateVocalMoraCount(mw.word)));
      const wTotal = wWeights.reduce((a, b) => a + b, 0) || matchedWords.length;
      const wCheckpoints: Array<{ f0: number; f1: number; start: number; end: number }> = [];
      let wAcc = 0;
      for (let k = 0; k < matchedWords.length; k++) {
        const f0 = wAcc / wTotal;
        wAcc += wWeights[k];
        const f1 = wAcc / wTotal;
        wCheckpoints.push({
          f0,
          f1,
          start: Math.max(lineS, Math.min(lineE, matchedWords[k].start)),
          end: Math.max(lineS, Math.min(lineE, matchedWords[k].end)),
        });
      }

      const mapFrac = (f: number): number => {
        const cl = Math.max(0, Math.min(1, f));
        for (const cp of wCheckpoints) {
          if (cl <= cp.f1 + 1e-6) {
            const loc = Math.max(1e-6, cp.f1 - cp.f0);
            return cp.start + Math.max(0, Math.min(1, (cl - cp.f0) / loc)) * Math.max(0.04, cp.end - cp.start);
          }
        }
        return lineE;
      };

      let accTarget = 0;
      let prevEnd = lineS;
      wordsArr.forEach((w, idx) => {
        const f0 = accTarget / Math.max(1, totalMoraUnits);
        accTarget += Math.max(1, estimateVocalMoraCount(w));
        const f1 = accTarget / Math.max(1, totalMoraUnits);

        let wS = idx === 0 ? lineS : Math.max(prevEnd, mapFrac(f0));
        let wE = idx === wordsArr.length - 1 ? lineE : Math.max(wS + 0.05, mapFrac(f1));
        if (wE > lineE) wE = lineE;
        if (wS >= wE) wS = Math.max(lineS, wE - 0.04);

        ws.push(Number(wS.toFixed(2)));
        we.push(Number(Math.max(wS + 0.04, wE).toFixed(2)));
        prevEnd = wE;
      });
    } else {
      const span = Math.max(0.15, lineE - lineS);
      let cursor = lineS;
      wordsArr.forEach((w, idx) => {
        const frac = Math.max(1, estimateVocalMoraCount(w)) / Math.max(1, totalMoraUnits);
        const dur = idx === wordsArr.length - 1 ? Math.max(0.05, lineE - cursor) : Math.max(0.05, span * frac);
        ws.push(Number(cursor.toFixed(2)));
        const endT = idx === wordsArr.length - 1 ? lineE : Math.min(lineE, cursor + dur);
        we.push(Number(Math.max(cursor + 0.04, endT).toFixed(2)));
        cursor = endT;
      });
    }

    return {
      i: item.i,
      s: lineS,
      e: lineE,
      ws,
      we,
    };
  });

  return JSON.stringify(out);
}

function splitLongWhisperSegmentsByPauses(
  segments: Array<{ start: number; end: number; text: string }>,
  words: Array<{ word: string; start: number; end: number }>
): Array<{ start: number; end: number; text: string; words: Array<{ word: string; start: number; end: number }> }> {
  const result: Array<{ start: number; end: number; text: string; words: Array<{ word: string; start: number; end: number }> }> = [];

  for (const seg of segments) {
    const segWords = words.filter((w) => w.end >= seg.start - 0.08 && w.start <= seg.end + 0.08);
    const segDur = seg.end - seg.start;
    if ((segDur <= 4.6 && seg.text.length <= 34) || segWords.length < 4) {
      result.push({
        start: seg.start,
        end: seg.end,
        text: seg.text,
        words: segWords,
      });
      continue;
    }

    // Split at internal word gaps >= 0.28s when both sides keep >= 0.7s or >= 2 words
    const groups: Array<Array<{ word: string; start: number; end: number }>> = [];
    let currentGroup: Array<{ word: string; start: number; end: number }> = [segWords[0]];
    for (let k = 1; k < segWords.length; k++) {
      const prevW = segWords[k - 1];
      const curW = segWords[k];
      const gap = curW.start - prevW.end;
      const curSpan = prevW.end - currentGroup[0].start;
      if (gap >= 0.28 && currentGroup.length >= 2 && curSpan >= 0.65) {
        groups.push(currentGroup);
        currentGroup = [curW];
      } else {
        currentGroup.push(curW);
      }
    }
    if (currentGroup.length > 0) groups.push(currentGroup);

    if (groups.length <= 1) {
      result.push({ start: seg.start, end: seg.end, text: seg.text, words: segWords });
    } else {
      for (let gIdx = 0; gIdx < groups.length; gIdx++) {
        const g = groups[gIdx];
        const gStart = gIdx === 0 ? Math.min(seg.start, g[0].start) : g[0].start;
        const gEnd = gIdx === groups.length - 1 ? Math.max(seg.end, g[g.length - 1].end) : g[g.length - 1].end;
        const gText = g.map((w) => w.word).join(/[\u3040-\u30ff\u4e00-\u9faf]/.test(seg.text) ? '' : ' ').trim() || seg.text;
        result.push({
          start: Number(gStart.toFixed(2)),
          end: Number(Math.max(gStart + 0.18, gEnd).toFixed(2)),
          text: gText,
          words: g,
        });
      }
    }
  }

  return result;
}

function normalizeCompactForAlign(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[\s()\[\]{}<>「」『』【】.,!?'"`・…—–\-~〜♪♫★☆、。\u3000]+/g, '');
}

function normalizePhoneticForAlign(text: string): string {
  const rom = /[\u3040-\u309f\u30a0-\u30ff]/.test(text)
    ? wanakana.toRomaji(text)
    : text;
  return normalizeCompactForAlign(rom)
    .replace(/ou|oo|oh/g, 'o')
    .replace(/uu/g, 'u')
    .replace(/ei|ee/g, 'e')
    .replace(/aa/g, 'a')
    .replace(/ii/g, 'i')
    .replace(/wo/g, 'o')
    .replace(/du/g, 'zu')
    .replace(/di/g, 'ji')
    .replace(/shi/g, 'si')
    .replace(/chi/g, 'ti')
    .replace(/tsu/g, 'tu')
    .replace(/fu/g, 'hu')
    .replace(/nm/g, 'mm')
    .replace(/([a-z])\1+/g, '$1');
}

function diceBigramSim(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return a === b ? 1 : 0;
  const counts = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2);
    counts.set(bg, (counts.get(bg) || 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2);
    const c = counts.get(bg) || 0;
    if (c > 0) {
      hits++;
      counts.set(bg, c - 1);
    }
  }
  return (2 * hits) / (a.length - 1 + (b.length - 1));
}

export async function alignReferenceLinesToWhisperSegments(
  lineInputs: Array<{ i: number; t: string }>,
  whisper: WhisperVerboseResult,
  romanizeText?: (text: string) => Promise<string> | string
): Promise<Array<{ i: number; startTime: number; endTime: number; words?: Array<{ word: string; start: number; end: number }> }>> {
  const N = lineInputs.length;
  const phrases = splitLongWhisperSegmentsByPauses(whisper.segments, whisper.words);
  const M = phrases.length;
  if (N === 0 || M === 0) return [];

  const toForms = async (raw: string) => {
    const hasJp = /[\u3040-\u30ff\u4e00-\u9faf]/.test(raw);
    let rom = '';
    if (hasJp) {
      if (romanizeText) {
        try {
          rom = String(await romanizeText(raw) || '');
        } catch {
          rom = '';
        }
      }
      if (!rom || /[\u4e00-\u9faf]/.test(rom)) {
        rom = wanakana.toRomaji(raw);
      }
    }
    const baseForPhon = rom || raw;
    return {
      compact: normalizeCompactForAlign(raw),
      romanizedCompact: normalizeCompactForAlign(rom || raw),
      phonetic: normalizePhoneticForAlign(baseForPhon),
    };
  };

  const refForms = await Promise.all(lineInputs.map((l) => toForms(l.t)));
  const segForms = await Promise.all(phrases.map((p) => toForms(p.text)));

  const simRefToSeg = (rStart: number, rCount: number, sStart: number, sCount: number): number => {
    const rCompact = refForms.slice(rStart, rStart + rCount).map((f) => f.compact).join('');
    const rRom = refForms.slice(rStart, rStart + rCount).map((f) => f.romanizedCompact).join('');
    const rPhon = refForms.slice(rStart, rStart + rCount).map((f) => f.phonetic).join('');

    const sCompact = segForms.slice(sStart, sStart + sCount).map((f) => f.compact).join('');
    const sRom = segForms.slice(sStart, sStart + sCount).map((f) => f.romanizedCompact).join('');
    const sPhon = segForms.slice(sStart, sStart + sCount).map((f) => f.phonetic).join('');

    return Math.max(
      diceBigramSim(rCompact, sCompact),
      diceBigramSim(rRom, sRom),
      diceBigramSim(rPhon, sPhon)
    );
  };

  const simMatrix: number[][] = Array.from({ length: N }, (_, i) =>
    Array.from({ length: M }, (_, j) => simRefToSeg(i, 1, j, 1))
  );

  // Monotonic DP supporting 1:1, 2:1 (merged Whisper phrase), 1:2, 1:3, and skips
  const NEG_INF = -1e9;
  const cols = M + 1;
  const dp = new Float64Array((N + 1) * cols).fill(NEG_INF);
  const bt = new Uint8Array((N + 1) * cols);
  dp[0] = 0;

  for (let i = 0; i <= N; i++) {
    for (let j = 0; j <= M; j++) {
      const cur = dp[i * cols + j];
      if (cur <= NEG_INF / 2) continue;
      const posPenalty = Math.abs(i / Math.max(1, N) - j / Math.max(1, M)) * 0.38;

      // 1:1
      if (i < N && j < M) {
        const s = simMatrix[i][j];
        const reward = s >= 0.24 ? s * 2.3 : s * 0.7 - 0.12;
        const nv = cur + reward - posPenalty;
        const nextIdx = (i + 1) * cols + (j + 1);
        if (nv > dp[nextIdx]) {
          dp[nextIdx] = nv;
          bt[nextIdx] = 1;
        }
      }

      // 2:1 (1 long Whisper phrase covers 2 ref lines)
      if (i + 1 < N && j < M) {
        const comb = simRefToSeg(i, 2, j, 1);
        if (comb >= 0.28) {
          const nv = cur + comb * 2.7 - 0.1 - posPenalty;
          const nextIdx = (i + 2) * cols + (j + 1);
          if (nv > dp[nextIdx]) {
            dp[nextIdx] = nv;
            bt[nextIdx] = 2;
          }
        }
      }

      // 3:1 (1 long Whisper phrase covers 3 rapid ref lines)
      if (i + 2 < N && j < M) {
        const comb = simRefToSeg(i, 3, j, 1);
        if (comb >= 0.34) {
          const nv = cur + comb * 2.85 - 0.16 - posPenalty;
          const nextIdx = (i + 3) * cols + (j + 1);
          if (nv > dp[nextIdx]) {
            dp[nextIdx] = nv;
            bt[nextIdx] = 7;
          }
        }
      }

      // 1:2 (1 ref line split across 2 Whisper phrases within 4.0s gap)
      if (i < N && j + 1 < M && phrases[j + 1].start - phrases[j].end <= 4.0) {
        const comb = simRefToSeg(i, 1, j, 2);
        if (comb >= 0.28) {
          const nv = cur + comb * 2.7 - 0.1 - posPenalty;
          const nextIdx = (i + 1) * cols + (j + 2);
          if (nv > dp[nextIdx]) {
            dp[nextIdx] = nv;
            bt[nextIdx] = 3;
          }
        }
      }

      // 1:3 (1 ref line split across 3 short Whisper phrases)
      if (
        i < N &&
        j + 2 < M &&
        phrases[j + 1].start - phrases[j].end <= 2.5 &&
        phrases[j + 2].start - phrases[j + 1].end <= 2.5
      ) {
        const comb = simRefToSeg(i, 1, j, 3);
        if (comb >= 0.34) {
          const nv = cur + comb * 2.9 - 0.15 - posPenalty;
          const nextIdx = (i + 1) * cols + (j + 3);
          if (nv > dp[nextIdx]) {
            dp[nextIdx] = nv;
            bt[nextIdx] = 6;
          }
        }
      }

      // Skip ref line i
      if (i < N) {
        const nextIdx = (i + 1) * cols + j;
        if (cur - 0.22 > dp[nextIdx]) {
          dp[nextIdx] = cur - 0.22;
          bt[nextIdx] = 4;
        }
      }

      // Skip Whisper phrase j (instrumental vocalization / intro talk / hallucination)
      if (j < M) {
        const nextIdx = i * cols + (j + 1);
        if (cur - 0.16 > dp[nextIdx]) {
          dp[nextIdx] = cur - 0.16;
          bt[nextIdx] = 5;
        }
      }
    }
  }

  const assigned: Array<{ startTime: number; endTime: number; words?: Array<{ word: string; start: number; end: number }> } | null> =
    new Array(N).fill(null);
  let ci = N;
  let cj = M;
  let anchorHits = 0;

  while (ci > 0 || cj > 0) {
    const op = bt[ci * cols + cj];
    if (op === 1 && ci > 0 && cj > 0) {
      const s = simMatrix[ci - 1][cj - 1];
      const ph = phrases[cj - 1];
      if (s >= 0.2) {
        assigned[ci - 1] = { startTime: ph.start, endTime: ph.end, words: ph.words };
        anchorHits++;
      }
      ci -= 1;
      cj -= 1;
    } else if (op === 2 && ci >= 2 && cj > 0) {
      const ph = phrases[cj - 1];
      const m1 = Math.max(1, estimateVocalMoraCount(lineInputs[ci - 2].t));
      const m2 = Math.max(1, estimateVocalMoraCount(lineInputs[ci - 1].t));
      const span = Math.max(0.45, ph.end - ph.start);
      let splitT = ph.start + (m1 / (m1 + m2)) * span;

      // Prefer an actual word gap near the mora split point when available
      if (ph.words.length >= 2) {
        let bestGapScore = Infinity;
        for (let k = 1; k < ph.words.length; k++) {
          const midGap = (ph.words[k - 1].end + ph.words[k].start) / 2;
          const dist = Math.abs(midGap - splitT);
          const gapWidth = Math.max(0, ph.words[k].start - ph.words[k - 1].end);
          const score = dist - gapWidth * 2.0;
          if (midGap > ph.start + 0.15 && midGap < ph.end - 0.15 && score < bestGapScore) {
            bestGapScore = score;
            splitT = midGap;
          }
        }
      }

      assigned[ci - 2] = {
        startTime: ph.start,
        endTime: Number(Math.max(ph.start + 0.2, splitT - 0.03).toFixed(2)),
      };
      assigned[ci - 1] = {
        startTime: Number(Math.min(ph.end - 0.2, splitT + 0.02).toFixed(2)),
        endTime: ph.end,
      };
      anchorHits += 2;
      ci -= 2;
      cj -= 1;
    } else if (op === 3 && ci > 0 && cj >= 2) {
      const p1 = phrases[cj - 2];
      const p2 = phrases[cj - 1];
      assigned[ci - 1] = {
        startTime: p1.start,
        endTime: Math.max(p1.start + 0.25, p2.end),
        words: [...p1.words, ...p2.words],
      };
      anchorHits++;
      ci -= 1;
      cj -= 2;
    } else if (op === 6 && ci > 0 && cj >= 3) {
      const p1 = phrases[cj - 3];
      const p2 = phrases[cj - 2];
      const p3 = phrases[cj - 1];
      assigned[ci - 1] = {
        startTime: p1.start,
        endTime: Math.max(p1.start + 0.3, p3.end),
        words: [...p1.words, ...p2.words, ...p3.words],
      };
      anchorHits++;
      ci -= 1;
      cj -= 3;
    } else if (op === 7 && ci >= 3 && cj > 0) {
      const ph = phrases[cj - 1];
      const m1 = Math.max(1, estimateVocalMoraCount(lineInputs[ci - 3].t));
      const m2 = Math.max(1, estimateVocalMoraCount(lineInputs[ci - 2].t));
      const m3 = Math.max(1, estimateVocalMoraCount(lineInputs[ci - 1].t));
      const mTot = m1 + m2 + m3;
      const span = Math.max(0.75, ph.end - ph.start);
      const t1 = Number((ph.start + (m1 / mTot) * span).toFixed(2));
      const t2 = Number((ph.start + ((m1 + m2) / mTot) * span).toFixed(2));
      assigned[ci - 3] = { startTime: ph.start, endTime: Math.max(ph.start + 0.22, t1 - 0.03) };
      assigned[ci - 2] = { startTime: Math.min(t2 - 0.22, t1 + 0.02), endTime: Math.max(t1 + 0.24, t2 - 0.03) };
      assigned[ci - 1] = { startTime: Math.min(ph.end - 0.22, t2 + 0.02), endTime: ph.end };
      anchorHits += 3;
      ci -= 3;
      cj -= 1;
    } else if (op === 4 && ci > 0) {
      ci -= 1;
    } else if (op === 5 && cj > 0) {
      cj -= 1;
    } else {
      break;
    }
  }

  // Helper to project ref lines [from..to] monotonically across active Whisper phrase intervals instead of flat silence
  const mapLinesOverVocalIntervals = (
    indices: number[],
    intervals: Array<{ start: number; end: number }>,
    fallbackStart: number,
    fallbackEnd: number
  ) => {
    if (indices.length === 0) return;
    const active = intervals.filter((iv) => iv.end > iv.start + 0.08);
    const sourceIntervals =
      active.length > 0
        ? active
        : [{ start: fallbackStart, end: Math.max(fallbackStart + 0.4 * indices.length, fallbackEnd) }];

    const totalVocalSec = sourceIntervals.reduce((acc, iv) => acc + (iv.end - iv.start), 0) || 1;
    const checkpoints: Array<{ f0: number; f1: number; start: number; end: number }> = [];
    let accSec = 0;
    for (const iv of sourceIntervals) {
      const dur = iv.end - iv.start;
      const f0 = accSec / totalVocalSec;
      accSec += dur;
      const f1 = accSec / totalVocalSec;
      checkpoints.push({ f0, f1, start: iv.start, end: iv.end });
    }

    const mapFrac = (f: number): number => {
      const cl = Math.max(0, Math.min(1, f));
      for (const cp of checkpoints) {
        if (cl <= cp.f1 + 1e-6) {
          const loc = Math.max(1e-6, cp.f1 - cp.f0);
          return cp.start + Math.max(0, Math.min(1, (cl - cp.f0) / loc)) * (cp.end - cp.start);
        }
      }
      return checkpoints[checkpoints.length - 1].end;
    };

    const weights = indices.map((idx) => Math.max(2, estimateVocalMoraCount(lineInputs[idx].t)));
    const totalW = weights.reduce((a, b) => a + b, 0) || indices.length;
    let accW = 0;
    let prevE = fallbackStart;
    indices.forEach((idx, pos) => {
      const f0 = accW / totalW;
      accW += weights[pos];
      const f1 = accW / totalW;
      let sT = Number(mapFrac(f0).toFixed(2));
      let eT = Number(mapFrac(f1).toFixed(2));
      if (pos > 0 && sT < prevE + 0.03) sT = Number((prevE + 0.03).toFixed(2));
      const maxBelievable = sT + Math.max(4.5, Math.min(9.5, weights[pos] * 0.42 + 1.8));
      eT = Number(Math.max(sT + 0.3, Math.min(eT, maxBelievable)).toFixed(2));
      if (eT > fallbackEnd && fallbackEnd > sT + 0.2) eT = Number(fallbackEnd.toFixed(2));
      assigned[idx] = { startTime: sT, endTime: Math.max(Number((sT + 0.25).toFixed(2)), eT) };
      prevE = assigned[idx]!.endTime;
    });
  };

  if (anchorHits < Math.max(2, Math.floor(N * 0.16))) {
    // Low text match fallback: STILL align strictly across Whisper's active vocal intervals (preserves intros & instrumental solos!)
    const allIndices = lineInputs.map((_, idx) => idx);
    mapLinesOverVocalIntervals(
      allIndices,
      phrases.map((p) => ({ start: p.start, end: p.end })),
      phrases[0].start,
      phrases[M - 1].end
    );
  } else {
    // Interpolate unmatched runs between matched DP anchors using Whisper's unconsumed vocal phrases in that bracket
    let i = 0;
    while (i < N) {
      if (assigned[i]) {
        i++;
        continue;
      }
      const runStart = i;
      while (i < N && !assigned[i]) i++;
      const runEnd = i - 1;

      const leftAnchorEnd = runStart > 0 && assigned[runStart - 1] ? assigned[runStart - 1]!.endTime + 0.04 : phrases[0].start;
      const rightAnchorStart =
        runEnd + 1 < N && assigned[runEnd + 1]
          ? Math.max(leftAnchorEnd + 0.35 * (runEnd - runStart + 1), assigned[runEnd + 1]!.startTime - 0.04)
          : phrases[M - 1].end;

      const bracketPhrases = phrases
        .filter((p) => p.end > leftAnchorEnd + 0.05 && p.start < rightAnchorStart - 0.05)
        .map((p) => ({
          start: Math.max(leftAnchorEnd, p.start),
          end: Math.min(rightAnchorStart, p.end),
        }))
        .filter((iv) => iv.end > iv.start + 0.12);

      const indices: number[] = [];
      for (let k = runStart; k <= runEnd; k++) indices.push(k);
      mapLinesOverVocalIntervals(indices, bracketPhrases, leftAnchorEnd, rightAnchorStart);
    }
  }

  return lineInputs.map((l, idx) => {
    const slot = assigned[idx];
    const startTime = slot ? Number(Math.max(0, slot.startTime).toFixed(2)) : 0;
    const endTime = slot ? Number(Math.max(startTime + 0.25, slot.endTime).toFixed(2)) : startTime + 2.0;
    return {
      i: l.i,
      startTime,
      endTime,
      ...(slot?.words && slot.words.length > 0 ? { words: slot.words } : {}),
    };
  });
}

async function alignNumberedLinesWithWhisper(params: {
  provider: AiProviderId;
  baseUrl: string;
  apiKey: string;
  chatModel: string;
  promptText: string;
  whisper: WhisperVerboseResult;
  outputRootType: 'OBJECT' | 'ARRAY';
  romanizeText?: (text: string) => Promise<string> | string;
}): Promise<string> {
  const numberedMatches = Array.from(params.promptText.matchAll(/^\[(\d+)\]\s+(.+)$/gm));
  let lineInputs: Array<{ i: number; t: string }> = numberedMatches.map((m) => ({
    i: parseInt(m[1], 10),
    t: m[2].trim(),
  }));

  if (lineInputs.length === 0) {
    const arrStart = params.promptText.indexOf('[');
    if (arrStart !== -1) {
      try {
        const parsed = JSON.parse(params.promptText.slice(arrStart));
        if (Array.isArray(parsed)) {
          lineInputs = parsed
            .filter((r: any) => typeof r?.i === 'number')
            .map((r: any) => ({ i: r.i, t: String(r.t || '').trim() }));
        }
      } catch {
        // fallback below
      }
    }
  }

  if (lineInputs.length > 0 && params.whisper.segments.length > 0) {
    const isShortKeys = params.outputRootType === 'ARRAY';
    if (params.chatModel) {
      const alignPrompt = `You received timestamped vocal segments heard by Whisper and ${lineInputs.length} official lyric lines.
Map EVERY line index "i" (0..${lineInputs.length - 1}) monotonically to its start and end seconds matching the Whisper vocal timing.
Whisper segments:
${JSON.stringify(params.whisper.segments.slice(0, 180))}

Official lyric lines:
${JSON.stringify(lineInputs)}`;

      const schemaHint = isShortKeys
        ? '[{"i": number, "s": number, "e": number}]'
        : '{"lines": [{"i": number, "startTime": number, "endTime": number}]}';

      try {
        const llmAligned = await callOpenAiCompatibleChat({
          provider: params.provider,
          baseUrl: params.baseUrl,
          apiKey: params.apiKey,
          model: params.chatModel,
          systemInstruction:
            'Vocal lyric timestamp aligner. Align every line sequentially against Whisper audio segments.',
          messages: [{ role: 'user', content: alignPrompt }],
          expectJsonObject: !isShortKeys,
          schemaHint,
        });
        if (llmAligned && (llmAligned.startsWith('{') || llmAligned.startsWith('['))) {
          try {
            const parsedLlm = JSON.parse(llmAligned);
            const arr = Array.isArray(parsedLlm) ? parsedLlm : parsedLlm?.lines;
            if (Array.isArray(arr) && arr.length >= Math.max(2, Math.floor(lineInputs.length * 0.85))) {
              return llmAligned;
            }
          } catch {
            // Invalid JSON from companion LLM -> use deterministic phonetic DP below
          }
        }
      } catch {
        // Fall back to deterministic phonetic DP alignment below
      }
    }

    const dpAligned = await alignReferenceLinesToWhisperSegments(lineInputs, params.whisper, params.romanizeText);
    if (isShortKeys) {
      return JSON.stringify(
        dpAligned.map((r) => ({
          i: r.i,
          s: r.startTime,
          e: r.endTime,
        }))
      );
    }
    return JSON.stringify({
      lines: dpAligned.map((r) => ({
        i: r.i,
        startTime: r.startTime,
        endTime: r.endTime,
      })),
    });
  }

  // Raw transcription (no reference lyrics): split overly long segments cleanly at word pauses & attach word timings
  const cleanPhrases = splitLongWhisperSegmentsByPauses(params.whisper.segments, params.whisper.words);
  return JSON.stringify({
    duration: params.whisper.duration,
    lines: cleanPhrases.map((p) => ({
      text: p.text,
      startTime: p.start,
      endTime: p.end,
      ...(p.words.length > 0
        ? {
            words: p.words.map((w) => ({
              text: w.word,
              startTime: w.start,
              endTime: w.end,
            })),
          }
        : {}),
    })),
  });
}

export type LocalWhisperCliRunner = (params: {
  audioBase64: string;
  mimeType: string;
  model: string;
  promptHint?: string;
  languageHint?: string;
}) => Promise<WhisperVerboseResult>;

async function generateWithAlternativeProvider(
  provider: AiProviderId,
  params: GenerateContentLikeParams,
  localWhisperCliRunner?: LocalWhisperCliRunner,
  romanizeText?: (text: string) => Promise<string> | string
): Promise<GenerateContentLikeResult> {
  const cfg = getProviderConfig(provider);
  const parts = normalizeGeminiContentsParts(params.contents);
  const textPrompt = parts
    .map((p) => p.text || '')
    .filter(Boolean)
    .join('\n\n')
    .trim();
  const inlineAudio = parts.find((p) => Boolean(p.inlineData?.data));
  const fileMedia = parts.find((p) => Boolean(p.fileData?.fileUri));
  const schemaTopType = String(params.config?.responseSchema?.type || 'OBJECT').toUpperCase();
  const schemaHint = params.config?.responseSchema
    ? describeSchemaCompact(params.config.responseSchema)
    : undefined;

  if (inlineAudio?.inlineData) {
    if (provider === 'openrouter') {
      const audioFormat = getAudioFormatExtension(inlineAudio.inlineData.mimeType);
      const text = await callOpenAiCompatibleChat({
        provider,
        baseUrl: cfg.baseUrl,
        apiKey: cfg.apiKey,
        model: cfg.audioModel,
        systemInstruction: params.config?.systemInstruction,
        expectJsonObject: schemaTopType === 'OBJECT',
        schemaHint,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: textPrompt || 'Transcribe this song with line timestamps.' },
              {
                type: 'input_audio',
                input_audio: {
                  data: inlineAudio.inlineData.data.replace(/^data:[^;]+;base64,/, ''),
                  format: audioFormat === 'm4a' ? 'mp4' : audioFormat,
                },
              },
            ],
          },
        ],
      });
      return { text, providerUsed: provider };
    }

    if (!cfg.whisperModel) {
      throw new Error(`Provider ${provider} does not support Whisper audio transcription.`);
    }

    const { promptHint, languageHint } = extractWhisperHintsFromPrompt(
      textPrompt,
      params.config?.systemInstruction
    );

    const whisper =
      provider === 'whisper' && cfg.baseUrl === 'local://whisper-cli'
        ? await (async () => {
            if (!localWhisperCliRunner) {
              throw new Error('Local Whisper CLI runner is unavailable in this environment.');
            }
            return await localWhisperCliRunner({
              audioBase64: inlineAudio.inlineData!.data,
              mimeType: inlineAudio.inlineData!.mimeType,
              model: cfg.whisperModel!,
              promptHint,
              languageHint,
            });
          })()
        : await callWhisperTranscription({
            provider,
            baseUrl: cfg.baseUrl,
            apiKey: cfg.apiKey,
            whisperModel: cfg.whisperModel,
            audioBase64: inlineAudio.inlineData.data,
            mimeType: inlineAudio.inlineData.mimeType,
            promptHint,
            languageHint,
          });

    // Determine exact output format expected by the caller
    if (
      schemaTopType === 'ARRAY' &&
      params.config?.responseSchema?.items?.properties?.ws
    ) {
      const projected = projectWhisperWordsOntoPass2Chunk(textPrompt, whisper);
      if (projected) return { text: projected, providerUsed: provider };
    }

    const companionChatProvider = getConfiguredAiProviders().find((p) => p !== 'whisper' && p !== 'gemini');
    const companionChatCfg = companionChatProvider ? getProviderConfig(companionChatProvider) : null;

    const alignedText = await alignNumberedLinesWithWhisper({
      provider: companionChatProvider || provider,
      baseUrl: companionChatCfg?.baseUrl || cfg.baseUrl,
      apiKey: companionChatCfg?.apiKey || cfg.apiKey,
      chatModel: cfg.chatModel || companionChatCfg?.chatModel || '',
      promptText: textPrompt,
      whisper,
      outputRootType: schemaTopType === 'ARRAY' ? 'ARRAY' : 'OBJECT',
      romanizeText,
    });
    return { text: alignedText, providerUsed: provider };
  }

  if (fileMedia?.fileData) {
    throw new Error(
      `${provider.toUpperCase()} cannot transcribe a remote video URL directly when raw audio extraction is unavailable. Upload an audio file or configure GEMINI_API_KEY.`
    );
  }

  if (provider === 'whisper') {
    throw new Error(
      'Offline Whisper only handles audio transcription. Configure a text AI provider (Groq, Gemini, OpenRouter, OpenAI, or Ollama) for translation/text tasks.'
    );
  }

  const text = await callOpenAiCompatibleChat({
    provider,
    baseUrl: cfg.baseUrl,
    apiKey: cfg.apiKey,
    model: cfg.chatModel,
    systemInstruction: params.config?.systemInstruction,
    expectJsonObject: schemaTopType === 'OBJECT',
    schemaHint,
    messages: [{ role: 'user', content: textPrompt }],
  });
  return { text, providerUsed: provider };
}

export function createMultiProviderAiClient(
  onReloadEnv: () => void,
  localWhisperCliRunner?: LocalWhisperCliRunner,
  romanizeText?: (text: string) => Promise<string> | string
) {
  let cachedGeminiKey = '';
  let cachedGeminiInstance: GoogleGenAI | null = null;

  const getGeminiClient = (key: string): GoogleGenAI => {
    if (!cachedGeminiInstance || cachedGeminiKey !== key) {
      cachedGeminiKey = key;
      cachedGeminiInstance = new GoogleGenAI({
        apiKey: key || undefined,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
    }
    return cachedGeminiInstance;
  };

  return {
    models: {
      generateContent: async (params: GenerateContentLikeParams): Promise<GenerateContentLikeResult> => {
        onReloadEnv();
        const providers = getConfiguredAiProviders();
        if (providers.length === 0) {
          const err: any = new Error(
            'No AI API key configured. Add GEMINI_API_KEY, GROQ_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY, or CUSTOM_AI_BASE_URL in .env.'
          );
          err.status = 401;
          throw err;
        }

        const parts = normalizeGeminiContentsParts(params.contents);
        const hasAudioOrMedia = parts.some((p) => Boolean(p.inlineData?.data || p.fileData?.fileUri));
        const orderedProviders = hasAudioOrMedia
          ? providers
          : providers.some((p) => p !== 'whisper')
            ? providers.filter((p) => p !== 'whisper')
            : providers;

        let lastErr: any = null;
        for (const provider of orderedProviders) {
          try {
            if (provider === 'gemini') {
              const geminiKey = cleanEnvKey(process.env.GEMINI_API_KEY);
              const res = await getGeminiClient(geminiKey).models.generateContent(params as any);
              return { text: res.text || '', providerUsed: 'gemini' };
            }
            return await generateWithAlternativeProvider(provider, params, localWhisperCliRunner, romanizeText);
          } catch (err: any) {
            lastErr = err;
            console.warn(`AI provider (${provider}) failed, trying next available provider if any:`, err?.message || err);
          }
        }
        throw lastErr;
      },
    },
  };
}
