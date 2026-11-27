import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { ContactShadows, Environment, Lightformer, OrbitControls, useGLTF } from '@react-three/drei';
import * as THREE from 'three';

// Force local Draco WASM decoder from /public/draco/ (zero external gstatic CDN dependency)
useGLTF.setDecoderPath('/draco/');

/* ============================================================================
 * 1. Benchmark Scene Registry (5 Real Blender Headless Draco GLB Assets)
 * ============================================================================ */

export type StudioCompareSceneId =
  | 'p1_apples_3plus2'
  | 'p2_blocks_3view'
  | 'p3_pie_fraction'
  | 'p4_scale_equiv'
  | 'p5_volume_3x2x2';

export interface StudioCompareSceneSpec {
  id: StudioCompareSceneId;
  gradeLabel: string;
  shortLabel: string;
  title: string;
  formula: string;
  glbUrl: string;
  glbSizeKB: number;
  buildExportMs: number;
  legacyCaption: string;
  pixarCaption: string;
  cameraPos: [number, number, number];
  legacyCameraPos: [number, number, number];
}

export const STUDIO_COMPARE_SCENES: readonly StudioCompareSceneSpec[] = [
  {
    id: 'p1_apples_3plus2',
    gradeLabel: '1 年级',
    shortLabel: '1年级 苹果 3+2',
    title: '黏土苹果计数：3 + 2 = 5',
    formula: '3 + 2 = 5',
    glbUrl: '/models/pixar_bench/p1_apples_3plus2.glb',
    glbSizeKB: 98.6,
    buildExportMs: 318,
    legacyCaption: 'sphereGeometry + cylinderGeometry 硬边拼装 · 匀速线性落位 · 冷灰平光',
    pixarCaption: 'Blender 细分光滑黏土苹果 + Clearcoat 萌眼腮红 · 弹簧过冲落地挤压拉伸',
    cameraPos: [0, 2.35, 5.4],
    legacyCameraPos: [0, 2.35, 5.4],
  },
  {
    id: 'p2_blocks_3view',
    gradeLabel: '2 年级',
    shortLabel: '2年级 积木 6 块',
    title: '圆角木积木三视图（共 6 块）',
    formula: '共 6 块木积木',
    glbUrl: '/models/pixar_bench/p2_blocks_3view.glb',
    glbSizeKB: 20.9,
    buildExportMs: 112,
    legacyCaption: '锐利直角 boxGeometry 塑料感方块 · 无倒角高光 · 匀速位移',
    pixarCaption: 'Blender Bevel 圆角实木 + 萌脸主积木 · 柔光棚倒角光泽 + 逐块弹落',
    cameraPos: [3.6, 2.9, 4.1],
    legacyCameraPos: [3.6, 2.9, 4.1],
  },
  {
    id: 'p3_pie_fraction',
    gradeLabel: '3 年级',
    shortLabel: '3年级 派 3/4',
    title: '草莓奶油派分数切分：3/4',
    formula: '3/4（移出 1/4）',
    glbUrl: '/models/pixar_bench/p3_pie_fraction.glb',
    glbSizeKB: 19.5,
    buildExportMs: 145,
    legacyCaption: 'cylinderGeometry 扇形柱 + 硬色小球 · 无派皮质感与柔和投影',
    pixarCaption: '酥脆烤派皮 + 草莓果酱 + 柔光奶油球 · 1/4 块弹性滑出突出 3/4',
    cameraPos: [2.8, 3.6, 4.0],
    legacyCameraPos: [2.8, 3.6, 4.0],
  },
  {
    id: 'p4_scale_equiv',
    gradeLabel: '4 年级',
    shortLabel: '4年级 天平 1=3',
    title: '等量代换天平：1 西瓜 = 3 橙子',
    formula: '1 西瓜 = 3 橙子',
    glbUrl: '/models/pixar_bench/p4_scale_equiv.glb',
    glbSizeKB: 65.0,
    buildExportMs: 246,
    legacyCaption: '基础方块横梁 + 单色绿/橙球 · 无黄铜木质区分 · 生硬落位',
    pixarCaption: '温润木质天平 + 黄铜托盘 + 萌系西瓜/3 橙子 · 依次弹落平衡呼吸',
    cameraPos: [0, 2.55, 5.75],
    legacyCameraPos: [0, 2.55, 5.75],
  },
  {
    id: 'p5_volume_3x2x2',
    gradeLabel: '5 年级',
    shortLabel: '5年级 体积 12',
    title: '透明亚克力分层体积块：3×2×2 = 12',
    formula: '3 × 2 × 2 = 12',
    glbUrl: '/models/pixar_bench/p5_volume_3x2x2.glb',
    glbSizeKB: 12.8,
    buildExportMs: 70,
    legacyCaption: '锐边立方体堆叠 + 普通半透明外壳 · 边界发灰层次偏平',
    pixarCaption: '清透亚克力外壳（Clearcoat 0.8）+ 双层圆角糖果块分层弹落组装',
    cameraPos: [3.7, 2.9, 4.2],
    legacyCameraPos: [3.7, 2.9, 4.2],
  },
];

/* ============================================================================
 * 2. Pure Animation & GLB Helpers (Spring Overshoot + Squash & Stretch)
 * ============================================================================ */

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Pixar-style spring drop + volume-preserving squash-and-stretch + gentle breathing.
 */
