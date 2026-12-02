import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createHeadlessCanvasContext, renderThreeZoneScene } from './layoutEngine';
import {
  type RenderEnv,
  type ZoneRect,
  computeSectorInterlockGeometry,
  detectBBoxCollisions,
  detectOutOfBounds,
  rotatePoint2D,
} from './primitivesD';
import { SAMPLE_SOL_BAGS_D, SAMPLES_D } from './samplesD';
import { validateDirectorJsonAgainstSol } from './solBinding';
import type { PrimitiveSampleDescriptor } from './types';

interface ScreenTextRect {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface MockCanvasRecorder {
  ctx: CanvasRenderingContext2D;
  ops: string[];
  fontsUsed: string[];
  textsDrawn: { text: string; x: number; y: number }[];
  textRects: ScreenTextRect[];
  screenPoints: { x: number; y: number }[];
  resetLogs: () => void;
}

function createMockCanvas2D(): MockCanvasRecorder {
  let ops: string[] = [];
  let fontsUsed: string[] = [];
  let textsDrawn: { text: string; x: number; y: number }[] = [];
  let textRects: ScreenTextRect[] = [];
  let screenPoints: { x: number; y: number }[] = [];

  let curFont = '12px sans-serif';
  let curFill = '#000000';
  let curStroke = '#000000';
  let curLineWidth = 1;
  let curAlpha = 1;
  let curAlign: CanvasTextAlign = 'start';
  let curBaseline: CanvasTextBaseline = 'alphabetic';
  // 2D 仿射矩阵 [a, b, c, d, e, f]: x' = a*x + c*y + e, y' = b*x + d*y + f
  let curMat: [number, number, number, number, number, number] = [1, 0, 0, 1, 0, 0];
  const stateStack: Array<{
    font: string;
    fill: string;
    stroke: string;
    lw: number;
    alpha: number;
    align: CanvasTextAlign;
    base: CanvasTextBaseline;
    mat: [number, number, number, number, number, number];
  }> = [];

  const parseFontPx = (fontStr: string): number => {
    const m = fontStr.match(/(\d+(?:\.\d+)?)px/);
    return m ? parseFloat(m[1]) : 12;
  };

  const toScreen = (x: number, y: number): { x: number; y: number } => ({
    x: curMat[0] * x + curMat[2] * y + curMat[4],
    y: curMat[1] * x + curMat[3] * y + curMat[5],
  });

  const estWidth = (text: string, px: number): number => {
    let w = 0;
    for (let i = 0; i < text.length; i++) {
      w += text.charCodeAt(i) > 255 ? px * 1.02 : px * 0.6;
    }
    return w;
  };

  const mockObj: Record<string, unknown> = {
    save() {
      stateStack.push({
        font: curFont,
        fill: curFill,
        stroke: curStroke,
        lw: curLineWidth,
        alpha: curAlpha,
        align: curAlign,
        base: curBaseline,
        mat: [...curMat],
      });
      ops.push('save');
    },
    restore() {
      const st = stateStack.pop();
      if (st) {
        curFont = st.font;
        curFill = st.fill;
        curStroke = st.stroke;
        curLineWidth = st.lw;
        curAlpha = st.alpha;
        curAlign = st.align;
        curBaseline = st.base;
        curMat = st.mat;
      }
      ops.push('restore');
    },
    beginPath() {
      ops.push('beginPath');
    },
    closePath() {
      ops.push('closePath');
    },
    moveTo(x: number, y: number) {
      screenPoints.push(toScreen(x, y));
      ops.push(`moveTo(${x.toFixed(2)},${y.toFixed(2)})`);
    },
    lineTo(x: number, y: number) {
      screenPoints.push(toScreen(x, y));
      ops.push(`lineTo(${x.toFixed(2)},${y.toFixed(2)})`);
    },
    arcTo(x1: number, y1: number, x2: number, y2: number, r: number) {
      ops.push(`arcTo(${x1.toFixed(1)},${y1.toFixed(1)},${x2.toFixed(1)},${y2.toFixed(1)},${r.toFixed(1)})`);
    },
    arc(x: number, y: number, r: number, a0: number, a1: number, ccw?: boolean) {
      ops.push(`arc(${x.toFixed(2)},${y.toFixed(2)},${r.toFixed(2)},${a0.toFixed(3)},${a1.toFixed(3)},${!!ccw})`);
    },
    ellipse(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number, ccw?: boolean) {
      ops.push(`ellipse(${x.toFixed(2)},${y.toFixed(2)},${rx.toFixed(2)},${ry.toFixed(2)},${rot.toFixed(2)},${a0.toFixed(2)},${a1.toFixed(2)},${!!ccw})`);
    },
    quadraticCurveTo(cx: number, cy: number, x: number, y: number) {
      screenPoints.push(toScreen(x, y));
      ops.push(`quad(${cx.toFixed(2)},${cy.toFixed(2)},${x.toFixed(2)},${y.toFixed(2)})`);
    },
    bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number) {
      ops.push(`bezier(${c1x.toFixed(1)},${c1y.toFixed(1)},${c2x.toFixed(1)},${c2y.toFixed(1)},${x.toFixed(1)},${y.toFixed(1)})`);
    },
    fill() {
      ops.push(`fill(${curFill}@${curAlpha.toFixed(2)})`);
    },
    stroke() {
      ops.push(`stroke(${curStroke},${curLineWidth.toFixed(1)}@${curAlpha.toFixed(2)})`);
    },
    clip() {
      ops.push('clip');
    },
    fillRect(x: number, y: number, w: number, h: number) {
      screenPoints.push(toScreen(x, y), toScreen(x + w, y + h));
      ops.push(`fillRect(${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)})`);
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      screenPoints.push(toScreen(x, y), toScreen(x + w, y + h));
      ops.push(`strokeRect(${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)})`);
    },
    clearRect(x: number, y: number, w: number, h: number) {
      ops.push(`clearRect(${x},${y},${w},${h})`);
    },
    setLineDash(segments: number[]) {
      ops.push(`dash([${segments.join(',')}])`);
    },
    translate(x: number, y: number) {
      curMat = [
        curMat[0],
        curMat[1],
        curMat[2],
        curMat[3],
        curMat[0] * x + curMat[2] * y + curMat[4],
        curMat[1] * x + curMat[3] * y + curMat[5],
      ];
      ops.push(`translate(${x.toFixed(2)},${y.toFixed(2)})`);
    },
    rotate(rad: number) {
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const [a, b, c, d, e, f] = curMat;
      curMat = [
        a * cos + c * sin,
        b * cos + d * sin,
        -a * sin + c * cos,
        -b * sin + d * cos,
        e,
        f,
      ];
      ops.push(`rotate(${rad.toFixed(4)})`);
    },
    scale(sx: number, sy: number) {
      curMat = [curMat[0] * sx, curMat[1] * sx, curMat[2] * sy, curMat[3] * sy, curMat[4], curMat[5]];
      ops.push(`scale(${sx.toFixed(2)},${sy.toFixed(2)})`);
    },
    fillText(text: string, x: number, y: number) {
      const px = parseFontPx(curFont);
      const w = estWidth(text, px);
      const sp = toScreen(x, y);
      let leftX = sp.x;
      if (curAlign === 'center') leftX = sp.x - w / 2;
      else if (curAlign === 'right' || curAlign === 'end') leftX = sp.x - w;
      let topY = sp.y - px;
      if (curBaseline === 'top' || curBaseline === 'hanging') topY = sp.y;
      else if (curBaseline === 'middle') topY = sp.y - px / 2;
      else if (curBaseline === 'bottom') topY = sp.y - px;
      textRects.push({ text, x: leftX, y: topY, w, h: px });
      textsDrawn.push({ text, x, y });
      ops.push(`fillText("${text}",${x.toFixed(1)},${y.toFixed(1)})`);
    },
    measureText(text: string): TextMetrics {
      const px = parseFontPx(curFont);
      return { width: estWidth(text, px) } as TextMetrics;
    },
  };

