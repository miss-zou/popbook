import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import {
  ContactShadows,
  Edges,
  Environment,
  Lightformer,
  Line,
  OrbitControls,
  RoundedBox,
} from '@react-three/drei';
import * as THREE from 'three';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { MultimodalLessonSpec } from '../../core/multimodalSpecAdapter';
import { TtsPlaybackStatus } from '../../core/ttsClient';
import { ThinkingStepInsightCard } from './HighlightedStemBanner';

const UNIT_VEC = new THREE.Vector3(1, 1, 1);

/* ============================================================================
 * Shared Crisp Rounded-Cube Contour Outline + Zero-Glare Pixar Softbox Studio
 * ============================================================================ */

function buildRoundedCubeOutlinePoints(
  width: number,
  height: number,
  depth: number,
  radius: number,
  offset = 0.003
): Array<[number, number, number]> {
  const ax = Math.max(0.001, width / 2 - radius);
  const ay = Math.max(0.001, height / 2 - radius);
  const az = Math.max(0.001, depth / 2 - radius);
  const R = radius + offset;
  const diag2 = R * Math.SQRT1_2;
  const diag3 = R / Math.sqrt(3);

  const pts: Array<[number, number, number]> = [];
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pts.push([-ax, sy * (ay + diag2), sz * (az + diag2)], [ax, sy * (ay + diag2), sz * (az + diag2)]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pts.push([sx * (ax + diag2), -ay, sz * (az + diag2)], [sx * (ax + diag2), ay, sz * (az + diag2)]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      pts.push([sx * (ax + diag2), sy * (ay + diag2), -az], [sx * (ax + diag2), sy * (ay + diag2), az]);
    }
  }

  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cx = sx * ax;
        const cy = sy * ay;
        const cz = sz * az;
        const apex: [number, number, number] = [sx * diag3, sy * diag3, sz * diag3];
        const ridgeOffsets: Array<[number, number, number]> = [
          [0, sy * diag2, sz * diag2],
          [sx * diag2, 0, sz * diag2],
          [sx * diag2, sy * diag2, 0],
        ];
        for (const startOff of ridgeOffsets) {
          let prev: [number, number, number] = [cx + startOff[0], cy + startOff[1], cz + startOff[2]];
          for (let s = 1; s <= 4; s += 1) {
            const u = s / 4;
            const vx = startOff[0] * (1 - u) + apex[0] * u;
            const vy = startOff[1] * (1 - u) + apex[1] * u;
            const vz = startOff[2] * (1 - u) + apex[2] * u;
            const len = Math.hypot(vx, vy, vz) || 1;
            const next: [number, number, number] = [
              cx + (vx / len) * R,
              cy + (vy / len) * R,
              cz + (vz / len) * R,
            ];
            pts.push(prev, next);
            prev = next;
          }
        }
      }
    }
  }
  return pts;
}

const RoundedCubeOutline: React.FC<{
  width: number;
  height: number;
  depth: number;
  radius: number;
  color: string;
  lineWidth?: number;
  opacity?: number;
}> = ({ width, height, depth, radius, color, lineWidth = 1.7, opacity = 0.9 }) => {
  const points = useMemo(
    () => buildRoundedCubeOutlinePoints(width, height, depth, radius),
    [width, height, depth, radius]
  );
  return (
    <Line
      points={points}
      segments
      color={color}
      lineWidth={lineWidth}
      transparent={opacity < 1}
      opacity={opacity}
    />
  );
};

