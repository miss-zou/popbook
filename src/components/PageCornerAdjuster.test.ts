import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  AUTO_CONTINUE_CONFIDENCE_THRESHOLD,
  AUTO_CONTINUE_DURATION_MS,
  buildInsetDefaultQuad,
  clampCornerDragPosition,
  computeMagnifierPlacement,
  CORNER_HANDLE_HIT_PX,
  CORNER_HANDLE_MIN_HIT_PX,
  createAutoContinueTimer,
  createCornerAdjustState,
  DEFAULT_INSET_MARGIN,
  isValidConvexQuad,
  PageCornerAdjuster,
  reduceCornerAdjustState,
  resolveInitialAdjustQuad,
} from './PageCornerAdjuster';
import { PageProblemBoxOverlay } from './PageProblemBoxOverlay';
import {
  buildMockDocumentQuadResult,
  detectDocumentQuadViaCloud,
  normalizeDetectedQuad,
  normalizeQuadConfidence,
} from '../core/apiClient';
import { Quad4 } from '../core/liveDocQuadTracker';

describe('PageCornerAdjuster — 拍后四角确认/微调页与放大镜 Loupe 全链路单测', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const sampleQuad: Quad4 = [
    [0.15, 0.18],
    [0.84, 0.14],
    [0.88, 0.85],
    [0.12, 0.87],
  ];

  it('drags individual corners smoothly while keeping other 3 corners untouched and computing safe loupe placement', () => {
    const init = createCornerAdjustState({
      detectedQuad: sampleQuad,
      quadConfidence: 0.65,
    });
    expect(init.autoMode).toBe('waiting_low_conf');
    expect(init.quad).toEqual(sampleQuad);

    const started = reduceCornerAdjustState(init, { type: 'START_DRAG', corner: 2 });
    expect(started.draggingCorner).toBe(2);

    const dragged = reduceCornerAdjustState(started, {
      type: 'DRAG_CORNER',
      corner: 2,
      x: 0.92,
      y: 0.91,
    });
    expect(dragged.quad[0]).toEqual(sampleQuad[0]);
    expect(dragged.quad[1]).toEqual(sampleQuad[1]);
    expect(dragged.quad[2]).toEqual([0.92, 0.91]);
    expect(dragged.quad[3]).toEqual(sampleQuad[3]);
    expect(isValidConvexQuad(dragged.quad)).toBe(true);

    const ended = reduceCornerAdjustState(dragged, { type: 'END_DRAG' });
    expect(ended.draggingCorner).toBeNull();

    // Magnifier placement stays inside stage bounds and flips below when dragging near top edge
    const bottomLoupe = computeMagnifierPlacement([0.85, 0.85], 340, 460, 112);
    expect(bottomLoupe.top).toBeLessThan(0.85 * 460 - 100);
    expect(bottomLoupe.left).toBeGreaterThanOrEqual(10);
    expect(bottomLoupe.left + 112).toBeLessThanOrEqual(330);

    const topLoupe = computeMagnifierPlacement([0.15, 0.08], 340, 460, 112);
    expect(topLoupe.top).toBeGreaterThan(0.08 * 460);
    expect(topLoupe.top + 112).toBeLessThanOrEqual(450);
  });

  it('strictly clamps out-of-bounds drags into [0, 1] and prevents self-intersecting bowtie inversions', () => {
    // 1) Out-of-bounds top-left drag (-0.4, -0.3) -> clamped strictly to [0, 0]
    const clampedTL = clampCornerDragPosition(sampleQuad, 0, -0.4, -0.3);
    expect(clampedTL[0][0]).toBe(0);
    expect(clampedTL[0][1]).toBe(0);
    expect(isValidConvexQuad(clampedTL)).toBe(true);

    // 2) Out-of-bounds bottom-right drag (1.45, 1.32) -> clamped strictly to [1, 1]
    const clampedBR = clampCornerDragPosition(sampleQuad, 2, 1.45, 1.32);
    expect(clampedBR[2][0]).toBe(1);
    expect(clampedBR[2][1]).toBe(1);
    expect(isValidConvexQuad(clampedBR)).toBe(true);

    // 3) Attempt to drag TL past BR to invert the quad into a bowtie
    const antiBowtie = clampCornerDragPosition(sampleQuad, 0, 0.95, 0.95);
    expect(isValidConvexQuad(antiBowtie)).toBe(true);
    expect(antiBowtie[0][0]).toBeLessThan(antiBowtie[1][0]);
    expect(antiBowtie[0][1]).toBeLessThan(antiBowtie[3][1]);

    // 4) Attempt to drag TR straight onto TL (collapse edge)
    const antiCollapse = clampCornerDragPosition(sampleQuad, 1, 0.15, 0.18);
    expect(isValidConvexQuad(antiCollapse)).toBe(true);
    expect(Math.hypot(antiCollapse[1][0] - antiCollapse[0][0], antiCollapse[1][1] - antiCollapse[0][1]))
      .toBeGreaterThanOrEqual(0.059);
  });

  it('auto-continues after 1.2s when quad_confidence >= 0.8 and immediately pauses when user touches screen', () => {
    vi.useFakeTimers();

    expect(AUTO_CONTINUE_CONFIDENCE_THRESHOLD).toBe(0.8);
    expect(AUTO_CONTINUE_DURATION_MS).toBe(1200);

    // High confidence (>= 0.8) enters counting mode
    const highState = createCornerAdjustState({
      detectedQuad: sampleQuad,
      quadConfidence: 0.92,
    });
    expect(highState.autoMode).toBe('counting');
    expect(highState.remainingMs).toBe(1200);

    // Scenario A: Untouched -> completes automatically at 1200ms
    let completedCount = 0;
    const ticks: number[] = [];
    const timerA = createAutoContinueTimer({
      durationMs: AUTO_CONTINUE_DURATION_MS,
      tickMs: 40,
      onTick: (rem) => ticks.push(rem),
      onComplete: () => {
        completedCount += 1;
      },
    });
    vi.advanceTimersByTime(1160);
    expect(completedCount).toBe(0);
    expect(timerA.isActive()).toBe(true);
    vi.advanceTimersByTime(40);
    expect(completedCount).toBe(1);
    expect(timerA.isActive()).toBe(false);
    expect(ticks[ticks.length - 1]).toBe(0);

    // Scenario B: User touches screen at 400ms -> countdown pauses and NEVER fires onComplete
    let interruptedComplete = 0;
    const timerB = createAutoContinueTimer({
      durationMs: AUTO_CONTINUE_DURATION_MS,
      tickMs: 40,
      onTick: () => {},
      onComplete: () => {
        interruptedComplete += 1;
      },
    });
    vi.advanceTimersByTime(400);
    expect(timerB.isActive()).toBe(true);

    // Simulate screen touch interruption in both reducer & timer
    timerB.pause();
    const pausedState = reduceCornerAdjustState(highState, { type: 'USER_TOUCH_INTERRUPT' });
    expect(pausedState.autoMode).toBe('paused_by_user');
    expect(pausedState.remainingMs).toBe(0);
    expect(timerB.isActive()).toBe(false);

    vi.advanceTimersByTime(5000);
    expect(interruptedComplete).toBe(0);
  });

  it('stops waiting on low confidence (< 0.8) and defaults missing quad to 3% inset full image', () => {
    expect(DEFAULT_INSET_MARGIN).toBe(0.03);
    const defaultQuad = buildInsetDefaultQuad();
    expect(defaultQuad).toEqual([
      [0.03, 0.03],
      [0.97, 0.03],
      [0.97, 0.97],
      [0.03, 0.97],
    ]);

    // Confidence 0.79 -> waits without auto-continue
    const lowConf = resolveInitialAdjustQuad({
      detectedQuad: sampleQuad,
      quadConfidence: 0.79,
    });
    expect(lowConf.shouldAutoContinue).toBe(false);
    expect(lowConf.hasDetectedQuad).toBe(true);
    expect(lowConf.quad).toEqual(sampleQuad);

    // Missing detected_quad -> 3% inset default quad & NEVER auto-continues even if confidence >= 0.8
    const missing = resolveInitialAdjustQuad({
      detectedQuad: null,
      quadConfidence: 0.95,
    });
    expect(missing.shouldAutoContinue).toBe(false);
    expect(missing.hasDetectedQuad).toBe(false);
    expect(missing.quad).toEqual(defaultQuad);

    // Re-entering via "调整四角" with disableAutoContinue=true -> never auto-continues
    const reedit = resolveInitialAdjustQuad({
      detectedQuad: sampleQuad,
      quadConfidence: 0.95,
      disableAutoContinue: true,
    });
    expect(reedit.shouldAutoContinue).toBe(false);
  });

  it('"整张图" button resets skewed quad to 3%-inset full image and cancels active countdown', () => {
    const counting = createCornerAdjustState({
      detectedQuad: sampleQuad,
      quadConfidence: 0.91,
    });
    expect(counting.autoMode).toBe('counting');

    const reset = reduceCornerAdjustState(counting, { type: 'RESET_FULL_IMAGE' });
    expect(reset.quad).toEqual([
      [0.03, 0.03],
      [0.97, 0.03],
      [0.97, 0.97],
      [0.03, 0.97],
    ]);
    expect(reset.autoMode).toBe('paused_by_user');
    expect(reset.remainingMs).toBe(0);
    expect(reset.usedFullImageReset).toBe(true);
  });

  it('renders high-confidence countdown, low-confidence wait, dragging loupe, >=44px handles, and Entry B button cleanly in SSR', () => {
    expect(CORNER_HANDLE_MIN_HIT_PX).toBeGreaterThanOrEqual(44);
    expect(CORNER_HANDLE_HIT_PX).toBeGreaterThanOrEqual(44);

    // 1) High-confidence auto-continue state
    const highHtml = renderToStaticMarkup(
      React.createElement(PageCornerAdjuster, {
        imageUrl: 'data:image/jpeg;base64,FULL_ORIG',
        detectedQuad: sampleQuad,
        quadConfidence: 0.92,
        onConfirm: () => {},
        onRetake: () => {},
      })
    );
    expect(highHtml).toContain('data-testid="page-corner-adjuster"');
    expect(highHtml).toContain('data-testid="corner-auto-continue-bar"');
    expect(highHtml).toContain('data-testid="corner-auto-progress-bar"');
    expect(highHtml).toContain('data-testid="corner-adjust-pause-btn"');
    expect(highHtml).toContain('data-testid="corner-handle-0"');
    expect(highHtml).toContain('data-testid="corner-handle-1"');
    expect(highHtml).toContain('data-testid="corner-handle-2"');
    expect(highHtml).toContain('data-testid="corner-handle-3"');
    expect(highHtml).toContain('min-width:44px;min-height:44px');
    expect(highHtml).toContain('重拍');
    expect(highHtml).toContain('整张图');
    expect(highHtml).toContain('确认裁剪');
    expect(highHtml).not.toContain('data-testid="corner-magnifier"');

    // 2) Low-confidence waiting state (no countdown bar)
    const lowHtml = renderToStaticMarkup(
      React.createElement(PageCornerAdjuster, {
        imageUrl: 'data:image/jpeg;base64,FULL_ORIG',
        detectedQuad: sampleQuad,
        quadConfidence: 0.58,
        onConfirm: () => {},
        onRetake: () => {},
      })
    );
    expect(lowHtml).not.toContain('data-testid="corner-auto-continue-bar"');
    expect(lowHtml).toContain('边缘置信度 58%');

    // 3) Active corner dragging state shows 2.5x magnifier loupe + crosshair + label
    const dragHtml = renderToStaticMarkup(
      React.createElement(PageCornerAdjuster, {
        imageUrl: 'data:image/jpeg;base64,FULL_ORIG',
        detectedQuad: sampleQuad,
        quadConfidence: 0.58,
        initialDraggingCorner: 2,
        onConfirm: () => {},
        onRetake: () => {},
      })
    );
    expect(dragHtml).toContain('data-testid="corner-magnifier"');
    expect(dragHtml).toContain('右下角 2.5×');
    expect(dragHtml).toContain('正在微调「右下角」');

    // 4) Entry B: PageProblemBoxOverlay renders "📐 调整四角" button when wired
    const overlayHtml = renderToStaticMarkup(
      React.createElement(PageProblemBoxOverlay, {
        imageUrl: 'data:image/jpeg;base64,WARPED',
        originalImageUrl: 'data:image/jpeg;base64,FULL_ORIG',
        rectification: { applied: true, method: 'client_corner_adjust' },
        problems: [
          { index: 1, label: '第1题', bbox: [0.05, 0.1, 0.95, 0.45], stem_preview: '看一看' },
          { index: 2, label: '第2题', bbox: [0.05, 0.5, 0.95, 0.9], stem_preview: '找规律' },
        ],
        visitedKeys: [],
        solvingIndex: null,
        onSelectProblem: () => {},
        onRetakeCamera: () => {},
        onPickAlbum: () => {},
        onAdjustCorners: () => {},
      })
    );
    expect(overlayHtml).toContain('data-testid="adjust-corners-btn"');
    expect(overlayHtml).toContain('📐 调整四角');
    expect(overlayHtml).toContain('data-testid="toggle-original-compare-btn"');
  });

  it('parses backend { detected_quad, quad_confidence } contract and falls back cleanly to local mock', async () => {
    expect(normalizeDetectedQuad([[0.1, 0.2], [0.9, 0.15], [0.95, 0.9], [0.05, 0.88]])).toEqual([
      [0.1, 0.2],
      [0.9, 0.15],
      [0.95, 0.9],
      [0.05, 0.88],
    ]);
    expect(normalizeDetectedQuad([[0.1, 0.2]])).toBeNull();
    expect(normalizeQuadConfidence(1.5)).toBe(1);
    expect(normalizeQuadConfidence(-0.2)).toBe(0);

    // Backend returns valid detected_quad + quad_confidence
    const backendRes = await detectDocumentQuadViaCloud({
      imageBase64: 'data:image/jpeg;base64,TEST',
      fetchImpl: (async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({
            detected_quad: [
              [0.12, 0.15],
              [0.86, 0.14],
              [0.88, 0.87],
              [0.11, 0.89],
            ],
            quad_confidence: 0.93,
          }),
        }) as unknown as Response) as typeof fetch,
    });
    expect(backendRes.source).toBe('backend');
    expect(backendRes.quad_confidence).toBe(0.93);
    expect(backendRes.detected_quad).toEqual([
      [0.12, 0.15],
      [0.86, 0.14],
      [0.88, 0.87],
      [0.11, 0.89],
    ]);

    // Backend 404 (not deployed yet) -> graceful local mock fallback (no quad, safe wait)
    const fallbackRes = await detectDocumentQuadViaCloud({
      imageBase64: 'data:image/jpeg;base64,TEST',
      fetchImpl: (async () => ({ ok: false, status: 404 }) as unknown as Response) as typeof fetch,
    });
    expect(fallbackRes.source).toBe('mock');
    expect(fallbackRes.detected_quad).toBeNull();
    expect(fallbackRes.quad_confidence).toBe(0);

    // Explicit local dev mock presets
    const mockHigh = buildMockDocumentQuadResult('high');
    expect(mockHigh.quad_confidence).toBeGreaterThanOrEqual(0.8);
    expect(mockHigh.detected_quad).not.toBeNull();
    const mockLow = buildMockDocumentQuadResult('low');
    expect(mockLow.quad_confidence).toBeLessThan(0.8);
    expect(mockLow.detected_quad).not.toBeNull();
  });

  it('P0 regression: disabling auto-continue (e.g. top-bar Retake opening camera) halts countdown and never restarts on return', () => {
    // High-confidence photo with disableAutoContinue=true (as passed when liveCameraOpen or after openLiveCameraScanner)
    const disabledState = createCornerAdjustState({
      detectedQuad: sampleQuad,
      quadConfidence: 0.96,
      disableAutoContinue: true,
    });
    expect(disabledState.autoMode).toBe('waiting_low_conf');
    expect(disabledState.remainingMs).toBe(0);

    // Pausing an active high-confidence countdown preserves current quad and sets remainingMs to 0
    const activeCounting = createCornerAdjustState({
      detectedQuad: sampleQuad,
      quadConfidence: 0.94,
    });
    expect(activeCounting.autoMode).toBe('counting');
    const pausedAfterRetake = reduceCornerAdjustState(activeCounting, {
      type: 'USER_TOUCH_INTERRUPT',
    });
    expect(pausedAfterRetake.autoMode).toBe('paused_by_user');
    expect(pausedAfterRetake.remainingMs).toBe(0);
    expect(pausedAfterRetake.quad).toEqual(sampleQuad);

    // SSR with disableAutoContinue=true + onCancel renders no countdown bar and keeps 返回 button clean
    const disabledHtml = renderToStaticMarkup(
      React.createElement(PageCornerAdjuster, {
        imageUrl: 'data:image/jpeg;base64,FULL_ORIG',
        detectedQuad: sampleQuad,
        quadConfidence: 0.96,
        disableAutoContinue: true,
        onConfirm: () => {},
        onRetake: () => {},
        onCancel: () => {},
      })
    );
    expect(disabledHtml).not.toContain('data-testid="corner-auto-continue-bar"');
    expect(disabledHtml).toContain('返回');
  });
});
