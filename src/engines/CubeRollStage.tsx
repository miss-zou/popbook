import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Edges, Line } from '@react-three/drei';
import * as THREE from 'three';
import { CameraPreset, StageSpotlight } from '../core/schema';
import {
  cellWorldCenter,
  classifyStampShape,
  CubeFaceSlot,
  CubeRollParams,
  CubeRollSample,
  CubeRollSolution,
  getCellTitle,
  GroundStampRecord,
  normalizeRollDirection,
  resolveInitialBoxDims,
  RollDirection,
  sampleCubeRoll,
  solveCubeRoll,
} from '../core/cubeRollSolver';
import { CameraRig } from './CameraRig';
import { FlashCreaseGlow, FlashSquare } from './Spotlight';
import { SpriteBadge } from './SpriteBadge';

export interface CubeRollStageProps {
  params: CubeRollParams;
  solution: CubeRollSolution;
  progress: number;
  onProgressChange: (next: number) => void;
  /** Optional callback to update roll params when student clicks free-roll direction keys */
  onChangeParams?: (next: CubeRollParams) => void;
  cameraPreset: CameraPreset;
  show2DOverlay: boolean;
  revealVerdict?: boolean;
  allowOrbitTouch: boolean;
  spotlight?: StageSpotlight | null;
  explainMode?: boolean;
}

const DICE_SANDBOX_PRESET: CubeRollParams = {
  rows: 5,
  cols: 5,
  startRow: 2,
  startCol: 1,
  initialFaces: {
    top: '1',
    bottom: '6',
    front: '2',
    back: '5',
    left: '4',
    right: '3',
  },
  steps: ['right', 'down', 'left', 'up'],
  targetFaceLabel: '1',
  questionSlot: 'bottom',
  faceColors: {
    '1': '#2563eb',
    '6': '#0ea5e9',
  },
};

const FACE_DEFINITIONS: Array<{
  slot: CubeFaceSlot;
  pos: [number, number, number];
  rot: [number, number, number];
  badgePos: [number, number, number];
}> = [
  { slot: 'top', pos: [0, 0.496, 0], rot: [-Math.PI / 2, 0, 0], badgePos: [0, 0.53, 0] },
  { slot: 'bottom', pos: [0, -0.496, 0], rot: [Math.PI / 2, 0, 0], badgePos: [0, -0.53, 0] },
  { slot: 'front', pos: [0, 0, 0.496], rot: [0, 0, 0], badgePos: [0, 0, 0.53] },
  { slot: 'back', pos: [0, 0, -0.496], rot: [0, Math.PI, 0], badgePos: [0, 0, -0.53] },
  { slot: 'right', pos: [0.496, 0, 0], rot: [0, Math.PI / 2, 0], badgePos: [0.53, 0, 0] },
  { slot: 'left', pos: [-0.496, 0, 0], rot: [0, -Math.PI / 2, 0], badgePos: [-0.53, 0, 0] },
];

function resolveFaceColor(
  label: string,
  targetLabel?: string,
  customColors?: Record<string, string>
): string {
  if (customColors?.[label]) return customColors[label];
  if (label === '蓝' || (targetLabel && label === targetLabel)) return '#38bdf8';
  return '#fffdf9';
}

interface CubeRollSceneProps {
  params: CubeRollParams;
  solution: CubeRollSolution;
  sample: CubeRollSample;
  progressiveStamps: Map<string, GroundStampRecord>;
  transparentCube: boolean;
  spotlight?: StageSpotlight | null;
}

