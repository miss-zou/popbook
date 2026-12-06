import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BtpV31Bundle } from '../core/btp/btpTypes';
import { ttsClient } from '../core/ttsClient';

const hookHarness = vi.hoisted(() => ({
  slots: [] as unknown[], index: 0, effectDeps: [] as unknown[][],
  effects: [] as Array<() => void | (() => void)>, cleanups: [] as Array<() => void>, effectIndex: 0,
}));
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual,
    useState: (initial: unknown) => {
      const index = hookHarness.index++;
      if (!(index in hookHarness.slots)) hookHarness.slots[index] = initial;
      return [hookHarness.slots[index], (value: unknown) => {
        hookHarness.slots[index] = typeof value === 'function'
          ? (value as (previous: unknown) => unknown)(hookHarness.slots[index]) : value;
      }];
    },
    useEffect: (effect: () => void, deps: unknown[]) => {
      const index = hookHarness.effectIndex++;
      if (!hookHarness.effectDeps[index] || deps.some((v, i) => v !== hookHarness.effectDeps[index][i])) {
        hookHarness.effectDeps[index] = deps;
        hookHarness.effects.push(effect);
      }
    },
  };
});
import { MultimodalLessonSpec } from '../core/multimodalSpecAdapter';
import { readSavedTtsVoice, SpeakOptions } from '../core/ttsClient';
import {
  AUTO_ADVANCE_MUTED_PAUSE_MS,
  AUTO_ADVANCE_VOICED_PAUSE_MS,
  buildStepSpeechText,
  createMultimodalAutoPlayController,
  DEFAULT_MULTIMODAL_TTS_VOICE,
  DEFAULT_VISUAL_SETTLE_MS,
  MultimodalTtsAdapter,
  resolveMiniTeacherStatus,
  UniversalMultimodalStage,
  V31VerifiedStepsCard,
} from './UniversalMultimodalStage';

const SAMPLE_SPEC: MultimodalLessonSpec = {
  render_mode: 'whiteboard_tutor',
  subtype: 'vertical_calc',
  title: '凑十法算 8 + 5',
  stem: '草地上有 8 只白兔，又跑来 5 只灰兔，一共有几只小兔？',
  answer: '13',
  formula_summary: '8 + 5 = 13',
  thinking_guide: {
    step1_understand: '原来有 8 只白兔，又来了 5 只灰兔，问一共有几只。',
    step2_breakthrough: '把 5 分成 2 和 3，先用 8 和 2 凑成 10，再加剩下的 3。',
    step3_derivation: ['8 加 2 等于 10', '10 加 3 等于 13'],
    step4_takeaway: '看大数，分小数，凑成十，加剩数！',
    key_clues: ['8 只白兔', '5 只灰兔', '一共'],
  },
  payload: {},
  quiz: {
    prompt: '计算 8 + 5 时，把 5 拆成哪两个数最方便凑十？',
    options: ['1 和 4', '2 和 3', '0 和 5'],
    correct_index: 1,
    feedback_correct: '答对啦！',
    feedback_retry: '再想想 8 和几能凑成 10 哦。',
  },
};

function createMockTts() {
  const speakCalls: Array<{ text: string; options?: SpeakOptions }> = [];
  const prefetchCalls: string[] = [];
  let stopCount = 0;

  const adapter: MultimodalTtsAdapter = {
    speak: (text, options) => {
      speakCalls.push({ text, options });
    },
    stop: () => {
      stopCount += 1;
    },
    prefetch: async (text) => {
      prefetchCalls.push(text);
    },
  };

  return {
    adapter,
    speakCalls,
    prefetchCalls,
    getStopCount: () => stopCount,
    triggerLatestStart: (durationMs: number | null = 2400) => {
      const latest = speakCalls[speakCalls.length - 1];
      latest?.options?.onStart?.({ durationMs, source: 'neural' });
    },
    triggerLatestEnd: () => {
      const latest = speakCalls[speakCalls.length - 1];
      latest?.options?.onEnd?.();
    },
  };
}

