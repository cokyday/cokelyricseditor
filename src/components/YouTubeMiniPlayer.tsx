import React, { useEffect, useImperativeHandle, useRef, forwardRef, useState } from 'react';
import { Youtube } from 'lucide-react';

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
    __ytApiPromise?: Promise<any>;
  }
}

function loadYouTubeIframeApi(): Promise<any> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.YT && window.YT.Player) {
    return Promise.resolve(window.YT);
  }
  if (window.__ytApiPromise) {
    return window.__ytApiPromise;
  }

  window.__ytApiPromise = new Promise((resolve) => {
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevCallback === 'function') {
        try {
          prevCallback();
        } catch {
          // ignore
        }
      }
      resolve(window.YT);
    };

    const existingScript = document.querySelector('script[src*="youtube.com/iframe_api"]');
    if (!existingScript) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      document.head.appendChild(tag);
    }

    // Safety poll in case API became ready before callback attached
    const checkInterval = window.setInterval(() => {
      if (window.YT && window.YT.Player) {
        window.clearInterval(checkInterval);
        resolve(window.YT);
      }
    }, 100);
  });

  return window.__ytApiPromise;
}

export interface YouTubeMiniPlayerHandle {
  play: () => void;
  pause: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getRawCurrentTime: () => number;
  getPlayerState: () => number;
  getDuration: () => number;
  setPlaybackRate: (rate: number) => void;
  mute: () => void;
  unMute: () => void;
  setVolume: (volume: number) => void;
}

interface YouTubeMiniPlayerProps {
  videoId: string;
  initialTime?: number;
  muted?: boolean;
  volume?: number;
  onReady?: (duration: number) => void;
  onTimeUpdate?: (time: number) => void;
  onPlayStateChange?: (playing: boolean) => void;
  onEnded?: () => void;
  onDurationChange?: (duration: number) => void;
  onError?: (errorCode: number) => void;
  className?: string;
}