function evaluatePixarSpring(
  elapsed: number,
  delay: number,
  dropHeight: number,
  phase: number,
  enableBreathe = true
): { offsetY: number; scaleX: number; scaleY: number; scaleZ: number } {
  const localT = elapsed - delay;
  if (localT <= 0) {
    return { offsetY: dropHeight, scaleX: 0.001, scaleY: 0.001, scaleZ: 0.001 };
  }

  const dropDur = 0.34;
  if (localT < dropDur) {
    const u = localT / dropDur;
    // Accelerating gravity drop with slight vertical stretch mid-air
    const fallProgress = u * u * (2.2 - 1.2 * u);
    const offsetY = dropHeight * Math.max(0, 1 - fallProgress);
    const appear = clamp01(u * 2.4);
    const stretchY = appear * (1 + 0.14 * Math.sin(u * Math.PI));
    const xz = appear / Math.sqrt(Math.max(0.4, 1 + 0.14 * Math.sin(u * Math.PI)));
    return { offsetY, scaleX: xz, scaleY: stretchY, scaleZ: xz };
  }

  const tAfter = localT - dropDur;
  // Volume-preserving landing squash (dips ~0.80 -> rebounds ~1.07 -> settles at 1.0)
  const damp = Math.exp(-6.0 * tAfter);
  const squashWave = -0.22 * damp * Math.sin(tAfter * 17.0 + 0.35);
  const reboundHop = Math.max(0, Math.sin(tAfter * 11.5)) * Math.exp(-6.8 * tAfter) * 0.14;

  // Slow organic Pixar breathing once settled
  const breatheBlend = clamp01((tAfter - 0.35) / 0.5);
  const breatheWave = enableBreathe ? 0.018 * breatheBlend * Math.sin(elapsed * 2.2 + phase) : 0;
  const floatWave = enableBreathe ? 0.016 * breatheBlend * Math.sin(elapsed * 2.2 + phase) : 0;

  const scaleY = Math.max(0.72, 1 + squashWave + breatheWave);
  const scaleXZ = 1 / Math.sqrt(scaleY);

  return {
    offsetY: reboundHop + floatWave,
    scaleX: scaleXZ,
    scaleY,
    scaleZ: scaleXZ,
  };
}

/**
 * Detects giant studio floor planes inside exported Blender GLBs by either node name or material name.
 */
export function isFloorGlbObject(obj: THREE.Object3D): boolean {
  const n = (obj.name || '').trim();
  if (/floor/i.test(n) || /^plane(\.\d+)?$/i.test(n)) {
    return true;
  }
  const mesh = obj as THREE.Mesh;
  if (mesh.isMesh && mesh.material) {
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    if (mats.some((m) => /floor/i.test(m?.name || ''))) {
      return true;
    }
  }
  return false;
}

function getPrimaryMaterialName(obj: THREE.Object3D): string {
  const mesh = obj as THREE.Mesh;
  if (mesh.isMesh && mesh.material) {
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    return mat?.name || '';
  }
  return '';
}

/* ============================================================================
 * 3. Left Canvas: Legacy Popbook Primitive Procedural Scenes (Linear Lerp)
 * ============================================================================ */

interface LegacySceneProps {
  sceneId: StudioCompareSceneId;
  replaySeq: number;
}

const LegacyApplesScene: React.FC<{ replaySeq: number }> = ({ replaySeq }) => {
  const startTimeRef = useRef<number | null>(null);
  const itemRefs = useRef<Array<THREE.Group | null>>([]);
  const apples = useMemo(
    () => [
      { x: -1.4, color: '#dc2626', delay: 0.0 },
      { x: -0.7, color: '#dc2626', delay: 0.25 },
      { x: 0.0, color: '#dc2626', delay: 0.5 },
      { x: 0.85, color: '#ef4444', delay: 0.9 },
      { x: 1.55, color: '#ef4444', delay: 1.15 },
    ],
    []
  );

  useEffect(() => {
    startTimeRef.current = null;
  }, [replaySeq]);

  useFrame(({ clock }) => {
    if (startTimeRef.current === null) startTimeRef.current = clock.elapsedTime;
    const elapsed = clock.elapsedTime - startTimeRef.current;
    apples.forEach((a, i) => {
      const grp = itemRefs.current[i];
      if (!grp) return;
      // Legacy linear lerp slide with zero bounce/squash
      const t = clamp01((elapsed - a.delay) / 0.55);
      grp.position.set(a.x, 0.48 + (1 - t) * 1.15, 0);
      grp.scale.setScalar(t > 0.01 ? 1 : 0.001);
    });
  });

  return (
    <group>
      {/* Hard-edged flat wooden board */}
      <mesh position={[0.08, 0.09, 0]}>
        <boxGeometry args={[4.1, 0.18, 1.35]} />
        <meshStandardMaterial color="#b48352" roughness={0.85} />
      </mesh>
      {apples.map((a, idx) => (
        <group
          key={idx}
          ref={(el) => {
            itemRefs.current[idx] = el;
          }}
          position={[a.x, 0.48, 0]}
        >
          <mesh>
            <sphereGeometry args={[0.31, 16, 12]} />
            <meshStandardMaterial color={a.color} roughness={0.75} />
          </mesh>
          <mesh position={[0, 0.34, 0]}>
            <cylinderGeometry args={[0.03, 0.03, 0.16, 8]} />
            <meshStandardMaterial color="#6b3e1e" roughness={0.9} />
          </mesh>
          <mesh position={[0.1, 0.36, 0]} rotation={[0, 0, -0.4]}>
            <boxGeometry args={[0.16, 0.04, 0.08]} />
            <meshStandardMaterial color="#22c55e" roughness={0.8} />
          </mesh>
        </group>
      ))}
    </group>
  );
};

