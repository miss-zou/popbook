import React, { useEffect, useRef, useState } from 'react';
import {
  detectDocumentQuadFromRgba,
  mapVideoNormalizedPointToCoverViewport,
  Quad4,
  smoothQuadEma,
} from '../core/liveDocQuadTracker';

/* ============================================================================
 * 1. Pure Stability, Sharpness & Frame-Capture Helpers (Unit-Tested)
 * ============================================================================ */

export const STEADY_MOTION_THRESHOLD = 9.5;
export const SHARP_GRADIENT_THRESHOLD = 4.5;
export const EDGE_PIXEL_GRADIENT_MIN = 22;
export const EDGE_PIXEL_RATIO_THRESHOLD = 0.035;
export const BRIGHTNESS_MIN = 35;
export const BRIGHTNESS_MAX = 248;
export const SAMPLE_INTERVAL_MS = 120;
export const AUTO_SCAN_INTERVAL_MS = SAMPLE_INTERVAL_MS;
export const STEADY_TICKS_REQUIRED = 3;
export const QUAD_TRACK_INTERVAL_MS = 70;
export const QUAD_STEADY_CORNER_DELTA = 0.026;
export const QUAD_MISS_GRACE_FRAMES = 3;
export const RECTIFY_POP_DURATION_MS = 280;
export const RETRY_COOLDOWN_MS = 1600;
export const CAMERA_STARTUP_TIMEOUT_MS = 7000;

export interface FrameQualityMetrics {
  motionDiff: number;
  sharpness: number;
  edgePixelRatio: number;
  brightness: number;
  isSteady: boolean;
  isSharp: boolean;
  isBrightnessOk: boolean;
  isReady: boolean;
}

export interface AutoCapturedFrame {
  dataUrl: string;
  /** Lightweight <=1280px@0.78 JPEG (~110-150KB) dedicated to /detect-page upload + server inner-page auto-crop */
  detectDataUrl?: string;
  /** Full uncropped original camera frame (<=1280px@0.78) preserved for side-by-side "对比原图" comparison */
  originalDataUrl?: string;
  /** True when browser already perspective-warped & cropped the page using the live quad tracker */
  clientRectified?: boolean;
  /** Normalized [TL, TR, BR, BL] corners tracked on the live camera feed */
  detectedQuad?: [number, number][] | null;
  width: number;
  height: number;
}

export interface DualResCapturedFrame extends AutoCapturedFrame {
  detectDataUrl: string;
  detectWidth: number;
  detectHeight: number;
}

/**
 * Pure stream video-track liveness guard (protects iOS Safari / WeChat WebView
 * when the OS preempts the camera track mid-session).
 */
export function isMediaStreamVideoLive(
  stream: Pick<MediaStream, 'getVideoTracks'> | null | undefined
): boolean {
  if (!stream) return false;
  const tracks = stream.getVideoTracks();
  if (!tracks || tracks.length === 0) return false;
  return tracks.every((t) => t.readyState === 'live');
}

