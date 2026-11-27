import React, { useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Edges, Line } from '@react-three/drei';
import * as THREE from 'three';
import { CameraPreset, StageSpotlight } from '../core/schema';
import {
  BarFractionParams,
  BarFractionSample,
  BarFractionSolution,
  DEFAULT_BAR_FRACTION_PRESETS,
  formatNumber,
  sampleBarFraction,
  solveBarFraction,
} from '../core/numberAlgebraSolvers';
import { CameraRig } from './CameraRig';
import { FlashDisc, FlashMesh, FlashRibbon } from './Spotlight';
import { SpriteBadge } from './SpriteBadge';

export interface BarFractionStageProps {
  params: BarFractionParams;
  solution?: BarFractionSolution;
  progress: number;
  onProgressChange: (next: number) => void;
  onChangeParams?: (next: BarFractionParams) => void;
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
 * Sub-Scene A: 3D Unit-Part Bricks Workbench (sum_diff_multiple)
 * ============================================================================ */

const BarModelBricksScene: React.FC<{
  solution: BarFractionSolution;
  sample: BarFractionSample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const spPhase = spotlight?.phase ?? 'holding';
  const maxParts = Math.max(solution.partsA, solution.partsB, 1);
  const brickW = clamp(3.3 / (maxParts + 0.9), 0.42, 0.95);
  const gapX = 0.06;
  const pitch = brickW + gapX;
  const startX = -1.85;

  const rowAZ = -0.52;
  const rowBZ = 0.48;
  const brickH = 0.34;
  const brickD = 0.48;

  const hasOffset = solution.extraOffset !== 0;
  const isPositiveOffset = solution.extraOffset > 0;
  const offsetW = clamp(brickW * 0.66, 0.36, 0.68);

  // Detach slides +extra rightward to holding zone, then reattaches at final verification
  const netDetach = clamp(sample.offsetDetachRatio * (1 - sample.offsetReattachRatio * 0.85), 0, 1);
  const baseOffsetCenterX = startX + solution.partsB * pitch + offsetW / 2 - brickW / 2;
  const detachedCenterX = baseOffsetCenterX + 0.78 * netDetach;
  const offsetLiftY = Math.sin(netDetach * Math.PI) * 0.18;

  const rowASpot = Boolean(spotlight?.cells?.some((c) => c.row === 0));
  const rowBSpot = Boolean(spotlight?.cells?.some((c) => c.row === 1));
  const offsetSpot = Boolean(spotlight?.cells?.some((c) => c.row === 2));
  const showUnitStamp = sample.equalDivisionRevealRatio > 0.45;
  const uText = formatNumber(solution.unitValue);

  const alignedRightEdgeX = startX + (solution.partsB - 0.5) * pitch + brickW / 2;

  return (
    <group>
      {/* Row A Label Badge */}
      <SpriteBadge
        text={`${solution.labelA}(${solution.partsA}份)`}
        position={[startX - brickW / 2 - 0.58, 0.28, rowAZ]}
        bgColor="#059669"
        textColor="#ffffff"
        borderColor="#a7f3d0"
        worldHeight={0.25}
      />

      {/* Row B Label Badge */}
      <SpriteBadge
        text={`${solution.labelB}(${solution.partsB}份)`}
        position={[startX - brickW / 2 - 0.58, 0.28, rowBZ]}
        bgColor="#1d4ed8"
        textColor="#ffffff"
        borderColor="#bfdbfe"
        worldHeight={0.25}
      />

      {/* Row A Unit Bricks (Green) */}
      {Array.from({ length: solution.partsA }).map((_, i) => {
        const cx = startX + i * pitch;
        return (
          <group key={`barA_${i}`} position={[cx, brickH / 2 + 0.02, rowAZ]}>
            <mesh castShadow receiveShadow>
              <boxGeometry args={[brickW, brickH, brickD]} />
              <meshStandardMaterial color="#10b981" roughness={0.32} />
              <Edges color="#065f46" threshold={15} />
            </mesh>
            {showUnitStamp && (
              <SpriteBadge
                text={`${uText}`}
                position={[0, brickH / 2 + 0.18, 0]}
                bgColor="#ecfdf5"
                textColor="#065f46"
                borderColor="#10b981"
                worldHeight={0.22}
              />
            )}
          </group>
        );
      })}

      {rowASpot && (
        <FlashRibbon
          x1={startX - brickW / 2 - 0.04}
          x2={startX + (solution.partsA - 1) * pitch + brickW / 2 + 0.04}
          y={0.04}
          z={rowAZ}
          widthZ={brickD + 0.16}
          tone={spotlight?.tone ?? 'ok'}
          phase={spPhase}
        />
      )}

      {/* Row B Unit Bricks (Royal Blue) */}
      {Array.from({ length: solution.partsB }).map((_, i) => {
        const cx = startX + i * pitch;
        return (
          <group key={`barB_${i}`} position={[cx, brickH / 2 + 0.02, rowBZ]}>
            <mesh castShadow receiveShadow>
              <boxGeometry args={[brickW, brickH, brickD]} />
              <meshStandardMaterial color="#3b82f6" roughness={0.32} />
              <Edges color="#1e3a8a" threshold={15} />
            </mesh>
            {showUnitStamp && (
              <SpriteBadge
                text={`${uText}`}
                position={[0, brickH / 2 + 0.18, 0]}
                bgColor="#eff6ff"
                textColor="#1e40af"
                borderColor="#3b82f6"
                worldHeight={0.22}
              />
            )}
          </group>
        );
      })}

      {rowBSpot && (
        <FlashRibbon
          x1={startX - brickW / 2 - 0.04}
          x2={startX + (solution.partsB - 1) * pitch + brickW / 2 + 0.04}
          y={0.04}
          z={rowBZ}
          widthZ={brickD + 0.16}
          tone={spotlight?.tone ?? 'focus'}
          phase={spPhase}
        />
      )}

      {/* Extra / Deficit Offset Brick (+20 orange brick sliding out, or -deficit cyan brick sliding in) */}
      {hasOffset && (
        <group
          position={[
            isPositiveOffset
              ? detachedCenterX
              : lerp(baseOffsetCenterX + 0.65, baseOffsetCenterX - offsetW * 0.4, sample.offsetDetachRatio),
            brickH / 2 + 0.02 + offsetLiftY,
            rowBZ,
          ]}
        >
          <mesh castShadow>
            <boxGeometry args={[offsetW, brickH * 0.88, brickD * 0.9]} />
            <meshStandardMaterial
              color={isPositiveOffset ? '#f97316' : '#06b6d4'}
              transparent={netDetach > 0.4 && isPositiveOffset}
              opacity={isPositiveOffset ? lerp(1, 0.58, netDetach) : lerp(0.45, 0.95, sample.offsetDetachRatio)}
              roughness={0.32}
            />
            <Edges color={isPositiveOffset ? '#9a3412' : '#0e7490'} threshold={15} />
          </mesh>

          {offsetSpot && (
            <FlashMesh
              tone={spotlight?.tone ?? 'focus'}
              phase={spPhase}
              position={[0, 0, 0]}
              maxOpacity={0.7}
            >
              <boxGeometry args={[offsetW + 0.08, brickH + 0.06, brickD + 0.08]} />
            </FlashMesh>
          )}

          <SpriteBadge
            text={
              isPositiveOffset
                ? netDetach > 0.5
                  ? `移走 +${solution.extraOffset}`
                  : `+${solution.extraOffset}`
                : sample.offsetDetachRatio > 0.5
                  ? `补齐 +${Math.abs(solution.extraOffset)}`
                  : `少 ${Math.abs(solution.extraOffset)}`
            }
            position={[0, brickH / 2 + 0.2, 0]}
            bgColor={isPositiveOffset ? '#fff7ed' : '#ecfeff'}
            textColor={isPositiveOffset ? '#c2410c' : '#0e7490'}
            borderColor={isPositiveOffset ? '#f97316' : '#06b6d4'}
            worldHeight={0.22}
          />
        </group>
      )}

      {/* Vertical Alignment Dashed Guide Line when equal parts are aligned */}
      {sample.offsetDetachRatio > 0.35 && (
        <Line
          points={[
            [alignedRightEdgeX, 0.04, rowAZ - 0.36],
            [alignedRightEdgeX, 0.04, rowBZ + 0.38],
          ]}
          color="#dc2626"
          lineWidth={2.4}
        />
      )}

      {/* Total / Difference Caliper Summary Badge at Back-Right */}
      <SpriteBadge
        text={
          sample.offsetReattachRatio > 0.7
            ? `${solution.labelA}=${formatNumber(solution.valueA)}${solution.unitLabel} ｜ ${solution.labelB}=${formatNumber(solution.valueB)}${solution.unitLabel}`
            : sample.offsetDetachRatio > 0.5
              ? `齐平 ${solution.effectiveParts} 等份 = ${formatNumber(solution.adjustedTotal)} ${solution.unitLabel}`
              : `${solution.sumDiffVariant === 'diff_multiple' ? '相差' : '总计'} ${formatNumber(solution.totalOrDiff)} ${solution.unitLabel}`
        }
        position={[0.2, 0.88, -0.95]}
        bgColor={spotlight?.gap || spotlight?.event ? '#fef3c7' : '#0f172a'}
        textColor={spotlight?.gap || spotlight?.event ? '#92400e' : '#ffffff'}
        borderColor={spotlight?.gap || spotlight?.event ? '#f59e0b' : '#38bdf8'}
        worldHeight={0.27}
      />
    </group>
  );
};

/* ============================================================================
 * Sub-Scene B: 3D Graduated Glass Cylinder + 3D Fraction Pie (fraction_vessel_pie)
 * ============================================================================ */

const VesselAndPieScene: React.FC<{
  params: BarFractionParams;
  solution: BarFractionSolution;
  sample: BarFractionSample;
  spotlight?: StageSpotlight | null;
}> = ({ params, solution, sample, spotlight }) => {
  const style = params.visualStyle ?? 'both';
  const showVessel = style === 'vessel' || style === 'both';
  const showPie = style === 'pie' || style === 'both';

  const vesselX = showVessel && showPie ? -1.18 : 0;
  const pieX = showVessel && showPie ? 1.32 : 0;

  const cylH = 1.72;
  const cylR = 0.64;
  const baseY = 0.08;
  const ticks = Math.max(2, solution.scaleSubdivisions);
  const spPhase = spotlight?.phase ?? 'holding';

  const wholeFlashed = Boolean(spotlight?.faceIds?.includes(0));
  const layer1Flashed = Boolean(spotlight?.faceIds?.includes(1));
  const layer2Flashed = Boolean(spotlight?.faceIds?.includes(2));

  // Build dynamic liquid layers depending on variant & progress
  const activeLiquidBands = useMemo(() => {
    if (solution.fractionVariant === 'work_coop') {
      const rateA = solution.layers[0]?.fraction.value ?? 1 / 6;
      const rateB = solution.layers[1]?.fraction.value ?? 1 / 12;
      const daySum = rateA + rateB;
      const totalDays = Math.max(1, Math.ceil(solution.coopDays ?? 1));
      // First half pours Day 1; second half stacks remaining days up to 1.0
      const effectiveDays =
        sample.progress <= 0.5
          ? sample.liquidFillProgress
          : 1 + sample.wholeRestoreRatio * ( (solution.coopDays ?? 1) - 1 );

      const bands: Array<{
        key: string;
        y0: number;
        y1: number;
        color: string;
        opacity: number;
        layerId: number;
      }> = [];

      let cursor = 0;
      for (let d = 0; d < totalDays; d++) {
        const dayFill = clamp(effectiveDays - d, 0, 1);
        if (dayFill <= 0.002) break;
        const hA = Math.min(1 - cursor, rateA * dayFill);
        if (hA > 0.002) {
          bands.push({
            key: `d${d}_a`,
            y0: cursor,
            y1: cursor + hA,
            color: '#2563eb',
            opacity: 0.84,
            layerId: 1,
          });
          cursor += hA;
        }
        const hB = Math.min(1 - cursor, rateB * dayFill);
        if (hB > 0.002) {
          bands.push({
            key: `d${d}_b`,
            y0: cursor,
            y1: cursor + hB,
            color: '#10b981',
            opacity: 0.84,
            layerId: 2,
          });
          cursor += hB;
        }
        void daySum;
      }
      return bands;
    }

    if (solution.fractionVariant === 'unit_one_discovery') {
      const remLayer = solution.layers[0]; // bottom remaining (sky blue)
      const remEnd = remLayer?.endRatio ?? 0.6;
      const showUsedOrange = sample.progress > 0.31 || sample.liquidFillProgress > 0.65;
      return [
        {
          key: 'rem',
          y0: 0,
          y1: remEnd,
          color: '#3b82f6',
          opacity: 0.88,
          layerId: 2,
        },
        {
          key: 'used',
          y0: remEnd,
          y1: 1,
          color: showUsedOrange ? '#f97316' : '#3b82f6',
          opacity: 0.88,
          layerId: 1,
        },
      ];
    }

    // fraction_add_sub & ratio_split
    return solution.layers.map((ly) => {
      const grow = ly.id === 1 ? clamp(sample.liquidFillProgress * 1.25, 0.15, 1) : clamp(sample.liquidFillProgress, 0, 1);
      const span = (ly.endRatio - ly.startRatio) * grow;
      return {
        key: `ly_${ly.id}`,
        y0: ly.startRatio,
        y1: ly.startRatio + span,
        color: ly.color,
        opacity: 0.84,
        layerId: ly.id,
      };
    });
  }, [solution, sample]);

  // Pie sector colors for each 1/ticks wedge
  const pieSectors = useMemo(() => {
    const count = ticks;
    return Array.from({ length: count }, (_, idx) => {
      const midRatio = (idx + 0.5) / count;
      let color = '#e2e8f0';
      let isGroupA = false;
      let isGroupB = false;

      if (solution.fractionVariant === 'unit_one_discovery') {
        const remEnd = solution.layers[0]?.endRatio ?? 0.6;
        const showUsedOrange = sample.progress > 0.31 || sample.liquidFillProgress > 0.65;
        if (midRatio <= remEnd + 1e-4) {
          color = '#3b82f6';
          isGroupB = true;
        } else {
          color = showUsedOrange ? '#f97316' : '#3b82f6';
          isGroupA = true;
        }
      } else if (solution.fractionVariant === 'work_coop') {
        const rA = solution.layers[0]?.fraction.value ?? 1 / 6;
        const rB = solution.layers[1]?.fraction.value ?? 1 / 12;
        if (midRatio <= rA + 1e-4) {
          color = '#2563eb';
          isGroupA = true;
        } else if (midRatio <= rA + rB + 1e-4) {
          color = '#10b981';
          isGroupB = true;
        } else if (sample.wholeRestoreRatio > 0.5) {
          color = idx % 2 === 0 ? '#60a5fa' : '#34d399';
        }
      } else {
        const l1 = solution.layers[0];
        const l2 = solution.layers[1];
        if (l1 && midRatio >= l1.startRatio && midRatio <= l1.endRatio + 1e-4) {
          color = l1.color;
          isGroupA = true;
        } else if (l2 && midRatio >= l2.startRatio && midRatio <= l2.endRatio + 1e-4) {
          color = l2.color;
          isGroupB = true;
        }
      }

      return { idx, color, isGroupA, isGroupB };
    });
  }, [ticks, solution, sample.liquidFillProgress, sample.wholeRestoreRatio]);

  return (
    <group>
      {/* 1) Left: 3D Transparent Graduated Cylinder */}
      {showVessel && (
        <group position={[vesselX, 0, 0]}>
          {/* Heavy Pedestal Base */}
          <mesh position={[0, 0.04, 0]} receiveShadow>
            <cylinderGeometry args={[cylR + 0.12, cylR + 0.16, 0.08, 32]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.45} />
            <Edges color="#64748b" threshold={20} />
          </mesh>

          {/* Animated Liquid Layers */}
          {activeLiquidBands.map((band) => {
            const hRatio = Math.max(0, band.y1 - band.y0);
            if (hRatio < 0.004) return null;
            const hWorld = hRatio * cylH;
            const centerY = baseY + band.y0 * cylH + hWorld / 2;
            const isFlashed =
              (band.layerId === 1 && layer1Flashed) || (band.layerId === 2 && layer2Flashed);

            return (
              <group key={band.key}>
                <mesh position={[0, centerY, 0]}>
                  <cylinderGeometry args={[cylR - 0.035, cylR - 0.035, hWorld, 32]} />
                  <meshStandardMaterial
                    color={band.color}
                    transparent
                    opacity={band.opacity}
                    roughness={0.22}
                  />
                </mesh>
                {isFlashed && (
                  <FlashMesh
                    tone={spotlight?.tone ?? 'ok'}
                    phase={spPhase}
                    position={[0, centerY, 0]}
                    maxOpacity={0.62}
                  >
                    <cylinderGeometry args={[cylR + 0.03, cylR + 0.03, hWorld + 0.02, 28]} />
                  </FlashMesh>
                )}
              </group>
            );
          })}

          {/* Outer Transparent Glass Wall + Top Rim */}
          <mesh position={[0, baseY + cylH / 2, 0]} renderOrder={10}>
            <cylinderGeometry args={[cylR, cylR, cylH, 32, 1, true]} />
            <meshStandardMaterial
              color="#e0f2fe"
              transparent
              opacity={0.22}
              roughness={0.1}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
          <Line
            points={Array.from({ length: 33 }, (_, i) => {
              const a = (i / 32) * Math.PI * 2;
              return [Math.cos(a) * cylR, baseY + cylH, Math.sin(a) * cylR] as [
                number,
                number,
                number,
              ];
            })}
            color="#475569"
            lineWidth={2}
          />

          {/* Graduated Scale Ticks along Glass Wall */}
          {Array.from({ length: ticks + 1 }).map((_, tIdx) => {
            const y = baseY + (tIdx / ticks) * cylH;
            const isMajor = tIdx === 0 || tIdx === ticks;
            return (
              <Line
                key={`tick_${tIdx}`}
                points={[
                  [-cylR - 0.02, y, 0.14],
                  [-cylR + (isMajor ? 0.22 : 0.14), y, 0.22],
                ]}
                color={isMajor ? '#0f172a' : '#475569'}
                lineWidth={isMajor ? 2.2 : 1.4}
              />
            );
          })}

          {wholeFlashed && (
            <FlashDisc
              position={[0, 0.025, 0]}
              radius={cylR + 0.25}
              tone={spotlight?.tone ?? 'ok'}
              phase={spPhase}
            />
          )}

          {/* Callout Badges on Graduated Cylinder */}
          <SpriteBadge
            text={
              sample.progress >= 0.9 && solution.fractionVariant === 'unit_one_discovery'
                ? `单位“1” = ${formatNumber(solution.wholeAmount)}${solution.unitLabel}`
                : `量杯(${ticks}等份)`
            }
            position={[0, baseY + cylH + 0.26, 0]}
            bgColor={sample.progress >= 0.9 ? '#047857' : '#0f172a'}
            textColor="#ffffff"
            borderColor="#ffffff"
            worldHeight={0.23}
          />

          {solution.fractionVariant === 'unit_one_discovery' && sample.progress > 0.31 && (
            <>
              <SpriteBadge
                text={`${solution.labelB} ${solution.complementOrResultFraction.text}=${formatNumber(solution.partBAmount)}${solution.unitLabel}`}
                position={[-cylR - 0.56, baseY + (solution.layers[0]?.endRatio ?? 0.6) * cylH * 0.5, 0.2]}
                bgColor="#eff6ff"
                textColor="#1d4ed8"
                borderColor="#3b82f6"
                worldHeight={0.21}
              />
              <SpriteBadge
                text={`${solution.labelA} ${solution.primaryFraction.text}`}
                position={[-cylR - 0.45, baseY + cylH * 0.84, 0.2]}
                bgColor="#fff7ed"
                textColor="#c2410c"
                borderColor="#f97316"
                worldHeight={0.2}
              />
            </>
          )}

          {solution.fractionVariant === 'work_coop' && sample.liquidFillProgress > 0.3 && (
            <SpriteBadge
              text={
                sample.wholeRestoreRatio > 0.7
                  ? `合做 ${solution.coopDaysFraction?.text ?? formatNumber(solution.coopDays ?? 1)} 天满杯!`
                  : `1天合做: ${solution.complementOrResultFraction.text}`
              }
              position={[-cylR - 0.52, baseY + cylH * 0.45, 0.25]}
              bgColor="#ecfdf5"
              textColor="#047857"
              borderColor="#10b981"
              worldHeight={0.22}
            />
          )}
        </group>
      )}

      {/* 2) Right: 3D Fraction Pie Sectors (切块旋转拼合) */}
      {showPie && (
        <group position={[pieX, 0.52, 0.08]} rotation={[0.38, 0, 0]}>
          {pieSectors.map((sec) => {
            const thetaLen = (Math.PI * 2) / ticks;
            const thetaStart = sec.idx * thetaLen;
            const midAngle = thetaStart + thetaLen / 2;
            const explode =
              sec.isGroupA
                ? sample.pieExplodeRatio * 0.17
                : sec.isGroupB
                  ? sample.pieExplodeRatio * 0.06
                  : 0;
            // In cylinderGeometry, theta=0 is +Z, theta=PI/2 is +X -> offset = [sin(mid), 0, cos(mid)]
            const dx = Math.sin(midAngle) * explode;
            const dz = Math.cos(midAngle) * explode;

            return (
              <mesh
                key={`wedge_${sec.idx}`}
                position={[dx, 0, dz]}
                castShadow
                receiveShadow
              >
                <cylinderGeometry
                  args={[0.78, 0.78, 0.2, 18, 1, false, thetaStart + 0.012, thetaLen - 0.024]}
                />
                <meshStandardMaterial color={sec.color} roughness={0.32} />
                <Edges color="#1e293b" threshold={22} />
              </mesh>
            );
          })}

          {(layer1Flashed || layer2Flashed || wholeFlashed) && (
            <FlashDisc
              position={[0, -0.12, 0]}
              radius={0.92}
              tone={spotlight?.tone ?? 'ok'}
              phase={spPhase}
            />
          )}

          <SpriteBadge
            text={`分数圆饼(${ticks}切块)`}
            position={[0, 0.45, -0.68]}
            bgColor="#334155"
            textColor="#ffffff"
            borderColor="#cbd5e1"
            worldHeight={0.22}
          />
        </group>
      )}
    </group>
  );
};

/* ============================================================================
 * Main Exported Stage: BarFractionStage
 * ============================================================================ */

export const BarFractionStage: React.FC<BarFractionStageProps> = ({
  params,
  solution: externalSolution,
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
  const [localParams, setLocalParams] = useState<BarFractionParams>(params);

  useEffect(() => {
    setLocalParams(params);
  }, [params]);

  const activeParams = onChangeParams ? params : localParams;
  const activeSolution = useMemo(() => {
    if (onChangeParams && externalSolution) return externalSolution;
    if (!onChangeParams && localParams === params && externalSolution) return externalSolution;
    return solveBarFraction(activeParams);
  }, [activeParams, externalSolution, localParams, onChangeParams, params]);

  const sample = useMemo(
    () => sampleBarFraction(activeParams, activeSolution, progress),
    [activeParams, activeSolution, progress]
  );

  const updateParams = (next: BarFractionParams, resetProg?: number) => {
    if (onChangeParams) {
      onChangeParams(next);
    } else {
      setLocalParams(next);
    }
    if (resetProg !== undefined) {
      onProgressChange(resetProg);
    }
  };

  const topPos: [number, number, number] = [0, 6.8, 0.4];
  const isoPos: [number, number, number] = [0.3, 4.1, 4.8];
  const sidePos: [number, number, number] = [0, 1.55, 5.45];
  const initialCamPos =
    cameraPreset === 'top_ortho' ? topPos : cameraPreset === 'side_low' ? sidePos : isoPos;

  const touchActionStyle = allowOrbitTouch ? 'none' : 'pan-y';
  const showConclusionCapsule = explainMode
    ? progress >= 0.9
    : Boolean(revealVerdict) || progress >= 0.9;

  const visibleEqCount =
    explainMode && spotlight?.revealEquationLines !== undefined
      ? spotlight.revealEquationLines
      : activeSolution.equationLines.length;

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
      {/* Top Status HUD */}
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
            background: 'rgba(15, 23, 42, 0.84)',
            color: '#ffffff',
            fontSize: 11,
            fontWeight: 800,
            padding: '3px 9px',
            borderRadius: 999,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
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
          }}
        >
          {showConclusionCapsule
            ? activeSolution.summaryText
            : activeSolution.mode === 'sum_diff_multiple'
              ? `${activeSolution.sumDiffVariant === 'diff_multiple' ? '相差' : '总计'} ${formatNumber(activeSolution.totalOrDiff)}${activeSolution.unitLabel} · ${activeSolution.partsB}倍`
              : activeSolution.fractionVariant === 'unit_one_discovery'
                ? `${activeSolution.labelA} ${activeSolution.primaryFraction.text} · ${activeSolution.labelB} ${formatNumber(activeSolution.partBAmount)}${activeSolution.unitLabel}`
                : activeSolution.fractionVariant === 'work_coop'
                  ? `甲 1/${activeParams.workDaysA ?? 6} · 乙 1/${activeParams.workDaysB ?? 12}`
                  : activeSolution.fractionVariant === 'ratio_split'
                    ? `总量 ${formatNumber(activeSolution.wholeAmount)}${activeSolution.unitLabel} · 按比分配`
                    : '异分母通分切格'}
        </span>
      </div>

