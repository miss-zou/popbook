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
  BalanceLogicMode,
  BalanceLogicParams,
  BalanceLogicSample,
  BalanceLogicSolution,
  DEFAULT_BALANCE_LOGIC_PRESETS,
  TreePlantingVariant,
  sampleBalanceLogic,
  solveBalanceLogic,
} from '../core/logicMotionExtSolvers';

/* ============================================================================
 * Pure WebGL SpriteBadge (Zero <Html>, crisp HiDPI CanvasTexture for light stage)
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
    const textMetrics = ctx.measureText(text);
    const padX = 28;
    const padY = 16;
    const logicalW = Math.max(96, Math.ceil(textMetrics.width + padX * 2));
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

/* ============================================================================
 * Spotlight Halo Ring (Pure 3D WebGL Mesh)
 * ============================================================================ */

function SpotlightRing({
  position,
  radius = 0.9,
  tone = 'focus',
}: {
  position: [number, number, number];
  radius?: number;
  tone?: 'focus' | 'ok' | 'bad';
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!meshRef.current) return;
    const pulse = 1 + Math.sin(clock.getElapsedTime() * 4.2) * 0.08;
    meshRef.current.scale.set(pulse, pulse, 1);
  });

  const color =
    tone === 'ok' ? '#10b981' : tone === 'bad' ? '#ef4444' : '#2563eb';

  return (
    <mesh
      ref={meshRef}
      position={position}
      rotation={[-Math.PI / 2, 0, 0]}
      renderOrder={4}
    >
      <ringGeometry args={[radius * 0.76, radius, 40]} />
      <meshBasicMaterial
        color={color}
        transparent
        opacity={0.82}
        side={THREE.DoubleSide}
        depthWrite={false}
      />
    </mesh>
  );
}

/* ============================================================================
 * Camera Rig supporting CameraPreset transitions + OrbitControls
 * ============================================================================ */