const V31_BUNDLE = {
  schemaVersion: 'btp.v3.1',
  problemSpec: { statementText: SAMPLE_SPEC.stem },
  verifiedSolution: {
    finalAnswer: { displayText: '13 只' },
    steps: [{ explanation: '先凑十', expression: '8+5=13', result: 13 }],
    stage0Warmup: { knownConditions: ['8 只白兔', '5 只灰兔'],
      coreQuestion: '共有几只？', unitReminder: '单位：只' },
    invariants: ['8+5=13'],
  },
  sceneArtifact: { sceneTree: { interactionGates: [{ prompt: '选答案',
    options: ['12', '13'], correctOptionIndex: 1 }] } },
} as unknown as BtpV31Bundle;

function renderV31() {
  hookHarness.index = 0;
  hookHarness.effectIndex = 0;
  const outer = UniversalMultimodalStage({ spec: SAMPLE_SPEC, voiceEnabled: true }) as ReactElement<Record<string, unknown>>;
  return (outer.type as (props: unknown) => ReactElement<Record<string, unknown>>)(outer.props);
}

function flushEffects() {
  for (const effect of hookHarness.effects.splice(0)) {
    const cleanup = effect();
    if (cleanup) hookHarness.cleanups.push(cleanup);
  }
}

async function flushRequests() {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

describe('V3.1 single-clock auto director routing', () => {
  it('hides answer by default and filters internal uncertain steps on expansion', () => {
    hookHarness.slots = [];
    hookHarness.index = 0;
    const sol = { ...V31_BUNDLE.verifiedSolution, steps: [
      { explanation: '独立双路结果 uncertain', expression: '', result: '' },
      { explanation: '先凑十', expression: '8+5', result: 13 },
    ] } as BtpV31Bundle['verifiedSolution'];
    const props = { spec: SAMPLE_SPEC, warmup: sol.stage0Warmup, solution: sol, onRetry: vi.fn() };
    const closed = renderToStaticMarkup(V31VerifiedStepsCard(props) as ReactElement);
    expect(closed).toContain('展开分步推演与参考答案');
    expect(closed).not.toContain('13 只');
    hookHarness.index = 0;
    hookHarness.slots[0] = true;
    const opened = renderToStaticMarkup(V31VerifiedStepsCard(props) as ReactElement);
    expect(opened).toContain('先凑十');
    expect(opened).toContain('13 只');
    expect(opened).not.toContain('独立双路结果');
    expect(opened).not.toContain('uncertain');
  });
  beforeEach(() => {
    vi.stubEnv('VITE_BIVVIA_PIPELINE', 'v31');
    hookHarness.slots = [];
    hookHarness.effectDeps = [];
    hookHarness.effects = [];
    hookHarness.cleanups = [];
    vi.spyOn(ttsClient, 'stop').mockImplementation(() => {});
    vi.spyOn(ttsClient, 'speak').mockImplementation(() => {});
  });
  afterEach(() => {
    for (const cleanup of hookHarness.cleanups.splice(0)) cleanup();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('uses a cache hit to mount only the V3.1 stage without legacy TTS', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () =>
      ({ status: 'ok', bundle: V31_BUNDLE, cacheKey: 'cached', audioUrl: '/audio.wav' }) });
    vi.stubGlobal('fetch', fetchMock);
    expect(renderV31().props['data-testid']).toBe('v31-stage0-loading-card');
    flushEffects();
    await flushRequests();
    const ready = renderV31();
    expect(ready.props.pipelineOverride).toBe('v31');
    expect(ready.props.btpBundle).toBe(V31_BUNDLE);
    expect(ready.props.cacheKey).toBe('cached');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(ttsClient.speak).not.toHaveBeenCalled();
  });

  it('starts stage0 and generation together, then switches from the loading card', async () => {
    let finishGenerate!: (value: unknown) => void;
    const generate = new Promise((resolve) => { finishGenerate = resolve; });
    const fetchMock = vi.fn((url: string) => {
      if (url.includes('/get?')) return Promise.resolve({ ok: true, json: async () => ({ status: 'miss' }) });
      if (url.endsWith('/stage0')) return Promise.resolve({ ok: true, json: async () =>
        ({ status: 'stage0_ready', stage0Warmup: V31_BUNDLE.verifiedSolution.stage0Warmup }) });
      return generate;
    });
    vi.stubGlobal('fetch', fetchMock);
    renderV31(); flushEffects(); await flushRequests();
    const card = renderV31();
    expect(card.props['data-testid']).toBe('v31-stage0-loading-card');
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/stage0'))).toBe(true);
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('/generate'))).toBe(true);
    finishGenerate({ ok: true, json: async () => ({ status: 'ok', bundle: V31_BUNDLE }) });
    await flushRequests();
    expect(renderV31().props.btpBundle).toBe(V31_BUNDLE);
    expect(ttsClient.speak).not.toHaveBeenCalled();
  });

  it('aborts generation and shows only V3.1 verified steps when stage0 is uncertain', async () => {
    let generateSignal: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn((url: string, options?: RequestInit) => {
      if (url.includes('/get?')) return Promise.resolve({ ok: true, json: async () => ({ status: 'miss' }) });
      if (url.endsWith('/stage0')) return Promise.resolve({ ok: true, json: async () =>
        ({ status: 'uncertain_fallback' }) });
      generateSignal = options?.signal ?? undefined;
      return new Promise(() => {});
    }));
    renderV31(); flushEffects(); await flushRequests();
    const fallback = renderV31();
    const card = (fallback.type as (props: unknown) => ReactElement<Record<string, unknown>>)(fallback.props);
    expect(card.props['data-testid']).toBe('v31-verified-steps-card');
    expect(card.type).toBe('section');
    expect(generateSignal?.aborted).toBe(true);
    expect(ttsClient.speak).not.toHaveBeenCalled();
  });
});

