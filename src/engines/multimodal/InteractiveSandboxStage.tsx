import React, { useEffect, useRef, useState } from 'react';

/* ============================================================================
 * PopbookSandboxBridge v1 — Secure Zero-Same-Origin Interactive Widget Stage
 * ============================================================================ */

/**
 * STRICT security invariant: ONLY `allow-scripts` is permitted.
 * NEVER add `allow-same-origin`, `allow-top-navigation`, or `allow-popups`.
 */
export const SANDBOX_IFRAME_POLICY = 'allow-scripts' as const;

export const SANDBOX_MIN_HEIGHT = 240;
export const SANDBOX_MAX_HEIGHT = 540;
export const SANDBOX_DEFAULT_HEIGHT = 380;
export const SANDBOX_FALLBACK_DONE_MS = 3500;

export interface InteractiveSandboxStageProps {
  widgetUrl?: string;
  htmlCode?: string;
  interactiveHint?: string;
  activeStep: number;
  stepRunNonce: number;
  isPlaying: boolean;
  quizSolved: boolean;
  onStepVisualDone?: () => void;
  onUserInteracted?: () => void;
}

export interface PopbookSyncMessage {
  type: 'POPBOOK_SYNC';
  step: number;
  stepRunNonce: number;
  isPlaying: boolean;
  quizSolved: boolean;
}

export function clampSandboxHeight(
  rawHeight: unknown,
  fallback = SANDBOX_DEFAULT_HEIGHT
): number {
  const num = typeof rawHeight === 'number' ? rawHeight : Number(rawHeight);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.max(SANDBOX_MIN_HEIGHT, Math.min(SANDBOX_MAX_HEIGHT, Math.ceil(num)));
}

export function buildPopbookSyncMessage(params: {
  step: number;
  stepRunNonce: number;
  isPlaying: boolean;
  quizSolved: boolean;
}): PopbookSyncMessage {
  return {
    type: 'POPBOOK_SYNC',
    step: params.step,
    stepRunNonce: params.stepRunNonce,
    isPlaying: params.isPlaying,
    quizSolved: params.quizSolved,
  };
}

export interface SandboxBridgeStateSnapshot {
  activeStep: number;
  stepRunNonce: number;
  isPlaying: boolean;
  quizSolved: boolean;
}

export interface SandboxBridgeController {
  handleMessageEvent: (event: Pick<MessageEvent, 'source' | 'data'>) => boolean;
  syncIfReady: () => void;
  resetForSourceChange: () => void;
  resetStepTracking: () => void;
  isReady: () => boolean;
  hasInteractedCurrentStep: () => boolean;
  hasReportedDoneCurrentStep: () => boolean;
}

/**
 * Pure PopbookSandboxBridge v1 message dispatcher (shared by runtime & Vitest unit tests).
 * Enforces strict `event.source === iframe.contentWindow` verification and step/nonce gating.
 */
export function createSandboxBridgeController(deps: {
  getTargetWindow: () => { postMessage: (msg: unknown, targetOrigin: string) => void } | null;
  getState: () => SandboxBridgeStateSnapshot;
  onReady?: () => void;
  onHeightChange?: (heightPx: number) => void;
  onStepVisualDone?: () => void;
  onUserInteracted?: () => void;
}): SandboxBridgeController {
  let ready = false;
  let reportedDoneKey = '';
  let interactedStepKey = '';

  const currentKey = () => {
    const s = deps.getState();
    return `${s.activeStep}|${s.stepRunNonce}`;
  };

  const postCurrentSync = () => {
    const win = deps.getTargetWindow();
    if (!win) return;
    const s = deps.getState();
    win.postMessage(
      buildPopbookSyncMessage({
        step: s.activeStep,
        stepRunNonce: s.stepRunNonce,
        isPlaying: s.isPlaying,
        quizSolved: s.quizSolved,
      }),
      '*'
    );
  };

  return {
    handleMessageEvent: (event) => {
      const targetWin = deps.getTargetWindow();
      if (!targetWin || event.source !== targetWin) {
        return false;
      }
      const msg = event.data;
      if (!msg || typeof msg !== 'object') {
        return false;
      }
      const rec = msg as Record<string, unknown>;
      const type = rec.type;

      if (type === 'POPBOOK_READY') {
        ready = true;
        deps.onReady?.();
        postCurrentSync();
        return true;
      }

      if (type === 'POPBOOK_HEIGHT') {
        const clamped = clampSandboxHeight(rec.height);
        deps.onHeightChange?.(clamped);
        return true;
      }

      if (type === 'POPBOOK_VISUAL_DONE') {
        const s = deps.getState();
        const msgStep = typeof rec.step === 'number' ? rec.step : Number(rec.step);
        const msgNonce =
          typeof rec.stepRunNonce === 'number' ? rec.stepRunNonce : Number(rec.stepRunNonce);
        // Strictly reject stale visual-done notifications from previous steps or reruns
        if (msgStep !== s.activeStep || msgNonce !== s.stepRunNonce) {
          return false;
        }
        const key = currentKey();
        if (reportedDoneKey === key) {
          return true;
        }
        reportedDoneKey = key;
        deps.onStepVisualDone?.();
        return true;
      }

      if (type === 'POPBOOK_INTERACTED') {
        interactedStepKey = currentKey();
        deps.onUserInteracted?.();
        return true;
      }

      return false;
    },
    syncIfReady: () => {
      if (ready) {
        postCurrentSync();
      }
    },
    resetForSourceChange: () => {
      ready = false;
      reportedDoneKey = '';
      interactedStepKey = '';
    },
    resetStepTracking: () => {
      reportedDoneKey = '';
      interactedStepKey = '';
    },
    isReady: () => ready,
    hasInteractedCurrentStep: () => interactedStepKey === currentKey(),
    hasReportedDoneCurrentStep: () => reportedDoneKey === currentKey(),
  };
}

