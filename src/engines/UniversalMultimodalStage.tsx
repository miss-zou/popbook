import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { MultimodalLessonSpec } from '../core/multimodalSpecAdapter';
import {
  createTeachingChoreographerController,
  TeachingChoreographerController,
  TeachingChoreography,
} from '../core/teachingChoreographer';
import { SpeakOptions, ttsClient, TtsPlaybackStatus, TtsVoice } from '../core/ttsClient';
import { WhiteboardTutorView } from './multimodal/WhiteboardTutorView';
import { Planar25DView } from './multimodal/Planar25DView';
import { Spatial3DView } from './multimodal/Spatial3DView';
import { StoryCinemaView } from './multimodal/StoryCinemaView';
import { AvCompiledMultimodalStage } from './multimodal/AvCompiledMultimodalStage';
import { isV31Pipeline } from '../config/featureFlags';
import type { BtpV31Bundle } from '../core/btp/btpTypes';

const FOUR_STEP_TABS = [
  { idx: 0, circled: '①', label: '① 审题' },
  { idx: 1, circled: '②', label: '② 思路' },
  { idx: 2, circled: '③', label: '③ 推演' },
  { idx: 3, circled: '④', label: '④ 巩固' },
] as const;

export const DEFAULT_MULTIMODAL_TTS_VOICE: TtsVoice = 'xiaohe';
export const AUTO_ADVANCE_VOICED_PAUSE_MS = 850;
export const AUTO_ADVANCE_MUTED_PAUSE_MS = 1500;
export const DEFAULT_VISUAL_SETTLE_MS = 2200;

export function buildStepSpeechText(
  spec: MultimodalLessonSpec,
  stepIdx: number,
  quizSolved: boolean
): string {
  const g = spec.thinking_guide;
  if (stepIdx === 0) return `我们先来看看这道题。${g.step1_understand}`;
  if (stepIdx === 1) return `这道题的关键思路是，${g.step2_breakthrough}`;
  if (stepIdx === 2) return `我们一步一步来算。${g.step3_derivation.join('。')}`;
  return quizSolved
    ? `真棒！记住这个小口诀，${g.step4_takeaway}`
    : `现在老师考考你，${spec.quiz.prompt}`;
}

export function getAutoAdvanceDelayMs(params: {
  isPlaying: boolean;
  activeStep: number;
  voiceEnabled: boolean;
  audioEnded: boolean;
  visualDone: boolean;
}): number | null {
  if (!params.isPlaying || params.activeStep >= 3) return null;
  if (!params.visualDone) return null;
  if (params.voiceEnabled) {
    return params.audioEnded ? AUTO_ADVANCE_VOICED_PAUSE_MS : null;
  }
  return AUTO_ADVANCE_MUTED_PAUSE_MS;
}

export function resolveMiniTeacherStatus(params: {
  activeStep: number;
  isPlaying: boolean;
  isAdvancingSoon: boolean;
  voiceEnabled: boolean;
  ttsStatus: TtsPlaybackStatus;
  audioEnded: boolean;
}): string {
  const stepCircled = FOUR_STEP_TABS[Math.min(3, Math.max(0, params.activeStep))].circled;
  if (!params.isPlaying && params.activeStep < 3) {
    return '已暂停 · 点下方继续';
  }
  if (params.isAdvancingSoon) {
    return '即将进入下一步…';
  }
  if (!params.voiceEnabled) {
    return '已静音 · 点右上角开启';
  }
  if (params.ttsStatus === 'loading') {
    return '准备语音…';
  }
  if (params.ttsStatus === 'playing') {
    return `正在讲第 ${stepCircled} 步…`;
  }
  if (params.audioEnded) {
    return '本步讲完';
  }
  return `第 ${stepCircled} 步就绪`;
}

/* ============================================================================
 * Continuous Auto-Play State Machine (Single Source of Truth for Runtime & Tests)
 * ============================================================================ */

export interface MultimodalTtsAdapter {
  speak: (rawText: string, options?: SpeakOptions) => void;
  stop: () => void;
  prefetch: (rawText: string, voice?: TtsVoice) => Promise<void>;
}

export interface MultimodalAutoPlaySnapshot {
  activeStep: number;
  stepRunNonce: number;
  isPlaying: boolean;
  quizSolved: boolean;
  visualDone: boolean;
  audioDurationMs: number | null;
  audioStarted: boolean;
  audioEnded: boolean;
  isAdvancingSoon: boolean;
}

export interface MultimodalAutoPlayController {
  getSnapshot: () => MultimodalAutoPlaySnapshot;
  subscribe: (listener: () => void) => () => void;
  start: () => void;
  dispose: () => void;
  syncProps: (next: {
    spec: MultimodalLessonSpec;
    voiceEnabled: boolean;
    ttsVoice: TtsVoice;
  }) => void;
  notifyVisualDone: () => void;
  pause: () => void;
  resume: () => void;
  togglePlayPause: () => void;
  replayFromStart: () => void;
  replayCurrentStep: () => void;
  goStep: (nextIdx: number) => void;
  markQuizSolved: () => void;
  handleQuizAttempt: (correct: boolean, feedback: string) => void;
}

function makeSpecKey(spec: MultimodalLessonSpec): string {
  return `${spec.render_mode}|${spec.title}|${spec.stem}`;
}

