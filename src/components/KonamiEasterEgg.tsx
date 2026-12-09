import React, { useEffect, useRef, useState } from 'react';
import { Gamepad2, Heart, Sparkles, X } from 'lucide-react';

const EASTER_EGG_AUDIO_SRC = '/assets/aistudio/AudioTranscriberA__c227f615.mp3';

export type GamepadInputToken = 'up' | 'down' | 'left' | 'right' | 'b' | 'a' | 'select' | 'start';

const TARGET_SEQUENCES: GamepadInputToken[][] = [
  ['up', 'up', 'down', 'down', 'left', 'right', 'left', 'right', 'b', 'a', 'select', 'start'],
];

const MAX_SEQUENCE_LEN = Math.max(...TARGET_SEQUENCES.map((s) => s.length));
const SEQUENCE_TIMEOUT_MS = 8000;
const AXIS_TRIGGER_THRESHOLD = 0.55;
const AXIS_RELEASE_THRESHOLD = 0.25;

type ActivePadMap = Record<GamepadInputToken, boolean>;

const EMPTY_ACTIVE_MAP: ActivePadMap = {
  up: false,
  down: false,
  left: false,
  right: false,
  b: false,
  a: false,
  select: false,
  start: false,
};

// Lightweight shared bridge between physical gamepad listener, visual controller, and popup
const physicalStateListeners = new Set<(state: ActivePadMap) => void>();
const virtualPressListeners = new Set<(token: GamepadInputToken) => void>();

let currentPhysicalState: ActivePadMap = { ...EMPTY_ACTIVE_MAP };

function publishPhysicalState(next: ActivePadMap) {
  const changed = (Object.keys(EMPTY_ACTIVE_MAP) as GamepadInputToken[]).some(
    (k) => currentPhysicalState[k] !== next[k]
  );
  if (!changed) return;
  currentPhysicalState = next;
  physicalStateListeners.forEach((cb) => cb(next));
}

function triggerVirtualInput(token: GamepadInputToken) {
  virtualPressListeners.forEach((cb) => cb(token));
}

interface PadPrevState extends ActivePadMap {
  dismissBtn: boolean;
}

