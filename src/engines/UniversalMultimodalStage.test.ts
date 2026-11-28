import { describe, expect, it } from 'vitest';
import { MultimodalLessonSpec } from '../core/multimodalSpecAdapter';
import { readSavedTtsVoice } from '../core/ttsClient';
import {
  buildStepSpeechText,
  DEFAULT_MULTIMODAL_TTS_VOICE,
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

    // Ensure zero stiff robotic announcer prefixes remain
    for (const spoken of [s0, s1, s2, s3Quiz, s3Solved]) {
      expect(spoken).not.toMatch(/第一步，读懂题意|第二步，破题思路|第三步，分步推演|第四步，老师考考你|总结口诀：/);
    }
  });

  it('defaults ttsVoice to xiaohe matching readSavedTtsVoice()', () => {
    expect(DEFAULT_MULTIMODAL_TTS_VOICE).toBe('xiaohe');
    expect(DEFAULT_MULTIMODAL_TTS_VOICE).toBe(readSavedTtsVoice());
  });
});
