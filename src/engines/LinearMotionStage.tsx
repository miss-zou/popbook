import React, { useMemo } from 'react';
import { Canvas } from '@react-three/fiber';
import { Edges, Line } from '@react-three/drei';
import { LinearMotionStageProps, MotionLandmark } from '../core/schema';
import { sampleLinearMotion } from '../core/solvers';
import { CameraRig } from './CameraRig';
import { SpriteBadge } from './SpriteBadge';
import { FlashDisc, FlashRibbon } from './Spotlight';

const TRACK_HALF_W = 3.1;

const LandmarkToyBlock: React.FC<{
  landmark: MotionLandmark;
  x: number;
  staggerIdx: number;
  highlighted?: boolean;
  spotlightPhase?: 'moving' | 'holding';
  pulseKey?: string | number;
}> = ({ landmark, x, staggerIdx, highlighted, spotlightPhase = 'holding', pulseKey }) => {
  const icon = landmark.icon ?? 'flag';
  // 3-tier stagger prevents adjacent landmarks (420m / 490m / 630m) from colliding on narrow screens
  const tier = staggerIdx % 3;
  const labelY = tier === 0 ? 0.84 : tier === 1 ? 1.16 : 1.46;

  return (
    <group position={[x, 0, -0.92]}>
      {highlighted && (
        <FlashDisc
          key={`lm-flash-${pulseKey}-${landmark.name}`}
          position={[0, 0.03, 0]}
          radius={0.42}
          tone="focus"
          phase={spotlightPhase}
        />
      )}

      {/* Sidewalk tick line to road */}
      <Line
        points={[
          [0, 0.02, 0.25],
          [0, 0.02, 0.92],
        ]}
        color={highlighted ? '#d97706' : '#94a3b8'}
        lineWidth={highlighted ? 2.4 : 1.5}
        dashed
        dashSize={0.08}
        gapSize={0.06}
      />

      {/* Thin vertical stem for elevated staggered labels */}
      {tier > 0 && (
        <Line
          points={[
            [0, 0.66, 0],
            [0, labelY - 0.1, 0],
          ]}
          color="#94a3b8"
          lineWidth={1.2}
        />
      )}

      {icon === 'flag' ? (
        <group>
          <mesh position={[0, 0.36, 0]} castShadow>
            <cylinderGeometry args={[0.03, 0.03, 0.72, 10]} />
            <meshStandardMaterial color="#64748b" />
          </mesh>
          <mesh position={[0.16, 0.58, 0]} castShadow>
            <boxGeometry args={[0.3, 0.18, 0.04]} />
            <meshStandardMaterial color="#f59e0b" />
          </mesh>
        </group>
      ) : (
        <group>
          <mesh position={[0, 0.24, 0]} castShadow receiveShadow>
            <boxGeometry args={[0.44, 0.42, 0.38]} />
            <meshStandardMaterial
              color={icon === 'post' ? '#dcfce7' : icon === 'shop' ? '#ffedd5' : '#dbeafe'}
              roughness={0.6}
            />
            <Edges color={highlighted ? '#d97706' : '#94a3b8'} />
          </mesh>
          <mesh position={[0, 0.54, 0]} rotation={[0, Math.PI / 4, 0]} castShadow>
            <coneGeometry args={[0.35, 0.24, 4]} />
            <meshStandardMaterial
              color={icon === 'post' ? '#16a34a' : icon === 'shop' ? '#ea580c' : '#2563eb'}
              roughness={0.5}
            />
          </mesh>
        </group>
      )}

      <SpriteBadge
        text={landmark.name}
        position={[0, labelY, 0]}
        bgColor={highlighted ? '#fef3c7' : 'rgba(255, 255, 255, 0.96)'}
        textColor={highlighted ? '#92400e' : '#334155'}
        borderColor={highlighted ? '#f59e0b' : '#cbd5e1'}
        worldHeight={0.255}
        renderOrder={highlighted ? 30 : 22}
      />
    </group>
  );
};