const ClearPixarStudioLights: React.FC = () => (
  <>
    <color attach="background" args={['#f8f1e7']} />
    <ambientLight intensity={0.32} color="#fff7ed" />
    <directionalLight
      position={[5.5, 9.5, 6.5]}
      intensity={1.15}
      color="#fff4e6"
      castShadow
      shadow-mapSize={[1024, 1024]}
      shadow-bias={-0.0004}
    />
    <directionalLight position={[-5, 4.5, -4]} intensity={0.38} color="#dbeafe" />
    {/* Strictly rectangular softboxes (zero ring glare!) */}
    <Environment resolution={256} frames={1}>
      <Lightformer form="rect" intensity={2.3} color="#fff4e4" scale={[8, 6, 1]} position={[4.5, 6, 5]} target={[0, 0.8, 0]} />
      <Lightformer form="rect" intensity={1.15} color="#dbeafe" scale={[7, 5, 1]} position={[-6, 3.2, 2.5]} target={[0, 0.8, 0]} />
      <Lightformer form="rect" intensity={1.75} color="#ffedd5" scale={[10, 4.5, 1]} position={[0, 5.2, -6]} target={[0, 0.8, 0]} />
    </Environment>
    <ContactShadows
      position={[0, 0.002, 0]}
      opacity={0.42}
      scale={9.5}
      blur={2.2}
      far={4.6}
      resolution={512}
      color="#6b4f35"
    />
  </>
);

class SpatialViewErrorBoundary extends React.Component<
  { children: React.ReactNode; resetKey: string; fallbackLabel: string },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode; resetKey: string; fallbackLabel: string }) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }
  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            background: '#f8f1e7',
            color: '#92400e',
            padding: 18,
            fontSize: 13,
            fontWeight: 800,
            textAlign: 'center',
          }}
        >
          <div>🧊 3D 空间立体模型：{this.props.fallbackLabel}</div>
          <div style={{ fontSize: 11.5, color: '#78716c', fontWeight: 600 }}>
            当前浏览器环境 WebGL 受限，下方四步空间思路卡仍可完整学习！
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ============================================================================
 * Subtype 1: Parameterized L x W x H Cuboid Volume Scene
 * ============================================================================ */

type VolViewMode = 'row' | 'base' | 'full' | 'hover';

const LAYER_COLORS = [
  { fill: '#38bdf8', edge: '#0c4a6e' },
  { fill: '#fbbf24', edge: '#78350f' },
  { fill: '#34d399', edge: '#064e3b' },
  { fill: '#f472b6', edge: '#831843' },
];

