import { describe, expect, it } from 'vitest';
import {
  buildBarFractionScript,
  buildBarFractionScriptObject,
  buildCountersBlocksScript,
  buildCountersBlocksScriptObject,
  gcd,
  lcm,
  sampleBarFraction,
  sampleCountersBlocks,
  simplifyFraction,
  solveBarFraction,
  solveCountersBlocks,
} from './numberAlgebraSolvers';

describe('Rational & number helpers', () => {
  it('computes gcd, lcm, and simplified exact fractions accurately', () => {
    expect(gcd(12, 18)).toBe(6);
    expect(lcm(6, 12)).toBe(12);
    expect(lcm(4, 6)).toBe(12);
    const f = simplifyFraction(6, 15);
    expect(f.num).toBe(2);
    expect(f.den).toBe(5);
    expect(f.text).toBe('2/5');
    expect(f.percentText).toBe('40%');
  });
});

describe('Engine 6: COUNTERS_BLOCKS_3D solver, sampler & script', () => {
  it('solves make_ten_add (9 + 6 = 15) with exact ten-frame transfer and pause flash', () => {
    const params = { mode: 'make_ten_add' as const, operandA: 9, operandB: 6 };
    const sol = solveCountersBlocks(params);
    expect(sol.result).toBe(15);
    expect(sol.hasRegrouping).toBe(true);
    expect(sol.needToTen).toBe(1);
    expect(sol.remAfterMakeTen).toBe(5);

    const midSample = sampleCountersBlocks(params, sol, 0.56);
    expect(midSample.tenCompletedFlash).toBe(true);
    expect(midSample.leftFrameSettled).toBe(10);
    expect(midSample.rightFrameSettled).toBe(5);

    const scriptObj = buildCountersBlocksScriptObject(params, sol, 'test_make10');
    expect(scriptObj.steps.length).toBe(4);
    expect(scriptObj.steps[1].to).toBeCloseTo(0.56);
    expect(scriptObj.steps[1].spotlight?.event).toBe(true);
    expect(scriptObj.steps.at(-1)?.to).toBe(1);
    expect(scriptObj.steps.at(-1)?.label.startsWith('✅')).toBe(true);
  });

  it('solves break_ten_sub (15 - 8 = 7) by splitting 15 into 10 and 5', () => {
    const params = { mode: 'break_ten_sub' as const, operandA: 15, operandB: 8 };
    const sol = solveCountersBlocks(params);
    expect(sol.result).toBe(7);
    expect(sol.hasRegrouping).toBe(true);
    expect(sol.onesPartA).toBe(5);
    expect(sol.leftAfterBreakTen).toBe(2);

    const midSample = sampleCountersBlocks(params, sol, 0.56);
    expect(midSample.tenCompletedFlash).toBe(true);
    expect(midSample.leftFrameSettled).toBe(2);
    expect(midSample.rightFrameSettled).toBe(5);

    const steps = buildCountersBlocksScript(params, sol);
    expect(steps.length).toBe(4);
    expect(steps.at(-1)?.text).toContain('7');
  });

  it('solves place_value_column carry addition (168 + 75 = 243) and zero-tens borrow subtraction (304 - 68 = 236)', () => {
    const addSol = solveCountersBlocks({
      mode: 'place_value_column',
      operandA: 168,
      operandB: 75,
      columnOperator: '+',
    });
    expect(addSol.result).toBe(243);
    expect(addSol.hasRegrouping).toBe(true);
    expect(addSol.columnDetail?.carryOnesToTens).toBe(1);
    expect(addSol.columnDetail?.carryTensToHundreds).toBe(1);
    expect(addSol.columnDetail?.digitsResult).toEqual({
      thousands: 0,
      hundreds: 2,
      tens: 4,
      ones: 3,
    });

    const subSol = solveCountersBlocks({
      mode: 'place_value_column',
      operandA: 304,
      operandB: 68,
      columnOperator: '-',
    });
    expect(subSol.result).toBe(236);
    expect(subSol.hasRegrouping).toBe(true);
    expect(subSol.columnDetail?.borrowFromTens).toBe(true);
    expect(subSol.columnDetail?.borrowFromHundreds).toBe(true);
    expect(subSol.columnDetail?.digitsResult).toEqual({
      thousands: 0,
      hundreds: 2,
      tens: 3,
      ones: 6,
    });

    const steps = buildCountersBlocksScript(
      { mode: 'place_value_column', operandA: 168, operandB: 75, columnOperator: '+' },
      addSol
    );
    expect(steps.length).toBe(4);
    expect(steps.every((s) => s.holdMs >= 2600)).toBe(true);
  });

  it('solves equal_division_plates with remainder (23 ÷ 5 = 4 plates ... 3 left) and exact division', () => {
    const remParams = {
      mode: 'equal_division_plates' as const,
      operandA: 23,
      operandB: 5,
      itemLabel: '苹果',
      containerLabel: '盘',
      unitLabel: '个',
    };
    const remSol = solveCountersBlocks(remParams);
    expect(remSol.quotient).toBe(4);
    expect(remSol.remainder).toBe(3);
    expect(remSol.remainder).toBeLessThan(remSol.operandB);

    const endSample = sampleCountersBlocks(remParams, remSol, 0.96);
    expect(endSample.completedPlates).toBe(4);
    expect(endSample.remainderFlash).toBe(true);
    expect(endSample.remainderFlyRatio).toBeGreaterThan(0.99);

    const remSteps = buildCountersBlocksScript(remParams, remSol);
    expect(remSteps.length).toBe(4);
    // Step 3 spotlights the remainder zone (row: 2)
    expect(remSteps[2].spotlight?.cells?.some((c) => c.row === 2)).toBe(true);

    const exactSol = solveCountersBlocks({
      mode: 'equal_division_plates',
      operandA: 20,
      operandB: 5,
    });
    expect(exactSol.quotient).toBe(4);
    expect(exactSol.remainder).toBe(0);
    expect(exactSol.hasRegrouping).toBe(false);

    // Custom recipient quantifier (e.g. 27 ÷ 3 = 9 只蚂蚁)
    const antParams = {
      mode: 'equal_division_plates' as const,
      operandA: 27,
      operandB: 3,
      itemLabel: '粮食',
      containerLabel: '只',
      unitLabel: '粒',
    };
    const antSol = solveCountersBlocks(antParams);
    const antSteps = buildCountersBlocksScript(antParams, antSol);
    expect(antSteps.at(-1)?.label).toContain('刚好分给 9 只');
    expect(antSteps.at(-1)?.formula).toBe('27 ÷ 3 = 9（只）');
  });

  it('keeps single-digit place_value_column (5 - 1 = 4) crisp with ones-only steps and zero tens/hundreds noise', () => {
    const simpleParams = {
      mode: 'place_value_column' as const,
      operandA: 5,
      operandB: 1,
      columnOperator: '-' as const,
      itemLabel: '纽扣',
      unitLabel: '个',
    };
    const sol = solveCountersBlocks(simpleParams);
    expect(sol.result).toBe(4);
    expect(sol.equationLines.join(' ')).not.toContain('十位');
    expect(sol.equationLines.join(' ')).not.toContain('百位');

    const steps = buildCountersBlocksScript(simpleParams, sol);
    expect(steps.length).toBe(3);
    for (const s of steps) {
      expect(s.label).not.toContain('十位');
      expect(s.label).not.toContain('汇总百位');
      expect(s.text).not.toContain('十位');
    }
  });
});

