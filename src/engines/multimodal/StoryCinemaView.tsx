import React, { useEffect, useRef, useState } from 'react';
import { MultimodalLessonSpec } from '../../core/multimodalSpecAdapter';
import { TtsPlaybackStatus } from '../../core/ttsClient';
import { ThinkingStepInsightCard } from './HighlightedStemBanner';

const AUDIO_START_FALLBACK_MS = 2200;
const DEFAULT_ACT_DURATION_MS = 4200;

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

export interface StoryCinemaViewProps {
  spec: MultimodalLessonSpec;
  activeStep: number; // 0..3 maps strictly to Acts 0..3
  stepRunNonce: number;
  isPlaying?: boolean;
  quizSolved: boolean;
  onQuizSolved: () => void;
  onQuizAttempt?: (correct: boolean, feedback: string) => void;
  onStepVisualDone?: () => void;
  voiceEnabled: boolean;
  ttsStatus: TtsPlaybackStatus;
  audioDurationMs: number | null;
  audioStarted: boolean;
  onRequestStepChange?: (nextStep: number) => void;
}

export const StoryCinemaView: React.FC<StoryCinemaViewProps> = ({
  spec,
  activeStep,
  stepRunNonce,
  isPlaying: parentIsPlaying = true,
  quizSolved,
  onQuizSolved,
  onQuizAttempt,
  onStepVisualDone,
  voiceEnabled,
  ttsStatus,
  audioDurationMs,
  audioStarted,
  onRequestStepChange,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cinemaMode, setCinemaMode] = useState<'step_locked' | 'full_play'>('step_locked');
  const [progress, setProgress] = useState<number>(activeStep * 0.25);
  const [playing, setPlaying] = useState<boolean>(true);
  const [speed, setSpeed] = useState<number>(1);
  const [playbackReady, setPlaybackReady] = useState<boolean>(false);

  const progressRef = useRef<number>(activeStep * 0.25);
  const lastReportedActRef = useRef<number>(activeStep);
  const actDurationMsRef = useRef<number>(DEFAULT_ACT_DURATION_MS);
  const onStepVisualDoneRef = useRef(onStepVisualDone);
  const reportedVisualDoneKeyRef = useRef<string>('');
  onStepVisualDoneRef.current = onStepVisualDone;

  progressRef.current = progress;

  // Match act duration to real audio duration (clamped to [3200, 9500] ms, default 4200 ms)
  useEffect(() => {
    if (voiceEnabled && audioDurationMs && audioDurationMs > 0) {
      actDurationMsRef.current = Math.max(3200, Math.min(9500, audioDurationMs));
    } else {
      actDurationMsRef.current = DEFAULT_ACT_DURATION_MS;
    }
  }, [voiceEnabled, audioDurationMs]);

  // Reset to current act start on step change / replay / new problem (strictly locked to activeStep in step_locked mode!)
  useEffect(() => {
    lastReportedActRef.current = activeStep;
    reportedVisualDoneKeyRef.current = '';
    // If full_play already crossed into this act, don't snap backward!
    const actMin = activeStep * 0.25;
    const actMax = (activeStep + 1) * 0.25 - 0.002;
    if (cinemaMode === 'step_locked' || progressRef.current < actMin || progressRef.current > actMax) {
      progressRef.current = actMin;
      setProgress(actMin);
    }
    setPlaying(true);

    if (!voiceEnabled || ttsStatus === 'playing' || audioStarted) {
      setPlaybackReady(true);
      return;
    }
    setPlaybackReady(false);
    const fallbackTimer = setTimeout(() => {
      setPlaybackReady(true);
    }, AUDIO_START_FALLBACK_MS);
    return () => clearTimeout(fallbackTimer);
  }, [activeStep, stepRunNonce, spec.stem]);

  // Release playback gate immediately once voice starts
  useEffect(() => {
    if (!playbackReady && (!voiceEnabled || ttsStatus === 'playing' || audioStarted)) {
      setPlaybackReady(true);
    }
  }, [playbackReady, voiceEnabled, ttsStatus, audioStarted]);

  // Smooth playback loop:
  // - step_locked: STRICTLY stays inside [activeStep * 0.25, (activeStep + 1) * 0.25 - 0.002] — ZERO spoiler rush-ahead!
  // - full_play: smoothly plays 0..1 and notifies parent via onRequestStepChange when crossing acts so voice & cards stay 100% synced!
  useEffect(() => {
    if (!playing || !playbackReady || !parentIsPlaying) return;
    let last = performance.now();
    let raf = 0;

    const actMax = (activeStep + 1) * 0.25 - 0.002;
    const doneKey = `${activeStep}|${stepRunNonce}`;

    const tick = (now: number) => {
      const dtMs = Math.min(50, now - last);
      last = now;
      const perActMs = Math.max(2000, actDurationMsRef.current);
      // 0.25 progress span corresponds to 1 act
      const deltaProgress = ((dtMs * speed) / perActMs) * 0.25;
      const next = progressRef.current + deltaProgress;

      if (cinemaMode === 'step_locked') {
        if (next >= actMax) {
          progressRef.current = actMax;
          setProgress(actMax);
          setPlaying(false);
          if (reportedVisualDoneKeyRef.current !== doneKey) {
            reportedVisualDoneKeyRef.current = doneKey;
            onStepVisualDoneRef.current?.();
          }
          return;
        }
        progressRef.current = next;
        setProgress(next);
        raf = requestAnimationFrame(tick);
        return;
      }

      // full_play mode
      if (next >= 1) {
        progressRef.current = 1;
        setProgress(1);
        setPlaying(false);
        return;
      }
      progressRef.current = next;
      setProgress(next);

      const newAct = Math.min(3, Math.floor(next * 4));
      if (newAct !== lastReportedActRef.current) {
        lastReportedActRef.current = newAct;
        onRequestStepChange?.(newAct);
      }

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, playbackReady, parentIsPlaying, speed, cinemaMode, activeStep, stepRunNonce, onRequestStepChange]);

  // 16:9 HiDPI Renderer for all 4 narrative subtypes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 800;
    const H = 400;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
      canvas.width = W * dpr;
      canvas.height = H * dpr;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const p = spec.payload;
    const act = Math.min(3, Math.floor(progress * 4));
    const localU = Math.max(0, Math.min(1, (progress - act * 0.25) / 0.248));

    if (spec.subtype === 'periodic_climb') {
      const wellH = typeof p.wellHeight === 'number' ? p.wellHeight : 10;
      const up = typeof p.up === 'number' ? p.up : 3;
      const down = typeof p.down === 'number' ? p.down : 2;
      const days = typeof p.days === 'number' ? p.days : 8;
      const net = Math.max(1, up - down);
      const beforeLast = Math.max(0, wellH - up);

      const isNight = act === 1 && localU > 0.52;
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, isNight ? '#1e1b4b' : '#bae6fd');
      sky.addColorStop(1, isNight ? '#312e81' : '#f0fdf4');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, H);

      ctx.beginPath();
      ctx.arc(680, 74, 28, 0, Math.PI * 2);
      ctx.fillStyle = isNight ? '#fde047' : '#f59e0b';
      ctx.fill();

      ctx.fillStyle = '#4ade80';
      ctx.fillRect(0, 108, W, H - 108);
      ctx.fillStyle = '#78716c';
      ctx.fillRect(210, 108, 175, 250);
      ctx.fillStyle = '#e7e5e4';
      ctx.fillRect(232, 108, 131, 240);

      const wellTop = 114;
      const wellBot = 342;
      const yOfMeter = (m: number) =>
        wellBot - (Math.min(wellH, Math.max(0, m)) / wellH) * (wellBot - wellTop);
      ctx.strokeStyle = '#44403c';
      ctx.lineWidth = 1.5;
      ctx.font = '700 11px -apple-system, sans-serif';
      ctx.fillStyle = '#1c1917';
      ctx.textAlign = 'right';
      for (let m = 0; m <= wellH; m += Math.max(1, Math.ceil(wellH / 5))) {
        const yy = yOfMeter(m);
        ctx.beginPath();
        ctx.moveTo(220, yy);
        ctx.lineTo(234, yy);
        ctx.stroke();
        ctx.fillText(`${m}m`, 214, yy + 4);
      }

      let meter = 0;
      let label = `第 1 幕：井深 ${wellH} 米，白天爬 ${up} 米、晚上滑 ${down} 米`;
      if (act === 0) {
        meter = 0;
      } else if (act === 1) {
        meter = localU <= 0.5 ? up * (localU / 0.5) : up - down * ((localU - 0.5) / 0.5);
        label = localU <= 0.5 ? `第 2 幕：白天努力爬 +${up} 米` : `第 2 幕：夜里睡着滑 -${down} 米（净爬 ${net} 米/天）`;
      } else if (act === 2) {
        meter = net + (beforeLast - net) * localU;
        label = `第 3 幕：第 ${days - 1} 天晚上已稳稳爬到 ${beforeLast} 米！`;
      } else {
        meter = beforeLast + up * Math.min(1, localU * 1.3);
        label = `🎉 第 4 幕：第 ${days} 天白天一鼓作气冲出 ${wellH} 米井口，不再下滑！`;
      }

      const sy = yOfMeter(meter);
      ctx.fillStyle = '#fb923c';
      ctx.beginPath();
      ctx.arc(296, sy - 6, 15, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#9a3412';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.font = '24px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('🐌', 298, sy + 2);

      // Right Story Card — strictly avoids spoiling final answer in Act 0/1!
      drawRoundRect(ctx, 430, 128, 336, 200, 16);
      ctx.fillStyle = 'rgba(255,255,255,0.94)';
      ctx.fill();
      ctx.strokeStyle = '#6366f1';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.fillStyle = '#3730a3';
      ctx.font = '900 16px -apple-system, sans-serif';
      ctx.fillText(`当前高度：${meter.toFixed(1)} 米 / ${wellH} 米`, 452, 168);
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 14px -apple-system, sans-serif';
      ctx.fillText(`白天爬 +${up}m · 晚上滑 -${down}m`, 452, 204);
      if (act >= 1) {
        ctx.fillStyle = '#047857';
        ctx.font = '800 15px -apple-system, sans-serif';
        ctx.fillText(`破题：先留最后一天 ${up}m`, 452, 240);
      }
      if (act >= 2) {
        ctx.fillText(`(${wellH}-${up})÷${net}+1 = ${days} 天 ✅`, 452, 272);
      }

      drawRoundRect(ctx, 20, 18, 760, 42, 12);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 15px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(label, W / 2, 44);
    } else if (spec.subtype === 'head_legs_lift') {
      const heads = typeof p.heads === 'number' ? p.heads : 5;
      const legs = typeof p.legs === 'number' ? p.legs : 14;
      const rabbits = typeof p.rabbits === 'number' ? p.rabbits : 2;
      const chickens = typeof p.chickens === 'number' ? p.chickens : Math.max(0, heads - rabbits);
      const visHeads = Math.min(8, heads);
      const visRabbits = Math.min(visHeads, Math.round((rabbits / Math.max(1, heads)) * visHeads));
      const visChickens = visHeads - visRabbits;

      ctx.fillStyle = '#ecfdf5';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#bbf7d0';
      ctx.fillRect(0, 275, W, 125);

      const lifted = act >= 2 || (act === 1 && localU > 0.35);
      const remainLegs = legs - heads * 2;
      const subtitle =
        act === 0
          ? `第 1 幕：笼里共有 ${heads} 个头、${legs} 只脚（鸡 2 脚，兔 4 脚）`
          : act === 1
            ? `第 2 幕：哔哔！吹哨让全员抬起 2 只脚（共抬走 ${heads * 2} 只脚）`
            : act === 2
              ? `第 3 幕：小鸡全坐地，地上剩下 ${remainLegs} 只脚全是兔子的！`
              : `第 4 幕：兔 ${remainLegs}÷2 = ${rabbits} 只，鸡 ${heads}-${rabbits} = ${chickens} 只 ✅`;

      const gap = 640 / Math.max(1, visHeads);
      for (let i = 0; i < visHeads; i += 1) {
        const isRabbit = i >= visChickens;
        const ax = 80 + gap * (i + 0.5);
        const sitting = !isRabbit && lifted;
        const ay = sitting ? 270 : 244;

        if (isRabbit && act >= 2) {
          ctx.fillStyle = 'rgba(253, 224, 71, 0.45)';
          ctx.beginPath();
          ctx.arc(ax, 274, 34, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.strokeStyle = '#92400e';
        ctx.lineWidth = 4;
        const standLegs = sitting ? 0 : isRabbit ? (lifted ? 2 : 4) : 2;
        for (let l = 0; l < standLegs; l += 1) {
          const lx = ax - (standLegs - 1) * 7 + l * 14;
          ctx.beginPath();
          ctx.moveTo(lx, ay + 14);
          ctx.lineTo(lx, 286);
          ctx.stroke();
        }

        ctx.font = '38px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(isRabbit ? '🐰' : '🐥', ax, ay + 10);
        ctx.font = '800 12px -apple-system, sans-serif';
        ctx.fillStyle = isRabbit ? '#b45309' : '#065f46';
        ctx.fillText(sitting ? '坐地(0脚)' : `${standLegs}脚站地`, ax, 310);
      }

      drawRoundRect(ctx, 20, 18, 760, 42, 12);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 15px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(subtitle, W / 2, 44);
    } else if (spec.subtype === 'queue_between') {
      const posA = typeof p.posA === 'number' ? p.posA : 3;
      const posB = typeof p.posB === 'number' ? p.posB : 9;
      const between = typeof p.between === 'number' ? p.between : Math.max(0, posB - posA - 1);
      const actorA =
        typeof p.actorA === 'string' && p.actorA.trim()
          ? p.actorA.trim()
          : /小明/.test(spec.stem)
            ? '小明'
            : '前面同学';
      const actorB =
        typeof p.actorB === 'string' && p.actorB.trim()
          ? p.actorB.trim()
          : /小红/.test(spec.stem)
            ? '小红'
            : '后面同学';

      const totalShow = Math.min(14, Math.max(posB + 1, 10));
      const offset = posB > 12 ? posA - 2 : 0;

      ctx.fillStyle = '#eff6ff';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#dbeafe';
      ctx.fillRect(0, 275, W, 125);

      const gap = 700 / totalShow;
      for (let idx = 0; idx < totalShow; idx += 1) {
        const num = idx + 1 + offset;
        const x = 50 + gap * (idx + 0.5);
        const isA = num === posA;
        const isB = num === posB;
        const isMid = num > posA && num < posB;
        const bounce = isMid && act >= 1 ? Math.abs(Math.sin(localU * Math.PI * 4 + idx)) * 16 : 0;

        if (isMid && act >= 1) {
          ctx.fillStyle = 'rgba(253, 224, 71, 0.65)';
          ctx.beginPath();
          ctx.arc(x, 230 - bounce, 24, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.font = '32px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(isA ? '🧢' : isB ? '🎀' : '🧒', x, 240 - bounce);

        ctx.fillStyle = isA || isB ? '#dc2626' : isMid ? '#047857' : '#475569';
        ctx.font = '900 13px -apple-system, sans-serif';
        ctx.fillText(`第${num}`, x, 272);
      }

      const subtitle =
        act === 0
          ? `第 1 幕：${actorA}排第 ${posA}，${actorB}排第 ${posB}，找他们「之间」有几人`
          : act === 1
            ? `第 2 幕：注意！「之间」两头都不算（去掉第 ${posA} 和第 ${posB} 本人）`
            : `第 ${act + 1} 幕：高亮跳动的中间小朋友共 ${posB} - ${posA} - 1 = ${between} 人 ✅`;

      drawRoundRect(ctx, 20, 18, 760, 42, 12);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 15px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(subtitle, W / 2, 44);
    } else {
      const mode = p.mode === 'chase' ? 'chase' : 'meet';
      const dist = typeof p.distance === 'number' ? p.distance : 600;
      const vA = typeof p.speedA === 'number' ? p.speedA : 70;
      const vB = typeof p.speedB === 'number' ? p.speedB : 50;
      const actorA = typeof p.actorA === 'string' ? p.actorA : '甲';
      const actorB = typeof p.actorB === 'string' ? p.actorB : '乙';
      const unit = typeof p.unit === 'string' ? p.unit : '米';
      const tu = typeof p.timeUnit === 'string' ? p.timeUnit : '分钟';
      const rel =
        typeof p.relSpeed === 'number'
          ? p.relSpeed
          : mode === 'meet'
            ? vA + vB
            : Math.max(1, Math.abs(vA - vB));
      const eventT = typeof p.eventTime === 'number' ? p.eventTime : Number((dist / rel).toFixed(2));

      const sky = ctx.createLinearGradient(0, 0, 0, 260);
      sky.addColorStop(0, '#dbeafe');
      sky.addColorStop(1, '#f0fdf4');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, 260);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(0, 240, W, 72);
      ctx.strokeStyle = '#ffffff';
      ctx.setLineDash([18, 14]);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(0, 276);
      ctx.lineTo(W, 276);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#bbf7d0';
      ctx.fillRect(0, 312, W, 88);

      const moveFrac =
        act === 0 ? 0 : act === 1 ? Math.min(0.45, localU * 0.45) : act === 2 ? 0.45 + localU * 0.55 : 1;
      const curT = Number((eventT * moveFrac).toFixed(2));
      const xStart = 90;
      const xEnd = 710;
      const roadW = xEnd - xStart;

      let xA = xStart;
      let xB = xEnd;
      if (mode === 'meet') {
        const meetX = xStart + roadW * (vA / Math.max(1, vA + vB));
        xA = xStart + (meetX - xStart) * moveFrac;
        xB = xEnd - (xEnd - meetX) * moveFrac;
      } else {
        const midX = xStart + roadW * 0.45;
        xA = xStart + (xEnd - xStart) * moveFrac;
        xB = midX + (xEnd - midX) * moveFrac;
      }

      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(xStart, 212);
      ctx.lineTo(xA, 212);
      ctx.stroke();

      ctx.strokeStyle = '#f97316';
      ctx.beginPath();
      ctx.moveTo(mode === 'meet' ? xEnd : xStart + roadW * 0.45, 212);
      ctx.lineTo(xB, 212);
      ctx.stroke();

      ctx.font = '38px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('🏃', xA, 256);
      ctx.fillText('🚴', xB, 256);

      ctx.font = '800 13px -apple-system, sans-serif';
      ctx.fillStyle = '#1d4ed8';
      ctx.fillText(`${actorA}(${vA}${unit}/${tu})`, xA, 198);
      ctx.fillStyle = '#c2410c';
      ctx.fillText(`${actorB}(${vB}${unit}/${tu})`, xB, 198);

      if (moveFrac >= 0.99) {
        ctx.font = '26px sans-serif';
        ctx.fillText('⭐', (xA + xB) / 2, 224);
      }

      const subtitle =
        act === 0
          ? `第 1 幕：相距 ${dist}${unit}，同时${mode === 'meet' ? '相向而行' : '同向追赶'}`
          : act < 3
            ? `第 ${act + 1} 幕：已走 ${curT}${tu}，每 ${tu} 缩短 ${rel}${unit}`
            : `🎉 第 4 幕：${dist} ÷ ${rel} = ${eventT} ${tu} 后正好${mode === 'meet' ? '相遇' : '追上'} ✅`;

      drawRoundRect(ctx, 20, 18, 760, 42, 12);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.84)';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 15px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(subtitle, W / 2, 44);
    }
  }, [progress, spec]);

  const actMin = activeStep * 0.25;
  const actMax = (activeStep + 1) * 0.25 - 0.002;
  const atActEnd = cinemaMode === 'step_locked' && progress >= actMax - 0.004;

  return (
    <div
      data-testid="universal-story-cinema-view"
      data-cinema-mode={cinemaMode}
      style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
    >
      {/* 16:9 Cinema Frame + Step-Locked / Full-Play Controls */}
      <div
        style={{
          background: '#0f172a',
          borderRadius: 15,
          padding: 8,
          display: 'flex',
          flexDirection: 'column',
          gap: 7,
        }}
      >
        <canvas
          ref={canvasRef}
          style={{ width: '100%', height: 'auto', display: 'block', borderRadius: 10 }}
        />
        <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 7, padding: '2px 4px', color: '#e2e8f0' }}>
          <button
            type="button"
            data-testid="story-cinema-play-btn"
            onClick={() => {
              if (cinemaMode === 'step_locked') {
                if (atActEnd || !playing) {
                  if (atActEnd) {
                    progressRef.current = actMin;
                    setProgress(actMin);
                  }
                  setPlaying(true);
                } else {
                  setPlaying(false);
                }
              } else {
                if (progress >= 0.99) {
                  progressRef.current = 0;
                  setProgress(0);
                  lastReportedActRef.current = 0;
                  onRequestStepChange?.(0);
                }
                setPlaying((v) => !v);
              }
            }}
            style={{
              border: 'none',
              background: '#6366f1',
              color: '#ffffff',
              borderRadius: 8,
              padding: '4px 10px',
              fontSize: 12,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
              whiteSpace: 'nowrap',
            }}
          >
            {playing ? '⏸ 暂停' : cinemaMode === 'step_locked' ? '▶ 重播本幕' : '▶ 继续'}
          </button>

          <button
            type="button"
            data-testid="story-cinema-fullplay-btn"
            onClick={() => {
              if (cinemaMode === 'step_locked') {
                setCinemaMode('full_play');
                setPlaying(true);
              } else {
                setCinemaMode('step_locked');
                progressRef.current = actMin;
                setProgress(actMin);
                setPlaying(true);
              }
            }}
            style={{
              border: cinemaMode === 'full_play' ? '1.5px solid #34d399' : '1px solid #475569',
              background: cinemaMode === 'full_play' ? '#065f46' : '#1e293b',
              color: '#f8fafc',
              borderRadius: 8,
              padding: '4px 9px',
              fontSize: 11.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
              whiteSpace: 'nowrap',
            }}
          >
            {cinemaMode === 'full_play' ? '🎬 连播全片中' : '🎬 连播全片'}
          </button>

          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(progress * 100)}
            onChange={(e) => {
              const v = Number(e.target.value) / 100;
              setPlaying(false);
              setProgress(v);
              progressRef.current = v;
              const scrubbedAct = Math.min(3, Math.floor(v * 4));
              if (scrubbedAct !== lastReportedActRef.current) {
                lastReportedActRef.current = scrubbedAct;
                onRequestStepChange?.(scrubbedAct);
              }
            }}
            style={{ flex: '1 1 110px' }}
          />
          <button
            type="button"
            onClick={() => setSpeed((s) => (s === 0.75 ? 1 : s === 1 ? 1.5 : 0.75))}
            style={{
              border: '1px solid #475569',
              background: '#1e293b',
              color: '#f8fafc',
              borderRadius: 8,
              padding: '3px 8px',
              fontSize: 11.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            {speed}x
          </button>
        </div>
      </div>

      <ThinkingStepInsightCard
        spec={spec}
        activeStep={activeStep}
        stepRunNonce={stepRunNonce}
        quizSolved={quizSolved}
        onQuizSolved={onQuizSolved}
        onQuizAttempt={onQuizAttempt}
      />
    </div>
  );
};
