import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, ThreeEvent, useFrame } from '@react-three/fiber';
import { Edges, Line } from '@react-three/drei';
import * as THREE from 'three';
import { GridCell, GridFoldStageProps, MappedCellPair, SpotlightCell, StageSpotlight } from '../core/schema';
import { FlashMesh, FlashSquare } from './Spotlight';
import { CameraRig } from './CameraRig';
import { SpriteBadge } from './SpriteBadge';

function cellKey(c: GridCell): string {
  return `${c.row},${c.col}`;
}

interface PulsingHighlightProps {
  x: number;
  z: number;
  kind: 'overlap' | 'mismatch';
  label?: string;
}

const PulsingHighlight: React.FC<PulsingHighlightProps> = ({ x, z, kind, label }) => {
  const ringRef = useRef<THREE.Mesh>(null);

  useFrame(({ clock }) => {
    if (!ringRef.current) return;
    const t = clock.getElapsedTime();
    const pulse =
      kind === 'mismatch' ? 0.52 + 0.34 * Math.sin(t * 6.5) : 0.72 + 0.14 * Math.sin(t * 3);
    const mat = ringRef.current.material as THREE.MeshBasicMaterial;
    mat.opacity = pulse;
  });

  const color = kind === 'overlap' ? '#10b981' : '#ef4444';
  const borderPts: Array<[number, number, number]> = [
    [-0.46, 0, -0.46],
    [0.46, 0, -0.46],
    [0.46, 0, 0.46],
    [-0.46, 0, 0.46],
    [-0.46, 0, -0.46],
  ];

  return (
    <group position={[x, 0.052, z]}>
      <mesh ref={ringRef} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.92, 0.92]} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={0.45}
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
      <Line points={borderPts} color={kind === 'overlap' ? '#059669' : '#dc2626'} lineWidth={2.8} />
      {label && (
        <SpriteBadge
          text={label}
          position={[0, 0.2, 0]}
          bgColor={kind === 'overlap' ? '#059669' : '#dc2626'}
          textColor="#ffffff"
          borderColor="#ffffff"
          worldHeight={0.25}
        />
      )}
    </group>
  );
};

interface PaperCellTileProps {
  cell: GridCell;
  localPos: [number, number, number];
  isShaded: boolean;
  isMoving: boolean;
  isPunchedHole: boolean;
  foldProgress: number;
  canEditNow: boolean;
  isTracked: boolean;
  onToggle?: (c: GridCell) => void;
}

