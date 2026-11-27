import React, { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import { SpotlightTone } from '../core/schema';

export const SPOTLIGHT_COLORS: Record<
  SpotlightTone,
  { fill: string; rim: string; glow: string }
> = {
  focus: { fill: '#fbbf24', rim: '#d97706', glow: '#fef08a' },
  ok: { fill: '#10b981', rim: '#047857', glow: '#6ee7b7' },
  bad: { fill: '#ef4444', rim: '#b91c1c', glow: '#fca5a5' },
};

/**
 * Computes normalized spotlight intensity in [0, 1].
 * - During 'moving': gentle tracking pulse so the eye follows the moving object.
 * - Upon 'holding' (reset via key={pulseKey}): fires 3 crisp rapid flashes (~1.56s),
 *   then settles into a steady warm breathing highlight while paused!
 */
export function flashLevel(elapsedSec: number, phase: 'moving' | 'holding'): number {
  if (phase === 'moving') {
    return 0.52 + 0.22 * Math.sin(elapsedSec * 6);
  }
  const burstDuration = 1.56; // 3 flashes * 0.52s
  if (elapsedSec < burstDuration) {
    const wave = 0.5 + 0.5 * Math.cos((elapsedSec / 0.52) * Math.PI * 2);
    return 0.14 + 0.86 * Math.pow(wave, 1.25);
  }
  return 0.72 + 0.16 * Math.sin((elapsedSec - burstDuration) * 3.2);
}

export const FlashSquare: React.FC<{
  position?: [number, number, number];
  size?: number;
  tone?: SpotlightTone;
  phase: 'moving' | 'holding';
  doubleSided?: boolean;
}> = ({
  position = [0, 0.04, 0],
  size = 0.92,
  tone = 'focus',
  phase,
  doubleSided = false,
}) => {
  const startRef = useRef<number | null>(null);
  const topMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const botMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const groupRef = useRef<THREE.Group>(null);
  const palette = SPOTLIGHT_COLORS[tone];

  useFrame(({ clock }) => {
    if (startRef.current === null) startRef.current = clock.getElapsedTime();
    const lv = flashLevel(clock.getElapsedTime() - startRef.current, phase);
    if (topMatRef.current) topMatRef.current.opacity = 0.16 + 0.52 * lv;
    if (botMatRef.current) botMatRef.current.opacity = 0.16 + 0.52 * lv;
    if (groupRef.current) {
      const s = 1 + 0.045 * lv;
      groupRef.current.scale.set(s, 1, s);
    }
  });

  const h = size / 2;
  const pts: Array<[number, number, number]> = [
    [-h, 0, -h],
    [h, 0, -h],
    [h, 0, h],
    [-h, 0, h],
    [-h, 0, -h],
  ];

  return (
    <group ref={groupRef} position={position}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={19}>
        <planeGeometry args={[size, size]} />
        <meshBasicMaterial
          ref={topMatRef}
          color={palette.fill}
          transparent
          opacity={0.55}
          side={THREE.DoubleSide}
          depthTest={false}
          depthWrite={false}
        />
      </mesh>
      <Line points={pts} color={palette.rim} lineWidth={3.2} />
      {doubleSided && (
        <group position={[0, -0.055, 0]}>
          <mesh rotation={[Math.PI / 2, 0, 0]} renderOrder={19}>
            <planeGeometry args={[size, size]} />
            <meshBasicMaterial
              ref={botMatRef}
              color={palette.fill}
              transparent
              opacity={0.55}
              side={THREE.DoubleSide}
              depthTest={false}
              depthWrite={false}
            />
          </mesh>
          <Line points={pts} color={palette.rim} lineWidth={3.2} />
        </group>
      )}
    </group>
  );
};

export const FlashDisc: React.FC<{
  position: [number, number, number];
  radius?: number;
  tone?: SpotlightTone;
  phase: 'moving' | 'holding';
}> = ({ position, radius = 0.36, tone = 'focus', phase }) => {
  const startRef = useRef<number | null>(null);
  const fillMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const ringMatRef = useRef<THREE.MeshBasicMaterial>(null);
  const groupRef = useRef<THREE.Group>(null);
  const palette = SPOTLIGHT_COLORS[tone];

  useFrame(({ clock }) => {
    if (startRef.current === null) startRef.current = clock.getElapsedTime();
    const lv = flashLevel(clock.getElapsedTime() - startRef.current, phase);
    if (fillMatRef.current) fillMatRef.current.opacity = 0.15 + 0.42 * lv;
    if (ringMatRef.current) ringMatRef.current.opacity = 0.35 + 0.65 * lv;
    if (groupRef.current) {
      const s = 1 + 0.14 * lv;
      groupRef.current.scale.set(s, 1, s);
    }
  });

  return (
    <group ref={groupRef} position={position}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={18}>
        <circleGeometry args={[radius, 32]} />
        <meshBasicMaterial
          ref={fillMatRef}
          color={palette.fill}
          transparent
          opacity={0.45}
          depthTest={false}
          depthWrite={false}
        />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.002, 0]} renderOrder={19}>
        <ringGeometry args={[radius * 0.76, radius, 32]} />
        <meshBasicMaterial
          ref={ringMatRef}
          color={palette.rim}
          transparent
          opacity={0.9}
          depthTest={false}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
};

