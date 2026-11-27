import React, { useMemo, useState } from 'react';
import { MultimodalLessonSpec, MultimodalQuizSpec } from '../../core/multimodalSpecAdapter';

/* ============================================================================
 * 1. HighlightedStemBanner: Renders Original Problem + Dynamic Key-Clue Markers
 * ============================================================================ */

interface HighlightedStemBannerProps {
  stem: string;
  keyClues?: string[];
  /** When true (Step ① onward), illuminates key clues with warm yellow/mint markers */
  highlightActive: boolean;
  compact?: boolean;
}

const CLUE_STYLES = [
  { bg: 'rgba(253, 224, 71, 0.72)', border: '#eab308', text: '#854d0e' },
  { bg: 'rgba(167, 243, 208, 0.75)', border: '#10b981', text: '#065f46' },
  { bg: 'rgba(191, 219, 254, 0.75)', border: '#3b82f6', text: '#1e3a8a' },
  { bg: 'rgba(254, 215, 170, 0.78)', border: '#f97316', text: '#9a3412' },
];

export const HighlightedStemBanner: React.FC<HighlightedStemBannerProps> = ({
  stem,
  keyClues = [],
  highlightActive,
  compact = false,
}) => {
  const segments = useMemo(() => {
    const cleanStem = (stem || '').trim();
    if (!highlightActive || keyClues.length === 0 || !cleanStem) {
      return [{ text: cleanStem, clueIdx: -1 }];
    }

    // Sort longest clues first so multi-word phrases win over short substrings
    const uniqueClues = Array.from(
      new Set(keyClues.map((c) => c.trim()).filter((c) => c.length >= 2))
    ).sort((a, b) => b.length - a.length);

    if (uniqueClues.length === 0) {
      return [{ text: cleanStem, clueIdx: -1 }];
    }

    // Greedily locate non-overlapping intervals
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
    const out: Array<{ text: string; clueIdx: number }> = [];
    let cursor = 0;
    for (const sp of spans) {
      if (sp.start > cursor) {
        out.push({ text: cleanStem.slice(cursor, sp.start), clueIdx: -1 });
      }
      out.push({ text: cleanStem.slice(sp.start, sp.end), clueIdx: sp.clueIdx });
      cursor = sp.end;
    }
    if (cursor < cleanStem.length) {
      out.push({ text: cleanStem.slice(cursor), clueIdx: -1 });
    }
    return out;
  }, [stem, keyClues, highlightActive]);

  return (
    <div
      data-testid="multimodal-stem-banner"
      style={{
        background: 'rgba(255, 255, 255, 0.96)',
        borderRadius: 12,
        border: highlightActive ? '1.5px solid #f59e0b' : '1px solid #e2e8f0',
        padding: compact ? '8px 11px' : '10px 13px',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        transition: 'border-color 0.25s ease',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <span style={{ fontSize: 11.5, fontWeight: 900, color: '#92400e' }}>
          🔍 原题审题区{highlightActive ? '（已自动标出关键条件）' : ''}
        </span>
        {highlightActive && keyClues.length > 0 && (
          <span
            style={{
              fontSize: 10.5,
              fontWeight: 800,
              color: '#b45309',
              background: '#fef3c7',
              borderRadius: 999,
              padding: '1px 7px',
            }}
          >
            圈出 {Math.min(keyClues.length, 6)} 处重点
          </span>
        )}
      </div>

      <div
        style={{
          fontSize: compact ? 13.5 : 14.5,
          fontWeight: 700,
          color: '#0f172a',
          lineHeight: 1.65,
          wordBreak: 'break-word',
        }}
      >
        {segments.map((seg, i) => {
          if (seg.clueIdx < 0) return <span key={i}>{seg.text}</span>;
          const st = CLUE_STYLES[seg.clueIdx % CLUE_STYLES.length];
          return (
            <mark
              key={i}
              style={{
                background: st.bg,
                color: st.text,
                borderBottom: `2px solid ${st.border}`,
                borderRadius: 4,
                padding: '0 3px',
                fontWeight: 900,
              }}
            >
              {seg.text}
            </mark>
          );
        })}
      </div>

      {highlightActive && keyClues.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, paddingTop: 2 }}>
          {keyClues.slice(0, 6).map((clue, idx) => {
            const st = CLUE_STYLES[idx % CLUE_STYLES.length];
            return (
              <span
                key={`${clue}-${idx}`}
                style={{
                  fontSize: 11,
                  fontWeight: 800,
                  background: st.bg,
                  color: st.text,
                  border: `1px solid ${st.border}`,
                  borderRadius: 999,
                  padding: '1px 8px',
                }}
              >
                线索 {idx + 1}：{clue}
              </span>
            );
          })}
        </div>
      )}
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
          : 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)',
        border: solved ? '1.5px solid #10b981' : '1.5px solid #f59e0b',
        borderRadius: 13,
        padding: '11px 13px',
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
      }}
    >
      <div style={{ fontSize: 13.5, fontWeight: 900, color: solved ? '#065f46' : '#92400e' }}>
        {solved ? '🎉 恭喜答对！老师为你点赞 👍' : `🎯 老师考考你：${quiz.prompt}`}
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
                  ? '2px solid #059669'
                  : showAmber
                    ? '2px solid #f97316'
                    : '1.5px solid #d97706',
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
            fontWeight: 800,
            color: solved ? '#065f46' : '#9a3412',
            background: 'rgba(255,255,255,0.85)',
            borderRadius: 9,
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
 * 3. ThinkingStepInsightCard: Clear 4-Step Pedagogical Companion below Visuals
 * ============================================================================ */

