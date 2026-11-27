import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Edges, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import {
  CameraPreset,
  SolutionSpotlight,
  SolutionStep,
} from '../core/schema';
import { formatNumber } from '../core/numberAlgebraSolvers';
import {
  DEFAULT_PLANE_MORPHER_PRESETS,
  DoubleShapeKind,
  PlaneMorpherMode,
  PlaneMorpherParams,
  PlaneMorpherSample,
  PlaneMorpherSolution,
  samplePlaneMorpher,
  solvePlaneMorpher,
} from '../core/geometrySolidExtSolvers';

/* ============================================================================
 * Pure WebGL SpriteBadge (Zero <Html>, HiDPI CanvasTexture for light stage)
 * ============================================================================ */

type BadgeTone = 'neutral' | 'focus' | 'ok' | 'bad' | 'amber' | 'indigo';

interface SpriteBadgeProps {
  text: string;
  position: [number, number, number];
  tone?: BadgeTone;
  scale?: number;
  opacity?: number;
  depthTest?: boolean;
}

const TONE_PALETTE: Record<
  BadgeTone,
  { bg: string; border: string; fg: string; glow: string }
> = {
  neutral: {
    bg: 'rgba(15, 23, 42, 0.88)',
    border: '#94a3b8',
    fg: '#ffffff',
    glow: 'rgba(15, 23, 42, 0.18)',
  },
  focus: {
    bg: 'rgba(29, 78, 216, 0.94)',
    border: '#93c5fd',
    fg: '#ffffff',
    glow: 'rgba(37, 99, 235, 0.28)',
  },
  ok: {
    bg: 'rgba(4, 120, 87, 0.94)',
    border: '#6ee7b7',
    fg: '#ffffff',
    glow: 'rgba(16, 185, 129, 0.28)',
  },
  bad: {
    bg: 'rgba(185, 28, 28, 0.94)',
    border: '#fca5a5',
    fg: '#ffffff',
    glow: 'rgba(239, 68, 68, 0.28)',
  },
  amber: {
    bg: 'rgba(255, 251, 235, 0.96)',
    border: '#f59e0b',
    fg: '#92400e',
    glow: 'rgba(245, 158, 11, 0.24)',
  },
  indigo: {
    bg: 'rgba(67, 56, 202, 0.94)',
    border: '#c7d2fe',
    fg: '#ffffff',
    glow: 'rgba(99, 102, 241, 0.26)',
  },
};

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function SpriteBadge({
  text,
  position,
  tone = 'neutral',
  scale = 1,
  opacity = 1,
  depthTest = false,
}: SpriteBadgeProps) {
  const { texture, aspect } = useMemo(() => {
    if (typeof document === 'undefined') {
      return { texture: null, aspect: 3 };
    }
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { texture: null, aspect: 3 };
    }
    const fontSize = 34;
    const fontSpec = `700 ${fontSize}px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, sans-serif`;
    ctx.font = fontSpec;
    const metrics = ctx.measureText(text);
    const padX = 28;
    const padY = 16;
    const logicalW = Math.max(96, Math.ceil(metrics.width + padX * 2));
    const logicalH = fontSize + padY * 2;
    const dpr = 2;
    canvas.width = logicalW * dpr;
    canvas.height = logicalH * dpr;

    ctx.scale(dpr, dpr);
    const palette = TONE_PALETTE[tone];

    ctx.shadowColor = palette.glow;
    ctx.shadowBlur = 8;
    drawRoundedRect(ctx, 4, 4, logicalW - 8, logicalH - 8, (logicalH - 8) * 0.45);
    ctx.fillStyle = palette.bg;
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.lineWidth = 3;
    ctx.strokeStyle = palette.border;
    ctx.stroke();

    ctx.font = fontSpec;
    ctx.fillStyle = palette.fg;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, logicalW / 2, logicalH / 2 + 1);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.needsUpdate = true;
    return { texture: tex, aspect: logicalW / logicalH };
  }, [text, tone]);

  useEffect(() => {
    return () => {
      texture?.dispose();
    };
  }, [texture]);

  if (!texture || opacity <= 0.01) return null;
  const h = 0.5 * scale;
  const w = h * aspect;

  return (
    <sprite position={position} scale={[w, h, 1]} renderOrder={12}>
      <spriteMaterial
        map={texture}
        transparent
        opacity={opacity}
        depthTest={depthTest}
        depthWrite={false}
      />
    </sprite>
  );
}

