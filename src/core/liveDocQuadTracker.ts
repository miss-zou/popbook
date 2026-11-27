/**
 * Live Document Quad Tracker & Pure-TS Perspective Rectifier
 *
 * Zero heavy dependencies (no OpenCV.js / ONNX). Runs in < 6ms per frame on 180x240 RGBA
 * and performs exact 3x3 homography + bilinear perspective warping in ~20-25ms on mobile browsers.
 */

export type Point2D = [number, number];
/** Clockwise normalized [TL, TR, BR, BL] corners in [0, 1] */
export type Quad4 = [Point2D, Point2D, Point2D, Point2D];

export interface DetectedLiveQuad {
  quad: Quad4;
  areaRatio: number;
  rectangularity: number;
  inkRatio: number;
  ringContrast: number;
  score: number;
}

export interface WarpedRgbaResult {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface WarpedVideoFrameResult {
  warpedDataUrl: string;
  originalDataUrl: string;
  width: number;
  height: number;
}

export interface WarpedImageUrlResult {
  warpedDataUrl: string;
  width: number;
  height: number;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/* ============================================================================
 * 1. Fast O(N) Separable 1D Morphological Primitives
 * ============================================================================ */

function morphDilateBinary(
  src: Uint8Array,
  tmp: Uint8Array,
  dst: Uint8Array,
  w: number,
  h: number,
  radius: number
): void {
  // Horizontal pass: src -> tmp
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let sum = 0;
    const initEnd = Math.min(w - 1, radius);
    for (let x = 0; x <= initEnd; x += 1) {
      sum += src[row + x];
    }
    for (let x = 0; x < w; x += 1) {
      tmp[row + x] = sum > 0 ? 1 : 0;
      const outIdx = x - radius;
      if (outIdx >= 0) sum -= src[row + outIdx];
      const inIdx = x + radius + 1;
      if (inIdx < w) sum += src[row + inIdx];
    }
  }
  // Vertical pass: tmp -> dst
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    const initEnd = Math.min(h - 1, radius);
    for (let y = 0; y <= initEnd; y += 1) {
      sum += tmp[y * w + x];
    }
    for (let y = 0; y < h; y += 1) {
      dst[y * w + x] = sum > 0 ? 1 : 0;
      const outY = y - radius;
      if (outY >= 0) sum -= tmp[outY * w + x];
      const inY = y + radius + 1;
      if (inY < h) sum += tmp[inY * w + x];
    }
  }
}

function morphErodeBinary(
  src: Uint8Array,
  tmp: Uint8Array,
  dst: Uint8Array,
  w: number,
  h: number,
  radius: number
): void {
  // Horizontal pass: src -> tmp (all pixels inside window must be 1)
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let zeros = 0;
    const initEnd = Math.min(w - 1, radius);
    for (let x = 0; x <= initEnd; x += 1) {
      if (src[row + x] === 0) zeros += 1;
    }
    for (let x = 0; x < w; x += 1) {
      tmp[row + x] = zeros === 0 ? 1 : 0;
      const outIdx = x - radius;
      if (outIdx >= 0 && src[row + outIdx] === 0) zeros -= 1;
      const inIdx = x + radius + 1;
      if (inIdx < w && src[row + inIdx] === 0) zeros += 1;
    }
  }
  // Vertical pass: tmp -> dst
  for (let x = 0; x < w; x += 1) {
    let zeros = 0;
    const initEnd = Math.min(h - 1, radius);
    for (let y = 0; y <= initEnd; y += 1) {
      if (tmp[y * w + x] === 0) zeros += 1;
    }
    for (let y = 0; y < h; y += 1) {
      dst[y * w + x] = zeros === 0 ? 1 : 0;
      const outY = y - radius;
      if (outY >= 0 && tmp[outY * w + x] === 0) zeros -= 1;
      const inY = y + radius + 1;
      if (inY < h && tmp[inY * w + x] === 0) zeros += 1;
    }
  }
}

/* ============================================================================
 * 2. Convex Hull (Andrew's Monotone Chain) & Exact 4-Corner Quad Fitting
 * ============================================================================ */

function cross2(o: Point2D, a: Point2D, b: Point2D): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function polygonArea(pts: ReadonlyArray<Point2D>): number {
  const n = pts.length;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) * 0.5;
}

function computeConvexHull(points: Point2D[]): Point2D[] {
  if (points.length <= 3) return points.slice();
  const sorted = points.slice().sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));

  const lower: Point2D[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    const p = sorted[i];
    while (lower.length >= 2 && cross2(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }

  const upper: Point2D[] = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const p = sorted[i];
    while (upper.length >= 2 && cross2(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }

  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function pointToSegmentDistSq(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-12) {
    const ex = p[0] - a[0];
    const ey = p[1] - a[1];
    return ex * ex + ey * ey;
  }
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const px = a[0] + t * dx;
  const py = a[1] + t * dy;
  const ex = p[0] - px;
  const ey = p[1] - py;
  return ex * ex + ey * ey;
}

function simplifyClosedPolygonDP(hull: Point2D[], epsilon: number): Point2D[] {
  const n = hull.length;
  if (n <= 4) return hull.slice();
  // Find two farthest antipodal-ish vertices to split closed ring cleanly
  let splitB = Math.floor(n / 2);
  let maxDistSq = -1;
  const p0 = hull[0];
  for (let i = 1; i < n; i += 1) {
    const dx = hull[i][0] - p0[0];
    const dy = hull[i][1] - p0[1];
    const d2 = dx * dx + dy * dy;
    if (d2 > maxDistSq) {
      maxDistSq = d2;
      splitB = i;
    }
  }

  const epsSq = epsilon * epsilon;
  const dpChain = (chain: Point2D[]): Point2D[] => {
    if (chain.length <= 2) return chain;
    const start = chain[0];
    const end = chain[chain.length - 1];
    let bestIdx = 0;
    let bestDistSq = -1;
    for (let i = 1; i < chain.length - 1; i += 1) {
      const d2 = pointToSegmentDistSq(chain[i], start, end);
      if (d2 > bestDistSq) {
        bestDistSq = d2;
        bestIdx = i;
      }
    }
    if (bestDistSq > epsSq) {
      const left = dpChain(chain.slice(0, bestIdx + 1));
      const right = dpChain(chain.slice(bestIdx));
      return left.slice(0, -1).concat(right);
    }
    return [start, end];
  };

  const c1 = dpChain(hull.slice(0, splitB + 1));
  const c2 = dpChain(hull.slice(splitB).concat([hull[0]]));
  return c1.slice(0, -1).concat(c2.slice(0, -1));
}

function fitQuadFromConvexHull(hull: Point2D[]): Quad4 | null {
  if (hull.length < 4) return null;

  // Compute hull perimeter to scale simplification tolerances
  let perimeter = 0;
  for (let i = 0; i < hull.length; i += 1) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    perimeter += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  if (perimeter <= 1) return null;

  let candidates = hull;
  if (candidates.length > 14) {
    for (let factor = 0.008; factor <= 0.09; factor += 0.008) {
      const simplified = simplifyClosedPolygonDP(hull, perimeter * factor);
      if (simplified.length >= 4 && simplified.length <= 14) {
        candidates = simplified;
        break;
      }
      if (simplified.length < 4) {
        break;
      }
      candidates = simplified;
    }
  }

  // If still > 14 vertices (e.g. near-circular), downsample evenly to 14 vertices
  if (candidates.length > 14) {
    const sampled: Point2D[] = [];
    for (let k = 0; k < 14; k += 1) {
      sampled.push(candidates[Math.floor((k * candidates.length) / 14)]);
    }
    candidates = sampled;
  }

  const m = candidates.length;
  if (m < 4) return null;
  if (m === 4) {
    return [candidates[0], candidates[1], candidates[2], candidates[3]];
  }

  // Exact maximum-area inscribed quadrilateral on convex polygon (m <= 14 => <= 1001 quads, <0.03ms)
  let bestArea = -1;
  let bestQuad: Quad4 | null = null;
  for (let i = 0; i < m - 3; i += 1) {
    const a = candidates[i];
    for (let j = i + 1; j < m - 2; j += 1) {
      const b = candidates[j];
      for (let k = j + 1; k < m - 1; k += 1) {
        const c = candidates[k];
        const areaABC = Math.abs(cross2(a, b, c));
        for (let l = k + 1; l < m; l += 1) {
          const d = candidates[l];
          const area = (areaABC + Math.abs(cross2(a, c, d))) * 0.5;
          if (area > bestArea) {
            bestArea = area;
            bestQuad = [a, b, c, d];
          }
        }
      }
    }
  }
  return bestQuad;
}

/**
 * Orders 4 arbitrary corners clockwise in screen coordinates (y-down) starting at top-left:
 * [TL, TR, BR, BL].
 */
export function orderQuadClockwise(pts: ReadonlyArray<Point2D>): Quad4 {
  const cx = (pts[0][0] + pts[1][0] + pts[2][0] + pts[3][0]) * 0.25;
  const cy = (pts[0][1] + pts[1][1] + pts[2][1] + pts[3][1]) * 0.25;

  // In y-down screen coordinates, ascending atan2(y - cy, x - cx) is clockwise
  const sorted = pts
    .slice(0, 4)
    .map((p): Point2D => [p[0], p[1]])
    .sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));

  // Rotate so top-left (minimum x + y) is index 0
  let tlIdx = 0;
  let minSum = Infinity;
  for (let i = 0; i < 4; i += 1) {
    const s = sorted[i][0] + sorted[i][1];
    if (s < minSum) {
      minSum = s;
      tlIdx = i;
    }
  }
  return [
    sorted[tlIdx],
    sorted[(tlIdx + 1) % 4],
    sorted[(tlIdx + 2) % 4],
    sorted[(tlIdx + 3) % 4],
  ];
}

