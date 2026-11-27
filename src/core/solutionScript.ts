import {
  BalanceLogicParams,
  BarFractionParams,
  ClockTimeMoneyParams,
  CountersBlocksParams,
  CubeNetParams,
  CubeNetSolution,
  CubeRollParams,
  CubeRollSolution,
  DataCoordsParams,
  GridCell,
  GridFoldParams,
  GridFoldSolution,
  LinearMotionParams,
  LinearMotionSolution,
  LiveGen3DParams,
  MappedCellPair,
  MotionExtendedParams,
  PiePigeonholeParams,
  PlaneMorpherParams,
  PopbookProblemItem,
  ProtractorShadowParams,
  SolidSliceParams,
  SolidSliceSolution,
  SolutionScript,
  SolutionSpotlight,
  SolutionStep,
  SpotlightCell,
  UniversalMathParams,
  VoxelContainerParams,
} from './schema';
import { buildLiveNarration } from './narrator';
import { solveSolidSlice } from './solvers';
import { buildCubeRollScriptObject, solveCubeRoll } from './cubeRollSolver';
import {
  BarFractionSolution,
  buildBarFractionScriptObject,
  buildCountersBlocksScriptObject,
  CountersBlocksSolution,
  solveBarFraction,
  solveCountersBlocks,
} from './numberAlgebraSolvers';
import {
  BalanceLogicSolution,
  buildBalanceLogicScriptObject,
  buildMotionExtendedScriptObject,
  MotionExtendedSolution,
  solveBalanceLogic,
  solveMotionExtended,
} from './logicMotionExtSolvers';
import {
  buildPlaneMorpherScriptObject,
  buildVoxelContainerScriptObject,
  PlaneMorpherSolution,
  solvePlaneMorpher,
  solveVoxelContainer,
  VoxelContainerSolution,
} from './geometrySolidExtSolvers';
import {
  buildDataCoordsScriptObject,
  buildUniversalMathScriptObject,
  DataCoordsSolution,
  solveDataCoords,
  solveUniversalMath,
  UniversalMathSolution,
} from './dataUniversalSolvers';
import {
  buildClockTimeMoneyScriptObject,
  buildPiePigeonholeScriptObject,
  buildProtractorShadowScriptObject,
  ClockTimeMoneySolution,
  PiePigeonholeSolution,
  ProtractorShadowSolution,
  solveClockTimeMoney,
  solvePiePigeonhole,
  solveProtractorShadow,
} from './curriculumCompleteSolvers';

/**
 * 🎬 动画讲解脚本：全部由 solver 结果实时生成。
 * 每一步的 text 同时用于 字幕条 / 解答说明列表 / 语音朗读（同一个字符串）。
 */

export interface SolutionScriptContext {
  gridParams: GridFoldParams | null;
  gridSolution: GridFoldSolution | null;
  motionParams: LinearMotionParams | null;
  motionSolution: LinearMotionSolution | null;
  cubeParams: CubeNetParams | null;
  cubeSolution: CubeNetSolution | null;
  /** Only solid + offsetNormalized are read; knife angles come from each step's slicePatch */
  sliceParams: SolidSliceParams | null;
  sliceSolution?: SolidSliceSolution | null;
  rollParams?: CubeRollParams | null;
  rollSolution?: CubeRollSolution | null;
  countersParams?: CountersBlocksParams | null;
  countersSolution?: CountersBlocksSolution | null;
  barFractionParams?: BarFractionParams | null;
  barFractionSolution?: BarFractionSolution | null;
  balanceLogicParams?: BalanceLogicParams | null;
  balanceLogicSolution?: BalanceLogicSolution | null;
  motionExtendedParams?: MotionExtendedParams | null;
  motionExtendedSolution?: MotionExtendedSolution | null;
  planeMorpherParams?: PlaneMorpherParams | null;
  planeMorpherSolution?: PlaneMorpherSolution | null;
  voxelContainerParams?: VoxelContainerParams | null;
  voxelContainerSolution?: VoxelContainerSolution | null;
  dataCoordsParams?: DataCoordsParams | null;
  dataCoordsSolution?: DataCoordsSolution | null;
  universalMathParams?: UniversalMathParams | null;
  universalMathSolution?: UniversalMathSolution | null;
  clockTimeMoneyParams?: ClockTimeMoneyParams | null;
  clockTimeMoneySolution?: ClockTimeMoneySolution | null;
  protractorShadowParams?: ProtractorShadowParams | null;
  protractorShadowSolution?: ProtractorShadowSolution | null;
  piePigeonholeParams?: PiePigeonholeParams | null;
  piePigeonholeSolution?: PiePigeonholeSolution | null;
  liveGen3DParams?: LiveGen3DParams | null;
}

export const MIN_HOLD_MS = 2600;
export const HOLD_MS_PER_CHAR = 165;

export function defaultHoldMs(text: string): number {
  return Math.max(MIN_HOLD_MS, text.length * HOLD_MS_PER_CHAR);
}

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫'];
const circled = (i: number) => CIRCLED[i] ?? `${i + 1}.`;

type StepDraft = Omit<SolutionStep, 'holdMs' | 'label' | 'id'> & {
  /** label without the circled index; '✅ 结论' style labels set `final` */
  title: string;
  final?: boolean;
  holdMs?: number;
};

function finalize(prefix: string, drafts: StepDraft[]): SolutionStep[] {
  let n = 0;
  return drafts.map((d, idx) => {
    const { title, final, holdMs, ...rest } = d;
    const label = final ? `✅ ${title}` : `${circled(n++)} ${title}`;
    return {
      ...rest,
      id: `${prefix}_${idx + 1}`,
      label,
      holdMs: holdMs ?? defaultHoldMs(d.text) + (d.keyMoment ? 600 : 0),
    };
  });
}

const num = (v: number, digits = 2) => Number(v.toFixed(digits));
const cellName = (c: GridCell) => `第 ${c.row + 1} 行第 ${c.col + 1} 列`;
const key = (c: GridCell) => `${c.row},${c.col}`;

// ============================================================================
// GRID FOLD
// ============================================================================

