import React, { useEffect, useMemo, useState } from 'react';
import { MultimodalLessonSpec, MultimodalQuizSpec } from '../../core/multimodalSpecAdapter';

/* ============================================================================
 * 1. HighlightedStemBanner: Minimal Original Problem + Sequential Clue Markers
 * ============================================================================ */

interface HighlightedStemBannerProps {
  stem: string;
  keyClues?: string[];
  /** When true, highlights key clues inside the original stem */
  highlightActive: boolean;
  /** When true (Step 0), illuminates each clue mark sequentially one-by-one */
  staggerReveal?: boolean;
  /** Incremented on step replay to re-run sequential highlight illumination */
  stepRunNonce?: number;
  compact?: boolean;
}

const CLUE_STYLES = [
  { bg: 'rgba(253, 224, 71, 0.58)', border: '#eab308', text: '#713f12' },
  { bg: 'rgba(167, 243, 208, 0.62)', border: '#10b981', text: '#065f46' },
  { bg: 'rgba(191, 219, 254, 0.62)', border: '#3b82f6', text: '#1e3a8a' },
  { bg: 'rgba(254, 215, 170, 0.66)', border: '#f97316', text: '#9a3412' },
];

export const HighlightedStemBanner: React.FC<HighlightedStemBannerProps> = ({
  stem,
  keyClues = [],
  highlightActive,
  staggerReveal = false,
  stepRunNonce = 0,
  compact = false,
}) => {
  const { segments, totalClueSpans } = useMemo(() => {
    const cleanStem = (stem || '').trim();
    if (!highlightActive || keyClues.length === 0 || !cleanStem) {
      return { segments: [{ text: cleanStem, clueIdx: -1, spanOrder: -1 }], totalClueSpans: 0 };
    }

    const uniqueClues = Array.from(
      new Set(keyClues.map((c) => c.trim()).filter((c) => c.length >= 2))
    ).sort((a, b) => b.length - a.length);

    if (uniqueClues.length === 0) {
      return { segments: [{ text: cleanStem, clueIdx: -1, spanOrder: -1 }], totalClueSpans: 0 };
    }

    const spans: Array<{ start: number; end: number; clueIdx: number }> = [];
    uniqueClues.forEach((clue, idx) => {
      let searchFrom = 0;
      while (searchFrom < cleanStem.length) {
        const pos = cleanStem.indexOf(clue, searchFrom);
        if (pos === -1) break;
        const end = pos + clue.length;
        const overlaps = spans.some((s) => !(end <= s.start || pos >= s.end));
        if (!overlaps) {
          spans.push({ start: pos, end, clueIdx: idx });
        }
        searchFrom = end;
      }
    });

    spans.sort((a, b) => a.start - b.start);
    const out: Array<{ text: string; clueIdx: number; spanOrder: number }> = [];
    let cursor = 0;
    let spanOrd = 0;
    for (const sp of spans) {
      if (sp.start > cursor) {
        out.push({ text: cleanStem.slice(cursor, sp.start), clueIdx: -1, spanOrder: -1 });
      }
      out.push({ text: cleanStem.slice(sp.start, sp.end), clueIdx: sp.clueIdx, spanOrder: spanOrd });
      spanOrd += 1;
      cursor = sp.end;
    }
    if (cursor < cleanStem.length) {
      out.push({ text: cleanStem.slice(cursor), clueIdx: -1, spanOrder: -1 });
    }
    return { segments: out, totalClueSpans: spanOrd };
  }, [stem, keyClues, highlightActive]);

  const [litCount, setLitCount] = useState<number>(staggerReveal ? 0 : 999);

  // Sequentially light up each clue mark on Step ① so the student's eye tracks key conditions naturally!
  useEffect(() => {
    if (!staggerReveal || totalClueSpans === 0) {
      setLitCount(999);
      return;
    }
    setLitCount(0);
    let cur = 0;
    const iv = setInterval(() => {
      cur += 1;
      setLitCount(cur);
      if (cur >= totalClueSpans) clearInterval(iv);
    }, 300);
    return () => clearInterval(iv);
  }, [staggerReveal, totalClueSpans, stepRunNonce, stem]);

  return (
    <div
      data-testid="multimodal-stem-banner"
      style={{
        background: '#ffffff',
        borderRadius: 12,
        border: '1px solid #e2e8f0',
        padding: compact ? '9px 11px' : '11px 13px',
        display: 'flex',
        flexDirection: 'column',
        gap: 5,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <span style={{ fontSize: 11.5, fontWeight: 800, color: '#64748b', letterSpacing: 0.3 }}>
          原题
        </span>
        {highlightActive && totalClueSpans > 0 && (
          <span style={{ fontSize: 11, fontWeight: 600, color: '#94a3b8' }}>
            重点条件已荧光笔标出
          </span>
        )}
      </div>

      <div
        style={{
          fontSize: compact ? 14 : 15,
          fontWeight: 700,
          color: '#0f172a',
          lineHeight: 1.72,
          wordBreak: 'break-word',
        }}
      >
        {segments.map((seg, i) => {
          if (seg.clueIdx < 0) return <span key={i}>{seg.text}</span>;
          const isLit = !staggerReveal || seg.spanOrder < litCount;
          if (!isLit) {
            return <span key={i}>{seg.text}</span>;
          }
          const st = CLUE_STYLES[seg.clueIdx % CLUE_STYLES.length];
          return (
            <mark
              key={i}
              className={staggerReveal ? 'pb-clue-mark' : undefined}
              style={{
                background: st.bg,
                color: st.text,
                borderBottom: `2px solid ${st.border}`,
                borderRadius: 4,
                padding: '0 3px',
                fontWeight: 800,
              }}
            >
              {seg.text}
            </mark>
          );
        })}
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. SocraticQuizCard: Step ④ Interactive Check with Praise / Gentle Retry
 * ============================================================================ */

export const SocraticQuizCard: React.FC<{
  quiz: MultimodalQuizSpec;
  solved: boolean;
  onSolved: () => void;
  onAttempt?: (correct: boolean, feedback: string) => void;
}> = ({ quiz, solved, onSolved, onAttempt }) => {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handlePick = (idx: number) => {
    setSelectedIdx(idx);
    const isCorrect = idx === quiz.correct_index;
    const msg = isCorrect
      ? quiz.feedback_correct || '✅ 太棒啦！你完全明白了这道题的破题思路！'
      : quiz.feedback_retry || '💡 再想一想哦，回看第 ② 步的破题思路再选一次！';
    setFeedback(msg);
    onAttempt?.(isCorrect, msg);
    if (isCorrect) {
      onSolved();
    }
  };

  return (
    <div
      data-testid="multimodal-socratic-quiz"
      style={{
        background: solved
          ? 'linear-gradient(135deg, #ecfdf5 0%, #d1fae5 100%)'
          : '#fffbeb',
        border: solved ? '1px solid #34d399' : '1px solid #fde68a',
        borderRadius: 12,
        padding: '11px 13px',
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
      }}
    >
      <div style={{ fontSize: 13.5, fontWeight: 800, color: solved ? '#065f46' : '#92400e' }}>
        {solved ? '🎉 答对啦！思路完全掌握' : `考考你：${quiz.prompt}`}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {quiz.options.map((opt, idx) => {
          const isPicked = selectedIdx === idx;
          const isCorrectOpt = idx === quiz.correct_index;
          const showGreen = solved && isCorrectOpt;
          const showAmber = isPicked && !isCorrectOpt && !solved;
          return (
            <button
              key={`${opt}-${idx}`}
              type="button"
              data-testid={`multimodal-quiz-opt-${idx}`}
              onClick={() => handlePick(idx)}
              style={{
                flex: '1 1 130px',
                textAlign: 'left',
                border: showGreen
                  ? '1.5px solid #059669'
                  : showAmber
                    ? '1.5px solid #f97316'
                    : '1px solid #fcd34d',
                background: showGreen ? '#10b981' : showAmber ? '#ffedd5' : '#ffffff',
                color: showGreen ? '#ffffff' : '#78350f',
                borderRadius: 10,
                padding: '8px 11px',
                fontSize: 13,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                lineHeight: 1.4,
              }}
            >
              {String.fromCharCode(65 + idx)}. {opt}
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          style={{
            fontSize: 12.5,
            fontWeight: 700,
            color: solved ? '#065f46' : '#9a3412',
            background: 'rgba(255,255,255,0.88)',
            borderRadius: 8,
            padding: '7px 10px',
            lineHeight: 1.5,
          }}
        >
          {feedback}
        </div>
      )}
    </div>
  );
};

/* ============================================================================
 * 3. ThinkingStepInsightCard: Clean, Lightweight Companion below Visual Stages
 * ============================================================================ */

export const ThinkingStepInsightCard: React.FC<{
  spec: MultimodalLessonSpec;
  activeStep: number; // 0 | 1 | 2 | 3
  stepRunNonce?: number;
  quizSolved: boolean;
  onQuizSolved: () => void;
  onQuizAttempt?: (correct: boolean, feedback: string) => void;
}> = ({ spec, activeStep, stepRunNonce = 0, quizSolved, onQuizSolved, onQuizAttempt }) => {
  const g = spec.thinking_guide;

  if (activeStep === 0) {
    return (
      <div
        data-testid="multimodal-thinking-insight-card"
        style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
      >
        <HighlightedStemBanner
          stem={spec.stem}
          keyClues={g.key_clues}
          highlightActive
          staggerReveal
          stepRunNonce={stepRunNonce}
          compact
        />
        <div
          style={{
            background: '#f8fafc',
            borderLeft: '3px solid #2563eb',
            borderRadius: 8,
            padding: '9px 11px',
            fontSize: 13.5,
            fontWeight: 700,
            color: '#1e3a8a',
            lineHeight: 1.62,
          }}
        >
          {g.step1_understand}
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="multimodal-thinking-insight-card"
      style={{ display: 'flex', flexDirection: 'column', gap: 9 }}
    >
      {activeStep === 1 && (
        <div
          style={{
            background: '#fffbeb',
            borderLeft: '3px solid #f59e0b',
            borderRadius: 10,
            padding: '10px 12px',
            fontSize: 14,
            fontWeight: 800,
            color: '#78350f',
            lineHeight: 1.65,
          }}
        >
          💡 {g.step2_breakthrough}
        </div>
      )}

      {activeStep === 2 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {g.step3_derivation.map((line, i) => (
            <div
              key={i}
              style={{
                background: i === g.step3_derivation.length - 1 ? '#ecfdf5' : '#f8fafc',
                border:
                  i === g.step3_derivation.length - 1
                    ? '1px solid #6ee7b7'
                    : '1px solid #e2e8f0',
                borderRadius: 9,
                padding: '8px 11px',
                fontSize: 13.5,
                fontWeight: 700,
                color: '#0f172a',
                lineHeight: 1.58,
              }}
            >
              {line}
            </div>
          ))}
        </div>
      )}

      {activeStep === 3 && (
        <>
          <SocraticQuizCard
            quiz={spec.quiz}
            solved={quizSolved}
            onSolved={onQuizSolved}
            onAttempt={onQuizAttempt}
          />
          <div
            style={{
              background: '#f0fdf4',
              border: '1px solid #a7f3d0',
              borderRadius: 11,
              padding: '10px 12px',
              display: 'flex',
              flexDirection: 'column',
              gap: 5,
            }}
          >
            <div style={{ fontSize: 12.5, fontWeight: 800, color: '#065f46' }}>
              口诀总结与规范作答
            </div>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: '#0f172a', lineHeight: 1.6 }}>
              {g.step4_takeaway}
            </div>
            <div
              style={{
                marginTop: 2,
                fontSize: 13,
                fontWeight: 900,
                color: '#047857',
                background: '#ffffff',
                borderRadius: 8,
                padding: '6px 10px',
                border: '1px solid #d1fae5',
              }}
            >
              ✅ {spec.formula_summary || spec.answer}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
