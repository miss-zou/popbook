import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

import {
  AudioTimeTransformTable,
  compileV31SemanticTimeline,
  evaluate,
  sha256HexUtf8,
  type AvCompiledLessonSpec,
} from '../../core/avCompiler';
import type { BtpV31Bundle } from '../../core/btp/btpTypes';
import type { MultimodalLessonSpec } from '../../core/multimodalSpecAdapter';
import {
  AvCompiledMultimodalStage,
  buildV31FeedbackPayload,
  createV31StageSession,
  evaluateV31TimelineAt,
  resolveStageRoute,
  V31_FEEDBACK_CATEGORIES,
  VerifiedStepFallbackView,
  V31HeroPlayButton,
  v31GateOptionPresentation,
} from './AvCompiledMultimodalStage';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../..');

const BASE_SPEC: MultimodalLessonSpec = {
  render_mode: 'planar_25d',
  subtype: 'interactive_sandbox',
  title: '双车相对出发求相遇时间',
  stem: '两地相距 300 米，甲每分钟走 60 米，乙每分钟走 40 米，两人同时相向而行，几分钟相遇？',
  answer: '3 分钟',
  formula_summary: '60+40=100；300÷100=3（分钟）',
  thinking_guide: {
    step1_understand: '总路程 300 米，甲速 60 米/分，乙速 40 米/分。',
    step2_breakthrough: '每过 1 分钟两人共同缩短 60+40=100 米。',
    step3_derivation: ['60 + 40 = 100（米/分）', '300 ÷ 100 = 3（分钟）'],
    step4_takeaway: '总路程 ÷ 速度和 = 相遇时间',
  },
  payload: {},
  quiz: {
    prompt: '两人每分钟一共靠近多少米？',
    options: ['100 米', '20 米', '300 米'],
    correct_index: 0,
    feedback_correct: '答对啦！',
    feedback_retry: '再把两人的速度加起来看看！',
  },
};

