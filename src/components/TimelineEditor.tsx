import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { KaraokeLine, KaraokeWord } from '../types/karaoke';
import { formatSeconds } from '../utils/audioHelpers';
import { InlineEditableTime } from './InlineEditableTime';
import { KanjiRubyText } from './KanjiRubyText';
import { FuriganaZoomPreview } from './FuriganaZoomPreview';
import { countKanjiChars, sanitizeKanjiOnlyFurigana } from '../utils/japaneseRuby';
import {
  Play,
  Pause,
  Trash2,
  Volume2,
  Plus,
  Minus,
  ArrowRight,
  Pencil,
  Check,
  X,
} from 'lucide-react';
export { TRANSLATION_LANGUAGES } from '../types/karaoke';

interface TimelineEditorProps {
  lines: KaraokeLine[];
  currentTime: number;
  isPlaying: boolean;
  onSeek: (time: number) => void;
  onPlayFromTime: (startTime: number, stopTime?: number) => void;
  onTogglePlay: () => void;
  onUpdateLines: (newLines: KaraokeLine[]) => void;
  wipeColor?: string;
  lyricFormat?: string;
  onChangeLyricFormat?: (format: string) => void;
  translationLanguage?: string;
  onUpdateTranslationLanguage?: (lang: string) => void;
  songTitle?: string;
  artist?: string;
}

interface TimelineLineCardProps {
  line: KaraokeLine;
  lineIdx: number;
  prevLineEndTime: number;
  nextLineStartTime: number;
  isNihongo: boolean;
  isCurrentRomaji: boolean;
  isLineActive: boolean;
  isPlayingThisLine: boolean;
  activeWordId: string | null;
  isConfirmDelete: boolean;
  registerRef: (lineId: string, el: HTMLDivElement | null) => void;
  onPlayFromTime: (startTime: number, stopTime?: number) => void;
  onTogglePlay: () => void;
  onNudgeLineStart: (lineId: string, delta: number) => void;
  onNudgeLineEnd: (lineId: string, delta: number) => void;
  onSetLineStart: (lineId: string, newStart: number) => void;
  onSetLineEnd: (lineId: string, newEnd: number) => void;
  onNudgeWordStart: (lineId: string, wordId: string, delta: number) => void;
  onNudgeWordEnd: (lineId: string, wordId: string, delta: number) => void;
  onSetWordStart: (lineId: string, wordId: string, newStart: number) => void;
  onSetWordEnd: (lineId: string, wordId: string, newEnd: number) => void;
  onToggleDeleteConfirm: (lineId: string) => void;
  onConfirmDeleteLine: (lineId: string) => void;
  onCancelDeleteConfirm: () => void;
  onOpenEditWord: (lineId: string, word: KaraokeWord, wordIndex: number) => void;
}

