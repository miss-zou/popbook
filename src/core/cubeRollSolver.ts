import type {
  ActDefinition,
  BottomPivotEdge,
  CubeFaces,
  CubeFaceMap,
  CubeFaceSlot,
  CubeRollParams,
  CubeRollSolidKind,
  CubeRollSolution,
  CubeRollStepState,
  GroundStampRecord,
  RollDirection,
  SolutionScript,
  SolutionSpotlight,
  SolutionStep,
  SpotlightCell,
  StampShapeName,
} from './schema';
import type { LiveNarration } from './narrator';

export type {
  BottomPivotEdge,
  CubeFaces,
  CubeFaceMap,
  CubeFaceSlot,
  CubeRollParams,
  CubeRollSolidKind,
  CubeRollSolution,
  CubeRollStepState,
  GroundStampRecord,
  RollDirection,
  StampShapeName,
};

export interface CubeRollSample {
  progress: number;
  /** Continuous step cursor in [0, totalSteps] */
  stepFloat: number;
  /** Last completed discrete step index in [0, totalSteps] */
  completedStepIndex: number;
  /** Currently rolling 1-based step index, or null when resting flat */
  activeStepIndex: number | null;
  /** Fractional progress within the active 90° roll in [0, 1) */
  localStepT: number;
  /** Current angle around the active bottom contact edge in degrees [0, 90] */
  activeEdgeAngleDeg: number;
  activePivotEdge: BottomPivotEdge | null;
  /** World-space midpoint of the active bottom contact edge [x, 0, z], or null when resting */
  pivotWorldPos: [number, number, number] | null;
  /** Exact world-space center of the unit cube (S=1: y=0.5 flat, peaks at √2/2≈0.7071 at 45°) */
  centerWorldPos: [number, number, number];
  /** Exact world-space rigid-body quaternion [x, y, z, w] */
  quaternion: [number, number, number, number];
  /** Equivalent XYZ Euler angles [rx, ry, rz] in radians */
  eulerXYZ: [number, number, number];
  /** Discrete state corresponding to the current/nearest step */
  currentDiscreteState: CubeRollStepState;
}

export interface CubeRollItemLike {
  id: string;
  title?: string;
  acts: ActDefinition[];
  clueText: string;
  fullAnswerText: string;
  cubeRoll?: CubeRollParams;
}

/* ==================== Pure Quaternion & Grid Math ==================== */

export type Quat4 = [number, number, number, number];

export function cellWorldCenter(
  row: number,
  col: number,
  rows: number,
  cols: number
): [number, number] {
  const cx = col - (cols - 1) / 2;
  const cz = row - (rows - 1) / 2;
  return [cx, cz];
}

export function getCellTitle(
  row: number,
  col: number,
  cellLabels?: Record<string, string>
): string {
  const custom = cellLabels?.[`${row},${col}`];
  if (custom !== undefined) return custom;
  return `(${row + 1},${col + 1})`;
}

export function quatFromAxisAngle(
  axis: [number, number, number],
  angleRad: number
): Quat4 {
  const half = angleRad / 2;
  const s = Math.sin(half);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)];
}

