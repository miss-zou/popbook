import type { DetectedPageProblemBox } from './apiClient';

export interface PostCameraCloseContext {
  view: 'home' | 'library' | 'scan_modal' | 'player';
  scanStage:
    | 'pick'
    | 'corner_adjust'
    | 'crop'
    | 'matching'
    | 'page_boxes'
    | 'confirm'
    | 'out_of_scope';
  hasPageBoxes: boolean;
}

/**
 * Pure state-transition guard when closing LiveCameraAutoScanner (✕ / visibilitychange / album or system-camera handoff).
 * Ensures an invalidated or NON_MATH-retried `scan_modal/matching` view NEVER exposes an orphaned infinite spinner.
 */
export function resolvePostCameraCloseDestination(
  ctx: PostCameraCloseContext
): { nextView: PostCameraCloseContext['view']; nextScanStage: PostCameraCloseContext['scanStage'] } {
  if (ctx.view === 'scan_modal' && ctx.scanStage === 'matching') {
    if (ctx.hasPageBoxes) {
      return { nextView: 'scan_modal', nextScanStage: 'page_boxes' };
    }
    return { nextView: 'home', nextScanStage: 'pick' };
  }
  if (ctx.view === 'scan_modal' && ctx.scanStage === 'page_boxes' && !ctx.hasPageBoxes) {
    return { nextView: 'home', nextScanStage: 'pick' };
  }
  return { nextView: ctx.view, nextScanStage: ctx.scanStage };
}

function clampUnit(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

export function getDetectedProblemKey(problem: DetectedPageProblemBox): string {
  return problem.matched_bank_item?.id
    ? `bank:${problem.matched_bank_item.id}`
    : `box:${problem.index}`;
}

export interface ScanCropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Converts a normalized [x1, y1, x2, y2] bbox into a padded NormalizedCropRect with
 * a safety padding margin (default 2.5% on each side), strictly clamped to [0, 1].
 */
export function buildPaddedCropRectFromBbox(
  bbox: [number, number, number, number],
  pad = 0.025
): ScanCropRect {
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
 * Returns true ONLY when URL query explicitly contains `?qaLab=1`.
 * Gates internal QA test capsules, scenario A/B/C simulators, and dev latency telemetry.
 */
export function hasQaLabQueryParam(search?: string): boolean {
  const qs =
    typeof search === 'string'
      ? search
      : typeof window !== 'undefined'
        ? window.location.search
        : '';
  if (!qs) return false;
  try {
    return new URLSearchParams(qs).get('qaLab') === '1';
  } catch {
    return false;
  }
}

