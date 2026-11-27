import {
  CubeHingeNode,
  CubeNetFace,
  CubeNetParams,
  CubeNetSolution,
  GridCell,
  GridFoldParams,
  GridFoldSolution,
  LinearMotionParams,
  LinearMotionSnapshot,
  LinearMotionSolution,
  MappedCellPair,
  SolidSliceParams,
  SolidSliceSolution,
} from './schema';

export const SOLID_CYL_R = 0.8;
export const SOLID_CYL_H = 1.8;
export const SOLID_CUBE_S = 1.54;
export const SOLID_OFFSET_SCALE = 0.58;

function cellKey(c: GridCell): string {
  return `${c.row},${c.col}`;
}

export function solveGridFold(params: GridFoldParams): GridFoldSolution {
  const { rows, cols, foldOrientation, foldIndex, foldDirection, shadedCells } = params;
  const shadedSet = new Set(shadedCells.map(cellKey));

  const isMovingCell = (r: number, c: number): boolean => {
    const coord = foldOrientation === 'vertical' ? c : r;
    return foldDirection === 'high_to_low' ? coord >= foldIndex : coord < foldIndex;
  };

  const reflectCell = (r: number, c: number): GridCell => {
    if (foldOrientation === 'vertical') {
      return { row: r, col: 2 * foldIndex - 1 - c };
    } else {
      return { row: 2 * foldIndex - 1 - r, col: c };
    }
  };

  const pairs: MappedCellPair[] = [];
  const landedShadedTargets = new Set<string>();
  const overlapCells: GridCell[] = [];
  const mismatchCells: GridCell[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!isMovingCell(r, c)) continue;
      const source = { row: r, col: c };
      const landing = reflectCell(r, c);
      const sourceShaded = shadedSet.has(cellKey(source));
      const targetInBounds =
        landing.row >= 0 && landing.row < rows && landing.col >= 0 && landing.col < cols;
      const targetShaded = targetInBounds && shadedSet.has(cellKey(landing));

      let status: MappedCellPair['status'] = 'empty';
      if (sourceShaded && targetInBounds && targetShaded) {
        status = 'overlap_ok';
        overlapCells.push(landing);
        landedShadedTargets.add(cellKey(landing));
      } else if (sourceShaded && targetInBounds && !targetShaded) {
        status = 'mismatch_source_only';
        mismatchCells.push(landing);
        landedShadedTargets.add(cellKey(landing));
      } else if (sourceShaded && !targetInBounds) {
        status = 'out_of_bounds_shaded';
        mismatchCells.push(source);
      }

      pairs.push({
        source,
        landing,
        sourceShaded,
        targetInBounds,
        targetShaded,
        status,
      });
    }
  }

  const unpairedStaticShaded: GridCell[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (isMovingCell(r, c)) continue;
      const here = { row: r, col: c };
      if (shadedSet.has(cellKey(here)) && !landedShadedTargets.has(cellKey(here))) {
        unpairedStaticShaded.push(here);
        mismatchCells.push(here);
      }
    }
  }

  const hasShadedCells = shadedCells.length > 0;
  const isFullOverlap = hasShadedCells && mismatchCells.length === 0;
  const summaryText = !hasShadedCells
    ? '当前没有涂色格，请先点击纸面方格涂色后再折合验证。'
    : isFullOverlap
      ? `全部 ${overlapCells.length} 组涂色格一一对应、完全重合！`
      : `未完全重合：重合 ${overlapCells.length} 处，存在 ${mismatchCells.length} 处差异格。`;

  return {
    pairs,
    unpairedStaticShaded,
    overlapCells,
    mismatchCells,
    hasShadedCells,
    isFullOverlap,
    summaryText,
  };
}