export interface PostCameraCloseContext {
  view: 'home' | 'library' | 'scan_modal' | 'player';
  scanStage: 'pick' | 'corner_adjust' | 'crop' | 'matching' | 'page_boxes' | 'confirm' | 'out_of_scope';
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

/**
 * Pure frame stability & sharpness evaluator for hands-free auto-capture.
 * Calibrated for real mobile photos of white homework paper with generous margins:
 * - motionDiff: mean absolute luma diff vs previous frame (< 9.5 means hand is steady)
 * - sharpness: mean horizontal + vertical first-order gradient magnitude across center 75% (>= 4.5)
 * - edgePixelRatio: fraction of center 75% pixels with crisp ink/stroke edge gradient >= 22 (>= 0.035)
 *   Dual sharpness gate ensures sparse pencil/geometry white-paper pages pass smoothly while
 *   blank smooth desks (< 2.0) and severely out-of-focus blurry frames are reliably rejected.
 * - brightness: mean luma in [35, 248] (rejects covered lens / overexposed glare)
 * - isReady: true ONLY when prevLuma !== null && isSteady && isSharp && isBrightnessOk
 */
export function analyzeFrameStabilityAndSharpness(
  prevLuma: Uint8Array | null,
  currLuma: Uint8Array,
  width: number,
  height: number
): FrameQualityMetrics {
  const safeW = Math.floor(width);
  const safeH = Math.floor(height);
  const total = safeW * safeH;

  if (safeW < 2 || safeH < 2 || currLuma.length < total) {
    return {
      motionDiff: 255,
      sharpness: 0,
      edgePixelRatio: 0,
      brightness: 0,
      isSteady: false,
      isSharp: false,
      isBrightnessOk: false,
      isReady: false,
    };
  }

  let lumaSum = 0;
  let diffSum = 0;
  const hasPrev = prevLuma !== null && prevLuma.length >= total;

  for (let i = 0; i < total; i += 1) {
    const curr = currLuma[i];
    lumaSum += curr;
    if (hasPrev) {
      diffSum += Math.abs(curr - prevLuma[i]);
    }
  }

  const brightness = lumaSum / total;
  const motionDiff = hasPrev ? diffSum / total : 255;

  // Center 75% region (12.5% margin on each edge) to focus on the actual homework page
  const xStart = Math.max(0, Math.floor(safeW * 0.125));
  const xEnd = Math.min(safeW - 1, Math.max(xStart + 1, Math.ceil(safeW * 0.875) - 1));
  const yStart = Math.max(0, Math.floor(safeH * 0.125));
  const yEnd = Math.min(safeH - 1, Math.max(yStart + 1, Math.ceil(safeH * 0.875) - 1));

  let gradSum = 0;
  let gradCount = 0;
  let edgePixelCount = 0;
  for (let y = yStart; y < yEnd; y += 1) {
    const rowOffset = y * safeW;
    for (let x = xStart; x < xEnd; x += 1) {
      const idx = rowOffset + x;
      const c = currLuma[idx];
      const gx = Math.abs(currLuma[idx + 1] - c);
      const gy = Math.abs(currLuma[idx + safeW] - c);
      const g = gx + gy;
      gradSum += g;
      if (g >= EDGE_PIXEL_GRADIENT_MIN) {
        edgePixelCount += 1;
      }
      gradCount += 1;
    }
  }

  const sharpness = gradCount > 0 ? gradSum / gradCount : 0;
  const edgePixelRatio = gradCount > 0 ? edgePixelCount / gradCount : 0;
  const isSteady = hasPrev && motionDiff < STEADY_MOTION_THRESHOLD;
  const isSharp =
    sharpness >= SHARP_GRADIENT_THRESHOLD && edgePixelRatio >= EDGE_PIXEL_RATIO_THRESHOLD;
  const isBrightnessOk = brightness >= BRIGHTNESS_MIN && brightness <= BRIGHTNESS_MAX;
  const isReady = hasPrev && isSteady && isSharp && isBrightnessOk;

  return {
    motionDiff: Number(motionDiff.toFixed(2)),
    sharpness: Number(sharpness.toFixed(2)),
    edgePixelRatio: Number(edgePixelRatio.toFixed(4)),
    brightness: Number(brightness.toFixed(2)),
    isSteady,
    isSharp,
    isBrightnessOk,
    isReady,
  };
}

/**
 * Captures the current live WebRTC <video> frame at its exact native aspect ratio
 * (videoWidth x videoHeight), scaling down proportionally so the long edge <= maxLongEdge.
 * Strictly requires video.readyState >= 2 (HAVE_CURRENT_DATA) so unrendered first frames
 * never export blank white JPEGs. Zero aspect distortion and zero EXIF rotation drift.
 */
export function captureVideoFrameToJpeg(
  video: HTMLVideoElement,
  maxLongEdge = 1280,
  quality = 0.86
): AutoCapturedFrame | null {
  if (!video) return null;
  if (typeof video.readyState === 'number' && video.readyState < 2) return null;
  const srcW = Math.floor(video.videoWidth || 0);
  const srcH = Math.floor(video.videoHeight || 0);
  if (srcW <= 0 || srcH <= 0) return null;

  const longEdge = Math.max(srcW, srcH);
  const safeMaxEdge = Math.max(64, Math.floor(maxLongEdge));
  const scale = longEdge > safeMaxEdge ? safeMaxEdge / longEdge : 1;
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));

  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(video, 0, 0, srcW, srcH, 0, 0, width, height);

  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  return { dataUrl, width, height };
}

/**
 * Dual-resolution capture from live WebRTC <video> in one go:
 * - dataUrl: <=1280px (quality 0.86) kept locally for crisp full-page display & high-res unbanked box cropping
 * - detectDataUrl: <=1280px (quality 0.78, ~110-150KB) dedicated to /api/v1/scan/detect-page so even wide-angle
 *   captures where the textbook page occupies only ~35% width retain 450px+ crisp text for local RapidOCR
 */
export function captureVideoFrameDualRes(
  video: HTMLVideoElement,
  detectMaxSide = 1280,
  detectQuality = 0.78
): DualResCapturedFrame | null {
  const displayFrame = captureVideoFrameToJpeg(video, 1280, 0.86);
  if (!displayFrame) return null;
  const detectFrame = captureVideoFrameToJpeg(video, detectMaxSide, detectQuality);
  return {
    dataUrl: displayFrame.dataUrl,
    detectDataUrl: detectFrame ? detectFrame.dataUrl : displayFrame.dataUrl,
    originalDataUrl: displayFrame.dataUrl,
    clientRectified: false,
    width: displayFrame.width,
    height: displayFrame.height,
    detectWidth: detectFrame ? detectFrame.width : displayFrame.width,
    detectHeight: detectFrame ? detectFrame.height : displayFrame.height,
  };
}

function extractVideoLuma(
  video: HTMLVideoElement,
  scratchCanvas: HTMLCanvasElement
): { luma: Uint8Array; width: number; height: number } | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (vw <= 0 || vh <= 0) return null;

  // Match camera orientation at ~96x128 resolution (~12k pixels -> <0.5ms per tick)
  const sampleW = vw >= vh ? 128 : 96;
  const sampleH = vw >= vh ? 96 : 128;
  if (scratchCanvas.width !== sampleW) scratchCanvas.width = sampleW;
  if (scratchCanvas.height !== sampleH) scratchCanvas.height = sampleH;

  const ctx = scratchCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(video, 0, 0, vw, vh, 0, 0, sampleW, sampleH);
  const rgba = ctx.getImageData(0, 0, sampleW, sampleH).data;
  const total = sampleW * sampleH;
  const luma = new Uint8Array(total);
  for (let i = 0, p = 0; i < total; i += 1, p += 4) {
    luma[i] = (77 * rgba[p] + 150 * rgba[p + 1] + 29 * rgba[p + 2]) >> 8;
  }
  return { luma, width: sampleW, height: sampleH };
}

