import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { MultimodalLessonSpec } from '../core/multimodalSpecAdapter';
import { RENDER_MODE_CATALOG } from '../core/renderModeRouter';
import { ttsClient, TtsVoice } from '../core/ttsClient';
import { WhiteboardTutorView } from './multimodal/WhiteboardTutorView';
import { Planar25DView } from './multimodal/Planar25DView';
import { Spatial3DView } from './multimodal/Spatial3DView';
import { StoryCinemaView } from './multimodal/StoryCinemaView';

const FOUR_THINKING_STEPS = [
  { idx: 0, icon: '🔍', label: '① 读懂题意', color: '#2563eb', bg: '#eff6ff' },
  { idx: 1, icon: '💡', label: '② 破题思路', color: '#d97706', bg: '#fffbeb' },
  { idx: 2, icon: '✏️', label: '③ 分步推演', color: '#059669', bg: '#ecfdf5' },
  { idx: 3, icon: '🎯', label: '④ 考考你', color: '#db2777', bg: '#fdf2f8' },
] as const;

export interface UniversalMultimodalStageProps {
  spec: MultimodalLessonSpec;
  voiceEnabled: boolean;
  onToggleVoice: () => void;
  ttsVoice?: TtsVoice;
  hasLiveGen3D?: boolean;
  onSwitchToClassic3D?: () => void;
  onSwitchToExplore?: () => void;
  onOpenFollowUpQuiz?: () => void;
}