const LegacyBlocksScene: React.FC<{ replaySeq: number }> = ({ replaySeq }) => {
  const startTimeRef = useRef<number | null>(null);
  const blockRefs = useRef<Array<THREE.Mesh | null>>([]);
  // Exact 6 hard-edged cubes in matching 3-view stepped cluster
  const blocks = useMemo(
    () => [
      { pos: [-0.72, 0.46, 0.36] as [number, number, number], color: '#3b82f6', delay: 0.05 },
      { pos: [0.0, 0.46, 0.36] as [number, number, number], color: '#f59e0b', delay: 0.2 },
      { pos: [0.72, 0.46, 0.36] as [number, number, number], color: '#10b981', delay: 0.35 },
      { pos: [-0.72, 0.46, -0.36] as [number, number, number], color: '#ef4444', delay: 0.5 },
      { pos: [-0.72, 1.18, 0.36] as [number, number, number], color: '#8b5cf6', delay: 0.72 },
      { pos: [0.0, 1.18, 0.36] as [number, number, number], color: '#ec4899', delay: 0.9 },
    ],
    []
  );

  useEffect(() => {
    startTimeRef.current = null;
  }, [replaySeq]);

  useFrame(({ clock }) => {
    if (startTimeRef.current === null) startTimeRef.current = clock.elapsedTime;
    const elapsed = clock.elapsedTime - startTimeRef.current;
    blocks.forEach((b, i) => {
      const m = blockRefs.current[i];
      if (!m) return;
      const t = clamp01((elapsed - b.delay) / 0.45);
      m.position.set(b.pos[0], b.pos[1] + (1 - t) * 1.1, b.pos[2]);
      m.scale.setScalar(t > 0.01 ? 1 : 0.001);
    });
  });

  return (
    <group>
      <mesh position={[0, 0.05, 0]}>
        <boxGeometry args={[2.8, 0.1, 2.0]} />
        <meshStandardMaterial color="#cbd5e1" roughness={0.9} />
      </mesh>
      {blocks.map((b, idx) => (
        <mesh
          key={idx}
          ref={(el) => {
            blockRefs.current[idx] = el;
          }}
          position={b.pos}
        >
          <boxGeometry args={[0.7, 0.7, 0.7]} />
          <meshStandardMaterial color={b.color} roughness={0.8} />
        </mesh>
      ))}
    </group>
  );
};

const LegacyPieScene: React.FC<{ replaySeq: number }> = ({ replaySeq }) => {
  const startTimeRef = useRef<number | null>(null);
  const detachedRef = useRef<THREE.Group | null>(null);

  useEffect(() => {
    startTimeRef.current = null;
  }, [replaySeq]);

  useFrame(({ clock }) => {
    if (startTimeRef.current === null) startTimeRef.current = clock.elapsedTime;
    const elapsed = clock.elapsedTime - startTimeRef.current;
    const t = clamp01((elapsed - 0.35) / 0.8);
    if (detachedRef.current) {
      detachedRef.current.position.set(t * 0.48, 0, -t * 0.48);
    }
  });

  const wedges = [
    { startAngle: 0, detached: true, color: '#e11d48', creamPos: [0.55, 0.56, -0.55] as [number, number, number] },
    { startAngle: Math.PI / 2, detached: false, color: '#fb7185', creamPos: [0.55, 0.56, 0.55] as [number, number, number] },
    { startAngle: Math.PI, detached: false, color: '#fb7185', creamPos: [-0.55, 0.56, 0.55] as [number, number, number] },
    { startAngle: (Math.PI * 3) / 2, detached: false, color: '#fb7185', creamPos: [-0.55, 0.56, -0.55] as [number, number, number] },
  ];

  return (
    <group>
      {/* Flat basic plate */}
      <mesh position={[0, 0.05, 0]}>
        <cylinderGeometry args={[1.65, 1.5, 0.1, 24]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.85} />
      </mesh>
      {wedges.map((w, i) => {
        const content = (
          <group>
            <mesh position={[0, 0.3, 0]}>
              <cylinderGeometry args={[1.25, 1.25, 0.38, 16, 1, false, w.startAngle, Math.PI / 2 - 0.04]} />
              <meshStandardMaterial color={w.color} roughness={0.8} />
            </mesh>
            <mesh position={w.creamPos}>
              <sphereGeometry args={[0.16, 12, 10]} />
              <meshStandardMaterial color="#ffffff" roughness={0.85} />
            </mesh>
          </group>
        );
        if (w.detached) {
          return (
            <group key={i} ref={detachedRef}>
              {content}
            </group>
          );
        }
        return <group key={i}>{content}</group>;
      })}
    </group>
  );
};