function readUniversalGamepadState(pad: Gamepad, prev: PadPrevState): PadPrevState {
  const btns = pad.buttons || [];
  const axes = pad.axes || [];
  const idLower = (pad.id || '').toLowerCase();
  const isStandard = pad.mapping === 'standard';

  const isXboxLike = /xbox|xinput|360|x-box|microsoft|045e/.test(idLower);
  const isNintendoLike = /nintendo|pro controller|joy-con|switch|057e/.test(idLower);
  const isPlayStationLike = /sony|dualshock|dualsense|wireless controller|playstation|054c/.test(idLower);
  const isMacPlatform =
    typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent || '');

  const isBtnDown = (idx: number): boolean => {
    const b = btns[idx];
    return Boolean(b && (b.pressed || b.value > 0.5));
  };

  // 1. Left Analog Stick (axes[0], axes[1]) with hysteresis & cardinal dominance guard
  const axisX = axes[0] ?? 0;
  const axisY = axes[1] ?? 0;
  const absX = Math.abs(axisX);
  const absY = Math.abs(axisY);

  const stickUp =
    prev.up
      ? axisY < -AXIS_RELEASE_THRESHOLD
      : axisY < -AXIS_TRIGGER_THRESHOLD && absY >= absX * 1.1;
  const stickDown =
    prev.down
      ? axisY > AXIS_RELEASE_THRESHOLD
      : axisY > AXIS_TRIGGER_THRESHOLD && absY >= absX * 1.1;
  const stickLeft =
    prev.left
      ? axisX < -AXIS_RELEASE_THRESHOLD
      : axisX < -AXIS_TRIGGER_THRESHOLD && absX >= absY * 1.1;
  const stickRight =
    prev.right
      ? axisX > AXIS_RELEASE_THRESHOLD
      : axisX > AXIS_TRIGGER_THRESHOLD && absX >= absY * 1.1;

  // 2. Linux / non-standard D-Pad axes[6] & axes[7] (Xbox 360 xpad / Switch USB)
  const dpadAxisX = !isStandard && axes.length >= 8 ? (axes[6] ?? 0) : 0;
  const dpadAxisY = !isStandard && axes.length >= 8 ? (axes[7] ?? 0) : 0;
  const axis6Left = dpadAxisX < -0.5;
  const axis6Right = dpadAxisX > 0.5;
  const axis7Up = dpadAxisY < -0.5;
  const axis7Down = dpadAxisY > 0.5;

  // 3. DirectInput POV Hat switch (axes[9], standard across Windows/Bluetooth Switch Pro, DS4, Xbox DirectInput)
  const hat = axes.length >= 10 && typeof axes[9] === 'number' ? axes[9] : null;
  const hatUp = hat !== null && Math.abs(hat - -1.0) <= 0.11;
  const hatRight = hat !== null && Math.abs(hat - -0.42857) <= 0.11;
  const hatDown = hat !== null && Math.abs(hat - 0.14286) <= 0.11;
  const hatLeft = hat !== null && Math.abs(hat - 0.71429) <= 0.11;

  // 4. D-Pad Buttons
  let dpadBtnUp = false;
  let dpadBtnDown = false;
  let dpadBtnLeft = false;
  let dpadBtnRight = false;

  if (isStandard) {
    dpadBtnUp = isBtnDown(12);
    dpadBtnDown = isBtnDown(13);
    dpadBtnLeft = isBtnDown(14);
    dpadBtnRight = isBtnDown(15);
  } else if (isXboxLike && isMacPlatform && btns.length === 15) {
    dpadBtnUp = isBtnDown(11);
    dpadBtnDown = isBtnDown(12);
    dpadBtnLeft = isBtnDown(13);
    dpadBtnRight = isBtnDown(14);
  } else if (isNintendoLike) {
    dpadBtnUp = false;
    dpadBtnDown = false;
    dpadBtnLeft = false;
    dpadBtnRight = false;
  } else {
    dpadBtnUp = isBtnDown(12);
    dpadBtnDown = isBtnDown(13);
    dpadBtnLeft = isBtnDown(14);
    dpadBtnRight = isBtnDown(15);
  }

  // 5. Face buttons B & A
  let curB = false;
  let curA = false;

  if (isNintendoLike) {
    curB = isBtnDown(0);
    curA = isBtnDown(1);
  } else if (isPlayStationLike && !isStandard) {
    curB = isBtnDown(2);
    curA = isBtnDown(1);
  } else {
    curB = isBtnDown(1);
    curA = isBtnDown(0);
  }

  // 6. Select & Start buttons
  let curSelect = false;
  let curStart = false;

  if (isStandard) {
    curSelect = isBtnDown(8);
    curStart = isBtnDown(9);
  } else if (isXboxLike) {
    if (isMacPlatform && btns.length === 15) {
      curSelect = isBtnDown(9) || isBtnDown(6);
      curStart = isBtnDown(8) || isBtnDown(7);
    } else {
      curSelect = isBtnDown(6) || isBtnDown(8);
      curStart = isBtnDown(7) || isBtnDown(9);
    }
  } else if (isNintendoLike || isPlayStationLike) {
    curSelect = isBtnDown(8);
    curStart = isBtnDown(9);
  } else {
    curSelect = isBtnDown(8) || isBtnDown(10) || isBtnDown(6);
    curStart = isBtnDown(9) || isBtnDown(11) || isBtnDown(7);
  }

  const curUp = dpadBtnUp || stickUp || axis7Up || hatUp;
  const curDown = dpadBtnDown || stickDown || axis7Down || hatDown;
  const curLeft = dpadBtnLeft || stickLeft || axis6Left || hatLeft;
  const curRight = dpadBtnRight || stickRight || axis6Right || hatRight;
  const curDismiss = isBtnDown(0) || isBtnDown(1);

  return {
    up: curUp,
    down: curDown,
    left: curLeft,
    right: curRight,
    b: curB,
    a: curA,
    select: curSelect,
    start: curStart,
    dismissBtn: curDismiss,
  };
}

