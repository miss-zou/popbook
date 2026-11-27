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
  BoatTripMode,
  CircularTrackVariant,
  DEFAULT_MOTION_EXTENDED_PRESETS,
  MotionExtendedMode,
  MotionExtendedParams,
  MotionExtendedSample,
  MotionExtendedSolution,
  StaggeredVariant,
  sampleMotionExtended,
  solveMotionExtended,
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

function SpotlightRing({
  position,
  radius = 0.75,
  tone = 'focus',
}: {
  position: [number, number, number];
  radius?: number;
  tone?: 'focus' | 'ok' | 'bad' | 'amber';
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!meshRef.current) return;
    const pulse = 1 + Math.sin(clock.getElapsedTime() * 4.5) * 0.09;
    meshRef.current.scale.set(pulse, pulse, 1);
  });

  const color =
    tone === 'ok'
      ? '#10b981'
      : tone === 'bad'
        ? '#ef4444'
        : tone === 'amber'
          ? '#f59e0b'
          : '#2563eb';

  return (
    <mesh
      ref={meshRef}
      position={position}
      rotation={[-Math.PI / 2, 0, 0]}
      renderOrder={4}
    >
      <ringGeometry args={[radius * 0.76, radius, 36]} />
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
  const desiredPosRef = useRef(new THREE.Vector3(3.2, 6.0, 10.2));
  const desiredTargetRef = useRef(new THREE.Vector3(0, 0.55, 0));

  useEffect(() => {
    const p = String(preset);
    if (p === 'top_ortho') {
      desiredPosRef.current.set(0, 13.0, 0.01);
      desiredTargetRef.current.set(0, 0.2, 0);
    } else if (p === 'side_low') {
      desiredPosRef.current.set(0, 2.05, 10.8);
      desiredTargetRef.current.set(0, 0.8, 0);
    } else {
      desiredPosRef.current.set(3.2, 6.0, 10.2);
      desiredTargetRef.current.set(0, 0.55, 0);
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
      minDistance={4.8}
      maxDistance={22}
    />
  );
}

/* ============================================================================
 * Sub-Scene 1: 3D Multi-Car Train Passing Bridge (train_bridge)
 * ============================================================================ */

function FlagPost({
  x,
  color,
  label,
  tone,
}: {
  x: number;
  color: string;
  label: string;
  tone: BadgeTone;
}) {
  return (
    <group position={[x, 0.55, -0.78]}>
      <mesh position={[0, 0.62, 0]}>
        <cylinderGeometry args={[0.04, 0.04, 1.24, 10]} />
        <meshStandardMaterial color="#475569" roughness={0.45} />
      </mesh>
      <mesh position={[0.2, 1.08, 0]}>
        <boxGeometry args={[0.38, 0.24, 0.04]} />
        <meshStandardMaterial color={color} roughness={0.35} />
      </mesh>
      <SpriteBadge text={label} position={[0, 1.56, 0]} tone={tone} scale={0.66} />
    </group>
  );
}

function TrainBridgeScene({
  solution,
  sample,
  spotlight,
}: {
  solution: MotionExtendedSolution;
  sample: MotionExtendedSample;
  spotlight?: SolutionSpotlight | null;
}) {
  const tb = solution.trainBridgeDetail;
  if (!tb) return null;

  const worldScale = 7.4 / tb.totalPassDistanceM;
  const originX = -2.6;
  const bridgeEndX = originX + tb.bridgeLengthM * worldScale;
  const passFinishX = originX + tb.totalPassDistanceM * worldScale;
  const bridgeWorldLen = tb.bridgeLengthM * worldScale;
  const trainWorldLen = tb.trainLengthM * worldScale;

  const headWorldX = originX + sample.trainHeadX * worldScale;
  const tailWorldX = originX + sample.trainTailX * worldScale;
  const carCount = Math.max(3, Math.min(5, Math.round(tb.trainLengthM / 35)));
  const carGap = 0.06;
  const singleCarLen = Math.max(
    0.25,
    (trainWorldLen - carGap * (carCount - 1)) / carCount
  );

  return (
    <group>
      {/* River gorge under bridge */}
      <mesh position={[(originX + bridgeEndX) / 2, -0.42, 0]} receiveShadow>
        <boxGeometry args={[bridgeWorldLen + 0.6, 0.16, 4.6]} />
        <meshStandardMaterial color="#38bdf8" roughness={0.22} />
      </mesh>
      {/* Left & Right Bright Meadow Valley Embankments */}
      <mesh position={[originX - 2.6, 0.08, 0]} receiveShadow>
        <boxGeometry args={[5.2, 0.96, 4.6]} />
        <meshStandardMaterial color="#86efac" roughness={0.88} />
        <Edges color="#4ade80" threshold={15} />
      </mesh>
      <mesh position={[bridgeEndX + 2.8, 0.08, 0]} receiveShadow>
        <boxGeometry args={[5.6, 0.96, 4.6]} />
        <meshStandardMaterial color="#86efac" roughness={0.88} />
        <Edges color="#4ade80" threshold={15} />
      </mesh>

      {/* Railway roadbed & Steel Truss Bridge */}
      <mesh position={[0.4, 0.56, 0]} receiveShadow>
        <boxGeometry args={[13.6, 0.12, 1.15]} />
        <meshStandardMaterial color="#64748b" roughness={0.7} />
      </mesh>
      <group position={[(originX + bridgeEndX) / 2, 0.62, 0]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[bridgeWorldLen, 0.18, 1.42]} />
          <meshStandardMaterial color="#cbd5e1" metalness={0.35} roughness={0.4} />
          <Edges color="#475569" threshold={15} />
        </mesh>
        {[-0.65, 0.65].map((zSide) => (
          <mesh key={`truss-${zSide}`} position={[0, 0.5, zSide]}>
            <boxGeometry args={[bridgeWorldLen, 0.08, 0.08]} />
            <meshStandardMaterial color="#0284c7" roughness={0.35} />
          </mesh>
        ))}
        <SpriteBadge
          text={`${tb.structureName}长 ${formatNumber(tb.bridgeLengthM)}m`}
          position={[0, -0.42, 0.95]}
          tone="focus"
          scale={0.74}
        />
      </group>

      {/* Milestone Flags */}
      <FlagPost x={originX} color="#16a34a" label="车头上桥" tone="ok" />
      <FlagPost x={bridgeEndX} color="#f59e0b" label="桥尾端" tone="amber" />
      <FlagPost x={passFinishX} color="#059669" label="车尾离桥(总路程)" tone="ok" />

      {/* Ground Total Distance Dual-Segment Ruler (Bridge + Train Length) */}
      {sample.travelledHeadM > 1 && (
        <group position={[0, 0.65, 1.08]}>
          <mesh
            position={[
              originX +
                (Math.min(sample.travelledHeadM, tb.bridgeLengthM) * worldScale) / 2,
              0,
              0,
            ]}
          >
            <boxGeometry
              args={[
                Math.max(
                  0.04,
                  Math.min(sample.travelledHeadM, tb.bridgeLengthM) * worldScale
                ),
                0.1,
                0.22,
              ]}
            />
            <meshStandardMaterial color="#2563eb" roughness={0.3} />
          </mesh>
          {sample.travelledHeadM > tb.bridgeLengthM && (
            <>
              <mesh
                position={[
                  bridgeEndX +
                    ((sample.travelledHeadM - tb.bridgeLengthM) * worldScale) / 2,
                  0,
                  0,
                ]}
              >
                <boxGeometry
                  args={[
                    (sample.travelledHeadM - tb.bridgeLengthM) * worldScale,
                    0.12,
                    0.26,
                  ]}
                />
                <meshStandardMaterial color="#f59e0b" roughness={0.3} />
              </mesh>
              <SpriteBadge
                text={`+车长 ${formatNumber(tb.trainLengthM)}m`}
                position={[(bridgeEndX + passFinishX) / 2, 0.46, 0.15]}
                tone="amber"
                scale={0.72}
              />
            </>
          )}
        </group>
      )}

      {/* Articulated Multi-Car 3D Express Train */}
      <group>
        {Array.from({ length: carCount }).map((_, idx) => {
          const carFrontX = headWorldX - idx * (singleCarLen + carGap);
          const carCenterX = carFrontX - singleCarLen / 2;
          const isHead = idx === 0;
          const isTail = idx === carCount - 1;
          const highlightStillOnBridge = Boolean(spotlight?.gap);

          return (
            <group key={`car-${idx}`} position={[carCenterX, 0.94, 0]}>
              <mesh castShadow>
                <boxGeometry args={[singleCarLen, 0.44, 0.62]} />
                <meshStandardMaterial
                  color={
                    highlightStillOnBridge
                      ? '#f97316'
                      : sample.tailClearedFlag && isTail
                        ? '#10b981'
                        : isHead
                          ? '#1d4ed8'
                          : '#3b82f6'
                  }
                  roughness={0.28}
                />
                <Edges color="#1e3a8a" threshold={15} />
              </mesh>
              <mesh position={[0, 0.06, 0]}>
                <boxGeometry args={[singleCarLen * 0.84, 0.14, 0.65]} />
                <meshStandardMaterial color="#e0f2fe" roughness={0.18} />
              </mesh>
            </group>
          );
        })}

        <SpriteBadge
          text="车头"
          position={[headWorldX, 1.52, 0]}
          tone="focus"
          scale={0.62}
        />
        <SpriteBadge
          text={sample.tailClearedFlag ? '车尾离桥!' : '车尾'}
          position={[tailWorldX, 1.52, 0]}
          tone={sample.tailClearedFlag ? 'ok' : spotlight?.gap ? 'bad' : 'amber'}
          scale={0.65}
        />
        {sample.tailClearedFlag && (
          <SpotlightRing
            position={[tailWorldX, 0.72, 0]}
            radius={0.62}
            tone="ok"
          />
        )}
      </group>
    </group>
  );
}

/* ============================================================================
 * Sub-Scene 2: 3D River Current & Boat Navigation (boat_river)
 * ============================================================================ */

function FlowingCurrentArrows({ waterSpeedKmh }: { waterSpeedKmh: number }) {
  const groupRef = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (!groupRef.current) return;
    const shift = (clock.getElapsedTime() * (0.6 + waterSpeedKmh * 0.14)) % 1.8;
    groupRef.current.position.x = shift - 0.9;
  });

  return (
    <group ref={groupRef}>
      {[-3.6, -1.8, 0, 1.8, 3.6].map((ax) =>
        [-0.85, 0.85].map((az) => (
          <group key={`curr-${ax}-${az}`} position={[ax, 0.08, az]}>
            <mesh rotation={[0, 0, -Math.PI / 2]}>
              <cylinderGeometry args={[0.04, 0.04, 0.65, 8]} />
              <meshBasicMaterial color="#e0f2fe" />
            </mesh>
            <mesh position={[0.4, 0, 0]} rotation={[0, 0, -Math.PI / 2]}>
              <coneGeometry args={[0.12, 0.24, 10]} />
              <meshBasicMaterial color="#ffffff" />
            </mesh>
          </group>
        ))
      )}
    </group>
  );
}

