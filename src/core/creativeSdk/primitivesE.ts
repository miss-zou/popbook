/**
 * 标准黑板画图工具箱 · 图元渲染引擎 E（量与计量 + 统计与概率参数化确定性渲染器）
 *
 * 覆盖 5 类标准图元（共 9 个通用子模式，纯度量/统计参数驱动，零具体故事题材耦合）：
 * - 26 ruler_and_cm2_measure   : 非零起点断尺区间测量与跳格验证 / 单位面积透明方格尺行列铺格测量
 * - 27 mass_and_liquid_kit     : 弹簧盘秤复合刻度称重与质量换算 / 多量杯液体倾倒累加与容积换算
 * - 28 unit_stair_converter    : 四级十进制阶梯顺跳与小数点右移 / 百进制面积阶梯逆跳与小数点左移
 * - 29 stat_table_and_pie      : 二维复式统计表行列光带扫掠与双向总计验算 / 扇形统计图圆心角展开与分量推导
 * - 30 probability_spinner_bag : 不等分扇格转盘旋转停驻与抽样容器球数条形占比排序
 */

import type { BBoxItem, FormulaRowSpec, RenderEnv, ZoneRect } from './types';

export type { BBoxItem, FormulaRowSpec, RenderEnv, ZoneRect };

export type PrimitiveIdE =
  | 'ruler_and_cm2_measure'
  | 'mass_and_liquid_kit'
  | 'unit_stair_converter'
  | 'stat_table_and_pie'
  | 'probability_spinner_bag';

export type DomainE = '量与计量' | '统计与概率';

export interface PrimitiveSampleDescriptorE {
  id: PrimitiveIdE;
  orderNo: number;
  domain: DomainE;
  topicsCovered: string[];
  badge: string;
  subtitle: string;
  coverageCount: number;
  subModes?: { key: string; label: string }[];
  getSceneMeta: (stressMode: boolean, subMode?: string) => {
    knownPills: { text: string; color: string }[];
    formulas: FormulaRowSpec[];
    spokenCaptionAt: (timeMs: number) => string;
    actionCaptionAt: (timeMs: number) => string;
    sampleDirectorJson: string;
    gateAtMs?: number;
  };
  renderZoneB: (env: RenderEnv) => BBoxItem[];
}

// ============================================================================
// 纯函数确定性数学、缓动、字体安全与防重叠舞台划分工具
// ============================================================================

const FONT_STACK = '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
const FONT_MONO = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
const SAFE_INNER_PAD = 8;

export function clamp(v: number, lo: number, hi: number): number {
  if (hi < lo) return lo;
  return Math.max(lo, Math.min(hi, v));
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function prog(tSec: number, t0: number, t1: number): number {
  if (t1 <= t0) return tSec >= t0 ? 1 : 0;
  return clamp01((tSec - t0) / (t1 - t0));
}

export function easeOutCubic(x: number): number {
  const t = clamp01(x);
  return 1 - Math.pow(1 - t, 3);
}

export function easeInOutCubic(x: number): number {
  const t = clamp01(x);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function easeOutBack(x: number): number {
  const t = clamp01(x);
  if (t === 0 || t === 1) return t;
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function setCanvasFont(
  ctx: CanvasRenderingContext2D,
  weight: number | string,
  sizePx: number,
  mono = false,
): number {
  const safePx = Math.max(12, Math.round(sizePx));
  ctx.font = `${weight} ${safePx}px ${mono ? FONT_MONO : FONT_STACK}`;
  return safePx;
}

export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const sw = Math.max(0, w);
  const sh = Math.max(0, h);
  const rad = Math.max(0, Math.min(r, sw / 2, sh / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + sw, y, x + sw, y + sh, rad);
  ctx.arcTo(x + sw, y + sh, x, y + sh, rad);
  ctx.arcTo(x, y + sh, x, y, rad);
  ctx.arcTo(x, y, x + sw, y, rad);
  ctx.closePath();
}

export function measureTextSafe(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontSizePx = 12,
): number {
  const safePx = Math.max(12, fontSizePx);
  if (!text) return 0;
  if (typeof ctx.measureText === 'function') {
    const m = ctx.measureText(text);
    if (m && typeof m.width === 'number' && m.width > 0) {
      return m.width;
    }
  }
  let est = 0;
  for (let i = 0; i < text.length; i++) {
    est += text.charCodeAt(i) > 255 ? safePx : safePx * 0.62;
  }
  return est;
}

export function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  fontSizePx = 12,
  maxLines = 2,
): string[] {
  const safePx = Math.max(12, fontSizePx);
  if (!text) return [''];
  const safeMax = Math.max(36, maxWidth);
  if (measureTextSafe(ctx, text, safePx) <= safeMax) {
    return [text];
  }
  const rawLines: string[] = [];
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = cur + ch;
    if (cur.length > 0 && measureTextSafe(ctx, next, safePx) > safeMax) {
      rawLines.push(cur);
      cur = ch;
    } else {
      cur = next;
    }
  }
  if (cur) rawLines.push(cur);
  if (rawLines.length <= maxLines) return rawLines;

  const trimmed = rawLines.slice(0, maxLines);
  let last = trimmed[maxLines - 1];
  while (last.length > 1 && measureTextSafe(ctx, last + '…', safePx) > safeMax) {
    last = last.slice(0, -1);
  }
  trimmed[maxLines - 1] = last + '…';
  return trimmed;
}

function fitSingleLineText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  fontSizePx = 12,
): string {
  return wrapTextLines(ctx, text, maxWidth, fontSizePx, 1)[0];
}

interface SafeStageBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

function getSafeZoneBounds(env: RenderEnv): SafeStageBounds {
  const badgeTopExtra = env.showBBox && env.zoneB.h >= 150 ? 14 : 0;
  const x = env.zoneB.x + SAFE_INNER_PAD;
  const y = env.zoneB.y + SAFE_INNER_PAD + badgeTopExtra;
  const w = Math.max(120, env.zoneB.w - SAFE_INNER_PAD * 2);
  const h = Math.max(92, env.zoneB.h - SAFE_INNER_PAD * 2 - badgeTopExtra);
  return { x, y, w, h };
}

interface MeasuredLabelPlan {
  id: string;
  lines: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  accentColor: string;
}

function planLabelCard(
  ctx: CanvasRenderingContext2D,
  id: string,
  text: string,
  slotX: number,
  slotW: number,
  anchorY: number,
  verticalAnchor: 'top' | 'bottom' | 'center',
  horizontalAlign: 'center' | 'left' | 'right',
  accentColor: string,
  maxLines = 2,
): MeasuredLabelPlan {
  ctx.save();
  setCanvasFont(ctx, 600, 12);
  const innerMaxW = Math.max(36, slotW - 14);
  const lines = wrapTextLines(ctx, text, innerMaxW, 12, maxLines);
  let textW = 0;
  for (let i = 0; i < lines.length; i++) {
    textW = Math.max(textW, measureTextSafe(ctx, lines[i], 12));
  }
  ctx.restore();

  const w = Math.min(slotW, Math.max(38, Math.ceil(textW + 14)));
  const h = lines.length * 15 + 7;
  let x = slotX + (slotW - w) / 2;
  if (horizontalAlign === 'left') x = slotX;
  if (horizontalAlign === 'right') x = slotX + slotW - w;
  x = Math.round(clamp(x, slotX, slotX + slotW - w));

  let y = anchorY;
  if (verticalAnchor === 'bottom') y = anchorY - h;
  if (verticalAnchor === 'center') y = anchorY - h / 2;
  y = Math.round(y);

  return { id, lines, x, y, w, h, accentColor };
}

function drawPlannedLabelCard(
  ctx: CanvasRenderingContext2D,
  plan: MeasuredLabelPlan,
  bboxes: BBoxItem[],
  bgAlpha = 0.95,
): BBoxItem {
  ctx.save();
  ctx.fillStyle = `rgba(255, 255, 255, ${bgAlpha})`;
  roundRectPath(ctx, plan.x, plan.y, plan.w, plan.h, 6);
  ctx.fill();
  ctx.strokeStyle = plan.accentColor;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = plan.accentColor;
  setCanvasFont(ctx, 600, 12);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let i = 0; i < plan.lines.length; i++) {
    ctx.fillText(plan.lines[i], plan.x + plan.w / 2, plan.y + 3.5 + i * 15);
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
  safe: SafeStageBounds,
  topSpec: { id: string; text: string; color: string } | null,
  botSpec: { id: string; text: string; color: string } | null,
): {
  topPlan: MeasuredLabelPlan | null;
  botPlan: MeasuredLabelPlan | null;
  stage: SafeStageBounds;
} {
  const maxLines = safe.h < 176 ? 1 : 2;
  const topPlan = topSpec
    ? planLabelCard(ctx, topSpec.id, topSpec.text, safe.x, safe.w, safe.y, 'top', 'center', topSpec.color, maxLines)
    : null;
  const botPlan = botSpec
    ? planLabelCard(
        ctx,
        botSpec.id,
        botSpec.text,
        safe.x,
        safe.w,
        safe.y + safe.h,
        'bottom',
        'center',
        botSpec.color,
        maxLines,
      )
    : null;

  const gap = 5;
  const stageTop = topPlan ? topPlan.y + topPlan.h + gap : safe.y;
  const stageBottom = botPlan ? botPlan.y - gap : safe.y + safe.h;
  const stageH = Math.max(48, stageBottom - stageTop);
  return {
    topPlan,
    botPlan,
    stage: {
      x: safe.x,
      y: stageTop,
      w: safe.w,
      h: stageH,
    },
  };
}

function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  tipX: number,
  tipY: number,
  angleRad: number,
  size: number,
  color: string,
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(
    tipX - size * Math.cos(angleRad - Math.PI / 6),
    tipY - size * Math.sin(angleRad - Math.PI / 6),
  );
  ctx.lineTo(
    tipX - size * Math.cos(angleRad + Math.PI / 6),
    tipY - size * Math.sin(angleRad + Math.PI / 6),
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function isHighlighted(env: RenderEnv, group: string): boolean {
  return Boolean(env.highlightGroup && (env.highlightGroup === group || env.highlightGroup === 'all'));
}

export function detectBBoxCollisions(items: BBoxItem[], tolerancePx = 0.5): [string, string][] {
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
  items: BBoxItem[],
  zoneB: ZoneRect,
  minPad = SAFE_INNER_PAD,
  epsilon = 0.5,
): string[] {
  const violations: string[] = [];
  const minX = zoneB.x + minPad - epsilon;
  const minY = zoneB.y + minPad - epsilon;
  const maxX = zoneB.x + zoneB.w - minPad + epsilon;
  const maxY = zoneB.y + zoneB.h - minPad + epsilon;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (
      it.w <= 0 ||
      it.h <= 0 ||
      it.x < minX ||
      it.y < minY ||
      it.x + it.w > maxX ||
      it.y + it.h > maxY
    ) {
      violations.push(it.id);
    }
  }
  return violations;
}

