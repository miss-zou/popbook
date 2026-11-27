import {
  ActDefinition,
  BalanceLogicParams,
  BarFractionParams,
  ClockTimeMoneyParams,
  CountersBlocksParams,
  CubeNetParams,
  CubeNetSolution,
  CubeRollParams,
  CubeRollSolution,
  DataCoordsParams,
  GridFoldParams,
  GridFoldSolution,
  LinearMotionParams,
  LinearMotionSolution,
  LiveGen3DParams,
  MotionExtendedParams,
  PiePigeonholeParams,
  PlaneMorpherParams,
  PopbookProblemItem,
  ProtractorShadowParams,
  SolidSliceParams,
  SolidSliceSolution,
  SolutionStep,
  UniversalMathParams,
  VoxelContainerParams,
} from './schema';
import { buildCubeRollNarration, solveCubeRoll } from './cubeRollSolver';
import {
  BarFractionSolution,
  buildBarFractionScript,
  buildCountersBlocksScript,
  CountersBlocksSolution,
  solveBarFraction,
  solveCountersBlocks,
} from './numberAlgebraSolvers';
import {
  BalanceLogicSolution,
  buildBalanceLogicScript,
  buildMotionExtendedScript,
  MotionExtendedSolution,
  solveBalanceLogic,
  solveMotionExtended,
} from './logicMotionExtSolvers';
import {
  buildPlaneMorpherScript,
  buildVoxelContainerScript,
  PlaneMorpherSolution,
  solvePlaneMorpher,
  solveVoxelContainer,
  VoxelContainerSolution,
} from './geometrySolidExtSolvers';
import {
  buildDataCoordsScript,
  buildUniversalMathScript,
  DataCoordsSolution,
  solveDataCoords,
  solveUniversalMath,
  UniversalMathSolution,
} from './dataUniversalSolvers';
import {
  buildClockTimeMoneyScript,
  buildPiePigeonholeScript,
  buildProtractorShadowScript,
  ClockTimeMoneySolution,
  PiePigeonholeSolution,
  ProtractorShadowSolution,
  solveClockTimeMoney,
  solvePiePigeonhole,
  solveProtractorShadow,
} from './curriculumCompleteSolvers';

export interface LiveNarration {
  acts: ActDefinition[];
  clueText: string;
  fullAnswerText: string;
  isModifiedFromOriginal: boolean;
}

function sameGridParams(a?: GridFoldParams, b?: GridFoldParams | null): boolean {
  if (!a || !b) return true;
  if (
    a.rows !== b.rows ||
    a.cols !== b.cols ||
    a.foldOrientation !== b.foldOrientation ||
    a.foldIndex !== b.foldIndex ||
    a.foldDirection !== b.foldDirection ||
    a.shadedCells.length !== b.shadedCells.length
  ) {
    return false;
  }
  const setA = new Set(a.shadedCells.map((c) => `${c.row},${c.col}`));
  return b.shadedCells.every((c) => setA.has(`${c.row},${c.col}`));
}

function sameMotionParams(a?: LinearMotionParams, b?: LinearMotionParams | null): boolean {
  if (!a || !b) return true;
  return (
    a.mode === b.mode &&
    a.totalDistanceM === b.totalDistanceM &&
    a.speedAMPerMin === b.speedAMPerMin &&
    a.speedBMPerMin === b.speedBMPerMin
  );
}

function sameCubeParams(a?: CubeNetParams, b?: CubeNetParams | null): boolean {
  if (!a || !b) return true;
  return a.presetName === b.presetName && a.rootFaceId === b.rootFaceId;
}