function BoatRiverScene({
  solution,
  sample,
}: {
  solution: MotionExtendedSolution;
  sample: MotionExtendedSample;
}) {
  const br = solution.boatRiverDetail;
  if (!br) return null;

  const spanX = 8.4;
  const portAX = -spanX / 2;
  const portBX = spanX / 2;
  const boatX = portAX + (sample.boatPosKm / br.riverDistanceKm) * spanX;
  const isDownstream = sample.boatHeadingDir === 1;

  return (
    <group>
      {/* Bright Meadow Riverbanks & Azure Water Channel */}
      <mesh position={[0, -0.1, -2.2]} receiveShadow>
        <boxGeometry args={[12.4, 0.4, 1.4]} />
        <meshStandardMaterial color="#86efac" roughness={0.85} />
        <Edges color="#4ade80" threshold={15} />
      </mesh>
      <mesh position={[0, -0.1, 2.2]} receiveShadow>
        <boxGeometry args={[12.4, 0.4, 1.4]} />
        <meshStandardMaterial color="#86efac" roughness={0.85} />
        <Edges color="#4ade80" threshold={15} />
      </mesh>
      <mesh position={[0, -0.06, 0]} receiveShadow>
        <boxGeometry args={[12.4, 0.14, 3.1]} />
        <meshStandardMaterial color="#0284c7" roughness={0.22} />
      </mesh>

      <FlowingCurrentArrows waterSpeedKmh={br.waterSpeedKmh} />
      <SpriteBadge
        text={`水流方向 → 水速 ${formatNumber(br.waterSpeedKmh)} km/h`}
        position={[0, 0.45, 1.38]}
        tone="focus"
        scale={0.74}
      />

      {/* Wooden Docks */}
      {[
        [portAX, '甲港 (0 km)'],
        [portBX, `乙港 (${formatNumber(br.riverDistanceKm)} km)`],
      ].map(([px, label]) => (
        <group key={String(label)} position={[Number(px), 0.25, -1.25]}>
          <mesh castShadow>
            <boxGeometry args={[0.95, 0.22, 1.1]} />
            <meshStandardMaterial color="#b45309" roughness={0.78} />
            <Edges color="#78350f" threshold={15} />
          </mesh>
          <SpriteBadge
            text={String(label)}
            position={[0, 0.72, 0]}
            tone="amber"
            scale={0.7}
          />
        </group>
      ))}

      {/* 3D Steamer Boat */}
      <group
        position={[boatX, 0.22, 0]}
        rotation={[0, isDownstream ? 0 : Math.PI, 0]}
      >
        <SpotlightRing
          position={[0, -0.16, 0]}
          radius={0.85}
          tone={isDownstream ? 'ok' : 'amber'}
        />
        <mesh castShadow>
          <boxGeometry args={[1.25, 0.32, 0.62]} />
          <meshStandardMaterial color="#f97316" roughness={0.36} />
          <Edges color="#9a3412" threshold={15} />
        </mesh>
        <mesh position={[0.78, 0, 0]} rotation={[0, 0, -Math.PI / 2]} castShadow>
          <coneGeometry args={[0.31, 0.42, 4]} />
          <meshStandardMaterial color="#ea580c" roughness={0.36} />
        </mesh>
        <mesh position={[-0.1, 0.3, 0]} castShadow>
          <boxGeometry args={[0.62, 0.3, 0.44]} />
          <meshStandardMaterial color="#ffffff" roughness={0.3} />
          <Edges color="#94a3b8" threshold={15} />
        </mesh>
        <mesh position={[-0.15, 0.56, 0]} castShadow>
          <cylinderGeometry args={[0.08, 0.09, 0.28, 14]} />
          <meshStandardMaterial color="#334155" />
        </mesh>
      </group>

      <SpriteBadge
        text={
          isDownstream
            ? `顺水：${formatNumber(br.boatStillSpeedKmh)} + ${formatNumber(br.waterSpeedKmh)} = ${formatNumber(br.downstreamSpeedKmh)} km/h`
            : `逆水：${formatNumber(br.boatStillSpeedKmh)} - ${formatNumber(br.waterSpeedKmh)} = ${formatNumber(br.upstreamSpeedKmh)} km/h`
        }
        position={[boatX, 1.44, 0]}
        tone={isDownstream ? 'ok' : 'bad'}
        scale={0.78}
      />
    </group>
  );
}