// ============================================================================
// 26-A 非零起点断尺区间测量与跳格验证 (BrokenRulerMeasure)
// ============================================================================

export interface BrokenRulerMeasureConfig {
  minTickCm: number;
  maxTickCm: number;
  startCm: number;
  endCm: number;
  unitLabel: string;
  specimenColor: string;
  bigArcBadgeText: string;
  hopVerifyBadgeText: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderBrokenRulerMeasure(
  env: RenderEnv,
  cfg: BrokenRulerMeasureConfig,
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const introP = easeOutCubic(prog(tSec, 0.0, 0.9));
  const alignP = easeOutCubic(prog(tSec, 0.4, 1.1));
  const bigArcP = easeInOutCubic(prog(tSec, 1.1, 2.7));
  const hopAllP = prog(tSec, 2.9, 5.0);
  const doneP = easeOutCubic(prog(tSec, 5.0, 5.7));

  const hlStart = isHighlighted(env, 'startTick');
  const hlEnd = isHighlighted(env, 'endTick');
  const hlSpan = isHighlighted(env, 'spanLen') || isHighlighted(env, 'fullGrid') || isHighlighted(env, 'halfGrid');

  const topColor = hopAllP > 0.02 ? '#059669' : bigArcP > 0.02 ? '#2563EB' : '#DC2626';
  const topSpec = { id: 'ruler-top-status', text: cfg.topStatusAt(tSec), color: topColor };
  const botSpec =
    tSec >= 1.2 || hlSpan
      ? { id: 'ruler-bot-summary', text: cfg.bottomSummaryText, color: '#059669' }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const gapY = 4;
  const upperH = Math.max(30, Math.floor((stage.h - gapY) * 0.54));
  const lowerH = Math.max(30, stage.h - upperH - gapY);

  const upperBox: ZoneRect = {
    x: stage.x + 2,
    y: stage.y,
    w: stage.w - 4,
    h: upperH,
  };
  const rulerBox: ZoneRect = {
    x: stage.x + 2,
    y: stage.y + upperH + gapY,
    w: stage.w - 4,
    h: lowerH,
  };

  const minTick = cfg.minTickCm;
  const maxTick = Math.max(minTick + 2, cfg.maxTickCm);
  const scaleLeft = rulerBox.x + 18;
  const scaleRight = rulerBox.x + rulerBox.w - 14;
  const xAtCm = (cmVal: number): number =>
    lerp(scaleLeft, scaleRight, (cmVal - minTick) / (maxTick - minTick));

  const xStart = xAtCm(cfg.startCm);
  const xEnd = xAtCm(cfg.endCm);
  const spanCm = Number((cfg.endCm - cfg.startCm).toFixed(2));
  const fullSteps = Math.floor(spanCm + 1e-6);
  const remFraction = Number((spanCm - fullSteps).toFixed(2));
  const totalHopSegments = fullSteps + (remFraction > 0.01 ? 1 : 0);

  // 1. 绘制上方待测长杆、基准对齐虚线、大跨度弧线与逐格跳数弧
  ctx.save();
  ctx.globalAlpha = clamp01(0.25 + 0.75 * introP);

  const rodH = clamp(Math.floor(upperBox.h * 0.22), 8, 13);
  const rodY = upperBox.y + upperBox.h - rodH - 3;
  const tipW = Math.min(12, Math.max(6, (xEnd - xStart) * 0.1));
  const bodyRight = Math.max(xStart + 4, xEnd - tipW);

  // 待测杆主体
  ctx.fillStyle = cfg.specimenColor;
  roundRectPath(ctx, xStart, rodY, bodyRight - xStart, rodH, 2);
  ctx.fill();
  ctx.strokeStyle = '#9A3412';
  ctx.lineWidth = hlSpan ? 2 : 1.2;
  ctx.stroke();

  // 右侧锥尖收口精确指在 xEnd
  ctx.beginPath();
  ctx.moveTo(bodyRight, rodY);
  ctx.lineTo(xEnd, rodY + rodH / 2);
  ctx.lineTo(bodyRight, rodY + rodH);
  ctx.closePath();
  ctx.fillStyle = '#FDE68A';
  ctx.fill();
  ctx.strokeStyle = '#9A3412';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // 锥尖最右端黑点精确对准 endCm
  ctx.beginPath();
  ctx.arc(xEnd, rodY + rodH / 2, 2.2, 0, Math.PI * 2);
  ctx.fillStyle = '#1E293B';
  ctx.fill();

  // 左右基准竖直虚线（在 upperBox 范围内绘制）
  if (alignP > 0.02) {
    ctx.save();
    ctx.setLineDash([3, 2]);
    ctx.lineWidth = hlStart ? 2.2 : 1.5;
    ctx.strokeStyle = '#DC2626';
    ctx.beginPath();
    ctx.moveTo(xStart, upperBox.y + 3);
    ctx.lineTo(xStart, upperBox.y + upperBox.h);
    ctx.stroke();

    ctx.lineWidth = hlEnd ? 2.2 : 1.5;
    ctx.strokeStyle = '#2563EB';
    ctx.beginPath();
    ctx.moveTo(xEnd, upperBox.y + 3);
    ctx.lineTo(xEnd, upperBox.y + upperBox.h);
    ctx.stroke();
    ctx.restore();
  }

  // 方法一：尾减首大弧线（7.5 - 2 = 5.5cm）
  if (bigArcP > 0.02) {
    const curArcEndX = lerp(xStart, xEnd, bigArcP);
    const arcBaseY = rodY - 2;
    const arcPeakY = upperBox.y + 3;
    const ctrlY = Math.max(upperBox.y + 1, arcPeakY - (arcBaseY - arcPeakY) * 0.35);

    ctx.save();
    ctx.strokeStyle = '#2563EB';
    ctx.lineWidth = hlSpan ? 2.4 : 1.8;
    ctx.beginPath();
    ctx.moveTo(xStart, arcBaseY);
    ctx.quadraticCurveTo((xStart + curArcEndX) / 2, ctrlY, curArcEndX, arcBaseY);
    ctx.stroke();

    if (bigArcP > 0.25) {
      drawArrowhead(ctx, curArcEndX, arcBaseY, Math.PI / 4, 5.5, '#2563EB');
    }

    // 弧顶内嵌精简胶囊
    if (bigArcP > 0.55 && upperBox.h >= 34) {
      setCanvasFont(ctx, 700, 12);
      const badgeTxt = fitSingleLineText(
        ctx,
        hopAllP > 0.6 ? cfg.hopVerifyBadgeText : cfg.bigArcBadgeText,
        Math.max(60, xEnd - xStart + 24),
        12,
      );
      const tw = Math.ceil(measureTextSafe(ctx, badgeTxt, 12)) + 10;
      const th = 16;
      const bx = clamp((xStart + xEnd) / 2 - tw / 2, upperBox.x + 2, upperBox.x + upperBox.w - tw - 2);
      const by = upperBox.y + 1;
      ctx.fillStyle = hopAllP > 0.6 ? '#ECFDF5' : '#EFF6FF';
      roundRectPath(ctx, bx, by, tw, th, 5);
      ctx.fill();
      ctx.strokeStyle = hopAllP > 0.6 ? '#059669' : '#2563EB';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.fillStyle = hopAllP > 0.6 ? '#065F46' : '#1E40AF';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeTxt, bx + tw / 2, by + th / 2 + 0.5);
    }
    ctx.restore();
  }

