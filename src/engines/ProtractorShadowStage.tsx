import React, { useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Edges, Line } from '@react-three/drei';
import * as THREE from 'three';
import { CameraPreset, SolutionStep, StageSpotlight } from '../core/schema';
import { formatNumber } from '../core/numberAlgebraSolvers';
import {
  CompositeShadowVariant,
  DEFAULT_PROTRACTOR_SHADOW_PRESETS,
  ProtractorShadowParams,
  ProtractorShadowSample,
  ProtractorShadowSolution,
  sampleProtractorShadow,
  solveProtractorShadow,
} from '../core/curriculumCompleteSolvers';
import { CameraRig } from './CameraRig';
import { FlashDisc, FlashRibbon } from './Spotlight';
import { SpriteBadge } from './SpriteBadge';

export interface ProtractorShadowStageProps {
  params: ProtractorShadowParams;
  solution?: ProtractorShadowSolution;
  progress: number;
  onProgressChange: (next: number) => void;
  onChangeParams?: (next: ProtractorShadowParams) => void;
  onParamsChange?: (next: ProtractorShadowParams) => void;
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

/* ============================================================================
 * Sub-Scene 1: 3D Translucent 180° Protractor & Perpendicular Distance Shortest
 * ============================================================================ */

const ProtractorMeasureScene: React.FC<{
  solution: ProtractorShadowSolution;
  sample: ProtractorShadowSample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const pd = solution.protractorDetail!;
  const spPhase = spotlight?.phase ?? 'holding';

  if (pd.variant === 'perp_shortest') {
    const px = 0;
    const pz = -1.35;
    const lineZ = 1.05;
    const dxOffsets = [-2.2, -1.1, 0, 1.35, 2.35];

    return (
      <group>
        {/* Base Target Line l */}
        <Line
          points={[
            [-3.2, 0.04, lineZ],
            [3.2, 0.04, lineZ],
          ]}
          color="#1e293b"
          lineWidth={3}
        />

        {/* Point P */}
        <mesh position={[px, 0.08, pz]} castShadow>
          <sphereGeometry args={[0.12, 20, 20]} />
          <meshStandardMaterial color="#dc2626" />
        </mesh>
        <SpriteBadge
          text="直线外一点 P"
          position={[px, 0.36, pz - 0.15]}
          bgColor="#0f172a"
          textColor="#ffffff"
          borderColor="#fca5a5"
          worldHeight={0.22}
        />

        {/* Slanted vs Perpendicular Segments */}
        {dxOffsets.map((dx, i) => {
          const isPerp = dx === 0;
          const len = pd.slantedLengthsCm[i] ?? pd.perpHeightCm;
          return (
            <group key={`seg_${i}`}>
              <Line
                points={[
                  [px, 0.05, pz],
                  [px + dx, 0.05, lineZ],
                ]}
                color={isPerp ? '#059669' : '#94a3b8'}
                lineWidth={isPerp ? 4 : 1.8}
              />
              {(isPerp || sample.vertexSnapRatio > 0.3) && (
                <SpriteBadge
                  text={
                    isPerp
                      ? sample.formulaLocked
                        ? `垂线段 ${formatNumber(len)}cm(最短!)`
                        : `垂线段 ${formatNumber(len)}cm`
                      : `${formatNumber(len)}cm`
                  }
                  position={[px + dx * 0.62, isPerp ? 0.28 : 0.16, lerp(pz, lineZ, 0.65)]}
                  bgColor={isPerp ? '#047857' : '#f8fafc'}
                  textColor={isPerp ? '#ffffff' : '#64748b'}
                  borderColor={isPerp ? '#6ee7b7' : '#cbd5e1'}
                  worldHeight={isPerp ? 0.24 : 0.18}
                />
              )}
            </group>
          );
        })}

        {/* Red Right-Angle Symbol at Foot O */}
        <Line
          points={[
            [0.24, 0.06, lineZ],
            [0.24, 0.06, lineZ - 0.24],
            [0, 0.06, lineZ - 0.24],
          ]}
          color="#dc2626"
          lineWidth={2.5}
        />

        {Boolean(spotlight?.event) && (
          <FlashDisc position={[0, 0.04, lineZ]} radius={0.42} tone="ok" phase={spPhase} />
        )}
      </group>
    );
  }

  // Standard Protractor Angle Reading / Drawing
  const vx = 0;
  const vz = 0.88;
  const rayLen = 2.25;

  // Base ray angle in standard math radians (0 = +X right, PI = -X left)
  const baseMathRad = pd.baseRaySide === 'right' ? 0 : Math.PI;
  const secondMathRad =
    pd.baseRaySide === 'right'
      ? (pd.angleDeg * Math.PI) / 180
      : Math.PI - (pd.angleDeg * Math.PI) / 180;

  // Protractor kinematics: starts slightly offset in XZ and tilted, then snaps to vertex & aligns 0°
  const protX = lerp(-0.68, vx, sample.vertexSnapRatio);
  const protZ = lerp(vz + 0.55, vz, sample.vertexSnapRatio);
  const protTiltRad =
    ((pd.initialTiltDeg * (1 - sample.zeroLineRotateRatio)) * Math.PI) / 180;

  const protOuterR = 1.95;
  const protInnerR = 1.15;

  // Highlighted swept angle sector
  const sweptDeg = pd.angleDeg * sample.scaleSweepRatio;
  const wedgeGeo = useMemo(() => {
    if (sweptDeg < 1) return null;
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    const segs = 24;
    const rW = 0.96;
    for (let s = 0; s <= segs; s++) {
      const a =
        pd.baseRaySide === 'right'
          ? ((sweptDeg * s) / segs) * (Math.PI / 180)
          : Math.PI - ((sweptDeg * s) / segs) * (Math.PI / 180);
      shape.lineTo(Math.cos(a) * rW, Math.sin(a) * rW);
    }
    shape.closePath();
    return new THREE.ExtrudeGeometry(shape, { depth: 0.03, bevelEnabled: false });
  }, [pd.baseRaySide, sweptDeg]);

  useEffect(() => {
    return () => {
      wedgeGeo?.dispose();
    };
  }, [wedgeGeo]);

  return (
    <group>
      {/* Vertex O + Rays OA and OB */}
      <mesh position={[vx, 0.05, vz]}>
        <sphereGeometry args={[0.09, 16, 16]} />
        <meshStandardMaterial color="#dc2626" />
      </mesh>
      <Line
        points={[
          [vx, 0.04, vz],
          [vx + Math.cos(baseMathRad) * rayLen, 0.04, vz - Math.sin(baseMathRad) * rayLen],
        ]}
        color="#1d4ed8"
        lineWidth={3.5}
      />
      <Line
        points={[
          [vx, 0.04, vz],
          [vx + Math.cos(secondMathRad) * rayLen, 0.04, vz - Math.sin(secondMathRad) * rayLen],
        ]}
        color="#1d4ed8"
        lineWidth={3.5}
      />

      {/* Swept Angle Sector */}
      {wedgeGeo && (
        <mesh
          geometry={wedgeGeo}
          position={[vx, 0.035, vz]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <meshStandardMaterial color="#10b981" transparent opacity={0.48} />
        </mesh>
      )}

      {/* Translucent 3D 180° Protractor */}
      <group position={[protX, 0.09, protZ]} rotation={[0, protTiltRad, 0]}>
        {/* Outer semicircular plastic body */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <ringGeometry args={[0.18, protOuterR, 48, 1, 0, Math.PI]} />
          <meshStandardMaterial
            color="#bae6fd"
            transparent
            opacity={0.56}
            roughness={0.18}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* Base ruler bar */}
        <mesh position={[0, 0.01, 0.08]}>
          <boxGeometry args={[protOuterR * 2, 0.03, 0.18]} />
          <meshStandardMaterial color="#38bdf8" transparent opacity={0.62} />
          <Edges color="#0284c7" threshold={15} />
        </mesh>

        {/* Highlight Ring (Inner vs Outer scale anti-misconception!) */}
        {sample.zeroLineRotateRatio > 0.7 && (
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.018, 0]}>
            <ringGeometry
              args={
                pd.scaleRingToRead === 'inner'
                  ? [protInnerR, protInnerR + 0.22, 48, 1, 0, Math.PI]
                  : [protOuterR - 0.24, protOuterR - 0.02, 48, 1, 0, Math.PI]
              }
            />
            <meshBasicMaterial color="#fde047" transparent opacity={0.55} side={THREE.DoubleSide} />
          </mesh>
        )}

        {/* Degree Ticks every 10° + Key Scale Badges */}
        {Array.from({ length: 19 }).map((_, idx) => {
          const degFromRight = idx * 10;
          const rad = (degFromRight * Math.PI) / 180;
          const isMajor = degFromRight % 30 === 0;
          const r0 = isMajor ? protOuterR - 0.28 : protOuterR - 0.14;
          const r1 = protOuterR - 0.02;
          return (
            <Line
              key={`ptk_${degFromRight}`}
              points={[
                [Math.cos(rad) * r0, 0.025, -Math.sin(rad) * r0],
                [Math.cos(rad) * r1, 0.025, -Math.sin(rad) * r1],
              ]}
              color={isMajor ? '#0f172a' : '#475569'}
              lineWidth={isMajor ? 2.2 : 1.1}
            />
          );
        })}

        {/* 0° Alignment Badge */}
        <SpriteBadge
          text={pd.baseRaySide === 'right' ? '右 0°(看内圈!)' : '左 0°(看外圈!)'}
          position={[pd.baseRaySide === 'right' ? 1.55 : -1.55, 0.24, 0.12]}
          bgColor="#fef3c7"
          textColor="#92400e"
          borderColor="#f59e0b"
          worldHeight={0.21}
        />
      </group>

      {/* Final Readout Callout */}
      <SpriteBadge
        text={
          sample.scaleSweepRatio > 0.65
            ? `${pd.scaleRingLabel}读数 = ${pd.angleDeg}°（防错：≠${pd.wrongComplementDeg}°）`
            : sample.vertexSnapRatio < 0.8
              ? '平移中心点对准顶点 O'
              : '旋转对齐 0° 刻度线'
        }
        position={[0, 0.42, -1.35]}
        bgColor={sample.formulaLocked ? '#047857' : '#0f172a'}
        textColor="#ffffff"
        borderColor={sample.formulaLocked ? '#6ee7b7' : '#38bdf8'}
        worldHeight={0.25}
      />
    </group>
  );
};