function validateQuadGeometry(quadNorm: Quad4, imgW: number, imgH: number): {
  valid: boolean;
  aspectRatio: number;
  minEdgeNorm: number;
} {
  // 1) Strict convexity (all 4 turns clockwise => positive cross product in y-down coords)
  let minEdgeNorm = Infinity;
  for (let i = 0; i < 4; i += 1) {
    const prev = quadNorm[(i + 3) % 4];
    const curr = quadNorm[i];
    const next = quadNorm[(i + 1) % 4];

    const v1x = prev[0] - curr[0];
    const v1y = prev[1] - curr[1];
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len2 < minEdgeNorm) minEdgeNorm = len2;
    if (len1 < 0.16 || len2 < 0.16) {
      return { valid: false, aspectRatio: 0, minEdgeNorm };
    }

    // Turn from (curr - prev) to (next - curr) must be strictly positive (clockwise convex)
    const turn = cross2(prev, curr, next);
    if (turn <= 1e-6) {
      return { valid: false, aspectRatio: 0, minEdgeNorm };
    }

    // Interior angle check in [45deg, 135deg] using physical pixel vectors so non-square aspect doesn't distort angles
    const pv1x = v1x * imgW;
    const pv1y = v1y * imgH;
    const pv2x = v2x * imgW;
    const pv2y = v2y * imgH;
    const plen1 = Math.hypot(pv1x, pv1y);
    const plen2 = Math.hypot(pv2x, pv2y);
    if (plen1 < 1e-6 || plen2 < 1e-6) {
      return { valid: false, aspectRatio: 0, minEdgeNorm };
    }
    const cosAngle = Math.max(-1, Math.min(1, (pv1x * pv2x + pv1y * pv2y) / (plen1 * plen2)));
    const angleDeg = (Math.acos(cosAngle) * 180) / Math.PI;
    if (angleDeg < 45 || angleDeg > 135) {
      return { valid: false, aspectRatio: 0, minEdgeNorm };
    }
  }

  // 2) Approximate page physical aspect ratio in [0.42, 1.65]
  const px = (p: Point2D): Point2D => [p[0] * imgW, p[1] * imgH];
  const [tl, tr, br, bl] = [px(quadNorm[0]), px(quadNorm[1]), px(quadNorm[2]), px(quadNorm[3])];
  const avgW = (Math.hypot(tr[0] - tl[0], tr[1] - tl[1]) + Math.hypot(br[0] - bl[0], br[1] - bl[1])) * 0.5;
  const avgH = (Math.hypot(bl[0] - tl[0], bl[1] - tl[1]) + Math.hypot(br[0] - tr[0], br[1] - tr[1])) * 0.5;
  if (avgH < 1 || avgW < 1) {
    return { valid: false, aspectRatio: 0, minEdgeNorm };
  }
  const aspectRatio = avgW / avgH;
  if (aspectRatio < 0.42 || aspectRatio > 1.65) {
    return { valid: false, aspectRatio, minEdgeNorm };
  }

  return { valid: true, aspectRatio, minEdgeNorm };
}

/* ============================================================================
 * 3. Real-Time Document Quad Detection (< 6ms on 180x240 RGBA)
 * ============================================================================ */

const SATURATION_MAX = 56;
const MIN_AREA_RATIO = 0.08;
const MAX_AREA_RATIO = 0.9;
const MIN_RECTANGULARITY = 0.78;
const MIN_INK_RATIO = 0.015;
const MIN_RING_CONTRAST = 7;

/**
 * Fast O(N) 32-bin histogram quantile estimator (zero allocation / zero sorting).
 */
function fastHistQuantile(hist32: Int32Array, count: number, q: number): number {
  if (count <= 0) return 0;
  const target = Math.floor(count * q);
  let acc = 0;
  for (let b = 0; b < 32; b += 1) {
    acc += hist32[b];
    if (acc >= target) return b * 8 + 4;
  }
  return 252;
}

/**
 * Stage B: Given an outer bright quad (which may be a whole tilted laptop/tablet screen running WPS/PDF
 * or a standalone physical paper sheet), warps it into a compact ~128px upright view (<0.6ms) and uses
 * 1D edge-density + local paper-to-gray luminance step projections to isolate an embedded white PDF/homework
 * page and strip WPS toolbars, macOS Dock, wide empty gray workspaces, and inter-page gray gaps.
 *
 * Returns refined `[rx1, ry1, rx2, ry2]` in rectified normalized coords, or `null` if the outer quad is
 * already a clean standalone paper sheet.
 */