  // 方法二：逐 1cm 大格 + 0.5cm 半格跳数小弧
  if (hopAllP > 0.01 && totalHopSegments > 0) {
    for (let s = 0; s < totalHopSegments; s++) {
      const segP = clamp01(hopAllP * totalHopSegments - s);
      if (segP <= 0) continue;
      const c0 = cfg.startCm + s;
      const isPartial = s === fullSteps && remFraction > 0.01;
      const c1 = isPartial ? cfg.endCm : c0 + 1;
      const sx0 = xAtCm(c0);
      const sx1 = lerp(sx0, xAtCm(c1), easeOutCubic(segP));
      const baseY = rodY + rodH + 1;
      const hopPeak = Math.max(upperBox.y + 16, rodY - 9);

      ctx.save();
      ctx.fillStyle = isPartial ? 'rgba(234, 88, 12, 0.22)' : 'rgba(16, 185, 129, 0.20)';
      ctx.fillRect(sx0 + 0.5, rodY, Math.max(0, sx1 - sx0 - 1), rodH);

      ctx.strokeStyle = isPartial ? '#EA580C' : '#059669';
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.moveTo(sx0, baseY);
      ctx.quadraticCurveTo((sx0 + sx1) / 2, hopPeak, sx1, baseY);
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.restore();

  bboxes.push({
    id: 'broken-ruler-specimen-zone',
    role: 'graphic',
    x: upperBox.x,
    y: upperBox.y,
    w: upperBox.w,
    h: upperBox.h,
  });

  // 2. 绘制下方左侧锯齿断口直尺（从 minTickCm 起刻度，无 0 刻度）
  ctx.save();
  const rTop = rulerBox.y;
  const rBot = rulerBox.y + rulerBox.h;
  const rRight = rulerBox.x + rulerBox.w;
  const jagLeft = rulerBox.x + 5;

  ctx.beginPath();
  ctx.moveTo(jagLeft, rTop);
  ctx.lineTo(rRight - 6, rTop);
  ctx.arcTo(rRight, rTop, rRight, rTop + 6, 6);
  ctx.lineTo(rRight, rBot - 6);
  ctx.arcTo(rRight, rBot, rRight - 6, rBot, 6);
  ctx.lineTo(jagLeft + 3, rBot);
  // 左侧锯齿折断线（直观体现断尺缺损）
  const jagTeeth = 4;
  for (let k = jagTeeth; k >= 1; k--) {
    const tyMid = lerp(rTop, rBot, (k - 0.5) / jagTeeth);
    const tyTop = lerp(rTop, rBot, (k - 1) / jagTeeth);
    ctx.lineTo(jagLeft - 3, tyMid);
    ctx.lineTo(jagLeft + (k === 1 ? 0 : 3), tyTop);
  }
  ctx.closePath();

  ctx.fillStyle = '#FEF9C3';
  ctx.fill();
  ctx.strokeStyle = '#CA8A04';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 断口红线高亮警示
  ctx.beginPath();
  ctx.moveTo(jagLeft, rTop);
  for (let k = 1; k <= jagTeeth; k++) {
    const tyMid = lerp(rTop, rBot, (k - 0.5) / jagTeeth);
    const tyEnd = lerp(rTop, rBot, k / jagTeeth);
    ctx.lineTo(jagLeft - 3, tyMid);
    ctx.lineTo(jagLeft + 3, tyEnd);
  }
  ctx.strokeStyle = '#DC2626';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // 测量有效区间高亮色带
  if (doneP > 0.01 || hopAllP > 0.05) {
    const highlightEnd = hopAllP > 0.05 ? lerp(xStart, xEnd, clamp01(hopAllP)) : xEnd;
    ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
    ctx.fillRect(xStart, rTop + 1, Math.max(0, highlightEnd - xStart), rulerBox.h - 2);
  }

  // 厘米/毫米标准刻度与数字
  const totalMm = Math.round((maxTick - minTick) * 10);
  const majorTickLen = Math.min(12, Math.max(7, Math.floor(rulerBox.h * 0.34)));
  const midTickLen = Math.max(5, Math.floor(majorTickLen * 0.72));
  const mmTickLen = Math.max(3, Math.floor(majorTickLen * 0.45));

  for (let m = 0; m <= totalMm; m++) {
    const cmVal = minTick + m / 10;
    const tx = xAtCm(cmVal);
    const isMajor = m % 10 === 0;
    const isMid = m % 5 === 0 && !isMajor;
    const len = isMajor ? majorTickLen : isMid ? midTickLen : mmTickLen;

    ctx.beginPath();
    ctx.moveTo(tx, rTop);
    ctx.lineTo(tx, rTop + len);
    const isKeyEndpoint = Math.abs(cmVal - cfg.startCm) < 0.02 || Math.abs(cmVal - cfg.endCm) < 0.02;
    ctx.strokeStyle = isKeyEndpoint ? '#DC2626' : isMajor ? '#1E293B' : '#64748B';
    ctx.lineWidth = isKeyEndpoint ? 1.8 : isMajor ? 1.3 : 0.8;
    ctx.stroke();

    if (isMajor) {
      const isStartTick = Math.abs(cmVal - cfg.startCm) < 0.02;
      ctx.fillStyle = isStartTick ? '#DC2626' : '#1E293B';
      setCanvasFont(ctx, 700, 12);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(String(Math.round(cmVal)), tx, rBot - 2);
    }
  }

  // 右下角单位标注 cm
  ctx.fillStyle = '#78350F';
  setCanvasFont(ctx, 600, 12);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  if (rRight - scaleRight >= 12) {
    ctx.fillText(cfg.unitLabel, rRight - 2, rTop + rulerBox.h * 0.65);
  }
  ctx.restore();

  bboxes.push({
    id: 'broken-ruler-body-zone',
    role: 'graphic',
    x: rulerBox.x,
    y: rulerBox.y,
    w: rulerBox.w,
    h: rulerBox.h,
  });

  return bboxes;
}

// ============================================================================
// 26-B 单位面积透明方格尺铺格测面积 (Cm2GridSheet)
// ============================================================================

export interface Cm2GridSheetConfig {
  cols: number;
  rows: number;
  lengthLabel: string;
  widthLabel: string;
  unitSquareText: string;
  progressBadgeAt: (litTiles: number, totalTiles: number) => string;
  topStatusAt: (tSec: number, litTiles: number, totalTiles: number) => string;
  bottomSummaryText: string;
}

export function renderCm2GridSheet(
  env: RenderEnv,
  cfg: Cm2GridSheetConfig,
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const cols = Math.max(1, Math.round(cfg.cols));
  const rows = Math.max(1, Math.round(cfg.rows));
  const totalTiles = cols * rows;

  // 分阶段计算已铺方格数：0~1.0s 0格 -> 1.0~2.0s 第1格 -> 2.0~3.5s 铺满首行 -> 3.5~5.1s 扫满全部行
  let litTiles = 0;
  if (tSec >= 1.0 && tSec < 2.0) {
    litTiles = 1;
  } else if (tSec >= 2.0 && tSec < 3.5) {
    const pRow1 = easeOutCubic(prog(tSec, 2.0, 3.4));
    litTiles = Math.min(cols, 1 + Math.floor(pRow1 * (cols - 0.02)));
  } else if (tSec >= 3.5) {
    const pRest = easeInOutCubic(prog(tSec, 3.5, 5.0));
    litTiles = Math.min(totalTiles, cols + Math.floor(pRest * (totalTiles - cols + 0.98)));
  }

  const hlRow = isHighlighted(env, 'rowCols');
  const hlCol = isHighlighted(env, 'rowCount');
  const hlTotal = isHighlighted(env, 'totalArea');
  if (hlTotal) litTiles = totalTiles;

  const topColor = litTiles >= totalTiles ? '#059669' : litTiles >= 1 ? '#2563EB' : '#475569';
  const topSpec = {
    id: 'cm2-top-status',
    text: cfg.topStatusAt(tSec, litTiles, totalTiles),
    color: topColor,
  };
  const botSpec =
    litTiles >= cols || hlTotal
      ? { id: 'cm2-bot-summary', text: cfg.bottomSummaryText, color: '#059669' }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const sideGap = 8;
  const infoW = clamp(Math.floor(stage.w * 0.31), 84, 114);
  const leftSlotW = stage.w - infoW - sideGap;

  ctx.save();
  setCanvasFont(ctx, 700, 12);
  const measuredWidthLabelW = Math.ceil(measureTextSafe(ctx, cfg.widthLabel, 12));
  ctx.restore();

  const leftPadForLabel = Math.max(52, measuredWidthLabelW + 10);
  const topPadForLabel = 17;
  const cellSize = Math.max(
    13,
    Math.min(
      Math.floor((leftSlotW - leftPadForLabel - 6) / cols),
      Math.floor((stage.h - topPadForLabel - 4) / rows),
    ),
  );

  const rectW = cellSize * cols;
  const rectH = cellSize * rows;
  const totalBoardW = leftPadForLabel + rectW + 4;
  const totalBoardH = topPadForLabel + rectH + 4;
  const boardX = Math.round(stage.x + Math.max(0, (leftSlotW - totalBoardW) / 2));
  const boardY = Math.round(stage.y + Math.max(0, (stage.h - totalBoardH) / 2));

  const gridX = boardX + leftPadForLabel;
  const gridY = boardY + topPadForLabel;

  ctx.save();
  // 待测长方形底板
  ctx.fillStyle = '#FFFBEB';
  ctx.fillRect(gridX, gridY, rectW, rectH);
  ctx.strokeStyle = hlTotal ? '#059669' : '#334155';
  ctx.lineWidth = hlTotal ? 2.2 : 1.6;
  ctx.strokeRect(gridX, gridY, rectW, rectH);

  // 上方长标注与左侧宽标注（均在 board 包围盒内，留足像素宽度零截断）
  ctx.fillStyle = hlRow ? '#1D4ED8' : '#2563EB';
  setCanvasFont(ctx, 700, 12);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(cfg.lengthLabel, gridX + rectW / 2, boardY + 1);

  ctx.fillStyle = hlCol ? '#C2410C' : '#EA580C';
  setCanvasFont(ctx, 700, 12);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(cfg.widthLabel, gridX - 5, gridY + rectH / 2);

  // 透明方格尺网格与逐格铺设高亮
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const cx = gridX + c * cellSize;
      const cy = gridY + r * cellSize;
      const isLit = idx < litTiles;
      const isUnitOrigin = idx === 0 && litTiles >= 1;

      if (isLit) {
        ctx.fillStyle =
          litTiles >= totalTiles
            ? 'rgba(16, 185, 129, 0.24)'
            : isUnitOrigin
              ? 'rgba(37, 99, 235, 0.34)'
              : 'rgba(59, 130, 246, 0.22)';
        ctx.fillRect(cx + 0.8, cy + 0.8, cellSize - 1.6, cellSize - 1.6);

        ctx.strokeStyle = litTiles >= totalTiles ? '#059669' : '#2563EB';
        ctx.lineWidth = isUnitOrigin ? 1.7 : 1.1;
        ctx.strokeRect(cx + 0.5, cy + 0.5, cellSize - 1, cellSize - 1);

        if (cellSize >= 16) {
          ctx.fillStyle = litTiles >= totalTiles ? '#065F46' : '#1E3A8A';
          setCanvasFont(ctx, 700, 12);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(idx + 1), cx + cellSize / 2, cy + cellSize / 2 + 0.5);
        }
      } else if (tSec >= 0.8) {
        ctx.save();
        ctx.setLineDash([2, 2]);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.55)';
        ctx.lineWidth = 0.9;
        ctx.strokeRect(cx, cy, cellSize, cellSize);
        ctx.restore();
      }
    }
  }

  // 向下扫行光带特效
  if (tSec >= 3.5 && tSec < 5.05) {
    const scanP = prog(tSec, 3.5, 5.0);
    const scanY = lerp(gridY + cellSize, gridY + rectH, scanP);
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(gridX - 2, scanY);
    ctx.lineTo(gridX + rectW + 2, scanY);
    ctx.stroke();
  }
  ctx.restore();

  bboxes.push({
    id: 'cm2-grid-board',
    role: 'graphic',
    x: boardX,
    y: boardY,
    w: totalBoardW,
    h: totalBoardH,
  });

  // 右侧标准 1cm² 图例与实时铺格计数卡
  const rightX = stage.x + leftSlotW + sideGap;
  if (stage.h >= 88) {
    const cardGap = 6;
    const cardH = Math.min(40, Math.floor((stage.h - cardGap) / 2));
    const startCardY = Math.round(stage.y + (stage.h - (cardH * 2 + cardGap)) / 2);

    const planUnit = planLabelCard(
      ctx,
      'cm2-unit-legend',
      cfg.unitSquareText,
      rightX,
      infoW,
      startCardY,
      'top',
      'center',
      '#2563EB',
      2,
    );
    drawPlannedLabelCard(ctx, planUnit, bboxes);

    const countTopY = Math.max(planUnit.y + planUnit.h + cardGap, startCardY + cardH + cardGap);
    if (countTopY + 22 <= stage.y + stage.h) {
      const planCount = planLabelCard(
        ctx,
        'cm2-tile-counter',
        cfg.progressBadgeAt(litTiles, totalTiles),
        rightX,
        infoW,
        Math.min(countTopY, stage.y + stage.h - 23),
        'top',
        'center',
        litTiles >= totalTiles ? '#059669' : '#D97706',
        2,
      );
      if (planCount.y > planUnit.y + planUnit.h + 2 && planCount.y + planCount.h <= stage.y + stage.h) {
        drawPlannedLabelCard(ctx, planCount, bboxes);
      }
    }
  } else {
    const singlePlan = planLabelCard(
      ctx,
      'cm2-tile-counter',
      cfg.progressBadgeAt(litTiles, totalTiles),
      rightX,
      infoW,
      stage.y + stage.h / 2,
      'center',
      'center',
      litTiles >= totalTiles ? '#059669' : '#2563EB',
      2,
    );
    drawPlannedLabelCard(ctx, singlePlan, bboxes);
  }

  return bboxes;
}

