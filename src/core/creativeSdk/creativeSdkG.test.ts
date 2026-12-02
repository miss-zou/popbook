import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createHeadlessCanvasContext, renderThreeZoneScene } from './layoutEngine';
import {
  type PrimitiveSampleDescriptorG,
  type RenderEnv,
  type ZoneRect,
  detectBBoxCollisions,
  detectOutOfBounds,
  renderSolidRevolution3D,
} from './primitivesG';
import {
  SAMPLE_SOL_BAGS_G,
  SAMPLES_G,
  SAMPLES_G_BY_ID,
  buildSolidRevolutionConfig,
} from './samplesG';
import { validateDirectorJsonAgainstSol } from './solBinding';
import type { PrimitiveSampleDescriptor } from './types';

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
    rect(x: number, y: number, w: number, h: number) {
      ops.push(`rect(${x.toFixed(1)},${y.toFixed(1)},${w.toFixed(1)},${h.toFixed(1)})`);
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

interface SubModeVariant {
  sample: PrimitiveSampleDescriptorG;
  subMode?: string;
  bagKey: string;
  tag: string;
}

function collectAllVariantsG(): SubModeVariant[] {
  const list: SubModeVariant[] = [];
  for (const sample of SAMPLES_G) {
    if (sample.subModes && sample.subModes.length > 0) {
      for (const sm of sample.subModes) {
        list.push({
          sample,
          subMode: sm.key,
          bagKey: `${sample.id}:${sm.key}`,
          tag: `${sample.id}[${sm.key}]`,
        });
      }
    } else {
      list.push({
        sample,
        bagKey: sample.id,
        tag: sample.id,
      });
    }
  }
  return list;
}

describe('CreativeSDK Engineer G — 北师大特色 5 大专项图元全矩阵验收', () => {
  it('1. 反模板红线静态扫描：primitivesG.ts 零故事题材词，samplesG.ts 代码标识符零题材耦合', () => {
    const dir = resolve(__dirname);
    const primSource = readFileSync(resolve(dir, 'primitivesG.ts'), 'utf8');
    const samplesSource = readFileSync(resolve(dir, 'samplesG.ts'), 'utf8');

    const forbiddenPatterns = [
      /chicken/i,
      /rabbit/i,
      /treePlant/i,
      /\bkettle\b/i,
      /\bteapot\b/i,
      /\btea\b/i,
      /\bstreetLamp\b/i,
      /\blampPost\b/i,
      /\bpedestrian\b/i,
      /\bfrog\b/i,
      /watermelon/i,
      /treasure/i,
      /xiaoming/i,
      /xiaohong/i,
      /鸡兔/,
      /植树/,
      /沏茶/,
      /泡茶/,
      /烧水/,
      /茶杯/,
      /茶叶/,
      /客车/,
      /路灯/,
      /行人/,
      /青蛙/,
      /西瓜/,
      /小明/,
      /小红/,
      /帽子/,
      /裤子/,
    ];

    for (const pat of forbiddenPatterns) {
      expect(primSource, `primitivesG.ts matched forbidden pattern ${pat}`).not.toMatch(pat);
    }

    // samplesG.ts 剥离字符串字面量与注释后，所有代码标识符亦不得包含题材命名
    const samplesCodeOnly = samplesSource
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '')
      .replace(/'(?:\\.|[^'\\])*'/g, "''")
      .replace(/"(?:\\.|[^"\\])*"/g, '""')
      .replace(/`(?:\\.|[^`\\])*`/g, '``');
    for (const pat of forbiddenPatterns) {
      expect(samplesCodeOnly, `samplesG.ts identifiers matched ${pat}`).not.toMatch(pat);
    }
  });

  it('2. SAMPLES_G 导出契约：精确覆盖 5 个图元（orderNo 36..40）× 9 个子模式、domain/topicsCovered、三段式 $sol 绑定与零剧透', () => {
    expect(SAMPLES_G).toHaveLength(5);
    expect(SAMPLES_G.map((s) => ({ id: s.id, orderNo: s.orderNo, domain: s.domain }))).toEqual([
      { id: 'solid_revolution_3d', orderNo: 36, domain: '图形与几何' },
      { id: 'ray_sight_occlusion_2d', orderNo: 37, domain: '图形与几何' },
      { id: 'fraction_cross_and_make10', orderNo: 38, domain: '数与代数' },
      { id: 'thermometer_and_set_square', orderNo: 39, domain: '量与计量' },
      { id: 'parallel_gantt_flow', orderNo: 40, domain: '数学思维' },
    ]);
    expect(Object.keys(SAMPLES_G_BY_ID)).toHaveLength(5);

    const variants = collectAllVariantsG();
    expect(variants).toHaveLength(9);

    for (const v of variants) {
      expect(v.sample.topicsCovered.length).toBeGreaterThanOrEqual(2);
      const bag = SAMPLE_SOL_BAGS_G[v.bagKey];
      expect(bag, `Missing SolTruthBag for ${v.bagKey}`).toBeDefined();

      for (const stress of [false, true]) {
        const meta = v.sample.getSceneMeta(stress, v.subMode);
        expect(meta.knownPills.length).toBeGreaterThanOrEqual(2);
        expect(meta.formulas.length).toBeGreaterThanOrEqual(2);
        expect(meta.spokenCaptionAt(0).length).toBeGreaterThan(4);
        expect(meta.spokenCaptionAt(3000).length).toBeGreaterThan(4);
        expect(meta.spokenCaptionAt(6000).length).toBeGreaterThan(4);
        expect(meta.actionCaptionAt(2400)).toContain('renderAt(2400ms)');

        // 严格三段式 $sol.entities.<field> 校验与解析
        const report = validateDirectorJsonAgainstSol(meta.sampleDirectorJson, bag);
        expect(report.valid, `${v.tag}: ${report.errors.join('; ')}`).toBe(true);
        const allSolRefs = meta.sampleDirectorJson.match(/\$sol\.[a-zA-Z0-9_.]+/g) ?? [];
        expect(allSolRefs.length).toBeGreaterThanOrEqual(3);
        for (const ref of allSolRefs) {
          expect(ref).toMatch(/^\$sol\.entities\.[a-zA-Z0-9_]+$/);
        }

        // Zone C 未解锁行防剧透与括号成对闭合校验
        for (const row of meta.formulas) {
          if (row.unlockMs > 0) {
            expect(row.prefix, `${v.tag} prefix "${row.prefix}" contains digits`).not.toMatch(/\d/);
          }
          let depth = 0;
          const joined = row.tokens.map((t) => t.text).join(' ');
          for (const ch of joined) {
            if (ch === '(') depth++;
            if (ch === ')') depth--;
            expect(depth).toBeGreaterThanOrEqual(0);
          }
          expect(depth).toBe(0);
        }
      }
    }

    // 修改 $sol 单源字段后，渲染尺寸标注自动同步变化（零硬编码）
    const customBag = {
      entities: {
        profileKind: 'rectangle',
        radius: 4,
        height: 7,
        unit: 'cm',
      },
    };
    const rec = createMockCanvas2D();
    renderSolidRevolution3D(
      {
        ctx: rec.ctx,
        zoneB: { x: 8, y: 92, w: 356, h: 210 },
        timeMs: 5200,
        durationMs: 6000,
        stressMode: false,
        showBBox: false,
      },
      buildSolidRevolutionConfig(customBag, 'rectangle'),
    );
    const drawn = rec.textsDrawn.map((t) => t.text).join(' | ');
    expect(drawn).toContain('r = 4cm');
    expect(drawn).toContain('h = 7cm');
  });

  it('3. 5 大专项图元推演过程物理/几何/算理里程碑验证', () => {
    const rec = createMockCanvas2D();
    const zoneB: ZoneRect = { x: 8, y: 96, w: 356, h: 210 };
    const runAt = (sampleId: string, subMode: string | undefined, timeMs: number) => {
      rec.resetLogs();
      SAMPLES_G_BY_ID[sampleId].renderZoneB({
        ctx: rec.ctx,
        zoneB,
        timeMs,
        durationMs: 6000,
        stressMode: false,
        showBBox: false,
        subMode,
      });
      return rec.textsDrawn.map((t) => t.text).join(' | ');
    };

    // 36. solid_revolution_3d: 0° -> 360° 闭合
    expect(runAt('solid_revolution_3d', 'rect_to_cylinder', 0)).toContain('0°');
    expect(runAt('solid_revolution_3d', 'rect_to_cylinder', 5800)).toContain('360°');
    expect(runAt('solid_revolution_3d', 'tri_to_cone', 5800)).toContain('圆锥');

    // 37. ray_sight_occlusion_2d: 观察点移近仰角变陡 / 竖杆走远影长变长
    const farSight = runAt('ray_sight_occlusion_2d', 'blind_zone_ray', 0);
    const nearSight = runAt('ray_sight_occlusion_2d', 'blind_zone_ray', 5600);
    const farDeg = Number(farSight.match(/(\d+)°/)?.[1] ?? 0);
    const nearDeg = Number(nearSight.match(/(\d+)°/)?.[1] ?? 0);
    expect(nearDeg).toBeGreaterThan(farDeg);

    const nearShadow = runAt('ray_sight_occlusion_2d', 'lamp_shadow_len', 0);
    const farShadow = runAt('ray_sight_occlusion_2d', 'lamp_shadow_len', 5600);
    const nearRatio = Number(nearShadow.match(/影长 (\d+\.\d+)/)?.[1] ?? 0);
    const farRatio = Number(farShadow.match(/影长 (\d+\.\d+)/)?.[1] ?? 0);
    expect(farRatio).toBeGreaterThan(nearRatio * 2);

    // 38. fraction_cross_and_make10: 交叉网格 6/20 -> 3/10 & 凑十法 9+6 -> 15
    expect(runAt('fraction_cross_and_make10', 'fraction_mul_grid', 200)).toContain('交集: ?');
    const fracEnd = runAt('fraction_cross_and_make10', 'fraction_mul_grid', 5500);
    expect(fracEnd).toContain('6/20');
    expect(fracEnd).toContain('3/10');
    expect(runAt('fraction_cross_and_make10', 'make_ten_add', 5600)).toContain('10+5=15');

    // 39. thermometer_and_set_square: 跨零温差 5+8=13℃ & 三角尺拼 75°
    expect(runAt('thermometer_and_set_square', 'zero_thermometer', 1000)).toContain('跨零温差 ?');
    const thermoEnd = runAt('thermometer_and_set_square', 'zero_thermometer', 5600);
    expect(thermoEnd).toContain('+5℃');
    expect(thermoEnd).toContain('-8℃');
    expect(thermoEnd).toContain('5+8=13℃');
    expect(runAt('thermometer_and_set_square', 'set_square_angles', 5600)).toContain('75°');

    // 40. parallel_gantt_flow: 串行 12 分钟缩至 9 分钟省 3 分钟
    const ganttEnd = runAt('parallel_gantt_flow', undefined, 5600);
    expect(ganttEnd).toContain('12分钟');
    expect(ganttEnd).toContain('9分钟');
    expect(ganttEnd).toContain('省3分钟');
  });

  it('4. 乱序 Seek 纯函数确定性：任意往返跳转后回到同一毫秒，BBox 与指令流完全一致', () => {
    const zoneB: ZoneRect = { x: 8, y: 92, w: 356, h: 216 };
    const targetMs = 3180;

    for (const v of collectAllVariantsG()) {
      const recDirect = createMockCanvas2D();
      const boxesDirect = v.sample.renderZoneB({
        ctx: recDirect.ctx,
        zoneB,
        timeMs: targetMs,
        durationMs: 6000,
        stressMode: true,
        showBBox: true,
        subMode: v.subMode,
      });

      const recScrubbed = createMockCanvas2D();
      for (const scrubT of [0, 5950, 420, 4880, 1290, 6000, 150]) {
        v.sample.renderZoneB({
          ctx: recScrubbed.ctx,
          zoneB,
          timeMs: scrubT,
          durationMs: 6000,
          stressMode: true,
          showBBox: true,
          subMode: v.subMode,
        });
      }
      recScrubbed.resetLogs();
      const boxesAfterScrub = v.sample.renderZoneB({
        ctx: recScrubbed.ctx,
        zoneB,
        timeMs: targetMs,
        durationMs: 6000,
        stressMode: true,
        showBBox: true,
        subMode: v.subMode,
      });

      expect(boxesAfterScrub).toEqual(boxesDirect);
      expect(recScrubbed.ops).toEqual(recDirect.ops);
    }
  });

  it('5. 全矩阵 Zone B 压测：9 子模式 × 4 宽度(324/356/370/416) × stressMode 开/关 × showBBox 开/关 × 全时间轴 -> Collisions=0 & OutOfBounds=0 & 字号>=12px', () => {
    const widths = [324, 356, 370, 416];
    const timePoints = [0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5500, 6000];
    const variants = collectAllVariantsG();
    const rec = createMockCanvas2D();
    let totalFramesChecked = 0;

    for (const v of variants) {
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
                subMode: v.subMode,
              };

              const bboxes = v.sample.renderZoneB(env);
              expect(bboxes.length).toBeGreaterThanOrEqual(2);

              const collisions = detectBBoxCollisions(bboxes, 0.5);
              const outOfBounds = detectOutOfBounds(bboxes, zoneB, 8, 0.5);
              if (collisions.length > 0 || outOfBounds.length > 0) {
                throw new Error(
                  `[${v.tag} w=${w} stress=${stressMode} bbox=${showBBox} t=${timeMs}ms] ` +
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
                    w: 122,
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

    expect(totalFramesChecked).toBe(9 * 4 * 2 * 2 * 13);
  });

  it('6. 三区排版引擎完整集成压测：9 子模式 × 4 宽度(324/356/370/416) × stressMode=true × showBBox=true -> Collisions=0 & OutOfBounds=0', () => {
    const widths = [324, 356, 370, 416];
    const timePoints = [0, 1500, 3000, 4500, 6000];
    const variants = collectAllVariantsG();
    let totalThreeZoneFrames = 0;

    for (const v of variants) {
      for (const width of widths) {
        for (const timeMs of timePoints) {
          const handle = createHeadlessCanvasContext(width, 640);
          const scene = renderThreeZoneScene({
            ctx: handle.ctx,
            descriptor: v.sample as unknown as PrimitiveSampleDescriptor,
            canvasW: width,
            timeMs,
            stressMode: true,
            showBBox: true,
            subMode: v.subMode,
          });

          expect(handle.minFontSizePx, `${v.tag} font < 12px`).toBeGreaterThanOrEqual(12);
          expect(scene.bboxes.filter((b) => b.role === 'zoneBadge')).toHaveLength(3);

          if (scene.inspection.collisionCount > 0 || scene.inspection.outOfBoundsCount > 0) {
            throw new Error(
              `[3Zone Violation] ${v.tag} @ w=${width} t=${timeMs}ms -> ` +
                `collisions=${JSON.stringify(scene.inspection.collisions)}, ` +
                `outOfBounds=${JSON.stringify(scene.inspection.outOfBounds)}`,
            );
          }

          totalThreeZoneFrames++;
        }
      }
    }

    expect(totalThreeZoneFrames).toBe(9 * 4 * 5);
  });
});