describe('UniversalMultimodalStage conversational teacher speech & default voice', () => {
  it('uses warm natural elementary teacher lead-ins across all 4 steps', () => {
    const s0 = buildStepSpeechText(SAMPLE_SPEC, 0, false);
    const s1 = buildStepSpeechText(SAMPLE_SPEC, 1, false);
    const s2 = buildStepSpeechText(SAMPLE_SPEC, 2, false);
    const s3Quiz = buildStepSpeechText(SAMPLE_SPEC, 3, false);
    const s3Solved = buildStepSpeechText(SAMPLE_SPEC, 3, true);

    expect(s0).toBe(
      `我们先来看看这道题。${SAMPLE_SPEC.thinking_guide.step1_understand}`
    );
    expect(s1).toBe(
      `这道题的关键思路是，${SAMPLE_SPEC.thinking_guide.step2_breakthrough}`
    );
    expect(s2).toBe(
      `我们一步一步来算。${SAMPLE_SPEC.thinking_guide.step3_derivation.join('。')}`
    );
    expect(s3Quiz).toBe(`现在老师考考你，${SAMPLE_SPEC.quiz.prompt}`);
    expect(s3Solved).toBe(
      `真棒！记住这个小口诀，${SAMPLE_SPEC.thinking_guide.step4_takeaway}`
    );

    for (const spoken of [s0, s1, s2, s3Quiz, s3Solved]) {
      expect(spoken).not.toMatch(
        /第一步，读懂题意|第二步，破题思路|第三步，分步推演|第四步，老师考考你|总结口诀：/
      );
    }
  });

  it('defaults ttsVoice to xiaohe matching readSavedTtsVoice()', () => {
    expect(DEFAULT_MULTIMODAL_TTS_VOICE).toBe('xiaohe');
    expect(DEFAULT_MULTIMODAL_TTS_VOICE).toBe(readSavedTtsVoice());
  });
});

