/**
 * 竖屏三区（Zone A / B / C）自适应防重叠排版引擎与 AABB 场景图碰撞/越界检测器
 * - Zone A：顶部已知条件流式胶囊栏（自动像素折行）
 * - Zone B：中部确定性图形推演主舞台（安全净空让位）
 * - Zone C：底部变色算式收敛槽（支持窄屏多行流式排布与点击反向联动）
 * - 开启 showBBox 时，Zone A/B/C 各自预留顶部 20px 角标专属安全头带并纳入 BBoxItem 碰撞检测。
 */

import type {
  BBoxItem,
  CollisionPair,
  FormulaRowSpec,
  InteractiveHitRegion,
  OutOfBoundsViolation,
  PrimitiveSampleDescriptor,
  RenderEnv,
  SceneGraphInspection,
  ThreeZoneGeometry,
  ZoneRect,
} from './types';

export const FONT_SANS = 'system-ui, -webkit-pictograph, "PingFang SC", "Microsoft YaHei", sans-serif';
export const FONT_MONO = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
export const ZONE_HEADER_BAND_PX = 20;

// ============================================================================
// 纯数学与 60fps 缓动工具函数（100% 无状态确定性）
// ============================================================================

export function clamp(v: number, lo: number, hi: number): number {
  if (hi < lo) return lo;
  return Math.max(lo, Math.min(hi, v));
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function prog(timeMs: number, startMs: number, endMs: number): number {
  if (endMs <= startMs) return timeMs >= startMs ? 1 : 0;
  return clamp01((timeMs - startMs) / (endMs - startMs));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function easeOutQuad(x: number): number {
  const t = clamp01(x);
  return 1 - (1 - t) * (1 - t);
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
  r: number
): void {
  const safeW = Math.max(0, w);
  const safeH = Math.max(0, h);
  const rad = Math.max(0, Math.min(r, safeW / 2, safeH / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + safeW, y, x + safeW, y + safeH, rad);
  ctx.arcTo(x + safeW, y + safeH, x, y + safeH, rad);
  ctx.arcTo(x, y + safeH, x, y, rad);
  ctx.arcTo(x, y, x + safeW, y, rad);
  ctx.closePath();
}

// ============================================================================
// 像素级中英文混排自动折行与智能防越界标签盒
// ============================================================================

export function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  if (!text) return [''];
  const safeMax = Math.max(36, maxWidth);
  if (ctx.measureText(text).width <= safeMax) return [text];

  const lines: string[] = [];
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = cur + ch;
    if (cur.length > 0 && ctx.measureText(next).width > safeMax) {
      lines.push(cur);
      cur = ch;
    } else {
      cur = next;
    }
  }
  if (cur) lines.push(cur);
  return lines.length > 0 ? lines : [''];
}

export interface SmartLabelOptions {
  id: string;
  text: string;
  anchorX: number;
  topY: number;
  maxW: number;
  accentColor: string;
  bgColor?: string;
  textColor?: string;
  align?: 'center' | 'left' | 'right';
  fontSize?: number;
  bounds?: ZoneRect;
  role?: BBoxItem['role'];
  ignoreCollisionWith?: string[];
}

export function drawSmartLabel(
  ctx: CanvasRenderingContext2D,
  opts: SmartLabelOptions,
  bboxes: BBoxItem[]
): BBoxItem {
  const fontSize = Math.max(12, opts.fontSize ?? 12);
  const lineH = Math.round(fontSize * 1.28);
  const padX = 7;
  const padY = 4;
  const boundMinX = opts.bounds ? opts.bounds.x + 2 : 10;
  const boundMaxX = opts.bounds ? opts.bounds.x + opts.bounds.w - 2 : 350;
  const availSpanW = Math.max(44, boundMaxX - boundMinX);
  const effectiveMaxW = Math.min(opts.maxW, availSpanW);

  ctx.save();
  ctx.font = `600 ${fontSize}px ${FONT_SANS}`;
  const lines = wrapCanvasText(ctx, opts.text, effectiveMaxW - padX * 2);
  let maxLineW = 0;
  for (const ln of lines) {
    maxLineW = Math.max(maxLineW, ctx.measureText(ln).width);
  }

  const bw = Math.min(availSpanW, Math.ceil(maxLineW + padX * 2));
  const bh = lines.length * lineH + padY * 2;

  let bx = opts.anchorX - bw / 2;
  if (opts.align === 'left') bx = opts.anchorX;
  if (opts.align === 'right') bx = opts.anchorX - bw;
  bx = Math.round(clamp(bx, boundMinX, boundMaxX - bw));

  let by = Math.round(opts.topY);
  if (opts.bounds) {
    const boundMinY = opts.bounds.y + 2;
    const boundMaxY = opts.bounds.y + opts.bounds.h - 2;
    if (boundMaxY - boundMinY >= bh) {
      by = Math.round(clamp(by, boundMinY, boundMaxY - bh));
    } else {
      by = Math.round(boundMinY);
    }
  }

  ctx.fillStyle = opts.bgColor ?? 'rgba(255, 255, 255, 0.95)';
  roundRectPath(ctx, bx, by, bw, bh, 6);
  ctx.fill();
  ctx.strokeStyle = opts.accentColor;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.fillStyle = opts.textColor ?? opts.accentColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], bx + bw / 2, by + padY + i * lineH);
  }
  ctx.restore();

  const item: BBoxItem = {
    id: opts.id,
    role: opts.role ?? 'label',
    x: bx,
    y: by,
    w: bw,
    h: bh,
    ignoreCollisionWith: opts.ignoreCollisionWith,
  };
  bboxes.push(item);
  return item;
}

