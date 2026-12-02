/**
 * 标准黑板画图工具箱 · 图元演示与压测样例集 C（数与代数全补齐专员，orderNo: 15..19）
 *
 * 覆盖 5 个核心新图元（展开共 9 个视图变体）：
 * - ⑮ place_value_abacus     (orderNo: 15) : 整数 · 个十百千万计数器拨珠与四位分级读写 (20,408)
 * - ⑯ vertical_calc_advanced (orderNo: 16) : 连续退位减法(102-47) / 错位乘法(24×13) / 小数点对齐(3.6+1.45)
 * - ⑰ clever_calc_visualizer (orderNo: 17) : 凑整搭桥弯弧配对(25×13×4) / 乘法分配律面积拼合(36×7+64×7)
 * - ⑱ hundred_grid_percent   (orderNo: 18) : 10×10 百格阵染色三态互化 (65% ↔ 0.65 ↔ 13/20)
 * - ⑲ proportion_graph       (orderNo: 19) : 正比例过原点直线 vs 反比例光滑曲线与等积长方形变形
 */

import { clamp } from './layoutEngine';
import {
  renderCleverCalcVisualizer,
  renderHundredGridPercent,
  renderPlaceValueAbacus,
  renderProportionGraph,
  renderVerticalCalcAdvanced,
} from './primitivesC';
import { resolveSolNumber, resolveSolString, type SolTruthBag } from './solBinding';
import type { BBoxItem, FormulaRowSpec, PrimitiveSampleDescriptor, RenderEnv } from './types';

export interface ExtendedPrimitiveSample extends Omit<PrimitiveSampleDescriptor, 'id'> {
  id: string;
  domain: '数与代数';
  topicsCovered: string[];
}

interface CaptionTrackItem {
  t0: number;
  t1: number;
  spoken: string;
  action: string;
}

function pickCaption(tracks: readonly CaptionTrackItem[], timeMs: number): CaptionTrackItem {
  const tSec = clamp(timeMs, 0, 6000) / 1000;
  for (let i = 0; i < tracks.length; i++) {
    if (tSec >= tracks[i].t0 && tSec <= tracks[i].t1 + 0.005) {
      return tracks[i];
    }
  }
  return tracks[tracks.length - 1];
}

// ============================================================================
// 单源真理实体字典（严格三段式 $sol.entities.* 绑定）
// ============================================================================

export const SAMPLE_SOL_BAGS_C: Record<string, SolTruthBag> = {
  place_value_abacus: {
    entities: {
      targetNumber: 20408,
      formattedGrouped: '2|0408',
      wanBeads: 2,
      qianBeads: 0,
      baiBeads: 4,
      shiBeads: 0,
      geBeads: 8,
      readingChinese: '二万零四百零八',
    },
  },
  'vertical_calc_advanced:sub_borrow': {
    entities: {
      minuend: 102,
      subtrahend: 47,
      hundredsAfterBorrow: 0,
      tensTempBorrow: 10,
      tensAfterGive: 9,
      onesWithBorrow: 12,
      onesDiff: 5,
      tensDiff: 5,
      finalDiff: 55,
    },
  },
  'vertical_calc_advanced:mul_indent': {
    entities: {
      multiplicand: 24,
      multiplier: 13,
      multiplierOnes: 3,
      multiplierTensVal: 10,
      partialLayer1: 72,
      partialLayer2Shifted: 24,
      partialLayer2Actual: 240,
      finalProduct: 312,
    },
  },
  'vertical_calc_advanced:decimal_align': {
    entities: {
      augendRaw: '3.6',
      augendPadded: '3.60',
      addend: '1.45',
      hundredthsSum: 5,
      tenthsSum: 10,
      carryOnes: 1,
      finalDecimalSum: '5.05',
    },
  },
  'clever_calc_visualizer:pair_arch': {
    entities: {
      factorFirst: 25,
      factorMiddle: 13,
      factorLast: 4,
      pairedHundred: 100,
      finalProduct: 1300,
    },
  },
  'clever_calc_visualizer:distributive_rect': {
    entities: {
      widthA: 36,
      widthB: 64,
      commonHeight: 7,
      mergedWidth: 100,
      totalArea: 700,
    },
  },
  hundred_grid_percent: {
    entities: {
      totalCells: 100,
      fullTenRows: 6,
      extraSingleCells: 5,
      shadedCells: 65,
      percentStr: '65%',
      decimalStr: '0.65',
      rawFractionStr: '65/100',
      simplifiedFractionStr: '13/20',
    },
  },
  'proportion_graph:direct_line': {
    entities: {
      unitPriceK: 4,
      qty1: 1,
      cost1: 4,
      qty2: 2,
      cost2: 8,
      qty3: 3,
      cost3: 12,
      qty4: 4,
      cost4: 16,
    },
  },
  'proportion_graph:inverse_curve': {
    entities: {
      constantArea: 24,
      xValues: [1, 2, 3, 4, 6],
      yValues: [24, 12, 8, 6, 4],
      samplePairA: '2×12=24',
      samplePairB: '4×6=24',
    },
  },
};

// ============================================================================
// ⑮ place_value_abacus (orderNo: 15)
// ============================================================================

