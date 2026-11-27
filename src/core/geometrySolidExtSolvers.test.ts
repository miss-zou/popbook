import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLANE_MORPHER_PRESETS,
  DEFAULT_VOXEL_CONTAINER_PRESETS,
  buildPlaneMorpherScript,
  buildPlaneMorpherScriptObject,
  buildVoxelContainerScript,
  buildVoxelContainerScriptObject,
  samplePlaneMorpher,
  sampleVoxelContainer,
  solvePlaneMorpher,
  solveVoxelContainer,
} from './geometrySolidExtSolvers';
import { toSpokenText } from './spokenText';

const FORBIDDEN_SPOKEN_SYMBOLS = /[×÷+=<>≤≥⇔→⇒|｜【】「」()（）$^*_]/;

describe('Engine 10: PLANE_MORPHER_3D solver, sampler & spoken script', () => {
  it('1) solves parallelogram_cut (a=8, h=5, offset=3 -> S=40, slant=sqrt(34)) and animates cut+translate', () => {
    const params = DEFAULT_PLANE_MORPHER_PRESETS.parallelogram_classic;
    const sol = solvePlaneMorpher(params);
    expect(sol.isValid).toBe(true);
    expect(sol.parallelogramDetail?.areaSqCm).toBe(40);
    expect(sol.parallelogramDetail?.rectPerimeterCm).toBe(26);
    expect(sol.parallelogramDetail?.parallelogramPerimeterCm).toBeGreaterThan(26);

    const mid = samplePlaneMorpher(params, sol, 0.53);
    expect(mid.altitudeLineRatio).toBeGreaterThan(0.99);
    expect(mid.cutLiftRatio).toBeGreaterThan(0.99);

    const end = samplePlaneMorpher(params, sol, 1);
    expect(end.translateJoinRatio).toBe(1);
    expect(end.formulaLocked).toBe(true);

    const scriptObj = buildPlaneMorpherScriptObject(params, sol, 'para_cut');
    expect(scriptObj.steps.length).toBe(3);
    expect(scriptObj.steps.at(-1)?.label.startsWith('✅')).toBe(true);
    for (const s of scriptObj.steps) {
      expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
    }
  });

  it('2) solves triangle_trapezoid_double for both triangle (8*5/2 = 20) and trapezoid ((4+8)*5/2 = 30)', () => {
    const triParams = DEFAULT_PLANE_MORPHER_PRESETS.triangle_double;
    const triSol = solvePlaneMorpher(triParams);
    expect(triSol.doubleDetail?.combinedParallelogramAreaSqCm).toBe(40);
    expect(triSol.doubleDetail?.singleAreaSqCm).toBe(20);

    const trapParams = DEFAULT_PLANE_MORPHER_PRESETS.trapezoid_double;
    const trapSol = solvePlaneMorpher(trapParams);
    expect(trapSol.doubleDetail?.combinedBaseCm).toBe(12);
    expect(trapSol.doubleDetail?.combinedParallelogramAreaSqCm).toBe(60);
    expect(trapSol.doubleDetail?.singleAreaSqCm).toBe(30);

    const rotSample = samplePlaneMorpher(trapParams, trapSol, 0.65);
    expect(rotSample.rotate180Rad).toBeCloseTo(Math.PI, 3);

    for (const p of [triParams, trapParams]) {
      const steps = buildPlaneMorpherScript(p);
      expect(steps.length).toBe(3);
      for (const s of steps) {
        expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
      }
    }
  });

  it('3) solves circle_sectors_rect (16 sectors, r=6 -> πr=18.84, S=113.04) and annulus (R=6, r=4 -> S=62.8)', () => {
    const diskParams = DEFAULT_PLANE_MORPHER_PRESETS.circle_16_sectors;
    const diskSol = solvePlaneMorpher(diskParams);
    expect(diskSol.circleDetail?.sectorCount).toBe(16);
    expect(diskSol.circleDetail?.halfCircumferenceCm).toBeCloseTo(18.84, 3);
    expect(diskSol.circleDetail?.areaSqCm).toBeCloseTo(113.04, 3);

    const endSample = samplePlaneMorpher(diskParams, diskSol, 1);
    expect(endSample.sliceSectorsRatio).toBe(1);
    expect(endSample.unrollArcRatio).toBe(1);
    expect(endSample.interlockTeethRatio).toBe(1);

    const ringParams = DEFAULT_PLANE_MORPHER_PRESETS.circle_annulus;
    const ringSol = solvePlaneMorpher(ringParams);
    expect(ringSol.circleDetail?.isAnnulus).toBe(true);
    expect(ringSol.circleDetail?.areaSqCm).toBeCloseTo(62.8, 3);

    for (const p of [diskParams, ringParams]) {
      const steps = buildPlaneMorpherScript(p);
      expect(steps.length).toBe(3);
      for (const s of steps) {
        expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
      }
    }
  });

  it('4) solves angle_sum_180 (65° + 45° + 70° = 180°) across acute, right, and obtuse triangles', () => {
    const params = DEFAULT_PLANE_MORPHER_PRESETS.triangle_angle_180;
    const sol = solvePlaneMorpher(params);
    expect(sol.angleSumDetail?.angleCDeg).toBe(70);
    expect(sol.angleSumDetail?.sumDeg).toBe(180);
    expect(sol.angleSumDetail?.triangleTypeLabel).toBe('锐角三角形');

    const obtuseSol = solvePlaneMorpher({
      mode: 'angle_sum_180',
      angleADeg: 110,
      angleBDeg: 30,
    });
    expect(obtuseSol.angleSumDetail?.angleCDeg).toBe(40);
    expect(obtuseSol.angleSumDetail?.triangleTypeLabel).toBe('钝角三角形');

    const endSample = samplePlaneMorpher(params, sol, 1);
    expect(endSample.convergeVertexRatio).toBe(1);

    const steps = buildPlaneMorpherScript(params, sol);
    expect(steps.length).toBe(3);
    for (const s of steps) {
      expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
    }
  });
});