export const ThinkingStepInsightCard: React.FC<{
  spec: MultimodalLessonSpec;
  activeStep: number; // 0 | 1 | 2 | 3
  quizSolved: boolean;
  onQuizSolved: () => void;
  onQuizAttempt?: (correct: boolean, feedback: string) => void;
}> = ({ spec, activeStep, quizSolved, onQuizSolved, onQuizAttempt }) => {
  const g = spec.thinking_guide;

  return (
    <div
      data-testid="multimodal-thinking-insight-card"
      style={{
        background: '#ffffff',
        borderRadius: 14,
        border: '1.5px solid #e2e8f0',
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      {activeStep === 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 13.5, fontWeight: 900, color: '#1d4ed8' }}>
            🔍 第 ① 步 · 读懂题意（先找已知条件 → 再看最终要求什么）
          </div>
          <HighlightedStemBanner
            stem={spec.stem}
            keyClues={g.key_clues}
            highlightActive
            compact
          />
          <div
            style={{
              background: '#eff6ff',
              borderLeft: '4px solid #3b82f6',
              borderRadius: 8,
              padding: '9px 11px',
              fontSize: 13.5,
              fontWeight: 700,
              color: '#1e3a8a',
              lineHeight: 1.6,
            }}
          >
            {g.step1_understand}
          </div>
        </div>
      )}

      {activeStep === 1 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 13.5, fontWeight: 900, color: '#b45309' }}>
            💡 第 ② 步 · 破题思路（核心！为什么要这么想？）
          </div>
          <div
            style={{
              background: 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)',
              border: '1.5px solid #f59e0b',
              borderRadius: 11,
              padding: '10px 12px',
              fontSize: 14,
              fontWeight: 800,
              color: '#78350f',
              lineHeight: 1.65,
            }}
          >
            ⭐ {g.step2_breakthrough}
          </div>
        </div>
      )}

      {activeStep === 2 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 13.5, fontWeight: 900, color: '#047857' }}>
            ✏️ 第 ③ 步 · 分步推演（每一步算什么现实含义 + 算式）
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {g.step3_derivation.map((line, i) => (
              <div
                key={i}
                style={{
                  background: i === g.step3_derivation.length - 1 ? '#ecfdf5' : '#f8fafc',
                  border:
                    i === g.step3_derivation.length - 1
                      ? '1.5px solid #10b981'
                      : '1px solid #e2e8f0',
                  borderRadius: 9,
                  padding: '8px 11px',
                  fontSize: 13.5,
                  fontWeight: 700,
                  color: '#0f172a',
                  lineHeight: 1.55,
                }}
              >
                {line}
              </div>
            ))}
          </div>
        </div>
      )}

      {activeStep === 3 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <SocraticQuizCard
            quiz={spec.quiz}
            solved={quizSolved}
            onSolved={onQuizSolved}
            onAttempt={onQuizAttempt}
          />
          <div
            style={{
              background: '#f0fdf4',
              border: '1.5px solid #34d399',
              borderRadius: 11,
              padding: '10px 12px',
              display: 'flex',
              flexDirection: 'column',
              gap: 5,
            }}
          >
            <div style={{ fontSize: 13, fontWeight: 900, color: '#065f46' }}>
              🧠 口诀锦囊与规范作答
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
                border: '1px solid #a7f3d0',
              }}
            >
              ✅ 最终结论：{spec.formula_summary || spec.answer}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
