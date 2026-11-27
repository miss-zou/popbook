import React, { useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Edges, Line } from '@react-three/drei';
import * as THREE from 'three';
import { CameraPreset, SolutionStep, StageSpotlight } from '../core/schema';
import { formatNumber } from '../core/numberAlgebraSolvers';
import {
  ClockTimeMoneyParams,
  ClockTimeMoneySample,
  ClockTimeMoneySolution,
  DEFAULT_CLOCK_TIME_MONEY_PRESETS,
  sampleClockTimeMoney,
  solveClockTimeMoney,
} from '../core/curriculumCompleteSolvers';
import { CameraRig } from './CameraRig';
import { FlashDisc, FlashMesh, FlashRibbon } from './Spotlight';
import { SpriteBadge } from './SpriteBadge';

export interface ClockMoneyStageProps {
  params: ClockTimeMoneyParams;
  solution?: ClockTimeMoneySolution;
  progress: number;
  onProgressChange: (next: number) => void;
  onChangeParams?: (next: ClockTimeMoneyParams) => void;
  onParamsChange?: (next: ClockTimeMoneyParams) => void;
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

/** Convert clockwise clock degrees (0° = 12 o'clock, 90° = 3 o'clock) into XZ plane [x, z] where 12 o'clock = -Z, 3 o'clock = +X */
function clockDegToXZ(degClockwise: number, radius: number): [number, number] {
  const rad = (degClockwise * Math.PI) / 180;
  return [Math.sin(rad) * radius, -Math.cos(rad) * radius];
}

/* ============================================================================
 * Sub-Scene 1: 3D Geared Analog Clock (1:12 Gear Ratio + Swept Elapsed Sector / Angle)
 * ============================================================================ */

const ClockElapsedScene: React.FC<{
  solution: ClockTimeMoneySolution;
  sample: ClockTimeMoneySample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const cd = solution.clockDetail!;
  const spPhase = spotlight?.phase ?? 'holding';
  const clockR = 1.68;
  const dialY = 0.16;

  // Build swept translucent sector geometry + outer arc polyline + bisector badge anchor
  const sectorData = useMemo(() => {
    let startClockDeg = cd.startMinuteDeg;
    let spanDeg = sample.sweptSectorDeg;

    if (cd.variant === 'hands_angle') {
      if (sample.angleCaliperRatio <= 0.02) return null;
      const hDeg = sample.currentHourDeg;
      const mDeg = sample.currentMinuteDeg;
      const rawDiff = (((mDeg - hDeg) % 360) + 360) % 360;
      if (rawDiff <= 180) {
        startClockDeg = hDeg;
        spanDeg = rawDiff * sample.angleCaliperRatio;
      } else {
        startClockDeg = mDeg;
        spanDeg = (360 - rawDiff) * sample.angleCaliperRatio;
      }
    }

    const clampedSpan = clamp(spanDeg, 0, 359.5);
    if (clampedSpan < 0.8) return null;

    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    const segs = Math.max(16, Math.ceil(clampedSpan / 4));
    const secR = cd.variant === 'hands_angle' ? clockR * 0.64 : clockR * 0.82;
    const arcPoints: [number, number, number][] = [];
    for (let i = 0; i <= segs; i++) {
      const cDeg = startClockDeg + (clampedSpan * i) / segs;
      const rad = (cDeg * Math.PI) / 180;
      // After rotation [-PI/2, 0, 0], local (x, y, 0) -> world (x, 0, -y).
      // Since 12 o'clock is (0, 0, -secR), x = sin(rad)*secR, y = cos(rad)*secR!
      shape.lineTo(Math.sin(rad) * secR, Math.cos(rad) * secR);
      const [ax, az] = clockDegToXZ(cDeg, secR);
      arcPoints.push([ax, dialY + 0.072, az]);
    }
    shape.closePath();
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.042, bevelEnabled: false });

    const midDeg = startClockDeg + clampedSpan * 0.5;
    const badgeR = cd.variant === 'hands_angle' ? clockR * 0.46 : clockR * 0.5;
    const [bx, bz] = clockDegToXZ(midDeg, badgeR);

    return {
      geometry,
      arcPoints,
      clampedSpan,
      badgePos: [bx, dialY + 0.14, bz] as [number, number, number],
    };
  }, [
    cd.variant,
    cd.startMinuteDeg,
    sample.sweptSectorDeg,
    sample.currentHourDeg,
    sample.currentMinuteDeg,
    sample.angleCaliperRatio,
    clockR,
  ]);

  useEffect(() => {
    return () => {
      sectorData?.geometry.dispose();
    };
  }, [sectorData]);

  const hourRotY = -(sample.currentHourDeg * Math.PI) / 180;
  const minRotY = -(sample.currentMinuteDeg * Math.PI) / 180;

  // Base whole-hour reference ray & Step-2 blue linkage arc in hands_angle mode (e.g. 3 o'clock = 90° -> 105°)
  const baseHourDeg = (cd.startHour % 12) * 30;
  const hourExtraWalkSoFar = Math.max(0, sample.currentHourDeg - baseHourDeg);

  const baseHourRefPoints = useMemo(() => {
    if (cd.variant !== 'hands_angle' || cd.startMinute === 0) return null;
    const [rx, rz] = clockDegToXZ(baseHourDeg, clockR * 0.64);
    return [
      [0, dialY + 0.032, 0] as [number, number, number],
      [rx, dialY + 0.032, rz] as [number, number, number],
    ];
  }, [cd.variant, cd.startMinute, baseHourDeg, clockR]);

  const hourLinkageArcPoints = useMemo(() => {
    if (cd.variant !== 'hands_angle' || hourExtraWalkSoFar < 0.8) return null;
    const segs = 12;
    const arcR = clockR * 0.44;
    const pts: [number, number, number][] = [];
    for (let i = 0; i <= segs; i++) {
      const deg = baseHourDeg + (hourExtraWalkSoFar * i) / segs;
      const [ax, az] = clockDegToXZ(deg, arcR);
      pts.push([ax, dialY + 0.075, az]);
    }
    return pts;
  }, [cd.variant, baseHourDeg, hourExtraWalkSoFar, clockR]);

  return (
    <group position={[0, 0.42, 0]} rotation={[0.12, 0, 0]}>
      {/* Outer Navy Clock Case */}
      <mesh position={[0, dialY * 0.5, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[clockR + 0.14, clockR + 0.18, dialY, 48]} />
        <meshStandardMaterial color="#1e3a8a" roughness={0.35} />
        <Edges color="#0f172a" threshold={25} />
      </mesh>

      {/* Warm Ivory Clock Face */}
      <mesh position={[0, dialY + 0.005, 0]} receiveShadow>
        <cylinderGeometry args={[clockR, clockR, 0.02, 48]} />
        <meshStandardMaterial color="#fffbeb" roughness={0.55} />
      </mesh>

      {/* 60 Minute & 12 Major Hour Ticks */}
      {Array.from({ length: 60 }).map((_, i) => {
        const isHour = i % 5 === 0;
        const deg = i * 6;
        const innerR = isHour ? clockR - 0.2 : clockR - 0.1;
        const outerR = clockR - 0.03;
        const [x1, z1] = clockDegToXZ(deg, innerR);
        const [x2, z2] = clockDegToXZ(deg, outerR);
        return (
          <Line
            key={`tk_${i}`}
            points={[
              [x1, dialY + 0.022, z1],
              [x2, dialY + 0.022, z2],
            ]}
            color={isHour ? '#0f172a' : '#94a3b8'}
            lineWidth={isHour ? 2.6 : 1.1}
          />
        );
      })}

      {/* 1 ~ 12 Crisp Clock Numerals */}
      {Array.from({ length: 12 }).map((_, idx) => {
        const num = idx + 1;
        const [nx, nz] = clockDegToXZ(num * 30, clockR - 0.4);
        return (
          <SpriteBadge
            key={`num_${num}`}
            text={`${num}`}
            variant="circle"
            position={[nx, dialY + 0.06, nz]}
            bgColor={num % 3 === 0 ? '#dbeafe' : '#ffffff'}
            textColor="#0f172a"
            borderColor={num % 3 === 0 ? '#2563eb' : '#cbd5e1'}
            worldHeight={0.24}
          />
        );
      })}

      {/* Subtle Whole-Hour Reference Ray & Step-2 Blue Linkage Arc for Hands Angle (e.g., 90° -> 105°) */}
      {baseHourRefPoints && hourExtraWalkSoFar >= 0.8 && (
        <Line
          points={baseHourRefPoints}
          color="#64748b"
          lineWidth={1.8}
          dashed
          dashSize={0.09}
          gapSize={0.07}
        />
      )}
      {hourLinkageArcPoints && (
        <Line
          points={hourLinkageArcPoints}
          color="#2563eb"
          lineWidth={3.2}
        />
      )}
      {cd.variant === 'hands_angle' &&
        hourExtraWalkSoFar >= 2 &&
        sample.angleCaliperRatio <= 0.02 && (
          <SpriteBadge
            text={`+${Math.round(hourExtraWalkSoFar)}°`}
            position={[
              clockDegToXZ(baseHourDeg + hourExtraWalkSoFar * 0.5, clockR * 0.56)[0],
              dialY + 0.14,
              clockDegToXZ(baseHourDeg + hourExtraWalkSoFar * 0.5, clockR * 0.56)[1],
            ]}
            bgColor="#eff6ff"
            textColor="#1d4ed8"
            borderColor="#2563eb"
            worldHeight={0.21}
          />
        )}

      {/* Swept Elapsed Sector (Green) or Hands Angle Wedge (Amber) + Crisp Outer Arc */}
      {sectorData && (
        <>
          <mesh
            geometry={sectorData.geometry}
            position={[0, dialY + 0.024, 0]}
            rotation={[-Math.PI / 2, 0, 0]}
          >
            <meshStandardMaterial
              color={cd.variant === 'hands_angle' ? '#f59e0b' : '#10b981'}
              transparent
              opacity={0.44}
              roughness={0.25}
            />
          </mesh>
          <Line
            points={sectorData.arcPoints}
            color={cd.variant === 'hands_angle' ? '#d97706' : '#059669'}
            lineWidth={3}
          />
        </>
      )}

      {/* Ghost Start Minute Hand Reference for Elapsed Time */}
      {cd.variant === 'elapsed_span' && sample.sweptSectorDeg > 3 && (
        <group
          position={[0, dialY + 0.03, 0]}
          rotation={[0, -(cd.startMinuteDeg * Math.PI) / 180, 0]}
        >
          <mesh position={[0, 0, -clockR * 0.36]}>
            <boxGeometry args={[0.05, 0.02, clockR * 0.72]} />
            <meshStandardMaterial color="#94a3b8" transparent opacity={0.55} />
          </mesh>
        </group>
      )}

      {/* Short Thick Royal-Blue Hour Hand (1:12 Gear Ratio) */}
      <group position={[0, dialY + 0.08, 0]} rotation={[0, hourRotY, 0]}>
        <mesh position={[0, 0, -clockR * 0.25]} castShadow>
          <boxGeometry args={[0.13, 0.055, clockR * 0.56]} />
          <meshStandardMaterial color="#1d4ed8" roughness={0.28} />
          <Edges color="#1e3a8a" threshold={15} />
        </mesh>
      </group>

      {/* Long Slender Orange Minute Hand */}
      <group position={[0, dialY + 0.13, 0]} rotation={[0, minRotY, 0]}>
        <mesh position={[0, 0, -clockR * 0.39]} castShadow>
          <boxGeometry args={[0.075, 0.045, clockR * 0.84]} />
          <meshStandardMaterial color="#ea580c" roughness={0.28} />
          <Edges color="#9a3412" threshold={15} />
        </mesh>
      </group>

      {/* Central Brass Gear Pin */}
      <mesh position={[0, dialY + 0.16, 0]} castShadow>
        <cylinderGeometry args={[0.12, 0.12, 0.09, 24]} />
        <meshStandardMaterial color="#f59e0b" roughness={0.25} metalness={0.35} />
        <Edges color="#92400e" threshold={20} />
      </mesh>

      {Boolean(spotlight?.walked || spotlight?.event) && (
        <FlashDisc
          position={[0, dialY + 0.02, 0]}
          radius={clockR + 0.18}
          tone={spotlight?.tone ?? 'ok'}
          phase={spPhase}
        />
      )}

      {/* On-Dial Bisector Callout Badge (Never clips outer rim or collides with top HUD) */}
      {sectorData && sectorData.clampedSpan >= 10 && (
        <SpriteBadge
          text={
            cd.variant === 'hands_angle'
              ? `${formatNumber(
                  sample.angleCaliperRatio > 0.92
                    ? cd.acuteOrObtuseAngleDeg
                    : Math.round(sectorData.clampedSpan)
                )}°`
              : `${Math.round(sample.currentElapsedMinutes)}分`
          }
          position={sectorData.badgePos}
          bgColor={cd.variant === 'hands_angle' ? '#fef3c7' : '#ecfdf5'}
          textColor={cd.variant === 'hands_angle' ? '#92400e' : '#065f46'}
          borderColor={cd.variant === 'hands_angle' ? '#d97706' : '#10b981'}
          worldHeight={0.23}
        />
      )}
    </group>
  );
};

