import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { MultimodalLessonSpec } from '../../core/multimodalSpecAdapter';
import {
  assembleAudio,
  auditSandboxHtmlSecurity,
  compile,
  evaluate,
  findActiveClipAt,
  injectStrictSandboxCsp,
  Player,
  ProgressiveAudioBufferTracker,
  SandboxBridge,
  type AvCompiledLessonSpec,
  type Frame,
  type Timeline,
} from '../../core/avCompiler';
import { SANDBOX_IFRAME_POLICY } from './InteractiveSandboxStage';

const FOUR_STEP_TABS = [
  { idx: 0, label: '① 审题' },
  { idx: 1, label: '② 思路' },
  { idx: 2, label: '③ 推演' },
  { idx: 3, label: '④ 巩固' },
] as const;

const PLAYBACK_RATES = [0.75, 1.0, 1.25] as const;

export interface AvCompiledMultimodalStageProps {
  spec: MultimodalLessonSpec;
  avPlan: AvCompiledLessonSpec;
  voiceEnabled: boolean;
  onOpenFollowUpQuiz?: () => void;
  isLoadingFollowUpQuiz?: boolean;
}

function formatMs(ms: number): string {
  const safe = Math.max(0, ms / 1000);
  const mins = Math.floor(safe / 60);
  const secs = safe - mins * 60;
  return `${mins}:${secs < 10 ? '0' : ''}${secs.toFixed(1)}`;
}

/**
 * Single-Clock Video-Grade Stage powered exclusively by Bivvia Audiovisual Compiler V1:
 * - Zero dual clocks: `teachingChoreographer.ts` & `ttsClient.speak()` are NEVER mounted here.
 * - One AudioContext / WAV-Blob unified clock (`Player`) drives audio, camera, objects,
 *   formulas, focus highlights, captions, procedural SFX, and interactive gates simultaneously.
 * - Strict `sandbox="allow-scripts"` iframe + private `MessageChannel` (`SandboxBridge`) + strict CSP.
 */