export const UniversalMultimodalStage: React.FC<UniversalMultimodalStageProps> = ({
  spec,
  voiceEnabled,
  onToggleVoice,
  ttsVoice = 'xiaoxiao',
  hasLiveGen3D = false,
  onSwitchToClassic3D,
  onSwitchToExplore,
  onOpenFollowUpQuiz,
}) => {
  const [activeStep, setActiveStep] = useState<number>(0);
  const [stepRunNonce, setStepRunNonce] = useState<number>(0);
  const [quizSolved, setQuizSolved] = useState<boolean>(false);

  // Reset to Step ① cleanly when switching to a different problem
  useEffect(() => {
    setActiveStep(0);
    setQuizSolved(false);
    setStepRunNonce((n) => n + 1);
  }, [spec.stem, spec.title, spec.render_mode]);

  const modeMeta = useMemo(
    () =>
      RENDER_MODE_CATALOG.find((m) => m.category === spec.render_mode) ??
      RENDER_MODE_CATALOG[0],
    [spec.render_mode]
  );

  const modeIcon =
    spec.render_mode === 'whiteboard_tutor'
      ? '✍️'
      : spec.render_mode === 'planar_25d'
        ? '📐'
        : spec.render_mode === 'spatial_3d'
          ? '🧊'
          : '🎬';

  // Build crisp teacher narration script for the active step
  const activeStepSpeech = useMemo(() => {
    const g = spec.thinking_guide;
    if (activeStep === 0) return `第一步，读懂题意。${g.step1_understand}`;
    if (activeStep === 1) return `第二步，破题思路。${g.step2_breakthrough}`;
    if (activeStep === 2) return `第三步，分步推演。${g.step3_derivation.join('。')}`;
    return quizSolved
      ? `总结口诀：${g.step4_takeaway}`
      : `第四步，老师考考你：${spec.quiz.prompt}`;
  }, [activeStep, quizSolved, spec]);

  // Voice narration synced to step transitions via Popbook ttsClient
  useEffect(() => {
    if (!voiceEnabled) {
      ttsClient.stop();
      return;
    }
    ttsClient.speak(activeStepSpeech, { voice: ttsVoice });
    return () => {
      ttsClient.stop();
    };
  }, [voiceEnabled, activeStepSpeech, stepRunNonce, ttsVoice]);

  const goStep = useCallback((nextIdx: number) => {
    const clamped = Math.max(0, Math.min(3, nextIdx));
    setActiveStep(clamped);
    setStepRunNonce((n) => n + 1);
  }, []);

  const handleReplay = useCallback(() => {
    setQuizSolved(false);
    setActiveStep(0);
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
      style={{
        padding: '10px 10px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        background: 'linear-gradient(180deg, #f8fafc 0%, #ffffff 100%)',
      }}
    >
      {/* Top Persistent 4-Step Thinking Scaffold Navigation Bar */}
      <div
        data-testid="thinking-scaffold-nav"
        style={{
          background: '#ffffff',
          borderRadius: 14,
          border: `1.5px solid ${modeMeta.borderColor}`,
          padding: '9px 10px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          boxShadow: '0 4px 14px rgba(15, 23, 42, 0.05)',
        }}
      >
        {/* Row 1: Mode Badge + Voice Toggle + Step Playback Controls */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span
              style={{
                fontSize: 11.5,
                fontWeight: 900,
                background: modeMeta.badgeBg,
                color: modeMeta.badgeColor,
                border: `1px solid ${modeMeta.borderColor}`,
                borderRadius: 999,
                padding: '2px 9px',
                whiteSpace: 'nowrap',
              }}
            >
              {modeIcon} {modeMeta.shortLabel}
            </span>
            <span style={{ fontSize: 11.5, fontWeight: 800, color: '#64748b' }}>
              四步启发式名师思路
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="multimodal-voice-toggle"
              onClick={onToggleVoice}
              style={{
                border: voiceEnabled ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                background: voiceEnabled ? '#eff6ff' : '#ffffff',
                color: voiceEnabled ? '#1d4ed8' : '#475569',
                borderRadius: 999,
                padding: '4px 10px',
                fontSize: 11.5,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                whiteSpace: 'nowrap',
              }}
            >
              {voiceEnabled ? '🔊 AI 老师讲题：开' : '🔇 AI 老师讲题：关'}
            </button>
            <button
              type="button"
              data-testid="multimodal-prev-step-btn"
              disabled={activeStep <= 0}
              onClick={() => goStep(activeStep - 1)}
              style={{
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                color: activeStep <= 0 ? '#94a3b8' : '#334155',
                borderRadius: 8,
                padding: '4px 8px',
                fontSize: 11.5,
                fontWeight: 800,
                cursor: activeStep <= 0 ? 'not-allowed' : 'pointer',
                fontFamily: 'inherit',
              }}
            >
              ◀ 上一步
            </button>
            <button
              type="button"
              data-testid="multimodal-next-step-btn"
              disabled={activeStep >= 3}
              onClick={() => goStep(activeStep + 1)}
              style={{
                border: 'none',
                background:
                  activeStep >= 3
                    ? '#e2e8f0'
                    : 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)',
                color: activeStep >= 3 ? '#94a3b8' : '#ffffff',
                borderRadius: 8,
                padding: '4px 10px',
                fontSize: 11.5,
                fontWeight: 800,
                cursor: activeStep >= 3 ? 'not-allowed' : 'pointer',
                fontFamily: 'inherit',
              }}
            >
              下一步 ▶
            </button>
            <button
              type="button"
              data-testid="multimodal-replay-btn"
              onClick={handleReplay}
              style={{
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                color: '#334155',
                borderRadius: 8,
                padding: '4px 8px',
                fontSize: 11.5,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              ↺ 重播
            </button>
          </div>
        </div>

        {/* Row 2: 4 Clickable Thinking Step Pills */}
        <div
          role="tablist"
          aria-label="四步解题思路导航"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
            gap: 5,
          }}
        >
          {FOUR_THINKING_STEPS.map((st) => {
            const active = activeStep === st.idx;
            const visited = activeStep > st.idx;
            return (
              <button
                key={st.idx}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`thinking-step-pill-${st.idx}`}
                onClick={() => goStep(st.idx)}
                style={{
                  border: active
                    ? `1.5px solid ${st.color}`
                    : visited
                      ? '1px solid #cbd5e1'
                      : '1px solid #e2e8f0',
                  background: active ? st.color : visited ? st.bg : '#f8fafc',
                  color: active ? '#ffffff' : visited ? st.color : '#475569',
                  borderRadius: 9,
                  padding: '5px 3px',
                  fontSize: 11,
                  fontWeight: 900,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 1.5,
                  lineHeight: 1.25,
                  boxShadow: active ? '0 3px 10px rgba(15, 23, 42, 0.14)' : 'none',
                  transition: 'all 0.15s ease',
                }}
              >
                <span style={{ fontSize: 12.5 }}>{st.icon}</span>
                <span>{st.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Dynamic Render-Mode Stage */}
      {spec.render_mode === 'whiteboard_tutor' && (
        <WhiteboardTutorView
          spec={spec}
          activeStep={activeStep}
          stepRunNonce={stepRunNonce}
          quizSolved={quizSolved}
          onQuizSolved={() => setQuizSolved(true)}
          onQuizAttempt={handleQuizAttempt}
        />
      )}

      {spec.render_mode === 'planar_25d' && (
        <Planar25DView
          spec={spec}
          activeStep={activeStep}
          quizSolved={quizSolved}
          onQuizSolved={() => setQuizSolved(true)}
          onQuizAttempt={handleQuizAttempt}
        />
      )}

      {spec.render_mode === 'spatial_3d' && (
        <Spatial3DView
          spec={spec}
          activeStep={activeStep}
          quizSolved={quizSolved}
          onQuizSolved={() => setQuizSolved(true)}
          onQuizAttempt={handleQuizAttempt}
          hasLiveGen3D={hasLiveGen3D}
          onSwitchToClassic3D={onSwitchToClassic3D}
        />
      )}

      {spec.render_mode === 'story_cinema' && (
        <StoryCinemaView
          spec={spec}
          activeStep={activeStep}
          quizSolved={quizSolved}
          onQuizSolved={() => setQuizSolved(true)}
          onQuizAttempt={handleQuizAttempt}
        />
      )}

      {/* Bottom Compact Action Strip (Next Step / Classic 3D / Explore / Quiz) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 8,
          background: '#f8fafc',
          borderRadius: 12,
          border: '1px solid #e2e8f0',
          padding: '8px 11px',
        }}
      >
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {onSwitchToClassic3D && (
            <button
              type="button"
              data-testid="multimodal-goto-classic3d-btn"
              onClick={onSwitchToClassic3D}
              style={{
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                color: '#334155',
                borderRadius: 8,
                padding: '5px 10px',
                fontSize: 12,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              {hasLiveGen3D ? '✨ 查看 3D 情景模型' : '🧊 切经典 3D 教具台'}
            </button>
          )}
          {onSwitchToExplore && (
            <button
              type="button"
              data-testid="multimodal-goto-explore-btn"
              onClick={onSwitchToExplore}
              style={{
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                color: '#334155',
                borderRadius: 8,
                padding: '5px 10px',
                fontSize: 12,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              🧩 自己动手探究
            </button>
          )}
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {activeStep < 3 ? (
            <button
              type="button"
              onClick={() => goStep(activeStep + 1)}
              style={{
                border: 'none',
                background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                color: '#ffffff',
                borderRadius: 9,
                padding: '6px 14px',
                fontSize: 12.5,
                fontWeight: 900,
                cursor: 'pointer',
                fontFamily: 'inherit',
                boxShadow: '0 4px 12px rgba(5, 150, 105, 0.24)',
              }}
            >
              继续第 {activeStep + 2} 步 →
            </button>
          ) : (
            onOpenFollowUpQuiz && (
              <button
                type="button"
                onClick={onOpenFollowUpQuiz}
                style={{
                  border: 'none',
                  background: 'linear-gradient(135deg, #ec4899 0%, #db2777 100%)',
                  color: '#ffffff',
                  borderRadius: 9,
                  padding: '6px 14px',
                  fontSize: 12.5,
                  fontWeight: 900,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                🏆 做一道同类巩固题
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
};

export default UniversalMultimodalStage;
