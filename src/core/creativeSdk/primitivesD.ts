/**
 * 标准黑板画图工具箱 · 图元渲染引擎 D（图形与几何全补齐纯数学参数化确定性渲染器）
 *
 * 覆盖 6 类图形与几何标准图元（共 10 个通用子模式）：
 * - ⑳ solid_cross_section    : 圆柱横切(圆形) vs 竖切(长方形)截面对比 / 柱体垂直切割向两侧拉开增面(+2截面)
 * - ㉑ protractor_angle       : 半圆 180° 量角器平移落位对准顶点与零刻度线、扫掠读数与角分类判定
 * - ㉒ polygon_area_derive    : 平行四边形作高┐剪拼转化长方形 / 三角形作高┐复制绕中点旋转180°倍拼推导
 * - ㉓ circle_sector_rect     : 圆 12 等份扇形展开两排锯齿并交错咬合拼成近似长方形（化曲为直）
 * - ㉔ volume_water_displace  : 透明槽体浸没固体水位上升Δh排水体积测算 / 等底等高圆锥向圆柱连续倾倒3次
 * - ㉕ symmetry_and_translate : 方格纸竖直对称轴等距定对称点连线补全 / 方格图形平移保留虚影与对应顶点跳弧计数
 *
 * 铁律约束：
 * 1. 100% 纯函数确定性渲染（仅依赖 RenderEnv 与参数配置，支持 0..6000ms 任意毫秒乱序 Seek，零全局可变状态）。
 * 2. 100% 纯几何数学参数驱动，严禁硬编码具体应用题故事词汇。
 * 3. 全部画布文字字号严格 >= 12px，BBox 分区严格零碰撞、零越界。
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
  roundRectPath,
} from './layoutEngine';
import type { BBoxItem, RenderEnv, ZoneRect } from './types';

export { clamp };
export type { BBoxItem, RenderEnv, ZoneRect };

const SAFE_INNER_PAD = 8;

// ============================================================================
// 基础数学、字体保护、标签自适应规划与碰撞/越界自检工具
// ============================================================================

export function progSec(tSec: number, t0: number, t1: number): number {
  if (t1 <= t0) return tSec >= t0 ? 1 : 0;
  return clamp01((tSec - t0) / (t1 - t0));
}

function setCanvasFont(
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
    est += text.charCodeAt(i) > 255 ? fontSizePx * 1.02 : fontSizePx * 0.6;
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
  while (last.length > 1 && measureTextSafe(ctx, `${last}…`, safePx) > safeMax) {
    last = last.slice(0, -1);
  }
  trimmed[maxLines - 1] = `${last}…`;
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
  bgColor?: string;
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
  bgColor?: string,
): MeasuredLabelPlan {
  ctx.save();
  setCanvasFont(ctx, 600, 12);
  const innerMaxW = Math.max(32, slotW - 14);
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

  return { id, lines, x, y, w, h, accentColor, bgColor };
}

function drawPlannedLabelCard(
  ctx: CanvasRenderingContext2D,
  plan: MeasuredLabelPlan,
  bboxes: BBoxItem[],
): BBoxItem {
  ctx.save();
  ctx.fillStyle = plan.bgColor ?? 'rgba(255, 255, 255, 0.95)';
  roundRectPath(ctx, plan.x, plan.y, plan.w, plan.h, 6);
  ctx.fill();
  ctx.strokeStyle = plan.accentColor;
  ctx.lineWidth = 1.25;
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
  const maxLines = safe.h < 180 ? 1 : 2;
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

function drawRightAngleMark(
  ctx: CanvasRenderingContext2D,
  vx: number,
  vy: number,
  dirX: number,
  dirY: number,
  size: number,
  color: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(vx + dirX * size, vy);
  ctx.lineTo(vx + dirX * size, vy + dirY * size);
  ctx.lineTo(vx, vy + dirY * size);
  ctx.stroke();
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
// ⑳-A 立体截面对比：圆柱横切（圆形） vs 竖切（长方形）
// ============================================================================

export interface CylinderCutsCompareConfig {
  leftPanelTitle: string;
  rightPanelTitle: string;
  leftSectionFormula: string;
  rightSectionFormula: string;
  radiusTag: string;
  diameterTag: string;
  heightTag: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderCylinderCutsCompare(
  env: RenderEnv,
  cfg: CylinderCutsCompareConfig,
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const laserP = easeInOutCubic(progSec(tSec, 0.85, 1.95));
  const splitP = easeInOutCubic(progSec(tSec, 2.0, 3.65));
  const extractP = easeOutBack(progSec(tSec, 3.0, 4.4));

  const hlHoriz = isHighlighted(env, 'horizCut');
  const hlVert = isHighlighted(env, 'vertCut');

  const topSpec = {
    id: 'cyl-cut-top-status',
    text: cfg.topStatusAt(tSec),
    color: tSec < 2.0 ? '#DC2626' : tSec < 3.7 ? '#2563EB' : '#EA580C',
  };
  const botSpec =
    tSec >= 4.2 || hlHoriz || hlVert
      ? {
          id: 'cyl-cut-bot-summary',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const colGap = 8;
  const panelW = Math.floor((stage.w - colGap) / 2);
  const leftPanel: ZoneRect = { x: stage.x, y: stage.y, w: panelW, h: stage.h };
  const rightPanel: ZoneRect = {
    x: stage.x + panelW + colGap,
    y: stage.y,
    w: stage.w - panelW - colGap,
    h: stage.h,
  };

  // --- 左侧面板：水平横切（抽出圆形截面） ---
  ctx.save();
  ctx.fillStyle = hlHoriz ? 'rgba(239, 246, 255, 0.96)' : 'rgba(255, 255, 255, 0.86)';
  roundRectPath(ctx, leftPanel.x, leftPanel.y, leftPanel.w, leftPanel.h, 8);
  ctx.fill();
  ctx.strokeStyle = hlHoriz ? '#2563EB' : '#BFDBFE';
  ctx.lineWidth = hlHoriz ? 2.2 : 1.25;
  ctx.stroke();

  setCanvasFont(ctx, 700, 12);
  ctx.fillStyle = '#1E40AF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(
    fitSingleLineText(ctx, cfg.leftPanelTitle, leftPanel.w - 10, 12),
    leftPanel.x + leftPanel.w / 2,
    leftPanel.y + 4,
  );

  const lBodyTop = leftPanel.y + 22;
  const lBodyBot = leftPanel.y + leftPanel.h - 21;
  const lBodyH = Math.max(40, lBodyBot - lBodyTop);

  const cylRx = clamp(Math.floor(Math.min(leftPanel.w * 0.16, lBodyH * 0.36)), 15, 24);
  const cylRy = Math.max(5, Math.round(cylRx * 0.34));
  const halfH = clamp(Math.floor((lBodyH - cylRy * 2 - 14) / 2), 12, 24);
  const vGap = lerp(0, Math.min(8, Math.max(4, Math.floor((lBodyH - halfH * 2 - cylRy * 2) * 0.45))), splitP);
  const cylCx = Math.round(leftPanel.x + Math.max(cylRx + 8, leftPanel.w * 0.29));
  const cylCy = Math.round((lBodyTop + lBodyBot) / 2);

  // 下半段圆柱
  const botSegTop = cylCy + vGap;
  const botSegBot = botSegTop + halfH;
  ctx.fillStyle = 'rgba(59, 130, 246, 0.20)';
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(cylCx - cylRx, botSegTop);
  ctx.lineTo(cylCx - cylRx, botSegBot);
  ctx.ellipse(cylCx, botSegBot, cylRx, cylRy, 0, Math.PI, 0, true);
  ctx.lineTo(cylCx + cylRx, botSegTop);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 下半段顶部的圆形截面（高亮蓝色）
  ctx.beginPath();
  ctx.ellipse(cylCx, botSegTop, cylRx, cylRy, 0, 0, Math.PI * 2);
  ctx.fillStyle = splitP > 0.05 || hlHoriz ? 'rgba(37, 99, 235, 0.56)' : 'rgba(147, 197, 253, 0.42)';
  ctx.fill();
  ctx.strokeStyle = splitP > 0.05 || hlHoriz ? '#1D4ED8' : '#60A5FA';
  ctx.lineWidth = splitP > 0.05 || hlHoriz ? 2.1 : 1.1;
  ctx.stroke();

  // 上半段圆柱
  const topSegBot = cylCy - vGap;
  const topSegTop = topSegBot - halfH;
  ctx.fillStyle = 'rgba(59, 130, 246, 0.22)';
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(cylCx - cylRx, topSegTop);
  ctx.lineTo(cylCx - cylRx, topSegBot);
  ctx.ellipse(cylCx, topSegBot, cylRx, cylRy, 0, Math.PI, 0, true);
  ctx.lineTo(cylCx + cylRx, topSegTop);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 上半段底面切面外缘强调
  ctx.beginPath();
  ctx.ellipse(cylCx, topSegBot, cylRx, cylRy, 0, 0, Math.PI * 2);
  ctx.fillStyle = splitP > 0.05 || hlHoriz ? 'rgba(96, 165, 250, 0.40)' : 'rgba(147, 197, 253, 0.22)';
  ctx.fill();
  ctx.strokeStyle = splitP > 0.05 || hlHoriz ? '#2563EB' : '#93C5FD';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 圆柱顶面椭圆
  ctx.beginPath();
  ctx.ellipse(cylCx, topSegTop, cylRx, cylRy, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(191, 219, 254, 0.72)';
  ctx.fill();
  ctx.strokeStyle = '#1D4ED8';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 水平激光刀光束扫过
  if (tSec >= 0.8 && tSec < 2.25) {
    const beamProgress = tSec < 1.95 ? laserP : 1;
    const beamAlpha = tSec < 1.95 ? 1 : clamp01(1 - (tSec - 1.95) / 0.3);
    const xStart = cylCx - cylRx - 7;
    const xEnd = lerp(xStart, cylCx + cylRx + 7, beamProgress);
    ctx.save();
    ctx.globalAlpha = beamAlpha;
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.35)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(xStart, cylCy);
    ctx.lineTo(xEnd, cylCy);
    ctx.stroke();

    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(xStart, cylCy);
    ctx.lineTo(xEnd, cylCy);
    ctx.stroke();

    ctx.fillStyle = '#EF4444';
    ctx.beginPath();
    ctx.arc(xEnd, cylCy, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 右侧抽出真实正圆形截面与半径 r 标注
  const circAreaLeft = cylCx + cylRx + 6;
  const circAreaRight = leftPanel.x + leftPanel.w - 6;
  const extR = clamp(Math.floor(Math.min((circAreaRight - circAreaLeft - 10) / 2, (lBodyH - 12) / 2)), 11, 20);
  const extCx = Math.round((circAreaLeft + circAreaRight) / 2 + 4);
  const extCy = cylCy;
  const curExtAlpha = clamp01(extractP);
  if (curExtAlpha > 0.04 || hlHoriz) {
    const effA = hlHoriz ? 1 : curExtAlpha;
    const drawCx = lerp(cylCx + cylRx, extCx, effA);
    const drawR = extR * clamp(effA, 0.35, 1.04);

    ctx.save();
    ctx.globalAlpha = effA;
    ctx.strokeStyle = '#3B82F6';
    ctx.lineWidth = 1.3;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cylCx + cylRx + 2, botSegTop);
    ctx.lineTo(drawCx - drawR - 2, extCy);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    ctx.arc(drawCx, extCy, drawR, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(37, 99, 235, 0.24)';
    ctx.fill();
    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 2;
    ctx.stroke();

    // 半径线与标注
    ctx.beginPath();
    ctx.moveTo(drawCx, extCy);
    ctx.lineTo(drawCx + drawR, extCy);
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = '#1E3A8A';
    ctx.beginPath();
    ctx.arc(drawCx, extCy, 2.2, 0, Math.PI * 2);
    ctx.fill();

    setCanvasFont(ctx, 700, 12);
    ctx.fillStyle = '#DC2626';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(cfg.radiusTag, drawCx + drawR * 0.45, extCy - 2);
    ctx.restore();
  }

  // 左面板底部结论公式
  setCanvasFont(ctx, 700, 12);
  ctx.fillStyle = splitP > 0.4 || hlHoriz ? '#1D4ED8' : '#64748B';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(
    fitSingleLineText(ctx, cfg.leftSectionFormula, leftPanel.w - 8, 12),
    leftPanel.x + leftPanel.w / 2,
    leftPanel.y + leftPanel.h - 4,
  );
  ctx.restore();

  bboxes.push({
    id: 'cyl-cut-left-panel',
    role: 'graphic',
    x: leftPanel.x,
    y: leftPanel.y,
    w: leftPanel.w,
    h: leftPanel.h,
  });

  // --- 右侧面板：沿底面直径竖直切开（抽出长方形截面） ---
  ctx.save();
  ctx.fillStyle = hlVert ? 'rgba(255, 247, 237, 0.96)' : 'rgba(255, 255, 255, 0.86)';
  roundRectPath(ctx, rightPanel.x, rightPanel.y, rightPanel.w, rightPanel.h, 8);
  ctx.fill();
  ctx.strokeStyle = hlVert ? '#EA580C' : '#FED7AA';
  ctx.lineWidth = hlVert ? 2.2 : 1.25;
  ctx.stroke();

  setCanvasFont(ctx, 700, 12);
  ctx.fillStyle = '#C2410C';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(
    fitSingleLineText(ctx, cfg.rightPanelTitle, rightPanel.w - 10, 12),
    rightPanel.x + rightPanel.w / 2,
    rightPanel.y + 4,
  );

  const rBodyTop = rightPanel.y + 22;
  const rBodyBot = rightPanel.y + rightPanel.h - 21;
  const rBodyH = Math.max(40, rBodyBot - rBodyTop);
  const vCylRx = clamp(Math.floor(Math.min(rightPanel.w * 0.15, rBodyH * 0.34)), 14, 22);
  const vCylRy = Math.max(5, Math.round(vCylRx * 0.34));
  const vCylH = clamp(Math.floor(rBodyH - vCylRy * 2 - 12), 28, 50);
  const hGap = lerp(0, Math.min(7, Math.max(4, Math.floor(rightPanel.w * 0.045))), splitP);
  const vCylCx = Math.round(rightPanel.x + Math.max(vCylRx + hGap + 6, rightPanel.w * 0.29));
  const vTopY = Math.round((rBodyTop + rBodyBot - vCylH) / 2);
  const vBotY = vTopY + vCylH;

  // 左半圆柱（向左微移 -hGap）
  const lx = vCylCx - hGap;
  ctx.fillStyle = 'rgba(251, 146, 60, 0.20)';
  ctx.strokeStyle = '#EA580C';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(lx - vCylRx, vTopY);
  ctx.lineTo(lx - vCylRx, vBotY);
  ctx.ellipse(lx, vBotY, vCylRx, vCylRy, 0, Math.PI, Math.PI * 0.5, true);
  ctx.lineTo(lx, vTopY + vCylRy);
  ctx.ellipse(lx, vTopY, vCylRx, vCylRy, 0, Math.PI * 0.5, Math.PI, false);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 左半顶部半圆弧
  ctx.beginPath();
  ctx.ellipse(lx, vTopY, vCylRx, vCylRy, 0, Math.PI, 0, false);
  ctx.lineTo(lx, vTopY + vCylRy);
  ctx.closePath();
  ctx.fillStyle = 'rgba(254, 215, 170, 0.58)';
  ctx.fill();
  ctx.stroke();

  // 左半内侧竖直长方形切面微倾投影
  const cutTiltW = lerp(0, Math.max(6, Math.round(vCylRx * 0.42)), splitP);
  if (cutTiltW > 0.5 || hlVert) {
    const cw = Math.max(4, cutTiltW);
    ctx.fillStyle = 'rgba(249, 115, 22, 0.50)';
    ctx.strokeStyle = '#C2410C';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(lx, vTopY - vCylRy * 0.35);
    ctx.lineTo(lx + cw, vTopY + vCylRy * 0.35);
    ctx.lineTo(lx + cw, vBotY + vCylRy * 0.35);
    ctx.lineTo(lx, vBotY - vCylRy * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // 右半圆柱（向右微移 +hGap）
  const rx = vCylCx + hGap;
  ctx.fillStyle = 'rgba(251, 146, 60, 0.22)';
  ctx.strokeStyle = '#EA580C';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(rx, vTopY + vCylRy);
  ctx.ellipse(rx, vTopY, vCylRx, vCylRy, 0, Math.PI * 0.5, 0, true);
  ctx.lineTo(rx + vCylRx, vBotY);
  ctx.ellipse(rx, vBotY, vCylRx, vCylRy, 0, 0, Math.PI * 0.5, false);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(rx, vTopY, vCylRx, vCylRy, 0, Math.PI, 0, false);
  ctx.lineTo(rx, vTopY + vCylRy);
  ctx.closePath();
  ctx.fillStyle = 'rgba(254, 215, 170, 0.58)';
  ctx.fill();
  ctx.stroke();

  // 竖直激光刀沿底面直径自上而下切开
  if (tSec >= 0.9 && tSec < 2.3) {
    const beamP = tSec < 2.0 ? easeInOutCubic(progSec(tSec, 0.95, 2.0)) : 1;
    const beamAlpha = tSec < 2.0 ? 1 : clamp01(1 - (tSec - 2.0) / 0.3);
    const yStart = vTopY - vCylRy - 6;
    const yEnd = lerp(yStart, vBotY + vCylRy + 6, beamP);
    ctx.save();
    ctx.globalAlpha = beamAlpha;
    ctx.strokeStyle = 'rgba(239, 68, 68, 0.35)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(vCylCx, yStart);
    ctx.lineTo(vCylCx, yEnd);
    ctx.stroke();
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(vCylCx, yStart);
    ctx.lineTo(vCylCx, yEnd);
    ctx.stroke();
    ctx.fillStyle = '#EF4444';
    ctx.beginPath();
    ctx.arc(vCylCx, yEnd, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 右侧抽出真实长方形截面（宽 = d, 高 = h）
  const rectAreaLeft = rx + vCylRx + 6;
  const rectAreaRight = rightPanel.x + rightPanel.w - 6;
  const rectAvailW = Math.max(24, rectAreaRight - rectAreaLeft);
  const hTagReserve = Math.min(26, Math.ceil(measureTextSafe(ctx, cfg.heightTag, 12)) + 4);
  const rectW = clamp(Math.floor((rectAvailW - hTagReserve) * 0.72), 16, 30);
  const rectH = clamp(Math.floor(vCylH * 0.84), 24, 42);
  const rectCenterX = Math.round(rectAreaLeft + Math.max(rectW / 2 + 4, (rectAvailW - hTagReserve) * 0.52));
  const rectCenterY = Math.round((rBodyTop + rBodyBot) / 2 - 4);
  const curVertExt = hlVert ? 1 : clamp01(extractP);
  if (curVertExt > 0.04) {
    const drawCx = lerp(rx + vCylRx, rectCenterX, curVertExt);
    const dw = rectW * clamp(curVertExt, 0.4, 1);
    const dh = rectH * clamp(curVertExt, 0.4, 1);

    ctx.save();
    ctx.globalAlpha = curVertExt;
    ctx.strokeStyle = '#EA580C';
    ctx.lineWidth = 1.3;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(lx + cutTiltW + 2, (vTopY + vBotY) / 2);
    ctx.lineTo(drawCx - dw / 2 - 2, rectCenterY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = 'rgba(249, 115, 22, 0.25)';
    ctx.fillRect(drawCx - dw / 2, rectCenterY - dh / 2, dw, dh);
    ctx.strokeStyle = '#C2410C';
    ctx.lineWidth = 2;
    ctx.strokeRect(drawCx - dw / 2, rectCenterY - dh / 2, dw, dh);

    setCanvasFont(ctx, 700, 12);
    ctx.fillStyle = '#9A3412';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(cfg.diameterTag, drawCx, rectCenterY + dh / 2 + 2);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(cfg.heightTag, drawCx + dw / 2 + 3, rectCenterY);
    ctx.restore();
  }

  // 右面板底部结论公式
  setCanvasFont(ctx, 700, 12);
  ctx.fillStyle = splitP > 0.4 || hlVert ? '#C2410C' : '#64748B';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(
    fitSingleLineText(ctx, cfg.rightSectionFormula, rightPanel.w - 8, 12),
    rightPanel.x + rightPanel.w / 2,
    rightPanel.y + rightPanel.h - 4,
  );
  ctx.restore();

  bboxes.push({
    id: 'cyl-cut-right-panel',
    role: 'graphic',
    x: rightPanel.x,
    y: rightPanel.y,
    w: rightPanel.w,
    h: rightPanel.h,
  });

  return bboxes;
}

// ============================================================================
// ⑳-B 柱体锯一刀向两侧拉开增面（+截面①、+截面②）
// ============================================================================

export interface CutAddFacesConfig {
  sectionLabelOne: string;
  sectionLabelTwo: string;
  dimensionTag: string;
  cutCountLabel: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

function rotateVec3XY(v: Vec3, yawRad: number, pitchRad: number): Vec3 {
  // 绕 Y 轴偏航（yaw），再绕 X 轴俯仰（pitch）
  const cy = Math.cos(yawRad);
  const sy = Math.sin(yawRad);
  const x1 = v.x * cy + v.z * sy;
  const z1 = -v.x * sy + v.z * cy;
  const cp = Math.cos(pitchRad);
  const sp = Math.sin(pitchRad);
  const y2 = v.y * cp - z1 * sp;
  const z2 = v.y * sp + z1 * cp;
  return { x: x1, y: y2, z: z2 };
}

function drawHalfBlock3D(
  ctx: CanvasRenderingContext2D,
  anchorX: number,
  anchorY: number,
  xMin: number,
  xMax: number,
  halfH: number,
  halfD: number,
  yawRad: number,
  pitchRad: number,
  cutFaceSide: 'right' | 'left',
  highlightCutFace: number,
): { cutFaceCenter: [number, number] } {
  // 局部 8 顶点：右-handed (X右, Y下, Z朝向屏幕外)
  const localVerts: Vec3[] = [
    { x: xMin, y: -halfH, z: -halfD }, // 0: back-top-left
    { x: xMax, y: -halfH, z: -halfD }, // 1: back-top-right
    { x: xMax, y: halfH, z: -halfD },  // 2: back-bot-right
    { x: xMin, y: halfH, z: -halfD },  // 3: back-bot-left
    { x: xMin, y: -halfH, z: halfD },  // 4: front-top-left
    { x: xMax, y: -halfH, z: halfD },  // 5: front-top-right
    { x: xMax, y: halfH, z: halfD },   // 6: front-bot-right
    { x: xMin, y: halfH, z: halfD },   // 7: front-bot-left
  ];

  const persp = 360;
  const worldVerts = localVerts.map((lv) => rotateVec3XY(lv, yawRad, pitchRad));
  const projVerts = worldVerts.map((wv) => {
    const s = persp / (persp - wv.z * 0.45);
    return [anchorX + wv.x * s, anchorY + wv.y * s] as [number, number];
  });

  // 6 面索引（绕序使法向朝外，在 Y向下/Z朝向观察者坐标系下叉积 z > 0 为正面可见）
  const faces: Array<{
    idx: [number, number, number, number];
    kind: 'cut' | 'prismTop' | 'prismFront' | 'prismSide';
  }> = [
    { idx: [4, 5, 6, 7], kind: 'prismFront' },                                  // 前面 (+Z)
    { idx: [1, 0, 3, 2], kind: 'prismSide' },                                   // 背面 (-Z)
    { idx: [0, 1, 5, 4], kind: 'prismTop' },                                    // 顶面 (-Y)
    { idx: [7, 6, 2, 3], kind: 'prismSide' },                                   // 底面 (+Y)
    { idx: [5, 1, 2, 6], kind: cutFaceSide === 'right' ? 'cut' : 'prismSide' }, // 右面 (+X)
    { idx: [0, 4, 7, 3], kind: cutFaceSide === 'left' ? 'cut' : 'prismSide' },  // 左面 (-X)
  ];

  // 计算每面中心深度并做简单背面剔除 + 画家深度排序
  const visibleFaces = faces
    .map((f) => {
      const p0 = worldVerts[f.idx[0]];
      const p1 = worldVerts[f.idx[1]];
      const p2 = worldVerts[f.idx[2]];
      const ux = p1.x - p0.x;
      const uy = p1.y - p0.y;
      const vx = p2.x - p0.x;
      const vy = p2.y - p0.y;
      // 屏幕坐标下 2D 有向面积判定正面朝向（因 Y 向下，顺时针/逆时针符号固定）
      const s0 = projVerts[f.idx[0]];
      const s1 = projVerts[f.idx[1]];
      const s2 = projVerts[f.idx[2]];
      const cross2D = (s1[0] - s0[0]) * (s2[1] - s0[1]) - (s1[1] - s0[1]) * (s2[0] - s0[0]);
      const avgZ = (worldVerts[f.idx[0]].z + worldVerts[f.idx[1]].z + worldVerts[f.idx[2]].z + worldVerts[f.idx[3]].z) / 4;
      // 检查真实 3D 叉积 z 分量：+Z 朝向观察者
      const cross3Z = ux * vy - uy * vx;
      return { f, avgZ, visible: cross3Z > 0 || cross2D > 0 };
    })
    .filter((entry) => entry.visible || entry.f.kind === 'cut')
    .sort((a, b) => a.avgZ - b.avgZ);

  let cutCenter: [number, number] = [anchorX, anchorY];

  for (const entry of visibleFaces) {
    const pts = entry.f.idx.map((k) => projVerts[k]);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    ctx.lineTo(pts[1][0], pts[1][1]);
    ctx.lineTo(pts[2][0], pts[2][1]);
    ctx.lineTo(pts[3][0], pts[3][1]);
    ctx.closePath();

    if (entry.f.kind === 'cut') {
      const glow = clamp01(highlightCutFace);
      ctx.fillStyle = glow > 0.1 ? '#FB923C' : '#FDE68A';
      ctx.fill();
      if (glow > 0.15) {
        ctx.strokeStyle = 'rgba(249, 115, 22, 0.42)';
        ctx.lineWidth = 4.5;
        ctx.stroke();
      }
      ctx.strokeStyle = glow > 0.15 ? '#C2410C' : '#B45309';
      ctx.lineWidth = 2;
      ctx.stroke();

      cutCenter = [
        (pts[0][0] + pts[1][0] + pts[2][0] + pts[3][0]) / 4,
        (pts[0][1] + pts[1][1] + pts[2][1] + pts[3][1]) / 4,
      ];
    } else if (entry.f.kind === 'prismTop') {
      ctx.fillStyle = '#FEF3C7';
      ctx.fill();
      ctx.strokeStyle = '#92400E';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    } else if (entry.f.kind === 'prismFront') {
      ctx.fillStyle = '#FDE68A';
      ctx.fill();
      ctx.strokeStyle = '#92400E';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    } else {
      ctx.fillStyle = '#FCD34D';
      ctx.fill();
      ctx.strokeStyle = '#92400E';
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }
    ctx.restore();
  }

  return { cutFaceCenter: cutCenter };
}

export function renderCuboidCutAddFaces(env: RenderEnv, cfg: CutAddFacesConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const sliceP = easeInOutCubic(progSec(tSec, 0.85, 2.05));
  const openP = easeInOutCubic(progSec(tSec, 2.1, 3.85));
  const badgeP = easeOutBack(progSec(tSec, 3.55, 4.45));

  const hlNewFaces = isHighlighted(env, 'newFaces');

  const topSpec = {
    id: 'cuboid-cut-top-status',
    text: cfg.topStatusAt(tSec),
    color: tSec < 2.1 ? '#DC2626' : '#EA580C',
  };
  const botSpec =
    tSec >= 4.2 || hlNewFaces
      ? {
          id: 'cuboid-cut-bot-summary',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const badgeStripH = 24;
  const solidBox: ZoneRect = {
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: Math.max(54, stage.h - badgeStripH - 4),
  };

  const cx = solidBox.x + solidBox.w / 2;
  const cy = solidBox.y + solidBox.h / 2 + 2;

  const halfL = clamp(Math.floor(solidBox.w * 0.21), 42, 74);
  const halfH = clamp(Math.floor(solidBox.h * 0.25), 16, 26);
  const halfD = clamp(Math.floor(halfH * 0.65), 11, 18);

  const maxGap = clamp(Math.floor(solidBox.w * 0.16), 34, 62);
  const gapHalf = lerp(0, maxGap / 2, hlNewFaces ? 1 : openP);
  const openYawRad = lerp(0, (25 * Math.PI) / 180, hlNewFaces ? 1 : openP);
  const pitchRad = (16 * Math.PI) / 180;

  // 在未切开前保持完整闭合透视感，随拉开展露左右鲜橙色完全相同截面
  const leftAnchorX = cx - gapHalf;
  const rightAnchorX = cx + gapHalf;

  // 注意：绕左块切面 x=0 与右块切面 x=0 分别朝向中心外偏航，使两片截面正对观众对称敞开
  const leftRes = drawHalfBlock3D(
    ctx,
    leftAnchorX,
    cy,
    -halfL,
    0,
    halfH,
    halfD,
    -openYawRad,
    pitchRad,
    'right',
    hlNewFaces ? 1 : openP,
  );
  const rightRes = drawHalfBlock3D(
    ctx,
    rightAnchorX,
    cy,
    0,
    halfL,
    halfH,
    halfD,
    openYawRad,
    pitchRad,
    'left',
    hlNewFaces ? 1 : openP,
  );

  // 切割面轨迹线在未拉开前从顶部下切中线
  if (tSec >= 0.75 && tSec < 2.35) {
    const cutLineAlpha = tSec < 2.05 ? 1 : clamp01(1 - (tSec - 2.05) / 0.3);
    const yTop = cy - halfH - 12;
    const yBot = cy + halfH + 10;
    const curY = lerp(yTop, yBot, sliceP);
    ctx.save();
    ctx.globalAlpha = cutLineAlpha;
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 2.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(cx, yTop);
    ctx.lineTo(cx, curY);
    ctx.stroke();
    ctx.setLineDash([]);

    // 锯齿/光点标记
    ctx.fillStyle = '#EF4444';
    ctx.beginPath();
    ctx.arc(cx, curY, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 未切开阶段标注锯刀位置或整体尺寸
  if (openP < 0.25) {
    ctx.save();
    setCanvasFont(ctx, 700, 12);
    ctx.fillStyle = '#92400E';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(cfg.dimensionTag, cx, solidBox.y + 3);
    ctx.restore();
  } else {
    ctx.save();
    setCanvasFont(ctx, 700, 12);
    ctx.fillStyle = '#DC2626';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(cfg.cutCountLabel, cx, solidBox.y + 2);
    ctx.restore();
  }

  bboxes.push({
    id: 'cuboid-cut-solids',
    role: 'graphic',
    x: solidBox.x,
    y: solidBox.y,
    w: solidBox.w,
    h: solidBox.h,
  });

  // 底部独立标签槽展示 +截面① 与 +截面②，并用虚线引导箭头指向各自橙色截面
  const effBadge = hlNewFaces ? 1 : clamp01(badgeP);
  if (effBadge > 0.08) {
    const slotGap = 12;
    const halfSlotW = Math.floor((stage.w - slotGap) / 2);
    const badgeY = solidBox.y + solidBox.h + 4;

    const p1 = planLabelCard(
      ctx,
      'cut-face-badge-1',
      cfg.sectionLabelOne,
      stage.x,
      halfSlotW,
      badgeY,
      'top',
      'right',
      '#EA580C',
      1,
      '#FFF7ED',
    );
    const p2 = planLabelCard(
      ctx,
      'cut-face-badge-2',
      cfg.sectionLabelTwo,
      stage.x + halfSlotW + slotGap,
      halfSlotW,
      badgeY,
      'top',
      'left',
      '#EA580C',
      1,
      '#FFF7ED',
    );

    ctx.save();
    ctx.globalAlpha = effBadge;
    ctx.strokeStyle = '#EA580C';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(p1.x + p1.w / 2, p1.y);
    ctx.lineTo(leftRes.cutFaceCenter[0], leftRes.cutFaceCenter[1]);
    ctx.moveTo(p2.x + p2.w / 2, p2.y);
    ctx.lineTo(rightRes.cutFaceCenter[0], rightRes.cutFaceCenter[1]);
    ctx.stroke();
    ctx.restore();

    drawPlannedLabelCard(ctx, p1, bboxes);
    drawPlannedLabelCard(ctx, p2, bboxes);
  }

  return bboxes;
}

// ============================================================================
// ㉑ 半圆量角器对准顶点量角与角分类 (ProtractorAngle)
// ============================================================================

export interface ProtractorAngleConfig {
  targetDeg: number; // 例如 65
  vertexLabel: string;
  rayALabel: string;
  rayBLabel: string;
  classificationText: string; // 例如 '锐角 (<90°)'
  alignHintText: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderProtractorAngle(env: RenderEnv, cfg: ProtractorAngleConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const dropP = easeInOutCubic(progSec(tSec, 0.7, 2.0));
  const alignP = easeOutCubic(progSec(tSec, 2.0, 2.65));
  const sweepP = easeInOutCubic(progSec(tSec, 2.65, 4.35));
  const classifyP = easeOutBack(progSec(tSec, 4.35, 5.15));

  const hlVertex = isHighlighted(env, 'vertexAlign');
  const hlDeg = isHighlighted(env, 'degree');
  const hlType = isHighlighted(env, 'angleType');

  const topSpec = {
    id: 'protractor-top-status',
    text: cfg.topStatusAt(tSec),
    color: tSec < 2.6 ? '#0284C7' : tSec < 4.4 ? '#EA580C' : '#059669',
  };
  const botSpec =
    tSec >= 4.5 || hlType
      ? {
          id: 'protractor-bot-summary',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const cardColW = clamp(Math.floor(stage.w * 0.31), 94, 128);
  const colGap = 8;
  const leftW = stage.w - cardColW - colGap;
  const leftBox: ZoneRect = { x: stage.x, y: stage.y, w: leftW, h: stage.h };

  // 半圆量角器半径与原点 O
  const oy = Math.round(leftBox.y + leftBox.h - 16);
  const ox = Math.round(leftBox.x + leftW * 0.43);
  const R = Math.max(
    40,
    Math.min(70, Math.floor((leftBox.h - 36) * 0.64), Math.floor((leftW - 52) * 0.39)),
  );
  const maxHover = Math.max(4, Math.min(9, Math.floor(oy - leftBox.y - R - 26)));
  const hoverOffset = lerp(maxHover, 0, dropP);

  const targetRad = (cfg.targetDeg * Math.PI) / 180;
  const rayLen = R + 22;

  ctx.save();
  // 1. 画出待测角 ∠AOB（底边 OA 水平向右，射线 OB 逆时针张开 targetDeg）
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox + rayLen, oy);
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox + Math.cos(-targetRad) * rayLen, oy + Math.sin(-targetRad) * rayLen);
  ctx.stroke();

  drawArrowhead(ctx, ox + rayLen, oy, 0, 5.5, '#1E293B');
  drawArrowhead(
    ctx,
    ox + Math.cos(-targetRad) * rayLen,
    oy + Math.sin(-targetRad) * rayLen,
    -targetRad,
    5.5,
    '#1E293B',
  );

  // O, A, B 字母标记（严格落在量角器外缘刻度之外）
  setCanvasFont(ctx, 700, 12);
  ctx.fillStyle = '#0F172A';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(cfg.vertexLabel, ox - 5, oy + 2);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(cfg.rayALabel, ox + rayLen + 3, oy);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(
    cfg.rayBLabel,
    ox + Math.cos(-targetRad) * rayLen + 2,
    oy + Math.sin(-targetRad) * rayLen - 2,
  );

  // 2. 扫出彩色扇形弧（从 0° 到 65°）
  const effSweep = hlDeg || hlType ? 1 : sweepP;
  if (effSweep > 0.02) {
    const curDeg = cfg.targetDeg * effSweep;
    const curRad = (curDeg * Math.PI) / 180;
    const sectorR = Math.round(R * 0.72);

    ctx.fillStyle = 'rgba(249, 115, 22, 0.28)';
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.arc(ox, oy, sectorR, 0, -curRad, true);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#EA580C';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(ox, oy, sectorR, 0, -curRad, true);
    ctx.stroke();

    // 扫掠指示针线
    ctx.strokeStyle = '#EA580C';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + Math.cos(-curRad) * (R - 2), oy + Math.sin(-curRad) * (R - 2));
    ctx.stroke();
  }

  // 3. 半透明 180° 量角器落位绘制
  const px = ox;
  const py = oy - hoverOffset;
  ctx.save();
  ctx.beginPath();
  ctx.arc(px, py, R, Math.PI, 0, false);
  ctx.closePath();
  ctx.fillStyle = 'rgba(224, 242, 254, 0.56)';
  ctx.fill();
  ctx.strokeStyle = '#0284C7';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  // 内半圆弧（经典双层透明量角器质感）
  ctx.beginPath();
  ctx.arc(px, py, R * 0.62, Math.PI, 0, false);
  ctx.strokeStyle = 'rgba(2, 132, 199, 0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // 90° 参考虚线（对比锐角 < 90°）
  ctx.save();
  ctx.setLineDash([3, 3]);
  ctx.strokeStyle = hlType ? '#059669' : 'rgba(2, 132, 199, 0.55)';
  ctx.lineWidth = hlType ? 1.8 : 1.1;
  ctx.beginPath();
  ctx.moveTo(px, py);
  ctx.lineTo(px, py - R);
  ctx.stroke();
  ctx.restore();

  // 每 5° 细刻度 + 每 10° 粗刻度 + 主要刻度数字 (>= 12px)
  for (let deg = 0; deg <= 180; deg += 5) {
    const rad = (-deg * Math.PI) / 180;
    const is30 = deg % 30 === 0;
    const is10 = deg % 10 === 0;
    const innerR = is30 ? R - 9 : is10 ? R - 6 : R - 3.5;
    ctx.strokeStyle = is30 ? '#0369A1' : '#38BDF8';
    ctx.lineWidth = is30 ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(px + Math.cos(rad) * innerR, py + Math.sin(rad) * innerR);
    ctx.lineTo(px + Math.cos(rad) * R, py + Math.sin(rad) * R);
    ctx.stroke();

    if (deg === 0 || deg === 30 || deg === 60 || deg === 90 || deg === 120 || deg === 150 || deg === 180) {
      const lblR = R + 6;
      const lx = px + Math.cos(rad) * lblR;
      const ly = py + Math.sin(rad) * lblR;
      setCanvasFont(ctx, 600, 12);
      ctx.fillStyle = deg === 90 ? '#059669' : '#0369A1';
      if (deg === 0) {
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText('0', px + R - 4, py - 2);
      } else if (deg === 180) {
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText('180', px - R + 4, py - 2);
      } else {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(String(deg), lx, ly + 1);
      }
    }
  }

  // 中心点十字准星 & 0°对齐线高亮
  const showAlign = alignP > 0.05 || hlVertex;
  if (showAlign) {
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(px, py, 5.5, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#2563EB';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px + R, py);
    ctx.stroke();
  }
  ctx.fillStyle = '#DC2626';
  ctx.beginPath();
  ctx.arc(px, py, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.restore();

  bboxes.push({
    id: 'protractor-stage-graphic',
    role: 'graphic',
    x: leftBox.x,
    y: leftBox.y,
    w: leftBox.w,
    h: leftBox.h,
  });

  // 4. 右侧放大读数卡 + 角分类卡（独立 BBox 零碰撞）
  const cardSlotX = leftBox.x + leftBox.w + colGap;
  const alignCard = planLabelCard(
    ctx,
    'protractor-align-card',
    cfg.alignHintText,
    cardSlotX,
    cardColW,
    stage.y + 4,
    'top',
    'center',
    '#0284C7',
    2,
  );
  drawPlannedLabelCard(ctx, alignCard, bboxes);

  if (effSweep > 0.25) {
    const liveDeg = Math.round(cfg.targetDeg * effSweep);
    const degCard = planLabelCard(
      ctx,
      'protractor-degree-card',
      `读数: ${liveDeg}°`,
      cardSlotX,
      cardColW,
      alignCard.y + alignCard.h + 6,
      'top',
      'center',
      '#EA580C',
      1,
      '#FFF7ED',
    );
    if (degCard.y + degCard.h <= stage.y + stage.h) {
      drawPlannedLabelCard(ctx, degCard, bboxes);

      if ((classifyP > 0.2 || hlType) && degCard.y + degCard.h + 28 <= stage.y + stage.h) {
        const typeCard = planLabelCard(
          ctx,
          'protractor-type-card',
          cfg.classificationText,
          cardSlotX,
          cardColW,
          degCard.y + degCard.h + 6,
          'top',
          'center',
          '#059669',
          2,
          '#ECFDF5',
        );
        if (typeCard.y + typeCard.h <= stage.y + stage.h) {
          drawPlannedLabelCard(ctx, typeCard, bboxes);
        }
      }
    }
  }

  return bboxes;
}

// ============================================================================
// ㉒-A 平面图形作高┐与剪拼：平行四边形左端直角三角形平移拼成长方形
// ============================================================================

export interface ParallelogramCutConfig {
  baseValue: number;
  heightValue: number;
  baseLabel: string;
  heightLabel: string;
  rectDimLabel: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderParallelogramCutDerive(
  env: RenderEnv,
  cfg: ParallelogramCutConfig,
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const altP = easeOutCubic(progSec(tSec, 0.9, 1.95));
  const cutFlashP = progSec(tSec, 2.0, 2.65);
  const slideP = easeInOutCubic(progSec(tSec, 2.65, 4.35));
  const doneP = easeOutCubic(progSec(tSec, 4.35, 5.2));

  const hlBaseHeight = isHighlighted(env, 'baseHeight');
  const hlRect = isHighlighted(env, 'rectArea');

  const topSpec = {
    id: 'para-top-status',
    text: cfg.topStatusAt(tSec),
    color: tSec < 2.6 ? '#DC2626' : tSec < 4.4 ? '#EA580C' : '#059669',
  };
  const botSpec =
    tSec >= 4.35 || hlRect
      ? {
          id: 'para-bot-summary',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  // 几何比例：底 = 6 单位，高 = 4 单位，水平错位 skew = 2 单位
  const baseUnits = 6;
  const heightUnits = 4;
  const skewUnits = 2;
  const totalWidthUnits = baseUnits + skewUnits;

  const unitPx = clamp(
    Math.min((stage.w - 36) / totalWidthUnits, (stage.h - 40) / heightUnits),
    11,
    24,
  );
  const basePx = baseUnits * unitPx;
  const heightPx = heightUnits * unitPx;
  const skewPx = skewUnits * unitPx;
  const totalW = basePx + skewPx;

  const x0 = Math.round(stage.x + (stage.w - totalW) / 2);
  const yBase = Math.round(stage.y + (stage.h + heightPx) / 2);
  const yTop = yBase - heightPx;
  const xCut = x0 + skewPx;

  ctx.save();
  // 1. 左侧直角三角形原始位置虚影（平移起手后保留）
  if (slideP > 0.03) {
    ctx.save();
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.beginPath();
    ctx.moveTo(x0, yBase);
    ctx.lineTo(xCut, yBase);
    ctx.lineTo(xCut, yTop);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // 2. 右侧不动的直角梯形部分
  ctx.fillStyle = hlRect ? 'rgba(16, 185, 129, 0.22)' : 'rgba(59, 130, 246, 0.18)';
  ctx.strokeStyle = doneP > 0.5 || hlRect ? '#059669' : '#2563EB';
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  ctx.moveTo(xCut, yBase);
  ctx.lineTo(x0 + basePx, yBase);
  ctx.lineTo(x0 + totalW, yTop);
  ctx.lineTo(xCut, yTop);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 3. 剪下并向右平移的直角三角形（总平移距离 = basePx）
  const dx = basePx * (hlRect ? 1 : slideP);
  ctx.fillStyle =
    doneP > 0.5 || hlRect
      ? 'rgba(16, 185, 129, 0.28)'
      : cutFlashP > 0.1
        ? 'rgba(249, 115, 22, 0.28)'
        : 'rgba(59, 130, 246, 0.22)';
  ctx.strokeStyle =
    doneP > 0.5 || hlRect ? '#059669' : cutFlashP > 0.1 ? '#EA580C' : '#2563EB';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x0 + dx, yBase);
  ctx.lineTo(xCut + dx, yBase);
  ctx.lineTo(xCut + dx, yTop);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 平移引导箭头
  if (slideP > 0.08 && slideP < 0.96) {
    const arrowY = Math.round((yTop + yBase) / 2);
    const ax0 = x0 + skewPx * 0.55;
    const ax1 = ax0 + dx;
    ctx.strokeStyle = '#EA580C';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(ax0, arrowY);
    ctx.lineTo(ax1, arrowY);
    ctx.stroke();
    drawArrowhead(ctx, ax1, arrowY, 0, 5.5, '#EA580C');
  }

  // 4. 红色垂线（高）与直角符号 ┐
  const effAlt = hlBaseHeight || hlRect ? 1 : altP;
  if (effAlt > 0.03) {
    const curAltBot = lerp(yTop, yBase, effAlt);
    ctx.save();
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = hlBaseHeight ? 2.8 : 2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(xCut, yTop);
    ctx.lineTo(xCut, curAltBot);
    ctx.stroke();
    ctx.restore();

    if (effAlt > 0.85) {
      drawRightAngleMark(ctx, xCut, yBase, 1, -1, 8, '#DC2626');
      setCanvasFont(ctx, 700, 12);
      const hLblW = Math.ceil(measureTextSafe(ctx, cfg.heightLabel, 12)) + 8;
      const hLblY = Math.round(yTop + heightPx * 0.42);
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.90)';
      roundRectPath(ctx, xCut + 4, hLblY - 9, hLblW, 18, 4);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#DC2626';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(cfg.heightLabel, xCut + 8, hLblY);
    }
  }

  // 5. 底边长度标注（保持底边长=6 不变）
  setCanvasFont(ctx, 700, 12);
  ctx.fillStyle = hlBaseHeight ? '#1D4ED8' : '#1E3A8A';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const labelBaseCenter = slideP > 0.65 || hlRect ? xCut + basePx / 2 : x0 + basePx / 2;
  ctx.fillText(cfg.baseLabel, labelBaseCenter, yBase + 4);

  // 拼接成完整长方形后高亮外轮廓
  if (doneP > 0.25 || hlRect) {
    ctx.save();
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 2.6;
    ctx.strokeRect(xCut, yTop, basePx, heightPx);

    setCanvasFont(ctx, 700, 12);
    ctx.fillStyle = '#047857';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(cfg.rectDimLabel, xCut + basePx / 2, yTop - 3);
    ctx.restore();
  }
  ctx.restore();

  bboxes.push({
    id: 'parallelogram-derive-graphic',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: stage.h,
  });

  return bboxes;
}

// ============================================================================
// ㉒-B 平面图形作高┐与倍拼：三角形复制绕斜边中点旋转 180° 拼成平行四边形
// ============================================================================

export interface TriangleDoubleConfig {
  baseValue: number;
  heightValue: number;
  baseLabel: string;
  heightLabel: string;
  halfRuleLabel: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

/**
 * 确定性计算二维点绕旋转中心 M 顺时针旋转 angleRad 后的坐标（屏幕 Y 向下）。
 */