function detectNestedWhitePageInRectified(
  rectRgba: Uint8ClampedArray,
  w: number,
  h: number
): [number, number, number, number] | null {
  const total = w * h;
  if (w < 32 || h < 32 || rectRgba.length < total * 4) return null;

  const luma = new Uint8Array(total);
  const sat = new Uint8Array(total);
  for (let i = 0, p = 0; i < total; i += 1, p += 4) {
    const r = rectRgba[p];
    const g = rectRgba[p + 1];
    const b = rectRgba[p + 2];
    luma[i] = (77 * r + 150 * g + 29 * b) >> 8;
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    sat[i] = maxC - minC;
  }

  const hist32 = new Int32Array(32);

  // 1) Row profiles using p90 neutral luminance (true paper-margin brightness: stays bright even on
  // rows containing large shaded illustration cards, while dropping sharply on full-width dark toolbars & page gaps!)
  const rowPaperP90 = new Float32Array(h);
  const rowSatFrac = new Float32Array(h);
  const rowEdgeFrac = new Float32Array(h);

  for (let y = 0; y < h; y += 1) {
    hist32.fill(0);
    let neutralCnt = 0;
    let hiSatCnt = 0;
    let edgeCnt = 0;
    const row = y * w;
    const rowBelow = y + 1 < h ? (y + 1) * w : row;
    for (let x = 0; x < w; x += 1) {
      const idx = row + x;
      const lv = luma[idx];
      const sv = sat[idx];
      if (sv <= SATURATION_MAX) {
        hist32[lv >> 3] += 1;
        neutralCnt += 1;
      }
      if (sv > 50) hiSatCnt += 1;
      if (x + 1 < w) {
        const g = Math.abs(luma[idx + 1] - lv) + Math.abs(luma[rowBelow + x] - lv);
        if (g >= 20) edgeCnt += 1;
      }
    }
    rowPaperP90[y] = neutralCnt >= w * 0.12 ? fastHistQuantile(hist32, neutralCnt, 0.9) : 0;
    rowSatFrac[y] = hiSatCnt / w;
    rowEdgeFrac[y] = edgeCnt / Math.max(1, w - 1);
  }

  // Core reference paper brightness from the middle 50% rows (y in 25%..75%)
  hist32.fill(0);
  let refCnt = 0;
  for (let y = Math.floor(h * 0.25); y <= Math.floor(h * 0.75); y += 1) {
    if (rowPaperP90[y] > 0) {
      hist32[Math.min(31, Math.floor(rowPaperP90[y]) >> 3)] += 1;
      refCnt += 1;
    }
  }
  const refPaperLuma = refCnt > 0 ? fastHistQuantile(hist32, refCnt, 0.85) : 200;

  // 2) First locate horizontal content & white-page columns using ONLY the pure middle workspace band
  // (y in 28%..82%), completely immune to full-width top WPS toolbars and bottom macOS Dock!
  const midY0 = Math.floor(h * 0.28);
  const midY1 = Math.max(midY0 + 8, Math.floor(h * 0.82));
  const midH = midY1 - midY0 + 1;

  const colEdge = new Float32Array(w);
  const colBright = new Float32Array(w);

  for (let x = 0; x < w; x += 1) {
    hist32.fill(0);
    let neutralCnt = 0;
    let activeCnt = 0;
    const xNext = x + 1 < w ? x + 1 : x;
    for (let y = midY0; y <= midY1; y += 1) {
      const idx = y * w + x;
      const lv = luma[idx];
      const sv = sat[idx];
      if (sv <= SATURATION_MAX) {
        hist32[lv >> 3] += 1;
        neutralCnt += 1;
      }
      const g =
        Math.abs(luma[y * w + xNext] - lv) +
        (y + 1 <= midY1 ? Math.abs(luma[(y + 1) * w + x] - lv) : 0);
      if (g >= 18 || sv > 58) {
        activeCnt += 1;
      }
    }
    colEdge[x] = activeCnt / midH;
    colBright[x] = neutralCnt >= midH * 0.2 ? fastHistQuantile(hist32, neutralCnt, 0.82) : 0;
  }

  // Smooth column edge density (radius=2) to ignore 1px scrollbars / mouse cursors
  const colEdgeSmooth = new Float32Array(w);
  for (let x = 0; x < w; x += 1) {
    let s = 0;
    let c = 0;
    for (let dx = -2; dx <= 2; dx += 1) {
      const nx = x + dx;
      if (nx >= 0 && nx < w) {
        s += colEdge[nx];
        c += 1;
      }
    }
    colEdgeSmooth[x] = s / c;
  }

  const marginIgnore = Math.max(2, Math.floor(w * 0.03));
  const maxGapCols = Math.max(5, Math.floor(w * 0.14));
  let bestStart = marginIgnore;
  let bestEnd = w - 1 - marginIgnore;
  let bestMass = -1;

  // Threshold 0.062 cleanly distinguishes genuine dense math-page columns (0.12-0.38) from
  // isolated single horizontal overlay lines / stray mouse cursors on empty WPS gray workspaces (<0.055)
  let runStart = -1;
  let lastActive = -1;
  let runMass = 0;
  for (let x = marginIgnore; x <= w - 1 - marginIgnore; x += 1) {
    const act = colEdgeSmooth[x];
    if (act >= 0.062) {
      if (runStart === -1) {
        runStart = x;
        runMass = act;
      } else if (x - lastActive <= maxGapCols) {
        runMass += act;
      } else {
        if (runMass > bestMass) {
          bestMass = runMass;
          bestStart = runStart;
          bestEnd = lastActive;
        }
        runStart = x;
        runMass = act;
      }
      lastActive = x;
    }
  }
  if (runStart !== -1 && runMass > bestMass) {
    bestMass = runMass;
    bestStart = runStart;
    bestEnd = lastActive;
  }

  const contentX1 = bestMass > 0 ? bestStart : 0;
  const contentX2 = bestMass > 0 ? bestEnd : w - 1;

  let xLeft = 0;
  let xRight = w - 1;
  const hasEmptyLeftWorkspace = contentX1 >= w * 0.075;
  const hasEmptyRightWorkspace = w - 1 - contentX2 >= w * 0.075;

  // Snap left page border precisely onto the white-paper-to-WPS-gray edge outside contentX1
  if (hasEmptyLeftWorkspace) {
    const searchL0 = Math.max(2, contentX1 - Math.floor(w * 0.14));
    const searchL1 = Math.min(w - 4, contentX1 + 1);
    let bestLx = Math.max(0, contentX1 - Math.floor(w * 0.05));
    let bestLScore = -1;
    for (let x = searchL0; x <= searchL1; x += 1) {
      const step = colBright[Math.min(w - 1, x + 3)] - colBright[Math.max(0, x - 3)];
      const borderDip =
        Math.min(colBright[Math.min(w - 1, x + 2)], colBright[Math.max(0, x - 2)]) - colBright[x];
      const sc = step * 1.2 + Math.max(0, borderDip) * 0.8;
      if (sc > bestLScore) {
        bestLScore = sc;
        bestLx = x;
      }
    }
    xLeft = bestLScore >= 6 ? Math.max(0, bestLx - 1) : Math.max(0, contentX1 - Math.floor(w * 0.05));
  }

  // Snap right page border precisely onto the white-paper-to-WPS-gray edge outside contentX2
  if (hasEmptyRightWorkspace) {
    const searchR0 = Math.max(3, contentX2 - 1);
    const searchR1 = Math.min(w - 3, contentX2 + Math.floor(w * 0.14));
    let bestRx = Math.min(w - 1, contentX2 + Math.floor(w * 0.05));
    let bestRScore = -1;
    for (let x = searchR0; x <= searchR1; x += 1) {
      const step = colBright[Math.max(0, x - 3)] - colBright[Math.min(w - 1, x + 3)];
      const borderDip =
        Math.min(colBright[Math.min(w - 1, x + 2)], colBright[Math.max(0, x - 2)]) - colBright[x];
      const sc = step * 1.2 + Math.max(0, borderDip) * 0.8;
      if (sc > bestRScore) {
        bestRScore = sc;
        bestRx = x;
      }
    }
    xRight = bestRScore >= 6 ? Math.min(w - 1, bestRx + 1) : Math.min(w - 1, contentX2 + Math.floor(w * 0.05));
  }

  // 3) Detect exact top toolbar boundary (`yTop`) & bottom Dock/gap boundary (`yBot`)
  let yTop = 0;
  let yBot = h - 1;
  const maxTopScan = Math.floor(h * 0.27);
  const minBotY = Math.floor(h * 0.62);

  // 3a) If an empty side WPS workspace exists (left or right), scan THAT side region from top down
  // to find the EXACT row where the full-width WPS ribbon/toolbar ends and the smooth empty gray workspace begins!
  if (hasEmptyLeftWorkspace || hasEmptyRightWorkspace) {
    const useLeftSide = hasEmptyLeftWorkspace && xLeft >= w - 1 - xRight;
    const sx0 = useLeftSide ? marginIgnore : Math.min(w - 2, xRight + 3);
    const sx1 = useLeftSide ? Math.max(sx0 + 2, xLeft - 3) : w - 1 - marginIgnore;
    const sideW = Math.max(1, sx1 - sx0 + 1);

    let lastSideUiRow = -1;
    for (let y = 0; y <= maxTopScan; y += 1) {
      let sideEdges = 0;
      let sideHiSat = 0;
      const row = y * w;
      const rowNext = y + 1 < h ? (y + 1) * w : row;
      for (let x = sx0; x <= sx1; x += 1) {
        const idx = row + x;
        if (sat[idx] > 48) sideHiSat += 1;
        if (x + 1 <= sx1) {
          const g = Math.abs(luma[idx + 1] - luma[idx]) + Math.abs(luma[rowNext + x] - luma[idx]);
          if (g >= 18) sideEdges += 1;
        }
      }
      if (sideEdges / sideW >= 0.05 || sideHiSat / sideW >= 0.08) {
        lastSideUiRow = y;
      }
    }
    if (lastSideUiRow >= 2) {
      yTop = Math.min(maxTopScan + 2, lastSideUiRow + 2);
    }

    // Similarly scan the empty side region from bottom up to find the exact top edge of bottom status bar / macOS Dock!
    // Require sustained edge/color activity so a single stray horizontal line never trims the bottom page!
    let topSideBottomUiRow = h;
    let consecutiveBottomUi = 0;
    for (let y = h - 1; y >= Math.floor(h * 0.84); y -= 1) {
      let sideEdges = 0;
      let sideHiSat = 0;
      const row = y * w;
      const rowPrev = y > 0 ? (y - 1) * w : row;
      for (let x = sx0; x <= sx1; x += 1) {
        const idx = row + x;
        if (sat[idx] > 45) sideHiSat += 1;
        if (x + 1 <= sx1) {
          const g = Math.abs(luma[idx + 1] - luma[idx]) + Math.abs(luma[rowPrev + x] - luma[idx]);
          if (g >= 18) sideEdges += 1;
        }
      }
      if (sideEdges / sideW >= 0.055 || sideHiSat / sideW >= 0.08) {
        consecutiveBottomUi += 1;
        topSideBottomUiRow = y;
      } else if (consecutiveBottomUi >= 2) {
        break;
      } else {
        consecutiveBottomUi = 0;
      }
    }
    if (topSideBottomUiRow < h - 2 && topSideBottomUiRow >= minBotY && consecutiveBottomUi >= 2) {
      yBot = Math.max(minBotY, topSideBottomUiRow - 1);
    }
  }

  // 3b) Illumination-gradient-proof top toolbar boundary detection (critical for full-width WPS screenshots
  // like Sample 3 where vertical screen lighting makes top paper ~193 vs center ~220):
  // Look for a sharp local upward-to-downward brightness jump (toolbar -> bright white paper) within top 22%!
  if (yTop < Math.floor(h * 0.08)) {
    const topSearchEnd = Math.min(h - 10, Math.floor(h * 0.22));
    let bestJumpY = -1;
    let bestJumpScore = 0;
    for (let y = 3; y <= topSearchEnd; y += 1) {
      const belowP90 = rowPaperP90[Math.min(h - 1, y + 4)];
      const aboveP90 = rowPaperP90[Math.max(0, y - 2)];
      const jump = belowP90 - aboveP90;
      // Toolbar border has high icon/divider edge density right above and bright paper right below
      const toolbarSignal = rowEdgeFrac[y] >= 0.25 || rowSatFrac[Math.max(0, y - 2)] > 0.12;
      if (jump >= 14 && (toolbarSignal || jump >= 22)) {
        const sc = jump + (toolbarSignal ? 12 : 0);
        if (sc > bestJumpScore) {
          bestJumpScore = sc;
          bestJumpY = y + 1;
        }
      }
    }
    if (bestJumpY > yTop) {
      yTop = bestJumpY;
    } else {
      // Fallback: strip extreme dark bezel or high-saturation bar at very top
      let topCleanRun = 0;
      for (let y = yTop; y <= Math.floor(h * 0.16); y += 1) {
        const isExtremeBar = rowPaperP90[y] < refPaperLuma - 38 || rowSatFrac[y] > 0.18;
        if (isExtremeBar) {
          yTop = y + 1;
          topCleanRun = 0;
        } else {
          topCleanRun += 1;
          if (topCleanRun >= 3) break;
        }
      }
    }
  }

  // 3c) Strip bottom colorful Dock / dark bezel and horizontal inter-page gray gap (illumination-gradient-proof!)
  // Compare each bottom candidate row against its LOCAL paper brightness 10% higher (not global center!),
  // and require near-zero text edges for inter-page gray gaps so actual math equations are NEVER clipped!
  let botCleanRun = 0;
  for (let y = yBot; y >= Math.floor(h * 0.86); y -= 1) {
    const isExtremeDock = rowSatFrac[y] > 0.14 || rowPaperP90[y] < refPaperLuma - 45;
    if (isExtremeDock) {
      yBot = y - 1;
      botCleanRun = 0;
    } else {
      botCleanRun += 1;
      if (botCleanRun >= 3) break;
    }
  }

  const gapScanStart = yTop + Math.floor((yBot - yTop + 1) * 0.74);
  const localRefOffset = Math.max(8, Math.floor(h * 0.1));
  let gapStart = -1;
  let gapLen = 0;
  for (let y = gapScanStart; y <= yBot; y += 1) {
    const localAboveRef = rowPaperP90[Math.max(yTop, y - localRefOffset)];
    const isBlankDimGap = rowEdgeFrac[y] < 0.032 && rowPaperP90[y] < localAboveRef - 8;
    if (isBlankDimGap) {
      if (gapLen === 0) gapStart = y;
      gapLen += 1;
      if (gapLen >= 4 && gapStart >= minBotY) {
        yBot = gapStart - 1;
        break;
      }
    } else {
      gapLen = 0;
      gapStart = -1;
    }
  }

  // 4) Fine-snap top/bottom inside the locked page columns [xLeft..xRight] if white paper starts below gray workspace
  if (hasEmptyLeftWorkspace || hasEmptyRightWorkspace) {
    const pageW = Math.max(1, xRight - xLeft + 1);
    const pageRowBright = new Float32Array(h);
    for (let y = yTop; y <= yBot; y += 1) {
      hist32.fill(0);
      let cnt = 0;
      const row = y * w;
      for (let x = xLeft; x <= xRight; x += 1) {
        if (sat[row + x] <= SATURATION_MAX) {
          hist32[luma[row + x] >> 3] += 1;
          cnt += 1;
        }
      }
      pageRowBright[y] = cnt >= pageW * 0.2 ? fastHistQuantile(hist32, cnt, 0.85) : 0;
    }

    // Trim narrow top gray strip above white page inside [xLeft..xRight] (at most 14% below yTop)
    const maxExtraTop = Math.min(yBot - 10, yTop + Math.floor(h * 0.14));
    let bestTopSnap = yTop;
    let bestTopStep = -1;
    for (let y = yTop; y <= maxExtraTop; y += 1) {
      const step = pageRowBright[Math.min(yBot, y + 3)] - pageRowBright[Math.max(0, y - 2)];
      if (step > bestTopStep) {
        bestTopStep = step;
        bestTopSnap = y;
      }
    }
    if (bestTopStep >= 10) {
      yTop = bestTopSnap;
    }
  }

  // Final sanity checks
  const finalW = xRight - xLeft + 1;
  const finalH = yBot - yTop + 1;
  const finalAreaRatio = (finalW * finalH) / total;
  if (finalAreaRatio > 0.93) {
    return null;
  }
  if (finalAreaRatio < 0.12 || finalW < w * 0.26 || finalH < h * 0.36) {
    return null;
  }

  // Ensure refined page captures >= 60% of mid-workspace content edges
  let refinedEdges = 0;
  let totalWorkEdges = 0;
  for (let x = marginIgnore; x <= w - 1 - marginIgnore; x += 1) {
    const e = colEdge[x];
    totalWorkEdges += e;
    if (x >= xLeft && x <= xRight) {
      refinedEdges += e;
    }
  }
  if (totalWorkEdges > 0 && refinedEdges / totalWorkEdges < 0.6) {
    return null;
  }

  return [
    clamp01(xLeft / (w - 1)),
    clamp01(yTop / (h - 1)),
    clamp01(xRight / (w - 1)),
    clamp01(yBot / (h - 1)),
  ];
}