// ============================================================================
// 27-A 弹簧盘秤复合刻度称重与质量换算 (SpringScaleMeasure)
// ============================================================================

export interface SpringScaleMeasureConfig {
  maxScaleKg: number;
  targetMassKg: number;
  dialUnitText: string;
  readingBadgeText: string;
  kgToGramBadgeText: string;
  sumGramBadgeText: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderSpringScaleMeasure(
  env: RenderEnv,
  cfg: SpringScaleMeasureConfig,
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const dropP = easeOutBack(prog(tSec, 0.5, 1.3));
  const needleP = easeOutBack(prog(tSec, 1.0, 2.5));
  const step1P = prog(tSec, 1.8, 2.6);
  const step2P = prog(tSec, 2.7, 3.9);
  const step3P = prog(tSec, 4.1, 5.2);

  const hlKg = isHighlighted(env, 'kgPart');
  const hlGram = isHighlighted(env, 'gramPart');
  const hlTotal = isHighlighted(env, 'totalGram');

  const topColor = step3P > 0.2 ? '#059669' : needleP > 0.1 ? '#2563EB' : '#475569';
  const topSpec = { id: 'scale-top-status', text: cfg.topStatusAt(tSec), color: topColor };
  const botSpec =
    step2P > 0.2 || hlTotal
      ? { id: 'scale-bot-summary', text: cfg.bottomSummaryText, color: '#059669' }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const colGap = 8;
  const leftW = clamp(Math.floor(stage.w * 0.45), 108, 162);
  const rightW = stage.w - leftW - colGap;

  const dialZone: ZoneRect = {
    x: stage.x,
    y: stage.y,
    w: leftW,
    h: stage.h,
  };

  // 绘制弹簧盘秤（上方重物块 + 金属托盘下压弹簧 + 下方 0~5kg 圆盘与指针）
  ctx.save();
  const topTrayAllowance = clamp(Math.floor(dialZone.h * 0.28), 22, 36);
  const radius = Math.max(
    24,
    Math.min(
      Math.floor((dialZone.w - 10) / 2),
      Math.floor((dialZone.h - topTrayAllowance - 6) / 2),
    ),
  );
  const cx = Math.round(dialZone.x + dialZone.w / 2);
  const cy = Math.round(dialZone.y + topTrayAllowance + radius + 2);

  const compressPx = clamp01(needleP) * 4;
  const panY = Math.round(cy - radius - 10 + compressPx);
  const panW = Math.min(dialZone.w - 16, radius * 1.45);

  // 待称质量块（从上方轻落到托盘）
  const blockW = Math.min(panW * 0.62, 46);
  const blockH = Math.max(11, topTrayAllowance - 12);
  const blockY = lerp(dialZone.y + 1, panY - blockH, clamp01(dropP));
  ctx.fillStyle = '#F59E0B';
  roundRectPath(ctx, cx - blockW / 2, blockY, blockW, blockH, 4);
  ctx.fill();
  ctx.strokeStyle = '#B45309';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 托盘横梁与中柱弹簧
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(cx - panW / 2, panY);
  ctx.lineTo(cx + panW / 2, panY);
  ctx.stroke();

  ctx.lineWidth = 1.6;
  ctx.beginPath();
  const stemTop = panY;
  const stemBot = cy - radius + 1;
  ctx.moveTo(cx - 4, stemTop);
  ctx.lineTo(cx + 4, (stemTop + stemBot) / 2);
  ctx.lineTo(cx - 4, stemBot);
  ctx.stroke();

  // 圆形表盘外框
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = hlTotal ? '#059669' : '#334155';
  ctx.lineWidth = 2;
  ctx.stroke();

  const maxKg = Math.max(1, cfg.maxScaleKg);
  const curKg = clamp(cfg.targetMassKg * clamp01(needleP), 0, maxKg);
  const angleForKg = (kgVal: number): number => -Math.PI / 2 + (kgVal / maxKg) * Math.PI * 2;
  const curAngle = angleForKg(curKg);

  // 扫掠扇区着色（清晰显示 2.5kg 半圈扫掠量）
  if (curKg > 0.02) {
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius - 3, -Math.PI / 2, curAngle, false);
    ctx.closePath();
    ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
    ctx.fill();
  }

  // 绘制整 kg 大刻度与 500g 中刻度（细分 10 格或 20 格）
  const halfSteps = Math.round(maxKg * 2);
  for (let s = 0; s < halfSteps; s++) {
    const kgVal = s * 0.5;
    const ang = angleForKg(kgVal);
    const isMajor = s % 2 === 0;
    const rOuter = radius - 2;
    const rInner = isMajor ? radius - 8 : radius - 5.5;

    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * rInner, cy + Math.sin(ang) * rInner);
    ctx.lineTo(cx + Math.cos(ang) * rOuter, cy + Math.sin(ang) * rOuter);
    const isTargetHalf = Math.abs(kgVal - cfg.targetMassKg) < 0.05;
    ctx.strokeStyle = isTargetHalf ? '#DC2626' : isMajor ? '#1E293B' : '#EA580C';
    ctx.lineWidth = isTargetHalf ? 2.1 : isMajor ? 1.5 : 1.1;
    ctx.stroke();

    if (isMajor && radius >= 26) {
      const numR = radius - 14;
      ctx.fillStyle = '#1E293B';
      setCanvasFont(ctx, 700, 12);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        String(Math.round(kgVal)),
        cx + Math.cos(ang) * numR,
        cy + Math.sin(ang) * numR + 0.5,
      );
    }
  }

  // 表盘中心单位标注（当半径充裕时绘制在偏上位置避免遮挡数字）
  if (radius >= 38) {
    ctx.fillStyle = '#64748B';
    setCanvasFont(ctx, 600, 12);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cfg.dialUnitText, cx, cy - radius * 0.28);
  }

  // 红色指针与中心枢轴
  const needleLen = Math.max(12, radius - 6);
  const tipX = cx + Math.cos(curAngle) * needleLen;
  const tipY = cy + Math.sin(curAngle) * needleLen;
  ctx.strokeStyle = '#DC2626';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(tipX, tipY);
  ctx.stroke();
  drawArrowhead(ctx, tipX, tipY, curAngle, 5, '#DC2626');

  ctx.beginPath();
  ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = '#1E293B';
  ctx.fill();
  ctx.restore();

  bboxes.push({
    id: 'spring-scale-dial-zone',
    role: 'graphic',
    x: dialZone.x,
    y: dialZone.y,
    w: dialZone.w,
    h: dialZone.h,
  });

  // 右侧分步换算卡片栏（自适应高度排 2 张或 3 张无重叠卡片）
  const rightX = stage.x + leftW + colGap;
  const cardSpecs: { id: string; text: string; color: string }[] = [];

  cardSpecs.push({
    id: 'scale-step-read',
    text: step1P > 0.1 || hlKg || hlGram ? cfg.readingBadgeText : '指针旋转读数中…',
    color: '#DC2626',
  });

  if (stage.h >= 106) {
    if (step2P > 0.05 || hlKg) {
      cardSpecs.push({
        id: 'scale-step-kg2g',
        text: cfg.kgToGramBadgeText,
        color: '#2563EB',
      });
    }
    if (step3P > 0.05 || hlTotal) {
      cardSpecs.push({
        id: 'scale-step-sum',
        text: cfg.sumGramBadgeText,
        color: '#059669',
      });
    }
  } else if (step2P > 0.05 || step3P > 0.05 || hlTotal) {
    cardSpecs.push({
      id: 'scale-step-sum',
      text: step3P > 0.1 || hlTotal ? cfg.sumGramBadgeText : cfg.kgToGramBadgeText,
      color: step3P > 0.1 || hlTotal ? '#059669' : '#2563EB',
    });
  }

  const maxCardLines = stage.h >= 126 ? 2 : 1;
  const plannedCards: MeasuredLabelPlan[] = [];
  for (let i = 0; i < cardSpecs.length; i++) {
    plannedCards.push(
      planLabelCard(
        ctx,
        cardSpecs[i].id,
        cardSpecs[i].text,
        rightX,
        rightW,
        stage.y,
        'top',
        'center',
        cardSpecs[i].color,
        maxCardLines,
      ),
    );
  }

  const vGap = 5;
  const sumCardH = plannedCards.reduce((acc, p) => acc + p.h, 0) + Math.max(0, plannedCards.length - 1) * vGap;
  let curCardY = Math.round(stage.y + Math.max(0, (stage.h - sumCardH) / 2));

  for (let i = 0; i < plannedCards.length; i++) {
    const p = plannedCards[i];
    if (curCardY + p.h <= stage.y + stage.h + 0.5) {
      p.y = curCardY;
      drawPlannedLabelCard(ctx, p, bboxes);
      curCardY += p.h + vGap;
    }
  }

  return bboxes;
}

// ============================================================================
// 27-B 多量杯液体倾倒累加与容积换算 (BeakerVolumeTransfer)
// ============================================================================

export interface BeakerVolumeTransferConfig {
  source1Ml: number;
  source2Ml: number;
  targetMaxMl: number;
  source1Tag: string;
  source2Tag: string;
  targetTag: string;
  topRedLineBadge: string;
  topStatusAt: (tSec: number, curTargetMl: number) => string;
  bottomSummaryText: string;
}

