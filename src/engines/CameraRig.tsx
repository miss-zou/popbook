import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { CameraPreset } from '../core/schema';

interface OrbitControlsLike {
  target: THREE.Vector3;
  update: () => boolean | void;
}

export interface CameraRigProps {
  preset: CameraPreset;
  topPos?: [number, number, number];
  isoPos?: [number, number, number];
  sidePos?: [number, number, number];
  lookAt?: [number, number, number];
  minDistance?: number;
  maxDistance?: number;
  /** When false (default), disables OrbitControls touch capture so 1-finger vertical scroll works on mobile */
  allowOrbitTouch?: boolean;
}

export const CameraRig: React.FC<CameraRigProps> = ({
  preset,
  topPos = [0, 7.2, 0.35],
  isoPos = [0.6, 5.2, 4.8],
  sidePos = [0, 1.8, 6.4],
  lookAt = [0, 0, 0],
  minDistance = 2.6,
  maxDistance = 16,
  allowOrbitTouch = false,
}) => {
  const { camera, gl } = useThree();
  const controlsRef = useRef<OrbitControlsLike | null>(null);
  const didMountRef = useRef(false);
  const animatingRef = useRef(false);

  const initChosen =
    preset === 'top_ortho' ? topPos : preset === 'side_low' ? sidePos : isoPos;
  const goalPosRef = useRef(new THREE.Vector3(...initChosen));
  const goalTargetRef = useRef(new THREE.Vector3(...lookAt));
  const smoothLookAtRef = useRef(new THREE.Vector3(...lookAt));

  // Enforce pan-y on the WebGL canvas whenever 3D touch orbit is locked so mobile vertical scroll never freezes
  useEffect(() => {
    gl.domElement.style.touchAction = allowOrbitTouch ? 'none' : 'pan-y';
  }, [gl, allowOrbitTouch]);

  // Immediate snap on first mount (zero skew / zero lag when opening a top_ortho act), smooth glide thereafter
  useLayoutEffect(() => {
    const chosen =
      preset === 'top_ortho' ? topPos : preset === 'side_low' ? sidePos : isoPos;
    goalPosRef.current.set(chosen[0], chosen[1], chosen[2]);
    goalTargetRef.current.set(lookAt[0], lookAt[1], lookAt[2]);

    if (!didMountRef.current) {
      didMountRef.current = true;
      camera.up.set(0, 1, 0);
      camera.position.set(chosen[0], chosen[1], chosen[2]);
      smoothLookAtRef.current.set(lookAt[0], lookAt[1], lookAt[2]);
      camera.lookAt(lookAt[0], lookAt[1], lookAt[2]);
      camera.updateProjectionMatrix();
      animatingRef.current = false;
    } else {
      animatingRef.current = true;
    }
  }, [
    camera,
    preset,
    topPos[0],
    topPos[1],
    topPos[2],
    isoPos[0],
    isoPos[1],
    isoPos[2],
    sidePos[0],
    sidePos[1],
    sidePos[2],
    lookAt[0],
    lookAt[1],
    lookAt[2],
  ]);

  useFrame((_, delta) => {
    if (!animatingRef.current) return;
    const step = 1 - Math.exp(-10 * Math.min(delta, 0.05));
    camera.position.lerp(goalPosRef.current, step);
    smoothLookAtRef.current.lerp(goalTargetRef.current, step);

    if (allowOrbitTouch && controlsRef.current) {
      controlsRef.current.target.copy(smoothLookAtRef.current);
      controlsRef.current.update();
    } else {
      camera.up.set(0, 1, 0);
      camera.lookAt(smoothLookAtRef.current);
    }

    if (
      camera.position.distanceTo(goalPosRef.current) < 0.015 &&
      smoothLookAtRef.current.distanceTo(goalTargetRef.current) < 0.015
    ) {
      camera.position.copy(goalPosRef.current);
      smoothLookAtRef.current.copy(goalTargetRef.current);
      if (allowOrbitTouch && controlsRef.current) {
        controlsRef.current.target.copy(goalTargetRef.current);
        controlsRef.current.update();
      } else {
        camera.up.set(0, 1, 0);
        camera.lookAt(goalTargetRef.current);
      }
      animatingRef.current = false;
    }
  });

  if (!allowOrbitTouch) {
    return null;
  }

  return (
    <OrbitControls
      ref={(instance) => {
        controlsRef.current = instance as unknown as OrbitControlsLike | null;
      }}
      enabled={allowOrbitTouch}
      enablePan={false}
      enableZoom={allowOrbitTouch}
      enableRotate={allowOrbitTouch}
      minDistance={minDistance}
      maxDistance={maxDistance}
      maxPolarAngle={Math.PI * 0.48}
      onStart={() => {
        animatingRef.current = false;
      }}
    />
  );
};