function projectPointByHomography(H: Float64Array, x: number, y: number): Point2D {
  const denom = H[6] * x + H[7] * y + H[8];
  const inv = Math.abs(denom) > 1e-10 ? 1 / denom : 1;
  return [(H[0] * x + H[1] * y + H[2]) * inv, (H[3] * x + H[4] * y + H[5]) * inv];
}

export function detectDocumentQuadFromRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): DetectedLiveQuad | null {
  const rawW = Math.floor(width);
  const rawH = Math.floor(height);
  if (rawW < 24 || rawH < 24 || rgba.length < rawW * rawH * 4) return null;

  // Fast internal downscale to maxSide <= 144px (<0.15ms) so live camera tracking stays <= 5ms/frame
  // regardless of caller sample resolution (e.g. 180x240) without losing normalized quad accuracy.
  let workRgba = rgba;
  let w = rawW;
  let h = rawH;
  const maxDim = Math.max(rawW, rawH);
  if (maxDim > 144) {
    const scale = 144 / maxDim;
    w = Math.max(24, Math.round(rawW * scale));
    h = Math.max(24, Math.round(rawH * scale));
    workRgba = new Uint8ClampedArray(w * h * 4);
    const sxStep = rawW / w;
    const syStep = rawH / h;
    for (let y = 0; y < h; y += 1) {
      const sy = Math.min(rawH - 1, Math.floor((y + 0.5) * syStep));
      const srcRow = sy * rawW;
      const dstRow = y * w;
      for (let x = 0; x < w; x += 1) {
        const sx = Math.min(rawW - 1, Math.floor((x + 0.5) * sxStep));
        const sp = (srcRow + sx) * 4;
        const dp = (dstRow + x) * 4;
        workRgba[dp] = rgba[sp];
        workRgba[dp + 1] = rgba[sp + 1];
        workRgba[dp + 2] = rgba[sp + 2];
        workRgba[dp + 3] = 255;
      }
    }
  }

  const total = w * h;
  const luma = new Uint8Array(total);
  const sat = new Uint8Array(total);
  const neutralHist = new Int32Array(256);
  let neutralCount = 0;

  for (let i = 0, p = 0; i < total; i += 1, p += 4) {
    const r = workRgba[p];
    const g = workRgba[p + 1];
    const b = workRgba[p + 2];
    const y = (77 * r + 150 * g + 29 * b) >> 8;
    const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
    const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
    const s = maxC - minC;
    luma[i] = y;
    sat[i] = s;
    if (s <= SATURATION_MAX) {
      neutralHist[y] += 1;
      neutralCount += 1;
    }
  }

  if (neutralCount < total * MIN_AREA_RATIO) return null;

  const quantileNeutral = (q: number): number => {
    const target = Math.floor(neutralCount * q);
    let acc = 0;
    for (let v = 0; v < 256; v += 1) {
      acc += neutralHist[v];
      if (acc >= target) return v;
    }
    return 200;
  };

  const p92 = quantileNeutral(0.92);
  const p80 = quantileNeutral(0.8);
  const p20 = quantileNeutral(0.2);
  const midSplit = Math.max(95, Math.min(165, Math.round((p92 + p20) * 0.5)));

  // Adaptive 3-tier neutral-paper luminance thresholds (keeps frame budget < 6ms while handling both
  // bright white pages on gray WPS windows and dim pages on dark desks/bezels)
  const rawThresholds = [
    Math.min(238, Math.max(130, p92 - 14)),
    Math.min(224, Math.max(115, p80 - 18)),
    midSplit,
  ];
  const thresholds: number[] = [];
  for (const t of rawThresholds) {
    if (t > p92 + 4) continue;
    if (!thresholds.some((existing) => Math.abs(existing - t) < 14)) {
      thresholds.push(t);
    }
  }
  if (thresholds.length === 0) {
    thresholds.push(Math.max(110, midSplit));
  }

  // Reusable scratch buffers across all threshold tiers (zero inner-loop allocations)
  const maskA = new Uint8Array(total);
  const maskB = new Uint8Array(total);
  const maskTmp = new Uint8Array(total);
  const labels = new Int32Array(total);
  const queue = new Int32Array(total);

  const minAreaPx = total * MIN_AREA_RATIO;
  const maxAreaPx = total * MAX_AREA_RATIO;
  const closeRadius = 2;
  const openRadius = 1;

  let best: DetectedLiveQuad | null = null;

  for (let ti = 0; ti < thresholds.length; ti += 1) {
    const thresh = thresholds[ti];

    for (let i = 0; i < total; i += 1) {
      maskA[i] = luma[i] >= thresh && sat[i] <= SATURATION_MAX ? 1 : 0;
    }

    // Closing (dilate -> erode): merges printed text/diagrams inside the white page
    morphDilateBinary(maskA, maskTmp, maskB, w, h, closeRadius);
    morphErodeBinary(maskB, maskTmp, maskA, w, h, closeRadius);

    // Light opening (erode -> dilate): severs thin bridges to WPS toolbars or screen bezels
    morphErodeBinary(maskA, maskTmp, maskB, w, h, openRadius);
    morphDilateBinary(maskB, maskTmp, maskA, w, h, openRadius);

    labels.fill(0);
    let nextLabel = 0;

    for (let startIdx = 0; startIdx < total; startIdx += 1) {
      if (maskA[startIdx] === 0 || labels[startIdx] !== 0) continue;

      nextLabel += 1;
      const compId = nextLabel;
      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      labels[startIdx] = compId;

      let compArea = 0;
      let brightSum = 0;
      let brightCount = 0;
      let touchEdges = 0;

      while (head < tail) {
        const idx = queue[head++];
        compArea += 1;
        const lv = luma[idx];
        if (lv >= thresh && sat[idx] <= SATURATION_MAX) {
          brightSum += lv;
          brightCount += 1;
        }
        const x = idx % w;
        const y = (idx - x) / w;
        if (x === 0 || x === w - 1 || y === 0 || y === h - 1) {
          touchEdges += 1;
        }

        if (x > 0) {
          const ni = idx - 1;
          if (maskA[ni] === 1 && labels[ni] === 0) {
            labels[ni] = compId;
            queue[tail++] = ni;
          }
        }
        if (x + 1 < w) {
          const ni = idx + 1;
          if (maskA[ni] === 1 && labels[ni] === 0) {
            labels[ni] = compId;
            queue[tail++] = ni;
          }
        }
        if (y > 0) {
          const ni = idx - w;
          if (maskA[ni] === 1 && labels[ni] === 0) {
            labels[ni] = compId;
            queue[tail++] = ni;
          }
        }
        if (y + 1 < h) {
          const ni = idx + w;
          if (maskA[ni] === 1 && labels[ni] === 0) {
            labels[ni] = compId;
            queue[tail++] = ni;
          }
        }
      }

      if (compArea < minAreaPx || compArea > maxAreaPx) continue;
      if (brightCount < compArea * 0.4) continue;

      const paperLuma = brightSum / brightCount;
      const inkCutoff = paperLuma - 28;

      let inkCount = 0;
      let outerLumaSum = 0;
      let outerSampleCount = 0;
      const boundaryPts: Point2D[] = [];
      const outerStepA = 3;
      const outerStepB = 5;

      for (let qi = 0; qi < tail; qi += 1) {
        const idx = queue[qi];
        if (luma[idx] <= inkCutoff) {
          inkCount += 1;
        }
        const x = idx % w;
        const y = (idx - x) / w;

        const outL = x === 0 || labels[idx - 1] !== compId;
        const outR = x === w - 1 || labels[idx + 1] !== compId;
        const outU = y === 0 || labels[idx - w] !== compId;
        const outD = y === h - 1 || labels[idx + w] !== compId;

        if (outL || outR || outU || outD) {
          boundaryPts.push([x, y]);
          if (outL && x >= outerStepB) {
            const iA = idx - outerStepA;
            const iB = idx - outerStepB;
            if (labels[iA] !== compId) {
              outerLumaSum += luma[iA];
              outerSampleCount += 1;
            }
            if (labels[iB] !== compId) {
              outerLumaSum += luma[iB];
              outerSampleCount += 1;
            }
          }
          if (outR && x + outerStepB < w) {
            const iA = idx + outerStepA;
            const iB = idx + outerStepB;
            if (labels[iA] !== compId) {
              outerLumaSum += luma[iA];
              outerSampleCount += 1;
            }
            if (labels[iB] !== compId) {
              outerLumaSum += luma[iB];
              outerSampleCount += 1;
            }
          }
          if (outU && y >= outerStepB) {
            const iA = idx - outerStepA * w;
            const iB = idx - outerStepB * w;
            if (labels[iA] !== compId) {
              outerLumaSum += luma[iA];
              outerSampleCount += 1;
            }
            if (labels[iB] !== compId) {
              outerLumaSum += luma[iB];
              outerSampleCount += 1;
            }
          }
          if (outD && y + outerStepB < h) {
            const iA = idx + outerStepA * w;
            const iB = idx + outerStepB * w;
            if (labels[iA] !== compId) {
              outerLumaSum += luma[iA];
              outerSampleCount += 1;
            }
            if (labels[iB] !== compId) {
              outerLumaSum += luma[iB];
              outerSampleCount += 1;
            }
          }
        }
      }

      const inkRatio = inkCount / compArea;
      if (inkRatio < MIN_INK_RATIO) continue;
      if (outerSampleCount < 12) continue;

      const outerLuma = outerLumaSum / outerSampleCount;
      const ringContrast = paperLuma - outerLuma;
      if (ringContrast < MIN_RING_CONTRAST) continue;

      const hull = computeConvexHull(boundaryPts);
      if (hull.length < 4) continue;

      const hullArea = polygonArea(hull);
      if (hullArea < minAreaPx) continue;

      const rectangularity = compArea / hullArea;
      if (rectangularity < MIN_RECTANGULARITY) continue;

      const rawQuadPx = fitQuadFromConvexHull(hull);
      if (!rawQuadPx) continue;

      const quadPxArea = polygonArea(rawQuadPx);
      const quadFitRatio = quadPxArea / hullArea;
      if (quadFitRatio < 0.84) continue;

      const orderedPx = orderQuadClockwise(rawQuadPx);
      const invW = 1 / (w - 1);
      const invH = 1 / (h - 1);
      const quadNorm: Quad4 = [
        [clamp01(orderedPx[0][0] * invW), clamp01(orderedPx[0][1] * invH)],
        [clamp01(orderedPx[1][0] * invW), clamp01(orderedPx[1][1] * invH)],
        [clamp01(orderedPx[2][0] * invW), clamp01(orderedPx[2][1] * invH)],
        [clamp01(orderedPx[3][0] * invW), clamp01(orderedPx[3][1] * invH)],
      ];

      const geom = validateQuadGeometry(quadNorm, w, h);
      if (!geom.valid) continue;

      const areaRatio = compArea / total;
      const borderTouchPenalty = Math.min(0.35, (touchEdges / Math.max(1, boundaryPts.length)) * 0.45);
      const brightnessScore = (paperLuma / 255) * 0.42;
      const contrastScore = Math.min(1, ringContrast / 60) * 0.25;
      const shapeScore = Math.min(1, rectangularity) * 0.35 + Math.min(1, quadFitRatio) * 0.2;
      const inkScore = Math.min(1, inkRatio / 0.12) * 0.14;
      const areaScore = Math.min(1, areaRatio / 0.55) * 0.12;
      const score = brightnessScore + contrastScore + shapeScore + inkScore + areaScore - borderTouchPenalty;

      if (!best || score > best.score) {
        best = {
          quad: quadNorm,
          areaRatio: Number(areaRatio.toFixed(4)),
          rectangularity: Number(rectangularity.toFixed(4)),
          inkRatio: Number(inkRatio.toFixed(4)),
          ringContrast: Number(ringContrast.toFixed(2)),
          score: Number(score.toFixed(4)),
        };
      }
    }
  }

  if (!best) return null;

  // Stage B: Fast (~0.8ms) nested white-page refinement inside the detected outer quad.
  // Isolates a white PDF/homework page inside a tilted WPS/iPad screen and strips toolbars/Dock/page gaps,
  // while leaving standalone physical paper pages on a dark desk completely untouched!
  const miniRect = warpPerspectiveRgba(workRgba, w, h, best.quad, 116, 0);
  if (miniRect) {
    const innerRect = detectNestedWhitePageInRectified(miniRect.rgba, miniRect.width, miniRect.height);
    if (innerRect) {
      const unitDst: Quad4 = [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ];
      const HrectToOrig = solveHomography3x3(unitDst, best.quad);
      if (HrectToOrig) {
        const [rx1, ry1, rx2, ry2] = innerRect;
        const refinedQuad = orderQuadClockwise([
          projectPointByHomography(HrectToOrig, rx1, ry1),
          projectPointByHomography(HrectToOrig, rx2, ry1),
          projectPointByHomography(HrectToOrig, rx2, ry2),
          projectPointByHomography(HrectToOrig, rx1, ry2),
        ]).map(([x, y]): Point2D => [clamp01(x), clamp01(y)]) as Quad4;

        const refinedGeom = validateQuadGeometry(refinedQuad, w, h);
        const refinedArea = polygonArea(refinedQuad);
        if (refinedGeom.valid && refinedArea >= MIN_AREA_RATIO * 0.85) {
          best = {
            ...best,
            quad: refinedQuad,
            areaRatio: Number(refinedArea.toFixed(4)),
          };
        }
      }
    }
  }

  return best;
}

