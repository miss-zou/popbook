import { describe, expect, it } from 'vitest';
import { POPBOOK_LIBRARY } from '../data/bsdb_library';
import { SolutionStep } from './schema';
import { solveGridFold, solveSolidSlice } from './solvers';
import { buildSolutionScript } from './solutionScript';
import {
  createStepPacingController,
  planStepPlayback,
  resolveCumulativeStepSideEffects,
  resolveInitialStepProgress,
  StepRunState,
  VOICE_POST_AUDIO_KEY_MOMENT_PAUSE_MS,
  VOICE_POST_AUDIO_PAUSE_MS,
  VOICE_POST_MOVE_AFTER_AUDIO_PAUSE_MS,
} from './useSolutionPlayer';

describe('useSolutionPlayer state machine helpers — 暂停续播、重播与跳步边界验证', () => {
  const sampleFoldingStep: SolutionStep = {
    id: 'step_fold_full',
    label: '⑤ 折合 180°',
    text: '继续折到 180°，完全合上。',
    camera: 'top_ortho',
    from: 0,
    to: 1,
    moveMs: 1600,
    holdMs: 3000,
    keyMoment: true,
  };

  it('resuming after pause in holding phase never snaps back to step.from and preserves remaining hold ratio', () => {
    const pausedInHolding: StepRunState = {
      stepKey: 'demo#4',
      entered: true,
      stage: 'holding',
      heldRatio: 0.6, // already held 60% of 3000ms (= 1800ms) before user paused
      initialSpan: 1,
      manualScrubbed: false,
    };

    const plan = planStepPlayback({
      step: sampleFoldingStep,
      stepKey: 'demo#4',
      currentProgress: 1,
      speed: 1,
      prevRun: pausedInHolding,
    });

    expect(plan.isResume).toBe(true);
    expect(plan.initialStage).toBe('holding');
    expect(plan.effectiveMoveMs).toBe(0);
    expect(plan.snapProgressTo).toBeUndefined(); // stays at 1, NEVER snaps back to step.from = 0!
    expect(plan.remainingHoldMs).toBeCloseTo(1200, 0); // only remaining 40% of 3000ms
    expect(plan.shouldTriggerArrivalPulseOnStart).toBe(false);
  });

  it('resuming after pause halfway through moving tween continues from actual progress with proportional time', () => {
    const pausedMidMove: StepRunState = {
      stepKey: 'demo#4',
      entered: true,
      stage: 'moving',
      heldRatio: 0,
      initialSpan: 1, // originally 0 -> 1
      manualScrubbed: false,
    };

    const plan = planStepPlayback({
      step: sampleFoldingStep,
      stepKey: 'demo#4',
      currentProgress: 0.4, // paused at 40%
      speed: 1,
      prevRun: pausedMidMove,
    });

    expect(plan.isResume).toBe(true);
    expect(plan.initialStage).toBe('moving');
    expect(plan.startFrom).toBeCloseTo(0.4, 5); // continues from 0.4, NEVER snaps back to 0!
    expect(plan.targetTo).toBe(1);
    expect(plan.snapProgressTo).toBeUndefined();
    expect(plan.effectiveMoveMs).toBeCloseTo(960, 0); // 60% remaining of 1600ms = 960ms
    expect(plan.remainingHoldMs).toBe(3000);
  });

  it('replay / initial progress uses first.from ?? first.to (P22 from=1, to=0 resets to 1, not hardcoded 0)', () => {
    const syntheticUnfoldFirst: SolutionStep = {
      id: 'p22_1',
      label: '① 展开',
      text: '把对折剪孔的蓝纸展开。',
      from: 1,
      to: 0,
      moveMs: 1600,
      holdMs: 2800,
    };
    expect(resolveInitialStepProgress(syntheticUnfoldFirst)).toBe(1);

    const p22Item = POPBOOK_LIBRARY.find((i) => i.id === 'bsdb_3b_p22_fold_cut')!;
    const p22Script = buildSolutionScript(p22Item, {
      gridParams: p22Item.gridFold!,
      gridSolution: solveGridFold(p22Item.gridFold!),
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
    });
    expect(resolveInitialStepProgress(p22Script.steps[0])).toBe(1);
  });

  it('resolveCumulativeStepSideEffects restores slicePatch and camera when jumping across steps', () => {
    const sliceItem = POPBOOK_LIBRARY.find((i) => i.id === 'bsdb_4a_p79_solid_slice')!;
    const sliceScript = buildSolutionScript(sliceItem, {
      gridParams: null,
      gridSolution: null,
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: sliceItem.solidSlice!,
      sliceSolution: solveSolidSlice(sliceItem.solidSlice!),
    });

    // Step 1 ("拉开看切口" of 0° horizontal cut) omits slicePatch, inheriting Step 0's 0° horizontal patch
    const fxStep1 = resolveCumulativeStepSideEffects(sliceScript.steps, 1);
    expect(fxStep1.camera).toBe('iso_45');
    expect(fxStep1.slicePatch?.tiltAngleDeg).toBe(0);
    expect(fxStep1.slicePatch?.slicePreset).toBe('horizontal');

    // Step 3 ("拉开看切口" of 90° vertical cut) inherits Step 2's 90° vertical patch
    const fxStep3 = resolveCumulativeStepSideEffects(sliceScript.steps, 3);
    expect(fxStep3.slicePatch?.tiltAngleDeg).toBe(90);
    expect(fxStep3.slicePatch?.slicePreset).toBe('vertical_axis');

    // Step 5 ("拉开看切口" of 35° oblique cut) inherits Step 4's 35° oblique patch
    const fxStep5 = resolveCumulativeStepSideEffects(sliceScript.steps, 5);
    expect(fxStep5.slicePatch?.tiltAngleDeg).toBe(35);
    expect(fxStep5.slicePatch?.slicePreset).toBe('oblique');
  });

  it('开启语音且 3D 位移动画已完成时，调用 notifyAudioEnded 后在 <= 550ms 内立即推进下一步（绝不干等 2 秒字数估算时长）', () => {
    const emptyPrev: StepRunState = {
      stepKey: '',
      entered: false,
      stage: 'holding',
      heldRatio: 0,
      initialSpan: 1,
      manualScrubbed: false,
    };

    // 1. 普通步（keyMoment = false，字数估算 holdMs 高达 10600ms）
    const normalLongHoldStep: SolutionStep = {
      id: 'meet_step',
      label: '② 逐分靠近',
      text: '两人同时相向出发，每过 1 分钟一共走近 120 米。',
      from: 0,
      to: 0.5,
      moveMs: 1200,
      holdMs: 10600,
      keyMoment: false,
    };
    const normalPlan = planStepPlayback({
      step: normalLongHoldStep,
      stepKey: 'meet#1',
      currentProgress: 0,
      speed: 1,
      prevRun: emptyPrev,
    });
    const normalPacing = createStepPacingController({
      plan: normalPlan,
      keyMoment: false,
      voiceActive: true,
      startTs: 0,
    });

    // t = 1200ms：3D 位移动画完成，进入 holding 阶段等待真实语音结束
    expect(normalPacing.tick(1200).enteredHoldingJustNow).toBe(true);
    expect(normalPacing.tick(4000).shouldAdvance).toBe(false);

    // t = 5000ms：收到真实语音结束信号 notifyAudioEnded（距 holdMs 10600ms 还剩 6800ms！）
    normalPacing.notifyAudioEnded(5000);
    expect(normalPacing.tick(5290).shouldAdvance).toBe(false);
    // 仅留 300ms（<= 550ms）自然停顿即刻切入下一步，绝不傻等剩余几秒！
    expect(normalPacing.tick(5000 + VOICE_POST_AUDIO_PAUSE_MS).shouldAdvance).toBe(true);
    expect(VOICE_POST_AUDIO_PAUSE_MS).toBeLessThanOrEqual(550);

    // 2. 关键步（keyMoment = true，字数估算 holdMs 高达 11900ms）
    const keyMomentStep: SolutionStep = {
      ...normalLongHoldStep,
      id: 'key_step',
      holdMs: 11900,
      keyMoment: true,
    };
    const keyPlan = planStepPlayback({
      step: keyMomentStep,
      stepKey: 'meet#2',
      currentProgress: 0.5,
      speed: 1,
      prevRun: emptyPrev,
    });
    const keyPacing = createStepPacingController({
      plan: keyPlan,
      keyMoment: true,
      voiceActive: true,
      startTs: 0,
    });
    expect(keyPacing.tick(1200).enteredHoldingJustNow).toBe(true);
    keyPacing.notifyAudioEnded(6000);
    expect(keyPacing.tick(6480).shouldAdvance).toBe(false);
    // 关键步在 notifyAudioEnded 后 500ms（<= 550ms）即刻推进，绝不干等 2 秒！
    expect(keyPacing.tick(6000 + VOICE_POST_AUDIO_KEY_MOMENT_PAUSE_MS).shouldAdvance).toBe(true);
    expect(VOICE_POST_AUDIO_KEY_MOMENT_PAUSE_MS).toBeLessThanOrEqual(550);
  });

  it('当收到 notifyAudioEnded 时 3D 位移动画还在跑，等位移动画跑完后再留 300ms 即刻进入下一步', () => {
    const emptyPrev: StepRunState = {
      stepKey: '',
      entered: false,
      stage: 'holding',
      heldRatio: 0,
      initialSpan: 1,
      manualScrubbed: false,
    };
    const moveLongerThanSpeechStep: SolutionStep = {
      id: 'roll_step',
      label: '① 翻滚',
      text: '向右翻滚一步。',
      from: 0,
      to: 1,
      moveMs: 1600,
      holdMs: 6500,
      keyMoment: true,
    };
    const plan = planStepPlayback({
      step: moveLongerThanSpeechStep,
      stepKey: 'roll#0',
      currentProgress: 0,
      speed: 1,
      prevRun: emptyPrev,
    });
    const pacing = createStepPacingController({
      plan,
      keyMoment: true,
      voiceActive: true,
      startTs: 0,
    });

    // t = 900ms：语音提前读完，但 3D 位移动画（1600ms）尚未结束 -> 继续跑完动画
    expect(pacing.tick(900).stage).toBe('moving');
    pacing.notifyAudioEnded(900);
    expect(pacing.tick(1400).shouldAdvance).toBe(false);

    // t = 1600ms：位移动画跑完进入 holding，再留 300ms 即在 t = 1900ms 推进下一步
    expect(pacing.tick(1600).enteredHoldingJustNow).toBe(true);
    expect(pacing.tick(1850).shouldAdvance).toBe(false);
    expect(pacing.tick(1600 + VOICE_POST_MOVE_AFTER_AUDIO_PAUSE_MS).shouldAdvance).toBe(true);
  });
});
