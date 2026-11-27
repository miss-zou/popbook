import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ttsClient } from '../../core/ttsClient';

/* ============================================================================
 * 1. Shared AI 1-on-1 Teacher Avatar Panel (Breathing, Blinking, Lip-Sync, Gestures)
 * ============================================================================ */

export type TutorMood = 'idle' | 'speaking' | 'waiting_answer' | 'praising' | 'done';

interface AiTeacherAvatarPanelProps {
  mood: TutorMood;
  speechText: string;
  voiceEnabled: boolean;
  onToggleVoice: () => void;
  teacherName?: string;
}

const AiTeacherAvatarPanel: React.FC<AiTeacherAvatarPanelProps> = ({
  mood,
  speechText,
  voiceEnabled,
  onToggleVoice,
  teacherName = '林老师 · AI 1对1 陪讲',
}) => {
  const [animTick, setAnimTick] = useState(0);

  // Smooth ~16fps animation clock for natural blinking, breathing, and lip-sync mouth
  useEffect(() => {
    const id = setInterval(() => {
      setAnimTick((t) => (t + 1) % 600);
    }, 65);
    return () => clearInterval(id);
  }, []);

  const tSec = animTick * 0.065;
  const isBlinking = tSec % 3.4 > 3.24;
  const breathY = Math.sin(tSec * 2.1) * 2.2;
  const mouthOpen =
    mood === 'speaking'
      ? 3.5 + Math.abs(Math.sin(tSec * 14.5)) * 7.5 + Math.abs(Math.cos(tSec * 9.2)) * 2.5
      : mood === 'praising'
        ? 5.5
        : 2.0;
  const handWave =
    mood === 'speaking'
      ? Math.sin(tSec * 5.2) * 5
      : mood === 'praising'
        ? Math.sin(tSec * 8) * 3 - 6
        : 0;

  const statusConfig: Record<TutorMood, { label: string; bg: string; color: string; border: string }> = {
    idle: { label: '👋 准备就绪 · 点击开始讲题', bg: '#f1f5f9', color: '#475569', border: '#cbd5e1' },
    speaking: { label: '🎙️ 正在讲解 · 同步手写板书', bg: '#eef2ff', color: '#3730a3', border: '#818cf8' },
    waiting_answer: { label: '🤔 等你回答 · 考考你', bg: '#fef3c7', color: '#92400e', border: '#f59e0b' },
    praising: { label: '👍 答对啦！太棒了！', bg: '#d1fae5', color: '#065f46', border: '#10b981' },
    done: { label: '✨ 本题讲解完成', bg: '#e0f2fe', color: '#0369a1', border: '#38bdf8' },
  };
  const st = statusConfig[mood];

  return (
    <div
      data-testid="ai-teacher-panel"
      style={{
        background: 'linear-gradient(180deg, #fff7ed 0%, #fef3c7 52%, #ffffff 100%)',
        borderRadius: 16,
        border: '1.5px solid #fed7aa',
        padding: 12,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 10,
        boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.8)',
      }}
    >
      {/* Teacher Header & Voice Toggle */}
      <div
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 6,
        }}
      >
        <span style={{ fontSize: 12.5, fontWeight: 900, color: '#9a3412' }}>{teacherName}</span>
        <button
          type="button"
          data-testid="whiteboard-voice-toggle"
          onClick={onToggleVoice}
          style={{
            border: voiceEnabled ? '1px solid #f59e0b' : '1px solid #cbd5e1',
            background: voiceEnabled ? '#fffbeb' : '#f8fafc',
            color: voiceEnabled ? '#b45309' : '#64748b',
            borderRadius: 999,
            padding: '2px 8px',
            fontSize: 11,
            fontWeight: 800,
            cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >
          {voiceEnabled ? '🔊 语音开' : '🔇 静音'}
        </button>
      </div>

      {/* Warm Half-Body Illustrated AI Teacher SVG */}
      <div
        style={{
          width: '100%',
          maxWidth: 210,
          aspectRatio: '1 / 1.02',
          borderRadius: 16,
          background: 'radial-gradient(circle at 50% 34%, #ffffff 0%, #ffedd5 75%, #fed7aa 100%)',
          border: '1.5px solid #fdba74',
          overflow: 'hidden',
          position: 'relative',
          display: 'flex',
          alignItems: 'flex-end',
          justifyContent: 'center',
        }}
      >
        <svg
          viewBox="0 0 220 225"
          width="100%"
          height="100%"
          aria-label="AI 1对1 老师动态形象"
          style={{ display: 'block' }}
        >
          {/* Soft studio warm halo */}
          <circle cx="110" cy="96" r="76" fill="rgba(255, 255, 255, 0.55)" />

          {/* Breathing torso + head group */}
          <g transform={`translate(0, ${breathY.toFixed(2)})`}>
            {/* Back Hair */}
            <path
              d="M 55 88 C 52 145, 58 175, 72 190 L 148 190 C 162 175, 168 145, 165 88 C 162 42, 140 24, 110 24 C 80 24, 58 42, 55 88 Z"
              fill="#4a2c2a"
            />

            {/* Shoulders & Warm Cream Knit Sweater + Collar */}
            <path
              d="M 38 225 C 44 172, 66 156, 110 156 C 154 156, 176 172, 182 225 Z"
              fill="#f97316"
            />
            <path
              d="M 76 158 L 110 184 L 144 158 C 134 152, 86 152, 76 158 Z"
              fill="#ffffff"
            />
            <circle cx="110" cy="196" r="3.2" fill="#fed7aa" />
            <circle cx="110" cy="212" r="3.2" fill="#fed7aa" />

            {/* Neck */}
            <rect x="97" y="136" width="26" height="26" rx="10" fill="#fde2c8" />

            {/* Face */}
            <ellipse cx="110" cy="98" rx="44" ry="48" fill="#ffe6d0" />

            {/* Warm Blush Cheeks */}
            <ellipse cx="82" cy="108" rx="9" ry="5.5" fill="rgba(251, 113, 133, 0.34)" />
            <ellipse cx="138" cy="108" rx="9" ry="5.5" fill="rgba(251, 113, 133, 0.34)" />

            {/* Bangs / Front Hair */}
            <path
              d="M 64 88 C 66 44, 92 30, 112 30 C 138 30, 156 48, 156 88 C 148 64, 130 56, 116 58 C 96 62, 78 66, 64 88 Z"
              fill="#5c3632"
            />
            {/* Cute side hair pin */}
            <rect x="136" y="60" width="16" height="5" rx="2.5" fill="#fbbf24" transform="rotate(18 144 62)" />

            {/* Stylish thin round glasses */}
            <circle cx="91" cy="95" r="14.5" fill="rgba(255,255,255,0.22)" stroke="#92400e" strokeWidth="2.2" />
            <circle cx="129" cy="95" r="14.5" fill="rgba(255,255,255,0.22)" stroke="#92400e" strokeWidth="2.2" />
            <line x1="105.5" y1="95" x2="114.5" y2="95" stroke="#92400e" strokeWidth="2.2" />

            {/* Eyes (Smiling crescents on praise, blink periodically, expressive dark eyes otherwise) */}
            {mood === 'praising' || isBlinking ? (
              <g stroke="#292524" strokeWidth="2.8" strokeLinecap="round" fill="none">
                <path d="M 83 96 Q 91 88 99 96" />
                <path d="M 121 96 Q 129 88 137 96" />
              </g>
            ) : (
              <g>
                <circle cx="91" cy="95" r="5.2" fill="#1c1917" />
                <circle cx="93" cy="93" r="1.9" fill="#ffffff" />
                <circle cx="129" cy="95" r="5.2" fill="#1c1917" />
                <circle cx="131" cy="93" r="1.9" fill="#ffffff" />
              </g>
            )}

            {/* Eyebrows */}
            <path d="M 81 78 Q 91 74 100 78" stroke="#5c3632" strokeWidth="2.3" fill="none" strokeLinecap="round" />
            <path d="M 120 78 Q 129 74 139 78" stroke="#5c3632" strokeWidth="2.3" fill="none" strokeLinecap="round" />

            {/* Lip-Sync Animated Mouth */}
            {mood === 'speaking' ? (
              <ellipse
                cx="110"
                cy="121"
                rx="8.5"
                ry={Math.max(2.5, mouthOpen * 0.62)}
                fill="#e11d48"
                stroke="#9f1239"
                strokeWidth="1.5"
              />
            ) : mood === 'praising' ? (
              <path
                d="M 98 117 Q 110 132 122 117 Z"
                fill="#fb7185"
                stroke="#9f1239"
                strokeWidth="1.8"
              />
            ) : (
              <path
                d="M 100 119 Q 110 127 120 119"
                stroke="#be123c"
                strokeWidth="2.6"
                fill="none"
                strokeLinecap="round"
              />
            )}

            {/* Expressive Right Hand: Pointing toward Whiteboard when speaking, Golden Thumbs-Up on Praise! */}
            <g transform={`translate(166, ${(174 + handWave).toFixed(1)})`}>
              {mood === 'praising' ? (
                <g>
                  <circle cx="6" cy="0" r="20" fill="#fef3c7" stroke="#f59e0b" strokeWidth="2.5" />
                  <text x="6" y="7" textAnchor="middle" fontSize="22">
                    👍
                  </text>
                </g>
              ) : (
                <g>
                  {/* Warm pointing finger toward right whiteboard */}
                  <ellipse cx="0" cy="4" rx="11" ry="9" fill="#ffe6d0" stroke="#e5b996" strokeWidth="1.5" />
                  <rect x="4" y="-3" width="22" height="7" rx="3.5" fill="#ffe6d0" stroke="#e5b996" strokeWidth="1.5" />
                </g>
              )}
            </g>
          </g>
        </svg>

        {/* Live Audio Equalizer Bars when Speaking */}
        {mood === 'speaking' && (
          <div
            aria-hidden="true"
            style={{
              position: 'absolute',
              right: 8,
              bottom: 8,
              display: 'flex',
              alignItems: 'flex-end',
              gap: 3,
              background: 'rgba(15, 23, 42, 0.72)',
              borderRadius: 999,
              padding: '5px 8px',
              height: 22,
            }}
          >
            {[0, 0.15, 0.3, 0.45].map((delay, idx) => (
              <span
                key={idx}
                style={{
                  width: 3,
                  height: 12,
                  borderRadius: 2,
                  background: '#fbbf24',
                  animation: `pbTutorWaveBar 0.65s ${delay}s ease-in-out infinite`,
                  transformOrigin: 'bottom',
                }}
              />
            ))}
          </div>
        )}
      </div>

      {/* Live Status Badge */}
      <div
        data-testid="ai-teacher-status"
        style={{
          width: '100%',
          textAlign: 'center',
          background: st.bg,
          color: st.color,
          border: `1.5px solid ${st.border}`,
          borderRadius: 999,
          padding: '4px 10px',
          fontSize: 11.5,
          fontWeight: 800,
        }}
      >
        {st.label}
      </div>

      {/* Live Spoken Speech Bubble */}
      <div
        data-testid="ai-teacher-bubble"
        style={{
          width: '100%',
          background: '#ffffff',
          border: '1px solid #fed7aa',
          borderRadius: 12,
          padding: '9px 11px',
          fontSize: 12.5,
          lineHeight: 1.55,
          color: '#1e293b',
          fontWeight: 600,
          boxShadow: '0 3px 10px rgba(249, 115, 22, 0.08)',
        }}
      >
        “{speechText}”
      </div>
    </div>
  );
};