function extractVideoRgbaForQuad(
  video: HTMLVideoElement,
  scratchCanvas: HTMLCanvasElement
): { rgba: Uint8ClampedArray; width: number; height: number } | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (vw <= 0 || vh <= 0) return null;

  // Compact ~144x192 sample matches orientation & keeps quad tracking < 5ms/frame
  const sampleW = vw >= vh ? 192 : 144;
  const sampleH = vw >= vh ? 144 : 192;
  if (scratchCanvas.width !== sampleW) scratchCanvas.width = sampleW;
  if (scratchCanvas.height !== sampleH) scratchCanvas.height = sampleH;

  const ctx = scratchCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(video, 0, 0, vw, vh, 0, 0, sampleW, sampleH);
  const rgba = ctx.getImageData(0, 0, sampleW, sampleH).data;
  return { rgba, width: sampleW, height: sampleH };
}

function renderLiveQuadOverlay(
  canvas: HTMLCanvasElement | null,
  video: HTMLVideoElement | null,
  quad: Quad4 | null,
  isLocking: boolean
): void {
  if (!canvas) return;
  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
  const viewW = canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 0);
  const viewH = canvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 0);
  if (viewW <= 0 || viewH <= 0) return;

  const targetW = Math.round(viewW * dpr);
  const targetH = Math.round(viewH * dpr);
  if (canvas.width !== targetW) canvas.width = targetW;
  if (canvas.height !== targetH) canvas.height = targetH;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, viewW, viewH);

  if (!quad || !video || video.videoWidth <= 0 || video.videoHeight <= 0) return;

  const pts = quad.map((pt) =>
    mapVideoNormalizedPointToCoverViewport(pt, video.videoWidth, video.videoHeight, viewW, viewH)
  );

  // 1) Translucent emerald fill (brightens slightly during auto-lock countdown)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  ctx.lineTo(pts[1][0], pts[1][1]);
  ctx.lineTo(pts[2][0], pts[2][1]);
  ctx.lineTo(pts[3][0], pts[3][1]);
  ctx.closePath();
  ctx.fillStyle = isLocking ? 'rgba(16, 185, 129, 0.26)' : 'rgba(16, 185, 129, 0.20)';
  ctx.fill();

  // 2) Crisp glowing emerald perimeter
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = isLocking ? '#34d399' : '#10b981';
  ctx.shadowColor = 'rgba(16, 185, 129, 0.85)';
  ctx.shadowBlur = 10;
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();

  // 3) 4 glowing emerald corner anchors with crisp white stroke
  ctx.save();
  for (let i = 0; i < 4; i += 1) {
    const [cx, cy] = pts[i];
    ctx.beginPath();
    ctx.arc(cx, cy, 6, 0, Math.PI * 2);
    ctx.fillStyle = isLocking ? '#34d399' : '#10b981';
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }
  ctx.restore();
}

/* ============================================================================
 * 2. Fullscreen WebRTC Hands-Free Auto-Scanning Viewfinder Component
 * ============================================================================ */

export type LiveCameraViewState = 'starting' | 'live' | 'locking' | 'captured' | 'denied' | 'unsupported' | 'error';

export interface LiveCameraAutoScannerProps {
  open: boolean;
  /** Gentle notice shown when the previous auto-captured frame had no math problems */
  retryNotice?: string | null;
  /** Number of consecutive auto-retries already consumed for the current session */
  autoRetryCount?: number;
  /** Maximum automatic retries before pausing auto-trigger (manual tap always works) */
  maxAutoRetries?: number;
  /** Optional initial UI state override (helpful for deterministic SSR/unit tests) */
  initialCameraState?: LiveCameraViewState;
  /** Optional initial rectified pop-out preview URL (for deterministic SSR/unit tests) */
  initialRectifiedPreviewUrl?: string | null;
  onAutoCaptured: (frame: AutoCapturedFrame) => void;
  onPickAlbum: () => void;
  onFallbackSystemCamera: () => void;
  onClose: () => void;
}

const DEFAULT_HINT = '请将镜头对准整页作业，保持稳定即自动扫描';