export const PLACE_VALUE_ABACUS_SAMPLE: ExtendedPrimitiveSample = {
  id: 'place_value_abacus',
  orderNo: 15,
  domain: '数与代数',
  topicsCovered: ['万以内及大数的认识', '数位顺序与四位分级', '中间有0的数读写规则'],
  badge: '⑮ 计数器拨珠与分级读写',
  subtitle: '四位分级虚线 · 空档补零 · 对齐汉字读写',
  coverageCount: 142,
  getSceneMeta(stressMode: boolean) {
    const bag = SAMPLE_SOL_BAGS_C.place_value_abacus;
    const wan = resolveSolNumber(bag, '$sol.entities.wanBeads');
    const bai = resolveSolNumber(bag, '$sol.entities.baiBeads');
    const ge = resolveSolNumber(bag, '$sol.entities.geBeads');
    const grouped = resolveSolString(bag, '$sol.entities.formattedGrouped');
    const numStr = String(resolveSolNumber(bag, '$sol.entities.targetNumber'));
    const readStr = resolveSolString(bag, '$sol.entities.readingChinese');

    const captions: CaptionTrackItem[] = [
      {
        t0: 0.0,
        t1: 0.85,
        spoken: '摆出万、千、百、十、个五档计数器，从右往左数四位画上红色分级虚线！',
        action: 'Abacus.initRods(places=["万","千","百","十","个"], splitAt=4)',
      },
      {
        t0: 0.85,
        t1: 2.3,
        spoken: `万位滑落 ${wan} 颗珠写 ${wan}，千位一颗也没有，高亮红框补 0 占位！`,
        action: `Abacus.dropBeads(wan=${wan}, qian=0[placeholder])`,
      },
      {
        t0: 2.3,
        t1: 3.6,
        spoken: `百位落 ${bai} 颗珠写 ${bai}，十位空档再补 0，个位落满 ${ge} 颗珠写 ${ge}！`,
        action: `Abacus.dropBeads(bai=${bai}, shi=0[placeholder], ge=${ge})`,
      },
      {
        t0: 3.6,
        t1: 6.0,
        spoken: `按级对齐读作“${readStr}”：空档必须写 0，中间 1 个或连续几个 0 都只读一个零！`,
        action: `Abacus.alignReading(write="${numStr}", read="${readStr}")`,
      },
    ];

    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 1200,
        prefix: '分级:',
        tokens: [
          { text: `${wan}万`, color: '#7C3AED', group: 'wan', pill: true },
          { text: '+' },
          { text: '0千(补零)', color: '#DC2626', group: 'zeroMid', pill: true },
          { text: '+' },
          { text: `${bai}百0十${ge}个`, color: '#2563EB', group: 'bai', pill: true },
          { text: '→' },
          { text: grouped, color: '#0F172A', group: 'all', pill: true },
        ],
      },
      {
        unlockMs: 3800,
        prefix: '读写:',
        tokens: [
          { text: numStr, color: '#2563EB', group: 'all', pill: true },
          { text: '=' },
          { text: readStr, color: '#059669', group: 'all', pill: true },
        ],
      },
    ];

    return {
      knownPills: stressMode
        ? [
            {
              text: `已知条件：计数器万位拨 ${wan} 颗珠、百位拨 ${bai} 颗珠、个位拨 ${ge} 颗珠，千位与十位均为空档`,
              color: '#7C3AED',
            },
            {
              text: '求解任务：用红色四位分级虚线正确写出这个五位数，并写出规范汉字读法',
              color: '#059669',
            },
          ]
        : [
            { text: `万位${wan}·百位${bai}·个位${ge}`, color: '#7C3AED' },
            { text: '千位十位空档', color: '#DC2626' },
            { text: '分级读写', color: '#059669' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'place_value_abacus',
          targetNumber: '$sol.entities.targetNumber',
          groupedFormat: '$sol.entities.formattedGrouped',
          beads: [
            '$sol.entities.wanBeads',
            '$sol.entities.qianBeads',
            '$sol.entities.baiBeads',
            '$sol.entities.shiBeads',
            '$sol.entities.geBeads',
          ],
          readingText: '$sol.entities.readingChinese',
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const bag = SAMPLE_SOL_BAGS_C.place_value_abacus;
    const wan = resolveSolNumber(bag, '$sol.entities.wanBeads');
    const qian = resolveSolNumber(bag, '$sol.entities.qianBeads');
    const bai = resolveSolNumber(bag, '$sol.entities.baiBeads');
    const shi = resolveSolNumber(bag, '$sol.entities.shiBeads');
    const ge = resolveSolNumber(bag, '$sol.entities.geBeads');
    const numStr = String(resolveSolNumber(bag, '$sol.entities.targetNumber'));
    const readStr = resolveSolString(bag, '$sol.entities.readingChinese');

    return renderPlaceValueAbacus(env, {
      columns: [
        { placeLabel: '万', digit: wan, readingToken: '二万', color: '#7C3AED', groupKey: 'wan' },
        { placeLabel: '千', digit: qian, readingToken: '零', color: '#DC2626', isZeroPlaceholder: true, groupKey: 'zeroMid' },
        { placeLabel: '百', digit: bai, readingToken: '四百', color: '#2563EB', groupKey: 'bai' },
        { placeLabel: '十', digit: shi, readingToken: '零', color: '#DC2626', isZeroPlaceholder: true, groupKey: 'zeroTens' },
        { placeLabel: '个', digit: ge, readingToken: '八', color: '#059669', groupKey: 'ge' },
      ],
      splitAfterIndex: 0,
      highTierLabel: '万级',
      lowTierLabel: '个级',
      zeroSlotTag: '补0',
      topStatusAt: (tSec) => {
        if (tSec < 0.85) {
          return env.stressMode
            ? '四位分级虚线就位：左为万级，右为个级（千、百、十、个）'
            : '红虚线四位分级：万级 ┆ 个级';
        }
        if (tSec < 3.6) {
          return env.stressMode
            ? '逐档滑珠：有珠写几，千位与十位无珠高亮空档必须写 0 占位'
            : '依次拨珠入杆：千位、十位空档补 0';
        }
        return env.stressMode
          ? '读写口诀：每级末尾0不读，中间1个或连续几个0都只读一个零'
          : `写作 ${numStr} · 读作：${readStr}`;
      },
      bottomReadingSummary: env.stressMode
        ? `写作 ${numStr}（2|0408） ↔ 读作：${readStr}（中间连续0也只读一个零）`
        : `写作 ${numStr} ↔ 读作：${readStr}`,
    });
  },
};

// ============================================================================
// ⑯ vertical_calc_advanced (orderNo: 16 · 3 个子模式)
// ============================================================================

export const VERTICAL_CALC_ADVANCED_SAMPLE: ExtendedPrimitiveSample = {
  id: 'vertical_calc_advanced',
  orderNo: 16,
  domain: '数与代数',
  topicsCovered: ['隔位连续退位减法', '两位数乘两位数竖式错位', '小数加减法小数点对齐与补零'],
  badge: '⑯ 竖式计算进阶三式',
  subtitle: '跨零连环借位 · 乘十错位 · 小数点磁吸线',
  coverageCount: 286,
  subModes: [
    { key: 'sub_borrow', label: '连续退位 102-47' },
    { key: 'mul_indent', label: '错位乘法 24×13' },
    { key: 'decimal_align', label: '小数对齐 3.6+1.45' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'sub_borrow';

    if (mode === 'mul_indent') {
      const bag = SAMPLE_SOL_BAGS_C['vertical_calc_advanced:mul_indent'];
      const a = resolveSolNumber(bag, '$sol.entities.multiplicand');
      const b = resolveSolNumber(bag, '$sol.entities.multiplier');
      const l1 = resolveSolNumber(bag, '$sol.entities.partialLayer1');
      const l2Actual = resolveSolNumber(bag, '$sol.entities.partialLayer2Actual');
      const prod = resolveSolNumber(bag, '$sol.entities.finalProduct');

      const captions: CaptionTrackItem[] = [
        {
          t0: 0.0,
          t1: 0.85,
          spoken: `列竖式计算 ${a} 乘 ${b}，百位、十位、个位严格按纵列对齐。`,
          action: `MulVertical.alignColumns(multiplicand=${a}, multiplier=${b})`,
        },
        {
          t0: 0.85,
          t1: 2.1,
          spoken: `第一层：先用个位上的 3 乘 ${a}，得 ${l1}，末位 2 对齐个位。`,
          action: `MulVertical.firstLayer(24 * 3 = ${l1}, align="ones")`,
        },
        {
          t0: 2.1,
          t1: 4.2,
          spoken: `第二层：十位 1 代表 1 个十(10)，积 24 沿十位轨滑下对准十位，个位虚线 [0] 省略不写！`,
          action: `MulVertical.secondLayerIndent(24 * 10 = ${l2Actual}, omitOnesZero=true)`,
        },
        {
          t0: 4.2,
          t1: 6.0,
          spoken: `最后上下两层按数位相加：${l1} 加 ${l2Actual} 等于 ${prod}！`,
          action: `MulVertical.sumPartials(${l1} + ${l2Actual} = ${prod})`,
        },
      ];

      return {
        knownPills: stressMode
          ? [
              { text: `已知条件：列竖式计算两位数乘两位数 ${a} × ${b}，注意第二层积的数位对齐`, color: '#2563EB' },
              { text: '核心算理：乘数十位上的数乘得的积，末位必须与十位对齐（个位0省略不写）', color: '#7C3AED' },
            ]
          : [
              { text: `被乘数 ${a}`, color: '#2563EB' },
              { text: `乘数 ${b}`, color: '#7C3AED' },
              { text: '两层错位相加', color: '#059669' },
            ],
        formulas: [
          {
            unlockMs: 1100,
            prefix: '分层:',
            tokens: [
              { text: `${a}×3=${l1}`, color: '#2563EB', group: 'layer1', pill: true },
              { text: '+' },
              { text: `${a}×10=${l2Actual}`, color: '#7C3AED', group: 'layer2', pill: true },
            ],
          },
          {
            unlockMs: 4300,
            prefix: '合积:',
            tokens: [
              { text: String(l1), color: '#2563EB', group: 'layer1', pill: true },
              { text: '+' },
              { text: String(l2Actual), color: '#7C3AED', group: 'layer2', pill: true },
              { text: '=' },
              { text: String(prod), color: '#059669', group: 'sum', pill: true },
            ],
          },
        ],
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'vertical_calc_advanced',
            subMode: 'mul_indent',
            multiplicand: '$sol.entities.multiplicand',
            multiplier: '$sol.entities.multiplier',
            layer1Product: '$sol.entities.partialLayer1',
            layer2Shifted: '$sol.entities.partialLayer2Shifted',
            layer2Actual: '$sol.entities.partialLayer2Actual',
            finalProduct: '$sol.entities.finalProduct',
          },
          null,
          2
        ),
      };
    }

    if (mode === 'decimal_align') {
      const bag = SAMPLE_SOL_BAGS_C['vertical_calc_advanced:decimal_align'];
      const aRaw = resolveSolString(bag, '$sol.entities.augendRaw');
      const aPad = resolveSolString(bag, '$sol.entities.augendPadded');
      const bStr = resolveSolString(bag, '$sol.entities.addend');
      const sumStr = resolveSolString(bag, '$sol.entities.finalDecimalSum');

      const captions: CaptionTrackItem[] = [
        {
          t0: 0.0,
          t1: 1.4,
          spoken: `红色竖直基准线穿过小数点，将 ${aRaw} 与 ${bStr} 的小数点咔哒一声精准对齐！`,
          action: `DecimalVertical.snapDecimalPoint(a="${aRaw}", b="${bStr}")`,
        },
        {
          t0: 1.4,
          t1: 2.55,
          spoken: `根据小数性质，在 ${aRaw} 的百分位自动补上灰色虚线 0，变成等值的 ${aPad}！`,
          action: `DecimalVertical.padTrailingZero("${aRaw}" -> "${aPad}")`,
        },
        {
          t0: 2.55,
          t1: 4.0,
          spoken: '从百分位算起：0+5=5；十分位 6+4=10，写 0 向个位进 1！',
          action: 'DecimalVertical.addFractionCols(hundredths=5, tenths=0, carry=1)',
        },
        {
          t0: 4.0,
          t1: 6.0,
          spoken: `小数点沿红色基准线直落点下，个位 3+1+1=5，最终结果等于 ${sumStr}！`,
          action: `DecimalVertical.dropDotAndSum(result="${sumStr}")`,
        },
      ];

      return {
        knownPills: stressMode
          ? [
              { text: `已知条件：一位小数 ${aRaw} 加上两位小数 ${bStr}，位数不同极易末位错位`, color: '#DC2626' },
              { text: '对齐法则：小数点对齐即相同数位对齐，位数空缺处补虚线 0 再相加', color: '#059669' },
            ]
          : [
              { text: `被加数 ${aRaw}`, color: '#DC2626' },
              { text: `加数 ${bStr}`, color: '#2563EB' },
              { text: '小数点对齐补0', color: '#059669' },
            ],
        formulas: [
          {
            unlockMs: 1600,
            prefix: '补位:',
            tokens: [
              { text: aRaw, color: '#DC2626', group: 'dot', pill: true },
              { text: '→' },
              { text: aPad, color: '#2563EB', group: 'pad', pill: true },
            ],
          },
          {
            unlockMs: 4100,
            prefix: '求和:',
            tokens: [
              { text: aPad, color: '#2563EB', group: 'pad', pill: true },
              { text: '+' },
              { text: bStr, color: '#334155', group: 'addend', pill: true },
              { text: '=' },
              { text: sumStr, color: '#059669', group: 'sum', pill: true },
            ],
          },
        ],
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'vertical_calc_advanced',
            subMode: 'decimal_align',
            augendRaw: '$sol.entities.augendRaw',
            augendPadded: '$sol.entities.augendPadded',
            addend: '$sol.entities.addend',
            carryOnes: '$sol.entities.carryOnes',
            finalSum: '$sol.entities.finalDecimalSum',
          },
          null,
          2
        ),
      };
    }

    // 默认子模式：sub_borrow (102 - 47 = 55)
    const bag = SAMPLE_SOL_BAGS_C['vertical_calc_advanced:sub_borrow'];
    const m = resolveSolNumber(bag, '$sol.entities.minuend');
    const s = resolveSolNumber(bag, '$sol.entities.subtrahend');
    const diff = resolveSolNumber(bag, '$sol.entities.finalDiff');

    const captions: CaptionTrackItem[] = [
      {
        t0: 0.0,
        t1: 1.1,
        spoken: `${m} 减 ${s}：先看个位 2 减 7 不够减，向十位借，可十位是 0 亮起红圈！`,
        action: 'SubBorrow.checkOnes(2 < 7, tensIsZero=true)',
      },
      {
        t0: 1.1,
        t1: 2.35,
        spoken: '十位没法借就转向百位借 1：百位 1 打红点变 0，十位接收 1 个百变成 10！',
        action: 'SubBorrow.borrowFromHundreds(hundreds: 1->0, tens: 0->10)',
      },
      {
        t0: 2.35,
        t1: 3.6,
        spoken: '十位 10 再借 1 给个位：十位打红点剩 9，个位合起来变成 12！',
        action: 'SubBorrow.borrowFromTens(tens: 10->9, ones: 2->12)',
      },
      {
        t0: 3.6,
        t1: 6.0,
        spoken: `现在好算了：个位 12-7=5，十位 9-4=5，连续退位得出结果 ${diff}！`,
        action: `SubBorrow.resolveSubtraction(ones=5, tens=5, diff=${diff})`,
      },
    ];

    return {
      knownPills: stressMode
        ? [
            { text: `已知条件：列竖式计算被减数中间有 0 的连续退位减法 ${m} − ${s}`, color: '#DC2626' },
            { text: '跨零退位关键：十位是 0 先向百位借 1 当 10，再借 1 给个位后十位剩 9', color: '#7C3AED' },
          ]
        : [
            { text: `被减数 ${m}`, color: '#DC2626' },
            { text: `减数 ${s}`, color: '#2563EB' },
            { text: '隔位连续退位', color: '#7C3AED' },
          ],
      formulas: [
        {
          unlockMs: 2500,
          prefix: '拆借:',
          tokens: [
            { text: '百0', color: '#DC2626', group: 'borrow', pill: true },
            { text: '·' },
            { text: '十9', color: '#7C3AED', group: 'borrow', pill: true },
            { text: '·' },
            { text: '个12', color: '#059669', group: 'borrow', pill: true },
          ],
        },
        {
          unlockMs: 4400,
          prefix: '求差:',
          tokens: [
            { text: String(m), color: '#DC2626', group: 'minuend', pill: true },
            { text: '−' },
            { text: String(s), color: '#2563EB', group: 'sub', pill: true },
            { text: '=' },
            { text: String(diff), color: '#059669', group: 'diff', pill: true },
          ],
        },
      ],
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'vertical_calc_advanced',
          subMode: 'sub_borrow',
          minuend: '$sol.entities.minuend',
          subtrahend: '$sol.entities.subtrahend',
          tensMid: '$sol.entities.tensTempBorrow',
          tensFinal: '$sol.entities.tensAfterGive',
          onesFinal: '$sol.entities.onesWithBorrow',
          finalDiff: '$sol.entities.finalDiff',
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'sub_borrow';

    if (mode === 'mul_indent') {
      return renderVerticalCalcAdvanced(env, {
        mode: 'mul_indent',
        placeHeaders: ['百', '十', '个'],
        multiplicandDigits: [null, 2, 4],
        multiplierDigits: [null, 1, 3],
        layer1Digits: [null, 7, 2],
        layer2ShiftedDigits: [2, 4],
        carryHundreds: 1,
        finalProductDigits: [3, 1, 2],
        ghostZeroTag: '0省',
        sideCard1TextAt: (tSec) =>
          tSec < 2.1 ? '① 个位3×24 = 72' : '① 第一层: 24×3=72',
        sideCard2TextAt: (tSec) => {
          if (tSec < 2.1) return '待算十位 1 个十…';
          if (tSec < 3.4) return '② 1个十=10, 对十位';
          if (tSec < 4.2) return '个位[0]省略不写';
          return '72 + 240 = 312';
        },
        topStatusAt: (tSec) => {
          if (tSec < 0.85) return env.stressMode ? '两位数乘两位数竖式：24 × 13 数位纵列对齐' : '竖式对齐：24 × 13';
          if (tSec < 2.1) return env.stressMode ? '第一层：高亮个位 3，算 24 × 3 = 72（末位对齐个位）' : '第一层：24 × 3 = 72';
          if (tSec < 4.2) return env.stressMode ? '第二层：十位 1 表 10，积 24 对准十位，个位[0]省略不写' : '第二层：1个十×24，对准十位';
          return env.stressMode ? '两层错位相加：72 + 240 = 312（十位 7+4 满十向百位进 1）' : '错位相加：72 + 240 = 312';
        },
        bottomSummaryText: env.stressMode
          ? '错位核心：十位乘得的 24 表 24 个十(240)，合得 312'
          : '24×3(72) + 24×10(240) = 312',
      });
    }

    if (mode === 'decimal_align') {
      return renderVerticalCalcAdvanced(env, {
        mode: 'decimal_align',
        placeHeaders: ['个', '.', '十分', '百分'],
        augendWhole: 3,
        augendTenths: 6,
        paddedHundredths: 0,
        addendWhole: 1,
        addendTenths: 4,
        addendHundredths: 5,
        carryOnes: 1,
        resultWhole: 5,
        resultTenths: 0,
        resultHundredths: 5,
        sideCard1TextAt: (tSec) =>
          tSec < 1.45 ? '红线锁死小数点！' : '百分位补虚线 0',
        sideCard2TextAt: (tSec) => {
          if (tSec < 2.6) return '3.6 → 3.60 等值';
          if (tSec < 4.0) return '十分位 6+4 进 1';
          return '小数点直落 → 5.05';
        },
        topStatusAt: (tSec) => {
          if (tSec < 1.4) return env.stressMode ? '红竖线穿过小数点磁吸对齐：绝不能把 6 和 5 末位乱对齐' : '红竖线磁吸：小数点咔哒对齐';
          if (tSec < 2.55) return env.stressMode ? '百分位空缺自动补灰色虚线 0：3.6 化为 3.60 对齐 1.45' : '空位补零：3.60 + 1.45';
          if (tSec < 4.0) return env.stressMode ? '从低位相加：百分位 0+5=5，十分位 6+4=10 写 0 进 1' : '逐位相加：十分位满十进 1';
          return env.stressMode ? '小数点沿红基准线直落点下，个位 3+1+1=5，得 5.05' : '对齐点下小数点：得 5.05';
        },
        bottomSummaryText: env.stressMode
          ? '小数加减铁律：小数点竖直对齐 + 末尾补0 = 5.05'
          : '3.60 + 1.45 = 5.05',
      });
    }

    return renderVerticalCalcAdvanced(env, {
      mode: 'sub_borrow',
      placeHeaders: ['百', '十', '个'],
      minuendDigits: [1, 0, 2],
      subtrahendDigits: [null, 4, 7],
      borrowedTopStates: {
        hundredsAfter: 0,
        tensMid: 10,
        tensFinal: 9,
        onesFinal: 12,
      },
      resultDigits: [null, 5, 5],
      sideCard1TextAt: (tSec) => {
        if (tSec < 1.1) return '个位 2<7，十位是0！';
        if (tSec < 2.35) return '① 百借1 → 十变10';
        return '② 十留9 → 个变12';
      },
      sideCard2TextAt: (tSec) => {
        if (tSec < 3.6) return '跨零连环借位中…';
        if (tSec < 4.55) return '个位: 12 − 7 = 5';
        return '十位: 9 − 4 = 5';
      },
      topStatusAt: (tSec) => {
        if (tSec < 1.1) return env.stressMode ? '个位 2<7 不够减，十位是 0 亮红圈无法直借，转向百位！' : '个位 2<7，十位是 0 转向百位借';
        if (tSec < 2.35) return env.stressMode ? '第一步：百位 1 打红点变 0，借 1 个百到十位变成 10' : '① 向百位借 1：百变0，十变10';
        if (tSec < 3.6) return env.stressMode ? '第二步：十位 10 再借 1 给个位，十位剩 9、个位变 12' : '② 十位再借 1：十变9，个变12';
        return env.stressMode ? '逐位相减：个位 12−7=5，十位 9−4=5，结果等于 55' : '12−7=5，9−4=5 → 得 55';
      },
      bottomSummaryText: env.stressMode
        ? '隔位退位口诀：看到0往前走，借1当10再退1留9 → 102−47=55'
        : '跨零退位：十位留 9 · 102 − 47 = 55',
    });
  },
};