function buildGridSteps(
  item: PopbookProblemItem,
  p: GridFoldParams,
  sol: GridFoldSolution,
  fullAnswerText: string,
  isOriginalP22: boolean
): SolutionStep[] {
  const vertical = p.foldOrientation === 'vertical';
  const unit = vertical ? '列' : '行';
  const f = p.foldIndex;
  const axisLabel = `第 ${f}｜${f + 1} ${unit}之间`;
  const coordOf = (c: GridCell) => (vertical ? c.col : c.row);
  const isMovingCoord = (k: number) => (p.foldDirection === 'high_to_low' ? k >= f : k < f);
  /** distance in cells from crease (adjacent cell = 1) */
  const distOf = (c: GridCell) => {
    const k = coordOf(c);
    return k >= f ? k - f + 1 : f - k;
  };
  const movingName = vertical
    ? p.foldDirection === 'high_to_low'
      ? '右半边'
      : '左半边'
    : p.foldDirection === 'high_to_low'
      ? '下半边'
      : '上半边';
  const staticName = vertical
    ? p.foldDirection === 'high_to_low'
      ? '左半边'
      : '右半边'
    : p.foldDirection === 'high_to_low'
      ? '上半边'
      : '下半边';
  const inBounds = (c: GridCell) => c.row >= 0 && c.row < p.rows && c.col >= 0 && c.col < p.cols;

  // ---------- Zero shaded guard ----------
  if (!sol.hasShadedCells) {
    return finalize(`${item.id}_empty`, [
      {
        title: '读题',
        text: `折线在${axisLabel}，但纸面上现在没有涂色格。`,
        camera: 'top_ortho',
        from: 0,
        to: 0,
        moveMs: 0,
        spotlight: { crease: true },
      },
      {
        title: '结论',
        final: true,
        text: fullAnswerText,
        to: 0,
        moveMs: 0,
        keyMoment: true,
      },
    ]);
  }

  // ---------- 三下 P22：对折剪孔 → 展开（progress 1 → 0） ----------
  if (isOriginalP22) {
    const staticHoles = sol.overlapCells; // landing cells on the static side = holes visible on folded paper
    const holeDescs = staticHoles.map((c) => {
      const d = distOf(c);
      return d === 1 ? `第 ${c.row + 1} 行的孔紧挨着折痕` : `第 ${c.row + 1} 行的孔离折痕 ${d} 格`;
    });
    const movingHoles = sol.pairs.filter((pr) => pr.sourceShaded).map((pr) => pr.source);
    const allHoles = [...p.shadedCells].sort((a, b) => a.row - b.row || a.col - b.col);
    const rowsWithHoles = Array.from(new Set(allHoles.map((c) => c.row))).sort((a, b) => a - b);
    const byRowCols = rowsWithHoles.map((r) => {
      const cols = allHoles.filter((c) => c.row === r).map((c) => c.col + 1);
      return `第 ${r + 1} 行在第 ${cols.join('、')} 列`;
    });
    const byRowDist = rowsWithHoles.map((r) => {
      const ds = Array.from(new Set(allHoles.filter((c) => c.row === r).map(distOf)));
      const d = ds[0];
      return d === 1 ? `第 ${r + 1} 行两孔都紧挨折痕` : `第 ${r + 1} 行两孔都离折痕 ${d} 格`;
    });
    const n = staticHoles.length;

    const conciseP22Final = `展开后共 ${2 * n} 个圆孔且到折痕距离相等，左右能完全重合，选③！`;

    return finalize(item.id, [
      {
        title: '读题',
        text: `纸已经沿红虚线对折好了，在两层纸上一起剪了 ${n} 个孔：${holeDescs.join('，')}。`,
        camera: 'top_ortho',
        from: 1,
        to: 0.94,
        moveMs: 1100,
        spotlight: { cells: staticHoles.map((c) => ({ ...c, tone: 'focus' })) },
      },
      {
        title: '找规律',
        text: `两层纸是一起剪的，所以 1 个孔会变成 2 个孔；展开后这 2 个孔关于折痕对称，到折痕的距离相等。`,
        formula: `展开后孔数 = 2 × ${n} = ${2 * n}`,
        from: 0.94,
        to: 0.86,
        moveMs: 1100,
        spotlight: { crease: true },
      },
      {
        title: '掀开 90°',
        text: `把上面那层向右掀开 90°：叠在一起的孔分开了，一个留在左边，一个跟着翻到右边。`,
        camera: 'iso_45',
        from: 0.86,
        to: 0.5,
        moveMs: 1500,
        spotlight: { movingCells: movingHoles.map((c) => ({ ...c, tone: 'focus' })) },
      },
      {
        title: '完全展开',
        text: `完全展开铺平，一共 ${2 * n} 个孔：${byRowCols.join('，')}。`,
        camera: 'top_ortho',
        from: 0.5,
        to: 0.16,
        moveMs: 1500,
        keyMoment: true,
        spotlight: { cells: allHoles.map((c) => ({ ...c, tone: 'ok' })) },
      },
      {
        title: '对照距离',
        text: `用距离尺量一量：${byRowDist.join('，')}，左右完全对称。`,
        from: 0.16,
        to: 0.08,
        moveMs: 1150,
        spotlight: { crease: true, distanceCells: allHoles.map((c) => ({ ...c, tone: 'ok' })) },
      },
      {
        title: '结论',
        final: true,
        text: conciseP22Final,
        from: 0.08,
        to: 0,
        moveMs: 1200,
        keyMoment: true,
        spotlight: { cells: allHoles.map((c) => ({ ...c, tone: 'ok' })) },
      },
    ]);
  }

  // ---------- 普通折叠（progress 0 → 1） ----------
  const shadedMoving = sol.pairs.filter((pr) => pr.sourceShaded);
  const coordGroups = new Map<number, MappedCellPair>();
  for (const pr of shadedMoving) {
    const k = coordOf(pr.source);
    if (!coordGroups.has(k)) coordGroups.set(k, pr);
  }
  const ruleItems = Array.from(coordGroups.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([k, pr]) => {
      const landK = coordOf(pr.landing);
      const landDesc =
        landK >= 0 && landK < (vertical ? p.cols : p.rows) ? `第 ${landK + 1} ${unit}` : '纸外';
      return `第 ${k + 1} ${unit}离折线 ${distOf(pr.source)} 格→落到${landDesc}`;
    });
  const rulerCells: SpotlightCell[] = Array.from(coordGroups.values()).map((pr) => ({
    ...pr.source,
    tone: 'focus',
  }));

  const trackPair =
    (p.targetTrackCell &&
      shadedMoving.find((pr) => key(pr.source) === key(p.targetTrackCell!))) ||
    shadedMoving.find(
      (pr) => pr.status === 'mismatch_source_only' || pr.status === 'out_of_bounds_shaded'
    ) ||
    shadedMoving[0] ||
    null;

  // Display positions of the verdict on the folded (flat) paper
  const okCells: SpotlightCell[] = sol.pairs
    .filter((pr) => pr.status === 'overlap_ok')
    .map((pr) => ({ ...pr.landing, tone: 'ok' }));
  const badPairs = sol.pairs.filter(
    (pr) => pr.status === 'mismatch_source_only' || pr.status === 'out_of_bounds_shaded'
  );
  const badCells: SpotlightCell[] = [
    ...badPairs.map((pr) => ({ ...pr.landing, tone: 'bad' as const })),
    ...sol.unpairedStaticShaded.map((c) => ({ ...c, tone: 'bad' as const })),
  ];

  const drafts: StepDraft[] = [];
  let curFoldProg = 0.06;
  drafts.push({
    title: '读题',
    text: `这张 ${p.rows} 行 ${p.cols} 列的方格纸，折线（红虚线）在${axisLabel}。把${movingName}沿折线折到${staticName}，看涂色格能不能完全重合。`,
    camera: 'top_ortho',
    from: 0,
    to: curFoldProg,
    moveMs: 1100,
    spotlight: { crease: true },
  });

  if (ruleItems.length > 0) {
    const nextProg = 0.12;
    drafts.push({
      title: '找规律',
      text: `找规律：折过去时，每一格到折线的距离不变。${ruleItems.join('；')}。`,
      formula: `落点${unit} = 2×${f} + 1 − 原${unit} = ${2 * f + 1} − 原${unit}`,
      from: curFoldProg,
      to: nextProg,
      moveMs: 1150,
      spotlight: { crease: true, distanceCells: rulerCells },
    });
    curFoldProg = nextProg;
  }

  if (trackPair) {
    const landDesc = inBounds(trackPair.landing)
      ? cellName(trackPair.landing)
      : '纸外（超出了纸边）';
    const nextProg = 0.18;
    drafts.push({
      title: '盯住关键格',
      text: `盯住${cellName(trackPair.source)}这一格：它离折线 ${distOf(trackPair.source)} 格，折过去会落在${landDesc}。`,
      from: curFoldProg,
      to: nextProg,
      moveMs: 1150,
      spotlight: {
        movingCells: [{ ...trackPair.source, tone: 'focus' }],
        cells: [{ ...trackPair.landing, tone: 'focus' }],
      },
    });
    curFoldProg = nextProg;
  }

  drafts.push({
    title: '折起 90°',
    text: trackPair
      ? `沿折线把${movingName}折起 90°：它立了起来，关键格正沿着橙色弧线转向${staticName}。`
      : `沿折线把${movingName}折起 90°，它正转向${staticName}。`,
    camera: 'iso_45',
    from: curFoldProg,
    to: 0.5,
    moveMs: 1500,
    spotlight: trackPair
      ? { crease: true, movingCells: [{ ...trackPair.source, tone: 'focus' }] }
      : { crease: true },
  });

  let postFoldProg = 0.88;
  drafts.push({
    title: '折合 180°',
    text: `继续折到 180°，完全合上。看落点：绿色是对上的，红色是没对上的。`,
    camera: 'top_ortho',
    from: 0.5,
    to: postFoldProg,
    moveMs: 1500,
    keyMoment: true,
    spotlight: { cells: [...okCells, ...badCells] },
  });

  if (okCells.length > 0) {
    const okPairs = sol.pairs.filter((pr) => pr.status === 'overlap_ok');
    const shown = okPairs
      .slice(0, 4)
      .map((pr) => `${cellName(pr.source)}→第 ${coordOf(pr.landing) + 1} ${unit}`);
    const nextPost = sol.mismatchCells.length > 0 ? 0.92 : 0.94;
    drafts.push({
      title: `绿色 ${okCells.length} 处重合`,
      text: `绿色 ${okCells.length} 处重合：${shown.join('，')}${okPairs.length > 4 ? ' 等' : ''}，折过来正好盖住原来的涂色格。`,
      from: postFoldProg,
      to: nextPost,
      moveMs: 1100,
      spotlight: { cells: okCells },
    });
    postFoldProg = nextPost;
  }

  if (sol.mismatchCells.length > 0) {
    const reasons = [
      ...badPairs.map((pr) =>
        pr.status === 'out_of_bounds_shaded'
          ? `${cellName(pr.source)}折过去落到了纸外`
          : `${cellName(pr.source)}落到${cellName(pr.landing)}，那里是空白`
      ),
      ...sol.unpairedStaticShaded.map((c) => `${cellName(c)}没有涂色格折过来和它配对`),
    ];
    const nextPost = 0.96;
    drafts.push({
      title: `红色 ${sol.mismatchCells.length} 处没对上`,
      text: `红色 ${sol.mismatchCells.length} 处没对上：${reasons.slice(0, 4).join('；')}${reasons.length > 4 ? ' 等' : ''}。`,
      from: postFoldProg,
      to: nextPost,
      moveMs: 1100,
      spotlight: { cells: badCells },
    });
    postFoldProg = nextPost;
  }

  const conciseFoldFinal = sol.isFullOverlap
    ? `对折后两侧 ${sol.overlapCells.length} 组涂色格到折线距离相等，能完全重合！`
    : `对折后存在 ${sol.mismatchCells.length} 处落点差异，两侧涂色格不能完全重合！`;

  drafts.push({
    title: '结论',
    final: true,
    text: conciseFoldFinal,
    from: postFoldProg,
    to: 1,
    moveMs: 1200,
    keyMoment: true,
    spotlight: { cells: [...okCells, ...badCells] },
  });

  return finalize(item.id, drafts);
}

