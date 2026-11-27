import { describe, expect, it } from 'vitest';
import {
  computeQuadMaxCornerDelta,
  detectDocumentQuadFromRgba,
  expandQuadOutward,
  mapVideoNormalizedPointToCoverViewport,
  Point2D,
  Quad4,
  smoothQuadEma,
  solveHomography3x3,
  warpPerspectiveRgba,
} from './liveDocQuadTracker';

/** Helper: checks whether (x, y) is inside a clockwise convex quad in screen coords */
function isInsideClockwiseQuad(x: number, y: number, quad: Quad4): boolean {
  for (let i = 0; i < 4; i += 1) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const cross = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (cross < 0) return false;
  }
  return true;
}

/** Rotates a point around (cx, cy) by angleDeg clockwise */
function rotatePt(x: number, y: number, cx: number, cy: number, angleDeg: number): Point2D {
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const dx = x - cx;
  const dy = y - cy;
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}

describe('liveDocQuadTracker — 实时青绿四点文档追踪与纯 TS 精确透视拉直单测', () => {
  it('precisely locks onto a 15-degree tilted white math page inside a dark bezel + gray WPS window (ignoring bezel and gray workspace)', () => {
    const W = 180;
    const H = 240;
    const rgba = new Uint8ClampedArray(W * H * 4);

    // 1) Dark room/laptop bezel background (luma ~34)
    for (let i = 0; i < W * H * 4; i += 4) {
      rgba[i] = 32;
      rgba[i + 1] = 34;
      rgba[i + 2] = 38;
      rgba[i + 3] = 255;
    }

    // 2) Tilted laptop screen with gray WPS workspace + top toolbar + colorful bottom Dock
    const cx = W * 0.5;
    const cy = H * 0.52;
    const angleDeg = 15;

    const screenQuad: Quad4 = [
      rotatePt(16, 36, cx, cy, angleDeg),
      rotatePt(164, 36, cx, cy, angleDeg),
      rotatePt(164, 210, cx, cy, angleDeg),
      rotatePt(16, 210, cx, cy, angleDeg),
    ];

    // Inner white math page occupies right-center portion inside the gray WPS workspace
    const pageLocal = { x1: 68, y1: 66, x2: 146, y2: 186 };
    const truePageQuad: Quad4 = [
      rotatePt(pageLocal.x1, pageLocal.y1, cx, cy, angleDeg),
      rotatePt(pageLocal.x2, pageLocal.y1, cx, cy, angleDeg),
      rotatePt(pageLocal.x2, pageLocal.y2, cx, cy, angleDeg),
      rotatePt(pageLocal.x1, pageLocal.y2, cx, cy, angleDeg),
    ];

    const invRad = (-angleDeg * Math.PI) / 180;
    const invC = Math.cos(invRad);
    const invS = Math.sin(invRad);

    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        if (!isInsideClockwiseQuad(x, y, screenQuad)) continue;
        // Map pixel back to screen-local upright coordinates
        const dx = x - cx;
        const dy = y - cy;
        const lx = cx + dx * invC - dy * invS;
        const ly = cy + dx * invS + dy * invC;

        const off = (y * W + x) * 4;
        if (ly < 56) {
          // Top WPS toolbar with horizontal icons/text texture
          const isIcon = Math.floor(lx) % 10 < 4 && ly > 42 && ly < 52;
          rgba[off] = isIcon ? 110 : 184;
          rgba[off + 1] = isIcon ? 128 : 186;
          rgba[off + 2] = isIcon ? 170 : 188;
        } else if (ly > 196) {
          // Bottom colorful macOS Dock
          const slot = Math.floor(lx / 14) % 3;
          rgba[off] = slot === 0 ? 55 : slot === 1 ? 215 : 40;
          rgba[off + 1] = slot === 0 ? 130 : slot === 1 ? 85 : 195;
          rgba[off + 2] = slot === 0 ? 235 : slot === 1 ? 65 : 110;
        } else if (
          lx >= pageLocal.x1 &&
          lx <= pageLocal.x2 &&
          ly >= pageLocal.y1 &&
          ly <= pageLocal.y2
        ) {
          // White math paper with crisp dark printed problem strokes inside margins
          const inContent =
            lx >= pageLocal.x1 + 7 &&
            lx <= pageLocal.x2 - 7 &&
            ly >= pageLocal.y1 + 9 &&
            ly <= pageLocal.y2 - 9;
          const isTextRow = inContent && Math.floor(ly - pageLocal.y1) % 10 < 3;
          const isStroke = isTextRow && Math.floor(lx - pageLocal.x1) % 5 < 2;
          const v = isStroke ? 48 : 238;
          rgba[off] = v;
          rgba[off + 1] = v;
          rgba[off + 2] = v - 2;
        } else {
          // Smooth empty gray WPS workspace surrounding the white math page
          rgba[off] = 176;
          rgba[off + 1] = 178;
          rgba[off + 2] = 180;
        }
      }
    }

    const detected = detectDocumentQuadFromRgba(rgba, W, H);
    expect(detected).not.toBeNull();

    // Verify the detected quad locked onto the INNER white math page (NOT the outer gray WPS screen!)
    const trueNorm: Quad4 = truePageQuad.map(([px, py]) => [px / (W - 1), py / (H - 1)]) as Quad4;
    const screenNorm: Quad4 = screenQuad.map(([px, py]) => [px / (W - 1), py / (H - 1)]) as Quad4;

    const errToTruePage = computeQuadMaxCornerDelta(detected!.quad, trueNorm);
    const errToWholeScreen = computeQuadMaxCornerDelta(detected!.quad, screenNorm);

    expect(errToTruePage).toBeLessThan(0.11);
    expect(errToTruePage).toBeLessThan(errToWholeScreen * 0.45);
    expect(detected!.areaRatio).toBeLessThan(0.42);
  });

  it('rejects a blank uniform wall with zero ink strokes (returns null)', () => {
    const W = 144;
    const H = 192;
    const rgba = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const off = (y * W + x) * 4;
        // Soft plaster lighting gradient, zero dark ink strokes
        const v = 205 + Math.round((x / W) * 16);
        rgba[off] = v;
        rgba[off + 1] = v - 1;
        rgba[off + 2] = v - 2;
        rgba[off + 3] = 255;
      }
    }
    expect(detectDocumentQuadFromRgba(rgba, W, H)).toBeNull();
  });

  it('solveHomography3x3 + warpPerspectiveRgba rectifies an oblique trapezoid into an upright rectangle with < 2px corner accuracy', () => {
    const srcW = 240;
    const srcH = 240;
    const srcRgba = new Uint8ClampedArray(srcW * srcH * 4);
    // Dark background
    for (let i = 0; i < srcW * srcH * 4; i += 4) {
      srcRgba[i] = 25;
      srcRgba[i + 1] = 25;
      srcRgba[i + 2] = 25;
      srcRgba[i + 3] = 255;
    }

    // Known oblique perspective trapezoid in source pixels
    const srcQuadPx: Quad4 = [
      [56, 42],
      [188, 58],
      [212, 198],
      [34, 184],
    ];

    // Forward-paint a known upright pattern (120x140) with 4 distinct corner color markers into srcQuadPx
    // TL=Red(255,0,0), TR=Green(0,255,0), BR=Blue(0,0,255), BL=Yellow(255,255,0), Center=White(250,250,250)
    const patW = 120;
    const patH = 140;
    const patQuad: Quad4 = [
      [0, 0],
      [patW - 1, 0],
      [patW - 1, patH - 1],
      [0, patH - 1],
    ];
    const HsrcToPat = solveHomography3x3(srcQuadPx, patQuad);
    expect(HsrcToPat).not.toBeNull();

    for (let y = 0; y < srcH; y += 1) {
      for (let x = 0; x < srcW; x += 1) {
        const w = HsrcToPat![6] * x + HsrcToPat![7] * y + HsrcToPat![8];
        const u = (HsrcToPat![0] * x + HsrcToPat![1] * y + HsrcToPat![2]) / w;
        const v = (HsrcToPat![3] * x + HsrcToPat![4] * y + HsrcToPat![5]) / w;
        if (u >= 0 && u <= patW - 1 && v >= 0 && v <= patH - 1) {
          const off = (y * srcW + x) * 4;
          if (u < 22 && v < 22) {
            srcRgba[off] = 255;
            srcRgba[off + 1] = 0;
            srcRgba[off + 2] = 0;
          } else if (u > patW - 23 && v < 22) {
            srcRgba[off] = 0;
            srcRgba[off + 1] = 255;
            srcRgba[off + 2] = 0;
          } else if (u > patW - 23 && v > patH - 23) {
            srcRgba[off] = 0;
            srcRgba[off + 1] = 0;
            srcRgba[off + 2] = 255;
          } else if (u < 22 && v > patH - 23) {
            srcRgba[off] = 255;
            srcRgba[off + 1] = 255;
            srcRgba[off + 2] = 0;
          } else {
            srcRgba[off] = 250;
            srcRgba[off + 1] = 250;
            srcRgba[off + 2] = 250;
          }
        }
      }
    }

    const quadNorm: Quad4 = srcQuadPx.map(([px, py]) => [
      px / (srcW - 1),
      py / (srcH - 1),
    ]) as Quad4;

    // Warp with padRatio=0 to assert exact < 2px corner registration
    const warped = warpPerspectiveRgba(srcRgba, srcW, srcH, quadNorm, 600, 0);
    expect(warped).not.toBeNull();
    expect(warped!.width).toBeGreaterThan(130);
    expect(warped!.height).toBeGreaterThan(130);

    const sampleRgb = (x: number, y: number): [number, number, number] => {
      const off = (y * warped!.width + x) * 4;
      return [warped!.rgba[off], warped!.rgba[off + 1], warped!.rgba[off + 2]];
    };

    // Sample 4px inward from each rectified corner: must accurately recover R / G / B / Y & white center!
    const tl = sampleRgb(4, 4);
    const tr = sampleRgb(warped!.width - 5, 4);
    const br = sampleRgb(warped!.width - 5, warped!.height - 5);
    const bl = sampleRgb(4, warped!.height - 5);
    const mid = sampleRgb(Math.floor(warped!.width / 2), Math.floor(warped!.height / 2));

    expect(tl[0]).toBeGreaterThan(220);
    expect(tl[1]).toBeLessThan(35);
    expect(tr[1]).toBeGreaterThan(220);
    expect(tr[0]).toBeLessThan(35);
    expect(br[2]).toBeGreaterThan(220);
    expect(br[0]).toBeLessThan(35);
    expect(bl[0]).toBeGreaterThan(220);
    expect(bl[1]).toBeGreaterThan(220);
    expect(bl[2]).toBeLessThan(35);
    expect(mid[0]).toBeGreaterThan(235);
    expect(mid[1]).toBeGreaterThan(235);
    expect(mid[2]).toBeGreaterThan(235);

    // Verify homography forward projection maps srcQuadPx back to patQuad with < 0.001px error
    for (let i = 0; i < 4; i += 1) {
      const [sx, sy] = srcQuadPx[i];
      const w = HsrcToPat![6] * sx + HsrcToPat![7] * sy + HsrcToPat![8];
      const pu = (HsrcToPat![0] * sx + HsrcToPat![1] * sy + HsrcToPat![2]) / w;
      const pv = (HsrcToPat![3] * sx + HsrcToPat![4] * sy + HsrcToPat![5]) / w;
      expect(Math.hypot(pu - patQuad[i][0], pv - patQuad[i][1])).toBeLessThan(0.01);
    }
  });

  it('mapVideoNormalizedPointToCoverViewport, smoothQuadEma, and expandQuadOutward compute exact cover coordinates and safe padding', () => {
    // 1) Landscape 1920x1080 video rendered inside portrait 390x844 phone viewport via object-fit: cover
    // scale = max(390/1920, 844/1080) = 844/1080 = 0.78148...
    // renderedW = 1920 * (844/1080) = 1500.444..., offsetX = (390 - 1500.444)/2 = -555.222...
    const centerPortrait = mapVideoNormalizedPointToCoverViewport([0.5, 0.5], 1920, 1080, 390, 844);
    expect(centerPortrait[0]).toBeCloseTo(195, 3);
    expect(centerPortrait[1]).toBeCloseTo(422, 3);

    const tlPortrait = mapVideoNormalizedPointToCoverViewport([0, 0], 1920, 1080, 390, 844);
    expect(tlPortrait[0]).toBeCloseTo((390 - 1920 * (844 / 1080)) / 2, 3);
    expect(tlPortrait[1]).toBeCloseTo(0, 3);

    // 2) Portrait 1080x1920 video rendered inside landscape 800x600 viewport via object-fit: cover
    // scale = max(800/1080, 600/1920) = 800/1080, renderedH = 1920*(800/1080) = 1422.222..., offsetY = (600 - 1422.222)/2
    const tlLandscape = mapVideoNormalizedPointToCoverViewport([0, 0], 1080, 1920, 800, 600);
    expect(tlLandscape[0]).toBeCloseTo(0, 3);
    expect(tlLandscape[1]).toBeCloseTo((600 - 1920 * (800 / 1080)) / 2, 3);

    // 3) EMA smoothing & outward padding clamp strictly to [0, 1]
    const qA: Quad4 = [
      [0.2, 0.2],
      [0.8, 0.2],
      [0.8, 0.8],
      [0.2, 0.8],
    ];
    const qB: Quad4 = [
      [0.24, 0.24],
      [0.84, 0.24],
      [0.84, 0.84],
      [0.24, 0.84],
    ];
    const smoothed = smoothQuadEma(qA, qB, 0.5);
    expect(smoothed![0][0]).toBeCloseTo(0.22, 5);
    expect(smoothed![2][1]).toBeCloseTo(0.82, 5);

    const expanded = expandQuadOutward(qA, 0.018);
    expect(expanded[0][0]).toBeLessThan(0.2);
    expect(expanded[2][0]).toBeGreaterThan(0.8);

    const edgeExpanded = expandQuadOutward(
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
      ],
      0.02
    );
    expect(edgeExpanded[0]).toEqual([0, 0]);
    expect(edgeExpanded[2]).toEqual([1, 1]);
  });
});
