/**
 * 标准黑板画图工具箱 · 图元渲染引擎 B（纯数学/几何/统计/图论/空间投影参数化确定性渲染器）
 *
 * 覆盖 6 类标准图元（共 12 个通用子模式）：
 * - ④ number_line_shape_2d : 平面多边形拼接周长消隐 / 动态刻度数轴多轨跳格
 * - ⑧ measure_dial         : 等式天平同减同除平衡变换 / 圆形刻度表盘双扇形跨整点扫掠
 * - ⑨ chart_bar_line       : 条形统计图移多补少均值配平 / 复式折线统计图逐点连线与极差标注
 * - ⑪ relation_graph_venn  : 集合韦恩椭圆平移交集容斥 / 二分图完全配对贝塞尔连线
 * - ⑫ coord_grid_plane     : 直角坐标网格刚体绕点旋转 / 十字方向标方位角量角与比例尺分段射线
 * - ⑭ solid_voxel_3d       : 等轴测三维体素堆叠与正上左三视图投影 / 三维圆柱底面分离与侧面平铺展开
 */

export interface BBoxItem {
  id: string;
  role: 'pill' | 'graphic' | 'label' | 'formula' | 'zoneBadge' | 'gate';
  x: number;
  y: number;
  w: number;
  h: number;
  ignoreCollisionWith?: string[];
}

export interface ZoneRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RenderEnv {
  ctx: CanvasRenderingContext2D;
  zoneB: ZoneRect;
  timeMs: number; // 0 .. durationMs (6000ms)
  durationMs: number;
  stressMode: boolean;
  showBBox: boolean;
  subMode?: string;
  highlightGroup?: string | null;
  gateState?: { resolved: boolean; selectedOption?: number | null };
}

export interface FormulaToken {
  text: string;
  color?: string;
  group?: string;
  pill?: boolean;
}

export interface FormulaRowSpec {
  unlockMs: number;
  prefix: string;
  tokens: FormulaToken[];
}

