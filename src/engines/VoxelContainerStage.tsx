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
  DEFAULT_VOXEL_CONTAINER_PRESETS,
  TankShapeKind,
  VoxelContainerMode,
  VoxelContainerParams,
  VoxelContainerSample,
  VoxelContainerSolution,
  sampleVoxelContainer,
  solveVoxelContainer,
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
  const desiredPosRef = useRef(new THREE.Vector3(4.1, 5.5, 9.2));
  const desiredTargetRef = useRef(new THREE.Vector3(0, 1.4, 0));

  useEffect(() => {
    const p = String(preset);
    if (p === 'top_ortho') {
      desiredPosRef.current.set(0, 12.6, 0.01);
      desiredTargetRef.current.set(0, 0.5, 0);
    } else if (p === 'side_low') {
      desiredPosRef.current.set(0, 2.05, 10.0);
      desiredTargetRef.current.set(0, 1.5, 0);
    } else {
      desiredPosRef.current.set(4.1, 5.5, 9.2);
      desiredTargetRef.current.set(0, 1.4, 0);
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
      minPolarAngle={0.08}
      maxPolarAngle={Math.PI / 2 - 0.05}
      minDistance={4.4}
      maxDistance={22}
    />
  );
}

/* ============================================================================
 * Sub-Scene 1: 3D Voxel Stacks + Front/Left/Top Projection Screens + X-Ray Layers
 * ============================================================================ */

const LAYER_COLORS = ['#2563eb', '#0ea5e9', '#f59e0b', '#ec4899', '#10b981'];

function VoxelThreeViewsScene({
  solution,
  sample,
}: {
  solution: VoxelContainerSolution;
  sample: VoxelContainerSample;
}) {
  const tv = solution.threeViewsDetail;
  if (!tv) return null;

  const cubeSize = 0.72;
  const gap = 0.05;
  const pitch = cubeSize + gap;
  const originX = -((tv.cols - 1) * pitch) / 2;
  const originZ = -((tv.rows - 1) * pitch) / 2;

  return (
    <group>
      {/* Bright Lab Turntable Base */}
      <mesh position={[0, -0.14, 0]} receiveShadow>
        <boxGeometry args={[12.2, 0.28, 9.0]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.88} />
        <Edges color="#cbd5e1" threshold={15} />
      </mesh>

      {/* Voxel Building Stack */}
      <group>
        {tv.heightGrid.map((rowArr, r) =>
          rowArr.map((colH, c) => {
            const x = originX + c * pitch;
            const z = originZ + r * pitch;

            return (
              <group key={`cell-${r}-${c}`}>
                {colH > 0 && sample.topProjectRatio > 0.05 && (
                  <mesh position={[x, 0.02, z]} rotation={[-Math.PI / 2, 0, 0]}>
                    <planeGeometry args={[cubeSize * 0.96, cubeSize * 0.96]} />
                    <meshBasicMaterial
                      color="#10b981"
                      transparent
                      opacity={sample.topProjectRatio * 0.45}
                      side={THREE.DoubleSide}
                    />
                  </mesh>
                )}

                {Array.from({ length: colH }).map((_, lv) => {
                  const ySpread = lv * sample.layerXraySpread * 0.65;
                  const y = cubeSize / 2 + lv * pitch + ySpread;
                  const isHiddenUnder = lv < colH - 1;
                  const color =
                    sample.layerXraySpread > 0.3 && isHiddenUnder
                      ? '#f59e0b'
                      : LAYER_COLORS[lv % LAYER_COLORS.length];
                  return (
                    <mesh key={`vox-${r}-${c}-${lv}`} position={[x, y, z]} castShadow receiveShadow>
                      <boxGeometry args={[cubeSize, cubeSize, cubeSize]} />
                      <meshStandardMaterial color={color} roughness={0.32} />
                      <Edges color="#1e293b" threshold={15} />
                    </mesh>
                  );
                })}
              </group>
            );
          })
        )}

        {sample.layerXraySpread > 0.4 &&
          tv.layerCounts.map((cnt, lv) => {
            const y =
              cubeSize / 2 + lv * pitch + lv * sample.layerXraySpread * 0.65;
            return (
              <SpriteBadge
                key={`layer-badge-${lv}`}
                text={`第${lv + 1}层: ${cnt}块`}
                position={[
                  (tv.cols * pitch) / 2 + 1.15,
                  y,
                  0,
                ]}
                tone="amber"
                scale={0.65}
                opacity={sample.layerXraySpread}
              />
            );
          })}
      </group>

      {/* 1) Back Projection Screen: 正视图 */}
      <group position={[0, 1.75, -3.15]}>
        <mesh>
          <boxGeometry
            args={[tv.cols * pitch + 0.6, tv.maxHeight * pitch + 0.6, 0.08]}
          />
          <meshStandardMaterial color="#ffffff" roughness={0.75} />
          <Edges color="#94a3b8" threshold={15} />
        </mesh>
        {tv.frontViewCols.map((colMax, c) =>
          Array.from({ length: tv.maxHeight }).map((_, lv) => {
            const active = lv < colMax;
            const px = (c - (tv.cols - 1) / 2) * pitch;
            const py = (lv - (tv.maxHeight - 1) / 2) * pitch;
            return (
              <mesh key={`fv-${c}-${lv}`} position={[px, py, 0.06]}>
                <planeGeometry args={[cubeSize * 0.9, cubeSize * 0.9]} />
                <meshBasicMaterial
                  color={active ? '#2563eb' : '#e2e8f0'}
                  transparent
                  opacity={active ? 0.3 + sample.frontProjectRatio * 0.7 : 0.8}
                />
              </mesh>
            );
          })
        )}
        <SpriteBadge
          text={`正视图 (${tv.frontSquareCount}格)`}
          position={[0, (tv.maxHeight * pitch) / 2 + 0.62, 0.1]}
          tone="focus"
          scale={0.72}
        />
      </group>

      {/* 2) Left Projection Screen: 左视图 */}
      <group position={[-3.55, 1.75, 0]} rotation={[0, Math.PI / 2, 0]}>
        <mesh>
          <boxGeometry
            args={[tv.rows * pitch + 0.6, tv.maxHeight * pitch + 0.6, 0.08]}
          />
          <meshStandardMaterial color="#ffffff" roughness={0.75} />
          <Edges color="#94a3b8" threshold={15} />
        </mesh>
        {tv.leftViewRows.map((rowMax, r) =>
          Array.from({ length: tv.maxHeight }).map((_, lv) => {
            const active = lv < rowMax;
            const px = ((tv.rows - 1) / 2 - r) * pitch;
            const py = (lv - (tv.maxHeight - 1) / 2) * pitch;
            return (
              <mesh key={`lv-${r}-${lv}`} position={[px, py, 0.06]}>
                <planeGeometry args={[cubeSize * 0.9, cubeSize * 0.9]} />
                <meshBasicMaterial
                  color={active ? '#f59e0b' : '#e2e8f0'}
                  transparent
                  opacity={active ? 0.3 + sample.leftProjectRatio * 0.7 : 0.8}
                />
              </mesh>
            );
          })
        )}
        <SpriteBadge
          text={`左视图 (${tv.leftSquareCount}格)`}
          position={[0, (tv.maxHeight * pitch) / 2 + 0.62, 0.1]}
          tone="amber"
          scale={0.72}
        />
      </group>

      {/* 3) Right Tilted Blueprint Board: 俯视图 */}
      <group
        position={[3.65, 1.65, -0.8]}
        rotation={[-0.35, -0.42, 0]}
      >
        <mesh>
          <boxGeometry
            args={[tv.cols * pitch + 0.6, tv.rows * pitch + 0.6, 0.08]}
          />
          <meshStandardMaterial color="#ffffff" roughness={0.75} />
          <Edges color="#94a3b8" threshold={15} />
        </mesh>
        {tv.topViewGrid.map((rowBools, r) =>
          rowBools.map((active, c) => {
            const px = (c - (tv.cols - 1) / 2) * pitch;
            const py = ((tv.rows - 1) / 2 - r) * pitch;
            return (
              <mesh key={`topv-${r}-${c}`} position={[px, py, 0.06]}>
                <planeGeometry args={[cubeSize * 0.9, cubeSize * 0.9]} />
                <meshBasicMaterial
                  color={active ? '#10b981' : '#e2e8f0'}
                  transparent
                  opacity={active ? 0.3 + sample.topProjectRatio * 0.7 : 0.8}
                />
              </mesh>
            );
          })
        )}
        <SpriteBadge
          text={`俯视图 (${tv.topSquareCount}格)`}
          position={[0, (tv.rows * pitch) / 2 + 0.62, 0.1]}
          tone="ok"
          scale={0.72}
        />
      </group>
    </group>
  );
}

/* ============================================================================
 * Sub-Scene 2: Cuboid Unit-Cube Layer-by-Layer Measure (cuboid_measure)
 * ============================================================================ */

function CuboidMeasureScene({
  solution,
  sample,
}: {
  solution: VoxelContainerSolution;
  sample: VoxelContainerSample;
}) {
  const cd = solution.cuboidDetail;
  if (!cd) return null;

  const uSize = 0.68;
  const gap = 0.04;
  const pitch = uSize + gap;
  const totalW = cd.lengthCm * pitch;
  const totalH = cd.heightCm * pitch;
  const totalD = cd.widthCm * pitch;

  const cubes: { x: number; y: number; z: number; idx: number; lv: number }[] = [];
  let idx = 0;
  for (let lv = 0; lv < cd.heightCm; lv++) {
    for (let r = 0; r < cd.widthCm; r++) {
      for (let c = 0; c < cd.lengthCm; c++) {
        cubes.push({
          x: (c - (cd.lengthCm - 1) / 2) * pitch,
          y: uSize / 2 + lv * pitch,
          z: (r - (cd.widthCm - 1) / 2) * pitch,
          idx: idx++,
          lv,
        });
      }
    }
  }

  return (
    <group>
      <mesh position={[0, -0.14, 0]} receiveShadow>
        <boxGeometry args={[10.6, 0.28, 8.0]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.88} />
        <Edges color="#cbd5e1" threshold={15} />
      </mesh>

      {/* Transparent Outer Cuboid Wireframe Bounding Box */}
      <mesh position={[0, totalH / 2, 0]}>
        <boxGeometry args={[totalW + 0.08, totalH + 0.08, totalD + 0.08]} />
        <meshStandardMaterial
          color={sample.surfaceGlowRatio > 0.2 ? '#38bdf8' : '#cbd5e1'}
          transparent
          opacity={0.18 + sample.surfaceGlowRatio * 0.2}
          roughness={0.18}
        />
        <Edges color="#475569" threshold={15} />
      </mesh>

      {/* Placed 1 cm³ Unit Cubes */}
      {cubes.map((cube) => {
        const vis = Math.max(
          0,
          Math.min(1, sample.placedCubesFloat - cube.idx)
        );
        if (vis <= 0.02) return null;
        return (
          <mesh
            key={`unit-${cube.idx}`}
            position={[cube.x, cube.y, cube.z]}
            scale={[vis, vis, vis]}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[uSize, uSize, uSize]} />
            <meshStandardMaterial
              color={LAYER_COLORS[cube.lv % LAYER_COLORS.length]}
              roughness={0.32}
            />
            <Edges color="#1e293b" threshold={15} />
          </mesh>
        );
      })}

      <SpriteBadge
        text={`长 a = ${cd.lengthCm} cm`}
        position={[0, 0.28, totalD / 2 + 0.65]}
        tone="focus"
        scale={0.72}
      />
      <SpriteBadge
        text={`宽 b = ${cd.widthCm} cm`}
        position={[totalW / 2 + 0.85, 0.28, 0]}
        tone="amber"
        scale={0.72}
      />
      <SpriteBadge
        text={`高 c = ${cd.heightCm} cm`}
        position={[-totalW / 2 - 0.85, totalH / 2, 0]}
        tone="ok"
        scale={0.72}
      />
    </group>
  );
}

