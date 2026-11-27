import React, { useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Edges, Line } from '@react-three/drei';
import * as THREE from 'three';
import { CameraPreset, StageSpotlight } from '../core/schema';
import { formatNumber } from '../core/numberAlgebraSolvers';
import {
  DEFAULT_UNIVERSAL_MATH_PRESETS,
  sampleUniversalMath,
  solveUniversalMath,
  UniversalArchetype,
  UniversalBarSpec,
  UniversalGridSpec,
  UniversalLinkSpec,
  UniversalMathParams,
  UniversalMathSample,
  UniversalMathSolution,
  UniversalNodeSpec,
} from '../core/dataUniversalSolvers';
import { CameraRig } from './CameraRig';
import { FlashDisc, FlashMesh, FlashSquare } from './Spotlight';
import { SpriteBadge } from './SpriteBadge';

export interface UniversalMathStageProps {
  params: UniversalMathParams;
  solution?: UniversalMathSolution;
  progress: number;
  onProgressChange: (next: number) => void;
  onChangeParams?: (next: UniversalMathParams) => void;
  cameraPreset: CameraPreset;
  show2DOverlay?: boolean;
  revealVerdict?: boolean;
  allowOrbitTouch: boolean;
  spotlight?: StageSpotlight | null;
  explainMode?: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/* ============================================================================
 * Primitive 1: Multi-Row 3D Segmented Quantity Bars (Gantt / Comparison / Fare)
 * ============================================================================ */

const UniversalBarsGroup: React.FC<{
  bars: UniversalBarSpec[];
  hasNodes: boolean;
  hasGrid: boolean;
  solution: UniversalMathSolution;
  sample: UniversalMathSample;
  spotlight?: StageSpotlight | null;
}> = ({ bars, hasNodes, hasGrid, solution, sample, spotlight }) => {
  if (bars.length === 0) return null;

  const spPhase = spotlight?.phase ?? 'holding';
  const spKey = spotlight?.pulseKey ?? 0;

  const maxSpan = useMemo(() => {
    let m = 1;
    bars.forEach((b) => {
      const dynVal = sample.interpolatedBarValues[b.id] ?? b.value;
      const endVal = (b.startOffset ?? 0) + dynVal;
      const markerVal = b.targetMarkerValue ?? 0;
      m = Math.max(m, endVal, b.value + (b.startOffset ?? 0), markerVal);
    });
    return m;
  }, [bars, sample.interpolatedBarValues]);

  const maxWorldW = 3.55;
  const leftOriginX = -1.55;
  const scaleX = maxWorldW / maxSpan;
  const barDepth = bars.length >= 3 ? 0.36 : 0.44;
  const barHeight = 0.28;
  const rowStepZ = bars.length >= 3 ? 0.56 : 0.68;

  const rowToZ = (rowIdx: number) => {
    if (hasGrid) {
      return -1.18 + rowIdx * 0.48;
    }
    if (hasNodes) {
      return 0.42 + rowIdx * 0.52;
    }
    return (rowIdx - (bars.length - 1) / 2) * rowStepZ;
  };

  const isIdHighlighted = (id: string) => {
    const numId = solution.idToNumericMap[id];
    const inSpot = Boolean(numId && spotlight?.faceIds?.includes(numId));
    return inSpot || sample.highlightIds.includes(id);
  };

  return (
    <group>
      {bars.map((bar) => {
        if (!sample.visibleIds.includes(bar.id)) return null;

        const z = rowToZ(bar.row);
        const rawBarVal = sample.interpolatedBarValues[bar.id] ?? bar.value;
        const curVal = Math.max(0.05, rawBarVal);
        const startOff = bar.startOffset ?? 0;
        const worldStart = leftOriginX + startOff * scaleX;
        const worldLen = Math.max(0.08, curVal * scaleX);
        const highlighted = isIdHighlighted(bar.id);
        const tone = spotlight?.tone ?? 'focus';

        // Scale segments proportionally if bar value is dynamically morphing
        const segSum =
          bar.segments && bar.segments.length > 0
            ? bar.segments.reduce((s, sg) => s + sg.value, 0)
            : 0;

        let cursorX = worldStart;

        return (
          <group key={bar.id}>
            {/* Row Track Guide */}
            <mesh position={[leftOriginX + maxWorldW / 2, 0.02, z]} receiveShadow>
              <boxGeometry args={[maxWorldW + 0.25, 0.03, barDepth + 0.14]} />
              <meshStandardMaterial color="#f1f5f9" roughness={0.85} />
            </mesh>

            {/* Left Row Label */}
            <SpriteBadge
              text={bar.label}
              position={[leftOriginX - 0.68, 0.22, z]}
              bgColor="#1e293b"
              textColor="#ffffff"
              worldHeight={0.2}
            />

            {/* Segmented or Solid 3D Bar */}
            {bar.segments && bar.segments.length > 0 && segSum > 0 ? (
              bar.segments.map((seg, sIdx) => {
                const segRatio = seg.value / segSum;
                const segW = Math.max(0.04, worldLen * segRatio);
                const centerSegX = cursorX + segW / 2;
                cursorX += segW;

                return (
                  <group key={`${bar.id}_seg_${sIdx}`}>
                    <mesh
                      position={[centerSegX, 0.04 + barHeight / 2, z]}
                      castShadow
                    >
                      <boxGeometry args={[Math.max(0.03, segW - 0.015), barHeight, barDepth]} />
                      <meshStandardMaterial color={seg.color} roughness={0.33} />
                      <Edges color="#0f172a" threshold={15} />
                    </mesh>
                    {segW >= 0.56 && (
                      <SpriteBadge
                        text={seg.label}
                        position={[centerSegX, 0.04 + barHeight + 0.16, z]}
                        bgColor="#ffffff"
                        textColor="#0f172a"
                        borderColor={seg.color}
                        worldHeight={0.175}
                      />
                    )}
                  </group>
                );
              })
            ) : (
              <mesh
                position={[worldStart + worldLen / 2, 0.04 + barHeight / 2, z]}
                castShadow
              >
                <boxGeometry args={[worldLen, barHeight, barDepth]} />
                <meshStandardMaterial color={bar.color} roughness={0.33} />
                <Edges color="#0f172a" threshold={15} />
              </mesh>
            )}

            {/* Spotlight Flash Overlay */}
            {highlighted && (
              <FlashMesh
                key={`bar_flash_${bar.id}_${spKey}`}
                tone={tone}
                phase={spPhase}
                position={[worldStart + worldLen / 2, 0.04 + barHeight + 0.015, z]}
                rotation={[-Math.PI / 2, 0, 0]}
                maxOpacity={0.68}
              >
                <planeGeometry args={[worldLen + 0.08, barDepth + 0.08]} />
              </FlashMesh>
            )}

            {/* Right Value Badge */}
            <SpriteBadge
              text={`${formatNumber(rawBarVal, 2)}${bar.unit}`}
              position={[worldStart + worldLen + 0.36, 0.22, z]}
              bgColor={highlighted ? '#059669' : '#ffffff'}
              textColor={highlighted ? '#ffffff' : '#0f172a'}
              borderColor={bar.color}
              worldHeight={0.21}
            />

            {/* Optional Target Reference Marker */}
            {typeof bar.targetMarkerValue === 'number' && (
              <group position={[leftOriginX + bar.targetMarkerValue * scaleX, 0, z]}>
                <Line
                  points={[
                    [0, 0.03, -barDepth * 0.7],
                    [0, 0.48, -barDepth * 0.7],
                    [0, 0.48, barDepth * 0.7],
                  ]}
                  color="#dc2626"
                  lineWidth={2.5}
                />
                {bar.targetMarkerLabel && (
                  <SpriteBadge
                    text={bar.targetMarkerLabel}
                    position={[0, 0.62, 0]}
                    bgColor="#fef2f2"
                    textColor="#b91c1c"
                    borderColor="#f87171"
                    worldHeight={0.18}
                  />
                )}
              </group>
            )}
          </group>
        );
      })}
    </group>
  );
};

/* ============================================================================
 * Primitive 2: 3D Nodes & Glowing Arch Bridges (Combinatorics / Flow / Handshake)
 * ============================================================================ */

const UniversalNodesLinksGroup: React.FC<{
  nodes: UniversalNodeSpec[];
  links: UniversalLinkSpec[];
  hasBars: boolean;
  solution: UniversalMathSolution;
  sample: UniversalMathSample;
  spotlight?: StageSpotlight | null;
}> = ({ nodes, links, hasBars, solution, sample, spotlight }) => {
  if (nodes.length === 0) return null;

  const spPhase = spotlight?.phase ?? 'holding';
  const spKey = spotlight?.pulseKey ?? 0;
  const zShift = hasBars ? -0.35 : 0;

  const nodeMap = useMemo(() => {
    const m = new Map<string, UniversalNodeSpec>();
    nodes.forEach((n) => m.set(n.id, n));
    return m;
  }, [nodes]);

  const isIdHighlighted = (id: string) => {
    const numId = solution.idToNumericMap[id];
    const inSpot = Boolean(numId && spotlight?.faceIds?.includes(numId));
    return inSpot || sample.highlightIds.includes(id);
  };

  return (
    <group position={[0, 0, zShift]}>
      {/* 3D Node Spheres & Pedestals */}
      {nodes.map((nd) => {
        if (!sample.visibleIds.includes(nd.id)) return null;
        const ny = nd.y ?? 0.24;
        const highlighted = isIdHighlighted(nd.id);

        return (
          <group key={nd.id} position={[nd.x, 0, nd.z]}>
            <mesh position={[0, 0.04, 0]} receiveShadow>
              <cylinderGeometry args={[0.22, 0.25, 0.08, 20]} />
              <meshStandardMaterial color="#e2e8f0" roughness={0.65} />
            </mesh>
            <mesh position={[0, ny, 0]} castShadow>
              <sphereGeometry args={[0.175, 22, 22]} />
              <meshStandardMaterial
                color={nd.color}
                roughness={0.26}
                metalness={0.08}
              />
            </mesh>

            {highlighted && (
              <FlashDisc
                key={`nd_flash_${nd.id}_${spKey}`}
                position={[0, 0.085, 0]}
                radius={0.34}
                tone={spotlight?.tone ?? 'focus'}
                phase={spPhase}
              />
            )}

            <SpriteBadge
              text={nd.subLabel ? `${nd.label}(${nd.subLabel})` : nd.label}
              position={[0, ny + 0.34, 0]}
              bgColor={highlighted ? '#059669' : '#ffffff'}
              textColor={highlighted ? '#ffffff' : '#0f172a'}
              borderColor={nd.color}
              worldHeight={0.205}
            />
          </group>
        );
      })}

      {/* 3D Glowing Quadratic Bezier Arch Bridges */}
      {links.map((lk) => {
        if (!sample.visibleIds.includes(lk.id)) return null;
        const fromNd = nodeMap.get(lk.fromId);
        const toNd = nodeMap.get(lk.toId);
        if (!fromNd || !toNd) return null;

        const highlighted = isIdHighlighted(lk.id);
        const arcH = lk.arcHeight ?? 0.36;
        const p0 = new THREE.Vector3(fromNd.x, fromNd.y ?? 0.24, fromNd.z);
        const p2 = new THREE.Vector3(toNd.x, toNd.y ?? 0.24, toNd.z);
        const mid = new THREE.Vector3(
          (p0.x + p2.x) / 2,
          Math.max(p0.y, p2.y) + arcH,
          (p0.z + p2.z) / 2
        );

        const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2);
        const totalSegs = 20;
        const activeSegs = Math.max(2, Math.round(totalSegs * sample.linkDrawRatio));
        const pts: Array<[number, number, number]> = [];
        for (let i = 0; i <= activeSegs; i++) {
          const v = curve.getPoint(i / totalSegs);
          pts.push([v.x, v.y, v.z]);
        }

        return (
          <group key={lk.id}>
            <Line
              points={pts}
              color={highlighted ? '#10b981' : lk.color ?? '#f59e0b'}
              lineWidth={highlighted ? 3.8 : 2.4}
              dashed={Boolean(lk.dashed)}
              dashSize={0.12}
              gapSize={0.08}
            />
            {lk.label && sample.linkDrawRatio > 0.7 && (
              <SpriteBadge
                text={lk.label}
                position={[mid.x, mid.y + 0.12, mid.z]}
                bgColor="#fffbeb"
                textColor="#92400e"
                borderColor={lk.color ?? '#f59e0b'}
                worldHeight={0.175}
              />
            )}
          </group>
        );
      })}
    </group>
  );
};