export function solveLinearMotion(params: LinearMotionParams): LinearMotionSolution {
  const {
    mode,
    totalDistanceM,
    actorAName,
    actorBName,
    speedAMPerMin,
    speedBMPerMin,
    unitLabel,
    timeUnitLabel,
    landmarks = [],
  } = params;

  if (mode === 'meet') {
    const rel = speedAMPerMin + speedBMPerMin;
    const canMeet = rel > 0 && totalDistanceM >= 0;
    const eventTimeMin = canMeet ? Number((totalDistanceM / rel).toFixed(4)) : 0;
    const eventPositionM = Number((speedAMPerMin * eventTimeMin).toFixed(4));

    const equationLines = [
      `等量关系：${actorAName}路程 + ${actorBName}路程 = 总路程 ${totalDistanceM}${unitLabel}`,
      `设出发后 x ${timeUnitLabel}相遇：${speedAMPerMin}x + ${speedBMPerMin}x = ${totalDistanceM}`,
      `${rel}x = ${totalDistanceM}  ⇒  x = ${Number(eventTimeMin.toFixed(2))}（${timeUnitLabel}）`,
      `相遇位置距${actorAName}起点：${speedAMPerMin} × ${Number(eventTimeMin.toFixed(2))} = ${Number(eventPositionM.toFixed(1))}${unitLabel}`,
    ];

    let nearestLandmarkHint: string | undefined;
    if (landmarks.length > 0) {
      const sorted = [...landmarks].sort(
        (a, b) => Math.abs(a.positionM - eventPositionM) - Math.abs(b.positionM - eventPositionM)
      );
      const nearest = sorted[0];
      const diff = Math.round(Math.abs(nearest.positionM - eventPositionM));
      nearestLandmarkHint =
        diff === 0
          ? `恰好在「${nearest.name}」处相遇`
          : `相遇点在「${nearest.name}」附近（差 ${diff}${unitLabel}）`;
    }

    return {
      canMeetOrCatch: canMeet,
      eventTimeMin,
      eventPositionM,
      relativeSpeedMPerMin: rel,
      equationLines,
      nearestLandmarkHint,
      maxTimeMin: Math.max(eventTimeMin, 1),
    };
  } else {
    const rel = speedAMPerMin - speedBMPerMin;
    const canCatch = rel > 0 && totalDistanceM >= 0;
    const eventTimeMin = canCatch ? Number((totalDistanceM / rel).toFixed(4)) : 0;
    const eventPositionM = canCatch ? Number((speedAMPerMin * eventTimeMin).toFixed(4)) : 0;

    const equationLines = canCatch
      ? [
          `等量关系：${actorAName}路程 - ${actorBName}路程 = 初始相距 ${totalDistanceM}${unitLabel}`,
          `设出发后 x ${timeUnitLabel}追上：${speedAMPerMin}x - ${speedBMPerMin}x = ${totalDistanceM}`,
          `${rel}x = ${totalDistanceM}  ⇒  x = ${Number(eventTimeMin.toFixed(2))}（${timeUnitLabel}）`,
          `追上位置距${actorAName}起点：${speedAMPerMin} × ${Number(eventTimeMin.toFixed(2))} = ${Number(eventPositionM.toFixed(1))}${unitLabel}`,
        ]
      : [
          `同向出发：${actorAName}速度（${speedAMPerMin}）≤ ${actorBName}速度（${speedBMPerMin}）`,
          `每${timeUnitLabel}距离不会缩短，无法追上！`,
        ];

    return {
      canMeetOrCatch: canCatch,
      eventTimeMin,
      eventPositionM,
      relativeSpeedMPerMin: rel,
      equationLines,
      nearestLandmarkHint: canCatch
        ? `出发后 ${Number(eventTimeMin.toFixed(1))}${timeUnitLabel}在 ${Number(eventPositionM.toFixed(0))}${unitLabel} 处追上`
        : undefined,
      maxTimeMin: canCatch ? Math.max(eventTimeMin, 1) : 5,
    };
  }
}

