/**
 * Tier-2 自由 3D / 2D 几何逃生舱纯函数确定性渲染模块
 *
 * 包含两套零外部依赖原生数学渲染管线（供工作台 Tab 2 及复杂空间/割补几何场景直接调用）：
 * 1. cube_net_fold_3d      : 错位 1-4-1 正方体展开图层级刚体铰链三维连续折叠 + 背面剔除 + 相对面配对轴线
 * 2. shaded_area_cut_paste : 组合圆弧阴影“出入相补 / 弓形绕中心刚体旋转 90° 拼成等腰直角三角形”连续动画
 */

import {
  type BBoxItem,
  type ZoneRect,
  clamp,
  clamp01,
  easeInOutCubic,
  easeOutCubic,
  lerp,
  prog,
  roundRectPath,
} from './primitivesB';

export type Tier2DemoId = 'cube_net_fold_3d' | 'shaded_area_cut_paste';

export type Vec3 = [number, number, number];

export interface Tier2CameraState {
  yaw: number;
  pitch: number;
}

export interface PolyhedronNetFace3D {
  id: number;
  verts: [Vec3, Vec3, Vec3, Vec3];
  pairGroup: 'red' | 'blue' | 'green';
  baseOuterHex: string;
  pairOuterHex: string;
  label: string;
}

export interface Tier2RenderOptions {
  ctx: CanvasRenderingContext2D;
  viewport: ZoneRect;
  progress01: number; // 0.0 .. 1.0 连续进度（任意拖拽确定性重绘）
  timeMs?: number;    // 可选确定性时间毫秒数（用于呼吸脉冲，默认 0）
  camera?: Tier2CameraState;
  highlightPairs?: boolean;
  showHud?: boolean;
  squareSideUnits?: number; // 割补演示边长数值（默认 8）
}

export interface Tier2RenderTelemetry {
  mode: Tier2DemoId;
  hingeAngleDeg: number;
  culledFaceCount: number;
  visibleFaceCount: number;
  cutRotationDeg: number;
  bboxes: BBoxItem[];
}

export interface Tier2DemoDescriptor {
  id: Tier2DemoId;
  title: string;
  subtitle: string;
  defaultCamera: Tier2CameraState;
  render: (opts: Tier2RenderOptions) => Tier2RenderTelemetry;
}

const FONT_STACK = '-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';

// ============================================================================
// 原生三维向量与颜色光照工具
// ============================================================================

function vSub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function vDot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function vCross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function vNorm(a: Vec3): Vec3 {
  const len = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / len, a[1] / len, a[2] / len];
}

function shadeHexColor(hex: string, factor: number): string {
  const r = clamp(Math.round(parseInt(hex.slice(1, 3), 16) * factor), 0, 255);
  const g = clamp(Math.round(parseInt(hex.slice(3, 5), 16) * factor), 0, 255);
  const b = clamp(Math.round(parseInt(hex.slice(5, 7), 16) * factor), 0, 255);
  return `rgb(${r},${g},${b})`;
}

// ============================================================================
// ① 错位 1-4-1 正方体展开图三维层级刚体铰链连续折叠渲染器
// ============================================================================

/**
 * 计算错位 1-4-1 正方体展开图在任意折叠进度 fold01 (0..1, 对应铰链角 0..90°) 下的 6 个面精确世界顶点。
 * 面⑤（顶面）与面⑥（前立面）挂载在面④（右立面）局部子坐标系 T4 下联动旋转，合拢严丝合缝零裂缝。
 */