const PaperCellTile: React.FC<PaperCellTileProps> = ({
  cell,
  localPos,
  isShaded,
  isMoving,
  isPunchedHole,
  foldProgress,
  canEditNow,
  isTracked,
  onToggle,
}) => {
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    return () => {
      document.body.style.cursor = 'auto';
    };
  }, []);

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (canEditNow && onToggle) {
      onToggle(cell);
    }
  };

  // Blank moving cardstock becomes slightly translucent near closure so students can see static marks underneath
  const blankOpacity = isMoving && foldProgress > 0.55 ? 0.76 : 0.98;

  const baseColor = isPunchedHole
    ? hovered && canEditNow
      ? '#3b82f6'
      : '#60a5fa'
    : isShaded
      ? hovered && canEditNow
        ? '#2563eb'
        : '#3b82f6'
      : hovered && canEditNow
        ? '#eff6ff'
        : '#fffdf7';

  const edgeColor = isPunchedHole ? '#1d4ed8' : isShaded ? '#1d4ed8' : '#94a3b8';

  return (
    <group position={localPos}>
      {/* Cardstock body */}
      <mesh
        onClick={handleClick}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          if (canEditNow) document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          setHovered(false);
          document.body.style.cursor = 'auto';
        }}
        castShadow={isMoving && foldProgress > 0.04 && foldProgress < 0.98}
        receiveShadow
      >
        <boxGeometry args={[0.96, 0.018, 0.96]} />
        <meshStandardMaterial
          color={baseColor}
          roughness={isShaded || isPunchedHole ? 0.36 : 0.65}
          metalness={0.04}
          transparent={!isShaded && blankOpacity < 0.99}
          opacity={isShaded ? 0.96 : blankOpacity}
        />
        <Edges threshold={15} color={edgeColor} />
      </mesh>

      {/* Shaded mark: either circular punched white hole (BSDB 3B P22) or jelly blue square pad */}
      {isShaded && isPunchedHole && (
        <>
          {/* Top (+Y) white circular cutout + dark-blue rim */}
          <group position={[0, 0.012, 0]} rotation={[-Math.PI / 2, 0, 0]}>
            <mesh>
              <circleGeometry args={[0.27, 28]} />
              <meshBasicMaterial color="#ffffff" />
            </mesh>
            <mesh position={[0, 0, 0.001]}>
              <ringGeometry args={[0.255, 0.295, 28]} />
              <meshBasicMaterial color="#1e3a8a" />
            </mesh>
          </group>
          {/* Bottom (-Y) white circular cutout + dark-blue rim (visible when flipped 180 deg) */}
          <group position={[0, -0.012, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <mesh>
              <circleGeometry args={[0.27, 28]} />
              <meshBasicMaterial color="#ffffff" />
            </mesh>
            <mesh position={[0, 0, 0.001]}>
              <ringGeometry args={[0.255, 0.295, 28]} />
              <meshBasicMaterial color="#1e3a8a" />
            </mesh>
          </group>
        </>
      )}

      {isShaded && !isPunchedHole && (
        <mesh position={[0, 0.011, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.78, 0.78]} />
          <meshBasicMaterial
            color={isTracked ? '#4f46e5' : '#60a5fa'}
            transparent
            opacity={0.35}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}

      {/* Tracked cell star ring (only when cell is actually shaded!) */}
      {isTracked && isShaded && foldProgress < 0.93 && (
        <Line
          points={[
            [-0.41, 0.014, -0.41],
            [0.41, 0.014, -0.41],
            [0.41, 0.014, 0.41],
            [-0.41, 0.014, 0.41],
            [-0.41, 0.014, -0.41],
          ]}
          color="#f59e0b"
          lineWidth={2.2}
        />
      )}
    </group>
  );
};

const GridFoldScene: React.FC<{
  params: GridFoldStageProps['params'];
  solution: GridFoldStageProps['solution'];
  foldProgress: number;
  canEditNow: boolean;
  canShowVerdict: boolean;
  envelopeCenterX: number;
  envelopeSpanCols: number;
  onToggleCell?: (cell: GridCell) => void;
  spotlight?: StageSpotlight | null;
}> = ({
  params,
  solution,
  foldProgress,
  canEditNow,
  canShowVerdict,
  envelopeCenterX,
  envelopeSpanCols,
  onToggleCell,
  spotlight,
}) => {
  const {
    rows,
    cols,
    foldOrientation,
    foldIndex,
    foldDirection,
    shadedCells,
    targetTrackCell,
    shapeStyle,
  } = params;

  const isPunchedHole = shapeStyle === 'punched_hole';
  const originX = -cols / 2;
  const originZ = -rows / 2;

  const shadedSet = useMemo(() => new Set(shadedCells.map(cellKey)), [shadedCells]);
  const movingMap = useMemo(() => {
    const m = new Map<string, MappedCellPair>();
    for (const p of solution.pairs) {
      m.set(cellKey(p.source), p);
    }
    return m;
  }, [solution.pairs]);

  const staticCells = useMemo(() => {
    const list: GridCell[] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!movingMap.has(`${r},${c}`)) {
          list.push({ row: r, col: c });
        }
      }
    }
    return list;
  }, [rows, cols, movingMap]);

  // Exact hinge position & rotation around crease line
  const theta = foldProgress * Math.PI;
  const liftY = Math.sin(foldProgress * Math.PI * 0.5) * 0.026;

  const hingePos: [number, number, number] =
    foldOrientation === 'vertical'
      ? [originX + foldIndex, liftY, 0]
      : [0, liftY, originZ + foldIndex];

  const hingeRot: [number, number, number] = useMemo(() => {
    if (foldOrientation === 'vertical') {
      const rotZ = foldDirection === 'high_to_low' ? theta : -theta;
      return [0, 0, rotZ];
    } else {
      const rotX = foldDirection === 'high_to_low' ? -theta : theta;
      return [rotX, 0, 0];
    }
  }, [foldOrientation, foldDirection, theta]);

  // Crease dashed line endpoints
  const creasePoints: Array<[number, number, number]> = useMemo(() => {
    if (foldOrientation === 'vertical') {
      const x = originX + foldIndex;
      return [
        [x, 0.024, originZ - 0.25],
        [x, 0.024, originZ + rows + 0.25],
      ];
    } else {
      const z = originZ + foldIndex;
      return [
        [originX - 0.25, 0.024, z],
        [originX + cols + 0.25, 0.024, z],
      ];
    }
  }, [foldOrientation, foldIndex, originX, originZ, rows, cols]);

  // P0-3 Guard: Only track a cell if solution.hasShadedCells && pair.sourceShaded is true!
  const trackedPair = useMemo(() => {
    if (!solution.hasShadedCells) return null;
    if (targetTrackCell) {
      const found = movingMap.get(cellKey(targetTrackCell));
      if (found && found.sourceShaded) return found;
    }
    return solution.pairs.find((p) => p.sourceShaded) ?? null;
  }, [solution.hasShadedCells, targetTrackCell, movingMap, solution.pairs]);

  const arcPoints = useMemo(() => {
    if (!trackedPair || !trackedPair.sourceShaded || foldProgress < 0.08) return null;
    const pts: Array<[number, number, number]> = [];
    const steps = 28;
    const maxAngle = Math.max(theta, 0.05);

    if (foldOrientation === 'vertical') {
      const hx = originX + foldIndex;
      const dx = trackedPair.source.col + 0.5 - foldIndex;
      const cz = originZ + trackedPair.source.row + 0.5;
      const sign = foldDirection === 'high_to_low' ? 1 : -1;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * maxAngle * sign;
        const x = hx + dx * Math.cos(a);
        const y = 0.03 + dx * Math.sin(a);
        pts.push([x, y, cz]);
      }
    } else {
      const hz = originZ + foldIndex;
      const dz = trackedPair.source.row + 0.5 - foldIndex;
      const cx = originX + trackedPair.source.col + 0.5;
      const sign = foldDirection === 'high_to_low' ? -1 : 1;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * maxAngle * sign;
        const y = 0.03 - dz * Math.sin(a);
        const z = hz + dz * Math.cos(a);
        pts.push([cx, y, z]);
      }
    }
    return pts;
  }, [trackedPair, foldProgress, theta, foldOrientation, foldDirection, originX, originZ, foldIndex]);

  const showMidAirGhost = foldProgress >= 0.15 && foldProgress <= 0.92;
  // Spotlight (🎬 讲解) owns the verdict highlights while active, so hide the built-in pulse to avoid conflicts
  const showLandedVerdict = foldProgress > 0.92 && solution.hasShadedCells && !spotlight;

  const spPhase = spotlight?.phase ?? 'holding';
  const spTone = spotlight?.tone ?? 'focus';
  const vertical = foldOrientation === 'vertical';
  /** Local position of a moving-flap cell inside the hinge group */
  const movingLocal = (c: GridCell): [number, number, number] =>
    vertical
      ? [c.col + 0.5 - foldIndex, 0, originZ + c.row + 0.5]
      : [originX + c.col + 0.5, 0, c.row + 0.5 - foldIndex];
  const worldPos = (c: GridCell): [number, number, number] => [
    originX + c.col + 0.5,
    0,
    originZ + c.row + 0.5,
  ];
  const distToCrease = (c: GridCell) => {
    const k = vertical ? c.col : c.row;
    return k >= foldIndex ? k - foldIndex + 1 : foldIndex - k;
  };
  /** Distance ruler bar from cell centre to the crease (crease at local coordinate `creaseCoord`) */
  const renderRuler = (c: SpotlightCell, center: [number, number, number], creaseCoord: number, idx: number) => {
    const tone = c.tone ?? spTone;
    const d = distToCrease(c);
    const along = vertical ? center[0] : center[2];
    const mid = (along + creaseCoord) / 2;
    const len = Math.abs(along - creaseCoord);
    const barPos: [number, number, number] = vertical
      ? [mid, 0.05, center[2]]
      : [center[0], 0.05, mid];
    const barSize: [number, number] = vertical ? [len, 0.09] : [0.09, len];
    return (
      <group key={`ruler-${c.row}-${c.col}-${idx}`}>
        <FlashSquare position={[center[0], 0.03, center[2]]} tone={tone} phase={spPhase} />
        <FlashMesh tone={tone} phase={spPhase} position={barPos} rotation={[-Math.PI / 2, 0, 0]} maxOpacity={1} renderOrder={62}>
          <planeGeometry args={barSize} />
        </FlashMesh>
        <SpriteBadge
          text={`${d}格`}
          position={vertical ? [mid, 0.24, center[2] - 0.22] : [center[0] + 0.3, 0.24, mid]}
          bgColor={tone === 'ok' ? '#059669' : tone === 'bad' ? '#dc2626' : '#d97706'}
          textColor="#ffffff"
          borderColor="#ffffff"
          worldHeight={0.24}
          renderOrder={70}
        />
      </group>
    );
  };
  const movingKeySet = movingMap;

  const firstMismatchKey = solution.mismatchCells[0] ? cellKey(solution.mismatchCells[0]) : null;
  const firstOverlapKey = solution.overlapCells[0] ? cellKey(solution.overlapCells[0]) : null;

  return (
    <group>
      {/* Warm desk mat sized to cover even asymmetric out-of-bounds folds */}
      <mesh position={[envelopeCenterX * 0.5, -0.04, 0]} receiveShadow>
        <boxGeometry
          args={[Math.max(envelopeSpanCols + 2.6, 6.8), 0.04, Math.max(rows + 2.4, 4.8)]}
        />
        <meshStandardMaterial color="#f1f5f9" roughness={0.9} metalness={0.02} />
      </mesh>

      {/* Column index headers above grid using WebGL SpriteBadge (1列 100% visible!) */}
      {Array.from({ length: cols }, (_, c) => (
        <SpriteBadge
          key={`col-lbl-${c}`}
          text={`${c + 1}列`}
          position={[originX + c + 0.5, 0.04, originZ - 0.38]}
          bgColor="rgba(255, 255, 255, 0.96)"
          textColor="#334155"
          borderColor="#cbd5e1"
          worldHeight={0.265}
        />
      ))}

      {/* Static-side cells flat on y = 0 */}
      {staticCells.map((c) => {
        const key = cellKey(c);
        const isShaded = shadedSet.has(key);
        return (
          <PaperCellTile
            key={`static-${key}`}
            cell={c}
            localPos={[originX + c.col + 0.5, 0, originZ + c.row + 0.5]}
            isShaded={isShaded}
            isMoving={false}
            isPunchedHole={isPunchedHole}
            foldProgress={foldProgress}
            canEditNow={canEditNow}
            isTracked={Boolean(
              solution.hasShadedCells &&
                isShaded &&
                targetTrackCell &&
                cellKey(targetTrackCell) === key
            )}
            onToggle={onToggleCell}
          />
        );
      })}

      {/* Moving-side cells mounted on exact fold-crease hinge group */}
      <group position={hingePos} rotation={hingeRot}>
        {solution.pairs.map((pair) => {
          const c = pair.source;
          const key = cellKey(c);
          const localPos: [number, number, number] =
            foldOrientation === 'vertical'
              ? [c.col + 0.5 - foldIndex, 0, originZ + c.row + 0.5]
              : [originX + c.col + 0.5, 0, c.row + 0.5 - foldIndex];

          return (
            <PaperCellTile
              key={`moving-${key}`}
              cell={c}
              localPos={localPos}
              isShaded={pair.sourceShaded}
              isMoving={true}
              isPunchedHole={isPunchedHole}
              foldProgress={foldProgress}
              canEditNow={canEditNow}
              isTracked={Boolean(trackedPair && cellKey(trackedPair.source) === key)}
              onToggle={onToggleCell}
            />
          );
        })}

        {/* 🎬 Spotlight: flap cells flip together with the paper (front + back layer) */}
        {spotlight && (
        <group key={`sp-flap-${spotlight.pulseKey}`}>
        {spotlight.movingCells?.map((c) => {
          const lp = movingLocal(c);
          return (
            <group key={`sp-mv-${c.row}-${c.col}`}>
              <FlashSquare position={[lp[0], 0.016, lp[2]]} tone={c.tone ?? spTone} phase={spPhase} />
              <FlashSquare position={[lp[0], -0.016, lp[2]]} tone={c.tone ?? spTone} phase={spPhase} />
            </group>
          );
        })}
        {spotlight.distanceCells
          ?.filter((c) => movingKeySet.has(cellKey(c)))
          .map((c, i) => renderRuler(c, movingLocal(c), 0, i))}
        </group>
        )}
      </group>

      {/* 🎬 Spotlight: crease, static/world cells, rulers on the static side */}
      {spotlight && (
      <group key={`sp-world-${spotlight.pulseKey}`}>
      {spotlight.crease && (
        <FlashMesh
          tone={spTone}
          phase={spPhase}
          position={
            vertical
              ? [originX + foldIndex, 0.045, originZ + rows / 2]
              : [originX + cols / 2, 0.045, originZ + foldIndex]
          }
          rotation={[-Math.PI / 2, 0, 0]}
          maxOpacity={0.95}
        >
          <planeGeometry args={vertical ? [0.16, rows + 0.5] : [cols + 0.5, 0.16]} />
        </FlashMesh>
      )}
      {spotlight.cells?.map((c, i) => {
        const wp = worldPos(c);
        return (
          <FlashSquare
            key={`sp-cell-${c.row}-${c.col}-${i}`}
            position={[wp[0], 0.06, wp[2]]}
            tone={c.tone ?? spTone}
            phase={spPhase}
          />
        );
      })}
      {spotlight.distanceCells
        ?.filter((c) => !movingKeySet.has(cellKey(c)))
        .map((c, i) => renderRuler(c, worldPos(c), vertical ? originX + foldIndex : originZ + foldIndex, i))}
      </group>
      )}

      {/* Red dashed fold crease axis */}
      <Line
        points={creasePoints}
        color="#ef4444"
        lineWidth={2.6}
        dashed
        dashSize={0.16}
        gapSize={0.1}
      />

      {/* Mid-air dashed landing preview boxes (0.15 ~ 0.92) */}
      {showMidAirGhost &&
        solution.pairs
          .filter((p) => p.sourceShaded)
          .map((p) => {
            const lx = originX + p.landing.col + 0.5;
            const lz = originZ + p.landing.row + 0.5;
            const ghostColor = !canShowVerdict
              ? '#6366f1'
              : p.status === 'overlap_ok'
                ? '#10b981'
                : '#f59e0b';
            return (
              <Line
                key={`ghost-${cellKey(p.source)}`}
                position={[lx, 0.022, lz]}
                points={[
                  [-0.43, 0, -0.43],
                  [0.43, 0, -0.43],
                  [0.43, 0, 0.43],
                  [-0.43, 0, 0.43],
                  [-0.43, 0, -0.43],
                ]}
                color={ghostColor}
                lineWidth={2}
                dashed
                dashSize={0.12}
                gapSize={0.08}
              />
            );
          })}

      {/* Spatial trajectory arc for tracked cell */}
      {arcPoints && (
        <Line
          points={arcPoints}
          color="#f59e0b"
          lineWidth={2}
          dashed
          dashSize={0.12}
          gapSize={0.08}
        />
      )}

      {/* Near-closed verdict highlights (> 0.92) strictly from solution */}
      {showLandedVerdict &&
        solution.overlapCells.map((c) => {
          const k = cellKey(c);
          return (
            <PulsingHighlight
              key={`ov-${k}`}
              x={originX + c.col + 0.5}
              z={originZ + c.row + 0.5}
              kind="overlap"
              label={k === firstOverlapKey ? '重合 ✓' : undefined}
            />
          );
        })}

      {showLandedVerdict &&
        solution.mismatchCells.map((c) => {
          const k = cellKey(c);
          const oobPair = solution.pairs.find(
            (p) => p.status === 'out_of_bounds_shaded' && cellKey(p.source) === k
          );
          const targetCell = oobPair ? oobPair.landing : c;
          return (
            <PulsingHighlight
              key={`mm-${k}`}
              x={originX + targetCell.col + 0.5}
              z={originZ + targetCell.row + 0.5}
              kind="mismatch"
              label={k === firstMismatchKey ? '未对上 !' : undefined}
            />
          );
        })}
    </group>
  );
};

