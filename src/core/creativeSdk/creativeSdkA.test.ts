import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  createHeadlessCanvasContext,
  inspectSceneGraph,
  renderThreeZoneScene,
} from './layoutEngine';
import { renderObjectClusterZoneB } from './primitivesA';
import {
  buildQueueClusterConfig,
  FORMULA_STACK_SAMPLE,
  INTERACTION_GATE_SAMPLE,
  SAMPLE_SOL_BAGS_A,
  SAMPLES_A,
  VERTICAL_CALC_GRID_SAMPLE,
} from './samplesA';
import {
  extractSolReferences,
  resolveSolNumber,
  resolveSolPath,
  resolveSolPayload,
  resolveSolString,
  SolBindingError,
  validateDirectorJsonAgainstSol,
} from './solBinding';
import type { PrimitiveSampleDescriptor } from './types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface VariantCase {
  descriptor: PrimitiveSampleDescriptor;
  subMode?: string;
  gateState?: { resolved: boolean; selectedOption?: number | null };
  solBagKey: string;
  label: string;
}

function collectAllVariants(): VariantCase[] {
  const variants: VariantCase[] = [];
  for (const desc of SAMPLES_A) {
    if (desc.subModes && desc.subModes.length > 0) {
      for (const sm of desc.subModes) {
        variants.push({
          descriptor: desc,
          subMode: sm.key,
          solBagKey: `${desc.id}:${sm.key}`,
          label: `${desc.id}[${sm.key}]`,
        });
      }
    } else if (desc.id === 'interaction_gate') {
      variants.push({
        descriptor: desc,
        gateState: { resolved: false, selectedOption: null },
        solBagKey: desc.id,
        label: 'interaction_gate[unresolved]',
      });
      variants.push({
        descriptor: desc,
        gateState: { resolved: false, selectedOption: 0 },
        solBagKey: desc.id,
        label: 'interaction_gate[wrongHint]',
      });
      variants.push({
        descriptor: desc,
        gateState: { resolved: true, selectedOption: 1 },
        solBagKey: desc.id,
        label: 'interaction_gate[resolvedConfetti]',
      });
    } else {
      variants.push({
        descriptor: desc,
        solBagKey: desc.id,
        label: desc.id,
      });
    }
  }
  return variants;
}

describe('Creative SDK A - $sol.entities.* 单源数据绑定校验', () => {
  it('精确解析标量、数组下标与内联模板字符串，并对缺失字段抛出 SolBindingError', () => {
    const bag = {
      entities: {
        dividend: 74,
        divisor: 3,
        quotient: 24,
        remainder: 2,
        pair: [18, 24],
      },
    };

    expect(resolveSolPath(bag, '$sol.entities.dividend')).toBe(74);
    expect(resolveSolPath(bag, '$sol.entities.pair.1')).toBe(24);
    expect(resolveSolNumber(bag, '$sol.entities.quotient')).toBe(24);
    expect(
      resolveSolString(bag, '$sol.entities.dividend ÷ $sol.entities.divisor = $sol.entities.quotient …… $sol.entities.remainder')
    ).toBe('74 ÷ 3 = 24 …… 2');

    const payload = resolveSolPayload(bag, {
      q: '$sol.entities.quotient',
      expr: '验算: $sol.entities.quotient × $sol.entities.divisor + $sol.entities.remainder = $sol.entities.dividend',
    });
    expect(payload).toEqual({
      q: 24,
      expr: '验算: 24 × 3 + 2 = 74',
    });

    expect(() => resolveSolPath(bag, 'entities.dividend')).toThrow(SolBindingError);
    expect(() => resolveSolPath(bag, '$sol.entities.missingField')).toThrow(SolBindingError);
    expect(() => resolveSolPath(bag, '$sol.entities.pair.5')).toThrow(SolBindingError);
    expect(() => resolveSolPath(bag, '$sol.entities.toString')).toThrow(SolBindingError);
    expect(() => resolveSolPath(bag, '$sol.entities.constructor')).toThrow(SolBindingError);
  });

  it('全部 8 种标准图元（含全部子模式）的 sampleDirectorJson 均合法绑定 $sol.entities.*', () => {
    const variants = collectAllVariants();
    expect(SAMPLES_A).toHaveLength(8);

    for (const v of variants) {
      const bag = SAMPLE_SOL_BAGS_A[v.solBagKey];
      expect(bag, `Missing SolTruthBag for ${v.solBagKey}`).toBeDefined();

      const meta = v.descriptor.getSceneMeta(false, v.subMode);
      const report = validateDirectorJsonAgainstSol(meta.sampleDirectorJson, bag);
      expect(report.valid, `${v.label} validation errors: ${report.errors.join('; ')}`).toBe(true);
      expect(report.entityRefs.length).toBeGreaterThan(0);
      expect(extractSolReferences(meta.sampleDirectorJson).length).toBeGreaterThan(0);
    }
  });

  it('修改 $sol 单源字典数值时，图形渲染节点数自动同步更新（零硬编码脱节）', () => {
    const customBag = {
      entities: {
        partA: 5,
        pivot: 1,
        partB: 6,
        totalCount: 12,
      },
    };
    const cfg = buildQueueClusterConfig(customBag, false);
    const { ctx } = createHeadlessCanvasContext(390, 300);
    const boxes = renderObjectClusterZoneB(
      {
        ctx,
        zoneB: { x: 12, y: 40, w: 366, h: 220 },
        timeMs: 5500,
        durationMs: 6000,
        stressMode: false,
        showBBox: false,
      },
      cfg
    );
    const graphicNodes = boxes.filter((b) => b.role === 'graphic');
    expect(graphicNodes).toHaveLength(12);
  });
});

