import {
  CameraPreset,
  SolutionScript,
  SolutionSpotlight,
  SolutionStep,
  SpotlightCell,
  SpotlightTone,
} from './schema';
import { ExactFraction, formatNumber, gcd, lcm, simplifyFraction } from './numberAlgebraSolvers';

/* ============================================================================
 * Shared Kinematic & Step Draft Utilities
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
 * ENGINE 12: DATA_COORDS_3D
 * (统计平均数移多补少、数对方向罗盘与点阵小棒规律 3D 沙盘)
 * ============================================================================ */

export type DataCoordsMode = 'mean_leveling' | 'coords_direction' | 'pattern_sequence';

export type MeanSubMode = 'leveling_bars' | 'line_trend' | 'probability_bucket';

export type CoordsSubMode = 'grid_pair_path' | 'compass_bearing';

export type CompassCardinal = '东' | '南' | '西' | '北';

export type PatternSequenceVariant =
  | 'triangle_sticks'
  | 'square_sticks'
  | 'square_dots'
  | 'triangular_dots';

export interface ProbBallBucketItem {
  label: string;
  count: number;
  color: string;
}

export interface CoordWaypoint {
  name: string;
  col: number;
  row: number;
  color?: string;
}

export interface DataCoordsParams {
  mode: DataCoordsMode;

  // ---- 1) mean_leveling (平均数移多补少 / 折线趋势 / 摸球可能性) ----
  meanSubMode?: MeanSubMode;
  barLabels?: string[];
  barValues?: number[];
  unitLabel?: string;
  datasetTitle?: string;
  showTrendLine?: boolean;
  probBucketItems?: ProbBallBucketItem[];

  // ---- 2) coords_direction (数对确定位置 & 方向角度距离罗盘) ----
  coordsSubMode?: CoordsSubMode;
  gridCols?: number;
  gridRows?: number;
  startCoord?: [number, number];
  targetCoord?: [number, number];
  originLabel?: string;
  destinationLabel?: string;
  waypoints?: CoordWaypoint[];
  baseDirection?: CompassCardinal;
  turnDirection?: CompassCardinal;
  bearingAngleDeg?: number;
  bearingDistanceM?: number;
  scaleMPerUnit?: number;

  // ---- 3) pattern_sequence (搭小棒 & 点阵规律) ----
  patternVariant?: PatternSequenceVariant;
  shownGroups?: number;
  queryN?: number;
}

export interface LevelingTransfer {
  id: string;
  fromColIndex: number;
  toColIndex: number;
  fromLabel: string;
  toLabel: string;
  amount: number;
  /** Starting height in donor column before moving */
  fromYStart: number;
  /** Landing height in recipient column after moving */
  toYStart: number;
}

export interface MeanLevelingDetail {
  subMode: MeanSubMode;
  datasetTitle: string;
  labels: string[];
  values: number[];
  unitLabel: string;
  totalSum: number;
  count: number;
  meanValue: number;
  isIntegerMean: boolean;
  maxVal: number;
  minVal: number;
  maxIndex: number;
  minIndex: number;
  surplusTotal: number;
  transfers: LevelingTransfer[];
  showTrendLine: boolean;
}

export interface ProbabilityBucketItemSolved extends ProbBallBucketItem {
  fraction: ExactFraction;
}

export interface ProbabilityBucketDetail {
  items: ProbabilityBucketItemSolved[];
  totalBalls: number;
  mostLikelyLabel: string;
  leastLikelyLabel: string;
  isEqualLikelihood: boolean;
  ratioText: string;
}

export interface CoordsDirectionDetail {
  subMode: CoordsSubMode;
  gridCols: number;
  gridRows: number;
  startCol: number;
  startRow: number;
  targetCol: number;
  targetRow: number;
  originLabel: string;
  destinationLabel: string;
  deltaCol: number;
  deltaRow: number;
  manhattanSteps: number;
  waypoints: CoordWaypoint[];
  // Compass bearing outputs
  baseDirection: CompassCardinal;
  turnDirection: CompassCardinal;
  bearingAngleDeg: number;
  bearingDistanceM: number;
  scaleMPerUnit: number;
  unitSegments: number;
  /** Counter-clockwise degrees from East (+X) toward North (-Z) */
  standardAngleDeg: number;
  /** Base cardinal angle in CCW degrees from East (0, 90, 180, 270) */
  baseAngleDeg: number;
  /** Signed sweep angle from baseAngleDeg (+CCW, -CW) */
  signedSweepDeg: number;
  /** Unit direction vector on XZ ground plane (+X=East, -Z=North) */
  dirX: number;
  dirZ: number;
  bearingText: string;
  altBearingText: string;
  reverseBearingText: string;
}

export interface PatternStickOrDot {
  id: string;
  kind: 'stick' | 'dot';
  /** Local coordinates inside group k */
  x: number;
  z: number;
  /** Rotation around Y in radians (for sticks) */
  rotY: number;
  length: number;
  /** True if added in group k compared to group k-1 */
  isNewlyAdded: boolean;
  /** Layer index (1..k) for L-shaped square dot decomposition */
  layerIndex: number;
}

export interface PatternGroupSpec {
  groupIndex: number; // 1-based: 1, 2, 3, 4
  count: number;
  addedDelta: number;
  formulaBreakdown: string;
  elements: PatternStickOrDot[];
}

export interface PatternSequenceDetail {
  variant: PatternSequenceVariant;
  shownGroups: number;
  queryN: number;
  itemNoun: string;
  unitNoun: string;
  firstTerm: number;
  commonDiff: number | null;
  generalFormulaText: string;
  queryResult: number;
  queryCalcText: string;
  groups: PatternGroupSpec[];
}

export interface DataCoordsSolution {
  mode: DataCoordsMode;
  isValid: boolean;
  meanDetail?: MeanLevelingDetail;
  probDetail?: ProbabilityBucketDetail;
  coordsDetail?: CoordsDirectionDetail;
  patternDetail?: PatternSequenceDetail;
  equationLines: string[];
  summaryText: string;
  fullAnswerText: string;
}

export interface DataCoordsSample {
  progress: number;
  phaseLabel: string;

  // 1) mean_leveling kinematics
  targetLineRatio: number;
  detachSurplusRatio: number;
  flyTransferRatio: number;
  leveledFlash: boolean;
  trendLineDrawRatio: number;
  bucketMixRatio: number;

  // 2) coords_direction kinematics
  colWalkRatio: number;
  rowWalkRatio: number;
  compassSweepRatio: number;
  rayExtendRatio: number;
  targetBeaconFlash: boolean;

  // 3) pattern_sequence kinematics
  groupRevealFloat: number;
  revealedGroupCount: number;
  activeDeltaFlashGroup: number;
  formulaBannerReveal: boolean;
}

export const DEFAULT_DATA_COORDS_PRESETS: Record<string, DataCoordsParams> = {
  mean_hoops: {
    mode: 'mean_leveling',
    meanSubMode: 'leveling_bars',
    datasetTitle: '淘气4天投篮命中统计',
    barLabels: ['第1天', '第2天', '第3天', '第4天'],
    barValues: [8, 12, 6, 10],
    unitLabel: '个',
    showTrendLine: false,
  },
  mean_trend_temp: {
    mode: 'mean_leveling',
    meanSubMode: 'line_trend',
    datasetTitle: '校园气象站4次气温记录',
    barLabels: ['8时', '10时', '12时', '14时'],
    barValues: [7, 11, 13, 9],
    unitLabel: '℃',
    showTrendLine: true,
  },
  prob_balls_bucket: {
    mode: 'mean_leveling',
    meanSubMode: 'probability_bucket',
    datasetTitle: '神秘摸球桶可能性实验',
    unitLabel: '个',
    probBucketItems: [
      { label: '红球', count: 6, color: '#ef4444' },
      { label: '黄球', count: 2, color: '#f59e0b' },
    ],
  },
  coords_grid_pair: {
    mode: 'coords_direction',
    coordsSubMode: 'grid_pair_path',
    gridCols: 6,
    gridRows: 6,
    startCoord: [1, 1],
    targetCoord: [4, 5],
    originLabel: '大门',
    destinationLabel: '海洋馆',
    waypoints: [
      { name: '大门', col: 1, row: 1, color: '#2563eb' },
      { name: '熊猫馆', col: 3, row: 2, color: '#10b981' },
      { name: '海洋馆', col: 4, row: 5, color: '#ea580c' },
      { name: '猴山', col: 2, row: 4, color: '#8b5cf6' },
    ],
  },
  coords_compass_30: {
    mode: 'coords_direction',
    coordsSubMode: 'compass_bearing',
    originLabel: '灯塔观测站',
    destinationLabel: '海豚岛',
    baseDirection: '东',
    turnDirection: '北',
    bearingAngleDeg: 30,
    bearingDistanceM: 200,
    scaleMPerUnit: 100,
  },
  pattern_triangle_sticks: {
    mode: 'pattern_sequence',
    patternVariant: 'triangle_sticks',
    shownGroups: 4,
    queryN: 10,
  },
  pattern_square_dots: {
    mode: 'pattern_sequence',
    patternVariant: 'square_dots',
    shownGroups: 4,
    queryN: 8,
  },
};

function computeCompassAngles(
  baseRaw: CompassCardinal,
  turnRaw: CompassCardinal,
  degRaw: number
): {
  base: CompassCardinal;
  turn: CompassCardinal;
  deg: number;
  baseAngleDeg: number;
  signedSweepDeg: number;
  standardAngleDeg: number;
  altBearingText: string;
  reverseBearingText: string;
} {
  const deg = clampInt(degRaw, 5, 85);
  const oppositeMap: Record<CompassCardinal, CompassCardinal> = {
    东: '西',
    西: '东',
    北: '南',
    南: '北',
  };
  const defaultTurnMap: Record<CompassCardinal, CompassCardinal> = {
    东: '北',
    北: '东',
    西: '北',
    南: '东',
  };

  const base = baseRaw;
  const turn =
    turnRaw === base || turnRaw === oppositeMap[base] ? defaultTurnMap[base] : turnRaw;

  const baseAngleTable: Record<CompassCardinal, number> = {
    东: 0,
    北: 90,
    西: 180,
    南: 270,
  };
  const baseAngleDeg = baseAngleTable[base];

  // Determine whether `turn` is +CCW or -CW from `base` on standard map (+X=东, +90°CCW=北)
  let signedSweepDeg = deg;
  if (
    (base === '东' && turn === '南') ||
    (base === '北' && turn === '东') ||
    (base === '西' && turn === '北') ||
    (base === '南' && turn === '西')
  ) {
    signedSweepDeg = -deg;
  }

  const standardAngleDeg = ((baseAngleDeg + signedSweepDeg) % 360 + 360) % 360;
  const compDeg = 90 - deg;
  const altBearingText = `${turn}偏${base}${compDeg}°`;
  const reverseBearingText = `${oppositeMap[base]}偏${oppositeMap[turn]}${deg}°`;

  return {
    base,
    turn,
    deg,
    baseAngleDeg,
    signedSweepDeg,
    standardAngleDeg,
    altBearingText,
    reverseBearingText,
  };
}

function buildPatternGroupElements(
  variant: PatternSequenceVariant,
  k: number
): PatternStickOrDot[] {
  const elems: PatternStickOrDot[] = [];

  if (variant === 'triangle_sticks') {
    // Connected row of k triangles sharing inner slanted sides: 2k + 1 sticks
    const side = 0.56;
    const half = side / 2;
    const h = side * 0.84;
    const startX = -(k * half) / 2;

    // First left slanted stick (part of triangle 1)
    elems.push({
      id: `g${k}_s0`,
      kind: 'stick',
      x: startX + half * 0.5,
      z: 0,
      rotY: -Math.PI / 6,
      length: side,
      isNewlyAdded: k === 1,
      layerIndex: 1,
    });

    for (let i = 1; i <= k; i++) {
      const isNew = k > 1 && i === k;
      const apexUp = i % 2 === 1;
      const baseX = startX + (i - 1) * half;

      // Horizontal top or bottom stick
      elems.push({
        id: `g${k}_t${i}_horiz`,
        kind: 'stick',
        x: baseX + half,
        z: apexUp ? h / 2 : -h / 2,
        rotY: Math.PI / 2,
        length: side,
        isNewlyAdded: isNew,
        layerIndex: i,
      });

      // Right slanted stick closing triangle i
      elems.push({
        id: `g${k}_t${i}_diag`,
        kind: 'stick',
        x: baseX + half * 1.5,
        z: 0,
        rotY: apexUp ? Math.PI / 6 : -Math.PI / 6,
        length: side,
        isNewlyAdded: isNew,
        layerIndex: i,
      });
    }
    return elems;
  }

  if (variant === 'square_sticks') {
    // Connected row of k squares: 3k + 1 sticks
    const side = 0.48;
    const startX = -(k * side) / 2;

    // Initial left vertical stick
    elems.push({
      id: `g${k}_sq_left0`,
      kind: 'stick',
      x: startX,
      z: 0,
      rotY: 0,
      length: side,
      isNewlyAdded: k === 1,
      layerIndex: 1,
    });

    for (let i = 1; i <= k; i++) {
      const isNew = k > 1 && i === k;
      const x0 = startX + (i - 1) * side;
      // Top horizontal
      elems.push({
        id: `g${k}_sq${i}_top`,
        kind: 'stick',
        x: x0 + side / 2,
        z: -side / 2,
        rotY: Math.PI / 2,
        length: side,
        isNewlyAdded: isNew,
        layerIndex: i,
      });
      // Bottom horizontal
      elems.push({
        id: `g${k}_sq${i}_bot`,
        kind: 'stick',
        x: x0 + side / 2,
        z: side / 2,
        rotY: Math.PI / 2,
        length: side,
        isNewlyAdded: isNew,
        layerIndex: i,
      });
      // Right vertical
      elems.push({
        id: `g${k}_sq${i}_right`,
        kind: 'stick',
        x: x0 + side,
        z: 0,
        rotY: 0,
        length: side,
        isNewlyAdded: isNew,
        layerIndex: i,
      });
    }
    return elems;
  }

  if (variant === 'square_dots') {
    // k x k square dot array; L-layer max(r, c) + 1 == k is newly added (2k - 1 dots!)
    const step = 0.34;
    const offset = ((k - 1) * step) / 2;
    for (let r = 0; r < k; r++) {
      for (let c = 0; c < k; c++) {
        const layer = Math.max(r, c) + 1;
        elems.push({
          id: `g${k}_dot_${r}_${c}`,
          kind: 'dot',
          x: c * step - offset,
          z: offset - r * step,
          rotY: 0,
          length: 0.2,
          isNewlyAdded: k > 1 && layer === k,
          layerIndex: layer,
        });
      }
    }
    return elems;
  }

  // triangular_dots: staircase 1 + 2 + ... + k = k(k+1)/2
  const step = 0.34;
  const offset = ((k - 1) * step) / 2;
  for (let col = 0; col < k; col++) {
    for (let row = 0; row <= col; row++) {
      const layer = col + 1;
      elems.push({
        id: `g${k}_tdot_${col}_${row}`,
        kind: 'dot',
        x: col * step - offset,
        z: offset - row * step,
        rotY: 0,
        length: 0.2,
        isNewlyAdded: k > 1 && layer === k,
        layerIndex: layer,
      });
    }
  }
  return elems;
}

/**
 * Deterministic solver for Engine 12: DATA_COORDS_3D.
 */