export const LiveCameraAutoScanner: React.FC<LiveCameraAutoScannerProps> = ({
  open,
  retryNotice = null,
  autoRetryCount = 0,
  maxAutoRetries = 3,
  initialCameraState = 'starting',
  initialRectifiedPreviewUrl = null,
  onAutoCaptured,
  onPickAlbum,
  onFallbackSystemCamera,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const quadIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const popTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const trackCleanupsRef = useRef<Array<() => void>>([]);
  const sampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const quadSampleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevLumaRef = useRef<Uint8Array | null>(null);
  const smoothedQuadRef = useRef<Quad4 | null>(null);
  const quadMissCountRef = useRef<number>(0);
  const steadyTicksRef = useRef<number>(0);
  const capturedRef = useRef<boolean>(false);
  const cooldownUntilRef = useRef<number>(0);
  const isLockingRef = useRef<boolean>(false);

  // Keep latest callbacks in refs so parent re-renders never restart getUserMedia
  const onAutoCapturedRef = useRef(onAutoCaptured);
  const onCloseRef = useRef(onClose);
  onAutoCapturedRef.current = onAutoCaptured;
  onCloseRef.current = onClose;

  const retryLimitReached = autoRetryCount >= maxAutoRetries;

  const [cameraState, setCameraState] = useState<LiveCameraViewState>(initialCameraState);
  const [steadyTicks, setSteadyTicks] = useState<number>(0);
  const [hasLiveQuad, setHasLiveQuad] = useState<boolean>(false);
  const [statusHint, setStatusHint] = useState<string>(() =>
    retryLimitReached
      ? '已自动重试多次，请对准作业后轻点下方「⚡ 立即扫描」'
      : retryNotice || DEFAULT_HINT
  );
  const [errorDetail, setErrorDetail] = useState<string>('');
  const [frozenPreviewUrl, setFrozenPreviewUrl] = useState<string | null>(null);
  const [rectifiedPopUrl, setRectifiedPopUrl] = useState<string | null>(initialRectifiedPreviewUrl);
  const [restartNonce, setRestartNonce] = useState<number>(0);

  const stopCameraResources = (options?: { keepPopTimer?: boolean }) => {
    if (startupTimerRef.current !== null) {
      clearTimeout(startupTimerRef.current);
      startupTimerRef.current = null;
    }
    if (!options?.keepPopTimer && popTimerRef.current !== null) {
      clearTimeout(popTimerRef.current);
      popTimerRef.current = null;
    }
    if (intervalRef.current !== null) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (quadIntervalRef.current !== null) {
      clearInterval(quadIntervalRef.current);
      quadIntervalRef.current = null;
    }
    // Detach track ended listeners BEFORE stopping tracks so intentional teardown never triggers error card
    if (trackCleanupsRef.current.length > 0) {
      trackCleanupsRef.current.forEach((detach) => {
        try {
          detach();
        } catch {
          // Ignore detach errors
        }
      });
      trackCleanupsRef.current = [];
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors during teardown
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.pause();
      } catch {
        // Ignore pause errors
      }
      videoRef.current.srcObject = null;
    }
    renderLiveQuadOverlay(overlayCanvasRef.current, null, null, false);
    prevLumaRef.current = null;
    smoothedQuadRef.current = null;
    quadMissCountRef.current = 0;
    steadyTicksRef.current = 0;
    isLockingRef.current = false;
  };

  /**
   * Shared capture pipeline (triggered by bottom circular shutter tap OR hands-free steady lock).
   * ALWAYS outputs the 100% uncropped full-frame 1280px original photo (`clientRectified: false`)
   * — NEVER crops using the live heuristic green quad — so the post-capture PageCornerAdjuster
   * receives the complete uncropped photo and never loses shadowed bottom problems!
   */
  const finalizeCaptureFromVideo = (v: HTMLVideoElement, source: 'auto' | 'manual'): boolean => {
    const activeQuad = smoothedQuadRef.current;
    const baseFrame = captureVideoFrameDualRes(v);
    if (!baseFrame) return false;

    const fullFrame: AutoCapturedFrame = {
      ...baseFrame,
      originalDataUrl: baseFrame.dataUrl,
      clientRectified: false,
      detectedQuad: activeQuad
        ? activeQuad.map(([x, y]) => [Number(x.toFixed(4)), Number(y.toFixed(4))])
        : null,
    };

    capturedRef.current = true;
    setFrozenPreviewUrl(fullFrame.dataUrl);
    setRectifiedPopUrl(null);
    setCameraState('captured');
    setStatusHint(
      source === 'auto'
        ? '✅ 已自动捕获完整作业原图，正在确认四角…'
        : '✅ 已捕获完整作业原图，正在确认四角…'
    );
    stopCameraResources();
    onAutoCapturedRef.current(fullFrame);
    return true;
  };

  useEffect(() => {
    if (!open) {
      stopCameraResources();
      return;
    }

    let cancelled = false;
    capturedRef.current = false;
    prevLumaRef.current = null;
    smoothedQuadRef.current = null;
    quadMissCountRef.current = 0;
    steadyTicksRef.current = 0;
    isLockingRef.current = false;
    setSteadyTicks(0);
    setHasLiveQuad(false);
    setFrozenPreviewUrl(null);
    setRectifiedPopUrl(initialRectifiedPreviewUrl);
    setErrorDetail('');
    setCameraState(initialCameraState);

    if (retryLimitReached) {
      setStatusHint('已自动重试多次，请对准作业后轻点下方「⚡ 立即扫描」');
      cooldownUntilRef.current = 0;
    } else if (retryNotice) {
      setStatusHint(retryNotice);
      cooldownUntilRef.current = Date.now() + RETRY_COOLDOWN_MS;
    } else {
      setStatusHint(DEFAULT_HINT);
      cooldownUntilRef.current = 0;
    }

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        cancelled = true;
        stopCameraResources();
        onCloseRef.current();
      }
    };

    const handleTrackInterrupted = () => {
      if (cancelled || capturedRef.current) return;
      cancelled = true;
      stopCameraResources();
      setCameraState('error');
      setErrorDetail('摄像头画面已中断，请点击「🔄 重新打开取景」或改用系统相机/相册。');
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    const startCamera = async () => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        if (!cancelled) {
          setCameraState('unsupported');
          setErrorDetail('当前浏览器暂不支持实时镜头取景，可直接使用系统相机或从相册选图。');
        }
        return;
      }

      // 7s startup watchdog: protects Android/WeChat WebViews where getUserMedia or video.play hangs silently
      startupTimerRef.current = setTimeout(() => {
        if (cancelled || capturedRef.current) return;
        cancelled = true;
        stopCameraResources();
        setCameraState('error');
        setErrorDetail('实时镜头启动超时，请点击「🔄 重新打开取景」或改用系统相机/相册。');
      }, CAMERA_STARTUP_TIMEOUT_MS);

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });

        // Strict race-condition guard: if component unmounted/closed/timed out before getUserMedia resolved, stop tracks immediately!
        if (cancelled) {
          stream.getTracks().forEach((track) => {
            try {
              track.stop();
            } catch {
              // Ignore
            }
          });
          return;
        }

        streamRef.current = stream;

        // Bind `ended` listener on every video track so OS/iOS/WeChat preemption never leaves a frozen dead frame
        const videoTracks = stream.getVideoTracks();
        if (!isMediaStreamVideoLive(stream)) {
          handleTrackInterrupted();
          return;
        }
        trackCleanupsRef.current = videoTracks.map((track) => {
          track.addEventListener('ended', handleTrackInterrupted);
          return () => track.removeEventListener('ended', handleTrackInterrupted);
        });

        const videoEl = videoRef.current;
        if (videoEl) {
          videoEl.srcObject = stream;
          try {
            await videoEl.play();
          } catch {
            // Autoplay may still proceed once metadata loads on some mobile WebViews
          }
        }

        if (startupTimerRef.current !== null) {
          clearTimeout(startupTimerRef.current);
          startupTimerRef.current = null;
        }

        if (cancelled) {
          stopCameraResources();
          return;
        }

        if (!isMediaStreamVideoLive(streamRef.current)) {
          handleTrackInterrupted();
          return;
        }

        setCameraState('live');

        if (!sampleCanvasRef.current && typeof document !== 'undefined') {
          sampleCanvasRef.current = document.createElement('canvas');
        }
        if (!quadSampleCanvasRef.current && typeof document !== 'undefined') {
          quadSampleCanvasRef.current = document.createElement('canvas');
        }

        // High-frequency (~70ms) live emerald document-quad tracking overlay
        quadIntervalRef.current = setInterval(() => {
          if (cancelled || capturedRef.current) return;
          const v = videoRef.current;
          const quadScratch = quadSampleCanvasRef.current;
          if (!v || !quadScratch || v.readyState < 2 || v.videoWidth <= 0 || v.videoHeight <= 0) {
            return;
          }

          const frameRgba = extractVideoRgbaForQuad(v, quadScratch);
          if (!frameRgba) return;

          const detected = detectDocumentQuadFromRgba(
            frameRgba.rgba,
            frameRgba.width,
            frameRgba.height
          );

          if (detected) {
            quadMissCountRef.current = 0;
            const smoothed = smoothQuadEma(smoothedQuadRef.current, detected.quad, 0.38);
            smoothedQuadRef.current = smoothed;
            setHasLiveQuad(true);
            renderLiveQuadOverlay(overlayCanvasRef.current, v, smoothed, isLockingRef.current);
          } else {
            quadMissCountRef.current += 1;
            if (quadMissCountRef.current > QUAD_MISS_GRACE_FRAMES) {
              smoothedQuadRef.current = null;
              setHasLiveQuad(false);
              renderLiveQuadOverlay(overlayCanvasRef.current, v, null, false);
            } else if (smoothedQuadRef.current) {
              // Keep glowing emerald quad steady during 1-3 frame transient hand jitter
              renderLiveQuadOverlay(
                overlayCanvasRef.current,
                v,
                smoothedQuadRef.current,
                isLockingRef.current
              );
            }
          }
        }, QUAD_TRACK_INTERVAL_MS);

        intervalRef.current = setInterval(() => {
          if (cancelled || capturedRef.current) return;

          // Guard against iOS Safari / WeChat background preemption killing the video track silently
          if (!isMediaStreamVideoLive(streamRef.current)) {
            handleTrackInterrupted();
            return;
          }

          const v = videoRef.current;
          const scratch = sampleCanvasRef.current;
          if (!v || !scratch || v.readyState < 2 || v.videoWidth <= 0 || v.videoHeight <= 0) {
            return;
          }

          if (retryLimitReached) {
            setStatusHint('已自动重试多次，请对准作业后轻点下方「⚡ 立即扫描」');
            return;
          }

          if (cooldownUntilRef.current > 0 && Date.now() < cooldownUntilRef.current) {
            prevLumaRef.current = null;
            steadyTicksRef.current = 0;
            isLockingRef.current = false;
            setSteadyTicks(0);
            return;
          }

          const extracted = extractVideoLuma(v, scratch);
          if (!extracted) return;

          const metrics = analyzeFrameStabilityAndSharpness(
            prevLumaRef.current,
            extracted.luma,
            extracted.width,
            extracted.height
          );
          prevLumaRef.current = extracted.luma;

          if (!metrics.isBrightnessOk) {
            steadyTicksRef.current = 0;
            isLockingRef.current = false;
            setSteadyTicks(0);
            setCameraState('live');
            setStatusHint(
              metrics.brightness < BRIGHTNESS_MIN
                ? '光线偏暗，请移至明亮处对准作业页'
                : '反光过强，请微调角度避开强光直射'
            );
            return;
          }

          if (!metrics.isSharp) {
            steadyTicksRef.current = 0;
            isLockingRef.current = false;
            setSteadyTicks(0);
            setCameraState('live');
            setStatusHint('请将镜头对准有文字与题图的作业页');
            return;
          }

          // Steady-frame check uses pixel-motion steadiness directly (never relies on heuristic green quad)
          if (!metrics.isSteady) {
            steadyTicksRef.current = 0;
            isLockingRef.current = false;
            setSteadyTicks(0);
            setCameraState('live');
            setStatusHint('镜头移动中… 端稳手机即自动拍照，也可直接点快门');
            return;
          }

          const nextTicks = Math.min(STEADY_TICKS_REQUIRED, steadyTicksRef.current + 1);
          steadyTicksRef.current = nextTicks;
          isLockingRef.current = true;
          setSteadyTicks(nextTicks);
          setCameraState('locking');
          setStatusHint('✨ 画面稳定，正在拍摄完整原图…');

          if (nextTicks >= STEADY_TICKS_REQUIRED) {
            if (!isMediaStreamVideoLive(streamRef.current)) {
              handleTrackInterrupted();
              return;
            }
            const ok = finalizeCaptureFromVideo(v, 'auto');
            if (!ok) {
              capturedRef.current = false;
              steadyTicksRef.current = 0;
              isLockingRef.current = false;
              setSteadyTicks(0);
            }
          }
        }, SAMPLE_INTERVAL_MS);
      } catch (err) {
        if (startupTimerRef.current !== null) {
          clearTimeout(startupTimerRef.current);
          startupTimerRef.current = null;
        }
        if (cancelled) return;
        const errName = err instanceof Error ? err.name : '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
          setCameraState('denied');
          setErrorDetail('未获得摄像头访问权限，请在浏览器弹窗点击「允许」，或直接使用下方系统相机/相册。');
        } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          setCameraState('error');
          setErrorDetail('未检测到可用后置摄像头，可直接从相册选择作业照片。');
        } else {
          setCameraState('error');
          setErrorDetail('实时取景启动受限，可直接点击「使用系统相机拍照」或从相册选图。');
        }
      }
    };

    void startCamera();

    return () => {
      cancelled = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      stopCameraResources();
    };
  }, [
    open,
    retryNotice,
    autoRetryCount,
    maxAutoRetries,
    retryLimitReached,
    restartNonce,
    initialCameraState,
    initialRectifiedPreviewUrl,
  ]);

  if (!open) return null;

  const isFallbackView =
    cameraState === 'denied' || cameraState === 'unsupported' || cameraState === 'error';
  const isLocking = cameraState === 'locking' || cameraState === 'captured';
  const lockProgressPct = Math.min(100, Math.round((steadyTicks / STEADY_TICKS_REQUIRED) * 100));
  const cornerColor = isLocking || hasLiveQuad ? '#34d399' : retryNotice ? '#fbbf24' : '#38bdf8';

  const handleManualInstantCapture = () => {
    if (capturedRef.current) return;
    if (!isMediaStreamVideoLive(streamRef.current)) {
      stopCameraResources();
      setCameraState('error');
      setErrorDetail('摄像头画面已中断，请点击「🔄 重新打开取景」或改用系统相机/相册。');
      return;
    }
    const v = videoRef.current;
    if (!v || v.readyState < 2 || v.videoWidth <= 0 || v.videoHeight <= 0) {
      setStatusHint('镜头正在对焦首帧，请稍候半秒再点…');
      return;
    }
    finalizeCaptureFromVideo(v, 'manual');
  };

  const handleCloseClick = () => {
    stopCameraResources();
    onClose();
  };

  const handlePickAlbumClick = () => {
    stopCameraResources();
    onPickAlbum();
  };

  const handleFallbackSystemCameraClick = () => {
    stopCameraResources();
    onFallbackSystemCamera();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="实时自动扫题取景器"
      data-testid="live-camera-auto-scanner"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 960,
        background: '#020617',
        color: '#ffffff',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        overflow: 'hidden',
        touchAction: 'none',
      }}
    >
      {/* Live Camera Video Surface (inline playback guaranteed on iOS Safari / Chrome / WeChat) */}
      {!isFallbackView && (
        <>
          {frozenPreviewUrl ? (
            <img
              src={frozenPreviewUrl}
              alt="已锁定作业页预览"
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
              }}
            />
          ) : (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                background: '#020617',
              }}
            />
          )}

          {/* Real-Time Emerald 4-Corner Document Quad Overlay Canvas (1:1 cover-viewport projected) */}
          {!frozenPreviewUrl && (
            <canvas
              ref={overlayCanvasRef}
              data-testid="live-doc-quad-canvas"
              aria-hidden="true"
              style={{
                position: 'absolute',
                inset: 0,
                width: '100%',
                height: '100%',
                pointerEvents: 'none',
                zIndex: 1,
              }}
            />
          )}

          {/* Subtle dark vignette framing (darkens smoothly when rectified pop-out card appears) */}
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 1,
              background: rectifiedPopUrl
                ? 'rgba(2, 6, 23, 0.72)'
                : 'linear-gradient(180deg, rgba(2,6,23,0.62) 0%, rgba(2,6,23,0.10) 22%, rgba(2,6,23,0.10) 76%, rgba(2,6,23,0.80) 100%)',
              pointerEvents: 'none',
              transition: 'background 0.2s ease',
            }}
          />
        </>
      )}

      {/* Top Status Capsule + Steady Lock Progress */}
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          padding: 'max(14px, env(safe-area-inset-top)) 14px 10px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 7,
        }}
      >
        <div
          role="status"
          aria-live="polite"
          style={{
            width: '100%',
            maxWidth: 420,
            background: retryNotice && !isLocking
              ? 'rgba(120, 53, 15, 0.88)'
              : isLocking
                ? 'rgba(6, 78, 59, 0.88)'
                : 'rgba(15, 23, 42, 0.8)',
            border: retryNotice && !isLocking
              ? '1.5px solid rgba(251, 191, 36, 0.7)'
              : isLocking
                ? '1.5px solid rgba(52, 211, 153, 0.8)'
                : '1px solid rgba(148, 163, 184, 0.35)',
            borderRadius: 16,
            padding: '10px 14px',
            backdropFilter: 'blur(10px)',
            WebkitBackdropFilter: 'blur(10px)',
            boxShadow: '0 8px 24px rgba(2, 6, 23, 0.4)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            textAlign: 'center',
          }}
        >
          <div
            style={{
              fontSize: 13.5,
              fontWeight: 800,
              color: retryNotice && !isLocking
                ? '#fef3c7'
                : isLocking
                  ? '#a7f3d0'
                  : '#f8fafc',
              lineHeight: 1.4,
            }}
          >
            {isFallbackView
              ? '📷 实时镜头暂不可用，已为你准备快捷替代方案'
              : statusHint}
          </div>

          {!isFallbackView && (
            <>
              {/* Steady-frame progress rail */}
              <div
                aria-hidden="true"
                style={{
                  width: '100%',
                  height: 5,
                  borderRadius: 999,
                  background: 'rgba(255, 255, 255, 0.16)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${isLocking ? Math.max(25, lockProgressPct) : 0}%`,
                    height: '100%',
                    borderRadius: 999,
                    background: 'linear-gradient(90deg, #34d399 0%, #10b981 100%)',
                    transition: 'width 0.16s ease-out',
                  }}
                />
              </div>

              <div
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  color: 'rgba(226, 232, 240, 0.85)',
                }}
              >
                {retryLimitReached
                  ? '可随时轻点下方「⚡ 立即扫描」或切换相册选图'
                  : '免按快门 · 免点确认 · 斜拍也能自动裁剪拉直并框出每道题'}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Center Targeting Reticle OR Graceful Fallback Card */}
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '8px 20px',
          pointerEvents: isFallbackView ? 'auto' : 'none',
        }}
      >
        {isFallbackView ? (
          <div
            data-testid="live-camera-fallback-card"
            style={{
              width: '100%',
              maxWidth: 360,
              background: '#0f172a',
              border: '1.5px solid #334155',
              borderRadius: 18,
              padding: '20px 18px',
              boxShadow: '0 20px 42px rgba(0, 0, 0, 0.45)',
              display: 'flex',
              flexDirection: 'column',
              gap: 12,
              textAlign: 'center',
            }}
          >
            <div style={{ fontSize: 16, fontWeight: 800, color: '#f8fafc' }}>
              {cameraState === 'denied'
                ? '🔒 浏览器尚未授予摄像头权限'
                : cameraState === 'unsupported'
                  ? '📱 当前环境暂不支持网页实时取景'
                  : '⚠️ 未能直接启动后置摄像头'}
            </div>
            <div style={{ fontSize: 12.5, color: '#cbd5e1', lineHeight: 1.55 }}>
              {errorDetail ||
                '你仍可一键调用系统相机拍照，或从相册选择作业照片，同样支持整页自动画框讲解！'}
            </div>
            <button
              type="button"
              onClick={handleFallbackSystemCameraClick}
              style={{
                width: '100%',
                border: 'none',
                borderRadius: 12,
                background: '#2563eb',
                color: '#ffffff',
                padding: '12px 14px',
                fontSize: 14,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                boxShadow: '0 6px 16px rgba(37, 99, 235, 0.35)',
              }}
            >
              📷 使用系统相机拍照
            </button>
            <button
              type="button"
              onClick={handlePickAlbumClick}
              style={{
                width: '100%',
                border: '1.5px solid #475569',
                borderRadius: 12,
                background: '#1e293b',
                color: '#f8fafc',
                padding: '11px 14px',
                fontSize: 13.5,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              🖼️ 从相册选图
            </button>
            {cameraState !== 'unsupported' && (
              <button
                type="button"
                onClick={() => setRestartNonce((n) => n + 1)}
                style={{
                  width: '100%',
                  border: '1px solid #38bdf8',
                  borderRadius: 11,
                  background: 'rgba(14, 165, 233, 0.14)',
                  color: '#bae6fd',
                  fontSize: 13,
                  fontWeight: 800,
                  cursor: 'pointer',
                  padding: '9px 12px',
                  fontFamily: 'inherit',
                }}
              >
                🔄 重新打开取景
              </button>
            )}
          </div>
        ) : rectifiedPopUrl ? (
          /* CamScanner-style instant perspective-rectified pop-out freeze card (~280ms) */
          <div
            data-testid="live-rectify-pop-preview"
            className="pb-rectify-pop"
            style={{
              position: 'relative',
              maxWidth: '86%',
              maxHeight: '64vh',
              borderRadius: 14,
              overflow: 'hidden',
              border: '2px solid #34d399',
              boxShadow:
                '0 22px 54px rgba(0, 0, 0, 0.65), 0 0 28px rgba(16, 185, 129, 0.45)',
              background: '#ffffff',
            }}
          >
            <img
              src={rectifiedPopUrl}
              alt="已透视拉直作业页"
              style={{
                display: 'block',
                maxWidth: '100%',
                maxHeight: '64vh',
                width: 'auto',
                height: 'auto',
                objectFit: 'contain',
              }}
            />
            <div
              aria-hidden="true"
              className="pb-rectify-sheen"
              style={{
                position: 'absolute',
                inset: 0,
                background:
                  'linear-gradient(105deg, transparent 30%, rgba(255,255,255,0.62) 50%, transparent 70%)',
                pointerEvents: 'none',
              }}
            />
          </div>
        ) : !hasLiveQuad ? (
          /* Soft 4-corner targeting reticle (auto-hides once real-time emerald quad locks onto page) */
          <div
            aria-hidden="true"
            style={{
              position: 'relative',
              width: '100%',
              maxWidth: 380,
              height: 'min(58vh, 430px)',
              borderRadius: 18,
              border: `1px solid ${isLocking ? 'rgba(52, 211, 153, 0.55)' : 'rgba(56, 189, 248, 0.32)'}`,
              boxShadow: isLocking
                ? '0 0 28px rgba(16, 185, 129, 0.32), inset 0 0 20px rgba(16, 185, 129, 0.14)'
                : '0 0 24px rgba(14, 165, 233, 0.18)',
              overflow: 'hidden',
              transition: 'border-color 0.2s ease, box-shadow 0.2s ease',
            }}
          >
            {/* 4 glowing corner brackets */}
            <span
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                width: 28,
                height: 28,
                borderTop: `3.5px solid ${cornerColor}`,
                borderLeft: `3.5px solid ${cornerColor}`,
                borderTopLeftRadius: 14,
              }}
            />
            <span
              style={{
                position: 'absolute',
                top: 0,
                right: 0,
                width: 28,
                height: 28,
                borderTop: `3.5px solid ${cornerColor}`,
                borderRight: `3.5px solid ${cornerColor}`,
                borderTopRightRadius: 14,
              }}
            />
            <span
              style={{
                position: 'absolute',
                bottom: 0,
                left: 0,
                width: 28,
                height: 28,
                borderBottom: `3.5px solid ${cornerColor}`,
                borderLeft: `3.5px solid ${cornerColor}`,
                borderBottomLeftRadius: 14,
              }}
            />
            <span
              style={{
                position: 'absolute',
                bottom: 0,
                right: 0,
                width: 28,
                height: 28,
                borderBottom: `3.5px solid ${cornerColor}`,
                borderRight: `3.5px solid ${cornerColor}`,
                borderBottomRightRadius: 14,
              }}
            />

            {/* Gentle animated scan laser line */}
            {cameraState !== 'captured' && (
              <div
                className="pb-scan-laser"
                style={{
                  position: 'absolute',
                  left: '5%',
                  right: '5%',
                  height: 3,
                  borderRadius: 999,
                  background: isLocking
                    ? 'linear-gradient(90deg, transparent 0%, #34d399 25%, #a7f3d0 50%, #34d399 75%, transparent 100%)'
                    : 'linear-gradient(90deg, transparent 0%, #38bdf8 25%, #bae6fd 50%, #38bdf8 75%, transparent 100%)',
                  boxShadow: isLocking
                    ? '0 0 14px rgba(52, 211, 153, 0.9)'
                    : '0 0 14px rgba(56, 189, 248, 0.85)',
                }}
              />
            )}
          </div>
        ) : (
          <div style={{ flex: 1 }} />
        )}
      </div>

      {/* Bottom Minimal Helper Bar (Album / Instant Scan / Close) */}
      <div
        style={{
          position: 'relative',
          zIndex: 2,
          padding: '10px 16px max(18px, env(safe-area-inset-bottom))',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          maxWidth: 480,
          width: '100%',
          margin: '0 auto',
        }}
      >
        <button
          type="button"
          onClick={handlePickAlbumClick}
          style={{
            border: '1px solid rgba(255, 255, 255, 0.24)',
            background: 'rgba(15, 23, 42, 0.72)',
            color: '#f8fafc',
            borderRadius: 999,
            padding: '10px 14px',
            fontSize: 13,
            fontWeight: 700,
            cursor: 'pointer',
            fontFamily: 'inherit',
            whiteSpace: 'nowrap',
            backdropFilter: 'blur(8px)',
          }}
        >
          🖼️ 相册
        </button>

        {!isFallbackView ? (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: 5,
            }}
          >
            {/* Classic emerald-ring circular white shutter button (instant capture & rectify) */}
            <button
              type="button"
              data-testid="live-camera-shutter-btn"
              aria-label="立即扫描"
              disabled={cameraState === 'starting' || cameraState === 'captured'}
              onClick={handleManualInstantCapture}
              style={{
                width: 68,
                height: 68,
                borderRadius: '50%',
                border:
                  hasLiveQuad || isLocking || retryLimitReached
                    ? '4px solid #10b981'
                    : '4px solid #34d399',
                background: 'rgba(15, 23, 42, 0.55)',
                padding: 5,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor:
                  cameraState === 'starting' || cameraState === 'captured' ? 'wait' : 'pointer',
                boxShadow:
                  hasLiveQuad || isLocking
                    ? '0 0 22px rgba(16, 185, 129, 0.72), 0 6px 18px rgba(2, 6, 23, 0.5)'
                    : '0 0 14px rgba(52, 211, 153, 0.42), 0 6px 18px rgba(2, 6, 23, 0.45)',
                transition: 'transform 0.12s ease, box-shadow 0.2s ease',
              }}
            >
              <span
                style={{
                  width: '100%',
                  height: '100%',
                  borderRadius: '50%',
                  background: '#ffffff',
                  display: 'block',
                  boxShadow: 'inset 0 1px 3px rgba(15, 23, 42, 0.16)',
                }}
              />
            </button>
            <span
              style={{
                fontSize: 11,
                fontWeight: 800,
                color: hasLiveQuad || isLocking ? '#6ee7b7' : 'rgba(241, 245, 249, 0.92)',
                letterSpacing: 0.2,
                whiteSpace: 'nowrap',
              }}
            >
              {hasLiveQuad ? '⚡ 立即拉直扫描' : '⚡ 立即扫描'}
            </span>
          </div>
        ) : (
          <div style={{ flex: 1 }} />
        )}

        <button
          type="button"
          onClick={handleCloseClick}
          style={{
            border: '1px solid rgba(255, 255, 255, 0.24)',
            background: 'rgba(15, 23, 42, 0.72)',
            color: '#f8fafc',
            borderRadius: 999,
            padding: '10px 14px',
            fontSize: 13,
            fontWeight: 700,
            cursor: 'pointer',
            fontFamily: 'inherit',
            whiteSpace: 'nowrap',
            backdropFilter: 'blur(8px)',
          }}
        >
          ✕ 关闭
        </button>
      </div>
    </div>
  );
};