const ParameterizedVolumeScene: React.FC<{
  L: number;
  W: number;
  H: number;
  mode: VolViewMode;
  modeNonce: number;
}> = ({ L, W, H, mode, modeNonce }) => {
  const cubeRefs = useRef<Array<THREE.Group | null>>([]);
  const containerRef = useRef<THREE.Group | null>(null);
  const startRef = useRef<number | null>(null);

  const CELL = 0.62;
  const CUBE = 0.58;
  const RAD = 0.05;
  const PAD = 0.04;
  const boxW = L * CELL + PAD * 2;
  const boxH = H * CELL + PAD * 2;
  const boxD = W * CELL + PAD * 2;
  const normScale = 2.85 / Math.max(boxW, boxH * 1.1, boxD, 1.5);

  const cubes = useMemo(() => {
    const arr: Array<{ id: string; x: number; y: number; z: number; layer: number; order: number }> = [];
    for (let yIdx = 0; yIdx < H; yIdx += 1) {
      let ord = 0;
      for (let zIdx = 0; zIdx < W; zIdx += 1) {
        const z = ((W - 1) / 2 - zIdx) * CELL;
        for (let xIdx = 0; xIdx < L; xIdx += 1) {
          const x = (xIdx - (L - 1) / 2) * CELL;
          const y = PAD + (yIdx + 0.5) * CELL;
          arr.push({ id: `c-${yIdx}-${zIdx}-${xIdx}`, x, y, z, layer: yIdx, order: ord });
          ord += 1;
        }
      }
    }
    return arr;
  }, [L, W, H]);

  const floorGrid = useMemo<Array<[number, number, number]>>(() => {
    const y = 0.015;
    const hw = (L * CELL) / 2;
    const hd = (W * CELL) / 2;
    const pts: Array<[number, number, number]> = [];
    for (let i = 0; i <= L; i += 1) {
      const x = -hw + i * CELL;
      pts.push([x, y, -hd], [x, y, hd]);
    }
    for (let j = 0; j <= W; j += 1) {
      const z = -hd + j * CELL;
      pts.push([-hw, y, z], [hw, y, z]);
    }
    return pts;
  }, [L, W]);

  useEffect(() => {
    startRef.current = null;
  }, [mode, modeNonce, L, W, H]);

  useFrame(({ clock }, rawDelta) => {
    if (startRef.current === null) startRef.current = clock.elapsedTime;
    const elapsed = clock.elapsedTime - startRef.current;
    const dt = Math.min(0.05, rawDelta);
    const k = 1 - Math.exp(-8 * dt);

    cubes.forEach((c, i) => {
      const grp = cubeRefs.current[i];
      if (!grp) return;
      const show =
        mode === 'row'
          ? c.layer === 0 && c.order < L
          : mode === 'base'
            ? c.layer === 0
            : true;
      grp.visible = show;
      if (!show) return;

      const isFresh =
        (mode === 'row' && c.layer === 0 && c.order < L) ||
        (mode === 'base' && c.layer === 0 && c.order >= L) ||
        (mode === 'full' && c.layer > 0);

      if (mode === 'hover') {
        const hoverOffset = c.layer * 0.45;
        grp.position.x = THREE.MathUtils.lerp(grp.position.x, c.x, k);
        grp.position.y = THREE.MathUtils.lerp(grp.position.y, c.y + hoverOffset, k);
        grp.position.z = THREE.MathUtils.lerp(grp.position.z, c.z, k);
        grp.scale.lerp(UNIT_VEC, k);
      } else if (isFresh) {
        const idx = mode === 'base' ? c.order - L : c.order + c.layer * L * W * 0.35;
        const lt = elapsed - idx * 0.065;
        if (lt <= 0) {
          grp.position.set(c.x, c.y + 0.8, c.z);
          grp.scale.set(0.001, 0.001, 0.001);
        } else if (lt < 0.25) {
          const u = lt / 0.25;
          grp.position.set(c.x, c.y + 0.8 * (1 - u * u), c.z);
          const s = Math.min(1, u * 1.8);
          grp.scale.set(s, s, s);
        } else {
          const tA = lt - 0.25;
          const sq = 1 - 0.16 * Math.exp(-6.5 * tA) * Math.sin(tA * 18);
          const xz = 1 / Math.sqrt(Math.max(0.75, sq));
          grp.position.set(c.x, c.y, c.z);
          grp.scale.set(xz, sq, xz);
        }
      } else {
        grp.position.x = THREE.MathUtils.lerp(grp.position.x, c.x, k);
        grp.position.y = THREE.MathUtils.lerp(grp.position.y, c.y, k);
        grp.position.z = THREE.MathUtils.lerp(grp.position.z, c.z, k);
        grp.scale.lerp(UNIT_VEC, k);
      }
    });

    if (containerRef.current) {
      const sy = mode === 'hover' ? 1 + ((H - 1) * 0.45) / boxH : 1;
      containerRef.current.scale.y = THREE.MathUtils.lerp(containerRef.current.scale.y, sy, k);
    }
  });

  return (
    <group scale={normScale}>
      <Line points={floorGrid} segments color="#475569" lineWidth={1.5} transparent opacity={0.78} />
      {cubes.map((c, i) => {
        const palette = LAYER_COLORS[c.layer % LAYER_COLORS.length];
        return (
          <group
            key={c.id}
            ref={(el) => {
              cubeRefs.current[i] = el;
            }}
            position={[c.x, c.y, c.z]}
          >
            <RoundedBox args={[CUBE, CUBE, CUBE]} radius={RAD} smoothness={4} castShadow receiveShadow>
              <meshPhysicalMaterial color={palette.fill} roughness={0.28} clearcoat={0.38} clearcoatRoughness={0.2} />
            </RoundedBox>
            <RoundedCubeOutline width={CUBE} height={CUBE} depth={CUBE} radius={RAD} color={palette.edge} lineWidth={1.7} />
          </group>
        );
      })}
      <group ref={containerRef}>
        <RoundedBox args={[boxW, boxH, boxD]} radius={0.025} smoothness={2} position={[0, boxH / 2, 0]} renderOrder={2}>
          <meshPhysicalMaterial color="#e0f2fe" transparent opacity={0.06} depthWrite={false} roughness={0.08} clearcoat={0.45} />
        </RoundedBox>
        <mesh position={[0, boxH / 2, 0]} renderOrder={3}>
          <boxGeometry args={[boxW, boxH, boxD]} />
          <meshBasicMaterial visible={false} />
          <Edges threshold={15} color="#334155" lineWidth={2.3} />
        </mesh>
      </group>
    </group>
  );
};

