import React, { useEffect, useRef, useState } from 'react';
import { MultimodalLessonSpec } from '../../core/multimodalSpecAdapter';
import type { TeachingBeat } from '../../core/teachingChoreographer';
import { TtsPlaybackStatus } from '../../core/ttsClient';
import { ThinkingStepInsightCard } from './HighlightedStemBanner';
import { InteractiveSandboxStage } from './InteractiveSandboxStage';
import {
  DynamicSceneCanvas,
  GroupMultiplesCanvas,
  ObjectActionCanvas,
  pickVisualEmoji,
} from './PlanarObjectAnimations';

export { pickVisualEmoji };

const AUDIO_START_FALLBACK_MS = 2200;

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function easeInOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

/** Holds step animations briefly while voice is loading, releasing on play start or 2200ms fallback */
function useAudioGate(
  activeStep: number,
  stepRunNonce: number,
  voiceEnabled: boolean,
  ttsStatus: TtsPlaybackStatus,
  audioStarted: boolean
): boolean {
  const [ready, setReady] = useState<boolean>(!voiceEnabled || ttsStatus === 'playing' || audioStarted);

  useEffect(() => {
    if (!voiceEnabled || ttsStatus === 'playing' || audioStarted) {
      setReady(true);
      return;
    }
    setReady(false);
    const t = setTimeout(() => setReady(true), AUDIO_START_FALLBACK_MS);
    return () => clearTimeout(t);
  }, [activeStep, stepRunNonce]);

  useEffect(() => {
    if (!ready && (!voiceEnabled || ttsStatus === 'playing' || audioStarted)) {
      setReady(true);
    }
  }, [ready, voiceEnabled, ttsStatus, audioStarted]);

  return ready;
}

/* ============================================================================
 * Subtype 1: Parameterized Make-10 / Break-10 Ten-Frame Canvas (Zero Spoiler!)
 * ============================================================================ */

