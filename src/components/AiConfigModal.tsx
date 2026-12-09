import React, { useEffect, useState } from 'react';
import {
  KeyRound,
  X,
  Check,
  Eye,
  EyeOff,
  Trash2,
  Sparkles,
  Server,
  AlertCircle,
  Loader2,
  ShieldCheck,
  Mic,
} from 'lucide-react';

export interface AiConfigSummary {
  canEditLocalEnv: boolean;
  aiProvider: string;
  activeProviders: string[];
  providers: {
    gemini: { configured: boolean; masked: string };
    groq: { configured: boolean; masked: string };
    openrouter: { configured: boolean; masked: string };
    openai: { configured: boolean; masked: string };
    custom: {
      configured: boolean;
      baseUrl: string;
      model: string;
      hasApiKey: boolean;
      maskedApiKey: string;
    };
    whisper?: {
      configured: boolean;
      baseUrl: string;
      model: string;
    };
  };
}

interface AiConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfigSaved?: (summary: AiConfigSummary) => void;
}

type SpecificProviderKey = 'groq' | 'gemini' | 'openrouter' | 'openai' | 'custom';

const PROVIDER_OPTIONS = [
  { value: 'auto', label: 'Auto (Automatically use configured key & fallback on limit)' },
  { value: 'groq', label: 'Groq (Whisper + Llama — Free tier available)' },
  { value: 'gemini', label: 'Google Gemini' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'openai', label: 'OpenAI (Whisper + GPT)' },
  { value: 'custom', label: 'Local / Custom Text AI (Ollama / LM Studio)' },
  { value: 'whisper', label: 'Offline Whisper Only (Local audio transcription)' },
];

const PROVIDER_TABS: Array<{ id: SpecificProviderKey; shortLabel: string }> = [
  { id: 'groq', shortLabel: 'Groq' },
  { id: 'gemini', shortLabel: 'Gemini' },
  { id: 'openrouter', shortLabel: 'OpenRouter' },
  { id: 'openai', shortLabel: 'OpenAI' },
  { id: 'custom', shortLabel: 'Local / Custom' },
];

const WHISPER_MODEL_PRESETS = [
  {
    value: 'Systran/faster-whisper-small',
    label: 'Small (~500 MB) — Recommended balance for Japanese (faster-whisper / Speaches)',
  },
  {
    value: 'Systran/faster-whisper-base',
    label: 'Base (~150 MB) — Fast & lightweight for low-RAM PCs (faster-whisper / Speaches)',
  },
  {
    value: 'Systran/faster-whisper-tiny',
    label: 'Tiny (~75 MB) — Fastest speed, basic accuracy (faster-whisper / Speaches)',
  },
  {
    value: 'Systran/faster-whisper-medium',
    label: 'Medium (~1.5 GB) — High accuracy for vocals (faster-whisper / Speaches)',
  },
  {
    value: 'Systran/faster-whisper-large-v3-turbo',
    label: 'Large-v3-Turbo (~1.6 GB) — Fast + High accuracy (faster-whisper / Speaches)',
  },
  {
    value: 'Systran/faster-whisper-large-v3',
    label: 'Large-v3 (~3 GB) — Best accuracy, GPU recommended (faster-whisper / Speaches)',
  },
  {
    value: 'whisper-1',
    label: 'whisper-1 — Standard default alias (LocalAI / OpenAI-compatible)',
  },
  {
    value: 'small',
    label: 'small — Short model name (whisper.cpp / custom server)',
  },
  {
    value: 'medium',
    label: 'medium — Short model name (whisper.cpp / custom server)',
  },
  {
    value: 'large-v3',
    label: 'large-v3 — Short model name (whisper.cpp / custom server)',
  },
];

const WHISPER_PRESET_VALUES = new Set(WHISPER_MODEL_PRESETS.map((m) => m.value));

const WHISPER_URL_PRESETS = [
  { label: 'Speaches / faster-whisper (:8000)', url: 'http://127.0.0.1:8000/v1' },
  { label: 'LocalAI (:8080)', url: 'http://127.0.0.1:8080/v1' },
  { label: 'whisper.cpp (:8178)', url: 'http://127.0.0.1:8178/v1' },
];