export const FlashRibbon: React.FC<{
  x1: number;
  x2: number;
  y?: number;
  z?: number;
  widthZ?: number;
  tone?: SpotlightTone;
  phase: 'moving' | 'holding';
}> = ({ x1, x2, y = 0.036, z = 0, widthZ = 0.28, tone = 'focus', phase }) => {
  const startRef = useRef<number | null>(null);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);
  const palette = SPOTLIGHT_COLORS[tone];
  const span = Math.abs(x2 - x1);

  useFrame(({ clock }) => {
    if (startRef.current === null) startRef.current = clock.getElapsedTime();
    const lv = flashLevel(clock.getElapsedTime() - startRef.current, phase);
    if (matRef.current) matRef.current.opacity = 0.22 + 0.68 * lv;
  });

  if (span < 0.02) return null;

  return (
    <mesh position={[(x1 + x2) / 2, y, z]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={18}>
      <planeGeometry args={[span, widthZ]} />
      <meshBasicMaterial
        ref={matRef}
        color={palette.fill}
        transparent
        opacity={0.75}
        depthTest={false}
        depthWrite={false}
      />
    </mesh>
  );
};

export const FlashCreaseGlow: React.FC<{
  points: [ [number, number, number], [number, number, number] ];
  tone?: SpotlightTone;
  phase: 'moving' | 'holding';
}> = ({ points, tone = 'focus', phase }) => {
  const startRef = useRef<number | null>(null);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);
  const palette = SPOTLIGHT_COLORS[tone];

  const [p1, p2] = points;
  const dx = p2[0] - p1[0];
  const dz = p2[2] - p1[2];
  const length = Math.hypot(dx, dz);
  const midX = (p1[0] + p2[0]) / 2;
  const midY = (p1[1] + p2[1]) / 2 + 0.008;
  const midZ = (p1[2] + p2[2]) / 2;
  const angleY = Math.atan2(dx, dz);

  useFrame(({ clock }) => {
    if (startRef.current === null) startRef.current = clock.getElapsedTime();
    const lv = flashLevel(clock.getElapsedTime() - startRef.current, phase);
    if (matRef.current) matRef.current.opacity = 0.2 + 0.65 * lv;
  });

  return (
    <group position={[midX, midY, midZ]} rotation={[0, angleY, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={18}>
        <planeGeometry args={[0.24, length]} />
        <meshBasicMaterial
          ref={matRef}
          color={palette.fill}
          transparent
          opacity={0.7}
          depthTest={false}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
};

export const FlashShapeOverlay: React.FC<{
  shape: THREE.Shape;
  tone?: SpotlightTone;
  phase: 'moving' | 'holding';
}> = ({ shape, tone = 'focus', phase }) => {
  const startRef = useRef<number | null>(null);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);
  const palette = SPOTLIGHT_COLORS[tone];

  useFrame(({ clock }) => {
    if (startRef.current === null) startRef.current = clock.getElapsedTime();
    const lv = flashLevel(clock.getElapsedTime() - startRef.current, phase);
    if (matRef.current) matRef.current.opacity = 0.14 + 0.62 * lv;
  });

  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]} renderOrder={19}>
      <shapeGeometry args={[shape]} />
      <meshBasicMaterial
        ref={matRef}
        color={palette.glow}
        transparent
        opacity={0.6}
        side={THREE.DoubleSide}
        depthTest={false}
        depthWrite={false}
      />
    </mesh>
  );
};

export const FlashMesh: React.FC<{
  tone?: SpotlightTone;
  phase: 'moving' | 'holding';
  position?: [number, number, number];
  rotation?: [number, number, number];
  maxOpacity?: number;
  renderOrder?: number;
  children: React.ReactNode;
}> = ({
  tone = 'focus',
  phase,
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  maxOpacity = 0.85,
  renderOrder = 20,
  children,
}) => {
  const startRef = useRef<number | null>(null);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);
  const palette = SPOTLIGHT_COLORS[tone];

  useFrame(({ clock }) => {
    if (startRef.current === null) startRef.current = clock.getElapsedTime();
    const lv = flashLevel(clock.getElapsedTime() - startRef.current, phase);
    if (matRef.current) matRef.current.opacity = (0.18 + 0.82 * lv) * maxOpacity;
  });

  return (
    <mesh position={position} rotation={rotation} renderOrder={renderOrder}>
      {children}
      <meshBasicMaterial
        ref={matRef}
        color={palette.fill}
        transparent
        opacity={0.7 * maxOpacity}
        side={THREE.DoubleSide}
        depthTest={false}
        depthWrite={false}
      />
    </mesh>
  );
};
