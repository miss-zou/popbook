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

/* ============================================================================
 * Crisp Rounded-Cube Contour Outline Helper
 *
 * Generates exact 12 bevel-ridge edges + 8 smooth spherical corner arcs hugging
 * any <RoundedBox> surface at `radius + 0.003` — zero clipping, zero floating
 * corners, zero chamfer triangulation noise, fat WebGL Line2 width!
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
  const pushSeg = (p1: [number, number, number], p2: [number, number, number]) => {
    pts.push(p1, p2);
  };

  // 12 bevel-ridge straight edges
  for (const sy of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pushSeg([-ax, sy * (ay + diag2), sz * (az + diag2)], [ax, sy * (ay + diag2), sz * (az + diag2)]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      pushSeg([sx * (ax + diag2), -ay, sz * (az + diag2)], [sx * (ax + diag2), ay, sz * (az + diag2)]);
    }
  }
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      pushSeg([sx * (ax + diag2), sy * (ay + diag2), -az], [sx * (ax + diag2), sy * (ay + diag2), az]);
    }
  }

  // 8 spherical corners: connect each of the 3 arriving ridge endpoints to corner apex via smooth spherical arcs
  const ARC_STEPS = 4;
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
          for (let s = 1; s <= ARC_STEPS; s += 1) {
            const u = s / ARC_STEPS;
            const vx = startOff[0] * (1 - u) + apex[0] * u;
            const vy = startOff[1] * (1 - u) + apex[1] * u;
            const vz = startOff[2] * (1 - u) + apex[2] * u;
            const len = Math.hypot(vx, vy, vz) || 1;
            const next: [number, number, number] = [
              cx + (vx / len) * R,
              cy + (vy / len) * R,
              cz + (vz / len) * R,
            ];
            pushSeg(prev, next);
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
}> = ({ width, height, depth, radius, color, lineWidth = 1.65, opacity = 0.88 }) => {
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

/* ============================================================================
 * Shared Pixar Warm Cream Softbox Studio Rig & Error Boundary
 * ============================================================================ */

class SpatialCanvasBoundary extends React.Component<
  { children: React.ReactNode; resetKey: string },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode; resetKey: string }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : '3D 柔光棚渲染受限',
    };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, message: '' });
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
            gap: 8,
            background: '#f8f1e7',
            color: '#9a3412',
            padding: 20,
            textAlign: 'center',
            fontSize: 13,
            fontWeight: 700,
          }}
        >
          <div>⚠️ 当前环境 WebGL 上下文暂不可用</div>
          <div style={{ fontSize: 11.5, color: '#78716c', fontWeight: 500 }}>
            {this.state.message}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const PixarStudioLights: React.FC = () => (
  <>
    <color attach="background" args={['#f8f1e7']} />
    <ambientLight intensity={0.3} color="#fff7ed" />
    <directionalLight
      position={[5.5, 9.5, 6.5]}
      intensity={1.15}
      color="#fff4e6"
      castShadow
      shadow-mapSize={[1024, 1024]}
      shadow-bias={-0.0004}
    />
    <directionalLight position={[-5, 4.5, -4]} intensity={0.38} color="#dbeafe" />
    <Environment resolution={256} frames={1}>
      <Lightformer
        form="rect"
        intensity={2.35}
        color="#fff4e4"
        scale={[8, 6, 1]}
        position={[4.5, 6, 5]}
        target={[0, 0.8, 0]}
      />
      <Lightformer
        form="rect"
        intensity={1.15}
        color="#dbeafe"
        scale={[7, 5, 1]}
        position={[-6, 3.2, 2.5]}
        target={[0, 0.8, 0]}
      />
      <Lightformer
        form="rect"
        intensity={1.75}
        color="#ffedd5"
        scale={[10, 4.5, 1]}
        position={[0, 5.2, -6]}
        target={[0, 0.8, 0]}
      />
    </Environment>
    <ContactShadows
      position={[0, 0.002, 0]}
      opacity={0.44}
      scale={9.5}
      blur={2.2}
      far={4.6}
      resolution={512}
      color="#6b4f35"
    />
  </>
);

