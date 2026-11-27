import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { reportClientError } from '../core/errorReporter';
import { CameraPreset, LiveGen3DParams, StageSpotlight } from '../core/schema';
import { CameraRig } from './CameraRig';

export type Vec3Tuple = [number, number, number];
export type Vec3Input = Vec3Tuple | [number, number] | THREE.Vector3 | { x: number; y: number; z: number };

export interface LiveSceneController {
  update?: (
    stepIndex: number,
    stepProgress: number,
    totalProgress: number,
    elapsedSec: number
  ) => void;
}

export interface SolidMeshGroup extends THREE.Group {
  mesh: THREE.Mesh;
}

export interface ClothGroup extends THREE.Group {
  mesh: THREE.Mesh;
  setOpacity: (alpha: number) => void;
}

export interface LabelSprite extends THREE.Sprite {
  setText: (nextText: string) => void;
  setVisible: (visible: boolean) => void;
}

export interface DimensionGroup extends THREE.Group {
  labelSprite: LabelSprite;
  setText: (nextText: string) => void;
}

export interface PawnGroup extends THREE.Group {
  labelSprite: LabelSprite;
  setLabel: (nextText: string) => void;
}

export interface PropGroup extends THREE.Group {
  kind: string;
  labelSprite?: LabelSprite;
  setLabel?: (nextText: string) => void;
}

export interface CardGroup extends THREE.Group {
  boxMesh: THREE.Mesh;
  faceMesh: THREE.Mesh;
  setText: (
    nextText: string,
    opts?: { bg?: string; color?: string; border?: string }
  ) => void;
  setHighlight: (highlighted: boolean) => void;
}

export interface AbacusGroup extends THREE.Group {
  tensBeads: THREE.Object3D[];
  onesBeads: THREE.Object3D[];
  tensCount: number;
  onesCount: number;
  setCounts: (tens: number, ones: number) => void;
}

export interface Segment3DGroup extends THREE.Group {
  mesh: THREE.Mesh;
  setEndpoints: (p1: Vec3Input, p2: Vec3Input) => void;
}

export interface TriangleByAnglesResult {
  group: SolidMeshGroup;
  mesh: THREE.Mesh;
  A: Vec3Tuple;
  B: Vec3Tuple;
  C: Vec3Tuple;
  angles: [number, number, number];
}

export type PolygonHoleInput =
  | [number, number, number?]
  | { x: number; z: number; r?: number }
  | Array<[number, number]>;

export interface FoldedPaperHoleSpec {
  x: number;
  z: number;
  r: number;
}

export interface FoldedPaperOpts {
  width?: number;
  depth?: number;
  points2D?: Array<[number, number]>;
  crease: [[number, number], [number, number]];
  stationaryPoint?: [number, number];
  holes?: Array<[number, number, number?] | { x: number; z: number; r?: number }>;
  holesUV?: Array<[number, number, number?] | { u: number; v: number; r?: number }>;
  cutouts?: Array<Array<[number, number]>>;
  thickness?: number;
  color?: string;
  backColor?: string;
  edgeColor?: string;
  initialFold?: number;
  pos?: Vec3Input;
  position?: Vec3Input;
  rotation?: Vec3Input;
  parent?: THREE.Object3D;
}

export interface FoldedPaperGroup extends THREE.Group {
  stationaryGroup: SolidMeshGroup;
  movingGroup: SolidMeshGroup;
  pivotGroup: THREE.Group;
  creaseLine: THREE.Line;
  creaseAxis: THREE.Vector3;
  stationaryPoly: Array<[number, number]>;
  movingPoly: Array<[number, number]>;
  stationaryHoles: FoldedPaperHoleSpec[];
  reflectedHoles: FoldedPaperHoleSpec[];
  allUnfoldedHoles: FoldedPaperHoleSpec[];
  foldRatio: number;
  setFold: (foldRatio: number) => void;
}

export interface CommonSolidOpts {
  color?: string;
  opacity?: number;
  edgeColor?: string;
  water?: boolean;
  glass?: boolean;
  pos?: Vec3Input;
  position?: Vec3Input;
  rotation?: Vec3Input;
  parent?: THREE.Object3D;
  bottomAtZero?: boolean;
}

export interface Popbook3DToolkit {
  // Exact Geometry Builders
  polygon3D: (
    points2D: Array<[number, number]>,
    opts?: {
      depth?: number;
      color?: string;
      opacity?: number;
      plane?: 'xz' | 'xy';
      edgeColor?: string;
      holes?: PolygonHoleInput[];
      pos?: Vec3Input;
      position?: Vec3Input;
      rotation?: Vec3Input;
      parent?: THREE.Object3D;
    }
  ) => SolidMeshGroup;
  foldedPaper: (opts: FoldedPaperOpts) => FoldedPaperGroup;
  reflect2D: (
    pt: [number, number],
    lineA: [number, number],
    lineB: [number, number]
  ) => [number, number];
  triangleByAngles: (
    angleADeg: number,
    angleBDeg: number,
    opts?: {
      baseLen?: number;
      depth?: number;
      color?: string;
      opacity?: number;
      plane?: 'xz' | 'xy';
      edgeColor?: string;
      pos?: Vec3Input;
      position?: Vec3Input;
      parent?: THREE.Object3D;
    }
  ) => TriangleByAnglesResult;
  rod: (
    lengthOrP1: number | Vec3Input,
    optsOrP2?:
      | Vec3Input
      | {
          radius?: number;
          color?: string;
          opacity?: number;
          anchor?: 'start' | 'center';
          pos?: Vec3Input;
          position?: Vec3Input;
          rotation?: Vec3Input;
          parent?: THREE.Object3D;
        },
    maybeOpts?: {
      radius?: number;
      color?: string;
      opacity?: number;
      parent?: THREE.Object3D;
    }
  ) => SolidMeshGroup & { setEndpoints?: (p1: Vec3Input, p2: Vec3Input) => void };
  segment3D: (
    p1: Vec3Input,
    p2: Vec3Input,
    opts?: {
      radius?: number;
      color?: string;
      opacity?: number;
      parent?: THREE.Object3D;
    }
  ) => Segment3DGroup;
  cloth: (
    width: number,
    depth: number,
    opts?: {
      color?: string;
      opacity?: number;
      arch?: number;
      pos?: Vec3Input;
      position?: Vec3Input;
      rotation?: Vec3Input;
      parent?: THREE.Object3D;
    }
  ) => ClothGroup;
  box: (w: number, h: number, d: number, opts?: CommonSolidOpts) => SolidMeshGroup;
  cylinder: (rTop: number, rBot: number, h: number, opts?: CommonSolidOpts) => SolidMeshGroup;
  cone: (r: number, h: number, opts?: CommonSolidOpts) => SolidMeshGroup;
  sphere: (r: number, opts?: CommonSolidOpts) => SolidMeshGroup;
  ring: (
    innerR: number,
    outerR: number,
    depthOrOpts?: number | (CommonSolidOpts & { plane?: 'xz' | 'xy'; depth?: number; height?: number }),
    opts?: CommonSolidOpts & { plane?: 'xz' | 'xy' }
  ) => SolidMeshGroup;
  hinge: (
    pos: Vec3Input,
    axisOrOpts?: Vec3Input | { parent?: THREE.Object3D },
    opts?: { parent?: THREE.Object3D }
  ) => THREE.Group & { setAngle?: (rad: number) => void };
  pawn: (
    label: string,
    opts?: {
      color?: string;
      kind?: 'person' | 'car' | 'boat' | 'animal';
      scale?: number;
      pos?: Vec3Input;
      position?: Vec3Input;
      parent?: THREE.Object3D;
    }
  ) => PawnGroup;
  prop: (
    kind: string,
    opts?: {
      color?: string;
      scale?: number;
      label?: string;
      pos?: Vec3Input;
      position?: Vec3Input;
      rotation?: Vec3Input;
      parent?: THREE.Object3D;
    }
  ) => PropGroup;
  card: (
    text: string,
    opts?: {
      width?: number;
      depth?: number;
      height?: number;
      bg?: string;
      color?: string;
      border?: string;
      pos?: Vec3Input;
      position?: Vec3Input;
      rotation?: Vec3Input;
      parent?: THREE.Object3D;
    }
  ) => CardGroup;
  abacus: (
    tens: number,
    ones: number,
    opts?: {
      scale?: number;
      pos?: Vec3Input;
      position?: Vec3Input;
      parent?: THREE.Object3D;
    }
  ) => AbacusGroup;
  // Spatial Annotations & Auxiliary Lines
  angleArc: (
    vertex: Vec3Input,
    startRadOrVec: unknown,
    endRadOrVec: unknown,
    opts?: {
      radius?: number;
      color?: string;
      label?: string;
      isRightAngle?: boolean;
      plane?: 'xz' | 'xy';
      asDirection?: boolean;
      parent?: THREE.Object3D;
    }
  ) => THREE.Group;
  line: (
    points: Vec3Input[],
    opts?: {
      color?: string;
      dashed?: boolean;
      opacity?: number;
      parent?: THREE.Object3D;
    }
  ) => THREE.Line & { setPoints: (nextPoints: Vec3Input[]) => void };
  dimension: (
    p1: Vec3Input,
    p2: Vec3Input,
    text: string,
    opts?: {
      color?: string;
      offset?: Vec3Input;
      parent?: THREE.Object3D;
    }
  ) => DimensionGroup;
  label: (
    text: string,
    pos: Vec3Input,
    opts?: {
      bg?: string;
      color?: string;
      border?: string;
      scale?: number;
      parent?: THREE.Object3D;
    }
  ) => LabelSprite;
  // Animation & Math Helpers
  lerp: (a: number, b: number, t: number) => number;
  lerpVec: (targetObjOrPos: unknown, pA: Vec3Input, pB: Vec3Input, t: number) => THREE.Vector3;
  clamp: (v: number, lo?: number, hi?: number) => number;
  ease: (t: number) => number;
  window: (t: number, start: number, end: number) => number;
  deg: (d: number) => number;
  setOpacity: (obj: unknown, alpha: number) => void;
  // Runtime frame state synced automatically prior to every update() invocation
  stepIndex?: number;
  stepProgress?: number;
  totalProgress?: number;
  elapsedSec?: number;
  __syncFrame?: (si: number, sp: number, tp: number, el: number) => void;
}