export function buildCubeNetFaces3D(fold01: number): PolyhedronNetFace3D[] {
  const p = clamp01(fold01);
  const theta = p * (Math.PI / 2);
  const c = Math.cos(theta);
  const s = Math.sin(theta);

  // 面 ④ 子树刚体变换 T4：绕铰链轴 (x=1, y=0) 向 +Y 折起 theta 角
  const T4 = (lx: number, ly: number, lz: number): Vec3 => [
    1 + lx * c - ly * s,
    lx * s + ly * c,
    lz,
  ];

  // 顶点均按从正方体外部观察时的逆时针顺序排列，保证 vCross(v1-v0, v3-v0) 指向外表面法线
  // ② 中心基准底面 (x∈[-1,1], z∈[-1,1], y=0, 外法线朝 -Y)
  const f2: [Vec3, Vec3, Vec3, Vec3] = [
    [-1, 0, -1],
    [1, 0, -1],
    [1, 0, 1],
    [-1, 0, 1],
  ];

  // ① 上翼 -> 后立面 (铰链 z=-1, 合拢后外法线朝 -Z, 与面⑥正相对)
  const f1: [Vec3, Vec3, Vec3, Vec3] = [
    [1, 0, -1],
    [-1, 0, -1],
    [-1, 2 * s, -1 - 2 * c],
    [1, 2 * s, -1 - 2 * c],
  ];

  // ③ 左翼 -> 左立面 (铰链 x=-1, 合拢后外法线朝 -X, 与面④正相对)
  const f3: [Vec3, Vec3, Vec3, Vec3] = [
    [-1, 0, -1],
    [-1, 0, 1],
    [-1 - 2 * c, 2 * s, 1],
    [-1 - 2 * c, 2 * s, -1],
  ];

  // ④ 右邻面 -> 右立面 (铰链 x=+1, 合拢后外法线朝 +X)
  const f4: [Vec3, Vec3, Vec3, Vec3] = [
    T4(0, 0, 1),
    T4(0, 0, -1),
    T4(2, 0, -1),
    T4(2, 0, 1),
  ];

  // ⑤ 远右面 -> 顶面 (挂载在面④外缘 lx=2，再折起 theta，合拢后 y=2, 与面②正相对)
  const f5: [Vec3, Vec3, Vec3, Vec3] = [
    T4(2, 0, 1),
    T4(2, 0, -1),
    T4(2 + 2 * c, 2 * s, -1),
    T4(2 + 2 * c, 2 * s, 1),
  ];

  // ⑥ 下翼 -> 前立面 (挂载在面④前缘 lz=+1，再折起 theta，合拢后 z=+1, 与面①正相对)
  const f6: [Vec3, Vec3, Vec3, Vec3] = [
    T4(0, 0, 1),
    T4(2, 0, 1),
    T4(2, 2 * s, 1 + 2 * c),
    T4(0, 2 * s, 1 + 2 * c),
  ];

  return [
    { id: 1, verts: f1, pairGroup: 'red', baseOuterHex: '#3B82F6', pairOuterHex: '#EF4444', label: '1' },
    { id: 2, verts: f2, pairGroup: 'blue', baseOuterHex: '#0EA5E9', pairOuterHex: '#2563EB', label: '2' },
    { id: 3, verts: f3, pairGroup: 'green', baseOuterHex: '#10B981', pairOuterHex: '#059669', label: '3' },
    { id: 4, verts: f4, pairGroup: 'green', baseOuterHex: '#14B8A6', pairOuterHex: '#059669', label: '4' },
    { id: 5, verts: f5, pairGroup: 'blue', baseOuterHex: '#6366F1', pairOuterHex: '#2563EB', label: '5' },
    { id: 6, verts: f6, pairGroup: 'red', baseOuterHex: '#F59E0B', pairOuterHex: '#EF4444', label: '6' },
  ];
}

