import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MultimodalLessonSpec } from '../../core/multimodalSpecAdapter';
import { HighlightedStemBanner, SocraticQuizCard } from './HighlightedStemBanner';

const HANDWRITING_FONT =
  '"Kaiti SC", "STKaiti", "KaiTi", "DFKai-SB", "PingFang SC", cursive, serif';

/** Brisk-yet-readable handwriting pace: 95 ms / char (~10.5 chars/sec), never flashing in instantly */
const HANDWRITE_CHAR_MS = 95;

type TeacherMood = 'speaking' | 'waiting_answer' | 'praising' | 'done';

/* ============================================================================
 * 1. Animated AI Teacher Half-Body Avatar Panel (Breathing, Blinking, Lip-Sync)
 * ============================================================================ */

const TeacherAvatarCard: React.FC<{
  mood: TeacherMood;
  speechText: string;
}> = ({ mood, speechText }) => {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setTick((t) => (t + 1) % 600), 65);
    return () => clearInterval(id);
  }, []);

  const tSec = tick * 0.065;
  const isBlinking = tSec % 3.4 > 3.24;
  const breathY = Math.sin(tSec * 2.1) * 2.1;
  const mouthOpen =
    mood === 'speaking'
      ? 3.2 + Math.abs(Math.sin(tSec * 14.2)) * 7.2 + Math.abs(Math.cos(tSec * 8.8)) * 2.2
      : mood === 'praising'
        ? 5.2
        : 2.0;
  const handWave =
    mood === 'speaking'
      ? Math.sin(tSec * 5.2) * 4.5
      : mood === 'praising'
        ? Math.sin(tSec * 7.5) * 3 - 6
        : 0;

  const badgeMap: Record<TeacherMood, { label: string; bg: string; color: string; border: string }> = {
    speaking: { label: '🎙️ 正在讲解 · 同步手写', bg: '#eef2ff', color: '#3730a3', border: '#818cf8' },
    waiting_answer: { label: '🤔 等你回答 · 考考你', bg: '#fef3c7', color: '#92400e', border: '#f59e0b' },
    praising: { label: '👍 答对啦！太棒了！', bg: '#d1fae5', color: '#065f46', border: '#10b981' },
    done: { label: '✨ 四步思路已掌握', bg: '#e0f2fe', color: '#0369a1', border: '#38bdf8' },
  };
  const badge = badgeMap[mood];

  return (
    <div
      data-testid="universal-whiteboard-teacher"
      style={{
        background: 'linear-gradient(180deg, #fff7ed 0%, #fef3c7 52%, #ffffff 100%)',
        borderRadius: 15,
        border: '1.5px solid #fed7aa',
        padding: 11,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 9,
      }}
    >
      <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: 12.5, fontWeight: 900, color: '#9a3412' }}>林老师 · AI 1对1 陪讲</span>
        <span
          style={{
            fontSize: 10.5,
            fontWeight: 800,
            color: '#be185d',
            background: '#fce7f3',
            borderRadius: 999,
            padding: '1px 7px',
          }}
        >
          名师板书
        </span>
      </div>

      {/* Half-body illustrated avatar */}
      <div
        style={{
          position: 'relative',
          width: 174,
          height: 174,
          borderRadius: 16,
          background: 'radial-gradient(circle at 50% 34%, #ffffff 0%, #ffedd5 68%, #fed7aa 100%)',
          border: '1.5px solid #fdba74',
          overflow: 'hidden',
          flexShrink: 0,
        }}
      >
        <svg viewBox="0 0 200 200" width="174" height="174" aria-label="AI林老师形象">
          <circle cx="100" cy="86" r="72" fill="rgba(255,255,255,0.62)" />
          <g transform={`translate(0, ${breathY.toFixed(2)})`}>
            {/* Hair back */}
            <path d="M 48 92 C 45 40, 155 40, 152 92 L 156 154 C 156 164, 44 164, 44 154 Z" fill="#432818" />
            {/* Warm coral sweater */}
            <path d="M 38 198 C 44 152, 70 144, 100 144 C 130 144, 156 152, 162 198 Z" fill="#f97316" />
            <path d="M 80 144 L 100 164 L 120 144 L 114 140 L 100 152 L 86 140 Z" fill="#ffffff" />
            <circle cx="100" cy="176" r="2.8" fill="#fed7aa" />
            <circle cx="100" cy="189" r="2.8" fill="#fed7aa" />
            {/* Neck & Face */}
            <rect x="89" y="128" width="22" height="22" rx="9" fill="#fde2c4" />
            <ellipse cx="100" cy="94" rx="40" ry="44" fill="#ffe7cd" />
            {/* Bangs & Hairpin */}
            <path
              d="M 58 84 C 60 48, 140 48, 142 84 C 134 68, 118 62, 100 66 C 82 70, 68 68, 58 84 Z"
              fill="#432818"
            />
            <rect x="122" y="61" width="14" height="4.5" rx="2.2" fill="#facc15" transform="rotate(18 129 63)" />
            {/* Eyebrows */}
            <path d="M 74 79 Q 84 74 92 78" fill="none" stroke="#432818" strokeWidth="2.3" strokeLinecap="round" />
            <path d="M 108 78 Q 116 74 126 79" fill="none" stroke="#432818" strokeWidth="2.3" strokeLinecap="round" />
            {/* Glasses */}
            <circle cx="84" cy="92" r="12.5" fill="rgba(255,255,255,0.28)" stroke="#78350f" strokeWidth="2.2" />
            <circle cx="116" cy="92" r="12.5" fill="rgba(255,255,255,0.28)" stroke="#78350f" strokeWidth="2.2" />
            <line x1="96.5" y1="92" x2="103.5" y2="92" stroke="#78350f" strokeWidth="2.2" />
            {/* Eyes */}
            {isBlinking ? (
              <>
                <path d="M 77 92 Q 84 96 91 92" fill="none" stroke="#1e293b" strokeWidth="2.4" strokeLinecap="round" />
                <path d="M 109 92 Q 116 96 123 92" fill="none" stroke="#1e293b" strokeWidth="2.4" strokeLinecap="round" />
              </>
            ) : (
              <>
                <circle cx="84" cy="92" r="4.4" fill="#1e293b" />
                <circle cx="86" cy="90" r="1.5" fill="#ffffff" />
                <circle cx="116" cy="92" r="4.4" fill="#1e293b" />
                <circle cx="118" cy="90" r="1.5" fill="#ffffff" />
              </>
            )}
            {/* Rosy cheeks */}
            <ellipse cx="70" cy="105" rx="7" ry="4" fill="#fda4af" opacity="0.58" />
            <ellipse cx="130" cy="105" rx="7" ry="4" fill="#fda4af" opacity="0.58" />
            {/* Lip-sync mouth */}
            {mood === 'speaking' ? (
              <ellipse
                cx="100"
                cy="115"
                rx="8.2"
                ry={Math.max(2.5, mouthOpen * 0.62)}
                fill="#be123c"
                stroke="#881337"
                strokeWidth="1.4"
              />
            ) : (
              <path
                d="M 90 113 Q 100 123 110 113"
                fill="none"
                stroke="#be123c"
                strokeWidth="2.8"
                strokeLinecap="round"
              />
            )}
            {/* Gesture hand */}
            <g transform={`translate(${mood === 'praising' ? 148 : 152}, ${(154 + handWave).toFixed(1)})`}>
              {mood === 'praising' ? (
                <>
                  <circle cx="0" cy="0" r="12" fill="#ffe7cd" stroke="#e2b38a" strokeWidth="1.4" />
                  <rect x="-4" y="-19" width="7" height="14" rx="3.5" fill="#ffe7cd" stroke="#e2b38a" strokeWidth="1.4" />
                  <text x="-8" y="4" fontSize="14">✨</text>
                </>
              ) : (
                <>
                  <ellipse cx="0" cy="0" rx="11" ry="8.5" fill="#ffe7cd" stroke="#e2b38a" strokeWidth="1.4" />
                  <rect x="7" y="-5" width="16" height="5.5" rx="2.7" fill="#ffe7cd" stroke="#e2b38a" strokeWidth="1.3" />
                </>
              )}
            </g>
          </g>
        </svg>

        {mood === 'speaking' && (
          <div
            style={{
              position: 'absolute',
              right: 7,
              bottom: 7,
              display: 'flex',
              alignItems: 'flex-end',
              gap: 2.5,
              background: 'rgba(15, 23, 42, 0.72)',
              borderRadius: 999,
              padding: '4px 7px',
              height: 18,
            }}
          >
            {[0.4, 0.9, 0.65, 1].map((h, i) => (
              <span
                key={i}
                style={{
                  width: 3,
                  height: `${Math.round(h * 11)}px`,
                  borderRadius: 2,
                  background: '#fbbf24',
                  animation: `pbTutorWaveBar ${0.42 + i * 0.11}s ease-in-out infinite`,
                }}
              />
            ))}
          </div>
        )}
      </div>

      {/* Live Status Pill */}
      <div
        style={{
          width: '100%',
          textAlign: 'center',
          fontSize: 11.5,
          fontWeight: 900,
          background: badge.bg,
          color: badge.color,
          border: `1px solid ${badge.border}`,
          borderRadius: 999,
          padding: '4px 9px',
        }}
      >
        {badge.label}
      </div>

      {/* Speech Bubble */}
      <div
        style={{
          width: '100%',
          background: '#ffffff',
          border: '1px solid #fed7aa',
          borderRadius: 11,
          padding: '8px 10px',
          fontSize: 12.5,
          fontWeight: 700,
          color: '#334155',
          lineHeight: 1.55,
          minHeight: 62,
        }}
      >
        “{speechText}”
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. Optional Embedded Vertical-Arithmetic / Compare-Eq Visual Panel
 * ============================================================================ */