export const InteractiveSandboxStage: React.FC<InteractiveSandboxStageProps> = ({
  widgetUrl,
  htmlCode,
  interactiveHint,
  activeStep,
  stepRunNonce,
  isPlaying,
  quizSolved,
  onStepVisualDone,
  onUserInteracted,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [iframeHeight, setIframeHeight] = useState<number>(SANDBOX_DEFAULT_HEIGHT);
  const [isReady, setIsReady] = useState<boolean>(false);
  const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const latestRef = useRef({
    activeStep,
    stepRunNonce,
    isPlaying,
    quizSolved,
    onStepVisualDone,
    onUserInteracted,
  });
  latestRef.current = {
    activeStep,
    stepRunNonce,
    isPlaying,
    quizSolved,
    onStepVisualDone,
    onUserInteracted,
  };

  const clearFallbackTimer = () => {
    if (fallbackTimerRef.current !== null) {
      clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
  };

  const [bridge] = useState<SandboxBridgeController>(() =>
    createSandboxBridgeController({
      getTargetWindow: () => iframeRef.current?.contentWindow ?? null,
      getState: () => ({
        activeStep: latestRef.current.activeStep,
        stepRunNonce: latestRef.current.stepRunNonce,
        isPlaying: latestRef.current.isPlaying,
        quizSolved: latestRef.current.quizSolved,
      }),
      onReady: () => {
        setIsReady(true);
      },
      onHeightChange: (h) => {
        setIframeHeight(h);
      },
      onStepVisualDone: () => {
        clearFallbackTimer();
        latestRef.current.onStepVisualDone?.();
      },
      onUserInteracted: () => {
        clearFallbackTimer();
        latestRef.current.onUserInteracted?.();
      },
    })
  );

  // Listen to PopbookSandboxBridge v1 messages
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      bridge.handleMessageEvent(e);
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      clearFallbackTimer();
    };
  }, [bridge]);

  // Reset ready flag whenever the sandbox source (URL or HTML) changes
  useEffect(() => {
    bridge.resetForSourceChange();
    setIsReady(false);
    setIframeHeight(SANDBOX_DEFAULT_HEIGHT);
  }, [bridge, widgetUrl, htmlCode]);

  // Reset step tracking & schedule 3500ms safety fallback so continuous auto-play never stalls
  useEffect(() => {
    clearFallbackTimer();
    bridge.resetStepTracking();
    bridge.syncIfReady();

    if (!isPlaying || activeStep >= 3) {
      return;
    }

    fallbackTimerRef.current = setTimeout(() => {
      fallbackTimerRef.current = null;
      if (
        latestRef.current.isPlaying &&
        latestRef.current.activeStep < 3 &&
        !bridge.hasInteractedCurrentStep() &&
        !bridge.hasReportedDoneCurrentStep()
      ) {
        latestRef.current.onStepVisualDone?.();
      }
    }, SANDBOX_FALLBACK_DONE_MS);

    return () => clearFallbackTimer();
  }, [bridge, activeStep, stepRunNonce]);

  // Sync play/pause & quizSolved transitions immediately to iframe
  useEffect(() => {
    bridge.syncIfReady();
    if (!isPlaying) {
      clearFallbackTimer();
    }
  }, [bridge, isPlaying, quizSolved]);

  const hasHtmlCode = typeof htmlCode === 'string' && htmlCode.trim().length > 0;
  const hasWidgetUrl = typeof widgetUrl === 'string' && widgetUrl.trim().length > 0;

  return (
    <div
      data-testid="interactive-sandbox-stage"
      data-ready={isReady ? 'true' : 'false'}
      style={{
        background: '#ffffff',
        borderRadius: 14,
        border: '1px solid #e2e8f0',
        overflow: 'hidden',
        boxShadow: '0 2px 10px rgba(15, 23, 42, 0.04)',
      }}
    >
      {/* Compact Top Interactive Hint Pill */}
      <div
        data-testid="interactive-sandbox-hint"
        style={{
          padding: '6px 12px',
          background: 'linear-gradient(90deg, #f0f9ff 0%, #eef2ff 100%)',
          borderBottom: '1px solid #e0e7ff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          fontSize: 11.5,
          fontWeight: 700,
          color: '#1e40af',
          lineHeight: 1.35,
        }}
      >
        <span>✨ 互动实验室 · {interactiveHint || '可直接点击或拖动操作'}</span>
        {!isReady && (
          <span style={{ fontSize: 10.5, color: '#64748b', whiteSpace: 'nowrap' }}>
            载入中…
          </span>
        )}
      </div>

      {/* Secure Isolated Sandbox Iframe (strictly sandbox="allow-scripts", ZERO allow-same-origin!) */}
      {hasHtmlCode || hasWidgetUrl ? (
        <iframe
          ref={iframeRef}
          data-testid="interactive-sandbox-iframe"
          title="Popbook 互动实验室"
          sandbox={SANDBOX_IFRAME_POLICY}
          {...(hasHtmlCode ? { srcDoc: htmlCode } : { src: widgetUrl })}
          scrolling="no"
          style={{
            display: 'block',
            width: '100%',
            height: `${iframeHeight}px`,
            border: 'none',
            background: '#ffffff',
            transition: 'height 0.22s ease',
            overflow: 'hidden',
          }}
        />
      ) : (
        <div
          style={{
            height: SANDBOX_MIN_HEIGHT,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 13,
            color: '#64748b',
            fontWeight: 700,
          }}
        >
          互动实验内容准备中…
        </div>
      )}
    </div>
  );
};

export default InteractiveSandboxStage;