const LegacyScaleScene: React.FC<{ replaySeq: number }> = ({ replaySeq }) => {
  const startTimeRef = useRef<number | null>(null);
  const melonRef = useRef<THREE.Mesh | null>(null);
  const orangeRefs = useRef<Array<THREE.Mesh | null>>([]);
  const oranges = useMemo(
    () => [
      { pos: [1.1, 1.5, -0.08] as [number, number, number], delay: 0.45 },
      { pos: [1.62, 1.5, -0.08] as [number, number, number], delay: 0.72 },
      { pos: [1.36, 1.9, 0.08] as [number, number, number], delay: 1.0 },
    ],
    []
  );

  useEffect(() => {
    startTimeRef.current = null;
  }, [replaySeq]);

  useFrame(({ clock }) => {
    if (startTimeRef.current === null) startTimeRef.current = clock.elapsedTime;
    const elapsed = clock.elapsedTime - startTimeRef.current;
    if (melonRef.current) {
      const t = clamp01((elapsed - 0.15) / 0.5);
      melonRef.current.position.set(-1.36, 1.68 + (1 - t) * 0.9, 0);
      melonRef.current.scale.setScalar(t > 0.01 ? 1 : 0.001);
    }
    oranges.forEach((o, i) => {
      const m = orangeRefs.current[i];
      if (!m) return;
      const t = clamp01((elapsed - o.delay) / 0.45);
      m.position.set(o.pos[0], o.pos[1] + (1 - t) * 0.85, o.pos[2]);
      m.scale.setScalar(t > 0.01 ? 1 : 0.001);
    });
  });

  return (
    <group>
      {/* Stand base */}
      <mesh position={[0, 0.1, 0]}>
        <boxGeometry args={[1.6, 0.2, 0.9]} />
        <meshStandardMaterial color="#8b5a2b" roughness={0.88} />
      </mesh>
      {/* Vertical pillar */}
      <mesh position={[0, 0.7, 0]}>
        <cylinderGeometry args={[0.1, 0.13, 1.05, 12]} />
        <meshStandardMaterial color="#ca8a04" roughness={0.7} />
      </mesh>
      {/* Horizontal beam */}
      <mesh position={[0, 1.2, 0]}>
        <boxGeometry args={[3.2, 0.14, 0.24]} />
        <meshStandardMaterial color="#92400e" roughness={0.85} />
      </mesh>
      {/* Left & Right pans */}
      <mesh position={[-1.36, 1.28, 0]}>
        <cylinderGeometry args={[0.56, 0.5, 0.08, 16]} />
        <meshStandardMaterial color="#d97706" roughness={0.65} />
      </mesh>
      <mesh position={[1.36, 1.28, 0]}>
        <cylinderGeometry args={[0.56, 0.5, 0.08, 16]} />
        <meshStandardMaterial color="#d97706" roughness={0.65} />
      </mesh>
      {/* 1 Plain Watermelon */}
      <mesh ref={melonRef} position={[-1.36, 1.68, 0]}>
        <sphereGeometry args={[0.42, 16, 12]} />
        <meshStandardMaterial color="#15803d" roughness={0.8} />
      </mesh>
      {/* 3 Plain Oranges */}
      {oranges.map((o, idx) => (
        <mesh
          key={idx}
          ref={(el) => {
            orangeRefs.current[idx] = el;
          }}
          position={o.pos}
        >
          <sphereGeometry args={[0.22, 14, 10]} />
          <meshStandardMaterial color="#f97316" roughness={0.8} />
        </mesh>
      ))}
    </group>
  );
};

const LegacyVolumeScene: React.FC<{ replaySeq: number }> = ({ replaySeq }) => {
  const startTimeRef = useRef<number | null>(null);
  const cubeRefs = useRef<Array<THREE.Mesh | null>>([]);
  // Exact 3 x 2 x 2 = 12 plain sharp cubes
  const cubes = useMemo(() => {
    const list: Array<{ pos: [number, number, number]; color: string; delay: number }> = [];
    let idx = 0;
    for (let y = 0; y < 2; y += 1) {
      for (let z = 0; z < 2; z += 1) {
        for (let x = 0; x < 3; x += 1) {
          list.push({
            pos: [(x - 1) * 0.72, 0.4 + y * 0.72, (z - 0.5) * 0.72],
            color: y === 0 ? '#38bdf8' : '#fb923c',
            delay: y * 0.55 + (idx % 6) * 0.08,
          });
          idx += 1;
        }
      }
    }
    return list;
  }, []);

  useEffect(() => {
    startTimeRef.current = null;
  }, [replaySeq]);

  useFrame(({ clock }) => {
    if (startTimeRef.current === null) startTimeRef.current = clock.elapsedTime;
    const elapsed = clock.elapsedTime - startTimeRef.current;
    cubes.forEach((c, i) => {
      const m = cubeRefs.current[i];
      if (!m) return;
      const t = clamp01((elapsed - c.delay) / 0.4);
      m.position.set(c.pos[0], c.pos[1] + (1 - t) * 1.0, c.pos[2]);
      m.scale.setScalar(t > 0.01 ? 1 : 0.001);
    });
  });

  return (
    <group>
      {cubes.map((c, idx) => (
        <mesh
          key={idx}
          ref={(el) => {
            cubeRefs.current[idx] = el;
          }}
          position={c.pos}
        >
          <boxGeometry args={[0.66, 0.66, 0.66]} />
          <meshStandardMaterial color={c.color} roughness={0.78} />
        </mesh>
      ))}
      {/* Basic flat translucent box shell */}
      <mesh position={[0, 0.76, 0]} renderOrder={2}>
        <boxGeometry args={[2.28, 1.54, 1.56]} />
        <meshStandardMaterial
          color="#bae6fd"
          transparent
          opacity={0.2}
          depthWrite={false}
          roughness={0.5}
        />
      </mesh>
    </group>
  );
};

