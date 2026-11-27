import { describe, expect, it } from 'vitest';
import {
  sampleLinearMotion,
  solveCubeNet,
  solveGridFold,
  solveLinearMotion,
  solveSolidSlice,
} from './solvers';
import { buildLiveNarration } from './narrator';
import { POPBOOK_LIBRARY } from '../data/bsdb_library';

describe('Popbook Deterministic Solvers & Live Narration Consistency', () => {
  it('verifies 4-col grid folding: moving cell to col 3 updates BOTH solver AND Act 1 grading + Act 3 subtitle', () => {
    const item = POPBOOK_LIBRARY.find((i) => i.id === 'spec_grid_fold_4col')!;
    const initialSol = solveGridFold(item.gridFold!);
    expect(initialSol.isFullOverlap).toBe(false);

    // Move top-right shaded cell from col 3 (4th col) to col 2 (3rd col)
    const modifiedGrid = {
      ...item.gridFold!,
      shadedCells: [
        { row: 0, col: 1 },
        { row: 0, col: 2 },
        { row: 1, col: 0 },
        { row: 1, col: 1 },
        { row: 1, col: 2 },
        { row: 1, col: 3 },
      ],
    };
    const fixedSol = solveGridFold(modifiedGrid);
    expect(fixedSol.isFullOverlap).toBe(true);

    const narration = buildLiveNarration(item, {
      gridParams: modifiedGrid,
      gridSolution: fixedSol,
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
      sliceSolution: null,
    });
    // Option 0 ("能完全重合") MUST now be graded as correct!
    expect(narration.acts[0].quickQuestion?.correctIndex).toBe(0);
    expect(narration.acts[2].subtitle).toContain('完全重合');
    expect(narration.fullAnswerText).toContain('能完全重合');
  });

  it('verifies 840m problem switched to 80/60 pursuit: Act 2 jumps to t=1min (NOT 6min) & narrates 80/60 pursuit', () => {
    const item = POPBOOK_LIBRARY.find((i) => i.id === 'bsdb_5b_p71_meet_840')!;
    const pursuit80_60 = {
      ...item.linearMotion!,
      mode: 'pursuit' as const,
      speedAMPerMin: 80,
      speedBMPerMin: 60,
    };
    const sol = solveLinearMotion(pursuit80_60);
    expect(sol.eventTimeMin).toBe(42);
    expect(sol.maxTimeMin).toBe(42);

    const narration = buildLiveNarration(item, {
      gridParams: null,
      gridSolution: null,
      motionParams: pursuit80_60,
      motionSolution: sol,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
      sliceSolution: null,
    });

    // Act 2 MUST target exactly t = 1 min (progress = 1/42), NOT 1/7 * 42 = 6 min!
    const snapAct2 = sampleLinearMotion(pursuit80_60, sol, narration.acts[1].defaultProgress);
    expect(snapAct2.tMin).toBeCloseTo(1, 2);
    expect(snapAct2.gapM).toBeCloseTo(820, 1);
    expect(narration.acts[1].subtitle).toContain('80m');
    expect(narration.acts[1].subtitle).toContain('820m');

    // Act 3 tab title MUST NOT spoil exact 42 number, while Act 3 subtitle & fullAnswerText state 42!
    expect(narration.acts[2].title).toContain('追及揭晓');
    expect(narration.acts[2].subtitle).toContain('42');
    expect(narration.fullAnswerText).toContain('42');
  });

  it('verifies Cube Net: 2-3-1 ladder net narrates 1⇔4, 2⇔6, 3⇔5 & invalid net stops listing fake pairs', () => {
    const item = POPBOOK_LIBRARY.find((i) => i.id === 'bsdb_5b_p14_cube_net')!;
    const ladderParams = {
      presetName: '阶梯展开图 (2-3-1型)',
      rootFaceId: 3,
      questionFaceIds: [1, 2, 3],
      faces: [
        { id: 1, row: 0, col: 0, label: '1' },
        { id: 2, row: 0, col: 1, label: '2' },
        { id: 3, row: 1, col: 1, label: '3' },
        { id: 4, row: 1, col: 2, label: '4' },
        { id: 5, row: 1, col: 3, label: '5' },
        { id: 6, row: 2, col: 3, label: '6' },
      ],
    };
    const ladderSol = solveCubeNet(ladderParams);
    expect(ladderSol.isValidCube).toBe(true);
    expect(ladderSol.oppositeMap[1]).toBe(4);
    expect(ladderSol.oppositeMap[2]).toBe(6);
    expect(ladderSol.oppositeMap[3]).toBe(5);

    const ladderNarration = buildLiveNarration(item, {
      gridParams: null,
      gridSolution: null,
      motionParams: null,
      motionSolution: null,
      cubeParams: ladderParams,
      cubeSolution: ladderSol,
      sliceParams: null,
      sliceSolution: null,
    });
    expect(ladderNarration.acts[2].subtitle).toContain('1号面 ⇔ 4号面');
    expect(ladderNarration.fullAnswerText).toContain('1号面 ⇔ 4号面');
    expect(ladderNarration.fullAnswerText).not.toContain('1号面 ⇔ 5号面');

    // Invalid U-net
    const invalidParams = {
      presetName: '反例：凹字重叠网',
      rootFaceId: 3,
      questionFaceIds: [1, 4],
      faces: [
        { id: 1, row: 0, col: 0, label: '1' },
        { id: 2, row: 1, col: 0, label: '2' },
        { id: 3, row: 1, col: 1, label: '3' },
        { id: 4, row: 0, col: 2, label: '4' },
        { id: 5, row: 1, col: 2, label: '5' },
        { id: 6, row: 2, col: 1, label: '6' },
      ],
    };
    const invalidSol = solveCubeNet(invalidParams);
    expect(invalidSol.isValidCube).toBe(false);
    const invalidNarration = buildLiveNarration(item, {
      gridParams: null,
      gridSolution: null,
      motionParams: null,
      motionSolution: null,
      cubeParams: invalidParams,
      cubeSolution: invalidSol,
      sliceParams: null,
      sliceSolution: null,
    });
    expect(invalidNarration.fullAnswerText).toContain('不能围成正方体');
    expect(invalidNarration.fullAnswerText).not.toContain('1号面相对的是5号面');
  });

  it('verifies BSDB 4A P79 Solid Slice: initial open is 0 deg circle, 35 deg is full ellipse, 80 deg is cap-cut truncated_ellipse!', () => {
    const item = POPBOOK_LIBRARY.find((i) => i.id === 'bsdb_4a_p79_solid_slice')!;
    expect(item.solidSlice?.tiltAngleDeg).toBe(0);

    const s0 = solveSolidSlice({ solid: 'cylinder', slicePreset: 'horizontal', tiltAngleDeg: 0, offsetNormalized: 0 });
    expect(s0.sectionShapeEn).toBe('circle');
    expect(s0.cutsTopCap).toBe(false);

    const s35 = solveSolidSlice({ solid: 'cylinder', slicePreset: 'oblique', tiltAngleDeg: 35, offsetNormalized: 0 });
    expect(s35.sectionShapeEn).toBe('ellipse');
    expect(s35.cutsTopCap).toBe(false);
    expect(s35.cutsBottomCap).toBe(false);

    // 80 deg exceeds critical angle ~48.4 deg -> cuts BOTH top & bottom caps!
    const s80 = solveSolidSlice({ solid: 'cylinder', slicePreset: 'oblique', tiltAngleDeg: 80, offsetNormalized: 0 });
    expect(s80.sectionShapeEn).toBe('truncated_ellipse');
    expect(s80.cutsTopCap).toBe(true);
    expect(s80.cutsBottomCap).toBe(true);
    expect(s80.explanation).toContain('同时切穿上下两个底面');
    expect(s80.outline2D.length).toBeGreaterThan(20);

    // Cube at 80 deg MUST be rectangle (NOT square!)
    const cube80 = solveSolidSlice({ solid: 'cube', slicePreset: 'oblique', tiltAngleDeg: 80, offsetNormalized: 0 });
    expect(cube80.sectionShapeName).toBe('长方形');
    expect(cube80.sectionShapeEn).toBe('rectangle');

    // Zero shaded cells guard: must NOT report isFullOverlap and must flag hasShadedCells = false
    const emptyGrid = solveGridFold({
      rows: 2,
      cols: 4,
      foldOrientation: 'vertical',
      foldIndex: 2,
      foldDirection: 'high_to_low',
      shadedCells: [],
    });
    expect(emptyGrid.hasShadedCells).toBe(false);
    expect(emptyGrid.isFullOverlap).toBe(false);
  });
});