export function renderBeakerVolumeTransfer(
  env: RenderEnv,
  cfg: BeakerVolumeTransferConfig,
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const pour1P = easeInOutCubic(prog(tSec, 1.1, 2.8));
  const pour2P = easeInOutCubic(prog(tSec, 3.0, 4.7));
  const settleP = easeOutCubic(prog(tSec, 4.7, 5.5));

  const hlCupA = isHighlighted(env, 'cupA');
  const hlCupB = isHighlighted(env, 'cupB');
  const hlTotal = isHighlighted(env, 'cupTotal') || isHighlighted(env, 'literLine');

  const curSrc1 = cfg.source1Ml * (1 - pour1P);
  const curSrc2 = cfg.source2Ml * (1 - pour2P);
  const curTarget = cfg.source1Ml * pour1P + cfg.source2Ml * pour2P;

  const topColor = settleP > 0.2 ? '#DC2626' : pour1P > 0.02 ? '#0284C7' : '#2563EB';
  const topSpec = {
    id: 'beaker-top-status',
    text: cfg.topStatusAt(tSec, Math.round(curTarget)),
    color: topColor,
  };
  const botSpec =
    pour1P > 0.5 || hlTotal
      ? { id: 'beaker-bot-summary', text: cfg.bottomSummaryText, color: '#059669' }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const colGap = 8;
  const colW = Math.floor((stage.w - colGap * 2) / 3);
  const colsX = [stage.x, stage.x + colW + colGap, stage.x + (colW + colGap) * 2];

  const maxCap = Math.max(100, cfg.targetMaxMl);
  const streamHeadroom = 14;
  const footerLabelH = 17;
  const cupBodyH = Math.max(36, stage.h - streamHeadroom - footerLabelH);
  const cupTopY = stage.y + streamHeadroom;
  const cupBotY = cupTopY + cupBodyH;

  const cupSpecs = [
    {
      id: 'beaker-cup-src1',
      capMl: maxCap,
      curMl: curSrc1,
      footer: cfg.source1Tag,
      liquidColor: 'rgba(37, 99, 235, 0.55)',
      strokeColor: hlCupA ? '#1D4ED8' : '#475569',
      isTarget: false,
    },
    {
      id: 'beaker-cup-src2',
      capMl: maxCap,
      curMl: curSrc2,
      footer: cfg.source2Tag,
      liquidColor: 'rgba(2, 132, 199, 0.55)',
      strokeColor: hlCupB ? '#0369A1' : '#475569',
      isTarget: false,
    },
    {
      id: 'beaker-cup-target',
      capMl: maxCap,
      curMl: curTarget,
      footer: cfg.targetTag,
      liquidColor: 'rgba(14, 165, 233, 0.65)',
      strokeColor: hlTotal ? '#DC2626' : '#1E293B',
      isTarget: true,
    },
  ];

  // 绘制倾倒水柱弧线（在 stage 顶部净空带内平滑跨入右侧大量杯）
  ctx.save();
  const targetCenterX = colsX[2] + colW / 2;
  if (tSec > 1.12 && tSec < 2.78) {
    const srcX = colsX[0] + colW * 0.72;
    ctx.strokeStyle = 'rgba(37, 99, 235, 0.78)';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(srcX, cupTopY + 3);
    ctx.quadraticCurveTo((srcX + targetCenterX) / 2, stage.y + 1, targetCenterX - 4, cupTopY + 8);
    ctx.stroke();
  }
  if (tSec > 3.02 && tSec < 4.68) {
    const srcX = colsX[1] + colW * 0.72;
    ctx.strokeStyle = 'rgba(2, 132, 199, 0.82)';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(srcX, cupTopY + 3);
    ctx.quadraticCurveTo((srcX + targetCenterX) / 2, stage.y + 2, targetCenterX, cupTopY + 8);
    ctx.stroke();
  }
  ctx.restore();

  // 绘制三只刻度量杯
  for (let i = 0; i < 3; i++) {
    const spec = cupSpecs[i];
    const slotX = colsX[i];
    const innerCupW = clamp(Math.floor(colW * (spec.isTarget ? 0.76 : 0.66)), 38, 76);
    const cx0 = Math.round(slotX + (colW - innerCupW) / 2);
    const cx1 = cx0 + innerCupW;
    const fullLineY = cupTopY + 6;
    const usableLiquidSpan = Math.max(20, cupBotY - 3 - fullLineY);
    const fillRatio = clamp01(spec.curMl / spec.capMl);
    const liquidH = usableLiquidSpan * fillRatio;
    const liquidTopY = cupBotY - 2 - liquidH;

    ctx.save();
    // 玻璃杯浅底
    ctx.fillStyle = 'rgba(241, 245, 249, 0.65)';
    roundRectPath(ctx, cx0, cupTopY, innerCupW, cupBodyH, 5);
    ctx.fill();

    // 蓝色液体层
    if (liquidH > 1) {
      ctx.fillStyle = spec.liquidColor;
      roundRectPath(ctx, cx0 + 2, liquidTopY, innerCupW - 4, liquidH, 3);
      ctx.fill();

      // 液面亮边
      ctx.strokeStyle = '#0284C7';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cx0 + 2, liquidTopY);
      ctx.lineTo(cx1 - 2, liquidTopY);
      ctx.stroke();
    }

    // 5 道容量刻度线（200, 400, 600, 800, 1000mL）
    for (let step = 1; step <= 5; step++) {
      const ratio = step / 5;
      const ty = cupBotY - 2 - usableLiquidSpan * ratio;
      const isTopFull = step === 5;
      ctx.beginPath();
      ctx.moveTo(cx0 + 2, ty);
      ctx.lineTo(spec.isTarget && isTopFull ? cx1 - 2 : cx0 + Math.min(14, innerCupW * 0.32), ty);
      if (spec.isTarget && isTopFull) {
        ctx.strokeStyle = '#DC2626';
        ctx.lineWidth = settleP > 0.1 || hlTotal ? 2.2 : 1.6;
      } else {
        ctx.strokeStyle = '#64748B';
        ctx.lineWidth = 1;
      }
      ctx.stroke();
    }

    // U形杯壁与杯嘴轮廓
    ctx.strokeStyle = spec.strokeColor;
    ctx.lineWidth = spec.isTarget && (settleP > 0.1 || hlTotal) ? 2.1 : 1.5;
    ctx.beginPath();
    ctx.moveTo(cx0 - 2, cupTopY);
    ctx.lineTo(cx0, cupTopY + 3);
    ctx.lineTo(cx0, cupBotY - 4);
    ctx.arcTo(cx0, cupBotY, cx0 + 4, cupBotY, 4);
    ctx.lineTo(cx1 - 4, cupBotY);
    ctx.arcTo(cx1, cupBotY, cx1, cupBotY - 4, 4);
    ctx.lineTo(cx1, cupTopY + 3);
    ctx.lineTo(cx1 + 3, cupTopY);
    ctx.stroke();

    // 右侧大杯顶部 1L 满格角标
    if (spec.isTarget) {
      ctx.fillStyle = '#DC2626';
      setCanvasFont(ctx, 700, 12);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(
        fitSingleLineText(ctx, cfg.topRedLineBadge, colW - 2, 12),
        slotX + colW / 2,
        stage.y + 1,
      );
    } else {
      ctx.fillStyle = '#334155';
      setCanvasFont(ctx, 600, 12);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(`${Math.round(spec.curMl)}mL`, slotX + colW / 2, stage.y + 1);
    }

    // 底部杯铭牌
    ctx.fillStyle = spec.isTarget ? '#065F46' : '#1E293B';
    setCanvasFont(ctx, 700, 12);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(
      fitSingleLineText(ctx, spec.footer, colW - 2, 12),
      slotX + colW / 2,
      stage.y + stage.h - 1,
    );
    ctx.restore();

    bboxes.push({
      id: spec.id,
      role: 'graphic',
      x: slotX,
      y: stage.y,
      w: colW,
      h: stage.h,
    });
  }

  return bboxes;
}

// ============================================================================
// 28 单位换算 · 进率阶梯跳格与小数点移位 (UnitStairConverter)
// ============================================================================

