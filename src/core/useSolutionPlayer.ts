import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CameraPreset,
  SolidSliceParams,
  SolutionScript,
  SolutionStep,
  StageSpotlight,
} from './schema';
import { ttsClient, TtsVoice } from './ttsClient';

export type PlaybackSpeed = 0.75 | 1 | 1.25;

export interface UseSolutionPlayerOptions {
  script: SolutionScript;
  active: boolean;
  /** Increment to request autoplay from step 0 (e.g. scan_modal entry or switching to explain mode) */
  autoPlayRequestSeq: number;
  /** Optional initial delay in ms before starting autoplay (e.g. 650ms after scan_modal to let 3D Canvas mount) */
  initialDelayMs?: number;
  voiceEnabled: boolean;
  voice?: TtsVoice;
  currentProgress: number;
  onSetProgress: (p: number) => void;
  onSetCameraPreset: (c: CameraPreset) => void;
  onApplySlicePatch: (patch: Partial<SolidSliceParams>) => void;
  onSetSelectedCubeFace: (faceId: number | null) => void;
}

export interface StepRunState {
  stepKey: string;
  entered: boolean;
  stage: 'moving' | 'holding';
  /** Accumulated fraction [0, 1] of hold duration already completed before pause */
  heldRatio: number;
  /** Full initial progress distance of this step so mid-tween resume scales duration proportionally */
  initialSpan: number;
  /** True if user manually dragged stage slider while on this step */
  manualScrubbed: boolean;
}

export interface CumulativeStepSideEffects {
  camera?: CameraPreset;
  slicePatch?: Partial<SolidSliceParams>;
  selectFace?: number | null;
  hasSelectFace: boolean;
}

export interface StepPlaybackPlan {
  isResume: boolean;
  startFrom: number;
  targetTo: number;
  snapProgressTo?: number;
  initialStage: 'moving' | 'holding';
  effectiveMoveMs: number;
  fullHoldMs: number;
  remainingHoldMs: number;
  initialHeldRatio: number;
  initialSpan: number;
  shouldTriggerArrivalPulseOnStart: boolean;
}

export const VOICE_POST_AUDIO_PAUSE_MS = 300;
export const VOICE_POST_AUDIO_KEY_MOMENT_PAUSE_MS = 500;
export const VOICE_POST_MOVE_AFTER_AUDIO_PAUSE_MS = 300;
export const VOICE_FALLBACK_EXTRA_CEILING_MS = 4500;
export const VOICE_FALLBACK_MIN_CEILING_MS = 12000;

export interface StepPacingTickResult {
  stage: 'moving' | 'holding';
  progress: number;
  enteredHoldingJustNow: boolean;
  heldRatioDelta: number;
  activeHoldDurationMs: number;
  shouldAdvance: boolean;
}

export interface StepPacingController {
  notifyAudioEnded: (nowTs?: number) => void;
  setVoiceActive: (voiceActive: boolean, nowTs?: number) => void;
  tick: (nowTs: number) => StepPacingTickResult;
  getState: () => {
    stage: 'moving' | 'holding';
    audioEnded: boolean;
    activeHoldTargetMs: number;
  };
}

/**
 * Deterministic step pacing controller shared by `useSolutionPlayer` and unit tests:
 * - When `voiceActive === true`, real TTS completion (`notifyAudioEnded`) drives progression:
 *   1) If `notifyAudioEnded` arrives after 3D movement has already finished (`stage === 'holding'`),
 *      only wait `300ms` (normal step) or `500ms` (`keyMoment` step) from `notifyAudioEnded` and advance!
 *   2) If `notifyAudioEnded` arrives while 3D movement (`moveMs`) is still running (`stage === 'moving'`),
 *      let 3D movement finish, then hold `300ms` and advance immediately!
 *   3) Retains a safety ceiling timeout (`max(holdMs + 4500, 12000)`) in case browser `ended` never fires.
 * - When `voiceActive === false`, preserves character-estimated `remainingHoldMs` / `fullHoldMs`.
 */
