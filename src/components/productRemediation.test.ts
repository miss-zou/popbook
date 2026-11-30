import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TEXT_PROBLEM_CAPSULES,
  QA_LAB_TEXT_PROBLEM_CAPSULES,
  hasQaLabQueryParam,
} from './TextProblemInput';
import { HOME_FRACTION_EXAMPLE_ITEM, hasAdminQueryParam } from './PopbookHomeView';
import {
  computeDynamicSceneLayout,
  DYNAMIC_SCENE_LOGICAL_HEIGHT,
  DYNAMIC_SCENE_LOGICAL_WIDTH,
} from '../engines/multimodal/PlanarObjectAnimations';
import {
  buildSimilarPracticeProblemItem,
  clearAdminApiToken,
  fetchAdminErrorLogs,
  fetchEngineFlags,
  fetchGatewayHealthAndStats,
  getAdminApiToken,
  requestSimilarPracticeViaCloud,
  setAdminApiToken,
  triggerGatewaySessionCleanup,
  updateEngineFlag,
} from '../core/apiClient';
import {
  normalizeMultimodalSpec,
  resolveMultimodalSpecForProblem,
  resolveQuizCorrectIndex,
} from '../core/multimodalSpecAdapter';
import { POPBOOK_LIBRARY } from '../data/bsdb_library';

