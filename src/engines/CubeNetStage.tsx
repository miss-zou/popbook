import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, ThreeEvent, useFrame } from '@react-three/fiber';
import { Edges, Line } from '@react-three/drei';
import * as THREE from 'three';
import { CubeHingeNode, CubeNetStageProps, StageSpotlight } from '../core/schema';
import { FlashSquare } from './Spotlight';
import { CameraRig } from './CameraRig';
import { SpriteBadge } from './SpriteBadge';

interface HingeBranchProps {
  node: CubeHingeNode;
  foldProgress: number;
  selectedFaceId: number | null;
  oppositeFaceId: number | null;
  collidingSlotMap: Map<number, -1 | 1>;
  onSelectFace: (id: number) => void;
  spotlight?: StageSpotlight | null;
}

const HingeBranch: React.FC<HingeBranchProps> = ({
  node,
  foldProgress,
  selectedFaceId,
  oppositeFaceId,
  collidingSlotMap,
  onSelectFace,
  spotlight,
}) => {
  const [hovered, setHovered] = useState(false);
  const pulseMeshRef = useRef<THREE.Mesh>(null);

  useEffect(() => {
    return () => {
      document.body.style.cursor = 'auto';
    };
  }, []);

  const { face, attachDir, children } = node;
  const theta = foldProgress * (Math.PI / 2);

  const isSelected = selectedFaceId === face.id;
  const isOpposite = oppositeFaceId === face.id;
  const collideSlot = collidingSlotMap.get(face.id);
  const isConflictFace = collideSlot !== undefined;
  // P1-2: Early red-edge warning starting at foldProgress > 0.12; full collision badge & side-by-side split at > 0.72
  const showConflictWarning = isConflictFace && foldProgress > 0.12;
  const isColliding = isConflictFace && foldProgress > 0.72;
  const isRoot = attachDir === 'root';

  // Pulse colliding faces in red
  useFrame(({ clock }) => {
    if (!pulseMeshRef.current) return;
    if (isColliding) {
      const t = clock.getElapsedTime();
      const s = 1 + 0.025 * Math.sin(t * 8);
      pulseMeshRef.current.scale.set(s, 1, s);
    } else {
      pulseMeshRef.current.scale.set(1, 1, 1);
    }
  });

  const fillHex = isColliding
    ? '#ef4444'
    : showConflictWarning
      ? '#fee2e2'
      : isSelected
        ? '#2563eb'
        : isOpposite
          ? '#10b981'
          : hovered
            ? '#e0f2fe'
            : '#fffdf9';

  const subBadge = isColliding
    ? '重叠'
    : showConflictWarning && foldProgress > 0.45
      ? '将撞车'
      : isSelected
        ? '当前'
        : isOpposite
          ? '相对'
          : isRoot
            ? '底面'
            : undefined;

  const isSpotlighted = Boolean(spotlight?.faceIds?.includes(face.id));
  // X-ray translucency for non-selected faces when folded >= 0.85 so user can see both opposite faces simultaneously
  const hasActivePair = (selectedFaceId !== null || Boolean(spotlight?.faceIds?.length)) && foldProgress >= 0.85;
  const isHighlighted = isSelected || isOpposite || showConflictWarning || isSpotlighted;
  const tileOpacity = hasActivePair && !isHighlighted ? 0.34 : 0.96;

  // Compute exact parent-edge hinge transform and local child center offset
  let hingePos: [number, number, number] = [0, 0, 0];
  let hingeRot: [number, number, number] = [0, 0, 0];
  let childOffset: [number, number, number] = [0, 0, 0];

  if (attachDir === 'right') {
    hingePos = [0.5, 0, 0];
    hingeRot = [0, 0, theta];
    childOffset = [0.5, 0, 0];
  } else if (attachDir === 'left') {
    hingePos = [-0.5, 0, 0];
    hingeRot = [0, 0, -theta];
    childOffset = [-0.5, 0, 0];
  } else if (attachDir === 'down') {
    hingePos = [0, 0, 0.5];
    hingeRot = [-theta, 0, 0];
    childOffset = [0, 0, 0.5];
  } else if (attachDir === 'up') {
    hingePos = [0, 0, -0.5];
    hingeRot = [theta, 0, 0];
    childOffset = [0, 0, -0.5];
  }

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelectFace(face.id);
  };

  // P1-2: Separate colliding face badges side-by-side toward each face's own entry hinge so 1 & 4 never overlap!
  // For non-root faces, local -Y points strictly outward when folded 90°, spreading all 6 badges onto outer cube surfaces.
  const collisionLiftY = isColliding ? (collideSlot === 1 ? 0.022 : -0.012) : 0;
  const badgeLocalPos: [number, number, number] = useMemo(() => {
    if (!isColliding) {
      const outwardY = isRoot
        ? 0.05 * (1 - foldProgress * 0.5)
        : 0.05 * (1 - foldProgress) - 0.08 * foldProgress;
      return [0, outwardY, 0];
    }
    const pull = 0.23;
    const perp = (collideSlot ?? 1) * 0.08;
    if (attachDir === 'right') return [-pull, 0.07, perp];
    if (attachDir === 'left') return [pull, 0.07, perp];
    if (attachDir === 'down') return [perp, 0.07, -pull];
    if (attachDir === 'up') return [perp, 0.07, pull];
    return [(collideSlot ?? 1) * 0.22, 0.07, 0];
  }, [isColliding, isRoot, foldProgress, attachDir, collideSlot]);

  const innerFrameColor = showConflictWarning
    ? '#fca5a5'
    : isSelected
      ? '#93c5fd'
      : isOpposite
        ? '#6ee7b7'
        : '#cbd5e1';

  const innerFramePts: Array<[number, number, number]> = [
    [-0.38, 0, -0.38],
    [0.38, 0, -0.38],
    [0.38, 0, 0.38],
    [-0.38, 0, 0.38],
    [-0.38, 0, -0.38],
  ];

  const badgeBg = isColliding
    ? '#dc2626'
    : isSelected
      ? '#1d4ed8'
      : isOpposite
        ? '#059669'
        : '#ffffff';
  const badgeText = isColliding || isSelected || isOpposite ? '#ffffff' : '#0f172a';
  const badgeBorder = isColliding
    ? '#fef2f2'
    : showConflictWarning
      ? '#ef4444'
      : isSelected
        ? '#fde047'
        : isOpposite
          ? '#a7f3d0'
          : '#94a3b8';

  const subBg = isColliding || showConflictWarning
    ? '#b91c1c'
    : isSelected
      ? '#1e40af'
      : isOpposite
        ? '#047857'
        : '#475569';

  const faceContent = (
    <group position={childOffset}>
      {/* Square cardstock tile */}
      <mesh
        ref={pulseMeshRef}
        position={[0, collisionLiftY, 0]}
        onClick={handleClick}
        onPointerOver={(e) => {
          e.stopPropagation();
          setHovered(true);
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          setHovered(false);
          document.body.style.cursor = 'auto';
        }}
        castShadow
        receiveShadow
      >
        <boxGeometry args={[0.96, 0.024, 0.96]} />
        <meshStandardMaterial
          color={fillHex}
          roughness={0.42}
          metalness={0.04}
          transparent={tileOpacity < 0.99}
          opacity={tileOpacity}
        />
        <Edges
          threshold={15}
          lineWidth={showConflictWarning ? 2.4 : 1}
          color={
            showConflictWarning
              ? '#ef4444'
              : isSelected
                ? '#f59e0b'
                : isOpposite
                  ? '#059669'
                  : '#64748b'
          }
        />

        {/* Subtle inner decorative border on both sides */}
        <group position={[0, 0.014, 0]}>
          <Line points={innerFramePts} color={innerFrameColor} lineWidth={1.3} />
        </group>
        <group position={[0, -0.014, 0]}>
          <Line points={innerFramePts} color={innerFrameColor} lineWidth={1.3} />
        </group>
      </mesh>

      {/* Pure WebGL SpriteBadge ( Face 3 root & all 1~6 faces 100% visible & upright! ) */}
      <SpriteBadge
        variant="circle"
        text={face.label}
        subText={subBadge}
        position={badgeLocalPos}
        bgColor={badgeBg}
        textColor={badgeText}
        borderColor={badgeBorder}
        subBgColor={subBg}
        worldHeight={
          foldProgress >= 0.85 && selectedFaceId === null && !isColliding
            ? subBadge
              ? 0.42
              : 0.31
            : subBadge
              ? 0.5
              : 0.38
        }
        opacity={
          hasActivePair && !isHighlighted
            ? 0.48
            : foldProgress >= 0.85 && selectedFaceId === null && !isColliding && !isRoot
              ? 0.88
              : 1
        }
        renderOrder={isHighlighted ? 30 : 22}
      />

      {/* 🎬 Spotlight: flashing face (front + back layer, folds together with the face) */}
      {spotlight?.faceIds?.includes(face.id) && (
        <group key={`sp-face-${spotlight.pulseKey}`} position={[0, collisionLiftY, 0]}>
          <FlashSquare position={[0, 0.02, 0]} tone={spotlight.tone ?? 'focus'} phase={spotlight.phase} />
          <FlashSquare position={[0, -0.02, 0]} tone={spotlight.tone ?? 'focus'} phase={spotlight.phase} />
        </group>
      )}

      {/* Recursively render child hinges */}
      {children.map((child) => (
        <HingeBranch
          key={child.face.id}
          node={child}
          foldProgress={foldProgress}
          selectedFaceId={selectedFaceId}
          oppositeFaceId={oppositeFaceId}
          collidingSlotMap={collidingSlotMap}
          onSelectFace={onSelectFace}
          spotlight={spotlight}
        />
      ))}
    </group>
  );

  if (isRoot) {
    return faceContent;
  }

  return (
    <group position={hingePos} rotation={hingeRot}>
      {faceContent}
    </group>
  );
};

