import React from 'react';
import {
  CheckCircle2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Sparkles,
} from 'lucide-react';
import { SolutionScript, SolutionStep } from '../core/schema';
import { PlaybackSpeed } from '../core/useSolutionPlayer';

const SPEEDS: PlaybackSpeed[] = [0.75, 1, 1.25];

export const SolutionTopBanner: React.FC<{
  steps: SolutionStep[];
  stepIndex: number;
  currentStep: SolutionStep | undefined;
  onJumpToStep: (idx: number) => void;
}> = ({ steps, stepIndex, currentStep, onJumpToStep }) => {
  if (!currentStep) return null;

  return (
    <div
      style={{
        background: 'linear-gradient(180deg, #eff6ff 0%, #f8fafc 100%)',
        borderBottom: '1.5px solid #bfdbfe',
        padding: '6px 10px 8px',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      }}
    >
      {/* N-segment step progress bar */}
      <div style={{ display: 'flex', gap: 3, alignItems: 'center' }}>
        {steps.map((st, idx) => {
          const done = idx < stepIndex;
          const active = idx === stepIndex;
          return (
            <button
              key={st.id}
              type="button"
              title={st.label}
              onClick={() => onJumpToStep(idx)}
              style={{
                flex: 1,
                height: 6,
                border: 'none',
                borderRadius: 999,
                padding: 0,
                cursor: 'pointer',
                background: active ? '#2563eb' : done ? '#60a5fa' : '#cbd5e1',
                transition: 'background 0.2s ease',
              }}
            />
          );
        })}
      </div>

      {/* Verbatim synchronized subtitle card */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
          borderLeft: '4px solid #2563eb',
          paddingLeft: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span
            style={{
              background: '#2563eb',
              color: '#ffffff',
              fontSize: 10.5,
              fontWeight: 800,
              padding: '1px 7px',
              borderRadius: 999,
              whiteSpace: 'nowrap',
            }}
          >
            {currentStep.label}
          </span>
          {currentStep.formula && (
            <span
              style={{
                background: '#fef3c7',
                border: '1px solid #f59e0b',
                color: '#92400e',
                fontSize: 11,
                fontWeight: 900,
                padding: '1px 8px',
                borderRadius: 6,
              }}
            >
              {currentStep.formula}
            </span>
          )}
        </div>

        <div
          style={{
            fontSize: 12.5,
            fontWeight: 700,
            color: '#0f172a',
            lineHeight: 1.44,
          }}
        >
          {currentStep.text}
        </div>
      </div>
    </div>
  );
};

export const SolutionStageOverlay: React.FC<{
  isPlaying: boolean;
  phase: 'moving' | 'holding';
  keyMoment?: boolean;
  holdDurationMs: number;
  /** Exact height of the 3D Canvas so overlay anchors inside the 3D viewport and never overlaps HTML sliders below */
  canvasHeightPx?: number;
  countdownKey: string;
}> = ({ isPlaying, phase, keyMoment, holdDurationMs, canvasHeightPx = 236, countdownKey }) => {
  const showHoldVisual = isPlaying && phase === 'holding';
  if (!showHoldVisual) return null;

  return (
    <>
      {keyMoment && (
        <div
          style={{
            position: 'absolute',
            top: Math.max(40, canvasHeightPx - 30),
            right: 10,
            zIndex: 28,
            background: 'rgba(15, 23, 42, 0.84)',
            color: '#fde047',
            border: '1px solid rgba(250, 204, 21, 0.55)',
            borderRadius: 999,
            padding: '3px 10px',
            fontSize: 11,
            fontWeight: 800,
            whiteSpace: 'nowrap',
            pointerEvents: 'none',
            boxShadow: '0 4px 12px rgba(15, 23, 42, 0.22)',
          }}
        >
          ⏸ 停一停，看清楚
        </div>
      )}

      {/* Subtle bottom countdown bar aligned to the bottom seam of the 3D Canvas */}
      <div
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: Math.max(4, canvasHeightPx - 3.5),
          height: 3.5,
          background: 'rgba(37, 99, 235, 0.14)',
          zIndex: 28,
          overflow: 'hidden',
          pointerEvents: 'none',
        }}
      >
        <div
          key={countdownKey}
          style={{
            width: '100%',
            height: '100%',
            background: keyMoment ? '#f59e0b' : '#2563eb',
            transformOrigin: 'left center',
            animation: `pbHoldCountdown ${holdDurationMs}ms linear 1 forwards`,
          }}
        />
      </div>
    </>
  );
};