export function createStepPacingController(params: {
  plan: StepPlaybackPlan;
  keyMoment?: boolean;
  voiceActive: boolean;
  startTs: number;
  audioAlreadyEnded?: boolean;
}): StepPacingController {
  const { plan, keyMoment = false } = params;
  let voiceActive = params.voiceActive;
  let stage: 'moving' | 'holding' = plan.initialStage;
  let stageStartTs = params.startTs;
  let lastTickTs = params.startTs;
  let currentProgress =
    plan.snapProgressTo !== undefined ? plan.snapProgressTo : plan.startFrom;

  let audioEnded = Boolean(params.audioAlreadyEnded);
  let audioEndedDuringMove = audioEnded && stage === 'moving';

  const computeSafetyCeilingMs = (baseHoldMs: number) =>
    Math.max(baseHoldMs + VOICE_FALLBACK_EXTRA_CEILING_MS, VOICE_FALLBACK_MIN_CEILING_MS);

  const postAudioHoldPauseMs = keyMoment
    ? VOICE_POST_AUDIO_KEY_MOMENT_PAUSE_MS
    : VOICE_POST_AUDIO_PAUSE_MS;

  let activeHoldTargetMs = voiceActive
    ? audioEnded && stage === 'holding'
      ? postAudioHoldPauseMs
      : computeSafetyCeilingMs(plan.remainingHoldMs)
    : plan.remainingHoldMs;

  const notifyAudioEnded = (nowTs: number = performance.now()) => {
    if (audioEnded) return;
    audioEnded = true;
    if (!voiceActive) return;

    if (stage === 'moving') {
      audioEndedDuringMove = true;
    } else {
      const elapsedHold = Math.max(0, nowTs - stageStartTs);
      activeHoldTargetMs = elapsedHold + postAudioHoldPauseMs;
    }
  };

  const setVoiceActive = (nextVoiceActive: boolean, nowTs: number = performance.now()) => {
    if (voiceActive === nextVoiceActive) return;
    voiceActive = nextVoiceActive;
    if (stage === 'holding') {
      if (!voiceActive) {
        activeHoldTargetMs = plan.remainingHoldMs;
      } else if (audioEnded) {
        const elapsedHold = Math.max(0, nowTs - stageStartTs);
        activeHoldTargetMs = elapsedHold + postAudioHoldPauseMs;
      } else {
        activeHoldTargetMs = computeSafetyCeilingMs(plan.remainingHoldMs);
      }
    }
  };

  const tick = (nowTs: number): StepPacingTickResult => {
    const dt = Math.max(0, nowTs - lastTickTs);
    lastTickTs = nowTs;

    if (stage === 'moving') {
      const denom = Math.max(1, plan.effectiveMoveMs);
      const t = Math.min(1, Math.max(0, nowTs - stageStartTs) / denom);
      const eased = easeInOutCubic(t);
      currentProgress = plan.startFrom + (plan.targetTo - plan.startFrom) * eased;

      if (t >= 1) {
        currentProgress = plan.targetTo;
        stage = 'holding';
        stageStartTs = nowTs;
        if (voiceActive) {
          if (audioEnded || audioEndedDuringMove) {
            activeHoldTargetMs = VOICE_POST_MOVE_AFTER_AUDIO_PAUSE_MS;
          } else {
            activeHoldTargetMs = computeSafetyCeilingMs(plan.fullHoldMs);
          }
        } else {
          activeHoldTargetMs = plan.fullHoldMs;
        }
        return {
          stage: 'holding',
          progress: currentProgress,
          enteredHoldingJustNow: true,
          heldRatioDelta: 0,
          activeHoldDurationMs: activeHoldTargetMs,
          shouldAdvance: false,
        };
      }

      return {
        stage: 'moving',
        progress: currentProgress,
        enteredHoldingJustNow: false,
        heldRatioDelta: 0,
        activeHoldDurationMs: activeHoldTargetMs,
        shouldAdvance: false,
      };
    }

    const heldRatioDelta = dt / Math.max(1, plan.fullHoldMs);
    const elapsedHold = Math.max(0, nowTs - stageStartTs);
    const shouldAdvance = voiceActive
      ? (audioEnded && elapsedHold >= activeHoldTargetMs) ||
        elapsedHold >= computeSafetyCeilingMs(plan.fullHoldMs)
      : elapsedHold >= activeHoldTargetMs;

    return {
      stage: 'holding',
      progress: currentProgress,
      enteredHoldingJustNow: false,
      heldRatioDelta,
      activeHoldDurationMs: activeHoldTargetMs,
      shouldAdvance,
    };
  };

  return {
    notifyAudioEnded,
    setVoiceActive,
    tick,
    getState: () => ({
      stage,
      audioEnded,
      activeHoldTargetMs,
    }),
  };
}

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Resolves initial progress for step 0 / replay(), honoring `first.from ?? first.to`
 * (critical for BSDB 3B P22 where `from = 1` unfolds to `0`).
 */
