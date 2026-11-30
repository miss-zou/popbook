import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PopbookProblemItem } from '../core/schema';
import { ttsClient, TtsVoice } from '../core/ttsClient';
import {
  buildPopbookSyncMessage,
  SANDBOX_IFRAME_POLICY,
} from '../engines/multimodal/InteractiveSandboxStage';

export interface PopbookHomeViewProps {
  ttsVoice: TtsVoice;
  onTriggerCamera: () => void;
  onTriggerAlbum: () => void;
  onOpenTextInput: () => void;
  onOpenLibrary: () => void;
  onOpenCubeExample: () => void;
  onOpenFractionExample: () => void;
  onOpenAdminConsole: () => void;
  onOpenPrivacyModal: () => void;
}

export function hasAdminQueryParam(search?: string): boolean {
  const qs =
    typeof search === 'string'
      ? search
      : typeof window !== 'undefined'
        ? window.location.search
        : '';
  try {
    return new URLSearchParams(qs).get('admin') === '1';
  } catch {
    return false;
  }
}

/** Curated 3D Cube Net Fold interactive sandbox lesson launched by Card 1 ("空间几何 · 正方体展开") */
export const HOME_CUBE_FOLD_EXAMPLE_ITEM: PopbookProblemItem = {
  id: 'home_example_cube_fold_3d',
  title: '正方体展开与折叠',
  badge: '空间几何 · 精选示例',
  stemText:
    '把“1-4-1”型正方体展开图（标有 1 到 6 六个面，3 号面为底面）沿着棱折成正方体，哪两个面会变成相对的面？',
  engineType: 'UNIVERSAL_MATH_3D',
  acts: [
    {
      id: 'act_0',
      title: '第 1 幕 · 观察展开图',
      subtitle: '看清“1-4-1”型正方体展开图上的六个正方形面。',
      cameraPreset: 'top_ortho',
      defaultProgress: 0,
    },
  ],
  clueText: '记住口诀「相间排列必相对」：同行或同列里中间隔 1 个面的两个面折起来必定相对。',
  fullAnswerText: '折成正方体后，相对的面分别是：面 1 ⇔ 面 6、面 2 ⇔ 面 4、面 3 ⇔ 面 5。',
  followUpQuiz: {
    prompt: '把这个“1-4-1”型正方体展开图折成正方体后，与 1 号面正相对的是几号面？',
    options: ['4 号面', '5 号面', '6 号面'],
    correctIndex: 2,
    retryHint: '拖动 3D 折叠滑块，再点一下「1」号面，看看哪个同色面正好站到它的对面！',
    explanation: '1 号面和 6 号面隔着底面相间排列，折起 90° 后正好面对面！',
  },
  multimodalSpec: {
    render_mode: 'planar_25d',
    subtype: 'interactive_sandbox',
    title: '正方体展开与折叠',
    stem: '把“1-4-1”型正方体展开图（标有 1 到 6 六个面，3 号面为底面）沿着棱折成正方体，哪两个面会变成相对的面？',
    answer: '面 1 ⇔ 面 6、面 2 ⇔ 面 4、面 3 ⇔ 面 5',
    formula_summary: '同行同列隔一格，折起必定面对面',
    thinking_guide: {
      key_clues: ['1-4-1 型正方体展开图', '六个面', '相对的面'],
      step1_understand:
        '观察这个“1-4-1”型正方体展开图，上面标着 1 到 6 六个正方形面，我们要把它们沿着棱折成正方体，找出哪两个面正好相对。',
      step2_breakthrough:
        '找正方体相对面的黄金口诀是「相间排列必相对」：同一行或同一列里，中间隔着 1 个面的两个正方形，折成 90° 后一定会面对面！',
      step3_derivation: [
        '上下两侧隔着底面：面 1 ⇔ 面 6（蓝色一对）',
        '中间一排相间成对：面 2 ⇔ 面 4（绿色一对）',
        '底面与顶面相间成对：面 3 ⇔ 面 5（橙色一对）',
      ],
      step4_takeaway: '拖动滑块把展开图折成立体正方体，还能切换 2-3-1、2-2-2、3-3 展开图亲手验证！',
    },
    quiz: {
      prompt: '把这个“1-4-1”型正方体展开图折成正方体后，与 1 号面正相对的是几号面？',
      options: ['4 号面', '5 号面', '6 号面'],
      correct_index: 2,
      feedback_correct: '答对啦！1 号面和 6 号面隔着底面相间排列，折起来正好面对面！',
      feedback_retry: '拖动上方 3D 滑块折起来，点一下「1」号面看它对面的数字吧！',
    },
    payload: {
      widgetUrl: '/interactive_widgets/cube_fold_3d.html',
      interactiveHint: '拖动 3D 滑块折叠正方体，点击任意面找它的对面',
    },
  },
};