function StageCameraRig({
  preset,
  allowOrbitTouch,
}: {
  preset: CameraPreset;
  allowOrbitTouch: boolean;
}) {
  const { camera } = useThree();
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const transitionRemainingRef = useRef(0.6);
  const desiredPosRef = useRef(new THREE.Vector3(3.4, 5.5, 9.2));
  const desiredTargetRef = useRef(new THREE.Vector3(0, 1.05, 0));

  useEffect(() => {
    const p = String(preset);
    if (p === 'top_ortho') {
      desiredPosRef.current.set(0, 12.2, 0.01);
      desiredTargetRef.current.set(0, 0.4, 0);
    } else if (p === 'side_low') {
      desiredPosRef.current.set(0, 2.2, 9.8);
      desiredTargetRef.current.set(0, 1.25, 0);
    } else {
      desiredPosRef.current.set(3.4, 5.5, 9.2);
      desiredTargetRef.current.set(0, 1.05, 0);
    }
    transitionRemainingRef.current = 0.65;
  }, [preset]);

  useFrame((_, delta) => {
    if (transitionRemainingRef.current <= 0) return;
    transitionRemainingRef.current = Math.max(
      0,
      transitionRemainingRef.current - delta
    );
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
      minPolarAngle={0.08}
      maxPolarAngle={Math.PI / 2 - 0.05}
      minDistance={4.2}
      maxDistance={20}
    />
  );
}

/* ============================================================================
 * Sub-Scene 1: 3D Brass Equal-Arm Balance Scale (equation_scale)
 * ============================================================================ */

function EquationScaleScene({
  solution,
  sample,
  spotlight,
}: {
  solution: BalanceLogicSolution;
  sample: BalanceLogicSample;
  spotlight?: SolutionSpotlight | null;
}) {
  const eq = solution.equationDetail;
  if (!eq) return null;

  const armHalfLen = 3.25;
  const pivotY = 3.45;
  const tilt = sample.beamTiltRad;
  const leftAnchorX = -armHalfLen * Math.cos(tilt);
  const leftAnchorY = pivotY + armHalfLen * Math.sin(tilt);
  const rightAnchorX = armHalfLen * Math.cos(tilt);
  const rightAnchorY = pivotY - armHalfLen * Math.sin(tilt);
  const hangerDrop = 1.6;
  const leftPanY = leftAnchorY - hangerDrop;
  const rightPanY = rightAnchorY - hangerDrop;

  const renderXBoxes = (
    totalCount: number,
    removedCount: number,
    panX: number,
    panY: number,
    isMainXSide: boolean
  ) => {
    const items: React.ReactNode[] = [];
    for (let i = 0; i < totalCount; i++) {
      const isCancelled = i >= totalCount - removedCount;
      const flyRatio = isCancelled ? sample.cancelXRatio : 0;
      const opacity = isCancelled ? Math.max(0, 1 - flyRatio * 0.92) : 1;
      if (opacity <= 0.03) continue;

      const remainIdx = i;
      const groupOffset =
        !isCancelled && isMainXSide && eq.netXCoeff > 1
          ? (remainIdx - (eq.netXCoeff - 1) / 2) * (0.62 + sample.groupSplitRatio * 0.34)
          : (i - (totalCount - 1) / 2) * 0.56;

      const rowZ = totalCount > 3 ? ((i % 2) - 0.5) * 0.52 : -0.22;
      const flyY = flyRatio * 2.65;
      const flyDriftX = isCancelled ? (panX < 0 ? -0.55 : 0.55) * flyRatio : 0;

      const bx = panX + groupOffset + flyDriftX;
      const by = panY + 0.32 + flyY;

      const isSingleWinner =
        !isCancelled && isMainXSide && sample.revealSingleX && remainIdx === 0;

      items.push(
        <group key={`xbox-${panX}-${i}`} position={[bx, by, rowZ]}>
          <mesh castShadow>
            <boxGeometry args={[0.48, 0.48, 0.48]} />
            <meshStandardMaterial
              color={isCancelled ? '#60a5fa' : isSingleWinner ? '#10b981' : '#2563eb'}
              roughness={0.3}
              transparent={opacity < 0.99}
              opacity={opacity}
            />
            <Edges color={isSingleWinner ? '#065f46' : '#1e3a8a'} threshold={15} />
          </mesh>
          <SpriteBadge
            text={eq.unknownLabel}
            position={[0, 0.42, 0]}
            tone={isSingleWinner ? 'ok' : isCancelled && flyRatio > 0.02 ? 'focus' : 'indigo'}
            scale={0.72}
            opacity={opacity}
          />
        </group>
      );
    }
    return items;
  };

  const renderConstWeights = (
    constVal: number,
    removedVal: number,
    panX: number,
    panY: number,
    isOppositeConstSide: boolean
  ) => {
    if (constVal <= 0) return null;
    const stayVal = Math.max(0, constVal - removedVal);
    const flyRatio = removedVal > 0 ? sample.cancelConstRatio : 0;
    const nodes: React.ReactNode[] = [];

    if (stayVal > 0) {
      const groupCount =
        isOppositeConstSide && eq.netXCoeff > 1 && sample.groupSplitRatio > 0.05
          ? eq.netXCoeff
          : 1;
      for (let g = 0; g < groupCount; g++) {
        const gx =
          groupCount > 1
            ? panX + (g - (groupCount - 1) / 2) * (0.52 + sample.groupSplitRatio * 0.42)
            : panX + 0.15;
        const perGroupVal = stayVal / groupCount;
        nodes.push(
          <group key={`stay-const-${panX}-${g}`} position={[gx, panY + 0.28, 0.35]}>
            <mesh castShadow>
              <cylinderGeometry args={[0.24, 0.28, 0.42, 24]} />
              <meshStandardMaterial
                color="#f59e0b"
                metalness={0.42}
                roughness={0.28}
              />
              <Edges color="#92400e" threshold={20} />
            </mesh>
            <SpriteBadge
              text={`${formatNumber(perGroupVal)}${eq.weightUnit}`}
              position={[0, 0.42, 0]}
              tone={sample.revealSingleX && g === 0 ? 'ok' : 'amber'}
              scale={0.72}
            />
          </group>
        );
      }
    }

    if (removedVal > 0 && flyRatio < 0.97) {
      const opacity = Math.max(0, 1 - flyRatio * 0.95);
      nodes.push(
        <group
          key={`rem-const-${panX}`}
          position={[
            panX + (panX < 0 ? -0.45 : 0.45) * flyRatio,
            panY + 0.28 + flyRatio * 2.6,
            0.38,
          ]}
        >
          <mesh castShadow>
            <cylinderGeometry args={[0.23, 0.27, 0.38, 24]} />
            <meshStandardMaterial
              color="#fbbf24"
              metalness={0.38}
              roughness={0.3}
              transparent
              opacity={opacity}
            />
          </mesh>
          <SpriteBadge
            text={`-${formatNumber(removedVal)}${eq.weightUnit}`}
            position={[0, 0.42, 0]}
            tone="amber"
            scale={0.72}
            opacity={opacity}
          />
        </group>
      );
    }

    return nodes;
  };

  return (
    <group>
      {/* Soft Pop-up Book Tabletop */}
      <mesh position={[0, -0.14, 0]} receiveShadow>
        <boxGeometry args={[11.2, 0.28, 5.6]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.88} />
        <Edges color="#cbd5e1" threshold={15} />
      </mesh>

      {/* Brass stepped pedestal & pillar */}
      <mesh position={[0, 0.16, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[1.1, 1.3, 0.32, 32]} />
        <meshStandardMaterial color="#d97706" metalness={0.48} roughness={0.3} />
        <Edges color="#92400e" threshold={20} />
      </mesh>
      <mesh position={[0, 1.85, 0]} castShadow>
        <cylinderGeometry args={[0.15, 0.22, 3.2, 24]} />
        <meshStandardMaterial color="#f59e0b" metalness={0.5} roughness={0.26} />
      </mesh>

      {/* Dial arch */}
      <mesh position={[0, pivotY + 0.38, -0.12]}>
        <ringGeometry args={[0.48, 0.6, 28, 1, 0, Math.PI]} />
        <meshStandardMaterial
          color="#b45309"
          metalness={0.35}
          roughness={0.35}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Tilting Brass Balance Beam */}
      <group position={[0, pivotY, 0]} rotation={[0, 0, -tilt]}>
        <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
          <cylinderGeometry args={[0.09, 0.09, armHalfLen * 2 + 0.3, 20]} />
          <meshStandardMaterial color="#d97706" metalness={0.55} roughness={0.22} />
        </mesh>
        {/* Pointer needle */}
        <mesh position={[0, 0.36, 0]}>
          <coneGeometry args={[0.08, 0.6, 16]} />
          <meshStandardMaterial
            color={Math.abs(tilt) < 0.01 ? '#059669' : '#d97706'}
          />
        </mesh>
      </group>

      {/* Fulcrum jewel */}
      <mesh position={[0, pivotY, 0.1]}>
        <sphereGeometry args={[0.19, 24, 24]} />
        <meshStandardMaterial color="#f59e0b" metalness={0.6} roughness={0.2} />
      </mesh>

      {/* Left Pan & Suspension Chains */}
      <group>
        <mesh position={[leftAnchorX, leftAnchorY - hangerDrop / 2, 0]}>
          <cylinderGeometry args={[0.028, 0.028, hangerDrop, 10]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.5} roughness={0.3} />
        </mesh>
        <mesh position={[leftAnchorX, leftPanY, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[1.38, 1.22, 0.14, 32]} />
          <meshStandardMaterial color="#d97706" metalness={0.45} roughness={0.3} />
          <Edges color="#92400e" threshold={20} />
        </mesh>
        {renderXBoxes(eq.a, eq.removedX, leftAnchorX, leftPanY, eq.xSide === 'left')}
        {renderConstWeights(
          eq.b,
          eq.xSide === 'left' ? eq.removedConst : Math.min(eq.b, eq.removedConst),
          leftAnchorX,
          leftPanY,
          eq.xSide === 'right'
        )}
      </group>

      {/* Right Pan & Suspension Chains */}
      <group>
        <mesh position={[rightAnchorX, rightAnchorY - hangerDrop / 2, 0]}>
          <cylinderGeometry args={[0.028, 0.028, hangerDrop, 10]} />
          <meshStandardMaterial color="#94a3b8" metalness={0.5} roughness={0.3} />
        </mesh>
        <mesh position={[rightAnchorX, rightPanY, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[1.38, 1.22, 0.14, 32]} />
          <meshStandardMaterial color="#d97706" metalness={0.45} roughness={0.3} />
          <Edges color="#92400e" threshold={20} />
        </mesh>
        {renderXBoxes(eq.c, eq.removedX, rightAnchorX, rightPanY, eq.xSide === 'right')}
        {renderConstWeights(
          eq.d,
          eq.xSide === 'right' ? eq.removedConst : Math.min(eq.d, eq.removedConst),
          rightAnchorX,
          rightPanY,
          eq.xSide === 'left'
        )}
      </group>

      {/* Spotlight halos */}
      {(spotlight?.cells || spotlight?.event) && (
        <>
          <SpotlightRing
            position={[leftAnchorX, leftPanY + 0.09, 0]}
            radius={1.45}
            tone={spotlight?.tone ?? 'focus'}
          />
          <SpotlightRing
            position={[rightAnchorX, rightPanY + 0.09, 0]}
            radius={1.45}
            tone={spotlight?.tone ?? 'focus'}
          />
        </>
      )}

      {sample.revealSingleX && (
        <SpriteBadge
          text={`1个 ${eq.unknownLabel} = ${formatNumber(eq.xValue)} ${eq.weightUnit}`}
          position={[0, 1.15, 1.1]}
          tone="ok"
          scale={0.86}
        />
      )}
    </group>
  );
}

/* ============================================================================
 * Sub-Scene 2: 3D Farmyard Fence Assumption Method (chicken_rabbit)
 * ============================================================================ */

function ChickenRabbitScene({
  solution,
  sample,
  spotlight,
}: {
  solution: BalanceLogicSolution;
  sample: BalanceLogicSample;
  spotlight?: SolutionSpotlight | null;
}) {
  const cr = solution.chickenRabbitDetail;
  if (!cr) return null;

  // Scale corral cleanly even for classic 35-head ("今有雉兔同笼，上有三十五头") problems
  const displayCount = Math.min(cr.totalHeads, 48);
  const cols = Math.min(9, Math.max(3, Math.ceil(Math.sqrt(displayCount * 1.55))));
  const rows = Math.ceil(displayCount / cols);
  const densityScale = displayCount > 14 ? Math.max(0.54, Math.sqrt(13 / displayCount)) : 1;
  const spacingX = 1.44 * densityScale;
  const spacingZ = 1.52 * densityScale;
  const fenceW = Math.max(5.6, cols * spacingX + 1.3);
  const fenceD = Math.max(3.8, rows * spacingZ + 1.35);
  const showPerCritterBadge = displayCount <= 12;

  return (
    <group>
      {/* Bright Meadow Ground */}
      <mesh position={[0, -0.12, 0]} receiveShadow>
        <boxGeometry args={[fenceW + 2.0, 0.24, fenceD + 2.0]} />
        <meshStandardMaterial color="#dcfce7" roughness={0.9} />
        <Edges color="#86efac" threshold={15} />
      </mesh>
      <mesh position={[0, 0.01, 0]} receiveShadow>
        <boxGeometry args={[fenceW, 0.04, fenceD]} />
        <meshStandardMaterial color="#86efac" roughness={0.88} />
      </mesh>

      {/* Wooden Fence Rails & Corner Posts */}
      {[
        [-fenceW / 2, -fenceD / 2],
        [fenceW / 2, -fenceD / 2],
        [-fenceW / 2, fenceD / 2],
        [fenceW / 2, fenceD / 2],
      ].map(([px, pz], idx) => (
        <mesh key={`post-${idx}`} position={[px, 0.52, pz]} castShadow>
          <cylinderGeometry args={[0.09, 0.1, 1.04, 12]} />
          <meshStandardMaterial color="#92400e" roughness={0.78} />
        </mesh>
      ))}
      {[0.32, 0.72].map((ry) => (
        <group key={`rail-${ry}`}>
          <mesh position={[0, ry, -fenceD / 2]} castShadow>
            <boxGeometry args={[fenceW, 0.08, 0.08]} />
            <meshStandardMaterial color="#b45309" roughness={0.75} />
          </mesh>
          <mesh position={[-fenceW / 2, ry, 0]} castShadow>
            <boxGeometry args={[0.08, 0.08, fenceD]} />
            <meshStandardMaterial color="#b45309" roughness={0.75} />
          </mesh>
          <mesh position={[fenceW / 2, ry, 0]} castShadow>
            <boxGeometry args={[0.08, 0.08, fenceD]} />
            <meshStandardMaterial color="#b45309" roughness={0.75} />
          </mesh>
        </group>
      ))}

      {/* Critters inside corral */}
      {Array.from({ length: displayCount }).map((_, idx) => {
        const r = Math.floor(idx / cols);
        const c = idx % cols;
        const x = (c - (cols - 1) / 2) * spacingX;
        const z = (r - (rows - 1) / 2) * spacingZ;

        const targetBInDisplay = Math.round((cr.countB / Math.max(1, cr.totalHeads)) * displayCount);
        const scaledUpgradeFloat = (sample.upgradedFloat / Math.max(1, cr.countB)) * targetBInDisplay;
        const localUpgrade =
          cr.countB > 0 ? Math.max(0, Math.min(1, scaledUpgradeFloat - idx)) : 0;
        const isUpgraded = idx < targetBInDisplay && localUpgrade > 0.02;
        const morphT = idx < targetBInDisplay ? localUpgrade : 0;

        const baseLegScale = Math.max(0.28, sample.assumeBaseLegsRatio);
        const baseLegGlow = Math.max(0, sample.assumeBaseLegsRatio);

        return (
          <group
            key={`critter-${idx}`}
            position={[x, 0, z]}
            scale={[densityScale, densityScale, densityScale]}
          >
            {isUpgraded && morphT > 0.35 && (
              <SpotlightRing position={[0, 0.04, 0]} radius={0.58} tone="ok" />
            )}

            {/* Base Legs — Golden-Yellow Glowing Highlight in Step 1 ("每只亮起两条腿") */}
            {Array.from({ length: cr.animalALegs }).map((__, lIdx) => {
              const lx =
                cr.animalALegs === 1
                  ? 0
                  : (lIdx / (cr.animalALegs - 1) - 0.5) * 0.38;
              return (
                <group key={`base-leg-${lIdx}`}>
                  <mesh
                    position={[lx, 0.23 * baseLegScale, 0.16]}
                    scale={[1, baseLegScale, 1]}
                    castShadow
                  >
                    <cylinderGeometry args={[0.066, 0.066, 0.46, 12]} />
                    <meshStandardMaterial
                      color="#facc15"
                      emissive="#f59e0b"
                      emissiveIntensity={0.85 * baseLegGlow}
                      roughness={0.26}
                    />
                  </mesh>
                  {baseLegGlow > 0.15 && morphT < 0.25 && (
                    <mesh
                      position={[lx, 0.025, 0.16]}
                      rotation={[-Math.PI / 2, 0, 0]}
                    >
                      <ringGeometry args={[0.07, 0.14, 18]} />
                      <meshBasicMaterial
                        color="#facc15"
                        transparent
                        opacity={0.9 * baseLegGlow}
                        side={THREE.DoubleSide}
                      />
                    </mesh>
                  )}
                </group>
              );
            })}

            {/* Added Crimson-Red Legs ("添两条红腿变兔子") */}
            {morphT > 0.02 &&
              Array.from({ length: cr.legsGainPerSwap }).map((__, addIdx) => {
                const lx =
                  cr.legsGainPerSwap === 1
                    ? 0
                    : (addIdx / (cr.legsGainPerSwap - 1) - 0.5) * 0.44;
                return (
                  <group key={`red-leg-${addIdx}`}>
                    <mesh
                      position={[lx, 0.23 * morphT, -0.16]}
                      scale={[1, morphT, 1]}
                      castShadow
                    >
                      <cylinderGeometry args={[0.072, 0.072, 0.48, 12]} />
                      <meshStandardMaterial
                        color="#ef4444"
                        emissive="#dc2626"
                        emissiveIntensity={0.75}
                        roughness={0.26}
                      />
                    </mesh>
                    <mesh
                      position={[lx, 0.028, -0.16]}
                      rotation={[-Math.PI / 2, 0, 0]}
                    >
                      <ringGeometry args={[0.075, 0.15, 18]} />
                      <meshBasicMaterial
                        color="#ef4444"
                        transparent
                        opacity={0.9 * morphT}
                        side={THREE.DoubleSide}
                      />
                    </mesh>
                  </group>
                );
              })}

            {/* Critter Body & Head */}
            <group position={[0, 0.58 + morphT * 0.06, 0]}>
              <mesh castShadow>
                <sphereGeometry args={[0.34, 20, 20]} />
                <meshStandardMaterial
                  color={morphT > 0.25 ? '#ffffff' : '#fde047'}
                  roughness={0.4}
                />
              </mesh>
              <mesh position={[-0.11, 0.1, 0.3]}>
                <sphereGeometry args={[0.042, 10, 10]} />
                <meshBasicMaterial color="#0f172a" />
              </mesh>
              <mesh position={[0.11, 0.1, 0.3]}>
                <sphereGeometry args={[0.042, 10, 10]} />
                <meshBasicMaterial color="#0f172a" />
              </mesh>

              {morphT <= 0.12 ? (
                <>
                  <mesh position={[0, 0.34, 0]}>
                    <sphereGeometry args={[0.09, 12, 12]} />
                    <meshStandardMaterial color="#ef4444" />
                  </mesh>
                  <mesh position={[0, 0.02, 0.35]} rotation={[Math.PI / 2, 0, 0]}>
                    <coneGeometry args={[0.07, 0.14, 12]} />
                    <meshStandardMaterial color="#f97316" />
                  </mesh>
                </>
              ) : (
                <>
                  <mesh
                    position={[-0.12, 0.24 + 0.24 * morphT, -0.02]}
                    scale={[1, morphT, 1]}
                    rotation={[0, 0, 0.12]}
                    castShadow
                  >
                    <capsuleGeometry args={[0.068, 0.36, 8, 12]} />
                    <meshStandardMaterial color="#f472b6" roughness={0.38} />
                  </mesh>
                  <mesh
                    position={[0.12, 0.24 + 0.24 * morphT, -0.02]}
                    scale={[1, morphT, 1]}
                    rotation={[0, 0, -0.12]}
                    castShadow
                  >
                    <capsuleGeometry args={[0.068, 0.36, 8, 12]} />
                    <meshStandardMaterial color="#f472b6" roughness={0.38} />
                  </mesh>
                </>
              )}
            </group>

            {showPerCritterBadge && (
              <SpriteBadge
                text={
                  morphT > 0.35
                    ? `${cr.animalBName}(+${cr.legsGainPerSwap}腿)`
                    : `${cr.animalAName}(${cr.animalALegs}腿)`
                }
                position={[0, 1.36, 0]}
                tone={morphT > 0.35 ? 'bad' : 'amber'}
                scale={0.64}
              />
            )}
          </group>
        );
      })}

      {/* Step 1 Golden Assumption Callout */}
      {sample.assumeBaseLegsRatio > 0.2 && sample.missingGapShowRatio <= 0.08 && (
        <SpriteBadge
          text={`假设全是${cr.animalAName}：${cr.totalHeads} × ${cr.animalALegs} = ${cr.assumedAllALegs} ${cr.legUnitLabel}`}
          position={[0, 1.82, fenceD / 2 + 0.25]}
          tone="amber"
          scale={0.84}
          opacity={sample.assumeBaseLegsRatio}
        />
      )}

      {/* Missing Legs Gap Callout */}
      {sample.missingGapShowRatio > 0.05 && (
        <SpriteBadge
          text={
            spotlight?.gap
              ? `少算 ${cr.missingLegs} ${cr.legUnitLabel}！每添 ${cr.legsGainPerSwap} 红腿换 1 只${cr.animalBName}`
              : `已添红腿：${sample.upgradedCount * cr.legsGainPerSwap}/${cr.missingLegs} ${cr.legUnitLabel}（${cr.animalBName}${sample.upgradedCount}只）`
          }
          position={[0, 1.85, fenceD / 2 + 0.25]}
          tone={spotlight?.gap ? 'bad' : 'ok'}
          scale={0.86}
          opacity={sample.missingGapShowRatio}
        />
      )}
    </group>
  );
}

/* ============================================================================
 * Sub-Scene 3: 3D Scenic Trail / Circular Pond Tree Planting (tree_planting)
 * ============================================================================ */

function StylizedTree({
  position,
  scale = 1,
  highlighted = false,
  label,
}: {
  position: [number, number, number];
  scale?: number;
  highlighted?: boolean;
  label?: string;
}) {
  if (scale <= 0.02) return null;
  return (
    <group position={position} scale={[scale, scale, scale]}>
      {highlighted && (
        <SpotlightRing position={[0, 0.04, 0]} radius={0.55} tone="ok" />
      )}
      <mesh position={[0, 0.35, 0]} castShadow>
        <cylinderGeometry args={[0.08, 0.11, 0.7, 12]} />
        <meshStandardMaterial color="#92400e" roughness={0.82} />
      </mesh>
      <mesh position={[0, 0.92, 0]} castShadow>
        <coneGeometry args={[0.42, 0.85, 16]} />
        <meshStandardMaterial
          color={highlighted ? '#10b981' : '#16a34a'}
          roughness={0.55}
        />
      </mesh>
      <mesh position={[0, 1.35, 0]} castShadow>
        <coneGeometry args={[0.32, 0.7, 16]} />
        <meshStandardMaterial color="#22c55e" roughness={0.5} />
      </mesh>
      {label && (
        <SpriteBadge
          text={label}
          position={[0, 1.92, 0]}
          tone={highlighted ? 'ok' : 'neutral'}
          scale={0.64}
        />
      )}
    </group>
  );
}

function ObstaclePillar({
  position,
  label,
}: {
  position: [number, number, number];
  label: string;
}) {
  return (
    <group position={position}>
      <mesh position={[0, 0.45, 0]} castShadow>
        <boxGeometry args={[0.46, 0.9, 0.46]} />
        <meshStandardMaterial color="#ef4444" roughness={0.42} />
        <Edges color="#991b1b" threshold={15} />
      </mesh>
      <SpriteBadge
        text={label}
        position={[0, 1.16, 0]}
        tone="bad"
        scale={0.64}
      />
    </group>
  );
}

function TreePlantingScene({
  solution,
  sample,
}: {
  solution: BalanceLogicSolution;
  sample: BalanceLogicSample;
}) {
  const tp = solution.treePlantingDetail;
  if (!tp) return null;

  if (tp.isClosedLoop) {
    const pondRadius = 3.05;
    const intervals = tp.intervals;

    return (
      <group>
        {/* Bright Turf Park Base */}
        <mesh position={[0, -0.14, 0]} receiveShadow>
          <cylinderGeometry args={[4.9, 5.1, 0.28, 48]} />
          <meshStandardMaterial color="#bbf7d0" roughness={0.9} />
        </mesh>
        {/* Stone circular path */}
        <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <ringGeometry args={[pondRadius - 0.36, pondRadius + 0.36, 64]} />
          <meshStandardMaterial color="#f8fafc" roughness={0.75} side={THREE.DoubleSide} />
        </mesh>
        {/* Crystal-blue pond water */}
        <mesh position={[0, 0.01, 0]} receiveShadow>
          <cylinderGeometry args={[pondRadius - 0.36, pondRadius - 0.36, 0.08, 48]} />
          <meshStandardMaterial
            color="#38bdf8"
            roughness={0.18}
            transparent
            opacity={0.9}
          />
        </mesh>

        {/* Interval arc markers */}
        {Array.from({ length: intervals }).map((_, idx) => {
          const vis = Math.max(0, Math.min(1, sample.intervalRevealFloat - idx));
          if (vis <= 0.02) return null;
          const a0 = (idx / intervals) * Math.PI * 2;
          const aMid = ((idx + 0.5) / intervals) * Math.PI * 2;
          const segLen = (Math.PI * 2) / intervals;
          const mx = Math.cos(aMid) * (pondRadius + 0.56);
          const mz = Math.sin(aMid) * (pondRadius + 0.56);
          return (
            <group key={`pond-seg-${idx}`}>
              <mesh
                position={[0, 0.05, 0]}
                rotation={[-Math.PI / 2, 0, -a0]}
              >
                <ringGeometry
                  args={[
                    pondRadius + 0.4,
                    pondRadius + 0.54,
                    20,
                    1,
                    0,
                    segLen * vis * 0.94,
                  ]}
                />
                <meshBasicMaterial
                  color={idx % 2 === 0 ? '#2563eb' : '#f59e0b'}
                  side={THREE.DoubleSide}
                />
              </mesh>
              <SpriteBadge
                text={`第${idx + 1}段`}
                position={[mx, 0.42, mz]}
                tone="focus"
                scale={0.6}
                opacity={vis}
              />
            </group>
          );
        })}

        {/* Planted Pond Willows */}
        {Array.from({ length: tp.treesPerSide }).map((_, idx) => {
          const scale = Math.max(0, Math.min(1, sample.treePlantFloat - idx));
          const angle = (idx / intervals) * Math.PI * 2;
          const tx = Math.cos(angle) * pondRadius;
          const tz = Math.sin(angle) * pondRadius;
          return (
            <StylizedTree
              key={`pond-tree-${idx}`}
              position={[tx, 0.02, tz]}
              scale={scale}
              highlighted={idx === 0 && sample.endpointHighlight}
              label={
                idx === 0 && sample.endpointHighlight
                  ? '首尾重合!'
                  : `#${idx + 1}`
              }
            />
          );
        })}
      </group>
    );
  }

  // Linear Scenic Trail
  const trailSpan = 8.2;
  const startX = -trailSpan / 2;
  const stepX = trailSpan / tp.intervals;
  const sideOffsets = tp.bothSides ? [-1.02, 1.02] : [-0.75];

  const treeNodeIndices: number[] = [];
  if (tp.variant === 'both_ends') {
    for (let i = 0; i <= tp.intervals; i++) treeNodeIndices.push(i);
  } else if (tp.variant === 'one_end') {
    for (let i = 1; i <= tp.intervals; i++) treeNodeIndices.push(i);
  } else {
    for (let i = 1; i < tp.intervals; i++) treeNodeIndices.push(i);
  }

  return (
    <group>
      {/* Bright Park Lawn & Paved Walkway */}
      <mesh position={[0, -0.14, 0]} receiveShadow>
        <boxGeometry args={[trailSpan + 2.4, 0.28, 4.2]} />
        <meshStandardMaterial color="#bbf7d0" roughness={0.88} />
        <Edges color="#86efac" threshold={15} />
      </mesh>
      <mesh position={[0, 0.02, 0]} receiveShadow>
        <boxGeometry args={[trailSpan + 0.4, 0.06, 1.15]} />
        <meshStandardMaterial color="#f8fafc" roughness={0.7} />
        <Edges color="#cbd5e1" threshold={15} />
      </mesh>

      {/* Interval Measuring Rulers */}
      {Array.from({ length: tp.intervals }).map((_, idx) => {
        const vis = Math.max(0, Math.min(1, sample.intervalRevealFloat - idx));
        if (vis <= 0.02) return null;
        const segCenterX = startX + (idx + 0.5 * vis) * stepX;
        return (
          <group key={`lin-seg-${idx}`}>
            <mesh position={[segCenterX, 0.08, 0.25]}>
              <boxGeometry args={[stepX * 0.92 * vis, 0.08, 0.22]} />
              <meshStandardMaterial
                color={idx % 2 === 0 ? '#2563eb' : '#f59e0b'}
                roughness={0.35}
              />
            </mesh>
            {tp.intervals <= 10 && (
              <SpriteBadge
                text={`${formatNumber(tp.intervalLengthM)}m`}
                position={[startX + (idx + 0.5) * stepX, 0.48, 0.35]}
                tone={idx % 2 === 0 ? 'focus' : 'amber'}
                scale={0.62}
                opacity={vis}
              />
            )}
          </group>
        );
      })}

      {/* Obstacle pillars when end is not planted */}
      {(tp.variant === 'neither_end' || tp.variant === 'one_end') && (
        <ObstaclePillar position={[startX, 0.02, -0.75]} label="起点不栽" />
      )}
      {tp.variant === 'neither_end' && (
        <ObstaclePillar
          position={[startX + trailSpan, 0.02, -0.75]}
          label="终点不栽"
        />
      )}

      {/* Planted Trees */}
      {sideOffsets.map((zOff, sIdx) =>
        treeNodeIndices.map((nodeIdx, orderIdx) => {
          const scale = Math.max(
            0,
            Math.min(1, sample.treePlantFloat - orderIdx)
          );
          const tx = startX + nodeIdx * stepX;
          const isExtraStart =
            tp.variant === 'both_ends' &&
            nodeIdx === 0 &&
            sample.endpointHighlight;
          return (
            <StylizedTree
              key={`tree-${sIdx}-${nodeIdx}`}
              position={[tx, 0.02, zOff]}
              scale={scale}
              highlighted={isExtraStart}
              label={
                sIdx === 0 && tp.treesPerSide <= 12
                  ? isExtraStart
                    ? '起点+1棵!'
                    : `#${orderIdx + 1}`
                  : undefined
              }
            />
          );
        })
      )}
    </group>
  );
}

/* ============================================================================
 * Main Exported Stage Component: BalanceLogicStage (Engine 8)
 * ============================================================================ */

export interface BalanceLogicStageProps {
  params?: BalanceLogicParams;
  solution?: BalanceLogicSolution;
  onParamsChange?: (next: BalanceLogicParams) => void;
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

export function BalanceLogicStage({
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
}: BalanceLogicStageProps) {
  const [localParams, setLocalParams] = useState<BalanceLogicParams>(
    controlledParams ?? DEFAULT_BALANCE_LOGIC_PRESETS.eq_both_sides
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

  const updateParams = (patch: Partial<BalanceLogicParams>) => {
    const next: BalanceLogicParams = { ...effectiveParams, ...patch };
    setLocalParams(next);
    onParamsChange?.(next);
  };

  const updateProgress = (val: number) => {
    const clamped = Math.max(0, Math.min(1, val));
    setLocalProgress(clamped);
    onProgressChange?.(clamped);
  };

  const solution = useMemo(
    () => controlledSolution ?? solveBalanceLogic(effectiveParams),
    [controlledSolution, effectiveParams]
  );

  const sample = useMemo(
    () => sampleBalanceLogic(effectiveParams, solution, effectiveProgress),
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
    solution.mode === 'equation_scale'
      ? '⚖️'
      : solution.mode === 'chicken_rabbit'
        ? '🐰'
        : '🌲';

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
            : solution.mode === 'chicken_rabbit' && solution.chickenRabbitDetail
              ? `已知：${solution.chickenRabbitDetail.totalHeads} 头 · ${solution.chickenRabbitDetail.totalLegs} ${solution.chickenRabbitDetail.legUnitLabel}`
              : solution.mode === 'equation_scale' && solution.equationDetail
                ? `已知：${solution.equationDetail.initialEquation}`
                : solution.treePlantingDetail
                  ? `全长 ${formatNumber(solution.treePlantingDetail.totalLengthM)}m · 间隔 ${formatNumber(solution.treePlantingDetail.intervalLengthM)}m`
                  : '逐步推演'}
        </span>
      </div>

      {/* 3D WebGL Viewport (Fixed 236px crisp height on 390x667) */}
      <div style={{ width: '100%', height: 236, touchAction: touchActionStyle }}>
        <Canvas
          shadows
          dpr={[1, 2]}
          camera={{ position: [3.4, 5.5, 9.2], fov: 40, near: 0.1, far: 60 }}
          style={{ touchAction: touchActionStyle }}
        >
          <color attach="background" args={['#eef2f6']} />
          <ambientLight intensity={0.88} />
          <directionalLight position={[6, 11, 7]} intensity={0.98} castShadow />
          <directionalLight position={[-5, 5, -4]} intensity={0.35} />

          <StageCameraRig
            preset={effectiveCamera}
            allowOrbitTouch={allowOrbitTouch}
          />

          {solution.mode === 'equation_scale' && (
            <EquationScaleScene
              solution={solution}
              sample={sample}
              spotlight={spotlight}
            />
          )}
          {solution.mode === 'chicken_rabbit' && (
            <ChickenRabbitScene
              solution={solution}
              sample={sample}
              spotlight={spotlight}
            />
          )}
          {solution.mode === 'tree_planting' && (
            <TreePlantingScene solution={solution} sample={sample} />
          )}
        </Canvas>
      </div>

      {/* 2D Verification & Synced Step-by-Step Equation Card */}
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
              {solution.mode === 'equation_scale'
                ? '⚖️ 等式天平同源变形卡'
                : solution.mode === 'chicken_rabbit'
                  ? '🐔🐰 假设法数量对照卡'
                  : '🌲 间隔数与棵数关系卡'}
            </span>
            <span style={{ color: '#047857' }}>
              {showConclusionCapsule ? solution.summaryText : '逐步推演中…'}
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
                ['equation_scale', '⚖️ 天平解方程'],
                ['chicken_rabbit', '🐰 鸡兔添腿'],
                ['tree_planting', '🌲 植树间隔'],
              ] as [BalanceLogicMode, string][]
            ).map(([m, label]) => {
              const active = effectiveParams.mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    const preset =
                      m === 'equation_scale'
                        ? DEFAULT_BALANCE_LOGIC_PRESETS.eq_both_sides
                        : m === 'chicken_rabbit'
                          ? DEFAULT_BALANCE_LOGIC_PRESETS.chicken_rabbit_classic
                          : DEFAULT_BALANCE_LOGIC_PRESETS.tree_both_ends;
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
              推演进度：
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
              { label: '看条件', val: 0 },
              { label: '关键变形', val: 0.52 },
              { label: '结论', val: 1 },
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

          {/* Mode-Specific Parameter Controls */}
          {effectiveParams.mode === 'equation_scale' && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>快切方程：</span>
              {[
                { label: '3x + 5 = 20', preset: DEFAULT_BALANCE_LOGIC_PRESETS.eq_one_side },
                { label: '4x + 2 = 2x + 14', preset: DEFAULT_BALANCE_LOGIC_PRESETS.eq_both_sides },
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => {
                    setLocalParams(item.preset);
                    onParamsChange?.(item.preset);
                    updateProgress(0);
                  }}
                  style={{
                    border: '1px solid #fed7aa',
                    borderRadius: 6,
                    padding: '2px 8px',
                    fontSize: 10.5,
                    fontWeight: 800,
                    background: '#fff7ed',
                    color: '#c2410c',
                    cursor: 'pointer',
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}

          {effectiveParams.mode === 'chicken_rabbit' && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
                gap: 8,
                fontSize: 11,
              }}
            >
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>总头数({solution.chickenRabbitDetail?.totalHeads})</span>
                <input
                  type="range"
                  min={4}
                  max={Math.max(16, solution.chickenRabbitDetail?.totalHeads ?? 8)}
                  value={solution.chickenRabbitDetail?.totalHeads ?? 8}
                  onChange={(e) => updateParams({ totalHeads: Number(e.target.value) })}
                  style={{ flex: 1 }}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>总腿数({solution.chickenRabbitDetail?.totalLegs})</span>
                <input
                  type="range"
                  min={(solution.chickenRabbitDetail?.totalHeads ?? 8) * 2}
                  max={(solution.chickenRabbitDetail?.totalHeads ?? 8) * 4}
                  step={2}
                  value={solution.chickenRabbitDetail?.totalLegs ?? 26}
                  onChange={(e) => updateParams({ totalLegs: Number(e.target.value) })}
                  style={{ flex: 1 }}
                />
              </label>
            </div>
          )}

          {effectiveParams.mode === 'tree_planting' && (
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>栽法切换：</span>
              {(
                [
                  ['both_ends', false, '两端都栽 (+1)'],
                  ['one_end', true, '圆池封闭 (=间隔)'],
                  ['neither_end', false, '两端不栽 (-1)'],
                ] as [TreePlantingVariant, boolean, string][]
              ).map(([v, loop, lbl]) => {
                const active =
                  effectiveParams.treeVariant === v &&
                  Boolean(effectiveParams.isClosedLoop) === loop;
                return (
                  <button
                    key={`${v}-${loop}`}
                    type="button"
                    onClick={() => updateParams({ treeVariant: v, isClosedLoop: loop })}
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
        </div>
      )}
    </div>
  );
}

export default BalanceLogicStage;
