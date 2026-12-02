/**
 * 标准黑板画图工具箱 · 图元渲染引擎 G（北师大教材特色专项补完 · 纯几何/物理/算理/运筹确定性渲染器）
 *
 * 严格遵循反模板红线：本文件所有类型、接口、函数与默认文案均采用纯几何/光学/算理/运筹通用术语，
 * 零具体应用题故事词。所有渲染器均为 (env, config) => BBoxItem[] 无状态纯函数，
 * 支持 0..durationMs 任意时间轴随机 Seek，画布全字号严格 >= 12px，BBox 零重叠、零越界。
 *
 * 覆盖 5 类专项图元（共 9 个模式）：
 * - 36 solid_revolution_3d        : rect_to_cylinder / tri_to_cone
 * - 37 ray_sight_occlusion_2d     : blind_zone_ray / lamp_shadow_len
 * - 38 fraction_cross_and_make10  : fraction_mul_grid / make_ten_add
 * - 39 thermometer_and_set_square : zero_thermometer / set_square_angles
 * - 40 parallel_gantt_flow        : 并发统筹时间甘特条
 */

import {
  FONT_MONO,
  FONT_SANS,
  clamp,
  clamp01,
  easeInOutCubic,
  easeOutCubic,
  lerp,
  prog,
  roundRectPath,
  wrapCanvasText,
} from './layoutEngine';
import type { BBoxItem, FormulaRowSpec, RenderEnv, ZoneRect } from './types';

export { clamp };
export type { BBoxItem, FormulaRowSpec, RenderEnv, ZoneRect };

export type DomainG = '数与代数' | '图形与几何' | '量与计量' | '数学思维';

export interface PrimitiveSampleDescriptorG {
  id: string;
  orderNo: number;
  domain: DomainG;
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

const SAFE_INNER_PAD = 8;

// ============================================================================
// 纯函数通用工具：字号护栏、文本测宽与折行、三段安全舞台划分、AABB 碰撞检测
// ============================================================================

export function setSafeFont(
  ctx: CanvasRenderingContext2D,
  weight: number | string,
  sizePx: number,
  mono = false,
): number {
  const safePx = Math.max(12, Math.round(sizePx));
  ctx.font = `${weight} ${safePx}px ${mono ? FONT_MONO : FONT_SANS}`;
  return safePx;
}

export function measureTextSafe(
  ctx: CanvasRenderingContext2D,
  text: string,
  fontSizePx = 12,
): number {
  if (!text) return 0;
  if (typeof ctx.measureText === 'function') {
    const m = ctx.measureText(text);
    if (m && typeof m.width === 'number' && m.width > 0) {
      return m.width;
    }
  }
  let est = 0;
  for (let i = 0; i < text.length; i++) {
    est += text.charCodeAt(i) > 255 ? fontSizePx : fontSizePx * 0.62;
  }
  return est;
}

export function wrapTextSafe(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  fontSizePx = 12,
  maxLines = 2,
): string[] {
  if (!text) return [''];
  const safeMax = Math.max(36, maxWidth);
  const raw =
    typeof ctx.measureText === 'function'
      ? wrapCanvasText(ctx, text, safeMax)
      : (() => {
          const out: string[] = [];
          let cur = '';
          for (let i = 0; i < text.length; i++) {
            const next = cur + text[i];
            if (cur.length > 0 && measureTextSafe(ctx, next, fontSizePx) > safeMax) {
              out.push(cur);
              cur = text[i];
            } else {
              cur = next;
            }
          }
          if (cur) out.push(cur);
          return out;
        })();

  if (raw.length <= maxLines) return raw;
  const sliced = raw.slice(0, maxLines);
  let last = sliced[maxLines - 1];
  while (last.length > 1 && measureTextSafe(ctx, `${last}…`, fontSizePx) > safeMax) {
    last = last.slice(0, -1);
  }
  sliced[maxLines - 1] = `${last}…`;
  return sliced;
}

export function fitSingleLineText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  fontSizePx = 12,
): string {
  const safeMax = Math.max(24, maxWidth);
  if (measureTextSafe(ctx, text, fontSizePx) <= safeMax) return text;
  let cur = text;
  while (cur.length > 1 && measureTextSafe(ctx, `${cur}…`, fontSizePx) > safeMax) {
    cur = cur.slice(0, -1);
  }
  return cur.length < text.length ? `${cur}…` : cur;
}

function getSafeZoneBounds(env: RenderEnv): ZoneRect {
  const badgeTopExtra = env.showBBox ? 14 : 0;
  const x = env.zoneB.x + SAFE_INNER_PAD;
  const y = env.zoneB.y + SAFE_INNER_PAD + badgeTopExtra;
  const w = Math.max(120, env.zoneB.w - SAFE_INNER_PAD * 2);
  const h = Math.max(96, env.zoneB.h - SAFE_INNER_PAD * 2 - badgeTopExtra);
  return { x, y, w, h };
}