export function sampleLinearMotion(
  params: LinearMotionParams,
  solution: LinearMotionSolution,
  progress: number
): LinearMotionSnapshot {
  const clamped = Math.max(0, Math.min(1, progress));
  const tMin = Number((clamped * solution.maxTimeMin).toFixed(3));
  const distWalkedAM = Number((params.speedAMPerMin * tMin).toFixed(2));
  const distWalkedBM = Number((params.speedBMPerMin * tMin).toFixed(2));

  if (params.mode === 'meet') {
    const posAM = Math.min(params.totalDistanceM, distWalkedAM);
    const posBM = Math.max(0, Number((params.totalDistanceM - distWalkedBM).toFixed(2)));
    const gapM = Number(Math.max(0, params.totalDistanceM - distWalkedAM - distWalkedBM).toFixed(2));
    return {
      tMin,
      posAM,
      posBM,
      distWalkedAM,
      distWalkedBM,
      gapM,
      hasReachedEvent: solution.canMeetOrCatch && tMin >= solution.eventTimeMin - 1e-3,
    };
  } else {
    const posAM = distWalkedAM;
    const posBM = Number((params.totalDistanceM + distWalkedBM).toFixed(2));
    const gapM = Number(Math.max(0, posBM - posAM).toFixed(2));
    return {
      tMin,
      posAM,
      posBM,
      distWalkedAM,
      distWalkedBM,
      gapM,
      hasReachedEvent: solution.canMeetOrCatch && tMin >= solution.eventTimeMin - 1e-3,
    };
  }
}

type Vec3 = [number, number, number];

function roundVec(v: Vec3): Vec3 {
  return [Math.round(v[0]), Math.round(v[1]), Math.round(v[2])];
}

