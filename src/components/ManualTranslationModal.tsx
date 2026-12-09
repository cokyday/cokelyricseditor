import React, { useState, useEffect, useRef } from 'react';
import { KaraokeLine } from '../types/karaoke';
import {
  X,
  Check,
  FileEdit,
  AlignLeft,
  ListOrdered,
  Trash2,
  AlertCircle,
  CheckCircle2,
  Globe,
  ArrowRight,
  Loader2,
} from 'lucide-react';
import { TRANSLATION_LANGUAGES } from '../types/karaoke';
import { tryBrowserGtxTranslateMissing } from '../utils/clientTranslateFallback';

interface ManualTranslationModalProps {
  isOpen: boolean;
  onClose: () => void;
  lines: KaraokeLine[];
  onApplyTranslations: (translations: string[], language?: string) => void;
  currentLanguage?: string;
  getBaseEnglishForLine?: (line: {
    id?: string;
    text?: string;
    japaneseText?: string;
    romanization?: string;
  }) => string;
}

export const ManualTranslationModal: React.FC<ManualTranslationModalProps> = ({
  isOpen,
  onClose,
  lines,
  onApplyTranslations,
  currentLanguage = 'English (US)',
  getBaseEnglishForLine,
}) => {
  const [activeTab, setActiveTab] = useState<'lineByLine' | 'bulkPaste'>('bulkPaste');
  const [translations, setTranslations] = useState<string[]>([]);
  const [bulkText, setBulkText] = useState('');
  const [selectedLanguage, setSelectedLanguage] = useState(currentLanguage);
  const [isAutoTranslating, setIsAutoTranslating] = useState(false);
  const [modalFeedback, setModalFeedback] = useState<string | null>(null);
  const [showConfirmClear, setShowConfirmClear] = useState(false);
  const wasOpenRef = useRef(false);
  const isBulkDirtyRef = useRef(false);
  const translateReqIdRef = useRef(0);
  const localBaseEnglishRef = useRef<Map<number, string>>(new Map());

  // Initialize translations and reset default tab only when modal opens
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      const initial = lines.map((l) => l.translation || '');
      setTranslations(initial);
      const nonEmptyInitial = initial.map((t) => t.trim()).filter((t) => t.length > 0);
      setBulkText(nonEmptyInitial.length > 0 ? nonEmptyInitial.join('\n') : '');
      setSelectedLanguage(currentLanguage);
      setShowConfirmClear(false);
      setIsAutoTranslating(false);
      setModalFeedback(null);
      setActiveTab('bulkPaste');
      isBulkDirtyRef.current = false;
      translateReqIdRef.current += 1;

      const enMap = new Map<number, string>();
      lines.forEach((l, idx) => {
        const fromProp = getBaseEnglishForLine?.(l) || '';
        const fromInitial = currentLanguage === 'English (US)' ? (l.translation || '').trim() : '';
        const en = fromProp || fromInitial;
        if (en) enMap.set(idx, en);
      });
      localBaseEnglishRef.current = enMap;
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, lines, currentLanguage, getBaseEnglishForLine]);

  if (!isOpen) return null;

  // Map non-empty bulk text lines 1:1 to song lines (ignoring blank spacer lines / Enter gaps)
  const syncBulkToTranslations = (value: string) => {
    const nonEmptyLines = value
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    return lines.map((_, i) => nonEmptyLines[i] ?? '');
  };

  // Update bulk text and automatically populate Line-by-Line Match
  const handleBulkTextChange = (value: string) => {
    isBulkDirtyRef.current = true;
    setBulkText(value);
    setTranslations(syncBulkToTranslations(value));
  };

  // Update a single line translation and keep bulk text in sync
  const handleLineChange = (index: number, val: string) => {
    isBulkDirtyRef.current = false;
    setTranslations((prev) => {
      const updated = lines.map((_, i) => (i === index ? val : (prev[i] ?? '')));
      const nonEmptyUpdated = updated.map((l) => l.trim()).filter((l) => l.length > 0);
      setBulkText(nonEmptyUpdated.length > 0 ? nonEmptyUpdated.join('\n') : '');
      return updated;
    });
  };

  const handleClearAll = () => {
    isBulkDirtyRef.current = true;
    setTranslations(lines.map(() => ''));
    setBulkText('');
  };

  const handleLanguageChange = async (nextLanguage: string) => {
    const prevLanguage = selectedLanguage;
    if (prevLanguage === 'English (US)') {
      const currentTranslations =
        activeTab === 'bulkPaste' && isBulkDirtyRef.current
          ? syncBulkToTranslations(bulkText)
          : translations;
      currentTranslations.forEach((tr, idx) => {
        const trimmed = (tr || '').trim();
        if (trimmed) localBaseEnglishRef.current.set(idx, trimmed);
      });
    }

    setSelectedLanguage(nextLanguage);
    setModalFeedback(null);
    if (!lines || lines.length === 0) return;

    const reqId = ++translateReqIdRef.current;

    const resolveEnglishBase = (idx: number): string => {
      const l = lines[idx];
      return (
        localBaseEnglishRef.current.get(idx) ||
        getBaseEnglishForLine?.(l) ||
        (prevLanguage === 'English (US)' ? (translations[idx] || l.translation || '').trim() : '')
      );
    };

    // Instant 0-network restore when switching back to English (US) and English base is available
    if (
      nextLanguage === 'English (US)' &&
      lines.every((l, idx) => {
        const en = resolveEnglishBase(idx);
        return Boolean(en) || !/[A-Za-z\u3040-\u30ff\u4e00-\u9faf]/.test(l.text || '');
      })
    ) {
      const restored = lines.map((_, idx) => resolveEnglishBase(idx) || '');
      isBulkDirtyRef.current = false;
      setTranslations(restored);
      const nonEmptyRestored = restored.map((t) => t.trim()).filter((t) => t.length > 0);
      setBulkText(nonEmptyRestored.length > 0 ? nonEmptyRestored.join('\n') : '');
      setModalFeedback(`Loaded ${nonEmptyRestored.length} lines in English (US) (No AI)`);
      return;
    }

    setIsAutoTranslating(true);
    try {
      const payloadLines = lines.map((l, idx) => ({
        id: l.id,
        index: idx,
        text: l.text,
        japaneseText: l.japaneseText || '',
        romanization: l.romanization || '',
        englishTranslation: resolveEnglishBase(idx),
      }));

      const byIdx = new Map<number, string>();
      const res = await fetch('/api/translate-lyrics-no-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: payloadLines,
          targetLanguage: nextLanguage,
        }),
      }).catch(() => null);
      if (reqId !== translateReqIdRef.current) return;

      if (res && res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.success && Array.isArray(data.lines)) {
          data.lines.forEach((item: any, i: number) => {
            const idx = typeof item?.index === 'number' ? item.index : i;
            const tr = String(item?.translation || '').trim();
            if (tr) byIdx.set(idx, tr);
          });
        }
      }

      const getRemaining = () =>
        payloadLines.filter((item) => {
          if (byIdx.has(item.index)) return false;
          const src = item.englishTranslation || item.japaneseText || item.text || item.romanization || '';
          return /[A-Za-z0-9\u3040-\u30ff\u4e00-\u9faf]/.test(src);
        });

      let remaining = getRemaining();
      if (remaining.length > 0) {
        const browserMap = await tryBrowserGtxTranslateMissing(remaining, nextLanguage).catch(
          () => new Map<number, string>()
        );
        if (reqId !== translateReqIdRef.current) return;
        remaining.forEach((item) => {
          const tr = browserMap.get(item.index);
          if (tr) byIdx.set(item.index, tr);
        });
      }

      const nextTranslations = lines.map((_, idx) => byIdx.get(idx) || translations[idx] || '');

      if (nextLanguage === 'English (US)') {
        nextTranslations.forEach((tr, idx) => {
          const trimmed = tr.trim();
          if (trimmed) localBaseEnglishRef.current.set(idx, trimmed);
        });
      }

      isBulkDirtyRef.current = false;
      setTranslations(nextTranslations);
      const nonEmptyNext = nextTranslations.map((t) => t.trim()).filter((t) => t.length > 0);
      setBulkText(nonEmptyNext.length > 0 ? nonEmptyNext.join('\n') : '');
      const countTranslated = byIdx.size;
      if (countTranslated > 0) {
        setModalFeedback(`Auto-translated ${countTranslated} lines to ${nextLanguage} (No AI)`);
      } else {
        setModalFeedback('Free translation unavailable right now (No AI).');
      }
    } catch {
      // Keep existing draft if offline request fails
    } finally {
      if (reqId === translateReqIdRef.current) {
        setIsAutoTranslating(false);
      }
    }
  };

  const handleTranslateMissingInModal = async () => {
    if (!lines || lines.length === 0 || isAutoTranslating) return;
    const currentTranslations =
      activeTab === 'bulkPaste' && isBulkDirtyRef.current
        ? syncBulkToTranslations(bulkText)
        : translations;

    const missingEntries = lines
      .map((l, idx) => ({ l, idx }))
      .filter(({ l, idx }) => {
        if ((currentTranslations[idx] || '').trim()) return false;
        const src =
          localBaseEnglishRef.current.get(idx) ||
          getBaseEnglishForLine?.(l) ||
          l.japaneseText ||
          l.text ||
          l.romanization ||
          '';
        return /[A-Za-z0-9\u3040-\u30ff\u4e00-\u9faf]/.test(src);
      });

    if (missingEntries.length === 0) {
      setModalFeedback('All lines already have translations.');
      return;
    }

    const reqId = ++translateReqIdRef.current;
    const targetLang = selectedLanguage;
    setIsAutoTranslating(true);
    setModalFeedback(null);

    try {
      const payloadLines = missingEntries.map(({ l, idx }) => ({
        id: l.id,
        index: idx,
        text: l.text,
        japaneseText: l.japaneseText || '',
        romanization: l.romanization || '',
        englishTranslation:
          localBaseEnglishRef.current.get(idx) ||
          getBaseEnglishForLine?.(l) ||
          '',
      }));

      const byIdx = new Map<number, string>();
      const res = await fetch('/api/translate-lyrics-no-ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: payloadLines,
          targetLanguage: targetLang,
        }),
      }).catch(() => null);
      if (reqId !== translateReqIdRef.current) return;

      if (res && res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.success && Array.isArray(data.lines)) {
          data.lines.forEach((item: any, sentPos: number) => {
            const origIdx = missingEntries[sentPos]?.idx;
            const tr = String(item?.translation || '').trim();
            if (typeof origIdx === 'number' && tr) byIdx.set(origIdx, tr);
          });
        }
      }

      const remaining = payloadLines.filter((item) => !byIdx.has(item.index));
      if (remaining.length > 0) {
        const browserMap = await tryBrowserGtxTranslateMissing(remaining, targetLang).catch(
          () => new Map<number, string>()
        );
        if (reqId !== translateReqIdRef.current) return;
        remaining.forEach((item) => {
          const tr = browserMap.get(item.index);
          if (tr) byIdx.set(item.index, tr);
        });
      }

      if (byIdx.size > 0) {
        const merged = lines.map((_, idx) => (currentTranslations[idx] || '').trim() || byIdx.get(idx) || '');
        if (targetLang === 'English (US)') {
          merged.forEach((tr, idx) => {
            if (tr.trim()) localBaseEnglishRef.current.set(idx, tr.trim());
          });
        }
        isBulkDirtyRef.current = false;
        setTranslations(merged);
        const nonEmptyMerged = merged.map((t) => t.trim()).filter((t) => t.length > 0);
        setBulkText(nonEmptyMerged.length > 0 ? nonEmptyMerged.join('\n') : '');
        setModalFeedback(`Filled ${byIdx.size} missing translation${byIdx.size === 1 ? '' : 's'} to ${targetLang} (No AI)!`);
      } else {
        setModalFeedback('Free translation unavailable right now (No AI).');
      }
    } catch {
      setModalFeedback('Free translation failed. Please try again.');
    } finally {
      if (reqId === translateReqIdRef.current) {
        setIsAutoTranslating(false);
      }
    }
  };

  const handleApply = () => {
    const finalTranslations =
      activeTab === 'bulkPaste' && isBulkDirtyRef.current
        ? syncBulkToTranslations(bulkText)
        : translations;
    onApplyTranslations(finalTranslations, selectedLanguage);
    onClose();
  };

  const filledCount = translations.filter((t) => t.trim().length > 0).length;
  const bulkLineCount = bulkText
    ? bulkText
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0).length
    : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
      <div className="relative w-full max-w-3xl bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl overflow-hidden my-6 flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-zinc-950/90 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-sky-500/10 text-sky-400 border border-sky-500/25 rounded-xl">
              <FileEdit className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-white text-base flex items-center gap-2">
                <span>Translation Editor</span>
                <span className="text-xs font-mono font-bold bg-sky-950 text-sky-400 border border-sky-800/60 px-2 py-0.5 rounded-full">
                  {lines.length} Lines
                </span>
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Paste full lyrics or edit line-by-line to match all {lines.length} lyric lines 1:1.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition cursor-pointer"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab & Language Controls Bar */}
        <div className="px-5 py-2.5 bg-zinc-950/50 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-1 bg-zinc-900 p-0.5 rounded-xl border border-zinc-800">
            <button
              type="button"
              onClick={() => setActiveTab('bulkPaste')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                activeTab === 'bulkPaste'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <AlignLeft className="w-3.5 h-3.5" />
              <span>Paste Full Lyrics (Bulk)</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('lineByLine')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                activeTab === 'lineByLine'
                  ? 'bg-sky-600 text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <ListOrdered className="w-3.5 h-3.5" />
              <span>Line-by-Line Match</span>
              <span className="ml-1 text-[11px] opacity-80 font-mono">
                ({filledCount}/{lines.length})
              </span>
            </button>
          </div>

          {/* Translation Language Selector + Clickable Translate Missing Button (Zero-AI) */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleTranslateMissingInModal()}
              disabled={lines.length === 0 || isAutoTranslating}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-sky-500/15 border border-sky-500/30 text-sky-300 hover:text-sky-200 text-xs font-semibold transition active:scale-95 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              title={`Fill empty translations in ${selectedLanguage} (No AI)`}
            >
              {isAutoTranslating ? (
                <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin" />
              ) : (
                <Globe className="w-3.5 h-3.5 text-sky-400" />
              )}
              <span>Translate</span>
            </button>
            <select
              value={selectedLanguage}
              onChange={(e) => void handleLanguageChange(e.target.value)}
              disabled={isAutoTranslating}
              className="bg-zinc-900 text-zinc-200 text-xs font-semibold rounded-lg px-2.5 py-1.5 border border-zinc-700 focus:outline-none focus:ring-1 focus:ring-sky-500 cursor-pointer disabled:opacity-60"
              title="Select language to auto-translate without AI"
            >
              {TRANSLATION_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              ))}
            </select>
          </div>
        </div>

        {modalFeedback && (
          <div className="px-5 py-2 bg-sky-950/40 border-b border-sky-500/20 text-sky-300 text-xs flex items-center justify-between shrink-0">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>{modalFeedback}</span>
            </span>
            <button
              type="button"
              onClick={() => setModalFeedback(null)}
              className="text-sky-400 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Modal Body */}
        <div className="p-5 flex-1 overflow-y-auto space-y-4">
          {activeTab === 'lineByLine' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-zinc-400 pb-1">
                <span>
                  Showing all <strong className="text-zinc-200">{lines.length}</strong> lines matching the song timeline sequence:
                </span>
                <span className="font-mono text-sky-400">
                  {filledCount} of {lines.length} filled
                </span>
              </div>

              {lines.map((line, idx) => {
                const currentVal = translations[idx] || '';
                const secondaryText = line.romanization || line.japaneseText;

                return (
                  <div
                    key={line.id || idx}
                    className="p-3.5 bg-zinc-950/70 border border-zinc-800 rounded-xl space-y-2 hover:border-zinc-700 transition"
                  >
                    {/* Line Reference Header */}
                    <div className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold px-2 py-0.5 rounded bg-zinc-800 text-sky-300 text-[11px]">
                          #{idx + 1}
                        </span>
                        <span className="text-[11px] font-mono text-zinc-500">
                          {line.startTime.toFixed(2)}s → {line.endTime.toFixed(2)}s
                        </span>
                      </div>
                      {currentVal.trim() && (
                        <span className="text-[10px] text-emerald-400 flex items-center gap-1 font-medium">
                          <Check className="w-3 h-3" />
                          <span>Translated</span>
                        </span>
                      )}
                    </div>

                    {/* Original Lyrics Display */}
                    <div className="px-2 py-1.5 bg-zinc-900/60 rounded-lg space-y-0.5">
                      <p className="text-xs sm:text-sm font-semibold text-zinc-200">
                        {line.text}
                      </p>
                      {secondaryText && secondaryText !== line.text && (
                        <p className="text-[11px] text-zinc-400 font-mono">
                          {secondaryText}
                        </p>
                      )}
                    </div>

                    {/* Translation Input */}
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={currentVal}
                        spellCheck={false}
                        onChange={(e) => handleLineChange(idx, e.target.value)}
                        placeholder={`Translate line #${idx + 1} into ${selectedLanguage}...`}
                        className="flex-1 bg-zinc-900 border border-zinc-700/80 rounded-xl px-3 py-1.5 text-xs text-sky-200 placeholder:text-zinc-600 focus:outline-none focus:ring-1 focus:ring-sky-500 font-medium"
                      />
                      {currentVal && (
                        <button
                          type="button"
                          onClick={() => handleLineChange(idx, '')}
                          className="p-1.5 text-zinc-500 hover:text-red-400 hover:bg-zinc-800 rounded-lg transition cursor-pointer"
                          title="Clear line"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* Bulk Paste Tab */
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-zinc-400">
                  Paste your translation text below. Every line is automatically matched 1:1 into <strong className="text-zinc-200">Line-by-Line Match</strong> (#1–#{lines.length}).
                </span>
                <div className="flex items-center gap-2">
                  <span
                    className={`font-mono text-xs px-2.5 py-0.5 rounded-lg border flex items-center gap-1 ${
                      bulkLineCount === lines.length
                        ? 'bg-emerald-950/80 text-emerald-300 border-emerald-600/40'
                        : 'bg-zinc-900 text-sky-300 border-zinc-700'
                    }`}
                  >
                    {bulkLineCount === lines.length ? (
                      <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <AlertCircle className="w-3 h-3 text-sky-400" />
                    )}
                    <span>
                      {bulkLineCount} lines pasted / {lines.length} song lines
                    </span>
                  </span>
                </div>
              </div>

              <textarea
                value={bulkText}
                spellCheck={false}
                onChange={(e) => handleBulkTextChange(e.target.value)}
                placeholder={`Paste your full translation here, line by line...
Example:
Line 1 translation
Line 2 translation
Line 3 translation`}
                rows={14}
                className="w-full bg-zinc-950 border border-zinc-800 rounded-xl p-3.5 font-mono text-xs text-sky-200 placeholder:text-zinc-600 focus:outline-none focus:ring-1 focus:ring-sky-500 leading-relaxed shadow-inner"
              />

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-emerald-400/90 flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>Auto-synced {filledCount} of {lines.length} lines to Line-by-Line Match</span>
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('lineByLine')}
                  className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition shadow-md shadow-sky-600/20 active:scale-95 cursor-pointer"
                >
                  <ArrowRight className="w-4 h-4" />
                  <span>Review Line-by-Line Match</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-zinc-800 bg-zinc-950/90 flex flex-wrap items-center justify-between gap-3 shrink-0">
          {/* Clear All with popup confirmation */}
          <div className="relative inline-flex items-center">
            <button
              type="button"
              onClick={() => setShowConfirmClear(!showConfirmClear)}
              disabled={filledCount === 0 && bulkText.length === 0}
              className={`px-3 py-1.5 text-xs rounded-lg flex items-center gap-1.5 transition ${
                showConfirmClear
                  ? 'text-red-400 bg-red-950/60 ring-1 ring-red-500/50'
                  : 'text-zinc-400 hover:text-red-400 hover:bg-zinc-900 disabled:opacity-40 disabled:hover:text-zinc-400'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear All</span>
            </button>

            {showConfirmClear && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute left-0 bottom-full mb-1.5 z-30 flex items-center gap-1 p-1 bg-zinc-950 border border-zinc-750 rounded-xl shadow-2xl animate-in fade-in zoom-in-95"
              >
                <div className="absolute left-4 top-full w-0 h-0 border-x-[4px] border-x-transparent border-t-[5px] border-t-zinc-750" />
                <button
                  type="button"
                  onClick={() => {
                    handleClearAll();
                    setShowConfirmClear(false);
                  }}
                  className="p-1 rounded-lg bg-zinc-850 hover:bg-zinc-800 text-emerald-400 hover:text-emerald-300 border border-zinc-750 transition active:scale-90 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setShowConfirmClear(false)}
                  className="p-1 rounded-lg bg-zinc-850 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 border border-zinc-750 transition active:scale-90 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-semibold text-zinc-400 hover:text-white rounded-xl hover:bg-zinc-800 transition"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApply}
              disabled={isAutoTranslating}
              className="px-5 py-1.5 bg-gradient-to-r from-sky-600 via-cyan-600 to-blue-600 hover:from-sky-500 hover:to-blue-500 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-sky-600/20 transition active:scale-95 disabled:opacity-50"
            >
              {isAutoTranslating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              <span>Apply Translation to {lines.length} Lines</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
