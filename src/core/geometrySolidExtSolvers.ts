import {
  CameraPreset,
  SolutionScript,
  SolutionSpotlight,
  SolutionStep,
} from './schema';
import { formatNumber } from './numberAlgebraSolvers';

/* ============================================================================
 * Shared Helpers & Step Script Builder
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

/* ============================================================================
 * ENGINE 10: PLANE_MORPHER_3D (三～六年级平面图形割补旋转拼合与角度推导 3D 实验台)
 * ============================================================================ */

export type PlaneMorpherMode =
  | 'parallelogram_cut'
  | 'triangle_trapezoid_double'
  | 'circle_sectors_rect'
  | 'angle_sum_180';

export type DoubleShapeKind = 'triangle' | 'trapezoid';

export interface PlaneMorpherParams {
  mode: PlaneMorpherMode;

  // 1) parallelogram_cut (平行四边形沿高剪拼长方形推导 S = ah)
  baseCm?: number;
  heightCm?: number;
  slantOffsetCm?: number;

  // 2) triangle_trapezoid_double (三角形/梯形倍拼旋转 180° 成平行四边形)
  doubleShape?: DoubleShapeKind;
  topBaseCm?: number;
  bottomBaseCm?: number;

  // 3) circle_sectors_rect (16 等份扇形展开咬合近似长方形推导 S = πr² & 圆环 S = π(R²-r²))
  radiusCm?: number;
  innerRadiusCm?: number;
  isAnnulus?: boolean;
  sectorCount?: number;
  piApprox?: number;

  // 4) angle_sum_180 (三角形三个彩色顶角撕下汇聚拼成 180° 平角)
  angleADeg?: number;
  angleBDeg?: number;

  unitLabel?: string;
}

export interface ParallelogramCutDetail {
  baseCm: number;
  heightCm: number;
  slantOffsetCm: number;
  slantSideCm: number;
  areaSqCm: number;
  parallelogramPerimeterCm: number;
  rectPerimeterCm: number;
}

export interface TriangleTrapezoidDoubleDetail {
  doubleShape: DoubleShapeKind;
  topBaseCm: number;
  bottomBaseCm: number;
  heightCm: number;
  combinedBaseCm: number;
  combinedParallelogramAreaSqCm: number;
  singleAreaSqCm: number;
}

export interface CircleSectorsRectDetail {
  isAnnulus: boolean;
  radiusCm: number;
  innerRadiusCm: number;
  sectorCount: number;
  piApprox: number;
  circumferenceCm: number;
  halfCircumferenceCm: number;
  outerAreaSqCm: number;
  innerAreaSqCm: number;
  areaSqCm: number;
}

export interface AngleSum180Detail {
  angleADeg: number;
  angleBDeg: number;
  angleCDeg: number;
  sumDeg: number;
  triangleTypeLabel: string;
}

export interface PlaneMorpherSolution {
  mode: PlaneMorpherMode;
  isValid: boolean;
  unitLabel: string;
  parallelogramDetail?: ParallelogramCutDetail;
  doubleDetail?: TriangleTrapezoidDoubleDetail;
  circleDetail?: CircleSectorsRectDetail;
  angleSumDetail?: AngleSum180Detail;
  equationLines: string[];
  summaryText: string;
  fullAnswerText: string;
}

export interface PlaneMorpherSample {
  progress: number;
  phaseLabel: string;

  // 1) parallelogram_cut kinematics
  altitudeLineRatio: number;
  cutLiftRatio: number;
  translateJoinRatio: number;

  // 2) triangle_trapezoid_double kinematics
  cloneSpawnRatio: number;
  rotate180Rad: number;
  dockParallelogramRatio: number;
  halveHighlightRatio: number;

  // 3) circle_sectors_rect kinematics
  sliceSectorsRatio: number;
  unrollArcRatio: number;
  interlockTeethRatio: number;

  // 4) angle_sum_180 kinematics
  cornerMarkRatio: number;
  detachLiftRatio: number;
  convergeVertexRatio: number;

  formulaLocked: boolean;
}

export const DEFAULT_PLANE_MORPHER_PRESETS: Record<string, PlaneMorpherParams> = {
  parallelogram_classic: {
    mode: 'parallelogram_cut',
    baseCm: 8,
    heightCm: 5,
    slantOffsetCm: 3,
    unitLabel: '厘米',
  },
  triangle_double: {
    mode: 'triangle_trapezoid_double',
    doubleShape: 'triangle',
    baseCm: 8,
    heightCm: 5,
    unitLabel: '厘米',
  },
  trapezoid_double: {
    mode: 'triangle_trapezoid_double',
    doubleShape: 'trapezoid',
    topBaseCm: 4,
    bottomBaseCm: 8,
    heightCm: 5,
    unitLabel: '厘米',
  },
  circle_16_sectors: {
    mode: 'circle_sectors_rect',
    radiusCm: 6,
    isAnnulus: false,
    sectorCount: 16,
    piApprox: 3.14,
    unitLabel: '厘米',
  },
  circle_annulus: {
    mode: 'circle_sectors_rect',
    radiusCm: 6,
    innerRadiusCm: 4,
    isAnnulus: true,
    sectorCount: 16,
    piApprox: 3.14,
    unitLabel: '厘米',
  },
  triangle_angle_180: {
    mode: 'angle_sum_180',
    angleADeg: 65,
    angleBDeg: 45,
  },
};

/**
 * Deterministic solver for Engine 10: PLANE_MORPHER_3D.
 */