// ============================================================================
// LINEAR MOTION
// ============================================================================

function buildMotionSteps(
  item: PopbookProblemItem,
  p: LinearMotionParams,
  sol: LinearMotionSolution,
  fullAnswerText: string
): SolutionStep[] {
  const { actorAName: A, actorBName: B, unitLabel: u, timeUnitLabel: tu } = p;
  const vA = p.speedAMPerMin;
  const vB = p.speedBMPerMin;
  const D = p.totalDistanceM;
  const rel = sol.relativeSpeedMPerMin;
  const prog = (t: number) => (sol.maxTimeMin > 0 ? Math.min(1, t / sol.maxTimeMin) : 0);
  const T = num(sol.eventTimeMin);
  const pos = num(sol.eventPositionM, 1);
  const eventProgress = prog(sol.eventTimeMin);

  const readTitle = '读题';
  const drafts: StepDraft[] = [];

  if (p.mode === 'meet') {
    const gap1 = Math.max(0, num(D - rel, 1));
    const landmarks = p.landmarks ?? [];
    const nearest =
      landmarks.length > 0
        ? [...landmarks].sort(
            (a, b) =>
              Math.abs(a.positionM - sol.eventPositionM) - Math.abs(b.positionM - sol.eventPositionM)
          )[0]
        : undefined;
    const sideReason =
      vA > vB
        ? `${A}走得快，所以相遇点在中点（${num(D / 2, 1)}${u}）靠${B}的一侧。`
        : vA === vB
          ? `两人一样快，所以正好在中点（${num(D / 2, 1)}${u}）相遇。`
          : `${B}走得快，所以相遇点在中点（${num(D / 2, 1)}${u}）靠${A}的一侧。`;

    const p1 = Math.min(prog(1), eventProgress * 0.35);
    const p0 = Math.min(0.06, p1 * 0.35);
    const p2 = p1 + (eventProgress - p1) * 0.18;
    const p3 = p1 + (eventProgress - p1) * 0.36;
    const p4 = p1 + (eventProgress - p1) * 0.54;
    const p5 = p1 + (eventProgress - p1) * 0.84;
    const p6 = p1 + (eventProgress - p1) * 0.92;
    const conciseMeetFinal = `两人在出发第 ${T} ${tu}准时相遇，此时距离${A}起点 ${pos}${u}！`;
    void fullAnswerText;

    drafts.push(
      {
        title: readTitle,
        text: `${A}和${B}相距 ${D}${u}，同时出发相向而行：${A}每${tu}走 ${vA}${u}，${B}每${tu}走 ${vB}${u}。`,
        camera: 'iso_45',
        from: 0,
        to: p0,
        moveMs: 1100,
        spotlight: { actors: ['A', 'B'], revealEquationLines: 0 },
      },
      {
        title: `走 1 ${tu}`,
        text: `先看 1 ${tu}：${A}走了 ${vA}${u}，${B}走了 ${vB}${u}，两人合起来走了 ${vA} + ${vB} = ${rel}${u}。`,
        formula: `速度和 = ${vA} + ${vB} = ${rel}（${u}/${tu}）`,
        from: p0,
        to: p1,
        moveMs: 1500,
        spotlight: { walked: true, revealEquationLines: 0 },
      },
      {
        title: '还差多少',
        text:
          gap1 > 0
            ? `这时还相距 ${D} − ${rel} = ${gap1}${u}。每过 1 ${tu}，距离就缩短 ${rel}${u}。`
            : `不到 1 ${tu}两人就相遇了：每过 1 ${tu}距离缩短 ${rel}${u}，比 ${D}${u}还多。`,
        from: p1,
        to: p2,
        moveMs: 1150,
        spotlight: { gap: true, revealEquationLines: 0 },
      },
      {
        title: '列方程',
        text: `设出发后 x ${tu}相遇。等量关系：${A}的路程 + ${B}的路程 = 总路程，列方程 ${vA}x + ${vB}x = ${D}。`,
        formula: `${vA}x + ${vB}x = ${D}`,
        from: p2,
        to: p3,
        moveMs: 1150,
        spotlight: { equationLines: [0, 1], revealEquationLines: 2 },
      },
      {
        title: '解方程',
        text: `合并得 ${rel}x = ${D}，解得 x = ${T}，也就是第 ${T} ${tu}相遇。`,
        formula: `${rel}x = ${D} ⇒ x = ${T}`,
        from: p3,
        to: p4,
        moveMs: 1150,
        spotlight: { equationLines: [2], revealEquationLines: 3 },
      },
      {
        title: `第 ${T} ${tu}相遇`,
        text: `把时间拨到第 ${T} ${tu}：${A}走了 ${num(vA * sol.eventTimeMin, 1)}${u}，${B}走了 ${num(vB * sol.eventTimeMin, 1)}${u}，合起来正好 ${D}${u}，两人相遇！`,
        from: p4,
        to: p5,
        moveMs: 1800,
        keyMoment: true,
        spotlight: { event: true, actors: ['A', 'B'], revealEquationLines: 3 },
      },
      {
        title: '相遇地点',
        text: `相遇地点距${A}起点 ${vA} × ${T} = ${pos}${u}${sol.nearestLandmarkHint ? `，${sol.nearestLandmarkHint}` : ''}。${sideReason}`,
        formula: `${vA} × ${T} = ${pos}（${u}）`,
        from: p5,
        to: p6,
        moveMs: 1150,
        spotlight: {
          event: true,
          landmarkName: nearest?.name,
          equationLines: [3],
          revealEquationLines: 4,
        },
      },
      {
        title: '结论',
        final: true,
        text: conciseMeetFinal,
        from: p6,
        to: eventProgress,
        moveMs: 1250,
        keyMoment: true,
        spotlight: { event: true, revealEquationLines: 4 },
      }
    );
    return finalize(item.id, drafts);
  }

  // ---------- pursuit ----------
  const p0Pursuit = 0.05;
  drafts.push({
    title: readTitle,
    text: `${A}在后、${B}在前，两人相距 ${D}${u}，同时同向出发：${A}每${tu}走 ${vA}${u}，${B}每${tu}走 ${vB}${u}。`,
    camera: 'iso_45',
    from: 0,
    to: p0Pursuit,
    moveMs: 1100,
    spotlight: { actors: ['A', 'B'], revealEquationLines: 0 },
  });

  if (!sol.canMeetOrCatch) {
    const absRel = Math.abs(rel);
    const gap1 = num(D + absRel, 1);
    const gapEnd = num(D + absRel * sol.maxTimeMin, 1);
    const p1Fail = Math.max(0.22, prog(1));
    drafts.push(
      {
        title: `走 1 ${tu}`,
        text:
          absRel === 0
            ? `先看 1 ${tu}：两人都走了 ${vA}${u}，距离一点没变，还是 ${D}${u}。`
            : `先看 1 ${tu}：${A}走了 ${vA}${u}，${B}走了 ${vB}${u}，${A}比${B}慢，距离反而拉大到 ${gap1}${u}。`,
        formula: `速度差 = ${vA} − ${vB} = ${rel}（${u}/${tu}）`,
        from: p0Pursuit,
        to: p1Fail,
        moveMs: 1500,
        spotlight: { walked: true, gap: true, revealEquationLines: 0 },
      },
      {
        title: '越拉越远',
        text:
          absRel === 0
            ? `一直走下去，到第 ${num(sol.maxTimeMin, 1)} ${tu}还是相距 ${D}${u}，永远追不上。`
            : `再往后看：每过 1 ${tu}距离就增加 ${absRel}${u}，到第 ${num(sol.maxTimeMin, 1)} ${tu}已经相距 ${gapEnd}${u}。`,
        from: p1Fail,
        to: 0.85,
        moveMs: 1800,
        keyMoment: true,
        spotlight: { gap: true, actors: ['A', 'B'], revealEquationLines: 2 },
      },
      {
        title: '结论',
        final: true,
        text: `${A}速度不大于${B}，距离无法缩短，所以永远不能追上${B}！`,
        from: 0.85,
        to: 1,
        moveMs: 1300,
        keyMoment: true,
        spotlight: { gap: true, revealEquationLines: 2 },
      }
    );
    return finalize(item.id, drafts);
  }

  const gap1 = num(D - rel, 1);
  const cp1 = Math.max(p0Pursuit + 0.06, Math.min(prog(1), eventProgress * 0.35));
  const cp2 = cp1 + (eventProgress - cp1) * 0.18;
  const cp3 = cp1 + (eventProgress - cp1) * 0.36;
  const cp4 = cp1 + (eventProgress - cp1) * 0.54;
  const cp5 = cp1 + (eventProgress - cp1) * 0.84;
  const cp6 = cp1 + (eventProgress - cp1) * 0.92;
  const concisePursuitFinal = `${A}在出发第 ${T} ${tu}成功追上${B}，此时距离起点 ${pos}${u}！`;
  drafts.push(
    {
      title: `走 1 ${tu}`,
      text: `先看 1 ${tu}：${A}走了 ${vA}${u}，${B}也往前走了 ${vB}${u}，${A}只追近了 ${vA} − ${vB} = ${rel}${u}。`,
      formula: `速度差 = ${vA} − ${vB} = ${rel}（${u}/${tu}）`,
      from: p0Pursuit,
      to: cp1,
      moveMs: 1500,
      spotlight: { walked: true, revealEquationLines: 0 },
    },
    {
      title: '还差多少',
      text: `这时还相距 ${D} − ${rel} = ${gap1}${u}。每过 1 ${tu}，距离只缩短速度差 ${rel}${u}。`,
      from: cp1,
      to: cp2,
      moveMs: 1150,
      spotlight: { gap: true, revealEquationLines: 0 },
    },
    {
      title: '列方程',
      text: `设出发后 x ${tu}追上。等量关系：${A}的路程 − ${B}的路程 = 原来相距的 ${D}${u}，列方程 ${vA}x − ${vB}x = ${D}。`,
      formula: `${vA}x − ${vB}x = ${D}`,
      from: cp2,
      to: cp3,
      moveMs: 1150,
      spotlight: { equationLines: [0, 1], revealEquationLines: 2 },
    },
    {
      title: '解方程',
      text: `合并得 ${rel}x = ${D}，解得 x = ${T}，也就是第 ${T} ${tu}追上。`,
      formula: `${rel}x = ${D} ⇒ x = ${T}`,
      from: cp3,
      to: cp4,
      moveMs: 1150,
      spotlight: { equationLines: [2], revealEquationLines: 3 },
    },
    {
      title: `第 ${T} ${tu}追上`,
      text: `把时间拨到第 ${T} ${tu}：${A}走了 ${num(vA * sol.eventTimeMin, 1)}${u}，${B}走了 ${num(vB * sol.eventTimeMin, 1)}${u}，${A}正好多走 ${D}${u}，追上了${B}！`,
      from: cp4,
      to: cp5,
      moveMs: 1800,
      keyMoment: true,
      spotlight: { event: true, actors: ['A', 'B'], revealEquationLines: 3 },
    },
    {
      title: '追上地点',
      text: `追上地点距${A}起点 ${vA} × ${T} = ${pos}${u}。`,
      formula: `${vA} × ${T} = ${pos}（${u}）`,
      from: cp5,
      to: cp6,
      moveMs: 1150,
      spotlight: { event: true, equationLines: [3], revealEquationLines: 4 },
    },
    {
      title: '结论',
      final: true,
      text: concisePursuitFinal,
      from: cp6,
      to: eventProgress,
      moveMs: 1250,
      keyMoment: true,
      spotlight: { event: true, revealEquationLines: 4 },
    }
  );
  return finalize(item.id, drafts);
}