describe('Creative SDK A - 反模板红线源码命名扫描与算式严谨性校验', () => {
  const FORBIDDEN_THEME_TOKENS = [
    'chickenrabbit',
    'chicken',
    'rabbit',
    'treeplanting',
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
  ];

  it('核心引擎与渲染器代码（types / solBinding / layoutEngine / primitivesA）零应用题题材耦合命名', () => {
    const coreFiles = ['types.ts', 'solBinding.ts', 'layoutEngine.ts', 'primitivesA.ts'];

    for (const fileName of coreFiles) {
      const absPath = path.join(__dirname, fileName);
      const source = fs.readFileSync(absPath, 'utf8').toLowerCase();
      for (const token of FORBIDDEN_THEME_TOKENS) {
        const re = new RegExp(`\\b${token}\\b`, 'i');
        expect(re.test(source), `Forbidden theme identifier "${token}" found in ${fileName}`).toBe(false);
      }
      expect(source.includes('chickenrabbit'), `chickenRabbit substring in ${fileName}`).toBe(false);
      expect(source.includes('treeplanting'), `treePlanting substring in ${fileName}`).toBe(false);
      expect(source.includes('boatriver'), `boatRiver substring in ${fileName}`).toBe(false);
      expect(source.includes('watermelon'), `watermelon substring in ${fileName}`).toBe(false);
    }

    // 同时检查 samplesA.ts 剥离中文字符串字面量后的代码标识符，确保连样例变量名也 100% 通用数学化
    const samplesRaw = fs.readFileSync(path.join(__dirname, 'samplesA.ts'), 'utf8');
    const samplesCodeOnly = samplesRaw
      .replace(/'(?:\\.|[^'\\])*'/g, "''")
      .replace(/"(?:\\.|[^"\\])*"/g, '""')
      .replace(/`(?:\\.|[^`\\])*`/g, '``')
      .toLowerCase();
    for (const token of FORBIDDEN_THEME_TOKENS) {
      expect(
        samplesCodeOnly.includes(token),
        `Forbidden theme variable name "${token}" found in samplesA.ts identifiers`
      ).toBe(false);
    }
  });

  it('全部算式括号严格成对闭合，⑤ formula_stack 显式包含括号，且无连等号算术矛盾', () => {
    for (const v of collectAllVariants()) {
      for (const stressMode of [false, true]) {
        const meta = v.descriptor.getSceneMeta(stressMode, v.subMode);
        for (const row of meta.formulas) {
          let depth = 0;
          const joined = row.tokens.map((t) => t.text).join(' ');
          for (const ch of joined) {
            if (ch === '(' || ch === '（') depth++;
            if (ch === ')' || ch === '）') depth--;
            expect(depth, `Unbalanced closing paren in ${v.label}: ${joined}`).toBeGreaterThanOrEqual(0);
          }
          expect(depth, `Unclosed paren in ${v.label}: ${joined}`).toBe(0);

          // 严禁诸如 "24 - 6 = 18 ÷ 2 = 9" 未算完连等矛盾
          const eqCount = row.tokens.filter((t) => t.text.trim() === '=').length;
          expect(eqCount, `Multiple '=' in single formula row of ${v.label}: ${joined}`).toBeLessThanOrEqual(1);
        }
      }
    }

    const fStackMeta = FORMULA_STACK_SAMPLE.getSceneMeta(false);
    const step2Tokens = fStackMeta.formulas[1].tokens.map((t) => t.text);
    expect(step2Tokens[0]).toBe('(');
    expect(step2Tokens).toContain(')');
    expect(step2Tokens.join(' ')).toBe('( 22脚 - 16 ) ÷ 2 = 3只');
  });
});

describe('Creative SDK A - 随机 Seek 纯函数确定性与重点教学动效验真', () => {
  it('全部 8 种图元及子模式在乱序随机 Seek 下输出完全一致的 BBox 与 Canvas 绘制指令流', () => {
    const seekSequence = [4850, 320, 5920, 1750, 3000, 0, 4850, 1750, 3000];

    for (const v of collectAllVariants()) {
      const snapAt4850First = (() => {
        const h = createHeadlessCanvasContext(390, 560);
        const res = renderThreeZoneScene({
          ctx: h.ctx,
          descriptor: v.descriptor,
          canvasW: 390,
          timeMs: 4850,
          stressMode: true,
          showBBox: true,
          subMode: v.subMode,
          gateState: v.gateState,
        });
        return { bboxes: res.bboxes, ops: h.ops };
      })();

      for (const t of seekSequence) {
        const h = createHeadlessCanvasContext(390, 560);
        const res = renderThreeZoneScene({
          ctx: h.ctx,
          descriptor: v.descriptor,
          canvasW: 390,
          timeMs: t,
          stressMode: true,
          showBBox: true,
          subMode: v.subMode,
          gateState: v.gateState,
        });
        expect(h.minFontSizePx, `Font < 12px in ${v.label} at ${t}ms`).toBeGreaterThanOrEqual(12);
        if (t === 4850) {
          expect(res.bboxes).toEqual(snapAt4850First.bboxes);
          expect(h.ops).toEqual(snapAt4850First.ops);
        }
      }
    }
  });

  it('⑦ vertical_calc_grid 三个子模式（长除电梯落数 / 小棒捆十进位弧线 / 短除法 GCD&LCM）与 ⑥ 互动门禁精确生效', () => {
    // 1. 长除法 74 ÷ 3 = 24 …… 2：遮个位 -> 移挡板电梯落数 -> 余数 2
    const hEarly = createHeadlessCanvasContext(390, 560);
    const rEarly = renderThreeZoneScene({
      ctx: hEarly.ctx,
      descriptor: VERTICAL_CALC_GRID_SAMPLE,
      canvasW: 390,
      timeMs: 900,
      stressMode: false,
      showBBox: false,
      subMode: 'long_div',
    });
    expect(rEarly.bboxes.some((b) => b.id === 'ldiv-ones-shutter')).toBe(true);
    expect(rEarly.bboxes.some((b) => b.id === 'ldiv-q-tens')).toBe(true);

    const hLate = createHeadlessCanvasContext(390, 560);
    const rLate = renderThreeZoneScene({
      ctx: hLate.ctx,
      descriptor: VERTICAL_CALC_GRID_SAMPLE,
      canvasW: 390,
      timeMs: 5600,
      stressMode: false,
      showBBox: false,
      subMode: 'long_div',
    });
    expect(rLate.bboxes.some((b) => b.id === 'ldiv-ones-shutter')).toBe(false);
    expect(rLate.bboxes.some((b) => b.id === 'ldiv-drop-ones')).toBe(true);
    expect(rLate.bboxes.some((b) => b.id === 'ldiv-q-ones')).toBe(true);
    expect(rLate.bboxes.some((b) => b.id === 'ldiv-final-rem')).toBe(true);

    // 验证长除法 stressMode=true 窄屏下右下红色验算胶囊显式分两行且绝无孤立右括号折行
    const hStressNarrow = createHeadlessCanvasContext(320, 560);
    renderThreeZoneScene({
      ctx: hStressNarrow.ctx,
      descriptor: VERTICAL_CALC_GRID_SAMPLE,
      canvasW: 320,
      timeMs: 5600,
      stressMode: true,
      showBBox: true,
      subMode: 'long_div',
    });
    const drawnTexts = hStressNarrow.ops
      .filter((o) => o.op === 'fillText')
      .map((o) => String(o.args[0]).trim());
    expect(drawnTexts).toContain('商 24 余 2');
    expect(drawnTexts).toContain('验算 24×3+2=74');
    expect(drawnTexts.some((txt) => /^[）)\]】]$/.test(txt))).toBe(false);

    // 2. 进位加法 38 + 25 = 63：小棒面板 + 抛物弧线 + 进位 +1 + 结果十位个位
    const hCarry = createHeadlessCanvasContext(390, 560);
    const rCarry = renderThreeZoneScene({
      ctx: hCarry.ctx,
      descriptor: VERTICAL_CALC_GRID_SAMPLE,
      canvasW: 390,
      timeMs: 5200,
      stressMode: false,
      showBBox: false,
      subMode: 'carry_add',
    });
    expect(rCarry.bboxes.some((b) => b.id === 'cadd-sticks-panel')).toBe(true);
    expect(rCarry.bboxes.some((b) => b.id === 'cadd-carry-one')).toBe(true);
    expect(rCarry.bboxes.some((b) => b.id === 'cadd-res-ones')).toBe(true);
    expect(rCarry.bboxes.some((b) => b.id === 'cadd-res-tens')).toBe(true);

    // 3. 短除法 18 和 24：GCD 与 LCM 卡片完整呈现
    const hShort = createHeadlessCanvasContext(390, 560);
    const rShort = renderThreeZoneScene({
      ctx: hShort.ctx,
      descriptor: VERTICAL_CALC_GRID_SAMPLE,
      canvasW: 390,
      timeMs: 5600,
      stressMode: false,
      showBBox: false,
      subMode: 'short_div',
    });
    expect(rShort.bboxes.some((b) => b.id === 'sdiv-gcd-card')).toBe(true);
    expect(rShort.bboxes.some((b) => b.id === 'sdiv-lcm-card')).toBe(true);

    // 4. 互动卡点 3.0s 弹出 3 个 gate 选项，解锁后移除选项并渲染礼花与算式
    const hGatePaused = createHeadlessCanvasContext(390, 560);
    const rGatePaused = renderThreeZoneScene({
      ctx: hGatePaused.ctx,
      descriptor: INTERACTION_GATE_SAMPLE,
      canvasW: 390,
      timeMs: 3000,
      stressMode: false,
      showBBox: false,
      gateState: { resolved: false, selectedOption: null },
    });
    expect(rGatePaused.bboxes.filter((b) => b.role === 'gate')).toHaveLength(3);

    const hGateResolved = createHeadlessCanvasContext(390, 560);
    const rGateResolved = renderThreeZoneScene({
      ctx: hGateResolved.ctx,
      descriptor: INTERACTION_GATE_SAMPLE,
      canvasW: 390,
      timeMs: 3500,
      stressMode: false,
      showBBox: false,
      gateState: { resolved: true, selectedOption: 1 },
    });
    expect(rGateResolved.bboxes.filter((b) => b.role === 'gate')).toHaveLength(0);

    // 5. ⑤ formula_stack 点击彩色数字反向高亮图形组
    const hNoHi = createHeadlessCanvasContext(390, 560);
    renderThreeZoneScene({
      ctx: hNoHi.ctx,
      descriptor: FORMULA_STACK_SAMPLE,
      canvasW: 390,
      timeMs: 5200,
      stressMode: false,
      showBBox: false,
      highlightGroup: null,
    });
    const hWithHi = createHeadlessCanvasContext(390, 560);
    const resWithHi = renderThreeZoneScene({
      ctx: hWithHi.ctx,
      descriptor: FORMULA_STACK_SAMPLE,
      canvasW: 390,
      timeMs: 5200,
      stressMode: false,
      showBBox: false,
      highlightGroup: 'typeB',
    });
    expect(resWithHi.hitRegions.length).toBeGreaterThanOrEqual(6);
    expect(hWithHi.ops.length).toBeGreaterThan(hNoHi.ops.length);
  });

  it('inspectSceneGraph 能准确揪出人工构造的真实碰撞与越界违规', () => {
    const report = inspectSceneGraph(
      [
        { id: 'a', role: 'graphic', x: 20, y: 20, w: 50, h: 40 },
        { id: 'b', role: 'label', x: 45, y: 35, w: 60, h: 30 },
        { id: 'oob', role: 'pill', x: -10, y: 200, w: 40, h: 20 },
      ],
      { x: 0, y: 0, w: 360, h: 480 }
    );
    expect(report.collisionCount).toBe(1);
    expect(report.outOfBoundsCount).toBe(1);
  });
});

describe('Creative SDK A - 多宽度 × 超长文字压测 × 包围盒安全头带全帧零碰撞扫描', () => {
  it('在 320/360/390/430 四种视口宽度及 (stressMode × showBBox) 全组合下实现 0 碰撞、0 越界', () => {
    const variants = collectAllVariants();
    const widths = [320, 360, 390, 430];
    const modeCombos: Array<{ stressMode: boolean; showBBox: boolean; stepMs: number }> = [
      { stressMode: false, showBBox: false, stepMs: 300 },
      { stressMode: true, showBBox: false, stepMs: 300 },
      { stressMode: false, showBBox: true, stepMs: 300 },
      { stressMode: true, showBBox: true, stepMs: 150 }, // 最严苛红线组合加密至 41 帧/配置！
    ];

    let scannedFrames = 0;

    for (const v of variants) {
      for (const width of widths) {
        for (const combo of modeCombos) {
          for (let t = 0; t <= 6000; t += combo.stepMs) {
            const h = createHeadlessCanvasContext(width, 640);
            const result = renderThreeZoneScene({
              ctx: h.ctx,
              descriptor: v.descriptor,
              canvasW: width,
              timeMs: t,
              stressMode: combo.stressMode,
              showBBox: combo.showBBox,
              subMode: v.subMode,
              gateState: v.gateState,
            });
            scannedFrames++;

            if (combo.showBBox) {
              const badges = result.bboxes.filter((b) => b.role === 'zoneBadge');
              expect(badges).toHaveLength(3);
            }

            if (result.inspection.collisionCount > 0 || result.inspection.outOfBoundsCount > 0) {
              throw new Error(
                `[SceneGraph Violation] ${v.label} @ width=${width}, t=${t}ms, stress=${combo.stressMode}, showBBox=${combo.showBBox} -> ` +
                  `collisions=${JSON.stringify(result.inspection.collisions)}, outOfBounds=${JSON.stringify(result.inspection.outOfBounds)}`
              );
            }
          }
        }
      }
    }

    // 13 种变体 × 4 种视口宽度 × (21 + 21 + 21 + 41 = 104 帧) = 5,408 帧零碰撞零越界扫描！
    expect(scannedFrames).toBeGreaterThanOrEqual(5000);
  });
});