const ActorPawn: React.FC<{
  name: string;
  x: number;
  z: number;
  color: string;
  badgeBg: string;
  walkedLabel: string;
  bobPhase: number;
  isMoving: boolean;
  hideBadge?: boolean;
  highlighted?: boolean;
  spotlightPhase?: 'moving' | 'holding';
  pulseKey?: string | number;
}> = ({
  name,
  x,
  z,
  color,
  badgeBg,
  walkedLabel,
  bobPhase,
  isMoving,
  hideBadge = false,
  highlighted = false,
  spotlightPhase = 'holding',
  pulseKey,
}) => {
  const bobY = isMoving ? Math.abs(Math.sin(bobPhase * 14)) * 0.08 : 0;

  return (
    <group position={[x, bobY, z]}>
      {highlighted && (
        <FlashDisc
          key={`pawn-flash-${pulseKey}-${name}`}
          position={[0, 0.025, 0]}
          radius={0.35}
          tone="focus"
          phase={spotlightPhase}
        />
      )}

      {/* Shadow disc */}
      <mesh position={[0, 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[0.18, 20]} />
        <meshBasicMaterial color="#0f172a" transparent opacity={0.18} />
      </mesh>

      {/* Pawn body */}
      <mesh position={[0, 0.22, 0]} castShadow>
        <cylinderGeometry args={[0.11, 0.16, 0.35, 20]} />
        <meshStandardMaterial color={color} roughness={0.35} />
      </mesh>

      {/* Pawn head */}
      <mesh position={[0, 0.49, 0]} castShadow>
        <sphereGeometry args={[0.135, 20, 20]} />
        <meshStandardMaterial color="#fde68a" roughness={0.45} />
      </mesh>

      {/* Cap */}
      <mesh position={[0, 0.57, 0]} castShadow>
        <cylinderGeometry args={[0.14, 0.14, 0.065, 20]} />
        <meshStandardMaterial color={color} roughness={0.35} />
      </mesh>

      {!hideBadge && (
        <SpriteBadge
          text={`${name} ${walkedLabel}`}
          position={[0, 0.87, 0]}
          bgColor={badgeBg}
          textColor="#ffffff"
          borderColor="#ffffff"
          worldHeight={0.27}
          renderOrder={28}
        />
      )}
    </group>
  );
};

export const LinearMotionStage: React.FC<LinearMotionStageProps> = ({
  params,
  solution,
  progress,
  onProgressChange,
  cameraPreset,
  show2DOverlay,
  revealVerdict,
  allowOrbitTouch,
  spotlight,
  explainMode = false,
}) => {
  // 100% single-source-of-truth snapshot from core/solvers.ts
  const snapshot = useMemo(
    () => sampleLinearMotion(params, solution, progress),
    [params, solution, progress]
  );

  const canShowAnswer = explainMode
    ? progress >= 0.9 && snapshot.hasReachedEvent
    : Boolean(revealVerdict) || snapshot.hasReachedEvent;
  const touchActionStyle = allowOrbitTouch ? 'none' : 'pan-y';

  const maxTrackM = useMemo(() => {
    if (params.mode === 'meet') {
      return Math.max(params.totalDistanceM, 1);
    }
    const maxA = params.speedAMPerMin * solution.maxTimeMin;
    const maxB = params.totalDistanceM + params.speedBMPerMin * solution.maxTimeMin;
    return Math.max(maxA, maxB, params.totalDistanceM * 1.2, 1);
  }, [params, solution.maxTimeMin]);

  // Hide cramped meet-only landmarks when in long-distance pursuit mode (>1.5x initial distance)
  const visibleLandmarks = useMemo(() => {
    if (params.mode === 'pursuit' && maxTrackM > params.totalDistanceM * 1.5) {
      return [];
    }
    return [...(params.landmarks ?? [])].sort((a, b) => a.positionM - b.positionM);
  }, [params.landmarks, params.mode, maxTrackM, params.totalDistanceM]);

  const toWorldX = (m: number) =>
    -TRACK_HALF_W + (Math.min(Math.max(m, 0), maxTrackM) / maxTrackM) * (TRACK_HALF_W * 2);

  const xStartA = toWorldX(0);
  const xStartB = toWorldX(params.totalDistanceM);
  const xCurrA = toWorldX(snapshot.posAM);
  const xCurrB = toWorldX(snapshot.posBM);

  const isMoving = progress > 0.005 && !snapshot.hasReachedEvent && progress < 0.995;

  const topPos: [number, number, number] = [0, 7.6, 0.35];
  const isoPos: [number, number, number] = [0, 4.1, 6.1];
  const initialCamPos = cameraPreset === 'top_ortho' ? topPos : isoPos;

  // Show 2D segment diagram when user toggled 2D复核 OR when Explain Mode spotlights 2D segments/equations
  const showSegmentSvg =
    show2DOverlay || Boolean(spotlight?.walked || spotlight?.gap || spotlight?.event);

  const equationLinesToRender = useMemo(() => {
    if (spotlight?.revealEquationLines !== undefined) {
      return solution.equationLines.slice(0, spotlight.revealEquationLines);
    }
    if (canShowAnswer) {
      return show2DOverlay || Boolean(spotlight)
        ? solution.equationLines
        : solution.equationLines.slice(0, 2);
    }
    return solution.equationLines.slice(0, 1);
  }, [
    spotlight,
    canShowAnswer,
    show2DOverlay,
    solution.equationLines,
  ]);

  const highlightedEqSet = useMemo(
    () => new Set(spotlight?.equationLines ?? []),
    [spotlight?.equationLines]
  );

  // SVG 2D Segment Diagram geometry
  const svgW = 420;
  const padX = 28;
  const barW = svgW - padX * 2;
  const toSvgX = (m: number) => padX + (Math.min(Math.max(m, 0), maxTrackM) / maxTrackM) * barW;

  const svgX0 = toSvgX(0);
  const svgXInitB = toSvgX(params.totalDistanceM);
  const svgXA = toSvgX(snapshot.posAM);
  const svgXB = toSvgX(snapshot.posBM);

  return (
    <div
      style={{
        width: '100%',
        background: '#f8fafc',
        userSelect: 'none',
        touchAction: touchActionStyle,
      }}
    >
      {/* Upper Zone: 3D Miniature Street / Track Scene */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: showSegmentSvg ? 182 : 208,
          transition: 'height 0.18s ease',
          touchAction: touchActionStyle,
        }}
      >
        {/* Live Time Pill */}
        <div
          style={{
            position: 'absolute',
            top: 8,
            left: 10,
            zIndex: 25,
            display: 'flex',
            flexWrap: 'wrap',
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
            }}
          >
            ⏱ 出发 {Number(snapshot.tMin.toFixed(2))} {params.timeUnitLabel}
          </span>
          <span
            style={{
              background: canShowAnswer ? '#16a34a' : 'rgba(255,255,255,0.92)',
              color: canShowAnswer ? '#ffffff' : '#334155',
              border: canShowAnswer ? 'none' : '1px solid #cbd5e1',
              fontSize: 11,
              fontWeight: 800,
              padding: '3px 9px',
              borderRadius: 999,
            }}
          >
            {canShowAnswer
              ? `★ 已${params.mode === 'meet' ? '相遇' : '追上'}！（距${params.actorAName}起点 ${Number(solution.eventPositionM.toFixed(1))}${params.unitLabel}）`
              : `当前相距 ${snapshot.gapM}${params.unitLabel}`}
          </span>
        </div>

        <Canvas
          shadows
          style={{ touchAction: touchActionStyle }}
          camera={{ position: initialCamPos, fov: 40, near: 0.1, far: 60 }}
          dpr={[1, 2]}
        >
          <color attach="background" args={['#e8f1f8']} />
          <ambientLight intensity={0.85} />
          <directionalLight position={[4, 8, 5]} intensity={0.95} castShadow />

          <CameraRig
            preset={cameraPreset}
            topPos={topPos}
            isoPos={isoPos}
            minDistance={3.5}
            maxDistance={14}
            allowOrbitTouch={allowOrbitTouch}
          />

          <group>
            {/* Park meadow base */}
            <mesh position={[0, -0.05, -0.15]} receiveShadow>
              <boxGeometry args={[TRACK_HALF_W * 2 + 1.5, 0.08, 3.1]} />
              <meshStandardMaterial color="#dcfce7" roughness={0.92} />
            </mesh>

            {/* Roadbed */}
            <mesh position={[0, 0.005, 0]} receiveShadow>
              <boxGeometry args={[TRACK_HALF_W * 2 + 0.5, 0.03, 1.02]} />
              <meshStandardMaterial color="#475569" roughness={0.85} />
            </mesh>

            {/* Center dashed lane line */}
            <Line
              points={[
                [-TRACK_HALF_W, 0.026, 0],
                [TRACK_HALF_W, 0.026, 0],
              ]}
              color="#f8fafc"
              lineWidth={1.6}
              dashed
              dashSize={0.18}
              gapSize={0.14}
            />

            {/* Actor A walked ribbon (blue) */}
            {Math.abs(xCurrA - xStartA) > 0.02 && (
              <mesh position={[(xStartA + xCurrA) / 2, 0.024, -0.22]}>
                <boxGeometry args={[Math.abs(xCurrA - xStartA), 0.012, 0.22]} />
                <meshBasicMaterial color="#3b82f6" />
              </mesh>
            )}

            {/* Actor B walked ribbon (orange) */}
            {Math.abs(xCurrB - xStartB) > 0.02 && (
              <mesh position={[(xStartB + xCurrB) / 2, 0.024, 0.22]}>
                <boxGeometry args={[Math.abs(xCurrB - xStartB), 0.012, 0.22]} />
                <meshBasicMaterial color="#f97316" />
              </mesh>
            )}

            {/* Spotlight on walked ribbons */}
            {spotlight?.walked && (
              <group key={`walk-flash-${spotlight.pulseKey}`}>
                <FlashRibbon
                  x1={xStartA}
                  x2={xCurrA}
                  z={-0.22}
                  widthZ={0.28}
                  tone="focus"
                  phase={spotlight.phase}
                />
                <FlashRibbon
                  x1={xStartB}
                  x2={xCurrB}
                  z={0.22}
                  widthZ={0.28}
                  tone="focus"
                  phase={spotlight.phase}
                />
              </group>
            )}

            {/* Spotlight on remaining gap between A & B */}
            {spotlight?.gap && snapshot.gapM > 0.5 && (
              <FlashRibbon
                key={`gap-flash-${spotlight.pulseKey}`}
                x1={xCurrA}
                x2={xCurrB}
                y={0.038}
                z={0}
                widthZ={0.34}
                tone="bad"
                phase={spotlight.phase}
              />
            )}

            {/* Spotlight on meeting/catching event point */}
            {spotlight?.event && (
              <FlashDisc
                key={`ev-flash-${spotlight.pulseKey}`}
                position={[xCurrA, 0.032, 0]}
                radius={0.48}
                tone="ok"
                phase={spotlight.phase}
              />
            )}

            {/* Start Signpost A (0m) - Set at roadside z=0.88 so passing actors & foot rings never overlap */}
            <group position={[xStartA, 0, 0.88]}>
              <mesh position={[0, 0.15, 0]}>
                <cylinderGeometry args={[0.024, 0.024, 0.3, 8]} />
                <meshStandardMaterial color="#64748b" />
              </mesh>
              <SpriteBadge
                text={`${params.actorAName}起点(0)`}
                position={[0, 0.39, 0]}
                bgColor="#eff6ff"
                textColor="#1d4ed8"
                borderColor="#93c5fd"
                worldHeight={0.235}
                renderOrder={24}
              />
            </group>

            {/* Initial B Signpost (totalDistanceM) */}
            <group position={[xStartB, 0, 0.88]}>
              <mesh position={[0, 0.15, 0]}>
                <cylinderGeometry args={[0.024, 0.024, 0.3, 8]} />
                <meshStandardMaterial color="#64748b" />
              </mesh>
              <SpriteBadge
                text={`${params.actorBName}起点(${params.totalDistanceM}${params.unitLabel})`}
                position={[0, 0.39, 0]}
                bgColor="#fff7ed"
                textColor="#c2410c"
                borderColor="#fdba74"
                worldHeight={0.235}
                renderOrder={24}
              />
            </group>

            {/* Sorted & 3-tier Staggered Landmarks */}
            {visibleLandmarks.map((lm, i) => (
              <LandmarkToyBlock
                key={`${lm.name}-${i}`}
                landmark={lm}
                x={toWorldX(lm.positionM)}
                staggerIdx={i}
                highlighted={Boolean(
                  spotlight?.landmarkName && lm.name.includes(spotlight.landmarkName)
                )}
                spotlightPhase={spotlight?.phase}
                pulseKey={spotlight?.pulseKey}
              />
            ))}

            {/* Actor A & Actor B Pawns */}
            <ActorPawn
              name={params.actorAName}
              x={xCurrA}
              z={-0.22}
              color="#2563eb"
              badgeBg="#1d4ed8"
              walkedLabel={`${snapshot.distWalkedAM}${params.unitLabel}`}
              bobPhase={progress}
              isMoving={isMoving}
              hideBadge={snapshot.hasReachedEvent}
              highlighted={Boolean(spotlight?.actors?.includes('A'))}
              spotlightPhase={spotlight?.phase}
              pulseKey={spotlight?.pulseKey}
            />
            <ActorPawn
              name={params.actorBName}
              x={xCurrB}
              z={0.22}
              color="#ea580c"
              badgeBg="#c2410c"
              walkedLabel={`${snapshot.distWalkedBM}${params.unitLabel}`}
              bobPhase={progress + 0.25}
              isMoving={isMoving}
              hideBadge={snapshot.hasReachedEvent}
              highlighted={Boolean(spotlight?.actors?.includes('B'))}
              spotlightPhase={spotlight?.phase}
              pulseKey={spotlight?.pulseKey}
            />

            {/* Combined Non-Colliding Celebration Badge at Event Spot */}
            {snapshot.hasReachedEvent && (
              <SpriteBadge
                text={`⭐ ${params.mode === 'meet' ? '相遇' : '追上'}！${params.actorAName}${snapshot.distWalkedAM}${params.unitLabel} · ${params.actorBName}${snapshot.distWalkedBM}${params.unitLabel}`}
                position={[xCurrA, 1.06, 0]}
                bgColor="#16a34a"
                textColor="#ffffff"
                borderColor="#fde047"
                worldHeight={0.28}
                renderOrder={32}
              />
            )}
          </group>
        </Canvas>
      </div>

      {/* Lower Zone: Collapsible 2D Segment Diagram + Equation Card + Timeline Scrub */}
      {(showSegmentSvg || equationLinesToRender.length > 0 || !explainMode) && (
      <div
        style={{
          background: showSegmentSvg ? '#eff6ff' : '#ffffff',
          borderTop: '1px solid #dbeafe',
          padding: '7px 12px 9px',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        {showSegmentSvg && (
          <>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                fontSize: 11,
                gap: 6,
              }}
            >
              <span style={{ fontWeight: 800, color: '#1e3a8a' }}>
                📏 同源线段图（{params.actorAName} {params.speedAMPerMin}
                {params.unitLabel}/{params.timeUnitLabel} · {params.actorBName}{' '}
                {params.speedBMPerMin}
                {params.unitLabel}/{params.timeUnitLabel}）
              </span>
              {canShowAnswer && solution.nearestLandmarkHint && (
                <span style={{ fontSize: 10, fontWeight: 700, color: '#0f766e' }}>
                  {solution.nearestLandmarkHint}
                </span>
              )}
            </div>

            <svg
              viewBox={`0 0 ${svgW} 76`}
              style={{
                width: '100%',
                height: 78,
                background: '#f8fafc',
                borderRadius: 8,
                border: '1px solid #e2e8f0',
              }}
            >
              <text
                x={svgX0}
                y={13}
                textAnchor="start"
                fontSize={9.5}
                fontWeight={700}
                fill="#1d4ed8"
              >
                {params.actorAName}: {snapshot.distWalkedAM}
                {params.unitLabel}
              </text>
              <text
                x={padX + barW}
                y={13}
                textAnchor="end"
                fontSize={9.5}
                fontWeight={700}
                fill="#c2410c"
              >
                {params.actorBName}: {snapshot.distWalkedBM}
                {params.unitLabel}
              </text>

              {snapshot.gapM > 0.5 && (
                <g
                  key={spotlight?.gap ? `svg-gap-${spotlight.pulseKey}` : 'svg-gap'}
                  className={spotlight?.gap ? 'pb-flash' : undefined}
                >
                  <line
                    x1={Math.min(svgXA, svgXB)}
                    y1={20}
                    x2={Math.max(svgXA, svgXB)}
                    y2={20}
                    stroke="#dc2626"
                    strokeWidth={spotlight?.gap ? 2.4 : 1.6}
                    strokeDasharray="4 3"
                  />
                  <text
                    x={svgW / 2}
                    y={13}
                    textAnchor="middle"
                    fontSize={9.5}
                    fontWeight={800}
                    fill="#dc2626"
                  >
                    相距 {snapshot.gapM}
                    {params.unitLabel}
                  </text>
                </g>
              )}

              <line
                x1={svgX0}
                y1={31}
                x2={padX + barW}
                y2={31}
                stroke="#cbd5e1"
                strokeWidth={5}
                strokeLinecap="round"
              />

              {Math.abs(svgXA - svgX0) > 0.5 && (
                <line
                  key={spotlight?.walked ? `svg-wa-${spotlight.pulseKey}` : 'svg-wa'}
                  className={spotlight?.walked ? 'pb-flash' : undefined}
                  x1={svgX0}
                  y1={28}
                  x2={svgXA}
                  y2={28}
                  stroke="#2563eb"
                  strokeWidth={6}
                  strokeLinecap="round"
                />
              )}

              {Math.abs(svgXB - svgXInitB) > 0.5 && (
                <line
                  key={spotlight?.walked ? `svg-wb-${spotlight.pulseKey}` : 'svg-wb'}
                  className={spotlight?.walked ? 'pb-flash' : undefined}
                  x1={Math.min(svgXInitB, svgXB)}
                  y1={34}
                  x2={Math.max(svgXInitB, svgXB)}
                  y2={34}
                  stroke="#ea580c"
                  strokeWidth={6}
                  strokeLinecap="round"
                />
              )}

              {visibleLandmarks.map((lm, idx) => {
                const lx = toSvgX(lm.positionM);
                const textY = idx % 2 === 0 ? 55 : 69;
                const tickEnd = idx % 2 === 0 ? 45 : 59;
                return (
                  <g key={`svg-lm-${idx}`}>
                    <line
                      x1={lx}
                      y1={35}
                      x2={lx}
                      y2={tickEnd}
                      stroke="#94a3b8"
                      strokeWidth={1.3}
                    />
                    <text
                      x={lx}
                      y={textY}
                      textAnchor="middle"
                      fontSize={9}
                      fill="#475569"
                      fontWeight={700}
                    >
                      {lm.name}
                    </text>
                  </g>
                );
              })}

              <circle cx={svgXA} cy={28} r={5} fill="#2563eb" stroke="#fff" strokeWidth={1.5} />
              <circle cx={svgXB} cy={34} r={5} fill="#ea580c" stroke="#fff" strokeWidth={1.5} />
            </svg>
          </>
        )}

        {/* Equation Lines Card (progressive in Explain Mode, spoiler-gated in Explore Mode) */}
        {equationLinesToRender.length > 0 && (
          <div
            style={{
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: 8,
              padding: '5px 8px',
              fontSize: 11,
              color: '#1e293b',
              lineHeight: 1.42,
              display: 'flex',
              flexDirection: 'column',
              gap: 2,
            }}
          >
            {equationLinesToRender.map((line, idx) => {
              const isFlashingLine = highlightedEqSet.has(idx);
              return (
                <div
                  key={
                    isFlashingLine
                      ? `eq-${idx}-${spotlight?.pulseKey}`
                      : `eq-${idx}`
                  }
                  className={isFlashingLine ? 'pb-flash-bg' : undefined}
                  style={{
                    fontWeight: idx === 0 || isFlashingLine ? 800 : 600,
                    color: idx === 0 ? '#1d4ed8' : '#334155',
                    borderRadius: 5,
                    padding: isFlashingLine ? '2px 5px' : '0 2px',
                  }}
                >
                  {line}
                </div>
              );
            })}
            {!canShowAnswer && !spotlight && solution.equationLines.length > 1 && (
              <div style={{ fontSize: 10, color: '#64748b' }}>
                💡 先观察速度想一想，或点右侧「{params.mode === 'meet' ? '相遇' : '追上'}时刻」揭晓方程求解（点上方「2D复核」展开线段图）
              </div>
            )}
          </div>
        )}

        {/* Timeline Scrub Slider (hidden in 🎬 动画讲解 mode so transport bar sits cleanly right below) */}
        {!explainMode && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                fontSize: 11,
                gap: 4,
              }}
            >
              <span style={{ fontWeight: 800, color: '#334155' }}>
                {canShowAnswer
                  ? `拖动时间轴（0 ～ ${Number(solution.maxTimeMin.toFixed(1))} ${params.timeUnitLabel}）`
                  : '拖动时间轴观察运动'}
              </span>
              <div style={{ display: 'flex', gap: 5 }}>
                <button
                  type="button"
                  onClick={() => onProgressChange(0)}
                  style={{
                    border: '1px solid #cbd5e1',
                    borderRadius: 5,
                    padding: '1px 6px',
                    fontSize: 10,
                    fontWeight: 700,
                    background: progress < 0.02 ? '#2563eb' : '#fff',
                    color: progress < 0.02 ? '#fff' : '#475569',
                    cursor: 'pointer',
                  }}
                >
                  出发 0
                </button>
                {solution.maxTimeMin >= 1 && (
                  <button
                    type="button"
                    onClick={() => onProgressChange(Math.min(1, 1 / solution.maxTimeMin))}
                    style={{
                      border: '1px solid #cbd5e1',
                      borderRadius: 5,
                      padding: '1px 6px',
                      fontSize: 10,
                      fontWeight: 700,
                      background: Math.abs(snapshot.tMin - 1) < 0.08 ? '#2563eb' : '#fff',
                      color: Math.abs(snapshot.tMin - 1) < 0.08 ? '#fff' : '#475569',
                      cursor: 'pointer',
                    }}
                  >
                    1{params.timeUnitLabel}
                  </button>
                )}
                {solution.canMeetOrCatch && (
                  <button
                    type="button"
                    onClick={() =>
                      onProgressChange(
                        solution.maxTimeMin > 0 ? solution.eventTimeMin / solution.maxTimeMin : 1
                      )
                    }
                    style={{
                      border: '1px solid #cbd5e1',
                      borderRadius: 5,
                      padding: '1px 6px',
                      fontSize: 10,
                      fontWeight: 700,
                      background: snapshot.hasReachedEvent ? '#16a34a' : '#fff',
                      color: snapshot.hasReachedEvent ? '#fff' : '#475569',
                      cursor: 'pointer',
                    }}
                  >
                    {params.mode === 'meet' ? '相遇时刻' : '追上时刻'}
                  </button>
                )}
              </div>
            </div>

            <input
              type="range"
              min={0}
              max={1}
              step={0.005}
              value={progress}
              onChange={(e) => onProgressChange(parseFloat(e.target.value))}
              style={{ width: '100%', height: 22, margin: 0 }}
            />
          </div>
        )}
      </div>
      )}
    </div>
  );
};