describe('Engine 11: VOXEL_CONTAINER_3D solver, sampler & spoken script', () => {
  it('5) solves voxel_three_views projections and hidden cube counting accurately', () => {
    const params = DEFAULT_VOXEL_CONTAINER_PRESETS.three_views_building;
    const sol = solveVoxelContainer(params);
    // Grid: [[3,1,2],[2,1,1],[1,0,1]] -> total = 12, visibleTop = 8, hidden = 4
    // Front col maxes: [3, 1, 2] -> 6; Left row maxes: [3, 2, 1] -> 6
    expect(sol.threeViewsDetail?.totalVoxels).toBe(12);
    expect(sol.threeViewsDetail?.visibleTopCount).toBe(8);
    expect(sol.threeViewsDetail?.hiddenUnderneathCount).toBe(4);
    expect(sol.threeViewsDetail?.frontViewCols).toEqual([3, 1, 2]);
    expect(sol.threeViewsDetail?.leftViewRows).toEqual([3, 2, 1]);
    expect(sol.threeViewsDetail?.frontSquareCount).toBe(6);
    expect(sol.threeViewsDetail?.leftSquareCount).toBe(6);
    expect(sol.threeViewsDetail?.topSquareCount).toBe(8);
    expect(sol.threeViewsDetail?.layerCounts).toEqual([8, 3, 1]);

    const endSample = sampleVoxelContainer(params, sol, 1);
    expect(endSample.frontProjectRatio).toBe(1);
    expect(endSample.leftProjectRatio).toBe(1);
    expect(endSample.topProjectRatio).toBe(1);
    expect(endSample.layerXraySpread).toBe(1);

    const scriptObj = buildVoxelContainerScriptObject(params, sol, 'voxels');
    expect(scriptObj.steps.length).toBe(3);
    for (const s of scriptObj.steps) {
      expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
    }
  });

  it('6) solves cuboid_measure (4x3x2 -> V=24, S=52, edgeSum=36) and layer-by-layer filling', () => {
    const params = DEFAULT_VOXEL_CONTAINER_PRESETS.cuboid_unit_fill;
    const sol = solveVoxelContainer(params);
    expect(sol.cuboidDetail?.perLayerCount).toBe(12);
    expect(sol.cuboidDetail?.volumeCm3).toBe(24);
    expect(sol.cuboidDetail?.surfaceAreaCm2).toBe(52);
    expect(sol.cuboidDetail?.edgeSumCm).toBe(36);

    const layerSample = sampleVoxelContainer(params, sol, 0.54);
    expect(layerSample.placedCubesCount).toBe(12);
    const fullSample = sampleVoxelContainer(params, sol, 0.9);
    expect(fullSample.placedCubesCount).toBe(24);

    const steps = buildVoxelContainerScript(params, sol);
    expect(steps.length).toBe(3);
    for (const s of steps) {
      expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
    }
  });

  it('7) solves water_displacement (10x8 tank, h1=6, stone=160 -> Δh=2, h2=8) and cylindrical tank', () => {
    const params = DEFAULT_VOXEL_CONTAINER_PRESETS.archimedes_stone;
    const sol = solveVoxelContainer(params);
    expect(sol.displacementDetail?.baseAreaCm2).toBe(80);
    expect(sol.displacementDetail?.deltaHeightCm).toBe(2);
    expect(sol.displacementDetail?.finalWaterHeightCm).toBe(8);

    const startSample = sampleVoxelContainer(params, sol, 0.05);
    expect(startSample.currentWaterHeightCm).toBeCloseTo(6, 3);
    const endSample = sampleVoxelContainer(params, sol, 1);
    expect(endSample.currentWaterHeightCm).toBeCloseTo(8, 3);
    expect(endSample.highlightDeltaBandRatio).toBe(1);

    const cylSol = solveVoxelContainer({
      mode: 'water_displacement',
      tankShape: 'cylinder',
      tankRadiusCm: 5,
      tankMaxHeightCm: 15,
      initialWaterHeightCm: 5,
      stoneVolumeCm3: 157,
      piApprox: 3.14,
    });
    expect(cylSol.displacementDetail?.baseAreaCm2).toBeCloseTo(78.5, 3);
    expect(cylSol.displacementDetail?.deltaHeightCm).toBeCloseTo(2, 3);

    const steps = buildVoxelContainerScript(params, sol);
    expect(steps.length).toBe(3);
    for (const s of steps) {
      expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
    }
  });

  it('8) solves cone_cylinder_pour (r=3, h=9 -> Vcyl=254.34, Vcone=84.78) across 3 distinct pours (1/3 -> 2/3 -> 3/3)', () => {
    const params = DEFAULT_VOXEL_CONTAINER_PRESETS.cone_pour_three_times;
    const sol = solveVoxelContainer(params);
    expect(sol.conePourDetail?.baseAreaCm2).toBeCloseTo(28.26, 3);
    expect(sol.conePourDetail?.cylinderVolumeCm3).toBeCloseTo(254.34, 3);
    expect(sol.conePourDetail?.coneVolumeCm3).toBeCloseTo(84.78, 3);
    expect(sol.conePourDetail?.pourLevelsCm).toEqual([3, 6, 9]);

    const afterPour1 = sampleVoxelContainer(params, sol, 0.39);
    expect(afterPour1.completedPours).toBe(1);
    expect(afterPour1.cylinderFillRatio).toBeCloseTo(1 / 3, 2);

    const afterPour2 = sampleVoxelContainer(params, sol, 0.67);
    expect(afterPour2.completedPours).toBe(2);
    expect(afterPour2.cylinderFillRatio).toBeCloseTo(2 / 3, 2);

    const afterPour3 = sampleVoxelContainer(params, sol, 1);
    expect(afterPour3.completedPours).toBe(3);
    expect(afterPour3.cylinderFillRatio).toBeCloseTo(1, 3);

    const steps = buildVoxelContainerScript(params, sol);
    expect(steps.length).toBe(3);
    for (const s of steps) {
      expect(toSpokenText(s.text)).not.toMatch(FORBIDDEN_SPOKEN_SYMBOLS);
    }
  });
});