export interface UnitStairConverterConfig {
  units: string[];
  stepRateBadge: string;
  warningBadge?: string;
  fromIndex: number;
  toIndex: number;
  hopSummaryLabel: string;
  digits: string[];
  dotFromSlot: number; // 第 k 个数字槽左侧 (0..digits.length)
  dotToSlot: number;
  finalResultBadge: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderUnitStairConverter(
  env: RenderEnv,
  cfg: UnitStairConverterConfig,
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const stairHopP = easeInOutCubic(prog(tSec, 1.1, 2.9));
  const dotShiftP = easeInOutCubic(prog(tSec, 2.9, 4.7));
  const settleP = easeOutCubic(prog(tSec, 4.7, 5.5));

  const hlHop = isHighlighted(env, 'stairHop') || isHighlighted(env, 'areaRate');
  const hlDst = isHighlighted(env, 'dstVal') || isHighlighted(env, 'dstArea');

  const isReverseUp = cfg.toIndex < cfg.fromIndex;
  const topColor = settleP > 0.2 ? '#059669' : dotShiftP > 0.02 ? '#DC2626' : isReverseUp ? '#7C3AED' : '#2563EB';
  const topSpec = { id: 'stair-top-status', text: cfg.topStatusAt(tSec), color: topColor };
  const botSpec =
    dotShiftP > 0.3 || hlDst
      ? { id: 'stair-bot-summary', text: cfg.bottomSummaryText, color: '#059669' }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  // 根据舞台可用高度自适应切换“上下双层”或“左右双栏”，保证台阶与小数点移位框均宽裕清晰
  const useVerticalStack = stage.h >= 104;
  const stairBox: ZoneRect = useVerticalStack
    ? {
        x: stage.x,
        y: stage.y,
        w: stage.w,
        h: Math.floor((stage.h - 6) * 0.58),
      }
    : {
        x: stage.x,
        y: stage.y,
        w: Math.floor((stage.w - 8) * 0.54),
        h: stage.h,
      };

  const shiftBox: ZoneRect = useVerticalStack
    ? {
        x: stage.x,
        y: stairBox.y + stairBox.h + 6,
        w: stage.w,
        h: stage.h - stairBox.h - 6,
      }
    : {
        x: stairBox.x + stairBox.w + 8,
        y: stage.y,
        w: stage.w - stairBox.w - 8,
        h: stage.h,
      };

  // 1. 绘制进率阶梯与跳格弧线
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
  roundRectPath(ctx, stairBox.x, stairBox.y, stairBox.w, stairBox.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  const nUnits = Math.max(2, cfg.units.length);
  const padX = 8;
  const topHeadroom = stairBox.h >= 74 ? 29 : stairBox.h >= 62 ? 26 : 23;
  const stepW = (stairBox.w - padX * 2) / nUnits;
  const usableStepSpanH = Math.max(18, stairBox.h - topHeadroom - 5);
  const palette = ['#DBEAFE', '#E0E7FF', '#D1FAE5', '#FEF3C7'];
  const borderPalette = ['#2563EB', '#4F46E5', '#059669', '#D97706'];

  const stepTopCenter = (idx: number): { x: number; y: number } => {
    const sx = stairBox.x + padX + idx * stepW;
    const dropRatio = idx / Math.max(1, nUnits - 1);
    const sy = stairBox.y + topHeadroom + dropRatio * Math.max(4, usableStepSpanH - 18);
    return { x: sx + stepW / 2, y: sy };
  };

  for (let i = 0; i < nUnits; i++) {
    const sx = stairBox.x + padX + i * stepW;
    const pt = stepTopCenter(i);
    const sy = pt.y;
    const sh = stairBox.y + stairBox.h - 4 - sy;
    const isFrom = i === cfg.fromIndex;
    const isTo = i === cfg.toIndex;

    ctx.fillStyle = palette[i % palette.length];
    roundRectPath(ctx, sx + 1, sy, stepW - 2, Math.max(16, sh), 4);
    ctx.fill();
    ctx.strokeStyle = isFrom || isTo ? '#DC2626' : borderPalette[i % borderPalette.length];
    ctx.lineWidth = isFrom || isTo ? 2 : 1.2;
    ctx.stroke();

    ctx.fillStyle = '#0F172A';
    setCanvasFont(ctx, 700, 12);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(cfg.units[i], sx + stepW / 2, sy + 2);
  }

  // 顶部进率警示牌（留足与首级台阶顶边的 6~8px 净空，绝不擦边）
  const rateTag = cfg.warningBadge ?? cfg.stepRateBadge;
  setCanvasFont(ctx, 700, 12);
  const rateText = fitSingleLineText(ctx, rateTag, stairBox.w * 0.56, 12);
  const rateW = Math.ceil(measureTextSafe(ctx, rateText, 12)) + 10;
  const rateX = isReverseUp ? stairBox.x + 6 : stairBox.x + stairBox.w - rateW - 6;
  const rateY = stairBox.y + 3;
  ctx.fillStyle = cfg.warningBadge ? '#FEF2F2' : '#FFF7ED';
  roundRectPath(ctx, rateX, rateY, rateW, 15, 4);
  ctx.fill();
  ctx.strokeStyle = cfg.warningBadge ? '#DC2626' : '#EA580C';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.fillStyle = cfg.warningBadge ? '#B91C1C' : '#9A3412';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(rateText, rateX + rateW / 2, rateY + 8);

  // 台阶跳格连弧动画
  const hopCount = Math.abs(cfg.toIndex - cfg.fromIndex);
  const stepDir = cfg.toIndex >= cfg.fromIndex ? 1 : -1;
  if (stairHopP > 0.02 && hopCount > 0) {
    for (let h = 0; h < hopCount; h++) {
      const segP = clamp01(stairHopP * hopCount - h);
      if (segP <= 0) continue;
      const idxA = cfg.fromIndex + h * stepDir;
      const idxB = idxA + stepDir;
      const pA = stepTopCenter(idxA);
      const pB = stepTopCenter(idxB);
      const curX = lerp(pA.x, pB.x, segP);
      const curY = lerp(pA.y, pB.y, segP);
      const peakY = Math.max(stairBox.y + 3, Math.min(pA.y, pB.y) - 14);

      ctx.strokeStyle = isReverseUp ? '#7C3AED' : '#EA580C';
      ctx.lineWidth = hlHop ? 2.5 : 2;
      ctx.beginPath();
      ctx.moveTo(pA.x, pA.y - 1);
      ctx.quadraticCurveTo((pA.x + curX) / 2, peakY, curX, curY - 1);
      ctx.stroke();

      if (segP > 0.7) {
        drawArrowhead(
          ctx,
          curX,
          curY - 1,
          stepDir > 0 ? Math.PI / 5 : -Math.PI * 0.75,
          5,
          isReverseUp ? '#7C3AED' : '#EA580C',
        );
      }
    }
  }
  ctx.restore();

  bboxes.push({
    id: 'unit-stair-steps-zone',
    role: 'graphic',
    x: stairBox.x,
    y: stairBox.y,
    w: stairBox.w,
    h: stairBox.h,
  });

  // 2. 绘制小数点移位放大槽与跳弧轨迹
  ctx.save();
  ctx.fillStyle = '#FFFDF7';
  roundRectPath(ctx, shiftBox.x, shiftBox.y, shiftBox.w, shiftBox.h, 8);
  ctx.fill();
  ctx.strokeStyle = hlDst ? '#059669' : '#F59E0B';
  ctx.lineWidth = hlDst ? 2 : 1.3;
  ctx.stroke();

  const dCount = Math.max(2, cfg.digits.length);
  const reserveResultRight = useVerticalStack && shiftBox.w >= 250;
  const digitRegionW = reserveResultRight ? Math.floor(shiftBox.w * 0.52) : shiftBox.w - 12;
  const cellPitch = clamp(Math.floor((digitRegionW - 16) / dCount), 18, 28);
  const digitsTotalW = cellPitch * dCount;
  const digitsStartX = reserveResultRight
    ? shiftBox.x + 12
    : Math.round(shiftBox.x + (shiftBox.w - digitsTotalW) / 2);
  const digitBaselineY = Math.round(shiftBox.y + Math.min(shiftBox.h * 0.46, shiftBox.h - 14));

  for (let d = 0; d < dCount; d++) {
    const dcx = digitsStartX + (d + 0.5) * cellPitch;
    // 数位浅色底框
    ctx.fillStyle = '#F1F5F9';
    roundRectPath(ctx, dcx - cellPitch * 0.4, digitBaselineY - 9, cellPitch * 0.8, 19, 4);
    ctx.fill();

    ctx.fillStyle = '#0F172A';
    setCanvasFont(ctx, 700, 14, true);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cfg.digits[d], dcx, digitBaselineY + 0.5);
  }

  const dotSlotX = (slotIdx: number): number => digitsStartX + slotIdx * cellPitch;
  const dotY = digitBaselineY + 7;
  const dotHops = Math.abs(cfg.dotToSlot - cfg.dotFromSlot);
  const dotDir = cfg.dotToSlot >= cfg.dotFromSlot ? 1 : -1;

  // 起点空心虚影小数点
  if (dotShiftP > 0.05) {
    ctx.beginPath();
    ctx.arc(dotSlotX(cfg.dotFromSlot), dotY, 2.8, 0, Math.PI * 2);
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  // 小数点移动小弧线轨迹
  if (dotShiftP > 0.01 && dotHops > 0) {
    for (let k = 0; k < dotHops; k++) {
      const segP = clamp01(dotShiftP * dotHops - k);
      if (segP <= 0) continue;
      const sx0 = dotSlotX(cfg.dotFromSlot + k * dotDir);
      const sx1 = lerp(sx0, dotSlotX(cfg.dotFromSlot + (k + 1) * dotDir), segP);
      const arcLowY = Math.min(shiftBox.y + shiftBox.h - 2, dotY + 8);
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(sx0, dotY + 1);
      ctx.quadraticCurveTo((sx0 + sx1) / 2, arcLowY, sx1, dotY + 1);
      ctx.stroke();
    }
  }

  // 当前鲜红色动态小数点
  const curDotSlot = lerp(cfg.dotFromSlot, cfg.dotToSlot, dotShiftP);
  ctx.beginPath();
  ctx.arc(dotSlotX(curDotSlot), dotY, 3.6, 0, Math.PI * 2);
  ctx.fillStyle = '#DC2626';
  ctx.fill();

  // 右侧（或下方）结果与跳格倍率徽章
  const rightText = settleP > 0.2 || hlDst ? cfg.finalResultBadge : cfg.hopSummaryLabel;
  ctx.fillStyle = settleP > 0.2 || hlDst ? '#059669' : '#B45309';
  setCanvasFont(ctx, 700, 12);
  if (reserveResultRight) {
    const rx = digitsStartX + digitsTotalW + 10;
    const availW = shiftBox.x + shiftBox.w - rx - 6;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      fitSingleLineText(ctx, rightText, availW, 12),
      rx + availW / 2,
      shiftBox.y + shiftBox.h / 2,
    );
  } else if (shiftBox.h >= 54) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(
      fitSingleLineText(ctx, rightText, shiftBox.w - 10, 12),
      shiftBox.x + shiftBox.w / 2,
      shiftBox.y + shiftBox.h - 3,
    );
  }
  ctx.restore();

  bboxes.push({
    id: 'unit-stair-decimal-zone',
    role: 'graphic',
    x: shiftBox.x,
    y: shiftBox.y,
    w: shiftBox.w,
    h: shiftBox.h,
  });

  return bboxes;
}

// ============================================================================
// 29-A 复式统计表 · 行列光带扫掠与双向总计验算 (CrossStatTable)
// ============================================================================

