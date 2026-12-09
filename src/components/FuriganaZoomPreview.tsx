import React, { useEffect, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, X } from 'lucide-react';
import { KanjiRubyText } from './KanjiRubyText';
import { sanitizeKanjiOnlyFurigana } from '../utils/japaneseRuby';

interface FuriganaZoomPreviewProps {
  japanese: string;
  ruby: string;
  accent?: 'amber' | 'pink';
  className?: string;
}

const ZOOM_PRESETS = [250, 300, 400];
const MIN_ZOOM = 100;
const MAX_ZOOM = 400;
const WHEEL_STEP = 25;

export const FuriganaZoomPreview: React.FC<FuriganaZoomPreviewProps> = ({
  japanese,
  ruby,
  accent = 'amber',
  className = '',
}) => {
  const [isPopupOpen, setIsPopupOpen] = useState(false);
  const [zoomPercent, setZoomPercent] = useState<number>(250);

  const popupWheelRef = useRef<HTMLDivElement | null>(null);
  const triggerWheelRef = useRef<HTMLDivElement | null>(null);

  const sanitizedFurigana = sanitizeKanjiOnlyFurigana(japanese, ruby);

  const clampZoom = (val: number) => Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, val));

  const handleWheelZoom = (e: WheelEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const delta = e.deltaY < 0 ? WHEEL_STEP : -WHEEL_STEP;
    setZoomPercent((prev) => clampZoom(prev + delta));
  };

  useEffect(() => {
    const el = popupWheelRef.current;
    if (!isPopupOpen || !el) return;
    const onWheel = (e: WheelEvent) => handleWheelZoom(e);
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [isPopupOpen]);

  useEffect(() => {
    const el = triggerWheelRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const delta = e.deltaY < 0 ? WHEEL_STEP : -WHEEL_STEP;
      setZoomPercent((prev) => clampZoom(prev + delta));
      setIsPopupOpen(true);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  if (!japanese.trim()) return null;

  const isAmber = accent === 'amber';
  const inlineRtClass = isAmber
    ? 'text-[10px] font-mono font-medium text-amber-300 leading-none mb-0.5 select-none'
    : 'text-[10px] text-pink-400 font-bold font-mono tracking-tight -mb-0.5 select-none leading-none';

  const popupRtColorClass = isAmber ? 'text-amber-300' : 'text-pink-400';
  const activePresetClass = isAmber
    ? 'bg-amber-500/20 text-amber-300 border-amber-500/60'
    : 'bg-pink-500/20 text-pink-300 border-pink-500/60';
  const buttonAccentClass = isAmber
    ? 'hover:border-amber-500/60 hover:text-amber-200'
    : 'hover:border-pink-500/60 hover:text-pink-200';

  // Compute crisp vector font size for Kanji & proportional Furigana inside popup
  const baseFontPx = Math.round(18 * (zoomPercent / 100));

  return (
    <>
      <div
        className={`px-3 py-2.5 rounded-xl border flex flex-col items-start gap-2 ${
          isAmber ? 'bg-zinc-900/80 border-zinc-800' : 'bg-zinc-950/90 border-zinc-800/80'
        } ${className}`}
      >
        <div className="w-full flex items-center gap-2 flex-wrap">
          <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">
            Preview Furigana
          </span>

          <div ref={triggerWheelRef} className="inline-flex items-center">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsPopupOpen(true);
              }}
              title="Open zoom popup to view Kanji & Furigana clearly (supports mouse wheel)"
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-zinc-950 border border-zinc-750 text-[11px] font-semibold text-zinc-200 transition active:scale-95 cursor-pointer ${buttonAccentClass}`}
            >
              <ZoomIn className="w-3 h-3" />
              <span>Zoom</span>
            </button>
          </div>
        </div>

        <KanjiRubyText
          text={japanese}
          furigana={sanitizedFurigana}
          className="text-base font-bold text-white font-['Noto_Sans_JP',sans-serif]"
          rtClassName={inlineRtClass}
        />
      </div>

      {isPopupOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm animate-fadeIn"
          onClick={(e) => {
            e.stopPropagation();
            setIsPopupOpen(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-zinc-950 border border-zinc-750 rounded-2xl p-4 shadow-2xl space-y-3 animate-scaleUp"
          >
            {/* Popup Header */}
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-zinc-850">
              <div className="flex items-center gap-2">
                <ZoomIn className={`w-4 h-4 ${isAmber ? 'text-amber-400' : 'text-pink-400'}`} />
                <span className="text-xs font-bold text-white">Preview Furigana</span>
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-bold border ${activePresetClass}`}
                >
                  {zoomPercent}%
                </span>
              </div>
              <button
                type="button"
                onClick={() => setIsPopupOpen(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 transition cursor-pointer"
                title="Close zoom popup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Preset % Buttons + Fine -/+ */}
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1">
                {ZOOM_PRESETS.map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    onClick={() => setZoomPercent(pct)}
                    className={`px-2 py-1 rounded-lg text-[11px] font-mono font-bold border transition cursor-pointer ${
                      zoomPercent === pct
                        ? activePresetClass
                        : 'bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-white hover:border-zinc-700'
                    }`}
                  >
                    {pct}%
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setZoomPercent((prev) => clampZoom(prev - WHEEL_STEP))}
                  disabled={zoomPercent <= MIN_ZOOM}
                  className="p-1 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white disabled:opacity-35 cursor-pointer"
                  title="Zoom out (-25%)"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoomPercent((prev) => clampZoom(prev + WHEEL_STEP))}
                  disabled={zoomPercent >= MAX_ZOOM}
                  className="p-1 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white disabled:opacity-35 cursor-pointer"
                  title="Zoom in (+25%)"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Zoomed Kanji & Furigana Canvas (supports mouse wheel zoom) */}
            <div
              ref={popupWheelRef}
              className="min-h-[150px] max-h-[260px] overflow-auto rounded-xl bg-zinc-900/90 border border-zinc-800 p-4 flex items-center justify-center text-center select-none"
              title="Scroll mouse here to zoom in / zoom out"
            >
              <KanjiRubyText
                text={japanese}
                furigana={sanitizedFurigana}
                style={{ fontSize: `${baseFontPx}px` }}
                className="font-bold text-white font-['Noto_Sans_JP',sans-serif] leading-tight"
                rtClassName={`text-[0.48em] font-mono font-semibold ${popupRtColorClass} leading-none mb-[0.22em] select-none`}
              />
            </div>

            <div className="flex items-center justify-between text-[10px] text-zinc-500 font-mono">
              <span>Scroll mouse in preview area to zoom</span>
              <span>{MIN_ZOOM}% – {MAX_ZOOM}%</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