export const YouTubeMiniPlayer = forwardRef<YouTubeMiniPlayerHandle, YouTubeMiniPlayerProps>(
  (
    {
      videoId,
      initialTime = 0,
      muted = false,
      volume = 100,
      onReady,
      onTimeUpdate,
      onPlayStateChange,
      onEnded,
      onDurationChange,
      onError,
      className = '',
    },
    ref
  ) => {
    const mountNodeRef = useRef<HTMLDivElement | null>(null);
    const playerRef = useRef<any>(null);
    const isReadyRef = useRef<boolean>(false);
    const isPlayingRef = useRef<boolean>(false);
    const rafRef = useRef<number | null>(null);
    const lastReportedTimeRef = useRef<number>(initialTime);
    const pendingRateRef = useRef<number>(1);
    const pendingPlayRef = useRef<boolean>(false);
    const pendingSeekRef = useRef<number | null>(initialTime > 0 ? initialTime : null);
    const guardStateUntilRef = useRef<number>(0);
    const knownDurationRef = useRef<number>(0);
    const seekPendingTargetRef = useRef<number | null>(null);
    const preSeekTimeRef = useRef<number>(0);
    const seekHoldUntilRef = useRef<number>(0);
    const seekAutoPausedUntilRef = useRef<number>(0);
    const pendingMutedRef = useRef<boolean>(muted);
    pendingMutedRef.current = muted;
    const pendingVolumeRef = useRef<number>(Math.max(0, Math.min(100, Math.round(volume))));
    pendingVolumeRef.current = Math.max(0, Math.min(100, Math.round(volume)));
    const [isApiReady, setIsApiReady] = useState(false);
    const [embedErrorCode, setEmbedErrorCode] = useState<number | null>(null);

    const onReadyRef = useRef(onReady);
    const onTimeUpdateRef = useRef(onTimeUpdate);
    const onPlayStateChangeRef = useRef(onPlayStateChange);
    const onEndedRef = useRef(onEnded);
    const onDurationChangeRef = useRef(onDurationChange);
    const onErrorRef = useRef(onError);

    onReadyRef.current = onReady;
    onTimeUpdateRef.current = onTimeUpdate;
    onPlayStateChangeRef.current = onPlayStateChange;
    onEndedRef.current = onEnded;
    onDurationChangeRef.current = onDurationChange;
    onErrorRef.current = onError;

    const stopRafLoop = () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };

    const resolveEffectiveTime = (rawCur: number): number => {
      const pendingTarget = seekPendingTargetRef.current;
      if (pendingTarget === null) return rawCur;

      const pre = preSeekTimeRef.current;
      const smallSeek = Math.abs(pendingTarget - pre) <= 0.12;
      const movedBack = pendingTarget < pre && rawCur <= pendingTarget + 0.35 && rawCur < pre - 0.05;
      const movedForward = pendingTarget > pre && rawCur >= pendingTarget - 0.35 && rawCur > pre + 0.05;
      const nearTargetAwayFromPre =
        Math.abs(rawCur - pendingTarget) <= 0.25 && Math.abs(rawCur - pre) > 0.08;

      if (smallSeek || movedBack || movedForward || nearTargetAwayFromPre || Date.now() > seekHoldUntilRef.current) {
        seekPendingTargetRef.current = null;
        return rawCur;
      }
      return pendingTarget;
    };

    const startRafLoop = () => {
      stopRafLoop();
      const tick = () => {
        const player = playerRef.current;
        if (player && isReadyRef.current && typeof player.getCurrentTime === 'function') {
          try {
            const rawCur = Number(player.getCurrentTime() || 0);
            if (!isNaN(rawCur)) {
              const effectiveCur = resolveEffectiveTime(rawCur);
              if (Math.abs(effectiveCur - lastReportedTimeRef.current) >= 0.03) {
                lastReportedTimeRef.current = effectiveCur;
                onTimeUpdateRef.current?.(effectiveCur);
              }
            }
            if (knownDurationRef.current <= 0) {
              const dur = Number(player.getDuration?.() || 0);
              if (dur > 0) {
                knownDurationRef.current = dur;
                onDurationChangeRef.current?.(dur);
              }
            }
          } catch {
            // ignore transient iframe read errors
          }
        }
        if (isPlayingRef.current) {
          rafRef.current = requestAnimationFrame(tick);
        }
      };
      rafRef.current = requestAnimationFrame(tick);
    };

    useImperativeHandle(ref, () => ({
      play: () => {
        seekAutoPausedUntilRef.current = 0;
        guardStateUntilRef.current = Date.now() + 900;
        const player = playerRef.current;
        if (!player || !isReadyRef.current) {
          pendingPlayRef.current = true;
          return;
        }
        try {
          if (typeof player.setPlaybackRate === 'function') {
            player.setPlaybackRate(pendingRateRef.current);
          }
          player.playVideo();
          isPlayingRef.current = true;
          startRafLoop();
        } catch {
          // ignore
        }
      },
      pause: () => {
        seekAutoPausedUntilRef.current = Date.now() + 1200;
        guardStateUntilRef.current = Date.now() + 500;
        pendingPlayRef.current = false;
        isPlayingRef.current = false;
        stopRafLoop();
        const player = playerRef.current;
        if (player && isReadyRef.current && typeof player.pauseVideo === 'function') {
          try {
            player.pauseVideo();
          } catch {
            // ignore
          }
        }
      },
      seekTo: (seconds: number, allowSeekAhead: boolean = true) => {
        const target = Math.max(0, Number(seconds) || 0);
        const wasPlaying = isPlayingRef.current;
        guardStateUntilRef.current = Date.now() + 900;
        const player = playerRef.current;
        let currentRaw = lastReportedTimeRef.current;
        if (player && isReadyRef.current && typeof player.getCurrentTime === 'function') {
          try {
            const r = Number(player.getCurrentTime() || 0);
            if (!isNaN(r)) currentRaw = r;
          } catch {
            // ignore
          }
        }
        preSeekTimeRef.current = currentRaw;
        seekPendingTargetRef.current = target;
        seekHoldUntilRef.current = Date.now() + 2200;
        lastReportedTimeRef.current = target;
        if (!player || !isReadyRef.current || typeof player.seekTo !== 'function') {
          pendingSeekRef.current = target;
          return;
        }
        try {
          const pState =
            typeof player.getPlayerState === 'function' ? Number(player.getPlayerState()) : -1;
          if (!wasPlaying) {
            // YouTube API seekTo() automatically starts playback when unstarted/cued/paused; guard against it
            if ((pState === -1 || pState === 5) && target <= 0.15) {
              return;
            }
            seekAutoPausedUntilRef.current = Date.now() + 5000;
            player.seekTo(target, allowSeekAhead);
            if (typeof player.pauseVideo === 'function') {
              player.pauseVideo();
            }
            return;
          }
          player.seekTo(target, allowSeekAhead);
        } catch {
          // ignore
        }
      },
      getCurrentTime: () => {
        const player = playerRef.current;
        if (player && isReadyRef.current && typeof player.getCurrentTime === 'function') {
          try {
            const raw = Number(player.getCurrentTime() || 0);
            if (!isNaN(raw)) return resolveEffectiveTime(raw);
          } catch {
            return lastReportedTimeRef.current;
          }
        }
        return lastReportedTimeRef.current;
      },
      getRawCurrentTime: () => {
        const player = playerRef.current;
        if (player && isReadyRef.current && typeof player.getCurrentTime === 'function') {
          try {
            const raw = Number(player.getCurrentTime() || 0);
            if (!isNaN(raw)) return raw;
          } catch {
            return 0;
          }
        }
        return 0;
      },
      getPlayerState: () => {
        const player = playerRef.current;
        if (player && isReadyRef.current && typeof player.getPlayerState === 'function') {
          try {
            return Number(player.getPlayerState());
          } catch {
            return -1;
          }
        }
        return -1;
      },
      getDuration: () => {
        const player = playerRef.current;
        if (player && isReadyRef.current && typeof player.getDuration === 'function') {
          try {
            const d = Number(player.getDuration() || 0);
            if (d > 0) return d;
          } catch {
            // ignore
          }
        }
        return knownDurationRef.current;
      },
      setPlaybackRate: (rate: number) => {
        pendingRateRef.current = rate;
        const player = playerRef.current;
        if (player && isReadyRef.current && typeof player.setPlaybackRate === 'function') {
          try {
            player.setPlaybackRate(rate);
          } catch {
            // ignore
          }
        }
      },
      mute: () => {
        pendingMutedRef.current = true;
        const player = playerRef.current;
        if (player && isReadyRef.current && typeof player.mute === 'function') {
          try {
            player.mute();
          } catch {
            // ignore
          }
        }
      },
      unMute: () => {
        pendingMutedRef.current = false;
        const player = playerRef.current;
        if (player && isReadyRef.current && typeof player.unMute === 'function') {
          try {
            player.unMute();
            if (typeof player.setVolume === 'function') {
              player.setVolume(pendingVolumeRef.current);
            }
          } catch {
            // ignore
          }
        }
      },
      setVolume: (nextVol: number) => {
        const safeVol = Math.max(0, Math.min(100, Math.round(nextVol)));
        pendingVolumeRef.current = safeVol;
        const player = playerRef.current;
        if (player && isReadyRef.current && typeof player.setVolume === 'function') {
          try {
            player.setVolume(safeVol);
          } catch {
            // ignore
          }
        }
      },
    }));

    // Sync muted & volume props dynamically
    useEffect(() => {
      const safeVol = Math.max(0, Math.min(100, Math.round(volume)));
      pendingMutedRef.current = muted;
      pendingVolumeRef.current = safeVol;
      const player = playerRef.current;
      if (!player || !isReadyRef.current) return;
      try {
        if (typeof player.setVolume === 'function') {
          player.setVolume(safeVol);
        }
        if (muted && typeof player.mute === 'function') {
          player.mute();
        } else if (!muted && typeof player.unMute === 'function') {
          player.unMute();
          if (typeof player.setVolume === 'function') player.setVolume(safeVol);
        }
      } catch {
        // ignore
      }
    }, [muted, volume]);

    // Initialize YT.Player once per mount & swap videoId cleanly if it changes
    useEffect(() => {
      let cancelled = false;
      setEmbedErrorCode(null);
      if (!videoId) return;

      if (playerRef.current && isReadyRef.current && typeof playerRef.current.cueVideoById === 'function') {
        knownDurationRef.current = 0;
        lastReportedTimeRef.current = 0;
        isPlayingRef.current = false;
        stopRafLoop();
        try {
          if (pendingMutedRef.current && typeof playerRef.current.mute === 'function') {
            playerRef.current.mute();
          } else if (!pendingMutedRef.current && typeof playerRef.current.unMute === 'function') {
            playerRef.current.unMute();
            if (typeof playerRef.current.setVolume === 'function') {
              playerRef.current.setVolume(pendingVolumeRef.current);
            }
          }
          playerRef.current.cueVideoById({ videoId, startSeconds: pendingSeekRef.current || 0 });
        } catch {
          // ignore
        }
        return;
      }

      const initTimer = window.setTimeout(() => {
        if (cancelled) return;
        loadYouTubeIframeApi().then((YT) => {
          if (cancelled || !YT || !YT.Player || !mountNodeRef.current) return;

          // Clear any leftover children
          mountNodeRef.current.innerHTML = '';
          const targetEl = document.createElement('div');
          targetEl.className = 'w-full h-full';
          mountNodeRef.current.appendChild(targetEl);

        const disableCaptions = (p: any) => {
          if (!p) return;
          try {
            if (typeof p.setOption === 'function') {
              p.setOption('captions', 'track', {});
            }
            if (typeof p.unloadModule === 'function') {
              p.unloadModule('captions');
              p.unloadModule('cc');
            }
          } catch {
            // ignore if captions module is not active
          }
        };

        playerRef.current = new YT.Player(targetEl, {
          videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            playsinline: 1,
            controls: 1,
            modestbranding: 1,
            rel: 0,
            cc_load_policy: 0,
            iv_load_policy: 3,
            enablejsapi: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (event: any) => {
              if (cancelled) return;
              isReadyRef.current = true;
              setIsApiReady(true);
              disableCaptions(event.target);

              const dur = Number(event.target?.getDuration?.() || 0);
              if (dur > 0) {
                knownDurationRef.current = dur;
                onDurationChangeRef.current?.(dur);
              }
              onReadyRef.current?.(dur);

              if (typeof event.target?.setPlaybackRate === 'function') {
                event.target.setPlaybackRate(pendingRateRef.current);
              }
              if (pendingMutedRef.current && typeof event.target?.mute === 'function') {
                event.target.mute();
              } else if (!pendingMutedRef.current && typeof event.target?.unMute === 'function') {
                event.target.unMute();
                if (typeof event.target?.setVolume === 'function') {
                  event.target.setVolume(pendingVolumeRef.current);
                }
              }
              if (pendingSeekRef.current !== null && pendingSeekRef.current > 0.15) {
                try {
                  if (!pendingPlayRef.current) {
                    seekAutoPausedUntilRef.current = Date.now() + 2500;
                    event.target.seekTo(pendingSeekRef.current, true);
                    if (typeof event.target.pauseVideo === 'function') {
                      event.target.pauseVideo();
                    }
                  } else {
                    event.target.seekTo(pendingSeekRef.current, true);
                  }
                } catch {
                  // ignore
                }
              }
              pendingSeekRef.current = null;
              if (pendingPlayRef.current) {
                pendingPlayRef.current = false;
                seekAutoPausedUntilRef.current = 0;
                try {
                  event.target.playVideo();
                } catch {
                  // ignore
                }
              }
            },
            onApiChange: (event: any) => {
              if (cancelled) return;
              disableCaptions(event.target);
            },
            onError: (event: any) => {
              if (cancelled) return;
              const errCode = Number(event?.data || 0);
              setEmbedErrorCode(errCode);
              isPlayingRef.current = false;
              stopRafLoop();
              onErrorRef.current?.(errCode);
            },
            onStateChange: (event: any) => {
              if (cancelled) return;
              const state = event.data;
              const YTState = window.YT?.PlayerState;
              if (!YTState) return;

              if (state === YTState.PLAYING || state === YTState.CUED) {
                disableCaptions(event.target);
              }

              const dur = Number(event.target?.getDuration?.() || 0);
              if (dur > 0 && Math.abs(dur - knownDurationRef.current) > 0.5) {
                knownDurationRef.current = dur;
                onDurationChangeRef.current?.(dur);
              }

              const rawCur = Number(event.target?.getCurrentTime?.() || 0);
              const cur = !isNaN(rawCur) ? resolveEffectiveTime(rawCur) : rawCur;

              if (state === YTState.PLAYING) {
                // Cancel spurious YouTube autoplay triggered right after a paused seekTo/cue/pause
                if (!isPlayingRef.current && Date.now() <= seekAutoPausedUntilRef.current) {
                  try {
                    if (typeof event.target?.pauseVideo === 'function') {
                      event.target.pauseVideo();
                    }
                  } catch {
                    // ignore
                  }
                  return;
                }
                // Re-enforce mute/volume on playback start so YouTube doesn't stay muted or reset volume
                try {
                  if (pendingMutedRef.current && typeof event.target?.mute === 'function') {
                    event.target.mute();
                  } else if (!pendingMutedRef.current && typeof event.target?.unMute === 'function') {
                    event.target.unMute();
                    if (typeof event.target?.setVolume === 'function') {
                      event.target.setVolume(pendingVolumeRef.current);
                    }
                  }
                } catch {
                  // ignore
                }
                isPlayingRef.current = true;
                startRafLoop();
                if (Date.now() > guardStateUntilRef.current) {
                  onPlayStateChangeRef.current?.(true);
                  if (!isNaN(cur)) {
                    lastReportedTimeRef.current = cur;
                    onTimeUpdateRef.current?.(cur);
                  }
                } else {
                  guardStateUntilRef.current = 0;
                }
              } else if (state === YTState.PAUSED) {
                if (Date.now() > guardStateUntilRef.current) {
                  isPlayingRef.current = false;
                  stopRafLoop();
                  onPlayStateChangeRef.current?.(false);
                  if (!isNaN(cur)) {
                    lastReportedTimeRef.current = cur;
                    onTimeUpdateRef.current?.(cur);
                  }
                }
              } else if (state === YTState.ENDED) {
                if (Date.now() > guardStateUntilRef.current) {
                  isPlayingRef.current = false;
                  stopRafLoop();
                  onPlayStateChangeRef.current?.(false);
                  onEndedRef.current?.();
                }
              } else if (state === YTState.BUFFERING) {
                if (Date.now() > guardStateUntilRef.current && !isNaN(cur)) {
                  lastReportedTimeRef.current = cur;
                  onTimeUpdateRef.current?.(cur);
                }
              }
            },
          },
        });
        });
      }, 45);

      return () => {
        cancelled = true;
        window.clearTimeout(initTimer);
      };
    }, [videoId]);

    // Poll for video duration & scrub position while paused
    useEffect(() => {
      const interval = window.setInterval(() => {
        const player = playerRef.current;
        if (!player || !isReadyRef.current) return;
        try {
          if (knownDurationRef.current <= 0 && typeof player.getDuration === 'function') {
            const dur = Number(player.getDuration() || 0);
            if (dur > 0) {
              knownDurationRef.current = dur;
              onDurationChangeRef.current?.(dur);
            }
          }
          if (isPlayingRef.current || seekPendingTargetRef.current !== null || Date.now() <= guardStateUntilRef.current) return;
          const rawCur = Number(player.getCurrentTime?.() || 0);
          const cur = !isNaN(rawCur) ? resolveEffectiveTime(rawCur) : rawCur;
          if (!isNaN(cur) && Math.abs(cur - lastReportedTimeRef.current) > 0.4) {
            lastReportedTimeRef.current = cur;
            onTimeUpdateRef.current?.(cur);
          }
        } catch {
          // ignore
        }
      }, 250);
      return () => window.clearInterval(interval);
    }, []);

    // Cleanup YT.Player on unmount
    useEffect(() => {
      return () => {
        stopRafLoop();
        isPlayingRef.current = false;
        isReadyRef.current = false;
        if (playerRef.current && typeof playerRef.current.destroy === 'function') {
          try {
            playerRef.current.destroy();
          } catch {
            // ignore
          }
        }
        playerRef.current = null;
      };
    }, []);

    if (!videoId) return null;

    return (
      <div className={`relative overflow-hidden rounded-xl border border-zinc-800 bg-black shadow-lg ${className}`}>
        <div ref={mountNodeRef} className="w-full h-full" />
        {!isApiReady && embedErrorCode === null && (
          <div className="absolute inset-0 flex items-center justify-center bg-zinc-950/90 text-zinc-400 text-[11px] font-mono gap-1.5 pointer-events-none">
            <Youtube className="w-4 h-4 text-red-500 animate-pulse" />
            <span>Loading video...</span>
          </div>
        )}
        {embedErrorCode !== null && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-zinc-950/95 text-center p-2 pointer-events-none">
            <span className="text-[10px] font-bold text-red-400 leading-tight">
              {embedErrorCode === 101 || embedErrorCode === 150
                ? 'Embed blocked by owner'
                : 'Video unavailable'}
            </span>
            <span className="text-[9px] font-mono text-zinc-400 mt-0.5">
              Err {embedErrorCode} · Pick another
            </span>
          </div>
        )}
      </div>
    );
  }
);
