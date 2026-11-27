import { describe, expect, it } from 'vitest';
import {
  buildDataCoordsScript,
  buildDataCoordsScriptObject,
  buildUniversalMathScript,
  buildUniversalMathScriptObject,
  DEFAULT_DATA_COORDS_PRESETS,
  DEFAULT_UNIVERSAL_MATH_PRESETS,
  evaluateMathExpression,
  sampleDataCoords,
  sampleUniversalMath,
  solveDataCoords,
  solveUniversalMath,
} from './dataUniversalSolvers';
import { BSDB_WAVE123_ITEMS } from '../data/bsdb_full_elementary_catalog';

describe('Engine 12: DATA_COORDS_3D solver, sampler & script', () => {
  it('solves mean_leveling (8, 12, 6, 10 -> mean 9) with exact brick-to-brick transfers', () => {
    const params = DEFAULT_DATA_COORDS_PRESETS.mean_hoops;
    const sol = solveDataCoords(params);
    expect(sol.isValid).toBe(true);
    expect(sol.meanDetail?.totalSum).toBe(36);
    expect(sol.meanDetail?.count).toBe(4);
    expect(sol.meanDetail?.meanValue).toBe(9);
    expect(sol.meanDetail?.surplusTotal).toBe(4);
    // 4 unit bricks moved: 3 from Day 2 (12->9) and 1 from Day 4 (10->9)
    expect(sol.meanDetail?.transfers.length).toBe(4);
    const movedSum = sol.meanDetail?.transfers.reduce((s, t) => s + t.amount, 0);
    expect(movedSum).toBe(4);

    const endSample = sampleDataCoords(params, sol, 0.95);
    expect(endSample.leveledFlash).toBe(true);
    expect(endSample.flyTransferRatio).toBeGreaterThan(0.99);

    const scriptObj = buildDataCoordsScriptObject(params, sol, 'hoops_mean');
    expect(scriptObj.steps.length).toBe(4);
    expect(scriptObj.steps[1].spotlight?.crease).toBe(true);
    expect(scriptObj.answerText).toContain('9');
  });

  it('solves probability_bucket (6 red, 2 yellow -> ratio 3:1, red 3/4 most likely)', () => {
    const params = DEFAULT_DATA_COORDS_PRESETS.prob_balls_bucket;
    const sol = solveDataCoords(params);
    expect(sol.probDetail?.totalBalls).toBe(8);
    expect(sol.probDetail?.ratioText).toBe('3 : 1');
    expect(sol.probDetail?.mostLikelyLabel).toBe('红球');
    expect(sol.probDetail?.leastLikelyLabel).toBe('黄球');
    expect(sol.probDetail?.items[0].fraction.text).toBe('3/4');

    const steps = buildDataCoordsScript(params, sol);
    expect(steps.length).toBe(3);
    expect(steps.at(-1)?.text).toContain('红球');
  });

  it('solves coords_direction grid_pair_path ((1,1) -> (4,5)) and compass_bearing (东偏北30° 200m)', () => {
    const gridParams = DEFAULT_DATA_COORDS_PRESETS.coords_grid_pair;
    const gridSol = solveDataCoords(gridParams);
    expect(gridSol.coordsDetail?.deltaCol).toBe(3);
    expect(gridSol.coordsDetail?.deltaRow).toBe(4);
    expect(gridSol.coordsDetail?.manhattanSteps).toBe(7);
    expect(gridSol.fullAnswerText).toContain('(4, 5)');

    const midGridSample = sampleDataCoords(gridParams, gridSol, 0.49);
    expect(midGridSample.colWalkRatio).toBeGreaterThan(0.99);
    expect(midGridSample.rowWalkRatio).toBe(0);

    const compassParams = DEFAULT_DATA_COORDS_PRESETS.coords_compass_30;
    const compassSol = solveDataCoords(compassParams);
    expect(compassSol.coordsDetail?.bearingText).toBe('东偏北30°');
    expect(compassSol.coordsDetail?.altBearingText).toBe('北偏东60°');
    expect(compassSol.coordsDetail?.reverseBearingText).toBe('西偏南30°');
    expect(compassSol.coordsDetail?.unitSegments).toBe(2);
    expect(compassSol.coordsDetail?.dirX).toBeCloseTo(Math.cos(Math.PI / 6), 4);
    expect(compassSol.coordsDetail?.dirZ).toBeCloseTo(-Math.sin(Math.PI / 6), 4);

    const compassSteps = buildDataCoordsScript(compassParams, compassSol);
    expect(compassSteps.length).toBe(3);
    expect(compassSteps.at(-1)?.text).toContain('西偏南30°');
  });

  it('solves pattern_sequence across triangle_sticks (2n+1), square_sticks (3n+1), square_dots (n²), and triangular_dots', () => {
    const triSticks = solveDataCoords({
      mode: 'pattern_sequence',
      patternVariant: 'triangle_sticks',
      shownGroups: 4,
      queryN: 10,
    });
    expect(triSticks.patternDetail?.groups.map((g) => g.count)).toEqual([3, 5, 7, 9]);
    expect(triSticks.patternDetail?.queryResult).toBe(21);
    expect(triSticks.patternDetail?.groups[3].elements.filter((e) => e.isNewlyAdded).length).toBe(2);

    const sqSticks = solveDataCoords({
      mode: 'pattern_sequence',
      patternVariant: 'square_sticks',
      shownGroups: 4,
      queryN: 10,
    });
    expect(sqSticks.patternDetail?.groups.map((g) => g.count)).toEqual([4, 7, 10, 13]);
    expect(sqSticks.patternDetail?.queryResult).toBe(31);

    const sqDots = solveDataCoords({
      mode: 'pattern_sequence',
      patternVariant: 'square_dots',
      shownGroups: 4,
      queryN: 8,
    });
    expect(sqDots.patternDetail?.groups.map((g) => g.count)).toEqual([1, 4, 9, 16]);
    expect(sqDots.patternDetail?.groups.map((g) => g.addedDelta)).toEqual([1, 3, 5, 7]);
    expect(sqDots.patternDetail?.queryResult).toBe(64);

    const triDots = solveDataCoords({
      mode: 'pattern_sequence',
      patternVariant: 'triangular_dots',
      shownGroups: 4,
      queryN: 10,
    });
    expect(triDots.patternDetail?.groups.map((g) => g.count)).toEqual([1, 3, 6, 10]);
    expect(triDots.patternDetail?.queryResult).toBe(55);
  });
});