export function solveCubeNet(params: CubeNetParams): CubeNetSolution {
  const byPos = new Map<string, CubeNetFace>();
  const byId = new Map<number, CubeNetFace>();
  for (const f of params.faces) {
    byPos.set(`${f.row},${f.col}`, f);
    byId.set(f.id, f);
  }

  const rootFace = byId.get(params.rootFaceId) ?? params.faces[0];
  const visited = new Set<number>([rootFace.id]);

  const buildTree = (
    face: CubeNetFace,
    parentId: number | null,
    attachDir: CubeHingeNode['attachDir']
  ): CubeHingeNode => {
    const dirs: Array<{ dr: number; dc: number; dir: CubeHingeNode['attachDir'] }> = [
      { dr: 0, dc: 1, dir: 'right' },
      { dr: 0, dc: -1, dir: 'left' },
      { dr: 1, dc: 0, dir: 'down' },
      { dr: -1, dc: 0, dir: 'up' },
    ];
    const children: CubeHingeNode[] = [];
    for (const d of dirs) {
      const nb = byPos.get(`${face.row + d.dr},${face.col + d.dc}`);
      if (nb && !visited.has(nb.id)) {
        visited.add(nb.id);
        children.push(buildTree(nb, face.id, d.dir));
      }
    }
    return { face, parentId, attachDir, children };
  };

  const hingeTree = buildTree(rootFace, null, 'root');

  interface Frame {
    right: Vec3;
    down: Vec3;
    up: Vec3;
  }

  const faceNormalsAtFolded: Record<number, Vec3> = {};

  const foldDFS = (node: CubeHingeNode, frame: Frame) => {
    faceNormalsAtFolded[node.face.id] = roundVec([-frame.up[0], -frame.up[1], -frame.up[2]]);
    for (const child of node.children) {
      let nextFrame: Frame;
      if (child.attachDir === 'right') {
        nextFrame = {
          right: frame.up,
          down: frame.down,
          up: [-frame.right[0], -frame.right[1], -frame.right[2]],
        };
      } else if (child.attachDir === 'left') {
        nextFrame = {
          right: [-frame.up[0], -frame.up[1], -frame.up[2]],
          down: frame.down,
          up: frame.right,
        };
      } else if (child.attachDir === 'down') {
        nextFrame = {
          right: frame.right,
          down: frame.up,
          up: [-frame.down[0], -frame.down[1], -frame.down[2]],
        };
      } else {
        nextFrame = {
          right: frame.right,
          down: [-frame.up[0], -frame.up[1], -frame.up[2]],
          up: frame.down,
        };
      }
      foldDFS(child, nextFrame);
    }
  };

  foldDFS(hingeTree, {
    right: [1, 0, 0],
    down: [0, 1, 0],
    up: [0, 0, 1],
  });

  const normalBuckets = new Map<string, number[]>();
  for (const [idStr, n] of Object.entries(faceNormalsAtFolded)) {
    const key = `${n[0]},${n[1]},${n[2]}`;
    const arr = normalBuckets.get(key) ?? [];
    arr.push(Number(idStr));
    normalBuckets.set(key, arr);
  }

  const overlappingFacePairs: Array<[number, number]> = [];
  for (const ids of normalBuckets.values()) {
    if (ids.length > 1) {
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          overlappingFacePairs.push([ids[i], ids[j]]);
        }
      }
    }
  }

  const isValidCube =
    visited.size === 6 && params.faces.length === 6 && normalBuckets.size === 6;

  const oppositeMap: Record<number, number> = {};
  if (isValidCube) {
    for (const f of params.faces) {
      const n = faceNormalsAtFolded[f.id];
      const oppKey = `${-n[0]},${-n[1]},${-n[2]}`;
      const oppIds = normalBuckets.get(oppKey);
      if (oppIds && oppIds.length === 1) {
        oppositeMap[f.id] = oppIds[0];
      }
    }
  }

  // Deduplicate all 3 opposite pairs in ascending ID order so ANY net prints all 3 pairs accurately
  const uniquePairs: string[] = [];
  if (isValidCube) {
    const seen = new Set<number>();
    const sortedFaces = [...params.faces].sort((a, b) => a.id - b.id);
    for (const f of sortedFaces) {
      if (seen.has(f.id)) continue;
      const oppId = oppositeMap[f.id];
      if (oppId !== undefined) {
        seen.add(f.id);
        seen.add(oppId);
        const oppFace = byId.get(oppId);
        uniquePairs.push(`${f.label}号面 ⇔ ${oppFace?.label ?? oppId}号面`);
      }
    }
  }

  const summaryText = isValidCube
    ? uniquePairs.join('，')
    : `不能围成正方体：${overlappingFacePairs
        .map(([a, b]) => `${byId.get(a)?.label ?? a}号与${byId.get(b)?.label ?? b}号面重叠撞车`)
        .join('、')}`;

  return {
    hingeTree,
    isValidCube,
    overlappingFacePairs,
    oppositeMap,
    faceNormalsAtFolded,
    summaryText,
  };
}

/**
 * Exact 3D/2D Unified Solid Cross-Section Solver
 * Computes exact intersection curve/polygon of plane n·x = d (where n = (sin α, cos α, 0))
 * with Cylinder (R=0.8, H=1.8) or Cube (S=1.54), guaranteeing 100% consistency between
 * the 3D cross-section cap, the 2D projection card, and the shape name/explanation!
 */