/* ============================================================================
 * Sub-Scene 3: 3D Stadium Circular Track (circular_track)
 * ============================================================================ */

function RunnerAvatar({
  position,
  color,
  label,
  tone,
}: {
  position: [number, number, number];
  color: string;
  label: string;
  tone: BadgeTone;
}) {
  return (
    <group position={position}>
      <mesh position={[0, 0.36, 0]} castShadow>
        <capsuleGeometry args={[0.17, 0.36, 8, 16]} />
        <meshStandardMaterial color={color} roughness={0.35} />
      </mesh>
      <mesh position={[0, 0.78, 0]} castShadow>
        <sphereGeometry args={[0.16, 16, 16]} />
        <meshStandardMaterial color="#fde68a" roughness={0.45} />
      </mesh>
      <SpriteBadge text={label} position={[0, 1.24, 0]} tone={tone} scale={0.68} />
    </group>
  );
}

function CircularTrackScene({
  solution,
  sample,
}: {
  solution: MotionExtendedSolution;
  sample: MotionExtendedSample;
}) {
  const ct = solution.circularTrackDetail;
  if (!ct) return null;

  const rx = 4.05;
  const rz = 2.85;
  const laneOffsetB = ct.variant === 'same_dir_pursuit' ? 0.34 : 0;

  const posAX = Math.cos(sample.angleARad) * rx;
  const posAZ = Math.sin(sample.angleARad) * rz;
  const posBX = Math.cos(sample.angleBRad) * (rx + laneOffsetB);
  const posBZ = Math.sin(sample.angleBRad) * (rz + laneOffsetB);

  return (
    <group>
      {/* Bright Stadium Plaza Base & Green Infield */}
      <mesh position={[0, -0.14, 0]} receiveShadow>
        <boxGeometry args={[12.0, 0.28, 8.8]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.9} />
        <Edges color="#cbd5e1" threshold={15} />
      </mesh>
      <mesh position={[0, 0.01, 0]} scale={[rx / rz, 1, 1]} receiveShadow>
        <cylinderGeometry args={[rz - 0.55, rz - 0.55, 0.06, 48]} />
        <meshStandardMaterial color="#4ade80" roughness={0.85} />
      </mesh>
      <mesh
        position={[0, 0.02, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[rx / rz, 1, 1]}
        receiveShadow
      >
        <ringGeometry args={[rz - 0.55, rz + 0.65, 64]} />
        <meshStandardMaterial
          color="#ef4444"
          roughness={0.68}
          side={THREE.DoubleSide}
        />
      </mesh>
      <mesh
        position={[0, 0.03, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        scale={[rx / rz, 1, 1]}
      >
        <ringGeometry args={[rz + 0.02, rz + 0.07, 64]} />
        <meshBasicMaterial color="#ffffff" side={THREE.DoubleSide} />
      </mesh>

      {/* Start Gate */}
      <group position={[rx + 0.05, 0.02, 0]}>
        <mesh position={[0, 0.02, 0]}>
          <boxGeometry args={[1.25, 0.05, 0.16]} />
          <meshBasicMaterial color="#ffffff" />
        </mesh>
        <SpriteBadge
          text="同一起跑线"
          position={[1.05, 0.52, 0]}
          tone="neutral"
          scale={0.62}
        />
      </group>

      {/* Walked Arc Ribbon A */}
      {Math.abs(sample.angleARad) > 0.04 && (
        <mesh
          position={[0, 0.06, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          scale={[rx / rz, 1, 1]}
        >
          <ringGeometry
            args={[
              rz - 0.24,
              rz - 0.08,
              64,
              1,
              0,
              Math.min(Math.PI * 2, Math.abs(sample.angleARad)),
            ]}
          />
          <meshBasicMaterial color="#2563eb" side={THREE.DoubleSide} />
        </mesh>
      )}

      {/* Walked Arc Ribbon B */}
      {Math.abs(sample.angleBRad) > 0.04 && (
        <mesh
          position={[0, 0.06, 0]}
          rotation={[
            -Math.PI / 2,
            0,
            sample.angleBRad < 0 ? sample.angleBRad : 0,
          ]}
          scale={[rx / rz, 1, 1]}
        >
          <ringGeometry
            args={[
              rz + 0.14,
              rz + 0.3,
              64,
              1,
              0,
              Math.min(Math.PI * 2, Math.abs(sample.angleBRad)),
            ]}
          />
          <meshBasicMaterial color="#fbbf24" side={THREE.DoubleSide} />
        </mesh>
      )}

      <RunnerAvatar
        position={[posAX, 0.04, posAZ]}
        color="#2563eb"
        label={`${ct.actorAName} (${formatNumber(sample.lapsA, 2)}圈)`}
        tone="focus"
      />
      <RunnerAvatar
        position={[posBX, 0.04, posBZ]}
        color="#f59e0b"
        label={`${ct.actorBName} (${formatNumber(sample.lapsB, 2)}圈)`}
        tone="amber"
      />

      {sample.hasMetOrCaught && (
        <SpotlightRing
          position={[posAX, 0.08, posAZ]}
          radius={0.92}
          tone="ok"
        />
      )}
    </group>
  );
}

/* ============================================================================
 * Sub-Scene 4: Staggered Head-Start & Turnback Meet (staggered_turnback)
 * ============================================================================ */

function StaggeredTurnbackScene({
  solution,
  sample,
}: {
  solution: MotionExtendedSolution;
  sample: MotionExtendedSample;
}) {
  const st = solution.staggeredDetail;
  if (!st) return null;

  const spanX = 8.6;
  const leftX = -spanX / 2;
  const rightX = spanX / 2;
  const toWorldX = (m: number) => leftX + (m / st.totalDistanceM) * spanX;

  const actorAX = toWorldX(sample.posAM);
  const actorBX = toWorldX(sample.posBM);
  const soloSplitWorldX = toWorldX(st.soloDistanceAM);

  return (
    <group>
      {/* Bright Avenue Ground */}
      <mesh position={[0, -0.14, 0]} receiveShadow>
        <boxGeometry args={[11.6, 0.28, 4.2]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.88} />
        <Edges color="#cbd5e1" threshold={15} />
      </mesh>
      <mesh position={[0, 0.02, 0]} receiveShadow>
        <boxGeometry args={[spanX + 0.5, 0.06, 1.48]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.75} />
        <Edges color="#94a3b8" threshold={15} />
      </mesh>

      {/* Left & Right Stations */}
      <FlagPost x={leftX} color="#2563eb" label="起点左端" tone="focus" />
      <FlagPost
        x={rightX}
        color={st.variant === 'turnback_meet' ? '#ef4444' : '#f59e0b'}
        label={
          st.variant === 'turnback_meet'
            ? `终点折返处 (${formatNumber(st.totalDistanceM)}m)`
            : `右端 (${formatNumber(st.totalDistanceM)}m)`
        }
        tone={st.variant === 'turnback_meet' ? 'bad' : 'amber'}
      />

      {/* Head-start Solo Segment in Violet + Co-walk Segment in Emerald */}
      {st.variant !== 'turnback_meet' && sample.soloWalkedM > 0.5 && (
        <>
          <mesh
            position={[
              (leftX + toWorldX(sample.soloWalkedM)) / 2,
              0.08,
              0.42,
            ]}
          >
            <boxGeometry
              args={[
                Math.max(0.05, toWorldX(sample.soloWalkedM) - leftX),
                0.1,
                0.24,
              ]}
            />
            <meshStandardMaterial color="#7c3aed" roughness={0.32} />
          </mesh>
          <SpriteBadge
            text={`独走 ${formatNumber(st.soloDistanceAM)}m`}
            position={[(leftX + soloSplitWorldX) / 2, 0.52, 0.5]}
            tone="indigo"
            scale={0.68}
          />
          {!sample.inSoloPhase && (
            <>
              <mesh position={[(soloSplitWorldX + rightX) / 2, 0.07, -0.45]}>
                <boxGeometry
                  args={[rightX - soloSplitWorldX, 0.08, 0.2]}
                />
                <meshStandardMaterial color="#10b981" roughness={0.32} />
              </mesh>
              <SpriteBadge
                text={`同时合走 ${formatNumber(st.remainingCoDistanceM)}m`}
                position={[(soloSplitWorldX + rightX) / 2, 0.52, -0.55]}
                tone="ok"
                scale={0.68}
              />
            </>
          )}
        </>
      )}

      {/* Turnback Dual-Deck Trajectory Ribbons */}
      {st.variant === 'turnback_meet' && (
        <>
          <mesh
            position={[
              (leftX +
                toWorldX(Math.min(sample.distWalkedAM, st.totalDistanceM))) /
                2,
              0.08,
              -0.35,
            ]}
          >
            <boxGeometry
              args={[
                Math.max(
                  0.04,
                  toWorldX(Math.min(sample.distWalkedAM, st.totalDistanceM)) -
                    leftX
                ),
                0.08,
                0.18,
              ]}
            />
            <meshBasicMaterial color="#2563eb" />
          </mesh>
          {sample.hasTurnedBackA && (
            <mesh position={[(actorAX + rightX) / 2, 0.14, 0.35]}>
              <boxGeometry
                args={[Math.max(0.04, rightX - actorAX), 0.1, 0.2]}
              />
              <meshBasicMaterial color="#ef4444" />
            </mesh>
          )}
          <mesh position={[(leftX + actorBX) / 2, 0.08, 0.35]}>
            <boxGeometry
              args={[Math.max(0.04, actorBX - leftX), 0.08, 0.18]}
            />
            <meshBasicMaterial color="#f59e0b" />
          </mesh>
        </>
      )}

      <RunnerAvatar
        position={[actorAX, 0.05, -0.24]}
        color="#2563eb"
        label={
          sample.hasTurnedBackA ? `${st.actorAName}(折返)` : st.actorAName
        }
        tone="focus"
      />
      <RunnerAvatar
        position={[actorBX, 0.05, 0.24]}
        color="#f59e0b"
        label={
          sample.inSoloPhase && st.variant !== 'turnback_meet'
            ? `${st.actorBName}(等候)`
            : st.actorBName
        }
        tone="amber"
      />

      {sample.hasMetOrCaught && (
        <SpotlightRing
          position={[actorAX, 0.08, 0]}
          radius={0.82}
          tone="ok"
        />
      )}
    </group>
  );
}

/* ============================================================================
 * Main Exported Stage Component: MotionExtendedStage (Engine 9)
 * ============================================================================ */

export interface MotionExtendedStageProps {
  params?: MotionExtendedParams;
  solution?: MotionExtendedSolution;
  onParamsChange?: (next: MotionExtendedParams) => void;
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

export function MotionExtendedStage({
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
}: MotionExtendedStageProps) {
  const [localParams, setLocalParams] = useState<MotionExtendedParams>(
    controlledParams ?? DEFAULT_MOTION_EXTENDED_PRESETS.train_bridge_classic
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

  const updateParams = (patch: Partial<MotionExtendedParams>) => {
    const next: MotionExtendedParams = { ...effectiveParams, ...patch };
    setLocalParams(next);
    onParamsChange?.(next);
  };

  const updateProgress = (val: number) => {
    const clamped = Math.max(0, Math.min(1, val));
    setLocalProgress(clamped);
    onProgressChange?.(clamped);
  };

  const solution = useMemo(
    () => controlledSolution ?? solveMotionExtended(effectiveParams),
    [controlledSolution, effectiveParams]
  );

  const sample = useMemo(
    () => sampleMotionExtended(effectiveParams, solution, effectiveProgress),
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
    solution.mode === 'train_bridge'
      ? '🚄'
      : solution.mode === 'boat_river'
        ? '⛵'
        : solution.mode === 'circular_track'
          ? '🏟️'
          : '🔄';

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
            : solution.mode === 'train_bridge' && solution.trainBridgeDetail
              ? `${solution.trainBridgeDetail.structureName} ${formatNumber(solution.trainBridgeDetail.bridgeLengthM)}m · 车 ${formatNumber(solution.trainBridgeDetail.trainLengthM)}m`
              : solution.mode === 'boat_river' && solution.boatRiverDetail
                ? `航程 ${formatNumber(solution.boatRiverDetail.riverDistanceKm)}km · 船 ${formatNumber(solution.boatRiverDetail.boatStillSpeedKmh)} 水 ${formatNumber(solution.boatRiverDetail.waterSpeedKmh)}`
                : solution.mode === 'circular_track' && solution.circularTrackDetail
                  ? `跑道 ${formatNumber(solution.circularTrackDetail.lapLengthM)}m · 速 ${formatNumber(solution.circularTrackDetail.speedAMPerMin)}/${formatNumber(solution.circularTrackDetail.speedBMPerMin)}`
                  : solution.staggeredDetail
                    ? `全程 ${formatNumber(solution.staggeredDetail.totalDistanceM)}m · 分段推演`
                    : '分段看先行与折返'}
        </span>
      </div>

      {/* 3D WebGL Viewport (Fixed 236px crisp height on 390x667) */}
      <div style={{ width: '100%', height: 236, touchAction: touchActionStyle }}>
        <Canvas
          shadows
          dpr={[1, 2]}
          camera={{ position: [3.2, 6.0, 10.2], fov: 40, near: 0.1, far: 60 }}
          style={{ touchAction: touchActionStyle }}
        >
          <color attach="background" args={['#e8f1f8']} />
          <ambientLight intensity={0.88} />
          <directionalLight position={[6, 11, 7]} intensity={0.98} castShadow />
          <directionalLight position={[-5, 5, -4]} intensity={0.35} />

          <StageCameraRig
            preset={effectiveCamera}
            allowOrbitTouch={allowOrbitTouch}
          />

          {solution.mode === 'train_bridge' && (
            <TrainBridgeScene
              solution={solution}
              sample={sample}
              spotlight={spotlight}
            />
          )}
          {solution.mode === 'boat_river' && (
            <BoatRiverScene solution={solution} sample={sample} />
          )}
          {solution.mode === 'circular_track' && (
            <CircularTrackScene solution={solution} sample={sample} />
          )}
          {solution.mode === 'staggered_turnback' && (
            <StaggeredTurnbackScene solution={solution} sample={sample} />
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
              {solution.mode === 'train_bridge'
                ? '🚄 过桥双段路程尺（桥长 + 车长）'
                : solution.mode === 'boat_river'
                  ? '⛵ 顺水/逆水速度合成卡'
                  : solution.mode === 'circular_track'
                    ? '🏟️ 环形路程和/差对照卡'
                    : '🔄 分段行程路程拆解卡'}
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
                ['train_bridge', '🚄 火车过桥'],
                ['boat_river', '⛵ 流水行船'],
                ['circular_track', '🏟️ 环形跑道'],
                ['staggered_turnback', '🔄 先行/折返'],
              ] as [MotionExtendedMode, string][]
            ).map(([m, label]) => {
              const active = effectiveParams.mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    const preset =
                      m === 'train_bridge'
                        ? DEFAULT_MOTION_EXTENDED_PRESETS.train_bridge_classic
                        : m === 'boat_river'
                          ? DEFAULT_MOTION_EXTENDED_PRESETS.boat_round_trip
                          : m === 'circular_track'
                            ? DEFAULT_MOTION_EXTENDED_PRESETS.circular_opposite_meet
                            : DEFAULT_MOTION_EXTENDED_PRESETS.staggered_head_start;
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
              行驶进度：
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
              { label: '出发', val: 0 },
              { label: '关键节点', val: 0.7 },
              { label: '到达', val: 1 },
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

          {/* Sub-variant toggles */}
          {effectiveParams.mode === 'train_bridge' && solution.trainBridgeDetail && (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
                gap: 8,
                fontSize: 11,
              }}
            >
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>桥长({solution.trainBridgeDetail.bridgeLengthM}m)</span>
                <input
                  type="range"
                  min={150}
                  max={600}
                  step={30}
                  value={solution.trainBridgeDetail.bridgeLengthM}
                  onChange={(e) => updateParams({ bridgeLengthM: Number(e.target.value) })}
                  style={{ flex: 1 }}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
                <span>车长({solution.trainBridgeDetail.trainLengthM}m)</span>
                <input
                  type="range"
                  min={60}
                  max={300}
                  step={20}
                  value={solution.trainBridgeDetail.trainLengthM}
                  onChange={(e) => updateParams({ trainLengthM: Number(e.target.value) })}
                  style={{ flex: 1 }}
                />
              </label>
            </div>
          )}

          {effectiveParams.mode === 'boat_river' && (
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>航向切换：</span>
              {(
                [
                  ['downstream', '顺水航行'],
                  ['upstream', '逆水航行'],
                  ['round_trip', '顺逆往返'],
                ] as [BoatTripMode, string][]
              ).map(([tm, lbl]) => {
                const active = (effectiveParams.boatTripMode ?? 'round_trip') === tm;
                return (
                  <button
                    key={tm}
                    type="button"
                    onClick={() => updateParams({ boatTripMode: tm })}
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

          {effectiveParams.mode === 'circular_track' && (
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>跑向切换：</span>
              {(
                [
                  ['opposite_meet', '背向相遇（合走1圈）'],
                  ['same_dir_pursuit', '同向追及（超跑1圈）'],
                ] as [CircularTrackVariant, string][]
              ).map(([cv, lbl]) => {
                const active = (effectiveParams.circularVariant ?? 'opposite_meet') === cv;
                return (
                  <button
                    key={cv}
                    type="button"
                    onClick={() => {
                      const p =
                        cv === 'opposite_meet'
                          ? DEFAULT_MOTION_EXTENDED_PRESETS.circular_opposite_meet
                          : DEFAULT_MOTION_EXTENDED_PRESETS.circular_same_pursuit;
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

          {effectiveParams.mode === 'staggered_turnback' && (
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#475569' }}>情景切换：</span>
              {(
                [
                  ['head_start_meet', '先行迟发相遇'],
                  ['turnback_meet', '到端折返相遇'],
                ] as [StaggeredVariant, string][]
              ).map(([sv, lbl]) => {
                const active = (effectiveParams.staggerVariant ?? 'head_start_meet') === sv;
                return (
                  <button
                    key={sv}
                    type="button"
                    onClick={() => {
                      const p =
                        sv === 'head_start_meet'
                          ? DEFAULT_MOTION_EXTENDED_PRESETS.staggered_head_start
                          : DEFAULT_MOTION_EXTENDED_PRESETS.staggered_turnback_meet;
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
        </div>
      )}
    </div>
  );
}

export default MotionExtendedStage;
