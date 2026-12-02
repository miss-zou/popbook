/**
 * 标准黑板画图工具箱 · 图元渲染引擎 C（数与代数全补齐纯数学参数化确定性渲染器）
 *
 * 覆盖 5 类标准图元（共 8 个子模式 / 9 种画法变体）：
 * - ⑮ place_value_abacus     : 多位数计数器拨珠滑落、四位分级虚线与空档补零读写对齐
 * - ⑯ vertical_calc_advanced : 跨零连续退位减法 / 两位数错位乘法 / 小数点磁吸竖线对齐加减
 * - ⑰ clever_calc_visualizer : 凑整搭桥弯弧交换配对 / 乘法分配律同高长方形拼合求面积
 * - ⑱ hundred_grid_percent   : 10×10 百格方阵波浪染色与百分数·小数·最简分数三态互化
 * - ⑲ proportion_graph       : 正比例过原点斜向直线描点 / 反比例光滑双曲线描点与等积矩形变形
 *
 * 铁律约束：
 * 1. 100% 纯函数确定性渲染（仅依赖 RenderEnv 输入，支持任意毫秒随机 Seek，零全局可变状态）。
 * 2. 100% 通用数学参数化驱动，零应用题故事词硬编码。
 * 3. 全部画布字号严格 >= 12px，BBox 分区严格零重叠、零越界。
 */

import {
  FONT_MONO,
  FONT_SANS,
  clamp,
  clamp01,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  lerp,
  prog,
  roundRectPath,
  wrapCanvasText,
} from './layoutEngine';
import type { BBoxItem, RenderEnv, ZoneRect } from './types';

const SAFE_PAD = 8;

interface SafeRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PlannedBanner {
  id: string;
  lines: string[];
  x: number;
  y: number;
  w: number;
  h: number;
  accentColor: string;
  bgColor: string;
}

function getSafeStageBounds(env: RenderEnv): SafeRect {
  const topBadgeExtra = env.showBBox ? 14 : 0;
  const x = env.zoneB.x + SAFE_PAD;
  const y = env.zoneB.y + SAFE_PAD + topBadgeExtra;
  const w = Math.max(160, env.zoneB.w - SAFE_PAD * 2);
  const h = Math.max(116, env.zoneB.h - SAFE_PAD * 2 - topBadgeExtra);
  return { x, y, w, h };
}

function isGroupActive(env: RenderEnv, groupKey?: string): boolean {
  if (!env.highlightGroup || !groupKey) return false;
  return env.highlightGroup === groupKey || env.highlightGroup === 'all';
}

function trimLinesToMax(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxTextW: number,
  maxLines: number
): string[] {
  const raw = wrapCanvasText(ctx, text, maxTextW);
  if (raw.length <= maxLines) return raw;
  const sliced = raw.slice(0, maxLines);
  let last = sliced[maxLines - 1];
  while (last.length > 1 && ctx.measureText(`${last}…`).width > maxTextW) {
    last = last.slice(0, -1);
  }
  sliced[maxLines - 1] = `${last}…`;
  return sliced;
}

function planBanner(
  ctx: CanvasRenderingContext2D,
  opts: {
    id: string;
    text: string;
    slotX: number;
    slotW: number;
    anchorY: number;
    anchorMode: 'top' | 'bottom';
    accentColor: string;
    bgColor?: string;
    maxLines?: number;
  }
): PlannedBanner {
  const maxLines = opts.maxLines ?? 2;
  const padX = 8;
  const padY = 4;
  const lineH = 15;

  ctx.save();
  ctx.font = `600 12px ${FONT_SANS}`;
  const lines = trimLinesToMax(ctx, opts.text, Math.max(40, opts.slotW - padX * 2), maxLines);
  let maxW = 0;
  for (const ln of lines) {
    maxW = Math.max(maxW, ctx.measureText(ln).width);
  }
  ctx.restore();

  const w = Math.min(opts.slotW, Math.max(48, Math.ceil(maxW + padX * 2)));
  const h = lines.length * lineH + padY * 2;
  const x = Math.round(opts.slotX + (opts.slotW - w) / 2);
  const y = Math.round(opts.anchorMode === 'bottom' ? opts.anchorY - h : opts.anchorY);

  return {
    id: opts.id,
    lines,
    x,
    y,
    w,
    h,
    accentColor: opts.accentColor,
    bgColor: opts.bgColor ?? 'rgba(255, 255, 255, 0.95)',
  };
}

function drawPlannedBanner(
  ctx: CanvasRenderingContext2D,
  plan: PlannedBanner,
  bboxes: BBoxItem[]
): BBoxItem {
  ctx.save();
  ctx.fillStyle = plan.bgColor;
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

  const box: BBoxItem = {
    id: plan.id,
    role: 'label',
    x: plan.x,
    y: plan.y,
    w: plan.w,
    h: plan.h,
  };
  bboxes.push(box);
  return box;
}

function allocateThreeBandStage(
  ctx: CanvasRenderingContext2D,
  safe: SafeRect,
  topSpec: { id: string; text: string; color: string; bg?: string } | null,
  botSpec: { id: string; text: string; color: string; bg?: string } | null
): {
  topPlan: PlannedBanner | null;
  botPlan: PlannedBanner | null;
  stage: SafeRect;
} {
  const maxLines = safe.h < 172 ? 1 : 2;
  const topPlan = topSpec
    ? planBanner(ctx, {
        id: topSpec.id,
        text: topSpec.text,
        slotX: safe.x,
        slotW: safe.w,
        anchorY: safe.y,
        anchorMode: 'top',
        accentColor: topSpec.color,
        bgColor: topSpec.bg,
        maxLines,
      })
    : null;

  const botPlan = botSpec
    ? planBanner(ctx, {
        id: botSpec.id,
        text: botSpec.text,
        slotX: safe.x,
        slotW: safe.w,
        anchorY: safe.y + safe.h,
        anchorMode: 'bottom',
        accentColor: botSpec.color,
        bgColor: botSpec.bg,
        maxLines,
      })
    : null;

  const gap = 6;
  const stageTop = topPlan ? topPlan.y + topPlan.h + gap : safe.y;
  const stageBot = botPlan ? botPlan.y - gap : safe.y + safe.h;
  return {
    topPlan,
    botPlan,
    stage: {
      x: safe.x,
      y: stageTop,
      w: safe.w,
      h: Math.max(52, stageBot - stageTop),
    },
  };
}

