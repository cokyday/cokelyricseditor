import { GoogleGenAI } from '@google/genai';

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

interface WhisperVerboseResult {
  text: string;
  duration?: number;
  segments: Array<{ start: number; end: number; text: string }>;
  words: Array<{ word: string; start: number; end: number }>;
}

async function callWhisperTranscription(params: {
  provider: AiProviderId;
  baseUrl: string;
  apiKey: string;
  whisperModel: string;
  audioBase64: string;
  mimeType: string;
  promptHint?: string;
}): Promise<WhisperVerboseResult> {
  const cleanB64 = params.audioBase64.replace(/^data:[^;]+;base64,/, '');
  const audioBuf = Buffer.from(cleanB64, 'base64');
  const ext = getAudioFormatExtension(params.mimeType);

  const form = new FormData();
  const blob = new Blob([audioBuf], { type: params.mimeType || 'audio/mp3' });
  form.append('file', blob, `audio.${ext}`);
  form.append('model', params.whisperModel);
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'segment');
  form.append('timestamp_granularities[]', 'word');
  if (params.promptHint && params.promptHint.trim()) {
    form.append('prompt', params.promptHint.trim().slice(0, 420));
  }

  const headers: Record<string, string> = {};
  if (params.apiKey && params.apiKey !== 'local-ai') {
    headers.Authorization = `Bearer ${params.apiKey}`;
  }

  const res = await fetch(`${params.baseUrl}/audio/transcriptions`, {
    method: 'POST',
    headers,
    body: form,
    signal: AbortSignal.timeout(55000),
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

  return {
    text: String(json?.text || ''),
    duration: typeof json?.duration === 'number' ? json.duration : undefined,
    segments,
    words,
  };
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

  const isLocalClip = /0\.\.[\d.]+s\)/.test(promptText.slice(0, jsonStart));
  const out = chunkItems.map((item) => {
    const wordsArr = Array.isArray(item.w) && item.w.length > 0 ? item.w : ['a'];
    const baseS = Number(item.s) || 0;
    const baseE = Math.max(baseS + 0.25, Number(item.e) || baseS + 2);

    // Find Whisper words inside this line's time window when timings align
    const matchedWords = !isLocalClip
      ? whisper.words.filter((w) => w.end >= baseS - 0.45 && w.start <= baseE + 0.45)
      : whisper.words;

    const lineS =
      matchedWords.length > 0 && !isLocalClip
        ? Number(Math.min(baseS + 0.6, Math.max(Math.max(0, baseS - 0.8), matchedWords[0].start)).toFixed(2))
        : Number(baseS.toFixed(2));
    const lineE =
      matchedWords.length > 0 && !isLocalClip
        ? Number(
            Math.max(
              lineS + 0.2,
              Math.min(baseE + 0.8, matchedWords[matchedWords.length - 1].end)
            ).toFixed(2)
          )
        : Number(baseE.toFixed(2));

    const totalUnits = wordsArr.reduce((acc, w) => acc + Math.max(1, w.length), 0);
    const span = Math.max(0.15, lineE - lineS);
    const ws: number[] = [];
    const we: number[] = [];
    let cursor = lineS;
    wordsArr.forEach((w, idx) => {
      const frac = Math.max(1, w.length) / Math.max(1, totalUnits);
      const dur = idx === wordsArr.length - 1 ? Math.max(0.05, lineE - cursor) : Math.max(0.05, span * frac);
      ws.push(Number(cursor.toFixed(2)));
      const endT = idx === wordsArr.length - 1 ? lineE : Math.min(lineE, cursor + dur);
      we.push(Number(Math.max(cursor + 0.04, endT).toFixed(2)));
      cursor = endT;
    });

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

async function alignNumberedLinesWithWhisper(params: {
  provider: AiProviderId;
  baseUrl: string;
  apiKey: string;
  chatModel: string;
  promptText: string;
  whisper: WhisperVerboseResult;
  outputRootType: 'OBJECT' | 'ARRAY';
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
          return llmAligned;
        }
      } catch {
        // Fall back to proportional Whisper span mapping below
      }
    }

    const minT = params.whisper.segments[0].start;
    const maxT = params.whisper.segments[params.whisper.segments.length - 1].end;
    const span = Math.max(4, maxT - minT);
    const step = span / Math.max(1, lineInputs.length);
    if (isShortKeys) {
      return JSON.stringify(
        lineInputs.map((l, idx) => ({
          i: l.i,
          s: Number((minT + idx * step).toFixed(2)),
          e: Number((minT + (idx + 1) * step - 0.1).toFixed(2)),
        }))
      );
    }
    return JSON.stringify({
      lines: lineInputs.map((l, idx) => ({
        i: l.i,
        startTime: Number((minT + idx * step).toFixed(2)),
        endTime: Number((minT + (idx + 1) * step - 0.1).toFixed(2)),
      })),
    });
  }

  return JSON.stringify({
    duration: params.whisper.duration,
    lines: params.whisper.segments.map((s) => ({
      text: s.text,
      startTime: s.start,
      endTime: s.end,
    })),
  });
}

export type LocalWhisperCliRunner = (params: {
  audioBase64: string;
  mimeType: string;
  model: string;
  promptHint?: string;
}) => Promise<WhisperVerboseResult>;

async function generateWithAlternativeProvider(
  provider: AiProviderId,
  params: GenerateContentLikeParams,
  localWhisperCliRunner?: LocalWhisperCliRunner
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
              promptHint: textPrompt.slice(0, 350),
            });
          })()
        : await callWhisperTranscription({
            provider,
            baseUrl: cfg.baseUrl,
            apiKey: cfg.apiKey,
            whisperModel: cfg.whisperModel,
            audioBase64: inlineAudio.inlineData.data,
            mimeType: inlineAudio.inlineData.mimeType,
            promptHint: textPrompt.slice(0, 350),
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
  localWhisperCliRunner?: LocalWhisperCliRunner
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
            return await generateWithAlternativeProvider(provider, params, localWhisperCliRunner);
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