/* ============================================================================
 * 4. Smooth EMA Tracking, Safe Outward Padding & Cover Viewport Projection
 * ============================================================================ */

export function computeQuadMaxCornerDelta(a: Quad4, b: Quad4): number {
  let maxD = 0;
  for (let i = 0; i < 4; i += 1) {
    const d = Math.hypot(a[i][0] - b[i][0], a[i][1] - b[i][1]);
    if (d > maxD) maxD = d;
  }
  return maxD;
}

export function smoothQuadEma(
  prev: Quad4 | null,
  next: Quad4 | null,
  alpha = 0.38
): Quad4 | null {
  if (!next) return null;
  if (!prev) {
    return [
      [next[0][0], next[0][1]],
      [next[1][0], next[1][1]],
      [next[2][0], next[2][1]],
      [next[3][0], next[3][1]],
    ];
  }
  const safeAlpha = Math.max(0.05, Math.min(1, alpha));
  // Adaptively snap faster when user pans suddenly to a different page
  const jump = computeQuadMaxCornerDelta(prev, next);
  const effAlpha = jump > 0.2 ? Math.max(safeAlpha, 0.72) : safeAlpha;

  const lerp = (p0: Point2D, p1: Point2D): Point2D => [
    clamp01(p0[0] + (p1[0] - p0[0]) * effAlpha),
    clamp01(p0[1] + (p1[1] - p0[1]) * effAlpha),
  ];

  return [
    lerp(prev[0], next[0]),
    lerp(prev[1], next[1]),
    lerp(prev[2], next[2]),
    lerp(prev[3], next[3]),
  ];
}