// ============================================================================
// CUBE NET
// ============================================================================

function buildCubeSteps(
  item: PopbookProblemItem,
  p: CubeNetParams,
  sol: CubeNetSolution,
  fullAnswerText: string
): SolutionStep[] {
  void fullAnswerText;
  const byId = new Map(p.faces.map((fc) => [fc.id, fc]));
  const lbl = (id: number) => byId.get(id)?.label ?? String(id);
  const root = sol.hingeTree.face.id;
  const R = lbl(root);
  const drafts: StepDraft[] = [
    {
      title: '固定底面',
      text: `把 ${R} 号面固定在桌上当底面。`,
      camera: 'top_ortho',
      from: 0,
      to: 0.08,
      moveMs: 1100,
      selectFace: null,
      spotlight: { faceIds: [root], tone: 'focus' },
    },
  ];

  if (!sol.isValidCube) {
    const [a, b] = sol.overlappingFacePairs[0] ?? [root, root];
    const bad: SolutionSpotlight = { faceIds: [a, b], tone: 'bad' };
    drafts.push(
      {
        title: '找出问题面',
        text: `注意 ${lbl(a)} 号和 ${lbl(b)} 号面：沿棱折起后，它们会转向同一面“墙”。`,
        from: 0.08,
        to: 0.24,
        moveMs: 1150,
        spotlight: bad,
      },
      {
        title: '折起 60°',
        text: `折起 60°：${lbl(a)} 号和 ${lbl(b)} 号正朝着同一个位置靠拢。`,
        camera: 'iso_45',
        from: 0.24,
        to: 0.67,
        moveMs: 1500,
        spotlight: bad,
      },
      {
        title: '合拢重叠',
        text: `折到 90°：${lbl(a)} 号和 ${lbl(b)} 号叠在了同一个位置，另一侧却空出一个面，围不成正方体！`,
        from: 0.67,
        to: 0.88,
        moveMs: 1400,
        keyMoment: true,
        spotlight: bad,
      },
      {
        title: '结论',
        final: true,
        text: `折拢后 ${lbl(a)} 号与 ${lbl(b)} 号面重叠冲突，缺一个面，不能围成正方体！`,
        from: 0.88,
        to: 1,
        moveMs: 1250,
        keyMoment: true,
        spotlight: bad,
      }
    );
    return finalize(`${item.id}_${p.presetName}`, drafts);
  }

  const walls = sol.hingeTree.children.map((c) => c.face.id);
  const riders = p.faces
    .map((fc) => fc.id)
    .filter((id) => id !== root && !walls.includes(id));
  const top = sol.oppositeMap[root];

  drafts.push(
    {
      title: '找“墙”',
      text: `和 ${R} 号面直接相连的 ${walls.map(lbl).join('、')} 号面，折起来会立成四周的“墙”。`,
      from: 0.08,
      to: 0.22,
      moveMs: 1150,
      spotlight: { faceIds: walls, tone: 'focus' },
    },
    {
      title: '折起 60°',
      text:
        riders.length > 0
          ? `沿棱把各面一起折起 60°：墙面向上立起，连在墙上的 ${riders.map(lbl).join('、')} 号面也跟着转。`
          : `沿棱把各面一起折起 60°：墙面都向上立起来了。`,
      camera: 'iso_45',
      from: 0.22,
      to: 0.62,
      moveMs: 1500,
      spotlight: { faceIds: riders.length > 0 ? riders : walls, tone: 'focus' },
    },
    {
      title: '合拢',
      text: `折到 90° 完全合拢！${lbl(top)} 号面盖在正上方，和 ${R} 号底面相对。`,
      from: 0.62,
      to: 0.82,
      moveMs: 1400,
      keyMoment: true,
      selectFace: root,
      spotlight: { faceIds: [root, top], tone: 'ok' },
    }
  );

  // All 3 opposite pairs, ascending id order (same order as solver summaryText)
  const seen = new Set<number>();
  const pairs: Array<[number, number]> = [];
  for (const fc of [...p.faces].sort((x, y) => x.id - y.id)) {
    if (seen.has(fc.id)) continue;
    const opp = sol.oppositeMap[fc.id];
    if (opp === undefined) continue;
    seen.add(fc.id);
    seen.add(opp);
    pairs.push([fc.id, opp]);
  }
  const posKey = (r: number, c: number) => `${r},${c}`;
  const byPos = new Map(p.faces.map((fc) => [posKey(fc.row, fc.col), fc]));

  let curCubeProg = 0.82;
  for (let idx = 0; idx < pairs.length; idx++) {
    const [a, b] = pairs[idx];
    const fa = byId.get(a)!;
    const fb = byId.get(b)!;
    let reason: string;
    if (fa.row === fb.row && Math.abs(fa.col - fb.col) === 2 && byPos.get(posKey(fa.row, (fa.col + fb.col) / 2))) {
      const mid = byPos.get(posKey(fa.row, (fa.col + fb.col) / 2))!;
      reason = `${fa.label} 号和 ${fb.label} 号在同一行，中间隔着 ${mid.label} 号面，“隔一相对”。`;
    } else if (fa.col === fb.col && Math.abs(fa.row - fb.row) === 2 && byPos.get(posKey((fa.row + fb.row) / 2, fa.col))) {
      const mid = byPos.get(posKey((fa.row + fb.row) / 2, fa.col))!;
      reason = `${fa.label} 号和 ${fb.label} 号在同一列，中间隔着 ${mid.label} 号面，“隔一相对”。`;
    } else {
      reason = `${fa.label} 号和 ${fb.label} 号不在同一行也不在同一列，它们在“Z 字形”的两端，所以相对。`;
    }
    const nextCubeProg = Number((0.86 + idx * 0.04).toFixed(2));
    drafts.push({
      title: `${fa.label} ⇔ ${fb.label}`,
      text: reason,
      from: curCubeProg,
      to: nextCubeProg,
      moveMs: 1100,
      selectFace: a,
      spotlight: { faceIds: [a, b], tone: 'ok' },
    });
    curCubeProg = nextCubeProg;
  }

  const conciseCubeFinal = `能围成正方体！相对面为 ${pairs.map(([a, b]) => `${lbl(a)}号面 ⇔ ${lbl(b)}号面`).join('，')}！`;

  drafts.push({
    title: '结论',
    final: true,
    text: conciseCubeFinal,
    from: curCubeProg,
    to: 1,
    moveMs: 1250,
    keyMoment: true,
    selectFace: null,
    spotlight: { faceIds: pairs.flat(), tone: 'ok' },
  });
  return finalize(`${item.id}_${p.presetName}`, drafts);
}