const EmbeddedVerticalGrid: React.FC<{
  a: number;
  b: number;
  op: '+' | '-';
  result: number;
  hasCarryOrBorrow: boolean;
  activeStep: number;
}> = ({ a, b, op, result, hasCarryOrBorrow, activeStep }) => {
  const digits = Math.max(String(a).length, String(b).length, String(result).length, 2);
  const pad = (n: number) => String(n).padStart(digits, ' ').split('');
  const aArr = pad(a);
  const bArr = pad(b);
  const rArr = pad(result);
  const colNames = digits === 3 ? ['百位', '十位', '个位'] : ['十位', '个位'];
  const showResult = activeStep >= 2;

  const cell: React.CSSProperties = {
    width: 44,
    height: 44,
    border: '1px solid rgba(148, 163, 184, 0.45)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: 24,
    fontWeight: 900,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    position: 'relative',
  };

  return (
    <div
      data-testid="whiteboard-embedded-vertical"
      style={{
        background: '#ffffff',
        borderRadius: 12,
        border: '1.5px solid #cbd5e1',
        padding: '10px 14px',
        display: 'inline-flex',
        flexDirection: 'column',
        alignSelf: 'flex-start',
        boxShadow: '0 4px 12px rgba(15, 23, 42, 0.05)',
      }}
    >
      <div style={{ display: 'flex', marginLeft: 32, marginBottom: 3 }}>
        {colNames.map((cn, i) => (
          <div
            key={cn}
            style={{
              width: 44,
              textAlign: 'center',
              fontSize: 11,
              fontWeight: 800,
              color: activeStep >= 2 && i === colNames.length - 1 ? '#b45309' : '#64748b',
            }}
          >
            {cn}
          </div>
        ))}
      </div>
      {/* Row 1 */}
      <div style={{ display: 'flex' }}>
        <div style={{ ...cell, width: 32, border: 'none' }} />
        {aArr.map((ch, i) => (
          <div key={i} style={{ ...cell, background: '#ffffff' }}>
            {ch}
            {op === '-' && hasCarryOrBorrow && showResult && i === aArr.length - 2 && (
              <span
                style={{
                  position: 'absolute',
                  top: 2,
                  right: 5,
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: '#ef4444',
                }}
                title="借位点"
              />
            )}
          </div>
        ))}
      </div>
      {/* Row 2 */}
      <div style={{ display: 'flex' }}>
        <div style={{ ...cell, width: 32, border: 'none', color: '#2563eb' }}>{op}</div>
        {bArr.map((ch, i) => (
          <div key={i} style={{ ...cell, background: '#ffffff' }}>
            {ch}
            {op === '+' && hasCarryOrBorrow && showResult && i === bArr.length - 2 && (
              <span
                className="pb-carry-fly"
                style={{
                  position: 'absolute',
                  right: 3,
                  bottom: 2,
                  width: 17,
                  height: 17,
                  borderRadius: '50%',
                  background: '#fee2e2',
                  border: '1.5px solid #ef4444',
                  color: '#dc2626',
                  fontSize: 12,
                  fontWeight: 900,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                1
              </span>
            )}
          </div>
        ))}
      </div>
      <div style={{ height: 3, background: '#0f172a', borderRadius: 2, margin: '4px 0' }} />
      {/* Result Row */}
      <div style={{ display: 'flex' }}>
        <div style={{ ...cell, width: 32, border: 'none' }} />
        {rArr.map((ch, i) => (
          <div
            key={i}
            style={{
              ...cell,
              color: '#dc2626',
              fontFamily: HANDWRITING_FONT,
              fontSize: 28,
            }}
          >
            {showResult ? <span className="pb-ink-pop">{ch}</span> : ''}
          </div>
        ))}
      </div>
    </div>
  );
};

/* ============================================================================
 * 3. Main Parameterized WhiteboardTutorView (4-Step Streaming 95ms/char)
 * ============================================================================ */

interface BoardLineSpec {
  id: string;
  stepIndex: number; // 0..3
  tag: string;
  tagColor: string;
  highlightBg?: string;
  text: string;
}

export interface WhiteboardTutorViewProps {
  spec: MultimodalLessonSpec;
  activeStep: number; // 0 | 1 | 2 | 3
  stepRunNonce: number;
  quizSolved: boolean;
  onQuizSolved: () => void;
  onQuizAttempt?: (correct: boolean, feedback: string) => void;
}

export const WhiteboardTutorView: React.FC<WhiteboardTutorViewProps> = ({
  spec,
  activeStep,
  stepRunNonce,
  quizSolved,
  onQuizSolved,
  onQuizAttempt,
}) => {
  const [revealedChars, setRevealedChars] = useState<number>(0);
  const [skipQuizSummary, setSkipQuizSummary] = useState<boolean>(false);
  const [quizFeedback, setQuizFeedback] = useState<string | null>(null);
  const [isDoneWritingCurrent, setIsDoneWritingCurrent] = useState<boolean>(false);
  const prevStepRef = useRef<number>(activeStep);

  // Build canonical 4-step board lines from spec.thinking_guide
  const allLines = useMemo<BoardLineSpec[]>(() => {
    const g = spec.thinking_guide;
    const lines: BoardLineSpec[] = [
      {
        id: 'step-0',
        stepIndex: 0,
        tag: '① 读懂题意',
        tagColor: '#1d4ed8',
        text: g.step1_understand,
      },
      {
        id: 'step-1',
        stepIndex: 1,
        tag: '☆ 破题思路',
        tagColor: '#b45309',
        highlightBg: 'rgba(253, 224, 71, 0.72)',
        text: g.step2_breakthrough,
      },
    ];
    g.step3_derivation.forEach((derLine, i) => {
      lines.push({
        id: `step-2-${i}`,
        stepIndex: 2,
        tag: i === 0 ? '✏️ 分步推演' : '↳ 接着算',
        tagColor: '#047857',
        highlightBg: i === g.step3_derivation.length - 1 ? 'rgba(167, 243, 208, 0.65)' : undefined,
        text: derLine,
      });
    });
    lines.push({
      id: 'step-3-takeaway',
      stepIndex: 3,
      tag: '💡 口诀与作答',
      tagColor: '#9d174d',
      highlightBg: 'rgba(251, 207, 232, 0.65)',
      text: `${g.step4_takeaway}  ✅ ${spec.formula_summary || spec.answer}`,
    });
    return lines;
  }, [spec]);

  // Reset quiz feedback when moving off step 3 or switching problem
  useEffect(() => {
    if (prevStepRef.current !== activeStep) {
      prevStepRef.current = activeStep;
      setQuizFeedback(null);
    }
  }, [activeStep]);

  useEffect(() => {
    setSkipQuizSummary(false);
    setQuizFeedback(null);
  }, [spec.stem, spec.title]);

  const currentStepLines = useMemo(
    () => allLines.filter((l) => l.stepIndex === activeStep),
    [allLines, activeStep]
  );
  const currentStepTotalChars = useMemo(
    () => currentStepLines.reduce((acc, l) => acc + l.text.length, 0),
    [currentStepLines]
  );

  const waitingOnQuiz = activeStep === 3 && !quizSolved && !skipQuizSummary;

  // Stream the active step's lines sequentially at 95 ms / char!
  useEffect(() => {
    if (waitingOnQuiz) {
      setRevealedChars(0);
      setIsDoneWritingCurrent(false);
      return;
    }

    setRevealedChars(0);
    setIsDoneWritingCurrent(false);
    let cur = 0;
    const total = Math.max(1, currentStepTotalChars);
    const iv = setInterval(() => {
      cur += 1;
      setRevealedChars(cur);
      if (cur >= total) {
        clearInterval(iv);
        setIsDoneWritingCurrent(true);
      }
    }, HANDWRITE_CHAR_MS);

    return () => clearInterval(iv);
  }, [activeStep, stepRunNonce, waitingOnQuiz, currentStepTotalChars]);

  const historyLines = useMemo(
    () => allLines.filter((l) => l.stepIndex < activeStep),
    [allLines, activeStep]
  );

  // Allocate `revealedChars` across the lines in `currentStepLines` sequentially
  const renderedCurrentLines = useMemo(() => {
    if (waitingOnQuiz) return [];
    let remaining = revealedChars;
    return currentStepLines
      .map((line) => {
        const showCount = Math.max(0, Math.min(line.text.length, remaining));
        remaining = Math.max(0, remaining - line.text.length);
        return { line, showCount };
      })
      .filter((entry, idx) => idx === 0 || entry.showCount > 0);
  }, [currentStepLines, revealedChars, waitingOnQuiz]);

  const mood: TeacherMood = waitingOnQuiz
    ? 'waiting_answer'
    : activeStep === 3 && quizSolved && isDoneWritingCurrent
      ? 'done'
      : activeStep === 3 && quizSolved
        ? 'praising'
        : isDoneWritingCurrent && activeStep === 3
          ? 'done'
          : 'speaking';

  const speechText = useMemo(() => {
    if (quizFeedback) return quizFeedback;
    if (activeStep === 0) return `第一步先读懂题意：${spec.thinking_guide.step1_understand}`;
    if (activeStep === 1) return `第二步看破题关键：${spec.thinking_guide.step2_breakthrough}`;
    if (activeStep === 2) return `第三步跟着老师一步步推演：${spec.thinking_guide.step3_derivation.join(' ')}`;
    if (waitingOnQuiz) return `现在老师考考你：${spec.quiz.prompt}`;
    return `总结一下口诀：${spec.thinking_guide.step4_takeaway}`;
  }, [activeStep, quizFeedback, spec, waitingOnQuiz]);

  // Optional embedded arithmetic visual
  const p = spec.payload;
  const verticalData =
    spec.subtype === 'vertical_arith' &&
    typeof p.a === 'number' &&
    typeof p.b === 'number' &&
    typeof p.result === 'number'
      ? {
          a: p.a,
          b: p.b,
          op: (p.op === '-' ? '-' : '+') as '+' | '-',
          result: p.result,
          hasCarryOrBorrow: Boolean(p.hasCarryOrBorrow),
        }
      : null;

  const compareItems =
    spec.subtype === 'compare_eq' && Array.isArray(p.items)
      ? (p.items as Array<{ left: string; right: string; symbol: string; reason?: string }>)
      : null;

  return (
    <div className="whiteboard-tutor-split-wrap">
      <div className="whiteboard-tutor-split">
        {/* Left AI Teacher Panel */}
        <TeacherAvatarCard mood={mood} speechText={speechText} />

      {/* Right Cream Ruled/Grid Stationery Whiteboard */}
      <div
        data-testid="universal-whiteboard-canvas"
        style={{
          backgroundColor: '#fffdf7',
          backgroundImage:
            'linear-gradient(to right, rgba(148, 163, 184, 0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.14) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
          borderRadius: 15,
          border: '1.5px solid #f5d0fe',
          padding: '12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 11,
          boxShadow: 'inset 0 2px 10px rgba(15, 23, 42, 0.04)',
        }}
      >
        {/* Top Clean Stem + Dynamic Key-Clue Highlighter */}
        <HighlightedStemBanner
          stem={spec.stem}
          keyClues={spec.thinking_guide.key_clues}
          highlightActive
        />

        {/* Embedded Compare Equations Strip (if subtype === 'compare_eq') */}
        {compareItems && compareItems.length > 0 && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
              gap: 8,
            }}
          >
            {compareItems.map((ci, idx) => (
              <div
                key={idx}
                style={{
                  background: activeStep >= 2 ? '#eff6ff' : '#ffffff',
                  border: activeStep >= 2 ? '1.5px solid #60a5fa' : '1px solid #e2e8f0',
                  borderRadius: 10,
                  padding: '8px 11px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 15,
                  fontWeight: 800,
                  color: '#0f172a',
                }}
              >
                <span style={{ fontSize: 12, color: '#64748b' }}>({idx + 1})</span>
                <span>{ci.left}</span>
                <span
                  style={{
                    width: 25,
                    height: 25,
                    borderRadius: '50%',
                    border: '2px solid #94a3b8',
                    background: '#ffffff',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: '#dc2626',
                    fontFamily: HANDWRITING_FONT,
                    fontSize: 18,
                  }}
                >
                  {activeStep >= 2 ? <span className="pb-ink-pop">{ci.symbol}</span> : ''}
                </span>
                <span>{ci.right}</span>
              </div>
            ))}
          </div>
        )}

        {/* Middle Row: Optional Vertical Grid + Streaming Handwritten Notes */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, alignItems: 'flex-start' }}>
          {verticalData && (
            <EmbeddedVerticalGrid
              a={verticalData.a}
              b={verticalData.b}
              op={verticalData.op}
              result={verticalData.result}
              hasCarryOrBorrow={verticalData.hasCarryOrBorrow}
              activeStep={activeStep}
            />
          )}

          {/* Streaming Handwritten Notes Area (95 ms/char) */}
          <div
            data-testid="universal-whiteboard-notes"
            style={{
              flex: '1 1 260px',
              minHeight: 150,
              borderLeft: '3px solid rgba(244, 63, 94, 0.35)',
              paddingLeft: 13,
              display: 'flex',
              flexDirection: 'column',
              gap: 9,
            }}
          >
            <div style={{ fontSize: 12, fontWeight: 900, color: '#9d174d' }}>
              ✍️ 林老师同步手写板书（逐字书写）
            </div>

            {/* Completed earlier steps stay cleanly visible */}
            {historyLines.map((line) => (
              <div
                key={line.id}
                style={{
                  fontFamily: HANDWRITING_FONT,
                  fontSize: 17,
                  lineHeight: 1.72,
                  color: '#1e293b',
                  fontWeight: 700,
                }}
              >
                <span
                  style={{
                    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
                    fontSize: 11.5,
                    fontWeight: 900,
                    color: line.tagColor,
                    background: 'rgba(255,255,255,0.9)',
                    border: `1px solid ${line.tagColor}`,
                    borderRadius: 6,
                    padding: '1px 6px',
                    marginRight: 6,
                    verticalAlign: 'middle',
                  }}
                >
                  {line.tag}
                </span>
                <span
                  style={
                    line.highlightBg
                      ? {
                          background: `linear-gradient(180deg, transparent 54%, ${line.highlightBg} 54%)`,
                          padding: '0 2px',
                          borderRadius: 3,
                        }
                      : undefined
                  }
                >
                  {line.text}
                </span>
              </div>
            ))}

            {/* Current active step streaming at 95 ms / char */}
            {renderedCurrentLines.map(({ line, showCount }, idx) => {
              const isWritingThisLine =
                showCount < line.text.length &&
                idx === renderedCurrentLines.length - 1;
              return (
                <div
                  key={line.id}
                  style={{
                    fontFamily: HANDWRITING_FONT,
                    fontSize: 17,
                    lineHeight: 1.72,
                    color: '#0f172a',
                    fontWeight: 700,
                  }}
                >
                  <span
                    style={{
                      fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
                      fontSize: 11.5,
                      fontWeight: 900,
                      color: '#ffffff',
                      background: line.tagColor,
                      borderRadius: 6,
                      padding: '1.5px 7px',
                      marginRight: 6,
                      verticalAlign: 'middle',
                    }}
                  >
                    {line.tag}
                  </span>
                  <span
                    style={
                      line.highlightBg
                        ? {
                            background: `linear-gradient(180deg, transparent 54%, ${line.highlightBg} 54%)`,
                            padding: '0 2px',
                            borderRadius: 3,
                          }
                        : undefined
                    }
                  >
                    {line.text.slice(0, showCount)}
                  </span>
                  {isWritingThisLine && (
                    <span
                      aria-hidden="true"
                      className="pb-pen-wiggle"
                      style={{ marginLeft: 3, fontSize: 15 }}
                    >
                      ✏️
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Step ④ Interactive Socratic Quiz */}
        {activeStep === 3 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <SocraticQuizCard
              quiz={spec.quiz}
              solved={quizSolved}
              onSolved={onQuizSolved}
              onAttempt={(correct, fb) => {
                setQuizFeedback(fb);
                onQuizAttempt?.(correct, fb);
              }}
            />
            {waitingOnQuiz && (
              <button
                type="button"
                onClick={() => setSkipQuizSummary(true)}
                style={{
                  alignSelf: 'flex-end',
                  border: 'none',
                  background: 'transparent',
                  color: '#64748b',
                  fontSize: 11.5,
                  fontWeight: 700,
                  cursor: 'pointer',
                  textDecoration: 'underline',
                  fontFamily: 'inherit',
                }}
              >
                先直接看口诀总结 →
              </button>
            )}
          </div>
        )}
      </div>
      </div>
    </div>
  );
};
