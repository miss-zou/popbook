import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CLOCK_TIME_MONEY_PRESETS,
  DEFAULT_PIE_PIGEONHOLE_PRESETS,
  DEFAULT_PROTRACTOR_SHADOW_PRESETS,
  buildClockTimeMoneyScript,
  buildClockTimeMoneyScriptObject,
  buildPiePigeonholeScript,
  buildPiePigeonholeScriptObject,
  buildProtractorShadowScript,
  buildProtractorShadowScriptObject,
  sampleClockTimeMoney,
  samplePiePigeonhole,
  sampleProtractorShadow,
  solveClockTimeMoney,
  solvePiePigeonhole,
  solveProtractorShadow,
} from './curriculumCompleteSolvers';
import { toSpokenText } from './spokenText';

const FORBIDDEN_SPOKEN_SYMBOLS = /[×÷+=<>≤≥⇔→⇒|｜【】「」()（）$^*_]/;

describe('Engine 14: CLOCK_TIME_MONEY_3D solver, sampler & spoken script', () => {
  it('1) solves elapsed_span (8:40 -> 9:25 = 45 min with 20 + 25 whole-hour bridge) & 1:12 gear angles', () => {
    const params = DEFAULT_CLOCK_TIME_MONEY_PRESETS.elapsed_840_to_925;
    const sol = solveClockTimeMoney(params);
    expect(sol.isValid).toBe(true);
    expect(sol.clockDetail?.elapsedMinutes).toBe(45);
    expect(sol.clockDetail?.crossesWholeHour).toBe(true);
    expect(sol.clockDetail?.minutesToBridge).toBe(20);
    expect(sol.clockDetail?.minutesAfterBridge).toBe(25);
    // 8:40 -> hour hand at 8*30 + 40*0.5 = 260 deg, minute hand at 240 deg
    expect(sol.clockDetail?.startHourDeg).toBeCloseTo(260, 4);
    expect(sol.clockDetail?.startMinuteDeg).toBeCloseTo(240, 4);

    const endSample = sampleClockTimeMoney(params, sol, 1);
    expect(endSample.currentElapsedMinutes).toBeCloseTo(45, 3);
    expect(endSample.sweptSectorDeg).toBeCloseTo(270, 3);
    expect(endSample.formulaLocked).toBe(true);

    const scriptObj = buildClockTimeMoneyScriptObject(params, sol, 'clock_840');
    expect(scriptObj.steps.length).toBe(3);
    expect(scriptObj.steps.at(-1)?.label.startsWith('✅')).toBe(true);
    for (const s of scriptObj.steps) {
      expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
    }
  });

  it('2) solves hands_angle at 3:30 accurately as 75° (not 90°, since hour hand walked +15°)', () => {
    const params = DEFAULT_CLOCK_TIME_MONEY_PRESETS.angle_330_75deg;
    const sol = solveClockTimeMoney(params);
    expect(sol.clockDetail?.hourExtraWalkDeg).toBe(15);
    expect(sol.clockDetail?.rawBaseAngleDeg).toBe(90);
    expect(sol.clockDetail?.acuteOrObtuseAngleDeg).toBe(75);

    const step1Sample = sampleClockTimeMoney(params, sol, 0.36);
    expect(step1Sample.currentMinuteDeg).toBeCloseTo(180, 4);
    expect(step1Sample.currentHourDeg).toBeCloseTo(90, 4);
    expect(step1Sample.sweptSectorDeg).toBeCloseTo(0, 4);

    const step2Sample = sampleClockTimeMoney(params, sol, 0.72);
    expect(step2Sample.currentMinuteDeg).toBeCloseTo(180, 4);
    expect(step2Sample.currentHourDeg).toBeCloseTo(105, 4);
    expect(step2Sample.sweptSectorDeg).toBeCloseTo(0, 4);

    const finalSample = sampleClockTimeMoney(params, sol, 1);
    expect(finalSample.currentMinuteDeg).toBeCloseTo(180, 4);
    expect(finalSample.currentHourDeg).toBeCloseTo(105, 4);
    expect(finalSample.sweptSectorDeg).toBeCloseTo(75, 4);

    const steps = buildClockTimeMoneyScript(params, sol);
    expect(steps.length).toBe(3);
    for (const s of steps) {
      expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
    }
  });

  it('3) solves RMB cash_change (pay 20元 for 16元8角 -> split 19元10角 -> change 3元2角) & unit_ladder', () => {
    const moneyParams = DEFAULT_CLOCK_TIME_MONEY_PRESETS.book_change_20_minus_16_8;
    const moneySol = solveClockTimeMoney(moneyParams);
    expect(moneySol.moneyDetail?.needsBorrowOneYuan).toBe(true);
    expect(moneySol.moneyDetail?.borrowedYuanLeft).toBe(19);
    expect(moneySol.moneyDetail?.borrowedJiaoPool).toBe(10);
    expect(moneySol.moneyDetail?.changeYuan).toBe(3);
    expect(moneySol.moneyDetail?.changeJiao).toBe(2);
    expect(moneySol.moneyDetail?.changeTotalJiao).toBe(32);

    const massParams = DEFAULT_CLOCK_TIME_MONEY_PRESETS.ladder_mass_ton_kg;
    const massSol = solveClockTimeMoney(massParams);
    expect(massSol.ladderDetail?.outputValue).toBe(3000);
    expect(massSol.ladderDetail?.multiplierOrDivisor).toBe(1000);

    const lenParams = DEFAULT_CLOCK_TIME_MONEY_PRESETS.ladder_length_m_cm;
    const lenSol = solveClockTimeMoney(lenParams);
    expect(lenSol.ladderDetail?.outputValue).toBe(400);

    for (const p of [moneyParams, massParams, lenParams]) {
      const steps = buildClockTimeMoneyScript(p);
      expect(steps.length).toBe(3);
      for (const s of steps) {
        expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
      }
    }
  });
});