const CubeRollScene: React.FC<CubeRollSceneProps> = ({
  params,
  solution,
  sample,
  progressiveStamps,
  transparentCube,
  spotlight,
}) => {
  const { rows, cols, targetFaceLabel, faceColors, cellLabels } = params;
  const isCuboid = params.solidKind === 'cuboid' || solution.solidKind === 'cuboid';
  const initDims = useMemo(
    () => resolveInitialBoxDims(isCuboid ? 'cuboid' : 'cube', params.boxDims),
    [isCuboid, params.boxDims]
  );
  const startState = solution.states[0];

  const cubeQuat = useMemo(
    () =>
      new THREE.Quaternion(
        sample.quaternion[0],
        sample.quaternion[1],
        sample.quaternion[2],
        sample.quaternion[3]
      ),
    [sample.quaternion]
  );

  // Trail polyline through visited centers up to current step
  const trailPoints = useMemo<Array<[number, number, number]>>(() => {
    const pts: Array<[number, number, number]> = [];
    const upto = Math.min(solution.states.length - 1, sample.completedStepIndex);
    for (let i = 0; i <= upto; i++) {
      const st = solution.states[i];
      if (isCuboid && st.worldCenter) {
        pts.push([st.worldCenter[0], 0.016, st.worldCenter[2]]);
      } else {
        const [cx, cz] = cellWorldCenter(st.row, st.col, rows, cols);
        pts.push([cx, 0.014, cz]);
      }
    }
    if (sample.activeStepIndex !== null) {
      pts.push([sample.centerWorldPos[0], 0.016, sample.centerWorldPos[2]]);
    }
    return pts;
  }, [
    solution.states,
    sample.completedStepIndex,
    sample.activeStepIndex,
    sample.centerWorldPos,
    isCuboid,
    rows,
    cols,
  ]);

  // Active pivot hinge segment in world space
  const activeHingeSegment = useMemo<
    [[number, number, number], [number, number, number]] | null
  >(() => {
    const activePrevState =
      sample.activeStepIndex !== null
        ? solution.states[Math.max(0, sample.activeStepIndex - 1)]
        : solution.states[Math.min(solution.states.length - 1, sample.completedStepIndex)];
    const [curX, , curZ] = activePrevState?.curDims ?? initDims;
    const halfSpanZ = Math.max(0.2, curZ / 2 - 0.02);
    const halfSpanX = Math.max(0.2, curX / 2 - 0.02);

    if (sample.pivotWorldPos && sample.activePivotEdge) {
      const [px, , pz] = sample.pivotWorldPos;
      if (sample.activePivotEdge === 'right_bottom' || sample.activePivotEdge === 'left_bottom') {
        return [
          [px, 0.022, pz - halfSpanZ],
          [px, 0.022, pz + halfSpanZ],
        ];
      }
      return [
        [px - halfSpanX, 0.022, pz],
        [px + halfSpanX, 0.022, pz],
      ];
    }
    // When paused at step k during spotlight.crease, highlight next/current contact edge
    if (spotlight?.crease && solution.totalSteps > 0) {
      const nextIdx = Math.min(solution.totalSteps, sample.completedStepIndex + 1);
      const st = solution.states[nextIdx];
      const prev = solution.states[Math.max(0, nextIdx - 1)];
      const [cx, , cz] = prev.worldCenter ?? [
        cellWorldCenter(prev.row, prev.col, rows, cols)[0],
        0.5,
        cellWorldCenter(prev.row, prev.col, rows, cols)[1],
      ];
      const [pxDim, , pzDim] = prev.curDims ?? initDims;
      const hz = Math.max(0.2, pzDim / 2 - 0.02);
      const hx = Math.max(0.2, pxDim / 2 - 0.02);
      const dNorm = st?.direction ? normalizeRollDirection(st.direction) : null;
      if (dNorm === 'right') {
        return [
          [cx + pxDim / 2, 0.022, cz - hz],
          [cx + pxDim / 2, 0.022, cz + hz],
        ];
      }
      if (dNorm === 'left') {
        return [
          [cx - pxDim / 2, 0.022, cz - hz],
          [cx - pxDim / 2, 0.022, cz + hz],
        ];
      }
      if (dNorm === 'down') {
        return [
          [cx - hx, 0.022, cz + pzDim / 2],
          [cx + hx, 0.022, cz + pzDim / 2],
        ];
      }
      if (dNorm === 'up') {
        return [
          [cx - hx, 0.022, cz - pzDim / 2],
          [cx + hx, 0.022, cz - pzDim / 2],
        ];
      }
    }
    return null;
  }, [
    sample.pivotWorldPos,
    sample.activePivotEdge,
    sample.activeStepIndex,
    sample.completedStepIndex,
    spotlight?.crease,
    solution,
    initDims,
    rows,
    cols,
  ]);

  const cuboidPaperBounds = useMemo(() => {
    if (!isCuboid) return null;
    let minX = -2.2;
    let maxX = 2.2;
    let minZ = -1.1;
    let maxZ = 1.1;
    for (const st of solution.states) {
      const [wx, , wz] = st.worldCenter ?? [0, 0.3, 0];
      const [sw, sd] = st.stampDims ?? [1, 1];
      minX = Math.min(minX, wx - sw / 2 - 0.45);
      maxX = Math.max(maxX, wx + sw / 2 + 0.45);
      minZ = Math.min(minZ, wz - sd / 2 - 0.45);
      maxZ = Math.max(maxZ, wz + sd / 2 + 0.45);
    }
    return {
      centerX: (minX + maxX) / 2,
      centerZ: (minZ + maxZ) / 2,
      width: Math.max(4.4, maxX - minX),
      depth: Math.max(2.4, maxZ - minZ),
    };
  }, [isCuboid, solution.states]);

  const cuboidFaceDefs = useMemo(() => {
    const [wx, hy, dz] = initDims;
    const eps = 0.009;
    const pad = 0.032;
    return [
      {
        slot: 'top' as CubeFaceSlot,
        pos: [0, hy / 2 - eps + 0.002, 0] as [number, number, number],
        rot: [-Math.PI / 2, 0, 0] as [number, number, number],
        size: [Math.max(0.18, wx - 0.07), Math.max(0.18, dz - 0.07)] as [number, number],
        badgePos: [0, hy / 2 + pad, 0] as [number, number, number],
        shape: classifyStampShape(wx, dz),
      },
      {
        slot: 'bottom' as CubeFaceSlot,
        pos: [0, -(hy / 2 - eps + 0.002), 0] as [number, number, number],
        rot: [Math.PI / 2, 0, 0] as [number, number, number],
        size: [Math.max(0.18, wx - 0.07), Math.max(0.18, dz - 0.07)] as [number, number],
        badgePos: [0, -(hy / 2 + pad), 0] as [number, number, number],
        shape: classifyStampShape(wx, dz),
      },
      {
        slot: 'front' as CubeFaceSlot,
        pos: [0, 0, dz / 2 - eps + 0.002] as [number, number, number],
        rot: [0, 0, 0] as [number, number, number],
        size: [Math.max(0.18, wx - 0.07), Math.max(0.18, hy - 0.07)] as [number, number],
        badgePos: [0, 0, dz / 2 + pad] as [number, number, number],
        shape: classifyStampShape(wx, hy),
      },
      {
        slot: 'back' as CubeFaceSlot,
        pos: [0, 0, -(dz / 2 - eps + 0.002)] as [number, number, number],
        rot: [0, Math.PI, 0] as [number, number, number],
        size: [Math.max(0.18, wx - 0.07), Math.max(0.18, hy - 0.07)] as [number, number],
        badgePos: [0, 0, -(dz / 2 + pad)] as [number, number, number],
        shape: classifyStampShape(wx, hy),
      },
      {
        slot: 'right' as CubeFaceSlot,
        pos: [wx / 2 - eps + 0.002, 0, 0] as [number, number, number],
        rot: [0, Math.PI / 2, 0] as [number, number, number],
        size: [Math.max(0.18, dz - 0.07), Math.max(0.18, hy - 0.07)] as [number, number],
        badgePos: [wx / 2 + pad, 0, 0] as [number, number, number],
        shape: classifyStampShape(dz, hy),
      },
      {
        slot: 'left' as CubeFaceSlot,
        pos: [-(wx / 2 - eps + 0.002), 0, 0] as [number, number, number],
        rot: [0, -Math.PI / 2, 0] as [number, number, number],
        size: [Math.max(0.18, dz - 0.07), Math.max(0.18, hy - 0.07)] as [number, number],
        badgePos: [-(wx / 2 + pad), 0, 0] as [number, number, number],
        shape: classifyStampShape(dz, hy),
      },
    ];
  }, [initDims]);

  const boardW = cuboidPaperBounds ? cuboidPaperBounds.width + 0.5 : cols + 0.6;
  const boardD = cuboidPaperBounds ? cuboidPaperBounds.depth + 0.5 : rows + 0.6;
  const boardCx = cuboidPaperBounds ? cuboidPaperBounds.centerX : 0;
  const boardCz = cuboidPaperBounds ? cuboidPaperBounds.centerZ : 0;

  return (
    <group>
      {/* Tabletop base */}
      <mesh position={[boardCx, -0.045, boardCz]} receiveShadow>
        <boxGeometry args={[boardW, 0.07, boardD]} />
        <meshStandardMaterial color="#dbe4ef" roughness={0.9} />
      </mesh>

      {isCuboid && cuboidPaperBounds ? (
        <group>
          {/* Crisp white textbook paper strip */}
          <mesh position={[cuboidPaperBounds.centerX, -0.006, cuboidPaperBounds.centerZ]} receiveShadow>
            <boxGeometry args={[cuboidPaperBounds.width, 0.01, cuboidPaperBounds.depth]} />
            <meshStandardMaterial color="#fffdf9" roughness={0.85} />
            <Edges threshold={15} color="#86efac" />
          </mesh>

          {/* True-scale Square & Narrow Rectangle stamp frames along the cuboid roll path */}
          {solution.states.map((st) => {
            const [wx, , wz] = st.worldCenter ?? [0, 0.3, 0];
            const [sw, sd] = st.stampDims ?? [1, 1];
            const shapeName = st.stampShape ?? classifyStampShape(sw, sd);
            const isSq = shapeName === '正方形';
            const isStamped = st.stepIndex <= sample.completedStepIndex;
            const isThirdSlot = st.stepIndex === 2;

            if (!isStamped && !isThirdSlot) {
              return null;
            }

            const badgeText = !isStamped
              ? '第3次: ?'
              : isThirdSlot
                ? `第3次(?): ${shapeName}`
                : `第${st.stepIndex + 1}次: ${shapeName}`;

            return (
              <group key={`cuboid-stamp-${st.stepIndex}`} position={[wx, 0.003, wz]}>
                <mesh receiveShadow>
                  <boxGeometry args={[Math.max(0.12, sw - 0.018), 0.008, Math.max(0.12, sd - 0.018)]} />
                  <meshStandardMaterial
                    color={!isStamped ? '#f8fafc' : isSq ? '#e0f2fe' : '#fef3c7'}
                    roughness={0.7}
                    transparent={!isStamped}
                    opacity={!isStamped ? 0.78 : 0.96}
                  />
                  <Edges
                    threshold={15}
                    lineWidth={isThirdSlot && isStamped ? 2.4 : 1.6}
                    color={!isStamped ? '#94a3b8' : isSq ? '#0284c7' : '#d97706'}
                  />
                </mesh>
                <SpriteBadge
                  variant="pill"
                  text={badgeText}
                  position={[0, 0.055, sd / 2 + 0.16]}
                  bgColor={
                    !isStamped
                      ? '#f1f5f9'
                      : isThirdSlot
                        ? '#0284c7'
                        : isSq
                          ? '#eff6ff'
                          : '#fffbeb'
                  }
                  textColor={
                    !isStamped
                      ? '#475569'
                      : isThirdSlot
                        ? '#ffffff'
                        : isSq
                          ? '#0369a1'
                          : '#92400e'
                  }
                  borderColor={!isStamped ? '#94a3b8' : isSq ? '#38bdf8' : '#f59e0b'}
                  worldHeight={0.205}
                  renderOrder={24}
                />
              </group>
            );
          })}
        </group>
      ) : (
        /* Checkerboard cells & colored ground stamps for standard unit cube */
        Array.from({ length: rows }).map((_, r) =>
          Array.from({ length: cols }).map((__, c) => {
            const [cx, cz] = cellWorldCenter(r, c, rows, cols);
            const key = `${r},${c}`;
            const hasCustomLabel = cellLabels?.[key] !== undefined;
            const cellTitle = getCellTitle(r, c, cellLabels);
            const isStart = r === startState.row && c === startState.col;
            const stamp = progressiveStamps.get(key);
            const isCheckerEven = (r + c) % 2 === 0;

            const tileColor = stamp
              ? stamp.isTargetStamp
                ? '#bae6fd'
                : '#fef3c7'
              : isStart
                ? '#e0f2fe'
                : hasCustomLabel
                  ? isCheckerEven
                    ? '#ffffff'
                    : '#f8fafc'
                  : isCheckerEven
                    ? '#f1f5f9'
                    : '#e2e8f0';

            return (
              <group key={key} position={[cx, 0, cz]}>
                <mesh position={[0, -0.004, 0]} receiveShadow>
                  <boxGeometry args={[0.95, 0.014, 0.95]} />
                  <meshStandardMaterial color={tileColor} roughness={0.75} />
                  <Edges
                    threshold={15}
                    color={
                      stamp?.isTargetStamp
                        ? '#0284c7'
                        : stamp
                          ? '#d97706'
                          : hasCustomLabel
                            ? '#94a3b8'
                            : '#cbd5e1'
                    }
                  />
                </mesh>

                {/* Colored ground stamp disc when rolled onto */}
                {stamp && (
                  <group position={[0, 0.008, 0]}>
                    <mesh rotation={[-Math.PI / 2, 0, 0]}>
                      <circleGeometry args={[0.37, 28]} />
                      <meshBasicMaterial
                        color={stamp.isTargetStamp ? '#0284c7' : '#f59e0b'}
                        transparent
                        opacity={stamp.isTargetStamp ? 0.26 : 0.2}
                      />
                    </mesh>
                    <SpriteBadge
                      variant="pill"
                      text={
                        hasCustomLabel
                          ? `${cellTitle}·印:${stamp.stampLabel}`
                          : `底印:${stamp.stampLabel}`
                      }
                      position={[0, 0.055, 0.22]}
                      bgColor={stamp.isTargetStamp ? '#0284c7' : '#fffbeb'}
                      textColor={stamp.isTargetStamp ? '#ffffff' : '#92400e'}
                      borderColor={stamp.isTargetStamp ? '#bae6fd' : '#f59e0b'}
                      worldHeight={0.21}
                      renderOrder={20}
                    />
                  </group>
                )}

                {/* Ground number / start badge on un-stamped strip cells (or start cell) */}
                {!stamp && (hasCustomLabel || isStart) && (
                  <SpriteBadge
                    variant="pill"
                    text={cellTitle}
                    position={[0, 0.04, 0]}
                    bgColor={isStart ? '#0f172a' : '#ffffff'}
                    textColor={isStart ? '#ffffff' : '#334155'}
                    borderColor={isStart ? '#38bdf8' : '#cbd5e1'}
                    worldHeight={0.22}
                    renderOrder={16}
                  />
                )}
              </group>
            );
          })
        )
      )}

      {/* Rolled trajectory line */}
      {trailPoints.length >= 2 && (
        <Line points={trailPoints} color="#0284c7" lineWidth={2.4} />
      )}

      {/* Active bottom-edge pivot hinge highlight */}
      {activeHingeSegment && (
        <group>
          <Line points={activeHingeSegment} color="#ea580c" lineWidth={4.2} />
          {spotlight && (
            <FlashCreaseGlow
              key={`hinge-${spotlight.pulseKey}`}
              points={activeHingeSegment}
              tone={spotlight.tone ?? 'focus'}
              phase={spotlight.phase}
            />
          )}
        </group>
      )}

      {/* 🎬 Spotlight flashing ground cells */}
      {spotlight?.cells?.map((sc, idx) => {
        if (isCuboid) {
          const matchSt = solution.states.find((s) => s.row === sc.row && s.col === sc.col);
          const [sx, , sz] = matchSt?.worldCenter ?? [
            cellWorldCenter(sc.row, sc.col, rows, cols)[0],
            0,
            cellWorldCenter(sc.row, sc.col, rows, cols)[1],
          ];
          const [sw, sd] = matchSt?.stampDims ?? [0.94, 0.94];
          return (
            <FlashSquare
              key={`sp-cell-${spotlight.pulseKey}-${idx}`}
              position={[sx, 0.026, sz]}
              size={Math.min(sw, sd) * 0.96}
              tone={sc.tone ?? spotlight.tone ?? 'focus'}
              phase={spotlight.phase}
            />
          );
        }
        const [sx, sz] = cellWorldCenter(sc.row, sc.col, rows, cols);
        return (
          <FlashSquare
            key={`sp-cell-${spotlight.pulseKey}-${idx}`}
            position={[sx, 0.026, sz]}
            size={0.94}
            tone={sc.tone ?? spotlight.tone ?? 'focus'}
            phase={spotlight.phase}
          />
        );
      })}

      {/* Rigidly Pivoting 3D Cube or Warm Kraft Cardboard Cuboid */}
      <group position={sample.centerWorldPos} quaternion={cubeQuat}>
        {isCuboid ? (
          <group>
            <mesh castShadow>
              <boxGeometry
                args={[
                  Math.max(0.15, initDims[0] - 0.016),
                  Math.max(0.15, initDims[1] - 0.016),
                  Math.max(0.15, initDims[2] - 0.016),
                ]}
              />
              <meshStandardMaterial
                color="#d8a472"
                roughness={0.62}
                metalness={0.03}
                transparent={transparentCube}
                opacity={transparentCube ? 0.56 : 0.98}
                depthWrite={!transparentCube}
              />
              <Edges threshold={15} lineWidth={2.0} color="#5c3d28" />
            </mesh>
            {cuboidFaceDefs.map((fd) => {
              const isSqFace = fd.shape === '正方形';
              const plateHex = isSqFace ? '#dbeafe' : '#fde68a';
              const plateOpacity = transparentCube ? (isSqFace ? 0.58 : 0.45) : 0.88;
              return (
                <group key={fd.slot}>
                  <mesh position={fd.pos} rotation={fd.rot}>
                    <planeGeometry args={fd.size} />
                    <meshStandardMaterial
                      color={plateHex}
                      side={THREE.DoubleSide}
                      roughness={0.55}
                      transparent={plateOpacity < 0.99}
                      opacity={plateOpacity}
                      depthWrite={!transparentCube}
                    />
                  </mesh>
                  <SpriteBadge
                    variant="pill"
                    text={fd.shape === '正方形' ? '正方' : '长方'}
                    position={fd.badgePos}
                    bgColor={isSqFace ? '#0284c7' : '#d97706'}
                    textColor="#ffffff"
                    borderColor={isSqFace ? '#bae6fd' : '#fde68a'}
                    worldHeight={0.19}
                    opacity={transparentCube ? 0.9 : 1}
                    renderOrder={isSqFace ? 30 : 25}
                  />
                </group>
              );
            })}
          </group>
        ) : (
          <group>
            {/* Core cube wireframe & volume */}
            <mesh castShadow>
              <boxGeometry args={[0.98, 0.98, 0.98]} />
              <meshStandardMaterial
                color="#f8fafc"
                roughness={0.35}
                metalness={0.05}
                transparent
                opacity={transparentCube ? 0.28 : 0.96}
                depthWrite={!transparentCube}
              />
              <Edges threshold={15} lineWidth={1.8} color="#334155" />
            </mesh>

            {/* 6 individual labeled face plates */}
            {FACE_DEFINITIONS.map((fd) => {
              const faceLabel = params.initialFaces[fd.slot];
              const isTarget =
                faceLabel === '蓝' ||
                (Boolean(targetFaceLabel) && faceLabel === targetFaceLabel);
              const plateHex = resolveFaceColor(faceLabel, targetFaceLabel, faceColors);
              const plateOpacity = transparentCube ? (isTarget ? 0.82 : 0.42) : 0.98;

              return (
                <group key={fd.slot}>
                  <mesh position={fd.pos} rotation={fd.rot}>
                    <planeGeometry args={[0.9, 0.9]} />
                    <meshStandardMaterial
                      color={plateHex}
                      side={THREE.DoubleSide}
                      roughness={0.4}
                      transparent={plateOpacity < 0.99}
                      opacity={plateOpacity}
                      depthWrite={!transparentCube || isTarget}
                    />
                  </mesh>
                  <SpriteBadge
                    variant="circle"
                    text={faceLabel}
                    position={fd.badgePos}
                    bgColor={isTarget ? '#0284c7' : '#ffffff'}
                    textColor={isTarget ? '#ffffff' : '#0f172a'}
                    borderColor={isTarget ? '#e0f2fe' : '#94a3b8'}
                    worldHeight={0.31}
                    opacity={transparentCube && !isTarget ? 0.82 : 1}
                    renderOrder={isTarget ? 32 : 26}
                  />
                </group>
              );
            })}
          </group>
        )}
      </group>
    </group>
  );
};