/* ============================================================================
 * Sub-Scene 3: Archimedes Water Displacement Tank (water_displacement)
 * ============================================================================ */

function WaterDisplacementScene({
  solution,
  sample,
}: {
  solution: VoxelContainerSolution;
  sample: VoxelContainerSample;
}) {
  const wd = solution.displacementDetail;
  if (!wd) return null;

  const hScale = 3.45 / wd.tankMaxHeightCm;
  const tankHWorld = wd.tankMaxHeightCm * hScale;
  const tankWWorld =
    wd.tankShape === 'cylinder'
      ? 3.1
      : Math.min(4.1, Math.max(2.6, wd.tankLengthCm * 0.34));
  const tankDWorld =
    wd.tankShape === 'cylinder'
      ? 3.1
      : Math.min(3.5, Math.max(2.2, wd.tankWidthCm * 0.34));
  const cylRWorld = tankWWorld / 2;

  const h1World = wd.initialWaterHeightCm * hScale;
  const curWaterWorld = sample.currentWaterHeightCm * hScale;
  const deltaWorld = Math.max(0, curWaterWorld - h1World);

  const stoneY =
    (tankHWorld + 0.85) * (1 - sample.stoneDropRatio) +
    0.55 * sample.stoneDropRatio;
  const stringTopY = tankHWorld + 1.45;
  const stringLen = Math.max(0.1, stringTopY - stoneY);

  return (
    <group>
      <mesh position={[0, -0.14, 0]} receiveShadow>
        <boxGeometry args={[10.6, 0.28, 7.4]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.88} />
        <Edges color="#cbd5e1" threshold={15} />
      </mesh>

      {/* Polyhedral Irregular Stone + Suspension String */}
      <group>
        <mesh position={[0, stoneY + stringLen / 2, 0]}>
          <cylinderGeometry args={[0.022, 0.022, stringLen, 8]} />
          <meshBasicMaterial color="#475569" />
        </mesh>
        <mesh
          position={[0, stoneY, 0]}
          rotation={[0.4, 0.7, 0.2]}
          scale={[0.72, 0.54, 0.62]}
          castShadow
        >
          <dodecahedronGeometry args={[0.85, 0]} />
          <meshStandardMaterial color="#64748b" roughness={0.72} />
          <Edges color="#334155" threshold={15} />
        </mesh>
        <SpriteBadge
          text={
            sample.highlightDeltaBandRatio > 0.65 || sample.progress >= 0.9
              ? `石块 (${formatNumber(wd.stoneVolumeCm3)} cm³)`
              : '待测不规则石块'
          }
          position={[0, stoneY + 0.66, 0]}
          tone="neutral"
          scale={0.65}
        />
      </group>

      {/* Initial Water Body [0 .. h1] */}
      {wd.tankShape === 'cylinder' ? (
        <mesh position={[0, h1World / 2 + 0.02, 0]}>
          <cylinderGeometry
            args={[cylRWorld * 0.95, cylRWorld * 0.95, h1World, 36]}
          />
          <meshStandardMaterial
            color="#0284c7"
            transparent
            opacity={0.68}
            roughness={0.15}
          />
        </mesh>
      ) : (
        <mesh position={[0, h1World / 2 + 0.02, 0]}>
          <boxGeometry
            args={[tankWWorld * 0.95, h1World, tankDWorld * 0.95]}
          />
          <meshStandardMaterial
            color="#0284c7"
            transparent
            opacity={0.68}
            roughness={0.15}
          />
        </mesh>
      )}

      {/* Displaced Risen Water Slice [h1 .. curWaterWorld] Highlighted */}
      {deltaWorld > 0.01 &&
        (wd.tankShape === 'cylinder' ? (
          <mesh position={[0, h1World + deltaWorld / 2 + 0.02, 0]}>
            <cylinderGeometry
              args={[cylRWorld * 0.955, cylRWorld * 0.955, deltaWorld, 36]}
            />
            <meshStandardMaterial
              color={sample.highlightDeltaBandRatio > 0.2 ? '#f59e0b' : '#38bdf8'}
              transparent
              opacity={0.85}
              roughness={0.18}
            />
          </mesh>
        ) : (
          <mesh position={[0, h1World + deltaWorld / 2 + 0.02, 0]}>
            <boxGeometry
              args={[tankWWorld * 0.955, deltaWorld, tankDWorld * 0.955]}
            />
            <meshStandardMaterial
              color={sample.highlightDeltaBandRatio > 0.2 ? '#f59e0b' : '#38bdf8'}
              transparent
              opacity={0.85}
              roughness={0.18}
            />
          </mesh>
        ))}

      {/* Outer Translucent Glass Tank with Crisp Rim Edges */}
      {wd.tankShape === 'cylinder' ? (
        <group position={[0, tankHWorld / 2 + 0.02, 0]}>
          <mesh>
            <cylinderGeometry
              args={[cylRWorld, cylRWorld, tankHWorld, 36, 1, true]}
            />
            <meshStandardMaterial
              color="#bae6fd"
              transparent
              opacity={0.28}
              roughness={0.1}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
          <mesh position={[0, tankHWorld / 2, 0]} rotation={[Math.PI / 2, 0, 0]}>
            <torusGeometry args={[cylRWorld, 0.025, 10, 40]} />
            <meshBasicMaterial color="#475569" />
          </mesh>
        </group>
      ) : (
        <mesh position={[0, tankHWorld / 2 + 0.02, 0]}>
          <boxGeometry args={[tankWWorld, tankHWorld, tankDWorld]} />
          <meshStandardMaterial
            color="#bae6fd"
            transparent
            opacity={0.24}
            roughness={0.1}
            depthWrite={false}
          />
          <Edges color="#475569" threshold={15} />
        </mesh>
      )}

      {/* Waterline Gauge Callouts */}
      <SpriteBadge
        text={`h1 = ${formatNumber(wd.initialWaterHeightCm)} cm`}
        position={[-tankWWorld / 2 - 1.1, h1World, 0]}
        tone="focus"
        scale={0.7}
      />
      {sample.submergedRatio > 0.1 && (
        <SpriteBadge
          text={`h2 = ${formatNumber(sample.currentWaterHeightCm, 1)} cm (↑${formatNumber(sample.currentWaterHeightCm - wd.initialWaterHeightCm, 1)} cm)`}
          position={[tankWWorld / 2 + 1.55, curWaterWorld, 0]}
          tone="ok"
          scale={0.75}
        />
      )}

      <SpriteBadge
        text={`S底 = ${formatNumber(wd.baseAreaCm2)} cm²`}
        position={[0, 0.28, tankDWorld / 2 + 0.65]}
        tone="amber"
        scale={0.72}
      />
    </group>
  );
}