export function resolveInitialStepProgress(firstStep: SolutionStep | undefined): number {
  if (!firstStep) return 0;
  return firstStep.from ?? firstStep.to;
}

/**
 * Accumulates camera, slicePatch, and selectFace from step 0 through `targetIndex`
 * so jumping backward/forward to a step that omitted unchanged fields still restores exact scene state.
 */
export function resolveCumulativeStepSideEffects(
  steps: SolutionStep[],
  targetIndex: number
): CumulativeStepSideEffects {
  let camera: CameraPreset | undefined;
  let slicePatch: Partial<SolidSliceParams> | undefined;
  let selectFace: number | null | undefined;
  let hasSelectFace = false;

  const end = Math.min(steps.length - 1, Math.max(0, targetIndex));
  for (let i = 0; i <= end; i++) {
    const st = steps[i];
    if (!st) continue;
    if (st.camera !== undefined) {
      camera = st.camera;
    }
    if (st.slicePatch !== undefined) {
      slicePatch = slicePatch ? { ...slicePatch, ...st.slicePatch } : { ...st.slicePatch };
    }
    if (st.selectFace !== undefined) {
      selectFace = st.selectFace;
      hasSelectFace = true;
    }
  }

  return { camera, slicePatch, selectFace, hasSelectFace };
}

/**
 * Pure planner for entering a step fresh vs resuming from pause on the same step.
 * Guarantees that resuming never snaps an already-finished or mid-tween step back to `step.from`.
 */