export const CubeNetStage: React.FC<CubeNetStageProps> = ({
  params,
  solution,
  foldProgress,
  onFoldProgressChange,
  selectedFaceId,
  onSelectFace,
  cameraPreset,
  revealVerdict,
  allowOrbitTouch,
  spotlight,
  explainMode = false,
}) => {
  // P0-6: Only reveal green opposite face when folded >= 0.90 in explainMode (>= 0.85 in free explore)!
  const isFoldedEnough = explainMode ? foldProgress >= 0.9 : foldProgress >= 0.85;

  const oppositeFaceId =
    isFoldedEnough &&
    selectedFaceId !== null &&
    solution.oppositeMap[selectedFaceId] !== undefined
      ? solution.oppositeMap[selectedFaceId]
      : null;

  const collidingSlotMap = useMemo(() => {
    const m = new Map<number, -1 | 1>();
    for (const [a, b] of solution.overlappingFacePairs) {
      if (!m.has(a)) m.set(a, -1);
      if (!m.has(b)) m.set(b, 1);
    }
    return m;
  }, [solution.overlappingFacePairs]);

  // Center the 2D net when flat, and smoothly center the 1x1x1 cube at (0, 0.5, 0) when folded
  const rootPlacement = useMemo<[number, number, number]>(() => {
    const cols = params.faces.map((f) => f.col);
    const rows = params.faces.map((f) => f.row);
    const midCol = (Math.min(...cols) + Math.max(...cols)) / 2;
    const midRow = (Math.min(...rows) + Math.max(...rows)) / 2;
    const root = solution.hingeTree.face;
    const blend = 1 - foldProgress;
    return [(root.col - midCol) * blend, 0, (root.row - midRow) * blend];
  }, [params.faces, solution.hingeTree.face, foldProgress]);

  const selectedFaceObj = params.faces.find((f) => f.id === selectedFaceId);
  const oppositeFaceObj = params.faces.find((f) => f.id === oppositeFaceId);

  const lookAtY = foldProgress * 0.45;
  // Pure x=0, z=0.35 topPos for 0.00 deg horizontal skew!
  const topPos: [number, number, number] = [0, 6.5, 0.35];
  const isoPos: [number, number, number] = [2.4, 3.2, 3.5];
  const initialCamPos = cameraPreset === 'top_ortho' ? topPos : isoPos;
  const touchActionStyle = allowOrbitTouch ? 'none' : 'pan-y';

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
      {/* Top Status & Anti-Spoiler Opposite-Pair Banner */}
      <div
        style={{
          position: 'absolute',
          top: 8,
          left: 10,
          right: 10,
          zIndex: 25,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 6,
          pointerEvents: 'none',
        }}
      >
        <span
          style={{
            background: 'rgba(15, 23, 42, 0.8)',
            color: '#fff',
            fontSize: 11,
            fontWeight: 700,
            padding: '3px 8px',
            borderRadius: 999,
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          折角 {Math.round(foldProgress * 90)}° / 90°
        </span>

        {!solution.isValidCube &&
        (explainMode ? foldProgress >= 0.9 : isFoldedEnough || revealVerdict || foldProgress > 0.45) ? (
          <span
            style={{
              background: '#fef2f2',
              border: '1.5px solid #ef4444',
              color: '#b91c1c',
              fontSize: 11,
              fontWeight: 800,
              padding: '3px 9px',
              borderRadius: 999,
            }}
          >
            ⚠️ 重叠撞车，不能围成正方体
          </span>
        ) : isFoldedEnough && solution.isValidCube && selectedFaceObj && oppositeFaceObj ? (
          <span
            style={{
              background: 'rgba(255, 255, 255, 0.96)',
              border: '1.5px solid #10b981',
              color: '#065f46',
              fontSize: 11,
              fontWeight: 800,
              padding: '3px 9px',
              borderRadius: 999,
              boxShadow: '0 2px 8px rgba(15,23,42,0.08)',
            }}
          >
            🔵 {selectedFaceObj.label}号 ⇔ 🟢 {oppositeFaceObj.label}号（平行相对）
          </span>
        ) : selectedFaceObj && !isFoldedEnough ? (
          <span
            style={{
              background: 'rgba(239, 246, 255, 0.96)',
              border: '1.5px solid #60a5fa',
              color: '#1d4ed8',
              fontSize: 11,
              fontWeight: 800,
              padding: '3px 9px',
              borderRadius: 999,
            }}
          >
            🔵 已选 {selectedFaceObj.label}号面（折到90°揭晓相对面）
          </span>
        ) : !explainMode && isFoldedEnough && solution.isValidCube ? (
          <span
            style={{
              background: 'rgba(255, 255, 255, 0.95)',
              border: '1.5px solid #10b981',
              color: '#065f46',
              fontSize: 11,
              fontWeight: 800,
              padding: '3px 9px',
              borderRadius: 999,
            }}
          >
            ✓ 已合拢（点编号看相对面）
          </span>
        ) : !explainMode ? (
          <span
            style={{
              background: 'rgba(255, 255, 255, 0.94)',
              border: '1px solid #bfdbfe',
              color: '#1d4ed8',
              fontSize: 11,
              fontWeight: 700,
              padding: '3px 9px',
              borderRadius: 999,
            }}
          >
            💡 点选编号面并折拢核对
          </span>
        ) : null}
      </div>

      {/* 3D Recursive Hinge Tree Stage (compact 236px height) */}
      <div style={{ width: '100%', height: 236, touchAction: touchActionStyle }}>
        <Canvas
          shadows
          style={{ touchAction: touchActionStyle }}
          camera={{ position: initialCamPos, fov: 40, near: 0.1, far: 50 }}
          dpr={[1, 2]}
        >
          <color attach="background" args={['#eef2f6']} />
          <ambientLight intensity={0.85} />
          <directionalLight position={[4, 8, 5]} intensity={0.95} castShadow />
          <directionalLight position={[-3, 4, -3]} intensity={0.35} />

          <CameraRig
            preset={cameraPreset}
            topPos={topPos}
            isoPos={isoPos}
            lookAt={[0, lookAtY, 0]}
            minDistance={2.8}
            maxDistance={12}
            allowOrbitTouch={allowOrbitTouch}
          />

          {/* Soft tabletop */}
          <mesh position={[0, -0.04, 0]} receiveShadow>
            <cylinderGeometry args={[3.4, 3.5, 0.05, 48]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.92} />
          </mesh>

          <group position={rootPlacement}>
            <HingeBranch
              node={solution.hingeTree}
              foldProgress={foldProgress}
              selectedFaceId={selectedFaceId}
              oppositeFaceId={oppositeFaceId}
              collidingSlotMap={collidingSlotMap}
              onSelectFace={onSelectFace}
              spotlight={spotlight}
            />
          </group>
        </Canvas>
      </div>

      {/* Bottom Face Selector Chips + 0°~90° Fold Slider (hidden in 🎬 动画讲解 mode) */}
      {!explainMode && (
        <div
          style={{
            padding: '7px 12px 9px',
            background: '#ffffff',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
          }}
        >
          {/* Quick Face Tap Bar (only highlights green opposite chip when folded >= 0.85) */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: '#475569' }}>点面找相对：</span>
            {[...params.faces]
              .sort((a, b) => a.id - b.id)
              .map((f) => {
                const isSel = selectedFaceId === f.id;
                const isOpp = isFoldedEnough && oppositeFaceId === f.id;
                return (
                  <button
                    key={f.id}
                    onClick={() => onSelectFace(f.id)}
                    style={{
                      border: isSel
                        ? '1.5px solid #1d4ed8'
                        : isOpp
                          ? '1.5px solid #059669'
                          : '1px solid #cbd5e1',
                      borderRadius: 6,
                      padding: '2px 8px',
                      fontSize: 11,
                      fontWeight: 800,
                      background: isSel ? '#2563eb' : isOpp ? '#10b981' : '#f8fafc',
                      color: isSel || isOpp ? '#ffffff' : '#334155',
                      cursor: 'pointer',
                    }}
                  >
                    {f.label}号
                  </button>
                );
              })}
          </div>

          {/* Fold Progress Slider */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: 11,
            }}
          >
            <span style={{ fontWeight: 800, color: '#334155' }}>0° 展开图 ⇔ 90° 合拢正方体</span>
            <div style={{ display: 'flex', gap: 5 }}>
              {[
                { label: '0° 展开', val: 0 },
                { label: '60° 半折', val: 0.67 },
                { label: '90° 合拢', val: 1 },
              ].map((b) => {
                const active = Math.abs(foldProgress - b.val) < 0.05;
                return (
                  <button
                    key={b.label}
                    onClick={() => onFoldProgressChange(b.val)}
                    style={{
                      border: '1px solid #cbd5e1',
                      borderRadius: 5,
                      padding: '2px 6px',
                      fontSize: 10,
                      fontWeight: 700,
                      background: active ? '#2563eb' : '#f8fafc',
                      color: active ? '#fff' : '#475569',
                      cursor: 'pointer',
                    }}
                  >
                    {b.label}
                  </button>
                );
              })}
            </div>
          </div>

          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={foldProgress}
            onChange={(e) => onFoldProgressChange(parseFloat(e.target.value))}
            style={{ width: '100%', height: 22, margin: 0 }}
          />
        </div>
      )}
    </div>
  );
};