/**
 * Expands each corner outward along its two incident edge directions by `padRatio`
 * (default 1.8%) and clamps strictly to [0, 1] so edge problem numbers are never clipped.
 */
export function expandQuadOutward(quad: Quad4, padRatio = 0.018): Quad4 {
  const safePad = Math.max(0, Math.min(0.15, padRatio));
  if (safePad === 0) {
    return [
      [clamp01(quad[0][0]), clamp01(quad[0][1])],
      [clamp01(quad[1][0]), clamp01(quad[1][1])],
      [clamp01(quad[2][0]), clamp01(quad[2][1])],
      [clamp01(quad[3][0]), clamp01(quad[3][1])],
    ];
  }

  const [tl, tr, br, bl] = quad;
  const expandCorner = (c: Point2D, adjA: Point2D, adjB: Point2D): Point2D => [
    clamp01(c[0] + (c[0] - adjA[0]) * safePad + (c[0] - adjB[0]) * safePad),
    clamp01(c[1] + (c[1] - adjA[1]) * safePad + (c[1] - adjB[1]) * safePad),
  ];

  return [
    expandCorner(tl, tr, bl),
    expandCorner(tr, tl, br),
    expandCorner(br, tr, bl),
    expandCorner(bl, tl, br),
  ];
}

/**
 * Maps a normalized point [nx, ny] in video coordinates [0, 1] to pixel coordinates [vx, vy]
 * on a viewport rendering `<video style={{ objectFit: 'cover', objectPosition: '50% 50%' }}>`.
 */
