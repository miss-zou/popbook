import React, { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import { SolidSliceStageProps } from '../core/schema';
import {
  SOLID_CUBE_S,
  SOLID_CYL_H,
  SOLID_CYL_R,
  SOLID_OFFSET_SCALE,
} from '../core/solvers';
import { CameraRig } from './CameraRig';
import { FlashShapeOverlay, flashLevel } from './Spotlight';

const EnableLocalClipping: React.FC = () => {
  const { gl } = useThree();
  useEffect(() => {
    gl.localClippingEnabled = true;
  }, [gl]);
  return null;
};

const PulsingKnifePlane: React.FC<{
  baseOpacity: number;
  forceHighlight: boolean;
  phase: 'moving' | 'holding';
}> = ({ baseOpacity, forceHighlight, phase }) => {
  const startRef = useRef<number | null>(null);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);

  useFrame(({ clock }) => {
    if (!forceHighlight || !matRef.current) return;
    if (startRef.current === null) startRef.current = clock.getElapsedTime();
    const lv = flashLevel(clock.getElapsedTime() - startRef.current, phase);
    matRef.current.opacity = 0.2 + 0.55 * lv;
  });

  if (!forceHighlight && baseOpacity <= 0.02) return null;

  return (
    <>
      <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={forceHighlight ? 18 : 5}>
        <planeGeometry args={[2.5, 2.3]} />
        <meshBasicMaterial
          ref={matRef}
          color={forceHighlight ? '#f59e0b' : '#10b981'}
          transparent
          opacity={forceHighlight ? 0.5 : baseOpacity}
          side={THREE.DoubleSide}
          depthWrite={false}
          depthTest={!forceHighlight}
        />
      </mesh>
      <Line
        points={[
          [-1.25, 0, -1.15],
          [1.25, 0, -1.15],
          [1.25, 0, 1.15],
          [-1.25, 0, 1.15],
          [-1.25, 0, -1.15],
        ]}
        color={forceHighlight ? '#d97706' : '#059669'}
        lineWidth={forceHighlight ? 3 : 2}
        dashed
        dashSize={0.14}
        gapSize={0.08}
      />
    </>
  );
};