/* ============================================================================
 * Shared Streaming Handwriting Line Component (Star + Highlighter + Pen Nib)
 * ============================================================================ */

interface HandwrittenNoteEntry {
  id: string;
  star?: boolean;
  prefix: string;
  highlight?: string;
  suffix?: string;
  highlightColor?: string;
}

const HANDWRITING_FONT =
  '"Kaiti SC", "STKaiti", "KaiTi", "DFKai-SB", "PingFang SC", cursive, serif';

/**
 * Brisk-yet-readable handwriting pace: 95 ms / char (~10.5 chars/sec, ~1.9 s for a 20-char line).
 * Faster than human handwriting so lessons feel lively, never flashing in all at once.
 */
const HANDWRITE_CHAR_MS = 95;

const StreamingHandwrittenLine: React.FC<{
  entry: HandwrittenNoteEntry;
  revealedChars: number;
  isCurrentlyWriting: boolean;
}> = ({ entry, revealedChars, isCurrentlyWriting }) => {
  const fullText = `${entry.prefix}${entry.highlight ?? ''}${entry.suffix ?? ''}`;
  const clamped = Math.max(0, Math.min(fullText.length, revealedChars));
  const prefixLen = entry.prefix.length;
  const hiLen = (entry.highlight ?? '').length;

  const visPrefix = entry.prefix.slice(0, Math.min(prefixLen, clamped));
  const visHighlight =
    clamped > prefixLen
      ? (entry.highlight ?? '').slice(0, Math.min(hiLen, clamped - prefixLen))
      : '';
  const visSuffix =
    clamped > prefixLen + hiLen ? (entry.suffix ?? '').slice(0, clamped - prefixLen - hiLen) : '';

  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: 6,
        fontFamily: HANDWRITING_FONT,
        fontSize: 17.5,
        lineHeight: 1.75,
        color: '#1e293b',
        fontWeight: 700,
        letterSpacing: 0.3,
      }}
    >
      {entry.star && (
        <span style={{ color: '#f59e0b', fontSize: 19, lineHeight: 1.45, flexShrink: 0 }}>☆</span>
      )}
      <span>
        <span>{visPrefix}</span>
        {visHighlight && (
          <span
            style={{
              background: `linear-gradient(180deg, transparent 52%, ${
                entry.highlightColor || 'rgba(253, 224, 71, 0.72)'
              } 52%)`,
              padding: '0 3px',
              borderRadius: 4,
              color: '#9a3412',
            }}
          >
            {visHighlight}
          </span>
        )}
        <span>{visSuffix}</span>
        {isCurrentlyWriting && clamped < fullText.length && (
          <span
            aria-hidden="true"
            className="pb-pen-wiggle"
            style={{
              marginLeft: 3,
              fontSize: 15,
            }}
          >
            ✏️
          </span>
        )}
      </span>
    </div>
  );
};

