import React from 'react';
import {
  X,
  Clock,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';

export interface ExtractorCooldownStatus {
  active: boolean;
  extractor: string;
  skipped: boolean;
  justExhausted?: boolean;
  cooldownUntil: number;
  remainingSeconds: number;
  reason?: string;
  fallbackTarget: 'lrclib' | 'secondary-extractor' | 'wiki-or-ai' | 'none';
  freeLimit?: number;
  freeRemaining?: number;
  lastUpdatedAt?: number;
  secondaryCooldown?: {
    active: boolean;
    extractor: string;
    cooldownUntil: number;
    remainingSeconds: number;
    reason?: string;
  } | null;
  message: string;
}

export function formatExtractorCooldownRemaining(totalSeconds: number): string {
  const s = Math.max(1, Math.ceil(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return mins > 0 ? `${mins}m ${secs.toString().padStart(2, '0')}s` : `${secs}s`;
}

interface ExtractorStatusModalProps {
  isOpen: boolean;
  onClose: () => void;
  status: ExtractorCooldownStatus | null;
  nowMs: number;
  isRefreshing?: boolean;
  onRefresh?: () => void;
}

export const ExtractorStatusModal: React.FC<ExtractorStatusModalProps> = ({
  isOpen,
  onClose,
  status,
  nowMs,
  isRefreshing = false,
  onRefresh,
}) => {
  if (!isOpen) return null;

  const isCooldownActive = Boolean(status?.active && status.cooldownUntil > nowMs);
  const remainingSec = isCooldownActive && status ? Math.max(1, Math.ceil((status.cooldownUntil - nowMs) / 1000)) : 0;

  const hasQuotaNums =
    typeof status?.freeLimit === 'number' &&
    status.freeLimit > 0 &&
    typeof status?.freeRemaining === 'number';
  const freeRemaining = hasQuotaNums ? Math.max(0, status!.freeRemaining!) : null;
  const freeLimit = hasQuotaNums ? status!.freeLimit! : null;
  const quotaPercent =
    freeRemaining !== null && freeLimit !== null && freeLimit > 0
      ? Math.min(100, Math.max(0, Math.round((freeRemaining / freeLimit) * 100)))
      : null;

  const quotaBarColor =
    quotaPercent === null
      ? 'bg-zinc-600'
      : quotaPercent === 0
        ? 'bg-rose-500'
        : quotaPercent <= 30
          ? 'bg-amber-400'
          : 'bg-emerald-400';

  const isSecondaryOnCooldown = Boolean(
    status?.secondaryCooldown?.active && status.secondaryCooldown.cooldownUntil > nowMs
  );
  const secondaryRemSec =
    isSecondaryOnCooldown && status?.secondaryCooldown
      ? Math.max(1, Math.ceil((status.secondaryCooldown.cooldownUntil - nowMs) / 1000))
      : 0;

  const lastCheckedText =
    status?.lastUpdatedAt && status.lastUpdatedAt > 0
      ? new Date(status.lastUpdatedAt).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      : null;

  return (
    <div
      className="fixed inset-0 z-[80] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-[#101116] text-zinc-100 shadow-2xl shadow-black/80 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-zinc-800/90 flex items-center justify-between gap-3 bg-zinc-950/70">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center border shrink-0 ${
                isCooldownActive
                  ? 'bg-sky-500/15 border-sky-500/35 text-sky-400'
                  : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400'
              }`}
            >
              <Clock className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">
                No-AI Caption Extractor Status
              </h3>
              <p className="text-[11px] text-zinc-400 truncate">
                Real-time YouTube caption quota, cooldown timer & LRCLIB fallback
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onRefresh && (
              <button
                type="button"
                onClick={onRefresh}
                disabled={isRefreshing}
                title="Refresh extractor status"
                className="p-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-white transition cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              title="Close popup"
              className="p-1.5 rounded-lg border border-zinc-800 bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white transition cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-4 space-y-3.5 max-h-[75vh] overflow-y-auto">
          {/* Primary Extractor Card */}
          <div
            className={`p-3.5 rounded-xl border space-y-2.5 ${
              isCooldownActive
                ? 'bg-sky-950/30 border-sky-500/35'
                : 'bg-zinc-900/75 border-zinc-800'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-white">
                  Primary Extractor Machine
                </span>
              </div>
              {isCooldownActive ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-500/20 border border-sky-400/35 text-[10px] font-mono font-bold text-sky-200">
                  <Clock className="w-3 h-3" />
                  Cooldown: {formatExtractorCooldownRemaining(remainingSec)} left
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono font-bold text-emerald-300">
                  <CheckCircle2 className="w-3 h-3" />
                  Ready (No Cooldown)
                </span>
              )}
            </div>

            {/* Free Quota Meter */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-400 font-medium">Server IP Quota Remaining</span>
                {hasQuotaNums ? (
                  <span
                    className={`font-mono font-bold ${
                      freeRemaining === 0
                        ? 'text-rose-300'
                        : freeRemaining! <= 2
                          ? 'text-amber-300'
                          : 'text-emerald-300'
                    }`}
                  >
                    {freeRemaining}/{freeLimit} free left
                  </span>
                ) : (
                  <span className="font-mono text-zinc-400">
                    Not probed yet (typically 7 free/IP)
                  </span>
                )}
              </div>

              <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${quotaBarColor}`}
                  style={{ width: `${quotaPercent !== null ? quotaPercent : 100}%` }}
                />
              </div>
              <p className="text-[10px] text-zinc-500 leading-snug">
                Tracks this app server IP whenever live YouTube caption extraction runs. Spotify/LRCLIB matches and 30m cached results do not consume this quota.
              </p>
            </div>

            {/* Status / Message */}
            <div className="pt-1 border-t border-zinc-800/80 space-y-1 text-[11px]">
              <p className={isCooldownActive ? 'text-sky-200/95 leading-snug' : 'text-zinc-300 leading-snug'}>
                {status?.message ||
                  'No active cooldown — automatically starts a 15m countdown & switches to LRCLIB if YouTube caption extractor quota runs out.'}
              </p>
              {isCooldownActive && status?.reason && (
                <p className="text-[10px] font-mono text-sky-300/80">
                  Trigger reason: {status.reason}
                </p>
              )}
              {lastCheckedText && (
                <p className="text-[10px] font-mono text-zinc-500">
                  Last extractor update: {lastCheckedText}
                </p>
              )}
            </div>
          </div>

          {/* Backup Sources Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="p-3 rounded-xl border border-zinc-800 bg-zinc-900/55 space-y-1">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-bold text-zinc-200">
                  Backup Extractor
                </span>
                {isSecondaryOnCooldown ? (
                  <span className="px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-400/30 font-mono text-[10px] text-sky-200">
                    {formatExtractorCooldownRemaining(secondaryRemSec)} left
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 font-mono text-[10px] text-emerald-300">
                    Standby
                  </span>
                )}
              </div>
              <p className="text-[10px] text-zinc-400 leading-snug">
                Run when primary is unavailable or on cooldown.
              </p>
            </div>

            <div className="p-3 rounded-xl border border-zinc-800 bg-zinc-900/55 space-y-1">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-bold text-zinc-200">
                  LRCLIB Synced Fallback
                </span>
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 font-mono text-[10px] text-emerald-300">
                  Auto-Active
                </span>
              </div>
              <p className="text-[10px] text-zinc-400 leading-snug">
                Checked immediately during cooldown if a duration-matched synced LRC exists on lrclib.net.
              </p>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 border-t border-zinc-800/90 bg-zinc-950/70 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-bold text-white transition cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
