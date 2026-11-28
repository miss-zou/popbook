import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MultimodalLessonSpec } from '../../core/multimodalSpecAdapter';
import { TtsPlaybackStatus } from '../../core/ttsClient';
import { HighlightedStemBanner, SocraticQuizCard } from './HighlightedStemBanner';

const HANDWRITING_FONT =
  '"Kaiti SC", "STKaiti", "KaiTi", "DFKai-SB", "PingFang SC", cursive, serif';

const DEFAULT_HANDWRITE_CHAR_MS = 95;
const AUDIO_START_FALLBACK_MS = 2200;

/* ============================================================================
 * 1. Optional Embedded Vertical-Arithmetic Visual Panel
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
    border: '1px solid rgba(148, 163, 184, 0.4)',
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
        border: '1px solid #cbd5e1',
        padding: '10px 14px',
        display: 'inline-flex',
        flexDirection: 'column',
        alignSelf: 'flex-start',
        boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)',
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
 * 1b. Compact Dynamic Equation Highlight Strip (For Pure Formula / Clever Calc)
 * ============================================================================ */

function parseHighlightEquation(
  formulaSummary: string,
  stem: string,
  answer: string
): { tokens: string[]; resultText: string } | null {
  const sources = [formulaSummary, stem, answer];
  const eqRe =
    /(\d+(?:\.\d+)?(?:\s*[+\-×÷*/]\s*\d+(?:\.\d+)?)+)\s*(?:=\s*(\d+(?:\.\d+)?))?/;
  for (const src of sources) {
    if (!src) continue;
    const m = src.match(eqRe);
    if (m) {
      const expr = m[1].replace(/\*/g, '×').replace(/\//g, '÷');
      const parts = expr.split(/(\s*[+\-×÷]\s*)/).map((t) => t.trim()).filter(Boolean);
      const ansFromMatch = m[2] || (answer.match(/\d+(?:\.\d+)?/)?.[0] ?? '');
      if (parts.length >= 3 && parts.length <= 7) {
        return { tokens: parts, resultText: ansFromMatch || '?' };
      }
    }
  }
  return null;
}

const AnimatedEquationStrip: React.FC<{
  tokens: string[];
  resultText: string;
  activeStep: number;
}> = ({ tokens, resultText, activeStep }) => {
  const revealResult = activeStep >= 2;
  return (
    <div
      data-testid="whiteboard-animated-equation"
      style={{
        background: 'linear-gradient(135deg, #f8fafc 0%, #eff6ff 100%)',
        border: '1px solid #bfdbfe',
        borderRadius: 12,
        padding: '10px 12px',
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 7,
      }}
    >
      {tokens.map((tok, idx) => {
        const isOp = /^[+\-×÷]$/.test(tok);
        const lit = activeStep >= 1;
        return (
          <span
            key={`${tok}-${idx}`}
            className={activeStep === 0 && !isOp ? 'pb-clue-mark' : undefined}
            style={{
              minWidth: isOp ? 26 : 38,
              height: 36,
              padding: isOp ? '0 4px' : '0 10px',
              borderRadius: isOp ? 999 : 10,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: isOp ? 18 : 19,
              fontWeight: 900,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              background: isOp
                ? lit
                  ? '#fef3c7'
                  : '#f1f5f9'
                : lit
                  ? '#ffffff'
                  : '#eff6ff',
              color: isOp ? '#d97706' : '#1e3a8a',
              border: isOp
                ? lit
                  ? '1.5px solid #f59e0b'
                  : '1px solid #cbd5e1'
                : lit
                  ? '1.5px solid #60a5fa'
                  : '1px solid #bfdbfe',
              boxShadow: lit ? '0 2px 6px rgba(37, 99, 235, 0.12)' : 'none',
              transition: 'all 0.28s ease',
            }}
          >
            {tok}
          </span>
        );
      })}
      <span
        style={{
          fontSize: 19,
          fontWeight: 900,
          color: '#64748b',
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        }}
      >
        =
      </span>
      <span
        key={revealResult ? 'revealed' : 'hidden'}
        className={revealResult ? 'pb-ink-pop' : undefined}
        style={{
          minWidth: 48,
          height: 36,
          padding: '0 12px',
          borderRadius: 10,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 20,
          fontWeight: 900,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
          background: revealResult
            ? 'linear-gradient(135deg, #059669 0%, #10b981 100%)'
            : '#fef3c7',
          color: revealResult ? '#ffffff' : '#b45309',
          border: revealResult ? 'none' : '1.5px dashed #f59e0b',
          boxShadow: revealResult ? '0 3px 10px rgba(5, 150, 105, 0.28)' : 'none',
        }}
      >
        {revealResult ? resultText : '?'}
      </span>
    </div>
  );
};

/* ============================================================================
 * 2. Clean Single-Column Dynamic Whiteboard (85%+ Above-the-Fold Focus!)
 *    No giant SVG avatar, no thick orange box, no duplicate speech bubble!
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
  isPlaying?: boolean;
  quizSolved: boolean;
  onQuizSolved: () => void;
  onQuizAttempt?: (correct: boolean, feedback: string) => void;
  onStepVisualDone?: () => void;
  voiceEnabled: boolean;
  ttsStatus: TtsPlaybackStatus;
  audioDurationMs: number | null;
  audioStarted: boolean;
}

export const WhiteboardTutorView: React.FC<WhiteboardTutorViewProps> = ({
  spec,
  activeStep,
  stepRunNonce,
  isPlaying = true,
  quizSolved,
  onQuizSolved,
  onQuizAttempt,
  onStepVisualDone,
  voiceEnabled,
  ttsStatus,
  audioDurationMs,
  audioStarted,
}) => {
  const [revealedChars, setRevealedChars] = useState<number>(0);
  const [skipQuizSummary, setSkipQuizSummary] = useState<boolean>(false);
  const [writingReady, setWritingReady] = useState<boolean>(false);

  const charMsRef = useRef<number>(DEFAULT_HANDWRITE_CHAR_MS);
  const revealedCharsRef = useRef<number>(0);
  const onStepVisualDoneRef = useRef(onStepVisualDone);
  const reportedVisualDoneKeyRef = useRef<string>('');
  revealedCharsRef.current = revealedChars;
  onStepVisualDoneRef.current = onStepVisualDone;

  const allLines = useMemo<BoardLineSpec[]>(() => {
    const g = spec.thinking_guide;
    const lines: BoardLineSpec[] = [
      {
        id: 'step-0',
        stepIndex: 0,
        tag: '① 审题',
        tagColor: '#2563eb',
        text: g.step1_understand,
      },
      {
        id: 'step-1',
        stepIndex: 1,
        tag: '② 思路',
        tagColor: '#d97706',
        highlightBg: 'rgba(253, 224, 71, 0.65)',
        text: g.step2_breakthrough,
      },
    ];
    g.step3_derivation.forEach((derLine, i) => {
      lines.push({
        id: `step-2-${i}`,
        stepIndex: 2,
        tag: i === 0 ? '③ 推演' : '↳ 接着算',
        tagColor: '#059669',
        highlightBg: i === g.step3_derivation.length - 1 ? 'rgba(167, 243, 208, 0.62)' : undefined,
        text: derLine,
      });
    });
    lines.push({
      id: 'step-3-takeaway',
      stepIndex: 3,
      tag: '④ 总结',
      tagColor: '#be185d',
      highlightBg: 'rgba(251, 207, 232, 0.58)',
      text: `${g.step4_takeaway}  ✅ ${spec.formula_summary || spec.answer}`,
    });
    return lines;
  }, [spec]);

  useEffect(() => {
    setSkipQuizSummary(false);
  }, [spec.stem, spec.title]);

  const currentStepLines = useMemo(
    () => allLines.filter((l) => l.stepIndex === activeStep),
    [allLines, activeStep]
  );
  const currentStepTotalChars = useMemo(
    () => currentStepLines.reduce((acc, l) => acc + l.text.length, 0),
    [currentStepLines]
  );

  // Dynamically adapt per-char pace when real audio duration arrives (without restarting!)
  useEffect(() => {
    if (voiceEnabled && audioDurationMs && audioDurationMs > 0) {
      const dynamicMs = Math.round(
        (audioDurationMs * 0.88) / Math.max(1, currentStepTotalChars)
      );
      charMsRef.current = Math.max(65, Math.min(145, dynamicMs));
    } else {
      charMsRef.current = DEFAULT_HANDWRITE_CHAR_MS;
    }
  }, [voiceEnabled, audioDurationMs, currentStepTotalChars]);

  const waitingOnQuiz = activeStep === 3 && !quizSolved && !skipQuizSummary;

  // Reset writing state whenever entering a step / replaying / unlocking quiz summary
  useEffect(() => {
    setRevealedChars(0);
    revealedCharsRef.current = 0;
    reportedVisualDoneKeyRef.current = '';
    if (waitingOnQuiz) {
      setWritingReady(false);
      return;
    }
    if (!voiceEnabled || ttsStatus === 'playing' || audioStarted) {
      setWritingReady(true);
      return;
    }
    setWritingReady(false);
    const fallbackTimer = setTimeout(() => {
      setWritingReady(true);
    }, AUDIO_START_FALLBACK_MS);
    return () => clearTimeout(fallbackTimer);
  }, [activeStep, stepRunNonce, waitingOnQuiz]);

  // Release pen immediately once audio starts playing
  useEffect(() => {
    if (!waitingOnQuiz && !writingReady && (!voiceEnabled || ttsStatus === 'playing' || audioStarted)) {
      setWritingReady(true);
    }
  }, [waitingOnQuiz, writingReady, voiceEnabled, ttsStatus, audioStarted]);

  // Adaptive recursive-timeout streaming handwriting (freezes cleanly when paused!)
  useEffect(() => {
    if (waitingOnQuiz || !writingReady || !isPlaying) return;

    let cancelled = false;
    let cur = revealedCharsRef.current;
    const total = Math.max(1, currentStepTotalChars);
    if (cur >= total) return;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const tick = () => {
      if (cancelled) return;
      cur += 1;
      revealedCharsRef.current = cur;
      setRevealedChars(cur);
      if (cur >= total) return;
      timerId = setTimeout(tick, charMsRef.current);
    };

    timerId = setTimeout(tick, charMsRef.current);

    return () => {
      cancelled = true;
      if (timerId !== null) clearTimeout(timerId);
    };
  }, [activeStep, stepRunNonce, waitingOnQuiz, writingReady, isPlaying, currentStepTotalChars]);

  const isDoneWritingCurrent =
    !waitingOnQuiz && writingReady && revealedChars >= Math.max(1, currentStepTotalChars);

  // Notify parent stage once current step handwriting completes
  useEffect(() => {
    const doneKey = `${activeStep}|${stepRunNonce}|${waitingOnQuiz ? 'q' : 'w'}`;
    if (isDoneWritingCurrent && isPlaying && reportedVisualDoneKeyRef.current !== doneKey) {
      reportedVisualDoneKeyRef.current = doneKey;
      onStepVisualDoneRef.current?.();
    }
  }, [isDoneWritingCurrent, isPlaying, activeStep, stepRunNonce, waitingOnQuiz]);

  const historyLines = useMemo(
    () => allLines.filter((l) => l.stepIndex < activeStep),
    [allLines, activeStep]
  );

  const renderedCurrentLines = useMemo(() => {
    if (waitingOnQuiz) return [];
    let remaining = revealedChars;
    return currentStepLines
      .map((line) => {
        const showCount = Math.max(0, Math.min(line.text.length, remaining));
        remaining = Math.max(0, remaining - line.text.length);
        return { line, showCount };
      })
      .filter((entry, idx) => (idx === 0 && writingReady) || entry.showCount > 0);
  }, [currentStepLines, revealedChars, waitingOnQuiz, writingReady]);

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

  const animatedEq = useMemo(
    () =>
      !verticalData && (!compareItems || compareItems.length === 0)
        ? parseHighlightEquation(spec.formula_summary, spec.stem, spec.answer)
        : null,
    [verticalData, compareItems, spec.formula_summary, spec.stem, spec.answer]
  );

  return (
    <div
      data-testid="universal-whiteboard-canvas"
      style={{
        backgroundColor: '#fffdf7',
        backgroundImage:
          'linear-gradient(to right, rgba(148, 163, 184, 0.13) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.13) 1px, transparent 1px)',
        backgroundSize: '24px 24px',
        borderRadius: 14,
        border: '1px solid #e2e8f0',
        padding: '12px 13px',
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        boxShadow: '0 2px 10px rgba(15, 23, 42, 0.04)',
      }}
    >
      {/* Top Clean Stem + Staggered Key-Clue Highlighter */}
      <HighlightedStemBanner
        stem={spec.stem}
        keyClues={spec.thinking_guide.key_clues}
        highlightActive
        staggerReveal={activeStep === 0}
        stepRunNonce={stepRunNonce}
      />

      {/* Dynamic Equation Highlight Strip for pure arithmetic / clever calc problems */}
      {animatedEq && (
        <AnimatedEquationStrip
          tokens={animatedEq.tokens}
          resultText={animatedEq.resultText}
          activeStep={activeStep}
        />
      )}

      {/* Embedded Compare Equations Strip (if subtype === 'compare_eq') */}
      {compareItems && compareItems.length > 0 && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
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

      {/* Middle Row: Optional Square-Grid Vertical Calc + Streaming Handwritten Notes */}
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

        <div
          data-testid="universal-whiteboard-notes"
          style={{
            flex: '1 1 260px',
            minHeight: 148,
            borderLeft: '2.5px solid rgba(244, 63, 94, 0.28)',
            paddingLeft: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          {historyLines.map((line) => (
            <div
              key={line.id}
              style={{
                fontFamily: HANDWRITING_FONT,
                fontSize: 17.5,
                lineHeight: 1.75,
                color: '#334155',
                fontWeight: 700,
              }}
            >
              <span
                style={{
                  fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
                  fontSize: 11,
                  fontWeight: 800,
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
                        background: `linear-gradient(180deg, transparent 56%, ${line.highlightBg} 56%)`,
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

          {!waitingOnQuiz && !writingReady && isPlaying && (
            <div style={{ fontSize: 12.5, fontWeight: 600, color: '#94a3b8' }}>
              ⏳ 正在同步语音起笔…
            </div>
          )}

          {renderedCurrentLines.map(({ line, showCount }, idx) => {
            const isWritingThisLine =
              isPlaying && showCount < line.text.length && idx === renderedCurrentLines.length - 1;
            return (
              <div
                key={line.id}
                style={{
                  fontFamily: HANDWRITING_FONT,
                  fontSize: 18,
                  lineHeight: 1.75,
                  color: '#0f172a',
                  fontWeight: 700,
                }}
              >
                <span
                  style={{
                    fontFamily: '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif',
                    fontSize: 11,
                    fontWeight: 800,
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
                          background: `linear-gradient(180deg, transparent 56%, ${line.highlightBg} 56%)`,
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
            onAttempt={onQuizAttempt}
          />
          {waitingOnQuiz && (
            <button
              type="button"
              onClick={() => setSkipQuizSummary(true)}
              style={{
                alignSelf: 'flex-end',
                border: 'none',
                background: 'transparent',
                color: '#94a3b8',
                fontSize: 11.5,
                fontWeight: 700,
                cursor: 'pointer',
                textDecoration: 'underline',
                fontFamily: 'inherit',
              }}
            >
              直接看口诀总结 →
            </button>
          )}
        </div>
      )}
    </div>
  );
};
