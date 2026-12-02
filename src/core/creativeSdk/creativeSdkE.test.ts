import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { createHeadlessCanvasContext, renderThreeZoneScene } from './layoutEngine';
import {
  type RenderEnv,
  type ZoneRect,
  detectBBoxCollisions,
  detectOutOfBounds,
  renderCm2GridSheet,
  renderCrossStatTable,
} from './primitivesE';
import {
  buildCm2GridConfig,
  buildCrossStatTableConfig,
  SAMPLE_SOL_BAGS_E,
  SAMPLES_E,
} from './samplesE';
import { extractSolReferences, validateDirectorJsonAgainstSol } from './solBinding';
import type { PrimitiveSampleDescriptor } from './types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

describe('CreativeSDK Engineer E — 量与计量 + 统计与概率全补齐严苛验收', () => {
  it('1. 反模板静态扫描：primitivesE.ts 严禁出现具体故事题命名，纯度量/统计通用参数驱动', () => {
    const primSource = readFileSync(resolve(__dirname, 'primitivesE.ts'), 'utf8');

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
      /\bpencil\b/i,
      /\bstoryBook\b/i,
      /\bscienceBook\b/i,
      /\bbasketball\b/i,
      /\bsoccer\b/i,
      /\bpingpong\b/i,
      /\bhat\b/i,
      /\bpants\b/i,
      /\bcandy\b/i,
      /\bmonkey\b/i,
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
      /铅笔/,
      /故事书/,
      /科普书/,
      /一班/,
      /二班/,
      /篮球/,
      /足球/,
      /乒乓球/,
      /摸球/,
    ];

    for (const pat of forbiddenPatterns) {
      expect(primSource).not.toMatch(pat);
    }
  });

  it('2. SAMPLES_E 导出契约、三段式 $sol.entities.* 单源绑定与 Zone C 未解锁行防剧透护栏', () => {
    expect(SAMPLES_E).toHaveLength(5);
    expect(SAMPLES_E.map((s) => ({ id: s.id, orderNo: s.orderNo, domain: s.domain }))).toEqual([
      { id: 'ruler_and_cm2_measure', orderNo: 26, domain: '量与计量' },
      { id: 'mass_and_liquid_kit', orderNo: 27, domain: '量与计量' },
      { id: 'unit_stair_converter', orderNo: 28, domain: '量与计量' },
      { id: 'stat_table_and_pie', orderNo: 29, domain: '统计与概率' },
      { id: 'probability_spinner_bag', orderNo: 30, domain: '统计与概率' },
    ]);

    let subModeTotal = 0;

    for (const sample of SAMPLES_E) {
      expect(sample.topicsCovered.length).toBeGreaterThanOrEqual(2);
      const subModes = sample.subModes ?? [];
      expect(subModes.length).toBeGreaterThanOrEqual(1);

      for (const sm of subModes) {
        subModeTotal++;
        const bagKey = `${sample.id}:${sm.key}`;
        const bag = SAMPLE_SOL_BAGS_E[bagKey];
        expect(bag, `Missing SolTruthBag for ${bagKey}`).toBeDefined();

        for (const stress of [false, true]) {
          const meta = sample.getSceneMeta(stress, sm.key);
          expect(meta.knownPills.length).toBeGreaterThanOrEqual(2);
          expect(meta.formulas.length).toBeGreaterThanOrEqual(2);
          expect(meta.spokenCaptionAt(0).length).toBeGreaterThan(4);
          expect(meta.spokenCaptionAt(3000).length).toBeGreaterThan(4);
          expect(meta.spokenCaptionAt(6000).length).toBeGreaterThan(4);
          expect(meta.actionCaptionAt(2400)).toContain('renderAt(2400ms)');

          // 校验所有 $sol 引用严格三段式 $sol.entities.<fieldName> 且在字典中可解析
          const report = validateDirectorJsonAgainstSol(meta.sampleDirectorJson, bag);
          expect(report.valid, `${bagKey} sol errors: ${report.errors.join('; ')}`).toBe(true);
          const allRefs = extractSolReferences(meta.sampleDirectorJson);
          expect(allRefs.length).toBeGreaterThanOrEqual(4);
          for (const ref of allRefs) {
            expect(ref).toMatch(/^\$sol\.entities\.[a-zA-Z0-9_]+$/);
          }

          // Zone C 防剧透铁律：未解锁行 prefix 严禁含任何数字，且非 pill 运算符中亦不含数字
          for (const row of meta.formulas) {
            if (row.unlockMs > 0) {
              expect(row.prefix, `${bagKey} prefix "${row.prefix}" contains digits`).not.toMatch(/\d/);
              const nonPillStr = row.tokens
                .filter((tk) => !tk.pill)
                .map((tk) => tk.text)
                .join(' ');
              expect(nonPillStr, `${bagKey} non-pill tokens "${nonPillStr}" leak digits`).not.toMatch(/\d/);
            }
          }
        }
      }
    }

    expect(subModeTotal).toBe(9);
  });

  it('3. 动态修改 $sol.entities.* 参数联动验证：渲染器 100% 由配置驱动而非写死例题常数', () => {
    const customCm2Bag = {
      entities: {
        lengthCm: 4,
        widthCm: 2,
        unitTileCm2: 1,
        rowTiles: 4,
        rowCount: 2,
        areaCm2: 8,
      },
    };
    const cm2Handle = createHeadlessCanvasContext(360, 260);
    renderCm2GridSheet(
      {
        ctx: cm2Handle.ctx,
        zoneB: { x: 8, y: 40, w: 344, h: 200 },
        timeMs: 5600,
        durationMs: 6000,
        stressMode: false,
        showBBox: false,
      },
      buildCm2GridConfig(customCm2Bag, false),
    );
    const cm2Texts = cm2Handle.ops
      .filter((o) => o.op === 'fillText')
      .map((o) => String(o.args[0]))
      .join(' | ');
    expect(cm2Texts).toContain('4 × 2 = 8 cm²');
    expect(cm2Texts).toContain('已铺 8/8 格');

    const customTableBag = {
      entities: {
        c1Story: 30,
        c1Sci: 20,
        c2Story: 15,
        c2Sci: 25,
        row1Sum: 50,
        row2Sum: 40,
        col1Sum: 45,
        col2Sum: 45,
        grandTotal: 90,
      },
    };
    const tblHandle = createHeadlessCanvasContext(360, 260);
    renderCrossStatTable(
      {
        ctx: tblHandle.ctx,
        zoneB: { x: 8, y: 40, w: 344, h: 200 },
        timeMs: 5600,
        durationMs: 6000,
        stressMode: false,
        showBBox: false,
      },
      buildCrossStatTableConfig(customTableBag, false),
    );
    const tblTexts = tblHandle.ops
      .filter((o) => o.op === 'fillText')
      .map((o) => String(o.args[0]))
      .join(' | ');
    expect(tblTexts).toContain('50 + 40 = 45 + 45 = 90');
  });

  it('4. 乱序时间轴拖拽 Seek 纯函数确定性：任意跳转后回到同一毫秒，像素指令流与 BBox 100% 一致', () => {
    const zoneB: ZoneRect = { x: 8, y: 92, w: 356, h: 216 };
    const targetMs = 3320;

    for (const sample of SAMPLES_E) {
      for (const sm of sample.subModes ?? []) {
        const direct = createHeadlessCanvasContext(372, 340);
        const boxesDirect = sample.renderZoneB({
          ctx: direct.ctx,
          zoneB,
          timeMs: targetMs,
          durationMs: 6000,
          stressMode: true,
          showBBox: true,
          subMode: sm.key,
        });

        const scrubbed = createHeadlessCanvasContext(372, 340);
        for (const scrubT of [0, 5980, 380, 4820, 1450, 6000, 120]) {
          sample.renderZoneB({
            ctx: scrubbed.ctx,
            zoneB,
            timeMs: scrubT,
            durationMs: 6000,
            stressMode: true,
            showBBox: true,
            subMode: sm.key,
          });
        }

        const afterScrub = createHeadlessCanvasContext(372, 340);
        const boxesAfter = sample.renderZoneB({
          ctx: afterScrub.ctx,
          zoneB,
          timeMs: targetMs,
          durationMs: 6000,
          stressMode: true,
          showBBox: true,
          subMode: sm.key,
        });

        // 同一上下文复刷亦完全一致
        scrubbed.ops.length = 0;
        const boxesSameCtx = sample.renderZoneB({
          ctx: scrubbed.ctx,
          zoneB,
          timeMs: targetMs,
          durationMs: 6000,
          stressMode: true,
          showBBox: true,
          subMode: sm.key,
        });

        expect(boxesAfter).toEqual(boxesDirect);
        expect(boxesSameCtx).toEqual(boxesDirect);
        expect(scrubbed.ops).toEqual(direct.ops);
      }
    }
  });

  it('5. Zone B 独立舞台全矩阵压测：9 个子模式 × 4 种宽度(324/356/370/416) × stressMode 开/关 × showBBox 开/关 -> Collisions=0 & OutOfBounds=0 & 字号>=12px', () => {
    const widths = [324, 356, 370, 416];
    const timePoints = [0, 500, 1200, 2100, 3000, 3900, 4800, 5500, 6000];
    let checkedFrames = 0;

    for (const sample of SAMPLES_E) {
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
                const handle = createHeadlessCanvasContext(w + 16, 360);
                const env: RenderEnv = {
                  ctx: handle.ctx,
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
                    `[ZoneB Violation: ${sample.id}/${sm.key} w=${w} stress=${stressMode} bbox=${showBBox} t=${timeMs}ms] ` +
                      `Collisions=${JSON.stringify(collisions)} OutOfBounds=${JSON.stringify(outOfBounds)} ` +
                      `BBoxes=${JSON.stringify(bboxes)}`,
                  );
                }

                if (showBBox) {
                  const withHostBadge = [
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
                  expect(detectBBoxCollisions(withHostBadge, 0.5)).toEqual([]);
                }

                expect(handle.minFontSizePx).toBeGreaterThanOrEqual(12);
                checkedFrames++;
              }
            }
          }
        }
      }
    }

    expect(checkedFrames).toBe(9 * 4 * 2 * 2 * 9);
  });

  it('6. 三区完整流水线(Zone A/B/C)全时间轴扫描：9 个子模式 × 4 种宽度(324/356/370/416) × stressMode 开/关 × showBBox 开/关 -> Collisions=0 & OutOfBounds=0', () => {
    const widths = [324, 356, 370, 416];
    let fullSceneFrames = 0;

    for (const sample of SAMPLES_E) {
      for (const sm of sample.subModes ?? []) {
        for (const canvasW of widths) {
          for (const stressMode of [false, true]) {
            for (const showBBox of [false, true]) {
              for (let timeMs = 0; timeMs <= 6000; timeMs += 250) {
                const handle = createHeadlessCanvasContext(canvasW, 640);
                const scene = renderThreeZoneScene({
                  ctx: handle.ctx,
                  descriptor: sample as unknown as PrimitiveSampleDescriptor,
                  canvasW,
                  timeMs,
                  stressMode,
                  showBBox,
                  subMode: sm.key,
                });

                fullSceneFrames++;
                expect(handle.minFontSizePx).toBeGreaterThanOrEqual(12);

                if (scene.inspection.collisionCount > 0 || scene.inspection.outOfBoundsCount > 0) {
                  throw new Error(
                    `[ThreeZone Violation: ${sample.id}/${sm.key} canvasW=${canvasW} stress=${stressMode} bbox=${showBBox} t=${timeMs}ms] ` +
                      `Collisions=${JSON.stringify(scene.inspection.collisions)} ` +
                      `OutOfBounds=${JSON.stringify(scene.inspection.outOfBounds)}`,
                  );
                }
              }
            }
          }
        }
      }
    }

    expect(fullSceneFrames).toBe(9 * 4 * 2 * 2 * 25);
  });

  it('7. 产品体验官 4 项上屏细节专项回归断言：宽3cm零截断、4份移至11点钟避指针、扇区占比推导文案、m²顶部净空', () => {
    // (a) #26 cm2_grid_sheet 在最窄 324px 下完整显示 "宽 3cm"，零省略号截断
    const s26 = SAMPLES_E.find((s) => s.id === 'ruler_and_cm2_measure')!;
    const h26 = createHeadlessCanvasContext(324, 640);
    renderThreeZoneScene({
      ctx: h26.ctx,
      descriptor: s26 as unknown as PrimitiveSampleDescriptor,
      canvasW: 324,
      timeMs: 5200,
      stressMode: false,
      showBBox: false,
      subMode: 'cm2_grid_sheet',
    });
    const texts26 = h26.ops.filter((o) => o.op === 'fillText').map((o) => String(o.args[0]));
    expect(texts26).toContain('宽 3cm');
    expect(texts26).toContain('长 5cm');
    expect(texts26.some((t) => t.startsWith('宽 3') && t.includes('…'))).toBe(false);

    // (b) #29 sector_pie 使用 "扇区占比推导"，绝不出现易混淆的 "折线推导"
    const s29 = SAMPLES_E.find((s) => s.id === 'stat_table_and_pie')!;
    const h29 = createHeadlessCanvasContext(356, 640);
    renderThreeZoneScene({
      ctx: h29.ctx,
      descriptor: s29 as unknown as PrimitiveSampleDescriptor,
      canvasW: 356,
      timeMs: 4800,
      stressMode: false,
      showBBox: false,
      subMode: 'sector_pie',
    });
    const joined29 = h29.ops
      .filter((o) => o.op === 'fillText')
      .map((o) => String(o.args[0]))
      .join(' | ');
    expect(joined29).toContain('扇区占比推导');
    expect(joined29).not.toContain('折线推导');

    // (c) #30 probability_spinner_bag 红色 "4份" 标签位于 11~12 点钟左上方扇格中心，彻底避开右侧停驻指针
    const s30 = SAMPLES_E.find((s) => s.id === 'probability_spinner_bag')!;
    const h30 = createHeadlessCanvasContext(356, 640);
    const scene30 = renderThreeZoneScene({
      ctx: h30.ctx,
      descriptor: s30 as unknown as PrimitiveSampleDescriptor,
      canvasW: 356,
      timeMs: 5200,
      stressMode: false,
      showBBox: false,
      subMode: 'spinner_and_bag',
    });
    const wheelBox = scene30.bboxes.find((b) => b.id === 'prob-spinner-wheel-zone')!;
    const wheelCenterX = wheelBox.x + wheelBox.w / 2;
    const wheelCenterY = wheelBox.y + wheelBox.h / 2;
    const label4Op = h30.ops.find((o) => o.op === 'fillText' && o.args[0] === '4份');
    expect(label4Op).toBeDefined();
    expect(Number(label4Op!.args[1])).toBeLessThan(wheelCenterX - 2); // 11 点钟在圆心偏左
    expect(Number(label4Op!.args[2])).toBeLessThan(wheelCenterY - 8); // 在圆心上方

    // (d) #28 area_mass_stair 顶部警示牌与 m² 台阶留足净空
    const s28 = SAMPLES_E.find((s) => s.id === 'unit_stair_converter')!;
    const h28 = createHeadlessCanvasContext(356, 640);
    renderThreeZoneScene({
      ctx: h28.ctx,
      descriptor: s28 as unknown as PrimitiveSampleDescriptor,
      canvasW: 356,
      timeMs: 2500,
      stressMode: false,
      showBBox: false,
      subMode: 'area_mass_stair',
    });
    const warnOp = h28.ops.find((o) => o.op === 'fillText' && String(o.args[0]).includes('进率100'));
    const m2Op = h28.ops.find((o) => o.op === 'fillText' && o.args[0] === 'm²');
    expect(warnOp).toBeDefined();
    expect(m2Op).toBeDefined();
    expect(Number(m2Op!.args[2]) - Number(warnOp!.args[2])).toBeGreaterThanOrEqual(18);
  });
});
