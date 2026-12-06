import { describe, expect, it, vi } from 'vitest';
import {
  buildPopbookSyncMessage,
  clampSandboxHeight,
  createSandboxBridgeController,
  SANDBOX_IFRAME_POLICY,
  SANDBOX_MAX_HEIGHT,
  SANDBOX_MIN_HEIGHT,
} from './InteractiveSandboxStage';
import {
  buildZeroApiSandboxProblemItem,
  matchZeroApiSandboxWidget,
  normalizeMultimodalSpec,
  pickOptimalStageKind,
  resolveMultimodalSpecForProblem,
} from '../../core/multimodalSpecAdapter';
import {
  HOME_CUBE_FOLD_EXAMPLE_ITEM,
  HOME_FRACTION_EXAMPLE_ITEM,
} from '../../components/PopbookHomeView';
import { DEFAULT_TEXT_PROBLEM_CAPSULES } from '../../components/TextProblemInput';
import { POPBOOK_LIBRARY } from '../../data/bsdb_library';

describe('InteractiveSandboxStage & PopbookSandboxBridge v1', () => {
  it('enforces strict sandbox="allow-scripts" security policy with ZERO allow-same-origin', () => {
    expect(SANDBOX_IFRAME_POLICY).toBe('allow-scripts');
    expect(SANDBOX_IFRAME_POLICY).not.toContain('allow-same-origin');
    expect(SANDBOX_IFRAME_POLICY).not.toContain('allow-top-navigation');
    expect(SANDBOX_IFRAME_POLICY).not.toContain('allow-popups');
  });

  it('clamps POPBOOK_HEIGHT safely within [240, 540]', () => {
    expect(clampSandboxHeight(120)).toBe(SANDBOX_MIN_HEIGHT);
    expect(clampSandboxHeight(240)).toBe(240);
    expect(clampSandboxHeight(365.2)).toBe(366);
    expect(clampSandboxHeight(540)).toBe(540);
    expect(clampSandboxHeight(980)).toBe(SANDBOX_MAX_HEIGHT);
    expect(clampSandboxHeight(NaN, 380)).toBe(380);
    expect(clampSandboxHeight(-50, 380)).toBe(380);
  });

  it('validates event.source and handles READY, SYNC, HEIGHT, VISUAL_DONE (nonce-gated), and INTERACTED', () => {
    const iframeWin = { postMessage: vi.fn() };
    const spoofedWin = { postMessage: vi.fn() };

    let state = {
      activeStep: 1,
      stepRunNonce: 3,
      isPlaying: true,
      quizSolved: false,
    };

    const onReady = vi.fn();
    const onHeightChange = vi.fn();
    const onStepVisualDone = vi.fn();
    const onUserInteracted = vi.fn();

    const bridge = createSandboxBridgeController({
      getTargetWindow: () => iframeWin,
      getState: () => state,
      onReady,
      onHeightChange,
      onStepVisualDone,
      onUserInteracted,
    });

    // Reject messages from any window other than iframeRef.current.contentWindow
    expect(
      bridge.handleMessageEvent({
        source: spoofedWin as unknown as MessageEventSource,
        data: { type: 'POPBOOK_READY' },
      })
    ).toBe(false);
    expect(onReady).not.toHaveBeenCalled();
    expect(iframeWin.postMessage).not.toHaveBeenCalled();

    // POPBOOK_READY marks ready & immediately sends POPBOOK_SYNC
    expect(
      bridge.handleMessageEvent({
        source: iframeWin as unknown as MessageEventSource,
        data: { type: 'POPBOOK_READY' },
      })
    ).toBe(true);
    expect(bridge.isReady()).toBe(true);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(iframeWin.postMessage).toHaveBeenLastCalledWith(
      buildPopbookSyncMessage({
        step: 1,
        stepRunNonce: 3,
        isPlaying: true,
        quizSolved: false,
      }),
      '*'
    );

    // POPBOOK_HEIGHT clamps to [240, 540]
    bridge.handleMessageEvent({
      source: iframeWin as unknown as MessageEventSource,
      data: { type: 'POPBOOK_HEIGHT', height: 612 },
    });
    expect(onHeightChange).toHaveBeenLastCalledWith(540);

    bridge.handleMessageEvent({
      source: iframeWin as unknown as MessageEventSource,
      data: { type: 'POPBOOK_HEIGHT', height: 150 },
    });
    expect(onHeightChange).toHaveBeenLastCalledWith(240);

    // Stale POPBOOK_VISUAL_DONE from old step or nonce must be rejected!
    expect(
      bridge.handleMessageEvent({
        source: iframeWin as unknown as MessageEventSource,
        data: { type: 'POPBOOK_VISUAL_DONE', step: 0, stepRunNonce: 3 },
      })
    ).toBe(false);
    expect(
      bridge.handleMessageEvent({
        source: iframeWin as unknown as MessageEventSource,
        data: { type: 'POPBOOK_VISUAL_DONE', step: 1, stepRunNonce: 2 },
      })
    ).toBe(false);
    expect(onStepVisualDone).not.toHaveBeenCalled();

    // Matching POPBOOK_VISUAL_DONE triggers once and deduplicates repeats
    expect(
      bridge.handleMessageEvent({
        source: iframeWin as unknown as MessageEventSource,
        data: { type: 'POPBOOK_VISUAL_DONE', step: 1, stepRunNonce: 3 },
      })
    ).toBe(true);
    bridge.handleMessageEvent({
      source: iframeWin as unknown as MessageEventSource,
      data: { type: 'POPBOOK_VISUAL_DONE', step: 1, stepRunNonce: 3 },
    });
    expect(onStepVisualDone).toHaveBeenCalledTimes(1);
    expect(bridge.hasReportedDoneCurrentStep()).toBe(true);

    // POPBOOK_INTERACTED pauses auto-play cleanly
    expect(
      bridge.handleMessageEvent({
        source: iframeWin as unknown as MessageEventSource,
        data: { type: 'POPBOOK_INTERACTED' },
      })
    ).toBe(true);
    expect(onUserInteracted).toHaveBeenCalledTimes(1);
    expect(bridge.hasInteractedCurrentStep()).toBe(true);

    // Step change syncs fresh POPBOOK_SYNC message
    state = { activeStep: 2, stepRunNonce: 4, isPlaying: true, quizSolved: false };
    bridge.resetStepTracking();
    bridge.syncIfReady();
    expect(iframeWin.postMessage).toHaveBeenLastCalledWith(
      {
        type: 'POPBOOK_SYNC',
        step: 2,
        stepRunNonce: 4,
        isPlaying: true,
        quizSolved: false,
      },
      '*'
    );
  });

  it('matchZeroApiSandboxWidget precisely matches the 4 benchmark widgets with zero false positives', () => {
    const ringStem =
      '游乐场套圈游戏中，小亮套中了两个不同的动物，总得分是52分。场地上的动物得分分别为：小鹿11分、小熊13分、小兔16分、小狗20分、白鹅29分、小猴32分、小猫36分、小羊41分。请找出所有满足两个得分相加等于52的组合，并写出两组。';
    expect(matchZeroApiSandboxWidget(ringStem)?.widgetUrl).toBe(
      '/interactive_widgets/ring_toss_52.html'
    );

    expect(
      matchZeroApiSandboxWidget('鸡兔同笼，共有 8 个头、26 条腿，鸡和兔各有多少只？')?.widgetUrl
    ).toBe('/interactive_widgets/chicken_rabbit.html');
    expect(matchZeroApiSandboxWidget('鸡兔同笼：8头26足')?.widgetUrl).toBe(
      '/interactive_widgets/chicken_rabbit.html'
    );

    expect(matchZeroApiSandboxWidget(HOME_FRACTION_EXAMPLE_ITEM.stemText)?.widgetUrl).toBe(
      '/interactive_widgets/fraction_lab.html'
    );
    expect(matchZeroApiSandboxWidget(HOME_CUBE_FOLD_EXAMPLE_ITEM.stemText)?.widgetUrl).toBe(
      '/interactive_widgets/cube_fold_3d.html'
    );

    // Zero false positives on arbitrary other problems
    const nonMatchingStems = [
      '鸡兔同笼，一共有10个头、28条腿，鸡和兔各有多少只？',
      '鸡兔同笼，共有35个头、94条足',
      '套圈游戏：小狗26分、小猫24分、小鸭18分，共得50分',
      '一桶水用去2/5还剩18升，原来有多少升？',
      '把一根绳子平均分成4份，剪去其中的3份，还剩几分之几？',
      '凑十法：9 + 6 等于几？',
      '松鼠有2只，小鸡有8只，小鸡的只数是松鼠的几倍？',
      '把一个长方体切一刀，截面是什么形状？',
    ];
    for (const stem of nonMatchingStems) {
      expect(matchZeroApiSandboxWidget(stem)).toBeNull();
    }
  });

  it('preserves interactive_sandbox payload (widgetUrl & Phase-2 htmlCode) through normalizeMultimodalSpec', () => {
    const fallback = resolveMultimodalSpecForProblem(POPBOOK_LIBRARY[0]);
    const specWithHtml = normalizeMultimodalSpec(
      {
        render_mode: 'planar_25d',
        subtype: 'interactive_sandbox',
        title: 'AI 实时生成互动实验',
        stem: '测试 HTML 沙箱',
        answer: '42',
        payload: {
          html_code: '<!doctype html><html><body><h1>Hi</h1></body></html>',
          interactive_hint: '点击按钮试试看',
        },
      },
      fallback
    );
    expect(specWithHtml.render_mode).toBe('planar_25d');
    expect(specWithHtml.subtype).toBe('interactive_sandbox');
    expect(specWithHtml.payload.htmlCode).toContain('<h1>Hi</h1>');
    expect(specWithHtml.payload.interactiveHint).toBe('点击按钮试试看');
  });

  it('verifies HOME_CUBE_FOLD_EXAMPLE_ITEM, HOME_FRACTION_EXAMPLE_ITEM, and 8-animal capsule contracts', () => {
    // Card 1: Cube Fold 3D Sandbox
    expect(pickOptimalStageKind(HOME_CUBE_FOLD_EXAMPLE_ITEM)).toBe('multimodal');
    const cubeSpec = resolveMultimodalSpecForProblem(HOME_CUBE_FOLD_EXAMPLE_ITEM);
    expect(cubeSpec.render_mode).toBe('planar_25d');
    expect(cubeSpec.subtype).toBe('interactive_sandbox');
    expect(cubeSpec.payload.widgetUrl).toBe('/interactive_widgets/cube_fold_3d.html');
    expect(cubeSpec.quiz.correct_index).toBe(2);

    // Card 2: Fraction Lab Sandbox (zero 1/4 spoiler in stem/clues!)
    expect(pickOptimalStageKind(HOME_FRACTION_EXAMPLE_ITEM)).toBe('multimodal');
    expect(HOME_FRACTION_EXAMPLE_ITEM.stemText).not.toContain('1/4');
    const fracSpec = resolveMultimodalSpecForProblem(HOME_FRACTION_EXAMPLE_ITEM);
    expect(fracSpec.render_mode).toBe('planar_25d');
    expect(fracSpec.subtype).toBe('interactive_sandbox');
    expect(fracSpec.payload.widgetUrl).toBe('/interactive_widgets/fraction_lab.html');
    expect(fracSpec.stem).not.toContain('1/4');

    // TextProblemInput V3.1 default capsules + 8-animal Ring Toss solver contract + Chicken-Rabbit capsule
    expect(DEFAULT_TEXT_PROBLEM_CAPSULES.map((c) => c.id)).toEqual([
      'trees_both_ends',
      'meet_motion_240',
      'surplus_apples',
      'chicken_rabbit_8_26',
    ]);

    const ringStem =
      '游乐场套圈游戏中，小亮套中了两个不同的动物，总得分是52分。场地上的动物得分分别为：小鹿11分、小熊13分、小兔16分、小狗20分、白鹅29分、小猴32分、小猫36分、小羊41分。请找出所有满足两个得分相加等于52的组合，并写出两组。';
    const ringItem = buildZeroApiSandboxProblemItem(ringStem);
    expect(ringItem).not.toBeNull();
    expect(ringItem!.fullAnswerText).toContain('11');
    expect(ringItem!.fullAnswerText).toContain('41');
    expect(ringItem!.fullAnswerText).toContain('16');
    expect(ringItem!.fullAnswerText).toContain('36');
    expect(ringItem!.fullAnswerText).toContain('20');
    expect(ringItem!.fullAnswerText).toContain('32');

    const crCapsule = DEFAULT_TEXT_PROBLEM_CAPSULES.find((c) => c.id === 'chicken_rabbit_8_26');
    expect(crCapsule).toBeDefined();
    const crItem = buildZeroApiSandboxProblemItem(crCapsule!.fillText);
    expect(crItem).not.toBeNull();
    expect(crItem!.followUpQuiz.correctIndex).toBe(0);
    expect(crItem!.followUpQuiz.prompt).toContain('10 条腿');
    expect(crItem!.fullAnswerText).toContain('5');
    expect(crItem!.fullAnswerText).toContain('3');
    const crSpec = resolveMultimodalSpecForProblem(crItem!);
    expect(crSpec.choreography?.version).toBe('2.0');
    expect(crSpec.choreography?.beats).toHaveLength(11);
  });
});