// ============================================================================
// SOLID SLICE
// ============================================================================

export function buildSliceConclusion(
  solid: SolidSliceParams['solid'],
  n0: string,
  n90: string,
  n35: string,
  obliqueTouchesCap = false
): string {
  void solid;
  void obliqueTouchesCap;
  return `① 横切截面是${n0}；② 竖切截面是${n90}；③ 斜切 35° 截面是${n35}！`;
}

function buildSliceSteps(item: PopbookProblemItem, base: SolidSliceParams): SolutionStep[] {
  const solidName = base.solid === 'cylinder' ? '圆柱' : '正方体';
  const isOffCenter = Math.abs(base.offsetNormalized) > 0.02;
  const at = (deg: number, preset: SolidSliceParams['slicePreset']) => {
    const patch: Partial<SolidSliceParams> = { tiltAngleDeg: deg, slicePreset: preset };
    return { patch, sol: solveSolidSlice({ ...base, ...patch }) };
  };
  const h = at(0, 'horizontal');
  const v = at(90, 'vertical_axis');
  const o = at(35, 'oblique');
  const knife: SolutionSpotlight = { knife: true, tone: 'focus' };
  const section: SolutionSpotlight = { section: true, tone: 'ok' };
  const SPLIT = 0.85;

  const drafts: StepDraft[] = [
    {
      title: '横切',
      text: `第一刀：刀面和底面平行，水平横切${solidName}。`,
      camera: 'iso_45',
      slicePatch: h.patch,
      from: 0,
      to: 0.16,
      moveMs: 1100,
      spotlight: knife,
    },
    {
      title: '拉开看切口',
      text: `把上下两半拉开，切口是${h.sol.sectionShapeName}：${h.sol.explanation}`,
      from: 0.16,
      to: SPLIT,
      moveMs: 1450,
      keyMoment: true,
      spotlight: section,
    },
    {
      title: '竖切 90°',
      text: isOffCenter
        ? `第二刀：把刀竖起来（90°），沿着当前偏心位置从上往下切${solidName}。`
        : `第二刀：把刀竖起来（90°），沿着中间从上往下切${solidName}。`,
      slicePatch: v.patch,
      from: 0,
      to: 0.16,
      moveMs: 1100,
      spotlight: knife,
    },
    {
      title: '拉开看切口',
      text: `拉开后，切口是${v.sol.sectionShapeName}：${v.sol.explanation}`,
      from: 0.16,
      to: SPLIT,
      moveMs: 1450,
      keyMoment: true,
      spotlight: section,
    },
    {
      title: '斜切 35°',
      text: `第三刀：把刀斜过来 35°，斜着切过${solidName}${base.solid === 'cylinder' && !o.sol.cutsTopCap && !o.sol.cutsBottomCap ? '的侧面' : ''}。`,
      slicePatch: o.patch,
      from: 0,
      to: 0.16,
      moveMs: 1100,
      spotlight: knife,
    },
    {
      title: '拉开看切口',
      text: `拉开后，切口是${o.sol.sectionShapeName}：${o.sol.explanation}`,
      from: 0.16,
      to: 0.72,
      moveMs: 1450,
      keyMoment: true,
      spotlight: section,
    },
    {
      title: '结论',
      final: true,
      text: buildSliceConclusion(
        base.solid,
        h.sol.sectionShapeName,
        v.sol.sectionShapeName,
        o.sol.sectionShapeName,
        o.sol.cutsTopCap || o.sol.cutsBottomCap
      ),
      from: 0.72,
      to: 0.96,
      moveMs: 1300,
      keyMoment: true,
      spotlight: section,
    },
  ];
  return finalize(`${item.id}_${base.solid}`, drafts);
}

