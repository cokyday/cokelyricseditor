import React, { useMemo } from 'react';
import { KaraokeLine, KaraokeWord } from '../types/karaoke';
import { Play, Pause, RotateCcw, Volume2, Sparkles, Music2, Eye } from 'lucide-react';
import { formatSeconds } from '../utils/audioHelpers';
import { buildKanjiRubySegments, sanitizeKanjiOnlyFurigana } from '../utils/japaneseRuby';
import { KanjiRubyText } from './KanjiRubyText';

interface KaraokePlayerProps {
  lines: KaraokeLine[];
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onSeek: (time: number) => void;
  playbackRate: number;
  onChangePlaybackRate: (rate: number) => void;
  theme: string;
  wipeColor: string;
  lyricFormat: string;
  onChangeTheme: (theme: string) => void;
  onChangeWipeColor: (color: string) => void;
  onChangeLyricFormat: (format: string) => void;
}

export const KaraokePlayer: React.FC<KaraokePlayerProps> = ({
  lines,
  currentTime,
  duration,
  isPlaying,
  onTogglePlay,
  onSeek,
  playbackRate,
  onChangePlaybackRate,
  theme,
  wipeColor,
  lyricFormat,
  onChangeTheme,
  onChangeWipeColor,
  onChangeLyricFormat,
}) => {
  // Determine active line index (switch crisply at nextLine.startTime without +0.5s overlap lag)
  const activeLineIndex = useMemo(() => {
    if (lines.length === 0) return -1;

    // 1. Direct match inside active singing window (or tiny <=0.35s seam before next line)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const next = lines[i + 1];
      const gapToNext = next ? next.startTime - line.endTime : Infinity;
      const effectiveEnd = next
        ? gapToNext <= 0.35
          ? next.startTime
          : line.endTime
        : line.endTime + 0.5;
      if (currentTime >= line.startTime && currentTime < effectiveEnd) {
        return i;
      }
    }

    // 2. Gap / lead-in window: switch to upcoming line once inside its lead-in (never hold prev past next lead-in)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const prev = i > 0 ? lines[i - 1] : null;
      const gapFromPrev = prev ? Math.max(0, line.startTime - prev.endTime) : Infinity;
      const leadWindow = Math.min(
        line.leadInDuration || 1.8,
        prev ? Math.max(0.15, gapFromPrev * 0.75) : line.leadInDuration || 1.8
      );
      const leadStart = Math.max(prev ? prev.endTime + 0.05 : 0, line.startTime - leadWindow);
      if (currentTime >= leadStart && currentTime < line.startTime) {
        return i;
      }
      // Brief tail hold only if there is an instrumental gap after this line and before next lead-in
      const next = lines[i + 1];
      if (currentTime >= line.endTime && (!next || currentTime < next.startTime)) {
        const tailHoldEnd = next
          ? Math.min(line.endTime + 0.35, next.startTime - 0.15)
          : line.endTime + 0.5;
        if (currentTime < tailHoldEnd) {
          return i;
        }
      }
    }

    // Fallback: closest future line or last passed line
    const nextIdx = lines.findIndex((l) => l.startTime > currentTime);
    if (nextIdx > 0) return nextIdx - 1;
    if (nextIdx === 0) return 0;
    return lines.length - 1;
  }, [lines, currentTime]);

  const activeLine = lines[activeLineIndex] || null;
  const nextLine = lines[activeLineIndex + 1] || null;

  // Lead-in countdown status
  const leadInStatus = useMemo(() => {
    if (!activeLine) return null;
    const leadStart = activeLine.startTime - (activeLine.leadInDuration || 1.8);
    if (currentTime >= leadStart && currentTime < activeLine.startTime) {
      const remaining = activeLine.startTime - currentTime;
      const totalLead = activeLine.leadInDuration || 1.8;
      const step = Math.min(3, Math.ceil((remaining / totalLead) * 3));
      return { active: true, count: step };
    }
    return null;
  }, [activeLine, currentTime]);

  const getWipeGradients = () => {
    switch (wipeColor) {
      case 'cyan':
        return { active: '#06b6d4', glow: 'rgba(6, 182, 212, 0.5)' };
      case 'gold':
        return { active: '#f59e0b', glow: 'rgba(245, 158, 11, 0.5)' };
      case 'green':
        return { active: '#10b981', glow: 'rgba(16, 185, 129, 0.5)' };
      case 'purple':
        return { active: '#a855f7', glow: 'rgba(168, 85, 247, 0.5)' };
      case 'pink':
      default:
        return { active: '#ec4899', glow: 'rgba(236, 72, 153, 0.5)' };
    }
  };

  const { active: wipeHex, glow: wipeGlow } = getWipeGradients();

  const getThemeClass = () => {
    switch (theme) {
      case 'sakura':
        return 'from-zinc-950 via-pink-950/30 to-zinc-950 border-pink-900/40 shadow-pink-500/10';
      case 'neon':
        return 'from-black via-zinc-900 to-black border-cyan-800/40 shadow-cyan-500/10';
      case 'midnight':
        return 'from-slate-950 via-indigo-950/40 to-slate-950 border-indigo-900/40 shadow-indigo-500/10';
      case 'sunset':
        return 'from-zinc-950 via-orange-950/30 to-zinc-950 border-amber-900/40 shadow-amber-500/10';
      case 'minimal':
        return 'from-zinc-900 to-zinc-950 border-zinc-800 shadow-none';
      case 'cyber':
      default:
        return 'from-zinc-950 via-slate-900 to-zinc-950 border-pink-900/30 shadow-pink-500/10';
    }
  };

  // Calculate wipe progress for a word
  const getWordProgress = (word: KaraokeWord) => {
    if (currentTime < word.startTime) return 0;
    if (currentTime >= word.endTime) return 100;
    const dur = word.endTime - word.startTime;
    if (dur <= 0) return 100;
    return Math.min(100, Math.max(0, ((currentTime - word.startTime) / dur) * 100));
  };

  const isNihongoActive = lyricFormat === 'nihongo' || lyricFormat === 'japanese';

  return (
    <div className={`relative rounded-2xl border bg-gradient-to-b ${getThemeClass()} p-6 shadow-2xl overflow-hidden transition-all duration-500`}>
      {/* Decorative ambient lights */}
      <div
        className="absolute -top-24 -left-24 w-72 h-72 rounded-full blur-3xl pointer-events-none opacity-20 transition-all duration-700"
        style={{ backgroundColor: wipeHex }}
      />
      <div
        className="absolute -bottom-24 -right-24 w-72 h-72 rounded-full blur-3xl pointer-events-none opacity-20 transition-all duration-700"
        style={{ backgroundColor: wipeHex }}
      />

      {/* Top Bar inside Player */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6 relative z-10 border-b border-zinc-800/60 pb-3">
        <div className="flex items-center gap-2">
          <span className="flex h-2.5 w-2.5 rounded-full bg-emerald-500 animate-pulse" />
          <span className="text-xs font-semibold tracking-wider uppercase text-zinc-300 font-mono">
            Karaoke Stage Preview
          </span>
          {activeLine && (
            <span className="text-xs text-zinc-400 bg-zinc-800/80 px-2 py-0.5 rounded-md font-mono">
              Line {activeLineIndex + 1} / {lines.length}
            </span>
          )}
        </div>

        {/* Customization controls */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Format Toggle */}
          <div className="flex items-center bg-zinc-900/90 border border-zinc-800 rounded-lg p-0.5">
            {[
              { id: 'romaji', label: 'Romaji' },
              { id: 'nihongo', label: 'Japanese' },
              { id: 'both', label: 'Both' },
            ].map(({ id, label }) => {
              const isActive = lyricFormat === id || (id === 'nihongo' && lyricFormat === 'japanese');
              return (
                <button
                  key={id}
                  onClick={() => onChangeLyricFormat(id)}
                  className={`px-2.5 py-1 rounded font-medium transition-all ${
                    isActive
                      ? 'bg-zinc-800 text-white shadow-sm'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {/* Wipe Color selector */}
          <div className="flex items-center gap-1.5 bg-zinc-900/90 border border-zinc-800 rounded-lg px-2 py-1">
            <span className="text-zinc-400 text-[11px] mr-1">Wipe:</span>
            {[
              { id: 'pink', color: '#ec4899' },
              { id: 'cyan', color: '#06b6d4' },
              { id: 'gold', color: '#f59e0b' },
              { id: 'green', color: '#10b981' },
              { id: 'purple', color: '#a855f7' },
            ].map((c) => (
              <button
                key={c.id}
                onClick={() => onChangeWipeColor(c.id)}
                className={`w-4 h-4 rounded-full transition-transform ${
                  wipeColor === c.id ? 'scale-125 ring-2 ring-white/60' : 'opacity-70 hover:opacity-100'
                }`}
                style={{ backgroundColor: c.color }}
                title={`Wipe: ${c.id}`}
              />
            ))}
          </div>

          {/* Theme selector */}
          <select
            value={theme}
            onChange={(e) => onChangeTheme(e.target.value)}
            className="bg-zinc-900/90 text-zinc-300 border border-zinc-800 rounded-lg px-2.5 py-1 text-xs focus:outline-none focus:border-zinc-700 capitalize"
          >
            <option value="cyber">Theme: Cyber</option>
            <option value="neon">Theme: Neon</option>
            <option value="sakura">Theme: Sakura</option>
            <option value="midnight">Theme: Midnight</option>
            <option value="sunset">Theme: Sunset</option>
            <option value="minimal">Theme: Minimal</option>
          </select>
        </div>
      </div>

      {/* Main Karaoke Screen Stage */}
      <div className="min-h-[220px] flex flex-col justify-center items-center text-center px-4 py-8 relative z-10 select-none">
        {/* Count-in Lead-in visual */}
        {leadInStatus?.active && (
          <div className="mb-4 flex items-center gap-2 px-3 py-1 bg-zinc-900/80 border border-zinc-700/80 rounded-full animate-pulse shadow-lg">
            <span className="text-[11px] font-mono text-zinc-400 uppercase tracking-widest">Get Ready</span>
            <div className="flex gap-1.5">
              {[1, 2, 3].map((dot) => (
                <span
                  key={dot}
                  className={`w-2.5 h-2.5 rounded-full transition-all duration-200 ${
                    dot <= (4 - leadInStatus.count)
                      ? 'scale-110'
                      : 'opacity-30'
                  }`}
                  style={{ backgroundColor: wipeHex }}
                />
              ))}
            </div>
          </div>
        )}

        {/* Active Line Display */}
        {activeLine ? (
          <div className="space-y-4 max-w-4xl w-full">
            {/* Japanese Text with Furigana Ruby */}
            {activeLine.japaneseText && (
              <div className="text-xl sm:text-2xl font-bold tracking-wide text-zinc-300 font-['Noto_Sans_JP',sans-serif]">
                {activeLine.words.some((w) => w.japaneseText) ? (
                  <div className="flex flex-wrap justify-center items-end gap-x-2 gap-y-1">
                    {activeLine.words.map((w, i) => {
                      const prog = getWordProgress(w);
                      const isSung = prog > 0;
                      const jpWord = w.japaneseText || w.text;
                      const furi = sanitizeKanjiOnlyFurigana(jpWord, w.furigana || w.ruby);
                      const segments = buildKanjiRubySegments(jpWord, furi);
                      const wipeStyle: React.CSSProperties = {
                        background: isSung
                          ? `linear-gradient(90deg, ${wipeHex} ${prog}%, #94a3b8 ${prog}%)`
                          : '#94a3b8',
                        WebkitBackgroundClip: 'text',
                        WebkitTextFillColor: 'transparent',
                      };
                      return (
                        <span key={w.id || i} className="inline-flex items-end">
                          {segments.map((seg, sIdx) =>
                            seg.rt ? (
                              <ruby key={sIdx} className="inline-flex flex-col-reverse items-center justify-end">
                                <span
                                  className="text-xl sm:text-2xl font-semibold transition-colors duration-150"
                                  style={wipeStyle}
                                >
                                  {seg.text}
                                </span>
                                <rt className="text-[11px] text-pink-300 font-mono font-bold tracking-tight -mb-0.5 select-none leading-none">
                                  {seg.rt}
                                </rt>
                              </ruby>
                            ) : (
                              <span
                                key={sIdx}
                                className="text-xl sm:text-2xl font-semibold transition-colors duration-150"
                                style={wipeStyle}
                              >
                                {seg.text}
                              </span>
                            )
                          )}
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <KanjiRubyText
                    text={activeLine.japaneseText}
                    furigana={activeLine.furigana}
                    className="text-xl sm:text-2xl font-semibold text-zinc-300"
                    rtClassName="text-[11px] text-pink-300 font-mono font-bold tracking-tight -mb-0.5 select-none leading-none"
                  />
                )}
              </div>
            )}

            {/* Romaji Text with Real-time Karaoke Wipe Animation */}
            {(lyricFormat === 'romaji' || lyricFormat === 'both') && (
              <div className="text-2xl sm:text-4xl md:text-5xl font-extrabold tracking-tight flex flex-wrap justify-center items-center gap-x-3 gap-y-2 py-1">
                {activeLine.words.map((w, wIdx) => {
                  const prog = getWordProgress(w);
                  const isCurrent = currentTime >= w.startTime && currentTime <= w.endTime;
                  const isBracket = w.text.startsWith('[') && w.text.endsWith(']');

                  if (isBracket) {
                    return (
                      <span
                        key={w.id || wIdx}
                        className="text-sm sm:text-base font-semibold px-2 py-0.5 rounded-full bg-zinc-800/80 border border-zinc-700/60 text-zinc-300 font-mono shadow-sm"
                      >
                        {w.text}
                      </span>
                    );
                  }

                  return (
                    <span
                      key={w.id || wIdx}
                      onClick={() => onSeek(w.startTime)}
                      className={`relative cursor-pointer transition-all duration-100 ${
                        isCurrent ? 'scale-105 filter drop-shadow-[0_0_12px_' + wipeHex + ']' : ''
                      }`}
                      title={`Jump to: ${formatSeconds(w.startTime)} - ${formatSeconds(w.endTime)}`}
                    >
                      <span
                        style={{
                          background: `linear-gradient(90deg, ${wipeHex} ${prog}%, rgba(148, 163, 184, 0.45) ${prog}%)`,
                          WebkitBackgroundClip: 'text',
                          WebkitTextFillColor: 'transparent',
                        }}
                      >
                        {w.text || w.romanization}
                      </span>
                    </span>
                  );
                })}
              </div>
            )}

            {/* Translation Line */}
            {activeLine.translation && (
              <div className="text-xs sm:text-sm text-zinc-400 italic max-w-2xl mx-auto pt-1 font-medium">
                "{activeLine.translation}"
              </div>
            )}
          </div>
        ) : (
          <div className="text-zinc-500 italic text-sm">
            {duration > 0 ? '♪ Instrumental / Interlude ♪' : 'No lyrics loaded yet'}
          </div>
        )}

        {/* Next Line Preview */}
        {nextLine && (
          <div className="mt-8 pt-4 border-t border-zinc-800/40 w-full max-w-xl text-center opacity-60 hover:opacity-90 transition-opacity">
            <span className="text-[10px] uppercase font-mono tracking-widest text-zinc-500 block mb-1">
              Next Up
            </span>
            <p className="text-xs sm:text-sm text-zinc-400 font-medium truncate">
              {isNihongoActive && nextLine.japaneseText
                ? nextLine.japaneseText
                : nextLine.romanization || nextLine.text}
            </p>
          </div>
        )}
      </div>

      {/* Bottom Playback Controls */}
      <div className="mt-4 pt-4 border-t border-zinc-800/60 flex flex-wrap items-center justify-between gap-4 relative z-10">
        <div className="flex items-center gap-2">
          <button
            onClick={onTogglePlay}
            className="flex items-center justify-center w-11 h-11 rounded-full text-white font-bold transition-all transform active:scale-95 shadow-lg"
            style={{
              backgroundColor: wipeHex,
              boxShadow: `0 4px 20px ${wipeGlow}`,
            }}
          >
            {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 ml-0.5" />}
          </button>

          <button
            onClick={() => onSeek(0)}
            className="p-2.5 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/80 rounded-xl transition-all border border-transparent hover:border-zinc-700"
            title="Replay from beginning"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          {activeLine && (
            <button
              onClick={() => onSeek(activeLine.startTime)}
              className="px-2.5 py-1 text-xs text-zinc-300 hover:text-white bg-zinc-900 border border-zinc-800 hover:border-zinc-700 rounded-lg transition-all"
              title="Repeat current line"
            >
              Replay Line
            </button>
          )}
        </div>

        {/* Time Counter */}
        <div className="flex items-center gap-2 font-mono text-xs">
          <span className="text-zinc-100 font-bold bg-zinc-900/90 border border-zinc-800 px-2.5 py-1 rounded-md">
            {formatSeconds(currentTime)}
          </span>
          <span className="text-zinc-500">/</span>
          <span className="text-zinc-400 font-medium">
            {formatSeconds(duration)}
          </span>
        </div>

        {/* Speed / Rate control */}
        <div className="flex items-center gap-1.5 bg-zinc-900/80 border border-zinc-800 rounded-lg p-0.5 text-xs">
          <span className="text-zinc-500 text-[11px] px-1.5 font-mono">Speed:</span>
          {[0.5, 0.75, 1, 1.25].map((rate) => (
            <button
              key={rate}
              onClick={() => onChangePlaybackRate(rate)}
              className={`px-2 py-0.5 rounded font-mono transition-all ${
                playbackRate === rate
                  ? 'bg-zinc-800 text-white font-semibold'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {rate}x
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
