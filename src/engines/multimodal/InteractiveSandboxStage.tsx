import React, { useEffect, useRef, useState } from 'react';
import type { TeachingBeat, TeachingInteractiveGate } from '../../core/teachingChoreographer';

/* ============================================================================
 * PopbookSandboxBridge v2 (100% v1 Compatible) — Secure Zero-Same-Origin Stage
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
export const SANDBOX_HEIGHT_DEDUP_DELTA_PX = 4;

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
  // ---- PopbookSandboxBridge v2 (AI Teaching Choreographer real audio clock) ----
  choreographyBeat?: TeachingBeat | null;
  beatIndex?: number;
  totalBeats?: number;
  beatRunNonce?: number;
  beatProgress?: number;
  audioTimeMs?: number;
  audioDurationMs?: number | null;
  resumeReason?: 'normal' | 'resume_guided';
  onGateCompleted?: (gateId: string) => void;
}

export interface PopbookSyncMessage {
  type: 'POPBOOK_SYNC';
  step: number;
  stepRunNonce: number;
  isPlaying: boolean;
  quizSolved: boolean;
}

export interface PopbookBeatStartMessage {
  type: 'POPBOOK_BEAT_START';
  beatId: string;
  beatIndex: number;
  totalBeats: number;
  stepIndex: number;
  cue: string;
  cueParams?: Record<string, unknown>;
  narration: string;
  caption: string;
  isPlaying: boolean;
  interactiveGate: TeachingInteractiveGate | null;
  beatProgress: number;
}

export interface PopbookTimelineTickMessage {
  type: 'POPBOOK_TIMELINE_TICK';
  beatId: string;
  cue: string;
  audioTimeMs: number;
  audioDurationMs: number | null;
  beatProgress: number;
  isPlaying: boolean;
}

export interface PopbookPlaybackStateMessage {
  type: 'POPBOOK_PLAYBACK_STATE';
  isPlaying: boolean;
  reason?: 'normal' | 'resume_guided';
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

export function buildPopbookBeatStartMessage(params: {
  beat: TeachingBeat;
  beatIndex: number;
  totalBeats: number;
  isPlaying: boolean;
  beatProgress: number;
}): PopbookBeatStartMessage {
  return {
    type: 'POPBOOK_BEAT_START',
    beatId: params.beat.id,
    beatIndex: params.beatIndex,
    totalBeats: params.totalBeats,
    stepIndex: params.beat.stepIndex,
    cue: params.beat.cue,
    ...(params.beat.cueParams ? { cueParams: params.beat.cueParams } : {}),
    narration: params.beat.narration,
    caption: params.beat.caption,
    isPlaying: params.isPlaying,
    interactiveGate: params.beat.interactiveGate ?? null,
    beatProgress: Math.max(0, Math.min(1, Number.isFinite(params.beatProgress) ? params.beatProgress : 0)),
  };
}

export function buildPopbookTimelineTickMessage(params: {
  beat: TeachingBeat;
  audioTimeMs: number;
  audioDurationMs: number | null;
  beatProgress: number;
  isPlaying: boolean;
}): PopbookTimelineTickMessage {
  return {
    type: 'POPBOOK_TIMELINE_TICK',
    beatId: params.beat.id,
    cue: params.beat.cue,
    audioTimeMs: Math.max(0, Math.round(params.audioTimeMs)),
    audioDurationMs: params.audioDurationMs,
    beatProgress: Math.max(0, Math.min(1, Number.isFinite(params.beatProgress) ? params.beatProgress : 0)),
    isPlaying: params.isPlaying,
  };
}

export function buildPopbookPlaybackStateMessage(params: {
  isPlaying: boolean;
  reason?: 'normal' | 'resume_guided';
}): PopbookPlaybackStateMessage {
  return {
    type: 'POPBOOK_PLAYBACK_STATE',
    isPlaying: params.isPlaying,
    ...(params.reason ? { reason: params.reason } : {}),
  };
}

export interface SandboxBridgeStateSnapshot {
  activeStep: number;
  stepRunNonce: number;
  isPlaying: boolean;
  quizSolved: boolean;
  choreographyBeat?: TeachingBeat | null;
  beatIndex?: number;
  totalBeats?: number;
  beatRunNonce?: number;
  beatProgress?: number;
  audioTimeMs?: number;
  audioDurationMs?: number | null;
  resumeReason?: 'normal' | 'resume_guided';
}

export interface SandboxBridgeController {
  handleMessageEvent: (event: Pick<MessageEvent, 'source' | 'data'>) => boolean;
  syncIfReady: () => void;
  postBeatStartIfReady: () => void;
  postTimelineTickIfReady: () => void;
  postPlaybackStateIfReady: (reason?: 'normal' | 'resume_guided') => void;
  resetForSourceChange: () => void;
  resetStepTracking: () => void;
  isReady: () => boolean;
  hasInteractedCurrentStep: () => boolean;
  hasReportedDoneCurrentStep: () => boolean;
}

/**
 * Pure PopbookSandboxBridge v1 + v2 message dispatcher (shared by runtime & Vitest unit tests).
 * Enforces strict `event.source === iframe.contentWindow` verification, step/nonce gating,
 * `POPBOOK_HEIGHT` deduplication (>= 4px threshold), and v2 choreography forwarding.
 */