/* ============================================================================
 * Sub-Scene 2A: 3D RMB Cash Register & Make-Change Desk
 * ============================================================================ */

const MoneyCashScene: React.FC<{
  solution: ClockTimeMoneySolution;
  sample: ClockTimeMoneySample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const md = solution.moneyDetail!;
  const spPhase = spotlight?.phase ?? 'holding';

  const splitActive = md.needsBorrowOneYuan && sample.borrowSplitRatio > 0.12;
  const changeVis = sample.changeReturnRatio;

  return (
    <group>
      {/* Left Zone: Book / Goods Stand */}
      <group position={[-1.95, 0.28, -0.35]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.92, 0.52, 0.68]} />
          <meshStandardMaterial color="#3b82f6" roughness={0.35} />
          <Edges color="#1e3a8a" threshold={15} />
        </mesh>
        <SpriteBadge
          text={`${md.itemTitle}`}
          position={[0, 0.52, 0]}
          bgColor="#eff6ff"
          textColor="#1e40af"
          borderColor="#3b82f6"
          worldHeight={0.21}
        />
        <SpriteBadge
          text={`标价 ${md.priceYuan}元${md.priceJiao > 0 ? `${md.priceJiao}角` : ''}`}
          position={[0, 0.26, 0.42]}
          bgColor="#dc2626"
          textColor="#ffffff"
          borderColor="#fecaca"
          worldHeight={0.23}
        />
      </group>

      {/* Center Zone: Paid Banknotes + 1-Yuan-into-10-Jiao Split Tray */}
      <group position={[0, 0, -0.35]}>
        {md.paidItems.slice(0, 4).map((item, idx) => {
          const slideZ = lerp(0.85, 0, sample.paySlideRatio);
          return (
            <group
              key={`paid_${item.label}_${idx}`}
              position={[-0.35 + idx * 0.42, 0.08 + idx * 0.05, slideZ]}
            >
              <mesh castShadow receiveShadow>
                <boxGeometry args={[1.15, 0.07, 0.58]} />
                <meshStandardMaterial
                  color={item.color}
                  roughness={0.36}
                  transparent={splitActive}
                  opacity={splitActive ? 0.55 : 1}
                />
                <Edges color={item.edgeColor} threshold={15} />
              </mesh>
              <SpriteBadge
                text={
                  splitActive && idx === 0
                    ? `拆成 ${md.borrowedYuanLeft}元 + 10角`
                    : `实付 ${item.label}${item.count > 1 ? `×${item.count}` : ''}`
                }
                position={[0, 0.24, 0]}
                bgColor="#fffbeb"
                textColor="#92400e"
                borderColor="#f59e0b"
                worldHeight={0.21}
              />
            </group>
          );
        })}

        {/* 10 Shiny 1-Jiao Silver Coins laid out when borrowing 1 Yuan = 10 Jiao */}
        {splitActive && (
          <group position={[0.15, 0.06, 0.62]}>
            {Array.from({ length: 10 }).map((_, cIdx) => {
              const col = cIdx % 5;
              const row = Math.floor(cIdx / 5);
              const isSpent = cIdx < md.priceJiao && changeVis > 0.35;
              return (
                <mesh
                  key={`jiao_coin_${cIdx}`}
                  position={[(col - 2) * 0.32, 0.04, (row - 0.5) * 0.32]}
                  castShadow
                >
                  <cylinderGeometry args={[0.13, 0.13, 0.05, 20]} />
                  <meshStandardMaterial
                    color={isSpent ? '#94a3b8' : '#fbbf24'}
                    roughness={0.25}
                    metalness={0.35}
                    transparent={isSpent}
                    opacity={isSpent ? 0.32 : 1}
                  />
                  <Edges color="#475569" threshold={20} />
                </mesh>
              );
            })}
            <SpriteBadge
              text={`1元 = 10角（减 ${md.priceJiao}角 剩 ${md.changeJiao}角）`}
              position={[0, 0.34, 0.28]}
              bgColor="#fef3c7"
              textColor="#92400e"
              borderColor="#f59e0b"
              worldHeight={0.2}
            />
          </group>
        )}
      </group>

      {/* Right Zone: Returned Change Tray (Bills + Gold/Silver Coins) */}
      {changeVis > 0.05 && (
        <group position={[1.88, lerp(0.4, 0.06, changeVis), 0.15]}>
          <mesh position={[0, 0.02, 0]} receiveShadow>
            <boxGeometry args={[1.55, 0.04, 1.35]} />
            <meshStandardMaterial color="#dcfce7" roughness={0.6} />
            <Edges color="#10b981" threshold={15} />
          </mesh>

          {md.changeItems.map((ci, idx) => {
            const zOff = -0.36 + idx * 0.34;
            return ci.kind === 'bill' ? (
              <group key={`chg_${ci.label}`} position={[0, 0.09 + idx * 0.04, zOff]}>
                <mesh castShadow>
                  <boxGeometry args={[0.96, 0.06, 0.46]} />
                  <meshStandardMaterial color={ci.color} roughness={0.35} />
                  <Edges color={ci.edgeColor} threshold={15} />
                </mesh>
                <SpriteBadge
                  text={`${ci.label}×${ci.count}`}
                  position={[0, 0.2, 0]}
                  bgColor="#ecfdf5"
                  textColor="#065f46"
                  borderColor="#10b981"
                  worldHeight={0.19}
                />
              </group>
            ) : (
              <group key={`chg_${ci.label}`} position={[0, 0.08, zOff]}>
                {Array.from({ length: Math.min(ci.count, 4) }).map((_, k) => (
                  <mesh
                    key={k}
                    position={[(k - (Math.min(ci.count, 4) - 1) / 2) * 0.3, 0.03, 0]}
                    castShadow
                  >
                    <cylinderGeometry args={[0.13, 0.13, 0.055, 22]} />
                    <meshStandardMaterial
                      color={ci.color}
                      roughness={0.25}
                      metalness={0.4}
                    />
                    <Edges color={ci.edgeColor} threshold={20} />
                  </mesh>
                ))}
                <SpriteBadge
                  text={`${ci.label}×${ci.count}`}
                  position={[0, 0.24, 0]}
                  bgColor="#fffbeb"
                  textColor="#92400e"
                  borderColor="#f59e0b"
                  worldHeight={0.19}
                />
              </group>
            );
          })}

          {Boolean(spotlight?.event) && (
            <FlashMesh
              tone="ok"
              phase={spPhase}
              position={[0, 0.12, 0]}
              maxOpacity={0.55}
            >
              <boxGeometry args={[1.65, 0.26, 1.45]} />
            </FlashMesh>
          )}

          <SpriteBadge
            text={solution.summaryText}
            position={[0, 0.62, -0.3]}
            bgColor="#047857"
            textColor="#ffffff"
            borderColor="#6ee7b7"
            worldHeight={0.24}
          />
        </group>
      )}
    </group>
  );
};