/* ============================================================================
 * Primitive 3: 3D Floor Tiling Grid (GCD Cutting / LCM Square Assembly)
 * ============================================================================ */

const UniversalGridTilesGroup: React.FC<{
  grid: UniversalGridSpec;
  solution: UniversalMathSolution;
  sample: UniversalMathSample;
  spotlight?: StageSpotlight | null;
}> = ({ grid, solution, sample, spotlight }) => {
  if (!sample.visibleIds.includes(grid.id)) return null;

  const spPhase = spotlight?.phase ?? 'holding';
  const spKey = spotlight?.pulseKey ?? 0;

  const cols = Math.max(1, Math.min(10, Math.round(grid.widthLength / grid.tileWidth)));
  const rows = Math.max(1, Math.min(10, Math.round(grid.heightLength / grid.tileHeight)));
  const totalTiles = cols * rows;
  const shownTiles = Math.max(1, Math.round(totalTiles * clamp(sample.gridTileRevealRatio, 0.08, 1)));

  const maxDim = Math.max(grid.widthLength, grid.heightLength, 1);
  const worldScale = 2.15 / maxDim;
  const boardW = grid.widthLength * worldScale;
  const boardD = grid.heightLength * worldScale;
  const cellW = boardW / cols;
  const cellD = boardD / rows;
  const centerZ = 0.48;

  const numId = solution.idToNumericMap[grid.id];
  const highlighted =
    Boolean(numId && spotlight?.faceIds?.includes(numId)) ||
    sample.highlightIds.includes(grid.id);

  return (
    <group position={[0, 0, centerZ]}>
      {/* Base Rectangle Frame */}
      <mesh position={[0, 0.025, 0]} receiveShadow>
        <boxGeometry args={[boardW + 0.12, 0.05, boardD + 0.12]} />
        <meshStandardMaterial color="#ffffff" roughness={0.75} />
        <Edges color="#475569" threshold={15} />
      </mesh>

      {highlighted && (
        <FlashSquare
          key={`grid_spot_${spKey}`}
          position={[0, 0.095, 0]}
          size={Math.max(boardW, boardD) + 0.16}
          tone={spotlight?.tone ?? 'ok'}
          phase={spPhase}
        />
      )}

      {/* Individual 3D Tiles */}
      {Array.from({ length: rows }).map((_, r) =>
        Array.from({ length: cols }).map((__, c) => {
          const idx = r * cols + c;
          if (idx >= shownTiles) return null;
          const tx = -boardW / 2 + (c + 0.5) * cellW;
          const tz = -boardD / 2 + (r + 0.5) * cellD;
          const alt = (r + c) % 2 === 0;

          return (
            <mesh key={`tile_${r}_${c}`} position={[tx, 0.068, tz]} castShadow>
              <boxGeometry args={[cellW * 0.93, 0.055, cellD * 0.93]} />
              <meshStandardMaterial
                color={
                  alt
                    ? grid.tileColor ?? '#10b981'
                    : grid.accentColor ?? '#34d399'
                }
                roughness={0.35}
              />
              <Edges color="#0f172a" threshold={15} />
            </mesh>
          );
        })
      )}

      {/* Dimension Badges */}
      <SpriteBadge
        text={`总长 ${grid.widthLength}${grid.unit}（每块 ${grid.tileWidth}×${grid.tileHeight}${grid.unit}）`}
        position={[0, 0.16, boardD / 2 + 0.32]}
        bgColor="#0f172a"
        textColor="#ffffff"
        worldHeight={0.205}
      />
      <SpriteBadge
        text={`宽 ${grid.heightLength}${grid.unit}`}
        position={[boardW / 2 + 0.45, 0.16, 0]}
        bgColor="#334155"
        textColor="#ffffff"
        worldHeight={0.195}
      />
    </group>
  );
};

