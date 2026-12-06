/**
 * 数与代数及通用互动 8 种标准黑板图元纯函数确定性渲染器（Primitives A）
 * 严格遵循反模板设计：所有配置与内部命名均为纯数学/几何/度量通用概念，零应用题题材耦合。
 * 所有渲染函数均为 (env, config) => BBoxItem[] 纯函数，支持 0..durationMs 任意随机 Seek 零状态残留重建。
 */

import {
  clamp,
  clamp01,
  drawSmartLabel,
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

function groupPulseBoost(activeGroup: string | null | undefined, targetGroups: readonly string[]): number {
  if (!activeGroup) return 0;
  return targetGroups.includes(activeGroup) ? 1 : 0;
}

// ============================================================================
// ① object_cluster：离散对象分群 / 货币面额凑付点阵图元
// ============================================================================

export interface QueueGroupSegmentSpec {
  key: string;
  count: number;
  color: string;
  startMs: number;
  endMs: number;
  isFocusPivot?: boolean;
  pivotBadge?: string;
  labelText: string;
  labelPlacement: 'topLeft' | 'topRight' | 'bottomCenter';
}

export interface QueueClusterConfig {
  mode: 'queue_group';
  segments: readonly QueueGroupSegmentSpec[];
  convergeStartMs: number;
  convergeEndMs: number;
  totalGroupKey: string;
}

export interface DenominationRowSpec {
  key: string;
  shape: 'note' | 'coin';
  faceLabel: string;
  count: number;
  color: string;
  fillColor: string;
  startMs: number;
  endMs: number;
  subtotalLabel: string;
}

export interface CurrencyClusterConfig {
  mode: 'currency_coins';
  rows: readonly DenominationRowSpec[];
  convergeStartMs: number;
  summaryLabel: string;
  totalGroupKey: string;
}

export type ObjectClusterConfig = QueueClusterConfig | CurrencyClusterConfig;

export function renderObjectClusterZoneB(env: RenderEnv, config: ObjectClusterConfig): BBoxItem[] {
  if (config.mode === 'currency_coins') {
    return renderCurrencyCluster(env, config);
  }
  return renderQueueCluster(env, config);
}

function renderQueueCluster(env: RenderEnv, cfg: QueueClusterConfig): BBoxItem[] {
  const { ctx, zoneB: zb, timeMs, highlightGroup } = env;
  const bboxes: BBoxItem[] = [];

  const totalItems = Math.max(
    1,
    cfg.segments.reduce((acc, seg) => acc + Math.max(0, seg.count), 0)
  );

  const padX = 10;
  const usableW = Math.max(180, zb.w - padX * 2);
  const singleRowStep = usableW / totalItems;
  const multiRow = totalItems > 14 || singleRowStep < 21;
  const maxCols = multiRow ? Math.max(6, Math.min(totalItems, Math.floor(usableW / 22))) : totalItems;
  const rowCount = Math.ceil(totalItems / maxCols);
  const colStepX = usableW / maxCols;
  const availGridH = Math.max(64, zb.h - 108);
  const maxRowStep = rowCount > 1 ? availGridH / rowCount : 30;
  const baseR = multiRow
    ? clamp(Math.min(colStepX * 0.34, maxRowStep * 0.38, 11.5), 4.5, 11.5)
    : clamp(colStepX * 0.33, 8.5, 12.5);
  const rowStepY = multiRow
    ? Math.max(Math.ceil(baseR * 2 + 5), Math.min(Math.round(baseR * 2 + 8), Math.floor(maxRowStep)))
    : 0;
  const gridSpanY = (rowCount - 1) * rowStepY;
  const centerY = Math.round(zb.y + zb.h * 0.52);
  const gridTopEdge = Math.round(centerY - gridSpanY / 2 - baseR);
  const gridBotEdge = Math.round(centerY + gridSpanY / 2 + baseR);

  // 收敛虚线总框（纯背景装饰描边）
  const convP = easeInOutCubic(prog(timeMs, cfg.convergeStartMs, cfg.convergeEndMs));
  if (convP > 0.01) {
    ctx.save();
    ctx.globalAlpha = convP;
    ctx.fillStyle = 'rgba(124, 58, 237, 0.06)';
    roundRectPath(ctx, zb.x + 4, gridTopEdge - 10, zb.w - 8, gridBotEdge - gridTopEdge + 20, 12);
    ctx.fill();
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = '#7C3AED';
    ctx.lineWidth = 1.7;
    ctx.stroke();
    ctx.restore();
  }

  let globalIdx = 0;
  const topMaxY = Math.max(zb.y + 38, gridTopEdge - 14);
  let topLeftCursorY = zb.y + 6;
  let topRightCursorY = zb.y + 6;
  let bottomCursorY = Math.round(gridBotEdge + 16);

  for (const seg of cfg.segments) {
    const segSpan = Math.max(120, seg.endMs - seg.startMs);
    const staggerStep = seg.count > 1 ? (segSpan * 0.62) / (seg.count - 1) : 0;
    const itemAnimDur = Math.max(160, segSpan * 0.38);

    for (let k = 0; k < seg.count; k++) {
      const idx = globalIdx++;
      const enterStart = seg.startMs + k * staggerStep;
      const popScale = easeOutBack(prog(timeMs, enterStart, enterStart + itemAnimDur));
      if (popScale <= 0.02) continue;

      const rowIdx = Math.floor(idx / maxCols);
      const colIdx = idx % maxCols;
      const cx = zb.x + padX + colStepX * (colIdx + 0.5);
      const cy = Math.round(centerY - gridSpanY / 2 + rowIdx * rowStepY);
      const pivotScale = seg.isFocusPivot ? 1 + 0.16 * easeOutBack(prog(timeMs, enterStart, enterStart + 420)) : 1;
      const hi = groupPulseBoost(highlightGroup, [seg.key, cfg.totalGroupKey]);
      const maxSafeR = multiRow
        ? Math.max(4, Math.min(colStepX * 0.43 - 1.2, (rowStepY - 3) / 2))
        : Math.max(8, colStepX * 0.45 - 1.2);
      const r = Math.min(maxSafeR, baseR * clamp(popScale, 0.05, 1.08) * pivotScale * (1 + 0.08 * hi));

      if (seg.isFocusPivot || hi > 0) {
        ctx.save();
        ctx.fillStyle = seg.isFocusPivot ? 'rgba(234, 88, 12, 0.16)' : 'rgba(37, 99, 235, 0.18)';
        ctx.beginPath();
        ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      ctx.save();
      ctx.fillStyle = seg.color;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = multiRow ? 1.3 : 1.8;
      ctx.stroke();

      if (popScale > 0.72 && r >= 8.5) {
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `700 12px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const innerText = seg.isFocusPivot && seg.pivotBadge ? seg.pivotBadge : String(idx + 1);
        ctx.fillText(innerText, cx, cy + 0.5);
      }
      ctx.restore();

      bboxes.push({
        id: `cluster-node-${idx}`,
        role: 'graphic',
        x: Math.round(cx - r),
        y: Math.round(cy - r),
        w: Math.round(r * 2),
        h: Math.round(r * 2),
      });
    }

    if (timeMs >= seg.startMs + 180 && seg.labelText) {
      if (seg.labelPlacement === 'topLeft' && topLeftCursorY + 24 <= topMaxY) {
        const leftBounds: ZoneRect = {
          x: zb.x + 2,
          y: Math.max(zb.y + 2, topLeftCursorY - 2),
          w: Math.floor(zb.w * 0.48) - 2,
          h: Math.max(28, topMaxY - topLeftCursorY + 2),
        };
        const drawn = drawSmartLabel(
          ctx,
          {
            id: `cluster-lbl-${seg.key}`,
            text: seg.labelText,
            anchorX: leftBounds.x + leftBounds.w / 2,
            topY: topLeftCursorY,
            maxW: leftBounds.w,
            accentColor: seg.color,
            bounds: leftBounds,
          },
          bboxes
        );
        topLeftCursorY = drawn.y + drawn.h + 4;
      } else if (seg.labelPlacement === 'topRight' && topRightCursorY + 24 <= topMaxY) {
        const rightX = zb.x + Math.ceil(zb.w * 0.52);
        const rightBounds: ZoneRect = {
          x: rightX,
          y: Math.max(zb.y + 2, topRightCursorY - 2),
          w: zb.x + zb.w - rightX - 2,
          h: Math.max(28, topMaxY - topRightCursorY + 2),
        };
        const drawn = drawSmartLabel(
          ctx,
          {
            id: `cluster-lbl-${seg.key}`,
            text: seg.labelText,
            anchorX: rightBounds.x + rightBounds.w / 2,
            topY: topRightCursorY,
            maxW: rightBounds.w,
            accentColor: seg.color,
            bounds: rightBounds,
          },
          bboxes
        );
        topRightCursorY = drawn.y + drawn.h + 4;
      } else {
        const botBounds: ZoneRect = {
          x: zb.x + 4,
          y: bottomCursorY,
          w: zb.w - 8,
          h: Math.max(30, zb.y + zb.h - bottomCursorY - 2),
        };
        const drawn = drawSmartLabel(
          ctx,
          {
            id: `cluster-lbl-${seg.key}`,
            text: seg.labelText,
            anchorX: zb.x + zb.w / 2,
            topY: bottomCursorY + 2,
            maxW: botBounds.w,
            accentColor: seg.color,
            bounds: botBounds,
          },
          bboxes
        );
        bottomCursorY = drawn.y + drawn.h + 4;
      }
    }
  }

  return bboxes;
}

function renderCurrencyCluster(env: RenderEnv, cfg: CurrencyClusterConfig): BBoxItem[] {
  const { ctx, zoneB: zb, timeMs, highlightGroup } = env;
  const bboxes: BBoxItem[] = [];

  const leftX = zb.x + 4;
  const leftW = Math.floor(zb.w * 0.53);
  const rightX = zb.x + Math.ceil(zb.w * 0.56);
  const rightW = zb.x + zb.w - rightX - 2;

  const rowCount = Math.max(1, cfg.rows.length);
  const summaryReserveH = 68;
  const availRowsH = Math.max(144, zb.h - summaryReserveH - 8);
  const rowSlotH = Math.floor(availRowsH / rowCount);

  for (let r = 0; r < cfg.rows.length; r++) {
    const row = cfg.rows[r];
    const rowTop = zb.y + 4 + r * rowSlotH;
    const rowMidY = rowTop + Math.floor((rowSlotH - 6) / 2);
    const spanMs = Math.max(160, row.endMs - row.startMs);
    const stagger = row.count > 1 ? (spanMs * 0.55) / (row.count - 1) : 0;
    const hi = groupPulseBoost(highlightGroup, [row.key, cfg.totalGroupKey]);

    if (row.shape === 'note') {
      const gap = 5;
      const noteW = clamp(Math.floor((leftW - (row.count - 1) * gap - 6) / Math.max(1, row.count)), 36, 58);
      const noteH = 26;
      for (let i = 0; i < row.count; i++) {
        const appear = easeOutBack(prog(timeMs, row.startMs + i * stagger, row.startMs + i * stagger + spanMs * 0.42));
        if (appear <= 0.02) continue;
        const nx = Math.round(leftX + 2 + i * (noteW + gap));
        const ny = Math.round(rowMidY - noteH / 2);

        ctx.save();
        ctx.globalAlpha = clamp01(appear);
        ctx.fillStyle = row.fillColor;
        roundRectPath(ctx, nx, ny, noteW, noteH, 5);
        ctx.fill();
        ctx.strokeStyle = row.color;
        ctx.lineWidth = hi > 0 ? 2.4 : 1.5;
        ctx.stroke();

        // 纸币内框纹饰
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.12)';
        ctx.lineWidth = 1;
        ctx.strokeRect(nx + 3, ny + 3, noteW - 6, noteH - 6);

        ctx.fillStyle = row.color;
        ctx.font = `700 12px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(row.faceLabel, nx + noteW / 2, ny + noteH / 2 + 0.5);
        ctx.restore();

        bboxes.push({
          id: `currency-${row.key}-${i}`,
          role: 'graphic',
          x: nx,
          y: ny,
          w: noteW,
          h: noteH,
        });
      }
    } else {
      const gap = 4;
      const coinD = clamp(Math.floor((leftW - (row.count - 1) * gap - 6) / Math.max(1, row.count)), 22, 28);
      const coinR = coinD / 2;
      for (let i = 0; i < row.count; i++) {
        const appear = easeOutBack(prog(timeMs, row.startMs + i * stagger, row.startMs + i * stagger + spanMs * 0.42));
        if (appear <= 0.02) continue;
        const cx = Math.round(leftX + 2 + coinR + i * (coinD + gap));
        const cy = Math.round(rowMidY);

        ctx.save();
        ctx.globalAlpha = clamp01(appear);
        ctx.fillStyle = row.fillColor;
        ctx.beginPath();
        ctx.arc(cx, cy, coinR, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = row.color;
        ctx.lineWidth = hi > 0 ? 2.4 : 1.6;
        ctx.stroke();

        ctx.fillStyle = row.color;
        ctx.font = `700 12px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(row.faceLabel, cx, cy + 0.5);
        ctx.restore();

        bboxes.push({
          id: `currency-${row.key}-${i}`,
          role: 'graphic',
          x: Math.round(cx - coinR),
          y: Math.round(cy - coinR),
          w: Math.round(coinD),
          h: Math.round(coinD),
        });
      }
    }

    if (timeMs >= row.startMs + 220) {
      const lblBounds: ZoneRect = {
        x: rightX,
        y: rowTop,
        w: rightW,
        h: rowSlotH - 4,
      };
      drawSmartLabel(
        ctx,
        {
          id: `currency-sub-${row.key}`,
          text: row.subtotalLabel,
          anchorX: rightX + rightW / 2,
          topY: rowTop + 2,
          maxW: rightW,
          accentColor: row.color,
          bounds: lblBounds,
        },
        bboxes
      );
    }
  }

  if (timeMs >= cfg.convergeStartMs) {
    const sumTop = zb.y + 4 + rowCount * rowSlotH + 4;
    const sumBounds: ZoneRect = {
      x: zb.x + 4,
      y: sumTop,
      w: zb.w - 8,
      h: Math.max(44, zb.y + zb.h - sumTop - 2),
    };
    drawSmartLabel(
      ctx,
      {
        id: 'currency-total-summary',
        text: cfg.summaryLabel,
        anchorX: zb.x + zb.w / 2,
        topY: sumTop + 2,
        maxW: sumBounds.w,
        accentColor: '#7C3AED',
        bounds: sumBounds,
      },
      bboxes
    );
  }

  return bboxes;
}

// ============================================================================
// ② segment_bar：双对齐对比线段图（和差移多平分 / 盈亏双方案对比）
// ============================================================================

export interface SegmentBarConfig {
  mode?: 'sum_diff';
  labelA: string;
  labelB: string;
  baseValue: number;
  diffValue: number;
  totalValue: number;
  remainEqualSum: number;
  unitSuffix: string;
  diffMarkLabel: string;
  diffDetachedLabel: string;
  equalResolvedLabel: string;
  groupKeys: {
    base: string;
    diff: string;
    total: string;
  };
}

export interface SurplusDeficitBarConfig {
  mode: 'surplus_deficit';
  labelPlanA: string;
  labelPlanB: string;
  planABarText: string;
  planBBarText: string;
  surplusTag: string;
  deficitTag: string;
  topStatusAt: (timeMs: number) => string;
  bottomConclusionAt: (timeMs: number) => string;
  groupKeys: {
    surplus: string;
    deficit: string;
    totalGap: string;
    recipients: string;
  };
}

export type SegmentBarAnyConfig = SegmentBarConfig | SurplusDeficitBarConfig;

export function renderSegmentBarZoneB(env: RenderEnv, cfg: SegmentBarAnyConfig): BBoxItem[] {
  if (cfg.mode === 'surplus_deficit') {
    return renderSurplusDeficitBars(env, cfg);
  }
  const { ctx, zoneB: zb, timeMs, highlightGroup } = env;
  const bboxes: BBoxItem[] = [];

  const growP = easeOutCubic(prog(timeMs, 50, 1300));
  const markDiffP = easeOutCubic(prog(timeMs, 1450, 2500));
  const detachP = easeInOutCubic(prog(timeMs, 2800, 4200));
  const equalGlowP = easeOutCubic(prog(timeMs, 4350, 5400));

  const leftTitleW = 42;
  const rightBraceColW = clamp(Math.floor(zb.w * 0.31), 86, 108);
  const detachShiftMax = 14;
  const barStartX = zb.x + leftTitleW + 8;
  const rightBraceX = zb.x + zb.w - rightBraceColW - 4;
  const maxBarFullW = Math.max(92, rightBraceX - barStartX - detachShiftMax - 12);

  const largerVal = Math.max(1, cfg.baseValue + cfg.diffValue);
  const baseW = (maxBarFullW * cfg.baseValue) / largerVal;
  const diffW = (maxBarFullW * cfg.diffValue) / largerVal;

  const topBandH = 58;
  const row1Y = zb.y + topBandH + 22;
  const row2Y = row1Y + 46;
  const barH = 24;

  const hiBase = groupPulseBoost(highlightGroup, [cfg.groupKeys?.base ?? 'base']);
  const hiDiff = groupPulseBoost(highlightGroup, [cfg.groupKeys?.diff ?? 'diff']);
  const hiTotal = groupPulseBoost(highlightGroup, [cfg.groupKeys?.total ?? 'total']);

  // 左侧双行标题
  ctx.save();
  ctx.font = `700 12px ${FONT_SANS}`;
  ctx.fillStyle = '#1E293B';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(cfg.labelA ?? '甲', zb.x + 6, row1Y + barH / 2);
  ctx.fillText(cfg.labelB ?? '乙', zb.x + 6, row2Y + barH / 2);
  ctx.restore();

  bboxes.push({ id: 'seg-title-A', role: 'label', x: zb.x + 4, y: row1Y + 2, w: leftTitleW - 2, h: barH - 4 });
  bboxes.push({ id: 'seg-title-B', role: 'label', x: zb.x + 4, y: row2Y + 2, w: leftTitleW - 2, h: barH - 4 });

  // 量 A 基准段与量 B 基准段
  const curBaseW = Math.max(6, Math.round(baseW * growP));
  ctx.save();
  ctx.fillStyle = equalGlowP > 0.25 ? '#0284C7' : '#2563EB';
  roundRectPath(ctx, barStartX, row1Y, curBaseW, barH, 6);
  ctx.fill();
  if (hiBase > 0) {
    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }

  roundRectPath(ctx, barStartX, row2Y, curBaseW, barH, 6);
  ctx.fill();
  if (hiBase > 0) {
    ctx.strokeStyle = '#1D4ED8';
    ctx.lineWidth = 2.4;
    ctx.stroke();
  }
  ctx.restore();

  bboxes.push({ id: 'seg-bar-A-base', role: 'graphic', x: barStartX, y: row1Y, w: curBaseW, h: barH });
  bboxes.push({ id: 'seg-bar-B-base', role: 'graphic', x: barStartX, y: row2Y, w: curBaseW, h: barH });

  // 量 A 多出的差值段（支持大括号标差 -> 平滑右移半透明剥离）
  if (growP > 0.52 && cfg.diffValue > 0) {
    const extraGrow = clamp01((growP - 0.52) / 0.48);
    const curDiffW = Math.max(6, Math.round(diffW * extraGrow));
    const shiftX = Math.round(detachP * detachShiftMax);
    const shiftY = Math.round(-detachP * 4);
    const dx = Math.round(barStartX + baseW + 2 + shiftX);
    const dy = row1Y + shiftY;

    ctx.save();
    ctx.globalAlpha = lerp(1, 0.36, detachP);
    ctx.fillStyle = markDiffP > 0.1 ? '#DC2626' : '#3B82F6';
    roundRectPath(ctx, dx, dy, curDiffW, barH, 6);
    ctx.fill();
    if (detachP > 0.15 || hiDiff > 0) {
      ctx.globalAlpha = 0.92;
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = hiDiff > 0 ? 2.4 : 1.5;
      ctx.stroke();
    }
    ctx.restore();

    bboxes.push({ id: 'seg-bar-A-diff', role: 'graphic', x: dx, y: dy, w: curDiffW, h: barH });

    // 上方大括号 { 标差与切走标签
    if (markDiffP > 0.08) {
      const braceTopY = dy - 8;
      ctx.save();
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(dx + 1, braceTopY + 5);
      ctx.lineTo(dx + 1, braceTopY);
      ctx.lineTo(dx + curDiffW / 2, braceTopY - 3);
      ctx.lineTo(dx + curDiffW - 1, braceTopY);
      ctx.lineTo(dx + curDiffW - 1, braceTopY + 5);
      ctx.stroke();
      ctx.restore();

      const topBounds: ZoneRect = {
        x: zb.x + 4,
        y: zb.y + 2,
        w: rightBraceX - zb.x - 8,
        h: topBandH,
      };
      drawSmartLabel(
        ctx,
        {
          id: 'seg-diff-callout',
          text: detachP > 0.5 ? cfg.diffDetachedLabel : cfg.diffMarkLabel,
          anchorX: dx + curDiffW / 2,
          topY: zb.y + 4,
          maxW: topBounds.w,
          accentColor: '#DC2626',
          bounds: topBounds,
        },
        bboxes
      );
    }
  }

  // 等长虚线对齐线与段内数值浮现
  if (markDiffP > 0.1) {
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = equalGlowP > 0.2 ? '#059669' : '#64748B';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(barStartX + baseW, row1Y - 4);
    ctx.lineTo(barStartX + baseW, row2Y + barH + 5);
    ctx.stroke();
    ctx.restore();
  }

  if (equalGlowP > 0.15 && curBaseW >= 34) {
    const valStr = `${cfg.baseValue}${cfg.unitSuffix}`;
    ctx.save();
    ctx.globalAlpha = equalGlowP;
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(valStr, barStartX + curBaseW / 2, row1Y + barH / 2 + 0.5);
    ctx.fillText(valStr, barStartX + curBaseW / 2, row2Y + barH / 2 + 0.5);
    ctx.restore();
  }

  // 右侧总括大括号 { 与剩余/总和标签
  if (growP > 0.35) {
    const braceMidY = (row1Y + row2Y + barH) / 2;
    ctx.save();
    ctx.strokeStyle = detachP > 0.5 ? '#D97706' : '#059669';
    ctx.lineWidth = hiTotal > 0 ? 2.5 : 1.7;
    ctx.beginPath();
    ctx.moveTo(rightBraceX, row1Y + 2);
    ctx.lineTo(rightBraceX + 6, row1Y + 4);
    ctx.lineTo(rightBraceX + 6, braceMidY - 3);
    ctx.lineTo(rightBraceX + 10, braceMidY);
    ctx.lineTo(rightBraceX + 6, braceMidY + 3);
    ctx.lineTo(rightBraceX + 6, row2Y + barH - 4);
    ctx.lineTo(rightBraceX, row2Y + barH - 2);
    ctx.stroke();
    ctx.restore();

    const rightBounds: ZoneRect = {
      x: rightBraceX + 12,
      y: row1Y - 8,
      w: zb.x + zb.w - (rightBraceX + 12) - 2,
      h: row2Y + barH - row1Y + 20,
    };
    const braceText =
      detachP > 0.55
        ? `余 ${cfg.remainEqualSum}${cfg.unitSuffix}`
        : `共 ${cfg.totalValue}${cfg.unitSuffix}`;
    drawSmartLabel(
      ctx,
      {
        id: 'seg-sum-brace-label',
        text: braceText,
        anchorX: rightBounds.x + rightBounds.w / 2,
        topY: Math.round(braceMidY - 14),
        maxW: rightBounds.w,
        accentColor: detachP > 0.55 ? '#D97706' : '#059669',
        bounds: rightBounds,
      },
      bboxes
    );
  }

  // 底部平分收敛结论条
  if (equalGlowP > 0.12) {
    const botTop = row2Y + barH + 12;
    const botBounds: ZoneRect = {
      x: zb.x + 4,
      y: botTop,
      w: zb.w - 8,
      h: Math.max(36, zb.y + zb.h - botTop - 2),
    };
    drawSmartLabel(
      ctx,
      {
        id: 'seg-equal-conclusion',
        text: cfg.equalResolvedLabel,
        anchorX: zb.x + zb.w / 2,
        topY: botTop + 2,
        maxW: botBounds.w,
        accentColor: '#059669',
        bounds: botBounds,
      },
      bboxes
    );
  }

  return bboxes;
}

function renderSurplusDeficitBars(env: RenderEnv, cfg: SurplusDeficitBarConfig): BBoxItem[] {
  const { ctx, zoneB: zb, timeMs, highlightGroup } = env;
  const bboxes: BBoxItem[] = [];

  const planAP = easeOutCubic(prog(timeMs, 80, 1450));
  const planBP = easeOutCubic(prog(timeMs, 1550, 2900));
  const braceGapP = easeInOutCubic(prog(timeMs, 3000, 4250));
  const solveP = easeOutBack(prog(timeMs, 4400, 5500));

  const hiSurplus = groupPulseBoost(highlightGroup, [cfg.groupKeys?.surplus ?? 'surplus', cfg.groupKeys?.totalGap ?? 'totalGap']);
  const hiDeficit = groupPulseBoost(highlightGroup, [cfg.groupKeys?.deficit ?? 'deficit', cfg.groupKeys?.totalGap ?? 'totalGap']);
  const hiRecip = groupPulseBoost(highlightGroup, [cfg.groupKeys?.recipients ?? 'recipients']);

  // 顶部阶段状态提示卡
  const topBounds: ZoneRect = {
    x: zb.x + 4,
    y: zb.y + 2,
    w: zb.w - 8,
    h: 56,
  };
  drawSmartLabel(
    ctx,
    {
      id: 'sd-top-status',
      text: cfg.topStatusAt(timeMs),
      anchorX: zb.x + zb.w / 2,
      topY: zb.y + 4,
      maxW: topBounds.w,
      accentColor: timeMs < 2950 ? '#2563EB' : '#7C3AED',
      bounds: topBounds,
    },
    bboxes
  );

  const titleFontPx = 12;
  ctx.save();
  ctx.font = `700 ${titleFontPx}px ${FONT_SANS}`;
  const measuredTitleW = Math.max(ctx.measureText(cfg.labelPlanA).width, ctx.measureText(cfg.labelPlanB).width);
  ctx.restore();
  const leftTitleW = Math.min(Math.max(48, Math.ceil(measuredTitleW) + 10), Math.max(48, zb.w * 0.42));
  const barStartX = zb.x + leftTitleW + 6;
  const trackW = Math.max(90, zb.w - leftTitleW - 16);
  const allocAW = Math.round(trackW * 0.55);
  const surplusW = Math.round(trackW * 0.23);
  const deficitW = trackW - allocAW - surplusW;
  const supplyLineX = barStartX + allocAW + surplusW;

  const row1Y = zb.y + 78;
  const row2Y = zb.y + 122;
  const barH = 24;

  // 左侧双方案标题
  ctx.save();
  ctx.font = `700 ${titleFontPx}px ${FONT_SANS}`;
  ctx.fillStyle = '#1E293B';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(cfg.labelPlanA, zb.x + 4, row1Y + barH / 2);
  ctx.fillText(cfg.labelPlanB, zb.x + 4, row2Y + barH / 2);
  ctx.restore();

  bboxes.push({ id: 'sd-title-A', role: 'label', x: zb.x + 4, y: row1Y + 2, w: leftTitleW - 4, h: barH - 4 });
  bboxes.push({ id: 'sd-title-B', role: 'label', x: zb.x + 4, y: row2Y + 2, w: leftTitleW - 4, h: barH - 4 });

  // 实际物品总量竖向基准虚线（固定不变量！）
  ctx.save();
  ctx.setLineDash([4, 3]);
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(supplyLineX, row1Y - 8);
  ctx.lineTo(supplyLineX, row2Y + barH + 6);
  ctx.stroke();
  ctx.restore();

  // 方案一：每人分 3 个已分出段 + 右侧多出的 [+4盈] 绿实段（刚好顶到实际总量基准线）
  if (planAP > 0.04) {
    const curAW = Math.max(8, Math.round((allocAW - 2) * planAP));
    ctx.save();
    ctx.fillStyle = '#2563EB';
    roundRectPath(ctx, barStartX, row1Y, curAW, barH, 6);
    ctx.fill();
    if (hiRecip > 0) {
      ctx.strokeStyle = '#1E3A8A';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }
    if (curAW >= 64) {
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 12px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cfg.planABarText, barStartX + curAW / 2, row1Y + barH / 2 + 0.5);
    }
    ctx.restore();
    bboxes.push({ id: 'sd-alloc-A', role: 'graphic', x: barStartX, y: row1Y, w: curAW, h: barH });

    if (planAP > 0.55) {
      const sGrow = clamp01((planAP - 0.55) / 0.45);
      const sx = barStartX + allocAW + 2;
      const sw = Math.max(8, Math.round((surplusW - 3) * sGrow));
      ctx.save();
      ctx.fillStyle = '#059669';
      roundRectPath(ctx, sx, row1Y, sw, barH, 6);
      ctx.fill();
      if (hiSurplus > 0) {
        ctx.strokeStyle = '#064E3B';
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }
      if (sw >= 34) {
        ctx.fillStyle = '#FFFFFF';
        ctx.font = `700 12px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(cfg.surplusTag, sx + sw / 2, row1Y + barH / 2 + 0.5);
      }
      ctx.restore();
      bboxes.push({ id: 'sd-surplus-seg', role: 'graphic', x: sx, y: row1Y, w: sw, h: barH });
    }
  }

  // 方案二：每人分 4 个实有段（把盈出的4个也分光）+ 越过总量线的 [-2亏] 红虚线缺口段
  if (planBP > 0.04) {
    const fullRealW = allocAW + surplusW - 1;
    const curBW = Math.max(8, Math.round(fullRealW * clamp01(planBP / 0.7)));
    ctx.save();
    ctx.fillStyle = '#0284C7';
    roundRectPath(ctx, barStartX, row2Y, curBW, barH, 6);
    ctx.fill();
    if (hiRecip > 0) {
      ctx.strokeStyle = '#0C4A6E';
      ctx.lineWidth = 2.2;
      ctx.stroke();
    }
    if (curBW >= 72) {
      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 12px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(cfg.planBBarText, barStartX + curBW / 2, row2Y + barH / 2 + 0.5);
    }
    ctx.restore();
    bboxes.push({ id: 'sd-alloc-B', role: 'graphic', x: barStartX, y: row2Y, w: curBW, h: barH });

    if (planBP > 0.62) {
      const dGrow = clamp01((planBP - 0.62) / 0.38);
      const dx = supplyLineX + 3;
      const dw = Math.max(8, Math.round((deficitW - 3) * dGrow));
      ctx.save();
      ctx.fillStyle = '#FEF2F2';
      roundRectPath(ctx, dx, row2Y, dw, barH, 6);
      ctx.fill();
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = '#DC2626';
      ctx.lineWidth = hiDeficit > 0 ? 2.4 : 1.7;
      ctx.stroke();
      ctx.setLineDash([]);
      if (dw >= 34) {
        ctx.fillStyle = '#DC2626';
        ctx.font = `700 12px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(cfg.deficitTag, dx + dw / 2, row2Y + barH / 2 + 0.5);
      }
      ctx.restore();
      bboxes.push({ id: 'sd-deficit-seg', role: 'graphic', x: dx, y: row2Y, w: dw, h: barH });
    }
  }

  // 横跨 [+4盈] 与 [-2亏] 的总差大括号 { ：一眼看清两次需求相差 = 4 + 2 = 6！
  if (braceGapP > 0.08) {
    const bLeft = barStartX + allocAW + 2;
    const bRight = supplyLineX + deficitW;
    const bMid = (bLeft + bRight) / 2;
    const by = row2Y + barH + 5;

    ctx.save();
    ctx.globalAlpha = braceGapP;
    ctx.strokeStyle = '#7C3AED';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(bLeft, by);
    ctx.lineTo(bLeft, by + 5);
    ctx.lineTo(bMid, by + 8);
    ctx.lineTo(bRight, by + 5);
    ctx.lineTo(bRight, by);
    ctx.stroke();
    ctx.restore();

    const botTop = row2Y + barH + 16;
    const botBounds: ZoneRect = {
      x: zb.x + 4,
      y: botTop,
      w: zb.w - 8,
      h: Math.max(40, zb.y + zb.h - botTop - 2),
    };
    drawSmartLabel(
      ctx,
      {
        id: 'sd-bot-conclusion',
        text: cfg.bottomConclusionAt(timeMs),
        anchorX: zb.x + zb.w / 2,
        topY: botTop + 2,
        maxW: botBounds.w,
        accentColor: solveP > 0.2 ? '#059669' : '#7C3AED',
        bounds: botBounds,
      },
      bboxes
    );
  }

  return bboxes;
}

// ============================================================================
// ③ fraction_pie_grid：等分圆饼切分、退淡分离与折线引出右侧图例
// ============================================================================

export interface FractionPieGridConfig {
  totalParts: number;
  removedParts: number;
  remainParts: number;
  removedLegendText: string;
  remainLegendText: string;
  groupKeys: {
    whole: string;
    removed: string;
    remain: string;
  };
}

export function renderFractionPieGridZoneB(env: RenderEnv, cfg: FractionPieGridConfig): BBoxItem[] {
  const { ctx, zoneB: zb, timeMs, highlightGroup } = env;
  const bboxes: BBoxItem[] = [];

  const cutP = easeOutCubic(prog(timeMs, 0, 1550));
  const removeP = easeInOutCubic(prog(timeMs, 1650, 3600));
  const remainP = easeOutCubic(prog(timeMs, 3700, 5200));

  const pieAreaW = Math.floor(zb.w * 0.48);
  const pieCx = zb.x + Math.round(pieAreaW * 0.52);
  const pieCy = zb.y + Math.round(zb.h * 0.53);
  const maxR = Math.min(Math.floor(pieAreaW * 0.39), Math.floor(zb.h * 0.32));
  const radius = clamp(maxR, 42, 64);

  const gk = cfg.groupKeys ?? { whole: 'whole', removed: 'removed', remain: 'remain' };
  const removedLegendText = cfg.removedLegendText || '已取走部分';
  const remainLegendText = cfg.remainLegendText || '剩余部分';

  const hiRemoved = groupPulseBoost(highlightGroup, [gk.removed ?? 'removed']);
  const hiRemain = groupPulseBoost(highlightGroup, [gk.remain ?? 'remain', gk.whole ?? 'whole']);

  const parts = Math.max(2, cfg.totalParts);
  const stepAng = (Math.PI * 2) / parts;
  const remainMidIdx = cfg.removedParts + (parts - cfg.removedParts - 1) / 2;
  const remainMidAngle = -Math.PI / 2 + stepAng * (remainMidIdx + 0.5);

  // 第 1 阶段初始完整圆盘底色（确保首帧呈现“一整张圆饼”，随后逐刀等分切开）
  if (cutP < 0.98) {
    ctx.save();
    ctx.fillStyle = '#D1FAE5';
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(pieCx, pieCy, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  for (let i = 0; i < parts; i++) {
    const a0 = -Math.PI / 2 + i * stepAng;
    const a1 = a0 + stepAng;
    const mid = (a0 + a1) / 2;
    const isRemoved = i < cfg.removedParts;

    const sliceStartMs = (i / parts) * 950;
    const sliceCutP = easeOutCubic(prog(timeMs, sliceStartMs, sliceStartMs + 520));
    if (sliceCutP <= 0.02) continue;

    const sliceStaggerP = isRemoved
      ? easeOutCubic(prog(timeMs, 1650 + i * 210, 2300 + i * 210))
      : 0;
    const offsetDist = isRemoved ? sliceStaggerP * 11 : remainP * 2.5;
    const scale = isRemoved
      ? lerp(1, 0.86, sliceStaggerP) * (1 + 0.08 * hiRemoved)
      : 1 + 0.04 * remainP + 0.08 * hiRemain;

    const sx = pieCx + Math.cos(mid) * offsetDist;
    const sy = pieCy + Math.sin(mid) * offsetDist;
    const sr = radius * scale;
    const curEnd = a0 + (a1 - a0) * sliceCutP;
    const gapAng = 0.016 * cutP * sliceCutP;

    ctx.save();
    ctx.globalAlpha = isRemoved ? lerp(1, 0.32, sliceStaggerP) : 1;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.arc(sx, sy, sr, a0 + gapAng, Math.max(a0 + gapAng + 0.01, curEnd - gapAng));
    ctx.closePath();

    if (!isRemoved && remainP > 0.1) {
      ctx.fillStyle = '#10B981';
    } else {
      ctx.fillStyle = isRemoved && sliceStaggerP > 0.2 ? '#F87171' : '#34D399';
    }
    ctx.fill();

    ctx.lineWidth = !isRemoved && remainP > 0.1 ? 2.5 : 1.4;
    ctx.strokeStyle = !isRemoved && remainP > 0.1 ? '#047857' : isRemoved && sliceStaggerP > 0.3 ? '#DC2626' : '#065F46';
    if (isRemoved && sliceStaggerP > 0.4) ctx.setLineDash([3, 3]);
    ctx.stroke();

    if (sliceCutP > 0.7) {
      ctx.setLineDash([]);
      ctx.globalAlpha = isRemoved ? lerp(0.95, 0.55, sliceStaggerP) : 1;
      ctx.fillStyle = '#0F172A';
      ctx.font = `700 12px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), sx + Math.cos(mid) * (sr * 0.62), sy + Math.sin(mid) * (sr * 0.62));
    }
    ctx.restore();
  }

  const piePad = 10;
  bboxes.push({
    id: 'fraction-pie-disk',
    role: 'graphic',
    x: Math.round(pieCx - radius - piePad),
    y: Math.round(pieCy - radius - piePad),
    w: Math.round((radius + piePad) * 2),
    h: Math.round((radius + piePad) * 2),
  });

  const legendX = zb.x + pieAreaW + 8;
  const legendW = zb.x + zb.w - legendX - 4;

  if (removeP > 0.12) {
    const topLegendBounds: ZoneRect = {
      x: legendX,
      y: zb.y + 16,
      w: legendW,
      h: Math.floor(zb.h * 0.40),
    };
    drawSmartLabel(
      ctx,
      {
        id: 'fraction-legend-removed',
        text: removedLegendText,
        anchorX: legendX,
        topY: zb.y + 22,
        maxW: legendW,
        accentColor: '#DC2626',
        align: 'left',
        bounds: topLegendBounds,
      },
      bboxes
    );
  }

  if (remainP > 0.08) {
    const botLegendTop = zb.y + Math.floor(zb.h * 0.52);
    const botLegendBounds: ZoneRect = {
      x: legendX,
      y: botLegendTop,
      w: legendW,
      h: zb.y + zb.h - botLegendTop - 4,
    };
    const remBox = drawSmartLabel(
      ctx,
      {
        id: 'fraction-legend-remain',
        text: remainLegendText,
        anchorX: legendX,
        topY: botLegendTop + 6,
        maxW: legendW,
        accentColor: '#059669',
        align: 'left',
        bounds: botLegendBounds,
      },
      bboxes
    );

    // 翡翠绿折线引导线：按 remainP 从剩余扇形外缘动态延伸至右侧图例
    const anchorX = pieCx + Math.cos(remainMidAngle) * (radius + 4);
    const anchorY = pieCy + Math.sin(remainMidAngle) * (radius + 4);
    const kneeY = Math.max(zb.y + 6, Math.min(anchorY - 12, pieCy - radius - 10));
    const targetX = remBox.x;
    const targetY = remBox.y + remBox.h / 2;

    const pts: Array<[number, number]> = [
      [anchorX, anchorY],
      [anchorX, kneeY],
      [targetX - 6, kneeY],
      [targetX - 2, targetY],
    ];
    const segLens = pts.slice(1).map((p, idx) => Math.hypot(p[0] - pts[idx][0], p[1] - pts[idx][1]));
    const totalLen = segLens.reduce((a, b) => a + b, 0) || 1;
    let drawRem = totalLen * clamp01(remainP * 1.15);

    ctx.save();
    ctx.globalAlpha = remainP;
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let s = 0; s < segLens.length && drawRem > 0; s++) {
      const len = segLens[s] || 1;
      const frac = Math.min(1, drawRem / len);
      const nx = lerp(pts[s][0], pts[s + 1][0], frac);
      const ny = lerp(pts[s][1], pts[s + 1][1], frac);
      ctx.lineTo(nx, ny);
      drawRem -= len;
    }
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.fillStyle = '#059669';
    ctx.beginPath();
    ctx.arc(anchorX, anchorY, 3.2, 0, Math.PI * 2);
    if (remainP > 0.78) {
      ctx.arc(targetX - 2, targetY, 3.2, 0, Math.PI * 2);
    }
    ctx.fill();
    ctx.restore();
  }

  return bboxes;
}

// ============================================================================
// ⑤ formula_stack：双定额单元分组阵列 + 多步括号算式点选反向高亮
// ============================================================================

export interface FormulaStackVisualConfig {
  unitCount: number;
  baseQuota: number;
  extraQuota: number;
  typeBCount: number;
  badgeTypeA: string;
  badgeTypeB: string;
  stageHints: {
    initial: string;
    detached: string;
    resolved: string;
  };
  bottomLegendText: string;
  groupKeys: {
    units: string;
    totalSub: string;
    detachedSub: string;
    typeB: string;
    typeA: string;
  };
}

export function renderFormulaStackZoneB(env: RenderEnv, cfg: FormulaStackVisualConfig): BBoxItem[] {
  const { ctx, zoneB: zb, timeMs, highlightGroup } = env;
  const bboxes: BBoxItem[] = [];

  const detachP = easeInOutCubic(prog(timeMs, 1500, 2900));
  const typeBRevealP = easeOutBack(prog(timeMs, 3200, 4300));
  const typeARevealP = easeOutBack(prog(timeMs, 4600, 5600));

  const topHint =
    timeMs < 1500
      ? cfg.stageHints.initial
      : timeMs < 3200
        ? cfg.stageHints.detached
        : cfg.stageHints.resolved;

  const topBounds: ZoneRect = {
    x: zb.x + 4,
    y: zb.y + 2,
    w: zb.w - 8,
    h: 58,
  };
  drawSmartLabel(
    ctx,
    {
      id: 'fstack-stage-hint',
      text: topHint,
      anchorX: zb.x + zb.w / 2,
      topY: zb.y + 4,
      maxW: topBounds.w,
      accentColor: '#7C3AED',
      bounds: topBounds,
    },
    bboxes
  );

  const count = Math.max(1, cfg.unitCount);
  const typeAEnd = Math.max(0, count - cfg.typeBCount);
  const padX = 8;
  const slotW = (zb.w - padX * 2) / count;
  const unitR = clamp(slotW * 0.30, 9.2, 12.8);
  const unitCy = zb.y + Math.round(zb.h * 0.48);
  const baselineY = unitCy + Math.round(unitR + 28);

  const hiUnits = groupPulseBoost(highlightGroup, [cfg.groupKeys?.units ?? 'units']);
  const hiTotalSub = groupPulseBoost(highlightGroup, [cfg.groupKeys?.totalSub ?? 'totalSub']);
  const hiDetached = groupPulseBoost(highlightGroup, [cfg.groupKeys?.detachedSub ?? 'detachedSub']);
  const hiTypeB = groupPulseBoost(highlightGroup, [cfg.groupKeys?.typeB ?? 'typeB']);
  const hiTypeA = groupPulseBoost(highlightGroup, [cfg.groupKeys?.typeA ?? 'typeA']);

  // 基准横线
  ctx.save();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(zb.x + padX, baselineY + 6);
  ctx.lineTo(zb.x + zb.w - padX, baselineY + 6);
  ctx.stroke();

  for (let i = 0; i < count; i++) {
    const isTypeB = i >= typeAEnd;
    const cx = zb.x + padX + slotW * (i + 0.5);
    const unitHi = hiUnits + (isTypeB ? hiTypeB : hiTypeA);
    const r = Math.min(slotW * 0.41, unitR * (1 + 0.12 * unitHi));

    if (unitHi > 0) {
      ctx.fillStyle = isTypeB ? 'rgba(124, 58, 237, 0.18)' : 'rgba(5, 150, 105, 0.18)';
      ctx.beginPath();
      ctx.arc(cx, unitCy, r + 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // 顶部区分类别特征角标
    if (isTypeB && typeBRevealP > 0.05) {
      const crestH = 10 * clamp01(typeBRevealP);
      ctx.fillStyle = '#7C3AED';
      roundRectPath(ctx, cx - 5.5, unitCy - r - crestH + 1, 3.8, crestH, 2);
      ctx.fill();
      roundRectPath(ctx, cx + 1.7, unitCy - r - crestH + 1, 3.8, crestH, 2);
      ctx.fill();
    } else if (!isTypeB && typeARevealP > 0.05) {
      ctx.fillStyle = '#059669';
      ctx.beginPath();
      ctx.arc(cx, unitCy - r - 2.5 * clamp01(typeARevealP), 3.5 * clamp01(typeARevealP), 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle =
      isTypeB && typeBRevealP > 0.2
        ? '#F3E8FF'
        : !isTypeB && typeARevealP > 0.2
          ? '#ECFDF5'
          : '#FFFBEB';
    ctx.strokeStyle =
      isTypeB && typeBRevealP > 0.2
        ? '#7C3AED'
        : !isTypeB && typeARevealP > 0.2
          ? '#059669'
          : '#D97706';
    ctx.lineWidth = unitHi > 0 ? 2.5 : 1.9;
    ctx.beginPath();
    ctx.arc(cx, unitCy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#1E293B';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const labelChar =
      isTypeB && typeBRevealP > 0.5
        ? cfg.badgeTypeB
        : !isTypeB && typeARevealP > 0.5
          ? cfg.badgeTypeA
          : String(i + 1);
    ctx.fillText(labelChar, cx, unitCy + 0.5);

    const subCount = cfg.baseQuota + (isTypeB ? cfg.extraQuota : 0);
    for (let s = 0; s < subCount; s++) {
      const isDetached = s < cfg.baseQuota;
      const sx = cx + (s - (subCount - 1) / 2) * 5.6;
      const sy = isDetached ? lerp(baselineY, unitCy + r + 7, detachP) : baselineY;
      const dotHi = hiTotalSub + (isDetached ? hiDetached : hiTypeB);
      const dotR = 3.1 * (1 + 0.26 * dotHi);

      ctx.globalAlpha = isDetached ? lerp(1, 0.62, detachP) : 1;
      ctx.fillStyle = isDetached
        ? detachP > 0.2
          ? '#EA580C'
          : '#2563EB'
        : typeBRevealP > 0.15
          ? '#7C3AED'
          : '#2563EB';
      ctx.beginPath();
      ctx.arc(sx, sy, dotR, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    const boxW = Math.max(16, Math.floor(slotW * 0.82));
    bboxes.push({
      id: `fstack-unit-${i}`,
      role: 'graphic',
      x: Math.round(cx - boxW / 2),
      y: Math.round(unitCy - r - 11),
      w: boxW,
      h: Math.round(baselineY - unitCy + r + 16),
    });
  }
  ctx.restore();

  if (timeMs >= 3200) {
    const botTop = baselineY + 12;
    const botBounds: ZoneRect = {
      x: zb.x + 4,
      y: botTop,
      w: zb.w - 8,
      h: Math.max(38, zb.y + zb.h - botTop - 2),
    };
    drawSmartLabel(
      ctx,
      {
        id: 'fstack-bottom-legend',
        text: cfg.bottomLegendText,
        anchorX: zb.x + zb.w / 2,
        topY: botTop + 2,
        maxW: botBounds.w,
        accentColor: '#059669',
        bounds: botBounds,
      },
      bboxes
    );
  }

  return bboxes;
}

// ============================================================================
// ⑥ interaction_gate：3.0s 精准停表互动门禁（选错温和提示 / 选对确定性礼花续播）
// ============================================================================

export interface GateOptionSpec {
  label: string;
  isCorrect: boolean;
}

export interface InteractionGateConfig {
  totalSlots: number;
  leftSpanCount: number;
  rightSpanCount: number;
  overlapSlotIndex: number;
  overlapBadge: string;
  gateAtMs: number;
  promptQuestion: string;
  wrongGentleHint: string;
  preGateStatusText: string;
  postGateSuccessText: string;
  options: readonly GateOptionSpec[];
}

export function renderInteractionGateZoneB(env: RenderEnv, cfg: InteractionGateConfig): BBoxItem[] {
  const { ctx, zoneB: zb, timeMs, gateState, highlightGroup } = env;
  const bboxes: BBoxItem[] = [];

  const slots = Math.max(3, cfg.totalSlots);
  const padX = 14;
  const slotW = (zb.w - padX * 2) / slots;
  const r = clamp(slotW * 0.27, 9.5, 13);
  const rowY = zb.y + 24;

  const leftSweepP = easeOutCubic(prog(timeMs, 120, 1350));
  const rightSweepP = easeOutCubic(prog(timeMs, 1550, 2800));
  const resolved = Boolean(gateState?.resolved);
  const selectedOpt = gateState?.selectedOption ?? null;

  // 左侧圈选胶囊背景与右侧重叠胶囊背景
  if (leftSweepP > 0.04) {
    const lw = (slotW * cfg.leftSpanCount - 4) * leftSweepP;
    ctx.save();
    ctx.fillStyle = 'rgba(37, 99, 235, 0.09)';
    roundRectPath(ctx, zb.x + padX + 2, rowY - r - 7, lw, r * 2 + 14, 10);
    ctx.fill();
    ctx.strokeStyle = '#2563EB';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }

  if (rightSweepP > 0.04) {
    const fullRw = slotW * cfg.rightSpanCount - 4;
    const rw = fullRw * rightSweepP;
    const rx = zb.x + zb.w - padX - 2 - rw;
    ctx.save();
    ctx.fillStyle = 'rgba(234, 88, 12, 0.10)';
    roundRectPath(ctx, rx, rowY - r - 4, rw, r * 2 + 8, 10);
    ctx.fill();
    ctx.strokeStyle = '#EA580C';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }

  for (let i = 0; i < slots; i++) {
    const cx = zb.x + padX + slotW * (i + 0.5);
    const isPivot = i === cfg.overlapSlotIndex;
    const hi = groupPulseBoost(
      highlightGroup,
      isPivot ? ['overlap', 'leftSpan', 'rightSpan', 'total'] : i < cfg.overlapSlotIndex ? ['leftSpan', 'total'] : ['rightSpan', 'total']
    );
    const curR = Math.min(slotW * 0.42, (isPivot ? r * 1.12 : r) * (1 + 0.1 * hi));

    ctx.save();
    ctx.fillStyle = isPivot ? '#DC2626' : i < cfg.overlapSlotIndex ? '#2563EB' : '#059669';
    ctx.beginPath();
    ctx.arc(cx, rowY, curR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(isPivot ? cfg.overlapBadge : String(i + 1), cx, rowY + 0.5);
    ctx.restore();

    bboxes.push({
      id: `gate-node-${i}`,
      role: 'graphic',
      x: Math.round(cx - curR),
      y: Math.round(rowY - curR),
      w: Math.round(curR * 2),
      h: Math.round(curR * 2),
    });
  }

  const panelTop = rowY + Math.ceil(r) + 14;
  const gateTriggered = timeMs >= cfg.gateAtMs - 20 && !resolved;

  if (gateTriggered) {
    const cardX = zb.x + 4;
    const cardW = zb.w - 8;
    const cardH = Math.max(156, zb.y + zb.h - panelTop - 2);

    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.97)';
    roundRectPath(ctx, cardX, panelTop, cardW, cardH, 10);
    ctx.fill();
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();

    const isWrongAttempt =
      selectedOpt !== null &&
      selectedOpt >= 0 &&
      selectedOpt < cfg.options.length &&
      !cfg.options[selectedOpt].isCorrect;

    const promptStr = isWrongAttempt ? cfg.wrongGentleHint : cfg.promptQuestion;
    const promptBounds: ZoneRect = {
      x: cardX + 6,
      y: panelTop + 4,
      w: cardW - 12,
      h: 46,
    };
    const promptBox = drawSmartLabel(
      ctx,
      {
        id: 'gate-prompt-banner',
        text: promptStr,
        anchorX: cardX + cardW / 2,
        topY: panelTop + 5,
        maxW: cardW - 12,
        accentColor: isWrongAttempt ? '#D97706' : '#B45309',
        bgColor: isWrongAttempt ? '#FFFBEB' : '#FEF3C7',
        bounds: promptBounds,
      },
      bboxes
    );

    const optAreaTop = promptBox.y + promptBox.h + 6;
    const availOptH = Math.max(102, panelTop + cardH - optAreaTop - 6);
    const optGap = 5;
    const optCount = Math.max(1, cfg.options.length);
    const optH = Math.max(28, Math.floor((availOptH - (optCount - 1) * optGap) / optCount));

    for (let k = 0; k < cfg.options.length; k++) {
      const opt = cfg.options[k];
      const ox = cardX + 8;
      const ow = cardW - 16;
      const oy = optAreaTop + k * (optH + optGap);
      const pickedWrong = isWrongAttempt && selectedOpt === k;

      ctx.save();
      ctx.fillStyle = pickedWrong ? '#FEF2F2' : '#F8FAFC';
      roundRectPath(ctx, ox, oy, ow, optH, 7);
      ctx.fill();
      ctx.strokeStyle = pickedWrong ? '#EF4444' : '#CBD5E1';
      ctx.lineWidth = pickedWrong ? 1.8 : 1.2;
      ctx.stroke();

      ctx.fillStyle = pickedWrong ? '#991B1B' : '#0F172A';
      ctx.font = `600 12px ${FONT_SANS}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const lines = wrapCanvasText(ctx, opt.label, ow - 16);
      if (lines.length === 1) {
        ctx.fillText(lines[0], ox + 8, oy + optH / 2 + 0.5);
      } else {
        ctx.fillText(lines[0], ox + 8, oy + optH / 2 - 7);
        ctx.fillText(lines[1], ox + 8, oy + optH / 2 + 7);
      }
      ctx.restore();

      bboxes.push({
        id: `gate-option-${k}`,
        role: 'gate',
        x: ox,
        y: oy,
        w: ow,
        h: optH,
      });
    }
  } else {
    const msgBounds: ZoneRect = {
      x: zb.x + 6,
      y: panelTop + 14,
      w: zb.w - 12,
      h: Math.max(60, zb.y + zb.h - panelTop - 18),
    };
    const statusText = timeMs < cfg.gateAtMs - 20 ? cfg.preGateStatusText : cfg.postGateSuccessText;
    drawSmartLabel(
      ctx,
      {
        id: 'gate-status-card',
        text: statusText,
        anchorX: zb.x + zb.w / 2,
        topY: panelTop + 22,
        maxW: msgBounds.w,
        accentColor: resolved && timeMs >= cfg.gateAtMs - 20 ? '#059669' : '#2563EB',
        bounds: msgBounds,
      },
      bboxes
    );

    // 选对解锁后的纯函数确定性礼花粒子（基于 timeMs 解析弹道，支持任意随机 Seek 复现）
    if (resolved && timeMs >= cfg.gateAtMs) {
      const dtSec = clamp((timeMs - cfg.gateAtMs) / 1000, 0, 1.8);
      const fade = 1 - dtSec / 1.8;
      if (fade > 0.02) {
        const burstCx = zb.x + zb.w / 2;
        const burstCy = panelTop + 16;
        const colors = ['#10B981', '#2563EB', '#F59E0B', '#EC4899', '#8B5CF6'];
        ctx.save();
        ctx.globalAlpha = fade;
        for (let p = 0; p < 20; p++) {
          const ang = (Math.PI * 2 * p) / 20;
          const speed = 42 + (p % 3) * 18;
          const px = clamp(burstCx + Math.cos(ang) * speed * dtSec, zb.x + 6, zb.x + zb.w - 12);
          const py = clamp(
            burstCy + Math.sin(ang) * speed * dtSec * 0.65 + 36 * dtSec * dtSec,
            zb.y + 6,
            zb.y + zb.h - 10
          );
          ctx.fillStyle = colors[p % colors.length];
          ctx.fillRect(px, py, 5, 5);
        }
        ctx.restore();
      }
    }
  }

  return bboxes;
}

// ============================================================================
// ⑦ vertical_calc_grid：数位竖式与短除格（长除试商电梯落数 · 小棒捆十进位加法 · 短除法 GCD/LCM）
// ============================================================================

export interface LongDivisionGridConfig {
  mode: 'long_div';
  dividendTens: number;
  dividendOnes: number;
  divisor: number;
  quotientTens: number;
  firstProduct: number;
  firstRemainder: number;
  combinedSubDividend: number;
  quotientOnes: number;
  secondProductTens: number;
  secondProductOnes: number;
  finalRemainder: number;
  stepCallouts: {
    maskAndTryTens: string;
    subAndCheckRem: string;
    elevatorDropOnes: string;
    finalQuotientRem: string;
  };
  verifySummaryText: string;
}

export interface CarryAdditionGridConfig {
  mode: 'carry_add';
  augendTens: number;
  augendOnes: number;
  addendTens: number;
  addendOnes: number;
  carryValue: number;
  resultTens: number;
  resultOnes: number;
  bundleBadgeText: string;
  bottomCaptionAt: (timeMs: number) => string;
}

export interface ShortDivisionGridConfig {
  mode: 'short_div';
  numA: number;
  numB: number;
  factor1: number;
  midA: number;
  midB: number;
  factor2: number;
  coprimeA: number;
  coprimeB: number;
  gcdValue: number;
  lcmValue: number;
  gcdCardText: string;
  lcmCardText: string;
}

export type VerticalCalcGridConfig =
  | LongDivisionGridConfig
  | CarryAdditionGridConfig
  | ShortDivisionGridConfig;

export function renderVerticalCalcGridZoneB(env: RenderEnv, config: VerticalCalcGridConfig): BBoxItem[] {
  if (config.mode === 'carry_add') {
    return renderCarryAdditionVertical(env, config);
  }
  if (config.mode === 'short_div') {
    return renderShortDivisionVertical(env, config);
  }
  return renderLongDivisionVertical(env, config);
}

function drawGridCellBadge(
  ctx: CanvasRenderingContext2D,
  bboxes: BBoxItem[],
  opts: {
    id: string;
    text: string;
    colX: number;
    rowY: number;
    colW: number;
    rowH: number;
    color: string;
    bg?: string;
    border?: string;
    alpha?: number;
  }
): void {
  const inset = 2;
  const x = Math.round(opts.colX + inset);
  const y = Math.round(opts.rowY + inset);
  const w = Math.max(14, Math.round(opts.colW - inset * 2));
  const h = Math.max(16, Math.round(opts.rowH - inset * 2));

  ctx.save();
  ctx.globalAlpha = opts.alpha ?? 1;
  if (opts.bg) {
    ctx.fillStyle = opts.bg;
    roundRectPath(ctx, x, y, w, h, 4);
    ctx.fill();
  }
  if (opts.border) {
    ctx.strokeStyle = opts.border;
    ctx.lineWidth = 1.2;
    roundRectPath(ctx, x, y, w, h, 4);
    ctx.stroke();
  }
  ctx.fillStyle = opts.color;
  ctx.font = `700 13px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(opts.text, x + w / 2, y + h / 2 + 0.5);
  ctx.restore();

  bboxes.push({
    id: opts.id,
    role: 'graphic',
    x,
    y,
    w,
    h,
  });
}

function renderLongDivisionVertical(env: RenderEnv, cfg: LongDivisionGridConfig): BBoxItem[] {
  const { ctx, zoneB: zb, timeMs, highlightGroup } = env;
  const bboxes: BBoxItem[] = [];

  const gridX = zb.x + 4;
  const colW = 33;
  const rowH = 26;
  const gridTop = zb.y + 6;

  // 4 列严格锁死：除数列 | 百位列 | 十位列 | 个位列
  const colX = (c: number) => gridX + c * colW;
  const rowY = (r: number) => gridTop + r * rowH;

  // 绘制百/十/个纵向对齐栅格虚线
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 3]);
  for (let c = 1; c <= 4; c++) {
    ctx.beginPath();
    ctx.moveTo(colX(c), gridTop + 2);
    ctx.lineTo(colX(c), rowY(7));
    ctx.stroke();
  }
  ctx.restore();

  // Row 0: 百 | 十 | 个 表头
  const placeHeaders = ['百', '十', '个'];
  for (let i = 0; i < 3; i++) {
    drawGridCellBadge(ctx, bboxes, {
      id: `ldiv-hdr-${i}`,
      text: placeHeaders[i],
      colX: colX(i + 1),
      rowY: rowY(0),
      colW,
      rowH: 22,
      color: '#475569',
      bg: '#F1F5F9',
    });
  }

  // 厂字除号横梁与左撇弧线
  const roofY = rowY(2) - 1;
  ctx.save();
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(colX(1) + 4, roofY);
  ctx.lineTo(colX(4) - 2, roofY);
  ctx.moveTo(colX(1) + 6, roofY);
  ctx.quadraticCurveTo(colX(1) + 4, rowY(2) + 16, colX(1) - 3, rowY(2) + 23);
  ctx.stroke();
  ctx.restore();

  // Row 2: 除数 3 | 十位 7 | 个位 4
  drawGridCellBadge(ctx, bboxes, {
    id: 'ldiv-divisor',
    text: String(cfg.divisor),
    colX: colX(0),
    rowY: rowY(2),
    colW,
    rowH,
    color: '#0F172A',
    bg: highlightGroup === 'divisor' ? '#FEF3C7' : undefined,
  });

  drawGridCellBadge(ctx, bboxes, {
    id: 'ldiv-div-tens',
    text: String(cfg.dividendTens),
    colX: colX(2),
    rowY: rowY(2),
    colW,
    rowH,
    color: '#1E3A8A',
    bg: timeMs < 1500 ? '#DBEAFE' : undefined,
  });

  // 半透明挡板：0..2800ms 遮住个位 4，2800..3250ms 向右淡出移开
  const shutterSlideP = easeInOutCubic(prog(timeMs, 2750, 3250));
  if (shutterSlideP >= 0.35) {
    drawGridCellBadge(ctx, bboxes, {
      id: 'ldiv-div-ones',
      text: String(cfg.dividendOnes),
      colX: colX(3),
      rowY: rowY(2),
      colW,
      rowH,
      color: '#047857',
      bg: '#ECFDF5',
    });
  }
  if (shutterSlideP < 0.98) {
    const sx = Math.round(colX(3) + 2 + shutterSlideP * 14);
    const sy = rowY(2) + 2;
    ctx.save();
    ctx.globalAlpha = lerp(0.92, 0, shutterSlideP);
    ctx.fillStyle = '#FDE68A';
    roundRectPath(ctx, sx, sy, colW - 4, rowH - 4, 4);
    ctx.fill();
    ctx.strokeStyle = '#D97706';
    ctx.lineWidth = 1.3;
    ctx.stroke();
    ctx.fillStyle = '#92400E';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('遮', sx + (colW - 4) / 2, sy + (rowH - 4) / 2 + 0.5);
    ctx.restore();

    if (shutterSlideP < 0.35) {
      bboxes.push({
        id: 'ldiv-ones-shutter',
        role: 'graphic',
        x: sx,
        y: sy,
        w: colW - 4,
        h: rowH - 4,
      });
    }
  }

  // Beat ①: 十位顶上商 2 (650ms)
  const qTensP = easeOutBack(prog(timeMs, 650, 1150));
  if (qTensP > 0.05) {
    drawGridCellBadge(ctx, bboxes, {
      id: 'ldiv-q-tens',
      text: String(cfg.quotientTens),
      colX: colX(2),
      rowY: rowY(1),
      colW,
      rowH,
      color: '#2563EB',
      bg: '#EFF6FF',
      border: '#93C5FD',
      alpha: clamp01(qTensP),
    });
  }

  // Beat ②: 2×3=6 滑入相减得余 1 (1500..2700ms)
  const prod1P = easeOutCubic(prog(timeMs, 1500, 1950));
  if (prod1P > 0.05) {
    drawGridCellBadge(ctx, bboxes, {
      id: 'ldiv-prod1',
      text: String(cfg.firstProduct),
      colX: colX(2),
      rowY: rowY(3),
      colW,
      rowH,
      color: '#334155',
      alpha: prod1P,
    });

    ctx.save();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(colX(1) + 12, rowY(4) - 1);
    ctx.lineTo(colX(4) - 2, rowY(4) - 1);
    ctx.stroke();
    ctx.restore();
  }

  const rem1P = easeOutCubic(prog(timeMs, 2050, 2500));
  if (rem1P > 0.05) {
    const checkFlash = timeMs >= 2350 && timeMs <= 2850;
    drawGridCellBadge(ctx, bboxes, {
      id: 'ldiv-rem1-tens',
      text: String(cfg.firstRemainder),
      colX: colX(2),
      rowY: rowY(4),
      colW,
      rowH,
      color: checkFlash ? '#DC2626' : '#1E293B',
      bg: checkFlash ? '#FEF2F2' : undefined,
      border: checkFlash ? '#FCA5A5' : undefined,
      alpha: rem1P,
    });
  }

  // Beat ③: 个位 4 沿绿色向下箭头平滑乘电梯落到余 1 右侧拼成 14 (3000..3950ms)
  const dropP = easeInOutCubic(prog(timeMs, 3050, 3900));
  if (dropP > 0.02) {
    const arrowX = colX(3) + colW / 2;
    const startArrowY = rowY(2) + rowH - 2;
    const endArrowY = rowY(4) + 2;

    ctx.save();
    ctx.strokeStyle = '#10B981';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(arrowX, startArrowY);
    ctx.lineTo(arrowX, lerp(startArrowY, endArrowY, dropP));
    ctx.stroke();
    ctx.setLineDash([]);
    const tipY = lerp(startArrowY, endArrowY, dropP);
    ctx.fillStyle = '#10B981';
    ctx.beginPath();
    ctx.moveTo(arrowX, tipY + 2);
    ctx.lineTo(arrowX - 4, tipY - 4);
    ctx.lineTo(arrowX + 4, tipY - 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    const elevY = lerp(rowY(2), rowY(4), dropP);
    if (dropP < 0.96) {
      // 电梯下降途中绘制动态绿色滑块
      ctx.save();
      ctx.fillStyle = '#D1FAE5';
      roundRectPath(ctx, colX(3) + 3, elevY + 2, colW - 6, rowH - 4, 4);
      ctx.fill();
      ctx.strokeStyle = '#059669';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = '#065F46';
      ctx.font = `700 13px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(cfg.dividendOnes), colX(3) + colW / 2, elevY + rowH / 2 + 0.5);
      ctx.restore();
    } else {
      drawGridCellBadge(ctx, bboxes, {
        id: 'ldiv-drop-ones',
        text: String(cfg.dividendOnes),
        colX: colX(3),
        rowY: rowY(4),
        colW,
        rowH,
        color: '#059669',
        bg: '#ECFDF5',
        border: '#6EE7B7',
      });
    }
  }

  // Beat ④: 个位顶商 4、4×3=12、相减得最终余数 2 (4050..6000ms)
  const qOnesP = easeOutBack(prog(timeMs, 4050, 4500));
  if (qOnesP > 0.05) {
    drawGridCellBadge(ctx, bboxes, {
      id: 'ldiv-q-ones',
      text: String(cfg.quotientOnes),
      colX: colX(3),
      rowY: rowY(1),
      colW,
      rowH,
      color: '#059669',
      bg: '#ECFDF5',
      border: '#6EE7B7',
      alpha: clamp01(qOnesP),
    });
  }

  const prod2P = easeOutCubic(prog(timeMs, 4550, 5000));
  if (prod2P > 0.05) {
    drawGridCellBadge(ctx, bboxes, {
      id: 'ldiv-prod2-tens',
      text: String(cfg.secondProductTens),
      colX: colX(2),
      rowY: rowY(5),
      colW,
      rowH,
      color: '#334155',
      alpha: prod2P,
    });
    drawGridCellBadge(ctx, bboxes, {
      id: 'ldiv-prod2-ones',
      text: String(cfg.secondProductOnes),
      colX: colX(3),
      rowY: rowY(5),
      colW,
      rowH,
      color: '#334155',
      alpha: prod2P,
    });

    ctx.save();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(colX(2) + 2, rowY(6) - 1);
    ctx.lineTo(colX(4) - 2, rowY(6) - 1);
    ctx.stroke();
    ctx.restore();
  }

  const finalRemP = easeOutBack(prog(timeMs, 5100, 5600));
  if (finalRemP > 0.05) {
    drawGridCellBadge(ctx, bboxes, {
      id: 'ldiv-final-rem',
      text: String(cfg.finalRemainder),
      colX: colX(3),
      rowY: rowY(6),
      colW,
      rowH,
      color: '#DC2626',
      bg: '#FEF2F2',
      border: '#FCA5A5',
      alpha: clamp01(finalRemP),
    });
  }

  // 右侧分步教学说明卡（与左侧竖式栅格水平净距 >= 10px，绝不碰撞）
  const calloutX = gridX + 4 * colW + 10;
  const calloutW = Math.max(88, zb.x + zb.w - calloutX - 2);
  const activeStepText =
    timeMs < 1500
      ? cfg.stepCallouts.maskAndTryTens
      : timeMs < 2950
        ? cfg.stepCallouts.subAndCheckRem
        : timeMs < 4050
          ? cfg.stepCallouts.elevatorDropOnes
          : cfg.stepCallouts.finalQuotientRem;

  const topCardBounds: ZoneRect = {
    x: calloutX,
    y: zb.y + 6,
    w: calloutW,
    h: Math.floor(zb.h * 0.48),
  };
  drawSmartLabel(
    ctx,
    {
      id: 'ldiv-step-callout',
      text: activeStepText,
      anchorX: calloutX,
      topY: zb.y + 10,
      maxW: calloutW,
      accentColor: timeMs < 2950 ? '#2563EB' : timeMs < 4050 ? '#059669' : '#7C3AED',
      align: 'left',
      bounds: topCardBounds,
    },
    bboxes
  );

  if (timeMs >= 5100) {
    const botCardTop = zb.y + Math.floor(zb.h * 0.54);
    const botCardBounds: ZoneRect = {
      x: calloutX,
      y: botCardTop,
      w: calloutW,
      h: zb.y + zb.h - botCardTop - 4,
    };
    drawCleanVerifySummaryCard(ctx, bboxes, {
      id: 'ldiv-verify-card',
      rawText: cfg.verifySummaryText,
      bounds: botCardBounds,
      accentColor: '#DC2626',
    });
  }

  return bboxes;
}

function drawCleanVerifySummaryCard(
  ctx: CanvasRenderingContext2D,
  bboxes: BBoxItem[],
  opts: {
    id: string;
    rawText: string;
    bounds: ZoneRect;
    accentColor: string;
  }
): void {
  // 将形如 "商 24 余 2（验算 24×3+2=74）" 的括号附注显式拆分为上下两行，彻底消除窄屏孤立右括号折行
  const parenMatch = opts.rawText.trim().match(/^(.+?)\s*[（(]\s*(.+?)\s*[）)]$/);
  const semanticSegments = parenMatch
    ? [parenMatch[1].trim(), parenMatch[2].trim()]
    : opts.rawText.split(/\n+/).map((s) => s.trim()).filter(Boolean);

  const fontSize = 12;
  const lineH = 16;
  const padX = 7;
  const padY = 5;
  const maxInnerW = Math.max(40, opts.bounds.w - padX * 2 - 4);

  ctx.save();
  ctx.font = `600 ${fontSize}px ${FONT_SANS}`;

  const finalLines: string[] = [];
  const closingPunctRe = /^[）)\]】》,，.。!！?？;；:：]/;
  for (const seg of semanticSegments) {
    const wrapped = wrapCanvasText(ctx, seg, maxInnerW);
    for (let i = 0; i < wrapped.length; i++) {
      // 避头点保护：若折行后行首出现孤立闭合标点，将上一行末字符一并下移成组
      if (i > 0 && closingPunctRe.test(wrapped[i]) && wrapped[i - 1].length > 1) {
        const prev = finalLines[finalLines.length - 1];
        if (prev && prev.length > 1) {
          finalLines[finalLines.length - 1] = prev.slice(0, -1);
          wrapped[i] = prev.slice(-1) + wrapped[i];
        }
      }
      finalLines.push(wrapped[i]);
    }
  }

  let maxLineW = 0;
  for (const ln of finalLines) {
    maxLineW = Math.max(maxLineW, ctx.measureText(ln).width);
  }

  const bw = Math.min(opts.bounds.w - 4, Math.ceil(maxLineW + padX * 2));
  const bh = finalLines.length * lineH + padY * 2;
  const bx = Math.round(opts.bounds.x + 2);
  const maxBy = Math.max(opts.bounds.y + 2, opts.bounds.y + opts.bounds.h - bh - 2);
  const by = Math.round(clamp(opts.bounds.y + 4, opts.bounds.y + 2, maxBy));

  ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
  roundRectPath(ctx, bx, by, bw, bh, 6);
  ctx.fill();
  ctx.strokeStyle = opts.accentColor;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.fillStyle = opts.accentColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let i = 0; i < finalLines.length; i++) {
    ctx.fillText(finalLines[i], bx + bw / 2, by + padY + i * lineH);
  }
  ctx.restore();

  bboxes.push({
    id: opts.id,
    role: 'label',
    x: bx,
    y: by,
    w: bw,
    h: bh,
  });
}

function drawStickBundleIcon(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  stickColor: string,
  ribbonColor: string
): void {
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  roundRectPath(ctx, x, y, w, h, 3);
  ctx.fill();
  ctx.strokeStyle = stickColor;
  ctx.lineWidth = 1.2;
  for (let s = 0; s < 4; s++) {
    const sx = x + 3 + (s * (w - 6)) / 3;
    ctx.beginPath();
    ctx.moveTo(sx, y + 2);
    ctx.lineTo(sx, y + h - 2);
    ctx.stroke();
  }
  ctx.fillStyle = ribbonColor;
  ctx.fillRect(x, y + Math.floor(h * 0.44), w, 6);
  ctx.restore();
}

function renderCarryAdditionVertical(env: RenderEnv, cfg: CarryAdditionGridConfig): BBoxItem[] {
  const { ctx, zoneB: zb, timeMs } = env;
  const bboxes: BBoxItem[] = [];

  const bundleP = easeInOutCubic(prog(timeMs, 1300, 2700));
  const arcFlyP = easeInOutCubic(prog(timeMs, 2650, 3850));
  const onesWriteP = easeOutBack(prog(timeMs, 3300, 3850));
  const tensWriteP = easeOutBack(prog(timeMs, 4450, 5100));

  const leftAreaX = zb.x + 4;
  const leftAreaW = Math.floor(zb.w * 0.48);
  const rightGridX = zb.x + Math.ceil(zb.w * 0.53);
  const rightAreaW = zb.x + zb.w - rightGridX - 2;

  // 左侧小棒捆十区（上排被加数 3捆+8根，下排加数 2捆+5根；满10根红绳捆成1捆余3根）
  const stickShelf1Y = zb.y + 16;
  const stickShelf2Y = zb.y + 76;
  const bundleW = 14;
  const bundleH = 32;

  ctx.save();
  // 上排十根捆 (3捆)
  for (let b = 0; b < cfg.augendTens; b++) {
    drawStickBundleIcon(ctx, leftAreaX + b * (bundleW + 4), stickShelf1Y, bundleW, bundleH, '#2563EB', '#1D4ED8');
  }
  // 下排十根捆 (2捆)
  for (let b = 0; b < cfg.addendTens; b++) {
    drawStickBundleIcon(ctx, leftAreaX + b * (bundleW + 4), stickShelf2Y, bundleW, bundleH, '#059669', '#047857');
  }

  const singleStartX = leftAreaX + 3 * (bundleW + 4) + 6;
  const newBundleX = singleStartX + 4;
  const newBundleY = Math.round((stickShelf1Y + stickShelf2Y) / 2);

  if (bundleP < 0.72) {
    // 捆十前：各自展示 8 根单棒与 5 根单棒，随 bundleP 向中间聚拢
    for (let i = 0; i < cfg.augendOnes; i++) {
      const origX = singleStartX + i * 6;
      const origY = stickShelf1Y + 4;
      const sx = lerp(origX, newBundleX + (i % 4) * 3, bundleP);
      const sy = lerp(origY, newBundleY + 2, bundleP);
      ctx.strokeStyle = '#3B82F6';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx, sy + 24);
      ctx.stroke();
    }
    for (let j = 0; j < cfg.addendOnes; j++) {
      const joinsTen = j < 10 - cfg.augendOnes;
      const origX = singleStartX + j * 7;
      const origY = stickShelf2Y + 4;
      const sx = joinsTen ? lerp(origX, newBundleX + 6 + j * 3, bundleP) : origX + 12;
      const sy = joinsTen ? lerp(origY, newBundleY + 2, bundleP) : origY;
      ctx.strokeStyle = joinsTen && bundleP > 0.3 ? '#DC2626' : '#10B981';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx, sy + 24);
      ctx.stroke();
    }
  } else {
    // 已满 10 根自动用红绳捆成 1 捆，右侧清晰保留剩余 3 根单棒
    drawStickBundleIcon(ctx, newBundleX, newBundleY, 18, 34, '#EF4444', '#DC2626');
    ctx.fillStyle = '#DC2626';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillText(cfg.bundleBadgeText, newBundleX - 2, newBundleY - 2);

    const remainSingles = cfg.augendOnes + cfg.addendOnes - 10;
    for (let r = 0; r < remainSingles; r++) {
      const rx = newBundleX + 26 + r * 7;
      const ry = stickShelf2Y + 4;
      ctx.strokeStyle = '#059669';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx, ry + 24);
      ctx.stroke();
    }
  }
  ctx.restore();

  bboxes.push({
    id: 'cadd-sticks-panel',
    role: 'graphic',
    x: leftAreaX,
    y: stickShelf1Y - 12,
    w: leftAreaW,
    h: stickShelf2Y + bundleH - (stickShelf1Y - 12) + 4,
  });

  // 右侧严格按「符号 | 百 | 十 | 个」四列锁死竖式格
  const colW = Math.min(32, Math.floor(rightAreaW / 4));
  const colX = (c: number) => rightGridX + c * colW;
  const hdrY = zb.y + 8;
  const r1Y = zb.y + 34;
  const r2Y = zb.y + 62;
  const lineY = zb.y + 92;
  const carryRowY = zb.y + 95;
  const resRowY = zb.y + 120;

  const hdrs = ['百', '十', '个'];
  for (let i = 0; i < 3; i++) {
    drawGridCellBadge(ctx, bboxes, {
      id: `cadd-hdr-${i}`,
      text: hdrs[i],
      colX: colX(i + 1),
      rowY: hdrY,
      colW,
      rowH: 22,
      color: '#475569',
      bg: '#F1F5F9',
    });
  }

  // 38 + 25
  drawGridCellBadge(ctx, bboxes, { id: 'cadd-a-tens', text: String(cfg.augendTens), colX: colX(2), rowY: r1Y, colW, rowH: 26, color: '#1E3A8A' });
  drawGridCellBadge(ctx, bboxes, { id: 'cadd-a-ones', text: String(cfg.augendOnes), colX: colX(3), rowY: r1Y, colW, rowH: 26, color: '#2563EB' });
  drawGridCellBadge(ctx, bboxes, { id: 'cadd-plus', text: '+', colX: colX(0), rowY: r2Y, colW, rowH: 26, color: '#475569' });
  drawGridCellBadge(ctx, bboxes, { id: 'cadd-b-tens', text: String(cfg.addendTens), colX: colX(2), rowY: r2Y, colW, rowH: 26, color: '#065F46' });
  drawGridCellBadge(ctx, bboxes, { id: 'cadd-b-ones', text: String(cfg.addendOnes), colX: colX(3), rowY: r2Y, colW, rowH: 26, color: '#059669' });

  ctx.save();
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(colX(0) + 4, lineY);
  ctx.lineTo(colX(4) - 2, lineY);
  ctx.stroke();
  ctx.restore();

  // 红色抛物弧线：从左侧新捆十根小棒飞入右侧十位横线上变成红色进位 1
  if (arcFlyP > 0.02) {
    const startX = newBundleX + 12;
    const startY = newBundleY + 6;
    const endX = colX(2) + colW / 2;
    const endY = carryRowY + 11;
    const ctrlX = (startX + endX) / 2;
    const ctrlY = Math.max(zb.y + 4, Math.min(startY, endY) - 42);

    ctx.save();
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    const steps = 20;
    const maxStep = Math.max(1, Math.round(steps * arcFlyP));
    for (let s = 1; s <= maxStep; s++) {
      const t = s / steps;
      const qx = (1 - t) * (1 - t) * startX + 2 * (1 - t) * t * ctrlX + t * t * endX;
      const qy = (1 - t) * (1 - t) * startY + 2 * (1 - t) * t * ctrlY + t * t * endY;
      ctx.lineTo(qx, qy);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    const curT = arcFlyP;
    const headX = (1 - curT) * (1 - curT) * startX + 2 * (1 - curT) * curT * ctrlX + curT * curT * endX;
    const headY = (1 - curT) * (1 - curT) * startY + 2 * (1 - curT) * curT * ctrlY + curT * curT * endY;
    ctx.fillStyle = '#DC2626';
    ctx.beginPath();
    ctx.arc(headX, headY, arcFlyP < 0.96 ? 4.5 : 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  if (arcFlyP >= 0.88) {
    drawGridCellBadge(ctx, bboxes, {
      id: 'cadd-carry-one',
      text: `+${cfg.carryValue}`,
      colX: colX(2),
      rowY: carryRowY,
      colW,
      rowH: 22,
      color: '#DC2626',
      bg: '#FEF2F2',
      border: '#FCA5A5',
    });
  }

  if (onesWriteP > 0.05) {
    drawGridCellBadge(ctx, bboxes, {
      id: 'cadd-res-ones',
      text: String(cfg.resultOnes),
      colX: colX(3),
      rowY: resRowY,
      colW,
      rowH: 26,
      color: '#059669',
      bg: '#ECFDF5',
      border: '#6EE7B7',
      alpha: clamp01(onesWriteP),
    });
  }

  if (tensWriteP > 0.05) {
    drawGridCellBadge(ctx, bboxes, {
      id: 'cadd-res-tens',
      text: String(cfg.resultTens),
      colX: colX(2),
      rowY: resRowY,
      colW,
      rowH: 26,
      color: '#7C3AED',
      bg: '#F5F3FF',
      border: '#C4B5FD',
      alpha: clamp01(tensWriteP),
    });
  }

  const botTop = resRowY + 32;
  const botBounds: ZoneRect = {
    x: zb.x + 4,
    y: botTop,
    w: zb.w - 8,
    h: Math.max(44, zb.y + zb.h - botTop - 2),
  };
  drawSmartLabel(
    ctx,
    {
      id: 'cadd-bottom-caption',
      text: cfg.bottomCaptionAt(timeMs),
      anchorX: zb.x + zb.w / 2,
      topY: botTop + 2,
      maxW: botBounds.w,
      accentColor: timeMs < 3850 ? '#DC2626' : '#7C3AED',
      bounds: botBounds,
    },
    bboxes
  );

  return bboxes;
}

function renderShortDivisionVertical(env: RenderEnv, cfg: ShortDivisionGridConfig): BBoxItem[] {
  const { ctx, zoneB: zb, timeMs, highlightGroup } = env;
  const bboxes: BBoxItem[] = [];

  const step1P = easeOutCubic(prog(timeMs, 350, 1650));
  const step2P = easeOutCubic(prog(timeMs, 1850, 3150));
  const gcdP = easeOutCubic(prog(timeMs, 3400, 4500));
  const lcmP = easeInOutCubic(prog(timeMs, 4700, 5800));

  const gx = zb.x + 8;
  const colW = 40;
  const rowH = 30;
  const r0Y = zb.y + 18;
  const r1Y = r0Y + 42;
  const r2Y = r1Y + 42;

  const colX = (c: number) => gx + c * colW;
  const hiGcd = groupPulseBoost(highlightGroup, ['gcd', 'factors']);
  const hiLcm = groupPulseBoost(highlightGroup, ['lcm', 'coprime']);

  // L 形外圈 LCM 发光轨迹背景 (4.7s..6.0s)
  if (lcmP > 0.05 || hiLcm > 0) {
    ctx.save();
    ctx.globalAlpha = Math.max(lcmP, hiLcm * 0.9);
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 3;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(colX(0) + colW / 2, r0Y + 4);
    ctx.lineTo(colX(0) + colW / 2, r2Y + rowH / 2);
    ctx.lineTo(colX(2) + colW - 6, r2Y + rowH / 2);
    ctx.stroke();
    ctx.restore();
  }

  // 左侧公因数竖向胶囊背景 (3.4s..6.0s)
  if (gcdP > 0.05 || hiGcd > 0) {
    ctx.save();
    ctx.globalAlpha = Math.max(gcdP * 0.85, hiGcd * 0.9);
    ctx.fillStyle = 'rgba(234, 88, 12, 0.12)';
    roundRectPath(ctx, colX(0) + 2, r0Y - 2, colW - 6, r1Y + rowH - r0Y + 4, 8);
    ctx.fill();
    ctx.strokeStyle = '#EA580C';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
  }

  // 第一层原数 18, 24 与 ∟ 短除框
  drawGridCellBadge(ctx, bboxes, { id: 'sdiv-nA', text: String(cfg.numA), colX: colX(1), rowY: r0Y, colW, rowH, color: '#0F172A' });
  drawGridCellBadge(ctx, bboxes, { id: 'sdiv-nB', text: String(cfg.numB), colX: colX(2), rowY: r0Y, colW, rowH, color: '#0F172A' });

  ctx.save();
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(colX(1) - 1, r0Y + 2);
  ctx.lineTo(colX(1) - 1, r0Y + rowH + 4);
  ctx.lineTo(colX(3) - 2, r0Y + rowH + 4);
  ctx.stroke();
  ctx.restore();

  if (step1P > 0.08) {
    drawGridCellBadge(ctx, bboxes, {
      id: 'sdiv-f1',
      text: String(cfg.factor1),
      colX: colX(0),
      rowY: r0Y,
      colW: colW - 4,
      rowH,
      color: '#EA580C',
      bg: '#FFF7ED',
      border: '#FDBA74',
      alpha: step1P,
    });
  }

  if (step1P > 0.45) {
    const q1Alpha = clamp01((step1P - 0.45) / 0.55);
    drawGridCellBadge(ctx, bboxes, { id: 'sdiv-mA', text: String(cfg.midA), colX: colX(1), rowY: r1Y, colW, rowH, color: '#1E3A8A', alpha: q1Alpha });
    drawGridCellBadge(ctx, bboxes, { id: 'sdiv-mB', text: String(cfg.midB), colX: colX(2), rowY: r1Y, colW, rowH, color: '#1E3A8A', alpha: q1Alpha });
  }

  // 第二层 ∟ 短除框与除 3 下落互质 3, 4
  if (step2P > 0.08) {
    ctx.save();
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(colX(1) - 1, r1Y + 2);
    ctx.lineTo(colX(1) - 1, r1Y + rowH + 4);
    ctx.lineTo(colX(3) - 2, r1Y + rowH + 4);
    ctx.stroke();
    ctx.restore();

    drawGridCellBadge(ctx, bboxes, {
      id: 'sdiv-f2',
      text: String(cfg.factor2),
      colX: colX(0),
      rowY: r1Y,
      colW: colW - 4,
      rowH,
      color: '#EA580C',
      bg: '#FFF7ED',
      border: '#FDBA74',
      alpha: step2P,
    });
  }

  if (step2P > 0.45) {
    const q2Alpha = clamp01((step2P - 0.45) / 0.55);
    drawGridCellBadge(ctx, bboxes, {
      id: 'sdiv-cA',
      text: String(cfg.coprimeA),
      colX: colX(1),
      rowY: r2Y,
      colW,
      rowH,
      color: '#059669',
      bg: '#ECFDF5',
      border: '#6EE7B7',
      alpha: q2Alpha,
    });
    drawGridCellBadge(ctx, bboxes, {
      id: 'sdiv-cB',
      text: String(cfg.coprimeB),
      colX: colX(2),
      rowY: r2Y,
      colW,
      rowH,
      color: '#059669',
      bg: '#ECFDF5',
      border: '#6EE7B7',
      alpha: q2Alpha,
    });

    const coprimeBounds: ZoneRect = {
      x: gx,
      y: r2Y + rowH + 8,
      w: colW * 3,
      h: Math.max(36, zb.y + zb.h - (r2Y + rowH + 8) - 2),
    };
    drawSmartLabel(
      ctx,
      {
        id: 'sdiv-coprime-tag',
        text: `${cfg.coprimeA} 与 ${cfg.coprimeB} 互质为止`,
        anchorX: gx + (colW * 3) / 2,
        topY: r2Y + rowH + 10,
        maxW: colW * 3,
        accentColor: '#059669',
        bounds: coprimeBounds,
      },
      bboxes
    );
  }

  // 右侧 GCD 与 LCM 结论卡片列
  const rightX = gx + colW * 3 + 10;
  const rightW = Math.max(92, zb.x + zb.w - rightX - 2);

  if (gcdP > 0.08) {
    const gcdBounds: ZoneRect = {
      x: rightX,
      y: zb.y + 8,
      w: rightW,
      h: Math.floor(zb.h * 0.46),
    };
    drawSmartLabel(
      ctx,
      {
        id: 'sdiv-gcd-card',
        text: cfg.gcdCardText,
        anchorX: rightX,
        topY: zb.y + 12,
        maxW: rightW,
        accentColor: '#EA580C',
        align: 'left',
        bounds: gcdBounds,
      },
      bboxes
    );
  }

  if (lcmP > 0.08) {
    const lcmTop = zb.y + Math.floor(zb.h * 0.50);
    const lcmBounds: ZoneRect = {
      x: rightX,
      y: lcmTop,
      w: rightW,
      h: zb.y + zb.h - lcmTop - 4,
    };
    drawSmartLabel(
      ctx,
      {
        id: 'sdiv-lcm-card',
        text: cfg.lcmCardText,
        anchorX: rightX,
        topY: lcmTop + 4,
        maxW: rightW,
        accentColor: '#059669',
        align: 'left',
        bounds: lcmBounds,
      },
      bboxes
    );
  }

  return bboxes;
}

// ============================================================================
// ⑩ number_bond_tree：分合树枝图（破十法 13-6=7 + 右侧十格阵圆点联动）
// ============================================================================

export interface NumberBondTreeConfig {
  minuend: number;
  subtrahend: number;
  splitTen: number;
  splitOnes: number;
  tenDiff: number;
  finalResult: number;
  rightCaptionAt: (timeMs: number) => string;
}

function drawTreeNodeBox(
  ctx: CanvasRenderingContext2D,
  bboxes: BBoxItem[],
  opts: {
    id: string;
    text: string;
    x: number;
    y: number;
    w: number;
    h: number;
    color: string;
    bg: string;
    highlight?: boolean;
  }
): ZoneRect {
  ctx.save();
  ctx.fillStyle = opts.bg;
  roundRectPath(ctx, opts.x, opts.y, opts.w, opts.h, 6);
  ctx.fill();
  ctx.strokeStyle = opts.color;
  ctx.lineWidth = opts.highlight ? 2.4 : 1.6;
  ctx.stroke();

  ctx.fillStyle = opts.color;
  ctx.font = `700 13px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(opts.text, opts.x + opts.w / 2, opts.y + opts.h / 2 + 0.5);
  ctx.restore();

  const rect: ZoneRect = { x: opts.x, y: opts.y, w: opts.w, h: opts.h };
  bboxes.push({
    id: opts.id,
    role: 'graphic',
    ...rect,
  });
  return rect;
}

export function renderNumberBondTreeZoneB(env: RenderEnv, cfg: NumberBondTreeConfig): BBoxItem[] {
  const { ctx, zoneB: zb, timeMs, highlightGroup } = env;
  const bboxes: BBoxItem[] = [];

  const splitP = easeOutBack(prog(timeMs, 200, 1650));
  const breakTenP = easeInOutCubic(prog(timeMs, 1800, 3400));
  const mergeResP = easeOutBack(prog(timeMs, 3550, 5100));

  const leftTreeW = Math.floor(zb.w * 0.52);
  const tx = zb.x + 4;
  const y0 = zb.y + 12;
  const y1 = zb.y + 72;
  const y2 = zb.y + 132;
  const y3 = zb.y + 190;
  const nh = 26;

  // 顶行主算式节点：[13] - [6] = [? / 7]
  const nMinuend = drawTreeNodeBox(ctx, bboxes, {
    id: 'bond-minuend',
    text: String(cfg.minuend),
    x: tx + 4,
    y: y0,
    w: 34,
    h: nh,
    color: '#2563EB',
    bg: '#EFF6FF',
    highlight: highlightGroup === 'minuend',
  });

  ctx.save();
  ctx.fillStyle = '#334155';
  ctx.font = `700 13px ${FONT_MONO}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('-', tx + 46, y0 + nh / 2);
  ctx.fillText('=', tx + 94, y0 + nh / 2);
  ctx.restore();

  const nSub = drawTreeNodeBox(ctx, bboxes, {
    id: 'bond-subtrahend',
    text: String(cfg.subtrahend),
    x: tx + 54,
    y: y0,
    w: 32,
    h: nh,
    color: '#DC2626',
    bg: '#FEF2F2',
    highlight: highlightGroup === 'subtrahend',
  });

  drawTreeNodeBox(ctx, bboxes, {
    id: 'bond-top-ans',
    text: mergeResP > 0.45 ? String(cfg.finalResult) : '?',
    x: tx + 102,
    y: y0,
    w: 34,
    h: nh,
    color: mergeResP > 0.45 ? '#059669' : '#64748B',
    bg: mergeResP > 0.45 ? '#ECFDF5' : '#F8FAFC',
    highlight: highlightGroup === 'finalResult',
  });

  // Step 1: 13 劈出两条分合树枝 -> [10] 和 [3]
  const splitTenRect: ZoneRect = { x: tx + 2, y: y1, w: 34, h: nh };
  const splitOnesRect: ZoneRect = { x: tx + 44, y: y1, w: 30, h: nh };

  if (splitP > 0.05) {
    ctx.save();
    ctx.strokeStyle = '#2563EB';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(nMinuend.x + nMinuend.w * 0.35, nMinuend.y + nMinuend.h);
    ctx.lineTo(
      lerp(nMinuend.x + nMinuend.w * 0.35, splitTenRect.x + splitTenRect.w / 2, clamp01(splitP)),
      lerp(nMinuend.y + nMinuend.h, splitTenRect.y, clamp01(splitP))
    );
    ctx.moveTo(nMinuend.x + nMinuend.w * 0.68, nMinuend.y + nMinuend.h);
    ctx.lineTo(
      lerp(nMinuend.x + nMinuend.w * 0.68, splitOnesRect.x + splitOnesRect.w / 2, clamp01(splitP)),
      lerp(nMinuend.y + nMinuend.h, splitOnesRect.y, clamp01(splitP))
    );
    ctx.stroke();
    ctx.restore();

    if (splitP > 0.35) {
      drawTreeNodeBox(ctx, bboxes, {
        id: 'bond-split-ten',
        text: String(cfg.splitTen),
        ...splitTenRect,
        color: '#2563EB',
        bg: '#EFF6FF',
        highlight: highlightGroup === 'splitTen',
      });
      drawTreeNodeBox(ctx, bboxes, {
        id: 'bond-split-ones',
        text: String(cfg.splitOnes),
        ...splitOnesRect,
        color: '#059669',
        bg: '#ECFDF5',
        highlight: highlightGroup === 'splitOnes',
      });
    }
  }

  // Step 2: 红框连接 10 - 6 算出中间果 [4]
  const tenDiffRect: ZoneRect = { x: tx + 18, y: y2, w: 34, h: nh };
  if (breakTenP > 0.08) {
    ctx.save();
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(splitTenRect.x + splitTenRect.w / 2, splitTenRect.y + splitTenRect.h);
    ctx.lineTo(tenDiffRect.x + tenDiffRect.w * 0.35, tenDiffRect.y);
    ctx.moveTo(nSub.x + nSub.w * 0.65, nSub.y + nSub.h);
    ctx.lineTo(nSub.x + nSub.w * 0.65, y1 + nh + 12);
    ctx.lineTo(tenDiffRect.x + tenDiffRect.w * 0.75, tenDiffRect.y);
    ctx.stroke();
    ctx.restore();

    if (breakTenP > 0.4) {
      drawTreeNodeBox(ctx, bboxes, {
        id: 'bond-ten-diff',
        text: String(cfg.tenDiff),
        ...tenDiffRect,
        color: '#DC2626',
        bg: '#FEF2F2',
        highlight: highlightGroup === 'tenDiff',
      });
    }
  }

  // Step 3: 绿框连接 4 + 3 聚合成最终 [7]
  const finalNodeRect: ZoneRect = { x: tx + 38, y: y3, w: 42, h: nh };
  if (mergeResP > 0.08) {
    ctx.save();
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(tenDiffRect.x + tenDiffRect.w / 2, tenDiffRect.y + tenDiffRect.h);
    ctx.lineTo(finalNodeRect.x + finalNodeRect.w * 0.35, finalNodeRect.y);
    ctx.moveTo(splitOnesRect.x + splitOnesRect.w * 0.72, splitOnesRect.y + splitOnesRect.h);
    ctx.lineTo(splitOnesRect.x + splitOnesRect.w * 0.72, y2 + nh + 8);
    ctx.lineTo(finalNodeRect.x + finalNodeRect.w * 0.75, finalNodeRect.y);
    ctx.stroke();
    ctx.restore();

    if (mergeResP > 0.35) {
      drawTreeNodeBox(ctx, bboxes, {
        id: 'bond-final-res',
        text: String(cfg.finalResult),
        ...finalNodeRect,
        color: '#059669',
        bg: '#ECFDF5',
        highlight: highlightGroup === 'finalResult',
      });
    }
  }

  // 右侧十格阵（2×5 满十格 + 下方零散圆点托盘）联动推演
  const rightX = zb.x + leftTreeW + 8;
  const rightW = Math.max(96, zb.x + zb.w - rightX - 2);
  const cellS = clamp(Math.floor((rightW - 8) / 5), 18, 24);
  const frameGridW = cellS * 5;
  const frameGridH = cellS * 2;
  const fx = rightX + Math.floor((rightW - frameGridW) / 2);
  const fy = zb.y + 14;

  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(fx, fy, frameGridW, frameGridH);
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 1.3;
  ctx.strokeRect(fx, fy, frameGridW, frameGridH);

  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 5; c++) {
      const cx = fx + c * cellS;
      const cy = fy + r * cellS;
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx, cy, cellS, cellS);

      const dotIdx = r * 5 + c;
      const isSubtracted = dotIdx >= cfg.tenDiff; // 后 6 颗圆点被划去
      const dotR = cellS * 0.30;

      if (isSubtracted && breakTenP > 0.25) {
        ctx.globalAlpha = lerp(1, 0.32, breakTenP);
        ctx.strokeStyle = '#DC2626';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx + cellS / 2, cy + cellS / 2, dotR, 0, Math.PI * 2);
        ctx.stroke();
        // 斜杠划除标记
        ctx.beginPath();
        ctx.moveTo(cx + 4, cy + cellS - 4);
        ctx.lineTo(cx + cellS - 4, cy + 4);
        ctx.stroke();
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = breakTenP > 0.3 ? '#EA580C' : '#2563EB';
        ctx.beginPath();
        ctx.arc(cx + cellS / 2, cy + cellS / 2, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // 十格阵下方零散 3 颗绿圆点
  const trayY = fy + frameGridH + 8;
  for (let i = 0; i < cfg.splitOnes; i++) {
    const lx = fx + i * cellS + cellS / 2;
    const ly = trayY + cellS / 2;
    ctx.fillStyle = '#059669';
    ctx.beginPath();
    ctx.arc(lx, ly, cellS * 0.30, 0, Math.PI * 2);
    ctx.fill();
  }

  // 合并绿虚线框把剩 4 颗与零散 3 颗圈在一起
  if (mergeResP > 0.2) {
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 1.7;
    ctx.setLineDash([4, 3]);
    roundRectPath(ctx, fx - 3, fy - 3, cellS * 4 + 6, frameGridH + 8 + cellS + 6, 8);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();

  bboxes.push({
    id: 'bond-ten-frame-panel',
    role: 'graphic',
    x: fx - 3,
    y: fy - 3,
    w: frameGridW + 6,
    h: frameGridH + 8 + cellS + 6,
  });

  const capTop = trayY + cellS + 12;
  const capBounds: ZoneRect = {
    x: rightX,
    y: capTop,
    w: rightW,
    h: Math.max(48, zb.y + zb.h - capTop - 2),
  };
  drawSmartLabel(
    ctx,
    {
      id: 'bond-right-caption',
      text: cfg.rightCaptionAt(timeMs),
      anchorX: rightX,
      topY: capTop + 2,
      maxW: rightW,
      accentColor: timeMs < 1800 ? '#2563EB' : timeMs < 3550 ? '#DC2626' : '#059669',
      align: 'left',
      bounds: capBounds,
    },
    bboxes
  );

  return bboxes;
}

// ============================================================================
// ⑬ matrix_grid_board：二维数表滑窗与对称配对推理格（5×6 网格十字框 5 数和 = 中间数×5）
// ============================================================================

export interface MatrixGridBoardConfig {
  rows: number;
  cols: number;
  rowStride: number;
  valueOffset: number;
  minValidValue: number;
  maxValidValue: number;
  startCenterRow: number;
  startCenterCol: number;
  targetCenterRow: number;
  targetCenterCol: number;
  verticalPairText: string;
  horizontalPairText: string;
  fiveSumConclusionText: string;
}

export function renderMatrixGridBoardZoneB(env: RenderEnv, cfg: MatrixGridBoardConfig): BBoxItem[] {
  const { ctx, zoneB: zb, timeMs, highlightGroup } = env;
  const bboxes: BBoxItem[] = [];

  const slideP = easeInOutCubic(prog(timeMs, 150, 1550));
  const vPairP = easeOutCubic(prog(timeMs, 1700, 2900));
  const hPairP = easeOutCubic(prog(timeMs, 2950, 4100));
  const sumLawP = easeOutCubic(prog(timeMs, 4200, 5400));

  const gridAreaW = Math.floor(zb.w * 0.56);
  const cellW = clamp(Math.floor((gridAreaW - 8) / cfg.cols), 24, 34);
  const cellH = clamp(Math.floor((zb.h - 28) / cfg.rows), 28, 36);
  const totalGridW = cellW * cfg.cols;
  const totalGridH = cellH * cfg.rows;
  const gx = zb.x + 4;
  const gy = zb.y + Math.round((zb.h - totalGridH) / 2);

  const curCenterR = lerp(cfg.startCenterRow, cfg.targetCenterRow, slideP);
  const curCenterC = lerp(cfg.startCenterCol, cfg.targetCenterCol, slideP);

  // 1. 绘制 5×6 网格单元
  for (let r = 0; r < cfg.rows; r++) {
    for (let c = 0; c < cfg.cols; c++) {
      const val = r * cfg.rowStride + c + cfg.valueOffset;
      const valid = val >= cfg.minValidValue && val <= cfg.maxValidValue;
      const cx = gx + c * cellW;
      const cy = gy + r * cellH;

      const isTargetCenter = r === cfg.targetCenterRow && c === cfg.targetCenterCol;
      const isVPair =
        c === cfg.targetCenterCol && (r === cfg.targetCenterRow - 1 || r === cfg.targetCenterRow + 1);
      const isHPair =
        r === cfg.targetCenterRow && (c === cfg.targetCenterCol - 1 || c === cfg.targetCenterCol + 1);

      let cellBg = valid ? '#FFFFFF' : '#F8F5EC';
      let textCol = '#334155';
      if (slideP > 0.85) {
        if (isTargetCenter) {
          cellBg = sumLawP > 0.2 || highlightGroup === 'center' ? '#DCFCE7' : '#F3E8FF';
          textCol = sumLawP > 0.2 ? '#047857' : '#6D28D9';
        } else if (isVPair && (vPairP > 0.15 || highlightGroup === 'vPair')) {
          cellBg = '#DBEAFE';
          textCol = '#1D4ED8';
        } else if (isHPair && (hPairP > 0.15 || highlightGroup === 'hPair')) {
          cellBg = '#FFEDD5';
          textCol = '#C2410C';
        }
      }

      ctx.save();
      ctx.fillStyle = cellBg;
      ctx.fillRect(cx + 1, cy + 1, cellW - 2, cellH - 2);
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx + 1, cy + 1, cellW - 2, cellH - 2);

      if (valid) {
        ctx.fillStyle = textCol;
        ctx.font = `${isTargetCenter || isVPair || isHPair ? '700' : '600'} 12px ${FONT_MONO}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(val), cx + cellW / 2, cy + cellH / 2 + 0.5);
      }
      ctx.restore();

      if (valid) {
        bboxes.push({
          id: `mat-cell-${r}-${c}`,
          role: 'graphic',
          x: cx + 2,
          y: cy + 2,
          w: cellW - 4,
          h: cellH - 4,
        });
      }
    }
  }

  // 2. 绘制彩色 12 顶点十字滑窗多边形轮廓
  const winX = gx + curCenterC * cellW;
  const winY = gy + curCenterR * cellH;
  ctx.save();
  ctx.strokeStyle = sumLawP > 0.25 ? '#059669' : '#7C3AED';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(winX, winY - cellH);
  ctx.lineTo(winX + cellW, winY - cellH);
  ctx.lineTo(winX + cellW, winY);
  ctx.lineTo(winX + cellW * 2, winY);
  ctx.lineTo(winX + cellW * 2, winY + cellH);
  ctx.lineTo(winX + cellW, winY + cellH);
  ctx.lineTo(winX + cellW, winY + cellH * 2);
  ctx.lineTo(winX, winY + cellH * 2);
  ctx.lineTo(winX, winY + cellH);
  ctx.lineTo(winX - cellW, winY + cellH);
  ctx.lineTo(winX - cellW, winY);
  ctx.lineTo(winX, winY);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();

  // 3. 对称配对弧线：上下 8+22=2×15，左右 14+16=2×15
  const targetCx = gx + (cfg.targetCenterCol + 0.5) * cellW;
  const targetCy = gy + (cfg.targetCenterRow + 0.5) * cellH;

  if (vPairP > 0.1) {
    ctx.save();
    ctx.globalAlpha = vPairP;
    ctx.strokeStyle = '#2563EB';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(targetCx + cellW * 0.35, targetCy - cellH);
    ctx.quadraticCurveTo(targetCx + cellW * 1.45, targetCy, targetCx + cellW * 0.35, targetCy + cellH);
    ctx.stroke();
    ctx.restore();
  }

  if (hPairP > 0.1) {
    ctx.save();
    ctx.globalAlpha = hPairP;
    ctx.strokeStyle = '#EA580C';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(targetCx - cellW, targetCy - cellH * 0.35);
    ctx.quadraticCurveTo(targetCx, targetCy - cellH * 1.45, targetCx + cellW, targetCy - cellH * 0.35);
    ctx.stroke();
    ctx.restore();
  }

  // 4. 右侧三步对称配对推导卡（三个独立高度区段，零碰撞）
  const rx = gx + totalGridW + 8;
  const rw = Math.max(92, zb.x + zb.w - rx - 2);
  const bandH = Math.floor((zb.h - 16) / 3);

  if (vPairP > 0.08) {
    const b1: ZoneRect = { x: rx, y: zb.y + 4, w: rw, h: bandH - 2 };
    drawSmartLabel(
      ctx,
      {
        id: 'mat-vpair-card',
        text: cfg.verticalPairText,
        anchorX: rx,
        topY: b1.y + 2,
        maxW: rw,
        accentColor: '#2563EB',
        align: 'left',
        bounds: b1,
      },
      bboxes
    );
  }

  if (hPairP > 0.08) {
    const b2: ZoneRect = { x: rx, y: zb.y + 6 + bandH, w: rw, h: bandH - 2 };
    drawSmartLabel(
      ctx,
      {
        id: 'mat-hpair-card',
        text: cfg.horizontalPairText,
        anchorX: rx,
        topY: b2.y + 2,
        maxW: rw,
        accentColor: '#EA580C',
        align: 'left',
        bounds: b2,
      },
      bboxes
    );
  }

  if (sumLawP > 0.08) {
    const b3Top = zb.y + 8 + bandH * 2;
    const b3: ZoneRect = { x: rx, y: b3Top, w: rw, h: zb.y + zb.h - b3Top - 2 };
    drawSmartLabel(
      ctx,
      {
        id: 'mat-sumlaw-card',
        text: cfg.fiveSumConclusionText,
        anchorX: rx,
        topY: b3.y + 2,
        maxW: rw,
        accentColor: '#059669',
        align: 'left',
        bounds: b3,
      },
      bboxes
    );
  }

  return bboxes;
}