const LegacyProblemScene: React.FC<LegacySceneProps> = ({ sceneId, replaySeq }) => {
  return (
    <group>
      {/* Flat matte legacy floor (no ContactShadows, no Environment) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]}>
        <planeGeometry args={[18, 18]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.96} />
      </mesh>
      {sceneId === 'p1_apples_3plus2' && <LegacyApplesScene replaySeq={replaySeq} />}
      {sceneId === 'p2_blocks_3view' && <LegacyBlocksScene replaySeq={replaySeq} />}
      {sceneId === 'p3_pie_fraction' && <LegacyPieScene replaySeq={replaySeq} />}
      {sceneId === 'p4_scale_equiv' && <LegacyScaleScene replaySeq={replaySeq} />}
      {sceneId === 'p5_volume_3x2x2' && <LegacyVolumeScene replaySeq={replaySeq} />}
    </group>
  );
};

/* ============================================================================
 * 4. Right Canvas: Blender Pixar Clay Draco GLB + Softbox Studio + Spring FX
 * ============================================================================ */

interface AnimatedChildSpec {
  obj: THREE.Object3D;
  basePos: THREE.Vector3;
  baseScale: THREE.Vector3;
  delay: number;
  dropHeight: number;
  phase: number;
  mode: 'drop_squash' | 'slide_out' | 'static_breathe';
  slideFromOffset?: THREE.Vector3;
}

interface PixarGlbStageModelProps {
  spec: StudioCompareSceneSpec;
  replaySeq: number;
  onBoundsReady?: (centerY: number) => void;
}

const PixarGlbStageModel: React.FC<PixarGlbStageModelProps> = ({
  spec,
  replaySeq,
  onBoundsReady,
}) => {
  const gltf = useGLTF(spec.glbUrl, '/draco/');
  const startTimeRef = useRef<number | null>(null);

  // Clone scene safely, hide giant Blender Floor plane, polish transparent Acrylic, and compute visible Box3
  const prepared = useMemo(() => {
    const cloned = gltf.scene.clone(true);

    cloned.traverse((child) => {
      if (isFloorGlbObject(child)) {
        child.visible = false;
        return;
      }
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) {
        const matName = getPrimaryMaterialName(mesh);
        const isAcrylic = /acrylic/i.test(matName);
        if (isAcrylic && mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mats.forEach((m) => {
            m.transparent = true;
            m.depthWrite = false;
          });
          mesh.castShadow = false;
          mesh.receiveShadow = false;
          mesh.renderOrder = 2;
        } else {
          mesh.castShadow = true;
          mesh.receiveShadow = true;
        }
      }
    });

    cloned.updateMatrixWorld(true);

    // Measure bounding box strictly across VISIBLE (non-Floor) meshes so tall scenes like p4 never clip!
    const box = new THREE.Box3();
    const meshBox = new THREE.Box3();
    cloned.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh && mesh.visible) {
        meshBox.setFromObject(mesh);
        if (!meshBox.isEmpty()) {
          box.union(meshBox);
        }
      }
    });

    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    if (!box.isEmpty()) {
      box.getSize(size);
      box.getCenter(center);
    } else {
      size.set(3, 2, 3);
      center.set(0, 1, 0);
    }

    // Weight vertical height slightly higher so tall scenes (e.g. p4 scale + watermelon + top orange) fit with clean headroom
    const weightedMaxSpan = Math.max(size.x, size.y * 1.18, size.z, 0.5);
    const targetSpan = spec.id === 'p4_scale_equiv' ? 3.25 : 3.45;
    const normScale = targetSpan / weightedMaxSpan;

    const offset: [number, number, number] = [
      -center.x * normScale,
      -box.min.y * normScale,
      -center.z * normScale,
    ];
    const normalizedHeight = size.y * normScale;

    // Build per-scene choreography targets directly from real Blender top-level children
    const animatedChildren: AnimatedChildSpec[] = [];
    const visibleRoots = cloned.children.filter((c) => c.visible);

    visibleRoots.forEach((child, idx) => {
      const matName = getPrimaryMaterialName(child);
      const name = child.name || '';
      const basePos = child.position.clone();
      const baseScale = child.scale.clone();

      if (spec.id === 'p1_apples_3plus2') {
        if (/wood/i.test(matName)) return;
        const isSecondGroup = /red2/i.test(matName) || basePos.x > 0.3;
        const groupRank = isSecondGroup ? (basePos.x > 1.3 ? 1 : 0) : idx;
        animatedChildren.push({
          obj: child,
          basePos,
          baseScale,
          delay: isSecondGroup ? 0.72 + groupRank * 0.18 : 0.08 + Math.min(2, groupRank) * 0.15,
          dropHeight: 1.05,
          phase: idx * 0.9,
          mode: 'drop_squash',
        });
      } else if (spec.id === 'p2_blocks_3view') {
        if (/gridbase/i.test(matName)) return;
        animatedChildren.push({
          obj: child,
          basePos,
          baseScale,
          delay: 0.06 + idx * 0.12,
          dropHeight: 0.95,
          phase: idx * 0.7,
          mode: 'drop_squash',
        });
      } else if (spec.id === 'p3_pie_fraction') {
        if (/plate/i.test(matName)) return;
        const isDetachedSlice = name === 'Slice_0' || (name === 'Sphere' && basePos.x > 0.5 && basePos.z < -0.5);
        if (isDetachedSlice) {
          animatedChildren.push({
            obj: child,
            basePos,
            baseScale,
            delay: 0.56,
            dropHeight: 0.0,
            phase: 1.4,
            mode: 'slide_out',
            slideFromOffset: new THREE.Vector3(-0.34, 0, 0.34),
          });
        } else {
          animatedChildren.push({
            obj: child,
            basePos,
            baseScale,
            delay: 0.06 + (idx % 4) * 0.08,
            dropHeight: 0.65,
            phase: idx * 0.65,
            mode: 'drop_squash',
          });
        }
      } else if (spec.id === 'p4_scale_equiv') {
        if (/melon/i.test(matName)) {
          animatedChildren.push({
            obj: child,
            basePos,
            baseScale,
            delay: 0.2,
            dropHeight: 0.9,
            phase: 0.2,
            mode: 'drop_squash',
          });
        } else if (/orange/i.test(matName)) {
          const order = basePos.y > 2.05 ? 2 : basePos.x > 1.65 ? 1 : 0;
          animatedChildren.push({
            obj: child,
            basePos,
            baseScale,
            delay: 0.58 + order * 0.18,
            dropHeight: 0.85,
            phase: 1.0 + order * 0.8,
            mode: 'drop_squash',
          });
        }
      } else if (spec.id === 'p5_volume_3x2x2') {
        if (/acrylic/i.test(matName)) {
          animatedChildren.push({
            obj: child,
            basePos,
            baseScale,
            delay: 0.0,
            dropHeight: 0.0,
            phase: 0,
            mode: 'static_breathe',
          });
        } else {
          const isLayer2 = /layer2/i.test(matName);
          const localIdx = idx % 6;
          animatedChildren.push({
            obj: child,
            basePos,
            baseScale,
            delay: (isLayer2 ? 0.64 : 0.05) + localIdx * 0.075,
            dropHeight: 0.9,
            phase: idx * 0.55,
            mode: 'drop_squash',
          });
        }
      }
    });

    return {
      cloned,
      normScale,
      offset,
      normalizedHeight,
      animatedChildren,
    };
  }, [gltf.scene, spec.id]);

  useEffect(() => {
    onBoundsReady?.(prepared.normalizedHeight * 0.44);
  }, [prepared.normalizedHeight, onBoundsReady]);

  useEffect(() => {
    startTimeRef.current = null;
  }, [replaySeq, spec.id]);

  useFrame(({ clock }) => {
    if (startTimeRef.current === null) {
      startTimeRef.current = clock.elapsedTime;
    }
    const elapsed = clock.elapsedTime - startTimeRef.current;

    for (let i = 0; i < prepared.animatedChildren.length; i += 1) {
      const item = prepared.animatedChildren[i];
      if (item.mode === 'drop_squash') {
        const fx = evaluatePixarSpring(elapsed, item.delay, item.dropHeight, item.phase, true);
        item.obj.position.set(
          item.basePos.x,
          item.basePos.y + fx.offsetY,
          item.basePos.z
        );
        item.obj.scale.set(
          item.baseScale.x * fx.scaleX,
          item.baseScale.y * fx.scaleY,
          item.baseScale.z * fx.scaleZ
        );
      } else if (item.mode === 'slide_out' && item.slideFromOffset) {
        const t = elapsed - item.delay;
        if (t <= 0) {
          item.obj.position.copy(item.basePos).add(item.slideFromOffset);
          item.obj.scale.copy(item.baseScale);
        } else {
          // Spring overshoot slide-out to visually showcase detached 1/4 slice
          const spring = 1 - Math.exp(-5.4 * t) * Math.cos(t * 10.5);
          const remain = 1 - spring;
          const hover = 0.025 * clamp01(t / 0.5) * Math.sin(elapsed * 2.3 + item.phase);
          item.obj.position.set(
            item.basePos.x + item.slideFromOffset.x * remain,
            item.basePos.y + hover,
            item.basePos.z + item.slideFromOffset.z * remain
          );
          const popScale = 1 + 0.08 * Math.exp(-5.5 * t) * Math.sin(t * 14.0);
          item.obj.scale.set(
            item.baseScale.x * popScale,
            item.baseScale.y / Math.sqrt(Math.max(0.7, popScale)),
            item.baseScale.z * popScale
          );
        }
      } else if (item.mode === 'static_breathe') {
        const appear = clamp01(elapsed / 0.45);
        const s = 0.96 + 0.04 * appear;
        item.obj.scale.set(item.baseScale.x * s, item.baseScale.y * s, item.baseScale.z * s);
      }
    }
  });

  return (
    <group position={prepared.offset} scale={prepared.normScale}>
      <primitive object={prepared.cloned} />
    </group>
  );
};