// ============================================================================
// Zone A（已知条件胶囊栏）与 Zone C（变色算式栈）测量与绘制
// ============================================================================

interface MeasuredPill {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  lines: string[];
  color: string;
  bg: string;
  border: string;
}

function deriveSoftPalette(hexColor: string): { bg: string; border: string; text: string } {
  const normalized = hexColor.trim().toUpperCase();
  if (normalized === '#2563EB' || normalized === '#0284C7') {
    return { bg: '#EFF6FF', border: '#93C5FD', text: '#1E3A8A' };
  }
  if (normalized === '#EA580C' || normalized === '#D97706') {
    return { bg: '#FFF7ED', border: '#FDBA74', text: '#7C2D12' };
  }
  if (normalized === '#059669' || normalized === '#10B981') {
    return { bg: '#ECFDF5', border: '#6EE7B7', text: '#064E3B' };
  }
  if (normalized === '#DC2626') {
    return { bg: '#FEF2F2', border: '#FCA5A5', text: '#7F1D1D' };
  }
  if (normalized === '#7C3AED') {
    return { bg: '#F5F3FF', border: '#C4B5FD', text: '#4C1D95' };
  }
  return { bg: '#F8FAFC', border: '#CBD5E1', text: '#1E293B' };
}

function measureZoneAPills(
  ctx: CanvasRenderingContext2D,
  canvasW: number,
  knownPills: readonly { text: string; color: string }[],
  showBBox: boolean
): { zoneA: ZoneRect; pills: MeasuredPill[] } {
  const zoneX = 8;
  const zoneY = 6;
  const zoneW = Math.max(200, canvasW - 16);
  const headerBand = showBBox ? ZONE_HEADER_BAND_PX : 0;
  const innerPadX = 8;
  const startX = zoneX + innerPadX;
  const maxRightX = zoneX + zoneW - innerPadX;
  const maxPillW = maxRightX - startX;
  const gapX = 6;
  const gapY = 6;

  ctx.save();
  ctx.font = `600 12px ${FONT_SANS}`;

  const pills: MeasuredPill[] = [];
  let curX = startX;
  let curY = zoneY + 6 + headerBand;
  let rowMaxH = 0;

  for (let i = 0; i < knownPills.length; i++) {
    const spec = knownPills[i];
    const lines = wrapCanvasText(ctx, spec.text, maxPillW - 24);
    let maxTextW = 0;
    for (const ln of lines) {
      maxTextW = Math.max(maxTextW, ctx.measureText(ln).width);
    }
    const pillW = Math.min(maxPillW, Math.ceil(maxTextW + 24));
    const pillH = lines.length * 16 + 8;

    if (curX > startX && curX + pillW > maxRightX) {
      curX = startX;
      curY += rowMaxH + gapY;
      rowMaxH = 0;
    }

    const pal = deriveSoftPalette(spec.color);
    pills.push({
      id: `zoneA-pill-${i}`,
      x: Math.round(curX),
      y: Math.round(curY),
      w: pillW,
      h: pillH,
      lines,
      color: spec.color,
      bg: pal.bg,
      border: pal.border,
    });

    curX += pillW + gapX;
    rowMaxH = Math.max(rowMaxH, pillH);
  }
  ctx.restore();

  const contentBottom = pills.length > 0 ? curY + rowMaxH : zoneY + 6 + headerBand + 22;
  const zoneH = Math.max(34 + headerBand, contentBottom - zoneY + 6);
  return {
    zoneA: { x: zoneX, y: zoneY, w: zoneW, h: zoneH },
    pills,
  };
}

interface MeasuredFormulaItem {
  id: string;
  rowIndex: number;
  unlockMs: number;
  isPrefix: boolean;
  isPill: boolean;
  text: string;
  lockedText: string;
  color: string;
  group?: string;
  w: number;
  h: number;
  relX: number;
  relY: number;
}