export function mapVideoNormalizedPointToCoverViewport(
  pt: Point2D,
  videoW: number,
  videoH: number,
  viewW: number,
  viewH: number
): Point2D {
  if (videoW <= 0 || videoH <= 0 || viewW <= 0 || viewH <= 0) {
    return [pt[0] * Math.max(0, viewW), pt[1] * Math.max(0, viewH)];
  }
  const scale = Math.max(viewW / videoW, viewH / videoH);
  const renderedW = videoW * scale;
  const renderedH = videoH * scale;
  const offsetX = (viewW - renderedW) * 0.5;
  const offsetY = (viewH - renderedH) * 0.5;
  return [pt[0] * renderedW + offsetX, pt[1] * renderedH + offsetY];
}

/* ============================================================================
 * 5. Exact 3x3 Homography Solver & Bilinear Perspective Warper (Pure TS)
 * ============================================================================ */

/**
 * Solves the 3x3 projective homography H (with H[8] = 1) mapping `srcPts[i] -> dstPts[i]`
 * via 8x8 partial-pivoting Gaussian elimination. Returns null if points are degenerate.
 */
export function solveHomography3x3(srcPts: Quad4, dstPts: Quad4): Float64Array | null {
  // 8 rows x 9 cols augmented matrix [A | b]
  const A = new Float64Array(8 * 9);

  for (let i = 0; i < 4; i += 1) {
    const x = srcPts[i][0];
    const y = srcPts[i][1];
    const u = dstPts[i][0];
    const v = dstPts[i][1];

    const r1 = (2 * i) * 9;
    A[r1 + 0] = x;
    A[r1 + 1] = y;
    A[r1 + 2] = 1;
    A[r1 + 3] = 0;
    A[r1 + 4] = 0;
    A[r1 + 5] = 0;
    A[r1 + 6] = -u * x;
    A[r1 + 7] = -u * y;
    A[r1 + 8] = u;

    const r2 = (2 * i + 1) * 9;
    A[r2 + 0] = 0;
    A[r2 + 1] = 0;
    A[r2 + 2] = 0;
    A[r2 + 3] = x;
    A[r2 + 4] = y;
    A[r2 + 5] = 1;
    A[r2 + 6] = -v * x;
    A[r2 + 7] = -v * y;
    A[r2 + 8] = v;
  }

  // Forward elimination with partial pivoting
  for (let col = 0; col < 8; col += 1) {
    let pivotRow = col;
    let pivotAbs = Math.abs(A[col * 9 + col]);
    for (let row = col + 1; row < 8; row += 1) {
      const valAbs = Math.abs(A[row * 9 + col]);
      if (valAbs > pivotAbs) {
        pivotAbs = valAbs;
        pivotRow = row;
      }
    }
    if (pivotAbs < 1e-12 || !Number.isFinite(pivotAbs)) {
      return null;
    }

    if (pivotRow !== col) {
      for (let k = col; k < 9; k += 1) {
        const tmp = A[col * 9 + k];
        A[col * 9 + k] = A[pivotRow * 9 + k];
        A[pivotRow * 9 + k] = tmp;
      }
    }

    const pivotVal = A[col * 9 + col];
    for (let row = col + 1; row < 8; row += 1) {
      const factor = A[row * 9 + col] / pivotVal;
      if (factor === 0) continue;
      A[row * 9 + col] = 0;
      for (let k = col + 1; k < 9; k += 1) {
        A[row * 9 + k] -= factor * A[col * 9 + k];
      }
    }
  }

  // Back substitution
  const h = new Float64Array(9);
  h[8] = 1;
  for (let row = 7; row >= 0; row -= 1) {
    let sum = A[row * 9 + 8];
    for (let k = row + 1; k < 8; k += 1) {
      sum -= A[row * 9 + k] * h[k];
    }
    const diag = A[row * 9 + row];
    if (Math.abs(diag) < 1e-12) return null;
    h[row] = sum / diag;
    if (!Number.isFinite(h[row])) return null;
  }

  return h;
}

/**
 * Perspective-warps `srcRgba` (srcW x srcH) from normalized clockwise `quadNorm` into a crisp,
 * aspect-accurate upright rectangle with bilinear interpolation.
 */
export function warpPerspectiveRgba(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  quadNorm: Quad4,
  maxSide = 1280,
  padRatio = 0.018
): WarpedRgbaResult | null {
  const sw = Math.floor(srcW);
  const sh = Math.floor(srcH);
  if (sw < 4 || sh < 4 || srcRgba.length < sw * sh * 4) return null;

  const expanded = expandQuadOutward(quadNorm, padRatio);
  const srcQuad: Quad4 = [
    [expanded[0][0] * (sw - 1), expanded[0][1] * (sh - 1)],
    [expanded[1][0] * (sw - 1), expanded[1][1] * (sh - 1)],
    [expanded[2][0] * (sw - 1), expanded[2][1] * (sh - 1)],
    [expanded[3][0] * (sw - 1), expanded[3][1] * (sh - 1)],
  ];

  const topW = Math.hypot(srcQuad[1][0] - srcQuad[0][0], srcQuad[1][1] - srcQuad[0][1]);
  const botW = Math.hypot(srcQuad[2][0] - srcQuad[3][0], srcQuad[2][1] - srcQuad[3][1]);
  const leftH = Math.hypot(srcQuad[3][0] - srcQuad[0][0], srcQuad[3][1] - srcQuad[0][1]);
  const rightH = Math.hypot(srcQuad[2][0] - srcQuad[1][0], srcQuad[2][1] - srcQuad[1][1]);

  const natW = Math.max(topW, botW);
  const natH = Math.max(leftH, rightH);
  if (natW < 8 || natH < 8) return null;

  const safeMax = Math.max(64, Math.floor(maxSide));
  const longEdge = Math.max(natW, natH);
  const scale = longEdge > safeMax ? safeMax / longEdge : 1;
  const dstW = Math.max(2, Math.round(natW * scale));
  const dstH = Math.max(2, Math.round(natH * scale));

  const dstQuad: Quad4 = [
    [0, 0],
    [dstW - 1, 0],
    [dstW - 1, dstH - 1],
    [0, dstH - 1],
  ];

  // Inverse mapping: dst pixel -> src pixel (zero holes!)
  const Hinv = solveHomography3x3(dstQuad, srcQuad);
  if (!Hinv) return null;

  const h0 = Hinv[0];
  const h1 = Hinv[1];
  const h2 = Hinv[2];
  const h3 = Hinv[3];
  const h4 = Hinv[4];
  const h5 = Hinv[5];
  const h6 = Hinv[6];
  const h7 = Hinv[7];

  const dstRgba = new Uint8ClampedArray(dstW * dstH * 4);
  const maxSrcX = sw - 1;
  const maxSrcY = sh - 1;

  for (let dy = 0; dy < dstH; dy += 1) {
    let numX = h1 * dy + h2;
    let numY = h4 * dy + h5;
    let denom = h7 * dy + 1;
    let dstOff = dy * dstW * 4;

    for (let dx = 0; dx < dstW; dx += 1) {
      const invW = Math.abs(denom) > 1e-10 ? 1 / denom : 0;
      const sx = numX * invW;
      const sy = numY * invW;

      if (sx < 0 || sy < 0 || sx > maxSrcX || sy > maxSrcY) {
        dstRgba[dstOff] = 255;
        dstRgba[dstOff + 1] = 255;
        dstRgba[dstOff + 2] = 255;
        dstRgba[dstOff + 3] = 255;
      } else {
        const x0 = Math.floor(sx);
        const y0 = Math.floor(sy);
        const x1 = x0 < maxSrcX ? x0 + 1 : maxSrcX;
        const y1 = y0 < maxSrcY ? y0 + 1 : maxSrcY;
        const fx = sx - x0;
        const fy = sy - y0;
        const ix = 1 - fx;
        const iy = 1 - fy;

        const w00 = ix * iy;
        const w10 = fx * iy;
        const w01 = ix * fy;
        const w11 = fx * fy;

        const p00 = (y0 * sw + x0) * 4;
        const p10 = (y0 * sw + x1) * 4;
        const p01 = (y1 * sw + x0) * 4;
        const p11 = (y1 * sw + x1) * 4;

        dstRgba[dstOff] = Math.round(
          srcRgba[p00] * w00 + srcRgba[p10] * w10 + srcRgba[p01] * w01 + srcRgba[p11] * w11
        );
        dstRgba[dstOff + 1] = Math.round(
          srcRgba[p00 + 1] * w00 +
            srcRgba[p10 + 1] * w10 +
            srcRgba[p01 + 1] * w01 +
            srcRgba[p11 + 1] * w11
        );
        dstRgba[dstOff + 2] = Math.round(
          srcRgba[p00 + 2] * w00 +
            srcRgba[p10 + 2] * w10 +
            srcRgba[p01 + 2] * w01 +
            srcRgba[p11 + 2] * w11
        );
        dstRgba[dstOff + 3] = 255;
      }

      numX += h0;
      numY += h3;
      denom += h6;
      dstOff += 4;
    }
  }

  return { rgba: dstRgba, width: dstW, height: dstH };
}