/* ============================================================================
 * Subtype 2: Parameterized Voxel 3-View Reveal Scene
 * ============================================================================ */

type VoxelCamMode = 'free' | 'front' | 'top' | 'right' | 'reveal';

const VoxelCameraRig: React.FC<{ mode: VoxelCamMode; nonce: number }> = ({ mode, nonce }) => {
  const { camera } = useThree();
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const flyingRef = useRef(false);
  const goalPos = useMemo(() => new THREE.Vector3(), []);
  const goalTgt = useMemo(() => new THREE.Vector3(), []);

  const presets: Record<VoxelCamMode, { pos: [number, number, number]; tgt: [number, number, number]; fov: number }> = {
    free: { pos: [3.8, 2.9, 4.3], tgt: [0, 0.72, -0.3], fov: 36 },
    front: { pos: [0, 0.9, 9.2], tgt: [0, 0.75, -0.3], fov: 21 },
    top: { pos: [0, 9.6, 0.15], tgt: [0, 0.5, -0.4], fov: 21 },
    right: { pos: [9.4, 0.9, -0.4], tgt: [0, 0.75, -0.4], fov: 21 },
    reveal: { pos: [3.6, 3.4, 4.3], tgt: [0, 0.95, -0.3], fov: 36 },
  };

  useEffect(() => {
    const p = presets[mode];
    goalPos.set(...p.pos);
    goalTgt.set(...p.tgt);
    flyingRef.current = true;
  }, [mode, nonce, goalPos, goalTgt]);

  useFrame((_, rawDelta) => {
    if (!flyingRef.current) return;
    const dt = Math.min(0.05, rawDelta);
    const k = 1 - Math.exp(-6.5 * dt);
    const p = presets[mode];
    camera.position.lerp(goalPos, k);
    if (camera instanceof THREE.PerspectiveCamera) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, p.fov, k);
      camera.updateProjectionMatrix();
    }
    if (controlsRef.current) {
      controlsRef.current.target.lerp(goalTgt, k);
      controlsRef.current.update();
    }
    if (camera.position.distanceTo(goalPos) < 0.04) flyingRef.current = false;
  });

  return (
    <OrbitControls
      ref={controlsRef}
      enableDamping
      dampingFactor={0.07}
      minDistance={3}
      maxDistance={12}
      maxPolarAngle={Math.PI / 2 - 0.03}
      onStart={() => {
        flyingRef.current = false;
      }}
    />
  );
};