  Object.defineProperties(mockObj, {
    font: {
      get: () => curFont,
      set: (v: string) => {
        curFont = v;
        fontsUsed.push(v);
      },
    },
    fillStyle: {
      get: () => curFill,
      set: (v: string) => {
        curFill = String(v);
      },
    },
    strokeStyle: {
      get: () => curStroke,
      set: (v: string) => {
        curStroke = String(v);
      },
    },
    lineWidth: {
      get: () => curLineWidth,
      set: (v: number) => {
        curLineWidth = Number(v);
      },
    },
    globalAlpha: {
      get: () => curAlpha,
      set: (v: number) => {
        curAlpha = Number(v);
      },
    },
    textAlign: {
      get: () => curAlign,
      set: (v: CanvasTextAlign) => {
        curAlign = v;
      },
    },
    textBaseline: {
      get: () => curBaseline,
      set: (v: CanvasTextBaseline) => {
        curBaseline = v;
      },
    },
  });

  return {
    ctx: mockObj as unknown as CanvasRenderingContext2D,
    get ops() {
      return ops;
    },
    get fontsUsed() {
      return fontsUsed;
    },
    get textsDrawn() {
      return textsDrawn;
    },
    get textRects() {
      return textRects;
    },
    get screenPoints() {
      return screenPoints;
    },
    resetLogs() {
      ops = [];
      fontsUsed = [];
      textsDrawn = [];
      textRects = [];
      screenPoints = [];
      curMat = [1, 0, 0, 1, 0, 0];
    },
  };
}