function drawArrowTip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angleRad: number,
  size: number,
  color: string
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x - size * Math.cos(angleRad - Math.PI / 6), y - size * Math.sin(angleRad - Math.PI / 6));
  ctx.lineTo(x - size * Math.cos(angleRad + Math.PI / 6), y - size * Math.sin(angleRad + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export function detectBBoxCollisionsC(items: readonly BBoxItem[], tolerancePx = 0.5): [string, string][] {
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

export function detectOutOfBoundsC(
  items: readonly BBoxItem[],
  zoneB: ZoneRect,
  minPad = SAFE_PAD,
  epsilon = 0.5
): string[] {
  const bad: string[] = [];
  const minX = zoneB.x + minPad - epsilon;
  const minY = zoneB.y + minPad - epsilon;
  const maxX = zoneB.x + zoneB.w - minPad + epsilon;
  const maxY = zoneB.y + zoneB.h - minPad + epsilon;
  for (const it of items) {
    if (
      it.w <= 0 ||
      it.h <= 0 ||
      it.x < minX ||
      it.y < minY ||
      it.x + it.w > maxX ||
      it.y + it.h > maxY
    ) {
      bad.push(it.id);
    }
  }
  return bad;
}

// ============================================================================
// ⑮ place_value_abacus：整数 · 个十百千万计数器拨珠与四位分级读写
// ============================================================================

export interface AbacusColumnSpec {
  placeLabel: string;
  digit: number;
  readingToken: string;
  color: string;
  isZeroPlaceholder?: boolean;
  groupKey: string;
}

export interface PlaceValueAbacusConfig {
  columns: AbacusColumnSpec[];
  splitAfterIndex: number; // 例如 0 表示在第 0 列（万）与第 1 列（千）之间画四位分级红虚线
  highTierLabel: string;   // 例如 "万级"
  lowTierLabel: string;    // 例如 "个级"
  zeroSlotTag: string;     // 例如 "空0"
  topStatusAt: (tSec: number) => string;
  bottomReadingSummary: string;
}

export function renderPlaceValueAbacus(
  env: RenderEnv,
  cfg: PlaceValueAbacusConfig
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeStageBounds(env);
  const bboxes: BBoxItem[] = [];

  const frameAppearP = easeOutCubic(prog(tSec, 0.0, 0.7));
  const splitLineP = easeInOutCubic(prog(tSec, 0.35, 1.0));
  const readingRevealP = easeOutCubic(prog(tSec, 3.6, 4.9));

  const topSpec = {
    id: 'abacus-top-label',
    text: cfg.topStatusAt(tSec),
    color: tSec >= 3.6 ? '#059669' : '#2563EB',
  };
  const botSpec =
    tSec >= 3.5
      ? {
          id: 'abacus-bot-label',
          text: cfg.bottomReadingSummary,
          color: '#7C3AED',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedBanner(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedBanner(ctx, botPlan, bboxes);

  const colCount = Math.max(1, cfg.columns.length);
  const splitGap = 14;
  const normalGap = 6;
  let totalGapW = 0;
  for (let i = 0; i < colCount - 1; i++) {
    totalGapW += i === cfg.splitAfterIndex ? splitGap : normalGap;
  }

  const colW = Math.max(36, Math.floor((stage.w - totalGapW) / colCount));
  const usedTotalW = colW * colCount + totalGapW;
  const startX = Math.round(stage.x + (stage.w - usedTotalW) / 2);

  const colXs: number[] = [];
  let cursorX = startX;
  for (let i = 0; i < colCount; i++) {
    colXs.push(cursorX);
    cursorX += colW + (i === cfg.splitAfterIndex ? splitGap : normalGap);
  }

  const placeHdrH = 19;
  const digitBoxH = 20;
  const readBoxH = 19;
  const rodAreaTop = stage.y + placeHdrH + 3;
  const rodAreaBot = stage.y + stage.h - digitBoxH - readBoxH - 5;
  const rodH = Math.max(36, rodAreaBot - rodAreaTop);
  const digitBoxY = rodAreaBot + 2;
  const readBoxY = digitBoxY + digitBoxH + 3;

  // 绘制红色四位分级虚线（位于 splitAfterIndex 右侧缝隙正中）
  if (cfg.splitAfterIndex >= 0 && cfg.splitAfterIndex < colCount - 1 && splitLineP > 0.05) {
    const seamX = Math.round(colXs[cfg.splitAfterIndex] + colW + splitGap / 2);
    ctx.save();
    ctx.globalAlpha = splitLineP;
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(seamX, stage.y + 2);
    ctx.lineTo(seamX, stage.y + stage.h - 2);
    ctx.stroke();
    ctx.restore();
  }

  // 逐列绘制数位牌、竖杆、算珠/空档补零框、阿拉伯数字槽、汉字读法槽
  const maxBeads = Math.max(8, ...cfg.columns.map((c) => c.digit));
  const beadGap = 1.2;
  const beadH = clamp((rodH - 8 - (maxBeads - 1) * beadGap) / maxBeads, 3.6, 8.2);
  const beadW = clamp(colW - 14, 20, 34);

  for (let i = 0; i < colCount; i++) {
    const col = cfg.columns[i];
    const cx = colXs[i];
    const centerX = cx + colW / 2;
    const hlCol = isGroupActive(env, col.groupKey);

    const colStartSec = 0.75 + i * 0.52;
    const colDropP = easeOutBack(prog(tSec, colStartSec, colStartSec + 0.55));
    const colDigitP = easeOutCubic(prog(tSec, colStartSec + 0.2, colStartSec + 0.6));

    ctx.save();
    ctx.globalAlpha = Math.max(0.25, frameAppearP);

    // 列淡底板
    ctx.fillStyle = hlCol ? 'rgba(37, 99, 235, 0.10)' : 'rgba(248, 250, 252, 0.85)';
    roundRectPath(ctx, cx, stage.y, colW, stage.h, 7);
    ctx.fill();
    ctx.strokeStyle = hlCol ? col.color : '#CBD5E1';
    ctx.lineWidth = hlCol ? 1.8 : 1;
    ctx.stroke();

    // 1. 顶部数位名称徽章（万 | 千 | 百 | 十 | 个）
    ctx.fillStyle = i <= cfg.splitAfterIndex ? '#EDE9FE' : '#EFF6FF';
    roundRectPath(ctx, cx + 2, stage.y + 2, colW - 4, placeHdrH - 2, 5);
    ctx.fill();
    ctx.fillStyle = i <= cfg.splitAfterIndex ? '#5B21B6' : '#1E40AF';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(col.placeLabel, centerX, stage.y + 1 + placeHdrH / 2);

    // 2. 计数器金属竖杆与横梁底座
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(centerX, rodAreaTop + 2);
    ctx.lineTo(centerX, rodAreaBot);
    ctx.stroke();

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(cx + 4, rodAreaBot);
    ctx.lineTo(cx + colW - 4, rodAreaBot);
    ctx.stroke();

    // 3. 算珠按序滑落 或 0颗空档红色虚线补零警示
    if (col.digit > 0 && tSec >= colStartSec) {
      for (let b = 0; b < col.digit; b++) {
        const bStart = colStartSec + b * 0.045;
        const bp = easeOutCubic(prog(tSec, bStart, bStart + 0.34));
        if (bp <= 0.01) continue;
        const restY = rodAreaBot - 2 - (b + 1) * beadH - b * beadGap;
        const dropY = lerp(rodAreaTop + 2, restY, bp);
        const bx = centerX - beadW / 2;

        ctx.fillStyle = col.color;
        roundRectPath(ctx, bx, dropY, beadW, beadH, beadH / 2);
        ctx.fill();
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }
    } else if (col.digit === 0 && tSec >= colStartSec) {
      const pulse = 0.72 + 0.28 * Math.sin((tSec - colStartSec) * 5);
      const boxH = Math.min(26, Math.max(18, rodH - 8));
      const boxY = rodAreaTop + (rodH - boxH) / 2;
      ctx.save();
      ctx.globalAlpha = clamp01(colDigitP) * (hlCol ? 1 : pulse);
      ctx.fillStyle = '#FEF2F2';
      roundRectPath(ctx, cx + 4, boxY, colW - 8, boxH, 5);
      ctx.fill();
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([3, 2]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = '#DC2626';
      ctx.font = `700 12px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cfg.zeroSlotTag, centerX, boxY + boxH / 2 + 0.5);
      ctx.restore();
    }

    // 4. 底座数位写数格
    ctx.fillStyle = colDigitP > 0.1 ? (col.digit === 0 ? '#FEF2F2' : '#FFFFFF') : '#F1F5F9';
    roundRectPath(ctx, cx + 3, digitBoxY, colW - 6, digitBoxH, 4);
    ctx.fill();
    ctx.strokeStyle = colDigitP > 0.1 ? col.color : '#CBD5E1';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    if (colDigitP > 0.1) {
      ctx.fillStyle = col.digit === 0 ? '#DC2626' : '#0F172A';
      ctx.font = `700 13px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(col.digit), centerX, digitBoxY + digitBoxH / 2 + 0.5);
    }

    // 5. 底部同步对齐汉字读法格
    if (readingRevealP > 0.05 && col.readingToken) {
      ctx.globalAlpha = readingRevealP;
      ctx.fillStyle = col.digit === 0 ? '#FFF1F2' : '#ECFDF5';
      roundRectPath(ctx, cx + 2, readBoxY, colW - 4, readBoxH, 4);
      ctx.fill();
      ctx.fillStyle = col.digit === 0 ? '#BE123C' : '#065F46';
      ctx.font = `700 12px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(col.readingToken, centerX, readBoxY + readBoxH / 2 + 0.5);
    }

    ctx.restore();

    bboxes.push({
      id: `abacus-col-${i}`,
      role: 'graphic',
      x: cx,
      y: stage.y,
      w: colW,
      h: stage.h,
    });
  }

  return bboxes;
}

// ============================================================================
// ⑯ vertical_calc_advanced：竖式计算进阶 3 子模式（严格数位纵列铁律对齐）
//   - sub_borrow    : 跨零连续退位减法 (如 102 - 47 = 55)
//   - mul_indent    : 两位数×两位数错位乘法 (如 24 × 13 = 312)
//   - decimal_align : 小数点磁吸竖线对齐加减 (如 3.6 + 1.45 = 5.05)
// ============================================================================

export interface SubBorrowVerticalConfig {
  mode: 'sub_borrow';
  placeHeaders: [string, string, string]; // ['百', '十', '个']
  minuendDigits: [number, number, number]; // [1, 0, 2]
  subtrahendDigits: [number | null, number, number]; // [null, 4, 7]
  borrowedTopStates: {
    hundredsAfter: number; // 0
    tensMid: number;       // 10
    tensFinal: number;     // 9
    onesFinal: number;     // 12
  };
  resultDigits: [number | null, number, number]; // [null, 5, 5]
  sideCard1TextAt: (tSec: number) => string;
  sideCard2TextAt: (tSec: number) => string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export interface MulIndentVerticalConfig {
  mode: 'mul_indent';
  placeHeaders: [string, string, string]; // ['百', '十', '个']
  multiplicandDigits: [number | null, number, number]; // [null, 2, 4]
  multiplierDigits: [number | null, number, number];   // [null, 1, 3]
  layer1Digits: [number | null, number, number];       // [null, 7, 2]
  layer2ShiftedDigits: [number, number];               // [2, 4] -> 对准百位、十位
  carryHundreds: number;                               // 1 (7+4=11 进 1)
  finalProductDigits: [number, number, number];        // [3, 1, 2]
  ghostZeroTag: string;                                // "0省"
  sideCard1TextAt: (tSec: number) => string;
  sideCard2TextAt: (tSec: number) => string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export interface DecimalAlignVerticalConfig {
  mode: 'decimal_align';
  placeHeaders: [string, string, string, string]; // ['个', '.', '十分', '百分']
  augendWhole: number;       // 3
  augendTenths: number;      // 6
  paddedHundredths: number;  // 0 (补虚线0)
  addendWhole: number;       // 1
  addendTenths: number;      // 4
  addendHundredths: number;  // 5
  carryOnes: number;         // 1 (6+4=10 向个位进 1)
  resultWhole: number;       // 5
  resultTenths: number;      // 0
  resultHundredths: number;  // 5
  sideCard1TextAt: (tSec: number) => string;
  sideCard2TextAt: (tSec: number) => string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export type VerticalCalcAdvancedConfig =
  | SubBorrowVerticalConfig
  | MulIndentVerticalConfig
  | DecimalAlignVerticalConfig;

function drawSideStepCards(
  ctx: CanvasRenderingContext2D,
  rightRect: SafeRect,
  card1: { id: string; text: string; color: string; bg: string },
  card2: { id: string; text: string; color: string; bg: string } | null,
  bboxes: BBoxItem[]
): void {
  const gap = 6;
  const maxCardH = card2 ? Math.floor((rightRect.h - gap) / 2) : rightRect.h;

  const renderCard = (
    spec: { id: string; text: string; color: string; bg: string },
    topY: number,
    availH: number
  ): number => {
    const maxLines = availH < 44 ? 2 : 3;
    ctx.save();
    ctx.font = `600 12px ${FONT_SANS}`;
    const lines = trimLinesToMax(ctx, spec.text, Math.max(36, rightRect.w - 12), maxLines);
    const h = Math.min(availH, Math.max(24, lines.length * 15 + 8));

    ctx.fillStyle = spec.bg;
    roundRectPath(ctx, rightRect.x, topY, rightRect.w, h, 7);
    ctx.fill();
    ctx.strokeStyle = spec.color;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.fillStyle = spec.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const totalTextH = lines.length * 15;
    const startTextY = topY + (h - totalTextH) / 2 + 7.5;
    for (let i = 0; i < lines.length; i++) {
      ctx.fillText(lines[i], rightRect.x + rightRect.w / 2, startTextY + i * 15);
    }
    ctx.restore();

    bboxes.push({
      id: spec.id,
      role: 'label',
      x: rightRect.x,
      y: topY,
      w: rightRect.w,
      h,
    });
    return h;
  };

  const usedH1 = renderCard(card1, rightRect.y, maxCardH);
  if (card2) {
    const card2Top = rightRect.y + usedH1 + gap;
    const remainH = Math.max(24, rightRect.y + rightRect.h - card2Top);
    renderCard(card2, card2Top, remainH);
  }
}

export function renderVerticalCalcAdvanced(
  env: RenderEnv,
  cfg: VerticalCalcAdvancedConfig
): BBoxItem[] {
  if (cfg.mode === 'sub_borrow') {
    return renderSubBorrowVertical(env, cfg);
  }
  if (cfg.mode === 'mul_indent') {
    return renderMulIndentVertical(env, cfg);
  }
  return renderDecimalAlignVertical(env, cfg);
}

function renderSubBorrowVertical(env: RenderEnv, cfg: SubBorrowVerticalConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeStageBounds(env);
  const bboxes: BBoxItem[] = [];

  const topSpec = {
    id: 'vcalc-sub-top',
    text: cfg.topStatusAt(tSec),
    color: tSec >= 3.6 ? '#059669' : '#DC2626',
  };
  const botSpec =
    tSec >= 4.2
      ? {
          id: 'vcalc-sub-bot',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedBanner(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedBanner(ctx, botPlan, bboxes);

  const leftW = Math.min(164, Math.max(136, Math.floor(stage.w * 0.56)));
  const gridBox: SafeRect = { x: stage.x, y: stage.y, w: leftW, h: stage.h };
  const rightBox: SafeRect = {
    x: stage.x + leftW + 8,
    y: stage.y,
    w: Math.max(96, stage.w - leftW - 8),
    h: stage.h,
  };

  // 动画节拍
  const borrowFromHundredsP = easeOutBack(prog(tSec, 1.1, 2.2));
  const borrowToOnesP = easeOutBack(prog(tSec, 2.35, 3.45));
  const onesSubP = easeOutCubic(prog(tSec, 3.6, 4.45));
  const tensSubP = easeOutCubic(prog(tSec, 4.55, 5.4));

  // 左栏竖式网格底板
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  roundRectPath(ctx, gridBox.x, gridBox.y, gridBox.w, gridBox.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 4列：符号列(0) | 百(1) | 十(2) | 个(3)
  const symW = 24;
  const digitColW = (gridBox.w - symW - 10) / 3;
  const colCenterX = (c: number) =>
    c === 0 ? gridBox.x + 5 + symW / 2 : gridBox.x + 5 + symW + (c - 0.5) * digitColW;

  // 5行：表头(0) | 跨零借位状态行(1) | 被减数(2) | 减数(3) | 差(4)
  const rowH = (gridBox.h - 10) / 5;
  const rowCenterY = (r: number) => gridBox.y + 5 + (r + 0.5) * rowH;

  // 数位纵列对齐参考线
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.30)';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  for (let c = 1; c <= 3; c++) {
    const lx = gridBox.x + 5 + symW + (c - 1) * digitColW;
    ctx.beginPath();
    ctx.moveTo(lx, gridBox.y + 4);
    ctx.lineTo(lx, gridBox.y + gridBox.h - 4);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Row 0: 百 | 十 | 个
  for (let i = 0; i < 3; i++) {
    const cx = colCenterX(i + 1);
    ctx.fillStyle = '#F1F5F9';
    roundRectPath(ctx, cx - digitColW * 0.42, rowCenterY(0) - 9, digitColW * 0.84, 18, 4);
    ctx.fill();
    ctx.fillStyle = '#475569';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cfg.placeHeaders[i], cx, rowCenterY(0));
  }

  // Row 1: 跨零连环借位状态胶囊（百位0 | 十位10→9 | 个位12）
  if (borrowFromHundredsP > 0.05) {
    // 百位变 0
    ctx.save();
    ctx.globalAlpha = clamp01(borrowFromHundredsP);
    ctx.fillStyle = '#FEF2F2';
    roundRectPath(ctx, colCenterX(1) - 12, rowCenterY(1) - 9, 24, 18, 4);
    ctx.fill();
    ctx.fillStyle = '#DC2626';
    ctx.font = `700 12px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(cfg.borrowedTopStates.hundredsAfter), colCenterX(1), rowCenterY(1));

    // 十位：先变 10，再借 1 给个位后变 9
    const tensVal = borrowToOnesP > 0.45 ? cfg.borrowedTopStates.tensFinal : cfg.borrowedTopStates.tensMid;
    ctx.fillStyle = borrowToOnesP > 0.45 ? '#F5F3FF' : '#EFF6FF';
    roundRectPath(ctx, colCenterX(2) - 14, rowCenterY(1) - 9, 28, 18, 4);
    ctx.fill();
    ctx.strokeStyle = borrowToOnesP > 0.45 ? '#7C3AED' : '#2563EB';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.fillStyle = borrowToOnesP > 0.45 ? '#7C3AED' : '#2563EB';
    ctx.fillText(String(tensVal), colCenterX(2), rowCenterY(1));
    ctx.restore();
  }

  if (borrowToOnesP > 0.05) {
    ctx.save();
    ctx.globalAlpha = clamp01(borrowToOnesP);
    ctx.fillStyle = '#ECFDF5';
    roundRectPath(ctx, colCenterX(3) - 14, rowCenterY(1) - 9, 28, 18, 4);
    ctx.fill();
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#059669';
    ctx.font = `700 12px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(cfg.borrowedTopStates.onesFinal), colCenterX(3), rowCenterY(1));
    ctx.restore();
  }

  // Row 2: 被减数 1 0 2 + 退位红点 + 十位0红圈高亮
  for (let i = 0; i < 3; i++) {
    const cx = colCenterX(i + 1);
    const cy = rowCenterY(2);
    // 十位 0 在 0.9s..2.3s 亮红圈警示“0无1可借，向百位求援”
    if (i === 1 && tSec >= 0.85 && tSec < 2.4) {
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(cx, cy, 10, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 14px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(cfg.minuendDigits[i]), cx, cy);

    // 退位红圆点（百位与十位上方）
    if ((i === 0 && borrowFromHundredsP > 0.2) || (i === 1 && borrowToOnesP > 0.2)) {
      ctx.fillStyle = '#DC2626';
      ctx.beginPath();
      ctx.arc(cx, cy - 9.5, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Row 3: 减号与减数 4 7
  ctx.fillStyle = '#DC2626';
  ctx.font = `700 14px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('−', colCenterX(0), rowCenterY(3));

  for (let i = 0; i < 3; i++) {
    const d = cfg.subtrahendDigits[i];
    if (d === null) continue;
    ctx.fillStyle = '#1E293B';
    ctx.fillText(String(d), colCenterX(i + 1), rowCenterY(3));
  }

  // 等号横线
  const lineY = (rowCenterY(3) + rowCenterY(4)) / 2;
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(gridBox.x + 6, lineY);
  ctx.lineTo(gridBox.x + gridBox.w - 6, lineY);
  ctx.stroke();

  // Row 4: 结果 5 5
  if (onesSubP > 0.05 && cfg.resultDigits[2] !== null) {
    ctx.save();
    ctx.globalAlpha = onesSubP;
    ctx.fillStyle = '#ECFDF5';
    roundRectPath(ctx, colCenterX(3) - 13, rowCenterY(4) - 9, 26, 18, 4);
    ctx.fill();
    ctx.fillStyle = '#059669';
    ctx.font = `700 14px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(cfg.resultDigits[2]), colCenterX(3), rowCenterY(4));
    ctx.restore();
  }
  if (tensSubP > 0.05 && cfg.resultDigits[1] !== null) {
    ctx.save();
    ctx.globalAlpha = tensSubP;
    ctx.fillStyle = '#ECFDF5';
    roundRectPath(ctx, colCenterX(2) - 13, rowCenterY(4) - 9, 26, 18, 4);
    ctx.fill();
    ctx.fillStyle = '#059669';
    ctx.font = `700 14px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(cfg.resultDigits[1]), colCenterX(2), rowCenterY(4));
    ctx.restore();
  }

  ctx.restore();

  bboxes.push({
    id: 'vcalc-sub-grid',
    role: 'graphic',
    x: gridBox.x,
    y: gridBox.y,
    w: gridBox.w,
    h: gridBox.h,
  });

  drawSideStepCards(
    ctx,
    rightBox,
    {
      id: 'vcalc-sub-card1',
      text: cfg.sideCard1TextAt(tSec),
      color: '#DC2626',
      bg: '#FEF2F2',
    },
    {
      id: 'vcalc-sub-card2',
      text: cfg.sideCard2TextAt(tSec),
      color: tSec >= 3.6 ? '#059669' : '#7C3AED',
      bg: tSec >= 3.6 ? '#ECFDF5' : '#F5F3FF',
    },
    bboxes
  );

  return bboxes;
}

function renderMulIndentVertical(env: RenderEnv, cfg: MulIndentVerticalConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeStageBounds(env);
  const bboxes: BBoxItem[] = [];

  const topSpec = {
    id: 'vcalc-mul-top',
    text: cfg.topStatusAt(tSec),
    color: tSec >= 4.2 ? '#059669' : tSec >= 2.1 ? '#7C3AED' : '#2563EB',
  };
  const botSpec =
    tSec >= 4.2
      ? {
          id: 'vcalc-mul-bot',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedBanner(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedBanner(ctx, botPlan, bboxes);

  const leftW = Math.min(164, Math.max(136, Math.floor(stage.w * 0.56)));
  const gridBox: SafeRect = { x: stage.x, y: stage.y, w: leftW, h: stage.h };
  const rightBox: SafeRect = {
    x: stage.x + leftW + 8,
    y: stage.y,
    w: Math.max(96, stage.w - leftW - 8),
    h: stage.h,
  };

  const layer1P = easeOutCubic(prog(tSec, 0.85, 1.85));
  const layer2SlideP = easeInOutCubic(prog(tSec, 2.15, 3.25));
  const ghostFadeP = easeInOutCubic(prog(tSec, 3.35, 4.1));
  const sumP = easeOutCubic(prog(tSec, 4.25, 5.3));

  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  roundRectPath(ctx, gridBox.x, gridBox.y, gridBox.w, gridBox.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 4列：符号(0) | 百(1) | 十(2) | 个(3)
  const symW = 24;
  const digitColW = (gridBox.w - symW - 10) / 3;
  const colCenterX = (c: number) =>
    c === 0 ? gridBox.x + 5 + symW / 2 : gridBox.x + 5 + symW + (c - 0.5) * digitColW;

  // 6行：表头(0) | 被乘数(1) | 乘数(2) | 第一层积(3) | 第二层错位积(4) | 总积(5)
  const rowH = (gridBox.h - 8) / 6;
  const rowCenterY = (r: number) => gridBox.y + 4 + (r + 0.5) * rowH;

  // 纵列虚线（十位列高亮紫色引导轨）
  for (let c = 1; c <= 3; c++) {
    const lx = gridBox.x + 5 + symW + (c - 1) * digitColW;
    ctx.strokeStyle = c === 2 && tSec >= 2.1 && tSec < 4.2 ? 'rgba(124, 58, 237, 0.45)' : 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(lx, gridBox.y + 4);
    ctx.lineTo(lx, gridBox.y + gridBox.h - 4);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Row 0: 百 | 十 | 个
  for (let i = 0; i < 3; i++) {
    const cx = colCenterX(i + 1);
    ctx.fillStyle = i === 1 && tSec >= 2.1 && tSec < 4.2 ? '#EDE9FE' : '#F1F5F9';
    roundRectPath(ctx, cx - digitColW * 0.42, rowCenterY(0) - 8, digitColW * 0.84, 16, 4);
    ctx.fill();
    ctx.fillStyle = i === 1 && tSec >= 2.1 && tSec < 4.2 ? '#6D28D9' : '#475569';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cfg.placeHeaders[i], cx, rowCenterY(0));
  }

  // Row 1: 被乘数 24
  ctx.font = `700 13px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 3; i++) {
    const d = cfg.multiplicandDigits[i];
    if (d === null) continue;
    ctx.fillStyle = '#0F172A';
    ctx.fillText(String(d), colCenterX(i + 1), rowCenterY(1));
  }

  // Row 2: × 13（按当前层高亮个位 3 或十位 1）
  ctx.fillStyle = '#2563EB';
  ctx.fillText('×', colCenterX(0), rowCenterY(2));
  for (let i = 0; i < 3; i++) {
    const d = cfg.multiplierDigits[i];
    if (d === null) continue;
    const hlOnes = i === 2 && tSec >= 0.7 && tSec < 2.1;
    const hlTens = i === 1 && tSec >= 2.1 && tSec < 4.2;
    if (hlOnes || hlTens) {
      ctx.fillStyle = hlOnes ? '#DBEAFE' : '#EDE9FE';
      roundRectPath(ctx, colCenterX(i + 1) - 11, rowCenterY(2) - 8, 22, 16, 4);
      ctx.fill();
    }
    ctx.fillStyle = hlOnes ? '#1D4ED8' : hlTens ? '#6D28D9' : '#1E293B';
    ctx.fillText(String(d), colCenterX(i + 1), rowCenterY(2));
  }

  // 第一条横线
  const line1Y = (rowCenterY(2) + rowCenterY(3)) / 2;
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(gridBox.x + 6, line1Y);
  ctx.lineTo(gridBox.x + gridBox.w - 6, line1Y);
  ctx.stroke();

  // Row 3: 第一层积 24×3 = 72
  if (layer1P > 0.05) {
    ctx.save();
    ctx.globalAlpha = layer1P;
    for (let i = 0; i < 3; i++) {
      const d = cfg.layer1Digits[i];
      if (d === null) continue;
      ctx.fillStyle = '#2563EB';
      ctx.font = `700 13px ${FONT_MONO}`;
      ctx.fillText(String(d), colCenterX(i + 1), rowCenterY(3));
    }
    ctx.restore();
  }

  // Row 4: 第二层错位积 24 (对准百位2、十位4) + 个位浅灰虚线 [0] 占位后说明省略
  if (layer2SlideP > 0.05) {
    const slideY = lerp(rowCenterY(2), rowCenterY(4), layer2SlideP);
    ctx.save();
    ctx.globalAlpha = layer2SlideP;
    ctx.fillStyle = '#7C3AED';
    ctx.font = `700 13px ${FONT_MONO}`;
    ctx.fillText(String(cfg.layer2ShiftedDigits[0]), colCenterX(1), slideY);
    ctx.fillText(String(cfg.layer2ShiftedDigits[1]), colCenterX(2), slideY);

    // 个位虚线 [0] 占位（先显现，后渐淡表征“省略不写”）
    const zeroAlpha = lerp(0.88, 0.30, ghostFadeP);
    ctx.globalAlpha = layer2SlideP * zeroAlpha;
    const gx = colCenterX(3);
    const gy = rowCenterY(4);
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.1;
    ctx.setLineDash([2, 2]);
    roundRectPath(ctx, gx - 11, gy - 8, 22, 16, 4);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#64748B';
    ctx.font = `600 12px ${FONT_MONO}`;
    ctx.fillText('0', gx, gy);
    ctx.restore();
  }

  // Row 5: 第二条横线与相加总积 312
  if (sumP > 0.05) {
    const line2Y = (rowCenterY(4) + rowCenterY(5)) / 2;
    ctx.save();
    ctx.globalAlpha = sumP;
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(gridBox.x + 6, line2Y);
    ctx.lineTo(gridBox.x + gridBox.w - 6, line2Y);
    ctx.stroke();

    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = '#ECFDF5';
      roundRectPath(ctx, colCenterX(i + 1) - 11, rowCenterY(5) - 8, 22, 16, 4);
      ctx.fill();
      ctx.fillStyle = '#059669';
      ctx.font = `700 13px ${FONT_MONO}`;
      ctx.fillText(String(cfg.finalProductDigits[i]), colCenterX(i + 1), rowCenterY(5));
    }
    ctx.restore();
  }

  ctx.restore();

  bboxes.push({
    id: 'vcalc-mul-grid',
    role: 'graphic',
    x: gridBox.x,
    y: gridBox.y,
    w: gridBox.w,
    h: gridBox.h,
  });

  drawSideStepCards(
    ctx,
    rightBox,
    {
      id: 'vcalc-mul-card1',
      text: cfg.sideCard1TextAt(tSec),
      color: '#2563EB',
      bg: '#EFF6FF',
    },
    {
      id: 'vcalc-mul-card2',
      text: cfg.sideCard2TextAt(tSec),
      color: tSec >= 4.2 ? '#059669' : '#7C3AED',
      bg: tSec >= 4.2 ? '#ECFDF5' : '#F5F3FF',
    },
    bboxes
  );

  return bboxes;
}

function renderDecimalAlignVertical(env: RenderEnv, cfg: DecimalAlignVerticalConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeStageBounds(env);
  const bboxes: BBoxItem[] = [];

  const topSpec = {
    id: 'vcalc-dec-top',
    text: cfg.topStatusAt(tSec),
    color: tSec >= 4.0 ? '#059669' : '#DC2626',
  };
  const botSpec =
    tSec >= 4.1
      ? {
          id: 'vcalc-dec-bot',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedBanner(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedBanner(ctx, botPlan, bboxes);

  const leftW = Math.min(172, Math.max(142, Math.floor(stage.w * 0.58)));
  const gridBox: SafeRect = { x: stage.x, y: stage.y, w: leftW, h: stage.h };
  const rightBox: SafeRect = {
    x: stage.x + leftW + 8,
    y: stage.y,
    w: Math.max(92, stage.w - leftW - 8),
    h: stage.h,
  };

  // 动画节拍：初始微偏 -> 小数点红基准线磁吸咔哒对齐 -> 百分位补虚线0 -> 逐位相加进位
  const snapAlignP = easeOutBack(prog(tSec, 0.35, 1.35));
  const padZeroP = easeOutCubic(prog(tSec, 1.45, 2.45));
  const addFracP = easeOutCubic(prog(tSec, 2.6, 3.85));
  const addWholeP = easeOutCubic(prog(tSec, 3.95, 5.1));

  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  roundRectPath(ctx, gridBox.x, gridBox.y, gridBox.w, gridBox.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 5列：符号(0:20px) | 个(1) | 小数点列(2:18px) | 十分(3) | 百分(4)
  const symW = 20;
  const dotW = 18;
  const numW = (gridBox.w - symW - dotW - 8) / 3;
  const colXCenter = [
    gridBox.x + 4 + symW / 2,
    gridBox.x + 4 + symW + numW * 0.5,
    gridBox.x + 4 + symW + numW + dotW * 0.5,
    gridBox.x + 4 + symW + numW + dotW + numW * 0.5,
    gridBox.x + 4 + symW + numW + dotW + numW * 1.5,
  ];

  // 5行：表头(0) | 被加数 3.60(1) | 加数 +1.45(2) | 进位微标带与等号线 | 和 5.05(4)
  const rowH = (gridBox.h - 8) / 4.4;
  const rowYCenter = (r: number) => gridBox.y + 4 + (r + 0.5) * rowH;

  // Row 0: 表头（个 | . | 十分 | 百分）
  ctx.font = `700 12px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 4; i++) {
    const cx = colXCenter[i + 1];
    ctx.fillStyle = i === 1 ? '#DC2626' : '#475569';
    ctx.fillText(cfg.placeHeaders[i], cx, rowYCenter(0));
  }

  // 红色小数点竖直磁吸基准线（贯穿整个竖式小数点列）
  const dotRailX = colXCenter[2];
  ctx.save();
  ctx.strokeStyle = '#DC2626';
  ctx.lineWidth = 2;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(dotRailX, rowYCenter(0) + 9);
  ctx.lineTo(dotRailX, gridBox.y + gridBox.h - 6);
  ctx.stroke();
  ctx.restore();

  // Row 1: 3.6（未磁吸前微向右偏 18px，磁吸后严格锁死在个位、小数点、十分位）
  const unalignedShift = lerp(18, 0, clamp01(snapAlignP));
  ctx.font = `700 14px ${FONT_MONO}`;
  ctx.fillStyle = '#0F172A';
  ctx.fillText(String(cfg.augendWhole), colXCenter[1] + unalignedShift, rowYCenter(1));
  ctx.fillStyle = '#DC2626';
  ctx.fillText('.', colXCenter[2] + unalignedShift, rowYCenter(1));
  ctx.fillStyle = '#0F172A';
  ctx.fillText(String(cfg.augendTenths), colXCenter[3] + unalignedShift, rowYCenter(1));

  // 百分位自动补灰色虚线 0
  if (padZeroP > 0.05) {
    ctx.save();
    ctx.globalAlpha = padZeroP;
    const zx = colXCenter[4];
    const zy = rowYCenter(1);
    ctx.fillStyle = '#F8FAFC';
    roundRectPath(ctx, zx - 10, zy - 9, 20, 18, 4);
    ctx.fill();
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([2, 2]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#64748B';
    ctx.font = `700 13px ${FONT_MONO}`;
    ctx.fillText(String(cfg.paddedHundredths), zx, zy);
    ctx.restore();
  }

  // Row 2: + 1 . 4 5
  ctx.fillStyle = '#2563EB';
  ctx.font = `700 14px ${FONT_MONO}`;
  ctx.fillText('+', colXCenter[0], rowYCenter(2));
  ctx.fillStyle = '#1E293B';
  ctx.fillText(String(cfg.addendWhole), colXCenter[1], rowYCenter(2));
  ctx.fillStyle = '#DC2626';
  ctx.fillText('.', colXCenter[2], rowYCenter(2));
  ctx.fillStyle = '#1E293B';
  ctx.fillText(String(cfg.addendTenths), colXCenter[3], rowYCenter(2));
  ctx.fillText(String(cfg.addendHundredths), colXCenter[4], rowYCenter(2));

  // 等号横线与十分位满十进 1 角标
  const lineY = rowYCenter(2.68);
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(gridBox.x + 5, lineY);
  ctx.lineTo(gridBox.x + gridBox.w - 5, lineY);
  ctx.stroke();

  if (addFracP > 0.45 && cfg.carryOnes > 0) {
    ctx.save();
    ctx.fillStyle = '#FEF3C7';
    roundRectPath(ctx, colXCenter[1] + 5, lineY - 15, 15, 14, 3);
    ctx.fill();
    ctx.fillStyle = '#D97706';
    ctx.font = `700 12px ${FONT_MONO}`;
    ctx.fillText(String(cfg.carryOnes), colXCenter[1] + 12.5, lineY - 7.5);
    ctx.restore();
  }

  // Row 3.4: 结果 5 . 0 5
  const resY = rowYCenter(3.4);
  if (addFracP > 0.05) {
    ctx.save();
    ctx.globalAlpha = addFracP;
    ctx.fillStyle = '#059669';
    ctx.font = `700 14px ${FONT_MONO}`;
    ctx.fillText(String(cfg.resultHundredths), colXCenter[4], resY);
    ctx.fillText(String(cfg.resultTenths), colXCenter[3], resY);
    ctx.restore();
  }
  if (addWholeP > 0.05) {
    ctx.save();
    ctx.globalAlpha = addWholeP;
    // 小数点沿红线落下高亮圆环
    ctx.fillStyle = '#FEE2E2';
    ctx.beginPath();
    ctx.arc(colXCenter[2], resY, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#DC2626';
    ctx.font = `700 14px ${FONT_MONO}`;
    ctx.fillText('.', colXCenter[2], resY);

    ctx.fillStyle = '#059669';
    ctx.fillText(String(cfg.resultWhole), colXCenter[1], resY);
    ctx.restore();
  }

  ctx.restore();

  bboxes.push({
    id: 'vcalc-dec-grid',
    role: 'graphic',
    x: gridBox.x,
    y: gridBox.y,
    w: gridBox.w,
    h: gridBox.h,
  });

  drawSideStepCards(
    ctx,
    rightBox,
    {
      id: 'vcalc-dec-card1',
      text: cfg.sideCard1TextAt(tSec),
      color: '#DC2626',
      bg: '#FEF2F2',
    },
    {
      id: 'vcalc-dec-card2',
      text: cfg.sideCard2TextAt(tSec),
      color: tSec >= 4.0 ? '#059669' : '#2563EB',
      bg: tSec >= 4.0 ? '#ECFDF5' : '#EFF6FF',
    },
    bboxes
  );

  return bboxes;
}

// ============================================================================
// ⑰ clever_calc_visualizer：简便运算 2 子模式
//   - pair_arch         : 凑整搭桥弯弧交换配对 (如 25 × 13 × 4 = 100 × 13 = 1300)
//   - distributive_rect : 乘法分配律同高长方形拼合 (如 36×7 + 64×7 = 100×7 = 700)
// ============================================================================

export interface PairArchCalcConfig {
  mode: 'pair_arch';
  terms: [string, string, string]; // ['25', '13', '4']
  operatorSymbol: string;          // '×'
  archBadgeText: string;           // '凑整 25×4=100'
  pairedRoundText: string;         // '100'
  remainingTermText: string;       // '13'
  finalResultText: string;         // '1300'
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export interface DistributiveRectConfig {
  mode: 'distributive_rect';
  widthA: number;                  // 36
  widthB: number;                  // 64
  commonHeight: number;            // 7
  sumWidth: number;                // 100
  totalArea: number;               // 700
  braceMergedLabel: string;        // '拼合总宽: 36 + 64 = 100'
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export type CleverCalcVisualizerConfig = PairArchCalcConfig | DistributiveRectConfig;

export function renderCleverCalcVisualizer(
  env: RenderEnv,
  cfg: CleverCalcVisualizerConfig
): BBoxItem[] {
  if (cfg.mode === 'pair_arch') {
    return renderPairArchCalc(env, cfg);
  }
  return renderDistributiveRectCalc(env, cfg);
}

function renderPairArchCalc(env: RenderEnv, cfg: PairArchCalcConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeStageBounds(env);
  const bboxes: BBoxItem[] = [];

  const archP = easeInOutCubic(prog(tSec, 0.9, 2.4));
  const swapMergeP = easeInOutCubic(prog(tSec, 2.5, 4.1));
  const finalAnsP = easeOutBack(prog(tSec, 4.2, 5.2));

  const topSpec = {
    id: 'clever-pair-top',
    text: cfg.topStatusAt(tSec),
    color: tSec >= 4.2 ? '#059669' : '#2563EB',
  };
  const botSpec =
    tSec >= 4.1
      ? {
          id: 'clever-pair-bot',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedBanner(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedBanner(ctx, botPlan, bboxes);

  // 将 stage 划分为上区（彩虹弯弧 + 原式三卡片）与下区（牵手交换凑整速算行），间距 8px
  const rowGap = 8;
  const upperH = Math.max(46, Math.floor((stage.h - rowGap) * 0.58));
  const lowerH = Math.max(26, stage.h - upperH - rowGap);
  const upperRect: SafeRect = { x: stage.x, y: stage.y, w: stage.w, h: upperH };
  const lowerRect: SafeRect = { x: stage.x, y: stage.y + upperH + rowGap, w: stage.w, h: lowerH };

  // 上区：底部放原式 3 张卡片，上半部架设跨越首尾两项的彩色弯弧桥
  const cardH = Math.min(26, Math.max(20, Math.floor(upperRect.h * 0.42)));
  const cardY = upperRect.y + upperRect.h - cardH - 2;
  const cardW = clamp(Math.floor((upperRect.w - 64) / 3), 44, 68);
  const opGap = Math.min(26, Math.floor((upperRect.w - cardW * 3) / 2));
  const rowSpanW = cardW * 3 + opGap * 2;
  const rowStartX = Math.round(upperRect.x + (upperRect.w - rowSpanW) / 2);
  const cardCentersX = [
    rowStartX + cardW / 2,
    rowStartX + cardW + opGap + cardW / 2,
    rowStartX + (cardW + opGap) * 2 + cardW / 2,
  ];

  ctx.save();
  // 绘制彩虹配对弯弧（连接第 0 项与第 2 项顶部）
  if (archP > 0.02) {
    const x0 = cardCentersX[0];
    const x2 = cardCentersX[2];
    const startY = cardY - 2;
    const peakY = upperRect.y + 4;
    const ctrlY = peakY - (cardY - peakY) * 0.35;

    ctx.strokeStyle = '#EA580C';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    const steps = 28;
    for (let s = 0; s <= steps; s++) {
      const u = (s / steps) * archP;
      const px = (1 - u) * (1 - u) * x0 + 2 * (1 - u) * u * ((x0 + x2) / 2) + u * u * x2;
      const py = (1 - u) * (1 - u) * startY + 2 * (1 - u) * u * ctrlY + u * u * startY;
      if (s === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    ctx.fillStyle = '#EA580C';
    ctx.beginPath();
    ctx.arc(x0, startY, 3.2, 0, Math.PI * 2);
    if (archP > 0.92) {
      ctx.arc(x2, startY, 3.2, 0, Math.PI * 2);
    }
    ctx.fill();

    // 弯弧桥顶胶囊徽章
    if (archP > 0.45) {
      ctx.save();
      ctx.globalAlpha = clamp01((archP - 0.45) / 0.4);
      ctx.font = `700 12px ${FONT_SANS}`;
      const badgeW = Math.min(upperRect.w - 16, Math.ceil(ctx.measureText(cfg.archBadgeText).width + 16));
      const badgeX = Math.round(upperRect.x + (upperRect.w - badgeW) / 2);
      const badgeY = upperRect.y + 1;
      ctx.fillStyle = '#FFF7ED';
      roundRectPath(ctx, badgeX, badgeY, badgeW, 20, 10);
      ctx.fill();
      ctx.strokeStyle = '#EA580C';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.fillStyle = '#C2410C';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cfg.archBadgeText, badgeX + badgeW / 2, badgeY + 10.5);
      ctx.restore();
    }
  }

  // 绘制原式 3 张卡片与运算符
  for (let i = 0; i < 3; i++) {
    const isPair = i === 0 || i === 2;
    const cx = cardCentersX[i] - cardW / 2;
    ctx.fillStyle = isPair ? (archP > 0.2 ? '#FFF7ED' : '#EFF6FF') : '#F8FAFC';
    roundRectPath(ctx, cx, cardY, cardW, cardH, 6);
    ctx.fill();
    ctx.strokeStyle = isPair ? (archP > 0.2 ? '#EA580C' : '#2563EB') : '#94A3B8';
    ctx.lineWidth = isPair && archP > 0.2 ? 1.8 : 1.2;
    ctx.stroke();

    ctx.fillStyle = isPair ? (archP > 0.2 ? '#9A3412' : '#1E3A8A') : '#334155';
    ctx.font = `700 13px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cfg.terms[i], cardCentersX[i], cardY + cardH / 2 + 0.5);

    if (i < 2) {
      const opX = (cardCentersX[i] + cardCentersX[i + 1]) / 2;
      ctx.fillStyle = '#475569';
      ctx.font = `700 13px ${FONT_SANS}`;
      ctx.fillText(cfg.operatorSymbol, opX, cardY + cardH / 2 + 0.5);
    }
  }
  ctx.restore();

  bboxes.push({
    id: 'clever-pair-upper',
    role: 'graphic',
    x: upperRect.x,
    y: upperRect.y,
    w: upperRect.w,
    h: upperRect.h,
  });

  // 下区：交换牵手凑成 [100] × 13 = 1300
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.90)';
  roundRectPath(ctx, lowerRect.x, lowerRect.y, lowerRect.w, lowerRect.h, 8);
  ctx.fill();
  ctx.strokeStyle = swapMergeP > 0.8 ? '#10B981' : '#CBD5E1';
  ctx.lineWidth = 1.3;
  ctx.stroke();

  const midY = lowerRect.y + lowerRect.h / 2;
  const pillH = Math.min(24, lowerRect.h - 6);

  if (swapMergeP <= 0.02) {
    ctx.fillStyle = '#64748B';
    ctx.font = `600 12px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('观察首尾因数特征，准备交换凑整…', lowerRect.x + lowerRect.w / 2, midY);
  } else if (swapMergeP < 0.72) {
    // 25 与 4 正在牵手靠拢：(25 × 4) × 13
    const subP = swapMergeP / 0.72;
    const pairCenter = lowerRect.x + lowerRect.w * 0.36;
    const spread = lerp(36, 18, subP);
    ctx.fillStyle = '#EA580C';
    ctx.font = `700 13px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`(${cfg.terms[0]}`, pairCenter - spread, midY);
    ctx.fillText(cfg.operatorSymbol, pairCenter, midY);
    ctx.fillText(`${cfg.terms[2]})`, pairCenter + spread, midY);

    ctx.fillStyle = '#334155';
    ctx.fillText(`${cfg.operatorSymbol} ${cfg.remainingTermText}`, lowerRect.x + lowerRect.w * 0.72, midY);
  } else {
    // 合并为绿色整百胶囊 [100] × 13 (= 1300)
    const centerBase = lowerRect.x + lowerRect.w / 2;
    const roundBoxX = finalAnsP > 0.1 ? centerBase - 112 : centerBase - 68;

    ctx.fillStyle = '#ECFDF5';
    roundRectPath(ctx, Math.max(lowerRect.x + 6, roundBoxX), midY - pillH / 2, 52, pillH, 6);
    ctx.fill();
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.fillStyle = '#059669';
    ctx.font = `700 13px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const rx = Math.max(lowerRect.x + 6, roundBoxX);
    ctx.fillText(cfg.pairedRoundText, rx + 26, midY + 0.5);

    ctx.fillStyle = '#1E293B';
    ctx.font = `700 13px ${FONT_MONO}`;
    ctx.fillText(`${cfg.operatorSymbol} ${cfg.remainingTermText}`, rx + 82, midY + 0.5);

    if (finalAnsP > 0.08) {
      ctx.globalAlpha = clamp01(finalAnsP);
      const ansX = rx + 122;
      const ansW = Math.min(76, lowerRect.x + lowerRect.w - ansX - 6);
      if (ansW >= 44) {
        ctx.fillStyle = '#059669';
        roundRectPath(ctx, ansX, midY - pillH / 2, ansW, pillH, 6);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `700 12px ${FONT_MONO}`;
        ctx.fillText(`=${cfg.finalResultText}`, ansX + ansW / 2, midY + 0.5);
      }
    }
  }
  ctx.restore();

  bboxes.push({
    id: 'clever-pair-lower',
    role: 'graphic',
    x: lowerRect.x,
    y: lowerRect.y,
    w: lowerRect.w,
    h: lowerRect.h,
  });

  return bboxes;
}

function renderDistributiveRectCalc(env: RenderEnv, cfg: DistributiveRectConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeStageBounds(env);
  const bboxes: BBoxItem[] = [];

  const joinP = easeInOutCubic(prog(tSec, 1.35, 3.3));
  const braceP = easeOutCubic(prog(tSec, 3.35, 4.6));
  const glowAreaP = easeOutCubic(prog(tSec, 4.65, 5.5));

  const topSpec = {
    id: 'clever-dist-top',
    text: cfg.topStatusAt(tSec),
    color: tSec >= 3.35 ? '#059669' : '#2563EB',
  };
  const botSpec =
    tSec >= 4.3
      ? {
          id: 'clever-dist-bot',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedBanner(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedBanner(ctx, botPlan, bboxes);

  const braceBandH = 22;
  const rectAreaH = Math.max(36, stage.h - braceBandH - 6);
  const rectH = clamp(Math.floor(rectAreaH - 18), 28, 62);
  const rectTopY = Math.round(stage.y + 15 + (rectAreaH - 15 - rectH) / 2);

  // 总合并宽度留出右侧高度标注空间 34px
  const maxMergedW = Math.max(150, stage.w - 44);
  const maxSplitGap = Math.min(34, Math.max(14, stage.w - maxMergedW - 8));
  const totalMergedW = Math.min(maxMergedW, stage.w - 42 - maxSplitGap);

  // 按真实比例分配宽度并设下限保证可读性
  const ratioA = clamp(cfg.widthA / Math.max(1, cfg.widthA + cfg.widthB), 0.36, 0.64);
  const wA = Math.round(totalMergedW * ratioA);
  const wB = totalMergedW - wA;
  const curGap = lerp(maxSplitGap, 0, joinP);

  const centerStageX = stage.x + (stage.w - 30) / 2;
  const curTotalSpan = wA + curGap + wB;
  const leftX = Math.round(centerStageX - curTotalSpan / 2);
  const rightX = Math.round(leftX + wA + curGap);

  ctx.save();

  // 左长方形 (widthA × commonHeight)
  ctx.fillStyle = 'rgba(37, 99, 235, 0.16)';
  ctx.fillRect(leftX, rectTopY, wA, rectH);
  ctx.strokeStyle = glowAreaP > 0.1 ? '#059669' : '#2563EB';
  ctx.lineWidth = glowAreaP > 0.1 ? 2.4 : 1.8;
  ctx.strokeRect(leftX, rectTopY, wA, rectH);

  // 右长方形 (widthB × commonHeight)
  ctx.fillStyle = 'rgba(234, 88, 12, 0.16)';
  ctx.fillRect(rightX, rectTopY, wB, rectH);
  ctx.strokeStyle = glowAreaP > 0.1 ? '#059669' : '#EA580C';
  ctx.lineWidth = glowAreaP > 0.1 ? 2.4 : 1.8;
  ctx.strokeRect(rightX, rectTopY, wB, rectH);

  // 拼合后的内部虚线缝
  if (curGap <= 2) {
    ctx.save();
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(leftX + wA, rectTopY + 2);
    ctx.lineTo(leftX + wA, rectTopY + rectH - 2);
    ctx.stroke();
    ctx.restore();
  } else {
    // 分离状态下两长方形中间的 "+" 号
    ctx.fillStyle = '#475569';
    ctx.font = `700 14px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('+', leftX + wA + curGap / 2, rectTopY + rectH / 2);
  }

  // 顶部各自的宽标注
  ctx.font = `700 12px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = '#1D4ED8';
  ctx.fillText(String(cfg.widthA), leftX + wA / 2, rectTopY - 2);
  ctx.fillStyle = '#C2410C';
  ctx.fillText(String(cfg.widthB), rightX + wB / 2, rectTopY - 2);

  // 矩形内部面积算式标注
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#1E3A8A';
  ctx.fillText(`${cfg.widthA}×${cfg.commonHeight}`, leftX + wA / 2, rectTopY + rectH / 2);
  ctx.fillStyle = '#9A3412';
  ctx.fillText(`${cfg.widthB}×${cfg.commonHeight}`, rightX + wB / 2, rectTopY + rectH / 2);

  // 右侧共同高标注（高亮绿竖边，强调“同高 = 公因数”）
  ctx.strokeStyle = '#059669';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(rightX + wB, rectTopY);
  ctx.lineTo(rightX + wB, rectTopY + rectH);
  ctx.stroke();

  ctx.fillStyle = '#059669';
  ctx.font = `700 12px ${FONT_SANS}`;
  ctx.textAlign = 'left';
  ctx.fillText(`高${cfg.commonHeight}`, rightX + wB + 5, rectTopY + rectH / 2);

  ctx.restore();

  if (curGap > 8) {
    bboxes.push({
      id: 'clever-dist-left-rect',
      role: 'graphic',
      x: leftX,
      y: stage.y,
      w: wA,
      h: rectAreaH,
    });
    bboxes.push({
      id: 'clever-dist-right-rect',
      role: 'graphic',
      x: rightX,
      y: stage.y,
      w: wB + 34,
      h: rectAreaH,
    });
  } else {
    bboxes.push({
      id: 'clever-dist-merged-rect',
      role: 'graphic',
      x: leftX,
      y: stage.y,
      w: rightX + wB - leftX + 34,
      h: rectAreaH,
    });
  }

  // 底部总宽标尺带
  const braceY = stage.y + rectAreaH + 4;
  if (braceP > 0.05) {
    ctx.save();
    ctx.globalAlpha = braceP;
    const midBraceY = braceY + braceBandH / 2;

    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(leftX, midBraceY - 5);
    ctx.lineTo(leftX, midBraceY);
    ctx.lineTo(rightX + wB, midBraceY);
    ctx.lineTo(rightX + wB, midBraceY - 5);
    ctx.stroke();

    ctx.font = `700 12px ${FONT_SANS}`;
    const lblW = Math.min(stage.w - 8, Math.ceil(ctx.measureText(cfg.braceMergedLabel).width + 14));
    const lblX = Math.round(clamp((leftX + rightX + wB) / 2 - lblW / 2, stage.x, stage.x + stage.w - lblW));
    ctx.fillStyle = '#ECFDF5';
    roundRectPath(ctx, lblX, braceY, lblW, braceBandH, 5);
    ctx.fill();
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = '#065F46';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cfg.braceMergedLabel, lblX + lblW / 2, braceY + braceBandH / 2 + 0.5);
    ctx.restore();

    bboxes.push({
      id: 'clever-dist-brace',
      role: 'label',
      x: lblX,
      y: braceY,
      w: lblW,
      h: braceBandH,
    });
  }

  return bboxes;
}

// ============================================================================
// ⑱ hundred_grid_percent：10×10 百格阵波浪染色与百分数·小数·最简分数三态互化
// ============================================================================

export interface HundredGridPercentConfig {
  shadedCount: number;            // 65 (6 整行 + 5 单格)
  percentCardTitle: string;       // "百分数"
  percentValueText: string;       // "65%"
  decimalCardTitle: string;       // "小数"
  decimalValueText: string;       // "0.65"
  fractionCardTitle: string;      // "最简分数"
  rawFractionText: string;        // "65/100"
  simplifiedFractionText: string; // "13/20"
  topStatusAt: (tSec: number) => string;
  bottomEquivSummary: string;
}

export function renderHundredGridPercent(
  env: RenderEnv,
  cfg: HundredGridPercentConfig
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeStageBounds(env);
  const bboxes: BBoxItem[] = [];

  const waveP = easeInOutCubic(prog(tSec, 0.25, 2.5));
  const pctCardP = easeOutCubic(prog(tSec, 0.9, 1.8));
  const decCardP = easeOutCubic(prog(tSec, 2.55, 3.45));
  const fracCardP = easeOutCubic(prog(tSec, 3.65, 4.55));
  const simplifyP = easeOutBack(prog(tSec, 4.65, 5.45));

  const topSpec = {
    id: 'hgrid-top-label',
    text: cfg.topStatusAt(tSec),
    color: tSec >= 4.6 ? '#059669' : '#2563EB',
  };
  const botSpec =
    tSec >= 4.4
      ? {
          id: 'hgrid-bot-label',
          text: cfg.bottomEquivSummary,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedBanner(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedBanner(ctx, botPlan, bboxes);

  // 左栏：10×10 百格方阵；右栏：三张等值互化卡
  const colGap = 10;
  const gridSide = Math.max(84, Math.min(stage.h - 4, Math.floor(stage.w * 0.45)));
  const gridX = stage.x;
  const gridY = Math.round(stage.y + (stage.h - gridSide) / 2);

  const cardsX = gridX + gridSide + colGap;
  const cardsW = Math.max(108, stage.x + stage.w - cardsX);

  const targetShaded = clamp(Math.round(cfg.shadedCount), 0, 100);
  const litCellsFloat = waveP * targetShaded;

  // 1. 绘制 10×10 百格方阵
  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  roundRectPath(ctx, gridX, gridY, gridSide, gridSide, 6);
  ctx.fill();
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const innerPad = 3;
  const cellSpan = (gridSide - innerPad * 2) / 10;
  const fullRows = Math.floor(targetShaded / 10);

  for (let idx = 0; idx < 100; idx++) {
    const r = Math.floor(idx / 10);
    const c = idx % 10;
    const cx = gridX + innerPad + c * cellSpan;
    const cy = gridY + innerPad + r * cellSpan;
    const cw = Math.max(2, cellSpan - 1.2);

    const cellLit = clamp01(litCellsFloat - idx);
    if (cellLit > 0.02) {
      const isFullTenRow = r < fullRows && idx < targetShaded;
      ctx.fillStyle = isFullTenRow ? '#2563EB' : '#10B981';
      ctx.globalAlpha = 0.25 + 0.75 * cellLit;
      ctx.fillRect(cx + 0.6, cy + 0.6, cw, cw);
      ctx.globalAlpha = 1;
    } else {
      ctx.fillStyle = '#F1F5F9';
      ctx.fillRect(cx + 0.6, cy + 0.6, cw, cw);
    }
  }
  ctx.restore();

  bboxes.push({
    id: 'hgrid-matrix-100',
    role: 'graphic',
    x: gridX,
    y: gridY,
    w: gridSide,
    h: gridSide,
  });

  // 2. 右侧三张等值转换联动卡片（百分数 ↔ 小数 ↔ 最简分数）
  const cardGap = 5;
  const cardH = Math.max(24, Math.floor((stage.h - cardGap * 2) / 3));
  const liveCount = Math.round(litCellsFloat);

  const cardSpecs = [
    {
      id: 'hgrid-card-percent',
      title: cfg.percentCardTitle,
      val: waveP < 0.99 ? `${liveCount}%` : cfg.percentValueText,
      progress: Math.max(0.35, pctCardP),
      color: '#2563EB',
      bg: '#EFF6FF',
      groupKey: 'pct',
    },
    {
      id: 'hgrid-card-decimal',
      title: cfg.decimalCardTitle,
      val: decCardP > 0.15 ? cfg.decimalValueText : '…',
      progress: Math.max(0.28, decCardP),
      color: '#D97706',
      bg: '#FFFBEB',
      groupKey: 'dec',
    },
    {
      id: 'hgrid-card-fraction',
      title: cfg.fractionCardTitle,
      val:
        fracCardP <= 0.15
          ? '…'
          : simplifyP > 0.35
            ? cfg.simplifiedFractionText
            : cfg.rawFractionText,
      progress: Math.max(0.28, fracCardP),
      color: '#059669',
      bg: '#ECFDF5',
      groupKey: 'frac',
    },
  ];

  for (let k = 0; k < cardSpecs.length; k++) {
    const sp = cardSpecs[k];
    const cy = stage.y + k * (cardH + cardGap);
    const hl = isGroupActive(env, sp.groupKey);

    ctx.save();
    ctx.globalAlpha = sp.progress;
    ctx.fillStyle = sp.bg;
    roundRectPath(ctx, cardsX, cy, cardsW, cardH, 7);
    ctx.fill();
    ctx.strokeStyle = sp.color;
    ctx.lineWidth = hl ? 2.2 : 1.3;
    ctx.stroke();

    ctx.fillStyle = '#334155';
    ctx.font = `600 12px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(sp.title, cardsX + 8, cy + cardH / 2 + 0.5);

    ctx.fillStyle = sp.color;
    ctx.font = `700 13px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.fillText(sp.val, cardsX + cardsW - 8, cy + cardH / 2 + 0.5);
    ctx.restore();

    bboxes.push({
      id: sp.id,
      role: 'label',
      x: cardsX,
      y: cy,
      w: cardsW,
      h: cardH,
    });
  }

  return bboxes;
}

// ============================================================================
// ⑲ proportion_graph：正比例直线 vs 反比例曲线坐标系描点与等积变形
//   - direct_line   : 比值 k 一定，描点连成过原点 (0,0) 的斜向直线
//   - inverse_curve : 乘积一定 (x·y = C)，描点连成光滑双曲线并实时预览等面积长方形变形
// ============================================================================

export interface DirectProportionConfig {
  mode: 'direct_line';
  xAxisTitle: string;
  yAxisTitle: string;
  maxX: number;
  maxY: number;
  yStep: number;
  points: { x: number; y: number }[]; // 包含 {x:0, y:0}
  checkRows: string[];                 // 例如 ["4÷1 = 4", "8÷2 = 4", "12÷3 = 4"]
  constantBadgeText: string;           // 例如 "比值 k = 4 一定"
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export interface InverseProportionConfig {
  mode: 'inverse_curve';
  xAxisTitle: string;
  yAxisTitle: string;
  maxX: number;
  maxY: number;
  yStep: number;
  constantProduct: number;             // 24
  points: { x: number; y: number }[]; // (1,24),(2,12),(3,8),(4,6),(6,4)
  morphPanelTitle: string;             // "等积长方形变形"
  areaBadgeText: string;               // "面积 = 24 一定"
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export type ProportionGraphConfig = DirectProportionConfig | InverseProportionConfig;

export function renderProportionGraph(
  env: RenderEnv,
  cfg: ProportionGraphConfig
): BBoxItem[] {
  if (cfg.mode === 'direct_line') {
    return renderDirectProportionLine(env, cfg);
  }
  return renderInverseProportionCurve(env, cfg);
}

function drawFirstQuadrantAxes(
  ctx: CanvasRenderingContext2D,
  chartBox: SafeRect,
  opts: {
    maxX: number;
    maxY: number;
    xStep: number;
    yStep: number;
    xTitle: string;
    yTitle: string;
  }
): {
  originX: number;
  originY: number;
  plotW: number;
  plotH: number;
  toPxX: (x: number) => number;
  toPxY: (y: number) => number;
} {
  const padLeft = 26;
  const padRight = 14;
  const padTop = 16;
  const padBot = 20;

  const originX = chartBox.x + padLeft;
  const originY = chartBox.y + chartBox.h - padBot;
  const plotW = Math.max(64, chartBox.w - padLeft - padRight);
  const plotH = Math.max(48, chartBox.h - padTop - padBot);

  const toPxX = (x: number) => originX + (x / Math.max(1, opts.maxX)) * plotW;
  const toPxY = (y: number) => originY - (y / Math.max(1, opts.maxY)) * plotH;

  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  roundRectPath(ctx, chartBox.x, chartBox.y, chartBox.w, chartBox.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 浅灰坐标网格线
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 1;
  for (let xv = opts.xStep; xv <= opts.maxX; xv += opts.xStep) {
    const px = toPxX(xv);
    ctx.beginPath();
    ctx.moveTo(px, originY);
    ctx.lineTo(px, originY - plotH);
    ctx.stroke();
  }
  for (let yv = opts.yStep; yv <= opts.maxY; yv += opts.yStep) {
    const py = toPxY(yv);
    ctx.beginPath();
    ctx.moveTo(originX, py);
    ctx.lineTo(originX + plotW, py);
    ctx.stroke();
  }

  // 主坐标轴
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(originX, originY + 2);
  ctx.lineTo(originX, originY - plotH - 4);
  ctx.moveTo(originX - 2, originY);
  ctx.lineTo(originX + plotW + 5, originY);
  ctx.stroke();
  drawArrowTip(ctx, originX, originY - plotH - 5, -Math.PI / 2, 5.5, '#334155');
  drawArrowTip(ctx, originX + plotW + 6, originY, 0, 5.5, '#334155');

  // 坐标刻度（保证 >= 12px）
  ctx.fillStyle = '#475569';
  ctx.font = `600 12px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const xLabelStride = plotW / (opts.maxX / opts.xStep) < 20 ? opts.xStep * 2 : opts.xStep;
  for (let xv = 0; xv <= opts.maxX; xv += xLabelStride) {
    ctx.fillText(String(xv), toPxX(xv), originY + 3);
  }

  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const yTicksCount = Math.max(1, Math.round(opts.maxY / opts.yStep));
  const yLabelStride = plotH / yTicksCount < 16 ? opts.yStep * 2 : opts.yStep;
  for (let yv = yLabelStride; yv <= opts.maxY; yv += yLabelStride) {
    ctx.fillText(String(yv), originX - 4, toPxY(yv));
  }

  // 轴标题角标
  ctx.font = `700 12px ${FONT_SANS}`;
  ctx.fillStyle = '#1E293B';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(opts.yTitle, originX + 4, chartBox.y + 2);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText(opts.xTitle, chartBox.x + chartBox.w - 4, originY - 3);

  ctx.restore();
  return { originX, originY, plotW, plotH, toPxX, toPxY };
}

function renderDirectProportionLine(env: RenderEnv, cfg: DirectProportionConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeStageBounds(env);
  const bboxes: BBoxItem[] = [];

  const pointsP = prog(tSec, 0.75, 3.2);
  const lineDrawP = easeInOutCubic(prog(tSec, 3.25, 4.85));

  const topSpec = {
    id: 'prop-direct-top',
    text: cfg.topStatusAt(tSec),
    color: tSec >= 3.25 ? '#059669' : '#2563EB',
  };
  const botSpec =
    tSec >= 4.2
      ? {
          id: 'prop-direct-bot',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedBanner(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedBanner(ctx, botPlan, bboxes);

  const chartW = Math.max(152, Math.floor(stage.w * 0.57));
  const chartBox: SafeRect = { x: stage.x, y: stage.y, w: chartW, h: stage.h };
  const sideBox: SafeRect = {
    x: stage.x + chartW + 8,
    y: stage.y,
    w: Math.max(96, stage.w - chartW - 8),
    h: stage.h,
  };

  const { originX, originY, toPxX, toPxY } = drawFirstQuadrantAxes(ctx, chartBox, {
    maxX: cfg.maxX,
    maxY: cfg.maxY,
    xStep: 1,
    yStep: cfg.yStep,
    xTitle: cfg.xAxisTitle,
    yTitle: cfg.yAxisTitle,
  });

  ctx.save();

  // 过原点斜向直线连线动画
  if (lineDrawP > 0.02 && cfg.points.length >= 2) {
    const lastPt = cfg.points[cfg.points.length - 1];
    const slope = lastPt.x > 0 ? lastPt.y / lastPt.x : 1;
    const endXVal = Math.min(cfg.maxX, cfg.maxY / Math.max(0.01, slope));
    const targetX = toPxX(endXVal);
    const targetY = toPxY(endXVal * slope);

    ctx.strokeStyle = '#2563EB';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(originX, originY);
    ctx.lineTo(lerp(originX, targetX, lineDrawP), lerp(originY, targetY, lineDrawP));
    ctx.stroke();
  }

  // 逐点描点与投影虚线（重点高亮原点 (0,0)）
  const activeCountFloat = pointsP * cfg.points.length;
  for (let i = 0; i < cfg.points.length; i++) {
    const ptP = easeOutBack(clamp01(activeCountFloat - i));
    if (ptP <= 0.02) continue;
    const pt = cfg.points[i];
    const px = toPxX(pt.x);
    const py = toPxY(pt.y);

    if (pt.x > 0 && pt.y > 0) {
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.38)';
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(px, originY);
      ctx.lineTo(px, py);
      ctx.lineTo(originX, py);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.fillStyle = i === 0 ? '#DC2626' : '#2563EB';
    ctx.beginPath();
    ctx.arc(px, py, (i === 0 ? 4.8 : 4.2) * clamp01(ptP), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  ctx.restore();

  bboxes.push({
    id: 'prop-direct-chart',
    role: 'graphic',
    x: chartBox.x,
    y: chartBox.y,
    w: chartBox.w,
    h: chartBox.h,
  });

  // 右侧：比值恒定检验面板
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  roundRectPath(ctx, sideBox.x, sideBox.y, sideBox.w, sideBox.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#93C5FD';
  ctx.lineWidth = 1.25;
  ctx.stroke();

  const badgeH = 22;
  ctx.fillStyle = '#ECFDF5';
  roundRectPath(ctx, sideBox.x + 4, sideBox.y + 4, sideBox.w - 8, badgeH, 5);
  ctx.fill();
  ctx.fillStyle = '#059669';
  ctx.font = `700 12px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const badgeLines = trimLinesToMax(ctx, cfg.constantBadgeText, sideBox.w - 12, 1);
  ctx.fillText(badgeLines[0], sideBox.x + sideBox.w / 2, sideBox.y + 4 + badgeH / 2);

  const listTop = sideBox.y + badgeH + 10;
  const availListH = Math.max(24, sideBox.h - badgeH - 14);
  const maxRows = Math.min(cfg.checkRows.length, Math.max(1, Math.floor(availListH / 18)));
  const rowStep = availListH / maxRows;

  for (let r = 0; r < maxRows; r++) {
    const rowVisible = pointsP * maxRows > r + 0.15;
    ctx.fillStyle = rowVisible ? '#1E3A8A' : '#94A3B8';
    ctx.font = `700 12px ${FONT_MONO}`;
    ctx.fillText(
      rowVisible ? cfg.checkRows[r] : '…',
      sideBox.x + sideBox.w / 2,
      listTop + (r + 0.5) * rowStep
    );
  }
  ctx.restore();

  bboxes.push({
    id: 'prop-direct-side',
    role: 'graphic',
    x: sideBox.x,
    y: sideBox.y,
    w: sideBox.w,
    h: sideBox.h,
  });

  return bboxes;
}

function renderInverseProportionCurve(env: RenderEnv, cfg: InverseProportionConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeStageBounds(env);
  const bboxes: BBoxItem[] = [];

  const pointsP = prog(tSec, 0.65, 3.1);
  const curveDrawP = easeInOutCubic(prog(tSec, 2.8, 4.9));
  const morphP = easeInOutCubic(prog(tSec, 0.8, 5.1));

  const topSpec = {
    id: 'prop-inv-top',
    text: cfg.topStatusAt(tSec),
    color: tSec >= 3.0 ? '#7C3AED' : '#EA580C',
  };
  const botSpec =
    tSec >= 4.2
      ? {
          id: 'prop-inv-bot',
          text: cfg.bottomSummaryText,
          color: '#7C3AED',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedBanner(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedBanner(ctx, botPlan, bboxes);

  const chartW = Math.max(152, Math.floor(stage.w * 0.57));
  const chartBox: SafeRect = { x: stage.x, y: stage.y, w: chartW, h: stage.h };
  const morphBox: SafeRect = {
    x: stage.x + chartW + 8,
    y: stage.y,
    w: Math.max(96, stage.w - chartW - 8),
    h: stage.h,
  };

  const { originX, originY, toPxX, toPxY } = drawFirstQuadrantAxes(ctx, chartBox, {
    maxX: cfg.maxX,
    maxY: cfg.maxY,
    xStep: 1,
    yStep: cfg.yStep,
    xTitle: cfg.xAxisTitle,
    yTitle: cfg.yAxisTitle,
  });

  // 实时连续等积采样点 x(t) 从首点滑向末点，y(t) = C / x(t)
  const firstX = cfg.points.length > 0 ? cfg.points[0].x : 1;
  const lastX = cfg.points.length > 0 ? cfg.points[cfg.points.length - 1].x : 6;
  const liveX = lerp(firstX, lastX, morphP);
  const liveY = cfg.constantProduct / Math.max(0.2, liveX);

  ctx.save();

  // 坐标系内同步展示原点到 (liveX, liveY) 的浅紫等积阴影矩形
  if (tSec >= 0.7) {
    const rx = toPxX(liveX);
    const ry = toPxY(liveY);
    ctx.fillStyle = 'rgba(124, 58, 237, 0.13)';
    ctx.fillRect(originX, ry, Math.max(1, rx - originX), Math.max(1, originY - ry));
    ctx.strokeStyle = 'rgba(124, 58, 237, 0.50)';
    ctx.lineWidth = 1.1;
    ctx.setLineDash([2, 2]);
    ctx.strokeRect(originX, ry, Math.max(1, rx - originX), Math.max(1, originY - ry));
    ctx.setLineDash([]);
  }

  // 绘制光滑反比例双曲线 y = C / x
  if (curveDrawP > 0.02) {
    const minCurveX = Math.max(0.8, cfg.constantProduct / cfg.maxY);
    const maxCurveX = lerp(minCurveX, Math.min(cfg.maxX - 0.3, lastX + 1.2), curveDrawP);
    const samples = 48;
    ctx.strokeStyle = '#7C3AED';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let s = 0; s <= samples; s++) {
      const xv = lerp(minCurveX, maxCurveX, s / samples);
      const yv = cfg.constantProduct / xv;
      const px = toPxX(xv);
      const py = toPxY(yv);
      if (s === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  // 描出离散整数特征点 (1,24),(2,12),(3,8),(4,6),(6,4)
  const activePts = pointsP * cfg.points.length;
  for (let i = 0; i < cfg.points.length; i++) {
    const ptP = easeOutBack(clamp01(activePts - i));
    if (ptP <= 0.02) continue;
    const pt = cfg.points[i];
    const px = toPxX(pt.x);
    const py = toPxY(pt.y);

    ctx.fillStyle = '#EA580C';
    ctx.beginPath();
    ctx.arc(px, py, 4 * clamp01(ptP), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.3;
    ctx.stroke();
  }
  ctx.restore();

  bboxes.push({
    id: 'prop-inv-chart',
    role: 'graphic',
    x: chartBox.x,
    y: chartBox.y,
    w: chartBox.w,
    h: chartBox.h,
  });

  // 右侧：动态等面积长方形变形预览面板
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  roundRectPath(ctx, morphBox.x, morphBox.y, morphBox.w, morphBox.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#C4B5FD';
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.fillStyle = '#5B21B6';
  ctx.font = `700 12px ${FONT_SANS}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const hdrLines = trimLinesToMax(ctx, cfg.morphPanelTitle, morphBox.w - 10, 1);
  ctx.fillText(hdrLines[0], morphBox.x + morphBox.w / 2, morphBox.y + 4);

  // 在预览舱中央绘制保持视觉面积感且不越界的变形长方形
  const previewTop = morphBox.y + 21;
  const previewBot = morphBox.y + morphBox.h - 22;
  const previewAvailH = Math.max(24, previewBot - previewTop);
  const previewAvailW = Math.max(36, morphBox.w - 18);

  // 对数压缩宽高比使 (1,24) 到 (6,4) 在紧凑舱内既大幅明显变形又绝不越界
  const normW = clamp((liveX - firstX) / Math.max(1, lastX - firstX), 0, 1);
  const drawW = Math.round(lerp(Math.min(26, previewAvailW * 0.34), previewAvailW * 0.88, normW));
  const drawH = Math.round(lerp(previewAvailH * 0.90, Math.max(18, previewAvailH * 0.34), normW));
  const rx = Math.round(morphBox.x + (morphBox.w - drawW) / 2);
  const ry = Math.round(previewTop + (previewAvailH - drawH) / 2);

  ctx.fillStyle = 'rgba(124, 58, 237, 0.18)';
  roundRectPath(ctx, rx, ry, drawW, drawH, 4);
  ctx.fill();
  ctx.strokeStyle = '#7C3AED';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // 底部显示实时乘积恒定式（捕捉最近整数点或一位小数）
  let snappedPt = cfg.points[0];
  let minDist = Infinity;
  for (const pt of cfg.points) {
    const d = Math.abs(pt.x - liveX);
    if (d < minDist) {
      minDist = d;
      snappedPt = pt;
    }
  }
  const prodExpr =
    minDist < 0.22
      ? `${snappedPt.x}×${snappedPt.y}=${cfg.constantProduct}`
      : `${liveX.toFixed(1)}×${liveY.toFixed(1)}=${cfg.constantProduct}`;

  ctx.fillStyle = '#059669';
  ctx.font = `700 12px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(prodExpr, morphBox.x + morphBox.w / 2, morphBox.y + morphBox.h - 4);
  ctx.restore();

  bboxes.push({
    id: 'prop-inv-morph',
    role: 'graphic',
    x: morphBox.x,
    y: morphBox.y,
    w: morphBox.w,
    h: morphBox.h,
  });

  return bboxes;
}