const StudioLoadingPlaceholder: React.FC = () => {
  const meshRef = useRef<THREE.Mesh | null>(null);
  useFrame(({ clock }) => {
    if (meshRef.current) {
      meshRef.current.rotation.y = clock.elapsedTime * 1.4;
      const s = 0.95 + 0.08 * Math.sin(clock.elapsedTime * 3.5);
      meshRef.current.scale.setScalar(s);
    }
  });
  return (
    <mesh ref={meshRef} position={[0, 1.0, 0]}>
      <octahedronGeometry args={[0.45, 0]} />
      <meshStandardMaterial color="#f59e0b" roughness={0.35} />
    </mesh>
  );
};

class StudioCanvasErrorBoundary extends React.Component<
  { children: React.ReactNode; resetKey: string; label?: string },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode; resetKey: string; label?: string }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : '3D 画布渲染异常',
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
            padding: 20,
            color: '#9a3412',
            background: '#fff7ed',
            textAlign: 'center',
            fontSize: 13,
            fontWeight: 700,
          }}
        >
          <div>⚠️ {this.props.label || '3D 画布'} 加载异常</div>
          <div style={{ fontSize: 11.5, color: '#78716c', fontWeight: 500 }}>
            {this.state.message}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ============================================================================
 * 5. Main Responsive StudioCompareLab Page (Desktop Side-by-Side / Mobile Stack)
 * ============================================================================ */

export interface StudioCompareLabProps {
  onBackToHome: () => void;
  onOpenModeShowcase?: () => void;
  initialSceneId?: StudioCompareSceneId;
}

