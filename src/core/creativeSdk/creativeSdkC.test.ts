import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { createHeadlessCanvasContext, renderThreeZoneScene } from './layoutEngine';
import { detectBBoxCollisionsC, detectOutOfBoundsC } from './primitivesC';
import {
  type ExtendedPrimitiveSample,
  SAMPLE_SOL_BAGS_C,
  SAMPLES_C,
} from './samplesC';
import { extractSolReferences, validateDirectorJsonAgainstSol } from './solBinding';
import type { PrimitiveSampleDescriptor, RenderEnv, ZoneRect } from './types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface VariantCaseC {
  sample: ExtendedPrimitiveSample;
  subMode?: string;
  solBagKey: string;
  tag: string;
}

function collectAllVariantsC(): VariantCaseC[] {
  const list: VariantCaseC[] = [];
  for (const s of SAMPLES_C) {
    if (s.subModes && s.subModes.length > 0) {
      for (const sm of s.subModes) {
        list.push({
          sample: s,
          subMode: sm.key,
          solBagKey: `${s.id}:${sm.key}`,
          tag: `#${s.orderNo}:${s.id}[${sm.key}]`,
        });
      }
    } else {
      list.push({
        sample: s,
        solBagKey: s.id,
        tag: `#${s.orderNo}:${s.id}`,
      });
    }
  }
  return list;
}

