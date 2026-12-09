import React, { useRef, useEffect } from 'react';
import { KaraokeLine } from '../types/karaoke';
import { formatSeconds } from '../utils/audioHelpers';

interface AudioWaveformProps {
  peaks: number[];
  duration: number;
  currentTime: number;
  lines: KaraokeLine[];
  activeLineIndex: number;
  onSeek: (time: number) => void;
  wipeColor?: string;
}

export const AudioWaveform: React.FC<AudioWaveformProps> = ({
  peaks,
  duration,
  currentTime,
  lines,
  activeLineIndex,
  onSeek,
  wipeColor = 'pink',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const getWipeHex = () => {
    switch (wipeColor) {
      case 'cyan':
        return '#06b6d4';
      case 'gold':
        return '#f59e0b';
      case 'green':
        return '#10b981';
      case 'purple':
        return '#a855f7';
      case 'pink':
      default:
        return '#ec4899';
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;

    ctx.clearRect(0, 0, width, height);

    // Draw background grid lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 1;
    const secondStep = duration > 120 ? 10 : 5;
    for (let t = 0; t <= duration; t += secondStep) {
      const x = (t / (duration || 1)) * width;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }

    // Highlight active line range
    const activeLine = lines[activeLineIndex];
    if (activeLine && duration > 0) {
      const startX = (activeLine.startTime / duration) * width;
      const endX = (activeLine.endTime / duration) * width;
      ctx.fillStyle = `${getWipeHex()}20`;
      ctx.fillRect(startX, 0, Math.max(endX - startX, 2), height);

      ctx.strokeStyle = getWipeHex();
      ctx.lineWidth = 1.5;
      ctx.strokeRect(startX, 0, Math.max(endX - startX, 2), height);
    }

    // Draw all lines range bars at bottom
    if (duration > 0) {
      lines.forEach((l, idx) => {
        const sx = (l.startTime / duration) * width;
        const ex = (l.endTime / duration) * width;
        ctx.fillStyle = idx === activeLineIndex ? getWipeHex() : 'rgba(148, 163, 184, 0.4)';
        ctx.fillRect(sx, height - 6, Math.max(ex - sx, 3), 4);
      });
    }

    // Draw waveform bars
    const barCount = peaks.length;
    const barWidth = width / barCount;
    const midY = height / 2;

    peaks.forEach((peak, i) => {
      const x = i * barWidth;
      const barH = peak * (height * 0.7);
      const timeAtBar = (i / barCount) * duration;
      const isPlayed = timeAtBar <= currentTime;

      ctx.fillStyle = isPlayed ? getWipeHex() : 'rgba(100, 116, 139, 0.6)';
      ctx.fillRect(x, midY - barH / 2, Math.max(barWidth - 1, 1), barH);
    });

    // Draw playhead cursor
    if (duration > 0) {
      const cursorX = (currentTime / duration) * width;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cursorX, 0);
      ctx.lineTo(cursorX, height);
      ctx.stroke();

      // Top triangle
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(cursorX - 5, 0);
      ctx.lineTo(cursorX + 5, 0);
      ctx.lineTo(cursorX, 8);
      ctx.closePath();
      ctx.fill();
    }
  }, [peaks, duration, currentTime, lines, activeLineIndex, wipeColor]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!containerRef.current || duration <= 0) return;
    const rect = containerRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    onSeek(ratio * duration);
  };

  return (
    <div className="relative select-none group">
      <div className="flex items-center justify-between text-xs font-mono text-zinc-400 mb-1 px-1">
        <span className="text-zinc-200 font-semibold">{formatSeconds(currentTime)}</span>
        <span>{formatSeconds(duration)}</span>
      </div>
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        className="w-full h-20 bg-zinc-950/80 rounded-xl border border-zinc-800 hover:border-zinc-700 cursor-pointer overflow-hidden transition-all shadow-inner relative"
      >
        <canvas
          ref={canvasRef}
          width={800}
          height={80}
          className="w-full h-full block"
        />
      </div>
    </div>
  );
};