export interface CrossStatTableConfig {
  cornerHeader: string;
  colHeaders: [string, string, string]; // [列1, 列2, 合计]
  rowHeaders: [string, string, string]; // [行1, 行2, 合计]
  cells: [[number, number], [number, number]];
  rowSums: [number, number];
  colSums: [number, number];
  grandTotal: number;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderCrossStatTable(
  env: RenderEnv,
  cfg: CrossStatTableConfig,
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const fillCellsP = prog(tSec, 0.2, 1.3);
  const rowSweepP = prog(tSec, 1.3, 2.9);
  const colSweepP = prog(tSec, 2.9, 4.4);
  const verifyP = easeOutCubic(prog(tSec, 4.4, 5.4));

  const hlRow = isHighlighted(env, 'rowSum');
  const hlCol = isHighlighted(env, 'colSum');
  const hlGrand = isHighlighted(env, 'grandSum');

  const topColor =
    verifyP > 0.1 ? '#059669' : colSweepP > 0.05 ? '#EA580C' : rowSweepP > 0.05 ? '#2563EB' : '#475569';
  const topSpec = { id: 'table-top-status', text: cfg.topStatusAt(tSec), color: topColor };
  const botSpec =
    verifyP > 0.05 || hlGrand
      ? { id: 'table-bot-summary', text: cfg.bottomSummaryText, color: '#059669' }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const rowGap = 3;
  const colGap = 3;
  const nRows = 4;
  const rowH = Math.max(17, Math.min(30, Math.floor((stage.h - rowGap * (nRows - 1)) / nRows)));
  const totalTableH = rowH * nRows + rowGap * (nRows - 1);
  const tableStartY = Math.round(stage.y + (stage.h - totalTableH) / 2);

  const tableW = stage.w - 4;
  const tableX = stage.x + 2;
  const col0W = Math.floor((tableW - colGap * 3) * 0.24);
  const col3W = Math.floor((tableW - colGap * 3) * 0.24);
  const midEachW = Math.floor((tableW - colGap * 3 - col0W - col3W) / 2);
  const colWidths = [col0W, midEachW, tableW - colGap * 3 - col0W - col3W - midEachW, col3W];
  const colXs = [
    tableX,
    tableX + colWidths[0] + colGap,
    tableX + colWidths[0] + colWidths[1] + colGap * 2,
    tableX + colWidths[0] + colWidths[1] + colWidths[2] + colGap * 3,
  ];

  // 逐行绘制 4 条水平行带（每条行带为独立 BBox，行间留 3px 安全净空）
  for (let r = 0; r < nRows; r++) {
    const ry = tableStartY + r * (rowH + rowGap);

    ctx.save();
    for (let c = 0; c < 4; c++) {
      const cx = colXs[c];
      const cw = colWidths[c];
      const isHeader = r === 0 || c === 0;
      const isRowTotal = c === 3 && (r === 1 || r === 2);
      const isColTotal = r === 3 && (c === 1 || c === 2);
      const isGrand = r === 3 && c === 3;

      let bg = '#FFFFFF';
      let border = '#CBD5E1';
      let textCol = '#1E293B';
      let txt = '';

      if (r === 0 && c === 0) {
        bg = '#F1F5F9';
        border = '#94A3B8';
        textCol = '#475569';
        txt = cfg.cornerHeader;
      } else if (r === 0) {
        bg = c === 3 ? '#EFF6FF' : '#F8FAFC';
        border = c === 3 ? '#93C5FD' : '#CBD5E1';
        textCol = c === 3 ? '#1E40AF' : '#334155';
        txt = cfg.colHeaders[c - 1];
      } else if (c === 0) {
        bg = r === 3 ? '#FFF7ED' : '#F8FAFC';
        border = r === 3 ? '#FDBA74' : '#CBD5E1';
        textCol = r === 3 ? '#9A3412' : '#334155';
        txt = cfg.rowHeaders[r - 1];
      } else if (r <= 2 && c <= 2) {
        const cellIdx = (r - 1) * 2 + (c - 1);
        const visible = fillCellsP * 4 > cellIdx + 0.15;
        txt = visible ? String(cfg.cells[r - 1][c - 1]) : '';
        bg = '#FFFFFF';
      } else if (isRowTotal) {
        const unlocked = (r === 1 ? rowSweepP > 0.35 : rowSweepP > 0.8) || hlRow || verifyP > 0.1;
        bg = unlocked ? '#EFF6FF' : '#F8FAFC';
        border = unlocked ? '#3B82F6' : '#CBD5E1';
        textCol = '#1D4ED8';
        txt = unlocked ? String(cfg.rowSums[r - 1]) : '…';
      } else if (isColTotal) {
        const unlocked = (c === 1 ? colSweepP > 0.35 : colSweepP > 0.8) || hlCol || verifyP > 0.1;
        bg = unlocked ? '#FFF7ED' : '#F8FAFC';
        border = unlocked ? '#EA580C' : '#CBD5E1';
        textCol = '#C2410C';
        txt = unlocked ? String(cfg.colSums[c - 1]) : '…';
      } else if (isGrand) {
        const unlocked = verifyP > 0.15 || hlGrand;
        bg = unlocked ? '#ECFDF5' : '#F8FAFC';
        border = unlocked ? '#059669' : '#CBD5E1';
        textCol = '#065F46';
        txt = unlocked ? String(cfg.grandTotal) : '?';
      }

      roundRectPath(ctx, cx, ry, cw, rowH, 4);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.strokeStyle = border;
      ctx.lineWidth = isGrand && (verifyP > 0.15 || hlGrand) ? 2.1 : 1.1;
      ctx.stroke();

      if (txt) {
        ctx.fillStyle = textCol;
        setCanvasFont(ctx, isHeader || isRowTotal || isColTotal || isGrand ? 700 : 600, 12);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(fitSingleLineText(ctx, txt, cw - 4, 12), cx + cw / 2, ry + rowH / 2 + 0.5);
      }
    }

    // 横向扫掠光带（行 1 与 行 2）
    if ((r === 1 && rowSweepP > 0.02 && rowSweepP < 0.52) || (r === 2 && rowSweepP >= 0.5 && rowSweepP < 0.99)) {
      const localP = r === 1 ? rowSweepP / 0.5 : (rowSweepP - 0.5) / 0.5;
      const sweepW = lerp(colWidths[0], tableW, clamp01(localP));
      ctx.fillStyle = 'rgba(37, 99, 235, 0.14)';
      roundRectPath(ctx, tableX, ry, sweepW, rowH, 4);
      ctx.fill();
    }

    // 纵向扫掠光带切片（列 1 与 列 2）
    if (colSweepP > 0.02 && colSweepP < 0.99 && r >= 1) {
      const activeCol = colSweepP < 0.5 ? 1 : 2;
      const localP = colSweepP < 0.5 ? colSweepP / 0.5 : (colSweepP - 0.5) / 0.5;
      if (localP * 3 >= r - 0.8) {
        ctx.fillStyle = 'rgba(234, 88, 12, 0.15)';
        roundRectPath(ctx, colXs[activeCol], ry, colWidths[activeCol], rowH, 4);
        ctx.fill();
      }
    }
    ctx.restore();

    bboxes.push({
      id: `cross-table-row-${r}`,
      role: 'graphic',
      x: tableX,
      y: ry,
      w: tableW,
      h: rowH,
    });
  }

  return bboxes;
}

// ============================================================================
// 29-B 扇形统计图 · 圆心角展开与分量推导 (SectorPieChart)
// ============================================================================

export interface PieSectorItem {
  label: string;
  pct: number; // 0..100
  countValue: number;
  color: string;
  isTarget?: boolean;
}

export interface SectorPieChartConfig {
  totalCount: number;
  sectors: PieSectorItem[];
  legendSummaryText: string;
  derivationCardText: string;
  angleVerifyText: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderSectorPieChart(
  env: RenderEnv,
  cfg: SectorPieChartConfig,
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const sweepP = easeInOutCubic(prog(tSec, 0.1, 2.2));
  const explodeP = easeOutBack(prog(tSec, 2.2, 3.3));
  const deriveP = easeOutCubic(prog(tSec, 3.3, 4.6));

  const hlTarget = isHighlighted(env, 'targetSector');
  const hlCircle = isHighlighted(env, 'fullCircle');

  const topColor = deriveP > 0.2 ? '#2563EB' : sweepP >= 0.98 ? '#7C3AED' : '#059669';
  const topSpec = { id: 'pie-top-status', text: cfg.topStatusAt(tSec), color: topColor };
  const botSpec =
    deriveP > 0.15 || hlTarget
      ? { id: 'pie-bot-summary', text: cfg.bottomSummaryText, color: '#2563EB' }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const colGap = 10;
  const wheelBoxW = clamp(Math.floor(stage.w * 0.45), 102, 156);
  const rightW = stage.w - wheelBoxW - colGap;
  const rightX = stage.x + wheelBoxW + colGap;

  const wheelBox: ZoneRect = {
    x: stage.x,
    y: stage.y,
    w: wheelBoxW,
    h: stage.h,
  };

  const explodeDist = clamp01(explodeP) * 5;
  const radius = Math.max(
    28,
    Math.min(
      Math.floor((wheelBox.w - 16) / 2),
      Math.floor((wheelBox.h - 12) / 2),
    ),
  );
  const cx = Math.round(wheelBox.x + wheelBox.w / 2 - 2);
  const cy = Math.round(wheelBox.y + wheelBox.h / 2);

  // 绘制按角度展开合拢为 360° 的扇形统计图
  ctx.save();
  // 背景虚线整圆底座
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.setLineDash([]);

  const maxSweepRad = Math.PI * 2 * sweepP;
  let accumRad = 0;
  let targetAnchorX = cx + radius;
  let targetAnchorY = cy;

  for (let i = 0; i < cfg.sectors.length; i++) {
    const sec = cfg.sectors[i];
    const spanRad = (sec.pct / 100) * Math.PI * 2;
    const visibleSpan = clamp(maxSweepRad - accumRad, 0, spanRad);
    if (visibleSpan > 0.005) {
      const a0 = -Math.PI / 2 + accumRad;
      const a1 = a0 + visibleSpan;
      const midA = a0 + spanRad / 2;
      const off = sec.isTarget ? explodeDist : 0;
      const scx = cx + Math.cos(midA) * off;
      const scy = cy + Math.sin(midA) * off;

      ctx.beginPath();
      ctx.moveTo(scx, scy);
      ctx.arc(scx, scy, radius, a0, a1, false);
      ctx.closePath();
      ctx.fillStyle = sec.color;
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = sec.isTarget && (explodeP > 0.1 || hlTarget) ? 2.2 : 1.5;
      ctx.stroke();

      if (sec.isTarget) {
        targetAnchorX = scx + Math.cos(midA) * (radius * 0.88);
        targetAnchorY = scy + Math.sin(midA) * (radius * 0.88);
      }

      if (visibleSpan >= spanRad * 0.85 && radius >= 32) {
        const labelR = radius * 0.6;
        ctx.fillStyle = '#FFFFFF';
        setCanvasFont(ctx, 700, 12);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(
          `${sec.pct}%`,
          scx + Math.cos(midA) * labelR,
          scy + Math.sin(midA) * labelR + 0.5,
        );
      }
    }
    accumRad += spanRad;
  }

  if (hlCircle || (sweepP >= 0.98 && explodeP < 0.1)) {
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 2, 0, Math.PI * 2);
    ctx.strokeStyle = '#7C3AED';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }
  ctx.restore();

  bboxes.push({
    id: 'sector-pie-wheel-zone',
    role: 'graphic',
    x: wheelBox.x,
    y: wheelBox.y,
    w: wheelBox.w,
    h: wheelBox.h,
  });

  // 右侧图例卡与目标扇区引出折线推导卡
  const cards: { id: string; text: string; color: string }[] = [
    {
      id: 'pie-legend-card',
      text: sweepP < 0.95 ? cfg.angleVerifyText : cfg.legendSummaryText,
      color: '#475569',
    },
  ];
  if (explodeP > 0.1 || deriveP > 0.05 || hlTarget) {
    cards.push({
      id: 'pie-derive-card',
      text: cfg.derivationCardText,
      color: '#2563EB',
    });
  }

  const maxLines = stage.h >= 110 ? 2 : 1;
  const plans = cards.map((c) =>
    planLabelCard(ctx, c.id, c.text, rightX, rightW, stage.y, 'top', 'center', c.color, maxLines),
  );
  const vGap = 6;
  const totalCardH = plans.reduce((acc, p) => acc + p.h, 0) + Math.max(0, plans.length - 1) * vGap;
  let curY = Math.round(stage.y + Math.max(0, (stage.h - totalCardH) / 2));

  let deriveCardMidY = stage.y + stage.h / 2;
  let deriveCardLeftX = rightX;