export const CubeRollStage: React.FC<CubeRollStageProps> = ({
  params: externalParams,
  solution: externalSolution,
  progress,
  onProgressChange,
  onChangeParams,
  cameraPreset,
  show2DOverlay,
  allowOrbitTouch,
  spotlight,
  explainMode = false,
}) => {
  const [transparentCube, setTransparentCube] = useState(true);
  // Internal sandbox fallback state when parent does not pass `onChangeParams`
  const [localParams, setLocalParams] = useState<CubeRollParams | null>(null);
  const animFrameRef = useRef<number | null>(null);

  useEffect(() => {
    setLocalParams(null);
  }, [externalParams]);

  useEffect(() => {
    return () => {
      if (animFrameRef.current !== null) cancelAnimationFrame(animFrameRef.current);
    };
  }, []);

  const activeParams = localParams ?? externalParams;
  const activeSolution = useMemo(
    () => (localParams ? solveCubeRoll(localParams) : externalSolution),
    [localParams, externalSolution]
  );
  const isCuboid = activeParams.solidKind === 'cuboid' || activeSolution.solidKind === 'cuboid';

  const sample = useMemo(
    () => sampleCubeRoll(activeParams, activeSolution, progress),
    [activeParams, activeSolution, progress]
  );

  // Progressive ground stamps revealed up to sample.completedStepIndex
  const progressiveStamps = useMemo(() => {
    const map = new Map<string, GroundStampRecord>();
    const upto = Math.min(activeSolution.states.length - 1, sample.completedStepIndex);
    const startIdx = isCuboid ? 0 : 1;
    for (let k = startIdx; k <= upto; k++) {
      const st = activeSolution.states[k];
      map.set(`${st.row},${st.col}`, {
        row: st.row,
        col: st.col,
        cellTitle: st.cellTitle,
        stampLabel: st.stampLabel,
        stepIndex: st.stepIndex,
        isTargetStamp: st.isTargetStamp,
        stampShape: st.stampShape,
        stampDims: st.stampDims,
        worldCenter: st.worldCenter,
      });
    }
    return map;
  }, [activeSolution.states, sample.completedStepIndex, isCuboid]);

  const updateParams = (next: CubeRollParams, targetProgress = 1) => {
    if (onChangeParams) {
      onChangeParams(next);
    } else {
      setLocalParams(next);
    }
    onProgressChange(targetProgress);
  };

  // Append a single free-roll step in direction `dir` and animate the 90° pivot smoothly!
  const handleRollStep = (dir: RollDirection) => {
    if (animFrameRef.current !== null) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    // Truncate future steps if slider was rewound, then check bounds
    const baseCount = sample.completedStepIndex;
    const baseState = activeSolution.states[baseCount] ?? activeSolution.states[0];
    const dRow = dir === 'down' ? 1 : dir === 'up' ? -1 : 0;
    const dCol = dir === 'right' ? 1 : dir === 'left' ? -1 : 0;
    const nr = baseState.row + dRow;
    const nc = baseState.col + dCol;
    if (nr < 0 || nr >= activeParams.rows || nc < 0 || nc >= activeParams.cols) {
      return;
    }

    const nextSteps = [...activeParams.steps.slice(0, baseCount), dir];
    const nextParams: CubeRollParams = {
      ...activeParams,
      steps: nextSteps,
    };

    if (onChangeParams) {
      onChangeParams(nextParams);
    } else {
      setLocalParams(nextParams);
    }

    const totalNew = nextSteps.length;
    const startProg = baseCount / totalNew;
    const startTime = performance.now();
    const durationMs = 280;

    const tick = (now: number) => {
      const t = Math.min(1, (now - startTime) / durationMs);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      onProgressChange(startProg + (1 - startProg) * eased);
      if (t < 1) {
        animFrameRef.current = requestAnimationFrame(tick);
      } else {
        animFrameRef.current = null;
      }
    };
    animFrameRef.current = requestAnimationFrame(tick);
  };

  const handleUndoStep = () => {
    if (activeParams.steps.length === 0) return;
    const nextSteps = activeParams.steps.slice(0, -1);
    updateParams({ ...activeParams, steps: nextSteps }, 1);
  };

  // Smooth camera tracking along wide strips (cols > 8) while keeping compact boards centered
  const maxPanX = Math.max(0, (activeParams.cols - 7) / 2);
  const focusX =
    maxPanX > 0
      ? Math.max(-maxPanX, Math.min(maxPanX, sample.centerWorldPos[0]))
      : 0;
  const focusZ = 0;

  const topPos: [number, number, number] = [focusX, 7.2, focusZ + 0.35];
  const isoPos: [number, number, number] = [focusX + 1.35, 4.25, focusZ + 4.65];
  const sidePos: [number, number, number] = [focusX, 1.65, focusZ + 5.5];
  const initialCamPos =
    cameraPreset === 'top_ortho' ? topPos : cameraPreset === 'side_low' ? sidePos : isoPos;

  const touchActionStyle = allowOrbitTouch ? 'none' : 'pan-y';
  const curDiscrete = sample.currentDiscreteState;
  const completedTargetStamps = activeSolution.states
    .slice(1, sample.completedStepIndex + 1)
    .filter((s) => s.isTargetStamp)
    .map((s) => s.cellTitle);

    const curEndState =
      activeSolution.states[sample.completedStepIndex] ?? activeSolution.states[0];
    const canLeft = curEndState.col > 0;
    const canRight = curEndState.col < activeParams.cols - 1;
    const canUp = curEndState.row > 0;
    const canDown = curEndState.row < activeParams.rows - 1;
    const cuboidStampHistory = isCuboid
      ? activeSolution.states
          .slice(0, sample.completedStepIndex + 1)
          .map((s) => s.stampShape ?? s.stampLabel)
      : [];

    return (
      <div
        style={{
          position: 'relative',
          width: '100%',
          background: '#f8fafc',
          userSelect: 'none',
          touchAction: touchActionStyle,
        }}
      >
        {/* Top Status Badges */}
        <div
          style={{
            position: 'absolute',
            top: 8,
            left: 10,
            right: 10,
            zIndex: 20,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 6,
            pointerEvents: 'none',
          }}
        >
          <span
            style={{
              background: 'rgba(15, 23, 42, 0.82)',
              color: '#ffffff',
              fontSize: 11,
              fontWeight: 800,
              padding: '3px 9px',
              borderRadius: 999,
              whiteSpace: 'nowrap',
            }}
          >
            {isCuboid
              ? `📦 第 ${sample.completedStepIndex + 1} 次印面：${curDiscrete.stampShape ?? curDiscrete.stampLabel}${
                  sample.activeStepIndex !== null
                    ? ` · 翻滚 ${Math.round(sample.activeEdgeAngleDeg)}°`
                    : ''
                }`
              : `🎲 第 ${sample.completedStepIndex}/${activeSolution.totalSteps} 步${
                  sample.activeStepIndex !== null
                    ? ` · 底棱翻滚 ${Math.round(sample.activeEdgeAngleDeg)}°`
                    : ` · 顶:${curDiscrete.topLabel} 底:${curDiscrete.stampLabel}`
                }`}
          </span>

          {isCuboid ? (
            <span
              style={{
                background: 'rgba(240, 249, 255, 0.96)',
                border: '1.5px solid #0284c7',
                color: '#0369a1',
                fontSize: 11,
                fontWeight: 800,
                padding: '3px 9px',
                borderRadius: 999,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                boxShadow: '0 2px 6px rgba(15,23,42,0.08)',
              }}
            >
              印迹：{cuboidStampHistory.join(' → ')}
            </span>
          ) : activeParams.targetFaceLabel && completedTargetStamps.length > 0 ? (
          <span
            style={{
              background: 'rgba(240, 249, 255, 0.96)',
              border: '1.5px solid #0284c7',
              color: '#0369a1',
              fontSize: 11,
              fontWeight: 800,
              padding: '3px 9px',
              borderRadius: 999,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              boxShadow: '0 2px 6px rgba(15,23,42,0.08)',
            }}
          >
            🔵 {activeParams.targetFaceLabel}面已印：{completedTargetStamps.join('、')}
          </span>
        ) : (
          <span
            style={{
              background: 'rgba(255, 255, 255, 0.94)',
              border: '1px solid #cbd5e1',
              color: '#334155',
              fontSize: 11,
              fontWeight: 700,
              padding: '3px 9px',
              borderRadius: 999,
              whiteSpace: 'nowrap',
            }}
          >
            位置：{curDiscrete.cellTitle}
          </span>
        )}
      </div>

      {/* 3D WebGL Viewport */}
      <div style={{ width: '100%', height: 232, touchAction: touchActionStyle }}>
        <Canvas
          shadows
          style={{ touchAction: touchActionStyle }}
          camera={{ position: initialCamPos, fov: 40, near: 0.1, far: 60 }}
          dpr={[1, 2]}
        >
          <color attach="background" args={['#eef2f6']} />
          <ambientLight intensity={0.86} />
          <directionalLight position={[5, 9, 6]} intensity={0.98} castShadow />
          <directionalLight position={[-4, 5, -3]} intensity={0.35} />

          <CameraRig
            preset={cameraPreset}
            topPos={topPos}
            isoPos={isoPos}
            sidePos={sidePos}
            lookAt={[focusX, 0.35, focusZ]}
            minDistance={2.8}
            maxDistance={16}
            allowOrbitTouch={allowOrbitTouch}
          />

          <CubeRollScene
            params={activeParams}
            solution={activeSolution}
            sample={sample}
            progressiveStamps={progressiveStamps}
            transparentCube={transparentCube}
            spotlight={spotlight}
          />
        </Canvas>
      </div>

      {/* 2D Overhead Roll-Stamp Comparison Card (controlled by show2DOverlay) */}
      {show2DOverlay && (
        <div
          style={{
            padding: '7px 12px',
            background: '#f8fafc',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
          }}
        >
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              fontSize: 11,
              color: '#334155',
              fontWeight: 800,
            }}
          >
            <span>🗺️ 2D 滚印路径俯视对照图</span>
            <span style={{ fontWeight: 700, color: '#0369a1' }}>
              六面朝向：顶[{curDiscrete.faces.top}] 底[{curDiscrete.faces.bottom}] 左[
              {curDiscrete.faces.left}] 右[{curDiscrete.faces.right}]
            </span>
          </div>

          <div style={{ overflowX: 'auto', paddingBottom: 2 }}>
            <div
              style={{
                display: 'inline-grid',
                gridTemplateColumns: `repeat(${activeParams.cols}, minmax(26px, 1fr))`,
                gap: 3,
                minWidth: '100%',
              }}
            >
              {Array.from({ length: activeParams.rows }).map((_, r) =>
                Array.from({ length: activeParams.cols }).map((__, c) => {
                  const key = `${r},${c}`;
                  const title = getCellTitle(r, c, activeParams.cellLabels);
                  const stamp = progressiveStamps.get(key);
                  const isCurrent = curEndState.row === r && curEndState.col === c;
                  const isStart =
                    activeSolution.states[0].row === r && activeSolution.states[0].col === c;
                  const hasCustom = activeParams.cellLabels?.[key] !== undefined;

                  return (
                    <div
                      key={key}
                      style={{
                        minHeight: 28,
                        borderRadius: 5,
                        border: isCurrent
                          ? '2px solid #1d4ed8'
                          : stamp?.isTargetStamp
                            ? '1.5px solid #0284c7'
                            : stamp
                              ? '1px solid #f59e0b'
                              : '1px solid #cbd5e1',
                        background: stamp?.isTargetStamp
                          ? '#0284c7'
                          : stamp
                            ? '#fef3c7'
                            : isStart
                              ? '#e0f2fe'
                              : hasCustom
                                ? '#ffffff'
                                : '#f1f5f9',
                        color: stamp?.isTargetStamp
                          ? '#ffffff'
                          : stamp
                            ? '#92400e'
                            : '#334155',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: 10,
                        fontWeight: 800,
                        lineHeight: 1.15,
                        padding: '2px 1px',
                      }}
                    >
                      <span>{hasCustom ? title : isStart ? '起' : '·'}</span>
                      {stamp && (
                        <span style={{ fontSize: 9, opacity: 0.95 }}>印:{stamp.stampLabel}</span>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Explore Mode Controls (automatically hidden in 🎬 动画讲解 mode) */}
      {!explainMode && (
        <div
          style={{
            padding: '7px 12px 9px',
            background: '#ffffff',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          {/* Step Slider + Transparency Switch + Quick Milestones */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
              flexWrap: 'wrap',
              fontSize: 11,
            }}
          >
            <span style={{ fontWeight: 800, color: '#334155' }}>
              步进翻滚滑杆（{sample.completedStepIndex}/{activeSolution.totalSteps} 步）
            </span>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => setTransparentCube((v) => !v)}
                style={{
                  border: '1px solid #93c5fd',
                  borderRadius: 5,
                  padding: '2px 7px',
                  fontSize: 10,
                  fontWeight: 800,
                  background: transparentCube ? '#eff6ff' : '#f8fafc',
                  color: '#1d4ed8',
                  cursor: 'pointer',
                }}
              >
                {transparentCube ? '🔍 透视体' : '🧊 实体块'}
              </button>
              {[
                { label: '起点', val: 0 },
                ...(activeSolution.totalSteps >= 2
                  ? [{ label: '第2步', val: 2 / activeSolution.totalSteps }]
                  : []),
                ...(activeSolution.totalSteps >= 4
                  ? [{ label: '满1圈(4步)', val: 4 / activeSolution.totalSteps }]
                  : []),
                { label: '终点', val: 1 },
              ].map((b) => {
                const isActive = Math.abs(progress - b.val) < 0.025;
                return (
                  <button
                    key={b.label}
                    type="button"
                    onClick={() => onProgressChange(b.val)}
                    style={{
                      border: '1px solid #cbd5e1',
                      borderRadius: 5,
                      padding: '2px 6px',
                      fontSize: 10,
                      fontWeight: 700,
                      background: isActive ? '#2563eb' : '#f8fafc',
                      color: isActive ? '#ffffff' : '#475569',
                      cursor: 'pointer',
                    }}
                  >
                    {b.label}
                  </button>
                );
              })}
            </div>
          </div>

          <input
            type="range"
            min={0}
            max={1}
            step={0.005}
            value={progress}
            onChange={(e) => onProgressChange(parseFloat(e.target.value))}
            disabled={activeSolution.totalSteps === 0}
            style={{ width: '100%', height: 20, margin: 0 }}
          />

          {/* Interactive Direction Pad for Free Rolling Experiments */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 5,
              flexWrap: 'wrap',
              paddingTop: 2,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, fontWeight: 800, color: '#475569' }}>
                👆 点方向自由翻滚：
              </span>
              {(
                [
                  { dir: 'right' as const, label: '➡️ 右', ok: canRight },
                  { dir: 'down' as const, label: '⬇️ 下', ok: canDown },
                  { dir: 'left' as const, label: '⬅️ 左', ok: canLeft },
                  { dir: 'up' as const, label: '⬆️ 上', ok: canUp },
                ] as const
              ).map((btn) => (
                <button
                  key={btn.dir}
                  type="button"
                  disabled={!btn.ok}
                  onClick={() => handleRollStep(btn.dir)}
                  style={{
                    border: '1px solid #cbd5e1',
                    borderRadius: 6,
                    padding: '3px 8px',
                    fontSize: 11,
                    fontWeight: 800,
                    background: btn.ok ? '#f0f9ff' : '#f1f5f9',
                    color: btn.ok ? '#0369a1' : '#94a3b8',
                    cursor: btn.ok ? 'pointer' : 'not-allowed',
                  }}
                >
                  {btn.label}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button
                type="button"
                onClick={handleUndoStep}
                disabled={activeParams.steps.length === 0}
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: 6,
                  padding: '3px 7px',
                  fontSize: 10,
                  fontWeight: 700,
                  background: '#f8fafc',
                  color: activeParams.steps.length > 0 ? '#334155' : '#94a3b8',
                  cursor: activeParams.steps.length > 0 ? 'pointer' : 'not-allowed',
                }}
              >
                ↩️ 撤一步
              </button>
              <button
                type="button"
                onClick={() => {
                  if (isCuboid) {
                    const isSideLoop =
                      activeParams.steps.length === 4 &&
                      activeParams.steps[0] === 'right' &&
                      activeParams.steps[1] === 'down';
                    const nextCuboidParams: CubeRollParams = isSideLoop
                      ? externalParams
                      : {
                          ...activeParams,
                          rows: 7,
                          cols: 6,
                          startRow: 1,
                          startCol: 1,
                          steps: ['right', 'down', 'down', 'down'],
                        };
                    updateParams(nextCuboidParams, 1);
                    return;
                  }
                  const isDice = activeParams.cols === 5 && activeParams.rows === 5;
                  updateParams(isDice ? externalParams : DICE_SANDBOX_PRESET, 1);
                }}
                style={{
                  border: '1px solid #c7d2fe',
                  borderRadius: 6,
                  padding: '3px 7px',
                  fontSize: 10,
                  fontWeight: 800,
                  background: '#eef2ff',
                  color: '#4338ca',
                  cursor: 'pointer',
                }}
              >
                {isCuboid
                  ? activeParams.steps.length === 4 &&
                    activeParams.steps[0] === 'right' &&
                    activeParams.steps[1] === 'down'
                    ? '📘 回原题向右滚'
                    : '🔄 换方向滚(立起绕侧面)'
                  : activeParams.cols === 5 && activeParams.rows === 5
                    ? '📘 回原题带子'
                    : '🎲 5×5骰子棋盘'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