const ParameterizedVoxelScene: React.FC<{
  voxels: Array<[number, number, number]>;
  mode: VoxelCamMode;
}> = ({ voxels, mode }) => {
  const refs = useRef<Array<THREE.Group | null>>([]);
  const isReveal = mode === 'reveal';
  const CELL = 0.84;
  const palette = ['#f87171', '#34d399', '#fbbf24', '#60a5fa', '#fb923c', '#a78bfa', '#f472b6'];

  useFrame(({ clock }, rawDelta) => {
    const k = 1 - Math.exp(-7.5 * Math.min(0.05, rawDelta));
    voxels.forEach(([gx, gy, gz], i) => {
      const grp = refs.current[i];
      if (!grp) return;
      const baseY = 0.14 + (gy + 0.5) * CELL;
      const targetY = isReveal && gy > 0 ? baseY + 1.05 + 0.05 * Math.sin(clock.elapsedTime * 2.6 + i) : baseY;
      grp.position.x = THREE.MathUtils.lerp(grp.position.x, gx * CELL, k);
      grp.position.y = THREE.MathUtils.lerp(grp.position.y, targetY, k);
      grp.position.z = THREE.MathUtils.lerp(grp.position.z, gz * CELL, k);
    });
  });

  return (
    <group>
      <group position={[0, 0.07, -0.4]}>
        <RoundedBox args={[3.1, 0.14, 2.2]} radius={0.05} smoothness={4} receiveShadow>
          <meshPhysicalMaterial color="#e5c79e" roughness={0.48} clearcoat={0.18} />
        </RoundedBox>
        <RoundedCubeOutline width={3.1} height={0.14} depth={2.2} radius={0.05} color="#92400e" lineWidth={1.3} opacity={0.5} />
      </group>
      {voxels.map(([gx, gy, gz], idx) => (
        <group
          key={`${gx}-${gy}-${gz}-${idx}`}
          ref={(el) => {
            refs.current[idx] = el;
          }}
          position={[gx * CELL, 0.14 + (gy + 0.5) * CELL, gz * CELL]}
        >
          <RoundedBox args={[0.8, 0.8, 0.8]} radius={0.08} smoothness={4} castShadow receiveShadow>
            <meshPhysicalMaterial color={palette[idx % palette.length]} roughness={0.3} clearcoat={0.4} />
          </RoundedBox>
          <RoundedCubeOutline width={0.8} height={0.8} depth={0.8} radius={0.08} color="#334155" lineWidth={1.65} />
        </group>
      ))}
    </group>
  );
};

/* ============================================================================
 * Subtype 3 & 4: Cube Net Folding & Balance Scale (3D Crisp Primitives)
 * ============================================================================ */

const ParameterizedCubeNetScene: React.FC<{ foldT: number }> = ({ foldT }) => {
  const frontRef = useRef<THREE.Group | null>(null);
  const backRef = useRef<THREE.Group | null>(null);
  const lidRef = useRef<THREE.Group | null>(null);
  const leftRef = useRef<THREE.Group | null>(null);
  const rightRef = useRef<THREE.Group | null>(null);
  const curAngleRef = useRef<number>(foldT * (Math.PI / 2));

  useFrame((_, rawDelta) => {
    const dt = Math.min(0.05, rawDelta);
    const targetAngle = foldT * (Math.PI / 2);
    const k = 1 - Math.exp(-5.5 * dt);
    curAngleRef.current = THREE.MathUtils.lerp(curAngleRef.current, targetAngle, k);
    const a = curAngleRef.current;
    if (frontRef.current) frontRef.current.rotation.x = -a;
    if (backRef.current) backRef.current.rotation.x = a;
    if (lidRef.current) lidRef.current.rotation.x = a;
    if (leftRef.current) leftRef.current.rotation.z = -a;
    if (rightRef.current) rightRef.current.rotation.z = a;
  });

  const faceColors = ['#38bdf8', '#fbbf24', '#34d399', '#f87171', '#a78bfa', '#fb923c'];
  const FaceTile: React.FC<{ color: string; pos?: [number, number, number] }> = ({ color, pos = [0, 0, 0] }) => (
    <mesh position={pos} castShadow receiveShadow>
      <boxGeometry args={[0.96, 0.06, 0.96]} />
      <meshPhysicalMaterial color={color} roughness={0.3} clearcoat={0.35} />
      <Edges threshold={15} color="#1e293b" lineWidth={2} />
    </mesh>
  );

  return (
    <group position={[0, 0.04, 0]}>
      {/* Base face */}
      <FaceTile color={faceColors[0]} />
      {/* Front flap */}
      <group ref={frontRef} position={[0, 0, 0.5]}>
        <FaceTile color={faceColors[1]} pos={[0, 0, 0.5]} />
      </group>
      {/* Back flap + Lid */}
      <group ref={backRef} position={[0, 0, -0.5]}>
        <FaceTile color={faceColors[2]} pos={[0, 0, -0.5]} />
        <group ref={lidRef} position={[0, 0, -1.0]}>
          <FaceTile color={faceColors[5]} pos={[0, 0, -0.5]} />
        </group>
      </group>
      {/* Left flap */}
      <group ref={leftRef} position={[-0.5, 0, 0]}>
        <FaceTile color={faceColors[3]} pos={[-0.5, 0, 0]} />
      </group>
      {/* Right flap */}
      <group ref={rightRef} position={[0.5, 0, 0]}>
        <FaceTile color={faceColors[4]} pos={[0.5, 0, 0]} />
      </group>
    </group>
  );
};

