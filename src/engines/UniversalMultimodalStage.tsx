import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { MultimodalLessonSpec } from '../core/multimodalSpecAdapter';
import { ttsClient, TtsPlaybackStatus, TtsVoice } from '../core/ttsClient';
import { WhiteboardTutorView } from './multimodal/WhiteboardTutorView';
import { Planar25DView } from './multimodal/Planar25DView';
import { Spatial3DView } from './multimodal/Spatial3DView';
import { StoryCinemaView } from './multimodal/StoryCinemaView';

const FOUR_STEP_TABS = [
  { idx: 0, circled: '①', label: '① 审题' },
  { idx: 1, circled: '②', label: '② 思路' },
  { idx: 2, circled: '③', label: '③ 推演' },
  { idx: 3, circled: '④', label: '④ 巩固' },
] as const;

export const DEFAULT_MULTIMODAL_TTS_VOICE: TtsVoice = 'xiaohe';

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

/* ============================================================================
 * Sleek 42px Horizontal Mini AI Teacher Bar (Shared Across All 4 Modes)
 * ============================================================================ */

const MiniTeacherBar: React.FC<{
  activeStep: number;
  voiceEnabled: boolean;
  ttsStatus: TtsPlaybackStatus;
  audioEnded: boolean;
  onReplayStep: () => void;
}> = ({ activeStep, voiceEnabled, ttsStatus, audioEnded, onReplayStep }) => {
  const isPlaying = voiceEnabled && ttsStatus === 'playing';
  const isLoading = voiceEnabled && ttsStatus === 'loading';
  const stepCircled = FOUR_STEP_TABS[Math.min(3, Math.max(0, activeStep))].circled;

  const statusText = !voiceEnabled
    ? '已静音 · 点右上角开启'
    : isLoading
      ? '准备语音…'
      : isPlaying
        ? `正在讲第 ${stepCircled} 步…`
        : audioEnded
          ? '本步讲完'
          : `第 ${stepCircled} 步就绪`;

  return (
    <div
      data-testid="mini-teacher-bar"
      data-speaking={isPlaying ? 'true' : 'false'}
      style={{
        height: 44,
        background: '#ffffff',
        borderRadius: 12,
        border: isPlaying ? '1px solid #bfdbfe' : '1px solid #e2e8f0',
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
          className={isPlaying ? 'pb-mini-halo' : undefined}
          style={{
            width: 32,
            height: 32,
            borderRadius: '50%',
            background: 'linear-gradient(135deg, #ffedd5 0%, #fed7aa 100%)',
            border: isPlaying ? '1.5px solid #2563eb' : '1px solid #fdba74',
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
                height: isPlaying ? `${Math.round(h * 13)}px` : '4px',
                borderRadius: 999,
                background: isPlaying ? '#2563eb' : isLoading ? '#f59e0b' : '#cbd5e1',
                transition: 'height 0.2s ease, background-color 0.2s ease',
                animation: isPlaying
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
            color: isPlaying ? '#1d4ed8' : isLoading ? '#b45309' : '#64748b',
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
 * Main Minimalist 4-Step Heuristic Multimodal Stage
 * ============================================================================ */

export interface UniversalMultimodalStageProps {
  spec: MultimodalLessonSpec;
  voiceEnabled: boolean;
  ttsVoice?: TtsVoice;
  onOpenFollowUpQuiz?: () => void;
}

export const UniversalMultimodalStage: React.FC<UniversalMultimodalStageProps> = ({
  spec,
  voiceEnabled,
  ttsVoice = DEFAULT_MULTIMODAL_TTS_VOICE,
  onOpenFollowUpQuiz,
}) => {
  const [activeStep, setActiveStep] = useState<number>(0);
  const [stepRunNonce, setStepRunNonce] = useState<number>(0);
  const [quizSolved, setQuizSolved] = useState<boolean>(false);

  const [audioDurationMs, setAudioDurationMs] = useState<number | null>(null);
  const [audioStarted, setAudioStarted] = useState<boolean>(false);
  const [audioEnded, setAudioEnded] = useState<boolean>(false);

  const ttsStatus = useSyncExternalStore(
    ttsClient.subscribe,
    ttsClient.getStatus,
    ttsClient.getStatus
  );

  const specKey = `${spec.render_mode}|${spec.title}|${spec.stem}`;
  const prevSpecKeyRef = useRef<string>(specKey);

  // Reset cleanly only when switching to another problem (avoid double-triggering on initial mount!)
  useEffect(() => {
    if (prevSpecKeyRef.current === specKey) return;
    prevSpecKeyRef.current = specKey;
    setActiveStep(0);
    setQuizSolved(false);
    setAudioDurationMs(null);
    setAudioStarted(false);
    setAudioEnded(false);
    setStepRunNonce((n) => n + 1);
  }, [specKey]);

  const activeStepSpeech = useMemo(
    () => buildStepSpeechText(spec, activeStep, quizSolved),
    [spec, activeStep, quizSolved]
  );

  const nextStepSpeech = useMemo(
    () => (activeStep < 3 ? buildStepSpeechText(spec, activeStep + 1, false) : ''),
    [spec, activeStep]
  );

  // Warm Step 1 (index 1) immediately on first open when voiceEnabled is true for 0ms step transition
  useEffect(() => {
    if (!voiceEnabled || activeStep !== 0) return;
    const step1Speech = buildStepSpeechText(spec, 1, false);
    if (step1Speech) {
      void ttsClient.prefetch(step1Speech, ttsVoice);
    }
  }, [voiceEnabled, activeStep, spec, ttsVoice]);

  // Lockstep voice narration + prefetch next step
  useEffect(() => {
    setAudioDurationMs(null);
    setAudioStarted(false);
    setAudioEnded(false);

    if (!voiceEnabled) {
      ttsClient.stop();
      return;
    }

    let cancelled = false;
    ttsClient.speak(activeStepSpeech, {
      voice: ttsVoice,
      onStart: (meta) => {
        if (cancelled) return;
        setAudioStarted(true);
        if (meta.durationMs !== null) {
          setAudioDurationMs(meta.durationMs);
        }
      },
      onDuration: (durationMs) => {
        if (cancelled) return;
        setAudioDurationMs(durationMs);
      },
      onEnd: () => {
        if (cancelled) return;
        setAudioEnded(true);
      },
    });

    if (nextStepSpeech) {
      void ttsClient.prefetch(nextStepSpeech, ttsVoice);
    }

    return () => {
      cancelled = true;
      ttsClient.stop();
    };
  }, [voiceEnabled, activeStepSpeech, nextStepSpeech, stepRunNonce, ttsVoice]);

  const goStep = useCallback((nextIdx: number) => {
    const clamped = Math.max(0, Math.min(3, nextIdx));
    setActiveStep(clamped);
    setStepRunNonce((n) => n + 1);
  }, []);

  /** Replays ONLY the current step (resets current step animation/handwriting + voice in lockstep!) */
  const handleReplayCurrentStep = useCallback(() => {
    setStepRunNonce((n) => n + 1);
  }, []);

  const handleQuizAttempt = useCallback(
    (_correct: boolean, feedback: string) => {
      if (voiceEnabled) {
        ttsClient.speak(feedback, { voice: ttsVoice });
      }
    },
    [voiceEnabled, ttsVoice]
  );

  return (
    <div
      data-testid="universal-multimodal-stage"
      data-render-mode={spec.render_mode}
      data-tts-status={ttsStatus}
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
              onClick={() => goStep(st.idx)}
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

      {/* 2. Unified Sleek 42px Mini AI Teacher Bar (Shared Across All 4 Modes) */}
      <MiniTeacherBar
        activeStep={activeStep}
        voiceEnabled={voiceEnabled}
        ttsStatus={ttsStatus}
        audioEnded={audioEnded}
        onReplayStep={handleReplayCurrentStep}
      />

      {/* 3. Single Optimal Mode Stage (No Redundant Mode Switching!) */}
      {spec.render_mode === 'whiteboard_tutor' && (
        <WhiteboardTutorView
          spec={spec}
          activeStep={activeStep}
          stepRunNonce={stepRunNonce}
          quizSolved={quizSolved}
          onQuizSolved={() => setQuizSolved(true)}
          onQuizAttempt={handleQuizAttempt}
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
          quizSolved={quizSolved}
          onQuizSolved={() => setQuizSolved(true)}
          onQuizAttempt={handleQuizAttempt}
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
          onQuizSolved={() => setQuizSolved(true)}
          onQuizAttempt={handleQuizAttempt}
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
          quizSolved={quizSolved}
          onQuizSolved={() => setQuizSolved(true)}
          onQuizAttempt={handleQuizAttempt}
          voiceEnabled={voiceEnabled}
          ttsStatus={ttsStatus}
          audioDurationMs={audioDurationMs}
          audioStarted={audioStarted}
          onRequestStepChange={goStep}
        />
      )}

      {/* 4. Minimal Bottom Bar: Only Left "重播本步" + Right Primary CTA */}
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
          data-testid="multimodal-replay-step-btn"
          onClick={handleReplayCurrentStep}
          style={{
            border: '1px solid #cbd5e1',
            background: '#ffffff',
            color: '#475569',
            borderRadius: 10,
            padding: '8px 13px',
            fontSize: 12.5,
            fontWeight: 700,
            cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >
          ↺ 重播本步
        </button>

        {activeStep < 3 ? (
          <button
            type="button"
            data-testid="multimodal-continue-btn"
            onClick={() => goStep(activeStep + 1)}
            style={{
              border: 'none',
              background: 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)',
              color: '#ffffff',
              borderRadius: 10,
              padding: '9px 18px',
              fontSize: 13,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
              boxShadow: '0 4px 12px rgba(37, 99, 235, 0.22)',
            }}
          >
            继续第 {activeStep + 2} 步 →
          </button>
        ) : (
          onOpenFollowUpQuiz && (
            <button
              type="button"
              data-testid="multimodal-followup-quiz-btn"
              onClick={onOpenFollowUpQuiz}
              style={{
                border: 'none',
                background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
                color: '#ffffff',
                borderRadius: 10,
                padding: '9px 18px',
                fontSize: 13,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                boxShadow: '0 4px 12px rgba(5, 150, 105, 0.22)',
              }}
            >
              🏆 巩固一题
            </button>
          )
        )}
      </div>
    </div>
  );
};

export default UniversalMultimodalStage;
