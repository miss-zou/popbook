import React, { useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Edges, Line } from '@react-three/drei';
import * as THREE from 'three';
import { CameraPreset, StageSpotlight } from '../core/schema';
import { formatNumber } from '../core/numberAlgebraSolvers';
import {
  CompassCardinal,
  CoordsSubMode,
  DataCoordsMode,
  DataCoordsParams,
  DataCoordsSample,
  DataCoordsSolution,
  DEFAULT_DATA_COORDS_PRESETS,
  MeanSubMode,
  PatternSequenceVariant,
  sampleDataCoords,
  solveDataCoords,
} from '../core/dataUniversalSolvers';
import { CameraRig } from './CameraRig';
import { FlashCreaseGlow, FlashDisc, FlashMesh, FlashSquare } from './Spotlight';
import { SpriteBadge } from './SpriteBadge';

export interface DataCoordsStageProps {
  params: DataCoordsParams;
  solution?: DataCoordsSolution;
  progress: number;
  onProgressChange: (next: number) => void;
  onChangeParams?: (next: DataCoordsParams) => void;
  cameraPreset: CameraPreset;
  show2DOverlay?: boolean;
  revealVerdict?: boolean;
  allowOrbitTouch: boolean;
  spotlight?: StageSpotlight | null;
  explainMode?: boolean;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/* ============================================================================
 * Sub-Scene 1: Mean Leveling ("移多补少" 3D Bars / Line Trend / Prob Bucket)
 * ============================================================================ */

const MeanLevelingScene: React.FC<{
  solution: DataCoordsSolution;
  sample: DataCoordsSample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const md = solution.meanDetail!;
  const spPhase = spotlight?.phase ?? 'holding';
  const spKey = spotlight?.pulseKey ?? 0;

  // Sub-branch: Probability Ball Bucket (摸球可能性)
  if (md.subMode === 'probability_bucket' && solution.probDetail) {
    const pd = solution.probDetail;
    const flatBalls: Array<{ color: string; label: string; idx: number }> = [];
    pd.items.forEach((item) => {
      for (let k = 0; k < item.count; k++) {
        flatBalls.push({ color: item.color, label: item.label, idx: flatBalls.length });
      }
    });

    const bucketX = -1.35;
    const chartStartX = 0.75;

    return (
      <group>
        {/* Translucent 3D Ball Bucket */}
        <group position={[bucketX, 0, 0]}>
          <mesh position={[0, 0.04, 0]} receiveShadow>
            <cylinderGeometry args={[0.98, 0.92, 0.08, 32]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.6} />
          </mesh>
          <mesh position={[0, 0.88, 0]}>
            <cylinderGeometry args={[0.98, 0.92, 1.65, 32, 1, true]} />
            <meshStandardMaterial
              color="#bae6fd"
              transparent
              opacity={0.34}
              roughness={0.18}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>

          {/* 3D Colored Balls inside Bucket */}
          {flatBalls.map((ball, i) => {
            const layer = Math.floor(i / 5);
            const slot = i % 5;
            const angle = (slot / 5) * Math.PI * 2 + layer * 0.65 + sample.bucketMixRatio * 2.4;
            const r = slot === 4 && layer % 2 === 1 ? 0.08 : 0.46;
            const bx = Math.cos(angle) * r;
            const bz = Math.sin(angle) * r;
            const bounce = Math.sin(sample.bucketMixRatio * Math.PI * 2 + i) * 0.08 * (1 - sample.progress * 0.5);
            const by = 0.24 + layer * 0.34 + Math.max(0, bounce);

            return (
              <mesh key={i} position={[bx, by, bz]} castShadow>
                <sphereGeometry args={[0.175, 20, 20]} />
                <meshStandardMaterial color={ball.color} roughness={0.28} metalness={0.05} />
              </mesh>
            );
          })}

          {spotlight?.event && (
            <FlashDisc
              key={`bucket_flash_${spKey}`}
              position={[0, 0.09, 0]}
              radius={1.08}
              tone={spotlight.tone ?? 'ok'}
              phase={spPhase}
            />
          )}

          <SpriteBadge
            text={`摸球桶：共 ${pd.totalBalls} 个`}
            position={[0, 1.95, 0]}
            bgColor="#0f172a"
            textColor="#ffffff"
            borderColor="#94a3b8"
            worldHeight={0.26}
          />
        </group>

        {/* Likelihood Comparison 3D Columns */}
        {pd.items.map((it, idx) => {
          const x = chartStartX + idx * 1.18;
          const maxC = Math.max(1, md.maxVal);
          const barH = Math.max(0.22, (it.count / maxC) * 1.65);
          const isMost = !pd.isEqualLikelihood && it.label === pd.mostLikelyLabel;

          return (
            <group key={it.label} position={[x, 0, 0]}>
              <mesh position={[0, barH / 2 + 0.04, 0]} castShadow>
                <boxGeometry args={[0.64, barH, 0.64]} />
                <meshStandardMaterial color={it.color} roughness={0.35} />
                <Edges color="#1e293b" threshold={15} />
              </mesh>
              {isMost && sample.leveledFlash && (
                <FlashSquare
                  key={`prob_ok_${idx}_${spKey}`}
                  position={[0, 0.05, 0]}
                  size={0.86}
                  tone="ok"
                  phase={spPhase}
                />
              )}
              <SpriteBadge
                text={`${it.count}个 (${it.fraction.text})`}
                position={[0, barH + 0.28, 0]}
                bgColor={isMost ? '#059669' : '#ffffff'}
                textColor={isMost ? '#ffffff' : '#0f172a'}
                borderColor={it.color}
                worldHeight={0.24}
              />
              <SpriteBadge
                text={it.label}
                position={[0, 0.14, 0.6]}
                bgColor="#1e293b"
                textColor="#ffffff"
                worldHeight={0.22}
              />
            </group>
          );
        })}

        {sample.leveledFlash && (
          <SpriteBadge
            text={
              pd.isEqualLikelihood
                ? `数量比 ${pd.ratioText} · 可能性相等`
                : `数量比 ${pd.ratioText} · ${pd.mostLikelyLabel}可能性最大`
            }
            position={[1.3, 2.22, -0.3]}
            bgColor="#047857"
            textColor="#ffffff"
            borderColor="#a7f3d0"
            worldHeight={0.28}
          />
        )}
      </group>
    );
  }

  // Standard 3D Mean Leveling Stacked Bricks & Optional Line Trend
  const n = md.count;
  const maxDisplayVal = Math.max(md.maxVal, Math.ceil(md.meanValue), 4);
  const unitH = clamp(2.05 / maxDisplayVal, 0.11, 0.24);
  const colSpacing = n <= 4 ? 1.18 : 0.96;
  const colX = (idx: number) => (idx - (n - 1) / 2) * colSpacing;
  const brickW = 0.62;
  const brickD = 0.56;

  // Base static height of each column (everything not detached as a flying transfer block)
  const staticHeights = md.values.map((v) => Math.min(v, md.meanValue));

  // Trend line 3D points connecting original bar tops
  const trendPoints = useMemo(() => {
    const pts: Array<[number, number, number]> = md.values.map((v, idx) => [
      colX(idx),
      0.06 + v * unitH + 0.06,
      0.34,
    ]);
    return pts;
  }, [md.values, n, colSpacing, unitH]);

  const meanWorldY = 0.06 + md.meanValue * unitH;
  const spanLeft = colX(0) - 0.72;
  const spanRight = colX(n - 1) + 0.72;
  const curRightLine = lerp(spanLeft, spanRight, sample.targetLineRatio);

  return (
    <group>
      {/* Platform Base */}
      <mesh position={[0, 0.025, 0]} receiveShadow>
        <boxGeometry args={[Math.max(4.6, n * colSpacing + 1.2), 0.05, 2.1]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.78} />
        <Edges color="#94a3b8" threshold={15} />
      </mesh>

      {/* Static Column Bricks (up to min(value, meanValue)) & Deficit Ghost Wireframes */}
      {md.values.map((origVal, idx) => {
        const x = colX(idx);
        const baseVal = staticHeights[idx];
        const wholeBricks = Math.floor(baseVal + 1e-6);
        const fracPart = baseVal - wholeBricks;

        const cellSpot = spotlight?.cells?.find((c) => c.col === idx);
        const colHighlighted = Boolean(cellSpot || (sample.leveledFlash && spotlight?.event));
        const colTone = cellSpot?.tone ?? (sample.leveledFlash ? 'ok' : spotlight?.tone ?? 'focus');

        // Current effective height for dynamic top badge
        const settledRatio = sample.flyTransferRatio;
        const curEffectiveVal = lerp(origVal, md.meanValue, settledRatio);

        // Deficit gap wireframe before flying blocks arrive
        const deficitGap = Math.max(0, md.meanValue - origVal);

        return (
          <group key={`col_${idx}`}>
            {colHighlighted && (
              <FlashSquare
                key={`col_spot_${idx}_${spKey}`}
                position={[x, 0.058, 0]}
                size={0.82}
                tone={colTone}
                phase={spPhase}
              />
            )}

            {/* Integer unit bricks so children can count every block */}
            {Array.from({ length: wholeBricks }).map((_, bIdx) => {
              const bh = unitH * 0.9;
              const by = 0.06 + (bIdx + 0.5) * unitH;
              return (
                <mesh key={`b_${bIdx}`} position={[x, by, 0]} castShadow>
                  <boxGeometry args={[brickW, bh, brickD]} />
                  <meshStandardMaterial
                    color={sample.leveledFlash ? '#10b981' : '#3b82f6'}
                    roughness={0.34}
                  />
                  <Edges color={sample.leveledFlash ? '#065f46' : '#1d4ed8'} threshold={15} />
                </mesh>
              );
            })}

            {/* Fractional remainder cap if non-integer mean */}
            {fracPart > 0.02 && (
              <mesh
                position={[x, 0.06 + (wholeBricks + fracPart / 2) * unitH, 0]}
                castShadow
              >
                <boxGeometry args={[brickW, fracPart * unitH * 0.92, brickD]} />
                <meshStandardMaterial
                  color={sample.leveledFlash ? '#10b981' : '#3b82f6'}
                  roughness={0.34}
                />
                <Edges color="#1d4ed8" threshold={15} />
              </mesh>
            )}

            {/* Dashed ghost slot showing deficit gap waiting to be filled */}
            {deficitGap > 0.02 && sample.targetLineRatio > 0.4 && sample.flyTransferRatio < 0.96 && (
              <mesh
                position={[x, 0.06 + (origVal + deficitGap / 2) * unitH, 0]}
              >
                <boxGeometry args={[brickW * 0.98, deficitGap * unitH * 0.92, brickD * 0.98]} />
                <meshStandardMaterial
                  color="#fde68a"
                  transparent
                  opacity={0.28 * (1 - sample.flyTransferRatio)}
                  depthWrite={false}
                />
                <Edges color="#d97706" threshold={15} />
              </mesh>
            )}

            {/* Column Top Value Badge */}
            <SpriteBadge
              text={`${formatNumber(settledRatio > 0.96 ? md.meanValue : settledRatio < 0.04 ? origVal : curEffectiveVal, 1)}${md.unitLabel}`}
              position={[
                x,
                0.06 + Math.max(origVal, md.meanValue) * unitH + 0.28,
                0,
              ]}
              bgColor={sample.leveledFlash ? '#059669' : '#ffffff'}
              textColor={sample.leveledFlash ? '#ffffff' : '#0f172a'}
              borderColor={sample.leveledFlash ? '#a7f3d0' : '#94a3b8'}
              worldHeight={0.23}
            />

            {/* X-axis Category Label */}
            <SpriteBadge
              text={md.labels[idx]}
              position={[x, 0.12, 0.72]}
              bgColor="#1e293b"
              textColor="#ffffff"
              worldHeight={0.21}
            />
          </group>
        );
      })}

      {/* Flying Surplus Orange Bricks ("移多补少" parabolic flight!) */}
      {md.transfers.map((tr, tIdx) => {
        const startX = colX(tr.fromColIndex);
        const endX = colX(tr.toColIndex);
        const startY = 0.06 + (tr.fromYStart + tr.amount / 2) * unitH;
        const endY = 0.06 + (tr.toYStart + tr.amount / 2) * unitH;

        const liftOffset = sample.detachSurplusRatio * (1 - sample.flyTransferRatio) * 0.14;
        const f = sample.flyTransferRatio;
        const curX = lerp(startX, endX, f);
        const arcH = Math.sin(f * Math.PI) * (0.68 + (tIdx % 2) * 0.18);
        const curY = lerp(startY, endY, f) + liftOffset + arcH;
        const curZ = Math.sin(f * Math.PI) * 0.18;

        const arrived = f >= 0.97;

        return (
          <group key={tr.id} position={[curX, curY, curZ]}>
            <mesh castShadow>
              <boxGeometry args={[brickW, tr.amount * unitH * 0.9, brickD]} />
              <meshStandardMaterial
                color={arrived && sample.leveledFlash ? '#34d399' : '#f97316'}
                roughness={0.28}
              />
              <Edges color={arrived ? '#047857' : '#9a3412'} threshold={15} />
            </mesh>
            {f > 0.08 && f < 0.92 && tIdx === 0 && (
              <SpriteBadge
                text="移多补少"
                position={[0, 0.28, 0]}
                bgColor="#fffbeb"
                textColor="#b45309"
                borderColor="#f59e0b"
                worldHeight={0.21}
              />
            )}
          </group>
        );
      })}

      {/* Red Target Average Line & Translucent Plane */}
      {sample.targetLineRatio > 0.02 && (
        <group>
          <Line
            points={[
              [spanLeft, meanWorldY, 0.32],
              [curRightLine, meanWorldY, 0.32],
            ]}
            color="#ef4444"
            lineWidth={3.6}
          />
          <mesh
            position={[(spanLeft + curRightLine) / 2, meanWorldY, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <planeGeometry args={[Math.max(0.05, curRightLine - spanLeft), 0.78]} />
            <meshBasicMaterial
              color="#ef4444"
              transparent
              opacity={0.14}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
          {spotlight?.crease && (
            <FlashCreaseGlow
              key={`mean_line_${spKey}`}
              points={[
                [spanLeft, meanWorldY, 0.32],
                [curRightLine, meanWorldY, 0.32],
              ]}
              tone="bad"
              phase={spPhase}
            />
          )}
          {sample.targetLineRatio > 0.65 && (
            <SpriteBadge
              text={`平均线: ${formatNumber(md.meanValue)}${md.unitLabel}`}
              position={[spanRight + 0.12, meanWorldY + 0.16, 0.32]}
              bgColor="#dc2626"
              textColor="#ffffff"
              borderColor="#fecaca"
              worldHeight={0.24}
            />
          )}
        </group>
      )}

      {/* Optional 3D Line Chart Trend Polyline (折线统计对比) */}
      {md.showTrendLine && trendPoints.length >= 2 && (
        <group>
          <Line points={trendPoints} color="#7c3aed" lineWidth={3.2} />
          {trendPoints.map((pt, idx) => (
            <mesh key={`tp_${idx}`} position={pt}>
              <sphereGeometry args={[0.075, 16, 16]} />
              <meshStandardMaterial color="#7c3aed" emissive="#5b21b6" emissiveIntensity={0.25} />
            </mesh>
          ))}
        </group>
      )}
    </group>
  );
};

/* ============================================================================
 * Sub-Scene 2: Coords & Compass Direction Sandtable (数对 & 方向距离罗盘)
 * ============================================================================ */

const CoordsDirectionScene: React.FC<{
  solution: DataCoordsSolution;
  sample: DataCoordsSample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const cd = solution.coordsDetail!;
  const spPhase = spotlight?.phase ?? 'holding';
  const spKey = spotlight?.pulseKey ?? 0;

  if (cd.subMode === 'grid_pair_path') {
    const step = clamp(3.3 / Math.max(cd.gridCols, cd.gridRows), 0.46, 0.64);
    const toWorldX = (col: number) => (col - (cd.gridCols + 1) / 2) * step;
    // Row 1 at front (+Z), higher rows toward North (-Z)
    const toWorldZ = (row: number) => ((cd.gridRows + 1) / 2 - row) * step;

    const boardW = (cd.gridCols - 1) * step + 0.9;
    const boardD = (cd.gridRows - 1) * step + 0.9;

    const xStart = toWorldX(cd.startCol);
    const zStart = toWorldZ(cd.startRow);
    const xCorner = toWorldX(cd.targetCol);
    const zEnd = toWorldZ(cd.targetRow);

    const curColX = lerp(xStart, xCorner, sample.colWalkRatio);
    const curRowZ = lerp(zStart, zEnd, sample.rowWalkRatio);
    const walkerX = sample.colWalkRatio < 0.99 ? curColX : xCorner;
    const walkerZ = sample.colWalkRatio < 0.99 ? zStart : curRowZ;

    return (
      <group>
        {/* Sandtable Base */}
        <mesh position={[0, 0.02, 0]} receiveShadow>
          <boxGeometry args={[boardW + 0.6, 0.04, boardD + 0.6]} />
          <meshStandardMaterial color="#f8fafc" roughness={0.82} />
          <Edges color="#94a3b8" threshold={15} />
        </mesh>

        {/* Column Lines (Vertical on map) + Front Column Index Badges */}
        {Array.from({ length: cd.gridCols }, (_, i) => i + 1).map((col) => {
          const x = toWorldX(col);
          const isTargetCol = col === cd.targetCol && sample.colWalkRatio > 0.85;
          return (
            <group key={`col_${col}`}>
              <Line
                points={[
                  [x, 0.045, toWorldZ(1)],
                  [x, 0.045, toWorldZ(cd.gridRows)],
                ]}
                color={isTargetCol ? '#2563eb' : '#cbd5e1'}
                lineWidth={isTargetCol ? 2.8 : 1.4}
              />
              <SpriteBadge
                text={`第${col}列`}
                position={[x, 0.09, toWorldZ(1) + 0.36]}
                bgColor={isTargetCol ? '#2563eb' : '#e2e8f0'}
                textColor={isTargetCol ? '#ffffff' : '#334155'}
                worldHeight={0.18}
              />
            </group>
          );
        })}

        {/* Row Lines (Horizontal on map) + Left Row Index Badges */}
        {Array.from({ length: cd.gridRows }, (_, i) => i + 1).map((row) => {
          const z = toWorldZ(row);
          const isTargetRow = row === cd.targetRow && sample.rowWalkRatio > 0.85;
          return (
            <group key={`row_${row}`}>
              <Line
                points={[
                  [toWorldX(1), 0.045, z],
                  [toWorldX(cd.gridCols), 0.045, z],
                ]}
                color={isTargetRow ? '#059669' : '#cbd5e1'}
                lineWidth={isTargetRow ? 2.8 : 1.4}
              />
              <SpriteBadge
                text={`第${row}行`}
                position={[toWorldX(1) - 0.44, 0.09, z]}
                bgColor={isTargetRow ? '#059669' : '#e2e8f0'}
                textColor={isTargetRow ? '#ffffff' : '#334155'}
                worldHeight={0.18}
              />
            </group>
          );
        })}

        {/* Waypoint Landmarks */}
        {cd.waypoints.map((wp, idx) => {
          if (wp.col < 1 || wp.col > cd.gridCols || wp.row < 1 || wp.row > cd.gridRows) {
            return null;
          }
          const wx = toWorldX(wp.col);
          const wz = toWorldZ(wp.row);
          const isDest = wp.col === cd.targetCol && wp.row === cd.targetRow;
          const showPair = !isDest || sample.targetBeaconFlash;

          return (
            <group key={`wp_${idx}`} position={[wx, 0.05, wz]}>
              <mesh position={[0, 0.16, 0]} castShadow>
                <cylinderGeometry args={[0.13, 0.16, 0.32, 16]} />
                <meshStandardMaterial color={wp.color ?? '#ea580c'} roughness={0.35} />
              </mesh>
              <SpriteBadge
                text={showPair ? `${wp.name}(${wp.col},${wp.row})` : `${wp.name}(?,?)`}
                position={[0, 0.48, 0]}
                bgColor={isDest && sample.targetBeaconFlash ? '#059669' : '#ffffff'}
                textColor={isDest && sample.targetBeaconFlash ? '#ffffff' : '#0f172a'}
                borderColor={wp.color ?? '#ea580c'}
                worldHeight={0.22}
              />
            </group>
          );
        })}

        {/* Animated L-Shaped Path: Step 1 Column ("先列") */}
        {sample.colWalkRatio > 0.02 && Math.abs(curColX - xStart) > 0.01 && (
          <Line
            points={[
              [xStart, 0.065, zStart],
              [curColX, 0.065, zStart],
            ]}
            color="#2563eb"
            lineWidth={4.5}
          />
        )}

        {/* Animated L-Shaped Path: Step 2 Row ("后行") */}
        {sample.rowWalkRatio > 0.02 && Math.abs(curRowZ - zStart) > 0.01 && (
          <Line
            points={[
              [xCorner, 0.068, zStart],
              [xCorner, 0.068, curRowZ],
            ]}
            color="#10b981"
            lineWidth={4.5}
          />
        )}

        {/* Moving Explorer Puck & Spotlight Ring */}
        <mesh position={[walkerX, 0.14, walkerZ]} castShadow>
          <sphereGeometry args={[0.11, 20, 20]} />
          <meshStandardMaterial color="#f59e0b" roughness={0.25} />
        </mesh>
        {(spotlight?.event || sample.targetBeaconFlash) && (
          <FlashDisc
            key={`coord_disc_${spKey}`}
            position={[walkerX, 0.06, walkerZ]}
            radius={0.34}
            tone={spotlight?.tone ?? 'ok'}
            phase={spPhase}
          />
        )}
      </group>
    );
  }

  // Sub-branch B: 3D Compass Protractor & Distance Ray (方向与距离: 东偏北30° 200米)
  const worldPerUnit = clamp(1.9 / Math.max(1, cd.unitSegments), 0.48, 0.92);
  const fullRayWorldLen = cd.unitSegments * worldPerUnit;
  const curRayWorldLen = fullRayWorldLen * sample.rayExtendRatio;

  const sectorShape = useMemo(() => {
    const shape = new THREE.Shape();
    const r = 1.05;
    const startRad = (cd.baseAngleDeg * Math.PI) / 180;
    const sweepRad = ((cd.signedSweepDeg * sample.compassSweepRatio) * Math.PI) / 180;
    shape.moveTo(0, 0);
    const steps = 24;
    for (let i = 0; i <= steps; i++) {
      const a = startRad + (sweepRad * i) / steps;
      // Note: plane rotated -PI/2 around X maps shape (x, y) -> world (x, 0, -y)!
      shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    shape.closePath();
    return shape;
  }, [cd.baseAngleDeg, cd.signedSweepDeg, sample.compassSweepRatio]);

  const destX = cd.dirX * fullRayWorldLen;
  const destZ = cd.dirZ * fullRayWorldLen;
  const tipX = cd.dirX * curRayWorldLen;
  const tipZ = cd.dirZ * curRayWorldLen;

  const wholeUnits = Math.min(8, Math.floor(cd.unitSegments));

  return (
    <group>
      {/* Circular Compass Rose Disc */}
      <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[2.25, 48]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.8} />
      </mesh>

      {/* Concentric Scale Rings */}
      {[1, 2, 3].map((ringIdx) => {
        const rr = ringIdx * worldPerUnit;
        if (rr > 2.22) return null;
        return (
          <mesh
            key={`ring_${ringIdx}`}
            position={[0, 0.028, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <ringGeometry args={[rr - 0.015, rr + 0.015, 48]} />
            <meshBasicMaterial color="#cbd5e1" side={THREE.DoubleSide} />
          </mesh>
        );
      })}

      {/* N-S and W-E Cardinal Crosshair Lines */}
      <Line
        points={[
          [-2.15, 0.035, 0],
          [2.15, 0.035, 0],
        ]}
        color="#64748b"
        lineWidth={2}
      />
      <Line
        points={[
          [0, 0.035, -2.15],
          [0, 0.035, 2.15],
        ]}
        color="#64748b"
        lineWidth={2}
      />

      {/* Cardinal Direction Badges ("上北下南、左西右东") */}
      <SpriteBadge
        text="北 (N)"
        position={[0, 0.14, -2.25]}
        bgColor="#dc2626"
        textColor="#ffffff"
        worldHeight={0.23}
      />
      <SpriteBadge
        text="南 (S)"
        position={[0, 0.14, 2.25]}
        bgColor="#334155"
        textColor="#ffffff"
        worldHeight={0.22}
      />
      <SpriteBadge
        text="东 (E)"
        position={[2.28, 0.14, 0]}
        bgColor="#2563eb"
        textColor="#ffffff"
        worldHeight={0.23}
      />
      <SpriteBadge
        text="西 (W)"
        position={[-2.28, 0.14, 0]}
        bgColor="#334155"
        textColor="#ffffff"
        worldHeight={0.22}
      />

      {/* Swept Protractor Angle Sector */}
      {sample.compassSweepRatio > 0.02 && (
        <mesh position={[0, 0.04, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <shapeGeometry args={[sectorShape]} />
          <meshBasicMaterial
            color="#fbbf24"
            transparent
            opacity={0.46}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      )}

      {sample.compassSweepRatio > 0.4 && (
        <SpriteBadge
          text={cd.bearingText}
          position={[
            Math.cos(((cd.baseAngleDeg + cd.signedSweepDeg * 0.5) * Math.PI) / 180) * 0.82,
            0.22,
            -Math.sin(((cd.baseAngleDeg + cd.signedSweepDeg * 0.5) * Math.PI) / 180) * 0.82,
          ]}
          bgColor="#fef3c7"
          textColor="#92400e"
          borderColor="#f59e0b"
          worldHeight={0.22}
        />
      )}

      {/* Origin Tower */}
      <mesh position={[0, 0.18, 0]} castShadow>
        <cylinderGeometry args={[0.1, 0.14, 0.34, 16]} />
        <meshStandardMaterial color="#1d4ed8" roughness={0.3} />
      </mesh>
      <SpriteBadge
        text={cd.originLabel}
        position={[0, 0.52, 0.22]}
        bgColor="#1e293b"
        textColor="#ffffff"
        worldHeight={0.22}
      />

      {/* Extending Distance Ray & Scale Segment Ticks */}
      {sample.rayExtendRatio > 0.02 && curRayWorldLen > 0.03 && (
        <group>
          <Line
            points={[
              [0, 0.065, 0],
              [tipX, 0.065, tipZ],
            ]}
            color="#059669"
            lineWidth={4.5}
          />
          {Array.from({ length: wholeUnits }, (_, i) => i + 1).map((u) => {
            if (u * worldPerUnit > curRayWorldLen + 0.02) return null;
            const tx = cd.dirX * u * worldPerUnit;
            const tz = cd.dirZ * u * worldPerUnit;
            return (
              <mesh key={`tick_${u}`} position={[tx, 0.08, tz]}>
                <sphereGeometry args={[0.055, 12, 12]} />
                <meshStandardMaterial color="#059669" />
              </mesh>
            );
          })}
        </group>
      )}

      {/* Destination Beacon */}
      <group position={[destX, 0.04, destZ]}>
        <mesh position={[0, 0.18, 0]} castShadow>
          <coneGeometry args={[0.16, 0.38, 18]} />
          <meshStandardMaterial
            color={sample.targetBeaconFlash ? '#10b981' : '#ea580c'}
            roughness={0.32}
          />
        </mesh>
        {sample.targetBeaconFlash && (
          <FlashDisc
            key={`dest_flash_${spKey}`}
            position={[0, 0.03, 0]}
            radius={0.38}
            tone={spotlight?.tone ?? 'ok'}
            phase={spPhase}
          />
        )}
        <SpriteBadge
          text={
            sample.targetBeaconFlash
              ? `${cd.destinationLabel} (${formatNumber(cd.bearingDistanceM)}m)`
              : cd.destinationLabel
          }
          position={[0, 0.56, 0]}
          bgColor={sample.targetBeaconFlash ? '#059669' : '#ffffff'}
          textColor={sample.targetBeaconFlash ? '#ffffff' : '#0f172a'}
          borderColor="#10b981"
          worldHeight={0.23}
        />
      </group>
    </group>
  );
};

/* ============================================================================
 * Sub-Scene 3: Pattern Sequence 3D Matchsticks & Dot Arrays (图形与点阵规律)
 * ============================================================================ */

const PatternSequenceScene: React.FC<{
  solution: DataCoordsSolution;
  sample: DataCoordsSample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const pd = solution.patternDetail!;
  const spPhase = spotlight?.phase ?? 'holding';
  const spKey = spotlight?.pulseKey ?? 0;

  const gCount = pd.shownGroups;
  const spacing = gCount <= 3 ? 2.15 : 1.72;
  const groupCenterX = (idx0: number) => (idx0 - (gCount - 1) / 2) * spacing;

  return (
    <group>
      {pd.groups.map((grp, idx) => {
        const gx = groupCenterX(idx);
        const visible = grp.groupIndex <= sample.revealedGroupCount;
        const isActiveNew = grp.groupIndex === sample.activeDeltaFlashGroup;
        const faceHighlighted = Boolean(
          spotlight?.faceIds?.includes(grp.groupIndex) || (isActiveNew && spotlight?.event)
        );

        return (
          <group key={grp.groupIndex} position={[gx, 0, 0.08]}>
            {/* Pedestal Card */}
            <mesh position={[0, 0.025, 0]} receiveShadow>
              <boxGeometry args={[1.52, 0.05, 1.56]} />
              <meshStandardMaterial
                color={visible ? '#ffffff' : '#f1f5f9'}
                roughness={0.75}
              />
              <Edges color={isActiveNew ? '#10b981' : '#cbd5e1'} threshold={15} />
            </mesh>

            {faceHighlighted && visible && (
              <FlashSquare
                key={`pat_sq_${grp.groupIndex}_${spKey}`}
                position={[0, 0.056, 0]}
                size={1.5}
                tone={spotlight?.tone ?? 'ok'}
                phase={spPhase}
              />
            )}

            {/* 3D Matchsticks or Spheres */}
            {visible &&
              grp.elements.map((el) => {
                const isNew = el.isNewlyAdded;
                if (el.kind === 'stick') {
                  return (
                    <mesh
                      key={el.id}
                      position={[el.x, 0.11, el.z]}
                      rotation={[0, el.rotY, 0]}
                      castShadow
                    >
                      <boxGeometry args={[0.065, 0.065, el.length * 0.92]} />
                      <meshStandardMaterial
                        color={isNew ? '#10b981' : '#3b82f6'}
                        roughness={0.32}
                      />
                      <Edges color={isNew ? '#065f46' : '#1e3a8a'} threshold={15} />
                    </mesh>
                  );
                }

                return (
                  <mesh key={el.id} position={[el.x, 0.14, el.z]} castShadow>
                    <sphereGeometry args={[0.105, 18, 18]} />
                    <meshStandardMaterial
                      color={isNew ? '#10b981' : '#3b82f6'}
                      roughness={0.28}
                    />
                  </mesh>
                );
              })}

            {/* Group Header & Newly Added Badge */}
            <SpriteBadge
              text={visible ? `图${grp.groupIndex}: ${grp.count}${pd.unitNoun}` : `图${grp.groupIndex}: ?`}
              position={[0, 0.14, 0.96]}
              bgColor={visible ? '#1e293b' : '#94a3b8'}
              textColor="#ffffff"
              worldHeight={0.21}
            />

            {visible && grp.groupIndex >= 2 && (
              <SpriteBadge
                text={`新增 +${grp.addedDelta}${pd.unitNoun}`}
                position={[0, 0.56, -0.58]}
                bgColor="#ecfdf5"
                textColor="#047857"
                borderColor="#10b981"
                worldHeight={0.2}
              />
            )}
          </group>
        );
      })}

      {/* General Formula Banner */}
      {sample.formulaBannerReveal && (
        <SpriteBadge
          text={`规律: 第n图=${pd.generalFormulaText} ⇒ 第${pd.queryN}图=${pd.queryResult}${pd.unitNoun}`}
          position={[0, 1.05, -0.85]}
          bgColor="#047857"
          textColor="#ffffff"
          borderColor="#a7f3d0"
          worldHeight={0.28}
        />
      )}
    </group>
  );
};

/* ============================================================================
 * Main Exported Stage Component: DataCoordsStage
 * ============================================================================ */

export const DataCoordsStage: React.FC<DataCoordsStageProps> = ({
  params,
  solution,
  progress,
  onProgressChange,
  onChangeParams,
  cameraPreset,
  show2DOverlay = true,
  revealVerdict = false,
  allowOrbitTouch,
  spotlight,
  explainMode = false,
}) => {
  const [internalParams, setInternalParams] = useState<DataCoordsParams>(params);

  useEffect(() => {
    setInternalParams(params);
  }, [params]);

  const activeParams = onChangeParams ? params : internalParams;
  const activeSolution = useMemo(
    () => solution ?? solveDataCoords(activeParams),
    [solution, activeParams]
  );

  const sample = useMemo(
    () => sampleDataCoords(activeParams, activeSolution, progress),
    [activeParams, activeSolution, progress]
  );

  const updateParams = (next: DataCoordsParams, resetProgress?: number) => {
    if (onChangeParams) {
      onChangeParams(next);
    } else {
      setInternalParams(next);
    }
    if (typeof resetProgress === 'number') {
      onProgressChange(resetProgress);
    }
  };

  const topPos: [number, number, number] = [0, 6.8, 0.32];
  const isoPos: [number, number, number] = [0.4, 4.4, 5.2];
  const sidePos: [number, number, number] = [0, 1.9, 6.2];
  const initialCamPos =
    cameraPreset === 'top_ortho' ? topPos : cameraPreset === 'side_low' ? sidePos : isoPos;

  const touchActionStyle = allowOrbitTouch ? 'none' : 'pan-y';
  const showFinalBadge = explainMode
    ? progress >= 0.9
    : Boolean(revealVerdict) || progress >= 0.9;
  const visibleEqCount =
    spotlight?.revealEquationLines ??
    (progress >= 0.85
      ? activeSolution.equationLines.length
      : Math.max(1, Math.ceil((progress + 0.15) * activeSolution.equationLines.length)));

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
      {/* Top Floating Status Capsules */}
      <div
        style={{
          position: 'absolute',
          top: 8,
          left: 10,
          right: 10,
          zIndex: 15,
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
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            maxWidth: '56%',
          }}
        >
          📊 {sample.phaseLabel}
        </span>
        <span
          style={{
            background: 'rgba(240, 253, 244, 0.96)',
            border: '1.5px solid #10b981',
            color: '#047857',
            fontSize: 11,
            fontWeight: 800,
            padding: '3px 9px',
            borderRadius: 999,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            maxWidth: '44%',
          }}
        >
          {showFinalBadge
            ? activeSolution.summaryText
            : activeSolution.mode === 'mean_leveling'
              ? activeSolution.meanDetail?.subMode === 'probability_bucket'
                ? `共 ${activeSolution.probDetail?.totalBalls ?? 0} 个球 · 比较数量`
                : `共 ${activeSolution.meanDetail?.count ?? 0} 组数据 · 移多补少`
              : activeSolution.mode === 'coords_direction'
                ? activeSolution.coordsDetail?.subMode === 'grid_pair_path'
                  ? `先列后行 · 起点(${activeSolution.coordsDetail.startCol},${activeSolution.coordsDetail.startRow})`
                  : `观测点：${activeSolution.coordsDetail?.originLabel ?? '中心'}`
                : `前 ${activeSolution.patternDetail?.shownGroups ?? 3} 组规律 · 求第 ${activeSolution.patternDetail?.queryN ?? 10} 组`}
        </span>
      </div>

      {/* 3D WebGL Canvas */}
      <div style={{ width: '100%', height: 236, touchAction: touchActionStyle }}>
        <Canvas
          shadows
          style={{ touchAction: touchActionStyle }}
          camera={{ position: initialCamPos, fov: 40, near: 0.1, far: 60 }}
          dpr={[1, 2]}
        >
          <color attach="background" args={['#eef2f6']} />
          <ambientLight intensity={0.88} />
          <directionalLight position={[5, 9, 6]} intensity={0.95} castShadow />
          <directionalLight position={[-4, 5, -3]} intensity={0.35} />

          <CameraRig
            preset={cameraPreset}
            topPos={topPos}
            isoPos={isoPos}
            sidePos={sidePos}
            lookAt={[0, 0.35, 0]}
            minDistance={3.0}
            maxDistance={15}
            allowOrbitTouch={allowOrbitTouch}
          />

          <mesh position={[0, -0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[14, 10]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.92} side={THREE.DoubleSide} />
          </mesh>

          {activeSolution.mode === 'mean_leveling' && (
            <MeanLevelingScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}

          {activeSolution.mode === 'coords_direction' && (
            <CoordsDirectionScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}

          {activeSolution.mode === 'pattern_sequence' && (
            <PatternSequenceScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}
        </Canvas>
      </div>

      {/* 2D Synced Formula & Summary Overlay */}
      {show2DOverlay && (
        <div
          style={{
            padding: '8px 12px',
            background: '#f8fafc',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            gap: 10,
            alignItems: 'stretch',
            flexWrap: 'wrap',
          }}
        >
          <div
            style={{
              background: '#ffffff',
              border: '1.5px solid #cbd5e1',
              borderRadius: 8,
              padding: '6px 10px',
              minWidth: 118,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'center',
              fontSize: 11,
              fontWeight: 800,
              color: '#1e293b',
            }}
          >
            <span style={{ color: '#64748b', fontSize: 10 }}>
              {activeSolution.mode === 'mean_leveling'
                ? activeSolution.meanDetail?.subMode === 'probability_bucket'
                  ? '🎲 摸球可能性'
                  : '⚖️ 移多补少模型'
                : activeSolution.mode === 'coords_direction'
                  ? '🧭 坐标与方位'
                  : '✨ 递推通项规律'}
            </span>
            <span style={{ fontSize: 13, color: '#1d4ed8', marginTop: 2, textAlign: 'center' }}>
              {showFinalBadge
                ? activeSolution.mode === 'mean_leveling' && activeSolution.meanDetail
                  ? activeSolution.meanDetail.subMode === 'probability_bucket'
                    ? `比 ${activeSolution.probDetail?.ratioText ?? ''}`
                    : `平均数 = ${formatNumber(activeSolution.meanDetail.meanValue)}`
                  : activeSolution.mode === 'coords_direction' && activeSolution.coordsDetail
                    ? activeSolution.coordsDetail.subMode === 'grid_pair_path'
                      ? `(${activeSolution.coordsDetail.targetCol}, ${activeSolution.coordsDetail.targetRow})`
                      : activeSolution.coordsDetail.bearingText
                    : activeSolution.patternDetail?.generalFormulaText ?? ''
                : activeSolution.mode === 'mean_leveling'
                  ? activeSolution.meanDetail?.subMode === 'probability_bucket'
                    ? '观察各色球数'
                    : '移多补少找齐平'
                  : activeSolution.mode === 'coords_direction'
                    ? '先定方向/列行'
                    : '观察相邻增量'}
            </span>
          </div>

          <div
            style={{
              flex: 1,
              minWidth: 180,
              display: 'flex',
              flexDirection: 'column',
              gap: 3,
              justifyContent: 'center',
            }}
          >
            {activeSolution.equationLines.slice(0, visibleEqCount).map((line, idx) => {
              const isFlashed = Boolean(spotlight?.equationLines?.includes(idx));
              return (
                <div
                  key={idx}
                  style={{
                    fontSize: 11,
                    fontWeight: isFlashed ? 800 : 700,
                    padding: '2px 7px',
                    borderRadius: 5,
                    background: isFlashed ? '#fef3c7' : '#ffffff',
                    border: isFlashed ? '1.5px solid #f59e0b' : '1px solid #e2e8f0',
                    color: isFlashed ? '#92400e' : '#334155',
                  }}
                >
                  {line}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Interactive Explore Controls (Hidden during 🎬 动画讲解 mode) */}
      {!explainMode && (
        <div
          style={{
            padding: '8px 12px 10px',
            background: '#ffffff',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            flexDirection: 'column',
            gap: 7,
          }}
        >
          {/* Top Mode Tabs */}
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: '#475569' }}>模块切换：</span>
            {(
              [
                {
                  key: 'mean_hoops',
                  mode: 'mean_leveling' as DataCoordsMode,
                  sub: 'leveling_bars',
                  label: '移多补少平均数',
                },
                {
                  key: 'prob_balls_bucket',
                  mode: 'mean_leveling' as DataCoordsMode,
                  sub: 'probability_bucket',
                  label: '摸球可能性',
                },
                {
                  key: 'coords_grid_pair',
                  mode: 'coords_direction' as DataCoordsMode,
                  sub: 'grid_pair_path',
                  label: '数对(列,行)',
                },
                {
                  key: 'coords_compass_30',
                  mode: 'coords_direction' as DataCoordsMode,
                  sub: 'compass_bearing',
                  label: '方向与距离罗盘',
                },
                {
                  key: 'pattern_triangle_sticks',
                  mode: 'pattern_sequence' as DataCoordsMode,
                  sub: 'triangle_sticks',
                  label: '搭小棒/点阵规律',
                },
              ] as const
            ).map((tab) => {
              const isSelected =
                activeParams.mode === tab.mode &&
                (tab.mode === 'mean_leveling'
                  ? (activeParams.meanSubMode ?? 'leveling_bars') === tab.sub ||
                    (tab.sub === 'leveling_bars' && activeParams.meanSubMode === 'line_trend')
                  : tab.mode === 'coords_direction'
                    ? (activeParams.coordsSubMode ?? 'grid_pair_path') === tab.sub
                    : true);

              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => updateParams(DEFAULT_DATA_COORDS_PRESETS[tab.key], 0)}
                  style={{
                    border: isSelected ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                    borderRadius: 999,
                    padding: '2px 8px',
                    fontSize: 10,
                    fontWeight: 800,
                    background: isSelected ? '#eff6ff' : '#f8fafc',
                    color: isSelected ? '#1d4ed8' : '#475569',
                    cursor: 'pointer',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Progress Slider */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: '#334155', whiteSpace: 'nowrap' }}>
              3D 推演进度：
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={progress}
              onChange={(e) => onProgressChange(parseFloat(e.target.value))}
              style={{ flex: 1, height: 18, margin: 0 }}
            />
            {[
              { label: '初始', val: 0 },
              { label: '关键对齐', val: 0.5 },
              { label: '齐平/揭晓', val: 1 },
            ].map((m) => (
              <button
                key={m.label}
                type="button"
                onClick={() => onProgressChange(m.val)}
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: 5,
                  padding: '2px 6px',
                  fontSize: 10,
                  fontWeight: 700,
                  background: Math.abs(progress - m.val) < 0.06 ? '#2563eb' : '#f8fafc',
                  color: Math.abs(progress - m.val) < 0.06 ? '#ffffff' : '#475569',
                  cursor: 'pointer',
                }}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Mode-Specific Parameter Controls */}
          {activeParams.mode === 'mean_leveling' &&
            (activeParams.meanSubMode ?? 'leveling_bars') !== 'probability_bucket' &&
            activeSolution.meanDetail && (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 11 }}>
                {activeSolution.meanDetail.values.slice(0, 4).map((val, idx) => (
                  <label
                    key={idx}
                    style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 700, color: '#334155' }}
                  >
                    <span>
                      {activeSolution.meanDetail!.labels[idx]}({val})
                    </span>
                    <input
                      type="range"
                      min={2}
                      max={16}
                      value={val}
                      onChange={(e) => {
                        const nextVals = [...activeSolution.meanDetail!.values];
                        nextVals[idx] = parseInt(e.target.value, 10);
                        updateParams({
                          ...activeParams,
                          meanSubMode: activeParams.meanSubMode as MeanSubMode | undefined,
                          barValues: nextVals,
                        });
                      }}
                      style={{ width: 68 }}
                    />
                  </label>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    updateParams({
                      ...activeParams,
                      showTrendLine: !activeParams.showTrendLine,
                    })
                  }
                  style={{
                    border: activeParams.showTrendLine ? '1.5px solid #7c3aed' : '1px solid #cbd5e1',
                    borderRadius: 6,
                    padding: '2px 8px',
                    fontSize: 10,
                    fontWeight: 800,
                    background: activeParams.showTrendLine ? '#f5f3ff' : '#f8fafc',
                    color: activeParams.showTrendLine ? '#6d28d9' : '#475569',
                    cursor: 'pointer',
                  }}
                >
                  📈 折线趋势对比
                </button>
              </div>
            )}

          {activeParams.mode === 'mean_leveling' &&
            activeParams.meanSubMode === 'probability_bucket' &&
            activeSolution.probDetail && (
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 11 }}>
                {activeSolution.probDetail.items.slice(0, 2).map((item, idx) => (
                  <label
                    key={item.label}
                    style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#334155' }}
                  >
                    <span>
                      {item.label}({item.count}个)
                    </span>
                    <input
                      type="range"
                      min={1}
                      max={10}
                      value={item.count}
                      onChange={(e) => {
                        const nextItems = activeSolution.probDetail!.items.map((it, k) =>
                          k === idx
                            ? { label: it.label, count: parseInt(e.target.value, 10), color: it.color }
                            : { label: it.label, count: it.count, color: it.color }
                        );
                        updateParams({ ...activeParams, probBucketItems: nextItems });
                      }}
                      style={{ width: 88 }}
                    />
                  </label>
                ))}
              </div>
            )}

          {activeParams.mode === 'coords_direction' && activeSolution.coordsDetail && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 11 }}>
              {(activeParams.coordsSubMode ?? 'grid_pair_path') === 'grid_pair_path' ? (
                <>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 700 }}>
                    <span>终点列({activeSolution.coordsDetail.targetCol})</span>
                    <input
                      type="range"
                      min={1}
                      max={activeSolution.coordsDetail.gridCols}
                      value={activeSolution.coordsDetail.targetCol}
                      onChange={(e) =>
                        updateParams({
                          ...activeParams,
                          coordsSubMode: 'grid_pair_path' as CoordsSubMode,
                          targetCoord: [
                            parseInt(e.target.value, 10),
                            activeSolution.coordsDetail!.targetRow,
                          ],
                        })
                      }
                      style={{ width: 80 }}
                    />
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 700 }}>
                    <span>终点行({activeSolution.coordsDetail.targetRow})</span>
                    <input
                      type="range"
                      min={1}
                      max={activeSolution.coordsDetail.gridRows}
                      value={activeSolution.coordsDetail.targetRow}
                      onChange={(e) =>
                        updateParams({
                          ...activeParams,
                          coordsSubMode: 'grid_pair_path' as CoordsSubMode,
                          targetCoord: [
                            activeSolution.coordsDetail!.targetCol,
                            parseInt(e.target.value, 10),
                          ],
                        })
                      }
                      style={{ width: 80 }}
                    />
                  </label>
                </>
              ) : (
                <>
                  {(['东', '北', '西', '南'] as CompassCardinal[]).map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() =>
                        updateParams({
                          ...activeParams,
                          baseDirection: dir,
                          turnDirection: dir === '东' || dir === '西' ? '北' : '东',
                        })
                      }
                      style={{
                        border:
                          activeSolution.coordsDetail!.baseDirection === dir
                            ? '1.5px solid #2563eb'
                            : '1px solid #cbd5e1',
                        borderRadius: 5,
                        padding: '2px 7px',
                        fontSize: 10,
                        fontWeight: 800,
                        background:
                          activeSolution.coordsDetail!.baseDirection === dir ? '#eff6ff' : '#f8fafc',
                        cursor: 'pointer',
                      }}
                    >
                      正{dir}偏
                    </button>
                  ))}
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 700 }}>
                    <span>夹角({activeSolution.coordsDetail.bearingAngleDeg}°)</span>
                    <input
                      type="range"
                      min={15}
                      max={75}
                      step={5}
                      value={activeSolution.coordsDetail.bearingAngleDeg}
                      onChange={(e) =>
                        updateParams({
                          ...activeParams,
                          bearingAngleDeg: parseInt(e.target.value, 10),
                        })
                      }
                      style={{ width: 78 }}
                    />
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 700 }}>
                    <span>距离({activeSolution.coordsDetail.bearingDistanceM}m)</span>
                    <input
                      type="range"
                      min={100}
                      max={400}
                      step={50}
                      value={activeSolution.coordsDetail.bearingDistanceM}
                      onChange={(e) =>
                        updateParams({
                          ...activeParams,
                          bearingDistanceM: parseInt(e.target.value, 10),
                        })
                      }
                      style={{ width: 78 }}
                    />
                  </label>
                </>
              )}
            </div>
          )}