export function solvePlaneMorpher(params: PlaneMorpherParams): PlaneMorpherSolution {
  const unitLabel = params.unitLabel ?? '厘米';
  const sqUnitLabel = `平方${unitLabel}`;

  // =========================================================================
  // 1) parallelogram_cut: S = a * h
  // =========================================================================
  if (params.mode === 'parallelogram_cut') {
    const baseCm = clamp(Number(params.baseCm ?? 8), 3, 20);
    const heightCm = clamp(Number(params.heightCm ?? 5), 2, 16);
    const slantOffsetCm = clamp(
      Number(params.slantOffsetCm ?? 3),
      1,
      Math.max(1, baseCm - 1)
    );
    const slantSideCm = Math.hypot(slantOffsetCm, heightCm);
    const areaSqCm = baseCm * heightCm;
    const parallelogramPerimeterCm = 2 * (baseCm + slantSideCm);
    const rectPerimeterCm = 2 * (baseCm + heightCm);

    const eqLines = [
      `沿高剪开平移：平行四边形拼成等底等高的长方形（面积不变）`,
      `长方形的长 = 原底 a = ${formatNumber(baseCm)} ${unitLabel}，宽 = 原高 h = ${formatNumber(heightCm)} ${unitLabel}`,
      `面积 S = 底 × 高 = ${formatNumber(baseCm)} × ${formatNumber(heightCm)} = ${formatNumber(areaSqCm)} ${sqUnitLabel}`,
    ];

    const fullAnswerText = `用割补法把平行四边形沿高剪下一个直角三角形，向右平移拼到另一侧，正好拼成一个长 ${formatNumber(baseCm)} ${unitLabel}、宽 ${formatNumber(heightCm)} ${unitLabel} 的长方形；拼合前后面积不变，所以平行四边形面积等于底乘高，即 ${formatNumber(baseCm)} × ${formatNumber(heightCm)} = ${formatNumber(areaSqCm)} ${sqUnitLabel}。`;

    return {
      mode: 'parallelogram_cut',
      isValid: true,
      unitLabel,
      parallelogramDetail: {
        baseCm,
        heightCm,
        slantOffsetCm,
        slantSideCm,
        areaSqCm,
        parallelogramPerimeterCm,
        rectPerimeterCm,
      },
      equationLines: eqLines,
      summaryText: `S = ${formatNumber(baseCm)} × ${formatNumber(heightCm)} = ${formatNumber(areaSqCm)} ${sqUnitLabel}`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // 2) triangle_trapezoid_double: S = ah ÷ 2 or S = (a+b)h ÷ 2
  // =========================================================================
  if (params.mode === 'triangle_trapezoid_double') {
    const doubleShape: DoubleShapeKind = params.doubleShape ?? 'trapezoid';
    const heightCm = clamp(Number(params.heightCm ?? 5), 2, 16);

    if (doubleShape === 'triangle') {
      const bottomBaseCm = clamp(Number(params.baseCm ?? params.bottomBaseCm ?? 8), 2, 20);
      const combinedParallelogramAreaSqCm = bottomBaseCm * heightCm;
      const singleAreaSqCm = combinedParallelogramAreaSqCm / 2;

      const eqLines = [
        `倍拼转化：2 个完全相同的三角形旋转 180 度拼成 1 个等底等高的平行四边形`,
        `平行四边形面积 = 底 × 高 = ${formatNumber(bottomBaseCm)} × ${formatNumber(heightCm)} = ${formatNumber(combinedParallelogramAreaSqCm)} ${sqUnitLabel}`,
        `三角形面积 = 平行四边形面积 ÷ 2 = ${formatNumber(combinedParallelogramAreaSqCm)} ÷ 2 = ${formatNumber(singleAreaSqCm)} ${sqUnitLabel}`,
      ];

      const fullAnswerText = `拿两个完全相同的三角形，把其中一个旋转 180 度后拼在另一个旁边，正好拼成一个底是 ${formatNumber(bottomBaseCm)} ${unitLabel}、高是 ${formatNumber(heightCm)} ${unitLabel} 的平行四边形；平行四边形面积是 ${formatNumber(bottomBaseCm)} × ${formatNumber(heightCm)} = ${formatNumber(combinedParallelogramAreaSqCm)} ${sqUnitLabel}，所以一个三角形的面积要除以 2，等于 ${formatNumber(singleAreaSqCm)} ${sqUnitLabel}。`;

      return {
        mode: 'triangle_trapezoid_double',
        isValid: true,
        unitLabel,
        doubleDetail: {
          doubleShape: 'triangle',
          topBaseCm: 0,
          bottomBaseCm,
          heightCm,
          combinedBaseCm: bottomBaseCm,
          combinedParallelogramAreaSqCm,
          singleAreaSqCm,
        },
        equationLines: eqLines,
        summaryText: `三角形 S = ${formatNumber(bottomBaseCm)} × ${formatNumber(heightCm)} ÷ 2 = ${formatNumber(singleAreaSqCm)} ${sqUnitLabel}`,
        fullAnswerText,
      };
    }

    const topBaseCm = clamp(Number(params.topBaseCm ?? 4), 1, 16);
    const rawBottom = clamp(Number(params.bottomBaseCm ?? params.baseCm ?? 8), 2, 20);
    const bottomBaseCm = rawBottom === topBaseCm ? rawBottom + 2 : rawBottom;
    const combinedBaseCm = topBaseCm + bottomBaseCm;
    const combinedParallelogramAreaSqCm = combinedBaseCm * heightCm;
    const singleAreaSqCm = combinedParallelogramAreaSqCm / 2;

    const eqLines = [
      `倍拼转化：2 个完全相同的梯形旋转 180 度拼成 1 个大平行四边形`,
      `平行四边形的底 = 上底 + 下底 = ${formatNumber(topBaseCm)} + ${formatNumber(bottomBaseCm)} = ${formatNumber(combinedBaseCm)} ${unitLabel}`,
      `梯形面积 = (${formatNumber(topBaseCm)} + ${formatNumber(bottomBaseCm)}) × ${formatNumber(heightCm)} ÷ 2 = ${formatNumber(singleAreaSqCm)} ${sqUnitLabel}`,
    ];

    const fullAnswerText = `把两个完全相同的梯形中一个旋转 180 度倒过来拼合，正好拼成一个大平行四边形；它的底等于梯形的上底加下底，即 ${formatNumber(topBaseCm)} + ${formatNumber(bottomBaseCm)} = ${formatNumber(combinedBaseCm)} ${unitLabel}，高仍是 ${formatNumber(heightCm)} ${unitLabel}；算出大平行四边形面积 ${formatNumber(combinedParallelogramAreaSqCm)} ${sqUnitLabel} 后再除以 2，得出一个梯形的面积是 ${formatNumber(singleAreaSqCm)} ${sqUnitLabel}。`;

    return {
      mode: 'triangle_trapezoid_double',
      isValid: true,
      unitLabel,
      doubleDetail: {
        doubleShape: 'trapezoid',
        topBaseCm,
        bottomBaseCm,
        heightCm,
        combinedBaseCm,
        combinedParallelogramAreaSqCm,
        singleAreaSqCm,
      },
      equationLines: eqLines,
      summaryText: `梯形 S = (${formatNumber(topBaseCm)} + ${formatNumber(bottomBaseCm)}) × ${formatNumber(heightCm)} ÷ 2 = ${formatNumber(singleAreaSqCm)} ${sqUnitLabel}`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // 3) circle_sectors_rect: S = πr² and Annulus S = π(R² - r²)
  // =========================================================================
  if (params.mode === 'circle_sectors_rect') {
    const piApprox = Number(params.piApprox ?? 3.14);
    const radiusCm = clamp(Number(params.radiusCm ?? 6), 2, 16);
    const isAnnulus = Boolean(params.isAnnulus);
    const innerRadiusCm = isAnnulus
      ? clamp(Number(params.innerRadiusCm ?? Math.max(1, radiusCm - 2)), 1, radiusCm - 0.5)
      : 0;
    const rawSectors = clampInt(params.sectorCount ?? 16, 8, 32);
    const sectorCount = rawSectors % 2 === 0 ? rawSectors : rawSectors + 1;

    const circumferenceCm = 2 * piApprox * radiusCm;
    const halfCircumferenceCm = piApprox * radiusCm;
    const outerAreaSqCm = piApprox * radiusCm * radiusCm;
    const innerAreaSqCm = isAnnulus ? piApprox * innerRadiusCm * innerRadiusCm : 0;
    const areaSqCm = outerAreaSqCm - innerAreaSqCm;

    if (isAnnulus) {
      const rDiffSq = radiusCm * radiusCm - innerRadiusCm * innerRadiusCm;
      const eqLines = [
        `外圆半径 R = ${formatNumber(radiusCm)} ${unitLabel}，内圆半径 r = ${formatNumber(innerRadiusCm)} ${unitLabel}`,
        `扇形牙块展开对比：圆环面积 = 外圆面积 - 内圆面积`,
        `S = 3.14 × (${formatNumber(radiusCm * radiusCm)} - ${formatNumber(innerRadiusCm * innerRadiusCm)}) = 3.14 × ${formatNumber(rDiffSq)} = ${formatNumber(areaSqCm)} ${sqUnitLabel}`,
      ];

      const fullAnswerText = `求圆环面积时，外圆半径是 ${formatNumber(radiusCm)} ${unitLabel}，内圆空心半径是 ${formatNumber(innerRadiusCm)} ${unitLabel}；用外圆面积减去内圆面积，先算半径平方差 ${formatNumber(radiusCm * radiusCm)} - ${formatNumber(innerRadiusCm * innerRadiusCm)} = ${formatNumber(rDiffSq)}，再乘圆周率 ${formatNumber(piApprox)}，得到圆环面积是 ${formatNumber(areaSqCm)} ${sqUnitLabel}。`;

      return {
        mode: 'circle_sectors_rect',
        isValid: true,
        unitLabel,
        circleDetail: {
          isAnnulus: true,
          radiusCm,
          innerRadiusCm,
          sectorCount,
          piApprox,
          circumferenceCm,
          halfCircumferenceCm,
          outerAreaSqCm,
          innerAreaSqCm,
          areaSqCm,
        },
        equationLines: eqLines,
        summaryText: `圆环 S = ${formatNumber(piApprox)} × (${formatNumber(radiusCm)}² - ${formatNumber(innerRadiusCm)}²) = ${formatNumber(areaSqCm)} ${sqUnitLabel}`,
        fullAnswerText,
      };
    }

    const eqLines = [
      `化曲为直：把圆切成 ${sectorCount} 等份红蓝扇形牙块，展开交错咬合成近似长方形`,
      `近似长方形的长 = 圆周长的一半 = ${formatNumber(piApprox)} × ${formatNumber(radiusCm)} = ${formatNumber(halfCircumferenceCm)} ${unitLabel}，宽 = 半径 ${formatNumber(radiusCm)} ${unitLabel}`,
      `圆面积 S = 长 × 宽 = ${formatNumber(halfCircumferenceCm)} × ${formatNumber(radiusCm)} = ${formatNumber(areaSqCm)} ${sqUnitLabel}`,
    ];

    const fullAnswerText = `把半径 ${formatNumber(radiusCm)} ${unitLabel} 的圆盘平均切成 ${sectorCount} 等份红蓝扇形牙块，上下展开交错咬合后拼成一个近似长方形；长方形的长正好是圆周长的一半 ${formatNumber(halfCircumferenceCm)} ${unitLabel}，宽正好是半径 ${formatNumber(radiusCm)} ${unitLabel}，因此圆的面积等于 ${formatNumber(piApprox)} × ${formatNumber(radiusCm)} × ${formatNumber(radiusCm)} = ${formatNumber(areaSqCm)} ${sqUnitLabel}。`;

    return {
      mode: 'circle_sectors_rect',
      isValid: true,
      unitLabel,
      circleDetail: {
        isAnnulus: false,
        radiusCm,
        innerRadiusCm: 0,
        sectorCount,
        piApprox,
        circumferenceCm,
        halfCircumferenceCm,
        outerAreaSqCm,
        innerAreaSqCm: 0,
        areaSqCm,
      },
      equationLines: eqLines,
      summaryText: `圆面积 S = ${formatNumber(piApprox)} × ${formatNumber(radiusCm)}² = ${formatNumber(areaSqCm)} ${sqUnitLabel}`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // 4) angle_sum_180: 三角形内角和 = 180°
  // =========================================================================
  const angleADeg = clampInt(params.angleADeg ?? 65, 20, 125);
  const maxB = Math.min(130, 160 - angleADeg);
  const angleBDeg = clampInt(params.angleBDeg ?? 45, 20, maxB);
  const angleCDeg = 180 - angleADeg - angleBDeg;
  const maxAngle = Math.max(angleADeg, angleBDeg, angleCDeg);
  const triangleTypeLabel =
    maxAngle === 90 ? '直角三角形' : maxAngle > 90 ? '钝角三角形' : '锐角三角形';

  const eqLines = [
    `标出三个内角：角A = ${angleADeg} 度，角B = ${angleBDeg} 度，角C = ${angleCDeg} 度（${triangleTypeLabel}）`,
    `撕角拼合实验：把三个彩色顶角撕下平移到同一个顶点，刚好严丝合缝拼成一条直线！`,
    `平角等于 180 度：${angleADeg} + ${angleBDeg} + ${angleCDeg} = 180 度`,
  ];

  const fullAnswerText = `无论是什么形状的三角形，把它的三个内角 ${angleADeg} 度、${angleBDeg} 度和 ${angleCDeg} 度撕下来，让三个顶点汇聚到同一点并紧挨在一起，都会拼成一条笔直的 180 度平角直线；如果已知其中两个角是 ${angleADeg} 度和 ${angleBDeg} 度，第三个角就是 180 - ${angleADeg} - ${angleBDeg} = ${angleCDeg} 度。`;

  return {
    mode: 'angle_sum_180',
    isValid: angleCDeg > 0,
    unitLabel,
    angleSumDetail: {
      angleADeg,
      angleBDeg,
      angleCDeg,
      sumDeg: 180,
      triangleTypeLabel,
    },
    equationLines: eqLines,
    summaryText: `${angleADeg}° + ${angleBDeg}° + ${angleCDeg}° = 180°（平角直线）`,
    fullAnswerText,
  };
}

/**
 * Continuous [0, 1] kinematic sampler for Engine 10: PLANE_MORPHER_3D.
 */
export function samplePlaneMorpher(
  params: PlaneMorpherParams,
  solution: PlaneMorpherSolution,
  rawProgress: number
): PlaneMorpherSample {
  const p = clamp(rawProgress, 0, 1);
  void params;

  const base: PlaneMorpherSample = {
    progress: p,
    phaseLabel: '',
    altitudeLineRatio: 0,
    cutLiftRatio: 0,
    translateJoinRatio: 0,
    cloneSpawnRatio: 0,
    rotate180Rad: 0,
    dockParallelogramRatio: 0,
    halveHighlightRatio: 0,
    sliceSectorsRatio: 0,
    unrollArcRatio: 0,
    interlockTeethRatio: 0,
    cornerMarkRatio: 0,
    detachLiftRatio: 0,
    convergeVertexRatio: 0,
    formulaLocked: p >= 0.9,
  };

  if (solution.mode === 'parallelogram_cut' && solution.parallelogramDetail) {
    const pd = solution.parallelogramDetail;
    const altitudeLineRatio = smoothWindow(p, 0.04, 0.28);
    const cutLiftRatio = smoothWindow(p, 0.3, 0.52);
    const translateJoinRatio = smoothWindow(p, 0.54, 0.9);

    let phaseLabel = `原平行四边形：底 ${formatNumber(pd.baseCm)}，高 ${formatNumber(pd.heightCm)}`;
    if (p >= 0.9) {
      phaseLabel = `拼成等底等高长方形：S = ${formatNumber(pd.baseCm)} × ${formatNumber(pd.heightCm)} = ${formatNumber(pd.areaSqCm)}`;
    } else if (p >= 0.54) {
      phaseLabel = `向右平移直角三角形，补齐右侧缺口…`;
    } else if (p >= 0.3) {
      phaseLabel = `沿高剪下左侧直角三角形`;
    } else if (p >= 0.05) {
      phaseLabel = `从顶点向底边作垂线标出高 h = ${formatNumber(pd.heightCm)}`;
    }

    return {
      ...base,
      phaseLabel,
      altitudeLineRatio,
      cutLiftRatio,
      translateJoinRatio,
    };
  }

  if (solution.mode === 'triangle_trapezoid_double' && solution.doubleDetail) {
    const dd = solution.doubleDetail;
    const shapeName = dd.doubleShape === 'triangle' ? '三角形' : '梯形';
    const cloneSpawnRatio = smoothWindow(p, 0.05, 0.28);
    const rotate180Rad = smoothWindow(p, 0.3, 0.62) * Math.PI;
    const dockParallelogramRatio = smoothWindow(p, 0.62, 0.86);
    const halveHighlightRatio = smoothWindow(p, 0.86, 0.98);

    let phaseLabel = `观察原${shapeName}：高 h = ${formatNumber(dd.heightCm)}`;
    if (p >= 0.88) {
      phaseLabel = `只占平行四边形一半：÷ 2 得 S = ${formatNumber(dd.singleAreaSqCm)}`;
    } else if (p >= 0.62) {
      phaseLabel = `严丝合缝拼成底为 ${formatNumber(dd.combinedBaseCm)} 的平行四边形！`;
    } else if (p >= 0.3) {
      phaseLabel = `将复制的${shapeName}旋转 180°…`;
    } else if (p >= 0.06) {
      phaseLabel = `复制 1 个完全相同的 3D ${shapeName}厚板`;
    }

    return {
      ...base,
      phaseLabel,
      cloneSpawnRatio,
      rotate180Rad,
      dockParallelogramRatio,
      halveHighlightRatio,
    };
  }

  if (solution.mode === 'circle_sectors_rect' && solution.circleDetail) {
    const cd = solution.circleDetail;
    const sliceSectorsRatio = smoothWindow(p, 0.04, 0.28);
    const unrollArcRatio = smoothWindow(p, 0.3, 0.64);
    const interlockTeethRatio = smoothWindow(p, 0.66, 0.92);

    let phaseLabel = cd.isAnnulus
      ? `圆环：外半径 R = ${formatNumber(cd.radiusCm)}，内半径 r = ${formatNumber(cd.innerRadiusCm)}`
      : `圆盘半径 r = ${formatNumber(cd.radiusCm)}，准备 ${cd.sectorCount} 等分`;
    if (p >= 0.9) {
      phaseLabel = cd.isAnnulus
        ? `圆环面积 S = π(R² - r²) = ${formatNumber(cd.areaSqCm)}`
        : `长 = πr = ${formatNumber(cd.halfCircumferenceCm)}，宽 = r = ${formatNumber(cd.radiusCm)}，S = πr² = ${formatNumber(cd.areaSqCm)}`;
    } else if (p >= 0.66) {
      phaseLabel = `红蓝扇形牙块上下交错咬合，拼成近似长方形！`;
    } else if (p >= 0.3) {
      phaseLabel = `上下两个半圆弧展开拉直成两排梳齿…`;
    } else if (p >= 0.05) {
      phaseLabel = `把圆盘平均切成 ${cd.sectorCount} 份红蓝相间扇形`;
    }

    return {
      ...base,
      phaseLabel,
      sliceSectorsRatio,
      unrollArcRatio,
      interlockTeethRatio,
    };
  }

  const ad = solution.angleSumDetail!;
  const cornerMarkRatio = smoothWindow(p, 0.04, 0.28);
  const detachLiftRatio = smoothWindow(p, 0.3, 0.54);
  const convergeVertexRatio = smoothWindow(p, 0.56, 0.92);

  let phaseLabel = `${ad.triangleTypeLabel}：∠A=${ad.angleADeg}°, ∠B=${ad.angleBDeg}°, ∠C=${ad.angleCDeg}°`;
  if (p >= 0.9) {
    phaseLabel = `三角顶点汇聚拼成平角直线：${ad.angleADeg}° + ${ad.angleBDeg}° + ${ad.angleCDeg}° = 180°！`;
  } else if (p >= 0.56) {
    phaseLabel = `三个彩色角平移旋转汇聚到同一直线顶点…`;
  } else if (p >= 0.3) {
    phaseLabel = `将三个彩色顶角沿虚线撕下提起`;
  } else if (p >= 0.05) {
    phaseLabel = `给三角形三个内角涂上红、黄、绿三种颜色`;
  }

  return {
    ...base,
    phaseLabel,
    cornerMarkRatio,
    detachLiftRatio,
    convergeVertexRatio,
  };
}

/**
 * Step-by-step SolutionStep[] generator for Engine 10: PLANE_MORPHER_3D.
 */
export function buildPlaneMorpherScript(
  params: PlaneMorpherParams,
  givenSolution?: PlaneMorpherSolution,
  itemId = 'plane_morpher'
): SolutionStep[] {
  const sol = givenSolution ?? solvePlaneMorpher(params);
  const sqUnit = `平方${sol.unitLabel}`;

  if (sol.mode === 'parallelogram_cut' && sol.parallelogramDetail) {
    const pd = sol.parallelogramDetail;
    return finalizeDrafts(itemId, [
      {
        title: '画出底边上的垂线高',
        text: `观察 3D 平行四边形厚板：底边长 ${formatNumber(pd.baseCm)} ${sol.unitLabel}，从左上顶点向底边作一条垂直虚线，标出高是 ${formatNumber(pd.heightCm)} ${sol.unitLabel}。`,
        formula: `底 a = ${formatNumber(pd.baseCm)}，高 h = ${formatNumber(pd.heightCm)}`,
        camera: 'iso_45',
        from: 0,
        to: 0.3,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: '沿高剪下平移拼成长方形',
        text: `沿着垂线高把左边的直角三角形剪下来，提起并向右平移到右边斜边处，斜边对斜边严丝合缝拼成了一个长方形！`,
        formula: `长 = 底 = ${formatNumber(pd.baseCm)} ｜ 宽 = 高 = ${formatNumber(pd.heightCm)}`,
        camera: 'top_ortho',
        from: 0.3,
        to: 0.84,
        moveMs: 1350,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          walked: true,
          equationLines: [0, 1],
          revealEquationLines: 2,
        },
      },
      {
        title: '等底等高推导面积公式',
        final: true,
        text: `剪拼成长方形后底和高不变，底 ${formatNumber(pd.baseCm)} 乘高 ${formatNumber(pd.heightCm)}，面积是 ${formatNumber(pd.areaSqCm)} ${sqUnit}！`,
        formula: `S = a × h = ${formatNumber(pd.baseCm)} × ${formatNumber(pd.heightCm)} = ${formatNumber(pd.areaSqCm)} ${sqUnit}`,
        camera: 'iso_45',
        from: 0.84,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          equationLines: [2],
          revealEquationLines: 3,
        },
      },
    ]);
  }

  if (sol.mode === 'triangle_trapezoid_double' && sol.doubleDetail) {
    const dd = sol.doubleDetail;
    const shapeName = dd.doubleShape === 'triangle' ? '三角形' : '梯形';
    return finalizeDrafts(itemId, [
      {
        title: `复制完全相同的${shapeName}`,
        text: `先看原来的蓝色${shapeName}，高是 ${formatNumber(dd.heightCm)} ${sol.unitLabel}。我们复制出一个大小形状完全相同的橙色${shapeName}准备拼合！`,
        formula:
          dd.doubleShape === 'triangle'
            ? `底 = ${formatNumber(dd.bottomBaseCm)}，高 = ${formatNumber(dd.heightCm)}`
            : `上底 = ${formatNumber(dd.topBaseCm)}，下底 = ${formatNumber(dd.bottomBaseCm)}，高 = ${formatNumber(dd.heightCm)}`,
        camera: 'iso_45',
        from: 0,
        to: 0.28,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: '旋转 180 度拼成平行四边形',
        text: `把橙色${shapeName}在空中旋转 180 度倒过来，靠紧蓝色${shapeName}的斜边，刚好拼成一个底为 ${formatNumber(dd.combinedBaseCm)} ${sol.unitLabel}、高为 ${formatNumber(dd.heightCm)} ${sol.unitLabel} 的平行四边形！`,
        formula: `拼成平行四边形面积 = ${formatNumber(dd.combinedBaseCm)} × ${formatNumber(dd.heightCm)} = ${formatNumber(dd.combinedParallelogramAreaSqCm)}`,
        camera: 'top_ortho',
        from: 0.28,
        to: 0.82,
        moveMs: 1400,
        keyMoment: true,
        spotlight: {
          tone: 'focus',
          walked: true,
          equationLines: [0, 1],
          revealEquationLines: 2,
        },
      },
      {
        title: '除以 2 得出单块面积',
        final: true,
        text: `两块拼成平行四边形面积是 ${formatNumber(dd.combinedParallelogramAreaSqCm)}，除以 2 得${shapeName}面积是 ${formatNumber(dd.singleAreaSqCm)} ${sqUnit}！`,
        formula: `${formatNumber(dd.combinedParallelogramAreaSqCm)} ÷ 2 = ${formatNumber(dd.singleAreaSqCm)} ${sqUnit}`,
        camera: 'iso_45',
        from: 0.82,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          equationLines: [2],
          revealEquationLines: 3,
        },
      },
    ]);
  }

  if (sol.mode === 'circle_sectors_rect' && sol.circleDetail) {
    const cd = sol.circleDetail;
    const conciseCircleFinal = cd.isAnnulus
      ? `外圆面积减内圆面积，算出圆环面积一共是 ${formatNumber(cd.areaSqCm)} ${sqUnit}！`
      : `长方形面积等于底 πr 乘高 r，也就是 πr²！代入半径 ${formatNumber(cd.radiusCm)} ${sol.unitLabel}，算出圆面积是 ${formatNumber(cd.areaSqCm)} ${sqUnit}！`;

    return finalizeDrafts(itemId, [
      {
        title: `切分成 ${cd.sectorCount} 等份红蓝扇形`,
        text: `看 3D 圆盘：上半圆涂成红色，下半圆涂成蓝色，沿着半径切成 ${cd.sectorCount} 个等大的扇形牙块！`,
        formula: cd.isAnnulus
          ? `R = ${formatNumber(cd.radiusCm)}，r = ${formatNumber(cd.innerRadiusCm)}`
          : `半径 r = ${formatNumber(cd.radiusCm)} ${sol.unitLabel}`,
        camera: 'iso_45',
        from: 0,
        to: 0.28,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: '展开圆弧交错咬合成长方形',
        text: `把上下两排扇形像梳子一样展开拉直，再上下交错咬合在一起，神奇地拼成了一个近似长方形！看闪亮标注：底边长正好是圆周长的一半 ${formatNumber(cd.halfCircumferenceCm)} ${sol.unitLabel}，高正好是半径 ${formatNumber(cd.radiusCm)} ${sol.unitLabel}！`,
        formula: `长 = 圆周长一半 = ${formatNumber(cd.halfCircumferenceCm)} ｜ 宽 = 半径 = ${formatNumber(cd.radiusCm)}`,
        camera: 'top_ortho',
        from: 0.28,
        to: 0.84,
        moveMs: 1500,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          walked: true,
          equationLines: [0, 1],
          revealEquationLines: 2,
        },
      },
      {
        title: cd.isAnnulus ? '得出圆环面积结论' : '长乘宽推导出圆面积公式',
        final: true,
        text: conciseCircleFinal,
        formula: sol.summaryText,
        camera: 'iso_45',
        from: 0.84,
        to: 1,
        moveMs: 1250,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          equationLines: [2],
          revealEquationLines: 3,
        },
      },
    ]);
  }

  const ad = sol.angleSumDetail!;
  return finalizeDrafts(itemId, [
    {
      title: '给三角形三个内角涂色编号',
      text: `看这个 3D ${ad.triangleTypeLabel}：三个顶角分别是 ${ad.angleADeg} 度、${ad.angleBDeg} 度和 ${ad.angleCDeg} 度，用红、黄、绿三种颜色标出来。`,
      formula: `∠A = ${ad.angleADeg}°，∠B = ${ad.angleBDeg}°，∠C = ${ad.angleCDeg}°`,
      camera: 'iso_45',
      from: 0,
      to: 0.28,
      moveMs: 1100,
      spotlight: {
        tone: 'focus',
        equationLines: [0],
        revealEquationLines: 1,
      },
    },
    {
      title: '撕下三个角汇聚到同一直线顶点',
      text: `把红、黄、绿三个顶角撕下来，平移旋转到下方标尺的同一个顶点处紧挨着拼合，正好拼成一条不偏不倚的平角直线！`,
      formula: `三个顶角拼合 = 平角 180°`,
      camera: 'top_ortho',
      from: 0.28,
      to: 0.84,
      moveMs: 1450,
      keyMoment: true,
      spotlight: {
        tone: 'ok',
        walked: true,
        equationLines: [1],
        revealEquationLines: 2,
      },
    },
    {
      title: '验证三角形内角和恒为 180 度',
      final: true,
      text: `三个顶角拼成平角 180 度，算出第 3 个内角是 ${ad.angleCDeg} 度！`,
      formula: `${ad.angleADeg}° + ${ad.angleBDeg}° + ${ad.angleCDeg}° = 180°`,
      camera: 'iso_45',
      from: 0.84,
      to: 1,
      moveMs: 1200,
      keyMoment: true,
      spotlight: {
        tone: 'ok',
        event: true,
        equationLines: [2],
        revealEquationLines: 3,
      },
    },
  ]);
}

export function buildPlaneMorpherScriptObject(
  params: PlaneMorpherParams,
  givenSolution?: PlaneMorpherSolution,
  itemId = 'plane_morpher'
): SolutionScript {
  const sol = givenSolution ?? solvePlaneMorpher(params);
  const steps = buildPlaneMorpherScript(params, sol, itemId);
  return {
    key: `${itemId}|${sol.mode}|${sol.summaryText}`,
    steps,
    answerText: steps.length > 0 ? steps[steps.length - 1].text : sol.fullAnswerText,
  };
}

/* ============================================================================
 * ENGINE 11: VOXEL_CONTAINER_3D (一～六年级观察物体三视图 & 体积排水圆锥倒水 3D 实验台)
 * ============================================================================ */

export type VoxelContainerMode =
  | 'voxel_three_views'
  | 'cuboid_measure'
  | 'water_displacement'
  | 'cone_cylinder_pour';

export type TankShapeKind = 'cuboid' | 'cylinder';

export interface VoxelContainerParams {
  mode: VoxelContainerMode;

  // 1) voxel_three_views (四上 P81 搭建立体大楼 / 五下六上三视图与数隐藏积木)
  heightGrid?: number[][];

  // 2) cuboid_measure (长方体正方体逐层铺单位小正方体推导 V = abh 与表面积)
  lengthCm?: number;
  widthCm?: number;
  heightCm?: number;

  // 3) water_displacement (五下阿基米德排水法测石块体积 V = S底 × (h2 - h1))
  tankShape?: TankShapeKind;
  tankLengthCm?: number;
  tankWidthCm?: number;
  tankRadiusCm?: number;
  tankMaxHeightCm?: number;
  initialWaterHeightCm?: number;
  stoneVolumeCm3?: number;

  // 4) cone_cylinder_pour (六下等底等高圆锥向圆柱连续倒水 3 次推导 V锥 = 1/3 Sh)
  radiusCm?: number;
  piApprox?: number;
}

export interface VoxelThreeViewsDetail {
  heightGrid: number[][];
  rows: number;
  cols: number;
  maxHeight: number;
  totalVoxels: number;
  visibleTopCount: number;
  hiddenUnderneathCount: number;
  layerCounts: number[];
  frontViewCols: number[];
  leftViewRows: number[];
  topViewGrid: boolean[][];
  frontSquareCount: number;
  leftSquareCount: number;
  topSquareCount: number;
}

export interface CuboidMeasureDetail {
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  isCube: boolean;
  perRowCount: number;
  perLayerCount: number;
  volumeCm3: number;
  surfaceAreaCm2: number;
  edgeSumCm: number;
}

export interface WaterDisplacementDetail {
  tankShape: TankShapeKind;
  tankLengthCm: number;
  tankWidthCm: number;
  tankRadiusCm: number;
  tankMaxHeightCm: number;
  baseAreaCm2: number;
  initialWaterHeightCm: number;
  finalWaterHeightCm: number;
  deltaHeightCm: number;
  stoneVolumeCm3: number;
}

export interface ConeCylinderPourDetail {
  radiusCm: number;
  heightCm: number;
  piApprox: number;
  baseAreaCm2: number;
  cylinderVolumeCm3: number;
  coneVolumeCm3: number;
  pourLevelsCm: [number, number, number];
}

export interface VoxelContainerSolution {
  mode: VoxelContainerMode;
  isValid: boolean;
  threeViewsDetail?: VoxelThreeViewsDetail;
  cuboidDetail?: CuboidMeasureDetail;
  displacementDetail?: WaterDisplacementDetail;
  conePourDetail?: ConeCylinderPourDetail;
  equationLines: string[];
  summaryText: string;
  fullAnswerText: string;
}

export interface VoxelContainerSample {
  progress: number;
  phaseLabel: string;

  // 1) voxel_three_views kinematics
  frontProjectRatio: number;
  leftProjectRatio: number;
  topProjectRatio: number;
  layerXraySpread: number;

  // 2) cuboid_measure kinematics
  placedCubesCount: number;
  placedCubesFloat: number;
  surfaceGlowRatio: number;

  // 3) water_displacement kinematics
  stoneDropRatio: number;
  submergedRatio: number;
  currentWaterHeightCm: number;
  highlightDeltaBandRatio: number;

  // 4) cone_cylinder_pour kinematics
  compareEqualDimRatio: number;
  activePourNumber: 0 | 1 | 2 | 3;
  completedPours: 0 | 1 | 2 | 3;
  coneTiltRad: number;
  coneLiquidFillRatio: number;
  pourStreamActive: boolean;
  cylinderFillRatio: number;
}

export const DEFAULT_VOXEL_CONTAINER_PRESETS: Record<string, VoxelContainerParams> = {
  three_views_building: {
    mode: 'voxel_three_views',
    heightGrid: [
      [3, 1, 2],
      [2, 1, 1],
      [1, 0, 1],
    ],
  },
  cuboid_unit_fill: {
    mode: 'cuboid_measure',
    lengthCm: 4,
    widthCm: 3,
    heightCm: 2,
  },
  archimedes_stone: {
    mode: 'water_displacement',
    tankShape: 'cuboid',
    tankLengthCm: 10,
    tankWidthCm: 8,
    tankMaxHeightCm: 12,
    initialWaterHeightCm: 6,
    stoneVolumeCm3: 160,
  },
  cone_pour_three_times: {
    mode: 'cone_cylinder_pour',
    radiusCm: 3,
    heightCm: 9,
    piApprox: 3.14,
  },
};

/**
 * Deterministic solver for Engine 11: VOXEL_CONTAINER_3D.
 */
export function solveVoxelContainer(params: VoxelContainerParams): VoxelContainerSolution {
  // =========================================================================
  // 1) voxel_three_views
  // =========================================================================
  if (params.mode === 'voxel_three_views') {
    const rawGrid =
      params.heightGrid && params.heightGrid.length > 0
        ? params.heightGrid
        : DEFAULT_VOXEL_CONTAINER_PRESETS.three_views_building.heightGrid!;

    const rows = clampInt(rawGrid.length, 1, 5);
    const cols = clampInt(
      Math.max(...rawGrid.map((r) => (Array.isArray(r) ? r.length : 1))),
      1,
      5
    );

    const heightGrid: number[][] = [];
    let maxHeight = 1;
    let totalVoxels = 0;
    let visibleTopCount = 0;

    for (let r = 0; r < rows; r++) {
      const rowArr: number[] = [];
      for (let c = 0; c < cols; c++) {
        const h = clampInt(rawGrid[r]?.[c] ?? 0, 0, 5);
        rowArr.push(h);
        if (h > maxHeight) maxHeight = h;
        totalVoxels += h;
        if (h > 0) visibleTopCount += 1;
      }
      heightGrid.push(rowArr);
    }

    if (totalVoxels === 0) {
      heightGrid[0][0] = 1;
      totalVoxels = 1;
      visibleTopCount = 1;
    }

    const frontViewCols: number[] = [];
    for (let c = 0; c < cols; c++) {
      let colMax = 0;
      for (let r = 0; r < rows; r++) {
        if (heightGrid[r][c] > colMax) colMax = heightGrid[r][c];
      }
      frontViewCols.push(colMax);
    }

    const leftViewRows: number[] = [];
    for (let r = 0; r < rows; r++) {
      let rowMax = 0;
      for (let c = 0; c < cols; c++) {
        if (heightGrid[r][c] > rowMax) rowMax = heightGrid[r][c];
      }
      leftViewRows.push(rowMax);
    }

    const topViewGrid = heightGrid.map((r) => r.map((h) => h > 0));
    const frontSquareCount = frontViewCols.reduce((a, b) => a + b, 0);
    const leftSquareCount = leftViewRows.reduce((a, b) => a + b, 0);
    const topSquareCount = visibleTopCount;
    const hiddenUnderneathCount = totalVoxels - visibleTopCount;

    const layerCounts: number[] = [];
    for (let lv = 1; lv <= maxHeight; lv++) {
      let cnt = 0;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          if (heightGrid[r][c] >= lv) cnt++;
        }
      }
      layerCounts.push(cnt);
    }

    const layerBreakdownText = layerCounts
      .map((cnt, idx) => `第${idx + 1}层 ${cnt} 块`)
      .join(' + ');

    const eqLines = [
      `三视图方格数：正视图 ${frontSquareCount} 格，左视图 ${leftSquareCount} 格，俯视图 ${topSquareCount} 格`,
      `分层透视不漏数：${layerBreakdownText}`,
      `积木总块数 = ${layerCounts.join(' + ')} = ${totalVoxels} 块（其中压在下方隐藏 ${hiddenUnderneathCount} 块）`,
    ];

    const fullAnswerText = `从三个方向观察立体大楼：从正面看有 ${frontSquareCount} 个小正方形，从左面看有 ${leftSquareCount} 个小正方形，从上面俯视有 ${topSquareCount} 个小正方形；再用分层计数法把被遮挡的隐藏积木算清楚，${layerBreakdownText}，合起来一共有 ${totalVoxels} 块小正方体。`;

    return {
      mode: 'voxel_three_views',
      isValid: totalVoxels > 0,
      threeViewsDetail: {
        heightGrid,
        rows,
        cols,
        maxHeight,
        totalVoxels,
        visibleTopCount,
        hiddenUnderneathCount,
        layerCounts,
        frontViewCols,
        leftViewRows,
        topViewGrid,
        frontSquareCount,
        leftSquareCount,
        topSquareCount,
      },
      equationLines: eqLines,
      summaryText: `共 ${totalVoxels} 块积木（正视 ${frontSquareCount} / 左视 ${leftSquareCount} / 俯视 ${topSquareCount}）`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // 2) cuboid_measure
  // =========================================================================
  if (params.mode === 'cuboid_measure') {
    const lengthCm = clampInt(params.lengthCm ?? 4, 1, 6);
    const widthCm = clampInt(params.widthCm ?? 3, 1, 5);
    const heightCm = clampInt(params.heightCm ?? 2, 1, 5);
    const isCube = lengthCm === widthCm && widthCm === heightCm;

    const perRowCount = lengthCm;
    const perLayerCount = lengthCm * widthCm;
    const volumeCm3 = perLayerCount * heightCm;
    const surfaceAreaCm2 = 2 * (lengthCm * widthCm + lengthCm * heightCm + widthCm * heightCm);
    const edgeSumCm = 4 * (lengthCm + widthCm + heightCm);

    const shapeName = isCube ? '正方体' : '长方体';
    const eqLines = [
      `逐层铺 1 立方厘米单位块：每排 ${perRowCount} 块 × ${widthCm} 排 = 每层 ${perLayerCount} 块`,
      `体积 V = 长 × 宽 × 高 = ${lengthCm} × ${widthCm} × ${heightCm} = ${volumeCm3} 立方厘米`,
      `表面积 S = (${lengthCm}×${widthCm} + ${lengthCm}×${heightCm} + ${widthCm}×${heightCm}) × 2 = ${surfaceAreaCm2} 平方厘米（棱长和 ${edgeSumCm} 厘米）`,
    ];

    const fullAnswerText = `用棱长 1 厘米的小正方体铺满这个${shapeName}：先沿长摆 ${lengthCm} 块，再铺 ${widthCm} 排得到底下一层共 ${lengthCm} × ${widthCm} = ${perLayerCount} 块，往上叠 ${heightCm} 层一共是 ${lengthCm} × ${widthCm} × ${heightCm} = ${volumeCm3} 块，所以体积是 ${volumeCm3} 立方厘米；6 个面的表面积是 ${surfaceAreaCm2} 平方厘米，12 条棱总长是 ${edgeSumCm} 厘米。`;

    return {
      mode: 'cuboid_measure',
      isValid: true,
      cuboidDetail: {
        lengthCm,
        widthCm,
        heightCm,
        isCube,
        perRowCount,
        perLayerCount,
        volumeCm3,
        surfaceAreaCm2,
        edgeSumCm,
      },
      equationLines: eqLines,
      summaryText: `体积 V = ${volumeCm3} cm³，表面积 S = ${surfaceAreaCm2} cm²`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // 3) water_displacement (阿基米德排水法测石块体积)
  // =========================================================================
  if (params.mode === 'water_displacement') {
    const tankShape: TankShapeKind = params.tankShape ?? 'cuboid';
    const piApprox = Number(params.piApprox ?? 3.14);
    const tankLengthCm = clamp(Number(params.tankLengthCm ?? 10), 4, 25);
    const tankWidthCm = clamp(Number(params.tankWidthCm ?? 8), 4, 25);
    const tankRadiusCm = clamp(Number(params.tankRadiusCm ?? 5), 2, 12);
    const tankMaxHeightCm = clamp(Number(params.tankMaxHeightCm ?? 12), 6, 30);
    const initialWaterHeightCm = clamp(
      Number(params.initialWaterHeightCm ?? 6),
      2,
      tankMaxHeightCm - 2
    );

    const baseAreaCm2 =
      tankShape === 'cylinder'
        ? piApprox * tankRadiusCm * tankRadiusCm
        : tankLengthCm * tankWidthCm;

    const maxSafeStoneVol = (tankMaxHeightCm - initialWaterHeightCm - 0.5) * baseAreaCm2;
    const stoneVolumeCm3 = clamp(
      Number(params.stoneVolumeCm3 ?? 160),
      10,
      Math.max(20, maxSafeStoneVol)
    );

    const deltaHeightCm = stoneVolumeCm3 / baseAreaCm2;
    const finalWaterHeightCm = initialWaterHeightCm + deltaHeightCm;

    const baseCalcText =
      tankShape === 'cylinder'
        ? `${formatNumber(piApprox)} × ${formatNumber(tankRadiusCm)} × ${formatNumber(tankRadiusCm)} = ${formatNumber(baseAreaCm2)}`
        : `${formatNumber(tankLengthCm)} × ${formatNumber(tankWidthCm)} = ${formatNumber(baseAreaCm2)}`;

    const eqLines = [
      `容器底面积 S底 = ${baseCalcText} 平方厘米`,
      `石块浸没后水面上升高度 = ${formatNumber(finalWaterHeightCm)} - ${formatNumber(initialWaterHeightCm)} = ${formatNumber(deltaHeightCm)} 厘米`,
      `石块体积 = 上升那层水柱体积 = ${formatNumber(baseAreaCm2)} × ${formatNumber(deltaHeightCm)} = ${formatNumber(stoneVolumeCm3)} 立方厘米`,
    ];

    const fullAnswerText = `用排水法测量不规则石块体积：先把不规则石块完全浸没到水缸里，它排开水的体积就等于上升那一层水柱的体积；水缸底面积是 ${baseCalcText} 平方厘米，水面从 ${formatNumber(initialWaterHeightCm)} 厘米升到 ${formatNumber(finalWaterHeightCm)} 厘米，上升了 ${formatNumber(deltaHeightCm)} 厘米，所以石块体积等于 ${formatNumber(baseAreaCm2)} × ${formatNumber(deltaHeightCm)} = ${formatNumber(stoneVolumeCm3)} 立方厘米。`;

    return {
      mode: 'water_displacement',
      isValid: true,
      displacementDetail: {
        tankShape,
        tankLengthCm,
        tankWidthCm,
        tankRadiusCm,
        tankMaxHeightCm,
        baseAreaCm2,
        initialWaterHeightCm,
        finalWaterHeightCm,
        deltaHeightCm,
        stoneVolumeCm3,
      },
      equationLines: eqLines,
      summaryText: `上升 Δh = ${formatNumber(deltaHeightCm)} cm，石块体积 V = ${formatNumber(stoneVolumeCm3)} cm³`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // 4) cone_cylinder_pour (等底等高圆锥向圆柱连续倒水 3 次装满)
  // =========================================================================
  const radiusCm = clamp(Number(params.radiusCm ?? 3), 1, 10);
  const heightCm = clamp(Number(params.heightCm ?? 9), 3, 24);
  const piApprox = Number(params.piApprox ?? 3.14);

  const baseAreaCm2 = piApprox * radiusCm * radiusCm;
  const cylinderVolumeCm3 = baseAreaCm2 * heightCm;
  const coneVolumeCm3 = cylinderVolumeCm3 / 3;
  const pourLevelsCm: [number, number, number] = [
    heightCm / 3,
    (heightCm * 2) / 3,
    heightCm,
  ];

  const eqLines = [
    `等底等高核验：圆锥和圆柱底面积都是 ${formatNumber(piApprox)} × ${formatNumber(radiusCm)} × ${formatNumber(radiusCm)} = ${formatNumber(baseAreaCm2)} 平方厘米，高都是 ${formatNumber(heightCm)} 厘米`,
    `倒水实验：装满圆锥杯连续倒入圆柱杯 3 次，水位依次升到三分之一、三分之二、整杯装满！`,
    `圆锥体积 V锥 = 圆柱体积 ÷ 3 = ${formatNumber(baseAreaCm2)} × ${formatNumber(heightCm)} ÷ 3 = ${formatNumber(coneVolumeCm3)} 立方厘米`,
  ];

  const fullAnswerText = `通过倒水实验发现，用等底等高的圆锥杯装满水往圆柱杯里倒，倒第 1 次升到三分之一高 ${formatNumber(pourLevelsCm[0])} 厘米，倒第 2 次升到三分之二高 ${formatNumber(pourLevelsCm[1])} 厘米，倒满第 3 次刚好升到 ${formatNumber(pourLevelsCm[2])} 厘米装满整个圆柱；说明圆锥体积等于等底等高圆柱体积的三分之一，即 ${formatNumber(baseAreaCm2)} × ${formatNumber(heightCm)} ÷ 3 = ${formatNumber(coneVolumeCm3)} 立方厘米。`;

  return {
    mode: 'cone_cylinder_pour',
    isValid: true,
    conePourDetail: {
      radiusCm,
      heightCm,
      piApprox,
      baseAreaCm2,
      cylinderVolumeCm3,
      coneVolumeCm3,
      pourLevelsCm,
    },
    equationLines: eqLines,
    summaryText: `3 次刚好倒满！V锥 = 1/3 Sh = ${formatNumber(coneVolumeCm3)} cm³`,
    fullAnswerText,
  };
}

/**
 * Continuous [0, 1] kinematic sampler for Engine 11: VOXEL_CONTAINER_3D.
 */
export function sampleVoxelContainer(
  params: VoxelContainerParams,
  solution: VoxelContainerSolution,
  rawProgress: number
): VoxelContainerSample {
  const p = clamp(rawProgress, 0, 1);
  void params;

  const base: VoxelContainerSample = {
    progress: p,
    phaseLabel: '',
    frontProjectRatio: 0,
    leftProjectRatio: 0,
    topProjectRatio: 0,
    layerXraySpread: 0,
    placedCubesCount: 0,
    placedCubesFloat: 0,
    surfaceGlowRatio: 0,
    stoneDropRatio: 0,
    submergedRatio: 0,
    currentWaterHeightCm: 0,
    highlightDeltaBandRatio: 0,
    compareEqualDimRatio: 0,
    activePourNumber: 0,
    completedPours: 0,
    coneTiltRad: 0,
    coneLiquidFillRatio: 1,
    pourStreamActive: false,
    cylinderFillRatio: 0,
  };

  // 1) voxel_three_views
  if (solution.mode === 'voxel_three_views' && solution.threeViewsDetail) {
    const tv = solution.threeViewsDetail;
    const frontProjectRatio = smoothWindow(p, 0.04, 0.28);
    const leftProjectRatio = smoothWindow(p, 0.28, 0.52);
    const topProjectRatio = smoothWindow(p, 0.52, 0.74);
    const layerXraySpread = smoothWindow(p, 0.76, 0.95);

    let phaseLabel = `立体大楼观察台：准备投射三视图`;
    if (p >= 0.76) {
      phaseLabel = `分层透视展开：共 ${tv.totalVoxels} 块（下方隐藏 ${tv.hiddenUnderneathCount} 块）`;
    } else if (p >= 0.52) {
      phaseLabel = `俯视图亮起：从上面看有 ${tv.topSquareCount} 个方格`;
    } else if (p >= 0.28) {
      phaseLabel = `左视图亮起：从左面看有 ${tv.leftSquareCount} 个方格`;
    } else if (p >= 0.04) {
      phaseLabel = `正视图亮起：从正面看有 ${tv.frontSquareCount} 个方格`;
    }

    return {
      ...base,
      phaseLabel,
      frontProjectRatio,
      leftProjectRatio,
      topProjectRatio,
      layerXraySpread,
    };
  }

  // 2) cuboid_measure
  if (solution.mode === 'cuboid_measure' && solution.cuboidDetail) {
    const cd = solution.cuboidDetail;
    // Stage placement smoothly: first row [0.04, 0.26], first layer [0.26, 0.54], full volume [0.54, 0.84], surface area [0.85, 0.98]
    let placedCubesFloat = 0;
    if (p < 0.26) {
      placedCubesFloat = smoothWindow(p, 0.04, 0.26) * cd.perRowCount;
    } else if (p < 0.54) {
      placedCubesFloat =
        cd.perRowCount +
        smoothWindow(p, 0.26, 0.54) * (cd.perLayerCount - cd.perRowCount);
    } else {
      placedCubesFloat =
        cd.perLayerCount +
        smoothWindow(p, 0.54, 0.84) * (cd.volumeCm3 - cd.perLayerCount);
    }
    const placedCubesCount = Math.min(
      cd.volumeCm3,
      Math.max(0, Math.floor(placedCubesFloat + 1e-4))
    );
    const surfaceGlowRatio = smoothWindow(p, 0.85, 0.98);

    let phaseLabel = `准备用 1 cm³ 单位小正方体拼摆`;
    if (p >= 0.85) {
      phaseLabel = `铺满 ${cd.volumeCm3} 块！V = ${cd.volumeCm3} cm³，表面积 S = ${cd.surfaceAreaCm2} cm²`;
    } else if (p >= 0.54) {
      phaseLabel = `向上叠满 ${cd.heightCm} 层：已摆 ${placedCubesCount}/${cd.volumeCm3} 块`;
    } else if (p >= 0.26) {
      phaseLabel = `铺满底下一整层：${cd.lengthCm} × ${cd.widthCm} = ${cd.perLayerCount} 块`;
    } else if (p >= 0.04) {
      phaseLabel = `沿长边摆第 1 排：${placedCubesCount}/${cd.perRowCount} 块`;
    }

    return {
      ...base,
      phaseLabel,
      placedCubesFloat,
      placedCubesCount,
      surfaceGlowRatio,
    };
  }

  // 3) water_displacement
  if (solution.mode === 'water_displacement' && solution.displacementDetail) {
    const wd = solution.displacementDetail;
    const stoneDropRatio = smoothWindow(p, 0.12, 0.68);
    // Stone contacts water surface at dropRatio = 0.28 and is fully submerged at dropRatio = 0.85
    const submergedRatio = smoothWindow(stoneDropRatio, 0.28, 0.85);
    const currentWaterHeightCm =
      wd.initialWaterHeightCm + submergedRatio * wd.deltaHeightCm;
    const highlightDeltaBandRatio = smoothWindow(p, 0.68, 0.92);

    let phaseLabel = `初始水深 h1 = ${formatNumber(wd.initialWaterHeightCm)} cm，底面积 ${formatNumber(wd.baseAreaCm2)} cm²`;
    if (p >= 0.7) {
      phaseLabel = `水面升至 h2 = ${formatNumber(wd.finalWaterHeightCm)} cm（上升 ${formatNumber(wd.deltaHeightCm)} cm），V石 = ${formatNumber(wd.stoneVolumeCm3)} cm³`;
    } else if (submergedRatio > 0.02) {
      phaseLabel = `石块浸入水中，实时水深 ${formatNumber(currentWaterHeightCm, 2)} cm…`;
    } else if (p >= 0.12) {
      phaseLabel = `吊绳缓缓放下不规则石块…`;
    }

    return {
      ...base,
      phaseLabel,
      stoneDropRatio,
      submergedRatio,
      currentWaterHeightCm,
      highlightDeltaBandRatio,
    };
  }

  // 4) cone_cylinder_pour: 3 distinct pour cycles!
  const cp = solution.conePourDetail!;
  const compareEqualDimRatio = smoothWindow(p, 0.02, 0.12);

  // Cycle windows: Pour 1 [0.12, 0.40], Pour 2 [0.40, 0.68], Pour 3 [0.68, 0.96]
  const evalPourCycle = (
    start: number,
    end: number
  ): { tilt: number; coneFill: number; cylGain: number; streaming: boolean } => {
    const local = clamp((p - start) / (end - start), 0, 1);
    const tiltUp = smoothWindow(local, 0.05, 0.28);
    const tiltDown = 1 - smoothWindow(local, 0.76, 0.96);
    const tilt = tiltUp * tiltDown * 1.18;
    const pourFrac = smoothWindow(local, 0.24, 0.78);
    const streaming = local >= 0.22 && local <= 0.79;
    return {
      tilt,
      coneFill: 1 - pourFrac,
      cylGain: pourFrac / 3,
      streaming,
    };
  };

  let activePourNumber: 0 | 1 | 2 | 3 = 0;
  let completedPours: 0 | 1 | 2 | 3 = 0;
  let coneTiltRad = 0;
  let coneLiquidFillRatio = 1;
  let pourStreamActive = false;
  let cylinderFillRatio = 0;

  if (p < 0.12) {
    activePourNumber = 0;
    completedPours = 0;
    coneLiquidFillRatio = 1;
    cylinderFillRatio = 0;
  } else if (p < 0.4) {
    activePourNumber = 1;
    const c1 = evalPourCycle(0.12, 0.4);
    coneTiltRad = c1.tilt;
    coneLiquidFillRatio = c1.coneFill;
    pourStreamActive = c1.streaming;
    cylinderFillRatio = c1.cylGain;
    completedPours = cylinderFillRatio >= 0.32 ? 1 : 0;
  } else if (p < 0.68) {
    activePourNumber = 2;
    const c2 = evalPourCycle(0.4, 0.68);
    coneTiltRad = c2.tilt;
    coneLiquidFillRatio = p < 0.43 ? smoothWindow(p, 0.4, 0.43) : c2.coneFill;
    pourStreamActive = c2.streaming;
    cylinderFillRatio = 1 / 3 + c2.cylGain;
    completedPours = cylinderFillRatio >= 0.65 ? 2 : 1;
  } else if (p < 0.96) {
    activePourNumber = 3;
    const c3 = evalPourCycle(0.68, 0.96);
    coneTiltRad = c3.tilt;
    coneLiquidFillRatio = p < 0.71 ? smoothWindow(p, 0.68, 0.71) : c3.coneFill;
    pourStreamActive = c3.streaming;
    cylinderFillRatio = 2 / 3 + c3.cylGain;
    completedPours = cylinderFillRatio >= 0.98 ? 3 : 2;
  } else {
    activePourNumber = 3;
    completedPours = 3;
    coneTiltRad = 0;
    coneLiquidFillRatio = 0;
    pourStreamActive = false;
    cylinderFillRatio = 1;
  }

  let phaseLabel = `核验等底等高：r = ${formatNumber(cp.radiusCm)} cm，h = ${formatNumber(cp.heightCm)} cm`;
  if (completedPours === 3) {
    phaseLabel = `第 3 次倒满整杯（3/3）！V锥 = 1/3 V柱 = ${formatNumber(cp.coneVolumeCm3)} cm³`;
  } else if (activePourNumber === 3) {
    phaseLabel = `第 3 次倾倒：圆柱水位冲向 3/3 满杯…`;
  } else if (activePourNumber === 2) {
    phaseLabel = `第 2 次倾倒：圆柱水位升向 2/3（${formatNumber(cp.pourLevelsCm[1])} cm）…`;
  } else if (activePourNumber === 1) {
    phaseLabel = `第 1 次倾倒：圆柱水位升向 1/3（${formatNumber(cp.pourLevelsCm[0])} cm）…`;
  }

  return {
    ...base,
    phaseLabel,
    compareEqualDimRatio,
    activePourNumber,
    completedPours,
    coneTiltRad,
    coneLiquidFillRatio,
    pourStreamActive,
    cylinderFillRatio,
  };
}

/**
 * Step-by-step SolutionStep[] generator for Engine 11: VOXEL_CONTAINER_3D.
 */
export function buildVoxelContainerScript(
  params: VoxelContainerParams,
  givenSolution?: VoxelContainerSolution,
  itemId = 'voxel_container'
): SolutionStep[] {
  const sol = givenSolution ?? solveVoxelContainer(params);

  // 1) voxel_three_views
  if (sol.mode === 'voxel_three_views' && sol.threeViewsDetail) {
    const tv = sol.threeViewsDetail;
    return finalizeDrafts(itemId, [
      {
        title: '投射正视图与左视图轮廓',
        text: `看桌面上的 3D 积木大楼：向后方屏幕投出正视图，每列高度取最高那摞，共有 ${tv.frontSquareCount} 个方格；向左后方屏幕投出左视图，每排高度取最高那摞，共有 ${tv.leftSquareCount} 个方格！`,
        formula: `正视图 ${tv.frontSquareCount} 格 ｜ 左视图 ${tv.leftSquareCount} 格`,
        camera: 'iso_45',
        from: 0,
        to: 0.52,
        moveMs: 1250,
        keyMoment: true,
        spotlight: {
          tone: 'focus',
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: '投射俯视图锁死底座位置',
        text: `从正上方往下看，有积木的位置都会在俯视投影板上亮起绿色方格，一共有 ${tv.topSquareCount} 个底座位置！`,
        formula: `俯视图 ${tv.topSquareCount} 格`,
        camera: 'top_ortho',
        from: 0.52,
        to: 0.74,
        moveMs: 1050,
        spotlight: {
          tone: 'focus',
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: '分层透视数清隐藏积木总数',
        final: true,
        text: `按层透视不漏数隐藏积木，${tv.layerCounts.join(' 加 ')} 一共有 ${tv.totalVoxels} 块小正方体！`,
        formula: `总块数 = ${tv.layerCounts.join(' + ')} = ${tv.totalVoxels} 块`,
        camera: 'iso_45',
        from: 0.74,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          equationLines: [1, 2],
          revealEquationLines: 3,
        },
      },
    ]);
  }

  // 2) cuboid_measure
  if (sol.mode === 'cuboid_measure' && sol.cuboidDetail) {
    const cd = sol.cuboidDetail;
    return finalizeDrafts(itemId, [
      {
        title: `先铺底下一层 ${cd.perLayerCount} 块`,
        text: `在透明框架里摆放 1 立方厘米的小正方体：一排摆 ${cd.lengthCm} 块，摆满 ${cd.widthCm} 排，底下一整层就有 ${cd.lengthCm} × ${cd.widthCm} = ${cd.perLayerCount} 块！`,
        formula: `每层块数 = ${cd.lengthCm} × ${cd.widthCm} = ${cd.perLayerCount} 块`,
        camera: 'iso_45',
        from: 0,
        to: 0.54,
        moveMs: 1250,
        keyMoment: true,
        spotlight: {
          tone: 'focus',
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: `叠满 ${cd.heightCm} 层得出体积公式`,
        text: `每层有 ${cd.perLayerCount} 块，往上叠满 ${cd.heightCm} 层，一共摆了 ${cd.lengthCm} × ${cd.widthCm} × ${cd.heightCm} = ${cd.volumeCm3} 块，所以体积就是 ${cd.volumeCm3} 立方厘米！`,
        formula: `V = ${cd.lengthCm} × ${cd.widthCm} × ${cd.heightCm} = ${cd.volumeCm3} 立方厘米`,
        camera: 'iso_45',
        from: 0.54,
        to: 0.82,
        moveMs: 1150,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          equationLines: [1],
          revealEquationLines: 2,
        },
      },
      {
        title: '核对体积与表面积棱长和',
        final: true,
        text: `体积是 ${cd.volumeCm3} 立方厘米，表面积 ${cd.surfaceAreaCm2} 平方厘米，棱长总和 ${cd.edgeSumCm} 厘米！`,
        formula: sol.summaryText,
        camera: 'iso_45',
        from: 0.82,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          equationLines: [2],
          revealEquationLines: 3,
        },
      },
    ]);
  }

  // 3) water_displacement
  if (sol.mode === 'water_displacement' && sol.displacementDetail) {
    const wd = sol.displacementDetail;
    return finalizeDrafts(itemId, [
      {
        title: '记录放入石块前的初始水深',
        text: `透明水缸底面积是 ${formatNumber(wd.baseAreaCm2)} 平方厘米，还没放石块时，蓝色水面的初始高度是 ${formatNumber(wd.initialWaterHeightCm)} 厘米。`,
        formula: `S底 = ${formatNumber(wd.baseAreaCm2)} cm²，初始水深 h1 = ${formatNumber(wd.initialWaterHeightCm)} cm`,
        camera: 'iso_45',
        from: 0,
        to: 0.16,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: '石块沉底排开水使水面上升',
        text: `把不规则石块缓缓沉入水底完全浸没，石块占据了水的位置，把水面稳稳顶高到了 ${formatNumber(wd.finalWaterHeightCm)} 厘米，水面一共上升了 ${formatNumber(wd.finalWaterHeightCm)} - ${formatNumber(wd.initialWaterHeightCm)} = ${formatNumber(wd.deltaHeightCm)} 厘米！`,
        formula: `上升高度 Δh = ${formatNumber(wd.finalWaterHeightCm)} - ${formatNumber(wd.initialWaterHeightCm)} = ${formatNumber(wd.deltaHeightCm)} cm`,
        camera: 'side_low',
        from: 0.16,
        to: 0.76,
        moveMs: 1450,
        keyMoment: true,
        spotlight: {
          tone: 'focus',
          walked: true,
          equationLines: [1],
          revealEquationLines: 2,
        },
      },
      {
        title: '计算上升水柱体积即石块体积',
        final: true,
        text: `上升水柱体积等于石块体积！底面积 ${formatNumber(wd.baseAreaCm2)} 乘高 ${formatNumber(wd.deltaHeightCm)} 得 ${formatNumber(wd.stoneVolumeCm3)} 立方厘米！`,
        formula: `V石 = ${formatNumber(wd.baseAreaCm2)} × ${formatNumber(wd.deltaHeightCm)} = ${formatNumber(wd.stoneVolumeCm3)} cm³`,
        camera: 'iso_45',
        from: 0.76,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          equationLines: [2],
          revealEquationLines: 3,
        },
      },
    ]);
  }

  // 4) cone_cylinder_pour
  const cp = sol.conePourDetail!;
  return finalizeDrafts(itemId, [
    {
      title: '核验圆锥与圆柱等底等高',
      text: `先看实验台上的圆锥杯和透明圆柱杯：它们的底面半径都是 ${formatNumber(cp.radiusCm)} 厘米，高都是 ${formatNumber(cp.heightCm)} 厘米，属于严格等底等高！`,
      formula: `等底 r = ${formatNumber(cp.radiusCm)} cm，等高 h = ${formatNumber(cp.heightCm)} cm`,
      camera: 'side_low',
      from: 0,
      to: 0.16,
      moveMs: 1100,
      spotlight: {
        tone: 'focus',
        equationLines: [0],
        revealEquationLines: 1,
      },
    },
    {
      title: '第 1 次与第 2 次倾倒至三分之二',
      text: `把圆锥杯装满橙色水倒入圆柱杯：第 1 次倒完水位刚好升到三分之一刻度线；再装满倒第 2 次，水位稳稳升到三分之二刻度线！`,
      formula: `第 1 次 → 1/3 高 ｜ 第 2 次 → 2/3 高`,
      camera: 'iso_45',
      from: 0.16,
      to: 0.68,
      moveMs: 1750,
      keyMoment: true,
      spotlight: {
        tone: 'focus',
        walked: true,
        equationLines: [1],
        revealEquationLines: 2,
      },
    },
    {
      title: '第 3 次刚好倒满推导三分之一公式',
      final: true,
      text: `等底等高连倒 3 次刚好装满！圆柱体积除以 3，圆锥体积是 ${formatNumber(cp.coneVolumeCm3)} 立方厘米！`,
      formula: `V锥 = 1/3 Sh = ${formatNumber(cp.baseAreaCm2)} × ${formatNumber(cp.heightCm)} ÷ 3 = ${formatNumber(cp.coneVolumeCm3)} cm³`,
      camera: 'iso_45',
      from: 0.68,
      to: 1,
      moveMs: 1300,
      keyMoment: true,
      spotlight: {
        tone: 'ok',
        event: true,
        equationLines: [2],
        revealEquationLines: 3,
      },
    },
  ]);
}

export function buildVoxelContainerScriptObject(
  params: VoxelContainerParams,
  givenSolution?: VoxelContainerSolution,
  itemId = 'voxel_container'
): SolutionScript {
  const sol = givenSolution ?? solveVoxelContainer(params);
  const steps = buildVoxelContainerScript(params, sol, itemId);
  return {
    key: `${itemId}|${sol.mode}|${sol.summaryText}`,
    steps,
    answerText: steps.length > 0 ? steps[steps.length - 1].text : sol.fullAnswerText,
  };
}