const MakeBreakTenCanvas: React.FC<{
  kind: 'make_ten' | 'break_ten';
  a: number;
  b: number;
  activeStep: number;
  animReady: boolean;
}> = ({ kind, a, b, activeStep, animReady }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animStartRef = useRef<number | null>(null);

  useEffect(() => {
    if (activeStep >= 2 && animReady) {
      animStartRef.current = performance.now() / 1000;
    } else if (activeStep < 2) {
      animStartRef.current = null;
    }
  }, [activeStep, animReady, a, b, kind]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 760;
    const H = 310;
    let raf = 0;

    const need = kind === 'make_ten' ? Math.max(1, 10 - a) : b;
    const rest = kind === 'make_ten' ? Math.max(0, b - need) : Math.max(0, a - 10);
    const result = kind === 'make_ten' ? a + b : a - b;

    const drawBerry = (x: number, y: number, r: number, color: string, hi: string, pulseHalo = false) => {
      ctx.save();
      if (pulseHalo) {
        ctx.beginPath();
        ctx.arc(x, y, r + 5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(250, 204, 21, 0.45)';
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      const grad = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, 2, x, y, r);
      grad.addColorStop(0, hi);
      grad.addColorStop(1, color);
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(x - r * 0.28, y - 1, 2.3, 0, Math.PI * 2);
      ctx.arc(x + r * 0.28, y - 1, 2.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y + 3, 4, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
    };

    const render = (now: number) => {
      const t = now / 1000;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      ctx.fillStyle = '#fffdf7';
      ctx.fillRect(0, 0, W, H);

      const elapsed =
        activeStep >= 2 && animStartRef.current !== null ? Math.max(0, t - animStartRef.current) : 0;
      // Smooth 1.8s fly-in for make_ten, smooth 1.4s sequential cross-out for break_ten
      const totalAnimSec = kind === 'make_ten' ? 1.8 : 1.4;
      const doneFly = activeStep >= 3 || (activeStep === 2 && animStartRef.current !== null && elapsed >= totalAnimSec);

      // Left Ten-Frame
      drawRoundRect(ctx, 24, 42, 344, 152, 16);
      ctx.fillStyle = doneFly ? '#ecfdf5' : '#fef3c7';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = doneFly ? '#10b981' : '#f59e0b';
      ctx.stroke();

      const leftTitle =
        kind === 'make_ten'
          ? doneFly
            ? '✨ 左盘已凑满整 10！'
            : activeStep === 0
              ? `左盘十格阵（共有 ${a} 颗）`
              : `左盘十格阵（已有 ${a}，差 ${need} 凑 10）`
          : activeStep === 0
            ? `左盘十格阵（10 颗）`
            : `整十格阵（10 颗先减去 ${b} 颗）`;
      ctx.font = '800 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      const lw = Math.ceil(ctx.measureText(leftTitle).width) + 34;
      drawRoundRect(ctx, 36, 16, lw, 28, 14);
      ctx.fillStyle = doneFly ? '#10b981' : '#f59e0b';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(leftTitle, 36 + lw / 2, 30);

      const slotPos = (i: number): [number, number] => [
        66 + (i % 5) * 65,
        84 + Math.floor(i / 5) * 66,
      ];

      for (let i = 0; i < 10; i += 1) {
        const [sx, sy] = slotPos(i);
        const isEmptyGoal = kind === 'make_ten' && i >= a;
        const pulseStep1 = activeStep === 1 && isEmptyGoal;
        drawRoundRect(ctx, sx - 26, sy - 26, 52, 52, 11);
        ctx.fillStyle = pulseStep1
          ? `rgba(253, 224, 71, ${0.32 + 0.25 * Math.sin(t * 5.2 + i)})`
          : 'rgba(255,255,255,0.88)';
        ctx.fill();
        ctx.strokeStyle = isEmptyGoal && !doneFly ? '#f59e0b' : '#cbd5e1';
        ctx.lineWidth = pulseStep1 ? 2.6 : isEmptyGoal ? 1.8 : 1.3;
        ctx.setLineDash(isEmptyGoal && !doneFly ? [4, 3] : []);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (kind === 'make_ten') {
        for (let i = 0; i < Math.min(10, a); i += 1) {
          const [sx, sy] = slotPos(i);
          drawBerry(sx, sy + Math.sin(t * 2.5 + i) * 1.2, 19, '#ef4444', '#fda4af');
        }
      } else {
        const perCrossSec = 1.4 / Math.max(1, b);
        for (let i = 0; i < 10; i += 1) {
          const [sx, sy] = slotPos(i);
          const idxFromEnd = 9 - i;
          const isTargetSub = idxFromEnd < b;
          const crossProgress =
            activeStep >= 3
              ? 1
              : activeStep === 2 && animStartRef.current !== null && isTargetSub
                ? Math.max(0, Math.min(1, (elapsed - idxFromEnd * perCrossSec * 0.72) / (perCrossSec * 0.65)))
                : 0;
          const pulseTarget = activeStep === 1 && isTargetSub;
          ctx.globalAlpha = crossProgress > 0.35 ? 0.32 : 1;
          drawBerry(
            sx,
            sy + (pulseTarget ? Math.sin(t * 5.5 + i) * 2.2 : 0),
            19,
            '#ef4444',
            '#fda4af',
            pulseTarget
          );
          ctx.globalAlpha = 1;
          if (crossProgress > 0.05) {
            ctx.strokeStyle = '#dc2626';
            ctx.lineWidth = 3.2;
            ctx.lineCap = 'round';
            const span = 26 * crossProgress;
            ctx.beginPath();
            ctx.moveTo(sx - 13, sy - 13);
            ctx.lineTo(sx - 13 + span, sy - 13 + span);
            ctx.stroke();
          }
        }
      }

      // Operator sign
      ctx.fillStyle = '#0f172a';
      ctx.font = '900 28px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(kind === 'make_ten' ? '+' : '拆', 402, 118);

      // Right Tray
      drawRoundRect(ctx, 434, 42, 302, 152, 16);
      ctx.fillStyle = '#eff6ff';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#60a5fa';
      ctx.stroke();

      const rightCount = kind === 'make_ten' ? b : Math.max(0, a - 10);
      const rightTitle =
        kind === 'make_ten'
          ? doneFly
            ? `右盘余下 ${rest} 颗`
            : `右盘有 ${b} 颗`
          : `余下零头 ${rightCount} 颗`;
      ctx.font = '800 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      const rw = Math.ceil(ctx.measureText(rightTitle).width) + 34;
      drawRoundRect(ctx, 448, 16, rw, 28, 14);
      ctx.fillStyle = '#3b82f6';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(rightTitle, 448 + rw / 2, 30);

      const perFruitDur = 1.8 / Math.max(1, need + 0.5);
      for (let i = 0; i < rightCount; i += 1) {
        const rx = 478 + (i % 4) * 66;
        const ry = 84 + Math.floor(i / 4) * 66;
        const isMover = kind === 'make_ten' && i < need;
        if (isMover && activeStep >= 2) {
          const [tx, ty] = slotPos(a + i);
          const u =
            activeStep >= 3
              ? 1
              : animStartRef.current !== null
                ? Math.max(0, Math.min(1, (elapsed - i * perFruitDur * 0.55) / (perFruitDur * 0.95)))
                : 0;
          const ease = easeInOutCubic(u);
          const px = rx + (tx - rx) * ease;
          const py = ry + (ty - ry) * ease - Math.sin(ease * Math.PI) * 62;
          drawBerry(px, py, 19, '#3b82f6', '#93c5fd');
        } else {
          const pulseMover = isMover && activeStep === 1;
          drawBerry(
            rx,
            ry + (pulseMover ? Math.sin(t * 5.6 + i) * 3 : 0),
            19,
            '#3b82f6',
            '#93c5fd',
            pulseMover
          );
        }
      }

      // Bottom Formula Bar — ZERO spoiler in Step 0!
      drawRoundRect(ctx, 24, 212, 712, 80, 14);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = '900 21px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      let formulaLine = '';
      if (kind === 'make_ten') {
        if (activeStep === 0) {
          formulaLine = `原题算式：${a} + ${b} = ?   （先看左右两盘各有几颗）`;
        } else if (activeStep === 1) {
          formulaLine = `凑十思路：左盘差 ${need} 凑满 10 → 把 ${b} 拆成 ${need} 和 ${rest}`;
        } else {
          formulaLine = `${a} + ${b}  →  先凑十：${a} + ${need} = 10  →  再加剩数：10 + ${rest} = ${result}`;
        }
      } else {
        if (activeStep === 0) {
          formulaLine = `原题算式：${a} - ${b} = ?   （看清总共有 ${a} 颗，要减去 ${b} 颗）`;
        } else if (activeStep === 1) {
          formulaLine = `破十思路：把 ${a} 拆成 10 和 ${a - 10}，先用 10 去减 ${b}`;
        } else {
          formulaLine = `${a} - ${b}  →  先用十减：10 - ${b} = ${10 - b}  →  再加零头：${10 - b} + ${a - 10} = ${result}`;
        }
      }
      ctx.fillText(formulaLine, W / 2, 252);

      raf = requestAnimationFrame(render);
    };

    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [kind, a, b, activeStep, animReady]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: '100%',
        height: 'auto',
        display: 'block',
        borderRadius: 14,
        border: '1.5px solid #a7f3d0',
      }}
    />
  );
};

/* ============================================================================
 * Subtype 2: Parameterized Smooth-Sweep Clock Dial (No Instant Snap!)
 * ============================================================================ */

const ParameterizedClockCanvas: React.FC<{
  startHour: number;
  startMin: number;
  deltaMin: number;
  activeStep: number;
  animReady: boolean;
}> = ({ startHour, startMin, deltaMin, activeStep, animReady }) => {
  const [elapsed, setElapsed] = useState<number>(0);
  const elapsedRef = useRef<number>(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);
  const manualOverrideRef = useRef(false);
  const tweenRafRef = useRef<number>(0);

  elapsedRef.current = elapsed;

  const toWhole = startMin === 0 ? 0 : Math.min(deltaMin, 60 - startMin);

  // Smooth rAF easeInOutCubic sweep (~1.6s) when entering Step 1 or Step 2+
  useEffect(() => {
    manualOverrideRef.current = false;
    cancelAnimationFrame(tweenRafRef.current);

    if (activeStep === 0) {
      setElapsed(0);
      elapsedRef.current = 0;
      return;
    }
    if (!animReady) return;

    const target =
      activeStep === 1
        ? toWhole > 0
          ? toWhole
          : Math.min(deltaMin, Math.max(5, Math.round(deltaMin / 2)))
        : deltaMin;
    const from = activeStep === 1 ? 0 : elapsedRef.current;

    if (Math.abs(target - from) < 0.1) {
      setElapsed(target);
      return;
    }

    const startMs = performance.now();
    const durationMs = 1600;

    const stepFrame = (now: number) => {
      if (manualOverrideRef.current) return;
      const u = Math.min(1, (now - startMs) / durationMs);
      const val = from + (target - from) * easeInOutCubic(u);
      setElapsed(val);
      elapsedRef.current = val;
      if (u < 1) {
        tweenRafRef.current = requestAnimationFrame(stepFrame);
      }
    };
    tweenRafRef.current = requestAnimationFrame(stepFrame);
    return () => cancelAnimationFrame(tweenRafRef.current);
  }, [activeStep, animReady, startMin, deltaMin, toWhole]);

  const displayElapsed = Math.round(elapsed);
  const totalCur = startHour * 60 + startMin + elapsed;
  const curH = Math.floor(totalCur / 60) % 12 || 12;
  const curMFloat = totalCur % 60;
  const curMInt = Math.floor(Math.round(totalCur) % 60);
  const curHInt = Math.floor(Math.round(totalCur) / 60) % 12 || 12;
  const fmt = (h: number, m: number) => `${h}:${String(m).padStart(2, '0')}`;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 740;
    const H = 310;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = '#fffdf9';
    ctx.fillRect(0, 0, W, H);

    const cx = 195;
    const cy = 155;
    const R = 124;

    ctx.beginPath();
    ctx.arc(cx, cy, R + 8, 0, Math.PI * 2);
    ctx.fillStyle = '#e2e8f0';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#0f172a';
    ctx.stroke();

    const minToRad = (m: number) => (m / 60) * Math.PI * 2 - Math.PI / 2;
    const gSpan = Math.min(elapsed, toWhole > 0 ? toWhole : deltaMin);
    if (gSpan > 0.2) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R - 8, minToRad(startMin), minToRad(startMin + gSpan));
      ctx.closePath();
      ctx.fillStyle = 'rgba(16, 185, 129, 0.28)';
      ctx.fill();
    }
    const oSpan = toWhole > 0 ? Math.max(0, elapsed - toWhole) : 0;
    if (oSpan > 0.2) {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, R - 8, minToRad(startMin + toWhole), minToRad(startMin + toWhole + oSpan));
      ctx.closePath();
      ctx.fillStyle = 'rgba(249, 115, 22, 0.28)';
      ctx.fill();
    }

    for (let i = 0; i < 60; i += 1) {
      const a = minToRad(i);
      const major = i % 5 === 0;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (R - (major ? 12 : 6)), cy + Math.sin(a) * (R - (major ? 12 : 6)));
      ctx.lineTo(cx + Math.cos(a) * (R - 2), cy + Math.sin(a) * (R - 2));
      ctx.strokeStyle = major ? '#0f172a' : '#94a3b8';
      ctx.lineWidth = major ? 2.4 : 1.1;
      ctx.stroke();
    }
    ctx.font = '800 15px -apple-system, sans-serif';
    ctx.fillStyle = '#1e293b';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let h = 1; h <= 12; h += 1) {
      const a = minToRad(h * 5);
      ctx.fillText(String(h), cx + Math.cos(a) * (R - 25), cy + Math.sin(a) * (R - 25));
    }

    // Hour hand smoothly linked 1/12 with minute hand
    const hRad = ((curH % 12 + curMFloat / 60) / 12) * Math.PI * 2 - Math.PI / 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(hRad) * 62, cy + Math.sin(hRad) * 62);
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Minute hand (radius 86 so 1..12 numerals stay 100% clear)
    const mRad = minToRad(curMFloat);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(mRad) * 86, cy + Math.sin(mRad) * 86);
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 3.8;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx + Math.cos(mRad) * 86, cy + Math.sin(mRad) * 86, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ef4444';
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#0f172a';
    ctx.fill();

    // Right Readout Panel
    drawRoundRect(ctx, 370, 32, 344, 246, 16);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#475569';
    ctx.font = '800 13px -apple-system, sans-serif';
    ctx.fillText('🕒 当前表盘时刻（可拖动滑块或指针）', 392, 62);

    ctx.fillStyle = '#0f172a';
    ctx.font = '900 40px ui-monospace, Menlo, monospace';
    ctx.fillText(fmt(curHInt, curMInt), 392, 114);

    ctx.fillStyle = '#059669';
    ctx.font = '800 15px -apple-system, sans-serif';
    ctx.fillText(`起始：${fmt(startHour, startMin)}   已走：+${displayElapsed} 分钟`, 392, 160);

    if (toWhole > 0 && deltaMin > toWhole) {
      ctx.fillStyle = '#047857';
      ctx.font = '700 14px -apple-system, sans-serif';
      ctx.fillText(`🟢 第一段先凑整点：+${toWhole} 分钟`, 392, 198);
      ctx.fillStyle = '#c2410c';
      ctx.fillText(`🟠 第二段再走剩余：+${deltaMin - toWhole} 分钟`, 392, 228);
    } else {
      ctx.fillStyle = '#1d4ed8';
      ctx.font = '700 14px -apple-system, sans-serif';
      ctx.fillText(`目标经过：+${deltaMin} 分钟`, 392, 206);
    }
  }, [startHour, startMin, deltaMin, elapsed, curH, curMFloat, curHInt, curMInt, displayElapsed, toWhole]);

  const updateFromPointer = (clientX: number, clientY: number) => {
    manualOverrideRef.current = true;
    cancelAnimationFrame(tweenRafRef.current);
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * 740 - 195;
    const y = ((clientY - rect.top) / rect.height) * 310 - 155;
    let deg = (Math.atan2(y, x) * 180) / Math.PI + 90;
    if (deg < 0) deg += 360;
    const targetMin = Math.round((deg / 360) * 60) % 60;
    let diff = targetMin - startMin;
    if (diff < 0) diff += 60;
    setElapsed(Math.max(0, Math.min(Math.max(60, deltaMin), diff)));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <canvas
        ref={canvasRef}
        onPointerDown={(e) => {
          draggingRef.current = true;
          updateFromPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current) updateFromPointer(e.clientX, e.clientY);
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
        onPointerLeave={() => {
          draggingRef.current = false;
        }}
        style={{
          width: '100%',
          height: 'auto',
          display: 'block',
          borderRadius: 14,
          border: '1.5px solid #a7f3d0',
          cursor: 'grab',
          touchAction: 'none',
        }}
      />
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 4px' }}>
        <span style={{ fontSize: 12, fontWeight: 800, color: '#065f46', whiteSpace: 'nowrap' }}>
          拨动分针：+{displayElapsed} 分
        </span>
        <input
          type="range"
          min={0}
          max={Math.max(60, deltaMin)}
          value={displayElapsed}
          onChange={(e) => {
            manualOverrideRef.current = true;
            cancelAnimationFrame(tweenRafRef.current);
            setElapsed(Number(e.target.value));
          }}
          style={{ flex: 1 }}
        />
      </div>
    </div>
  );
};

