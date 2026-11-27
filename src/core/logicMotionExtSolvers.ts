import {
  CameraPreset,
  SolutionScript,
  SolutionSpotlight,
  SolutionStep,
} from './schema';
import { formatNumber } from './numberAlgebraSolvers';

/* ============================================================================
 * Shared Utilities & Step Script Builder
 * ============================================================================ */

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function smoothWindow(p: number, start: number, end: number): number {
  if (end <= start) return p >= end ? 1 : 0;
  const t = clamp((p - start) / (end - start), 0, 1);
  return t * t * (3 - 2 * t);
}

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫'];
const circled = (i: number) => CIRCLED[i] ?? `${i + 1}.`;
const calcHoldMs = (text: string, keyMoment?: boolean) =>
  Math.max(2600, text.length * 165) + (keyMoment ? 600 : 0);

interface StepDraft {
  title: string;
  final?: boolean;
  text: string;
  formula?: string;
  camera?: CameraPreset;
  from?: number;
  to: number;
  moveMs: number;
  keyMoment?: boolean;
  spotlight?: SolutionSpotlight;
}

function finalizeDrafts(prefix: string, drafts: StepDraft[]): SolutionStep[] {
  let idxNum = 0;
  return drafts.map((d, i) => {
    const label = d.final ? `✅ ${d.title}` : `${circled(idxNum++)} ${d.title}`;
    return {
      id: `${prefix}_step_${i + 1}`,
      label,
      text: d.text,
      formula: d.formula,
      camera: d.camera,
      from: d.from,
      to: d.to,
      moveMs: d.moveMs,
      holdMs: calcHoldMs(d.text, d.keyMoment),
      keyMoment: d.keyMoment,
      spotlight: d.spotlight,
    };
  });
}

function formatLinearSide(coeffX: number, constant: number, xLabel: string): string {
  const parts: string[] = [];
  if (coeffX > 0) {
    parts.push(coeffX === 1 ? xLabel : `${formatNumber(coeffX)}${xLabel}`);
  }
  if (constant > 0 || parts.length === 0) {
    parts.push(formatNumber(constant));
  }
  return parts.join(' + ');
}

/* ============================================================================
 * ENGINE 8: BALANCE_LOGIC_3D (四～六年级方程天平、鸡兔同笼与植树广角 3D 实验台)
 * ============================================================================ */

export type BalanceLogicMode = 'equation_scale' | 'chicken_rabbit' | 'tree_planting';
export type TreePlantingVariant = 'both_ends' | 'one_end' | 'neither_end';

export interface BalanceLogicParams {
  mode: BalanceLogicMode;

  // 1) equation_scale: a*x + b = c*x + d
  coeffLeftX?: number;
  constLeft?: number;
  coeffRightX?: number;
  constRight?: number;
  unknownLabel?: string;
  weightUnit?: string;

  // 2) chicken_rabbit: classic heads & legs assumption method
  totalHeads?: number;
  totalLegs?: number;
  animalAName?: string;
  animalALegs?: number;
  animalBName?: string;
  animalBLegs?: number;
  legUnitLabel?: string;

  // 3) tree_planting: interval & tree count model
  treeVariant?: TreePlantingVariant;
  /** When true (typically with 'one_end'), renders a 3D circular pond closed trail */
  isClosedLoop?: boolean;
  totalLengthM?: number;
  intervalLengthM?: number;
  bothSides?: boolean;
  objectName?: string;
}

export interface EquationScaleDetail {
  a: number;
  b: number;
  c: number;
  d: number;
  unknownLabel: string;
  weightUnit: string;
  xSide: 'left' | 'right';
  removedX: number;
  removedConst: number;
  netXCoeff: number;
  netConst: number;
  xValue: number;
  singlePanTotalWeight: number;
  initialEquation: string;
  afterCancelXEquation: string;
  afterCancelConstEquation: string;
}

export interface ChickenRabbitDetail {
  totalHeads: number;
  totalLegs: number;
  animalAName: string;
  animalALegs: number;
  animalBName: string;
  animalBLegs: number;
  legUnitLabel: string;
  assumedAllALegs: number;
  missingLegs: number;
  legsGainPerSwap: number;
  countB: number;
  countA: number;
}

export interface TreePlantingDetail {
  variant: TreePlantingVariant;
  isClosedLoop: boolean;
  totalLengthM: number;
  intervalLengthM: number;
  intervals: number;
  treesPerSide: number;
  bothSides: boolean;
  totalTrees: number;
  objectName: string;
  ruleText: string;
}

export interface BalanceLogicSolution {
  mode: BalanceLogicMode;
  isValid: boolean;
  equationDetail?: EquationScaleDetail;
  chickenRabbitDetail?: ChickenRabbitDetail;
  treePlantingDetail?: TreePlantingDetail;
  equationLines: string[];
  summaryText: string;
  fullAnswerText: string;
}

export interface BalanceLogicSample {
  progress: number;
  phaseLabel: string;

  // equation_scale kinematics
  cancelXRatio: number;
  cancelConstRatio: number;
  beamTiltRad: number;
  groupSplitRatio: number;
  revealSingleX: boolean;

  // chicken_rabbit kinematics
  assumeBaseLegsRatio: number;
  missingGapShowRatio: number;
  upgradedFloat: number;
  upgradedCount: number;

  // tree_planting kinematics
  intervalRevealFloat: number;
  revealedIntervals: number;
  treePlantFloat: number;
  plantedTreesPerSide: number;
  endpointHighlight: boolean;
}

export const DEFAULT_BALANCE_LOGIC_PRESETS: Record<string, BalanceLogicParams> = {
  eq_one_side: {
    mode: 'equation_scale',
    coeffLeftX: 3,
    constLeft: 5,
    coeffRightX: 0,
    constRight: 20,
    unknownLabel: 'x',
    weightUnit: '克',
  },
  eq_both_sides: {
    mode: 'equation_scale',
    coeffLeftX: 4,
    constLeft: 2,
    coeffRightX: 2,
    constRight: 14,
    unknownLabel: 'x',
    weightUnit: '克',
  },
  chicken_rabbit_classic: {
    mode: 'chicken_rabbit',
    totalHeads: 8,
    totalLegs: 26,
    animalAName: '鸡',
    animalALegs: 2,
    animalBName: '兔',
    animalBLegs: 4,
    legUnitLabel: '条腿',
  },
  tree_both_ends: {
    mode: 'tree_planting',
    treeVariant: 'both_ends',
    isClosedLoop: false,
    totalLengthM: 20,
    intervalLengthM: 5,
    bothSides: false,
    objectName: '小树',
  },
  tree_closed_pond: {
    mode: 'tree_planting',
    treeVariant: 'one_end',
    isClosedLoop: true,
    totalLengthM: 30,
    intervalLengthM: 5,
    bothSides: false,
    objectName: '柳树',
  },
  tree_neither_end: {
    mode: 'tree_planting',
    treeVariant: 'neither_end',
    isClosedLoop: false,
    totalLengthM: 20,
    intervalLengthM: 5,
    bothSides: false,
    objectName: '小树',
  },
};

/**
 * Deterministic solver for Engine 8: BALANCE_LOGIC_3D.
 */