/* ============================================================================
 * Case W1: iFlytek Video Signature Problem — Smart Equation Comparison (4 Items)
 *   (1) 34 + 29 ○ 29 + 34  (=)
 *   (2) 53 - 36 ○ 54 - 36  (<)
 *   (3) 49 - 37 ○ 49 - 36  (<)  <-- Socratic Interactive Question!
 *   (4) 57 + 38 ○ 57 + 34  (>)
 * ============================================================================ */

interface W1StepSpec {
  stepIndex: number;
  spoken: string;
  note: HandwrittenNoteEntry;
  focusProblem: number | null; // 1..4
  requiresQuiz?: boolean;
}

const W1_STEPS: readonly W1StepSpec[] = [
  {
    stepIndex: 0,
    spoken: '小朋友你好呀！这道比大小题，既可以硬算出得数，也可以观察算式规律巧比大小，我们一起来看看！',
    note: {
      id: 'w1-n0',
      star: true,
      prefix: '关键思路：既可以算出得数，也可以',
      highlight: '观察规律巧比大小',
      suffix: '！',
      highlightColor: 'rgba(253, 224, 71, 0.75)',
    },
    focusProblem: null,
  },
  {
    stepIndex: 1,
    spoken: '先看第 1 题：34 加 29 和 29 加 34。你看上面的两条弧线，两个加数只是交换了位置，和不变，所以直接填等号！',
    note: {
      id: 'w1-n1',
      prefix: '① 34+29 与 29+34：',
      highlight: '加数交换位置，和不变',
      suffix: ' → 直接填 “＝”',
      highlightColor: 'rgba(147, 197, 253, 0.58)',
    },
    focusProblem: 1,
  },
  {
    stepIndex: 2,
    spoken: '再看第 2 题：53 减 36 和 54 减 36。用荧光笔圈出相同的减 36，因为 53 小于 54，减去同一个数，被减数越小差就越小，填小于号！',
    note: {
      id: 'w1-n2',
      prefix: '② 减去同一个数 36，',
      highlight: '被减数越小，差越小',
      suffix: '（53 < 54）→ 填 “＜”',
      highlightColor: 'rgba(253, 224, 71, 0.78)',
    },
    focusProblem: 2,
  },
  {
    stepIndex: 3,
    spoken: '现在老师考考你！第 3 题：49 减 37 和 49 减 36，都是从 49 里减，减得越多剩得越少，圆圈里应该填哪个符号呢？',
    note: {
      id: 'w1-n3',
      prefix: '③ 同一个数 49，',
      highlight: '减得越多（37 > 36），剩得越少',
      suffix: ' → 填 “＜”',
      highlightColor: 'rgba(167, 243, 208, 0.75)',
    },
    focusProblem: 3,
    requiresQuiz: true,
  },
  {
    stepIndex: 4,
    spoken: '最后一题：57 加 38 和 57 加 34，都有相同的 57，加上的数 38 大于 34，所以和更大，填大于号！四道题全掌握啦！',
    note: {
      id: 'w1-n4',
      prefix: '④ 加上同一个数 57，',
      highlight: '另一个加数越大（38 > 34），和越大',
      suffix: ' → 填 “＞”',
      highlightColor: 'rgba(253, 186, 116, 0.7)',
    },
    focusProblem: 4,
  },
];