export function multiplyQuat(a: Quat4, b: Quat4): Quat4 {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function normalizeQuat(q: Quat4): Quat4 {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

export function rotateVecByQuat(
  v: [number, number, number],
  q: Quat4
): [number, number, number] {
  const [qx, qy, qz, qw] = q;
  const [vx, vy, vz] = v;
  // t = 2 * cross(q.xyz, v)
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  // v' = v + qw * t + cross(q.xyz, t)
  return [
    vx + qw * tx + (qy * tz - qz * ty),
    vy + qw * ty + (qz * tx - qx * tz),
    vz + qw * tz + (qx * ty - qy * tx),
  ];
}

export function quatToEulerXYZ(q: Quat4): [number, number, number] {
  const [x, y, z, w] = q;
  // Convert quaternion to 3x3 rotation matrix elements for Three.js 'XYZ' intrinsic order
  const x2 = x + x;
  const y2 = y + y;
  const z2 = z + z;
  const xx = x * x2;
  const xy = x * y2;
  const xz = x * z2;
  const yy = y * y2;
  const yz = y * z2;
  const zz = z * z2;
  const wx = w * x2;
  const wy = w * y2;
  const wz = w * z2;

  const m11 = 1 - (yy + zz);
  const m12 = xy - wz;
  const m13 = xz + wy;
  const m22 = 1 - (xx + zz);
  const m23 = yz - wx;
  const m32 = yz + wx;
  const m33 = 1 - (xx + yy);

  const clampedM13 = Math.max(-1, Math.min(1, m13));
  const ry = Math.asin(clampedM13);
  let rx = 0;
  let rz = 0;
  if (Math.abs(clampedM13) < 0.999999) {
    rx = Math.atan2(-m23, m33);
    rz = Math.atan2(-m12, m11);
  } else {
    rx = Math.atan2(m32, m22);
    rz = 0;
  }
  return [rx, ry, rz];
}

/**
 * Permutes the 6 world-aligned face labels for a single 90° roll around the bottom contact edge.
 */
export function rollCubeFacesOnce(faces: CubeFaces, dir: RollDirection): CubeFaces {
  switch (dir) {
    case 'right':
      // Rolls +X around bottom-right edge (axis +Z, angle -π/2):
      // top -> right, right -> bottom, bottom -> left, left -> top
      return {
        top: faces.left,
        bottom: faces.right,
        front: faces.front,
        back: faces.back,
        left: faces.bottom,
        right: faces.top,
      };
    case 'left':
      // Rolls -X around bottom-left edge (axis +Z, angle +π/2):
      // top -> left, left -> bottom, bottom -> right, right -> top
      return {
        top: faces.right,
        bottom: faces.left,
        front: faces.front,
        back: faces.back,
        left: faces.top,
        right: faces.bottom,
      };
    case 'down':
      // Rolls +Z (toward viewer) around bottom-front edge (axis +X, angle +π/2):
      // top -> front, front -> bottom, bottom -> back, back -> top
      return {
        top: faces.back,
        bottom: faces.front,
        front: faces.top,
        back: faces.bottom,
        left: faces.left,
        right: faces.right,
      };
    case 'up':
      // Rolls -Z (away from viewer) around bottom-back edge (axis +X, angle -π/2):
      // top -> back, back -> bottom, bottom -> front, front -> top
      return {
        top: faces.front,
        bottom: faces.back,
        front: faces.bottom,
        back: faces.top,
        left: faces.left,
        right: faces.right,
      };
  }
}

export function stepKinematicsMeta(dir: RollDirection): {
  dRow: number;
  dCol: number;
  pivotEdge: BottomPivotEdge;
  pivotOffsetFromCell: [number, number, number];
  axis: [number, number, number];
  angleSign: 1 | -1;
  dirCn: string;
  edgeCn: string;
} {
  switch (dir) {
    case 'right':
      return {
        dRow: 0,
        dCol: 1,
        pivotEdge: 'right_bottom',
        pivotOffsetFromCell: [0.5, 0, 0],
        axis: [0, 0, 1],
        angleSign: -1,
        dirCn: '向右',
        edgeCn: '右底棱',
      };
    case 'left':
      return {
        dRow: 0,
        dCol: -1,
        pivotEdge: 'left_bottom',
        pivotOffsetFromCell: [-0.5, 0, 0],
        axis: [0, 0, 1],
        angleSign: 1,
        dirCn: '向左',
        edgeCn: '左底棱',
      };
    case 'down':
      return {
        dRow: 1,
        dCol: 0,
        pivotEdge: 'front_bottom',
        pivotOffsetFromCell: [0, 0, 0.5],
        axis: [1, 0, 0],
        angleSign: 1,
        dirCn: '向下（向前）',
        edgeCn: '前底棱',
      };
    case 'up':
      return {
        dRow: -1,
        dCol: 0,
        pivotEdge: 'back_bottom',
        pivotOffsetFromCell: [0, 0, -0.5],
        axis: [1, 0, 0],
        angleSign: -1,
        dirCn: '向上（向后）',
        edgeCn: '后底棱',
      };
  }
}

export function normalizeRollDirection(raw: string): RollDirection {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'right' || s === 'e' || s === 'east' || s === '右' || s === '向右' || s === '往右') {
    return 'right';
  }
  if (s === 'left' || s === 'w' || s === 'west' || s === '左' || s === '向左' || s === '往左') {
    return 'left';
  }
  if (
    s === 'down' ||
    s === 's' ||
    s === 'south' ||
    s === 'forward' ||
    s === '下' ||
    s === '前' ||
    s === '向下' ||
    s === '向前' ||
    s === '往前'
  ) {
    return 'down';
  }
  if (
    s === 'up' ||
    s === 'n' ||
    s === 'north' ||
    s === 'backward' ||
    s === '上' ||
    s === '后' ||
    s === '向上' ||
    s === '向后' ||
    s === '往后'
  ) {
    return 'up';
  }
  return 'right';
}

export function resolveInitialBoxDims(
  solidKind: CubeRollSolidKind,
  boxDims?: [number, number, number]
): [number, number, number] {
  if (solidKind !== 'cuboid') {
    return [1, 1, 1];
  }
  if (
    Array.isArray(boxDims) &&
    boxDims.length === 3 &&
    boxDims.every((v) => typeof v === 'number' && Number.isFinite(v) && v > 0.05)
  ) {
    return [
      Number(boxDims[0].toFixed(4)),
      Number(boxDims[1].toFixed(4)),
      Number(boxDims[2].toFixed(4)),
    ];
  }
  return [1, 0.55, 1];
}

export function classifyStampShape(widthX: number, depthZ: number): StampShapeName {
  return Math.abs(widthX - depthZ) < 1e-4 ? '正方形' : '长方形';
}

export function buildDefaultCuboidFaces(boxDims: [number, number, number]): CubeFaces {
  const [wx, hy, dz] = boxDims;
  const tb = classifyStampShape(wx, dz);
  const fb = classifyStampShape(wx, hy);
  const lr = classifyStampShape(dz, hy);
  return {
    top: tb,
    bottom: tb,
    front: fb,
    back: fb,
    left: lr,
    right: lr,
  };
}

function rollBoxDimsAndCenterOnce(
  curDims: [number, number, number],
  curCenter: [number, number, number],
  dir: RollDirection
): {
  nextDims: [number, number, number];
  nextCenter: [number, number, number];
} {
  const [curX, curY, curZ] = curDims;
  const [cx, , cz] = curCenter;
  switch (dir) {
    case 'right': {
      const nextDims: [number, number, number] = [curY, curX, curZ];
      const nextCx = Number((cx + (curX + curY) / 2).toFixed(4));
      return {
        nextDims,
        nextCenter: [nextCx, Number((nextDims[1] / 2).toFixed(4)), cz],
      };
    }
    case 'left': {
      const nextDims: [number, number, number] = [curY, curX, curZ];
      const nextCx = Number((cx - (curX + curY) / 2).toFixed(4));
      return {
        nextDims,
        nextCenter: [nextCx, Number((nextDims[1] / 2).toFixed(4)), cz],
      };
    }
    case 'down': {
      const nextDims: [number, number, number] = [curX, curZ, curY];
      const nextCz = Number((cz + (curZ + curY) / 2).toFixed(4));
      return {
        nextDims,
        nextCenter: [cx, Number((nextDims[1] / 2).toFixed(4)), nextCz],
      };
    }
    case 'up': {
      const nextDims: [number, number, number] = [curX, curZ, curY];
      const nextCz = Number((cz - (curZ + curY) / 2).toFixed(4));
      return {
        nextDims,
        nextCenter: [cx, Number((nextDims[1] / 2).toFixed(4)), nextCz],
      };
    }
  }
}

/* ==================== Deterministic Solver & Continuous Sampler ==================== */

export function solveCubeRoll(params: CubeRollParams): CubeRollSolution {
  const {
    rows,
    cols,
    startRow,
    startCol,
    targetFaceLabel,
    questionSlot = 'bottom',
    cellLabels,
  } = params;
  const solidKind: CubeRollSolidKind = params.solidKind === 'cuboid' ? 'cuboid' : 'cube';
  const initDims = resolveInitialBoxDims(solidKind, params.boxDims);
  const steps: RollDirection[] = (params.steps || []).map((d) => normalizeRollDirection(d));
  const initialFaces: CubeFaces =
    params.initialFaces ??
    (solidKind === 'cuboid'
      ? buildDefaultCuboidFaces(initDims)
      : {
          top: targetFaceLabel ?? '蓝',
          bottom: '底',
          front: '前',
          back: '后',
          left: '左',
          right: '右',
        });

  const initialQuat: Quat4 = [0, 0, 0, 1];
  const startTitle = getCellTitle(startRow, startCol, cellLabels);
  const [startCx, startCz] = cellWorldCenter(startRow, startCol, rows, cols);
  const initCenter: [number, number, number] = [
    Number(startCx.toFixed(4)),
    Number((initDims[1] / 2).toFixed(4)),
    Number(startCz.toFixed(4)),
  ];
  const initStampShape = classifyStampShape(initDims[0], initDims[2]);
  const initStampDims: [number, number] = [initDims[0], initDims[2]];

  const states: CubeRollStepState[] = [
    {
      stepIndex: 0,
      direction: null,
      pivotEdge: null,
      rotationAxis: null,
      rotationAngleRad: 0,
      row: startRow,
      col: startCol,
      cellTitle: startTitle,
      faces: { ...initialFaces },
      stampLabel: solidKind === 'cuboid' ? initStampShape : initialFaces.bottom,
      topLabel:
        solidKind === 'cuboid' ? classifyStampShape(initDims[0], initDims[2]) : initialFaces.top,
      isTargetStamp: false,
      quaternion: initialQuat,
      curDims: [...initDims],
      worldCenter: [...initCenter],
      stampShape: initStampShape,
      stampDims: [...initStampDims],
    },
  ];

  const stampsByCell: Record<string, GroundStampRecord> = {};
  if (solidKind === 'cuboid') {
    stampsByCell[`${startRow},${startCol}`] = {
      row: startRow,
      col: startCol,
      cellTitle: startTitle,
      stampLabel: initStampShape,
      stepIndex: 0,
      isTargetStamp: initStampShape === '正方形',
      stampShape: initStampShape,
      stampDims: [...initStampDims],
      worldCenter: [...initCenter],
    };
  }
  const targetStampSteps: number[] = [];
  const targetStampCellTitles: string[] = [];
  let outOfBoundsStepIndex: number | null = null;

  let curRow = startRow;
  let curCol = startCol;
  let curFaces: CubeFaces = { ...initialFaces };
  let curQuat: Quat4 = initialQuat;
  let curDims: [number, number, number] = [...initDims];
  let curCenter: [number, number, number] = [...initCenter];

  for (let i = 0; i < steps.length; i++) {
    const dir = steps[i];
    const meta = stepKinematicsMeta(dir);
    const nextRow = curRow + meta.dRow;
    const nextCol = curCol + meta.dCol;

    if (
      outOfBoundsStepIndex === null &&
      (nextRow < 0 || nextRow >= rows || nextCol < 0 || nextCol >= cols)
    ) {
      outOfBoundsStepIndex = i + 1;
    }

    const nextFaces = rollCubeFacesOnce(curFaces, dir);
    const { nextDims, nextCenter } = rollBoxDimsAndCenterOnce(curDims, curCenter, dir);
    const stampShape = classifyStampShape(nextDims[0], nextDims[2]);
    const stampDims: [number, number] = [nextDims[0], nextDims[2]];
    const signedAngle = meta.angleSign * (Math.PI / 2);
    const dq = quatFromAxisAngle(meta.axis, signedAngle);
    const nextQuat = normalizeQuat(multiplyQuat(dq, curQuat));
    const stepIndex = i + 1;
    const cellTitle = getCellTitle(nextRow, nextCol, cellLabels);
    const effectiveStampLabel = solidKind === 'cuboid' ? stampShape : nextFaces.bottom;
    const effectiveTopLabel = solidKind === 'cuboid' ? stampShape : nextFaces.top;
    const isTargetStamp =
      solidKind === 'cuboid'
        ? stampShape === '正方形'
        : Boolean(targetFaceLabel) && nextFaces.bottom === targetFaceLabel;

    const stepState: CubeRollStepState = {
      stepIndex,
      direction: dir,
      pivotEdge: meta.pivotEdge,
      rotationAxis: meta.axis,
      rotationAngleRad: signedAngle,
      row: nextRow,
      col: nextCol,
      cellTitle,
      faces: nextFaces,
      stampLabel: effectiveStampLabel,
      topLabel: effectiveTopLabel,
      isTargetStamp,
      quaternion: nextQuat,
      curDims: [...nextDims],
      worldCenter: [...nextCenter],
      stampShape,
      stampDims,
    };

    states.push(stepState);
    stampsByCell[`${nextRow},${nextCol}`] = {
      row: nextRow,
      col: nextCol,
      cellTitle,
      stampLabel: effectiveStampLabel,
      stepIndex,
      isTargetStamp,
      stampShape,
      stampDims,
      worldCenter: [...nextCenter],
    };

    if (isTargetStamp) {
      targetStampSteps.push(stepIndex);
      targetStampCellTitles.push(cellTitle);
    }

    curRow = nextRow;
    curCol = nextCol;
    curFaces = nextFaces;
    curQuat = nextQuat;
    curDims = nextDims;
    curCenter = nextCenter;
  }

  const finalState = states[states.length - 1];
  const oppositePairs: Array<[string, string]> = [
    [finalState.faces.top, finalState.faces.bottom],
    [finalState.faces.front, finalState.faces.back],
    [finalState.faces.left, finalState.faces.right],
  ];

  if (solidKind === 'cuboid') {
    const stampShapes: StampShapeName[] = states.map((s) => s.stampShape ?? '长方形');
    let thirdStampShape: StampShapeName;
    if (states.length >= 3) {
      thirdStampShape = states[2].stampShape!;
    } else {
      const refDir: RollDirection = steps[0] ?? 'right';
      const r1 = rollBoxDimsAndCenterOnce(initDims, initCenter, refDir);
      const r2 = rollBoxDimsAndCenterOnce(r1.nextDims, r1.nextCenter, refDir);
      thirdStampShape = classifyStampShape(r2.nextDims[0], r2.nextDims[2]);
    }
    const hasSquareFace =
      Math.abs(initDims[0] - initDims[2]) < 1e-4 ||
      Math.abs(initDims[0] - initDims[1]) < 1e-4 ||
      Math.abs(initDims[2] - initDims[1]) < 1e-4;
    const altDirectionExplanation = hasSquareFace
      ? '换一个方向滚：若从平躺的正方形底面改向前/后滚，同样呈现「正方形 → 长方形 → 正方形 → 长方形」交替规律；若把立在窄长方形侧面的纸盒改向前/后绕侧面一圈滚，则会连续印出「长方形 → 长方形 → 长方形 → 长方形」！'
      : '换一个方向滚：由于长方体长、宽、高各不相等，六个面都是长方形，换方向滚动时同样由另外两组不同宽窄的长方形面两两交替印出「长方形 → 长方形 → 长方形 → 长方形」！';

    const summaryText =
      steps.length === 0
        ? `长方体纸盒平放在起点，第1次底面印出「${states[0].stampShape}」。`
        : states.length >= 2
          ? `第1次印出${states[0].stampShape}，第2次印出${states[1].stampShape}，接下来第3次印出的面是「${thirdStampShape}」！沿该方向滚动依次印出「${stampShapes.join(' → ')}」交替规律。${altDirectionExplanation}`
          : `第1次印出${states[0].stampShape}，第2次印出${states[1]?.stampShape ?? '长方形'}，接下来第3次印出的面是「${thirdStampShape}」！${altDirectionExplanation}`;

    return {
      totalSteps: steps.length,
      states,
      stampsByCell,
      targetStampSteps,
      targetStampCellTitles,
      oppositePairs,
      finalState,
      outOfBoundsStepIndex,
      summaryText,
      solidKind,
      boxDims: initDims,
      stampShapes,
      thirdStampShape,
      altDirectionExplanation,
    };
  }

  let summaryText = '';
  if (steps.length === 0) {
    summaryText = `正方体停在「${startTitle}」，当前顶面是「${initialFaces.top}」，底面是「${initialFaces.bottom}」。`;
  } else if (questionSlot === 'top') {
    summaryText = `共翻滚 ${steps.length} 步到达「${finalState.cellTitle}」，最终顶面是「${finalState.topLabel}」，底面印迹是「${finalState.stampLabel}」。`;
  } else if (targetStampCellTitles.length > 0) {
    summaryText = `共翻滚 ${steps.length} 步到达「${finalState.cellTitle}」：「${targetFaceLabel}」面共贴地印出 ${targetStampCellTitles.length} 次，依次落在 ${targetStampCellTitles.join('、')} 上！`;
  } else if (targetFaceLabel) {
    summaryText = `共翻滚 ${steps.length} 步到达「${finalState.cellTitle}」，底面印出「${finalState.stampLabel}」，顶面朝上为「${finalState.topLabel}」（「${targetFaceLabel}」面尚未贴地）。`;
  } else {
    summaryText = `共翻滚 ${steps.length} 步到达「${finalState.cellTitle}」，底面印出「${finalState.stampLabel}」，顶面朝上为「${finalState.topLabel}」。`;
  }

  return {
    totalSteps: steps.length,
    states,
    stampsByCell,
    targetStampSteps,
    targetStampCellTitles,
    oppositePairs,
    finalState,
    outOfBoundsStepIndex,
    summaryText,
  };
}

/**
 * Samples the exact continuous 3D rigid-body pose of the cube or cuboid at progress ∈ [0, 1].
 * Guarantees true bottom-edge pivot rolling (zero floating, zero sliding, zero ground penetration).
 */
export function sampleCubeRoll(
  params: CubeRollParams,
  solution: CubeRollSolution,
  progress: number
): CubeRollSample {
  const clamped = Math.max(0, Math.min(1, progress));
  const N = solution.totalSteps;
  const isCuboid = params.solidKind === 'cuboid' || solution.solidKind === 'cuboid';

  const getStateWorldCenter = (st: CubeRollStepState): [number, number, number] => {
    if (st.worldCenter) {
      return st.worldCenter;
    }
    const [cx, cz] = cellWorldCenter(st.row, st.col, params.rows, params.cols);
    const cy = st.curDims ? st.curDims[1] / 2 : 0.5;
    return [cx, cy, cz];
  };

  if (N === 0) {
    const s0 = solution.states[0];
    const c0 = getStateWorldCenter(s0);
    return {
      progress: clamped,
      stepFloat: 0,
      completedStepIndex: 0,
      activeStepIndex: null,
      localStepT: 0,
      activeEdgeAngleDeg: 0,
      activePivotEdge: null,
      pivotWorldPos: null,
      centerWorldPos: c0,
      quaternion: s0.quaternion,
      eulerXYZ: quatToEulerXYZ(s0.quaternion),
      currentDiscreteState: s0,
    };
  }

  const stepFloat = clamped * N;
  if (clamped >= 1 - 1e-7) {
    const sEnd = solution.states[N];
    const cEnd = getStateWorldCenter(sEnd);
    return {
      progress: 1,
      stepFloat: N,
      completedStepIndex: N,
      activeStepIndex: null,
      localStepT: 0,
      activeEdgeAngleDeg: 0,
      activePivotEdge: null,
      pivotWorldPos: null,
      centerWorldPos: cEnd,
      quaternion: sEnd.quaternion,
      eulerXYZ: quatToEulerXYZ(sEnd.quaternion),
      currentDiscreteState: sEnd,
    };
  }

  const k = Math.min(N - 1, Math.floor(stepFloat));
  const frac = stepFloat - k;
  const prevState = solution.states[k];

  if (frac <= 1e-6) {
    const cPrev = getStateWorldCenter(prevState);
    return {
      progress: clamped,
      stepFloat: k,
      completedStepIndex: k,
      activeStepIndex: null,
      localStepT: 0,
      activeEdgeAngleDeg: 0,
      activePivotEdge: null,
      pivotWorldPos: null,
      centerWorldPos: cPrev,
      quaternion: prevState.quaternion,
      eulerXYZ: quatToEulerXYZ(prevState.quaternion),
      currentDiscreteState: prevState,
    };
  }

  const nextState = solution.states[k + 1];
  const dir = normalizeRollDirection(nextState.direction!);
  const meta = stepKinematicsMeta(dir);
  const [cx, cy, cz] = getStateWorldCenter(prevState);
  const [curX, curY, curZ] =
    prevState.curDims ?? (isCuboid ? resolveInitialBoxDims('cuboid', params.boxDims) : [1, 1, 1]);

  const pivotOffsetX = dir === 'right' ? curX / 2 : dir === 'left' ? -curX / 2 : 0;
  const pivotOffsetZ = dir === 'down' ? curZ / 2 : dir === 'up' ? -curZ / 2 : 0;

  const pivotWorldPos: [number, number, number] = [
    cx + pivotOffsetX,
    0,
    cz + pivotOffsetZ,
  ];

  // Initial vector from contact pivot edge to rigid-body center at start of step k->k+1
  const initRel: [number, number, number] = [
    -pivotOffsetX,
    cy || curY / 2,
    -pivotOffsetZ,
  ];

  const alpha = frac * (Math.PI / 2);
  const signedAlpha = meta.angleSign * alpha;
  const dq = quatFromAxisAngle(meta.axis, signedAlpha);
  const rotatedRel = rotateVecByQuat(initRel, dq);

  const centerWorldPos: [number, number, number] = [
    pivotWorldPos[0] + rotatedRel[0],
    pivotWorldPos[1] + rotatedRel[1],
    pivotWorldPos[2] + rotatedRel[2],
  ];

  const quaternion = normalizeQuat(multiplyQuat(dq, prevState.quaternion));
  const completedStepIndex = frac >= 0.95 ? k + 1 : k;

  return {
    progress: clamped,
    stepFloat,
    completedStepIndex,
    activeStepIndex: k + 1,
    localStepT: frac,
    activeEdgeAngleDeg: Number(((alpha * 180) / Math.PI).toFixed(1)),
    activePivotEdge: meta.pivotEdge,
    pivotWorldPos,
    centerWorldPos,
    quaternion,
    eulerXYZ: quatToEulerXYZ(quaternion),
    currentDiscreteState: frac >= 0.5 ? nextState : prevState,
  };
}

/* ==================== Live Narration & 🎬 Solution Script Builders ==================== */

function sameRollParams(a?: CubeRollParams, b?: CubeRollParams | null): boolean {
  if (!a || !b) return true;
  if (
    (a.solidKind ?? 'cube') !== (b.solidKind ?? 'cube') ||
    JSON.stringify(a.boxDims ?? null) !== JSON.stringify(b.boxDims ?? null) ||
    a.rows !== b.rows ||
    a.cols !== b.cols ||
    a.startRow !== b.startRow ||
    a.startCol !== b.startCol ||
    a.targetFaceLabel !== b.targetFaceLabel ||
    a.steps.length !== b.steps.length
  ) {
    return false;
  }
  return a.steps.every((s, idx) => normalizeRollDirection(s) === normalizeRollDirection(b.steps[idx]));
}

export function buildCubeRollNarration(
  item: CubeRollItemLike,
  params: CubeRollParams,
  solution: CubeRollSolution
): LiveNarration {
  const isCuboid = params.solidKind === 'cuboid' || solution.solidKind === 'cuboid';
  const modified = !sameRollParams(item.cubeRoll, params);

  if (isCuboid) {
    const N = solution.totalSteps;
    const s0 = solution.states[0];
    const s1 = solution.states[1] ?? s0;
    const s2 = solution.states[2] ?? solution.finalState;
    const thirdShape = solution.thirdStampShape ?? s2.stampShape ?? '正方形';
    const stampShapes = solution.stampShapes ?? solution.states.map((s) => s.stampShape ?? '长方形');
    const altExplain =
      solution.altDirectionExplanation ??
      '换一个方向滚：若从平躺的正方形底面改向前/后滚，同样是「正方形 → 长方形」交替；若从立起的窄长方形侧面改向前/后绕侧面一圈滚，则会连续印出「长方形 → 长方形 → 长方形 → 长方形」！';

    const acts: ActDefinition[] = [
      {
        id: 'act1_cuboid_start',
        title: '第 1 幕 · 看纸盒与第1次印面',
        subtitle: `扁长方体纸盒平放在纸上：上下两个底面是正方形，四周四个侧面是窄长方形。第 1 次贴地印出「${s0.stampShape}」！`,
        cameraPreset: 'iso_45',
        defaultProgress: 0,
        quickQuestion: {
          prompt: `纸盒平放第 1 次印出「${s0.stampShape}」，向右滚立起第 2 次印出「${s1.stampShape}」，继续同方向滚第 3 次会印出什么形状？`,
          options: ['正方形', '窄长方形', '三角形'],
          correctIndex: thirdShape === '正方形' ? 0 : 1,
          feedbackCorrect: `完全正确！立起的纸盒再向右倒下平躺，原来朝上的正方形顶面翻到底下，第 3 次印出「${thirdShape}」！`,
          feedbackRetry: '观察立起来的纸盒：它右侧正对着地面的那一大块面是什么形状？翻下来就会印出它哦！',
        },
      },
      {
        id: 'act2_cuboid_step1',
        title: '第 2 幕 · 第1滚立起印长方形',
        subtitle:
          N >= 1
            ? `绕右底棱翻滚 90° 立起来：窄侧面贴到纸上，紧挨着第 1 个印迹印出第 2 次图形——「${s1.stampShape}」！`
            : '请点击方向键开始翻滚纸盒观察印迹形状。',
        cameraPreset: 'iso_45',
        defaultProgress: N >= 1 ? 1 / N : 0,
      },
      {
        id: 'act3_cuboid_step2',
        title: '第 3 幕 · 揭晓第3次印面(?)',
        subtitle:
          N >= 2
            ? `再向右翻滚 90° 重新平躺：第 3 次印出的面是「${thirdShape}」！继续滚呈现「${stampShapes.join(' → ')}」交替规律！`
            : solution.summaryText,
        cameraPreset: 'iso_45',
        defaultProgress: N >= 2 ? 2 / N : 1,
      },
      {
        id: 'act4_cuboid_alt_dir',
        title: '第 4 幕 · 换一个方向滚呢？',
        subtitle: altExplain,
        cameraPreset: 'top_ortho',
        defaultProgress: 1,
      },
    ];

    const fullAnswerText =
      N === 0
        ? `【长方体纸盒滚印状态】纸盒平放在起点，第 1 次贴地印出「${s0.stampShape}」。点击方向键向任意方向滚动验证印迹规律！`
        : `【长方体纸盒滚印解答】① 沿当前方向滚动：第 1 次平放印出「${s0.stampShape}」，第 2 次立起印出「${s1.stampShape}」，接下来第 3 次重新平躺印出的面是「${thirdShape}」，继续滚动呈现「${stampShapes.join(' → ')}」每两步一循环的交替规律！② ${altExplain}`;

    return {
      acts,
      clueText:
        '长方体滚印规律：每次绕底棱无滑动翻滚 90°，相邻贴地的面两两垂直；平放与立起交替时印出「正方形 → 长方形 → 正方形 → 长方形」，立在侧面绕四个窄侧面滚一圈则全印出长方形！',
      fullAnswerText,
      isModifiedFromOriginal: modified,
    };
  }

  if (!modified && item.id === 'bsdb_4a_p83_roll_cube') {
    return {
      acts: item.acts,
      clueText: item.clueText,
      fullAnswerText: item.fullAnswerText,
      isModifiedFromOriginal: false,
    };
  }

  const N = solution.totalSteps;
  const startState = solution.states[0];
  const endState = solution.finalState;
  const target = params.targetFaceLabel;
  const firstHitStep = solution.targetStampSteps[0];
  const firstHitTitle = solution.targetStampCellTitles[0];

  const acts: ActDefinition[] = item.acts.map((act, idx) => {
    if (idx === 0) {
      return {
        ...act,
        defaultProgress: 0,
        subtitle: `起点「${startState.cellTitle}」处，顶面是「${startState.topLabel}」、底面是「${startState.stampLabel}」。当前共设定 ${N} 步翻滚路径。`,
      };
    }
    if (idx === 1) {
      const midStep = firstHitStep ?? Math.min(N, Math.max(1, Math.ceil(N / 2)));
      const midProgress = N > 0 ? midStep / N : 0;
      const midState = solution.states[midStep] ?? startState;
      return {
        ...act,
        defaultProgress: midProgress,
        subtitle: firstHitTitle
          ? `翻滚到第 ${firstHitStep} 步（「${firstHitTitle}」）：「${target}」面绕底棱拍向地面，留下第 1 个醒目印章！`
          : `翻滚到第 ${midStep} 步（「${midState.cellTitle}」）：此时底面印出「${midState.stampLabel}」，顶面变为「${midState.topLabel}」。`,
      };
    }
    if (idx === 2) {
      return {
        ...act,
        defaultProgress: 1,
        subtitle: solution.summaryText,
      };
    }
    return {
      ...act,
      defaultProgress: 1,
      subtitle: `自由实验：当前位于「${endState.cellTitle}」（顶:${endState.topLabel} / 底:${endState.stampLabel}），点方向键继续向上下左右翻滚！`,
    };
  });

  const fullAnswerText =
    N === 0
      ? `【当前翻滚状态】正方体位于起点「${startState.cellTitle}」（顶面：${startState.topLabel}，底面：${startState.stampLabel}），尚未翻滚。请点击下方方向键开始翻滚实验！`
      : solution.targetStampCellTitles.length > 0
        ? `【当前翻滚解答】从「${startState.cellTitle}」出发共翻滚 ${N} 步到达「${endState.cellTitle}」。「${target}」面共贴地印出 ${solution.targetStampCellTitles.length} 次，依次落在：${solution.targetStampCellTitles.join('、')}；最终顶面为「${endState.topLabel}」，底面为「${endState.stampLabel}」。`
        : `【当前翻滚解答】从「${startState.cellTitle}」出发共翻滚 ${N} 步到达「${endState.cellTitle}」，沿途底面依次印出 ${solution.states
            .slice(1)
            .map((s) => `${s.cellTitle}[${s.stampLabel}]`)
            .join(' → ')}，最终顶面为「${endState.topLabel}」，底面为「${endState.stampLabel}」。`;

  return {
    acts,
    clueText:
      '翻滚规律：每次绕接触地面的底棱精确转 90°；沿同一方向连滚 4 次回原朝向（周期为 4），且三组相对面永远成对不变！',
    fullAnswerText,
    isModifiedFromOriginal: modified,
  };
}

const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩', '⑪', '⑫'];
const circled = (i: number) => CIRCLED[i] ?? `${i + 1}.`;
const calcHoldMs = (text: string, keyMoment?: boolean) =>
  Math.max(2600, text.length * 165) + (keyMoment ? 600 : 0);

/**
 * Generates step-by-step 🎬 动画讲解 SolutionStep[] for CUBE_ROLL_STAMP.
 * Each roll step leaves a ground stamp and flashes the landed cell via spotlight.cells!
 */
export function buildCubeRollSolutionScript(
  item: CubeRollItemLike,
  params: CubeRollParams,
  solution: CubeRollSolution
): SolutionStep[] {
  const N = solution.totalSteps;
  const s0 = solution.states[0];
  const target = params.targetFaceLabel;
  const narration = buildCubeRollNarration(item, params, solution);

  const isCuboid = params.solidKind === 'cuboid' || solution.solidKind === 'cuboid';
  if (isCuboid) {
    const stampShapes = solution.stampShapes ?? solution.states.map((s) => s.stampShape ?? '长方形');
    const thirdShape =
      solution.thirdStampShape ?? solution.states[2]?.stampShape ?? '正方形';
    const altExplain =
      solution.altDirectionExplanation ??
      '换一个方向滚：若从平躺的正方形底面改向前/后滚，同样呈现「正方形 → 长方形 → 正方形 → 长方形」交替规律；若把立在窄长方形侧面的纸盒改向前/后绕侧面一圈滚，则会连续印出「长方形 → 长方形 → 长方形 → 长方形」！';

    if (N === 0) {
      const text0 = `长方体纸盒平放在起点，底面贴纸印出第 1 个图形——${s0.stampShape}。请添加翻滚步继续观察。`;
      return [
        {
          id: `${item.id}_cuboid_0`,
          label: '① 看第 1 次印面',
          text: text0,
          camera: 'iso_45',
          from: 0,
          to: 0,
          moveMs: 0,
          holdMs: calcHoldMs(text0),
          spotlight: {
            tone: 'focus',
            cells: [{ row: s0.row, col: s0.col, tone: 'focus' }],
          },
        },
      ];
    }

    const s1 = solution.states[1] ?? s0;
    const s2 = solution.states[2] ?? solution.finalState;
    const cuboidDrafts: Array<{
      title: string;
      final?: boolean;
      text: string;
      formula?: string;
      camera?: 'top_ortho' | 'iso_45' | 'side_low';
      from?: number;
      to: number;
      moveMs: number;
      keyMoment?: boolean;
      spotlight?: SolutionSpotlight;
    }> = [
      {
        title: '看纸盒与第1次印面',
        text: `观察这个长方体纸盒：平放在纸上时，上下两个大底面是${s0.stampShape}，四周四个侧面是窄长方形，纸面上第 1 次印出「${s0.stampShape}」。`,
        formula: `第 1 次印面 → ${s0.stampShape}`,
        camera: 'iso_45',
        from: 0,
        to: 0,
        moveMs: 0,
        spotlight: {
          tone: 'focus',
          cells: [{ row: s0.row, col: s0.col, tone: 'focus' }],
        },
      },
      {
        title: '第1滚立起印长方形',
        text: `绕底棱翻滚 90° 立起来：右侧的窄侧面贴到纸上，紧挨着第 1 个印框印出第 2 次图形——「${s1.stampShape}」！`,
        formula: `第 2 次印面 → ${s1.stampShape}`,
        camera: 'iso_45',
        from: 0,
        to: Math.min(1, 1 / N),
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          cells: [{ row: s1.row, col: s1.col, tone: 'focus' }],
        },
      },
    ];

    if (N >= 2) {
      cuboidDrafts.push({
        title: '第2滚平躺揭晓问号',
        text: `继续沿同一方向绕底棱翻滚 90° 重新平躺：原来立在侧边的${s2.stampShape}大面拍向纸面，所以问号处第 3 次印出的面是「${thirdShape}」！`,
        formula: `第 3 次印面(?) → ${thirdShape}`,
        camera: 'iso_45',
        from: 1 / N,
        to: 2 / N,
        moveMs: 1150,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          cells: [{ row: s2.row, col: s2.col, tone: 'ok' }],
        },
      });
    }

    if (N >= 3) {
      const sEnd = solution.finalState;
      cuboidDrafts.push({
        title: '继续滚看交替规律',
        text: `再继续往前滚：纸盒又立起来印出「${sEnd.stampShape}」，整排印迹呈现「${stampShapes.join(' → ')}」交替循环规律！`,
        formula: `交替规律：${stampShapes.join(' → ')}`,
        camera: 'iso_45',
        from: 2 / N,
        to: 0.82,
        moveMs: 1150,
        spotlight: {
          tone: 'ok',
          cells: solution.states.map((st) => ({
            row: st.row,
            col: st.col,
            tone: st.stampShape === '正方形' ? ('ok' as const) : ('focus' as const),
          })),
        },
      });
    }

    cuboidDrafts.push(
      {
        title: '换一个方向呢？',
        text: altExplain,
        formula: '平放换前后滚：正方、长方交替 ｜ 立起绕窄侧面滚：全是长方形',
        camera: 'top_ortho',
        from: 0.82,
        to: 0.92,
        moveMs: 1150,
        keyMoment: true,
        spotlight: {
          tone: 'focus',
          cells: solution.states.map((st) => ({
            row: st.row,
            col: st.col,
            tone: st.stepIndex === 2 ? ('ok' as const) : ('focus' as const),
          })),
        },
      },
      {
        title: '结论',
        final: true,
        text: `沿原方向滚第 3 次印出${thirdShape}；立起绕窄侧面换方向滚则全是长方形！`,
        formula: `第 3 次印出：${thirdShape}`,
        camera: 'top_ortho',
        from: 0.92,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          cells: solution.states.map((st) => ({
            row: st.row,
            col: st.col,
            tone: st.stampShape === '正方形' ? ('ok' as const) : ('focus' as const),
          })),
        },
      }
    );

    let cNum = 0;
    return cuboidDrafts.map((d, idx) => {
      const label = d.final ? `✅ ${d.title}` : `${circled(cNum++)} ${d.title}`;
      return {
        id: `${item.id}_cuboid_step_${idx + 1}`,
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

  if (N === 0) {
    const text = `正方体停在「${s0.cellTitle}」，顶面是「${s0.topLabel}」，底面是「${s0.stampLabel}」。请先添加翻滚步再播放讲解。`;
    return [
      {
        id: `${item.id}_empty_1`,
        label: '① 看起点',
        text,
        camera: 'iso_45',
        from: 0,
        to: 0,
        moveMs: 0,
        holdMs: calcHoldMs(text),
        spotlight: {
          tone: 'focus',
          cells: [{ row: s0.row, col: s0.col, tone: 'focus' }],
        },
      },
    ];
  }

  const isStraightRight15 =
    N === 15 &&
    params.steps.every((d) => d === 'right') &&
    s0.topLabel === target &&
    solution.targetStampSteps.join(',') === '2,6,10,14';

  // Special crisp pedagogical walkthrough for BSDB 4A P83 (起点 -> 15, period-4 discovery!)
  if (isStraightRight15) {
    const s1 = solution.states[1];
    const s2 = solution.states[2];
    const s4 = solution.states[4];
    const s6 = solution.states[6];
    const s10 = solution.states[10];
    const s14 = solution.states[14];

    const rawDrafts: Array<{
      title: string;
      final?: boolean;
      text: string;
      formula?: string;
      camera?: 'top_ortho' | 'iso_45' | 'side_low';
      from?: number;
      to: number;
      moveMs: number;
      keyMoment?: boolean;
      spotlight?: SolutionSpotlight;
    }> = [
      {
        title: '看起点朝向',
        text: `正方体放在「${s0.cellTitle}」上，${target}色面朝上做顶面。先想一想：向右滚动第 1 次就会把${target}色印在 1 号位上吗？`,
        camera: 'iso_45',
        from: 0,
        to: 0.02,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          cells: [{ row: s0.row, col: s0.col, tone: 'focus' }],
        },
      },
      {
        title: '第 1 滚落到 1 号位',
        text: `绕右底棱向右翻滚 90° 落在 1 号位：原来朝右的面贴地印在 1 号位，顶上的${target}色面才刚转到右侧面，还没碰到带子！`,
        formula: '第 1 滚：顶面(蓝) → 右侧面',
        camera: 'iso_45',
        from: 0.02,
        to: 1 / N,
        moveMs: 1100,
        spotlight: {
          tone: 'focus',
          cells: [{ row: s1.row, col: s1.col, tone: 'focus' }],
        },
      },
      {
        title: '第 2 滚印在 2 号位',
        text: `继续绕右底棱翻滚 90° 落在 2 号位：右侧的${target}色面拍向地面，在 2 号位留下第 1 个${target}色印章！所以经过的第一个数是 2！`,
        formula: '第 1 次蓝印 → 数字 2',
        camera: 'iso_45',
        from: 1 / N,
        to: 2 / N,
        moveMs: 1100,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          cells: [{ row: s2.row, col: s2.col, tone: 'ok' }],
        },
      },
      {
        title: '滚满一圈到 4',
        text: `再连滚两步经过 3 号位到达 4 号位：正方体刚好翻滚一圈（4 个 90° = 360°），${target}色面重新回到顶面！每滚 4 格就是一个循环周期！`,
        formula: '滚 4 步 = 360° 回原朝向（周期 = 4）',
        camera: 'iso_45',
        from: 2 / N,
        to: 4 / N,
        moveMs: 1350,
        spotlight: {
          tone: 'focus',
          cells: [
            { row: s2.row, col: s2.col, tone: 'ok' },
            { row: s4.row, col: s4.col, tone: 'focus' },
          ],
        },
      },
      {
        title: '第 2 次印在 6',
        text: `从 4 号位再向右滚两步到 6 号位：2 + 4 = 6，${target}色面第 2 次贴地，在 6 号位印下醒目印章！`,
        formula: '第 2 次蓝印：2 + 4 = 6',
        camera: 'iso_45',
        from: 4 / N,
        to: 6 / N,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          cells: [
            { row: s2.row, col: s2.col, tone: 'ok' },
            { row: s6.row, col: s6.col, tone: 'ok' },
          ],
        },
      },
      {
        title: '第 3 次印在 10',
        text: `按“每次加 4”继续向右翻滚 4 步到达 10 号位：6 + 4 = 10，${target}色面第 3 次稳稳印在 10 号位上！`,
        formula: '第 3 次蓝印：6 + 4 = 10',
        camera: 'iso_45',
        from: 6 / N,
        to: 10 / N,
        moveMs: 1600,
        spotlight: {
          tone: 'ok',
          cells: [
            { row: s2.row, col: s2.col, tone: 'ok' },
            { row: s6.row, col: s6.col, tone: 'ok' },
            { row: s10.row, col: s10.col, tone: 'ok' },
          ],
        },
      },
      {
        title: '第 4 次印在 14',
        text: `继续翻滚 4 步到达 14 号位：10 + 4 = 14，留下第 4 个${target}色印章！`,
        formula: '第 4 次蓝印：10 + 4 = 14',
        camera: 'top_ortho',
        from: 10 / N,
        to: 14 / N,
        moveMs: 1500,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          cells: [s2, s6, s10, s14].map((st) => ({
            row: st.row,
            col: st.col,
            tone: 'ok' as const,
          })),
        },
      },
      {
        title: '结论',
        final: true,
        text: `每滚 4 步循环一圈！${target}色面依次印在 2、6、10、14 号位上！`,
        formula: '蓝面经过的数：2、6、10、14（首项 2，公差 +4）',
        camera: 'top_ortho',
        from: 14 / N,
        to: 1,
        moveMs: 1200,
        keyMoment: true,
        spotlight: {
          tone: 'ok',
          cells: [s2, s6, s10, s14].map((st) => ({
            row: st.row,
            col: st.col,
            tone: 'ok' as const,
          })),
        },
      },
    ];

    let numIdx = 0;
    return rawDrafts.map((d, i) => {
      const label = d.final ? `✅ ${d.title}` : `${circled(numIdx++)} ${d.title}`;
      return {
        id: `${item.id}_step_${i + 1}`,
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

  // General step-by-step generator for arbitrary 2D roll paths (each step stamps & flashes!)
  const stepsOut: SolutionStep[] = [];
  let cIdx = 0;

  const introProg = Math.min(0.06, 0.25 / Math.max(1, N));
  const introText = `起点「${s0.cellTitle}」处，正方体顶面是「${s0.topLabel}」，底面是「${s0.stampLabel}」。下面一步步绕底棱翻滚并观察地面印章！`;
  stepsOut.push({
    id: `${item.id}_roll_0`,
    label: `${circled(cIdx++)} 看起点朝向`,
    text: introText,
    camera: 'iso_45',
    from: 0,
    to: introProg,
    moveMs: 1100,
    holdMs: calcHoldMs(introText),
    spotlight: {
      tone: 'focus',
      cells: [{ row: s0.row, col: s0.col, tone: 'focus' }],
    },
  });

  // If path is <= 8 steps, narrate every single roll; if > 8 custom steps, narrate first 4, target hits, and final step
  const milestoneIndices: number[] = [];
  if (N <= 8) {
    for (let k = 1; k <= N; k++) milestoneIndices.push(k);
  } else {
    const pick = new Set<number>([1, 2, 3, 4, ...solution.targetStampSteps, N]);
    milestoneIndices.push(...Array.from(pick).sort((a, b) => a - b));
  }

  const formatRollCellPos = (title: string) =>
    /^\d+$/.test(title.trim()) ? `${title.trim()} 号位` : `「${title}」`;

  let prevK = 0;
  let prevProg = introProg;
  for (let mIdx = 0; mIdx < milestoneIndices.length; mIdx++) {
    const k = milestoneIndices[mIdx];
    const isLastMilestone = mIdx === milestoneIndices.length - 1;
    const st = solution.states[k];
    const meta = stepKinematicsMeta(st.direction!);
    const delta = k - prevK;
    const posDisp = formatRollCellPos(st.cellTitle);
    const stepText =
      delta === 1
        ? `第 ${k} 步绕${meta.edgeCn}${meta.dirCn}翻滚 90° 落在 ${posDisp}：地面印出「${st.stampLabel}」，此时顶面是「${st.topLabel}」${st.isTargetStamp ? `，目标「${target}」面贴地盖章！` : '。'}`
        : `连滚 ${delta} 步到达第 ${k} 步 ${posDisp}：地面印出「${st.stampLabel}」，此时顶面是「${st.topLabel}」。`;

    const rawTo = k / N;
    const stepTo = isLastMilestone ? Math.max(prevProg + 0.04, rawTo * 0.9) : rawTo;
    const tone = st.isTargetStamp ? 'ok' : 'focus';
    stepsOut.push({
      id: `${item.id}_roll_${k}`,
      label: `${circled(cIdx++)} 第 ${k} 步落 ${posDisp}`,
      text: stepText,
      formula: `第 ${k} 步 → 底印:${st.stampLabel} ｜ 顶面:${st.topLabel}`,
      camera: 'iso_45',
      from: prevProg,
      to: stepTo,
      moveMs: Math.max(1100, Math.min(1800, 950 + (delta - 1) * 300)),
      holdMs: calcHoldMs(stepText, st.isTargetStamp),
      keyMoment: st.isTargetStamp,
      spotlight: {
        tone,
        cells: [{ row: st.row, col: st.col, tone }],
      },
    });
    prevK = k;
    prevProg = stepTo;
  }

  const finalHighlightCells: SpotlightCell[] =
    solution.targetStampSteps.length > 0
      ? solution.targetStampSteps.map((idx) => ({
          row: solution.states[idx].row,
          col: solution.states[idx].col,
          tone: 'ok' as const,
        }))
      : [
          {
            row: solution.finalState.row,
            col: solution.finalState.col,
            tone: 'ok' as const,
          },
        ];

  const conciseRollFinal =
    target && solution.targetStampCellTitles.length > 0
      ? `翻滚 ${N} 步完成！${target}色面一共贴地印在 ${solution.targetStampCellTitles.join('、')} 号位！`
      : `翻滚 ${N} 步到达终点，此时顶面是${solution.finalState.topLabel}，底面印出${solution.finalState.stampLabel}！`;
  void narration;

  stepsOut.push({
    id: `${item.id}_roll_final`,
    label: '✅ 结论',
    text: conciseRollFinal,
    camera: 'top_ortho',
    from: prevProg,
    to: 1,
    moveMs: 1200,
    holdMs: calcHoldMs(conciseRollFinal, true),
    keyMoment: true,
    spotlight: {
      tone: 'ok',
      cells: finalHighlightCells,
    },
  });

  return stepsOut;
}

export function buildCubeRollScriptObject(
  item: CubeRollItemLike,
  params: CubeRollParams,
  solution: CubeRollSolution
): SolutionScript {
  const steps = buildCubeRollSolutionScript(item, params, solution);
  const solidTag = params.solidKind === 'cuboid' ? `cuboid:${(params.boxDims ?? [1, 0.55, 1]).join('x')}` : 'cube';
  return {
    key: `${item.id}|${solidTag}|${params.startRow},${params.startCol}|${params.steps.join('')}`,
    steps,
    answerText: steps.length > 0 ? steps[steps.length - 1].text : item.fullAnswerText,
  };
}