function StageCameraRig({
  preset,
  allowOrbitTouch,
}: {
  preset: CameraPreset;
  allowOrbitTouch: boolean;
}) {
  const { camera } = useThree();
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const transitionRef = useRef(0.6);
  const desiredPosRef = useRef(new THREE.Vector3(0, 7.6, 7.6));
  const desiredTargetRef = useRef(new THREE.Vector3(0, 0.15, 0));

  useEffect(() => {
    const p = String(preset);
    if (p === 'top_ortho') {
      desiredPosRef.current.set(0, 11.4, 0.01);
      desiredTargetRef.current.set(0, 0, 0);
    } else if (p === 'side_low') {
      desiredPosRef.current.set(0, 2.9, 9.6);
      desiredTargetRef.current.set(0, 0.25, 0);
    } else {
      desiredPosRef.current.set(0, 7.6, 7.6);
      desiredTargetRef.current.set(0, 0.15, 0);
    }
    transitionRef.current = 0.65;
  }, [preset]);

  useFrame((_, delta) => {
    if (transitionRef.current <= 0) return;
    transitionRef.current = Math.max(0, transitionRef.current - delta);
    const alpha = 1 - Math.exp(-delta * 7.5);
    camera.position.lerp(desiredPosRef.current, alpha);
    if (controlsRef.current) {
      controlsRef.current.target.lerp(desiredTargetRef.current, alpha);
      controlsRef.current.update();
    } else {
      camera.lookAt(desiredTargetRef.current);
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enablePan={false}
      enableRotate={allowOrbitTouch}
      enableZoom={allowOrbitTouch}
      minPolarAngle={0.05}
      maxPolarAngle={Math.PI / 2 - 0.06}
      minDistance={4.2}
      maxDistance={20}
    />
  );
}

/* ============================================================================
 * Soft Cutting Mat Base & Extruded Polygon Plate Helper
 * ============================================================================ */

function LightCuttingMat({ width = 11.2, depth = 7.6 }: { width?: number; depth?: number }) {
  return (
    <group>
      <mesh position={[0, -0.08, 0]} receiveShadow>
        <boxGeometry args={[width, 0.16, depth]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.86} />
        <Edges color="#cbd5e1" threshold={15} />
      </mesh>
      <gridHelper
        args={[Math.floor(width - 1), Math.floor(width - 1), '#94a3b8', '#cbd5e1']}
        position={[0, 0.008, 0]}
      />
    </group>
  );
}

function ExtrudedPlate({
  points2D,
  depth = 0.26,
  color,
  edgeColor = '#1e293b',
  opacity = 1,
}: {
  points2D: [number, number][];
  depth?: number;
  color: string;
  edgeColor?: string;
  opacity?: number;
}) {
  const geometry = useMemo(() => {
    const shape = new THREE.Shape();
    points2D.forEach(([x, y], idx) => {
      if (idx === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    });
    shape.closePath();
    return new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: false,
    });
  }, [points2D, depth]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  return (
    <mesh geometry={geometry} rotation={[-Math.PI / 2, 0, 0]} castShadow receiveShadow>
      <meshStandardMaterial
        color={color}
        roughness={0.34}
        transparent={opacity < 0.99}
        opacity={opacity}
      />
      <Edges color={edgeColor} threshold={15} />
    </mesh>
  );
}

/* ============================================================================
 * Sub-Scene 1: Parallelogram Cut & Translate -> Rectangle (parallelogram_cut)
 * ============================================================================ */

function ParallelogramCutScene({
  solution,
  sample,
}: {
  solution: PlaneMorpherSolution;
  sample: PlaneMorpherSample;
}) {
  const pd = solution.parallelogramDetail;
  if (!pd) return null;

  const scaleFactor = Math.min(1, 5.4 / Math.max(pd.baseCm + pd.slantOffsetCm, pd.heightCm));
  const W = pd.baseCm * scaleFactor;
  const H = pd.heightCm * scaleFactor;
  const S = pd.slantOffsetCm * scaleFactor;

  const originX = -(S + W / 2);
  const originY2D = -H / 2;

  const trapPoints: [number, number][] = useMemo(
    () => [
      [originX + S, originY2D],
      [originX + W, originY2D],
      [originX + W + S, originY2D + H],
      [originX + S, originY2D + H],
    ],
    [originX, originY2D, S, W, H]
  );

  const cutTriPoints: [number, number][] = useMemo(
    () => [
      [originX, originY2D],
      [originX + S, originY2D],
      [originX + S, originY2D + H],
    ],
    [originX, originY2D, S, H]
  );

  const shiftX = sample.translateJoinRatio * W;
  const liftY =
    sample.cutLiftRatio * (1 - sample.translateJoinRatio) * 0.45 +
    Math.sin(sample.translateJoinRatio * Math.PI) * 0.65;

  return (
    <group>
      <LightCuttingMat width={11.2} depth={7.6} />

      {/* Main Right-Side Trapezoid Body */}
      <ExtrudedPlate
        points2D={trapPoints}
        color={sample.formulaLocked ? '#10b981' : '#3b82f6'}
        edgeColor={sample.formulaLocked ? '#065f46' : '#1e3a8a'}
      />

      {/* Detached Left Right-Triangle Sliding by +W to Form Exact Rectangle */}
      <group position={[shiftX, liftY, 0]}>
        <ExtrudedPlate
          points2D={cutTriPoints}
          color="#f59e0b"
          edgeColor="#92400e"
        />
        <SpriteBadge
          text={sample.translateJoinRatio > 0.85 ? '补齐成直角!' : '剪下平移 →'}
          position={[originX + S * 0.55, 0.65, -(originY2D + H * 0.35)]}
          tone="amber"
          scale={0.7}
        />
      </group>

      {/* Altitude Cut Line Indicator */}
      {sample.altitudeLineRatio > 0.05 && (
        <group position={[originX + S, 0.32, 0]}>
          <mesh position={[0, 0, 0]}>
            <boxGeometry args={[0.07, 0.07, H * sample.altitudeLineRatio]} />
            <meshBasicMaterial color="#dc2626" />
          </mesh>
          <SpriteBadge
            text={`高 h = ${formatNumber(pd.heightCm)}${solution.unitLabel}`}
            position={[-0.55, 0.45, 0]}
            tone="bad"
            scale={0.72}
            opacity={sample.altitudeLineRatio}
          />
        </group>
      )}

      {/* Base Dimension Badge */}
      <SpriteBadge
        text={
          sample.formulaLocked
            ? `长 = 底 a = ${formatNumber(pd.baseCm)}${solution.unitLabel}`
            : `底 a = ${formatNumber(pd.baseCm)}${solution.unitLabel}`
        }
        position={[0, 0.42, H / 2 + 0.65]}
        tone={sample.formulaLocked ? 'ok' : 'focus'}
        scale={0.8}
      />
    </group>
  );
}

/* ============================================================================
 * Sub-Scene 2: Triangle / Trapezoid Double & Rotate 180° (triangle_trapezoid_double)
 * ============================================================================ */

function TriangleTrapezoidDoubleScene({
  solution,
  sample,
}: {
  solution: PlaneMorpherSolution;
  sample: PlaneMorpherSample;
}) {
  const dd = solution.doubleDetail;
  if (!dd) return null;

  const rawSpan = dd.combinedBaseCm;
  const scaleFactor = Math.min(0.85, 6.4 / Math.max(rawSpan, dd.heightCm));
  const a = dd.topBaseCm * scaleFactor;
  const b = dd.bottomBaseCm * scaleFactor;
  const H = dd.heightCm * scaleFactor;
  const slantS = Math.max(0.35, Math.abs(b - a) * 0.35);

  const midX = (b + slantS + a) / 2;
  const sceneCenterShiftX = -midX * 0.75;

  const pieceLocalToMid: [number, number][] = useMemo(() => {
    if (dd.doubleShape === 'triangle') {
      return [
        [0 - midX, -H / 2],
        [b - midX, -H / 2],
        [slantS - midX, H / 2],
      ];
    }
    return [
      [0 - midX, -H / 2],
      [b - midX, -H / 2],
      [slantS + a - midX, H / 2],
      [slantS - midX, H / 2],
    ];
  }, [dd.doubleShape, a, b, H, slantS, midX]);

  const undockedOffsetX = (1 - sample.dockParallelogramRatio) * 1.45;
  const undockedLiftY =
    sample.cloneSpawnRatio * (1 - sample.dockParallelogramRatio) * 0.65;
  const cloneOpacity =
    sample.halveHighlightRatio > 0.1
      ? Math.max(0.38, 1 - sample.halveHighlightRatio * 0.55)
      : sample.cloneSpawnRatio;

  return (
    <group>
      <LightCuttingMat width={11.4} depth={7.6} />

      <group position={[sceneCenterShiftX + midX, 0, 0]}>
        <ExtrudedPlate
          points2D={pieceLocalToMid}
          color={sample.halveHighlightRatio > 0.2 ? '#10b981' : '#3b82f6'}
          edgeColor={sample.halveHighlightRatio > 0.2 ? '#065f46' : '#1e3a8a'}
        />

        {sample.cloneSpawnRatio > 0.02 && (
          <group
            position={[undockedOffsetX, undockedLiftY, 0]}
            rotation={[0, sample.rotate180Rad, 0]}
          >
            <ExtrudedPlate
              points2D={pieceLocalToMid}
              color="#f97316"
              edgeColor="#9a3412"
              opacity={cloneOpacity}
            />
          </group>
        )}
      </group>

      <SpriteBadge
        text={
          sample.dockParallelogramRatio > 0.8
            ? dd.doubleShape === 'triangle'
              ? `拼成底 = ${formatNumber(dd.bottomBaseCm)}${solution.unitLabel} 的平行四边形`
              : `大底 = 上底+下底 = ${formatNumber(dd.topBaseCm)}+${formatNumber(dd.bottomBaseCm)} = ${formatNumber(dd.combinedBaseCm)}${solution.unitLabel}`
            : `高 h = ${formatNumber(dd.heightCm)}${solution.unitLabel}`
        }
        position={[0, 0.5, H / 2 + 0.72]}
        tone={sample.dockParallelogramRatio > 0.8 ? 'ok' : 'focus'}
        scale={0.8}
      />

      {sample.halveHighlightRatio > 0.2 && (
        <SpriteBadge
          text={`单块面积 = 平行四边形 ÷ 2 = ${formatNumber(dd.singleAreaSqCm)} 平方${solution.unitLabel}`}
          position={[-0.6, 1.0, 0]}
          tone="ok"
          scale={0.82}
        />
      )}
    </group>
  );
}

/* ============================================================================
 * Sub-Scene 3: 16-Sector Circle Teeth Unroll & Interlock -> πr × r Rectangle
 * ============================================================================ */

function SectorWedgeMesh({
  rIn,
  rOut,
  dTheta,
  color,
  edgeColor,
}: {
  rIn: number;
  rOut: number;
  dTheta: number;
  color: string;
  edgeColor: string;
}) {
  const geometry = useMemo(() => {
    const shape = new THREE.Shape();
    const aStart = Math.PI / 2 - dTheta / 2;
    const aEnd = Math.PI / 2 + dTheta / 2;
    const segs = 12;

    if (rIn <= 0.001) {
      shape.moveTo(0, 0);
      for (let s = 0; s <= segs; s++) {
        const a = aStart + ((aEnd - aStart) * s) / segs;
        shape.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut);
      }
      shape.closePath();
    } else {
      shape.moveTo(Math.cos(aStart) * rIn, Math.sin(aStart) * rIn);
      for (let s = 0; s <= segs; s++) {
        const a = aStart + ((aEnd - aStart) * s) / segs;
        shape.lineTo(Math.cos(a) * rOut, Math.sin(a) * rOut);
      }
      for (let s = segs; s >= 0; s--) {
        const a = aStart + ((aEnd - aStart) * s) / segs;
        shape.lineTo(Math.cos(a) * rIn, Math.sin(a) * rIn);
      }
      shape.closePath();
    }

    return new THREE.ExtrudeGeometry(shape, { depth: 0.24, bevelEnabled: false });
  }, [rIn, rOut, dTheta]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  return (
    <mesh geometry={geometry} rotation={[-Math.PI / 2, 0, 0]} castShadow receiveShadow>
      <meshStandardMaterial color={color} roughness={0.34} />
      <Edges color={edgeColor} threshold={22} />
    </mesh>
  );
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function CircleSectorsRectScene({
  solution,
  sample,
}: {
  solution: PlaneMorpherSolution;
  sample: PlaneMorpherSample;
}) {
  const cd = solution.circleDetail;
  if (!cd) return null;

  const N = cd.sectorCount;
  const halfN = N / 2;
  const dTheta = (Math.PI * 2) / N;

  const R = 2.4;
  const rInnerWorld = cd.isAnnulus ? (cd.innerRadiusCm / cd.radiusCm) * R : 0;
  const toothW = 2 * R * Math.sin(dTheta / 2);
  const rectTotalWidth = halfN * toothW;

  const explodeGap = sample.sliceSectorsRatio * (1 - sample.unrollArcRatio) * 0.16;

  return (
    <group>
      <LightCuttingMat width={12.0} depth={8.0} />

      {/* Upper Orange-Red Teeth */}
      {Array.from({ length: halfN }).map((_, k) => {
        const initRotY = (k - (halfN - 1) / 2) * dTheta;
        const dirX = -Math.sin(initRotY);
        const dirZ = -Math.cos(initRotY);

        const initX = dirX * explodeGap;
        const initZ = dirZ * explodeGap;

        const targetCombX = (k - (halfN - 1) / 2 - 0.25) * toothW;
        const combZ = -R * 1.12;
        const lockedZ = -R * 0.5;

        const curX = lerp(initX, targetCombX, sample.unrollArcRatio);
        const curZ = lerp(
          lerp(initZ, combZ, sample.unrollArcRatio),
          lockedZ,
          sample.interlockTeethRatio
        );
        const targetRot = initRotY >= 0 ? Math.PI : -Math.PI;
        const curRotY = lerp(initRotY, targetRot, sample.unrollArcRatio);

        return (
          <group key={`red-sector-${k}`} position={[curX, 0, curZ]} rotation={[0, curRotY, 0]}>
            <SectorWedgeMesh
              rIn={rInnerWorld}
              rOut={R}
              dTheta={dTheta * 0.992}
              color="#ef4444"
              edgeColor="#991b1b"
            />
          </group>
        );
      })}

      {/* Lower Royal-Blue Teeth */}
      {Array.from({ length: halfN }).map((_, k) => {
        const offsetFromBottom = (k - (halfN - 1) / 2) * dTheta;
        const initRotY = Math.PI + offsetFromBottom;
        const dirX = -Math.sin(initRotY);
        const dirZ = -Math.cos(initRotY);

        const initX = dirX * explodeGap;
        const initZ = dirZ * explodeGap;

        const targetCombX = (k - (halfN - 1) / 2 + 0.25) * toothW;
        const combZ = R * 1.12;
        const lockedZ = R * 0.5;

        const curX = lerp(initX, targetCombX, sample.unrollArcRatio);
        const curZ = lerp(
          lerp(initZ, combZ, sample.unrollArcRatio),
          lockedZ,
          sample.interlockTeethRatio
        );
        const curRotY = lerp(initRotY, Math.PI * 2, sample.unrollArcRatio);

        return (
          <group key={`blue-sector-${k}`} position={[curX, 0, curZ]} rotation={[0, curRotY, 0]}>
            <SectorWedgeMesh
              rIn={rInnerWorld}
              rOut={R}
              dTheta={dTheta * 0.992}
              color="#2563eb"
              edgeColor="#1e3a8a"
            />
          </group>
        );
      })}

      {/* Dimension Callouts when Interlocked into Approximate Rectangle */}
      {sample.interlockTeethRatio > 0.72 && (
        <group>
          <mesh position={[0, 0.28, R * 0.5 + 0.26]}>
            <boxGeometry args={[rectTotalWidth, 0.08, 0.1]} />
            <meshStandardMaterial color="#d97706" roughness={0.3} />
          </mesh>
          <SpriteBadge
            text={`圆周长一半 πr = ${formatNumber(cd.halfCircumferenceCm)}${solution.unitLabel}`}
            position={[0, 0.62, R * 0.5 + 0.75]}
            tone="amber"
            scale={0.86}
            opacity={sample.interlockTeethRatio}
          />

          <mesh position={[rectTotalWidth / 2 + 0.35, 0.28, 0]}>
            <boxGeometry args={[0.1, 0.08, R]} />
            <meshStandardMaterial color="#059669" roughness={0.3} />
          </mesh>
          <SpriteBadge
            text={
              cd.isAnnulus
                ? `环宽 R-r = ${formatNumber(cd.radiusCm - cd.innerRadiusCm)}${solution.unitLabel}`
                : `半径 r = ${formatNumber(cd.radiusCm)}${solution.unitLabel}`
            }
            position={[rectTotalWidth / 2 + 1.35, 0.62, 0]}
            tone="ok"
            scale={0.82}
            opacity={sample.interlockTeethRatio}
          />
        </group>
      )}
    </group>
  );
}

/* ============================================================================
 * Sub-Scene 4: Triangle Interior Angle Sum -> 180° Straight Line (angle_sum_180)
 * ============================================================================ */

function CornerAngleWedge({
  angleRad,
  radius,
  color,
  edgeColor,
  opacity = 1,
}: {
  angleRad: number;
  radius: number;
  color: string;
  edgeColor: string;
  opacity?: number;
}) {
  const geometry = useMemo(() => {
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    const segs = 20;
    for (let s = 0; s <= segs; s++) {
      const a = (angleRad * s) / segs;
      shape.lineTo(Math.cos(a) * radius, Math.sin(a) * radius);
    }
    shape.closePath();
    return new THREE.ExtrudeGeometry(shape, { depth: 0.28, bevelEnabled: false });
  }, [angleRad, radius]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  return (
    <mesh geometry={geometry} rotation={[-Math.PI / 2, 0, 0]} castShadow>
      <meshStandardMaterial
        color={color}
        roughness={0.32}
        transparent={opacity < 0.99}
        opacity={opacity}
      />
      <Edges color={edgeColor} threshold={18} />
    </mesh>
  );
}

function AngleSum180Scene({
  solution,
  sample,
}: {
  solution: PlaneMorpherSolution;
  sample: PlaneMorpherSample;
}) {
  const ad = solution.angleSumDetail;
  if (!ad) return null;

  const aRad = (ad.angleADeg * Math.PI) / 180;
  const bRad = (ad.angleBDeg * Math.PI) / 180;
  const cRad = (ad.angleCDeg * Math.PI) / 180;

  const baseLen = 4.5;
  const sideAC = (baseLen * Math.sin(bRad)) / Math.sin(cRad);
  const Ax = -baseLen / 2;
  const Ay = 0.25;
  const Bx = baseLen / 2;
  const By = 0.25;
  const Cx = Ax + sideAC * Math.cos(aRad);
  const Cy = Ay + sideAC * Math.sin(aRad);

  const triPoints: [number, number][] = useMemo(
    () => [
      [Ax, Ay],
      [Bx, By],
      [Cx, Cy],
    ],
    [Ax, Ay, Bx, By, Cx, Cy]
  );

  const initRotA = 0;
  const initRotB = Math.PI - bRad;
  const initRotC = Math.PI + aRad;

  const targetX = 0;
  const targetZ = 2.05;

  const t = sample.convergeVertexRatio;
  const lift =
    sample.detachLiftRatio * (1 - t) * 0.35 + Math.sin(t * Math.PI) * 0.55;
  const wedgeRadius = 0.88;

  const wedges = [
    {
      key: 'A',
      label: `∠A=${ad.angleADeg}°`,
      angleRad: aRad,
      color: '#ef4444',
      edgeColor: '#991b1b',
      tone: 'bad' as BadgeTone,
      ix: Ax,
      iz: -Ay,
      iRot: initRotA,
      tRot: 0,
    },
    {
      key: 'C',
      label: `∠C=${ad.angleCDeg}°`,
      angleRad: cRad,
      color: '#f59e0b',
      edgeColor: '#92400e',
      tone: 'amber' as BadgeTone,
      ix: Cx,
      iz: -Cy,
      iRot: initRotC,
      tRot: aRad,
    },
    {
      key: 'B',
      label: `∠B=${ad.angleBDeg}°`,
      angleRad: bRad,
      color: '#10b981',
      edgeColor: '#065f46',
      tone: 'ok' as BadgeTone,
      ix: Bx,
      iz: -By,
      iRot: initRotB,
      tRot: Math.PI - bRad,
    },
  ];

  return (
    <group>
      <LightCuttingMat width={11.2} depth={8.0} />

      {/* Soft Slate-Blue Base Triangle Plate */}
      <ExtrudedPlate
        points2D={triPoints}
        depth={0.18}
        color="#dbeafe"
        edgeColor="#2563eb"
        opacity={0.95}
      />

      {/* Straight 180° Reference Line at Target Vertex */}
      <group position={[targetX, 0.04, targetZ]}>
        <mesh>
          <boxGeometry args={[4.4, 0.06, 0.08]} />
          <meshStandardMaterial color="#1d4ed8" roughness={0.3} />
        </mesh>
        <mesh position={[0, 0.05, 0]}>
          <sphereGeometry args={[0.1, 16, 16]} />
          <meshBasicMaterial color="#dc2626" />
        </mesh>
        <SpriteBadge
          text={
            sample.formulaLocked
              ? `平角直线 = ${ad.angleADeg}° + ${ad.angleBDeg}° + ${ad.angleCDeg}° = 180°`
              : '汇聚顶点（平角 180° 标尺线）'
          }
          position={[0, 0.45, 0.65]}
          tone={sample.formulaLocked ? 'ok' : 'focus'}
          scale={0.8}
        />
      </group>

      {/* Three Colored Interior Angle Wedges */}
      {sample.cornerMarkRatio > 0.02 &&
        wedges.map((w) => {
          const curX = lerp(w.ix, targetX, t);
          const curZ = lerp(w.iz, targetZ, t);
          const curRot = lerp(w.iRot, w.tRot, t);
          const midA = curRot + w.angleRad / 2;
          const badgeR = wedgeRadius * 0.62;

          return (
            <group key={w.key}>
              <group
                position={[curX, 0.06 + lift, curZ]}
                rotation={[0, curRot, 0]}
              >
                <CornerAngleWedge
                  angleRad={w.angleRad}
                  radius={wedgeRadius}
                  color={w.color}
                  edgeColor={w.edgeColor}
                  opacity={sample.cornerMarkRatio}
                />
              </group>
              <SpriteBadge
                text={w.label}
                position={[
                  curX + Math.cos(midA) * badgeR,
                  0.6 + lift,
                  curZ - Math.sin(midA) * badgeR,
                ]}
                tone={w.tone}
                scale={0.68}
                opacity={sample.cornerMarkRatio}
              />
            </group>
          );
        })}
    </group>
  );
}

/* ============================================================================
 * Main Exported Stage Component: PlaneMorpherStage (Engine 10)
 * ============================================================================ */

export interface PlaneMorpherStageProps {
  params?: PlaneMorpherParams;
  solution?: PlaneMorpherSolution;
  onParamsChange?: (next: PlaneMorpherParams) => void;
  progress?: number;
  onProgressChange?: (next: number) => void;
  cameraPreset?: CameraPreset;
  camera?: CameraPreset;
  show2DOverlay?: boolean;
  revealVerdict?: boolean;
  spotlight?: SolutionSpotlight | null;
  explainMode?: boolean;
  allowOrbitTouch?: boolean;
  activeStep?: SolutionStep | null;
  className?: string;
}

export function PlaneMorpherStage({
  params: controlledParams,
  solution: controlledSolution,
  onParamsChange,
  progress: controlledProgress,
  onProgressChange,
  cameraPreset,
  camera,
  show2DOverlay = false,
  revealVerdict = false,
  spotlight,
  explainMode = false,
  allowOrbitTouch = true,
}: PlaneMorpherStageProps) {
  const [localParams, setLocalParams] = useState<PlaneMorpherParams>(
    controlledParams ?? DEFAULT_PLANE_MORPHER_PRESETS.circle_16_sectors
  );
  const [localProgress, setLocalProgress] = useState<number>(0);

  useEffect(() => {
    if (controlledParams) {
      setLocalParams(controlledParams);
    }
  }, [controlledParams]);

  const effectiveParams = controlledParams ?? localParams;
  const effectiveProgress = controlledProgress ?? localProgress;
  const effectiveCamera: CameraPreset =
    cameraPreset ?? camera ?? ('iso_45' as CameraPreset);

  const updateParams = (patch: Partial<PlaneMorpherParams>) => {
    const next: PlaneMorpherParams = { ...effectiveParams, ...patch };
    setLocalParams(next);
    onParamsChange?.(next);
  };

  const updateProgress = (val: number) => {
    const clamped = Math.max(0, Math.min(1, val));
    setLocalProgress(clamped);
    onProgressChange?.(clamped);
  };

  const solution = useMemo(
    () => controlledSolution ?? solvePlaneMorpher(effectiveParams),
    [controlledSolution, effectiveParams]
  );

  const sample = useMemo(
    () => samplePlaneMorpher(effectiveParams, solution, effectiveProgress),
    [effectiveParams, solution, effectiveProgress]
  );

  const touchActionStyle = allowOrbitTouch ? 'none' : 'pan-y';
  const showConclusionCapsule = explainMode
    ? effectiveProgress >= 0.9
    : Boolean(revealVerdict) || effectiveProgress >= 0.9;

  const visibleEqCount =
    explainMode && spotlight?.revealEquationLines !== undefined
      ? spotlight.revealEquationLines
      : solution.equationLines.length;

  const modeIcon =
    solution.mode === 'parallelogram_cut'
      ? '✂️'
      : solution.mode === 'triangle_trapezoid_double'
        ? '🔄'
        : solution.mode === 'circle_sectors_rect'
          ? '🍕'
          : '📐';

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
      {/* Top Floating Capsule Pills inside 3D Viewport */}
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
          {modeIcon} {sample.phaseLabel}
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
          {showConclusionCapsule
            ? solution.summaryText
            : solution.mode === 'circle_sectors_rect' && solution.circleDetail
              ? solution.circleDetail.isAnnulus
                ? `外 R=${formatNumber(solution.circleDetail.radiusCm)} · 内 r=${formatNumber(solution.circleDetail.innerRadiusCm)}`
                : `半径 r = ${formatNumber(solution.circleDetail.radiusCm)}${solution.unitLabel} · ${solution.circleDetail.sectorCount} 等份`
              : solution.mode === 'parallelogram_cut' && solution.parallelogramDetail
                ? `底 ${formatNumber(solution.parallelogramDetail.baseCm)}${solution.unitLabel} · 高 ${formatNumber(solution.parallelogramDetail.heightCm)}${solution.unitLabel}`
                : solution.mode === 'triangle_trapezoid_double' && solution.doubleDetail
                  ? `高 h = ${formatNumber(solution.doubleDetail.heightCm)}${solution.unitLabel} · 倍拼转化`
                  : solution.angleSumDetail
                    ? `${solution.angleSumDetail.triangleTypeLabel}内角和推演`
                    : '出入相补面积守恒'}
        </span>
      </div>

      {/* 3D WebGL Viewport (Fixed 236px crisp height on 390x667) */}
      <div style={{ width: '100%', height: 236, touchAction: touchActionStyle }}>
        <Canvas
          shadows
          dpr={[1, 2]}
          camera={{ position: [0, 7.6, 7.6], fov: 40, near: 0.1, far: 60 }}
          style={{ touchAction: touchActionStyle }}
        >
          <color attach="background" args={['#eef2f6']} />
          <ambientLight intensity={0.88} />
          <directionalLight position={[5, 12, 6]} intensity={0.98} castShadow />
          <directionalLight position={[-5, 6, -4]} intensity={0.35} />

          <StageCameraRig
            preset={effectiveCamera}
            allowOrbitTouch={allowOrbitTouch}
          />

          {solution.mode === 'parallelogram_cut' && (
            <ParallelogramCutScene solution={solution} sample={sample} />
          )}
          {solution.mode === 'triangle_trapezoid_double' && (
            <TriangleTrapezoidDoubleScene solution={solution} sample={sample} />
          )}
          {solution.mode === 'circle_sectors_rect' && (
            <CircleSectorsRectScene solution={solution} sample={sample} />
          )}
          {solution.mode === 'angle_sum_180' && (
            <AngleSum180Scene solution={solution} sample={sample} />
          )}
        </Canvas>
      </div>

      {/* 2D Verification & Synced Formula Card */}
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
              {solution.mode === 'circle_sectors_rect'
                ? '🍕 化曲为直对应图（长=πr，宽=r）'
                : solution.mode === 'angle_sum_180'
                  ? '📐 三角形三内角拼 180° 平角卡'
                  : '✂️ 割补倍拼等面积转化卡'}
            </span>
            <span style={{ color: '#047857' }}>
              {showConclusionCapsule ? solution.summaryText : '逐步割补推演'}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            {solution.equationLines.slice(0, visibleEqCount).map((line, idx) => {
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

      {/* Bottom Interactive Explore Controls (Hidden during 🎬 动画讲解 mode) */}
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
          {/* Mode Switcher Pills */}
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: '#475569' }}>模型预设：</span>
            {(
              [
                ['parallelogram_cut', '✂️ 平行四边形割补'],
                ['triangle_trapezoid_double', '🔄 倍拼旋转180°'],
                ['circle_sectors_rect', '🍕 圆扇形咬合'],
                ['angle_sum_180', '📐 内角和180°'],
              ] as [PlaneMorpherMode, string][]
            ).map(([m, label]) => {
              const active = effectiveParams.mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    const preset =
                      m === 'parallelogram_cut'
                        ? DEFAULT_PLANE_MORPHER_PRESETS.parallelogram_classic
                        : m === 'triangle_trapezoid_double'
                          ? DEFAULT_PLANE_MORPHER_PRESETS.trapezoid_double
                          : m === 'circle_sectors_rect'
                            ? DEFAULT_PLANE_MORPHER_PRESETS.circle_16_sectors
                            : DEFAULT_PLANE_MORPHER_PRESETS.triangle_angle_180;
                    setLocalParams(preset);
                    onParamsChange?.(preset);
                    updateProgress(0);
                  }}
                  style={{
                    border: active ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                    borderRadius: 999,
                    padding: '2px 8px',
                    fontSize: 10,
                    fontWeight: 800,
                    background: active ? '#eff6ff' : '#f8fafc',
                    color: active ? '#1d4ed8' : '#334155',
                    cursor: 'pointer',
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {/* Compact Single-Row Progress Scrubber */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: '#334155', whiteSpace: 'nowrap' }}>
              割补进度：
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={effectiveProgress}
              onChange={(e) => updateProgress(Number(e.target.value))}
              style={{ flex: 1, height: 18, margin: 0 }}
            />
            {[
              { label: '原图', val: 0 },
              { label: '展开/旋转', val: 0.56 },
              { label: '拼合结论', val: 1 },
            ].map((st) => (
              <button
                key={st.label}
                type="button"
                onClick={() => updateProgress(st.val)}
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: 5,
                  padding: '2px 6px',
                  fontSize: 10,
                  fontWeight: 700,
                  background: Math.abs(effectiveProgress - st.val) < 0.06 ? '#2563eb' : '#f8fafc',
                  color: Math.abs(effectiveProgress - st.val) < 0.06 ? '#ffffff' : '#475569',
                  cursor: 'pointer',
                }}
              >
                {st.label}
              </button>
            ))}
          </div>

          {/* Mode-Specific Controls */}
          {effectiveParams.mode === 'triangle_trapezoid_double' && (
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>图形切换：</span>
              {(
                [
                  ['triangle', '三角形 S=ah÷2'],
                  ['trapezoid', '梯形 S=(a+b)h÷2'],
                ] as [DoubleShapeKind, string][]
              ).map(([ds, lbl]) => {
                const active = (effectiveParams.doubleShape ?? 'trapezoid') === ds;
                return (
                  <button
                    key={ds}
                    type="button"
                    onClick={() => {
                      const p =
                        ds === 'triangle'
                          ? DEFAULT_PLANE_MORPHER_PRESETS.triangle_double
                          : DEFAULT_PLANE_MORPHER_PRESETS.trapezoid_double;
                      setLocalParams(p);
                      onParamsChange?.(p);
                      updateProgress(0);
                    }}
                    style={{
                      border: active ? '1.5px solid #059669' : '1px solid #cbd5e1',
                      borderRadius: 6,
                      padding: '2px 8px',
                      fontSize: 10.5,
                      fontWeight: 800,
                      background: active ? '#ecfdf5' : '#f8fafc',
                      color: active ? '#047857' : '#475569',
                      cursor: 'pointer',
                    }}
                  >
                    {lbl}
                  </button>
                );
              })}
            </div>
          )}

          {effectiveParams.mode === 'circle_sectors_rect' && (
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>圆/圆环：</span>
              {[
                { label: '实心圆 S=πr²', isAnn: false },
                { label: '圆环 S=π(R²-r²)', isAnn: true },
              ].map((opt) => {
                const active = Boolean(effectiveParams.isAnnulus) === opt.isAnn;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() =>
                      opt.isAnn
                        ? updateParams({ isAnnulus: true, radiusCm: 6, innerRadiusCm: 4 })
                        : updateParams({ isAnnulus: false })
                    }
                    style={{
                      border: active ? '1.5px solid #059669' : '1px solid #cbd5e1',
                      borderRadius: 6,
                      padding: '2px 8px',
                      fontSize: 10.5,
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
            </div>
          )}

          {effectiveParams.mode === 'angle_sum_180' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
              <span style={{ fontWeight: 700, color: '#334155', whiteSpace: 'nowrap' }}>
                调节 ∠A（{solution.angleSumDetail?.angleADeg}°）：
              </span>
              <input
                type="range"
                min={25}
                max={115}
                value={effectiveParams.angleADeg ?? 65}
                onChange={(e) => updateParams({ angleADeg: Number(e.target.value) })}
                style={{ flex: 1 }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default PlaneMorpherStage;