// ============================================================================
// ⑰ clever_calc_visualizer (orderNo: 17 · 2 个子模式)
// ============================================================================

export const CLEVER_CALC_VISUALIZER_SAMPLE: ExtendedPrimitiveSample = {
  id: 'clever_calc_visualizer',
  orderNo: 17,
  domain: '数与代数',
  topicsCovered: ['乘法交换律与结合律凑整', '乘法分配律几何面积模型', '四则运算简便计算'],
  badge: '⑰ 简便运算搭桥与拼合',
  subtitle: '弯弧凑整配对 · 分配律同高拼矩形',
  coverageCount: 198,
  subModes: [
    { key: 'pair_arch', label: '凑整搭桥 25×13×4' },
    { key: 'distributive_rect', label: '分配律面积 36×7+64×7' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'pair_arch';

    if (mode === 'distributive_rect') {
      const bag = SAMPLE_SOL_BAGS_C['clever_calc_visualizer:distributive_rect'];
      const wA = resolveSolNumber(bag, '$sol.entities.widthA');
      const wB = resolveSolNumber(bag, '$sol.entities.widthB');
      const h = resolveSolNumber(bag, '$sol.entities.commonHeight');
      const sumW = resolveSolNumber(bag, '$sol.entities.mergedWidth');
      const area = resolveSolNumber(bag, '$sol.entities.totalArea');

      const captions: CaptionTrackItem[] = [
        {
          t0: 0.0,
          t1: 1.35,
          spoken: `把 ${wA}×${h} 和 ${wB}×${h} 看作两个高都是 ${h}、宽分别为 ${wA} 和 ${wB} 的长方形面积！`,
          action: `DistributiveRect.initRects(left=${wA}x${h}, right=${wB}x${h})`,
        },
        {
          t0: 1.35,
          t1: 3.35,
          spoken: `因为高都是 ${h} 完全等长，把两个长方形平移靠拢，严丝合缝拼成一个大长方形！`,
          action: `DistributiveRect.mergeCommonHeight(commonH=${h})`,
        },
        {
          t0: 3.35,
          t1: 4.65,
          spoken: `看大长方形的总宽：${wA} 加 ${wB} 刚好凑成整百 ${sumW}！`,
          action: `DistributiveRect.spanMergedWidth(${wA} + ${wB} = ${sumW})`,
        },
        {
          t0: 4.65,
          t1: 6.0,
          spoken: `大长方形面积就是 ${sumW} 乘高 ${h}，口算秒得 ${area}！这就是乘法分配律！`,
          action: `DistributiveRect.lockTotalArea(${sumW} * ${h} = ${area})`,
        },
      ];

      return {
        knownPills: stressMode
          ? [
              { text: `已知条件：简算 ${wA}×${h} + ${wB}×${h}，两项含有相同公因数 ${h}`, color: '#2563EB' },
              { text: `几何直觉：两个高均为 ${h} 的长方形拼合后总宽 ${wA}+${wB}=${sumW} 凑整速算`, color: '#059669' },
            ]
          : [
              { text: `左块 ${wA}×${h}`, color: '#2563EB' },
              { text: `右块 ${wB}×${h}`, color: '#EA580C' },
              { text: `同高 ${h} 拼合`, color: '#059669' },
            ],
        formulas: [
          {
            unlockMs: 3400,
            prefix: '拼宽:',
            tokens: [
              { text: `(${wA}+${wB})`, color: '#2563EB', group: 'width', pill: true },
              { text: '×' },
              { text: String(h), color: '#059669', group: 'height', pill: true },
              { text: '=' },
              { text: `${sumW}×${h}`, color: '#059669', group: 'merged', pill: true },
            ],
          },
          {
            unlockMs: 4700,
            prefix: '面积:',
            tokens: [
              { text: String(sumW), color: '#2563EB', group: 'width', pill: true },
              { text: '×' },
              { text: String(h), color: '#059669', group: 'height', pill: true },
              { text: '=' },
              { text: String(area), color: '#059669', group: 'area', pill: true },
            ],
          },
        ],
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'clever_calc_visualizer',
            subMode: 'distributive_rect',
            widthA: '$sol.entities.widthA',
            widthB: '$sol.entities.widthB',
            commonHeight: '$sol.entities.commonHeight',
            mergedWidth: '$sol.entities.mergedWidth',
            totalArea: '$sol.entities.totalArea',
          },
          null,
          2
        ),
      };
    }

    // 默认子模式：pair_arch (25 × 13 × 4 = 100 × 13 = 1300)
    const bag = SAMPLE_SOL_BAGS_C['clever_calc_visualizer:pair_arch'];
    const f1 = resolveSolNumber(bag, '$sol.entities.factorFirst');
    const f2 = resolveSolNumber(bag, '$sol.entities.factorMiddle');
    const f3 = resolveSolNumber(bag, '$sol.entities.factorLast');
    const p100 = resolveSolNumber(bag, '$sol.entities.pairedHundred');
    const ans = resolveSolNumber(bag, '$sol.entities.finalProduct');

    const captions: CaptionTrackItem[] = [
      {
        t0: 0.0,
        t1: 0.9,
        spoken: `观察连乘算式 ${f1} × ${f2} × ${f3}，如果硬算 ${f1}×${f2} 太麻烦啦！`,
        action: `PairArch.inspectTerms([${f1}, ${f2}, ${f3}])`,
      },
      {
        t0: 0.9,
        t1: 2.45,
        spoken: `架起彩色弯弧桥！一眼认出黄金搭档 ${f1} 和 ${f3}，相乘刚好凑成整百 ${p100}！`,
        action: `PairArch.buildBridge(pair=[${f1}, ${f3}], product=${p100})`,
      },
      {
        t0: 2.45,
        t1: 4.15,
        spoken: `用乘法交换律让 ${f1} 与 ${f3} 牵手合并成绿色胶囊 [${p100}]！`,
        action: `PairArch.swapAndCollapse("(${f1}*${f3})*${f2}" -> "${p100}*${f2}")`,
      },
      {
        t0: 4.15,
        t1: 6.0,
        spoken: `${p100} 乘 ${f2} 只需添两个 0，轻松口算得出 ${ans}！`,
        action: `PairArch.finishMentalCalc(${p100} * ${f2} = ${ans})`,
      },
    ];

    return {
      knownPills: stressMode
        ? [
            { text: `已知条件：简便计算连乘算式 ${f1} × ${f2} × ${f3}，寻找能凑成整百的因数对`, color: '#EA580C' },
            { text: `简算策略：利用乘法交换律将 ${f1} 与 ${f3} 搭桥配对凑出 ${p100} 再乘 ${f2}`, color: '#059669' },
          ]
        : [
            { text: `原式 ${f1}×${f2}×${f3}`, color: '#2563EB' },
            { text: `${f1}与${f3}黄金凑百`, color: '#EA580C' },
            { text: '交换律速算', color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 2500,
          prefix: '搭桥:',
          tokens: [
            { text: `${f1}×${f3}`, color: '#EA580C', group: 'pair', pill: true },
            { text: '×' },
            { text: String(f2), color: '#2563EB', group: 'rest', pill: true },
            { text: '=' },
            { text: `${p100}×${f2}`, color: '#059669', group: 'round', pill: true },
          ],
        },
        {
          unlockMs: 4300,
          prefix: '速算:',
          tokens: [
            { text: String(p100), color: '#059669', group: 'round', pill: true },
            { text: '×' },
            { text: String(f2), color: '#2563EB', group: 'rest', pill: true },
            { text: '=' },
            { text: String(ans), color: '#059669', group: 'ans', pill: true },
          ],
        },
      ],
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'clever_calc_visualizer',
          subMode: 'pair_arch',
          terms: [
            '$sol.entities.factorFirst',
            '$sol.entities.factorMiddle',
            '$sol.entities.factorLast',
          ],
          pairedRound: '$sol.entities.pairedHundred',
          finalProduct: '$sol.entities.finalProduct',
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'pair_arch';
    if (mode === 'distributive_rect') {
      return renderCleverCalcVisualizer(env, {
        mode: 'distributive_rect',
        widthA: 36,
        widthB: 64,
        commonHeight: 7,
        sumWidth: 100,
        totalArea: 700,
        braceMergedLabel: '总宽 36 + 64 = 100',
        topStatusAt: (tSec) => {
          if (tSec < 1.35) return env.stressMode ? '拆解为两个高均为 7 的长方形：左宽 36、右宽 64' : '两个高均为 7 的长方形：36×7 与 64×7';
          if (tSec < 3.35) return env.stressMode ? '同高长方形平滑靠拢拼合，公共高 7 严丝合缝对接' : '同高 7 平移对接，拼成一个大长方形';
          return env.stressMode ? '合并总宽 36+64=100，大长方形面积 = 100 × 7 = 700' : '大长方形宽 100 × 高 7 = 700';
        },
        bottomSummaryText: env.stressMode
          ? '乘法分配律几何本质：36×7 + 64×7 = (36+64)×7 = 700'
          : '(36 + 64) × 7 = 100 × 7 = 700',
      });
    }

    return renderCleverCalcVisualizer(env, {
      mode: 'pair_arch',
      terms: ['25', '13', '4'],
      operatorSymbol: '×',
      archBadgeText: '好朋友凑整 25×4=100',
      pairedRoundText: '100',
      remainingTermText: '13',
      finalResultText: '1300',
      topStatusAt: (tSec) => {
        if (tSec < 0.9) return env.stressMode ? '审题找特征：连乘算式 25 × 13 × 4 首尾藏着整百搭档' : '观察算式：25 × 13 × 4';
        if (tSec < 2.5) return env.stressMode ? '架起彩色弯弧桥：锁定首尾 25 与 4 配对凑成 100' : '弯弧搭桥：25 与 4 牵手凑 100';
        if (tSec < 4.2) return env.stressMode ? '乘法交换律移动合并：(25 × 4) × 13 = 100 × 13' : '交换合并：[100] × 13';
        return env.stressMode ? '整百口算秒出结果：100 × 13 = 1300' : '整百速算：100 × 13 = 1300';
      },
      bottomSummaryText: env.stressMode
        ? '凑整口诀：见 25 找 4 凑 100 → 25×4×13 = 1300'
        : '25 × 4 × 13 = 100 × 13 = 1300',
    });
  },
};