const FORBIDDEN_SCENE_CODE_REGEX =
  /\b(eval|Function|importScripts|require|fetch|XMLHttpRequest|WebSocket)\s*\(|\bimport\s*[\("']|\b(window|document|globalThis|process)\s*\./;

export function validateSceneCodeSafety(sceneCode: string): string | null {
  const trimmed = (sceneCode || '').trim();
  if (!trimmed) {
    return '3D 场景脚本为空';
  }
  const withoutComments = trimmed
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ');
  const hit = withoutComments.match(FORBIDDEN_SCENE_CODE_REGEX);
  if (hit) {
    const forbiddenTok = hit[1] || hit[2] || 'import';
    return `检测到不允许的外部环境访问符: ${forbiddenTok}`;
  }
  return null;
}

export function disposeSceneRoot(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const anyObj = obj as unknown as {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    if (anyObj.geometry) {
      geometries.add(anyObj.geometry);
    }
    if (anyObj.material) {
      const mats = Array.isArray(anyObj.material) ? anyObj.material : [anyObj.material];
      for (const m of mats) {
        if (!m) continue;
        materials.add(m);
        const anyMat = m as unknown as Record<string, unknown>;
        if (anyMat.map instanceof THREE.Texture) {
          textures.add(anyMat.map);
        }
      }
    }
  });

  while (root.children.length > 0) {
    root.remove(root.children[root.children.length - 1]);
  }
  for (const t of textures) t.dispose();
  for (const m of materials) m.dispose();
  for (const g of geometries) g.dispose();
}

function toVec3(input: unknown, fallback: Vec3Tuple = [0, 0, 0]): THREE.Vector3 {
  if (input instanceof THREE.Vector3) {
    return input.clone();
  }
  if (Array.isArray(input)) {
    if (input.length >= 3) {
      return new THREE.Vector3(
        Number(input[0]) || 0,
        Number(input[1]) || 0,
        Number(input[2]) || 0
      );
    }
    if (input.length === 2) {
      return new THREE.Vector3(Number(input[0]) || 0, 0, Number(input[1]) || 0);
    }
  }
  if (input && typeof input === 'object') {
    const rec = input as Record<string, unknown>;
    if ('x' in rec || 'y' in rec || 'z' in rec) {
      return new THREE.Vector3(
        Number(rec.x) || 0,
        Number(rec.y) || 0,
        Number(rec.z) || 0
      );
    }
  }
  return new THREE.Vector3(fallback[0], fallback[1], fallback[2]);
}

function drawRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function toCssColor(c: unknown, fallback: string): string {
  if (typeof c === 'number' && Number.isFinite(c)) {
    return '#' + (Math.max(0, Math.floor(c)) & 0xffffff).toString(16).padStart(6, '0');
  }
  if (typeof c === 'string' && c.trim()) {
    return c.trim();
  }
  return fallback;
}

function buildPillLabelTexture(
  text: string,
  bgColorRaw: unknown,
  textColorRaw: unknown,
  borderColorRaw: unknown
): { texture: THREE.Texture; aspect: number } {
  const safeText = String(text ?? '');
  const bgColor = toCssColor(bgColorRaw, '#ffffff');
  const textColor = toCssColor(textColorRaw, '#0f172a');
  const borderColor = borderColorRaw === 'none' ? 'none' : toCssColor(borderColorRaw, '#cbd5e1');
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const dpr = 3;
      const fontSize = 28 * dpr;
      const fontSpec = `800 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
      ctx.font = fontSpec;
      const textW = ctx.measureText(safeText).width;
      const padX = 20 * dpr;
      const pillH = 50 * dpr;
      const pillW = Math.max(66 * dpr, Math.ceil(textW + padX * 2));
      const margin = 6 * dpr;

      canvas.width = pillW + margin * 2;
      canvas.height = pillH + margin * 2;

      const c2 = canvas.getContext('2d')!;
      c2.save();
      c2.shadowColor = 'rgba(15, 23, 42, 0.22)';
      c2.shadowBlur = 5 * dpr;
      c2.shadowOffsetY = 2 * dpr;
      drawRoundRect(c2, margin, margin, pillW, pillH, pillH / 2);
      c2.fillStyle = bgColor;
      c2.fill();
      c2.restore();

      if (borderColor && borderColor !== 'none') {
        c2.lineWidth = 3 * dpr;
        c2.strokeStyle = borderColor;
        drawRoundRect(c2, margin, margin, pillW, pillH, pillH / 2);
        c2.stroke();
      }

      c2.fillStyle = textColor;
      c2.font = fontSpec;
      c2.textAlign = 'center';
      c2.textBaseline = 'middle';
      c2.fillText(safeText, canvas.width / 2, canvas.height / 2 + 1.5 * dpr);

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      return { texture: tex, aspect: canvas.width / canvas.height };
    }
  }

  // Headless / Node unit-test fallback without HTMLCanvasElement
  const approxUnits = Array.from(safeText).reduce(
    (acc, ch) => acc + (ch.charCodeAt(0) > 127 ? 1.0 : 0.62),
    0
  );
  const aspect = Math.max(1.4, (approxUnits * 28 + 40) / 56);
  const data = new Uint8Array([255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return { texture: tex, aspect };
}

function buildCardFaceTexture(
  text: string,
  bgColorRaw: unknown,
  textColorRaw: unknown,
  borderColorRaw: unknown
): THREE.Texture {
  const safeText = String(text ?? '');
  const bgColor = toCssColor(bgColorRaw, '#ffffff');
  const textColor = toCssColor(textColorRaw, '#0f172a');
  const borderColor = toCssColor(borderColorRaw, '#cbd5e1');
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const w = 320;
      const h = 220;
      canvas.width = w;
      canvas.height = h;

      ctx.fillStyle = bgColor;
      drawRoundRect(ctx, 8, 8, w - 16, h - 16, 22);
      ctx.fill();

      ctx.lineWidth = 8;
      ctx.strokeStyle = borderColor;
      drawRoundRect(ctx, 8, 8, w - 16, h - 16, 22);
      ctx.stroke();

      const len = Array.from(safeText).length;
      const fontSize = len <= 2 ? 96 : len <= 4 ? 72 : len <= 7 ? 52 : len <= 11 ? 38 : 30;
      ctx.fillStyle = textColor;
      ctx.font = `800 ${fontSize}px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(safeText, w / 2, h / 2 + 2, w - 34);

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.needsUpdate = true;
      return tex;
    }
  }
  const data = new Uint8Array([255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

const NOOP_RAYCAST = () => null;

export function createPopbook3DToolkit(root: THREE.Group): Popbook3DToolkit {
  const clamp = (v: number, lo = 0, hi = 1): number =>
    Math.max(lo, Math.min(hi, Number.isFinite(v) ? v : lo));

  const lerp = (a: number, b: number, t: number): number => a + (b - a) * clamp(t, 0, 1);

  // Gentle smoothstep easing (max midpoint slope 1.5 instead of steep 3.0 cubic)
  // so 3D object translations glide smoothly and visibly without mid-path whip-snaps
  const ease = (t: number): number => {
    const x = clamp(t, 0, 1);
    return x * x * (3 - 2 * x);
  };

  const windowFn = (t: number, start: number, end: number): number => {
    if (end <= start) return t >= end ? 1 : 0;
    return ease((t - start) / (end - start));
  };

  const deg = (d: number): number => (d * Math.PI) / 180;

  const unwrapObject3D = (candidate: unknown): THREE.Object3D | null => {
    if (candidate instanceof THREE.Object3D) return candidate;
    if (candidate && typeof candidate === 'object') {
      const grp = (candidate as { group?: unknown }).group;
      if (grp instanceof THREE.Object3D) return grp;
    }
    return null;
  };

  const lerpVec = (
    targetObjOrPos: unknown,
    pA: Vec3Input,
    pB: Vec3Input,
    t: number
  ): THREE.Vector3 => {
    const a = toVec3(pA);
    const b = toVec3(pB);
    const u = clamp(t, 0, 1);
    const nx = a.x + (b.x - a.x) * u;
    const ny = a.y + (b.y - a.y) * u;
    const nz = a.z + (b.z - a.z) * u;

    if (targetObjOrPos instanceof THREE.Vector3) {
      targetObjOrPos.set(nx, ny, nz);
      return targetObjOrPos;
    }
    const obj = unwrapObject3D(targetObjOrPos);
    if (obj) {
      obj.position.set(nx, ny, nz);
      return obj.position;
    }
    return new THREE.Vector3(nx, ny, nz);
  };

  const setOpacity = (obj: unknown, alpha: number): void => {
    const target = unwrapObject3D(obj);
    if (!target) return;
    const a = clamp(alpha, 0, 1);
    target.visible = a > 0.004;
    target.traverse((child) => {
      const anyChild = child as unknown as {
        material?: THREE.Material | THREE.Material[];
      };
      if (!anyChild.material) return;
      const mats = Array.isArray(anyChild.material) ? anyChild.material : [anyChild.material];
      for (const m of mats) {
        if (!m) continue;
        m.transparent = a < 0.999 || Boolean(m.userData?.alwaysTransparent);
        m.opacity = m.userData?.isEdgeLine ? a * 0.88 : a;
        if ('depthWrite' in m && !m.userData?.isSprite) {
          m.depthWrite = a > 0.86 && !m.userData?.glassOrWater;
        }
        m.needsUpdate = true;
      }
    });
  };

  const mountNode = <T extends THREE.Object3D>(
    node: T,
    opts?: {
      pos?: Vec3Input;
      position?: Vec3Input;
      rotation?: Vec3Input;
      parent?: THREE.Object3D;
    }
  ): T => {
    const pInput = opts?.pos ?? opts?.position;
    if (pInput !== undefined) {
      const p = toVec3(pInput);
      node.position.set(p.x, p.y, p.z);
    }
    if (opts?.rotation !== undefined) {
      const r = toVec3(opts.rotation);
      node.rotation.set(r.x, r.y, r.z);
    }
    const targetParent = opts?.parent instanceof THREE.Object3D ? opts.parent : root;
    targetParent.add(node);
    return node;
  };

  const buildSolidMaterialAndEdges = (
    geom: THREE.BufferGeometry,
    opts?: CommonSolidOpts
  ): SolidMeshGroup => {
    const isWater = Boolean(opts?.water);
    const isGlass = Boolean(opts?.glass);
    const baseColor =
      opts?.color ?? (isWater ? '#38bdf8' : isGlass ? '#cbd5e1' : '#3b82f6');
    const opacity = clamp(
      opts?.opacity ?? (isWater ? 0.68 : isGlass ? 0.28 : 1),
      0,
      1
    );
    const isTrans = opacity < 0.999 || isWater || isGlass;

    const mat = new THREE.MeshStandardMaterial({
      color: baseColor,
      roughness: isGlass ? 0.16 : isWater ? 0.22 : 0.52,
      metalness: isGlass ? 0.12 : 0.06,
      transparent: isTrans,
      opacity,
      depthWrite: !isGlass && !isWater && opacity > 0.86,
      side: THREE.DoubleSide,
    });
    mat.userData = {
      alwaysTransparent: isTrans,
      glassOrWater: isGlass || isWater,
    };

    const mesh = new THREE.Mesh(geom, mat);
    mesh.castShadow = !isGlass;
    mesh.receiveShadow = true;

    const edgeGeom = new THREE.EdgesGeometry(geom, 18);
    const edgeMat = new THREE.LineBasicMaterial({
      color: opts?.edgeColor ?? (isGlass ? '#475569' : isWater ? '#0284c7' : '#0f172a'),
      transparent: true,
      opacity: opacity * 0.88,
    });
    edgeMat.userData = { isEdgeLine: true, alwaysTransparent: true };
    const edgeLines = new THREE.LineSegments(edgeGeom, edgeMat);

    const group = new THREE.Group() as SolidMeshGroup;
    group.add(mesh);
    group.add(edgeLines);
    group.mesh = mesh;
    return mountNode(group, opts);
  };

  const reflect2D: Popbook3DToolkit['reflect2D'] = (pt, lineA, lineB) => {
    const px = Number(pt?.[0]) || 0;
    const pz = Number(pt?.[1]) || 0;
    const ax = Number(lineA?.[0]) || 0;
    const az = Number(lineA?.[1]) || 0;
    const bx = Number(lineB?.[0]) || 0;
    const bz = Number(lineB?.[1]) || 0;
    const dx = bx - ax;
    const dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 1e-8) return [px, pz];
    const nx = -dz / len;
    const nz = dx / len;
    const dot = (px - ax) * nx + (pz - az) * nz;
    return [
      Number((px - 2 * dot * nx).toFixed(6)),
      Number((pz - 2 * dot * nz).toFixed(6)),
    ];
  };

  const dedupePoly2D = (pts: Array<[number, number]>): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    for (const p of pts) {
      const x = Number(p[0]) || 0;
      const z = Number(p[1]) || 0;
      if (out.length === 0 || Math.hypot(x - out[out.length - 1][0], z - out[out.length - 1][1]) > 1e-5) {
        out.push([x, z]);
      }
    }
    if (
      out.length >= 2 &&
      Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-5
    ) {
      out.pop();
    }
    return out;
  };

  const polyAreaAbs2D = (pts: Array<[number, number]>): number => {
    if (pts.length < 3) return 0;
    let sum = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      sum += a[0] * b[1] - b[0] * a[1];
    }
    return Math.abs(sum) * 0.5;
  };

  const clipPolyHalfPlane2D = (
    poly: Array<[number, number]>,
    ax: number,
    az: number,
    nx: number,
    nz: number,
    minDist = 0
  ): Array<[number, number]> => {
    if (poly.length < 3) return [];
    const out: Array<[number, number]> = [];
    const evalDist = (p: [number, number]) => (p[0] - ax) * nx + (p[1] - az) * nz - minDist;

    for (let i = 0; i < poly.length; i++) {
      const curr = poly[i];
      const next = poly[(i + 1) % poly.length];
      const dCurr = evalDist(curr);
      const dNext = evalDist(next);
      const inCurr = dCurr >= -1e-7;
      const inNext = dNext >= -1e-7;

      if (inCurr && inNext) {
        out.push(next);
      } else if (inCurr && !inNext) {
        const denom = dCurr - dNext;
        const t = Math.abs(denom) > 1e-12 ? dCurr / denom : 0;
        out.push([curr[0] + (next[0] - curr[0]) * t, curr[1] + (next[1] - curr[1]) * t]);
      } else if (!inCurr && inNext) {
        const denom = dCurr - dNext;
        const t = Math.abs(denom) > 1e-12 ? dCurr / denom : 0;
        out.push([curr[0] + (next[0] - curr[0]) * t, curr[1] + (next[1] - curr[1]) * t]);
        out.push(next);
      }
    }
    return dedupePoly2D(out);
  };

  const polygon3D: Popbook3DToolkit['polygon3D'] = (points2D, opts) => {
    const rawPts: Array<[number, number]> =
      Array.isArray(points2D) && points2D.length >= 3
        ? points2D.map((pt) => [Number(pt[0]) || 0, Number(pt[1]) || 0])
        : [
            [-0.8, 0.5],
            [0.8, 0.5],
            [0, -0.7],
          ];
    const safePts = dedupePoly2D(rawPts);
    const finalPts =
      safePts.length >= 3
        ? safePts
        : ([
            [-0.8, 0.5],
            [0.8, 0.5],
            [0, -0.7],
          ] as Array<[number, number]>);

    const depth = Math.max(0.01, Number(opts?.depth ?? 0.08));
    const plane = opts?.plane === 'xy' ? 'xy' : 'xz';
    const toShapeVec2 = (x: number, yOrZ: number) =>
      plane === 'xz' ? new THREE.Vector2(x, -yOrZ) : new THREE.Vector2(x, yOrZ);

    const outerVecs = finalPts.map((pt) => toShapeVec2(pt[0], pt[1]));
    if (THREE.ShapeUtils.isClockWise(outerVecs)) {
      outerVecs.reverse();
    }

    const shape = new THREE.Shape();
    shape.moveTo(outerVecs[0].x, outerVecs[0].y);
    for (let i = 1; i < outerVecs.length; i++) {
      shape.lineTo(outerVecs[i].x, outerVecs[i].y);
    }
    shape.closePath();

    if (Array.isArray(opts?.holes) && opts.holes.length > 0) {
      for (const h of opts.holes) {
        if (!h) continue;
        if (Array.isArray(h) && h.length >= 3 && Array.isArray(h[0])) {
          const polyHole = dedupePoly2D(
            (h as Array<[number, number]>).map((p) => [Number(p[0]) || 0, Number(p[1]) || 0])
          );
          if (polyHole.length >= 3 && polyAreaAbs2D(polyHole) > 1e-6) {
            const hVecs = polyHole.map((p) => toShapeVec2(p[0], p[1]));
            if (!THREE.ShapeUtils.isClockWise(hVecs)) {
              hVecs.reverse();
            }
            const holePath = new THREE.Path();
            holePath.moveTo(hVecs[0].x, hVecs[0].y);
            for (let i = 1; i < hVecs.length; i++) {
              holePath.lineTo(hVecs[i].x, hVecs[i].y);
            }
            holePath.closePath();
            shape.holes.push(holePath);
          }
        } else if (Array.isArray(h) && h.length >= 2 && typeof h[0] === 'number') {
          const hx = Number(h[0]) || 0;
          const hz = Number(h[1]) || 0;
          const hr = Math.max(0.015, Number(h[2] ?? 0.08));
          const c2 = toShapeVec2(hx, hz);
          const holePath = new THREE.Path();
          holePath.absarc(c2.x, c2.y, hr, 0, Math.PI * 2, true);
          shape.holes.push(holePath);
        } else if (typeof h === 'object' && !Array.isArray(h)) {
          const rec = h as { x?: number; z?: number; r?: number };
          const hx = Number(rec.x) || 0;
          const hz = Number(rec.z) || 0;
          const hr = Math.max(0.015, Number(rec.r ?? 0.08));
          const c2 = toShapeVec2(hx, hz);
          const holePath = new THREE.Path();
          holePath.absarc(c2.x, c2.y, hr, 0, Math.PI * 2, true);
          shape.holes.push(holePath);
        }
      }
    }

    const geom = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: false,
      curveSegments: 24,
    });
    if (plane === 'xz') {
      geom.rotateX(-Math.PI / 2);
    } else {
      geom.translate(0, 0, -depth / 2);
    }
    geom.computeVertexNormals();

    return buildSolidMaterialAndEdges(geom, {
      color: opts?.color ?? '#60a5fa',
      opacity: opts?.opacity ?? 1,
      edgeColor: opts?.edgeColor ?? '#0f172a',
      pos: opts?.pos,
      position: opts?.position,
      rotation: opts?.rotation,
      parent: opts?.parent,
    });
  };

  const foldedPaper: Popbook3DToolkit['foldedPaper'] = (opts) => {
    const w = Math.max(0.2, Number(opts?.width ?? 1.8));
    const d = Math.max(0.2, Number(opts?.depth ?? 1.4));
    const thickness = Math.max(0.01, Number(opts?.thickness ?? 0.022));
    const frontColorHex = opts?.color ?? '#60a5fa';
    const backColorHex = opts?.backColor ?? '#3b82f6';
    const edgeColorHex = opts?.edgeColor ?? '#0f172a';

    const basePoly: Array<[number, number]> =
      Array.isArray(opts?.points2D) && opts.points2D.length >= 3
        ? dedupePoly2D(opts.points2D.map((p) => [Number(p[0]) || 0, Number(p[1]) || 0]))
        : [
            [-w / 2, -d / 2],
            [w / 2, -d / 2],
            [w / 2, d / 2],
            [-w / 2, d / 2],
          ];

    const rawA = opts?.crease?.[0] ?? [0, -d / 2];
    const rawB = opts?.crease?.[1] ?? [0, d / 2];
    let ax = Number(rawA[0]) || 0;
    let az = Number(rawA[1]) || 0;
    let bx = Number(rawB[0]) || 0;
    let bz = Number(rawB[1]) || 0;
    if (Math.hypot(bx - ax, bz - az) < 1e-6) {
      ax = 0;
      az = -d / 2;
      bx = 0;
      bz = d / 2;
    }
    const creaseA: [number, number] = [ax, az];
    const creaseB: [number, number] = [bx, bz];
    const ux = bx - ax;
    const uz = bz - az;
    const uLen = Math.hypot(ux, uz);
    const nBaseX = -uz / uLen;
    const nBaseZ = ux / uLen;
    const signedDistToCrease = (px: number, pz: number) =>
      (px - ax) * nBaseX + (pz - az) * nBaseZ;

    // Resolve which side of crease stays stationary on the desk
    let statSign = 1;
    if (Array.isArray(opts?.stationaryPoint) && opts.stationaryPoint.length >= 2) {
      const sd = signedDistToCrease(
        Number(opts.stationaryPoint[0]) || 0,
        Number(opts.stationaryPoint[1]) || 0
      );
      if (Math.abs(sd) > 1e-6) {
        statSign = sd >= 0 ? 1 : -1;
      }
    } else if (Array.isArray(opts?.holes) && opts.holes.length > 0) {
      let sumSd = 0;
      for (const h of opts.holes) {
        const hx = Array.isArray(h) ? Number(h[0]) || 0 : Number(h.x) || 0;
        const hz = Array.isArray(h) ? Number(h[1]) || 0 : Number(h.z) || 0;
        sumSd += signedDistToCrease(hx, hz);
      }
      if (Math.abs(sumSd) > 1e-5) {
        statSign = sumSd >= 0 ? 1 : -1;
      } else {
        const defPt: [number, number] = Math.abs(uz) >= Math.abs(ux) ? [ax - 1, az] : [ax, az + 1];
        statSign = signedDistToCrease(defPt[0], defPt[1]) >= 0 ? 1 : -1;
      }
    } else {
      const defPt: [number, number] = Math.abs(uz) >= Math.abs(ux) ? [ax - 1, az] : [ax, az + 1];
      statSign = signedDistToCrease(defPt[0], defPt[1]) >= 0 ? 1 : -1;
    }

    const statNX = statSign * nBaseX;
    const statNZ = statSign * nBaseZ;

    // Sutherland-Hodgman half-plane split of basePoly along crease
    let stationaryPoly = clipPolyHalfPlane2D(basePoly, ax, az, statNX, statNZ, 0);
    let movingPoly = clipPolyHalfPlane2D(basePoly, ax, az, -statNX, -statNZ, 0);
    if (stationaryPoly.length < 3 || polyAreaAbs2D(stationaryPoly) < 1e-6) {
      stationaryPoly = basePoly;
      movingPoly = [];
    }

    // Build inward half-planes of a convex polygon for safe hole clipping & boundary clearance
    const buildInwardHalfPlanes = (poly: Array<[number, number]>) => {
      if (poly.length < 3) return [];
      let cx = 0;
      let cz = 0;
      for (const p of poly) {
        cx += p[0];
        cz += p[1];
      }
      cx /= poly.length;
      cz /= poly.length;

      const planes: Array<{ px: number; pz: number; nx: number; nz: number }> = [];
      for (let i = 0; i < poly.length; i++) {
        const p1 = poly[i];
        const p2 = poly[(i + 1) % poly.length];
        const ex = p2[0] - p1[0];
        const ez = p2[1] - p1[1];
        const eLen = Math.hypot(ex, ez);
        if (eLen < 1e-7) continue;
        let inX = -ez / eLen;
        let inZ = ex / eLen;
        if ((cx - p1[0]) * inX + (cz - p1[1]) * inZ < 0) {
          inX = -inX;
          inZ = -inZ;
        }
        planes.push({ px: p1[0], pz: p1[1], nx: inX, nz: inZ });
      }
      return planes;
    };

    const statPlanes = buildInwardHalfPlanes(stationaryPoly);
    const minInwardDist = (
      px: number,
      pz: number,
      planes: Array<{ px: number; pz: number; nx: number; nz: number }>
    ): number => {
      if (planes.length === 0) return -1;
      let best = Infinity;
      for (const pl of planes) {
        const dist = (px - pl.px) * pl.nx + (pz - pl.pz) * pl.nz;
        if (dist < best) best = dist;
      }
      return best;
    };

    const clipToInwardPlanes = (
      poly: Array<[number, number]>,
      planes: Array<{ px: number; pz: number; nx: number; nz: number }>,
      margin = 0.004
    ): Array<[number, number]> => {
      let cur = poly;
      for (const pl of planes) {
        cur = clipPolyHalfPlane2D(cur, pl.px, pl.pz, pl.nx, pl.nz, margin);
        if (cur.length < 3) return [];
      }
      return cur;
    };

    const statHoleInputs: PolygonHoleInput[] = [];
    const movHoleInputs: PolygonHoleInput[] = [];
    const stationaryHoles: FoldedPaperHoleSpec[] = [];
    const reflectedHoles: FoldedPaperHoleSpec[] = [];

    let statMinX = Infinity;
    let statMaxX = -Infinity;
    let statMinZ = Infinity;
    let statMaxZ = -Infinity;
    for (const pt of stationaryPoly) {
      if (pt[0] < statMinX) statMinX = pt[0];
      if (pt[0] > statMaxX) statMaxX = pt[0];
      if (pt[1] < statMinZ) statMinZ = pt[1];
      if (pt[1] > statMaxZ) statMaxZ = pt[1];
    }
    if (!Number.isFinite(statMinX)) {
      statMinX = -w / 2;
      statMaxX = w / 2;
      statMinZ = -d / 2;
      statMaxZ = d / 2;
    }
    const spanX = Math.max(1e-4, statMaxX - statMinX);
    const spanZ = Math.max(1e-4, statMaxZ - statMinZ);

    const combinedWorldHoles: Array<[number, number, number]> = [];
    if (Array.isArray(opts?.holesUV)) {
      for (const h of opts.holesUV) {
        if (!h) continue;
        const u = Array.isArray(h) ? Number(h[0]) || 0 : Number(h.u) || 0;
        const v = Array.isArray(h) ? Number(h[1]) || 0 : Number(h.v) || 0;
        const rOpt = Array.isArray(h) ? h[2] : h.r;
        const hx = statMinX + clamp(u, 0.02, 0.98) * spanX;
        const hz = statMinZ + clamp(v, 0.02, 0.98) * spanZ;
        const rawR = Math.max(
          0.02,
          rOpt !== undefined
            ? Number(rOpt) > 0.2
              ? Number(rOpt) * Math.min(spanX, spanZ)
              : Number(rOpt)
            : Math.min(0.068, Math.min(spanX, spanZ) * 0.056)
        );
        combinedWorldHoles.push([hx, hz, rawR]);
      }
    }
    if (Array.isArray(opts?.holes)) {
      for (const h of opts.holes) {
        if (!h) continue;
        const hx = Array.isArray(h) ? Number(h[0]) || 0 : Number(h.x) || 0;
        const hz = Array.isArray(h) ? Number(h[1]) || 0 : Number(h.z) || 0;
        const rawR = Math.max(
          0.02,
          Number(Array.isArray(h) ? (h[2] ?? 0.08) : (h.r ?? 0.08))
        );
        combinedWorldHoles.push([hx, hz, rawR]);
      }
    }

    for (const [initHx, initHz, rawR] of combinedWorldHoles) {
      let hx = initHx;
      let hz = initHz;

      // If hole center was specified on the folded/moving side, fold it onto stationary side first
      if ((hx - ax) * statNX + (hz - az) * statNZ < -1e-5) {
        const foldedBack = reflect2D([hx, hz], creaseA, creaseB);
        hx = foldedBack[0];
        hz = foldedBack[1];
      }

      let dCrease = (hx - ax) * statNX + (hz - az) * statNZ;
      if (dCrease >= rawR * 0.28 && dCrease < rawR + 0.010) {
        const nudge = rawR + 0.010 - dCrease;
        hx += statNX * nudge;
        hz += statNZ * nudge;
        dCrease = rawR + 0.010;
      }

      const dInward = minInwardDist(hx, hz, statPlanes);
      const mirrored = reflect2D([hx, hz], creaseA, creaseB);

      if (dCrease > rawR * 0.25 && dInward > 0.022) {
        // Distinct punch hole inside the folded sheet -> keep crisp circular hole on both layers
        const effR = Number(Math.min(rawR, Math.max(0.018, dInward - 0.006)).toFixed(6));
        statHoleInputs.push([hx, hz, effR]);
        stationaryHoles.push({ x: Number(hx.toFixed(6)), z: Number(hz.toFixed(6)), r: effR });
        if (movingPoly.length >= 3) {
          movHoleInputs.push([mirrored[0], mirrored[1], effR]);
          reflectedHoles.push({ x: mirrored[0], z: mirrored[1], r: effR });
        }
      } else {
        // Straddling crease or edge -> sample 28-gon and clip cleanly into both halves
        const segs = 28;
        const circlePoly: Array<[number, number]> = [];
        for (let k = 0; k < segs; k++) {
          const ang = (k / segs) * Math.PI * 2;
          circlePoly.push([hx + Math.cos(ang) * rawR, hz + Math.sin(ang) * rawR]);
        }
        const clippedStat = clipToInwardPlanes(circlePoly, statPlanes, 0.004);
        if (clippedStat.length >= 3 && polyAreaAbs2D(clippedStat) > 1e-5) {
          statHoleInputs.push(clippedStat);
          stationaryHoles.push({ x: Number(hx.toFixed(6)), z: Number(hz.toFixed(6)), r: rawR });
          if (movingPoly.length >= 3) {
            const clippedMov = clippedStat.map((pt) => reflect2D(pt, creaseA, creaseB));
            movHoleInputs.push(clippedMov);
            reflectedHoles.push({ x: mirrored[0], z: mirrored[1], r: rawR });
          }
        }
      }
    }

    if (Array.isArray(opts?.cutouts)) {
      for (const rawCut of opts.cutouts) {
        if (!Array.isArray(rawCut) || rawCut.length < 3) continue;
        let cutPts: Array<[number, number]> = rawCut.map((p) => [
          Number(p[0]) || 0,
          Number(p[1]) || 0,
        ]);
        let cx = 0;
        let cz = 0;
        for (const p of cutPts) {
          cx += p[0];
          cz += p[1];
        }
        cx /= cutPts.length;
        cz /= cutPts.length;
        if ((cx - ax) * statNX + (cz - az) * statNZ < -1e-5) {
          cutPts = cutPts.map((p) => reflect2D(p, creaseA, creaseB));
        }
        const clippedStat = clipToInwardPlanes(cutPts, statPlanes, 0.004);
        if (clippedStat.length >= 3 && polyAreaAbs2D(clippedStat) > 1e-5) {
          statHoleInputs.push(clippedStat);
          if (movingPoly.length >= 3) {
            movHoleInputs.push(clippedStat.map((p) => reflect2D(p, creaseA, creaseB)));
          }
        }
      }
    }

    const paperGroup = new THREE.Group() as FoldedPaperGroup;

    const stationaryGroup = polygon3D(stationaryPoly, {
      depth: thickness,
      color: frontColorHex,
      edgeColor: edgeColorHex,
      plane: 'xz',
      holes: statHoleInputs,
      parent: paperGroup,
    });

    // Hinge axis placed at y = thickness + layerGap / 2 so:
    // - At foldRatio = 0 (0°): movingGroup sits at y in [0, thickness], flush with stationaryGroup;
    // - At foldRatio = 1 (180°): movingGroup lands at y in [thickness + layerGap, 2*thickness + layerGap]
    //   directly above stationaryGroup with zero Z-fighting and exact reflect2D hole alignment!
    const layerGap = 0.006;
    const hingeY = thickness + layerGap * 0.5;
    const pivotGroup = new THREE.Group();
    pivotGroup.position.set(ax, hingeY, az);
    paperGroup.add(pivotGroup);

    let movingGroup: SolidMeshGroup;
    const axis3D = new THREE.Vector3(ux, 0, uz).normalize();

    if (movingPoly.length >= 3 && polyAreaAbs2D(movingPoly) > 1e-6) {
      movingGroup = polygon3D(movingPoly, {
        depth: thickness,
        color: backColorHex,
        edgeColor: edgeColorHex,
        plane: 'xz',
        holes: movHoleInputs,
        pos: [-ax, -hingeY, -az],
        parent: pivotGroup,
      });

      // Auto-orient axis3D so rotating +PI/2 lifts movingPoly into +Y (above desk), NEVER -Y!
      let mcx = 0;
      let mcz = 0;
      for (const p of movingPoly) {
        mcx += p[0];
        mcz += p[1];
      }
      mcx /= movingPoly.length;
      mcz /= movingPoly.length;
      const testVec = new THREE.Vector3(mcx - ax, 0, mcz - az).applyAxisAngle(
        axis3D,
        Math.PI * 0.5
      );
      if (testVec.y < 0) {
        axis3D.negate();
      }
    } else {
      movingGroup = new THREE.Group() as SolidMeshGroup;
      movingGroup.mesh = stationaryGroup.mesh;
      pivotGroup.add(movingGroup);
    }

    // Crisp dark dashed crease line clipped to actual paper boundary
    const creaseBoundaryPts = stationaryPoly.filter(
      (p) => Math.abs(signedDistToCrease(p[0], p[1])) < 1e-3
    );
    let cP1: [number, number] = creaseA;
    let cP2: [number, number] = creaseB;
    if (creaseBoundaryPts.length >= 2) {
      creaseBoundaryPts.sort(
        (p1, p2) => (p1[0] - ax) * ux + (p1[1] - az) * uz - ((p2[0] - ax) * ux + (p2[1] - az) * uz)
      );
      cP1 = creaseBoundaryPts[0];
      cP2 = creaseBoundaryPts[creaseBoundaryPts.length - 1];
    }
    const creaseY = thickness * 2 + layerGap + 0.004;
    const creaseLine = line(
      [
        [cP1[0], creaseY, cP1[1]],
        [cP2[0], creaseY, cP2[1]],
      ],
      {
        color: '#1e293b',
        dashed: true,
        opacity: 0.92,
        parent: paperGroup,
      }
    );

    const colFront = new THREE.Color(frontColorHex);
    const colBack = new THREE.Color(backColorHex);

    paperGroup.stationaryGroup = stationaryGroup;
    paperGroup.movingGroup = movingGroup;
    paperGroup.pivotGroup = pivotGroup;
    paperGroup.creaseLine = creaseLine;
    paperGroup.creaseAxis = axis3D.clone();
    paperGroup.stationaryPoly = stationaryPoly;
    paperGroup.movingPoly = movingPoly;
    paperGroup.stationaryHoles = stationaryHoles;
    paperGroup.reflectedHoles = reflectedHoles;
    paperGroup.allUnfoldedHoles = [...stationaryHoles, ...reflectedHoles];
    paperGroup.foldRatio = 1;

    paperGroup.setFold = (foldRatio: number) => {
      const r = clamp(foldRatio, 0, 1);
      paperGroup.foldRatio = r;
      pivotGroup.setRotationFromAxisAngle(axis3D, r * Math.PI);
      if (movingGroup.mesh && movingGroup.mesh !== stationaryGroup.mesh) {
        const mat = movingGroup.mesh.material as THREE.MeshStandardMaterial;
        if (mat && mat.color) {
          mat.color.lerpColors(colFront, colBack, 0.12 + 0.88 * r);
        }
      }
      // Keep crease line crisp just above whichever surface is topmost at current fold angle
      const curCreaseY = lerp(thickness + 0.005, thickness * 2 + layerGap + 0.004, r);
      creaseLine.setPoints([
        [cP1[0], curCreaseY, cP1[1]],
        [cP2[0], curCreaseY, cP2[1]],
      ]);
    };

    paperGroup.setFold(opts?.initialFold ?? 1);
    return mountNode(paperGroup, opts);
  };

  const triangleByAngles: Popbook3DToolkit['triangleByAngles'] = (
    angleADeg,
    angleBDeg,
    opts
  ) => {
    const aDeg = clamp(Number(angleADeg) || 60, 4, 170);
    const bDeg = clamp(Number(angleBDeg) || 60, 4, 176 - aDeg);
    const cDeg = Number((180 - aDeg - bDeg).toFixed(4));
    const baseLen = Math.max(0.25, Number(opts?.baseLen ?? 2.0));
    const plane = opts?.plane === 'xy' ? 'xy' : 'xz';

    const radA = deg(aDeg);
    const radB = deg(bDeg);
    const radC = deg(cDeg);
    // Law of Sines: side AC (length b) opposite to angle B
    const sideAC = (baseLen * Math.sin(radB)) / Math.max(1e-5, Math.sin(radC));

    const a2: [number, number] = [0, 0];
    const b2: [number, number] = [baseLen, 0];
    const c2: [number, number] =
      plane === 'xz'
        ? [sideAC * Math.cos(radA), -sideAC * Math.sin(radA)]
        : [sideAC * Math.cos(radA), sideAC * Math.sin(radA)];

    const gx = (a2[0] + b2[0] + c2[0]) / 3;
    const gy = (a2[1] + b2[1] + c2[1]) / 3;

    const ptsCentered: Array<[number, number]> = [
      [Number((a2[0] - gx).toFixed(5)), Number((a2[1] - gy).toFixed(5))],
      [Number((b2[0] - gx).toFixed(5)), Number((b2[1] - gy).toFixed(5))],
      [Number((c2[0] - gx).toFixed(5)), Number((c2[1] - gy).toFixed(5))],
    ];

    const group = polygon3D(ptsCentered, {
      depth: opts?.depth ?? 0.08,
      color: opts?.color ?? '#60a5fa',
      opacity: opts?.opacity ?? 1,
      plane,
      edgeColor: opts?.edgeColor ?? '#0f172a',
      pos: opts?.pos,
      position: opts?.position,
      parent: opts?.parent,
    });

    const A: Vec3Tuple =
      plane === 'xz'
        ? [ptsCentered[0][0], 0, ptsCentered[0][1]]
        : [ptsCentered[0][0], ptsCentered[0][1], 0];
    const B: Vec3Tuple =
      plane === 'xz'
        ? [ptsCentered[1][0], 0, ptsCentered[1][1]]
        : [ptsCentered[1][0], ptsCentered[1][1], 0];
    const C: Vec3Tuple =
      plane === 'xz'
        ? [ptsCentered[2][0], 0, ptsCentered[2][1]]
        : [ptsCentered[2][0], ptsCentered[2][1], 0];

    return {
      group,
      mesh: group.mesh,
      A,
      B,
      C,
      angles: [aDeg, bDeg, cDeg],
    };
  };

  const segment3D: Popbook3DToolkit['segment3D'] = (p1, p2, opts) => {
    const radius = Math.max(0.015, Number(opts?.radius ?? 0.05));
    const geom = new THREE.CylinderGeometry(radius, radius, 1, 16);
    const solid = buildSolidMaterialAndEdges(geom, {
      color: opts?.color ?? '#f59e0b',
      opacity: opts?.opacity ?? 1,
      parent: opts?.parent,
    }) as unknown as Segment3DGroup;

    const up = new THREE.Vector3(0, 1, 0);
    const updatePose = (aIn: Vec3Input, bIn: Vec3Input) => {
      const a = toVec3(aIn);
      const b = toVec3(bIn);
      const diff = b.clone().sub(a);
      const rawLen = diff.length();
      const len = Math.max(0.001, rawLen);
      const mid = a.clone().add(b).multiplyScalar(0.5);
      solid.position.copy(mid);
      solid.scale.set(1, len, 1);
      if (rawLen > 1e-5) {
        solid.quaternion.setFromUnitVectors(up, diff.divideScalar(rawLen));
      } else {
        solid.quaternion.identity();
      }
    };
    updatePose(p1, p2);
    solid.setEndpoints = updatePose;
    return solid;
  };

  const rod: Popbook3DToolkit['rod'] = (lengthOrP1: any, optsOrP2?: any, maybeOpts?: any) => {
    const isEndpoints =
      Array.isArray(lengthOrP1) ||
      lengthOrP1 instanceof THREE.Vector3 ||
      (lengthOrP1 && typeof lengthOrP1 === 'object');
    if (isEndpoints) {
      return segment3D(lengthOrP1, optsOrP2, maybeOpts);
    }
    const opts = optsOrP2;
    const safeLen = Math.max(0.05, Number(lengthOrP1) || 1);
    const radius = Math.max(0.015, Number(opts?.radius ?? 0.055));
    const geom = new THREE.CapsuleGeometry(radius, Math.max(0.01, safeLen - radius * 2), 8, 16);
    // Align along +X axis
    geom.rotateZ(-Math.PI / 2);
    if (opts?.anchor !== 'center') {
      // Default anchor at x=0 extending to x=safeLen so mounting in kit.hinge rotates around left endpoint!
      geom.translate(safeLen / 2, 0, 0);
    }
    geom.computeVertexNormals();
    return buildSolidMaterialAndEdges(geom, {
      color: opts?.color ?? '#f59e0b',
      opacity: opts?.opacity ?? 1,
      pos: opts?.pos,
      position: opts?.position,
      rotation: opts?.rotation,
      parent: opts?.parent,
    });
  };

  const cloth: Popbook3DToolkit['cloth'] = (width, depth, opts) => {
    const w = Math.max(0.2, Number(width) || 1.8);
    const d = Math.max(0.2, Number(depth) || 1.4);
    const arch = Number(opts?.arch ?? 0.12);
    const opacity = clamp(opts?.opacity ?? 0.92, 0, 1);
    const color = opts?.color ?? '#ef4444';

    const geom = new THREE.PlaneGeometry(w, d, 24, 24);
    geom.rotateX(-Math.PI / 2);
    const posAttr = geom.attributes.position;
    for (let i = 0; i < posAttr.count; i++) {
      const x = posAttr.getX(i);
      const z = posAttr.getZ(i);
      const nx = x / (w * 0.5);
      const nz = z / (d * 0.5);
      const dome = Math.max(0, Math.cos(nx * Math.PI * 0.5) * Math.cos(nz * Math.PI * 0.5));
      const ripple = 0.014 * Math.sin(nx * 4.2 + nz * 2.5);
      posAttr.setY(i, arch * dome + ripple + 0.015);
    }
    geom.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: 0.78,
      metalness: 0.02,
      transparent: true,
      opacity,
      side: THREE.DoubleSide,
    });
    mat.userData = { alwaysTransparent: true };

    const mesh = new THREE.Mesh(geom, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    // Soft stitched border hem around the cloth perimeter
    const hw = w / 2;
    const hd = d / 2;
    const hemPts = [
      new THREE.Vector3(-hw, 0.02, -hd),
      new THREE.Vector3(hw, 0.02, -hd),
      new THREE.Vector3(hw, 0.02, hd),
      new THREE.Vector3(-hw, 0.02, hd),
      new THREE.Vector3(-hw, 0.02, -hd),
    ];
    const hemGeom = new THREE.BufferGeometry().setFromPoints(hemPts);
    const hemMat = new THREE.LineBasicMaterial({
      color: '#991b1b',
      transparent: true,
      opacity: opacity * 0.9,
    });
    hemMat.userData = { isEdgeLine: true, alwaysTransparent: true };
    const hemLine = new THREE.Line(hemGeom, hemMat);

    const group = new THREE.Group() as ClothGroup;
    group.add(mesh);
    group.add(hemLine);
    group.mesh = mesh;
    group.setOpacity = (v: number) => setOpacity(group, v);

    return mountNode(group, opts);
  };

  const box: Popbook3DToolkit['box'] = (w, h, d, opts) => {
    const sw = Math.max(0.02, Number(w) || 1);
    const sh = Math.max(0.02, Number(h) || 1);
    const sd = Math.max(0.02, Number(d) || 1);
    const geom = new THREE.BoxGeometry(sw, sh, sd);
    if (opts?.bottomAtZero) {
      geom.translate(0, sh / 2, 0);
    }
    return buildSolidMaterialAndEdges(geom, opts);
  };

  const cylinder: Popbook3DToolkit['cylinder'] = (rTop, rBot, h, opts) => {
    const rt = Math.max(0.01, Number(rTop) || 0.5);
    const rb = Math.max(0.01, Number(rBot) || 0.5);
    const sh = Math.max(0.02, Number(h) || 1);
    const geom = new THREE.CylinderGeometry(rt, rb, sh, 28);
    if (opts?.bottomAtZero) {
      geom.translate(0, sh / 2, 0);
    }
    return buildSolidMaterialAndEdges(geom, opts);
  };

  const cone: Popbook3DToolkit['cone'] = (r, h, opts) => {
    const sr = Math.max(0.02, Number(r) || 0.5);
    const sh = Math.max(0.02, Number(h) || 1);
    const geom = new THREE.ConeGeometry(sr, sh, 28);
    if (opts?.bottomAtZero) {
      geom.translate(0, sh / 2, 0);
    }
    return buildSolidMaterialAndEdges(geom, opts);
  };

  const sphere: Popbook3DToolkit['sphere'] = (r, opts) => {
    const sr = Math.max(0.02, Number(r) || 0.5);
    const geom = new THREE.SphereGeometry(sr, 24, 20);
    if (opts?.bottomAtZero) {
      geom.translate(0, sr, 0);
    }
    return buildSolidMaterialAndEdges(geom, opts);
  };

  const ring: Popbook3DToolkit['ring'] = (innerR, outerR, depthOrOpts: any = 0.08, maybeOpts?: any) => {
    const isOpts3 = depthOrOpts && typeof depthOrOpts === 'object';
    const opts = isOpts3 ? depthOrOpts : maybeOpts;
    const depth = isOpts3 ? Number(depthOrOpts.depth ?? depthOrOpts.height ?? 0.08) : Number(depthOrOpts);
    const rOut = Math.max(0.08, Number(outerR) || 0.8);
    const rIn = clamp(Number(innerR) || 0.4, 0.01, rOut - 0.02);
    const d = Math.max(0.01, Number.isFinite(depth) && depth > 0 ? depth : 0.08);
    const shape = new THREE.Shape();
    shape.absarc(0, 0, rOut, 0, Math.PI * 2, false);
    const hole = new THREE.Path();
    hole.absarc(0, 0, rIn, 0, Math.PI * 2, true);
    shape.holes.push(hole);

    const geom = new THREE.ExtrudeGeometry(shape, {
      depth: d,
      bevelEnabled: false,
      curveSegments: 32,
    });
    if (opts?.plane !== 'xy') {
      geom.rotateX(-Math.PI / 2);
    } else {
      geom.translate(0, 0, -d / 2);
    }
    geom.computeVertexNormals();
    return buildSolidMaterialAndEdges(geom, opts);
  };

  const hinge: Popbook3DToolkit['hinge'] = (pos, axisOrOpts?: any, maybeOpts?: any) => {
    const isAxis = Array.isArray(axisOrOpts) || axisOrOpts instanceof THREE.Vector3;
    const axisVec = isAxis ? toVec3(axisOrOpts).normalize() : new THREE.Vector3(0, 0, 1);
    const opts = isAxis ? maybeOpts : axisOrOpts;
    const group = new THREE.Group() as THREE.Group & { setAngle?: (rad: number) => void };
    group.setAngle = (rad: number) => {
      group.quaternion.setFromAxisAngle(axisVec.lengthSq() > 1e-6 ? axisVec : new THREE.Vector3(0, 0, 1), Number(rad) || 0);
    };
    return mountNode(group, { pos, parent: opts?.parent });
  };

  const label: Popbook3DToolkit['label'] = (text, pos, opts) => {
    const bgColor = opts?.bg ?? '#ffffff';
    const textColor = opts?.color ?? '#0f172a';
    const borderColor = opts?.border ?? '#cbd5e1';
    const scaleFactor = Math.max(0.35, Number(opts?.scale ?? 1));
    const worldHeight = 0.34 * scaleFactor;

    let currentText = String(text ?? '');
    const initial = buildPillLabelTexture(currentText, bgColor, textColor, borderColor);
    const mat = new THREE.SpriteMaterial({
      map: initial.texture,
      transparent: true,
      opacity: 1,
      depthTest: false,
      depthWrite: false,
    });
    mat.userData = { isSprite: true, alwaysTransparent: true };

    const sprite = new THREE.Sprite(mat) as LabelSprite;
    sprite.scale.set(worldHeight * initial.aspect, worldHeight, 1);
    sprite.renderOrder = 999;
    sprite.raycast = NOOP_RAYCAST;

    sprite.setText = (nextText: string) => {
      const nextStr = String(nextText ?? '');
      if (nextStr === currentText) return;
      currentText = nextStr;
      const prevMap = mat.map;
      const updated = buildPillLabelTexture(currentText, bgColor, textColor, borderColor);
      mat.map = updated.texture;
      mat.needsUpdate = true;
      sprite.scale.set(worldHeight * updated.aspect, worldHeight, 1);
      if (prevMap) prevMap.dispose();
    };
    sprite.setVisible = (visible: boolean) => {
      sprite.visible = Boolean(visible);
    };

    return mountNode(sprite, { pos, parent: opts?.parent });
  };

  const pawn: Popbook3DToolkit['pawn'] = (pawnLabel, opts) => {
    const color = opts?.color ?? '#2563eb';
    const kind = opts?.kind ?? 'person';
    const s = Math.max(0.4, Number(opts?.scale ?? 1));
    const group = new THREE.Group() as PawnGroup;

    if (kind === 'car') {
      box(0.54 * s, 0.16 * s, 0.3 * s, {
        color,
        pos: [0, 0.14 * s, 0],
        parent: group,
      });
      box(0.3 * s, 0.14 * s, 0.26 * s, {
        color: '#e0f2fe',
        pos: [-0.02 * s, 0.28 * s, 0],
        parent: group,
      });
      const wheelOffsets: Array<[number, number]> = [
        [-0.16 * s, 0.15 * s],
        [0.16 * s, 0.15 * s],
        [-0.16 * s, -0.15 * s],
        [0.16 * s, -0.15 * s],
      ];
      for (const [wx, wz] of wheelOffsets) {
        const wCyl = cylinder(0.065 * s, 0.065 * s, 0.05 * s, {
          color: '#1e293b',
          pos: [wx, 0.065 * s, wz],
          rotation: [Math.PI / 2, 0, 0],
          parent: group,
        });
        void wCyl;
      }
    } else if (kind === 'boat') {
      polygon3D(
        [
          [-0.32 * s, -0.14 * s],
          [0.24 * s, -0.14 * s],
          [0.36 * s, 0],
          [0.24 * s, 0.14 * s],
          [-0.32 * s, 0.14 * s],
        ],
        {
          depth: 0.14 * s,
          color,
          plane: 'xz',
          parent: group,
        }
      );
      cylinder(0.02 * s, 0.02 * s, 0.38 * s, {
        color: '#78350f',
        pos: [0, 0.32 * s, 0],
        parent: group,
      });
      polygon3D(
        [
          [0, 0.16 * s],
          [0.24 * s, 0.18 * s],
          [0, 0.48 * s],
        ],
        {
          depth: 0.02 * s,
          color: '#ffffff',
          plane: 'xy',
          parent: group,
        }
      );
    } else if (kind === 'animal') {
      sphere(0.16 * s, { color, pos: [0, 0.16 * s, 0], parent: group });
      sphere(0.11 * s, { color, pos: [0.14 * s, 0.28 * s, 0], parent: group });
      cone(0.04 * s, 0.12 * s, { color, pos: [0.12 * s, 0.41 * s, -0.05 * s], parent: group });
      cone(0.04 * s, 0.12 * s, { color, pos: [0.12 * s, 0.41 * s, 0.05 * s], parent: group });
    } else {
      cylinder(0.16 * s, 0.18 * s, 0.05 * s, {
        color: '#e2e8f0',
        pos: [0, 0.025 * s, 0],
        parent: group,
      });
      cone(0.14 * s, 0.34 * s, {
        color,
        pos: [0, 0.22 * s, 0],
        parent: group,
      });
      sphere(0.11 * s, {
        color: '#fde68a',
        pos: [0, 0.46 * s, 0],
        parent: group,
      });
    }

    const lbl = label(pawnLabel, [0, 0.72 * s, 0], {
      bg: color,
      color: '#ffffff',
      border: '#ffffff',
      scale: 0.85,
      parent: group,
    });
    group.labelSprite = lbl;
    group.setLabel = (nextText: string) => lbl.setText(nextText);

    return mountNode(group, opts);
  };

  const prop: Popbook3DToolkit['prop'] = (kindRaw, opts) => {
    const raw = String(kindRaw || 'apple').trim().toLowerCase();
    const aliasMap: Record<string, string> = {
      rabbit: 'bunny',
      hare: 'bunny',
      duckling: 'duck',
      goose: 'duck',
      chicken: 'chick',
      hen: 'chick',
      goat: 'sheep',
      lamb: 'sheep',
      bee: 'ladybug',
      butterfly: 'bird',
      panda: 'monkey',
      bear: 'monkey',
      squirrel: 'bunny',
      cat: 'bunny',
      dog: 'bunny',
      fish: 'duck',
      tomato: 'apple',
      orange: 'apple',
      watermelon: 'apple',
      radish: 'carrot',
      cabbage: 'tree',
      mushroom: 'apple',
      rose: 'flower',
      star: 'flower',
      ball: 'bead',
      marbles: 'bead',
      coin: 'button',
      stick_bundle: 'ten_bundle',
      bundle: 'ten_bundle',
    };
    const kind = aliasMap[raw] ?? raw;
    const s = Math.max(0.3, Number(opts?.scale ?? 1));
    const group = new THREE.Group() as PropGroup;
    group.kind = kind;

    const addPart = (
      geom: THREE.BufferGeometry,
      color: string,
      p: Vec3Tuple = [0, 0, 0],
      rot: Vec3Tuple = [0, 0, 0],
      sc: Vec3Tuple = [1, 1, 1],
      extra?: { transparent?: boolean; opacity?: number; roughness?: number }
    ) => {
      const trans = Boolean(extra?.transparent) || (extra?.opacity !== undefined && extra.opacity < 0.999);
      const mat = new THREE.MeshStandardMaterial({
        color,
        roughness: extra?.roughness ?? 0.42,
        metalness: 0.05,
        transparent: trans,
        opacity: extra?.opacity ?? 1,
        depthWrite: !trans,
      });
      mat.userData = { alwaysTransparent: trans, glassOrWater: trans };
      const m = new THREE.Mesh(geom, mat);
      m.position.set(p[0] * s, p[1] * s, p[2] * s);
      m.rotation.set(rot[0], rot[1], rot[2]);
      m.scale.set(sc[0] * s, sc[1] * s, sc[2] * s);
      m.castShadow = !trans;
      m.receiveShadow = true;
      group.add(m);
      return m;
    };

    if (kind === 'bunny') {
      const col = opts?.color ?? '#f8fafc';
      addPart(new THREE.SphereGeometry(0.18, 16, 12), col, [0, 0.17, 0], [0, 0, 0], [1, 0.95, 1.08]);
      addPart(new THREE.SphereGeometry(0.135, 16, 12), col, [0, 0.37, 0.04]);
      addPart(new THREE.SphereGeometry(0.06, 10, 8), '#ffffff', [0, 0.14, -0.18]);
      addPart(new THREE.CapsuleGeometry(0.036, 0.16, 6, 10), col, [-0.06, 0.56, 0.02], [0, 0, 0.1]);
      addPart(new THREE.CapsuleGeometry(0.036, 0.16, 6, 10), col, [0.06, 0.56, 0.02], [0, 0, -0.1]);
      addPart(new THREE.CapsuleGeometry(0.018, 0.11, 4, 8), '#f9a8d4', [-0.06, 0.56, 0.038], [0, 0, 0.1]);
      addPart(new THREE.CapsuleGeometry(0.018, 0.11, 4, 8), '#f9a8d4', [0.06, 0.56, 0.038], [0, 0, -0.1]);
      addPart(new THREE.SphereGeometry(0.018, 8, 6), '#1e293b', [-0.05, 0.39, 0.16]);
      addPart(new THREE.SphereGeometry(0.018, 8, 6), '#1e293b', [0.05, 0.39, 0.16]);
      addPart(new THREE.SphereGeometry(0.022, 8, 6), '#f472b6', [0, 0.36, 0.175]);
    } else if (kind === 'duck') {
      const col = opts?.color ?? '#facc15';
      addPart(new THREE.SphereGeometry(0.18, 16, 12), col, [0, 0.15, 0], [0, 0, 0], [1, 0.82, 1.25]);
      addPart(new THREE.SphereGeometry(0.12, 16, 12), col, [0, 0.34, 0.1]);
      addPart(new THREE.SphereGeometry(0.07, 12, 8), '#f97316', [0, 0.32, 0.23], [0, 0, 0], [1, 0.45, 1.15]);
      addPart(new THREE.SphereGeometry(0.05, 10, 8), col, [-0.16, 0.17, 0], [0, 0, 0], [0.55, 0.85, 1.4]);
      addPart(new THREE.SphereGeometry(0.05, 10, 8), col, [0.16, 0.17, 0], [0, 0, 0], [0.55, 0.85, 1.4]);
      addPart(new THREE.SphereGeometry(0.016, 8, 6), '#0f172a', [-0.05, 0.37, 0.2]);
      addPart(new THREE.SphereGeometry(0.016, 8, 6), '#0f172a', [0.05, 0.37, 0.2]);
    } else if (kind === 'bird') {
      const col = opts?.color ?? '#38bdf8';
      addPart(new THREE.SphereGeometry(0.16, 16, 12), col, [0, 0.16, 0], [0, 0, 0], [0.95, 0.9, 1.2]);
      addPart(new THREE.SphereGeometry(0.115, 14, 10), '#ffffff', [0, 0.14, 0.05], [0, 0, 0], [0.9, 0.85, 0.9]);
      addPart(new THREE.SphereGeometry(0.11, 14, 10), col, [0, 0.32, 0.09]);
      addPart(new THREE.ConeGeometry(0.036, 0.1, 10), '#f59e0b', [0, 0.31, 0.22], [Math.PI / 2, 0, 0]);
      addPart(new THREE.SphereGeometry(0.048, 10, 8), col, [-0.15, 0.19, -0.02], [0, 0, 0.25], [0.5, 0.7, 1.4]);
      addPart(new THREE.SphereGeometry(0.048, 10, 8), col, [0.15, 0.19, -0.02], [0, 0, -0.25], [0.5, 0.7, 1.4]);
      addPart(new THREE.SphereGeometry(0.015, 8, 6), '#0f172a', [-0.045, 0.35, 0.185]);
      addPart(new THREE.SphereGeometry(0.015, 8, 6), '#0f172a', [0.045, 0.35, 0.185]);
    } else if (kind === 'chick') {
      const col = opts?.color ?? '#fde047';
      addPart(new THREE.SphereGeometry(0.15, 16, 12), col, [0, 0.14, 0]);
      addPart(new THREE.SphereGeometry(0.115, 14, 10), col, [0, 0.32, 0.04]);
      addPart(new THREE.ConeGeometry(0.032, 0.08, 10), '#fb923c', [0, 0.31, 0.16], [Math.PI / 2, 0, 0]);
      addPart(new THREE.SphereGeometry(0.028, 8, 6), '#ef4444', [0, 0.44, 0.04]);
      addPart(new THREE.SphereGeometry(0.015, 8, 6), '#0f172a', [-0.042, 0.34, 0.14]);
      addPart(new THREE.SphereGeometry(0.015, 8, 6), '#0f172a', [0.042, 0.34, 0.14]);
    } else if (kind === 'sheep') {
      const wool = opts?.color ?? '#f8fafc';
      addPart(new THREE.SphereGeometry(0.18, 14, 10), wool, [0, 0.2, 0], [0, 0, 0], [1.05, 0.95, 1.25]);
      addPart(new THREE.SphereGeometry(0.11, 12, 10), wool, [-0.09, 0.23, 0.05]);
      addPart(new THREE.SphereGeometry(0.11, 12, 10), wool, [0.09, 0.23, 0.05]);
      addPart(new THREE.SphereGeometry(0.11, 12, 10), '#fed7aa', [0, 0.32, 0.16]);
      addPart(new THREE.SphereGeometry(0.06, 10, 8), wool, [0, 0.42, 0.15]);
      addPart(new THREE.CylinderGeometry(0.025, 0.022, 0.12, 8), '#475569', [-0.08, 0.06, 0.09]);
      addPart(new THREE.CylinderGeometry(0.025, 0.022, 0.12, 8), '#475569', [0.08, 0.06, 0.09]);
      addPart(new THREE.CylinderGeometry(0.025, 0.022, 0.12, 8), '#475569', [-0.08, 0.06, -0.09]);
      addPart(new THREE.CylinderGeometry(0.025, 0.022, 0.12, 8), '#475569', [0.08, 0.06, -0.09]);
      addPart(new THREE.SphereGeometry(0.015, 8, 6), '#0f172a', [-0.04, 0.34, 0.255]);
      addPart(new THREE.SphereGeometry(0.015, 8, 6), '#0f172a', [0.04, 0.34, 0.255]);
    } else if (kind === 'ladybug') {
      const shell = opts?.color ?? '#ef4444';
      addPart(new THREE.SphereGeometry(0.18, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), shell, [0, 0.03, 0], [0, 0, 0], [1, 0.9, 1.15]);
      addPart(new THREE.SphereGeometry(0.09, 12, 10), '#1e293b', [0, 0.09, 0.17]);
      addPart(new THREE.SphereGeometry(0.032, 8, 6), '#0f172a', [-0.08, 0.14, 0.03]);
      addPart(new THREE.SphereGeometry(0.032, 8, 6), '#0f172a', [0.08, 0.14, 0.03]);
      addPart(new THREE.SphereGeometry(0.03, 8, 6), '#0f172a', [-0.06, 0.12, -0.09]);
      addPart(new THREE.SphereGeometry(0.03, 8, 6), '#0f172a', [0.06, 0.12, -0.09]);
    } else if (kind === 'monkey') {
      const fur = opts?.color ?? '#b45309';
      addPart(new THREE.SphereGeometry(0.16, 16, 12), fur, [0, 0.16, 0]);
      addPart(new THREE.SphereGeometry(0.11, 12, 10), '#fed7aa', [0, 0.16, 0.07]);
      addPart(new THREE.SphereGeometry(0.13, 14, 10), fur, [0, 0.37, 0.03]);
      addPart(new THREE.SphereGeometry(0.095, 12, 10), '#fed7aa', [0, 0.35, 0.08]);
      addPart(new THREE.SphereGeometry(0.05, 10, 8), fur, [-0.13, 0.38, 0.02]);
      addPart(new THREE.SphereGeometry(0.05, 10, 8), fur, [0.13, 0.38, 0.02]);
      addPart(new THREE.SphereGeometry(0.016, 8, 6), '#0f172a', [-0.045, 0.38, 0.165]);
      addPart(new THREE.SphereGeometry(0.016, 8, 6), '#0f172a', [0.045, 0.38, 0.165]);
    } else if (kind === 'frog') {
      const col = opts?.color ?? '#22c55e';
      addPart(new THREE.SphereGeometry(0.19, 16, 12), col, [0, 0.14, 0], [0, 0, 0], [1.1, 0.78, 1.05]);
      addPart(new THREE.SphereGeometry(0.11, 12, 10), '#bbf7d0', [0, 0.11, 0.08], [0, 0, 0], [0.95, 0.65, 0.8]);
      addPart(new THREE.SphereGeometry(0.052, 12, 8), col, [-0.09, 0.29, 0.08]);
      addPart(new THREE.SphereGeometry(0.052, 12, 8), col, [0.09, 0.29, 0.08]);
      addPart(new THREE.SphereGeometry(0.03, 10, 8), '#ffffff', [-0.09, 0.31, 0.11]);
      addPart(new THREE.SphereGeometry(0.03, 10, 8), '#ffffff', [0.09, 0.31, 0.11]);
      addPart(new THREE.SphereGeometry(0.018, 8, 6), '#0f172a', [-0.09, 0.31, 0.13]);
      addPart(new THREE.SphereGeometry(0.018, 8, 6), '#0f172a', [0.09, 0.31, 0.13]);
    } else if (kind === 'apple') {
      const col = opts?.color ?? '#ef4444';
      addPart(new THREE.SphereGeometry(0.19, 18, 14), col, [0, 0.18, 0], [0, 0, 0], [1, 0.92, 1], { roughness: 0.28 });
      addPart(new THREE.CylinderGeometry(0.02, 0.025, 0.1, 8), '#78350f', [0, 0.38, 0]);
      addPart(new THREE.SphereGeometry(0.06, 10, 8), '#22c55e', [0.06, 0.39, 0], [0, 0, -0.35], [1.2, 0.3, 0.7]);
    } else if (kind === 'peach') {
      const col = opts?.color ?? '#fb7185';
      addPart(new THREE.SphereGeometry(0.18, 18, 14), col, [0, 0.18, 0], [0, 0, 0], [1, 1.04, 0.96], { roughness: 0.38 });
      addPart(new THREE.ConeGeometry(0.075, 0.09, 12), '#fda4af', [0, 0.36, 0]);
      addPart(new THREE.SphereGeometry(0.055, 10, 8), '#16a34a', [-0.08, 0.32, 0], [0, 0, 0.5], [1.2, 0.3, 0.6]);
      addPart(new THREE.SphereGeometry(0.055, 10, 8), '#16a34a', [0.08, 0.32, 0], [0, 0, -0.5], [1.2, 0.3, 0.6]);
    } else if (kind === 'strawberry') {
      const col = opts?.color ?? '#e11d48';
      addPart(new THREE.ConeGeometry(0.16, 0.32, 16), col, [0, 0.18, 0], [Math.PI, 0, 0]);
      addPart(new THREE.CylinderGeometry(0.15, 0.09, 0.05, 8), '#16a34a', [0, 0.34, 0]);
      addPart(new THREE.SphereGeometry(0.016, 6, 6), '#fef08a', [0.08, 0.22, 0.09]);
      addPart(new THREE.SphereGeometry(0.016, 6, 6), '#fef08a', [-0.08, 0.2, 0.09]);
      addPart(new THREE.SphereGeometry(0.016, 6, 6), '#fef08a', [0, 0.15, 0.11]);
    } else if (kind === 'carrot') {
      const col = opts?.color ?? '#f97316';
      addPart(new THREE.ConeGeometry(0.1, 0.42, 14), col, [0, 0.22, 0], [Math.PI, 0, 0]);
      addPart(new THREE.CylinderGeometry(0.022, 0.018, 0.14, 8), '#16a34a', [0, 0.47, 0], [0.15, 0, 0.15]);
      addPart(new THREE.CylinderGeometry(0.02, 0.016, 0.13, 8), '#22c55e', [-0.03, 0.46, 0.02], [-0.2, 0, 0.2]);
      addPart(new THREE.CylinderGeometry(0.02, 0.016, 0.13, 8), '#22c55e', [0.03, 0.46, -0.02], [0.2, 0, -0.2]);
    } else if (kind === 'flower') {
      const petalCol = opts?.color ?? '#f472b6';
      addPart(new THREE.CylinderGeometry(0.022, 0.025, 0.28, 8), '#16a34a', [0, 0.14, 0]);
      addPart(new THREE.SphereGeometry(0.075, 12, 10), '#facc15', [0, 0.3, 0]);
      for (let i = 0; i < 5; i++) {
        const ang = (i / 5) * Math.PI * 2;
        addPart(
          new THREE.SphereGeometry(0.068, 10, 8),
          petalCol,
          [Math.cos(ang) * 0.11, 0.3, Math.sin(ang) * 0.11],
          [0, 0, 0],
          [1, 0.45, 1]
        );
      }
    } else if (kind === 'tree') {
      const leafCol = opts?.color ?? '#22c55e';
      addPart(new THREE.CylinderGeometry(0.055, 0.075, 0.26, 10), '#78350f', [0, 0.13, 0]);
      addPart(new THREE.SphereGeometry(0.2, 14, 12), leafCol, [0, 0.36, 0]);
      addPart(new THREE.SphereGeometry(0.14, 12, 10), '#4ade80', [0.08, 0.47, 0.03]);
      addPart(new THREE.SphereGeometry(0.14, 12, 10), '#16a34a', [-0.08, 0.44, -0.03]);
    } else if (kind === 'bubble') {
      const col = opts?.color ?? '#7dd3fc';
      addPart(new THREE.SphereGeometry(0.18, 18, 14), col, [0, 0.19, 0], [0, 0, 0], [1, 1, 1], {
        transparent: true,
        opacity: 0.48,
        roughness: 0.12,
      });
      addPart(new THREE.SphereGeometry(0.04, 8, 6), '#ffffff', [-0.07, 0.27, 0.11], [0, 0, 0], [1, 1, 1], {
        transparent: true,
        opacity: 0.8,
      });
    } else if (kind === 'ring') {
      const col = opts?.color ?? '#10b981';
      addPart(new THREE.TorusGeometry(0.16, 0.038, 12, 24), col, [0, 0.04, 0], [Math.PI / 2, 0, 0]);
    } else if (kind === 'button') {
      const col = opts?.color ?? '#3b82f6';
      addPart(new THREE.CylinderGeometry(0.17, 0.17, 0.055, 20), col, [0, 0.028, 0]);
      addPart(new THREE.TorusGeometry(0.15, 0.022, 8, 20), col, [0, 0.052, 0], [Math.PI / 2, 0, 0]);
      addPart(new THREE.CylinderGeometry(0.015, 0.015, 0.065, 8), '#0f172a', [-0.04, 0.03, -0.04]);
      addPart(new THREE.CylinderGeometry(0.015, 0.015, 0.065, 8), '#0f172a', [0.04, 0.03, -0.04]);
      addPart(new THREE.CylinderGeometry(0.015, 0.015, 0.065, 8), '#0f172a', [-0.04, 0.03, 0.04]);
      addPart(new THREE.CylinderGeometry(0.015, 0.015, 0.065, 8), '#0f172a', [0.04, 0.03, 0.04]);
    } else if (kind === 'ten_bundle') {
      const stickCol = opts?.color ?? '#d97706';
      const stickOffsets: Array<[number, number]> = [
        [-0.055, -0.045],
        [0, -0.045],
        [0.055, -0.045],
        [-0.082, 0],
        [-0.027, 0],
        [0.027, 0],
        [0.082, 0],
        [-0.055, 0.045],
        [0, 0.045],
        [0.055, 0.045],
      ];
      for (const [ox, oz] of stickOffsets) {
        addPart(new THREE.CylinderGeometry(0.022, 0.022, 0.54, 10), stickCol, [ox, 0.27, oz]);
      }
      addPart(new THREE.TorusGeometry(0.112, 0.02, 10, 22), '#ef4444', [0, 0.27, 0], [Math.PI / 2, 0, 0]);
    } else if (kind === 'stick') {
      const stickCol = opts?.color ?? '#d97706';
      addPart(new THREE.CylinderGeometry(0.026, 0.026, 0.54, 10), stickCol, [0, 0.27, 0]);
    } else if (kind === 'bead') {
      const col = opts?.color ?? '#f59e0b';
      addPart(new THREE.SphereGeometry(0.12, 16, 12), col, [0, 0.09, 0], [0, 0, 0], [1, 0.72, 1], { roughness: 0.25 });
    } else {
      const col = opts?.color ?? '#60a5fa';
      addPart(new THREE.SphereGeometry(0.16, 16, 12), col, [0, 0.16, 0]);
    }

    if (opts?.label) {
      const lbl = label(opts.label, [0, 0.62 * s, 0], {
        bg: '#ffffff',
        color: '#0f172a',
        border: '#cbd5e1',
        scale: 0.78,
        parent: group,
      });
      group.labelSprite = lbl;
      group.setLabel = (nextText: string) => lbl.setText(nextText);
    }

    return mountNode(group, opts);
  };

  const card: Popbook3DToolkit['card'] = (text, opts) => {
    const w = Math.max(0.28, Number(opts?.width ?? 0.82));
    const d = Math.max(0.28, Number(opts?.depth ?? 0.56));
    const h = Math.max(0.03, Number(opts?.height ?? 0.06));
    let curText = String(text ?? '');
    let curBg = opts?.bg ?? '#ffffff';
    let curColor = opts?.color ?? '#1e293b';
    let curBorder = opts?.border ?? '#3b82f6';

    const group = new THREE.Group() as CardGroup;
    const baseBox = box(w, h, d, {
      color: '#f8fafc',
      edgeColor: curBorder,
      bottomAtZero: true,
      parent: group,
    });

    const faceGeom = new THREE.PlaneGeometry(w * 0.94, d * 0.94);
    faceGeom.rotateX(-Math.PI / 2);
    const faceMat = new THREE.MeshBasicMaterial({
      map: buildCardFaceTexture(curText, curBg, curColor, curBorder),
      transparent: true,
    });
    const faceMesh = new THREE.Mesh(faceGeom, faceMat);
    faceMesh.position.set(0, h + 0.004, 0);
    group.add(faceMesh);

    group.boxMesh = baseBox.mesh;
    group.faceMesh = faceMesh;

    const refreshFace = () => {
      const oldMap = faceMat.map;
      faceMat.map = buildCardFaceTexture(curText, curBg, curColor, curBorder);
      faceMat.needsUpdate = true;
      if (oldMap) oldMap.dispose();
    };

    group.setText = (nextText, nextOpts) => {
      const nextStr = String(nextText ?? '');
      const nextBg = nextOpts?.bg ?? curBg;
      const nextCol = nextOpts?.color ?? curColor;
      const nextBorder = nextOpts?.border ?? curBorder;
      if (
        nextStr === curText &&
        nextBg === curBg &&
        nextCol === curColor &&
        nextBorder === curBorder
      ) {
        return;
      }
      curText = nextStr;
      curBg = nextBg;
      curColor = nextCol;
      curBorder = nextBorder;
      refreshFace();
    };

    group.setHighlight = (highlighted: boolean) => {
      const nextBg = highlighted ? '#fef3c7' : opts?.bg ?? '#ffffff';
      const nextCol = highlighted ? '#b45309' : opts?.color ?? '#1e293b';
      const nextBorder = highlighted ? '#f59e0b' : opts?.border ?? '#3b82f6';
      if (nextBg === curBg && nextCol === curColor && nextBorder === curBorder) return;
      curBg = nextBg;
      curColor = nextCol;
      curBorder = nextBorder;
      refreshFace();
    };

    return mountNode(group, opts);
  };

  const abacus: Popbook3DToolkit['abacus'] = (initTens, initOnes, opts) => {
    const s = Math.max(0.45, Number(opts?.scale ?? 1));
    const group = new THREE.Group() as AbacusGroup;

    // Wooden base
    box(1.36 * s, 0.1 * s, 0.58 * s, {
      color: '#d97706',
      edgeColor: '#78350f',
      bottomAtZero: true,
      parent: group,
    });
    // Left rod (十位) & Right rod (个位)
    const rodH = 1.04 * s;
    cylinder(0.022 * s, 0.022 * s, rodH, {
      color: '#94a3b8',
      edgeColor: '#475569',
      bottomAtZero: true,
      pos: [-0.34 * s, 0.1 * s, 0],
      parent: group,
    });
    cylinder(0.022 * s, 0.022 * s, rodH, {
      color: '#94a3b8',
      edgeColor: '#475569',
      bottomAtZero: true,
      pos: [0.34 * s, 0.1 * s, 0],
      parent: group,
    });

    // Place plaques
    card('十位', {
      width: 0.52 * s,
      depth: 0.24 * s,
      height: 0.04 * s,
      bg: '#fee2e2',
      color: '#b91c1c',
      border: '#ef4444',
      pos: [-0.34 * s, 0.08 * s, 0.22 * s],
      parent: group,
    });
    card('个位', {
      width: 0.52 * s,
      depth: 0.24 * s,
      height: 0.04 * s,
      bg: '#dbeafe',
      color: '#1d4ed8',
      border: '#3b82f6',
      pos: [0.34 * s, 0.08 * s, 0.22 * s],
      parent: group,
    });

    const tensBeads: THREE.Object3D[] = [];
    const onesBeads: THREE.Object3D[] = [];
    const maxBeads = 10;
    const beadH = 0.088 * s;

    for (let i = 0; i < maxBeads; i++) {
      const tb = sphere(0.095 * s, {
        color: '#ef4444',
        edgeColor: '#991b1b',
        pos: [-0.34 * s, 0.15 * s + i * beadH, 0],
        parent: group,
      });
      tb.scale.set(1.15, 0.52, 1.15);
      tensBeads.push(tb);

      const ob = sphere(0.095 * s, {
        color: '#3b82f6',
        edgeColor: '#1e40af',
        pos: [0.34 * s, 0.15 * s + i * beadH, 0],
        parent: group,
      });
      ob.scale.set(1.15, 0.52, 1.15);
      onesBeads.push(ob);
    }

    group.tensBeads = tensBeads;
    group.onesBeads = onesBeads;
    group.tensCount = 0;
    group.onesCount = 0;

    group.setCounts = (t: number, o: number) => {
      const ct = Math.max(0, Math.min(maxBeads, Math.round(Number(t) || 0)));
      const co = Math.max(0, Math.min(maxBeads, Math.round(Number(o) || 0)));
      group.tensCount = ct;
      group.onesCount = co;
      for (let i = 0; i < maxBeads; i++) {
        tensBeads[i].visible = i < ct;
        onesBeads[i].visible = i < co;
      }
    };

    group.setCounts(initTens, initOnes);
    return mountNode(group, opts);
  };

  const angleArc: Popbook3DToolkit['angleArc'] = (
    vertex,
    startRadOrVec,
    endRadOrVec,
    opts
  ) => {
    const vtx = toVec3(vertex);
    const radius = Math.max(0.14, Number(opts?.radius ?? 0.38));
    const color = opts?.color ?? '#f59e0b';
    const plane = opts?.plane === 'xy' ? 'xy' : 'xz';

    const resolveAngleRad = (arg: unknown): number => {
      if (typeof arg === 'number') {
        return Math.abs(arg) > Math.PI * 2 + 0.01 ? deg(arg) : arg;
      }
      const pt = toVec3(arg);
      const dir =
        opts?.asDirection || pt.distanceTo(vtx) < 1e-5 ? pt : pt.clone().sub(vtx);
      if (plane === 'xz') {
        return Math.atan2(-dir.z, dir.x);
      }
      return Math.atan2(dir.y, dir.x);
    };

    const a1 = resolveAngleRad(startRadOrVec);
    const a2 = resolveAngleRad(endRadOrVec);

    // Compute shortest interior signed sweep in (-PI, PI]
    let sweep = a2 - a1;
    while (sweep <= -Math.PI) sweep += Math.PI * 2;
    while (sweep > Math.PI) sweep -= Math.PI * 2;

    const absDeg = Math.abs((sweep * 180) / Math.PI);
    const isRight = Boolean(opts?.isRightAngle) || Math.abs(absDeg - 90) < 1.5;

    const toPlaneOffset = (ang: number, r: number): THREE.Vector3 =>
      plane === 'xz'
        ? new THREE.Vector3(Math.cos(ang) * r, 0.088, -Math.sin(ang) * r)
        : new THREE.Vector3(Math.cos(ang) * r, Math.sin(ang) * r, 0.05);

    const group = new THREE.Group();
    group.position.copy(vtx);

    if (isRight) {
      const sqR = radius * 0.68;
      const u1 = toPlaneOffset(a1, sqR);
      const u2 = toPlaneOffset(a2, sqR);
      const corner =
        plane === 'xz'
          ? new THREE.Vector3(u1.x + u2.x, 0.088, u1.z + u2.z)
          : new THREE.Vector3(u1.x + u2.x, u1.y + u2.y, 0.05);

      const linePts = [u1, corner, u2];
      const lGeom = new THREE.BufferGeometry().setFromPoints(linePts);
      const lMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.96 });
      lMat.userData = { isEdgeLine: true, alwaysTransparent: true };
      group.add(new THREE.Line(lGeom, lMat));
    } else {
      const segs = 24;
      const curvePts: THREE.Vector3[] = [];
      for (let i = 0; i <= segs; i++) {
        const ang = a1 + (sweep * i) / segs;
        curvePts.push(toPlaneOffset(ang, radius));
      }

      // Glowing translucent sector fan
      const fanShape = new THREE.Shape();
      fanShape.moveTo(0, 0);
      for (let i = 0; i <= segs; i++) {
        const ang = a1 + (sweep * i) / segs;
        fanShape.lineTo(Math.cos(ang) * radius, Math.sin(ang) * radius);
      }
      fanShape.closePath();
      const fanGeom = new THREE.ShapeGeometry(fanShape);
      if (plane === 'xz') {
        fanGeom.rotateX(-Math.PI / 2);
        fanGeom.translate(0, 0.085, 0);
      } else {
        fanGeom.translate(0, 0, 0.048);
      }
      const fanMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.35,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      fanMat.userData = { alwaysTransparent: true };
      group.add(new THREE.Mesh(fanGeom, fanMat));

      const arcGeom = new THREE.BufferGeometry().setFromPoints(curvePts);
      const arcMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.98 });
      arcMat.userData = { isEdgeLine: true, alwaysTransparent: true };
      group.add(new THREE.Line(arcGeom, arcMat));
    }

    if (opts?.label) {
      const midAng = a1 + sweep * 0.5;
      const lblOffset = toPlaneOffset(midAng, radius + 0.28);
      lblOffset.y += 0.12;
      label(opts.label, [lblOffset.x, lblOffset.y, lblOffset.z], {
        bg: '#fffbeb',
        color: '#b45309',
        border: color,
        scale: 0.84,
        parent: group,
      });
    }

    return mountNode(group, { parent: opts?.parent });
  };

  const line: Popbook3DToolkit['line'] = (points, opts) => {
    const safeVecs =
      Array.isArray(points) && points.length >= 2
        ? points.map((p) => toVec3(p))
        : [new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 0, 0)];
    const geom = new THREE.BufferGeometry().setFromPoints(safeVecs);
    const opacity = clamp(opts?.opacity ?? 1, 0, 1);
    const color = opts?.color ?? '#0f172a';

    const mat = opts?.dashed
      ? new THREE.LineDashedMaterial({
          color,
          dashSize: 0.12,
          gapSize: 0.08,
          transparent: opacity < 0.999,
          opacity,
        })
      : new THREE.LineBasicMaterial({
          color,
          transparent: opacity < 0.999,
          opacity,
        });
    mat.userData = { isEdgeLine: true, alwaysTransparent: opacity < 0.999 };

    const lineObj = new THREE.Line(geom, mat) as unknown as THREE.Line & {
      setPoints: (nextPoints: Vec3Input[]) => void;
    };
    if (opts?.dashed) {
      lineObj.computeLineDistances();
    }
    lineObj.setPoints = (nextPoints: Vec3Input[]) => {
      if (!Array.isArray(nextPoints) || nextPoints.length < 2) return;
      const oldGeom = lineObj.geometry;
      lineObj.geometry = new THREE.BufferGeometry().setFromPoints(nextPoints.map((p) => toVec3(p)));
      oldGeom.dispose();
      if (opts?.dashed) {
        lineObj.computeLineDistances();
      }
    };
    return mountNode(lineObj, { parent: opts?.parent });
  };

  const dimension: Popbook3DToolkit['dimension'] = (p1, p2, text, opts) => {
    const off = opts?.offset ? toVec3(opts.offset) : new THREE.Vector3(0, 0.04, 0);
    const a = toVec3(p1).add(off);
    const b = toVec3(p2).add(off);
    const color = opts?.color ?? '#334155';

    const group = new THREE.Group() as DimensionGroup;
    line([a, b], { color, parent: group });

    const dir = b.clone().sub(a);
    const len = dir.length();
    if (len > 1e-4) {
      const perp = new THREE.Vector3(-dir.z / len, 0, dir.x / len);
      if (perp.lengthSq() < 1e-4) {
        perp.set(0, 1, 0);
      }
      perp.normalize().multiplyScalar(0.09);
      line([a.clone().sub(perp), a.clone().add(perp)], { color, parent: group });
      line([b.clone().sub(perp), b.clone().add(perp)], { color, parent: group });
    }

    const mid = a.clone().add(b).multiplyScalar(0.5);
    const lbl = label(text, [mid.x, mid.y + 0.16, mid.z], {
      bg: '#ffffff',
      color: '#0f172a',
      border: color,
      scale: 0.85,
      parent: group,
    });
    group.labelSprite = lbl;
    group.setText = (s: string) => lbl.setText(s);

    return mountNode(group, { parent: opts?.parent });
  };

  return {
    polygon3D,
    foldedPaper,
    reflect2D,
    triangleByAngles,
    rod,
    segment3D,
    cloth,
    box,
    cylinder,
    cone,
    sphere,
    ring,
    hinge,
    pawn,
    prop,
    card,
    abacus,
    angleArc,
    line,
    dimension,
    label,
    lerp,
    lerpVec,
    clamp,
    ease,
    window: windowFn,
    deg,
    setOpacity,
  };
}