export const AvCompiledMultimodalStage: React.FC<AvCompiledMultimodalStageProps> = ({
  spec,
  avPlan,
  voiceEnabled,
  onOpenFollowUpQuiz,
  isLoadingFollowUpQuiz = false,
}) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const playerRef = useRef<Player | null>(null);
  const bridgeRef = useRef<SandboxBridge | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);

  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [iframeHeight, setIframeHeight] = useState<number>(400);
  const [bridgeReady, setBridgeReady] = useState<boolean>(false);
  const [quizSelected, setQuizSelected] = useState<number | null>(null);
  const [quizSolved, setQuizSolved] = useState<boolean>(false);

  // Compile semantic timeline strictly upfront (rejects missing boundaries, overlaps, or speech cuts)
  const compiledResult = useMemo<{ timeline: Timeline | null; error: string | null }>(() => {
    try {
      const timeline = compile(avPlan.plan);
      return { timeline, error: null };
    } catch (err) {
      return {
        timeline: null,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [avPlan]);

  // Security static audit + CSP enforcement for AI-generated HTML scenes
  const safeHtmlCode = useMemo<{ html: string | undefined; securityError: string | null }>(() => {
    if (!avPlan.htmlCode) return { html: undefined, securityError: null };
    const audited = auditSandboxHtmlSecurity(avPlan.htmlCode);
    if (!audited.passed) {
      return {
        html: undefined,
        securityError: `安全策略拦截沙盒场景：${audited.violations.join(', ')}`,
      };
    }
    return { html: injectStrictSandboxCsp(avPlan.htmlCode), securityError: null };
  }, [avPlan.htmlCode]);

  const initialFrame = useMemo<Frame>(() => {
    const tl = compiledResult.timeline;
    return {
      timeMs: 0,
      state: tl ? evaluate(tl, 0) : {},
      status: 'paused',
      rate: 1,
      outputLatencyMs: 0,
    };
  }, [compiledResult.timeline]);

  const [frame, setFrame] = useState<Frame>(initialFrame);

  // Compute chapter start timestamps (①审题 / ②思路 / ③推演 / ④巩固) directly from compiled clips
  const chapterStarts = useMemo<Record<number, number>>(() => {
    const tl = compiledResult.timeline;
    if (!tl) return { 0: 0, 1: 0, 2: 0, 3: 0 };
    const map: Record<number, number> = { 0: 0 };
    if (avPlan.chapters && avPlan.chapters.length > 0) {
      for (const ch of avPlan.chapters) {
        const clip = tl.clips.find((c) => c.id === ch.clipId);
        if (clip && map[ch.stepIndex] === undefined) {
          map[ch.stepIndex] = clip.offsetMs;
        }
      }
    }
    for (const c of tl.clips) {
      if (typeof c.stepIndex === 'number' && map[c.stepIndex] === undefined) {
        map[c.stepIndex] = c.offsetMs;
      }
    }
    for (let s = 1; s <= 3; s += 1) {
      if (map[s] === undefined) {
        map[s] = Math.round((tl.durationMs * s) / 4);
      }
    }
    return map;
  }, [compiledResult.timeline, avPlan.chapters]);

  // Mount private MessageChannel SandboxBridge BEFORE decoding/starting audio
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;

    const bridge = new SandboxBridge(iframe, {
      onReady: () => setBridgeReady(true),
      onHeightChange: (h) => setIframeHeight(h),
      onGateComplete: (gateId) => {
        const p = playerRef.current;
        if (p && p.currentStatus === 'gate') {
          void p.completeGate(gateId).catch(() => {});
        }
      },
      onUserInteract: () => {
        const p = playerRef.current;
        if (p && p.currentStatus === 'playing') {
          p.enterExplore();
        }
      },
    });
    bridgeRef.current = bridge;

    // Trigger connect if iframe already finished initial load (srcDoc races)
    if (iframe.contentWindow) {
      bridge.connect();
    }

    return () => {
      bridge.dispose();
      bridgeRef.current = null;
      setBridgeReady(false);
    };
  }, [avPlan.sceneUrl, safeHtmlCode.html]);

  // Fetch + decode all real CosyVoice WAV clips -> assemble single PCM AudioBuffer -> create unified Player
  useEffect(() => {
    const tl = compiledResult.timeline;
    if (!tl || compiledResult.error || safeHtmlCode.securityError) {
      setLoadState('error');
      setLoadError(compiledResult.error || safeHtmlCode.securityError || '无效的视听编译计划');
      return;
    }

    let cancelled = false;
    setLoadState('loading');
    setLoadError(null);

    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (typeof AudioCtxCtor !== 'function') {
      setLoadState('error');
      setLoadError('当前浏览器不支持 Web Audio API');
      return;
    }

    const ctx = new AudioCtxCtor();
    ctxRef.current = ctx;

    const tracker = new ProgressiveAudioBufferTracker(tl);

    const bootstrap = async () => {
      const buffers = new Map<string, AudioBuffer>();
      for (const clip of tl.clips) {
        if (cancelled) return;
        const url = clip.audioUrl;
        if (!url) {
          throw new Error(`Missing audioUrl for compiled clip ${clip.id}`);
        }
        const resp = await fetch(url);
        if (!resp.ok) {
          throw new Error(`Audio fetch failed (${resp.status}) for ${clip.id}`);
        }
        const rawBuf = await resp.arrayBuffer();
        const decoded = await ctx.decodeAudioData(rawBuf.slice(0));
        buffers.set(clip.id, decoded);
        tracker.markReady(clip.id);
      }

      if (cancelled) return;
      const assembled = assembleAudio(ctx, tl, buffers, { applyBoundaryFade: true });
      const player = new Player(
        ctx,
        assembled,
        tl,
        (nextFrame) => {
          bridgeRef.current?.frame(nextFrame);
          setFrame(nextFrame);
        },
        { enableProceduralSfx: voiceEnabled, preservePitchOnRateChange: true }
      );
      playerRef.current = player;
      setLoadState('ready');

      // Attempt autoplay smoothly when audio context is already unlocked by user click
      if (ctx.state === 'running') {
        void player.play().catch(() => {});
      }
    };

    bootstrap().catch((err) => {
      if (cancelled) return;
      setLoadState('error');
      setLoadError(err instanceof Error ? err.message : String(err));
    });

    return () => {
      cancelled = true;
      playerRef.current?.dispose();
      playerRef.current = null;
      if (ctxRef.current) {
        void ctxRef.current.close().catch(() => {});
        ctxRef.current = null;
      }
    };
  }, [compiledResult, safeHtmlCode.securityError, voiceEnabled]);

  const timeline = compiledResult.timeline;
  const durationMs = timeline?.durationMs ?? 1;
  const activeClip = timeline ? findActiveClipAt(timeline, frame.timeMs) : null;
  const activeStep: number =
    typeof activeClip?.stepIndex === 'number'
      ? activeClip.stepIndex
      : frame.timeMs >= (chapterStarts[3] ?? durationMs)
        ? 3
        : frame.timeMs >= (chapterStarts[2] ?? durationMs)
          ? 2
          : frame.timeMs >= (chapterStarts[1] ?? durationMs)
            ? 1
            : 0;

  const activeGate =
    frame.status === 'gate' && frame.gateId && timeline
      ? timeline.gates.find((g) => g.id === frame.gateId) ?? null
      : null;

  const captionHeadline =
    typeof frame.state.caption === 'string' && frame.state.caption.trim()
      ? frame.state.caption
      : spec.title;
  const spokenSubtitle = activeClip?.text ?? '';

  const handleTogglePlay = () => {
    const p = playerRef.current;
    if (!p) return;
    if (p.currentStatus === 'playing') {
      p.pause();
    } else if (p.currentStatus === 'exploring') {
      void p.exitExploreAndResume();
    } else if (p.currentStatus === 'gate' && frame.gateId) {
      void p.completeGate(frame.gateId);
    } else {
      void p.play();
    }
  };

  const handleSeek = (nextMs: number) => {
    const p = playerRef.current;
    if (!p) return;
    p.seek(nextMs);
  };

  const handleJumpChapter = (stepIdx: number) => {
    const p = playerRef.current;
    if (!p) return;
    const wasPlaying = p.currentStatus === 'playing';
    p.seek(chapterStarts[stepIdx] ?? 0);
    if (wasPlaying) {
      void p.play();
    }
  };

  const handleRateChange = (nextRate: number) => {
    const p = playerRef.current;
    if (!p) return;
    void p.setRate(nextRate);
  };

  const handleQuizPick = (idx: number) => {
    setQuizSelected(idx);
    if (idx === spec.quiz.correct_index) {
      setQuizSolved(true);
    }
  };

  return (
    <div
      data-testid="universal-multimodal-stage"
      data-render-mode={spec.render_mode}
      data-av-compiler="v1"
      data-playing={frame.status === 'playing' ? 'true' : 'false'}
      data-av-status={frame.status}
      style={{
        padding: '10px 12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 9,
        background: '#f8fafc',
      }}
    >
      {/* 1. 4-Step Chapter Navigation Bar (seeks directly on the single compiled timeline) */}
      <div
        role="tablist"
        aria-label="四步解题章节"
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
              onClick={() => handleJumpChapter(st.idx)}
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
              }}
            >
              {st.label}
            </button>
          );
        })}
      </div>

      {/* 2. Unified Video-Grade Status & Pitch-Preserved Speed Bar */}
      <div
        data-testid="av-compiler-status-bar"
        style={{
          background: '#ffffff',
          border: '1px solid #dbeafe',
          borderRadius: 12,
          padding: '7px 10px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span
            style={{
              width: 26,
              height: 26,
              borderRadius: '50%',
              background: 'linear-gradient(135deg, #2563eb 0%, #38bdf8 100%)',
              color: '#fff',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 13,
              fontWeight: 900,
              flexShrink: 0,
            }}
          >
            🎬
          </span>
          <span
            data-testid="mini-teacher-status"
            style={{
              fontSize: 12,
              fontWeight: 800,
              color: loadState === 'error' ? '#dc2626' : '#1e3a8a',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {loadState === 'loading'
              ? '正在加载真实字级对齐音轨…'
              : loadState === 'error'
                ? loadError || '加载失败'
                : frame.status === 'playing'
                  ? '视听同步讲解中…'
                  : frame.status === 'gate'
                    ? '👆 等你动手点一下！'
                    : frame.status === 'exploring'
                      ? '✨ 自由探索中'
                      : frame.status === 'ended'
                        ? '本课讲完 · 可任意拖动回看'
                        : '已暂停 · 点下方播放'}
          </span>
        </div>

        {/* Pitch-Preserving Speed Selector (0.75x / 1x / 1.25x) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
          {PLAYBACK_RATES.map((r) => {
            const active = Math.abs(frame.rate - r) < 0.01;
            return (
              <button
                key={r}
                type="button"
                data-testid={`av-rate-btn-${r}`}
                onClick={() => handleRateChange(r)}
                style={{
                  border: active ? '1px solid #2563eb' : '1px solid #e2e8f0',
                  background: active ? '#eff6ff' : '#ffffff',
                  color: active ? '#1d4ed8' : '#64748b',
                  borderRadius: 999,
                  padding: '2px 7px',
                  fontSize: 10.5,
                  fontWeight: 800,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                {r}x
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Continuous Absolute-Time Scrubbing Timeline (with Gate markers!) */}
      <div
        data-testid="av-timeline-scrubber"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 2px',
        }}
      >
        <span
          style={{
            fontSize: 10.5,
            fontWeight: 800,
            color: '#475569',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            minWidth: 36,
          }}
        >
          {formatMs(frame.timeMs)}
        </span>
        <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
          <input
            type="range"
            data-testid="av-seek-slider"
            aria-label="拖动跳转到任意讲解时刻"
            min={0}
            max={Math.max(1, Math.round(durationMs))}
            value={Math.round(frame.timeMs)}
            onChange={(e) => handleSeek(Number(e.target.value))}
            disabled={loadState !== 'ready'}
            style={{ width: '100%', accentColor: '#2563eb', cursor: 'pointer', margin: 0 }}
          />
          {timeline?.gates.map((g) => (
            <span
              key={g.id}
              title={`互动节点：${g.prompt || g.id}`}
              style={{
                position: 'absolute',
                left: `${Math.min(98, Math.max(2, (g.timeMs / Math.max(1, durationMs)) * 100))}%`,
                top: '50%',
                transform: 'translate(-50%, -50%)',
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: '#f59e0b',
                border: '1.5px solid #ffffff',
                pointerEvents: 'none',
              }}
            />
          ))}
        </div>
        <span
          style={{
            fontSize: 10.5,
            fontWeight: 800,
            color: '#64748b',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            minWidth: 36,
            textAlign: 'right',
          }}
        >
          {formatMs(durationMs)}
        </span>
      </div>

      {/* 4. Interactive Gate Prompt Strip */}
      {activeGate && (
        <div
          data-testid="av-gate-bar"
          style={{
            background: 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)',
            border: '1.5px solid #f59e0b',
            borderRadius: 11,
            padding: '8px 11px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <span style={{ fontSize: 12.5, fontWeight: 800, color: '#92400e', lineHeight: 1.4 }}>
            {activeGate.prompt || '👆 轮到你动手试一试啦！点一下画面中的高亮按钮'}
          </span>
          <button
            type="button"
            data-testid="av-gate-complete-btn"
            onClick={() => void playerRef.current?.completeGate(activeGate.id)}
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
            {activeGate.skipLabel || '完成并继续 →'}
          </button>
        </div>
      )}

      {/* 5. Free Exploration Return Banner */}
      {frame.status === 'exploring' && (
        <div
          data-testid="av-explore-banner"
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
            ✨ 自由探索中，音频与动画已同步暂停
          </span>
          <button
            type="button"
            data-testid="av-resume-guided-btn"
            onClick={() => void playerRef.current?.exitExploreAndResume()}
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
            }}
          >
            ▶ 回到老师讲解
          </button>
        </div>
      )}

      {/* 6. Fixed-Height Active Caption Card (Zero Layout Jump!) */}
      <div
        data-testid="av-active-caption"
        style={{
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: 11,
          padding: '8px 12px',
          minHeight: 70,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: 2,
        }}
      >
        <div style={{ fontSize: 12.5, fontWeight: 900, color: '#0f172a', lineHeight: 1.4 }}>
          {captionHeadline}
        </div>
        <div style={{ fontSize: 12, fontWeight: 600, color: '#475569', lineHeight: 1.45 }}>
          {spokenSubtitle}
        </div>
      </div>

      {/* 7. Isolated Zero-Same-Origin Sandbox Iframe Driven by Private MessageChannel */}
      <div
        data-testid="interactive-sandbox-stage"
        data-ready={bridgeReady ? 'true' : 'false'}
        data-bridge-version="av1"
        style={{
          background: '#ffffff',
          borderRadius: 14,
          border: '1px solid #e2e8f0',
          overflow: 'hidden',
          boxShadow: '0 2px 10px rgba(15, 23, 42, 0.04)',
        }}
      >
        <div
          style={{
            padding: '6px 12px',
            background: 'linear-gradient(90deg, #f0f9ff 0%, #eef2ff 100%)',
            borderBottom: '1px solid #e0e7ff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: 11.5,
            fontWeight: 700,
            color: '#1e40af',
          }}
        >
          <span>✨ 视听同步实验室 · {avPlan.interactiveHint || '可任意拖动进度条或动手互动'}</span>
          {avPlan.ttsMeta && (
            <span style={{ fontSize: 10, color: '#64748b' }}>
              {avPlan.ttsMeta.precision === 'word' ? '字级实测对齐' : '句级对齐'} · {avPlan.ttsMeta.voice}
            </span>
          )}
        </div>

        {safeHtmlCode.html || avPlan.sceneUrl ? (
          <iframe
            ref={iframeRef}
            data-testid="interactive-sandbox-iframe"
            title={spec.title}
            sandbox={SANDBOX_IFRAME_POLICY}
            {...(safeHtmlCode.html ? { srcDoc: safeHtmlCode.html } : { src: avPlan.sceneUrl })}
            scrolling="no"
            style={{
              display: 'block',
              width: '100%',
              height: `${iframeHeight}px`,
              border: 'none',
              background: '#ffffff',
              overflow: 'hidden',
            }}
          />
        ) : (
          <div
            style={{
              height: 300,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 13,
              color: '#dc2626',
              fontWeight: 700,
              padding: 16,
            }}
          >
            {safeHtmlCode.securityError || '场景加载中…'}
          </div>
        )}
      </div>

      {/* 8. Zero-Spoiler Step ④ Consolidation Quiz (unlocks only when entering final chapter!) */}
      {activeStep >= 3 && spec.quiz && spec.quiz.options.length > 0 && (
        <div
          data-testid="av-consolidation-quiz"
          style={{
            background: '#ffffff',
            border: '1.5px solid #c7d2fe',
            borderRadius: 12,
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ fontSize: 13, fontWeight: 900, color: '#1e293b' }}>
            🧩 考考你：{spec.quiz.prompt}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {spec.quiz.options.map((opt, idx) => {
              const picked = quizSelected === idx;
              const isCorrect = idx === spec.quiz.correct_index;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => handleQuizPick(idx)}
                  style={{
                    textAlign: 'left',
                    borderRadius: 9,
                    padding: '8px 10px',
                    fontSize: 12.5,
                    fontWeight: 700,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    border: picked
                      ? isCorrect
                        ? '1.5px solid #10b981'
                        : '1.5px solid #f59e0b'
                      : '1px solid #cbd5e1',
                    background: picked ? (isCorrect ? '#ecfdf5' : '#fffbeb') : '#f8fafc',
                    color: '#0f172a',
                  }}
                >
                  {opt}
                </button>
              );
            })}
          </div>
          {quizSelected !== null && (
            <div
              style={{
                fontSize: 12,
                fontWeight: 800,
                color: quizSolved ? '#047857' : '#b45309',
              }}
            >
              {quizSolved
                ? spec.quiz.feedback_correct || '🎉 答对啦！你彻底搞懂了！'
                : spec.quiz.feedback_retry || '再回头拖一下进度条看一看哦！'}
            </div>
          )}
        </div>
      )}

      {/* 9. Bottom Controls: Play/Pause/Replay + Next Chapter / Follow-up Quiz */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <button
          type="button"
          data-testid="multimodal-play-pause-btn"
          disabled={loadState !== 'ready'}
          onClick={handleTogglePlay}
          style={{
            border: frame.status !== 'playing' ? 'none' : '1px solid #cbd5e1',
            background:
              frame.status !== 'playing'
                ? 'linear-gradient(135deg, #2563eb 0%, #4f46e5 100%)'
                : '#ffffff',
            color: frame.status !== 'playing' ? '#ffffff' : '#334155',
            borderRadius: 10,
            padding: '8px 15px',
            fontSize: 12.5,
            fontWeight: 800,
            cursor: loadState === 'ready' ? 'pointer' : 'wait',
            fontFamily: 'inherit',
          }}
        >
          {frame.status === 'ended'
            ? '↺ 从头再看'
            : frame.status === 'playing'
              ? '⏸ 暂停'
              : '▶ 播放'}
        </button>

        {activeStep < 3 ? (
          <button
            type="button"
            data-testid="multimodal-continue-btn"
            disabled={loadState !== 'ready'}
            onClick={() => handleJumpChapter(Math.min(3, activeStep + 1))}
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
            下一幕 →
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
                background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
                color: '#ffffff',
                borderRadius: 10,
                padding: '9px 16px',
                fontSize: 13,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              {isLoadingFollowUpQuiz ? '✨ 正在生成同类新题…' : '🏆 做一道同类巩固题'}
            </button>
          )
        )}
      </div>
    </div>
  );
};

export default AvCompiledMultimodalStage;