/* ============================================================================
 * Subtype 3: Zero-Distortion Ruler Measure SVG
 * ============================================================================ */

const RulerMeasureSvg: React.FC<{
  startCm: number;
  endCm: number;
  objName: string;
  activeStep: number;
}> = ({ startCm, endCm, objName, activeStep }) => {
  const maxCm = Math.max(12, Math.ceil(endCm) + 2);
  const pxPerCm = 620 / maxCm;
  const x0 = 50;
  const sx = x0 + startCm * pxPerCm;
  const ex = x0 + endCm * pxPerCm;
  const len = Number((endCm - startCm).toFixed(1));

  return (
    <svg
      viewBox="0 0 720 220"
      style={{
        width: '100%',
        height: 'auto',
        background: '#fffdf7',
        borderRadius: 14,
        border: '1.5px solid #a7f3d0',
      }}
    >
      <rect x={sx} y={56} width={Math.max(20, ex - sx - 16)} height={26} rx={4} fill="#fbbf24" stroke="#b45309" strokeWidth={2} />
      <polygon points={`${ex - 16},56 ${ex},69 ${ex - 16},82`} fill="#fde68a" stroke="#b45309" strokeWidth={2} />
      <polygon points={`${ex - 5},65 ${ex},69 ${ex - 5},73`} fill="#1e293b" />
      <text x={(sx + ex) / 2} y={73} textAnchor="middle" fontSize="13" fontWeight="800" fill="#78350f">
        {objName}
      </text>

      <line x1={sx} y1={82} x2={sx} y2={120} stroke="#2563eb" strokeWidth={2} strokeDasharray="4 3" />
      <line x1={ex} y1={82} x2={ex} y2={120} stroke="#dc2626" strokeWidth={2} strokeDasharray="4 3" />

      {activeStep >= 1 && (
        <g>
          <line x1={sx} y1={34} x2={ex} y2={34} stroke="#059669" strokeWidth={2.5} />
          <line x1={sx} y1={27} x2={sx} y2={41} stroke="#059669" strokeWidth={2.5} />
          <line x1={ex} y1={27} x2={ex} y2={41} stroke="#059669" strokeWidth={2.5} />
          <rect x={(sx + ex) / 2 - 74} y={12} width={148} height={24} rx={12} fill="#10b981" />
          <text x={(sx + ex) / 2} y={28} textAnchor="middle" fontSize="13" fontWeight="900" fill="#ffffff">
            {activeStep >= 2 ? `${endCm} - ${startCm} = ${len} cm` : `起点 ${startCm} → 终点 ${endCm}`}
          </text>
        </g>
      )}

      <rect x={36} y={120} width={648} height={68} rx={8} fill="#fef3c7" stroke="#d97706" strokeWidth={2.2} />
      {Array.from({ length: maxCm * 2 + 1 }).map((_, idx) => {
        const cm = idx / 2;
        const x = x0 + cm * pxPerCm;
        const isWhole = idx % 2 === 0;
        return (
          <g key={idx}>
            <line
              x1={x}
              y1={120}
              x2={x}
              y2={isWhole ? 148 : 136}
              stroke="#78350f"
              strokeWidth={isWhole ? 2 : 1.2}
            />
            {isWhole && (
              <text x={x} y={170} textAnchor="middle" fontSize="13" fontWeight="800" fill="#78350f">
                {cm}
              </text>
            )}
          </g>
        );
      })}
      <text x={662} y={170} textAnchor="end" fontSize="11" fontWeight="800" fill="#92400e">
        cm
      </text>
    </svg>
  );
};