describe('P0 + P1 Product Remediation Guards', () => {
  it('purifies DEFAULT_TEXT_PROBLEM_CAPSULES to 4 kid-friendly examples with zero dev/QA jargon', () => {
    expect(DEFAULT_TEXT_PROBLEM_CAPSULES).toHaveLength(4);
    const serialized = JSON.stringify(DEFAULT_TEXT_PROBLEM_CAPSULES);
    expect(serialized).not.toMatch(/测熔断|微确认|端云|场景\s*[ABC]|Three\.js|0幻觉/);
    expect(QA_LAB_TEXT_PROBLEM_CAPSULES.length).toBeGreaterThan(0);
  });

  it('strictly gates ?qaLab=1 and ?admin=1 hidden dev/ops query switches', () => {
    expect(hasQaLabQueryParam('')).toBe(false);
    expect(hasQaLabQueryParam('?qaLab=0')).toBe(false);
    expect(hasQaLabQueryParam('?foo=bar')).toBe(false);
    expect(hasQaLabQueryParam('?qaLab=1')).toBe(true);
    expect(hasQaLabQueryParam('?grade=2&qaLab=1')).toBe(true);

    expect(hasAdminQueryParam('')).toBe(false);
    expect(hasAdminQueryParam('?admin=0')).toBe(false);
    expect(hasAdminQueryParam('?admin=1')).toBe(true);
    expect(hasAdminQueryParam('?view=home&admin=1')).toBe(true);
  });

  it('removes the (1/4) answer spoiler from HOME_FRACTION_EXAMPLE_ITEM stem & key clues', () => {
    expect(HOME_FRACTION_EXAMPLE_ITEM.stemText).not.toContain('1/4');
    expect(HOME_FRACTION_EXAMPLE_ITEM.stemText).not.toContain('（1/4）');
    const spec = HOME_FRACTION_EXAMPLE_ITEM.multimodalSpec as Record<string, unknown>;
    expect(String(spec.stem ?? '')).not.toContain('1/4');
    const guide = spec.thinking_guide as Record<string, unknown>;
    expect(JSON.stringify(guide.key_clues ?? [])).not.toContain('1/4');
  });

  it('uses mobile eye-friendly 640x410 logical dimensions for DynamicSceneCanvas', () => {
    expect(DYNAMIC_SCENE_LOGICAL_WIDTH).toBe(640);
    expect(DYNAMIC_SCENE_LOGICAL_HEIGHT).toBe(410);
  });

  it('requestSimilarPracticeViaCloud parses backend multimodal_spec and gracefully handles offline/error fallback', async () => {
    const okFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        status: 'OK',
        multimodal_spec: {
          render_mode: 'planar_25d',
          subtype: 'group_multiples',
          title: '小猫和小兔的倍数关系',
          stem: '小猫有3只，小兔有12只，小兔的只数是小猫的几倍？',
          answer: '4倍',
          thinking_guide: {
            step1_understand: '小猫 3 只，小兔 12 只，求小兔是小猫的几倍。',
            step2_breakthrough: '把 3 只小猫看作 1 份，看 12 里面有几个 3。',
            step3_derivation: ['12 ÷ 3 = 4'],
            step4_takeaway: '求一个数是另一个数的几倍，用除法！',
          },
          quiz: {
            prompt: '如果小兔有 15 只，是 3 只小猫的几倍？',
            options: ['3倍', '5倍', '6倍'],
            correct_index: 1,
            retry_hint: '算算 15 ÷ 3 等于几哦！',
            explanation: '15 ÷ 3 = 5，所以是 5 倍。',
          },
        },
      }),
    });

    const okRes = await requestSimilarPracticeViaCloud(
      {
        stem: '松鼠有2只，小鸡有8只，小鸡的只数是松鼠的几倍？',
        title: '小动物倍数',
        renderMode: 'planar_25d',
        subtype: 'group_multiples',
      },
      okFetch as unknown as typeof fetch
    );

    expect(okRes.ok).toBe(true);
    expect(okRes.problemItem).not.toBeNull();
    expect(okRes.problemItem!.id).toMatch(/^similar_practice_/);
    expect(okRes.problemItem!.badge).toBe('同类巩固');
    expect(okRes.problemItem!.title).toBe('小猫和小兔的倍数关系');
    expect(okRes.problemItem!.stemText).toContain('小兔有12只');
    expect(okRes.problemItem!.followUpQuiz.correctIndex).toBe(1);
    expect(okFetch).toHaveBeenCalledWith(
      '/api/v1/practice/similar',
      expect.objectContaining({ method: 'POST' })
    );

    const failFetch = vi.fn().mockRejectedValue(new Error('network down'));
    const failRes = await requestSimilarPracticeViaCloud(
      { stem: '鸡兔同笼 8头26足' },
      failFetch as unknown as typeof fetch
    );
    expect(failRes.ok).toBe(false);
    expect(failRes.problemItem).toBeNull();

    const http500Fetch = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    const http500Res = await requestSimilarPracticeViaCloud(
      { stem: '鸡兔同笼 8头26足' },
      http500Fetch as unknown as typeof fetch
    );
    expect(http500Res.ok).toBe(false);
    expect(http500Res.problemItem).toBeNull();
  });

  it('[HIGH-1] preserves backend socratic_quiz (question/options/answer/explanation/hint) with non-zero correctIndex', async () => {
    const backendSpec = {
      render_mode: 'planar_25d',
      subtype: 'dynamic_scene',
      title: '购物凑 60 元',
      stem: '书包 38 元、铅笔盒 22 元、水杯 19 元、彩笔 41 元，买两样正好 60 元有哪些买法？',
      answer: '书包和铅笔盒（38+22=60），水杯和彩笔（19+41=60）',
      thinking_guide: {
        step1_understand: '选两样总价正好是 60 元。',
        step2_breakthrough: '个位相加凑 10：8 配 2，9 配 1。',
        step3_derivation: ['38 + 22 = 60（元）', '19 + 41 = 60（元）'],
        step4_takeaway: '先看个位凑十，再算十位！',
      },
      socratic_quiz: {
        question: '如果再添一个 25 元的地球仪，配哪样刚好 60 元？',
        options: ['15 元的尺子', '25 元的画本', '35 元的台灯'],
        answer: '35 元的台灯',
        explanation: '25 + 35 = 60（元），所以配 35 元的台灯正好 60 元！',
        hint: '用 60 减去 25 试试看哦！',
      },
    };

    // 1) buildSimilarPracticeProblemItem must NOT drop socratic_quiz into fake options
    const item = buildSimilarPracticeProblemItem(backendSpec, '兜底标题');
    expect(item.followUpQuiz.prompt).toContain('地球仪');
    expect(item.followUpQuiz.options).toEqual(['15 元的尺子', '25 元的画本', '35 元的台灯']);
    expect(item.followUpQuiz.correctIndex).toBe(2);
    expect(item.followUpQuiz.explanation).toContain('25 + 35 = 60');
    expect(item.followUpQuiz.retryHint).toContain('60 减去 25');

    // 2) normalizeMultimodalSpec + resolveQuizCorrectIndex must also resolve non-zero answer index
    const fallback = resolveMultimodalSpecForProblem(POPBOOK_LIBRARY[0]);
    const normalized = normalizeMultimodalSpec(backendSpec, fallback);
    expect(normalized.quiz.prompt).toContain('地球仪');
    expect(normalized.quiz.options).toEqual(['15 元的尺子', '25 元的画本', '35 元的台灯']);
    expect(normalized.quiz.correct_index).toBe(2);
    expect(normalized.quiz.feedback_correct).toContain('25 + 35 = 60');
    expect(normalized.quiz.feedback_retry).toContain('60 减去 25');

    // 3) Letter answers (e.g. "B" / "C.") also align accurately
    expect(
      resolveQuizCorrectIndex(
        { answer: 'B' },
        ['A. 10', 'B. 20', 'C. 30']
      )
    ).toBe(1);
    expect(
      resolveQuizCorrectIndex(
        { answer: '30厘米' },
        ['10 厘米', '20 厘米', '30 厘米']
      )
    ).toBe(2);

    // 4) Cross-stack guard: even if backend returns an incomplete problem_item (acts without subtitle/defaultProgress
    //    or followUpQuiz without prompt/correctIndex), requestSimilarPracticeViaCloud MUST normalize via buildSimilarPracticeProblemItem!
    const incompletePayloadFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        status: 'OK',
        problem_item: {
          id: 'sim_partial',
          title: '文具凑60元',
          stemText: backendSpec.stem,
          acts: [{ act: 1, title: '① 读懂题意', narration: '选两样' }],
          followUpQuiz: {
            question: backendSpec.socratic_quiz.question,
            options: backendSpec.socratic_quiz.options,
            answer: backendSpec.socratic_quiz.answer,
          },
          multimodalSpec: backendSpec,
        },
        multimodal_spec: backendSpec,
      }),
    });
    const res = await requestSimilarPracticeViaCloud(
      { stem: '原题' },
      incompletePayloadFetch as unknown as typeof fetch
    );
    expect(res.ok).toBe(true);
    expect(res.problemItem?.followUpQuiz.prompt).toContain('地球仪');
    expect(res.problemItem?.followUpQuiz.correctIndex).toBe(2);
    expect(typeof res.problemItem?.acts[0]?.subtitle).toBe('string');
    expect(typeof res.problemItem?.acts[0]?.defaultProgress).toBe('number');
  });

  it('[CRITICAL-3] admin token helpers send Bearer + X-Admin-Token headers and surface HTTP 401 authRequired explicitly', async () => {
    clearAdminApiToken();
    expect(getAdminApiToken()).toBe('');

    setAdminApiToken('  secret-ops-token-2026  ');
    expect(getAdminApiToken()).toBe('secret-ops-token-2026');

    const capturedHeaders: Array<Record<string, string>> = [];
    const mock401Fetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      capturedHeaders.push((init?.headers as Record<string, string>) ?? {});
      return {
        ok: false,
        status: 401,
        json: async () => ({ error: 'Unauthorized' }),
      };
    });

    const flags401 = await fetchEngineFlags(mock401Fetch as unknown as typeof fetch);
    expect(flags401.gatewayOnline).toBe(false);
    expect(flags401.authRequired).toBe(true);
    expect(flags401.httpStatus).toBe(401);

    const update401 = await updateEngineFlag(
      'LINEAR_MOTION',
      false,
      'test_pause',
      mock401Fetch as unknown as typeof fetch
    );
    expect(update401.authRequired).toBe(true);
    expect(update401.httpStatus).toBe(401);

    const health401 = await fetchGatewayHealthAndStats(mock401Fetch as unknown as typeof fetch);
    expect(health401.authRequired).toBe(true);
    expect(health401.httpStatus).toBe(401);

    const cleanup401 = await triggerGatewaySessionCleanup(mock401Fetch as unknown as typeof fetch);
    expect(cleanup401.ok).toBe(false);
    expect(cleanup401.authRequired).toBe(true);
    expect(cleanup401.httpStatus).toBe(401);

    const logs401 = await fetchAdminErrorLogs(20, 'all', mock401Fetch as unknown as typeof fetch);
    expect(logs401.gatewayOnline).toBe(false);
    expect(logs401.authRequired).toBe(true);
    expect(logs401.httpStatus).toBe(401);

    // Every single admin request carried both Authorization Bearer and X-Admin-Token
    expect(capturedHeaders.length).toBeGreaterThanOrEqual(7);
    for (const hdr of capturedHeaders) {
      expect(hdr.Authorization).toBe('Bearer secret-ops-token-2026');
      expect(hdr['X-Admin-Token']).toBe('secret-ops-token-2026');
    }

    clearAdminApiToken();
    expect(getAdminApiToken()).toBe('');
  });

  it('[HIGH-2] computeDynamicSceneLayout safely handles 2/5/8/10 entities and guarantees zero overlap for 4..6 arcs', () => {
    for (const entityCount of [2, 5, 8, 10]) {
      const entities = Array.from({ length: entityCount }, (_, i) => ({ id: `e${i}` }));
      const maxPairs = Math.min(6, Math.floor(entityCount / 2) + 2);
      const arcs = Array.from({ length: maxPairs }, (_, i) => ({
        from: `e${i % entityCount}`,
        to: `e${(entityCount - 1 - i + entityCount) % entityCount}`,
        label: `${100 + i * 25} + ${200 + i * 15} = ${300 + i * 40}`,
      }));

      const layout = computeDynamicSceneLayout(entities, arcs);
      expect(layout.cardRects).toHaveLength(entityCount);
      for (const rect of layout.cardRects) {
        expect(rect.cx - rect.w / 2).toBeGreaterThanOrEqual(0);
        expect(rect.cx + rect.w / 2).toBeLessThanOrEqual(DYNAMIC_SCENE_LOGICAL_WIDTH);
        expect(rect.cy - rect.h / 2).toBeGreaterThanOrEqual(0);
        expect(rect.cy + rect.h / 2).toBeLessThanOrEqual(DYNAMIC_SCENE_LOGICAL_HEIGHT);
      }
      expect(layout.placedArcs.length).toBe(maxPairs);
    }

    // Strict geometric zero-overlap proof for 10 entities + 6 simultaneous pairing arcs
    const tenEntities = Array.from({ length: 10 }, (_, i) => ({ id: `a${i}` }));
    const sixArcs = [
      { from: 'a0', to: 'a5', label: '18 + 34 = 52分' },
      { from: 'a1', to: 'a6', label: '24 + 28 = 52分' },
      { from: 'a2', to: 'a7', label: '26 + 26 = 52分' },
      { from: 'a3', to: 'a8', label: '15 + 37 = 52分' },
      { from: 'a4', to: 'a9', label: '12 + 40 = 52分' },
      { from: 'a0', to: 'a9', label: '1000厘米 + 200厘米' },
    ];
    const layout6 = computeDynamicSceneLayout(tenEntities, sixArcs);
    expect(layout6.hasTwoRows).toBe(true);
    expect(layout6.placedArcs).toHaveLength(6);

    for (let i = 0; i < layout6.placedArcs.length; i += 1) {
      const a = layout6.placedArcs[i];
      expect(a.pillW).toBeLessThanOrEqual(170);
      expect(a.pillH).toBe(24);
      expect(a.pillX - a.pillW / 2).toBeGreaterThanOrEqual(0);
      expect(a.pillX + a.pillW / 2).toBeLessThanOrEqual(DYNAMIC_SCENE_LOGICAL_WIDTH);
      for (let j = i + 1; j < layout6.placedArcs.length; j += 1) {
        const b = layout6.placedArcs[j];
        const xOverlap =
          Math.abs(a.pillX - b.pillX) < (a.pillW + b.pillW) / 2;
        const yOverlap =
          Math.abs(a.pillY - b.pillY) < (a.pillH + b.pillH) / 2;
        expect(xOverlap && yOverlap).toBe(false);
      }
    }
  });
});