/* ============================================================================
 * Case 1A: 7-Block Hidden Occlusion 3-View Reveal (RoundedBox + Pixar Studio)
 *
 * Exact gravity-valid 7-block layout (x in {-1,0,1}, y in {0,1}, z in {-1,0}):
 *   Bottom layer (y=0): (-1,0,0), (0,0,0), (1,0,0), (-1,0,-1), (0,0,-1)[HIDDEN!]
 *   Top layer    (y=1): (-1,1,0), (0,1,-1)
 * Verified projections:
 *   - Front view (x,y): 5 squares
 *   - Top view   (x,z): 5 squares
 *   - Right view (z,y): 4 squares
 *   - Total blocks    : 7 blocks (zero floating blocks!)
 * ============================================================================ */

type BlocksViewMode = 'free' | 'front' | 'top' | 'right' | 'reveal';

interface BlockDef {
  id: string;
  gx: number;
  gy: number;
  gz: number;
  color: string;
  isHidden?: boolean;
  isFrontBlocker?: boolean;
  hasCuteFace?: boolean;
}

const SEVEN_BLOCKS: readonly BlockDef[] = [
  { id: 'b0', gx: -1, gy: 0, gz: 0, color: '#f87171' },
  { id: 'b1', gx: 0, gy: 0, gz: 0, color: '#34d399', isFrontBlocker: true },
  { id: 'b2', gx: 1, gy: 0, gz: 0, color: '#fbbf24' },
  { id: 'b3', gx: -1, gy: 0, gz: -1, color: '#60a5fa' },
  { id: 'b4_hidden', gx: 0, gy: 0, gz: -1, color: '#fb923c', isHidden: true },
  { id: 't0', gx: -1, gy: 1, gz: 0, color: '#a78bfa', hasCuteFace: true },
  { id: 't1', gx: 0, gy: 1, gz: -1, color: '#f472b6' },
];

const VIEW_CAMERA_TARGETS: Record<
  BlocksViewMode,
  { pos: [number, number, number]; target: [number, number, number]; fov: number }
> = {
  free: { pos: [3.9, 3.0, 4.4], target: [0, 0.72, -0.32], fov: 36 },
  front: { pos: [0, 0.92, 9.6], target: [0, 0.82, -0.3], fov: 20 },
  top: { pos: [0, 10.0, 0.15], target: [0, 0.5, -0.45], fov: 20 },
  right: { pos: [9.8, 0.92, -0.45], target: [0, 0.82, -0.45], fov: 20 },
  reveal: { pos: [3.6, 3.45, 4.35], target: [0, 0.98, -0.35], fov: 36 },
};