export function createMultimodalAutoPlayController(init: {
  spec: MultimodalLessonSpec;
  voiceEnabled: boolean;
  ttsVoice: TtsVoice;
  tts?: MultimodalTtsAdapter;
}): MultimodalAutoPlayController {
  const tts: MultimodalTtsAdapter = init.tts ?? ttsClient;

  let currentSpec = init.spec;
  let currentSpecKey = makeSpecKey(init.spec);
  let currentVoiceEnabled = init.voiceEnabled;
  let currentTtsVoice = init.ttsVoice;

  let snapshot: MultimodalAutoPlaySnapshot = {
    activeStep: 0,
    stepRunNonce: 0,
    isPlaying: true,
    quizSolved: false,
    visualDone: false,
    audioDurationMs: null,
    audioStarted: false,
    audioEnded: false,
    isAdvancingSoon: false,
  };

  let started = false;
  let runSeq = 0;
  let autoAdvanceTimer: ReturnType<typeof setTimeout> | null = null;
  let visualFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();

  const emit = () => {
    listeners.forEach((fn) => fn());
  };

  const updateSnapshot = (patch: Partial<MultimodalAutoPlaySnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    emit();
  };

  const clearAutoAdvanceTimer = () => {
    if (autoAdvanceTimer !== null) {
      clearTimeout(autoAdvanceTimer);
      autoAdvanceTimer = null;
    }
  };

  const clearVisualFallbackTimer = () => {
    if (visualFallbackTimer !== null) {
      clearTimeout(visualFallbackTimer);
      visualFallbackTimer = null;
    }
  };

  const clearAllTimers = () => {
    clearAutoAdvanceTimer();
    clearVisualFallbackTimer();
  };

  const evaluateAutoAdvance = (expectedRunSeq: number) => {
    if (!started || expectedRunSeq !== runSeq) return;
    const delayMs = getAutoAdvanceDelayMs({
      isPlaying: snapshot.isPlaying,
      activeStep: snapshot.activeStep,
      voiceEnabled: currentVoiceEnabled,
      audioEnded: snapshot.audioEnded,
      visualDone: snapshot.visualDone,
    });

    if (delayMs === null) {
      clearAutoAdvanceTimer();
      if (snapshot.isAdvancingSoon) {
        updateSnapshot({ isAdvancingSoon: false });
      }
      return;
    }

    if (autoAdvanceTimer !== null) return;
    updateSnapshot({ isAdvancingSoon: true });
    autoAdvanceTimer = setTimeout(() => {
      autoAdvanceTimer = null;
      if (!started || expectedRunSeq !== runSeq) return;
      if (!snapshot.isPlaying || snapshot.activeStep >= 3) {
        updateSnapshot({ isAdvancingSoon: false });
        return;
      }
      enterStep(snapshot.activeStep + 1, false);
    }, delayMs);
  };

  const scheduleFallbackVisualTimerIfNeeded = (expectedRunSeq: number) => {
    clearVisualFallbackTimer();
    if (!started || !snapshot.isPlaying || snapshot.activeStep >= 3) return;
    const isCallbackDrivenPlanar =
      currentSpec.render_mode === 'planar_25d' &&
      (currentSpec.subtype === 'group_multiples' ||
        currentSpec.subtype === 'object_action' ||
        currentSpec.subtype === 'dynamic_scene' ||
        currentSpec.subtype === 'interactive_sandbox');
    const needsFallbackTimer =
      (currentSpec.render_mode === 'planar_25d' && !isCallbackDrivenPlanar) ||
      currentSpec.render_mode === 'spatial_3d';
    if (!needsFallbackTimer) return;

    visualFallbackTimer = setTimeout(() => {
      visualFallbackTimer = null;
      if (!started || expectedRunSeq !== runSeq || !snapshot.isPlaying) return;
      if (!snapshot.visualDone) {
        updateSnapshot({ visualDone: true });
      }
      evaluateAutoAdvance(expectedRunSeq);
    }, DEFAULT_VISUAL_SETTLE_MS);
  };

  const startStepVoiceAndPrefetch = (expectedRunSeq: number) => {
    if (!started) return;
    if (!currentVoiceEnabled || !snapshot.isPlaying) {
      tts.stop();
      return;
    }

    const activeSpeech = buildStepSpeechText(
      currentSpec,
      snapshot.activeStep,
      snapshot.quizSolved
    );
    const nextSpeech =
      snapshot.activeStep < 3
        ? buildStepSpeechText(currentSpec, snapshot.activeStep + 1, false)
        : '';

    tts.speak(activeSpeech, {
      voice: currentTtsVoice,
      onStart: (meta) => {
        if (!started || expectedRunSeq !== runSeq) return;
        updateSnapshot({
          audioStarted: true,
          audioDurationMs: meta.durationMs !== null ? meta.durationMs : snapshot.audioDurationMs,
        });
      },
      onDuration: (durationMs) => {
        if (!started || expectedRunSeq !== runSeq) return;
        updateSnapshot({ audioDurationMs: durationMs });
      },
      onEnd: () => {
        if (!started || expectedRunSeq !== runSeq) return;
        updateSnapshot({ audioEnded: true });
        evaluateAutoAdvance(expectedRunSeq);
      },
    });

    if (nextSpeech) {
      void tts.prefetch(nextSpeech, currentTtsVoice);
    }
  };

  const enterStep = (nextStepIdx: number, forcePlaying: boolean) => {
    clearAllTimers();
    runSeq += 1;
    const mySeq = runSeq;
    const clamped = Math.max(0, Math.min(3, nextStepIdx));
    const nextPlaying = forcePlaying ? true : snapshot.isPlaying;

    updateSnapshot({
      activeStep: clamped,
      stepRunNonce: snapshot.stepRunNonce + 1,
      isPlaying: nextPlaying,
      visualDone: false,
      audioDurationMs: null,
      audioStarted: false,
      audioEnded: false,
      isAdvancingSoon: false,
    });

    if (started) {
      startStepVoiceAndPrefetch(mySeq);
      scheduleFallbackVisualTimerIfNeeded(mySeq);
    }
  };

  const controller: MultimodalAutoPlayController = {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start: () => {
      if (started) return;
      started = true;
      runSeq += 1;
      const mySeq = runSeq;
      startStepVoiceAndPrefetch(mySeq);
      scheduleFallbackVisualTimerIfNeeded(mySeq);
    },
    dispose: () => {
      started = false;
      runSeq += 1;
      clearAllTimers();
      tts.stop();
    },
    syncProps: ({ spec, voiceEnabled, ttsVoice }) => {
      const nextKey = makeSpecKey(spec);
      const specChanged = nextKey !== currentSpecKey;
      const voiceChanged = voiceEnabled !== currentVoiceEnabled;
      const voiceModelChanged = ttsVoice !== currentTtsVoice;

      currentSpec = spec;
      currentSpecKey = nextKey;
      currentVoiceEnabled = voiceEnabled;
      currentTtsVoice = ttsVoice;

      if (specChanged) {
        clearAllTimers();
        runSeq += 1;
        const mySeq = runSeq;
        updateSnapshot({
          activeStep: 0,
          stepRunNonce: snapshot.stepRunNonce + 1,
          isPlaying: true,
          quizSolved: false,
          visualDone: false,
          audioDurationMs: null,
          audioStarted: false,
          audioEnded: false,
          isAdvancingSoon: false,
        });
        if (started) {
          startStepVoiceAndPrefetch(mySeq);
          scheduleFallbackVisualTimerIfNeeded(mySeq);
        }
        return;
      }

      if (!started) return;

      if (voiceChanged) {
        clearAutoAdvanceTimer();
        runSeq += 1;
        const mySeq = runSeq;
        updateSnapshot({
          audioDurationMs: null,
          audioStarted: false,
          audioEnded: false,
          isAdvancingSoon: false,
        });
        if (!currentVoiceEnabled) {
          tts.stop();
          scheduleFallbackVisualTimerIfNeeded(mySeq);
          evaluateAutoAdvance(mySeq);
        } else if (snapshot.isPlaying) {
          startStepVoiceAndPrefetch(mySeq);
          scheduleFallbackVisualTimerIfNeeded(mySeq);
        }
        return;
      }

      if (voiceModelChanged && currentVoiceEnabled && snapshot.isPlaying) {
        clearAutoAdvanceTimer();
        runSeq += 1;
        const mySeq = runSeq;
        updateSnapshot({
          audioDurationMs: null,
          audioStarted: false,
          audioEnded: false,
          isAdvancingSoon: false,
        });
        startStepVoiceAndPrefetch(mySeq);
        scheduleFallbackVisualTimerIfNeeded(mySeq);
      }
    },
    notifyVisualDone: () => {
      if (!started || !snapshot.isPlaying) return;
      if (!snapshot.visualDone) {
        updateSnapshot({ visualDone: true });
      }
      evaluateAutoAdvance(runSeq);
    },
    pause: () => {
      clearAllTimers();
      runSeq += 1;
      tts.stop();
      updateSnapshot({
        isPlaying: false,
        isAdvancingSoon: false,
      });
    },
    resume: () => {
      enterStep(snapshot.activeStep, true);
    },
    togglePlayPause: () => {
      if (snapshot.activeStep >= 3) {
        enterStep(0, true);
        return;
      }
      if (snapshot.isPlaying) {
        controller.pause();
      } else {
        controller.resume();
      }
    },
    replayFromStart: () => {
      enterStep(0, true);
    },
    replayCurrentStep: () => {
      enterStep(snapshot.activeStep, true);
    },
    goStep: (nextIdx) => {
      enterStep(nextIdx, false);
    },
    markQuizSolved: () => {
      clearAutoAdvanceTimer();
      runSeq += 1;
      const mySeq = runSeq;
      updateSnapshot({
        quizSolved: true,
        isPlaying: true,
        audioDurationMs: null,
        audioStarted: false,
        audioEnded: false,
        isAdvancingSoon: false,
      });
      if (started && currentVoiceEnabled) {
        startStepVoiceAndPrefetch(mySeq);
      }
    },
    handleQuizAttempt: (correct, feedback) => {
      // On correct answer, markQuizSolved() immediately speaks the warm takeaway口诀;
      // on wrong attempt, gently read the retry hint without duplicating calls.
      if (!correct && currentVoiceEnabled) {
        tts.speak(feedback, { voice: currentTtsVoice });
      }
    },
  };

  return controller;
}