/* ============================================================================
 * Sub-Scene 4: Equal-Base Equal-Height Cone -> Cylinder 3x Pouring Experiment
 * ============================================================================ */

function ConeCylinderPourScene({
  solution,
  sample,
}: {
  solution: VoxelContainerSolution;
  sample: VoxelContainerSample;
}) {
  const cp = solution.conePourDetail;
  if (!cp) return null;

  const cylR = 1.04;
  const cylH = 3.05;
  const cylX = 1.6;

  const pourLift = sample.coneTiltRad > 0.02 ? Math.min(1, sample.coneTiltRad / 0.8) : 0;
  const conePivotX = -1.8 + pourLift * 2.2;
  const conePivotY = cylH * 0.5 + pourLift * (cylH * 0.72);

  const curCylLiquidH = sample.cylinderFillRatio * cylH;
  const coneFillLin = Math.pow(Math.max(0, sample.coneLiquidFillRatio), 1 / 3);

  return (
    <group>
      <mesh position={[0, -0.14, 0]} receiveShadow>
        <boxGeometry args={[11.0, 0.28, 7.4]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.88} />
        <Edges color="#cbd5e1" threshold={15} />
      </mesh>

      {/* Equal-Height Laser Guide Bar during initial comparison */}
      {sample.activePourNumber === 0 && (
        <group>
          <mesh position={[-0.1, cylH + 0.04, 0]}>
            <boxGeometry args={[5.6, 0.05, 0.06]} />
            <meshBasicMaterial color="#0284c7" />
          </mesh>
          <SpriteBadge
            text={`等底 r=${formatNumber(cp.radiusCm)}cm · 等高 h=${formatNumber(cp.heightCm)}cm`}
            position={[-0.1, cylH + 0.5, 0]}
            tone="focus"
            scale={0.76}
          />
        </group>
      )}

      {/* Left: Tilting Open-Mouth Glass Cone Cup + Orange Liquid */}
      <group
        position={[conePivotX, conePivotY, 0]}
        rotation={[0, 0, -sample.coneTiltRad]}
      >
        <mesh rotation={[Math.PI, 0, 0]}>
          <coneGeometry args={[cylR, cylH, 36, 1, true]} />
          <meshStandardMaterial
            color="#bae6fd"
            transparent
            opacity={0.34}
            roughness={0.12}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
        <mesh position={[0, cylH / 2, 0]} rotation={[Math.PI / 2, 0, 0]}>
          <torusGeometry args={[cylR, 0.022, 10, 36]} />
          <meshBasicMaterial color="#475569" />
        </mesh>

        {coneFillLin > 0.04 && (
          <mesh
            position={[0, -cylH / 2 + (cylH * coneFillLin) / 2, 0]}
            rotation={[Math.PI, 0, 0]}
          >
            <coneGeometry args={[cylR * 0.96 * coneFillLin, cylH * coneFillLin, 32]} />
            <meshStandardMaterial color="#f97316" roughness={0.22} />
          </mesh>
        )}

        <SpriteBadge
          text={
            sample.activePourNumber > 0
              ? `圆锥杯 (第${sample.activePourNumber}杯)`
              : '等底等高圆锥杯'
          }
          position={[0, cylH / 2 + 0.52, 0]}
          tone="amber"
          scale={0.7}
        />
      </group>

      {/* Active Orange Pouring Liquid Stream into Cylinder */}
      {sample.pourStreamActive && (
        <mesh position={[cylX - 0.32, cylH * 0.72, 0]}>
          <cylinderGeometry args={[0.07, 0.1, cylH * 1.15, 14]} />
          <meshStandardMaterial
            color="#f97316"
            transparent
            opacity={0.92}
          />
        </mesh>
      )}

      {/* Right: Transparent Graduated Glass Cylinder */}
      <group position={[cylX, 0, 0]}>
        {curCylLiquidH > 0.02 && (
          <mesh position={[0, curCylLiquidH / 2 + 0.02, 0]}>
            <cylinderGeometry
              args={[cylR * 0.95, cylR * 0.95, curCylLiquidH, 36]}
            />
            <meshStandardMaterial
              color="#f97316"
              transparent
              opacity={0.86}
              roughness={0.2}
            />
          </mesh>
        )}

        <mesh position={[0, cylH / 2 + 0.02, 0]}>
          <cylinderGeometry args={[cylR, cylR, cylH, 36, 1, true]} />
          <meshStandardMaterial
            color="#bae6fd"
            transparent
            opacity={0.3}
            roughness={0.1}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>

        {/* 1/3, 2/3, 3/3 Graduation Rings & Badges */}
        {[1, 2, 3].map((idx) => {
          const tickY = (cylH * idx) / 3;
          const reached = sample.completedPours >= idx;
          return (
            <group key={`tick-${idx}`} position={[0, tickY, 0]}>
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[cylR + 0.02, 0.024, 10, 40]} />
                <meshBasicMaterial
                  color={reached ? '#059669' : '#475569'}
                />
              </mesh>
              <SpriteBadge
                text={
                  idx === 3
                    ? reached
                      ? '3/3 刚好装满!'
                      : '3/3 满杯线'
                    : `${idx}/3 (${formatNumber(cp.pourLevelsCm[idx - 1])}cm)`
                }
                position={[cylR + 1.3, 0, 0]}
                tone={reached ? 'ok' : 'neutral'}
                scale={0.68}
              />
            </group>
          );
        })}
      </group>
    </group>
  );
}