export function planStepPlayback(params: {
  step: SolutionStep;
  stepKey: string;
  currentProgress: number;
  speed: PlaybackSpeed;
  prevRun: StepRunState;
}): StepPlaybackPlan {
  const { step, stepKey, currentProgress, speed, prevRun } = params;
  const targetTo = step.to;
  const fullHoldMs = Math.max(800, step.holdMs / speed);
  const isResume = prevRun.stepKey === stepKey && prevRun.entered;

  if (!isResume) {
    const startFrom = step.from !== undefined ? step.from : currentProgress;
    const dist = Math.abs(targetTo - startFrom);
    const needMove = step.moveMs > 0 && dist > 0.004;
    const effectiveMoveMs = needMove ? Math.max(120, step.moveMs / speed) : 0;

    let snapProgressTo: number | undefined;
    if (!needMove && Math.abs(currentProgress - targetTo) > 0.002) {
      snapProgressTo = targetTo;
    } else if (needMove && step.from !== undefined && Math.abs(currentProgress - step.from) > 0.002) {
      snapProgressTo = step.from;
    }

    return {
      isResume: false,
      startFrom,
      targetTo,
      snapProgressTo,
      initialStage: needMove ? 'moving' : 'holding',
      effectiveMoveMs,
      fullHoldMs,
      remainingHoldMs: fullHoldMs,
      initialHeldRatio: 0,
      initialSpan: Math.max(dist, 0.001),
      shouldTriggerArrivalPulseOnStart: true,
    };
  }

  // Resuming an already-entered step after pause:
  const clampedHeld = Math.min(1, Math.max(0, prevRun.heldRatio));

  // Case A: Already reached holding phase before pause (and user didn't manually drag the slider away)
  if (prevRun.stage === 'holding' && !prevRun.manualScrubbed) {
    const snapProgressTo =
      Math.abs(currentProgress - targetTo) > 0.002 ? targetTo : undefined;
    const remainingHoldMs = Math.max(350, fullHoldMs * (1 - clampedHeld));
    return {
      isResume: true,
      startFrom: targetTo,
      targetTo,
      snapProgressTo,
      initialStage: 'holding',
      effectiveMoveMs: 0,
      fullHoldMs,
      remainingHoldMs,
      initialHeldRatio: clampedHeld,
      initialSpan: prevRun.initialSpan,
      shouldTriggerArrivalPulseOnStart: false,
    };
  }

  // Case B: Paused mid-tween ('moving') or after manual slider scrub -> continue from currentProgress!
  const startFrom = currentProgress;
  const remDist = Math.abs(targetTo - startFrom);
  const needMove = step.moveMs > 0 && remDist > 0.004;

  if (needMove) {
    const refSpan = Math.max(prevRun.initialSpan, remDist, 0.001);
    const ratio = Math.min(1, remDist / refSpan);
    const effectiveMoveMs = Math.max(120, (step.moveMs / speed) * ratio);
    return {
      isResume: true,
      startFrom,
      targetTo,
      snapProgressTo: undefined,
      initialStage: 'moving',
      effectiveMoveMs,
      fullHoldMs,
      remainingHoldMs: fullHoldMs,
      initialHeldRatio: 0,
      initialSpan: refSpan,
      shouldTriggerArrivalPulseOnStart: false,
    };
  }

  const snapProgressTo = Math.abs(currentProgress - targetTo) > 0.002 ? targetTo : undefined;
  const remainingHoldMs = Math.max(350, fullHoldMs * (1 - clampedHeld));
  return {
    isResume: true,
    startFrom: targetTo,
    targetTo,
    snapProgressTo,
    initialStage: 'holding',
    effectiveMoveMs: 0,
    fullHoldMs,
    remainingHoldMs,
    initialHeldRatio: clampedHeld,
    initialSpan: prevRun.initialSpan,
    shouldTriggerArrivalPulseOnStart: false,
  };
}

const EMPTY_RUN_STATE: StepRunState = {
  stepKey: '',
  entered: false,
  stage: 'holding',
  heldRatio: 0,
  initialSpan: 1,
  manualScrubbed: false,
};

