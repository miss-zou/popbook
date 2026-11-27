import { describe, expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  analyzeFrameStabilityAndSharpness,
  AUTO_SCAN_INTERVAL_MS,
  CAMERA_STARTUP_TIMEOUT_MS,
  captureVideoFrameDualRes,
  captureVideoFrameToJpeg,
  EDGE_PIXEL_RATIO_THRESHOLD,
  isMediaStreamVideoLive,
  LiveCameraAutoScanner,
  QUAD_STEADY_CORNER_DELTA,
  QUAD_TRACK_INTERVAL_MS,
  RECTIFY_POP_DURATION_MS,
  resolvePostCameraCloseDestination,
  SAMPLE_INTERVAL_MS,
  SHARP_GRADIENT_THRESHOLD,
  STEADY_TICKS_REQUIRED,
} from './LiveCameraAutoScanner';
import { GuardianPrivacyModal } from './FamilyTrialLoop';

/** Generates a synthetic sharp homework page frame (bright paper with dark printed text/diagram strokes) */
function makeSharpHomeworkLuma(width: number, height: number, jitter = 0): Uint8Array {
  const buf = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      // Paper background ~228, horizontal text lines & vertical character strokes ~36
      const isTextBand = y >= 14 && y < height - 14 && y % 8 < 3;
      const isStroke = isTextBand && x >= 12 && x < width - 12 && (x + y) % 5 < 2;
      const base = isStroke ? 36 : 228;
      const noisy = Math.min(255, Math.max(0, base + (((x * 7 + y * 13) % 3) - 1) * jitter));
      buf[y * width + x] = noisy;
    }
  }
  return buf;
}

/**
 * Simulates a real phone capture of sparse white homework paper (~90% clean white margin/paper
 * with 3 thin pencil/printed text lines & a sparse geometric triangle).
 */
function makeSparseWhitePaperHomeworkLuma(width: number, height: number, jitter = 0): Uint8Array {
  const buf = new Uint8Array(width * height).fill(232);
  // 3 sparse lines of small text strokes inside center 75%
  const lineYs = [32, 54, 78];
  for (const ly of lineYs) {
    for (let x = 18; x < width - 22; x += 1) {
      if (x % 3 !== 0) {
        buf[ly * width + x] = 108;
        buf[(ly + 1) * width + x] = 128;
      }
    }
  }
  // Small geometric line segment
  for (let i = 0; i < 24; i += 1) {
    const x = 30 + i;
    const y = 94 - Math.floor(i * 0.5);
    buf[y * width + x] = 96;
  }
  if (jitter > 0) {
    for (let i = 0; i < buf.length; i += 1) {
      buf[i] = Math.min(255, Math.max(0, buf[i] + ((i % 3) - 1) * jitter));
    }
  }
  return buf;
}

/** Simulates a severely out-of-focus / low-frequency blurred frame (smooth transitions, no crisp edges) */
function makeLowFreqBlurredLuma(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      // Smooth wide sinusoidal blobs (max adjacent diff ~4-6, zero crisp strokes >= 22)
      const wave = Math.sin(x * 0.14) * Math.cos(y * 0.12) * 26;
      buf[y * width + x] = Math.round(180 + wave);
    }
  }
  return buf;
}

/** Generates a shifted sharp homework frame to simulate camera shake / hand movement */
function makeShiftedHomeworkLuma(width: number, height: number, shiftX: number): Uint8Array {
  const src = makeSharpHomeworkLuma(width, height, 0);
  const shifted = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const sx = (x + shiftX + width) % width;
      shifted[y * width + x] = src[y * width + sx];
    }
  }
  return shifted;
}