/* ============================================================================
 * Sleek 44px Horizontal Mini AI Teacher Bar (Shared Across All 4 Modes)
 * ============================================================================ */

const MiniTeacherBar: React.FC<{
  activeStep: number;
  isPlaying: boolean;
  isAdvancingSoon: boolean;
  voiceEnabled: boolean;
  ttsStatus: TtsPlaybackStatus;
  audioEnded: boolean;
  statusOverride?: string;
  onReplayStep: () => void;
}> = ({
  activeStep,
  isPlaying,
  isAdvancingSoon,
  voiceEnabled,
  ttsStatus,
  audioEnded,
  statusOverride,
  onReplayStep,
}) => {
  const isSpeakingNow = isPlaying && voiceEnabled && ttsStatus === 'playing';
  const isLoading = isPlaying && voiceEnabled && ttsStatus === 'loading';
  const statusText =
    statusOverride ||
    resolveMiniTeacherStatus({
      activeStep,
      isPlaying,
      isAdvancingSoon,
      voiceEnabled,
      ttsStatus,
      audioEnded,
    });

  return (
    <div
      data-testid="mini-teacher-bar"
      data-speaking={isSpeakingNow ? 'true' : 'false'}
      style={{
        height: 44,
        background: '#ffffff',
        borderRadius: 12,
        border: isSpeakingNow
          ? '1px solid #bfdbfe'
          : isAdvancingSoon
            ? '1px solid #93c5fd'
            : '1px solid #e2e8f0',
        padding: '0 10px',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        boxShadow: '0 1px 4px rgba(15, 23, 42, 0.04)',
      }}
    >
      {/* Left: 32x32 Minimal Modern Teacher Avatar + Name */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        <div
          className={isSpeakingNow ? 'pb-mini-halo' : undefined}
          style={{
            width: 32,
            height: 32,
            borderRadius: '50%',
            background: 'linear-gradient(135deg, #ffedd5 0%, #fed7aa 100%)',
            border: isSpeakingNow ? '1.5px solid #2563eb' : '1px solid #fdba74',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            flexShrink: 0,
            transition: 'border-color 0.2s ease',
          }}
        >
          {/* Minimalist flat modern portrait icon (zero cartoony mouth!) */}
          <svg viewBox="0 0 36 36" width="32" height="32" aria-label="林老师">
            <circle cx="18" cy="18" r="18" fill="none" />
            <path d="M 8 36 C 9 27, 27 27, 28 36 Z" fill="#f97316" />
            <circle cx="18" cy="15.5" r="7.5" fill="#ffe4c4" />
            <path
              d="M 10.5 14 C 11 7.5, 25 7.5, 25.5 14 C 23 11.2, 20.5 10.8, 18 11.3 C 15.5 11.8, 12.8 11.5, 10.5 14 Z"
              fill="#432818"
            />
            <circle cx="15" cy="16" r="2.3" fill="none" stroke="#78350f" strokeWidth="1.1" />
            <circle cx="21" cy="16" r="2.3" fill="none" stroke="#78350f" strokeWidth="1.1" />
            <line x1="17.3" y1="16" x2="18.7" y2="16" stroke="#78350f" strokeWidth="1.1" />
            <circle cx="15" cy="16" r="0.9" fill="#1e293b" />
            <circle cx="21" cy="16" r="0.9" fill="#1e293b" />
            <path
              d="M 15.8 19.6 Q 18 21.1 20.2 19.6"
              fill="none"
              stroke="#9a3412"
              strokeWidth="1.2"
              strokeLinecap="round"
            />
          </svg>
        </div>
        <span style={{ fontSize: 12.5, fontWeight: 800, color: '#0f172a', whiteSpace: 'nowrap' }}>
          林老师
        </span>
      </div>

      {/* Center: 4 Sleek Waveform Bars + One Ultra-Short Status Phrase */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 7,
          flex: 1,
          minWidth: 0,
          overflow: 'hidden',
        }}
      >
        <div
          data-testid="mini-teacher-wave"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 2.5,
            height: 14,
            flexShrink: 0,
          }}
        >
          {[0.45, 0.95, 0.65, 0.85].map((h, i) => (
            <span
              key={i}
              style={{
                width: 2.5,
                height: isSpeakingNow ? `${Math.round(h * 13)}px` : '4px',
                borderRadius: 999,
                background: isSpeakingNow
                  ? '#2563eb'
                  : isLoading
                    ? '#f59e0b'
                    : isAdvancingSoon
                      ? '#3b82f6'
                      : '#cbd5e1',
                transition: 'height 0.2s ease, background-color 0.2s ease',
                animation: isSpeakingNow
                  ? `pbTutorWaveBar ${0.44 + i * 0.11}s ease-in-out infinite`
                  : 'none',
              }}
            />
          ))}
        </div>
        <span
          data-testid="mini-teacher-status"
          style={{
            fontSize: 12,
            fontWeight: 700,
            color:
              !isPlaying && activeStep < 3
                ? '#b45309'
                : isSpeakingNow || isAdvancingSoon
                  ? '#1d4ed8'
                  : isLoading
                    ? '#b45309'
                    : '#64748b',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {statusText}
        </span>
      </div>

      {/* Right: Compact Replay Current Step Button */}
      <button
        type="button"
        data-testid="mini-teacher-replay-btn"
        onClick={onReplayStep}
        style={{
          border: '1px solid #e2e8f0',
          background: '#f8fafc',
          color: '#475569',
          borderRadius: 999,
          padding: '4px 9px',
          fontSize: 11.5,
          fontWeight: 700,
          cursor: 'pointer',
          fontFamily: 'inherit',
          whiteSpace: 'nowrap',
          flexShrink: 0,
        }}
      >
        ↺ 重听
      </button>
    </div>
  );
};