export const KonamiVisualController: React.FC = () => {
  const [physicalActive, setPhysicalActive] = useState<ActivePadMap>(currentPhysicalState);
  const [clickedActive, setClickedActive] = useState<GamepadInputToken | null>(null);
  const clickFlashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    physicalStateListeners.add(setPhysicalActive);
    return () => {
      physicalStateListeners.delete(setPhysicalActive);
      if (clickFlashTimerRef.current) window.clearTimeout(clickFlashTimerRef.current);
    };
  }, []);

  const handlePress = (token: GamepadInputToken) => {
    triggerVirtualInput(token);
    setClickedActive(token);
    if (clickFlashTimerRef.current) window.clearTimeout(clickFlashTimerRef.current);
    clickFlashTimerRef.current = window.setTimeout(() => {
      setClickedActive(null);
    }, 160);
  };

  const isPressed = (token: GamepadInputToken) =>
    Boolean(physicalActive[token] || clickedActive === token);

  const dpadBtnClass = (token: GamepadInputToken) =>
    `w-6 h-6 flex items-center justify-center rounded-md text-[10px] font-black transition-all cursor-pointer select-none border ${
      isPressed(token)
        ? 'bg-rose-500 text-white border-rose-300 shadow-md shadow-rose-500/50 scale-90'
        : 'bg-zinc-800/95 hover:bg-zinc-700 text-zinc-300 border-zinc-700/80 active:scale-90'
    }`;

  return (
    <div className="mt-3 flex flex-col items-center justify-center">
      <div
        className="w-full max-w-[300px] px-4 py-3 rounded-[26px] bg-gradient-to-b from-zinc-900 via-zinc-950 to-black border border-zinc-800/90 shadow-lg shadow-black/60 flex items-center justify-between gap-2.5 select-none"
        aria-label="Interactive Retro Controller"
      >
        {/* Left: D-Pad Cross */}
        <div className="grid grid-cols-3 grid-rows-3 gap-0.5 shrink-0">
          <div />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handlePress('up')}
            className={dpadBtnClass('up')}
            title="Up (Atas)"
            aria-label="Up"
          >
            ▲
          </button>
          <div />

          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handlePress('left')}
            className={dpadBtnClass('left')}
            title="Left (Kiri)"
            aria-label="Left"
          >
            ◀
          </button>
          <div className="w-6 h-6 rounded-sm bg-zinc-900 border border-zinc-800/80 flex items-center justify-center">
            <div className="w-2 h-2 rounded-full bg-zinc-700/80" />
          </div>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handlePress('right')}
            className={dpadBtnClass('right')}
            title="Right (Kanan)"
            aria-label="Right"
          >
            ▶
          </button>

          <div />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handlePress('down')}
            className={dpadBtnClass('down')}
            title="Down (Bawah)"
            aria-label="Down"
          >
            ▼
          </button>
          <div />
        </div>

        {/* Center: Select & Start */}
        <div className="flex flex-col items-center justify-center gap-1.5 px-1">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handlePress('select')}
              className={`px-2 py-1 rounded-full text-[8px] font-mono font-extrabold tracking-wider uppercase border transition-all cursor-pointer select-none ${
                isPressed('select')
                  ? 'bg-rose-500 text-white border-rose-300 shadow-md shadow-rose-500/50 scale-90'
                  : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border-zinc-700 active:scale-90'
              }`}
              title="Select / Back (-)"
            >
              Select
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => handlePress('start')}
              className={`px-2 py-1 rounded-full text-[8px] font-mono font-extrabold tracking-wider uppercase border transition-all cursor-pointer select-none ${
                isPressed('start')
                  ? 'bg-rose-500 text-white border-rose-300 shadow-md shadow-rose-500/50 scale-90'
                  : 'bg-zinc-800 hover:bg-zinc-700 text-zinc-300 border-zinc-700 active:scale-90'
              }`}
              title="Start / Menu (+)"
            >
              Start
            </button>
          </div>
        </div>

        {/* Right: B & A Face Buttons */}
        <div className="flex items-center gap-2 shrink-0 pr-0.5">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handlePress('b')}
            className={`w-8 h-8 rounded-full text-xs font-black border transition-all cursor-pointer select-none translate-y-1.5 ${
              isPressed('b')
                ? 'bg-rose-500 text-white border-rose-300 shadow-lg shadow-rose-500/60 scale-90'
                : 'bg-rose-950/85 hover:bg-rose-800 text-rose-200 border-rose-500/50 active:scale-90'
            }`}
            title="Button B"
            aria-label="Button B"
          >
            B
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => handlePress('a')}
            className={`w-8 h-8 rounded-full text-xs font-black border transition-all cursor-pointer select-none -translate-y-1.5 ${
              isPressed('a')
                ? 'bg-pink-500 text-white border-pink-300 shadow-lg shadow-pink-500/60 scale-90'
                : 'bg-pink-950/85 hover:bg-pink-800 text-pink-200 border-pink-500/50 active:scale-90'
            }`}
            title="Button A"
            aria-label="Button A"
          >
            A
          </button>
        </div>
      </div>
    </div>
  );
};