describe('LiveCameraAutoScanner — 全屏实时取景自动稳帧扫题引擎与回归单测', () => {
  const W = 96;
  const H = 128;

  it('rejects first frame when prevLuma is null even if sharp and properly exposed', () => {
    const sharpFrame = makeSharpHomeworkLuma(W, H, 0);
    const metrics = analyzeFrameStabilityAndSharpness(null, sharpFrame, W, H);
    expect(metrics.isSharp).toBe(true);
    expect(metrics.isBrightnessOk).toBe(true);
    expect(metrics.isSteady).toBe(false);
    expect(metrics.isReady).toBe(false);
  });

  it('rejects shaky motion frames with large frame-to-frame luma diff', () => {
    const prev = makeSharpHomeworkLuma(W, H, 0);
    const curr = makeShiftedHomeworkLuma(W, H, 2);
    const metrics = analyzeFrameStabilityAndSharpness(prev, curr, W, H);
    expect(metrics.motionDiff).toBeGreaterThanOrEqual(9.5);
    expect(metrics.isSteady).toBe(false);
    expect(metrics.isReady).toBe(false);
  });

  it('rejects dark covered lens (<35) and overexposed glare (>248)', () => {
    const darkPrev = new Uint8Array(W * H).fill(18);
    const darkCurr = new Uint8Array(W * H).fill(19);
    const darkMetrics = analyzeFrameStabilityAndSharpness(darkPrev, darkCurr, W, H);
    expect(darkMetrics.brightness).toBeLessThan(35);
    expect(darkMetrics.isBrightnessOk).toBe(false);
    expect(darkMetrics.isReady).toBe(false);

    const glarePrev = new Uint8Array(W * H).fill(252);
    const glareCurr = new Uint8Array(W * H).fill(252);
    const glareMetrics = analyzeFrameStabilityAndSharpness(glarePrev, glareCurr, W, H);
    expect(glareMetrics.brightness).toBeGreaterThan(248);
    expect(glareMetrics.isBrightnessOk).toBe(false);
    expect(glareMetrics.isReady).toBe(false);
  });

  it('rejects blank desk and low-frequency blurry frames while approving real sparse white-paper homework pages', () => {
    // 1) Blank desk with gentle lighting gradient
    const blankPrev = new Uint8Array(W * H);
    const blankCurr = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const v = 195 + Math.floor((x / W) * 18);
        blankPrev[y * W + x] = v;
        blankCurr[y * W + x] = v;
      }
    }
    const blankMetrics = analyzeFrameStabilityAndSharpness(blankPrev, blankCurr, W, H);
    expect(blankMetrics.isSteady).toBe(true);
    expect(blankMetrics.isBrightnessOk).toBe(true);
    expect(blankMetrics.sharpness).toBeLessThan(2.0);
    expect(blankMetrics.edgePixelRatio).toBe(0);
    expect(blankMetrics.isSharp).toBe(false);
    expect(blankMetrics.isReady).toBe(false);

    // 2) Severely out-of-focus / low-frequency blur (smooth blobs, zero crisp ink edges >= 22)
    const blurPrev = makeLowFreqBlurredLuma(W, H);
    const blurCurr = makeLowFreqBlurredLuma(W, H);
    const blurMetrics = analyzeFrameStabilityAndSharpness(blurPrev, blurCurr, W, H);
    expect(blurMetrics.isSteady).toBe(true);
    expect(blurMetrics.edgePixelRatio).toBeLessThan(EDGE_PIXEL_RATIO_THRESHOLD);
    expect(blurMetrics.isSharp).toBe(false);
    expect(blurMetrics.isReady).toBe(false);

    // 3) Real-device sparse white-paper homework page (generous white margins + thin pencil/geometry lines)
    const sparsePrev = makeSparseWhitePaperHomeworkLuma(W, H, 1);
    const sparseCurr = makeSparseWhitePaperHomeworkLuma(W, H, 1);
    const sparseMetrics = analyzeFrameStabilityAndSharpness(sparsePrev, sparseCurr, W, H);
    expect(sparseMetrics.sharpness).toBeGreaterThanOrEqual(SHARP_GRADIENT_THRESHOLD);
    expect(sparseMetrics.edgePixelRatio).toBeGreaterThanOrEqual(EDGE_PIXEL_RATIO_THRESHOLD);
    expect(sparseMetrics.isSteady).toBe(true);
    expect(sparseMetrics.isSharp).toBe(true);
    expect(sparseMetrics.isBrightnessOk).toBe(true);
    expect(sparseMetrics.isReady).toBe(true);
  });

  it('approves steady dense printed homework page and guards unready video / ended media tracks', () => {
    const prev = makeSharpHomeworkLuma(W, H, 1);
    const curr = makeSharpHomeworkLuma(W, H, 2);
    const metrics = analyzeFrameStabilityAndSharpness(prev, curr, W, H);
    expect(metrics.motionDiff).toBeLessThan(9.5);
    expect(metrics.sharpness).toBeGreaterThanOrEqual(SHARP_GRADIENT_THRESHOLD);
    expect(metrics.isReady).toBe(true);

    // Degenerate buffer guard
    expect(analyzeFrameStabilityAndSharpness(null, new Uint8Array(0), 0, 0).isReady).toBe(false);

    // CRITICAL Fix #2: captureVideoFrameToJpeg MUST reject readyState < 2 even if videoWidth/videoHeight are populated
    expect(
      captureVideoFrameToJpeg({
        readyState: 1,
        videoWidth: 1920,
        videoHeight: 1080,
      } as HTMLVideoElement)
    ).toBeNull();
    expect(
      captureVideoFrameToJpeg({
        readyState: 2,
        videoWidth: 0,
        videoHeight: 0,
      } as HTMLVideoElement)
    ).toBeNull();

    // CRITICAL Fix #2: stream track liveness check rejects null, empty, and ended tracks
    expect(isMediaStreamVideoLive(null)).toBe(false);
    expect(isMediaStreamVideoLive({ getVideoTracks: () => [] })).toBe(false);
    expect(
      isMediaStreamVideoLive({
        getVideoTracks: () => [{ readyState: 'ended' } as MediaStreamTrack],
      })
    ).toBe(false);
    expect(
      isMediaStreamVideoLive({
        getVideoTracks: () => [{ readyState: 'live' } as MediaStreamTrack],
      })
    ).toBe(true);

    // Fast-lock cadence (3 * 120ms = 360ms) + 70ms live quad tracker + 280ms pop-out + 7000ms startup watchdog
    expect(STEADY_TICKS_REQUIRED).toBe(3);
    expect(SAMPLE_INTERVAL_MS).toBe(120);
    expect(AUTO_SCAN_INTERVAL_MS).toBe(120);
    expect(QUAD_TRACK_INTERVAL_MS).toBe(70);
    expect(QUAD_STEADY_CORNER_DELTA).toBe(0.026);
    expect(RECTIFY_POP_DURATION_MS).toBe(280);
    expect(SHARP_GRADIENT_THRESHOLD).toBe(4.5);
    expect(EDGE_PIXEL_RATIO_THRESHOLD).toBe(0.035);
    expect(CAMERA_STARTUP_TIMEOUT_MS).toBe(7000);
  });

  it('captureVideoFrameDualRes outputs 1280px@0.86 display JPEG and 1280px@0.78 detect JPEG while guarding unready video', () => {
    expect(
      captureVideoFrameDualRes({
        readyState: 1,
        videoWidth: 1920,
        videoHeight: 1080,
      } as HTMLVideoElement)
    ).toBeNull();
    expect(
      captureVideoFrameDualRes({
        readyState: 2,
        videoWidth: 0,
        videoHeight: 1080,
      } as HTMLVideoElement)
    ).toBeNull();

    const capturedCanvases: Array<{
      width: number;
      height: number;
      mime?: string;
      quality?: number;
      drawnArgs?: unknown[];
    }> = [];
    const originalDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = {
      createElement: (tag: string) => {
        if (tag !== 'canvas') throw new Error(`Unexpected tag: ${tag}`);
        const record: {
          width: number;
          height: number;
          mime?: string;
          quality?: number;
          drawnArgs?: unknown[];
        } = { width: 0, height: 0 };
        capturedCanvases.push(record);
        return {
          get width() {
            return record.width;
          },
          set width(v: number) {
            record.width = v;
          },
          get height() {
            return record.height;
          },
          set height(v: number) {
            record.height = v;
          },
          getContext: () => ({
            fillStyle: '',
            fillRect: () => {},
            drawImage: (...args: unknown[]) => {
              record.drawnArgs = args;
            },
          }),
          toDataURL: (mime: string, quality?: number) => {
            record.mime = mime;
            record.quality = quality;
            return `data:${mime};base64,MOCK_${record.width}x${record.height}_Q${quality}`;
          },
        };
      },
    };

    try {
      const dual = captureVideoFrameDualRes({
        readyState: 2,
        videoWidth: 1920,
        videoHeight: 1080,
      } as HTMLVideoElement);

      expect(dual).not.toBeNull();
      expect(dual!.width).toBe(1280);
      expect(dual!.height).toBe(720);
      expect(dual!.detectWidth).toBe(1280);
      expect(dual!.detectHeight).toBe(720);
      expect(dual!.dataUrl).toBe('data:image/jpeg;base64,MOCK_1280x720_Q0.86');
      expect(dual!.detectDataUrl).toBe('data:image/jpeg;base64,MOCK_1280x720_Q0.78');
      expect(dual!.originalDataUrl).toBe(dual!.dataUrl);
      expect(dual!.clientRectified).toBe(false);
      expect(capturedCanvases).toHaveLength(2);
      expect(capturedCanvases[0].quality).toBe(0.86);
      expect(capturedCanvases[1].quality).toBe(0.78);
    } finally {
      if (originalDoc === undefined) {
        delete (globalThis as { document?: unknown }).document;
      } else {
        (globalThis as { document?: unknown }).document = originalDoc;
      }
    }
  });

  it('CRITICAL Fix #1: resolvePostCameraCloseDestination never exposes an orphaned matching spinner on close or cancelled album', () => {
    // Closing camera while scan_modal is in orphaned matching (e.g. NON_MATH retry or retake-during-matching) with no boxes -> Home
    expect(
      resolvePostCameraCloseDestination({
        view: 'scan_modal',
        scanStage: 'matching',
        hasPageBoxes: false,
      })
    ).toEqual({ nextView: 'home', nextScanStage: 'pick' });

    // Closing camera after aborting an incomplete streaming page_boxes session (no finalized boxes) -> Home
    expect(
      resolvePostCameraCloseDestination({
        view: 'scan_modal',
        scanStage: 'page_boxes',
        hasPageBoxes: false,
      })
    ).toEqual({ nextView: 'home', nextScanStage: 'pick' });

    // Closing camera while matching has an existing pageBoxesState -> restore page_boxes
    expect(
      resolvePostCameraCloseDestination({
        view: 'scan_modal',
        scanStage: 'matching',
        hasPageBoxes: true,
      })
    ).toEqual({ nextView: 'scan_modal', nextScanStage: 'page_boxes' });

    // Non-matching views remain untouched
    expect(
      resolvePostCameraCloseDestination({
        view: 'scan_modal',
        scanStage: 'page_boxes',
        hasPageBoxes: true,
      })
    ).toEqual({ nextView: 'scan_modal', nextScanStage: 'page_boxes' });
    expect(
      resolvePostCameraCloseDestination({
        view: 'home',
        scanStage: 'pick',
        hasPageBoxes: false,
      })
    ).toEqual({ nextView: 'home', nextScanStage: 'pick' });
  });

  it('renders fullscreen viewfinder, retry notices, error/reconnect fallback card, and keeps GuardianPrivacyModal stacked above viewfinder', () => {
    const closedHtml = renderToStaticMarkup(
      React.createElement(LiveCameraAutoScanner, {
        open: false,
        onAutoCaptured: () => {},
        onPickAlbum: () => {},
        onFallbackSystemCamera: () => {},
        onClose: () => {},
      })
    );
    expect(closedHtml).toBe('');

    const liveHtml = renderToStaticMarkup(
      React.createElement(LiveCameraAutoScanner, {
        open: true,
        onAutoCaptured: () => {},
        onPickAlbum: () => {},
        onFallbackSystemCamera: () => {},
        onClose: () => {},
      })
    );
    expect(liveHtml).toContain('请将镜头对准整页作业，保持稳定即自动扫描');
    expect(liveHtml).toContain('免按快门 · 免点确认');
    expect(liveHtml).toContain('斜拍也能自动裁剪拉直');
    expect(liveHtml).toContain('playsInline');
    expect(liveHtml).toContain('data-testid="live-doc-quad-canvas"');
    expect(liveHtml).toContain('data-testid="live-camera-shutter-btn"');
    expect(liveHtml).toContain('pb-scan-laser');
    expect(liveHtml).toContain('z-index:960');
    expect(liveHtml).toContain('🖼️ 相册');
    expect(liveHtml).toContain('⚡ 立即扫描');
    expect(liveHtml).toContain('✕ 关闭');

    // Instant rectified pop-out animation state renders `.pb-rectify-pop` + sheen overlay
    const popHtml = renderToStaticMarkup(
      React.createElement(LiveCameraAutoScanner, {
        open: true,
        initialCameraState: 'captured',
        initialRectifiedPreviewUrl: 'data:image/jpeg;base64,RECTIFIED_POP',
        onAutoCaptured: () => {},
        onPickAlbum: () => {},
        onFallbackSystemCamera: () => {},
        onClose: () => {},
      })
    );
    expect(popHtml).toContain('data-testid="live-rectify-pop-preview"');
    expect(popHtml).toContain('pb-rectify-pop');
    expect(popHtml).toContain('pb-rectify-sheen');
    expect(popHtml).toContain('data:image/jpeg;base64,RECTIFIED_POP');

    const retryHtml = renderToStaticMarkup(
      React.createElement(LiveCameraAutoScanner, {
        open: true,
        retryNotice: '未识别到作业题，请把镜头对准题目，自动重扫中…',
        autoRetryCount: 1,
        maxAutoRetries: 3,
        onAutoCaptured: () => {},
        onPickAlbum: () => {},
        onFallbackSystemCamera: () => {},
        onClose: () => {},
      })
    );
    expect(retryHtml).toContain('未识别到作业题，请把镜头对准题目，自动重扫中…');

    const maxRetryHtml = renderToStaticMarkup(
      React.createElement(LiveCameraAutoScanner, {
        open: true,
        autoRetryCount: 3,
        maxAutoRetries: 3,
        onAutoCaptured: () => {},
        onPickAlbum: () => {},
        onFallbackSystemCamera: () => {},
        onClose: () => {},
      })
    );
    expect(maxRetryHtml).toContain('已自动重试多次');
    expect(maxRetryHtml).toContain('⚡ 立即扫描');

    const errorHtml = renderToStaticMarkup(
      React.createElement(LiveCameraAutoScanner, {
        open: true,
        initialCameraState: 'error',
        onAutoCaptured: () => {},
        onPickAlbum: () => {},
        onFallbackSystemCamera: () => {},
        onClose: () => {},
      })
    );
    expect(errorHtml).toContain('live-camera-fallback-card');
    expect(errorHtml).toContain('🔄 重新打开取景');
    expect(errorHtml).toContain('📷 使用系统相机拍照');
    expect(errorHtml).toContain('🖼️ 从相册选图');

    // Fix #5: GuardianPrivacyModal stacks above LiveCameraAutoScanner (980 > 960)
    const privacyHtml = renderToStaticMarkup(
      React.createElement(GuardianPrivacyModal, {
        open: true,
        acknowledged: false,
        onAcknowledge: () => {},
        onClose: () => {},
      })
    );
    expect(privacyHtml).toContain('z-index:980');
  });
});