/* ============================================================================
 * Sub-Scene 2: Grade-6 Composite Shadow Area 3D Plate Dissection
 * (square_minus_circle 0.86r² | circle_minus_square 1.14r² | leaf_overlap 0.57r²)
 * ============================================================================ */

const CompositeShadowScene: React.FC<{
  solution: ProtractorShadowSolution;
  sample: ProtractorShadowSample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const sd = solution.shadowDetail!;
  const spPhase = spotlight?.phase ?? 'holding';
  const rWorld = 1.28;
  const liftT = sample.plateSeparateRatio;
  const subT = sample.cutoutSubtractRatio;

  // Leaf shape geometry for leaf_overlap (intersection of two quarter circles in [-h, h]^2)
  const leafGeometry = useMemo(() => {
    if (sd.variant !== 'leaf_overlap') return null;
    const s = rWorld * 1.35; // side length of square in world units
    const half = s / 2;
    // Quarter circle 1 centered at bottom-left (-half, -half) with radius s:
    // arc from angle 0 (+X) to PI/2 (+Y)
    // Quarter circle 2 centered at top-right (+half, +half) with radius s:
    // arc from angle PI (-X) to 3PI/2 (-Y)
    const shape = new THREE.Shape();
    const segs = 28;
    shape.moveTo(half, -half + s); // top-right corner (half, half)
    for (let i = 0; i <= segs; i++) {
      const a = (Math.PI / 2) * (1 - i / segs); // PI/2 -> 0 around (-half, -half)
      shape.lineTo(-half + Math.cos(a) * s, -half + Math.sin(a) * s);
    }
    for (let i = 0; i <= segs; i++) {
      const a = Math.PI * 1.5 - (Math.PI / 2) * (i / segs); // 3PI/2 -> PI around (half, half)
      shape.lineTo(half + Math.cos(a) * s, half + Math.sin(a) * s);
    }
    shape.closePath();
    return new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: false });
  }, [sd.variant, rWorld]);

  const quarterSectorGeometry = useMemo(() => {
    if (sd.variant !== 'leaf_overlap') return null;
    const s = rWorld * 1.35;
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    const segs = 24;
    for (let i = 0; i <= segs; i++) {
      const a = ((Math.PI / 2) * i) / segs;
      shape.lineTo(Math.cos(a) * s, Math.sin(a) * s);
    }
    shape.closePath();
    return new THREE.ExtrudeGeometry(shape, { depth: 0.1, bevelEnabled: false });
  }, [sd.variant, rWorld]);

  const halfSquareTriangleGeo = useMemo(() => {
    if (sd.variant !== 'circle_minus_square') return null;
    // Triangle with base along X from -rWorld to +rWorld, apex at (0, rWorld)
    const shape = new THREE.Shape();
    shape.moveTo(-rWorld, 0);
    shape.lineTo(rWorld, 0);
    shape.lineTo(0, rWorld);
    shape.closePath();
    return new THREE.ExtrudeGeometry(shape, { depth: 0.14, bevelEnabled: false });
  }, [sd.variant, rWorld]);

  useEffect(() => {
    return () => {
      leafGeometry?.dispose();
      quarterSectorGeometry?.dispose();
      halfSquareTriangleGeo?.dispose();
    };
  }, [leafGeometry, quarterSectorGeometry, halfSquareTriangleGeo]);

  if (sd.variant === 'square_minus_circle') {
    const sideW = rWorld * 2;
    const slideX = subT * 2.15;
    const liftY = 0.16 + Math.sin(subT * Math.PI) * 0.45 + liftT * 0.12;

    return (
      <group>
        {/* Base Emerald Square Plate (Shadow Remainder) */}
        <mesh position={[-0.55 * subT, 0.08, 0]} castShadow receiveShadow>
          <boxGeometry args={[sideW, 0.14, sideW]} />
          <meshStandardMaterial color="#10b981" roughness={0.32} />
          <Edges color="#065f46" threshold={15} />
        </mesh>

        {/* Subtracted Coral Inner Circle Plate lifting & sliding out */}
        <group position={[slideX - 0.55 * subT, liftY, 0]}>
          <mesh castShadow>
            <cylinderGeometry args={[rWorld, rWorld, 0.15, 44]} />
            <meshStandardMaterial
              color="#f97316"
              transparent={subT > 0.4}
              opacity={lerp(0.95, 0.72, subT)}
              roughness={0.3}
            />
            <Edges color="#9a3412" threshold={22} />
          </mesh>
          <SpriteBadge
            text={`移走圆 S圆=${formatNumber(sd.circleOrSectorSumAreaCm2)}cm²`}
            position={[0, 0.32, 0]}
            bgColor="#fff7ed"
            textColor="#c2410c"
            borderColor="#f97316"
            worldHeight={0.21}
          />
        </group>

        <SpriteBadge
          text={
            sample.formulaLocked
              ? `外方内圆 S阴 = ${formatNumber(sd.squareAreaCm2)} - ${formatNumber(sd.circleOrSectorSumAreaCm2)} = ${formatNumber(sd.shadowAreaCm2)}cm²`
              : `正方形边长 2r=${formatNumber(sd.diameterCm)}cm（S方=${formatNumber(sd.squareAreaCm2)}cm²）`
          }
          position={[0, 0.58, -1.55]}
          bgColor={sample.formulaLocked ? '#047857' : '#0f172a'}
          textColor="#ffffff"
          borderColor={sample.formulaLocked ? '#6ee7b7' : '#38bdf8'}
          worldHeight={0.25}
        />

        {Boolean(spotlight?.event) && (
          <FlashDisc position={[-0.55 * subT, 0.03, 0]} radius={rWorld + 0.35} tone="ok" phase={spPhase} />
        )}
      </group>
    );
  }

  if (sd.variant === 'circle_minus_square' && halfSquareTriangleGeo) {
    const slideX = subT * 2.25;
    const liftY = 0.2 + Math.sin(subT * Math.PI) * 0.42;

    return (
      <group>
        {/* Base Outer Circle Plate */}
        <mesh position={[-0.55 * subT, 0.08, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[rWorld, rWorld, 0.14, 48]} />
          <meshStandardMaterial color="#3b82f6" roughness={0.32} />
          <Edges color="#1e3a8a" threshold={22} />
        </mesh>

        {/* Inner Inscribed Square dissected into 2 Right Triangles (base = 2r, height = r!) */}
        <group position={[slideX - 0.55 * subT, liftY, 0]}>
          {/* Upper triangle */}
          <mesh
            geometry={halfSquareTriangleGeo}
            position={[0, 0, -0.04 * liftT]}
            rotation={[-Math.PI / 2, 0, 0]}
            castShadow
          >
            <meshStandardMaterial color="#f59e0b" roughness={0.3} />
            <Edges color="#92400e" threshold={15} />
          </mesh>
          {/* Lower triangle rotated 180 deg */}
          <mesh
            geometry={halfSquareTriangleGeo}
            position={[0, 0, 0.04 * liftT]}
            rotation={[-Math.PI / 2, 0, Math.PI]}
            castShadow
          >
            <meshStandardMaterial color="#fbbf24" roughness={0.3} />
            <Edges color="#92400e" threshold={15} />
          </mesh>

          {/* Red Diameter Base & Altitude r Guide Lines */}
          <Line
            points={[
              [-rWorld, 0.16, 0],
              [rWorld, 0.16, 0],
            ]}
            color="#dc2626"
            lineWidth={3}
          />
          <Line
            points={[
              [0, 0.16, 0],
              [0, 0.16, -rWorld],
            ]}
            color="#dc2626"
            lineWidth={2.5}
          />

          <SpriteBadge
            text={`拆2个三角形：底2r=${formatNumber(sd.diameterCm)} 高r=${formatNumber(sd.radiusCm)}`}
            position={[0, 0.38, 0]}
            bgColor="#fffbeb"
            textColor="#92400e"
            borderColor="#f59e0b"
            worldHeight={0.21}
          />
        </group>

        <SpriteBadge
          text={
            sample.formulaLocked
              ? `外圆内方 S阴 = ${formatNumber(sd.circleOrSectorSumAreaCm2)} - ${formatNumber(sd.squareAreaCm2)} = ${formatNumber(sd.shadowAreaCm2)}cm²`
              : `外圆面积 S圆 = ${formatNumber(sd.circleOrSectorSumAreaCm2)}cm²`
          }
          position={[0, 0.58, -1.55]}
          bgColor={sample.formulaLocked ? '#047857' : '#0f172a'}
          textColor="#ffffff"
          borderColor={sample.formulaLocked ? '#6ee7b7' : '#38bdf8'}
          worldHeight={0.25}
        />
      </group>
    );
  }

  // 3) leaf_overlap (Two quarter-circle sectors minus square = 0.57 r^2)
  const s = rWorld * 1.35;
  const half = s / 2;
  const spread = (1 - subT) * 0.85 * liftT;

  return (
    <group>
      {/* Base Square Plate (r x r) */}
      <mesh position={[0, 0.06, 0]} receiveShadow>
        <boxGeometry args={[s, 0.1, s]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.5} />
        <Edges color="#475569" threshold={15} />
      </mesh>

      {/* Quarter Sector 1 (Bottom-Left corner) */}
      {quarterSectorGeometry && (
        <mesh
          geometry={quarterSectorGeometry}
          position={[-half - spread, 0.13, half + spread * 0.3]}
          rotation={[-Math.PI / 2, 0, 0]}
        >
          <meshStandardMaterial
            color="#38bdf8"
            transparent
            opacity={lerp(0.65, 0.32, sample.shadowGlowRatio)}
          />
          <Edges color="#0284c7" threshold={18} />
        </mesh>
      )}

      {/* Quarter Sector 2 (Top-Right corner) */}
      {quarterSectorGeometry && (
        <mesh
          geometry={quarterSectorGeometry}
          position={[half + spread, 0.22, -half - spread * 0.3]}
          rotation={[-Math.PI / 2, 0, Math.PI]}
        >
          <meshStandardMaterial
            color="#a78bfa"
            transparent
            opacity={lerp(0.65, 0.32, sample.shadowGlowRatio)}
          />
          <Edges color="#6d28d9" threshold={18} />
        </mesh>
      )}

      {/* Glowing Double-Overlap Emerald Leaf (0.57 r^2) */}
      {leafGeometry && sample.cutoutSubtractRatio > 0.25 && (
        <mesh
          geometry={leafGeometry}
          position={[0, 0.26 + sample.shadowGlowRatio * 0.08, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          castShadow
        >
          <meshStandardMaterial color="#10b981" roughness={0.25} />
          <Edges color="#064e3b" threshold={18} />
        </mesh>
      )}

      <SpriteBadge
        text={
          sample.formulaLocked
            ? `叶形 S阴 = 两扇形(${formatNumber(sd.circleOrSectorSumAreaCm2)}) - 正方形(${formatNumber(sd.squareAreaCm2)}) = ${formatNumber(sd.shadowAreaCm2)}cm²`
            : `两片 1/4 圆叠放：中间叶形刚好重叠 2 层！`
        }
        position={[0, 0.64, -1.42]}
        bgColor={sample.formulaLocked ? '#047857' : '#0f172a'}
        textColor="#ffffff"
        borderColor={sample.formulaLocked ? '#6ee7b7' : '#38bdf8'}
        worldHeight={0.24}
      />
    </group>
  );
};

/* ============================================================================
 * Sub-Scene 3: Grade-6 Scale Map 3D Sand-Table & 5-Zeros Real Distance Ruler
 * ============================================================================ */

const ScaleMapScene: React.FC<{
  solution: ProtractorShadowSolution;
  sample: ProtractorShadowSample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const sc = solution.scaleDetail!;
  const spPhase = spotlight?.phase ?? 'holding';
  const mag = sample.scaleMagnifyRatio;

  return (
    <group>
      {/* Left: Miniature Sand-Table Map */}
      <group position={[-1.55, 0.1, 0]}>
        <mesh receiveShadow castShadow>
          <boxGeometry args={[2.1, 0.16, 1.75]} />
          <meshStandardMaterial color="#dcfce7" roughness={0.65} />
          <Edges color="#15803d" threshold={15} />
        </mesh>
        {/* Map pins A -> B */}
        <mesh position={[-0.68, 0.2, 0.15]}>
          <cylinderGeometry args={[0.08, 0.02, 0.26, 16]} />
          <meshStandardMaterial color="#dc2626" />
        </mesh>
        <mesh position={[0.68, 0.2, -0.15]}>
          <cylinderGeometry args={[0.08, 0.02, 0.26, 16]} />
          <meshStandardMaterial color="#2563eb" />
        </mesh>
        <Line
          points={[
            [-0.68, 0.14, 0.15],
            [0.68, 0.14, -0.15],
          ]}
          color="#dc2626"
          lineWidth={3}
        />
        <SpriteBadge
          text={`沙盘图距 = ${formatNumber(sc.mapDistanceCm)} cm`}
          position={[0, 0.48, 0]}
          bgColor="#eff6ff"
          textColor="#1d4ed8"
          borderColor="#3b82f6"
          worldHeight={0.22}
        />
      </group>

      {/* Right: Magnified Real Highway Corridor */}
      <group position={[1.45, 0.08, 0]}>
        <mesh receiveShadow>
          <boxGeometry args={[2.55, 0.12, 0.92]} />
          <meshStandardMaterial color="#334155" roughness={0.7} />
          <Edges color="#0f172a" threshold={15} />
        </mesh>
        {/* Highway dashed center line */}
        <Line
          points={[
            [-1.1, 0.16, 0],
            [-1.1 + 2.2 * mag, 0.16, 0],
          ]}
          color="#fbbf24"
          lineWidth={3.5}
        />
        <SpriteBadge
          text={
            sample.unitShiftRatio > 0.5
              ? `实际距离 = ${formatNumber(sc.actualDistanceTarget)} ${sc.unitLabel}`
              : `×${sc.scaleDenominator} = ${formatNumber(sc.actualDistanceCm)} cm`
          }
          position={[0, 0.48, 0]}
          bgColor={sample.unitShiftRatio > 0.5 ? '#047857' : '#fef3c7'}
          textColor={sample.unitShiftRatio > 0.5 ? '#ffffff' : '#92400e'}
          borderColor={sample.unitShiftRatio > 0.5 ? '#6ee7b7' : '#f59e0b'}
          worldHeight={0.24}
        />
      </group>

      {/* Unit 5-Zero Anti-Error Badge Bridge */}
      <SpriteBadge
        text={`比例尺 1:${sc.scaleDenominator}（厘米化${sc.unitLabel}移 ${sc.zerosToShift} 个 0！）`}
        position={[0, 0.82, -1.05]}
        bgColor="#0f172a"
        textColor="#ffffff"
        borderColor="#38bdf8"
        worldHeight={0.24}
      />

      {Boolean(spotlight?.walked || spotlight?.event) && (
        <FlashRibbon x1={-1.5} x2={1.5} y={0.04} z={0} widthZ={0.9} tone="ok" phase={spPhase} />
      )}
    </group>
  );
};

/* ============================================================================
 * Sub-Scene 4: Sightline Occlusion & Blind Zone 3D Ray Scene (观察的范围)
 * ============================================================================ */

const SightlineBlindZoneScene: React.FC<{
  solution: ProtractorShadowSolution;
  sample: ProtractorShadowSample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const sl = solution.sightlineDetail!;
  const spPhase = spotlight?.phase ?? 'holding';
  const rayReveal = Math.max(0.15, sample.scaleMagnifyRatio * 0.6 + sample.unitShiftRatio * 0.4);

  const scaleX = 5.2 / Math.max(4, sl.rayGroundLandingDistM + 1.2);
  const scaleY = 2.1 / Math.max(2.5, sl.observerEyeHeightM);
  const treeX = -2.35;
  const wallX = treeX + sl.observerToWallDistM * scaleX;
  const landX = treeX + sl.rayGroundLandingDistM * scaleX;
  const eyeY = sl.observerEyeHeightM * scaleY;
  const wallY = sl.wallHeightM * scaleY;

  const curRayEndX = lerp(wallX, landX, rayReveal);
  const curRayEndY = lerp(wallY, 0.03, rayReveal);
  const blindCenter = (wallX + curRayEndX) / 2;
  const blindWidth = Math.max(0.08, curRayEndX - wallX);

  return (
    <group>
      {/* Tree Trunk & Canopy + Observer Eye */}
      <group position={[treeX, 0, 0]}>
        <mesh position={[0, eyeY * 0.45, 0]} castShadow>
          <cylinderGeometry args={[0.11, 0.15, eyeY * 0.9, 14]} />
          <meshStandardMaterial color="#92400e" roughness={0.75} />
        </mesh>
        <mesh position={[0, eyeY * 0.85, 0]} castShadow>
          <sphereGeometry args={[0.38, 18, 18]} />
          <meshStandardMaterial color="#16a34a" roughness={0.55} />
        </mesh>
        <mesh position={[0, eyeY, 0]}>
          <sphereGeometry args={[0.13, 18, 18]} />
          <meshStandardMaterial color="#f59e0b" emissive="#d97706" emissiveIntensity={0.35} />
        </mesh>
        <SpriteBadge
          text={`视点高 ${formatNumber(sl.observerEyeHeightM)}${sl.unitLabel}`}
          position={[0, eyeY + 0.34, 0]}
          bgColor="#eff6ff"
          textColor="#1e40af"
          borderColor="#3b82f6"
          worldHeight={0.22}
        />
      </group>

      {/* Obstacle Brick Wall */}
      <group position={[wallX, wallY / 2, 0]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.22, wallY, 1.45]} />
          <meshStandardMaterial color="#dc2626" roughness={0.55} />
          <Edges color="#7f1d1d" threshold={15} />
        </mesh>
        <SpriteBadge
          text={`残墙高 ${formatNumber(sl.wallHeightM)}${sl.unitLabel}`}
          position={[0, wallY / 2 + 0.28, 0]}
          bgColor="#fef2f2"
          textColor="#991b1b"
          borderColor="#fca5a5"
          worldHeight={0.21}
        />
      </group>

      {/* Straight Sightline Ray Grazing Wall Top */}
      <Line
        points={[
          [treeX, eyeY, 0],
          [wallX, wallY, 0],
          [curRayEndX, curRayEndY, 0],
        ]}
        color="#eab308"
        lineWidth={3.5}
      />

      {/* Occluded Ground Blind Zone */}
      <mesh position={[blindCenter, 0.025, 0]} receiveShadow>
        <boxGeometry args={[blindWidth, 0.04, 1.38]} />
        <meshStandardMaterial color="#475569" transparent opacity={0.78} />
        <Edges color="#0f172a" threshold={15} />
      </mesh>

      {Boolean(spotlight?.walked || spotlight?.event) && (
        <FlashRibbon
          x1={wallX}
          x2={landX}
          y={0.05}
          z={0}
          widthZ={1.2}
          tone="ok"
          phase={spPhase}
        />
      )}

      <SpriteBadge
        text={
          sample.formulaLocked
            ? `墙外视线盲区宽 = ${formatNumber(sl.blindZoneWidthM)} ${sl.unitLabel}（爬得越高盲区越小！）`
            : `树距墙 ${formatNumber(sl.observerToWallDistM)}${sl.unitLabel} · 光沿直线传播`
        }
        position={[0.3, 0.55, -1.15]}
        bgColor={sample.formulaLocked ? '#047857' : '#0f172a'}
        textColor="#ffffff"
        borderColor={sample.formulaLocked ? '#6ee7b7' : '#38bdf8'}
        worldHeight={0.23}
      />
    </group>
  );
};

/* ============================================================================
 * Main Exported Stage: ProtractorShadowStage (Engine 15: PROTRACTOR_SHADOW_3D)
 * ============================================================================ */

export const ProtractorShadowStage: React.FC<ProtractorShadowStageProps> = ({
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
  const [localParams, setLocalParams] = useState<ProtractorShadowParams>(params);

  useEffect(() => {
    setLocalParams(params);
  }, [params]);

  const emitChange = onChangeParams ?? onParamsChange;
  const activeParams = emitChange ? params : localParams;

  const activeSolution = useMemo(() => {
    if (emitChange && externalSolution) return externalSolution;
    if (!emitChange && localParams === params && externalSolution) return externalSolution;
    return solveProtractorShadow(activeParams);
  }, [activeParams, emitChange, externalSolution, localParams, params]);

  const sample = useMemo(
    () => sampleProtractorShadow(activeParams, activeSolution, progress),
    [activeParams, activeSolution, progress]
  );

  const updateParams = (next: ProtractorShadowParams, resetProg?: number) => {
    if (emitChange) {
      emitChange(next);
    } else {
      setLocalParams(next);
    }
    if (resetProg !== undefined) {
      onProgressChange(resetProg);
    }
  };

  const topPos: [number, number, number] = [0, 6.2, 0.35];
  const isoPos: [number, number, number] = [0.25, 4.3, 4.6];
  const sidePos: [number, number, number] = [0, 1.9, 5.4];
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
          📐 {sample.phaseLabel}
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
            : activeSolution.mode === 'protractor_measure'
              ? activeSolution.protractorDetail?.variant === 'perp_shortest'
                ? '比较垂直与斜线段长度'
                : '两重合 · 辨准内外圈'
              : activeSolution.mode === 'composite_shadow' && activeSolution.shadowDetail
                ? `半径 r = ${formatNumber(activeSolution.shadowDetail.radiusCm)}cm · ${activeSolution.shadowDetail.modelTitle}`
                : activeSolution.mode === 'sightline_blind_zone' && activeSolution.sightlineDetail
                  ? `视高 ${formatNumber(activeSolution.sightlineDetail.observerEyeHeightM)}m · 墙高 ${formatNumber(activeSolution.sightlineDetail.wallHeightM)}m`
                  : activeSolution.scaleDetail
                    ? `图距 ${formatNumber(activeSolution.scaleDetail.mapDistanceCm)}cm · 1:${activeSolution.scaleDetail.scaleDenominator}`
                    : '图距 × 分母 ÷ 100000'}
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
          <directionalLight position={[-4, 6, -3]} intensity={0.35} />

          <CameraRig
            preset={cameraPreset}
            topPos={topPos}
            isoPos={isoPos}
            sidePos={sidePos}
            lookAt={[0, 0.25, 0]}
            minDistance={2.8}
            maxDistance={15}
            allowOrbitTouch={allowOrbitTouch}
          />

          <mesh position={[0, -0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[12, 8]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.92} side={THREE.DoubleSide} />
          </mesh>

          {activeSolution.mode === 'protractor_measure' && (
            <ProtractorMeasureScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}
          {activeSolution.mode === 'composite_shadow' && (
            <CompositeShadowScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}
          {activeSolution.mode === 'scale_map' && (
            <ScaleMapScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}
          {activeSolution.mode === 'sightline_blind_zone' && (
            <SightlineBlindZoneScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}
        </Canvas>
      </div>

      {/* 2D Formula & Anti-Misconception Card */}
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
              {activeSolution.mode === 'protractor_measure'
                ? '📏 量角器内外圈防错与垂线段公理卡'
                : activeSolution.mode === 'composite_shadow'
                  ? '🌗 六上圆与正方形复合阴影拆解卡'
                  : activeSolution.mode === 'sightline_blind_zone'
                    ? '👀 观察的范围：视点射线与盲区缩放卡'
                    : '🗺️ 六下比例尺 5个0 换算防错卡'}
            </span>
            <span style={{ color: '#047857' }}>
              {showConclusionCapsule ? activeSolution.summaryText : '逐步几何推演'}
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
                { key: 'protractor_inner_60', label: '内圈读角60°' },
                { key: 'protractor_outer_125', label: '外圈钝角125°' },
                { key: 'perp_distance_shortest', label: '垂线段最短' },
                { key: 'shadow_square_minus_circle', label: '外方内圆(0.86r²)' },
                { key: 'shadow_circle_minus_square', label: '外圆内方(1.14r²)' },
                { key: 'shadow_leaf_overlap', label: '叶形阴影(0.57r²)' },
                { key: 'scale_city_2m', label: '比例尺1:200万' },
              ] as const
            ).map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => updateParams(DEFAULT_PROTRACTOR_SHADOW_PRESETS[p.key], 0)}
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
              { label: '原题', val: 0 },
              { label: '对准/拆解', val: 0.58 },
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

          {activeParams.mode === 'composite_shadow' && activeSolution.shadowDetail && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', fontSize: 11 }}>
              {(
                [
                  ['square_minus_circle', '外方内圆'],
                  ['circle_minus_square', '外圆内方'],
                  ['leaf_overlap', '叶形重叠'],
                ] as [CompositeShadowVariant, string][]
              ).map(([v, lbl]) => {
                const isAct = activeSolution.shadowDetail?.variant === v;
                return (
                  <button
                    key={v}
                    type="button"
                    onClick={() => updateParams({ ...activeParams, shadowVariant: v }, 0)}
                    style={{
                      border: isAct ? '1.5px solid #059669' : '1px solid #cbd5e1',
                      borderRadius: 6,
                      padding: '2px 8px',
                      fontSize: 10.5,
                      fontWeight: 800,
                      background: isAct ? '#ecfdf5' : '#f8fafc',
                      color: isAct ? '#047857' : '#475569',
                      cursor: 'pointer',
                    }}
                  >
                    {lbl}
                  </button>
                );
              })}
              <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 700, color: '#334155', flex: 1, minWidth: 130 }}>
                <span>半径r({activeSolution.shadowDetail.radiusCm}cm)</span>
                <input
                  type="range"
                  min={2}
                  max={10}
                  value={activeSolution.shadowDetail.radiusCm}
                  onChange={(e) =>
                    updateParams({ ...activeParams, radiusCm: parseInt(e.target.value, 10) })
                  }
                  style={{ flex: 1 }}
                />
              </label>
            </div>
          )}

          {activeParams.mode === 'protractor_measure' &&
            activeSolution.protractorDetail?.variant === 'read_draw_angle' && (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 11 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155', flex: 1 }}>
                  <span>角度({activeSolution.protractorDetail.angleDeg}°)</span>
                  <input
                    type="range"
                    min={15}
                    max={165}
                    step={5}
                    value={activeSolution.protractorDetail.angleDeg}
                    onChange={(e) =>
                      updateParams({ ...activeParams, angleDeg: parseInt(e.target.value, 10) })
                    }
                    style={{ flex: 1 }}
                  />
                </label>
                <button
                  type="button"
                  onClick={() =>
                    updateParams({
                      ...activeParams,
                      baseRaySide: activeParams.baseRaySide === 'left' ? 'right' : 'left',
                    })
                  }
                  style={{
                    border: '1px solid #cbd5e1',
                    borderRadius: 6,
                    padding: '2px 8px',
                    fontSize: 10.5,
                    fontWeight: 800,
                    background: '#eff6ff',
                    color: '#1d4ed8',
                    cursor: 'pointer',
                  }}
                >
                  切换左/右0°线
                </button>
              </div>
            )}
          {activeParams.mode === 'sightline_blind_zone' && activeSolution.sightlineDetail && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 11 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155', flex: 1 }}>
                <span>爬树眼高({formatNumber(activeSolution.sightlineDetail.observerEyeHeightM)}m)</span>
                <input
                  type="range"
                  min={Math.ceil(activeSolution.sightlineDetail.wallHeightM + 1)}
                  max={10}
                  step={0.5}
                  value={activeSolution.sightlineDetail.observerEyeHeightM}
                  onChange={(e) =>
                    updateParams({
                      ...activeParams,
                      observerEyeHeightM: parseFloat(e.target.value),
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

export default ProtractorShadowStage;