/* ============================================================================
 * Sub-Scene 2B: 3D Mass & Length Unit Rate Staircase (吨/千克/克 & 米/分米/厘米/毫米)
 * ============================================================================ */

const UnitLadderScene: React.FC<{
  solution: ClockTimeMoneySolution;
  sample: ClockTimeMoneySample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const ld = solution.ladderDetail!;
  const spPhase = spotlight?.phase ?? 'holding';
  const count = ld.stepLabels.length;
  const stepW = 1.12;
  const pitchX = 1.28;
  const startX = -((count - 1) * pitchX) / 2;

  const stepPos = (idx: number): [number, number, number] => {
    // Higher unit on the left & taller; smaller unit on the right & lower
    const h = (count - idx) * 0.36 + 0.12;
    return [startX + idx * pitchX, h, 0];
  };

  const [fx, fy] = stepPos(ld.fromIndex);
  const [tx, ty] = stepPos(ld.toIndex);
  const hopT = sample.ladderHopRatio;
  const ballX = lerp(fx, tx, hopT);
  const ballY = lerp(fy, ty, hopT) + 0.22 + Math.sin(hopT * Math.PI) * 0.68;

  const stepPalette = ['#2563eb', '#059669', '#d97706', '#7c3aed'];

  return (
    <group>
      {ld.stepLabels.map((lbl, idx) => {
        const [sx, sh] = stepPos(idx);
        const isEndpoint = idx === ld.fromIndex || idx === ld.toIndex;
        return (
          <group key={lbl} position={[sx, sh / 2, 0]}>
            <mesh castShadow receiveShadow>
              <boxGeometry args={[stepW, sh, 1.05]} />
              <meshStandardMaterial
                color={stepPalette[idx % stepPalette.length]}
                roughness={0.34}
                opacity={isEndpoint ? 1 : 0.78}
                transparent={!isEndpoint}
              />
              <Edges color="#0f172a" threshold={15} />
            </mesh>
            <SpriteBadge
              text={lbl}
              position={[0, sh / 2 + 0.18, 0.38]}
              bgColor={isEndpoint ? '#fef3c7' : '#ffffff'}
              textColor={isEndpoint ? '#92400e' : '#0f172a'}
              borderColor={isEndpoint ? '#f59e0b' : '#cbd5e1'}
              worldHeight={0.23}
            />
          </group>
        );
      })}

      {/* Hopping Conversion Ball */}
      <mesh position={[ballX, ballY, 0]} castShadow>
        <sphereGeometry args={[0.19, 24, 24]} />
        <meshStandardMaterial color="#ef4444" roughness={0.22} />
      </mesh>

      <SpriteBadge
        text={
          hopT > 0.85
            ? `${formatNumber(ld.outputValue)} ${ld.toUnit}`
            : hopT > 0.2
              ? `${ld.hops > 0 ? '×' : '÷'} ${ld.multiplierOrDivisor}`
              : `${formatNumber(ld.inputValue)} ${ld.fromUnit}`
        }
        position={[ballX, ballY + 0.34, 0]}
        bgColor="#0f172a"
        textColor="#ffffff"
        borderColor="#38bdf8"
        worldHeight={0.25}
      />

      {Boolean(spotlight?.walked || spotlight?.event) && (
        <FlashRibbon
          x1={fx}
          x2={tx}
          y={0.04}
          z={0}
          widthZ={1.25}
          tone={spotlight?.tone ?? 'ok'}
          phase={spPhase}
        />
      )}
    </group>
  );
};