describe('CreativeSDK Engineer C（数与代数全补齐专员）— 反模板、确定性与全矩阵零碰撞验收', () => {
  it('1. 反模板红线静态扫描：primitivesC.ts 严禁出现具体应用题故事词（0 命中）', () => {
    const primPath = path.join(__dirname, 'primitivesC.ts');
    const source = fs.readFileSync(primPath, 'utf8');

    const forbiddenPatterns: RegExp[] = [
      /chickenRabbit/i,
      /treePlant/i,
      /boatRiver/i,
      /\bchicken\b/i,
      /\brabbit\b/i,
      /\btreasure\b/i,
      /\bfrog\b/i,
      /\bshuttlecock\b/i,
      /\bjumpRope\b/i,
      /\bwatermelon\b/i,
      /\bcandy\b/i,
      /\bmonkey\b/i,
      /\bxiaoming\b/i,
      /\bxiaohong\b/i,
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
      /糖果/,
      /猴子/,
      /小明/,
      /小红/,
      /矿泉水/,
      /苹果/,
    ];

    for (const re of forbiddenPatterns) {
      expect(source, `Forbidden story word matched ${String(re)} in primitivesC.ts`).not.toMatch(re);
    }
  });

  it('2. SAMPLES_C 契约、orderNo 15..19、三段式 $sol.entities.* 绑定与 Zone C 未解锁行零剧透校验', () => {
    expect(SAMPLES_C).toHaveLength(5);
    expect(SAMPLES_C.map((s) => ({ id: s.id, orderNo: s.orderNo, domain: s.domain }))).toEqual([
      { id: 'place_value_abacus', orderNo: 15, domain: '数与代数' },
      { id: 'vertical_calc_advanced', orderNo: 16, domain: '数与代数' },
      { id: 'clever_calc_visualizer', orderNo: 17, domain: '数与代数' },
      { id: 'hundred_grid_percent', orderNo: 18, domain: '数与代数' },
      { id: 'proportion_graph', orderNo: 19, domain: '数与代数' },
    ]);

    const variants = collectAllVariantsC();
    // 1 + 3 + 2 + 1 + 2 = 9 个可切换视图变体（完整覆盖全部子模式）
    expect(variants).toHaveLength(9);

    for (const v of variants) {
      expect(v.sample.topicsCovered.length).toBeGreaterThanOrEqual(2);
      const bag = SAMPLE_SOL_BAGS_C[v.solBagKey];
      expect(bag, `Missing SolTruthBag for ${v.solBagKey}`).toBeDefined();

      for (const stressMode of [false, true]) {
        const meta = v.sample.getSceneMeta(stressMode, v.subMode);
        expect(meta.knownPills.length).toBeGreaterThanOrEqual(2);
        expect(meta.formulas.length).toBeGreaterThanOrEqual(2);
        expect(meta.spokenCaptionAt(0).length).toBeGreaterThan(6);
        expect(meta.spokenCaptionAt(3000).length).toBeGreaterThan(6);
        expect(meta.spokenCaptionAt(6000).length).toBeGreaterThan(6);
        expect(meta.actionCaptionAt(2400)).toContain('renderAt(2400ms)');

        // 校验 $sol.entities.* 三段式严格绑定
        const validation = validateDirectorJsonAgainstSol(meta.sampleDirectorJson, bag);
        expect(validation.valid, `${v.tag} director JSON errors: ${validation.errors.join('; ')}`).toBe(true);

        const parsedJson = JSON.parse(meta.sampleDirectorJson);
        const refs = extractSolReferences(parsedJson);
        expect(refs.length).toBeGreaterThanOrEqual(3);
        for (const r of refs) {
          expect(r, `${v.tag} invalid $sol path "${r}" (must be 3-segment $sol.entities.<field>)`).toMatch(
            /^\$sol\.entities\.[a-zA-Z0-9_]+$/
          );
        }

        // 校验 Zone C 未解锁行严禁在 prefix 及非 pill token 中提前剧透数字
        for (const fRow of meta.formulas) {
          expect(fRow.prefix, `${v.tag} prefix "${fRow.prefix}" must not leak digits`).not.toMatch(
            /[0-9一二三四五六七八九十]/
          );
          if (fRow.unlockMs > 0) {
            const unlockedPlainText = fRow.tokens
              .filter((tk) => !tk.pill)
              .map((tk) => tk.text)
              .join(' ');
            expect(
              unlockedPlainText,
              `${v.tag} non-pill tokens "${unlockedPlainText}" must not spoiler digits before unlock`
            ).not.toMatch(/\d/);
          }
        }
      }
    }
  });

  it('3. 核心数学推演语义验证：计数器读写、竖式三子模式、简算双子模式、百格三态与正反比例描点', () => {
    const zoneB: ZoneRect = { x: 12, y: 96, w: 356, h: 248 };

    const collectTextsAt = (sample: ExtendedPrimitiveSample, subMode: string | undefined, timeMs: number) => {
      const handle = createHeadlessCanvasContext(370, 560);
      sample.renderZoneB({
        ctx: handle.ctx,
        zoneB,
        timeMs,
        durationMs: 6000,
        stressMode: false,
        showBBox: false,
        subMode,
      });
      return handle.ops
        .filter((op) => op.op === 'fillText')
        .map((op) => String(op.args[0]))
        .join(' | ');
    };

    // (1) place_value_abacus: 20,408 -> 二万零四百零八
    const abacusTexts = collectTextsAt(SAMPLES_C[0], undefined, 5400);
    expect(abacusTexts).toContain('二万');
    expect(abacusTexts).toContain('四百');
    expect(abacusTexts).toContain('二万零四百零八');

    // (2) vertical_calc_advanced: sub_borrow / mul_indent / decimal_align
    const subMidTexts = collectTextsAt(SAMPLES_C[1], 'sub_borrow', 2000);
    expect(subMidTexts).toContain('10'); // 百位借1后十位先变10
    const subEndTexts = collectTextsAt(SAMPLES_C[1], 'sub_borrow', 5500);
    expect(subEndTexts).toContain('9');  // 十位再借1后剩9
    expect(subEndTexts).toContain('12'); // 个位变12
    expect(subEndTexts).toContain('102 − 47 = 55');

    const mulEndTexts = collectTextsAt(SAMPLES_C[1], 'mul_indent', 5500);
    expect(mulEndTexts).toContain('72 + 240 = 312');

    const decEndTexts = collectTextsAt(SAMPLES_C[1], 'decimal_align', 5500);
    expect(decEndTexts).toContain('3.60 + 1.45 = 5.05');

    // (3) clever_calc_visualizer: pair_arch & distributive_rect
    const pairEndTexts = collectTextsAt(SAMPLES_C[2], 'pair_arch', 5500);
    expect(pairEndTexts).toContain('100');
    expect(pairEndTexts).toContain('=1300');

    const distEndTexts = collectTextsAt(SAMPLES_C[2], 'distributive_rect', 5500);
    expect(distEndTexts).toContain('36×7');
    expect(distEndTexts).toContain('64×7');
    expect(distEndTexts).toContain('总宽 36 + 64 = 100');

    // (4) hundred_grid_percent: 65% ↔ 0.65 ↔ 13/20
    const hgridMidTexts = collectTextsAt(SAMPLES_C[3], undefined, 4100);
    expect(hgridMidTexts).toContain('65/100');
    const hgridEndTexts = collectTextsAt(SAMPLES_C[3], undefined, 5500);
    expect(hgridEndTexts).toContain('65%');
    expect(hgridEndTexts).toContain('0.65');
    expect(hgridEndTexts).toContain('13/20');

    // (5) proportion_graph: direct_line & inverse_curve
    const directEndTexts = collectTextsAt(SAMPLES_C[4], 'direct_line', 5500);
    expect(directEndTexts).toContain('8÷2=4');
    expect(directEndTexts).toContain('(0,0)');

    const invEndTexts = collectTextsAt(SAMPLES_C[4], 'inverse_curve', 5500);
    expect(invEndTexts).toContain('6×4=24');
    expect(invEndTexts).toContain('24');
  });

  it('4. 乱序 Seek 纯函数确定性：全部子模式任意来回拖拽后回到同一毫秒，绘制指令与 BBox 100% 一致', () => {
    const variants = collectAllVariantsC();
    const targetMs = 3280;

    for (const v of variants) {
      const directHandle = createHeadlessCanvasContext(370, 620);
      const directScene = renderThreeZoneScene({
        ctx: directHandle.ctx,
        descriptor: v.sample as unknown as PrimitiveSampleDescriptor,
        canvasW: 370,
        timeMs: targetMs,
        stressMode: true,
        showBBox: true,
        subMode: v.subMode,
      });

      const scrubHandle = createHeadlessCanvasContext(370, 620);
      for (const seekT of [0, 6000, 410, 5120, 1890, 75, 4460, 2600]) {
        renderThreeZoneScene({
          ctx: scrubHandle.ctx,
          descriptor: v.sample as unknown as PrimitiveSampleDescriptor,
          canvasW: 370,
          timeMs: seekT,
          stressMode: true,
          showBBox: true,
          subMode: v.subMode,
        });
      }

      const afterScrubHandle = createHeadlessCanvasContext(370, 620);
      const afterScrubScene = renderThreeZoneScene({
        ctx: afterScrubHandle.ctx,
        descriptor: v.sample as unknown as PrimitiveSampleDescriptor,
        canvasW: 370,
        timeMs: targetMs,
        stressMode: true,
        showBBox: true,
        subMode: v.subMode,
      });

      expect(afterScrubScene.bboxes, `${v.tag} BBox mismatch after random seek`).toEqual(directScene.bboxes);
      expect(afterScrubHandle.ops, `${v.tag} Canvas ops mismatch after random seek`).toEqual(directHandle.ops);
    }
  });

  it('5. 全矩阵零碰撞与零越界压测：全部视图变体 × 4种宽度(324/356/370/416) × stressMode开/关 × showBBox开/关 × 全时间轴 -> Collisions=0, OutOfBounds=0, 字号>=12px', () => {
    const variants = collectAllVariantsC();
    const widths = [324, 356, 370, 416];
    const timeSamples: number[] = [];
    for (let t = 0; t <= 6000; t += 250) {
      timeSamples.push(t);
    }

    let threeZoneFramesChecked = 0;
    let standaloneZoneBFramesChecked = 0;

    for (const v of variants) {
      for (const canvasW of widths) {
        for (const stressMode of [false, true]) {
          for (const showBBox of [false, true]) {
            for (const timeMs of timeSamples) {
              // (A) 完整三区排版引擎 (Zone A + Zone B + Zone C + BBox 角标) 严格检测
              const handle = createHeadlessCanvasContext(canvasW, 660);
              const scene = renderThreeZoneScene({
                ctx: handle.ctx,
                descriptor: v.sample as unknown as PrimitiveSampleDescriptor,
                canvasW,
                timeMs,
                stressMode,
                showBBox,
                subMode: v.subMode,
              });

              expect(
                handle.minFontSizePx,
                `${v.tag} w=${canvasW} t=${timeMs}ms minFontSizePx < 12`
              ).toBeGreaterThanOrEqual(12);

              if (scene.inspection.collisionCount > 0 || scene.inspection.outOfBoundsCount > 0) {
                throw new Error(
                  `[ThreeZone Violation] ${v.tag} w=${canvasW} stress=${stressMode} showBBox=${showBBox} t=${timeMs}ms -> ` +
                    `Collisions=${JSON.stringify(scene.inspection.collisions)} ` +
                    `OutOfBounds=${JSON.stringify(scene.inspection.outOfBounds)}`
                );
              }
              threeZoneFramesChecked++;

              // (B) 独立 ZoneB 渲染检测（含紧凑高度与模拟宿主左上角角标碰撞检查）
              const zbHandle = createHeadlessCanvasContext(canvasW, 300);
              const standaloneZoneB: ZoneRect = {
                x: 8,
                y: 96,
                w: canvasW - 16,
                h: stressMode ? 228 : 212,
              };
              const env: RenderEnv = {
                ctx: zbHandle.ctx,
                zoneB: standaloneZoneB,
                timeMs,
                durationMs: 6000,
                stressMode,
                showBBox,
                subMode: v.subMode,
              };
              const zbItems = v.sample.renderZoneB(env);
              expect(zbItems.length).toBeGreaterThanOrEqual(2);

              const itemsToCheck = showBBox
                ? [
                    ...zbItems,
                    {
                      id: 'host-zone-badge-B',
                      role: 'zoneBadge' as const,
                      x: standaloneZoneB.x + 4,
                      y: standaloneZoneB.y + 2,
                      w: 122,
                      h: 16,
                    },
                  ]
                : zbItems;

              const zbCollisions = detectBBoxCollisionsC(itemsToCheck, 0.5);
              const zbOob = detectOutOfBoundsC(zbItems, standaloneZoneB, 8, 0.5);

              if (zbCollisions.length > 0 || zbOob.length > 0) {
                throw new Error(
                  `[Standalone ZoneB Violation] ${v.tag} w=${canvasW} stress=${stressMode} showBBox=${showBBox} t=${timeMs}ms -> ` +
                    `Collisions=${JSON.stringify(zbCollisions)} OutOfBounds=${JSON.stringify(zbOob)} ` +
                    `BBoxes=${JSON.stringify(zbItems)}`
                );
              }
              standaloneZoneBFramesChecked++;
            }
          }
        }
      }
    }

    // 9 变体 × 4 宽度 × 2 stress × 2 showBBox × 25 帧 = 3,600 帧 × 双管线 = 7,200 次严格验收！
    expect(threeZoneFramesChecked).toBe(9 * 4 * 2 * 2 * 25);
    expect(standaloneZoneBFramesChecked).toBe(9 * 4 * 2 * 2 * 25);
  });
});