/* ============================================================================
 * Subtype 4: Step-Synced Progressive Fraction Shade Pie + Bar
 * ============================================================================ */

const FractionShadeInteractive: React.FC<{
  numerator: number;
  denominator: number;
  activeStep: number;
  animReady: boolean;
}> = ({ numerator, denominator, activeStep, animReady }) => {
  const [shaded, setShaded] = useState<boolean[]>(() =>
    Array.from({ length: denominator }, () => false)
  );
  const manualRef = useRef<boolean>(false);

  // Step 0: unshaded equal parts ("平均分成 N 份"); Step 1/2+: shade one slice every 350ms!
  useEffect(() => {
    manualRef.current = false;
    if (activeStep === 0) {
      setShaded(Array.from({ length: denominator }, () => false));
      return;
    }
    if (!animReady) return;

    const targetCount = activeStep === 1 ? Math.min(numerator, Math.max(1, Math.ceil(numerator / 2))) : numerator;
    let cur = activeStep === 1 ? 0 : Math.min(targetCount, Math.max(0, Math.ceil(numerator / 2)));
    setShaded(Array.from({ length: denominator }, (_, i) => i < cur));

    if (cur >= targetCount) return;

    const iv = setInterval(() => {
      if (manualRef.current) {
        clearInterval(iv);
        return;
      }
      cur += 1;
      setShaded(Array.from({ length: denominator }, (_, i) => i < cur));
      if (cur >= targetCount) clearInterval(iv);
    }, 350);

    return () => clearInterval(iv);
  }, [numerator, denominator, activeStep, animReady]);

  const count = shaded.filter(Boolean).length;
  const cx = 140;
  const cy = 120;
  const R = 92;

  const toggle = (idx: number) => {
    manualRef.current = true;
    setShaded((prev) => prev.map((v, i) => (i === idx ? !v : v)));
  };

  return (
    <div
      style={{
        background: '#fffdf7',
        borderRadius: 14,
        border: '1.5px solid #a7f3d0',
        padding: 12,
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-around',
        gap: 14,
      }}
    >
      <svg viewBox="0 0 280 240" width="230" height="200">
        {shaded.map((on, i) => {
          const a0 = (i / denominator) * Math.PI * 2 - Math.PI / 2;
          const a1 = ((i + 1) / denominator) * Math.PI * 2 - Math.PI / 2;
          const x0 = cx + Math.cos(a0) * R;
          const y0 = cy + Math.sin(a0) * R;
          const x1 = cx + Math.cos(a1) * R;
          const y1 = cy + Math.sin(a1) * R;
          const large = a1 - a0 > Math.PI ? 1 : 0;
          const d = `M ${cx} ${cy} L ${x0} ${y0} A ${R} ${R} 0 ${large} 1 ${x1} ${y1} Z`;
          return (
            <path
              key={i}
              d={d}
              fill={on ? '#f43f5e' : '#f1f5f9'}
              stroke="#0f172a"
              strokeWidth={2}
              style={{ cursor: 'pointer', transition: 'fill 0.25s ease' }}
              onClick={() => toggle(i)}
            />
          );
        })}
      </svg>

      <div style={{ flex: '1 1 240px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontSize: 13, fontWeight: 800, color: '#065f46' }}>
          🍰 {activeStep === 0 ? `先把整体平均分成 ${denominator} 份（可点击涂色）` : `点击圆饼或长条涂色验证（共平均分 ${denominator} 份）：`}
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          {shaded.map((on, i) => (
            <button
              key={i}
              type="button"
              onClick={() => toggle(i)}
              style={{
                flex: 1,
                height: 44,
                borderRadius: 8,
                border: '2px solid #0f172a',
                background: on ? '#f43f5e' : '#ffffff',
                color: on ? '#ffffff' : '#64748b',
                fontWeight: 900,
                fontSize: 13,
                cursor: 'pointer',
                transition: 'background-color 0.25s ease',
              }}
            >
              {i + 1}
            </button>
          ))}
        </div>
        <div style={{ fontSize: 15, fontWeight: 900, color: '#0f172a' }}>
          已涂色：<span style={{ color: '#e11d48' }}>{count}/{denominator}</span> · 未涂色：
          <span style={{ color: '#0284c7' }}>{denominator - count}/{denominator}</span>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * Subtype 5 & 6: Hop-by-Hop Number Line Frog & Proportional Bar Compare
 * ============================================================================ */

const NumberLineSvg: React.FC<{
  start: number;
  step: number;
  dir: number;
  end: number;
  activeStep: number;
  animReady: boolean;
}> = ({ start, step, dir, end, activeStep, animReady }) => {
  const [shownHops, setShownHops] = useState<number>(0);

  // Sequential hop-by-hop animation (340ms per hop!) instead of instantaneous jump
  useEffect(() => {
    if (activeStep === 0) {
      setShownHops(0);
      return;
    }
    if (!animReady) return;

    const targetHops = activeStep === 1 ? Math.max(1, Math.ceil(step / 2)) : step;
    let cur = activeStep === 1 ? 0 : Math.min(targetHops, Math.ceil(step / 2));
    setShownHops(cur);
    if (cur >= targetHops) return;

    const iv = setInterval(() => {
      cur += 1;
      setShownHops(cur);
      if (cur >= targetHops) clearInterval(iv);
    }, 340);

    return () => clearInterval(iv);
  }, [activeStep, animReady, step]);

  const maxN = Math.max(12, start, end) + 2;
  const xOf = (n: number) => 45 + (n / maxN) * 630;
  const curPos = start + dir * shownHops;

  return (
    <svg
      viewBox="0 0 720 185"
      style={{ width: '100%', height: 'auto', background: '#fffdf7', borderRadius: 14, border: '1.5px solid #a7f3d0' }}
    >
      <line x1={32} y1={130} x2={690} y2={130} stroke="#0f172a" strokeWidth={3} />
      {Array.from({ length: maxN + 1 }).map((_, n) => {
        const x = xOf(n);
        return (
          <g key={n}>
            <line x1={x} y1={122} x2={x} y2={138} stroke="#0f172a" strokeWidth={2} />
            <text x={x} y={158} textAnchor="middle" fontSize="13" fontWeight="800" fill="#334155">
              {n}
            </text>
          </g>
        );
      })}
      {Array.from({ length: shownHops }).map((_, i) => {
        const from = start + dir * i;
        const to = start + dir * (i + 1);
        const mx = (xOf(from) + xOf(to)) / 2;
        return (
          <path
            key={i}
            className="pb-arc-draw"
            d={`M ${xOf(from)} 124 Q ${mx} 68 ${xOf(to)} 124`}
            fill="none"
            stroke="#10b981"
            strokeWidth={3}
          />
        );
      })}
      <g style={{ transition: 'transform 0.28s cubic-bezier(0.22, 1, 0.36, 1)' }}>
        <circle cx={xOf(curPos)} cy={112} r={14} fill="#22c55e" stroke="#065f46" strokeWidth={2} />
        <text x={xOf(curPos)} y={117} textAnchor="middle" fontSize="15">🐸</text>
      </g>
      <text x={360} y={36} textAnchor="middle" fontSize="16" fontWeight="900" fill="#065f46">
        起点 {start} {dir > 0 ? '向右跳' : '向左跳'} {shownHops} 格 → 当前落点 {curPos}
      </text>
    </svg>
  );
};

const BarCompareVisual: React.FC<{
  bars: Array<{ label: string; value: number }>;
  formulaSummary: string;
  activeStep: number;
}> = ({ bars, formulaSummary, activeStep }) => {
  const maxVal = Math.max(1, ...bars.map((b) => Math.abs(b.value)));
  const colors = ['#3b82f6', '#f59e0b', '#10b981', '#ec4899'];

  return (
    <div
      style={{
        background: '#fffdf7',
        borderRadius: 14,
        border: '1.5px solid #a7f3d0',
        padding: '14px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      <div style={{ fontSize: 13, fontWeight: 900, color: '#065f46' }}>
        📊 数量关系线段条对比图（零透视畸变）
      </div>
      {bars.map((b, i) => {
        const pct = Math.max(12, Math.round((Math.abs(b.value) / maxVal) * 100));
        return (
          <div key={`${b.label}-${i}`} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ width: 88, fontSize: 12.5, fontWeight: 800, color: '#334155', textAlign: 'right' }}>
              {b.label}
            </span>
            <div style={{ flex: 1, background: '#f1f5f9', borderRadius: 10, height: 30, overflow: 'hidden' }}>
              <div
                style={{
                  width: activeStep >= 1 ? `${pct}%` : '18%',
                  height: '100%',
                  background: colors[i % colors.length],
                  borderRadius: 10,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'flex-end',
                  paddingRight: 10,
                  color: '#ffffff',
                  fontSize: 13,
                  fontWeight: 900,
                  transition: 'width 0.55s cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              >
                {b.value}
              </div>
            </div>
          </div>
        );
      })}
      {activeStep >= 2 && (
        <div
          style={{
            marginTop: 4,
            background: '#ecfdf5',
            borderRadius: 9,
            padding: '7px 11px',
            fontSize: 13,
            fontWeight: 800,
            color: '#065f46',
          }}
        >
          📐 关键数量关系：{formulaSummary}
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * Main Parameterized Planar25DView
 * ============================================================================ */

export interface Planar25DViewProps {
  spec: MultimodalLessonSpec;
  activeStep: number;
  stepRunNonce: number;
  isPlaying?: boolean;
  quizSolved: boolean;
  onQuizSolved: () => void;
  onQuizAttempt?: (correct: boolean, feedback: string) => void;
  onStepVisualDone?: () => void;
  onUserInteracted?: () => void;
  voiceEnabled: boolean;
  ttsStatus: TtsPlaybackStatus;
  audioDurationMs: number | null;
  audioStarted: boolean;
  // ---- PopbookSandboxBridge v2 optional props ----
  choreographyBeat?: TeachingBeat | null;
  beatIndex?: number;
  totalBeats?: number;
  beatRunNonce?: number;
  beatProgress?: number;
  audioTimeMs?: number;
  resumeReason?: 'normal' | 'resume_guided';
  onGateCompleted?: (gateId: string) => void;
}

export const Planar25DView: React.FC<Planar25DViewProps> = ({
  spec,
  activeStep,
  stepRunNonce,
  isPlaying = true,
  quizSolved,
  onQuizSolved,
  onQuizAttempt,
  onStepVisualDone,
  onUserInteracted,
  voiceEnabled,
  ttsStatus,
  audioDurationMs,
  audioStarted,
  choreographyBeat = null,
  beatIndex = 0,
  totalBeats = 0,
  beatRunNonce = 0,
  beatProgress = 0,
  audioTimeMs = 0,
  resumeReason = 'normal',
  onGateCompleted,
}) => {
  const animReady = useAudioGate(activeStep, stepRunNonce, voiceEnabled, ttsStatus, audioStarted);
  const p = spec.payload;

  const renderVisual = () => {
    if (spec.subtype === 'interactive_sandbox') {
      const widgetUrl =
        typeof p.widgetUrl === 'string'
          ? p.widgetUrl
          : typeof p.widget_url === 'string'
            ? p.widget_url
            : undefined;
      const htmlCode =
        typeof p.htmlCode === 'string'
          ? p.htmlCode
          : typeof p.html_code === 'string'
            ? p.html_code
            : undefined;
      const interactiveHint =
        typeof p.interactiveHint === 'string'
          ? p.interactiveHint
          : typeof p.interactive_hint === 'string'
            ? p.interactive_hint
            : undefined;
      return (
        <InteractiveSandboxStage
          widgetUrl={widgetUrl}
          htmlCode={htmlCode}
          interactiveHint={interactiveHint}
          activeStep={activeStep}
          stepRunNonce={stepRunNonce}
          isPlaying={isPlaying}
          quizSolved={quizSolved}
          onStepVisualDone={onStepVisualDone}
          onUserInteracted={onUserInteracted}
          choreographyBeat={choreographyBeat}
          beatIndex={beatIndex}
          totalBeats={totalBeats}
          beatRunNonce={beatRunNonce}
          beatProgress={beatProgress}
          audioTimeMs={audioTimeMs}
          audioDurationMs={audioDurationMs}
          resumeReason={resumeReason}
          onGateCompleted={onGateCompleted}
        />
      );
    }
    if (spec.subtype === 'dynamic_scene') {
      return (
        <DynamicSceneCanvas
          payload={p}
          stem={spec.stem}
          activeStep={activeStep}
          stepRunNonce={stepRunNonce}
          animReady={animReady}
          isPlaying={isPlaying}
          onStepVisualDone={onStepVisualDone}
        />
      );
    }
    if (spec.subtype === 'group_multiples') {
      return (
        <GroupMultiplesCanvas
          payload={p}
          activeStep={activeStep}
          stepRunNonce={stepRunNonce}
          animReady={animReady}
          isPlaying={isPlaying}
          onStepVisualDone={onStepVisualDone}
        />
      );
    }
    if (spec.subtype === 'object_action') {
      return (
        <ObjectActionCanvas
          payload={p}
          activeStep={activeStep}
          stepRunNonce={stepRunNonce}
          animReady={animReady}
          isPlaying={isPlaying}
          onStepVisualDone={onStepVisualDone}
        />
      );
    }
    if (spec.subtype === 'make_ten' || spec.subtype === 'break_ten') {
      const a = typeof p.a === 'number' ? p.a : spec.subtype === 'make_ten' ? 8 : 13;
      const b = typeof p.b === 'number' ? p.b : 5;
      return <MakeBreakTenCanvas kind={spec.subtype} a={a} b={b} activeStep={activeStep} animReady={animReady} />;
    }
    if (spec.subtype === 'clock_elapsed') {
      return (
        <ParameterizedClockCanvas
          startHour={typeof p.startHour === 'number' ? p.startHour : 7}
          startMin={typeof p.startMin === 'number' ? p.startMin : 45}
          deltaMin={typeof p.deltaMin === 'number' ? p.deltaMin : 35}
          activeStep={activeStep}
          animReady={animReady}
        />
      );
    }
    if (spec.subtype === 'ruler_measure') {
      return (
        <RulerMeasureSvg
          startCm={typeof p.startCm === 'number' ? p.startCm : 2}
          endCm={typeof p.endCm === 'number' ? p.endCm : 9}
          objName={typeof p.objName === 'string' ? p.objName : '铅笔'}
          activeStep={activeStep}
        />
      );
    }
    if (spec.subtype === 'fraction_shade') {
      return (
        <FractionShadeInteractive
          numerator={typeof p.numerator === 'number' ? p.numerator : 3}
          denominator={typeof p.denominator === 'number' ? p.denominator : 4}
          activeStep={activeStep}
          animReady={animReady}
        />
      );
    }
    if (spec.subtype === 'number_line') {
      return (
        <NumberLineSvg
          start={typeof p.start === 'number' ? p.start : 3}
          step={typeof p.step === 'number' ? p.step : 5}
          dir={typeof p.dir === 'number' ? p.dir : 1}
          end={typeof p.end === 'number' ? p.end : 8}
          activeStep={activeStep}
          animReady={animReady}
        />
      );
    }
    const bars = Array.isArray(p.bars)
      ? (p.bars as Array<{ label: string; value: number }>)
      : [
          { label: '条件量 A', value: 12 },
          { label: '条件量 B', value: 8 },
        ];
    return <BarCompareVisual bars={bars} formulaSummary={spec.formula_summary} activeStep={activeStep} />;
  };

  const hideCardDuringChoreo = Boolean(choreographyBeat) && activeStep < 3;

  return (
    <div data-testid="universal-planar-25d-view" style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
      {renderVisual()}
      {!hideCardDuringChoreo && (
        <ThinkingStepInsightCard
          spec={spec}
          activeStep={activeStep}
          stepRunNonce={stepRunNonce}
          quizSolved={quizSolved}
          onQuizSolved={onQuizSolved}
          onQuizAttempt={onQuizAttempt}
        />
      )}
    </div>
  );
};