export function renderCubeNetFold3D(opts: Tier2RenderOptions): Tier2RenderTelemetry {
  const { ctx, viewport } = opts;
  const p = clamp01(opts.progress01);
  const yaw = opts.camera?.yaw ?? -0.62;
  const pitch = clamp(opts.camera?.pitch ?? 0.58, -1.3, 1.35);
  const highlightPairs = !!opts.highlightPairs;
  const showHud = opts.showHud !== false;
  const deterministicMs = opts.timeMs ?? 0;

  const vx = viewport.x;
  const vy = viewport.y;
  const vw = Math.max(180, viewport.w);
  const vh = Math.max(160, viewport.h);

  const faces = buildCubeNetFaces3D(p);
  const target: Vec3 = [lerp(0.85, 0, p), lerp(0.15, 1.0, p), 0];
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const camDist = lerp(11.8, 8.6, p);
  const fov = Math.min(vw, vh) * 0.9;

  const worldToCam = (pt: Vec3): Vec3 => {
    const x = pt[0] - target[0];
    const y = pt[1] - target[1];
    const z = pt[2] - target[2];
    const x1 = x * cy + z * sy;
    const z1 = -x * sy + z * cy;
    const y2 = y * cp - z1 * sp;
    const z2 = y * sp + z1 * cp;
    return [x1, y2, z2 + camDist];
  };

  const projectCam = (camPt: Vec3): [number, number, number] => {
    const depth = Math.max(1.2, camPt[2]);
    const scale = fov / depth;
    return [vx + vw / 2 + camPt[0] * scale, vy + vh / 2 - camPt[1] * scale, depth];
  };

  const lightDir = vNorm([0.45, 0.75, -0.5]);
  const pulseWave = 0.5 + 0.5 * Math.sin(deterministicMs * 0.006);
  const strictClosed = p >= 0.985;
  let culledCount = 0;

  interface FaceRenderItem {
    face: PolyhedronNetFace3D;
    cVerts: Vec3[];
    pts2d: [number, number, number][];
    depth: number;
    isFrontOuter: boolean;
    shade: number;
  }

  const renderItems: FaceRenderItem[] = [];
  const faceCentersCam = new Map<number, Vec3>();

  for (let i = 0; i < faces.length; i++) {
    const f = faces[i];
    const cVerts = f.verts.map(worldToCam);
    const centerCam: Vec3 = [
      (cVerts[0][0] + cVerts[1][0] + cVerts[2][0] + cVerts[3][0]) / 4,
      (cVerts[0][1] + cVerts[1][1] + cVerts[2][1] + cVerts[3][1]) / 4,
      (cVerts[0][2] + cVerts[1][2] + cVerts[2][2] + cVerts[3][2]) / 4,
    ];
    faceCentersCam.set(f.id, centerCam);

    const e1 = vSub(cVerts[1], cVerts[0]);
    const e2 = vSub(cVerts[3], cVerts[0]);
    const nCam = vNorm(vCross(e1, e2));
    const facingDot = -vDot(nCam, centerCam);
    const isFrontOuter = facingDot > 0;

    if (strictClosed && !isFrontOuter) {
      culledCount++;
      continue;
    }

    const lightDot = Math.abs(vDot(nCam, lightDir));
    const shade = 0.74 + 0.3 * lightDot;
    const pts2d = cVerts.map(projectCam);

    renderItems.push({
      face: f,
      cVerts,
      pts2d,
      depth: centerCam[2],
      isFrontOuter,
      shade,
    });
  }

  renderItems.sort((a, b) => b.depth - a.depth);

  let minProjX = vx + vw;
  let maxProjX = vx;
  let minProjY = vy + vh;
  let maxProjY = vy;

  for (let r = 0; r < renderItems.length; r++) {
    const item = renderItems[r];
    const fc = item.face;
    const pts = item.pts2d;

    for (let k = 0; k < pts.length; k++) {
      minProjX = Math.min(minProjX, pts[k][0]);
      maxProjX = Math.max(maxProjX, pts[k][0]);
      minProjY = Math.min(minProjY, pts[k][1]);
      maxProjY = Math.max(maxProjY, pts[k][1]);
    }

    const hex = highlightPairs ? fc.pairOuterHex : fc.baseOuterHex;
    let bright = item.shade;
    if (highlightPairs && fc.pairGroup === 'red') {
      bright += 0.14 * pulseWave;
    }

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    ctx.lineTo(pts[1][0], pts[1][1]);
    ctx.lineTo(pts[2][0], pts[2][1]);
    ctx.lineTo(pts[3][0], pts[3][1]);
    ctx.closePath();

    if (item.isFrontOuter) {
      ctx.fillStyle = shadeHexColor(hex, bright);
    } else {
      ctx.fillStyle = highlightPairs
        ? shadeHexColor(hex, 0.58)
        : shadeHexColor('#CBD5E1', 0.85 + 0.15 * item.shade);
    }
    ctx.fill();

    ctx.lineWidth = highlightPairs && fc.pairGroup === 'red' ? 2.8 : 2.0;
    ctx.strokeStyle = '#0F172A';
    ctx.lineJoin = 'round';
    ctx.stroke();

    const mid2d = projectCam([
      (item.cVerts[0][0] + item.cVerts[2][0]) / 2,
      (item.cVerts[0][1] + item.cVerts[2][1]) / 2,
      (item.cVerts[0][2] + item.cVerts[2][2]) / 2,
    ]);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.arc(mid2d[0], mid2d[1], 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = hex;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#0F172A';
    ctx.font = `800 14px ${FONT_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(fc.label, mid2d[0], mid2d[1] + 0.5);
    ctx.restore();
  }

  // 三维空间相对面中心配对虚线轴 (1<->6, 2<->5, 3<->4)
  if (highlightPairs) {
    const pairs: { a: number; b: number; col: string }[] = [
      { a: 1, b: 6, col: '#EF4444' },
      { a: 2, b: 5, col: '#2563EB' },
      { a: 3, b: 4, col: '#059669' },
    ];
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 2.2;
    for (let k = 0; k < pairs.length; k++) {
      const ca = faceCentersCam.get(pairs[k].a);
      const cb = faceCentersCam.get(pairs[k].b);
      if (!ca || !cb) continue;
      const pa = projectCam(ca);
      const pb = projectCam(cb);
      ctx.strokeStyle = pairs[k].col;
      ctx.beginPath();
      ctx.moveTo(pa[0], pa[1]);
      ctx.lineTo(pb[0], pb[1]);
      ctx.stroke();
    }
    ctx.restore();
  }

  const bboxes: BBoxItem[] = [];
  const hingeDeg = Math.round(p * 90);

  if (showHud) {
    const hudX = vx + 10;
    const hudY = vy + 10;
    const hudW = 216;
    const hudH = 26;
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    roundRectPath(ctx, hudX, hudY, hudW, hudH, 7);
    ctx.fill();
    ctx.strokeStyle = '#DDD5C3';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#1E293B';
    ctx.font = '600 12px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      strictClosed
        ? `背面剔除: 开启 (剔除 ${culledCount} 面)`
        : `铰链角: ${hingeDeg}° · 双面光照`,
      hudX + 8,
      hudY + 13.5,
    );
    ctx.restore();
    bboxes.push({ id: 'cube3d-hud', role: 'label', x: hudX, y: hudY, w: hudW, h: hudH });
  }

  const clampedMinX = Math.round(clamp(minProjX, vx + 8, vx + vw - 24));
  const clampedMaxX = Math.round(clamp(maxProjX, clampedMinX + 16, vx + vw - 8));
  const clampedMinY = Math.round(clamp(minProjY, vy + (showHud ? 42 : 8), vy + vh - 24));
  const clampedMaxY = Math.round(clamp(maxProjY, clampedMinY + 16, vy + vh - 8));
  bboxes.push({
    id: 'cube3d-mesh',
    role: 'graphic',
    x: clampedMinX,
    y: clampedMinY,
    w: clampedMaxX - clampedMinX,
    h: clampedMaxY - clampedMinY,
  });

  return {
    mode: 'cube_net_fold_3d',
    hingeAngleDeg: hingeDeg,
    culledFaceCount: culledCount,
    visibleFaceCount: renderItems.length,
    cutRotationDeg: 0,
    bboxes,
  };
}

// ============================================================================
// ② 组合圆弧阴影“出入相补 / 弓形绕中心刚体旋转 90° 拼成直角三角形”连续动画
// ============================================================================

/**
 * 几何原理（零误差全等刚体旋转）：
 * 设正方形 OACB 边长为 S（底边 OA=S，左边 OB=S，对角线交点即中心 P=(S/2, S/2)）。
 * 以底边 OA 为直径作半圆 M1（半径 r=S/2），以左边 OB 为直径作半圆 M2（半径 r=S/2），两半圆均经过中心 P。
 * 初始阴影为底半圆 M1 除去与左半圆 M2 重叠叶形后的新月区域：
 *   Shaded = (△OAP \ 弓形_M2(PO)) ∪ 弓形_M1(PA)
 * 连接辅助线 OP、PA 切下右侧凸弓形_M1(PA)，围绕中心点 P 顺时针刚体旋转 90°：
 *   圆心 M1 -> M2，端点 A -> O，凸弓形_M1(PA) 像素级严丝合缝填入凹缺口 弓形_M2(PO)！
 * 复杂曲边阴影瞬间等价转化为等腰直角三角形 △OAP（底 = S，高 = S/2，面积 = S × (S/2) ÷ 2 = S²/4）。
 */
export function renderShadedCutPaste2D(opts: Tier2RenderOptions): Tier2RenderTelemetry {
  const { ctx, viewport } = opts;
  const p = clamp01(opts.progress01);
  const showHud = opts.showHud !== false;
  const highlightTriangle = !!opts.highlightPairs;
  const sideUnits = opts.squareSideUnits ?? 8;
  const halfUnits = sideUnits / 2;
  const triArea = (sideUnits * halfUnits) / 2;

  const vx = viewport.x;
  const vy = viewport.y;
  const vw = Math.max(200, viewport.w);
  const vh = Math.max(180, viewport.h);

  const cutAuxP = easeOutCubic(prog(p, 0.02, 0.24));
  const rotP = easeInOutCubic(prog(p, 0.24, 0.82));
  const mergeGlowP = easeOutCubic(prog(p, 0.82, 1.0));
  const rotRad = rotP * (Math.PI / 2);
  const rotDeg = Math.round(rotP * 90);

  const bboxes: BBoxItem[] = [];

  if (showHud) {
    const hudX = vx + 10;
    const hudY = vy + 10;
    const hudW = Math.min(vw - 20, 258);
    const hudH = 26;
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    roundRectPath(ctx, hudX, hudY, hudW, hudH, 7);
    ctx.fill();
    ctx.strokeStyle = '#DDD5C3';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#1E293B';
    ctx.font = `600 12px ${FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const hudTxt =
      p < 0.24
        ? '① 连对角中心 P，切分右侧弓形'
        : p < 0.84
          ? `② 弓形绕 P 顺时针旋转: ${rotDeg}° / 90°`
          : `③ 拼成直角三角形: ${sideUnits}×${halfUnits}÷2=${triArea}`;
    ctx.fillText(hudTxt, hudX + 8, hudY + 13.5);
    ctx.restore();
    bboxes.push({ id: 'cutpaste-hud', role: 'label', x: hudX, y: hudY, w: hudW, h: hudH });
  }

  const topReserve = showHud ? 44 : 14;
  const botReserve = 50;
  // 旋转至 45° 时弓形端点 A 向下扫掠包络线极值为 y0 + (sqrt(2)-1)*r ≈ y0 + 0.2071*S，预留充足净空让底边标签完全避开扫掠圆弧
  const maxSByH = (vh - topReserve - botReserve) / 1.24;
  const maxSByW = vw - 64;
  const S = Math.max(76, Math.min(176, Math.floor(Math.min(maxSByH, maxSByW))));
  const r = S / 2;

  const x0 = Math.round(vx + (vw - S) / 2);
  const yTop = Math.round(vy + topReserve + 4);
  const y0 = yTop + S; // 底边 OA 所在屏幕 Y
  const px = x0 + r;   // 正方形中心 P.x
  const py = y0 - r;   // 正方形中心 P.y

  ctx.save();
  // 1. 外围正方形 OACB 参考线框与两半圆轮廓
  ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
  ctx.fillRect(x0, yTop, S, S);
  ctx.strokeStyle = '#64748B';
  ctx.lineWidth = 1.6;
  ctx.strokeRect(x0, yTop, S, S);

  // 左半圆 M2 (圆心 x0, y0-r) 淡灰参考线
  ctx.strokeStyle = '#94A3B8';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.arc(x0, y0 - r, r, -Math.PI / 2, Math.PI / 2, false);
  ctx.stroke();

  // 底半圆 M1 (圆心 x0+r, y0) 淡灰参考线
  ctx.beginPath();
  ctx.arc(x0 + r, y0, r, -Math.PI, 0, false);
  ctx.stroke();

  // 2. 绘制固定阴影底座：△OAP 挖去凹缺口 弓形_M2(PO)
  const isFinalTriangle = mergeGlowP > 0.6 || highlightTriangle;
  ctx.fillStyle = isFinalTriangle ? 'rgba(16, 185, 129, 0.42)' : 'rgba(37, 99, 235, 0.34)';
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x0 + S, y0);
  ctx.lineTo(px, py);
  ctx.arc(x0, y0 - r, r, 0, Math.PI / 2, false);
  ctx.closePath();
  ctx.fill();

  // 3. 绘制绕中心点 P(px, py) 刚体顺时针旋转 rotRad 的活动凸弓形_M1(PA)
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(rotRad);
  ctx.beginPath();
  // 在以 P 为原点的局部坐标系中：P=(0,0), A=(+r,+r), M1=(0,+r)
  ctx.arc(0, r, r, -Math.PI / 2, 0, false);
  ctx.lineTo(0, 0);
  ctx.closePath();
  ctx.fillStyle = isFinalTriangle
    ? 'rgba(16, 185, 129, 0.46)'
    : rotP > 0.02
      ? 'rgba(245, 158, 11, 0.58)'
      : 'rgba(37, 99, 235, 0.34)';
  ctx.fill();
  if (cutAuxP > 0.15 && mergeGlowP < 0.85) {
    ctx.strokeStyle = rotP > 0.02 ? '#D97706' : '#DC2626';
    ctx.lineWidth = 1.8;
    ctx.stroke();
  }
  ctx.restore();

  // 4. 割补切割辅助虚线 OP、PA 与弓形中点旋转圆弧轨迹
  if (cutAuxP > 0.05) {
    ctx.save();
    ctx.globalAlpha = cutAuxP;
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(px, py);
    ctx.lineTo(x0 + S, y0);
    ctx.stroke();
    ctx.restore();
  }

  if (rotP > 0.03 && mergeGlowP < 0.9) {
    // 弦中点围绕中心 P 的圆弧运动轨迹（半径 r * sqrt(2)/2，严格落在图框内）
    const guideR = r * Math.SQRT1_2;
    const startAng = Math.PI / 4;
    const endAng = startAng + rotRad;
    ctx.save();
    ctx.strokeStyle = '#D97706';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(px, py, guideR, startAng, endAng, false);
    ctx.stroke();
    ctx.restore();
  }

  // 5. 拼合完成后高亮完整等腰直角三角形 △OAP 边框与底/高尺寸标注 (>=12px)
  if (mergeGlowP > 0.1 || highlightTriangle) {
    const effGlow = highlightTriangle ? 1 : mergeGlowP;
    ctx.save();
    ctx.globalAlpha = effGlow;
    ctx.strokeStyle = '#047857';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + S, y0);
    ctx.lineTo(px, py);
    ctx.closePath();
    ctx.stroke();

    // 三角形高虚线 PM1 与直角符号
    ctx.strokeStyle = '#059669';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px, y0);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeRect(px, y0 - 7, 7, 7);

    ctx.fillStyle = '#065F46';
    ctx.font = `700 12px ${FONT_STACK}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`高=${halfUnits}`, px + 5, py + r * 0.55);
    ctx.restore();
  }

  // 旋转中心点 P 与底边尺寸标注（严格置于旋转弓形圆弧扫掠包络线下方，绝不压字，字号 >=12px）
  const sweepEnvelopeBottomY = y0 + (Math.SQRT2 - 1) * r;
  const baseLabelTopY = Math.min(
    vy + vh - 24,
    Math.max(y0 + 24, Math.round(sweepEnvelopeBottomY + 6)),
  );

  ctx.fillStyle = '#DC2626';
  ctx.beginPath();
  ctx.arc(px, py, 4, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = `700 12px ${FONT_STACK}`;
  ctx.fillStyle = '#0F172A';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText('P', px, py - 5);
  ctx.textBaseline = 'top';
  ctx.fillText(`底边 = ${sideUnits}`, px, baseLabelTopY);
  ctx.restore();

  const geomBottom = Math.min(baseLabelTopY - 3, Math.round(sweepEnvelopeBottomY + 2));
  bboxes.push({
    id: 'cutpaste-geometry',
    role: 'graphic',
    x: x0 - 4,
    y: yTop - 2,
    w: S + 8,
    h: Math.max(20, geomBottom - (yTop - 2)),
  });
  bboxes.push({
    id: 'cutpaste-base-label',
    role: 'label',
    x: Math.round(px - 36),
    y: baseLabelTopY,
    w: 72,
    h: 16,
  });

  return {
    mode: 'shaded_area_cut_paste',
    hingeAngleDeg: 0,
    culledFaceCount: 0,
    visibleFaceCount: 2,
    cutRotationDeg: rotDeg,
    bboxes,
  };
}

export const TIER2_DEMOS: Tier2DemoDescriptor[] = [
  {
    id: 'cube_net_fold_3d',
    title: '正方体 1-4-1 展开图三维连续铰链折叠',
    subtitle: '层级刚体矩阵 · 背面剔除 · 相对面配对 (1↔6, 2↔5, 3↔4)',
    defaultCamera: { yaw: -0.62, pitch: 0.58 },
    render: renderCubeNetFold3D,
  },
  {
    id: 'shaded_area_cut_paste',
    title: '曲边阴影弓形割补旋转拼成三角形',
    subtitle: '出入相补 · 绕中心刚体旋转 90° 消去 π 直接求面积',
    defaultCamera: { yaw: 0, pitch: 0 },
    render: renderShadedCutPaste2D,
  },
];