export function compileAndMountLiveScene(
  root: THREE.Group,
  sceneCode: string
): { kit: Popbook3DToolkit; controller: LiveSceneController | null; error: string | null } {
  disposeSceneRoot(root);
  const safetyErr = validateSceneCodeSafety(sceneCode);
  const kit = createPopbook3DToolkit(root);
  if (safetyErr) {
    return { kit, controller: null, error: safetyErr };
  }

  try {
    // 1) Inject closure-scoped frame state (`stepIndex, stepProgress, totalProgress, elapsedSec, elapsed`)
    //    so even if an LLM omits parameters 3 & 4 in `update(stepIndex, stepProgress)` while referencing
    //    `elapsedSec` or `totalProgress` inside callbacks, it NEVER throws `ReferenceError`!
    // 2) Physically shadow browser globals (`window`, `document`, `fetch`, etc.) as `undefined` parameters,
    //    wrapping `sceneCode` in an inner block `{ ... }` so `const { window: win } = kit` never collides!
    const wrappedCode = `"use strict";
let stepIndex = 0, stepProgress = 0, totalProgress = 0, elapsedSec = 0, elapsed = 0;
kit.__syncFrame = (si, sp, tp, el) => {
  stepIndex = si; stepProgress = sp; totalProgress = tp; elapsedSec = el; elapsed = el;
  kit.stepIndex = si; kit.stepProgress = sp; kit.totalProgress = tp; kit.elapsedSec = el;
};
{
${sceneCode}
}`;

    const factory = new Function(
      'THREE',
      'root',
      'kit',
      'window',
      'document',
      'fetch',
      'XMLHttpRequest',
      'WebSocket',
      'localStorage',
      'sessionStorage',
      'globalThis',
      wrappedCode
    ) as (
      t: typeof THREE,
      r: THREE.Group,
      k: Popbook3DToolkit,
      win: undefined,
      doc: undefined,
      ft: undefined,
      xhr: undefined,
      ws: undefined,
      ls: undefined,
      ss: undefined,
      gt: undefined
    ) => LiveSceneController | void;

    const result = factory(
      THREE,
      root,
      kit,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined
    );

    const rawController =
      result && typeof result === 'object' ? (result as LiveSceneController) : null;

    let controller: LiveSceneController | null = null;
    if (rawController) {
      const rawUpdate =
        typeof rawController.update === 'function'
          ? rawController.update.bind(rawController)
          : undefined;
      controller = rawUpdate
        ? {
            ...rawController,
            update(si = 0, sp = 0, tp = 0, el = 0) {
              kit.__syncFrame?.(si, sp, tp, el);
              rawUpdate(si, sp, tp, el);
            },
          }
        : rawController;
    }

    return { kit, controller, error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { kit, controller: null, error: msg };
  }
}

interface LiveSceneRunnerProps {
  params: LiveGen3DParams;
  progress: number;
  onRuntimeError: (message: string, stack?: string) => void;
}

const LiveSceneRunner: React.FC<LiveSceneRunnerProps> = ({
  params,
  progress,
  onRuntimeError,
}) => {
  const rootRef = useRef<THREE.Group | null>(null);
  const controllerRef = useRef<LiveSceneController | null>(null);
  const kitRef = useRef<Popbook3DToolkit | null>(null);
  const hasReportedErrRef = useRef<boolean>(false);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    hasReportedErrRef.current = false;
    const { kit, controller, error } = compileAndMountLiveScene(root, params.sceneCode);
    kitRef.current = kit;
    controllerRef.current = controller;

    if (error) {
      hasReportedErrRef.current = true;
      onRuntimeError(error);
      return;
    }

    // Run initial frame immediately so t=0 pose & visibility are crisp on first paint.
    // Pass linear `rawStepT` (no extra cubic ease wrapper) because both useSolutionPlayer
    // and sceneCode already apply smooth easing — double/triple easing causes a 27x mid-step whip-snap!
    try {
      const N = Math.max(1, params.steps.length);
      const clampedP = kit.clamp(progress, 0, 1);
      const scaled = clampedP * N;
      const stepIndex = clampedP >= 1 ? N - 1 : Math.min(N - 1, Math.floor(scaled));
      const rawStepT = clampedP >= 1 ? 1 : kit.clamp(scaled - stepIndex, 0, 1);
      kit.__syncFrame?.(stepIndex, rawStepT, clampedP, 0);
      controller?.update?.(stepIndex, rawStepT, clampedP, 0);
    } catch (err) {
      hasReportedErrRef.current = true;
      const e = err instanceof Error ? err : new Error(String(err));
      onRuntimeError(e.message, e.stack);
    }

    return () => {
      controllerRef.current = null;
      disposeSceneRoot(root);
    };
  }, [params.sceneCode, params.steps.length]);

  useFrame(({ clock }) => {
    if (hasReportedErrRef.current) return;
    const kit = kitRef.current;
    const controller = controllerRef.current;
    if (!kit || !controller?.update) return;

    try {
      const N = Math.max(1, params.steps.length);
      const clampedP = kit.clamp(progress, 0, 1);
      const scaled = clampedP * N;
      const stepIndex = clampedP >= 1 ? N - 1 : Math.min(N - 1, Math.floor(scaled));
      const rawStepT = clampedP >= 1 ? 1 : kit.clamp(scaled - stepIndex, 0, 1);
      const elapsedSec = clock.getElapsedTime();
      kit.__syncFrame?.(stepIndex, rawStepT, clampedP, elapsedSec);
      controller.update(stepIndex, rawStepT, clampedP, elapsedSec);
    } catch (err) {
      hasReportedErrRef.current = true;
      const e = err instanceof Error ? err : new Error(String(err));
      onRuntimeError(e.message, e.stack);
    }
  });

  return <group ref={rootRef} />;
};