const BlocksCameraController: React.FC<{
  mode: BlocksViewMode;
  flyNonce: number;
}> = ({ mode, flyNonce }) => {
  const { camera } = useThree();
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const flyingRef = useRef<boolean>(false);
  const goalPos = useMemo(() => new THREE.Vector3(), []);
  const goalTarget = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    const cfg = VIEW_CAMERA_TARGETS[mode];
    goalPos.set(...cfg.pos);
    goalTarget.set(...cfg.target);
    flyingRef.current = true;
  }, [mode, flyNonce, goalPos, goalTarget]);

  useFrame((_, rawDelta) => {
    const dt = Math.min(0.05, rawDelta);
    const cfg = VIEW_CAMERA_TARGETS[mode];
    if (flyingRef.current) {
      const k = 1 - Math.exp(-6.5 * dt);
      camera.position.lerp(goalPos, k);
      if (camera instanceof THREE.PerspectiveCamera) {
        camera.fov = THREE.MathUtils.lerp(camera.fov, cfg.fov, k);
        camera.updateProjectionMatrix();
      }
      if (controlsRef.current) {
        controlsRef.current.target.lerp(goalTarget, k);
        controlsRef.current.update();
      }
      if (
        camera.position.distanceTo(goalPos) < 0.03 &&
        (!controlsRef.current || controlsRef.current.target.distanceTo(goalTarget) < 0.02)
      ) {
        flyingRef.current = false;
      }
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      enableDamping
      dampingFactor={0.07}
      minDistance={3.2}
      maxDistance={13}
      maxPolarAngle={Math.PI / 2 - 0.03}
      onStart={() => {
        flyingRef.current = false;
      }}
    />
  );
};

const SevenBlocksScene: React.FC<{ mode: BlocksViewMode }> = ({ mode }) => {
  const blockRefs = useRef<Array<THREE.Group | null>>([]);
  const haloRef = useRef<THREE.Mesh | null>(null);
  const isReveal = mode === 'reveal';
  const CELL = 0.86;
  const BASE_Y = 0.14;

  useFrame(({ clock }, rawDelta) => {
    const dt = Math.min(0.05, rawDelta);
    const k = 1 - Math.exp(-7.5 * dt);
    const t = clock.elapsedTime;

    SEVEN_BLOCKS.forEach((b, i) => {
      const grp = blockRefs.current[i];
      if (!grp) return;

      const baseX = b.gx * CELL;
      const baseY = BASE_Y + (b.gy + 0.5) * CELL;
      const baseZ = b.gz * CELL;

      // In Reveal mode: lift top layer +1.18 and gently nudge front-mid blocker forward so hidden (0,0,-1) shines!
      const targetY =
        isReveal && b.gy === 1
          ? baseY + 1.12 + 0.06 * Math.sin(t * 2.8 + i)
          : baseY;
      const targetZ = isReveal && b.isFrontBlocker ? baseZ + 0.52 : baseZ;

      grp.position.x = THREE.MathUtils.lerp(grp.position.x, baseX, k);
      grp.position.y = THREE.MathUtils.lerp(grp.position.y, targetY, k);
      grp.position.z = THREE.MathUtils.lerp(grp.position.z, targetZ, k);

      if (b.isHidden && isReveal) {
        const pulse = 1 + 0.055 * Math.sin(t * 5.2);
        grp.scale.set(pulse, pulse, pulse);
      } else {
        grp.scale.lerp(new THREE.Vector3(1, 1, 1), k);
      }
    });

    if (haloRef.current) {
      haloRef.current.visible = isReveal;
      if (isReveal) {
        haloRef.current.rotation.z = t * 1.4;
        const s = 1 + 0.12 * Math.sin(t * 4.5);
        haloRef.current.scale.set(s, s, 1);
      }
    }
  });

  return (
    <group>
      {/* Warm bevelled oak wooden grid base */}
      <group position={[0, 0.07, -0.43]}>
        <RoundedBox
          args={[3.15, 0.14, 2.25]}
          radius={0.05}
          smoothness={4}
          receiveShadow
          castShadow
        >
          <meshPhysicalMaterial color="#e5c79e" roughness={0.48} clearcoat={0.18} />
        </RoundedBox>
        <RoundedCubeOutline
          width={3.15}
          height={0.14}
          depth={2.25}
          radius={0.05}
          color="#92400e"
          lineWidth={1.35}
          opacity={0.48}
        />
      </group>

      {/* Glowing golden beacon ring around the hidden 7th block (0, 0, -1) in Reveal mode */}
      <mesh
        ref={haloRef}
        position={[0, BASE_Y + 0.03, -CELL]}
        rotation={[-Math.PI / 2, 0, 0]}
        visible={false}
      >
        <ringGeometry args={[0.5, 0.64, 36]} />
        <meshBasicMaterial color="#f59e0b" transparent opacity={0.85} side={THREE.DoubleSide} />
      </mesh>

      {SEVEN_BLOCKS.map((b, idx) => {
        const initX = b.gx * CELL;
        const initY = BASE_Y + (b.gy + 0.5) * CELL;
        const initZ = b.gz * CELL;
        return (
          <group
            key={b.id}
            ref={(el) => {
              blockRefs.current[idx] = el;
            }}
            position={[initX, initY, initZ]}
          >
            <RoundedBox args={[0.82, 0.82, 0.82]} radius={0.09} smoothness={5} castShadow receiveShadow>
              <meshPhysicalMaterial
                color={b.isHidden && isReveal ? '#f59e0b' : b.color}
                emissive={b.isHidden && isReveal ? '#ea580c' : '#000000'}
                emissiveIntensity={b.isHidden && isReveal ? 0.42 : 0}
                roughness={0.32}
                clearcoat={0.44}
                clearcoatRoughness={0.18}
              />
            </RoundedBox>
            <RoundedCubeOutline
              width={0.82}
              height={0.82}
              depth={0.82}
              radius={0.09}
              color={b.isHidden && isReveal ? '#7c2d12' : '#334155'}
              lineWidth={1.65}
              opacity={0.82}
            />
            {b.hasCuteFace && (
              <group position={[0, 0.02, 0.415]}>
                {/* Left & Right glossy Pixar eyes */}
                <mesh position={[-0.14, 0.04, 0]}>
                  <sphereGeometry args={[0.06, 16, 14]} />
                  <meshPhysicalMaterial color="#0f172a" roughness={0.08} clearcoat={0.95} />
                </mesh>
                <mesh position={[-0.12, 0.06, 0.048]}>
                  <sphereGeometry args={[0.022, 10, 10]} />
                  <meshBasicMaterial color="#ffffff" />
                </mesh>
                <mesh position={[0.14, 0.04, 0]}>
                  <sphereGeometry args={[0.06, 16, 14]} />
                  <meshPhysicalMaterial color="#0f172a" roughness={0.08} clearcoat={0.95} />
                </mesh>
                <mesh position={[0.16, 0.06, 0.048]}>
                  <sphereGeometry args={[0.022, 10, 10]} />
                  <meshBasicMaterial color="#ffffff" />
                </mesh>
                {/* Cute blush cheeks */}
                <mesh position={[-0.22, -0.05, -0.01]} scale={[1.2, 0.8, 0.5]}>
                  <sphereGeometry args={[0.05, 12, 10]} />
                  <meshStandardMaterial color="#fda4af" roughness={0.5} />
                </mesh>
                <mesh position={[0.22, -0.05, -0.01]} scale={[1.2, 0.8, 0.5]}>
                  <sphereGeometry args={[0.05, 12, 10]} />
                  <meshStandardMaterial color="#fda4af" roughness={0.5} />
                </mesh>
              </group>
            )}
          </group>
        );
      })}
    </group>
  );
};

const MiniViewGridBadge: React.FC<{ mode: BlocksViewMode }> = ({ mode }) => {
  if (mode === 'free') return null;

  if (mode === 'reveal') {
    return (
      <div
        style={{
          position: 'absolute',
          left: 12,
          bottom: 12,
          background: 'rgba(120, 53, 15, 0.92)',
          color: '#fef3c7',
          borderRadius: 12,
          padding: '8px 12px',
          fontSize: 12,
          fontWeight: 800,
          border: '1.5px solid #fbbf24',
          boxShadow: '0 8px 20px rgba(0,0,0,0.22)',
        }}
      >
        💡 找到隐藏积木啦！底层 5 块（含发光第 7 块）+ 上层 2 块 = 共 7 块
      </div>
    );
  }

  // Exact 2D orthographic cell grids matching our 7 blocks
  const gridMap: Record<'front' | 'top' | 'right', { title: string; cols: number; cells: number[] }> = {
    front: {
      title: '正面视角：看到 5 格',
      cols: 3,
      cells: [1, 1, 0, 1, 1, 1],
    },
    top: {
      title: '上面视角：看到 5 格',
      cols: 3,
      cells: [1, 1, 0, 1, 1, 1],
    },
    right: {
      title: '右面视角：看到 4 格',
      cols: 2,
      cells: [1, 1, 1, 1],
    },
  };

  const info = gridMap[mode];
  return (
    <div
      style={{
        position: 'absolute',
        left: 12,
        bottom: 12,
        background: 'rgba(255, 255, 255, 0.94)',
        border: '1.5px solid #f59e0b',
        borderRadius: 12,
        padding: '8px 10px',
        boxShadow: '0 8px 20px rgba(15, 23, 42, 0.14)',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        alignItems: 'center',
      }}
    >
      <div style={{ fontSize: 11.5, fontWeight: 800, color: '#92400e' }}>{info.title}</div>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: `repeat(${info.cols}, 18px)`,
          gap: 3,
        }}
      >
        {info.cells.map((filled, idx) => (
          <span
            key={idx}
            style={{
              width: 18,
              height: 18,
              borderRadius: 4,
              background: filled ? '#f59e0b' : 'transparent',
              border: filled ? '1.5px solid #b45309' : '1px dashed rgba(148,163,184,0.4)',
            }}
          />
        ))}
      </div>
    </div>
  );
};