function measureZoneCFormulas(
  ctx: CanvasRenderingContext2D,
  canvasW: number,
  formulas: readonly FormulaRowSpec[],
  showBBox: boolean
): { zoneCH: number; items: MeasuredFormulaItem[] } {
  const zoneW = Math.max(200, canvasW - 16);
  const headerBand = showBBox ? ZONE_HEADER_BAND_PX : 0;
  const innerPadX = 8;
  const maxRowW = zoneW - innerPadX * 2;
  const gapX = 4;
  const subRowH = 24;
  const subRowGap = 4;
  const rowGroupGap = 6;

  const items: MeasuredFormulaItem[] = [];
  let curRelY = headerBand + 7;

  ctx.save();
  for (let r = 0; r < formulas.length; r++) {
    const row = formulas[r];
    const rawTokens: Array<{
      id: string;
      isPrefix: boolean;
      isPill: boolean;
      text: string;
      lockedText: string;
      color: string;
      group?: string;
      w: number;
      h: number;
    }> = [];

    if (row.prefix && row.prefix.trim().length > 0) {
      ctx.font = `600 12px ${FONT_SANS}`;
      const pw = Math.min(maxRowW, Math.ceil(ctx.measureText(row.prefix).width) + 4);
      rawTokens.push({
        id: `zoneC-r${r}-prefix`,
        isPrefix: true,
        isPill: false,
        text: row.prefix,
        lockedText: row.prefix,
        color: '#475569',
        w: pw,
        h: 18,
      });
    }

    for (let t = 0; t < row.tokens.length; t++) {
      const tk = row.tokens[t];
      const isPill = Boolean(tk.pill);
      const lockedStr = isPill ? '?' : tk.text;
      ctx.font = `${isPill ? '700 12px' : '600 12px'} ${FONT_SANS}`;
      const unlockedW = Math.ceil(ctx.measureText(tk.text).width) + (isPill ? 12 : 2);
      const lockedW = Math.ceil(ctx.measureText(lockedStr).width) + (isPill ? 12 : 2);
      const w = Math.min(maxRowW, Math.max(unlockedW, lockedW));
      rawTokens.push({
        id: `zoneC-r${r}-t${t}`,
        isPrefix: false,
        isPill,
        text: tk.text,
        lockedText: lockedStr,
        color: tk.color ?? (isPill ? '#2563EB' : '#334155'),
        group: tk.group,
        w,
        h: isPill ? 22 : 18,
      });
    }

    // 按可用行宽自动分组子行，窄屏绝不横向溢出或互相挤压
    const subLines: (typeof rawTokens)[] = [];
    let currentLine: typeof rawTokens = [];
    let currentLineW = 0;

    for (const item of rawTokens) {
      const needed = currentLine.length === 0 ? item.w : currentLineW + gapX + item.w;
      if (currentLine.length > 0 && needed > maxRowW) {
        subLines.push(currentLine);
        currentLine = [item];
        currentLineW = item.w;
      } else {
        currentLine.push(item);
        currentLineW = needed;
      }
    }
    if (currentLine.length > 0) subLines.push(currentLine);

    if (subLines.length >= 2) {
      const lastLine = subLines[subLines.length - 1];
      const prevLine = subLines[subLines.length - 2];
      if (
        lastLine.length === 1 &&
        !lastLine[0].isPill &&
        /^\s*[()（）]?[a-zA-Z\u4e00-\u9fa5]{1,3}[()（）]?\s*$/.test(lastLine[0].text) &&
        prevLine.length >= 2
      ) {
        const tail = lastLine[0];
        const moved = prevLine[prevLine.length - 1];
        if (moved.w + gapX + tail.w <= maxRowW) {
          prevLine.pop();
          lastLine.unshift(moved);
        }
      }
    }

    for (let s = 0; s < subLines.length; s++) {
      const line = subLines[s];
      const totalLineW = line.reduce((acc, it, idx) => acc + it.w + (idx > 0 ? gapX : 0), 0);
      let relX = Math.max(innerPadX, Math.floor((zoneW - totalLineW) / 2));
      const lineCenterY = curRelY + subRowH / 2;

      for (const it of line) {
        items.push({
          id: it.id,
          rowIndex: r,
          unlockMs: row.unlockMs,
          isPrefix: it.isPrefix,
          isPill: it.isPill,
          text: it.text,
          lockedText: it.lockedText,
          color: it.color,
          group: it.group,
          w: it.w,
          h: it.h,
          relX: Math.round(relX),
          relY: Math.round(lineCenterY - it.h / 2),
        });
        relX += it.w + gapX;
      }

      curRelY += subRowH + (s < subLines.length - 1 ? subRowGap : 0);
    }

    if (r < formulas.length - 1) {
      curRelY += rowGroupGap;
    }
  }
  ctx.restore();

  const zoneCH = Math.max(40 + headerBand, curRelY + 7);
  return { zoneCH, items };
}

// ============================================================================
// 竖屏三区统一几何计算与整帧确定性渲染器
// ============================================================================

