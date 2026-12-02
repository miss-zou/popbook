import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { createHeadlessCanvasContext, renderThreeZoneScene } from './layoutEngine';
import {
  detectBBoxCollisions,
  detectOutOfBounds,
  renderIntervalBoundaryModel,
  renderPeriodicAndGnomonPattern,
} from './primitivesF';
import {
  buildLinearIntervalConfig,
  buildPeriodicCycleConfig,
  CRITERIA_PARTITION_BINS_SAMPLE,
  DUAL_MOTION_TRACK_SAMPLE,
  INTERVAL_BOUNDARY_RULER_SAMPLE,
  LOGIC_EXCLUSION_MATRIX_SAMPLE,
  PATTERN_CYCLE_GNOMON_SAMPLE,
  type PrimitiveSampleDescriptorF,
  SAMPLE_SOL_BAGS_F,
  SAMPLES_F,
} from './samplesF';
import { extractSolReferences, validateDirectorJsonAgainstSol } from './solBinding';
import type { PrimitiveSampleDescriptor, RenderEnv, ZoneRect } from './types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface VariantCaseF {
  sample: PrimitiveSampleDescriptorF;
  subMode?: string;
  solBagKey: string;
  tag: string;
}

function collectAllVariantsF(): VariantCaseF[] {
  const list: VariantCaseF[] = [];
  for (const s of SAMPLES_F) {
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

describe('CreativeSDK Engineer F（数学思维全补齐专员）— 反模板、确定性与全矩阵零碰撞门禁', () => {
  it('1. 反模板红线源码扫描：primitivesF.ts 与剥离字面量后的 samplesF.ts 违禁词 0 命中', () => {
    const primSource = fs.readFileSync(path.join(__dirname, 'primitivesF.ts'), 'utf8');

    // 1a. 与 creativeSdkAll.test.ts 完全一致的总门禁违禁词正则
    const allGateForbiddenRe =
      /chickenRabbit|treePlanting|boatRiver|watermelon|\bchicken\b|\brabbit\b|\bcandy\b|\bmonkey\b|\bxiaoming\b|\bxiaohong\b/i;
    expect(primSource.match(allGateForbiddenRe)).toBeNull();

    // 1b. 与 creativeSdkA.test.ts 完全一致的题材标识符词表 + 额外故事题材词扩展扫描
    const forbiddenThemeTokens = [
      'chickenrabbit',
      'chicken',
      'rabbit',
      'treeplanting',
      'treeplant',
      'boatriver',
      'watermelon',
      'candy',
      'apple',
      'monkey',
      'trainbridge',
      'xiaoming',
      'xiaohong',
      'brother',
      'sister',
      'cake',
      'student',
      'teacher',
      'treasure',
      'frog',
      'bead',
      'pearl',
    ];

    const primLower = primSource.toLowerCase();
    for (const token of forbiddenThemeTokens) {
      const wordRe = new RegExp(`\\b${token}\\b`, 'i');
      expect(wordRe.test(primLower), `Forbidden word "${token}" in primitivesF.ts`).toBe(false);
    }
    expect(primLower.includes('chickenrabbit')).toBe(false);
    expect(primLower.includes('treeplanting')).toBe(false);
    expect(primLower.includes('trainbridge')).toBe(false);
    expect(primLower.includes('boatriver')).toBe(false);

    // 中文具体应用题故事词在 primitivesF.ts 中同样 0 命中
    const chineseStoryPatterns = [
      /鸡兔/,
      /植树/,
      /过桥/,
      /火车/,
      /彩珠/,
      /青蛙/,
      /宝藏/,
      /西瓜/,
      /糖果/,
      /小明/,
      /小红/,
      /语文/,
      /英语/,
      /老师/,
    ];
    for (const pat of chineseStoryPatterns) {
      expect(primSource, `Forbidden Chinese story term ${String(pat)} in primitivesF.ts`).not.toMatch(pat);
    }

    // 1c. 剥离字符串字面量后检查 samplesF.ts 的代码标识符与字段名
    const samplesRaw = fs.readFileSync(path.join(__dirname, 'samplesF.ts'), 'utf8');
    const samplesCodeOnly = samplesRaw
      .replace(/'(?:\\.|[^'\\])*'/g, "''")
      .replace(/"(?:\\.|[^"\\])*"/g, '""')
      .replace(/`(?:\\.|[^`\\])*`/g, '``')
      .toLowerCase();
    for (const token of forbiddenThemeTokens) {
      const wordRe = new RegExp(`\\b${token}\\b`, 'i');
      expect(
        wordRe.test(samplesCodeOnly),
        `Forbidden theme identifier "${token}" in samplesF.ts code`
      ).toBe(false);
    }
  });

  it('2. SAMPLES_F 导出契约：精确覆盖 31..35 共 5 个数学思维图元、8 个子模式、三段式 $sol.entities.* 与 Zone C 零剧透', () => {
    expect(SAMPLES_F).toHaveLength(5);
    expect(SAMPLES_F.map((s) => ({ id: s.id, orderNo: s.orderNo, domain: s.domain }))).toEqual([
      { id: 'pattern_cycle_gnomon', orderNo: 31, domain: '数学思维' },
      { id: 'criteria_Partition_bins', orderNo: 32, domain: '数学思维' },
      { id: 'interval_boundary_ruler', orderNo: 33, domain: '数学思维' },
      { id: 'dual_motion_track', orderNo: 34, domain: '数学思维' },
      { id: 'logic_exclusion_matrix', orderNo: 35, domain: '数学思维' },
    ]);

    for (const s of SAMPLES_F) {
      expect(typeof s.id).toBe('string');
      expect(s.domain).toBe('数学思维');
      expect(Array.isArray(s.topicsCovered)).toBe(true);
      expect(s.topicsCovered.length).toBeGreaterThanOrEqual(3);
    }

    const variants = collectAllVariantsF();
    expect(variants).toHaveLength(8);

    for (const v of variants) {
      const bag = SAMPLE_SOL_BAGS_F[v.solBagKey];
      expect(bag, `Missing SolTruthBag for ${v.solBagKey}`).toBeDefined();

      for (const stressMode of [false, true]) {
        const meta = v.sample.getSceneMeta(stressMode, v.subMode);
        expect(meta.knownPills.length).toBeGreaterThanOrEqual(2);
        expect(meta.formulas.length).toBeGreaterThanOrEqual(2);
        expect(meta.spokenCaptionAt(0).length).toBeGreaterThan(6);
        expect(meta.spokenCaptionAt(3000).length).toBeGreaterThan(6);
        expect(meta.spokenCaptionAt(6000).length).toBeGreaterThan(6);
        expect(meta.actionCaptionAt(2400)).toContain('renderAt(2400ms)');

        // 严格三段式 $sol.entities.<field> 校验
        const report = validateDirectorJsonAgainstSol(meta.sampleDirectorJson, bag);
        expect(report.valid, `${v.tag} $sol errors: ${report.errors.join('; ')}`).toBe(true);
        const refs = extractSolReferences(JSON.parse(meta.sampleDirectorJson));
        expect(refs.length).toBeGreaterThanOrEqual(3);
        for (const r of refs) {
          expect(r, `Non-3-segment $sol ref in ${v.tag}: ${r}`).toMatch(
            /^\$sol\.entities\.[a-zA-Z0-9_]+$/
          );
        }

        // Zone C 防剧透与算式语法护栏：prefix 严禁含任何数字或答案词，未解锁非胶囊 token 严禁含数字
        for (const row of meta.formulas) {
          expect(row.prefix, `Digit spoiler in prefix of ${v.tag}: ${row.prefix}`).not.toMatch(/\d/);
          expect(row.prefix).not.toMatch(/蓝色|英语|数学|语文/);

          if (row.unlockMs > 0) {
            const unlockedPlainText = row.tokens
              .filter((tk) => !tk.pill)
              .map((tk) => tk.text)
              .join(' ');
            expect(
              unlockedPlainText,
              `Digit spoiler in non-pill token of ${v.tag}: ${unlockedPlainText}`
            ).not.toMatch(/\d/);
          }

          // 括号配对与单等号校验
          let parenDepth = 0;
          const fullRowText = row.tokens.map((t) => t.text).join(' ');
          for (const ch of fullRowText) {
            if (ch === '(' || ch === '（') parenDepth++;
            if (ch === ')' || ch === '）') parenDepth--;
            expect(parenDepth).toBeGreaterThanOrEqual(0);
          }
          expect(parenDepth).toBe(0);
          const eqCount = row.tokens.filter((t) => t.text.trim() === '=').length;
          expect(eqCount).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('3. $sol 动态响应式验证 & 5 大图元核心教学动效里程碑验真', () => {
    // 3a. 修改 $sol.entities.* 单源字典时，渲染出的分组槽与配对槽数量自动同步变化
    const { ctx } = createHeadlessCanvasContext(370, 320);
    const zoneB: ZoneRect = { x: 12, y: 40, w: 346, h: 220 };

    const customCycleBoxes = renderPeriodicAndGnomonPattern(
      {
        ctx,
        zoneB,
        timeMs: 5500,
        durationMs: 6000,
        stressMode: false,
        showBBox: false,
      },
      buildPeriodicCycleConfig(
        {
          entities: {
            totalItems: 14,
            cycleLength: 4,
            fullGroups: 3,
            remainderCount: 2,
            targetColorLabel: '黄色',
          },
        },
        false
      )
    );
    expect(customCycleBoxes.filter((b) => b.id.startsWith('periodic-group-'))).toHaveLength(3);
    expect(customCycleBoxes.some((b) => b.id === 'periodic-rem-slot')).toBe(true);

    const customIntervalBoxes = renderIntervalBoundaryModel(
      {
        ctx,
        zoneB,
        timeMs: 5500,
        durationMs: 6000,
        stressMode: false,
        showBBox: false,
      },
      buildLinearIntervalConfig(
        {
          entities: {
            totalSpanMeters: 15,
            unitSpanMeters: 5,
            intervalCount: 3,
            closingExtra: 1,
            bothEndsTotal: 4,
          },
        },
        false
      )
    );
    expect(customIntervalBoxes.filter((b) => b.id.startsWith('interval-pair-'))).toHaveLength(3);
    expect(customIntervalBoxes.some((b) => b.id === 'interval-closing-end')).toBe(true);

    // 3b. 多标准分类（32）前半段按形状 2/2/2，后半段按颜色 3/2/1
    const hShape = createHeadlessCanvasContext(370, 560);
    renderThreeZoneScene({
      ctx: hShape.ctx,
      descriptor: CRITERIA_PARTITION_BINS_SAMPLE as unknown as PrimitiveSampleDescriptor,
      canvasW: 370,
      timeMs: 2500,
      stressMode: false,
      showBBox: false,
    });
    const shapeTexts = hShape.ops.filter((o) => o.op === 'fillText').map((o) => String(o.args[0]));
    expect(shapeTexts).toContain('圆形框(2)');
    expect(shapeTexts).toContain('正方形框(2)');
    expect(shapeTexts).toContain('三角形框(2)');

    const hColor = createHeadlessCanvasContext(370, 560);
    renderThreeZoneScene({
      ctx: hColor.ctx,
      descriptor: CRITERIA_PARTITION_BINS_SAMPLE as unknown as PrimitiveSampleDescriptor,
      canvasW: 370,
      timeMs: 5400,
      stressMode: false,
      showBBox: false,
    });
    const colorTexts = hColor.ops.filter((o) => o.op === 'fillText').map((o) => String(o.args[0]));
    expect(colorTexts).toContain('红色组(3)');
    expect(colorTexts).toContain('蓝色组(2)');
    expect(colorTexts).toContain('绿色组(1)');

    // 3c. 周期分组停在蓝色 & 点阵 L 形拐尺 4²=16
    const hCycle = createHeadlessCanvasContext(370, 560);
    renderThreeZoneScene({
      ctx: hCycle.ctx,
      descriptor: PATTERN_CYCLE_GNOMON_SAMPLE as unknown as PrimitiveSampleDescriptor,
      canvasW: 370,
      timeMs: 5600,
      stressMode: false,
      showBBox: false,
      subMode: 'periodic_group',
    });
    const cycleTexts = hCycle.ops.filter((o) => o.op === 'fillText').map((o) => String(o.args[0]));
    expect(cycleTexts).toContain('蓝色');

    const hGnomon = createHeadlessCanvasContext(370, 560);
    renderThreeZoneScene({
      ctx: hGnomon.ctx,
      descriptor: PATTERN_CYCLE_GNOMON_SAMPLE as unknown as PrimitiveSampleDescriptor,
      canvasW: 370,
      timeMs: 5600,
      stressMode: false,
      showBBox: false,
      subMode: 'square_gnomon',
    });
    const gnomonTexts = hGnomon.ops.filter((o) => o.op === 'fillText').map((o) => String(o.args[0]));
    expect(gnomonTexts).toContain('4²=16');

    // 3d. 间隔标尺两端不种 vs 封闭圆环 & 行程会师/追平 & 逻辑推理三科锁定
    const hLoop = createHeadlessCanvasContext(370, 560);
    const resLoop = renderThreeZoneScene({
      ctx: hLoop.ctx,
      descriptor: INTERVAL_BOUNDARY_RULER_SAMPLE as unknown as PrimitiveSampleDescriptor,
      canvasW: 370,
      timeMs: 5500,
      stressMode: false,
      showBBox: false,
      subMode: 'neither_or_loop',
    });
    expect(resLoop.bboxes.some((b) => b.id === 'interval-open-band')).toBe(true);
    expect(resLoop.bboxes.some((b) => b.id === 'interval-loop-band')).toBe(true);

    const hMeet = createHeadlessCanvasContext(370, 560);
    renderThreeZoneScene({
      ctx: hMeet.ctx,
      descriptor: DUAL_MOTION_TRACK_SAMPLE as unknown as PrimitiveSampleDescriptor,
      canvasW: 370,
      timeMs: 5500,
      stressMode: false,
      showBBox: false,
      subMode: 'meet_opposite',
    });
    const meetTexts = hMeet.ops.filter((o) => o.op === 'fillText').map((o) => String(o.args[0]));
    expect(meetTexts).toContain('180m');
    expect(meetTexts).toContain('会师!');

    const hLogic = createHeadlessCanvasContext(370, 560);
    renderThreeZoneScene({
      ctx: hLogic.ctx,
      descriptor: LOGIC_EXCLUSION_MATRIX_SAMPLE as unknown as PrimitiveSampleDescriptor,
      canvasW: 370,
      timeMs: 5600,
      stressMode: false,
      showBBox: false,
    });
    const logicTexts = hLogic.ops.filter((o) => o.op === 'fillText').map((o) => String(o.args[0]));
    expect(logicTexts).toContain('甲→英语 ✓');
    expect(logicTexts).toContain('乙→数学 ✓');
    expect(logicTexts).toContain('丙→语文 ✓');
  });

  it('4. 乱序随机 Seek 纯函数确定性：8 个子模式任意跳转后回到同一毫秒，BBox 与 Canvas 指令流 100% 一致', () => {
    const variants = collectAllVariantsF();
    const scrubTimes = [4820, 250, 5960, 1420, 3150, 0, 4820, 6000, 3150];

    for (const v of variants) {
      const baseline4820 = (() => {
        const h = createHeadlessCanvasContext(356, 560);
        const r = renderThreeZoneScene({
          ctx: h.ctx,
          descriptor: v.sample as unknown as PrimitiveSampleDescriptor,
          canvasW: 356,
          timeMs: 4820,
          stressMode: true,
          showBBox: true,
          subMode: v.subMode,
        });
        return { bboxes: r.bboxes, ops: h.ops };
      })();

      const baseline3150 = (() => {
        const h = createHeadlessCanvasContext(356, 560);
        const r = renderThreeZoneScene({
          ctx: h.ctx,
          descriptor: v.sample as unknown as PrimitiveSampleDescriptor,
          canvasW: 356,
          timeMs: 3150,
          stressMode: true,
          showBBox: true,
          subMode: v.subMode,
        });
        return { bboxes: r.bboxes, ops: h.ops };
      })();

      for (const t of scrubTimes) {
        const h = createHeadlessCanvasContext(356, 560);
        const r = renderThreeZoneScene({
          ctx: h.ctx,
          descriptor: v.sample as unknown as PrimitiveSampleDescriptor,
          canvasW: 356,
          timeMs: t,
          stressMode: true,
          showBBox: true,
          subMode: v.subMode,
        });
        expect(h.minFontSizePx, `${v.tag} font < 12px at ${t}ms`).toBeGreaterThanOrEqual(12);
        if (t === 4820) {
          expect(r.bboxes).toEqual(baseline4820.bboxes);
          expect(h.ops).toEqual(baseline4820.ops);
        }
        if (t === 3150) {
          expect(r.bboxes).toEqual(baseline3150.bboxes);
          expect(h.ops).toEqual(baseline3150.ops);
        }
      }
    }
  });

  it('5. 全矩阵防碰撞与防越界压测：8 子模式 × 4 宽度(324/356/370/416) × stressMode 开/关 × showBBox 开/关 × 全时间轴 -> Collisions=0 & OutOfBounds=0 & 字号>=12px', () => {
    const variants = collectAllVariantsF();
    const widths = [324, 356, 370, 416];
    let threeZoneFrames = 0;
    let standaloneZoneBFrames = 0;

    for (const v of variants) {
      for (const width of widths) {
        for (const stressMode of [false, true]) {
          for (const showBBox of [false, true]) {
            // A. 完整三区排版引擎扫描（0..6000ms 每 200ms 采样共 31 帧）
            for (let t = 0; t <= 6000; t += 200) {
              const h = createHeadlessCanvasContext(width, 640);
              const scene = renderThreeZoneScene({
                ctx: h.ctx,
                descriptor: v.sample as unknown as PrimitiveSampleDescriptor,
                canvasW: width,
                timeMs: t,
                stressMode,
                showBBox,
                subMode: v.subMode,
              });
              threeZoneFrames++;

              expect(h.minFontSizePx, `${v.tag} font < 12px`).toBeGreaterThanOrEqual(12);
              if (showBBox) {
                expect(scene.bboxes.filter((b) => b.role === 'zoneBadge')).toHaveLength(3);
              }

              if (scene.inspection.collisionCount > 0 || scene.inspection.outOfBoundsCount > 0) {
                throw new Error(
                  `[ThreeZone Violation] ${v.tag} @ w=${width}, t=${t}ms, stress=${stressMode}, showBBox=${showBBox} -> ` +
                    `collisions=${JSON.stringify(scene.inspection.collisions)}, ` +
                    `outOfBounds=${JSON.stringify(scene.inspection.outOfBounds)}`
                );
              }
            }

            // B. Zone B 独立紧凑视口直接调用严苛扫描（0.5px 容差 + 宿主角标防撞）
            const directTimes = [0, 500, 1200, 2100, 3000, 3800, 4600, 5400, 6000];
            const directZoneB: ZoneRect = {
              x: 8,
              y: 96,
              w: width,
              h: stressMode ? 220 : 198,
            };
            for (const t of directTimes) {
              const h = createHeadlessCanvasContext(width + 16, 420);
              const env: RenderEnv = {
                ctx: h.ctx,
                zoneB: directZoneB,
                timeMs: t,
                durationMs: 6000,
                stressMode,
                showBBox,
                subMode: v.subMode,
              };
              const boxes = v.sample.renderZoneB(env);
              standaloneZoneBFrames++;

              expect(h.minFontSizePx, `${v.tag} direct font < 12px`).toBeGreaterThanOrEqual(12);
              const cols = detectBBoxCollisions(boxes, 0.5);
              const oob = detectOutOfBounds(boxes, directZoneB, 8, 0.5);
              if (cols.length > 0 || oob.length > 0) {
                throw new Error(
                  `[Direct ZoneB Violation] ${v.tag} @ w=${width}, t=${t}ms, stress=${stressMode}, showBBox=${showBBox} -> ` +
                    `collisions=${JSON.stringify(cols)}, outOfBounds=${JSON.stringify(oob)}`
                );
              }

              if (showBBox) {
                const withBadge = [
                  ...boxes,
                  {
                    id: 'host-zone-badge',
                    role: 'zoneBadge' as const,
                    x: directZoneB.x + 4,
                    y: directZoneB.y + 2,
                    w: 122,
                    h: 16,
                  },
                ];
                expect(detectBBoxCollisions(withBadge, 0.5)).toEqual([]);
              }
            }
          }
        }
      }
    }

    expect(threeZoneFrames).toBe(8 * 4 * 2 * 2 * 31); // 3,968 帧三区全检
    expect(standaloneZoneBFrames).toBe(8 * 4 * 2 * 2 * 9); // 1,152 帧紧凑视口直检
  });
});
