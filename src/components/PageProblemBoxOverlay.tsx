import React, { useEffect, useMemo, useState } from 'react';
import type { DetectedPageProblemBox, PageRectificationMeta } from '../core/apiClient';
import type { NormalizedCropRect } from './FamilyTrialLoop';
import { Live3DGeneratingProgress } from './Live3DGeneratingProgress';

/* ============================================================================
 * 1. Pure Helpers (Unit-Tested & Reused by App.tsx)
 * ============================================================================ */

function clampUnit(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

export function getDetectedProblemKey(problem: DetectedPageProblemBox): string {
  return problem.matched_bank_item?.id
    ? `bank:${problem.matched_bank_item.id}`
    : `box:${problem.index}`;
}

export function isDetectedProblemVisited(
  problem: DetectedPageProblemBox,
  visitedKeys: ReadonlyArray<string> | ReadonlySet<string>
): boolean {
  const set = visitedKeys instanceof Set ? visitedKeys : new Set(visitedKeys);
  if (set.has(getDetectedProblemKey(problem))) return true;
  if (set.has(String(problem.index))) return true;
  if (problem.matched_bank_item?.id && set.has(problem.matched_bank_item.id)) return true;
  return false;
}

/**
 * Converts a normalized [x1, y1, x2, y2] bbox into a NormalizedCropRect with
 * a safety padding margin (default 2.5% on each side), strictly clamped to [0, 1].
 */
export function buildPaddedCropRectFromBbox(
  bbox: [number, number, number, number],
  pad = 0.025
): NormalizedCropRect {
  const rawX1 = clampUnit(Math.min(bbox[0], bbox[2]));
  const rawY1 = clampUnit(Math.min(bbox[1], bbox[3]));
  const rawX2 = clampUnit(Math.max(bbox[0], bbox[2]));
  const rawY2 = clampUnit(Math.max(bbox[1], bbox[3]));

  const safePad = Math.max(0, Math.min(0.2, pad));
  let left = clampUnit(rawX1 - safePad);
  let top = clampUnit(rawY1 - safePad);
  const right = clampUnit(rawX2 + safePad);
  const bottom = clampUnit(rawY2 + safePad);

  const minSpan = 0.05;
  const w = Math.max(minSpan, right - left);
  const h = Math.max(minSpan, bottom - top);
  if (left + w > 1) left = Math.max(0, 1 - w);
  if (top + h > 1) top = Math.max(0, 1 - h);

  return {
    x: Number(left.toFixed(4)),
    y: Number(top.toFixed(4)),
    w: Number(Math.min(1 - left, w).toFixed(4)),
    h: Number(Math.min(1 - top, h).toFixed(4)),
  };
}

/**
 * Assigns z-index values sorted by box area descending: larger boxes stay underneath,
 * smaller boxes sit on top so adjacent/nested problems remain effortless to tap.
 * The actively solving box always receives the highest layer (zIndex = 100).
 */
export function computeBoxZIndexMap(
  problems: ReadonlyArray<DetectedPageProblemBox>,
  solvingIndex?: number | null
): Map<number, number> {
  const sorted = problems
    .map((p) => {
      const w = Math.max(0.01, Math.abs(p.bbox[2] - p.bbox[0]));
      const h = Math.max(0.01, Math.abs(p.bbox[3] - p.bbox[1]));
      return { index: p.index, area: w * h };
    })
    .sort((a, b) => b.area - a.area || a.index - b.index);

  const map = new Map<number, number>();
  sorted.forEach((entry, rank) => {
    map.set(entry.index, 10 + rank);
  });
  if (typeof solvingIndex === 'number') {
    map.set(solvingIndex, 100);
  }
  return map;
}

const CIRCLED_DIGITS = [
  '①',
  '②',
  '③',
  '④',
  '⑤',
  '⑥',
  '⑦',
  '⑧',
  '⑨',
  '⑩',
  '⑪',
  '⑫',
  '⑬',
  '⑭',
  '⑮',
  '⑯',
  '⑰',
  '⑱',
  '⑲',
  '⑳',
];

function formatCircledIndex(index: number): string {
  if (index >= 1 && index <= CIRCLED_DIGITS.length) {
    return CIRCLED_DIGITS[index - 1];
  }
  return `(${index})`;
}

function toPct(val: number): string {
  return `${Number((clampUnit(val) * 100).toFixed(2))}%`;
}

export interface PageOverlayDisplayState {
  isRectificationApplied: boolean;
  rectificationBadgeText: string | null;
  canCompareOriginal: boolean;
  isViewingOriginal: boolean;
  displayedImageUrl: string;
  showProblemBoxes: boolean;
  toggleButtonLabel: string | null;
}

function resolveRectificationBadgeText(rectification?: PageRectificationMeta | null): string | null {
  if (!rectification?.applied && !rectification?.enhanced) return null;
  if (rectification.enhanced) {
    return '✨ 已智能矫正并增强清晰度';
  }
  const method = (rectification.method || '').toLowerCase();
  if (method === 'smart_content_crop') {
    return '✨ 已智能裁剪出题页';
  }
  if (method.includes('content_crop') || method.includes('inner_page')) {
    return '✨ 已自动裁剪并矫正题页';
  }
  if (method === 'opencv_deskew') {
    return '✨ 已智能拉直倾斜页面';
  }
  return '✨ 已自动裁剪并矫正视角';
}

/**
 * Pure helper computing display image, emerald rectification badge copy, and box-overlay visibility.
 * When toggling to original-photo comparison mode, problem boxes are hidden to prevent coordinate mismatch.
 */
export function resolvePageOverlayDisplayState(opts: {
  imageUrl: string;
  originalImageUrl?: string | null;
  rectification?: PageRectificationMeta | null;
  showOriginalCompare: boolean;
}): PageOverlayDisplayState {
  const isRectificationApplied = Boolean(opts.rectification?.applied || opts.rectification?.enhanced);
  const rectificationBadgeText = resolveRectificationBadgeText(opts.rectification);
  const canCompareOriginal = Boolean(
    isRectificationApplied && opts.originalImageUrl && opts.originalImageUrl !== opts.imageUrl
  );
  const isViewingOriginal = canCompareOriginal && opts.showOriginalCompare;
  return {
    isRectificationApplied,
    rectificationBadgeText,
    canCompareOriginal,
    isViewingOriginal,
    displayedImageUrl:
      isViewingOriginal && opts.originalImageUrl ? opts.originalImageUrl : opts.imageUrl,
    showProblemBoxes: !isViewingOriginal,
    toggleButtonLabel: canCompareOriginal
      ? isViewingOriginal
        ? '✨ 切回矫正图'
        : '🖼️ 对比原图'
      : null,
  };
}

/* ============================================================================
 * 2. Zuoyebang-Style Interactive Whole-Page Box Overlay Component
 * ============================================================================ */

export interface PageProblemBoxOverlayProps {
  imageUrl: string;
  problems: DetectedPageProblemBox[];
  pageLabel?: string | null;
  uiMessage?: string;
  visitedKeys: string[];
  solvingIndex: number | null;
  /** True while SSE streaming has already surfaced 1..N boxes and is waiting for final `event: done` */
  isScanningMore?: boolean;
  /** Server auto-crop / perspective rectification metadata */
  rectification?: PageRectificationMeta | null;
  /** Original pre-rectification photo URL for side-by-side comparison toggle */
  originalImageUrl?: string | null;
  /** Optional initial compare-original state override (for deterministic SSR/unit tests) */
  initialCompareOriginal?: boolean;
  errorMessage?: string | null;
  canManualCrop?: boolean;
  onSelectProblem: (problem: DetectedPageProblemBox) => void;
  onRetakeCamera: () => void;
  onPickAlbum: () => void;
  onManualCrop?: () => void;
  /** Re-enter PageCornerAdjuster on the uncropped original photo to fine-tune corners and re-rectify */
  onAdjustCorners?: () => void;
}

export const PageProblemBoxOverlay: React.FC<PageProblemBoxOverlayProps> = ({
  imageUrl,
  problems,
  pageLabel,
  uiMessage,
  visitedKeys,
  solvingIndex,
  isScanningMore = false,
  rectification = null,
  originalImageUrl = null,
  initialCompareOriginal = false,
  errorMessage,
  canManualCrop = false,
  onSelectProblem,
  onRetakeCamera,
  onPickAlbum,
  onManualCrop,
  onAdjustCorners,
}) => {
  const [showOriginalCompare, setShowOriginalCompare] = useState<boolean>(initialCompareOriginal);

  useEffect(() => {
    setShowOriginalCompare(initialCompareOriginal);
  }, [imageUrl, initialCompareOriginal]);

  const displayState = useMemo(
    () =>
      resolvePageOverlayDisplayState({
        imageUrl,
        originalImageUrl,
        rectification,
        showOriginalCompare,
      }),
    [imageUrl, originalImageUrl, rectification, showOriginalCompare]
  );

  const isInteractionLocked = isScanningMore || solvingIndex !== null;
  const visitedSet = useMemo(() => new Set(visitedKeys), [visitedKeys]);
  const zIndexMap = useMemo(
    () => computeBoxZIndexMap(problems, solvingIndex),
    [problems, solvingIndex]
  );

  const visitedCount = useMemo(
    () => problems.filter((p) => isDetectedProblemVisited(p, visitedSet)).length,
    [problems, visitedSet]
  );

  const bankHitCount = useMemo(
    () => problems.filter((p) => Boolean(p.matched_bank_item?.id)).length,
    [problems]
  );

  const solvingProblem = useMemo(
    () => (solvingIndex !== null ? problems.find((p) => p.index === solvingIndex) ?? null : null),
    [problems, solvingIndex]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 11 }}>
      {/* Top Status Bar */}
      <div
        style={{
          background: isScanningMore
            ? 'linear-gradient(135deg, #eff6ff 0%, #ecfeff 100%)'
            : 'linear-gradient(135deg, #eff6ff 0%, #f0fdf4 100%)',
          border: isScanningMore ? '1.5px solid #38bdf8' : '1.5px solid #93c5fd',
          borderRadius: 14,
          padding: '10px 12px',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          transition: 'border-color 0.2s ease, background 0.2s ease',
        }}
      >
        <div
          style={{
            fontSize: 13.5,
            fontWeight: 800,
            color: '#0f172a',
            lineHeight: 1.4,
          }}
        >
          {isScanningMore
            ? `✨ 已定位 ${problems.length} 道题，正在同步匹配精做 3D 库…`
            : `🔍 共识别出 ${problems.length} 道题 · 点击照片中任意题框立即 3D 讲解`}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {displayState.isRectificationApplied && displayState.rectificationBadgeText && (
            <span
              data-testid="page-rectified-badge"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                background: '#ecfdf5',
                color: '#047857',
                border: '1px solid #6ee7b7',
                borderRadius: 999,
                padding: '2px 9px',
                fontSize: 11,
                fontWeight: 800,
              }}
            >
              {displayState.rectificationBadgeText}
            </span>
          )}
          {displayState.canCompareOriginal && displayState.toggleButtonLabel && (
            <button
              type="button"
              data-testid="toggle-original-compare-btn"
              onClick={() => setShowOriginalCompare((v) => !v)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                background: displayState.isViewingOriginal ? '#059669' : '#ffffff',
                color: displayState.isViewingOriginal ? '#ffffff' : '#0f766e',
                border: displayState.isViewingOriginal
                  ? '1px solid #047857'
                  : '1px solid #99f6e4',
                borderRadius: 999,
                padding: '2px 9px',
                fontSize: 11,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                boxShadow: '0 1px 3px rgba(15, 23, 42, 0.06)',
              }}
            >
              {displayState.toggleButtonLabel}
            </button>
          )}
          {onAdjustCorners && !isScanningMore && (
            <button
              type="button"
              data-testid="adjust-corners-btn"
              disabled={solvingIndex !== null}
              onClick={onAdjustCorners}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                background: '#ffffff',
                color: '#1d4ed8',
                border: '1px solid #93c5fd',
                borderRadius: 999,
                padding: '2px 9px',
                fontSize: 11,
                fontWeight: 800,
                cursor: solvingIndex !== null ? 'not-allowed' : 'pointer',
                opacity: solvingIndex !== null ? 0.55 : 1,
                fontFamily: 'inherit',
                boxShadow: '0 1px 3px rgba(15, 23, 42, 0.06)',
              }}
            >
              📐 调整四角
            </button>
          )}
          {isScanningMore && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                background: '#e0f2fe',
                color: '#0369a1',
                border: '1px solid #7dd3fc',
                borderRadius: 999,
                padding: '2px 9px',
                fontSize: 11,
                fontWeight: 800,
              }}
            >
              ⏳ 实时出框中 · 即将点亮可点题框
            </span>
          )}
          {pageLabel && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                background: '#dbeafe',
                color: '#1d4ed8',
                border: '1px solid #93c5fd',
                borderRadius: 999,
                padding: '2px 9px',
                fontSize: 11.5,
                fontWeight: 800,
              }}
            >
              📚 {pageLabel}
            </span>
          )}
          {!isScanningMore && bankHitCount > 0 && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                background: '#dcfce7',
                color: '#047857',
                borderRadius: 999,
                padding: '2px 8px',
                fontSize: 11,
                fontWeight: 800,
              }}
            >
              ⚡ {bankHitCount} 题精做库秒开
            </span>
          )}
          {!isScanningMore && visitedCount > 0 && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                background: '#e2e8f0',
                color: '#166534',
                borderRadius: 999,
                padding: '2px 8px',
                fontSize: 11,
                fontWeight: 800,
              }}
            >
              ✓ 已看 {visitedCount}/{problems.length}
            </span>
          )}
        </div>

        {uiMessage && !isScanningMore && (
          <div style={{ fontSize: 11.5, color: '#475569', lineHeight: 1.4 }}>{uiMessage}</div>
        )}
      </div>

      {/* Original Scanned Photo + Precision Clickable Problem Boxes */}
      <div
        data-testid="page-problem-box-canvas"
        style={{
          position: 'relative',
          width: '100%',
          overflow: 'hidden',
          borderRadius: 14,
          background: '#0f172a',
          border: isScanningMore ? '1.5px solid #38bdf8' : '1.5px solid #334155',
          boxShadow: '0 10px 26px rgba(15, 23, 42, 0.18)',
          transition: 'border-color 0.2s ease',
        }}
      >
        <img
          key={displayState.isViewingOriginal ? 'orig' : `rect-${displayState.displayedImageUrl.slice(-24)}`}
          src={displayState.displayedImageUrl}
          alt={displayState.isViewingOriginal ? '拍摄原始作业照片' : '已拍摄作业整页原图'}
          draggable={false}
          className={displayState.isRectificationApplied && !displayState.isViewingOriginal ? 'pb-image-fade' : undefined}
          style={{
            width: '100%',
            height: 'auto',
            display: 'block',
            userSelect: 'none',
          }}
        />

        {/* Lightweight banner in original-photo compare mode (boxes hidden to avoid coordinate drift) */}
        {displayState.isViewingOriginal && (
          <div
            data-testid="original-compare-banner"
            style={{
              position: 'absolute',
              left: 10,
              right: 10,
              bottom: 10,
              zIndex: 65,
              background: 'rgba(15, 23, 42, 0.84)',
              color: '#f8fafc',
              border: '1px solid rgba(148, 163, 184, 0.45)',
              borderRadius: 10,
              padding: '7px 11px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              fontSize: 11.5,
              fontWeight: 700,
              backdropFilter: 'blur(6px)',
            }}
          >
            <span>原图对比模式 · 切回矫正图即可点选题框</span>
            <button
              type="button"
              onClick={() => setShowOriginalCompare(false)}
              style={{
                flexShrink: 0,
                background: '#10b981',
                color: '#ffffff',
                border: 'none',
                borderRadius: 999,
                padding: '3px 9px',
                fontSize: 11,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              切回矫正图
            </button>
          </div>
        )}

        {/* Delicate live scan laser sweeping over the photo while streaming more boxes */}
        {displayState.showProblemBoxes && isScanningMore && (
          <div
            aria-hidden="true"
            data-testid="page-box-scan-laser"
            className="pb-scan-laser"
            style={{
              position: 'absolute',
              left: '2%',
              right: '2%',
              height: 3,
              zIndex: 60,
              borderRadius: 999,
              background:
                'linear-gradient(90deg, transparent 0%, #38bdf8 22%, #e0f2fe 50%, #38bdf8 78%, transparent 100%)',
              boxShadow: '0 0 14px rgba(56, 189, 248, 0.9), 0 0 28px rgba(14, 165, 233, 0.45)',
              pointerEvents: 'none',
            }}
          />
        )}

        {displayState.showProblemBoxes && problems.map((problem) => {
          const x1 = clampUnit(Math.min(problem.bbox[0], problem.bbox[2]));
          const y1 = clampUnit(Math.min(problem.bbox[1], problem.bbox[3]));
          const x2 = clampUnit(Math.max(problem.bbox[0], problem.bbox[2]));
          const y2 = clampUnit(Math.max(problem.bbox[1], problem.bbox[3]));

          const isSolving = solvingIndex === problem.index;
          const isOtherSolving = solvingIndex !== null && !isSolving;
          const isVisited = isDetectedProblemVisited(problem, visitedSet);
          const isBankHit = Boolean(problem.matched_bank_item?.id);
          const zIndex = zIndexMap.get(problem.index) ?? 10;

          let borderStyle = '2px solid #2563eb';
          let bgStyle = 'rgba(37, 99, 235, 0.12)';
          let badgeBg = '#2563eb';
          let badgeText = `${problem.index} · 点此讲`;

          if (isScanningMore) {
            borderStyle = '2px solid #0ea5e9';
            bgStyle = 'rgba(14, 165, 233, 0.14)';
            badgeBg = '#0284c7';
            badgeText = `${problem.index} · 同步中…`;
          } else if (isSolving) {
            borderStyle = '2.5px solid #2563eb';
            bgStyle = 'rgba(37, 99, 235, 0.24)';
            badgeBg = '#1d4ed8';
            badgeText = `${problem.index} · 打开中`;
          } else if (isVisited) {
            borderStyle = '2px solid #6b9e78';
            bgStyle = 'rgba(16, 185, 129, 0.08)';
            badgeBg = '#4b7f5a';
            badgeText = `${problem.index} ✓已看`;
          } else if (isBankHit) {
            borderStyle = '2px solid #059669';
            bgStyle = 'rgba(16, 185, 129, 0.12)';
            badgeBg = '#059669';
            badgeText = `${problem.index} · 秒开3D`;
          }

          const ariaTitle = problem.matched_bank_item?.title || problem.label;

          return (
            <button
              key={`overlay-box-${problem.index}`}
              type="button"
              data-problem-index={problem.index}
              data-box-kind={isScanningMore ? 'syncing' : isBankHit ? 'bank' : 'live'}
              data-box-visited={isVisited ? 'true' : 'false'}
              className={isSolving ? 'pb-box-pop pb-box-solving' : 'pb-box-pop'}
              disabled={isInteractionLocked}
              aria-label={
                isScanningMore
                  ? `第 ${problem.index} 题正在同步匹配中`
                  : `选择第 ${problem.index} 题：${ariaTitle}`
              }
              onClick={() => {
                if (!isInteractionLocked) {
                  onSelectProblem(problem);
                }
              }}
              style={{
                position: 'absolute',
                left: toPct(x1),
                top: toPct(y1),
                width: toPct(Math.max(0.03, x2 - x1)),
                height: toPct(Math.max(0.03, y2 - y1)),
                minHeight: 34,
                minWidth: 44,
                zIndex,
                border: borderStyle,
                background: bgStyle,
                borderRadius: 8,
                padding: 0,
                margin: 0,
                boxSizing: 'border-box',
                cursor: isInteractionLocked ? 'wait' : 'pointer',
                opacity: isOtherSolving ? 0.6 : 1,
                transition: 'opacity 0.18s ease, background-color 0.2s ease, border-color 0.2s ease',
                boxShadow: isSolving
                  ? undefined
                  : 'inset 0 0 0 1px rgba(255, 255, 255, 0.35), 0 1px 4px rgba(15, 23, 42, 0.18)',
                textAlign: 'left',
                fontFamily: 'inherit',
                overflow: 'hidden',
              }}
            >
              {/* Top-left compact badge capsule */}
              <span
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  background: badgeBg,
                  color: '#ffffff',
                  fontSize: 10.5,
                  fontWeight: 800,
                  lineHeight: 1.25,
                  padding: '2px 7px',
                  borderBottomRightRadius: 8,
                  whiteSpace: 'nowrap',
                  maxWidth: '100%',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  boxShadow: '0 1px 4px rgba(15, 23, 42, 0.25)',
                  pointerEvents: 'none',
                }}
              >
                {badgeText}
              </span>

              {/* Centered loading overlay when actively solving/opening this box */}
              {isSolving && (
                <span
                  style={{
                    position: 'absolute',
                    inset: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    pointerEvents: 'none',
                  }}
                >
                  <span
                    style={{
                      background: 'rgba(15, 23, 42, 0.86)',
                      color: '#ffffff',
                      fontSize: 12,
                      fontWeight: 800,
                      padding: '4px 10px',
                      borderRadius: 999,
                      boxShadow: '0 4px 12px rgba(15, 23, 42, 0.35)',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    ⏳ 打开中…
                  </span>
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Live 3D generating indicator when cropping & generating a non-bank problem */}
      {solvingProblem && !solvingProblem.matched_bank_item?.id && (
        <Live3DGeneratingProgress
          compact
          titleOverride={`正在为第 ${solvingProblem.index} 题生成专属 3D 讲解…`}
          subOverride="已精准裁出该题框区域，正在建模与合成语音"
        />
      )}

      {/* Non-destructive error banner — keeps all boxes intact so user can retry or pick another box */}
      {errorMessage && (
        <div
          role="alert"
          style={{
            background: '#fef2f2',
            border: '1.5px solid #fca5a5',
            borderRadius: 12,
            padding: '9px 11px',
            fontSize: 12.5,
            fontWeight: 700,
            color: '#b91c1c',
            lineHeight: 1.45,
          }}
        >
          ⚠️ {errorMessage}
        </div>
      )}

      {/* Synchronized Quick Problem Number List Below Photo */}
      <div
        style={{
          background: '#f8fafc',
          border: '1px solid #e2e8f0',
          borderRadius: 14,
          padding: '10px 10px 9px',
          display: 'flex',
          flexDirection: 'column',
          gap: 7,
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 11.5,
            fontWeight: 800,
            color: '#475569',
            padding: '0 2px',
          }}
        >
          <span>
            {isScanningMore
              ? '⚡ 正在同步匹配精做 3D 库，完成后立即点亮'
              : '📋 快捷题号条（点框或点下方列表均可直接讲）'}
          </span>
          <span style={{ color: '#64748b', fontWeight: 700 }}>
            {isScanningMore ? `已发现 ${problems.length} 题` : `共 ${problems.length} 题`}
          </span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {problems.map((problem) => {
            const isSolving = solvingIndex === problem.index;
            const isVisited = isDetectedProblemVisited(problem, visitedSet);
            const isBankHit = Boolean(problem.matched_bank_item?.id);
            const displayTitle = problem.matched_bank_item?.title || problem.label;
            const summaryText =
              problem.stem_preview && problem.stem_preview !== displayTitle
                ? problem.stem_preview
                : '';

            return (
              <button
                key={`quick-row-${problem.index}`}
                type="button"
                disabled={isInteractionLocked}
                onClick={() => {
                  if (!isInteractionLocked) {
                    onSelectProblem(problem);
                  }
                }}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  background: isSolving ? '#eff6ff' : '#ffffff',
                  border: isScanningMore
                    ? '1px solid #bae6fd'
                    : isSolving
                      ? '1.5px solid #2563eb'
                      : isVisited
                        ? '1.5px solid #86efac'
                        : isBankHit
                          ? '1.5px solid #6ee7b7'
                          : '1px solid #cbd5e1',
                  borderRadius: 11,
                  padding: '9px 10px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 9,
                  cursor: isInteractionLocked ? 'wait' : 'pointer',
                  fontFamily: 'inherit',
                  boxShadow: '0 1px 4px rgba(15, 23, 42, 0.05)',
                  transition: 'border-color 0.2s ease, background-color 0.2s ease',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0, flex: 1 }}>
                  <span
                    style={{
                      flexShrink: 0,
                      fontSize: 15,
                      fontWeight: 900,
                      lineHeight: 1.2,
                      color: isScanningMore
                        ? '#0284c7'
                        : isVisited
                          ? '#4b7f5a'
                          : isBankHit
                            ? '#059669'
                            : '#2563eb',
                      marginTop: 1,
                    }}
                  >
                    {formatCircledIndex(problem.index)}
                  </span>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 5,
                        flexWrap: 'wrap',
                      }}
                    >
                      <span
                        style={{
                          fontSize: 13,
                          fontWeight: 800,
                          color: '#0f172a',
                          lineHeight: 1.35,
                        }}
                      >
                        {displayTitle}
                      </span>
                      {!isScanningMore && isVisited && (
                        <span
                          style={{
                            fontSize: 10,
                            fontWeight: 800,
                            color: '#15803d',
                            background: '#dcfce7',
                            padding: '1px 6px',
                            borderRadius: 999,
                          }}
                        >
                          ✓ 已看
                        </span>
                      )}
                    </div>
                    {summaryText && (
                      <div
                        style={{
                          marginTop: 2,
                          fontSize: 11.5,
                          color: '#64748b',
                          lineHeight: 1.38,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          display: '-webkit-box',
                          WebkitLineClamp: 1,
                          WebkitBoxOrient: 'vertical',
                        }}
                      >
                        {summaryText}
                      </div>
                    )}
                  </div>
                </div>

                <span
                  style={{
                    flexShrink: 0,
                    background: isScanningMore
                      ? '#0284c7'
                      : isSolving
                        ? '#1d4ed8'
                        : isVisited
                          ? '#4b7f5a'
                          : isBankHit
                            ? '#059669'
                            : '#2563eb',
                    color: '#ffffff',
                    fontSize: 11.5,
                    fontWeight: 800,
                    padding: '5px 9px',
                    borderRadius: 8,
                    whiteSpace: 'nowrap',
                    transition: 'background-color 0.2s ease',
                  }}
                >
                  {isScanningMore
                    ? '同步中…'
                    : isSolving
                      ? '⏳ 打开中…'
                      : isVisited
                        ? '再看 →'
                        : isBankHit
                          ? '秒开 3D'
                          : '实时讲解'}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Bottom Quick Actions Bar */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <button
            type="button"
            onClick={onRetakeCamera}
            style={{
              background: '#2563eb',
              color: '#ffffff',
              border: 'none',
              borderRadius: 10,
              padding: '10px 10px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
              whiteSpace: 'nowrap',
              boxShadow: '0 3px 10px rgba(37, 99, 235, 0.2)',
            }}
          >
            📷 再拍一页
          </button>
          <button
            type="button"
            onClick={onPickAlbum}
            style={{
              background: '#ffffff',
              color: '#334155',
              border: '1px solid #cbd5e1',
              borderRadius: 10,
              padding: '10px 10px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
              whiteSpace: 'nowrap',
            }}
          >
            🖼️ 相册换一张
          </button>
        </div>

        {canManualCrop && onManualCrop && (
          <button
            type="button"
            onClick={onManualCrop}
            style={{
              width: '100%',
              background: '#ffffff',
              color: '#1e40af',
              border: '1.5px dashed #93c5fd',
              borderRadius: 10,
              padding: '9px 12px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            ✂️ 框不准？手动框选
          </button>
        )}
      </div>
    </div>
  );
};