/**
 * Grabs the live high-res WebRTC `<video>` frame, perspective-warps it along `quadNorm`
 * on an offscreen `<canvas>`, and returns both:
 * - `warpedDataUrl` (<=maxSide @ quality, default 1280px @ 0.84) for instant pop-out preview & upload
 * - `originalDataUrl` (<=1280px @ 0.78) for side-by-side "对比原图" comparison
 */
export function warpVideoFrameByQuad(
  video: HTMLVideoElement,
  quadNorm: Quad4,
  maxSide = 1280,
  quality = 0.84
): WarpedVideoFrameResult | null {
  if (!video) return null;
  if (typeof video.readyState === 'number' && video.readyState < 2) return null;
  const vw = Math.floor(video.videoWidth || 0);
  const vh = Math.floor(video.videoHeight || 0);
  if (vw <= 0 || vh <= 0) return null;
  if (typeof document === 'undefined') return null;

  // Capture at up to 1920px long edge so even a page occupying ~40% of the wide camera frame
  // has ample pixels for a sharp perspective-rectified output
  const srcLong = Math.max(vw, vh);
  const capScale = srcLong > 1920 ? 1920 / srcLong : 1;
  const capW = Math.max(16, Math.round(vw * capScale));
  const capH = Math.max(16, Math.round(vh * capScale));

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = capW;
  srcCanvas.height = capH;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) return null;

  srcCtx.fillStyle = '#ffffff';
  srcCtx.fillRect(0, 0, capW, capH);
  srcCtx.drawImage(video, 0, 0, vw, vh, 0, 0, capW, capH);

  const srcImageData = srcCtx.getImageData(0, 0, capW, capH);
  const warped = warpPerspectiveRgba(srcImageData.data, capW, capH, quadNorm, maxSide, 0.018);
  if (!warped) return null;

  // Produce warped rectified JPEG
  const outCanvas = document.createElement('canvas');
  outCanvas.width = warped.width;
  outCanvas.height = warped.height;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return null;

  const outImgData = outCtx.createImageData(warped.width, warped.height);
  outImgData.data.set(warped.rgba);
  outCtx.putImageData(outImgData, 0, 0);
  const warpedDataUrl = outCanvas.toDataURL('image/jpeg', quality);

  // Produce full uncropped original frame (<=1280px @ 0.78) for "对比原图"
  const origScale = capW > 1280 || capH > 1280 ? 1280 / Math.max(capW, capH) : 1;
  let originalDataUrl: string;
  if (origScale < 1) {
    const origCanvas = document.createElement('canvas');
    origCanvas.width = Math.max(1, Math.round(capW * origScale));
    origCanvas.height = Math.max(1, Math.round(capH * origScale));
    const origCtx = origCanvas.getContext('2d');
    if (origCtx) {
      origCtx.drawImage(srcCanvas, 0, 0, capW, capH, 0, 0, origCanvas.width, origCanvas.height);
      originalDataUrl = origCanvas.toDataURL('image/jpeg', 0.78);
    } else {
      originalDataUrl = srcCanvas.toDataURL('image/jpeg', 0.78);
    }
  } else {
    originalDataUrl = srcCanvas.toDataURL('image/jpeg', 0.78);
  }

  return {
    warpedDataUrl,
    originalDataUrl,
    width: warped.width,
    height: warped.height,
  };
}

/**
 * Loads an image URL (data URL, blob URL, or same-origin URL) onto an offscreen canvas and
 * perspective-warps it along the user-confirmed normalized clockwise `quadNorm` via `warpPerspectiveRgba`.
 * Defaults to `padRatio = 0` so user-placed corners are respected accurately with zero unintended crop drift.
 */
export async function warpImageUrlByQuad(
  imageUrl: string,
  quadNorm: Quad4,
  maxSide = 1280,
  quality = 0.84,
  padRatio = 0
): Promise<WarpedImageUrlResult | null> {
  if (!imageUrl || typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }

  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = imageUrl;
  });

  if (!img) return null;
  const srcW = Math.floor(img.naturalWidth || img.width || 0);
  const srcH = Math.floor(img.naturalHeight || img.height || 0);
  if (srcW < 4 || srcH < 4) return null;

  // Cap offscreen source canvas to 1920px long edge so mobile warping finishes in ~20-35ms
  const srcLong = Math.max(srcW, srcH);
  const capScale = srcLong > 1920 ? 1920 / srcLong : 1;
  const capW = Math.max(8, Math.round(srcW * capScale));
  const capH = Math.max(8, Math.round(srcH * capScale));

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = capW;
  srcCanvas.height = capH;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  if (!srcCtx) return null;

  srcCtx.fillStyle = '#ffffff';
  srcCtx.fillRect(0, 0, capW, capH);
  srcCtx.drawImage(img, 0, 0, srcW, srcH, 0, 0, capW, capH);

  let srcImageData: ImageData;
  try {
    srcImageData = srcCtx.getImageData(0, 0, capW, capH);
  } catch {
    return null;
  }

  const orderedQuad = orderQuadClockwise(quadNorm);
  const warped = warpPerspectiveRgba(
    srcImageData.data,
    capW,
    capH,
    orderedQuad,
    maxSide,
    padRatio
  );
  if (!warped) return null;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = warped.width;
  outCanvas.height = warped.height;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) return null;

  const outImgData = outCtx.createImageData(warped.width, warped.height);
  outImgData.data.set(warped.rgba);
  outCtx.putImageData(outImgData, 0, 0);

  return {
    warpedDataUrl: outCanvas.toDataURL('image/jpeg', quality),
    width: warped.width,
    height: warped.height,
  };
}