/* ============================================================================
 * Main Minimalist 4-Step Heuristic Multimodal Stage (Default Hands-Free Auto-Play)
 * ============================================================================ */

export interface UniversalMultimodalStageProps {
  spec: MultimodalLessonSpec;
  voiceEnabled: boolean;
  ttsVoice?: TtsVoice;
  onOpenFollowUpQuiz?: () => void;
  isLoadingFollowUpQuiz?: boolean;
}

/* ============================================================================
 * Choreographed v2 Stage (Segmented-Beat Real Audio Clock + PopbookBridge v2)
 * ============================================================================ */

const ChoreographedMultimodalStage: React.FC<
  UniversalMultimodalStageProps & { choreography: TeachingChoreography }
> = ({
  spec,
  choreography,
  voiceEnabled,
  ttsVoice = DEFAULT_MULTIMODAL_TTS_VOICE,
  onOpenFollowUpQuiz,
  isLoadingFollowUpQuiz = false,
}) => {
  const [choreo] = useState<TeachingChoreographerController>(() =>
    createTeachingChoreographerController({
      choreography,
      voiceEnabled,
      ttsVoice,
      takeawayText: spec.thinking_guide.step4_takeaway,
    })
  );

  const state = useSyncExternalStore(
    choreo.subscribe,
    choreo.getSnapshot,
    choreo.getSnapshot
  );

  const ttsStatus = useSyncExternalStore(
    ttsClient.subscribe,
    ttsClient.getStatus,
    ttsClient.getStatus
  );

  useEffect(() => {
    choreo.start();
    return () => choreo.dispose();
  }, [choreo]);

  useEffect(() => {
    choreo.syncProps({
      choreography,
      voiceEnabled,
      ttsVoice,
      takeawayText: spec.thinking_guide.step4_takeaway,
    });
  }, [choreo, choreography, voiceEnabled, ttsVoice, spec.thinking_guide.step4_takeaway]);

  const beats = choreography.beats;
  const currentBeat = beats[Math.min(state.beatIndex, Math.max(0, beats.length - 1))] ?? null;
  const totalBeats = beats.length;
  const isLastBeat = state.beatIndex >= totalBeats - 1;

  const stepCircled = FOUR_STEP_TABS[Math.min(3, Math.max(0, state.activeStep))].circled;
  const isContinuousSpeech =
    state.isPlaying &&
    voiceEnabled &&
    !state.userExploring &&
    !state.waitingGate &&
    !state.inThinkingPause;

  const choreoStatusOverride = state.userExploring
    ? '自由探索中 · 点下方回到讲解'
    : state.waitingGate
      ? '轮到你动手操作啦！'
      : state.inThinkingPause
        ? '停一停，想一想…'
        : !state.isPlaying && !isLastBeat
          ? '已暂停 · 点继续从断点播'
          : isContinuousSpeech && ttsStatus !== 'loading'
            ? `正在讲第 ${stepCircled} 步…`
            : undefined;

  return (
    <div
      data-testid="universal-multimodal-stage"
      data-render-mode={spec.render_mode}
      data-choreography="v2"
      data-beat-index={String(state.beatIndex)}
      data-tts-status={ttsStatus}
      data-playing={state.isPlaying ? 'true' : 'false'}
      style={{
        padding: '10px 12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
        background: '#f8fafc',
      }}
    >
      {/* 1. Ultra-Clean 4-Step Compact Progress Bar */}
      <div
        role="tablist"
        aria-label="四步解题进度"
        data-testid="thinking-scaffold-nav"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: 6,
          background: '#eef2f6',
          padding: 4,
          borderRadius: 11,
        }}
      >
        {FOUR_STEP_TABS.map((st) => {
          const active = state.activeStep === st.idx;
          const done = state.activeStep > st.idx;
          return (
            <button
              key={st.idx}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`thinking-step-pill-${st.idx}`}
              onClick={() => choreo.goStep(st.idx)}
              style={{
                border: 'none',
                background: active ? '#ffffff' : 'transparent',
                color: active ? '#0f172a' : done ? '#2563eb' : '#64748b',
                borderRadius: 8,
                padding: '6px 4px',
                fontSize: 12,
                fontWeight: active ? 900 : 700,
                cursor: 'pointer',
                fontFamily: 'inherit',
                whiteSpace: 'nowrap',
                boxShadow: active ? '0 1px 4px rgba(15, 23, 42, 0.08)' : 'none',
                transition: 'all 0.16s ease',
              }}
            >
              {st.label}
            </button>
          );
        })}
      </div>

      {/* 2. Sleek 44px Mini AI Teacher Bar */}
      <MiniTeacherBar
        activeStep={state.activeStep}
        isPlaying={state.isPlaying}
        isAdvancingSoon={state.inThinkingPause}
        voiceEnabled={voiceEnabled}
        ttsStatus={isContinuousSpeech && ttsStatus === 'idle' ? 'playing' : ttsStatus}
        audioEnded={state.audioEnded}
        statusOverride={choreoStatusOverride}
        onReplayStep={choreo.replayCurrentBeat}
      />

      {/* 3. Beat-Level Real-Audio-Clock Timeline Scrubbing Bar */}
      <div
        data-testid="choreo-beat-timeline"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 2px',
        }}
      >
        <div
          style={{
            flex: 1,
            display: 'grid',
            gridTemplateColumns: `repeat(${Math.max(1, totalBeats)}, minmax(0, 1fr))`,
            gap: 4,
            alignItems: 'center',
          }}
        >
          {beats.map((b, idx) => {
            const isPast = idx < state.beatIndex;
            const isCurrent = idx === state.beatIndex;
            const fillPct = isPast
              ? 100
              : isCurrent
                ? Math.round(Math.max(0.06, Math.min(1, state.beatProgress)) * 100)
                : 0;
            return (
              <button
                key={b.id}
                type="button"
                data-testid={`choreo-beat-pill-${idx}`}
                title={`第 ${idx + 1} 拍：${b.caption}`}
                aria-label={`跳到第 ${idx + 1} 句：${b.caption}`}
                onClick={() => choreo.goBeat(idx)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  padding: '6px 0',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                }}
              >
                <span
                  style={{
                    width: '100%',
                    height: isCurrent ? 7 : 5,
                    borderRadius: 999,
                    background: '#dbe4ef',
                    overflow: 'hidden',
                    display: 'block',
                    transition: 'height 0.16s ease',
                  }}
                >
                  <span
                    style={{
                      display: 'block',
                      height: '100%',
                      width: `${fillPct}%`,
                      borderRadius: 999,
                      background: b.interactiveGate
                        ? '#f59e0b'
                        : isCurrent
                          ? 'linear-gradient(90deg, #2563eb 0%, #38bdf8 100%)'
                          : '#2563eb',
                      transition: isCurrent ? 'width 0.08s linear' : 'width 0.16s ease',
                    }}
                  />
                </span>
              </button>
            );
          })}
        </div>
        <span
          style={{
            fontSize: 11,
            fontWeight: 800,
            color: '#64748b',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          {state.beatIndex + 1}/{totalBeats}
        </span>
      </div>

      {/* 4. Interactive Gate Prompt Strip (if waiting for child action!) */}
      {state.waitingGate && (
        <div
          data-testid="choreo-gate-bar"
          style={{
            background: 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)',
            border: '1.5px solid #f59e0b',
            borderRadius: 11,
            padding: '8px 11px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: 12.5, fontWeight: 800, color: '#92400e', lineHeight: 1.4 }}>
            {state.waitingGate.prompt}
          </span>
          <button
            type="button"
            data-testid="choreo-gate-skip-btn"
            onClick={choreo.skipGate}
            style={{
              border: 'none',
              background: '#f59e0b',
              color: '#ffffff',
              borderRadius: 999,
              padding: '5px 11px',
              fontSize: 11.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
              whiteSpace: 'nowrap',
            }}
          >
            {state.waitingGate.skipLabel || '帮我点一下 →'}
          </button>
        </div>
      )}

      {/* 5. Free-Exploration Return Strip */}
      {state.userExploring && (
        <div
          data-testid="choreo-explore-banner"
          style={{
            background: '#eff6ff',
            border: '1px solid #93c5fd',
            borderRadius: 11,
            padding: '7px 11px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <span style={{ fontSize: 12, fontWeight: 700, color: '#1e40af' }}>
            ✨ 自由探索中，你可以随意拖动参数试试看
          </span>
          <button
            type="button"
            data-testid="choreo-resume-guided-btn"
            onClick={choreo.resumeGuidedFromExploration}
            style={{
              border: 'none',
              background: '#2563eb',
              color: '#ffffff',
              borderRadius: 999,
              padding: '5px 11px',
              fontSize: 11.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
              whiteSpace: 'nowrap',
            }}
          >
            ▶ 回到老师讲解
          </button>
        </div>
      )}

      {/* 6. Highlighted Active-Beat Caption Card (Fixed minHeight eliminates vertical canvas jump!) */}
      {currentBeat && (
        <div
          data-testid="choreo-active-caption"
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: 11,
            padding: '8px 12px',
            minHeight: 74,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            gap: 2,
          }}
        >
          <div style={{ fontSize: 12.5, fontWeight: 900, color: '#0f172a', lineHeight: 1.4 }}>
            {currentBeat.caption}
          </div>
          <div style={{ fontSize: 12, fontWeight: 600, color: '#475569', lineHeight: 1.45 }}>
            {currentBeat.narration}
          </div>
        </div>
      )}

      {/* 7. Sandboxed Stage (PopbookSandboxBridge v2 driven by real audio clock!) */}
      <Planar25DView
        spec={spec}
        activeStep={state.activeStep}
        stepRunNonce={state.stepRunNonce}
        isPlaying={state.isPlaying}
        quizSolved={state.quizSolved}
        onQuizSolved={choreo.markQuizSolved}
        onQuizAttempt={choreo.handleQuizAttempt}
        onUserInteracted={choreo.handleUserInteracted}
        voiceEnabled={voiceEnabled}
        ttsStatus={ttsStatus}
        audioDurationMs={state.audioDurationMs}
        audioStarted={state.audioStarted}
        choreographyBeat={currentBeat}
        beatIndex={state.beatIndex}
        totalBeats={totalBeats}
        beatRunNonce={state.beatRunNonce}
        beatProgress={state.beatProgress}
        audioTimeMs={state.audioTimeMs}
        resumeReason={state.resumeReason}
        onGateCompleted={choreo.completeGate}
      />

      {/* 8. Minimal 2-Button Bottom Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          paddingTop: 2,
        }}
      >
        <button
          type="button"
          data-testid="multimodal-play-pause-btn"
          onClick={choreo.togglePlayPause}
          style={{
            border: !isLastBeat && !state.isPlaying ? 'none' : '1px solid #cbd5e1',
            background:
              !isLastBeat && !state.isPlaying
                ? 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)'
                : '#ffffff',
            color: !isLastBeat && !state.isPlaying ? '#ffffff' : '#334155',
            borderRadius: 10,
            padding: '8px 15px',
            fontSize: 12.5,
            fontWeight: 800,
            cursor: 'pointer',
            fontFamily: 'inherit',
            boxShadow:
              !isLastBeat && !state.isPlaying ? '0 4px 12px rgba(37, 99, 235, 0.22)' : 'none',
          }}
        >
          {isLastBeat && !state.isPlaying && state.audioEnded
            ? '↺ 从头再看'
            : state.isPlaying
              ? '⏸ 暂停'
              : '▶ 继续'}
        </button>

        {!isLastBeat ? (
          <button
            type="button"
            data-testid="multimodal-continue-btn"
            onClick={choreo.nextBeat}
            style={{
              border: '1px solid #bfdbfe',
              background: '#eff6ff',
              color: '#1d4ed8',
              borderRadius: 10,
              padding: '8px 15px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            下一句 →
          </button>
        ) : (
          onOpenFollowUpQuiz && (
            <button
              type="button"
              data-testid="multimodal-followup-quiz-btn"
              disabled={isLoadingFollowUpQuiz}
              onClick={onOpenFollowUpQuiz}
              style={{
                border: 'none',
                background: isLoadingFollowUpQuiz
                  ? 'linear-gradient(135deg, #64748b 0%, #475569 100%)'
                  : 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
                color: '#ffffff',
                borderRadius: 10,
                padding: '9px 16px',
                fontSize: 13,
                fontWeight: 800,
                cursor: isLoadingFollowUpQuiz ? 'wait' : 'pointer',
                opacity: isLoadingFollowUpQuiz ? 0.9 : 1,
                fontFamily: 'inherit',
                boxShadow: '0 4px 12px rgba(5, 150, 105, 0.22)',
              }}
            >
              {isLoadingFollowUpQuiz ? '✨ 正在为你出一道同类新题…' : '🏆 做一道同类巩固题'}
            </button>
          )
        )}
      </div>
    </div>
  );
};

const LegacyFourStepMultimodalStage: React.FC<UniversalMultimodalStageProps> = ({
  spec,
  voiceEnabled,
  ttsVoice = DEFAULT_MULTIMODAL_TTS_VOICE,
  onOpenFollowUpQuiz,
  isLoadingFollowUpQuiz = false,
}) => {
  const [controller] = useState<MultimodalAutoPlayController>(() =>
    createMultimodalAutoPlayController({
      spec,
      voiceEnabled,
      ttsVoice,
    })
  );

  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot
  );

  const ttsStatus = useSyncExternalStore(
    ttsClient.subscribe,
    ttsClient.getStatus,
    ttsClient.getStatus
  );

  useEffect(() => {
    controller.start();
    return () => controller.dispose();
  }, [controller]);

  useEffect(() => {
    controller.syncProps({ spec, voiceEnabled, ttsVoice });
  }, [controller, spec, voiceEnabled, ttsVoice]);

  const {
    activeStep,
    stepRunNonce,
    isPlaying,
    quizSolved,
    audioDurationMs,
    audioStarted,
    audioEnded,
    isAdvancingSoon,
  } = state;

  return (
    <div
      data-testid="universal-multimodal-stage"
      data-render-mode={spec.render_mode}
      data-tts-status={ttsStatus}
      data-playing={isPlaying ? 'true' : 'false'}
      style={{
        padding: '10px 12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        background: '#f8fafc',
      }}
    >
      {/* 1. Ultra-Clean 4-Step Compact Progress Bar */}
      <div
        role="tablist"
        aria-label="四步解题进度"
        data-testid="thinking-scaffold-nav"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
          gap: 6,
          background: '#eef2f6',
          padding: 4,
          borderRadius: 11,
        }}
      >
        {FOUR_STEP_TABS.map((st) => {
          const active = activeStep === st.idx;
          const done = activeStep > st.idx;
          return (
            <button
              key={st.idx}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`thinking-step-pill-${st.idx}`}
              onClick={() => controller.goStep(st.idx)}
              style={{
                border: 'none',
                background: active ? '#ffffff' : 'transparent',
                color: active ? '#0f172a' : done ? '#2563eb' : '#64748b',
                borderRadius: 8,
                padding: '6px 4px',
                fontSize: 12,
                fontWeight: active ? 900 : 700,
                cursor: 'pointer',
                fontFamily: 'inherit',
                whiteSpace: 'nowrap',
                boxShadow: active ? '0 1px 4px rgba(15, 23, 42, 0.08)' : 'none',
                transition: 'all 0.16s ease',
              }}
            >
              {st.label}
            </button>
          );
        })}
      </div>

      {/* 2. Unified Sleek 44px Mini AI Teacher Bar (Shared Across All 4 Modes) */}
      <MiniTeacherBar
        activeStep={activeStep}
        isPlaying={isPlaying}
        isAdvancingSoon={isAdvancingSoon}
        voiceEnabled={voiceEnabled}
        ttsStatus={ttsStatus}
        audioEnded={audioEnded}
        onReplayStep={controller.replayCurrentStep}
      />

      {/* 3. Single Optimal Mode Stage (No Redundant Mode Switching!) */}
      {spec.render_mode === 'whiteboard_tutor' && (
        <WhiteboardTutorView
          spec={spec}
          activeStep={activeStep}
          stepRunNonce={stepRunNonce}
          isPlaying={isPlaying}
          quizSolved={quizSolved}
          onQuizSolved={controller.markQuizSolved}
          onQuizAttempt={controller.handleQuizAttempt}
          onStepVisualDone={controller.notifyVisualDone}
          voiceEnabled={voiceEnabled}
          ttsStatus={ttsStatus}
          audioDurationMs={audioDurationMs}
          audioStarted={audioStarted}
        />
      )}

      {spec.render_mode === 'planar_25d' && (
        <Planar25DView
          spec={spec}
          activeStep={activeStep}
          stepRunNonce={stepRunNonce}
          isPlaying={isPlaying}
          quizSolved={quizSolved}
          onQuizSolved={controller.markQuizSolved}
          onQuizAttempt={controller.handleQuizAttempt}
          onStepVisualDone={controller.notifyVisualDone}
          onUserInteracted={controller.pause}
          voiceEnabled={voiceEnabled}
          ttsStatus={ttsStatus}
          audioDurationMs={audioDurationMs}
          audioStarted={audioStarted}
        />
      )}

      {spec.render_mode === 'spatial_3d' && (
        <Spatial3DView
          spec={spec}
          activeStep={activeStep}
          stepRunNonce={stepRunNonce}
          quizSolved={quizSolved}
          onQuizSolved={controller.markQuizSolved}
          onQuizAttempt={controller.handleQuizAttempt}
          voiceEnabled={voiceEnabled}
          ttsStatus={ttsStatus}
          audioDurationMs={audioDurationMs}
          audioStarted={audioStarted}
        />
      )}

      {spec.render_mode === 'story_cinema' && (
        <StoryCinemaView
          spec={spec}
          activeStep={activeStep}
          stepRunNonce={stepRunNonce}
          isPlaying={isPlaying}
          quizSolved={quizSolved}
          onQuizSolved={controller.markQuizSolved}
          onQuizAttempt={controller.handleQuizAttempt}
          onStepVisualDone={controller.notifyVisualDone}
          voiceEnabled={voiceEnabled}
          ttsStatus={ttsStatus}
          audioDurationMs={audioDurationMs}
          audioStarted={audioStarted}
          onRequestStepChange={controller.goStep}
        />
      )}

      {/* 4. Minimal 2-Button Bottom Bar: Left Pause/Resume/Restart + Right Next/Follow-up */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          paddingTop: 2,
        }}
      >
        <button
          type="button"
          data-testid="multimodal-play-pause-btn"
          onClick={controller.togglePlayPause}
          style={{
            border:
              activeStep < 3 && !isPlaying ? 'none' : '1px solid #cbd5e1',
            background:
              activeStep < 3 && !isPlaying
                ? 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)'
                : '#ffffff',
            color: activeStep < 3 && !isPlaying ? '#ffffff' : '#334155',
            borderRadius: 10,
            padding: '8px 15px',
            fontSize: 12.5,
            fontWeight: 800,
            cursor: 'pointer',
            fontFamily: 'inherit',
            boxShadow:
              activeStep < 3 && !isPlaying
                ? '0 4px 12px rgba(37, 99, 235, 0.22)'
                : 'none',
          }}
        >
          {activeStep >= 3 ? '↺ 从头再看' : isPlaying ? '⏸ 暂停' : '▶ 继续'}
        </button>

        {activeStep < 3 ? (
          <button
            type="button"
            data-testid="multimodal-continue-btn"
            onClick={() => controller.goStep(activeStep + 1)}
            style={{
              border: '1px solid #bfdbfe',
              background: '#eff6ff',
              color: '#1d4ed8',
              borderRadius: 10,
              padding: '8px 15px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            下一步 →
          </button>
        ) : (
          onOpenFollowUpQuiz && (
            <button
              type="button"
              data-testid="multimodal-followup-quiz-btn"
              disabled={isLoadingFollowUpQuiz}
              onClick={onOpenFollowUpQuiz}
              style={{
                border: 'none',
                background: isLoadingFollowUpQuiz
                  ? 'linear-gradient(135deg, #64748b 0%, #475569 100%)'
                  : 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
                color: '#ffffff',
                borderRadius: 10,
                padding: '9px 16px',
                fontSize: 13,
                fontWeight: 800,
                cursor: isLoadingFollowUpQuiz ? 'wait' : 'pointer',
                opacity: isLoadingFollowUpQuiz ? 0.9 : 1,
                fontFamily: 'inherit',
                boxShadow: '0 4px 12px rgba(5, 150, 105, 0.22)',
              }}
            >
              {isLoadingFollowUpQuiz ? '✨ 正在为你出一道同类新题…' : '🏆 做一道同类巩固题'}
            </button>
          )
        )}
      </div>
    </div>
  );
};