export function createSandboxBridgeController(deps: {
  getTargetWindow: () => { postMessage: (msg: unknown, targetOrigin: string) => void } | null;
  getState: () => SandboxBridgeStateSnapshot;
  onReady?: () => void;
  onHeightChange?: (heightPx: number) => void;
  onStepVisualDone?: () => void;
  onUserInteracted?: () => void;
  onGateCompleted?: (gateId: string) => void;
}): SandboxBridgeController {
  let ready = false;
  let reportedDoneKey = '';
  let interactedStepKey = '';
  let lastAppliedHeight = SANDBOX_DEFAULT_HEIGHT;

  const currentKey = () => {
    const s = deps.getState();
    return `${s.activeStep}|${s.stepRunNonce}`;
  };

  const postCurrentBeatStart = () => {
    const win = deps.getTargetWindow();
    if (!win) return;
    const s = deps.getState();
    if (!s.choreographyBeat) return;
    win.postMessage(
      buildPopbookBeatStartMessage({
        beat: s.choreographyBeat,
        beatIndex: s.beatIndex ?? 0,
        totalBeats: s.totalBeats ?? 1,
        isPlaying: s.isPlaying,
        beatProgress: s.beatProgress ?? 0,
      }),
      '*'
    );
  };

  const postCurrentTimelineTick = () => {
    const win = deps.getTargetWindow();
    if (!win) return;
    const s = deps.getState();
    if (!s.choreographyBeat) return;
    win.postMessage(
      buildPopbookTimelineTickMessage({
        beat: s.choreographyBeat,
        audioTimeMs: s.audioTimeMs ?? 0,
        audioDurationMs: s.audioDurationMs ?? null,
        beatProgress: s.beatProgress ?? 0,
        isPlaying: s.isPlaying,
      }),
      '*'
    );
  };

  const postCurrentPlaybackState = (reason?: 'normal' | 'resume_guided') => {
    const win = deps.getTargetWindow();
    if (!win) return;
    const s = deps.getState();
    win.postMessage(
      buildPopbookPlaybackStateMessage({
        isPlaying: s.isPlaying,
        reason: reason ?? s.resumeReason,
      }),
      '*'
    );
  };

  const postCurrentSyncV1 = () => {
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
        const s = deps.getState();
        if (s.choreographyBeat) {
          postCurrentBeatStart();
          if ((s.beatProgress ?? 0) > 0) {
            postCurrentTimelineTick();
          }
        } else {
          postCurrentSyncV1();
        }
        return true;
      }

      if (type === 'POPBOOK_HEIGHT') {
        const clamped = clampSandboxHeight(rec.height, lastAppliedHeight);
        // Deduplicate tiny sub-4px height jitters to eliminate resize re-render storms!
        if (Math.abs(clamped - lastAppliedHeight) >= SANDBOX_HEIGHT_DEDUP_DELTA_PX) {
          lastAppliedHeight = clamped;
          deps.onHeightChange?.(clamped);
        }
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

      if (type === 'POPBOOK_GATE_COMPLETED') {
        const rawGateId = rec.gateId ?? rec.gate_id;
        const gateId = typeof rawGateId === 'string' ? rawGateId.trim() : '';
        deps.onGateCompleted?.(gateId);
        return true;
      }

      return false;
    },
    syncIfReady: () => {
      if (!ready) return;
      const s = deps.getState();
      if (s.choreographyBeat) {
        postCurrentBeatStart();
      } else {
        postCurrentSyncV1();
      }
    },
    postBeatStartIfReady: () => {
      if (ready) {
        postCurrentBeatStart();
      }
    },
    postTimelineTickIfReady: () => {
      if (ready) {
        postCurrentTimelineTick();
      }
    },
    postPlaybackStateIfReady: (reason) => {
      if (ready) {
        postCurrentPlaybackState(reason);
      }
    },
    resetForSourceChange: () => {
      ready = false;
      reportedDoneKey = '';
      interactedStepKey = '';
      lastAppliedHeight = SANDBOX_DEFAULT_HEIGHT;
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
  choreographyBeat = null,
  beatIndex = 0,
  totalBeats = 0,
  beatRunNonce = 0,
  beatProgress = 0,
  audioTimeMs = 0,
  audioDurationMs = null,
  resumeReason = 'normal',
  onGateCompleted,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [iframeHeight, setIframeHeight] = useState<number>(SANDBOX_DEFAULT_HEIGHT);
  const [isReady, setIsReady] = useState<boolean>(false);
  const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isV2Choreographed = Boolean(choreographyBeat);

  const latestRef = useRef({
    activeStep,
    stepRunNonce,
    isPlaying,
    quizSolved,
    choreographyBeat,
    beatIndex,
    totalBeats,
    beatRunNonce,
    beatProgress,
    audioTimeMs,
    audioDurationMs,
    resumeReason,
    onStepVisualDone,
    onUserInteracted,
    onGateCompleted,
  });
  latestRef.current = {
    activeStep,
    stepRunNonce,
    isPlaying,
    quizSolved,
    choreographyBeat,
    beatIndex,
    totalBeats,
    beatRunNonce,
    beatProgress,
    audioTimeMs,
    audioDurationMs,
    resumeReason,
    onStepVisualDone,
    onUserInteracted,
    onGateCompleted,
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
        choreographyBeat: latestRef.current.choreographyBeat,
        beatIndex: latestRef.current.beatIndex,
        totalBeats: latestRef.current.totalBeats,
        beatRunNonce: latestRef.current.beatRunNonce,
        beatProgress: latestRef.current.beatProgress,
        audioTimeMs: latestRef.current.audioTimeMs,
        audioDurationMs: latestRef.current.audioDurationMs,
        resumeReason: latestRef.current.resumeReason,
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
      onGateCompleted: (gateId) => {
        clearFallbackTimer();
        latestRef.current.onGateCompleted?.(gateId);
      },
    })
  );

  // Listen to PopbookSandboxBridge v1 + v2 messages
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

  // ---- v1 Mode: Step sync + 3500ms fallback timer ----
  useEffect(() => {
    if (isV2Choreographed) {
      clearFallbackTimer();
      return;
    }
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
  }, [bridge, isV2Choreographed, activeStep, stepRunNonce]);

  // ---- v2 Mode: Beat start sync ----
  const beatIdKey = choreographyBeat?.id ?? '';
  useEffect(() => {
    if (!isV2Choreographed) return;
    bridge.postBeatStartIfReady();
  }, [bridge, isV2Choreographed, beatIdKey, beatRunNonce]);

  // ---- v2 Mode: Real audio clock timeline tick ----
  useEffect(() => {
    if (!isV2Choreographed) return;
    bridge.postTimelineTickIfReady();
  }, [bridge, isV2Choreographed, beatProgress, audioTimeMs]);

  // ---- Playback state sync (v2 POPBOOK_PLAYBACK_STATE / v1 POPBOOK_SYNC) ----
  useEffect(() => {
    if (isV2Choreographed) {
      bridge.postPlaybackStateIfReady(resumeReason);
    } else {
      bridge.syncIfReady();
      if (!isPlaying) {
        clearFallbackTimer();
      }
    }
  }, [bridge, isV2Choreographed, isPlaying, quizSolved, resumeReason]);

  const hasHtmlCode = typeof htmlCode === 'string' && htmlCode.trim().length > 0;
  const hasWidgetUrl = typeof widgetUrl === 'string' && widgetUrl.trim().length > 0;

  return (
    <div
      data-testid="interactive-sandbox-stage"
      data-ready={isReady ? 'true' : 'false'}
      data-bridge-version={isV2Choreographed ? '2' : '1'}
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