/** Curated 1/4 fraction interactive sandbox lesson launched by Card 2 ("数与运算 · 认识分数") */
export const HOME_FRACTION_EXAMPLE_ITEM: PopbookProblemItem = {
  id: 'home_example_fraction_quarter',
  title: '认识分数 · 1/4',
  badge: '数与运算 · 精选示例',
  stemText: '把一块圆饼平均分成 4 份，取出其中的 1 份，这一份占整块圆饼的几分之几？',
  engineType: 'PIE_PIGEONHOLE_3D',
  acts: [
    {
      id: 'act_0',
      title: '第 1 幕 · 认识整体',
      subtitle: '把完整的圆饼当作一个整体 “1”。',
      cameraPreset: 'top_ortho',
      defaultProgress: 0,
    },
  ],
  clueText: '先看分母 4（平均分成 4 份），再看分子 1（取出其中 1 份）。',
  fullAnswerText: '取出的 1 份占整块圆饼的四分之一，记作 1/4。',
  followUpQuiz: {
    prompt: '把圆饼平均分成 4 份，取出 1 份后，剩下的部分占整块圆饼的几分之几？',
    options: ['3/4', '1/4', '1/3'],
    correctIndex: 0,
    retryHint: '数一数圆饼上还剩下几份没有取出哦！',
    explanation: '整块圆饼平均分成 4 份，拿走 1 份，还剩 3 份，所以是 3/4！',
  },
  multimodalSpec: {
    render_mode: 'planar_25d',
    subtype: 'interactive_sandbox',
    title: '认识分数 · 1/4',
    stem: '把一块圆饼平均分成 4 份，取出其中的 1 份，这一份占整块圆饼的几分之几？',
    answer: '1/4',
    formula_summary: '平均分成 4 份，取 1 份 = 1/4',
    thinking_guide: {
      key_clues: ['平均分成 4 份', '取出其中的 1 份', '几分之几'],
      step1_understand: '把这块完整的圆饼当作一个整体 1，要先看清它被平均分成了 4 份，取出其中 1 份。',
      step2_breakthrough: '认识分数的关键是「平均分」！两条互相垂直的直径把圆饼分成 4 个完全一样大的扇形，每一份大小都相等。',
      step3_derivation: [
        '分母 4 写在下面，表示把整块圆饼平均分成 4 份',
        '分子 1 写在上面，表示取出其中的 1 份，合起来记作 1/4',
      ],
      step4_takeaway: '下分母看平均分的总份数，上分子看取出的份数，1/4 就是 4 份里的 1 份！',
    },
    quiz: {
      prompt: '把圆饼平均分成 4 份，取出 1 份后，剩下的部分占整块圆饼的几分之几？',
      options: ['3/4', '1/4', '1/3'],
      correct_index: 0,
      feedback_correct: '答对啦！4 份里拿走 1 份还剩 3 份，就是 3/4！',
      feedback_retry: '数一数圆饼上还有几块没有涂色，再选一次吧！',
    },
    payload: {
      widgetUrl: '/interactive_widgets/fraction_lab.html',
      interactiveHint: '点击扇形块或调整份数，亲手切出各种分数',
      numerator: 1,
      denominator: 4,
    },
  },
};

const DAY_NIGHT_STEPS: ReadonlyArray<{ title: string; text: string }> = [
  {
    title: '面向太阳，正是白天',
    text: '从北极上方看，地球逆时针自转。太阳光从左侧照来，标记点此刻正对太阳。',
  },
  {
    title: '转到背光面，进入黑夜',
    text: '太阳光的方向保持不变。地球转过半圈，标记点也从向阳的一侧转到了背光的一侧。',
  },
  {
    title: '再转半圈，迎来新一天',
    text: '标记点再次朝向太阳。从这一次正午到下一次正午，平均约为 24 小时。',
  },
];