export function hydrateSpecFromBtpBundle(
  bundle: BtpV31Bundle, fallback: MultimodalLessonSpec
): MultimodalLessonSpec {
  const { verifiedSolution: sol } = bundle;
  const warm = sol.stage0Warmup;
  const gate = (bundle.sceneArtifact.sceneTree?.interactionGates as Array<{
    prompt?: string; options?: string[]; correctOptionIndex?: number; gentleHint?: string;
  }> | undefined)?.[0];
  const derivation = sol.steps.map((step) =>
    [step.explanation, step.expression, String(step.result)].filter(Boolean).join(' · '));
  return {
    ...fallback,
    title: fallback.title.trim() || warm.coreQuestion || bundle.problemSpec.statementText,
    stem: bundle.problemSpec.statementText,
    answer: sol.finalAnswer.displayText,
    formula_summary: sol.steps.map((step) => step.expression).filter(Boolean).join('；'),
    thinking_guide: {
      key_clues: warm.knownConditions,
      step1_understand: [...warm.knownConditions, warm.coreQuestion].filter(Boolean).join('；'),
      step2_breakthrough: sol.steps[0]?.explanation || fallback.thinking_guide.step2_breakthrough,
      step3_derivation: derivation.length ? derivation : fallback.thinking_guide.step3_derivation,
      step4_takeaway: sol.invariants.join('；') || fallback.thinking_guide.step4_takeaway,
    },
    quiz: gate?.prompt && gate.options?.length ? {
      prompt: gate.prompt, options: gate.options,
      correct_index: gate.correctOptionIndex ?? 0,
      feedback_retry: gate.gentleHint,
    } : fallback.quiz,
    btpBundle: bundle,
  };
}