describe('Engine 15: PROTRACTOR_SHADOW_3D solver, sampler & spoken script', () => {
  it('4) solves protractor_measure inner vs outer scale anti-misconception & perp_shortest', () => {
    const innerParams = DEFAULT_PROTRACTOR_SHADOW_PRESETS.protractor_inner_60;
    const innerSol = solveProtractorShadow(innerParams);
    expect(innerSol.protractorDetail?.scaleRingToRead).toBe('inner');
    expect(innerSol.protractorDetail?.wrongComplementDeg).toBe(120);
    expect(innerSol.protractorDetail?.angleClassLabel).toBe('锐角');

    const outerParams = DEFAULT_PROTRACTOR_SHADOW_PRESETS.protractor_outer_125;
    const outerSol = solveProtractorShadow(outerParams);
    expect(outerSol.protractorDetail?.scaleRingToRead).toBe('outer');
    expect(outerSol.protractorDetail?.wrongComplementDeg).toBe(55);
    expect(outerSol.protractorDetail?.angleClassLabel).toBe('钝角');

    const perpParams = DEFAULT_PROTRACTOR_SHADOW_PRESETS.perp_distance_shortest;
    const perpSol = solveProtractorShadow(perpParams);
    expect(perpSol.protractorDetail?.perpHeightCm).toBe(4);
    expect(Math.min(...(perpSol.protractorDetail?.slantedLengthsCm ?? []))).toBe(4);

    for (const p of [innerParams, outerParams, perpParams]) {
      const steps = buildProtractorShadowScript(p);
      expect(steps.length).toBe(3);
      for (const s of steps) {
        expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
      }
    }
  });

  it('5) solves all 3 Grade-6 composite_shadow models: 0.86r², 1.14r², and 0.57r² leaf_overlap', () => {
    // 1. square_minus_circle: r=4 -> square=64, circle=50.24, shadow=13.76 (0.86 * 16)
    const sqMinusCir = solveProtractorShadow(
      DEFAULT_PROTRACTOR_SHADOW_PRESETS.shadow_square_minus_circle
    );
    expect(sqMinusCir.shadowDetail?.squareAreaCm2).toBe(64);
    expect(sqMinusCir.shadowDetail?.circleOrSectorSumAreaCm2).toBeCloseTo(50.24, 3);
    expect(sqMinusCir.shadowDetail?.shadowAreaCm2).toBeCloseTo(13.76, 3);
    expect(sqMinusCir.shadowDetail?.coeffR2).toBeCloseTo(0.86, 3);

    // 2. circle_minus_square: r=5 -> circle=78.5, inner square=2*25=50, shadow=28.5 (1.14 * 25)
    const cirMinusSq = solveProtractorShadow(
      DEFAULT_PROTRACTOR_SHADOW_PRESETS.shadow_circle_minus_square
    );
    expect(cirMinusSq.shadowDetail?.circleOrSectorSumAreaCm2).toBeCloseTo(78.5, 3);
    expect(cirMinusSq.shadowDetail?.squareAreaCm2).toBe(50);
    expect(cirMinusSq.shadowDetail?.shadowAreaCm2).toBeCloseTo(28.5, 3);
    expect(cirMinusSq.shadowDetail?.coeffR2).toBeCloseTo(1.14, 3);

    // 3. leaf_overlap: r=4 -> two quarter-circles=25.12, square=16, leaf=9.12 (0.57 * 16)
    const leafSol = solveProtractorShadow(
      DEFAULT_PROTRACTOR_SHADOW_PRESETS.shadow_leaf_overlap
    );
    expect(leafSol.shadowDetail?.circleOrSectorSumAreaCm2).toBeCloseTo(25.12, 3);
    expect(leafSol.shadowDetail?.squareAreaCm2).toBe(16);
    expect(leafSol.shadowDetail?.shadowAreaCm2).toBeCloseTo(9.12, 3);
    expect(leafSol.shadowDetail?.coeffR2).toBeCloseTo(0.57, 3);

    const endSample = sampleProtractorShadow(
      DEFAULT_PROTRACTOR_SHADOW_PRESETS.shadow_leaf_overlap,
      leafSol,
      1
    );
    expect(endSample.cutoutSubtractRatio).toBe(1);
    expect(endSample.shadowGlowRatio).toBe(1);

    for (const p of [
      DEFAULT_PROTRACTOR_SHADOW_PRESETS.shadow_square_minus_circle,
      DEFAULT_PROTRACTOR_SHADOW_PRESETS.shadow_circle_minus_square,
      DEFAULT_PROTRACTOR_SHADOW_PRESETS.shadow_leaf_overlap,
    ]) {
      const scriptObj = buildProtractorShadowScriptObject(p);
      expect(scriptObj.steps.length).toBe(3);
      for (const s of scriptObj.steps) {
        expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
      }
    }
  });

  it('6) solves scale_map (4.5 cm at 1:2,000,000 -> 9,000,000 cm -> 5-zero shift -> 90 km)', () => {
    const params = DEFAULT_PROTRACTOR_SHADOW_PRESETS.scale_city_2m;
    const sol = solveProtractorShadow(params);
    expect(sol.scaleDetail?.zerosToShift).toBe(5);
    expect(sol.scaleDetail?.oneCmRepresentsTarget).toBe(20);
    expect(sol.scaleDetail?.actualDistanceCm).toBe(9000000);
    expect(sol.scaleDetail?.actualDistanceTarget).toBe(90);

    const steps = buildProtractorShadowScript(params, sol);
    expect(steps.length).toBe(3);
    for (const s of steps) {
      expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
    }
  });
});