export function solveSolidSlice(params: SolidSliceParams): SolidSliceSolution {
  const { solid, tiltAngleDeg, offsetNormalized } = params;
  const clampedDeg = Math.max(0, Math.min(90, Math.abs(tiltAngleDeg)));
  const alpha = (clampedDeg * Math.PI) / 180;
  const sinA = Math.sin(alpha);
  const cosA = Math.cos(alpha);
  const d = offsetNormalized * SOLID_OFFSET_SCALE;

  if (solid === 'cylinder') {
    const R = SOLID_CYL_R;
    const h = SOLID_CYL_H / 2;

    const uRadLo = cosA > 1e-5 ? (-R - d * sinA) / cosA : -100;
    const uRadHi = cosA > 1e-5 ? (R - d * sinA) / cosA : 100;
    const uCapLo = sinA > 1e-5 ? (d * cosA - h) / sinA : -100; // y = +h (top cap)
    const uCapHi = sinA > 1e-5 ? (d * cosA + h) / sinA : 100;  // y = -h (bottom cap)

    const uLo = Math.max(uRadLo, uCapLo);
    const uHi = Math.min(uRadHi, uCapHi);

    if (
      (cosA <= 1e-5 && Math.abs(d * sinA) >= R - 1e-3) ||
      (sinA <= 1e-5 && Math.abs(d * cosA) >= h - 1e-3) ||
      uHi - uLo < 1e-3
    ) {
      return {
        sectionShapeName: '未切到实体',
        sectionShapeEn: 'empty',
        cutsTopCap: false,
        cutsBottomCap: false,
        outline2D: [],
        widthWorld: 0,
        heightWorld: 0,
        aspectRatioWidthToHeight: 1,
        explanation: '当前切面偏离立体外部，未产生截面。',
      };
    }

    const cutsTopCap = sinA > 1e-4 && uCapLo > uRadLo + 1e-3;
    const cutsBottomCap = sinA > 1e-4 && uCapHi < uRadHi - 1e-3;

    const steps = 48;
    const outline2D: Array<[number, number]> = [];
    let maxZ = 0;
    for (let i = 0; i <= steps; i++) {
      const u = uLo + ((uHi - uLo) * i) / steps;
      const xw = d * sinA + u * cosA;
      const zMax = Math.sqrt(Math.max(0, R * R - xw * xw));
      if (zMax > maxZ) maxZ = zMax;
      outline2D.push([u, zMax]);
    }
    for (let i = steps; i >= 0; i--) {
      const u = uLo + ((uHi - uLo) * i) / steps;
      const xw = d * sinA + u * cosA;
      const zMax = Math.sqrt(Math.max(0, R * R - xw * xw));
      outline2D.push([u, -zMax]);
    }

    const widthWorld = Number((maxZ * 2).toFixed(3)); // horizontal chord/diameter along Z
    const heightWorld = Number((uHi - uLo).toFixed(3)); // slope length along u
    const ratio = Number((widthWorld / Math.max(0.05, heightWorld)).toFixed(3));

    if (clampedDeg < 2) {
      return {
        sectionShapeName: '圆形',
        sectionShapeEn: 'circle',
        cutsTopCap: false,
        cutsBottomCap: false,
        outline2D,
        widthWorld,
        heightWorld,
        aspectRatioWidthToHeight: 1,
        explanation: '平行于圆柱底面水平横切（0°），截面到中心轴处处等距，是一个正圆形。',
      };
    }

    if (clampedDeg > 88.5) {
      const isSq = Math.abs(widthWorld - heightWorld) < 0.04;
      return {
        sectionShapeName: isSq ? '正方形' : '长方形',
        sectionShapeEn: isSq ? 'square' : 'rectangle',
        cutsTopCap: true,
        cutsBottomCap: true,
        outline2D,
        widthWorld,
        heightWorld,
        aspectRatioWidthToHeight: ratio,
        explanation: '垂直于底面竖切（90°），上下底面各切出一条直弦，两侧柱面切出两条笔直母线，围成长方形。',
      };
    }

    if (!cutsTopCap && !cutsBottomCap) {
      return {
        sectionShapeName: '椭圆形',
        sectionShapeEn: 'ellipse',
        cutsTopCap: false,
        cutsBottomCap: false,
        outline2D,
        widthWorld,
        heightWorld,
        aspectRatioWidthToHeight: ratio,
        explanation: `沿 ${Math.round(clampedDeg)}° 斜切圆柱侧面且尚未碰到底面边缘（就像圆柱水杯微斜时的水面），截面是完整的椭圆形。`,
      };
    }

    if (cutsTopCap && cutsBottomCap) {
      return {
        sectionShapeName: '截口椭圆（上下直边鼓形）',
        sectionShapeEn: 'truncated_ellipse',
        cutsTopCap: true,
        cutsBottomCap: true,
        outline2D,
        widthWorld,
        heightWorld,
        aspectRatioWidthToHeight: ratio,
        explanation: `倾角达 ${Math.round(clampedDeg)}°（超过临界角 48°），切刀已同时切穿上下两个底面！上下两端切出平行直边，左右两侧切在曲面上仍微弯（到 90° 时两侧才彻底变直成长方形）。`,
      };
    }

    return {
      sectionShapeName: '单侧截口椭圆（拱形）',
      sectionShapeEn: 'arch_ellipse',
      cutsTopCap,
      cutsBottomCap,
      outline2D,
      widthWorld,
      heightWorld,
      aspectRatioWidthToHeight: ratio,
      explanation: `沿 ${Math.round(clampedDeg)}° 斜切并触及其中一个底面，切到底面的一端形成平直弦边，其余边缘为椭圆弧线。`,
    };
  } else {
    // Cube (S = 1.54)
    const h = SOLID_CUBE_S / 2;
    const uXLo = cosA > 1e-5 ? (-h - d * sinA) / cosA : -100;
    const uXHi = cosA > 1e-5 ? (h - d * sinA) / cosA : 100;
    const uYLo = sinA > 1e-5 ? (d * cosA - h) / sinA : -100;
    const uYHi = sinA > 1e-5 ? (d * cosA + h) / sinA : 100;

    const uLo = Math.max(uXLo, uYLo);
    const uHi = Math.min(uXHi, uYHi);

    if (
      (cosA <= 1e-5 && Math.abs(d * sinA) >= h - 1e-3) ||
      (sinA <= 1e-5 && Math.abs(d * cosA) >= h - 1e-3) ||
      uHi - uLo < 1e-3
    ) {
      return {
        sectionShapeName: '未切到实体',
        sectionShapeEn: 'empty',
        cutsTopCap: false,
        cutsBottomCap: false,
        outline2D: [],
        widthWorld: 0,
        heightWorld: 0,
        aspectRatioWidthToHeight: 1,
        explanation: '当前切面偏离正方体外部。',
      };
    }

    const outline2D: Array<[number, number]> = [
      [uLo, h],
      [uHi, h],
      [uHi, -h],
      [uLo, -h],
    ];
    const widthWorld = Number((2 * h).toFixed(3));
    const heightWorld = Number((uHi - uLo).toFixed(3));
    const ratio = Number((widthWorld / Math.max(0.05, heightWorld)).toFixed(3));
    // Strictly square ONLY when slice plane is parallel to a cube face (0 deg or 90 deg) and equal span!
    const isParallelFace = clampedDeg < 1.5 || clampedDeg > 88.5;
    const isSq = isParallelFace && Math.abs(widthWorld - heightWorld) < 0.02;

    return {
      sectionShapeName: isSq ? '正方形' : '长方形',
      sectionShapeEn: isSq ? 'square' : 'rectangle',
      cutsTopCap: sinA > 1e-4 && uYLo > uXLo + 1e-3,
      cutsBottomCap: sinA > 1e-4 && uYHi < uXHi - 1e-3,
      outline2D,
      widthWorld,
      heightWorld,
      aspectRatioWidthToHeight: ratio,
      explanation: isSq
        ? `平行于正方体表面切开（${Math.round(clampedDeg)}°），四条交线均与正方体棱等长且互相垂直，截面是正方形。`
        : `沿 ${Math.round(clampedDeg)}° 斜切正方体，一对边等于正方体棱长（${widthWorld}），另一对斜截边长度变为 ${heightWorld}（两邻边不等长），因此截面是长方形。`,
    };
  }
}