// ============================================================================
// ENTRY
// ============================================================================

export function buildSolutionScript(
  item: PopbookProblemItem,
  ctx: SolutionScriptContext
): SolutionScript {
  if (item.engineType === 'CUBE_ROLL_STAMP') {
    const rp = ctx.rollParams ?? item.cubeRoll ?? null;
    if (rp) {
      const rsol = ctx.rollSolution ?? solveCubeRoll(rp);
      return buildCubeRollScriptObject(item, rp, rsol);
    }
  }

  if (item.engineType === 'COUNTERS_BLOCKS_3D') {
    const p = ctx.countersParams ?? item.countersBlocks ?? null;
    if (p) {
      const sol = ctx.countersSolution ?? solveCountersBlocks(p);
      return buildCountersBlocksScriptObject(p, sol, item.id);
    }
  }

  if (item.engineType === 'BAR_FRACTION_3D') {
    const p = ctx.barFractionParams ?? item.barFraction ?? null;
    if (p) {
      const sol = ctx.barFractionSolution ?? solveBarFraction(p);
      return buildBarFractionScriptObject(p, sol, item.id);
    }
  }

  if (item.engineType === 'BALANCE_LOGIC_3D') {
    const p = ctx.balanceLogicParams ?? item.balanceLogic ?? null;
    if (p) {
      const sol = ctx.balanceLogicSolution ?? solveBalanceLogic(p);
      return buildBalanceLogicScriptObject(p, sol, item.id);
    }
  }

  if (item.engineType === 'MOTION_EXTENDED_3D') {
    const p = ctx.motionExtendedParams ?? item.motionExtended ?? null;
    if (p) {
      const sol = ctx.motionExtendedSolution ?? solveMotionExtended(p);
      return buildMotionExtendedScriptObject(p, sol, item.id);
    }
  }

  if (item.engineType === 'PLANE_MORPHER_3D') {
    const p = ctx.planeMorpherParams ?? item.planeMorpher ?? null;
    if (p) {
      const sol = ctx.planeMorpherSolution ?? solvePlaneMorpher(p);
      return buildPlaneMorpherScriptObject(p, sol, item.id);
    }
  }

  if (item.engineType === 'VOXEL_CONTAINER_3D') {
    const p = ctx.voxelContainerParams ?? item.voxelContainer ?? null;
    if (p) {
      const sol = ctx.voxelContainerSolution ?? solveVoxelContainer(p);
      return buildVoxelContainerScriptObject(p, sol, item.id);
    }
  }

  if (item.engineType === 'DATA_COORDS_3D') {
    const p = ctx.dataCoordsParams ?? item.dataCoords ?? null;
    if (p) {
      const sol = ctx.dataCoordsSolution ?? solveDataCoords(p);
      return buildDataCoordsScriptObject(p, sol, item.id);
    }
  }

  if (item.engineType === 'UNIVERSAL_MATH_3D') {
    const p = ctx.universalMathParams ?? item.universalMath ?? null;
    if (p) {
      const sol = ctx.universalMathSolution ?? solveUniversalMath(p);
      return buildUniversalMathScriptObject(p, sol, item.id);
    }
  }

  if (item.engineType === 'CLOCK_TIME_MONEY_3D') {
    const p = ctx.clockTimeMoneyParams ?? item.clockTimeMoney ?? null;
    if (p) {
      const sol = ctx.clockTimeMoneySolution ?? solveClockTimeMoney(p);
      return buildClockTimeMoneyScriptObject(p, sol, item.id);
    }
  }

  if (item.engineType === 'PROTRACTOR_SHADOW_3D') {
    const p = ctx.protractorShadowParams ?? item.protractorShadow ?? null;
    if (p) {
      const sol = ctx.protractorShadowSolution ?? solveProtractorShadow(p);
      return buildProtractorShadowScriptObject(p, sol, item.id);
    }
  }

  if (item.engineType === 'PIE_PIGEONHOLE_3D') {
    const p = ctx.piePigeonholeParams ?? item.piePigeonhole ?? null;
    if (p) {
      const sol = ctx.piePigeonholeSolution ?? solvePiePigeonhole(p);
      return buildPiePigeonholeScriptObject(p, sol, item.id);
    }
  }

  if (item.engineType === 'LIVE_GEN_3D') {
    const p = ctx.liveGen3DParams ?? item.liveGen3D ?? null;
    const rawSteps =
      p && Array.isArray(p.steps) && p.steps.length > 0
        ? p.steps
        : [
            {
              title: '观察题意',
              narration: p?.stemText || item.stemText,
              cameraPreset: 'iso_45' as const,
            },
            {
              title: '得出结论',
              narration: p?.fullAnswerText || item.fullAnswerText,
              cameraPreset: 'iso_45' as const,
            },
          ];
    const N = Math.max(1, rawSteps.length);
    const drafts: StepDraft[] = rawSteps.map((st, i) => {
      const narration = (st.narration || '').trim() || st.title || '观察当前 3D 场景变化。';
      const isLast = i === N - 1;
      return {
        title: st.title || (isLast ? '结论' : `第 ${i + 1} 步`),
        text: narration,
        formula: st.formula,
        camera: st.cameraPreset || 'iso_45',
        from: Number((i / N).toFixed(4)),
        // Keep non-final step end strictly inside step `i` (`i + 0.9999`) so holding at step end
        // NEVER prematurely snaps `Math.floor(progress * N)` into step `i + 1` while keeping `to ≈ (i+1)/N`!
        to: isLast ? 1 : Number(((i + 0.9999) / N).toFixed(4)),
        // Unhurried storybook motion (2.8s ~ 5.2s per step) so children can clearly follow every object moving
        moveMs: Math.min(5200, Math.max(2800, narration.length * 125)),
        final: isLast,
        keyMoment: isLast,
      };
    });
    const stepsLive = finalize(item.id, drafts);
    const codeHash = p?.sceneCode ? `${p.sceneCode.length}_${p.sceneCode.slice(0, 32)}` : 'empty';
    return {
      key: `${item.id}|LIVE_GEN_3D|${N}|${codeHash}`,
      steps: stepsLive,
      answerText:
        p?.fullAnswerText ||
        (stepsLive.length > 0 ? stepsLive[stepsLive.length - 1].text : item.fullAnswerText),
    };
  }

  let steps: SolutionStep[] = [];
  let keyPayload: unknown = null;

  if (item.engineType === 'SOLID_SLICE' && ctx.sliceParams) {
    const base: SolidSliceParams = {
      ...ctx.sliceParams,
      tiltAngleDeg: 0,
      slicePreset: 'horizontal',
    };
    steps = buildSliceSteps(item, base);
    keyPayload = { solid: base.solid, offset: base.offsetNormalized };
  } else {
    // Final answer text comes from the very same liveNarration used by 「完整解法」
    const narration = buildLiveNarration(item, {
      gridParams: ctx.gridParams,
      gridSolution: ctx.gridSolution,
      motionParams: ctx.motionParams,
      motionSolution: ctx.motionSolution,
      cubeParams: ctx.cubeParams,
      cubeSolution: ctx.cubeSolution,
      sliceParams: ctx.sliceParams,
      sliceSolution: ctx.sliceSolution ?? null,
    });

    if (item.engineType === 'GRID_FOLD_2D3D' && ctx.gridParams && ctx.gridSolution) {
      const isOriginalP22 =
        item.id === 'bsdb_3b_p22_fold_cut' && !narration.isModifiedFromOriginal;
      steps = buildGridSteps(item, ctx.gridParams, ctx.gridSolution, narration.fullAnswerText, isOriginalP22);
      const gp = ctx.gridParams;
      keyPayload = {
        f: gp.foldIndex,
        o: gp.foldOrientation,
        d: gp.foldDirection,
        s: gp.shadedCells.map(key).sort(),
      };
    } else if (item.engineType === 'LINEAR_MOTION' && ctx.motionParams && ctx.motionSolution) {
      steps = buildMotionSteps(item, ctx.motionParams, ctx.motionSolution, narration.fullAnswerText);
      const mp = ctx.motionParams;
      keyPayload = { m: mp.mode, d: mp.totalDistanceM, a: mp.speedAMPerMin, b: mp.speedBMPerMin };
    } else if (item.engineType === 'CUBE_NET_FOLD' && ctx.cubeParams && ctx.cubeSolution) {
      steps = buildCubeSteps(item, ctx.cubeParams, ctx.cubeSolution, narration.fullAnswerText);
      keyPayload = { n: ctx.cubeParams.presetName, r: ctx.cubeParams.rootFaceId };
    }
  }

  return {
    key: `${item.id}|${JSON.stringify(keyPayload)}`,
    steps,
    answerText: steps.length > 0 ? steps[steps.length - 1].text : item.fullAnswerText,
  };
}