export interface ComputeThreeZoneOptions {
  canvasW: number;
  minCanvasH?: number;
  minZoneBContentH?: number;
  showBBox: boolean;
  knownPills: readonly { text: string; color: string }[];
  formulas: readonly FormulaRowSpec[];
}

export function computeThreeZoneLayout(
  ctx: CanvasRenderingContext2D,
  opts: ComputeThreeZoneOptions
): ThreeZoneGeometry {
  const canvasW = Math.max(280, Math.round(opts.canvasW));
  const headerBand = opts.showBBox ? ZONE_HEADER_BAND_PX : 0;
  const zoneGap = opts.showBBox ? 14 : 10;
  const minZoneBContentH = Math.max(236, opts.minZoneBContentH ?? 248);

  const { zoneA } = measureZoneAPills(ctx, canvasW, opts.knownPills, opts.showBBox);
  const { zoneCH } = measureZoneCFormulas(ctx, canvasW, opts.formulas, opts.showBBox);

  const zoneBY = zoneA.y + zoneA.h + zoneGap;
  const neededCanvasH = zoneBY + headerBand + 8 + minZoneBContentH + zoneGap + zoneCH + 8;
  const canvasH = Math.max(opts.minCanvasH ?? 480, neededCanvasH);

  const zoneCY = canvasH - 8 - zoneCH;
  const zoneC: ZoneRect = {
    x: 8,
    y: zoneCY,
    w: canvasW - 16,
    h: zoneCH,
  };

  const zoneB: ZoneRect = {
    x: 8,
    y: zoneBY,
    w: canvasW - 16,
    h: Math.max(headerBand + 8 + minZoneBContentH, zoneC.y - zoneGap - zoneBY),
  };

  const zoneBContent: ZoneRect = {
    x: zoneB.x + 4,
    y: zoneB.y + headerBand + 4,
    w: zoneB.w - 8,
    h: zoneB.h - headerBand - 8,
  };

  return {
    canvasW,
    canvasH,
    headerBand,
    zoneGap,
    zoneA,
    zoneB,
    zoneBContent,
    zoneC,
  };
}

export interface RenderThreeZoneResult {
  geometry: ThreeZoneGeometry;
  bboxes: BBoxItem[];
  hitRegions: InteractiveHitRegion[];
  inspection: SceneGraphInspection;
}

export interface RenderThreeZoneOptions {
  ctx: CanvasRenderingContext2D;
  descriptor: PrimitiveSampleDescriptor;
  canvasW: number;
  minCanvasH?: number;
  minZoneBContentH?: number;
  timeMs: number;
  durationMs?: number;
  stressMode: boolean;
  showBBox: boolean;
  subMode?: string;
  highlightGroup?: string | null;
  gateState?: { resolved: boolean; selectedOption?: number | null };
  drawBackground?: boolean;
}