const ParameterizedScaleScene: React.FC<{ ratio: number; activeStep: number }> = ({ ratio, activeStep }) => {
  const beamRef = useRef<THREE.Group | null>(null);
  const count = Math.max(1, Math.min(6, Math.round(ratio)));

  useFrame(({ clock }, rawDelta) => {
    if (!beamRef.current) return;
    const dt = Math.min(0.05, rawDelta);
    const k = 1 - Math.exp(-5.0 * dt);
    const targetTilt =
      activeStep === 0
        ? Math.sin(clock.elapsedTime * 1.9) * 0.08
        : activeStep === 1
          ? Math.sin(clock.elapsedTime * 1.4) * 0.03
          : 0;
    beamRef.current.rotation.z = THREE.MathUtils.lerp(beamRef.current.rotation.z, targetTilt, k);
  });

  return (
    <group position={[0, 0.02, 0]}>
      {/* Wooden pillar & base */}
      <RoundedBox args={[2.2, 0.16, 1.0]} radius={0.05} smoothness={3} position={[0, 0.08, 0]} castShadow receiveShadow>
        <meshPhysicalMaterial color="#b45309" roughness={0.45} />
      </RoundedBox>
      <mesh position={[0, 0.82, 0]} castShadow>
        <cylinderGeometry args={[0.1, 0.14, 1.35, 24]} />
        <meshPhysicalMaterial color="#d97706" roughness={0.4} />
      </mesh>
      <group ref={beamRef} position={[0, 1.45, 0]}>
        <RoundedBox args={[3.4, 0.12, 0.22]} radius={0.04} smoothness={3} castShadow>
          <meshPhysicalMaterial color="#f59e0b" roughness={0.35} clearcoat={0.3} />
        </RoundedBox>
        {/* Left tray + Watermelon */}
        <group position={[-1.4, -0.35, 0]}>
          <mesh castShadow>
            <cylinderGeometry args={[0.62, 0.54, 0.08, 28]} />
            <meshPhysicalMaterial color="#fbbf24" metalness={0.35} roughness={0.3} />
          </mesh>
          <mesh position={[0, 0.42, 0]} castShadow>
            <sphereGeometry args={[0.38, 28, 22]} />
            <meshPhysicalMaterial color="#16a34a" roughness={0.28} clearcoat={0.45} />
          </mesh>
        </group>
        {/* Right tray + N oranges */}
        <group position={[1.4, -0.35, 0]}>
          <mesh castShadow>
            <cylinderGeometry args={[0.62, 0.54, 0.08, 28]} />
            <meshPhysicalMaterial color="#fbbf24" metalness={0.35} roughness={0.3} />
          </mesh>
          {Array.from({ length: count }).map((_, i) => {
            const ang = (i / Math.max(1, count)) * Math.PI * 2;
            const rad = count === 1 ? 0 : 0.24;
            return (
              <mesh key={i} position={[Math.cos(ang) * rad, 0.23, Math.sin(ang) * rad]} castShadow>
                <sphereGeometry args={[0.19, 22, 18]} />
                <meshPhysicalMaterial color="#f97316" roughness={0.32} clearcoat={0.4} />
              </mesh>
            );
          })}
        </group>
      </group>
    </group>
  );
};

