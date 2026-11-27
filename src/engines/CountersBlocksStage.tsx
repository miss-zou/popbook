import React, { useEffect, useMemo, useState } from 'react';
import { Canvas } from '@react-three/fiber';
import { Edges, Line } from '@react-three/drei';
import * as THREE from 'three';
import { CameraPreset, StageSpotlight } from '../core/schema';
import {
  CountersBlocksMode,
  CountersBlocksParams,
  CountersBlocksSample,
  CountersBlocksSolution,
  DEFAULT_COUNTERS_PRESETS,
  sampleCountersBlocks,
  solveCountersBlocks,
} from '../core/numberAlgebraSolvers';
import { CameraRig } from './CameraRig';
import { FlashDisc, FlashMesh, FlashSquare } from './Spotlight';
import { SpriteBadge } from './SpriteBadge';

export interface CountersBlocksStageProps {
  params: CountersBlocksParams;
  solution?: CountersBlocksSolution;
  progress: number;
  onProgressChange: (next: number) => void;
  onChangeParams?: (next: CountersBlocksParams) => void;
  cameraPreset: CameraPreset;
  show2DOverlay?: boolean;
  revealVerdict?: boolean;
  allowOrbitTouch: boolean;
  spotlight?: StageSpotlight | null;
  explainMode?: boolean;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** Coordinates for a 2x5 Ten-Frame centered at (centerX, centerZ) */
function tenFrameSlotPos(
  centerX: number,
  centerZ: number,
  slotIndex: number
): [number, number, number] {
  const idx = Math.max(0, slotIndex);
  const row = Math.floor(idx / 5); // 0 = top row, 1 = bottom row, >=2 overflow row
  const col = idx % 5;
  const stepX = 0.44;
  const stepZ = 0.46;
  const x = centerX + (col - 2) * stepX;
  const z = centerZ + (row - 0.5) * stepZ;
  return [x, 0.2, z];
}

/* ============================================================================
 * Sub-Scene 1: 3D Dual Ten-Frame Workbench (make_ten_add & break_ten_sub)
 * ============================================================================ */

const TenFrameTrayMesh: React.FC<{
  centerX: number;
  centerZ: number;
  title: string;
  titleBg: string;
  highlightTone?: 'focus' | 'ok' | 'bad' | null;
  phase: 'moving' | 'holding';
}> = ({ centerX, centerZ, title, titleBg, highlightTone, phase }) => {
  const width = 2.42;
  const depth = 1.12;
  const cellW = 0.44;
  const cellD = 0.46;

  const gridLines = useMemo(() => {
    const segs: Array<[[number, number, number], [number, number, number]]> = [];
    const x0 = centerX - (5 * cellW) / 2;
    const x1 = centerX + (5 * cellW) / 2;
    const z0 = centerZ - cellD;
    const z1 = centerZ + cellD;
    const y = 0.068;

    for (let c = 0; c <= 5; c++) {
      const x = x0 + c * cellW;
      segs.push([
        [x, y, z0],
        [x, y, z1],
      ]);
    }
    for (let r = 0; r <= 2; r++) {
      const z = z0 + r * cellD;
      segs.push([
        [x0, y, z],
        [x1, y, z],
      ]);
    }
    return segs;
  }, [centerX, centerZ]);

  return (
    <group>
      {/* Tray base */}
      <mesh position={[centerX, 0.03, centerZ]} receiveShadow>
        <boxGeometry args={[width, 0.06, depth]} />
        <meshStandardMaterial color="#ffffff" roughness={0.65} />
        <Edges color="#94a3b8" threshold={15} />
      </mesh>

      {/* Crisp 2x5 Ten-Frame grid lines */}
      {gridLines.map((pts, i) => (
        <Line key={i} points={pts} color="#64748b" lineWidth={1.8} />
      ))}

      {/* Spotlight highlight over entire Ten-Frame */}
      {highlightTone && (
        <FlashMesh
          tone={highlightTone}
          phase={phase}
          position={[centerX, 0.075, centerZ]}
          rotation={[-Math.PI / 2, 0, 0]}
          maxOpacity={0.55}
        >
          <planeGeometry args={[width + 0.1, depth + 0.1]} />
        </FlashMesh>
      )}

      <SpriteBadge
        text={title}
        position={[centerX, 0.62, centerZ - 0.72]}
        bgColor={titleBg}
        textColor="#ffffff"
        borderColor="#ffffff"
        worldHeight={0.27}
      />
    </group>
  );
};

const TenFrameScene: React.FC<{
  solution: CountersBlocksSolution;
  sample: CountersBlocksSample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const leftX = -1.48;
  const rightX = 1.48;
  const frameZ = -0.05;
  const spPhase = spotlight?.phase ?? 'holding';

  const leftTargeted = Boolean(
    spotlight?.cells?.some((c) => c.row === 0) || sample.tenCompletedFlash
  );
  const rightTargeted = Boolean(spotlight?.cells?.some((c) => c.row === 1));
  const leftTone =
    sample.tenCompletedFlash || spotlight?.event
      ? 'ok'
      : spotlight?.cells?.find((c) => c.row === 0)?.tone ?? spotlight?.tone ?? null;
  const rightTone =
    spotlight?.cells?.find((c) => c.row === 1)?.tone ?? spotlight?.tone ?? null;

  if (solution.mode === 'make_ten_add') {
    const a = solution.operandA;
    const b = solution.operandB;
    const need = solution.needToTen;
    const t = sample.transferRatio;
    const isFullTenNow = solution.hasRegrouping && t >= 0.96;

    return (
      <group>
        <TenFrameTrayMesh
          centerX={leftX}
          centerZ={frameZ}
          title={isFullTenNow ? '🎉 凑满整十: 10' : `左框: ${a}`}
          titleBg={isFullTenNow ? '#059669' : '#2563eb'}
          highlightTone={leftTargeted ? leftTone : null}
          phase={spPhase}
        />
        <TenFrameTrayMesh
          centerX={rightX}
          centerZ={frameZ}
          title={
            solution.hasRegrouping && t >= 0.96
              ? `右框余: ${solution.remAfterMakeTen}`
              : `右框: ${b}`
          }
          titleBg="#ea580c"
          highlightTone={rightTargeted ? rightTone : null}
          phase={spPhase}
        />

        {/* Static A blocks in Left Frame */}
        {Array.from({ length: a }).map((_, idx) => {
          const pos = tenFrameSlotPos(leftX, frameZ, idx);
          return (
            <mesh key={`a_${idx}`} position={pos} castShadow>
              <boxGeometry args={[0.34, 0.26, 0.34]} />
              <meshStandardMaterial
                color={isFullTenNow ? '#10b981' : '#3b82f6'}
                roughness={0.32}
              />
              <Edges color="#1e3a8a" threshold={15} />
            </mesh>
          );
        })}

        {/* B blocks: first `need` hop smoothly to fill Left Ten-Frame! */}
        {Array.from({ length: b }).map((_, idx) => {
          const startPos = tenFrameSlotPos(rightX, frameZ, idx);
          const isMover = solution.hasRegrouping ? idx < need : true;
          const destSlot = a + idx;
          const endPos = isMover
            ? tenFrameSlotPos(leftX, frameZ, destSlot)
            : tenFrameSlotPos(rightX, frameZ, idx);

          const curX = lerp(startPos[0], endPos[0], isMover ? t : 0);
          const curZ = lerp(startPos[2], endPos[2], isMover ? t : 0);
          const arcY = isMover ? Math.sin(t * Math.PI) * 0.95 : 0;
          const curY = startPos[1] + arcY;

          return (
            <group key={`b_${idx}`} position={[curX, curY, curZ]}>
              <mesh castShadow>
                <boxGeometry args={[0.34, 0.26, 0.34]} />
                <meshStandardMaterial
                  color={isMover && isFullTenNow ? '#34d399' : '#f97316'}
                  roughness={0.32}
                />
                <Edges color="#9a3412" threshold={15} />
              </mesh>
              {isMover && t > 0.05 && t < 0.98 && idx === 0 && (
                <SpriteBadge
                  text={`搬 ${need} 凑十`}
                  position={[0, 0.38, 0]}
                  bgColor="#fef3c7"
                  textColor="#92400e"
                  borderColor="#f59e0b"
                  worldHeight={0.23}
                />
              )}
            </group>
          );
        })}

        {/* Result Banner when combined */}
        {sample.combineRatio > 0.55 && (
          <SpriteBadge
            text={
              solution.hasRegrouping
                ? `10 + ${solution.remAfterMakeTen} = ${solution.result}`
                : `${a} + ${b} = ${solution.result}`
            }
            position={[0, 0.95, 0.65]}
            bgColor="#047857"
            textColor="#ffffff"
            borderColor="#a7f3d0"
            worldHeight={0.32}
          />
        )}
      </group>
    );
  }

  // break_ten_sub (e.g. 15 - 8 = 7)
  const b = solution.operandB;
  const onesA = solution.onesPartA;
  const t = sample.transferRatio;
  const c = sample.combineRatio;

  return (
    <group>
      <TenFrameTrayMesh
        centerX={leftX}
        centerZ={frameZ}
        title={
          solution.hasRegrouping && t >= 0.95
            ? `破十剩: ${solution.leftAfterBreakTen}`
            : '整十框: 10'
        }
        titleBg={solution.hasRegrouping && t >= 0.95 ? '#059669' : '#2563eb'}
        highlightTone={leftTargeted ? leftTone : null}
        phase={spPhase}
      />
      <TenFrameTrayMesh
        centerX={rightX}
        centerZ={frameZ}
        title={`零头框: ${onesA}`}
        titleBg="#0d9488"
        highlightTone={rightTargeted ? rightTone : null}
        phase={spPhase}
      />

      {/* Removed zone mat in front */}
      <mesh position={[0, 0.015, 1.05]} receiveShadow>
        <boxGeometry args={[3.4, 0.03, 0.62]} />
        <meshStandardMaterial color="#fee2e2" roughness={0.8} />
        <Edges color="#fca5a5" threshold={15} />
      </mesh>

      {/* 10 blocks in Left Ten-Frame */}
      {Array.from({ length: 10 }).map((_, idx) => {
        const startPos = tenFrameSlotPos(leftX, frameZ, idx);
        // Remove last `b` blocks from left 10-frame when hasRegrouping
        const isRemoved = solution.hasRegrouping && idx >= 10 - b;
        const removedIdx = idx - (10 - b);
        const targetPos: [number, number, number] = [
          -1.35 + removedIdx * 0.34,
          0.16,
          1.05,
        ];

        // Remaining blocks gently shift slightly right during combineRatio
        const keepShiftX = !isRemoved && solution.hasRegrouping ? c * 0.22 : 0;
        const curX = isRemoved ? lerp(startPos[0], targetPos[0], t) : startPos[0] + keepShiftX;
        const curZ = isRemoved ? lerp(startPos[2], targetPos[2], t) : startPos[2];
        const curY = isRemoved
          ? lerp(startPos[1], targetPos[1], t) + Math.sin(t * Math.PI) * 0.65
          : startPos[1];

        return (
          <mesh key={`ten_${idx}`} position={[curX, curY, curZ]} castShadow>
            <boxGeometry args={[0.32, 0.25, 0.32]} />
            <meshStandardMaterial
              color={isRemoved && t > 0.3 ? '#f87171' : '#3b82f6'}
              transparent={isRemoved && t > 0.8}
              opacity={isRemoved ? lerp(1, 0.42, t) : 1}
              roughness={0.35}
            />
            <Edges color={isRemoved ? '#b91c1c' : '#1d4ed8'} threshold={15} />
          </mesh>
        );
      })}

      {/* Ones blocks in Right Ten-Frame */}
      {Array.from({ length: onesA }).map((_, idx) => {
        const startPos = tenFrameSlotPos(rightX, frameZ, idx);
        const isRemovedPlain = !solution.hasRegrouping && idx >= onesA - b;
        const removedIdx = idx - (onesA - b);
        const targetPos: [number, number, number] = [-0.8 + removedIdx * 0.36, 0.16, 1.05];
        const keepShiftX = !isRemovedPlain && solution.hasRegrouping ? -c * 0.22 : 0;

        const curX = isRemovedPlain
          ? lerp(startPos[0], targetPos[0], t)
          : startPos[0] + keepShiftX;
        const curZ = isRemovedPlain ? lerp(startPos[2], targetPos[2], t) : startPos[2];
        const curY = isRemovedPlain
          ? lerp(startPos[1], targetPos[1], t) + Math.sin(t * Math.PI) * 0.6
          : startPos[1];

        return (
          <mesh key={`ones_${idx}`} position={[curX, curY, curZ]} castShadow>
            <boxGeometry args={[0.32, 0.25, 0.32]} />
            <meshStandardMaterial
              color={isRemovedPlain && t > 0.3 ? '#f87171' : '#14b8a6'}
              transparent={isRemovedPlain && t > 0.8}
              opacity={isRemovedPlain ? lerp(1, 0.42, t) : 1}
              roughness={0.35}
            />
            <Edges color="#0f766e" threshold={15} />
          </mesh>
        );
      })}

      {t > 0.5 && (
        <SpriteBadge
          text={`减走 ${b} ${solution.unitLabel}`}
          position={[0, 0.42, 1.08]}
          bgColor="#fef2f2"
          textColor="#b91c1c"
          borderColor="#f87171"
          worldHeight={0.22}
        />
      )}

      {c > 0.55 && (
        <SpriteBadge
          text={
            solution.hasRegrouping
              ? `${solution.leftAfterBreakTen} + ${onesA} = ${solution.result}`
              : `10 + ${onesA - b} = ${solution.result}`
          }
          position={[0, 0.92, 0.2]}
          bgColor="#047857"
          textColor="#ffffff"
          borderColor="#a7f3d0"
          worldHeight={0.32}
        />
      )}
    </group>
  );
};

/* ============================================================================
 * Sub-Scene 2: 3D Base-10 Place-Value Mat (place_value_column)
 * ============================================================================ */

const PlaceValueScene: React.FC<{
  solution: CountersBlocksSolution;
  sample: CountersBlocksSample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const cd = solution.columnDetail!;
  const isAdd = cd.operator === '+';
  const showThousands = cd.digitsResult.thousands > 0 || cd.carryHundredsToThousands > 0;

  const colX = showThousands
    ? { thousands: -2.4, hundreds: -0.95, tens: 0.55, ones: 1.95 }
    : { thousands: -3.2, hundreds: -1.55, tens: 0.15, ones: 1.75 };

  const spPhase = spotlight?.phase ?? 'holding';
  const isColHighlighted = (colRowId: number) =>
    Boolean(spotlight?.cells?.some((c) => c.row === colRowId));

  const mergeDone = sample.mergeRowsRatio > 0.65;
  const dispDigits = mergeDone ? cd.digitsResult : cd.digitsA;

  return (
    <group>
      {/* Place-Value Column Mats */}
      {[
        ...(showThousands
          ? [{ id: 3, x: colX.thousands, w: 1.2, label: '千位(1000)', color: '#ede9fe', border: '#8b5cf6' }]
          : []),
        { id: 2, x: colX.hundreds, w: 1.38, label: '百位板(10×10)', color: '#ecfdf5', border: '#10b981' },
        { id: 1, x: colX.tens, w: 1.38, label: '十位条(10×1)', color: '#eff6ff', border: '#3b82f6' },
        { id: 0, x: colX.ones, w: 1.38, label: '个位块(1×1)', color: '#fffbeb', border: '#f59e0b' },
      ].map((col) => (
        <group key={col.id}>
          <mesh position={[col.x, 0.02, 0]} receiveShadow>
            <boxGeometry args={[col.w, 0.04, 2.15]} />
            <meshStandardMaterial color={col.color} roughness={0.8} />
            <Edges color={col.border} threshold={15} />
          </mesh>
          {isColHighlighted(col.id) && (
            <FlashSquare
              position={[col.x, 0.055, 0]}
              size={col.w}
              tone={spotlight?.tone ?? 'ok'}
              phase={spPhase}
            />
          )}
          <SpriteBadge
            text={col.label}
            position={[col.x, 0.14, -1.2]}
            bgColor="#1e293b"
            textColor="#ffffff"
            borderColor={col.border}
            worldHeight={0.22}
          />
        </group>
      ))}

      {/* Thousands Cubes */}
      {showThousands &&
        Array.from({ length: mergeDone ? cd.digitsResult.thousands : cd.digitsA.thousands }).map(
          (_, i) => (
            <mesh
              key={`th_${i}`}
              position={[colX.thousands, 0.36 + i * 0.66, 0]}
              castShadow
            >
              <boxGeometry args={[0.62, 0.62, 0.62]} />
              <meshStandardMaterial color="#8b5cf6" roughness={0.35} />
              <Edges color="#4c1d95" threshold={15} />
            </mesh>
          )
        )}

      {/* Hundreds 10x10 Flats */}
      {Array.from({ length: dispDigits.hundreds }).map((_, i) => (
        <mesh
          key={`hA_${i}`}
          position={[
            colX.hundreds + (i % 2 - 0.3) * 0.12,
            0.09 + i * 0.095,
            mergeDone ? 0 : -0.42,
          ]}
          castShadow
        >
          <boxGeometry args={[0.82, 0.075, 0.82]} />
          <meshStandardMaterial color="#10b981" roughness={0.35} />
          <Edges color="#065f46" threshold={15} />
        </mesh>
      ))}
      {isAdd &&
        !mergeDone &&
        Array.from({ length: cd.digitsB.hundreds }).map((_, i) => (
          <mesh
            key={`hB_${i}`}
            position={[colX.hundreds, 0.09 + i * 0.095, lerp(0.48, 0, sample.mergeRowsRatio)]}
            castShadow
          >
            <boxGeometry args={[0.82, 0.075, 0.82]} />
            <meshStandardMaterial color="#34d399" roughness={0.35} />
            <Edges color="#047857" threshold={15} />
          </mesh>
        ))}

      {/* Tens 10x1 Rods */}
      {Array.from({ length: dispDigits.tens }).map((_, i) => {
        const colIdx = i % 5;
        const rowIdx = Math.floor(i / 5);
        return (
          <mesh
            key={`tA_${i}`}
            position={[
              colX.tens + (colIdx - 2) * 0.22,
              0.12 + rowIdx * 0.16,
              mergeDone ? 0 : -0.42 + rowIdx * 0.15,
            ]}
            castShadow
          >
            <boxGeometry args={[0.16, 0.14, 0.72]} />
            <meshStandardMaterial color="#3b82f6" roughness={0.35} />
            <Edges color="#1e3a8a" threshold={15} />
          </mesh>
        );
      })}
      {isAdd &&
        !mergeDone &&
        Array.from({ length: cd.digitsB.tens }).map((_, i) => {
          const colIdx = i % 5;
          const rowIdx = Math.floor(i / 5);
          return (
            <mesh
              key={`tB_${i}`}
              position={[
                colX.tens + (colIdx - 2) * 0.22,
                0.12 + rowIdx * 0.16,
                lerp(0.52, 0, sample.mergeRowsRatio),
              ]}
              castShadow
            >
              <boxGeometry args={[0.16, 0.14, 0.72]} />
              <meshStandardMaterial color="#60a5fa" roughness={0.35} />
              <Edges color="#1d4ed8" threshold={15} />
            </mesh>
          );
        })}

      {/* Ones 1x1 Unit Cubes */}
      {Array.from({ length: dispDigits.ones }).map((_, i) => {
        const colIdx = i % 5;
        const rowIdx = Math.floor(i / 5);
        return (
          <mesh
            key={`oA_${i}`}
            position={[
              colX.ones + (colIdx - 2) * 0.23,
              0.12,
              (mergeDone ? -0.15 : -0.58) + rowIdx * 0.24,
            ]}
            castShadow
          >
            <boxGeometry args={[0.18, 0.18, 0.18]} />
            <meshStandardMaterial color="#f59e0b" roughness={0.35} />
            <Edges color="#92400e" threshold={15} />
          </mesh>
        );
      })}
      {isAdd &&
        !mergeDone &&
        Array.from({ length: cd.digitsB.ones }).map((_, i) => {
          const colIdx = i % 5;
          const rowIdx = Math.floor(i / 5);
          return (
            <mesh
              key={`oB_${i}`}
              position={[
                colX.ones + (colIdx - 2) * 0.23,
                0.12,
                lerp(0.32 + rowIdx * 0.24, 0.08 + rowIdx * 0.24, sample.mergeRowsRatio),
              ]}
              castShadow
            >
              <boxGeometry args={[0.18, 0.18, 0.18]} />
              <meshStandardMaterial color="#fb923c" roughness={0.35} />
              <Edges color="#9a3412" threshold={15} />
            </mesh>
          );
        })}

      {/* Animated Regrouping Bundle: Carry 10 Ones -> 1 Ten Rod, or Borrow 1 Ten -> 10 Ones */}
      {(cd.carryOnesToTens > 0 || cd.borrowFromTens) &&
        sample.onesRegroupRatio > 0.04 &&
        !mergeDone && (
          <group
            position={[
              cd.carryOnesToTens > 0
                ? lerp(colX.ones, colX.tens, sample.onesRegroupRatio)
                : lerp(colX.tens, colX.ones, sample.onesRegroupRatio),
              0.38 + Math.sin(sample.onesRegroupRatio * Math.PI) * 0.68,
              0.1,
            ]}
          >
            <mesh castShadow>
              <boxGeometry args={[0.2, 0.18, 0.72]} />
              <meshStandardMaterial color="#ef4444" roughness={0.28} />
              <Edges color="#fef08a" threshold={15} />
            </mesh>
            <SpriteBadge
              text={cd.carryOnesToTens > 0 ? '满10合1条进位!' : '退1条拆10块!'}
              position={[0, 0.34, 0]}
              bgColor="#dc2626"
              textColor="#ffffff"
              borderColor="#fde047"
              worldHeight={0.24}
            />
          </group>
        )}

      {/* Animated Regrouping Bundle: Carry 10 Tens -> 1 Hundred Flat, or Borrow 1 Hundred -> 10 Tens */}
      {(cd.carryTensToHundreds > 0 || cd.borrowFromHundreds) &&
        sample.tensRegroupRatio > 0.04 &&
        !mergeDone && (
          <group
            position={[
              cd.carryTensToHundreds > 0
                ? lerp(colX.tens, colX.hundreds, sample.tensRegroupRatio)
                : lerp(colX.hundreds, colX.tens, sample.tensRegroupRatio),
              0.42 + Math.sin(sample.tensRegroupRatio * Math.PI) * 0.72,
              0,
            ]}
          >
            <mesh castShadow>
              <boxGeometry args={[0.78, 0.09, 0.78]} />
              <meshStandardMaterial color="#10b981" roughness={0.28} />
              <Edges color="#fde047" threshold={15} />
            </mesh>
            <SpriteBadge
              text={cd.carryTensToHundreds > 0 ? '满10条进1百板!' : '退1百板拆10条!'}
              position={[0, 0.35, 0]}
              bgColor="#047857"
              textColor="#ffffff"
              borderColor="#fde047"
              worldHeight={0.24}
            />
          </group>
        )}

      {/* Live Digit Count Summary Badges at Front of Columns */}
      {mergeDone && (
        <SpriteBadge
          text={`${solution.operandA} ${solution.operatorSymbol} ${solution.operandB} = ${solution.result}`}
          position={[0, 0.92, 0.85]}
          bgColor="#0f172a"
          textColor="#f8fafc"
          borderColor="#38bdf8"
          worldHeight={0.3}
        />
      )}
    </group>
  );
};

/* ============================================================================
 * Sub-Scene 3: 3D Equal Division Plates & Remainder Pad (equal_division_plates)
 * ============================================================================ */

function getPlateCenter(plateIdx: number, totalPlates: number): [number, number, number] {
  if (totalPlates <= 0) return [0, 0.05, 0];
  const cols = totalPlates <= 4 ? totalPlates : Math.ceil(totalPlates / 2);
  const rows = Math.ceil(totalPlates / cols);
  const r = Math.floor(plateIdx / cols);
  const c = plateIdx % cols;
  const spanX = cols <= 3 ? 1.18 : 0.96;
  const spanZ = 1.05;
  const x = -0.35 + (c - (cols - 1) / 2) * spanX;
  const z = (r - (rows - 1) / 2) * spanZ + 0.12;
  return [x, 0.05, z];
}

const EqualDivisionScene: React.FC<{
  solution: CountersBlocksSolution;
  sample: CountersBlocksSample;
  spotlight?: StageSpotlight | null;
}> = ({ solution, sample, spotlight }) => {
  const total = solution.operandA;
  const perPlate = solution.operandB;
  const q = solution.quotient;
  const rem = solution.remainder;
  const spPhase = spotlight?.phase ?? 'holding';

  const basketPos: [number, number, number] = [-2.55, 0.08, -0.55];
  const remPadPos: [number, number, number] = [2.35, 0.04, 0.35];

  const remTargeted = Boolean(
    sample.remainderFlash || spotlight?.cells?.some((c) => c.row === 2)
  );

  return (
    <group>
      {/* Source Basket on Left */}
      <group position={basketPos}>
        <mesh position={[0, 0.08, 0]} receiveShadow>
          <cylinderGeometry args={[0.62, 0.48, 0.22, 24]} />
          <meshStandardMaterial color="#fed7aa" roughness={0.7} />
          <Edges color="#c2410c" threshold={20} />
        </mesh>
        <SpriteBadge
          text={`果篮(${total}${solution.unitLabel})`}
          position={[0, 0.56, -0.35]}
          bgColor="#9a3412"
          textColor="#ffffff"
          borderColor="#fed7aa"
          worldHeight={0.23}
        />
      </group>

      {/* Quotient Plates */}
      {Array.from({ length: q }).map((_, pIdx) => {
        const [px, py, pz] = getPlateCenter(pIdx, q);
        const plateFillRatio = clamp(sample.platesFilledFloat - pIdx, 0, 1);
        const isPlateDone = plateFillRatio >= 0.99;
        const isHighlighted = Boolean(
          spotlight?.cells?.some((c) => c.row === 1 && (c.col === pIdx || c.col === -1))
        );

        return (
          <group key={`plate_${pIdx}`} position={[px, py, pz]}>
            <mesh receiveShadow>
              <cylinderGeometry args={[0.42, 0.34, 0.07, 28]} />
              <meshStandardMaterial
                color={isPlateDone ? '#ecfdf5' : '#ffffff'}
                roughness={0.4}
              />
              <Edges color={isPlateDone ? '#10b981' : '#94a3b8'} threshold={20} />
            </mesh>
            {isHighlighted && (
              <FlashDisc
                position={[0, 0.045, 0]}
                radius={0.46}
                tone={spotlight?.tone ?? 'ok'}
                phase={spPhase}
              />
            )}
            <SpriteBadge
              text={isPlateDone ? `第${pIdx + 1}${solution.containerLabel}:${perPlate}` : `第${pIdx + 1}${solution.containerLabel}`}
              position={[0, -0.02, 0.5]}
              bgColor={isPlateDone ? '#059669' : '#475569'}
              textColor="#ffffff"
              borderColor="#ffffff"
              worldHeight={0.19}
            />
          </group>
        );
      })}

      {/* Remainder Inspection Tray on Right */}
      <group position={remPadPos}>
        <mesh receiveShadow>
          <boxGeometry args={[0.96, 0.06, 1.18]} />
          <meshStandardMaterial
            color={rem > 0 ? '#fffbeb' : '#f1f5f9'}
            roughness={0.65}
          />
          <Edges color={rem > 0 ? '#f59e0b' : '#cbd5e1'} threshold={15} />
        </mesh>
        {remTargeted && rem > 0 && (
          <FlashSquare
            position={[0, 0.05, 0]}
            size={1.04}
            tone="focus"
            phase={spPhase}
          />
        )}
        <SpriteBadge
          text={
            rem > 0 && sample.remainderFlyRatio > 0.7
              ? `余 ${rem} ${solution.unitLabel} (<${perPlate})`
              : '余数席'
          }
          position={[0, 0.56, -0.35]}
          bgColor={rem > 0 && sample.remainderFlyRatio > 0.7 ? '#d97706' : '#64748b'}
          textColor="#ffffff"
          borderColor="#fef3c7"
          worldHeight={0.23}
        />
      </group>

      {/* All Individual 3D Apples / Spheres Flying into Plates or Remainder Pad */}
      {Array.from({ length: total }).map((_, itemIdx) => {
        // Initial stacked position inside basket
        const bRing = itemIdx % 7;
        const bLayer = Math.floor(itemIdx / 7);
        const bAngle = (bRing / 7) * Math.PI * 2;
        const bRad = bRing === 0 ? 0 : 0.26;
        const startX = basketPos[0] + Math.cos(bAngle) * bRad;
        const startY = basketPos[1] + 0.2 + bLayer * 0.14;
        const startZ = basketPos[2] + Math.sin(bAngle) * bRad;

        const isAllocatedToPlate = itemIdx < q * perPlate;
        let curX = startX;
        let curY = startY;
        let curZ = startZ;
        let isRemainderBall = false;

        if (isAllocatedToPlate) {
          const pIdx = Math.floor(itemIdx / perPlate);
          const slotInPlate = itemIdx % perPlate;
          const [px, py, pz] = getPlateCenter(pIdx, q);
          const ringR = perPlate === 1 ? 0 : 0.21;
          const ang = (slotInPlate / perPlate) * Math.PI * 2 - Math.PI / 2;
          const destX = px + Math.cos(ang) * ringR;
          const destY = py + 0.13;
          const destZ = pz + Math.sin(ang) * ringR;

          const itemFlight = clamp(
            (sample.platesFilledFloat - pIdx - (slotInPlate / perPlate) * 0.35) / 0.65,
            0,
            1
          );
          curX = lerp(startX, destX, itemFlight);
          curZ = lerp(startZ, destZ, itemFlight);
          curY = lerp(startY, destY, itemFlight) + Math.sin(itemFlight * Math.PI) * 0.85;
        } else {
          isRemainderBall = true;
          const rIdx = itemIdx - q * perPlate;
          const col = rIdx % 2;
          const row = Math.floor(rIdx / 2);
          const destX = remPadPos[0] + (col - 0.5) * 0.28;
          const destY = remPadPos[1] + 0.15;
          const destZ = remPadPos[2] + (row - 1) * 0.26;

          const rf = sample.remainderFlyRatio;
          curX = lerp(startX, destX, rf);
          curZ = lerp(startZ, destZ, rf);
          curY = lerp(startY, destY, rf) + Math.sin(rf * Math.PI) * 0.92;
        }

        return (
          <mesh key={`apple_${itemIdx}`} position={[curX, curY, curZ]} castShadow>
            <sphereGeometry args={[0.115, 18, 18]} />
            <meshStandardMaterial
              color={
                isRemainderBall && sample.remainderFlyRatio > 0.5
                  ? '#f59e0b'
                  : '#ef4444'
              }
              roughness={0.25}
            />
          </mesh>
        );
      })}
    </group>
  );
};

/* ============================================================================
 * Main Exported Stage: CountersBlocksStage
 * ============================================================================ */

export const CountersBlocksStage: React.FC<CountersBlocksStageProps> = ({
  params,
  solution: externalSolution,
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
  const [localParams, setLocalParams] = useState<CountersBlocksParams>(params);

  useEffect(() => {
    setLocalParams(params);
  }, [params]);

  const activeParams = onChangeParams ? params : localParams;
  const activeSolution = useMemo(() => {
    if (onChangeParams && externalSolution) return externalSolution;
    if (!onChangeParams && localParams === params && externalSolution) return externalSolution;
    return solveCountersBlocks(activeParams);
  }, [activeParams, externalSolution, localParams, onChangeParams, params]);

  const sample = useMemo(
    () => sampleCountersBlocks(activeParams, activeSolution, progress),
    [activeParams, activeSolution, progress]
  );

  const updateParams = (next: CountersBlocksParams, resetProg?: number) => {
    if (onChangeParams) {
      onChangeParams(next);
    } else {
      setLocalParams(next);
    }
    if (resetProg !== undefined) {
      onProgressChange(resetProg);
    }
  };

  const topPos: [number, number, number] = [0, 7.0, 0.35];
  const isoPos: [number, number, number] = [0.25, 4.35, 4.85];
  const sidePos: [number, number, number] = [0, 1.85, 5.7];
  const initialCamPos =
    cameraPreset === 'top_ortho' ? topPos : cameraPreset === 'side_low' ? sidePos : isoPos;

  const touchActionStyle = allowOrbitTouch ? 'none' : 'pan-y';
  const showConclusionCapsule = explainMode
    ? progress >= 0.9
    : Boolean(revealVerdict) || progress >= 0.9;

  const visibleEqCount =
    explainMode && spotlight?.revealEquationLines !== undefined
      ? spotlight.revealEquationLines
      : activeSolution.equationLines.length;

  const cd = activeSolution.columnDetail;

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
      {/* Top Floating Status Pills */}
      <div
        style={{
          position: 'absolute',
          top: 8,
          left: 10,
          right: 10,
          zIndex: 20,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 6,
          pointerEvents: 'none',
        }}
      >
        <span
          style={{
            background: 'rgba(15, 23, 42, 0.84)',
            color: '#ffffff',
            fontSize: 11,
            fontWeight: 800,
            padding: '3px 9px',
            borderRadius: 999,
            whiteSpace: 'nowrap',
          }}
        >
          🧮 {sample.phaseLabel}
        </span>
        <span
          style={{
            background: 'rgba(255, 255, 255, 0.95)',
            border: '1.5px solid #38bdf8',
            color: '#0369a1',
            fontSize: 11,
            fontWeight: 800,
            padding: '3px 9px',
            borderRadius: 999,
            whiteSpace: 'nowrap',
          }}
        >
          {activeSolution.operandA} {activeSolution.operatorSymbol} {activeSolution.operandB}
          {showConclusionCapsule
            ? activeSolution.mode === 'equal_division_plates' && activeSolution.remainder > 0
              ? ` = ${activeSolution.quotient} …… ${activeSolution.remainder}`
              : ` = ${activeSolution.result}`
            : ' = ?'}
        </span>
      </div>

      {/* 3D WebGL Stage */}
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
            lookAt={[0, 0.25, 0.1]}
            minDistance={3.0}
            maxDistance={15}
            allowOrbitTouch={allowOrbitTouch}
          />

          {/* Soft Ground Workbench */}
          <mesh position={[0, -0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
            <planeGeometry args={[12, 8]} />
            <meshStandardMaterial color="#e2e8f0" roughness={0.92} side={THREE.DoubleSide} />
          </mesh>

          {(activeSolution.mode === 'make_ten_add' ||
            activeSolution.mode === 'break_ten_sub') && (
            <TenFrameScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}

          {activeSolution.mode === 'place_value_column' && (
            <PlaceValueScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}

          {activeSolution.mode === 'equal_division_plates' && (
            <EqualDivisionScene
              solution={activeSolution}
              sample={sample}
              spotlight={spotlight}
            />
          )}
        </Canvas>
      </div>

      {/* 2D Vertical Column / Split-Tree / Equation Sync Card */}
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
          {/* Compact 2D Visual Schema Box (竖式卡 / 枝形分解卡) */}
          {activeSolution.mode === 'place_value_column' && cd ? (
            <div
              style={{
                background: '#ffffff',
                border: '1.5px solid #cbd5e1',
                borderRadius: 8,
                padding: '6px 10px',
                minWidth: 118,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 13,
                fontWeight: 800,
                color: '#0f172a',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
              }}
            >
              <div
                style={{
                  fontSize: 10,
                  color: '#64748b',
                  display: 'grid',
                  gridTemplateColumns: '16px 20px 20px 20px',
                  textAlign: 'right',
                  marginBottom: 2,
                }}
              >
                <span />
                <span>百</span>
                <span>十</span>
                <span>个</span>
              </div>
              {/* Borrow dots above A */}
              {(cd.borrowFromTens || cd.borrowFromHundreds) && (
                <div
                  style={{
                    fontSize: 11,
                    color: '#dc2626',
                    display: 'grid',
                    gridTemplateColumns: '16px 20px 20px 20px',
                    textAlign: 'right',
                    lineHeight: 0.8,
                  }}
                >
                  <span />
                  <span>{cd.borrowFromHundreds && sample.tensRegroupRatio > 0.3 ? '·' : ''}</span>
                  <span>{cd.borrowFromTens && sample.onesRegroupRatio > 0.3 ? '·' : ''}</span>
                  <span />
                </div>
              )}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '16px 20px 20px 20px',
                  textAlign: 'right',
                }}
              >
                <span />
                <span>{activeSolution.operandA >= 100 ? cd.digitsA.hundreds : ''}</span>
                <span>{activeSolution.operandA >= 10 ? cd.digitsA.tens : ''}</span>
                <span>{cd.digitsA.ones}</span>
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '16px 20px 20px 20px',
                  textAlign: 'right',
                  borderBottom: '2px solid #0f172a',
                  paddingBottom: 2,
                }}
              >
                <span style={{ color: '#2563eb' }}>{cd.operator}</span>
                <span>{activeSolution.operandB >= 100 ? cd.digitsB.hundreds : ''}</span>
                <span>{activeSolution.operandB >= 10 ? cd.digitsB.tens : ''}</span>
                <span>{cd.digitsB.ones}</span>
              </div>
              {/* Carry marks */}
              {(cd.carryOnesToTens > 0 || cd.carryTensToHundreds > 0) && (
                <div
                  style={{
                    fontSize: 10,
                    color: '#dc2626',
                    display: 'grid',
                    gridTemplateColumns: '16px 20px 20px 20px',
                    textAlign: 'right',
                    lineHeight: 1,
                    marginTop: 1,
                  }}
                >
                  <span>{cd.carryHundredsToThousands > 0 && progress > 0.8 ? '₁' : ''}</span>
                  <span>{cd.carryTensToHundreds > 0 && sample.tensRegroupRatio > 0.3 ? '₁' : ''}</span>
                  <span>{cd.carryOnesToTens > 0 && sample.onesRegroupRatio > 0.3 ? '₁' : ''}</span>
                  <span />
                </div>
              )}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: '16px 20px 20px 20px',
                  textAlign: 'right',
                  color: '#047857',
                  marginTop: 2,
                }}
              >
                <span>{cd.digitsResult.thousands > 0 && progress > 0.85 ? cd.digitsResult.thousands : ''}</span>
                <span>
                  {activeSolution.result >= 100 && sample.revealedColumnCount >= 3
                    ? cd.digitsResult.hundreds
                    : ''}
                </span>
                <span>
                  {activeSolution.result >= 10 && sample.revealedColumnCount >= 2
                    ? cd.digitsResult.tens
                    : ''}
                </span>
                <span>{sample.revealedColumnCount >= 1 ? cd.digitsResult.ones : '?'}</span>
              </div>
            </div>
          ) : (
            <div
              style={{
                background: '#ffffff',
                border: '1.5px solid #cbd5e1',
                borderRadius: 8,
                padding: '6px 10px',
                minWidth: 112,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'center',
                alignItems: 'center',
                fontSize: 11,
                fontWeight: 800,
                color: '#1e293b',
              }}
            >
              <span style={{ color: '#64748b', fontSize: 10 }}>
                {activeSolution.mode === 'equal_division_plates'
                  ? '🍽️ 均分装盘模型'
                  : '🌿 凑十/破十分解'}
              </span>
              <span style={{ fontSize: 14, color: '#1d4ed8', marginTop: 2 }}>
                {activeSolution.operandA} {activeSolution.operatorSymbol}{' '}
                {activeSolution.operandB}
              </span>
              <span style={{ fontSize: 11, color: '#047857', marginTop: 2 }}>
                {showConclusionCapsule
                  ? activeSolution.summaryText.split('：')[1] ?? activeSolution.summaryText
                  : activeSolution.mode === 'equal_division_plates'
                    ? '按每份个数装盘'
                    : '先凑满整十再算'}
              </span>
            </div>
          )}