describe('Engine 16: PIE_PIGEONHOLE_3D solver, sampler & spoken script', () => {
  it('7) solves sector_pie_chart (30% = 12 people -> total = 40, central angle = 108°)', () => {
    const params = DEFAULT_PIE_PIGEONHOLE_PRESETS.sports_sector_pie;
    const sol = solvePiePigeonhole(params);
    expect(sol.pieDetail?.totalCount).toBe(40);
    expect(sol.pieDetail?.knownSlice.centralAngleDeg).toBe(108);
    expect(sol.pieDetail?.slices[1].count).toBe(10); // 25% of 40 = 10

    const scriptObj = buildPiePigeonholeScriptObject(params, sol, 'pie_sports');
    expect(scriptObj.steps.length).toBe(3);
    for (const s of scriptObj.steps) {
      expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
    }
  });

  it('8) solves pigeonhole_drawer (7 books in 3 drawers -> 7÷3=2...1 -> 2+1=3; 11 in 4 -> 2+1=3, NOT 2+3!)', () => {
    const sol7 = solvePiePigeonhole(DEFAULT_PIE_PIGEONHOLE_PRESETS.books_7_in_3_drawers);
    expect(sol7.pigeonholeDetail?.quotientFloor).toBe(2);
    expect(sol7.pigeonholeDetail?.remainder).toBe(1);
    expect(sol7.pigeonholeDetail?.atLeastMaxInOne).toBe(3);
    expect(sol7.pigeonholeDetail?.drawerFinalCounts).toEqual([3, 2, 2]);

    // Crucial anti-trap check: 11 pigeons into 4 cages -> 11 ÷ 4 = 2 ... 3 -> at least 2 + 1 = 3 (NOT 2 + 3 = 5!)
    const sol11 = solvePiePigeonhole(DEFAULT_PIE_PIGEONHOLE_PRESETS.pigeons_11_in_4_cages);
    expect(sol11.pigeonholeDetail?.quotientFloor).toBe(2);
    expect(sol11.pigeonholeDetail?.remainder).toBe(3);
    expect(sol11.pigeonholeDetail?.atLeastMaxInOne).toBe(3);
    expect(sol11.pigeonholeDetail?.drawerFinalCounts).toEqual([3, 3, 3, 2]);

    const endSample = samplePiePigeonhole(
      DEFAULT_PIE_PIGEONHOLE_PRESETS.books_7_in_3_drawers,
      sol7,
      1
    );
    expect(endSample.baseEvenPlaceRatio).toBe(1);
    expect(endSample.remainderHoverFlyRatio).toBe(1);

    for (const p of [
      DEFAULT_PIE_PIGEONHOLE_PRESETS.books_7_in_3_drawers,
      DEFAULT_PIE_PIGEONHOLE_PRESETS.pigeons_11_in_4_cages,
    ]) {
      const steps = buildPiePigeonholeScript(p);
      expect(steps.length).toBe(3);
      for (const s of steps) {
        expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
      }
    }
  });

  it('9) solves prime_cycle_mod for both cycle_remainder (26th & exact multiple 24th) and prime_factor_blocks (24 = 2×2×2×3)', () => {
    const cyc26 = solvePiePigeonhole(DEFAULT_PIE_PIGEONHOLE_PRESETS.lamps_cycle_26th);
    expect(cyc26.cycleDetail?.fullGroups).toBe(6);
    expect(cyc26.cycleDetail?.remainder).toBe(2);
    expect(cyc26.cycleDetail?.landedLabel).toBe('黄灯');

    const cyc24 = solvePiePigeonhole({
      ...DEFAULT_PIE_PIGEONHOLE_PRESETS.lamps_cycle_26th,
      targetIndexN: 24,
    });
    expect(cyc24.cycleDetail?.remainder).toBe(0);
    expect(cyc24.cycleDetail?.landedLabel).toBe('绿灯'); // last item of period 4!

    const pf24 = solvePiePigeonhole(DEFAULT_PIE_PIGEONHOLE_PRESETS.prime_factors_24);
    expect(pf24.primeDetail?.primeFactors).toEqual([2, 2, 2, 3]);
    expect(pf24.primeDetail?.factorExpression).toBe('24 = 2 × 2 × 2 × 3');
    expect(pf24.primeDetail?.divisibleBy2).toBe(true);
    expect(pf24.primeDetail?.divisibleBy3).toBe(true);
    expect(pf24.primeDetail?.divisibleBy5).toBe(false);

    for (const p of [
      DEFAULT_PIE_PIGEONHOLE_PRESETS.lamps_cycle_26th,
      DEFAULT_PIE_PIGEONHOLE_PRESETS.prime_factors_24,
    ]) {
      const steps = buildPiePigeonholeScript(p);
      expect(steps.length).toBe(3);
      for (const s of steps) {
        expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
      }
    }
  });
});