export const StudioCompareLab: React.FC<StudioCompareLabProps> = ({
  onBackToHome,
  onOpenModeShowcase,
  initialSceneId = 'p1_apples_3plus2',
}) => {
  const [activeId, setActiveId] = useState<StudioCompareSceneId>(initialSceneId);
  const [replaySeq, setReplaySeq] = useState<number>(0);
  const [pixarTargetY, setPixarTargetY] = useState<number>(0.9);

  const activeSpec = useMemo(
    () => STUDIO_COMPARE_SCENES.find((s) => s.id === activeId) ?? STUDIO_COMPARE_SCENES[0],
    [activeId]
  );

  const totalSizeKB = useMemo(
    () =>
      STUDIO_COMPARE_SCENES.reduce((acc, item) => acc + item.glbSizeKB, 0).toFixed(1),
    []
  );

  const handleSelectScene = (id: StudioCompareSceneId) => {
    setActiveId(id);
    setReplaySeq((n) => n + 1);
  };

  return (
    <div
      data-testid="studio-compare-lab"
      style={{
        minHeight: '100dvh',
        background: 'linear-gradient(180deg, #f8fafc 0%, #f1f5f9 100%)',
        color: '#0f172a',
        padding: '16px 16px 28px',
      }}
    >
      <div
        style={{
          maxWidth: 1320,
          margin: '0 auto',
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        {/* Top Navigation & Title Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            background: '#ffffff',
            borderRadius: 16,
            padding: '12px 16px',
            border: '1px solid #e2e8f0',
            boxShadow: '0 4px 16px rgba(15, 23, 42, 0.05)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              data-testid="studio-compare-back-btn"
              onClick={onBackToHome}
              style={{
                border: '1px solid #cbd5e1',
                background: '#ffffff',
                color: '#0f172a',
                borderRadius: 10,
                padding: '7px 12px',
                fontSize: 13,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                whiteSpace: 'nowrap',
              }}
            >
              ← 返回首页
            </button>
            <div>
              <div style={{ fontSize: 16, fontWeight: 900, color: '#0f172a', lineHeight: 1.3 }}>
                🎬 Popbook 3D 渲染实景对比实验室
              </div>
              <div style={{ fontSize: 12, color: '#475569', fontWeight: 600 }}>
                旧版代码积木默认灯光 vs 新版 Blender 皮克斯黏土 Draco GLB + 柔光棚 + 弹簧挤压拉伸
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {onOpenModeShowcase && (
              <button
                type="button"
                data-testid="studio-compare-goto-showcase-btn"
                onClick={onOpenModeShowcase}
                style={{
                  border: '1.5px solid #6366f1',
                  background: 'linear-gradient(135deg, #eef2ff 0%, #e0e7ff 100%)',
                  color: '#3730a3',
                  borderRadius: 11,
                  padding: '8px 14px',
                  fontSize: 13,
                  fontWeight: 800,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  whiteSpace: 'nowrap',
                }}
              >
                🧭 查看 4 大分类 × 8 大标杆案例
              </button>
            )}
            <button
              type="button"
              data-testid="studio-compare-replay-btn"
              onClick={() => setReplaySeq((n) => n + 1)}
              style={{
                border: 'none',
                background: 'linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%)',
                color: '#ffffff',
                borderRadius: 11,
                padding: '9px 16px',
                fontSize: 13.5,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                boxShadow: '0 6px 16px rgba(37, 99, 235, 0.28)',
                whiteSpace: 'nowrap',
              }}
            >
              ▶ 重播动画
            </button>
          </div>
        </div>

        {/* 5 Problem Tabs */}
        <div
          role="tablist"
          aria-label="对比题型切换"
          style={{
            display: 'flex',
            gap: 8,
            flexWrap: 'wrap',
          }}
        >
          {STUDIO_COMPARE_SCENES.map((scene) => {
            const selected = scene.id === activeId;
            return (
              <button
                key={scene.id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-testid={`studio-tab-${scene.id}`}
                onClick={() => handleSelectScene(scene.id)}
                style={{
                  border: selected ? '1.5px solid #d97706' : '1px solid #cbd5e1',
                  background: selected
                    ? 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)'
                    : '#ffffff',
                  color: selected ? '#92400e' : '#334155',
                  borderRadius: 12,
                  padding: '8px 13px',
                  fontSize: 13,
                  fontWeight: 800,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  boxShadow: selected ? '0 4px 12px rgba(217, 119, 6, 0.16)' : 'none',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <span>{scene.shortLabel}</span>
                <span
                  style={{
                    fontSize: 11,
                    fontWeight: 700,
                    padding: '1px 6px',
                    borderRadius: 999,
                    background: selected ? '#fde68a' : '#f1f5f9',
                    color: selected ? '#78350f' : '#64748b',
                  }}
                >
                  {scene.glbSizeKB.toFixed(1)} KB
                </span>
              </button>
            );
          })}
        </div>

        {/* Per-Problem Real Benchmark Metrics Strip */}
        <div
          data-testid="studio-compare-metrics"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
            background: '#fffbeb',
            border: '1px solid #fcd34d',
            borderRadius: 14,
            padding: '10px 14px',
            fontSize: 12.5,
            fontWeight: 700,
            color: '#78350f',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span
              style={{
                background: '#f59e0b',
                color: '#ffffff',
                borderRadius: 999,
                padding: '2px 9px',
                fontSize: 11.5,
                fontWeight: 800,
              }}
            >
              {activeSpec.gradeLabel}
            </span>
            <span style={{ fontSize: 14, fontWeight: 900, color: '#0f172a' }}>
              {activeSpec.title}
            </span>
            <span
              style={{
                background: '#ffffff',
                border: '1px solid #fde68a',
                borderRadius: 999,
                padding: '2px 9px',
                fontSize: 11.5,
                color: '#b45309',
              }}
            >
              核心数字：{activeSpec.formula}
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12 }}>
            <span>⚡ Blender 构建+Draco 导出：<strong>{activeSpec.buildExportMs} ms</strong></span>
            <span>📦 当前 GLB：<strong>{activeSpec.glbSizeKB.toFixed(1)} KB</strong>（5 题共 {totalSizeKB} KB）</span>
            <span>🖐️ 两侧均支持 360° 拖拽旋转 / 滚轮缩放</span>
          </div>
        </div>

        {/* Side-by-Side (Desktop) / Stacked (Mobile) Real Three.js Canvases */}
        <div className="studio-compare-grid">
          {/* LEFT: Legacy Code Primitives + Default Lighting */}
          <div
            data-testid="studio-panel-legacy"
            style={{
              background: '#ffffff',
              borderRadius: 18,
              border: '1.5px solid #cbd5e1',
              overflow: 'hidden',
              boxShadow: '0 8px 24px rgba(15, 23, 42, 0.06)',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div
              style={{
                padding: '11px 14px',
                background: '#f8fafc',
                borderBottom: '1px solid #e2e8f0',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <div>
                <div style={{ fontSize: 14, fontWeight: 900, color: '#334155' }}>
                  旧版：AI 代码拼积木 + 默认灯光
                </div>
                <div style={{ fontSize: 11.5, color: '#64748b', marginTop: 2 }}>
                  {activeSpec.legacyCaption}
                </div>
              </div>
              <span
                style={{
                  background: '#e2e8f0',
                  color: '#475569',
                  borderRadius: 999,
                  padding: '3px 9px',
                  fontSize: 11,
                  fontWeight: 800,
                  whiteSpace: 'nowrap',
                }}
              >
                旧版基线
              </span>
            </div>

            <div
              className="studio-compare-canvas-box"
              style={{ position: 'relative', width: '100%', background: '#f1f5f9' }}
            >
              <StudioCanvasErrorBoundary resetKey={`legacy-${activeSpec.id}-${replaySeq}`} label="旧版 3D 画布">
                <Canvas
                  key={`legacy-${activeSpec.id}`}
                  dpr={[1, 2]}
                  camera={{ position: activeSpec.legacyCameraPos, fov: 38 }}
                  gl={{ antialias: true, toneMapping: THREE.NoToneMapping }}
                >
                  <color attach="background" args={['#f1f5f9']} />
                  <ambientLight intensity={0.88} />
                  <directionalLight position={[6, 10, 8]} intensity={0.95} />
                  <directionalLight position={[-6, 5, -5]} intensity={0.35} />
                  <LegacyProblemScene sceneId={activeSpec.id} replaySeq={replaySeq} />
                  <OrbitControls
                    enableDamping
                    dampingFactor={0.08}
                    target={[0, activeSpec.id === 'p4_scale_equiv' ? 1.15 : 0.75, 0]}
                    minDistance={2.8}
                    maxDistance={11}
                    maxPolarAngle={Math.PI / 2 - 0.04}
                  />
                </Canvas>
              </StudioCanvasErrorBoundary>
            </div>
          </div>

          {/* RIGHT: New Blender Pixar Clay Draco GLB + Softbox Studio + Spring Squash/Stretch */}
          <div
            data-testid="studio-panel-pixar"
            style={{
              background: '#ffffff',
              borderRadius: 18,
              border: '2px solid #f59e0b',
              overflow: 'hidden',
              boxShadow: '0 12px 30px rgba(217, 119, 6, 0.14)',
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            <div
              style={{
                padding: '11px 14px',
                background: 'linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)',
                borderBottom: '1px solid #fde68a',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <div>
                <div style={{ fontSize: 14, fontWeight: 900, color: '#92400e' }}>
                  ✨ 新版：Blender 皮克斯黏土 GLB + 柔光棚 + 弹簧动效
                </div>
                <div style={{ fontSize: 11.5, color: '#78350f', marginTop: 2 }}>
                  {activeSpec.pixarCaption}
                </div>
              </div>
              <span
                style={{
                  background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
                  color: '#ffffff',
                  borderRadius: 999,
                  padding: '3px 9px',
                  fontSize: 11,
                  fontWeight: 800,
                  whiteSpace: 'nowrap',
                }}
              >
                Draco · 本地解码
              </span>
            </div>

            <div
              className="studio-compare-canvas-box"
              style={{ position: 'relative', width: '100%', background: '#f8f1e7' }}
            >
              <StudioCanvasErrorBoundary resetKey={`${activeSpec.id}-${replaySeq}`} label="GLB 柔光棚">
                <Canvas
                  key={`pixar-${activeSpec.id}`}
                  shadows
                  dpr={[1, 2]}
                  camera={{ position: activeSpec.cameraPos, fov: 38 }}
                  gl={{
                    antialias: true,
                    toneMapping: THREE.ACESFilmicToneMapping,
                    toneMappingExposure: 1.06,
                  }}
                >
                  <color attach="background" args={['#f8f1e7']} />
                  <ambientLight intensity={0.28} color="#fff7ed" />
                  <directionalLight
                    position={[5.5, 9, 6]}
                    intensity={1.15}
                    color="#fff4e6"
                    castShadow
                    shadow-mapSize={[1024, 1024]}
                    shadow-bias={-0.0004}
                  />
                  <directionalLight position={[-5, 4.5, -4]} intensity={0.38} color="#dbeafe" />

                  {/* Pixar Softbox 3-Point Studio IBL (Key Warm + Cool Fill + Warm Rim) */}
                  <Environment resolution={256} frames={1}>
                    <Lightformer
                      form="rect"
                      intensity={2.4}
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

                  <Suspense fallback={<StudioLoadingPlaceholder />}>
                    <PixarGlbStageModel
                      spec={activeSpec}
                      replaySeq={replaySeq}
                      onBoundsReady={setPixarTargetY}
                    />
                  </Suspense>

                  <ContactShadows
                    position={[0, 0.002, 0]}
                    opacity={0.44}
                    scale={9.5}
                    blur={2.3}
                    far={4.8}
                    resolution={512}
                    color="#6b4f35"
                  />

                  <OrbitControls
                    enableDamping
                    dampingFactor={0.07}
                    target={[0, pixarTargetY, 0]}
                    minDistance={2.8}
                    maxDistance={11}
                    maxPolarAngle={Math.PI / 2 - 0.04}
                  />
                </Canvas>
              </StudioCanvasErrorBoundary>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default StudioCompareLab;