function makeSampleV31Bundle(overrides?: Partial<BtpV31Bundle>): BtpV31Bundle {
  const hash64 = 'a'.repeat(64);
  const bundle: BtpV31Bundle = {
    schemaVersion: 'btp.v3.1',
    runtimeClock: 'v31',
    problemSpec: {
      problemId: 'prob_meet_300',
      sourceImage: {
        ref: 'mem://crop_01',
        crop: { x: 0, y: 0, width: 320, height: 120 },
        evidenceBoxes: [{ x: 10, y: 10, width: 100, height: 30 }],
      },
      statementText: BASE_SPEC.stem,
      formulas: [],
      knownQuantities: [
        { label: '总路程', value: 300, unit: '米' },
        { label: '甲速度', value: 60, unit: '米/分' },
        { label: '乙速度', value: 40, unit: '米/分' },
      ],
      goal: '求几分钟相遇',
      geometryRelations: [],
      unit: '分钟',
      gradeBand: 'G4',
      ambiguities: [],
    },
    verifiedSolution: {
      status: 'verified',
      finalAnswer: { value: 3, displayText: '3 分钟', unit: '分钟' },
      steps: [
        { explanation: '先求两人每分钟合走的速度和', expression: '60 + 40', result: 100 },
        { explanation: '再用总路程除以速度和得到相遇时间', expression: '300 ÷ 100', result: 3 },
      ],
      entities: {
        totalDistance: 300,
        speedA: 60,
        speedB: 40,
        speedSum: 100,
        meetTime: 3,
      },
      invariants: ['speedA + speedB == speedSum', 'speedSum * meetTime == totalDistance'],
      stage0Warmup: {
        knownConditions: ['总路程 300 米', '甲速 60 米/分', '乙速 40 米/分'],
        coreQuestion: '两人同时相向出发，几分钟后相遇？',
        unitReminder: '时间单位：分钟',
      },
      tolerance: 0,
      solverMeta: { solverId: 'sympy_dual_v1', version: '1.0.0' },
      solutionHash: hash64,
    },
    avScript: {
      learningObjectives: ['理解速度和的物理意义'],
      stateContracts: [{ stateId: 's1', invariant: 'distance_conserved' }],
      segments: [
        {
          segmentId: 'seg_01',
          markedSpokenText: '每过一分钟，两人一共靠近<cue id="c_sum">一百米</cue>。',
          displaySubtitles: '每分钟合走：$60 + 40 = 100$（米）',
          spans: [{ cueId: 'c_sum', intent: 'highlight_sum' }],
          interactions: [{ gateId: 'gate_check_sum', intent: 'confirm_speed_sum' }],
          expectedRelations: ['60+40=100'],
        },
      ],
    },
    sceneArtifact: {
      sceneId: 'scene_meet_tier1',
      tier: 'tier1_ir',
      requiredRuntimes: ['ir-core'],
      contentHash: hash64,
      dataBindings: {
        totalDistance: '$sol.entities.totalDistance',
        speedA: '$sol.entities.speedA',
        speedB: '$sol.entities.speedB',
      },
      sceneTree: {
        primitiveId: 'dual_motion_track',
        subMode: 'meet_opposite',
      },
      interactionGates: ['gate_check_sum'],
    },
    alignedAudio: {
      audioHash: hash64,
      durationMs: 6000,
      sampleRate: 24000,
      cleanText: '每过一分钟，两人一共靠近一百米。',
      cues: [{ cueId: 'c_sum', startMs: 1800, endMs: 2600, startCodepoint: 12, endCodepoint: 15 }],
      transforms: [{ sourceStartMs: 0, outputStartMs: 0, durationMs: 6000 }],
      provider: 'dashscope',
      model: 'cosyvoice-v3-flash',
      precision: 'word',
    },
    compiledTimeline: {
      segmentId: 'seg_01',
      durationMs: 6000,
      tracks: [
        {
          channel: 'motionProgress',
          keyframes: [
            { timeMs: 0, value: 0, easing: 'linear' },
            { timeMs: 6000, value: 1, easing: 'easeOutCubic' },
          ],
        },
      ],
      entrySnapshot: { motionProgress: 0 },
      exitSnapshot: { motionProgress: 1 },
      transitionMode: 'continuous',
      subtitles: [
        { text: '审题：相距 300 米相向而行', startMs: 0, endMs: 2500 },
        { text: '速度和：60 + 40 = 100（米/分）', startMs: 2501, endMs: 6000 },
      ],
      pausePointsMs: [3000],
      compilerVersion: '3.1.0',
      timelineHash: hash64,
    },
    gateResults: [{
      gateId: 'G1', track: 'online_fast', status: 'PASS', severity: 'info', errorCode: '',
      segmentId: 'seg_01', timeRangeMs: { startMs: 0, endMs: 6000 },
      expected: '', actual: '', evidenceRefs: [], validatorVersion: 'test',
    }],
    approvedArtifact: {
      sceneHash: hash64,
      audioHash: hash64,
      timelineHash: hash64,
      solutionHash: hash64,
      gateEvidenceHash: hash64,
      signature: 'b'.repeat(64),
      expiresAtMs: 4102444800000,
      cacheEligible: true,
    },
    ...overrides,
  };
  const canonical = (value: unknown): unknown => Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, child]) => [key, canonical(child)]))
      : value;
  const digest = (value: unknown, omitted?: string) => {
    const clone = omitted && value && typeof value === 'object' && !Array.isArray(value)
      ? { ...(value as Record<string, unknown>) }
      : value;
    if (omitted && clone && typeof clone === 'object' && !Array.isArray(clone)) {
      delete (clone as Record<string, unknown>)[omitted];
    }
    return sha256HexUtf8(JSON.stringify(canonical(clone)));
  };
  bundle.sceneArtifact.contentHash = digest(bundle.sceneArtifact, 'contentHash');
  bundle.compiledTimeline.timelineHash = digest(bundle.compiledTimeline, 'timelineHash');
  bundle.verifiedSolution.solutionHash = digest(bundle.verifiedSolution, 'solutionHash');
  bundle.approvedArtifact.sceneHash = bundle.sceneArtifact.contentHash;
  bundle.approvedArtifact.timelineHash = bundle.compiledTimeline.timelineHash;
  bundle.approvedArtifact.solutionHash = bundle.verifiedSolution.solutionHash;
  bundle.approvedArtifact.gateEvidenceHash = digest(bundle.gateResults);
  return bundle;
}

