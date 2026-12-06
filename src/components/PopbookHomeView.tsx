import React, { useEffect, useState } from 'react';
import { PopbookProblemItem } from '../core/schema';
import { TtsVoice } from '../core/ttsClient';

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
  onOpenPrebuiltAvLesson?: (lessonPath: string, title: string) => void;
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
 * Main Popbook Editorial Home View (100% Pixel-Faithful to Popbook.html)
 * ============================================================================ */

export const PopbookHomeView: React.FC<PopbookHomeViewProps> = ({
  onTriggerCamera,
  onTriggerAlbum,
  onOpenTextInput,
  onOpenLibrary,
  onOpenCubeExample,
  onOpenFractionExample,
  onOpenAdminConsole,
  onOpenPrivacyModal,
  onOpenPrebuiltAvLesson,
}) => {
  const [aboutOpen, setAboutOpen] = useState(false);

  // Close About modal on Escape
  useEffect(() => {
    if (!aboutOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAboutOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [aboutOpen]);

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
          <span className="pb-home-brandnote">V3.1 AI 视听导演</span>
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
            <button type="button" className="pb-home-nav-link" data-testid="home-toolkit-nav-btn"
              onClick={() => { window.location.href = '/?toolkit=1'; }} aria-label="40图元画板">40图元</button>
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
              Bivvia V3.1 · 40图元黑板 · 逐字声画同步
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
                  <span>Bivvia V3.1 · 植树与间隔</span>
                  <span className="pb-home-mono">01 / 06</span>
                </div>
                <strong>小路长 20 米，每隔 5 米种一棵树，两端都种要种几棵？</strong>
                <svg className="pb-home-drawing" viewBox="0 0 220 110" aria-hidden="true">
                  <path d="M18 68H202" fill="none" stroke="#7894bc" strokeWidth="3" strokeLinecap="round" />
                  {[18, 64, 110, 156, 202].map((x) => (
                    <g key={x} transform={`translate(${x} 0)`}>
                      <path d="M0 68V36" stroke="#7b5a40" strokeWidth="3" />
                      <path d="M0 25c-11 0-15 11-8 18 5 5 11 5 16 0 7-7 3-18-8-18Z" fill="#72ba84" />
                    </g>
                  ))}
                  <path d="M18 91H64M64 91h46M110 91h46M156 91h46" stroke="#9bb8dc" strokeWidth="2" />
                  <text x="96" y="107" fill="#6884ac" fontSize="10">每段 5 米</text>
                </svg>
                <div className="pb-home-paperfoot">我的答案</div>
              </div>
              <div className="pb-home-line" />
              <span className="pb-home-framehint">将题目放入取景框</span>
            </div>
          </div>
        </section>

        <section data-testid="home-v31-showcase" style={{ margin: '24px 0' }}>
          <div className="pb-home-sectionhead">
            <h2>Bivvia V3.1 声画同步黑板课</h2>
            <small>40 图元动态推演 · 即点即播</small>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 10 }} className="pb-home-v31-grid">
            {([
              ['数与规律', '植树问题·两端栽', '间隔与棵数动态生长', '/av_lessons/v31_unseen/u01_trees_both_ends.json', 'v31_unseen/u01_trees_both_ends'],
              ['数量关系', '和差问题·移多补少', '双线段对齐求大小数', '/av_lessons/v31_unseen/u02_sum_diff.json', 'v31_unseen/u02_sum_diff'],
              ['行程问题', '相遇行程·双车相向', '路程和与实时计时', '/av_lessons/v31_unseen/u03_meet_motion.json', 'v31_unseen/u03_meet_motion'],
              ['分数意义', '分数加减·切圆饼', '等分扇区高亮推演', '/av_lessons/v31_unseen/u05_cake_fraction.json', 'v31_unseen/u05_cake_fraction'],
              ['分配问题', '盈亏问题·分物对比', '两次分配差量对齐', '/av_lessons/v31_unseen/u07_surplus_deficit.json', 'v31_unseen/u07_surplus_deficit'],
              ['逻辑思维', '排队重叠·容斥去重', '集合交集防重复计数', '/av_lessons/v31_unseen/u10_queue_overlap.json', 'v31_unseen/u10_queue_overlap'],
            ] as const).map(([topic, title, desc, path, slug]) => (
              <button key={path} type="button" onClick={() => onOpenPrebuiltAvLesson
                ? onOpenPrebuiltAvLesson(path, title)
                : window.location.href = '/?av_lesson=' + slug}
                style={{ textAlign: 'left', border: '1px solid #dbe7fa', borderRadius: 12,
                  padding: '11px 10px', background: '#fff', cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 5 }}>
                <small style={{ color: '#5147bb', fontWeight: 700 }}>{topic}</small>
                <strong style={{ fontSize: 13.5, lineHeight: 1.35 }}>{title}</strong>
                <span style={{ color: '#64748b', fontSize: 12 }}>{desc}</span>
                <span className="pb-home-playicon" aria-hidden="true"><PlayIcon /></span>
              </button>
            ))}
          </div>
          <style>{'@media (max-width: 640px) { .pb-home-v31-grid { grid-template-columns: repeat(2,minmax(0,1fr)) !important; } }'}</style>
        </section>
      </main>

      {/* Minimal Footer */}
      <div className="pb-home-wrap">
        <footer className="pb-home-footer">
          <span>Popbook · 动画讲题</span>
          <span className="pb-home-footer-mini">
            <EngineReadyIcon />
            Bivvia V3.1 视听导演 · 40图元与逐字同步已就绪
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
                <h2 id="pb-about-title">关于 Bivvia V3.1</h2>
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
                双路独立数学求解验算 · 40 图元动态黑板 · CosyVoice 3.0 逐字声画同步 · M4 自主教学进化引擎。
              </p>
              <p>
                点击顶部「教材库」可浏览北师大 1～6 年级 12 册题库，选题后进入 Bivvia V3.1 视听导演黑板课。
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

    </div>
  );
};

export default PopbookHomeView;