const TimelineLineCard = React.memo<TimelineLineCardProps>(({
  line,
  lineIdx,
  prevLineEndTime,
  nextLineStartTime,
  isNihongo,
  isLineActive,
  isPlayingThisLine,
  activeWordId,
  isConfirmDelete,
  registerRef,
  onPlayFromTime,
  onTogglePlay,
  onNudgeLineStart,
  onNudgeLineEnd,
  onSetLineStart,
  onSetLineEnd,
  onNudgeWordStart,
  onNudgeWordEnd,
  onSetWordStart,
  onSetWordEnd,
  onToggleDeleteConfirm,
  onConfirmDeleteLine,
  onCancelDeleteConfirm,
  onOpenEditWord,
}) => {
  return (
    <div
      ref={(el) => registerRef(line.id, el)}
      className={`rounded-2xl border ${
        isLineActive
          ? 'border-pink-500 bg-pink-950/25'
          : 'border-zinc-800/80 bg-zinc-950/70 hover:border-zinc-700'
      }`}
    >
      {/* Line Header & Main Actions */}
      <div className="p-3.5 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/40">
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Play audio according to timeline */}
          <button
            onClick={() => {
              if (isPlayingThisLine) {
                onTogglePlay();
              } else {
                onPlayFromTime(line.startTime, line.endTime);
              }
            }}
            className={`px-3 py-1.5 text-xs font-bold rounded-xl flex items-center gap-1.5 ${
              isPlayingThisLine
                ? 'bg-pink-500 text-white border border-pink-400'
                : 'bg-zinc-800 hover:bg-pink-600 text-zinc-200 hover:text-white'
            }`}
            title={isPlayingThisLine ? 'Pause this part' : `Play part (${formatSeconds(line.startTime)} - ${formatSeconds(line.endTime)}) then pause`}
          >
            {isPlayingThisLine ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
            <span>{isPlayingThisLine ? 'Playing...' : 'Play Audio'}</span>
          </button>

          <span className="font-mono text-xs font-bold text-zinc-300 bg-zinc-800/90 px-2 py-1 rounded-lg">
            #{lineIdx + 1}
          </span>

          {/* Timing stamps with Start & End in MM:SS.xx format (click to edit or use +/- buttons) */}
          {(() => {
            const canDecreaseLineStart = line.startTime > prevLineEndTime + 0.001;
            const canIncreaseLineStart = line.startTime + 0.05 <= Math.min(line.endTime, nextLineStartTime) - 0.001 || (nextLineStartTime === Infinity);
            const canDecreaseLineEnd = line.endTime > line.startTime + 0.051;
            const canIncreaseLineEnd = nextLineStartTime === Infinity ? true : line.endTime + 0.001 < nextLineStartTime;
            return (
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-xs bg-zinc-900/90 px-2.5 py-1 rounded-xl border border-zinc-800/80">
                {/* Line Start Timer */}
                <div className="flex items-center bg-zinc-950 rounded-lg overflow-hidden border border-zinc-800">
                  <span className="text-[10px] text-zinc-500 font-sans uppercase px-1.5 py-0.5 font-bold">Start</span>
                  <InlineEditableTime
                    value={line.startTime}
                    onCommit={(newSec) => onSetLineStart(line.id, newSec)}
                    className="text-emerald-400 text-xs px-1.5 py-0.5"
                    title="Click to edit line Start Time (MM:SS.xx or seconds)"
                  />
                  <button
                    type="button"
                    disabled={!canDecreaseLineStart}
                    onClick={() => onNudgeLineStart(line.id, -0.05)}
                    className="px-1.5 py-1 text-zinc-400 hover:text-white hover:bg-zinc-800 border-l border-zinc-800 flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed"
                    title={!canDecreaseLineStart ? 'Cannot overlap previous line end time' : 'Decrease line start time (-0.05s)'}
                  >
                    <Minus className="w-2.5 h-2.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!canIncreaseLineStart}
                    onClick={() => onNudgeLineStart(line.id, 0.05)}
                    className="px-1.5 py-1 text-zinc-400 hover:text-white hover:bg-zinc-800 border-l border-zinc-800 flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed"
                    title="Increase line start time (+0.05s)"
                  >
                    <Plus className="w-2.5 h-2.5" />
                  </button>
                </div>

                <ArrowRight className="w-3 h-3 text-zinc-600" />

                {/* Line End Timer */}
                <div className="flex items-center bg-zinc-950 rounded-lg overflow-hidden border border-zinc-800">
                  <span className="text-[10px] text-zinc-500 font-sans uppercase px-1.5 py-0.5 font-bold">End</span>
                  <InlineEditableTime
                    value={line.endTime}
                    onCommit={(newSec) => onSetLineEnd(line.id, newSec)}
                    className="text-amber-400 text-xs px-1.5 py-0.5"
                    title="Click to edit line End Time (MM:SS.xx or seconds)"
                  />
                  <button
                    type="button"
                    disabled={!canDecreaseLineEnd}
                    onClick={() => onNudgeLineEnd(line.id, -0.05)}
                    className="px-1.5 py-1 text-zinc-400 hover:text-white hover:bg-zinc-800 border-l border-zinc-800 flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed"
                    title="Decrease line end time (-0.05s)"
                  >
                    <Minus className="w-2.5 h-2.5" />
                  </button>
                  <button
                    type="button"
                    disabled={!canIncreaseLineEnd}
                    onClick={() => onNudgeLineEnd(line.id, 0.05)}
                    className="px-1.5 py-1 text-zinc-400 hover:text-white hover:bg-zinc-800 border-l border-zinc-800 flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed"
                    title={!canIncreaseLineEnd ? 'Cannot exceed next line start time' : 'Increase line end time (+0.05s)'}
                  >
                    <Plus className="w-2.5 h-2.5" />
                  </button>
                </div>

                <span className="text-zinc-500 text-[10px] ml-1">
                  ({(line.endTime - line.startTime).toFixed(2)}s)
                </span>
              </div>
            );
          })()}
        </div>

        {/* Right utility buttons: Delete line with yes/cancel confirmation popup */}
        <div className="flex items-center gap-1.5 relative">
          <div className="relative inline-flex items-center">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggleDeleteConfirm(line.id);
              }}
              className={`p-1.5 rounded-lg ${
                isConfirmDelete
                  ? 'text-red-400 bg-red-950/60 border border-red-500/50'
                  : 'text-zinc-400 hover:text-red-400 hover:bg-zinc-800'
              }`}
              title="Delete this line"
            >
              <Trash2 className="w-4 h-4" />
            </button>

            {isConfirmDelete && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-full mt-1.5 z-30 flex items-center gap-1 p-1 bg-zinc-950 border border-zinc-750 rounded-xl shadow-lg"
              >
                <div className="absolute right-2.5 bottom-full w-0 h-0 border-x-[4px] border-x-transparent border-b-[5px] border-b-zinc-750" />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onConfirmDeleteLine(line.id);
                  }}
                  className="p-1 rounded-lg bg-zinc-850 hover:bg-zinc-800 text-emerald-400 hover:text-emerald-300 border border-zinc-750 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onCancelDeleteConfirm();
                  }}
                  className="p-1 rounded-lg bg-zinc-850 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-200 border border-zinc-750 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Complete Per-Line Lyric Display: Adaptive Order based on Default Format */}
      <div className="px-4 py-3 space-y-2.5 bg-black/30 border-b border-zinc-800/40">
        {(() => {
          const fallbackLineColor =
            line.words?.find((w) => w.color && w.color !== 'default')?.color || '#FFFFFF';

          const renderJapaneseRow = () => (
            <div className="flex flex-wrap items-baseline gap-2.5">
              <span className="text-[10px] font-extrabold font-mono tracking-wider uppercase px-2 py-0.5 rounded-lg bg-pink-950/80 border border-pink-500/40 text-pink-300 shrink-0 self-center">
                Japanese
              </span>
              <div className="flex flex-wrap items-end gap-x-2.5 gap-y-1">
                {line.words && line.words.length > 0 && line.words.some((w) => w.japaneseText) ? (
                  line.words.map((w, wIdx) => {
                    const wordJp = w.japaneseText || w.text;
                    const wordFuri = sanitizeKanjiOnlyFurigana(wordJp, w.furigana || w.ruby);
                    const wordColor = w.color && w.color !== 'default' ? w.color : '#FFFFFF';
                    return (
                      <KanjiRubyText
                        key={w.id || wIdx}
                        text={wordJp}
                        furigana={wordFuri}
                        style={{ color: wordColor }}
                        className="text-base sm:text-lg font-bold font-['Noto_Sans_JP',sans-serif] tracking-wide"
                        rtClassName="text-[11px] text-pink-400 font-bold font-mono tracking-tight -mb-0.5 select-none leading-none"
                      />
                    );
                  })
                ) : (
                  <span
                    style={{ color: fallbackLineColor }}
                    className="text-base sm:text-lg font-bold font-['Noto_Sans_JP',sans-serif] tracking-wide"
                  >
                    {line.japaneseText || line.text}
                  </span>
                )}
              </div>
            </div>
          );

          const hasRenderableRomajiWords =
            Array.isArray(line.words) &&
            line.words.length > 0 &&
            line.words.some(
              (w) =>
                (w.romanization || (!/[\u3040-\u30ff\u4e00-\u9faf]/.test(w.text || '') ? w.text : ''))
                  .trim().length > 0
            );

          const renderRomajiRow = () => (
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-[10px] font-extrabold font-mono tracking-wider uppercase px-2 py-0.5 rounded-lg bg-rose-950/80 border border-rose-500/40 text-rose-300 shrink-0">
                Romaji
              </span>
              {hasRenderableRomajiWords ? (
                <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-sm sm:text-base font-bold font-mono tracking-tight">
                  {line.words.map((w, wIdx) => {
                    const romToken = (
                      w.romanization ||
                      (!/[\u3040-\u30ff\u4e00-\u9faf]/.test(w.text || '') ? w.text : '') ||
                      w.text ||
                      ''
                    ).trim();
                    if (!romToken) return null;
                    const wordColor = w.color && w.color !== 'default' ? w.color : '#FFFFFF';
                    return (
                      <span key={w.id || wIdx} style={{ color: wordColor }}>
                        {romToken}
                      </span>
                    );
                  })}
                </div>
              ) : (
                <p
                  style={{ color: fallbackLineColor }}
                  className="text-sm sm:text-base font-bold font-mono tracking-tight"
                >
                  {line.romanization || line.text}
                </p>
              )}
            </div>
          );

          return !isNihongo ? (
            <>
              {renderRomajiRow()}
              {renderJapaneseRow()}
            </>
          ) : (
            <>
              {renderJapaneseRow()}
              {renderRomajiRow()}
            </>
          );
        })()}
      </div>

      {/* Words Chips List */}
      <div className="px-4 pb-3.5 pt-2 border-t border-zinc-800/40">
        <div className="flex items-center justify-between mb-2.5">
          <span className="text-xs font-semibold text-zinc-400">
            Words ({line.words.length})
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {line.words.map((w, wIdx) => {
            const isWordActive = activeWordId === w.id;
            const wordRomaji = (w.romanization || (!isNihongo ? w.text : '')).trim();
            const wordJapanese = (w.japaneseText || (isNihongo ? w.text : '')).trim();
            const fallbackRomaji = wordRomaji || w.text;
            const fallbackJapanese = wordJapanese || w.text;
            const hasKanji = /[\u4e00-\u9faf\u3400-\u4dbf]/.test(fallbackJapanese);
            const furiganaText = hasKanji ? (w.furigana || w.ruby || '').trim() : '';

            return (
              <div
                key={w.id || wIdx}
                className={`group relative inline-flex flex-wrap items-center gap-2 p-2 rounded-xl border text-xs font-mono ${
                  isWordActive
                    ? 'bg-pink-950/85 text-white font-bold border-pink-400'
                    : 'bg-zinc-950/80 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:bg-zinc-900'
                }`}
              >
                {/* Click to play audio according to this word's timeline */}
                <button
                  type="button"
                  onClick={() => onPlayFromTime(w.startTime, w.endTime)}
                  className="flex items-center gap-1.5 hover:underline focus:outline-none"
                  title={`Play word (${formatSeconds(w.startTime)} - ${formatSeconds(w.endTime)}): "${!isNihongo ? fallbackRomaji : fallbackJapanese}"${furiganaText ? ` [Furigana: ${furiganaText}]` : ''} then pause`}
                >
                  <Volume2 className={`w-3.5 h-3.5 shrink-0 ${isWordActive ? 'text-pink-400' : 'text-zinc-500 group-hover:text-pink-400'}`} />

                  {!isNihongo ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className={`${isWordActive ? 'text-white' : 'text-zinc-100 font-bold'} text-sm font-mono`}>
                        {fallbackRomaji}
                      </span>

                      {fallbackJapanese && fallbackJapanese !== fallbackRomaji && (
                        <span className="inline-flex items-center gap-1 text-zinc-400">
                          <span className="text-[10px] text-zinc-500 font-mono select-none">/</span>
                          <KanjiRubyText
                            text={fallbackJapanese}
                            furigana={furiganaText}
                            className={`${isWordActive ? 'text-pink-200' : 'text-zinc-300 font-bold'} text-xs font-['Noto_Sans_JP',sans-serif]`}
                            rtClassName="text-[9px] text-pink-400 font-bold font-mono tracking-tight -mb-0.5 select-none leading-none"
                          />
                        </span>
                      )}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5">
                      <KanjiRubyText
                        text={fallbackJapanese}
                        furigana={furiganaText}
                        className={`${isWordActive ? 'text-white' : 'text-zinc-100 font-bold'} text-sm font-['Noto_Sans_JP',sans-serif]`}
                        rtClassName="text-[10px] text-pink-400 font-bold font-mono tracking-tight -mb-0.5 select-none leading-none"
                      />

                      {fallbackRomaji && fallbackRomaji !== fallbackJapanese && (
                        <span className="inline-flex items-center gap-1 text-zinc-400">
                          <span className="text-[10px] text-zinc-500 font-mono select-none">/</span>
                          <span className={`text-[11px] font-mono ${isWordActive ? 'text-pink-200' : 'text-zinc-400'}`}>
                            {fallbackRomaji}
                          </span>
                        </span>
                      )}
                    </span>
                  )}
                </button>

                {/* START TIMER */}
                {(() => {
                  const prevWord = wIdx > 0 ? line.words[wIdx - 1] : null;
                  const nextWord = wIdx < line.words.length - 1 ? line.words[wIdx + 1] : null;
                  const minStartBound = prevWord
                    ? Math.min(prevWord.endTime, Number((prevWord.startTime + 0.05).toFixed(2)))
                    : prevLineEndTime;
                  const maxStartEndBound = nextWord ? nextWord.startTime : nextLineStartTime;
                  const maxEndBound = nextWord
                    ? Math.max(nextWord.startTime, Number((nextWord.endTime - 0.05).toFixed(2)))
                    : nextLineStartTime;
                  const canDecreaseStart = w.startTime > minStartBound + 0.001;
                  const canIncreaseStart = maxStartEndBound === Infinity ? true : w.startTime + 0.05 <= maxStartEndBound - 0.001;
                  const canDecreaseEnd = w.endTime > w.startTime + 0.051;
                  const canIncreaseEnd = maxEndBound === Infinity ? true : w.endTime + 0.001 < maxEndBound;

                  return (
                    <>
                      <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded-lg overflow-hidden">
                        <span className="text-[10px] font-sans font-bold text-zinc-500 px-1 bg-zinc-950/60 border-r border-zinc-800">
                          S
                        </span>
                        <InlineEditableTime
                          value={w.startTime}
                          onCommit={(newSec) => onSetWordStart(line.id, w.id, newSec)}
                          className="text-[11px] text-emerald-400 px-1.5 py-0.5"
                          title="Click to edit word Start Time (can push previous word's End Time back up to its Start Time limit)"
                        />
                        <button
                          type="button"
                          disabled={!canDecreaseStart}
                          onClick={() => onNudgeWordStart(line.id, w.id, -0.05)}
                          className="px-1.5 py-1 text-zinc-400 hover:text-white hover:bg-zinc-800 border-l border-zinc-800 flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-zinc-400"
                          title={
                            !canDecreaseStart && prevWord
                              ? `Cannot go past previous word's Start Time limit (${formatSeconds(prevWord.startTime)})`
                              : 'Decrease Start Time (-0.05s; shifts previous word End Time back if needed)'
                          }
                        >
                          <Minus className="w-2.5 h-2.5" />
                        </button>
                        <button
                          type="button"
                          disabled={!canIncreaseStart}
                          onClick={() => onNudgeWordStart(line.id, w.id, 0.05)}
                          className="px-1.5 py-1 text-zinc-400 hover:text-white hover:bg-zinc-800 border-l border-zinc-800 flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-zinc-400"
                          title={
                            !canIncreaseStart && nextWord
                              ? `Cannot push past next word's Start Time (${formatSeconds(nextWord.startTime)})`
                              : 'Increase Start Time (+0.05s)'
                          }
                        >
                          <Plus className="w-2.5 h-2.5" />
                        </button>
                      </div>

                      <span className="text-zinc-600 font-bold text-[10px]">→</span>

                      {/* END TIMER */}
                      <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded-lg overflow-hidden">
                        <span className="text-[10px] font-sans font-bold text-zinc-500 px-1 bg-zinc-950/60 border-r border-zinc-800">
                          E
                        </span>
                        <InlineEditableTime
                          value={w.endTime}
                          onCommit={(newSec) => onSetWordEnd(line.id, w.id, newSec)}
                          className="text-[11px] text-amber-400 px-1.5 py-0.5"
                          title="Click to edit word End Time (can push next word's Start Time forward up to its End Time limit)"
                        />
                        <button
                          type="button"
                          disabled={!canDecreaseEnd}
                          onClick={() => onNudgeWordEnd(line.id, w.id, -0.05)}
                          className="px-1.5 py-1 text-zinc-400 hover:text-white hover:bg-zinc-800 border-l border-zinc-800 flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-zinc-400"
                          title={
                            !canDecreaseEnd
                              ? 'Minimum word duration (0.05s) reached'
                              : 'Decrease End Time (-0.05s)'
                          }
                        >
                          <Minus className="w-2.5 h-2.5" />
                        </button>
                        <button
                          type="button"
                          disabled={!canIncreaseEnd}
                          onClick={() => onNudgeWordEnd(line.id, w.id, 0.05)}
                          className="px-1.5 py-1 text-zinc-400 hover:text-white hover:bg-zinc-800 border-l border-zinc-800 flex items-center justify-center disabled:opacity-30 disabled:cursor-not-allowed disabled:hover:bg-transparent disabled:hover:text-zinc-400"
                          title={
                            !canIncreaseEnd && nextWord
                              ? `Cannot exceed next word's End Time limit (${formatSeconds(nextWord.endTime)})`
                              : 'Increase End Time (+0.05s; shifts next word Start Time forward if needed)'
                          }
                        >
                          <Plus className="w-2.5 h-2.5" />
                        </button>
                      </div>
                    </>
                  );
                })()}

                {/* Edit word button */}
                <button
                  type="button"
                  onClick={() => onOpenEditWord(line.id, w, wIdx)}
                  className="p-1 rounded text-zinc-400 hover:text-pink-300 hover:bg-zinc-800 ml-0.5"
                  title={`Edit word "${w.text}" (Japanese, Romaji, Ruby/Furigana)`}
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
});

TimelineLineCard.displayName = 'TimelineLineCard';

const VIRTUALIZE_THRESHOLD = 16;
const DEFAULT_CARD_HEIGHT = 240;
const OVERSCAN_PX = 900;

export const TimelineEditor: React.FC<TimelineEditorProps> = ({
  lines,
  currentTime,
  isPlaying,
  onPlayFromTime,
  onTogglePlay,
  onUpdateLines,
  lyricFormat = 'romaji',
  songTitle,
}) => {
  const isNihongo = lyricFormat === 'nihongo' || lyricFormat === 'japanese';
  const isCurrentRomaji = !isNihongo;

  const [confirmDeleteLineId, setConfirmDeleteLineId] = useState<string | null>(null);
  const linesRef = useRef(lines);
  linesRef.current = lines;

  useEffect(() => {
    if (!confirmDeleteLineId) return;
    const handleClickOutside = () => setConfirmDeleteLineId(null);
    window.addEventListener('click', handleClickOutside);
    return () => window.removeEventListener('click', handleClickOutside);
  }, [confirmDeleteLineId]);

  const lyricsContainerRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const heightMapRef = useRef<Map<string, number>>(new Map());
  const cardObserverRef = useRef<ResizeObserver | null>(null);
  const measureRafRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const lastScrolledLineIdRef = useRef<string | null>(null);
  const lastActiveIdxRef = useRef<number>(0);

  const [measureVersion, setMeasureVersion] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(1150);

  // Single shared ResizeObserver to cache actual card heights cleanly without layout thrashing
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const lineId = el.dataset.lineId;
        if (!lineId) continue;
        const measured = Math.ceil(entry.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight) + 14;
        if (measured > 40 && Math.abs((heightMapRef.current.get(lineId) ?? 0) - measured) > 2) {
          heightMapRef.current.set(lineId, measured);
          changed = true;
        }
      }
      if (changed && measureRafRef.current === null) {
        measureRafRef.current = requestAnimationFrame(() => {
          measureRafRef.current = null;
          setMeasureVersion((v) => v + 1);
        });
      }
    });
    cardObserverRef.current = observer;
    lineRefs.current.forEach((el) => observer.observe(el));

    const containerEl = lyricsContainerRef.current;
    let containerObserver: ResizeObserver | null = null;
    if (containerEl) {
      setViewportHeight(containerEl.clientHeight || 1150);
      containerObserver = new ResizeObserver(() => {
        if (containerEl.clientHeight > 0) {
          setViewportHeight(containerEl.clientHeight);
        }
      });
      containerObserver.observe(containerEl);
    }

    return () => {
      observer.disconnect();
      cardObserverRef.current = null;
      containerObserver?.disconnect();
      if (measureRafRef.current !== null) {
        cancelAnimationFrame(measureRafRef.current);
        measureRafRef.current = null;
      }
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, [lines.length > 0]);

  const registerLineRef = useCallback((lineId: string, el: HTMLDivElement | null) => {
    const prevEl = lineRefs.current.get(lineId);
    if (prevEl && prevEl !== el && cardObserverRef.current) {
      cardObserverRef.current.unobserve(prevEl);
    }
    if (el) {
      el.dataset.lineId = lineId;
      lineRefs.current.set(lineId, el);
      cardObserverRef.current?.observe(el);
    } else {
      lineRefs.current.delete(lineId);
    }
  }, []);

  // O(1)-hinted / O(log N) active line & active word lookup (avoids scanning all lines every 40ms)
  const { activeLineIndex, activeLineId, activeWordId } = useMemo(() => {
    const n = lines.length;
    if (n === 0) return { activeLineIndex: -1, activeLineId: null as string | null, activeWordId: null as string | null };
    let idx = -1;
    const isWithinLine = (i: number) => {
      const l = lines[i];
      const next = i + 1 < n ? lines[i + 1] : null;
      const upper = next ? Math.min(l.endTime, next.startTime) : l.endTime;
      return currentTime >= l.startTime && (next ? currentTime < upper || (upper === l.endTime && currentTime <= l.endTime && currentTime < next.startTime) : currentTime <= upper);
    };
    const hint = Math.min(Math.max(0, lastActiveIdxRef.current), n - 1);
    if (isWithinLine(hint)) {
      idx = hint;
    } else if (hint + 1 < n && isWithinLine(hint + 1)) {
      idx = hint + 1;
    } else {
      let lo = 0;
      let hi = n - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const m = lines[mid];
        const next = mid + 1 < n ? lines[mid + 1] : null;
        if (currentTime < m.startTime) {
          hi = mid - 1;
        } else if (next ? currentTime >= Math.min(m.endTime, next.startTime) && currentTime >= next.startTime : currentTime > m.endTime) {
          lo = mid + 1;
        } else if (currentTime > m.endTime) {
          lo = mid + 1;
        } else {
          idx = mid;
          break;
        }
      }
    }
    if (idx === -1) return { activeLineIndex: -1, activeLineId: null as string | null, activeWordId: null as string | null };
    lastActiveIdxRef.current = idx;
    const line = lines[idx];
    let foundWordId: string | null = null;
    for (let j = 0; j < line.words.length; j++) {
      const w = line.words[j];
      if (currentTime >= w.startTime && currentTime <= w.endTime) {
        foundWordId = w.id;
        break;
      }
    }
    return { activeLineIndex: idx, activeLineId: line.id, activeWordId: foundWordId };
  }, [lines, currentTime]);

  // Prefix-sum height offsets for windowed rendering
  const { offsets, totalHeight } = useMemo(() => {
    const arr = new Float64Array(lines.length + 1);
    arr[0] = 0;
    for (let i = 0; i < lines.length; i++) {
      arr[i + 1] = arr[i] + (heightMapRef.current.get(lines[i].id) ?? DEFAULT_CARD_HEIGHT);
    }
    return { offsets: arr, totalHeight: arr[lines.length] };
  }, [lines, measureVersion]);

  const isVirtualized = lines.length > VIRTUALIZE_THRESHOLD;

  const { startIdx, endIdx, topSpacer, bottomSpacer } = useMemo(() => {
    if (!isVirtualized || lines.length === 0) {
      return { startIdx: 0, endIdx: lines.length - 1, topSpacer: 0, bottomSpacer: 0 };
    }
    const minY = Math.max(0, scrollTop - OVERSCAN_PX);
    const maxY = scrollTop + viewportHeight + OVERSCAN_PX;

    // Binary search first index whose bottom > minY
    let lo = 0;
    let hi = lines.length - 1;
    let s = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[mid + 1] <= minY) {
        lo = mid + 1;
      } else {
        s = mid;
        hi = mid - 1;
      }
    }

    // Binary search last index whose top < maxY
    lo = s;
    hi = lines.length - 1;
    let e = s;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (offsets[mid] < maxY) {
        e = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    return {
      startIdx: s,
      endIdx: e,
      topSpacer: offsets[s],
      bottomSpacer: Math.max(0, totalHeight - offsets[e + 1]),
    };
  }, [isVirtualized, lines.length, scrollTop, viewportHeight, offsets, totalHeight]);

  const handleContainerScroll = useCallback(() => {
    if (!isVirtualized) return;
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const el = lyricsContainerRef.current;
      if (el) setScrollTop(el.scrollTop);
    });
  }, [isVirtualized]);

  // Auto-scroll strictly to current active line ONLY when activeLineId transitions
  useEffect(() => {
    if (!isPlaying || !activeLineId || activeLineIndex < 0) {
      if (!isPlaying) lastScrolledLineIdRef.current = null;
      return;
    }
    if (lastScrolledLineIdRef.current === activeLineId) return;
    lastScrolledLineIdRef.current = activeLineId;

    const containerEl = lyricsContainerRef.current;
    if (!containerEl) return;

    const lineEl = lineRefs.current.get(activeLineId);
    if (lineEl) {
      const targetScrollTop = Math.max(0, lineEl.offsetTop - 16);
      containerEl.scrollTo({ top: targetScrollTop, behavior: 'auto' });
      if (isVirtualized) setScrollTop(targetScrollTop);
    } else if (isVirtualized) {
      const estimatedTop = Math.max(0, offsets[activeLineIndex] - 16);
      containerEl.scrollTo({ top: estimatedTop, behavior: 'auto' });
      setScrollTop(estimatedTop);
    }
  }, [isPlaying, activeLineId, activeLineIndex, isVirtualized, offsets]);

  // Reset container scroll to top ONLY when a new song/project is loaded (not on timing nudges)
  const songResetKey = `${songTitle || ''}__${lines[0]?.id || ''}__${lines.length === 0 ? 0 : 1}`;
  useEffect(() => {
    heightMapRef.current.clear();
    lastActiveIdxRef.current = 0;
    setScrollTop(0);
    if (lyricsContainerRef.current) {
      lyricsContainerRef.current.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [songResetKey]);

  const [editingWordModal, setEditingWordModal] = useState<{
    lineId: string;
    wordId: string;
    wordIndex: number;
    wordLabel: string;
    romaji: string;
    japanese: string;
    ruby: string;
  } | null>(null);

  // Directly set word start time (pushing previous word's endTime back if needed, without going past prevWord.startTime)
  const handleSetWordStart = useCallback((lineId: string, wordId: string, rawStart: number) => {
    const updated = linesRef.current.map((line, lineIdx) => {
      if (line.id !== lineId) return line;
      const idx = line.words.findIndex((w) => w.id === wordId);
      if (idx === -1) return line;

      const prevLine = lineIdx > 0 ? linesRef.current[lineIdx - 1] : null;
      const nextLine = lineIdx < linesRef.current.length - 1 ? linesRef.current[lineIdx + 1] : null;
      const w = line.words[idx];
      const prevWord = idx > 0 ? line.words[idx - 1] : null;
      const nextWord = idx < line.words.length - 1 ? line.words[idx + 1] : null;

      const minAllowedStart = prevWord
        ? Math.min(prevWord.endTime, Number((prevWord.startTime + 0.05).toFixed(2)))
        : prevLine
        ? Math.min(w.startTime, prevLine.endTime)
        : 0;
      const maxAllowedEnd = nextWord
        ? nextWord.startTime
        : nextLine
        ? Math.max(w.endTime, nextLine.startTime)
        : Infinity;
      const maxAllowedStart = maxAllowedEnd < Infinity
        ? Math.max(minAllowedStart, Number((maxAllowedEnd - 0.05).toFixed(2)))
        : Infinity;

      const newStart = Math.min(
        maxAllowedStart,
        Math.max(minAllowedStart, Number(rawStart.toFixed(2)))
      );
      let newEnd = w.endTime;
      if (newEnd < newStart + 0.05) {
        newEnd = Math.min(maxAllowedEnd, Number((newStart + 0.05).toFixed(2)));
      }

      const updatedWords = line.words.map((word, wIdx) => {
        if (wIdx === idx - 1 && prevWord && newStart < prevWord.endTime) {
          return { ...word, endTime: newStart };
        }
        if (wIdx === idx) {
          return { ...word, startTime: newStart, endTime: newEnd };
        }
        return word;
      });

      const minStart = updatedWords.length > 0 ? Math.min(...updatedWords.map((item) => item.startTime)) : line.startTime;
      const maxEnd = updatedWords.length > 0 ? Math.max(...updatedWords.map((item) => item.endTime)) : line.endTime;

      return {
        ...line,
        startTime: Math.min(line.startTime, minStart),
        endTime: Math.max(line.endTime, maxEnd),
        words: updatedWords,
      };
    });
    onUpdateLines(updated);
  }, [onUpdateLines]);

  // Directly set word end time (pushing next word's startTime forward if needed, without exceeding nextWord.endTime)
  const handleSetWordEnd = useCallback((lineId: string, wordId: string, rawEnd: number) => {
    const updated = linesRef.current.map((line, lineIdx) => {
      if (line.id !== lineId) return line;
      const idx = line.words.findIndex((w) => w.id === wordId);
      if (idx === -1) return line;

      const nextLine = lineIdx < linesRef.current.length - 1 ? linesRef.current[lineIdx + 1] : null;
      const w = line.words[idx];
      const nextWord = idx < line.words.length - 1 ? line.words[idx + 1] : null;

      const maxAllowedEnd = nextWord
        ? Math.max(nextWord.startTime, Number((nextWord.endTime - 0.05).toFixed(2)))
        : nextLine
        ? Math.max(w.endTime, nextLine.startTime)
        : Infinity;
      const minAllowedEnd = Math.min(maxAllowedEnd, Number((w.startTime + 0.05).toFixed(2)));
      const newEnd = Math.min(
        maxAllowedEnd,
        Math.max(minAllowedEnd, Number(rawEnd.toFixed(2)))
      );

      const updatedWords = line.words.map((word, wIdx) => {
        if (wIdx === idx) {
          return { ...word, endTime: newEnd };
        }
        if (wIdx === idx + 1 && nextWord && newEnd > nextWord.startTime) {
          return { ...word, startTime: newEnd };
        }
        return word;
      });

      const maxEnd = updatedWords.length > 0 ? Math.max(...updatedWords.map((item) => item.endTime)) : line.endTime;

      return {
        ...line,
        endTime: Math.max(line.endTime, maxEnd),
        words: updatedWords,
      };
    });
    onUpdateLines(updated);
  }, [onUpdateLines]);

  // Nudge word start time earlier/later (-0.05s / +0.05s), shifting previous word endTime back if needed
  const handleNudgeWordStart = useCallback((lineId: string, wordId: string, delta: number) => {
    const line = linesRef.current.find((l) => l.id === lineId);
    const targetWord = line?.words.find((w) => w.id === wordId);
    if (!targetWord) return;
    handleSetWordStart(lineId, wordId, Number((targetWord.startTime + delta).toFixed(2)));
  }, [handleSetWordStart]);

  // Nudge word end time earlier/later (-0.05s / +0.05s), shifting next word startTime forward if needed
  const handleNudgeWordEnd = useCallback((lineId: string, wordId: string, delta: number) => {
    const line = linesRef.current.find((l) => l.id === lineId);
    const targetWord = line?.words.find((w) => w.id === wordId);
    if (!targetWord) return;
    handleSetWordEnd(lineId, wordId, Number((targetWord.endTime + delta).toFixed(2)));
  }, [handleSetWordEnd]);

  // Helper to rescale a line's words proportionally when the line start or end changes
  const rescaleWordsForLineRange = (
    words: KaraokeWord[],
    oldStart: number,
    oldEnd: number,
    newStart: number,
    newEnd: number
  ): KaraokeWord[] => {
    if (!words || words.length === 0) return words;
    const oldSpan = Math.max(0.05, oldEnd - oldStart);
    const newSpan = Math.max(0.05, newEnd - newStart);
    return words.map((w, idx) => {
      const relStart = Math.max(0, Math.min(1, (w.startTime - oldStart) / oldSpan));
      const relEnd = Math.max(relStart, Math.min(1, (w.endTime - oldStart) / oldSpan));
      const wStart = idx === 0 ? newStart : Number((newStart + relStart * newSpan).toFixed(2));
      const wEnd =
        idx === words.length - 1
          ? newEnd
          : Math.max(Number((wStart + 0.02).toFixed(2)), Number((newStart + relEnd * newSpan).toFixed(2)));
      return {
        ...w,
        startTime: Math.min(newEnd, wStart),
        endTime: Math.min(newEnd, wEnd),
      };
    });
  };

  // (Word start/end handlers moved above handleNudgeWordStart/End)

  // Directly set line start time (click-to-edit) and rescale words proportionally
  const handleSetLineStart = useCallback((lineId: string, rawStart: number) => {
    const updated = linesRef.current.map((l, idx) => {
      if (l.id !== lineId) return l;
      const prevLine = idx > 0 ? linesRef.current[idx - 1] : null;
      const nextLine = idx < linesRef.current.length - 1 ? linesRef.current[idx + 1] : null;
      const minStart = prevLine ? prevLine.endTime : 0;
      const maxEnd = nextLine ? nextLine.startTime : Infinity;
      const maxStart = nextLine ? Math.max(minStart, Number((maxEnd - 0.05).toFixed(2))) : Infinity;
      const newStart = Math.min(maxStart, Math.max(minStart, Number(rawStart.toFixed(2))));
      let newEnd = l.endTime;
      if (newEnd < newStart + 0.05) {
        newEnd = Math.min(maxEnd, Number((newStart + 0.05).toFixed(2)));
      }
      return {
        ...l,
        startTime: newStart,
        endTime: newEnd,
        words: rescaleWordsForLineRange(l.words, l.startTime, l.endTime, newStart, newEnd),
      };
    });
    onUpdateLines(updated);
  }, [onUpdateLines]);

  // Directly set line end time (click-to-edit) and rescale words proportionally
  const handleSetLineEnd = useCallback((lineId: string, rawEnd: number) => {
    const updated = linesRef.current.map((l, idx) => {
      if (l.id !== lineId) return l;
      const nextLine = idx < linesRef.current.length - 1 ? linesRef.current[idx + 1] : null;
      const maxEnd = nextLine ? nextLine.startTime : Infinity;
      const minEnd = Math.min(maxEnd, Number((l.startTime + 0.05).toFixed(2)));
      const newEnd = Math.min(maxEnd, Math.max(minEnd, Number(rawEnd.toFixed(2))));
      return {
        ...l,
        endTime: newEnd,
        words: rescaleWordsForLineRange(l.words, l.startTime, l.endTime, l.startTime, newEnd),
      };
    });
    onUpdateLines(updated);
  }, [onUpdateLines]);

  // Nudge line start time earlier/later (-0.05s / +0.05s) directly
  const handleNudgeLineStart = useCallback((lineId: string, delta: number) => {
    const target = linesRef.current.find((l) => l.id === lineId);
    if (!target) return;
    handleSetLineStart(lineId, Number((target.startTime + delta).toFixed(2)));
  }, [handleSetLineStart]);

  // Nudge line end time earlier/later (-0.05s / +0.05s) directly
  const handleNudgeLineEnd = useCallback((lineId: string, delta: number) => {
    const target = linesRef.current.find((l) => l.id === lineId);
    if (!target) return;
    handleSetLineEnd(lineId, Number((target.endTime + delta).toFixed(2)));
  }, [handleSetLineEnd]);

  const handleDeleteLine = useCallback((lineId: string) => {
    if (linesRef.current.length <= 1) return;
    onUpdateLines(linesRef.current.filter((l) => l.id !== lineId));
  }, [onUpdateLines]);

  const handleToggleDeleteConfirm = useCallback((lineId: string) => {
    setConfirmDeleteLineId((prev) => (prev === lineId ? null : lineId));
  }, []);

  const handleCancelDeleteConfirm = useCallback(() => {
    setConfirmDeleteLineId(null);
  }, []);

  const handleConfirmDeleteLine = useCallback((lineId: string) => {
    handleDeleteLine(lineId);
    setConfirmDeleteLineId(null);
  }, [handleDeleteLine]);

  const handleOpenEditWord = useCallback((lineId: string, w: KaraokeWord, wordIndex: number) => {
    const currentRomaji = w.romanization || (isCurrentRomaji ? w.text : '');
    const currentJapanese = w.japaneseText || (!isCurrentRomaji ? w.text : '');
    const currentRuby = w.ruby || w.furigana || '';
    setEditingWordModal({
      lineId,
      wordId: w.id,
      wordIndex,
      wordLabel: w.text,
      romaji: currentRomaji,
      japanese: currentJapanese,
      ruby: currentRuby,
    });
  }, [isCurrentRomaji]);

  return (
    <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-5 space-y-4">
      {/* Header */}
      <div className="border-b border-zinc-800 pb-3.5 space-y-3">
        <div>
          <h3 className="font-bold text-white text-base flex items-center gap-2">
            <span>Timeline & Word-Level Sync</span>
            <span className="text-xs bg-zinc-800 text-zinc-300 px-2 py-0.5 rounded-full font-mono">
              {lines.length} Lines
            </span>
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5">
            Click audio to listen. Click any Start / End timestamp or use <span className="font-mono text-emerald-400 font-bold">-</span> / <span className="font-mono text-emerald-400 font-bold">+</span> to adjust timings directly.
          </p>
        </div>

      </div>

      {/* Line list or Empty State */}
      {lines.length === 0 ? (
        <div className="py-14 px-6 text-center space-y-3 bg-zinc-950/40 rounded-2xl border border-dashed border-zinc-800">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-zinc-800/60 border border-zinc-700/60 flex items-center justify-center text-zinc-400">
            <Volume2 className="w-6 h-6 text-pink-400/80" />
          </div>
          <div className="space-y-1">
            <h4 className="text-sm font-semibold text-zinc-200">No lyric data yet</h4>
            <p className="text-xs text-zinc-500 max-w-sm mx-auto leading-relaxed">
              Please go to <strong className="text-pink-400 font-semibold">Transcriber Editor</strong>
            </p>
          </div>
        </div>
      ) : (
        <div
          ref={lyricsContainerRef}
          onScroll={handleContainerScroll}
          className="relative max-h-[1150px] overflow-y-auto pr-1"
        >
          {topSpacer > 0 && <div style={{ height: topSpacer }} aria-hidden="true" />}
          <div className="space-y-3.5">
            {lines.slice(startIdx, endIdx + 1).map((line, relIdx) => {
              const lineIdx = startIdx + relIdx;
              const isLineActive = activeLineId === line.id;
              const isPlayingThisLine = isPlaying && isLineActive;
              const lineActiveWordId = isLineActive ? activeWordId : null;
              const prevLineEndTime = lineIdx > 0 ? lines[lineIdx - 1].endTime : 0;
              const nextLineStartTime = lineIdx < lines.length - 1 ? lines[lineIdx + 1].startTime : Infinity;

              return (
                <TimelineLineCard
                  key={line.id}
                  line={line}
                  lineIdx={lineIdx}
                  prevLineEndTime={prevLineEndTime}
                  nextLineStartTime={nextLineStartTime}
                  isNihongo={isNihongo}
                  isCurrentRomaji={isCurrentRomaji}
                  isLineActive={isLineActive}
                  isPlayingThisLine={isPlayingThisLine}
                  activeWordId={lineActiveWordId}
                  isConfirmDelete={confirmDeleteLineId === line.id}
                  registerRef={registerLineRef}
                  onPlayFromTime={onPlayFromTime}
                  onTogglePlay={onTogglePlay}
                  onNudgeLineStart={handleNudgeLineStart}
                  onNudgeLineEnd={handleNudgeLineEnd}
                  onSetLineStart={handleSetLineStart}
                  onSetLineEnd={handleSetLineEnd}
                  onNudgeWordStart={handleNudgeWordStart}
                  onNudgeWordEnd={handleNudgeWordEnd}
                  onSetWordStart={handleSetWordStart}
                  onSetWordEnd={handleSetWordEnd}
                  onToggleDeleteConfirm={handleToggleDeleteConfirm}
                  onConfirmDeleteLine={handleConfirmDeleteLine}
                  onCancelDeleteConfirm={handleCancelDeleteConfirm}
                  onOpenEditWord={handleOpenEditWord}
                />
              );
            })}
          </div>
          {bottomSpacer > 0 && <div style={{ height: bottomSpacer }} aria-hidden="true" />}
        </div>
      )}



      {/* Word Edit Modal Popup */}
      {editingWordModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 animate-fadeIn">
          <div className="relative w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-2xl shadow-xl overflow-hidden my-6 flex flex-col">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-800 bg-zinc-950/80">
              <div className="flex items-center gap-2.5">
                <div className="p-1.5 bg-pink-500/10 text-pink-400 border border-pink-500/20 rounded-xl">
                  <Pencil className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-white text-sm">Edit Word Readings</h3>
                  <p className="text-[11px] text-zinc-400 font-mono">
                    Word #{editingWordModal.wordIndex + 1}: "{editingWordModal.wordLabel}"
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingWordModal(null)}
                className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800"
                title="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Inputs: Order depends on default format */}
            <div className="p-5 space-y-3.5">
              {isCurrentRomaji ? (
                <>
                  {/* Kotak Nomor 1: Romaji */}
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-zinc-300 flex items-center gap-1.5 font-mono">
                      <span className="w-4 h-4 rounded-full bg-pink-600 text-white flex items-center justify-center text-[10px]">1</span>
                      <span>Romaji (Hepburn)</span>
                    </label>
                    <input
                      type="text"
                      value={editingWordModal.romaji}
                      onChange={(e) =>
                        setEditingWordModal((prev) => (prev ? { ...prev, romaji: e.target.value } : null))
                      }
                      placeholder="e.g. sakura"
                      className="w-full bg-zinc-950 border border-zinc-800 focus:border-pink-500 rounded-xl px-3 py-2 text-xs font-mono text-zinc-100 focus:outline-none"
                    />
                  </div>

                  {/* Kotak Nomor 2: Japanese */}
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-zinc-300 flex items-center gap-1.5 font-mono">
                      <span className="w-4 h-4 rounded-full bg-zinc-800 text-zinc-300 flex items-center justify-center text-[10px]">2</span>
                      <span>Japanese (Kanji / Kana)</span>
                    </label>
                    <input
                      type="text"
                      value={editingWordModal.japanese}
                      onChange={(e) =>
                        setEditingWordModal((prev) => (prev ? { ...prev, japanese: e.target.value } : null))
                      }
                      placeholder="e.g. 桜"
                      className="w-full bg-zinc-950 border border-zinc-800 focus:border-pink-500 rounded-xl px-3 py-2 text-xs font-['Noto_Sans_JP',sans-serif] text-zinc-100 focus:outline-none"
                    />
                  </div>

                  {/* Kotak Nomor 3: Ruby / Furigana */}
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-zinc-300 flex items-center gap-1.5 font-mono">
                      <span className="w-4 h-4 rounded-full bg-zinc-800 text-zinc-300 flex items-center justify-center text-[10px]">3</span>
                      <span>Ruby / Furigana</span>
                    </label>
                    <input
                      type="text"
                      value={editingWordModal.ruby}
                      onChange={(e) =>
                        setEditingWordModal((prev) => (prev ? { ...prev, ruby: e.target.value } : null))
                      }
                      placeholder="e.g. さくら (leave blank if no Kanji)"
                      className="w-full bg-zinc-950 border border-zinc-800 focus:border-pink-500 rounded-xl px-3 py-2 text-xs font-['Noto_Sans_JP',sans-serif] text-zinc-100 focus:outline-none"
                    />
                  </div>
                </>
              ) : (
                <>
                  {/* Kotak Nomor 1: Japanese */}
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-zinc-300 flex items-center gap-1.5 font-mono">
                      <span className="w-4 h-4 rounded-full bg-pink-600 text-white flex items-center justify-center text-[10px]">1</span>
                      <span>Japanese (Kanji / Kana)</span>
                    </label>
                    <input
                      type="text"
                      value={editingWordModal.japanese}
                      onChange={(e) =>
                        setEditingWordModal((prev) => (prev ? { ...prev, japanese: e.target.value } : null))
                      }
                      placeholder="e.g. 桜"
                      className="w-full bg-zinc-950 border border-zinc-800 focus:border-pink-500 rounded-xl px-3 py-2 text-xs font-['Noto_Sans_JP',sans-serif] text-zinc-100 focus:outline-none"
                    />
                  </div>

                  {/* Kotak Nomor 2: Romaji */}
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-zinc-300 flex items-center gap-1.5 font-mono">
                      <span className="w-4 h-4 rounded-full bg-zinc-800 text-zinc-300 flex items-center justify-center text-[10px]">2</span>
                      <span>Romaji (Hepburn)</span>
                    </label>
                    <input
                      type="text"
                      value={editingWordModal.romaji}
                      onChange={(e) =>
                        setEditingWordModal((prev) => (prev ? { ...prev, romaji: e.target.value } : null))
                      }
                      placeholder="e.g. sakura"
                      className="w-full bg-zinc-950 border border-zinc-800 focus:border-pink-500 rounded-xl px-3 py-2 text-xs font-mono text-zinc-100 focus:outline-none"
                    />
                  </div>

                  {/* Kotak Nomor 3: Ruby / Furigana */}
                  <div className="space-y-1">
                    <label className="text-xs font-bold text-zinc-300 flex items-center gap-1.5 font-mono">
                      <span className="w-4 h-4 rounded-full bg-zinc-800 text-zinc-300 flex items-center justify-center text-[10px]">3</span>
                      <span>Ruby / Furigana</span>
                    </label>
                    <input
                      type="text"
                      value={editingWordModal.ruby}
                      onChange={(e) =>
                        setEditingWordModal((prev) => (prev ? { ...prev, ruby: e.target.value } : null))
                      }
                      placeholder={
                        countKanjiChars(editingWordModal.japanese) >= 2
                          ? 'e.g. せいしゅん or せい・しゅん per kanji'
                          : 'e.g. さくら'
                      }
                      className="w-full bg-zinc-950 border border-zinc-800 focus:border-pink-500 rounded-xl px-3 py-2 text-xs font-['Noto_Sans_JP',sans-serif] text-zinc-100 focus:outline-none"
                    />
                  </div>
                </>
              )}
              <FuriganaZoomPreview
                japanese={editingWordModal.japanese}
                ruby={editingWordModal.ruby}
                accent="pink"
              />
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-zinc-800 bg-zinc-950/60">
              <button
                type="button"
                onClick={() => setEditingWordModal(null)}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!editingWordModal) return;
                  const { lineId, wordId, romaji, japanese, ruby } = editingWordModal;
                  const cleanRomaji = romaji.trim();
                  const cleanJapanese = japanese.trim();
                  const cleanRuby = sanitizeKanjiOnlyFurigana(cleanJapanese, ruby);

                  const updated = lines.map((line) => {
                    if (line.id !== lineId) return line;
                    const updatedWords = line.words.map((w) => {
                      if (w.id !== wordId) return w;
                      const newMainText = isCurrentRomaji
                        ? (cleanRomaji || cleanJapanese || w.text)
                        : (cleanJapanese || cleanRomaji || w.text);

                      return {
                        ...w,
                        text: newMainText,
                        romanization: cleanRomaji,
                        japaneseText: cleanJapanese,
                        ruby: cleanRuby,
                        furigana: cleanRuby,
                      };
                    });

                    const newLineRomaji = updatedWords.map((w) => w.romanization || w.text).filter(Boolean).join(' ');
                    const newLineJapanese = updatedWords.map((w) => w.japaneseText || w.text).filter(Boolean).join('');
                    const newLineRuby = updatedWords.map((w) => w.ruby || w.furigana || '').filter(Boolean).join(' ');
                    const newLineText = isCurrentRomaji ? (newLineRomaji || line.text) : (newLineJapanese || line.text);

                    return {
                      ...line,
                      text: newLineText,
                      romanization: newLineRomaji || line.romanization,
                      japaneseText: newLineJapanese || line.japaneseText,
                      furigana: newLineRuby,
                      words: updatedWords,
                    };
                  });

                  onUpdateLines(updated);
                  setEditingWordModal(null);
                }}
                className="px-4 py-1.5 rounded-xl text-xs font-bold bg-pink-600 hover:bg-pink-500 text-white shadow-sm transition active:scale-95 flex items-center gap-1.5"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save Word</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