/* ============================================================================
 * Main Exported Stage: ClockMoneyStage (Engine 14: CLOCK_TIME_MONEY_3D)
 * ============================================================================ */

export const ClockMoneyStage: React.FC<ClockMoneyStageProps> = ({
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
  const [localParams, setLocalParams] = useState<ClockTimeMoneyParams>(params);

  useEffect(() => {
    setLocalParams(params);
  }, [params]);

  const emitChange = onChangeParams ?? onParamsChange;
  const activeParams = emitChange ? params : localParams;

  const activeSolution = useMemo(() => {
    if (emitChange && externalSolution) return externalSolution;
    if (!emitChange && localParams === params && externalSolution) return externalSolution;
    return solveClockTimeMoney(activeParams);
  }, [activeParams, emitChange, externalSolution, localParams, params]);

  const sample = useMemo(
    () => sampleClockTimeMoney(activeParams, activeSolution, progress),
    [activeParams, activeSolution, progress]
  );

  const updateParams = (next: ClockTimeMoneyParams, resetProg?: number) => {
    if (emitChange) {
      emitChange(next);
    } else {
      setLocalParams(next);
    }
    if (resetProg !== undefined) {
      onProgressChange(resetProg);
    }
  };

  const isClockMode = activeSolution.mode === 'clock_elapsed';
  const topPos: [number, number, number] = isClockMode ? [0, 7.25, 0.74] : [0, 5.8, 0.5];
  const isoPos: [number, number, number] = isClockMode ? [0.25, 4.85, 5.15] : [0.2, 3.8, 4.5];
  const sidePos: [number, number, number] = isClockMode ? [0, 2.65, 5.95] : [0, 1.8, 5.2];
  const stageLookAt: [number, number, number] = isClockMode ? [0, 0.52, -0.08] : [0, 0.35, 0];
  const groundY = isClockMode ? -0.32 : -0.01;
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
          ⏰ {sample.phaseLabel}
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
            : activeSolution.mode === 'clock_elapsed'
              ? activeSolution.clockDetail?.variant === 'hands_angle'
                ? `目标时刻 ${activeSolution.clockDetail.startDigital}`
                : activeSolution.clockDetail?.variant === 'recognize_time'
                  ? '先看时针再数分针'
                  : `起点 ${activeSolution.clockDetail?.startDigital ?? ''} → 终点 ${activeSolution.clockDetail?.endDigital ?? ''}`
              : activeSolution.ladderDetail
                ? `换算 ${formatNumber(activeSolution.ladderDetail.inputValue)}${activeSolution.ladderDetail.fromUnit} → ? ${activeSolution.ladderDetail.toUnit}`
                : activeSolution.moneyDetail
                  ? `标价 ${activeSolution.moneyDetail.priceYuan}元${activeSolution.moneyDetail.priceJiao > 0 ? `${activeSolution.moneyDetail.priceJiao}角` : ''} · 付 ${activeSolution.moneyDetail.paidYuan}元`
                  : '1元 = 10角退位找零'}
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
          <directionalLight position={[5, 9, 6]} intensity={0.96} castShadow />
          <directionalLight position={[-4, 5, -3]} intensity={0.35} />

          <CameraRig
            preset={cameraPreset}
            topPos={topPos}
            isoPos={isoPos}
            sidePos={sidePos}
            lookAt={stageLookAt}
            minDistance={3.2}
            maxDistance={14}
            allowOrbitTouch={allowOrbitTouch}
          />

          <mesh position={[0, groundY, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[14, 10]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.92} side={THREE.DoubleSide} />
          </mesh>

          {activeSolution.mode === 'clock_elapsed' ? (
            <ClockElapsedScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          ) : activeSolution.ladderDetail ? (
            <UnitLadderScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          ) : (
            <MoneyCashScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}
        </Canvas>
      </div>

      {/* 2D Verification & Synced Equation Card */}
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
              {activeSolution.mode === 'clock_elapsed'
                ? activeSolution.clockDetail?.variant === 'hands_angle'
                  ? '🧭 钟面夹角尺（分针6°/分，时针0.5°/分）'
                  : '⏱️ 整点分段凑整时间轴'
                : activeSolution.ladderDetail
                  ? '🪜 常见量进率换算卡'
                  : '💴 人民币元角分退位算理卡'}
            </span>
            <span style={{ color: '#047857' }}>
              {showConclusionCapsule ? activeSolution.summaryText : '逐步联动推演'}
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
                { key: 'elapsed_840_to_925', label: '经过时间(8:40→9:25)' },
                { key: 'angle_330_75deg', label: '3:30夹角(75°)' },
                { key: 'recognize_745', label: '认识几时几分' },
                { key: 'book_change_20_minus_16_8', label: '付20元找零' },
                { key: 'ladder_mass_ton_kg', label: '吨↔千克↔克' },
                { key: 'ladder_length_m_cm', label: '米↔分米↔厘米' },
              ] as const
            ).map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => updateParams(DEFAULT_CLOCK_TIME_MONEY_PRESETS[p.key], 0)}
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
              演示进度：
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
              { label: '起始', val: 0 },
              { label: '拨针/拆元', val: 0.55 },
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

          {activeParams.mode === 'clock_elapsed' && activeSolution.clockDetail && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
                gap: 8,
                fontSize: 11,
              }}
            >
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>起始分({activeSolution.clockDetail.startMinute}分)</span>
                <input
                  type="range"
                  min={0}
                  max={55}
                  step={5}
                  value={activeSolution.clockDetail.startMinute}
                  onChange={(e) =>
                    updateParams({
                      ...activeParams,
                      startMinute: parseInt(e.target.value, 10),
                    })
                  }
                  style={{ flex: 1 }}
                />
              </label>
              {activeSolution.clockDetail.variant !== 'hands_angle' && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                  <span>结束分({activeSolution.clockDetail.endMinute}分)</span>
                  <input
                    type="range"
                    min={0}
                    max={55}
                    step={5}
                    value={activeSolution.clockDetail.endMinute}
                    onChange={(e) =>
                      updateParams({
                        ...activeParams,
                        endMinute: parseInt(e.target.value, 10),
                      })
                    }
                    style={{ flex: 1 }}
                  />
                </label>
              )}
            </div>
          )}

          {activeParams.mode === 'money_change' && activeSolution.moneyDetail && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
                gap: 8,
                fontSize: 11,
              }}
            >
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>标价({activeSolution.moneyDetail.priceYuan}元)</span>
                <input
                  type="range"
                  min={1}
                  max={19}
                  value={activeSolution.moneyDetail.priceYuan}
                  onChange={(e) =>
                    updateParams({
                      ...activeParams,
                      priceYuan: parseInt(e.target.value, 10),
                    })
                  }
                  style={{ flex: 1 }}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>零头({activeSolution.moneyDetail.priceJiao}角)</span>
                <input
                  type="range"
                  min={0}
                  max={9}
                  value={activeSolution.moneyDetail.priceJiao}
                  onChange={(e) =>
                    updateParams({
                      ...activeParams,
                      priceJiao: parseInt(e.target.value, 10),
                    })
                  }
                  style={{ flex: 1 }}
                />
              </label>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default ClockMoneyStage;
