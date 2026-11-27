import { describe, expect, it } from 'vitest';
import { POPBOOK_LIBRARY } from '../data/bsdb_library';
import { buildLiveNarration } from './narrator';
import {
  solveCubeNet,
  solveGridFold,
  solveLinearMotion,
  solveSolidSlice,
} from './solvers';
import { buildSolutionScript, MIN_HOLD_MS } from './solutionScript';

describe('buildSolutionScript — 动画讲解脚本与求解器同源一致性', () => {
  it('covers all 95 canonical library problems across 16 engines with verbatim final conclusion & valid holds', () => {
    expect(POPBOOK_LIBRARY.length).toBe(95);
    for (const item of POPBOOK_LIBRARY) {
      const gridParams = item.gridFold ? { ...item.gridFold } : null;
      const motionParams = item.linearMotion ? { ...item.linearMotion } : null;
      const cubeParams = item.cubeNet ? { ...item.cubeNet } : null;
      const sliceParams = item.solidSlice ? { ...item.solidSlice } : null;

      const script = buildSolutionScript(item, {
        gridParams,
        gridSolution: gridParams ? solveGridFold(gridParams) : null,
        motionParams,
        motionSolution: motionParams ? solveLinearMotion(motionParams) : null,
        cubeParams,
        cubeSolution: cubeParams ? solveCubeNet(cubeParams) : null,
        sliceParams,
        sliceSolution: sliceParams ? solveSolidSlice(sliceParams) : null,
      });

      expect(script.steps.length).toBeGreaterThanOrEqual(2);
      for (const st of script.steps) {
        expect(st.text.trim().length).toBeGreaterThan(4);
        expect(st.holdMs).toBeGreaterThanOrEqual(MIN_HOLD_MS);
        expect(st.to).toBeGreaterThanOrEqual(0);
        expect(st.to).toBeLessThanOrEqual(1);
      }
      const last = script.steps[script.steps.length - 1];
      expect(last.text).toBe(script.answerText);
      expect(last.text.length).toBeLessThanOrEqual(55);
      expect(last.moveMs).toBeGreaterThan(0);
      expect(last.keyMoment).toBe(true);
    }
  });

  it('GridFold boundary: 0 shaded cells guard produces clean 2-step prompt without false "0处未对上"', () => {
    const item = POPBOOK_LIBRARY.find((i) => i.id === 'spec_grid_fold_4col')!;
    const emptyGrid = {
      ...item.gridFold!,
      shadedCells: [],
    };
    const sol = solveGridFold(emptyGrid);
    expect(sol.hasShadedCells).toBe(false);

    const narration = buildLiveNarration(item, {
      gridParams: emptyGrid,
      gridSolution: sol,
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
      sliceSolution: null,
    });
    const script = buildSolutionScript(item, {
      gridParams: emptyGrid,
      gridSolution: sol,
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
    });

    expect(script.steps.length).toBe(2);
    expect(script.steps[0].from).toBe(0);
    expect(script.steps[0].to).toBe(0);
    expect(script.steps[0].text).toContain('没有涂色格');
    expect(script.answerText).toBe(narration.fullAnswerText);
    for (const st of script.steps) {
      expect(st.text).not.toContain('0 处没对上');
      expect(st.text).not.toContain('0处未对上');
    }
  });

  it('GridFold boundary: off-center fold out-of-bounds & live edited full-overlap sync with narrator', () => {
    const item = POPBOOK_LIBRARY.find((i) => i.id === 'spec_grid_fold_4col')!;
    const offCenter = {
      ...item.gridFold!,
      foldIndex: 1, // col 1 | col 2 crease -> col 3 & 4 fold out-of-bounds!
    };
    const offSol = solveGridFold(offCenter);
    const offNarration = buildLiveNarration(item, {
      gridParams: offCenter,
      gridSolution: offSol,
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
      sliceSolution: null,
    });
    const offScript = buildSolutionScript(item, {
      gridParams: offCenter,
      gridSolution: offSol,
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
    });

    expect(offScript.steps.some((s) => s.text.includes('纸外'))).toBe(true);
    expect(offScript.answerText).toContain('不能完全重合');
    expect(offNarration.fullAnswerText).toContain('不能完全重合');

    // Modify shadedCells in Explore so top row also overlaps (col 2 <-> col 3)
    const symmetricGrid = {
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
    const symSol = solveGridFold(symmetricGrid);
    expect(symSol.isFullOverlap).toBe(true);
    const symScript = buildSolutionScript(item, {
      gridParams: symmetricGrid,
      gridSolution: symSol,
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
    });
    expect(symScript.key).not.toBe(offScript.key);
    expect(symScript.answerText).toContain('能完全重合');
    expect(symScript.steps.some((s) => s.label.includes('绿色 3 处重合'))).toBe(true);
    expect(symScript.steps.some((s) => s.label.includes('没对上'))).toBe(false);
  });

  it('BSDB 3B P22 punched hole script unfolds 1 -> 0.5 -> 0 when unmodified, and switches to 0 -> 1 fold when edited', () => {
    const item = POPBOOK_LIBRARY.find((i) => i.id === 'bsdb_3b_p22_fold_cut')!;
    const gp = item.gridFold!;
    const script = buildSolutionScript(item, {
      gridParams: gp,
      gridSolution: solveGridFold(gp),
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
    });
    expect(script.steps[0].from).toBe(1);
    expect(script.steps.some((s) => Math.abs(s.to - 0.5) < 0.01)).toBe(true);
    expect(script.steps[script.steps.length - 1].to).toBe(0);
    expect(script.answerText).toContain('选③');

    // User adds an extra hole in Explore Mode -> should switch to live fold verification (0 -> 1)
    const editedP22 = {
      ...gp,
      shadedCells: [...gp.shadedCells, { row: 1, col: 4 }],
    };
    const editedSol = solveGridFold(editedP22);
    const editedScript = buildSolutionScript(item, {
      gridParams: editedP22,
      gridSolution: editedSol,
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
    });
    expect(editedScript.steps[0].from).toBe(0);
    expect(editedScript.steps[editedScript.steps.length - 1].to).toBe(1);
    expect(editedScript.answerText).toContain('不能完全重合');
  });

  it('Linear motion 80/60 pursuit, 50/70 slower-chaser, and 60/60 equal-speed generate exact dynamic numbers', () => {
    const item = POPBOOK_LIBRARY.find((i) => i.id === 'bsdb_5b_p71_meet_840')!;
    const pursuit80_60 = {
      ...item.linearMotion!,
      mode: 'pursuit' as const,
      speedAMPerMin: 80,
      speedBMPerMin: 60,
    };
    const scriptCatch = buildSolutionScript(item, {
      gridParams: null,
      gridSolution: null,
      motionParams: pursuit80_60,
      motionSolution: solveLinearMotion(pursuit80_60),
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
    });
    expect(scriptCatch.answerText).toContain('42');
    expect(scriptCatch.answerText).toContain('3360');

    const slowChaser = {
      ...pursuit80_60,
      speedAMPerMin: 50,
      speedBMPerMin: 70,
    };
    const scriptFail = buildSolutionScript(item, {
      gridParams: null,
      gridSolution: null,
      motionParams: slowChaser,
      motionSolution: solveLinearMotion(slowChaser),
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
    });
    expect(scriptFail.steps.length).toBe(4);
    expect(scriptFail.answerText).toContain('不能追上');

    const equalSpeed = {
      ...pursuit80_60,
      speedAMPerMin: 60,
      speedBMPerMin: 60,
    };
    const scriptEqual = buildSolutionScript(item, {
      gridParams: null,
      gridSolution: null,
      motionParams: equalSpeed,
      motionSolution: solveLinearMotion(equalSpeed),
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
    });
    expect(scriptEqual.steps.length).toBe(4);
    expect(scriptEqual.steps.some((s) => s.text.includes('距离一点没变'))).toBe(true);
    expect(scriptEqual.steps.some((s) => s.text.includes('永远追不上'))).toBe(true);
  });

  it('Cube net ladder (1<->4) and concave overlap counterexample produce accurate scripts', () => {
    const item = POPBOOK_LIBRARY.find((i) => i.id === 'bsdb_5b_p14_cube_net')!;
    const ladder = {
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
    const ladderScript = buildSolutionScript(item, {
      gridParams: null,
      gridSolution: null,
      motionParams: null,
      motionSolution: null,
      cubeParams: ladder,
      cubeSolution: solveCubeNet(ladder),
      sliceParams: null,
    });
    expect(ladderScript.answerText).toContain('1号面 ⇔ 4号面');
    expect(ladderScript.steps.some((s) => s.text.includes('Z 字形'))).toBe(true);

    // Concave counterexample: faces 1 and 4 collide onto the same wall
    const concave = {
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
    const concaveSol = solveCubeNet(concave);
    expect(concaveSol.isValidCube).toBe(false);
    const concaveNarration = buildLiveNarration(item, {
      gridParams: null,
      gridSolution: null,
      motionParams: null,
      motionSolution: null,
      cubeParams: concave,
      cubeSolution: concaveSol,
      sliceParams: null,
      sliceSolution: null,
    });
    const concaveScript = buildSolutionScript(item, {
      gridParams: null,
      gridSolution: null,
      motionParams: null,
      motionSolution: null,
      cubeParams: concave,
      cubeSolution: concaveSol,
      sliceParams: null,
    });
    expect(concaveScript.steps.length).toBe(5);
    expect(
      concaveScript.steps.some(
        (s) =>
          s.spotlight?.tone === 'bad' &&
          s.spotlight.faceIds?.includes(1) &&
          s.spotlight.faceIds?.includes(4)
      )
    ).toBe(true);
    expect(concaveScript.answerText).toContain('不能围成正方体');
    expect(concaveNarration.fullAnswerText).toContain('不能围成正方体');
  });

  it('Solid slice covers cube 0°/90° square vs 35° rectangle, off-center cylinder arch, and invariant script.key', () => {
    const item = POPBOOK_LIBRARY.find((i) => i.id === 'bsdb_4a_p79_solid_slice')!;
    const s0 = { ...item.solidSlice!, tiltAngleDeg: 0 };
    const s35 = { ...item.solidSlice!, tiltAngleDeg: 35, slicePreset: 'oblique' as const };
    const k0 = buildSolutionScript(item, {
      gridParams: null,
      gridSolution: null,
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: s0,
      sliceSolution: solveSolidSlice(s0),
    }).key;
    const k35 = buildSolutionScript(item, {
      gridParams: null,
      gridSolution: null,
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: s35,
      sliceSolution: solveSolidSlice(s35),
    }).key;
    expect(k0).toBe(k35);

    // Cube slicing: 0° & 90° -> 正方形, 35° oblique -> 长方形
    const cubeSlice = {
      ...item.solidSlice!,
      solid: 'cube' as const,
      offsetNormalized: 0,
    };
    const cubeScript = buildSolutionScript(item, {
      gridParams: null,
      gridSolution: null,
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: cubeSlice,
      sliceSolution: solveSolidSlice(cubeSlice),
    });
    expect(cubeScript.key).not.toBe(k0);
    expect(cubeScript.steps[1].text).toContain('正方形');
    expect(cubeScript.steps[3].text).toContain('正方形');
    expect(cubeScript.steps[5].text).toContain('长方形');
    expect(cubeScript.answerText).toContain('① 横切截面是正方形');
    expect(cubeScript.answerText).toContain('② 竖切截面是正方形');
    expect(cubeScript.answerText).toContain('③ 斜切 35° 截面是长方形');

    // Off-center cylinder slicing (offsetNormalized = 0.5 -> 35° touches top cap -> 单侧截口椭圆（拱形）)
    const offCyl = {
      ...item.solidSlice!,
      solid: 'cylinder' as const,
      offsetNormalized: 0.5,
    };
    const offCylScript = buildSolutionScript(item, {
      gridParams: null,
      gridSolution: null,
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: offCyl,
      sliceSolution: solveSolidSlice(offCyl),
    });
    expect(offCylScript.steps[5].text).toContain('单侧截口椭圆（拱形）');
    expect(offCylScript.answerText).toContain('单侧截口椭圆（拱形）');
    expect(offCylScript.answerText).not.toContain('斜切（未切到底面）截面是单侧截口椭圆');
  });

  it('builds normalized [i/N, (i+1)/N] SolutionScript and LiveNarration for LIVE_GEN_3D', () => {
    const liveParams = {
      title: '红布遮挡露 60° 角猜三角形类型',
      stemText: '一个三角形被红布遮住大部分，只露出一个 60° 角，可能是什么三角形？',
      summaryText: '可能是锐角、直角或钝角三角形',
      fullAnswerText: '只露出一个 60° 锐角时，最大角可能是锐角、直角或钝角，三种三角形都有可能！',
      equationLines: ['180° - 60° = 120°'],
      sceneCode: 'kit.cloth(1.5, 1.2); return { update() {} };',
      steps: [
        {
          title: '观察红布遮挡',
          formula: '已知角 = 60°',
          narration: '红布盖住了三角形大部分，只露出左下方一个 60 度锐角。',
          cameraPreset: 'iso_45' as const,
        },
        {
          title: '掀开红布试拼',
          formula: '其余两角和 = 120°',
          narration: '掀开红布，剩下两角和是 120 度，第二个角可以是 60 度、90 度或 100 度。',
          cameraPreset: 'top_ortho' as const,
        },
        {
          title: '得出结论',
          formula: '锐角 / 直角 / 钝角三角形均有可能',
          narration: '因此被红布遮住的可能是锐角三角形、直角三角形，也可能是钝角三角形！',
          cameraPreset: 'iso_45' as const,
        },
      ],
    };

    const liveItem = {
      ...POPBOOK_LIBRARY[0],
      id: 'cloud_live_test_1',
      title: liveParams.title,
      stemText: liveParams.stemText,
      engineType: 'LIVE_GEN_3D' as const,
      liveGen3D: liveParams,
      fullAnswerText: liveParams.fullAnswerText,
    };

    const script = buildSolutionScript(liveItem, {
      gridParams: null,
      gridSolution: null,
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
      liveGen3DParams: liveParams,
    });

    expect(script.steps.length).toBe(3);
    expect(script.steps[0].from).toBeCloseTo(0, 4);
    expect(script.steps[0].to).toBeCloseTo(1 / 3, 3);
    expect(script.steps[1].from).toBeCloseTo(1 / 3, 3);
    expect(script.steps[1].to).toBeCloseTo(2 / 3, 3);
    expect(script.steps[1].camera).toBe('top_ortho');
    expect(script.steps[2].from).toBeCloseTo(2 / 3, 3);
    expect(script.steps[2].to).toBeCloseTo(1, 4);
    expect(script.steps[2].label.startsWith('✅')).toBe(true);
    expect(script.steps[2].keyMoment).toBe(true);
    expect(script.answerText).toBe(liveParams.fullAnswerText);

    const narration = buildLiveNarration(liveItem, {
      gridParams: null,
      gridSolution: null,
      motionParams: null,
      motionSolution: null,
      cubeParams: null,
      cubeSolution: null,
      sliceParams: null,
      sliceSolution: null,
      liveGen3DParams: liveParams,
    });
    expect(narration.acts.length).toBe(3);
    expect(narration.fullAnswerText).toBe(liveParams.fullAnswerText);
  });
});