export const WhiteboardCaseW1Compare: React.FC = () => {
  const [stepIdx, setStepIdx] = useState<number>(1);
  const [writeRunNonce, setWriteRunNonce] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(false);
  const [revealedChars, setRevealedChars] = useState<number>(0);
  const [quizSolved, setQuizSolved] = useState<boolean>(false);
  const [quizFeedback, setQuizFeedback] = useState<string | null>(null);
  const [mood, setMood] = useState<TutorMood>('speaking');

  const autoAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const isPausedRef = useRef<boolean>(isPaused);
  const voiceEnabledRef = useRef<boolean>(voiceEnabled);
  const revealedRef = useRef<number>(revealedChars);

  isPlayingRef.current = isPlaying;
  isPausedRef.current = isPaused;
  voiceEnabledRef.current = voiceEnabled;
  revealedRef.current = revealedChars;

  const clearTimers = () => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearTimers();
      ttsClient.stop();
    };
  }, []);

  const activeSpec = W1_STEPS[Math.min(W1_STEPS.length - 1, Math.max(0, stepIdx))];
  const activeFullLen =
    activeSpec.note.prefix.length +
    (activeSpec.note.highlight?.length ?? 0) +
    (activeSpec.note.suffix?.length ?? 0);

  // Trigger streaming handwriting (95 ms/char) whenever entering a new step, solving the quiz, or restarting.
  // Toggling mute or pause/resume uses refs so writing progress is NEVER wiped out!
  useEffect(() => {
    clearTimers();
    const spec = W1_STEPS[stepIdx];
    const shouldHideNoteUntilQuiz = Boolean(spec.requiresQuiz && !quizSolved);

    if (shouldHideNoteUntilQuiz) {
      setMood('waiting_answer');
      setRevealedChars(0);
      if (voiceEnabledRef.current) {
        ttsClient.speak(spec.spoken, { voice: 'xiaoxiao' });
      }
      return;
    }

    setMood('speaking');
    setRevealedChars(0);
    if (voiceEnabledRef.current && (isPlayingRef.current || writeRunNonce > 0)) {
      ttsClient.speak(spec.spoken, { voice: 'xiaoxiao' });
    }

    const totalLen =
      spec.note.prefix.length +
      (spec.note.highlight?.length ?? 0) +
      (spec.note.suffix?.length ?? 0);
    let current = 0;

    const typeInterval = setInterval(() => {
      if (isPausedRef.current) return;
      current += 1;
      setRevealedChars(current);
      if (current >= totalLen) {
        clearInterval(typeInterval);
        if (isPlayingRef.current && stepIdx < W1_STEPS.length - 1) {
          autoAdvanceTimerRef.current = setTimeout(() => {
            if (!isPausedRef.current && isPlayingRef.current) {
              setStepIdx((prev) => Math.min(W1_STEPS.length - 1, prev + 1));
            }
          }, 1550);
        } else if (stepIdx === W1_STEPS.length - 1) {
          setIsPlaying(false);
          setMood('done');
        } else if (!isPlayingRef.current) {
          setMood('idle');
        }
      }
    }, HANDWRITE_CHAR_MS);

    return () => {
      clearInterval(typeInterval);
      clearTimers();
    };
  }, [stepIdx, quizSolved, writeRunNonce]);

  const handleStart1v1 = () => {
    clearTimers();
    ttsClient.stop();
    setQuizSolved(false);
    setQuizFeedback(null);
    setIsPaused(false);
    isPausedRef.current = false;
    setIsPlaying(true);
    isPlayingRef.current = true;
    setVoiceEnabled(true);
    voiceEnabledRef.current = true;
    setStepIdx(0);
    setWriteRunNonce((n) => n + 1);
  };

  const handleTogglePauseResume = () => {
    if (!isPaused && (isPlaying || revealedRef.current < activeFullLen)) {
      clearTimers();
      setIsPaused(true);
      isPausedRef.current = true;
      ttsClient.stop();
      setMood('idle');
    } else {
      setIsPaused(false);
      isPausedRef.current = false;
      setIsPlaying(true);
      isPlayingRef.current = true;
      setMood('speaking');
      // If current line already finished writing, smoothly advance to next step
      if (revealedRef.current >= activeFullLen && stepIdx < W1_STEPS.length - 1 && !isWaitingQuiz) {
        setStepIdx((prev) => Math.min(W1_STEPS.length - 1, prev + 1));
      }
    }
  };

  const handleNextStep = () => {
    clearTimers();
    ttsClient.stop();
    setIsPlaying(false);
    isPlayingRef.current = false;
    setIsPaused(false);
    isPausedRef.current = false;
    setQuizFeedback(null);
    setStepIdx((s) => Math.min(W1_STEPS.length - 1, s + 1));
    setWriteRunNonce((n) => n + 1);
  };

  const handleReset = () => {
    clearTimers();
    ttsClient.stop();
    setIsPlaying(false);
    isPlayingRef.current = false;
    setIsPaused(false);
    isPausedRef.current = false;
    setQuizSolved(false);
    setQuizFeedback(null);
    setStepIdx(0);
    setWriteRunNonce((n) => n + 1);
  };

  const handleQuizAnswer = (sym: '>' | '<' | '=') => {
    if (sym === '<') {
      setQuizSolved(true);
      setQuizFeedback('✅ 答对啦！49 减 37 减得多、剩得少，所以 49 - 37 < 49 - 36！');
      setMood('praising');
      setIsPaused(false);
      isPausedRef.current = false;
      setIsPlaying(true);
      isPlayingRef.current = true;
      if (voiceEnabledRef.current) {
        ttsClient.speak('太棒啦！答对了！49 减 37 减得越多剩得越少，所以填小于号！', {
          voice: 'xiaoxiao',
        });
      }
    } else {
      setQuizFeedback(
        sym === '>'
          ? '💡 再想一想哦：都是从 49 里往外拿，拿走 37 个比拿走 36 个拿得更多，剩下的会更少还是更多呢？'
          : '💡 仔细看数字：一个是减 37，一个是减 36，减去的数不一样，结果不会相等哦，再选一次！'
      );
      if (voiceEnabledRef.current) {
        ttsClient.speak('再想一想哦，同一个数 49，减去的数越大，剩下的就越少！', {
          voice: 'xiaoxiao',
        });
      }
    }
  };

  const filledAns = {
    1: stepIdx > 1 || (stepIdx === 1 && revealedChars >= Math.max(12, activeFullLen - 6)) ? '=' : '',
    2: stepIdx > 2 || (stepIdx === 2 && revealedChars >= Math.max(14, activeFullLen - 6)) ? '<' : '',
    3: stepIdx > 3 || (stepIdx === 3 && quizSolved) ? '<' : '',
    4: stepIdx >= 4 && revealedChars >= Math.max(14, activeFullLen - 6) ? '>' : '',
  };

  const isWaitingQuiz = stepIdx === 3 && !quizSolved;
  const visibleNotes = W1_STEPS.filter(
    (s) => s.stepIndex < stepIdx || (s.stepIndex === stepIdx && !isWaitingQuiz)
  );

  const speechDisplay = quizFeedback
    ? quizFeedback
    : activeSpec.spoken;

  const isActivelyWriting = !isPaused && (isPlaying || revealedChars < activeFullLen);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Top 1v1 Tutor Controls */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="casew1-start-btn"
            onClick={handleStart1v1}
            style={{
              border: 'none',
              background: 'linear-gradient(135deg, #ec4899 0%, #db2777 100%)',
              color: '#ffffff',
              borderRadius: 10,
              padding: '7px 14px',
              fontSize: 13,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
              boxShadow: '0 4px 12px rgba(219, 39, 119, 0.28)',
            }}
          >
            ▶ 开始 1v1 讲题（含语音+板书）
          </button>
          <button
            type="button"
            onClick={handleTogglePauseResume}
            style={{
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: '#334155',
              borderRadius: 10,
              padding: '7px 11px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            {isActivelyWriting ? '⏸ 暂停' : '▶ 继续'}
          </button>
          <button
            type="button"
            data-testid="casew1-next-btn"
            disabled={stepIdx >= W1_STEPS.length - 1 || isWaitingQuiz}
            onClick={handleNextStep}
            style={{
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: stepIdx >= W1_STEPS.length - 1 || isWaitingQuiz ? '#94a3b8' : '#334155',
              borderRadius: 10,
              padding: '7px 11px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: stepIdx >= W1_STEPS.length - 1 || isWaitingQuiz ? 'not-allowed' : 'pointer',
              fontFamily: 'inherit',
            }}
          >
            下一步 ▶
          </button>
          <button
            type="button"
            onClick={handleReset}
            style={{
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: '#334155',
              borderRadius: 10,
              padding: '7px 10px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            ↺ 重讲
          </button>
        </div>

        <span style={{ fontSize: 12, fontWeight: 800, color: '#9d174d' }}>
          讲解进度：第 {stepIdx + 1} / {W1_STEPS.length} 步
        </span>
      </div>

      {/* Left AI Teacher (~30%) + Right Stationery Handwriting Whiteboard (~70%) */}
      <div className="whiteboard-tutor-split">
        <AiTeacherAvatarPanel
          mood={mood}
          speechText={speechDisplay}
          voiceEnabled={voiceEnabled}
          onToggleVoice={() => {
            setVoiceEnabled((v) => {
              if (v) ttsClient.stop();
              return !v;
            });
          }}
        />

        {/* Right Cream Stationery Notebook Whiteboard */}
        <div
          data-testid="casew1-whiteboard"
          style={{
            backgroundColor: '#fffdf7',
            backgroundImage:
              'linear-gradient(to right, rgba(148, 163, 184, 0.13) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.13) 1px, transparent 1px)',
            backgroundSize: '24px 24px',
            borderRadius: 16,
            border: '2px solid #f5d0fe',
            padding: '14px 16px',
            boxShadow: '0 8px 24px rgba(15, 23, 42, 0.06)',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          {/* 1) Top Cleanly Typeset Problem Area (Zero Shadow) */}
          <div
            style={{
              background: 'rgba(255, 255, 255, 0.94)',
              borderRadius: 12,
              border: '1.5px solid #e2e8f0',
              padding: '11px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ fontSize: 13.5, fontWeight: 900, color: '#0f172a' }}>
              📄 题目净排区：在 ○ 里填上 “&gt;”“&lt;” 或 “=”，并与同伴说一说：
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                gap: 10,
              }}
            >
              {/* (1) 34 + 29 ○ 29 + 34 with SVG Dual Comparison Arcs */}
              <div
                style={{
                  position: 'relative',
                  padding: '24px 12px 10px',
                  borderRadius: 10,
                  background: activeSpec.focusProblem === 1 ? '#eff6ff' : '#f8fafc',
                  border: activeSpec.focusProblem === 1 ? '1.5px solid #3b82f6' : '1px solid #e2e8f0',
                  fontSize: 16,
                  fontWeight: 800,
                  color: '#0f172a',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 7,
                }}
              >
                <span style={{ color: '#64748b', fontSize: 13 }}>(1)</span>
                <span
                  style={{
                    position: 'relative',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  {stepIdx >= 1 && (
                    <svg
                      viewBox="0 0 180 24"
                      preserveAspectRatio="none"
                      style={{
                        position: 'absolute',
                        top: -22,
                        left: 0,
                        width: '100%',
                        height: 22,
                        pointerEvents: 'none',
                        overflow: 'visible',
                      }}
                    >
                      {/* Coral arc connecting 34 <-> 34 (symmetric outer endpoints, 480ms stroke draw) */}
                      <path
                        className="pb-arc-draw"
                        d="M 11 21 Q 90 -7 169 21"
                        fill="none"
                        stroke="#f43f5e"
                        strokeWidth="2.3"
                        strokeLinecap="round"
                      />
                      {/* Sky arc connecting 29 <-> 29 (symmetric inner endpoints, staggered 450ms stroke draw) */}
                      <path
                        className="pb-arc-draw-delay"
                        d="M 55 21 Q 90 4 125 21"
                        fill="none"
                        stroke="#0ea5e9"
                        strokeWidth="2.3"
                        strokeLinecap="round"
                      />
                    </svg>
                  )}
                  <span style={{ color: stepIdx >= 1 ? '#e11d48' : '#0f172a' }}>34</span>
                  <span>+</span>
                  <span style={{ color: stepIdx >= 1 ? '#0284c7' : '#0f172a' }}>29</span>
                  <span
                    data-testid="w1-ans-1"
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: '50%',
                      border: '2px solid #94a3b8',
                      background: '#ffffff',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#dc2626',
                      fontFamily: HANDWRITING_FONT,
                      fontSize: 19,
                      fontWeight: 900,
                    }}
                  >
                    {filledAns[1] && <span className="pb-ink-pop">{filledAns[1]}</span>}
                  </span>
                  <span style={{ color: stepIdx >= 1 ? '#0284c7' : '#0f172a' }}>29</span>
                  <span>+</span>
                  <span style={{ color: stepIdx >= 1 ? '#e11d48' : '#0f172a' }}>34</span>
                </span>
              </div>

              {/* (2) 53 - 36 ○ 54 - 36 with Highlighter on `- 36` */}
              <div
                style={{
                  padding: '22px 10px 10px',
                  borderRadius: 10,
                  background: activeSpec.focusProblem === 2 ? '#fffbeb' : '#f8fafc',
                  border: activeSpec.focusProblem === 2 ? '1.5px solid #f59e0b' : '1px solid #e2e8f0',
                  fontSize: 16,
                  fontWeight: 800,
                  color: '#0f172a',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span style={{ color: '#64748b', fontSize: 13 }}>(2)</span>
                <span
                  style={{
                    borderBottom: stepIdx >= 2 ? '2.5px solid #10b981' : 'none',
                  }}
                >
                  53
                </span>
                <span
                  style={{
                    background: stepIdx >= 2 ? 'rgba(253, 224, 71, 0.72)' : 'transparent',
                    borderRadius: 4,
                    padding: '0 3px',
                  }}
                >
                  - 36
                </span>
                <span
                  data-testid="w1-ans-2"
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: '50%',
                    border: '2px solid #94a3b8',
                    background: '#ffffff',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#dc2626',
                    fontFamily: HANDWRITING_FONT,
                    fontSize: 19,
                    fontWeight: 900,
                  }}
                >
                  {filledAns[2] && <span className="pb-ink-pop">{filledAns[2]}</span>}
                </span>
                <span
                  style={{
                    borderBottom: stepIdx >= 2 ? '2.5px solid #f43f5e' : 'none',
                  }}
                >
                  54
                </span>
                <span
                  style={{
                    background: stepIdx >= 2 ? 'rgba(253, 224, 71, 0.72)' : 'transparent',
                    borderRadius: 4,
                    padding: '0 3px',
                  }}
                >
                  - 36
                </span>
              </div>

              {/* (3) 49 - 37 ○ 49 - 36 (Socratic Quiz Target!) */}
              <div
                style={{
                  padding: '12px 10px',
                  borderRadius: 10,
                  background: activeSpec.focusProblem === 3 ? '#fef3c7' : '#f8fafc',
                  border:
                    activeSpec.focusProblem === 3
                      ? '2px solid #f59e0b'
                      : '1px solid #e2e8f0',
                  fontSize: 16,
                  fontWeight: 800,
                  color: '#0f172a',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span style={{ color: '#64748b', fontSize: 13 }}>(3)</span>
                <span
                  style={{
                    background: stepIdx >= 3 ? 'rgba(167, 243, 208, 0.72)' : 'transparent',
                    borderRadius: 4,
                    padding: '0 3px',
                  }}
                >
                  49
                </span>
                <span>-</span>
                <span style={{ borderBottom: stepIdx >= 3 ? '2.5px solid #e11d48' : 'none' }}>37</span>
                <span
                  data-testid="w1-ans-3"
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: '50%',
                    border: activeSpec.focusProblem === 3 ? '2.5px solid #f59e0b' : '2px solid #94a3b8',
                    background: '#ffffff',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#dc2626',
                    fontFamily: HANDWRITING_FONT,
                    fontSize: 19,
                    fontWeight: 900,
                  }}
                >
                  {filledAns[3] ? <span className="pb-ink-pop">{filledAns[3]}</span> : isWaitingQuiz ? '?' : ''}
                </span>
                <span
                  style={{
                    background: stepIdx >= 3 ? 'rgba(167, 243, 208, 0.72)' : 'transparent',
                    borderRadius: 4,
                    padding: '0 3px',
                  }}
                >
                  49
                </span>
                <span>-</span>
                <span style={{ borderBottom: stepIdx >= 3 ? '2.5px solid #0ea5e9' : 'none' }}>36</span>
              </div>

              {/* (4) 57 + 38 ○ 57 + 34 */}
              <div
                style={{
                  padding: '12px 10px',
                  borderRadius: 10,
                  background: activeSpec.focusProblem === 4 ? '#fff7ed' : '#f8fafc',
                  border: activeSpec.focusProblem === 4 ? '1.5px solid #f97316' : '1px solid #e2e8f0',
                  fontSize: 16,
                  fontWeight: 800,
                  color: '#0f172a',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span style={{ color: '#64748b', fontSize: 13 }}>(4)</span>
                <span
                  style={{
                    background: stepIdx >= 4 ? 'rgba(253, 224, 71, 0.72)' : 'transparent',
                    borderRadius: 4,
                    padding: '0 3px',
                  }}
                >
                  57 +
                </span>
                <span style={{ borderBottom: stepIdx >= 4 ? '2.5px solid #e11d48' : 'none' }}>38</span>
                <span
                  data-testid="w1-ans-4"
                  style={{
                    width: 26,
                    height: 26,
                    borderRadius: '50%',
                    border: '2px solid #94a3b8',
                    background: '#ffffff',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#dc2626',
                    fontFamily: HANDWRITING_FONT,
                    fontSize: 19,
                    fontWeight: 900,
                  }}
                >
                  {filledAns[4] && <span className="pb-ink-pop">{filledAns[4]}</span>}
                </span>
                <span
                  style={{
                    background: stepIdx >= 4 ? 'rgba(253, 224, 71, 0.72)' : 'transparent',
                    borderRadius: 4,
                    padding: '0 3px',
                  }}
                >
                  57 +
                </span>
                <span style={{ borderBottom: stepIdx >= 4 ? '2.5px solid #0ea5e9' : 'none' }}>34</span>
              </div>
            </div>
          </div>

          {/* 2) Lower Voice-Synced Streaming Handwritten Notes Area */}
          <div
            data-testid="casew1-notes"
            style={{
              flex: 1,
              minHeight: 168,
              borderLeft: '3px solid rgba(244, 63, 94, 0.35)',
              paddingLeft: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 800, color: '#9d174d' }}>
              ✍️ 老师同步手写板书
            </div>
            {visibleNotes.map((s) => {
              const isCur = s.stepIndex === stepIdx;
              const fullLen =
                s.note.prefix.length +
                (s.note.highlight?.length ?? 0) +
                (s.note.suffix?.length ?? 0);
              return (
                <StreamingHandwrittenLine
                  key={s.note.id}
                  entry={s.note}
                  revealedChars={isCur ? revealedChars : fullLen}
                  isCurrentlyWriting={isCur}
                />
              );
            })}
          </div>

          {/* 3) Socratic Interactive Question Card (Video 00:37 Essence!) */}
          {isWaitingQuiz && (
            <div
              data-testid="casew1-socratic-quiz"
              style={{
                background: 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)',
                border: '2px solid #f59e0b',
                borderRadius: 14,
                padding: '12px 14px',
                display: 'flex',
                flexDirection: 'column',
                gap: 9,
                boxShadow: '0 6px 18px rgba(245, 158, 11, 0.18)',
              }}
            >
              <div style={{ fontSize: 14, fontWeight: 900, color: '#92400e' }}>
                🤔 老师考考你：第 (3) 题 <span style={{ color: '#0f172a' }}>49 - 37 ○ 49 - 36</span> 应该填什么？
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {(['>', '<', '='] as const).map((sym) => (
                  <button
                    key={sym}
                    type="button"
                    data-testid={`casew1-quiz-btn-${sym}`}
                    onClick={() => handleQuizAnswer(sym)}
                    style={{
                      minWidth: 74,
                      border: '2px solid #d97706',
                      background: '#ffffff',
                      color: '#92400e',
                      borderRadius: 12,
                      padding: '8px 18px',
                      fontSize: 20,
                      fontWeight: 900,
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                      boxShadow: '0 3px 8px rgba(217, 119, 6, 0.14)',
                    }}
                  >
                    {sym}
                  </button>
                ))}
              </div>
              {quizFeedback && (
                <div style={{ fontSize: 12.5, fontWeight: 700, color: '#b45309' }}>
                  {quizFeedback}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * Case W2: Grade-2 Two-Digit Carry Vertical Addition (38 + 27 = 65)
 * Zero-distortion square grid paper + animated red carry "1" + Socratic trap check
 * ============================================================================ */

interface W2StepSpec {
  stepIndex: number;
  spoken: string;
  note: HandwrittenNoteEntry;
  requiresQuiz?: boolean;
}

const W2_STEPS: readonly W2StepSpec[] = [
  {
    stepIndex: 0,
    spoken: '我们来用方格纸把 38 加 27 的竖式写漂亮！第一步：相同数位严格对齐，十位对十位、个位对个位，从个位加起。',
    note: {
      id: 'w2-n0',
      star: true,
      prefix: '列竖式口诀：',
      highlight: '相同数位对齐，从个位加起',
      suffix: '！',
      highlightColor: 'rgba(147, 197, 253, 0.58)',
    },
  },
  {
    stepIndex: 1,
    spoken: '第二步看个位：8 加 7 等于 15。个位下面写 5，满十啦，把红色的进位小 1 写到十位右下角记住！',
    note: {
      id: 'w2-n1',
      prefix: '① 个位：8 + 7 = 15 → ',
      highlight: '个位写 5，向十位进 1',
      suffix: '（红小 1）',
      highlightColor: 'rgba(253, 224, 71, 0.78)',
    },
  },
  {
    stepIndex: 2,
    spoken: '先暂停考考你一个最容易丢分的坑：算十位时，如果粗心忘了加那个红色的进位小 1，38 加 27 会误算成几？',
    note: {
      id: 'w2-n2',
      prefix: '⚠️ 防错提醒：',
      highlight: '十位千万别漏加进位小 1',
      suffix: '（否则会错算成 55）！',
      highlightColor: 'rgba(254, 202, 202, 0.85)',
    },
    requiresQuiz: true,
  },
  {
    stepIndex: 3,
    spoken: '算十位：3 加 2 再加上进位小 1 等于 6！所以十位写 6，最终答案 38 加 27 等于 65！',
    note: {
      id: 'w2-n3',
      prefix: '② 十位：3 + 2 + 1(进位) = 6 → ',
      highlight: '38 + 27 = 65',
      suffix: ' ✅',
      highlightColor: 'rgba(167, 243, 208, 0.8)',
    },
  },
];

export const WhiteboardCaseW2Vertical: React.FC = () => {
  const [stepIdx, setStepIdx] = useState<number>(1);
  const [writeRunNonce, setWriteRunNonce] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(false);
  const [revealedChars, setRevealedChars] = useState<number>(0);
  const [quizSolved, setQuizSolved] = useState<boolean>(false);
  const [quizFeedback, setQuizFeedback] = useState<string | null>(null);
  const [mood, setMood] = useState<TutorMood>('speaking');

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const isPausedRef = useRef<boolean>(isPaused);
  const voiceEnabledRef = useRef<boolean>(voiceEnabled);
  const revealedRef = useRef<number>(revealedChars);

  isPlayingRef.current = isPlaying;
  isPausedRef.current = isPaused;
  voiceEnabledRef.current = voiceEnabled;
  revealedRef.current = revealedChars;

  const clearTimers = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      clearTimers();
      ttsClient.stop();
    };
  }, []);

  const activeSpec = W2_STEPS[Math.min(W2_STEPS.length - 1, Math.max(0, stepIdx))];
  const activeFullLen =
    activeSpec.note.prefix.length +
    (activeSpec.note.highlight?.length ?? 0) +
    (activeSpec.note.suffix?.length ?? 0);
  const isWaitingQuiz = stepIdx === 2 && !quizSolved;

  useEffect(() => {
    clearTimers();
    const spec = W2_STEPS[stepIdx];
    if (spec.requiresQuiz && !quizSolved) {
      setMood('waiting_answer');
      setRevealedChars(0);
      if (voiceEnabledRef.current) {
        ttsClient.speak(spec.spoken, { voice: 'xiaoxiao' });
      }
      return;
    }

    setMood('speaking');
    setRevealedChars(0);
    if (voiceEnabledRef.current && (isPlayingRef.current || writeRunNonce > 0)) {
      ttsClient.speak(spec.spoken, { voice: 'xiaoxiao' });
    }

    const totalLen =
      spec.note.prefix.length +
      (spec.note.highlight?.length ?? 0) +
      (spec.note.suffix?.length ?? 0);
    let cur = 0;
    const iv = setInterval(() => {
      if (isPausedRef.current) return;
      cur += 1;
      setRevealedChars(cur);
      if (cur >= totalLen) {
        clearInterval(iv);
        if (isPlayingRef.current && stepIdx < W2_STEPS.length - 1) {
          timerRef.current = setTimeout(() => {
            if (!isPausedRef.current && isPlayingRef.current) {
              setStepIdx((prev) => Math.min(W2_STEPS.length - 1, prev + 1));
            }
          }, 1550);
        } else if (stepIdx === W2_STEPS.length - 1) {
          setIsPlaying(false);
          setMood('done');
        } else if (!isPlayingRef.current) {
          setMood('idle');
        }
      }
    }, HANDWRITE_CHAR_MS);

    return () => {
      clearInterval(iv);
      clearTimers();
    };
  }, [stepIdx, quizSolved, writeRunNonce]);

  const handleStart = () => {
    clearTimers();
    ttsClient.stop();
    setQuizSolved(false);
    setQuizFeedback(null);
    setIsPaused(false);
    isPausedRef.current = false;
    setIsPlaying(true);
    isPlayingRef.current = true;
    setVoiceEnabled(true);
    voiceEnabledRef.current = true;
    setStepIdx(0);
    setWriteRunNonce((n) => n + 1);
  };

  const handleTogglePauseResume = () => {
    if (!isPaused && (isPlaying || revealedRef.current < activeFullLen)) {
      clearTimers();
      setIsPaused(true);
      isPausedRef.current = true;
      ttsClient.stop();
      setMood('idle');
    } else {
      setIsPaused(false);
      isPausedRef.current = false;
      setIsPlaying(true);
      isPlayingRef.current = true;
      setMood('speaking');
      if (revealedRef.current >= activeFullLen && stepIdx < W2_STEPS.length - 1 && !isWaitingQuiz) {
        setStepIdx((prev) => Math.min(W2_STEPS.length - 1, prev + 1));
      }
    }
  };

  const handleNextStep = () => {
    clearTimers();
    ttsClient.stop();
    setIsPlaying(false);
    isPlayingRef.current = false;
    setIsPaused(false);
    isPausedRef.current = false;
    setQuizFeedback(null);
    setStepIdx((s) => Math.min(W2_STEPS.length - 1, s + 1));
    setWriteRunNonce((n) => n + 1);
  };

  const handleQuizPick = (val: number) => {
    if (val === 55) {
      setQuizSolved(true);
      setQuizFeedback('✅ 火眼金睛！漏掉进位 1 就会误算成 55，加上进位 1 才是 65！');
      setMood('praising');
      setIsPaused(false);
      isPausedRef.current = false;
      setIsPlaying(true);
      isPlayingRef.current = true;
      if (voiceEnabledRef.current) {
        ttsClient.speak('太敏锐啦！忘了加进位 1 就会错算成 55，加上进位 1 才是 65！', {
          voice: 'xiaoxiao',
        });
      }
    } else {
      setQuizFeedback('💡 算算十位：3 加 2 等于 5，如果漏加红小 1，十位就写成 5、个位是 5，合起来会错算成几呢？');
    }
  };

  const showOnesAndCarry = stepIdx > 1 || (stepIdx === 1 && revealedChars >= 10);
  const showTensSum = stepIdx >= 3 && revealedChars >= 14;
  const showTopAnswer = stepIdx >= 3 && revealedChars >= Math.max(18, activeFullLen - 4);
  const isActivelyWriting = !isPaused && (isPlaying || revealedChars < activeFullLen);

  const visibleNotes = W2_STEPS.filter(
    (s) => s.stepIndex < stepIdx || (s.stepIndex === stepIdx && !isWaitingQuiz)
  );

  const cellStyle: React.CSSProperties = {
    width: 56,
    height: 54,
    border: '1px solid rgba(148, 163, 184, 0.45)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: 30,
    fontWeight: 900,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    position: 'relative',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            data-testid="casew2-start-btn"
            onClick={handleStart}
            style={{
              border: 'none',
              background: 'linear-gradient(135deg, #ec4899 0%, #db2777 100%)',
              color: '#ffffff',
              borderRadius: 10,
              padding: '7px 14px',
              fontSize: 13,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            ▶ 开始 1v1 竖式精讲
          </button>
          <button
            type="button"
            onClick={handleTogglePauseResume}
            style={{
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: '#334155',
              borderRadius: 10,
              padding: '7px 11px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            {isActivelyWriting ? '⏸ 暂停' : '▶ 继续'}
          </button>
          <button
            type="button"
            data-testid="casew2-next-btn"
            disabled={stepIdx >= W2_STEPS.length - 1 || isWaitingQuiz}
            onClick={handleNextStep}
            style={{
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: stepIdx >= W2_STEPS.length - 1 || isWaitingQuiz ? '#94a3b8' : '#334155',
              borderRadius: 10,
              padding: '7px 11px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: stepIdx >= W2_STEPS.length - 1 || isWaitingQuiz ? 'not-allowed' : 'pointer',
              fontFamily: 'inherit',
            }}
          >
            下一步 ▶
          </button>
          <button
            type="button"
            onClick={() => {
              clearTimers();
              ttsClient.stop();
              setIsPlaying(false);
              isPlayingRef.current = false;
              setIsPaused(false);
              isPausedRef.current = false;
              setQuizSolved(false);
              setQuizFeedback(null);
              setStepIdx(0);
              setWriteRunNonce((n) => n + 1);
            }}
            style={{
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: '#334155',
              borderRadius: 10,
              padding: '7px 10px',
              fontSize: 12.5,
              fontWeight: 800,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            ↺ 重讲
          </button>
        </div>

        <span style={{ fontSize: 12, fontWeight: 800, color: '#9d174d' }}>
          讲解进度：第 {stepIdx + 1} / {W2_STEPS.length} 步
        </span>
      </div>

      <div className="whiteboard-tutor-split">
        <AiTeacherAvatarPanel
          mood={mood}
          speechText={quizFeedback || activeSpec.spoken}
          voiceEnabled={voiceEnabled}
          onToggleVoice={() => {
            setVoiceEnabled((v) => {
              if (v) ttsClient.stop();
              return !v;
            });
          }}
        />

        {/* Right Square-Grid Notebook Whiteboard */}
        <div
          data-testid="casew2-whiteboard"
          style={{
            backgroundColor: '#fffdf7',
            backgroundImage:
              'linear-gradient(to right, rgba(59, 130, 246, 0.11) 1px, transparent 1px), linear-gradient(to bottom, rgba(59, 130, 246, 0.11) 1px, transparent 1px)',
            backgroundSize: '26px 26px',
            borderRadius: 16,
            border: '2px solid #f5d0fe',
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
          }}
        >
          {/* Top Clean Problem Banner */}
          <div
            style={{
              background: 'rgba(255,255,255,0.94)',
              borderRadius: 12,
              border: '1.5px solid #e2e8f0',
              padding: '9px 14px',
              fontSize: 15,
              fontWeight: 900,
              color: '#0f172a',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <span>
              📄 题目净排：用竖式计算 <span style={{ color: '#2563eb' }}>38 + 27</span> ={' '}
              <span
                data-testid="w2-top-answer"
                style={{
                  display: 'inline-block',
                  minWidth: 44,
                  textAlign: 'center',
                  borderBottom: '2.5px solid #ec4899',
                  color: '#dc2626',
                  fontFamily: HANDWRITING_FONT,
                  fontSize: 20,
                }}
              >
                {showTopAnswer ? <span className="pb-ink-pop">65</span> : '  '}
              </span>
            </span>
            <span style={{ fontSize: 11.5, color: '#64748b', fontWeight: 700 }}>
              零畸变方格数位严格对齐
            </span>
          </div>

          {/* Center Vertical Calculation Grid + Live Handwritten Notes Side-by-Side */}
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: 18,
              alignItems: 'flex-start',
            }}
          >
            {/* Exact Column-Aligned Vertical Calculation Box */}
            <div
              style={{
                background: '#ffffff',
                borderRadius: 14,
                border: '1.5px solid #cbd5e1',
                padding: '12px 16px 16px',
                boxShadow: '0 4px 14px rgba(15, 23, 42, 0.05)',
              }}
            >
              {/* Column Headers: 符号 | 十位 | 个位 */}
              <div style={{ display: 'grid', gridTemplateColumns: '42px 56px 56px', marginBottom: 4 }}>
                <div />
                <div
                  style={{
                    textAlign: 'center',
                    fontSize: 12,
                    fontWeight: 800,
                    color: stepIdx >= 3 ? '#047857' : '#64748b',
                    background: stepIdx >= 3 ? '#d1fae5' : 'transparent',
                    borderRadius: 6,
                    padding: '2px 0',
                  }}
                >
                  十位
                </div>
                <div
                  style={{
                    textAlign: 'center',
                    fontSize: 12,
                    fontWeight: 800,
                    color: stepIdx === 1 ? '#b45309' : '#64748b',
                    background: stepIdx === 1 ? '#fef3c7' : 'transparent',
                    borderRadius: 6,
                    padding: '2px 0',
                  }}
                >
                  个位
                </div>
              </div>

              {/* Row 1: 3 8 */}
              <div style={{ display: 'grid', gridTemplateColumns: '42px 56px 56px' }}>
                <div style={{ ...cellStyle, width: 42, border: 'none' }} />
                <div
                  style={{
                    ...cellStyle,
                    background: stepIdx >= 3 ? 'rgba(167, 243, 208, 0.35)' : '#ffffff',
                  }}
                >
                  3
                </div>
                <div
                  style={{
                    ...cellStyle,
                    background: stepIdx === 1 ? 'rgba(253, 224, 71, 0.38)' : '#ffffff',
                  }}
                >
                  8
                </div>
              </div>

              {/* Row 2: + 2 7 (with Red Carry "1" flying onto bottom-right of Tens cell!) */}
              <div style={{ display: 'grid', gridTemplateColumns: '42px 56px 56px' }}>
                <div style={{ ...cellStyle, width: 42, border: 'none', color: '#2563eb' }}>+</div>
                <div
                  style={{
                    ...cellStyle,
                    background: stepIdx >= 3 ? 'rgba(167, 243, 208, 0.35)' : '#ffffff',
                  }}
                >
                  2
                  {showOnesAndCarry && (
                    <span
                      data-testid="w2-carry-one"
                      className="pb-carry-fly"
                      style={{
                        position: 'absolute',
                        right: 4,
                        bottom: 2,
                        fontSize: 16,
                        fontWeight: 900,
                        color: '#dc2626',
                        background: '#fee2e2',
                        borderRadius: '50%',
                        width: 20,
                        height: 20,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        border: '1.5px solid #ef4444',
                      }}
                    >
                      1
                    </span>
                  )}
                </div>
                <div
                  style={{
                    ...cellStyle,
                    background: stepIdx === 1 ? 'rgba(253, 224, 71, 0.38)' : '#ffffff',
                  }}
                >
                  7
                </div>
              </div>

              {/* Horizontal Calculation Bar */}
              <div
                style={{
                  height: 3.5,
                  background: '#0f172a',
                  borderRadius: 2,
                  margin: '4px 0',
                }}
              />

              {/* Row 3: Sum 6 5 */}
              <div style={{ display: 'grid', gridTemplateColumns: '42px 56px 56px' }}>
                <div style={{ ...cellStyle, width: 42, border: 'none' }} />
                <div
                  data-testid="w2-sum-tens"
                  style={{
                    ...cellStyle,
                    color: '#047857',
                    fontFamily: HANDWRITING_FONT,
                    fontSize: 34,
                  }}
                >
                  {showTensSum && <span className="pb-ink-pop">6</span>}
                </div>
                <div
                  data-testid="w2-sum-ones"
                  style={{
                    ...cellStyle,
                    color: '#dc2626',
                    fontFamily: HANDWRITING_FONT,
                    fontSize: 34,
                  }}
                >
                  {showOnesAndCarry && <span className="pb-ink-pop">5</span>}
                </div>
              </div>
            </div>

            {/* Streaming Handwritten Notes Column */}
            <div
              style={{
                flex: '1 1 250px',
                borderLeft: '3px solid rgba(244, 63, 94, 0.35)',
                paddingLeft: 14,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 800, color: '#9d174d' }}>
                ✍️ 老师同步手写板书
              </div>
              {visibleNotes.map((s) => {
                const isCur = s.stepIndex === stepIdx;
                const fullLen =
                  s.note.prefix.length +
                  (s.note.highlight?.length ?? 0) +
                  (s.note.suffix?.length ?? 0);
                return (
                  <StreamingHandwrittenLine
                    key={s.note.id}
                    entry={s.note}
                    revealedChars={isCur ? revealedChars : fullLen}
                    isCurrentlyWriting={isCur}
                  />
                );
              })}
            </div>
          </div>

          {/* Socratic Anti-Error Trap Question Card */}
          {isWaitingQuiz && (
            <div
              data-testid="casew2-socratic-quiz"
              style={{
                background: 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)',
                border: '2px solid #f59e0b',
                borderRadius: 14,
                padding: '12px 14px',
                display: 'flex',
                flexDirection: 'column',
                gap: 9,
              }}
            >
              <div style={{ fontSize: 14, fontWeight: 900, color: '#92400e' }}>
                🤔 老师考考你：如果十位忘了加红色的进位小 1，38 + 27 会误算成几？
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {[55, 65, 56].map((val) => (
                  <button
                    key={val}
                    type="button"
                    data-testid={`casew2-quiz-btn-${val}`}
                    onClick={() => handleQuizPick(val)}
                    style={{
                      minWidth: 74,
                      border: '2px solid #d97706',
                      background: '#ffffff',
                      color: '#92400e',
                      borderRadius: 12,
                      padding: '8px 18px',
                      fontSize: 18,
                      fontWeight: 900,
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                    }}
                  >
                    {val}
                  </button>
                ))}
              </div>
              {quizFeedback && (
                <div style={{ fontSize: 12.5, fontWeight: 700, color: '#b45309' }}>
                  {quizFeedback}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