export const SpatialCase1ABlocks: React.FC = () => {
  const [mode, setMode] = useState<BlocksViewMode>('free');
  const [flyNonce, setFlyNonce] = useState(0);

  const selectMode = (m: BlocksViewMode) => {
    setMode(m);
    setFlyNonce((n) => n + 1);
  };

  const buttons: Array<{ id: BlocksViewMode; label: string; accent?: boolean }> = [
    { id: 'free', label: '🎥 3D 自由旋转' },
    { id: 'front', label: '👀 从正面看（只看到5格）' },
    { id: 'top', label: '⬇️ 从上面看（看到5格）' },
    { id: 'right', label: '👉 从右面看（看到4格）' },
    { id: 'reveal', label: '💡 抬起上层揭秘隐藏块（共7块！）', accent: true },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
        {buttons.map((btn) => {
          const active = mode === btn.id;
          return (
            <button
              key={btn.id}
              type="button"
              data-testid={`case1a-btn-${btn.id}`}
              onClick={() => selectMode(btn.id)}
              style={{
                border: active
                  ? '1.5px solid #d97706'
                  : btn.accent
                    ? '1.5px solid #f59e0b'
                    : '1px solid #cbd5e1',
                background: active
                  ? 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)'
                  : btn.accent
                    ? '#fffbeb'
                    : '#ffffff',
                color: active ? '#ffffff' : btn.accent ? '#92400e' : '#334155',
                borderRadius: 10,
                padding: '7px 11px',
                fontSize: 12.5,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                boxShadow: active ? '0 4px 12px rgba(217, 119, 6, 0.28)' : 'none',
              }}
            >
              {btn.label}
            </button>
          );
        })}
      </div>

      <div
        style={{
          position: 'relative',
          width: '100%',
          height: 390,
          borderRadius: 16,
          overflow: 'hidden',
          border: '1.5px solid #fcd34d',
          background: '#f8f1e7',
        }}
      >
        <SpatialCanvasBoundary resetKey={`1a-${mode}`}>
          <Canvas
            shadows
            dpr={[1, 2]}
            camera={{ position: [3.9, 3.0, 4.4], fov: 36 }}
            gl={{
              antialias: true,
              toneMapping: THREE.ACESFilmicToneMapping,
              toneMappingExposure: 1.06,
            }}
          >
            <PixarStudioLights />
            <SevenBlocksScene mode={mode} />
            <BlocksCameraController mode={mode} flyNonce={flyNonce} />
          </Canvas>
        </SpatialCanvasBoundary>
        <MiniViewGridBadge mode={mode} />
      </div>
    </div>
  );
};