export const AiConfigModal: React.FC<AiConfigModalProps> = ({ isOpen, onClose, onConfigSaved }) => {
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [status, setStatus] = useState<AiConfigSummary | null>(null);

  const [aiProvider, setAiProvider] = useState<string>('auto');
  const [viewedProvider, setViewedProvider] = useState<SpecificProviderKey>('groq');

  const [geminiKey, setGeminiKey] = useState<string>('');
  const [groqKey, setGroqKey] = useState<string>('');
  const [openrouterKey, setOpenrouterKey] = useState<string>('');
  const [openaiKey, setOpenaiKey] = useState<string>('');
  const [customBaseUrl, setCustomBaseUrl] = useState<string>('');
  const [customModel, setCustomModel] = useState<string>('');
  const [customApiKey, setCustomApiKey] = useState<string>('');

  const [localWhisperBaseUrl, setLocalWhisperBaseUrl] = useState<string>('');
  const [localWhisperModelSelect, setLocalWhisperModelSelect] = useState<string>('Systran/faster-whisper-small');
  const [localWhisperCustomModel, setLocalWhisperCustomModel] = useState<string>('');

  const [clearGemini, setClearGemini] = useState<boolean>(false);
  const [clearGroq, setClearGroq] = useState<boolean>(false);
  const [clearOpenrouter, setClearOpenrouter] = useState<boolean>(false);
  const [clearOpenai, setClearOpenai] = useState<boolean>(false);
  const [clearCustom, setClearCustom] = useState<boolean>(false);
  const [clearCustomApiKey, setClearCustomApiKey] = useState<boolean>(false);
  const [clearLocalWhisper, setClearLocalWhisper] = useState<boolean>(false);

  const [showKey, setShowKey] = useState<Record<string, boolean>>({});

  const resetPendingEdits = (data: AiConfigSummary) => {
    setStatus(data);
    const nextProvider = data.aiProvider || 'auto';
    setAiProvider(nextProvider);
    if (nextProvider !== 'auto' && ['groq', 'gemini', 'openrouter', 'openai', 'custom'].includes(nextProvider)) {
      setViewedProvider(nextProvider as SpecificProviderKey);
    } else {
      const firstSpecific = data.activeProviders.find((p) => p !== 'whisper') as SpecificProviderKey | undefined;
      if (firstSpecific) {
        setViewedProvider(firstSpecific);
      }
    }
    setCustomBaseUrl(data.providers.custom.baseUrl || '');
    setCustomModel(data.providers.custom.model || '');
    setLocalWhisperBaseUrl(data.providers.whisper?.baseUrl || '');

    const loadedWhisperModel = data.providers.whisper?.model || 'Systran/faster-whisper-small';
    if (WHISPER_PRESET_VALUES.has(loadedWhisperModel)) {
      setLocalWhisperModelSelect(loadedWhisperModel);
      setLocalWhisperCustomModel('');
    } else {
      setLocalWhisperModelSelect('__custom__');
      setLocalWhisperCustomModel(loadedWhisperModel);
    }

    setGeminiKey('');
    setGroqKey('');
    setOpenrouterKey('');
    setOpenaiKey('');
    setCustomApiKey('');
    setClearGemini(false);
    setClearGroq(false);
    setClearOpenrouter(false);
    setClearOpenai(false);
    setClearCustom(false);
    setClearCustomApiKey(false);
    setClearLocalWhisper(false);
  };

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    fetch('/api/ai-config')
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        if (data?.success) {
          resetPendingEdits(data);
        } else {
          setErrorMsg(data?.error || 'Failed to load API key status.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setErrorMsg('Unable to reach local server.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const toggleReveal = (field: string) => {
    setShowKey((prev) => ({ ...prev, [field]: !prev[field] }));
  };

  const handleProviderPriorityChange = (nextVal: string) => {
    setAiProvider(nextVal);
    if (nextVal !== 'auto' && nextVal !== 'whisper') {
      setViewedProvider(nextVal as SpecificProviderKey);
    }
  };

  const resolvedWhisperModelToSave =
    localWhisperModelSelect === '__custom__'
      ? localWhisperCustomModel.trim() || 'whisper-1'
      : localWhisperModelSelect;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!status?.canEditLocalEnv) return;

    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const res = await fetch('/api/ai-config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          aiProvider,
          geminiApiKey: geminiKey.trim() || undefined,
          clearGemini,
          groqApiKey: groqKey.trim() || undefined,
          clearGroq,
          openrouterApiKey: openrouterKey.trim() || undefined,
          clearOpenrouter,
          openaiApiKey: openaiKey.trim() || undefined,
          clearOpenai,
          customBaseUrl: clearCustom ? '' : customBaseUrl.trim(),
          customModel: clearCustom ? '' : customModel.trim(),
          customApiKey: customApiKey.trim() || undefined,
          clearCustom,
          clearCustomApiKey,
          localWhisperBaseUrl: clearLocalWhisper ? '' : localWhisperBaseUrl.trim(),
          localWhisperModel: clearLocalWhisper ? '' : resolvedWhisperModelToSave,
          clearLocalWhisper,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data?.success) {
        setErrorMsg(data?.error || 'Failed to save API key settings.');
        return;
      }

      resetPendingEdits(data);
      setSuccessMsg('Saved to local .env and activated immediately.');
      onConfigSaved?.(data);
    } catch {
      setErrorMsg('Failed to contact local server while saving settings.');
    } finally {
      setSaving(false);
    }
  };

  const canEdit = Boolean(status?.canEditLocalEnv);
  const activeDetailProvider: SpecificProviderKey =
    aiProvider !== 'auto' && ['groq', 'gemini', 'openrouter', 'openai', 'custom'].includes(aiProvider)
      ? (aiProvider as SpecificProviderKey)
      : viewedProvider;

  const isProviderConfigured = (p: SpecificProviderKey): boolean => {
    if (!status) return false;
    return Boolean(status.providers[p]?.configured);
  };

  const renderSecretCard = (opts: {
    id: SpecificProviderKey;
    title: string;
    envName: string;
    description: string;
    placeholder: string;
    value: string;
    onChange: (v: string) => void;
    configured: boolean;
    masked: string;
    markedForClear: boolean;
    onToggleClear: () => void;
    disabled: boolean;
  }) => (
    <div className="p-4 rounded-xl bg-zinc-950/90 border border-zinc-800 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-zinc-100">{opts.title}</span>
            <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-amber-300 font-mono text-[10px]">
              {opts.envName}
            </span>
          </div>
          <p className="text-[11px] text-zinc-400">{opts.description}</p>
        </div>

        <div className="flex items-center gap-2">
          {opts.configured && !opts.markedForClear ? (
            <>
              <span className="px-2 py-0.5 rounded-md bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 text-[11px] font-mono">
                Saved: {opts.masked}
              </span>
              {!opts.disabled && (
                <button
                  type="button"
                  onClick={opts.onToggleClear}
                  className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-red-950/60 hover:text-red-300 text-zinc-400 text-[11px] flex items-center gap-1 transition cursor-pointer"
                  title="Remove saved key"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Remove</span>
                </button>
              )}
            </>
          ) : opts.markedForClear ? (
            <button
              type="button"
              onClick={opts.onToggleClear}
              className="px-2 py-0.5 rounded-md bg-red-950/70 border border-red-500/40 text-red-300 text-[11px] cursor-pointer"
            >
              Marked for removal (click to undo)
            </button>
          ) : (
            <span className="px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-500 text-[11px]">
              Not set
            </span>
          )}
        </div>
      </div>

      <div className="space-y-1">
        <label className="block text-[11px] font-mono text-zinc-400">{opts.envName}</label>
        <div className="relative">
          <input
            type={showKey[opts.id] ? 'text' : 'password'}
            value={opts.value}
            onChange={(e) => {
              if (opts.markedForClear) opts.onToggleClear();
              opts.onChange(e.target.value);
            }}
            disabled={opts.disabled}
            autoComplete="off"
            spellCheck={false}
            placeholder={
              opts.configured && !opts.markedForClear
                ? 'Leave blank to keep current key, or paste a new key...'
                : opts.placeholder
            }
            className="w-full bg-zinc-900 border border-zinc-700 focus:border-amber-500/60 rounded-lg px-3 py-2 pr-9 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none disabled:opacity-50 font-mono"
          />
          <button
            type="button"
            onClick={() => toggleReveal(opts.id)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 cursor-pointer"
            tabIndex={-1}
            aria-label="Toggle API key visibility"
          >
            {showKey[opts.id] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-xl bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between bg-zinc-950/60">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-zinc-100">Input API Key Multi-AI</h2>
              <p className="text-[11px] text-zinc-400">
                Enter any AI key below to save automatically
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
            aria-label="Close API Key settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSave} className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-zinc-400">
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
              <span>Checking configured AI providers...</span>
            </div>
          ) : (
            <>
              {/* Active summary banner */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-zinc-950 border border-zinc-800">
                <div className="flex items-center gap-2 text-xs">
                  <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
                  <span className="text-zinc-300 font-medium">
                    {status && status.activeProviders.length > 0 ? (
                      <>
                        Active providers:{' '}
                        <span className="font-mono text-emerald-300 uppercase">
                          {status.activeProviders.join(' → ')}
                        </span>
                      </>
                    ) : (
                      <span className="text-zinc-400">
                        No AI key configured yet (Wiki, LRCLIB, captions &amp; manual mode remain free).
                      </span>
                    )}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] text-zinc-500">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Stored locally on backend</span>
                </span>
              </div>

              {!canEdit && (
                <div className="p-3 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    Direct in-app key saving is only enabled on the <strong>portable desktop .exe or localhost</strong>. For cloud deployments (Vercel), configure your key in your hosting{' '}
                    <strong>Environment Variables</strong>.
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="p-3 rounded-xl bg-red-950/50 border border-red-500/40 text-red-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {successMsg && (
                <div className="p-3 rounded-xl bg-emerald-950/50 border border-emerald-500/40 text-emerald-200 text-xs flex items-start gap-2">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{successMsg}</span>
                </div>
              )}

              {/* AI Provider Priority Selector */}
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-zinc-200">
                  AI Provider Priority (<span className="font-mono text-zinc-400">AI_PROVIDER</span>)
                </label>
                <select
                  value={aiProvider}
                  onChange={(e) => handleProviderPriorityChange(e.target.value)}
                  disabled={!canEdit}
                  className="w-full bg-zinc-950 border border-zinc-700 focus:border-amber-500/60 rounded-xl px-3 py-2.5 text-xs text-zinc-100 outline-none disabled:opacity-50"
                >
                  {PROVIDER_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                {/* In Auto mode, provide quick provider switch pills to edit any provider card directly below */}
                {aiProvider === 'auto' && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[11px] text-zinc-400 mr-1">Configure key for:</span>
                    {PROVIDER_TABS.map((tab) => {
                      const active = activeDetailProvider === tab.id;
                      const configured = isProviderConfigured(tab.id);
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => setViewedProvider(tab.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 border transition cursor-pointer ${
                            active
                              ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                              : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
                          }`}
                        >
                          {configured && (
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
                          )}
                          <span>{tab.shortLabel}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Dynamic Provider Input Panel (hidden when 'whisper' mode is focused cleanly on the bottom card) */}
              {aiProvider !== 'whisper' && activeDetailProvider === 'groq' &&
                renderSecretCard({
                  id: 'groq',
                  title: 'Groq API Key (Whisper + Llama — Free tier available)',
                  envName: 'GROQ_API_KEY',
                  description:
                    'Supports fast Whisper audio transcription + Llama text processing. Get a free key at console.groq.com/keys.',
                  placeholder: 'gsk_...',
                  value: groqKey,
                  onChange: setGroqKey,
                  configured: Boolean(status?.providers.groq.configured),
                  masked: status?.providers.groq.masked || '',
                  markedForClear: clearGroq,
                  onToggleClear: () => setClearGroq((v) => !v),
                  disabled: !canEdit,
                })}

              {aiProvider !== 'whisper' && activeDetailProvider === 'gemini' &&
                renderSecretCard({
                  id: 'gemini',
                  title: 'Google Gemini API Key',
                  envName: 'GEMINI_API_KEY',
                  description:
                    'Supports audio transcription, YouTube/video link analysis, reading conversion, and translation. Get a key at aistudio.google.com/apikey.',
                  placeholder: 'AIzaSy...',
                  value: geminiKey,
                  onChange: setGeminiKey,
                  configured: Boolean(status?.providers.gemini.configured),
                  masked: status?.providers.gemini.masked || '',
                  markedForClear: clearGemini,
                  onToggleClear: () => setClearGemini((v) => !v),
                  disabled: !canEdit,
                })}

              {aiProvider !== 'whisper' && activeDetailProvider === 'openrouter' &&
                renderSecretCard({
                  id: 'openrouter',
                  title: 'OpenRouter API Key',
                  envName: 'OPENROUTER_API_KEY',
                  description:
                    'Access multiple free and paid AI models using one API key. Get a key at openrouter.ai/keys.',
                  placeholder: 'sk-or-v1-...',
                  value: openrouterKey,
                  onChange: setOpenrouterKey,
                  configured: Boolean(status?.providers.openrouter.configured),
                  masked: status?.providers.openrouter.masked || '',
                  markedForClear: clearOpenrouter,
                  onToggleClear: () => setClearOpenrouter((v) => !v),
                  disabled: !canEdit,
                })}

              {aiProvider !== 'whisper' && activeDetailProvider === 'openai' &&
                renderSecretCard({
                  id: 'openai',
                  title: 'OpenAI API Key (Whisper + GPT)',
                  envName: 'OPENAI_API_KEY',
                  description:
                    'Uses OpenAI Whisper for audio transcription and GPT-4o-mini for text processing. Get a key at platform.openai.com/api-keys.',
                  placeholder: 'sk-...',
                  value: openaiKey,
                  onChange: setOpenaiKey,
                  configured: Boolean(status?.providers.openai.configured),
                  masked: status?.providers.openai.masked || '',
                  markedForClear: clearOpenai,
                  onToggleClear: () => setClearOpenai((v) => !v),
                  disabled: !canEdit,
                })}

              {aiProvider !== 'whisper' && activeDetailProvider === 'custom' && (
                <div className="p-4 rounded-xl bg-zinc-950/90 border border-zinc-800 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <Server className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-zinc-100">
                            Local / Custom Text AI Server (Ollama, LM Studio)
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-amber-300 font-mono text-[10px]">
                            CUSTOM_AI_BASE_URL
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-400">
                          Run an OpenAI-compatible AI model locally on your PC without internet quotas.
                        </p>
                      </div>
                    </div>

                    {status?.providers.custom.configured && !clearCustom && (
                      <button
                        type="button"
                        onClick={() => setClearCustom(true)}
                        disabled={!canEdit}
                        className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-red-950/60 hover:text-red-300 text-zinc-400 text-[11px] flex items-center gap-1 transition cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Remove</span>
                      </button>
                    )}
                    {clearCustom && (
                      <button
                        type="button"
                        onClick={() => setClearCustom(false)}
                        className="px-2 py-0.5 rounded-md bg-red-950/70 border border-red-500/40 text-red-300 text-[11px] cursor-pointer"
                      >
                        Marked for removal (click to undo)
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-mono text-zinc-400">CUSTOM_AI_BASE_URL</label>
                      <input
                        type="text"
                        value={clearCustom ? '' : customBaseUrl}
                        onChange={(e) => {
                          if (clearCustom) setClearCustom(false);
                          setCustomBaseUrl(e.target.value);
                        }}
                        disabled={!canEdit}
                        placeholder="http://127.0.0.1:11434/v1"
                        className="w-full bg-zinc-900 border border-zinc-700 focus:border-amber-500/60 rounded-lg px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none disabled:opacity-50 font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-mono text-zinc-400">CUSTOM_AI_MODEL</label>
                      <input
                        type="text"
                        value={clearCustom ? '' : customModel}
                        onChange={(e) => {
                          if (clearCustom) setClearCustom(false);
                          setCustomModel(e.target.value);
                        }}
                        disabled={!canEdit}
                        placeholder="llama3.1"
                        className="w-full bg-zinc-900 border border-zinc-700 focus:border-amber-500/60 rounded-lg px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none disabled:opacity-50 font-mono"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-mono text-zinc-400">
                      CUSTOM_AI_API_KEY (Optional)
                    </label>
                    <div className="relative">
                      <input
                        type={showKey.custom ? 'text' : 'password'}
                        value={customApiKey}
                        onChange={(e) => {
                          if (clearCustomApiKey) setClearCustomApiKey(false);
                          setCustomApiKey(e.target.value);
                        }}
                        disabled={!canEdit}
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={
                          status?.providers.custom.hasApiKey && !clearCustomApiKey
                            ? `Saved (${status.providers.custom.maskedApiKey}) — leave blank to keep`
                            : 'Leave empty for local Ollama / LM Studio'
                        }
                        className="w-full bg-zinc-900 border border-zinc-700 focus:border-amber-500/60 rounded-lg px-3 py-2 pr-9 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none disabled:opacity-50 font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => toggleReveal('custom')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-200 cursor-pointer"
                        tabIndex={-1}
                        aria-label="Toggle custom API key visibility"
                      >
                        {showKey.custom ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Dedicated Offline Whisper Section at Bottom */}
              <div className="p-4 rounded-xl bg-zinc-950/90 border border-cyan-500/30 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <Mic className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-zinc-100">
                          Offline Whisper (Local Audio Transcriber)
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-cyan-300 font-mono text-[10px]">
                          LOCAL_WHISPER_MODEL
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-400">
                        Pick a preset Whisper model below to transcribe audio 100% offline with zero typing errors.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {status?.providers.whisper?.configured && !clearLocalWhisper ? (
                      <>
                        <span className="px-2 py-0.5 rounded-md bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 text-[11px] font-mono">
                          Configured
                        </span>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => setClearLocalWhisper(true)}
                            className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-red-950/60 hover:text-red-300 text-zinc-400 text-[11px] flex items-center gap-1 transition cursor-pointer"
                            title="Remove Offline Whisper configuration"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remove</span>
                          </button>
                        )}
                      </>
                    ) : clearLocalWhisper ? (
                      <button
                        type="button"
                        onClick={() => setClearLocalWhisper(false)}
                        className="px-2 py-0.5 rounded-md bg-red-950/70 border border-red-500/40 text-red-300 text-[11px] cursor-pointer"
                      >
                        Marked for removal (click to undo)
                      </button>
                    ) : (
                      <span className="px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-500 text-[11px]">
                        Optional
                      </span>
                    )}
                  </div>
                </div>

                {/* Quick Server URL Presets */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="block text-[11px] font-mono text-zinc-400">
                      LOCAL_WHISPER_BASE_URL
                    </label>
                    <div className="flex flex-wrap items-center gap-1">
                      {WHISPER_URL_PRESETS.map((preset) => (
                        <button
                          key={preset.url}
                          type="button"
                          disabled={!canEdit}
                          onClick={() => {
                            if (clearLocalWhisper) setClearLocalWhisper(false);
                            setLocalWhisperBaseUrl(preset.url);
                          }}
                          className="px-2 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[10px] text-cyan-300 transition cursor-pointer disabled:opacity-50"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    type="text"
                    value={clearLocalWhisper ? '' : localWhisperBaseUrl}
                    onChange={(e) => {
                      if (clearLocalWhisper) setClearLocalWhisper(false);
                      setLocalWhisperBaseUrl(e.target.value);
                    }}
                    disabled={!canEdit}
                    placeholder="http://127.0.0.1:8000/v1 (leave empty if unused)"
                    className="w-full bg-zinc-900 border border-zinc-700 focus:border-cyan-500/60 rounded-lg px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none disabled:opacity-50 font-mono"
                  />
                </div>

                {/* Beginner-Friendly Whisper Model Preset Dropdown */}
                <div className="space-y-1.5">
                  <label className="block text-[11px] font-mono text-zinc-400">
                    Offline Whisper Model Preset (<span className="text-cyan-300">LOCAL_WHISPER_MODEL</span>)
                  </label>
                  <select
                    value={localWhisperModelSelect}
                    onChange={(e) => {
                      if (clearLocalWhisper) setClearLocalWhisper(false);
                      setLocalWhisperModelSelect(e.target.value);
                    }}
                    disabled={!canEdit}
                    className="w-full bg-zinc-900 border border-zinc-700 focus:border-cyan-500/60 rounded-lg px-3 py-2 text-xs text-zinc-100 outline-none disabled:opacity-50"
                  >
                    {WHISPER_MODEL_PRESETS.map((preset) => (
                      <option key={preset.value} value={preset.value}>
                        {preset.label}
                      </option>
                    ))}
                    <option value="__custom__">Custom model name (type manually)...</option>
                  </select>

                  {localWhisperModelSelect === '__custom__' && (
                    <input
                      type="text"
                      value={localWhisperCustomModel}
                      onChange={(e) => {
                        if (clearLocalWhisper) setClearLocalWhisper(false);
                        setLocalWhisperCustomModel(e.target.value);
                      }}
                      disabled={!canEdit}
                      placeholder="Enter exact Whisper model ID (e.g. kotoba-whisper-v2.0)"
                      className="w-full bg-zinc-900 border border-zinc-700 focus:border-cyan-500/60 rounded-lg px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 outline-none disabled:opacity-50 font-mono"
                    />
                  )}
                </div>
              </div>
            </>
          )}
        </form>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-zinc-800 bg-zinc-950/60 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 transition cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={loading || saving || !canEdit}
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-bold text-zinc-950 flex items-center gap-1.5 transition cursor-pointer"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
            <span>{saving ? 'Saving...' : 'Save'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