export function rotatePoint2D(
  px: number,
  py: number,
  mx: number,
  my: number,
  angleRad: number,
): [number, number] {
  const dx = px - mx;
  const dy = py - my;
  const c = Math.cos(angleRad);
  const s = Math.sin(angleRad);
  return [mx + dx * c - dy * s, my + dx * s + dy * c];
}

export function renderTriangleDoubleDerive(
  env: RenderEnv,
  cfg: TriangleDoubleConfig,
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const altP = easeOutCubic(progSec(tSec, 0.8, 1.8));
  const cloneP = easeOutCubic(progSec(tSec, 1.85, 2.55));
  const rotP = easeInOutCubic(progSec(tSec, 2.6, 4.5));
  const doneP = easeOutCubic(progSec(tSec, 4.5, 5.25));

  const hlBaseHeight = isHighlighted(env, 'baseHeight');
  const hlHalf = isHighlighted(env, 'divideTwo');

  const topSpec = {
    id: 'tri-double-top-status',
    text: cfg.topStatusAt(tSec),
    color: tSec < 2.6 ? '#DC2626' : tSec < 4.5 ? '#EA580C' : '#059669',
  };
  const botSpec =
    tSec >= 4.4 || hlHalf
      ? {
          id: 'tri-double-bot-summary',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  // 原三角形顶点定义（单位坐标，B 在左下 (0,0)，C 在右下 (6,0)，A 在顶偏左 (2,4)）
  const baseU = 6;
  const heightU = 4;
  const topSkewU = 2;
  const midU_x = (topSkewU + baseU) / 2; // 4.0
  const midU_y = heightU / 2;            // 2.0
  const swingRadiusU = Math.hypot(midU_x, midU_y); // sqrt(20) ≈ 4.472

  // 严格保证顺时针旋转 0..180° 全过程在 stage 内（顶部留出圆弧高点，底部留出底标）
  const maxWidthU = baseU + topSkewU + 0.8;
  const maxUpFromBaseU = midU_y + swingRadiusU;
  const unitPx = clamp(
    Math.min((stage.w - 30) / maxWidthU, (stage.h - 24) / maxUpFromBaseU),
    9.5,
    18.5,
  );

  const totalFinalW = (baseU + topSkewU) * unitPx;
  const xB = Math.round(stage.x + (stage.w - totalFinalW) / 2);
  const yBase = Math.round(stage.y + stage.h - 19);

  const B: [number, number] = [xB, yBase];
  const C: [number, number] = [xB + baseU * unitPx, yBase];
  const A: [number, number] = [xB + topSkewU * unitPx, yBase - heightU * unitPx];
  const footH: [number, number] = [A[0], yBase];
  const M: [number, number] = [(A[0] + C[0]) / 2, (A[1] + C[1]) / 2];

  ctx.save();
  // 1. 原三角形 ABC（蓝色）
  ctx.fillStyle = 'rgba(37, 99, 235, 0.20)';
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(B[0], B[1]);
  ctx.lineTo(C[0], C[1]);
  ctx.lineTo(A[0], A[1]);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 2. 红色垂线（高）与直角符号 ┐
  const effAlt = hlBaseHeight || hlHalf ? 1 : altP;
  if (effAlt > 0.03) {
    const curY = lerp(A[1], footH[1], effAlt);
    ctx.save();
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = hlBaseHeight ? 2.6 : 1.8;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(A[0], A[1]);
    ctx.lineTo(footH[0], curY);
    ctx.stroke();
    ctx.restore();

    if (effAlt > 0.85) {
      drawRightAngleMark(ctx, footH[0], footH[1], 1, -1, 7, '#DC2626');
      setCanvasFont(ctx, 700, 12);
      const hLblW = Math.ceil(measureTextSafe(ctx, cfg.heightLabel, 12)) + 8;
      const hLblY = Math.round(lerp(A[1], footH[1], 0.36));
      const hLblRight = Math.round(footH[0] - 6);
      ctx.save();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      roundRectPath(ctx, hLblRight - hLblW + 2, hLblY - 9, hLblW, 18, 4);
      ctx.fill();
      ctx.restore();
      ctx.fillStyle = '#DC2626';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(cfg.heightLabel, hLblRight - 2, hLblY);
    }
  }

  // 3. 旋转轨迹圆弧 & 复制的半透明三角形绕斜边 AC 中点 M 顺时针旋转 180°
  const effRot = hlHalf ? 1 : rotP;
  const effClone = hlHalf ? 1 : cloneP;
  const thetaRad = Math.PI * effRot;

  if (effRot > 0.02) {
    const startAngle = Math.atan2(B[1] - M[1], B[0] - M[0]);
    const endAngle = startAngle + thetaRad;
    const radB = Math.hypot(B[0] - M[0], B[1] - M[1]);
    ctx.save();
    ctx.strokeStyle = '#EA580C';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(M[0], M[1], radB, startAngle, endAngle, false);
    ctx.stroke();
    ctx.restore();
  }

  if (effClone > 0.05) {
    const rA = rotatePoint2D(A[0], A[1], M[0], M[1], thetaRad);
    const rB = rotatePoint2D(B[0], B[1], M[0], M[1], thetaRad);
    const rC = rotatePoint2D(C[0], C[1], M[0], M[1], thetaRad);

    ctx.save();
    ctx.globalAlpha = effClone;
    ctx.fillStyle =
      doneP > 0.3 || hlHalf ? 'rgba(249, 115, 22, 0.25)' : 'rgba(251, 146, 60, 0.22)';
    ctx.strokeStyle = doneP > 0.3 || hlHalf ? '#EA580C' : '#F97316';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(rB[0], rB[1]);
    ctx.lineTo(rC[0], rC[1]);
    ctx.lineTo(rA[0], rA[1]);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // 旋转中心点 M
  if (effClone > 0.2 || effRot > 0.02) {
    ctx.fillStyle = '#DC2626';
    ctx.beginPath();
    ctx.arc(M[0], M[1], 4, 0, Math.PI * 2);
    ctx.fill();
    setCanvasFont(ctx, 700, 12);
    ctx.fillStyle = '#B45309';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('M', M[0] + 6, M[1]);
  }

  // 底边标注
  setCanvasFont(ctx, 700, 12);
  ctx.fillStyle = hlBaseHeight ? '#1D4ED8' : '#1E3A8A';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(cfg.baseLabel, (B[0] + C[0]) / 2, yBase + 3);

  // 倍拼完成后在右上净空区标注 ÷2 洞察
  if (doneP > 0.35 || hlHalf) {
    setCanvasFont(ctx, 700, 12);
    ctx.fillStyle = '#047857';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText(cfg.halfRuleLabel, stage.x + stage.w - 6, stage.y + 4);
  }
  ctx.restore();

  bboxes.push({
    id: 'triangle-double-graphic',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: stage.h,
  });

  return bboxes;
}

// ============================================================================
// ㉓ 圆面积推导：12 等份扇形展开上下咬合“化曲为直”拼成近似长方形
// ============================================================================

export interface CircleSectorRectConfig {
  sectorCount: number; // 默认 12
  halfCircumferenceLabel: string; // 如 '长 ≈ πr'
  radiusLabel: string;            // 如 '宽 = r'
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

/**
 * 计算 N 等份扇形上下交错咬合拼成近似长方形时的单齿弦宽与总长近似宽度。
 */
export function computeSectorInterlockGeometry(
  radiusPx: number,
  sectorCount = 12,
): { sectorAngleRad: number; chordWidth: number; approxRectWidth: number } {
  const halfN = Math.max(2, Math.floor(sectorCount / 2));
  const sectorAngleRad = (Math.PI * 2) / (halfN * 2);
  const chordWidth = 2 * radiusPx * Math.sin(sectorAngleRad / 2);
  const approxRectWidth = (halfN + 0.5) * chordWidth;
  return { sectorAngleRad, chordWidth, approxRectWidth };
}

export function renderCircleSectorToRect(
  env: RenderEnv,
  cfg: CircleSectorRectConfig,
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const unrollP = easeInOutCubic(progSec(tSec, 1.0, 2.55));
  const meshP = easeInOutCubic(progSec(tSec, 2.75, 4.45));
  const labelP = easeOutCubic(progSec(tSec, 4.45, 5.25));

  const hlRect = isHighlighted(env, 'rectApprox');

  const topSpec = {
    id: 'circle-rect-top-status',
    text: cfg.topStatusAt(tSec),
    color: tSec < 2.6 ? '#2563EB' : tSec < 4.5 ? '#EA580C' : '#059669',
  };
  const botSpec =
    tSec >= 4.45 || hlRect
      ? {
          id: 'circle-rect-bot-summary',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const totalN = Math.max(8, cfg.sectorCount % 2 === 0 ? cfg.sectorCount : cfg.sectorCount + 1);
  const halfN = totalN / 2; // 默认 6 上蓝 + 6 下橙

  // 确保圆形阶段 (2R) 与上下展开两排锯齿阶段 (2R + sepGap) 以及右方 '宽=r' 与下方 '长≈πr' 100% 落在 stage 内
  const R = clamp(
    Math.floor(Math.min((stage.h - 26) / 2.24, (stage.w - 72) / 4.1)),
    26,
    52,
  );
  const { sectorAngleRad, chordWidth, approxRectWidth } = computeSectorInterlockGeometry(R, totalN);
  const apothem = R * Math.cos(sectorAngleRad / 2);

  const cx = Math.round(stage.x + (stage.w - 34) / 2);
  const cy = Math.round(stage.y + (stage.h - 14) / 2);
  const rowLeft = cx - approxRectWidth / 2;
  const sepGap = 8;

  const effUnroll = hlRect ? 1 : unrollP;
  const effMesh = hlRect ? 1 : meshP;

  // 绘制单枚扇形（以顶点 apex 为圆心，中心角方向指向 midAngle）
  const drawSector = (
    apexX: number,
    apexY: number,
    midAngle: number,
    fillColor: string,
    strokeColor: string,
  ) => {
    ctx.beginPath();
    ctx.moveTo(apexX, apexY);
    ctx.arc(
      apexX,
      apexY,
      R,
      midAngle - sectorAngleRad / 2,
      midAngle + sectorAngleRad / 2,
      false,
    );
    ctx.closePath();
    ctx.fillStyle = fillColor;
    ctx.fill();
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.25;
    ctx.stroke();
  };

  ctx.save();
  // 上半圆 6 个蓝扇形（圆态中心角在 -π .. 0 间；展开成弧顶朝上 midAngle = -π/2，再向下咬合）
  for (let i = 0; i < halfN; i++) {
    const circleMid = -Math.PI + (i + 0.5) * sectorAngleRad;
    const rowApexX = rowLeft + (i + 0.5) * chordWidth;
    const sepApexY = cy - sepGap / 2;
    const meshApexY = cy + apothem / 2;

    const curApexX = lerp(cx, rowApexX, effUnroll);
    const baseApexY = lerp(cy, sepApexY, effUnroll);
    const curApexY = lerp(baseApexY, meshApexY, effMesh);
    const curMidAngle = lerp(circleMid, -Math.PI / 2, effUnroll);

    drawSector(
      curApexX,
      curApexY,
      curMidAngle,
      'rgba(59, 130, 246, 0.34)',
      '#1D4ED8',
    );
  }

  // 下半圆 6 个橙扇形（圆态中心角在 0 .. π 间；展开成弧底朝下 midAngle = +π/2，向右错半格再向上咬合）
  for (let j = 0; j < halfN; j++) {
    const circleMid = Math.PI - (j + 0.5) * sectorAngleRad; // 从左到右有序对应到排位
    const rowApexX = rowLeft + (j + 1.0) * chordWidth;
    const sepApexY = cy + sepGap / 2;
    const meshApexY = cy - apothem / 2;

    const curApexX = lerp(cx, rowApexX, effUnroll);
    const baseApexY = lerp(cy, sepApexY, effUnroll);
    const curApexY = lerp(baseApexY, meshApexY, effMesh);
    const curMidAngle = lerp(circleMid, Math.PI / 2, effUnroll);

    drawSector(
      curApexX,
      curApexY,
      curMidAngle,
      'rgba(249, 115, 22, 0.34)',
      '#C2410C',
    );
  }

  // 咬合拼成长方形后，叠加近似长方形外虚线框与 长≈πr、宽=r 标注
  const effLabel = hlRect ? 1 : labelP;
  if (effLabel > 0.08) {
    const rectTop = cy - apothem / 2;
    const rectBot = cy + apothem / 2;
    ctx.save();
    ctx.globalAlpha = effLabel;
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 1.9;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(rowLeft, rectTop, approxRectWidth, apothem);
    ctx.setLineDash([]);

    setCanvasFont(ctx, 700, 12);
    ctx.fillStyle = '#047857';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(cfg.halfCircumferenceLabel, rowLeft + approxRectWidth / 2, rectBot + 4);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(cfg.radiusLabel, rowLeft + approxRectWidth + 6, cy);
    ctx.restore();
  } else if (effUnroll < 0.15) {
    // 初始整圆阶段标出半径 r
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + R, cy);
    ctx.stroke();
    setCanvasFont(ctx, 700, 12);
    ctx.fillStyle = '#DC2626';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('r', cx + R + 5, cy);
  }
  ctx.restore();

  bboxes.push({
    id: 'circle-rect-graphic',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: stage.h,
  });

  return bboxes;
}

// ============================================================================
// ㉔-A 体积：排水法测量不规则固体体积（透明容器底 10×8，水位 5cm -> 7cm）
// ============================================================================

export interface WaterDisplacementConfig {
  lengthCm: number;       // 10
  widthCm: number;        // 8
  tankHeightCm: number;   // 10
  initialWaterCm: number; // 5
  finalWaterCm: number;   // 7
  baseDimLabel: string;
  riseHeightLabel: string;
  volumeResultLabel: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderWaterDisplacement(
  env: RenderEnv,
  cfg: WaterDisplacementConfig,
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const submergeP = easeInOutCubic(progSec(tSec, 1.4, 3.6));
  const deltaGlowP = easeOutCubic(progSec(tSec, 3.6, 4.7));

  const hlDelta = isHighlighted(env, 'deltaHeight');
  const hlVol = isHighlighted(env, 'immersedVol');

  const topSpec = {
    id: 'displace-top-status',
    text: cfg.topStatusAt(tSec),
    color: tSec < 2.0 ? '#2563EB' : tSec < 3.7 ? '#0284C7' : '#EA580C',
  };
  const botSpec =
    tSec >= 4.3 || hlVol
      ? {
          id: 'displace-bot-summary',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const cardColW = clamp(Math.floor(stage.w * 0.34), 96, 138);
  const colGap = 8;
  const tankSlotW = stage.w - cardColW - colGap;
  const tankBox: ZoneRect = { x: stage.x, y: stage.y, w: tankSlotW, h: stage.h };

  // 透明 3D 槽体容器尺寸
  const depthDx = clamp(Math.floor(tankSlotW * 0.10), 14, 24);
  const depthDy = Math.round(depthDx * 0.56);
  const frontW = clamp(Math.floor(tankSlotW - depthDx - 56), 72, 128);
  const frontH = clamp(Math.floor(tankBox.h - depthDy - 22), 54, 114);
  const leftX = Math.round(tankBox.x + 28);
  const botY = Math.round(tankBox.y + tankBox.h - 17);
  const topY = botY - frontH;

  const maxCm = Math.max(cfg.tankHeightCm, cfg.finalWaterCm + 1);
  const cmToPx = (cm: number) => (cm / maxCm) * frontH;

  const initWaterPx = cmToPx(cfg.initialWaterCm);
  const finalWaterPx = cmToPx(cfg.finalWaterCm);
  const curWaterPx = lerp(initWaterPx, finalWaterPx, submergeP);
  const initSurfaceY = botY - initWaterPx;
  const curSurfaceY = botY - curWaterPx;

  ctx.save();
  // 1. 容器后方虚线边（玻璃透明感）
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.72)';
  ctx.lineWidth = 1.1;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(leftX + depthDx, topY - depthDy);
  ctx.lineTo(leftX + depthDx, botY - depthDy);
  ctx.lineTo(leftX + frontW + depthDx, botY - depthDy);
  ctx.moveTo(leftX, botY);
  ctx.lineTo(leftX + depthDx, botY - depthDy);
  ctx.stroke();
  ctx.setLineDash([]);

  // 2. 底层稳定原液柱（0 .. initialWaterCm）
  const baseWaterTop = Math.max(curSurfaceY, initSurfaceY);
  ctx.fillStyle = 'rgba(56, 189, 248, 0.30)';
  ctx.fillRect(leftX, baseWaterTop, frontW, botY - baseWaterTop);
  ctx.beginPath();
  ctx.moveTo(leftX + frontW, baseWaterTop);
  ctx.lineTo(leftX + frontW + depthDx, baseWaterTop - depthDy);
  ctx.lineTo(leftX + frontW + depthDx, botY - depthDy);
  ctx.lineTo(leftX + frontW, botY);
  ctx.closePath();
  ctx.fillStyle = 'rgba(14, 165, 233, 0.24)';
  ctx.fill();

  // 3. 多面体浸没固体（从槽上方垂直沉入槽底）
  const solidR = clamp(Math.floor(Math.min(frontW * 0.20, initWaterPx * 0.42)), 10, 18);
  const solidCx = Math.round(leftX + frontW * 0.48 + depthDx * 0.32);
  const solidStartY = Math.max(tankBox.y + solidR + 2, topY - solidR + 2);
  const solidEndY = botY - solidR - depthDy * 0.35;
  const solidCy = lerp(solidStartY, solidEndY, submergeP);

  const solidPts: [number, number][] = [
    [solidCx - solidR * 1.05, solidCy + solidR * 0.2],
    [solidCx - solidR * 0.7, solidCy - solidR * 0.85],
    [solidCx + solidR * 0.35, solidCy - solidR * 0.95],
    [solidCx + solidR * 1.1, solidCy - solidR * 0.15],
    [solidCx + solidR * 0.75, solidCy + solidR * 0.8],
    [solidCx - solidR * 0.4, solidCy + solidR * 0.9],
  ];
  ctx.fillStyle = '#64748B';
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(solidPts[0][0], solidPts[0][1]);
  for (let i = 1; i < solidPts.length; i++) {
    ctx.lineTo(solidPts[i][0], solidPts[i][1]);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 浸没多面体表面几何亮面切分线
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(solidPts[1][0], solidPts[1][1]);
  ctx.lineTo(solidCx + 2, solidCy);
  ctx.lineTo(solidPts[3][0], solidPts[3][1]);
  ctx.moveTo(solidCx + 2, solidCy);
  ctx.lineTo(solidPts[5][0], solidPts[5][1]);
  ctx.stroke();

  // 4. 高亮上升液层 Δh（5cm -> 7cm，橙黄/琥珀高光层直观对应 V固 = V升）
  if (curSurfaceY < initSurfaceY - 0.8) {
    const deltaAlpha = hlDelta || hlVol ? 0.52 : lerp(0.32, 0.50, deltaGlowP);
    ctx.fillStyle = `rgba(245, 158, 11, ${deltaAlpha.toFixed(2)})`;
    ctx.fillRect(leftX, curSurfaceY, frontW, initSurfaceY - curSurfaceY);

    ctx.beginPath();
    ctx.moveTo(leftX + frontW, curSurfaceY);
    ctx.lineTo(leftX + frontW + depthDx, curSurfaceY - depthDy);
    ctx.lineTo(leftX + frontW + depthDx, initSurfaceY - depthDy);
    ctx.lineTo(leftX + frontW, initSurfaceY);
    ctx.closePath();
    ctx.fillStyle = `rgba(217, 119, 6, ${(deltaAlpha * 0.85).toFixed(2)})`;
    ctx.fill();
  }

  // 实时液面顶面平行四边形
  ctx.beginPath();
  ctx.moveTo(leftX, curSurfaceY);
  ctx.lineTo(leftX + frontW, curSurfaceY);
  ctx.lineTo(leftX + frontW + depthDx, curSurfaceY - depthDy);
  ctx.lineTo(leftX + depthDx, curSurfaceY - depthDy);
  ctx.closePath();
  ctx.fillStyle =
    submergeP > 0.3 ? 'rgba(251, 191, 36, 0.45)' : 'rgba(125, 211, 252, 0.50)';
  ctx.fill();
  ctx.strokeStyle = submergeP > 0.3 ? '#D97706' : '#0284C7';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // 5. 原水位 5cm 虚线基准与左侧刻度标注（5cm 向下对齐，7cm 向上对齐，永不碰撞）
  ctx.save();
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(leftX - 4, initSurfaceY);
  ctx.lineTo(leftX + frontW, initSurfaceY);
  ctx.stroke();
  ctx.restore();

  setCanvasFont(ctx, 700, 12);
  ctx.fillStyle = '#1D4ED8';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(`${cfg.initialWaterCm}`, leftX - 4, initSurfaceY + 1);

  if (submergeP > 0.4) {
    ctx.fillStyle = '#C2410C';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${cfg.finalWaterCm}`, leftX - 4, curSurfaceY - 1);
  }

  // 右侧 Δh 标尺
  if (deltaGlowP > 0.2 || hlDelta) {
    const dimX = leftX + frontW + depthDx + 6;
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(dimX, curSurfaceY - depthDy * 0.5);
    ctx.lineTo(dimX, initSurfaceY - depthDy * 0.5);
    ctx.stroke();
    setCanvasFont(ctx, 700, 12);
    ctx.fillStyle = '#DC2626';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `+${cfg.finalWaterCm - cfg.initialWaterCm}`,
      dimX + 3,
      (curSurfaceY + initSurfaceY) / 2 - depthDy * 0.5,
    );
  }

  // 6. 前方透明玻璃容器轮廓线
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.7;
  ctx.strokeRect(leftX, topY, frontW, frontH);
  ctx.beginPath();
  ctx.moveTo(leftX, topY);
  ctx.lineTo(leftX + depthDx, topY - depthDy);
  ctx.lineTo(leftX + frontW + depthDx, topY - depthDy);
  ctx.lineTo(leftX + frontW, topY);
  ctx.moveTo(leftX + frontW + depthDx, topY - depthDy);
  ctx.lineTo(leftX + frontW + depthDx, botY - depthDy);
  ctx.lineTo(leftX + frontW, botY);
  ctx.stroke();

  // 底面长宽标注
  setCanvasFont(ctx, 700, 12);
  ctx.fillStyle = '#334155';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(cfg.baseDimLabel, leftX + frontW / 2, botY + 3);
  ctx.restore();

  bboxes.push({
    id: 'displace-tank-graphic',
    role: 'graphic',
    x: tankBox.x,
    y: tankBox.y,
    w: tankBox.w,
    h: tankBox.h,
  });

  // 7. 右侧推导结果卡（独立 BBox 零碰撞）
  const cardX = tankBox.x + tankBox.w + colGap;
  const dimCard = planLabelCard(
    ctx,
    'displace-dim-card',
    cfg.riseHeightLabel,
    cardX,
    cardColW,
    stage.y + 6,
    'top',
    'center',
    '#D97706',
    2,
    '#FFFBEB',
  );
  drawPlannedLabelCard(ctx, dimCard, bboxes);

  if (deltaGlowP > 0.3 || hlVol) {
    const volCard = planLabelCard(
      ctx,
      'displace-vol-card',
      cfg.volumeResultLabel,
      cardX,
      cardColW,
      dimCard.y + dimCard.h + 6,
      'top',
      'center',
      '#059669',
      2,
      '#ECFDF5',
    );
    if (volCard.y + volCard.h <= stage.y + stage.h) {
      drawPlannedLabelCard(ctx, volCard, bboxes);
    }
  }

  return bboxes;
}

// ============================================================================
// ㉔-B 体积：等底等高圆锥向空圆柱连续倒水 3 次（V锥 = 1/3 V柱）
// ============================================================================

export interface ConeToCylinderConfig {
  coneLabel: string;
  cylinderLabel: string;
  equalBaseHeightLabel: string;
  pourFormulaLabel: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderConeToCylinderPour(
  env: RenderEnv,
  cfg: ConeToCylinderConfig,
): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const hlPour = isHighlighted(env, 'threePours');
  const hlRatio = isHighlighted(env, 'oneThird');

  // 3 次倾倒时段：[0.9, 2.3], [2.4, 3.8], [3.9, 5.3]
  const pourWindows: [number, number][] = [
    [0.9, 2.3],
    [2.4, 3.8],
    [3.9, 5.3],
  ];

  let activePourIdx = 0; // 0 表示未开始，1/2/3 表示第几轮
  let coneMove01 = 0;    // 0: 站在原地，1: 到达圆柱上方并倾斜倾倒
  let pourStreamOn = false;
  let coneWaterFrac = 1;
  let cylWaterFrac = 0;

  if (hlRatio) {
    activePourIdx = 3;
    cylWaterFrac = 1;
    coneWaterFrac = 1;
  } else {
    for (let i = 0; i < 3; i++) {
      const [w0, w1] = pourWindows[i];
      if (tSec < w0) break;
      activePourIdx = i + 1;
      if (tSec >= w1) {
        cylWaterFrac = (i + 1) / 3;
        coneMove01 = 0;
        coneWaterFrac = 1;
      } else {
        const u = (tSec - w0) / (w1 - w0); // 0..1 完整单次循环
        if (u < 0.25) {
          coneMove01 = easeInOutCubic(u / 0.25);
          coneWaterFrac = 1;
          cylWaterFrac = i / 3;
        } else if (u < 0.72) {
          const pu = (u - 0.25) / 0.47;
          coneMove01 = 1;
          pourStreamOn = true;
          coneWaterFrac = 1 - pu;
          cylWaterFrac = (i + pu) / 3;
        } else {
          const ru = (u - 0.72) / 0.28;
          coneMove01 = 1 - easeInOutCubic(ru);
          coneWaterFrac = easeOutCubic(ru);
          cylWaterFrac = (i + 1) / 3;
        }
        break;
      }
    }
  }

  const topSpec = {
    id: 'cone-cyl-top-status',
    text: cfg.topStatusAt(tSec),
    color: tSec < 0.9 ? '#2563EB' : tSec < 5.3 ? '#0284C7' : '#059669',
  };
  const botSpec =
    tSec >= 5.2 || hlRatio
      ? {
          id: 'cone-cyl-bot-summary',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const cardColW = clamp(Math.floor(stage.w * 0.30), 86, 126);
  const colGap = 8;
  const vesselBoxW = stage.w - cardColW - colGap;
  const vesselBox: ZoneRect = { x: stage.x, y: stage.y, w: vesselBoxW, h: stage.h };

  // 等底等高：同半径 R、同高度 H（底部为椭圆下弧留足 +ry+20px 安全空白，避免圆锥/圆柱文字压线）
  const R = clamp(Math.floor(Math.min(vesselBoxW * 0.12, vesselBox.h * 0.17)), 14, 23);
  const ry = Math.max(4.5, Math.round(R * 0.30));
  const H = clamp(Math.floor(vesselBox.h * 0.45), 38, 66);
  const baseY = Math.round(vesselBox.y + vesselBox.h - ry - 20);

  const coneRestCx = Math.round(vesselBox.x + vesselBoxW * 0.25);
  const cylCx = Math.round(vesselBox.x + vesselBoxW * 0.67);
  const cylTopY = baseY - H;

  ctx.save();
  // 等高参考虚线（仅在圆锥静置或结束后凸显等底等高）
  if (coneMove01 < 0.15) {
    ctx.save();
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
    ctx.lineWidth = 1.1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(coneRestCx, baseY - H);
    ctx.lineTo(cylCx, cylTopY);
    ctx.moveTo(coneRestCx, baseY + ry);
    ctx.lineTo(cylCx, baseY + ry);
    ctx.stroke();
    ctx.restore();
  }

  // 1. 右侧目标透明圆柱（带 1/3、2/3、3/3 刻度）
  const tierColors = [
    'rgba(56, 189, 248, 0.38)',
    'rgba(14, 165, 233, 0.44)',
    'rgba(2, 132, 199, 0.50)',
  ];
  for (let tier = 0; tier < 3; tier++) {
    const tLow = tier / 3;
    const tHigh = (tier + 1) / 3;
    if (cylWaterFrac <= tLow + 0.002) break;
    const fillHigh = Math.min(cylWaterFrac, tHigh);
    const y0 = baseY - fillHigh * H;
    const y1 = baseY - tLow * H;

    ctx.fillStyle = tierColors[tier];
    ctx.beginPath();
    ctx.moveTo(cylCx - R, y0);
    ctx.lineTo(cylCx - R, y1);
    ctx.ellipse(cylCx, y1, R, ry, 0, Math.PI, 0, true);
    ctx.lineTo(cylCx + R, y0);
    ctx.closePath();
    ctx.fill();
  }

  if (cylWaterFrac > 0.01) {
    const surfY = baseY - cylWaterFrac * H;
    ctx.beginPath();
    ctx.ellipse(cylCx, surfY, R, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(125, 211, 252, 0.62)';
    ctx.fill();
    ctx.strokeStyle = '#0284C7';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  // 圆柱外框
  ctx.strokeStyle = hlPour ? '#0284C7' : '#1E3A8A';
  ctx.lineWidth = hlPour ? 2.6 : 1.8;
  ctx.beginPath();
  ctx.moveTo(cylCx - R, cylTopY);
  ctx.lineTo(cylCx - R, baseY);
  ctx.ellipse(cylCx, baseY, R, ry, 0, Math.PI, 0, true);
  ctx.lineTo(cylCx + R, cylTopY);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(cylCx, cylTopY, R, ry, 0, 0, Math.PI * 2);
  ctx.stroke();

  // 圆柱右侧 1/3、2/3、3/3 刻度标签
  const tickFracs = [
    { f: 1 / 3, txt: '1/3' },
    { f: 2 / 3, txt: '2/3' },
    { f: 1, txt: '3/3' },
  ];
  setCanvasFont(ctx, 700, 12);
  for (const tf of tickFracs) {
    const ty = baseY - tf.f * H;
    const reached = cylWaterFrac >= tf.f - 0.02;
    ctx.strokeStyle = reached ? '#059669' : hlPour ? '#0284C7' : '#94A3B8';
    ctx.lineWidth = reached || hlPour ? 2.1 : 1.1;
    ctx.beginPath();
    ctx.moveTo(cylCx + R, ty);
    ctx.lineTo(cylCx + R + 5, ty);
    ctx.stroke();

    ctx.fillStyle = reached ? '#047857' : hlPour ? '#0284C7' : '#64748B';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(tf.txt, cylCx + R + 7, ty);
  }

  // 2. 倾倒水流弧（从圆锥倾倒嘴流向圆柱顶口）
  const conePivotX = lerp(coneRestCx, cylCx - R * 0.95, coneMove01);
  const tiltRad = lerp(0, (56 * Math.PI) / 180, coneMove01);
  const maxTiltHalfH = (H / 2) * Math.cos(tiltRad) + (R + ry) * Math.sin(tiltRad);
  const coneLiftY = lerp(
    baseY - H * 0.5,
    Math.max(vesselBox.y + maxTiltHalfH + 3, cylTopY - 4),
    coneMove01,
  );

  if (pourStreamOn) {
    const spoutX = conePivotX + 8;
    const spoutY = coneLiftY - 2;
    const targetY = baseY - cylWaterFrac * H;
    ctx.strokeStyle = '#0EA5E9';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(spoutX, spoutY);
    ctx.quadraticCurveTo(cylCx - 2, spoutY + 4, cylCx, targetY);
    ctx.stroke();
  }

  // 3. 左侧等底等高圆锥（围绕自身几何中心平移与倾倒旋转）
  ctx.save();
  ctx.translate(conePivotX, coneLiftY);
  ctx.rotate(tiltRad);
  const cTopY = -H * 0.5;
  const cBotY = H * 0.5;

  // 圆锥内部水量填充（按体积比立方根近似液面高度，视觉清澈）
  if (coneWaterFrac > 0.03) {
    const hRatio = Math.pow(clamp01(coneWaterFrac), 1 / 3);
    const wTopY = cBotY - H * hRatio;
    const wR = R * hRatio;
    ctx.fillStyle = 'rgba(14, 165, 233, 0.42)';
    ctx.beginPath();
    ctx.moveTo(-wR, cBotY);
    ctx.lineTo(0, wTopY);
    ctx.lineTo(wR, cBotY);
    ctx.closePath();
    ctx.fill();
  }

  ctx.strokeStyle = '#EA580C';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(-R, cBotY);
  ctx.lineTo(0, cTopY);
  ctx.lineTo(R, cBotY);
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(0, cBotY, R, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(251, 146, 60, 0.16)';
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // 底部分别标注：圆锥 / 圆柱（放置在椭圆底弧线正下方安全空白处 baseY + ry + 15px）
  setCanvasFont(ctx, 700, 12);
  ctx.fillStyle = '#C2410C';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(cfg.coneLabel, coneRestCx, baseY + ry + 15);
  ctx.fillStyle = '#1E3A8A';
  ctx.fillText(cfg.cylinderLabel, cylCx, baseY + ry + 15);
  ctx.restore();

  bboxes.push({
    id: 'cone-cyl-vessels-graphic',
    role: 'graphic',
    x: vesselBox.x,
    y: vesselBox.y,
    w: vesselBox.w,
    h: vesselBox.h,
  });

  // 右侧倾倒计数与结论卡
  const cardX = vesselBox.x + vesselBox.w + colGap;
  const countCard = planLabelCard(
    ctx,
    'cone-pour-count-card',
    activePourIdx === 0 ? cfg.equalBaseHeightLabel : `第 ${activePourIdx}/3 次倾倒`,
    cardX,
    cardColW,
    stage.y + 6,
    'top',
    'center',
    hlPour || activePourIdx > 0 ? '#0284C7' : '#64748B',
    2,
    '#F0F9FF',
  );
  drawPlannedLabelCard(ctx, countCard, bboxes);

  if (cylWaterFrac >= 0.32 || hlRatio) {
    const ratioCard = planLabelCard(
      ctx,
      'cone-pour-ratio-card',
      cfg.pourFormulaLabel,
      cardX,
      cardColW,
      countCard.y + countCard.h + 6,
      'top',
      'center',
      '#059669',
      2,
      '#ECFDF5',
    );
    if (ratioCard.y + ratioCard.h <= stage.y + stage.h) {
      drawPlannedLabelCard(ctx, ratioCard, bboxes);
    }
  }

  return bboxes;
}

// ============================================================================
// ㉕-A 对称与方格平移：轴对称等距找对称点连线补全
// ============================================================================

export interface GridPoint2D {
  x: number;
  y: number;
}

export interface AxialSymmetryConfig {
  gridCols: number; // 例如 10（对称轴在 x=5）
  gridRows: number; // 例如 7
  axisCol: number;  // 例如 5
  halfPolyVertices: GridPoint2D[]; // 左侧半棵闭合轮廓点（含轴上起止点）
  keyTraceVertexIndices: number[]; // 需要打虚线量格的关键顶点索引
  stepCards: [string, string];
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderAxialSymmetry(env: RenderEnv, cfg: AxialSymmetryConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const traceP = easeInOutCubic(progSec(tSec, 0.85, 3.2));
  const connectP = easeInOutCubic(progSec(tSec, 3.25, 4.95));
  const hlAxis = isHighlighted(env, 'symAxis');
  const hlMirror = isHighlighted(env, 'mirrorHalf');

  const topSpec = {
    id: 'sym-top-status',
    text: cfg.topStatusAt(tSec),
    color: tSec < 3.2 ? '#DC2626' : '#059669',
  };
  const botSpec =
    tSec >= 4.7 || hlMirror
      ? {
          id: 'sym-bot-summary',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const colGap = 8;
  const rightCardW = clamp(Math.floor(stage.w * 0.34), 96, 140);
  const leftAreaW = stage.w - rightCardW - colGap;
  const cell = clamp(
    Math.floor(Math.min((leftAreaW - 14) / cfg.gridCols, (stage.h - 14) / cfg.gridRows)),
    12,
    24,
  );
  const gridPxW = cfg.gridCols * cell;
  const gridPxH = cfg.gridRows * cell;
  const gridBoxW = Math.max(gridPxW + 14, leftAreaW);
  const gx0 = Math.round(stage.x + (gridBoxW - gridPxW) / 2);
  const gy0 = Math.round(stage.y + (stage.h - gridPxH) / 2);

  const toScreen = (gx: number, gy: number): [number, number] => [
    gx0 + gx * cell,
    gy0 + gy * cell,
  ];

  ctx.save();
  // 方格纸底框
  ctx.fillStyle = '#FFFFFF';
  roundRectPath(ctx, stage.x, stage.y, gridBoxW, stage.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  for (let c = 0; c <= cfg.gridCols; c++) {
    const x = gx0 + c * cell;
    ctx.beginPath();
    ctx.moveTo(x, gy0);
    ctx.lineTo(x, gy0 + gridPxH);
    ctx.stroke();
  }
  for (let r = 0; r <= cfg.gridRows; r++) {
    const y = gy0 + r * cell;
    ctx.beginPath();
    ctx.moveTo(gx0, y);
    ctx.lineTo(gx0 + gridPxW, y);
    ctx.stroke();
  }

  // 竖直红色对称轴虚线
  const axisX = gx0 + cfg.axisCol * cell;
  ctx.save();
  ctx.strokeStyle = hlAxis ? '#B91C1C' : '#DC2626';
  ctx.lineWidth = hlAxis ? 3 : 2.1;
  ctx.setLineDash([5, 3]);
  ctx.beginPath();
  ctx.moveTo(axisX, gy0 - 3);
  ctx.lineTo(axisX, gy0 + gridPxH + 3);
  ctx.stroke();
  ctx.restore();

  // 左侧原图形轮廓
  const leftScreenPts = cfg.halfPolyVertices.map((pt) => toScreen(pt.x, pt.y));
  ctx.fillStyle = 'rgba(37, 99, 235, 0.24)';
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(leftScreenPts[0][0], leftScreenPts[0][1]);
  for (let i = 1; i < leftScreenPts.length; i++) {
    ctx.lineTo(leftScreenPts[i][0], leftScreenPts[i][1]);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 等距点划线定位对称点（左距 d 格 -> 右数 d 格）
  const mirrorVertices = cfg.halfPolyVertices.map((pt) => ({
    x: 2 * cfg.axisCol - pt.x,
    y: pt.y,
  }));
  const mirrorScreenPts = mirrorVertices.map((pt) => toScreen(pt.x, pt.y));

  const effTrace = hlMirror ? 1 : traceP;
  const nTraces = cfg.keyTraceVertexIndices.length;
  for (let tIdx = 0; tIdx < nTraces; tIdx++) {
    const vIdx = cfg.keyTraceVertexIndices[tIdx];
    const localP = clamp01(effTrace * nTraces - tIdx);
    if (localP <= 0.02) continue;
    const lp = cfg.halfPolyVertices[vIdx];
    const mp = mirrorVertices[vIdx];
    const [lx, ly] = toScreen(lp.x, lp.y);
    const [mx, my] = toScreen(mp.x, mp.y);
    const curX = lerp(lx, mx, localP);

    ctx.save();
    ctx.strokeStyle = '#EA580C';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(curX, my);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#2563EB';
    ctx.beginPath();
    ctx.arc(lx, ly, 3.2, 0, Math.PI * 2);
    ctx.fill();

    if (localP > 0.92) {
      ctx.fillStyle = '#059669';
      ctx.beginPath();
      ctx.arc(mx, my, 3.8, 0, Math.PI * 2);
      ctx.fill();

      // 最外侧关键点标示对称距 "3"
      const distGrids = Math.abs(cfg.axisCol - lp.x);
      if (tIdx === 1 && distGrids >= 2) {
        setCanvasFont(ctx, 700, 12);
        ctx.fillStyle = '#C2410C';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`${distGrids}格`, (lx + axisX) / 2, ly - 1);
        ctx.fillText(`${distGrids}格`, (axisX + mx) / 2, my - 1);
      }
    }
  }

  // 右侧顺次连线补全对称图形
  const effConnect = hlMirror ? 1 : connectP;
  if (effConnect > 0.02) {
    const segCount = mirrorScreenPts.length - 1;
    const totalSegProgress = effConnect * segCount;
    ctx.save();
    if (effConnect >= 0.96) {
      ctx.fillStyle = 'rgba(16, 185, 129, 0.26)';
      ctx.beginPath();
      ctx.moveTo(mirrorScreenPts[0][0], mirrorScreenPts[0][1]);
      for (let i = 1; i < mirrorScreenPts.length; i++) {
        ctx.lineTo(mirrorScreenPts[i][0], mirrorScreenPts[i][1]);
      }
      ctx.closePath();
      ctx.fill();
    }

    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(mirrorScreenPts[0][0], mirrorScreenPts[0][1]);
    for (let i = 0; i < segCount; i++) {
      const segP = clamp01(totalSegProgress - i);
      if (segP <= 0) break;
      const p0 = mirrorScreenPts[i];
      const p1 = mirrorScreenPts[i + 1];
      ctx.lineTo(lerp(p0[0], p1[0], segP), lerp(p0[1], p1[1], segP));
    }
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  bboxes.push({
    id: 'sym-grid-graphic',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: gridBoxW,
    h: stage.h,
  });

  // 右侧说明卡
  const cardX = stage.x + gridBoxW + colGap;
  const availCardW = stage.x + stage.w - cardX;
  const c1 = planLabelCard(
    ctx,
    'sym-rule-card-1',
    cfg.stepCards[0],
    cardX,
    availCardW,
    stage.y + 4,
    'top',
    'left',
    '#DC2626',
    2,
    '#FEF2F2',
  );
  drawPlannedLabelCard(ctx, c1, bboxes);

  if (effConnect > 0.1 || effTrace > 0.4) {
    const c2 = planLabelCard(
      ctx,
      'sym-rule-card-2',
      cfg.stepCards[1],
      cardX,
      availCardW,
      c1.y + c1.h + 6,
      'top',
      'left',
      '#059669',
      2,
      '#ECFDF5',
    );
    if (c2.y + c2.h <= stage.y + stage.h) {
      drawPlannedLabelCard(ctx, c2, bboxes);
    }
  }

  return bboxes;
}

// ============================================================================
// ㉕-B 对称与方格平移：多边形标识向右平移 5 格（保留虚影 + 5 段跳弧对应点数格）
// ============================================================================

export interface GridTranslateConfig {
  gridCols: number;         // 10
  gridRows: number;         // 5
  shiftRightGrids: number;  // 5
  gapTrapGrids: number;     // 3（原图与目标图之间中间空隙格数，防误数）
  pivotVertex: GridPoint2D; // 例如 { x: 1, y: 1 } 对应顶点
  stemBottom: GridPoint2D;  // { x: 1, y: 4 }
  markerPolygon: GridPoint2D[]; // 三角面顶点 [{x:1,y:1},{x:3,y:2},{x:1,y:3}]
  ruleCards: [string, string];
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderGridTranslate(env: RenderEnv, cfg: GridTranslateConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const slideP = easeInOutCubic(progSec(tSec, 0.9, 3.1));
  const hopP = progSec(tSec, 3.15, 4.95);
  const trapP = easeOutCubic(progSec(tSec, 4.95, 5.55));

  const hlHops = isHighlighted(env, 'hopCount');
  const hlTrap = isHighlighted(env, 'noGapTrap');

  const topSpec = {
    id: 'trans-top-status',
    text: cfg.topStatusAt(tSec),
    color: tSec < 3.1 ? '#2563EB' : tSec < 5.0 ? '#EA580C' : '#059669',
  };
  const botSpec =
    tSec >= 4.7 || hlHops || hlTrap
      ? {
          id: 'trans-bot-summary',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const colGap = 8;
  const rightCardW = clamp(Math.floor(stage.w * 0.34), 96, 144);
  const leftAreaW = stage.w - rightCardW - colGap;

  // 在网格上方保留 20px 净空以完整包住 1..5 跳弧与数字，底部保留 18px 净空包住空隙警示，确保绝不越出方格框
  const topArcHeadroom = 20;
  const botTrapHeadroom = 18;
  const cell = clamp(
    Math.floor(
      Math.min(
        (leftAreaW - 14) / cfg.gridCols,
        (stage.h - topArcHeadroom - botTrapHeadroom) / cfg.gridRows,
      ),
    ),
    11,
    24,
  );
  const gridPxW = cfg.gridCols * cell;
  const gridPxH = cfg.gridRows * cell;
  const gridBoxW = Math.max(gridPxW + 14, leftAreaW);
  const gx0 = Math.round(stage.x + (gridBoxW - gridPxW) / 2);
  const gy0 = Math.round(
    stage.y + topArcHeadroom + (stage.h - topArcHeadroom - botTrapHeadroom - gridPxH) / 2,
  );

  const toScreen = (gx: number, gy: number): [number, number] => [
    gx0 + gx * cell,
    gy0 + gy * cell,
  ];

  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  roundRectPath(ctx, stage.x, stage.y, gridBoxW, stage.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  for (let c = 0; c <= cfg.gridCols; c++) {
    const x = gx0 + c * cell;
    ctx.beginPath();
    ctx.moveTo(x, gy0);
    ctx.lineTo(x, gy0 + gridPxH);
    ctx.stroke();
  }
  for (let r = 0; r <= cfg.gridRows; r++) {
    const y = gy0 + r * cell;
    ctx.beginPath();
    ctx.moveTo(gx0, y);
    ctx.lineTo(gx0 + gridPxW, y);
    ctx.stroke();
  }

  // 绘制多边形图形辅助函数
  const drawMarkerPolyAtOffset = (shiftGrids: number, ghost: boolean) => {
    const [pTopX, pTopY] = toScreen(cfg.pivotVertex.x + shiftGrids, cfg.pivotVertex.y);
    const [pBotX, pBotY] = toScreen(cfg.stemBottom.x + shiftGrids, cfg.stemBottom.y);
    const polyPts = cfg.markerPolygon.map((pt) => toScreen(pt.x + shiftGrids, pt.y));

    ctx.save();
    if (ghost) {
      ctx.setLineDash([4, 3]);
      ctx.fillStyle = 'rgba(37, 99, 235, 0.10)';
      ctx.strokeStyle = '#60A5FA';
    } else {
      ctx.fillStyle = 'rgba(16, 185, 129, 0.34)';
      ctx.strokeStyle = '#059669';
    }
    ctx.lineWidth = ghost ? 1.5 : 2.1;
    ctx.beginPath();
    ctx.moveTo(polyPts[0][0], polyPts[0][1]);
    for (let i = 1; i < polyPts.length; i++) {
      ctx.lineTo(polyPts[i][0], polyPts[i][1]);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(pTopX, pTopY);
    ctx.lineTo(pBotX, pBotY);
    ctx.strokeStyle = ghost ? '#60A5FA' : '#1E3A8A';
    ctx.lineWidth = ghost ? 1.8 : 2.4;
    ctx.stroke();
    ctx.setLineDash([]);

    // 对应顶点高亮圆点
    ctx.fillStyle = ghost ? '#2563EB' : '#EA580C';
    ctx.beginPath();
    ctx.arc(pTopX, pTopY, ghost ? 3.5 : 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  // 原位置虚影（始终保留，平移起手后清晰对比）
  drawMarkerPolyAtOffset(0, slideP > 0.04 || hlHops || hlTrap);

  // 目标位置图形向右平滑平移 5 格
  const curShift = (hlHops || hlTrap ? 1 : slideP) * cfg.shiftRightGrids;
  if (curShift > 0.02) {
    drawMarkerPolyAtOffset(curShift, false);
  }

  // 对应顶点之间逐格跳弧（1, 2, 3, 4, 5）强调“数对应点距离”
  const effHop = hlHops || hlTrap ? 1 : hopP;
  if (effHop > 0.02) {
    const hopFloat = effHop * cfg.shiftRightGrids;
    const archH = Math.min(14, Math.max(9, cell * 0.72));
    for (let h = 0; h < cfg.shiftRightGrids; h++) {
      const segP = clamp01(hopFloat - h);
      if (segP <= 0.02) break;
      const [xA, yA] = toScreen(cfg.pivotVertex.x + h, cfg.pivotVertex.y);
      const [xB, yB] = toScreen(cfg.pivotVertex.x + h + 1, cfg.pivotVertex.y);
      const midX = (xA + xB) / 2;
      const ctrlY = yA - archH;

      ctx.strokeStyle = hlHops ? '#DC2626' : '#EA580C';
      ctx.lineWidth = hlHops ? 2.2 : 1.7;
      ctx.beginPath();
      ctx.moveTo(xA, yA);
      // 用分段采样绘制渐进二次贝塞尔弧，保持连续 60fps 推进
      const steps = 10;
      const maxK = Math.max(1, Math.round(steps * segP));
      for (let k = 1; k <= maxK; k++) {
        const u = (k / steps) * segP;
        const bx = (1 - u) * (1 - u) * xA + 2 * (1 - u) * u * midX + u * u * xB;
        const by = (1 - u) * (1 - u) * yA + 2 * (1 - u) * u * ctrlY + u * u * yB;
        ctx.lineTo(bx, by);
      }
      ctx.stroke();

      if (segP > 0.72) {
        setCanvasFont(ctx, 700, 12);
        ctx.fillStyle = '#C2410C';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(String(h + 1), midX, yA - archH * 0.58 - 2);
      }
    }
  }

  // 警示“不数中间空隙 3 格”
  if (trapP > 0.25 || hlTrap) {
    const gapStartCol = cfg.pivotVertex.x + 2; // 原图最右端 x=3
    const gapEndCol = cfg.pivotVertex.x + cfg.shiftRightGrids; // 新图基准竖边 x=6
    const [gxStart, gyBot] = toScreen(gapStartCol, cfg.stemBottom.y);
    const [gxEnd] = toScreen(gapEndCol, cfg.stemBottom.y);
    const bracketY = gyBot + 3;

    ctx.save();
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(gxStart, bracketY - 2);
    ctx.lineTo(gxStart, bracketY);
    ctx.lineTo(gxEnd, bracketY);
    ctx.lineTo(gxEnd, bracketY - 2);
    ctx.stroke();

    setCanvasFont(ctx, 600, 12);
    ctx.fillStyle = '#DC2626';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`空隙${cfg.gapTrapGrids}≠5`, (gxStart + gxEnd) / 2, bracketY + 1);
    ctx.restore();
  }
  ctx.restore();

  bboxes.push({
    id: 'trans-grid-graphic',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: gridBoxW,
    h: stage.h,
  });

  // 右侧说明卡
  const cardX = stage.x + gridBoxW + colGap;
  const availCardW = stage.x + stage.w - cardX;
  const c1 = planLabelCard(
    ctx,
    'trans-rule-card-1',
    cfg.ruleCards[0],
    cardX,
    availCardW,
    stage.y + 4,
    'top',
    'left',
    '#EA580C',
    2,
    '#FFF7ED',
  );
  drawPlannedLabelCard(ctx, c1, bboxes);

  if (effHop > 0.1 || trapP > 0.1) {
    const c2 = planLabelCard(
      ctx,
      'trans-rule-card-2',
      cfg.ruleCards[1],
      cardX,
      availCardW,
      c1.y + c1.h + 6,
      'top',
      'left',
      '#DC2626',
      2,
      '#FEF2F2',
    );
    if (c2.y + c2.h <= stage.y + stage.h) {
      drawPlannedLabelCard(ctx, c2, bboxes);
    }
  }

  return bboxes;
}
