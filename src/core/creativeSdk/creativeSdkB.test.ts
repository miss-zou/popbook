import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  type RenderEnv,
  type ZoneRect,
  deriveOrthographicViews,
  detectBBoxCollisions,
  detectOutOfBounds,
} from './primitivesB';
import { SAMPLES_B } from './samplesB';
import {
  TIER2_DEMOS,
  buildCubeNetFaces3D,
  renderCubeNetFold3D,
  renderShadedCutPaste2D,
} from './tier2Canvas3D';

interface MockCanvasRecorder {
  ctx: CanvasRenderingContext2D;
  ops: string[];
  fontsUsed: string[];
  textsDrawn: { text: string; x: number; y: number }[];
  resetLogs: () => void;
}

function createMockCanvas2D(): MockCanvasRecorder {
  let ops: string[] = [];
  let fontsUsed: string[] = [];
  let textsDrawn: { text: string; x: number; y: number }[] = [];

  let curFont = '12px sans-serif';
  let curFill = '#000000';
  let curStroke = '#000000';
  let curLineWidth = 1;
  let curAlpha = 1;
  let curAlign: CanvasTextAlign = 'start';
  let curBaseline: CanvasTextBaseline = 'alphabetic';
  const stateStack: Array<{
    font: string;
    fill: string;
    stroke: string;
    lw: number;
    alpha: number;
    align: CanvasTextAlign;
    base: CanvasTextBaseline;
  }> = [];

  const parseFontPx = (fontStr: string): number => {
    const m = fontStr.match(/(\d+(?:\.\d+)?)px/);
    return m ? parseFloat(m[1]) : 12;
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
      ops.push(`moveTo(${x.toFixed(2)},${y.toFixed(2)})`);
    },
    lineTo(x: number, y: number) {
      ops.push(`lineTo(${x.toFixed(2)},${y.toFixed(2)})`);
    },
    arcTo(x1: number, y1: number, x2: number, y2: number, r: number) {
      ops.push(`arcTo(${x1.toFixed(1)},${y1.toFixed(1)},${x2.toFixed(1)},${y2.toFixed(1)},${r.toFixed(1)})`);
    },
    arc(x: number, y: number, r: number, a0: number, a1: number, ccw?: boolean) {
      ops.push(`arc(${x.toFixed(2)},${y.toFixed(2)},${r.toFixed(2)},${a0.toFixed(3)},${a1.toFixed(3)},${!!ccw})`);
    },
    ellipse(x: number, y: number, rx: number, ry: number, rot: number, a0: number, a1: number) {
      ops.push(`ellipse(${x.toFixed(2)},${y.toFixed(2)},${rx.toFixed(2)},${ry.toFixed(2)},${rot.toFixed(2)},${a0.toFixed(2)},${a1.toFixed(2)})`);
    },
    quadraticCurveTo(cx: number, cy: number, x: number, y: number) {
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
      ops.push(`fillRect(${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)})`);
    },
    strokeRect(x: number, y: number, w: number, h: number) {
      ops.push(`strokeRect(${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)})`);
    },
    clearRect(x: number, y: number, w: number, h: number) {
      ops.push(`clearRect(${x},${y},${w},${h})`);
    },
    setLineDash(segments: number[]) {
      ops.push(`dash([${segments.join(',')}])`);
    },
    translate(x: number, y: number) {
      ops.push(`translate(${x.toFixed(2)},${y.toFixed(2)})`);
    },
    rotate(rad: number) {
      ops.push(`rotate(${rad.toFixed(4)})`);
    },
    scale(sx: number, sy: number) {
      ops.push(`scale(${sx.toFixed(2)},${sy.toFixed(2)})`);
    },
    fillText(text: string, x: number, y: number) {
      textsDrawn.push({ text, x, y });
      ops.push(`fillText("${text}",${x.toFixed(1)},${y.toFixed(1)})`);
    },
    measureText(text: string): TextMetrics {
      const px = parseFontPx(curFont);
      let w = 0;
      for (let i = 0; i < text.length; i++) {
        w += text.charCodeAt(i) > 255 ? px : px * 0.6;
      }
      return { width: w } as TextMetrics;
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
    resetLogs() {
      ops = [];
      fontsUsed = [];
      textsDrawn = [];
    },
  };
}