const SolidSliceScene: React.FC<{
  params: SolidSliceStageProps['params'];
  solution: SolidSliceStageProps['solution'];
  splitProgress: number;
  spotlight?: SolidSliceStageProps['spotlight'];
}> = ({ params, solution, splitProgress, spotlight }) => {
  const clampedTilt = Math.max(0, Math.min(90, Math.abs(params.tiltAngleDeg)));
  const alpha = (clampedTilt * Math.PI) / 180;

  const normal = useMemo(
    () => new THREE.Vector3(Math.sin(alpha), Math.cos(alpha), 0).normalize(),
    [alpha]
  );

  const d = params.offsetNormalized * SOLID_OFFSET_SCALE;
  const sep = splitProgress * 0.54;

  const clipPlaneLower = useMemo(
    () => new THREE.Plane(normal.clone().negate(), d - sep),
    [normal, d, sep]
  );

  const clipPlaneUpper = useMemo(
    () => new THREE.Plane(normal.clone(), -d - sep),
    [normal, d, sep]
  );

  const crossSection = useMemo(() => {
    const pts2D = solution.outline2D;
    if (!pts2D || pts2D.length < 3) return null;

    const shape = new THREE.Shape();
    pts2D.forEach(([u, z], idx) => {
      if (idx === 0) shape.moveTo(u, -z);
      else shape.lineTo(u, -z);
    });
    shape.closePath();

    const outlinePts: Array<[number, number, number]> = pts2D.map(([u, z]) => [u, 0, z]);
    outlinePts.push([pts2D[0][0], 0, pts2D[0][1]]);
    return { shape, outlinePts };
  }, [solution.outline2D]);

  const shiftUpper: [number, number, number] = [normal.x * sep, normal.y * sep, 0];
  const shiftLower: [number, number, number] = [-normal.x * sep, -normal.y * sep, 0];

  const renderSolidGeometry = () =>
    params.solid === 'cylinder' ? (
      <cylinderGeometry args={[SOLID_CYL_R, SOLID_CYL_R, SOLID_CYL_H, 56, 1, false]} />
    ) : (
      <boxGeometry args={[SOLID_CUBE_S, SOLID_CUBE_S, SOLID_CUBE_S]} />
    );

  const upperOpacity = Math.max(0.32, 0.88 - splitProgress * 0.52);
  const knifeOpacity = Math.max(0, 0.36 * (1 - splitProgress * 0.95));

  return (
    <group>
      {/* Subtle circular studio pedestal */}
      <mesh position={[0, -1.28, 0]} receiveShadow>
        <cylinderGeometry args={[2.1, 2.25, 0.08, 48]} />
        <meshStandardMaterial color="#e2e8f0" roughness={0.9} />
      </mesh>

      {/* LOWER-LEFT PIECE */}
      <group position={shiftLower}>
        <mesh castShadow receiveShadow>
          {renderSolidGeometry()}
          <meshStandardMaterial
            color="#38bdf8"
            roughness={0.35}
            metalness={0.05}
            side={THREE.DoubleSide}
            clippingPlanes={[clipPlaneLower]}
            clipShadows
          />
        </mesh>

        {/* Glowing Coral-Orange Cross-Section Cap on Lower Piece */}
        {crossSection && (
          <group rotation={[0, 0, -alpha]}>
            <group position={[0, d + 0.002, 0]}>
              <mesh rotation={[-Math.PI / 2, 0, 0]}>
                <shapeGeometry args={[crossSection.shape]} />
                <meshStandardMaterial
                  color="#f97316"
                  emissive="#fb923c"
                  emissiveIntensity={0.28}
                  roughness={0.3}
                  side={THREE.DoubleSide}
                />
              </mesh>
              <Line points={crossSection.outlinePts} color="#fff7ed" lineWidth={2.6} />

              {spotlight?.section && (
                <FlashShapeOverlay
                  key={`sec-flash-${spotlight.pulseKey}`}
                  shape={crossSection.shape}
                  tone={spotlight.tone ?? 'ok'}
                  phase={spotlight.phase}
                />
              )}
            </group>
          </group>
        )}
      </group>

      {/* UPPER-RIGHT PIECE */}
      <group position={shiftUpper}>
        <mesh>
          {renderSolidGeometry()}
          <meshStandardMaterial
            color="#93c5fd"
            roughness={0.3}
            transparent
            opacity={upperOpacity}
            side={THREE.DoubleSide}
            clippingPlanes={[clipPlaneUpper]}
          />
        </mesh>

        {crossSection && splitProgress > 0.06 && (
          <group rotation={[0, 0, -alpha]}>
            <group position={[0, d - 0.002, 0]}>
              <Line points={crossSection.outlinePts} color="#fb923c" lineWidth={1.8} />
            </group>
          </group>
        )}
      </group>

      {/* Cutting Knife Plane */}
      <group rotation={[0, 0, -alpha]}>
        <group position={[0, d, 0]}>
          <PulsingKnifePlane
            key={spotlight?.knife ? `knife-${spotlight.pulseKey}` : 'knife-idle'}
            baseOpacity={knifeOpacity}
            forceHighlight={Boolean(spotlight?.knife)}
            phase={spotlight?.phase ?? 'holding'}
          />
        </group>
      </group>
    </group>
  );
};