export interface PrimitiveSampleDescriptor {
  id:
    | 'number_line_shape_2d' // orderNo: 4
    | 'measure_dial'         // orderNo: 8
    | 'chart_bar_line'       // orderNo: 9
    | 'relation_graph_venn'  // orderNo: 11
    | 'coord_grid_plane'     // orderNo: 12
    | 'solid_voxel_3d';      // orderNo: 14
  orderNo: number;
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
// 纯函数确定性数学与缓动工具（零全局可变状态、零随机数、零系统时钟依赖）
// ============================================================================

const FONT_STACK = '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
const SAFE_INNER_PAD = 8;

export function clamp(v: number, lo: number, hi: number): number {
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

export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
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

export function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  fontSizePx = 12,
  maxLines = 3,
): string[] {
  if (!text) return [''];
  const safeMax = Math.max(36, maxWidth);
  if (measureTextSafe(ctx, text, fontSizePx) <= safeMax) {
    return [text];
  }
  const rawLines: string[] = [];
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = cur + ch;
    if (cur.length > 0 && measureTextSafe(ctx, next, fontSizePx) > safeMax) {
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
  while (last.length > 1 && measureTextSafe(ctx, last + '…', fontSizePx) > safeMax) {
    last = last.slice(0, -1);
  }
  trimmed[maxLines - 1] = last + '…';
  return trimmed;
}

interface SafeStageBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

function getSafeZoneBounds(env: RenderEnv): SafeStageBounds {
  const badgeTopExtra = env.showBBox && env.zoneB.h >= 180 ? 14 : 0;
  const x = env.zoneB.x + SAFE_INNER_PAD;
  const y = env.zoneB.y + SAFE_INNER_PAD + badgeTopExtra;
  const w = Math.max(120, env.zoneB.w - SAFE_INNER_PAD * 2);
  const h = Math.max(96, env.zoneB.h - SAFE_INNER_PAD * 2 - badgeTopExtra);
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
  ctx.font = `600 12px ${FONT_STACK}`;
  const innerMaxW = Math.max(36, slotW - 14);
  const lines = wrapTextLines(ctx, text, innerMaxW, 12, maxLines);
  let textW = 0;
  for (let i = 0; i < lines.length; i++) {
    textW = Math.max(textW, measureTextSafe(ctx, lines[i], 12));
  }
  ctx.restore();

  const w = Math.min(slotW, Math.max(38, Math.ceil(textW + 14)));
  const h = lines.length * 15 + 8;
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
): BBoxItem {
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  roundRectPath(ctx, plan.x, plan.y, plan.w, plan.h, 6);
  ctx.fill();
  ctx.strokeStyle = plan.accentColor;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = plan.accentColor;
  ctx.font = `600 12px ${FONT_STACK}`;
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
  safe: SafeStageBounds,
  topSpec: { id: string; text: string; color: string } | null,
  botSpec: { id: string; text: string; color: string } | null,
): {
  topPlan: MeasuredLabelPlan | null;
  botPlan: MeasuredLabelPlan | null;
  stage: SafeStageBounds;
} {
  const maxLines = safe.h < 168 ? 2 : 2;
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

  const gap = 6;
  const stageTop = topPlan ? topPlan.y + topPlan.h + gap : safe.y;
  const stageBottom = botPlan ? botPlan.y - gap : safe.y + safe.h;
  const stageH = Math.max(44, stageBottom - stageTop);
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
  return !!env.highlightGroup && (env.highlightGroup === group || env.highlightGroup === 'all');
}

export function detectBBoxCollisions(items: BBoxItem[], tolerancePx = 0.5): [string, string][] {
  const pairs: [string, string][] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (
        a.ignoreCollisionWith?.includes(b.id) ||
        b.ignoreCollisionWith?.includes(a.id)
      ) {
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
// ④-A 平面多边形靠拢合并与外围周长描边 (PolygonMerge)
// ============================================================================

export interface PolygonMergeConfig {
  sideLengthLabel: string;
  outerEdgeCount: number;
  initialPromptText: string;
  seamHiddenText: string;
  tracingProgressTemplate: (currentEdge: number, totalEdges: number) => string;
  tracedCompleteText: string;
}

export function renderPolygonMerge(env: RenderEnv, cfg: PolygonMergeConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const mergeP = easeInOutCubic(prog(tSec, 1.4, 2.9));
  const seamP = prog(tSec, 2.9, 4.3);
  const traceP = easeInOutCubic(prog(tSec, 4.3, 5.55));

  const hlSide = isHighlighted(env, 'side');
  const hlSeam = isHighlighted(env, 'seam');
  const hlPerim = isHighlighted(env, 'perim');

  const topSpec =
    seamP > 0.04
      ? { id: 'poly-top-label', text: cfg.seamHiddenText, color: '#DC2626' }
      : { id: 'poly-top-label', text: cfg.initialPromptText, color: '#2563EB' };

  const totalEdges = Math.max(4, cfg.outerEdgeCount);
  const fullTraced = traceP >= 0.995 || hlPerim;
  const currentEdgeIdx = fullTraced
    ? totalEdges
    : Math.min(totalEdges, Math.max(1, Math.ceil(traceP * totalEdges)));
  const botSpec =
    traceP > 0.03 || hlPerim
      ? {
          id: 'poly-bot-label',
          text: fullTraced
            ? cfg.tracedCompleteText
            : cfg.tracingProgressTemplate(currentEdgeIdx, totalEdges),
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const sqSize = Math.floor(
    clamp(Math.min(72, stage.h - 10, (stage.w - 56) / 2.3), 34, 76),
  );
  const maxGap = Math.min(44, Math.max(14, stage.w - sqSize * 2 - 14));
  const gap = lerp(maxGap, 0, mergeP);
  const cx = stage.x + stage.w / 2;
  const cy = stage.y + stage.h / 2;
  const leftX = Math.round(cx - gap / 2 - sqSize);
  const rightX = Math.round(cx + gap / 2);
  const topY = Math.round(cy - sqSize / 2);

  ctx.save();
  ctx.fillStyle = hlSide ? 'rgba(37, 99, 235, 0.20)' : 'rgba(37, 99, 235, 0.10)';
  ctx.fillRect(leftX, topY, sqSize, sqSize);
  ctx.fillRect(rightX, topY, sqSize, sqSize);

  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = hlSide ? 3.2 : 2.2;
  ctx.beginPath();
  ctx.moveTo(leftX + sqSize, topY);
  ctx.lineTo(leftX, topY);
  ctx.lineTo(leftX, topY + sqSize);
  ctx.lineTo(leftX + sqSize, topY + sqSize);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(rightX, topY);
  ctx.lineTo(rightX + sqSize, topY);
  ctx.lineTo(rightX + sqSize, topY + sqSize);
  ctx.lineTo(rightX, topY + sqSize);
  ctx.stroke();

  if (seamP <= 0.01 && !hlSeam) {
    ctx.beginPath();
    ctx.moveTo(leftX + sqSize, topY);
    ctx.lineTo(leftX + sqSize, topY + sqSize);
    ctx.moveTo(rightX, topY);
    ctx.lineTo(rightX, topY + sqSize);
    ctx.stroke();
  } else {
    const flash = Math.abs(Math.sin(seamP * Math.PI * 4));
    let alpha = seamP < 0.65 ? 0.45 + 0.55 * flash : lerp(0.82, 0.3, (seamP - 0.65) / 0.35);
    if (hlSeam) alpha = 1;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = hlSeam ? 4 : 3;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(cx, topY + 2);
    ctx.lineTo(cx, topY + sqSize - 2);
    ctx.stroke();
    ctx.restore();
  }

  if (traceP > 0.01 || hlPerim) {
    const segs: [number, number, number, number][] = [
      [cx - sqSize, topY, cx, topY],
      [cx, topY, cx + sqSize, topY],
      [cx + sqSize, topY, cx + sqSize, topY + sqSize],
      [cx + sqSize, topY + sqSize, cx, topY + sqSize],
      [cx, topY + sqSize, cx - sqSize, topY + sqSize],
      [cx - sqSize, topY + sqSize, cx - sqSize, topY],
    ];
    const activeFloat = (hlPerim ? 1 : traceP) * segs.length;
    ctx.save();
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = hlPerim ? 4.4 : 3.4;
    ctx.lineCap = 'round';
    for (let s = 0; s < segs.length; s++) {
      const frac = clamp01(activeFloat - s);
      if (frac <= 0) break;
      const sg = segs[s];
      ctx.beginPath();
      ctx.moveTo(sg[0], sg[1]);
      ctx.lineTo(lerp(sg[0], sg[2], frac), lerp(sg[1], sg[3], frac));
      ctx.stroke();
    }
    ctx.restore();
  }

  ctx.fillStyle = '#1E3A8A';
  ctx.font = `700 12px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(cfg.sideLengthLabel, leftX + sqSize / 2, cy);
  ctx.fillText(cfg.sideLengthLabel, rightX + sqSize / 2, cy);
  ctx.restore();

  if (gap > 8) {
    bboxes.push({
      id: 'poly-unit-left',
      role: 'graphic',
      x: leftX - 2,
      y: topY - 2,
      w: sqSize + 4,
      h: sqSize + 4,
    });
    bboxes.push({
      id: 'poly-unit-right',
      role: 'graphic',
      x: rightX - 2,
      y: topY - 2,
      w: sqSize + 4,
      h: sqSize + 4,
    });
  } else {
    bboxes.push({
      id: 'poly-unit-merged',
      role: 'graphic',
      x: leftX - 2,
      y: topY - 2,
      w: rightX + sqSize - leftX + 4,
      h: sqSize + 4,
    });
  }

  return bboxes;
}

// ============================================================================
// ④-B 动态刻度数轴多轨跳格 (NumberLineJump)
// ============================================================================

export interface NumberLineTrackSpec {
  id: string;
  startTick: number;
  stepDelta: number;
  hopCount: number;
  color: string;
  stepBadge: string;
  groupKey: string;
}

export interface NumberLineJumpConfig {
  minTick: number;
  maxTick: number;
  meetingTick: number;
  tracks: NumberLineTrackSpec[];
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderNumberLineJump(env: RenderEnv, cfg: NumberLineJumpConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const axisAppearP = easeOutCubic(prog(tSec, 0.0, 0.8));
  const hopGlobalP = prog(tSec, 0.8, 4.5);
  const meetGlowP = easeOutBack(prog(tSec, 4.5, 5.4));

  const topSpec = {
    id: 'numline-top-label',
    text: cfg.topStatusAt(tSec),
    color: tSec >= 4.5 ? '#059669' : '#2563EB',
  };
  const botSpec =
    tSec >= 4.3
      ? {
          id: 'numline-bot-label',
          text: cfg.bottomSummaryText,
          color: '#7C3AED',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const axisLeft = stage.x + 14;
  const axisRight = stage.x + stage.w - 16;
  const axisSpanW = Math.max(120, axisRight - axisLeft);
  const axisY = Math.round(stage.y + stage.h - 22);
  const tickRange = Math.max(1, cfg.maxTick - cfg.minTick);
  const tickToX = (val: number) => axisLeft + ((val - cfg.minTick) / tickRange) * axisSpanW;

  ctx.save();
  ctx.globalAlpha = Math.max(0.2, axisAppearP);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(axisLeft - 4, axisY);
  ctx.lineTo(axisLeft + axisSpanW * axisAppearP + 6, axisY);
  ctx.stroke();
  if (axisAppearP > 0.85) {
    drawArrowhead(ctx, axisRight + 6, axisY, 0, 7, '#334155');
  }

  const labelStep = axisSpanW / tickRange < 20 ? 2 : 1;
  ctx.font = `700 12px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let tk = cfg.minTick; tk <= cfg.maxTick; tk++) {
    const tx = tickToX(tk);
    const isMeet = tk === cfg.meetingTick && meetGlowP > 0.1;
    ctx.strokeStyle = isMeet ? '#059669' : '#475569';
    ctx.lineWidth = isMeet ? 2.4 : 1.4;
    ctx.beginPath();
    ctx.moveTo(tx, axisY - (tk % 2 === 0 ? 5 : 3.5));
    ctx.lineTo(tx, axisY + 4);
    ctx.stroke();

    if ((tk - cfg.minTick) % labelStep === 0 || tk === cfg.meetingTick) {
      ctx.fillStyle = isMeet ? '#059669' : '#1E293B';
      ctx.fillText(String(tk), tx, axisY + 6);
    }
  }
  ctx.restore();

  const maxArcHeadroom = Math.max(18, axisY - stage.y - 18);
  const arcPeakH = Math.min(38, maxArcHeadroom);

  for (let trIdx = 0; trIdx < cfg.tracks.length; trIdx++) {
    const tr = cfg.tracks[trIdx];
    const hlTrack = isHighlighted(env, tr.groupKey);
    const hopFloat = hopGlobalP * tr.hopCount;
    let currentX = tickToX(tr.startTick);
    let currentY = axisY;

    for (let h = 0; h < tr.hopCount; h++) {
      const segP = easeInOutCubic(clamp01(hopFloat - h));
      if (segP <= 0.005) break;
      const v0 = tr.startTick + h * tr.stepDelta;
      const v1 = v0 + tr.stepDelta;
      const x0 = tickToX(v0);
      const x1 = tickToX(v1);
      const ctrlX = (x0 + x1) / 2;
      const peakH = arcPeakH * (trIdx === 0 ? 1 : 0.78);
      const ctrlY = axisY - peakH * 1.45;

      ctx.save();
      ctx.strokeStyle = tr.color;
      ctx.lineWidth = hlTrack ? 3.2 : 2.2;
      ctx.beginPath();
      const steps = 18;
      for (let s = 0; s <= steps; s++) {
        const u = (s / steps) * segP;
        const px = (1 - u) * (1 - u) * x0 + 2 * (1 - u) * u * ctrlX + u * u * x1;
        const py = (1 - u) * (1 - u) * axisY + 2 * (1 - u) * u * ctrlY + u * u * axisY;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
        if (s === steps) {
          currentX = px;
          currentY = py;
        }
      }
      ctx.stroke();

      if (segP > 0.85) {
        const tanX = 2 * (1 - segP) * (ctrlX - x0) + 2 * segP * (x1 - ctrlX);
        const tanY = 2 * (1 - segP) * (ctrlY - axisY) + 2 * segP * (axisY - ctrlY);
        drawArrowhead(ctx, currentX, currentY, Math.atan2(tanY, tanX), 6.5, tr.color);
      }

      if (h === 0 && segP > 0.5) {
        ctx.fillStyle = tr.color;
        ctx.font = `700 12px ${FONT_STACK}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        const badgeY = Math.max(stage.y + 13, axisY - peakH * 0.82);
        ctx.fillText(tr.stepBadge, ctrlX, badgeY);
      }
      ctx.restore();
    }

    if (axisAppearP > 0.3) {
      ctx.save();
      ctx.fillStyle = tr.color;
      ctx.beginPath();
      ctx.arc(currentX, currentY - 2, hlTrack ? 6.5 : 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.restore();
    }
  }

  if (meetGlowP > 0.05 || isHighlighted(env, 'meet')) {
    const mx = tickToX(cfg.meetingTick);
    const rGlow = 9 * Math.max(0.5, meetGlowP);
    ctx.save();
    ctx.fillStyle = 'rgba(5, 150, 105, 0.22)';
    ctx.beginPath();
    ctx.arc(mx, axisY, rGlow + 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#059669';
    ctx.beginPath();
    ctx.arc(mx, axisY, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  bboxes.push({
    id: 'numline-graphic',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: stage.h,
  });

  return bboxes;
}

// ============================================================================
// ⑧-A 等式天平同减同除平衡推演 (EquationBalance)
// ============================================================================

export interface EquationBalanceConfig {
  unknownSymbol: string;
  unknownCount: number;
  initialRightTotalLabel: string;
  deductValueLabel: string;
  remainingTotalLabel: string;
  singleShareLabel: string;
  topStatusAt: (tSec: number) => string;
  bottomConclusionText: string;
}

export function renderEquationBalance(env: RenderEnv, cfg: EquationBalanceConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const appearP = easeOutCubic(prog(tSec, 0.0, 1.0));
  const liftP = easeInOutCubic(prog(tSec, 1.5, 3.1));
  const splitP = easeInOutCubic(prog(tSec, 3.4, 4.9));

  const hlUnknown = isHighlighted(env, 'unknown');
  const hlDeduct = isHighlighted(env, 'deduct');
  const hlSolution = isHighlighted(env, 'solution');

  const topSpec = {
    id: 'balance-top-label',
    text: cfg.topStatusAt(tSec),
    color: tSec < 1.5 ? '#2563EB' : tSec < 3.4 ? '#DC2626' : '#059669',
  };
  const botSpec =
    tSec >= 3.6
      ? {
          id: 'balance-bot-label',
          text: cfg.bottomConclusionText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const cx = stage.x + stage.w / 2;
  const baseBottomY = stage.y + stage.h - 4;
  const fulcrumTopY = Math.round(stage.y + stage.h * 0.68);
  const beamHalfSpan = Math.min(108, Math.floor((stage.w - 72) / 2));

  // 左右同步移走等量砝码时的微幅阻尼振荡，恢复水平平衡
  const wobbleWindow = prog(tSec, 1.6, 3.2);
  const tiltRad =
    wobbleWindow > 0 && wobbleWindow < 1
      ? Math.sin(wobbleWindow * Math.PI * 5) * (1 - wobbleWindow) * 0.055
      : 0;

  ctx.save();
  ctx.globalAlpha = Math.max(0.25, appearP);

  // 底座与三角支点
  ctx.fillStyle = '#475569';
  roundRectPath(ctx, cx - 28, baseBottomY - 6, 56, 6, 3);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(cx, fulcrumTopY);
  ctx.lineTo(cx - 14, baseBottomY - 6);
  ctx.lineTo(cx + 14, baseBottomY - 6);
  ctx.closePath();
  ctx.fillStyle = '#64748B';
  ctx.fill();

  // 横梁
  const leftAnchorX = cx - beamHalfSpan * Math.cos(tiltRad);
  const leftAnchorY = fulcrumTopY - beamHalfSpan * Math.sin(tiltRad);
  const rightAnchorX = cx + beamHalfSpan * Math.cos(tiltRad);
  const rightAnchorY = fulcrumTopY + beamHalfSpan * Math.sin(tiltRad);

  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(leftAnchorX, leftAnchorY);
  ctx.lineTo(rightAnchorX, rightAnchorY);
  ctx.stroke();

  ctx.fillStyle = '#059669';
  ctx.beginPath();
  ctx.arc(cx, fulcrumTopY, 4.5, 0, Math.PI * 2);
  ctx.fill();

  // 左右托盘
  const panW = Math.min(96, Math.max(68, Math.floor(stage.w * 0.28)));
  const leftTrayY = leftAnchorY - 8;
  const rightTrayY = rightAnchorY - 8;

  const drawTray = (tx: number, ty: number) => {
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(tx - panW / 2, ty - 4);
    ctx.lineTo(tx - panW / 2 + 5, ty);
    ctx.lineTo(tx + panW / 2 - 5, ty);
    ctx.lineTo(tx + panW / 2, ty - 4);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(tx, ty + 8);
    ctx.stroke();
  };
  drawTray(leftAnchorX, leftTrayY);
  drawTray(rightAnchorX, rightTrayY);

  const blockH = Math.min(24, Math.max(18, Math.floor((leftTrayY - stage.y - 8) * 0.48)));
  const maxLiftOffset = Math.max(10, leftTrayY - blockH - (stage.y + 4));

  // 左盘：unknownCount 个未知量方块 + 可吊离常数砝码
  const nU = Math.max(2, cfg.unknownCount);
  const uW = 24;
  const cW = 26;
  const uClusterCenterX = lerp(leftAnchorX - 12, leftAnchorX, liftP);
  const splitGap = splitP * 8;

  for (let i = 0; i < nU; i++) {
    const offsetIdx = i - (nU - 1) / 2;
    const bx = Math.round(uClusterCenterX + offsetIdx * (uW + 3 + splitGap) - uW / 2);
    const by = Math.round(leftTrayY - blockH - 2);
    const isFocusShare = splitP > 0.25 && i === 0;
    ctx.fillStyle = isFocusShare || hlSolution ? '#059669' : '#2563EB';
    roundRectPath(ctx, bx, by, uW, blockH, 4);
    ctx.fill();
    if (isFocusShare || hlUnknown || hlSolution) {
      ctx.strokeStyle = '#FCD34D';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 12px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cfg.unknownSymbol, bx + uW / 2, by + blockH / 2 + 0.5);
  }

  // 右盘：基准数值块（后半段平分为 nU 份）
  if (splitP <= 0.08) {
    const mainW = 48;
    const rCenterX = lerp(rightAnchorX - 12, rightAnchorX, liftP);
    const rx = Math.round(rCenterX - mainW / 2);
    const ry = Math.round(rightTrayY - blockH - 2);
    ctx.fillStyle = '#0284C7';
    roundRectPath(ctx, rx, ry, mainW, blockH, 4);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 12px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      liftP < 0.45 ? cfg.initialRightTotalLabel : cfg.remainingTotalLabel,
      rx + mainW / 2,
      ry + blockH / 2 + 0.5,
    );
  } else {
    const partW = 26;
    for (let i = 0; i < nU; i++) {
      const offsetIdx = i - (nU - 1) / 2;
      const rx = Math.round(rightAnchorX + offsetIdx * (partW + 3 + splitGap) - partW / 2);
      const ry = Math.round(rightTrayY - blockH - 2);
      const isFocusShare = i === 0;
      ctx.fillStyle = isFocusShare || hlSolution ? '#059669' : '#38BDF8';
      roundRectPath(ctx, rx, ry, partW, blockH, 4);
      ctx.fill();
      if (isFocusShare || hlSolution) {
        ctx.strokeStyle = '#FCD34D';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 12px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cfg.singleShareLabel, rx + partW / 2, ry + blockH / 2 + 0.5);
    }
  }

  // 平分虚线分隔符
  if (splitP > 0.15) {
    ctx.save();
    ctx.globalAlpha = splitP;
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(leftAnchorX, leftTrayY - blockH - 8);
    ctx.lineTo(leftAnchorX, leftTrayY + 2);
    ctx.moveTo(rightAnchorX, rightTrayY - blockH - 8);
    ctx.lineTo(rightAnchorX, rightTrayY + 2);
    ctx.stroke();
    ctx.restore();
  }

  // 左右托盘同步吊起移走的等量砝码
  if (liftP < 0.96 || hlDeduct) {
    const effLift = hlDeduct ? 0.35 : liftP;
    const dy = -effLift * maxLiftOffset;
    const alpha = hlDeduct ? 0.95 : 1 - effLift * 0.88;
    const drawDeductWeight = (wx: number, trayY: number) => {
      const wy = Math.round(trayY - blockH - 2 + dy);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#EA580C';
      roundRectPath(ctx, wx - cW / 2, wy, cW, blockH, 4);
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 12px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cfg.deductValueLabel, wx, wy + blockH / 2 + 0.5);
      ctx.restore();
    };
    drawDeductWeight(leftAnchorX + 24, leftTrayY);
    drawDeductWeight(rightAnchorX + 24, rightTrayY);
  }

  ctx.restore();

  bboxes.push({
    id: 'balance-apparatus',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: stage.h,
  });

  return bboxes;
}

// ============================================================================
// ⑧-B 圆形刻度表盘跨整点双扇形扫掠 (DialElapsed)
// ============================================================================

export interface DialElapsedConfig {
  startHour: number;
  startMinute: number;
  firstSweepMinutes: number;
  secondSweepMinutes: number;
  step1CardText: string;
  step2CardText: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderDialElapsed(env: RenderEnv, cfg: DialElapsedConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const sweep1P = easeInOutCubic(prog(tSec, 0.5, 2.6));
  const sweep2P = easeInOutCubic(prog(tSec, 2.8, 4.9));

  const hlSeg1 = isHighlighted(env, 'seg1');
  const hlSeg2 = isHighlighted(env, 'seg2');

  const topSpec = {
    id: 'dial-top-label',
    text: cfg.topStatusAt(tSec),
    color: tSec < 2.7 ? '#2563EB' : '#059669',
  };
  const botSpec =
    tSec >= 4.7
      ? {
          id: 'dial-bot-label',
          text: cfg.bottomSummaryText,
          color: '#7C3AED',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const dialColW = Math.min(138, Math.floor(stage.w * 0.44));
  const radius = Math.max(
    36,
    Math.min(58, Math.floor(Math.min(dialColW - 10, stage.h - 8) / 2)),
  );
  const dialCx = stage.x + Math.floor(dialColW / 2);
  const dialCy = stage.y + Math.floor(stage.h / 2);

  const minToRad = (minVal: number) => -Math.PI / 2 + (minVal / 60) * Math.PI * 2;
  const elapsedMinNow =
    sweep1P * cfg.firstSweepMinutes + sweep2P * cfg.secondSweepMinutes;
  const curMinTotal = cfg.startMinute + elapsedMinNow;
  const curHourVal = cfg.startHour + curMinTotal / 60;

  ctx.save();
  // 表盘底盘
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(dialCx, dialCy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  // 第一段蓝色扇形弧
  if (sweep1P > 0.01 || hlSeg1) {
    const a0 = minToRad(cfg.startMinute);
    const a1 = minToRad(cfg.startMinute + cfg.firstSweepMinutes * (hlSeg1 ? 1 : sweep1P));
    ctx.fillStyle = hlSeg1 ? 'rgba(37, 99, 235, 0.36)' : 'rgba(37, 99, 235, 0.22)';
    ctx.beginPath();
    ctx.moveTo(dialCx, dialCy);
    ctx.arc(dialCx, dialCy, radius * 0.84, a0, a1);
    ctx.closePath();
    ctx.fill();
  }

  // 第二段绿色扇形弧
  if (sweep2P > 0.01 || hlSeg2) {
    const midBase = cfg.startMinute + cfg.firstSweepMinutes;
    const a0 = minToRad(midBase);
    const a1 = minToRad(midBase + cfg.secondSweepMinutes * (hlSeg2 ? 1 : sweep2P));
    ctx.fillStyle = hlSeg2 ? 'rgba(5, 150, 105, 0.36)' : 'rgba(5, 150, 105, 0.24)';
    ctx.beginPath();
    ctx.moveTo(dialCx, dialCy);
    ctx.arc(dialCx, dialCy, radius * 0.84, a0, a1);
    ctx.closePath();
    ctx.fill();
  }

  // 12 小时刻度与数字 (>= 12px)
  const showAllNumerals = radius >= 48;
  ctx.font = `700 12px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let h = 1; h <= 12; h++) {
    const ang = -Math.PI / 2 + (h / 12) * Math.PI * 2;
    const tOuter = radius - 3;
    const tInner = h % 3 === 0 ? radius - 8 : radius - 6;
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = h % 3 === 0 ? 1.8 : 1.1;
    ctx.beginPath();
    ctx.moveTo(dialCx + Math.cos(ang) * tInner, dialCy + Math.sin(ang) * tInner);
    ctx.lineTo(dialCx + Math.cos(ang) * tOuter, dialCy + Math.sin(ang) * tOuter);
    ctx.stroke();

    if (showAllNumerals || h % 3 === 0 || h === 4) {
      const nr = radius - 14;
      ctx.fillStyle = '#0F172A';
      ctx.fillText(String(h), dialCx + Math.cos(ang) * nr, dialCy + Math.sin(ang) * nr + 0.5);
    }
  }

  // 时针与分针
  const hourAng = -Math.PI / 2 + ((curHourVal % 12) / 12) * Math.PI * 2;
  const minAng = minToRad(curMinTotal);

  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(dialCx, dialCy);
  ctx.lineTo(
    dialCx + Math.cos(hourAng) * (radius * 0.46),
    dialCy + Math.sin(hourAng) * (radius * 0.46),
  );
  ctx.stroke();

  ctx.strokeStyle = sweep2P > 0.02 ? '#059669' : '#2563EB';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(dialCx, dialCy);
  ctx.lineTo(
    dialCx + Math.cos(minAng) * (radius * 0.72),
    dialCy + Math.sin(minAng) * (radius * 0.72),
  );
  ctx.stroke();

  ctx.fillStyle = '#DC2626';
  ctx.beginPath();
  ctx.arc(dialCx, dialCy, 3.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  bboxes.push({
    id: 'dial-face-graphic',
    role: 'graphic',
    x: dialCx - radius - 3,
    y: dialCy - radius - 3,
    w: (radius + 3) * 2,
    h: (radius + 3) * 2,
  });

  // 右侧两段拆解标签卡（严格位于表盘右侧安全槽内，上下隔离不重叠）
  const rightSlotX = dialCx + radius + 10;
  const rightSlotW = Math.max(80, stage.x + stage.w - rightSlotX);
  const stepMaxLines = stage.h < 96 ? 1 : 2;
  const p1 = planLabelCard(
    ctx,
    'dial-step1-label',
    cfg.step1CardText,
    rightSlotX,
    rightSlotW,
    stage.y + 4,
    'top',
    'left',
    '#2563EB',
    stepMaxLines,
  );
  if (sweep1P > 0.1 || hlSeg1) {
    drawPlannedLabelCard(ctx, p1, bboxes);
  }
  if (sweep2P > 0.1 || hlSeg2) {
    const minStep2Y = p1.y + p1.h + 6;
    const p2 = planLabelCard(
      ctx,
      'dial-step2-label',
      cfg.step2CardText,
      rightSlotX,
      rightSlotW,
      minStep2Y,
      'top',
      'left',
      '#059669',
      stepMaxLines,
    );
    if (p2.y + p2.h <= stage.y + stage.h) {
      drawPlannedLabelCard(ctx, p2, bboxes);
    }
  }

  return bboxes;
}

// ============================================================================
// ⑨-A 条形统计图“移多补少”均值配平 (BarMeanTransfer)
// ============================================================================

export interface BarTransferMove {
  fromCol: number;
  fromUnitIndex: number; // 0-based unit index within column
  toCol: number;
  toUnitIndex: number;
}

export interface BarMeanTransferConfig {
  barValues: number[];
  barLabels: string[];
  targetMean: number;
  maxAxisValue: number;
  transfers: BarTransferMove[];
  meanLineBadge: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderBarMeanTransfer(env: RenderEnv, cfg: BarMeanTransferConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const growP = easeOutCubic(prog(tSec, 0.05, 1.3));
  const lineP = easeOutCubic(prog(tSec, 1.35, 2.3));
  const moveP = easeInOutCubic(prog(tSec, 2.4, 4.7));
  const levelGlowP = easeOutCubic(prog(tSec, 4.7, 5.5));

  const hlExcess = isHighlighted(env, 'excess');
  const hlMean = isHighlighted(env, 'mean');

  const topSpec = {
    id: 'bar-top-label',
    text: cfg.topStatusAt(tSec),
    color: tSec < 2.4 ? '#2563EB' : tSec < 4.7 ? '#EA580C' : '#059669',
  };
  const botSpec =
    tSec >= 4.5
      ? {
          id: 'bar-bot-label',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const plotLeft = stage.x + 26;
  const plotRight = stage.x + stage.w - 10;
  const plotTop = stage.y + 12;
  const plotBottom = stage.y + stage.h - 20;
  const plotW = Math.max(100, plotRight - plotLeft);
  const plotH = Math.max(48, plotBottom - plotTop);
  const unitH = plotH / cfg.maxAxisValue;

  const colCount = cfg.barValues.length;
  const slotW = plotW / colCount;
  const barW = Math.min(36, Math.max(20, Math.floor(slotW * 0.52)));
  const colCenterX = (c: number) => plotLeft + slotW * (c + 0.5);
  const valToY = (v: number) => plotBottom - v * unitH;

  ctx.save();
  // 背景网格与坐标轴
  ctx.font = `600 12px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let yVal = 0; yVal <= cfg.maxAxisValue; yVal += 2) {
    const yy = valToY(yVal);
    ctx.strokeStyle = yVal === 0 ? '#334155' : '#E2E8F0';
    ctx.lineWidth = yVal === 0 ? 1.8 : 1;
    ctx.beginPath();
    ctx.moveTo(plotLeft, yy);
    ctx.lineTo(plotRight, yy);
    ctx.stroke();
    ctx.fillStyle = '#475569';
    ctx.fillText(String(yVal), plotLeft - 5, yy);
  }
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(plotLeft, plotTop - 4);
  ctx.lineTo(plotLeft, plotBottom);
  ctx.stroke();

  // 判断哪些单元块属于待搬移集合
  const movingMap = new Map<string, number>();
  for (let m = 0; m < cfg.transfers.length; m++) {
    const tr = cfg.transfers[m];
    movingMap.set(`${tr.fromCol}:${tr.fromUnitIndex}`, m);
  }

  // 绘制各列基础单元块
  for (let c = 0; c < colCount; c++) {
    const val = cfg.barValues[c];
    const cx = colCenterX(c);
    const bx = Math.round(cx - barW / 2);
    const visibleUnits = val * growP;

    for (let u = 0; u < val; u++) {
      const frac = clamp01(visibleUnits - u);
      if (frac <= 0.01) break;
      const moveIdx = movingMap.get(`${c}:${u}`);
      const uyTop = valToY(u + frac);
      const uh = Math.max(2, frac * unitH - 1.2);

      if (moveIdx !== undefined && moveP > 0.02) {
        // 原位置留半透明虚线残影
        ctx.save();
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 2]);
        ctx.strokeRect(bx, valToY(u + 1) + 0.5, barW, Math.max(2, unitH - 1));
        ctx.restore();
        continue;
      }

      const isAboveTarget = u >= cfg.targetMean;
      ctx.fillStyle =
        levelGlowP > 0.3
          ? '#10B981'
          : isAboveTarget && (lineP > 0.4 || hlExcess)
            ? '#F59E0B'
            : '#3B82F6';
      roundRectPath(ctx, bx, uyTop + 0.6, barW, uh, 2.5);
      ctx.fill();
    }

    // X 轴类别与柱顶数值
    ctx.fillStyle = '#1E293B';
    ctx.font = `600 12px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(cfg.barLabels[c] || String(c + 1), cx, plotBottom + 4);

    if (growP > 0.85) {
      const shownNum = moveP > 0.85 ? cfg.targetMean : val;
      const topNumY = Math.max(stage.y + 6, valToY(shownNum) - 8);
      ctx.fillStyle = moveP > 0.85 ? '#059669' : '#1E3A8A';
      ctx.font = `700 12px ${FONT_STACK}`;
      ctx.textBaseline = 'middle';
      ctx.fillText(String(shownNum), cx, topNumY);
    }
  }

  // 绘制平滑飞跃补齐的多余单元块
  if (moveP > 0.02) {
    const totalM = cfg.transfers.length;
    for (let m = 0; m < totalM; m++) {
      const tr = cfg.transfers[m];
      const staggerStart = (m / totalM) * 0.35;
      const localT = easeInOutCubic(clamp01((moveP - staggerStart) / (1 - staggerStart)));
      const x0 = colCenterX(tr.fromCol) - barW / 2;
      const y0 = valToY(tr.fromUnitIndex + 1);
      const x1 = colCenterX(tr.toCol) - barW / 2;
      const y1 = valToY(tr.toUnitIndex + 1);
      const ctrlX = (x0 + x1) / 2;
      const ctrlY = Math.max(stage.y + 2, Math.min(y0, y1) - 18);

      const curX = (1 - localT) * (1 - localT) * x0 + 2 * (1 - localT) * localT * ctrlX + localT * localT * x1;
      const curY = (1 - localT) * (1 - localT) * y0 + 2 * (1 - localT) * localT * ctrlY + localT * localT * y1;

      ctx.fillStyle = localT > 0.92 && levelGlowP > 0.3 ? '#10B981' : '#EA580C';
      roundRectPath(ctx, curX, curY + 0.6, barW, Math.max(2, unitH - 1.2), 2.5);
      ctx.fill();
    }
  }

  // 目标均值水平基准虚线
  if (lineP > 0.02 || hlMean) {
    const my = valToY(cfg.targetMean);
    const curEndX = plotLeft + plotW * (hlMean ? 1 : lineP);
    ctx.save();
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = hlMean ? 2.8 : 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(plotLeft, my);
    ctx.lineTo(curEndX, my);
    ctx.stroke();
    ctx.setLineDash([]);
    if (lineP > 0.7 || hlMean) {
      ctx.fillStyle = '#DC2626';
      ctx.font = `700 12px ${FONT_STACK}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(cfg.meanLineBadge, plotRight - 2, my - 3);
    }
    ctx.restore();
  }
  ctx.restore();

  bboxes.push({
    id: 'bar-chart-graphic',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: stage.h,
  });

  return bboxes;
}

// ============================================================================
// ⑨-B 复式折线统计图逐点描点与最大差双向箭头 (DualLineTrend)
// ============================================================================

export interface DualLineTrendConfig {
  xLabels: string[];
  upperSeries: number[];
  lowerSeries: number[];
  upperName: string;
  lowerName: string;
  minY: number;
  maxY: number;
  focusIndex: number;
  deltaBadgeText: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderDualLineTrend(env: RenderEnv, cfg: DualLineTrendConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const drawP = easeInOutCubic(prog(tSec, 0.4, 3.4));
  const deltaP = easeOutCubic(prog(tSec, 3.5, 4.9));

  const hlUpper = isHighlighted(env, 'upper');
  const hlLower = isHighlighted(env, 'lower');
  const hlDelta = isHighlighted(env, 'delta');

  const topSpec = {
    id: 'line-top-label',
    text: cfg.topStatusAt(tSec),
    color: tSec < 3.5 ? '#2563EB' : '#DC2626',
  };
  const botSpec =
    tSec >= 4.4
      ? {
          id: 'line-bot-label',
          text: cfg.bottomSummaryText,
          color: '#DC2626',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const plotLeft = stage.x + 28;
  const plotRight = stage.x + stage.w - 12;
  const plotTop = stage.y + 18;
  const plotBottom = stage.y + stage.h - 20;
  const plotW = Math.max(100, plotRight - plotLeft);
  const plotH = Math.max(44, plotBottom - plotTop);

  const nPts = Math.max(2, cfg.xLabels.length);
  const ptX = (i: number) => plotLeft + (i / (nPts - 1)) * plotW;
  const ptY = (val: number) =>
    plotBottom - ((val - cfg.minY) / Math.max(1, cfg.maxY - cfg.minY)) * plotH;

  ctx.save();
  // 网格与坐标轴
  const yTicks = [cfg.minY, Math.round((cfg.minY + cfg.maxY) / 2), cfg.maxY];
  ctx.font = `600 12px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < yTicks.length; i++) {
    const yy = ptY(yTicks[i]);
    ctx.strokeStyle = i === 0 ? '#334155' : '#E2E8F0';
    ctx.lineWidth = i === 0 ? 1.6 : 1;
    ctx.beginPath();
    ctx.moveTo(plotLeft, yy);
    ctx.lineTo(plotRight, yy);
    ctx.stroke();
    ctx.fillStyle = '#475569';
    ctx.fillText(String(yTicks[i]), plotLeft - 5, yy);
  }
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(plotLeft, plotTop - 4);
  ctx.lineTo(plotLeft, plotBottom);
  ctx.stroke();

  // 顶部内嵌紧凑图例
  ctx.font = `700 12px ${FONT_STACK}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#EA580C';
  ctx.fillText('● ' + cfg.upperName, plotLeft + 6, stage.y + 8);
  ctx.fillStyle = '#2563EB';
  ctx.fillText('● ' + cfg.lowerName, plotLeft + 92, stage.y + 8);

  // X 轴刻度文字
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#1E293B';
  for (let i = 0; i < nPts; i++) {
    ctx.fillText(cfg.xLabels[i], ptX(i), plotBottom + 4);
  }

  // 绘制复式折线与顶点
  const drawSeries = (vals: number[], color: string, boost: boolean) => {
    const segTotal = vals.length - 1;
    const progressSeg = drawP * segTotal;
    ctx.strokeStyle = color;
    ctx.lineWidth = boost ? 3.2 : 2.2;
    ctx.beginPath();
    for (let i = 0; i < segTotal; i++) {
      const frac = clamp01(progressSeg - i);
      if (frac <= 0) break;
      const x0 = ptX(i);
      const y0 = ptY(vals[i]);
      const x1 = ptX(i + 1);
      const y1 = ptY(vals[i + 1]);
      if (i === 0) ctx.moveTo(x0, y0);
      ctx.lineTo(lerp(x0, x1, frac), lerp(y0, y1, frac));
    }
    ctx.stroke();

    for (let i = 0; i < vals.length; i++) {
      if (progressSeg + 0.15 < i) break;
      const px = ptX(i);
      const py = ptY(vals[i]);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(px, py, i === cfg.focusIndex && deltaP > 0.1 ? 5 : 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  };

  drawSeries(cfg.upperSeries, '#EA580C', hlUpper);
  drawSeries(cfg.lowerSeries, '#2563EB', hlLower);

  // 极差竖直双向箭头标注
  if (deltaP > 0.05 || hlDelta) {
    const fi = clamp(cfg.focusIndex, 0, nPts - 1);
    const fx = ptX(fi);
    const yHigh = ptY(cfg.upperSeries[fi]);
    const yLow = ptY(cfg.lowerSeries[fi]);
    const midY = (yHigh + yLow) / 2;
    const effP = hlDelta ? 1 : deltaP;
    const curTop = lerp(midY, yHigh + 5, effP);
    const curBot = lerp(midY, yLow - 5, effP);

    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(fx, curTop);
    ctx.lineTo(fx, curBot);
    ctx.stroke();

    if (effP > 0.6) {
      drawArrowhead(ctx, fx, yHigh + 3, -Math.PI / 2, 6, '#DC2626');
      drawArrowhead(ctx, fx, yLow - 3, Math.PI / 2, 6, '#DC2626');

      ctx.font = `700 12px ${FONT_STACK}`;
      const tw = Math.ceil(measureTextSafe(ctx, cfg.deltaBadgeText, 12)) + 10;
      const bx = fx + 8 + tw <= plotRight ? fx + 6 : fx - tw - 6;
      const by = Math.round(midY - 10);
      ctx.fillStyle = '#FEF2F2';
      roundRectPath(ctx, bx, by, tw, 20, 5);
      ctx.fill();
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = '#DC2626';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cfg.deltaBadgeText, bx + tw / 2, by + 10.5);
    }
  }
  ctx.restore();

  bboxes.push({
    id: 'line-chart-graphic',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: stage.h,
  });

  return bboxes;
}

// ============================================================================
// ⑪-A 集合韦恩椭圆平移交集容斥 (VennOverlap)
// ============================================================================

export interface VennOverlapConfig {
  leftSetTitle: string;
  rightSetTitle: string;
  intersectionTitle: string;
  leftTotal: number;
  rightTotal: number;
  overlapCount: number;
  unitSuffix: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderVennOverlap(env: RenderEnv, cfg: VennOverlapConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const appearP = easeOutCubic(prog(tSec, 0.0, 1.1));
  const mergeP = easeInOutCubic(prog(tSec, 1.3, 3.6));
  const unionGlowP = easeOutCubic(prog(tSec, 3.7, 5.2));

  const hlLeft = isHighlighted(env, 'leftSet');
  const hlRight = isHighlighted(env, 'rightSet');
  const hlBoth = isHighlighted(env, 'overlap');

  const topSpec = {
    id: 'venn-top-label',
    text: cfg.topStatusAt(tSec),
    color: tSec < 1.3 ? '#2563EB' : tSec < 3.7 ? '#7C3AED' : '#059669',
  };
  const botSpec =
    tSec >= 3.5
      ? {
          id: 'venn-bot-label',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const leftOnly = Math.max(0, cfg.leftTotal - cfg.overlapCount);
  const rightOnly = Math.max(0, cfg.rightTotal - cfg.overlapCount);
  const unionTotal = leftOnly + cfg.overlapCount + rightOnly;
  const showDeducted = mergeP > 0.55;

  const drawEllipsePath = (ex: number, ey: number, rxVal: number, ryVal: number) => {
    ctx.beginPath();
    ctx.ellipse(ex, ey, rxVal, ryVal, 0, 0, Math.PI * 2);
  };

  if (stage.h >= 128) {
    // 分支 A：真实课程画布采用严格非重叠四段纵向分层
    const slotGap = 8;
    const halfW = Math.floor((stage.w - slotGap) / 2);
    const leftHeaderPlan = planLabelCard(
      ctx,
      'venn-left-header',
      `${cfg.leftSetTitle}(${cfg.leftTotal}${cfg.unitSuffix})`,
      stage.x,
      halfW,
      stage.y,
      'top',
      'center',
      '#1E3A8A',
      1,
    );
    const rightHeaderPlan = planLabelCard(
      ctx,
      'venn-right-header',
      `${cfg.rightSetTitle}(${cfg.rightTotal}${cfg.unitSuffix})`,
      stage.x + halfW + slotGap,
      stage.w - halfW - slotGap,
      stage.y,
      'top',
      'center',
      '#7C2D12',
      1,
    );
    drawPlannedLabelCard(ctx, leftHeaderPlan, bboxes);
    drawPlannedLabelCard(ctx, rightHeaderPlan, bboxes);

    const overlapPlan = showDeducted
      ? planLabelCard(
          ctx,
          'venn-overlap-callout',
          `重叠：${cfg.intersectionTitle}(${cfg.overlapCount}${cfg.unitSuffix})`,
          stage.x,
          stage.w,
          stage.y + stage.h,
          'bottom',
          'center',
          '#5B21B6',
          1,
        )
      : null;
    if (overlapPlan) drawPlannedLabelCard(ctx, overlapPlan, bboxes);

    const midTop = Math.max(leftHeaderPlan.y + leftHeaderPlan.h, rightHeaderPlan.y + rightHeaderPlan.h) + 5;
    const midBottom = overlapPlan ? overlapPlan.y - 5 : stage.y + stage.h;
    const stripH = 20;
    const showDiscreteStrip =
      showDeducted &&
      Number.isInteger(unionTotal) &&
      unionTotal >= 2 &&
      unionTotal <= 20 &&
      midBottom - midTop >= 92;
    const ellipseBottom = showDiscreteStrip ? midBottom - stripH - 5 : midBottom;
    const ellipseAvailH = Math.max(36, ellipseBottom - midTop);

    const rx = Math.max(38, Math.min(68, Math.floor((stage.w - 24) / 4.15), Math.floor((stage.w - 20) / 4)));
    const maxRy = Math.max(14, Math.floor((ellipseAvailH - 8) / 2));
    const ry = Math.min(44, maxRy);
    const sep = lerp(rx * 2 + 12, rx * 1.16, mergeP);
    const cx = stage.x + stage.w / 2;
    const cy = (midTop + ellipseBottom) / 2;
    const leftCx = cx - sep / 2;
    const rightCx = cx + sep / 2;

    ctx.save();
    ctx.globalAlpha = Math.max(0.2, appearP);

    // 左椭圆
    drawEllipsePath(leftCx, cy, rx, ry);
    ctx.fillStyle = hlLeft ? 'rgba(37, 99, 235, 0.28)' : 'rgba(37, 99, 235, 0.14)';
    ctx.fill();
    ctx.strokeStyle = unionGlowP > 0.5 ? '#059669' : '#2563EB';
    ctx.lineWidth = hlLeft ? 3 : 2.2;
    ctx.stroke();

    // 右椭圆
    drawEllipsePath(rightCx, cy, rx, ry);
    ctx.fillStyle = hlRight ? 'rgba(234, 88, 12, 0.28)' : 'rgba(234, 88, 12, 0.14)';
    ctx.fill();
    ctx.strokeStyle = unionGlowP > 0.5 ? '#059669' : '#EA580C';
    ctx.lineWidth = hlRight ? 3 : 2.2;
    ctx.stroke();

    // 中间交集透镜裁剪染色
    if (mergeP > 0.18) {
      ctx.save();
      drawEllipsePath(leftCx, cy, rx, ry);
      ctx.clip();
      drawEllipsePath(rightCx, cy, rx, ry);
      ctx.fillStyle = hlBoth ? 'rgba(124, 58, 237, 0.42)' : 'rgba(124, 58, 237, 0.28)';
      ctx.fill();
      ctx.restore();
    }

    // 椭圆内仅绘制简短数值，避免长标题横向碰撞
    const leftVal = showDeducted ? leftOnly : cfg.leftTotal;
    const rightVal = showDeducted ? rightOnly : cfg.rightTotal;
    const crescentOffset = mergeP * rx * 0.34;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `800 13px ${FONT_STACK}`;

    ctx.fillStyle = '#1E3A8A';
    ctx.fillText(`${leftVal}${cfg.unitSuffix}`, leftCx - crescentOffset, cy);

    ctx.fillStyle = '#7C2D12';
    ctx.fillText(`${rightVal}${cfg.unitSuffix}`, rightCx + crescentOffset, cy);

    if (showDeducted) {
      ctx.save();
      ctx.globalAlpha = clamp01((mergeP - 0.55) / 0.4);
      ctx.fillStyle = '#5B21B6';
      ctx.font = `800 13px ${FONT_STACK}`;
      ctx.fillText(`${cfg.overlapCount}${cfg.unitSuffix}`, cx, cy);
      ctx.restore();
    }
    ctx.restore();

    bboxes.push({
      id: 'venn-diagram-graphic',
      role: 'graphic',
      x: Math.round(leftCx - rx - 3),
      y: Math.round(cy - ry - 3),
      w: Math.round(rightCx - leftCx + rx * 2 + 6),
      h: Math.round(ry * 2 + 6),
    });

    if (showDiscreteStrip) {
      const stripX = stage.x + 8;
      const stripY = midBottom - stripH;
      const stripW = stage.w - 16;
      const stripCy = stripY + stripH / 2;
      const dotSpacing = stripW / (unionTotal + 1);
      const dotR = clamp(Math.floor(Math.min(stripH * 0.36, dotSpacing * 0.36)), 3, 7);

      ctx.save();
      ctx.globalAlpha = clamp01((mergeP - 0.55) / 0.4);
      for (let i = 0; i < unionTotal; i++) {
        const dx = stripX + (i + 1) * dotSpacing;
        ctx.beginPath();
        ctx.arc(dx, stripCy, dotR, 0, Math.PI * 2);
        if (i < leftOnly) {
          ctx.fillStyle = '#DBEAFE';
          ctx.strokeStyle = '#2563EB';
          ctx.lineWidth = 1.6;
        } else if (i < leftOnly + cfg.overlapCount) {
          ctx.fillStyle = '#DDD6FE';
          ctx.strokeStyle = '#7C3AED';
          ctx.lineWidth = 2.5;
        } else {
          ctx.fillStyle = '#FFEDD5';
          ctx.strokeStyle = '#EA580C';
          ctx.lineWidth = 1.6;
        }
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();

      bboxes.push({
        id: 'venn-discrete-strip',
        role: 'graphic',
        x: stripX,
        y: stripY,
        w: stripW,
        h: stripH,
      });
    }

    return bboxes;
  }

  // 分支 B：紧凑小视口模式（stage.h < 128）
  const rx = Math.max(38, Math.min(68, Math.floor((stage.w - 24) / 4.15), Math.floor((stage.w - 20) / 4)));
  const ry = Math.max(18, Math.min(46, Math.floor((stage.h - 10) * 0.45), Math.floor((stage.h - 8) / 2)));
  const sep = lerp(rx * 2 + 12, rx * 1.16, mergeP);
  const cx = stage.x + stage.w / 2;
  const cy = stage.y + stage.h / 2;
  const leftCx = cx - sep / 2;
  const rightCx = cx + sep / 2;

  ctx.save();
  ctx.globalAlpha = Math.max(0.2, appearP);

  // 左椭圆
  drawEllipsePath(leftCx, cy, rx, ry);
  ctx.fillStyle = hlLeft ? 'rgba(37, 99, 235, 0.28)' : 'rgba(37, 99, 235, 0.14)';
  ctx.fill();
  ctx.strokeStyle = unionGlowP > 0.5 ? '#059669' : '#2563EB';
  ctx.lineWidth = hlLeft ? 3 : 2.2;
  ctx.stroke();

  // 右椭圆
  drawEllipsePath(rightCx, cy, rx, ry);
  ctx.fillStyle = hlRight ? 'rgba(234, 88, 12, 0.28)' : 'rgba(234, 88, 12, 0.14)';
  ctx.fill();
  ctx.strokeStyle = unionGlowP > 0.5 ? '#059669' : '#EA580C';
  ctx.lineWidth = hlRight ? 3 : 2.2;
  ctx.stroke();

  // 中间交集透镜裁剪染色
  if (mergeP > 0.18) {
    ctx.save();
    drawEllipsePath(leftCx, cy, rx, ry);
    ctx.clip();
    drawEllipsePath(rightCx, cy, rx, ry);
    ctx.fillStyle = hlBoth ? 'rgba(124, 58, 237, 0.42)' : 'rgba(124, 58, 237, 0.28)';
    ctx.fill();
    ctx.restore();
  }

  // 紧凑模式限宽单行标题 + 简短数值（字号 >= 12px）
  const leftVal = showDeducted ? leftOnly : cfg.leftTotal;
  const rightVal = showDeducted ? rightOnly : cfg.rightTotal;
  const crescentOffset = mergeP * rx * 0.34;
  const maxSideTitleW = Math.max(36, Math.floor(rx * 0.8));

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  ctx.font = `700 12px ${FONT_STACK}`;
  const leftShortTitle = wrapTextLines(ctx, cfg.leftSetTitle, maxSideTitleW, 12, 1)[0];
  const rightShortTitle = wrapTextLines(ctx, cfg.rightSetTitle, maxSideTitleW, 12, 1)[0];

  ctx.fillStyle = '#1E3A8A';
  ctx.font = `700 12px ${FONT_STACK}`;
  ctx.fillText(leftShortTitle, leftCx - crescentOffset, cy - 8);
  ctx.font = `800 13px ${FONT_STACK}`;
  ctx.fillText(`${leftVal}${cfg.unitSuffix}`, leftCx - crescentOffset, cy + 9);

  ctx.fillStyle = '#7C2D12';
  ctx.font = `700 12px ${FONT_STACK}`;
  ctx.fillText(rightShortTitle, rightCx + crescentOffset, cy - 8);
  ctx.font = `800 13px ${FONT_STACK}`;
  ctx.fillText(`${rightVal}${cfg.unitSuffix}`, rightCx + crescentOffset, cy + 9);

  if (showDeducted) {
    ctx.save();
    ctx.globalAlpha = clamp01((mergeP - 0.55) / 0.4);
    ctx.fillStyle = '#5B21B6';
    ctx.font = `800 13px ${FONT_STACK}`;
    ctx.fillText(`${cfg.overlapCount}${cfg.unitSuffix}`, cx, cy);
    ctx.restore();
  }
  ctx.restore();

  bboxes.push({
    id: 'venn-diagram-graphic',
    role: 'graphic',
    x: Math.round(leftCx - rx - 3),
    y: Math.round(cy - ry - 3),
    w: Math.round(rightCx - leftCx + rx * 2 + 6),
    h: Math.round(ry * 2 + 6),
  });

  return bboxes;
}

// ============================================================================
// ⑪-B 二分图完全配对贝塞尔连线 (BipartiteMatch)
// ============================================================================

export interface BipartiteMatchConfig {
  topNodes: string[];
  bottomNodes: string[];
  bundleColors: string[];
  topStatusAt: (tSec: number, activeEdges: number) => string;
  bottomSummaryText: string;
}

export function renderBipartiteMatch(env: RenderEnv, cfg: BipartiteMatchConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const totalEdges = cfg.topNodes.length * cfg.bottomNodes.length;
  const edgeFloat = prog(tSec, 0.8, 4.9) * totalEdges;
  const completedEdges = Math.min(totalEdges, Math.floor(edgeFloat + 0.02));

  const topSpec = {
    id: 'bip-top-label',
    text: cfg.topStatusAt(tSec, completedEdges),
    color: completedEdges >= totalEdges ? '#059669' : '#2563EB',
  };
  const botSpec =
    tSec >= 4.7
      ? {
          id: 'bip-bot-label',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const nodeH = 24;
  const topY = stage.y + 4;
  const botY = stage.y + stage.h - nodeH - 4;
  const topW = Math.min(76, Math.floor((stage.w - 32) / Math.max(1, cfg.topNodes.length) - 8));
  const botW = Math.min(72, Math.floor((stage.w - 24) / Math.max(1, cfg.bottomNodes.length) - 8));

  const topCenters = cfg.topNodes.map((_, i) => {
    const slot = stage.w / (cfg.topNodes.length + 1);
    return stage.x + slot * (i + 1);
  });
  const botCenters = cfg.bottomNodes.map((_, j) => {
    const slot = stage.w / (cfg.bottomNodes.length + 1);
    return stage.x + slot * (j + 1);
  });

  ctx.save();
  // 按序发射彩色三次贝塞尔连线
  let edgeIdx = 0;
  for (let i = 0; i < cfg.topNodes.length; i++) {
    const color = cfg.bundleColors[i % cfg.bundleColors.length] || '#2563EB';
    const hlBundle = isHighlighted(env, `top${i}`) || isHighlighted(env, 'total');
    for (let j = 0; j < cfg.bottomNodes.length; j++) {
      const frac = easeOutCubic(clamp01(edgeFloat - edgeIdx));
      if (frac > 0.01) {
        const x0 = topCenters[i];
        const y0 = topY + nodeH;
        const x1 = botCenters[j];
        const y1 = botY;
        const cy0 = lerp(y0, y1, 0.42);
        const cy1 = lerp(y0, y1, 0.58);

        ctx.strokeStyle = color;
        ctx.lineWidth = hlBundle ? 2.8 : 2.0;
        ctx.beginPath();
        const steps = 16;
        let tipX = x0;
        let tipY = y0;
        for (let s = 0; s <= steps; s++) {
          const u = (s / steps) * frac;
          const mu = 1 - u;
          const px =
            mu * mu * mu * x0 +
            3 * mu * mu * u * x0 +
            3 * mu * u * u * x1 +
            u * u * u * x1;
          const py =
            mu * mu * mu * y0 +
            3 * mu * mu * u * cy0 +
            3 * mu * u * u * cy1 +
            u * u * u * y1;
          if (s === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
          tipX = px;
          tipY = py;
        }
        ctx.stroke();

        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(tipX, tipY, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      edgeIdx++;
    }
  }

  // 绘制上排与下排节点卡片 (>=12px)
  const drawNodeBadge = (cx: number, y: number, w: number, label: string, borderCol: string, bgCol: string) => {
    const x = Math.round(cx - w / 2);
    ctx.fillStyle = bgCol;
    roundRectPath(ctx, x, y, w, nodeH, 6);
    ctx.fill();
    ctx.strokeStyle = borderCol;
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.fillStyle = '#0F172A';
    ctx.font = `700 12px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, cx, y + nodeH / 2 + 0.5);
  };

  for (let i = 0; i < cfg.topNodes.length; i++) {
    const col = cfg.bundleColors[i % cfg.bundleColors.length] || '#2563EB';
    drawNodeBadge(topCenters[i], topY, topW, cfg.topNodes[i], col, '#EFF6FF');
  }
  for (let j = 0; j < cfg.bottomNodes.length; j++) {
    drawNodeBadge(botCenters[j], botY, botW, cfg.bottomNodes[j], '#059669', '#ECFDF5');
  }
  ctx.restore();

  bboxes.push({
    id: 'bipartite-graphic',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: stage.h,
  });

  return bboxes;
}

// ============================================================================
// ⑫-A 方格坐标平面图形绕点顺时针旋转 90° (GridRotation)
// ============================================================================

export interface GridPoint2D {
  x: number;
  y: number;
  label: string;
  rotatedLabel: string;
}

export interface GridRotationConfig {
  gridCols: number;
  gridRows: number;
  pivot: { x: number; y: number; label: string };
  vertices: [GridPoint2D, GridPoint2D, GridPoint2D];
  rotationDegClockwise: number;
  coordReadoutLines: [string, string];
  topStatusAt: (tSec: number, curDeg: number) => string;
  bottomSummaryText: string;
}

export function renderGridRotation(env: RenderEnv, cfg: GridRotationConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const rotP = easeInOutCubic(prog(tSec, 1.1, 4.3));
  const curDeg = Math.round(rotP * cfg.rotationDegClockwise);
  const thetaRad = (rotP * cfg.rotationDegClockwise * Math.PI) / 180;

  const hlOrigin = isHighlighted(env, 'pivot');
  const hlRotated = isHighlighted(env, 'rotated');

  const topSpec = {
    id: 'grid-rot-top-label',
    text: cfg.topStatusAt(tSec, curDeg),
    color: rotP >= 0.99 ? '#059669' : '#2563EB',
  };
  const botSpec =
    tSec >= 4.2
      ? {
          id: 'grid-rot-bot-label',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  // 左侧精确 1:1 正方形坐标网格 + 右侧数对变换读数卡（两栏严格隔离）
  const rightPanelW = Math.min(126, Math.max(98, Math.floor(stage.w * 0.36)));
  const gridAvailW = stage.w - rightPanelW - 10;
  const cell = Math.max(
    13,
    Math.floor(Math.min((gridAvailW - 24) / cfg.gridCols, (stage.h - 22) / cfg.gridRows)),
  );
  const gridPxW = cell * cfg.gridCols;
  const gridPxH = cell * cfg.gridRows;
  const originX = stage.x + 18;
  const originY = Math.round(stage.y + (stage.h - 16 + gridPxH) / 2);

  const toScreen = (gx: number, gy: number): [number, number] => [
    originX + gx * cell,
    originY - gy * cell,
  ];

  // 标准笛卡尔平面顺时针旋转 theta: (dx, dy) -> (dx*cos + dy*sin, -dx*sin + dy*cos)
  const rotateCW = (gx: number, gy: number, rad: number): [number, number] => {
    const dx = gx - cfg.pivot.x;
    const dy = gy - cfg.pivot.y;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    return [cfg.pivot.x + dx * c + dy * s, cfg.pivot.y - dx * s + dy * c];
  };

  ctx.save();
  // 绘制方格线
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  for (let gx = 0; gx <= cfg.gridCols; gx++) {
    const [sx, sy0] = toScreen(gx, 0);
    const [, sy1] = toScreen(gx, cfg.gridRows);
    ctx.beginPath();
    ctx.moveTo(sx, sy0);
    ctx.lineTo(sx, sy1);
    ctx.stroke();
  }
  for (let gy = 0; gy <= cfg.gridRows; gy++) {
    const [sx0, sy] = toScreen(0, gy);
    const [sx1] = toScreen(cfg.gridCols, gy);
    ctx.beginPath();
    ctx.moveTo(sx0, sy);
    ctx.lineTo(sx1, sy);
    ctx.stroke();
  }

  // 坐标轴与刻度数字 (>=12px)
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(originX, originY + 2);
  ctx.lineTo(originX, originY - gridPxH - 4);
  ctx.moveTo(originX - 2, originY);
  ctx.lineTo(originX + gridPxW + 6, originY);
  ctx.stroke();

  ctx.fillStyle = '#475569';
  ctx.font = `600 12px ${FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const xTickStep = cell < 18 ? 2 : 1;
  for (let gx = 0; gx <= cfg.gridCols; gx += xTickStep) {
    ctx.fillText(String(gx), originX + gx * cell, originY + 3);
  }
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const yTickStep = cell < 18 ? 2 : 1;
  for (let gy = yTickStep; gy <= cfg.gridRows; gy += yTickStep) {
    ctx.fillText(String(gy), originX - 4, originY - gy * cell);
  }

  // 原三角形 ABC 半透明底图
  const origPts = cfg.vertices.map((v) => toScreen(v.x, v.y));
  ctx.fillStyle = 'rgba(37, 99, 235, 0.16)';
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(origPts[0][0], origPts[0][1]);
  ctx.lineTo(origPts[1][0], origPts[1][1]);
  ctx.lineTo(origPts[2][0], origPts[2][1]);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 两条互相垂直的圆弧参考轨迹（对非旋转中心的两个顶点绘制圆弧）
  if (rotP > 0.03) {
    const arcColors = ['#2563EB', '#EA580C'];
    let arcIdx = 0;
    for (let v = 0; v < cfg.vertices.length; v++) {
      const vt = cfg.vertices[v];
      const dist = Math.hypot(vt.x - cfg.pivot.x, vt.y - cfg.pivot.y);
      if (dist < 0.1) continue;
      const [px, py] = toScreen(cfg.pivot.x, cfg.pivot.y);
      const [vx, vy] = toScreen(vt.x, vt.y);
      const startAng = Math.atan2(vy - py, vx - px);
      const endAng = startAng + thetaRad;

      ctx.save();
      ctx.strokeStyle = arcColors[arcIdx % arcColors.length];
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(px, py, dist * cell, startAng, endAng, false);
      ctx.stroke();
      ctx.setLineDash([]);
      if (rotP > 0.25) {
        const tipX = px + Math.cos(endAng) * dist * cell;
        const tipY = py + Math.sin(endAng) * dist * cell;
        drawArrowhead(ctx, tipX, tipY, endAng + Math.PI / 2, 5.5, arcColors[arcIdx % arcColors.length]);
      }
      ctx.restore();
      arcIdx++;
    }
  }

  // 动态旋转中的三角形 A'B'C'
  if (rotP > 0.01 || hlRotated) {
    const effRad = hlRotated ? (cfg.rotationDegClockwise * Math.PI) / 180 : thetaRad;
    const rotPts = cfg.vertices.map((v) => {
      const [rx, ry] = rotateCW(v.x, v.y, effRad);
      return toScreen(rx, ry);
    });
    ctx.fillStyle = rotP >= 0.98 || hlRotated ? 'rgba(5, 150, 105, 0.24)' : 'rgba(124, 58, 237, 0.20)';
    ctx.strokeStyle = rotP >= 0.98 || hlRotated ? '#059669' : '#7C3AED';
    ctx.lineWidth = hlRotated ? 3 : 2.2;
    ctx.beginPath();
    ctx.moveTo(rotPts[0][0], rotPts[0][1]);
    ctx.lineTo(rotPts[1][0], rotPts[1][1]);
    ctx.lineTo(rotPts[2][0], rotPts[2][1]);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    if (rotP >= 0.92) {
      ctx.font = `700 12px ${FONT_STACK}`;
      ctx.fillStyle = '#047857';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(cfg.vertices[0].rotatedLabel, rotPts[0][0] + 3, rotPts[0][1] - 2);
      ctx.fillText(cfg.vertices[1].rotatedLabel, rotPts[1][0] + 4, rotPts[1][1]);
    }
  }

  // 旋转中心 O 与原顶点字母标记
  const [pivX, pivY] = toScreen(cfg.pivot.x, cfg.pivot.y);
  ctx.fillStyle = hlOrigin ? '#DC2626' : '#EA580C';
  ctx.beginPath();
  ctx.arc(pivX, pivY, hlOrigin ? 5.5 : 4.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = `700 12px ${FONT_STACK}`;
  ctx.fillStyle = '#1E3A8A';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillText(cfg.vertices[0].label, origPts[0][0] + 3, origPts[0][1] + 2);
  ctx.textAlign = 'right';
  ctx.fillText(cfg.vertices[1].label, origPts[1][0] - 2, origPts[1][1] - 3);
  ctx.fillStyle = '#B45309';
  ctx.textAlign = 'left';
  ctx.fillText(cfg.pivot.label, pivX + 4, pivY - 2);
  ctx.restore();

  const gridBoxRight = originX + gridPxW + 8;
  bboxes.push({
    id: 'coord-grid-graphic',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: gridBoxRight - stage.x,
    h: stage.h,
  });

  // 右侧顶点坐标前后对照卡（独立不重叠槽位）
  const cardSlotX = gridBoxRight + 8;
  const cardSlotW = Math.max(76, stage.x + stage.w - cardSlotX);
  const c1 = planLabelCard(
    ctx,
    'coord-pair-card-1',
    cfg.coordReadoutLines[0],
    cardSlotX,
    cardSlotW,
    stage.y + 6,
    'top',
    'left',
    '#2563EB',
    2,
  );
  drawPlannedLabelCard(ctx, c1, bboxes);

  if (rotP > 0.35 || hlRotated) {
    const c2 = planLabelCard(
      ctx,
      'coord-pair-card-2',
      cfg.coordReadoutLines[1],
      cardSlotX,
      cardSlotW,
      c1.y + c1.h + 6,
      'top',
      'left',
      '#059669',
      2,
    );
    if (c2.y + c2.h <= stage.y + stage.h) {
      drawPlannedLabelCard(ctx, c2, bboxes);
    }
  }

  return bboxes;
}

// ============================================================================
// ⑫-B 十字方向标方位角量角与比例尺分段路线 (CompassBearing)
// ============================================================================

export interface CompassBearingConfig {
  bearingDegFromNorthClockwise: number;
  segmentCount: number;
  unitDistanceLabel: string;
  totalDistanceLabel: string;
  scaleLegendText: string;
  originLabel: string;
  targetLabel: string;
  directionLabels: { north: string; south: string; west: string; east: string };
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderCompassBearing(env: RenderEnv, cfg: CompassBearingConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const angleSweepP = easeInOutCubic(prog(tSec, 1.0, 2.8));
  const segExtendP = prog(tSec, 2.9, 5.0);
  const targetGlowP = easeOutBack(prog(tSec, 5.0, 5.6));

  const hlAngle = isHighlighted(env, 'angle');
  const hlDist = isHighlighted(env, 'distance');

  const topSpec = {
    id: 'compass-top-label',
    text: cfg.topStatusAt(tSec),
    color: tSec < 2.9 ? '#D97706' : '#059669',
  };
  const botSpec =
    tSec >= 4.7
      ? {
          id: 'compass-bot-label',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const ox = Math.round(stage.x + stage.w * 0.32);
  const oy = Math.round(stage.y + stage.h * 0.74);
  const northLen = Math.max(42, oy - (stage.y + 18));
  const eastLen = Math.min(130, stage.x + stage.w - ox - 28);

  const bearRad = (cfg.bearingDegFromNorthClockwise * Math.PI) / 180;
  const maxRayByTop = (oy - (stage.y + 20)) / Math.max(0.2, Math.cos(bearRad));
  const maxRayByRight = (stage.x + stage.w - 46 - ox) / Math.max(0.2, Math.sin(bearRad));
  const segLen = Math.max(
    18,
    Math.min(34, Math.floor(Math.min(maxRayByTop, maxRayByRight) / Math.max(1, cfg.segmentCount))),
  );

  ctx.save();
  // 地图外框与比例尺图例
  ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
  roundRectPath(ctx, stage.x, stage.y, stage.w, stage.h, 8);
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // 右下比例尺图例条
  const legRight = stage.x + stage.w - 10;
  const legY = stage.y + stage.h - 14;
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(legRight - segLen, legY - 3);
  ctx.lineTo(legRight - segLen, legY);
  ctx.lineTo(legRight, legY);
  ctx.lineTo(legRight, legY - 3);
  ctx.stroke();
  ctx.fillStyle = '#334155';
  ctx.font = `600 12px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText(cfg.scaleLegendText, legRight, legY - 5);

  // 十字方向标（正北基准虚线 + 南东西轴）
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(ox - 34, oy);
  ctx.lineTo(ox + eastLen, oy);
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox, oy + Math.min(20, stage.y + stage.h - oy - 16));
  ctx.stroke();

  ctx.save();
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 1.8;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(ox, oy);
  ctx.lineTo(ox, oy - northLen);
  ctx.stroke();
  ctx.restore();
  drawArrowhead(ctx, ox, oy - northLen, -Math.PI / 2, 6.5, '#2563EB');

  ctx.font = `700 12px ${FONT_STACK}`;
  ctx.fillStyle = '#1E3A8A';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(cfg.directionLabels.north, ox, oy - northLen - 2);
  ctx.fillStyle = '#475569';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(cfg.directionLabels.east, ox + eastLen + 3, oy);
  ctx.textAlign = 'right';
  ctx.fillText(cfg.directionLabels.west, ox - 36, oy);

  // 从正北方向顺时针张开角度扇形弧
  if (angleSweepP > 0.02 || hlAngle) {
    const effSweep = hlAngle ? 1 : angleSweepP;
    const startA = -Math.PI / 2;
    const endA = -Math.PI / 2 + bearRad * effSweep;
    const arcR = Math.min(34, segLen * 1.15);

    ctx.fillStyle = hlAngle ? 'rgba(245, 158, 11, 0.38)' : 'rgba(245, 158, 11, 0.24)';
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.arc(ox, oy, arcR, startA, endA, false);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#D97706';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(ox, oy, arcR, startA, endA, false);
    ctx.stroke();

    if (effSweep > 0.55) {
      const midA = (startA + endA) / 2;
      ctx.fillStyle = '#B45309';
      ctx.font = `700 12px ${FONT_STACK}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        `${Math.round(cfg.bearingDegFromNorthClockwise * effSweep)}°`,
        ox + Math.cos(midA) * (arcR + 5),
        oy + Math.sin(midA) * (arcR + 5),
      );
    }
  }

  // 沿方位角射线逐段延伸比例尺距离
  const rayDirX = Math.sin(bearRad);
  const rayDirY = -Math.cos(bearRad);
  const normX = -rayDirY;
  const normY = rayDirX;

  if (segExtendP > 0.01 || hlDist) {
    const segFloat = (hlDist ? 1 : segExtendP) * cfg.segmentCount;
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = hlDist ? 3.4 : 2.6;
    const curLen = segFloat * segLen;
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + rayDirX * curLen, oy + rayDirY * curLen);
    ctx.stroke();

    for (let s = 1; s <= cfg.segmentCount; s++) {
      if (segFloat + 0.05 < s) break;
      const sx = ox + rayDirX * (s * segLen);
      const sy = oy + rayDirY * (s * segLen);
      ctx.strokeStyle = '#047857';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx - normX * 4, sy - normY * 4);
      ctx.lineTo(sx + normX * 4, sy + normY * 4);
      ctx.stroke();
    }

    const doneSegs = Math.min(cfg.segmentCount, Math.max(1, Math.ceil(segFloat)));
    const tipX = ox + rayDirX * curLen;
    const tipY = oy + rayDirY * curLen;
    ctx.fillStyle = '#065F46';
    ctx.font = `700 12px ${FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      doneSegs >= cfg.segmentCount ? cfg.totalDistanceLabel : `${doneSegs}×${cfg.unitDistanceLabel}`,
      tipX + 6,
      tipY + 4,
    );
  }

  // 观测原点 O 与目标点 P
  ctx.fillStyle = '#1E293B';
  ctx.beginPath();
  ctx.arc(ox, oy, 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = `700 12px ${FONT_STACK}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillText(cfg.originLabel, ox - 4, oy + 3);

  if (targetGlowP > 0.05 || hlDist) {
    const px = ox + rayDirX * (cfg.segmentCount * segLen);
    const py = oy + rayDirY * (cfg.segmentCount * segLen);
    ctx.fillStyle = 'rgba(5, 150, 105, 0.22)';
    ctx.beginPath();
    ctx.arc(px, py, 9 * Math.max(0.6, targetGlowP), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#DC2626';
    ctx.beginPath();
    ctx.arc(px, py, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#DC2626';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(cfg.targetLabel, px + 5, py - 3);
  }
  ctx.restore();

  bboxes.push({
    id: 'compass-map-graphic',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: stage.h,
  });

  return bboxes;
}

// ============================================================================
// ⑭-A 等轴测三维体素堆叠与正/上/左三视图同步投影 (VoxelThreeViews)
// ============================================================================

/**
 * 标准教材直观体素坐标系：
 * - x (col)  : 0..cols-1，沿【正面】观察方向从左到右
 * - y (layer): 0..rows-1，从底层向上堆叠层号
 * - z (depth): 0..depths-1，沿【左面】观察方向从后排到前排
 *
 * 等轴测屏幕基底：
 * - 右下方可见面 (法向 +z) = 【正面】（蓝色 #3B82F6，观察箭头从右下指向左上）
 * - 左下方可见面 (法向 -x) = 【左面】（绿色 #10B981，观察箭头从左下指向右上）
 * - 水平顶面     (法向 +y) = 【上面】（琥珀黄 #F59E0B，观察箭头从上往下指）
 */
export interface VoxelCoord3D {
  x: number;
  y: number;
  z: number;
}

export interface OrthographicView2D {
  key: 'front' | 'top' | 'left';
  title: string;
  color: string;
  cols: number;
  rows: number;
  activeCells?: [number, number][]; // 可省略；默认直接由 3D 体素数组几何投影自动推导，杜绝手写矛盾
}

export interface VoxelThreeViewsConfig {
  voxels: VoxelCoord3D[];
  views: [OrthographicView2D, OrthographicView2D, OrthographicView2D];
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

/**
 * 从 3D 体素数组精确几何推导【正面】【上面】【左面】三张 2D 方格点亮坐标 [col, rowFromBottom]。
 */
export function deriveOrthographicViews(
  voxels: readonly VoxelCoord3D[],
  gridExtent?: { cols?: number; layers?: number; depths?: number },
): Record<'front' | 'top' | 'left', [number, number][]> {
  let maxDepth = (gridExtent?.depths ?? 2) - 1;
  for (let i = 0; i < voxels.length; i++) {
    if (voxels[i].z > maxDepth) maxDepth = voxels[i].z;
  }

  const frontMap = new Map<string, [number, number]>();
  const topMap = new Map<string, [number, number]>();
  const leftMap = new Map<string, [number, number]>();

  for (let i = 0; i < voxels.length; i++) {
    const v = voxels[i];
    // 正面（右下往左上看）：横轴为 x (左->右)，纵轴为层高 y (下->上)
    frontMap.set(`${v.x}:${v.y}`, [v.x, v.y]);
    // 上面（从上往下俯视，与正面左右对齐）：横轴为 x (左->右)，后排 z=0 在上方 (rowFromBottom = maxDepth - z)
    const topRow = maxDepth - v.z;
    topMap.set(`${v.x}:${topRow}`, [v.x, topRow]);
    // 左面（左下往右上看）：左列为后排 z=0、右列为前排 z=maxDepth，纵轴为层高 y (下->上)
    leftMap.set(`${v.z}:${v.y}`, [v.z, v.y]);
  }

  const sortCells = (arr: [number, number][]) =>
    arr.sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));

  return {
    front: sortCells(Array.from(frontMap.values())),
    top: sortCells(Array.from(topMap.values())),
    left: sortCells(Array.from(leftMap.values())),
  };
}

export function renderVoxelThreeViews(env: RenderEnv, cfg: VoxelThreeViewsConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const stackP = easeOutBack(prog(tSec, 0.05, 1.15));
  const viewProgs = [
    easeOutCubic(prog(tSec, 1.25, 2.55)),
    easeOutCubic(prog(tSec, 2.65, 3.95)),
    easeOutCubic(prog(tSec, 4.05, 5.35)),
  ];

  const topSpec = {
    id: 'voxel-top-label',
    text: cfg.topStatusAt(tSec),
    color: tSec < 2.6 ? '#2563EB' : tSec < 4.0 ? '#D97706' : '#059669',
  };
  const botSpec =
    tSec >= 4.8
      ? {
          id: 'voxel-bot-label',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  // 左栏等轴测 3D 体素堆叠 + 右栏并排 3 个正交 2D 方格视图（中间留 10px 隔离带）
  const leftW = Math.floor(stage.w * 0.42);
  const gapX = 10;
  const rightX = stage.x + leftW + gapX;
  const rightW = stage.w - leftW - gapX;

  const cos30 = Math.cos(Math.PI / 6);
  const sin30 = 0.5;
  const edge = Math.max(
    13,
    Math.min(21, Math.floor(Math.min((leftW - 24) / (4 * cos30), (stage.h - 26) / 3.8))),
  );
  const isoOriginX = Math.round(stage.x + leftW * 0.5 - 2 * cos30 * edge);
  const isoOriginY = Math.round(stage.y + stage.h * 0.67);

  // x 沿右上方 (+cos30, -sin30)，z 沿右下方 (+cos30, +sin30)，y 竖直向上 (0, -1)
  const isoProject = (vx: number, vy: number, vz: number): [number, number] => [
    isoOriginX + (vx + vz) * cos30 * edge,
    isoOriginY + (-vx + vz) * sin30 * edge - vy * edge,
  ];

  // 视线来自 (-x, +y, +z)，由远及近画家排序键为 (-x + y + z)
  const sortedVoxels = [...cfg.voxels].sort((a, b) => {
    const ka = -a.x + a.y + a.z;
    const kb = -b.x + b.y + b.z;
    if (ka !== kb) return ka - kb;
    if (a.y !== b.y) return a.y - b.y;
    return a.z - b.z;
  });

  const frontActive = viewProgs[0] > 0.15 || isHighlighted(env, 'front');
  const topActive = viewProgs[1] > 0.15 || isHighlighted(env, 'top');
  const leftActive = viewProgs[2] > 0.15 || isHighlighted(env, 'left');

  ctx.save();
  for (let i = 0; i < sortedVoxels.length; i++) {
    const v = sortedVoxels[i];
    const maxSafeDrop = Math.max(0, isoOriginY - 2.6 * edge - (stage.y + 8));
    const dropOffset = (1 - clamp01(stackP)) * Math.min(10, maxSafeDrop);
    const vyAnim = v.y + dropOffset / edge;

    // 顶面 (+y, 琥珀黄 = 【上面】)
    const tBackLeft = isoProject(v.x, vyAnim + 1, v.z);
    const tBackRight = isoProject(v.x + 1, vyAnim + 1, v.z);
    const tFrontRight = isoProject(v.x + 1, vyAnim + 1, v.z + 1);
    const tFrontLeft = isoProject(v.x, vyAnim + 1, v.z + 1);

    // 底部可见顶点
    const bBackLeft = isoProject(v.x, vyAnim, v.z);
    const bFrontLeft = isoProject(v.x, vyAnim, v.z + 1);
    const bFrontRight = isoProject(v.x + 1, vyAnim, v.z + 1);

    // 1. 水平顶面 -> 【上面】琥珀黄
    ctx.fillStyle = topActive ? '#F59E0B' : '#FCD34D';
    ctx.beginPath();
    ctx.moveTo(tBackLeft[0], tBackLeft[1]);
    ctx.lineTo(tBackRight[0], tBackRight[1]);
    ctx.lineTo(tFrontRight[0], tFrontRight[1]);
    ctx.lineTo(tFrontLeft[0], tFrontLeft[1]);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // 2. 左下方可见面 (x = v.x, 朝左下) -> 【左面】翠绿色
    ctx.fillStyle = leftActive ? '#10B981' : '#6EE7B7';
    ctx.beginPath();
    ctx.moveTo(tBackLeft[0], tBackLeft[1]);
    ctx.lineTo(tFrontLeft[0], tFrontLeft[1]);
    ctx.lineTo(bFrontLeft[0], bFrontLeft[1]);
    ctx.lineTo(bBackLeft[0], bBackLeft[1]);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 3. 右下方可见面 (z = v.z + 1, 朝右下) -> 【正面】亮蓝色
    ctx.fillStyle = frontActive ? '#3B82F6' : '#93C5FD';
    ctx.beginPath();
    ctx.moveTo(tFrontLeft[0], tFrontLeft[1]);
    ctx.lineTo(tFrontRight[0], tFrontRight[1]);
    ctx.lineTo(bFrontRight[0], bFrontRight[1]);
    ctx.lineTo(bFrontLeft[0], bFrontLeft[1]);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // 三向观察视线指示箭头（右下->左上看正面、上->下看上面、左下->右上看左面）
  const drawSightArrow = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    color: string,
    active: boolean,
  ) => {
    ctx.save();
    ctx.globalAlpha = active ? 1 : 0.42;
    ctx.strokeStyle = color;
    ctx.lineWidth = active ? 2.2 : 1.5;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    drawArrowhead(ctx, x1, y1, Math.atan2(y1 - y0, x1 - x0), active ? 6 : 4.8, color);
    ctx.restore();
  };

  // 正面视线：从右下方指向左上方 (-150°)
  const frontAnchor = isoProject(1.25, 0.25, 2.35);
  const frontTip = isoProject(1.25, 0.25, 1.75);
  drawSightArrow(
    clamp(frontAnchor[0], stage.x + 6, stage.x + leftW - 4),
    clamp(frontAnchor[1], stage.y + 6, stage.y + stage.h - 4),
    frontTip[0],
    frontTip[1],
    '#2563EB',
    tSec >= 1.2 && tSec < 2.65,
  );

  // 左面视线：从左下方指向右上方 (-30°)
  const leftAnchor = isoProject(-0.35, 0.25, 1.25);
  const leftTip = isoProject(0.15, 0.25, 1.25);
  drawSightArrow(
    clamp(leftAnchor[0], stage.x + 4, stage.x + leftW - 6),
    clamp(leftAnchor[1], stage.y + 6, stage.y + stage.h - 4),
    leftTip[0],
    leftTip[1],
    '#059669',
    tSec >= 4.0,
  );

  // 上面视线：从正上方竖直向下指 (+90°)
  const topTip = isoProject(0.55, 2.05, 0.55);
  const topStartY = Math.max(stage.y + 3, topTip[1] - 13);
  drawSightArrow(
    topTip[0],
    topStartY,
    topTip[0],
    Math.max(topStartY + 6, topTip[1]),
    '#D97706',
    tSec >= 2.65 && tSec < 4.05,
  );

  // 自动由 3D 体素推导三视图精确点亮格，确保 100% 几何一致
  const derivedViews = deriveOrthographicViews(cfg.voxels, {
    cols: cfg.views[0].cols,
    layers: cfg.views[0].rows,
    depths: cfg.views[2].cols,
  });

  // 右侧并排三个 2x2 三视图面板
  const panelGap = 6;
  const eachPanelW = Math.floor((rightW - panelGap * 2) / 3);
  const cell2D = Math.max(14, Math.min(23, Math.floor(Math.min((eachPanelW - 6) / 2, (stage.h - 28) / 2))));
  const grid2DW = cell2D * 2;
  const grid2DH = cell2D * 2;
  const gridTopY = Math.round(stage.y + (stage.h - 18 - grid2DH) / 2);

  for (let vIdx = 0; vIdx < 3; vIdx++) {
    const vw = cfg.views[vIdx];
    const vp = isHighlighted(env, vw.key) ? 1 : viewProgs[vIdx];
    const pxCenter = rightX + eachPanelW * (vIdx + 0.5) + panelGap * vIdx;
    const gx0 = Math.round(pxCenter - grid2DW / 2);

    const cellsToLight = vw.activeCells ?? derivedViews[vw.key];
    const activeSet = new Set(cellsToLight.map(([c, r]) => `${c}:${r}`));
    for (let r = 0; r < vw.rows; r++) {
      for (let c = 0; c < vw.cols; c++) {
        const cx = gx0 + c * cell2D;
        const cy = gridTopY + (vw.rows - 1 - r) * cell2D;
        const isLit = activeSet.has(`${c}:${r}`) && vp > 0.15;
        ctx.fillStyle = isLit ? vw.color : '#F8FAFC';
        ctx.globalAlpha = isLit ? clamp01(vp * 1.15) : 1;
        ctx.fillRect(cx, cy, cell2D, cell2D);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = isLit ? '#1E293B' : '#CBD5E1';
        ctx.lineWidth = isLit ? 1.5 : 1;
        ctx.strokeRect(cx, cy, cell2D, cell2D);
      }
    }

    ctx.fillStyle = vp > 0.15 ? vw.color : '#475569';
    ctx.font = `700 12px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(vw.title, pxCenter, gridTopY + grid2DH + 4);
  }
  ctx.restore();

  bboxes.push({
    id: 'voxel-3d-graphic',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: leftW,
    h: stage.h,
  });
  bboxes.push({
    id: 'voxel-views-graphic',
    role: 'graphic',
    x: rightX,
    y: stage.y,
    w: rightW,
    h: stage.h,
  });

  return bboxes;
}

// ============================================================================
// ⑭-B 三维圆柱双底分离与侧面卷轴平铺展开 (CylinderUnroll)
// ============================================================================

export interface CylinderUnrollConfig {
  radiusLabel: string;
  heightLabel: string;
  circumferenceMatchLabel: string;
  topStatusAt: (tSec: number) => string;
  bottomSummaryText: string;
}

export function renderCylinderUnroll(env: RenderEnv, cfg: CylinderUnrollConfig): BBoxItem[] {
  const { ctx } = env;
  const tSec = clamp(env.timeMs, 0, env.durationMs || 6000) / 1000;
  const safe = getSafeZoneBounds(env);
  const bboxes: BBoxItem[] = [];

  const detachP = easeInOutCubic(prog(tSec, 1.0, 2.5));
  const unrollP = easeInOutCubic(prog(tSec, 2.3, 4.4));
  const matchP = easeOutCubic(prog(tSec, 4.4, 5.4));

  const hlBase = isHighlighted(env, 'baseArea');
  const hlSide = isHighlighted(env, 'sideArea');

  const topSpec = {
    id: 'cyl-top-label',
    text: cfg.topStatusAt(tSec),
    color: tSec < 2.3 ? '#2563EB' : tSec < 4.4 ? '#059669' : '#DC2626',
  };
  const botSpec =
    tSec >= 4.3
      ? {
          id: 'cyl-bot-label',
          text: cfg.bottomSummaryText,
          color: '#059669',
        }
      : null;

  const { topPlan, botPlan, stage } = allocateThreeBandStage(ctx, safe, topSpec, botSpec);
  if (topPlan) drawPlannedLabelCard(ctx, topPlan, bboxes);
  if (botPlan) drawPlannedLabelCard(ctx, botPlan, bboxes);

  const availH = Math.max(64, stage.h - 8);
  const circleR = Math.max(9, Math.min(17, Math.floor(availH * 0.145)));
  const rectH = Math.max(24, Math.min(46, availH - circleR * 4 - 6));
  const fullRectW = Math.min(stage.w - 84, Math.max(circleR * 5, Math.round(2 * Math.PI * circleR * 1.12)));
  const curBodyW = lerp(circleR * 2, fullRectW, unrollP);
  const rimArch = (1 - unrollP) * circleR * 0.36;

  const cx = stage.x + stage.w / 2;
  const cy = stage.y + stage.h / 2;
  const bodyTop = cy - rectH / 2;
  const bodyBot = cy + rectH / 2;

  const capRy = lerp(circleR * 0.36, circleR, detachP);
  const topCapCy = lerp(bodyTop, bodyTop - circleR - 3, detachP);
  const botCapCy = lerp(bodyBot, bodyBot + circleR + 3, detachP);

  ctx.save();
  // 侧面（从圆柱曲面平滑展平为长方形）
  ctx.beginPath();
  ctx.moveTo(cx - curBodyW / 2, bodyTop);
  ctx.quadraticCurveTo(cx, bodyTop + rimArch, cx + curBodyW / 2, bodyTop);
  ctx.lineTo(cx + curBodyW / 2, bodyBot);
  ctx.quadraticCurveTo(cx, bodyBot + rimArch, cx - curBodyW / 2, bodyBot);
  ctx.closePath();
  ctx.fillStyle = hlSide ? 'rgba(16, 185, 129, 0.28)' : 'rgba(59, 130, 246, 0.16)';
  ctx.fill();
  ctx.strokeStyle = '#2563EB';
  ctx.lineWidth = 2;
  ctx.stroke();

  // 展开前正面剪开虚线提示
  if (unrollP < 0.35) {
    ctx.save();
    ctx.globalAlpha = 1 - unrollP / 0.35;
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cx, bodyTop + rimArch * 0.5);
    ctx.lineTo(cx, bodyBot + rimArch * 0.5);
    ctx.stroke();
    ctx.restore();
  }

  // 上下两个底面圆
  const drawCap = (capY: number) => {
    ctx.beginPath();
    ctx.ellipse(cx, capY, circleR, capRy, 0, 0, Math.PI * 2);
    ctx.fillStyle = hlBase ? 'rgba(245, 158, 11, 0.35)' : 'rgba(147, 197, 253, 0.45)';
    ctx.fill();
    ctx.strokeStyle = matchP > 0.15 ? '#DC2626' : '#1D4ED8';
    ctx.lineWidth = matchP > 0.15 ? 2.6 : 1.8;
    ctx.stroke();

    // 半径虚线
    if (detachP > 0.6) {
      ctx.beginPath();
      ctx.moveTo(cx, capY);
      ctx.lineTo(cx + circleR, capY);
      ctx.strokeStyle = '#1E3A8A';
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }
  };
  drawCap(topCapCy);
  drawCap(botCapCy);

  // 高亮底面圆周长 C = 长方形的长（红圈 ↔ 红边完全相等）
  if (matchP > 0.1 || hlSide) {
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(cx - curBodyW / 2, bodyTop);
    ctx.lineTo(cx + curBodyW / 2, bodyTop);
    ctx.stroke();

    ctx.fillStyle = '#DC2626';
    ctx.font = `700 12px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(cfg.circumferenceMatchLabel, cx, cy);
  }

  // 两侧半径与高尺寸标注 (>=12px，严格落在 stage 内)
  ctx.font = `700 12px ${FONT_STACK}`;
  ctx.fillStyle = '#1E3A8A';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(cfg.radiusLabel, cx + circleR + 5, topCapCy);

  ctx.fillStyle = '#047857';
  ctx.fillText(cfg.heightLabel, cx + curBodyW / 2 + 5, cy);
  ctx.restore();

  bboxes.push({
    id: 'cylinder-unroll-graphic',
    role: 'graphic',
    x: stage.x,
    y: stage.y,
    w: stage.w,
    h: stage.h,
  });

  return bboxes;
}
