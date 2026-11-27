import { describe, expect, it } from 'vitest';
import {
  ALL_16_ENGINES,
  ALL_ELEMENTARY_120_SUITE,
  CurriculumDomain,
  ElementaryGrade,
  runAllElementary120Evaluation,
} from './run_all_elementary_eval';

describe('Popbook 全域小学数学 1～6 年级 12 册全科全题型 160 道盲测终极验收套件', () => {
  it('achieves 100% 3D engine coverage (160/160 zero refusals), 100% math truth, 100% 3D script generation, and 100% clean spoken TTS across all 16 engines', async () => {
    expect(ALL_ELEMENTARY_120_SUITE.length).toBe(160);

    const { results, metrics } = await runAllElementary120Evaluation();

    // 1. Scale & all 16 3D engines coverage
    expect(metrics.totalItems).toBe(160);
    expect(metrics.distinctEnginesCount).toBe(16);
    for (const eng of ALL_16_ENGINES) {
      const countForEngine = results.filter((r) => r.engineType === eng).length;
      expect(countForEngine, `引擎 ${eng} 盲测题数不足 6 题`).toBeGreaterThanOrEqual(6);
    }

    // 2. All 6 grades (1~6) and all 4 curriculum domains represented substantially
    const grades: ElementaryGrade[] = ['一年级', '二年级', '三年级', '四年级', '五年级', '六年级'];
    for (const g of grades) {
      expect(results.filter((r) => r.grade === g).length).toBeGreaterThanOrEqual(10);
    }
    const domains: CurriculumDomain[] = [
      '数与运算',
      '数量关系与应用题',
      '图形与几何',
      '统计概率与数学广角',
    ];
    for (const d of domains) {
      expect(results.filter((r) => r.domain === d).length).toBeGreaterThanOrEqual(20);
    }

    // 3. Gate A: 100% 3D Engine Solve Coverage (160 / 160, zero refusals!)
    const unsolvable = results.filter((r) => !r.coveredBy3DEngine);
    expect(unsolvable).toEqual([]);
    expect(metrics.refusedCount).toBe(0);
    expect(metrics.coverageRate).toBe(1);

    // 4. Gate B: 100% Deterministic Math Answer Truth (160 / 160)
    const wrongMath = results.filter((r) => !r.mathTruthMatched);
    expect(wrongMath).toEqual([]);
    expect(metrics.mathAccuracyRate).toBe(1);

    // 5. Gate C: 100% Step-by-Step 3D SolutionScript Generation (160 / 160)
    const brokenScripts = results.filter((r) => !r.scriptValid);
    expect(brokenScripts).toEqual([]);
    expect(metrics.scriptGenerationRate).toBe(1);

    // 6. Gate D: 100% Zero Forbidden Spoken Symbols & Strict Idempotence (160 / 160)
    const dirtySpoken = results.filter((r) => !r.spokenClean);
    expect(dirtySpoken).toEqual([]);
    expect(metrics.spokenCleanRate).toBe(1);

    // 7. Gate E: Natural Chinese shorthand/stem NLP probes route accurately
    const failedNlpProbes = results.filter((r) => r.nlpProbeMatched === false);
    expect(failedNlpProbes).toEqual([]);
    expect(metrics.nlpMatchRate).toBe(1);

    // 8. Interactive latency well within sub-25ms budget
    expect(metrics.e2eP95Ms).toBeLessThan(25);
  });
});