/* ============================================================================
 * Inline Stroke Icons (100% verbatim paths from Popbook.html)
 * ============================================================================ */

const CameraIcon = () => (
  <svg className="pb-home-i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3 8a1.5 1.5 0 0 1 1.5-1.5h3l1.6-2.4h5.8l1.6 2.4h3A1.5 1.5 0 0 1 21 8v10.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5Z" />
    <circle cx="12" cy="13" r="4" />
  </svg>
);

const AlbumIcon = () => (
  <svg className="pb-home-i" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <path d="m5 17 5-6 4 4 2-2 4 4" />
    <circle cx="16.5" cy="8.5" r="1" />
  </svg>
);

const TypeIcon = () => (
  <svg className="pb-home-i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 5h13M10.5 5v14M7.5 19h6M15 11h6m-3 0v8" />
  </svg>
);

const PlayIcon = () => (
  <svg className="pb-home-i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="m8 4.5 12 7.5-12 7.5z" fill="currentColor" strokeLinejoin="round" />
  </svg>
);

const CloseIcon = () => (
  <svg className="pb-home-i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="m7 7 10 10M17 7 7 17" />
  </svg>
);

const InfoIcon = () => (
  <svg className="pb-home-i" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5m0-8v.2" />
  </svg>
);

const BookIcon = () => (
  <svg className="pb-home-i" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M3 5c3-1 6-.5 9 1.5C15 4.5 18 4 21 5v14c-3-1-6-.5-9 1.5C9 18.5 6 18 3 19zM12 6.5v14" />
  </svg>
);

const EngineReadyIcon = () => (
  <svg className="pb-home-i" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="3" y="4" width="18" height="13" rx="2" />
    <path d="M8 20h8m-4-3v3" />
  </svg>
);

/* ============================================================================
 * Interactive Day-Night Earth Rotation Modal (Sandboxed HTML Widget + CosyVoice 3.0 TTS)
 * ============================================================================ */