const LegacyStage: React.FC<UniversalMultimodalStageProps> = (props) => {
  const choreo = props.spec.choreography;
  if (choreo && choreo.version === '2.0' && choreo.beats.length > 0) {
    return <ChoreographedMultimodalStage {...props} choreography={choreo} />;
  }
  return <LegacyFourStepMultimodalStage {...props} />;
};

type ReadyLesson = { bundle: BtpV31Bundle; cacheKey?: string; audioUrl?: string };

type V31Warmup = BtpV31Bundle['verifiedSolution']['stage0Warmup'];
type V31Solution = BtpV31Bundle['verifiedSolution'];

export const V31VerifiedStepsCard: React.FC<{
  spec: MultimodalLessonSpec;
  warmup: V31Warmup | null;
  solution: V31Solution | null;
  onRetry: () => void;
  onOpenFollowUpQuiz?: () => void;
  isLoadingFollowUpQuiz?: boolean;
}> = ({ spec, warmup, solution, onRetry, onOpenFollowUpQuiz, isLoadingFollowUpQuiz }) => {
  const [showStepsAndAnswer, setShowStepsAndAnswer] = useState(false);
  const clues = warmup?.knownConditions?.length ? warmup.knownConditions : (spec.thinking_guide.key_clues ?? []);
  const INTERNAL_STEP_RE = /独立双路结果|条件核验|未核验|内部占位|uncertain/i;
  const cleanSolSteps = (solution?.steps ?? [])
    .filter((step) => !INTERNAL_STEP_RE.test(`${step.explanation ?? ''} ${step.expression ?? ''} ${step.result ?? ''}`))
    .map((step) => [step.explanation, step.expression, step.result]
      .filter((part) => part !== undefined && part !== null && String(part).trim() !== '').join(' · '));
  const steps = cleanSolSteps.length > 0 ? cleanSolSteps
    : (spec.thinking_guide.step3_derivation ?? []).filter((step) => !INTERNAL_STEP_RE.test(step));
  return <section data-testid="v31-verified-steps-card" style={{ padding: 16, borderRadius: 16,
    display: 'flex', flexDirection: 'column', gap: 12, border: '1px solid #dbeafe',
    background: 'linear-gradient(145deg,#eef4ff,#f7f3ff)', color: '#26365f' }}>
    <strong style={{ color: '#5147bb' }}>📘 Bivvia V3.1 · 审题与验证步骤讲义</strong>
    <p>本题包含多问或图表情境，已启用 V3.1 安全图文推演模式。</p>
    <h3>已知条件</h3>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{clues.map((clue, index) =>
      <span key={`${index}-${clue}`} style={{ padding: '6px 9px', background: '#fff', borderRadius: 9,
        border: '1px solid #dbeafe', fontSize: 12 }}>{clue}</span>)}</div>
    <p><strong>核心问题：</strong>{warmup?.coreQuestion || spec.thinking_guide.step1_understand || spec.stem}</p>
    <button type="button" aria-expanded={showStepsAndAnswer}
      onClick={() => setShowStepsAndAnswer((value) => !value)}
      style={{ minHeight: 42, borderRadius: 10, border: '1px solid #93c5fd',
        background: '#fff', color: '#1d4ed8', fontWeight: 800, cursor: 'pointer' }}>
      {showStepsAndAnswer ? '▲ 收起分步推演与参考答案' : '👀 展开分步推演与参考答案'}
    </button>
    {showStepsAndAnswer && <div>
      <h3>分步推演</h3>
      <ol>{steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
      <p><strong>参考答案：</strong>{solution?.finalAnswer?.displayText || spec.answer}</p>
      <p><strong>口诀总结：</strong>{spec.thinking_guide.step4_takeaway}</p>
    </div>}
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      <button type="button" onClick={onRetry} style={{ minHeight: 42, borderRadius: 10,
        padding: '9px 14px', fontSize: 13, fontWeight: 800, cursor: 'pointer', border: 'none',
        background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)', color: '#fff' }}>
        🔄 重新编排声画动画</button>
      {onOpenFollowUpQuiz && <button type="button" onClick={onOpenFollowUpQuiz}
        disabled={isLoadingFollowUpQuiz} style={{ minHeight: 42, borderRadius: 10,
          padding: '9px 14px', fontSize: 13, fontWeight: 800, cursor: 'pointer', border: 'none',
          background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)', color: '#fff' }}>
        {isLoadingFollowUpQuiz ? '✨ 正在生成同类新题…' : '🏆 做一道同类巩固题'}</button>}
    </div>
  </section>;
};

const V31AutoDirectorStage: React.FC<UniversalMultimodalStageProps> = (props) => {
  const stem = props.spec.stem.trim();
  const context = props.spec.thinking_guide?.step2_breakthrough?.trim() || '';
  const answer = props.spec.answer.trim();
  const safeContext = /结合|情境|看图|看表|统计/.test(stem) && context
    ? context.split(/[。；\n]/).map((part) => part.trim()).find((part) =>
      part && (!answer || !part.includes(answer))) || ''
    : '';
  const effectiveStem = safeContext ? `${stem}（已知情境：${safeContext}）` : stem;
  const [status, setStatus] = useState<'checking' | 'generating' | 'ready' | 'fallback'>('checking');
  const [ready, setReady] = useState<ReadyLesson | null>(null);
  const [stage0Warmup, setStage0Warmup] = useState<V31Warmup | null>(null);
  const [verifiedSolution, setVerifiedSolution] = useState<V31Solution | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    ttsClient.stop();
    if (props.spec.btpBundle?.schemaVersion === 'btp.v3.1') return;
    if (!stem) {
      setStatus('fallback');
      return;
    }
    const abort = new AbortController();
    let active = true;
    let settled = false;
    setReady(null);
    setStatus('checking');
    setStage0Warmup(null);
    setVerifiedSolution(null);
    setElapsedSec(0);
    const started = Date.now();
    const timer = setInterval(() => setElapsedSec(Math.floor((Date.now() - started) / 1000)), 1000);
    const fallback = (data?: Record<string, unknown>) => {
      if (!active || settled) return;
      settled = true;
      abort.abort();
      if (data?.stage0Warmup) setStage0Warmup(data.stage0Warmup as V31Warmup);
      if (data?.verifiedSolution) setVerifiedSolution(data.verifiedSolution as V31Solution);
      setStatus('fallback');
    };
    const accept = (data: Record<string, unknown>) => {
      const bundle = data.bundle as BtpV31Bundle | undefined;
      if (!active || settled || bundle?.schemaVersion !== 'btp.v3.1') return false;
      settled = true;
      setReady({ bundle, cacheKey: data.cacheKey as string | undefined,
        audioUrl: data.audioUrl as string | undefined });
      setStatus('ready');
      return true;
    };
    const post = async (path: string) => {
      const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stem: effectiveStem, provider: 'dashscope' }), signal: abort.signal });
      if (!response.ok) throw new Error('lesson request failed');
      return response.json();
    };
    void (async () => {
      try {
        const response = await fetch('/api/v1/v31/lesson/get?stem=' + encodeURIComponent(effectiveStem)
          + '&provider=dashscope', { signal: abort.signal });
        if (response.ok) {
          const data = await response.json();
          if (data.status === 'ok' && accept(data)) return;
        }
        if (!active || settled) return;
        setStatus('generating');
        void post('/api/v1/v31/lesson/stage0').then((data) => {
          if (!active || settled) return;
          if (data.status !== 'stage0_ready') return fallback(data);
          setStage0Warmup(data.stage0Warmup ?? null);
        }).catch(() => fallback());
        void post('/api/v1/v31/lesson/generate').then((data) => {
          if (data.status === 'fallback_verified_steps' || data.status === 'uncertain_fallback') {
            fallback(data);
          } else if (data.status !== 'ok' || !accept(data)) {
            fallback(data);
          }
        }).catch(() => fallback());
      } catch {
        fallback();
      }
    })();
    return () => { active = false; abort.abort(); clearInterval(timer); };
  }, [stem, effectiveStem, retrySeq, props.spec.btpBundle]);

  const lesson = props.spec.btpBundle?.schemaVersion === 'btp.v3.1'
    ? { bundle: props.spec.btpBundle, cacheKey: props.spec.btpCacheKey,
        audioUrl: props.spec.btpAudioUrl } : ready;
  if (lesson && (status === 'ready' || props.spec.btpBundle)) {
    return <AvCompiledMultimodalStage spec={hydrateSpecFromBtpBundle(lesson.bundle, props.spec)}
      btpBundle={lesson.bundle} cacheKey={lesson.cacheKey} audioUrl={lesson.audioUrl}
      pipelineOverride="v31" voiceEnabled={props.voiceEnabled}
      onOpenFollowUpQuiz={props.onOpenFollowUpQuiz}
      isLoadingFollowUpQuiz={props.isLoadingFollowUpQuiz} />;
  }
  if (status === 'fallback') return <V31VerifiedStepsCard spec={props.spec}
    warmup={stage0Warmup} solution={verifiedSolution}
    onRetry={() => setRetrySeq((value) => value + 1)}
    onOpenFollowUpQuiz={props.onOpenFollowUpQuiz}
    isLoadingFollowUpQuiz={props.isLoadingFollowUpQuiz} />;
  return <section data-testid="v31-stage0-loading-card" style={{ padding: 22, borderRadius: 20,
    background: 'linear-gradient(145deg,#eef4ff,#f7f3ff)', color: '#26365f' }}>
    <strong style={{ color: '#5147bb' }}>🎬 Bivvia V3.1 AI 视听导演 · 已编排 {elapsedSec}s</strong>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '18px 0' }}>
      {['① 双路数学验算', '② 40 图元黑板分镜', '③ CosyVoice 逐字对齐与门禁'].map((label, index) =>
        <span key={label} style={{ background: '#fff', borderRadius: 10, padding: '8px 10px' }}>
          {label}{index === 0 && stage0Warmup ? ' ✓ 已锁定' : ''}
        </span>)}
    </div>
    {stage0Warmup && <div>
      <div>已知条件：{stage0Warmup.knownConditions.map((text) =>
        <span key={text} style={{ display: 'inline-block', margin: 4, padding: '5px 9px',
          borderRadius: 20, background: '#fff' }}>{text}</span>)}</div>
      <p><strong>核心问题：</strong>{stage0Warmup.coreQuestion}</p>
      {stage0Warmup.unitReminder && <p>单位提醒：{stage0Warmup.unitReminder}</p>}
    </div>}
  </section>;
};

export const UniversalMultimodalStage: React.FC<UniversalMultimodalStageProps> = (props) => {
  if (props.spec.btpBundle?.schemaVersion === 'btp.v3.1') return <V31AutoDirectorStage {...props} />;
  // Single-clock invariant: when an Audiovisual Compiler V1 plan is attached, ONLY AvCompiledMultimodalStage
  // runs (zero dual clocks; teachingChoreographer & ttsClient.speak are never mounted or invoked).
  if (props.spec.avPlan && props.spec.avPlan.version === 'av_v1') {
    return (
      <AvCompiledMultimodalStage
        spec={props.spec}
        avPlan={props.spec.avPlan}
        voiceEnabled={props.voiceEnabled}
        onOpenFollowUpQuiz={props.onOpenFollowUpQuiz}
        isLoadingFollowUpQuiz={props.isLoadingFollowUpQuiz}
      />
    );
  }
  if (isV31Pipeline()) {
    return <V31AutoDirectorStage {...props} />;
  }
  return <LegacyStage {...props} />;
};

export default UniversalMultimodalStage;