/* ============================================================================
 * Case 1B: Grade-5 Volume Layer Dissection (3 x 2 x 2 = 12 cm³)
 *
 * High-clarity architectural glass prism (opacity 0.06 + crisp 12 outer edges
 * + 3×2 floor grid) enclosing 12 sharp-contoured RoundedBox unit cubes
 * (Layer 1 sky blue `#38bdf8`, Layer 2 warm amber `#fbbf24`) with juicy
 * 4-step spring layering + hover explode!
 * ============================================================================ */

type VolumeStep = 'row' | 'base' | 'full' | 'hover';

interface ParametricVolumeCube {
  id: string;
  baseX: number;
  baseY: number;
  baseZ: number;
  layer: 1 | 2;
  orderInLayer: number;
}

const VOL_CELL = 0.64;
const VOL_CUBE = 0.60;
const VOL_RADIUS = 0.055;
const VOL_PAD = 0.04;
const VOL_BOX_W = 3 * VOL_CELL + VOL_PAD * 2; // 2.00
const VOL_BOX_H = 2 * VOL_CELL + VOL_PAD * 2; // 1.36
const VOL_BOX_D = 2 * VOL_CELL + VOL_PAD * 2; // 1.36

const VOLUME_CUBES_12: readonly ParametricVolumeCube[] = (() => {
  const list: ParametricVolumeCube[] = [];
  for (const layer of [1, 2] as const) {
    let order = 0;
    // Front row (z = +CELL/2) first (order 0,1,2), then back row (z = -CELL/2) (order 3,4,5)
    for (const zRow of [0, 1]) {
      const z = (0.5 - zRow) * VOL_CELL;
      for (let xCol = 0; xCol < 3; xCol += 1) {
        const x = (xCol - 1) * VOL_CELL;
        const y = VOL_PAD + (layer - 0.5) * VOL_CELL;
        list.push({
          id: `v-l${layer}-r${zRow}-c${xCol}`,
          baseX: x,
          baseY: y,
          baseZ: z,
          layer,
          orderInLayer: order,
        });
        order += 1;
      }
    }
  }
  return list;
})();