const TrueCrossSection2DSvg: React.FC<{
  solution: SolidSliceStageProps['solution'];
}> = ({ solution }) => {
  const viewW = 116;
  const viewH = 88;
  const cx = viewW / 2;
  const cy = viewH / 2;

  const { polygonPoints, topCapLine, bottomCapLine } = useMemo(() => {
    const pts = solution.outline2D;
    if (!pts || pts.length < 3) {
      return { polygonPoints: '', topCapLine: null, bottomCapLine: null };
    }

    let uMin = Infinity;
    let uMax = -Infinity;
    let zMin = Infinity;
    let zMax = -Infinity;
    for (const [u, z] of pts) {
      if (u < uMin) uMin = u;
      if (u > uMax) uMax = u;
      if (z < zMin) zMin = z;
      if (z > zMax) zMax = z;
    }

    const uSpan = Math.max(uMax - uMin, 0.2);
    const zSpan = Math.max(zMax - zMin, 0.2);
    const scale = Math.min(
      (viewW - 22) / Math.max(zSpan, 1.65),
      (viewH - 18) / Math.max(uSpan, 1.65)
    );

    const uMid = (uMin + uMax) / 2;
    const zMid = (zMin + zMax) / 2;

    const mapped = pts.map(([u, z]) => {
      const sx = cx - (z - zMid) * scale;
      const sy = cy + (u - uMid) * scale;
      return [sx, sy] as [number, number];
    });

    const polyStr = mapped.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

    let topLine: [number, number, number, number] | null = null;
    let bottomLine: [number, number, number, number] | null = null;

    if (solution.cutsTopCap) {
      const topPts = pts.filter(([u]) => Math.abs(u - uMin) < 1e-3);
      if (topPts.length >= 2) {
        const zs = topPts.map(([, z]) => z);
        const za = Math.min(...zs);
        const zb = Math.max(...zs);
        const yTop = cy + (uMin - uMid) * scale;
        topLine = [cx - (za - zMid) * scale, yTop, cx - (zb - zMid) * scale, yTop];
      }
    }
    if (solution.cutsBottomCap) {
      const botPts = pts.filter(([u]) => Math.abs(u - uMax) < 1e-3);
      if (botPts.length >= 2) {
        const zs = botPts.map(([, z]) => z);
        const za = Math.min(...zs);
        const zb = Math.max(...zs);
        const yBot = cy + (uMax - uMid) * scale;
        bottomLine = [cx - (za - zMid) * scale, yBot, cx - (zb - zMid) * scale, yBot];
      }
    }

    return { polygonPoints: polyStr, topCapLine: topLine, bottomCapLine: bottomLine };
  }, [solution.outline2D, solution.cutsTopCap, solution.cutsBottomCap, cx, cy]);

  return (
    <svg
      viewBox={`0 0 ${viewW} ${viewH}`}
      style={{
        width: 108,
        height: 82,
        flexShrink: 0,
        background: '#fff7ed',
        borderRadius: 9,
        border: '1.5px dashed #fdba74',
        display: 'block',
      }}
    >
      {polygonPoints ? (
        <>
          <polygon
            points={polygonPoints}
            fill="#fb923c"
            fillOpacity={0.86}
            stroke="#c2410c"
            strokeWidth={2.3}
            strokeLinejoin="round"
          />
          {topCapLine && (
            <line
              x1={topCapLine[0]}
              y1={topCapLine[1]}
              x2={topCapLine[2]}
              y2={topCapLine[3]}
              stroke="#7c2d12"
              strokeWidth={3.2}
              strokeLinecap="round"
            />
          )}
          {bottomCapLine && (
            <line
              x1={bottomCapLine[0]}
              y1={bottomCapLine[1]}
              x2={bottomCapLine[2]}
              y2={bottomCapLine[3]}
              stroke="#7c2d12"
              strokeWidth={3.2}
              strokeLinecap="round"
            />
          )}
        </>
      ) : (
        <text x={cx} y={cy + 4} textAnchor="middle" fontSize={10} fill="#9a3412" fontWeight={700}>
          未切到实体
        </text>
      )}
    </svg>
  );
};