export const SolutionBottomPanel: React.FC<{
  script: SolutionScript;
  stepIndex: number;
  isPlaying: boolean;
  isFinished: boolean;
  speed: PlaybackSpeed;
  onSetSpeed: (s: PlaybackSpeed) => void;
  onPlay: () => void;
  onPause: () => void;
  onReplay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onJumpToStep: (idx: number) => void;
  onSwitchToExplore: () => void;
  onOpenFollowUpQuiz: () => void;
}> = ({
  script,
  stepIndex,
  isPlaying,
  isFinished,
  speed,
  onSetSpeed,
  onPlay,
  onPause,
  onReplay,
  onPrev,
  onNext,
  onJumpToStep,
  onSwitchToExplore,
  onOpenFollowUpQuiz,
}) => {
  const total = script.steps.length;

  return (
    <div style={{ padding: '8px 10px 18px', display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Playback Transport Bar */}
      <div
        style={{
          background: '#f8fafc',
          border: '1px solid #cbd5e1',
          borderRadius: 12,
          padding: '7px 9px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 5,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <button
            type="button"
            disabled={stepIndex <= 0}
            onClick={onPrev}
            title="上一步"
            style={{
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: stepIndex <= 0 ? '#94a3b8' : '#1e293b',
              borderRadius: 8,
              padding: '5px 8px',
              fontSize: 11,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              whiteSpace: 'nowrap',
              cursor: stepIndex <= 0 ? 'not-allowed' : 'pointer',
            }}
          >
            <SkipBack size={13} /> 上一步
          </button>

          {isPlaying ? (
            <button
              type="button"
              onClick={onPause}
              style={{
                border: 'none',
                background: '#2563eb',
                color: '#ffffff',
                borderRadius: 8,
                padding: '6px 11px',
                fontSize: 12,
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                whiteSpace: 'nowrap',
                cursor: 'pointer',
              }}
            >
              <Pause size={14} /> 暂停
            </button>
          ) : isFinished ? (
            <button
              type="button"
              onClick={onReplay}
              style={{
                border: 'none',
                background: '#2563eb',
                color: '#ffffff',
                borderRadius: 8,
                padding: '6px 11px',
                fontSize: 12,
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                whiteSpace: 'nowrap',
                cursor: 'pointer',
              }}
            >
              <RotateCcw size={14} /> 重播讲解
            </button>
          ) : (
            <button
              type="button"
              onClick={onPlay}
              style={{
                border: 'none',
                background: '#2563eb',
                color: '#ffffff',
                borderRadius: 8,
                padding: '6px 11px',
                fontSize: 12,
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                whiteSpace: 'nowrap',
                cursor: 'pointer',
              }}
            >
              <Play size={14} /> {stepIndex === 0 ? '播放讲解' : '继续播放'}
            </button>
          )}

          <button
            type="button"
            disabled={stepIndex >= total - 1}
            onClick={onNext}
            title="下一步"
            style={{
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: stepIndex >= total - 1 ? '#94a3b8' : '#1e293b',
              borderRadius: 8,
              padding: '5px 8px',
              fontSize: 11,
              fontWeight: 700,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              whiteSpace: 'nowrap',
              cursor: stepIndex >= total - 1 ? 'not-allowed' : 'pointer',
            }}
          >
            下一步 <SkipForward size={13} />
          </button>
        </div>

        {/* Speed chips + Step counter */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto' }}>
          {SPEEDS.map((sp) => (
            <button
              key={sp}
              type="button"
              onClick={() => onSetSpeed(sp)}
              style={{
                border: '1px solid #cbd5e1',
                background: speed === sp ? '#1e293b' : '#ffffff',
                color: speed === sp ? '#ffffff' : '#475569',
                borderRadius: 6,
                padding: '3px 6px',
                fontSize: 10.5,
                fontWeight: 800,
                cursor: 'pointer',
              }}
            >
              {sp}x
            </button>
          ))}
          <span
            style={{
              fontSize: 11,
              fontWeight: 800,
              color: '#475569',
              marginLeft: 3,
              whiteSpace: 'nowrap',
            }}
          >
            第 {stepIndex + 1}/{total} 步
          </span>
        </div>
      </div>

      {/* Completion Callout Card: only show after playback finishes or when paused on final step */}
      {(isFinished || (!isPlaying && stepIndex === total - 1)) && (
        <div
          style={{
            background: '#f0fdf4',
            border: '1.5px solid #86efac',
            borderRadius: 12,
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 800, color: '#14532d', lineHeight: 1.5 }}>
            ✅ <strong>本题完整答案：</strong>
            {script.answerText}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <button
              type="button"
              onClick={onSwitchToExplore}
              style={{
                border: '1px solid #2563eb',
                background: '#eff6ff',
                color: '#1d4ed8',
                borderRadius: 9,
                padding: '8px 8px',
                fontSize: 12,
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
                whiteSpace: 'nowrap',
                cursor: 'pointer',
              }}
            >
              <Sparkles size={14} /> 自己动手试一试
            </button>
            <button
              type="button"
              onClick={onOpenFollowUpQuiz}
              style={{
                border: 'none',
                background: '#16a34a',
                color: '#ffffff',
                borderRadius: 9,
                padding: '8px 8px',
                fontSize: 12,
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 4,
                whiteSpace: 'nowrap',
                cursor: 'pointer',
              }}
            >
              <CheckCircle2 size={14} /> 同原理小题
            </button>
          </div>
        </div>
      )}

      {/* Full Step-by-Step Solution Walkthrough List (點任一步即跳轉並同步動畫) */}
      <div
        style={{
          border: '1px solid #e2e8f0',
          borderRadius: 12,
          overflow: 'hidden',
          background: '#ffffff',
        }}
      >
        <div
          style={{
            padding: '7px 11px',
            background: '#f8fafc',
            borderBottom: '1px solid #e2e8f0',
            fontSize: 11.5,
            fontWeight: 800,
            color: '#334155',
            display: 'flex',
            justifyContent: 'space-between',
          }}
        >
          <span>📋 分步解答说明（点任一步跳看）</span>
          <span style={{ color: '#64748b', fontSize: 11 }}>共 {total} 步</span>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {script.steps.map((st, idx) => {
            const done = idx < stepIndex;
            const active = idx === stepIndex;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => onJumpToStep(idx)}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  border: 'none',
                  borderBottom: idx < total - 1 ? '1px solid #f1f5f9' : 'none',
                  borderLeft: active ? '4px solid #2563eb' : '4px solid transparent',
                  background: active ? '#eff6ff' : done ? '#fafafa' : '#ffffff',
                  padding: '8px 10px',
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 3,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      fontSize: 11,
                      fontWeight: 800,
                      color: active ? '#1d4ed8' : done ? '#64748b' : '#334155',
                    }}
                  >
                    {done ? `✓ ${st.label}` : st.label}
                  </span>
                  {st.formula && (
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 800,
                        background: active ? '#fef3c7' : '#f1f5f9',
                        color: active ? '#92400e' : '#475569',
                        padding: '0 6px',
                        borderRadius: 5,
                      }}
                    >
                      {st.formula}
                    </span>
                  )}
                </div>
                <div
                  style={{
                    fontSize: 12,
                    lineHeight: 1.45,
                    fontWeight: active ? 700 : 500,
                    color: active ? '#0f172a' : done ? '#64748b' : '#334155',
                  }}
                >
                  {st.text}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