export function renderThreeZoneScene(opts: RenderThreeZoneOptions): RenderThreeZoneResult {
  const durationMs = opts.durationMs ?? 6000;
  const clampedTimeMs = clamp(opts.timeMs, 0, durationMs);
  const meta = opts.descriptor.getSceneMeta(opts.stressMode, opts.subMode);
  const ctx = opts.ctx;

  const measuredA = measureZoneAPills(ctx, opts.canvasW, meta.knownPills, opts.showBBox);
  const measuredC = measureZoneCFormulas(ctx, opts.canvasW, meta.formulas, opts.showBBox);
  const geometry = computeThreeZoneLayout(ctx, {
    canvasW: opts.canvasW,
    minCanvasH: opts.minCanvasH,
    minZoneBContentH: opts.minZoneBContentH,
    showBBox: opts.showBBox,
    knownPills: meta.knownPills,
    formulas: meta.formulas,
  });

  ctx.clearRect(0, 0, geometry.canvasW, geometry.canvasH);
  if (opts.drawBackground !== false) {
    ctx.save();
    ctx.fillStyle = '#FAF7F0';
    ctx.fillRect(0, 0, geometry.canvasW, geometry.canvasH);
    ctx.restore();
  }

  const bboxes: BBoxItem[] = [];
  const hitRegions: InteractiveHitRegion[] = [];

  // 1. 绘制 Zone A 底板与已知条件胶囊
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
  roundRectPath(ctx, geometry.zoneA.x, geometry.zoneA.y, geometry.zoneA.w, geometry.zoneA.h, 10);
  ctx.fill();
  ctx.strokeStyle = '#E5DEC9';
  ctx.lineWidth = 1;
  ctx.stroke();

  for (const p of measuredA.pills) {
    const pal = deriveSoftPalette(p.color);
    ctx.fillStyle = p.bg;
    roundRectPath(ctx, p.x, p.y, p.w, p.h, 8);
    ctx.fill();
    ctx.strokeStyle = p.border;
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x + 10, p.y + 12, 3.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = pal.text;
    ctx.font = `600 12px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    for (let k = 0; k < p.lines.length; k++) {
      ctx.fillText(p.lines[k], p.x + 18, p.y + 4 + k * 16);
    }

    bboxes.push({
      id: p.id,
      role: 'pill',
      x: p.x,
      y: p.y,
      w: p.w,
      h: p.h,
    });
  }
  ctx.restore();

  // 2. 绘制 Zone B 舞台微底板并分发图元纯函数渲染
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
  roundRectPath(ctx, geometry.zoneB.x, geometry.zoneB.y, geometry.zoneB.w, geometry.zoneB.h, 12);
  ctx.fill();
  ctx.strokeStyle = '#EAE3D2';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  const renderEnv: RenderEnv = {
    ctx,
    zoneB: geometry.zoneBContent,
    timeMs: clampedTimeMs,
    durationMs,
    stressMode: opts.stressMode,
    showBBox: opts.showBBox,
    subMode: opts.subMode,
    highlightGroup: opts.highlightGroup ?? null,
    gateState: opts.gateState,
  };

  const zoneBItems = opts.descriptor.renderZoneB(renderEnv);
  for (const item of zoneBItems) {
    bboxes.push(item);
  }

  // 3. 绘制 Zone C 变色算式收敛槽
  ctx.save();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  roundRectPath(ctx, geometry.zoneC.x, geometry.zoneC.y, geometry.zoneC.w, geometry.zoneC.h, 12);
  ctx.fill();
  ctx.strokeStyle = '#DCD3BE';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  for (const fItem of measuredC.items) {
    const unlocked = clampedTimeMs >= fItem.unlockMs;
    const absX = geometry.zoneC.x + fItem.relX;
    const slideOffset =
      unlocked && fItem.unlockMs > 0
        ? Math.round((1 - easeOutQuad(prog(clampedTimeMs, fItem.unlockMs, fItem.unlockMs + 240))) * 2)
        : 0;
    const absY = geometry.zoneC.y + fItem.relY + slideOffset;
    const isHighlighted = Boolean(opts.highlightGroup && fItem.group === opts.highlightGroup);

    if (fItem.isPill) {
      if (unlocked) {
        const pal = deriveSoftPalette(fItem.color);
        ctx.fillStyle = pal.bg;
        roundRectPath(ctx, absX, absY, fItem.w, fItem.h, 6);
        ctx.fill();
        ctx.strokeStyle = fItem.color;
        ctx.lineWidth = isHighlighted ? 2.2 : 1.4;
        ctx.stroke();

        ctx.fillStyle = fItem.color;
        ctx.font = `700 12px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(fItem.text, absX + fItem.w / 2, absY + fItem.h / 2 + 0.5);

        if (fItem.group) {
          hitRegions.push({
            id: `hit-${fItem.id}`,
            role: 'formulaToken',
            x: absX,
            y: absY,
            w: fItem.w,
            h: fItem.h,
            group: fItem.group,
            label: fItem.text,
            color: fItem.color,
          });
        }
      } else {
        ctx.save();
        ctx.fillStyle = '#F8F5EC';
        roundRectPath(ctx, absX, absY, fItem.w, fItem.h, 6);
        ctx.fill();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#64748B';
        ctx.font = `700 12px ${FONT_MONO}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(fItem.lockedText, absX + fItem.w / 2, absY + fItem.h / 2 + 0.5);
        ctx.restore();
      }
    } else {
      ctx.fillStyle = fItem.color;
      ctx.font = `600 12px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(unlocked ? fItem.text : fItem.lockedText, absX + fItem.w / 2, absY + fItem.h / 2 + 0.5);
    }

    bboxes.push({
      id: fItem.id,
      role: 'formula',
      x: absX,
      y: geometry.zoneC.y + fItem.relY,
      w: fItem.w,
      h: fItem.h,
    });
  }
  ctx.restore();

  // 4. 开启 showBBox 时：登记 Zone A/B/C 顶部 20px 安全头带角标并绘制可视化包围盒叠加层
  const contentBoxesSnapshot = bboxes.slice();
  if (opts.showBBox) {
    const badgeSpecs: Array<{ id: string; z: ZoneRect; tag: string; col: string }> = [
      { id: 'zone-badge-A', z: geometry.zoneA, tag: 'Zone A 已知条件区', col: '#0284C7' },
      { id: 'zone-badge-B', z: geometry.zoneB, tag: 'Zone B 推演主舞台', col: '#7C3AED' },
      { id: 'zone-badge-C', z: geometry.zoneC, tag: 'Zone C 变色算式槽', col: '#059669' },
    ];
    for (const b of badgeSpecs) {
      bboxes.push({
        id: b.id,
        role: 'zoneBadge',
        x: b.z.x + 4,
        y: b.z.y + 2,
        w: 122,
        h: 16,
      });
    }
    drawBBoxDebugOverlay(ctx, geometry, contentBoxesSnapshot);
  }

  // 5. 执行全图 AABB 碰撞与三区越界扫描
  const inspection = inspectSceneGraph(
    bboxes,
    { x: 0, y: 0, w: geometry.canvasW, h: geometry.canvasH },
    {
      zoneBounds: {
        pill: geometry.zoneA,
        graphic: geometry.zoneB,
        label: geometry.zoneB,
        gate: geometry.zoneB,
        formula: geometry.zoneC,
      },
    }
  );

  return {
    geometry,
    bboxes,
    hitRegions,
    inspection,
  };
}

