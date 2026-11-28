import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  GroupMultiplePair,
  GroupMultiplesPayload,
  ObjectActionPayload,
} from '../../core/multimodalSpecAdapter';

/* ============================================================================
 * 1. Concrete Object Noun -> Cute Vivid Emoji Mapper
 * ============================================================================ */

const VISUAL_EMOJI_MAP: ReadonlyArray<[RegExp, string]> = [
  [/松鼠/, '🐿️'],
  [/小鸡|公鸡|母鸡|鸡/, '🐥'],
  [/鹅|小鸭|鸭/, '🦆'],
  [/孔雀/, '🦚'],
  [/猴子|小猴|猴/, '🐒'],
  [/小兔|白兔|灰兔|兔子|兔/, '🐰'],
  [/小猫|猫咪|猫/, '🐱'],
  [/小狗|狗狗|狗/, '🐶'],
  [/小鸟|鸟/, '🐦'],
  [/小熊|熊/, '🐻'],
  [/小鱼|金鱼|鱼/, '🐟'],
  [/青蛙|蛙/, '🐸'],
  [/蝴蝶/, '🦋'],
  [/蜜蜂/, '🐝'],
  [/苹果/, '🍎'],
  [/桃/, '🍑'],
  [/梨/, '🍐'],
  [/草莓/, '🍓'],
  [/橘|橙/, '🍊'],
  [/香蕉/, '🍌'],
  [/西瓜/, '🍉'],
  [/钢笔|铅笔|彩笔|画笔|笔/, '✏️'],
  [/书|本/, '📘'],
  [/花/, '🌸'],
  [/树/, '🌳'],
  [/星星|星/, '⭐'],
  [/气球/, '🎈'],
  [/汽车|小汽车|货车|公交车|车/, '🚗'],
  [/飞机/, '✈️'],
  [/足球|篮球|皮球|球/, '⚽'],
  [/糖/, '🍬'],
  [/蛋糕/, '🧁'],
  [/杯子|水杯|杯/, '🥤'],
  [/盒子|盒/, '📦'],
  [/小棒|木棒|棒/, '🪵'],
  [/小朋友|同学|学生|人/, '🧒'],
];

export function pickVisualEmoji(label: string): string {
  const s = (label || '').trim();
  if (!s) return '🔵';
  for (let i = 0; i < VISUAL_EMOJI_MAP.length; i += 1) {
    if (VISUAL_EMOJI_MAP[i][0].test(s)) {
      return VISUAL_EMOJI_MAP[i][1];
    }
  }
  return '🔵';
}

/* ============================================================================
 * 2. Shared HiDPI Canvas Drawing & Spring Helpers
 * ============================================================================ */

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function easeOutBack(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(c - 1, 3) + c1 * Math.pow(c - 1, 2);
}

function easeInOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  bg: string,
  border: string,
  text: string,
  textColor: string,
  font = '800 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
) {
  ctx.save();
  drawRoundRect(ctx, x, y, w, h, h / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  if (border) {
    ctx.strokeStyle = border;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.font = font;
  ctx.fillStyle = textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
  ctx.restore();
}

function drawEmojiAt(
  ctx: CanvasRenderingContext2D,
  emoji: string,
  x: number,
  y: number,
  sizePx: number,
  scale = 1,
  alpha = 1,
  withShadow = true
) {
  if (scale <= 0.01 || alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  if (withShadow) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.11)';
    ctx.beginPath();
    ctx.ellipse(x, y + sizePx * 0.44 * scale, sizePx * 0.36 * scale, sizePx * 0.12 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.font = `${Math.round(sizePx)}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(emoji, 0, 0);
  ctx.restore();
}

const RING_PALETTE: ReadonlyArray<{ stroke: string; fill: string; badgeBg: string; text: string }> = [
  { stroke: '#3b82f6', fill: 'rgba(59, 130, 246, 0.11)', badgeBg: '#2563eb', text: '#ffffff' },
  { stroke: '#10b981', fill: 'rgba(16, 185, 129, 0.11)', badgeBg: '#059669', text: '#ffffff' },
  { stroke: '#f59e0b', fill: 'rgba(245, 158, 11, 0.12)', badgeBg: '#d97706', text: '#ffffff' },
  { stroke: '#ec4899', fill: 'rgba(236, 72, 153, 0.11)', badgeBg: '#db2777', text: '#ffffff' },
  { stroke: '#8b5cf6', fill: 'rgba(139, 92, 246, 0.11)', badgeBg: '#7c3aed', text: '#ffffff' },
  { stroke: '#06b6d4', fill: 'rgba(6, 182, 212, 0.11)', badgeBg: '#0891b2', text: '#ffffff' },
];

/* ============================================================================
 * 3. Engine A: GroupMultiplesCanvas (Multiples Ring-Grouping & Equal Groups)
 * ============================================================================ */

export interface GroupMultiplesCanvasProps {
  payload: Record<string, unknown>;
  activeStep: number;
  stepRunNonce: number;
  animReady: boolean;
  isPlaying: boolean;
  onStepVisualDone?: () => void;
}

function normalizeGroupPayload(raw: Record<string, unknown>): GroupMultiplesPayload {
  if (Array.isArray(raw.pairs) && raw.pairs.length > 0) {
    const pairs: GroupMultiplePair[] = raw.pairs
      .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
      .map((p) => {
        const baseCount = Math.max(1, Number(p.baseCount) || 2);
        const groupSize = Math.max(1, Number(p.groupSize) || baseCount);
        const groups = Math.max(1, Number(p.groups) || 3);
        const targetCount = Math.max(1, Number(p.targetCount) || groups * groupSize);
        return {
          baseLabel: String(p.baseLabel || '标准量'),
          baseCount,
          targetLabel: String(p.targetLabel || '比较量'),
          targetCount,
          groupSize,
          groups,
          unit: String(p.unit || '只'),
        };
      });
    if (pairs.length > 0) {
      return { mode: 'multiples_pairs', pairs };
    }
  }
  if (raw.mode === 'equal_groups' || typeof raw.groupCount === 'number') {
    const groupCount = Math.max(1, Math.min(9, Number(raw.groupCount) || 3));
    const groupSize = Math.max(1, Math.min(16, Number(raw.groupSize) || 4));
    const total = Math.max(1, Number(raw.total) || groupCount * groupSize);
    return {
      mode: 'equal_groups',
      groupCount,
      groupSize,
      itemLabel: String(raw.itemLabel || '苹果'),
      containerLabel: String(raw.containerLabel || '盒'),
      unit: String(raw.unit || '个'),
      total,
      isDivision: Boolean(raw.isDivision),
      formula: typeof raw.formula === 'string' ? raw.formula : `${groupCount} × ${groupSize} = ${total}`,
    };
  }
  return {
    mode: 'multiples_pairs',
    pairs: [
      {
        baseLabel: '松鼠',
        baseCount: 2,
        targetLabel: '小鸡',
        targetCount: 8,
        groupSize: 2,
        groups: 4,
        unit: '只',
      },
    ],
  };
}

export const GroupMultiplesCanvas: React.FC<GroupMultiplesCanvasProps> = ({
  payload,
  activeStep,
  stepRunNonce,
  animReady,
  isPlaying,
  onStepVisualDone,
}) => {
  const normalized = useMemo(() => normalizeGroupPayload(payload), [payload]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [selectedPairIdx, setSelectedPairIdx] = useState<number>(0);
  const manualPinnedRef = useRef<boolean>(false);

  const elapsedMsRef = useRef<number>(0);
  const doneReportedKeyRef = useRef<string>('');
  const onStepVisualDoneRef = useRef(onStepVisualDone);
  onStepVisualDoneRef.current = onStepVisualDone;

  // Reset pair index on problem change
  useEffect(() => {
    setSelectedPairIdx(0);
    manualPinnedRef.current = false;
  }, [normalized]);

  // Reset step timer whenever step / runNonce changes
  useEffect(() => {
    elapsedMsRef.current = 0;
    doneReportedKeyRef.current = '';
    manualPinnedRef.current = false;
    if (activeStep < 2) {
      setSelectedPairIdx(0);
    }
  }, [activeStep, stepRunNonce]);

  const pairs = normalized.mode === 'multiples_pairs' ? normalized.pairs : [];
  const activePairIdx = pairs.length > 0 ? Math.min(selectedPairIdx, pairs.length - 1) : 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 720;
    const H = 318;
    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
      canvas.width = W * dpr;
      canvas.height = H * dpr;
    }

    let rafId = 0;
    let lastTs = performance.now();
    const stepKey = `${activeStep}|${stepRunNonce}`;

    const targetDurationMs = (() => {
      if (normalized.mode === 'multiples_pairs') {
        const pr = pairs[activePairIdx] ?? pairs[0];
        if (activeStep === 0) return 1250;
        if (activeStep === 1) return pr.groups * 420 + 750;
        if (activeStep === 2) {
          return pairs.length > 1 && !manualPinnedRef.current
            ? pairs.length * 1650 + 400
            : 1450;
        }
        return 900;
      }
      if (activeStep === 0) return 1150;
      if (activeStep === 1) return normalized.groupCount * 380 + 700;
      return 1350;
    })();

    const renderFrame = (now: number) => {
      const dt = Math.min(50, Math.max(0, now - lastTs));
      lastTs = now;

      if (animReady && isPlaying) {
        elapsedMsRef.current += dt;
        // Auto-carousel multiple pairs smoothly during Step 2 (推演)
        if (
          normalized.mode === 'multiples_pairs' &&
          pairs.length > 1 &&
          activeStep === 2 &&
          !manualPinnedRef.current
        ) {
          const autoIdx = Math.min(
            pairs.length - 1,
            Math.floor(elapsedMsRef.current / 1650)
          );
          if (autoIdx !== activePairIdx) {
            setSelectedPairIdx(autoIdx);
          }
        }
        if (
          elapsedMsRef.current >= targetDurationMs &&
          doneReportedKeyRef.current !== stepKey
        ) {
          doneReportedKeyRef.current = stepKey;
          onStepVisualDoneRef.current?.();
        }
      }

      const elapsed = elapsedMsRef.current;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, W, H);

      // Soft warm meadow card background
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#f0fdf4');
      bg.addColorStop(0.65, '#fefce8');
      bg.addColorStop(1, '#ecfdf5');
      drawRoundRect(ctx, 0, 0, W, H, 16);
      ctx.fillStyle = bg;
      ctx.fill();

      // Gentle rolling grass ribbon at bottom
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, H - 46);
      ctx.quadraticCurveTo(W * 0.25, H - 62, W * 0.52, H - 44);
      ctx.quadraticCurveTo(W * 0.78, H - 28, W, H - 48);
      ctx.lineTo(W, H);
      ctx.lineTo(0, H);
      ctx.closePath();
      ctx.fillStyle = 'rgba(134, 239, 172, 0.28)';
      ctx.fill();
      ctx.restore();

      if (normalized.mode === 'multiples_pairs') {
        const pair = pairs[activePairIdx] ?? pairs[0];
        const baseEmoji = pickVisualEmoji(pair.baseLabel);
        const targetEmoji = pickVisualEmoji(pair.targetLabel);

        // ---- Row 1: Standard Base Group ----
        const row1Y = 82;
        drawPill(
          ctx,
          16,
          row1Y - 19,
          126,
          38,
          '#ffffff',
          '#fcd34d',
          `${baseEmoji} ${pair.baseLabel} ${pair.baseCount}${pair.unit}`,
          '#92400e',
          '800 13.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
        );

        const baseAreaX = 166;
        const compactBase = pair.baseCount > 6;
        const baseSlotW = compactBase ? 92 : Math.min(44, Math.floor(240 / Math.max(1, pair.baseCount)));
        const baseGroupW = compactBase ? 96 : Math.max(54, pair.baseCount * baseSlotW + 18);

        // Golden dashed standard-unit box on Step >= 1
        if (activeStep >= 1) {
          const boxAlpha = Math.min(1, elapsed / 380);
          ctx.save();
          ctx.globalAlpha = activeStep === 1 ? boxAlpha : 1;
          drawRoundRect(ctx, baseAreaX - 8, row1Y - 30, baseGroupW + 16, 60, 14);
          ctx.fillStyle = 'rgba(254, 243, 199, 0.72)';
          ctx.fill();
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = '#f59e0b';
          ctx.lineWidth = 2.4;
          ctx.stroke();
          ctx.setLineDash([]);
          drawPill(
            ctx,
            baseAreaX - 4,
            row1Y - 56,
            148,
            24,
            '#f59e0b',
            '',
            `1 份标准量（${pair.baseCount}${pair.unit}）`,
            '#ffffff',
            '800 11.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
          );
          ctx.restore();
        }

        if (compactBase) {
          const tPop = activeStep === 0 ? easeOutBack(Math.min(1, elapsed / 450)) : 1;
          drawEmojiAt(ctx, baseEmoji, baseAreaX + 26, row1Y, 32, tPop);
          drawPill(ctx, baseAreaX + 52, row1Y - 13, 44, 26, '#fef3c7', '#f59e0b', `×${pair.baseCount}`, '#92400e', '900 13px ui-monospace, Menlo, monospace');
        } else {
          for (let i = 0; i < pair.baseCount; i += 1) {
            const popT =
              activeStep === 0
                ? easeOutBack(Math.max(0, Math.min(1, (elapsed - i * 90) / 360)))
                : 1;
            const cx = baseAreaX + 10 + i * baseSlotW + baseSlotW / 2;
            const hop =
              activeStep >= 2 ? -Math.abs(Math.sin(elapsed / 320 + i * 0.4)) * 4 : 0;
            drawEmojiAt(ctx, baseEmoji, cx, row1Y + hop, 32, popT);
          }
        }

        // Subtle divider line
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(20, 134);
        ctx.lineTo(W - 20, 134);
        ctx.stroke();
        ctx.restore();

        // ---- Row 2: Target Multiple Groups ----
        const row2Y = 196;
        drawPill(
          ctx,
          16,
          row2Y - 19,
          126,
          38,
          '#ffffff',
          '#93c5fd',
          `${targetEmoji} ${pair.targetLabel} ${pair.targetCount}${pair.unit}`,
          '#1e3a8a',
          '800 13.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
        );

        const availW = W - 178;
        const maxGroupsVisible = Math.min(pair.groups, 8);
        const gapBetweenGroups = maxGroupsVisible > 5 ? 8 : 12;
        const groupBoxW = Math.floor(
          (availW - gapBetweenGroups * (maxGroupsVisible - 1)) / maxGroupsVisible
        );
        const compactPerGroup = pair.groupSize > 4 || groupBoxW < pair.groupSize * 28;

        for (let g = 0; g < maxGroupsVisible; g += 1) {
          const gx = 160 + g * (groupBoxW + gapBetweenGroups);
          const pal = RING_PALETTE[g % RING_PALETTE.length];

          // Determine ring visibility (Step 1 lights up every 420ms; Step 2+ all visible)
          const ringProgress =
            activeStep === 1
              ? Math.max(0, Math.min(1, (elapsed - (g * 420 + 180)) / 320))
              : activeStep >= 2
                ? 1
                : 0;
          const ringHop =
            activeStep >= 2
              ? -Math.abs(Math.sin(elapsed / 280 - g * 0.45)) * 5
              : ringProgress > 0 && ringProgress < 1
                ? -Math.sin(ringProgress * Math.PI) * 6
                : 0;

          // Colored dashed ring + floating badge
          if (ringProgress > 0) {
            ctx.save();
            ctx.globalAlpha = ringProgress;
            drawRoundRect(ctx, gx, row2Y - 30 + ringHop, groupBoxW, 60, 14);
            ctx.fillStyle = pal.fill;
            ctx.fill();
            ctx.setLineDash([6, 4]);
            ctx.strokeStyle = pal.stroke;
            ctx.lineWidth = 2.4;
            ctx.stroke();
            ctx.setLineDash([]);

            const badgeText = `第 ${g + 1} 个 ${pair.groupSize}`;
            const badgeW = Math.min(groupBoxW + 8, 76);
            const badgeScale = easeOutBack(ringProgress);
            ctx.save();
            ctx.translate(gx + groupBoxW / 2, row2Y - 44 + ringHop);
            ctx.scale(badgeScale, badgeScale);
            drawPill(
              ctx,
              -badgeW / 2,
              -11,
              badgeW,
              22,
              pal.badgeBg,
              '',
              badgeText,
              pal.text,
              '800 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
            );
            ctx.restore();
            ctx.restore();
          }

          // Target icons inside each group
          if (compactPerGroup) {
            const popT =
              activeStep === 0
                ? easeOutBack(Math.max(0, Math.min(1, (elapsed - g * 95) / 360)))
                : 1;
            const iconSize = Math.min(28, Math.max(20, groupBoxW * 0.32));
            drawEmojiAt(ctx, targetEmoji, gx + groupBoxW * 0.34, row2Y + ringHop, iconSize, popT);
            ctx.save();
            ctx.globalAlpha = Math.max(0, Math.min(1, popT));
            ctx.font = '900 13px ui-monospace, Menlo, monospace';
            ctx.fillStyle = '#0f172a';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(`×${pair.groupSize}`, gx + groupBoxW * 0.72, row2Y + ringHop + 1);
            ctx.restore();
          } else {
            const itemStep = groupBoxW / pair.groupSize;
            const iconSize = Math.min(30, Math.max(20, itemStep * 0.76));
            for (let k = 0; k < pair.groupSize; k += 1) {
              const globalIdx = g * pair.groupSize + k;
              const popT =
                activeStep === 0
                  ? easeOutBack(Math.max(0, Math.min(1, (elapsed - globalIdx * 65) / 340)))
                  : 1;
              const ix = gx + itemStep * (k + 0.5);
              drawEmojiAt(ctx, targetEmoji, ix, row2Y + ringHop, iconSize, popT);
            }
          }
        }

        // ---- Bottom Conclusion Banner (Step >= 2) ----
        if (activeStep >= 2) {
          const bannerT = easeOutBack(Math.min(1, elapsed / 450));
          const summaryText = `${pair.targetLabel}有 ${pair.groups} 个 ${pair.groupSize}${pair.unit} → 是${pair.baseLabel}的 ${pair.groups} 倍！（${pair.targetCount} ÷ ${pair.baseCount} = ${pair.groups}）`;
          ctx.save();
          ctx.translate(W / 2, H - 30);
          ctx.scale(Math.min(1.02, bannerT), Math.min(1.02, bannerT));
          drawPill(
            ctx,
            -316,
            -19,
            632,
            38,
            '#059669',
            '#34d399',
            summaryText,
            '#ffffff',
            '800 14.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
          );
          ctx.restore();
        } else if (activeStep === 1) {
          drawPill(
            ctx,
            W / 2 - 190,
            H - 42,
            380,
            28,
            'rgba(255,255,255,0.92)',
            '#cbd5e1',
            `每 ${pair.groupSize}${pair.unit} 圈成 1 份，数一数一共圈出几份！`,
            '#334155',
            '700 12.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
          );
        }
      } else {
        // ---- Mode B: Equal Groups (Boxes / Plates Multiplication & Division) ----
        const { groupCount, groupSize, itemLabel, containerLabel = '盒', unit, total, isDivision, formula } =
          normalized;
        const itemEmoji = pickVisualEmoji(itemLabel);
        const headerText = isDivision
          ? `共 ${total}${unit}${itemLabel}，平均分进 ${groupCount} 个${containerLabel}`
          : `${groupCount}${containerLabel}${itemLabel}，每${containerLabel} ${groupSize}${unit}`;

        drawPill(
          ctx,
          W / 2 - 190,
          14,
          380,
          30,
          '#ffffff',
          '#bfdbfe',
          `${itemEmoji} ${headerText}`,
          '#1e3a8a',
          '800 13px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
        );

        const cols = groupCount <= 4 ? groupCount : Math.ceil(groupCount / 2);
        const rows = groupCount <= 4 ? 1 : 2;
        const boxGapX = 14;
        const boxGapY = 14;
        const boxW = Math.min(156, Math.floor((W - 44 - boxGapX * (cols - 1)) / cols));
        const boxH = rows === 1 ? 148 : 88;
        const startY = rows === 1 ? 76 : 60;

        for (let g = 0; g < groupCount; g += 1) {
          const r = Math.floor(g / cols);
          const c = g % cols;
          const rowCols = r === rows - 1 ? groupCount - r * cols : cols;
          const rowTotalW = rowCols * boxW + (rowCols - 1) * boxGapX;
          const gx = (W - rowTotalW) / 2 + c * (boxW + boxGapX);
          const gy = startY + r * (boxH + boxGapY);
          const pal = RING_PALETTE[g % RING_PALETTE.length];

          const boxPop =
            activeStep === 0
              ? easeOutBack(Math.max(0, Math.min(1, (elapsed - g * 110) / 360)))
              : 1;
          const bounceY =
            activeStep >= 2 ? -Math.abs(Math.sin(elapsed / 300 - g * 0.5)) * 4 : 0;

          ctx.save();
          ctx.translate(gx + boxW / 2, gy + boxH / 2 + bounceY);
          ctx.scale(boxPop, boxPop);
          drawRoundRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, 14);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = pal.stroke;
          ctx.lineWidth = 2.2;
          ctx.stroke();

          // Box header tag
          drawPill(
            ctx,
            -boxW / 2 + 8,
            -boxH / 2 + 6,
            boxW - 16,
            22,
            pal.fill,
            '',
            `第 ${g + 1} ${containerLabel}`,
            pal.badgeBg,
            '800 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
          );

          // Items appear inside boxes in Step >= 1 (or already shown for multiplication in Step 0)
          const showItemsProgress =
            activeStep === 0 && isDivision
              ? 0
              : activeStep === 1
                ? Math.max(0, Math.min(1, (elapsed - (g * 380 + 120)) / 360))
                : 1;

          if (showItemsProgress > 0) {
            if (groupSize > 6 || rows === 2) {
              drawEmojiAt(ctx, itemEmoji, -16, 12, 26, easeOutBack(showItemsProgress), 1, false);
              ctx.font = '900 14px ui-monospace, Menlo, monospace';
              ctx.fillStyle = '#0f172a';
              ctx.textAlign = 'left';
              ctx.textBaseline = 'middle';
              ctx.fillText(`×${groupSize}${unit}`, 4, 13);
            } else {
              const perRow = Math.min(3, groupSize);
              const itemRows = Math.ceil(groupSize / perRow);
              for (let k = 0; k < groupSize; k += 1) {
                const ir = Math.floor(k / perRow);
                const ic = k % perRow;
                const ix = (ic - (Math.min(perRow, groupSize - ir * perRow) - 1) / 2) * 32;
                const iy = (ir - (itemRows - 1) / 2) * 32 + 16;
                drawEmojiAt(ctx, itemEmoji, ix, iy, 24, easeOutBack(showItemsProgress), 1, false);
              }
            }
          } else {
            ctx.font = '700 12px -apple-system, sans-serif';
            ctx.fillStyle = '#94a3b8';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText('等待平均分…', 0, 14);
          }

          ctx.restore();
        }

        if (activeStep >= 2) {
          const bannerT = easeOutBack(Math.min(1, elapsed / 450));
          const summaryText = isDivision
            ? `${formula || `${total} ÷ ${groupCount} = ${groupSize}`}（每${containerLabel}正好 ${groupSize}${unit}！）`
            : `${formula || `${groupCount} × ${groupSize} = ${total}`}（一共 ${total}${unit}${itemLabel}！）`;
          ctx.save();
          ctx.translate(W / 2, H - 28);
          ctx.scale(Math.min(1.02, bannerT), Math.min(1.02, bannerT));
          drawPill(
            ctx,
            -270,
            -18,
            540,
            36,
            '#059669',
            '#34d399',
            summaryText,
            '#ffffff',
            '800 14.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
          );
          ctx.restore();
        }
      }

      ctx.restore();
      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [normalized, pairs, activePairIdx, activeStep, stepRunNonce, animReady, isPlaying]);

  return (
    <div
      data-testid="planar-group-multiples"
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        background: '#ffffff',
        borderRadius: 14,
        border: '1px solid #e2e8f0',
        padding: 10,
      }}
    >
      {/* Multi-pair switcher pills when problem has 2~3 comparison groups */}
      {pairs.length > 1 && (
        <div
          data-testid="multiples-pair-tabs"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 6,
            justifyContent: 'center',
          }}
        >
          {pairs.map((pr, idx) => {
            const active = idx === activePairIdx;
            const circled = idx === 0 ? '①' : idx === 1 ? '②' : '③';
            return (
              <button
                key={`${pr.baseLabel}-${pr.targetLabel}-${idx}`}
                type="button"
                data-testid={`multiples-pair-tab-${idx}`}
                onClick={() => {
                  manualPinnedRef.current = true;
                  setSelectedPairIdx(idx);
                }}
                style={{
                  border: active ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                  background: active ? '#eff6ff' : '#f8fafc',
                  color: active ? '#1d4ed8' : '#475569',
                  borderRadius: 999,
                  padding: '4px 10px',
                  fontSize: 12,
                  fontWeight: active ? 800 : 700,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                {circled} {pickVisualEmoji(pr.baseLabel)}
                {pr.baseLabel}和{pickVisualEmoji(pr.targetLabel)}
                {pr.targetLabel}
              </button>
            );
          })}
        </div>
      )}

      <canvas
        ref={canvasRef}
        style={{
          width: '100%',
          height: 'auto',
          borderRadius: 12,
          display: 'block',
        }}
      />
    </div>
  );
};

/* ============================================================================
 * 4. Engine B: ObjectActionCanvas (Count / Add / Sub / Compare 1-to-1)
 * ============================================================================ */

export interface ObjectActionCanvasProps {
  payload: Record<string, unknown>;
  activeStep: number;
  stepRunNonce: number;
  animReady: boolean;
  isPlaying: boolean;
  onStepVisualDone?: () => void;
}

function normalizeObjectActionPayload(raw: Record<string, unknown>): ObjectActionPayload {
  const kindRaw = String(raw.actionKind || 'count');
  const actionKind: ObjectActionPayload['actionKind'] =
    kindRaw === 'add' || kindRaw === 'sub' || kindRaw === 'compare' ? kindRaw : 'count';
  const countA = Math.max(1, Math.min(80, Number(raw.countA) || 4));
  const countB = Math.max(0, Math.min(80, Number(raw.countB) || (actionKind === 'count' ? 0 : 2)));
  const result =
    typeof raw.result === 'number'
      ? raw.result
      : actionKind === 'add'
        ? countA + countB
        : actionKind === 'sub'
          ? Math.max(0, countA - countB)
          : actionKind === 'compare'
            ? Math.abs(countA - countB)
            : countA;
  return {
    actionKind,
    itemLabel: String(raw.itemLabel || '小兔'),
    itemLabelB: typeof raw.itemLabelB === 'string' ? raw.itemLabelB : undefined,
    countA,
    countB,
    unit: String(raw.unit || '只'),
    result,
    formula: typeof raw.formula === 'string' ? raw.formula : undefined,
    askTaken: Boolean(raw.askTaken),
  };
}

/** Computes neat non-overlapping coordinates for <=12 individual items or 10-bundles + singles */
interface VisualToken {
  isTenBundle: boolean;
  x: number;
  y: number;
  index: number;
}

function layoutVisualTokens(
  count: number,
  centerX: number,
  centerY: number,
  maxWidth: number
): VisualToken[] {
  const tokens: VisualToken[] = [];
  if (count <= 12) {
    const perRow = count <= 6 ? count : Math.ceil(count / 2);
    const rows = Math.ceil(count / perRow);
    const stepX = Math.min(54, maxWidth / Math.max(1, perRow));
    const stepY = rows === 1 ? 0 : 50;
    for (let i = 0; i < count; i += 1) {
      const r = Math.floor(i / perRow);
      const c = i % perRow;
      const colsInRow = r === rows - 1 ? count - r * perRow : perRow;
      const x = centerX + (c - (colsInRow - 1) / 2) * stepX;
      const y = centerY + (r - (rows - 1) / 2) * stepY;
      tokens.push({ isTenBundle: false, x, y, index: i });
    }
    return tokens;
  }

  // > 12: render ten-bundles + remaining single units so canvas stays spacious & zero-overlap!
  const tens = Math.floor(count / 10);
  const ones = count % 10;
  const totalSlots = tens + ones;
  const perRow = Math.min(8, totalSlots);
  const rows = Math.ceil(totalSlots / perRow);
  const stepX = Math.min(64, maxWidth / Math.max(1, perRow));
  const stepY = rows === 1 ? 0 : 52;
  for (let i = 0; i < totalSlots; i += 1) {
    const r = Math.floor(i / perRow);
    const c = i % perRow;
    const colsInRow = r === rows - 1 ? totalSlots - r * perRow : perRow;
    tokens.push({
      isTenBundle: i < tens,
      x: centerX + (c - (colsInRow - 1) / 2) * stepX,
      y: centerY + (r - (rows - 1) / 2) * stepY,
      index: i,
    });
  }
  return tokens;
}

function drawToken(
  ctx: CanvasRenderingContext2D,
  tok: VisualToken,
  emoji: string,
  scale = 1,
  alpha = 1,
  sizePx = 34
) {
  if (tok.isTenBundle) {
    if (scale <= 0.01 || alpha <= 0.01) return;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.translate(tok.x, tok.y);
    ctx.scale(scale, scale);
    drawRoundRect(ctx, -26, -18, 52, 36, 11);
    ctx.fillStyle = '#fef3c7';
    ctx.fill();
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2;
    ctx.stroke();
    drawEmojiAt(ctx, emoji, -10, 0, 20, 1, 1, false);
    ctx.font = '900 12px ui-monospace, Menlo, monospace';
    ctx.fillStyle = '#92400e';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('×10', 2, 1);
    ctx.restore();
    return;
  }
  drawEmojiAt(ctx, emoji, tok.x, tok.y, sizePx, scale, alpha, true);
}

export const ObjectActionCanvas: React.FC<ObjectActionCanvasProps> = ({
  payload,
  activeStep,
  stepRunNonce,
  animReady,
  isPlaying,
  onStepVisualDone,
}) => {
  const data = useMemo(() => normalizeObjectActionPayload(payload), [payload]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const elapsedMsRef = useRef<number>(0);
  const doneReportedKeyRef = useRef<string>('');
  const onStepVisualDoneRef = useRef(onStepVisualDone);
  onStepVisualDoneRef.current = onStepVisualDone;

  useEffect(() => {
    elapsedMsRef.current = 0;
    doneReportedKeyRef.current = '';
  }, [activeStep, stepRunNonce]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 720;
    const H = 296;
    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
      canvas.width = W * dpr;
      canvas.height = H * dpr;
    }

    let rafId = 0;
    let lastTs = performance.now();
    const stepKey = `${activeStep}|${stepRunNonce}`;
    const emojiA = pickVisualEmoji(data.itemLabel);
    const emojiB = pickVisualEmoji(data.itemLabelB || data.itemLabel);

    const targetDurationMs = (() => {
      if (activeStep === 0) return 1150;
      if (data.actionKind === 'count') {
        const visualN = Math.min(12, data.countA);
        return activeStep === 1 ? visualN * 520 + 500 : 1200;
      }
      if (data.actionKind === 'compare') {
        const pairsCount = Math.min(10, Math.min(data.countA, data.countB));
        return activeStep === 1 ? pairsCount * 220 + 600 : 1350;
      }
      return activeStep === 1 ? 1150 : 1450;
    })();

    const renderFrame = (now: number) => {
      const dt = Math.min(50, Math.max(0, now - lastTs));
      lastTs = now;

      if (animReady && isPlaying) {
        elapsedMsRef.current += dt;
        if (
          elapsedMsRef.current >= targetDurationMs &&
          doneReportedKeyRef.current !== stepKey
        ) {
          doneReportedKeyRef.current = stepKey;
          onStepVisualDoneRef.current?.();
        }
      }

      const elapsed = elapsedMsRef.current;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, W, H);

      // Sunny sky + warm grass meadow backdrop
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, '#eff6ff');
      sky.addColorStop(0.58, '#f8fafc');
      sky.addColorStop(1, '#dcfce7');
      drawRoundRect(ctx, 0, 0, W, H, 16);
      ctx.fillStyle = sky;
      ctx.fill();

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, H - 52);
      ctx.quadraticCurveTo(W * 0.3, H - 72, W * 0.62, H - 50);
      ctx.quadraticCurveTo(W * 0.85, H - 36, W, H - 56);
      ctx.lineTo(W, H);
      ctx.lineTo(0, H);
      ctx.closePath();
      ctx.fillStyle = 'rgba(134, 239, 172, 0.36)';
      ctx.fill();
      ctx.restore();

      if (data.actionKind === 'count') {
        // ---- COUNT: Hopping items + warm golden spotlight numbering 1, 2, ... ----
        const tokens = layoutVisualTokens(data.countA, W / 2, 142, W - 120);
        const activeSpotlightIdx =
          activeStep >= 1
            ? Math.min(tokens.length - 1, Math.floor(elapsed / 520))
            : -1;
        const countedUpTo =
          activeStep === 1
            ? Math.min(tokens.length, Math.floor(elapsed / 520) + 1)
            : activeStep >= 2
              ? tokens.length
              : 0;

        for (let i = 0; i < tokens.length; i += 1) {
          const tok = tokens[i];
          const popT =
            activeStep === 0
              ? easeOutBack(Math.max(0, Math.min(1, (elapsed - i * 130) / 400)))
              : 1;
          const isLit = activeStep === 1 && i === activeSpotlightIdx;
          const hop = isLit
            ? -Math.abs(Math.sin(elapsed / 160)) * 12
            : activeStep >= 2
              ? -Math.abs(Math.sin(elapsed / 320 + i * 0.5)) * 4
              : 0;

          // Golden spotlight aura behind currently counted item
          if (isLit) {
            ctx.save();
            const grad = ctx.createRadialGradient(tok.x, tok.y + hop, 6, tok.x, tok.y + hop, 40);
            grad.addColorStop(0, 'rgba(250, 204, 21, 0.55)');
            grad.addColorStop(1, 'rgba(250, 204, 21, 0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(tok.x, tok.y + hop, 40, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }

          drawToken(ctx, { ...tok, y: tok.y + hop }, emojiA, popT, 1, tokens.length <= 6 ? 44 : 34);

          // Numbered count bubble above each counted item
          if (i < countedUpTo) {
            const labelNum = tok.isTenBundle ? (i + 1) * 10 : data.countA > 12 ? Math.floor(data.countA / 10) * 10 + (i - Math.floor(data.countA / 10) + 1) : i + 1;
            ctx.save();
            ctx.beginPath();
            ctx.arc(tok.x, tok.y - 38 + hop, 14, 0, Math.PI * 2);
            ctx.fillStyle = isLit ? '#f59e0b' : '#2563eb';
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.font = '900 13px ui-monospace, Menlo, monospace';
            ctx.fillStyle = '#ffffff';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(labelNum), tok.x, tok.y - 37.5 + hop);
            ctx.restore();
          }
        }

        if (activeStep >= 2) {
          drawPill(
            ctx,
            W / 2 - 210,
            H - 46,
            420,
            34,
            '#059669',
            '#34d399',
            `一个一个数，一共有 ${data.result} ${data.unit}${data.itemLabel}！`,
            '#ffffff',
            '800 14.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
          );
        } else {
          drawPill(
            ctx,
            W / 2 - 170,
            16,
            340,
            28,
            '#ffffff',
            '#fde68a',
            activeStep === 0
              ? `${emojiA} 看看草地上出现了哪些${data.itemLabel}？`
              : `✨ 跟着聚光圈一个一个点名数！`,
            '#92400e',
            '800 12.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
          );
        }
      } else if (data.actionKind === 'add') {
        // ---- ADD: Left & Right piles -> Brace highlight -> Smooth glide merge into total ----
        const mergeT = activeStep >= 2 ? easeInOutCubic(Math.min(1, elapsed / 1050)) : 0;
        const leftCX = 195 + mergeT * 75;
        const rightCX = 525 - mergeT * 75;
        const cy = 132;

        // Soft group boxes before merge / unified green total box on merge
        if (mergeT < 0.7) {
          ctx.save();
          ctx.globalAlpha = 1 - mergeT;
          drawRoundRect(ctx, 42, 58, 304, 146, 16);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
          ctx.fill();
          ctx.strokeStyle = '#93c5fd';
          ctx.lineWidth = 2;
          ctx.stroke();

          drawRoundRect(ctx, 374, 58, 304, 146, 16);
          ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
          ctx.fill();
          ctx.strokeStyle = '#fcd34d';
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.restore();

          drawPill(ctx, 130, 32, 130, 26, '#eff6ff', '#93c5fd', `${data.itemLabel} ${data.countA}${data.unit}`, '#1d4ed8');
          drawPill(
            ctx,
            462,
            32,
            130,
            26,
            '#fffbeb',
            '#fcd34d',
            `${data.itemLabelB || '又来'} ${data.countB}${data.unit}`,
            '#b45309'
          );
        }

        if (mergeT > 0.25) {
          ctx.save();
          ctx.globalAlpha = Math.min(1, (mergeT - 0.25) / 0.65);
          drawRoundRect(ctx, 76, 52, W - 152, 158, 18);
          ctx.fillStyle = 'rgba(236, 253, 245, 0.9)';
          ctx.fill();
          ctx.strokeStyle = '#10b981';
          ctx.lineWidth = 2.6;
          ctx.stroke();
          ctx.restore();
        }

        const tokensA = layoutVisualTokens(data.countA, leftCX, cy, 240);
        const tokensB = layoutVisualTokens(data.countB, rightCX, cy, 240);

        tokensA.forEach((tok, i) => {
          const pop = activeStep === 0 ? easeOutBack(Math.max(0, Math.min(1, (elapsed - i * 70) / 340))) : 1;
          drawToken(ctx, tok, emojiA, pop, 1, 32);
        });
        tokensB.forEach((tok, i) => {
          const pop = activeStep === 0 ? easeOutBack(Math.max(0, Math.min(1, (elapsed - (i + 3) * 70) / 340))) : 1;
          const arcY = activeStep >= 2 ? -Math.sin(mergeT * Math.PI) * 18 : 0;
          drawToken(ctx, { ...tok, y: tok.y + arcY }, emojiB, pop, 1, 32);
        });

        // Step 1 curly bracket cue underneath
        if (activeStep === 1) {
          const braceT = easeInOutCubic(Math.min(1, elapsed / 700));
          ctx.save();
          ctx.strokeStyle = '#10b981';
          ctx.lineWidth = 3;
          ctx.beginPath();
          const xL = 70;
          const xR = 70 + (W - 140) * braceT;
          ctx.moveTo(xL, 214);
          ctx.quadraticCurveTo(xL, 228, xL + 18, 228);
          ctx.lineTo(xR - 18, 228);
          ctx.quadraticCurveTo(xR, 228, xR, 214);
          ctx.stroke();
          ctx.restore();
          drawPill(ctx, W / 2 - 125, 236, 250, 30, '#d1fae5', '#10b981', '合起来一共是多少？（用加法）', '#065f46');
        }

        if (activeStep >= 2) {
          drawPill(
            ctx,
            W / 2 - 210,
            H - 46,
            420,
            34,
            '#059669',
            '#34d399',
            `合起来：${data.formula || `${data.countA} + ${data.countB} = ${data.result}`}（${data.unit}）`,
            '#ffffff',
            '800 15px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
          );
        }
      } else if (data.actionKind === 'sub') {
        // ---- SUB: Total neatly arranged -> Dashed frame on taken -> Arc fly-away + ghost trail ----
        const totalTokens = layoutVisualTokens(data.countA, W / 2, 134, W - 140);
        // Decide how many tokens represent the taken-away subset
        const flyCountTokens =
          data.countA <= 12
            ? Math.min(totalTokens.length, data.countB)
            : Math.max(1, Math.min(totalTokens.length - 1, Math.round((data.countB / data.countA) * totalTokens.length)));
        const keepCountTokens = Math.max(0, totalTokens.length - flyCountTokens);
        const flyT = activeStep >= 2 ? easeInOutCubic(Math.min(1, elapsed / 1150)) : 0;

        // Top badge
        drawPill(
          ctx,
          W / 2 - 175,
          16,
          350,
          28,
          '#ffffff',
          '#cbd5e1',
          `${emojiA} 原来一共有 ${data.countA}${data.unit}${data.itemLabel}`,
          '#1e293b'
        );

        // Compute bounding box of taken-away tokens for Step 1 coral frame
        const takenTokens = totalTokens.slice(keepCountTokens);
        if (activeStep >= 1 && takenTokens.length > 0) {
          const minX = Math.min(...takenTokens.map((t) => t.x)) - 26;
          const maxX = Math.max(...takenTokens.map((t) => t.x)) + 26;
          const minY = Math.min(...takenTokens.map((t) => t.y)) - 26;
          const maxY = Math.max(...takenTokens.map((t) => t.y)) + 26;

          ctx.save();
          ctx.globalAlpha = activeStep === 1 ? Math.min(1, elapsed / 400) : 0.45;
          drawRoundRect(ctx, minX, minY, maxX - minX, maxY - minY, 14);
          ctx.fillStyle = 'rgba(254, 226, 226, 0.55)';
          ctx.fill();
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = 2.2;
          ctx.stroke();
          ctx.setLineDash([]);
          drawPill(
            ctx,
            (minX + maxX) / 2 - 66,
            minY - 26,
            132,
            22,
            '#ef4444',
            '',
            `拿走/飞走 ${data.countB}${data.unit}`,
            '#ffffff',
            '800 11px -apple-system, sans-serif'
          );
          ctx.restore();
        }

        // Draw remaining tokens (cheerful hop on Step >= 2)
        for (let i = 0; i < keepCountTokens; i += 1) {
          const tok = totalTokens[i];
          const pop = activeStep === 0 ? easeOutBack(Math.max(0, Math.min(1, (elapsed - i * 60) / 340))) : 1;
          const hop = activeStep >= 2 ? -Math.abs(Math.sin(elapsed / 300 + i * 0.4)) * 4 : 0;
          drawToken(ctx, { ...tok, y: tok.y + hop }, emojiA, pop, 1, 34);
        }

        // Draw taken tokens: ghost outline at origin + smooth parabolic fly-away arc on Step >= 2
        for (let j = 0; j < takenTokens.length; j += 1) {
          const tok = takenTokens[j];
          const pop =
            activeStep === 0
              ? easeOutBack(Math.max(0, Math.min(1, (elapsed - (keepCountTokens + j) * 60) / 340)))
              : 1;

          if (flyT > 0.05) {
            // Dashed ghost outline left behind
            ctx.save();
            ctx.setLineDash([4, 4]);
            ctx.strokeStyle = 'rgba(239, 68, 68, 0.45)';
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(tok.x, tok.y, 16, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          const dx = flyT * 115;
          const dy = -flyT * 68 - Math.sin(flyT * Math.PI) * 32;
          const fade = Math.max(0.28, 1 - flyT * 0.65);
          drawToken(ctx, { ...tok, x: tok.x + dx, y: tok.y + dy }, emojiA, pop * (1 - flyT * 0.15), fade, 34);
        }

        if (activeStep >= 2) {
          const remainCount = Math.max(0, data.countA - data.countB);
          const msg = data.askTaken
            ? `拿走了 ${data.countB}${data.unit}！（${data.formula || `${data.countA} - ${remainCount} = ${data.countB}`}，还剩 ${remainCount}${data.unit}）`
            : `还剩 ${remainCount}${data.unit}！（${data.formula || `${data.countA} - ${data.countB} = ${remainCount}`}）`;
          drawPill(
            ctx,
            W / 2 - 235,
            H - 46,
            470,
            34,
            '#059669',
            '#34d399',
            msg,
            '#ffffff',
            '800 14px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
          );
        }
      } else {
        // ---- COMPARE: Two aligned rows + 1-to-1 emerald pairing lines + orange surplus highlight ----
        const hi = Math.max(data.countA, data.countB);
        const lo = Math.min(data.countA, data.countB);
        const diff = hi - lo;
        const rowTopY = 82;
        const rowBotY = 188;

        drawPill(ctx, 16, rowTopY - 18, 120, 36, '#ffffff', '#93c5fd', `${emojiA} ${data.itemLabel} ${hi}${data.unit}`, '#1e3a8a');
        drawPill(
          ctx,
          16,
          rowBotY - 18,
          120,
          36,
          '#ffffff',
          '#fcd34d',
          `${emojiB} ${data.itemLabelB || '另一组'} ${lo}${data.unit}`,
          '#92400e'
        );

        const compactScale = hi > 10;
        const visualHi = compactScale ? 10 : hi;
        const visualLo = compactScale ? Math.max(1, Math.min(visualHi - 1, Math.round((lo / hi) * visualHi))) : lo;
        const availW = W - 180;
        const colStep = Math.min(52, availW / Math.max(1, visualHi));
        const startX = 166 + colStep / 2;

        // Draw 1-to-1 vertical emerald pairing dashed lines on Step >= 1
        if (activeStep >= 1) {
          const pairsVisible =
            activeStep === 1
              ? Math.min(visualLo, Math.floor(elapsed / 210) + 1)
              : visualLo;
          for (let i = 0; i < pairsVisible; i += 1) {
            const cx = startX + i * colStep;
            ctx.save();
            ctx.setLineDash([4, 4]);
            ctx.strokeStyle = '#10b981';
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(cx, rowTopY + 20);
            ctx.lineTo(cx, rowBotY - 20);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.fillStyle = '#10b981';
            ctx.beginPath();
            ctx.arc(cx, (rowTopY + rowBotY) / 2, 4, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }

        // Surplus orange highlight box on Step >= 2
        if (activeStep >= 2 && visualHi > visualLo) {
          const sx = startX + visualLo * colStep - colStep * 0.45;
          const sw = (visualHi - visualLo) * colStep;
          const boxT = Math.min(1, elapsed / 400);
          ctx.save();
          ctx.globalAlpha = boxT;
          drawRoundRect(ctx, sx, rowTopY - 30, sw, 60, 14);
          ctx.fillStyle = 'rgba(255, 237, 213, 0.82)';
          ctx.fill();
          ctx.setLineDash([6, 4]);
          ctx.strokeStyle = '#f97316';
          ctx.lineWidth = 2.5;
          ctx.stroke();
          ctx.setLineDash([]);
          drawPill(
            ctx,
            sx + sw / 2 - 52,
            rowTopY - 56,
            104,
            24,
            '#ea580c',
            '',
            `多出 ${diff}${data.unit}`,
            '#ffffff',
            '800 11.5px -apple-system, sans-serif'
          );
          ctx.restore();
        }

        // Top row icons
        for (let i = 0; i < visualHi; i += 1) {
          const pop = activeStep === 0 ? easeOutBack(Math.max(0, Math.min(1, (elapsed - i * 65) / 340))) : 1;
          const isSurplus = i >= visualLo;
          const hop = activeStep >= 2 && isSurplus ? -Math.abs(Math.sin(elapsed / 250 + i * 0.4)) * 6 : 0;
          drawEmojiAt(ctx, emojiA, startX + i * colStep, rowTopY + hop, 30, pop);
        }

        // Bottom row icons
        for (let i = 0; i < visualLo; i += 1) {
          const pop = activeStep === 0 ? easeOutBack(Math.max(0, Math.min(1, (elapsed - (i + 2) * 65) / 340))) : 1;
          drawEmojiAt(ctx, emojiB, startX + i * colStep, rowBotY, 30, pop);
        }

        if (activeStep >= 2) {
          drawPill(
            ctx,
            W / 2 - 220,
            H - 44,
            440,
            34,
            '#ea580c',
            '#fb923c',
            `一一对应后多出 ${diff}${data.unit}（${data.formula || `${hi} - ${lo} = ${diff}`}）`,
            '#ffffff',
            '800 14.5px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
          );
        } else if (activeStep === 1) {
          drawPill(
            ctx,
            W / 2 - 170,
            H - 42,
            340,
            28,
            'rgba(255,255,255,0.92)',
            '#6ee7b7',
            '手拉手一一对应，看看尾巴多出几个！',
            '#065f46'
          );
        }
      }

      ctx.restore();
      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [data, activeStep, stepRunNonce, animReady, isPlaying]);

  return (
    <div
      data-testid="planar-object-action"
      data-action-kind={data.actionKind}
      style={{
        background: '#ffffff',
        borderRadius: 14,
        border: '1px solid #e2e8f0',
        padding: 10,
      }}
    >
      <canvas
        ref={canvasRef}
        style={{
          width: '100%',
          height: 'auto',
          borderRadius: 12,
          display: 'block',
        }}
      />
    </div>
  );
};