export const SolidSliceStage: React.FC<SolidSliceStageProps> = ({
  params,
  solution,
  splitProgress,
  onSplitProgressChange,
  onChangeSliceParams,
  cameraPreset,
  show2DOverlay,
  allowOrbitTouch,
  spotlight,
  explainMode = false,
}) => {
  const topPos: [number, number, number] = [0, 5.2, 0.35];
  const isoPos: [number, number, number] = [2.45, 2.15, 3.25];
  const sidePos: [number, number, number] = [0, 0.4, 4.5];
  const initialCamPos = cameraPreset === 'top_ortho' ? topPos : isoPos;
  const touchActionStyle = allowOrbitTouch ? 'none' : 'pan-y';

  // Expand 2D cross-section detail card when user clicked 2D复核 OR when Explain Mode spotlights section!
  const expand2DCard = show2DOverlay || Boolean(spotlight?.section);

  const showSectionConclusion = !explainMode || splitProgress >= 0.9;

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
      {/* Lightweight Top Bar Badges */}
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
            background: 'rgba(15, 23, 42, 0.8)',
            color: '#fff',
            fontSize: 11,
            fontWeight: 800,
            padding: '3px 9px',
            borderRadius: 999,
            whiteSpace: 'nowrap',
            flexShrink: 0,
          }}
        >
          🔪 {params.solid === 'cylinder' ? '圆柱体' : '正方体'} · 倾角 {Math.round(params.tiltAngleDeg)}°
        </span>

        <span
          style={{
            background: 'rgba(255, 247, 237, 0.96)',
            border: '1.5px solid #fb923c',
            color: '#c2410c',
            fontSize: 11,
            fontWeight: 900,
            padding: '3px 9px',
            borderRadius: 999,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            boxShadow: '0 2px 6px rgba(15, 23, 42, 0.08)',
          }}
        >
          {showSectionConclusion
            ? `截面：${solution.sectionShapeName}`
            : '观察切刀与表面交线'}
        </span>
      </div>

      {/* 3D Slicing Viewport */}
      <div
        style={{
          width: '100%',
          height: expand2DCard ? 208 : 224,
          transition: 'height 0.18s ease',
          touchAction: touchActionStyle,
        }}
      >
        <Canvas
          shadows
          style={{ touchAction: touchActionStyle }}
          onCreated={({ gl }) => {
            gl.localClippingEnabled = true;
          }}
          camera={{ position: initialCamPos, fov: 40, near: 0.1, far: 50 }}
          dpr={[1, 2]}
        >
          <EnableLocalClipping />
          <color attach="background" args={['#eef2f6']} />
          <ambientLight intensity={0.85} />
          <directionalLight position={[4, 7, 5]} intensity={1.0} castShadow />
          <directionalLight position={[-3, 3, -2]} intensity={0.35} />

          <CameraRig
            preset={cameraPreset}
            topPos={topPos}
            isoPos={isoPos}
            sidePos={sidePos}
            minDistance={2.5}
            maxDistance={10}
            allowOrbitTouch={allowOrbitTouch}
          />

          <SolidSliceScene
            params={params}
            solution={solution}
            splitProgress={splitProgress}
            spotlight={spotlight}
          />
        </Canvas>
      </div>

      {/* Below-Canvas 2D True Cross-Section + 3 Sliders */}
      <div
        style={{
          padding: '7px 12px 9px',
          background: '#ffffff',
          borderTop: '1px solid #e2e8f0',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        {expand2DCard ? (
          <div
            key={spotlight?.section ? `sec-card-${spotlight.pulseKey}` : 'sec-card'}
            className={spotlight?.section ? 'pb-flash-bg' : undefined}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              background: '#fff7ed',
              border: '1.5px solid #fdba74',
              borderRadius: 10,
              padding: '6px 8px',
            }}
          >
            <TrueCrossSection2DSvg solution={solution} />

            <div style={{ flex: 1, minWidth: 0, fontSize: 11, color: '#334155', lineHeight: 1.4 }}>
              <div style={{ fontWeight: 800, color: '#c2410c', marginBottom: 2 }}>
                2D 真实截面：{solution.sectionShapeName}
              </div>
              <div>{solution.explanation}</div>
              {params.solid === 'cylinder' &&
                params.showWaterCupHint &&
                !solution.cutsTopCap &&
                !solution.cutsBottomCap && (
                  <div style={{ fontSize: 10, color: '#0369a1', fontWeight: 700, marginTop: 3 }}>
                    💡 装水透明圆柱杯同角度倾斜时，水平水面也是这个形状
                  </div>
                )}
            </div>
          </div>
        ) : (
          <div
            style={{
              fontSize: 11,
              color: '#475569',
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: 7,
              padding: '4px 8px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span>
              <strong style={{ color: '#c2410c' }}>
                {showSectionConclusion
                  ? `2D真形：${solution.sectionShapeName}`
                  : '切口逐步拉开观察截面…'}
              </strong>
              {params.offsetNormalized !== 0
                ? `（偏心 ${Math.round(params.offsetNormalized * 100)}%）`
                : ''}
            </span>
            <span style={{ fontSize: 10, color: '#2563eb', fontWeight: 700 }}>
              点上方「2D复核」展开投影
            </span>
          </div>
        )}

        {!explainMode && (
          <>
            {/* Slider 1: Split Progress */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
              <span style={{ fontWeight: 800, color: '#334155', minWidth: 62 }}>拉开切口</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={splitProgress}
                onChange={(e) => onSplitProgressChange(parseFloat(e.target.value))}
                style={{ flex: 1, height: 19, margin: 0 }}
              />
              <span style={{ fontSize: 10, fontWeight: 700, color: '#64748b', minWidth: 38, textAlign: 'right' }}>
                {Math.round(splitProgress * 100)}%
              </span>
            </div>

            {/* Slider 2: Knife Tilt Angle Fine-Tune */}
            {onChangeSliceParams && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
                  <span style={{ fontWeight: 800, color: '#334155', minWidth: 62 }}>转刀倾角</span>
                  <input
                    type="range"
                    min={0}
                    max={90}
                    step={1}
                    value={Math.round(params.tiltAngleDeg)}
                    onChange={(e) => {
                      const deg = parseFloat(e.target.value);
                      const preset =
                        deg < 4 ? 'horizontal' : deg > 86 ? 'vertical_axis' : 'oblique';
                      onChangeSliceParams({ tiltAngleDeg: deg, slicePreset: preset });
                    }}
                    style={{ flex: 1, height: 19, margin: 0 }}
                  />
                  <span style={{ fontSize: 10, fontWeight: 700, color: '#2563eb', minWidth: 38, textAlign: 'right' }}>
                    {Math.round(params.tiltAngleDeg)}°
                  </span>
                </div>

                {/* Slider 3: Off-center Knife Position (偏心切刀位置) */}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11 }}>
                  <span style={{ fontWeight: 800, color: '#334155', minWidth: 62 }}>切刀位置</span>
                  <input
                    type="range"
                    min={-0.5}
                    max={0.5}
                    step={0.05}
                    value={params.offsetNormalized}
                    onChange={(e) => {
                      onChangeSliceParams({ offsetNormalized: parseFloat(e.target.value) });
                    }}
                    style={{ flex: 1, height: 19, margin: 0 }}
                  />
                  {Math.abs(params.offsetNormalized) > 0.01 ? (
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                      <span
                        style={{
                          fontSize: 10,
                          fontWeight: 800,
                          color: '#c2410c',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        偏{params.offsetNormalized > 0 ? '+' : ''}
                        {Math.round(params.offsetNormalized * 100)}%
                      </span>
                      <button
                        type="button"
                        onClick={() => onChangeSliceParams({ offsetNormalized: 0 })}
                        style={{
                          border: '1px solid #93c5fd',
                          background: '#eff6ff',
                          color: '#1d4ed8',
                          borderRadius: 5,
                          padding: '1px 5px',
                          fontSize: 10,
                          fontWeight: 800,
                          whiteSpace: 'nowrap',
                          cursor: 'pointer',
                        }}
                      >
                        回居中
                      </button>
                    </div>
                  ) : (
                    <span
                      style={{
                        fontSize: 10,
                        fontWeight: 700,
                        color: '#64748b',
                        minWidth: 38,
                        textAlign: 'right',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      居中(0%)
                    </span>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
};