const DayNightLessonModal: React.FC<{
  open: boolean;
  ttsVoice: TtsVoice;
  onClose: () => void;
}> = ({ open, ttsVoice, onClose }) => {
  const [step, setStep] = useState<number>(0);
  const [stepRunNonce, setStepRunNonce] = useState<number>(0);
  const [autoPlay, setAutoPlay] = useState<boolean>(true);
  const [iframeHeight, setIframeHeight] = useState<number>(290);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const iframeReadyRef = useRef<boolean>(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoPlayRef = useRef<boolean>(true);
  const stepRef = useRef<number>(0);
  const nonceRef = useRef<number>(0);

  autoPlayRef.current = autoPlay;
  stepRef.current = step;
  nonceRef.current = stepRunNonce;

  const clearTimers = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const postSyncToOrbit = useCallback((targetStep: number, targetNonce: number, playing: boolean) => {
    if (!iframeReadyRef.current) return;
    iframeRef.current?.contentWindow?.postMessage(
      buildPopbookSyncMessage({
        step: targetStep,
        stepRunNonce: targetNonce,
        isPlaying: playing,
        quizSolved: false,
      }),
      '*'
    );
  }, []);

  const speakAndMaybeSchedule = useCallback(
    (targetStep: number, keepAuto: boolean) => {
      const current = DAY_NIGHT_STEPS[targetStep];
      const next = DAY_NIGHT_STEPS[targetStep + 1];
      if (!current) return;

      let advanced = false;
      const scheduleAdvance = (delayMs: number) => {
        if (!keepAuto || !autoPlayRef.current || advanced) return;
        if (timerRef.current !== null) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          if (!autoPlayRef.current) return;
          if (stepRef.current < DAY_NIGHT_STEPS.length - 1) {
            advanced = true;
            goToStepRef.current(stepRef.current + 1, true);
          } else {
            setAutoPlay(false);
          }
        }, delayMs);
      };

      ttsClient.speak(`${current.title}。${current.text}`, {
        voice: ttsVoice,
        onEnd: () => {
          scheduleAdvance(900);
        },
      });
      if (next) {
        void ttsClient.prefetch(`${next.title}。${next.text}`, ttsVoice);
      }
      // Safety fallback if browser blocks autoplay audio or speech is silent
      if (keepAuto) {
        scheduleAdvance(5400);
      }
    },
    [ttsVoice]
  );

  const goToStepRef = useRef<(n: number, keepAuto?: boolean) => void>(() => {});

  const goToStep = useCallback(
    (n: number, keepAuto = false) => {
      if (n < 0 || n >= DAY_NIGHT_STEPS.length) return;
      clearTimers();
      if (!keepAuto) {
        setAutoPlay(false);
        autoPlayRef.current = false;
      } else {
        setAutoPlay(true);
        autoPlayRef.current = true;
      }

      const nextNonce = nonceRef.current + 1;
      nonceRef.current = nextNonce;
      setStepRunNonce(nextNonce);
      setStep(n);
      stepRef.current = n;

      postSyncToOrbit(n, nextNonce, keepAuto);
      speakAndMaybeSchedule(n, keepAuto);
    },
    [clearTimers, postSyncToOrbit, speakAndMaybeSchedule]
  );

  goToStepRef.current = goToStep;

  // Listen to PopbookSandboxBridge v1 messages from day_night_orbit.html
  useEffect(() => {
    if (!open) return;
    const onMessage = (e: MessageEvent) => {
      if (!iframeRef.current?.contentWindow || e.source !== iframeRef.current.contentWindow) return;
      const msg = e.data;
      if (!msg || typeof msg !== 'object') return;
      const rec = msg as Record<string, unknown>;
      if (rec.type === 'POPBOOK_READY') {
        iframeReadyRef.current = true;
        postSyncToOrbit(stepRef.current, nonceRef.current, autoPlayRef.current);
      } else if (rec.type === 'POPBOOK_HEIGHT') {
        const h = Number(rec.height);
        if (Number.isFinite(h) && h > 0) {
          setIframeHeight(Math.max(230, Math.min(420, Math.ceil(h))));
        }
      } else if (rec.type === 'POPBOOK_INTERACTED') {
        clearTimers();
        setAutoPlay(false);
        autoPlayRef.current = false;
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [open, clearTimers, postSyncToOrbit]);

  // Start at Step 0 with voice + auto-play when opened; stop cleanly on close/unmount
  useEffect(() => {
    if (!open) {
      iframeReadyRef.current = false;
      clearTimers();
      ttsClient.stop();
      return;
    }
    iframeReadyRef.current = false;
    setIframeHeight(290);
    goToStep(0, true);
    return () => {
      iframeReadyRef.current = false;
      clearTimers();
      ttsClient.stop();
    };
  }, [open, clearTimers, goToStep]);

  // Keyboard navigation (Escape, ArrowLeft, ArrowRight)
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goToStep(stepRef.current - 1, false);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goToStep(stepRef.current + 1, false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, goToStep]);

  if (!open) return null;

  const currentStep = DAY_NIGHT_STEPS[step];

  const handleToggleAuto = () => {
    if (autoPlay) {
      setAutoPlay(false);
      autoPlayRef.current = false;
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      ttsClient.stop();
      postSyncToOrbit(step, stepRunNonce, false);
      return;
    }
    if (step === DAY_NIGHT_STEPS.length - 1) {
      goToStep(0, true);
    } else {
      setAutoPlay(true);
      autoPlayRef.current = true;
      postSyncToOrbit(step, stepRunNonce, true);
      speakAndMaybeSchedule(step, true);
    }
  };

  return (
    <div
      className="pb-home-backdrop"
      data-testid="home-daynight-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pb-home-dialog" role="dialog" aria-modal="true" aria-labelledby="pb-dn-title">
        <div className="pb-home-modalbody">
          <div className="pb-home-modalhead">
            <div>
              <h2 id="pb-dn-title">昼夜交替</h2>
              <div
                data-testid="daynight-scope-note"
                style={{
                  fontSize: 11.5,
                  color: '#64748b',
                  marginTop: 3,
                  fontWeight: 600,
                }}
              >
                科普动画预览 · 拍题功能当前专注小学数学
              </div>
            </div>
            <button
              type="button"
              className="pb-home-close"
              onClick={onClose}
              aria-label="关闭"
            >
              <CloseIcon />
            </button>
          </div>

          <div className="pb-home-lesson">
            <div
              className="pb-home-stage"
              style={{
                padding: 0,
                height: 'auto',
                minHeight: 0,
                aspectRatio: 'auto',
                display: 'block',
                overflow: 'hidden',
                background: '#f4f7fc',
              }}
            >
              <iframe
                ref={iframeRef}
                data-testid="daynight-sandbox-iframe"
                title={`昼夜交替互动演示：${currentStep.title}`}
                sandbox={SANDBOX_IFRAME_POLICY}
                src="/interactive_widgets/day_night_orbit.html"
                scrolling="no"
                style={{
                  display: 'block',
                  width: '100%',
                  height: `${iframeHeight}px`,
                  border: 'none',
                  background: '#f4f7fc',
                  transition: 'height 0.22s ease',
                  overflow: 'hidden',
                }}
              />
            </div>

            <div aria-live="polite" aria-atomic="true">
              <div className="pb-home-lessonstep">
                第 {step + 1} / {DAY_NIGHT_STEPS.length} 步
              </div>
              <h3>{currentStep.title}</h3>
              <p>{currentStep.text}</p>
            </div>

            <div className="pb-home-progress" aria-label="选择步骤">
              {DAY_NIGHT_STEPS.map((s, idx) => (
                <button
                  key={s.title}
                  type="button"
                  className={idx <= step ? 'pb-home-done' : undefined}
                  aria-label={`第 ${idx + 1} 步，${s.title}`}
                  aria-current={idx === step ? 'step' : undefined}
                  onClick={() => goToStep(idx, false)}
                />
              ))}
            </div>

            <div className="pb-home-controls">
              <button
                type="button"
                className="pb-home-softbtn"
                disabled={step === 0}
                onClick={() => goToStep(step - 1, false)}
              >
                上一步
              </button>
              <button
                type="button"
                className="pb-home-softbtn"
                disabled={step === DAY_NIGHT_STEPS.length - 1}
                onClick={() => goToStep(step + 1, false)}
              >
                下一步
              </button>
              <button
                type="button"
                className="pb-home-mainbtn"
                aria-pressed={autoPlay}
                onClick={handleToggleAuto}
              >
                {autoPlay
                  ? '暂停播放'
                  : step === DAY_NIGHT_STEPS.length - 1
                    ? '重新播放'
                    : '自动播放'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

/* ============================================================================
 * Main Popbook Editorial Home View (100% Pixel-Faithful to Popbook.html)
 * ============================================================================ */

export const PopbookHomeView: React.FC<PopbookHomeViewProps> = ({
  ttsVoice,
  onTriggerCamera,
  onTriggerAlbum,
  onOpenTextInput,
  onOpenLibrary,
  onOpenCubeExample,
  onOpenFractionExample,
  onOpenAdminConsole,
  onOpenPrivacyModal,
}) => {
  const [aboutOpen, setAboutOpen] = useState(false);
  const [dayNightOpen, setDayNightOpen] = useState(false);

  // Close About modal on Escape
  useEffect(() => {
    if (!aboutOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAboutOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [aboutOpen]);

  const exampleCards = [
    {
      topic: '空间几何',
      title: '正方体展开',
      desc: '沿着棱，展开六个面。',
      ariaLabel: '播放正方体展开互动 3D 讲解',
      onClick: onOpenCubeExample,
    },
    {
      topic: '数与运算',
      title: '认识分数',
      desc: '把一份，放回整体里。',
      ariaLabel: '播放认识分数互动动画讲解',
      onClick: onOpenFractionExample,
    },
    {
      topic: '地球科学',
      title: '昼夜交替',
      desc: '跟着地球上的一点，转过一天。',
      ariaLabel: '播放昼夜交替，共 3 步',
      onClick: () => setDayNightOpen(true),
    },
  ];

  return (
    <div className="pb-home-root" data-testid="popbook-home-view">
      {/* Top Bar */}
      <header className="pb-home-header">
        <div className="pb-home-wrap pb-home-top">
          <button
            type="button"
            className="pb-home-brand"
            aria-label="Popbook 首页"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          >
            <svg viewBox="0 0 36 36" aria-hidden="true">
              <rect width="36" height="36" rx="11" fill="#1769ed" />
              <path d="m7 10 9.7 3.4v15L7 24.8z" fill="#bbdaff" />
              <path d="m18 13.4 11-4v15.3l-11 4z" fill="white" />
              <path d="m10.4 7.4 8.4 3.2L26 8v2l-8.6 3.2-7-2.7z" fill="#7cb4ff" />
            </svg>
            Popbook
          </button>
          <span className="pb-home-brandnote">AI 动画讲题</span>
          <nav className="pb-home-nav">
            <button
              type="button"
              className="pb-home-nav-link"
              data-testid="home-library-nav-btn"
              onClick={onOpenLibrary}
            >
              <BookIcon />
              教材库
            </button>
            <button
              type="button"
              className="pb-home-circle"
              data-testid="home-about-btn"
              aria-label="关于 Popbook"
              onClick={() => setAboutOpen(true)}
            >
              <InfoIcon />
            </button>
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="pb-home-wrap pb-home-main">
        {/* Hero Card */}
        <section className="pb-home-hero" aria-labelledby="pb-home-title">
          <div className="pb-home-intro">
            <div className="pb-home-kicker">
              <span className="pb-home-pulse" />
              拍照解题 · 动画演示
            </div>
            <h1 id="pb-home-title">
              看见，<span>就懂了。</span>
            </h1>
            <p>拍下不会的题，让知识动起来。</p>
            <button
              type="button"
              className="pb-home-mainbtn pb-home-shoot"
              data-testid="home-shoot-btn"
              onClick={onTriggerCamera}
            >
              <CameraIcon />
              拍照解题
            </button>
            <div className="pb-home-aux">
              <label
                htmlFor="popbook-direct-album-input"
                className="pb-home-aux-item"
                data-testid="home-album-btn"
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onTriggerAlbum();
                  }
                }}
              >
                <AlbumIcon />
                从相册选择
              </label>
              <b aria-hidden="true" />
              <button
                type="button"
                className="pb-home-aux-item"
                data-testid="home-type-btn"
                onClick={onOpenTextInput}
              >
                <TypeIcon />
                输入题目
              </button>
            </div>
          </div>

          {/* Animated Scanning Viewfinder Preview (click to launch camera) */}
          <div
            className="pb-home-scanner"
            role="button"
            tabIndex={0}
            aria-label="点击拍照解题：取景框内的示例题纸"
            onClick={onTriggerCamera}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onTriggerCamera();
              }
            }}
          >
            <div className="pb-home-frame">
              <i className="pb-home-corner pb-home-c1" />
              <i className="pb-home-corner pb-home-c2" />
              <i className="pb-home-corner pb-home-c3" />
              <i className="pb-home-corner pb-home-c4" />
              <div className="pb-home-paper">
                <div className="pb-home-paperhead">
                  <span>数学练习 · 空间与几何</span>
                  <span className="pb-home-mono">01 / 03</span>
                </div>
                <strong>一个正方体有几个面？</strong>
                <svg className="pb-home-drawing" viewBox="0 0 220 110" aria-hidden="true">
                  <defs>
                    <pattern
                      id="pb-home-grid"
                      width="11"
                      height="11"
                      patternUnits="userSpaceOnUse"
                    >
                      <path
                        d="M11 0H0V11"
                        fill="none"
                        stroke="#cfdeef"
                        strokeWidth="0.65"
                      />
                    </pattern>
                  </defs>
                  <rect x="6" y="5" width="208" height="100" fill="url(#pb-home-grid)" />
                  <g stroke="#456ba9" strokeLinejoin="round" strokeWidth="1.6">
                    <path fill="#e7f1ff" d="m64 30 37-20 46 17-38 24z" />
                    <path fill="#d1e4ff" d="m64 30 45 21v45L64 73z" />
                    <path fill="#aecbf8" d="m109 51 38-24v45l-38 24z" />
                  </g>
                  <path
                    d="M101 10v43L64 73m37-20 46 19"
                    fill="none"
                    stroke="#6d91bf"
                    strokeDasharray="3 3"
                  />
                  <g
                    fill="#6884ac"
                    fontFamily="Georgia,serif"
                    fontStyle="italic"
                    fontSize="10"
                  >
                    <text x="52" y="30">A</text>
                    <text x="151" y="26">B</text>
                    <text x="111" y="106">C</text>
                  </g>
                </svg>
                <div className="pb-home-paperfoot">我的答案</div>
              </div>
              <div className="pb-home-line" />
              <span className="pb-home-framehint">将题目放入取景框</span>
            </div>
          </div>
        </section>

        {/* Featured Examples Section (3 High-Craft 3D Atlas Cards) */}
        <section
          className="pb-home-examples"
          id="examples"
          aria-labelledby="pb-home-examples-title"
        >
          <div className="pb-home-sectionhead">
            <h2 id="pb-home-examples-title">原来，还能这样学。</h2>
            <small>精选示例 · 逐步播放</small>
          </div>
          <div className="pb-home-cards">
            {exampleCards.map((card, idx) => (
              <button
                key={card.title}
                type="button"
                className="pb-home-card"
                data-testid={`home-example-card-${idx}`}
                aria-label={card.ariaLabel}
                onClick={card.onClick}
              >
                <span className="pb-home-cover">
                  <span className="pb-home-art" />
                  <span className="pb-home-tag">{card.topic}</span>
                </span>
                <span className="pb-home-cardbody">
                  <span>
                    <strong>{card.title}</strong>
                    <span className="pb-home-desc">{card.desc}</span>
                  </span>
                  <span className="pb-home-playicon">
                    <PlayIcon />
                  </span>
                </span>
              </button>
            ))}
          </div>
        </section>
      </main>

      {/* Minimal Footer */}
      <div className="pb-home-wrap">
        <footer className="pb-home-footer">
          <span>Popbook · 动画讲题</span>
          <span className="pb-home-footer-mini">
            <EngineReadyIcon />
            AI 动画引擎 · 语音讲题已就绪
          </span>
        </footer>
      </div>

      {/* About Popbook Modal */}
      {aboutOpen && (
        <div
          className="pb-home-backdrop"
          data-testid="home-about-modal"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAboutOpen(false);
          }}
        >
          <div
            className="pb-home-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pb-about-title"
          >
            <div className="pb-home-modalbody">
              <div className="pb-home-modalhead">
                <h2 id="pb-about-title">关于 Popbook</h2>
                <button
                  type="button"
                  className="pb-home-close"
                  onClick={() => setAboutOpen(false)}
                  aria-label="关闭"
                >
                  <CloseIcon />
                </button>
              </div>
              <p>
                Popbook 用同步语音和互动动画帮孩子看懂每一道小学数学题。拍下作业、从相册选图，或手动输入题目，即可一步步拆解思路。
              </p>
              <p>
                点击顶部「教材库」可浏览北师大 1～6 年级 12 册全目录与一二年级精选真题，全部支持实时动画演示与语音陪讲。
              </p>
              <div
                style={{
                  marginTop: 18,
                  paddingTop: 14,
                  borderTop: '1px solid #e6edf6',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setAboutOpen(false);
                    onOpenPrivacyModal();
                  }}
                  style={{
                    background: 'none',
                    border: 0,
                    padding: '4px 0',
                    fontSize: 12.5,
                    color: '#596981',
                    cursor: 'pointer',
                    textDecoration: 'underline',
                    textUnderlineOffset: 3,
                  }}
                >
                  家长须知与隐私说明
                </button>
                {hasAdminQueryParam() && (
                  <button
                    type="button"
                    data-testid="home-open-admin-btn"
                    onClick={() => {
                      setAboutOpen(false);
                      onOpenAdminConsole();
                    }}
                    style={{
                      background: '#f1f5f9',
                      border: '1px solid #dbe4ef',
                      borderRadius: 9,
                      padding: '6px 12px',
                      fontSize: 12,
                      fontWeight: 600,
                      color: '#475569',
                      cursor: 'pointer',
                    }}
                  >
                    运维控制台
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Day-Night Earth Rotation Modal */}
      <DayNightLessonModal
        open={dayNightOpen}
        ttsVoice={ttsVoice}
        onClose={() => setDayNightOpen(false)}
      />
    </div>
  );
};

export default PopbookHomeView;