export function buildLiveNarration(
  item: PopbookProblemItem,
  ctx: {
    gridParams: GridFoldParams | null;
    gridSolution: GridFoldSolution | null;
    motionParams: LinearMotionParams | null;
    motionSolution: LinearMotionSolution | null;
    cubeParams: CubeNetParams | null;
    cubeSolution: CubeNetSolution | null;
    sliceParams: SolidSliceParams | null;
    sliceSolution: SolidSliceSolution | null;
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
): LiveNarration {
  // ==================== 1. GRID FOLD & PUNCHED HOLE ====================
  if (item.engineType === 'GRID_FOLD_2D3D' && ctx.gridParams && ctx.gridSolution) {
    const p = ctx.gridParams;
    const sol = ctx.gridSolution;
    const modified = !sameGridParams(item.gridFold, p);
    const axisLabel =
      p.foldOrientation === 'vertical'
        ? `第 ${p.foldIndex}｜${p.foldIndex + 1} 列之间`
        : `第 ${p.foldIndex}｜${p.foldIndex + 1} 行之间`;

    // Zero shaded cells guard (P0-3): never output "0处未对上 / 不能重合(0处差异)"!
    if (!sol.hasShadedCells) {
      const emptyActs = item.acts.map((act, idx): ActDefinition => ({
        ...act,
        subtitle:
          idx === 0
            ? '当前纸面上已擦空（0 个涂色格）。请先在 0° 平铺态点击上方纸面涂上至少 1 格，再猜想和折纸验证！'
            : '纸面上暂无涂色格，请切回「0° 平铺」点击方格添加涂色后再观察折叠轨迹。',
        quickQuestion: undefined,
      }));
      return {
        acts: emptyActs,
        clueText: '先在平铺纸面上点选 1 个或多个涂色格，再观察它们到红虚线折痕的距离关系。',
        fullAnswerText: '当前纸面有 0 个涂色格，暂无重合对象。请点击「重置」恢复原题，或点击任意方格涂色后再试！',
        isModifiedFromOriginal: true,
      };
    }

    // Special textbook unfold flow for unmodified BSDB 3B P22 (starts at 180 deg folded -> unfolds to 0 deg!)
    if (item.id === 'bsdb_3b_p22_fold_cut' && !modified) {
      return {
        acts: item.acts,
        clueText: item.clueText,
        fullAnswerText: item.fullAnswerText,
        isModifiedFromOriginal: false,
      };
    }

    const shadedMoving = sol.pairs.filter((pair) => pair.sourceShaded);
    const firstMismatch = sol.pairs.find(
      (pair) => pair.status === 'mismatch_source_only' || pair.status === 'out_of_bounds_shaded'
    );

    let landedDetail = '';
    if (sol.isFullOverlap) {
      landedDetail = `切回俯视核对：移动侧 ${sol.overlapCells.length} 格折过去与静态侧涂色格到折线距离完全相等，两侧 100% 完全重合！`;
    } else if (firstMismatch?.status === 'out_of_bounds_shaded') {
      landedDetail = `切回俯视核对：第 ${firstMismatch.source.row + 1} 行第 ${firstMismatch.source.col + 1} 列折过${axisLabel}后超出了纸张左边界落空，共有 ${sol.mismatchCells.length} 处未对上！`;
    } else if (firstMismatch) {
      landedDetail = `切回俯视核对：第 ${firstMismatch.source.row + 1} 行第 ${firstMismatch.source.col + 1} 列落在第 ${firstMismatch.landing.col + 1} 列（空白无涂色），共有 ${sol.mismatchCells.length} 处差异没对上！`;
    } else if (sol.unpairedStaticShaded.length > 0) {
      const u = sol.unpairedStaticShaded[0];
      landedDetail = `切回俯视核对：第 ${u.row + 1} 行第 ${u.col + 1} 列没有对称涂色格落过来配对，共 ${sol.mismatchCells.length} 处未对上！`;
    }

    const acts = item.acts.map((act, idx): ActDefinition => {
      if (idx === 0) {
        return {
          ...act,
          defaultProgress: 0,
          subtitle: `当前折线在${axisLabel}（共 ${p.shadedCells.length} 个涂色/孔位格）。先猜一猜：沿红虚线对折两侧能完全重合吗？`,
          quickQuestion: {
            prompt: `观察当前纸面（折线在${axisLabel}）：对折后两侧图案能完全重合吗？`,
            options: ['能完全重合', '不能完全重合'],
            correctIndex: sol.isFullOverlap ? 0 : 1,
            feedbackCorrect: sol.isFullOverlap
              ? '判断完全正确！每一对涂色格到折线的格数都相等，折过去严丝合缝重合！'
              : `眼力真准！当前确实不能完全重合（有 ${sol.mismatchCells.length} 处差异），点第 2 幕折起 90° 看清原因。`,
            feedbackRetry: sol.isFullOverlap
              ? '再数一数每格到红虚线的距离！现在两侧其实已经完全对称了，拖滑杆折合验证一下！'
              : '别急！数数看每一行左右涂色格离红虚线的格数是不是一样？拖滑杆折过去看看！',
          },
        };
      }
      if (idx === 1) {
        const trackPair = shadedMoving[0];
        const distCells = trackPair
          ? Math.abs(
              (p.foldOrientation === 'vertical' ? trackPair.source.col : trackPair.source.row) +
                0.5 -
                p.foldIndex
            ) + 0.5
          : 1;
        const targetDesc =
          trackPair && trackPair.targetInBounds
            ? `第 ${trackPair.landing.col + 1} 列`
            : '纸张外侧（落空）';
        return {
          ...act,
          defaultProgress: 0.52,
          subtitle: trackPair
            ? `沿${axisLabel}抬起 90°：第 ${trackPair.source.row + 1} 行第 ${trackPair.source.col + 1} 列距折线 ${Math.round(distCells)} 格，将落向${targetDesc}。`
            : act.subtitle,
        };
      }
      if (idx === 2) {
        return {
          ...act,
          defaultProgress: 1,
          subtitle: landedDetail || act.subtitle,
        };
      }
      return act;
    });

    const fullAnswerText = !modified
      ? item.fullAnswerText
      : sol.isFullOverlap
        ? `【当前纸面实时解答】能完全重合！折线在${axisLabel}，两侧全部 ${sol.overlapCells.length} 组涂色格到折线的距离逐一相等，折合后无任何错位。`
        : `【当前纸面实时解答】不能完全重合。折线在${axisLabel}，折合后重合 ${sol.overlapCells.length} 处，有 ${sol.mismatchCells.length} 处未配对（${landedDetail.replace('切回俯视核对：', '')}）。`;

    return {
      acts,
      clueText: `抓住对称轴距离相等：折线在${axisLabel}，折线一侧第 k 格必落在另一侧第 k 格。`,
      fullAnswerText,
      isModifiedFromOriginal: modified,
    };
  }

  // ==================== 2. LINEAR MOTION (Spoiler-Free Tab Titles!) ====================
  if (item.engineType === 'LINEAR_MOTION' && ctx.motionParams && ctx.motionSolution) {
    const p = ctx.motionParams;
    const sol = ctx.motionSolution;
    const modified = !sameMotionParams(item.linearMotion, p);
    const u = p.unitLabel;
    const tu = p.timeUnitLabel;

    const progressOneMin = sol.maxTimeMin > 0 ? Math.min(1, 1 / sol.maxTimeMin) : 0;
    const progressEvent =
      sol.canMeetOrCatch && sol.maxTimeMin > 0 ? sol.eventTimeMin / sol.maxTimeMin : 1;

    const oneMinGap =
      p.mode === 'meet'
        ? Math.max(0, p.totalDistanceM - (p.speedAMPerMin + p.speedBMPerMin))
        : p.totalDistanceM - (p.speedAMPerMin - p.speedBMPerMin);

    const eventTimeLabel = Number(sol.eventTimeMin.toFixed(2));
    const eventPosLabel = Number(sol.eventPositionM.toFixed(1));

    const acts: ActDefinition[] = item.acts.map((act, idx) => {
      if (idx === 0) {
        let dynamicQ = act.quickQuestion;
        if (act.quickQuestion) {
          if (p.mode === 'meet') {
            const correctIdx =
              p.speedAMPerMin > p.speedBMPerMin ? 0 : p.speedAMPerMin === p.speedBMPerMin ? 1 : 2;
            dynamicQ = {
              prompt: `总路程 ${p.totalDistanceM}${u}（中点 ${p.totalDistanceM / 2}${u}）。${p.actorAName}（${p.speedAMPerMin}${u}/${tu}）与${p.actorBName}（${p.speedBMPerMin}${u}/${tu}）同时相向出发，会在哪一侧相遇？`,
              options: [
                `中点偏右（靠近${p.actorBName}侧）`,
                `正中间 ${p.totalDistanceM / 2}${u} 处`,
                `中点偏左（靠近${p.actorAName}侧）`,
              ],
              correctIndex: correctIdx,
              feedbackCorrect:
                correctIdx === 1
                  ? '完全正确！两人速度相等，恰好在正中间相遇！'
                  : '判断精准！同时出发相向而行，速度快的人走的路程超过一半！',
              feedbackRetry: '想一想：两人走的时间完全相同，谁的速度快，谁走的路程就比中点多还是少？',
            };
          } else {
            const diff = p.speedAMPerMin - p.speedBMPerMin;
            dynamicQ =
              diff > 0
                ? {
                    prompt: `同向追及：${p.actorAName}（${p.speedAMPerMin}${u}/${tu}）在后追${p.actorBName}（${p.speedBMPerMin}${u}/${tu}），每过 1 ${tu}两人距离缩短多少？`,
                    options: [
                      `缩短 ${diff}${u}`,
                      `缩短 ${p.speedAMPerMin + p.speedBMPerMin}${u}`,
                      `距离反而拉大`,
                    ],
                    correctIndex: 0,
                    feedbackCorrect: `完全正确！同向追及时，每 1 ${tu}追近的是“速度差”（${p.speedAMPerMin} - ${p.speedBMPerMin} = ${diff}${u}）！`,
                    feedbackRetry: `注意两人同向都在往前走哦！${p.actorAName}走 ${p.speedAMPerMin}${u}的同时，${p.actorBName}也往前走了 ${p.speedBMPerMin}${u}。`,
                  }
                : {
                    prompt: `同向出发：后面的${p.actorAName}（${p.speedAMPerMin}${u}/${tu}）比前面的${p.actorBName}（${p.speedBMPerMin}${u}/${tu}）慢，能追上吗？`,
                    options: [`不能追上，每${tu}反而拉远 ${Math.abs(diff)}${u}`, '能追上', '距离保持不变'],
                    correctIndex: diff < 0 ? 0 : 2,
                    feedbackCorrect: `好眼力！后车速度小于前车，每 1 ${tu}反而被甩开 ${Math.abs(diff)}${u}，永远追不上！`,
                    feedbackRetry: '比较一下两人的速度：后面的人走得慢，前面的人走得快，间距会变小还是变大？',
                  };
          }
        }

        return {
          ...act,
          defaultProgress: 0,
          motionTargetKind: 'start',
          subtitle:
            p.mode === 'meet'
              ? `总长 ${p.totalDistanceM}${u}，${p.actorAName}（${p.speedAMPerMin}${u}/${tu}）与${p.actorBName}（${p.speedBMPerMin}${u}/${tu}）同时相向出发。`
              : `初始相距 ${p.totalDistanceM}${u}，${p.actorAName}（${p.speedAMPerMin}${u}/${tu}）在后同向追赶前方的${p.actorBName}（${p.speedBMPerMin}${u}/${tu}）。`,
          quickQuestion: dynamicQ,
        };
      }

      if (idx === 1) {
        return {
          ...act,
          title:
            p.mode === 'meet'
              ? `第 2 幕 · 看 1 ${tu}合走`
              : `第 2 幕 · 看 1 ${tu}变化`,
          defaultProgress: progressOneMin,
          motionTargetKind: 'one_unit',
          subtitle:
            p.mode === 'meet'
              ? `拨到第 1 ${tu}：${p.actorAName}走 ${p.speedAMPerMin}${u}，${p.actorBName}走 ${p.speedBMPerMin}${u}，合走 ${sol.relativeSpeedMPerMin}${u}，还相距 ${oneMinGap}${u}！`
              : sol.canMeetOrCatch
                ? `拨到第 1 ${tu}：${p.actorAName}走 ${p.speedAMPerMin}${u}，${p.actorBName}同向走 ${p.speedBMPerMin}${u}，追近 ${sol.relativeSpeedMPerMin}${u}，还差 ${oneMinGap}${u}！`
                : `拨到第 1 ${tu}：${p.actorAName}只走 ${p.speedAMPerMin}${u}，${p.actorBName}走了 ${p.speedBMPerMin}${u}，间距反而拉大到 ${oneMinGap}${u}！`,
        };
      }

      if (idx === 2) {
        // P0-6: Tab title NEVER spoils exact number (7分 / 6分 / 42分) before user opens Act 3!
        return {
          ...act,
          title:
            p.mode === 'meet' ? '第 3 幕 · 相遇揭晓' : '第 3 幕 · 追及揭晓',
          defaultProgress: progressEvent,
          motionTargetKind: 'event',
          subtitle: sol.canMeetOrCatch
            ? p.mode === 'meet'
              ? `${p.speedAMPerMin}x + ${p.speedBMPerMin}x = ${p.totalDistanceM} ⇒ ${sol.relativeSpeedMPerMin}x = ${p.totalDistanceM} ⇒ 第 ${eventTimeLabel}${tu}相遇！距${p.actorAName}起点 ${eventPosLabel}${u}${sol.nearestLandmarkHint ? `（${sol.nearestLandmarkHint}）` : ''}。`
              : `${p.speedAMPerMin}x - ${p.speedBMPerMin}x = ${p.totalDistanceM} ⇒ ${sol.relativeSpeedMPerMin}x = ${p.totalDistanceM} ⇒ 第 ${eventTimeLabel}${tu}追上！距${p.actorAName}起点 ${eventPosLabel}${u}。`
            : p.speedAMPerMin === p.speedBMPerMin
              ? `等速同向反例：${p.actorAName}与${p.actorBName}速度相同（${p.speedAMPerMin}${u}/${tu}），间距始终保持 ${p.totalDistanceM}${u}，永远无法追上！`
              : `慢追快反例：${p.actorAName}速度（${p.speedAMPerMin}）< ${p.actorBName}速度（${p.speedBMPerMin}），每${tu}被拉开 ${Math.abs(sol.relativeSpeedMPerMin)}${u}，永远无法追上！`,
        };
      }

      return {
        ...act,
        defaultProgress: Math.min(1, 0.5),
        motionTargetKind: 'sandbox',
        subtitle: `当前：${p.mode === 'meet' ? '相向相遇' : '同向追及'}（速度 ${p.speedAMPerMin}/${p.speedBMPerMin}）。可切换方向或试“慢追快”反例观察变化！`,
      };
    });

    const fullAnswerText = sol.canMeetOrCatch
      ? p.mode === 'meet'
        ? `解：设出发后 x ${tu}相遇。列方程 ${p.speedAMPerMin}x + ${p.speedBMPerMin}x = ${p.totalDistanceM}，得 ${sol.relativeSpeedMPerMin}x = ${p.totalDistanceM}，解得 x = ${eventTimeLabel}（${tu}）。第 1 ${tu}结束时相距 ${oneMinGap}${u}；相遇地点距${p.actorAName}起点 ${p.speedAMPerMin} × ${eventTimeLabel} = ${eventPosLabel}（${u}）${sol.nearestLandmarkHint ? `，${sol.nearestLandmarkHint}` : ''}。`
        : `解：设同向出发后 x ${tu}追上。根据“路程差 = 初始相距”，列方程 ${p.speedAMPerMin}x - ${p.speedBMPerMin}x = ${p.totalDistanceM}，得 ${sol.relativeSpeedMPerMin}x = ${p.totalDistanceM}，解得 x = ${eventTimeLabel}（${tu}）。第 1 ${tu}结束时还差 ${oneMinGap}${u}；追上地点距${p.actorAName}起点 ${eventPosLabel}${u}。`
      : p.speedAMPerMin === p.speedBMPerMin
        ? `当前为同向出发，且${p.actorAName}与${p.actorBName}速度相等（均为 ${p.speedAMPerMin}${u}/${tu}），间距始终保持 ${p.totalDistanceM}${u} 不变，不能追上（永远无法追上）。`
        : `当前为同向出发，且后方${p.actorAName}速度（${p.speedAMPerMin}${u}/${tu}）小于前方${p.actorBName}速度（${p.speedBMPerMin}${u}/${tu}），每${tu}距离增大 ${Math.abs(sol.relativeSpeedMPerMin)}${u}，不能追上（永远无法追上）。`;

    return {
      acts,
      clueText:
        p.mode === 'meet'
          ? `抓住不变量：相向而行时，“${p.actorAName}路程 + ${p.actorBName}路程 = 总路程 ${p.totalDistanceM}${u}”，每 1 ${tu}缩短速度和（${sol.relativeSpeedMPerMin}${u}）。`
          : sol.canMeetOrCatch
            ? `抓住不变量：同向追及时，“${p.actorAName}路程 - ${p.actorBName}路程 = 初始距离 ${p.totalDistanceM}${u}”，每 1 ${tu}只缩短速度差（${sol.relativeSpeedMPerMin}${u}）。`
            : `追及前提：同向追赶时，只有后方速度大于前方速度，两人间距才会缩小。`,
      fullAnswerText,
      isModifiedFromOriginal: modified,
    };
  }

  // ==================== 3. CUBE NET FOLD ====================
  if (item.engineType === 'CUBE_NET_FOLD' && ctx.cubeParams && ctx.cubeSolution) {
    const p = ctx.cubeParams;
    const sol = ctx.cubeSolution;
    const modified = !sameCubeParams(item.cubeNet, p);
    const byId = new Map(p.faces.map((f) => [f.id, f]));
    const rootLabel = byId.get(p.rootFaceId)?.label ?? String(p.rootFaceId);

    const acts: ActDefinition[] = item.acts.map((act, idx) => {
      if (idx === 0) {
        if (!sol.isValidCube) {
          return {
            ...act,
            subtitle: `当前展开图：${p.presetName}（以 ${rootLabel} 号面做底面）。先想一想：这 6 个正方形折起来能围成完整的正方体吗？`,
            quickQuestion: {
              prompt: `观察当前「${p.presetName}」，沿棱折起 90° 后能围成正方体吗？`,
              options: ['能围成正方体', '不能，会有两个面转到同一侧重叠'],
              correctIndex: 1,
              feedbackCorrect: `好眼力！${sol.summaryText.replace('不能围成正方体：', '')}，同时另一侧会缺一个面！`,
              feedbackRetry: '沿着 3 号底面把左右两翼折起来想象一下，1 号和 4 号分别会转到哪一面墙？',
            },
          };
        }

        const trueOppId = sol.oppositeMap[p.rootFaceId];
        const trueOppLabel = `${byId.get(trueOppId)?.label ?? trueOppId} 号面`;
        const distractors = p.faces
          .filter((f) => f.id !== p.rootFaceId && f.id !== trueOppId)
          .slice(0, 2)
          .map((f) => `${f.label} 号面`);
        const options = [distractors[0], trueOppLabel, distractors[1]];
        return {
          ...act,
          subtitle: `当前展开图：${p.presetName}。以 ${rootLabel} 号面固定做底面，猜猜折起来谁会封在正上方做顶面？`,
          quickQuestion: {
            prompt: `在「${p.presetName}」中，若 ${rootLabel} 号面固定做底面，折成正方体后哪个面与 ${rootLabel} 号面平行相对？`,
            options,
            correctIndex: 1,
            feedbackCorrect: `完全正确！折起 90° 合拢后，${trueOppLabel}正好翻到顶上与 ${rootLabel} 号底面平行相对！`,
            feedbackRetry: `把与 ${rootLabel} 号直接相连的面先立起 90° 当四周墙壁，再看连在墙壁上的哪一面会盖到顶上？`,
          },
        };
      }

      if (idx === 1) {
        return {
          ...act,
          subtitle: sol.isValidCube
            ? `沿棱折起 60°（${p.presetName}）：观察各面绕 ${rootLabel} 号底面向上合拢的空间轨迹。`
            : `沿棱折起 60°：注意看带红色描边的 1 号面与 4 号面，它们正在朝同一个空间墙面靠近！`,
        };
      }

      if (idx === 2) {
        return {
          ...act,
          subtitle: sol.isValidCube
            ? `完全合拢！当前「${p.presetName}」相对面：${sol.summaryText}。点下方 1～6 号按钮可透视核对！`
            : `合拢揭晓：${sol.summaryText}，导致另一侧少封了一个面，无法围成完整正方体。`,
        };
      }

      return act;
    });

    const fullAnswerText = sol.isValidCube
      ? `【${p.presetName} · 解答】能围成正方体，三组相对面分别为：${sol.summaryText}。`
      : `【${p.presetName} · 解答】不能围成正方体！以 ${rootLabel} 号面为底面折起 90° 时，${sol.overlappingFacePairs
          .map(([a, b]) => `${byId.get(a)?.label ?? a}号面与${byId.get(b)?.label ?? b}号面`)
          .join('、')}转到了同一个空间位置发生重叠，另一侧留下空缺，因此不存在三组相对面。`;

    return {
      acts,
      clueText: sol.isValidCube
        ? '找相对面口诀：同行或同列“隔一相对”，不在同行同列找“Z 字形两端”。'
        : '排雷口诀：出现“凹字形、田字形、一线超四格”的展开图，折叠时必然发生两面重叠！',
      fullAnswerText,
      isModifiedFromOriginal: modified,
    };
  }

  // ==================== 4. SOLID SLICE (Full Cylinder vs Cube Sync!) ====================
  if (item.engineType === 'SOLID_SLICE' && ctx.sliceParams && ctx.sliceSolution) {
    const p = ctx.sliceParams;
    const sol = ctx.sliceSolution;
    const deg = Math.round(Math.abs(p.tiltAngleDeg));

    if (p.solid === 'cube') {
      const cubeActs: ActDefinition[] = [
        {
          id: 'act1_horizontal',
          title: '第 1 幕 · ① 平行底面横切',
          subtitle: '正方体水平横切（倾角 0°）：四条交线与原棱等长且垂直，截面是正方形！',
          cameraPreset: 'iso_45',
          defaultProgress: 0.75,
          quickQuestion: {
            prompt: '把正方体沿 35° 斜切过前后左右四个面（不平行于底面），截面会变成什么形状？',
            options: ['正方形', '长方形（邻边不等长）', '椭圆形'],
            correctIndex: 1,
            feedbackCorrect: '完全正确！正方体都是平面没有曲面，斜切拉长了一对边，截面变成标准长方形！',
            feedbackRetry: '正方体全身都是平直的面，切口边缘不可能是弯的弧线；斜着切时斜边和原棱一样长吗？',
          },
        },
        {
          id: 'act2_vertical',
          title: '第 2 幕 · ② 垂直底面竖切',
          subtitle: '正方体垂直竖切（90°）：只要没切偏出界，平行于侧面的切口依然是正方形！',
          cameraPreset: 'iso_45',
          defaultProgress: 0.85,
        },
        {
          id: 'act3_oblique',
          title: '第 3 幕 · ③ 斜切正方体',
          subtitle: `正方体 ${deg === 0 || deg === 90 ? 35 : deg}° 斜切：一对边等于棱长，另一对斜截边变长，截面是长方形！`,
          cameraPreset: 'iso_45',
          defaultProgress: 0.9,
        },
        {
          id: 'act4_sandbox',
          title: '第 4 幕 · 自由转刀与偏心切',
          subtitle: `当前：正方体 · 倾角 ${deg}° → 截面为「${sol.sectionShapeName}」。${sol.explanation}`,
          cameraPreset: 'iso_45',
          defaultProgress: 0.9,
        },
      ];

      return {
        acts: item.id === 'bsdb_4a_p79_cube_slice' ? item.acts.map((act, idx) => (idx === 3 ? cubeActs[3] : act)) : cubeActs,
        clueText: item.id === 'bsdb_4a_p79_cube_slice' ? item.clueText : '正方体六个面都是平面，切出来的边一定是直的：平行于表面（0°或90°）切是正方形，斜切拉长一对边就是长方形。',
        fullAnswerText:
          item.id === 'bsdb_4a_p79_cube_slice' && (deg === 0 || deg === 35 || deg === 90) && Math.abs(p.offsetNormalized) < 0.02
            ? item.fullAnswerText
            : `【正方体截面解答】当前倾角 ${deg}°，截面为「${sol.sectionShapeName}」。${sol.explanation}`,
        isModifiedFromOriginal:
          item.solidSlice?.solid !== 'cube' ||
          (deg !== 0 && deg !== 35 && deg !== 90) ||
          Math.abs(p.offsetNormalized) >= 0.02,
      };
    }

    // Cylinder mode
    const acts = item.acts.map((act, idx): ActDefinition => {
      if (idx === 3) {
        return {
          ...act,
          subtitle: `当前：圆柱体 · 倾角 ${deg}°（偏移 ${Math.round(p.offsetNormalized * 100)}%）→ 截面为「${sol.sectionShapeName}」。`,
        };
      }
      return act;
    });

    const fullAnswerText = `当前切法（圆柱 · 倾角 ${deg}°）：截面为「${sol.sectionShapeName}」。${sol.explanation} 总结：① 0° 横切为圆形；② 1°～48° 居中斜切侧面为完整椭圆形；③ 49°～89° 切穿上下底面为截口椭圆（上下直边鼓形）；④ 90° 竖切为长方形（偏心竖切时弦变短，长方形变窄）。`;

    return {
      acts,
      clueText: item.clueText,
      fullAnswerText,
      isModifiedFromOriginal: deg !== 0 && deg !== 35 && deg !== 90,
    };
  }

  // ==================== 5. CUBE ROLL STAMP ====================
  if (item.engineType === 'CUBE_ROLL_STAMP') {
    const p = ctx.rollParams ?? item.cubeRoll ?? null;
    if (p) {
      const sol = ctx.rollSolution ?? solveCubeRoll(p);
      return buildCubeRollNarration(item, p, sol);
    }
  }

  // Helper to build dynamic 3-act Explore narration from solver steps when parameters are modified
  const buildWaveEngineNarration = (
    baseParams: unknown,
    liveParams: unknown,
    steps: SolutionStep[],
    summaryText: string,
    solverFullAnswer: string
  ): LiveNarration => {
    const modified =
      Boolean(baseParams && liveParams) &&
      JSON.stringify(baseParams) !== JSON.stringify(liveParams);

    if (!modified && item.acts.length > 0) {
      return {
        acts: item.acts,
        clueText: item.clueText,
        fullAnswerText: item.fullAnswerText,
        isModifiedFromOriginal: false,
      };
    }

    const firstStep = steps[0];
    const midStep = steps[Math.floor(steps.length / 2)] ?? firstStep;
    const lastStep = steps[steps.length - 1] ?? midStep;

    const dynamicActs: ActDefinition[] = [
      {
        id: 'act1_live_init',
        title: `第 1 幕 · ${firstStep ? firstStep.label.replace(/^[①-⑫✅]\s*/, '') : '观察条件'}`,
        subtitle: firstStep?.text ?? summaryText,
        cameraPreset: firstStep?.camera ?? 'iso_45',
        defaultProgress: firstStep?.to ?? 0,
      },
      {
        id: 'act2_live_process',
        title: `第 2 幕 · ${midStep ? midStep.label.replace(/^[①-⑫✅]\s*/, '') : '关键推演'}`,
        subtitle: midStep?.text ?? summaryText,
        cameraPreset: midStep?.camera ?? 'iso_45',
        defaultProgress: midStep?.to ?? 0.55,
      },
      {
        id: 'act3_live_conclusion',
        title: '第 3 幕 · 得出结论',
        subtitle: summaryText || (lastStep?.text ?? solverFullAnswer),
        cameraPreset: lastStep?.camera ?? 'iso_45',
        defaultProgress: 1,
      },
    ];

    return {
      acts: dynamicActs,
      clueText: summaryText || item.clueText,
      fullAnswerText: solverFullAnswer,
      isModifiedFromOriginal: modified,
    };
  };

  // ==================== 6. COUNTERS BLOCKS 3D ====================
  if (item.engineType === 'COUNTERS_BLOCKS_3D') {
    const p = ctx.countersParams ?? item.countersBlocks ?? null;
    if (p) {
      const sol = ctx.countersSolution ?? solveCountersBlocks(p);
      return buildWaveEngineNarration(
        item.countersBlocks,
        p,
        buildCountersBlocksScript(p, sol, item.id),
        sol.summaryText,
        sol.fullAnswerText
      );
    }
  }

  // ==================== 7. BAR FRACTION 3D ====================
  if (item.engineType === 'BAR_FRACTION_3D') {
    const p = ctx.barFractionParams ?? item.barFraction ?? null;
    if (p) {
      const sol = ctx.barFractionSolution ?? solveBarFraction(p);
      return buildWaveEngineNarration(
        item.barFraction,
        p,
        buildBarFractionScript(p, sol, item.id),
        sol.summaryText,
        sol.fullAnswerText
      );
    }
  }

  // ==================== 8. BALANCE LOGIC 3D ====================
  if (item.engineType === 'BALANCE_LOGIC_3D') {
    const p = ctx.balanceLogicParams ?? item.balanceLogic ?? null;
    if (p) {
      const sol = ctx.balanceLogicSolution ?? solveBalanceLogic(p);
      return buildWaveEngineNarration(
        item.balanceLogic,
        p,
        buildBalanceLogicScript(p, sol, item.id),
        sol.summaryText,
        sol.fullAnswerText
      );
    }
  }

  // ==================== 9. MOTION EXTENDED 3D ====================
  if (item.engineType === 'MOTION_EXTENDED_3D') {
    const p = ctx.motionExtendedParams ?? item.motionExtended ?? null;
    if (p) {
      const sol = ctx.motionExtendedSolution ?? solveMotionExtended(p);
      return buildWaveEngineNarration(
        item.motionExtended,
        p,
        buildMotionExtendedScript(p, sol, item.id),
        sol.summaryText,
        sol.fullAnswerText
      );
    }
  }

  // ==================== 10. PLANE MORPHER 3D ====================
  if (item.engineType === 'PLANE_MORPHER_3D') {
    const p = ctx.planeMorpherParams ?? item.planeMorpher ?? null;
    if (p) {
      const sol = ctx.planeMorpherSolution ?? solvePlaneMorpher(p);
      return buildWaveEngineNarration(
        item.planeMorpher,
        p,
        buildPlaneMorpherScript(p, sol, item.id),
        sol.summaryText,
        sol.fullAnswerText
      );
    }
  }

  // ==================== 11. VOXEL CONTAINER 3D ====================
  if (item.engineType === 'VOXEL_CONTAINER_3D') {
    const p = ctx.voxelContainerParams ?? item.voxelContainer ?? null;
    if (p) {
      const sol = ctx.voxelContainerSolution ?? solveVoxelContainer(p);
      return buildWaveEngineNarration(
        item.voxelContainer,
        p,
        buildVoxelContainerScript(p, sol, item.id),
        sol.summaryText,
        sol.fullAnswerText
      );
    }
  }

  // ==================== 12. DATA COORDS 3D ====================
  if (item.engineType === 'DATA_COORDS_3D') {
    const p = ctx.dataCoordsParams ?? item.dataCoords ?? null;
    if (p) {
      const sol = ctx.dataCoordsSolution ?? solveDataCoords(p);
      return buildWaveEngineNarration(
        item.dataCoords,
        p,
        buildDataCoordsScript(p, sol, item.id),
        sol.summaryText,
        sol.fullAnswerText
      );
    }
  }

  // ==================== 13. UNIVERSAL MATH 3D ====================
  if (item.engineType === 'UNIVERSAL_MATH_3D') {
    const p = ctx.universalMathParams ?? item.universalMath ?? null;
    if (p) {
      const sol = ctx.universalMathSolution ?? solveUniversalMath(p);
      return buildWaveEngineNarration(
        item.universalMath,
        p,
        buildUniversalMathScript(p, sol, item.id),
        sol.summaryText,
        sol.fullAnswerText
      );
    }
  }

  // ==================== 14. CLOCK TIME & MONEY 3D ====================
  if (item.engineType === 'CLOCK_TIME_MONEY_3D') {
    const p = ctx.clockTimeMoneyParams ?? item.clockTimeMoney ?? null;
    if (p) {
      const sol = ctx.clockTimeMoneySolution ?? solveClockTimeMoney(p);
      return buildWaveEngineNarration(
        item.clockTimeMoney,
        p,
        buildClockTimeMoneyScript(p, sol, item.id),
        sol.summaryText,
        sol.fullAnswerText
      );
    }
  }

  // ==================== 15. PROTRACTOR & COMPOSITE SHADOW 3D ====================
  if (item.engineType === 'PROTRACTOR_SHADOW_3D') {
    const p = ctx.protractorShadowParams ?? item.protractorShadow ?? null;
    if (p) {
      const sol = ctx.protractorShadowSolution ?? solveProtractorShadow(p);
      return buildWaveEngineNarration(
        item.protractorShadow,
        p,
        buildProtractorShadowScript(p, sol, item.id),
        sol.summaryText,
        sol.fullAnswerText
      );
    }
  }

  // ==================== 16. PIE CHART & PIGEONHOLE 3D ====================
  if (item.engineType === 'PIE_PIGEONHOLE_3D') {
    const p = ctx.piePigeonholeParams ?? item.piePigeonhole ?? null;
    if (p) {
      const sol = ctx.piePigeonholeSolution ?? solvePiePigeonhole(p);
      return buildWaveEngineNarration(
        item.piePigeonhole,
        p,
        buildPiePigeonholeScript(p, sol, item.id),
        sol.summaryText,
        sol.fullAnswerText
      );
    }
  }

  // ==================== 17. LIVE GEN 3D ====================
  if (item.engineType === 'LIVE_GEN_3D') {
    const p = ctx.liveGen3DParams ?? item.liveGen3D ?? null;
    if (p && p.steps.length > 0) {
      const nSteps = p.steps.length;
      const acts: ActDefinition[] = p.steps.map((st, idx) => ({
        id: `live_act_${idx + 1}`,
        title: `第 ${idx + 1} 幕 · ${st.title || (idx === nSteps - 1 ? '得出结论' : '观察推演')}`,
        subtitle: st.narration,
        cameraPreset: st.cameraPreset || 'iso_45',
        defaultProgress:
          idx === nSteps - 1 ? 1 : Number(((idx + 0.85) / nSteps).toFixed(4)),
      }));
      return {
        acts,
        clueText: p.steps[0]?.narration || p.summaryText || item.clueText,
        fullAnswerText: p.fullAnswerText || p.summaryText || item.fullAnswerText,
        isModifiedFromOriginal: false,
      };
    }
  }

  return {
    acts: item.acts,
    clueText: item.clueText,
    fullAnswerText: item.fullAnswerText,
    isModifiedFromOriginal: false,
  };
}
