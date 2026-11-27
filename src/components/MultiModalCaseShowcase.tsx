import React, { useMemo, useRef, useState } from 'react';
import {
  classifyProblemRenderMode,
  RENDER_MODE_CATALOG,
  RenderModeCategory,
  ROUTER_DEMO_PRESETS,
  ShowcaseTargetCaseId,
} from '../core/renderModeRouter';
import {
  WhiteboardCaseW1Compare,
  WhiteboardCaseW2Vertical,
} from './showcase/WhiteboardTutorCases';
import { SpatialCase1ABlocks, SpatialCase1BVolume } from './showcase/Spatial3DCases';
import { PlanarCase2AMake10, PlanarCase2BClock } from './showcase/Planar25DCases';
import { StoryCase3ASnailWell, StoryCase3BChickenRabbit } from './showcase/StoryCinemaCases';

/* ============================================================================
 * 8 Flagship Benchmark Cases Registry (4 Golden Categories x 2 Cases)
 * ============================================================================ */

export type ShowcaseCaseId = ShowcaseTargetCaseId;

interface ShowcaseCaseMeta {
  id: ShowcaseCaseId;
  category: RenderModeCategory;
  gradeTag: string;
  title: string;
  subtitle: string;
  cognitiveWhy: string;
}

export const SHOWCASE_CASES: readonly ShowcaseCaseMeta[] = [
  {
    id: 'W1',
    category: 'whiteboard_tutor',
    gradeTag: '二年级 · 算式巧比大小',
    title: '案例 W1 · 在 ○ 里填 > < =（讯飞参考同款 1v1 白板精讲）',
    subtitle: 'AI 林老师左栏同步口型手势陪讲 + 右栏米白笔记纸弧线连线、荧光笔扫过、逐字手写板书与第(3)题苏格拉底考一考！',
    cognitiveWhy: '普通平面算式题若强行 3D 化反而喧宾夺主；名师语音陪讲 + 荧光笔圈画 + 流式手写规律 + 互动提问才是提分王牌。',
  },
  {
    id: 'W2',
    category: 'whiteboard_tutor',
    gradeTag: '二年级 · 进位加法竖式',
    title: '案例 W2 · 两位数进位加法竖式精讲（38 + 27 = 65）',
    subtitle: '零畸变方格竖式纸 + 红色进位小「1」弧线飞入十位 + 流式板书要点 + 经典「忘加进位」易错陷阱互动测验！',
    cognitiveWhy: '竖式教学的核心是数位严格对齐与进退位口诀记忆，方格白板 + 飞入进位标记 + 老师纠错比动画堆砌更高效。',
  },
  {
    id: '2A',
    category: 'planar_25d',
    gradeTag: '一年级 · 20 以内进位加法',
    title: '案例 2A · 凑十法拆解交互（8+5 / 9+4 / 7+6）',
    subtitle: 'Q 弹草莓蓝莓抛物线飞入十格阵 + 课本标准「凑十法枝形分解图」同步高亮。',
    cognitiveWhy: '数格对齐与拆数枝形图要求零透视畸变，2.5D 高清平面 + 弹性反馈最易建立数感。',
  },
  {
    id: '2B',
    category: 'planar_25d',
    gradeTag: '二/三年级 · 时分秒经过时间',
    title: '案例 2B · 钟表拨针与跨整点经过时间（7:45 + 35分）',
    subtitle: '绿/橙双扇形拆解「先凑整点 +15分 → 8:00，再走 +20分 → 8:20」，支持手指直接拖针！',
    cognitiveWhy: '60 个分钟刻度与时针 1/12 联动绝不能有 3D 透视歪斜，必须用零畸变超清表盘。',
  },
  {
    id: '1A',
    category: 'spatial_3d',
    gradeTag: '二年级 · 观察物体',
    title: '案例 1A · 遮挡积木三视图揭秘（共 7 块）',
    subtitle: '正面 5 格 · 上面 5 格 · 右面 4 格，抬起上层揭秘被挡住的第 7 块隐藏积木！',
    cognitiveWhy: '后排底层积木在 2D 纸面上被完全遮挡，必须靠 3D 自由旋转 + 抬层透视打破盲区。',
  },
  {
    id: '1B',
    category: 'spatial_3d',
    gradeTag: '五年级 · 长方体体积',
    title: '案例 1B · 长方体体积分层拆解（3×2×2 = 12 cm³）',
    subtitle: '真实 Blender 亚克力 Draco GLB + 四步弹簧铺块 + 双层悬浮透视计数。',
    cognitiveWhy: '理解「长×宽×高 = 每行×行数×层数」需要三维逐层组装与悬浮拆层观察。',
  },
  {
    id: '3A',
    category: 'story_cinema',
    gradeTag: '经典陷阱题 · 周期与盈亏',
    title: '案例 3A · 小蜗牛爬 10 米深井微动画短片',
    subtitle: '16:9 四幕分镜 + 昼夜天空交替 + 第 8 天冲顶撒彩带，一眼戳破「10 天」陷阱！',
    cognitiveWhy: '孩子看得懂文字但脑海演不出「第 8 天白天已出井不再滑」，电影分幕演一遍终身不忘。',
  },
  {
    id: '3B',
    category: 'story_cinema',
    gradeTag: '经典思维题 · 鸡兔同笼',
    title: '案例 3B · 鸡兔同笼「吹哨抬脚法」微动画短片',
    subtitle: '两声哨响全员抬 2 脚 → 3 只小鸡噗通坐地，聚光灯照亮兔子剩下的 4 只脚！',
    cognitiveWhy: '「抬脚法」依赖多回合状态同步变化，角色微电影比静态列方程直观 10 倍。',
  },
];