          {activeParams.mode === 'pattern_sequence' && activeSolution.patternDetail && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 11 }}>
              {(
                [
                  { v: 'triangle_sticks' as PatternSequenceVariant, label: '搭三角形小棒(2n+1)' },
                  { v: 'square_sticks' as PatternSequenceVariant, label: '搭正方形小棒(3n+1)' },
                  { v: 'square_dots' as PatternSequenceVariant, label: '正方形点阵(n²)' },
                  { v: 'triangular_dots' as PatternSequenceVariant, label: '阶梯三角点阵' },
                ] as const
              ).map((opt) => {
                const active = activeSolution.patternDetail!.variant === opt.v;
                return (
                  <button
                    key={opt.v}
                    type="button"
                    onClick={() => updateParams({ ...activeParams, patternVariant: opt.v })}
                    style={{
                      border: active ? '1.5px solid #059669' : '1px solid #cbd5e1',
                      borderRadius: 6,
                      padding: '2px 7px',
                      fontSize: 10,
                      fontWeight: 800,
                      background: active ? '#ecfdf5' : '#f8fafc',
                      color: active ? '#047857' : '#475569',
                      cursor: 'pointer',
                    }}
                  >
                    {opt.label}
                  </button>
                );
              })}
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontWeight: 700 }}>
                <span>求第 n={activeSolution.patternDetail.queryN} 图</span>
                <input
                  type="range"
                  min={5}
                  max={25}
                  value={activeSolution.patternDetail.queryN}
                  onChange={(e) =>
                    updateParams({ ...activeParams, queryN: parseInt(e.target.value, 10) })
                  }
                  style={{ width: 78 }}
                />
              </label>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