const VolumePrismInteractive: React.FC<{ step: VolumeStep; stepNonce: number }> = ({
  step,
  stepNonce,
}) => {
  const cubeRefs = useRef<Array<THREE.Group | null>>([]);
  const containerRef = useRef<THREE.Group | null>(null);
  const stepStartRef = useRef<number | null>(null);

  // Crisp 3x2 bottom floor grid lines inside the glass prism
  const floorGridPoints = useMemo<Array<[number, number, number]>>(() => {
    const y = 0.015;
    const halfW = (3 * VOL_CELL) / 2;
    const halfD = (2 * VOL_CELL) / 2;
    const pts: Array<[number, number, number]> = [];
    // Vertical dividers along X (4 lines -> 3 columns)
    for (let i = 0; i <= 3; i += 1) {
      const x = -halfW + i * VOL_CELL;
      pts.push([x, y, -halfD], [x, y, halfD]);
    }
    // Horizontal dividers along Z (3 lines -> 2 rows)
    for (let j = 0; j <= 2; j += 1) {
      const z = -halfD + j * VOL_CELL;
      pts.push([-halfW, y, z], [halfW, y, z]);
    }
    return pts;
  }, []);

  useEffect(() => {
    stepStartRef.current = null;
  }, [step, stepNonce]);

  useFrame(({ clock }, rawDelta) => {
    if (stepStartRef.current === null) {
      stepStartRef.current = clock.elapsedTime;
    }
    const elapsed = clock.elapsedTime - stepStartRef.current;
    const dt = Math.min(0.05, rawDelta);
    const k = 1 - Math.exp(-8.0 * dt);

    VOLUME_CUBES_12.forEach((blk, i) => {
      const grp = cubeRefs.current[i];
      if (!grp) return;

      const shouldShow =
        step === 'row'
          ? blk.layer === 1 && blk.orderInLayer < 3
          : step === 'base'
            ? blk.layer === 1
            : true;

      if (!shouldShow) {
        grp.visible = false;
        return;
      }
      grp.visible = true;

      const isFresh =
        (step === 'row' && blk.layer === 1 && blk.orderInLayer < 3) ||
        (step === 'base' && blk.layer === 1 && blk.orderInLayer >= 3) ||
        (step === 'full' && blk.layer === 2);

      if (step === 'hover') {
        const hoverY =
          blk.layer === 2
            ? blk.baseY + 0.56 + 0.035 * Math.sin(clock.elapsedTime * 2.4 + blk.orderInLayer)
            : blk.baseY;
        grp.position.x = THREE.MathUtils.lerp(grp.position.x, blk.baseX, k);
        grp.position.y = THREE.MathUtils.lerp(grp.position.y, hoverY, k);
        grp.position.z = THREE.MathUtils.lerp(grp.position.z, blk.baseZ, k);
        grp.scale.lerp(new THREE.Vector3(1, 1, 1), k);
      } else if (isFresh) {
        const idx = step === 'base' ? blk.orderInLayer - 3 : blk.orderInLayer;
        const localT = elapsed - idx * 0.09;
        if (localT <= 0) {
          grp.position.set(blk.baseX, blk.baseY + 0.85, blk.baseZ);
          grp.scale.set(0.001, 0.001, 0.001);
        } else if (localT < 0.28) {
          const u = localT / 0.28;
          grp.position.set(blk.baseX, blk.baseY + 0.85 * (1 - u * u), blk.baseZ);
          const s = Math.min(1, u * 1.9);
          grp.scale.set(s, s, s);
        } else {
          const tAfter = localT - 0.28;
          const squash = 1 - 0.18 * Math.exp(-6.5 * tAfter) * Math.sin(tAfter * 18);
          const xz = 1 / Math.sqrt(Math.max(0.72, squash));
          grp.position.set(blk.baseX, blk.baseY, blk.baseZ);
          grp.scale.set(xz, squash, xz);
        }
      } else {
        grp.position.x = THREE.MathUtils.lerp(grp.position.x, blk.baseX, k);
        grp.position.y = THREE.MathUtils.lerp(grp.position.y, blk.baseY, k);
        grp.position.z = THREE.MathUtils.lerp(grp.position.z, blk.baseZ, k);
        grp.scale.lerp(new THREE.Vector3(1, 1, 1), k);
      }
    });

    if (containerRef.current) {
      const targetScaleY = step === 'hover' ? 1.44 : 1.0;
      const targetScaleXZ = step === 'hover' ? 1.03 : 1.0;
      containerRef.current.scale.x = THREE.MathUtils.lerp(containerRef.current.scale.x, targetScaleXZ, k);
      containerRef.current.scale.y = THREE.MathUtils.lerp(containerRef.current.scale.y, targetScaleY, k);
      containerRef.current.scale.z = THREE.MathUtils.lerp(containerRef.current.scale.z, targetScaleXZ, k);
    }
  });

  return (
    <group scale={1.42}>
      {/* Floor 3×2 unit-square grid glued to base so kids see all 6 bottom slots */}
      <Line
        points={floorGridPoints}
        segments
        color="#475569"
        lineWidth={1.55}
        transparent
        opacity={0.78}
      />

      {/* 12 Precision Rounded Unit Cubes with Crisp Contour Outlines */}
      {VOLUME_CUBES_12.map((blk, i) => {
        const isTop = blk.layer === 2;
        return (
          <group
            key={blk.id}
            ref={(el) => {
              cubeRefs.current[i] = el;
            }}
            position={[blk.baseX, blk.baseY, blk.baseZ]}
          >
            <RoundedBox
              args={[VOL_CUBE, VOL_CUBE, VOL_CUBE]}
              radius={VOL_RADIUS}
              smoothness={4}
              castShadow
              receiveShadow
            >
              <meshPhysicalMaterial
                color={isTop ? '#fbbf24' : '#38bdf8'}
                roughness={0.28}
                clearcoat={0.38}
                clearcoatRoughness={0.2}
              />
            </RoundedBox>
            <RoundedCubeOutline
              width={VOL_CUBE}
              height={VOL_CUBE}
              depth={VOL_CUBE}
              radius={VOL_RADIUS}
              color={isTop ? '#78350f' : '#0c4a6e'}
              lineWidth={1.75}
              opacity={0.92}
            />
          </group>
        );
      })}

      {/* Ultra-Clear Architectural Glass Outer Prism + 12 Razor-Sharp Outer Edges */}
      <group ref={containerRef} position={[0, 0, 0]}>
        <RoundedBox
          args={[VOL_BOX_W, VOL_BOX_H, VOL_BOX_D]}
          radius={0.025}
          smoothness={2}
          position={[0, VOL_BOX_H / 2, 0]}
          renderOrder={2}
        >
          <meshPhysicalMaterial
            color="#e0f2fe"
            transparent
            opacity={0.06}
            depthWrite={false}
            roughness={0.08}
            clearcoat={0.45}
          />
        </RoundedBox>
        <mesh position={[0, VOL_BOX_H / 2, 0]} renderOrder={3}>
          <boxGeometry args={[VOL_BOX_W, VOL_BOX_H, VOL_BOX_D]} />
          <meshBasicMaterial visible={false} />
          <Edges threshold={15} color="#334155" lineWidth={2.35} />
        </mesh>
      </group>
    </group>
  );
};