/** Non-occluding In-Flow 2D SVG Symmetry Comparison Strip (supports out-of-bounds ghost cols & punched_hole) */
const Grid2DOverlayStrip: React.FC<{
  params: GridFoldStageProps['params'];
  solution: GridFoldStageProps['solution'];
  canShowVerdict: boolean;
  minCol: number;
  maxCol: number;
  minRow: number;
  maxRow: number;
}> = ({ params, solution, canShowVerdict, minCol, maxCol, minRow, maxRow }) => {
  const { rows, cols, foldOrientation, foldIndex, shadedCells, shapeStyle } = params;
  const isPunchedHole = shapeStyle === 'punched_hole';

  const spanCols = maxCol - minCol + 1;
  const spanRows = maxRow - minRow + 1;

  const cellPx = Math.min(25, Math.floor(156 / Math.max(spanCols, spanRows)));
  const padLeft = 16;
  const padTop = 20;
  const width = padLeft + spanCols * cellPx + 8;
  const height = padTop + spanRows * cellPx + 8;

  const colToX = (c: number) => padLeft + (c - minCol) * cellPx;
  const rowToY = (r: number) => padTop + (r - minRow) * cellPx;

  const shadedSet = new Set(shadedCells.map(cellKey));
  const overlapSet = new Set(solution.overlapCells.map(cellKey));
  const mismatchSet = new Set(solution.mismatchCells.map(cellKey));
  const oobShadedLandings = new Set(
    solution.pairs
      .filter((p) => p.status === 'out_of_bounds_shaded')
      .map((p) => cellKey(p.landing))
  );

  const colList = Array.from({ length: spanCols }, (_, i) => minCol + i);
  const rowList = Array.from({ length: spanRows }, (_, i) => minRow + i);

  return (
    <div
      style={{
        background: '#eff6ff',
        borderTop: '1.5px solid #bfdbfe',
        padding: '8px 12px',
        display: 'flex',
        alignItems: 'center',
        gap: 12,
      }}
    >
      <svg
        width={width}
        height={height}
        style={{
          display: 'block',
          overflow: 'visible',
          flexShrink: 0,
          background: '#ffffff',
          borderRadius: 8,
          border: '1px solid #cbd5e1',
          padding: 2,
        }}
      >
        {/* Column numbers (marks out-of-bounds columns as 纸外) */}
        {colList.map((c) => {
          const inBoundsCol = c >= 0 && c < cols;
          return (
            <text
              key={`c-${c}`}
              x={colToX(c) + cellPx / 2}
              y={12}
              textAnchor="middle"
              fontSize={inBoundsCol ? 9 : 7.5}
              fontWeight={700}
              fill={inBoundsCol ? '#64748b' : '#ef4444'}
            >
              {inBoundsCol ? c + 1 : '纸外'}
            </text>
          );
        })}

        {/* Row numbers */}
        {rowList.map((r) => {
          const inBoundsRow = r >= 0 && r < rows;
          return (
            <text
              key={`r-${r}`}
              x={7}
              y={rowToY(r) + cellPx / 2 + 3}
              textAnchor="middle"
              fontSize={inBoundsRow ? 9 : 7.5}
              fontWeight={700}
              fill={inBoundsRow ? '#64748b' : '#ef4444'}
            >
              {inBoundsRow ? r + 1 : '外'}
            </text>
          );
        })}

        {/* Grid cells (including out-of-bounds dashed ghost cells when fold line is off-center) */}
        {rowList.map((r) =>
          colList.map((c) => {
            const k = `${r},${c}`;
            const inBounds = r >= 0 && r < rows && c >= 0 && c < cols;
            const x = colToX(c) + 1;
            const y = rowToY(r) + 1;
            const sz = cellPx - 2;

            if (!inBounds) {
              const hasOobShaded = oobShadedLandings.has(k);
              return (
                <g key={k}>
                  <rect
                    x={x}
                    y={y}
                    width={sz}
                    height={sz}
                    rx={3}
                    fill={hasOobShaded && canShowVerdict ? '#fee2e2' : '#fef2f2'}
                    stroke={hasOobShaded && canShowVerdict ? '#ef4444' : '#fca5a5'}
                    strokeWidth={hasOobShaded && canShowVerdict ? 1.8 : 1}
                    strokeDasharray="3 2"
                  />
                </g>
              );
            }

            const isShaded = shadedSet.has(k);
            const isOverlap = canShowVerdict && overlapSet.has(k);
            const isMismatch = canShowVerdict && mismatchSet.has(k);
            const stroke = isMismatch
              ? '#ef4444'
              : isOverlap
                ? '#10b981'
                : isPunchedHole
                  ? '#2563eb'
                  : '#94a3b8';

            const fill = isPunchedHole
              ? '#60a5fa'
              : isShaded
                ? '#3b82f6'
                : '#f8fafc';

            return (
              <g key={k}>
                <rect
                  x={x}
                  y={y}
                  width={sz}
                  height={sz}
                  rx={3}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={isMismatch || isOverlap ? 2.2 : 1}
                />
                {isPunchedHole && isShaded && (
                  <circle
                    cx={x + sz / 2}
                    cy={y + sz / 2}
                    r={Math.max(3, sz * 0.28)}
                    fill="#ffffff"
                    stroke="#1e3a8a"
                    strokeWidth={1.2}
                  />
                )}
              </g>
            );
          })
        )}

        {/* Fold axis dashed line */}
        {foldOrientation === 'vertical' ? (
          <line
            x1={colToX(foldIndex)}
            y1={rowToY(minRow) - 4}
            x2={colToX(foldIndex)}
            y2={rowToY(maxRow + 1) + 4}
            stroke="#ef4444"
            strokeWidth={2}
            strokeDasharray="4 3"
          />
        ) : (
          <line
            x1={colToX(minCol) - 4}
            y1={rowToY(foldIndex)}
            x2={colToX(maxCol + 1) + 4}
            y2={rowToY(foldIndex)}
            stroke="#ef4444"
            strokeWidth={2}
            strokeDasharray="4 3"
          />
        )}

        {/* Symmetry arcs for ALL shaded moving cells (including out-of-bounds landings!) */}
        {solution.pairs
          .filter((p) => p.sourceShaded)
          .slice(0, 5)
          .map((p, idx) => {
            const sx = colToX(p.source.col) + cellPx / 2;
            const sy = rowToY(p.source.row) + cellPx / 2;
            const tx = colToX(p.landing.col) + cellPx / 2;
            const ty = rowToY(p.landing.row) + cellPx / 2;
            const mx = (sx + tx) / 2;
            const my = Math.min(sy, ty) - 8 - idx * 2.5;
            const arcColor = !canShowVerdict
              ? '#6366f1'
              : p.status === 'overlap_ok'
                ? '#10b981'
                : '#ef4444';
            return (
              <path
                key={`arc-${idx}`}
                d={`M ${sx} ${sy} Q ${mx} ${my} ${tx} ${ty}`}
                fill="none"
                stroke={arcColor}
                strokeWidth={1.6}
                strokeDasharray="3 2"
              />
            );
          })}
      </svg>

      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div
          style={{
            fontSize: 11,
            fontWeight: 800,
            color: '#1e3a8a',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
          }}
        >
          <span>2D 对称距离复核</span>
          {!solution.hasShadedCells ? (
            <span
              style={{
                padding: '1px 7px',
                borderRadius: 999,
                fontSize: 10,
                background: '#f1f5f9',
                color: '#64748b',
              }}
            >
              ⚪ 待涂色
            </span>
          ) : canShowVerdict ? (
            <span
              style={{
                padding: '1px 7px',
                borderRadius: 999,
                fontSize: 10,
                background: solution.isFullOverlap ? '#dcfce7' : '#fee2e2',
                color: solution.isFullOverlap ? '#15803d' : '#dc2626',
              }}
            >
              {solution.isFullOverlap ? '全重合 ✓' : `${solution.mismatchCells.length}处未对上`}
            </span>
          ) : (
            <span
              style={{
                padding: '1px 7px',
                borderRadius: 999,
                fontSize: 10,
                background: '#dbeafe',
                color: '#1d4ed8',
              }}
            >
              待验证
            </span>
          )}
        </div>

        <div style={{ fontSize: 11, color: '#334155', lineHeight: 1.4 }}>
          {!solution.hasShadedCells
            ? '请先在 0° 平铺纸面上点击方格添加涂色，再折叠观察对称关系。'
            : canShowVerdict
              ? solution.summaryText
              : '动手折合（或先完成猜一猜）即可揭晓重合结果：先数一数每格到红虚线隔了几格！'}
        </div>
      </div>
    </div>
  );
};

