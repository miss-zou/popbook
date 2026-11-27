import React, { useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Edges, Line } from '@react-three/drei';
import * as THREE from 'three';
import { CameraPreset, SolutionStep, StageSpotlight } from '../core/schema';
import { formatNumber } from '../core/numberAlgebraSolvers';
import {
  DEFAULT_PIE_PIGEONHOLE_PRESETS,
  PiePigeonholeParams,
  PiePigeonholeSample,
  PiePigeonholeSolution,
  samplePiePigeonhole,
  solvePiePigeonhole,
} from '../core/curriculumCompleteSolvers';
import { CameraRig } from './CameraRig';
import { FlashDisc, FlashMesh } from './Spotlight';
import { SpriteBadge } from './SpriteBadge';

export interface PiePigeonholeStageProps {
  params: PiePigeonholeParams;
  solution?: PiePigeonholeSolution;
  progress: number;
  onProgressChange: (next: number) => void;
  onChangeParams?: (next: PiePigeonholeParams) => void;
  onParamsChange?: (next: PiePigeonholeParams) => void;
  cameraPreset: CameraPreset;
  show2DOverlay?: boolean;
  revealVerdict?: boolean;
  allowOrbitTouch: boolean;
  spotlight?: StageSpotlight | null;
  explainMode?: boolean;
  activeStep?: SolutionStep | null;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/* ============================================================================
 * Sub-Scene 1: 3D Sector Pie Chart (圆心角 = 360° × p% + 复式双色柱状对比)
 * ============================================================================ */

const SectorPieChartScene: React.FC<{
  solution: PiePigeonholeSolution;
  sample: PiePigeonholeSample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const pd = solution.pieDetail!;
  const spPhase = spotlight?.phase ?? 'holding';
  const pieX = pd.showDualBarCompare ? -1.45 : 0;
  const pieR = pd.showDualBarCompare ? 1.15 : 1.48;
  const unfold = clamp(sample.sectorUnfoldRatio, 0.08, 1);

  return (
    <group>
      {/* 3D Cylindrical Pie Sectors */}
      <group position={[pieX, 0.24, 0.08]} rotation={[0.24, 0, 0]}>
        {pd.slices.map((sl) => {
          const span = (sl.endAngleRad - sl.startAngleRad) * unfold;
          if (span < 0.02) return null;
          const mid = sl.startAngleRad * unfold + span / 2;
          const isKnown = sl.index === pd.knownSliceIndex;
          const explode = isKnown ? sample.knownExplodeRatio * 0.28 : 0.03;
          const dx = Math.sin(mid) * explode;
          const dz = Math.cos(mid) * explode;
          const labelR = pieR * 0.68 + explode;

          return (
            <group key={`slice_${sl.index}`}>
              <mesh position={[dx, isKnown ? 0.05 : 0, dz]} castShadow receiveShadow>
                <cylinderGeometry
                  args={[
                    pieR,
                    pieR,
                    isKnown ? 0.34 : 0.26,
                    28,
                    1,
                    false,
                    sl.startAngleRad * unfold + 0.01,
                    Math.max(0.01, span - 0.02),
                  ]}
                />
                <meshStandardMaterial color={sl.color} roughness={0.32} />
                <Edges color="#0f172a" threshold={22} />
              </mesh>

              {unfold > 0.65 && (
                <SpriteBadge
                  text={
                    isKnown && sample.knownExplodeRatio > 0.35
                      ? `${sl.label} ${formatNumber(sl.pct)}%(${formatNumber(sl.centralAngleDeg)}°)`
                      : `${sl.label} ${formatNumber(sl.pct)}%`
                  }
                  position={[Math.sin(mid) * labelR, 0.36, Math.cos(mid) * labelR]}
                  bgColor={isKnown ? '#fef3c7' : '#ffffff'}
                  textColor={isKnown ? '#92400e' : '#0f172a'}
                  borderColor={isKnown ? '#f59e0b' : sl.color}
                  worldHeight={0.19}
                />
              )}
            </group>
          );
        })}

        {Boolean(spotlight?.event) && (
          <FlashDisc position={[0, -0.14, 0]} radius={pieR + 0.25} tone="ok" phase={spPhase} />
        )}
      </group>

      {/* Optional Dual-Color Grouped 3D Bar Comparison (复式条形对比) */}
      {pd.showDualBarCompare && (
        <group position={[1.42, 0.02, 0.1]}>
          {pd.slices.map((sl, idx) => {
            const xBase = (idx - (pd.slices.length - 1) / 2) * 0.72;
            const maxVal = Math.max(15, ...pd.slices.map((s) => Math.max(s.count, s.groupBCount)));
            const hA = Math.max(0.12, (sl.count / maxVal) * 1.45 * clamp(sample.dualBarRiseRatio + 0.25, 0, 1));
            const hB = Math.max(0.12, (sl.groupBCount / maxVal) * 1.45 * clamp(sample.dualBarRiseRatio + 0.25, 0, 1));
            return (
              <group key={`dbar_${sl.label}`} position={[xBase, 0, 0]}>
                <mesh position={[-0.12, hA / 2, 0]} castShadow>
                  <boxGeometry args={[0.21, hA, 0.24]} />
                  <meshStandardMaterial color="#2563eb" roughness={0.32} />
                  <Edges color="#1e3a8a" threshold={15} />
                </mesh>
                <mesh position={[0.12, hB / 2, 0]} castShadow>
                  <boxGeometry args={[0.21, hB, 0.24]} />
                  <meshStandardMaterial color="#f97316" roughness={0.32} />
                  <Edges color="#9a3412" threshold={15} />
                </mesh>
                <SpriteBadge
                  text={sl.label}
                  position={[0, 0.08, 0.36]}
                  bgColor="#f8fafc"
                  textColor="#334155"
                  borderColor="#cbd5e1"
                  worldHeight={0.17}
                />
              </group>
            );
          })}
          <SpriteBadge
            text="复式双色条形对比(甲班蓝/乙班橙)"
            position={[0, 1.72, -0.25]}
            bgColor="#334155"
            textColor="#ffffff"
            borderColor="#cbd5e1"
            worldHeight={0.2}
          />
        </group>
      )}

      <SpriteBadge
        text={
          sample.formulaLocked
            ? `总计 = ${formatNumber(pd.knownSlice.count)} ÷ ${formatNumber(pd.knownSlice.pct)}% = ${formatNumber(pd.totalCount)}${pd.unitLabel}`
            : `已知${pd.knownSlice.label} ${formatNumber(pd.knownSlice.count)}${pd.unitLabel}（占${formatNumber(pd.knownSlice.pct)}%）`
        }
        position={[pieX * 0.5, 1.05, -1.35]}
        bgColor={sample.formulaLocked ? '#047857' : '#0f172a'}
        textColor="#ffffff"
        borderColor={sample.formulaLocked ? '#6ee7b7' : '#38bdf8'}
        worldHeight={0.25}
      />
    </group>
  );
};

/* ============================================================================
 * Sub-Scene 2: Grade-6 Pigeonhole Principle 3D Wooden Drawers (鸽巢问题/抽屉原理)
 * ============================================================================ */

const PigeonholeDrawerScene: React.FC<{
  solution: PiePigeonholeSolution;
  sample: PiePigeonholeSample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const pg = solution.pigeonholeDetail!;
  const spPhase = spotlight?.phase ?? 'holding';
  const K = Math.min(pg.drawerCount, 8);
  const drawerW = clamp(4.4 / K, 0.52, 1.35);
  const pitchX = drawerW + clamp(1.2 / K, 0.1, 0.24);
  const startX = -((K - 1) * pitchX) / 2;

  const bookH = 0.13;
  const visibleQuotient = Math.min(pg.quotientFloor, 6);
  const visibleRemainder = Math.min(pg.remainder, K);
  const baseT = sample.baseEvenPlaceRatio;
  const remT = sample.remainderHoverFlyRatio;

  return (
    <group>
      {/* K Open-Top Wooden Drawers + Evenly Placed Base Quotient Items */}
      {Array.from({ length: K }).map((_, dIdx) => {
        const cx = startX + dIdx * pitchX;
        const getsExtra = dIdx < visibleRemainder;
        const isMaxDrawer = dIdx === 0;

        return (
          <group key={`drawer_${dIdx}`} position={[cx, 0, 0.12]}>
            {/* Wooden Drawer Base & Side Walls */}
            <mesh position={[0, 0.04, 0]} receiveShadow castShadow>
              <boxGeometry args={[drawerW, 0.08, 1.12]} />
              <meshStandardMaterial color="#d97706" roughness={0.55} />
              <Edges color="#78350f" threshold={15} />
            </mesh>
            <mesh position={[-drawerW / 2 + 0.04, 0.22, 0]} castShadow>
              <boxGeometry args={[0.08, 0.32, 1.12]} />
              <meshStandardMaterial color="#b45309" roughness={0.55} />
            </mesh>
            <mesh position={[drawerW / 2 - 0.04, 0.22, 0]} castShadow>
              <boxGeometry args={[0.08, 0.32, 1.12]} />
              <meshStandardMaterial color="#b45309" roughness={0.55} />
            </mesh>
            <mesh position={[0, 0.22, -0.52]} castShadow>
              <boxGeometry args={[drawerW, 0.32, 0.08]} />
              <meshStandardMaterial color="#92400e" roughness={0.55} />
            </mesh>

            {/* Base Even Quotient Books (商 q 本依次落入各个木抽屉) */}
            {Array.from({ length: visibleQuotient }).map((__, qIdx) => {
              const totalBaseSlots = Math.max(1, K * visibleQuotient);
              const slotOrder = qIdx * K + dIdx;
              const staggeredStart = (slotOrder / totalBaseSlots) * 0.45;
              const localBaseT = clamp((baseT - staggeredStart) / (1 - staggeredStart), 0, 1);
              const dropY = lerp(1.18 + qIdx * 0.16, 0.14 + qIdx * (bookH + 0.02), localBaseT);
              return (
                <mesh
                  key={`base_item_${dIdx}_${qIdx}`}
                  position={[0, dropY, 0]}
                  castShadow
                >
                  <boxGeometry args={[drawerW * 0.68, bookH, 0.68]} />
                  <meshStandardMaterial color="#3b82f6" roughness={0.32} />
                  <Edges color="#1e3a8a" threshold={15} />
                </mesh>
              );
            })}

            {isMaxDrawer && sample.progress >= 0.84 && (
              <>
                <FlashMesh
                  tone="ok"
                  phase={spPhase}
                  position={[0, 0.28, 0]}
                  maxOpacity={0.58}
                >
                  <boxGeometry args={[drawerW + 0.1, 0.58, 1.22]} />
                </FlashMesh>
                <FlashDisc position={[0, 0.02, 0]} radius={drawerW * 0.65} tone="ok" phase={spPhase} />
              </>
            )}

            <SpriteBadge
              text={
                sample.progress > 0.46 && remT > 0.75
                  ? `${dIdx + 1}号: ${getsExtra ? pg.quotientFloor + 1 : pg.quotientFloor}`
                  : baseT > 0.6
                    ? `先铺 ${pg.quotientFloor}`
                    : `${pg.drawerName}${dIdx + 1}`
              }
              position={[0, 0.16, 0.72]}
              bgColor={getsExtra && sample.progress > 0.46 && remT > 0.75 ? '#dcfce7' : '#ffffff'}
              textColor={getsExtra && sample.progress > 0.46 && remT > 0.75 ? '#065f46' : '#334155'}
              borderColor={getsExtra && sample.progress > 0.46 && remT > 0.75 ? '#10b981' : '#cbd5e1'}
              worldHeight={0.21}
            />
          </group>
        );
      })}

      {/* Remainder Items: Strictly Hidden during Step 1 (progress <= 0.46), Appearing & Descending in Step 2! */}
      {sample.progress > 0.46 &&
        Array.from({ length: visibleRemainder }).map((_, rIdx) => {
          const hoverX = (rIdx - (visibleRemainder - 1) / 2) * 0.85;
          const targetX = startX + rIdx * pitchX;
          const curX = lerp(hoverX, targetX, remT);
          const targetY = 0.14 + visibleQuotient * (bookH + 0.02);
          const curY = lerp(1.42, targetY, remT) + Math.sin(remT * Math.PI) * 0.26;

          return (
            <group key={`rem_item_${rIdx}`} position={[curX, curY, 0.12]}>
              <mesh castShadow>
                <boxGeometry args={[drawerW * 0.66, bookH + 0.02, 0.66]} />
                <meshStandardMaterial color="#ef4444" roughness={0.28} />
                <Edges color="#991b1b" threshold={15} />
              </mesh>
              {rIdx === 0 && (
                <SpriteBadge
                  text={remT > 0.78 ? `商+1 = ${pg.atLeastMaxInOne}!` : `余数 +1`}
                  position={[0, 0.24, 0]}
                  bgColor="#fef2f2"
                  textColor="#b91c1c"
                  borderColor="#ef4444"
                  worldHeight={0.2}
                />
              )}
            </group>
          );
        })}

      <SpriteBadge
        text={
          sample.formulaLocked
            ? `${pg.totalItems}÷${K}=${pg.quotientFloor}……${pg.remainder} ⇒ 至少有 ${pg.atLeastMaxInOne} ${pg.itemName}在同一${pg.drawerName}！`
            : `最不利原则：先平均分铺底，余数再分散各加 1`
        }
        position={[0, 1.18, -1.15]}
        bgColor={sample.formulaLocked ? '#047857' : '#0f172a'}
        textColor="#ffffff"
        borderColor={sample.formulaLocked ? '#6ee7b7' : '#38bdf8'}
        worldHeight={0.25}
      />
    </group>
  );
};

/* ============================================================================
 * Sub-Scene 3: Cycle Remainder Lamps & Composite Prime Factorization Tree
 * ============================================================================ */

const PrimeCycleModScene: React.FC<{
  solution: PiePigeonholeSolution;
  sample: PiePigeonholeSample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const spPhase = spotlight?.phase ?? 'holding';

  if (solution.cycleDetail) {
    const cd = solution.cycleDetail;
    const T = cd.periodLength;
    const showCount = Math.min(cd.targetIndexN, 28);
    const cols = T;
    const rows = Math.ceil(showCount / cols);
    const pitchX = 0.68;
    const pitchZ = 0.56;
    const startX = -((cols - 1) * pitchX) / 2;
    const startZ = -((rows - 1) * pitchZ) / 2 + 0.15;

    return (
      <group>
        {Array.from({ length: showCount }).map((_, i) => {
          const itemNum = i === showCount - 1 ? cd.targetIndexN : i + 1;
          const cycIdx = (itemNum - 1) % T;
          const item = cd.cycleItems[cycIdx];
          const r = Math.floor(i / cols);
          const c = i % cols;
          const isTarget = i === showCount - 1;
          const appear = clamp(sample.cycleGroupRevealRatio * 1.25 - (i / showCount) * 0.4, 0.2, 1);

          return (
            <group
              key={`lamp_${i}`}
              position={[startX + c * pitchX, 0.14 * appear, startZ + r * pitchZ]}
            >
              <mesh castShadow>
                <sphereGeometry args={[isTarget ? 0.24 : 0.18, 20, 20]} />
                <meshStandardMaterial color={item.color} roughness={0.25} />
              </mesh>
              {isTarget && sample.formulaLocked && (
                <>
                  <FlashDisc position={[0, -0.1, 0]} radius={0.38} tone="ok" phase={spPhase} />
                  <SpriteBadge
                    text={`第${cd.targetIndexN}个:${cd.landedLabel}`}
                    position={[0, 0.42, 0]}
                    bgColor="#047857"
                    textColor="#ffffff"
                    borderColor="#6ee7b7"
                    worldHeight={0.23}
                  />
                </>
              )}
            </group>
          );
        })}

        <SpriteBadge
          text={
            sample.formulaLocked
              ? `${cd.targetIndexN} ÷ ${cd.periodLength} = ${cd.fullGroups}组 …… ${cd.remainder} → ${cd.landedLabel}`
              : `每 ${cd.periodLength} 个一组循环排列 · 求第 ${cd.targetIndexN} 个`
          }
          position={[0, 1.05, -1.35]}
          bgColor={sample.formulaLocked ? '#047857' : '#0f172a'}
          textColor="#ffffff"
          borderColor={sample.formulaLocked ? '#6ee7b7' : '#38bdf8'}
          worldHeight={0.25}
        />
      </group>
    );
  }

  // Prime Factorization 3D Block Tree
  const pr = solution.primeDetail!;
  const splitT = sample.factorSplitLevelRatio;
  const factors = pr.primeFactors;
  const count = factors.length;
  const pitchX = clamp(3.8 / Math.max(count, 1), 0.65, 1.15);
  const startX = -((count - 1) * pitchX) / 2;

  return (
    <group>
      {/* Top Composite Integer Block */}
      <group position={[0, 1.32, -0.35]}>
        <mesh castShadow>
          <boxGeometry args={[1.35, 0.42, 0.58]} />
          <meshStandardMaterial color="#1e40af" roughness={0.32} />
          <Edges color="#1e3a8a" threshold={15} />
        </mesh>
        <SpriteBadge
          text={`合数 ${pr.compositeNumber}`}
          position={[0, 0.38, 0]}
          bgColor="#eff6ff"
          textColor="#1e40af"
          borderColor="#3b82f6"
          worldHeight={0.23}
        />
      </group>

      {/* Prime Factor Blocks Splitting Out & Branch Lines */}
      {factors.map((pf, idx) => {
        const tx = startX + idx * pitchX;
        const cx = lerp(0, tx, splitT);
        const cy = lerp(1.1, 0.24, splitT);
        const pfColor =
          pf === 2 ? '#10b981' : pf === 3 ? '#f59e0b' : pf === 5 ? '#8b5cf6' : '#ef4444';

        return (
          <group key={`pf_${idx}`}>
            {splitT > 0.15 && (
              <Line
                points={[
                  [0, 1.1, -0.35],
                  [cx, cy + 0.18, 0.25 * splitT],
                ]}
                color="#64748b"
                lineWidth={2.2}
              />
            )}
            <group position={[cx, cy, 0.25 * splitT]}>
              <mesh castShadow receiveShadow>
                <boxGeometry args={[0.58, 0.38, 0.58]} />
                <meshStandardMaterial color={pfColor} roughness={0.3} />
                <Edges color="#0f172a" threshold={15} />
              </mesh>
              <SpriteBadge
                text={`质数 ${pf}`}
                position={[0, 0.34, 0]}
                bgColor="#ffffff"
                textColor="#0f172a"
                borderColor={pfColor}
                worldHeight={0.21}
              />
            </group>
          </group>
        );
      })}

      <SpriteBadge
        text={sample.formulaLocked ? pr.factorExpression : `短除拆解合数 ${pr.compositeNumber}`}
        position={[0, 0.85, 1.15]}
        bgColor={sample.formulaLocked ? '#047857' : '#0f172a'}
        textColor="#ffffff"
        borderColor="#6ee7b7"
        worldHeight={0.25}
      />
    </group>
  );
};

/* ============================================================================
 * Main Exported Stage: PiePigeonholeStage (Engine 16: PIE_PIGEONHOLE_3D)
 * ============================================================================ */

export const PiePigeonholeStage: React.FC<PiePigeonholeStageProps> = ({
  params,
  solution: externalSolution,
  progress,
  onProgressChange,
  onChangeParams,
  onParamsChange,
  cameraPreset,
  show2DOverlay = true,
  revealVerdict = false,
  allowOrbitTouch,
  spotlight,
  explainMode = false,
}) => {
  const [localParams, setLocalParams] = useState<PiePigeonholeParams>(params);

  useEffect(() => {
    setLocalParams(params);
  }, [params]);

  const emitChange = onChangeParams ?? onParamsChange;
  const activeParams = emitChange ? params : localParams;

  const activeSolution = useMemo(() => {
    if (emitChange && externalSolution) return externalSolution;
    if (!emitChange && localParams === params && externalSolution) return externalSolution;
    return solvePiePigeonhole(activeParams);
  }, [activeParams, emitChange, externalSolution, localParams, params]);

  const sample = useMemo(
    () => samplePiePigeonhole(activeParams, activeSolution, progress),
    [activeParams, activeSolution, progress]
  );

  const updateParams = (next: PiePigeonholeParams, resetProg?: number) => {
    if (emitChange) {
      emitChange(next);
    } else {
      setLocalParams(next);
    }
    if (resetProg !== undefined) {
      onProgressChange(resetProg);
    }
  };

  const topPos: [number, number, number] = [0, 6.2, 0.4];
  const isoPos: [number, number, number] = [0.25, 4.2, 4.8];
  const sidePos: [number, number, number] = [0, 1.85, 5.4];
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
      {/* Top Floating Dual Capsule HUD */}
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
            background: 'rgba(15, 23, 42, 0.86)',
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
          🥧 {sample.phaseLabel}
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
            : activeSolution.mode === 'pigeonhole_drawer' && activeSolution.pigeonholeDetail
              ? `${activeSolution.pigeonholeDetail.totalItems} ${activeSolution.pigeonholeDetail.itemName}放进 ${activeSolution.pigeonholeDetail.drawerCount} 个${activeSolution.pigeonholeDetail.drawerName}`
              : activeSolution.mode === 'sector_pie_chart' && activeSolution.pieDetail
                ? `已知${activeSolution.pieDetail.knownSlice.label} ${formatNumber(activeSolution.pieDetail.knownSlice.pct)}% = ${formatNumber(activeSolution.pieDetail.knownSlice.count)}${activeSolution.pieDetail.unitLabel}`
                : activeSolution.cycleDetail
                  ? `周期 ${activeSolution.cycleDetail.periodLength} · 求第 ${activeSolution.cycleDetail.targetIndexN} 个`
                  : activeSolution.primeDetail
                    ? `待分解合数 ${activeSolution.primeDetail.compositeNumber}`
                    : '周期余数与质因数拆解'}
        </span>
      </div>

