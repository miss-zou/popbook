import { describe, expect, it } from 'vitest';
import {
  buildCubeRollNarration,
  buildCubeRollSolutionScript,
  CubeFaces,
  CubeRollParams,
  RollDirection,
  rotateVecByQuat,
  sampleCubeRoll,
  solveCubeRoll,
} from './cubeRollSolver';
import {
  solveCubeNet,
  solveGridFold,
  solveLinearMotion,
  solveSolidSlice,
} from './solvers';
import {
  BSDB_2A_P72_SYM_FOLD_ITEM,
  BSDB_3B_P68_UNFOLD_CUBE_BOX_ITEM,
  BSDB_4A_P79_CUBE_SLICE_ITEM,
  BSDB_4A_P83_ROLL_CUBE_ITEM,
  BSDB_4A_P92_JIUZHANG_MEET_ITEM,
  BSDB_EXTRA_ITEMS,
  COMMON_MISCONCEPTIONS,
} from '../data/bsdb_extra_items';

const STANDARD_DIE: CubeFaces = {
  top: '1',
  bottom: '6',
  front: '2',
  back: '5',
  left: '4',
  right: '3',
};

describe('cubeRollSolver', () => {
  it('returns to exact original 6-face orientation after rolling 4 times in any single direction', () => {
    const directions: RollDirection[] = ['right', 'left', 'down', 'up'];
    for (const dir of directions) {
      const params: CubeRollParams = {
        rows: 9,
        cols: 9,
        startRow: 4,
        startCol: 4,
        initialFaces: STANDARD_DIE,
        steps: [dir, dir, dir, dir],
      };
      const sol = solveCubeRoll(params);
      expect(sol.finalState.faces).toEqual(STANDARD_DIE);
      // Quaternion q and -q represent the identical SO(3) identity rotation
      expect(Math.abs(sol.finalState.quaternion[3])).toBeCloseTo(1, 6);
      expect(Math.abs(sol.finalState.quaternion[0])).toBeCloseTo(0, 6);
      expect(Math.abs(sol.finalState.quaternion[1])).toBeCloseTo(0, 6);
      expect(Math.abs(sol.finalState.quaternion[2])).toBeCloseTo(0, 6);
    }
  });

  it('reproduces BSDB 4A P83 textbook blue-face strip stamps at 2, 6, 10, 14', () => {
    const cellLabels: Record<string, string> = { '1,0': '起点' };
    for (let c = 1; c <= 15; c++) {
      cellLabels[`1,${c}`] = String(c);
    }
    const params: CubeRollParams = {
      rows: 3,
      cols: 16,
      startRow: 1,
      startCol: 0,
      initialFaces: {
        top: '蓝',
        bottom: '底',
        front: '前',
        back: '后',
        left: '左',
        right: '右',
      },
      cellLabels,
      steps: Array<RollDirection>(15).fill('right'),
      targetFaceLabel: '蓝',
      questionSlot: 'bottom',
    };

    const sol = solveCubeRoll(params);
    // states[1] = after step 1 onto '1', blue is on right (NOT bottom!)
    expect(sol.states[1].cellTitle).toBe('1');
    expect(sol.states[1].faces.right).toBe('蓝');
    expect(sol.states[1].stampLabel).toBe('右');

    // states[2] = after step 2 onto '2', blue stamps bottom for the 1st time
    expect(sol.states[2].cellTitle).toBe('2');
    expect(sol.states[2].stampLabel).toBe('蓝');

    // states[4] = after step 4 onto '4', blue returns to top
    expect(sol.states[4].cellTitle).toBe('4');
    expect(sol.states[4].topLabel).toBe('蓝');

    // Full 15-step sequence stamps blue on 2, 6, 10, 14
    expect(sol.targetStampCellTitles).toEqual(['2', '6', '10', '14']);
    expect(sol.outOfBoundsStepIndex).toBeNull();
  });

  it('captures non-trivial 3D holonomy orientation change around a right->down->left->up closed 2x2 loop', () => {
    const params: CubeRollParams = {
      rows: 4,
      cols: 4,
      startRow: 1,
      startCol: 1,
      initialFaces: STANDARD_DIE,
      steps: ['right', 'down', 'left', 'up'],
    };
    const sol = solveCubeRoll(params);

    // Returns to exact starting cell (1, 1)
    expect(sol.finalState.row).toBe(1);
    expect(sol.finalState.col).toBe(1);

    // Non-Abelian SO(3) holonomy: rolling around a 2x2 square changes orientation!
    expect(sol.finalState.faces).not.toEqual(STANDARD_DIE);
    expect(sol.finalState.faces).toEqual({
      top: '4',
      bottom: '3',
      front: '6',
      back: '1',
      left: '5',
      right: '2',
    });

    // Verify accumulated rigid-body quaternion maps initial face normals 100% consistently
    const q = sol.finalState.quaternion;
    const rotatedLeft = rotateVecByQuat([-1, 0, 0], q);
    expect(rotatedLeft[0]).toBeCloseTo(0, 6);
    expect(rotatedLeft[1]).toBeCloseTo(1, 6);
    expect(rotatedLeft[2]).toBeCloseTo(0, 6);

    const rotatedTop = rotateVecByQuat([0, 1, 0], q);
    expect(rotatedTop[0]).toBeCloseTo(0, 6);
    expect(rotatedTop[1]).toBeCloseTo(0, 6);
    expect(rotatedTop[2]).toBeCloseTo(-1, 6);
  });

  it('strictly preserves opposite-face pairing and die sum = 7 under arbitrary roll sequences', () => {
    const path: RollDirection[] = [
      'right',
      'right',
      'down',
      'left',
      'down',
      'right',
      'up',
      'up',
      'left',
      'down',
      'right',
      'up',
    ];
    const params: CubeRollParams = {
      rows: 6,
      cols: 6,
      startRow: 2,
      startCol: 1,
      initialFaces: STANDARD_DIE,
      steps: path,
    };
    const sol = solveCubeRoll(params);

    for (const st of sol.states) {
      const f = st.faces;
      expect(Number(f.top) + Number(f.bottom)).toBe(7);
      expect(Number(f.front) + Number(f.back)).toBe(7);
      expect(Number(f.left) + Number(f.right)).toBe(7);
      const unique = new Set(Object.values(f));
      expect(unique.size).toBe(6);
    }
  });

  it('pivots rigidly around the ground contact edge with zero ground penetration or floating', () => {
    const params: CubeRollParams = {
      rows: 5,
      cols: 5,
      startRow: 2,
      startCol: 1,
      initialFaces: STANDARD_DIE,
      steps: ['right', 'down', 'left', 'up'],
    };
    const sol = solveCubeRoll(params);

    // At 1/8 progress (= 45° halfway through step 1), cube center lifts to y = sqrt(2)/2
    const midStep1 = sampleCubeRoll(params, sol, 0.125);
    expect(midStep1.activeEdgeAngleDeg).toBeCloseTo(45, 5);
    expect(midStep1.centerWorldPos[1]).toBeCloseTo(Math.SQRT1_2, 6);

    const localVertices: Array<[number, number, number]> = [
      [-0.5, -0.5, -0.5],
      [0.5, -0.5, -0.5],
      [-0.5, 0.5, -0.5],
      [0.5, 0.5, -0.5],
      [-0.5, -0.5, 0.5],
      [0.5, -0.5, 0.5],
      [-0.5, 0.5, 0.5],
      [0.5, 0.5, 0.5],
    ];

    // Across 80 continuous samples in [0, 1], lowest cube vertex must always touch y = 0!
    for (let i = 0; i <= 80; i++) {
      const sample = sampleCubeRoll(params, sol, i / 80);
      const vertexYs = localVertices.map((v) => {
        const rv = rotateVecByQuat(v, sample.quaternion);
        return sample.centerWorldPos[1] + rv[1];
      });
      const minY = Math.min(...vertexYs);
      expect(minY).toBeCloseTo(0, 5);
    }
  });

  it('builds consistent live narration and SolutionStep[] walkthrough scripts', () => {
    const params: CubeRollParams = {
      rows: 3,
      cols: 6,
      startRow: 1,
      startCol: 0,
      initialFaces: {
        top: '蓝',
        bottom: '底',
        front: '前',
        back: '后',
        left: '左',
        right: '右',
      },
      steps: ['right', 'right', 'down', 'left'],
      targetFaceLabel: '蓝',
    };
    const sol = solveCubeRoll(params);
    const dummyItem = {
      id: 'test_roll',
      acts: [
        { id: 'a1', title: '幕1', subtitle: 's1', cameraPreset: 'iso_45' as const, defaultProgress: 0 },
        { id: 'a2', title: '幕2', subtitle: 's2', cameraPreset: 'iso_45' as const, defaultProgress: 0.5 },
        { id: 'a3', title: '幕3', subtitle: 's3', cameraPreset: 'iso_45' as const, defaultProgress: 1 },
        { id: 'a4', title: '幕4', subtitle: 's4', cameraPreset: 'iso_45' as const, defaultProgress: 1 },
      ],
      clueText: '提示',
      fullAnswerText: '答案',
      cubeRoll: params,
    };

    const nar = buildCubeRollNarration(dummyItem, params, sol);
    expect(nar.acts.length).toBe(4);

    const steps = buildCubeRollSolutionScript(dummyItem, params, sol);
    expect(steps.length).toBe(6);
    for (const st of steps) {
      expect(st.text.length).toBeGreaterThan(4);
      expect(st.to).toBeGreaterThanOrEqual(0);
      expect(st.to).toBeLessThanOrEqual(1);
      expect(st.holdMs).toBeGreaterThanOrEqual(2600);
    }
    expect(steps[steps.length - 1].label.startsWith('✅')).toBe(true);
  });

  it('validates all 5 BSDB extra items and 11 common misconceptions deterministically', () => {
    expect(BSDB_EXTRA_ITEMS.length).toBe(5);
    expect(Object.keys(COMMON_MISCONCEPTIONS).length).toBe(11);

    const foldSol = solveGridFold(BSDB_2A_P72_SYM_FOLD_ITEM.gridFold!);
    expect(foldSol.isFullOverlap).toBe(true);
    expect(foldSol.overlapCells.length).toBe(11);

    const netSol = solveCubeNet(BSDB_3B_P68_UNFOLD_CUBE_BOX_ITEM.cubeNet!);
    expect(netSol.isValidCube).toBe(true);
    expect(netSol.oppositeMap[2]).toBe(4);

    const rollSol = solveCubeRoll(BSDB_4A_P83_ROLL_CUBE_ITEM.cubeRoll!);
    expect(rollSol.targetStampCellTitles).toEqual(['2', '6', '10', '14']);

    const meetSol = solveLinearMotion(BSDB_4A_P92_JIUZHANG_MEET_ITEM.linearMotion!);
    expect(meetSol.eventTimeMin).toBe(6);
    expect(meetSol.eventPositionM).toBe(30);

    const sliceSol = solveSolidSlice(BSDB_4A_P79_CUBE_SLICE_ITEM.solidSlice!);
    expect(sliceSol.sectionShapeEn).toBe('square');
  });

  it('solves cuboid box rolling ([1, 0.55, 1]) stamp alternation, E/W/N/S aliases, alt-direction, and zero-penetration 3D kinematics', () => {
    const cuboidParams: CubeRollParams = {
      solidKind: 'cuboid',
      boxDims: [1, 0.55, 1],
      altDirectionDemo: true,
      rows: 5,
      cols: 6,
      startRow: 2,
      startCol: 1,
      initialFaces: {
        top: '正方形',
        bottom: '正方形',
        front: '长方形',
        back: '长方形',
        left: '长方形',
        right: '长方形',
      },
      steps: ['E', 'E', 'E'] as unknown as RollDirection[],
    };
    const sol = solveCubeRoll(cuboidParams);
    expect(sol.solidKind).toBe('cuboid');
    expect(sol.states[0].stampShape).toBe('正方形');
    expect(sol.states[1].stampShape).toBe('长方形');
    expect(sol.states[2].stampShape).toBe('正方形');
    expect(sol.states[3].stampShape).toBe('长方形');
    expect(sol.thirdStampShape).toBe('正方形');
    expect(sol.stampShapes).toEqual(['正方形', '长方形', '正方形', '长方形']);
    expect(sol.summaryText).toContain('第3次印出的面是「正方形」');
    expect(sol.summaryText).toContain('换一个方向滚');

    // Standing on narrow rectangular side (after 1st roll right) then changing direction forward ('down' x 3) -> all rectangles!
    const sideLoopSol = solveCubeRoll({
      ...cuboidParams,
      rows: 7,
      cols: 6,
      startRow: 1,
      startCol: 1,
      steps: ['right', 'down', 'down', 'down'],
    });
    expect(sideLoopSol.stampShapes).toEqual(['正方形', '长方形', '长方形', '长方形', '长方形']);

    // Verify 3D rigid-body zero ground penetration & zero floating across 100 samples for cuboid [1, 0.55, 1]
    const multiDirParams: CubeRollParams = {
      ...cuboidParams,
      rows: 7,
      cols: 7,
      startRow: 2,
      startCol: 1,
      steps: ['right', 'right', 'down', 'left', 'up'],
    };
    const multiDirSol = solveCubeRoll(multiDirParams);
    const [hx, hy, hz] = [0.5, 0.275, 0.5];
    const cuboidLocalVerts: Array<[number, number, number]> = [
      [-hx, -hy, -hz],
      [hx, -hy, -hz],
      [-hx, hy, -hz],
      [hx, hy, -hz],
      [-hx, -hy, hz],
      [hx, -hy, hz],
      [-hx, hy, hz],
      [hx, hy, hz],
    ];
    for (let i = 0; i <= 100; i++) {
      const smp = sampleCubeRoll(multiDirParams, multiDirSol, i / 100);
      const ys = cuboidLocalVerts.map((v) => {
        const rv = rotateVecByQuat(v, smp.quaternion);
        return smp.centerWorldPos[1] + rv[1];
      });
      expect(Math.min(...ys)).toBeCloseTo(0, 4);
    }
  });
});