  for (let i = 0; i < plans.length; i++) {
    const p = plans[i];
    if (curY + p.h <= stage.y + stage.h + 0.5) {
      p.y = curY;
      drawPlannedLabelCard(ctx, p, bboxes);
      if (p.id === 'pie-derive-card') {
        deriveCardMidY = p.y + p.h / 2;
        deriveCardLeftX = p.x;
      }
      curY += p.h + vGap;
    }
  }

  // 绘制从 40% 目标扇区指向右侧推导卡的引出折线（纯连接线）
  if ((explodeP > 0.35 || hlTarget) && plans.some((p) => p.id === 'pie-derive-card')) {
    ctx.save();
    ctx.strokeStyle = '#2563EB';
    ctx.lineWidth = 1.6;
    const elbowX = wheelBox.x + wheelBox.w - 1;
    ctx.beginPath();
    ctx.moveTo(targetAnchorX, targetAnchorY);
    ctx.lineTo(elbowX, deriveCardMidY);
    ctx.lineTo(deriveCardLeftX - 2, deriveCardMidY);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(targetAnchorX, targetAnchorY, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  return bboxes;
}

// ============================================================================
// 30 可能性 · 不等分转盘与抽样球盒条形对比 (ProbabilitySpinnerBag)
// ============================================================================

export interface OutcomeCategorySpec {
  id: string;
  name: string;
  parts: number;
  fractionText: string;
  rankTag: string;
  color: string;
  softBg: string;
  groupKey: string;
}

export interface ProbabilitySpinnerBagConfig {
  totalParts: number;
  pointerStopSectorIndex: number; // 停驻的目标结果下标（如 0 对应最大占比区）
  outcomes: OutcomeCategorySpec[];
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderProbabilitySpinnerBag(
  env: RenderEnv,
  cfg: ProbabilitySpinnerBagConfig,
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const spinP = easeOutCubic(prog(tSec, 0.9, 3.2));
  const barsP = easeOutCubic(prog(tSec, 3.1, 4.7));
  const rankP = easeOutCubic(prog(tSec, 4.7, 5.5));

  const hlHigh = isHighlighted(env, 'outcomeHigh');

  const topColor = rankP > 0.2 ? '#DC2626' : barsP > 0.1 ? '#D97706' : '#2563EB';
  const topSpec = { id: 'prob-top-status', text: cfg.topStatusAt(tSec), color: topColor };
  const botSpec =
    barsP > 0.4 || hlHigh
      ? { id: 'prob-bot-summary', text: cfg.bottomSummaryText, color: '#DC2626' }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const colGap = 8;
  const wheelW = clamp(Math.floor(stage.w * 0.41), 98, 148);
  const rightW = stage.w - wheelW - colGap;
  const rightX = stage.x + wheelW + colGap;

  const wheelBox: ZoneRect = {
    x: stage.x,
    y: stage.y,
    w: wheelW,
    h: stage.h,
  };

  const totalParts = Math.max(1, cfg.totalParts);
  const radius = Math.max(
    28,
    Math.min(
      Math.floor((wheelBox.w - 10) / 2),
      Math.floor((wheelBox.h - 10) / 2),
    ),
  );
  const cx = Math.round(wheelBox.x + wheelBox.w / 2);
  const cy = Math.round(wheelBox.y + wheelBox.h / 2);

  // 1. 绘制左侧不等分 8 份三色转盘与旋转停驻指针（起始角设在 9 点钟 -π，使首区占上半圆）
  ctx.save();
  const wheelStartRad = -Math.PI;
  let startPart = 0;
  let targetStopAngle = -Math.PI / 8; // 默认 2 点 15 分方向，避开分界线与上方标签
  const sectorLabelBadges: { text: string; angle: number; color: string }[] = [];

  for (let i = 0; i < cfg.outcomes.length; i++) {
    const out = cfg.outcomes[i];
    const a0 = wheelStartRad + (startPart / totalParts) * Math.PI * 2;
    const a1 = wheelStartRad + ((startPart + out.parts) / totalParts) * Math.PI * 2;

    if (i === cfg.pointerStopSectorIndex) {
      // 指针停在目标大扇区靠右侧的子扇格正中（约 2 点钟方向），与 11 点钟标签相隔 90° 且不压分界线
      targetStopAngle =
        out.parts >= 2
          ? a1 - (0.5 / totalParts) * Math.PI * 2
          : (a0 + a1) / 2;
    }

    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, radius, a0, a1, false);
    ctx.closePath();
    ctx.fillStyle = out.color;
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    if (out.parts >= 2 && radius >= 30) {
      // 若为上半圆 4 份扇区，标签置于 11 点～12 点钟上方子扇格正中心（-112.5°），彻底避开分界线与右侧指针
      const labelAngle =
        out.parts >= 4
          ? a0 + (1.5 / totalParts) * Math.PI * 2
          : (a0 + a1) / 2;
      sectorLabelBadges.push({
        text: `${out.parts}份`,
        angle: labelAngle,
        color: out.color,
      });
    }

    startPart += out.parts;
  }

  // 等份虚线辐射分割线（直观看出总共 8 等份）
  ctx.save();
  ctx.setLineDash([2, 2]);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
  ctx.lineWidth = 1;
  for (let p = 0; p < totalParts; p++) {
    const ang = wheelStartRad + (p / totalParts) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(ang) * radius, cy + Math.sin(ang) * radius);
    ctx.stroke();
  }
  ctx.restore();

  // 转盘外圈金属边
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 旋转多圈后稳稳停在最大面积扇区右侧子格中央的指针（与 11 点钟标签零重叠）
  const initAngle = wheelStartRad + (2.5 / totalParts) * Math.PI * 2; // 12 点 45 分初始角，同样避开标签与分界线
  const fullTurns = Math.PI * 2 * 4;
  const deltaToStop = ((targetStopAngle - initAngle) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
  const pointerAngle = tSec < 0.9 ? initAngle : initAngle + (fullTurns + deltaToStop) * spinP;
  const pLen = Math.max(12, radius * 0.76);
  const tipX = cx + Math.cos(pointerAngle) * pLen;
  const tipY = cy + Math.sin(pointerAngle) * pLen;

  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(tipX, tipY);
  ctx.stroke();
  drawArrowhead(ctx, tipX, tipY, pointerAngle, 6, '#0F172A');

  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, Math.PI * 2);
  ctx.fillStyle = '#FACC15';
  ctx.fill();
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 扇区内白底圆角份数标签（置于最上层及 11 点～12 点钟子扇格中心，彻底避开虚线分界线与指针）
  for (const badge of sectorLabelBadges) {
    const lr = radius * 0.56;
    const lx = cx + Math.cos(badge.angle) * lr;
    const ly = cy + Math.sin(badge.angle) * lr;
    setCanvasFont(ctx, 700, 12);
    const bw = Math.ceil(measureTextSafe(ctx, badge.text, 12)) + 6;
    const bh = 15;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    roundRectPath(ctx, lx - bw / 2, ly - bh / 2, bw, bh, 4);
    ctx.fill();
    ctx.strokeStyle = badge.color;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = badge.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badge.text, lx, ly + 0.5);
  }
  ctx.restore();

  bboxes.push({
    id: 'prob-spinner-wheel-zone',
    role: 'graphic',
    x: wheelBox.x,
    y: wheelBox.y,
    w: wheelBox.w,
    h: wheelBox.h,
  });

  // 2. 右侧透明抽样球盒：按类别分行排列球串与条形占比（每行为独立 BBox）
  const nRows = Math.max(1, cfg.outcomes.length);
  const rowGap = 4;
  const rowH = Math.max(20, Math.min(34, Math.floor((stage.h - rowGap * (nRows - 1)) / nRows)));
  const totalRowsH = rowH * nRows + rowGap * (nRows - 1);
  const startY = Math.round(stage.y + (stage.h - totalRowsH) / 2);
  const maxBalls = Math.max(...cfg.outcomes.map((o) => o.parts), 1);

  for (let i = 0; i < nRows; i++) {
    const out = cfg.outcomes[i];
    const ry = startY + i * (rowH + rowGap);
    const hlThis = isHighlighted(env, out.groupKey);
    const isTopRank = i === 0 && (rankP > 0.2 || hlThis);

    ctx.save();
    // 透明球槽底盒
    ctx.fillStyle = out.softBg;
    roundRectPath(ctx, rightX, ry, rightW, rowH, 6);
    ctx.fill();
    ctx.strokeStyle = isTopRank || hlThis ? out.color : '#CBD5E1';
    ctx.lineWidth = isTopRank || hlThis ? 2 : 1.1;
    ctx.stroke();

    // 条形占比进度衬底
    const barMaxW = Math.max(24, rightW * 0.46);
    const barFillW = barMaxW * (out.parts / maxBalls) * clamp01(0.35 + 0.65 * barsP);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    roundRectPath(ctx, rightX + 4, ry + 3, barFillW, rowH - 6, 4);
    ctx.fill();

    // 逐颗绘制立体感彩色抽样小球
    const ballAreaW = Math.floor(rightW * 0.46);
    const ballR = clamp(Math.floor(Math.min((rowH - 6) / 2, (ballAreaW - 8) / (maxBalls * 2.2))), 5, 9);
    const ballCy = ry + rowH / 2;

    for (let b = 0; b < out.parts; b++) {
      const bx = rightX + 8 + ballR + b * (ballR * 2 + 3);
      if (bx + ballR > rightX + ballAreaW + 4) break;
      ctx.beginPath();
      ctx.arc(bx, ballCy, ballR, 0, Math.PI * 2);
      ctx.fillStyle = out.color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // 球面高光点
      ctx.beginPath();
      ctx.arc(bx - ballR * 0.3, ballCy - ballR * 0.3, Math.max(1.2, ballR * 0.24), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
      ctx.fill();
    }

    // 右侧文字（名称 + 占比 + 最大/最小标识）
    const textLeft = rightX + ballAreaW + 4;
    const availTextW = rightW - ballAreaW - 8;
    const labelStr =
      rankP > 0.15 || hlThis
        ? `${out.name}${out.parts} (${out.rankTag})`
        : `${out.name}${out.parts} · ${out.fractionText}`;

    ctx.fillStyle = '#0F172A';
    setCanvasFont(ctx, 700, 12);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      fitSingleLineText(ctx, labelStr, Math.max(40, availTextW), 12),
      rightX + rightW - 5,
      ballCy + 0.5,
    );
    ctx.restore();

    bboxes.push({
      id: `prob-bag-row-${out.id}`,
      role: 'graphic',
      x: rightX,
      y: ry,
      w: rightW,
      h: rowH,
    });
  }

  return bboxes;
}