// ============================================================================
// ⑱ hundred_grid_percent (orderNo: 18)
// ============================================================================

export const HUNDRED_GRID_PERCENT_SAMPLE: ExtendedPrimitiveSample = {
  id: 'hundred_grid_percent',
  orderNo: 18,
  domain: '数与代数',
  topicsCovered: ['百分数的意义与读写', '两位小数百格直观模型', '百分数·小数·分数三态互化'],
  badge: '⑱ 百格阵三态互化',
  subtitle: '10×10波浪染色 · 百分数↔小数↔最简分数',
  coverageCount: 164,
  getSceneMeta(stressMode: boolean) {
    const bag = SAMPLE_SOL_BAGS_C.hundred_grid_percent;
    const shaded = resolveSolNumber(bag, '$sol.entities.shadedCells');
    const rows = resolveSolNumber(bag, '$sol.entities.fullTenRows');
    const singles = resolveSolNumber(bag, '$sol.entities.extraSingleCells');
    const pct = resolveSolString(bag, '$sol.entities.percentStr');
    const dec = resolveSolString(bag, '$sol.entities.decimalStr');
    const rawFrac = resolveSolString(bag, '$sol.entities.rawFractionStr');
    const simpFrac = resolveSolString(bag, '$sol.entities.simplifiedFractionStr');

    const captions: CaptionTrackItem[] = [
      {
        t0: 0.0,
        t1: 2.5,
        spoken: `10×10 共 100 小格方阵：波浪点亮 ${rows} 整行 60 格加 ${singles} 单格，一共涂色 ${shaded} 格！`,
        action: `HundredGrid.waveShade(rows=${rows}, singles=${singles}, total=${shaded}/100)`,
      },
      {
        t0: 2.5,
        t1: 3.6,
        spoken: `100 份里占 ${shaded} 份就是百分数 ${pct}；每格是 0.01，写成两位小数正是 ${dec}！`,
        action: `HundredGrid.syncPercentDecimal(percent="${pct}", decimal="${dec}")`,
      },
      {
        t0: 3.6,
        t1: 4.65,
        spoken: `写成分母是 100 的分数是 ${rawFrac}，观察分子分母还能继续约分！`,
        action: `HundredGrid.toRawFraction("${rawFrac}")`,
      },
      {
        t0: 4.65,
        t1: 6.0,
        spoken: `分子分母同时除以公因数 5，化为最简分数 ${simpFrac}！三态完美等值互化！`,
        action: `HundredGrid.simplifyFraction("${rawFrac}" -> "${simpFrac}")`,
      },
    ];

    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 2400,
        prefix: '百格:',
        tokens: [
          { text: pct, color: '#2563EB', group: 'pct', pill: true },
          { text: '=' },
          { text: dec, color: '#D97706', group: 'dec', pill: true },
          { text: '=' },
          { text: rawFrac, color: '#059669', group: 'frac', pill: true },
        ],
      },
      {
        unlockMs: 4700,
        prefix: '约分:',
        tokens: [
          { text: rawFrac, color: '#2563EB', group: 'frac', pill: true },
          { text: '→' },
          { text: '同除5', color: '#D97706', group: 'frac', pill: true },
          { text: '=' },
          { text: simpFrac, color: '#059669', group: 'frac', pill: true },
        ],
      },
    ];

    return {
      knownPills: stressMode
        ? [
            { text: `已知条件：10×10 百格方阵共有 100 个等大正方形小格，其中涂色点亮 ${shaded} 格`, color: '#2563EB' },
            { text: '互化目标：分别用百分数、小数和最简分数表示涂色部分占整张百格图的几分之几', color: '#059669' },
          ]
        : [
            { text: '10×10 共100格', color: '#2563EB' },
            { text: `点亮 ${shaded} 格`, color: '#10B981' },
            { text: '三态等值互化', color: '#D97706' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'hundred_grid_percent',
          totalCells: '$sol.entities.totalCells',
          shadedCells: '$sol.entities.shadedCells',
          percent: '$sol.entities.percentStr',
          decimal: '$sol.entities.decimalStr',
          rawFraction: '$sol.entities.rawFractionStr',
          simplifiedFraction: '$sol.entities.simplifiedFractionStr',
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    return renderHundredGridPercent(env, {
      shadedCount: 65,
      percentCardTitle: '百分数',
      percentValueText: '65%',
      decimalCardTitle: '小数',
      decimalValueText: '0.65',
      fractionCardTitle: '最简分数',
      rawFractionText: '65/100',
      simplifiedFractionText: '13/20',
      topStatusAt: (tSec) => {
        if (tSec < 2.5) return env.stressMode ? '百格阵波浪染色：6 整行(60格) + 5 单格 = 共点亮 65 格' : '波浪染色：6 整行 + 5 格 = 65 格';
        if (tSec < 4.65) return env.stressMode ? '100 格占 65 格：同步对应百分数 65%、两位小数 0.65 与 65/100' : '联动转换：65% ↔ 0.65 ↔ 65/100';
        return env.stressMode ? '分子分母同除以 5 约分到底：65/100 化简为最简分数 13/20' : '约分化简：65% = 0.65 = 13/20';
      },
      bottomEquivSummary: env.stressMode
        ? '三态等值闭环：65% = 0.65 = 65/100 = 13/20'
        : '65% ↔ 0.65 ↔ 13/20',
    });
  },
};

// ============================================================================
// ⑲ proportion_graph (orderNo: 19 · 2 个子模式)
// ============================================================================

export const PROPORTION_GRAPH_SAMPLE: ExtendedPrimitiveSample = {
  id: 'proportion_graph',
  orderNo: 19,
  domain: '数与代数',
  topicsCovered: ['正比例关系与过原点直线图像', '反比例关系与双曲线图像', '比值一定与乘积一定辨析'],
  badge: '⑲ 正比例直线与反比例曲线',
  subtitle: '过原点斜线 · 双曲线等积长方形变形',
  coverageCount: 118,
  subModes: [
    { key: 'direct_line', label: '正比例过原点直线' },
    { key: 'inverse_curve', label: '反比例曲线与等积矩形' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'direct_line';

    if (mode === 'inverse_curve') {
      const bag = SAMPLE_SOL_BAGS_C['proportion_graph:inverse_curve'];
      const area = resolveSolNumber(bag, '$sol.entities.constantArea');
      const pA = resolveSolString(bag, '$sol.entities.samplePairA');
      const pB = resolveSolString(bag, '$sol.entities.samplePairB');

      const captions: CaptionTrackItem[] = [
        {
          t0: 0.0,
          t1: 0.85,
          spoken: `长方形面积固定为 ${area}，展开横轴“长”与纵轴“宽”的直角坐标系。`,
          action: `InverseGraph.initAxes(constantArea=${area})`,
        },
        {
          t0: 0.85,
          t1: 3.0,
          spoken: '依次描出 (1,24)、(2,12)、(3,8)、(4,6)、(6,4)，长变大时宽反而变小！',
          action: 'InverseGraph.plotPoints([(1,24),(2,12),(3,8),(4,6),(6,4)])',
        },
        {
          t0: 3.0,
          t1: 5.0,
          spoken: `连点成光滑反比例曲线！看右侧预览舱：长方形由细高变扁宽，面积始终等于 ${area}！`,
          action: `InverseGraph.drawCurveAndMorphRect(product=${area})`,
        },
        {
          t0: 5.0,
          t1: 6.0,
          spoken: `总结规律：长×宽 = ${area}（乘积一定），反比例图像是一条光滑双曲线分支！`,
          action: `InverseGraph.lockInverseLaw("x * y = ${area}")`,
        },
      ];

      return {
        knownPills: stressMode
          ? [
              { text: `已知条件：用面积恒为 ${area} 的长方形探究长与宽的变化规律，依次取长 1, 2, 3, 4, 6`, color: '#7C3AED' },
              { text: '图像探究：在坐标系描点连线，观察反比例图像特征及对应长方形形状变化', color: '#EA580C' },
            ]
          : [
              { text: `长方形面积 ${area} 一定`, color: '#7C3AED' },
              { text: '长×宽=乘积一定', color: '#EA580C' },
              { text: '描点连反比例曲线', color: '#059669' },
            ],
        formulas: [
          {
            unlockMs: 2200,
            prefix: '等积:',
            tokens: [
              { text: pA, color: '#EA580C', group: 'pts', pill: true },
              { text: '=' },
              { text: pB, color: '#7C3AED', group: 'curve', pill: true },
            ],
          },
          {
            unlockMs: 4400,
            prefix: '规律:',
            tokens: [
              { text: '长×宽', color: '#7C3AED', group: 'curve', pill: true },
              { text: '=' },
              { text: `${area}(一定)`, color: '#059669', group: 'area', pill: true },
            ],
          },
        ],
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'proportion_graph',
            subMode: 'inverse_curve',
            constantArea: '$sol.entities.constantArea',
            xSeries: '$sol.entities.xValues',
            ySeries: '$sol.entities.yValues',
          },
          null,
          2
        ),
      };
    }

    // 默认子模式：direct_line (单价 k = 4 一定)
    const bag = SAMPLE_SOL_BAGS_C['proportion_graph:direct_line'];
    const k = resolveSolNumber(bag, '$sol.entities.unitPriceK');
    const c2 = resolveSolNumber(bag, '$sol.entities.cost2');
    const c4 = resolveSolNumber(bag, '$sol.entities.cost4');

    const captions: CaptionTrackItem[] = [
      {
        t0: 0.0,
        t1: 0.85,
        spoken: `单价每份 ${k} 元保持不变，横轴表示数量，纵轴表示总价，先标出原点 (0,0)。`,
        action: `DirectGraph.initAxes(origin=[0,0], unitPrice=${k})`,
      },
      {
        t0: 0.85,
        t1: 3.25,
        spoken: `依次描出 (1,${k})、(2,${c2})、(3,12)、(4,${c4})，右侧检验每组总价除以数量都等于 ${k}！`,
        action: `DirectGraph.plotRatioPoints(slope=${k})`,
      },
      {
        t0: 3.25,
        t1: 4.9,
        spoken: '把各点连起来：正好形成一条从原点 (0,0) 出发向右上延伸的笔直斜线！',
        action: 'DirectGraph.connectRayThroughOrigin()',
      },
      {
        t0: 4.9,
        t1: 6.0,
        spoken: `正比例核心特征：总价÷数量 = ${k}（比值一定），图像是过原点的斜向直线！`,
        action: `DirectGraph.lockDirectLaw("y / x = ${k}")`,
      },
    ];

    return {
      knownPills: stressMode
        ? [
            { text: `已知条件：单价恒为 ${k} 元/份不变，数量依次取 0, 1, 2, 3, 4 时对应总价同步倍增`, color: '#2563EB' },
            { text: '图像探究：在直角坐标系中描点连线，验证正比例关系图像是否经过原点 (0,0)', color: '#059669' },
          ]
        : [
            { text: `单价 ${k} 一定`, color: '#2563EB' },
            { text: '总价÷数量=比值一定', color: '#059669' },
            { text: '过原点(0,0)直线', color: '#DC2626' },
          ],
      formulas: [
        {
          unlockMs: 2200,
          prefix: '检验:',
          tokens: [
            { text: `${c2}÷2=${k}`, color: '#2563EB', group: 'ratio', pill: true },
            { text: '=' },
            { text: `${c4}÷4=${k}`, color: '#059669', group: 'ratio', pill: true },
          ],
        },
        {
          unlockMs: 4300,
          prefix: '特征:',
          tokens: [
            { text: '总价÷数量', color: '#2563EB', group: 'ratio', pill: true },
            { text: '=' },
            { text: `${k}(过原点直线)`, color: '#059669', group: 'line', pill: true },
          ],
        },
      ],
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'proportion_graph',
          subMode: 'direct_line',
          unitPriceK: '$sol.entities.unitPriceK',
          sampleQty2: '$sol.entities.qty2',
          sampleCost2: '$sol.entities.cost2',
          sampleQty4: '$sol.entities.qty4',
          sampleCost4: '$sol.entities.cost4',
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'direct_line';

    if (mode === 'inverse_curve') {
      return renderProportionGraph(env, {
        mode: 'inverse_curve',
        xAxisTitle: '长',
        yAxisTitle: '宽',
        maxX: 7,
        maxY: 24,
        yStep: 6,
        constantProduct: 24,
        points: [
          { x: 1, y: 24 },
          { x: 2, y: 12 },
          { x: 3, y: 8 },
          { x: 4, y: 6 },
          { x: 6, y: 4 },
        ],
        morphPanelTitle: '等积矩形变形',
        areaBadgeText: '面积=24一定',
        topStatusAt: (tSec) => {
          if (tSec < 0.85) return env.stressMode ? '长方形面积 24 一定：建立“长—宽”直角坐标系' : '面积 24 一定：探究长与宽关系';
          if (tSec < 3.0) return env.stressMode ? '描出 (1,24),(2,12),(3,8),(4,6),(6,4)，右侧同步预览长方形变形' : '描特征点：长扩大，宽缩小';
          return env.stressMode ? '连成光滑反比例曲线：任意一点围成的长方形面积恒为 24' : '光滑反比例曲线：长×宽 = 24 恒定';
        },
        bottomSummaryText: env.stressMode
          ? '反比例图像特征：x × y = 24（乘积一定）→ 光滑双曲线'
          : '乘积 24 一定 → 光滑反比例曲线',
      });
    }

    return renderProportionGraph(env, {
      mode: 'direct_line',
      xAxisTitle: '数量',
      yAxisTitle: '总价',
      maxX: 5,
      maxY: 20,
      yStep: 4,
      points: [
        { x: 0, y: 0 },
        { x: 1, y: 4 },
        { x: 2, y: 8 },
        { x: 3, y: 12 },
        { x: 4, y: 16 },
      ],
      checkRows: ['4÷1=4', '8÷2=4', '12÷3=4', '16÷4=4'],
      constantBadgeText: '比值 k=4 一定',
      topStatusAt: (tSec) => {
        if (tSec < 0.85) return env.stressMode ? '单价 4 一定：标出起点原点 (0,0)，数量为 0 时总价也是 0' : '单价一定：先标原点 (0,0)';
        if (tSec < 3.25) return env.stressMode ? '逐点描出 (1,4),(2,8),(3,12),(4,16)，检验每组比值均等于 4' : '描点检验：总价 ÷ 数量 = 4';
        return env.stressMode ? '连点成线：正比例图像是一条穿过原点 (0,0) 的斜向直线' : '连点成线：穿过原点 (0,0) 斜直线';
      },
      bottomSummaryText: env.stressMode
        ? '正比例图像特征：y ÷ x = 4（比值一定）→ 过原点(0,0)直线'
        : '比值 4 一定 → 过原点 (0,0) 斜向直线',
    });
  },
};

export const SAMPLES_C: ExtendedPrimitiveSample[] = [
  PLACE_VALUE_ABACUS_SAMPLE,
  VERTICAL_CALC_ADVANCED_SAMPLE,
  CLEVER_CALC_VISUALIZER_SAMPLE,
  HUNDRED_GRID_PERCENT_SAMPLE,
  PROPORTION_GRAPH_SAMPLE,
];