describe('Engine 13: UNIVERSAL_MATH_3D composable primitives solver, sampler & script', () => {
  it('solves tea_scheduling (1+8+1 = 10 min optimal vs 13 min serial, saves 3 min)', () => {
    const params = DEFAULT_UNIVERSAL_MATH_PRESETS.tea_scheduling;
    const sol = solveUniversalMath(params);
    expect(sol.isValid).toBe(true);
    expect(sol.bars.find((b) => b.id === 'bar_serial')?.value).toBe(13);
    expect(sol.bars.find((b) => b.id === 'bar_main_line')?.value).toBe(10);
    expect(sol.summaryText).toContain('10 分钟');
    expect(sol.nodes.length).toBe(4);
    expect(sol.links.length).toBe(3);

    const scriptObj = buildUniversalMathScriptObject(params, sol, 'tea');
    expect(scriptObj.steps.length).toBe(3);
    expect(scriptObj.steps.at(-1)?.spotlight?.faceIds?.length).toBeGreaterThan(0);
  });

  it('solves pancake_optim (3 pancakes, 2 per pan, 3 min/side -> 9 min)', () => {
    const sol = solveUniversalMath(DEFAULT_UNIVERSAL_MATH_PRESETS.pancake_optim);
    expect(sol.bars.find((b) => b.id === 'pan_slot1')?.value).toBe(9);
    expect(sol.bars.find((b) => b.id === 'pan_naive')?.value).toBe(12);
    expect(sol.summaryText).toContain('9 分钟');
  });

  it('solves pairing_handshake (2×3=6 outfits and 5-person round-robin 10 handshakes)', () => {
    const pairSol = solveUniversalMath(DEFAULT_UNIVERSAL_MATH_PRESETS.pairing_handshake);
    expect(pairSol.links.length).toBe(6);
    expect(pairSol.bars[0].value).toBe(6);

    const hsSol = solveUniversalMath({
      archetype: 'pairing_handshake',
      isHandshakeCycle: true,
      groupACount: 5,
    });
    expect(hsSol.nodes.length).toBe(5);
    expect(hsSol.links.length).toBe(10);
    expect(hsSol.bars[0].value).toBe(10);
  });

  it('solves tiered_discount, gcd_lcm_tiling (GCD & LCM), age_invariant, and custom_declarative morphing', () => {
    // Tiered taxi fare: 8km = 3km(10) + 5km*2(10) = 20 yuan
    const taxiSol = solveUniversalMath(DEFAULT_UNIVERSAL_MATH_PRESETS.tiered_discount);
    expect(taxiSol.bars.find((b) => b.id === 'bar_fare_split')?.value).toBe(20);

    // GCD tiling: 18 x 12 -> gcd 6, 6 tiles
    const gcdSol = solveUniversalMath(DEFAULT_UNIVERSAL_MATH_PRESETS.gcd_lcm_tiling);
    expect(gcdSol.gridTiles?.tileWidth).toBe(6);
    expect(gcdSol.summaryText).toContain('6 块');

    // LCM square assembly: 6 x 4 -> lcm 12, 6 bricks
    const lcmSol = solveUniversalMath({
      archetype: 'gcd_lcm_tiling',
      isLcmMode: true,
      rectLength: 6,
      rectWidth: 4,
    });
    expect(lcmSol.gridTiles?.widthLength).toBe(12);
    expect(lcmSol.summaryText).toContain('12 cm');
    expect(lcmSol.summaryText).toContain('6 块');

    // Age invariant: child 8, parent 32 (diff 24), target 3x -> child 12 (4 years later)
    const ageParams = DEFAULT_UNIVERSAL_MATH_PRESETS.age_invariant;
    const ageSol = solveUniversalMath(ageParams);
    expect(ageSol.summaryText).toContain('4 年后');
    const ageStartSample = sampleUniversalMath(ageParams, ageSol, 0);
    const ageEndSample = sampleUniversalMath(ageParams, ageSol, 1);
    expect(ageStartSample.interpolatedBarValues.bar_child).toBe(8);
    expect(ageEndSample.interpolatedBarValues.bar_child).toBe(12);

    // Custom declarative primitives (LLM / server fallback)
    const customSol = solveUniversalMath(DEFAULT_UNIVERSAL_MATH_PRESETS.custom_declarative);
    expect(customSol.archetype).toBe('custom_declarative');
    expect(customSol.bars.length).toBe(3);
    const customSteps = buildUniversalMathScript(DEFAULT_UNIVERSAL_MATH_PRESETS.custom_declarative, customSol);
    expect(customSteps.length).toBe(3);
    expect(customSteps.every((s) => s.holdMs >= 2600)).toBe(true);
  });

  it('deterministically parses arithmetic expressions (12 * 14, mixed ops, mode=custom_primitives) and NEVER falls into tea_scheduling', () => {
    const multSol = solveUniversalMath({
      expression: '12 * 14',
      unitLabel: '人',
    });
    expect(multSol.archetype).toBe('custom_declarative');
    expect(multSol.finalAnswer).toBe(168);
    expect(multSol.summaryText).toContain('12 × 14 = 168 人');
    expect(multSol.bars.map((b) => b.value)).toEqual([12, 14, 168]);
    expect(JSON.stringify(multSol)).not.toContain('沏茶');
    expect(JSON.stringify(multSol)).not.toContain('烧水');

    const mixedEval = evaluateMathExpression('(24.5 + 15.5) ÷ 8 × 3.2 = ?');
    expect(mixedEval).not.toBeNull();
    expect(mixedEval!.value).toBeCloseTo(16, 6);
    expect(mixedEval!.steps.length).toBe(3);

    const mixedSol = solveUniversalMath({
      expression: '(24.5 + 15.5) ÷ 8 × 3.2',
      unitLabel: '元',
    });
    expect(mixedSol.archetype).toBe('custom_declarative');
    expect(mixedSol.finalAnswer).toBe(16);
    expect(mixedSol.equationLines.length).toBe(4);
    expect(JSON.stringify(mixedSol)).not.toContain('沏茶');

    const modePrimSol = solveUniversalMath({
      mode: 'custom_primitives',
      title: '三年级队列人数推演',
      bars: [
        { id: 'b1', label: '每排12人', value: 12, unit: '人', color: '#3b82f6', row: 0 },
        { id: 'b2', label: '14排总人数', value: 168, unit: '人', color: '#10b981', row: 1 },
      ],
    });
    expect(modePrimSol.archetype).toBe('custom_declarative');
    expect(modePrimSol.title).toBe('三年级队列人数推演');
    expect(modePrimSol.bars.map((b) => b.value)).toEqual([12, 168]);
    expect(JSON.stringify(modePrimSol)).not.toContain('沏茶');
  });
});