function isHighlighted(env: RenderEnv, group?: string): boolean {
  if (!env.highlightGroup || !group) return false;
  return env.highlightGroup === group || env.highlightGroup === 'all';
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

function planBannerCard(
  ctx: CanvasRenderingContext2D,
  id: string,
  text: string,
  slotX: number,
  slotW: number,
  anchorY: number,
  anchorEdge: 'top' | 'bottom',
  accentColor: string,
  bgColor = 'rgba(255, 255, 255, 0.95)',
  maxLines = 2,
): PlannedBanner {
  ctx.save();
  setSafeFont(ctx, 600, 12);
  const padX = 7;
  const padY = 4;
  const lineH = 15;
  const lines = wrapTextSafe(ctx, text, Math.max(40, slotW - padX * 2), 12, maxLines);
  let maxTextW = 0;
  for (const ln of lines) {
    maxTextW = Math.max(maxTextW, measureTextSafe(ctx, ln, 12));
  }
  ctx.restore();

  const w = Math.min(slotW, Math.max(44, Math.ceil(maxTextW + padX * 2)));
  const h = lines.length * lineH + padY * 2;
  const x = Math.round(clamp(slotX + (slotW - w) / 2, slotX, slotX + slotW - w));
  const y = Math.round(anchorEdge === 'bottom' ? anchorY - h : anchorY);
  return { id, lines, x, y, w, h, accentColor, bgColor };
}

function drawBannerCard(
  ctx: CanvasRenderingContext2D,
  plan: PlannedBanner,
  bboxes: BBoxItem[],
): BBoxItem {
  ctx.save();
  ctx.fillStyle = plan.bgColor;
  roundRectPath(ctx, plan.x, plan.y, plan.w, plan.h, 6);
  ctx.fill();
  ctx.strokeStyle = plan.accentColor;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.fillStyle = plan.accentColor;
  setSafeFont(ctx, 600, 12);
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
  topSpec: { id: string; text: string; color: string; bg?: string } | null,
  botSpec: { id: string; text: string; color: string; bg?: string } | null,
): {
  topPlan: PlannedBanner | null;
  botPlan: PlannedBanner | null;
  stage: ZoneRect;
} {
  const maxLines = safe.h < 180 ? 1 : 2;
  const topPlan = topSpec
    ? planBannerCard(ctx, topSpec.id, topSpec.text, safe.x, safe.w, safe.y, 'top', topSpec.color, topSpec.bg, maxLines)
    : null;
  const botPlan = botSpec
    ? planBannerCard(
        ctx,
        botSpec.id,
        botSpec.text,
        safe.x,
        safe.w,
        safe.y + safe.h,
        'bottom',
        botSpec.color,
        botSpec.bg,
        maxLines,
      )
    : null;

  const gap = 5;
  const stageTop = topPlan ? topPlan.y + topPlan.h + gap : safe.y;
  const stageBot = botPlan ? botPlan.y - gap : safe.y + safe.h;
  const stageH = Math.max(52, stageBot - stageTop);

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

function drawInfoChip(
  ctx: CanvasRenderingContext2D,
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  text: string,
  accentColor: string,
  bgColor: string,
  bboxes: BBoxItem[],
): BBoxItem {
  ctx.save();
  ctx.fillStyle = bgColor;
  roundRectPath(ctx, x, y, w, h, 6);
  ctx.fill();
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = accentColor;
  setSafeFont(ctx, 700, 12);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(fitSingleLineText(ctx, text, w - 8, 12), x + w / 2, y + h / 2 + 0.5);
  ctx.restore();

  const item: BBoxItem = { id, role: 'label', x, y, w, h };
  bboxes.push(item);
  return item;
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
  epsilon = 0.5,
): string[] {
  const violations: string[] = [];
  const minX = zoneB.x + minPad - epsilon;
  const minY = zoneB.y + minPad - epsilon;
  const maxX = zoneB.x + zoneB.w - minPad + epsilon;
  const maxY = zoneB.y + zoneB.h - minPad + epsilon;
  for (const it of items) {
    if (
      !Number.isFinite(it.x) ||
      !Number.isFinite(it.y) ||
      !Number.isFinite(it.w) ||
      !Number.isFinite(it.h) ||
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
// 36. solid_revolution_3d : 平面绕竖直轴 360° 旋转扫掠成体（圆柱体 / 圆锥体）
// ============================================================================

export type SolidRevolutionProfile = 'rectangle' | 'right_triangle';

export interface SolidRevolutionConfig {
  profile: SolidRevolutionProfile;
  radiusValue: number;
  heightValue: number;
  unitLabel: string;
  radiusLabel: string;
  heightLabel: string;
  axisLabel: string;
  topBannerInitial: string;
  topBannerSweeping: (deg: number) => string;
  topBannerClosed: string;
  botBannerText: string;
}

export function renderSolidRevolution3D(env: RenderEnv, cfg: SolidRevolutionConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const sweepP = easeInOutCubic(prog(tSec, 0.9, 4.8));
  const closeP = easeOutCubic(prog(tSec, 4.8, 5.6));
  const sweepDeg = Math.round(sweepP * 360);
  const sweepRad = sweepP * Math.PI * 2;

  const hlAxis = isHighlighted(env, 'axis');
  const hlRadius = isHighlighted(env, 'radius');
  const hlBody = isHighlighted(env, 'solid');

  const topText =
    sweepP <= 0.01
      ? cfg.topBannerInitial
      : sweepP < 0.995
        ? cfg.topBannerSweeping(sweepDeg)
        : cfg.topBannerClosed;
  const topColor = sweepP >= 0.995 ? '#059669' : sweepP > 0.01 ? '#7C3AED' : '#2563EB';

  const { topPlan, botPlan, stage } = allocateThreeBandStage(
    ctx,
    safe,
    { id: 'rev-top-banner', text: topText, color: topColor },
    { id: 'rev-bot-banner', text: cfg.botBannerText, color: '#1E3A8A' },
  );
  if (topPlan) drawBannerCard(ctx, topPlan, bboxes);
  if (botPlan) drawBannerCard(ctx, botPlan, bboxes);

  // 三栏布局：左高标尺栏 | 中央3D扫掠舞台 | 右半径与角度指示栏
  const sideGap = 6;
  const leftColW = clamp(Math.floor(stage.w * 0.21), 58, 76);
  const rightColW = clamp(Math.floor(stage.w * 0.23), 66, 86);
  const centerColW = Math.max(120, stage.w - leftColW - rightColW - sideGap * 2);
  const centerX = stage.x + leftColW + sideGap;
  const rightX = centerX + centerColW + sideGap;

  // 左侧垂直高卡片 + 旋转轴说明
  const cardH = Math.min(26, Math.floor((stage.h - 6) / 2));
  const leftTopY = Math.round(stage.y + stage.h / 2 - cardH - 3);
  drawInfoChip(
    ctx,
    'rev-axis-chip',
    stage.x,
    leftTopY,
    leftColW,
    cardH,
    cfg.axisLabel,
    hlAxis ? '#DC2626' : '#475569',
    hlAxis ? '#FEF2F2' : '#F8FAFC',
    bboxes,
  );
  drawInfoChip(
    ctx,
    'rev-height-chip',
    stage.x,
    leftTopY + cardH + 6,
    leftColW,
    cardH,
    cfg.heightLabel,
    '#059669',
    '#ECFDF5',
    bboxes,
  );

  // 右侧半径与实时旋转角卡片
  drawInfoChip(
    ctx,
    'rev-radius-chip',
    rightX,
    leftTopY,
    rightColW,
    cardH,
    cfg.radiusLabel,
    hlRadius ? '#EA580C' : '#2563EB',
    hlRadius ? '#FFF7ED' : '#EFF6FF',
    bboxes,
  );
  drawInfoChip(
    ctx,
    'rev-angle-chip',
    rightX,
    leftTopY + cardH + 6,
    rightColW,
    cardH,
    `${sweepDeg}°`,
    sweepP >= 0.995 ? '#059669' : '#7C3AED',
    sweepP >= 0.995 ? '#ECFDF5' : '#F5F3FF',
    bboxes,
  );

  // 中央 3D 扫掠渲染区
  const cx = Math.round(centerX + centerColW / 2);
  const rx = clamp(Math.floor(Math.min((centerColW - 14) / 2, stage.h * 0.40)), 26, 50);
  const ry = clamp(Math.round(rx * 0.24), 7, 13);
  const bodyH = clamp(Math.floor(stage.h - ry * 2 - 30), 38, 84);
  const topY = Math.round(stage.y + ry + 12 + Math.max(0, (stage.h - ry * 2 - 30 - bodyH) / 2));
  const botY = topY + bodyH;

  const projectPoint = (rFrac: number, yVal: number, thetaRad: number): [number, number] => {
    const px = cx + rFrac * rx * Math.cos(thetaRad);
    const py = yVal + rFrac * ry * Math.sin(thetaRad);
    return [px, py];
  };

  ctx.save();

  // 1. 先绘制背面半透扫掠包络 (sin(theta) < 0，位于旋转轴后方)
  const slices = 36;
  if (sweepRad > 0.02) {
    for (let i = 0; i < slices; i++) {
      const a0 = (i / slices) * sweepRad;
      const a1 = ((i + 1) / slices) * sweepRad;
      const aMid = (a0 + a1) / 2;
      if (Math.sin(aMid) >= 0) continue;

      const [bx0, by0] = projectPoint(1, botY, a0);
      const [bx1, by1] = projectPoint(1, botY, a1);

      ctx.beginPath();
      if (cfg.profile === 'rectangle') {
        const [tx0, ty0] = projectPoint(1, topY, a0);
        const [tx1, ty1] = projectPoint(1, topY, a1);
        ctx.moveTo(tx0, ty0);
        ctx.lineTo(tx1, ty1);
        ctx.lineTo(bx1, by1);
        ctx.lineTo(bx0, by0);
      } else {
        ctx.moveTo(cx, topY);
        ctx.lineTo(bx1, by1);
        ctx.lineTo(bx0, by0);
      }
      ctx.closePath();
      const shade = 0.12 + 0.08 * Math.abs(Math.cos(aMid));
      ctx.fillStyle = hlBody
        ? `rgba(124, 58, 237, ${(shade + 0.08).toFixed(2)})`
        : `rgba(56, 189, 248, ${shade.toFixed(2)})`;
      ctx.fill();
    }
  }

  // 2. 绘制初始 0° 轮廓幽灵线（方便对照起点）
  if (sweepP > 0.04) {
    ctx.save();
    ctx.strokeStyle = 'rgba(37, 99, 235, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    if (cfg.profile === 'rectangle') {
      ctx.moveTo(cx, topY);
      ctx.lineTo(cx + rx, topY);
      ctx.lineTo(cx + rx, botY);
      ctx.lineTo(cx, botY);
    } else {
      ctx.moveTo(cx, topY);
      ctx.lineTo(cx + rx, botY);
      ctx.lineTo(cx, botY);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 3. 绘制竖直旋转中心轴 + 顶部环绕箭头
  const axisTop = Math.max(stage.y + 3, topY - ry - 6);
  const axisBot = Math.min(stage.y + stage.h - 3, botY + ry + 6);
  ctx.save();
  ctx.strokeStyle = hlAxis ? '#DC2626' : '#EF4444';
  ctx.lineWidth = hlAxis ? 2.6 : 1.8;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(cx, axisTop);
  ctx.lineTo(cx, axisBot);
  ctx.stroke();
  ctx.setLineDash([]);

  // 顶部小旋转指示环
  const loopRx = 14;
  const loopRy = 4.5;
  const loopY = Math.max(stage.y + 6, topY - ry - 2);
  ctx.strokeStyle = '#7C3AED';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(cx, loopY, loopRx, loopRy, 0, Math.PI * 0.25, Math.PI * 1.85);
  ctx.stroke();
  const arrowTipX = cx + loopRx * Math.cos(Math.PI * 1.85);
  const arrowTipY = loopY + loopRy * Math.sin(Math.PI * 1.85);
  drawArrowhead(ctx, arrowTipX, arrowTipY, Math.PI * 0.4, 5, '#7C3AED');
  ctx.restore();

  // 绘制当前旋转切片（若位于背面 sin < 0 则在前面板之前绘制）
  const drawActiveBlade = () => {
    const [bTipX, bTipY] = projectPoint(1, botY, sweepRad);
    ctx.save();
    ctx.beginPath();
    if (cfg.profile === 'rectangle') {
      const [tTipX, tTipY] = projectPoint(1, topY, sweepRad);
      ctx.moveTo(cx, topY);
      ctx.lineTo(tTipX, tTipY);
      ctx.lineTo(bTipX, bTipY);
      ctx.lineTo(cx, botY);
    } else {
      ctx.moveTo(cx, topY);
      ctx.lineTo(bTipX, bTipY);
      ctx.lineTo(cx, botY);
    }
    ctx.closePath();
    ctx.fillStyle = sweepP >= 0.995 ? 'rgba(37, 99, 235, 0.22)' : 'rgba(37, 99, 235, 0.46)';
    ctx.fill();
    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 2.1;
    ctx.stroke();

    // 底部当前半径高亮线
    ctx.strokeStyle = hlRadius ? '#EA580C' : '#F97316';
    ctx.lineWidth = hlRadius ? 3 : 2.2;
    ctx.beginPath();
    ctx.moveTo(cx, botY);
    ctx.lineTo(bTipX, bTipY);
    ctx.stroke();
    ctx.restore();
  };

  if (Math.sin(sweepRad) < 0) {
    drawActiveBlade();
  }

  // 4. 绘制正面半透扫掠包络 (sin(theta) >= 0) 与上下底面圆弧
  if (sweepRad > 0.02) {
    for (let i = 0; i < slices; i++) {
      const a0 = (i / slices) * sweepRad;
      const a1 = ((i + 1) / slices) * sweepRad;
      const aMid = (a0 + a1) / 2;
      if (Math.sin(aMid) < 0) continue;

      const [bx0, by0] = projectPoint(1, botY, a0);
      const [bx1, by1] = projectPoint(1, botY, a1);

      ctx.beginPath();
      if (cfg.profile === 'rectangle') {
        const [tx0, ty0] = projectPoint(1, topY, a0);
        const [tx1, ty1] = projectPoint(1, topY, a1);
        ctx.moveTo(tx0, ty0);
        ctx.lineTo(tx1, ty1);
        ctx.lineTo(bx1, by1);
        ctx.lineTo(bx0, by0);
      } else {
        ctx.moveTo(cx, topY);
        ctx.lineTo(bx1, by1);
        ctx.lineTo(bx0, by0);
      }
      ctx.closePath();
      const highlightFront = 0.24 + 0.16 * (1 - Math.abs(Math.cos(aMid)));
      ctx.fillStyle = hlBody
        ? `rgba(124, 58, 237, ${(highlightFront + 0.1).toFixed(2)})`
        : `rgba(59, 130, 246, ${highlightFront.toFixed(2)})`;
      ctx.fill();
    }

    // 绘制已扫掠底面扇形填充
    const drawSweptDiskSector = (diskY: number, fillCol: string) => {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cx, diskY);
      const steps = 28;
      for (let k = 0; k <= steps; k++) {
        const ang = (k / steps) * sweepRad;
        const [px, py] = projectPoint(1, diskY, ang);
        ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = fillCol;
      ctx.fill();
      ctx.restore();
    };

    drawSweptDiskSector(botY, 'rgba(249, 115, 22, 0.20)');
    if (cfg.profile === 'rectangle') {
      drawSweptDiskSector(topY, 'rgba(147, 197, 253, 0.34)');
    }

    // 描绘外圈轨迹弧线（前实后虚）
    const frontEnd = Math.min(sweepRad, Math.PI);
    if (frontEnd > 0.02) {
      ctx.strokeStyle = '#0284C7';
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.ellipse(cx, botY, rx, ry, 0, 0, frontEnd);
      ctx.stroke();
      if (cfg.profile === 'rectangle') {
        ctx.beginPath();
        ctx.ellipse(cx, topY, rx, ry, 0, 0, frontEnd);
        ctx.stroke();
      }
    }
    if (sweepRad > Math.PI) {
      ctx.save();
      ctx.strokeStyle = '#0284C7';
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.ellipse(cx, botY, rx, ry, 0, Math.PI, sweepRad);
      ctx.stroke();
      if (cfg.profile === 'rectangle') {
        ctx.setLineDash([]);
        ctx.lineWidth = 1.9;
        ctx.beginPath();
        ctx.ellipse(cx, topY, rx, ry, 0, Math.PI, sweepRad);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  if (Math.sin(sweepRad) >= 0) {
    drawActiveBlade();
  }

  // 5. 当旋转跨越 180° 后补齐左外侧轮廓母线，闭合成完整立体
  if (sweepRad >= Math.PI) {
    ctx.save();
    ctx.globalAlpha = clamp01(0.45 + 0.55 * closeP);
    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    if (cfg.profile === 'rectangle') {
      ctx.moveTo(cx - rx, topY);
      ctx.lineTo(cx - rx, botY);
      ctx.moveTo(cx + rx, topY);
      ctx.lineTo(cx + rx, botY);
    } else {
      ctx.moveTo(cx, topY);
      ctx.lineTo(cx - rx, botY);
      ctx.moveTo(cx, topY);
      ctx.lineTo(cx + rx, botY);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 尺寸文字标在图形近旁空白处 (>=12px，严格不越出 centerCol)
  setSafeFont(ctx, 700, 12);
  ctx.fillStyle = '#047857';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(`h=${cfg.heightValue}`, cx - 4, (topY + botY) / 2);

  ctx.fillStyle = '#C2410C';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(`r=${cfg.radiusValue}`, cx + Math.round(rx * 0.5), Math.min(stage.y + stage.h - 14, botY + ry + 2));

  ctx.restore();

  bboxes.push({
    id: 'rev-solid-3d-stage',
    role: 'graphic',
    x: centerX,
    y: stage.y,
    w: centerColW,
    h: stage.h,
  });

  return bboxes;
}

// ============================================================================
// 37. ray_sight_occlusion_2d : 视线盲区射线与光影投影（2 子模式）
// ============================================================================

export interface SightOcclusionConfig {
  angleStartDeg: number;
  angleEndDeg: number;
  observerLabel: string;
  occluderLabel: string;
  targetLabel: string;
  blindZoneLabel: string;
  initialPrompt: string;
  movingPrompt: (angleDeg: number) => string;
  finalPrompt: (angleDeg: number) => string;
  bottomRuleText: string;
}

export function renderSightOcclusionRays(env: RenderEnv, cfg: SightOcclusionConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const moveP = easeInOutCubic(prog(tSec, 0.8, 4.7));
  const hlRay = isHighlighted(env, 'ray');
  const hlBlind = isHighlighted(env, 'blind');

  // 计算几何布局与物理仰角（由 $sol 起止角度精确反算坐标，保证画布度数与算式 100% 一致）
  const { topPlan, botPlan, stage } = allocateThreeBandStage(
    ctx,
    safe,
    { id: 'sight-top-banner', text: cfg.initialPrompt, color: '#2563EB' },
    { id: 'sight-bot-banner', text: cfg.bottomRuleText, color: '#7C3AED' },
  );

  const groundY = Math.round(stage.y + stage.h - 22);
  const labelRowY = groundY + 4;
  const optH = Math.max(44, groundY - (stage.y + 6));

  const targetW = clamp(Math.round(stage.w * 0.12), 28, 42);
  const targetX = stage.x + stage.w - 10 - targetW;
  const occluderW = 8;
  const occluderX = Math.round(stage.x + stage.w * 0.62);
  const occluderPeakX = occluderX + occluderW / 2;

  const d2 = Math.max(36, targetX - occluderPeakX);
  const alpha0Rad = (clamp(cfg.angleStartDeg, 5, 40) * Math.PI) / 180;
  const alpha1Rad = (clamp(cfg.angleEndDeg, cfg.angleStartDeg + 2, 60) * Math.PI) / 180;

  // 使目标体高度与 d2 保持标准比例，保证跨宽高比下 14°->31° 均精准命中目标立面
  const targetH = clamp(Math.round(d2 * 1.15), 64, Math.round(optH * 0.94));
  const eyeH = Math.max(6, Math.round(targetH * 0.08));
  const maxDeltaLeft = (occluderPeakX - (stage.x + 22)) * Math.tan(alpha0Rad);
  const maxDeltaHit = Math.max(10, targetH * 0.92 - eyeH - d2 * Math.tan(alpha1Rad));
  const deltaH = clamp(Math.round(targetH * 0.26), 10, Math.min(maxDeltaLeft, maxDeltaHit));
  const occluderH = eyeH + deltaH;
  const occluderPeakY = groundY - occluderH;

  const d1Start = deltaH / Math.tan(alpha0Rad);
  const d1End = deltaH / Math.tan(alpha1Rad);

  const obsStartX = occluderPeakX - d1Start;
  const obsEndX = occluderPeakX - d1End;
  const obsX = lerp(obsStartX, obsEndX, moveP);
  const eyeY = groundY - eyeH;

  const slope = deltaH / Math.max(6, occluderPeakX - obsX);
  const angleDeg = Math.round((Math.atan(slope) * 180) / Math.PI);
  const hitH = clamp(eyeH + slope * (targetX - obsX), occluderH, targetH);
  const hitY = groundY - hitH;

  const dynTopText =
    moveP <= 0.02
      ? cfg.initialPrompt
      : moveP < 0.98
        ? cfg.movingPrompt(angleDeg)
        : cfg.finalPrompt(angleDeg);
  const dynTopColor = moveP >= 0.98 ? '#DC2626' : moveP > 0.02 ? '#EA580C' : '#2563EB';
  if (topPlan) {
    const updatedTop = planBannerCard(
      ctx,
      topPlan.id,
      dynTopText,
      safe.x,
      safe.w,
      safe.y,
      'top',
      dynTopColor,
      undefined,
      safe.h < 180 ? 1 : 2,
    );
    drawBannerCard(ctx, updatedTop, bboxes);
  }
  if (botPlan) drawBannerCard(ctx, botPlan, bboxes);

  ctx.save();

  // 1. 地面基准线
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(stage.x + 6, groundY);
  ctx.lineTo(stage.x + stage.w - 6, groundY);
  ctx.stroke();

  // 2. 目标体（后方高体）：可见上部涂绿 + 遮挡下部留白
  const targetTopY = groundY - targetH;
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(targetX, targetTopY, targetW, targetH);
  ctx.fillStyle = 'rgba(16, 185, 129, 0.32)';
  ctx.fillRect(targetX, targetTopY, targetW, Math.max(0, hitY - targetTopY));
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(targetX, targetTopY, targetW, targetH);

  // 目标体表面窗户网格示意（纯几何等分格）
  const winCols = 2;
  const winRows = 4;
  const cellW = (targetW - 10) / winCols;
  const cellH = (targetH - 14) / winRows;
  for (let r = 0; r < winRows; r++) {
    for (let c = 0; c < winCols; c++) {
      const wx = targetX + 4 + c * (cellW + 2);
      const wy = targetTopY + 5 + r * (cellH + 2);
      const inBlind = wy + cellH / 2 > hitY;
      ctx.fillStyle = inBlind ? '#94A3B8' : '#34D399';
      ctx.fillRect(wx, wy, cellW, Math.max(4, cellH - 1));
    }
  }

  // 3. 阴影盲区多边形 + 斜向条纹填充
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(occluderPeakX, occluderPeakY);
  ctx.lineTo(targetX, hitY);
  ctx.lineTo(targetX, groundY);
  ctx.lineTo(occluderPeakX, groundY);
  ctx.closePath();
  ctx.fillStyle = hlBlind ? 'rgba(124, 58, 237, 0.34)' : 'rgba(51, 65, 85, 0.24)';
  ctx.fill();

  ctx.clip();
  ctx.strokeStyle = hlBlind ? 'rgba(124, 58, 237, 0.50)' : 'rgba(51, 65, 85, 0.28)';
  ctx.lineWidth = 1.2;
  for (let hx = occluderPeakX - targetH; hx < targetX + targetH; hx += 9) {
    ctx.beginPath();
    ctx.moveTo(hx, groundY);
    ctx.lineTo(hx + targetH, groundY - targetH);
    ctx.stroke();
  }
  ctx.restore();

  // 4. 初始远距虚线基准射线（对照仰角变陡）
  if (moveP > 0.08) {
    const startSlope = (occluderH - eyeH) / Math.max(12, occluderPeakX - obsStartX);
    const startHitY = groundY - clamp(eyeH + startSlope * (targetX - obsStartX), occluderH, targetH);
    ctx.save();
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
    ctx.lineWidth = 1.3;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(obsStartX, eyeY);
    ctx.lineTo(targetX, startHitY);
    ctx.stroke();
    ctx.restore();
  }

  // 5. 中间遮挡物
  ctx.fillStyle = '#D97706';
  roundRectPath(ctx, occluderX, occluderPeakY, occluderW, occluderH, 2);
  ctx.fill();
  ctx.strokeStyle = '#92400E';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 6. 当前观察点与视线主射线
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1.1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(obsX, eyeY);
  ctx.lineTo(occluderPeakX, eyeY);
  ctx.stroke();
  ctx.setLineDash([]);

  // 仰角弧线
  const alphaRad = Math.atan(slope);
  ctx.strokeStyle = '#EA580C';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(obsX, eyeY, 14, -alphaRad, 0);
  ctx.stroke();

  // 主视线射线
  ctx.strokeStyle = hlRay ? '#DC2626' : '#EA580C';
  ctx.lineWidth = hlRay ? 3 : 2.2;
  ctx.beginPath();
  ctx.moveTo(obsX, eyeY);
  ctx.lineTo(targetX, hitY);
  ctx.stroke();
  drawArrowhead(ctx, targetX, hitY, -alphaRad, 6, hlRay ? '#DC2626' : '#EA580C');

  // 观察点几何标识
  ctx.beginPath();
  ctx.arc(obsX, eyeY, 5, 0, Math.PI * 2);
  ctx.fillStyle = '#2563EB';
  ctx.fill();
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(obsX, eyeY + 5);
  ctx.lineTo(obsX, groundY);
  ctx.stroke();

  // 盲区与角度标注 (>=12px)
  setSafeFont(ctx, 700, 12);
  ctx.fillStyle = '#334155';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const blindMidX = (occluderPeakX + targetX) / 2;
  const blindMidY = (groundY + Math.max(occluderPeakY, (occluderPeakY + hitY) / 2)) / 2;
  ctx.fillText(cfg.blindZoneLabel, blindMidX, Math.min(groundY - 10, blindMidY));

  ctx.fillStyle = '#C2410C';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`${angleDeg}°`, obsX - 8, eyeY - 4);

  // 底部地面标注（严格分离不重合）
  ctx.fillStyle = '#1E3A8A';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(cfg.observerLabel, clamp(obsX, stage.x + 24, occluderPeakX - 38), labelRowY);

  ctx.fillStyle = '#92400E';
  ctx.fillText(cfg.occluderLabel, occluderPeakX, labelRowY);

  ctx.fillStyle = '#0F172A';
  ctx.fillText(cfg.targetLabel, targetX + targetW / 2, labelRowY);

  ctx.restore();

  bboxes.push({
    id: 'sight-occlusion-stage',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: stage.h,
  });

  return bboxes;
}

export interface PointLightShadowConfig {
  sourceHeight: number;
  rodHeight: number;
  rodStartDist: number;
  rodEndDist: number;
  shadowStartLen: number;
  shadowEndLen: number;
  lightLabel: string;
  rodLabel: string;
  shadowLabel: string;
  unitLabel: string;
  initialPrompt: string;
  movingPrompt: (shadowVal: string) => string;
  finalPrompt: (shadowVal: string) => string;
  bottomRuleText: string;
}

export function renderPointLightShadow(env: RenderEnv, cfg: PointLightShadowConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const walkP = easeInOutCubic(prog(tSec, 0.8, 4.9));
  const hlShadow = isHighlighted(env, 'shadow');
  const hlRay = isHighlighted(env, 'ray');

  const { topPlan, botPlan, stage } = allocateThreeBandStage(
    ctx,
    safe,
    { id: 'light-top-banner', text: cfg.initialPrompt, color: '#2563EB' },
    { id: 'light-bot-banner', text: cfg.bottomRuleText, color: '#059669' },
  );

  const groundY = Math.round(stage.y + stage.h - 22);
  const labelRowY = groundY + 4;
  const optH = Math.max(44, groundY - (stage.y + 8));

  const lightX = stage.x + 24;
  const lightH = Math.round(optH * 0.88);
  const lightY = groundY - lightH;
  const heightRatio = clamp(cfg.rodHeight / Math.max(1, cfg.sourceHeight), 0.2, 0.45);
  const rodH = Math.round(lightH * heightRatio);

  // 严格按 $sol.entities 起止距比例缩放 dStart -> dEnd，保证影长倍比 1.0 -> 3.0 绝对精确
  const ratio = rodH / Math.max(1, lightH - rodH);
  const distRatio = cfg.rodEndDist / Math.max(0.1, cfg.rodStartDist);
  const maxAllowedEnd = (stage.x + stage.w - 14 - lightX) / (1 + ratio);
  const dStart = Math.min(Math.round(stage.w * 0.15), maxAllowedEnd / Math.max(1, distRatio));
  const dEnd = dStart * distRatio;
  const dist = lerp(dStart, dEnd, walkP);
  const rodX = lightX + dist;
  const rodTopY = groundY - rodH;
  const shadowLenPx = dist * ratio;
  const shadowTipX = rodX + shadowLenPx;

  const curShadowLen = lerp(cfg.shadowStartLen, cfg.shadowEndLen, walkP);
  const relShadowVal = (shadowLenPx / Math.max(0.0001, dStart * ratio)).toFixed(1);
  const curShadowStr = curShadowLen.toFixed(1);
  const dynText =
    walkP <= 0.02
      ? cfg.initialPrompt
      : walkP < 0.98
        ? cfg.movingPrompt(relShadowVal)
        : cfg.finalPrompt(relShadowVal);
  const dynCol = walkP >= 0.98 ? '#059669' : walkP > 0.02 ? '#EA580C' : '#2563EB';
  if (topPlan) {
    drawBannerCard(
      ctx,
      planBannerCard(ctx, topPlan.id, dynText, safe.x, safe.w, safe.y, 'top', dynCol, undefined, safe.h < 180 ? 1 : 2),
      bboxes,
    );
  }
  if (botPlan) drawBannerCard(ctx, botPlan, bboxes);

  ctx.save();

  // 1. 地面基准线
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(stage.x + 6, groundY);
  ctx.lineTo(stage.x + stage.w - 6, groundY);
  ctx.stroke();

  // 2. 初始近距幽灵参照杆与短影
  if (walkP > 0.08) {
    const initRodX = lightX + dStart;
    const initTipX = initRodX + dStart * ratio;
    ctx.save();
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
    ctx.lineWidth = 1.3;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(initRodX, groundY);
    ctx.lineTo(initRodX, groundY - rodH);
    ctx.moveTo(lightX, lightY);
    ctx.lineTo(initTipX, groundY);
    ctx.stroke();

    ctx.lineWidth = 4;
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.beginPath();
    ctx.moveTo(initRodX, groundY);
    ctx.lineTo(initTipX, groundY);
    ctx.stroke();
    ctx.restore();
  }

  // 3. 顶部固定光源立柱与辐射光晕
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(lightX, groundY);
  ctx.lineTo(lightX, lightY);
  ctx.stroke();

  // 半透光锥扇区
  ctx.beginPath();
  ctx.moveTo(lightX, lightY);
  ctx.lineTo(shadowTipX, groundY);
  ctx.lineTo(rodX, groundY);
  ctx.closePath();
  ctx.fillStyle = 'rgba(250, 204, 21, 0.14)';
  ctx.fill();

  // 过杆顶连接光源与影子末端的射线
  ctx.strokeStyle = hlRay ? '#DC2626' : '#D97706';
  ctx.lineWidth = hlRay ? 2.8 : 2.0;
  ctx.beginPath();
  ctx.moveTo(lightX, lightY);
  ctx.lineTo(shadowTipX, groundY);
  ctx.stroke();
  const rayAngle = Math.atan2(groundY - lightY, shadowTipX - lightX);
  drawArrowhead(ctx, shadowTipX, groundY, rayAngle, 6, hlRay ? '#DC2626' : '#D97706');

  // 光源光晕节点
  ctx.beginPath();
  ctx.arc(lightX, lightY, 10, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(251, 191, 36, 0.30)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(lightX, lightY, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = '#F59E0B';
  ctx.fill();
  ctx.strokeStyle = '#92400E';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 4. 下方移动竖杆
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.moveTo(rodX, groundY);
  ctx.lineTo(rodX, rodTopY);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(rodX, rodTopY, 3.5, 0, Math.PI * 2);
  ctx.fillStyle = '#2563EB';
  ctx.fill();

  // 5. 地面影子粗线段
  ctx.strokeStyle = hlShadow ? '#7C3AED' : '#0F172A';
  ctx.lineWidth = hlShadow ? 6 : 5;
  ctx.beginPath();
  ctx.moveTo(rodX, groundY);
  ctx.lineTo(shadowTipX, groundY);
  ctx.stroke();

  // 右上角留白区展示实时影长与倍比（严格位于光线斜率上方安全净空）
  const badgeW = 128;
  const badgeH = 26;
  const badgeX = stage.x + stage.w - badgeW - 4;
  const badgeY = stage.y + 2;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 6);
  ctx.fill();
  ctx.strokeStyle = hlShadow ? '#7C3AED' : '#059669';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = hlShadow ? '#7C3AED' : '#047857';
  setSafeFont(ctx, 700, 12);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    `影长 ${curShadowStr} (${relShadowVal}${cfg.unitLabel})`,
    badgeX + badgeW / 2,
    badgeY + badgeH / 2 + 0.5,
  );

  // 底部地面标注（严格分隔）
  ctx.fillStyle = '#92400E';
  setSafeFont(ctx, 700, 12);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(cfg.lightLabel, lightX + 8, labelRowY);

  ctx.fillStyle = '#1D4ED8';
  ctx.fillText(cfg.rodLabel, rodX, labelRowY);

  ctx.fillStyle = '#0F172A';
  ctx.fillText(cfg.shadowLabel, Math.max(rodX + 34, (rodX + shadowTipX) / 2), labelRowY);

  ctx.restore();

  bboxes.push({
    id: 'light-shadow-stage',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: stage.h,
  });

  return bboxes;
}

// ============================================================================
// 38. fraction_cross_and_make10 : 分数乘法交叉网格 & 凑十法分枝十格阵
// ============================================================================

export interface FractionCrossGridConfig {
  numA: number;
  denA: number;
  numB: number;
  denB: number;
  simplifiedText: string;
  colFractionLabel: string;
  rowFractionLabel: string;
  overlapPendingLabel: string;
  overlapResolvedLabel: string;
  topBannerInitial: string;
  topBannerCols: string;
  topBannerRows: string;
  topBannerCross: string;
  botBannerText: string;
}

export function renderFractionMulGrid(env: RenderEnv, cfg: FractionCrossGridConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const colP = easeOutCubic(prog(tSec, 0.5, 1.8));
  const rowP = easeOutCubic(prog(tSec, 2.0, 3.4));
  const crossP = easeOutCubic(prog(tSec, 3.6, 5.1));

  const hlCols = isHighlighted(env, 'cols');
  const hlRows = isHighlighted(env, 'rows');
  const hlCross = isHighlighted(env, 'cross');

  const topText =
    crossP > 0.05
      ? cfg.topBannerCross
      : rowP > 0.05
        ? cfg.topBannerRows
        : colP > 0.05
          ? cfg.topBannerCols
          : cfg.topBannerInitial;
  const topColor = crossP > 0.05 ? '#7C3AED' : rowP > 0.05 ? '#EA580C' : '#2563EB';

  const { topPlan, botPlan, stage } = allocateThreeBandStage(
    ctx,
    safe,
    { id: 'frac-top-banner', text: topText, color: topColor },
    { id: 'frac-bot-banner', text: cfg.botBannerText, color: '#059669' },
  );
  if (topPlan) drawBannerCard(ctx, topPlan, bboxes);
  if (botPlan) drawBannerCard(ctx, botPlan, bboxes);

  // 三列安全分区：左侧行分数卡 | 中央单位正方形格子阵 | 右侧图例结果栈
  const gap = 8;
  const leftW = 54;
  const sqSize = clamp(Math.floor(Math.min(stage.h - 24, stage.w * 0.34)), 64, 114);
  const centerW = sqSize + 12;
  const rightW = Math.max(92, stage.w - leftW - centerW - gap * 2);

  const leftX = stage.x;
  const centerX = leftX + leftW + gap;
  const rightX = centerX + centerW + gap;

  const sqX = Math.round(centerX + (centerW - sqSize) / 2);
  const sqY = Math.round(stage.y + 20 + (stage.h - 20 - sqSize) / 2);

  // 左侧行分数卡片（随横分激活亮起）
  const rowFracH = Math.max(24, Math.round((sqSize * cfg.numB) / cfg.denB));
  drawInfoChip(
    ctx,
    'frac-row-chip',
    leftX,
    Math.round(sqY + rowFracH / 2 - 12),
    leftW,
    24,
    cfg.rowFractionLabel,
    rowP > 0.05 || hlRows ? '#EA580C' : '#64748B',
    rowP > 0.05 || hlRows ? '#FFF7ED' : '#F8FAFC',
    bboxes,
  );

  // 右侧三张紧凑图例卡（列分数、行分数、双交集与化简结果）
  const chipGap = 5;
  const chipH = clamp(Math.floor((stage.h - chipGap * 2) / 3), 22, 32);
  const rightStartY = Math.round(stage.y + (stage.h - (chipH * 3 + chipGap * 2)) / 2);
  drawInfoChip(
    ctx,
    'frac-legend-cols',
    rightX,
    rightStartY,
    rightW,
    chipH,
    `蓝列 ${cfg.colFractionLabel}`,
    '#2563EB',
    '#EFF6FF',
    bboxes,
  );
  drawInfoChip(
    ctx,
    'frac-legend-rows',
    rightX,
    rightStartY + chipH + chipGap,
    rightW,
    chipH,
    `橙纹 ${cfg.rowFractionLabel}`,
    '#EA580C',
    '#FFF7ED',
    bboxes,
  );
  drawInfoChip(
    ctx,
    'frac-legend-cross',
    rightX,
    rightStartY + (chipH + chipGap) * 2,
    rightW,
    chipH,
    crossP >= 0.4 ? cfg.overlapResolvedLabel : cfg.overlapPendingLabel,
    crossP >= 0.4 || hlCross ? '#7C3AED' : '#64748B',
    crossP >= 0.4 || hlCross ? '#F5F3FF' : '#F8FAFC',
    bboxes,
  );

  // 中央交叉方格主体
  ctx.save();
  const colW = sqSize / cfg.denA;
  const rowH = sqSize / cfg.denB;

  // 顶部列分数标注（>=12px）
  setSafeFont(ctx, 700, 12);
  ctx.fillStyle = colP > 0.05 || hlCols ? '#1D4ED8' : '#64748B';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(cfg.colFractionLabel, sqX + (colW * cfg.numA) / 2, sqY - 3);

  // 正方形底色
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(sqX, sqY, sqSize, sqSize);

  // 1. 竖分涂蓝 (前 numA 列)
  if (colP > 0.01) {
    ctx.fillStyle = hlCols ? 'rgba(37, 99, 235, 0.42)' : 'rgba(59, 130, 246, 0.28)';
    ctx.fillRect(sqX, sqY, colW * cfg.numA * colP, sqSize);
  }

  // 2. 横分叠涂橙色斜纹 (前 numB 行)
  if (rowP > 0.01) {
    const shadeH = rowH * cfg.numB * rowP;
    ctx.save();
    ctx.beginPath();
    ctx.rect(sqX, sqY, sqSize, shadeH);
    ctx.clip();

    ctx.fillStyle = hlRows ? 'rgba(249, 115, 22, 0.28)' : 'rgba(251, 146, 60, 0.16)';
    ctx.fillRect(sqX, sqY, sqSize, shadeH);

    ctx.strokeStyle = hlRows ? '#C2410C' : '#EA580C';
    ctx.lineWidth = 1.6;
    const step = 8;
    for (let sx = sqX - sqSize; sx < sqX + sqSize * 2; sx += step) {
      ctx.beginPath();
      ctx.moveTo(sx, sqY + shadeH);
      ctx.lineTo(sx + shadeH, sqY);
      ctx.stroke();
    }
    ctx.restore();
  }

  // 3. 双重交集区域高亮框与 6/20 徽标
  const interW = colW * cfg.numA;
  const interH = rowH * cfg.numB;
  if (crossP > 0.05 || hlCross) {
    const p = hlCross ? 1 : crossP;
    ctx.save();
    ctx.fillStyle = `rgba(124, 58, 237, ${(0.22 * p).toFixed(2)})`;
    ctx.fillRect(sqX, sqY, interW, interH);
    ctx.strokeStyle = '#7C3AED';
    ctx.lineWidth = 2.6;
    ctx.strokeRect(sqX + 1, sqY + 1, interW - 2, interH - 2);

    // 交集中心白色胶囊标签 (>=12px)
    const pillW = Math.min(interW - 4, 48);
    const pillH = 20;
    const pillX = sqX + (interW - pillW) / 2;
    const pillY = sqY + (interH - pillH) / 2;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    roundRectPath(ctx, pillX, pillY, pillW, pillH, 5);
    ctx.fill();
    ctx.strokeStyle = '#7C3AED';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = '#5B21B6';
    setSafeFont(ctx, 700, 12);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${cfg.numA * cfg.numB}/${cfg.denA * cfg.denB}`, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
    ctx.restore();
  }

  // 4. 网格分割线与外框
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.1;
  for (let c = 1; c < cfg.denA; c++) {
    const gx = Math.round(sqX + c * colW);
    ctx.beginPath();
    ctx.moveTo(gx, sqY);
    ctx.lineTo(gx, sqY + sqSize * clamp01(colP * 1.4));
    ctx.stroke();
  }
  if (rowP > 0.02) {
    for (let r = 1; r < cfg.denB; r++) {
      const gy = Math.round(sqY + r * rowH);
      ctx.beginPath();
      ctx.moveTo(sqX, gy);
      ctx.lineTo(sqX + sqSize * clamp01(rowP * 1.4), gy);
      ctx.stroke();
    }
  }
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 1.8;
  ctx.strokeRect(sqX, sqY, sqSize, sqSize);
  ctx.restore();

  bboxes.push({
    id: 'frac-grid-center-stage',
    role: 'graphic',
    x: centerX,
    y: stage.y,
    w: centerW,
    h: stage.h,
  });

  return bboxes;
}

export interface MakeTenSplitConfig {
  augend: number;
  addend: number;
  splitNear: number;
  splitRest: number;
  tenTarget: number;
  sumTotal: number;
  topBannerInitial: string;
  topBannerSplit: string;
  topBannerMakeTen: string;
  topBannerDone: string;
  botBannerText: string;
}

export function renderMakeTenAdd(env: RenderEnv, cfg: MakeTenSplitConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const splitP = easeOutCubic(prog(tSec, 0.7, 1.9));
  const arcP = easeInOutCubic(prog(tSec, 2.0, 3.6));
  const mergeP = easeOutCubic(prog(tSec, 3.8, 5.1));

  const hlTen = isHighlighted(env, 'ten');
  const hlRest = isHighlighted(env, 'rest');

  const topText =
    mergeP > 0.05
      ? cfg.topBannerDone
      : arcP > 0.05
        ? cfg.topBannerMakeTen
        : splitP > 0.05
          ? cfg.topBannerSplit
          : cfg.topBannerInitial;
  const topColor = mergeP > 0.05 ? '#059669' : arcP > 0.05 ? '#EA580C' : '#2563EB';

  const { topPlan, botPlan, stage } = allocateThreeBandStage(
    ctx,
    safe,
    { id: 'make10-top-banner', text: topText, color: topColor },
    { id: 'make10-bot-banner', text: cfg.botBannerText, color: '#1E3A8A' },
  );
  if (topPlan) drawBannerCard(ctx, topPlan, bboxes);
  if (botPlan) drawBannerCard(ctx, botPlan, bboxes);

  const gap = 8;
  const leftW = Math.round((stage.w - gap) * 0.53);
  const rightW = stage.w - gap - leftW;
  const leftX = stage.x;
  const rightX = leftX + leftW + gap;

  // ------------------------------------------------------------------------
  // 左面板：算式拆枝凑十图 (9 + 6 -> 6 拆 [1] 和 [5]，弯弧 9+1 -> [10]，再合 [5] -> 15)
  // ------------------------------------------------------------------------
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  roundRectPath(ctx, leftX, stage.y, leftW, stage.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const row1Y = stage.y + Math.round(stage.h * 0.14);
  const row2Y = stage.y + Math.round(stage.h * 0.50);
  const row3Y = stage.y + Math.round(stage.h * 0.82);

  const x9 = leftX + Math.round(leftW * 0.22);
  const xPlus = leftX + Math.round(leftW * 0.36);
  const x6 = leftX + Math.round(leftW * 0.50);
  const xEq = leftX + Math.round(leftW * 0.65);
  const xRes = leftX + Math.round(leftW * 0.82);

  const drawNumBadge = (
    cx: number,
    cy: number,
    bw: number,
    bh: number,
    label: string,
    fg: string,
    bg: string,
    border: string,
    alpha = 1,
  ) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = bg;
    roundRectPath(ctx, cx - bw / 2, cy - bh / 2, bw, bh, 6);
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = fg;
    setSafeFont(ctx, 700, 12);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, cy + 0.5);
    ctx.restore();
  };

  // 首行：9 + 6 = ? / 15
  drawNumBadge(x9, row1Y, 26, 22, `${cfg.augend}`, '#1D4ED8', '#EFF6FF', '#2563EB');
  ctx.fillStyle = '#334155';
  setSafeFont(ctx, 700, 13);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('+', xPlus, row1Y + 0.5);
  drawNumBadge(x6, row1Y, 26, 22, `${cfg.addend}`, '#0F172A', '#F8FAFC', '#64748B');
  ctx.fillText('=', xEq, row1Y + 0.5);
  drawNumBadge(
    xRes,
    row1Y,
    30,
    22,
    mergeP >= 0.75 ? `${cfg.sumTotal}` : '?',
    mergeP >= 0.75 ? '#047857' : '#64748B',
    mergeP >= 0.75 ? '#ECFDF5' : '#F8FAFC',
    mergeP >= 0.75 ? '#059669' : '#94A3B8',
  );

  // 拆数分枝：6 拆出 [1] 和 [5]
  const xSplit1 = leftX + Math.round(leftW * 0.38);
  const xSplit5 = leftX + Math.round(leftW * 0.64);
  if (splitP > 0.02) {
    ctx.save();
    ctx.strokeStyle = '#EA580C';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(x6 - 4, row1Y + 11);
    ctx.lineTo(lerp(x6 - 4, xSplit1, splitP), lerp(row1Y + 11, row2Y - 11, splitP));
    ctx.stroke();

    ctx.strokeStyle = '#059669';
    ctx.beginPath();
    ctx.moveTo(x6 + 4, row1Y + 11);
    ctx.lineTo(lerp(x6 + 4, xSplit5, splitP), lerp(row1Y + 11, row2Y - 11, splitP));
    ctx.stroke();
    ctx.restore();

    drawNumBadge(
      xSplit1,
      row2Y,
      24,
      21,
      `${cfg.splitNear}`,
      '#C2410C',
      '#FFF7ED',
      hlTen ? '#DC2626' : '#EA580C',
      splitP,
    );
    drawNumBadge(
      xSplit5,
      row2Y,
      24,
      21,
      `${cfg.splitRest}`,
      '#047857',
      '#ECFDF5',
      hlRest ? '#059669' : '#10B981',
      splitP,
    );
  }

  // 弯弧凑十：9 与 1 弯弧相连汇聚到 [10]
  const xTenNode = leftX + Math.round(leftW * 0.30);
  if (arcP > 0.02) {
    ctx.save();
    ctx.strokeStyle = hlTen ? '#DC2626' : '#7C3AED';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(x9, row1Y + 11);
    ctx.quadraticCurveTo(x9, row3Y - 6, xTenNode, row3Y - 11);
    ctx.moveTo(xSplit1, row2Y + 11);
    ctx.quadraticCurveTo(xSplit1, row3Y - 6, xTenNode, row3Y - 11);
    ctx.stroke();
    ctx.restore();

    drawNumBadge(
      xTenNode,
      row3Y,
      30,
      22,
      `${cfg.tenTarget}`,
      '#5B21B6',
      '#F5F3FF',
      '#7C3AED',
      clamp01(arcP * 1.4),
    );
  }

  // 10 再合 5 得 15
  if (mergeP > 0.05) {
    const xSumNode = leftX + Math.round(leftW * 0.78);
    ctx.save();
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(xTenNode + 15, row3Y);
    ctx.lineTo(lerp(xTenNode + 15, xSumNode - 16, mergeP), row3Y);
    ctx.moveTo(xSplit5, row2Y + 11);
    ctx.lineTo(xSplit5, lerp(row2Y + 11, row3Y, mergeP));
    ctx.stroke();
    ctx.restore();

    drawNumBadge(
      xSumNode,
      row3Y,
      32,
      22,
      `${cfg.sumTotal}`,
      '#047857',
      '#ECFDF5',
      '#059669',
      mergeP,
    );
  }
  ctx.restore();

  bboxes.push({
    id: 'make10-bond-panel',
    role: 'graphic',
    x: leftX,
    y: stage.y,
    w: leftW,
    h: stage.h,
  });

  // ------------------------------------------------------------------------
  // 右面板：十格阵 (9 蓝珠 + 飞入 1 橙珠满盒) + 散置 5 珠
  // ------------------------------------------------------------------------
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  roundRectPath(ctx, rightX, stage.y, rightW, stage.h, 8);
  ctx.fill();
  ctx.strokeStyle = arcP >= 0.95 ? '#7C3AED' : '#E2E8F0';
  ctx.lineWidth = arcP >= 0.95 ? 1.8 : 1.2;
  ctx.stroke();

  setSafeFont(ctx, 700, 12);
  ctx.fillStyle = arcP >= 0.95 ? '#5B21B6' : '#334155';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(arcP >= 0.95 ? '十格阵满 10' : '十格阵 (缺1满十)', rightX + rightW / 2, stage.y + 4);

  const cellS = clamp(Math.floor(Math.min((rightW - 18) / 5, (stage.h - 58) / 2)), 15, 24);
  const gridW = cellS * 5;
  const gridH = cellS * 2;
  const gridX = Math.round(rightX + (rightW - gridW) / 2);
  const gridY = stage.y + 21;

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(gridX, gridY, gridW, gridH);
  ctx.strokeStyle = arcP >= 0.95 ? '#7C3AED' : '#64748B';
  ctx.lineWidth = arcP >= 0.95 ? 2 : 1.4;
  ctx.strokeRect(gridX, gridY, gridW, gridH);

  for (let c = 1; c < 5; c++) {
    ctx.beginPath();
    ctx.moveTo(gridX + c * cellS, gridY);
    ctx.lineTo(gridX + c * cellS, gridY + gridH);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(gridX, gridY + cellS);
  ctx.lineTo(gridX + gridW, gridY + cellS);
  ctx.stroke();

  const beadR = Math.max(5, Math.floor(cellS * 0.34));
  const drawBead = (bx: number, by: number, col: string, strokeCol: string) => {
    ctx.beginPath();
    ctx.arc(bx, by, beadR, 0, Math.PI * 2);
    ctx.fillStyle = col;
    ctx.fill();
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(bx - beadR * 0.3, by - beadR * 0.3, Math.max(1.2, beadR * 0.24), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.fill();
  };

  // 先绘 9 颗蓝珠
  for (let i = 0; i < cfg.augend && i < 10; i++) {
    const r = Math.floor(i / 5);
    const c = i % 5;
    drawBead(gridX + c * cellS + cellS / 2, gridY + r * cellS + cellS / 2, '#3B82F6', '#1D4ED8');
  }

  // 第 10 格目标位坐标
  const slot10X = gridX + 4 * cellS + cellS / 2;
  const slot10Y = gridY + cellS + cellS / 2;
  ctx.save();
  ctx.setLineDash([2, 2]);
  ctx.strokeStyle = '#EA580C';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(slot10X, slot10Y, beadR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // 下方 6 颗橙/绿散珠槽
  const trayY = Math.round((gridY + gridH + (stage.y + stage.h - 18)) / 2);
  const trayGap = clamp(Math.floor((rightW - 20) / cfg.addend), beadR * 2 + 2, 20);
  const trayStartX = Math.round(rightX + (rightW - (cfg.addend - 1) * trayGap) / 2);

  // 1 颗待移入橙珠沿抛物线飞入第 10 格
  const flyStartX = trayStartX;
  const flyStartY = trayY;
  const curFlyX = lerp(flyStartX, slot10X, arcP);
  const curFlyY = lerp(flyStartY, slot10Y, arcP) - Math.sin(arcP * Math.PI) * 14;
  drawBead(curFlyX, curFlyY, '#F97316', '#C2410C');

  // 其余 5 颗珠稳居下方
  for (let j = 1; j < cfg.addend; j++) {
    const bx = trayStartX + j * trayGap;
    drawBead(bx, trayY, mergeP > 0.2 ? '#10B981' : '#FB923C', mergeP > 0.2 ? '#047857' : '#C2410C');
  }

  // 底部计数摘要
  setSafeFont(ctx, 700, 12);
  ctx.fillStyle = mergeP > 0.4 ? '#047857' : '#475569';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(
    mergeP > 0.4 ? `${cfg.tenTarget}+${cfg.splitRest}=${cfg.sumTotal}` : `框内${cfg.augend} · 外${cfg.addend}`,
    rightX + rightW / 2,
    stage.y + stage.h - 4,
  );
  ctx.restore();

  bboxes.push({
    id: 'make10-tenframe-panel',
    role: 'graphic',
    x: rightX,
    y: stage.y,
    w: rightW,
    h: stage.h,
  });

  return bboxes;
}

// ============================================================================
// 39. thermometer_and_set_square : 正负温度计跨零温差 & 标准三角尺拼角
// ============================================================================

export interface SignedThermometerConfig {
  minScale: number;
  maxScale: number;
  highTemp: number;
  lowTemp: number;
  diffTemp: number;
  topBannerInitial: string;
  topBannerSpan: string;
}

export function renderSignedThermometer(env: RenderEnv, cfg: SignedThermometerConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const fillP = easeOutCubic(prog(tSec, 0.7, 3.0));
  const spanP = easeInOutCubic(prog(tSec, 3.2, 5.2));

  const hlZero = isHighlighted(env, 'zero');
  const hlSpan = isHighlighted(env, 'span');

  const { topPlan, stage } = allocateThreeBandStage(
    ctx,
    safe,
    {
      id: 'thermo-top-banner',
      text: spanP > 0.25 ? cfg.topBannerSpan : cfg.topBannerInitial,
      color: spanP > 0.25 ? '#7C3AED' : '#DC2626',
    },
    null,
  );
  if (topPlan) drawBannerCard(ctx, topPlan, bboxes);

  const gap = 8;
  const leftW = Math.round((stage.w - gap) * 0.56);
  const rightW = stage.w - gap - leftW;
  const leftX = stage.x;
  const rightX = leftX + leftW + gap;

  // 温度刻度映射函数
  const scaleTopY = stage.y + 12;
  const scaleBotY = stage.y + stage.h - 20;
  const tempToY = (temp: number): number => {
    const ratio = (cfg.maxScale - temp) / Math.max(1, cfg.maxScale - cfg.minScale);
    return scaleTopY + ratio * (scaleBotY - scaleTopY);
  };

  const zeroY = tempToY(0);
  const highCur = lerp(0, cfg.highTemp, fillP);
  const lowCur = lerp(0, cfg.lowTemp, fillP);
  const highY = tempToY(highCur);
  const lowY = tempToY(lowCur);

  // ------------------------------------------------------------------------
  // 左面板：双同步温度计柱 + 中心红色 0℃ 分界基准线
  // ------------------------------------------------------------------------
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  roundRectPath(ctx, leftX, stage.y, leftW, stage.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const rulerX = leftX + Math.round(leftW * 0.50);
  const tubeW = 14;
  const tubeHighX = rulerX - 26 - tubeW / 2;
  const tubeLowX = rulerX + 26 - tubeW / 2;

  // 红色 0℃ 水平分界线贯穿两支温度计
  ctx.save();
  ctx.strokeStyle = hlZero ? '#B91C1C' : '#DC2626';
  ctx.lineWidth = hlZero ? 2.6 : 1.8;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(leftX + 6, zeroY);
  ctx.lineTo(leftX + leftW - 6, zeroY);
  ctx.stroke();
  ctx.restore();

  // 中央标尺竖线与均匀主刻度 (+10, +5, 0, -5, -10) —— 保证垂直间距充足永不叠字
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(rulerX, scaleTopY);
  ctx.lineTo(rulerX, scaleBotY);
  ctx.stroke();

  const tickValues = [
    cfg.maxScale,
    Math.round(cfg.maxScale / 2),
    0,
    Math.round(cfg.minScale / 2),
    cfg.minScale,
  ];
  setSafeFont(ctx, 700, 12);
  ctx.textBaseline = 'middle';
  for (const tv of tickValues) {
    const ty = tempToY(tv);
    ctx.strokeStyle = tv === 0 ? '#DC2626' : '#64748B';
    ctx.lineWidth = tv === 0 ? 1.8 : 1.1;
    ctx.beginPath();
    ctx.moveTo(rulerX - 5, ty);
    ctx.lineTo(rulerX + 5, ty);
    ctx.stroke();

    ctx.fillStyle = tv === 0 ? '#DC2626' : tv > 0 ? '#B91C1C' : '#0369A1';
    ctx.textAlign = 'center';
    const label = tv > 0 ? `+${tv}` : `${tv}`;
    ctx.fillText(label, rulerX, ty);
  }
  // 额外绘制目标温度细刻度横线（不叠加额外刻度文字）
  for (const markV of [cfg.highTemp, cfg.lowTemp]) {
    const my = tempToY(markV);
    ctx.strokeStyle = markV >= 0 ? '#EF4444' : '#0284C7';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(rulerX - 6, my);
    ctx.lineTo(rulerX + 6, my);
    ctx.stroke();
  }

  // 绘制单支温度计（玻璃外壳 + 底泡 + 彩色液柱）
  const drawTube = (tx: number, valY: number, isPositive: boolean) => {
    const bulbCx = tx + tubeW / 2;
    const bulbCy = scaleBotY + 8;

    // 玻璃外壳
    ctx.fillStyle = '#F1F5F9';
    roundRectPath(ctx, tx, scaleTopY - 4, tubeW, scaleBotY - scaleTopY + 8, 7);
    ctx.fill();
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // 底部至 0℃ 基底导液柱
    const colColor = isPositive ? '#EF4444' : '#0284C7';
    const baseStemColor = isPositive ? 'rgba(239, 68, 68, 0.35)' : 'rgba(2, 132, 199, 0.35)';
    ctx.fillStyle = baseStemColor;
    ctx.fillRect(tx + 3, zeroY, tubeW - 6, bulbCy - zeroY);

    // 核心指示区间液柱：零上从 0℃ 升至 +5℃；零下从 0℃ 降至 -8℃ 凸显零下跨度
    ctx.fillStyle = colColor;
    if (isPositive) {
      ctx.fillRect(tx + 3, valY, tubeW - 6, Math.max(1, zeroY - valY));
    } else {
      ctx.fillRect(tx + 3, zeroY, tubeW - 6, Math.max(1, valY - zeroY));
    }

    // 底部球泡
    ctx.beginPath();
    ctx.arc(bulbCx, bulbCy, 9, 0, Math.PI * 2);
    ctx.fillStyle = colColor;
    ctx.fill();
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  };

  drawTube(tubeHighX, highY, true);
  drawTube(tubeLowX, lowY, false);

  // 左右两侧温度直读标识 (>=12px)
  setSafeFont(ctx, 700, 12);
  ctx.fillStyle = '#DC2626';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${cfg.highTemp > 0 ? '+' : ''}${cfg.highTemp}℃`, tubeHighX - 3, tempToY(cfg.highTemp));

  ctx.fillStyle = '#0284C7';
  ctx.textAlign = 'left';
  ctx.fillText(`${cfg.lowTemp}℃`, tubeLowX + tubeW + 3, tempToY(cfg.lowTemp));

  ctx.restore();

  bboxes.push({
    id: 'thermo-tubes-panel',
    role: 'graphic',
    x: leftX,
    y: stage.y,
    w: leftW,
    h: stage.h,
  });

  // ------------------------------------------------------------------------
  // 右面板：双向跨零箭头 + 三段算理卡片
  // ------------------------------------------------------------------------
  const arrowX = rightX + 12;
  const targetHighY = tempToY(cfg.highTemp);
  const targetLowY = tempToY(cfg.lowTemp);
  const curUpY = lerp(zeroY, targetHighY, spanP);
  const curDnY = lerp(zeroY, targetLowY, spanP);

  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  roundRectPath(ctx, rightX, stage.y, rightW, stage.h, 8);
  ctx.fill();
  ctx.strokeStyle = hlSpan ? '#7C3AED' : '#E2E8F0';
  ctx.lineWidth = hlSpan ? 1.8 : 1.2;
  ctx.stroke();

  // 0℃ 延长引导线到右面板双向箭头处
  ctx.strokeStyle = 'rgba(220, 38, 38, 0.55)';
  ctx.lineWidth = 1.2;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(rightX + 2, zeroY);
  ctx.lineTo(arrowX + 8, zeroY);
  ctx.stroke();
  ctx.setLineDash([]);

  // 双向箭头跨零展示温差
  if (spanP > 0.04) {
    ctx.strokeStyle = '#EF4444';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(arrowX, zeroY);
    ctx.lineTo(arrowX, curUpY);
    ctx.stroke();
    drawArrowhead(ctx, arrowX, curUpY, -Math.PI / 2, 5.5, '#EF4444');

    ctx.strokeStyle = '#0284C7';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(arrowX, zeroY);
    ctx.lineTo(arrowX, curDnY);
    ctx.stroke();
    drawArrowhead(ctx, arrowX, curDnY, Math.PI / 2, 5.5, '#0284C7');
  }

  // 右侧三张总结卡片（无重叠）
  const cardX = rightX + 24;
  const cardW = rightW - 28;
  const cGap = 5;
  const cH = clamp(Math.floor((stage.h - 12 - cGap * 2) / 3), 24, 38);
  const cTopY = Math.round(stage.y + (stage.h - (cH * 3 + cGap * 2)) / 2);

  const cards = [
    {
      y: cTopY,
      text: `零上 ${cfg.highTemp}℃`,
      fg: '#DC2626',
      bg: '#FEF2F2',
    },
    {
      y: cTopY + cH + cGap,
      text: `零下 ${Math.abs(cfg.lowTemp)}℃`,
      fg: '#0284C7',
      bg: '#F0F9FF',
    },
    {
      y: cTopY + (cH + cGap) * 2,
      text: spanP >= 0.7 ? `${cfg.highTemp}+${Math.abs(cfg.lowTemp)}=${cfg.diffTemp}℃` : '跨零温差 ?',
      fg: spanP >= 0.7 ? '#5B21B6' : '#64748B',
      bg: spanP >= 0.7 ? '#F5F3FF' : '#F8FAFC',
    },
  ];

  for (const cd of cards) {
    ctx.fillStyle = cd.bg;
    roundRectPath(ctx, cardX, cd.y, cardW, cH, 6);
    ctx.fill();
    ctx.strokeStyle = cd.fg;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.fillStyle = cd.fg;
    setSafeFont(ctx, 700, 12);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fitSingleLineText(ctx, cd.text, cardW - 6, 12), cardX + cardW / 2, cd.y + cH / 2 + 0.5);
  }
  ctx.restore();

  bboxes.push({
    id: 'thermo-diff-panel',
    role: 'graphic',
    x: rightX,
    y: stage.y,
    w: rightW,
    h: stage.h,
  });

  return bboxes;
}

export interface SetSquareAnglesConfig {
  angleA: number; // 45
  angleB: number; // 30
  sumAngle: number; // 75
  topBannerInitial: string;
  topBannerAligning: string;
  topBannerCombined: string;
  botBannerText: string;
}

export function renderSetSquareAngles(env: RenderEnv, cfg: SetSquareAnglesConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const alignP = easeInOutCubic(prog(tSec, 1.0, 3.3));
  const mergeP = easeOutCubic(prog(tSec, 3.5, 5.2));

  const hlA = isHighlighted(env, 'angleA');
  const hlB = isHighlighted(env, 'angleB');
  const hlSum = isHighlighted(env, 'sum');

  const topText =
    mergeP > 0.05
      ? cfg.topBannerCombined
      : alignP > 0.05
        ? cfg.topBannerAligning
        : cfg.topBannerInitial;
  const topColor = mergeP > 0.05 ? '#7C3AED' : alignP > 0.05 ? '#EA580C' : '#2563EB';

  const { topPlan, botPlan, stage } = allocateThreeBandStage(
    ctx,
    safe,
    { id: 'setsq-top-banner', text: topText, color: topColor },
    { id: 'setsq-bot-banner', text: cfg.botBannerText, color: '#059669' },
  );
  if (topPlan) drawBannerCard(ctx, topPlan, bboxes);
  if (botPlan) drawBannerCard(ctx, botPlan, bboxes);

  // 左/中几何拼角区 + 右侧角值清单区（严格不撞）
  const gap = 8;
  const rightW = clamp(Math.floor(stage.w * 0.30), 88, 114);
  const geoW = stage.w - gap - rightW;
  const rightX = stage.x + geoW + gap;

  const chipGap = 5;
  const chipH = clamp(Math.floor((stage.h - chipGap * 2) / 3), 22, 32);
  const chipStartY = Math.round(stage.y + (stage.h - (chipH * 3 + chipGap * 2)) / 2);

  drawInfoChip(
    ctx,
    'setsq-chip-a',
    rightX,
    chipStartY,
    rightW,
    chipH,
    `尺A: ${cfg.angleA}°`,
    '#2563EB',
    '#EFF6FF',
    bboxes,
  );
  drawInfoChip(
    ctx,
    'setsq-chip-b',
    rightX,
    chipStartY + chipH + chipGap,
    rightW,
    chipH,
    `尺B: ${cfg.angleB}°`,
    '#EA580C',
    '#FFF7ED',
    bboxes,
  );
  drawInfoChip(
    ctx,
    'setsq-chip-sum',
    rightX,
    chipStartY + (chipH + chipGap) * 2,
    rightW,
    chipH,
    mergeP >= 0.4 ? `拼角 ${cfg.sumAngle}°` : '拼角 ?',
    mergeP >= 0.4 || hlSum ? '#7C3AED' : '#64748B',
    mergeP >= 0.4 || hlSum ? '#F5F3FF' : '#F8FAFC',
    bboxes,
  );

  // 左侧拼角舞台几何计算（兼顾高度与宽度确保展开阶段零越界、标签零压线）
  ctx.save();
  const ox = stage.x + Math.round(geoW * 0.39);
  const oy = stage.y + stage.h - 12;
  const legA = clamp(Math.floor(Math.min((stage.h - 22) * 0.72, (geoW - 52) * 0.41)), 46, 74);

  // 旋转平移辅助：绕点 O 旋转 mathAngle (向上为正)
  const ptFrom = (vx: number, vy: number, r: number, mathDeg: number): [number, number] => {
    const rad = (mathDeg * Math.PI) / 180;
    return [vx + r * Math.cos(rad), vy - r * Math.sin(rad)];
  };

  // 绘制白色圆角角度胶囊（确保与所有三角尺边线、弧线完全分离）
  const drawAnglePill = (
    cxPill: number,
    cyPill: number,
    label: string,
    fgCol: string,
    borderCol: string,
    pillW = 30,
    pillH = 17,
  ) => {
    const px = clamp(cxPill - pillW / 2, stage.x + 2, stage.x + geoW - pillW - 2);
    const py = clamp(cyPill - pillH / 2, stage.y + 2, stage.y + stage.h - pillH - 2);
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
    roundRectPath(ctx, px, py, pillW, pillH, 5);
    ctx.fill();
    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 1.3;
    ctx.stroke();

    ctx.fillStyle = fgCol;
    setSafeFont(ctx, 700, 12);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, px + pillW / 2, py + pillH / 2 + 0.5);
    ctx.restore();
  };

  // 绘制直角三角尺（内镂空避让顶点扇弧区，角标外移加白色衬底胶囊零压线）
  const drawSetSquare = (
    vx: number,
    vy: number,
    p1: [number, number],
    p2: [number, number],
    fillCol: string,
    strokeCol: string,
    arcDeg0: number,
    arcDeg1: number,
    arcRadius: number,
    pillRadius: number,
    angleText: string,
    arcCol: string,
  ) => {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(vx, vy);
    ctx.lineTo(p1[0], p1[1]);
    ctx.lineTo(p2[0], p2[1]);
    ctx.closePath();
    ctx.fillStyle = fillCol;
    ctx.fill();
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 2;
    ctx.stroke();

    // 内部塑料三角镂空（严格推向外侧中段，绝不穿越顶点弧线）
    const cO: [number, number] = [
      0.34 * vx + 0.33 * p1[0] + 0.33 * p2[0],
      0.34 * vy + 0.33 * p1[1] + 0.33 * p2[1],
    ];
    const c1: [number, number] = [
      0.14 * vx + 0.72 * p1[0] + 0.14 * p2[0],
      0.14 * vy + 0.72 * p1[1] + 0.14 * p2[1],
    ];
    const c2: [number, number] = [
      0.14 * vx + 0.14 * p1[0] + 0.72 * p2[0],
      0.14 * vy + 0.14 * p1[1] + 0.72 * p2[1],
    ];
    ctx.beginPath();
    ctx.moveTo(cO[0], cO[1]);
    ctx.lineTo(c1[0], c1[1]);
    ctx.lineTo(c2[0], c2[1]);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.74)';
    ctx.fill();
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 1;
    ctx.stroke();

    // 标示顶点角弧（紧贴顶点且位于外侧安全半径之内）
    const aStart = (-arcDeg1 * Math.PI) / 180;
    const aEnd = (-arcDeg0 * Math.PI) / 180;
    ctx.strokeStyle = arcCol;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(vx, vy, arcRadius, aStart, aEnd);
    ctx.stroke();

    // 沿角平分线向外侧安全区偏移并绘制白色圆角衬底胶囊
    const midDeg = (arcDeg0 + arcDeg1) / 2;
    const [tx, ty] = ptFrom(vx, vy, pillRadius, midDeg);
    drawAnglePill(tx, ty, angleText, arcCol, strokeCol, 30, 17);
    ctx.restore();
  };

  // 三角尺 A (45°-45°-90°)：从左向右平滑靠拢至 O
  const oxA = ox - lerp(24, 0, alignP);
  const oyA = oy;
  const pA1 = ptFrom(oxA, oyA, legA, 0);
  const pA2 = ptFrom(oxA, oyA, legA * Math.SQRT2, cfg.angleA);
  const pillDistA = (legA + 18) / Math.cos((cfg.angleA * 0.5 * Math.PI) / 180);
  drawSetSquare(
    oxA,
    oyA,
    pA1,
    pA2,
    hlA ? 'rgba(37, 99, 235, 0.32)' : 'rgba(59, 130, 246, 0.18)',
    '#2563EB',
    0,
    cfg.angleA,
    15,
    pillDistA,
    `${cfg.angleA}°`,
    '#1D4ED8',
  );

  // 三角尺 B (30°-60°-90°)：从上方微倾旋正贴合 45° 斜边，全程零重叠
  const oxB = ox + lerp(16, 0, alignP);
  const oyB = oy - lerp(10, 0, alignP);
  const rotOffsetDeg = lerp(12, 0, alignP);
  const hypB = legA * 1.24;
  const longLegB = hypB * Math.cos((cfg.angleB * Math.PI) / 180);
  const baseDegB = cfg.angleA + rotOffsetDeg;
  const pB1 = ptFrom(oxB, oyB, hypB, baseDegB);
  const pB2 = ptFrom(oxB, oyB, longLegB, baseDegB + cfg.angleB);
  const pillDistB = Math.round(hypB * 0.89 + 18);
  drawSetSquare(
    oxB,
    oyB,
    pB1,
    pB2,
    hlB ? 'rgba(249, 115, 22, 0.34)' : 'rgba(251, 146, 60, 0.22)',
    '#EA580C',
    baseDegB,
    baseDegB + cfg.angleB,
    19,
    pillDistB,
    `${cfg.angleB}°`,
    '#C2410C',
  );

  // 贴合高光：顶点 O 重合圈 + 45° 拼缝高亮 + 75° 组合大角弧
  if (alignP > 0.94) {
    ctx.save();
    ctx.strokeStyle = '#7C3AED';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    const seamEnd = ptFrom(ox, oy, Math.min(legA * Math.SQRT2, hypB), cfg.angleA);
    ctx.lineTo(seamEnd[0], seamEnd[1]);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(ox, oy, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#7C3AED';
    ctx.fill();
    ctx.restore();
  }

  if (mergeP > 0.05 || hlSum) {
    const p = hlSum ? 1 : mergeP;
    const outerR = 25;
    const curDeg = lerp(cfg.angleA, cfg.sumAngle, p);
    ctx.save();
    ctx.strokeStyle = '#7C3AED';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.arc(ox, oy, outerR, (-curDeg * Math.PI) / 180, 0);
    ctx.stroke();

    if (p > 0.65) {
      const r75 = Math.max(legA * Math.SQRT2, hypB) + 17;
      const [lblX, lblY] = ptFrom(ox, oy, r75, cfg.sumAngle * 0.5);
      drawAnglePill(lblX, lblY, `${cfg.sumAngle}°`, '#5B21B6', '#7C3AED', 34, 18);
    }
    ctx.restore();
  }
  ctx.restore();

  bboxes.push({
    id: 'setsq-geo-stage',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: geoW,
    h: stage.h,
  });

  return bboxes;
}

// ============================================================================
// 40. parallel_gantt_flow : 并发统筹时间甘特条（12 分钟压缩至 9 分钟）
// ============================================================================

export interface GanttTaskSpec {
  id: string;
  label: string;
  shortLabel: string;
  duration: number;
  color: string;
  softBg: string;
  laneRole: 'prep' | 'main' | 'parallel';
  groupKey: string;
}

export interface ParallelGanttConfig {
  tasks: GanttTaskSpec[];
  unitLabel: string;
  serialTotal: number;
  parallelTotal: number;
  topBannerInitial: string;
  topBannerMoving: string;
  topBannerOptimized: string;
  botBannerText: string;
}

export function renderParallelGanttFlow(env: RenderEnv, cfg: ParallelGanttConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const moveP = easeInOutCubic(prog(tSec, 1.4, 4.1));
  const doneP = easeOutCubic(prog(tSec, 4.1, 5.4));

  const hlMain = isHighlighted(env, 'main');
  const hlParallel = isHighlighted(env, 'parallel');
  const hlSaved = isHighlighted(env, 'saved');

  const topText =
    doneP > 0.25
      ? cfg.topBannerOptimized
      : moveP > 0.05
        ? cfg.topBannerMoving
        : cfg.topBannerInitial;
  const topColor = doneP > 0.25 ? '#059669' : moveP > 0.05 ? '#EA580C' : '#2563EB';

  const { topPlan, botPlan, stage } = allocateThreeBandStage(
    ctx,
    safe,
    { id: 'gantt-top-banner', text: topText, color: topColor },
    { id: 'gantt-bot-banner', text: cfg.botBannerText, color: '#7C3AED' },
  );
  if (topPlan) drawBannerCard(ctx, topPlan, bboxes);
  if (botPlan) drawBannerCard(ctx, botPlan, bboxes);

  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.90)';
  roundRectPath(ctx, stage.x, stage.y, stage.w, stage.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  const padX = 8;
  const trackX = stage.x + padX;
  const trackW = stage.w - padX * 2;
  const totalSpan = Math.max(1, cfg.serialTotal);
  const pxPerUnit = trackW / totalSpan;

  // 垂直轨道坐标分配（按 stage.h 比例自适应，严格不越界）
  const rowTitleH = 16;
  const availBarsH = Math.max(46, stage.h - 14 - rowTitleH * 2);
  const serialTitleY = stage.y + 4;
  const serialBarY = serialTitleY + rowTitleH;
  const serialBarH = clamp(Math.floor(availBarsH * 0.35), 15, 24);

  const parallelTitleY = serialBarY + serialBarH + 5;
  const mainBarY = parallelTitleY + rowTitleH;
  const mainBarH = clamp(Math.floor(availBarsH * 0.33), 15, 23);
  const subBarY = mainBarY + mainBarH + 3;
  const subBarH = clamp(Math.floor(stage.y + stage.h - subBarY - 3), 14, 22);

  // 时间刻度虚线 (0, 1, 9, 12)
  const prepDur = cfg.tasks.filter((t) => t.laneRole === 'prep').reduce((s, t) => s + t.duration, 0);
  const mainDur = cfg.tasks.filter((t) => t.laneRole === 'main').reduce((s, t) => s + t.duration, 0);
  const guideMarks = [0, prepDur, cfg.parallelTotal, cfg.serialTotal];
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  for (const gm of guideMarks) {
    const gx = Math.round(trackX + gm * pxPerUnit);
    ctx.beginPath();
    ctx.moveTo(gx, serialBarY);
    ctx.lineTo(gx, subBarY + subBarH);
    ctx.stroke();
  }
  ctx.restore();

  const drawTaskBar = (
    bx: number,
    by: number,
    bw: number,
    bh: number,
    task: GanttTaskSpec,
    emphasize = false,
    alpha = 1,
  ) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = emphasize ? task.color : task.softBg;
    roundRectPath(ctx, bx, by, Math.max(12, bw), bh, 4);
    ctx.fill();
    ctx.strokeStyle = task.color;
    ctx.lineWidth = emphasize ? 2 : 1.4;
    ctx.stroke();

    ctx.fillStyle = emphasize ? '#FFFFFF' : '#0F172A';
    setSafeFont(ctx, 700, 12);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const candidate = measureTextSafe(ctx, task.label, 12) <= bw - 6 ? task.label : task.shortLabel;
    ctx.fillText(fitSingleLineText(ctx, candidate, Math.max(10, bw - 4), 12), bx + bw / 2, by + bh / 2 + 0.5);
    ctx.restore();
  };

  // 1. 上排：串行方案 (1 + 8 + 2 + 1 = 12)
  setSafeFont(ctx, 700, 12);
  ctx.fillStyle = '#334155';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(
    `串行: ${cfg.tasks.map((t) => t.duration).join('+')} = ${cfg.serialTotal}${cfg.unitLabel}`,
    trackX,
    serialTitleY,
  );

  let cursorT = 0;
  const parallelOrigins: Array<{ task: GanttTaskSpec; startT: number }> = [];
  for (const tk of cfg.tasks) {
    const bx = trackX + cursorT * pxPerUnit;
    const bw = tk.duration * pxPerUnit;
    const emph =
      (tk.laneRole === 'main' && hlMain) || (tk.laneRole === 'parallel' && hlParallel);
    drawTaskBar(bx, serialBarY, bw - 1, serialBarH, tk, emph);
    if (tk.laneRole === 'parallel') {
      parallelOrigins.push({ task: tk, startT: cursorT });
    }
    cursorT += tk.duration;
  }

  // 2. 下排：统筹并行方案 (1 + 8 = 9)
  setSafeFont(ctx, 700, 12);
  ctx.fillStyle = doneP > 0.25 ? '#047857' : '#475569';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(
    doneP > 0.25
      ? `统筹并行: ${prepDur}+${mainDur} = ${cfg.parallelTotal}${cfg.unitLabel} (省${cfg.serialTotal - cfg.parallelTotal}${cfg.unitLabel})`
      : '统筹并行: 子工序移入主工序并行槽',
    trackX,
    parallelTitleY,
  );

  // 主通道：前置工序 + 主工序
  let mainCursorT = 0;
  for (const tk of cfg.tasks) {
    if (tk.laneRole === 'parallel') continue;
    const bx = trackX + mainCursorT * pxPerUnit;
    const bw = tk.duration * pxPerUnit;
    drawTaskBar(bx, mainBarY, bw - 1, mainBarH, tk, tk.laneRole === 'main' && hlMain);
    mainCursorT += tk.duration;
  }

  // 主工序下方并行时间槽边框 ([1 .. 9])
  const slotX = trackX + prepDur * pxPerUnit;
  const slotW = mainDur * pxPerUnit - 1;
  ctx.save();
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1.1;
  ctx.setLineDash([4, 3]);
  roundRectPath(ctx, slotX, subBarY, slotW, subBarH, 4);
  ctx.stroke();
  ctx.restore();

  // 将 2分钟 与 1分钟 工序从串行末尾位置平滑弧线滑入主工序下方并行槽
  let subCursorT = prepDur;
  for (const origin of parallelOrigins) {
    const startX = trackX + origin.startT * pxPerUnit;
    const endX = trackX + subCursorT * pxPerUnit;
    const bw = origin.task.duration * pxPerUnit - 1;

    // 幽灵虚线占位框标明目的槽位
    ctx.save();
    ctx.strokeStyle = origin.task.color;
    ctx.globalAlpha = 0.35;
    ctx.setLineDash([2, 2]);
    roundRectPath(ctx, endX, subBarY, bw, subBarH, 4);
    ctx.stroke();
    ctx.restore();

    const curX = lerp(startX, endX, moveP);
    const curY = lerp(serialBarY, subBarY, moveP) + Math.sin(moveP * Math.PI) * 6;
    drawTaskBar(curX, curY, bw, subBarH, origin.task, hlParallel, 0.96);

    subCursorT += origin.task.duration;
  }

  // 3. 节省时间高亮区 ([9 .. 12])
  if (doneP > 0.08 || hlSaved) {
    const p = hlSaved ? 1 : doneP;
    const saveX = trackX + cfg.parallelTotal * pxPerUnit;
    const saveW = (cfg.serialTotal - cfg.parallelTotal) * pxPerUnit;
    const saveH = subBarY + subBarH - mainBarY;

    ctx.save();
    ctx.globalAlpha = p;
    ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
    roundRectPath(ctx, saveX, mainBarY, saveW, saveH, 5);
    ctx.fill();
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#047857';
    setSafeFont(ctx, 700, 12);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `省${cfg.serialTotal - cfg.parallelTotal}${cfg.unitLabel}`,
      saveX + saveW / 2,
      mainBarY + saveH / 2 + 0.5,
    );
    ctx.restore();
  }

  ctx.restore();

  bboxes.push({
    id: 'gantt-timeline-stage',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: stage.h,
  });

  return bboxes;
}
