import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BALANCE_LOGIC_PRESETS,
  DEFAULT_MOTION_EXTENDED_PRESETS,
  buildBalanceLogicScript,
  buildBalanceLogicScriptObject,
  buildMotionExtendedScript,
  buildMotionExtendedScriptObject,
  sampleBalanceLogic,
  sampleMotionExtended,
  solveBalanceLogic,
  solveMotionExtended,
} from './logicMotionExtSolvers';
import { toSpokenText } from './spokenText';

const FORBIDDEN_SPOKEN_SYMBOLS = /[×÷+=<>≤≥⇔→⇒|｜【】「」()（）$^*_]/;

describe('Engine 8: BALANCE_LOGIC_3D solver, sampler & spoken script', () => {
  it('1) solves equation_scale one-side (3x + 5 = 20 -> x = 5) and both-sides (4x + 2 = 2x + 14 -> x = 6)', () => {
    const oneSideParams = DEFAULT_BALANCE_LOGIC_PRESETS.eq_one_side;
    const oneSideSol = solveBalanceLogic(oneSideParams);
    expect(oneSideSol.isValid).toBe(true);
    expect(oneSideSol.equationDetail?.removedX).toBe(0);
    expect(oneSideSol.equationDetail?.removedConst).toBe(5);
    expect(oneSideSol.equationDetail?.netXCoeff).toBe(3);
    expect(oneSideSol.equationDetail?.netConst).toBe(15);
    expect(oneSideSol.equationDetail?.xValue).toBe(5);

    const bothSidesParams = DEFAULT_BALANCE_LOGIC_PRESETS.eq_both_sides;
    const bothSidesSol = solveBalanceLogic(bothSidesParams);
    expect(bothSidesSol.isValid).toBe(true);
    expect(bothSidesSol.equationDetail?.removedX).toBe(2);
    expect(bothSidesSol.equationDetail?.removedConst).toBe(2);
    expect(bothSidesSol.equationDetail?.netXCoeff).toBe(2);
    expect(bothSidesSol.equationDetail?.netConst).toBe(12);
    expect(bothSidesSol.equationDetail?.xValue).toBe(6);

    const midSample = sampleBalanceLogic(bothSidesParams, bothSidesSol, 0.52);
    expect(midSample.cancelXRatio).toBeGreaterThan(0.99);
    // Beam wobbles gently while removing constant weights, then settles flat at 1.0
    expect(Math.abs(midSample.beamTiltRad)).toBeGreaterThan(0);
    const endSample = sampleBalanceLogic(bothSidesParams, bothSidesSol, 1);
    expect(endSample.beamTiltRad).toBe(0);
    expect(endSample.revealSingleX).toBe(true);

    const scriptObj = buildBalanceLogicScriptObject(bothSidesParams, bothSidesSol, 'eq_both');
    expect(scriptObj.steps.length).toBe(4);
    expect(scriptObj.steps.at(-1)?.label.startsWith('✅')).toBe(true);
    for (const step of scriptObj.steps) {
      const spoken = toSpokenText(step.text);
      expect(spoken.length).toBeGreaterThan(10);
      expect(spoken).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
    }
  });

  it('2) solves chicken_rabbit (8 heads, 26 legs -> 5 rabbits, 3 chickens) with step-by-step leg addition', () => {
    const params = DEFAULT_BALANCE_LOGIC_PRESETS.chicken_rabbit_classic;
    const sol = solveBalanceLogic(params);
    expect(sol.isValid).toBe(true);
    expect(sol.chickenRabbitDetail?.assumedAllALegs).toBe(16);
    expect(sol.chickenRabbitDetail?.missingLegs).toBe(10);
    expect(sol.chickenRabbitDetail?.legsGainPerSwap).toBe(2);
    expect(sol.chickenRabbitDetail?.countB).toBe(5);
    expect(sol.chickenRabbitDetail?.countA).toBe(3);

    const assumeSample = sampleBalanceLogic(params, sol, 0.33);
    expect(assumeSample.assumeBaseLegsRatio).toBeGreaterThan(0.99);
    expect(assumeSample.upgradedCount).toBe(0);

    const endSample = sampleBalanceLogic(params, sol, 1);
    expect(endSample.upgradedCount).toBe(5);

    const steps = buildBalanceLogicScript(params, sol);
    expect(steps.length).toBe(3);
    expect(steps.at(-1)?.text).toContain('5');
    expect(steps.at(-1)?.text).toContain('3');
    for (const step of steps) {
      expect(toSpokenText(step.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
    }
  });

  it('3) solves tree_planting across both_ends, one_end (closed pond), neither_end, and road bothSides', () => {
    const bothEnds = solveBalanceLogic(DEFAULT_BALANCE_LOGIC_PRESETS.tree_both_ends);
    expect(bothEnds.treePlantingDetail?.intervals).toBe(4);
    expect(bothEnds.treePlantingDetail?.treesPerSide).toBe(5);
    expect(bothEnds.treePlantingDetail?.totalTrees).toBe(5);

    const pond = solveBalanceLogic(DEFAULT_BALANCE_LOGIC_PRESETS.tree_closed_pond);
    expect(pond.treePlantingDetail?.isClosedLoop).toBe(true);
    expect(pond.treePlantingDetail?.intervals).toBe(6);
    expect(pond.treePlantingDetail?.totalTrees).toBe(6);

    const neither = solveBalanceLogic(DEFAULT_BALANCE_LOGIC_PRESETS.tree_neither_end);
    expect(neither.treePlantingDetail?.intervals).toBe(4);
    expect(neither.treePlantingDetail?.totalTrees).toBe(3);

    const bothSidesRoad = solveBalanceLogic({
      mode: 'tree_planting',
      treeVariant: 'both_ends',
      totalLengthM: 20,
      intervalLengthM: 5,
      bothSides: true,
    });
    expect(bothSidesRoad.treePlantingDetail?.totalTrees).toBe(10);

    const sampleMid = sampleBalanceLogic(DEFAULT_BALANCE_LOGIC_PRESETS.tree_both_ends, bothEnds, 0.5);
    expect(sampleMid.revealedIntervals).toBe(4);

    for (const p of [
      DEFAULT_BALANCE_LOGIC_PRESETS.tree_both_ends,
      DEFAULT_BALANCE_LOGIC_PRESETS.tree_closed_pond,
      DEFAULT_BALANCE_LOGIC_PRESETS.tree_neither_end,
    ]) {
      const steps = buildBalanceLogicScript(p);
      expect(steps.length).toBe(3);
      for (const s of steps) {
        expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
      }
    }
  });
});

describe('Engine 9: MOTION_EXTENDED_3D solver, sampler & spoken script', () => {
  it('4) solves train_bridge (300m bridge + 120m train at 20m/s -> 420m, 21s) and pauses when head exits bridge', () => {
    const params = DEFAULT_MOTION_EXTENDED_PRESETS.train_bridge_classic;
    const sol = solveMotionExtended(params);
    expect(sol.trainBridgeDetail?.totalPassDistanceM).toBe(420);
    expect(sol.trainBridgeDetail?.passTimeS).toBe(21);

    const headExitProg = 300 / 420;
    const midSample = sampleMotionExtended(params, sol, headExitProg);
    expect(midSample.trainHeadX).toBeCloseTo(300, 3);
    expect(midSample.trainTailX).toBeCloseTo(180, 3);
    expect(midSample.tailClearedFlag).toBe(false);

    const endSample = sampleMotionExtended(params, sol, 1);
    expect(endSample.trainHeadX).toBeCloseTo(420, 3);
    expect(endSample.trainTailX).toBeCloseTo(300, 3);
    expect(endSample.tailClearedFlag).toBe(true);

    const scriptObj = buildMotionExtendedScriptObject(params, sol, 'train_bridge');
    expect(scriptObj.steps.length).toBe(4);
    expect(scriptObj.steps[1].to).toBeCloseTo(headExitProg, 3);
    for (const s of scriptObj.steps) {
      expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
    }
  });

  it('5) solves boat_river downstream, upstream, and round_trip (72km, boat 15, water 3 -> 4h + 6h = 10h)', () => {
    const roundParams = DEFAULT_MOTION_EXTENDED_PRESETS.boat_round_trip;
    const roundSol = solveMotionExtended(roundParams);
    expect(roundSol.boatRiverDetail?.downstreamSpeedKmh).toBe(18);
    expect(roundSol.boatRiverDetail?.upstreamSpeedKmh).toBe(12);
    expect(roundSol.boatRiverDetail?.downstreamTimeH).toBe(4);
    expect(roundSol.boatRiverDetail?.upstreamTimeH).toBe(6);
    expect(roundSol.boatRiverDetail?.totalTimeH).toBe(10);

    const turnSample = sampleMotionExtended(roundParams, roundSol, 0.46);
    expect(turnSample.boatPosKm).toBeCloseTo(72, 3);
    const backSample = sampleMotionExtended(roundParams, roundSol, 0.8);
    expect(backSample.inReturnUpstreamLeg).toBe(true);
    expect(backSample.boatHeadingDir).toBe(-1);

    const upSol = solveMotionExtended({
      mode: 'boat_river',
      boatTripMode: 'upstream',
      riverDistanceKm: 48,
      boatStillSpeedKmh: 16,
      waterSpeedKmh: 4,
    });
    expect(upSol.boatRiverDetail?.totalTimeH).toBe(4);

    for (const p of [
      roundParams,
      { mode: 'boat_river' as const, boatTripMode: 'downstream' as const },
      { mode: 'boat_river' as const, boatTripMode: 'upstream' as const },
    ]) {
      const steps = buildMotionExtendedScript(p);
      for (const s of steps) {
        expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
      }
    }
  });

  it('6) solves circular_track opposite_meet (400m / (85+75) = 2.5 min) and same_dir_pursuit (400m / (100-60) = 10 min)', () => {
    const meetParams = DEFAULT_MOTION_EXTENDED_PRESETS.circular_opposite_meet;
    const meetSol = solveMotionExtended(meetParams);
    expect(meetSol.circularTrackDetail?.relativeSpeedMPerMin).toBe(160);
    expect(meetSol.circularTrackDetail?.eventTimeMin).toBeCloseTo(2.5, 5);

    const pursuitParams = DEFAULT_MOTION_EXTENDED_PRESETS.circular_same_pursuit;
    const pursuitSol = solveMotionExtended(pursuitParams);
    expect(pursuitSol.circularTrackDetail?.relativeSpeedMPerMin).toBe(40);
    expect(pursuitSol.circularTrackDetail?.eventTimeMin).toBe(10);
    expect(pursuitSol.circularTrackDetail?.distAM).toBe(1000);
    expect(pursuitSol.circularTrackDetail?.distBM).toBe(600);

    const pursuitEnd = sampleMotionExtended(pursuitParams, pursuitSol, 1);
    expect(pursuitEnd.lapsA - pursuitEnd.lapsB).toBeCloseTo(1, 5);
    expect(pursuitEnd.hasMetOrCaught).toBe(true);

    for (const p of [meetParams, pursuitParams]) {
      const steps = buildMotionExtendedScript(p);
      expect(steps.length).toBe(3);
      for (const s of steps) {
        expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
      }
    }
  });

  it('7) solves staggered_turnback head_start_meet (590m, A 70 * 2min = 140m, rem 450 / 150 = 3min) and turnback_meet', () => {
    const hsParams = DEFAULT_MOTION_EXTENDED_PRESETS.staggered_head_start;
    const hsSol = solveMotionExtended(hsParams);
    expect(hsSol.staggeredDetail?.soloDistanceAM).toBe(140);
    expect(hsSol.staggeredDetail?.remainingCoDistanceM).toBe(450);
    expect(hsSol.staggeredDetail?.coWalkTimeMin).toBe(3);
    expect(hsSol.staggeredDetail?.totalElapsedMin).toBe(5);
    expect(hsSol.staggeredDetail?.meetPosFromLeftM).toBe(350);

    const soloEnd = sampleMotionExtended(hsParams, hsSol, 0.38);
    expect(soloEnd.inSoloPhase).toBe(true);
    expect(soloEnd.posAM).toBeCloseTo(140, 3);
    expect(soloEnd.posBM).toBeCloseTo(590, 3);

    const meetEnd = sampleMotionExtended(hsParams, hsSol, 1);
    expect(meetEnd.posAM).toBeCloseTo(350, 3);
    expect(meetEnd.posBM).toBeCloseTo(350, 3);

    const tbParams = DEFAULT_MOTION_EXTENDED_PRESETS.staggered_turnback_meet;
    const tbSol = solveMotionExtended(tbParams);
    // 450 * 2 / (90 + 60) = 900 / 150 = 6 min; B at 360m, A walked 540m (90m back from right end -> 360m)
    expect(tbSol.staggeredDetail?.totalElapsedMin).toBe(6);
    expect(tbSol.staggeredDetail?.meetPosFromLeftM).toBe(360);

    const tbEnd = sampleMotionExtended(tbParams, tbSol, 1);
    expect(tbEnd.hasTurnedBackA).toBe(true);
    expect(tbEnd.posAM).toBeCloseTo(360, 3);
    expect(tbEnd.posBM).toBeCloseTo(360, 3);

    for (const p of [hsParams, tbParams]) {
      const steps = buildMotionExtendedScript(p);
      expect(steps.length).toBe(3);
      for (const s of steps) {
        expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
      }
    }
  });
});