export const GridFoldStage: React.FC<GridFoldStageProps> = ({
  params,
  solution,
  foldProgress,
  onFoldProgressChange,
  cameraPreset,
  show2DOverlay,
  interactiveEdit,
  revealVerdict,
  allowOrbitTouch,
  onToggleCell,
  spotlight,
  explainMode = false,
}) => {
  // Compute total grid + folded landing envelope for off-center creases (e.g. 1|2 col crease)
  const { minCol, maxCol, minRow, maxRow, spanCols, spanRows } = useMemo(() => {
    const landingCols = solution.pairs.map((p) => p.landing.col);
    const landingRows = solution.pairs.map((p) => p.landing.row);
    const cMin = Math.min(0, ...landingCols);
    const cMax = Math.max(params.cols - 1, ...landingCols);
    const rMin = Math.min(0, ...landingRows);
    const rMax = Math.max(params.rows - 1, ...landingRows);
    return {
      minCol: cMin,
      maxCol: cMax,
      minRow: rMin,
      maxRow: rMax,
      spanCols: cMax - cMin + 1,
      spanRows: rMax - rMin + 1,
    };
  }, [params.cols, params.rows, solution.pairs]);

  const envelopeCenterX = (minCol + maxCol + 1) / 2 - params.cols / 2;
  const envelopeCenterZ = (minRow + maxRow + 1) / 2 - params.rows / 2;
  const lookAtX = envelopeCenterX * foldProgress;
  const lookAtZ = envelopeCenterZ * foldProgress;

  // Scale camera height so even 5~6 col envelopes fit cleanly inside 390px narrow mobile screens
  const effectiveSpan = Math.max(spanCols * 0.92, spanRows * 1.35, 3.8);
  const camHeight = Math.max(5.0, effectiveSpan * 1.32);

  // Keep topPos.x === lookAtX and z === lookAtZ + 0.35 so horizontal grid lines have 0.00 deg skew!
  const topPos: [number, number, number] = [lookAtX, camHeight * 1.18, lookAtZ + 0.35];
  const isoPos: [number, number, number] = [
    lookAtX + 0.45,
    camHeight * 0.82,
    lookAtZ + camHeight * 0.78,
  ];
  const initialCamPos = cameraPreset === 'top_ortho' ? topPos : isoPos;

  const angleDeg = Math.round(foldProgress * 180);
  const canShowVerdict = revealVerdict || foldProgress >= 0.88;
  const canEditNow = interactiveEdit && foldProgress < 0.15;
  const touchActionStyle = allowOrbitTouch ? 'none' : 'pan-y';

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
      {/* Top-left live status & interactive hint badge */}
      <div
        style={{
          position: 'absolute',
          top: 8,
          left: 10,
          zIndex: 20,
          display: 'flex',
          flexWrap: 'wrap',
          gap: 5,
          pointerEvents: 'none',
        }}
      >
        <span
          style={{
            background: 'rgba(15, 23, 42, 0.78)',
            color: '#fff',
            fontSize: 11,
            fontWeight: 700,
            padding: '3px 8px',
            borderRadius: 999,
          }}
        >
          折叠角 {angleDeg}°
        </span>
        {interactiveEdit && (
          <span
            style={{
              background: 'rgba(255, 255, 255, 0.92)',
              color: canEditNow ? '#1d4ed8' : '#64748b',
              border: canEditNow ? '1px solid #bfdbfe' : '1px solid #cbd5e1',
              fontSize: 11,
              fontWeight: 700,
              padding: '3px 8px',
              borderRadius: 999,
            }}
          >
            {canEditNow
              ? params.shapeStyle === 'punched_hole'
                ? '👆 点方格打孔/取消'
                : '👆 点方格改涂色'
              : '💡 0°平铺可改格'}
          </span>
        )}
      </div>

      {/* 3D Tabletop Canvas (compact 236px height for 390x667 mobile first-screen ergonomics) */}
      <div style={{ width: '100%', height: 236, touchAction: touchActionStyle }}>
        <Canvas
          shadows
          style={{ touchAction: touchActionStyle }}
          camera={{ position: initialCamPos, fov: 40, near: 0.1, far: 60 }}
          dpr={[1, 2]}
        >
          <color attach="background" args={['#eef2f6']} />
          <ambientLight intensity={0.84} />
          <directionalLight
            position={[4, 8, 5]}
            intensity={0.95}
            castShadow
            shadow-mapSize-width={1024}
            shadow-mapSize-height={1024}
          />
          <directionalLight position={[-3, 5, -2]} intensity={0.3} />

          <CameraRig
            preset={cameraPreset}
            topPos={topPos}
            isoPos={isoPos}
            lookAt={[lookAtX, 0, lookAtZ]}
            minDistance={3.2}
            maxDistance={16}
            allowOrbitTouch={allowOrbitTouch}
          />

          <GridFoldScene
            params={params}
            solution={solution}
            foldProgress={foldProgress}
            canEditNow={canEditNow}
            canShowVerdict={canShowVerdict}
            envelopeCenterX={envelopeCenterX}
            envelopeSpanCols={spanCols}
            onToggleCell={onToggleCell}
            spotlight={spotlight}
          />
        </Canvas>
      </div>

      {/* Non-occluding In-Flow 2D Symmetry Strip (between 3D canvas and bottom slider) */}
      {show2DOverlay && (
        <Grid2DOverlayStrip
          params={params}
          solution={solution}
          canShowVerdict={canShowVerdict}
          minCol={minCol}
          maxCol={maxCol}
          minRow={minRow}
          maxRow={maxRow}
        />
      )}

      {/* Bottom Intuitive Fold Scrub Slider (hidden in 🎬 动画讲解 mode so transport bar hugs 3D stage) */}
      {!explainMode && (
        <div
          style={{
            padding: '7px 12px 9px',
            background: '#ffffff',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: 11,
            }}
          >
            <span style={{ fontWeight: 800, color: '#334155' }}>亲手折纸验证（沿红虚线轴）</span>
            <div style={{ display: 'flex', gap: 5 }}>
              {[
                { label: '0° 平铺', val: 0 },
                { label: '90° 立起', val: 0.5 },
                { label: '180° 折合', val: 1 },
              ].map((preset) => {
                const active = Math.abs(foldProgress - preset.val) < 0.04;
                return (
                  <button
                    key={preset.label}
                    onClick={() => onFoldProgressChange(preset.val)}
                    style={{
                      border: '1px solid #cbd5e1',
                      borderRadius: 6,
                      padding: '2px 7px',
                      fontSize: 10,
                      fontWeight: 700,
                      background: active ? '#2563eb' : '#f8fafc',
                      color: active ? '#ffffff' : '#475569',
                      cursor: 'pointer',
                    }}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={foldProgress}
            onChange={(e) => onFoldProgressChange(parseFloat(e.target.value))}
            style={{ width: '100%', height: 22, margin: 0 }}
          />
        </div>
      )}
    </div>
  );
};