export function solveBalanceLogic(params: BalanceLogicParams): BalanceLogicSolution {
  // =========================================================================
  // 1) equation_scale: a*x + b = c*x + d
  // =========================================================================
  if (params.mode === 'equation_scale') {
    const rawA = Math.max(0, Math.round(params.coeffLeftX ?? 3));
    const rawB = Math.max(0, Number(params.constLeft ?? 5));
    const rawC = Math.max(0, Math.round(params.coeffRightX ?? 0));
    const rawD = Math.max(0, Number(params.constRight ?? 20));
    const unknownLabel = params.unknownLabel ?? 'x';
    const weightUnit = params.weightUnit ?? '克';

    // Ensure non-degenerate x coefficient difference
    const a = rawA === rawC ? rawA + 1 : rawA;
    const c = rawC;
    const xSide: 'left' | 'right' = a >= c ? 'left' : 'right';
    const netXCoeff = Math.abs(a - c);

    // Ensure positive weight solution on physical balance scale
    let b = rawB;
    let d = rawD;
    if (xSide === 'left' && d < b) {
      d = b + netXCoeff * 2;
    } else if (xSide === 'right' && b < d) {
      b = d + netXCoeff * 2;
    }

    const removedX = Math.min(a, c);
    const removedConst = xSide === 'left' ? b : d;
    const netConst = xSide === 'left' ? d - b : b - d;
    const xValue = netConst / netXCoeff;
    const singlePanTotalWeight = a * xValue + b;
    const xText = formatNumber(xValue);

    const initialEquation = `${formatLinearSide(a, b, unknownLabel)} = ${formatLinearSide(c, d, unknownLabel)}`;
    const afterCancelXLeft = formatLinearSide(a - removedX, b, unknownLabel);
    const afterCancelXRight = formatLinearSide(c - removedX, d, unknownLabel);
    const afterCancelXEquation = `${afterCancelXLeft} = ${afterCancelXRight}`;

    const afterCancelConstEquation =
      xSide === 'left'
        ? `${formatLinearSide(netXCoeff, 0, unknownLabel)} = ${formatNumber(netConst)}`
        : `${formatNumber(netConst)} = ${formatLinearSide(netXCoeff, 0, unknownLabel)}`;

    const eqLines: string[] = [`初始平衡方程：${initialEquation}`];
    if (removedX > 0) {
      eqLines.push(
        `两边同时拿走 ${removedX} 个 ${unknownLabel} 盒：${afterCancelXEquation}`
      );
    }
    if (removedConst > 0) {
      eqLines.push(
        `两边同时拿走 ${formatNumber(removedConst)} ${weightUnit}砝码：${afterCancelConstEquation}`
      );
    }
    if (netXCoeff > 1) {
      eqLines.push(
        `两边平均分成 ${netXCoeff} 组：${unknownLabel} = ${formatNumber(netConst)} ÷ ${netXCoeff} = ${xText}`
      );
    } else {
      eqLines.push(`直接得出未知量：${unknownLabel} = ${xText}`);
    }

    const cancelStepsDesc: string[] = [];
    if (removedX > 0) {
      cancelStepsDesc.push(`先把左右托盘同时拿走 ${removedX} 个 ${unknownLabel} 盒`);
    }
    if (removedConst > 0) {
      cancelStepsDesc.push(
        `${removedX > 0 ? '再' : '先'}把左右托盘同时拿走 ${formatNumber(removedConst)} ${weightUnit}砝码`
      );
    }
    const cancelJoined =
      cancelStepsDesc.length > 0
        ? `${cancelStepsDesc.join('，')}，天平依然平衡，得到 ${afterCancelConstEquation}；`
        : '';

    const groupDesc =
      netXCoeff > 1
        ? `最后把两边平均分成 ${netXCoeff} 组，${formatNumber(netConst)} ÷ ${netXCoeff} = ${xText}，所以 1 个 ${unknownLabel} 盒重 ${xText} ${weightUnit}。`
        : `天平直接显示 1 个 ${unknownLabel} 盒等于 ${xText} ${weightUnit}。`;

    const fullAnswerText = `解方程 ${initialEquation}：${cancelJoined}${groupDesc}`;

    return {
      mode: 'equation_scale',
      isValid: xValue >= 0,
      equationDetail: {
        a,
        b,
        c,
        d,
        unknownLabel,
        weightUnit,
        xSide,
        removedX,
        removedConst,
        netXCoeff,
        netConst,
        xValue,
        singlePanTotalWeight,
        initialEquation,
        afterCancelXEquation,
        afterCancelConstEquation,
      },
      equationLines: eqLines,
      summaryText: `${unknownLabel} = ${xText}（每盘总重 ${formatNumber(singlePanTotalWeight)} ${weightUnit}）`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // 2) chicken_rabbit: 假设法（抬腿/添腿替换）
  // =========================================================================
  if (params.mode === 'chicken_rabbit') {
    const totalHeads = clampInt(params.totalHeads ?? 8, 2, 500);
    const rawLegsA = clampInt(params.animalALegs ?? 2, 1, 6);
    const rawLegsB = clampInt(params.animalBLegs ?? 4, 2, 10);
    const animalALegs = Math.min(rawLegsA, rawLegsB);
    const animalBLegs = Math.max(rawLegsA + 1, rawLegsB);
    const animalAName = params.animalAName ?? '鸡';
    const animalBName = params.animalBName ?? '兔';
    const legUnitLabel = params.legUnitLabel ?? '条腿';

    const legsGainPerSwap = animalBLegs - animalALegs;
    const minLegs = totalHeads * animalALegs;
    const maxLegs = totalHeads * animalBLegs;

    // Normalize totalLegs to a valid solvable integer count if out of bounds or wrong parity
    let totalLegs = clampInt(params.totalLegs ?? 26, minLegs, maxLegs);
    const rem = (totalLegs - minLegs) % legsGainPerSwap;
    if (rem !== 0) {
      totalLegs =
        totalLegs + (legsGainPerSwap - rem) <= maxLegs
          ? totalLegs + (legsGainPerSwap - rem)
          : totalLegs - rem;
    }

    const assumedAllALegs = totalHeads * animalALegs;
    const missingLegs = totalLegs - assumedAllALegs;
    const countB = missingLegs / legsGainPerSwap;
    const countA = totalHeads - countB;

    const eqLines = [
      `假设 ${totalHeads} 只全是${animalAName}：${totalHeads} × ${animalALegs} = ${assumedAllALegs} ${legUnitLabel}`,
      `比实际少算：${totalLegs} - ${assumedAllALegs} = ${missingLegs} ${legUnitLabel}`,
      `每把 1 只${animalAName}换成${animalBName}多添：${animalBLegs} - ${animalALegs} = ${legsGainPerSwap} ${legUnitLabel}`,
      `${animalBName}有 ${missingLegs} ÷ ${legsGainPerSwap} = ${countB} 只，${animalAName}有 ${totalHeads} - ${countB} = ${countA} 只`,
    ];

    const fullAnswerText = `用假设法解答：先假设 ${totalHeads} 只全是${animalAName}，共有 ${totalHeads} × ${animalALegs} = ${assumedAllALegs} ${legUnitLabel}，比题目的 ${totalLegs} ${legUnitLabel}少了 ${totalLegs} - ${assumedAllALegs} = ${missingLegs} ${legUnitLabel}；每把 1 只${animalAName}换成${animalBName}就会多出 ${legsGainPerSwap} ${legUnitLabel}，一共需要换 ${missingLegs} ÷ ${legsGainPerSwap} = ${countB} 只，所以${animalBName}有 ${countB} 只，${animalAName}有 ${totalHeads} - ${countB} = ${countA} 只。`;

    return {
      mode: 'chicken_rabbit',
      isValid: countA >= 0 && countB >= 0,
      chickenRabbitDetail: {
        totalHeads,
        totalLegs,
        animalAName,
        animalALegs,
        animalBName,
        animalBLegs,
        legUnitLabel,
        assumedAllALegs,
        missingLegs,
        legsGainPerSwap,
        countB,
        countA,
      },
      equationLines: eqLines,
      summaryText: `${animalBName} ${countB} 只，${animalAName} ${countA} 只（共 ${totalHeads} 头 ${totalLegs} ${legUnitLabel}）`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // 3) tree_planting: 两端都栽 / 一端栽(封闭圆环) / 两端都不栽
  // =========================================================================
  const variant: TreePlantingVariant = params.treeVariant ?? 'both_ends';
  const isClosedLoop = Boolean(params.isClosedLoop) && variant === 'one_end';
  const intervalLengthM = Math.max(1, Number(params.intervalLengthM ?? 5));
  const rawTotal = Math.max(
    variant === 'neither_end' ? intervalLengthM * 2 : intervalLengthM,
    Number(params.totalLengthM ?? 20)
  );
  const intervals = clampInt(rawTotal / intervalLengthM, variant === 'neither_end' ? 2 : 1, 16);
  const totalLengthM = intervals * intervalLengthM;
  const bothSides = Boolean(params.bothSides);
  const objectName = params.objectName ?? '小树';

  const treesPerSide =
    variant === 'both_ends'
      ? intervals + 1
      : variant === 'one_end'
        ? intervals
        : Math.max(0, intervals - 1);
  const totalTrees = bothSides ? treesPerSide * 2 : treesPerSide;

  const ruleText =
    variant === 'both_ends'
      ? '两端都栽：棵数 = 间隔数 + 1'
      : isClosedLoop
        ? '封闭圆环植树：棵数 = 间隔数'
        : variant === 'one_end'
          ? '只栽一端：棵数 = 间隔数'
          : '两端都不栽：棵数 = 间隔数 - 1';

  const treeCalcLine =
    variant === 'both_ends'
      ? `两端都栽加起点树：${intervals} + 1 = ${treesPerSide} 棵`
      : isClosedLoop
        ? `首尾相接封闭成环，1 段配 1 棵：棵数 = ${treesPerSide} 棵`
        : variant === 'one_end'
          ? `只栽一端，1 个间隔对应 1 棵：棵数 = ${treesPerSide} 棵`
          : `两端都不栽减去首尾：${intervals} - 1 = ${treesPerSide} 棵`;

  const eqLines: string[] = [
    `先求间隔数：${formatNumber(totalLengthM)} ÷ ${formatNumber(intervalLengthM)} = ${intervals} 个间隔`,
    `植树规律（${ruleText}）`,
    treeCalcLine,
  ];
  if (bothSides) {
    eqLines.push(`道路两旁都栽：${treesPerSide} × 2 = ${totalTrees} 棵`);
  }

  const sideSuffix = bothSides
    ? `，道路两旁都栽一共是 ${treesPerSide} × 2 = ${totalTrees} 棵`
    : '';

  const fullAnswerText = `全长 ${formatNumber(totalLengthM)} 米，每隔 ${formatNumber(intervalLengthM)} 米一段，先算出共有 ${formatNumber(totalLengthM)} ÷ ${formatNumber(intervalLengthM)} = ${intervals} 个间隔；因为${
    variant === 'both_ends'
      ? `两端都栽，起点多 1 棵，所以单侧栽 ${intervals} + 1 = ${treesPerSide} 棵`
      : isClosedLoop
        ? `是封闭圆环，首尾重合后棵数等于间隔数，所以一共栽 ${treesPerSide} 棵`
        : variant === 'one_end'
          ? `只栽一端，每个间隔正好配 1 棵，所以单侧栽 ${treesPerSide} 棵`
          : `两端都不栽，只在中间分点栽树，所以单侧栽 ${intervals} - 1 = ${treesPerSide} 棵`
  }${sideSuffix}。`;

  return {
    mode: 'tree_planting',
    isValid: totalTrees >= 1,
    treePlantingDetail: {
      variant,
      isClosedLoop,
      totalLengthM,
      intervalLengthM,
      intervals,
      treesPerSide,
      bothSides,
      totalTrees,
      objectName,
      ruleText,
    },
    equationLines: eqLines,
    summaryText: `${intervals} 个间隔，共栽 ${totalTrees} 棵${objectName}（${
      variant === 'both_ends'
        ? '间隔 + 1'
        : variant === 'one_end'
          ? '棵数 = 间隔'
          : '间隔 - 1'
    }）`,
    fullAnswerText,
  };
}

/**
 * Continuous [0, 1] kinematic sampler for Engine 8: BALANCE_LOGIC_3D.
 */
export function sampleBalanceLogic(
  params: BalanceLogicParams,
  solution: BalanceLogicSolution,
  rawProgress: number
): BalanceLogicSample {
  const p = clamp(rawProgress, 0, 1);
  void params;

  if (solution.mode === 'equation_scale' && solution.equationDetail) {
    const eq = solution.equationDetail;
    const hasCancelX = eq.removedX > 0;
    const hasCancelConst = eq.removedConst > 0;

    const cancelXRatio = hasCancelX ? smoothWindow(p, 0.08, 0.36) : 0;
    const cancelConstRatio = hasCancelConst
      ? smoothWindow(p, hasCancelX ? 0.4 : 0.1, 0.64)
      : 0;
    const groupSplitRatio = eq.netXCoeff > 1 ? smoothWindow(p, 0.68, 0.94) : smoothWindow(p, 0.66, 0.88);
    const revealSingleX = p >= 0.86;

    // Gentle damped beam wobble during simultaneous cancellations — settles back to 0 (balanced!)
    const wobbleX =
      hasCancelX && cancelXRatio > 0.01 && cancelXRatio < 0.99
        ? Math.sin(cancelXRatio * Math.PI * 2) * (1 - cancelXRatio) * 0.065
        : 0;
    const wobbleConst =
      hasCancelConst && cancelConstRatio > 0.01 && cancelConstRatio < 0.99
        ? Math.sin(cancelConstRatio * Math.PI * 2) * (1 - cancelConstRatio) * 0.065
        : 0;
    const beamTiltRad = wobbleX + wobbleConst;

    let phaseLabel = `天平平衡：${eq.initialEquation}`;
    if (revealSingleX) {
      phaseLabel = `等分得出：1 个 ${eq.unknownLabel} = ${formatNumber(eq.xValue)} ${eq.weightUnit}`;
    } else if (p >= 0.68 && eq.netXCoeff > 1) {
      phaseLabel = `两边平均分成 ${eq.netXCoeff} 组…`;
    } else if (hasCancelConst && p >= (hasCancelX ? 0.4 : 0.1)) {
      phaseLabel = `两边同减 ${formatNumber(eq.removedConst)} ${eq.weightUnit}：${eq.afterCancelConstEquation}`;
    } else if (hasCancelX && p >= 0.08) {
      phaseLabel = `两边同减 ${eq.removedX}${eq.unknownLabel}：${eq.afterCancelXEquation}`;
    }

    return {
      progress: p,
      phaseLabel,
      cancelXRatio,
      cancelConstRatio,
      beamTiltRad,
      groupSplitRatio,
      revealSingleX,
      assumeBaseLegsRatio: 0,
      missingGapShowRatio: 0,
      upgradedFloat: 0,
      upgradedCount: 0,
      intervalRevealFloat: 0,
      revealedIntervals: 0,
      treePlantFloat: 0,
      plantedTreesPerSide: 0,
      endpointHighlight: false,
    };
  }

  if (solution.mode === 'chicken_rabbit' && solution.chickenRabbitDetail) {
    const cr = solution.chickenRabbitDetail;
    const assumeBaseLegsRatio = smoothWindow(p, 0.04, 0.3);
    const missingGapShowRatio = smoothWindow(p, 0.34, 0.48);
    const upgradeWindow = smoothWindow(p, 0.36, 0.82);
    const upgradedFloat = upgradeWindow * cr.countB;
    const upgradedCount = Math.min(cr.countB, Math.floor(upgradedFloat + 1e-4));

    let phaseLabel = `观察笼中：共 ${cr.totalHeads} 头、${cr.totalLegs} ${cr.legUnitLabel}`;
    if (p >= 0.9) {
      phaseLabel = `结果：${cr.animalBName} ${cr.countB} 只，${cr.animalAName} ${cr.countA} 只`;
    } else if (p >= 0.46) {
      phaseLabel = `添腿换${cr.animalBName}：已换 ${upgradedCount}/${cr.countB} 只`;
    } else if (p >= 0.34) {
      phaseLabel = `对比实际：还少 ${cr.totalLegs} - ${cr.assumedAllALegs} = ${cr.missingLegs} ${cr.legUnitLabel}`;
    } else if (p >= 0.04) {
      phaseLabel = `假设全是${cr.animalAName}：${cr.totalHeads} × ${cr.animalALegs} = ${cr.assumedAllALegs} ${cr.legUnitLabel}`;
    }

    return {
      progress: p,
      phaseLabel,
      cancelXRatio: 0,
      cancelConstRatio: 0,
      beamTiltRad: 0,
      groupSplitRatio: 0,
      revealSingleX: false,
      assumeBaseLegsRatio,
      missingGapShowRatio,
      upgradedFloat,
      upgradedCount,
      intervalRevealFloat: 0,
      revealedIntervals: 0,
      treePlantFloat: 0,
      plantedTreesPerSide: 0,
      endpointHighlight: false,
    };
  }

  // tree_planting
  const tp = solution.treePlantingDetail!;
  const intervalRevealFloat = smoothWindow(p, 0.06, 0.48) * tp.intervals;
  const revealedIntervals = Math.min(tp.intervals, Math.floor(intervalRevealFloat + 1e-4));
  const treePlantFloat = smoothWindow(p, 0.5, 0.92) * tp.treesPerSide;
  const plantedTreesPerSide = Math.min(tp.treesPerSide, Math.floor(treePlantFloat + 1e-4));
  const endpointHighlight = p >= 0.85;

  let phaseLabel = `全长 ${formatNumber(tp.totalLengthM)} 米，每隔 ${formatNumber(tp.intervalLengthM)} 米一段`;
  if (p >= 0.9) {
    phaseLabel = `${tp.ruleText}（共 ${tp.totalTrees} 棵）`;
  } else if (p >= 0.5) {
    phaseLabel = `逐点种树：已种 ${plantedTreesPerSide}/${tp.treesPerSide} 棵`;
  } else if (p >= 0.08) {
    phaseLabel = `量出间隔：已量 ${revealedIntervals}/${tp.intervals} 段`;
  }

  return {
    progress: p,
    phaseLabel,
    cancelXRatio: 0,
    cancelConstRatio: 0,
    beamTiltRad: 0,
    groupSplitRatio: 0,
    revealSingleX: false,
    assumeBaseLegsRatio: 0,
    missingGapShowRatio: 0,
    upgradedFloat: 0,
    upgradedCount: 0,
    intervalRevealFloat,
    revealedIntervals,
    treePlantFloat,
    plantedTreesPerSide,
    endpointHighlight,
  };
}

/**
 * Step-by-step SolutionStep[] generator for Engine 8: BALANCE_LOGIC_3D.
 */
export function buildBalanceLogicScript(
  params: BalanceLogicParams,
  givenSolution?: BalanceLogicSolution,
  itemId = 'balance_logic'
): SolutionStep[] {
  const sol = givenSolution ?? solveBalanceLogic(params);

  // 1) equation_scale
  if (sol.mode === 'equation_scale' && sol.equationDetail) {
    const eq = sol.equationDetail;
    const drafts: StepDraft[] = [
      {
        title: '观察等臂天平平衡',
        text: `看黄铜等臂天平：左托盘摆着 ${eq.a > 0 ? `${eq.a} 个蓝色 ${eq.unknownLabel} 盒` : ''}${eq.a > 0 && eq.b > 0 ? '和 ' : ''}${eq.b > 0 ? `${formatNumber(eq.b)} ${eq.weightUnit}金色砝码` : ''}，右托盘摆着 ${eq.c > 0 ? `${eq.c} 个蓝色 ${eq.unknownLabel} 盒` : ''}${eq.c > 0 && eq.d > 0 ? '和 ' : ''}${eq.d > 0 ? `${formatNumber(eq.d)} ${eq.weightUnit}金色砝码` : ''}，横梁完全水平，对应方程 ${eq.initialEquation}。`,
        formula: eq.initialEquation,
        camera: 'iso_45',
        from: 0,
        to: 0.08,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          cells: [
            { row: 0, col: 0, tone: 'focus' },
            { row: 1, col: 0, tone: 'focus' },
          ],
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
    ];

    let curProg = 0.08;
    let eqLineIdx = 1;

    if (eq.removedX > 0) {
      drafts.push({
        title: `两边同拿走 ${eq.removedX} 个 ${eq.unknownLabel} 盒`,
        text: `运用等式性质一：左右托盘同时向上拿走 ${eq.removedX} 个相同的 ${eq.unknownLabel} 盒，天平微晃后依然保持水平！方程简化为 ${eq.afterCancelXEquation}。`,
        formula: eq.afterCancelXEquation,
        camera: 'iso_45',
        from: curProg,
        to: 0.38,
        moveMs: 1250,
        keyMoment: true,
        spotlight: {
          tone: 'focus',
          movingCells: [{ row: 0, col: 1, tone: 'focus' }],
          equationLines: [eqLineIdx],
          revealEquationLines: eqLineIdx + 1,
        },
      });
      curProg = 0.38;
      eqLineIdx++;
    }

    if (eq.removedConst > 0) {
      drafts.push({
        title: `两边同拿走 ${formatNumber(eq.removedConst)} ${eq.weightUnit}砝码`,
        text: `把左右托盘同时拿走 ${formatNumber(eq.removedConst)} ${eq.weightUnit}已知砝码，让带 ${eq.unknownLabel} 的未知盒单独留在一侧托盘！天平保持水平，得到 ${eq.afterCancelConstEquation}。`,
        formula: eq.afterCancelConstEquation,
        camera: 'side_low',
        from: curProg,
        to: 0.65,
        moveMs: 1250,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          movingCells: [{ row: 1, col: 1, tone: 'ok' }],
          equationLines: [eqLineIdx],
          revealEquationLines: eqLineIdx + 1,
        },
      });
      curProg = 0.65;
      eqLineIdx++;
    }

    drafts.push({
      title: eq.netXCoeff > 1 ? `平均分成 ${eq.netXCoeff} 组求 ${eq.unknownLabel}` : '得出未知数结果',
      final: true,
      text: `天平左右同消同分保持平衡，解得未知数 ${eq.unknownLabel} 等于 ${formatNumber(eq.xValue)}！`,
      formula: `${eq.unknownLabel} = ${formatNumber(eq.netConst)} ÷ ${eq.netXCoeff} = ${formatNumber(eq.xValue)}`,
      camera: 'iso_45',
      from: curProg,
      to: 1,
      moveMs: 1250,
      keyMoment: true,
      spotlight: {
        tone: 'ok',
        event: true,
        cells: [
          { row: 0, col: 0, tone: 'ok' },
          { row: 1, col: 0, tone: 'ok' },
        ],
        equationLines: [sol.equationLines.length - 1],
        revealEquationLines: sol.equationLines.length,
      },
    });

    return finalizeDrafts(itemId, drafts);
  }

  // 2) chicken_rabbit
  if (sol.mode === 'chicken_rabbit' && sol.chickenRabbitDetail) {
    const cr = sol.chickenRabbitDetail;
    return finalizeDrafts(itemId, [
      {
        title: `先假设 ${cr.totalHeads} 只全是${cr.animalAName}`,
        text: `围栏里一共有 ${cr.totalHeads} 个头、${cr.totalLegs} ${cr.legUnitLabel}。我们先假设 ${cr.totalHeads} 只全是${cr.animalAName}，每只亮起 ${cr.animalALegs} ${cr.legUnitLabel}，一共只有 ${cr.totalHeads} × ${cr.animalALegs} = ${cr.assumedAllALegs} ${cr.legUnitLabel}。`,
        formula: `${cr.totalHeads} × ${cr.animalALegs} = ${cr.assumedAllALegs}（${cr.legUnitLabel}）`,
        camera: 'iso_45',
        from: 0,
        to: 0.33,
        moveMs: 1300,
        spotlight: {
          tone: 'focus',
          cells: [{ row: 0, col: -1, tone: 'focus' }],
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: `少算 ${cr.missingLegs} ${cr.legUnitLabel}，添腿变${cr.animalBName}`,
        text: `对比实际还少 ${cr.totalLegs} - ${cr.assumedAllALegs} = ${cr.missingLegs} ${cr.legUnitLabel}！每只${cr.animalBName}少算 ${cr.legsGainPerSwap} ${cr.legUnitLabel}，依次给前 ${cr.countB} 只添上新腿变成${cr.animalBName}！`,
        formula: `${cr.missingLegs} ÷ ${cr.legsGainPerSwap} = ${cr.countB}（只${cr.animalBName}）`,
        camera: 'side_low',
        from: 0.33,
        to: 0.84,
        moveMs: 1650,
        keyMoment: true,
        spotlight: {
          tone: 'bad',
          gap: true,
          cells: [{ row: 1, col: -1, tone: 'ok' }],
          equationLines: [1, 2],
          revealEquationLines: 3,
        },
      },
      {
        title: `核对 ${cr.countB} 只${cr.animalBName}与 ${cr.countA} 只${cr.animalAName}`,
        final: true,
        text: `检验无误！一共有 ${cr.countB} 只${cr.animalBName}、${cr.countA} 只${cr.animalAName}，正好凑齐 ${cr.totalHeads} 个头和 ${cr.totalLegs} ${cr.legUnitLabel}！`,
        formula: `${cr.animalBName} = ${cr.missingLegs} ÷ ${cr.legsGainPerSwap} = ${cr.countB} 只 ｜ ${cr.animalAName} = ${cr.totalHeads} - ${cr.countB} = ${cr.countA} 只`,
        camera: 'iso_45',
        from: 0.84,
        to: 1,
        moveMs: 1300,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          cells: [{ row: 1, col: -1, tone: 'ok' }],
          equationLines: [3],
          revealEquationLines: 4,
        },
      },
    ]);
  }

  // 3) tree_planting
  const tp = sol.treePlantingDetail!;
  const conciseTreeFinal = `全长共分 ${tp.intervals} 个间隔，按规律一共要栽 ${tp.totalTrees} 棵${tp.objectName}！`;

  return finalizeDrafts(itemId, [
    {
      title: `逐段量出 ${tp.intervals} 个间隔`,
      text: `看 3D ${tp.isClosedLoop ? '圆形池塘步道' : '景观步道'}：全长 ${formatNumber(tp.totalLengthM)} 米，每隔 ${formatNumber(tp.intervalLengthM)} 米铺一段间隔尺，一共量出 ${formatNumber(tp.totalLengthM)} ÷ ${formatNumber(tp.intervalLengthM)} = ${tp.intervals} 个间隔！`,
      formula: `${formatNumber(tp.totalLengthM)} ÷ ${formatNumber(tp.intervalLengthM)} = ${tp.intervals}（个间隔）`,
      camera: tp.isClosedLoop ? 'top_ortho' : 'iso_45',
      from: 0,
      to: 0.49,
      moveMs: 1250,
      keyMoment: true,
      spotlight: {
        tone: 'focus',
        walked: true,
        equationLines: [0],
        revealEquationLines: 1,
      },
    },
    {
      title: `按规律种下 ${tp.treesPerSide} 棵${tp.objectName}`,
      text:
        tp.variant === 'both_ends'
          ? `注意首尾两端都要栽！每个间隔终点种 1 棵，再加上最左端起点那 1 棵，棵数比间隔数多 1，单侧一共种 ${tp.intervals} + 1 = ${tp.treesPerSide} 棵！`
          : tp.isClosedLoop
            ? `圆形池塘首尾相接！最后一段的终点刚好回到第 1 棵树的起点，1 个间隔正好对应 1 棵树，所以棵数等于间隔数 ${tp.treesPerSide} 棵！`
            : tp.variant === 'one_end'
              ? `一端栽一端不栽！每个间隔正好配 1 棵${tp.objectName}，棵数等于间隔数 ${tp.treesPerSide} 棵！`
              : `两端都不栽！起点和终点立着障碍柱不能种树，只在中间的间隔分界点种树，棵数比间隔数少 1，单侧种 ${tp.intervals} - 1 = ${tp.treesPerSide} 棵！`,
      formula: tp.ruleText,
      camera: 'iso_45',
      from: 0.49,
      to: 0.84,
      moveMs: 1350,
      keyMoment: true,
      spotlight: {
        tone: 'ok',
        event: true,
        equationLines: [1, 2],
        revealEquationLines: 3,
      },
    },
    {
      title: '核对棵数与间隔关系',
      final: true,
      text: conciseTreeFinal,
      formula: sol.summaryText,
      camera: 'iso_45',
      from: 0.84,
      to: 1,
      moveMs: 1200,
      keyMoment: true,
      spotlight: {
        tone: 'ok',
        event: true,
        equationLines: [sol.equationLines.length - 1],
        revealEquationLines: sol.equationLines.length,
      },
    },
  ]);
}

export function buildBalanceLogicScriptObject(
  params: BalanceLogicParams,
  givenSolution?: BalanceLogicSolution,
  itemId = 'balance_logic'
): SolutionScript {
  const sol = givenSolution ?? solveBalanceLogic(params);
  const steps = buildBalanceLogicScript(params, sol, itemId);
  return {
    key: `${itemId}|${sol.mode}|${sol.summaryText}`,
    steps,
    answerText: steps.length > 0 ? steps[steps.length - 1].text : sol.fullAnswerText,
  };
}

/* ============================================================================
 * ENGINE 9: MOTION_EXTENDED_3D (三～六年级复杂行程全场景 3D 舞台)
 * ============================================================================ */

export type MotionExtendedMode =
  | 'train_bridge'
  | 'boat_river'
  | 'circular_track'
  | 'staggered_turnback';

export type BoatTripMode = 'downstream' | 'upstream' | 'round_trip';
export type CircularTrackVariant = 'opposite_meet' | 'same_dir_pursuit';
export type StaggeredVariant = 'head_start_meet' | 'mid_pause_meet' | 'turnback_meet';

export interface MotionExtendedParams {
  mode: MotionExtendedMode;

  // 1) train_bridge (火车过桥 / 穿隧道)
  bridgeLengthM?: number;
  trainLengthM?: number;
  trainSpeedMps?: number;
  structureName?: string;

  // 2) boat_river (流水行船顺水/逆水/往返)
  boatTripMode?: BoatTripMode;
  riverDistanceKm?: number;
  boatStillSpeedKmh?: number;
  waterSpeedKmh?: number;

  // 3) circular_track (环形跑道同地背向相遇 / 同向追及超一圈)
  circularVariant?: CircularTrackVariant;
  lapLengthM?: number;
  actorAName?: string;
  actorBName?: string;
  speedAMPerMin?: number;
  speedBMPerMin?: number;
  targetCount?: number;

  // 4) staggered_turnback (先行迟出发 / 中途停留 / 到端折返相遇)
  staggerVariant?: StaggeredVariant;
  totalDistanceM?: number;
  headStartMin?: number;
}

export interface TrainBridgeDetail {
  bridgeLengthM: number;
  trainLengthM: number;
  totalPassDistanceM: number;
  trainSpeedMps: number;
  passTimeS: number;
  structureName: string;
}

export interface BoatRiverDetail {
  tripMode: BoatTripMode;
  riverDistanceKm: number;
  boatStillSpeedKmh: number;
  waterSpeedKmh: number;
  downstreamSpeedKmh: number;
  upstreamSpeedKmh: number;
  downstreamTimeH: number;
  upstreamTimeH: number;
  totalTimeH: number;
  totalDistanceKm: number;
}

export interface CircularTrackDetail {
  variant: CircularTrackVariant;
  lapLengthM: number;
  actorAName: string;
  actorBName: string;
  speedAMPerMin: number;
  speedBMPerMin: number;
  targetCount: number;
  relativeSpeedMPerMin: number;
  targetGapOrSumM: number;
  eventTimeMin: number;
  distAM: number;
  distBM: number;
}

export interface StaggeredTurnbackDetail {
  variant: StaggeredVariant;
  totalDistanceM: number;
  actorAName: string;
  actorBName: string;
  speedAMPerMin: number;
  speedBMPerMin: number;
  headStartMin: number;
  soloDistanceAM: number;
  remainingCoDistanceM: number;
  coWalkTimeMin: number;
  totalElapsedMin: number;
  meetPosFromLeftM: number;
  totalDistAM: number;
  totalDistBM: number;
}

export interface MotionExtendedSolution {
  mode: MotionExtendedMode;
  isValid: boolean;
  trainBridgeDetail?: TrainBridgeDetail;
  boatRiverDetail?: BoatRiverDetail;
  circularTrackDetail?: CircularTrackDetail;
  staggeredDetail?: StaggeredTurnbackDetail;
  equationLines: string[];
  summaryText: string;
  fullAnswerText: string;
}

export interface MotionExtendedSample {
  progress: number;
  phaseLabel: string;
  currentTime: number;

  // 1) train_bridge kinematics (bridge spans [0, bridgeLengthM])
  trainHeadX: number;
  trainTailX: number;
  headOnBridgeFlag: boolean;
  tailClearedFlag: boolean;
  travelledHeadM: number;

  // 2) boat_river kinematics (port A = 0, port B = riverDistanceKm)
  boatPosKm: number;
  boatHeadingDir: 1 | -1;
  activeEffectiveSpeedKmh: number;
  inReturnUpstreamLeg: boolean;

  // 3) circular_track kinematics (angle in radians around track starting at 0)
  angleARad: number;
  angleBRad: number;
  distWalkedAM: number;
  distWalkedBM: number;
  lapsA: number;
  lapsB: number;
  hasMetOrCaught: boolean;

  // 4) staggered_turnback kinematics (road [0, totalDistanceM])
  posAM: number;
  posBM: number;
  soloWalkedM: number;
  inSoloPhase: boolean;
  hasTurnedBackA: boolean;
}

export const DEFAULT_MOTION_EXTENDED_PRESETS: Record<string, MotionExtendedParams> = {
  train_bridge_classic: {
    mode: 'train_bridge',
    bridgeLengthM: 300,
    trainLengthM: 120,
    trainSpeedMps: 20,
    structureName: '大桥',
  },
  boat_round_trip: {
    mode: 'boat_river',
    boatTripMode: 'round_trip',
    riverDistanceKm: 72,
    boatStillSpeedKmh: 15,
    waterSpeedKmh: 3,
  },
  circular_opposite_meet: {
    mode: 'circular_track',
    circularVariant: 'opposite_meet',
    lapLengthM: 400,
    actorAName: '奇思',
    actorBName: '妙想',
    speedAMPerMin: 85,
    speedBMPerMin: 75,
    targetCount: 1,
  },
  circular_same_pursuit: {
    mode: 'circular_track',
    circularVariant: 'same_dir_pursuit',
    lapLengthM: 400,
    actorAName: '快跑甲',
    actorBName: '慢跑乙',
    speedAMPerMin: 100,
    speedBMPerMin: 60,
    targetCount: 1,
  },
  staggered_head_start: {
    mode: 'staggered_turnback',
    staggerVariant: 'head_start_meet',
    totalDistanceM: 590,
    actorAName: '甲',
    actorBName: '乙',
    speedAMPerMin: 70,
    speedBMPerMin: 80,
    headStartMin: 2,
  },
  staggered_turnback_meet: {
    mode: 'staggered_turnback',
    staggerVariant: 'turnback_meet',
    totalDistanceM: 450,
    actorAName: '甲',
    actorBName: '乙',
    speedAMPerMin: 90,
    speedBMPerMin: 60,
    headStartMin: 0,
  },
};

/**
 * Deterministic solver for Engine 9: MOTION_EXTENDED_3D.
 */
export function solveMotionExtended(params: MotionExtendedParams): MotionExtendedSolution {
  // =========================================================================
  // 1) train_bridge (火车过桥：总路程 = 桥长 + 车长)
  // =========================================================================
  if (params.mode === 'train_bridge') {
    const bridgeLengthM = Math.max(20, Number(params.bridgeLengthM ?? 300));
    const trainLengthM = Math.max(10, Number(params.trainLengthM ?? 120));
    const trainSpeedMps = Math.max(1, Number(params.trainSpeedMps ?? 20));
    const structureName = params.structureName ?? '大桥';

    const totalPassDistanceM = bridgeLengthM + trainLengthM;
    const passTimeS = totalPassDistanceM / trainSpeedMps;

    const eqLines = [
      `关键算理：火车完全通过${structureName}，车头必须多走 1 个车身长，车尾才能离桥`,
      `总路程 = ${structureName}长 + 车长 = ${formatNumber(bridgeLengthM)} + ${formatNumber(trainLengthM)} = ${formatNumber(totalPassDistanceM)} 米`,
      `过桥时间 = 总路程 ÷ 车速 = ${formatNumber(totalPassDistanceM)} ÷ ${formatNumber(trainSpeedMps)} = ${formatNumber(passTimeS)} 秒`,
    ];

    const fullAnswerText = `火车完全通过${structureName}，从车头刚上${structureName}到车尾完全离开${structureName}，走过的总路程等于${structureName}长加车长，即 ${formatNumber(bridgeLengthM)} + ${formatNumber(trainLengthM)} = ${formatNumber(totalPassDistanceM)} 米；再除以车速每秒 ${formatNumber(trainSpeedMps)} 米，得出过桥时间是 ${formatNumber(totalPassDistanceM)} ÷ ${formatNumber(trainSpeedMps)} = ${formatNumber(passTimeS)} 秒。`;

    return {
      mode: 'train_bridge',
      isValid: true,
      trainBridgeDetail: {
        bridgeLengthM,
        trainLengthM,
        totalPassDistanceM,
        trainSpeedMps,
        passTimeS,
        structureName,
      },
      equationLines: eqLines,
      summaryText: `总路程 ${formatNumber(totalPassDistanceM)} 米（桥 ${formatNumber(bridgeLengthM)} + 车 ${formatNumber(trainLengthM)}），用时 ${formatNumber(passTimeS)} 秒`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // 2) boat_river (流水行船：顺水船速+水速，逆水船速-水速)
  // =========================================================================
  if (params.mode === 'boat_river') {
    const tripMode: BoatTripMode = params.boatTripMode ?? 'round_trip';
    const riverDistanceKm = Math.max(6, Number(params.riverDistanceKm ?? 72));
    const waterSpeedKmh = Math.max(1, Number(params.waterSpeedKmh ?? 3));
    const boatStillSpeedKmh = Math.max(waterSpeedKmh + 2, Number(params.boatStillSpeedKmh ?? 15));

    const downstreamSpeedKmh = boatStillSpeedKmh + waterSpeedKmh;
    const upstreamSpeedKmh = boatStillSpeedKmh - waterSpeedKmh;
    const downstreamTimeH = riverDistanceKm / downstreamSpeedKmh;
    const upstreamTimeH = riverDistanceKm / upstreamSpeedKmh;

    const totalTimeH =
      tripMode === 'downstream'
        ? downstreamTimeH
        : tripMode === 'upstream'
          ? upstreamTimeH
          : downstreamTimeH + upstreamTimeH;
    const totalDistanceKm = tripMode === 'round_trip' ? riverDistanceKm * 2 : riverDistanceKm;

    const eqLines: string[] = [];
    if (tripMode === 'downstream') {
      eqLines.push(
        `顺水速度 = 静水船速 + 水速 = ${formatNumber(boatStillSpeedKmh)} + ${formatNumber(waterSpeedKmh)} = ${formatNumber(downstreamSpeedKmh)} 千米/时`
      );
      eqLines.push(
        `顺水时间 = 航程 ÷ 顺水速度 = ${formatNumber(riverDistanceKm)} ÷ ${formatNumber(downstreamSpeedKmh)} = ${formatNumber(downstreamTimeH)} 小时`
      );
    } else if (tripMode === 'upstream') {
      eqLines.push(
        `逆水速度 = 静水船速 - 水速 = ${formatNumber(boatStillSpeedKmh)} - ${formatNumber(waterSpeedKmh)} = ${formatNumber(upstreamSpeedKmh)} 千米/时`
      );
      eqLines.push(
        `逆水时间 = 航程 ÷ 逆水速度 = ${formatNumber(riverDistanceKm)} ÷ ${formatNumber(upstreamSpeedKmh)} = ${formatNumber(upstreamTimeH)} 小时`
      );
    } else {
      eqLines.push(
        `顺水速度 = ${formatNumber(boatStillSpeedKmh)} + ${formatNumber(waterSpeedKmh)} = ${formatNumber(downstreamSpeedKmh)} 千米/时，顺水用时 ${formatNumber(riverDistanceKm)} ÷ ${formatNumber(downstreamSpeedKmh)} = ${formatNumber(downstreamTimeH)} 小时`
      );
      eqLines.push(
        `逆水速度 = ${formatNumber(boatStillSpeedKmh)} - ${formatNumber(waterSpeedKmh)} = ${formatNumber(upstreamSpeedKmh)} 千米/时，逆水用时 ${formatNumber(riverDistanceKm)} ÷ ${formatNumber(upstreamSpeedKmh)} = ${formatNumber(upstreamTimeH)} 小时`
      );
      eqLines.push(
        `往返总时间 = ${formatNumber(downstreamTimeH)} + ${formatNumber(upstreamTimeH)} = ${formatNumber(totalTimeH)} 小时`
      );
    }

    const fullAnswerText =
      tripMode === 'downstream'
        ? `顺水航行时水流推着小船前进，顺水速度等于船速加水速，即 ${formatNumber(boatStillSpeedKmh)} + ${formatNumber(waterSpeedKmh)} = ${formatNumber(downstreamSpeedKmh)} 千米/时；航行 ${formatNumber(riverDistanceKm)} 千米需要 ${formatNumber(riverDistanceKm)} ÷ ${formatNumber(downstreamSpeedKmh)} = ${formatNumber(downstreamTimeH)} 小时。`
        : tripMode === 'upstream'
          ? `逆水航行时水流顶着小船后退，逆水速度等于船速减水速，即 ${formatNumber(boatStillSpeedKmh)} - ${formatNumber(waterSpeedKmh)} = ${formatNumber(upstreamSpeedKmh)} 千米/时；航行 ${formatNumber(riverDistanceKm)} 千米需要 ${formatNumber(riverDistanceKm)} ÷ ${formatNumber(upstreamSpeedKmh)} = ${formatNumber(upstreamTimeH)} 小时。`
          : `去时顺水速度为 ${formatNumber(boatStillSpeedKmh)} + ${formatNumber(waterSpeedKmh)} = ${formatNumber(downstreamSpeedKmh)} 千米/时，用时 ${formatNumber(riverDistanceKm)} ÷ ${formatNumber(downstreamSpeedKmh)} = ${formatNumber(downstreamTimeH)} 小时；回时逆水速度为 ${formatNumber(boatStillSpeedKmh)} - ${formatNumber(waterSpeedKmh)} = ${formatNumber(upstreamSpeedKmh)} 千米/时，用时 ${formatNumber(riverDistanceKm)} ÷ ${formatNumber(upstreamSpeedKmh)} = ${formatNumber(upstreamTimeH)} 小时；往返一共需要 ${formatNumber(downstreamTimeH)} + ${formatNumber(upstreamTimeH)} = ${formatNumber(totalTimeH)} 小时。`;

    return {
      mode: 'boat_river',
      isValid: true,
      boatRiverDetail: {
        tripMode,
        riverDistanceKm,
        boatStillSpeedKmh,
        waterSpeedKmh,
        downstreamSpeedKmh,
        upstreamSpeedKmh,
        downstreamTimeH,
        upstreamTimeH,
        totalTimeH,
        totalDistanceKm,
      },
      equationLines: eqLines,
      summaryText:
        tripMode === 'downstream'
          ? `顺水速度 ${formatNumber(downstreamSpeedKmh)} 千米/时，用时 ${formatNumber(downstreamTimeH)} 小时`
          : tripMode === 'upstream'
            ? `逆水速度 ${formatNumber(upstreamSpeedKmh)} 千米/时，用时 ${formatNumber(upstreamTimeH)} 小时`
            : `顺水 ${formatNumber(downstreamTimeH)} 小时 + 逆水 ${formatNumber(upstreamTimeH)} 小时 = 往返 ${formatNumber(totalTimeH)} 小时`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // 3) circular_track (环形跑道同地背向相遇 / 同向追及超一圈)
  // =========================================================================
  if (params.mode === 'circular_track') {
    const variant: CircularTrackVariant = params.circularVariant ?? 'opposite_meet';
    const lapLengthM = Math.max(100, Number(params.lapLengthM ?? 400));
    const actorAName = params.actorAName ?? '甲';
    const actorBName = params.actorBName ?? '乙';
    const rawVA = Math.max(20, Number(params.speedAMPerMin ?? 90));
    const rawVB = Math.max(10, Number(params.speedBMPerMin ?? 70));
    const targetCount = clampInt(params.targetCount ?? 1, 1, 3);

    // Ensure speedA > speedB when in same_dir_pursuit so A catches B cleanly
    const speedAMPerMin =
      variant === 'same_dir_pursuit' && rawVA <= rawVB ? rawVB + 20 : rawVA;
    const speedBMPerMin = rawVB;

    const relativeSpeedMPerMin =
      variant === 'opposite_meet'
        ? speedAMPerMin + speedBMPerMin
        : speedAMPerMin - speedBMPerMin;
    const targetGapOrSumM = lapLengthM * targetCount;
    const eventTimeMin = targetGapOrSumM / relativeSpeedMPerMin;
    const distAM = speedAMPerMin * eventTimeMin;
    const distBM = speedBMPerMin * eventTimeMin;

    const eqLines =
      variant === 'opposite_meet'
        ? [
            `同地背向出发：第 ${targetCount} 次相遇时，两人合跑了整整 ${targetCount} 圈（${formatNumber(targetGapOrSumM)} 米）`,
            `速度和 = ${formatNumber(speedAMPerMin)} + ${formatNumber(speedBMPerMin)} = ${formatNumber(relativeSpeedMPerMin)} 米/分`,
            `相遇时间 = ${formatNumber(targetGapOrSumM)} ÷ ${formatNumber(relativeSpeedMPerMin)} = ${formatNumber(eventTimeMin)} 分`,
          ]
        : [
            `同地同向出发：${actorAName}第 ${targetCount} 次追上${actorBName}时，比${actorBName}正好快跑整整 ${targetCount} 圈（${formatNumber(targetGapOrSumM)} 米）`,
            `速度差 = ${formatNumber(speedAMPerMin)} - ${formatNumber(speedBMPerMin)} = ${formatNumber(relativeSpeedMPerMin)} 米/分`,
            `追及时间 = ${formatNumber(targetGapOrSumM)} ÷ ${formatNumber(relativeSpeedMPerMin)} = ${formatNumber(eventTimeMin)} 分`,
          ];

    const fullAnswerText =
      variant === 'opposite_meet'
        ? `在周长 ${formatNumber(lapLengthM)} 米的环形跑道上同地背向而行，第 ${targetCount} 次相遇时两人合跑了 ${targetCount} 圈共 ${formatNumber(targetGapOrSumM)} 米；两人速度和是 ${formatNumber(speedAMPerMin)} + ${formatNumber(speedBMPerMin)} = ${formatNumber(relativeSpeedMPerMin)} 米/分，所以经过 ${formatNumber(targetGapOrSumM)} ÷ ${formatNumber(relativeSpeedMPerMin)} = ${formatNumber(eventTimeMin)} 分相遇。`
        : `在周长 ${formatNumber(lapLengthM)} 米的环形跑道上同地同向出发，${actorAName}第 ${targetCount} 次追上${actorBName}时，必须比${actorBName}多跑整整 ${targetCount} 圈即 ${formatNumber(targetGapOrSumM)} 米；两人每分钟相差 ${formatNumber(speedAMPerMin)} - ${formatNumber(speedBMPerMin)} = ${formatNumber(relativeSpeedMPerMin)} 米，所以追上需要 ${formatNumber(targetGapOrSumM)} ÷ ${formatNumber(relativeSpeedMPerMin)} = ${formatNumber(eventTimeMin)} 分。`;

    return {
      mode: 'circular_track',
      isValid: true,
      circularTrackDetail: {
        variant,
        lapLengthM,
        actorAName,
        actorBName,
        speedAMPerMin,
        speedBMPerMin,
        targetCount,
        relativeSpeedMPerMin,
        targetGapOrSumM,
        eventTimeMin,
        distAM,
        distBM,
      },
      equationLines: eqLines,
      summaryText:
        variant === 'opposite_meet'
          ? `背向合跑 ${targetCount} 圈（${formatNumber(targetGapOrSumM)} 米），${formatNumber(eventTimeMin)} 分相遇`
          : `同向多跑 ${targetCount} 圈（${formatNumber(targetGapOrSumM)} 米），${formatNumber(eventTimeMin)} 分追上`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // 4) staggered_turnback (先行迟出发 / 中途停留 / 到端折返相遇)
  // =========================================================================
  const variant: StaggeredVariant = params.staggerVariant ?? 'head_start_meet';
  const actorAName = params.actorAName ?? '甲';
  const actorBName = params.actorBName ?? '乙';
  const rawVA = Math.max(20, Number(params.speedAMPerMin ?? 70));
  const rawVB = Math.max(20, Number(params.speedBMPerMin ?? 80));

  if (variant === 'turnback_meet') {
    const speedAMPerMin = rawVA <= rawVB ? rawVB + 30 : rawVA;
    const speedBMPerMin = rawVB;
    const totalDistanceM = Math.max(120, Number(params.totalDistanceM ?? 450));
    const combinedDist = totalDistanceM * 2;
    const sumSpeed = speedAMPerMin + speedBMPerMin;
    const totalElapsedMin = combinedDist / sumSpeed;
    const totalDistAM = speedAMPerMin * totalElapsedMin;
    const totalDistBM = speedBMPerMin * totalElapsedMin;
    const meetPosFromLeftM = totalDistBM;
    const turnbackOffsetM = totalDistanceM - meetPosFromLeftM;

    const eqLines = [
      `同地出发折返相遇：快者${actorAName}到终点立即折返迎上${actorBName}，两人合走了整整 2 个全程！`,
      `合走总路程 = ${formatNumber(totalDistanceM)} × 2 = ${formatNumber(combinedDist)} 米`,
      `相遇时间 = ${formatNumber(combinedDist)} ÷ (${formatNumber(speedAMPerMin)} + ${formatNumber(speedBMPerMin)}) = ${formatNumber(totalElapsedMin)} 分`,
      `距终点距离 = ${formatNumber(totalDistanceM)} - ${formatNumber(meetPosFromLeftM)} = ${formatNumber(turnbackOffsetM)} 米`,
    ];

    const fullAnswerText = `${actorAName}和${actorBName}从同地出发，${actorAName}到达 ${formatNumber(totalDistanceM)} 米终点后立即折返与${actorBName}相遇，画图可看出两人合走了 2 个全程共 ${formatNumber(totalDistanceM)} × 2 = ${formatNumber(combinedDist)} 米；除以速度和 ${formatNumber(speedAMPerMin)} + ${formatNumber(speedBMPerMin)} = ${formatNumber(sumSpeed)} 米/分，得出出发后 ${formatNumber(totalElapsedMin)} 分相遇，相遇点距起点 ${formatNumber(meetPosFromLeftM)} 米（距终点 ${formatNumber(turnbackOffsetM)} 米）。`;

    return {
      mode: 'staggered_turnback',
      isValid: true,
      staggeredDetail: {
        variant,
        totalDistanceM,
        actorAName,
        actorBName,
        speedAMPerMin,
        speedBMPerMin,
        headStartMin: 0,
        soloDistanceAM: 0,
        remainingCoDistanceM: combinedDist,
        coWalkTimeMin: totalElapsedMin,
        totalElapsedMin,
        meetPosFromLeftM,
        totalDistAM,
        totalDistBM,
      },
      equationLines: eqLines,
      summaryText: `合走 2 个全程（${formatNumber(combinedDist)} 米），${formatNumber(totalElapsedMin)} 分折返相遇`,
      fullAnswerText,
    };
  }

  // head_start_meet or mid_pause_meet
  const speedAMPerMin = rawVA;
  const speedBMPerMin = rawVB;
  const headStartMin = clamp(Number(params.headStartMin ?? 2), 0.5, 10);
  const soloDistanceAM = speedAMPerMin * headStartMin;
  const totalDistanceM = Math.max(
    soloDistanceAM + 60,
    Number(params.totalDistanceM ?? 590)
  );
  const remainingCoDistanceM = totalDistanceM - soloDistanceAM;
  const sumSpeed = speedAMPerMin + speedBMPerMin;
  const coWalkTimeMin = remainingCoDistanceM / sumSpeed;
  const totalElapsedMin = headStartMin + coWalkTimeMin;
  const totalDistAM = soloDistanceAM + speedAMPerMin * coWalkTimeMin;
  const totalDistBM = speedBMPerMin * coWalkTimeMin;
  const meetPosFromLeftM = totalDistAM;

  const isPause = variant === 'mid_pause_meet';
  const eqLines = [
    isPause
      ? `${actorBName}中途休息 ${formatNumber(headStartMin)} 分，相当于${actorAName}单独多走：${formatNumber(speedAMPerMin)} × ${formatNumber(headStartMin)} = ${formatNumber(soloDistanceAM)} 米`
      : `${actorAName}先行 ${formatNumber(headStartMin)} 分的路程：${formatNumber(speedAMPerMin)} × ${formatNumber(headStartMin)} = ${formatNumber(soloDistanceAM)} 米`,
    `剩余两人合走路程：${formatNumber(totalDistanceM)} - ${formatNumber(soloDistanceAM)} = ${formatNumber(remainingCoDistanceM)} 米`,
    `合走相遇时间：${formatNumber(remainingCoDistanceM)} ÷ (${formatNumber(speedAMPerMin)} + ${formatNumber(speedBMPerMin)}) = ${formatNumber(coWalkTimeMin)} 分`,
    `总计历时：${formatNumber(headStartMin)} + ${formatNumber(coWalkTimeMin)} = ${formatNumber(totalElapsedMin)} 分`,
  ];

  const fullAnswerText = isPause
    ? `${actorBName}中途停留休息 ${formatNumber(headStartMin)} 分，这段时间${actorAName}独自走了 ${formatNumber(speedAMPerMin)} × ${formatNumber(headStartMin)} = ${formatNumber(soloDistanceAM)} 米；把这段扣掉后，剩下的 ${formatNumber(totalDistanceM)} - ${formatNumber(soloDistanceAM)} = ${formatNumber(remainingCoDistanceM)} 米由两人同时相向合走，需要 ${formatNumber(remainingCoDistanceM)} ÷ (${formatNumber(speedAMPerMin)} + ${formatNumber(speedBMPerMin)}) = ${formatNumber(coWalkTimeMin)} 分，所以从出发到相遇一共用了 ${formatNumber(headStartMin)} + ${formatNumber(coWalkTimeMin)} = ${formatNumber(totalElapsedMin)} 分。`
    : `${actorAName}先出发 ${formatNumber(headStartMin)} 分，先独走紫色路段 ${formatNumber(speedAMPerMin)} × ${formatNumber(headStartMin)} = ${formatNumber(soloDistanceAM)} 米；接着${actorBName}出发，两人共同合走剩余的 ${formatNumber(totalDistanceM)} - ${formatNumber(soloDistanceAM)} = ${formatNumber(remainingCoDistanceM)} 米，合走时间是 ${formatNumber(remainingCoDistanceM)} ÷ (${formatNumber(speedAMPerMin)} + ${formatNumber(speedBMPerMin)}) = ${formatNumber(coWalkTimeMin)} 分（总计用时 ${formatNumber(totalElapsedMin)} 分）。`;

  return {
    mode: 'staggered_turnback',
    isValid: true,
    staggeredDetail: {
      variant,
      totalDistanceM,
      actorAName,
      actorBName,
      speedAMPerMin,
      speedBMPerMin,
      headStartMin,
      soloDistanceAM,
      remainingCoDistanceM,
      coWalkTimeMin,
      totalElapsedMin,
      meetPosFromLeftM,
      totalDistAM,
      totalDistBM,
    },
    equationLines: eqLines,
    summaryText: `独走 ${formatNumber(soloDistanceAM)} 米后合走 ${formatNumber(coWalkTimeMin)} 分（共历时 ${formatNumber(totalElapsedMin)} 分）`,
    fullAnswerText,
  };
}

/**
 * Continuous [0, 1] kinematic sampler for Engine 9: MOTION_EXTENDED_3D.
 */
export function sampleMotionExtended(
  params: MotionExtendedParams,
  solution: MotionExtendedSolution,
  rawProgress: number
): MotionExtendedSample {
  const p = clamp(rawProgress, 0, 1);
  void params;

  // 1) train_bridge
  if (solution.mode === 'train_bridge' && solution.trainBridgeDetail) {
    const tb = solution.trainBridgeDetail;
    const travelledHeadM = p * tb.totalPassDistanceM;
    const trainHeadX = travelledHeadM;
    const trainTailX = travelledHeadM - tb.trainLengthM;
    const headOnBridgeFlag = p >= 0.01;
    const tailClearedFlag = p >= 0.99;
    const currentTime = p * tb.passTimeS;

    let phaseLabel = `车头刚抵${tb.structureName}起点（t = 0 秒）`;
    if (tailClearedFlag) {
      phaseLabel = `车尾完全离桥！共走 ${formatNumber(tb.totalPassDistanceM)} 米，用时 ${formatNumber(tb.passTimeS)} 秒`;
    } else if (trainHeadX >= tb.bridgeLengthM) {
      phaseLabel = `车头已出桥，但车身还在桥上，继续再走 1 个车长！`;
    } else if (p > 0.02) {
      phaseLabel = `火车过${tb.structureName}中：已走 ${formatNumber(travelledHeadM, 0)}/${formatNumber(tb.totalPassDistanceM)} 米`;
    }

    return {
      progress: p,
      phaseLabel,
      currentTime,
      trainHeadX,
      trainTailX,
      headOnBridgeFlag,
      tailClearedFlag,
      travelledHeadM,
      boatPosKm: 0,
      boatHeadingDir: 1,
      activeEffectiveSpeedKmh: 0,
      inReturnUpstreamLeg: false,
      angleARad: 0,
      angleBRad: 0,
      distWalkedAM: 0,
      distWalkedBM: 0,
      lapsA: 0,
      lapsB: 0,
      hasMetOrCaught: false,
      posAM: 0,
      posBM: 0,
      soloWalkedM: 0,
      inSoloPhase: false,
      hasTurnedBackA: false,
    };
  }

  // 2) boat_river
  if (solution.mode === 'boat_river' && solution.boatRiverDetail) {
    const br = solution.boatRiverDetail;
    let boatPosKm = 0;
    let boatHeadingDir: 1 | -1 = 1;
    let activeEffectiveSpeedKmh = br.downstreamSpeedKmh;
    let inReturnUpstreamLeg = false;
    let currentTime = p * br.totalTimeH;

    if (br.tripMode === 'downstream') {
      boatPosKm = p * br.riverDistanceKm;
      boatHeadingDir = 1;
      activeEffectiveSpeedKmh = br.downstreamSpeedKmh;
    } else if (br.tripMode === 'upstream') {
      boatPosKm = (1 - p) * br.riverDistanceKm;
      boatHeadingDir = -1;
      activeEffectiveSpeedKmh = br.upstreamSpeedKmh;
    } else {
      // round_trip: split progress at 0.45 so both legs are visually crisp
      const splitP = 0.46;
      if (p <= splitP) {
        const legRatio = p / splitP;
        boatPosKm = legRatio * br.riverDistanceKm;
        boatHeadingDir = 1;
        activeEffectiveSpeedKmh = br.downstreamSpeedKmh;
        currentTime = legRatio * br.downstreamTimeH;
      } else {
        const legRatio = (p - splitP) / (1 - splitP);
        boatPosKm = (1 - legRatio) * br.riverDistanceKm;
        boatHeadingDir = -1;
        activeEffectiveSpeedKmh = br.upstreamSpeedKmh;
        inReturnUpstreamLeg = true;
        currentTime = br.downstreamTimeH + legRatio * br.upstreamTimeH;
      }
    }

    let phaseLabel =
      br.tripMode === 'upstream'
        ? `逆水出发：船速 ${formatNumber(br.boatStillSpeedKmh)} - 水速 ${formatNumber(br.waterSpeedKmh)} = ${formatNumber(br.upstreamSpeedKmh)} 千米/时`
        : `顺水出发：船速 ${formatNumber(br.boatStillSpeedKmh)} + 水速 ${formatNumber(br.waterSpeedKmh)} = ${formatNumber(br.downstreamSpeedKmh)} 千米/时`;

    if (p >= 0.98) {
      phaseLabel = `航行完成：总用时 ${formatNumber(br.totalTimeH)} 小时`;
    } else if (inReturnUpstreamLeg) {
      phaseLabel = `返程逆水：顶流减速为 ${formatNumber(br.upstreamSpeedKmh)} 千米/时`;
    }

    return {
      progress: p,
      phaseLabel,
      currentTime,
      trainHeadX: 0,
      trainTailX: 0,
      headOnBridgeFlag: false,
      tailClearedFlag: false,
      travelledHeadM: 0,
      boatPosKm,
      boatHeadingDir,
      activeEffectiveSpeedKmh,
      inReturnUpstreamLeg,
      angleARad: 0,
      angleBRad: 0,
      distWalkedAM: 0,
      distWalkedBM: 0,
      lapsA: 0,
      lapsB: 0,
      hasMetOrCaught: false,
      posAM: 0,
      posBM: 0,
      soloWalkedM: 0,
      inSoloPhase: false,
      hasTurnedBackA: false,
    };
  }

  // 3) circular_track
  if (solution.mode === 'circular_track' && solution.circularTrackDetail) {
    const ct = solution.circularTrackDetail;
    const currentTime = p * ct.eventTimeMin;
    const distWalkedAM = ct.speedAMPerMin * currentTime;
    const distWalkedBM = ct.speedBMPerMin * currentTime;
    const lapsA = distWalkedAM / ct.lapLengthM;
    const lapsB = distWalkedBM / ct.lapLengthM;

    const angleARad = lapsA * Math.PI * 2;
    const angleBRad =
      ct.variant === 'opposite_meet' ? -lapsB * Math.PI * 2 : lapsB * Math.PI * 2;
    const hasMetOrCaught = p >= 0.98;

    let phaseLabel =
      ct.variant === 'opposite_meet'
        ? `同地背向起跑：跑道一圈 ${formatNumber(ct.lapLengthM)} 米`
        : `同地同向起跑：${ct.actorAName}追${ct.actorBName}`;

    if (hasMetOrCaught) {
      phaseLabel =
        ct.variant === 'opposite_meet'
          ? `合跑 ${ct.targetCount} 圈相遇！t = ${formatNumber(ct.eventTimeMin)} 分`
          : `多跑 ${ct.targetCount} 圈追上！t = ${formatNumber(ct.eventTimeMin)} 分`;
    } else if (p > 0.03) {
      phaseLabel =
        ct.variant === 'opposite_meet'
          ? `合跑路程：${formatNumber(distWalkedAM + distWalkedBM, 0)}/${formatNumber(ct.targetGapOrSumM)} 米`
          : `路程差：${formatNumber(distWalkedAM - distWalkedBM, 0)}/${formatNumber(ct.targetGapOrSumM)} 米`;
    }

    return {
      progress: p,
      phaseLabel,
      currentTime,
      trainHeadX: 0,
      trainTailX: 0,
      headOnBridgeFlag: false,
      tailClearedFlag: false,
      travelledHeadM: 0,
      boatPosKm: 0,
      boatHeadingDir: 1,
      activeEffectiveSpeedKmh: 0,
      inReturnUpstreamLeg: false,
      angleARad,
      angleBRad,
      distWalkedAM,
      distWalkedBM,
      lapsA,
      lapsB,
      hasMetOrCaught,
      posAM: 0,
      posBM: 0,
      soloWalkedM: 0,
      inSoloPhase: false,
      hasTurnedBackA: false,
    };
  }

  // 4) staggered_turnback
  const st = solution.staggeredDetail!;
  if (st.variant === 'turnback_meet') {
    const currentTime = p * st.totalElapsedMin;
    const distA = st.speedAMPerMin * currentTime;
    const distB = st.speedBMPerMin * currentTime;
    const hasTurnedBackA = distA > st.totalDistanceM;
    const posAM = hasTurnedBackA ? 2 * st.totalDistanceM - distA : distA;
    const posBM = distB;

    let phaseLabel = `同地出发：全程 ${formatNumber(st.totalDistanceM)} 米`;
    if (p >= 0.98) {
      phaseLabel = `折返相遇！两人合走 2 个全程（${formatNumber(st.totalDistanceM * 2)} 米）`;
    } else if (hasTurnedBackA) {
      phaseLabel = `${st.actorAName}已到终点折返，迎面走向${st.actorBName}！`;
    } else if (p > 0.03) {
      phaseLabel = `${st.actorAName}快速冲向终点中…`;
    }

    return {
      progress: p,
      phaseLabel,
      currentTime,
      trainHeadX: 0,
      trainTailX: 0,
      headOnBridgeFlag: false,
      tailClearedFlag: false,
      travelledHeadM: 0,
      boatPosKm: 0,
      boatHeadingDir: 1,
      activeEffectiveSpeedKmh: 0,
      inReturnUpstreamLeg: false,
      angleARad: 0,
      angleBRad: 0,
      distWalkedAM: distA,
      distWalkedBM: distB,
      lapsA: 0,
      lapsB: 0,
      hasMetOrCaught: p >= 0.98,
      posAM,
      posBM,
      soloWalkedM: 0,
      inSoloPhase: false,
      hasTurnedBackA,
    };
  }

  // head_start_meet / mid_pause_meet: map [0, 0.38] to solo phase, [0.38, 1] to co-walk phase
  const soloSplit = 0.38;
  const inSoloPhase = p <= soloSplit;
  let soloWalkedM = st.soloDistanceAM;
  let posAM = 0;
  let posBM = st.totalDistanceM;
  let currentTime = 0;

  if (inSoloPhase) {
    const r = p / soloSplit;
    soloWalkedM = r * st.soloDistanceAM;
    posAM = soloWalkedM;
    posBM = st.totalDistanceM;
    currentTime = r * st.headStartMin;
  } else {
    const r = (p - soloSplit) / (1 - soloSplit);
    soloWalkedM = st.soloDistanceAM;
    posAM = st.soloDistanceAM + r * st.speedAMPerMin * st.coWalkTimeMin;
    posBM = st.totalDistanceM - r * st.speedBMPerMin * st.coWalkTimeMin;
    currentTime = st.headStartMin + r * st.coWalkTimeMin;
  }

  let phaseLabel = `${st.actorAName}准备先行 ${formatNumber(st.headStartMin)} 分`;
  if (p >= 0.98) {
    phaseLabel = `相遇！合走 ${formatNumber(st.coWalkTimeMin)} 分，总用时 ${formatNumber(st.totalElapsedMin)} 分`;
  } else if (!inSoloPhase) {
    phaseLabel = `剩余 ${formatNumber(st.remainingCoDistanceM)} 米两人同时相向合走…`;
  } else if (p > 0.02) {
    phaseLabel = `${st.actorAName}独走段：${formatNumber(soloWalkedM, 0)}/${formatNumber(st.soloDistanceAM)} 米`;
  }

  return {
    progress: p,
    phaseLabel,
    currentTime,
    trainHeadX: 0,
    trainTailX: 0,
    headOnBridgeFlag: false,
    tailClearedFlag: false,
    travelledHeadM: 0,
    boatPosKm: 0,
    boatHeadingDir: 1,
    activeEffectiveSpeedKmh: 0,
    inReturnUpstreamLeg: false,
    angleARad: 0,
    angleBRad: 0,
    distWalkedAM: posAM,
    distWalkedBM: st.totalDistanceM - posBM,
    lapsA: 0,
    lapsB: 0,
    hasMetOrCaught: p >= 0.98,
    posAM,
    posBM,
    soloWalkedM,
    inSoloPhase,
    hasTurnedBackA: false,
  };
}

/**
 * Step-by-step SolutionStep[] generator for Engine 9: MOTION_EXTENDED_3D.
 */
export function buildMotionExtendedScript(
  params: MotionExtendedParams,
  givenSolution?: MotionExtendedSolution,
  itemId = 'motion_extended'
): SolutionStep[] {
  const sol = givenSolution ?? solveMotionExtended(params);

  // 1) train_bridge
  if (sol.mode === 'train_bridge' && sol.trainBridgeDetail) {
    const tb = sol.trainBridgeDetail;
    const headAtBridgeEndProg = clamp(tb.bridgeLengthM / tb.totalPassDistanceM, 0.25, 0.85);
    const introProg = Math.min(0.08, headAtBridgeEndProg * 0.25);
    const preFinalProg = Math.max(headAtBridgeEndProg + 0.04, 0.86);
    return finalizeDrafts(itemId, [
      {
        title: `车头上${tb.structureName}打下起点旗`,
        text: `看 3D 轨道：${tb.structureName}长 ${formatNumber(tb.bridgeLengthM)} 米，蓝色小火车自身长 ${formatNumber(tb.trainLengthM)} 米。车头刚碰到${tb.structureName}左端时，打下绿色起点旗开始计时！`,
        formula: `桥长 = ${formatNumber(tb.bridgeLengthM)} 米 ｜ 车长 = ${formatNumber(tb.trainLengthM)} 米`,
        camera: 'iso_45',
        from: 0,
        to: introProg,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          actors: ['A'],
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: '车头到桥尾还没走完',
        text: `当车头跑完 ${formatNumber(tb.bridgeLengthM)} 米刚到${tb.structureName}右端时，快停下来看：整列 ${formatNumber(tb.trainLengthM)} 米长的车身还留在桥上，还没算完全过桥！`,
        formula: `车头走完桥长 ${formatNumber(tb.bridgeLengthM)} 米，车身仍在桥上`,
        camera: 'side_low',
        from: introProg,
        to: headAtBridgeEndProg,
        moveMs: 1300,
        keyMoment: true,
        spotlight: {
          tone: 'bad',
          actors: ['A'],
          gap: true,
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: '车尾离桥锁死总路程',
        text: `火车继续往前再开 1 个车长 ${formatNumber(tb.trainLengthM)} 米，车尾即将完全离开桥端！车头走过的总路程等于桥长加车长，即 ${formatNumber(tb.bridgeLengthM)} + ${formatNumber(tb.trainLengthM)} = ${formatNumber(tb.totalPassDistanceM)} 米！`,
        formula: `总路程 = ${formatNumber(tb.bridgeLengthM)} + ${formatNumber(tb.trainLengthM)} = ${formatNumber(tb.totalPassDistanceM)} 米`,
        camera: 'iso_45',
        from: headAtBridgeEndProg,
        to: preFinalProg,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          walked: true,
          event: true,
          equationLines: [1],
          revealEquationLines: 2,
        },
      },
      {
        title: '除以车速求出过桥时间',
        final: true,
        text: `记住总路程等于桥长加车长！${formatNumber(tb.totalPassDistanceM)} 米除以每秒 ${formatNumber(tb.trainSpeedMps)} 米，完全通过${tb.structureName}共需 ${formatNumber(tb.passTimeS)} 秒！`,
        formula: `${formatNumber(tb.totalPassDistanceM)} ÷ ${formatNumber(tb.trainSpeedMps)} = ${formatNumber(tb.passTimeS)} 秒`,
        camera: 'iso_45',
        from: preFinalProg,
        to: 1,
        moveMs: 1250,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          walked: true,
          event: true,
          equationLines: [2],
          revealEquationLines: 3,
        },
      },
    ]);
  }

  // 2) boat_river
  if (sol.mode === 'boat_river' && sol.boatRiverDetail) {
    const br = sol.boatRiverDetail;
    if (br.tripMode === 'round_trip') {
      return finalizeDrafts(itemId, [
        {
          title: '观察静水船速与水流速度',
          text: `蓝色河道全长 ${formatNumber(br.riverDistanceKm)} 千米，小船静水速度每小时 ${formatNumber(br.boatStillSpeedKmh)} 千米，水流向右流的速度是每小时 ${formatNumber(br.waterSpeedKmh)} 千米。`,
          formula: `航程 ${formatNumber(br.riverDistanceKm)} 千米 ｜ 船速 ${formatNumber(br.boatStillSpeedKmh)}，水速 ${formatNumber(br.waterSpeedKmh)}`,
          camera: 'iso_45',
          from: 0,
          to: 0.08,
          moveMs: 1100,
          spotlight: {
            tone: 'focus',
            actors: ['A'],
            equationLines: [0],
            revealEquationLines: 1,
          },
        },
        {
          title: '去程顺水船速加水速',
          text: `去程顺流而下，水流帮着推小船！顺水速度等于 ${formatNumber(br.boatStillSpeedKmh)} + ${formatNumber(br.waterSpeedKmh)} = ${formatNumber(br.downstreamSpeedKmh)} 千米/时，顺水用时 ${formatNumber(br.riverDistanceKm)} ÷ ${formatNumber(br.downstreamSpeedKmh)} = ${formatNumber(br.downstreamTimeH)} 小时。`,
          formula: `顺水：${formatNumber(br.riverDistanceKm)} ÷ (${formatNumber(br.boatStillSpeedKmh)} + ${formatNumber(br.waterSpeedKmh)}) = ${formatNumber(br.downstreamTimeH)} 小时`,
          camera: 'iso_45',
          from: 0.08,
          to: 0.46,
          moveMs: 1300,
          keyMoment: true,
          spotlight: {
            tone: 'ok',
            actors: ['A'],
            walked: true,
            equationLines: [0],
            revealEquationLines: 1,
          },
        },
        {
          title: '返程逆水船速减水速',
          final: true,
          text: `顺水用 ${formatNumber(br.downstreamTimeH)} 小时，逆水用 ${formatNumber(br.upstreamTimeH)} 小时，往返一趟一共需要 ${formatNumber(br.totalTimeH)} 小时！`,
          formula: `逆水 ${formatNumber(br.upstreamTimeH)} 小时，往返共 ${formatNumber(br.downstreamTimeH)} + ${formatNumber(br.upstreamTimeH)} = ${formatNumber(br.totalTimeH)} 小时`,
          camera: 'iso_45',
          from: 0.46,
          to: 1,
          moveMs: 1450,
          keyMoment: true,
          spotlight: {
            tone: 'ok',
            actors: ['A'],
            event: true,
            equationLines: [1, 2],
            revealEquationLines: 3,
          },
        },
      ]);
    }

    return finalizeDrafts(itemId, [
      {
        title: br.tripMode === 'downstream' ? '合成顺水速度' : '合成逆水速度',
        text: sol.equationLines[0],
        formula: sol.equationLines[0],
        camera: 'iso_45',
        from: 0,
        to: 0.42,
        moveMs: 1150,
        keyMoment: true,
        spotlight: {
          tone: 'focus',
          actors: ['A'],
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: '算出航行时间',
        final: true,
        text: `${br.tripMode === 'downstream' ? `顺水速度每小时 ${formatNumber(br.downstreamSpeedKmh)} 千米` : `逆水速度每小时 ${formatNumber(br.upstreamSpeedKmh)} 千米`}，航行 ${formatNumber(br.riverDistanceKm)} 千米共需 ${formatNumber(br.totalTimeH)} 小时！`,
        formula: sol.equationLines[1],
        camera: 'iso_45',
        from: 0.42,
        to: 1,
        moveMs: 1350,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          actors: ['A'],
          event: true,
          equationLines: [1],
          revealEquationLines: 2,
        },
      },
    ]);
  }

  // 3) circular_track
  if (sol.mode === 'circular_track' && sol.circularTrackDetail) {
    const ct = sol.circularTrackDetail;
    return finalizeDrafts(itemId, [
      {
        title: '同一起跑线准备出发',
        text: `看 3D 塑胶环形跑道，一圈周长 ${formatNumber(ct.lapLengthM)} 米。${ct.actorAName}每分钟跑 ${formatNumber(ct.speedAMPerMin)} 米，${ct.actorBName}每分钟跑 ${formatNumber(ct.speedBMPerMin)} 米，两人站在同一起跑线${ct.variant === 'opposite_meet' ? '背向出发' : '同向出发'}。`,
        formula: `跑道周长 = ${formatNumber(ct.lapLengthM)} 米`,
        camera: 'iso_45',
        from: 0,
        to: 0.1,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          actors: ['A', 'B'],
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title:
          ct.variant === 'opposite_meet'
            ? `背向合跑整整 ${ct.targetCount} 圈`
            : `同向快者多跑整整 ${ct.targetCount} 圈`,
        text:
          ct.variant === 'opposite_meet'
            ? `俯视看两人的彩色轨迹弧：当他们迎面碰头时，两段轨迹刚好拼满整整 ${ct.targetCount} 圈（${formatNumber(ct.targetGapOrSumM)} 米）！每分钟合跑 ${formatNumber(ct.speedAMPerMin)} + ${formatNumber(ct.speedBMPerMin)} = ${formatNumber(ct.relativeSpeedMPerMin)} 米。`
            : `俯视看两人的奔跑圈数：${ct.actorAName}比${ct.actorBName}跑得快，要想从背后再次追上${ct.actorBName}，必须比${ct.actorBName}多跑整整 ${ct.targetCount} 圈（${formatNumber(ct.targetGapOrSumM)} 米）！每分钟追近 ${formatNumber(ct.speedAMPerMin)} - ${formatNumber(ct.speedBMPerMin)} = ${formatNumber(ct.relativeSpeedMPerMin)} 米。`,
        formula: sol.equationLines[1],
        camera: 'top_ortho',
        from: 0.1,
        to: 0.76,
        moveMs: 1350,
        keyMoment: true,
        spotlight: {
          tone: 'focus',
          actors: ['A', 'B'],
          walked: true,
          equationLines: [0, 1],
          revealEquationLines: 2,
        },
      },
      {
        title: ct.variant === 'opposite_meet' ? '环形相遇结论' : '环形追及结论',
        final: true,
        text:
          ct.variant === 'opposite_meet'
            ? `背向合跑 ${formatNumber(ct.targetGapOrSumM)} 米除以速度和 ${formatNumber(ct.relativeSpeedMPerMin)}，出发 ${formatNumber(ct.eventTimeMin)} 分钟准时相遇！`
            : `同向多跑 ${formatNumber(ct.targetGapOrSumM)} 米除以速度差 ${formatNumber(ct.relativeSpeedMPerMin)}，出发 ${formatNumber(ct.eventTimeMin)} 分钟成功追上！`,
        formula: `${formatNumber(ct.targetGapOrSumM)} ÷ ${formatNumber(ct.relativeSpeedMPerMin)} = ${formatNumber(ct.eventTimeMin)} 分`,
        camera: 'iso_45',
        from: 0.76,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          actors: ['A', 'B'],
          event: true,
          equationLines: [2],
          revealEquationLines: 3,
        },
      },
    ]);
  }

  // 4) staggered_turnback
  const st = sol.staggeredDetail!;
  if (st.variant === 'turnback_meet') {
    const reachEndProg = clamp(
      st.totalDistanceM / (st.speedAMPerMin * st.totalElapsedMin),
      0.3,
      0.75
    );
    const preMeetProg = Math.max(reachEndProg + 0.08, 0.86);
    return finalizeDrafts(itemId, [
      {
        title: '同地出发快慢分出差距',
        text: `全程 ${formatNumber(st.totalDistanceM)} 米，${st.actorAName}和${st.actorBName}同时从左端出发，${st.actorAName}速度较快率先冲到右端终点！`,
        formula: `全程 = ${formatNumber(st.totalDistanceM)} 米`,
        camera: 'iso_45',
        from: 0,
        to: reachEndProg,
        moveMs: 1200,
        spotlight: {
          tone: 'focus',
          actors: ['A', 'B'],
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: '折返迎面合走 2 个全程',
        text: `看地面双层轨迹尺：${st.actorAName}到终点后调头折返与${st.actorBName}迎面靠近，两人走过的路程拼起来刚好是整整两个全程，共 ${formatNumber(st.totalDistanceM)} × 2 = ${formatNumber(st.totalDistanceM * 2)} 米！`,
        formula: `${formatNumber(st.totalDistanceM)} × 2 = ${formatNumber(st.totalDistanceM * 2)} 米`,
        camera: 'top_ortho',
        from: reachEndProg,
        to: preMeetProg,
        moveMs: 1250,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          walked: true,
          event: true,
          equationLines: [1, 2],
          revealEquationLines: 3,
        },
      },
      {
        title: '算出折返相遇时间与位置',
        final: true,
        text: `两人合走两个全程共 ${formatNumber(st.totalDistanceM * 2)} 米，出发 ${formatNumber(st.totalElapsedMin)} 分钟在距起点 ${formatNumber(st.meetPosFromLeftM)} 米处相遇！`,
        formula: sol.equationLines[2],
        camera: 'iso_45',
        from: preMeetProg,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          equationLines: [2, 3],
          revealEquationLines: 4,
        },
      },
    ]);
  }

  return finalizeDrafts(itemId, [
    {
      title: `先标出紫色独走路段`,
      text: `先把不同时走的部分单独切出来：${st.actorAName}先走 ${formatNumber(st.headStartMin)} 分，在左端走出一段紫色独立路程 ${formatNumber(st.speedAMPerMin)} × ${formatNumber(st.headStartMin)} = ${formatNumber(st.soloDistanceAM)} 米！`,
      formula: `${formatNumber(st.speedAMPerMin)} × ${formatNumber(st.headStartMin)} = ${formatNumber(st.soloDistanceAM)} 米`,
      camera: 'iso_45',
      from: 0,
      to: 0.38,
      moveMs: 1200,
      keyMoment: true,
      spotlight: {
        tone: 'focus',
        actors: ['A'],
        walked: true,
        equationLines: [0],
        revealEquationLines: 1,
      },
    },
    {
      title: `剩余 ${formatNumber(st.remainingCoDistanceM)} 米同时合走`,
      text: `扣掉紫色先行段后，中间还剩 ${formatNumber(st.totalDistanceM)} - ${formatNumber(st.soloDistanceAM)} = ${formatNumber(st.remainingCoDistanceM)} 米！现在${st.actorAName}和${st.actorBName}同时相向而行，变成标准的相遇问题！`,
      formula: `剩余合走路程 = ${formatNumber(st.totalDistanceM)} - ${formatNumber(st.soloDistanceAM)} = ${formatNumber(st.remainingCoDistanceM)} 米`,
      camera: 'iso_45',
      from: 0.38,
      to: 0.76,
      moveMs: 1150,
      keyMoment: true,
      spotlight: {
        tone: 'focus',
        actors: ['A', 'B'],
        gap: true,
        equationLines: [1],
        revealEquationLines: 2,
      },
    },
    {
      title: '求出合走时间与总用时',
      final: true,
      text: `扣掉先行路程后合走 ${formatNumber(st.coWalkTimeMin)} 分钟，总历时 ${formatNumber(st.totalElapsedMin)} 分钟准时相遇！`,
      formula: `${formatNumber(st.remainingCoDistanceM)} ÷ (${formatNumber(st.speedAMPerMin)} + ${formatNumber(st.speedBMPerMin)}) = ${formatNumber(st.coWalkTimeMin)} 分`,
      camera: 'iso_45',
      from: 0.76,
      to: 1,
      moveMs: 1200,
      keyMoment: true,
      spotlight: {
        tone: 'ok',
        actors: ['A', 'B'],
        event: true,
        equationLines: [2, 3],
        revealEquationLines: 4,
      },
    },
  ]);
}

export function buildMotionExtendedScriptObject(
  params: MotionExtendedParams,
  givenSolution?: MotionExtendedSolution,
  itemId = 'motion_extended'
): SolutionScript {
  const sol = givenSolution ?? solveMotionExtended(params);
  const steps = buildMotionExtendedScript(params, sol, itemId);
  return {
    key: `${itemId}|${sol.mode}|${sol.summaryText}`,
    steps,
    answerText: steps.length > 0 ? steps[steps.length - 1].text : sol.fullAnswerText,
  };
}