interface FloatingHeartParticle {
  x: number;
  y: number;
  size: number;
  speedY: number;
  speedX: number;
  swayAmp: number;
  swayFreq: number;
  tiltAmp: number;
  tiltFreq: number;
  phase: number;
  alpha: number;
  hollow: boolean;
  color: string;
  glowColor: string;
  strokeWidth: number;
}

interface AmbientDustParticle {
  x: number;
  y: number;
  r: number;
  speedY: number;
  speedX: number;
  phase: number;
  alpha: number;
}

function drawHeartPath(ctx: CanvasRenderingContext2D, size: number) {
  const s = size;
  ctx.beginPath();
  ctx.moveTo(0, s * 0.32);
  ctx.bezierCurveTo(-s * 0.08, -s * 0.22, -s * 0.95, -s * 0.2, -s * 0.95, s * 0.34);
  ctx.bezierCurveTo(-s * 0.95, s * 0.78, -s * 0.34, s * 1.05, 0, s * 1.32);
  ctx.bezierCurveTo(s * 0.34, s * 1.05, s * 0.95, s * 0.78, s * 0.95, s * 0.34);
  ctx.bezierCurveTo(s * 0.95, -s * 0.2, s * 0.08, -s * 0.22, 0, s * 0.32);
  ctx.closePath();
}