          {/* Step-by-step Synced Equation Lines */}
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

      {/* Explore Mode Controls (Hidden during 🎬 动画讲解 mode) */}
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
            <span style={{ fontSize: 11, fontWeight: 800, color: '#475569' }}>题型切换：</span>
            {(
              [
                { mode: 'make_ten_add' as CountersBlocksMode, label: '凑十加法' },
                { mode: 'break_ten_sub' as CountersBlocksMode, label: '破十减法' },
                { mode: 'place_value_column' as CountersBlocksMode, label: '百位竖式' },
                { mode: 'equal_division_plates' as CountersBlocksMode, label: '有余数装盘' },
              ] as const
            ).map((tab) => {
              const active = activeParams.mode === tab.mode;
              return (
                <button
                  key={tab.mode}
                  type="button"
                  onClick={() => updateParams(DEFAULT_COUNTERS_PRESETS[tab.mode], 0)}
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

          {/* Animation Progress Slider */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 800, color: '#334155', whiteSpace: 'nowrap' }}>
              搬运演示进度：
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
            {[
              { label: '摆积木', val: 0 },
              { label: '关键凑整/装盘', val: 0.56 },
              { label: '看结果', val: 1 },
            ].map((m) => (
              <button
                key={m.label}
                type="button"
                onClick={() => onProgressChange(m.val)}
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: 5,
                  padding: '2px 6px',
                  fontSize: 10,
                  fontWeight: 700,
                  background: Math.abs(progress - m.val) < 0.05 ? '#2563eb' : '#f8fafc',
                  color: Math.abs(progress - m.val) < 0.05 ? '#ffffff' : '#475569',
                  cursor: 'pointer',
                }}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* Interactive Number Sliders for Free Exploration */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
              gap: 8,
              alignItems: 'center',
              fontSize: 11,
            }}
          >
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
              <span>
                {activeParams.mode === 'equal_division_plates'
                  ? `总数(${activeSolution.operandA})`
                  : `数A(${activeSolution.operandA})`}
              </span>
              <input
                type="range"
                min={
                  activeParams.mode === 'break_ten_sub'
                    ? 11
                    : activeParams.mode === 'place_value_column'
                      ? 25
                      : 2
                }
                max={
                  activeParams.mode === 'make_ten_add'
                    ? 9
                    : activeParams.mode === 'break_ten_sub'
                      ? 19
                      : activeParams.mode === 'place_value_column'
                        ? 599
                        : 38
                }
                value={activeSolution.operandA}
                onChange={(e) =>
                  updateParams({
                    ...activeParams,
                    operandA: parseInt(e.target.value, 10),
                  })
                }
                style={{ flex: 1 }}
              />
            </label>

            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#334155' }}>
              <span>
                {activeParams.mode === 'equal_division_plates'
                  ? `每${activeSolution.containerLabel}(${activeSolution.operandB})`
                  : `数B(${activeSolution.operandB})`}
              </span>
              <input
                type="range"
                min={activeParams.mode === 'place_value_column' ? 12 : 2}
                max={
                  activeParams.mode === 'make_ten_add' || activeParams.mode === 'break_ten_sub'
                    ? 9
                    : activeParams.mode === 'place_value_column'
                      ? 499
                      : 9
                }
                value={activeSolution.operandB}
                onChange={(e) =>
                  updateParams({
                    ...activeParams,
                    operandB: parseInt(e.target.value, 10),
                  })
                }
                style={{ flex: 1 }}
              />
            </label>

            {activeParams.mode === 'place_value_column' && (
              <div style={{ display: 'flex', gap: 4 }}>
                {(['+', '-'] as const).map((op) => {
                  const active = (activeParams.columnOperator ?? '+') === op;
                  return (
                    <button
                      key={op}
                      type="button"
                      onClick={() => updateParams({ ...activeParams, columnOperator: op })}
                      style={{
                        border: active ? '1.5px solid #0284c7' : '1px solid #cbd5e1',
                        borderRadius: 6,
                        padding: '2px 8px',
                        fontSize: 11,
                        fontWeight: 800,
                        background: active ? '#e0f2fe' : '#f8fafc',
                        color: active ? '#0369a1' : '#475569',
                        cursor: 'pointer',
                      }}
                    >
                      {op === '+' ? '➕ 进位加' : '➖ 退位减'}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