/* ============================================================================
 * Main Parameterized Spatial3DView
 * ============================================================================ */

export const Spatial3DView: React.FC<{
  spec: MultimodalLessonSpec;
  activeStep: number;
  stepRunNonce?: number;
  quizSolved: boolean;
  onQuizSolved: () => void;
  onQuizAttempt?: (correct: boolean, feedback: string) => void;
  voiceEnabled?: boolean;
  ttsStatus?: TtsPlaybackStatus;
  audioDurationMs?: number | null;
  audioStarted?: boolean;
}> = ({
  spec,
  activeStep,
  stepRunNonce = 0,
  quizSolved,
  onQuizSolved,
  onQuizAttempt,
}) => {
  const p = spec.payload;
  const [volMode, setVolMode] = useState<VolViewMode>('full');
  const [volNonce, setVolNonce] = useState(0);
  const [voxMode, setVoxMode] = useState<VoxelCamMode>('free');
  const [voxNonce, setVoxNonce] = useState(0);
  const [foldT, setFoldT] = useState<number>(0.75);

  useEffect(() => {
    if (spec.subtype === 'cuboid_volume') {
      const m: VolViewMode = activeStep === 0 ? 'row' : activeStep === 1 ? 'base' : activeStep === 2 ? 'full' : 'hover';
      setVolMode(m);
      setVolNonce((n) => n + 1);
    } else if (spec.subtype === 'voxel_3view') {
      const m: VoxelCamMode = activeStep === 0 ? 'front' : activeStep === 1 ? 'top' : activeStep >= 2 ? 'reveal' : 'free';
      setVoxMode(m);
      setVoxNonce((n) => n + 1);
    } else if (spec.subtype === 'cube_net') {
      setFoldT(activeStep === 0 ? 0 : activeStep === 1 ? 0.55 : 1);
    }
  }, [activeStep, stepRunNonce, spec.subtype]);

  const L = typeof p.visualL === 'number' ? p.visualL : 3;
  const W = typeof p.visualW === 'number' ? p.visualW : 2;
  const H = typeof p.visualH === 'number' ? p.visualH : 2;
  const voxels: Array<[number, number, number]> = Array.isArray(p.voxels)
    ? (p.voxels as Array<[number, number, number]>)
    : [
        [-1, 0, 0],
        [0, 0, 0],
        [1, 0, 0],
        [-1, 0, -1],
        [0, 0, -1],
        [-1, 1, 0],
        [0, 1, -1],
      ];

  return (
    <div data-testid="universal-spatial-3d-view" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Sub-Controls Bar */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 7 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {spec.subtype === 'cuboid_volume' &&
            (
              [
                ['row', `① 铺一行 ${L} 块`],
                ['base', `② 底面 ${L}×${W}`],
                ['full', `③ 满盒 ${L}×${W}×${H}`],
                ['hover', '🔍 悬浮拆层'],
              ] as Array<[VolViewMode, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setVolMode(id);
                  setVolNonce((n) => n + 1);
                }}
                style={{
                  border: volMode === id ? '1.5px solid #d97706' : '1px solid #cbd5e1',
                  background: volMode === id ? '#f59e0b' : '#ffffff',
                  color: volMode === id ? '#ffffff' : '#334155',
                  borderRadius: 9,
                  padding: '5px 10px',
                  fontSize: 12,
                  fontWeight: 800,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                {label}
              </button>
            ))}

          {spec.subtype === 'voxel_3view' &&
            (
              [
                ['free', '🎥 自由旋转'],
                ['front', '👀 正面看'],
                ['top', '⬇️ 上面看'],
                ['right', '👉 右面看'],
                ['reveal', '💡 抬层揭秘'],
              ] as Array<[VoxelCamMode, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setVoxMode(id);
                  setVoxNonce((n) => n + 1);
                }}
                style={{
                  border: voxMode === id ? '1.5px solid #d97706' : '1px solid #cbd5e1',
                  background: voxMode === id ? '#f59e0b' : '#ffffff',
                  color: voxMode === id ? '#ffffff' : '#334155',
                  borderRadius: 9,
                  padding: '5px 10px',
                  fontSize: 12,
                  fontWeight: 800,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                {label}
              </button>
            ))}

          {spec.subtype === 'cube_net' && (
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 800, color: '#92400e' }}>
              折叠展开：{Math.round(foldT * 100)}%
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(foldT * 100)}
                onChange={(e) => setFoldT(Number(e.target.value) / 100)}
              />
            </label>
          )}
        </div>
      </div>

      {/* Crisp Softbox 3D Viewport */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: 310,
          borderRadius: 14,
          overflow: 'hidden',
          border: '1.5px solid #fcd34d',
          background: '#f8f1e7',
        }}
      >
        <SpatialViewErrorBoundary
          resetKey={`${spec.subtype}-${spec.title}`}
          fallbackLabel={spec.formula_summary || spec.title}
        >
          <Canvas
            shadows
            dpr={[1, 2]}
            camera={{ position: [3.9, 3.0, 4.3], fov: 36 }}
            gl={{ antialias: true, toneMapping: THREE.ACESFilmicToneMapping, toneMappingExposure: 1.05 }}
          >
            <ClearPixarStudioLights />
            {spec.subtype === 'cuboid_volume' && (
              <>
                <ParameterizedVolumeScene L={L} W={W} H={H} mode={volMode} modeNonce={volNonce} />
                <OrbitControls enableDamping dampingFactor={0.07} target={[0, 0.85, 0]} minDistance={2.8} maxDistance={11} maxPolarAngle={Math.PI / 2 - 0.04} />
              </>
            )}
            {spec.subtype === 'voxel_3view' && (
              <>
                <ParameterizedVoxelScene voxels={voxels} mode={voxMode} />
                <VoxelCameraRig mode={voxMode} nonce={voxNonce} />
              </>
            )}
            {spec.subtype === 'cube_net' && (
              <>
                <ParameterizedCubeNetScene foldT={foldT} />
                <OrbitControls enableDamping dampingFactor={0.07} target={[0, 0.55, 0]} minDistance={2.6} maxDistance={10} />
              </>
            )}
            {spec.subtype === 'scale_balance' && (
              <>
                <ParameterizedScaleScene ratio={typeof p.ratio === 'number' ? p.ratio : 3} activeStep={activeStep} />
                <OrbitControls enableDamping dampingFactor={0.07} target={[0, 0.9, 0]} minDistance={3.0} maxDistance={10} />
              </>
            )}
          </Canvas>
        </SpatialViewErrorBoundary>

        <div
          style={{
            position: 'absolute',
            left: 10,
            bottom: 10,
            background: 'rgba(255,255,255,0.92)',
            border: '1px solid #f59e0b',
            borderRadius: 9,
            padding: '4px 9px',
            fontSize: 11.5,
            fontWeight: 900,
            color: '#92400e',
          }}
        >
          🧊 {spec.formula_summary || spec.title}
        </div>
      </div>

      <ThinkingStepInsightCard
        spec={spec}
        activeStep={activeStep}
        stepRunNonce={stepRunNonce}
        quizSolved={quizSolved}
        onQuizSolved={onQuizSolved}
        onQuizAttempt={onQuizAttempt}
      />
    </div>
  );
};