export interface MultiModalCaseShowcaseProps {
  onBackToHome: () => void;
  onOpenStudioCompare?: () => void;
  initialCategory?: RenderModeCategory;
  initialCaseId?: ShowcaseCaseId;
}

export const MultiModalCaseShowcase: React.FC<MultiModalCaseShowcaseProps> = ({
  onBackToHome,
  onOpenStudioCompare,
  initialCategory = 'whiteboard_tutor',
  initialCaseId = 'W1',
}) => {
  const [routerInput, setRouterInput] = useState<string>(ROUTER_DEMO_PRESETS[0].question);
  const [has3DHint, setHas3DHint] = useState<boolean>(false);
  const [activeCategory, setActiveCategory] = useState<RenderModeCategory>(initialCategory);
  const [activeCaseId, setActiveCaseId] = useState<ShowcaseCaseId>(initialCaseId);
  const stageSectionRef = useRef<HTMLDivElement | null>(null);

  const routerResult = useMemo(
    () => classifyProblemRenderMode(routerInput, has3DHint),
    [routerInput, has3DHint]
  );

  const activeCategoryMeta = useMemo(
    () => RENDER_MODE_CATALOG.find((c) => c.category === activeCategory) ?? RENDER_MODE_CATALOG[0],
    [activeCategory]
  );

  const categoryCases = useMemo(
    () => SHOWCASE_CASES.filter((c) => c.category === activeCategory),
    [activeCategory]
  );

  const activeCaseMeta = useMemo(
    () =>
      SHOWCASE_CASES.find((c) => c.id === activeCaseId) ??
      categoryCases[0] ??
      SHOWCASE_CASES[0],
    [activeCaseId, categoryCases]
  );

  const routedMeta = useMemo(
    () =>
      RENDER_MODE_CATALOG.find((c) => c.category === routerResult.category) ??
      RENDER_MODE_CATALOG[0],
    [routerResult.category]
  );

  const selectCategory = (cat: RenderModeCategory, preferredCaseId?: ShowcaseCaseId) => {
    setActiveCategory(cat);
    const matching = SHOWCASE_CASES.filter((c) => c.category === cat);
    if (preferredCaseId && matching.some((m) => m.id === preferredCaseId)) {
      setActiveCaseId(preferredCaseId);
    } else if (matching[0]) {
      setActiveCaseId(matching[0].id);
    }
  };

  const jumpToRoutedCase = (explicitCaseId?: ShowcaseCaseId) => {
    selectCategory(routerResult.category, explicitCaseId);
    stageSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div
      data-testid="multimodal-case-showcase"
      style={{
        minHeight: '100dvh',
        background: 'linear-gradient(180deg, #f8fafc 0%, #eef2ff 45%, #f8fafc 100%)',
        color: '#0f172a',
        padding: '16px 16px 36px',
      }}
    >
      <div
        style={{
          maxWidth: 1180,
          margin: '0 auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        {/* Top Header Navigation */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            background: '#ffffff',
            borderRadius: 16,
            padding: '12px 16px',
            border: '1px solid #e2e8f0',
            boxShadow: '0 4px 16px rgba(15, 23, 42, 0.05)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="showcase-back-home-btn"
              onClick={onBackToHome}
              style={{
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                color: '#0f172a',
                borderRadius: 10,
                padding: '7px 12px',
                fontSize: 13,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                whiteSpace: 'nowrap',
              }}
            >
              ← 返回首页
            </button>
            <div>
              <div style={{ fontSize: 16.5, fontWeight: 900, color: '#0f172a', lineHeight: 1.3 }}>
                🧭 小学数学「4 大多模态呈现分类体系」× 8 大标杆案例
              </div>
              <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>
                按「学生卡住的认知维度」互斥完备分 4 类：AI 同步手写板书（35% · 兜底王牌）· 平面教具 2.5D（25%）· 空间立体 3D（25%）· 动态叙事播片（15%）
              </div>
            </div>
          </div>

          {onOpenStudioCompare && (
            <button
              type="button"
              data-testid="showcase-goto-studio-compare-btn"
              onClick={onOpenStudioCompare}
              style={{
                border: '1.5px solid #f59e0b',
                background: 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)',
                color: '#92400e',
                borderRadius: 11,
                padding: '8px 14px',
                fontSize: 13,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                whiteSpace: 'nowrap',
              }}
            >
              🎬 切换 3D 渲染对比实验室
            </button>
          )}
        </div>

        {/* ================================================================
         * Section 1: Smart Render-Mode Router Live Testbench
         * ================================================================ */}
        <section
          data-testid="router-live-workbench"
          style={{
            background: '#ffffff',
            borderRadius: 18,
            border: '1.5px solid #c7d2fe',
            padding: 16,
            boxShadow: '0 8px 26px rgba(79, 70, 229, 0.07)',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ fontSize: 15, fontWeight: 900, color: '#1e1b4b' }}>
              🧠 智能分题路由器 · 认知决策表与实时测试台
            </div>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                background: '#eef2ff',
                color: '#3730a3',
                border: '1px solid #c7d2fe',
                borderRadius: 999,
                padding: '3px 11px',
                fontSize: 11.5,
                fontWeight: 800,
              }}
            >
              ⚡ 三级分题漏斗：题库预标 0ms → 本地规则 &lt;1ms → 解题大模型流式首字段 &lt;200ms
            </div>
          </div>

          {/* 4-Column Cognitive Decision Matrix */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))',
              gap: 10,
            }}
          >
            {RENDER_MODE_CATALOG.map((meta) => {
              const isSelected = activeCategory === meta.category;
              return (
                <button
                  key={meta.category}
                  type="button"
                  onClick={() => selectCategory(meta.category)}
                  style={{
                    textAlign: 'left',
                    border: isSelected ? `2px solid ${meta.borderColor}` : '1px solid #e2e8f0',
                    background: isSelected ? meta.badgeBg : '#f8fafc',
                    borderRadius: 14,
                    padding: '11px 13px',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                    transition: 'border-color 0.15s ease',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 900, color: meta.badgeColor }}>
                      {meta.label}
                    </span>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 800,
                        background: '#ffffff',
                        color: meta.badgeColor,
                        border: `1px solid ${meta.borderColor}`,
                        borderRadius: 999,
                        padding: '1px 8px',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {meta.shareLabel}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: '#334155', lineHeight: 1.45, fontWeight: 600 }}>
                    <strong>认知痛点：</strong>
                    {meta.cognitiveBottleneck}
                  </div>
                  <div style={{ fontSize: 11.5, color: '#64748b', lineHeight: 1.4 }}>
                    <strong>典型题型：</strong>
                    {meta.typicalTopics}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Live Question Input + 6 Preset Chips */}
          <div
            style={{
              background: '#f8fafc',
              borderRadius: 14,
              border: '1px solid #e2e8f0',
              padding: 12,
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              <span style={{ fontSize: 12, fontWeight: 800, color: '#475569' }}>一键试测真题：</span>
              {ROUTER_DEMO_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`router-preset-${preset.id}`}
                  onClick={() => {
                    setRouterInput(preset.question);
                    setHas3DHint(false);
                  }}
                  style={{
                    border:
                      routerInput === preset.question
                        ? '1.5px solid #4f46e5'
                        : '1px solid #cbd5e1',
                    background: routerInput === preset.question ? '#eef2ff' : '#ffffff',
                    color: routerInput === preset.question ? '#3730a3' : '#334155',
                    borderRadius: 999,
                    padding: '4px 10px',
                    fontSize: 12,
                    fontWeight: 700,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                type="text"
                data-testid="router-question-input"
                value={routerInput}
                onChange={(e) => setRouterInput(e.target.value)}
                placeholder="输入任意小学数学题干，实时看毫秒级路由决策…"
                style={{
                  flex: '1 1 320px',
                  border: '1.5px solid #cbd5e1',
                  borderRadius: 10,
                  padding: '9px 12px',
                  fontSize: 13.5,
                  fontWeight: 600,
                  color: '#0f172a',
                  background: '#ffffff',
                  fontFamily: 'inherit',
                  outline: 'none',
                }}
              />
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  fontSize: 12,
                  fontWeight: 700,
                  color: '#475569',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                <input
                  type="checkbox"
                  checked={has3DHint}
                  onChange={(e) => setHas3DHint(e.target.checked)}
                />
                附带 3D 题图提示
              </label>
            </div>

            {/* Live Classification Result Bar */}
            <div
              data-testid="router-result-card"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 10,
                background: routedMeta.badgeBg,
                border: `1.5px solid ${routedMeta.borderColor}`,
                borderRadius: 12,
                padding: '10px 13px',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 420px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      background: routedMeta.borderColor,
                      color: '#ffffff',
                      borderRadius: 999,
                      padding: '2px 10px',
                      fontSize: 12,
                      fontWeight: 900,
                    }}
                  >
                    路由结果：{routerResult.categoryLabel}
                  </span>
                  <span
                    style={{
                      fontSize: 11.5,
                      fontWeight: 800,
                      color: routedMeta.badgeColor,
                      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                    }}
                  >
                    ⚡ 耗时 {routerResult.latencyMs.toFixed(2)} ms
                  </span>
                  {routerResult.matchedSignals.length > 0 ? (
                    routerResult.matchedSignals.map((sig) => (
                      <span
                        key={sig}
                        style={{
                          fontSize: 11,
                          fontWeight: 800,
                          background: '#ffffff',
                          color: routedMeta.badgeColor,
                          borderRadius: 999,
                          padding: '1px 8px',
                          border: `1px solid ${routedMeta.borderColor}`,
                        }}
                      >
                        命中：{sig}
                      </span>
                    ))
                  ) : (
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 800,
                        background: '#ffffff',
                        color: '#475569',
                        borderRadius: 999,
                        padding: '1px 8px',
                        border: '1px solid #cbd5e1',
                      }}
                    >
                      兜底启发式 · 线上搭解题大模型流式首字段顺风车（&lt;200ms）
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 12.5, color: '#1e293b', fontWeight: 600 }}>
                  {routerResult.cognitiveBottleneck}
                </div>
              </div>

              <button
                type="button"
                data-testid="router-jump-case-btn"
                onClick={() => {
                  const matchedPreset = ROUTER_DEMO_PRESETS.find((p) => p.question === routerInput);
                  jumpToRoutedCase(matchedPreset?.targetCaseId);
                }}
                style={{
                  border: 'none',
                  background: routedMeta.borderColor,
                  color: '#ffffff',
                  borderRadius: 10,
                  padding: '8px 14px',
                  fontSize: 12.5,
                  fontWeight: 800,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  whiteSpace: 'nowrap',
                }}
              >
                👉 跳到该形态标杆案例
              </button>
            </div>
          </div>
        </section>

        {/* ================================================================
         * Section 2: 4 Golden Categories x 2 Interactive Flagship Cases (8 Cases)
         * ================================================================ */}
        <section
          ref={stageSectionRef}
          style={{
            background: '#ffffff',
            borderRadius: 18,
            border: `2px solid ${activeCategoryMeta.borderColor}`,
            padding: 16,
            boxShadow: '0 10px 28px rgba(15, 23, 42, 0.07)',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          {/* Category Tabs */}
          <div role="tablist" aria-label="四大呈现形态分类" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {RENDER_MODE_CATALOG.map((meta) => {
              const active = activeCategory === meta.category;
              const icon =
                meta.category === 'whiteboard_tutor'
                  ? '✍️'
                  : meta.category === 'planar_25d'
                    ? '📐'
                    : meta.category === 'spatial_3d'
                      ? '🧊'
                      : '🎬';
              return (
                <button
                  key={meta.category}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`showcase-cat-${meta.category}`}
                  onClick={() => selectCategory(meta.category)}
                  style={{
                    border: active ? `2px solid ${meta.borderColor}` : '1px solid #cbd5e1',
                    background: active ? meta.badgeBg : '#ffffff',
                    color: active ? meta.badgeColor : '#334155',
                    borderRadius: 12,
                    padding: '9px 15px',
                    fontSize: 13.5,
                    fontWeight: 900,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                >
                  <span>
                    {icon} {meta.label}
                  </span>
                  <span style={{ fontSize: 11, opacity: 0.85 }}>({meta.shareLabel})</span>
                </button>
              );
            })}
          </div>

          {/* 2 Case Cards inside Active Category */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
              gap: 10,
            }}
          >
            {categoryCases.map((c) => {
              const selected = activeCaseId === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  data-testid={`showcase-case-${c.id}`}
                  onClick={() => setActiveCaseId(c.id)}
                  style={{
                    textAlign: 'left',
                    border: selected
                      ? `2px solid ${activeCategoryMeta.borderColor}`
                      : '1px solid #e2e8f0',
                    background: selected ? activeCategoryMeta.badgeBg : '#f8fafc',
                    borderRadius: 14,
                    padding: '10px 13px',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 4,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 900, color: '#0f172a' }}>
                      {c.title}
                    </span>
                    <span
                      style={{
                        fontSize: 11,
                        fontWeight: 800,
                        background: '#ffffff',
                        color: activeCategoryMeta.badgeColor,
                        borderRadius: 999,
                        padding: '1px 8px',
                        border: `1px solid ${activeCategoryMeta.borderColor}`,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {c.gradeTag}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>
                    {c.subtitle}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Case Explanation Header */}
          <div
            style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: 12,
              padding: '9px 12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: 8,
              fontSize: 12.5,
              color: '#334155',
              fontWeight: 700,
            }}
          >
            <span>💡 为什么这道题用「{activeCategoryMeta.shortLabel}」：{activeCaseMeta.cognitiveWhy}</span>
          </div>

          {/* Active Interactive Stage (1 of 8 Complete Flagship Cases) */}
          <div data-testid={`active-showcase-stage-${activeCaseMeta.id}`}>
            {activeCaseMeta.id === 'W1' && <WhiteboardCaseW1Compare />}
            {activeCaseMeta.id === 'W2' && <WhiteboardCaseW2Vertical />}
            {activeCaseMeta.id === '2A' && <PlanarCase2AMake10 />}
            {activeCaseMeta.id === '2B' && <PlanarCase2BClock />}
            {activeCaseMeta.id === '1A' && <SpatialCase1ABlocks />}
            {activeCaseMeta.id === '1B' && <SpatialCase1BVolume />}
            {activeCaseMeta.id === '3A' && <StoryCase3ASnailWell />}
            {activeCaseMeta.id === '3B' && <StoryCase3BChickenRabbit />}
          </div>
        </section>
      </div>
    </div>
  );
};

export default MultiModalCaseShowcase;
