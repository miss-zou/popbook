import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