describe('CreativeSDK Engineer B — 反模板红线、确定性 Seek 与全矩阵零碰撞验收', () => {
  it('1. 反模板静态扫描：primitivesB.ts 与 tier2Canvas3D.ts 严禁出现具体应用题题材标识符', () => {
    const dir = resolve(__dirname);
    const primSource = readFileSync(resolve(dir, 'primitivesB.ts'), 'utf8');
    const tier2Source = readFileSync(resolve(dir, 'tier2Canvas3D.ts'), 'utf8');

    const forbiddenPatterns = [
      /chicken/i,
      /rabbit/i,
      /treePlant/i,
      /treasure/i,
      /frog/i,
      /shuttlecock/i,
      /jumpRope/i,
      /watermelon/i,
      /xiaoming/i,
      /xiaohong/i,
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
      /小明/,
      /小红/,
      /矿泉水/,
    ];

    for (const pat of forbiddenPatterns) {
      expect(primSource).not.toMatch(pat);
      expect(tier2Source).not.toMatch(pat);
    }
  });

  it('2. SAMPLES_B 导出契约：覆盖全部 6 种指定图元、12 个子模式与 $sol 导演 JSON 绑定', () => {
    expect(SAMPLES_B).toHaveLength(6);
    expect(SAMPLES_B.map((s) => ({ id: s.id, orderNo: s.orderNo }))).toEqual([
      { id: 'number_line_shape_2d', orderNo: 4 },
      { id: 'measure_dial', orderNo: 8 },
      { id: 'chart_bar_line', orderNo: 9 },
      { id: 'relation_graph_venn', orderNo: 11 },
      { id: 'coord_grid_plane', orderNo: 12 },
      { id: 'solid_voxel_3d', orderNo: 14 },
    ]);

    for (const sample of SAMPLES_B) {
      expect(sample.subModes?.length).toBe(2);
      for (const sm of sample.subModes ?? []) {
        for (const stress of [false, true]) {
          const meta = sample.getSceneMeta(stress, sm.key);
          expect(meta.knownPills.length).toBeGreaterThanOrEqual(2);
          expect(meta.formulas.length).toBeGreaterThanOrEqual(1);
          expect(meta.spokenCaptionAt(0).length).toBeGreaterThan(4);
          expect(meta.spokenCaptionAt(3000).length).toBeGreaterThan(4);
          expect(meta.spokenCaptionAt(6000).length).toBeGreaterThan(4);
          expect(meta.actionCaptionAt(2500)).toContain('renderAt(2500ms)');
          expect(meta.sampleDirectorJson).toContain('$sol.entities.');
          expect(() => JSON.parse(meta.sampleDirectorJson)).not.toThrow();
          const allSolRefs = meta.sampleDirectorJson.match(/\$sol\.[a-zA-Z0-9_.]+/g) ?? [];
          expect(allSolRefs.length).toBeGreaterThanOrEqual(2);
          for (const ref of allSolRefs) {
            expect(ref).toMatch(/^\$sol\.entities\.[a-zA-Z0-9_]+$/);
          }
        }
      }
    }

    // 验证 clock_elapsed 第 ② 行算式零提前剧透（prefix 不含数字，数值全部置于 pill token 中）
    const clockMeta = SAMPLES_B.find((s) => s.id === 'measure_dial')!.getSceneMeta(false, 'clock_elapsed');
    const sumRow = clockMeta.formulas[1];
    expect(sumRow.prefix).not.toMatch(/15|20|35/);
    const nonPillText = sumRow.tokens
      .filter((t) => !t.pill)
      .map((t) => t.text)
      .join(' ');
    expect(nonPillText).not.toMatch(/15|20|35/);
  });

  it('2b. 3D 体素三视图几何投影一致性：由 3D 坐标算法自动推导三视图，杜绝手写二维网格左右颠倒', () => {
    // 教材标准 4 块全可见体素：左后叠 2 层 (0,0,0)+(0,1,0)，左前 1 层 (0,0,1)，右前 1 层 (1,0,1)
    const voxels = [
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 1, z: 0 },
      { x: 0, y: 0, z: 1 },
      { x: 1, y: 0, z: 1 },
    ];
    const views = deriveOrthographicViews(voxels, { cols: 2, layers: 2, depths: 2 });

    // 正面（右下往左上看）：左列(x=0)高 2 层，右列(x=1)高 1 层
    expect(views.front).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
    ]);
    // 上面（俯视，与正面同向）：后排左(x=0,row=1) + 前排左右(x=0,row=0 与 x=1,row=0)，呈左下 L 形
    expect(views.top).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
    ]);
    // 左面（左下往右上看）：后排左列(z=0)高 2 层，前排右列(z=1)高 1 层，与 3D 绿色面肉眼所见完全一致
    expect(views.left).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
    ]);

    // 再测一组非对称体素（右后叠 2 层：x=1,z=0），验证正面与左面左右区分严格准确
    const asym = deriveOrthographicViews(
      [
        { x: 1, y: 0, z: 0 },
        { x: 1, y: 1, z: 0 },
        { x: 0, y: 0, z: 1 },
      ],
      { cols: 2, layers: 2, depths: 2 },
    );
    expect(asym.front).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
    ]); // 正面左1右2
    expect(asym.left).toEqual([
      [0, 0],
      [0, 1],
      [1, 0],
    ]); // 左面后2前1
    expect(asym.top).toEqual([
      [0, 0],
      [1, 1],
    ]); // 上面前左 + 后右对角
  });

  it('3. 多边形拼接周长文案护栏：未描满 6 条边时显示 k/6 进度，描满 6 条后才显示 6×4cm=24cm，绝无矛盾', () => {
    const polySample = SAMPLES_B.find((s) => s.id === 'number_line_shape_2d')!;
    const rec = createMockCanvas2D();
    const zoneB: ZoneRect = { x: 8, y: 96, w: 344, h: 210 };

    // 4700ms 处于描边中途（未满 6 条）
    rec.resetLogs();
    polySample.renderZoneB({
      ctx: rec.ctx,
      zoneB,
      timeMs: 4700,
      durationMs: 6000,
      stressMode: false,
      showBBox: false,
      subMode: 'polygon_merge',
    });
    const midTexts = rec.textsDrawn.map((t) => t.text).join(' | ');
    expect(midTexts).toMatch(/正在描外围周长：第 [1-5]\/6 条边/);
    expect(midTexts).not.toContain('外围共 6 条边 × 4cm = 24cm');
    expect(midTexts).not.toMatch(/2条.*24/);

    // 5800ms 已描满全部 6 条外围边
    rec.resetLogs();
    polySample.renderZoneB({
      ctx: rec.ctx,
      zoneB,
      timeMs: 5800,
      durationMs: 6000,
      stressMode: false,
      showBBox: false,
      subMode: 'polygon_merge',
    });
    const endTexts = rec.textsDrawn.map((t) => t.text).join(' | ');
    expect(endTexts).toContain('外围共 6 条边 × 4cm = 24cm');
  });

  it('4. 随机时间轴拖拽 Seek 纯函数确定性：任意跳转后回到同一毫秒，像素指令流与 BBox 完全一致', () => {
    const zoneB: ZoneRect = { x: 8, y: 92, w: 356, h: 216 };
    const targetMs = 3180;

    for (const sample of SAMPLES_B) {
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

  it('5. 全量防重叠与防越界压测：6图元 × 12子模式 × 多宽度(含324/340/356/370/416) × 压测开/关 × 多时间帧 -> Collisions=0 & OutOfBounds=0 & 字号>=12px', () => {
    const widths = [324, 340, 356, 370, 416];
    const timePoints = [0, 600, 1500, 2400, 3200, 4100, 4900, 5600, 6000];
    const rec = createMockCanvas2D();

    let totalFramesChecked = 0;

    for (const sample of SAMPLES_B) {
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

                // 若宿主开启 showBBox 在左上角放置区名角标，同样零碰撞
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

                // 最小字号铁律断言：所有 ctx.font 必须 >= 12px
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

    expect(totalFramesChecked).toBe(6 * 2 * 5 * 2 * 2 * 9);
  });

  it('6. Tier-2 自由 3D 折叠与 2D 弓形割补：几何刚体不变量、背面剔除与多宽度零越界验证', () => {
    expect(TIER2_DEMOS).toHaveLength(2);

    // 验证 0% 平面展开时 6 个面全部共面于 y=0 且边长恒为 2
    const flatFaces = buildCubeNetFaces3D(0);
    expect(flatFaces).toHaveLength(6);
    for (const f of flatFaces) {
      for (const v of f.verts) {
        expect(Math.abs(v[1])).toBeLessThan(1e-9);
      }
      const edge01 = Math.hypot(
        f.verts[1][0] - f.verts[0][0],
        f.verts[1][1] - f.verts[0][1],
        f.verts[1][2] - f.verts[0][2],
      );
      expect(edge01).toBeCloseTo(2, 6);
    }

    // 验证 100% 闭合正方体时三组相对面 (1-6, 2-5, 3-4) 中心间距恰为 2.0
    const closedFaces = buildCubeNetFaces3D(1);
    const centerOf = (id: number) => {
      const f = closedFaces.find((item) => item.id === id)!;
      return [
        (f.verts[0][0] + f.verts[2][0]) / 2,
        (f.verts[0][1] + f.verts[2][1]) / 2,
        (f.verts[0][2] + f.verts[2][2]) / 2,
      ];
    };
    for (const [idA, idB] of [
      [1, 6],
      [2, 5],
      [3, 4],
    ]) {
      const ca = centerOf(idA);
      const cb = centerOf(idB);
      const dist = Math.hypot(ca[0] - cb[0], ca[1] - cb[1], ca[2] - cb[2]);
      expect(dist).toBeCloseTo(2, 6);
    }

    // 验证渲染管线在多视口与各进度下零碰撞、零越界、字号 >= 12px
    const rec = createMockCanvas2D();
    for (const w of [340, 356, 370, 416]) {
      const viewport: ZoneRect = { x: 0, y: 0, w, h: 320 };
      for (const p of [0, 0.28, 0.5, 0.53, 0.65, 1.0]) {
        rec.resetLogs();
        const tel3d = renderCubeNetFold3D({
          ctx: rec.ctx,
          viewport,
          progress01: p,
          timeMs: 1200,
          highlightPairs: true,
          showHud: true,
        });
        expect(detectBBoxCollisions(tel3d.bboxes, 0.5)).toEqual([]);
        expect(detectOutOfBounds(tel3d.bboxes, viewport, 8, 0.5)).toEqual([]);
        if (p === 1.0) {
          expect(tel3d.culledFaceCount).toBeGreaterThanOrEqual(2);
          expect(tel3d.visibleFaceCount + tel3d.culledFaceCount).toBe(6);
        }

        rec.resetLogs();
        const telCut = renderShadedCutPaste2D({
          ctx: rec.ctx,
          viewport,
          progress01: p,
          highlightPairs: p >= 0.9,
          showHud: true,
        });
        expect(detectBBoxCollisions(telCut.bboxes, 0.5)).toEqual([]);
        expect(detectOutOfBounds(telCut.bboxes, viewport, 8, 0.5)).toEqual([]);
        if (p === 1.0) {
          expect(telCut.cutRotationDeg).toBe(90);
        }
        for (const fStr of rec.fontsUsed) {
          const m = fStr.match(/(\d+(?:\.\d+)?)px/);
          expect(parseFloat(m![1])).toBeGreaterThanOrEqual(12);
        }
      }
    }
  });
});