describe('BSDB Grades 1-6 Full Elementary Catalog (BSDB_WAVE123_ITEMS)', () => {
  it('covers Grades 1 to 6 and all 8 Wave 1-3 engines with valid metadata, misconceptions & quizzes', () => {
    expect(BSDB_WAVE123_ITEMS.length).toBeGreaterThanOrEqual(10);

    const grades = new Set(BSDB_WAVE123_ITEMS.map((it) => it.textbookMeta.grade));
    expect(grades.has('一年级')).toBe(true);
    expect(grades.has('二年级')).toBe(true);
    expect(grades.has('三年级')).toBe(true);
    expect(grades.has('四年级')).toBe(true);
    expect(grades.has('五年级')).toBe(true);
    expect(grades.has('六年级')).toBe(true);

    const engineTypes = new Set(BSDB_WAVE123_ITEMS.map((it) => it.engineType));
    expect(engineTypes.has('COUNTERS_BLOCKS_3D')).toBe(true);
    expect(engineTypes.has('BAR_FRACTION_3D')).toBe(true);
    expect(engineTypes.has('BALANCE_LOGIC_3D')).toBe(true);
    expect(engineTypes.has('MOTION_EXTENDED_3D')).toBe(true);
    expect(engineTypes.has('PLANE_MORPHER_3D')).toBe(true);
    expect(engineTypes.has('VOXEL_CONTAINER_3D')).toBe(true);
    expect(engineTypes.has('DATA_COORDS_3D')).toBe(true);
    expect(engineTypes.has('UNIVERSAL_MATH_3D')).toBe(true);

    for (const item of BSDB_WAVE123_ITEMS) {
      expect(item.textbookMeta.publisher).toBe('北师大版');
      expect(item.commonMisconception.length).toBeGreaterThan(10);
      expect(item.acts.length).toBeGreaterThanOrEqual(3);
      expect(item.followUpQuiz.correctIndex).toBeGreaterThanOrEqual(0);
      expect(item.followUpQuiz.correctIndex).toBeLessThan(item.followUpQuiz.options.length);
    }
  });
});
