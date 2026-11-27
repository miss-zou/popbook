import React, { useCallback, useEffect, useRef, useState } from 'react';

/* ============================================================================
 * Shared Canvas Drawing Utilities (HiDPI Crisp, Zero Overlap)
 * ============================================================================ */

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawCuteStrawberry(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  time: number,
  phase: number,
  sx = 1,
  sy = 1
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(sx, sy);

  // Soft ground drop shadow
  ctx.fillStyle = 'rgba(120, 53, 15, 0.16)';
  ctx.beginPath();
  ctx.ellipse(0, radius * 0.88, radius * 0.72, radius * 0.22, 0, 0, Math.PI * 2);
  ctx.fill();

  // Plump glossy red body
  const grad = ctx.createRadialGradient(-radius * 0.28, -radius * 0.3, radius * 0.1, 0, 0, radius);
  grad.addColorStop(0, '#ff8086');
  grad.addColorStop(0.55, '#f43f5e');
  grad.addColorStop(1, '#be123c');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();

  // Glossy specular highlight
  ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
  ctx.beginPath();
  ctx.ellipse(-radius * 0.32, -radius * 0.34, radius * 0.24, radius * 0.13, -0.5, 0, Math.PI * 2);
  ctx.fill();

  // Cute leafy crown
  ctx.fillStyle = '#22c55e';
  ctx.beginPath();
  ctx.ellipse(-radius * 0.24, -radius * 0.88, radius * 0.28, radius * 0.12, -0.3, 0, Math.PI * 2);
  ctx.ellipse(radius * 0.24, -radius * 0.88, radius * 0.28, radius * 0.12, 0.3, 0, Math.PI * 2);
  ctx.fill();

  // Blinking eyes
  const blinkCycle = (time + phase * 0.7) % 3.6;
  const isBlinking = blinkCycle > 3.46;
  ctx.fillStyle = '#1e293b';
  if (isBlinking) {
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-radius * 0.38, -radius * 0.04);
    ctx.lineTo(-radius * 0.14, -radius * 0.04);
    ctx.moveTo(radius * 0.14, -radius * 0.04);
    ctx.lineTo(radius * 0.38, -radius * 0.04);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(-radius * 0.26, -radius * 0.04, radius * 0.12, 0, Math.PI * 2);
    ctx.arc(radius * 0.26, -radius * 0.04, radius * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(-radius * 0.22, -radius * 0.09, radius * 0.045, 0, Math.PI * 2);
    ctx.arc(radius * 0.3, -radius * 0.09, radius * 0.045, 0, Math.PI * 2);
    ctx.fill();
  }

  // Blush cheeks & happy smile
  ctx.fillStyle = 'rgba(255, 210, 220, 0.75)';
  ctx.beginPath();
  ctx.ellipse(-radius * 0.44, radius * 0.16, radius * 0.14, radius * 0.08, 0, 0, Math.PI * 2);
  ctx.ellipse(radius * 0.44, radius * 0.16, radius * 0.14, radius * 0.08, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#4c0519';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, radius * 0.12, radius * 0.16, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  ctx.restore();
}

function drawCuteBlueberry(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  time: number,
  phase: number,
  highlightGold = false,
  sx = 1,
  sy = 1
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(sx, sy);

  if (highlightGold) {
    ctx.strokeStyle = `rgba(245, 158, 11, ${0.55 + 0.35 * Math.sin(time * 5 + phase)})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, radius + 5, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(30, 58, 138, 0.16)';
  ctx.beginPath();
  ctx.ellipse(0, radius * 0.88, radius * 0.7, radius * 0.22, 0, 0, Math.PI * 2);
  ctx.fill();

  const grad = ctx.createRadialGradient(-radius * 0.25, -radius * 0.28, radius * 0.08, 0, 0, radius);
  grad.addColorStop(0, '#93c5fd');
  grad.addColorStop(0.55, '#3b82f6');
  grad.addColorStop(1, '#1d4ed8');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.52)';
  ctx.beginPath();
  ctx.ellipse(-radius * 0.3, -radius * 0.34, radius * 0.22, radius * 0.12, -0.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(-radius * 0.25, -radius * 0.03, radius * 0.11, 0, Math.PI * 2);
  ctx.arc(radius * 0.25, -radius * 0.03, radius * 0.11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(-radius * 0.21, -radius * 0.08, radius * 0.042, 0, Math.PI * 2);
  ctx.arc(radius * 0.29, -radius * 0.08, radius * 0.042, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#172554';
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, radius * 0.12, radius * 0.15, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  ctx.restore();
}

function drawStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string, alpha: number) {
  ctx.save();
  ctx.globalAlpha = clamp01(alpha);
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const rad = i % 2 === 0 ? r : r * 0.45;
    const angle = (i * Math.PI) / 5 - Math.PI / 2;
    const x = cx + Math.cos(angle) * rad;
    const y = cy + Math.sin(angle) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/* ============================================================================
 * Case 2A: Grade-1 Make-10 Interactive Split (8+5 / 9+4 / 7+6)
 * ============================================================================ */

interface Make10Preset {
  id: string;
  a: number;
  b: number;
  label: string;
}

const MAKE10_PRESETS: readonly Make10Preset[] = [
  { id: '8+5', a: 8, b: 5, label: '8 + 5 = 13' },
  { id: '9+4', a: 9, b: 4, label: '9 + 4 = 13' },
  { id: '7+6', a: 7, b: 6, label: '7 + 6 = 13' },
];

const MAKE10_STEPS = [
  { step: 0, title: '看清十格阵：左边差几颗凑满 10？' },
  { step: 1, title: '拆小数：把右边分成「凑十数」和「余下数」' },
  { step: 2, title: '飞果凑整十：Duang！左盘正好凑成整 10' },
  { step: 3, title: '口算得出答案：10 加余下数瞬间出结果！' },
] as const;

export const PlanarCase2AMake10: React.FC = () => {
  const [presetIdx, setPresetIdx] = useState(0);
  const [step, setStep] = useState(0);
  const [autoPlaying, setAutoPlaying] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const flyStartRef = useRef<number>(0);

  const preset = MAKE10_PRESETS[presetIdx];
  const need = 10 - preset.a;
  const rest = preset.b - need;
  const sum = preset.a + preset.b;

  const goStep = useCallback((nextStep: number) => {
    const clamped = Math.max(0, Math.min(3, nextStep));
    setStep((prev) => {
      if (clamped >= 2 && prev < 2) {
        flyStartRef.current = performance.now() / 1000;
      }
      return clamped;
    });
  }, []);

  // Auto-play progression
  useEffect(() => {
    if (!autoPlaying) return;
    if (step >= 3) {
      setAutoPlaying(false);
      return;
    }
    const waitMs = step === 2 ? 1550 : 1150;
    const t = setTimeout(() => {
      goStep(step + 1);
    }, waitMs);
    return () => clearTimeout(t);
  }, [autoPlaying, step, goStep]);

  const handleSelectPreset = (idx: number) => {
    setAutoPlaying(false);
    setPresetIdx(idx);
    setStep(0);
  };

  const handleAutoPlay = () => {
    setStep(0);
    setAutoPlaying(true);
    setTimeout(() => {
      goStep(1);
    }, 650);
  };

  // HiDPI 60fps 2.5D Canvas Loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 840;
    const H = 468;
    let rafId = 0;

    const getTenFrameSlotPos = (slotIndex: number): [number, number] => {
      const col = slotIndex % 5;
      const row = Math.floor(slotIndex / 5);
      return [76 + col * 76, 98 + row * 78];
    };

    const getRightTraySlotPos = (idx: number): [number, number] => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      return [566 + col * 78, 98 + row * 78];
    };

    const render = (nowMs: number) => {
      const time = nowMs / 1000;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Warm Duolingo-clean studio paper backdrop
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#fffdf7');
      bg.addColorStop(1, '#f0fdf4');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      const flyElapsed = step >= 2 ? Math.max(0, time - flyStartRef.current) : 0;
      const allLanded = step >= 3 || (step === 2 && flyElapsed >= need * 0.22 + 0.56);

      // 1) Left 2x5 Wooden Ten-Frame
      ctx.save();
      drawRoundedRect(ctx, 28, 44, 404, 184, 20);
      ctx.fillStyle = allLanded ? '#ecfdf5' : '#fef3c7';
      ctx.fill();
      ctx.lineWidth = allLanded ? 4 : 3;
      ctx.strokeStyle = allLanded ? '#10b981' : '#d97706';
      ctx.stroke();

      // Top badge on Ten-Frame (dynamic width measured from text + 36px padding so "左" never clips)
      const leftBadgeText = allLanded
        ? '✨ 已凑满整 10 啦！'
        : `左盘十格阵（已有 ${preset.a}，差 ${need} 凑 10）`;
      ctx.font = '800 14px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      const leftBadgeW = Math.ceil(ctx.measureText(leftBadgeText).width) + 36;
      drawRoundedRect(ctx, 42, 16, leftBadgeW, 32, 16);
      ctx.fillStyle = allLanded ? '#10b981' : '#f59e0b';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(leftBadgeText, 42 + leftBadgeW / 2, 32);

      // Draw 10 slots
      for (let i = 0; i < 10; i += 1) {
        const [sx, sy] = getTenFrameSlotPos(i);
        const isEmptyTarget = i >= preset.a;
        drawRoundedRect(ctx, sx - 33, sy - 33, 66, 66, 14);
        ctx.fillStyle = isEmptyTarget
          ? allLanded
            ? 'rgba(16, 185, 129, 0.12)'
            : `rgba(251, 191, 36, ${0.14 + 0.1 * Math.sin(time * 4.5 + i)})`
          : 'rgba(255, 255, 255, 0.85)';
        ctx.fill();
        ctx.lineWidth = isEmptyTarget ? 2.2 : 1.5;
        ctx.setLineDash(isEmptyTarget && !allLanded ? [5, 4] : []);
        ctx.strokeStyle = isEmptyTarget
          ? allLanded
            ? '#34d399'
            : '#f59e0b'
          : '#e5e7eb';
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();

      // Draw `a` strawberries in left ten-frame
      for (let i = 0; i < preset.a; i += 1) {
        const [sx, sy] = getTenFrameSlotPos(i);
        const bob = 1.5 * Math.sin(time * 2.6 + i * 0.5);
        drawCuteStrawberry(ctx, sx, sy + bob, 23, time, i);
      }

      // Plus sign between trays
      ctx.fillStyle = '#0f172a';
      ctx.font = '900 32px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('+', 468, 136);

      // 2) Right Pastel Tray (`b` blueberries)
      drawRoundedRect(ctx, 504, 44, 308, 184, 20);
      ctx.fillStyle = '#eff6ff';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#60a5fa';
      ctx.stroke();

      const rightBadgeText = step >= 2 ? `右盘余下 ${rest} 颗蓝莓` : `右盘有 ${preset.b} 颗蓝莓`;
      ctx.font = '800 14px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      const rightBadgeW = Math.ceil(ctx.measureText(rightBadgeText).width) + 36;
      drawRoundedRect(ctx, 520, 16, rightBadgeW, 32, 16);
      ctx.fillStyle = '#3b82f6';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(rightBadgeText, 520 + rightBadgeW / 2, 32);

      // Draw blueberries (first `need` jump into left ten-frame on Step 2+, remaining `rest` stay right)
      for (let i = 0; i < preset.b; i += 1) {
        const [rx, ry] = getRightTraySlotPos(i);
        const isJumper = i < need;

        if (!isJumper || step < 2) {
          const highlight = isJumper && step === 1;
          const bob = 1.8 * Math.sin(time * 2.8 + i * 0.7);
          drawCuteBlueberry(ctx, rx, ry + bob, 23, time, i, highlight);
        } else {
          const targetSlot = preset.a + i;
          const [tx, ty] = getTenFrameSlotPos(targetSlot);
          const jumpDelay = i * 0.22;
          const flyDur = 0.52;
          const localT = step >= 3 ? flyDur + 1 : Math.max(0, flyElapsed - jumpDelay);

          if (localT <= 0) {
            drawCuteBlueberry(ctx, rx, ry, 23, time, i, true);
          } else if (localT < flyDur) {
            const u = localT / flyDur;
            const ease = u * u * (3 - 2 * u);
            const curX = rx + (tx - rx) * ease;
            const curY = ry + (ty - ry) * ease - Math.sin(u * Math.PI) * 108;
            drawCuteBlueberry(ctx, curX, curY, 23, time, i, true, 0.92, 1.12);
          } else {
            const tAfter = localT - flyDur;
            const squash = 1 - 0.26 * Math.exp(-7 * tAfter) * Math.sin(tAfter * 22);
            const sx = 1 / Math.sqrt(Math.max(0.7, squash));
            drawCuteBlueberry(ctx, tx, ty, 23, time, i, false, sx, squash);

            // Golden star burst right on landing
            if (tAfter < 0.75) {
              for (let s = 0; s < 6; s += 1) {
                const ang = (s * Math.PI * 2) / 6 + i * 0.4;
                const dist = 16 + tAfter * 46;
                drawStar(
                  ctx,
                  tx + Math.cos(ang) * dist,
                  ty + Math.sin(ang) * dist,
                  6.5 * (1 - tAfter),
                  s % 2 === 0 ? '#fbbf24' : '#34d399',
                  1 - tAfter / 0.75
                );
              }
            }
          }
        }
      }

      // 3) Bottom Textbook Standard "凑十法枝形分解图" Card (Generous spacing, zero text collision!)
      drawRoundedRect(ctx, 28, 250, 784, 200, 18);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#cbd5e1';
      ctx.stroke();

      ctx.fillStyle = '#475569';
      ctx.font = '800 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('📖 课本标准「凑十法」枝形分解图', 48, 274);

      // Anchor coordinates for equation: a + b = sum
      const ax = 170;
      const plusX = 240;
      const bx = 310;
      const eqX = 382;
      const ansX = 456;
      const eqY = 304;

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '900 36px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillStyle = '#e11d48';
      ctx.fillText(String(preset.a), ax, eqY);
      ctx.fillStyle = '#0f172a';
      ctx.fillText('+', plusX, eqY);
      ctx.fillStyle = '#2563eb';
      ctx.fillText(String(preset.b), bx, eqY);
      ctx.fillStyle = '#0f172a';
      ctx.fillText('=', eqX, eqY);

      drawRoundedRect(ctx, ansX - 32, eqY - 22, 64, 44, 12);
      ctx.fillStyle = step >= 3 ? '#dcfce7' : '#f1f5f9';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = step >= 3 ? '#10b981' : '#cbd5e1';
      ctx.stroke();
      ctx.fillStyle = step >= 3 ? '#047857' : '#64748b';
      ctx.font = '900 30px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillText(step >= 3 ? String(sum) : '?', ansX, eqY + 1);

      // Step 1+: Branch lines from b -> (need) and (rest)
      const needX = 266;
      const restX = 354;
      const splitY = 368;
      if (step >= 1) {
        ctx.strokeStyle = '#3b82f6';
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(bx - 6, eqY + 20);
        ctx.lineTo(needX, splitY - 19);
        ctx.moveTo(bx + 6, eqY + 20);
        ctx.lineTo(restX, splitY - 19);
        ctx.stroke();

        // Need pill
        drawRoundedRect(ctx, needX - 24, splitY - 18, 48, 36, 10);
        ctx.fillStyle = '#fef3c7';
        ctx.fill();
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.fillStyle = '#b45309';
        ctx.font = '900 22px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText(String(need), needX, splitY + 1);

        // Rest pill
        drawRoundedRect(ctx, restX - 24, splitY - 18, 48, 36, 10);
        ctx.fillStyle = '#dbeafe';
        ctx.fill();
        ctx.strokeStyle = '#3b82f6';
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.fillStyle = '#1d4ed8';
        ctx.fillText(String(rest), restX, splitY + 1);
      }

      // Step 2+: U-bracket joining `a` and `need` into glowing `10`
      if (step >= 2) {
        const tenX = (ax + needX) * 0.5;
        const tenY = 420;
        ctx.strokeStyle = '#10b981';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(ax, eqY + 22);
        ctx.lineTo(ax, tenY);
        ctx.lineTo(tenX - 30, tenY);
        ctx.moveTo(needX, splitY + 19);
        ctx.lineTo(needX, tenY);
        ctx.lineTo(tenX + 30, tenY);
        ctx.stroke();

        drawRoundedRect(ctx, tenX - 28, tenY - 18, 56, 36, 18);
        ctx.fillStyle = '#10b981';
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '900 22px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText('10', tenX, tenY + 1);
      }

      // Right-hand clear formula explanation box
      drawRoundedRect(ctx, 524, 276, 266, 152, 14);
      ctx.fillStyle = step >= 3 ? '#f0fdf4' : '#f8fafc';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = step >= 3 ? '#6ee7b7' : '#e2e8f0';
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.font = '800 15px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillStyle = step >= 1 ? '#1e3a8a' : '#94a3b8';
      ctx.fillText(`① 拆小数：把 ${preset.b} 分成 ${need} 和 ${rest}`, 542, 310);

      ctx.fillStyle = step >= 2 ? '#047857' : '#94a3b8';
      ctx.fillText(`② 凑整十：${preset.a} + ${need} = 10`, 542, 352);

      ctx.fillStyle = step >= 3 ? '#b45309' : '#94a3b8';
      ctx.font = '900 18px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillText(`③ 加零头：10 + ${rest} = ${step >= 3 ? sum : '?'}`, 542, 396);

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [preset, need, rest, sum, step]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Top Presets + Step Controls */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {MAKE10_PRESETS.map((p, idx) => (
            <button
              key={p.id}
              type="button"
              data-testid={`case2a-preset-${p.id}`}
              onClick={() => handleSelectPreset(idx)}
              style={{
                border: presetIdx === idx ? '1.5px solid #059669' : '1px solid #cbd5e1',
                background: presetIdx === idx ? '#ecfdf5' : '#ffffff',
                color: presetIdx === idx ? '#065f46' : '#334155',
                borderRadius: 10,
                padding: '6px 11px',
                fontSize: 12.5,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              🍓 {p.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="case2a-autoplay"
            onClick={handleAutoPlay}
            style={{
              border: 'none',
              background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
              color: '#ffffff',
              borderRadius: 10,
              padding: '7px 12px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            {autoPlaying ? '⏳ 演示中…' : '▶ 自动分步演示'}
          </button>
          <button
            type="button"
            disabled={step <= 0}
            onClick={() => {
              setAutoPlaying(false);
              goStep(step - 1);
            }}
            style={{
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: step <= 0 ? '#94a3b8' : '#334155',
              borderRadius: 10,
              padding: '7px 10px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: step <= 0 ? 'not-allowed' : 'pointer',
              fontFamily: 'inherit',
            }}
          >
            ◀ 上一步
          </button>
          <button
            type="button"
            disabled={step >= 3}
            onClick={() => {
              setAutoPlaying(false);
              goStep(step + 1);
            }}
            style={{
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: step >= 3 ? '#94a3b8' : '#334155',
              borderRadius: 10,
              padding: '7px 10px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: step >= 3 ? 'not-allowed' : 'pointer',
              fontFamily: 'inherit',
            }}
          >
            下一步 ▶
          </button>
        </div>
      </div>

      {/* Step Caption */}
      <div
        style={{
          background: '#ecfdf5',
          border: '1px solid #a7f3d0',
          borderRadius: 10,
          padding: '7px 12px',
          fontSize: 12.5,
          fontWeight: 800,
          color: '#065f46',
        }}
      >
        第 {step + 1} / 4 步：{MAKE10_STEPS[step].title}
      </div>

      <canvas
        ref={canvasRef}
        data-testid="case2a-canvas"
        style={{
          width: '100%',
          aspectRatio: '840 / 468',
          borderRadius: 16,
          border: '1.5px solid #a7f3d0',
          display: 'block',
          background: '#fffdf7',
        }}
      />
    </div>
  );
};

/* ============================================================================
 * Case 2B: Grade-2/3 Zero-Distortion Interactive Clock (7:45 + 35 min = 8:20)
 * Supports direct pointer/touch dragging of minute hand with exact 1/12 hour ratio!
 * ============================================================================ */

const BASE_START_MIN = 7 * 60 + 45; // 7:45 = 465 min
const HOUR_MARK_MIN = 8 * 60; // 8:00 = 480 min (+15 min)
const FINAL_TARGET_MIN = 8 * 60 + 20; // 8:20 = 500 min (+35 min)

function formatClockMinutes(totalMin: number): string {
  const safe = ((Math.round(totalMin) % 720) + 720) % 720;
  let hh = Math.floor(safe / 60);
  if (hh === 0) hh = 12;
  const mm = safe % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export const PlanarCase2BClock: React.FC = () => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [displayMinutes, setDisplayMinutes] = useState<number>(BASE_START_MIN);
  const minutesRef = useRef<number>(BASE_START_MIN);
  const targetMinutesRef = useRef<number | null>(null);
  const isDraggingRef = useRef<boolean>(false);
  const prevDragAngleRef = useRef<number | null>(null);
  const bellRingUntilRef = useRef<number>(0);
  const autoStageRef = useRef<'idle' | 'to_800' | 'pause_800' | 'to_820'>('idle');
  const stagePauseStartRef = useRef<number>(0);

  const setInstantMinutes = (m: number) => {
    const clamped = Math.max(6 * 60, Math.min(11 * 60 + 55, m));
    minutesRef.current = clamped;
    setDisplayMinutes(Math.round(clamped));
  };

  const startGuidedDemo = () => {
    autoStageRef.current = 'to_800';
    setInstantMinutes(BASE_START_MIN);
    targetMinutesRef.current = HOUR_MARK_MIN;
  };

  const jumpToStage = (target: number) => {
    autoStageRef.current = 'idle';
    targetMinutesRef.current = target;
  };

  const getLogicalPointerCoords = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 840;
    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 450;
    return [x, y];
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const [lx, ly] = getLogicalPointerCoords(e);
    const dist = Math.hypot(lx - 235, ly - 235);
    if (dist <= 198) {
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore in synthetic events
      }
      autoStageRef.current = 'idle';
      targetMinutesRef.current = null;
      isDraggingRef.current = true;
      prevDragAngleRef.current = Math.atan2(ly - 235, lx - 235);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDraggingRef.current || prevDragAngleRef.current === null) return;
    const [lx, ly] = getLogicalPointerCoords(e);
    const angle = Math.atan2(ly - 235, lx - 235);
    let delta = angle - prevDragAngleRef.current;
    while (delta > Math.PI) delta -= Math.PI * 2;
    while (delta < -Math.PI) delta += Math.PI * 2;
    prevDragAngleRef.current = angle;

    const deltaMin = (delta / (Math.PI * 2)) * 60;
    const prev = minutesRef.current;
    const next = Math.max(6 * 60, Math.min(11 * 60 + 55, prev + deltaMin));
    if (prev < HOUR_MARK_MIN && next >= HOUR_MARK_MIN) {
      bellRingUntilRef.current = performance.now() / 1000 + 1.3;
    }
    minutesRef.current = next;
    setDisplayMinutes(Math.round(next));
  };

  const handlePointerUp = () => {
    isDraggingRef.current = false;
    prevDragAngleRef.current = null;
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 840;
    const H = 450;
    const cx = 235;
    const cy = 235;
    const R = 166;
    let rafId = 0;
    let lastTime = performance.now() / 1000;

    const render = (nowMs: number) => {
      const time = nowMs / 1000;
      const dt = Math.min(0.05, Math.max(0.001, time - lastTime));
      lastTime = time;

      // Smooth guided sweep logic
      if (!isDraggingRef.current) {
        if (autoStageRef.current === 'pause_800') {
          if (time - stagePauseStartRef.current >= 0.95) {
            autoStageRef.current = 'to_820';
            targetMinutesRef.current = FINAL_TARGET_MIN;
          }
        } else if (targetMinutesRef.current !== null) {
          const diff = targetMinutesRef.current - minutesRef.current;
          const speed = 26; // minutes per second
          if (Math.abs(diff) <= speed * dt) {
            const reached = targetMinutesRef.current;
            minutesRef.current = reached;
            setDisplayMinutes(Math.round(reached));
            targetMinutesRef.current = null;
            if (Math.abs(reached - HOUR_MARK_MIN) < 0.5) {
              bellRingUntilRef.current = time + 1.35;
            }
            if (autoStageRef.current === 'to_800') {
              autoStageRef.current = 'pause_800';
              stagePauseStartRef.current = time;
            } else {
              autoStageRef.current = 'idle';
            }
          } else {
            const prev = minutesRef.current;
            const next = prev + Math.sign(diff) * speed * dt;
            if (prev < HOUR_MARK_MIN && next >= HOUR_MARK_MIN) {
              bellRingUntilRef.current = time + 1.35;
            }
            minutesRef.current = next;
            setDisplayMinutes(Math.round(next));
          }
        }
      }

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Soft warm clean backdrop
      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#f0f9ff');
      bg.addColorStop(1, '#fffbeb');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      const curMin = minutesRef.current;
      const elapsedFrom745 = curMin - BASE_START_MIN;
      const isRinging = time < bellRingUntilRef.current;

      // Top cute ringing bell above clock (bounces when crossing 8:00!)
      ctx.save();
      const bellBounce = isRinging ? Math.sin(time * 38) * 0.22 : 0;
      ctx.translate(cx, 40);
      ctx.rotate(bellBounce);
      ctx.fillStyle = isRinging ? '#f59e0b' : '#cbd5e1';
      ctx.beginPath();
      ctx.arc(0, 4, 15, Math.PI, 0);
      ctx.lineTo(18, 16);
      ctx.lineTo(-18, 16);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 18, 4.5, 0, Math.PI * 2);
      ctx.fill();
      if (isRinging) {
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(-22, 6, 8, Math.PI * 0.7, Math.PI * 1.35);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(22, 6, 8, -Math.PI * 0.35, Math.PI * 0.3);
        ctx.stroke();
      }
      ctx.restore();

      if (isRinging) {
        drawRoundedRect(ctx, cx + 32, 22, 184, 30, 15);
        ctx.fillStyle = '#fef3c7';
        ctx.fill();
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#92400e';
        ctx.font = '800 12.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('🔔 跨过整点啦！时针到 8', cx + 124, 37);
      }

      // Clock soft drop shadow
      ctx.fillStyle = 'rgba(15, 23, 42, 0.1)';
      ctx.beginPath();
      ctx.arc(cx, cy + 8, R + 16, 0, Math.PI * 2);
      ctx.fill();

      // Chunky teal rim
      ctx.fillStyle = '#0ea5e9';
      ctx.beginPath();
      ctx.arc(cx, cy, R + 14, 0, Math.PI * 2);
      ctx.fill();

      // Pure white zero-distortion dial face
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(cx, cy, R, 0, Math.PI * 2);
      ctx.fill();

      // Highlight Stage 1 green sector (9 -> 12, i.e. 7:45 -> 8:00, +15 min)
      const seg1Min = Math.max(0, Math.min(15, elapsedFrom745));
      if (seg1Min > 0.2) {
        const startAng = Math.PI; // 9 o'clock (45 min)
        const endAng = startAng + (seg1Min / 60) * Math.PI * 2;
        ctx.fillStyle = 'rgba(16, 185, 129, 0.26)';
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, R - 8, startAng, endAng);
        ctx.closePath();
        ctx.fill();
      }

      // Highlight Stage 2 orange sector (12 -> 4, i.e. 8:00 -> 8:20, +20 min)
      const seg2Min = Math.max(0, Math.min(20, elapsedFrom745 - 15));
      if (seg2Min > 0.2) {
        const startAng = -Math.PI / 2; // 12 o'clock
        const endAng = startAng + (seg2Min / 60) * Math.PI * 2;
        ctx.fillStyle = 'rgba(245, 158, 11, 0.28)';
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, R - 8, startAng, endAng);
        ctx.closePath();
        ctx.fill();
      }

      // 60 crisp minute ticks
      for (let i = 0; i < 60; i += 1) {
        const a = (i / 60) * Math.PI * 2 - Math.PI / 2;
        const isMajor = i % 5 === 0;
        const rIn = isMajor ? R - 18 : R - 10;
        const rOut = R - 4;
        ctx.strokeStyle = isMajor ? '#0f172a' : '#94a3b8';
        ctx.lineWidth = isMajor ? 3 : 1.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn);
        ctx.lineTo(cx + Math.cos(a) * rOut, cy + Math.sin(a) * rOut);
        ctx.stroke();
      }

      // Clear bold numerals 1..12
      ctx.fillStyle = '#0f172a';
      ctx.font = '800 22px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let h = 1; h <= 12; h += 1) {
        const a = (h / 12) * Math.PI * 2 - Math.PI / 2;
        const nr = R - 36;
        ctx.fillText(String(h), cx + Math.cos(a) * nr, cy + Math.sin(a) * nr + 1);
      }

      // Exact 1/12 gear-ratio Hour Hand & Minute Hand
      const minInHour = ((curMin % 60) + 60) % 60;
      const minAngle = (minInHour / 60) * Math.PI * 2 - Math.PI / 2;
      const hourAngle = (((curMin % 720) + 720) % 720 / 720) * Math.PI * 2 - Math.PI / 2;

      // Hour hand (short, thick navy)
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(hourAngle) * 18, cy - Math.sin(hourAngle) * 18);
      ctx.lineTo(cx + Math.cos(hourAngle) * 84, cy + Math.sin(hourAngle) * 84);
      ctx.stroke();

      // Minute hand (long, vivid coral-red with draggable grip knob kept cleanly inside 1..12 numerals!)
      const tipX = cx + Math.cos(minAngle) * 106;
      const tipY = cy + Math.sin(minAngle) * 106;
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(minAngle) * 24, cy - Math.sin(minAngle) * 24);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      // Draggable knob at minute-hand tip
      ctx.fillStyle = isDraggingRef.current ? '#dc2626' : '#ffffff';
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(tipX, tipY, isDraggingRef.current ? 12 : 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Center pin
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(cx, cy, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.arc(cx, cy, 4, 0, Math.PI * 2);
      ctx.fill();

      // Drag hint below clock
      ctx.fillStyle = '#475569';
      ctx.font = '700 12.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('👆 可直接按住表盘拖动红色分针，观察时针 1/12 联动', cx, 430);

      // Right Info Panel: Digital Readout + 2-Stage Split Cards
      const rx = 456;
      const rw = 356;

      // Digital clock card
      drawRoundedRect(ctx, rx, 34, rw, 108, 18);
      ctx.fillStyle = '#0f172a';
      ctx.fill();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.fillStyle = '#94a3b8';
      ctx.font = '700 12.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('当前表盘读数', rx + 20, 60);

      ctx.fillStyle = '#38bdf8';
      ctx.font = '900 44px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.fillText(formatClockMinutes(curMin), rx + 20, 106);

      const deltaRounded = Math.round(elapsedFrom745);
      drawRoundedRect(ctx, rx + 196, 56, 142, 62, 12);
      ctx.fillStyle = deltaRounded === 35 ? '#065f46' : '#1e293b';
      ctx.fill();
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '700 11.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('相对 7:45 经过', rx + 267, 74);
      ctx.fillStyle = deltaRounded === 35 ? '#6ee7b7' : '#fbbf24';
      ctx.font = '900 20px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillText(`${deltaRounded >= 0 ? '+' : ''}${deltaRounded} 分钟`, rx + 267, 100);

      // Stage 1 card (Green: +15 min to 8:00)
      const seg1Active = elapsedFrom745 >= 14.5;
      drawRoundedRect(ctx, rx, 160, rw, 84, 14);
      ctx.fillStyle = seg1Active ? '#ecfdf5' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = seg1Active ? 2.5 : 1.5;
      ctx.strokeStyle = seg1Active ? '#10b981' : '#cbd5e1';
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.fillStyle = '#047857';
      ctx.font = '900 15px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillText('① 绿色扇形：先凑整点（9 → 12）', rx + 16, 188);
      ctx.fillStyle = '#334155';
      ctx.font = '700 13.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillText('7:45 先走 15 分钟 → 到达整点 8:00', rx + 16, 218);

      // Stage 2 card (Amber: +20 min to 8:20)
      const seg2Active = elapsedFrom745 >= 34.5;
      drawRoundedRect(ctx, rx, 258, rw, 84, 14);
      ctx.fillStyle = seg2Active ? '#fffbeb' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = seg2Active ? 2.5 : 1.5;
      ctx.strokeStyle = seg2Active ? '#f59e0b' : '#cbd5e1';
      ctx.stroke();

      ctx.fillStyle = '#b45309';
      ctx.font = '900 15px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillText('② 橙色扇形：再走剩余（12 → 4）', rx + 16, 286);
      ctx.fillStyle = '#334155';
      ctx.font = '700 13.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillText('35 - 15 = 20 分钟 → 停在 8:20', rx + 16, 316);

      // Answer pill
      drawRoundedRect(ctx, rx, 358, rw, 58, 14);
      ctx.fillStyle = seg2Active ? '#10b981' : '#e2e8f0';
      ctx.fill();
      ctx.fillStyle = seg2Active ? '#ffffff' : '#475569';
      ctx.font = '900 16px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        seg2Active ? '✅ 7:45 过 35 分钟 = 8 时 20 分！' : '目标：拨动分针走 +35 分钟（到 8:20）',
        rx + rw * 0.5,
        388
      );

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, alignItems: 'center' }}>
        <button
          type="button"
          data-testid="case2b-autoplay"
          onClick={startGuidedDemo}
          style={{
            border: 'none',
            background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
            color: '#ffffff',
            borderRadius: 10,
            padding: '7px 12px',
            fontSize: 12.5,
            fontWeight: 800,
            cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >
          ▶ 自动分段演示（7:45 → 8:00 → 8:20）
        </button>
        <button
          type="button"
          onClick={() => jumpToStage(HOUR_MARK_MIN)}
          style={{
            border: '1px solid #6ee7b7',
            background: '#ecfdf5',
            color: '#065f46',
            borderRadius: 10,
            padding: '7px 11px',
            fontSize: 12.5,
            fontWeight: 800,
            cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >
          ① 凑整点 +15分（8:00）
        </button>
        <button
          type="button"
          onClick={() => jumpToStage(FINAL_TARGET_MIN)}
          style={{
            border: '1px solid #fcd34d',
            background: '#fffbeb',
            color: '#92400e',
            borderRadius: 10,
            padding: '7px 11px',
            fontSize: 12.5,
            fontWeight: 800,
            cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >
          ② 走余下 +20分（8:20）
        </button>
        <button
          type="button"
          onClick={() => {
            autoStageRef.current = 'idle';
            targetMinutesRef.current = null;
            setInstantMinutes(BASE_START_MIN);
          }}
          style={{
            border: '1px solid #cbd5e1',
            background: '#ffffff',
            color: '#334155',
            borderRadius: 10,
            padding: '7px 10px',
            fontSize: 12.5,
            fontWeight: 800,
            cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >
          ↺ 回到 7:45
        </button>
        <span style={{ fontSize: 12, fontWeight: 700, color: '#475569', marginLeft: 'auto' }}>
          当前：{formatClockMinutes(displayMinutes)}
        </span>
      </div>

      <canvas
        ref={canvasRef}
        data-testid="case2b-canvas"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        style={{
          width: '100%',
          aspectRatio: '840 / 450',
          borderRadius: 16,
          border: '1.5px solid #93c5fd',
          display: 'block',
          cursor: 'grab',
          touchAction: 'none',
          background: '#f0f9ff',
        }}
      />
    </div>
  );
};