describe('UniversalMultimodalStage hands-free continuous auto-play state machine', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('strictly double-locks audioEnded + visualDone to auto-advance Step 0 -> 1 -> 2 -> 3 and stops at Step 3', () => {
    const mockTts = createMockTts();
    const ctrl = createMultimodalAutoPlayController({
      spec: SAMPLE_SPEC,
      voiceEnabled: true,
      ttsVoice: 'xiaohe',
      tts: mockTts.adapter,
    });

    ctrl.start();
    expect(ctrl.getSnapshot().activeStep).toBe(0);
    expect(ctrl.getSnapshot().isPlaying).toBe(true);
    expect(mockTts.speakCalls).toHaveLength(1);
    expect(mockTts.speakCalls[0].text).toContain('我们先来看看这道题');
    expect(mockTts.prefetchCalls[0]).toContain('这道题的关键思路是');

    // Step 0: audio ends FIRST, but chalk handwriting isn't done yet -> MUST NOT advance!
    mockTts.triggerLatestStart(2000);
    mockTts.triggerLatestEnd();
    vi.advanceTimersByTime(3000);
    expect(ctrl.getSnapshot().activeStep).toBe(0);
    expect(ctrl.getSnapshot().isAdvancingSoon).toBe(false);

    // Now visualDone completes -> enters 850ms natural breath interval
    ctrl.notifyVisualDone();
    expect(ctrl.getSnapshot().isAdvancingSoon).toBe(true);
    expect(
      resolveMiniTeacherStatus({
        activeStep: 0,
        isPlaying: true,
        isAdvancingSoon: true,
        voiceEnabled: true,
        ttsStatus: 'idle',
        audioEnded: true,
      })
    ).toBe('即将进入下一步…');

    vi.advanceTimersByTime(AUTO_ADVANCE_VOICED_PAUSE_MS - 10);
    expect(ctrl.getSnapshot().activeStep).toBe(0);
    vi.advanceTimersByTime(10);
    expect(ctrl.getSnapshot().activeStep).toBe(1);
    expect(mockTts.speakCalls).toHaveLength(2);
    expect(mockTts.speakCalls[1].text).toContain('这道题的关键思路是');

    // Step 1: visualDone completes FIRST, audio still playing -> MUST NOT advance!
    ctrl.notifyVisualDone();
    vi.advanceTimersByTime(3000);
    expect(ctrl.getSnapshot().activeStep).toBe(1);
    expect(ctrl.getSnapshot().isAdvancingSoon).toBe(false);

    // Audio finishes -> waits 850ms -> advances to Step 2
    mockTts.triggerLatestEnd();
    expect(ctrl.getSnapshot().isAdvancingSoon).toBe(true);
    vi.advanceTimersByTime(AUTO_ADVANCE_VOICED_PAUSE_MS);
    expect(ctrl.getSnapshot().activeStep).toBe(2);
    expect(mockTts.speakCalls).toHaveLength(3);
    expect(mockTts.speakCalls[2].text).toContain('我们一步一步来算');

    // Step 2: both audio & visual done -> waits 850ms -> advances to Step 3 (④ 巩固)
    ctrl.notifyVisualDone();
    mockTts.triggerLatestEnd();
    vi.advanceTimersByTime(AUTO_ADVANCE_VOICED_PAUSE_MS);
    expect(ctrl.getSnapshot().activeStep).toBe(3);
    expect(mockTts.speakCalls).toHaveLength(4);
    expect(mockTts.speakCalls[3].text).toContain('现在老师考考你');

    // Step 3 (④ 巩固 · 考考你): MUST stay stopped here waiting for the child!
    mockTts.triggerLatestEnd();
    ctrl.notifyVisualDone();
    vi.advanceTimersByTime(10000);
    expect(ctrl.getSnapshot().activeStep).toBe(3);
    expect(ctrl.getSnapshot().isAdvancingSoon).toBe(false);

    // Clicking "↺ 从头再看" (togglePlayPause at Step 3) restarts cleanly from Step 0
    ctrl.togglePlayPause();
    expect(ctrl.getSnapshot().activeStep).toBe(0);
    expect(ctrl.getSnapshot().isPlaying).toBe(true);
    expect(mockTts.speakCalls).toHaveLength(5);
    expect(mockTts.speakCalls[4].text).toContain('我们先来看看这道题');

    ctrl.dispose();
  });

  it('pausing immediately stops TTS & freezes auto-advance, and resuming replays current step & finishes auto-play', () => {
    const mockTts = createMockTts();
    const ctrl = createMultimodalAutoPlayController({
      spec: SAMPLE_SPEC,
      voiceEnabled: true,
      ttsVoice: 'xiaohe',
      tts: mockTts.adapter,
    });

    ctrl.start();
    expect(mockTts.speakCalls).toHaveLength(1);
    const stopsBeforePause = mockTts.getStopCount();

    // Reach breath interval right before Step 0 -> Step 1, then user clicks "⏸ 暂停"!
    ctrl.notifyVisualDone();
    mockTts.triggerLatestEnd();
    expect(ctrl.getSnapshot().isAdvancingSoon).toBe(true);

    ctrl.togglePlayPause(); // Pause!
    expect(ctrl.getSnapshot().isPlaying).toBe(false);
    expect(ctrl.getSnapshot().isAdvancingSoon).toBe(false);
    expect(mockTts.getStopCount()).toBe(stopsBeforePause + 1);
    expect(
      resolveMiniTeacherStatus({
        activeStep: ctrl.getSnapshot().activeStep,
        isPlaying: ctrl.getSnapshot().isPlaying,
        isAdvancingSoon: ctrl.getSnapshot().isAdvancingSoon,
        voiceEnabled: true,
        ttsStatus: 'idle',
        audioEnded: false,
      })
    ).toBe('已暂停 · 点下方继续');

    // Even after 10s, stays strictly frozen on Step 0 and NEVER speaks again
    vi.advanceTimersByTime(10000);
    expect(ctrl.getSnapshot().activeStep).toBe(0);
    expect(mockTts.speakCalls).toHaveLength(1);

    // User clicks "▶ 继续" -> replays current Step 0 and resumes auto-play through Step 1!
    const nonceBeforeResume = ctrl.getSnapshot().stepRunNonce;
    ctrl.togglePlayPause(); // Resume!
    expect(ctrl.getSnapshot().isPlaying).toBe(true);
    expect(ctrl.getSnapshot().stepRunNonce).toBe(nonceBeforeResume + 1);
    expect(mockTts.speakCalls).toHaveLength(2);
    expect(mockTts.speakCalls[1].text).toContain('我们先来看看这道题');

    ctrl.notifyVisualDone();
    mockTts.triggerLatestEnd();
    vi.advanceTimersByTime(AUTO_ADVANCE_VOICED_PAUSE_MS);
    expect(ctrl.getSnapshot().activeStep).toBe(1);

    // Pause on Step 1, then click "↺ 重听" -> forces isPlaying = true and replays Step 1
    ctrl.pause();
    expect(ctrl.getSnapshot().isPlaying).toBe(false);
    ctrl.replayCurrentStep();
    expect(ctrl.getSnapshot().isPlaying).toBe(true);
    expect(ctrl.getSnapshot().activeStep).toBe(1);
    expect(mockTts.speakCalls[mockTts.speakCalls.length - 1].text).toContain('这道题的关键思路是');

    ctrl.dispose();
  });

  it('auto-advances smoothly in muted mode (1500ms breath after visualDone) including 2200ms fallback for planar_25d', () => {
    const mockTts = createMockTts();
    const planarSpec: MultimodalLessonSpec = {
      ...SAMPLE_SPEC,
      render_mode: 'planar_25d',
      subtype: 'make_ten',
    };
    const ctrl = createMultimodalAutoPlayController({
      spec: planarSpec,
      voiceEnabled: false,
      ttsVoice: 'xiaohe',
      tts: mockTts.adapter,
    });

    ctrl.start();
    expect(mockTts.speakCalls).toHaveLength(0);
    expect(ctrl.getSnapshot().activeStep).toBe(0);

    // 2200ms animation settle -> visualDone = true, enters 1500ms muted reading pause
    vi.advanceTimersByTime(DEFAULT_VISUAL_SETTLE_MS);
    expect(ctrl.getSnapshot().visualDone).toBe(true);
    expect(ctrl.getSnapshot().isAdvancingSoon).toBe(true);
    expect(ctrl.getSnapshot().activeStep).toBe(0);

    // After 1500ms muted pause -> advances to Step 1
    vi.advanceTimersByTime(AUTO_ADVANCE_MUTED_PAUSE_MS);
    expect(ctrl.getSnapshot().activeStep).toBe(1);

    // Step 1 -> Step 2 -> Step 3 automatically, then stops at Step 3
    vi.advanceTimersByTime(DEFAULT_VISUAL_SETTLE_MS + AUTO_ADVANCE_MUTED_PAUSE_MS);
    expect(ctrl.getSnapshot().activeStep).toBe(2);
    vi.advanceTimersByTime(DEFAULT_VISUAL_SETTLE_MS + AUTO_ADVANCE_MUTED_PAUSE_MS);
    expect(ctrl.getSnapshot().activeStep).toBe(3);

    // Stays parked at Step 3
    vi.advanceTimersByTime(10000);
    expect(ctrl.getSnapshot().activeStep).toBe(3);
    expect(mockTts.speakCalls).toHaveLength(0);

    ctrl.dispose();
  });
});