      {/* Fixed 236px Bright Popbook 3D Viewport */}
      <div style={{ width: '100%', height: 236, touchAction: touchActionStyle }}>
        <Canvas
          shadows
          style={{ touchAction: touchActionStyle }}
          camera={{ position: initialCamPos, fov: 40, near: 0.1, far: 60 }}
          dpr={[1, 2]}
        >
          <color attach="background" args={['#eef2f6']} />
          <ambientLight intensity={0.88} />
          <directionalLight position={[5, 10, 6]} intensity={0.96} castShadow />
          <directionalLight position={[-4, 5, -3]} intensity={0.35} />

          <CameraRig
            preset={cameraPreset}
            topPos={topPos}
            isoPos={isoPos}
            sidePos={sidePos}
            lookAt={[0, 0.35, 0]}
            minDistance={2.8}
            maxDistance={15}
            allowOrbitTouch={allowOrbitTouch}
          />

          <mesh position={[0, -0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[12, 8]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.92} side={THREE.DoubleSide} />
          </mesh>

          {activeSolution.mode === 'sector_pie_chart' && (
            <SectorPieChartScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}
          {activeSolution.mode === 'pigeonhole_drawer' && (
            <PigeonholeDrawerScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}
          {activeSolution.mode === 'prime_cycle_mod' && (
            <PrimeCycleModScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}
        </Canvas>
      </div>

      {/* 2D Formula & Summary Card */}
      {show2DOverlay && (
        <div
          style={{
            padding: '8px 12px',
            background: '#f8fafc',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
          }}
        >
          <div
            style={{
              background: '#eff6ff',
              border: '1px solid #bfdbfe',
              borderRadius: 7,
              padding: '5px 9px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 8,
              fontSize: 11,
              fontWeight: 800,
              color: '#1e40af',
            }}
          >
            <span>
              {activeSolution.mode === 'sector_pie_chart'
                ? '📊 扇形统计图量率反求与圆心角卡'
                : activeSolution.mode === 'pigeonhole_drawer'
                  ? '🕊️ 鸽巢原理（抽屉问题）最不利铺底卡'
                  : '🔢 周期余数定位与短除质因数卡'}
            </span>
            <span style={{ color: '#047857' }}>
              {showConclusionCapsule ? activeSolution.summaryText : '按步骤观察推演'}
            </span>
          </div>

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

      {/* Explore Controls (Hidden in explainMode) */}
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
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: '#475569' }}>专题预设：</span>
            {(
              [
                { key: 'sports_sector_pie', label: '扇形统计图' },
                { key: 'sports_pie_with_dual_bars', label: '扇形+复式条形' },
                { key: 'books_7_in_3_drawers', label: '7本书放3抽屉' },
                { key: 'pigeons_11_in_4_cages', label: '11鸽飞4笼(防错!)' },
                { key: 'lamps_cycle_26th', label: '彩灯周期第26盏' },
                { key: 'prime_factors_24', label: '质因数分解(24)' },
              ] as const
            ).map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => updateParams(DEFAULT_PIE_PIGEONHOLE_PRESETS[p.key], 0)}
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
              { label: '看题', val: 0 },
              { label: '铺底/展开', val: 0.54 },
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
                  background: Math.abs(progress - m.val) < 0.06 ? '#2563eb' : '#f8fafc',
                  color: Math.abs(progress - m.val) < 0.06 ? '#ffffff' : '#475569',
                  cursor: 'pointer',
                }}
              >
                {m.label}
              </button>
            ))}
          </div>

          {activeParams.mode === 'pigeonhole_drawer' && activeSolution.pigeonholeDetail && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
                gap: 8,
                fontSize: 11,
              }}
            >
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>物品数({activeSolution.pigeonholeDetail.totalItems})</span>
                <input
                  type="range"
                  min={3}
                  max={19}
                  value={activeSolution.pigeonholeDetail.totalItems}
                  onChange={(e) =>
                    updateParams({ ...activeParams, totalItems: parseInt(e.target.value, 10) })
                  }
                  style={{ flex: 1 }}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>抽屉数({activeSolution.pigeonholeDetail.drawerCount})</span>
                <input
                  type="range"
                  min={2}
                  max={5}
                  value={activeSolution.pigeonholeDetail.drawerCount}
                  onChange={(e) =>
                    updateParams({ ...activeParams, drawerCount: parseInt(e.target.value, 10) })
                  }
                  style={{ flex: 1 }}
                />
              </label>
            </div>
          )}

          {activeParams.mode === 'prime_cycle_mod' && activeSolution.primeDetail && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, color: '#334155' }}>
              <span>合数积木({activeSolution.primeDetail.compositeNumber})</span>
              <input
                type="range"
                min={6}
                max={72}
                value={activeSolution.primeDetail.compositeNumber}
                onChange={(e) =>
                  updateParams({ ...activeParams, compositeNumber: parseInt(e.target.value, 10) })
                }
                style={{ flex: 1 }}
              />
            </label>
          )}
        </div>
      )}
    </div>
  );
};

export default PiePigeonholeStage;