      {/* 3D WebGL Viewport */}
      <div style={{ width: '100%', height: 242, touchAction: touchActionStyle }}>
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
            lookAt={[0, 0.45, 0]}
            minDistance={3.0}
            maxDistance={15}
            allowOrbitTouch={allowOrbitTouch}
          />

          <mesh position={[0, -0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[12, 8]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.92} side={THREE.DoubleSide} />
          </mesh>

          {activeSolution.mode === 'sum_diff_multiple' ? (
            <BarModelBricksScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          ) : (
            <VesselAndPieScene
              params={activeParams}
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}
        </Canvas>
      </div>

      {/* 2D Line-Segment / Quantity-Rate Comparison Card */}
      {show2DOverlay && (
        <div
          style={{
            padding: '8px 12px',
            background: '#f8fafc',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          {/* 2D Visual Segment / Rate Bar */}
          {activeSolution.mode === 'sum_diff_multiple' ? (
            <div
              style={{
                background: '#ffffff',
                border: '1px solid #cbd5e1',
                borderRadius: 7,
                padding: '6px 9px',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, fontWeight: 800, color: '#475569' }}>
                <span>📏 2D 线段份数对照图</span>
                <span style={{ color: '#047857' }}>
                  {progress >= 0.65 ? `1 份 = ${formatNumber(activeSolution.unitValue)} ${activeSolution.unitLabel}` : '移多补少对齐等份'}
                </span>
              </div>
              {/* Segment A */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                <span style={{ width: 46, fontWeight: 800, color: '#065f46' }}>{activeSolution.labelA}</span>
                <div style={{ display: 'flex', gap: 2, flex: 1 }}>
                  {Array.from({ length: activeSolution.partsA }).map((_, idx) => (
                    <div
                      key={idx}
                      style={{
                        width: `${Math.min(28, 72 / Math.max(activeSolution.partsB, 1))}%`,
                        height: 14,
                        background: '#10b981',
                        borderRadius: 3,
                        color: '#ffffff',
                        fontSize: 9,
                        fontWeight: 800,
                        textAlign: 'center',
                        lineHeight: '14px',
                      }}
                    >
                      1份
                    </div>
                  ))}
                </div>
              </div>
              {/* Segment B */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 }}>
                <span style={{ width: 46, fontWeight: 800, color: '#1e40af' }}>{activeSolution.labelB}</span>
                <div style={{ display: 'flex', gap: 2, flex: 1, alignItems: 'center' }}>
                  {Array.from({ length: activeSolution.partsB }).map((_, idx) => (
                    <div
                      key={idx}
                      style={{
                        width: `${Math.min(28, 72 / Math.max(activeSolution.partsB, 1))}%`,
                        height: 14,
                        background: '#3b82f6',
                        borderRadius: 3,
                        color: '#ffffff',
                        fontSize: 9,
                        fontWeight: 800,
                        textAlign: 'center',
                        lineHeight: '14px',
                      }}
                    >
                      1份
                    </div>
                  ))}
                  {activeSolution.extraOffset !== 0 && (
                    <div
                      style={{
                        padding: '0 6px',
                        height: 14,
                        borderRadius: 3,
                        background: activeSolution.extraOffset > 0 ? '#ffedd5' : '#ecfeff',
                        border:
                          activeSolution.extraOffset > 0
                            ? '1px dashed #ea580c'
                            : '1px dashed #0891b2',
                        color: activeSolution.extraOffset > 0 ? '#c2410c' : '#0e7490',
                        fontSize: 9,
                        fontWeight: 800,
                        lineHeight: '12px',
                      }}
                    >
                      {activeSolution.extraOffset > 0
                        ? `+${activeSolution.extraOffset}`
                        : `${activeSolution.extraOffset}`}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div
              style={{
                background: '#ffffff',
                border: '1px solid #cbd5e1',
                borderRadius: 7,
                padding: '6px 9px',
                display: 'flex',
                flexDirection: 'column',
                gap: 4,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, fontWeight: 800, color: '#475569' }}>
                <span>🧪 2D 单位“1”量率对应图（共 {activeSolution.scaleSubdivisions} 等份）</span>
                <span style={{ color: '#0369a1' }}>
                  {showConclusionCapsule ? activeSolution.summaryText : '找准量率对应关系'}
                </span>
              </div>
              <div
                style={{
                  display: 'flex',
                  width: '100%',
                  height: 18,
                  borderRadius: 5,
                  overflow: 'hidden',
                  border: '1px solid #94a3b8',
                  background: '#f1f5f9',
                }}
              >
                {activeSolution.layers.map((ly) => {
                  const pct = clamp((ly.endRatio - ly.startRatio) * 100, 5, 100);
                  return (
                    <div
                      key={ly.id}
                      style={{
                        width: `${pct}%`,
                        background: ly.color,
                        color: '#ffffff',
                        fontSize: 9,
                        fontWeight: 800,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                      }}
                    >
                      {ly.label}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Synced Step-by-Step Equation Lines */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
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

      {/* Explore Mode Controls (Hidden during 🎬 动画讲解 mode) */}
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
          {/* Preset Archetype Switcher */}
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: '#475569' }}>模型预设：</span>
            {(
              [
                { key: 'orchard_sum_multiple', label: '和倍问题' },
                { key: 'diff_multiple', label: '差倍问题' },
                { key: 'water_unit_one', label: '量率求单位1' },
                { key: 'work_coop_6_12', label: '工程合做' },
                { key: 'fraction_add', label: '异分母通分' },
                { key: 'ratio_juice', label: '按比分配' },
              ] as const
            ).map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => updateParams(DEFAULT_BAR_FRACTION_PRESETS[p.key], 0)}
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: 999,
                  padding: '2px 8px',
                  fontSize: 10,
                  fontWeight: 800,
                  background: '#f8fafc',
                  color: '#1e293b',
                  cursor: 'pointer',
                }}
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Animation Progress Slider */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: '#334155', whiteSpace: 'nowrap' }}>
              推导进度：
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
              { label: '看条件', val: 0 },
              { label: '移多补少/分层', val: 0.46 },
              { label: '求1份', val: 0.78 },
              { label: '结论', val: 1 },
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
                  background: Math.abs(progress - m.val) < 0.05 ? '#2563eb' : '#f8fafc',
                  color: Math.abs(progress - m.val) < 0.05 ? '#ffffff' : '#475569',
                  cursor: 'pointer',
                }}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Interactive Parameter Sliders */}
          {activeParams.mode === 'sum_diff_multiple' ? (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
                gap: 8,
                fontSize: 11,
              }}
            >
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>倍数({activeSolution.partsB}倍)</span>
                <input
                  type="range"
                  min={activeSolution.sumDiffVariant === 'diff_multiple' ? 2 : 1}
                  max={6}
                  value={activeSolution.partsB}
                  onChange={(e) =>
                    updateParams({
                      ...activeParams,
                      multiple: parseInt(e.target.value, 10),
                    })
                  }
                  style={{ flex: 1 }}
                />
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>多/少({activeSolution.extraOffset >= 0 ? `+${activeSolution.extraOffset}` : activeSolution.extraOffset})</span>
                <input
                  type="range"
                  min={-30}
                  max={40}
                  step={5}
                  value={activeSolution.extraOffset}
                  onChange={(e) =>
                    updateParams({
                      ...activeParams,
                      extraOffset: parseInt(e.target.value, 10),
                    })
                  }
                  style={{ flex: 1 }}
                />
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>总/差({activeSolution.totalOrDiff})</span>
                <input
                  type="range"
                  min={60}
                  max={300}
                  step={10}
                  value={activeSolution.totalOrDiff}
                  onChange={(e) =>
                    updateParams({
                      ...activeParams,
                      totalOrDiff: parseInt(e.target.value, 10),
                    })
                  }
                  style={{ flex: 1 }}
                />
              </label>
            </div>
          ) : activeSolution.fractionVariant === 'work_coop' ? (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                gap: 8,
                fontSize: 11,
              }}
            >
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>甲独做({activeParams.workDaysA ?? 6}天)</span>
                <input
                  type="range"
                  min={2}
                  max={18}
                  value={activeParams.workDaysA ?? 6}
                  onChange={(e) =>
                    updateParams({
                      ...activeParams,
                      workDaysA: parseInt(e.target.value, 10),
                    })
                  }
                  style={{ flex: 1 }}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>乙独做({activeParams.workDaysB ?? 12}天)</span>
                <input
                  type="range"
                  min={3}
                  max={24}
                  value={activeParams.workDaysB ?? 12}
                  onChange={(e) =>
                    updateParams({
                      ...activeParams,
                      workDaysB: parseInt(e.target.value, 10),
                    })
                  }
                  style={{ flex: 1 }}
                />
              </label>
            </div>
          ) : (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
                gap: 8,
                fontSize: 11,
              }}
            >
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>分子({activeParams.numerator ?? 2})</span>
                <input
                  type="range"
                  min={1}
                  max={Math.max(1, (activeParams.denominator ?? 5) - (activeSolution.fractionVariant === 'ratio_split' ? -4 : 1))}
                  value={activeParams.numerator ?? 2}
                  onChange={(e) =>
                    updateParams({
                      ...activeParams,
                      numerator: parseInt(e.target.value, 10),
                    })
                  }
                  style={{ flex: 1 }}
                />
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>
                  {activeSolution.fractionVariant === 'ratio_split'
                    ? `后项(${activeParams.denominator ?? 3})`
                    : `分母(${activeParams.denominator ?? 5})`}
                </span>
                <input
                  type="range"
                  min={2}
                  max={10}
                  value={activeParams.denominator ?? 5}
                  onChange={(e) => {
                    const nextDen = parseInt(e.target.value, 10);
                    const curNum = activeParams.numerator ?? 2;
                    updateParams({
                      ...activeParams,
                      denominator: nextDen,
                      numerator:
                        activeSolution.fractionVariant === 'ratio_split'
                          ? curNum
                          : Math.min(curNum, nextDen - 1),
                    });
                  }}
                  style={{ flex: 1 }}
                />
              </label>

              {activeSolution.fractionVariant !== 'fraction_add_sub' && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                  <span>已知量({activeParams.knownPartAmount ?? 18})</span>
                  <input
                    type="range"
                    min={6}
                    max={300}
                    step={6}
                    value={activeParams.knownPartAmount ?? 18}
                    onChange={(e) =>
                      updateParams({
                        ...activeParams,
                        knownPartAmount: parseInt(e.target.value, 10),
                      })
                    }
                    style={{ flex: 1 }}
                  />
                </label>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