export function solveDataCoords(params: DataCoordsParams): DataCoordsSolution {
  // =========================================================================
  // 1) mean_leveling (移多补少求平均数 / 条形折线对比 / 摸球可能性)
  // =========================================================================
  if (params.mode === 'mean_leveling') {
    const subMode: MeanSubMode = params.meanSubMode ?? 'leveling_bars';
    const unitLabel = params.unitLabel ?? '个';
    const datasetTitle = params.datasetTitle ?? '统计数据移多补少台';

    if (subMode === 'probability_bucket') {
      const rawItems =
        params.probBucketItems && params.probBucketItems.length >= 2
          ? params.probBucketItems
          : [
              { label: '红球', count: 6, color: '#ef4444' },
              { label: '黄球', count: 2, color: '#f59e0b' },
            ];
      const normalized = rawItems.map((it) => ({
        ...it,
        count: clampInt(it.count, 1, 16),
      }));
      const totalBalls = normalized.reduce((acc, it) => acc + it.count, 0);
      const solvedItems: ProbabilityBucketItemSolved[] = normalized.map((it) => ({
        ...it,
        fraction: simplifyFraction(it.count, totalBalls),
      }));

      const sorted = [...solvedItems].sort((a, b) => b.count - a.count);
      const isEqualLikelihood = sorted[0].count === sorted[sorted.length - 1].count;
      const mostLikelyLabel = sorted[0].label;
      const leastLikelyLabel = sorted[sorted.length - 1].label;

      const commonGcd = solvedItems.reduce((g, it) => gcd(g, it.count), solvedItems[0].count);
      const ratioText = solvedItems.map((it) => `${it.count / commonGcd}`).join(' : ');

      const itemBreakdown = solvedItems
        .map((it) => `${it.label} ${it.count} ${unitLabel}（占 ${it.fraction.text}）`)
        .join('，');

      const eqLines = [
        `清点球桶总数：${solvedItems.map((it) => it.count).join(' + ')} = ${totalBalls}（${unitLabel}）`,
        `各色占比与数量比：${itemBreakdown}，最简比 ${ratioText}`,
        isEqualLikelihood
          ? `数量完全相等，摸出每种颜色球的可能性一样大（游戏公平）！`
          : `数量越多可能性越大：摸到${mostLikelyLabel}的可能性最大，摸到${leastLikelyLabel}的可能性最小！`,
      ];

      const fullAnswerText = isEqualLikelihood
        ? `桶里共有 ${totalBalls} ${unitLabel}球（${itemBreakdown}），因为各色球数量相等，所以任意摸出 1 个球，摸到每种颜色的可能性相等。`
        : `桶里共有 ${totalBalls} ${unitLabel}球（${itemBreakdown}）。因为 ${mostLikelyLabel}数量最多、${leastLikelyLabel}数量最少，所以任意摸出 1 个球，摸到${mostLikelyLabel}的可能性最大（占 ${sorted[0].fraction.text}），摸到${leastLikelyLabel}的可能性最小。`;

      return {
        mode: 'mean_leveling',
        isValid: totalBalls > 0,
        meanDetail: {
          subMode: 'probability_bucket',
          datasetTitle,
          labels: solvedItems.map((i) => i.label),
          values: solvedItems.map((i) => i.count),
          unitLabel,
          totalSum: totalBalls,
          count: solvedItems.length,
          meanValue: totalBalls / solvedItems.length,
          isIntegerMean: totalBalls % solvedItems.length === 0,
          maxVal: sorted[0].count,
          minVal: sorted[sorted.length - 1].count,
          maxIndex: solvedItems.findIndex((i) => i.label === mostLikelyLabel),
          minIndex: solvedItems.findIndex((i) => i.label === leastLikelyLabel),
          surplusTotal: 0,
          transfers: [],
          showTrendLine: false,
        },
        probDetail: {
          items: solvedItems,
          totalBalls,
          mostLikelyLabel,
          leastLikelyLabel,
          isEqualLikelihood,
          ratioText,
        },
        equationLines: eqLines,
        summaryText: isEqualLikelihood
          ? `共 ${totalBalls} 球，数量比 ${ratioText}，可能性相等`
          : `共 ${totalBalls} 球（比 ${ratioText}），摸到${mostLikelyLabel}可能性最大（${sorted[0].fraction.text}）`,
        fullAnswerText,
      };
    }

    // Standard leveling_bars or line_trend
    const rawVals =
      params.barValues && params.barValues.length >= 2 ? params.barValues : [8, 12, 6, 10];
    const values = rawVals.slice(0, 6).map((v) => clampInt(v, 1, 20));
    const count = values.length;
    const labels = values.map(
      (_, idx) => params.barLabels?.[idx] ?? `第${idx + 1}组`
    );

    const totalSum = values.reduce((acc, v) => acc + v, 0);
    const meanValue = totalSum / count;
    const isIntegerMean = Math.abs(meanValue - Math.round(meanValue)) < 1e-6;

    let maxVal = values[0];
    let minVal = values[0];
    let maxIndex = 0;
    let minIndex = 0;
    values.forEach((v, idx) => {
      if (v > maxVal) {
        maxVal = v;
        maxIndex = idx;
      }
      if (v < minVal) {
        minVal = v;
        minIndex = idx;
      }
    });

    // Pair excess chunks above meanValue to deficit gaps below meanValue
    const donors = values
      .map((v, idx) => ({
        idx,
        rem: v - meanValue,
        cursorTop: v,
      }))
      .filter((d) => d.rem > 1e-6);

    const recipients = values
      .map((v, idx) => ({
        idx,
        need: meanValue - v,
        cursorBottom: v,
      }))
      .filter((r) => r.need > 1e-6);

    const surplusTotal = donors.reduce((s, d) => s + d.rem, 0);
    const transfers: LevelingTransfer[] = [];
    let dPtr = 0;
    let rPtr = 0;
    let stepSeq = 1;

    while (dPtr < donors.length && rPtr < recipients.length) {
      const donor = donors[dPtr];
      const rec = recipients[rPtr];
      // Move 1 unit block at a time when integer mean so every flying brick is crystal clear!
      const maxChunk = Math.min(donor.rem, rec.need);
      const chunk = isIntegerMean && maxChunk >= 1 ? 1 : Number(maxChunk.toFixed(4));
      if (chunk <= 1e-5) break;

      const fromYStart = donor.cursorTop - chunk;
      const toYStart = rec.cursorBottom;

      transfers.push({
        id: `xfer_${stepSeq++}`,
        fromColIndex: donor.idx,
        toColIndex: rec.idx,
        fromLabel: labels[donor.idx],
        toLabel: labels[rec.idx],
        amount: chunk,
        fromYStart,
        toYStart,
      });

      donor.cursorTop -= chunk;
      donor.rem -= chunk;
      rec.cursorBottom += chunk;
      rec.need -= chunk;

      if (donor.rem <= 1e-5) dPtr++;
      if (rec.need <= 1e-5) rPtr++;
    }

    const sumExpr = values.join(' + ');
    const meanStr = formatNumber(meanValue, 2);
    const surplusStr = formatNumber(surplusTotal, 2);

    // Group transfers by (from -> to) for readable explanation
    const groupedMoves = new Map<string, number>();
    transfers.forEach((tr) => {
      const k = `${tr.fromLabel}移 ${ formatNumber(
        transfers
          .filter((x) => x.fromColIndex === tr.fromColIndex && x.toColIndex === tr.toColIndex)
          .reduce((a, b) => a + b.amount, 0)
      )} ${unitLabel}补给${tr.toLabel}`;
      groupedMoves.set(`${tr.fromColIndex}_${tr.toColIndex}`, 1);
      void k;
    });

    const movePhrases: string[] = [];
    const seenPairs = new Set<string>();
    transfers.forEach((tr) => {
      const key = `${tr.fromColIndex}->${tr.toColIndex}`;
      if (seenPairs.has(key)) return;
      seenPairs.add(key);
      const amt = transfers
        .filter((x) => x.fromColIndex === tr.fromColIndex && x.toColIndex === tr.toColIndex)
        .reduce((a, b) => a + b.amount, 0);
      movePhrases.push(`${tr.fromLabel}移 ${formatNumber(amt)} ${unitLabel}给${tr.toLabel}`);
    });

    const showTrendLine = Boolean(params.showTrendLine || subMode === 'line_trend');

    const eqLines =
      surplusTotal > 1e-5
        ? [
            `原始数据：${labels.map((l, i) => `${l} ${values[i]}${unitLabel}`).join('、')}（最高 ${maxVal}，最低 ${minVal}）`,
            `移多补少：高出平均线的共多出 ${surplusStr} ${unitLabel}（${movePhrases.join('，')}），填平低处缺口`,
            `先合后分验证：(${sumExpr}) ÷ ${count} = ${totalSum} ÷ ${count} = ${meanStr}（${unitLabel}）`,
          ]
        : [
            `原始数据：${labels.map((l, i) => `${l} ${values[i]}${unitLabel}`).join('、')}`,
            `所有柱高已经齐平，无需搬移：(${sumExpr}) ÷ ${count} = ${meanStr}（${unitLabel}）`,
          ];

    const fullAnswerText =
      surplusTotal > 1e-5
        ? `求这 ${count} 组数据的平均数有两种方法：①“移多补少”直观法：以 ${meanStr} ${unitLabel}为目标红线，把高出的 ${surplusStr} ${unitLabel}积木（${movePhrases.join('，')}）填补到低处，${count} 根柱子全部齐平为 ${meanStr} ${unitLabel}；②“总数÷份数”计算法：(${sumExpr}) ÷ ${count} = ${totalSum} ÷ ${count} = ${meanStr}（${unitLabel}）。`
        : `这 ${count} 组数据本来就完全相等，平均数为 (${sumExpr}) ÷ ${count} = ${meanStr}（${unitLabel}）。`;

    return {
      mode: 'mean_leveling',
      isValid: true,
      meanDetail: {
        subMode,
        datasetTitle,
        labels,
        values,
        unitLabel,
        totalSum,
        count,
        meanValue,
        isIntegerMean,
        maxVal,
        minVal,
        maxIndex,
        minIndex,
        surplusTotal,
        transfers,
        showTrendLine,
      },
      equationLines: eqLines,
      summaryText: `总和 ${totalSum} ÷ ${count} 组 = 平均数 ${meanStr} ${unitLabel}（移多补少 ${surplusStr} ${unitLabel}）`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // 2) coords_direction (数对 (col, row) & 方向角度距离罗盘)
  // =========================================================================
  if (params.mode === 'coords_direction') {
    const subMode: CoordsSubMode = params.coordsSubMode ?? 'grid_pair_path';
    const gridCols = clampInt(params.gridCols ?? 6, 4, 8);
    const gridRows = clampInt(params.gridRows ?? 6, 4, 8);
    const startCol = clampInt(params.startCoord?.[0] ?? 1, 1, gridCols);
    const startRow = clampInt(params.startCoord?.[1] ?? 1, 1, gridRows);
    const rawTargetCol = clampInt(params.targetCoord?.[0] ?? 4, 1, gridCols);
    const rawTargetRow = clampInt(params.targetCoord?.[1] ?? 5, 1, gridRows);
    const targetCol =
      rawTargetCol === startCol && rawTargetRow === startRow
        ? Math.min(gridCols, startCol + 2)
        : rawTargetCol;
    const targetRow = rawTargetRow;

    const originLabel = params.originLabel ?? (subMode === 'compass_bearing' ? '观测站' : '大门');
    const destinationLabel =
      params.destinationLabel ?? (subMode === 'compass_bearing' ? '海豚岛' : '海洋馆');

    const deltaCol = targetCol - startCol;
    const deltaRow = targetRow - startRow;
    const manhattanSteps = Math.abs(deltaCol) + Math.abs(deltaRow);

    const compass = computeCompassAngles(
      params.baseDirection ?? '东',
      params.turnDirection ?? '北',
      params.bearingAngleDeg ?? 30
    );
    const scaleMPerUnit = Math.max(10, Number(params.scaleMPerUnit ?? 100));
    const bearingDistanceM = Math.max(
      scaleMPerUnit,
      Number(params.bearingDistanceM ?? 200)
    );
    const unitSegments = Number((bearingDistanceM / scaleMPerUnit).toFixed(2));
    const rad = (compass.standardAngleDeg * Math.PI) / 180;
    const dirX = Math.cos(rad);
    const dirZ = -Math.sin(rad);
    const bearingText = `${compass.base}偏${compass.turn}${compass.deg}°`;

    const defaultWaypoints: CoordWaypoint[] =
      params.waypoints && params.waypoints.length > 0
        ? params.waypoints
        : [
            { name: originLabel, col: startCol, row: startRow, color: '#2563eb' },
            { name: destinationLabel, col: targetCol, row: targetRow, color: '#ea580c' },
          ];

    const eqLines =
      subMode === 'grid_pair_path'
        ? [
            `数对规则（先列后行）：第 1 个数表示第几列（从左往右），第 2 个数表示第几行（从前往后）`,
            `起点【${originLabel}】在第 ${startCol} 列、第 ${startRow} 行，记作数对 (${startCol}, ${startRow})`,
            `终点【${destinationLabel}】在第 ${targetCol} 列、第 ${targetRow} 行，记作数对 (${targetCol}, ${targetRow})（沿方格走 ${Math.abs(deltaCol)} + ${Math.abs(deltaRow)} = ${manhattanSteps} 格）`,
          ]
        : [
            `确定观测中心：以【${originLabel}】为中心立起“上北下南、左西右东”十字罗盘`,
            `量出方向夹角：从正${compass.base}方向往${compass.turn}旋转 ${compass.deg}°，即【${bearingText}】（等价于${compass.altBearingText}）`,
            `按比例尺量距离：每格代表 ${formatNumber(scaleMPerUnit)} 米，沿射线量出 ${formatNumber(unitSegments)} 段即 ${formatNumber(bearingDistanceM)} 米到达【${destinationLabel}】（返程方向为${compass.reverseBearingText}）`,
          ];

    const fullAnswerText =
      subMode === 'grid_pair_path'
        ? `用数对确定位置遵循“先列后行”：【${originLabel}】位于第 ${startCol} 列第 ${startRow} 行，表示为 (${startCol}, ${startRow})；从起点先向${deltaCol >= 0 ? '右' : '左'}数 ${Math.abs(deltaCol)} 列到第 ${targetCol} 列，再向${deltaRow >= 0 ? '北(后)' : '南(前)'}数 ${Math.abs(deltaRow)} 行到第 ${targetRow} 行，就到达【${destinationLabel}】(${targetCol}, ${targetRow})，切勿颠倒写成 (${targetRow}, ${targetCol})。`
        : `以【${originLabel}】为观测点，【${destinationLabel}】在${bearingText}方向、距离 ${formatNumber(bearingDistanceM)} 米处（图中每单位长度代表 ${formatNumber(scaleMPerUnit)} 米，共 ${formatNumber(unitSegments)} 段）；若反过来从【${destinationLabel}】看【${originLabel}】，方向正好相反，为${compass.reverseBearingText}方向 ${formatNumber(bearingDistanceM)} 米。`;

    return {
      mode: 'coords_direction',
      isValid: true,
      coordsDetail: {
        subMode,
        gridCols,
        gridRows,
        startCol,
        startRow,
        targetCol,
        targetRow,
        originLabel,
        destinationLabel,
        deltaCol,
        deltaRow,
        manhattanSteps,
        waypoints: defaultWaypoints,
        baseDirection: compass.base,
        turnDirection: compass.turn,
        bearingAngleDeg: compass.deg,
        bearingDistanceM,
        scaleMPerUnit,
        unitSegments,
        standardAngleDeg: compass.standardAngleDeg,
        baseAngleDeg: compass.baseAngleDeg,
        signedSweepDeg: compass.signedSweepDeg,
        dirX,
        dirZ,
        bearingText,
        altBearingText: compass.altBearingText,
        reverseBearingText: compass.reverseBearingText,
      },
      equationLines: eqLines,
      summaryText:
        subMode === 'grid_pair_path'
          ? `${originLabel}(${startCol}, ${startRow}) → ${destinationLabel}(${targetCol}, ${targetRow})（先列后行，共走 ${manhattanSteps} 格）`
          : `${destinationLabel}在${originLabel}的${bearingText}方向 ${formatNumber(bearingDistanceM)} 米处`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // 3) pattern_sequence (搭三角形/正方形小棒 & 正方形/三角形点阵规律)
  // =========================================================================
  const variant: PatternSequenceVariant = params.patternVariant ?? 'triangle_sticks';
  const shownGroups = clampInt(params.shownGroups ?? 4, 3, 5);
  const queryN = clampInt(params.queryN ?? 10, 4, 50);

  let itemNoun = '小棒';
  let unitNoun = '根';
  let firstTerm = 3;
  let commonDiff: number | null = 2;
  let generalFormulaText = '2n + 1';
  let queryResult = 2 * queryN + 1;
  let queryCalcText = `2 × ${queryN} + 1 = ${queryResult}`;

  if (variant === 'square_sticks') {
    itemNoun = '小棒';
    unitNoun = '根';
    firstTerm = 4;
    commonDiff = 3;
    generalFormulaText = '3n + 1';
    queryResult = 3 * queryN + 1;
    queryCalcText = `3 × ${queryN} + 1 = ${queryResult}`;
  } else if (variant === 'square_dots') {
    itemNoun = '圆点';
    unitNoun = '个';
    firstTerm = 1;
    commonDiff = null;
    generalFormulaText = 'n²（即 n × n）';
    queryResult = queryN * queryN;
    queryCalcText = `${queryN} × ${queryN} = ${queryResult}`;
  } else if (variant === 'triangular_dots') {
    itemNoun = '圆点';
    unitNoun = '个';
    firstTerm = 1;
    commonDiff = null;
    generalFormulaText = 'n × (n + 1) ÷ 2';
    queryResult = (queryN * (queryN + 1)) / 2;
    queryCalcText = `${queryN} × ${queryN + 1} ÷ 2 = ${queryResult}`;
  }

  const groups: PatternGroupSpec[] = [];
  for (let k = 1; k <= shownGroups; k++) {
    let count = 0;
    let addedDelta = 0;
    let formulaBreakdown = '';

    if (variant === 'triangle_sticks') {
      count = 2 * k + 1;
      addedDelta = k === 1 ? 3 : 2;
      formulaBreakdown = k === 1 ? '1 + 2×1 = 3' : `1 + 2×${k} = ${count}（比前图 +2）`;
    } else if (variant === 'square_sticks') {
      count = 3 * k + 1;
      addedDelta = k === 1 ? 4 : 3;
      formulaBreakdown = k === 1 ? '1 + 3×1 = 4' : `1 + 3×${k} = ${count}（比前图 +3）`;
    } else if (variant === 'square_dots') {
      count = k * k;
      addedDelta = 2 * k - 1;
      const oddSum = Array.from({ length: k }, (_, i) => `${2 * i + 1}`).join('+');
      formulaBreakdown = k === 1 ? '1×1 = 1' : `${k}×${k} = ${oddSum} = ${count}`;
    } else {
      count = (k * (k + 1)) / 2;
      addedDelta = k;
      const seqSum = Array.from({ length: k }, (_, i) => `${i + 1}`).join('+');
      formulaBreakdown = k === 1 ? '1' : `${seqSum} = ${count}`;
    }

    groups.push({
      groupIndex: k,
      count,
      addedDelta,
      formulaBreakdown,
      elements: buildPatternGroupElements(variant, k),
    });
  }

  const seqPreview = groups.map((g) => g.count).join('，');
  const eqLines =
    variant === 'triangle_sticks' || variant === 'square_sticks'
      ? [
          `逐图清点数量：第 1～${shownGroups} 个图形分别用 ${seqPreview} ${unitNoun}${itemNoun}`,
          `抓新增不变量：除了最左边固定公用的 1 ${unitNoun}${itemNoun}外，每多搭 1 个图形只新增 ${commonDiff} ${unitNoun}${itemNoun}！`,
          `总结通项规律：第 n 个图形需要 ${generalFormulaText} ${unitNoun}；当 n = ${queryN} 时，${queryCalcText}（${unitNoun}）`,
        ]
      : variant === 'square_dots'
        ? [
            `观察正方形点阵：第 1～${shownGroups} 个点阵点数依次为 ${seqPreview} ${unitNoun}`,
            `双视角看规律：横竖看是 n 行 n 列共 n² 个点；按拐角 L 形拆解是连续奇数相加 1 + 3 + 5 + … + (2n-1) = n²`,
            `代入求解第 ${queryN} 个点阵：${queryCalcText}（${unitNoun}）`,
          ]
        : [
            `观察阶梯三角形点阵：第 1～${shownGroups} 个点阵点数依次为 ${seqPreview} ${unitNoun}`,
            `每次新增第 k 列（多 k 个点）：总点数 = 1 + 2 + … + n = n × (n + 1) ÷ 2`,
            `代入求解第 ${queryN} 个点阵：${queryCalcText}（${unitNoun}）`,
          ];

  const fullAnswerText =
    variant === 'triangle_sticks' || variant === 'square_sticks'
      ? `观察前 ${shownGroups} 个图形（${seqPreview} ${unitNoun}）：第 1 个图形由最左侧 1 ${unitNoun}基础边加上 ${commonDiff} ${unitNoun}${itemNoun}组成，往后每增加 1 个图形都公用相邻的一条边，只需新增 ${commonDiff} ${unitNoun}${itemNoun}，因此第 n 个图形需要（${generalFormulaText}）${unitNoun}${itemNoun}；第 ${queryN} 个图形需要 ${queryCalcText} ${unitNoun}${itemNoun}。`
      : variant === 'square_dots'
        ? `观察正方形点阵：第 1、2、3、4 个图形分别是 1×1=1、2×2=4、3×3=9、4×4=16 个圆点（每次外围 L 形拐角新增 3、5、7… 个奇数点），第 n 个点阵共有 n² 个圆点，所以第 ${queryN} 个图形有 ${queryCalcText} 个圆点。`
        : `观察三角形点阵：第 n 个图形是从 1 加到 n 的阶梯和，根据配对公式 n×(n+1)÷2，第 ${queryN} 个图形共有 ${queryCalcText} 个圆点。`;

  return {
    mode: 'pattern_sequence',
    isValid: true,
    patternDetail: {
      variant,
      shownGroups,
      queryN,
      itemNoun,
      unitNoun,
      firstTerm,
      commonDiff,
      generalFormulaText,
      queryResult,
      queryCalcText,
      groups,
    },
    equationLines: eqLines,
    summaryText: `前 ${shownGroups} 图：${seqPreview} ｜ 通项：${generalFormulaText} ｜ 第 ${queryN} 图 = ${queryResult} ${unitNoun}`,
    fullAnswerText,
  };
}

/**
 * Continuous [0, 1] kinematic sampler for Engine 12: DATA_COORDS_3D.
 */
export function sampleDataCoords(
  params: DataCoordsParams,
  solution: DataCoordsSolution,
  rawProgress: number
): DataCoordsSample {
  const p = clamp(rawProgress, 0, 1);
  void params;

  if (solution.mode === 'mean_leveling' && solution.meanDetail) {
    const md = solution.meanDetail;

    if (md.subMode === 'probability_bucket' && solution.probDetail) {
      const pd = solution.probDetail;
      const bucketMixRatio = smoothWindow(p, 0.08, 0.55);
      const leveledFlash = p >= 0.8;
      let phaseLabel = `观察球桶：共 ${pd.totalBalls} 个球`;
      if (p >= 0.8) {
        phaseLabel = pd.isEqualLikelihood
          ? `数量比 ${pd.ratioText}，摸出可能性相等`
          : `摸到${pd.mostLikelyLabel}可能性最大（${pd.items[0]?.fraction.text ?? ''}）`;
      } else if (p > 0.1) {
        phaseLabel = `摇匀对比各色数量比：${pd.ratioText}`;
      }

      return {
        progress: p,
        phaseLabel,
        targetLineRatio: smoothWindow(p, 0.25, 0.65),
        detachSurplusRatio: 0,
        flyTransferRatio: 0,
        leveledFlash,
        trendLineDrawRatio: 0,
        bucketMixRatio,
        colWalkRatio: 0,
        rowWalkRatio: 0,
        compassSweepRatio: 0,
        rayExtendRatio: 0,
        targetBeaconFlash: false,
        groupRevealFloat: 0,
        revealedGroupCount: 0,
        activeDeltaFlashGroup: 0,
        formulaBannerReveal: false,
      };
    }

    const targetLineRatio = smoothWindow(p, 0.08, 0.34);
    const detachSurplusRatio = smoothWindow(p, 0.32, 0.5);
    const flyTransferRatio = smoothWindow(p, 0.46, 0.88);
    const leveledFlash = p >= 0.88;
    const trendLineDrawRatio = md.showTrendLine ? smoothWindow(p, 0.15, 0.72) : 0;

    let phaseLabel = `${md.datasetTitle}（最高 ${md.maxVal}，最低 ${md.minVal}）`;
    if (leveledFlash) {
      phaseLabel = `移多补少齐平！平均数 = ${formatNumber(md.meanValue)} ${md.unitLabel}`;
    } else if (p >= 0.46 && md.surplusTotal > 0) {
      phaseLabel = `移多补少飞行中：共搬运 ${formatNumber(md.surplusTotal)} ${md.unitLabel}填补缺口…`;
    } else if (p >= 0.1) {
      phaseLabel = `拉出目标平均线：${formatNumber(md.meanValue)} ${md.unitLabel}`;
    }

    return {
      progress: p,
      phaseLabel,
      targetLineRatio,
      detachSurplusRatio,
      flyTransferRatio,
      leveledFlash,
      trendLineDrawRatio,
      bucketMixRatio: 0,
      colWalkRatio: 0,
      rowWalkRatio: 0,
      compassSweepRatio: 0,
      rayExtendRatio: 0,
      targetBeaconFlash: false,
      groupRevealFloat: 0,
      revealedGroupCount: 0,
      activeDeltaFlashGroup: 0,
      formulaBannerReveal: false,
    };
  }

  if (solution.mode === 'coords_direction' && solution.coordsDetail) {
    const cd = solution.coordsDetail;
    const colWalkRatio = smoothWindow(p, 0.08, 0.48);
    const rowWalkRatio = smoothWindow(p, 0.5, 0.88);
    const compassSweepRatio = smoothWindow(p, 0.08, 0.48);
    const rayExtendRatio = smoothWindow(p, 0.5, 0.88);
    const targetBeaconFlash = p >= 0.88;

    let phaseLabel =
      cd.subMode === 'grid_pair_path'
        ? `起点【${cd.originLabel}】(${cd.startCol}, ${cd.startRow})`
        : `观测中心【${cd.originLabel}】：上北下南、左西右东`;

    if (targetBeaconFlash) {
      phaseLabel =
        cd.subMode === 'grid_pair_path'
          ? `锁定终点【${cd.destinationLabel}】数对 (${cd.targetCol}, ${cd.targetRow})！`
          : `锁定【${cd.destinationLabel}】：${cd.bearingText} ${formatNumber(cd.bearingDistanceM)} 米！`;
    } else if (p >= 0.5) {
      phaseLabel =
        cd.subMode === 'grid_pair_path'
          ? `后看行：沿第 ${cd.targetCol} 列走到第 ${cd.targetRow} 行`
          : `按比例尺延伸距离射线：${formatNumber(rayExtendRatio * cd.bearingDistanceM, 0)}/${formatNumber(cd.bearingDistanceM)} 米`;
    } else if (p >= 0.08) {
      phaseLabel =
        cd.subMode === 'grid_pair_path'
          ? `先看列：从第 ${cd.startCol} 列数到第 ${cd.targetCol} 列`
          : `罗盘旋转量角：从正${cd.baseDirection}偏${cd.turnDirection} ${formatNumber(compassSweepRatio * cd.bearingAngleDeg, 0)}°`;
    }

    return {
      progress: p,
      phaseLabel,
      targetLineRatio: 0,
      detachSurplusRatio: 0,
      flyTransferRatio: 0,
      leveledFlash: false,
      trendLineDrawRatio: 0,
      bucketMixRatio: 0,
      colWalkRatio,
      rowWalkRatio,
      compassSweepRatio,
      rayExtendRatio,
      targetBeaconFlash,
      groupRevealFloat: 0,
      revealedGroupCount: 0,
      activeDeltaFlashGroup: 0,
      formulaBannerReveal: false,
    };
  }

  // 3) pattern_sequence
  const pd = solution.patternDetail!;
  const groupRevealFloat = 1 + smoothWindow(p, 0.05, 0.78) * (pd.shownGroups - 1);
  const revealedGroupCount = Math.min(
    pd.shownGroups,
    Math.max(1, Math.floor(groupRevealFloat + 0.02))
  );
  const activeDeltaFlashGroup = p < 0.12 ? 1 : revealedGroupCount;
  const formulaBannerReveal = p >= 0.82;

  let phaseLabel = `第 1 个图形：${pd.groups[0]?.count ?? 1} ${pd.unitNoun}${pd.itemNoun}`;
  if (formulaBannerReveal) {
    phaseLabel = `通项规律：${pd.generalFormulaText} ⇒ 第 ${pd.queryN} 图 = ${pd.queryResult} ${pd.unitNoun}`;
  } else if (revealedGroupCount >= 2) {
    const g = pd.groups[revealedGroupCount - 1];
    phaseLabel = `递推第 ${g.groupIndex} 图：新增 +${g.addedDelta} ${pd.unitNoun}，共 ${g.count} ${pd.unitNoun}`;
  }

  return {
    progress: p,
    phaseLabel,
    targetLineRatio: 0,
    detachSurplusRatio: 0,
    flyTransferRatio: 0,
    leveledFlash: false,
    trendLineDrawRatio: 0,
    bucketMixRatio: 0,
    colWalkRatio: 0,
    rowWalkRatio: 0,
    compassSweepRatio: 0,
    rayExtendRatio: 0,
    targetBeaconFlash: false,
    groupRevealFloat,
    revealedGroupCount,
    activeDeltaFlashGroup,
    formulaBannerReveal,
  };
}

/**
 * Generates step-by-step SolutionStep[] walkthrough script for Engine 12: DATA_COORDS_3D.
 */
export function buildDataCoordsScript(
  params: DataCoordsParams,
  givenSolution?: DataCoordsSolution,
  itemId = 'data_coords'
): SolutionStep[] {
  const sol = givenSolution ?? solveDataCoords(params);

  // 1) mean_leveling
  if (sol.mode === 'mean_leveling' && sol.meanDetail) {
    const md = sol.meanDetail;

    if (md.subMode === 'probability_bucket' && sol.probDetail) {
      const pd = sol.probDetail;
      return finalizeDrafts(itemId, [
        {
          title: '清点桶内各色球数量',
          text: `先看透明摸球桶：桶里一共有 ${pd.totalBalls} 个大小材质完全相同的小球，其中${pd.items.map((it) => `${it.label} ${it.count} 个`).join('、')}。`,
          formula: `${pd.items.map((it) => it.count).join(' + ')} = ${pd.totalBalls}（个）`,
          camera: 'iso_45',
          from: 0,
          to: 0.25,
          moveMs: 1100,
          spotlight: {
            tone: 'focus',
            equationLines: [0],
            revealEquationLines: 1,
          },
        },
        {
          title: '对比数量比与各自占比',
          text: `摇匀小球后观察右侧对比柱：各色球的数量最简比是 ${pd.ratioText}，${pd.items.map((it) => `${it.label}占总数的 ${it.fraction.text}`).join('，')}。`,
          formula: `数量比 = ${pd.ratioText}`,
          camera: 'iso_45',
          from: 0.25,
          to: 0.68,
          moveMs: 1150,
          keyMoment: true,
          spotlight: {
            tone: 'focus',
            event: true,
            equationLines: [1],
            revealEquationLines: 2,
          },
        },
        {
          title: '判断摸出可能性大小',
          final: true,
          text: `数量越多摸出可能性越大！摸出${pd.mostLikelyLabel}可能性最大，${pd.leastLikelyLabel}可能性最小！`,
          formula: sol.summaryText,
          camera: 'iso_45',
          from: 0.68,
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

    const donorCells: SpotlightCell[] = md.values.flatMap((v, col) =>
      v > md.meanValue ? [{ row: 0, col, tone: 'focus' as const }] : []
    );
    const allOkCells: SpotlightCell[] = md.values.map((_, col) => ({
      row: 0,
      col,
      tone: 'ok' as const,
    }));

    return finalizeDrafts(itemId, [
      {
        title: '立起原始 3D 统计柱',
        text: `桌面上立起 ${md.count} 根 3D 积木柱：${md.labels.map((l, i) => `${l} ${md.values[i]} ${md.unitLabel}`).join('，')}。最高是 ${md.maxVal} ${md.unitLabel}，最低只有 ${md.minVal} ${md.unitLabel}，高低参差不齐！`,
        formula: `原始数据：${md.values.join('，')}（${md.unitLabel}）`,
        camera: 'iso_45',
        from: 0,
        to: 0.12,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          cells: [
            { row: 0, col: md.maxIndex, tone: 'focus' },
            { row: 0, col: md.minIndex, tone: 'bad' },
          ],
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: `拉出平均目标线 ${formatNumber(md.meanValue)}`,
        text: `平均数一定介于最小数 ${md.minVal} 和最大数 ${md.maxVal} 之间！拉出高度为 ${formatNumber(md.meanValue)} ${md.unitLabel}的红色水平基准线，高出红线的橙色积木一共多出 ${formatNumber(md.surplusTotal)} ${md.unitLabel}！`,
        formula: `目标高度 = ${formatNumber(md.meanValue)} ${md.unitLabel}（多出 ${formatNumber(md.surplusTotal)} ${md.unitLabel}）`,
        camera: 'side_low',
        from: 0.12,
        to: 0.45,
        moveMs: 1150,
        keyMoment: true,
        spotlight: {
          tone: 'focus',
          crease: true,
          cells: donorCells,
          equationLines: [1],
          revealEquationLines: 2,
        },
      },
      {
        title: '移多补少空中飞块填平',
        text: `看！高出红线的 ${formatNumber(md.surplusTotal)} ${md.unitLabel}橙色积木自动飞起，精准落入低于红线的缺口里，${md.count} 根柱子瞬间齐平在高度 ${formatNumber(md.meanValue)}！`,
        formula: `移多补少：多出的 ${formatNumber(md.surplusTotal)} = 缺少的 ${formatNumber(md.surplusTotal)}`,
        camera: 'iso_45',
        from: 0.45,
        to: 0.84,
        moveMs: 1450,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          cells: allOkCells,
          equationLines: [1],
          revealEquationLines: 2,
        },
      },
      {
        title: '总数 ÷ 份数验证结论',
        final: true,
        text: `移多补少齐平验证无误！总数 ${md.totalSum} 除以 ${md.count} 份，平均数是 ${formatNumber(md.meanValue)} ${md.unitLabel}！`,
        formula: `(${md.values.join(' + ')}) ÷ ${md.count} = ${md.totalSum} ÷ ${md.count} = ${formatNumber(md.meanValue)}（${md.unitLabel}）`,
        camera: 'iso_45',
        from: 0.84,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          event: true,
          cells: allOkCells,
          equationLines: [sol.equationLines.length - 1],
          revealEquationLines: sol.equationLines.length,
        },
      },
    ]);
  }

  // 2) coords_direction
  if (sol.mode === 'coords_direction' && sol.coordsDetail) {
    const cd = sol.coordsDetail;
    if (cd.subMode === 'grid_pair_path') {
      return finalizeDrafts(itemId, [
        {
          title: '认清列与行（先列后行）',
          text: `在 3D 城市网格沙盘上，竖排从左往右叫“列”，横排从前往后叫“行”。起点【${cd.originLabel}】在第 ${cd.startCol} 列、第 ${cd.startRow} 行，记作数对 (${cd.startCol}, ${cd.startRow})。`,
          formula: `${cd.originLabel} = (${cd.startCol}, ${cd.startRow})`,
          camera: 'top_ortho',
          from: 0,
          to: 0.12,
          moveMs: 1100,
          spotlight: {
            tone: 'focus',
            cells: [{ row: cd.startRow, col: cd.startCol, tone: 'focus' }],
            equationLines: [0, 1],
            revealEquationLines: 2,
          },
        },
        {
          title: `先看列：走到第 ${cd.targetCol} 列`,
          text: `记住口诀“先列后行”！第一步先沿水平列号方向移动 ${Math.abs(cd.deltaCol)} 格，对准第 ${cd.targetCol} 列，数对的第一个数锁定为 ${cd.targetCol}！`,
          formula: `第 1 个数（列）= ${cd.targetCol}`,
          camera: 'iso_45',
          from: 0.12,
          to: 0.49,
          moveMs: 1150,
          keyMoment: true,
          spotlight: {
            tone: 'focus',
            walked: true,
            cells: [{ row: cd.startRow, col: cd.targetCol, tone: 'focus' }],
            equationLines: [1],
            revealEquationLines: 2,
          },
        },
        {
          title: `后看行：锁定 (${cd.targetCol}, ${cd.targetRow})`,
          final: true,
          text: `先列后行精准定位，终点${cd.destinationLabel}在第 ${cd.targetCol} 列、第 ${cd.targetRow} 行！`,
          formula: `${cd.destinationLabel} = (${cd.targetCol}, ${cd.targetRow})`,
          camera: 'top_ortho',
          from: 0.49,
          to: 1,
          moveMs: 1250,
          keyMoment: true,
          spotlight: {
            tone: 'ok',
            event: true,
            cells: [{ row: cd.targetRow, col: cd.targetCol, tone: 'ok' }],
            equationLines: [2],
            revealEquationLines: 3,
          },
        },
      ]);
    }

    // compass_bearing
    return finalizeDrafts(itemId, [
      {
        title: `以【${cd.originLabel}】立十字罗盘`,
        text: `确定位置必须先找准观测点！在【${cd.originLabel}】中心立起“上北下南、左西右东”3D 指南针罗盘，对准起始基准方向：正${cd.baseDirection}。`,
        formula: `观测点：${cd.originLabel}（基准正${cd.baseDirection}）`,
        camera: 'top_ortho',
        from: 0,
        to: 0.12,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          equationLines: [0],
          revealEquationLines: 1,
        },
      },
      {
        title: `旋转量角扇区：${cd.bearingText}`,
        text: `紧盯金色量角扇区：从正${cd.baseDirection}方向朝正${cd.turnDirection}方向旋转 ${cd.bearingAngleDeg}°，精准标出方位角【${cd.bearingText}】！`,
        formula: `方向角：${cd.bearingText}（即 ${cd.altBearingText}）`,
        camera: 'top_ortho',
        from: 0.12,
        to: 0.49,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'focus',
          walked: true,
          equationLines: [1],
          revealEquationLines: 2,
        },
      },
      {
        title: `按比例尺量出 ${formatNumber(cd.bearingDistanceM)} 米`,
        final: true,
        text: `终点在${cd.bearingText}方向 ${formatNumber(cd.bearingDistanceM)} 米处，反向观测则是${cd.reverseBearingText}！`,
        formula: `${cd.bearingText}，距离 ${formatNumber(cd.unitSegments)} × ${formatNumber(cd.scaleMPerUnit)} = ${formatNumber(cd.bearingDistanceM)} 米`,
        camera: 'iso_45',
        from: 0.49,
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

  // 3) pattern_sequence
  const pd = sol.patternDetail!;
  return finalizeDrafts(itemId, [
    {
      title: `摆出第 1 个基础图形（${pd.firstTerm} ${pd.unitNoun}）`,
      text: `先看左起第 1 个基础模型：一共用了 ${pd.firstTerm} ${pd.unitNoun}${pd.itemNoun}。接下来重点盯住每次往右扩建时“新亮起的绿色${pd.itemNoun}”有几${pd.unitNoun}！`,
      formula: `第 1 图 = ${pd.firstTerm} ${pd.unitNoun}`,
      camera: 'iso_45',
      from: 0,
      to: 0.14,
      moveMs: 1100,
      spotlight: {
        tone: 'focus',
        faceIds: [1],
        equationLines: [0],
        revealEquationLines: 1,
      },
    },
    {
      title: `递推第 2～${pd.shownGroups} 图抓新增规律`,
      text:
        pd.commonDiff !== null
          ? `依次点亮第 2、3、${pd.shownGroups} 个图形：每多搭 1 个图形，中间那条边都是公用的，每次只新增绿色高亮的 ${pd.commonDiff} ${pd.unitNoun}${pd.itemNoun}！数列依次是 ${pd.groups.map((g) => g.count).join('、')}！`
          : `依次点亮第 2、3、${pd.shownGroups} 个点阵：新增绿色外层依次添上 ${pd.groups.slice(1).map((g) => `+${g.addedDelta}`).join('、')} 个圆点，总点数依次是 ${pd.groups.map((g) => g.count).join('、')}！`,
      formula: pd.groups.map((g) => `图${g.groupIndex}:${g.count}`).join(' → '),
      camera: 'top_ortho',
      from: 0.14,
      to: 0.78,
      moveMs: 1550,
      keyMoment: true,
      spotlight: {
        tone: 'ok',
        event: true,
        faceIds: pd.groups.map((g) => g.groupIndex),
        equationLines: [0, 1],
        revealEquationLines: 2,
      },
    },
    {
      title: `写出通项算第 ${pd.queryN} 个图形`,
      final: true,
      text: `代入规律通项公式，第 ${pd.queryN} 个图形一共需要 ${pd.queryResult} ${pd.unitNoun}${pd.itemNoun}！`,
      formula: `第 n 图 = ${pd.generalFormulaText} ⇒ n=${pd.queryN} 时为 ${pd.queryCalcText}（${pd.unitNoun}）`,
      camera: 'iso_45',
      from: 0.78,
      to: 1,
      moveMs: 1200,
      keyMoment: true,
      spotlight: {
        tone: 'ok',
        event: true,
        faceIds: [pd.shownGroups],
        equationLines: [2],
        revealEquationLines: 3,
      },
    },
  ]);
}

export function buildDataCoordsScriptObject(
  params: DataCoordsParams,
  givenSolution?: DataCoordsSolution,
  itemId = 'data_coords'
): SolutionScript {
  const sol = givenSolution ?? solveDataCoords(params);
  const steps = buildDataCoordsScript(params, sol, itemId);
  return {
    key: `${itemId}|${sol.mode}|${sol.summaryText}`,
    steps,
    answerText: steps.length > 0 ? steps[steps.length - 1].text : sol.fullAnswerText,
  };
}

/* ============================================================================
 * ENGINE 13: UNIVERSAL_MATH_3D
 * (终极兜底王牌：万能可组合 3D 数学原语舞台 —— 覆盖全学段长尾与综合应用题)
 * ============================================================================ */

export type UniversalArchetype =
  | 'tea_scheduling'
  | 'pancake_optim'
  | 'pairing_handshake'
  | 'tiered_discount'
  | 'gcd_lcm_tiling'
  | 'age_invariant'
  | 'custom_declarative';

export interface UniversalBarSegment {
  label: string;
  value: number;
  color: string;
}

export interface UniversalBarSpec {
  id: string;
  label: string;
  value: number;
  unit: string;
  color: string;
  /** Row index on the 3D workbench (0, 1, 2, ...) */
  row: number;
  /** Optional starting offset along X (e.g., Gantt parallel start time in tea/pancake scheduling!) */
  startOffset?: number;
  /** Optional multi-color sub-segments (e.g., tiered taxi fare, serial vs parallel tasks) */
  segments?: UniversalBarSegment[];
  /** Optional vertical reference marker on this row */
  targetMarkerValue?: number;
  targetMarkerLabel?: string;
}

export interface UniversalNodeSpec {
  id: string;
  label: string;
  subLabel?: string;
  /** World X coordinate in [-2.6, 2.6] */
  x: number;
  /** World Y elevation (defaults to 0.34) */
  y?: number;
  /** World Z coordinate in [-1.5, 1.5] */
  z: number;
  color: string;
  group?: string;
}

export interface UniversalLinkSpec {
  id: string;
  fromId: string;
  toId: string;
  label?: string;
  color?: string;
  arcHeight?: number;
  dashed?: boolean;
}

export interface UniversalGridSpec {
  id: string;
  widthLength: number;
  heightLength: number;
  tileWidth: number;
  tileHeight: number;
  unit: string;
  mode: 'gcd_cut' | 'lcm_assemble' | 'matrix_group';
  tileColor?: string;
  accentColor?: string;
}

export interface UniversalStepSnapshot {
  id: string;
  title: string;
  text: string;
  formula?: string;
  camera?: CameraPreset;
  /** Primitive IDs visible at this step (omit = all primitives visible) */
  visibleIds?: string[];
  /** Primitive IDs flashing with StageSpotlight at this step */
  highlightIds?: string[];
  /** Dynamic value morphing overrides for bars at this step */
  barValueOverrides?: Record<string, number>;
  /** [0, 1] fraction of gridTiles placed on the floor at this step */
  gridRevealRatio?: number;
  tone?: SpotlightTone;
  keyMoment?: boolean;
  final?: boolean;
}

export interface UniversalMathParams {
  mode?: string;
  archetype?: UniversalArchetype;
  title?: string;
  titleOverride?: string;
  unitLabel?: string;

  // ---- Archetype 1: tea_scheduling (四上《沏茶问题》并行时间统筹) ----
  washKettleMin?: number;
  boilWaterMin?: number;
  washCupMin?: number;
  findTeaMin?: number;
  brewTeaMin?: number;

  // ---- Archetype 2: pancake_optim (四上《烙饼问题》交替统筹) ----
  pancakeCount?: number;
  minsPerSide?: number;
  panCapacity?: number;

  // ---- Archetype 3: pairing_handshake (三上搭配 m×n / 六上单循环握手 n(n-1)/2) ----
  isHandshakeCycle?: boolean;
  groupACount?: number;
  groupBCount?: number;
  groupALabel?: string;
  groupBLabel?: string;

  // ---- Archetype 4: tiered_discount (五上分段计费 / 六上购物满减打折) ----
  tripKm?: number;
  baseKm?: number;
  baseFare?: number;
  perExtraKmFare?: number;
  subType?: string;
  originalPrice?: number;
  discountRate?: number;
  fullEvery?: number;
  minusAmount?: number;
  everyFull?: boolean;
  buyM?: number;
  freeN?: number;
  quantity?: number;
  unitPrice?: number;

  // ---- Archetype 5: gcd_lcm_tiling (五下最大公因数裁砖 / 最小公倍数拼正方形) ----
  isLcmMode?: boolean;
  rectLength?: number;
  rectWidth?: number;

  // ---- Archetype 6: age_invariant (年龄差不变倍比复合题) ----
  childAgeNow?: number;
  parentAgeNow?: number;
  targetMultiple?: number;

  // ---- Declarative Primitives & Cloud Solution Passthrough (Engine 13 Universal Override) ----
  bars?: UniversalBarSpec[];
  nodes?: UniversalNodeSpec[];
  links?: UniversalLinkSpec[];
  gridTiles?: UniversalGridSpec;
  stepSnapshots?: UniversalStepSnapshot[];
  finalAnswer?: number;
  finalAnswerText?: string;
  savedAmount?: number;
  expression?: string;
  equationLines?: string[];
  summaryText?: string;
  fullAnswerText?: string;
}

export interface UniversalMathSolution {
  archetype: UniversalArchetype;
  isValid: boolean;
  title: string;
  bars: UniversalBarSpec[];
  nodes: UniversalNodeSpec[];
  links: UniversalLinkSpec[];
  gridTiles?: UniversalGridSpec;
  stepSnapshots: UniversalStepSnapshot[];
  /** Maps every string primitive ID -> 1-based integer ID for SolutionSpotlight.faceIds */
  idToNumericMap: Record<string, number>;
  numericToIdMap: Record<number, string>;
  equationLines: string[];
  summaryText: string;
  fullAnswerText: string;
  finalAnswer?: number;
  finalAnswerText?: string;
}

export interface UniversalMathSample {
  progress: number;
  phaseLabel: string;
  activeStepIndex: number;
  prevStepIndex: number;
  stepLerpT: number;
  visibleIds: string[];
  highlightIds: string[];
  interpolatedBarValues: Record<string, number>;
  linkDrawRatio: number;
  gridTileRevealRatio: number;
}

export const DEFAULT_UNIVERSAL_MATH_PRESETS: Record<UniversalArchetype, UniversalMathParams> = {
  tea_scheduling: {
    archetype: 'tea_scheduling',
    washKettleMin: 1,
    boilWaterMin: 8,
    washCupMin: 2,
    findTeaMin: 1,
    brewTeaMin: 1,
  },
  pancake_optim: {
    archetype: 'pancake_optim',
    pancakeCount: 3,
    minsPerSide: 3,
    panCapacity: 2,
  },
  pairing_handshake: {
    archetype: 'pairing_handshake',
    isHandshakeCycle: false,
    groupACount: 2,
    groupBCount: 3,
    groupALabel: '上装',
    groupBLabel: '下装',
  },
  tiered_discount: {
    archetype: 'tiered_discount',
    tripKm: 8,
    baseKm: 3,
    baseFare: 10,
    perExtraKmFare: 2,
  },
  gcd_lcm_tiling: {
    archetype: 'gcd_lcm_tiling',
    isLcmMode: false,
    rectLength: 18,
    rectWidth: 12,
  },
  age_invariant: {
    archetype: 'age_invariant',
    childAgeNow: 8,
    parentAgeNow: 32,
    targetMultiple: 3,
  },
  custom_declarative: {
    archetype: 'custom_declarative',
    titleOverride: '买4送1促销与八折对比决策',
    bars: [
      {
        id: 'bar_orig',
        label: '原价买5瓶',
        value: 50,
        unit: '元',
        color: '#64748b',
        row: 0,
      },
      {
        id: 'bar_gift',
        label: '甲店买4送1',
        value: 40,
        unit: '元',
        color: '#2563eb',
        row: 1,
        segments: [
          { label: '付4瓶40元', value: 40, color: '#2563eb' },
          { label: '送1瓶(0元)', value: 0.01, color: '#10b981' },
        ],
      },
      {
        id: 'bar_disc',
        label: '乙店全场8.5折',
        value: 42.5,
        unit: '元',
        color: '#f59e0b',
        row: 2,
      },
    ],
    stepSnapshots: [
      {
        id: 'snap_1',
        title: '看原价基准',
        text: '每瓶果汁原价 10 元，要买 5 瓶，原价总额是 10 × 5 = 50 元。',
        formula: '原价：10 × 5 = 50（元）',
        visibleIds: ['bar_orig'],
        highlightIds: ['bar_orig'],
        tone: 'focus',
      },
      {
        id: 'snap_2',
        title: '算甲店买4送1',
        text: '甲店“买 4 送 1”：拿到 5 瓶只需付 4 瓶的钱，10 × 4 = 40 元（相当于打八折）！',
        formula: '甲店：10 × 4 = 40（元）',
        visibleIds: ['bar_orig', 'bar_gift'],
        highlightIds: ['bar_gift'],
        tone: 'ok',
        keyMoment: true,
      },
      {
        id: 'snap_3',
        title: '对比乙店选最优',
        text: '乙店打 8.5 折需 50 × 0.85 = 42.5 元；对比 3D 价格条，40 元 < 42.5 元，去甲店更划算，省 2.5 元！',
        formula: '40 元 < 42.5 元 ⇒ 选甲店更省钱',
        visibleIds: ['bar_orig', 'bar_gift', 'bar_disc'],
        highlightIds: ['bar_gift', 'bar_disc'],
        tone: 'ok',
        keyMoment: true,
        final: true,
      },
    ],
  },
};

function attachNumericMaps(
  bars: UniversalBarSpec[],
  nodes: UniversalNodeSpec[],
  links: UniversalLinkSpec[],
  gridTiles?: UniversalGridSpec
): {
  idToNumericMap: Record<string, number>;
  numericToIdMap: Record<number, string>;
} {
  const idToNumericMap: Record<string, number> = {};
  const numericToIdMap: Record<number, string> = {};
  let nextId = 1;
  const register = (id: string) => {
    if (!idToNumericMap[id]) {
      idToNumericMap[id] = nextId;
      numericToIdMap[nextId] = id;
      nextId++;
    }
  };
  bars.forEach((b) => register(b.id));
  nodes.forEach((n) => register(n.id));
  links.forEach((l) => register(l.id));
  if (gridTiles) register(gridTiles.id);
  return { idToNumericMap, numericToIdMap };
}

export interface ParsedMathExpressionStep {
  left: number;
  op: '+' | '-' | '×' | '÷';
  right: number;
  result: number;
  text: string;
}

export interface ParsedMathExpressionResult {
  prettyExpression: string;
  operands: number[];
  steps: ParsedMathExpressionStep[];
  value: number;
}

type ExprToken =
  | { kind: 'num'; value: number; raw: string }
  | { kind: 'op'; op: '+' | '-' | '*' | '/' }
  | { kind: 'paren'; paren: '(' | ')' };

/**
 * Safe, deterministic recursive-descent arithmetic expression evaluator (zero eval/Function).
 * Supports +, -, *, ×, /, ÷, (, ), integers, and decimals, plus optional `lhs = rhs` equations.
 */
export function evaluateMathExpression(rawInput: string): ParsedMathExpressionResult | null {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Handle "9 + 6 = 15", "12 × 14 = ?", or "总人数 = 12 * 14" by picking the side with operators (or first valid side)
  const eqParts = trimmed
    .split(/[=＝]/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && !/^[?？]+$/.test(p));
  if (eqParts.length === 0) return null;

  const hasOperatorCue = (s: string) => /[+\-*×✕✖·/÷／−—－＋]/.test(s);
  const candidateRaw = eqParts.find(hasOperatorCue) ?? eqParts[0];

  // Strip trailing unit words if attached (e.g. "12 * 14 (人)" or "12 * 14 人") while keeping parentheses around numbers
  const strippedUnit = candidateRaw
    .replace(/\s*[（(][^\d()+*\-×/÷.]+[)）]\s*$/u, '')
    .replace(/[^\d.)）\s]+$/u, '')
    .replace(/^[^\d(（+\-−－\s]+/u, '')
    .trim();
  if (!strippedUnit) return null;

  const normalized = strippedUnit
    .replace(/[×✕✖·]/g, '*')
    .replace(/[÷／]/g, '/')
    .replace(/[−—－]/g, '-')
    .replace(/[＋]/g, '+')
    .replace(/[（【[]/g, '(')
    .replace(/[）】\]]/g, ')')
    .replace(/\s+/g, '');

  if (!normalized || /[^0-9.+\-*/()]/.test(normalized)) {
    return null;
  }

  const tokens: ExprToken[] = [];
  let idx = 0;
  while (idx < normalized.length) {
    const ch = normalized[idx];
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let end = idx;
      let dotCount = 0;
      while (end < normalized.length && ((normalized[end] >= '0' && normalized[end] <= '9') || normalized[end] === '.')) {
        if (normalized[end] === '.') dotCount++;
        end++;
      }
      if (dotCount > 1) return null;
      const rawNum = normalized.slice(idx, end);
      const parsedVal = Number(rawNum);
      if (!Number.isFinite(parsedVal)) return null;
      tokens.push({ kind: 'num', value: parsedVal, raw: rawNum });
      idx = end;
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      tokens.push({ kind: 'op', op: ch });
      idx++;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ kind: 'paren', paren: ch });
      idx++;
      continue;
    }
    return null;
  }

  if (tokens.length === 0) return null;

  const operands: number[] = [];
  const steps: ParsedMathExpressionStep[] = [];
  let cursor = 0;
  let aborted = false;

  const opDisplayMap: Record<'+' | '-' | '*' | '/', '+' | '-' | '×' | '÷'> = {
    '+': '+',
    '-': '-',
    '*': '×',
    '/': '÷',
  };

  const parseExpr = (): number => {
    let val = parseTerm();
    while (!aborted && cursor < tokens.length) {
      const tok = tokens[cursor];
      if (tok.kind === 'op' && (tok.op === '+' || tok.op === '-')) {
        cursor++;
        const rhs = parseTerm();
        if (aborted) return NaN;
        const nextVal = Number((tok.op === '+' ? val + rhs : val - rhs).toFixed(8));
        const sym = opDisplayMap[tok.op];
        steps.push({
          left: val,
          op: sym,
          right: rhs,
          result: nextVal,
          text: `${formatNumber(val, 4)} ${sym} ${formatNumber(rhs, 4)} = ${formatNumber(nextVal, 4)}`,
        });
        val = nextVal;
      } else {
        break;
      }
    }
    return val;
  };

  const parseTerm = (): number => {
    let val = parseFactor();
    while (!aborted && cursor < tokens.length) {
      const tok = tokens[cursor];
      if (tok.kind === 'op' && (tok.op === '*' || tok.op === '/')) {
        cursor++;
        const rhs = parseFactor();
        if (aborted) return NaN;
        if (tok.op === '/' && Math.abs(rhs) < 1e-12) {
          aborted = true;
          return NaN;
        }
        const nextVal = Number((tok.op === '*' ? val * rhs : val / rhs).toFixed(8));
        const sym = opDisplayMap[tok.op];
        steps.push({
          left: val,
          op: sym,
          right: rhs,
          result: nextVal,
          text: `${formatNumber(val, 4)} ${sym} ${formatNumber(rhs, 4)} = ${formatNumber(nextVal, 4)}`,
        });
        val = nextVal;
      } else {
        break;
      }
    }
    return val;
  };

  const parseFactor = (): number => {
    if (cursor >= tokens.length) {
      aborted = true;
      return NaN;
    }
    const tok = tokens[cursor];
    if (tok.kind === 'op' && (tok.op === '+' || tok.op === '-')) {
      cursor++;
      const inner = parseFactor();
      return tok.op === '-' ? -inner : inner;
    }
    if (tok.kind === 'paren' && tok.paren === '(') {
      cursor++;
      const inner = parseExpr();
      if (cursor >= tokens.length || tokens[cursor].kind !== 'paren' || (tokens[cursor] as { kind: 'paren'; paren: string }).paren !== ')') {
        aborted = true;
        return NaN;
      }
      cursor++;
      return inner;
    }
    if (tok.kind === 'num') {
      cursor++;
      operands.push(tok.value);
      return tok.value;
    }
    aborted = true;
    return NaN;
  };

  const resultVal = parseExpr();
  if (aborted || cursor !== tokens.length || !Number.isFinite(resultVal)) {
    return null;
  }

  const prettyParts: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'num') {
      prettyParts.push(formatNumber(t.value, 4));
    } else if (t.kind === 'paren') {
      prettyParts.push(t.paren);
    } else {
      const prev = i > 0 ? tokens[i - 1] : null;
      const isUnary = !prev || (prev.kind === 'paren' && prev.paren === '(') || prev.kind === 'op';
      prettyParts.push(isUnary ? t.op : ` ${opDisplayMap[t.op]} `);
    }
  }

  return {
    prettyExpression: prettyParts.join(''),
    operands,
    steps,
    value: Number(resultVal.toFixed(6)),
  };
}

/**
 * Deterministic solver & 3D primitive scene synthesizer for Engine 13: UNIVERSAL_MATH_3D.
 */
export function solveUniversalMath(params: UniversalMathParams): UniversalMathSolution {
  const hasDeclarativePrimitives = Boolean(
    (params.bars && params.bars.length > 0) ||
      (params.nodes && params.nodes.length > 0) ||
      (params.links && params.links.length > 0) ||
      params.gridTiles ||
      (params.stepSnapshots && params.stepSnapshots.length > 0)
  );

  const isExplicitCustomMode =
    params.mode === 'custom_primitives' ||
    params.mode === 'custom_declarative' ||
    params.archetype === 'custom_declarative';

  const hasExpressionParam =
    typeof params.expression === 'string' && params.expression.trim().length > 0;

  const isShoppingOrTieredCue =
    params.archetype === 'tiered_discount' ||
    params.subType === 'shopping_discount' ||
    typeof params.originalPrice === 'number' ||
    (typeof params.buyM === 'number' && params.buyM > 0);

  const normalizedModeAsArchetype = ((): UniversalArchetype | undefined => {
    if (params.archetype) return params.archetype;
    if (params.mode === 'custom_primitives' || params.mode === 'custom_declarative') {
      return 'custom_declarative';
    }
    if (params.mode === 'tea_scheduling' || params.mode === 'tea_schedule') {
      return 'tea_scheduling';
    }
    if (
      params.mode === 'pancake_optim' ||
      params.mode === 'pairing_handshake' ||
      params.mode === 'tiered_discount' ||
      params.mode === 'gcd_lcm_tiling' ||
      params.mode === 'age_invariant'
    ) {
      return params.mode;
    }
    return undefined;
  })();

  const archetype: UniversalArchetype = hasDeclarativePrimitives
    ? 'custom_declarative'
    : normalizedModeAsArchetype ??
      (isShoppingOrTieredCue
        ? 'tiered_discount'
        : hasExpressionParam ||
            typeof params.finalAnswer === 'number' ||
            Boolean(params.summaryText?.trim() || params.fullAnswerText?.trim() || (params.equationLines && params.equationLines.length > 0))
          ? 'custom_declarative'
          : 'tea_scheduling');

  // =========================================================================
  // 1) Custom Declarative Mode (Server / LLM / Custom Primitive Composition)
  // =========================================================================
  if ((archetype === 'custom_declarative' || isExplicitCustomMode) && hasDeclarativePrimitives) {
    const bars = params.bars ?? [];
    const nodes = params.nodes ?? [];
    const links = params.links ?? [];
    const gridTiles = params.gridTiles;
    const title =
      (params.titleOverride && params.titleOverride.trim()) ||
      (params.title && params.title.trim()) ||
      '万能 3D 数量关系组合推演';

    const allPrimIds = [
      ...bars.map((b) => b.id),
      ...nodes.map((n) => n.id),
      ...links.map((l) => l.id),
      ...(gridTiles ? [gridTiles.id] : []),
    ];
    const fallbackFormula =
      params.summaryText ||
      params.finalAnswerText ||
      (typeof params.finalAnswer === 'number'
        ? `结果 = ${formatNumber(params.finalAnswer)}${params.unitLabel ? `（${params.unitLabel}）` : ''}`
        : undefined);
    const fallbackText =
      params.fullAnswerText ||
      params.summaryText ||
      params.finalAnswerText ||
      (typeof params.finalAnswer === 'number'
        ? `计算结果为 ${formatNumber(params.finalAnswer)}${params.unitLabel ? ` ${params.unitLabel}` : ''}。`
        : title);

    const stepSnapshots: UniversalStepSnapshot[] =
      params.stepSnapshots && params.stepSnapshots.length > 0
        ? params.stepSnapshots
        : [
            {
              id: 'decl_1',
              title,
              text: fallbackText,
              formula: fallbackFormula,
              camera: 'iso_45',
              visibleIds: allPrimIds,
              highlightIds: bars.length > 0 ? [bars[bars.length - 1].id] : allPrimIds,
              tone: 'ok',
              keyMoment: true,
              final: true,
            },
          ];

    const { idToNumericMap, numericToIdMap } = attachNumericMaps(bars, nodes, links, gridTiles);
    const lastSnap = stepSnapshots[stepSnapshots.length - 1];
    const equationLines =
      params.equationLines && params.equationLines.length > 0
        ? params.equationLines
        : stepSnapshots.map((s) => s.formula ?? `${s.title}：${s.text}`);
    const summaryText =
      (params.summaryText && params.summaryText.trim()) ||
      (params.finalAnswerText && params.finalAnswerText.trim()) ||
      lastSnap.formula ||
      (typeof params.finalAnswer === 'number'
        ? `结果 = ${formatNumber(params.finalAnswer)}${params.unitLabel ? ` ${params.unitLabel}` : ''}`
        : lastSnap.title);
    const fullAnswerText =
      (params.fullAnswerText && params.fullAnswerText.trim()) ||
      lastSnap.text ||
      summaryText;

    return {
      archetype: 'custom_declarative',
      isValid: true,
      title,
      bars,
      nodes,
      links,
      gridTiles,
      stepSnapshots,
      idToNumericMap,
      numericToIdMap,
      equationLines,
      summaryText,
      fullAnswerText,
      ...(typeof params.finalAnswer === 'number' ? { finalAnswer: params.finalAnswer } : {}),
      ...(typeof params.finalAnswerText === 'string'
        ? { finalAnswerText: params.finalAnswerText }
        : {}),
    };
  }

  // =========================================================================
  // 2) Deterministic Arithmetic Expression Mode (`params.expression`)
  //    Never falls into default `tea_scheduling`!
  // =========================================================================
  if (!isShoppingOrTieredCue && hasExpressionParam) {
    const parsedExpr = evaluateMathExpression(params.expression!);
    if (parsedExpr) {
      const unit = (params.unitLabel && params.unitLabel.trim()) || '';
      const finalVal =
        typeof params.finalAnswer === 'number' && Number.isFinite(params.finalAnswer)
          ? params.finalAnswer
          : parsedExpr.value;
      const finalStr = formatNumber(finalVal, 4);
      const unitSuffixParen = unit ? `（${unit}）` : '';
      const unitSuffixSpace = unit ? ` ${unit}` : '';
      const title =
        (params.titleOverride && params.titleOverride.trim()) ||
        (params.title && params.title.trim()) ||
        `算式推演：${parsedExpr.prettyExpression}`;

      const inputColors = ['#3b82f6', '#f59e0b', '#8b5cf6', '#06b6d4'];
      const shownOperands = parsedExpr.operands.slice(0, 3);
      const bars: UniversalBarSpec[] = shownOperands.map((opVal, idx) => ({
        id: `bar_expr_in_${idx + 1}`,
        label: shownOperands.length === 1 ? '已知数量' : `已知条件${CIRCLED[idx] ?? idx + 1}`,
        value: Math.abs(opVal),
        unit,
        color: inputColors[idx % inputColors.length],
        row: idx,
      }));

      const isSimpleTwoAdd =
        parsedExpr.steps.length === 1 &&
        parsedExpr.steps[0].op === '+' &&
        parsedExpr.steps[0].left > 0 &&
        parsedExpr.steps[0].right > 0;

      const resultBarId = 'bar_expr_result';
      bars.push({
        id: resultBarId,
        label: `计算结果`,
        value: Math.abs(finalVal),
        unit,
        color: '#10b981',
        row: bars.length,
        ...(isSimpleTwoAdd
          ? {
              segments: [
                {
                  label: `${formatNumber(parsedExpr.steps[0].left, 4)}${unit}`,
                  value: parsedExpr.steps[0].left,
                  color: '#3b82f6',
                },
                {
                  label: `${formatNumber(parsedExpr.steps[0].right, 4)}${unit}`,
                  value: parsedExpr.steps[0].right,
                  color: '#f59e0b',
                },
              ],
            }
          : {}),
      });

      const inputBarIds = bars.slice(0, -1).map((b) => b.id);
      const allBarIds = bars.map((b) => b.id);

      const defaultSummary = `${parsedExpr.prettyExpression} = ${finalStr}${unitSuffixSpace}`;
      const summaryText =
        (params.summaryText && params.summaryText.trim()) ||
        (params.finalAnswerText && params.finalAnswerText.trim()) ||
        defaultSummary;

      const defaultFullAnswer =
        parsedExpr.steps.length > 1
          ? `按四则运算顺序逐步计算：${parsedExpr.steps.map((s) => s.text).join('，再算 ')}，最终得出 ${parsedExpr.prettyExpression} = ${finalStr}${unitSuffixParen}。`
          : `根据题意列式计算：${parsedExpr.prettyExpression} = ${finalStr}${unitSuffixParen}。`;
      const fullAnswerText =
        (params.fullAnswerText && params.fullAnswerText.trim()) || defaultFullAnswer;

      const equationLines =
        params.equationLines && params.equationLines.length > 0
          ? params.equationLines
          : parsedExpr.steps.length > 1
            ? [
                ...parsedExpr.steps.map((s, idx) => `第${idx + 1}步：${s.text}`),
                `综合算式：${parsedExpr.prettyExpression} = ${finalStr}${unitSuffixParen}`,
              ]
            : [`列式计算：${parsedExpr.prettyExpression} = ${finalStr}${unitSuffixParen}`];

      const stepSnapshots: UniversalStepSnapshot[] = [
        {
          id: 'expr_snap_1',
          title: '提取已知量并列出算式',
          text: `整理题干中的已知数量（${shownOperands.map((n) => formatNumber(n, 4)).join('、')}），列出算式：${parsedExpr.prettyExpression}。`,
          formula: `列式：${parsedExpr.prettyExpression}`,
          camera: 'iso_45',
          visibleIds: inputBarIds.length > 0 ? inputBarIds : allBarIds,
          highlightIds: inputBarIds.length > 0 ? inputBarIds : [resultBarId],
          tone: 'focus',
        },
        ...(parsedExpr.steps.length > 1
          ? [
              {
                id: 'expr_snap_mid',
                title: `先算第一步得 ${formatNumber(parsedExpr.steps[0].result, 4)}`,
                text: `遵循先括号、先乘除后加减法则，先算 ${parsedExpr.steps[0].text}。`,
                formula: parsedExpr.steps[0].text,
                camera: 'iso_45' as CameraPreset,
                visibleIds: inputBarIds.length > 0 ? inputBarIds : allBarIds,
                highlightIds: inputBarIds.slice(0, 2),
                tone: 'focus' as SpotlightTone,
                keyMoment: true,
              },
            ]
          : []),
        {
          id: 'expr_snap_final',
          title: `得出结果：${finalStr}${unitSuffixSpace}`,
          text:
            params.fullAnswerText && params.fullAnswerText.trim()
              ? params.fullAnswerText.trim()
              : `计算完成：${parsedExpr.prettyExpression} = ${finalStr}${unitSuffixParen}！`,
          formula: `${parsedExpr.prettyExpression} = ${finalStr}${unitSuffixParen}`,
          camera: 'iso_45',
          visibleIds: allBarIds,
          highlightIds: [resultBarId],
          tone: 'ok',
          keyMoment: true,
          final: true,
        },
      ];

      const { idToNumericMap, numericToIdMap } = attachNumericMaps(bars, [], []);
      return {
        archetype: 'custom_declarative',
        isValid: true,
        title,
        bars,
        nodes: [],
        links: [],
        stepSnapshots,
        idToNumericMap,
        numericToIdMap,
        equationLines,
        summaryText,
        fullAnswerText,
        finalAnswer: finalVal,
        finalAnswerText: `${finalStr}${unit}`,
      };
    }
  }

  // =========================================================================
  // Archetype 1: tea_scheduling (四上《沏茶时间统筹》)
  // =========================================================================
  if (archetype === 'tea_scheduling') {
    const tKettle = clampInt(params.washKettleMin ?? 1, 1, 5);
    const tBoil = clampInt(params.boilWaterMin ?? 8, 4, 15);
    const tCup = clampInt(params.washCupMin ?? 2, 1, 6);
    const tTea = clampInt(params.findTeaMin ?? 1, 1, 5);
    const tBrew = clampInt(params.brewTeaMin ?? 1, 1, 5);

    const parallelSubSum = tCup + tTea;
    const waitSpan = Math.max(tBoil, parallelSubSum);
    const savedMin = Math.min(tBoil, parallelSubSum);
    const serialTotal = tKettle + tBoil + tCup + tTea + tBrew;
    const optimalTotal = tKettle + waitSpan + tBrew;

    const bars: UniversalBarSpec[] = [
      {
        id: 'bar_serial',
        label: '串行傻等做法',
        value: serialTotal,
        unit: '分',
        color: '#94a3b8',
        row: 0,
        segments: [
          { label: `洗壶${tKettle}`, value: tKettle, color: '#64748b' },
          { label: `烧水${tBoil}`, value: tBoil, color: '#94a3b8' },
          { label: `洗杯${tCup}+找茶${tTea}`, value: parallelSubSum, color: '#f87171' },
          { label: `泡茶${tBrew}`, value: tBrew, color: '#cbd5e1' },
        ],
      },
      {
        id: 'bar_main_line',
        label: '统筹主干线',
        value: optimalTotal,
        unit: '分',
        color: '#2563eb',
        row: 1,
        segments: [
          { label: `①洗水壶${tKettle}分`, value: tKettle, color: '#3b82f6' },
          { label: `②烧水${tBoil}分`, value: waitSpan, color: '#2563eb' },
          { label: `③泡茶${tBrew}分`, value: tBrew, color: '#10b981' },
        ],
      },
      {
        id: 'bar_parallel_sub',
        label: '烧水同时并行',
        value: parallelSubSum,
        unit: '分',
        color: '#f59e0b',
        row: 2,
        startOffset: tKettle,
        segments: [
          { label: `洗茶杯${tCup}分`, value: tCup, color: '#f59e0b' },
          { label: `找茶叶${tTea}分`, value: tTea, color: '#ea580c' },
        ],
        targetMarkerValue: tKettle + tBoil,
        targetMarkerLabel: '水开时刻',
      },
    ];

    const nodes: UniversalNodeSpec[] = [
      { id: 'n_kettle', label: '①洗水壶', subLabel: `${tKettle}分`, x: -2.0, z: -1.05, color: '#3b82f6' },
      { id: 'n_boil', label: '②烧水', subLabel: `${tBoil}分`, x: 0, z: -1.05, color: '#2563eb' },
      { id: 'n_parallel', label: '同时:洗杯+找茶', subLabel: `${parallelSubSum}分(省下!)`, x: 0, z: -0.35, color: '#f59e0b' },
      { id: 'n_brew', label: '③泡茶', subLabel: `${tBrew}分`, x: 2.0, z: -1.05, color: '#10b981' },
    ];

    const links: UniversalLinkSpec[] = [
      { id: 'l_1', fromId: 'n_kettle', toId: 'n_boil', label: '接水后烧', color: '#2563eb', arcHeight: 0.28 },
      { id: 'l_2', fromId: 'n_boil', toId: 'n_brew', label: '水开泡茶', color: '#10b981', arcHeight: 0.28 },
      { id: 'l_par', fromId: 'n_kettle', toId: 'n_parallel', label: '并行不占时', color: '#f59e0b', arcHeight: 0.22, dashed: true },
    ];

    const fullAnswerText = `合理安排沏茶工序：先洗水壶（${tKettle} 分）→ 接着烧水（${tBoil} 分），在等待水烧开的同时并行完成洗茶杯（${tCup} 分）和找茶叶（${tTea} 分，共 ${parallelSubSum} 分 ≤ ${tBoil} 分，不额外占用总时间）→ 水开后泡茶（${tBrew} 分）。最短总时间为 ${tKettle} + ${waitSpan} + ${tBrew} = ${optimalTotal} 分钟，比串行一件件做节省了 ${savedMin} 分钟！`;

    const stepSnapshots: UniversalStepSnapshot[] = [
      {
        id: 'tea_1',
        title: '对比串行排法耗时',
        text: `如果一件接一件傻等串行做：洗水壶 ${tKettle} 分 + 烧水 ${tBoil} 分 + 洗茶杯 ${tCup} 分 + 找茶叶 ${tTea} 分 + 泡茶 ${tBrew} 分 = ${serialTotal} 分钟。能不能省时间？`,
        formula: `串行总耗时：${tKettle}+${tBoil}+${tCup}+${tTea}+${tBrew} = ${serialTotal}（分）`,
        camera: 'iso_45',
        visibleIds: ['bar_serial', 'n_kettle', 'n_boil', 'n_brew'],
        highlightIds: ['bar_serial'],
        tone: 'bad',
      },
      {
        id: 'tea_2',
        title: '理清先后顺序抓主干',
        text: `先洗水壶（${tKettle} 分）才能接水烧水（${tBoil} 分），水开后才能泡茶（${tBrew} 分）——这三步先后相连，构成不可压缩的主干时间线！`,
        formula: `主干工序：洗水壶(${tKettle}) → 烧水(${tBoil}) → 泡茶(${tBrew})`,
        camera: 'iso_45',
        visibleIds: ['bar_serial', 'bar_main_line', 'n_kettle', 'n_boil', 'n_brew', 'l_1', 'l_2'],
        highlightIds: ['bar_main_line', 'n_kettle', 'n_boil', 'n_brew'],
        tone: 'focus',
        keyMoment: true,
      },
      {
        id: 'tea_3',
        title: `烧水同时并行省下 ${savedMin} 分钟`,
        text: `烧水同时并行洗杯找茶，最短只需 ${optimalTotal} 分钟，比串行节省 ${savedMin} 分钟！`,
        formula: `最短时间 = ${tKettle} + ${waitSpan} + ${tBrew} = ${optimalTotal}（分）｜ 省时 ${savedMin} 分`,
        camera: 'top_ortho',
        visibleIds: [
          'bar_serial',
          'bar_main_line',
          'bar_parallel_sub',
          'n_kettle',
          'n_boil',
          'n_parallel',
          'n_brew',
          'l_1',
          'l_2',
          'l_par',
        ],
        highlightIds: ['bar_parallel_sub', 'n_parallel', 'bar_main_line'],
        tone: 'ok',
        keyMoment: true,
        final: true,
      },
    ];

    const { idToNumericMap, numericToIdMap } = attachNumericMaps(bars, nodes, links);
    return {
      archetype,
      isValid: true,
      title: params.titleOverride ?? '沏茶时间统筹（并行甘特图 & 工序流）',
      bars,
      nodes,
      links,
      stepSnapshots,
      idToNumericMap,
      numericToIdMap,
      equationLines: stepSnapshots.map((s) => s.formula ?? s.title),
      summaryText: `最短 ${optimalTotal} 分钟（烧水同时洗杯找茶，节省 ${savedMin} 分钟）`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // Archetype 2: pancake_optim (四上《烙饼问题》交替满锅统筹)
  // =========================================================================
  if (archetype === 'pancake_optim') {
    const n = clampInt(params.pancakeCount ?? 3, 2, 9);
    const mSide = clampInt(params.minsPerSide ?? 3, 1, 10);
    const cap = 2; // Classic 2-pancake pan

    const totalSides = n * 2;
    const minBatches = n === 1 ? 2 : Math.ceil(totalSides / cap);
    const minTotalTime = minBatches * mSide;
    const naiveBatches = Math.ceil(n / cap) * 2;
    const naiveTime = naiveBatches * mSide;

    const bars: UniversalBarSpec[] = [
      {
        id: 'pan_naive',
        label: n % 2 === 1 ? '单烙最后1张(浪费半锅)' : '两张一锅成对烙',
        value: naiveTime,
        unit: '分',
        color: n % 2 === 1 ? '#94a3b8' : '#2563eb',
        row: 0,
      },
      {
        id: 'pan_slot1',
        label: '锅位①连续满载',
        value: minTotalTime,
        unit: '分',
        color: '#ea580c',
        row: 1,
        segments: Array.from({ length: minBatches }, (_, idx) => ({
          label: `第${idx + 1}次(${mSide}分)`,
          value: mSide,
          color: idx % 2 === 0 ? '#ea580c' : '#f97316',
        })),
      },
      {
        id: 'pan_slot2',
        label: '锅位②交替不空锅',
        value: minTotalTime,
        unit: '分',
        color: '#10b981',
        row: 2,
        segments: Array.from({ length: minBatches }, (_, idx) => ({
          label: `第${idx + 1}次(${mSide}分)`,
          value: mSide,
          color: idx % 2 === 0 ? '#10b981' : '#34d399',
        })),
      },
    ];

    const nodes: UniversalNodeSpec[] = Array.from({ length: Math.min(n, 5) }, (_, idx) => ({
      id: `cake_${idx + 1}`,
      label: `饼${idx + 1}`,
      subLabel: '正+反2面',
      x: -1.8 + (idx * 3.6) / Math.max(1, Math.min(n, 5) - 1),
      z: -0.95,
      color: '#f59e0b',
    }));

    const fullAnswerText = `烙 ${n} 张饼（每次最多放 ${cap} 张，每面 ${mSide} 分钟）：${n} 张饼共有 ${n} × 2 = ${totalSides} 个面，要使时间最短，每次锅里都必须放满 ${cap} 张饼不空锅（${n === 3 ? '第1次烙饼1正+饼2正，第2次烙饼1反+饼3正，第3次烙饼2反+饼3反' : '偶数张两两同烙，最后3张用交替烙饼法'}），一共只需烙 ${totalSides} ÷ ${cap} = ${minBatches} 次，最短用时 ${minBatches} × ${mSide} = ${minTotalTime} 分钟！`;

    const stepSnapshots: UniversalStepSnapshot[] = [
      {
        id: 'pan_1',
        title: `数清总面数：${n} 张饼共 ${totalSides} 面`,
        text: `共有 ${n} 张饼，每张饼都要烙正、反 2 个面，一共需要烙 ${n} × 2 = ${totalSides} 个面；平底锅每次最多同时烙 ${cap} 个面。`,
        formula: `总面数 = ${n} × 2 = ${totalSides}（面）`,
        camera: 'iso_45',
        visibleIds: [...nodes.map((nd) => nd.id), 'pan_naive'],
        highlightIds: nodes.map((nd) => nd.id),
        tone: 'focus',
      },
      {
        id: 'pan_2',
        title: `交替满锅不空位：只需烙 ${minBatches} 次`,
        text:
          n % 2 === 1
            ? `如果最后剩 1 张单烙会浪费半口锅（需 ${naiveTime} 分）！改用“3张交替法”让两个锅位全程满载，${totalSides} 个面每次烙 ${cap} 面，只需 ${totalSides} ÷ ${cap} = ${minBatches} 次！`
            : `每次两个锅位都放满 ${cap} 张饼，${totalSides} 个面只需 ${totalSides} ÷ ${cap} = ${minBatches} 次！`,
        formula: `最少次数 = ${totalSides} ÷ ${cap} = ${minBatches}（次）`,
        camera: 'iso_45',
        visibleIds: [...nodes.map((nd) => nd.id), 'pan_naive', 'pan_slot1', 'pan_slot2'],
        highlightIds: ['pan_slot1', 'pan_slot2'],
        tone: 'ok',
        keyMoment: true,
      },
      {
        id: 'pan_3',
        title: `算出最短总时间 ${minTotalTime} 分钟`,
        text: `双锅位交替满载不空锅，烙 ${minBatches} 次最短只需 ${minTotalTime} 分钟！`,
        formula: `${minBatches} 次 × ${mSide} 分/次 = ${minTotalTime}（分钟）`,
        camera: 'top_ortho',
        visibleIds: [...nodes.map((nd) => nd.id), 'pan_naive', 'pan_slot1', 'pan_slot2'],
        highlightIds: ['pan_slot1', 'pan_slot2'],
        tone: 'ok',
        keyMoment: true,
        final: true,
      },
    ];

    const { idToNumericMap, numericToIdMap } = attachNumericMaps(bars, nodes, []);
    return {
      archetype,
      isValid: true,
      title: params.titleOverride ?? '烙饼统筹问题（双锅位零空载排程）',
      bars,
      nodes,
      links: [],
      stepSnapshots,
      idToNumericMap,
      numericToIdMap,
      equationLines: stepSnapshots.map((s) => s.formula ?? s.title),
      summaryText: `${n} 张饼共 ${totalSides} 面，满锅烙 ${minBatches} 次 × ${mSide} 分 = 最短 ${minTotalTime} 分钟`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // Archetype 3: pairing_handshake (搭配 m×n 连线 / 单循环握手 n(n-1)/2)
  // =========================================================================
  if (archetype === 'pairing_handshake') {
    const isCycle = Boolean(params.isHandshakeCycle);
    if (!isCycle) {
      const m = clampInt(params.groupACount ?? 2, 2, 4);
      const n = clampInt(params.groupBCount ?? 3, 2, 5);
      const labelA = params.groupALabel ?? '上装';
      const labelB = params.groupBLabel ?? '下装';
      const totalWays = m * n;

      const nodes: UniversalNodeSpec[] = [];
      const links: UniversalLinkSpec[] = [];
      const paletteA = ['#2563eb', '#7c3aed', '#0891b2', '#db2777'];

      for (let i = 0; i < m; i++) {
        nodes.push({
          id: `A_${i + 1}`,
          label: `${labelA}${i + 1}`,
          x: m === 1 ? 0 : -1.6 + (i * 3.2) / (m - 1),
          z: -0.95,
          color: paletteA[i % paletteA.length],
          group: 'A',
        });
      }
      for (let j = 0; j < n; j++) {
        nodes.push({
          id: `B_${j + 1}`,
          label: `${labelB}${j + 1}`,
          x: n === 1 ? 0 : -2.0 + (j * 4.0) / (n - 1),
          z: 0.55,
          color: '#ea580c',
          group: 'B',
        });
      }
      for (let i = 0; i < m; i++) {
        for (let j = 0; j < n; j++) {
          links.push({
            id: `L_${i + 1}_${j + 1}`,
            fromId: `A_${i + 1}`,
            toId: `B_${j + 1}`,
            color: paletteA[i % paletteA.length],
            arcHeight: 0.35 + (i % 2) * 0.14,
          });
        }
      }

      const firstGroupLinks = links.filter((l) => l.fromId === 'A_1').map((l) => l.id);
      const bars: UniversalBarSpec[] = [
        {
          id: 'bar_total_ways',
          label: '总搭配种数',
          value: totalWays,
          unit: '种',
          color: '#10b981',
          row: 0,
          segments: Array.from({ length: m }, (_, i) => ({
            label: `${labelA}${i + 1}配${n}种`,
            value: n,
            color: paletteA[i % paletteA.length],
          })),
        },
      ];

      const fullAnswerText = `按顺序不重不漏连线：共有 ${m} 件${labelA}和 ${n} 件${labelB}，每选定 1 件${labelA}都能和 ${n} 件${labelB}分别搭配出 ${n} 种穿法；${m} 件${labelA}就有 ${m} 个 ${n} 种，所以一共有 ${m} × ${n} = ${totalWays} 种不同的搭配方法。`;

      const stepSnapshots: UniversalStepSnapshot[] = [
        {
          id: 'pair_1',
          title: `固定${labelA}1：连出 ${n} 种搭配`,
          text: `有序思考才能不重不漏！先固定第 1 件【${labelA}1】，向对面 ${n} 件${labelB}依次架起发光连线桥，得出 1 × ${n} = ${n} 种搭配！`,
          formula: `1 件${labelA} → 可配 ${n} 种${labelB}`,
          camera: 'iso_45',
          visibleIds: [...nodes.map((nd) => nd.id), ...firstGroupLinks],
          highlightIds: ['A_1', ...firstGroupLinks],
          tone: 'focus',
          keyMoment: true,
        },
        {
          id: 'pair_2',
          title: `连齐 ${m} 件${labelA}：共 ${m} × ${n} = ${totalWays} 种`,
          text: `有序连线不重不漏，${m} 乘 ${n} 一共有 ${totalWays} 种不同的搭配方法！`,
          formula: `${m} × ${n} = ${totalWays}（种）`,
          camera: 'top_ortho',
          visibleIds: [...nodes.map((nd) => nd.id), ...links.map((l) => l.id), 'bar_total_ways'],
          highlightIds: [...links.map((l) => l.id), 'bar_total_ways'],
          tone: 'ok',
          keyMoment: true,
          final: true,
        },
      ];

      const { idToNumericMap, numericToIdMap } = attachNumericMaps(bars, nodes, links);
      return {
        archetype,
        isValid: true,
        title: params.titleOverride ?? `搭配中的乘法原理（${m}×${n} 3D 连线桥）`,
        bars,
        nodes,
        links,
        stepSnapshots,
        idToNumericMap,
        numericToIdMap,
        equationLines: stepSnapshots.map((s) => s.formula ?? s.title),
        summaryText: `${m} 件${labelA} × ${n} 件${labelB} = ${totalWays} 种搭配`,
        fullAnswerText,
      };
    }

    // Single round-robin handshake / match: n(n-1)/2
    const people = clampInt(params.groupACount ?? 5, 3, 7);
    const totalHandshakes = (people * (people - 1)) / 2;
    const radius = 1.35;
    const nodes: UniversalNodeSpec[] = Array.from({ length: people }, (_, idx) => {
      const ang = -Math.PI / 2 + (idx * Math.PI * 2) / people;
      return {
        id: `P_${idx + 1}`,
        label: `${idx + 1}号`,
        x: Math.cos(ang) * radius,
        z: Math.sin(ang) * radius * 0.82 - 0.15,
        color: '#2563eb',
      };
    });

    const links: UniversalLinkSpec[] = [];
    const linkColors = ['#f59e0b', '#10b981', '#8b5cf6', '#ec4899', '#06b6d4', '#ef4444'];
    for (let i = 0; i < people; i++) {
      for (let j = i + 1; j < people; j++) {
        links.push({
          id: `H_${i + 1}_${j + 1}`,
          fromId: `P_${i + 1}`,
          toId: `P_${j + 1}`,
          color: linkColors[i % linkColors.length],
          arcHeight: 0.25 + ((j - i) % 3) * 0.12,
        });
      }
    }

    const firstPersonLinks = links.filter((l) => l.fromId === 'P_1').map((l) => l.id);
    const sumTerms = Array.from({ length: people - 1 }, (_, i) => `${people - 1 - i}`).join(' + ');
    const bars: UniversalBarSpec[] = [
      {
        id: 'bar_handshakes',
        label: '单循环总场次',
        value: totalHandshakes,
        unit: '次',
        color: '#10b981',
        row: 0,
      },
    ];

    const fullAnswerText = `${people} 个人每两人握一次手（单循环赛）：1 号与其余 ${people - 1} 人握手，2 号只需与剩下的 ${people - 2} 人握手（避免与 1 号重复）……依次相加 ${sumTerms} = ${totalHandshakes} 次；也可用公式 ${people} × (${people} - 1) ÷ 2 = ${totalHandshakes} 次！`;

    const stepSnapshots: UniversalStepSnapshot[] = [
      {
        id: 'hs_1',
        title: `1 号先握 ${people - 1} 次（不和自己握）`,
        text: `围成 3D 圆环看清规律：${people} 个人里，1 号要和除了自己以外的 ${people - 1} 个人各连 1 条线，共 ${people - 1} 次。`,
        formula: `第 1 人连出：${people} - 1 = ${people - 1}（次）`,
        camera: 'iso_45',
        visibleIds: [...nodes.map((nd) => nd.id), ...firstPersonLinks],
        highlightIds: ['P_1', ...firstPersonLinks],
        tone: 'focus',
        keyMoment: true,
      },
      {
        id: 'hs_2',
        title: `去重累加：共 ${totalHandshakes} 次`,
        text: `去掉重复连线，${people} 人两两握手一共要握 ${totalHandshakes} 次！`,
        formula: `${sumTerms} = ${people}×${people - 1}÷2 = ${totalHandshakes}（次）`,
        camera: 'top_ortho',
        visibleIds: [...nodes.map((nd) => nd.id), ...links.map((l) => l.id), 'bar_handshakes'],
        highlightIds: [...links.map((l) => l.id), 'bar_handshakes'],
        tone: 'ok',
        keyMoment: true,
        final: true,
      },
    ];

    const { idToNumericMap, numericToIdMap } = attachNumericMaps(bars, nodes, links);
    return {
      archetype,
      isValid: true,
      title: params.titleOverride ?? `单循环比赛/握手问题（${people}人圆环连线）`,
      bars,
      nodes,
      links,
      stepSnapshots,
      idToNumericMap,
      numericToIdMap,
      equationLines: stepSnapshots.map((s) => s.formula ?? s.title),
      summaryText: `${people} 人两两握手：${people} × ${people - 1} ÷ 2 = ${totalHandshakes} 次`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // Archetype 4: tiered_discount (五上《分段计费》 & 六上《打折满减促销》)
  // Also handles custom_declarative + shopping_discount when no pre-built bars exist!
  // =========================================================================
  const isCustomShoppingFallback =
    archetype === 'custom_declarative' &&
    (params.subType === 'shopping_discount' ||
      typeof params.originalPrice === 'number' ||
      (typeof params.buyM === 'number' && params.buyM > 0));

  if (archetype === 'tiered_discount' || isCustomShoppingFallback) {
    const outShopArchetype: UniversalArchetype =
      params.archetype === 'custom_declarative' ? 'custom_declarative' : 'tiered_discount';
    const customTitle =
      (params.titleOverride && params.titleOverride.trim()) ||
      (params.title && params.title.trim()) ||
      undefined;

    // Sub-branch A: Shopping Discount / Full-Reduction / Buy-M-Get-N-Free
    if (
      params.subType === 'shopping_discount' ||
      typeof params.originalPrice === 'number' ||
      (typeof params.buyM === 'number' && params.buyM > 0)
    ) {
      const buyM = Math.max(0, Math.round(params.buyM ?? 0));
      const freeN = Math.max(0, Math.round(params.freeN ?? 0));
      const qty = Math.max(1, Math.round(params.quantity ?? 1));

      if (buyM > 0 && freeN > 0) {
        const unitP = Math.max(0.1, Number(params.unitPrice ?? params.originalPrice ?? 10));
        const grp = buyM + freeN;
        const paidQty = Math.floor(qty / grp) * buyM + Math.min(qty % grp, buyM);
        const freeQty = qty - paidQty;
        const rawTotal = Number((unitP * qty).toFixed(4));
        const finalPay = Number((unitP * paidQty).toFixed(4));
        const saved = Number((rawTotal - finalPay).toFixed(4));

        const bars: UniversalBarSpec[] = [
          {
            id: 'bar_orig',
            label: `原价买${qty}件`,
            value: rawTotal,
            unit: '元',
            color: '#64748b',
            row: 0,
          },
          {
            id: 'bar_final',
            label: `买${buyM}送${freeN}实付`,
            value: finalPay,
            unit: '元',
            color: '#10b981',
            row: 1,
            segments: [
              { label: `付${paidQty}件(${formatNumber(finalPay)}元)`, value: finalPay, color: '#10b981' },
              ...(saved > 0
                ? [{ label: `送${freeQty}件(省${formatNumber(saved)}元)`, value: 0.01, color: '#f59e0b' }]
                : []),
            ],
          },
        ];

        const fullAnswerText = `按“买 ${buyM} 送 ${freeN}”分组：每组可得 ${buyM} + ${freeN} = ${grp} 件，共需买 ${qty} 件，只需付 ${paidQty} 件的钱（赠送 ${freeQty} 件），实际应付 ${paidQty} × ${formatNumber(unitP)} = ${formatNumber(finalPay)} 元，比原价 ${formatNumber(rawTotal)} 元节省 ${formatNumber(saved)} 元。`;

        const stepSnapshots: UniversalStepSnapshot[] = [
          {
            id: 'shop_gift_1',
            title: `打包分组：每付 ${buyM} 件得 ${grp} 件`,
            text: `原价买 ${qty} 件需 ${qty} × ${formatNumber(unitP)} = ${formatNumber(rawTotal)} 元；“买 ${buyM} 送 ${freeN}”相当于每组 ${grp} 件只需付 ${buyM} 件的钱。`,
            formula: `原价：${qty} × ${formatNumber(unitP)} = ${formatNumber(rawTotal)}（元）`,
            camera: 'iso_45',
            visibleIds: ['bar_orig'],
            highlightIds: ['bar_orig'],
            tone: 'focus',
          },
          {
            id: 'shop_gift_2',
            title: `算出实付 ${formatNumber(finalPay)} 元`,
            text: `按买 ${buyM} 送 ${freeN} 分组只需付 ${paidQty} 件，实付 ${formatNumber(finalPay)} 元，省下 ${formatNumber(saved)} 元！`,
            formula: `实付：${paidQty} × ${formatNumber(unitP)} = ${formatNumber(finalPay)}（元）`,
            camera: 'iso_45',
            visibleIds: ['bar_orig', 'bar_final'],
            highlightIds: ['bar_final'],
            tone: 'ok',
            keyMoment: true,
            final: true,
          },
        ];

        const { idToNumericMap, numericToIdMap } = attachNumericMaps(bars, [], []);
        return {
          archetype: outShopArchetype,
          isValid: true,
          title: customTitle ?? `买${buyM}送${freeN}促销计费 3D 拆解台`,
          bars,
          nodes: [],
          links: [],
          stepSnapshots,
          idToNumericMap,
          numericToIdMap,
          equationLines: stepSnapshots.map((s) => s.formula ?? s.title),
          summaryText: `原价 ${formatNumber(rawTotal)} 元 → 实付 ${formatNumber(finalPay)} 元（省 ${formatNumber(saved)} 元）`,
          fullAnswerText,
          finalAnswer: finalPay,
        };
      }

      const origPrice = Math.max(1, Number(params.originalPrice ?? 300));
      const discRate = clamp(Number(params.discountRate ?? 1), 0.05, 1);
      const fullEvery = Math.max(0, Number(params.fullEvery ?? 0));
      const minusAmt = Math.max(0, Number(params.minusAmount ?? 0));

      const afterDisc = Number((origPrice * discRate).toFixed(4));
      const hasDiscount = Math.abs(discRate - 1) > 1e-6;
      const cuts =
        fullEvery > 0 && minusAmt > 0 && afterDisc + 1e-9 >= fullEvery
          ? params.everyFull === false
            ? 1
            : Math.floor((afterDisc + 1e-9) / fullEvery)
          : 0;
      const totalMinus = Number((cuts * minusAmt).toFixed(4));
      const finalPay = Math.max(0, Number((afterDisc - totalMinus).toFixed(4)));
      const totalSaved = Number((origPrice - finalPay).toFixed(4));
      const zheLabel = `${formatNumber(discRate * 10)}折`;

      const bars: UniversalBarSpec[] = [
        {
          id: 'bar_orig',
          label: `商品原价(${formatNumber(origPrice)}元)`,
          value: origPrice,
          unit: '元',
          color: '#64748b',
          row: 0,
        },
        ...(hasDiscount
          ? [
              {
                id: 'bar_disc',
                label: `打${zheLabel}后(${formatNumber(afterDisc)}元)`,
                value: afterDisc,
                unit: '元',
                color: '#2563eb',
                row: 1,
                ...(fullEvery > 0
                  ? {
                      targetMarkerValue: fullEvery,
                      targetMarkerLabel: `满${formatNumber(fullEvery)}门槛`,
                    }
                  : {}),
              } as UniversalBarSpec,
            ]
          : []),
        {
          id: 'bar_final',
          label: `实际应付(${formatNumber(finalPay)}元)`,
          value: finalPay,
          unit: '元',
          color: '#10b981',
          row: hasDiscount ? 2 : 1,
          segments: [
            { label: `实付${formatNumber(finalPay)}元`, value: Math.max(0.01, finalPay), color: '#10b981' },
          ],
        },
      ];

      const stepSnapshots: UniversalStepSnapshot[] = [];
      if (hasDiscount && totalMinus > 0) {
        const fullAnswerText = `分两步顺序计算：①先算打${zheLabel}后的价格：${formatNumber(origPrice)} × ${formatNumber(discRate)} = ${formatNumber(afterDisc)} 元；②再看折后价 ${formatNumber(afterDisc)} 元达到满 ${formatNumber(fullEvery)} 元条件，再减 ${formatNumber(totalMinus)} 元：${formatNumber(afterDisc)} - ${formatNumber(totalMinus)} = ${formatNumber(finalPay)} 元（综合算式：${formatNumber(origPrice)} × ${formatNumber(discRate)} - ${formatNumber(totalMinus)} = ${formatNumber(finalPay)} 元，共省 ${formatNumber(totalSaved)} 元）。`;

        stepSnapshots.push(
          {
            id: 'shop_1',
            title: `第一步：先打${zheLabel}得 ${formatNumber(afterDisc)} 元`,
            text: `商品原价 ${formatNumber(origPrice)} 元，打${zheLabel}就是乘 ${formatNumber(discRate)}：${formatNumber(origPrice)} × ${formatNumber(discRate)} = ${formatNumber(afterDisc)} 元。`,
            formula: `${formatNumber(origPrice)} × ${formatNumber(discRate)} = ${formatNumber(afterDisc)}（元）`,
            camera: 'iso_45',
            visibleIds: ['bar_orig', 'bar_disc'],
            highlightIds: ['bar_disc'],
            tone: 'focus',
            keyMoment: true,
          },
          {
            id: 'shop_2',
            title: `第二步：满${formatNumber(fullEvery)}减${formatNumber(totalMinus)}得 ${formatNumber(finalPay)} 元`,
            text: `先打${zheLabel}得 ${formatNumber(afterDisc)} 元，再满减 ${formatNumber(totalMinus)} 元，实际应付 ${formatNumber(finalPay)} 元！`,
            formula: `${formatNumber(afterDisc)} - ${formatNumber(totalMinus)} = ${formatNumber(finalPay)}（元）`,
            camera: 'iso_45',
            visibleIds: ['bar_orig', 'bar_disc', 'bar_final'],
            highlightIds: ['bar_final'],
            tone: 'ok',
            keyMoment: true,
            final: true,
          }
        );

        const { idToNumericMap, numericToIdMap } = attachNumericMaps(bars, [], []);
        return {
          archetype: outShopArchetype,
          isValid: true,
          title: customTitle ?? `打${zheLabel}叠加满减计费 3D 推演`,
          bars,
          nodes: [],
          links: [],
          stepSnapshots,
          idToNumericMap,
          numericToIdMap,
          equationLines: stepSnapshots.map((s) => s.formula ?? s.title),
          summaryText: `${formatNumber(origPrice)} × ${formatNumber(discRate)} - ${formatNumber(totalMinus)} = 实付 ${formatNumber(finalPay)} 元`,
          fullAnswerText,
          finalAnswer: finalPay,
        };
      }

      if (hasDiscount) {
        const fullAnswerText = `原价 ${formatNumber(origPrice)} 元打${zheLabel}（即原价的 ${formatNumber(discRate * 100)}%）：${formatNumber(origPrice)} × ${formatNumber(discRate)} = ${formatNumber(finalPay)} 元，比原价节省 ${formatNumber(totalSaved)} 元。`;
        stepSnapshots.push(
          {
            id: 'shop_d1',
            title: `原价基准 ${formatNumber(origPrice)} 元`,
            text: `商品原价为 ${formatNumber(origPrice)} 元，打${zheLabel}表示现价占原价的 ${formatNumber(discRate * 100)}%。`,
            formula: `原价 = ${formatNumber(origPrice)}（元），折扣率 = ${formatNumber(discRate)}`,
            camera: 'iso_45',
            visibleIds: ['bar_orig'],
            highlightIds: ['bar_orig'],
            tone: 'focus',
          },
          {
            id: 'shop_d2',
            title: `折后实付 ${formatNumber(finalPay)} 元`,
            text: `原价 ${formatNumber(origPrice)} 元打${zheLabel}，实际应付 ${formatNumber(finalPay)} 元，省下 ${formatNumber(totalSaved)} 元！`,
            formula: `${formatNumber(origPrice)} × ${formatNumber(discRate)} = ${formatNumber(finalPay)}（元）`,
            camera: 'iso_45',
            visibleIds: ['bar_orig', 'bar_disc', 'bar_final'],
            highlightIds: ['bar_final'],
            tone: 'ok',
            keyMoment: true,
            final: true,
          }
        );
        const { idToNumericMap, numericToIdMap } = attachNumericMaps(bars, [], []);
        return {
          archetype: outShopArchetype,
          isValid: true,
          title: customTitle ?? `商品打${zheLabel}计费 3D 推演`,
          bars,
          nodes: [],
          links: [],
          stepSnapshots,
          idToNumericMap,
          numericToIdMap,
          equationLines: stepSnapshots.map((s) => s.formula ?? s.title),
          summaryText: `${formatNumber(origPrice)} × ${formatNumber(discRate)} = 实付 ${formatNumber(finalPay)} 元`,
          fullAnswerText,
          finalAnswer: finalPay,
        };
      }

      // Pure full-reduction without percentage discount
      const fullAnswerText =
        totalMinus > 0
          ? `原价 ${formatNumber(origPrice)} 元达到满 ${formatNumber(fullEvery)} 元条件，共减免 ${formatNumber(totalMinus)} 元，实际应付 ${formatNumber(origPrice)} - ${formatNumber(totalMinus)} = ${formatNumber(finalPay)} 元。`
          : `原价 ${formatNumber(origPrice)} 元未达到满 ${formatNumber(fullEvery)} 元门槛，实际应付 ${formatNumber(finalPay)} 元。`;
      stepSnapshots.push(
        {
          id: 'shop_m1',
          title: `核对满减门槛 ${formatNumber(fullEvery)} 元`,
          text: `商品总额 ${formatNumber(origPrice)} 元，对比满 ${formatNumber(fullEvery)} 减 ${formatNumber(minusAmt)} 规则，可减 ${cuts} 次共 ${formatNumber(totalMinus)} 元。`,
          formula: `满减次数 = ${cuts} 次，立减 ${formatNumber(totalMinus)} 元`,
          camera: 'iso_45',
          visibleIds: ['bar_orig'],
          highlightIds: ['bar_orig'],
          tone: 'focus',
        },
        {
          id: 'shop_m2',
          title: `满减后实付 ${formatNumber(finalPay)} 元`,
          text: `原价 ${formatNumber(origPrice)} 元减免 ${formatNumber(totalMinus)} 元，实际应付 ${formatNumber(finalPay)} 元！`,
          formula: `${formatNumber(origPrice)} - ${formatNumber(totalMinus)} = ${formatNumber(finalPay)}（元）`,
          camera: 'iso_45',
          visibleIds: ['bar_orig', 'bar_final'],
          highlightIds: ['bar_final'],
          tone: 'ok',
          keyMoment: true,
          final: true,
        }
      );
      const { idToNumericMap, numericToIdMap } = attachNumericMaps(bars, [], []);
      return {
        archetype: outShopArchetype,
        isValid: true,
        title: customTitle ?? '满减优惠计费 3D 推演',
        bars,
        nodes: [],
        links: [],
        stepSnapshots,
        idToNumericMap,
        numericToIdMap,
        equationLines: stepSnapshots.map((s) => s.formula ?? s.title),
        summaryText: `原价 ${formatNumber(origPrice)} 元 - 满减 ${formatNumber(totalMinus)} 元 = 实付 ${formatNumber(finalPay)} 元`,
        fullAnswerText,
        finalAnswer: finalPay,
      };
    }

    const baseKm = clampInt(params.baseKm ?? 3, 1, 20);
    const tripKm = clampInt(params.tripKm ?? 8, baseKm + 1, 60);
    const baseFare = clampInt(params.baseFare ?? 10, 2, 100);
    const extraRate = clamp(Number(params.perExtraKmFare ?? 2), 0.5, 20);

    const extraKm = Math.max(0, tripKm - baseKm);
    const extraFare = extraKm * extraRate;
    const totalFare = baseFare + extraFare;

    const bars: UniversalBarSpec[] = [
      {
        id: 'bar_km_split',
        label: `行驶里程(${tripKm}km)`,
        value: tripKm,
        unit: 'km',
        color: '#3b82f6',
        row: 0,
        segments: [
          { label: `起步段${baseKm}km`, value: baseKm, color: '#2563eb' },
          { label: `超出段${extraKm}km`, value: extraKm, color: '#f59e0b' },
        ],
        targetMarkerValue: baseKm,
        targetMarkerLabel: `${baseKm}km分界线`,
      },
      {
        id: 'bar_fare_split',
        label: `应付车费(${formatNumber(totalFare)}元)`,
        value: totalFare,
        unit: '元',
        color: '#10b981',
        row: 1,
        segments: [
          { label: `起步价${baseFare}元`, value: baseFare, color: '#0284c7' },
          { label: `超出费${formatNumber(extraFare)}元`, value: extraFare, color: '#ea580c' },
        ],
      },
    ];

    const fullAnswerText = `分段计费关键是把总里程 ${tripKm} 千米在分界点 ${baseKm} 千米处切开：①前 ${baseKm} 千米收固定起步价 ${baseFare} 元；②超出部分有 ${tripKm} - ${baseKm} = ${extraKm} 千米，按每千米 ${formatNumber(extraRate)} 元计费，需 ${extraKm} × ${formatNumber(extraRate)} = ${formatNumber(extraFare)} 元；两段相加共付 ${baseFare} + ${formatNumber(extraFare)} = ${formatNumber(totalFare)} 元。`;

    const stepSnapshots: UniversalStepSnapshot[] = [
      {
        id: 'tier_1',
        title: `在 ${baseKm}km 处切分里程段`,
        text: `总路程 ${tripKm} 千米不能全按同一单价算！在 ${baseKm} 千米处切一刀：分成蓝色“起步段 ${baseKm} km”和橙色“超出段 ${tripKm} - ${baseKm} = ${extraKm} km”。`,
        formula: `里程拆分：${tripKm} km = 起步 ${baseKm} km + 超出 ${extraKm} km`,
        camera: 'iso_45',
        visibleIds: ['bar_km_split'],
        highlightIds: ['bar_km_split'],
        tone: 'focus',
        keyMoment: true,
      },
      {
        id: 'tier_2',
        title: `两段费用合并得 ${formatNumber(totalFare)} 元`,
        text: `起步价 ${baseFare} 元加超出段 ${formatNumber(extraFare)} 元，全程一共应付 ${formatNumber(totalFare)} 元！`,
        formula: `${baseFare} + (${tripKm} - ${baseKm}) × ${formatNumber(extraRate)} = ${baseFare} + ${formatNumber(extraFare)} = ${formatNumber(totalFare)}（元）`,
        camera: 'iso_45',
        visibleIds: ['bar_km_split', 'bar_fare_split'],
        highlightIds: ['bar_fare_split'],
        tone: 'ok',
        keyMoment: true,
        final: true,
      },
    ];

    const { idToNumericMap, numericToIdMap } = attachNumericMaps(bars, [], []);
    return {
      archetype,
      isValid: true,
      title: params.titleOverride ?? '分段计费 3D 双轨拆解台',
      bars,
      nodes: [],
      links: [],
      stepSnapshots,
      idToNumericMap,
      numericToIdMap,
      equationLines: stepSnapshots.map((s) => s.formula ?? s.title),
      summaryText: `起步 ${baseFare} 元 + 超出 ${extraKm}km×${formatNumber(extraRate)}元 = 共 ${formatNumber(totalFare)} 元`,
      fullAnswerText,
    };
  }

  // =========================================================================
  // Archetype 5: gcd_lcm_tiling (五下最大公因数裁砖 / 最小公倍数拼正方形)
  // =========================================================================
  if (archetype === 'gcd_lcm_tiling') {
    const isLcm = Boolean(params.isLcmMode);
    const rawL = clampInt(params.rectLength ?? (isLcm ? 6 : 18), 4, 24);
    const rawW = clampInt(params.rectWidth ?? (isLcm ? 4 : 12), 3, 20);
    const len = Math.max(rawL, rawW);
    const wid = Math.min(rawL, rawW);

    if (!isLcm) {
      const sideGcd = gcd(len, wid);
      const countCols = len / sideGcd;
      const countRows = wid / sideGcd;
      const totalSquares = countCols * countRows;

      const gridTiles: UniversalGridSpec = {
        id: 'grid_gcd',
        widthLength: len,
        heightLength: wid,
        tileWidth: sideGcd,
        tileHeight: sideGcd,
        unit: 'dm',
        mode: 'gcd_cut',
        tileColor: '#10b981',
        accentColor: '#047857',
      };

      const bars: UniversalBarSpec[] = [
        {
          id: 'bar_len_gcd',
          label: `长 ${len}dm`,
          value: len,
          unit: 'dm',
          color: '#2563eb',
          row: 0,
          segments: Array.from({ length: Math.min(countCols, 8) }, (_, i) => ({
            label: `${sideGcd}`,
            value: sideGcd,
            color: i % 2 === 0 ? '#2563eb' : '#3b82f6',
          })),
        },
        {
          id: 'bar_wid_gcd',
          label: `宽 ${wid}dm`,
          value: wid,
          unit: 'dm',
          color: '#f59e0b',
          row: 1,
          segments: Array.from({ length: Math.min(countRows, 8) }, (_, i) => ({
            label: `${sideGcd}`,
            value: sideGcd,
            color: i % 2 === 0 ? '#f59e0b' : '#fbbf24',
          })),
        },
      ];

      const fullAnswerText = `要把长 ${len} 分米、宽 ${wid} 分米的长方形刚好铺满（或裁完）没有剩余，正方形边长必须既是 ${len} 的因数又是 ${wid} 的因数；最大正方形边长就是 ${len} 和 ${wid} 的最大公因数 ${sideGcd} 分米！沿长排 ${len} ÷ ${sideGcd} = ${countCols} 块，沿宽排 ${wid} ÷ ${sideGcd} = ${countRows} 排，一共可铺 ${countCols} × ${countRows} = ${totalSquares} 块正方形砖。`;

      const stepSnapshots: UniversalStepSnapshot[] = [
        {
          id: 'gcd_1',
          title: `求 ${len} 和 ${wid} 的最大公因数`,
          text: `正方形地砖整块铺满无剩余，边长必须同时整除长 ${len} 和宽 ${wid}。算出 (${len}, ${wid}) 的最大公因数是 ${sideGcd} dm！`,
          formula: `最大边长 = gcd(${len}, ${wid}) = ${sideGcd}（dm）`,
          camera: 'iso_45',
          visibleIds: ['bar_len_gcd', 'bar_wid_gcd', 'grid_gcd'],
          highlightIds: ['bar_len_gcd', 'bar_wid_gcd'],
          gridRevealRatio: 0.15,
          tone: 'focus',
          keyMoment: true,
        },
        {
          id: 'gcd_2',
          title: `铺满地面：${countCols} × ${countRows} = ${totalSquares} 块`,
          text: `最大正方形边长是 ${sideGcd} 分米，一共可以铺满 ${totalSquares} 块正方形砖！`,
          formula: `块数 = (${len}÷${sideGcd}) × (${wid}÷${sideGcd}) = ${countCols} × ${countRows} = ${totalSquares}（块）`,
          camera: 'top_ortho',
          visibleIds: ['bar_len_gcd', 'bar_wid_gcd', 'grid_gcd'],
          highlightIds: ['grid_gcd'],
          gridRevealRatio: 1,
          tone: 'ok',
          keyMoment: true,
          final: true,
        },
      ];

      const { idToNumericMap, numericToIdMap } = attachNumericMaps(bars, [], [], gridTiles);
      return {
        archetype,
        isValid: true,
        title: params.titleOverride ?? `最大公因数铺砖/裁纸（${len}×${wid} 网格）`,
        bars,
        nodes: [],
        links: [],
        gridTiles,
        stepSnapshots,
        idToNumericMap,
        numericToIdMap,
        equationLines: stepSnapshots.map((s) => s.formula ?? s.title),
        summaryText: `最大正方形边长 ${sideGcd} dm，共铺 ${countCols} × ${countRows} = ${totalSquares} 块`,
        fullAnswerText,
      };
    }

    // LCM mode: assemble len x wid small bricks into smallest square
    const sideLcm = lcm(len, wid);
    const colsNeeded = sideLcm / len;
    const rowsNeeded = sideLcm / wid;
    const totalBricks = colsNeeded * rowsNeeded;

    const gridTiles: UniversalGridSpec = {
      id: 'grid_lcm',
      widthLength: sideLcm,
      heightLength: sideLcm,
      tileWidth: len,
      tileHeight: wid,
      unit: 'cm',
      mode: 'lcm_assemble',
      tileColor: '#3b82f6',
      accentColor: '#1d4ed8',
    };

    const bars: UniversalBarSpec[] = [
      {
        id: 'bar_lcm_x',
        label: `长${len}cm拼${colsNeeded}块`,
        value: sideLcm,
        unit: 'cm',
        color: '#2563eb',
        row: 0,
      },
      {
        id: 'bar_lcm_y',
        label: `宽${wid}cm拼${rowsNeeded}排`,
        value: sideLcm,
        unit: 'cm',
        color: '#10b981',
        row: 1,
      },
    ];

    const fullAnswerText = `用长 ${len} cm、宽 ${wid} cm 的小长方形拼成最小正方形，正方形边长必须既是 ${len} 的倍数又是 ${wid} 的倍数，即最小公倍数 ${sideLcm} cm；横着排 ${sideLcm} ÷ ${len} = ${colsNeeded} 列，竖着排 ${sideLcm} ÷ ${wid} = ${rowsNeeded} 行，至少需要 ${colsNeeded} × ${rowsNeeded} = ${totalBricks} 块小长方形。`;

    const stepSnapshots: UniversalStepSnapshot[] = [
      {
        id: 'lcm_1',
        title: `求最小公倍数边长 ${sideLcm} cm`,
        text: `拼出的大正方形边长既是长 ${len} cm 的整数倍，又是宽 ${wid} cm 的整数倍，最小公倍数是 ${sideLcm} cm！`,
        formula: `最小正方形边长 = lcm(${len}, ${wid}) = ${sideLcm}（cm）`,
        camera: 'iso_45',
        visibleIds: ['bar_lcm_x', 'bar_lcm_y', 'grid_lcm'],
        highlightIds: ['bar_lcm_x', 'bar_lcm_y'],
        gridRevealRatio: 0.25,
        tone: 'focus',
        keyMoment: true,
      },
      {
        id: 'lcm_2',
        title: `拼成大正方形：需 ${totalBricks} 块`,
        text: `拼成最小正方形边长是 ${sideLcm} 厘米，至少需要 ${totalBricks} 块小长方形！`,
        formula: `最少块数 = (${sideLcm}÷${len}) × (${sideLcm}÷${wid}) = ${colsNeeded} × ${rowsNeeded} = ${totalBricks}（块）`,
        camera: 'top_ortho',
        visibleIds: ['bar_lcm_x', 'bar_lcm_y', 'grid_lcm'],
        highlightIds: ['grid_lcm'],
        gridRevealRatio: 1,
        tone: 'ok',
        keyMoment: true,
        final: true,
      },
    ];

    const { idToNumericMap, numericToIdMap } = attachNumericMaps(bars, [], [], gridTiles);
    return {
      archetype,
      isValid: true,
      title: params.titleOverride ?? `最小公倍数拼正方形（lcm=${sideLcm}）`,
      bars,
      nodes: [],
      links: [],
      gridTiles,
      stepSnapshots,
      idToNumericMap,
      numericToIdMap,
      equationLines: stepSnapshots.map((s) => s.formula ?? s.title),
      summaryText: `最小正方形边长 ${sideLcm} cm，至少需 ${colsNeeded} × ${rowsNeeded} = ${totalBricks} 块`,
      fullAnswerText,
    };
  }

  if (archetype === 'custom_declarative') {
    const hasCustomAnswerMetadata =
      typeof params.finalAnswer === 'number' ||
      Boolean(
        (params.summaryText && params.summaryText.trim()) ||
          (params.fullAnswerText && params.fullAnswerText.trim()) ||
          (params.equationLines && params.equationLines.length > 0) ||
          (params.expression && params.expression.trim())
      );

    if (hasCustomAnswerMetadata) {
      const unit = (params.unitLabel && params.unitLabel.trim()) || '';
      const val =
        typeof params.finalAnswer === 'number' && Number.isFinite(params.finalAnswer)
          ? params.finalAnswer
          : 1;
      const customTitle =
        (params.titleOverride && params.titleOverride.trim()) ||
        (params.title && params.title.trim()) ||
        '原题数量关系推演';
      const summaryText =
        (params.summaryText && params.summaryText.trim()) ||
        (params.finalAnswerText && params.finalAnswerText.trim()) ||
        (typeof params.finalAnswer === 'number'
          ? `结果 = ${formatNumber(params.finalAnswer)}${unit ? ` ${unit}` : ''}`
          : customTitle);
      const fullAnswerText =
        (params.fullAnswerText && params.fullAnswerText.trim()) || summaryText;
      const bars: UniversalBarSpec[] = [
        {
          id: 'bar_custom_ans',
          label: typeof params.finalAnswer === 'number' ? '解答结果' : '核心结论',
          value: Math.max(0.1, Math.abs(val)),
          unit,
          color: '#10b981',
          row: 0,
        },
      ];
      const stepSnapshots: UniversalStepSnapshot[] = [
        {
          id: 'custom_meta_1',
          title: customTitle,
          text: fullAnswerText,
          formula: summaryText,
          camera: 'iso_45',
          visibleIds: ['bar_custom_ans'],
          highlightIds: ['bar_custom_ans'],
          tone: 'ok',
          keyMoment: true,
          final: true,
        },
      ];
      const { idToNumericMap, numericToIdMap } = attachNumericMaps(bars, [], []);
      return {
        archetype: 'custom_declarative',
        isValid: true,
        title: customTitle,
        bars,
        nodes: [],
        links: [],
        stepSnapshots,
        idToNumericMap,
        numericToIdMap,
        equationLines:
          params.equationLines && params.equationLines.length > 0
            ? params.equationLines
            : [summaryText],
        summaryText,
        fullAnswerText,
        ...(typeof params.finalAnswer === 'number' ? { finalAnswer: params.finalAnswer } : {}),
      };
    }

    return solveUniversalMath({
      ...DEFAULT_UNIVERSAL_MATH_PRESETS.custom_declarative,
      ...(params.titleOverride ? { titleOverride: params.titleOverride } : {}),
      ...(params.title ? { title: params.title } : {}),
    });
  }

  // =========================================================================
  // Archetype 6: age_invariant (年龄差不变倍比复合题)
  // =========================================================================
  const childNow = clampInt(params.childAgeNow ?? 8, 2, 20);
  const targetMult = clampInt(params.targetMultiple ?? 3, 2, 5);
  const rawParentNow = clampInt(params.parentAgeNow ?? 32, childNow + 12, 65);
  // Normalize parentAgeNow if needed so ageDiff is cleanly divisible by (targetMult - 1)
  const multDiff = targetMult - 1;
  const rawDiff = rawParentNow - childNow;
  const rem = rawDiff % multDiff;
  const ageDiff = rem === 0 ? rawDiff : rawDiff + (multDiff - rem);
  const parentNow = childNow + ageDiff;

  const childAtTarget = ageDiff / multDiff;
  const parentAtTarget = childAtTarget * targetMult;
  const deltaYears = childAtTarget - childNow;
  const timeWord =
    deltaYears > 0
      ? `${deltaYears} 年后`
      : deltaYears < 0
        ? `${Math.abs(deltaYears)} 年前`
        : '今年正好';

  const bars: UniversalBarSpec[] = [
    {
      id: 'bar_child',
      label: '孩子年龄(1份)',
      value: childAtTarget,
      unit: '岁',
      color: '#3b82f6',
      row: 0,
    },
    {
      id: 'bar_parent',
      label: `爸爸年龄(${targetMult}份)`,
      value: parentAtTarget,
      unit: '岁',
      color: '#ea580c',
      row: 1,
      segments: [
        { label: `与孩子同长(${childAtTarget}岁)`, value: childAtTarget, color: '#3b82f6' },
        { label: `永恒年龄差(${ageDiff}岁=${multDiff}份)`, value: ageDiff, color: '#f59e0b' },
      ],
    },
  ];

  const fullAnswerText = `抓核心不变量“年龄差永远不变”：今年孩子 ${childNow} 岁、爸爸 ${parentNow} 岁，两人相差 ${parentNow} - ${childNow} = ${ageDiff} 岁；当爸爸年龄是孩子的 ${targetMult} 倍时，年龄差 ${ageDiff} 岁正好对应 ${targetMult} - 1 = ${multDiff} 份，算出那时孩子是 ${ageDiff} ÷ ${multDiff} = ${childAtTarget} 岁，对比今年 ${childNow} 岁可知是${deltaYears >= 0 ? `${childAtTarget} - ${childNow} = ${deltaYears} 年后` : `${childNow} - ${childAtTarget} = ${Math.abs(deltaYears)} 年前`}！`;

  const stepSnapshots: UniversalStepSnapshot[] = [
    {
      id: 'age_1',
      title: `锁定永恒年龄差 ${ageDiff} 岁`,
      text: `今年孩子 ${childNow} 岁，爸爸 ${parentNow} 岁。不管过去还是未来，两人每年同长 1 岁，年龄差 ${parentNow} - ${childNow} = ${ageDiff} 岁永远不变！`,
      formula: `年龄差不变：${parentNow} - ${childNow} = ${ageDiff}（岁）`,
      camera: 'iso_45',
      visibleIds: ['bar_child', 'bar_parent'],
      highlightIds: ['bar_parent'],
      barValueOverrides: { bar_child: childNow, bar_parent: parentNow },
      tone: 'focus',
      keyMoment: true,
    },
    {
      id: 'age_2',
      title: `差倍对齐求${timeWord}`,
      text: `抓住年龄差 ${ageDiff} 岁永远不变，算出那时孩子 ${childAtTarget} 岁，即 ${timeWord}！`,
      formula: `孩子那时 = ${ageDiff} ÷ (${targetMult} - 1) = ${childAtTarget} 岁 ⇒ ${timeWord}`,
      camera: 'iso_45',
      visibleIds: ['bar_child', 'bar_parent'],
      highlightIds: ['bar_child', 'bar_parent'],
      barValueOverrides: { bar_child: childAtTarget, bar_parent: parentAtTarget },
      tone: 'ok',
      keyMoment: true,
      final: true,
    },
  ];

  const { idToNumericMap, numericToIdMap } = attachNumericMaps(bars, [], []);
  return {
    archetype: 'age_invariant',
    isValid: true,
    title: params.titleOverride ?? `年龄差不变倍比推演（恒差 ${ageDiff} 岁）`,
    bars,
    nodes: [],
    links: [],
    stepSnapshots,
    idToNumericMap,
    numericToIdMap,
    equationLines: stepSnapshots.map((s) => s.formula ?? s.title),
    summaryText: `年龄差恒为 ${ageDiff} 岁，对应 ${multDiff} 份 ⇒ 孩子 ${childAtTarget} 岁（${timeWord}）`,
    fullAnswerText,
  };
}

/**
 * Continuous [0, 1] kinematic sampler for Engine 13: UNIVERSAL_MATH_3D.
 * Smoothly interpolates bar values, visibility, link arcs, and grid tiles across stepSnapshots!
 */
export function sampleUniversalMath(
  params: UniversalMathParams,
  solution: UniversalMathSolution,
  rawProgress: number
): UniversalMathSample {
  const p = clamp(rawProgress, 0, 1);
  void params;
  const snaps = solution.stepSnapshots;
  const count = snaps.length;

  const allIds = [
    ...solution.bars.map((b) => b.id),
    ...solution.nodes.map((n) => n.id),
    ...solution.links.map((l) => l.id),
    ...(solution.gridTiles ? [solution.gridTiles.id] : []),
  ];

  if (count === 0) {
    const baseValues: Record<string, number> = {};
    solution.bars.forEach((b) => {
      baseValues[b.id] = b.value;
    });
    return {
      progress: p,
      phaseLabel: solution.title,
      activeStepIndex: 0,
      prevStepIndex: 0,
      stepLerpT: 1,
      visibleIds: allIds,
      highlightIds: [],
      interpolatedBarValues: baseValues,
      linkDrawRatio: p,
      gridTileRevealRatio: p,
    };
  }

  const exactFloat = count === 1 ? 0 : p * (count - 1);
  const prevIdx = Math.min(count - 1, Math.floor(exactFloat));
  const nextIdx = Math.min(count - 1, prevIdx + 1);
  const rawFrac = exactFloat - prevIdx;
  const stepLerpT = rawFrac * rawFrac * (3 - 2 * rawFrac);
  const activeIdx = rawFrac >= 0.55 ? nextIdx : prevIdx;

  const prevSnap = snaps[prevIdx];
  const nextSnap = snaps[nextIdx];
  const activeSnap = snaps[activeIdx];

  const interpolatedBarValues: Record<string, number> = {};
  solution.bars.forEach((bar) => {
    const v0 = prevSnap.barValueOverrides?.[bar.id] ?? bar.value;
    const v1 = nextSnap.barValueOverrides?.[bar.id] ?? bar.value;
    interpolatedBarValues[bar.id] = v0 + (v1 - v0) * stepLerpT;
  });

  const visibleIds =
    rawFrac > 0.12
      ? nextSnap.visibleIds ?? allIds
      : prevSnap.visibleIds ?? allIds;

  const highlightIds = activeSnap.highlightIds ?? [];

  const g0 = prevSnap.gridRevealRatio ?? (prevIdx === 0 ? 0.2 : 1);
  const g1 = nextSnap.gridRevealRatio ?? 1;
  const gridTileRevealRatio = g0 + (g1 - g0) * stepLerpT;
  const linkDrawRatio = count === 1 ? p : clamp(0.35 + 0.65 * stepLerpT, 0, 1);

  return {
    progress: p,
    phaseLabel: `${activeSnap.title}${activeSnap.formula ? ` ｜ ${activeSnap.formula}` : ''}`,
    activeStepIndex: activeIdx,
    prevStepIndex: prevIdx,
    stepLerpT,
    visibleIds,
    highlightIds,
    interpolatedBarValues,
    linkDrawRatio,
    gridTileRevealRatio,
  };
}

/**
 * Generates step-by-step SolutionStep[] walkthrough script for Engine 13: UNIVERSAL_MATH_3D.
 * 100% synced with stepSnapshots, progress [0..1], and StageSpotlight faceIds!
 */
function compactFinalStepText(raw: string, fallbackSummary: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= 45) return trimmed;
  // Prefer the concluding clause(s) at the end of the text if between 14 and 45 chars
  const sentences = trimmed
    .split(/(?<=[。！？；])/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length > 1) {
    const tailSent = sentences[sentences.length - 1];
    if (tailSent.length >= 14 && tailSent.length <= 45) {
      return tailSent;
    }
  }
  const clauses = trimmed
    .split(/[；，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (clauses.length >= 2) {
    let acc = clauses[clauses.length - 1];
    for (let i = clauses.length - 2; i >= 0; i--) {
      const candidate = `${clauses[i]}，${acc}`;
      if (candidate.length <= 44) {
        acc = candidate;
      } else {
        break;
      }
    }
    if (acc.length >= 12 && acc.length <= 45) {
      return /[。！？]$/.test(acc) ? acc : `${acc}！`;
    }
  }
  const sumClean = fallbackSummary.trim();
  if (sumClean.length >= 10 && sumClean.length <= 45) {
    return /[。！？]$/.test(sumClean) ? sumClean : `得出结论：${sumClean}！`;
  }
  return `${trimmed.slice(0, 42).replace(/[，、；：]+$/, '')}！`;
}

export function buildUniversalMathScript(
  params: UniversalMathParams,
  givenSolution?: UniversalMathSolution,
  itemId = 'universal_math'
): SolutionStep[] {
  const sol = givenSolution ?? solveUniversalMath(params);
  const snaps = sol.stepSnapshots;
  const count = snaps.length;

  if (count === 0) {
    return finalizeDrafts(itemId, [
      {
        title: sol.title,
        final: true,
        text: compactFinalStepText(sol.fullAnswerText, sol.summaryText),
        formula: sol.summaryText,
        camera: 'iso_45',
        from: 0,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: { tone: 'ok', event: true },
      },
    ]);
  }

  const introEnd = count === 1 ? 1 : Math.min(0.14, 0.25 / Math.max(1, count - 1));
  const drafts: StepDraft[] = snaps.map((snap, idx) => {
    const isFinal = Boolean(snap.final || idx === count - 1);
    const prevTarget =
      idx === 0 ? 0 : idx === 1 ? introEnd : (idx - 1) / Math.max(1, count - 1);
    const curTarget =
      count === 1 ? 1 : idx === 0 ? introEnd : idx / (count - 1);
    const faceIds = (snap.highlightIds ?? [])
      .map((id) => sol.idToNumericMap[id])
      .filter((n): n is number => typeof n === 'number');

    return {
      title: snap.title,
      final: isFinal,
      text: isFinal ? compactFinalStepText(snap.text, sol.summaryText) : snap.text,
      formula: snap.formula,
      camera: snap.camera ?? 'iso_45',
      from: prevTarget,
      to: curTarget,
      moveMs: 1200,
      keyMoment: snap.keyMoment ?? idx === count - 1,
      spotlight: {
        tone: snap.tone ?? (idx === count - 1 ? 'ok' : 'focus'),
        event: Boolean(snap.keyMoment || idx === count - 1),
        faceIds,
        landmarkName: snap.id,
        equationLines: [idx],
        revealEquationLines: idx + 1,
      },
    };
  });

  return finalizeDrafts(itemId, drafts);
}

export function buildUniversalMathScriptObject(
  params: UniversalMathParams,
  givenSolution?: UniversalMathSolution,
  itemId = 'universal_math'
): SolutionScript {
  const sol = givenSolution ?? solveUniversalMath(params);
  const steps = buildUniversalMathScript(params, sol, itemId);
  return {
    key: `${itemId}|${sol.archetype}|${sol.summaryText}`,
    steps,
    answerText: steps.length > 0 ? steps[steps.length - 1].text : sol.fullAnswerText,
  };
}