/* ============================================================================
 * Main Exported Stage Component: VoxelContainerStage (Engine 11)
 * ============================================================================ */

export interface VoxelContainerStageProps {
  params?: VoxelContainerParams;
  solution?: VoxelContainerSolution;
  onParamsChange?: (next: VoxelContainerParams) => void;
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

export function VoxelContainerStage({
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
}: VoxelContainerStageProps) {
  const [localParams, setLocalParams] = useState<VoxelContainerParams>(
    controlledParams ?? DEFAULT_VOXEL_CONTAINER_PRESETS.cone_pour_three_times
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

  const updateParams = (patch: Partial<VoxelContainerParams>) => {
    const next: VoxelContainerParams = { ...effectiveParams, ...patch };
    setLocalParams(next);
    onParamsChange?.(next);
  };

  const updateProgress = (val: number) => {
    const clamped = Math.max(0, Math.min(1, val));
    setLocalProgress(clamped);
    onProgressChange?.(clamped);
  };

  const solution = useMemo(
    () => controlledSolution ?? solveVoxelContainer(effectiveParams),
    [controlledSolution, effectiveParams]
  );

  const sample = useMemo(
    () => sampleVoxelContainer(effectiveParams, solution, effectiveProgress),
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
    solution.mode === 'voxel_three_views'
      ? '🧱'
      : solution.mode === 'cuboid_measure'
        ? '📦'
        : solution.mode === 'water_displacement'
          ? '🪨'
          : '🧪';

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
            : solution.mode === 'water_displacement' && solution.displacementDetail
              ? `底面积 ${formatNumber(solution.displacementDetail.baseAreaCm2)}cm² · 原水深 ${formatNumber(solution.displacementDetail.initialWaterHeightCm)}cm`
              : solution.mode === 'cone_cylinder_pour' && solution.conePourDetail
                ? `等底 r=${formatNumber(solution.conePourDetail.radiusCm)}cm · 等高 h=${formatNumber(solution.conePourDetail.heightCm)}cm`
                : solution.mode === 'voxel_three_views' && solution.threeViewsDetail
                  ? `${solution.threeViewsDetail.rows}行×${solution.threeViewsDetail.cols}列 · 最高 ${solution.threeViewsDetail.maxHeight} 层`
                  : solution.cuboidDetail
                    ? `长${solution.cuboidDetail.lengthCm} · 宽${solution.cuboidDetail.widthCm} · 高${solution.cuboidDetail.heightCm}cm`
                    : '单位体积块铺满度量'}
        </span>
      </div>

      {/* 3D WebGL Viewport (Fixed 236px crisp height on 390x667) */}
      <div style={{ width: '100%', height: 236, touchAction: touchActionStyle }}>
        <Canvas
          shadows
          dpr={[1, 2]}
          camera={{ position: [4.1, 5.5, 9.2], fov: 40, near: 0.1, far: 60 }}
          style={{ touchAction: touchActionStyle }}
        >
          <color attach="background" args={['#eef2f6']} />
          <ambientLight intensity={0.88} />
          <directionalLight position={[6, 12, 7]} intensity={0.98} castShadow />
          <directionalLight position={[-5, 5, -4]} intensity={0.35} />

          <StageCameraRig
            preset={effectiveCamera}
            allowOrbitTouch={allowOrbitTouch}
          />

          {solution.mode === 'voxel_three_views' && (
            <VoxelThreeViewsScene solution={solution} sample={sample} />
          )}
          {solution.mode === 'cuboid_measure' && (
            <CuboidMeasureScene solution={solution} sample={sample} />
          )}
          {solution.mode === 'water_displacement' && (
            <WaterDisplacementScene solution={solution} sample={sample} />
          )}
          {solution.mode === 'cone_cylinder_pour' && (
            <ConeCylinderPourScene solution={solution} sample={sample} />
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
              {solution.mode === 'water_displacement'
                ? '🪨 排水法等体积转化复核卡'
                : solution.mode === 'cone_cylinder_pour'
                  ? '🧪 圆锥 1/3 体积公式推导卡'
                  : solution.mode === 'voxel_three_views'
                    ? '🧱 三视图正交投影对照卡'
                    : '📦 体积与表面积度量卡'}
            </span>
            <span style={{ color: '#047857' }}>
              {showConclusionCapsule ? solution.summaryText : '逐步实验推演'}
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
            <span style={{ fontSize: 11, fontWeight: 800, color: '#475569' }}>实验预设：</span>
            {(
              [
                ['voxel_three_views', '🧱 积木三视图'],
                ['cuboid_measure', '📦 单位块铺体积'],
                ['water_displacement', '🪨 排水测石块'],
                ['cone_cylinder_pour', '🧪 圆锥倒水3次'],
              ] as [VoxelContainerMode, string][]
            ).map(([m, label]) => {
              const active = effectiveParams.mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    const preset =
                      m === 'voxel_three_views'
                        ? DEFAULT_VOXEL_CONTAINER_PRESETS.three_views_building
                        : m === 'cuboid_measure'
                          ? DEFAULT_VOXEL_CONTAINER_PRESETS.cuboid_unit_fill
                          : m === 'water_displacement'
                            ? DEFAULT_VOXEL_CONTAINER_PRESETS.archimedes_stone
                            : DEFAULT_VOXEL_CONTAINER_PRESETS.cone_pour_three_times;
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
              实验进度：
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
              { label: '初始', val: 0 },
              { label: '浸没/倒水', val: 0.65 },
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

          {/* Mode-Specific Controls */}
          {effectiveParams.mode === 'water_displacement' && (
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>容器形状：</span>
              {(
                [
                  ['cuboid', '长方体玻璃缸'],
                  ['cylinder', '圆柱形量杯'],
                ] as [TankShapeKind, string][]
              ).map(([ts, lbl]) => {
                const active = (effectiveParams.tankShape ?? 'cuboid') === ts;
                return (
                  <button
                    key={ts}
                    type="button"
                    onClick={() => updateParams({ tankShape: ts })}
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

          {effectiveParams.mode === 'cuboid_measure' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
              <span style={{ fontWeight: 700, color: '#334155', whiteSpace: 'nowrap' }}>
                积木层高（{solution.cuboidDetail?.heightCm} 层）：
              </span>
              <input
                type="range"
                min={1}
                max={4}
                value={effectiveParams.heightCm ?? 2}
                onChange={(e) => updateParams({ heightCm: Number(e.target.value) })}
                style={{ flex: 1 }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default VoxelContainerStage;