/* ============================================================================
 * Main Exported Stage Component: UniversalMathStage
 * ============================================================================ */

export const UniversalMathStage: React.FC<UniversalMathStageProps> = ({
  params,
  solution,
  progress,
  onProgressChange,
  onChangeParams,
  cameraPreset,
  show2DOverlay = true,
  revealVerdict = false,
  allowOrbitTouch,
  spotlight,
  explainMode = false,
}) => {
  const [internalParams, setInternalParams] = useState<UniversalMathParams>(params);

  useEffect(() => {
    setInternalParams(params);
  }, [params]);

  const activeParams = onChangeParams ? params : internalParams;
  const activeSolution = useMemo(
    () => solution ?? solveUniversalMath(activeParams),
    [solution, activeParams]
  );

  const sample = useMemo(
    () => sampleUniversalMath(activeParams, activeSolution, progress),
    [activeParams, activeSolution, progress]
  );

  const updateParams = (next: UniversalMathParams, resetProgress?: number) => {
    if (onChangeParams) {
      onChangeParams(next);
    } else {
      setInternalParams(next);
    }
    if (typeof resetProgress === 'number') {
      onProgressChange(resetProgress);
    }
  };

  const topPos: [number, number, number] = [0, 6.9, 0.35];
  const isoPos: [number, number, number] = [0.4, 4.6, 5.1];
  const sidePos: [number, number, number] = [0, 1.9, 6.1];
  const initialCamPos =
    cameraPreset === 'top_ortho' ? topPos : cameraPreset === 'side_low' ? sidePos : isoPos;

  const touchActionStyle = allowOrbitTouch ? 'none' : 'pan-y';
  const showFinalBadge = explainMode
    ? progress >= 0.9
    : Boolean(revealVerdict) || progress >= 0.9;
  const visibleEqCount =
    spotlight?.revealEquationLines ??
    Math.max(1, sample.activeStepIndex + 1);

  const arch = activeSolution.archetype;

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
      {/* Top Floating Status Capsules */}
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
          🧩 {sample.phaseLabel}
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
          {showFinalBadge ? activeSolution.summaryText : activeSolution.title}
        </span>
      </div>

      {/* 3D WebGL Composable Primitives Stage */}
      <div style={{ width: '100%', height: 236, touchAction: touchActionStyle }}>
        <Canvas
          shadows
          style={{ touchAction: touchActionStyle }}
          camera={{ position: initialCamPos, fov: 40, near: 0.1, far: 60 }}
          dpr={[1, 2]}
        >
          <color attach="background" args={['#eef2f6']} />
          <ambientLight intensity={0.88} />
          <directionalLight position={[5, 9, 6]} intensity={0.95} castShadow />
          <directionalLight position={[-4, 5, -3]} intensity={0.35} />

          <CameraRig
            preset={cameraPreset}
            topPos={topPos}
            isoPos={isoPos}
            sidePos={sidePos}
            lookAt={[0, 0.25, 0.05]}
            minDistance={3.0}
            maxDistance={15}
            allowOrbitTouch={allowOrbitTouch}
          />

          <mesh position={[0, -0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[14, 10]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.92} side={THREE.DoubleSide} />
          </mesh>

          <UniversalBarsGroup
            bars={activeSolution.bars}
            hasNodes={activeSolution.nodes.length > 0}
            hasGrid={Boolean(activeSolution.gridTiles)}
            solution={activeSolution}
            sample={sample}
            spotlight={spotlight}
          />

          <UniversalNodesLinksGroup
            nodes={activeSolution.nodes}
            links={activeSolution.links}
            hasBars={activeSolution.bars.length > 0}
            solution={activeSolution}
            sample={sample}
            spotlight={spotlight}
          />

          {activeSolution.gridTiles && (
            <UniversalGridTilesGroup
              grid={activeSolution.gridTiles}
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}
        </Canvas>
      </div>

      {/* 2D Step-Synced Equation & Snapshot Card */}
      {show2DOverlay && (
        <div
          style={{
            padding: '8px 12px',
            background: '#f8fafc',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            gap: 10,
            alignItems: 'stretch',
            flexWrap: 'wrap',
          }}
        >
          <div
            style={{
              background: '#ffffff',
              border: '1.5px solid #cbd5e1',
              borderRadius: 8,
              padding: '6px 10px',
              minWidth: 116,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'center',
              fontSize: 11,
              fontWeight: 800,
              color: '#1e293b',
            }}
          >
            <span style={{ color: '#64748b', fontSize: 10 }}>万能 3D 数学建模</span>
            <span style={{ fontSize: 12, color: '#1d4ed8', marginTop: 2, textAlign: 'center' }}>
              第 {sample.activeStepIndex + 1} / {Math.max(1, activeSolution.stepSnapshots.length)} 步
            </span>
          </div>

          <div
            style={{
              flex: 1,
              minWidth: 180,
              display: 'flex',
              flexDirection: 'column',
              gap: 3,
              justifyContent: 'center',
            }}
          >
            {activeSolution.equationLines.slice(0, visibleEqCount).map((line, idx) => {
              const isFlashed =
                Boolean(spotlight?.equationLines?.includes(idx)) ||
                idx === sample.activeStepIndex;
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

      {/* Interactive Explore Controls (Hidden during 🎬 动画讲解 mode) */}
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
          {/* Archetype Switcher */}
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: '#475569' }}>综合题型：</span>
            {(
              [
                { id: 'tea_scheduling' as UniversalArchetype, label: '沏茶时间统筹' },
                { id: 'pancake_optim' as UniversalArchetype, label: '烙饼统筹' },
                { id: 'pairing_handshake' as UniversalArchetype, label: '搭配/握手连线' },
                { id: 'tiered_discount' as UniversalArchetype, label: '分段计费' },
                { id: 'gcd_lcm_tiling' as UniversalArchetype, label: '公因数/倍数铺砖' },
                { id: 'age_invariant' as UniversalArchetype, label: '年龄差倍' },
                { id: 'custom_declarative' as UniversalArchetype, label: '买赠打折对比' },
              ] as const
            ).map((tab) => {
              const active = arch === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => updateParams(DEFAULT_UNIVERSAL_MATH_PRESETS[tab.id], 0)}
                  style={{
                    border: active ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                    borderRadius: 999,
                    padding: '2px 8px',
                    fontSize: 10,
                    fontWeight: 800,
                    background: active ? '#eff6ff' : '#f8fafc',
                    color: active ? '#1d4ed8' : '#475569',
                    cursor: 'pointer',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {/* Step / Progress Slider */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: '#334155', whiteSpace: 'nowrap' }}>
              分步推演：
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={progress}
              onChange={(e) => onProgressChange(parseFloat(e.target.value))}
              style={{ flex: 1, height: 18, margin: 0 }}
            />
            {activeSolution.stepSnapshots.map((snap, idx) => {
              const cnt = activeSolution.stepSnapshots.length;
              const targetP = cnt <= 1 ? 1 : idx / (cnt - 1);
              return (
                <button
                  key={snap.id}
                  type="button"
                  onClick={() => onProgressChange(targetP)}
                  style={{
                    border: '1px solid #cbd5e1',
                    borderRadius: 5,
                    padding: '2px 6px',
                    fontSize: 10,
                    fontWeight: 700,
                    background: sample.activeStepIndex === idx ? '#2563eb' : '#f8fafc',
                    color: sample.activeStepIndex === idx ? '#ffffff' : '#475569',
                    cursor: 'pointer',
                  }}
                >
                  第{idx + 1}步
                </button>
              );
            })}
          </div>

          {/* Archetype-Specific Interactive Parameters */}
          {arch === 'tea_scheduling' && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 11, fontWeight: 700 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span>烧水({activeParams.boilWaterMin ?? 8}分)</span>
                <input
                  type="range"
                  min={5}
                  max={14}
                  value={activeParams.boilWaterMin ?? 8}
                  onChange={(e) =>
                    updateParams({ ...activeParams, boilWaterMin: parseInt(e.target.value, 10) })
                  }
                  style={{ width: 80 }}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span>洗茶杯({activeParams.washCupMin ?? 2}分)</span>
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={activeParams.washCupMin ?? 2}
                  onChange={(e) =>
                    updateParams({ ...activeParams, washCupMin: parseInt(e.target.value, 10) })
                  }
                  style={{ width: 80 }}
                />
              </label>
            </div>
          )}

          {arch === 'pancake_optim' && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 11, fontWeight: 700 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span>饼数({activeParams.pancakeCount ?? 3}张)</span>
                <input
                  type="range"
                  min={2}
                  max={7}
                  value={activeParams.pancakeCount ?? 3}
                  onChange={(e) =>
                    updateParams({ ...activeParams, pancakeCount: parseInt(e.target.value, 10) })
                  }
                  style={{ width: 84 }}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span>每面({activeParams.minsPerSide ?? 3}分)</span>
                <input
                  type="range"
                  min={1}
                  max={6}
                  value={activeParams.minsPerSide ?? 3}
                  onChange={(e) =>
                    updateParams({ ...activeParams, minsPerSide: parseInt(e.target.value, 10) })
                  }
                  style={{ width: 84 }}
                />
              </label>
            </div>
          )}

          {arch === 'pairing_handshake' && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 11, fontWeight: 700 }}>
              <button
                type="button"
                onClick={() => updateParams({ ...activeParams, isHandshakeCycle: false, groupACount: 2, groupBCount: 3 }, 0)}
                style={{
                  border: !activeParams.isHandshakeCycle ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                  borderRadius: 6,
                  padding: '2px 7px',
                  fontSize: 10,
                  fontWeight: 800,
                  background: !activeParams.isHandshakeCycle ? '#eff6ff' : '#f8fafc',
                  cursor: 'pointer',
                }}
              >
                👕 m×n 穿搭连线
              </button>
              <button
                type="button"
                onClick={() => updateParams({ ...activeParams, isHandshakeCycle: true, groupACount: 5 }, 0)}
                style={{
                  border: activeParams.isHandshakeCycle ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                  borderRadius: 6,
                  padding: '2px 7px',
                  fontSize: 10,
                  fontWeight: 800,
                  background: activeParams.isHandshakeCycle ? '#eff6ff' : '#f8fafc',
                  cursor: 'pointer',
                }}
              >
                🤝 单循环握手赛
              </button>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span>{activeParams.isHandshakeCycle ? '人数' : '上装'}({activeParams.groupACount ?? 2})</span>
                <input
                  type="range"
                  min={activeParams.isHandshakeCycle ? 3 : 2}
                  max={activeParams.isHandshakeCycle ? 6 : 4}
                  value={activeParams.groupACount ?? 2}
                  onChange={(e) =>
                    updateParams({ ...activeParams, groupACount: parseInt(e.target.value, 10) })
                  }
                  style={{ width: 72 }}
                />
              </label>
              {!activeParams.isHandshakeCycle && (
                <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <span>下装({activeParams.groupBCount ?? 3})</span>
                  <input
                    type="range"
                    min={2}
                    max={5}
                    value={activeParams.groupBCount ?? 3}
                    onChange={(e) =>
                      updateParams({ ...activeParams, groupBCount: parseInt(e.target.value, 10) })
                    }
                    style={{ width: 72 }}
                  />
                </label>
              )}
            </div>
          )}

          {arch === 'tiered_discount' && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 11, fontWeight: 700 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span>总里程({activeParams.tripKm ?? 8}km)</span>
                <input
                  type="range"
                  min={4}
                  max={16}
                  value={activeParams.tripKm ?? 8}
                  onChange={(e) =>
                    updateParams({ ...activeParams, tripKm: parseInt(e.target.value, 10) })
                  }
                  style={{ width: 84 }}
                />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span>超出单价({activeParams.perExtraKmFare ?? 2}元)</span>
                <input
                  type="range"
                  min={1}
                  max={5}
                  value={activeParams.perExtraKmFare ?? 2}
                  onChange={(e) =>
                    updateParams({ ...activeParams, perExtraKmFare: parseInt(e.target.value, 10) })
                  }
                  style={{ width: 78 }}
                />
              </label>
            </div>
          )}

          {arch === 'gcd_lcm_tiling' && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 11, fontWeight: 700 }}>
              <button
                type="button"
                onClick={() => updateParams({ ...activeParams, isLcmMode: false, rectLength: 18, rectWidth: 12 }, 0)}
                style={{
                  border: !activeParams.isLcmMode ? '1.5px solid #059669' : '1px solid #cbd5e1',
                  borderRadius: 6,
                  padding: '2px 7px',
                  fontSize: 10,
                  fontWeight: 800,
                  background: !activeParams.isLcmMode ? '#ecfdf5' : '#f8fafc',
                  cursor: 'pointer',
                }}
              >
                最大公因数裁砖
              </button>
              <button
                type="button"
                onClick={() => updateParams({ ...activeParams, isLcmMode: true, rectLength: 6, rectWidth: 4 }, 0)}
                style={{
                  border: activeParams.isLcmMode ? '1.5px solid #2563eb' : '1px solid #cbd5e1',
                  borderRadius: 6,
                  padding: '2px 7px',
                  fontSize: 10,
                  fontWeight: 800,
                  background: activeParams.isLcmMode ? '#eff6ff' : '#f8fafc',
                  cursor: 'pointer',
                }}
              >
                最小公倍数拼正方形
              </button>
            </div>
          )}

          {arch === 'age_invariant' && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 11, fontWeight: 700 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <span>目标倍数({activeParams.targetMultiple ?? 3}倍)</span>
                <input
                  type="range"
                  min={2}
                  max={5}
                  value={activeParams.targetMultiple ?? 3}
                  onChange={(e) =>
                    updateParams({ ...activeParams, targetMultiple: parseInt(e.target.value, 10) })
                  }
                  style={{ width: 84 }}
                />
              </label>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