export function useSolutionPlayer({
  script,
  active,
  autoPlayRequestSeq,
  initialDelayMs = 0,
  voiceEnabled,
  voice = 'xiaoxiao',
  currentProgress,
  onSetProgress,
  onSetCameraPreset,
  onApplySlicePatch,
  onSetSelectedCubeFace,
}: UseSolutionPlayerOptions) {
  const [stepIndex, setStepIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isFinished, setIsFinished] = useState(false);
  const [phase, setPhase] = useState<'moving' | 'holding'>('holding');
  const [speed, setSpeedState] = useState<PlaybackSpeed>(1);
  const [pulseSeq, setPulseSeq] = useState(1);
  const [holdCountdownMs, setHoldCountdownMs] = useState<number | null>(null);

  const progressRef = useRef(currentProgress);
  progressRef.current = currentProgress;

  const stepRunRef = useRef<StepRunState>({ ...EMPTY_RUN_STATE });

  const callbacksRef = useRef({
    onSetProgress,
    onSetCameraPreset,
    onApplySlicePatch,
    onSetSelectedCubeFace,
  });
  callbacksRef.current = {
    onSetProgress,
    onSetCameraPreset,
    onApplySlicePatch,
    onSetSelectedCubeFace,
  };

  const voiceEnabledRef = useRef(voiceEnabled);
  voiceEnabledRef.current = voiceEnabled;

  const voiceRef = useRef<TtsVoice>(voice);
  voiceRef.current = voice;

  const speechDoneRef = useRef(true);
  const spokenStepKeyRef = useRef<string>('');
  const spokenVoiceRef = useRef<TtsVoice>(voice);
  const speechCompletedKeyRef = useRef<string>('');
  const activePacingRef = useRef<StepPacingController | null>(null);

  const notifyAudioEnded = useCallback(() => {
    speechDoneRef.current = true;
    if (spokenStepKeyRef.current) {
      speechCompletedKeyRef.current = `${spokenStepKeyRef.current}@${spokenVoiceRef.current}`;
    }
    const pacing = activePacingRef.current;
    if (pacing) {
      pacing.notifyAudioEnded(performance.now());
      setHoldCountdownMs(Math.round(pacing.getState().activeHoldTargetMs));
    }
  }, []);

  const setSpeed = useCallback((nextSpeed: PlaybackSpeed) => {
    setSpeedState(nextSpeed);
    ttsClient.setRate(nextSpeed);
  }, []);

  useEffect(() => {
    ttsClient.setRate(speed);
  }, [speed]);

  const cancelSpeech = useCallback(() => {
    speechDoneRef.current = true;
    spokenStepKeyRef.current = '';
    ttsClient.stop();
  }, []);

  useEffect(() => {
    return () => {
      ttsClient.stop();
    };
  }, []);

  const speakStepAt = useCallback(
    (idx: number, rate: PlaybackSpeed, activeVoice: TtsVoice) => {
      cancelSpeech();
      const step = script.steps[idx];
      if (!voiceEnabledRef.current || !step) {
        speechDoneRef.current = true;
        return;
      }
      const stepUniqueKey = `${script.key}#${idx}`;
      const completionToken = `${stepUniqueKey}@${activeVoice}`;
      spokenStepKeyRef.current = stepUniqueKey;
      spokenVoiceRef.current = activeVoice;
      speechDoneRef.current = false;

      ttsClient.speak(step.text, {
        voice: activeVoice,
        rate,
        onEnd: () => {
          speechDoneRef.current = true;
          speechCompletedKeyRef.current = completionToken;
          const pacing = activePacingRef.current;
          if (pacing) {
            pacing.notifyAudioEnded(performance.now());
            setHoldCountdownMs(Math.round(pacing.getState().activeHoldTargetMs));
          }
        },
      });

      const nextStep = script.steps[idx + 1];
      if (nextStep) {
        void ttsClient.prefetch(nextStep.text, activeVoice);
      }
    },
    [cancelSpeech, script.key, script.steps]
  );

  // Pre-fetch step 0 & step 1 into memory Blob cache when entering explain mode or changing voice
  useEffect(() => {
    if (!active) return;
    const s0 = script.steps[0];
    const s1 = script.steps[1];
    if (s0) {
      void ttsClient.prefetch(s0.text, voice);
    }
    if (voiceEnabled && s1) {
      void ttsClient.prefetch(s1.text, voice);
    }
  }, [active, voiceEnabled, voice, script.key, script.steps]);

  const applyCumulativeSideEffects = useCallback(
    (targetIdx: number) => {
      const fx = resolveCumulativeStepSideEffects(script.steps, targetIdx);
      if (fx.camera !== undefined) {
        callbacksRef.current.onSetCameraPreset(fx.camera);
      }
      if (fx.slicePatch !== undefined) {
        callbacksRef.current.onApplySlicePatch(fx.slicePatch);
      }
      if (fx.hasSelectFace) {
        callbacksRef.current.onSetSelectedCubeFace(fx.selectFace ?? null);
      }
    },
    [script.steps]
  );

  const applyDirectStepSideEffects = useCallback((step: SolutionStep | undefined) => {
    if (!step) return;
    if (step.camera) {
      callbacksRef.current.onSetCameraPreset(step.camera);
    }
    if (step.slicePatch) {
      callbacksRef.current.onApplySlicePatch(step.slicePatch);
    }
    if (step.selectFace !== undefined) {
      callbacksRef.current.onSetSelectedCubeFace(step.selectFace);
    }
  }, []);

  // Reset to step 0 when script.key changes while in explain mode
  const prevScriptKeyRef = useRef<string>('');
  useEffect(() => {
    if (!active) {
      cancelSpeech();
      setIsPlaying(false);
      return;
    }
    if (prevScriptKeyRef.current !== script.key) {
      prevScriptKeyRef.current = script.key;
      cancelSpeech();
      speechCompletedKeyRef.current = '';
      stepRunRef.current = { ...EMPTY_RUN_STATE };
      setStepIndex(0);
      setIsFinished(false);
      setHoldCountdownMs(null);
      const first = script.steps[0];
      if (first) {
        applyCumulativeSideEffects(0);
        const initProg = resolveInitialStepProgress(first);
        progressRef.current = initProg;
        callbacksRef.current.onSetProgress(initProg);
        setPhase(first.moveMs > 0 && Math.abs(first.to - initProg) > 0.004 ? 'moving' : 'holding');
        setPulseSeq((n) => n + 1);
      }
    }
  }, [active, script.key, script.steps, applyCumulativeSideEffects, cancelSpeech]);

  // Handle autoplay trigger (scan_modal entry or switching into 🎬 动画讲解)
  const handledAutoPlaySeqRef = useRef(0);
  useEffect(() => {
    if (!active || autoPlayRequestSeq <= handledAutoPlaySeqRef.current) return;
    handledAutoPlaySeqRef.current = autoPlayRequestSeq;
    prevScriptKeyRef.current = script.key;
    cancelSpeech();
    speechCompletedKeyRef.current = '';
    stepRunRef.current = { ...EMPTY_RUN_STATE };
    setStepIndex(0);
    setIsFinished(false);
    setHoldCountdownMs(null);

    const first = script.steps[0];
    if (first) {
      applyCumulativeSideEffects(0);
      const initProg = resolveInitialStepProgress(first);
      progressRef.current = initProg;
      callbacksRef.current.onSetProgress(initProg);
    }

    if (initialDelayMs > 0) {
      setIsPlaying(false);
      const timer = window.setTimeout(() => {
        setPulseSeq((n) => n + 1);
        setIsPlaying(true);
      }, initialDelayMs);
      return () => window.clearTimeout(timer);
    } else {
      setPulseSeq((n) => n + 1);
      setIsPlaying(true);
    }
  }, [
    active,
    autoPlayRequestSeq,
    initialDelayMs,
    script.key,
    script.steps,
    applyCumulativeSideEffects,
    cancelSpeech,
  ]);

  // Speak immediately if user toggles voice ON or switches voice while playing; cancel if toggled OFF or paused
  useEffect(() => {
    activePacingRef.current?.setVoiceActive(voiceEnabled && active && isPlaying, performance.now());
    if (!voiceEnabled || !active || !isPlaying) {
      cancelSpeech();
      return;
    }
    const step = script.steps[stepIndex];
    if (!step) return;
    const stepUniqueKey = `${script.key}#${stepIndex}`;
    const completionToken = `${stepUniqueKey}@${voice}`;
    if (
      (spokenStepKeyRef.current !== stepUniqueKey || spokenVoiceRef.current !== voice) &&
      speechCompletedKeyRef.current !== completionToken
    ) {
      speakStepAt(stepIndex, speed, voice);
    }
  }, [
    voiceEnabled,
    voice,
    active,
    isPlaying,
    stepIndex,
    script.key,
    script.steps,
    speed,
    speakStepAt,
    cancelSpeech,
  ]);

  // Core rAF state machine for the current step when isPlaying === true
  useEffect(() => {
    if (!active || !isPlaying) return;
    const step = script.steps[stepIndex];
    if (!step) {
      setIsPlaying(false);
      setIsFinished(true);
      return;
    }

    const stepUniqueKey = `${script.key}#${stepIndex}`;
    const plan = planStepPlayback({
      step,
      stepKey: stepUniqueKey,
      currentProgress: progressRef.current,
      speed,
      prevRun: stepRunRef.current,
    });

    if (!plan.isResume) {
      applyDirectStepSideEffects(step);
    }

    if (plan.snapProgressTo !== undefined) {
      progressRef.current = plan.snapProgressTo;
      callbacksRef.current.onSetProgress(plan.snapProgressTo);
    }

    const completionToken = `${stepUniqueKey}@${voiceRef.current}`;
    const startTs = performance.now();
    const pacing = createStepPacingController({
      plan,
      keyMoment: Boolean(step.keyMoment),
      voiceActive: voiceEnabledRef.current,
      startTs,
      audioAlreadyEnded:
        voiceEnabledRef.current && speechCompletedKeyRef.current === completionToken,
    });
    activePacingRef.current = pacing;

    if (
      voiceEnabledRef.current &&
      (spokenStepKeyRef.current !== stepUniqueKey || spokenVoiceRef.current !== voiceRef.current) &&
      speechCompletedKeyRef.current !== completionToken
    ) {
      speakStepAt(stepIndex, speed, voiceRef.current);
    }

    const initialStage = pacing.getState().stage;
    stepRunRef.current = {
      stepKey: stepUniqueKey,
      entered: true,
      stage: initialStage,
      heldRatio: plan.initialHeldRatio,
      initialSpan: plan.initialSpan,
      manualScrubbed: false,
    };

    setPhase(initialStage);
    if (initialStage === 'holding') {
      setHoldCountdownMs(Math.round(pacing.getState().activeHoldTargetMs));
    } else {
      setHoldCountdownMs(null);
    }
    if (plan.shouldTriggerArrivalPulseOnStart) {
      setPulseSeq((n) => n + 1);
    }

    let rafId = 0;
    let cancelled = false;

    const tick = (now: number) => {
      if (cancelled) return;
      const res = pacing.tick(now);

      if (res.stage === 'moving') {
        progressRef.current = res.progress;
        callbacksRef.current.onSetProgress(res.progress);
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      if (res.enteredHoldingJustNow) {
        progressRef.current = res.progress;
        callbacksRef.current.onSetProgress(res.progress);
        stepRunRef.current.stage = 'holding';
        stepRunRef.current.heldRatio = 0;
        setPhase('holding');
        setHoldCountdownMs(Math.round(res.activeHoldDurationMs));
        // Trigger the 3-flash spotlight burst right upon arrival!
        setPulseSeq((n) => n + 1);
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      // Holding phase: accumulate heldRatio so pause/resume continues smoothly without restarting hold
      stepRunRef.current.heldRatio = Math.min(
        1,
        stepRunRef.current.heldRatio + res.heldRatioDelta
      );

      if (res.shouldAdvance) {
        speechDoneRef.current = true;
        if (stepIndex < script.steps.length - 1) {
          spokenStepKeyRef.current = '';
          setStepIndex((idx) => idx + 1);
        } else {
          setIsPlaying(false);
          setIsFinished(true);
        }
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      if (activePacingRef.current === pacing) {
        activePacingRef.current = null;
      }
      window.cancelAnimationFrame(rafId);
    };
  }, [
    active,
    isPlaying,
    stepIndex,
    speed,
    script.key,
    script.steps,
    applyDirectStepSideEffects,
    speakStepAt,
  ]);

  // Manual step navigation (works both while playing and while paused)
  const jumpToStep = useCallback(
    (targetIdx: number, keepPlaying?: boolean) => {
      const clamped = Math.max(0, Math.min(script.steps.length - 1, targetIdx));
      const targetStep = script.steps[clamped];
      if (!targetStep) return;

      cancelSpeech();
      const targetKey = `${script.key}#${clamped}`;
      speechCompletedKeyRef.current = '';
      setIsFinished(false);
      setStepIndex(clamped);

      const willPlay = keepPlaying ?? isPlaying;
      setIsPlaying(willPlay);

      // Restore cumulative camera / slicePatch / selectFace up to `clamped`
      applyCumulativeSideEffects(clamped);

      if (!willPlay) {
        // Paused step jump: immediately show end state of that step and flash its spotlight!
        progressRef.current = targetStep.to;
        callbacksRef.current.onSetProgress(targetStep.to);
        stepRunRef.current = {
          stepKey: targetKey,
          entered: true,
          stage: 'holding',
          heldRatio: 0,
          initialSpan: Math.max(
            Math.abs(targetStep.to - (targetStep.from ?? targetStep.to)),
            0.001
          ),
          manualScrubbed: false,
        };
        setPhase('holding');
        setHoldCountdownMs(null);
        setPulseSeq((n) => n + 1);
      } else {
        // Playing step jump: prepare baseline progress from `targetStep.from` or previous step's `to`
        const baselineProg =
          targetStep.from !== undefined
            ? targetStep.from
            : clamped > 0
              ? script.steps[clamped - 1].to
              : targetStep.to;
        progressRef.current = baselineProg;
        callbacksRef.current.onSetProgress(baselineProg);
        stepRunRef.current = { ...EMPTY_RUN_STATE };
      }
    },
    [script.key, script.steps, isPlaying, cancelSpeech, applyCumulativeSideEffects]
  );

  const replay = useCallback(() => {
    const first = script.steps[0];
    cancelSpeech();
    speechCompletedKeyRef.current = '';
    stepRunRef.current = { ...EMPTY_RUN_STATE };
    setStepIndex(0);
    setIsFinished(false);
    setHoldCountdownMs(null);
    if (first) {
      applyCumulativeSideEffects(0);
      const initProg = resolveInitialStepProgress(first);
      progressRef.current = initProg;
      callbacksRef.current.onSetProgress(initProg);
    }
    setPulseSeq((n) => n + 1);
    setIsPlaying(true);
  }, [script.steps, cancelSpeech, applyCumulativeSideEffects]);

  const play = useCallback(() => {
    if (isFinished) {
      replay();
      return;
    }
    setIsPlaying(true);
  }, [isFinished, replay]);

  const pause = useCallback(() => {
    cancelSpeech();
    setIsPlaying(false);
    setPhase('holding');
  }, [cancelSpeech]);

  const prevStep = useCallback(() => {
    jumpToStep(stepIndex - 1);
  }, [jumpToStep, stepIndex]);

  const nextStep = useCallback(() => {
    jumpToStep(stepIndex + 1);
  }, [jumpToStep, stepIndex]);

  const pauseOnManualScrub = useCallback(() => {
    stepRunRef.current.manualScrubbed = true;
    if (isPlaying) {
      cancelSpeech();
      setIsPlaying(false);
      setPhase('holding');
    }
  }, [isPlaying, cancelSpeech]);

  const currentStep: SolutionStep | undefined = script.steps[stepIndex] ?? script.steps[0];

  const stageSpotlight: StageSpotlight | null = useMemo(() => {
    if (!active || !currentStep?.spotlight) return null;
    return {
      ...currentStep.spotlight,
      phase,
      pulseKey: `${script.key}-${stepIndex}-${phase}-${pulseSeq}`,
    };
  }, [active, currentStep, phase, script.key, stepIndex, pulseSeq]);

  const activeHoldDurationMs =
    holdCountdownMs ??
    (currentStep ? Math.max(800, Math.round(currentStep.holdMs / speed)) : 2600);

  return {
    stepIndex,
    totalSteps: script.steps.length,
    currentStep,
    isPlaying,
    isFinished,
    phase,
    speed,
    setSpeed,
    stageSpotlight,
    activeHoldDurationMs,
    pulseSeq,
    play,
    pause,
    replay,
    prevStep,
    nextStep,
    jumpToStep,
    pauseOnManualScrub,
    notifyAudioEnded,
  };
}
