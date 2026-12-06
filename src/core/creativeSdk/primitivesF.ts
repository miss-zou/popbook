/**
 * 标准黑板画图工具箱 · 图元渲染引擎 F（纯抽象离散结构/分类划分/区间边界/双矢量轨迹/排除矩阵确定性渲染器）
 *
 * 严格遵循反模板原则：本文件内全部函数名、类型名、属性名与注释均为纯数学抽象结构术语，
 * 不含任何应用题具体题材词汇。所有渲染器均为 (env, config) => BBoxItem[] 纯函数，
 * 支持 0..durationMs 任意随机跳转零状态残留重绘，字号恒 >= 12px。
 */

import {
  clamp,
  clamp01,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  FONT_MONO,
  FONT_SANS,
  lerp,
  prog,
  roundRectPath,
  wrapCanvasText,
} from './layoutEngine';
import type { BBoxItem, RenderEnv, ZoneRect } from './types';

const SAFE_INNER_PAD = 8;

// ============================================================================
// 通用安全净空、自适应三段舞台与基础矢量图元工具
// ============================================================================

export function getSafeStageRect(env: RenderEnv): ZoneRect {
  const badgeTopExtra = env.showBBox ? 14 : 0;
  const x = env.zoneB.x + SAFE_INNER_PAD;
  const y = env.zoneB.y + SAFE_INNER_PAD + badgeTopExtra;
  const w = Math.max(120, env.zoneB.w - SAFE_INNER_PAD * 2);
  const h = Math.max(96, env.zoneB.h - SAFE_INNER_PAD * 2 - badgeTopExtra);
  return { x, y, w, h };
}

export interface PlannedBannerCard {
  id: string;
  lines: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  accentColor: string;
}

function planBannerCard(
  ctx: CanvasRenderingContext2D,
  id: string,
  text: string,
  slotX: number,
  slotW: number,
  anchorY: number,
  verticalAnchor: 'top' | 'bottom',
  accentColor: string,
  maxLines = 2
): PlannedBannerCard {
  ctx.save();
  ctx.font = `600 12px ${FONT_SANS}`;
  const innerMaxW = Math.max(40, slotW - 14);
  const rawLines = wrapCanvasText(ctx, text, innerMaxW);
  const lines = rawLines.slice(0, maxLines);
  if (rawLines.length > maxLines && lines.length > 0) {
    let last = lines[lines.length - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > innerMaxW) {
      last = last.slice(0, -1);
    }
    lines[lines.length - 1] = `${last}…`;
  }
  let maxW = 0;
  for (const ln of lines) {
    maxW = Math.max(maxW, ctx.measureText(ln).width);
  }
  ctx.restore();

  const w = Math.min(slotW, Math.max(42, Math.ceil(maxW + 14)));
  const h = lines.length * 15 + 8;
  const x = Math.round(clamp(slotX + (slotW - w) / 2, slotX, slotX + slotW - w));
  const y = Math.round(verticalAnchor === 'bottom' ? anchorY - h : anchorY);
  return { id, lines, x, y, w, h, accentColor };
}