describe('CreativeSDK Engineer D — 图形与几何 6 图元 / 10 子模式全面验收', () => {
  it('1. 反模板静态扫描：primitivesD.ts 严禁出现具体应用题故事词汇（0 命中）', () => {
    const dir = resolve(__dirname);
    const primSource = readFileSync(resolve(dir, 'primitivesD.ts'), 'utf8');

    const forbiddenPatterns = [
      /chicken/i,
      /rabbit/i,
      /treePlant/i,
      /treasure/i,
      /frog/i,
      /shuttlecock/i,
      /jumpRope/i,
      /watermelon/i,
      /\bcake\b/i,
      /\bcandy\b/i,
      /\bmonkey\b/i,
      /xiaoming/i,
      /xiaohong/i,
      /boatRiver/i,
      /\bhat\b/i,
      /\bpants\b/i,
      /鸡兔/,
      /植树/,
      /宝藏/,
      /青蛙/,
      /帽子/,
      /裤子/,
      /跳绳/,
      /踢毽/,
      /西瓜/,
      /蛋糕/,
      /小明/,
      /小红/,
      /矿泉水/,
      /糖果/,
      /猴子/,
    ];

    for (const pat of forbiddenPatterns) {
      expect(primSource).not.toMatch(pat);
    }
  });

  it('2. SAMPLES_D 导出契约、三段式 $sol.entities.* 校验与 Zone C 未解锁行防剧透检查', () => {
    expect(SAMPLES_D).toHaveLength(6);
    expect(SAMPLES_D.map((s) => ({ id: s.id, orderNo: s.orderNo }))).toEqual([
      { id: 'solid_cross_section', orderNo: 20 },
      { id: 'protractor_angle', orderNo: 21 },
      { id: 'polygon_area_derive', orderNo: 22 },
      { id: 'circle_sector_rect', orderNo: 23 },
      { id: 'volume_water_displace', orderNo: 24 },
      { id: 'symmetry_and_translate', orderNo: 25 },
    ]);

    let totalSubModes = 0;
    for (const sample of SAMPLES_D) {
      expect(sample.domain).toBe('图形与几何');
      expect(sample.topicsCovered.length).toBeGreaterThanOrEqual(3);
      const subModes = sample.subModes ?? [];
      expect(subModes.length).toBeGreaterThanOrEqual(1);
      totalSubModes += subModes.length;

      for (const sm of subModes) {
        const bagKey = `${sample.id}:${sm.key}`;
        const bag = SAMPLE_SOL_BAGS_D[bagKey];
        expect(bag, `Missing SolTruthBag for ${bagKey}`).toBeDefined();

        for (const stress of [false, true]) {
          const meta = sample.getSceneMeta(stress, sm.key);
          expect(meta.knownPills.length).toBeGreaterThanOrEqual(2);
          expect(meta.formulas.length).toBeGreaterThanOrEqual(2);
          expect(meta.spokenCaptionAt(0).length).toBeGreaterThan(4);
          expect(meta.spokenCaptionAt(3000).length).toBeGreaterThan(4);
          expect(meta.spokenCaptionAt(6000).length).toBeGreaterThan(4);
          expect(meta.actionCaptionAt(2800)).toContain('renderAt(2800ms)');

          // 三段式 $sol.entities.* 绑定校验
          expect(() => JSON.parse(meta.sampleDirectorJson)).not.toThrow();
          const allSolRefs = meta.sampleDirectorJson.match(/\$sol\.[a-zA-Z0-9_.]+/g) ?? [];
          expect(allSolRefs.length).toBeGreaterThanOrEqual(3);
          for (const ref of allSolRefs) {
            expect(ref).toMatch(/^\$sol\.entities\.[a-zA-Z0-9_]+$/);
          }
          const validation = validateDirectorJsonAgainstSol(meta.sampleDirectorJson, bag);
          expect(validation.valid, `${bagKey}: ${validation.errors.join('; ')}`).toBe(true);

          // Zone C 未解锁行防剧透护栏：所有行 prefix 严禁包含数字（答案数字只能放在 pill token 中）
          for (const row of meta.formulas) {
            expect(row.prefix).not.toMatch(/\d/);
            const hasPillAnswer = row.tokens.some((t) => Boolean(t.pill));
            expect(hasPillAnswer).toBe(true);
          }
        }
      }
    }

    expect(totalSubModes).toBe(10);
  });

  it('3. 图形与几何关键教学不变量：截面标注、三角形180°旋转、12扇形咬合、排水法与倒水3次', () => {
    const rec = createMockCanvas2D();
    const zoneB: ZoneRect = { x: 8, y: 96, w: 356, h: 210 };

    // 3a. 锯木增面在拉开后同时渲染 +截面① 与 +截面②
    const cutSample = SAMPLES_D.find((s) => s.id === 'solid_cross_section')!;
    rec.resetLogs();
    cutSample.renderZoneB({
      ctx: rec.ctx,
      zoneB,
      timeMs: 5200,
      durationMs: 6000,
      stressMode: false,
      showBBox: false,
      subMode: 'cut_add_faces',
    });
    const cutTexts = rec.textsDrawn.map((t) => t.text).join(' | ');
    expect(cutTexts).toContain('+截面①');
    expect(cutTexts).toContain('+截面②');

    // 3b. 量角器最终显示 65° 与 锐角
    const angleSample = SAMPLES_D.find((s) => s.id === 'protractor_angle')!;
    rec.resetLogs();
    angleSample.renderZoneB({
      ctx: rec.ctx,
      zoneB,
      timeMs: 5600,
      durationMs: 6000,
      stressMode: false,
      showBBox: false,
      subMode: 'acute_65_measure',
    });
    const angleTexts = rec.textsDrawn.map((t) => t.text).join(' | ');
    expect(angleTexts).toContain('65°');
    expect(angleTexts).toContain('锐角');

    // 3c. 三角形绕斜边 AC 中点 M 旋转 180° 后的顶点精确拼成平行四边形 (B' = A + C - B)
    const A: [number, number] = [140, 120];
    const B: [number, number] = [100, 200];
    const C: [number, number] = [220, 200];
    const M: [number, number] = [(A[0] + C[0]) / 2, (A[1] + C[1]) / 2];
    const rotB = rotatePoint2D(B[0], B[1], M[0], M[1], Math.PI);
    const rotA = rotatePoint2D(A[0], A[1], M[0], M[1], Math.PI);
    const rotC = rotatePoint2D(C[0], C[1], M[0], M[1], Math.PI);
    expect(rotB[0]).toBeCloseTo(A[0] + C[0] - B[0], 6); // 260
    expect(rotB[1]).toBeCloseTo(A[1] + C[1] - B[1], 6); // 120
    expect(rotA[0]).toBeCloseTo(C[0], 6);
    expect(rotA[1]).toBeCloseTo(C[1], 6);
    expect(rotC[0]).toBeCloseTo(A[0], 6);
    expect(rotC[1]).toBeCloseTo(A[1], 6);

    // 3d. 12 等份扇形展开咬合几何：单齿角 = 30°，6.5 个弦宽紧贴 πr ≈ 3.1416r
    const geo = computeSectorInterlockGeometry(100, 12);
    expect(geo.sectorAngleRad).toBeCloseTo(Math.PI / 6, 6);
    expect(geo.approxRectWidth / 100).toBeGreaterThan(3.1);
    expect(geo.approxRectWidth / 100).toBeLessThan(3.4);

    // 3e. 圆锥倒水 3 次在不同时间段精确推进第 1/2/3 次
    const volSample = SAMPLES_D.find((s) => s.id === 'volume_water_displace')!;
    for (const [ms, expectedStep] of [
      [1500, '第 1/3 次倾倒'],
      [3000, '第 2/3 次倾倒'],
      [4800, '第 3/3 次倾倒'],
    ] as const) {
      rec.resetLogs();
      volSample.renderZoneB({
        ctx: rec.ctx,
        zoneB,
        timeMs: ms,
        durationMs: 6000,
        stressMode: false,
        showBBox: false,
        subMode: 'cone_to_cylinder',
      });
      const pourTexts = rec.textsDrawn.map((t) => t.text).join(' | ');
      expect(pourTexts).toContain(expectedStep);
    }

    // 3f. 方格平移在最终阶段显示 5 次跳步与防空隙陷阱标注
    const symSample = SAMPLES_D.find((s) => s.id === 'symmetry_and_translate')!;
    rec.resetLogs();
    symSample.renderZoneB({
      ctx: rec.ctx,
      zoneB,
      timeMs: 5700,
      durationMs: 6000,
      stressMode: false,
      showBBox: false,
      subMode: 'grid_translate',
    });
    const transTexts = rec.textsDrawn.map((t) => t.text).join(' | ');
    expect(transTexts).toContain('空隙3≠5');
    expect(transTexts).toContain('5');
  });

  it('4. 乱序时间轴拖拽 Seek 纯函数确定性：任意跳转回到同一毫秒，像素指令流与 BBox 完全一致', () => {
    const zoneB: ZoneRect = { x: 8, y: 92, w: 356, h: 216 };
    const targetMs = 3180;

    for (const sample of SAMPLES_D) {
      for (const sm of sample.subModes ?? []) {
        const recDirect = createMockCanvas2D();
        const boxesDirect = sample.renderZoneB({
          ctx: recDirect.ctx,
          zoneB,
          timeMs: targetMs,
          durationMs: 6000,
          stressMode: true,
          showBBox: true,
          subMode: sm.key,
        });

        const recScrubbed = createMockCanvas2D();
        for (const scrubT of [0, 5950, 420, 4880, 1290, 6000, 150]) {
          sample.renderZoneB({
            ctx: recScrubbed.ctx,
            zoneB,
            timeMs: scrubT,
            durationMs: 6000,
            stressMode: true,
            showBBox: true,
            subMode: sm.key,
          });
        }
        recScrubbed.resetLogs();
        const boxesAfterScrub = sample.renderZoneB({
          ctx: recScrubbed.ctx,
          zoneB,
          timeMs: targetMs,
          durationMs: 6000,
          stressMode: true,
          showBBox: true,
          subMode: sm.key,
        });

        expect(boxesAfterScrub).toEqual(boxesDirect);
        expect(recScrubbed.ops).toEqual(recDirect.ops);
      }
    }
  });

  it('5. 全矩阵 Zone B 防碰撞防越界压测：10子模式 × 4宽度(324/356/370/416) × stressMode开/关 × showBBox开/关 × 9时间帧 -> Collisions=0 & OutOfBounds=0 & 字号>=12px', () => {
    const widths = [324, 356, 370, 416];
    const timePoints = [0, 600, 1500, 2400, 3200, 4100, 4900, 5600, 6000];
    const rec = createMockCanvas2D();

    let totalFramesChecked = 0;

    for (const sample of SAMPLES_D) {
      for (const sm of sample.subModes ?? []) {
        for (const w of widths) {
          for (const stressMode of [false, true]) {
            for (const showBBox of [false, true]) {
              const zoneB: ZoneRect = {
                x: 8,
                y: 96,
                w,
                h: stressMode ? 220 : 196,
              };

              for (const timeMs of timePoints) {
                rec.resetLogs();
                const env: RenderEnv = {
                  ctx: rec.ctx,
                  zoneB,
                  timeMs,
                  durationMs: 6000,
                  stressMode,
                  showBBox,
                  subMode: sm.key,
                };

                const bboxes = sample.renderZoneB(env);
                expect(bboxes.length).toBeGreaterThanOrEqual(2);

                const collisions = detectBBoxCollisions(bboxes, 0.5);
                const outOfBounds = detectOutOfBounds(bboxes, zoneB, 8, 0.5);

                if (collisions.length > 0 || outOfBounds.length > 0) {
                  throw new Error(
                    `[${sample.id}/${sm.key} w=${w} stress=${stressMode} bbox=${showBBox} t=${timeMs}ms] ` +
                      `Collisions=${JSON.stringify(collisions)} OutOfBounds=${JSON.stringify(outOfBounds)} ` +
                      `BBoxes=${JSON.stringify(bboxes)}`,
                  );
                }

                if (showBBox) {
                  const withZoneBadge = [
                    ...bboxes,
                    {
                      id: 'host-zone-badge',
                      role: 'zoneBadge' as const,
                      x: zoneB.x + 4,
                      y: zoneB.y + 2,
                      w: 118,
                      h: 16,
                    },
                  ];
                  expect(detectBBoxCollisions(withZoneBadge, 0.5)).toEqual([]);
                }

                for (const fStr of rec.fontsUsed) {
                  const m = fStr.match(/(\d+(?:\.\d+)?)px/);
                  expect(m).not.toBeNull();
                  expect(parseFloat(m![1])).toBeGreaterThanOrEqual(12);
                }

                totalFramesChecked++;
              }
            }
          }
        }
      }
    }

    expect(totalFramesChecked).toBe(10 * 4 * 2 * 2 * 9);
  });

  it('6. 完整竖屏三区（Zone A/B/C）layoutEngine 联调压测：10子模式 × 4宽度(324/356/370/416) × stressMode/showBBox 全绿零碰撞', () => {
    const widths = [324, 356, 370, 416];
    const timePoints = [0, 1800, 3200, 4800, 6000];
    let scenesChecked = 0;

    for (const sample of SAMPLES_D) {
      for (const sm of sample.subModes ?? []) {
        for (const canvasW of widths) {
          for (const stressMode of [false, true]) {
            for (const showBBox of [false, true]) {
              for (const timeMs of timePoints) {
                const canvas = createHeadlessCanvasContext(canvasW, 560);
                const result = renderThreeZoneScene({
                  ctx: canvas.ctx,
                  descriptor: sample as unknown as PrimitiveSampleDescriptor,
                  canvasW,
                  timeMs,
                  durationMs: 6000,
                  stressMode,
                  showBBox,
                  subMode: sm.key,
                });

                expect(
                  result.inspection.collisionCount,
                  `[ThreeZone ${sample.id}/${sm.key} w=${canvasW} stress=${stressMode} bbox=${showBBox} t=${timeMs}] collisions=${JSON.stringify(result.inspection.collisions)}`,
                ).toBe(0);
                expect(
                  result.inspection.outOfBoundsCount,
                  `[ThreeZone ${sample.id}/${sm.key} w=${canvasW} stress=${stressMode} bbox=${showBBox} t=${timeMs}] oob=${JSON.stringify(result.inspection.outOfBounds)}`,
                ).toBe(0);
                expect(canvas.minFontSizePx).toBeGreaterThanOrEqual(12);

                scenesChecked++;
              }
            }
          }
        }
      }
    }

    expect(scenesChecked).toBe(10 * 4 * 2 * 2 * 5);
  });

  it('7. 真实文本像素框互不重叠、全图形顶点不越出 Zone B 且 highlightGroup 双向联动有效', () => {
    const rec = createMockCanvas2D();
    const widths = [324, 416];
    const timePoints = [0, 1200, 2400, 3600, 4800, 6000];

    for (const sample of SAMPLES_D) {
      for (const sm of sample.subModes ?? []) {
        for (const w of widths) {
          const zoneB: ZoneRect = { x: 8, y: 96, w, h: 196 };
          for (const timeMs of timePoints) {
            rec.resetLogs();
            sample.renderZoneB({
              ctx: rec.ctx,
              zoneB,
              timeMs,
              durationMs: 6000,
              stressMode: false,
              showBBox: true,
              subMode: sm.key,
            });

            // 1) 所有实际绘制文字矩形必须完全落在 zoneB 内（允许 6px 内边距底线）且彼此零重叠
            for (const tr of rec.textRects) {
              expect(
                tr.x >= zoneB.x + 5 &&
                  tr.y >= zoneB.y + 5 &&
                  tr.x + tr.w <= zoneB.x + zoneB.w - 5 &&
                  tr.y + tr.h <= zoneB.y + zoneB.h - 5,
                `[${sample.id}/${sm.key} w=${w} t=${timeMs}] Text "${tr.text}" out of bounds: ${JSON.stringify(tr)} in ${JSON.stringify(zoneB)}`,
              ).toBe(true);
            }

            for (let i = 0; i < rec.textRects.length; i++) {
              for (let j = i + 1; j < rec.textRects.length; j++) {
                const a = rec.textRects[i];
                const b = rec.textRects[j];
                const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
                const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
                expect(
                  ox > 1.5 && oy > 1.5,
                  `[${sample.id}/${sm.key} w=${w} t=${timeMs}] Overlapping texts "${a.text}" & "${b.text}" (${ox.toFixed(1)}x${oy.toFixed(1)})`,
                ).toBe(false);
              }
            }

            // 2) 所有真实矢量路径点都在 zoneB 安全区域内
            for (const pt of rec.screenPoints) {
              expect(
                pt.x >= zoneB.x + 2 &&
                  pt.y >= zoneB.y + 2 &&
                  pt.x <= zoneB.x + zoneB.w - 2 &&
                  pt.y <= zoneB.y + zoneB.h - 2,
                `[${sample.id}/${sm.key} w=${w} t=${timeMs}] Vertex (${pt.x.toFixed(1)}, ${pt.y.toFixed(1)}) out of bounds ${JSON.stringify(zoneB)}`,
              ).toBe(true);
            }
          }
        }

        // 3) highlightGroup 双向联动验证：对每个子模式公式里声明的 group 传入 highlightGroup 应触发视觉指令变化
        const meta = sample.getSceneMeta(false, sm.key);
        const groups = new Set<string>();
        for (const row of meta.formulas) {
          for (const tk of row.tokens) {
            if (tk.group) groups.add(tk.group);
          }
        }
        expect(groups.size).toBeGreaterThanOrEqual(1);

        const baseZone: ZoneRect = { x: 8, y: 96, w: 356, h: 210 };
        rec.resetLogs();
        sample.renderZoneB({
          ctx: rec.ctx,
          zoneB: baseZone,
          timeMs: 1200,
          durationMs: 6000,
          stressMode: false,
          showBBox: false,
          subMode: sm.key,
        });
        const baseOps = rec.ops.slice();

        for (const grp of groups) {
          rec.resetLogs();
          sample.renderZoneB({
            ctx: rec.ctx,
            zoneB: baseZone,
            timeMs: 1200,
            durationMs: 6000,
            stressMode: false,
            showBBox: false,
            subMode: sm.key,
            highlightGroup: grp,
          });
          expect(rec.ops, `highlightGroup="${grp}" on ${sample.id}/${sm.key}`).not.toEqual(baseOps);
        }
      }
    }
  });
});