export const SpatialCase1BVolume: React.FC = () => {
  const [step, setStep] = useState<VolumeStep>('full');
  const [stepNonce, setStepNonce] = useState(0);

  const steps: Array<{ id: VolumeStep; label: string; formula: string }> = [
    { id: 'row', label: '① 铺一行 3 块', formula: '1 行 = 3 cm³' },
    { id: 'base', label: '② 铺满底面 3×2=6 块', formula: '底面 3 × 2 = 6 cm³' },
    { id: 'full', label: '③ 叠第 2 层 6×2=12 块', formula: '长方体体积 = 3 × 2 × 2 = 12 cm³' },
    { id: 'hover', label: '🔍 双层悬浮透视', formula: '上层 6 块 + 下层 6 块 = 12 cm³' },
  ];

  const activeInfo = steps.find((s) => s.id === step) ?? steps[2];

  const selectStep = (s: VolumeStep) => {
    setStep(s);
    setStepNonce((n) => n + 1);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7 }}>
        {steps.map((s) => {
          const active = step === s.id;
          return (
            <button
              key={s.id}
              type="button"
              data-testid={`case1b-btn-${s.id}`}
              onClick={() => selectStep(s.id)}
              style={{
                border: active ? '1.5px solid #d97706' : '1px solid #cbd5e1',
                background: active
                  ? 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)'
                  : '#ffffff',
                color: active ? '#ffffff' : '#334155',
                borderRadius: 10,
                padding: '7px 11px',
                fontSize: 12.5,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                boxShadow: active ? '0 4px 12px rgba(217, 119, 6, 0.28)' : 'none',
              }}
            >
              {s.label}
            </button>
          );
        })}
      </div>

      <div
        style={{
          position: 'relative',
          width: '100%',
          height: 390,
          borderRadius: 16,
          overflow: 'hidden',
          border: '1.5px solid #fcd34d',
          background: '#f8f1e7',
        }}
      >
        <SpatialCanvasBoundary resetKey={`1b-${step}-${stepNonce}`}>
          <Canvas
            shadows
            dpr={[1, 2]}
            camera={{ position: [3.9, 3.0, 4.3], fov: 36 }}
            gl={{
              antialias: true,
              toneMapping: THREE.ACESFilmicToneMapping,
              toneMappingExposure: 1.06,
            }}
          >
            <PixarStudioLights />
            <VolumePrismInteractive step={step} stepNonce={stepNonce} />
            <OrbitControls
              enableDamping
              dampingFactor={0.07}
              target={[0, 0.88, 0]}
              minDistance={3.0}
              maxDistance={12}
              maxPolarAngle={Math.PI / 2 - 0.04}
            />
          </Canvas>
        </SpatialCanvasBoundary>

        <div
          style={{
            position: 'absolute',
            left: 12,
            bottom: 12,
            background: 'rgba(255, 255, 255, 0.94)',
            border: '1.5px solid #f59e0b',
            borderRadius: 12,
            padding: '7px 12px',
            fontSize: 12.5,
            fontWeight: 900,
            color: '#92400e',
            boxShadow: '0 8px 18px rgba(15, 23, 42, 0.12)',
          }}
        >
          🧊 {activeInfo.formula}
        </div>
      </div>
    </div>
  );
};