describe('AvCompiledMultimodalStage — V3.1 按需懒加载接入、熔断图文兜底与 V1 标杆零退化', () => {
  it('shows a centered hero play control and distinct gate choice feedback', () => {
    const html = renderToStaticMarkup(React.createElement(V31HeroPlayButton, { onPlay: vi.fn() }));
    expect(html).toContain('data-testid="v31-hero-play-btn"');
    expect(html).toContain('点击开始声画同步讲题');
    expect(v31GateOptionPresentation(null, 0, 1).prefix).toBe('');
    expect(v31GateOptionPresentation(0, 0, 1)).toMatchObject({ prefix: '✗ ', border: '2px solid #ef4444' });
    expect(v31GateOptionPresentation(1, 1, 1)).toMatchObject({ prefix: '✓ ', border: '2px solid #10b981' });
    const source = fs.readFileSync(path.join(__dirname, 'AvCompiledMultimodalStage.tsx'), 'utf8');
    expect(source).toContain('const safeVisualMs = Math.max(0, gateMs - 900)');
    expect(source).toContain('renderGateFrozenFrame(gateMs, gateId)');
  });
  it('反馈载荷与后端 reasonCode 枚举严格一致', () => {
    expect(V31_FEEDBACK_CATEGORIES.map(([, value]) => value)).toEqual([
      'answer_wrong', 'visual_overlap', 'hard_to_understand', 'ocr_mismatch',
    ]);
    expect(buildV31FeedbackPayload('cache-1', 'visual_overlap', '  画面遮挡  ')).toEqual({
      cacheKey: 'cache-1', reasonCode: 'visual_overlap', userNote: '画面遮挡',
    });
  });

  it('V3.1 竖屏控制台含 Stage-0、报错、声音、四档倍速与动态幕跳转', () => {
    const markup = renderToStaticMarkup(React.createElement(AvCompiledMultimodalStage, {
      spec: BASE_SPEC,
      btpBundle: makeSampleV31Bundle(),
      pipelineOverride: 'v31',
      voiceEnabled: true,
    }));
    for (const marker of [
      'v31-stage0-toggle', 'v31-feedback-toggle', 'v31-sound-toggle',
      'av-rate-btn-0.75', 'av-rate-btn-1', 'av-rate-btn-1.25', 'av-rate-btn-1.5',
      'v31-step-0', 'av-seek-slider',
    ]) expect(markup).toContain(marker);
    expect(markup).toContain('几分钟后相遇');
    expect(markup).not.toContain('验算结论：3 分钟');
  });

  it('默认 v1 开关隔离仅有 V3.1 包的课程，显式预览覆盖才挂载新舞台', () => {
    const bundle = makeSampleV31Bundle();
    expect(resolveStageRoute({ btpBundle: bundle }).mode).toBe('v31_rollback_fallback');
    expect(resolveStageRoute({ btpBundle: bundle, pipelineOverride: 'v31' }).mode).toBe('v31_stage');
  });

  it('审题前字幕若提前给出已验证答案，宿主拒绝播放并进入安全兜底', async () => {
    const original = makeSampleV31Bundle();
    const bundle = makeSampleV31Bundle({
      compiledTimeline: {
        ...original.compiledTimeline,
        subtitles: [{ text: '答案是 3 分钟', startMs: 0, endMs: 1200 }],
      },
    });
    const session = await createV31StageSession(bundle, null, { pauseAudio: vi.fn() });
    expect(session.getState()).toBe('FAULTED');
    expect(session.getFaultInfo()?.code).toBe('ASSEMBLY_REJECTED');
    session.dispose();
  });

  it('防剧透契约不误杀第2段序数词与大数子串，仍严格拦截首帧剧透与早期显式结论', async () => {
    const original = makeSampleV31Bundle();
    const makeAppleBundle = (
      subtitles: Array<{ text: string; startMs: number; endMs: number }>,
      opts?: {
        stem?: string;
        finalAnswer?: { value: number | string; displayText: string; unit: string; exactFraction: string };
      }
    ) =>
      makeSampleV31Bundle({
        problemSpec: {
          ...original.problemSpec,
          statementText: opts?.stem ?? '12个苹果平均分给3个小朋友，每人分到几个？',
        },
        verifiedSolution: {
          ...original.verifiedSolution,
          finalAnswer: opts?.finalAnswer ?? {
            value: 4,
            displayText: '4 个',
            unit: '个',
            exactFraction: '4',
          },
          stage0Warmup: {
            knownConditions: ['总共有十二个苹果', '平均分给三个小朋友'],
            coreQuestion: '每人分到几个苹果？',
            unitReminder: '数量单位：个',
          },
        },
        compiledTimeline: {
          ...original.compiledTimeline,
          durationMs: 79530,
          pausePointsMs: [44675],
          subtitles,
        },
      });

    // 1. 不误杀第 2 段序数词 "第4轮"
    const ordinalBundle = makeAppleBundle([
      { text: '看黑板上老师画了十二个红彤彤的大苹果', startMs: 0, endMs: 15555 },
      {
        text: '第1轮：每人+1，剩9个\n第4轮：每人+1，剩0个\n每人盘子里有几个苹果？',
        startMs: 15555,
        endMs: 44675,
      },
    ]);
    const ordinalSession = await createV31StageSession(ordinalBundle, null, { pauseAudio: vi.fn() });
    expect(ordinalSession.getFaultInfo()?.code).not.toBe('ASSEMBLY_REJECTED');
    expect(ordinalSession.getState()).toBe('READY');
    ordinalSession.dispose();

    // 2a. 仍严格拦截首帧剧透
    const openingLeakBundle = makeAppleBundle([
      { text: '每人分到 4 个苹果', startMs: 0, endMs: 15555 },
    ]);
    const openingLeakSession = await createV31StageSession(openingLeakBundle, null, { pauseAudio: vi.fn() });
    expect(openingLeakSession.getState()).toBe('FAULTED');
    expect(openingLeakSession.getFaultInfo()?.code).toBe('ASSEMBLY_REJECTED');
    openingLeakSession.dispose();

    // 2b. 仍严格拦截早期显式结论
    const earlyConclusionBundle = makeAppleBundle([
      { text: '看黑板上老师画了十二个红彤彤的大苹果', startMs: 0, endMs: 1400 },
      { text: '所以答案 = 4', startMs: 1500, endMs: 4000 },
    ]);
    const earlyConclusionSession = await createV31StageSession(earlyConclusionBundle, null, { pauseAudio: vi.fn() });
    expect(earlyConclusionSession.getState()).toBe('FAULTED');
    expect(earlyConclusionSession.getFaultInfo()?.code).toBe('ASSEMBLY_REJECTED');
    earlyConclusionSession.dispose();

    // 3. 不因大数包含个位数字误杀（"12" 含 "2"）
    const largeNumBundle = makeAppleBundle(
      [{ text: '黑板上有 12 个苹果', startMs: 0, endMs: 15555 }],
      {
        stem: '十二个苹果平均分',
        finalAnswer: { value: 2, displayText: '2 个', unit: '个', exactFraction: '2' },
      }
    );
    const largeNumSession = await createV31StageSession(largeNumBundle, null, { pauseAudio: vi.fn() });
    expect(largeNumSession.getFaultInfo()?.code).not.toBe('ASSEMBLY_REJECTED');
    expect(largeNumSession.getState()).toBe('READY');
    largeNumSession.dispose();

    // 4. [v3.1.11 回归] 题干自带 "1.11元"（answer.value = "111/100"）时：首帧读题放行、显式结论严格拦截
    const decimalStem = '1.11元是什么意思？1.11米呢？';
    const decimalAnswer = {
      value: '111/100',
      displayText: '111/100 元',
      unit: '元',
      exactFraction: '111/100',
    };
    const decimalReadStemBundle = makeAppleBundle(
      [{ text: '题目问1.11元是什么意思', startMs: 0, endMs: 12000 }],
      { stem: decimalStem, finalAnswer: decimalAnswer }
    );
    const decimalReadSession = await createV31StageSession(decimalReadStemBundle, null, {
      pauseAudio: vi.fn(),
    });
    expect(decimalReadSession.getFaultInfo()?.code).not.toBe('ASSEMBLY_REJECTED');
    expect(decimalReadSession.getState()).toBe('READY');
    decimalReadSession.dispose();

    const decimalLeakBundle = makeAppleBundle(
      [{ text: '答案是 1.11元', startMs: 0, endMs: 12000 }],
      { stem: decimalStem, finalAnswer: decimalAnswer }
    );
    const decimalLeakSession = await createV31StageSession(decimalLeakBundle, null, {
      pauseAudio: vi.fn(),
    });
    expect(decimalLeakSession.getState()).toBe('FAULTED');
    expect(decimalLeakSession.getFaultInfo()?.code).toBe('ASSEMBLY_REJECTED');
    decimalLeakSession.dispose();

    // 5. [v3.1.11 复核回归] 严禁 stem.includes 子串误放行（"24个"不含独立"4个"、"14"不含独立"4"）
    const apple24Bundle = makeAppleBundle(
      [{ text: '每人分到 4 个苹果', startMs: 0, endMs: 12000 }],
      {
        stem: '24个苹果平均分给6个小朋友，每人分到几个？',
        finalAnswer: { value: 4, displayText: '4 个', unit: '个', exactFraction: '4' },
      }
    );
    const apple24Session = await createV31StageSession(apple24Bundle, null, {
      pauseAudio: vi.fn(),
    });
    expect(apple24Session.getState()).toBe('FAULTED');
    expect(apple24Session.getFaultInfo()?.code).toBe('ASSEMBLY_REJECTED');
    apple24Session.dispose();

    const walk14Bundle = makeAppleBundle(
      [{ text: '需要 4 个小时', startMs: 0, endMs: 12000 }],
      {
        stem: '跑了14米，每小时走3.5米，需要几小时？',
        finalAnswer: { value: 4, displayText: '4 小时', unit: '小时', exactFraction: '4' },
      }
    );
    const walk14Session = await createV31StageSession(walk14Bundle, null, {
      pauseAudio: vi.fn(),
    });
    expect(walk14Session.getState()).toBe('FAULTED');
    expect(walk14Session.getFaultInfo()?.code).toBe('ASSEMBLY_REJECTED');
    walk14Session.dispose();
  });
  it('1. 硬红线静态门禁：AvCompiledMultimodalStage.tsx 绝不静态导入 creativeSdk 或 sandboxHost 运行时代码', () => {
    const stageSource = fs.readFileSync(
      path.join(__dirname, 'AvCompiledMultimodalStage.tsx'),
      'utf8'
    );

    // 移除 `import type ...` 后检查顶层静态 import 语句
    const runtimeStaticImports = stageSource
      .split('\n')
      .filter((line) => /^\s*import\s+(?!type\b)/.test(line));

    for (const stmt of runtimeStaticImports) {
      expect(stmt).not.toContain('creativeSdk');
      expect(stmt).not.toContain('sandboxHost');
      expect(stmt).not.toContain('sandboxRuntimes');
    }

    // 确认采用动态 import() 按需懒加载
    expect(stageSource).toContain("import('../../core/sandboxHost')");
    expect(stageSource).toContain("import('../../core/creativeSdk/declarativeRenderer')");
  });

  it('2. av_v1 标杆课程 100% 走原 V1 路径播放，不双挂载 V3.1 舞台；pipeline 开关切回 v1 时严格隔离', () => {
    const rawV1 = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'public/av_lessons/chicken_rabbit_av_v1.json'), 'utf8')
    ) as AvCompiledLessonSpec;

    const v1Route = resolveStageRoute({ avPlan: rawV1, pipelineOverride: 'v31' });
    expect(v1Route.mode).toBe('v1_stage');

    const v1Markup = renderToStaticMarkup(
      React.createElement(AvCompiledMultimodalStage, {
        spec: BASE_SPEC,
        avPlan: rawV1,
        voiceEnabled: true,
      })
    );

    expect(v1Markup).toContain('data-av-compiler="v1"');
    expect(v1Markup).toContain('data-bridge-version="av1"');
    expect(v1Markup).not.toContain('data-av-compiler="v31"');
    expect(v1Markup).not.toContain('v31-sandbox-stage');
    expect(v1Markup).not.toContain('v31-declarative-canvas-host');

    // 当同时提供 btpBundle 与 avPlan 时，v1 开关回滚到 V1，v31 开关走 V3.1，绝不双挂载
    const v31Bundle = makeSampleV31Bundle();
    const rollbackMarkup = renderToStaticMarkup(
      React.createElement(AvCompiledMultimodalStage, {
        spec: BASE_SPEC,
        avPlan: rawV1,
        btpBundle: v31Bundle,
        pipelineOverride: 'v1',
        voiceEnabled: true,
      })
    );
    expect(rollbackMarkup).toContain('data-av-compiler="v1"');
    expect(rollbackMarkup).not.toContain('v31-sandbox-stage');

    const forwardMarkup = renderToStaticMarkup(
      React.createElement(AvCompiledMultimodalStage, {
        spec: BASE_SPEC,
        avPlan: rawV1,
        btpBundle: v31Bundle,
        pipelineOverride: 'v31',
        voiceEnabled: true,
      })
    );
    expect(forwardMarkup).toContain('data-av-compiler="v31"');
    expect(forwardMarkup).toContain('v31-declarative-canvas-host');
    expect(forwardMarkup).not.toContain('data-bridge-version="av1"');
  });

  it('3. btp.v3.1 Tier-1 课程懒加载 SandboxHost + DeclarativeSceneRenderer，通过 G4-Lite 并支持时间轴求值与门禁停驻', async () => {
    const bundle = makeSampleV31Bundle();
    const states: string[] = [];
    const session = await createV31StageSession(bundle, null, {
      pauseAudio: vi.fn(),
      onStateChange: (next) => states.push(next),
    });

    expect(session.getState()).toBe('READY');
    expect(session.getFaultInfo()).toBeNull();

    // 验证时间轴轨道插值、字幕与门禁停顿点求值
    const fMid = evaluateV31TimelineAt(
      bundle.compiledTimeline,
      3000,
      new Set(),
      bundle.sceneArtifact.interactionGates
    );
    expect(fMid.gateId).toBe('gate_check_sum');
    expect(fMid.subtitleText).toContain('60 + 40 = 100');
    expect(Number(fMid.state.motionProgress)).toBeGreaterThan(0.8);

    session.renderAt(3000, {
      status: 'gate',
      gateId: fMid.gateId,
      state: fMid.state,
    });
    expect(session.getState()).toBe('PAUSED_AT_GATE');

    // 门禁完成后继续播放
    const fAfter = evaluateV31TimelineAt(
      bundle.compiledTimeline,
      4500,
      new Set(['gate_check_sum']),
      bundle.sceneArtifact.interactionGates
    );
    expect(fAfter.gateId).toBeUndefined();
    session.renderAt(4500, { status: 'playing', state: fAfter.state });
    expect(session.getState()).toBe('RENDERING');

    session.dispose();
    expect(session.getState()).toBe('DISPOSED');
    expect(states).toEqual(['INIT', 'READY', 'PAUSED_AT_GATE', 'RENDERING', 'DISPOSED']);
  });

  it('4. FAULTED 熔断闭环：Tier-2 语法错 / G4-Lite 拒收 / 求解 uncertain 均同步暂停音频并切换分步验证图文兜底视图', async () => {
    // (a) Tier-2 场景含 L-011 语法错误 -> 同步暂停音频并进 FAULTED
    let audioPausedCount = 0;
    const brokenTier2 = makeSampleV31Bundle({
      sceneArtifact: {
        sceneId: 'broken_tier2',
        tier: 'tier2_code',
        requiredRuntimes: ['ir-core'],
        contentHash: 'c'.repeat(64),
        dataBindings: {},
        moduleCode: `BivviaHost.registerScene({ mount: function() { // 单行注释吞掉了后续大括号 });`,
        interactionGates: [],
      },
    });

    const faultedSession = await createV31StageSession(brokenTier2, null, {
      pauseAudio: () => {
        audioPausedCount += 1;
      },
    });
    expect(faultedSession.getState()).toBe('FAULTED');
    expect(faultedSession.getFaultInfo()?.code).toBe('SCENE_SYNTAX_ERROR');
    expect(audioPausedCount).toBe(1);

    // 渲染 FAULTED 分步图文兜底卡片：展示 Stage-0 导读、每一步表达式与验算结论
    const fallbackHtml = renderToStaticMarkup(
      React.createElement(VerifiedStepFallbackView, {
        spec: BASE_SPEC,
        bundle: brokenTier2,
        faultInfo: faultedSession.getFaultInfo(),
      })
    );
    expect(fallbackHtml).toContain('v31-fault-fallback-view');
    expect(fallbackHtml).toContain('data-fault-code="SCENE_SYNTAX_ERROR"');
    expect(fallbackHtml).toContain('v31-stage0-warmup-card');
    expect(fallbackHtml).toContain('v31-reveal-answer');
    expect(fallbackHtml).not.toContain('60 + 40 = 100');
    expect(fallbackHtml).not.toContain('3 分钟');

    // (b) Tier-1 空画布被 G4-Lite 拦截 -> G4_LITE_REJECTED -> FAULTED
    const emptyTier1 = makeSampleV31Bundle({
      sceneArtifact: {
        ...makeSampleV31Bundle().sceneArtifact,
        sceneTree: {
          primitiveId: 'segment_bar',
          emptyOverride: true,
        },
      },
    });
    const g4RejectedSession = await createV31StageSession(emptyTier1, null, {
      pauseAudio: () => {
        audioPausedCount += 1;
      },
    });
    expect(g4RejectedSession.getState()).toBe('FAULTED');
    expect(g4RejectedSession.getFaultInfo()?.code).toBe('G4_LITE_REJECTED');
    expect(audioPausedCount).toBe(2);

    // (c) VerifiedSolution 为 uncertain 时绝不硬播动画或编造答案，展示诚实提示
    const uncertainBundle = makeSampleV31Bundle({
      verifiedSolution: {
        ...makeSampleV31Bundle().verifiedSolution,
        status: 'uncertain',
      },
    });
    const uncertainSession = await createV31StageSession(uncertainBundle, null, {
      pauseAudio: () => {
        audioPausedCount += 1;
      },
    });
    expect(uncertainSession.getState()).toBe('FAULTED');
    expect(audioPausedCount).toBe(3);

    const uncertainHtml = renderToStaticMarkup(
      React.createElement(VerifiedStepFallbackView, {
        spec: BASE_SPEC,
        bundle: uncertainBundle,
        faultInfo: uncertainSession.getFaultInfo(),
      })
    );
    expect(uncertainHtml).toContain('v31-uncertain-honest-notice');
    expect(uncertainHtml).not.toContain('v31-verified-final-answer');
  });

  it('5. [P1-2 & P3 回归] Tier-2 命令式容器挂载与连续切换/销毁零 removeChild NotFoundError，且注入 srcdoc 即启动 2000ms 看门狗', async () => {
    vi.useFakeTimers();
    try {
      // 模拟严格浏览器 DOM 父子关系校验：若 removeChild 目标不在当前容器内则像真实 DOM 一样抛 NotFoundError
      interface StrictFakeElement {
        tagName: string;
        parentNode: StrictFakeElement | null;
        children: StrictFakeElement[];
        attrs: Map<string, string>;
        style: Record<string, string>;
        title: string;
        srcdoc: string;
        src: string;
        ownerDocument: { createElement: (tag: string) => StrictFakeElement };
        readonly firstChild: StrictFakeElement | null;
        setAttribute: (k: string, v: string) => void;
        removeAttribute: (k: string) => void;
        appendChild: (child: StrictFakeElement) => StrictFakeElement;
        removeChild: (child: StrictFakeElement) => StrictFakeElement;
        remove: () => void;
        addEventListener: (type: string, fn: () => void) => void;
        removeEventListener: (type: string, fn: () => void) => void;
      }

      const makeElement = (tag: string, docRef: { createElement: (t: string) => StrictFakeElement }): StrictFakeElement => {
        const el: StrictFakeElement = {
          tagName: tag.toUpperCase(),
          parentNode: null,
          children: [],
          attrs: new Map(),
          style: {},
          title: '',
          srcdoc: '',
          src: '',
          ownerDocument: docRef,
          get firstChild() {
            return el.children[0] ?? null;
          },
          setAttribute(k, v) {
            el.attrs.set(k, v);
          },
          removeAttribute(k) {
            el.attrs.delete(k);
          },
          appendChild(child) {
            if (child.parentNode) child.parentNode.removeChild(child);
            child.parentNode = el;
            el.children.push(child);
            return child;
          },
          removeChild(child) {
            const idx = el.children.indexOf(child);
            if (idx < 0 || child.parentNode !== el) {
              const err = new Error('The node to be removed is not a child of this node.');
              err.name = 'NotFoundError';
              throw err;
            }
            el.children.splice(idx, 1);
            child.parentNode = null;
            return child;
          },
          remove() {
            if (el.parentNode) {
              el.parentNode.removeChild(el);
            }
          },
          addEventListener() {
            // 故意不触发 load 事件，验证 srcdoc 注入当刻 2000ms 看门狗已开始计时！
          },
          removeEventListener() {},
        };
        return el;
      };

      const fakeDoc = {
        createElement: (tag: string): StrictFakeElement => makeElement(tag, fakeDoc),
      };
      const hostContainer = makeElement('div', fakeDoc);

      const makeValidTier2Bundle = (id: string) =>
        makeSampleV31Bundle({
          problemSpec: { ...makeSampleV31Bundle().problemSpec, problemId: id },
          sceneArtifact: {
            sceneId: id,
            tier: 'tier2_code',
            requiredRuntimes: ['ir-core'],
            contentHash: 'd'.repeat(64),
            dataBindings: {},
            moduleCode: `BivviaHost.registerScene({ mount: function(){}, renderAt: function(){}, dispose: function(){} });`,
            interactionGates: [],
          },
        });

      // 第 1 课挂载 -> 注入 srcdoc 当刻已进入 INIT 并挂载唯一 allow-scripts iframe
      const sessionA = await createV31StageSession(makeValidTier2Bundle('tier2_a'), hostContainer, {
        pauseAudio: vi.fn(),
      });
      expect(sessionA.getState()).toBe('INIT');
      expect(hostContainer.children).toHaveLength(1);
      expect(hostContainer.children[0].attrs.get('sandbox')).toBe('allow-scripts');

      // 模拟连续切换 bundle：先执行旧 sessionA.dispose()，再在同一容器挂载 sessionB，零 NotFoundError！
      sessionA.dispose();
      expect(hostContainer.children).toHaveLength(0);

      let watchdogPausedAudio = 0;
      const sessionB = await createV31StageSession(makeValidTier2Bundle('tier2_b'), hostContainer, {
        pauseAudio: () => {
          watchdogPausedAudio += 1;
        },
      });
      expect(sessionB.getState()).toBe('INIT');
      expect(hostContainer.children).toHaveLength(1);

      // 即使 iframe 从未触发 load 事件，推进 2000ms 后看门狗准时熔断并摘除失控 iframe！
      vi.advanceTimersByTime(2000);
      expect(sessionB.getState()).toBe('FAULTED');
      expect(sessionB.getFaultInfo()?.code).toBe('INIT_TIMEOUT');
      expect(watchdogPausedAudio).toBe(1);
      expect(hostContainer.children).toHaveLength(0);
      sessionB.dispose();

      // 验证异步取消守卫 isCancelled
      const cancelledSession = await createV31StageSession(
        makeValidTier2Bundle('tier2_cancelled'),
        hostContainer,
        { pauseAudio: vi.fn() },
        { isCancelled: () => true }
      );
      expect(cancelledSession.getState()).toBe('DISPOSED');
      expect(hostContainer.children).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('6. [P2-5 回归] evaluateV31TimelineAt 与 compiler.ts 全量 6 种缓动枚举及 step 起始跳变沿 100% 数值对齐', () => {
    const table = AudioTimeTransformTable.build([
      {
        shardId: 's0',
        rawDurationMs: 5000,
        keepStartMs: 0,
        keepEndMs: 5000,
        pauseAfterMs: 0,
      },
    ]);
    const rawShardCues = [
      { cueId: 'c1', shardIndex: 0, rawStartMs: 500, rawEndMs: 2500, startCodepoint: 0, endCodepoint: 2 },
      { cueId: 'c2', shardIndex: 0, rawStartMs: 3000, rawEndMs: 4500, startCodepoint: 2, endCodepoint: 4 },
    ];
    const compiledPair = compileV31SemanticTimeline({
      segmentId: 'seg_easing_parity',
      transformTable: table,
      rawShardCues,
      initial: {
        chLinear: 0,
        chSmooth: 10,
        chOut: 20,
        chInOut: -10,
        chBack: 0,
        chStepNum: 1,
        chStepStr: 'init',
      },
      actions: [
        { id: 'a1', channel: 'chLinear', from: 'c1.start', to: 'c1.end', value: 100, easing: 'linear' },
        { id: 'a2', channel: 'chSmooth', from: 'c1.start', to: 'c1.end', value: 50, easing: 'smooth' },
        { id: 'a3', channel: 'chOut', from: 'c1.start', to: 'c1.end', value: 80, easing: 'easeOut' },
        { id: 'a4', channel: 'chInOut', from: 'c1.start', to: 'c1.end', value: 30, easing: 'easeInOut' },
        { id: 'a5', channel: 'chBack', from: 'c1.start', to: 'c1.end', value: 10, easing: 'easeOutBack' },
        { id: 'a6', channel: 'chStepNum', from: 'c1.start', to: 'c1.end', value: 99, easing: 'step' },
        { id: 'a7', channel: 'chStepStr', from: 'c2.start', to: 'c2.end', value: 'switched', easing: 'step' },
      ],
    });

    const probeTimes = [0, 499, 500, 501, 950, 1500, 2100, 2500, 2999, 3000, 3800, 5000];
    for (const t of probeTimes) {
      const expected = evaluate(compiledPair.runtimeTimeline, t);
      const actual = evaluateV31TimelineAt(compiledPair.compiledTimeline, t).state;

      for (const key of ['chLinear', 'chSmooth', 'chOut', 'chInOut', 'chBack']) {
        expect(Number(actual[key])).toBeCloseTo(Number(expected[key]), 9);
      }
      // step 必须在 startMs (500ms / 3000ms) 瞬间跳变，绝不拖延到 endMs
      expect(actual.chStepNum).toBe(expected.chStepNum);
      expect(actual.chStepStr).toBe(expected.chStepStr);
    }
  });

  it('7. [v3.1.5 回归] 课程音频在门禁暂停态触发 pointerdown 绝不覆盖 lesson src 或静音', async () => {
    const mod = await import('../../core/v31AudioUnlock');
    const origAudio = globalThis.Audio;
    const origWin = globalThis.window;
    const listeners = new Map<string, Set<() => void>>();
    class FakeAudio {
      src = '';
      muted = false;
      paused = true;
      preload = '';
      private attrs = new Map<string, string>();
      setAttribute(k: string, v: string) { this.attrs.set(k, v); }
      getAttribute(k: string) { return this.attrs.get(k) ?? null; }
      load() {}
      pause() { this.paused = true; }
      play() {
        this.paused = false;
        return new Promise<void>(() => {});
      }
    }
    const fakeWin = {
      addEventListener(type: string, fn: () => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: () => void) {
        listeners.get(type)?.delete(fn);
      },
    };
    (globalThis as unknown as { Audio: unknown }).Audio = FakeAudio;
    (globalThis as unknown as { window: unknown }).window = fakeWin;
    try {
      mod.resetV31AudioForTests();
      mod.primeV31AudioFromUserGesture();
      const audio = mod.bindV31LessonAudio('/av_lessons/v31_unseen/audio/test.wav') as unknown as FakeAudio;
      audio.pause();
      // 模拟点击门禁选项再次触发 pointerdown（此时 audio.paused === true）
      for (const fn of Array.from(listeners.get('pointerdown') ?? [])) fn();
      mod.primeV31AudioFromUserGesture();
      expect(audio.src).toContain('/av_lessons/v31_unseen/audio/test.wav');
      expect(audio.muted).toBe(false);
    } finally {
      mod.resetV31AudioForTests();
      (globalThis as unknown as { Audio: unknown }).Audio = origAudio;
      (globalThis as unknown as { window: unknown }).window = origWin;
    }
  });
});