const PlayStationLoveCanvas: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const palette = [
      { fill: 'rgba(251, 113, 133, 1)', glow: 'rgba(244, 63, 94, 0.55)' }, // rose-400
      { fill: 'rgba(244, 114, 182, 1)', glow: 'rgba(236, 72, 153, 0.55)' }, // pink-400
      { fill: 'rgba(253, 164, 175, 1)', glow: 'rgba(251, 113, 133, 0.45)' }, // rose-300
      { fill: 'rgba(249, 168, 212, 1)', glow: 'rgba(244, 114, 182, 0.45)' }, // pink-300
      { fill: 'rgba(232, 121, 249, 1)', glow: 'rgba(192, 132, 252, 0.42)' }, // fuchsia/violet accent
      { fill: 'rgba(255, 228, 230, 1)', glow: 'rgba(253, 164, 175, 0.4)' }, // warm white-rose
    ];

    const heartCount = 46;
    const hearts: FloatingHeartParticle[] = Array.from({ length: heartCount }, (_, i) => {
      const depth = 0.35 + ((i * 17) % 65) / 100; // 0.35..1.0
      const c = palette[i % palette.length];
      return {
        x: Math.random() * width,
        y: Math.random() * (height + 120) - 60,
        size: 5 + depth * 12 + Math.random() * 4,
        speedY: (11 + depth * 20) * (0.85 + Math.random() * 0.3),
        speedX: (Math.random() - 0.35) * 10 * depth,
        swayAmp: 14 + Math.random() * 26,
        swayFreq: 0.45 + Math.random() * 0.55,
        tiltAmp: 0.14 + Math.random() * 0.22,
        tiltFreq: 0.5 + Math.random() * 0.5,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.22 + depth * 0.48,
        hollow: i % 2 === 1,
        color: c.fill,
        glowColor: c.glow,
        strokeWidth: 1.2 + depth * 1.15,
      };
    });

    const dust: AmbientDustParticle[] = Array.from({ length: 24 }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 1 + Math.random() * 2.2,
      speedY: 7 + Math.random() * 14,
      speedX: (Math.random() - 0.5) * 8,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.15 + Math.random() * 0.35,
    }));

    const startTime = performance.now();
    let lastTime = startTime;

    const drawRibbonWave = (
      tSec: number,
      baseYRatio: number,
      amp: number,
      freq: number,
      phase: number,
      thickness: number,
      colorTop: string,
      colorBottom: string
    ) => {
      const grad = ctx.createLinearGradient(0, height * baseYRatio - thickness, width, height * baseYRatio + thickness);
      grad.addColorStop(0, colorTop);
      grad.addColorStop(0.5, colorBottom);
      grad.addColorStop(1, colorTop);

      ctx.save();
      ctx.beginPath();
      const step = Math.max(24, Math.floor(width / 28));
      for (let x = -step; x <= width + step; x += step) {
        const normX = x / Math.max(1, width);
        const y =
          height * baseYRatio +
          Math.sin(normX * freq + tSec * 0.55 + phase) * amp +
          Math.cos(normX * (freq * 0.6) - tSec * 0.35 + phase) * (amp * 0.45);
        if (x === -step) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.lineTo(width + step, height + 40);
      ctx.lineTo(-step, height + 40);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
    };

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      const tSec = (now - startTime) / 1000;

      ctx.clearRect(0, 0, width, height);

      // 1. PlayStation-style slow cosmic ambient gradient glow
      const ambient = ctx.createRadialGradient(
        width * (0.5 + Math.sin(tSec * 0.25) * 0.08),
        height * (0.48 + Math.cos(tSec * 0.2) * 0.06),
        20,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.72
      );
      ambient.addColorStop(0, 'rgba(225, 29, 72, 0.16)');
      ambient.addColorStop(0.45, 'rgba(190, 24, 93, 0.08)');
      ambient.addColorStop(0.8, 'rgba(59, 7, 100, 0.07)');
      ambient.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = ambient;
      ctx.fillRect(0, 0, width, height);

      // 2. Iconic PlayStation-style flowing silk ribbon waves
      drawRibbonWave(
        tSec,
        0.58,
        height * 0.065,
        3.2,
        0.4,
        height * 0.22,
        'rgba(244, 63, 94, 0.045)',
        'rgba(236, 72, 153, 0.09)'
      );
      drawRibbonWave(
        tSec,
        0.66,
        height * 0.05,
        2.5,
        2.1,
        height * 0.18,
        'rgba(168, 85, 247, 0.035)',
        'rgba(244, 114, 182, 0.07)'
      );
      drawRibbonWave(
        tSec,
        0.74,
        height * 0.04,
        3.8,
        4.0,
        height * 0.14,
        'rgba(251, 113, 133, 0.03)',
        'rgba(255, 228, 230, 0.045)'
      );

      // 3. Soft shimmering PlayStation bokeh dust particles
      for (const d of dust) {
        d.y -= d.speedY * dt;
        d.x += (d.speedX + Math.sin(tSec * 0.6 + d.phase) * 6) * dt;
        if (d.y < -15) {
          d.y = height + 15;
          d.x = Math.random() * width;
        }
        if (d.x < -15) d.x = width + 15;
        if (d.x > width + 15) d.x = -15;

        const shimmer = 0.55 + 0.45 * Math.sin(tSec * 1.6 + d.phase);
        ctx.save();
        ctx.globalAlpha = d.alpha * shimmer;
        ctx.fillStyle = '#ffe4e6';
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 4. Gently drifting Solid Hearts ("love love") and Hollow Hearts ("hollow love")
      for (const h of hearts) {
        h.y -= h.speedY * dt;
        h.x += h.speedX * dt;

        // Seamless infinite vertical wrap
        const margin = h.size * 2.5 + 24;
        if (h.y < -margin) {
          h.y = height + margin;
          h.x = Math.random() * width;
        }
        if (h.x < -margin) h.x = width + margin;
        if (h.x > width + margin) h.x = -margin;

        const swayX = Math.sin(tSec * h.swayFreq + h.phase) * h.swayAmp;
        const tilt = Math.sin(tSec * h.tiltFreq + h.phase) * h.tiltAmp;
        const breath = 0.94 + 0.08 * Math.sin(tSec * 1.1 + h.phase);

        // Smooth edge fade envelope so wrapping is completely invisible
        const yProgress = Math.max(0, Math.min(1, (h.y + margin) / (height + margin * 2)));
        const edgeFade = Math.min(1, yProgress * 4.5, (1 - yProgress) * 4.5);

        ctx.save();
        ctx.translate(h.x + swayX, h.y);
        ctx.rotate(tilt);
        ctx.scale(breath, breath);
        ctx.globalAlpha = h.alpha * edgeFade;
        ctx.shadowColor = h.glowColor;
        ctx.shadowBlur = h.hollow ? 12 : 14;

        drawHeartPath(ctx, h.size);

        if (h.hollow) {
          ctx.lineWidth = h.strokeWidth;
          ctx.strokeStyle = h.color;
          ctx.stroke();
        } else {
          ctx.fillStyle = h.color;
          ctx.fill();
        }
        ctx.restore();
      }

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);

    return () => {
      window.removeEventListener('resize', resize);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  return <canvas ref={canvasRef} className="fixed inset-0 pointer-events-none z-0" aria-hidden="true" />;
};

export const KonamiEasterEgg: React.FC = () => {
  const [isOpen, setIsOpen] = useState(false);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const historyRef = useRef<GamepadInputToken[]>([]);
  const lastInputTimeRef = useRef<number>(0);
  const openedAtRef = useRef<number>(0);
  const prevStateByPadRef = useRef<Map<number, PadPrevState>>(new Map());
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  // Preload the Easter Egg MP3 so playback starts instantaneously when unlocked
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const audio = new Audio(EASTER_EGG_AUDIO_SRC);
    audio.preload = 'auto';
    audio.loop = true;
    audio.volume = 0.85;
    audioElRef.current = audio;

    return () => {
      audio.pause();
      audio.src = '';
      if (audioElRef.current === audio) {
        audioElRef.current = null;
      }
    };
  }, []);

  // Play the uploaded track on loop while Easter Egg popup is open; stop & rewind on close
  useEffect(() => {
    const audio = audioElRef.current;
    if (!audio) return;

    if (!isOpen) {
      audio.pause();
      audio.currentTime = 0;
      return;
    }

    let isCancelled = false;
    audio.loop = true;
    audio.currentTime = 0;

    const tryPlay = () => {
      if (isCancelled || !isOpenRef.current) return;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // Wait for first pointer/key gesture if browser blocked autoplay before user click
        });
      }
    };

    tryPlay();

    const unlockOnGesture = () => {
      if (audio.paused && !isCancelled && isOpenRef.current) {
        tryPlay();
      }
    };
    window.addEventListener('pointerdown', unlockOnGesture, { passive: true });
    window.addEventListener('keydown', unlockOnGesture, { passive: true });

    return () => {
      isCancelled = true;
      window.removeEventListener('pointerdown', unlockOnGesture);
      window.removeEventListener('keydown', unlockOnGesture);
      audio.pause();
      audio.currentTime = 0;
    };
  }, [isOpen]);

  // Continuous maximum-intensity controller vibration loop until Easter Egg popup is closed
  useEffect(() => {
    if (!isOpen) return;
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return;

    let isCancelled = false;
    let loopInterval: number | null = null;

    const triggerPadPulse = (strongMagnitude: number, weakMagnitude: number, duration: number) => {
      if (isCancelled) return;
      let pads: (Gamepad | null)[] = [];
      try {
        pads = Array.from(navigator.getGamepads());
      } catch {
        return;
      }

      for (const pad of pads) {
        if (!pad || !pad.connected) continue;
        const anyPad = pad as unknown as {
          vibrationActuator?: {
            playEffect?: (
              type: string,
              params: { startDelay: number; duration: number; weakMagnitude: number; strongMagnitude: number }
            ) => Promise<string> | void;
            reset?: () => Promise<string> | void;
          };
          hapticActuators?: Array<{ pulse?: (value: number, duration: number) => Promise<boolean> | void }>;
        };

        try {
          if (anyPad.vibrationActuator && typeof anyPad.vibrationActuator.playEffect === 'function') {
            Promise.resolve(
              anyPad.vibrationActuator.playEffect('dual-rumble', {
                startDelay: 0,
                duration,
                weakMagnitude,
                strongMagnitude,
              })
            ).catch(() => {});
          } else if (Array.isArray(anyPad.hapticActuators) && anyPad.hapticActuators.length > 0) {
            const intensity = Math.max(strongMagnitude, weakMagnitude);
            for (const haptic of anyPad.hapticActuators) {
              if (haptic && typeof haptic.pulse === 'function') {
                Promise.resolve(haptic.pulse(intensity, duration)).catch(() => {});
              }
            }
          }
        } catch {
          // Ignore controllers/browsers without haptic feedback
        }
      }
    };

    const stopAllPadVibration = () => {
      let pads: (Gamepad | null)[] = [];
      try {
        pads = Array.from(navigator.getGamepads());
      } catch {
        return;
      }

      for (const pad of pads) {
        if (!pad || !pad.connected) continue;
        const anyPad = pad as unknown as {
          vibrationActuator?: {
            reset?: () => Promise<string> | void;
            playEffect?: (
              type: string,
              params: { startDelay: number; duration: number; weakMagnitude: number; strongMagnitude: number }
            ) => Promise<string> | void;
          };
          hapticActuators?: Array<{ pulse?: (value: number, duration: number) => Promise<boolean> | void }>;
        };

        try {
          if (anyPad.vibrationActuator) {
            if (typeof anyPad.vibrationActuator.reset === 'function') {
              Promise.resolve(anyPad.vibrationActuator.reset()).catch(() => {});
            } else if (typeof anyPad.vibrationActuator.playEffect === 'function') {
              Promise.resolve(
                anyPad.vibrationActuator.playEffect('dual-rumble', {
                  startDelay: 0,
                  duration: 0,
                  weakMagnitude: 0,
                  strongMagnitude: 0,
                })
              ).catch(() => {});
            }
          }
          if (Array.isArray(anyPad.hapticActuators)) {
            for (const haptic of anyPad.hapticActuators) {
              if (haptic && typeof haptic.pulse === 'function') {
                Promise.resolve(haptic.pulse(0, 0)).catch(() => {});
              }
            }
          }
        } catch {
          // Ignore cleanup errors
        }
      }
    };

    const runMaxRumbleCycle = () => {
      if (isCancelled) return;
      // Full-torque continuous dual-motor rumble (max strong + max weak)
      triggerPadPulse(1.0, 1.0, 1000);
    };

    runMaxRumbleCycle();
    loopInterval = window.setInterval(runMaxRumbleCycle, 800);

    return () => {
      isCancelled = true;
      if (loopInterval !== null) window.clearInterval(loopInterval);
      stopAllPadVibration();
    };
  }, [isOpen]);

  useEffect(() => {
    let rafId: number | null = null;
    let isDisposed = false;

    const triggerEasterEgg = () => {
      historyRef.current = [];
      openedAtRef.current = Date.now();
      setIsOpen(true);
    };

    let lastToken: GamepadInputToken | null = null;
    let lastTokenPadIndex: number | null = null;

    const pushToken = (token: GamepadInputToken, pad: Gamepad | null, padIndex: number) => {
      const now = Date.now();
      if (
        padIndex >= 0 &&
        lastToken === token &&
        lastTokenPadIndex !== null &&
        lastTokenPadIndex !== padIndex &&
        now - lastInputTimeRef.current < 45
      ) {
        return;
      }

      if (now - lastInputTimeRef.current > SEQUENCE_TIMEOUT_MS) {
        historyRef.current = [];
      }
      lastInputTimeRef.current = now;
      lastToken = token;
      lastTokenPadIndex = padIndex;

      const nextHistory = [...historyRef.current, token].slice(-MAX_SEQUENCE_LEN);
      historyRef.current = nextHistory;

      const matched = TARGET_SEQUENCES.some(
        (seq) =>
          nextHistory.length >= seq.length &&
          seq.every((expected, idx) => nextHistory[nextHistory.length - seq.length + idx] === expected)
      );

      if (matched) {
        lastToken = null;
        lastTokenPadIndex = null;
        triggerEasterEgg();
      }
    };

    const handleVirtualPress = (token: GamepadInputToken) => {
      if (isOpenRef.current) return;
      pushToken(token, null, -1);
    };
    virtualPressListeners.add(handleVirtualPress);

    const hasGamepadApi =
      typeof window !== 'undefined' && typeof navigator !== 'undefined' && Boolean(navigator.getGamepads);

    const scanFrame = () => {
      if (isDisposed || !hasGamepadApi) return;

      let pads: (Gamepad | null)[] = [];
      try {
        pads = Array.from(navigator.getGamepads());
      } catch {
        pads = [];
      }

      const aggregated: ActivePadMap = { ...EMPTY_ACTIVE_MAP };

      for (const pad of pads) {
        if (!pad || !pad.connected) continue;

        const prev = prevStateByPadRef.current.get(pad.index) || {
          ...EMPTY_ACTIVE_MAP,
          dismissBtn: false,
        };

        const cur = readUniversalGamepadState(pad, prev);

        (Object.keys(EMPTY_ACTIVE_MAP) as GamepadInputToken[]).forEach((k) => {
          if (cur[k]) aggregated[k] = true;
        });

        if (isOpenRef.current) {
          if (!prev.dismissBtn && cur.dismissBtn && Date.now() - openedAtRef.current > 250) {
            setIsOpen(false);
          }
        } else {
          if (!prev.up && cur.up) pushToken('up', pad, pad.index);
          else if (!prev.down && cur.down) pushToken('down', pad, pad.index);
          else if (!prev.left && cur.left) pushToken('left', pad, pad.index);
          else if (!prev.right && cur.right) pushToken('right', pad, pad.index);

          if (!prev.b && cur.b) pushToken('b', pad, pad.index);
          if (!prev.a && cur.a) pushToken('a', pad, pad.index);
          if (!prev.select && cur.select) pushToken('select', pad, pad.index);
          if (!prev.start && cur.start) pushToken('start', pad, pad.index);
        }

        prevStateByPadRef.current.set(pad.index, cur);
      }

      publishPhysicalState(aggregated);
    };

    const tick = () => {
      if (isDisposed) return;
      scanFrame();
      rafId = window.requestAnimationFrame(tick);
    };

    const handleDisconnected = (e: GamepadEvent) => {
      prevStateByPadRef.current.delete(e.gamepad.index);
      publishPhysicalState({ ...EMPTY_ACTIVE_MAP });
    };

    if (hasGamepadApi) {
      window.addEventListener('gamepadconnected', scanFrame);
      window.addEventListener('gamepaddisconnected', handleDisconnected);
      window.addEventListener('focus', scanFrame);
      rafId = window.requestAnimationFrame(tick);
    }

    return () => {
      isDisposed = true;
      virtualPressListeners.delete(handleVirtualPress);
      if (hasGamepadApi) {
        window.removeEventListener('gamepadconnected', scanFrame);
        window.removeEventListener('gamepaddisconnected', handleDisconnected);
        window.removeEventListener('focus', scanFrame);
      }
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      onClick={() => setIsOpen(false)}
      className="fixed inset-0 z-[100] bg-[#040208]/88 backdrop-blur-md flex items-center justify-center p-4 overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="Easter Egg Popup"
    >
      {/* PlayStation-inspired dreamy flowing silk wave + solid & hollow hearts loop */}
      <PlayStationLoveCanvas />

      <div
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 w-full max-w-md rounded-3xl bg-zinc-950/75 backdrop-blur-xl border border-rose-400/35 shadow-2xl shadow-rose-950/70 p-8 text-center overflow-hidden animate-ps-modal"
      >
        {/* PlayStation ethereal aura halo inside card */}
        <div className="pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 w-72 h-44 bg-gradient-to-b from-rose-500/25 via-pink-500/15 to-transparent blur-3xl rounded-full animate-ps-glow" />
        <div className="pointer-events-none absolute -bottom-20 left-1/2 -translate-x-1/2 w-64 h-36 bg-gradient-to-t from-fuchsia-500/15 via-rose-500/10 to-transparent blur-3xl rounded-full animate-ps-glow" />

        <button
          type="button"
          onClick={() => setIsOpen(false)}
          className="absolute top-3.5 right-3.5 p-1.5 rounded-xl bg-zinc-900/85 hover:bg-zinc-800 text-zinc-400 hover:text-white border border-zinc-800 transition cursor-pointer z-20"
          title="Close"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="relative z-10 flex flex-col items-center gap-4">
          <div className="relative">
            <div className="pointer-events-none absolute inset-0 rounded-2xl bg-rose-500/40 blur-xl animate-ps-glow" />
            <div className="relative w-16 h-16 rounded-2xl bg-gradient-to-tr from-rose-600 via-pink-500 to-amber-300 flex items-center justify-center text-white shadow-xl shadow-rose-500/30 ring-4 ring-rose-400/20 animate-ps-float">
              <Gamepad2 className="w-8 h-8" />
            </div>
          </div>

          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-rose-950/65 border border-rose-400/30 text-[10px] font-mono font-bold uppercase tracking-widest text-rose-200 shadow-inner">
            <Sparkles className="w-3 h-3 text-amber-300" />
            <span>Secret Unlocked</span>
          </div>

          <h2 className="font-jrpg text-base sm:text-xl leading-snug text-white py-0.5">
            thank you rio &lt;3
          </h2>

          {/* Alternating solid + hollow hearts subtle pulse row */}
          <div className="flex items-center justify-center gap-2.5 text-rose-400 py-0.5">
            <Heart className="w-3.5 h-3.5 fill-rose-500 text-rose-500 animate-ps-heart" />
            <Heart className="w-4 h-4 text-pink-300 stroke-[2] animate-ps-float" />
            <Heart className="w-5 h-5 fill-pink-500 text-pink-500 animate-ps-heart" />
            <Heart className="w-4 h-4 text-rose-300 stroke-[2] animate-ps-float" />
            <Heart className="w-3.5 h-3.5 fill-rose-500 text-rose-500 animate-ps-heart" />
          </div>

          <button
            type="button"
            onClick={() => setIsOpen(false)}
            className="mt-2 px-6 py-2.5 rounded-xl bg-gradient-to-r from-rose-600/90 to-pink-600/90 hover:from-rose-500 hover:to-pink-500 text-white text-xs font-extrabold tracking-wide shadow-lg shadow-rose-950/50 border border-rose-400/30 transition active:scale-95 cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