export function drawBBoxDebugOverlay(
  ctx: CanvasRenderingContext2D,
  geometry: ThreeZoneGeometry,
  contentBoxes: readonly BBoxItem[]
): void {
  ctx.save();
  const zones = [
    { z: geometry.zoneA, tag: 'Zone A 已知条件区', col: '#0284C7' },
    { z: geometry.zoneB, tag: 'Zone B 推演主舞台', col: '#7C3AED' },
    { z: geometry.zoneC, tag: 'Zone C 变色算式槽', col: '#059669' },
  ];

  for (const item of zones) {
    ctx.strokeStyle = item.col;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([5, 3]);
    ctx.strokeRect(item.z.x, item.z.y, item.z.w, item.z.h);
    ctx.setLineDash([]);

    ctx.fillStyle = item.col;
    roundRectPath(ctx, item.z.x + 4, item.z.y + 2, 122, 16, 4);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 12px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.tag, item.z.x + 8, item.z.y + 10);
  }

  ctx.strokeStyle = '#10B981';
  ctx.lineWidth = 1.05;
  for (const bx of contentBoxes) {
    ctx.strokeRect(bx.x, bx.y, bx.w, bx.h);
  }

  const gap1MidY = (geometry.zoneA.y + geometry.zoneA.h + geometry.zoneB.y) / 2;
  const gap2MidY = (geometry.zoneB.y + geometry.zoneB.h + geometry.zoneC.y) / 2;
  ctx.fillStyle = '#047857';
  ctx.font = `700 12px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    `↕ 安全距 ${Math.round(geometry.zoneB.y - (geometry.zoneA.y + geometry.zoneA.h))}px`,
    geometry.canvasW - 14,
    gap1MidY
  );
  ctx.fillText(
    `↕ 安全距 ${Math.round(geometry.zoneC.y - (geometry.zoneB.y + geometry.zoneB.h))}px`,
    geometry.canvasW - 14,
    gap2MidY
  );
  ctx.restore();
}

// ============================================================================
// inspectSceneGraph：AABB 碰撞与画布/分区越界严格检测器
// ============================================================================

export interface InspectSceneGraphOptions {
  overlapTolerancePx?: number;
  boundsTolerancePx?: number;
  zoneBounds?: Partial<Record<BBoxItem['role'], ZoneRect>>;
}

function shouldIgnoreCollision(a: BBoxItem, b: BBoxItem): boolean {
  if (a.ignoreCollisionWith && a.ignoreCollisionWith.includes(b.id)) return true;
  if (b.ignoreCollisionWith && b.ignoreCollisionWith.includes(a.id)) return true;
  return false;
}

export function inspectSceneGraph(
  items: readonly BBoxItem[],
  canvasBounds: ZoneRect,
  options?: InspectSceneGraphOptions
): SceneGraphInspection {
  const overlapTol = options?.overlapTolerancePx ?? 1.5;
  const boundsTol = options?.boundsTolerancePx ?? 1.5;
  const collisions: CollisionPair[] = [];
  const outOfBounds: OutOfBoundsViolation[] = [];

  for (const item of items) {
    const itemRect: ZoneRect = { x: item.x, y: item.y, w: item.w, h: item.h };
    if (
      !Number.isFinite(item.x) ||
      !Number.isFinite(item.y) ||
      !Number.isFinite(item.w) ||
      !Number.isFinite(item.h) ||
      item.w < 0 ||
      item.h < 0
    ) {
      outOfBounds.push({
        id: item.id,
        role: item.role,
        itemRect,
        containerRect: canvasBounds,
        reason: 'BBox 坐标或尺寸存在非有限值或负数',
      });
      continue;
    }

    if (
      item.x < canvasBounds.x - boundsTol ||
      item.y < canvasBounds.y - boundsTol ||
      item.x + item.w > canvasBounds.x + canvasBounds.w + boundsTol ||
      item.y + item.h > canvasBounds.y + canvasBounds.h + boundsTol
    ) {
      outOfBounds.push({
        id: item.id,
        role: item.role,
        itemRect,
        containerRect: canvasBounds,
        reason: `超出画布总边界 (${canvasBounds.w}×${canvasBounds.h})`,
      });
    }

    const roleZone = options?.zoneBounds?.[item.role];
    if (roleZone) {
      if (
        item.x < roleZone.x - boundsTol ||
        item.y < roleZone.y - boundsTol ||
        item.x + item.w > roleZone.x + roleZone.w + boundsTol ||
        item.y + item.h > roleZone.y + roleZone.h + boundsTol
      ) {
        outOfBounds.push({
          id: item.id,
          role: item.role,
          itemRect,
          containerRect: roleZone,
          reason: `跨区越界：role=${item.role} 超出所属分区边界`,
        });
      }
    }
  }

  for (let i = 0; i < items.length; i++) {
    const a = items[i];
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j];
      if (shouldIgnoreCollision(a, b)) continue;

      const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (overlapX > overlapTol && overlapY > overlapTol) {
        collisions.push({
          aId: a.id,
          bId: b.id,
          aRole: a.role,
          bRole: b.role,
          overlapX: Number(overlapX.toFixed(2)),
          overlapY: Number(overlapY.toFixed(2)),
        });
      }
    }
  }

  return {
    collisionCount: collisions.length,
    outOfBoundsCount: outOfBounds.length,
    totalBBoxes: items.length,
    collisions,
    outOfBounds,
  };
}

// ============================================================================
// 无头确定性 Canvas 2D 度量与指令记录上下文（供 Vitest 扫描帧像素/字体/确定性）
// ============================================================================

export interface RecordedCanvasOp {
  op: string;
  args: (string | number)[];
  font?: string;
}

export interface HeadlessCanvas2DHandle {
  ctx: CanvasRenderingContext2D;
  ops: RecordedCanvasOp[];
  minFontSizePx: number;
}

function parseFontPx(fontSpec: string): number {
  const m = fontSpec.match(/(\d+(?:\.\d+)?)px/);
  return m ? Number(m[1]) : 12;
}

function estimateTextWidthPx(text: string, fontPx: number): number {
  let width = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    // CJK / 全角符号按 1.02em 估算，ASCII 数字字母按 0.60em 估算
    if (code > 0x2e80) {
      width += fontPx * 1.02;
    } else if (code >= 0x30 && code <= 0x39) {
      width += fontPx * 0.62;
    } else {
      width += fontPx * 0.58;
    }
  }
  return width;
}

export function createHeadlessCanvasContext(width = 390, height = 560): HeadlessCanvas2DHandle {
  const ops: RecordedCanvasOp[] = [];
  let minFontSizePx = Infinity;
  const stateStack: Array<{
    font: string;
    fillStyle: string;
    strokeStyle: string;
    globalAlpha: number;
    lineWidth: number;
    textAlign: CanvasTextAlign;
    textBaseline: CanvasTextBaseline;
  }> = [];

  let current = {
    font: `600 12px ${FONT_SANS}`,
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    textAlign: 'left' as CanvasTextAlign,
    textBaseline: 'alphabetic' as CanvasTextBaseline,
  };

  const mockCanvas = { width, height };

  const ctxObj = {
    canvas: mockCanvas,
    get font() {
      return current.font;
    },
    set font(v: string) {
      current.font = v;
    },
    get fillStyle() {
      return current.fillStyle;
    },
    set fillStyle(v: string) {
      current.fillStyle = String(v);
    },
    get strokeStyle() {
      return current.strokeStyle;
    },
    set strokeStyle(v: string) {
      current.strokeStyle = String(v);
    },
    get globalAlpha() {
      return current.globalAlpha;
    },
    set globalAlpha(v: number) {
      current.globalAlpha = v;
    },
    get lineWidth() {
      return current.lineWidth;
    },
    set lineWidth(v: number) {
      current.lineWidth = v;
    },
    get textAlign() {
      return current.textAlign;
    },
    set textAlign(v: CanvasTextAlign) {
      current.textAlign = v;
    },
    get textBaseline() {
      return current.textBaseline;
    },
    set textBaseline(v: CanvasTextBaseline) {
      current.textBaseline = v;
    },
    lineCap: 'butt' as CanvasLineCap,
    lineJoin: 'miter' as CanvasLineJoin,
    lineDashOffset: 0,
    save() {
      stateStack.push({ ...current });
    },
    restore() {
      const prev = stateStack.pop();
      if (prev) current = prev;
    },
    clearRect(x: number, y: number, w: number, h: number) {
      ops.push({ op: 'clearRect', args: [x, y, w, h] });
    },
    fillRect(x: number, y: number, w: number, h: number) {
      ops.push({ op: 'fillRect', args: [Number(x.toFixed(2)), Number(y.toFixed(2)), Number(w.toFixed(2)), Number(h.toFixed(2)), current.fillStyle] });
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      ops.push({ op: 'strokeRect', args: [Number(x.toFixed(2)), Number(y.toFixed(2)), Number(w.toFixed(2)), Number(h.toFixed(2)), current.strokeStyle] });
    },
    beginPath() {
      ops.push({ op: 'beginPath', args: [] });
    },
    closePath() {
      ops.push({ op: 'closePath', args: [] });
    },
    moveTo(x: number, y: number) {
      ops.push({ op: 'moveTo', args: [Number(x.toFixed(2)), Number(y.toFixed(2))] });
    },
    lineTo(x: number, y: number) {
      ops.push({ op: 'lineTo', args: [Number(x.toFixed(2)), Number(y.toFixed(2))] });
    },
    quadraticCurveTo(cpx: number, cpy: number, x: number, y: number) {
      ops.push({
        op: 'quadraticCurveTo',
        args: [Number(cpx.toFixed(2)), Number(cpy.toFixed(2)), Number(x.toFixed(2)), Number(y.toFixed(2))],
      });
    },
    bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number) {
      ops.push({
        op: 'bezierCurveTo',
        args: [
          Number(cp1x.toFixed(2)),
          Number(cp1y.toFixed(2)),
          Number(cp2x.toFixed(2)),
          Number(cp2y.toFixed(2)),
          Number(x.toFixed(2)),
          Number(y.toFixed(2)),
        ],
      });
    },
    arc(x: number, y: number, r: number, startAngle: number, endAngle: number) {
      ops.push({
        op: 'arc',
        args: [Number(x.toFixed(2)), Number(y.toFixed(2)), Number(r.toFixed(2)), Number(startAngle.toFixed(3)), Number(endAngle.toFixed(3))],
      });
    },
    arcTo(x1: number, y1: number, x2: number, y2: number, r: number) {
      ops.push({
        op: 'arcTo',
        args: [Number(x1.toFixed(2)), Number(y1.toFixed(2)), Number(x2.toFixed(2)), Number(y2.toFixed(2)), Number(r.toFixed(2))],
      });
    },
    ellipse(x: number, y: number, rx: number, ry: number, rot: number, sa: number, ea: number) {
      ops.push({
        op: 'ellipse',
        args: [Number(x.toFixed(2)), Number(y.toFixed(2)), Number(rx.toFixed(2)), Number(ry.toFixed(2)), Number(rot.toFixed(2)), Number(sa.toFixed(2)), Number(ea.toFixed(2))],
      });
    },
    rect(x: number, y: number, w: number, h: number) {
      ops.push({ op: 'rect', args: [Number(x.toFixed(2)), Number(y.toFixed(2)), Number(w.toFixed(2)), Number(h.toFixed(2))] });
    },
    fill() {
      ops.push({ op: 'fill', args: [current.fillStyle, Number(current.globalAlpha.toFixed(3))] });
    },
    stroke() {
      ops.push({ op: 'stroke', args: [current.strokeStyle, Number(current.lineWidth.toFixed(2)), Number(current.globalAlpha.toFixed(3))] });
    },
    clip() {
      ops.push({ op: 'clip', args: [] });
    },
    setLineDash(segments: number[]) {
      ops.push({ op: 'setLineDash', args: [...segments] });
    },
    getLineDash() {
      return [];
    },
    translate(x: number, y: number) {
      ops.push({ op: 'translate', args: [Number(x.toFixed(2)), Number(y.toFixed(2))] });
    },
    scale(x: number, y: number) {
      ops.push({ op: 'scale', args: [Number(x.toFixed(3)), Number(y.toFixed(3))] });
    },
    rotate(angle: number) {
      ops.push({ op: 'rotate', args: [Number(angle.toFixed(3))] });
    },
    setTransform() {},
    fillText(text: string, x: number, y: number) {
      const px = parseFontPx(current.font);
      if (text.trim().length > 0) {
        minFontSizePx = Math.min(minFontSizePx, px);
      }
      ops.push({
        op: 'fillText',
        args: [text, Number(x.toFixed(2)), Number(y.toFixed(2)), current.fillStyle],
        font: current.font,
      });
    },
    strokeText(text: string, x: number, y: number) {
      const px = parseFontPx(current.font);
      if (text.trim().length > 0) {
        minFontSizePx = Math.min(minFontSizePx, px);
      }
      ops.push({
        op: 'strokeText',
        args: [text, Number(x.toFixed(2)), Number(y.toFixed(2)), current.strokeStyle],
        font: current.font,
      });
    },
    measureText(text: string): TextMetrics {
      const px = parseFontPx(current.font);
      const w = estimateTextWidthPx(text, px);
      return { width: w } as TextMetrics;
    },
  };

  return {
    ctx: ctxObj as unknown as CanvasRenderingContext2D,
    get ops() {
      return ops;
    },
    get minFontSizePx() {
      return minFontSizePx === Infinity ? 12 : minFontSizePx;
    },
  };
}