function drawBannerCard(
  ctx: CanvasRenderingContext2D,
  plan: PlannedBannerCard,
  bboxes: BBoxItem[]
): BBoxItem {
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  roundRectPath(ctx, plan.x, plan.y, plan.w, plan.h, 6);
  ctx.fill();
  ctx.strokeStyle = plan.accentColor;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.fillStyle = plan.accentColor;
  ctx.font = `600 12px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let i = 0; i < plan.lines.length; i++) {
    ctx.fillText(plan.lines[i], plan.x + plan.w / 2, plan.y + 4 + i * 15);
  }
  ctx.restore();

  const item: BBoxItem = {
    id: plan.id,
    role: 'label',
    x: plan.x,
    y: plan.y,
    w: plan.w,
    h: plan.h,
  };
  bboxes.push(item);
  return item;
}

function allocateThreeBandStage(
  ctx: CanvasRenderingContext2D,
  safe: ZoneRect,
  topSpec: { id: string; text: string; color: string } | null,
  botSpec: { id: string; text: string; color: string } | null
): {
  topPlan: PlannedBannerCard | null;
  botPlan: PlannedBannerCard | null;
  stage: ZoneRect;
} {
  const topPlan =
    topSpec && topSpec.text.trim().length > 0
      ? planBannerCard(ctx, topSpec.id, topSpec.text, safe.x, safe.w, safe.y, 'top', topSpec.color, 2)
      : null;
  const botPlan =
    botSpec && botSpec.text.trim().length > 0
      ? planBannerCard(
          ctx,
          botSpec.id,
          botSpec.text,
          safe.x,
          safe.w,
          safe.y + safe.h,
          'bottom',
          botSpec.color,
          2
        )
      : null;

  const gap = 5;
  const stageTop = topPlan ? topPlan.y + topPlan.h + gap : safe.y;
  const stageBottom = botPlan ? botPlan.y - gap : safe.y + safe.h;
  return {
    topPlan,
    botPlan,
    stage: {
      x: safe.x,
      y: stageTop,
      w: safe.w,
      h: Math.max(48, stageBottom - stageTop),
    },
  };
}

function isGroupHighlighted(env: RenderEnv, keys: readonly string[]): boolean {
  if (!env.highlightGroup) return false;
  return env.highlightGroup === 'all' || keys.includes(env.highlightGroup);
}

function drawVectorArrowhead(
  ctx: CanvasRenderingContext2D,
  tipX: number,
  tipY: number,
  angleRad: number,
  size: number,
  color: string
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(
    tipX - size * Math.cos(angleRad - Math.PI / 6),
    tipY - size * Math.sin(angleRad - Math.PI / 6)
  );
  ctx.lineTo(
    tipX - size * Math.cos(angleRad + Math.PI / 6),
    tipY - size * Math.sin(angleRad + Math.PI / 6)
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawFormGlyph(
  ctx: CanvasRenderingContext2D,
  kind: 'circle' | 'square' | 'triangle',
  cx: number,
  cy: number,
  radius: number,
  fillHex: string,
  strokeHex: string,
  highlight = false
): void {
  ctx.save();
  if (highlight) {
    ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = fillHex;
  ctx.strokeStyle = strokeHex;
  ctx.lineWidth = highlight ? 2.1 : 1.5;

  if (kind === 'circle') {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (kind === 'square') {
    const s = radius * 1.72;
    roundRectPath(ctx, cx - s / 2, cy - s / 2, s, s, 3);
    ctx.fill();
    ctx.stroke();
  } else {
    const r = radius * 1.12;
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r * 0.94, cy + r * 0.8);
    ctx.lineTo(cx - r * 0.94, cy + r * 0.8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

export function detectBBoxCollisions(items: readonly BBoxItem[], tolerancePx = 0.5): [string, string][] {
  const pairs: [string, string][] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (a.ignoreCollisionWith?.includes(b.id) || b.ignoreCollisionWith?.includes(a.id)) {
        continue;
      }
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ox > tolerancePx && oy > tolerancePx) {
        pairs.push([a.id, b.id]);
      }
    }
  }
  return pairs;
}

export function detectOutOfBounds(
  items: readonly BBoxItem[],
  zoneB: ZoneRect,
  minPad = SAFE_INNER_PAD,
  epsilon = 0.5
): string[] {
  const violations: string[] = [];
  const minX = zoneB.x + minPad - epsilon;
  const minY = zoneB.y + minPad - epsilon;
  const maxX = zoneB.x + zoneB.w - minPad + epsilon;
  const maxY = zoneB.y + zoneB.h - minPad + epsilon;
  for (const it of items) {
    if (it.x < minX || it.y < minY || it.x + it.w > maxX || it.y + it.h > maxY) {
      violations.push(it.id);
    }
  }
  return violations;
}

// ============================================================================
// ㉛ PeriodicAndGnomonPattern（周期余数分组 + 点阵 L 形拐尺平方递增）
// ============================================================================

export interface PeriodicStateStyle {
  fill: string;
  stroke: string;
  shortLabel: string;
  groupKey: string;
}

export interface PeriodicCycleGroupConfig {
  mode: 'periodic_group';
  totalCount: number;
  cycleStates: readonly PeriodicStateStyle[];
  legendPrefix: string;
  groupTagFormatter: (groupIndex1Based: number) => string;
  remainderGroupTag: string;
  targetCalloutText: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryAt: (tSec: number) => string;
}

export interface GnomonLayerSpec {
  layerIndex: number;
  color: string;
  bgTint: string;
  deltaBadge: string;
  squareBadge: string;
  startSec: number;
  endSec: number;
  groupKey: string;
}

export interface GnomonLayerMatrixConfig {
  mode: 'square_gnomon';
  gridOrder: number;
  layers: readonly GnomonLayerSpec[];
  topStatusAt: (tSec: number) => string;
  bottomSummaryAt: (tSec: number) => string;
}

export type PeriodicAndGnomonPatternConfig = PeriodicCycleGroupConfig | GnomonLayerMatrixConfig;

export function renderPeriodicAndGnomonPattern(
  env: RenderEnv,
  config: PeriodicAndGnomonPatternConfig
): BBoxItem[] {
  if (config.mode === 'square_gnomon') {
    return renderGnomonLayerMatrix(env, config);
  }
  return renderPeriodicCycleGroup(env, config);
}

export function renderPeriodicCycleGroup(
  env: RenderEnv,
  cfg: PeriodicCycleGroupConfig
): BBoxItem[] {
  const { ctx } = env;
  const durationMs = env.durationMs || 6000;
  const tSec = clamp(env.timeMs, 0, durationMs) / 1000;
  const safe = getSafeStageRect(env);
  const bboxes: BBoxItem[] = [];

  const cycleLen = Math.max(1, cfg.cycleStates.length);
  const totalCount = Math.max(cycleLen + 1, cfg.totalCount);
  const fullGroupCount = Math.floor(totalCount / cycleLen);
  const remCount = totalCount % cycleLen;

  const topSpec = {
    id: 'periodic-top-banner',
    text: cfg.topStatusAt(tSec),
    color: tSec >= 4.4 ? '#2563EB' : '#0F766E',
  };
  const botSpec = {
    id: 'periodic-bot-banner',
    text: cfg.bottomSummaryAt(tSec),
    color: tSec >= 4.4 ? '#2563EB' : '#475569',
  };

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawBannerCard(ctx, topPlan, bboxes);
  if (botPlan) drawBannerCard(ctx, botPlan, bboxes);

  // 顶部周期模板图例条
  const legendH = Math.min(22, Math.max(18, Math.floor(stage.h * 0.24)));
  const legendRect: ZoneRect = {
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: legendH,
  };

  ctx.save();
  ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
  roundRectPath(ctx, legendRect.x, legendRect.y, legendRect.w, legendRect.h, 6);
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.font = `600 12px ${FONT_SANS}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  const legendMidY = legendRect.y + legendRect.h / 2;
  const prefixText = cfg.legendPrefix;
  ctx.fillStyle = '#334155';
  ctx.fillText(prefixText, legendRect.x + 8, legendMidY + 0.5);

  let swatchX = legendRect.x + 12 + ctx.measureText(prefixText).width;
  const swatchStep = Math.min(46, Math.max(30, (legendRect.x + legendRect.w - 6 - swatchX) / cycleLen));
  for (let s = 0; s < cycleLen; s++) {
    const st = cfg.cycleStates[s];
    const cx = swatchX + s * swatchStep + 6;
    if (cx + 18 <= legendRect.x + legendRect.w - 4) {
      ctx.fillStyle = st.fill;
      ctx.beginPath();
      ctx.arc(cx, legendMidY, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = st.stroke;
      ctx.lineWidth = 1.1;
      ctx.stroke();

      ctx.fillStyle = '#1E293B';
      ctx.fillText(st.shortLabel, cx + 7, legendMidY + 0.5);
    }
  }
  ctx.restore();

  bboxes.push({
    id: 'periodic-cycle-legend',
    role: 'graphic',
    x: legendRect.x,
    y: legendRect.y,
    w: legendRect.w,
    h: legendRect.h,
  });

  // 主序列舞台：按完整周期组 + 余数槽严格切分横向非重叠列
  const seqGapY = 4;
  const seqY = legendRect.y + legendRect.h + seqGapY;
  const seqH = Math.max(44, stage.y + stage.h - seqY);
  const slotCount = fullGroupCount + (remCount > 0 ? 1 : 0);
  const slotGap = 4;
  const availSlotsW = Math.max(140, stage.w - slotGap * Math.max(0, slotCount - 1));
  const unitW = availSlotsW / totalCount;

  const slotRects: Array<{ rect: ZoneRect; startIndex: number; count: number; isRemainder: boolean }> = [];
  let curSlotX = stage.x;
  let itemCursor = 0;
  for (let g = 0; g < fullGroupCount; g++) {
    const isLast = g === fullGroupCount - 1 && remCount === 0;
    const sw = isLast ? stage.x + stage.w - curSlotX : Math.max(32, Math.floor(cycleLen * unitW));
    slotRects.push({
      rect: { x: curSlotX, y: seqY, w: sw, h: seqH },
      startIndex: itemCursor,
      count: cycleLen,
      isRemainder: false,
    });
    curSlotX += sw + slotGap;
    itemCursor += cycleLen;
  }
  if (remCount > 0) {
    const rw = Math.max(28, stage.x + stage.w - curSlotX);
    slotRects.push({
      rect: { x: curSlotX, y: seqY, w: rw, h: seqH },
      startIndex: itemCursor,
      count: remCount,
      isRemainder: true,
    });
  }

  const centerY = Math.round(seqY + seqH * 0.54);
  const nodeR = clamp(unitW * 0.34, 4.4, 7.0);
  const threadAppearP = easeOutCubic(prog(tSec, 0.0, 1.15));

  // 背景串联基准细线
  ctx.save();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(stage.x + 6, centerY);
  ctx.lineTo(stage.x + 6 + (stage.w - 12) * threadAppearP, centerY);
  ctx.stroke();
  ctx.restore();

  const hlCycleGroup = isGroupHighlighted(env, ['cycleGroup', 'quotient']);
  const hlRemTarget = isGroupHighlighted(env, ['remainder', 'targetState']);

  for (let sIdx = 0; sIdx < slotRects.length; sIdx++) {
    const slot = slotRects[sIdx];
    const { rect } = slot;

    if (!slot.isRemainder) {
      const grpStart = 1.2 + sIdx * 0.52;
      const grpP = easeOutCubic(prog(tSec, grpStart, grpStart + 0.48));
      const capsuleTop = Math.max(rect.y + 15, centerY - nodeR - 6);
      const capsuleH = Math.min(rect.y + rect.h - capsuleTop - 2, nodeR * 2 + 12);

      if (grpP > 0.02) {
        ctx.save();
        ctx.globalAlpha = grpP;
        ctx.fillStyle = hlCycleGroup ? 'rgba(13, 148, 136, 0.14)' : 'rgba(15, 118, 110, 0.07)';
        roundRectPath(ctx, rect.x + 1, capsuleTop, rect.w - 2, capsuleH, capsuleH / 2);
        ctx.fill();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = hlCycleGroup ? '#0D9488' : '#0F766E';
        ctx.lineWidth = hlCycleGroup ? 2.0 : 1.4;
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#0F766E';
        ctx.font = `700 12px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(cfg.groupTagFormatter(sIdx + 1), rect.x + rect.w / 2, rect.y + 1);
        ctx.restore();
      }
    } else {
      const remBoxP = easeOutCubic(prog(tSec, 3.35, 3.85));
      const capsuleTop = Math.max(rect.y + 15, centerY - nodeR - 6);
      const capsuleH = Math.min(rect.y + rect.h - capsuleTop - 15, nodeR * 2 + 12);

      if (remBoxP > 0.02) {
        ctx.save();
        ctx.globalAlpha = remBoxP;
        ctx.fillStyle = hlRemTarget ? 'rgba(37, 99, 235, 0.14)' : 'rgba(37, 99, 235, 0.07)';
        roundRectPath(ctx, rect.x + 1, capsuleTop, rect.w - 2, capsuleH, 8);
        ctx.fill();
        ctx.setLineDash([3, 2]);
        ctx.strokeStyle = '#2563EB';
        ctx.lineWidth = hlRemTarget ? 2.0 : 1.5;
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#2563EB';
        ctx.font = `700 12px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(cfg.remainderGroupTag, rect.x + rect.w / 2, rect.y + 1);
        ctx.restore();
      }
    }

    // 绘制槽位内各离散节点
    const innerPad = 3;
    const innerSpan = Math.max(12, rect.w - innerPad * 2);
    for (let k = 0; k < slot.count; k++) {
      const globalIdx = slot.startIndex + k;
      const state = cfg.cycleStates[globalIdx % cycleLen];
      const enterStart = (globalIdx / totalCount) * 0.95;
      const popP = easeOutBack(prog(tSec, enterStart, enterStart + 0.25));
      if (popP <= 0.02) continue;

      const cx = rect.x + innerPad + ((k + 0.5) / slot.count) * innerSpan;
      const isFinalTarget = slot.isRemainder && k === slot.count - 1;
      const remScanStart = 3.45 + k * 0.48;
      const remStepP = slot.isRemainder ? easeOutCubic(prog(tSec, remScanStart, remScanStart + 0.42)) : 0;

      const scaleBoost = isFinalTarget && remStepP > 0.1 ? 1 + 0.22 * remStepP : 1 + 0.08 * remStepP;
      const maxSafeR = Math.max(3.8, (innerSpan / slot.count) * 0.46);
      const r = Math.min(maxSafeR, nodeR * clamp(popP, 0.1, 1.05) * scaleBoost);

      if (slot.isRemainder && remStepP > 0.05) {
        ctx.save();
        ctx.fillStyle = isFinalTarget ? 'rgba(37, 99, 235, 0.26)' : 'rgba(245, 158, 11, 0.22)';
        ctx.beginPath();
        ctx.arc(cx, centerY, r + (isFinalTarget ? 4.2 : 2.6), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.save();
      ctx.fillStyle = state.fill;
      ctx.beginPath();
      ctx.arc(cx, centerY, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isFinalTarget && remStepP > 0.4 ? '#1E3A8A' : '#FFFFFF';
      ctx.lineWidth = isFinalTarget && remStepP > 0.4 ? 2.0 : 1.3;
      ctx.stroke();
      ctx.restore();

      if (isFinalTarget && remStepP > 0.35) {
        const arrowTipY = Math.min(rect.y + rect.h - 14, centerY + r + 3);
        drawVectorArrowhead(ctx, cx, arrowTipY, -Math.PI / 2, 5.5, '#2563EB');
        ctx.save();
        ctx.fillStyle = '#1D4ED8';
        ctx.font = `700 12px ${FONT_SANS}`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText(cfg.targetCalloutText, rect.x + rect.w - 1, rect.y + rect.h - 1);
        ctx.restore();
      }
    }

    bboxes.push({
      id: slot.isRemainder ? 'periodic-rem-slot' : `periodic-group-${sIdx}`,
      role: 'graphic',
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
    });
  }

  return bboxes;
}

export function renderGnomonLayerMatrix(
  env: RenderEnv,
  cfg: GnomonLayerMatrixConfig
): BBoxItem[] {
  const { ctx } = env;
  const durationMs = env.durationMs || 6000;
  const tSec = clamp(env.timeMs, 0, durationMs) / 1000;
  const safe = getSafeStageRect(env);
  const bboxes: BBoxItem[] = [];

  const order = Math.max(2, cfg.gridOrder);

  let activeColor = '#2563EB';
  for (const ly of cfg.layers) {
    if (tSec >= ly.startSec) activeColor = ly.color;
  }

  const topSpec = {
    id: 'gnomon-top-banner',
    text: cfg.topStatusAt(tSec),
    color: activeColor,
  };
  const botSpec = {
    id: 'gnomon-bot-banner',
    text: cfg.bottomSummaryAt(tSec),
    color: tSec >= 4.6 ? '#7C3AED' : '#334155',
  };

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawBannerCard(ctx, topPlan, bboxes);
  if (botPlan) drawBannerCard(ctx, botPlan, bboxes);

  const panelGap = 8;
  const latticeSide = Math.max(68, Math.min(stage.h, Math.floor(stage.w * 0.44)));
  const latticeRect: ZoneRect = {
    x: stage.x,
    y: Math.round(stage.y + (stage.h - latticeSide) / 2),
    w: latticeSide,
    h: latticeSide,
  };
  const ledgerRect: ZoneRect = {
    x: latticeRect.x + latticeRect.w + panelGap,
    y: stage.y,
    w: Math.max(96, stage.x + stage.w - (latticeRect.x + latticeRect.w + panelGap)),
    h: stage.h,
  };

  // 左侧：点阵与 L 形拐尺多边形叠加面板
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  roundRectPath(ctx, latticeRect.x, latticeRect.y, latticeRect.w, latticeRect.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const innerPad = 6;
  const gridSpan = latticeRect.w - innerPad * 2;
  const cellStep = gridSpan / order;
  const gx = latticeRect.x + innerPad;
  const gy = latticeRect.y + innerPad;

  // 背景淡参考网格
  ctx.strokeStyle = '#F1F5F9';
  ctx.lineWidth = 1;
  for (let i = 0; i <= order; i++) {
    const p = i * cellStep;
    ctx.beginPath();
    ctx.moveTo(gx + p, gy);
    ctx.lineTo(gx + p, gy + gridSpan);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(gx, gy + p);
    ctx.lineTo(gx + gridSpan, gy + p);
    ctx.stroke();
  }

  const dotBaseR = clamp(cellStep * 0.27, 3.6, 6.8);

  for (let k = 0; k < Math.min(order, cfg.layers.length); k++) {
    const spec = cfg.layers[k];
    const layerP = easeOutCubic(prog(tSec, spec.startSec, spec.endSec));
    if (layerP <= 0.01) continue;

    const hl = isGroupHighlighted(env, [spec.groupKey, 'squareTotal']);
    const ins = 1.6;

    if (k === 0) {
      ctx.save();
      ctx.globalAlpha = layerP;
      ctx.fillStyle = spec.bgTint;
      roundRectPath(ctx, gx + ins, gy + ins, cellStep - ins * 2, cellStep - ins * 2, 5);
      ctx.fill();
      ctx.strokeStyle = spec.color;
      ctx.lineWidth = hl ? 2.2 : 1.5;
      ctx.stroke();
      ctx.restore();
    } else {
      // 真实 6 顶点凹 L 形拐尺区域（外包第 k 行与第 k 列）
      const x0 = gx + ins;
      const y0 = gy + ins;
      const xInner = gx + k * cellStep + ins;
      const yInner = gy + k * cellStep + ins;
      const xOuter = gx + (k + 1) * cellStep - ins;
      const yOuter = gy + (k + 1) * cellStep - ins;

      ctx.save();
      ctx.globalAlpha = layerP;
      ctx.fillStyle = spec.bgTint;
      ctx.beginPath();
      ctx.moveTo(xInner, y0);
      ctx.lineTo(xOuter, y0);
      ctx.lineTo(xOuter, yOuter);
      ctx.lineTo(x0, yOuter);
      ctx.lineTo(x0, yInner);
      ctx.lineTo(xInner, yInner);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = spec.color;
      ctx.lineWidth = hl ? 2.3 : 1.55;
      ctx.stroke();
      ctx.restore();
    }

    // 按拐尺顺序生成 2k+1 个格点坐标：右列从上到下 (0..k, k)，再底行从右往左 (k, k-1..0)
    const cells: Array<[number, number]> = [];
    for (let r = 0; r <= k; r++) {
      cells.push([r, k]);
    }
    for (let c = k - 1; c >= 0; c--) {
      cells.push([k, c]);
    }

    for (let idx = 0; idx < cells.length; idx++) {
      const [r, c] = cells[idx];
      const stagger = cells.length > 1 ? (idx / (cells.length - 1)) * 0.55 : 0;
      const dotP = easeOutBack(clamp01((layerP - stagger) / (1 - stagger)));
      if (dotP <= 0.02) continue;

      const cx = gx + (c + 0.5) * cellStep;
      const cy = gy + (r + 0.5) * cellStep;
      const rad = dotBaseR * clamp(dotP, 0.1, 1.08) * (hl ? 1.12 : 1);

      ctx.save();
      ctx.fillStyle = spec.color;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();

  bboxes.push({
    id: 'gnomon-lattice-panel',
    role: 'graphic',
    x: latticeRect.x,
    y: latticeRect.y,
    w: latticeRect.w,
    h: latticeRect.h,
  });

  // 右侧：分层奇数增量与平方和同步账本
  ctx.save();
  ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
  roundRectPath(ctx, ledgerRect.x, ledgerRect.y, ledgerRect.w, ledgerRect.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  const rowCount = Math.max(1, cfg.layers.length);
  const rowSlotH = (ledgerRect.h - 6) / rowCount;

  for (let k = 0; k < cfg.layers.length; k++) {
    const spec = cfg.layers[k];
    const rowP = easeOutCubic(prog(tSec, spec.startSec, spec.endSec));
    const ry = ledgerRect.y + 3 + k * rowSlotH;
    const rh = Math.max(16, rowSlotH - 2);
    const hl = isGroupHighlighted(env, [spec.groupKey, 'squareTotal']);

    ctx.save();
    ctx.globalAlpha = rowP > 0.02 ? Math.max(0.35, rowP) : 0.25;
    if (rowP > 0.08) {
      ctx.fillStyle = spec.bgTint;
      roundRectPath(ctx, ledgerRect.x + 4, ry, ledgerRect.w - 8, rh, 5);
      ctx.fill();
      if (hl || (tSec >= spec.startSec && tSec <= spec.endSec + 0.2)) {
        ctx.strokeStyle = spec.color;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
    }

    const midY = ry + rh / 2 + 0.5;
    ctx.fillStyle = spec.color;
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(spec.deltaBadge, ledgerRect.x + 10, midY);

    ctx.textAlign = 'right';
    ctx.font = `700 12px ${FONT_MONO}`;
    ctx.fillStyle = rowP > 0.35 ? spec.color : '#94A3B8';
    ctx.fillText(rowP > 0.2 ? spec.squareBadge : '…', ledgerRect.x + ledgerRect.w - 10, midY);
    ctx.restore();
  }
  ctx.restore();

  bboxes.push({
    id: 'gnomon-ledger-panel',
    role: 'graphic',
    x: ledgerRect.x,
    y: ledgerRect.y,
    w: ledgerRect.w,
    h: ledgerRect.h,
  });

  return bboxes;
}

// ============================================================================
// ㉜ MultiCriteriaPartition（多标准分类分拣与总数守恒变换）
// ============================================================================

export type PartitionFormKind = 'circle' | 'square' | 'triangle';

export interface PartitionElementSpec {
  id: string;
  formKind: PartitionFormKind;
  fillHex: string;
  strokeHex: string;
  scatterOrder: number;
  scatterJitterY: number; // -1 .. 1
  criterionABin: number;
  criterionASlot: number;
  criterionASlotTotal: number;
  criterionBBin: number;
  criterionBSlot: number;
  criterionBSlotTotal: number;
}

export interface PartitionBinSpec {
  title: string;
  targetCount: number;
  accentColor: string;
  bgTint: string;
  groupKey: string;
}

export interface MultiCriteriaPartitionConfig {
  sourceTrayTitle: string;
  elements: readonly PartitionElementSpec[];
  criterionABins: readonly PartitionBinSpec[]; // 0.0s .. 3.0s
  criterionBBins: readonly PartitionBinSpec[]; // 3.0s .. 6.0s
  topStatusAt: (tSec: number) => string;
  bottomInvariantAt: (tSec: number) => string;
}

export function renderMultiCriteriaPartition(
  env: RenderEnv,
  cfg: MultiCriteriaPartitionConfig
): BBoxItem[] {
  const { ctx } = env;
  const durationMs = env.durationMs || 6000;
  const tSec = clamp(env.timeMs, 0, durationMs) / 1000;
  const safe = getSafeStageRect(env);
  const bboxes: BBoxItem[] = [];

  const isPhaseB = tSec >= 3.0;
  const invariantGlowP = easeOutCubic(prog(tSec, 4.75, 5.4));

  const topSpec = {
    id: 'partition-top-banner',
    text: cfg.topStatusAt(tSec),
    color: invariantGlowP > 0.2 ? '#059669' : isPhaseB ? '#DC2626' : '#2563EB',
  };
  const botSpec = {
    id: 'partition-bot-banner',
    text: cfg.bottomInvariantAt(tSec),
    color: invariantGlowP > 0.2 ? '#059669' : '#7C3AED',
  };

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawBannerCard(ctx, topPlan, bboxes);
  if (botPlan) drawBannerCard(ctx, botPlan, bboxes);

  const trayH = Math.max(26, Math.min(44, Math.floor(stage.h * 0.30)));
  const trayRect: ZoneRect = {
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: trayH,
  };

  const binGap = 6;
  const binY = trayRect.y + trayRect.h + 6;
  const binH = Math.max(44, stage.y + stage.h - binY);
  const binCount = 3;
  const baseBinW = Math.floor((stage.w - binGap * (binCount - 1)) / binCount);
  const binRects: ZoneRect[] = [];
  for (let b = 0; b < binCount; b++) {
    const bx = stage.x + b * (baseBinW + binGap);
    const bw = b === binCount - 1 ? stage.x + stage.w - bx : baseBinW;
    binRects.push({ x: bx, y: binY, w: bw, h: binH });
  }

  // 顶部初始离散图形托盘（第二阶段转为弧线中转走廊标题）
  ctx.save();
  ctx.fillStyle = 'rgba(248, 250, 252, 0.88)';
  roundRectPath(ctx, trayRect.x, trayRect.y, trayRect.w, trayRect.h, 8);
  ctx.fill();
  ctx.setLineDash([4, 3]);
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#64748B';
  ctx.font = `600 12px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  if (tSec >= 0.75) {
    ctx.fillText(cfg.sourceTrayTitle, trayRect.x + 8, trayRect.y + trayRect.h / 2 + 0.5);
  }
  ctx.restore();

  bboxes.push({
    id: 'partition-source-tray',
    role: 'graphic',
    x: trayRect.x,
    y: trayRect.y,
    w: trayRect.w,
    h: trayRect.h,
  });

  // 预计算每个元素在托盘、标准A槽位、标准B槽位的精确中心与当前贝塞尔插值位置
  const elemCount = Math.max(1, cfg.elements.length);
  const glyphR = clamp(Math.min((binH - 22) * 0.34, (baseBinW / 3) * 0.34), 6.2, 10.0);

  const arrivedCountA = [0, 0, 0];
  const arrivedCountB = [0, 0, 0];

  const elemStates = cfg.elements.map((el, idx) => {
    const trayPadX = Math.max(18, glyphR + 8);
    const traySpan = Math.max(40, trayRect.w - trayPadX * 2);
    const startX = trayRect.x + trayPadX + ((el.scatterOrder + 0.5) / elemCount) * traySpan;
    const startY =
      trayRect.y +
      trayRect.h / 2 +
      el.scatterJitterY * Math.max(1, Math.min(5, trayRect.h * 0.16));

    const rectA = binRects[clamp(el.criterionABin, 0, 2)];
    const slotTotalA = Math.max(1, el.criterionASlotTotal);
    const slotPadA = Math.min(12, rectA.w * 0.12);
    const destAX =
      rectA.x +
      slotPadA +
      ((el.criterionASlot + 0.5) / slotTotalA) * Math.max(16, rectA.w - slotPadA * 2);
    const destAY = rectA.y + 19 + Math.max(glyphR + 2, (rectA.h - 21) * 0.52);

    const rectB = binRects[clamp(el.criterionBBin, 0, 2)];
    const slotTotalB = Math.max(1, el.criterionBSlotTotal);
    const slotPadB = Math.min(12, rectB.w * 0.12);
    const destBX =
      rectB.x +
      slotPadB +
      ((el.criterionBSlot + 0.5) / slotTotalB) * Math.max(16, rectB.w - slotPadB * 2);
    const destBY = rectB.y + 19 + Math.max(glyphR + 2, (rectB.h - 21) * 0.52);

    const stagger = idx * 0.09;
    const pA = easeInOutCubic(prog(tSec, 0.5 + stagger, 1.65 + stagger));
    const pB = easeInOutCubic(prog(tSec, 3.1 + stagger, 4.35 + stagger));

    if (pA >= 0.85) arrivedCountA[clamp(el.criterionABin, 0, 2)]++;
    if (pB >= 0.85) arrivedCountB[clamp(el.criterionBBin, 0, 2)]++;

    let curX = startX;
    let curY = startY;
    let trailFromX = startX;
    let trailFromY = startY;
    let trailCtrlX = (startX + destAX) / 2;
    let trailCtrlY = Math.max(stage.y + glyphR + 2, Math.min(startY, destAY) - 8);
    let trailToX = destAX;
    let trailToY = destAY;
    let activeFlightP = 0;

    if (!isPhaseB) {
      const ctrlX = (startX + destAX) / 2;
      const ctrlY = clamp(
        (startY + destAY) / 2 - 12,
        stage.y + glyphR + 2,
        stage.y + stage.h - glyphR - 2
      );
      const u = pA;
      curX = (1 - u) * (1 - u) * startX + 2 * (1 - u) * u * ctrlX + u * u * destAX;
      curY = (1 - u) * (1 - u) * startY + 2 * (1 - u) * u * ctrlY + u * u * destAY;
      trailFromX = startX;
      trailFromY = startY;
      trailCtrlX = ctrlX;
      trailCtrlY = ctrlY;
      trailToX = destAX;
      trailToY = destAY;
      activeFlightP = pA;
    } else {
      // 第二阶段：从形状框平滑拱形飞跃重组进入颜色框，全时间轴连续无跳变
      const ctrlX = (destAX + destBX) / 2;
      const ctrlY = clamp(
        trayRect.y + trayRect.h * 0.55,
        stage.y + glyphR + 2,
        stage.y + stage.h - glyphR - 2
      );
      const u = pB;
      curX = (1 - u) * (1 - u) * destAX + 2 * (1 - u) * u * ctrlX + u * u * destBX;
      curY = (1 - u) * (1 - u) * destAY + 2 * (1 - u) * u * ctrlY + u * u * destBY;
      trailFromX = destAX;
      trailFromY = destAY;
      trailCtrlX = ctrlX;
      trailCtrlY = ctrlY;
      trailToX = destBX;
      trailToY = destBY;
      activeFlightP = pB;
    }

    return {
      el,
      curX,
      curY,
      trailFromX,
      trailFromY,
      trailCtrlX,
      trailCtrlY,
      trailToX,
      trailToY,
      activeFlightP,
    };
  });

  // 绘制底部三个分类目标框
  const activeBins = isPhaseB ? cfg.criterionBBins : cfg.criterionABins;
  const activeCounts = isPhaseB ? arrivedCountB : arrivedCountA;

  for (let b = 0; b < binCount; b++) {
    const rect = binRects[b];
    const spec = activeBins[b];
    const hl =
      invariantGlowP > 0.25 ||
      isGroupHighlighted(env, [spec.groupKey, isPhaseB ? 'criterionB' : 'criterionA', 'invariantTotal']);

    ctx.save();
    ctx.fillStyle = spec.bgTint;
    roundRectPath(ctx, rect.x, rect.y, rect.w, rect.h, 8);
    ctx.fill();
    ctx.strokeStyle = invariantGlowP > 0.4 ? '#059669' : spec.accentColor;
    ctx.lineWidth = hl ? 2.1 : 1.35;
    ctx.stroke();

    // 框头标题与动态落框计数
    ctx.fillStyle = spec.accentColor;
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const shownCount = activeCounts[b];
    const headerText = `${spec.title}(${shownCount})`;
    ctx.fillText(headerText, rect.x + rect.w / 2, rect.y + 4);
    ctx.restore();

    bboxes.push({
      id: `partition-bin-${b}`,
      role: 'graphic',
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
    });
  }

  // 绘制飞行平滑曲线尾迹（仅在移动窗口内呈现半透明虚线）
  for (const st of elemStates) {
    if (st.activeFlightP > 0.04 && st.activeFlightP < 0.96) {
      ctx.save();
      ctx.globalAlpha = 0.35;
      ctx.strokeStyle = st.el.fillHex;
      ctx.lineWidth = 1.3;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(st.trailFromX, st.trailFromY);
      ctx.quadraticCurveTo(st.trailCtrlX, st.trailCtrlY, st.trailToX, st.trailToY);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 绘制 6 个几何元素本体
  const hlAll = invariantGlowP > 0.4 || isGroupHighlighted(env, ['invariantTotal']);
  for (const st of elemStates) {
    drawFormGlyph(
      ctx,
      st.el.formKind,
      st.curX,
      st.curY,
      glyphR,
      st.el.fillHex,
      st.el.strokeHex,
      hlAll
    );
  }

  return bboxes;
}

// ============================================================================
// ㉝ IntervalBoundaryModel（区间段与边界点一一配对标尺 / 开区间 vs 闭合环对比）
// ============================================================================

export interface LinearIntervalPairingConfig {
  mode: 'both_ends';
  intervalCount: number;
  unitLengthLabel: string;
  pairBadgeFormatter: (pairIndex1Based: number) => string;
  closingBadgeText: string;
  nodeLabelFormatter: (nodeIndex1Based: number) => string;
  segmentColors: readonly string[];
  topStatusAt: (tSec: number) => string;
  bottomSummaryAt: (tSec: number) => string;
}

export interface DualTopologyIntervalConfig {
  mode: 'neither_or_loop';
  intervalCount: number;
  boundaryBlockLabel: string;
  openInteriorTitle: string;
  openFormulaBadge: string;
  closedLoopTitle: string;
  closedFormulaBadge: string;
  segmentColors: readonly string[];
  topStatusAt: (tSec: number) => string;
  bottomSummaryAt: (tSec: number) => string;
}

export type IntervalBoundaryModelConfig = LinearIntervalPairingConfig | DualTopologyIntervalConfig;

export function renderIntervalBoundaryModel(
  env: RenderEnv,
  config: IntervalBoundaryModelConfig
): BBoxItem[] {
  if (config.mode === 'neither_or_loop') {
    return renderDualTopologyInterval(env, config);
  }
  return renderLinearIntervalPairing(env, config);
}

function drawBoundaryPin(
  ctx: CanvasRenderingContext2D,
  x: number,
  baseY: number,
  pinHeight: number,
  crownColor: string,
  stemColor: string,
  scale = 1,
  highlight = false
): void {
  if (scale <= 0.02) return;
  const h = pinHeight * scale;
  const r = Math.max(4.0, Math.min(7.5, pinHeight * 0.34)) * scale;
  const topY = baseY - h;

  ctx.save();
  if (highlight) {
    ctx.fillStyle = 'rgba(234, 88, 12, 0.22)';
    ctx.beginPath();
    ctx.arc(x, topY, r + 4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = stemColor;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(x, baseY);
  ctx.lineTo(x, topY + r * 0.5);
  ctx.stroke();

  ctx.fillStyle = crownColor;
  ctx.beginPath();
  ctx.arc(x, topY, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.restore();
}

export function renderLinearIntervalPairing(
  env: RenderEnv,
  cfg: LinearIntervalPairingConfig
): BBoxItem[] {
  const { ctx } = env;
  const durationMs = env.durationMs || 6000;
  const tSec = clamp(env.timeMs, 0, durationMs) / 1000;
  const safe = getSafeStageRect(env);
  const bboxes: BBoxItem[] = [];

  const nSeg = Math.max(2, cfg.intervalCount);
  const closingP = easeOutBack(prog(tSec, 3.65, 4.45));

  const topSpec = {
    id: 'interval-top-banner',
    text: cfg.topStatusAt(tSec),
    color: tSec >= 3.6 ? '#EA580C' : '#2563EB',
  };
  const botSpec = {
    id: 'interval-bot-banner',
    text: cfg.bottomSummaryAt(tSec),
    color: tSec >= 3.6 ? '#059669' : '#475569',
  };

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawBannerCard(ctx, topPlan, bboxes);
  if (botPlan) drawBannerCard(ctx, botPlan, bboxes);

  const colGap = 4;
  const closingW = Math.min(62, Math.max(46, Math.floor(stage.w * 0.18)));
  const pairW = Math.floor((stage.w - closingW - colGap * nSeg) / nSeg);
  const pairRects: ZoneRect[] = [];
  let curX = stage.x;
  for (let k = 0; k < nSeg; k++) {
    pairRects.push({ x: curX, y: stage.y, w: pairW, h: stage.h });
    curX += pairW + colGap;
  }
  const closingRect: ZoneRect = {
    x: curX,
    y: stage.y,
    w: Math.max(40, stage.x + stage.w - curX),
    h: stage.h,
  };

  const rulerAppearP = easeOutCubic(prog(tSec, 0.0, 0.95));
  const barY = Math.round(stage.y + stage.h * 0.62);
  const barH = Math.max(10, Math.min(16, Math.floor(stage.h * 0.16)));
  const pinH = Math.max(15, Math.min(26, barY - stage.y - 20));
  const closingAnchorX = Math.round(closingRect.x + closingRect.w * 0.42);

  const hlSegments = isGroupHighlighted(env, ['intervals', 'pairGroup']);
  const hlClosing = isGroupHighlighted(env, ['closingNode', 'totalNodes']);

  // 绘制连续间隔条与左端一对一绑定配对胶囊
  for (let k = 0; k < nSeg; k++) {
    const pRect = pairRects[k];
    const segStartX = pRect.x + 8;
    const segEndX = k < nSeg - 1 ? pairRects[k + 1].x + 8 : closingAnchorX;
    const segW = Math.max(14, (segEndX - segStartX) * rulerAppearP);
    const segCol = cfg.segmentColors[k % cfg.segmentColors.length];

    const pairStart = 1.0 + k * 0.62;
    const pairP = easeOutCubic(prog(tSec, pairStart, pairStart + 0.52));

    // 配对虚线框（仅在自身 pRect 内绘制，绝不跨列重叠）
    if (pairP > 0.03) {
      ctx.save();
      ctx.globalAlpha = pairP;
      ctx.fillStyle = hlSegments ? 'rgba(37, 99, 235, 0.12)' : 'rgba(241, 245, 249, 0.85)';
      roundRectPath(ctx, pRect.x + 1, pRect.y + 2, pRect.w - 2, pRect.h - 4, 7);
      ctx.fill();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = segCol;
      ctx.lineWidth = hlSegments ? 1.9 : 1.3;
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = segCol;
      ctx.font = `700 12px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(cfg.pairBadgeFormatter(k + 1), pRect.x + pRect.w / 2, pRect.y + 4);
      ctx.restore();
    }

    // 彩色间隔段条
    ctx.save();
    ctx.globalAlpha = Math.max(0.25, rulerAppearP);
    ctx.fillStyle = segCol;
    roundRectPath(ctx, segStartX, barY, Math.max(6, pRect.x + pRect.w - 2 - segStartX) * rulerAppearP, barH, 4);
    ctx.fill();

    // 跨缝连接细梁（保证标尺视觉连贯）
    if (rulerAppearP > 0.85) {
      ctx.strokeStyle = segCol;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(segStartX + 2, barY + barH / 2);
      ctx.lineTo(segEndX, barY + barH / 2);
      ctx.stroke();
    }

    if (rulerAppearP > 0.6) {
      ctx.fillStyle = '#334155';
      ctx.font = `700 12px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const labelY = Math.min(pRect.y + pRect.h - 15, barY + barH + 2);
      ctx.fillText(cfg.unitLengthLabel, pRect.x + pRect.w * 0.56, labelY);
    }
    ctx.restore();

    // 左边界配对端点标记
    if (pairP > 0.02) {
      const pinScale = easeOutBack(prog(tSec, pairStart, pairStart + 0.42));
      drawBoundaryPin(ctx, segStartX, barY, pinH, '#059669', '#065F46', pinScale, hlClosing);
      if (pairP > 0.55) {
        ctx.save();
        ctx.fillStyle = '#065F46';
        ctx.font = `700 12px ${FONT_SANS}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(cfg.nodeLabelFormatter(k + 1), segStartX + 6, barY - 2);
        ctx.restore();
      }
    }

    bboxes.push({
      id: `interval-pair-${k}`,
      role: 'graphic',
      x: pRect.x,
      y: pRect.y,
      w: pRect.w,
      h: pRect.h,
    });
  }

  // 右端封口端点专属高亮列（+1）
  ctx.save();
  ctx.fillStyle = closingP > 0.05 ? 'rgba(255, 247, 237, 0.96)' : 'rgba(248, 250, 252, 0.65)';
  roundRectPath(ctx, closingRect.x + 1, closingRect.y + 2, closingRect.w - 2, closingRect.h - 4, 7);
  ctx.fill();
  ctx.strokeStyle = closingP > 0.05 ? '#EA580C' : '#CBD5E1';
  ctx.lineWidth = closingP > 0.05 || hlClosing ? 2.0 : 1.1;
  if (closingP <= 0.05) ctx.setLineDash([3, 3]);
  ctx.stroke();
  ctx.setLineDash([]);

  // 右端标尺终点刻度
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(closingAnchorX, barY - 2);
  ctx.lineTo(closingAnchorX, barY + barH + 2);
  ctx.stroke();

  if (closingP > 0.02) {
    drawBoundaryPin(
      ctx,
      closingAnchorX,
      barY,
      pinH,
      '#EA580C',
      '#9A3412',
      clamp(closingP, 0.05, 1.12),
      true
    );
    ctx.fillStyle = '#C2410C';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(cfg.closingBadgeText || '终点', closingRect.x + closingRect.w / 2, closingRect.y + 4);

    ctx.textBaseline = 'top';
    const idxY = Math.min(closingRect.y + closingRect.h - 15, barY + barH + 2);
    ctx.fillText(cfg.nodeLabelFormatter(nSeg + 1), closingRect.x + closingRect.w / 2, idxY);
  } else {
    ctx.fillStyle = '#94A3B8';
    ctx.font = `700 12px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', closingRect.x + closingRect.w / 2, closingRect.y + closingRect.h * 0.35);
  }
  ctx.restore();

  bboxes.push({
    id: 'interval-closing-end',
    role: 'graphic',
    x: closingRect.x,
    y: closingRect.y,
    w: closingRect.w,
    h: closingRect.h,
  });

  return bboxes;
}

export function renderDualTopologyInterval(
  env: RenderEnv,
  cfg: DualTopologyIntervalConfig
): BBoxItem[] {
  const { ctx } = env;
  const durationMs = env.durationMs || 6000;
  const tSec = clamp(env.timeMs, 0, durationMs) / 1000;
  const safe = getSafeStageRect(env);
  const bboxes: BBoxItem[] = [];

  const nSeg = Math.max(3, cfg.intervalCount);

  const topSpec = {
    id: 'topology-top-banner',
    text: cfg.topStatusAt(tSec),
    color: tSec < 2.7 ? '#DC2626' : '#059669',
  };
  const botSpec = {
    id: 'topology-bot-banner',
    text: cfg.bottomSummaryAt(tSec),
    color: '#7C3AED',
  };

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawBannerCard(ctx, topPlan, bboxes);
  if (botPlan) drawBannerCard(ctx, botPlan, bboxes);

  const bandGap = 6;
  const openH = Math.max(34, Math.floor((stage.h - bandGap) * 0.45));
  const openRect: ZoneRect = {
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: openH,
  };
  const loopRect: ZoneRect = {
    x: stage.x,
    y: openRect.y + openRect.h + bandGap,
    w: stage.w,
    h: Math.max(36, stage.y + stage.h - (openRect.y + openRect.h + bandGap)),
  };

  const openP = easeOutCubic(prog(tSec, 0.15, 2.2));
  const hlOpen = isGroupHighlighted(env, ['openInterior']);
  const hlLoop = isGroupHighlighted(env, ['closedLoop']);

  // 1. 上半区：两端受阻开区间模型（段数 - 1）
  ctx.save();
  ctx.fillStyle = 'rgba(254, 242, 242, 0.65)';
  roundRectPath(ctx, openRect.x, openRect.y, openRect.w, openRect.h, 8);
  ctx.fill();
  ctx.strokeStyle = hlOpen ? '#DC2626' : '#FCA5A5';
  ctx.lineWidth = hlOpen ? 2.0 : 1.2;
  ctx.stroke();

  const visualSpanW = Math.floor(openRect.w * 0.58);
  const blockW = 20;
  const lineLeft = openRect.x + 6 + blockW;
  const lineRight = openRect.x + visualSpanW - blockW;
  const lineY = Math.round(openRect.y + openRect.h * 0.68);
  const segStep = Math.max(16, (lineRight - lineLeft) / nSeg);

  // 两端障碍块
  for (const bx of [lineLeft - blockW, lineRight]) {
    const bh = Math.min(24, openRect.h - 10);
    const by = Math.max(openRect.y + 4, lineY - bh + 4);
    ctx.fillStyle = '#E2E8F0';
    roundRectPath(ctx, bx, by, blockW, bh, 3);
    ctx.fill();
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#475569';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cfg.boundaryBlockLabel, bx + blockW / 2, by + bh / 2 + 0.5);
  }

  // nSeg 段间隔条与 nSeg-1 个内部节点
  for (let k = 0; k < nSeg; k++) {
    const x0 = lineLeft + k * segStep;
    const x1 = x0 + segStep;
    ctx.strokeStyle = cfg.segmentColors[k % cfg.segmentColors.length];
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(x0 + 1, lineY);
    ctx.lineTo(lerp(x0 + 1, x1 - 1, Math.max(0.2, openP)), lineY);
    ctx.stroke();
  }

  const miniPinH = Math.max(10, Math.min(18, lineY - openRect.y - 6));
  for (let m = 1; m < nSeg; m++) {
    const nodeEnterP = easeOutBack(prog(tSec, 0.55 + (m - 1) * 0.35, 1.0 + (m - 1) * 0.35));
    drawBoundaryPin(ctx, lineLeft + m * segStep, lineY, miniPinH, '#059669', '#065F46', nodeEnterP, hlOpen);
  }

  // 右侧结论角标（严格限制在 openRect 右侧 40% 内）
  const infoCenterX = openRect.x + visualSpanW + (openRect.w - visualSpanW) / 2;
  ctx.fillStyle = '#991B1B';
  ctx.font = `700 12px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (openRect.h >= 42) {
    ctx.fillText(cfg.openInteriorTitle, infoCenterX, openRect.y + openRect.h * 0.33);
    ctx.fillStyle = '#DC2626';
    ctx.fillText(cfg.openFormulaBadge, infoCenterX, openRect.y + openRect.h * 0.70);
  } else {
    ctx.fillText(cfg.openFormulaBadge, infoCenterX, openRect.y + openRect.h * 0.52);
  }
  ctx.restore();

  bboxes.push({
    id: 'interval-open-band',
    role: 'graphic',
    x: openRect.x,
    y: openRect.y,
    w: openRect.w,
    h: openRect.h,
  });

  // 2. 下半区：首尾闭合环形模型（点数 = 段数）
  const loopSweepP = easeInOutCubic(prog(tSec, 2.55, 4.35));
  ctx.save();
  ctx.fillStyle = 'rgba(236, 253, 245, 0.72)';
  roundRectPath(ctx, loopRect.x, loopRect.y, loopRect.w, loopRect.h, 8);
  ctx.fill();
  ctx.strokeStyle = hlLoop || tSec >= 2.6 ? '#059669' : '#A7F3D0';
  ctx.lineWidth = hlLoop ? 2.1 : 1.3;
  ctx.stroke();

  const ringAreaW = Math.floor(loopRect.w * 0.56);
  const ringCx = loopRect.x + ringAreaW * 0.52;
  const ringCy = loopRect.y + loopRect.h * 0.52;
  const rx = Math.max(20, Math.min(44, ringAreaW * 0.36));
  const ry = Math.max(11, Math.min(24, (loopRect.h - 12) * 0.42));

  // 背景淡椭圆轨迹
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(ringCx, ringCy, rx, ry, 0, 0, Math.PI * 2);
  ctx.stroke();

  // 按进度顺时针扫出 nSeg 段弧，每段起点配对 1 个边界点
  for (let k = 0; k < nSeg; k++) {
    const segP = clamp01(loopSweepP * nSeg - k);
    if (segP <= 0.02) continue;

    const a0 = -Math.PI / 2 + (k / nSeg) * Math.PI * 2;
    const a1 = a0 + (segP / nSeg) * Math.PI * 2;
    const col = cfg.segmentColors[k % cfg.segmentColors.length];

    ctx.strokeStyle = col;
    ctx.lineWidth = 3.8;
    ctx.beginPath();
    ctx.ellipse(ringCx, ringCy, rx, ry, 0, a0, a1);
    ctx.stroke();

    const nx = ringCx + rx * Math.cos(a0);
    const ny = ringCy + ry * Math.sin(a0);
    ctx.fillStyle = '#059669';
    ctx.beginPath();
    ctx.arc(nx, ny, 5.0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  const loopInfoX = loopRect.x + ringAreaW + (loopRect.w - ringAreaW) / 2;
  ctx.fillStyle = '#065F46';
  ctx.font = `700 12px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (loopRect.h >= 42) {
    ctx.fillText(cfg.closedLoopTitle, loopInfoX, loopRect.y + loopRect.h * 0.33);
    ctx.fillStyle = '#059669';
    ctx.fillText(cfg.closedFormulaBadge, loopInfoX, loopRect.y + loopRect.h * 0.70);
  } else {
    ctx.fillText(cfg.closedFormulaBadge, loopInfoX, loopRect.y + loopRect.h * 0.52);
  }
  ctx.restore();

  bboxes.push({
    id: 'interval-loop-band',
    role: 'graphic',
    x: loopRect.x,
    y: loopRect.y,
    w: loopRect.w,
    h: loopRect.h,
  });

  return bboxes;
}

// ============================================================================
// ㉞ DualVectorTrackModel（连续路线相向会合色带切分 & 同向双轨消差追平）
// ============================================================================

export interface OppositeConvergenceTrackConfig {
  mode: 'meet_opposite';
  totalDistance: number;
  leftRate: number;
  rightRate: number;
  stepCount: number;
  leftVectorBadge: string;
  rightVectorBadge: string;
  convergeFlagBadge: string;
  distanceUnitSuffix: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryAt: (tSec: number) => string;
}

export interface ParallelPursuitTrackConfig {
  mode: 'chase_same_dir';
  totalTrackScale: number;
  initialGap: number;
  fastRate: number;
  slowRate: number;
  stepCount: number;
  fastLaneBadge: string;
  slowLaneBadge: string;
  initialGapBadge: string;
  catchUpBadge: string;
  distanceUnitSuffix: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryAt: (tSec: number) => string;
}

export type DualVectorTrackModelConfig =
  | OppositeConvergenceTrackConfig
  | ParallelPursuitTrackConfig;

export function renderDualVectorTrackModel(
  env: RenderEnv,
  config: DualVectorTrackModelConfig
): BBoxItem[] {
  if (config.mode === 'chase_same_dir') {
    return renderParallelPursuitTrack(env, config);
  }
  return renderOppositeConvergenceTrack(env, config);
}

export function renderOppositeConvergenceTrack(
  env: RenderEnv,
  cfg: OppositeConvergenceTrackConfig
): BBoxItem[] {
  const { ctx } = env;
  const durationMs = env.durationMs || 6000;
  const tSec = clamp(env.timeMs, 0, durationMs) / 1000;
  const safe = getSafeStageRect(env);
  const bboxes: BBoxItem[] = [];

  const totalDist = Math.max(10, cfg.totalDistance);
  const steps = Math.max(1, cfg.stepCount);
  const tau = clamp((tSec - 0.75) / 3.6, 0, 1) * steps; // 0 .. steps 连续匀速时间参数
  const meetFlagP = easeOutBack(prog(tSec, 4.35, 5.0));

  const topSpec = {
    id: 'opposite-top-banner',
    text: cfg.topStatusAt(tSec),
    color: meetFlagP > 0.1 ? '#DC2626' : '#2563EB',
  };
  const botSpec = {
    id: 'opposite-bot-banner',
    text: cfg.bottomSummaryAt(tSec),
    color: meetFlagP > 0.1 ? '#059669' : '#7C3AED',
  };

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawBannerCard(ctx, topPlan, bboxes);
  if (botPlan) drawBannerCard(ctx, botPlan, bboxes);

  // 顶部左右矢量速率徽章行
  const badgeRowH = 22;
  const halfBadgeW = Math.floor((stage.w - 8) / 2);
  const leftBadgeRect: ZoneRect = {
    x: stage.x,
    y: stage.y,
    w: halfBadgeW,
    h: badgeRowH,
  };
  const rightBadgeRect: ZoneRect = {
    x: stage.x + halfBadgeW + 8,
    y: stage.y,
    w: stage.w - halfBadgeW - 8,
    h: badgeRowH,
  };

  const hlLeft = isGroupHighlighted(env, ['leftRate', 'combinedRate']);
  const hlRight = isGroupHighlighted(env, ['rightRate', 'combinedRate']);
  const hlMeet = isGroupHighlighted(env, ['meetPoint', 'meetTime']);

  for (const item of [
    { rect: leftBadgeRect, text: cfg.leftVectorBadge, col: '#2563EB', bg: '#EFF6FF', id: 'opposite-left-badge', hl: hlLeft },
    { rect: rightBadgeRect, text: cfg.rightVectorBadge, col: '#EA580C', bg: '#FFF7ED', id: 'opposite-right-badge', hl: hlRight },
  ]) {
    ctx.save();
    ctx.fillStyle = item.bg;
    roundRectPath(ctx, item.rect.x, item.rect.y, item.rect.w, item.rect.h, 6);
    ctx.fill();
    ctx.strokeStyle = item.col;
    ctx.lineWidth = item.hl ? 2.0 : 1.25;
    ctx.stroke();
    ctx.fillStyle = item.col;
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.text, item.rect.x + item.rect.w / 2, item.rect.y + item.rect.h / 2 + 0.5);
    ctx.restore();

    bboxes.push({
      id: item.id,
      role: 'label',
      x: item.rect.x,
      y: item.rect.y,
      w: item.rect.w,
      h: item.rect.h,
    });
  }

  // 下方连续路线与分段色带舞台
  const roadBox: ZoneRect = {
    x: stage.x,
    y: stage.y + badgeRowH + 5,
    w: stage.w,
    h: Math.max(44, stage.h - badgeRowH - 5),
  };

  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  roundRectPath(ctx, roadBox.x, roadBox.y, roadBox.w, roadBox.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const trackLeft = roadBox.x + 16;
  const trackRight = roadBox.x + roadBox.w - 16;
  const trackSpan = Math.max(120, trackRight - trackLeft);
  const distToX = (d: number) => trackLeft + (clamp(d, 0, totalDist) / totalDist) * trackSpan;

  const ribbonH = Math.max(12, Math.min(18, Math.floor(roadBox.h * 0.24)));
  const ribbonY = Math.round(roadBox.y + roadBox.h * 0.52);

  // 未走路面底槽
  ctx.fillStyle = '#F1F5F9';
  roundRectPath(ctx, trackLeft, ribbonY, trackSpan, ribbonH, 4);
  ctx.fill();
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1;
  ctx.stroke();

  const blueShades = ['#60A5FA', '#3B82F6', '#1D4ED8'];
  const orangeShades = ['#FDBA74', '#F97316', '#C2410C'];

  for (let m = 0; m < steps; m++) {
    const frac = clamp01(tau - m);
    if (frac <= 0.005) continue;

    // 左侧动点第 m+1 单位时间色带
    const l0 = distToX(m * cfg.leftRate);
    const l1 = distToX((m + frac) * cfg.leftRate);
    ctx.fillStyle = blueShades[m % blueShades.length];
    ctx.fillRect(l0, ribbonY + 1, Math.max(1, l1 - l0), ribbonH - 2);
    if (frac >= 0.98) {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(l1, ribbonY);
      ctx.lineTo(l1, ribbonY + ribbonH);
      ctx.stroke();
    }

    // 右侧动点第 m+1 单位时间色带
    const rEnd = distToX(totalDist - m * cfg.rightRate);
    const rStart = distToX(totalDist - (m + frac) * cfg.rightRate);
    ctx.fillStyle = orangeShades[m % orangeShades.length];
    ctx.fillRect(rStart, ribbonY + 1, Math.max(1, rEnd - rStart), ribbonH - 2);
    if (frac >= 0.98) {
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(rStart, ribbonY);
      ctx.lineTo(rStart, ribbonY + ribbonH);
      ctx.stroke();
    }
  }

  // 关键路程刻度标注（0, 会合点, 总路程）
  const meetDist = steps * cfg.leftRate;
  const tickY = Math.min(roadBox.y + roadBox.h - 2, ribbonY + ribbonH + 14);
  ctx.font = `700 12px ${FONT_MONO}`;
  ctx.textBaseline = 'bottom';

  ctx.fillStyle = '#475569';
  ctx.textAlign = 'left';
  ctx.fillText(`0`, trackLeft, tickY);

  ctx.textAlign = 'right';
  ctx.fillText(`${totalDist}${cfg.distanceUnitSuffix}`, trackRight, tickY);

  const posLX = distToX(tau * cfg.leftRate);
  const posRX = distToX(totalDist - tau * cfg.rightRate);
  const dotY = ribbonY + ribbonH / 2;

  // 左右实时动点与速度矢量箭头
  if (tau < steps - 0.02) {
    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(posLX, dotY - ribbonH / 2 - 6);
    ctx.lineTo(Math.min(trackRight, posLX + 14), dotY - ribbonH / 2 - 6);
    ctx.stroke();
    drawVectorArrowhead(ctx, Math.min(trackRight, posLX + 16), dotY - ribbonH / 2 - 6, 0, 5.5, '#1D4ED8');

    ctx.strokeStyle = '#C2410C';
    ctx.beginPath();
    ctx.moveTo(posRX, dotY - ribbonH / 2 - 6);
    ctx.lineTo(Math.max(trackLeft, posRX - 14), dotY - ribbonH / 2 - 6);
    ctx.stroke();
    drawVectorArrowhead(ctx, Math.max(trackLeft, posRX - 16), dotY - ribbonH / 2 - 6, Math.PI, 5.5, '#C2410C');
  }

  for (const pt of [
    { x: posLX, col: '#2563EB' },
    { x: posRX, col: '#EA580C' },
  ]) {
    ctx.fillStyle = pt.col;
    ctx.beginPath();
    ctx.arc(pt.x, dotY, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  // 会合点红色标旗与精确刻度锁定
  if (meetFlagP > 0.02 || hlMeet) {
    const mx = distToX(meetDist);
    const poleH = Math.max(16, Math.min(26, ribbonY - roadBox.y - 6)) * clamp(meetFlagP, 0.2, 1.05);
    const poleTopY = ribbonY - poleH;

    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(mx, ribbonY + 2);
    ctx.lineTo(mx, poleTopY);
    ctx.stroke();

    ctx.fillStyle = '#DC2626';
    ctx.beginPath();
    ctx.moveTo(mx, poleTopY);
    ctx.lineTo(mx + 13, poleTopY + 5);
    ctx.lineTo(mx, poleTopY + 10);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#DC2626';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${meetDist}${cfg.distanceUnitSuffix}`, mx, tickY);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const badgeX = Math.min(roadBox.x + roadBox.w - 72, mx + 15);
    ctx.fillText(cfg.convergeFlagBadge, badgeX, roadBox.y + 3);
  }
  ctx.restore();

  bboxes.push({
    id: 'opposite-road-stage',
    role: 'graphic',
    x: roadBox.x,
    y: roadBox.y,
    w: roadBox.w,
    h: roadBox.h,
  });

  return bboxes;
}

export function renderParallelPursuitTrack(
  env: RenderEnv,
  cfg: ParallelPursuitTrackConfig
): BBoxItem[] {
  const { ctx } = env;
  const durationMs = env.durationMs || 6000;
  const tSec = clamp(env.timeMs, 0, durationMs) / 1000;
  const safe = getSafeStageRect(env);
  const bboxes: BBoxItem[] = [];

  const maxDist = Math.max(20, cfg.totalTrackScale);
  const steps = Math.max(1, cfg.stepCount);
  const tau = clamp((tSec - 0.75) / 3.6, 0, 1) * steps;
  const finishP = easeOutCubic(prog(tSec, 4.35, 5.0));

  const topSpec = {
    id: 'pursuit-top-banner',
    text: cfg.topStatusAt(tSec),
    color: finishP > 0.2 ? '#059669' : '#2563EB',
  };
  const botSpec = {
    id: 'pursuit-bot-banner',
    text: cfg.bottomSummaryAt(tSec),
    color: finishP > 0.2 ? '#059669' : '#DC2626',
  };

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawBannerCard(ctx, topPlan, bboxes);
  if (botPlan) drawBannerCard(ctx, botPlan, bboxes);

  const laneGap = 6;
  const fastH = Math.max(34, Math.floor((stage.h - laneGap) / 2));
  const fastLane: ZoneRect = {
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: fastH,
  };
  const slowLane: ZoneRect = {
    x: stage.x,
    y: fastLane.y + fastLane.h + laneGap,
    w: stage.w,
    h: Math.max(34, stage.y + stage.h - (fastLane.y + fastLane.h + laneGap)),
  };

  const labelColW = 70;
  const axisLeft = stage.x + labelColW;
  const axisRight = stage.x + stage.w - 14;
  const axisSpan = Math.max(100, axisRight - axisLeft);
  const distToX = (d: number) => axisLeft + (clamp(d, 0, maxDist) / maxDist) * axisSpan;

  const hlFast = isGroupHighlighted(env, ['fastRate', 'rateDiff']);
  const hlGap = isGroupHighlighted(env, ['initialGap', 'catchUpTime']);

  // 1. 上方快者跑道
  ctx.save();
  ctx.fillStyle = 'rgba(239, 246, 255, 0.78)';
  roundRectPath(ctx, fastLane.x, fastLane.y, fastLane.w, fastLane.h, 8);
  ctx.fill();
  ctx.strokeStyle = hlFast ? '#2563EB' : '#93C5FD';
  ctx.lineWidth = hlFast ? 2.0 : 1.2;
  ctx.stroke();

  ctx.fillStyle = '#1D4ED8';
  ctx.font = `700 12px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(cfg.fastLaneBadge, fastLane.x + 6, fastLane.y + fastLane.h / 2 + 0.5);

  const fastBarY = Math.round(fastLane.y + fastLane.h * 0.54);
  const barH = 9;
  ctx.fillStyle = '#E2E8F0';
  roundRectPath(ctx, axisLeft, fastBarY - barH / 2, axisSpan, barH, 4);
  ctx.fill();

  const fastDistNow = tau * cfg.fastRate;
  const fastShades = ['#60A5FA', '#3B82F6', '#1D4ED8'];
  for (let m = 0; m < steps; m++) {
    const f = clamp01(tau - m);
    if (f <= 0.005) continue;
    const x0 = distToX(m * cfg.fastRate);
    const x1 = distToX((m + f) * cfg.fastRate);
    ctx.fillStyle = fastShades[m % fastShades.length];
    ctx.fillRect(x0, fastBarY - barH / 2, Math.max(1, x1 - x0), barH);
  }

  const fastDotX = distToX(fastDistNow);
  ctx.fillStyle = '#2563EB';
  ctx.beginPath();
  ctx.arc(fastDotX, fastBarY, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  bboxes.push({
    id: 'pursuit-fast-lane',
    role: 'graphic',
    x: fastLane.x,
    y: fastLane.y,
    w: fastLane.w,
    h: fastLane.h,
  });

  // 2. 下方慢者跑道（含初始领先红框与逐分钟削减刻度）
  ctx.save();
  ctx.fillStyle = 'rgba(255, 247, 237, 0.82)';
  roundRectPath(ctx, slowLane.x, slowLane.y, slowLane.w, slowLane.h, 8);
  ctx.fill();
  ctx.strokeStyle = hlGap ? '#DC2626' : '#FDBA74';
  ctx.lineWidth = hlGap ? 2.0 : 1.2;
  ctx.stroke();

  ctx.fillStyle = '#C2410C';
  ctx.font = `700 12px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(cfg.slowLaneBadge, slowLane.x + 6, slowLane.y + slowLane.h / 2 + 0.5);

  const slowBarY = Math.round(slowLane.y + slowLane.h * 0.58);
  ctx.fillStyle = '#E2E8F0';
  roundRectPath(ctx, axisLeft, slowBarY - barH / 2, axisSpan, barH, 4);
  ctx.fill();

  // 初始差距红框 [0 .. initialGap]，并切为 steps 份展示每单位时间削减 1 份差距
  const gapEndX = distToX(cfg.initialGap);
  const gapW = Math.max(16, gapEndX - axisLeft);
  const shavedRatio = clamp01(tau / steps);

  ctx.fillStyle = 'rgba(254, 226, 226, 0.9)';
  roundRectPath(ctx, axisLeft, slowBarY - barH / 2 - 2, gapW, barH + 4, 3);
  ctx.fill();
  // 已追回削掉的部分覆盖淡绿斜纹色块
  if (shavedRatio > 0.01) {
    ctx.fillStyle = 'rgba(16, 185, 129, 0.28)';
    ctx.fillRect(axisLeft + 1, slowBarY - barH / 2 - 1, (gapW - 2) * shavedRatio, barH + 2);
  }
  ctx.setLineDash([3, 2]);
  ctx.strokeStyle = '#DC2626';
  ctx.lineWidth = 1.4;
  roundRectPath(ctx, axisLeft, slowBarY - barH / 2 - 2, gapW, barH + 4, 3);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = '#DC2626';
  ctx.font = `700 12px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(cfg.initialGapBadge, axisLeft, slowLane.y + 2);

  // 慢者行进轨迹 [initialGap .. initialGap + tau * slowRate]
  const slowDistNow = cfg.initialGap + tau * cfg.slowRate;
  const slowShades = ['#FDBA74', '#FB923C', '#EA580C'];
  for (let m = 0; m < steps; m++) {
    const f = clamp01(tau - m);
    if (f <= 0.005) continue;
    const x0 = distToX(cfg.initialGap + m * cfg.slowRate);
    const x1 = distToX(cfg.initialGap + (m + f) * cfg.slowRate);
    ctx.fillStyle = slowShades[m % slowShades.length];
    ctx.fillRect(x0, slowBarY - barH / 2, Math.max(1, x1 - x0), barH);
  }

  const slowDotX = distToX(slowDistNow);
  ctx.fillStyle = '#EA580C';
  ctx.beginPath();
  ctx.arc(slowDotX, slowBarY, 5.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  // 竖直对齐虚线与终点追平绿线（严格在 stage 内绘制视觉引导线）
  ctx.save();
  if (finishP > 0.05) {
    const fx = distToX(steps * cfg.fastRate);
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([4, 2]);
    ctx.beginPath();
    ctx.moveTo(fx, fastLane.y + 4);
    ctx.lineTo(fx, slowLane.y + slowLane.h - 4);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#059669';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(cfg.catchUpBadge, fx - 4, fastLane.y + 2);
  } else if (tau > 0.05) {
    // 实时剩余差距连线
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.55)';
    ctx.lineWidth = 1.3;
    ctx.setLineDash([2, 2]);
    ctx.beginPath();
    ctx.moveTo(fastDotX, fastBarY);
    ctx.lineTo(slowDotX, slowBarY);
    ctx.stroke();
  }
  ctx.restore();

  bboxes.push({
    id: 'pursuit-slow-lane',
    role: 'graphic',
    x: slowLane.x,
    y: slowLane.y,
    w: slowLane.w,
    h: slowLane.h,
  });

  return bboxes;
}

// ============================================================================
// ㉟ ExclusionTruthTable（二维真值 ✓ / × 排除与十字激光锁定推理表）
// ============================================================================

export interface TruthCellRule {
  row: number;
  col: number;
  mark: 'true' | 'falseDirect' | 'falseAuto';
  triggerSec: number;
}

export interface CrossBeamSpec {
  pivotRow: number;
  pivotCol: number;
  startSec: number;
  endSec: number;
  rowOnlyOrColOnly?: 'both' | 'colOnly' | 'rowOnly';
}

export interface RowAssignmentSummary {
  rowLabel: string;
  pendingText: string;
  resolvedText: string;
  resolveSec: number;
  accentColor: string;
  groupKey: string;
}

export interface ExclusionTruthTableConfig {
  rowHeaders: readonly string[];
  colHeaders: readonly string[];
  cellRules: readonly TruthCellRule[];
  crossBeams: readonly CrossBeamSpec[];
  rowSummaries: readonly RowAssignmentSummary[];
  topStatusAt: (tSec: number) => string;
  bottomSummaryAt: (tSec: number) => string;
}

export function renderExclusionTruthTable(
  env: RenderEnv,
  cfg: ExclusionTruthTableConfig
): BBoxItem[] {
  const { ctx } = env;
  const durationMs = env.durationMs || 6000;
  const tSec = clamp(env.timeMs, 0, durationMs) / 1000;
  const safe = getSafeStageRect(env);
  const bboxes: BBoxItem[] = [];

  const nRows = Math.max(2, cfg.rowHeaders.length);
  const nCols = Math.max(2, cfg.colHeaders.length);

  const topSpec = {
    id: 'truth-top-banner',
    text: cfg.topStatusAt(tSec),
    color: tSec < 1.85 ? '#DC2626' : tSec < 3.55 ? '#059669' : '#2563EB',
  };
  const botSpec = {
    id: 'truth-bot-banner',
    text: cfg.bottomSummaryAt(tSec),
    color: tSec >= 4.9 ? '#059669' : '#475569',
  };

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawBannerCard(ctx, topPlan, bboxes);
  if (botPlan) drawBannerCard(ctx, botPlan, bboxes);

  const panelGap = 8;
  const tableW = Math.floor(stage.w * 0.60);
  const tableRect: ZoneRect = {
    x: stage.x,
    y: stage.y,
    w: tableW,
    h: stage.h,
  };
  const summaryRect: ZoneRect = {
    x: tableRect.x + tableRect.w + panelGap,
    y: stage.y,
    w: Math.max(88, stage.x + stage.w - (tableRect.x + tableRect.w + panelGap)),
    h: stage.h,
  };

  const rowHdrW = Math.min(38, Math.max(30, Math.floor(tableRect.w * 0.21)));
  const colHdrH = Math.max(19, Math.min(26, Math.floor(tableRect.h * 0.24)));
  const cellW = (tableRect.w - rowHdrW) / nCols;
  const cellH = (tableRect.h - colHdrH) / nRows;

  // 1. 左侧：3×3 二维推理真值表
  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  roundRectPath(ctx, tableRect.x, tableRect.y, tableRect.w, tableRect.h, 8);
  ctx.fill();
  ctx.clip();

  // 表头底色
  ctx.fillStyle = '#F1F5F9';
  ctx.fillRect(tableRect.x, tableRect.y, tableRect.w, colHdrH);
  ctx.fillRect(tableRect.x, tableRect.y, rowHdrW, tableRect.h);

  // 绘制各个单元格状态底色与 ✓ / × 符号
  const ruleMap = new Map<string, TruthCellRule>();
  for (const r of cfg.cellRules) {
    ruleMap.set(`${r.row}:${r.col}`, r);
  }

  for (let r = 0; r < nRows; r++) {
    for (let c = 0; c < nCols; c++) {
      const cx = tableRect.x + rowHdrW + c * cellW;
      const cy = tableRect.y + colHdrH + r * cellH;
      const rule = ruleMap.get(`${r}:${c}`);

      if (rule && tSec >= rule.triggerSec) {
        const popP = easeOutBack(prog(tSec, rule.triggerSec, rule.triggerSec + 0.34));
        if (rule.mark === 'true') {
          ctx.fillStyle = 'rgba(220, 252, 231, 0.92)';
          ctx.fillRect(cx + 1, cy + 1, cellW - 2, cellH - 2);
          ctx.fillStyle = '#059669';
          ctx.font = `700 ${Math.max(12, Math.min(15, Math.round(13 * clamp(popP, 0.85, 1.1))))}px ${FONT_SANS}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('✓', cx + cellW / 2, cy + cellH / 2 + 0.5);
        } else if (rule.mark === 'falseDirect') {
          ctx.fillStyle = 'rgba(254, 226, 226, 0.88)';
          ctx.fillRect(cx + 1, cy + 1, cellW - 2, cellH - 2);
          ctx.fillStyle = '#DC2626';
          ctx.font = `700 13px ${FONT_SANS}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('×', cx + cellW / 2, cy + cellH / 2 + 0.5);
        } else {
          ctx.fillStyle = 'rgba(241, 245, 249, 0.9)';
          ctx.fillRect(cx + 1, cy + 1, cellW - 2, cellH - 2);
          ctx.fillStyle = '#64748B';
          ctx.font = `700 12px ${FONT_SANS}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('×', cx + cellW / 2, cy + cellH / 2 + 0.5);
        }
      }
    }
  }

  // 十字排除激光扫描线（从确认 ✓ 格向同行、同列发射自动封锁光束）
  const gridBodyLeft = tableRect.x + rowHdrW;
  const gridBodyTop = tableRect.y + colHdrH;
  const gridBodyRight = tableRect.x + tableRect.w;
  const gridBodyBottom = tableRect.y + tableRect.h;

  for (const beam of cfg.crossBeams) {
    if (tSec < beam.startSec || tSec > beam.endSec + 0.65) continue;
    const sweepP = easeOutCubic(prog(tSec, beam.startSec, beam.endSec));
    const fadeP = tSec <= beam.endSec ? 1 : 1 - prog(tSec, beam.endSec, beam.endSec + 0.65);
    const px = gridBodyLeft + (beam.pivotCol + 0.5) * cellW;
    const py = gridBodyTop + (beam.pivotRow + 0.5) * cellH;
    const mode = beam.rowOnlyOrColOnly ?? 'both';

    ctx.save();
    ctx.globalAlpha = 0.82 * fadeP;
    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = 2.4;
    if (mode === 'both' || mode === 'rowOnly') {
      ctx.beginPath();
      ctx.moveTo(lerp(px, gridBodyLeft + 3, sweepP), py);
      ctx.lineTo(lerp(px, gridBodyRight - 3, sweepP), py);
      ctx.stroke();
    }
    if (mode === 'both' || mode === 'colOnly') {
      ctx.beginPath();
      ctx.moveTo(px, lerp(py, gridBodyTop + 3, sweepP));
      ctx.lineTo(px, lerp(py, gridBodyBottom - 3, sweepP));
      ctx.stroke();
    }
    ctx.restore();
  }

  // 行列标题与网格分割线
  ctx.fillStyle = '#1E293B';
  ctx.font = `700 12px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let c = 0; c < nCols; c++) {
    ctx.fillText(
      cfg.colHeaders[c],
      gridBodyLeft + (c + 0.5) * cellW,
      tableRect.y + colHdrH / 2 + 0.5
    );
  }
  for (let r = 0; r < nRows; r++) {
    ctx.fillText(
      cfg.rowHeaders[r],
      tableRect.x + rowHdrW / 2,
      gridBodyTop + (r + 0.5) * cellH + 0.5
    );
  }

  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.1;
  for (let r = 0; r <= nRows; r++) {
    const y = gridBodyTop + r * cellH;
    ctx.beginPath();
    ctx.moveTo(tableRect.x, y);
    ctx.lineTo(gridBodyRight, y);
    ctx.stroke();
  }
  for (let c = 0; c <= nCols; c++) {
    const x = gridBodyLeft + c * cellW;
    ctx.beginPath();
    ctx.moveTo(x, tableRect.y);
    ctx.lineTo(x, gridBodyBottom);
    ctx.stroke();
  }
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1.3;
  roundRectPath(ctx, tableRect.x, tableRect.y, tableRect.w, tableRect.h, 8);
  ctx.stroke();
  ctx.restore();

  bboxes.push({
    id: 'truth-matrix-board',
    role: 'graphic',
    x: tableRect.x,
    y: tableRect.y,
    w: tableRect.w,
    h: tableRect.h,
  });

  // 2. 右侧：实时锁定配对结果栏
  ctx.save();
  ctx.fillStyle = 'rgba(248, 250, 252, 0.92)';
  roundRectPath(ctx, summaryRect.x, summaryRect.y, summaryRect.w, summaryRect.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.15;
  ctx.stroke();

  const slotH = (summaryRect.h - 6) / Math.max(1, cfg.rowSummaries.length);
  for (let i = 0; i < cfg.rowSummaries.length; i++) {
    const item = cfg.rowSummaries[i];
    const unlocked = tSec >= item.resolveSec;
    const hl = isGroupHighlighted(env, [item.groupKey, 'finalMatch']);
    const sy = summaryRect.y + 3 + i * slotH;
    const sh = Math.max(16, slotH - 3);

    ctx.fillStyle = unlocked ? 'rgba(236, 253, 245, 0.95)' : '#FFFFFF';
    roundRectPath(ctx, summaryRect.x + 4, sy, summaryRect.w - 8, sh, 6);
    ctx.fill();
    ctx.strokeStyle = unlocked ? item.accentColor : '#E2E8F0';
    ctx.lineWidth = unlocked && hl ? 2.0 : 1.2;
    ctx.stroke();

    ctx.fillStyle = unlocked ? item.accentColor : '#64748B';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      unlocked ? item.resolvedText : item.pendingText,
      summaryRect.x + summaryRect.w / 2,
      sy + sh / 2 + 0.5
    );
  }
  ctx.restore();

  bboxes.push({
    id: 'truth-summary-board',
    role: 'graphic',
    x: summaryRect.x,
    y: summaryRect.y,
    w: summaryRect.w,
    h: summaryRect.h,
  });

  return bboxes;
}