export interface LiveGen3DStageProps {
  params: LiveGen3DParams;
  progress: number;
  onProgressChange: (next: number) => void;
  cameraPreset: CameraPreset;
  onToggleCameraPreset?: () => void;
  show2DOverlay?: boolean;
  revealVerdict?: boolean;
  allowOrbitTouch: boolean;
  spotlight?: StageSpotlight | null;
  explainMode?: boolean;
  isPlaying?: boolean;
  onPlay?: () => void;
  onPause?: () => void;
  onPrevStep?: () => void;
  onNextStep?: () => void;
  onRegenerate?: () => void;
}

export const LiveGen3DStage: React.FC<LiveGen3DStageProps> = ({
  params,
  progress,
  onProgressChange,
  cameraPreset,
  onToggleCameraPreset,
  show2DOverlay = false,
  revealVerdict = false,
  allowOrbitTouch,
  spotlight,
  explainMode = false,
  isPlaying = false,
  onPlay,
  onPause,
  onPrevStep,
  onNextStep,
  onRegenerate,
}) => {
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [retrySeq, setRetrySeq] = useState<number>(0);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [zoomScale, setZoomScale] = useState<number>(1);
  const stageShellRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setRuntimeError(null);
    setZoomScale(1);
  }, [params.sceneCode]);

  // Keep ESC key & native browser fullscreen exit in sync with React `isFullscreen` state
  useEffect(() => {
    if (!isFullscreen) return;
    const prevOverflow = typeof document !== 'undefined' ? document.body.style.overflow : '';
    if (typeof document !== 'undefined') {
      document.body.style.overflow = 'hidden';
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreen(false);
      }
    };
    const onFsChange = () => {
      if (typeof document !== 'undefined' && !document.fullscreenElement) {
        // Only auto-exit if native fullscreen had been entered and user pressed ESC
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', onKeyDown);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('fullscreenchange', onFsChange);
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.body.style.overflow = prevOverflow;
        document.removeEventListener('fullscreenchange', onFsChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', onKeyDown);
      }
    };
  }, [isFullscreen]);

  const toggleFullscreen = () => {
    const next = !isFullscreen;
    setIsFullscreen(next);
    if (typeof document === 'undefined') return;
    try {
      if (next) {
        const el = stageShellRef.current;
        if (el && typeof el.requestFullscreen === 'function') {
          void el.requestFullscreen().catch(() => {
            // iOS Safari / embedded webviews fall back seamlessly to CSS fixed viewport fullscreen
          });
        }
      } else if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
        void document.exitFullscreen().catch(() => {});
      }
    } catch {
      // CSS fixed fullscreen remains active cleanly
    }
  };

  const N = Math.max(1, params.steps.length);
  const clampedProg = Math.max(0, Math.min(1, progress));
  const activeStepIdx = clampedProg >= 1 ? N - 1 : Math.min(N - 1, Math.floor(clampedProg * N));
  const currentStep = params.steps[activeStepIdx] ?? params.steps[0];
  const showFinal = Boolean(revealVerdict || explainMode || clampedProg >= 0.9);
  const effectiveAllowOrbit = allowOrbitTouch || isFullscreen;
  const touchActionStyle = effectiveAllowOrbit ? 'none' : 'pan-y';

  // Closer default framing (~33% larger subject filling ~82% of viewport width) + interactive zoomScale
  const zFactor = 1 / Math.max(0.72, Math.min(1.55, zoomScale));
  const topPos: [number, number, number] = [0, Number((5.35 * zFactor).toFixed(3)), Number((0.22 * zFactor).toFixed(3))];
  const isoPos: [number, number, number] = [
    Number((0.32 * zFactor).toFixed(3)),
    Number((3.45 * zFactor).toFixed(3)),
    Number((3.82 * zFactor).toFixed(3)),
  ];
  const sidePos: [number, number, number] = [0, Number((1.55 * zFactor).toFixed(3)), Number((4.65 * zFactor).toFixed(3))];
  const initialCamPos = useMemo(
    () => (cameraPreset === 'top_ortho' ? topPos : cameraPreset === 'side_low' ? sidePos : isoPos),
    []
  );

  const handleRuntimeError = (message: string, stack?: string) => {
    setRuntimeError(message);
    reportClientError({
      level: 'ERROR',
      code: 'live_gen_3d_runtime_error',
      route_or_engine: 'LIVE_GEN_3D',
      message,
      stem_preview: params.stemText,
      detail: [stack, params.sceneCode.slice(0, 600)].filter(Boolean).join('\n---\n'),
    });
  };

  return (
    <div
      ref={stageShellRef}
      style={
        isFullscreen
          ? {
              position: 'fixed',
              inset: 0,
              width: '100vw',
              height: '100dvh',
              zIndex: 9999,
              background: '#f6f1e7',
              display: 'flex',
              flexDirection: 'column',
              userSelect: 'none',
            }
          : { position: 'relative', width: '100%', userSelect: 'none' }
      }
    >
      {/* Top Studio HUD Pills */}
      <div
        style={{
          position: 'absolute',
          top: isFullscreen ? 12 : 8,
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
            background: 'rgba(15, 23, 42, 0.86)',
            color: '#ffffff',
            fontSize: isFullscreen ? 12 : 11,
            fontWeight: 800,
            padding: isFullscreen ? '5px 11px' : '3px 9px',
            borderRadius: 999,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            maxWidth: isFullscreen ? '54%' : '56%',
          }}
        >
          ✨ 实时3D · 第{activeStepIdx + 1}/{N}步 {currentStep?.title ? `· ${currentStep.title}` : ''}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, pointerEvents: 'auto', maxWidth: '46%' }}>
          {!isFullscreen && (
            <span
              style={{
                background: showFinal ? 'rgba(240, 253, 244, 0.96)' : 'rgba(238, 242, 255, 0.96)',
                border: showFinal ? '1.5px solid #10b981' : '1.5px solid #818cf8',
                color: showFinal ? '#047857' : '#3730a3',
                fontSize: 11,
                fontWeight: 800,
                padding: '3px 9px',
                borderRadius: 999,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                pointerEvents: 'none',
              }}
            >
              {showFinal ? params.summaryText || params.title : params.title}
            </span>
          )}
          {isFullscreen && onToggleCameraPreset && (
            <button
              type="button"
              onClick={onToggleCameraPreset}
              style={{
                border: '1.5px solid rgba(148, 163, 184, 0.6)',
                borderRadius: 999,
                background: 'rgba(255, 255, 255, 0.94)',
                color: '#1e293b',
                padding: '5px 11px',
                fontSize: 12,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                whiteSpace: 'nowrap',
                boxShadow: '0 2px 8px rgba(15, 23, 42, 0.14)',
              }}
            >
              {cameraPreset === 'top_ortho' ? '🧊 切立体' : '👁 切俯视'}
            </button>
          )}
          {isFullscreen && (
            <button
              type="button"
              onClick={toggleFullscreen}
              style={{
                border: 'none',
                borderRadius: 999,
                background: 'rgba(15, 23, 42, 0.88)',
                color: '#ffffff',
                padding: '5px 12px',
                fontSize: 12,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                whiteSpace: 'nowrap',
                boxShadow: '0 2px 10px rgba(15, 23, 42, 0.22)',
              }}
            >
              ✕ 退出全屏
            </button>
          )}
        </div>
      </div>

      {/* Bright Pop-up Book 3D Stage (296px inline / 100dvh fullscreen) */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: isFullscreen ? '100%' : 296,
          flex: isFullscreen ? 1 : undefined,
          touchAction: touchActionStyle,
        }}
      >
        {runtimeError ? (
          <div
            role="alert"
            style={{
              height: '100%',
              margin: '0 10px',
              borderRadius: 14,
              background: '#fffbeb',
              border: '1.5px solid #fcd34d',
              padding: '16px 14px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              gap: 9,
              boxSizing: 'border-box',
            }}
          >
            <div style={{ fontSize: 13.5, fontWeight: 800, color: '#92400e' }}>
              ⚠️ 实时 3D 构件遇到了一个小插曲
            </div>
            <div style={{ fontSize: 11.5, color: '#78350f', lineHeight: 1.45, maxWidth: 300 }}>
              下方的分步讲解和老师语音依然正常可用，点击下方按钮即可重新绘制专属 3D 场景。
            </div>
            <button
              type="button"
              onClick={() => {
                setRuntimeError(null);
                if (onRegenerate) {
                  onRegenerate();
                } else {
                  setRetrySeq((s) => s + 1);
                }
              }}
              style={{
                border: 'none',
                borderRadius: 999,
                background: 'linear-gradient(135deg, #4f46e5, #2563eb)',
                color: '#ffffff',
                padding: '7px 15px',
                fontSize: 12,
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
                boxShadow: '0 3px 10px rgba(79, 70, 229, 0.25)',
              }}
            >
              🔄 重新生成 3D 场景
            </button>
          </div>
        ) : (
          <>
            <Canvas
              key={`live_canvas_${retrySeq}`}
              shadows
              style={{ touchAction: touchActionStyle }}
              camera={{ position: initialCamPos, fov: 37, near: 0.1, far: 60 }}
              dpr={[1, 2]}
            >
              <color attach="background" args={['#f6f1e7']} />
              <hemisphereLight args={['#fffdf8', '#d7c8b2', 0.92]} />
              <directionalLight
                position={[5.5, 9.5, 6.5]}
                intensity={1.08}
                color="#fff9ef"
                castShadow
                shadow-mapSize-width={1024}
                shadow-mapSize-height={1024}
              />
              <directionalLight position={[-4.5, 5.0, -3.5]} intensity={0.42} color="#f5f7ff" />

              <CameraRig
                preset={cameraPreset}
                topPos={topPos}
                isoPos={isoPos}
                sidePos={sidePos}
                lookAt={[0, 0.22, 0]}
                minDistance={1.8}
                maxDistance={15}
                allowOrbitTouch={effectiveAllowOrbit}
              />

              {/* Picture-Book Light Oak Studio Desk Mat + Delicate Grid */}
              <mesh position={[0, -0.008, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
                <planeGeometry args={[14, 10]} />
                <meshStandardMaterial color="#ebe3d5" roughness={0.88} side={THREE.DoubleSide} />
              </mesh>
              <gridHelper args={[6.4, 8, '#dcd2c0', '#e5dccb']} position={[0, -0.003, 0]} />

              <LiveSceneRunner
                params={params}
                progress={clampedProg}
                onRuntimeError={handleRuntimeError}
              />
            </Canvas>

            {/* Bottom-Right Quick Zoom (+/-) & Fullscreen Toggle Pill */}
            <div
              style={{
                position: 'absolute',
                right: 10,
                bottom: isFullscreen ? 116 : 10,
                zIndex: 22,
                display: 'flex',
                alignItems: 'center',
                gap: 5,
              }}
            >
              <button
                type="button"
                aria-label="放大3D画面"
                title="放大画面"
                onClick={() => setZoomScale((z) => Math.min(1.5, Number((z + 0.14).toFixed(2))))}
                style={{
                  border: '1px solid rgba(148, 163, 184, 0.55)',
                  borderRadius: 999,
                  background: 'rgba(255, 255, 255, 0.92)',
                  color: '#0f172a',
                  width: 30,
                  height: 30,
                  fontSize: 15,
                  fontWeight: 900,
                  lineHeight: 1,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: '0 2px 8px rgba(15, 23, 42, 0.14)',
                }}
              >
                +
              </button>
              <button
                type="button"
                aria-label="缩小3D画面"
                title="缩小画面"
                onClick={() => setZoomScale((z) => Math.max(0.75, Number((z - 0.14).toFixed(2))))}
                style={{
                  border: '1px solid rgba(148, 163, 184, 0.55)',
                  borderRadius: 999,
                  background: 'rgba(255, 255, 255, 0.92)',
                  color: '#0f172a',
                  width: 30,
                  height: 30,
                  fontSize: 15,
                  fontWeight: 900,
                  lineHeight: 1,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: '0 2px 8px rgba(15, 23, 42, 0.14)',
                }}
              >
                −
              </button>
              {!isFullscreen && (
                <button
                  type="button"
                  aria-label="全屏查看3D动画"
                  title="全屏看3D（支持双指缩放与单指旋转）"
                  onClick={toggleFullscreen}
                  style={{
                    border: 'none',
                    borderRadius: 999,
                    background: 'rgba(15, 23, 42, 0.84)',
                    color: '#ffffff',
                    height: 30,
                    padding: '0 11px',
                    fontSize: 11.5,
                    fontWeight: 800,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    boxShadow: '0 2px 10px rgba(15, 23, 42, 0.22)',
                  }}
                >
                  ⛶ 全屏
                </button>
              )}
            </div>

            {/* Fullscreen Floating Subtitle + Step Playback Bar (for phone/iPad full-lesson viewing) */}
            {isFullscreen && (
              <div
                style={{
                  position: 'absolute',
                  left: 12,
                  right: 12,
                  bottom: 14,
                  zIndex: 24,
                  background: 'rgba(255, 255, 255, 0.93)',
                  backdropFilter: 'blur(8px)',
                  border: '1.5px solid rgba(148, 163, 184, 0.45)',
                  borderRadius: 14,
                  padding: '9px 12px',
                  boxShadow: '0 6px 20px rgba(15, 23, 42, 0.16)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 7,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 800, color: '#0f172a', lineHeight: 1.4, flex: 1 }}>
                    {currentStep?.formula && (
                      <span
                        style={{
                          display: 'inline-block',
                          background: '#fef3c7',
                          color: '#92400e',
                          border: '1px solid #f59e0b',
                          borderRadius: 6,
                          padding: '1px 6px',
                          marginRight: 6,
                          fontSize: 11.5,
                        }}
                      >
                        {currentStep.formula}
                      </span>
                    )}
                    {currentStep?.narration || params.summaryText}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontSize: 11, color: '#64748b', fontWeight: 700 }}>
                    👆 可单指旋转 · 双指缩放
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {onPrevStep && (
                      <button
                        type="button"
                        onClick={onPrevStep}
                        style={{
                          border: '1px solid #cbd5e1',
                          borderRadius: 8,
                          background: '#ffffff',
                          color: '#1e293b',
                          padding: '4px 10px',
                          fontSize: 12,
                          fontWeight: 800,
                          cursor: 'pointer',
                          fontFamily: 'inherit',
                        }}
                      >
                        ⏮ 上一步
                      </button>
                    )}
                    {(onPlay || onPause) && (
                      <button
                        type="button"
                        onClick={isPlaying ? onPause : onPlay}
                        style={{
                          border: 'none',
                          borderRadius: 8,
                          background: '#2563eb',
                          color: '#ffffff',
                          padding: '4px 12px',
                          fontSize: 12,
                          fontWeight: 800,
                          cursor: 'pointer',
                          fontFamily: 'inherit',
                        }}
                      >
                        {isPlaying ? '⏸ 暂停' : '▶ 播放'}
                      </button>
                    )}
                    {onNextStep && (
                      <button
                        type="button"
                        onClick={onNextStep}
                        style={{
                          border: '1px solid #cbd5e1',
                          borderRadius: 8,
                          background: '#ffffff',
                          color: '#1e293b',
                          padding: '4px 10px',
                          fontSize: 12,
                          fontWeight: 800,
                          cursor: 'pointer',
                          fontFamily: 'inherit',
                        }}
                      >
                        下一步 ⏭
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Optional 2D Equation Verification Card */}
      {!isFullscreen && show2DOverlay && params.equationLines.length > 0 && (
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
            <span style={{ color: '#64748b', fontSize: 10 }}>实时算式核对</span>
            <span style={{ fontSize: 12, color: '#4f46e5', marginTop: 2 }}>
              第 {activeStepIdx + 1} / {N} 步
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
            {params.equationLines.map((eq, idx) => {
              const flashed =
                Boolean(spotlight?.equationLines?.includes(idx)) || idx === activeStepIdx;
              return (
                <div
                  key={idx}
                  style={{
                    fontSize: 11,
                    fontWeight: flashed ? 800 : 700,
                    padding: '2px 7px',
                    borderRadius: 5,
                    background: flashed ? '#eef2ff' : '#ffffff',
                    border: flashed ? '1.5px solid #6366f1' : '1px solid #e2e8f0',
                    color: flashed ? '#312e81' : '#334155',
                  }}
                >
                  {eq}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Explore Mode Scrub Slider & Step Quick-Jump Buttons */}
      {!isFullscreen && !explainMode && (
        <div
          style={{
            padding: '8px 12px 10px',
            background: '#ffffff',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            alignItems: 'center',
            gap: 7,
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: 11, fontWeight: 800, color: '#334155', whiteSpace: 'nowrap' }}>
            3D 推演进度：
          </span>
          <input
            type="range"
            min={0}
            max={1}
            step={0.005}
            value={clampedProg}
            onChange={(e) => onProgressChange(parseFloat(e.target.value))}
            style={{ flex: 1, minWidth: 100, height: 18, margin: 0 }}
          />
          {params.steps.map((st, idx) => {
            const targetP = idx === N - 1 ? 1 : Math.min(0.999, (idx + 0.85) / N);
            return (
              <button
                key={`${st.title}_${idx}`}
                type="button"
                onClick={() => onProgressChange(targetP)}
                style={{
                  border: '1px solid #cbd5e1',
                  borderRadius: 6,
                  padding: '2.5px 7px',
                  fontSize: 10.5,
                  fontWeight: 700,
                  background: activeStepIdx === idx ? '#4f46e5' : '#f8fafc',
                  color: activeStepIdx === idx ? '#ffffff' : '#475569',
                  cursor: 'pointer',
                }}
              >
                第{idx + 1}步
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