describe('Engine 7: BAR_FRACTION_3D solver, sampler & script', () => {
  it('solves sum_multiple orchard problem (共160棵, 桃比梨的3倍多20棵 -> 梨35, 桃125)', () => {
    const params = {
      mode: 'sum_diff_multiple' as const,
      sumDiffVariant: 'sum_multiple' as const,
      labelA: '梨树',
      labelB: '桃树',
      multiple: 3,
      extraOffset: 20,
      totalOrDiff: 160,
      unitLabel: '棵',
    };
    const sol = solveBarFraction(params);
    expect(sol.isValid).toBe(true);
    expect(sol.adjustedTotal).toBe(140);
    expect(sol.effectiveParts).toBe(4);
    expect(sol.unitValue).toBe(35);
    expect(sol.valueA).toBe(35);
    expect(sol.valueB).toBe(125);

    const detachSample = sampleBarFraction(params, sol, 0.45);
    expect(detachSample.offsetDetachRatio).toBeGreaterThan(0.99);

    const scriptObj = buildBarFractionScriptObject(params, sol, 'orchard');
    expect(scriptObj.steps.length).toBe(4);
    // Step 2 detaches +20 brick and spotlights row 2
    expect(scriptObj.steps[1].spotlight?.cells?.some((c) => c.row === 2)).toBe(true);
    expect(scriptObj.answerText).toContain('35');
    expect(scriptObj.answerText).toContain('125');
  });

  it('solves sum-difference (和差 m=1), diff_multiple (差倍), unit_rate (归一), and surplus_deficit (盈亏)', () => {
    // 和差: 共100本, 甲比乙多16本 -> 乙42, 甲58
    const sumDiffSol = solveBarFraction({
      mode: 'sum_diff_multiple',
      sumDiffVariant: 'sum_multiple',
      labelA: '乙',
      labelB: '甲',
      multiple: 1,
      extraOffset: 16,
      totalOrDiff: 100,
      unitLabel: '本',
    });
    expect(sumDiffSol.valueA).toBe(42);
    expect(sumDiffSol.valueB).toBe(58);

    // 差倍: 相差90棵, 3倍多20棵 -> (90-20)/(3-1) = 35, 125
    const diffMultSol = solveBarFraction({
      mode: 'sum_diff_multiple',
      sumDiffVariant: 'diff_multiple',
      multiple: 3,
      extraOffset: 20,
      totalOrDiff: 90,
    });
    expect(diffMultSol.effectiveParts).toBe(2);
    expect(diffMultSol.unitValue).toBe(35);
    expect(diffMultSol.valueB).toBe(125);

    // 归一: 3份135元 -> 5份225元
    const unitRateSol = solveBarFraction({
      mode: 'sum_diff_multiple',
      sumDiffVariant: 'unit_rate',
      partsA: 3,
      multiple: 5,
      totalOrDiff: 135,
      unitLabel: '元',
    });
    expect(unitRateSol.unitValue).toBe(45);
    expect(unitRateSol.valueB).toBe(225);

    // 盈亏: 每人5颗多12颗, 每人8颗少6颗 -> 6人, 42颗
    const sdSol = solveBarFraction({
      mode: 'sum_diff_multiple',
      sumDiffVariant: 'surplus_deficit',
      partsA: 5,
      multiple: 8,
      extraOffset: 12,
      secondOffset: -6,
      unitLabel: '颗',
    });
    expect(sdSol.unitValue).toBe(6);
    expect(sdSol.valueB).toBe(42);
  });

  it('solves unit_one_discovery (用去 2/5 剩 18 升 -> 原来 30 升) with layer spotlights', () => {
    const params = {
      mode: 'fraction_vessel_pie' as const,
      fractionVariant: 'unit_one_discovery' as const,
      numerator: 2,
      denominator: 5,
      knownPartAmount: 18,
      knownPartKind: 'remaining' as const,
      unitLabel: '升',
    };
    const sol = solveBarFraction(params);
    expect(sol.primaryFraction.text).toBe('2/5');
    expect(sol.complementOrResultFraction.text).toBe('3/5');
    expect(sol.unitPerTickAmount).toBe(6);
    expect(sol.wholeAmount).toBe(30);
    expect(sol.partAAmount).toBe(12);
    expect(sol.partBAmount).toBe(18);

    const steps = buildBarFractionScript(params, sol);
    expect(steps.length).toBe(4);
    expect(steps[2].spotlight?.faceIds).toContain(2);
    expect(steps.at(-1)?.text).toContain('30');
  });

  it('solves work_coop (甲6天、乙12天 -> 合做4天), fraction_add_sub (1/2 + 1/3 = 5/6), and ratio_split (2:3 of 250 = 100, 150)', () => {
    const coopParams = {
      mode: 'fraction_vessel_pie' as const,
      fractionVariant: 'work_coop' as const,
      workDaysA: 6,
      workDaysB: 12,
    };
    const coopSol = solveBarFraction(coopParams);
    expect(coopSol.complementOrResultFraction.text).toBe('1/4');
    expect(coopSol.coopDays).toBe(4);
    expect(coopSol.scaleSubdivisions).toBe(12);
    const coopSteps = buildBarFractionScript(coopParams, coopSol);
    expect(coopSteps.length).toBe(3);
    expect(coopSteps.at(-1)?.text).toContain('4');

    const fracAddSol = solveBarFraction({
      mode: 'fraction_vessel_pie',
      fractionVariant: 'fraction_add_sub',
      numerator: 1,
      denominator: 2,
      numeratorB: 1,
      denominatorB: 3,
      fractionOp: '+',
    });
    expect(fracAddSol.scaleSubdivisions).toBe(6);
    expect(fracAddSol.complementOrResultFraction.text).toBe('5/6');

    const ratioSol = solveBarFraction({
      mode: 'fraction_vessel_pie',
      fractionVariant: 'ratio_split',
      numerator: 2,
      denominator: 3,
      knownPartAmount: 250,
      unitLabel: '毫升',
    });
    expect(ratioSol.partAAmount).toBe(100);
    expect(ratioSol.partBAmount).toBe(150);
  });
});
