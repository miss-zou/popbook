/**
 * 数与代数及通用互动 8 种标准黑板图元演示样例集（Samples A）
 * 包含标准精炼文案与超长题干压测文案（stressMode），所有数值均经由 $sol.entities.* 单源绑定派生。
 */

import {
  renderFormulaStackZoneB,
  renderFractionPieGridZoneB,
  renderInteractionGateZoneB,
  renderMatrixGridBoardZoneB,
  renderNumberBondTreeZoneB,
  renderObjectClusterZoneB,
  renderSegmentBarZoneB,
  renderVerticalCalcGridZoneB,
  type CarryAdditionGridConfig,
  type CurrencyClusterConfig,
  type FormulaStackVisualConfig,
  type FractionPieGridConfig,
  type InteractionGateConfig,
  type LongDivisionGridConfig,
  type MatrixGridBoardConfig,
  type NumberBondTreeConfig,
  type QueueClusterConfig,
  type SegmentBarConfig,
  type ShortDivisionGridConfig,
  type SurplusDeficitBarConfig,
} from './primitivesA';
import { resolveSolNumber, resolveSolPayload, resolveSolString, type SolTruthBag } from './solBinding';
import type { PrimitiveId, PrimitiveSampleDescriptor } from './types';

function pickCaption(
  timeMs: number,
  tracks: readonly { t0: number; t1: number; spoken: string; action: string }[]
): { spoken: string; action: string } {
  for (const item of tracks) {
    if (timeMs >= item.t0 && timeMs <= item.t1) {
      return item;
    }
  }
  return tracks[tracks.length - 1];
}

// ============================================================================
// 单源真理实体字典（供导演 JSON 校验与动态数值同步单测读取）
// ============================================================================

export const SAMPLE_SOL_BAGS_A: Record<string, SolTruthBag> = {
  'object_cluster:queue_group': {
    entities: {
      partA: 4,
      pivot: 1,
      partB: 5,
      totalCount: 10,
    },
  },
  'object_cluster:currency_coins': {
    entities: {
      note10Count: 1,
      note10Sum: 10,
      note1Count: 3,
      note1Sum: 3,
      coinJiaoCount: 5,
      coinJiaoYuan: 0.5,
      totalYuan: 13.5,
    },
  },
  segment_bar: {
    entities: {
      totalSum: 24,
      diffVal: 6,
      equalRemain: 18,
      baseVal: 9,
      largerVal: 15,
    },
  },
  'segment_bar:sum_diff': {
    entities: {
      totalSum: 24,
      diffVal: 6,
      equalRemain: 18,
      baseVal: 9,
      largerVal: 15,
    },
  },
  'segment_bar:surplus_deficit': {
    entities: {
      rateA: 3,
      surplusQty: 4,
      rateB: 4,
      deficitQty: 2,
      totalGap: 6,
      rateDiff: 1,
      recipientCount: 6,
      totalSupply: 22,
    },
  },
  fraction_pie_grid: {
    entities: {
      denominator: 8,
      removedParts: 5,
      remainParts: 3,
      ansFraction: '3/8',
    },
  },
  formula_stack: {
    entities: {
      unitCount: 8,
      totalSubUnits: 22,
      baseQuota: 2,
      detachedSubUnits: 16,
      remainSubUnits: 6,
      extraQuota: 2,
      typeBCount: 3,
      typeACount: 5,
    },
  },
  interaction_gate: {
    entities: {
      leftSpan: 4,
      rightSpan: 3,
      overlapCount: 1,
      totalCount: 6,
    },
  },
  'vertical_calc_grid:long_div': {
    entities: {
      dividend: 74,
      dividendTens: 7,
      dividendOnes: 4,
      divisor: 3,
      quotientTens: 2,
      firstProduct: 6,
      firstRemainder: 1,
      subDividend: 14,
      quotientOnes: 4,
      secondProduct: 12,
      secondProductTens: 1,
      secondProductOnes: 2,
      quotient: 24,
      remainder: 2,
    },
  },
  'vertical_calc_grid:carry_add': {
    entities: {
      augend: 38,
      augendTens: 3,
      augendOnes: 8,
      addend: 25,
      addendTens: 2,
      addendOnes: 5,
      onesSum: 13,
      carryTen: 1,
      resultOnes: 3,
      resultTens: 6,
      totalSum: 63,
    },
  },
  'vertical_calc_grid:short_div': {
    entities: {
      numA: 18,
      numB: 24,
      factor1: 2,
      midA: 9,
      midB: 12,
      factor2: 3,
      coprimeA: 3,
      coprimeB: 4,
      gcd: 6,
      lcm: 72,
    },
  },
  number_bond_tree: {
    entities: {
      minuend: 13,
      subtrahend: 6,
      splitTen: 10,
      splitOnes: 3,
      tenDiff: 4,
      finalResult: 7,
    },
  },
  matrix_grid_board: {
    entities: {
      centerVal: 15,
      topVal: 8,
      bottomVal: 22,
      leftVal: 14,
      rightVal: 16,
      pairSum: 30,
      crossCount: 5,
      crossSum: 75,
    },
  },
};

// ============================================================================
// ① object_cluster（实物/钱币/点阵组 · 422 题）
// ============================================================================

export function buildQueueClusterConfig(bag: SolTruthBag, stressMode: boolean): QueueClusterConfig {
  return resolveSolPayload(bag, {
    mode: 'queue_group' as const,
    segments: [
      {
        key: 'partA',
        count: '$sol.entities.partA' as unknown as number,
        color: '#2563EB',
        startMs: 120,
        endMs: 1450,
        labelText: stressMode ? '排在正前方的 $sol.entities.partA 位同学' : '前 $sol.entities.partA 人',
        labelPlacement: 'topLeft' as const,
      },
      {
        key: 'pivot',
        count: '$sol.entities.pivot' as unknown as number,
        color: '#EA580C',
        startMs: 1650,
        endMs: 2450,
        isFocusPivot: true,
        pivotBadge: '主',
        labelText: stressMode ? '主角自己 $sol.entities.pivot 人（不漏数）' : '★ 主角 $sol.entities.pivot 人',
        labelPlacement: 'bottomCenter' as const,
      },
      {
        key: 'partB',
        count: '$sol.entities.partB' as unknown as number,
        color: '#059669',
        startMs: 2700,
        endMs: 4150,
        labelText: stressMode ? '紧跟身后的 $sol.entities.partB 位同学' : '后 $sol.entities.partB 人',
        labelPlacement: 'topRight' as const,
      },
    ],
    convergeStartMs: 4300,
    convergeEndMs: 5400,
    totalGroupKey: 'total',
  });
}

export function buildCurrencyClusterConfig(bag: SolTruthBag, stressMode: boolean): CurrencyClusterConfig {
  return resolveSolPayload(bag, {
    mode: 'currency_coins' as const,
    rows: [
      {
        key: 'note10',
        shape: 'note' as const,
        faceLabel: '10元',
        count: '$sol.entities.note10Count' as unknown as number,
        color: '#0284C7',
        fillColor: '#E0F2FE',
        startMs: 120,
        endMs: 1350,
        subtotalLabel: stressMode
          ? '$sol.entities.note10Count张10元纸币=$sol.entities.note10Sum元'
          : '$sol.entities.note10Count张10元 = $sol.entities.note10Sum元',
      },
      {
        key: 'note1',
        shape: 'note' as const,
        faceLabel: '1元',
        count: '$sol.entities.note1Count' as unknown as number,
        color: '#059669',
        fillColor: '#ECFDF5',
        startMs: 1500,
        endMs: 2950,
        subtotalLabel: stressMode
          ? '$sol.entities.note1Count张1元纸币=$sol.entities.note1Sum元'
          : '$sol.entities.note1Count张1元 = $sol.entities.note1Sum元',
      },
      {
        key: 'coinJiao',
        shape: 'coin' as const,
        faceLabel: '1角',
        count: '$sol.entities.coinJiaoCount' as unknown as number,
        color: '#D97706',
        fillColor: '#FEF3C7',
        startMs: 3100,
        endMs: 4450,
        subtotalLabel: stressMode
          ? '$sol.entities.coinJiaoCount枚1角=$sol.entities.coinJiaoYuan元'
          : '$sol.entities.coinJiaoCount枚1角 = $sol.entities.coinJiaoYuan元',
      },
    ],
    convergeStartMs: 4600,
    summaryLabel: stressMode
      ? '元角归并: $sol.entities.note10Sum+$sol.entities.note1Sum+$sol.entities.coinJiaoYuan=$sol.entities.totalYuan元'
      : '合计: 10元 + 3元 + 0.5元 = $sol.entities.totalYuan元',
    totalGroupKey: 'totalYuan',
  });
}

export const OBJECT_CLUSTER_SAMPLE: PrimitiveSampleDescriptor = {
  id: 'object_cluster',
  orderNo: 1,
  domain: '数与代数',
  topicsCovered: ['整数', '小数', '应用题', '人民币元角分换算'],
  badge: '① 实物/钱币点阵',
  subtitle: '排队分群 · 元角分凑付清点',
  coverageCount: 422,
  subModes: [
    { key: 'queue_group', label: '排队分群 (4+1+5)' },
    { key: 'currency_coins', label: '元角分凑付 (13.5元)' },
  ],
  getSceneMeta(stressMode, subMode) {
    if (subMode === 'currency_coins') {
      const bag = SAMPLE_SOL_BAGS_A['object_cluster:currency_coins'];
      const tracks = [
        {
          t0: 0,
          t1: 1500,
          spoken: '先清点十元纸币：1 张 10 元，记作 10 元。',
          action: 'ObjectCluster.currencyRow(note10, count=1)',
        },
        {
          t0: 1500,
          t1: 3100,
          spoken: '再清点一元纸币：1、2、3，共 3 张 1 元，合 3 元。',
          action: 'ObjectCluster.currencyRow(note1, count=3)',
        },
        {
          t0: 3100,
          t1: 4600,
          spoken: '再数一角硬币：5 枚 1 角等于 5 角，换算成 0.5 元。',
          action: 'ObjectCluster.currencyRow(coin1Jiao, count=5 -> 0.5元)',
        },
        {
          t0: 4600,
          t1: 6000,
          spoken: '元与元相加、角归入小数位：10 + 3 + 0.5 = 13.5 元！',
          action: 'ObjectCluster.convergeCurrencyTotal(13.5元)',
        },
      ];

      return {
        knownPills: stressMode
          ? [
              {
                text: resolveSolString(bag, '条件①：文具盒付款含 $sol.entities.note10Count 张 10元纸币与 $sol.entities.note1Count 张 1元纸币'),
                color: '#0284C7',
              },
              {
                text: resolveSolString(bag, '条件②：另有 $sol.entities.coinJiaoCount 枚 1角硬币，按元角分换算求总金额'),
                color: '#D97706',
              },
            ]
          : [
              { text: resolveSolString(bag, '$sol.entities.note10Count 张 10元'), color: '#0284C7' },
              { text: resolveSolString(bag, '$sol.entities.note1Count 张 1元'), color: '#059669' },
              { text: resolveSolString(bag, '$sol.entities.coinJiaoCount 枚 1角'), color: '#D97706' },
            ],
        formulas: [
          {
            unlockMs: 1400,
            prefix: '① 换算:',
            tokens: [
              { text: resolveSolString(bag, '$sol.entities.coinJiaoCount角'), pill: true, color: '#D97706', group: 'coinJiao' },
              { text: '=' },
              { text: resolveSolString(bag, '$sol.entities.coinJiaoYuan元'), pill: true, color: '#D97706', group: 'coinJiao' },
            ],
          },
          {
            unlockMs: 4650,
            prefix: '② 合计:',
            tokens: [
              { text: resolveSolString(bag, '$sol.entities.note10Sum元'), pill: true, color: '#0284C7', group: 'note10' },
              { text: '+' },
              { text: resolveSolString(bag, '$sol.entities.note1Sum元'), pill: true, color: '#059669', group: 'note1' },
              { text: '+' },
              { text: resolveSolString(bag, '$sol.entities.coinJiaoYuan元'), pill: true, color: '#D97706', group: 'coinJiao' },
              { text: '=' },
              { text: resolveSolString(bag, '$sol.entities.totalYuan元'), pill: true, color: '#7C3AED', group: 'totalYuan' },
            ],
          },
        ],
        spokenCaptionAt: (t) => pickCaption(t, tracks).spoken,
        actionCaptionAt: (t) => pickCaption(t, tracks).action,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'object_cluster',
            subMode: 'currency_coins',
            rows: [
              { face: '10元', count: '$sol.entities.note10Count', subtotal: '$sol.entities.note10Sum' },
              { face: '1元', count: '$sol.entities.note1Count', subtotal: '$sol.entities.note1Sum' },
              { face: '1角', count: '$sol.entities.coinJiaoCount', subtotalYuan: '$sol.entities.coinJiaoYuan' },
            ],
            totalYuan: '$sol.entities.totalYuan',
          },
          null,
          2
        ),
      };
    }

    const bag = SAMPLE_SOL_BAGS_A['object_cluster:queue_group'];
    const tracks = [
      {
        t0: 0,
        t1: 1600,
        spoken: '先数排在前面的同学：1、2、3、4，一共 4 人。',
        action: 'ObjectCluster.staggerIn(partA=4, easeOutBack)',
      },
      {
        t0: 1600,
        t1: 2700,
        spoken: '别忘了中间站着主角自己，他也是关键的 1 个人！',
        action: 'ObjectCluster.focusPivot(pivot=1, scale=1.16)',
      },
      {
        t0: 2700,
        t1: 4300,
        spoken: '再往后数，主角身后还紧跟着 5 位同学。',
        action: 'ObjectCluster.staggerIn(partB=5, easeOutBack)',
      },
      {
        t0: 4300,
        t1: 6000,
        spoken: '把三段人数合起来：4 + 1 + 5 = 10 人！',
        action: 'ObjectCluster.convergeWrap(total=10)',
      },
    ];

    return {
      knownPills: stressMode
        ? [
            {
              text: resolveSolString(bag, '已知条件①：纵队里排在主角正前方的有 $sol.entities.partA 位同学'),
              color: '#2563EB',
            },
            {
              text: resolveSolString(
                bag,
                '已知条件②：中间是主角自己 $sol.entities.pivot 人，身后紧跟 $sol.entities.partB 位同学，求全队总人数'
              ),
              color: '#059669',
            },
          ]
        : [
            { text: resolveSolString(bag, '前段 $sol.entities.partA 人'), color: '#2563EB' },
            { text: resolveSolString(bag, '主角自己 $sol.entities.pivot 人'), color: '#EA580C' },
            { text: resolveSolString(bag, '后段 $sol.entities.partB 人'), color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 4400,
          prefix: '算式:',
          tokens: [
            { text: resolveSolString(bag, '$sol.entities.partA'), pill: true, color: '#2563EB', group: 'partA' },
            { text: '+' },
            { text: resolveSolString(bag, '$sol.entities.pivot'), pill: true, color: '#EA580C', group: 'pivot' },
            { text: '+' },
            { text: resolveSolString(bag, '$sol.entities.partB'), pill: true, color: '#059669', group: 'partB' },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.totalCount人'), pill: true, color: '#7C3AED', group: 'total' },
          ],
        },
      ],
      spokenCaptionAt: (t) => pickCaption(t, tracks).spoken,
      actionCaptionAt: (t) => pickCaption(t, tracks).action,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'object_cluster',
          subMode: 'queue_group',
          groups: [
            { key: 'partA', count: '$sol.entities.partA', color: '#2563EB' },
            { key: 'pivot', count: '$sol.entities.pivot', color: '#EA580C', focus: true },
            { key: 'partB', count: '$sol.entities.partB', color: '#059669' },
          ],
          totalCount: '$sol.entities.totalCount',
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env) {
    if (env.subMode === 'currency_coins') {
      const bag = SAMPLE_SOL_BAGS_A['object_cluster:currency_coins'];
      return renderObjectClusterZoneB(env, buildCurrencyClusterConfig(bag, env.stressMode));
    }
    const bag = SAMPLE_SOL_BAGS_A['object_cluster:queue_group'];
    return renderObjectClusterZoneB(env, buildQueueClusterConfig(bag, env.stressMode));
  },
};

// ============================================================================
// ② segment_bar（对比线段图 · 822 题）
// ============================================================================

export function buildSegmentBarConfig(bag: SolTruthBag, stressMode: boolean): SegmentBarConfig {
  return {
    labelA: '甲筐',
    labelB: '乙筐',
    baseValue: resolveSolNumber(bag, '$sol.entities.baseVal'),
    diffValue: resolveSolNumber(bag, '$sol.entities.diffVal'),
    totalValue: resolveSolNumber(bag, '$sol.entities.totalSum'),
    remainEqualSum: resolveSolNumber(bag, '$sol.entities.equalRemain'),
    unitSuffix: '个',
    diffMarkLabel: stressMode
      ? resolveSolString(bag, '大括号标差: 甲比乙多 $sol.entities.diffVal 个')
      : resolveSolString(bag, '多 $sol.entities.diffVal 个'),
    diffDetachedLabel: stressMode
      ? resolveSolString(bag, '移走多出的 $sol.entities.diffVal 个，两段对齐相等')
      : resolveSolString(bag, '✂ 切走 $sol.entities.diffVal 个'),
    equalResolvedLabel: stressMode
      ? resolveSolString(bag, '两相等段共 $sol.entities.equalRemain 个 → 乙 $sol.entities.baseVal 个、甲 $sol.entities.largerVal 个')
      : resolveSolString(bag, '平分得乙 $sol.entities.baseVal 个，甲 $sol.entities.largerVal 个'),
    groupKeys: {
      base: 'base',
      diff: 'diff',
      total: 'total',
    },
  };
}

export function buildSurplusDeficitConfig(
  bag: SolTruthBag,
  stressMode: boolean
): SurplusDeficitBarConfig {
  return {
    mode: 'surplus_deficit',
    labelPlanA: '方案①',
    labelPlanB: '方案②',
    planABarText: resolveSolString(bag, '每人$sol.entities.rateA个'),
    planBBarText: resolveSolString(bag, '每人$sol.entities.rateB个'),
    surplusTag: resolveSolString(bag, '+$sol.entities.surplusQty盈'),
    deficitTag: resolveSolString(bag, '-$sol.entities.deficitQty亏'),
    topStatusAt(timeMs) {
      if (timeMs < 1550) {
        return stressMode
          ? resolveSolString(bag, '方案① 每人分 $sol.entities.rateA 个苹果，离总量线还多出 +$sol.entities.surplusQty 个(盈)')
          : resolveSolString(bag, '方案①：每人分 $sol.entities.rateA 个，多出 +$sol.entities.surplusQty 个');
      }
      if (timeMs < 3000) {
        return stressMode
          ? resolveSolString(bag, '方案② 每人改分 $sol.entities.rateB 个，越过总量线还差 -$sol.entities.deficitQty 个(亏)')
          : resolveSolString(bag, '方案②：每人分 $sol.entities.rateB 个，还差 -$sol.entities.deficitQty 个');
      }
      return stressMode
        ? resolveSolString(bag, '右侧大括号合拢：一盈一亏总差 = $sol.entities.surplusQty + $sol.entities.deficitQty = $sol.entities.totalGap 个')
        : resolveSolString(bag, '一盈一亏总差 = $sol.entities.surplusQty + $sol.entities.deficitQty = $sol.entities.totalGap 个');
    },
    bottomConclusionAt(timeMs) {
      if (timeMs < 4400) {
        return stressMode
          ? resolveSolString(bag, '两次所需总数相差: 盈$sol.entities.surplusQty + 亏$sol.entities.deficitQty = $sol.entities.totalGap 个')
          : resolveSolString(bag, '总差大括号: 4 + 2 = $sol.entities.totalGap 个');
      }
      return stressMode
        ? resolveSolString(bag, '人数 = ($sol.entities.surplusQty+$sol.entities.deficitQty)÷($sol.entities.rateB-$sol.entities.rateA) = $sol.entities.recipientCount人（共$sol.entities.totalSupply个）')
        : resolveSolString(bag, '($sol.entities.surplusQty+$sol.entities.deficitQty)÷($sol.entities.rateB-$sol.entities.rateA) = $sol.entities.recipientCount 人（共$sol.entities.totalSupply个）');
    },
    groupKeys: {
      surplus: 'surplus',
      deficit: 'deficit',
      totalGap: 'totalGap',
      recipients: 'recipients',
    },
  };
}

export const SEGMENT_BAR_SAMPLE: PrimitiveSampleDescriptor = {
  id: 'segment_bar',
  orderNo: 2,
  domain: '数与代数',
  topicsCovered: ['应用题', '盈亏问题', '和差倍对比线段图', '四则运算'],
  badge: '② 对比线段图',
  subtitle: '和差标差平分 · 盈亏双方案对比',
  coverageCount: 822,
  subModes: [
    { key: 'sum_diff', label: '和差问题 (共24多6)' },
    { key: 'surplus_deficit', label: '盈亏问题 (盈4亏2)' },
  ],
  getSceneMeta(stressMode, subMode) {
    if (subMode === 'surplus_deficit') {
      const bag = SAMPLE_SOL_BAGS_A['segment_bar:surplus_deficit'];
      const tracks = [
        {
          t0: 0,
          t1: 1550,
          spoken: '方案①：每人分 3 个苹果，分完还多出 4 个（绿色 +4 盈）。',
          action: 'SegmentBar.planASurplus(rate=3, surplus=+4)',
        },
        {
          t0: 1550,
          t1: 3000,
          spoken: '方案②：每人改分 4 个，不仅分光多出的 4 个，还差 2 个（红色 -2 亏）！',
          action: 'SegmentBar.planBDeficit(rate=4, deficit=-2)',
        },
        {
          t0: 3000,
          t1: 4400,
          spoken: '看大括号：两次分配所需总数相差 4 + 2 = 6 个！',
          action: 'SegmentBar.braceTotalVariance(4 + 2 = 6)',
        },
        {
          t0: 4400,
          t1: 6000,
          spoken: '每人多分 4 - 3 = 1 个，总差 6 个除以 1，求出共有 6 人、22 个苹果！',
          action: 'SegmentBar.solveRecipients("(4 + 2) ÷ (4 - 3) = 6人")',
        },
      ];

      return {
        knownPills: stressMode
          ? [
              {
                text: resolveSolString(
                  bag,
                  '已知条件①：给小朋友分苹果，若每人分 $sol.entities.rateA 个则多出 $sol.entities.surplusQty 个（盈）'
                ),
                color: '#059669',
              },
              {
                text: resolveSolString(
                  bag,
                  '已知条件②：若每人分 $sol.entities.rateB 个则还差 $sol.entities.deficitQty 个（亏），求有几人和几个苹果'
                ),
                color: '#DC2626',
              },
            ]
          : [
              { text: resolveSolString(bag, '每人 $sol.entities.rateA 个多 $sol.entities.surplusQty 个'), color: '#059669' },
              { text: resolveSolString(bag, '每人 $sol.entities.rateB 个差 $sol.entities.deficitQty 个'), color: '#DC2626' },
              { text: '求人数与总数', color: '#7C3AED' },
            ],
        formulas: [
          {
            unlockMs: 3100,
            prefix: '① 总差:',
            tokens: [
              { text: resolveSolString(bag, '$sol.entities.surplusQty盈'), pill: true, color: '#059669', group: 'surplus' },
              { text: '+' },
              { text: resolveSolString(bag, '$sol.entities.deficitQty亏'), pill: true, color: '#DC2626', group: 'deficit' },
              { text: '=' },
              { text: resolveSolString(bag, '$sol.entities.totalGap个'), pill: true, color: '#7C3AED', group: 'totalGap' },
            ],
          },
          {
            unlockMs: 4500,
            prefix: '② 人数:',
            tokens: [
              { text: '(' },
              { text: resolveSolString(bag, '$sol.entities.surplusQty'), pill: true, color: '#059669', group: 'surplus' },
              { text: '+' },
              { text: resolveSolString(bag, '$sol.entities.deficitQty'), pill: true, color: '#DC2626', group: 'deficit' },
              { text: ')' },
              { text: '÷' },
              { text: '(' },
              { text: resolveSolString(bag, '$sol.entities.rateB'), pill: true, color: '#0284C7', group: 'recipients' },
              { text: '-' },
              { text: resolveSolString(bag, '$sol.entities.rateA'), pill: true, color: '#2563EB', group: 'recipients' },
              { text: ')' },
              { text: '=' },
              { text: resolveSolString(bag, '$sol.entities.recipientCount人'), pill: true, color: '#059669', group: 'recipients' },
            ],
          },
        ],
        spokenCaptionAt: (t) => pickCaption(t, tracks).spoken,
        actionCaptionAt: (t) => pickCaption(t, tracks).action,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'segment_bar',
            subMode: 'surplus_deficit',
            planA: { unitRate: '$sol.entities.rateA', surplus: '$sol.entities.surplusQty' },
            planB: { unitRate: '$sol.entities.rateB', deficit: '$sol.entities.deficitQty' },
            totalGap: '$sol.entities.totalGap',
            recipientCount: '$sol.entities.recipientCount',
            totalSupply: '$sol.entities.totalSupply',
          },
          null,
          2
        ),
      };
    }

    const bag = SAMPLE_SOL_BAGS_A['segment_bar:sum_diff'];
    const tracks = [
      {
        t0: 0,
        t1: 1450,
        spoken: '画出左端对齐的甲、乙两条线段，右端大括号标出总数 24 个。',
        action: 'SegmentBar.growAlignedBars(total=24)',
      },
      {
        t0: 1450,
        t1: 2800,
        spoken: '虚线对齐乙筐右端，上方大括号标出甲筐多出的 6 个。',
        action: 'SegmentBar.markBraceDiff(diff=6)',
      },
      {
        t0: 2800,
        t1: 4350,
        spoken: '先把多出的 6 个平滑切走移开，剩余总数变成 24 - 6 = 18 个！',
        action: 'SegmentBar.detachExcess(diff=6 -> remain=18)',
      },
      {
        t0: 4350,
        t1: 6000,
        spoken: '现在上下两条线段完全等长！18 ÷ 2 = 9，乙筐有 9 个，甲筐 15 个！',
        action: 'SegmentBar.equalDivide(18 / 2 = 9)',
      },
    ];

    return {
      knownPills: stressMode
        ? [
            {
              text: resolveSolString(bag, '已知条件①：甲、乙两筐合在一起清点共有 $sol.entities.totalSum 个'),
              color: '#059669',
            },
            {
              text: resolveSolString(bag, '已知条件②：甲筐比乙筐多装了 $sol.entities.diffVal 个，求乙筐和甲筐各装几个'),
              color: '#DC2626',
            },
          ]
        : [
            { text: resolveSolString(bag, '两筐共 $sol.entities.totalSum 个'), color: '#059669' },
            { text: resolveSolString(bag, '甲比乙多 $sol.entities.diffVal 个'), color: '#DC2626' },
            { text: '求两筐各几个', color: '#2563EB' },
          ],
      formulas: [
        {
          unlockMs: 2950,
          prefix: '① 去多:',
          tokens: [
            { text: resolveSolString(bag, '$sol.entities.totalSum'), pill: true, color: '#059669', group: 'total' },
            { text: '-' },
            { text: resolveSolString(bag, '$sol.entities.diffVal'), pill: true, color: '#DC2626', group: 'diff' },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.equalRemain'), pill: true, color: '#D97706', group: 'base' },
          ],
        },
        {
          unlockMs: 4450,
          prefix: '② 平分:',
          tokens: [
            { text: resolveSolString(bag, '$sol.entities.equalRemain'), pill: true, color: '#D97706', group: 'base' },
            { text: '÷' },
            { text: '2' },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.baseVal个'), pill: true, color: '#2563EB', group: 'base' },
          ],
        },
      ],
      spokenCaptionAt: (t) => pickCaption(t, tracks).spoken,
      actionCaptionAt: (t) => pickCaption(t, tracks).action,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'segment_bar',
          bars: [
            { label: '甲筐', base: '$sol.entities.baseVal', diff: '$sol.entities.diffVal' },
            { label: '乙筐', base: '$sol.entities.baseVal', diff: 0 },
          ],
          totalBrace: '$sol.entities.totalSum',
          remainAfterDetach: '$sol.entities.equalRemain',
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env) {
    if (env.subMode === 'surplus_deficit') {
      return renderSegmentBarZoneB(
        env,
        buildSurplusDeficitConfig(SAMPLE_SOL_BAGS_A['segment_bar:surplus_deficit'], env.stressMode)
      );
    }
    return renderSegmentBarZoneB(
      env,
      buildSegmentBarConfig(SAMPLE_SOL_BAGS_A['segment_bar:sum_diff'], env.stressMode)
    );
  },
};

// ============================================================================
// ③ fraction_pie_grid（等分圆饼/百格网 · 61 题）
// ============================================================================

export function buildFractionPieConfig(bag: SolTruthBag, stressMode: boolean): FractionPieGridConfig {
  return {
    totalParts: resolveSolNumber(bag, '$sol.entities.denominator'),
    removedParts: resolveSolNumber(bag, '$sol.entities.removedParts'),
    remainParts: resolveSolNumber(bag, '$sol.entities.remainParts'),
    removedLegendText: stressMode
      ? resolveSolString(bag, '已取走退淡: $sol.entities.removedParts 份 ($sol.entities.removedParts/$sol.entities.denominator)')
      : resolveSolString(bag, '分走: $sol.entities.removedParts 份 (5/8)'),
    remainLegendText: stressMode
      ? resolveSolString(bag, '绿边保留: $sol.entities.remainParts 份 ($sol.entities.ansFraction)')
      : resolveSolString(bag, '还剩: $sol.entities.remainParts 份 ($sol.entities.ansFraction)'),
    groupKeys: {
      whole: 'whole',
      removed: 'removed',
      remain: 'remain',
    },
  };
}

export const FRACTION_PIE_GRID_SAMPLE: PrimitiveSampleDescriptor = {
  id: 'fraction_pie_grid',
  orderNo: 3,
  domain: '数与代数',
  topicsCovered: ['分数', '分数的意义与读写', '同分母分数加减法'],
  badge: '③ 等分圆饼/百格',
  subtitle: '8等分切分 · 退淡分离 · 折线图例',
  coverageCount: 61,
  getSceneMeta(stressMode) {
    const bag = SAMPLE_SOL_BAGS_A.fraction_pie_grid;
    const tracks = [
      {
        t0: 0,
        t1: 1700,
        spoken: '把圆饼平均切成 8 等份，每一份都是整体的八分之一。',
        action: 'FractionPie.radialSplit(denominator=8)',
      },
      {
        t0: 1700,
        t1: 3750,
        spoken: '取走其中的 5 份，这 5 块扇形向外微移并退淡。',
        action: 'FractionPie.detachFade(removedParts=5, alpha=0.27)',
      },
      {
        t0: 3750,
        t1: 6000,
        spoken: '看翡翠绿描边的剩余扇形：还剩 3 份，折线引出八分之三！',
        action: 'FractionPie.highlightRemain(remainParts=3 -> 3/8)',
      },
    ];

    return {
      knownPills: stressMode
        ? [
            {
              text: resolveSolString(bag, '已知条件①：把一整张圆形薄饼严格平均切分成 $sol.entities.denominator 等份扇形'),
              color: '#2563EB',
            },
            {
              text: resolveSolString(bag, '已知条件②：分走了其中的 $sol.entities.removedParts 份，求剩余部分占整体的几分之几'),
              color: '#059669',
            },
          ]
        : [
            { text: resolveSolString(bag, '平均切 $sol.entities.denominator 等份'), color: '#2563EB' },
            { text: resolveSolString(bag, '分走 $sol.entities.removedParts 份'), color: '#DC2626' },
            { text: '求还剩几分之几', color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 3900,
          prefix: '算式:',
          tokens: [
            { text: '8/8', pill: true, color: '#2563EB', group: 'whole' },
            { text: '-' },
            { text: '5/8', pill: true, color: '#DC2626', group: 'removed' },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.ansFraction'), pill: true, color: '#059669', group: 'remain' },
          ],
        },
      ],
      spokenCaptionAt: (t) => pickCaption(t, tracks).spoken,
      actionCaptionAt: (t) => pickCaption(t, tracks).action,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'fraction_pie_grid',
          denominator: '$sol.entities.denominator',
          removedParts: '$sol.entities.removedParts',
          remainParts: '$sol.entities.remainParts',
          answerFraction: '$sol.entities.ansFraction',
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env) {
    return renderFractionPieGridZoneB(env, buildFractionPieConfig(SAMPLE_SOL_BAGS_A.fraction_pie_grid, env.stressMode));
  },
};

// ============================================================================
// ⑤ formula_stack（分步变色算式栈 · 616 题）
// ============================================================================

export function buildFormulaStackConfig(bag: SolTruthBag, stressMode: boolean): FormulaStackVisualConfig {
  return {
    unitCount: resolveSolNumber(bag, '$sol.entities.unitCount'),
    baseQuota: resolveSolNumber(bag, '$sol.entities.baseQuota'),
    extraQuota: resolveSolNumber(bag, '$sol.entities.extraQuota'),
    typeBCount: resolveSolNumber(bag, '$sol.entities.typeBCount'),
    badgeTypeA: '鸡',
    badgeTypeB: '兔',
    stageHints: {
      initial: resolveSolString(bag, '共 $sol.entities.unitCount 个头、地面 $sol.entities.totalSubUnits 只脚'),
      detached: resolveSolString(bag, '每只各抬 $sol.entities.baseQuota 脚 → 共抬起 $sol.entities.detachedSubUnits 只橙脚'),
      resolved: stressMode
        ? resolveSolString(bag, '地面剩 $sol.entities.remainSubUnits 脚归属 $sol.entities.typeBCount 只兔，点算式数字可反向高亮')
        : resolveSolString(bag, '剩 $sol.entities.remainSubUnits 脚 → 兔 $sol.entities.typeBCount 只、鸡 $sol.entities.typeACount 只（点数字联动）'),
    },
    bottomLegendText: stressMode
      ? resolveSolString(bag, '点击下方带括号算式彩色数字，反向高亮对应分组图形')
      : resolveSolString(bag, '🔗 点击下方彩色数字可反向高亮对应图形分组'),
    groupKeys: {
      units: 'units',
      totalSub: 'totalSub',
      detachedSub: 'detachedSub',
      typeB: 'typeB',
      typeA: 'typeA',
    },
  };
}

export const FORMULA_STACK_SAMPLE: PrimitiveSampleDescriptor = {
  id: 'formula_stack',
  orderNo: 5,
  domain: '数学思维',
  topicsCovered: ['鸡兔同笼', '假设抬脚法', '带括号多步四则运算'],
  badge: '⑤ 变色算式栈',
  subtitle: '显式括号多步推导 · 点数字反向高亮',
  coverageCount: 616,
  getSceneMeta(stressMode) {
    const bag = SAMPLE_SOL_BAGS_A.formula_stack;
    const tracks = [
      {
        t0: 0,
        t1: 1500,
        spoken: '笼中共有 8 个头、22 只脚，准备用假设抬脚法分步列式！',
        action: 'FormulaStack.initDualQuota(units=8, subUnits=22)',
      },
      {
        t0: 1500,
        t1: 3150,
        spoken: '第①步：8 只各抬 2 只脚，一共抬起 8 × 2 = 16 只脚！',
        action: 'FormulaStack.unlockRow1("8 × 2 = 16")',
      },
      {
        t0: 3150,
        t1: 4550,
        spoken: '第②步：先算括号内剩余脚数 (22 - 16) ÷ 2 = 3 只兔！',
        action: 'FormulaStack.unlockRow2("( 22 - 16 ) ÷ 2 = 3")',
      },
      {
        t0: 4550,
        t1: 6000,
        spoken: '第③步：总头数 8 - 3 = 5 只鸡！点击任意彩色数字观察图形高亮！',
        action: 'FormulaStack.unlockRow3("8 - 3 = 5")',
      },
    ];

    return {
      knownPills: stressMode
        ? [
            {
              text: resolveSolString(bag, '已知条件①：笼内鸡和兔合数共有 $sol.entities.unitCount 个头，地面共数出 $sol.entities.totalSubUnits 只脚'),
              color: '#D97706',
            },
            {
              text: resolveSolString(bag, '已知条件②：每只同时抬起 $sol.entities.baseQuota 只脚，用带括号分步算式求出兔和鸡各几只'),
              color: '#7C3AED',
            },
          ]
        : [
            { text: resolveSolString(bag, '共 $sol.entities.unitCount 个头'), color: '#D97706' },
            { text: resolveSolString(bag, '共 $sol.entities.totalSubUnits 只脚'), color: '#2563EB' },
            { text: resolveSolString(bag, '各抬 $sol.entities.baseQuota 只脚'), color: '#EA580C' },
          ],
      formulas: [
        {
          unlockMs: 1600,
          prefix: '① 抬脚:',
          tokens: [
            { text: resolveSolString(bag, '$sol.entities.unitCount头'), pill: true, color: '#D97706', group: 'units' },
            { text: '×' },
            { text: resolveSolString(bag, '$sol.entities.baseQuota') },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.detachedSubUnits脚'), pill: true, color: '#EA580C', group: 'detachedSub' },
          ],
        },
        {
          unlockMs: 3200,
          prefix: '② 求兔:',
          tokens: [
            { text: '(' },
            { text: resolveSolString(bag, '$sol.entities.totalSubUnits脚'), pill: true, color: '#2563EB', group: 'totalSub' },
            { text: '-' },
            { text: resolveSolString(bag, '$sol.entities.detachedSubUnits'), pill: true, color: '#EA580C', group: 'detachedSub' },
            { text: ')' },
            { text: '÷' },
            { text: resolveSolString(bag, '$sol.entities.extraQuota') },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.typeBCount只'), pill: true, color: '#7C3AED', group: 'typeB' },
          ],
        },
        {
          unlockMs: 4600,
          prefix: '③ 求鸡:',
          tokens: [
            { text: resolveSolString(bag, '$sol.entities.unitCount头'), pill: true, color: '#D97706', group: 'units' },
            { text: '-' },
            { text: resolveSolString(bag, '$sol.entities.typeBCount只'), pill: true, color: '#7C3AED', group: 'typeB' },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.typeACount只'), pill: true, color: '#059669', group: 'typeA' },
          ],
        },
      ],
      spokenCaptionAt: (t) => pickCaption(t, tracks).spoken,
      actionCaptionAt: (t) => pickCaption(t, tracks).action,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'formula_stack',
          interactiveReverseHighlight: true,
          unitCount: '$sol.entities.unitCount',
          totalSubUnits: '$sol.entities.totalSubUnits',
          steps: [
            '$sol.entities.unitCount × $sol.entities.baseQuota = $sol.entities.detachedSubUnits',
            '( $sol.entities.totalSubUnits - $sol.entities.detachedSubUnits ) ÷ $sol.entities.extraQuota = $sol.entities.typeBCount',
            '$sol.entities.unitCount - $sol.entities.typeBCount = $sol.entities.typeACount',
          ],
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env) {
    return renderFormulaStackZoneB(env, buildFormulaStackConfig(SAMPLE_SOL_BAGS_A.formula_stack, env.stressMode));
  },
};

// ============================================================================
// ⑥ interaction_gate（课堂互动卡点 · 3828 题全题库通用）
// ============================================================================

export function buildInteractionGateConfig(bag: SolTruthBag, stressMode: boolean): InteractionGateConfig {
  return {
    totalSlots: resolveSolNumber(bag, '$sol.entities.totalCount'),
    leftSpanCount: resolveSolNumber(bag, '$sol.entities.leftSpan'),
    rightSpanCount: resolveSolNumber(bag, '$sol.entities.rightSpan'),
    overlapSlotIndex: 3,
    overlapBadge: '焦',
    gateAtMs: 3000,
    promptQuestion: stressMode
      ? '🛑 3.0s思考卡点：焦点位被左右两框共数了几次？总人数怎么算？'
      : '🛑 3.0s互动卡点：焦点被圈了几次？总人数怎么算？',
    wrongGentleHint: '💡 温和提示：再看红圈焦点，蓝框数了1次，橙框又数了1次哦！',
    preGateStatusText: stressMode
      ? resolveSolString(bag, '左数前 $sol.entities.leftSpan 与右数后 $sol.entities.rightSpan 均含焦点，3.0s 触发思考门禁')
      : resolveSolString(bag, '左数 $sol.entities.leftSpan 人 + 右数 $sol.entities.rightSpan 人（中间重叠）'),
    postGateSuccessText: stressMode
      ? resolveSolString(bag, '🎉 答对续播！减去重复多算的 $sol.entities.overlapCount 次，全排共 $sol.entities.totalCount 人！')
      : resolveSolString(bag, '🎉 礼花解锁！4 + 3 - 1 = $sol.entities.totalCount 人！'),
    options: [
      { label: 'A. 只数1次：4 + 3 = 7 人', isCorrect: false },
      { label: 'B. 重数2次减1：4 + 3 - 1 = 6 人', isCorrect: true },
      { label: 'C. 漏数1次加1：4 + 3 + 1 = 8 人', isCorrect: false },
    ],
  };
}

export const INTERACTION_GATE_SAMPLE: PrimitiveSampleDescriptor = {
  id: 'interaction_gate',
  orderNo: 6,
  domain: '数学思维',
  topicsCovered: ['应用题', '排队重叠容斥', '课堂思考互动门禁'],
  badge: '⑥ 课堂互动卡点',
  subtitle: '3.0s精准停表 · 选错温和提示 · 礼花续播',
  coverageCount: 3828,
  getSceneMeta(stressMode) {
    const bag = SAMPLE_SOL_BAGS_A.interaction_gate;
    const tracks = [
      {
        t0: 0,
        t1: 1500,
        spoken: '从左边数起，蓝色框圈出前 4 个人，焦点排在第 4 个。',
        action: 'InteractionGate.sweepLeft(leftSpan=4)',
      },
      {
        t0: 1500,
        t1: 3000,
        spoken: '从右边数起，橙色框圈出后 3 个人……停下来想一想！',
        action: 'InteractionGate.pauseAtGate(3000ms)',
      },
      {
        t0: 3000,
        t1: 6000,
        spoken: '太棒啦！焦点被重复数了 2 次，4 + 3 - 1 = 6 人！',
        action: 'InteractionGate.celebrateConfettiAndResume(total=6)',
      },
    ];

    return {
      gateAtMs: 3000,
      knownPills: stressMode
        ? [
            {
              text: resolveSolString(bag, '已知条件①：一排同学领奖，从左往右数主角排在第 $sol.entities.leftSpan 个'),
              color: '#2563EB',
            },
            {
              text: resolveSolString(bag, '已知条件②：从右往左数主角排在第 $sol.entities.rightSpan 个，3.0s弹出课堂互动门禁'),
              color: '#EA580C',
            },
          ]
        : [
            { text: resolveSolString(bag, '从左数第 $sol.entities.leftSpan'), color: '#2563EB' },
            { text: resolveSolString(bag, '从右数第 $sol.entities.rightSpan'), color: '#EA580C' },
            { text: '3.0s 互动门禁', color: '#D97706' },
          ],
      formulas: [
        {
          unlockMs: 3400,
          prefix: '算式:',
          tokens: [
            { text: resolveSolString(bag, '$sol.entities.leftSpan'), pill: true, color: '#2563EB', group: 'leftSpan' },
            { text: '+' },
            { text: resolveSolString(bag, '$sol.entities.rightSpan'), pill: true, color: '#EA580C', group: 'rightSpan' },
            { text: '-' },
            { text: resolveSolString(bag, '$sol.entities.overlapCount'), pill: true, color: '#DC2626', group: 'overlap' },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.totalCount人'), pill: true, color: '#059669', group: 'total' },
          ],
        },
      ],
      spokenCaptionAt: (t) => pickCaption(t, tracks).spoken,
      actionCaptionAt: (t) => pickCaption(t, tracks).action,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'interaction_gate',
          gateAtMs: 3000,
          leftSpan: '$sol.entities.leftSpan',
          rightSpan: '$sol.entities.rightSpan',
          overlapDeduct: '$sol.entities.overlapCount',
          answerTotal: '$sol.entities.totalCount',
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env) {
    return renderInteractionGateZoneB(env, buildInteractionGateConfig(SAMPLE_SOL_BAGS_A.interaction_gate, env.stressMode));
  },
};

// ============================================================================
// ⑦ vertical_calc_grid（数位竖式与短除格 · 275 题 · 3 个子模式）
// ============================================================================

export function buildLongDivConfig(bag: SolTruthBag, stressMode: boolean): LongDivisionGridConfig {
  return {
    mode: 'long_div',
    dividendTens: resolveSolNumber(bag, '$sol.entities.dividendTens'),
    dividendOnes: resolveSolNumber(bag, '$sol.entities.dividendOnes'),
    divisor: resolveSolNumber(bag, '$sol.entities.divisor'),
    quotientTens: resolveSolNumber(bag, '$sol.entities.quotientTens'),
    firstProduct: resolveSolNumber(bag, '$sol.entities.firstProduct'),
    firstRemainder: resolveSolNumber(bag, '$sol.entities.firstRemainder'),
    combinedSubDividend: resolveSolNumber(bag, '$sol.entities.subDividend'),
    quotientOnes: resolveSolNumber(bag, '$sol.entities.quotientOnes'),
    secondProductTens: resolveSolNumber(bag, '$sol.entities.secondProductTens'),
    secondProductOnes: resolveSolNumber(bag, '$sol.entities.secondProductOnes'),
    finalRemainder: resolveSolNumber(bag, '$sol.entities.remainder'),
    stepCallouts: {
      maskAndTryTens: stressMode
        ? '① 挡板先遮个位4，十位 7÷3 商 2 写十位顶上'
        : '① 遮个位4，十位 7÷3 商 2',
      subAndCheckRem: stressMode
        ? '② 2×3=6 相减余 1，核验余数 1 < 除数 3'
        : '② 2×3=6，相减余 1 (<3)',
      elevatorDropOnes: stressMode
        ? '③ 移开挡板，个位 4 乘绿箭头电梯落到 1 右侧拼 14'
        : '③ 个位 4 乘电梯下落拼成 14',
      finalQuotientRem: stressMode
        ? '④ 14÷3 商 4，4×3=12，相减得余数 2'
        : '④ 商 4，14-12 得余数 2',
    },
    verifySummaryText: stressMode
      ? resolveSolString(bag, '商 $sol.entities.quotient 余 $sol.entities.remainder（验算 $sol.entities.quotient×$sol.entities.divisor+$sol.entities.remainder=$sol.entities.dividend）')
      : resolveSolString(bag, '结果: $sol.entities.quotient …… $sol.entities.remainder'),
  };
}

export function buildCarryAddConfig(bag: SolTruthBag, stressMode: boolean): CarryAdditionGridConfig {
  return {
    mode: 'carry_add',
    augendTens: resolveSolNumber(bag, '$sol.entities.augendTens'),
    augendOnes: resolveSolNumber(bag, '$sol.entities.augendOnes'),
    addendTens: resolveSolNumber(bag, '$sol.entities.addendTens'),
    addendOnes: resolveSolNumber(bag, '$sol.entities.addendOnes'),
    carryValue: resolveSolNumber(bag, '$sol.entities.carryTen'),
    resultTens: resolveSolNumber(bag, '$sol.entities.resultTens'),
    resultOnes: resolveSolNumber(bag, '$sol.entities.resultOnes'),
    bundleBadgeText: '满10捆1',
    bottomCaptionAt(timeMs) {
      if (timeMs < 1300) {
        return stressMode ? '左侧摆 3捆8根 与 2捆5根，右侧对准十位与个位' : '摆小棒：38 与 25 数位对齐';
      }
      if (timeMs < 3850) {
        return stressMode
          ? '个位 8+5=13 满10根红绳捆1捆，沿红弧线飞入十位进 1，个位落 3'
          : '8+5满10捆1捆 → 红弧线飞入十位进1，个位落3';
      }
      return stressMode
        ? '十位 3 + 2 + 进位1 = 6，最终结果等于 63'
        : '十位 3 + 2 + 1 = 6，得 63！';
    },
  };
}

export function buildShortDivConfig(bag: SolTruthBag, stressMode: boolean): ShortDivisionGridConfig {
  return {
    mode: 'short_div',
    numA: resolveSolNumber(bag, '$sol.entities.numA'),
    numB: resolveSolNumber(bag, '$sol.entities.numB'),
    factor1: resolveSolNumber(bag, '$sol.entities.factor1'),
    midA: resolveSolNumber(bag, '$sol.entities.midA'),
    midB: resolveSolNumber(bag, '$sol.entities.midB'),
    factor2: resolveSolNumber(bag, '$sol.entities.factor2'),
    coprimeA: resolveSolNumber(bag, '$sol.entities.coprimeA'),
    coprimeB: resolveSolNumber(bag, '$sol.entities.coprimeB'),
    gcdValue: resolveSolNumber(bag, '$sol.entities.gcd'),
    lcmValue: resolveSolNumber(bag, '$sol.entities.lcm'),
    gcdCardText: stressMode
      ? resolveSolString(bag, '左侧公因数乘积 GCD = $sol.entities.factor1×$sol.entities.factor2 = $sol.entities.gcd')
      : resolveSolString(bag, 'GCD = $sol.entities.factor1 × $sol.entities.factor2 = $sol.entities.gcd'),
    lcmCardText: stressMode
      ? resolveSolString(bag, 'L形外圈乘积 LCM = $sol.entities.factor1×$sol.entities.factor2×$sol.entities.coprimeA×$sol.entities.coprimeB = $sol.entities.lcm')
      : resolveSolString(bag, 'LCM = 2×3×3×4 = $sol.entities.lcm'),
  };
}

export const VERTICAL_CALC_GRID_SAMPLE: PrimitiveSampleDescriptor = {
  id: 'vertical_calc_grid',
  orderNo: 7,
  domain: '数与代数',
  topicsCovered: ['竖式计算', '四则运算', '有余数长除法', '进位加法与短除法'],
  badge: '⑦ 数位竖式格',
  subtitle: '长除试商落数 · 捆十进位 · 短除法',
  coverageCount: 275,
  subModes: [
    { key: 'long_div', label: '厂字长除 (74÷3)' },
    { key: 'carry_add', label: '捆十进位加 (38+25)' },
    { key: 'short_div', label: '短除法 (18与24)' },
  ],
  getSceneMeta(stressMode, subMode) {
    if (subMode === 'carry_add') {
      const bag = SAMPLE_SOL_BAGS_A['vertical_calc_grid:carry_add'];
      const tracks = [
        {
          t0: 0,
          t1: 1300,
          spoken: '把 38 和 25 按十位、个位严格对齐，左边同步摆出小棒。',
          action: 'VerticalCalc.alignColumns(38 + 25)',
        },
        {
          t0: 1300,
          t1: 2700,
          spoken: '先算个位 8 + 5：凑满 10 根单棒自动用红绳捆成 1 捆！',
          action: 'VerticalCalc.bundleTenSticks(8 + 5 -> 1捆 + 3根)',
        },
        {
          t0: 2700,
          t1: 4200,
          spoken: '新捆的 1 十沿红色抛物弧线飞到十位横线上变成进位小 1，个位写 3！',
          action: 'VerticalCalc.parabolicCarryArc(+1 -> tens, ones=3)',
        },
        {
          t0: 4200,
          t1: 6000,
          spoken: '再算十位：3 加 2 再加上进位小 1 等于 6，得数是 63！',
          action: 'VerticalCalc.resolveTens(3 + 2 + 1 = 6 -> 63)',
        },
      ];

      return {
        knownPills: stressMode
          ? [
              {
                text: resolveSolString(bag, '已知条件①：两位数进位加法，被加数为 $sol.entities.augend（3捆十根与8根单棒）'),
                color: '#2563EB',
              },
              {
                text: resolveSolString(bag, '已知条件②：加数为 $sol.entities.addend（2捆十根与5根单棒），演示个位满十进一竖式'),
                color: '#059669',
              },
            ]
          : [
              { text: resolveSolString(bag, '被加数 $sol.entities.augend'), color: '#2563EB' },
              { text: resolveSolString(bag, '加数 $sol.entities.addend'), color: '#059669' },
              { text: '满十捆一进位', color: '#DC2626' },
            ],
        formulas: [
          {
            unlockMs: 3350,
            prefix: '① 个位:',
            tokens: [
              { text: resolveSolString(bag, '$sol.entities.augendOnes'), pill: true, color: '#2563EB' },
              { text: '+' },
              { text: resolveSolString(bag, '$sol.entities.addendOnes'), pill: true, color: '#059669' },
              { text: '=' },
              { text: resolveSolString(bag, '$sol.entities.onesSum'), pill: true, color: '#DC2626' },
            ],
          },
          {
            unlockMs: 4600,
            prefix: '② 合计:',
            tokens: [
              { text: resolveSolString(bag, '$sol.entities.augend'), pill: true, color: '#2563EB' },
              { text: '+' },
              { text: resolveSolString(bag, '$sol.entities.addend'), pill: true, color: '#059669' },
              { text: '=' },
              { text: resolveSolString(bag, '$sol.entities.totalSum'), pill: true, color: '#7C3AED' },
            ],
          },
        ],
        spokenCaptionAt: (t) => pickCaption(t, tracks).spoken,
        actionCaptionAt: (t) => pickCaption(t, tracks).action,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'vertical_calc_grid',
            subMode: 'carry_add',
            augend: '$sol.entities.augend',
            addend: '$sol.entities.addend',
            carryTen: '$sol.entities.carryTen',
            totalSum: '$sol.entities.totalSum',
          },
          null,
          2
        ),
      };
    }

    if (subMode === 'short_div') {
      const bag = SAMPLE_SOL_BAGS_A['vertical_calc_grid:short_div'];
      const tracks = [
        {
          t0: 0,
          t1: 1800,
          spoken: '第一层画 ∟ 短除框：18 和 24 同时除以公因数 2，下落得 9 和 12。',
          action: 'VerticalCalc.shortDivLayer1(div=2 -> 9, 12)',
        },
        {
          t0: 1800,
          t1: 3350,
          spoken: '第二层再画 ∟ 框：9 和 12 同时除以 3，下落得互质的 3 和 4。',
          action: 'VerticalCalc.shortDivLayer2(div=3 -> coprime 3, 4)',
        },
        {
          t0: 3350,
          t1: 4700,
          spoken: '把左侧所有除数相乘：最大公因数 GCD = 2 × 3 = 6！',
          action: 'VerticalCalc.highlightLeftFactors(GCD = 2 × 3 = 6)',
        },
        {
          t0: 4700,
          t1: 6000,
          spoken: '沿着 L 形外圈全部乘起来：最小公倍数 LCM = 2 × 3 × 3 × 4 = 72！',
          action: 'VerticalCalc.traceLOuterLoop(LCM = 72)',
        },
      ];

      return {
        knownPills: stressMode
          ? [
              {
                text: resolveSolString(bag, '已知条件①：给定两个正整数 $sol.entities.numA 与 $sol.entities.numB，用五年级 ∟ 短除法分解公因数'),
                color: '#2563EB',
              },
              {
                text: '已知条件②：一直除到商互质为止，分别求最大公因数 GCD 与最小公倍数 LCM',
                color: '#059669',
              },
            ]
          : [
              { text: resolveSolString(bag, '正整数 $sol.entities.numA 与 $sol.entities.numB'), color: '#2563EB' },
              { text: '∟ 短除法分解', color: '#EA580C' },
              { text: '求 GCD 与 LCM', color: '#059669' },
            ],
        formulas: [
          {
            unlockMs: 3500,
            prefix: 'GCD:',
            tokens: [
              { text: resolveSolString(bag, '$sol.entities.factor1'), pill: true, color: '#EA580C', group: 'gcd' },
              { text: '×' },
              { text: resolveSolString(bag, '$sol.entities.factor2'), pill: true, color: '#EA580C', group: 'gcd' },
              { text: '=' },
              { text: resolveSolString(bag, '$sol.entities.gcd'), pill: true, color: '#EA580C', group: 'gcd' },
            ],
          },
          {
            unlockMs: 4800,
            prefix: 'LCM:',
            tokens: [
              { text: resolveSolString(bag, '$sol.entities.factor1'), pill: true, color: '#EA580C', group: 'lcm' },
              { text: '×' },
              { text: resolveSolString(bag, '$sol.entities.factor2'), pill: true, color: '#EA580C', group: 'lcm' },
              { text: '×' },
              { text: resolveSolString(bag, '$sol.entities.coprimeA'), pill: true, color: '#059669', group: 'lcm' },
              { text: '×' },
              { text: resolveSolString(bag, '$sol.entities.coprimeB'), pill: true, color: '#059669', group: 'lcm' },
              { text: '=' },
              { text: resolveSolString(bag, '$sol.entities.lcm'), pill: true, color: '#059669', group: 'lcm' },
            ],
          },
        ],
        spokenCaptionAt: (t) => pickCaption(t, tracks).spoken,
        actionCaptionAt: (t) => pickCaption(t, tracks).action,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'vertical_calc_grid',
            subMode: 'short_div',
            inputs: ['$sol.entities.numA', '$sol.entities.numB'],
            factors: ['$sol.entities.factor1', '$sol.entities.factor2'],
            coprimes: ['$sol.entities.coprimeA', '$sol.entities.coprimeB'],
            gcd: '$sol.entities.gcd',
            lcm: '$sol.entities.lcm',
          },
          null,
          2
        ),
      };
    }

    const bag = SAMPLE_SOL_BAGS_A['vertical_calc_grid:long_div'];
    const tracks = [
      {
        t0: 0,
        t1: 1500,
        spoken: '先用挡板遮住个位 4，只看十位 7 ÷ 3，在十位顶上商 2！',
        action: 'VerticalCalc.maskOnesAndTryTens(7 ÷ 3 -> qTens=2)',
      },
      {
        t0: 1500,
        t1: 2950,
        spoken: '2 × 3 = 6，7 减 6 余 1，比一比：余数 1 小于除数 3！',
        action: 'VerticalCalc.subtractAndCheck(7 - 6 = 1 < 3)',
      },
      {
        t0: 2950,
        t1: 4050,
        spoken: '移开挡板，个位 4 沿着绿色箭头乘电梯平稳落到 1 右侧拼成 14！',
        action: 'VerticalCalc.elevatorDropOnes(4 -> join 14)',
      },
      {
        t0: 4050,
        t1: 6000,
        spoken: '14 ÷ 3 在个位顶上商 4，4 × 3 = 12，14 减 12 得余数 2！',
        action: 'VerticalCalc.finishOnesAndRemainder(24 …… 2)',
      },
    ];

    return {
      knownPills: stressMode
        ? [
            {
              text: resolveSolString(bag, '已知条件①：被除数为两位数 $sol.entities.dividend，除数为 $sol.entities.divisor，按百十个列栅格列厂字竖式'),
              color: '#2563EB',
            },
            {
              text: '已知条件②：从最高位十位开始试商，演示遮挡个位、电梯落数与余数校验全过程',
              color: '#059669',
            },
          ]
        : [
            { text: resolveSolString(bag, '被除数 $sol.entities.dividend'), color: '#2563EB' },
            { text: resolveSolString(bag, '除数 $sol.entities.divisor'), color: '#0F172A' },
            { text: '求商和余数', color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 5150,
          prefix: '竖式结果:',
          tokens: [
            { text: resolveSolString(bag, '$sol.entities.dividend'), pill: true, color: '#2563EB' },
            { text: '÷' },
            { text: resolveSolString(bag, '$sol.entities.divisor'), pill: true, color: '#0F172A', group: 'divisor' },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.quotient'), pill: true, color: '#059669' },
            { text: '……' },
            { text: resolveSolString(bag, '$sol.entities.remainder'), pill: true, color: '#DC2626' },
          ],
        },
      ],
      spokenCaptionAt: (t) => pickCaption(t, tracks).spoken,
      actionCaptionAt: (t) => pickCaption(t, tracks).action,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'vertical_calc_grid',
          subMode: 'long_div',
          dividend: '$sol.entities.dividend',
          divisor: '$sol.entities.divisor',
          quotient: '$sol.entities.quotient',
          remainder: '$sol.entities.remainder',
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env) {
    if (env.subMode === 'carry_add') {
      return renderVerticalCalcGridZoneB(
        env,
        buildCarryAddConfig(SAMPLE_SOL_BAGS_A['vertical_calc_grid:carry_add'], env.stressMode)
      );
    }
    if (env.subMode === 'short_div') {
      return renderVerticalCalcGridZoneB(
        env,
        buildShortDivConfig(SAMPLE_SOL_BAGS_A['vertical_calc_grid:short_div'], env.stressMode)
      );
    }
    return renderVerticalCalcGridZoneB(
      env,
      buildLongDivConfig(SAMPLE_SOL_BAGS_A['vertical_calc_grid:long_div'], env.stressMode)
    );
  },
};

// ============================================================================
// ⑩ number_bond_tree（分合树枝图 · 波及 114 题）
// ============================================================================

export function buildNumberBondTreeConfig(bag: SolTruthBag, stressMode: boolean): NumberBondTreeConfig {
  return {
    minuend: resolveSolNumber(bag, '$sol.entities.minuend'),
    subtrahend: resolveSolNumber(bag, '$sol.entities.subtrahend'),
    splitTen: resolveSolNumber(bag, '$sol.entities.splitTen'),
    splitOnes: resolveSolNumber(bag, '$sol.entities.splitOnes'),
    tenDiff: resolveSolNumber(bag, '$sol.entities.tenDiff'),
    finalResult: resolveSolNumber(bag, '$sol.entities.finalResult'),
    rightCaptionAt(timeMs) {
      if (timeMs < 1800) {
        return stressMode ? '① 拆枝: 13 拆成满十格 10 和零散 3' : '① 13 拆成 10 和 3';
      }
      if (timeMs < 3550) {
        return stressMode ? '② 破十: 十格阵划去 6 颗，10 - 6 = 4' : '② 红框破十: 10 - 6 = 4';
      }
      return stressMode ? '③ 合果: 剩 4 颗加零散 3 颗，4 + 3 = 7' : '③ 绿框合并: 4 + 3 = 7';
    },
  };
}

export const NUMBER_BOND_TREE_SAMPLE: PrimitiveSampleDescriptor = {
  id: 'number_bond_tree',
  orderNo: 10,
  domain: '数与代数',
  topicsCovered: ['四则运算', '20以内退位减法破十法', '十格阵数形结合'],
  badge: '⑩ 分合树枝图',
  subtitle: '破十法拆枝 · 十格阵圆点联动',
  coverageCount: 114,
  getSceneMeta(stressMode) {
    const bag = SAMPLE_SOL_BAGS_A.number_bond_tree;
    const tracks = [
      {
        t0: 0,
        t1: 1800,
        spoken: '个位 3 减 6 不够减，把 13 劈出两条分合树枝拆成 10 和 3！',
        action: 'NumberBondTree.splitBranches(13 -> 10, 3)',
      },
      {
        t0: 1800,
        t1: 3550,
        spoken: '红线先算破十：从整十格里划去 6 个，10 - 6 算出中间果 4！',
        action: 'NumberBondTree.breakTen(10 - 6 = 4)',
      },
      {
        t0: 3550,
        t1: 6000,
        spoken: '绿线再把剩下的 4 和刚才拆出的 3 合起来：4 + 3 = 7！',
        action: 'NumberBondTree.mergeResult(4 + 3 = 7)',
      },
    ];

    return {
      knownPills: stressMode
        ? [
            {
              text: resolveSolString(bag, '已知条件①：一年级退位减法 $sol.entities.minuend - $sol.entities.subtrahend，个位 3 减 6 不够减'),
              color: '#2563EB',
            },
            {
              text: '已知条件②：采用破十法分合树枝图配合右侧十格阵，先破十再合并剩余数',
              color: '#059669',
            },
          ]
        : [
            { text: resolveSolString(bag, '被减数 $sol.entities.minuend'), color: '#2563EB' },
            { text: resolveSolString(bag, '减数 $sol.entities.subtrahend'), color: '#DC2626' },
            { text: '破十法分合树', color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 2000,
          prefix: '① 破十:',
          tokens: [
            { text: resolveSolString(bag, '$sol.entities.splitTen'), pill: true, color: '#2563EB', group: 'splitTen' },
            { text: '-' },
            { text: resolveSolString(bag, '$sol.entities.subtrahend'), pill: true, color: '#DC2626', group: 'subtrahend' },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.tenDiff'), pill: true, color: '#DC2626', group: 'tenDiff' },
          ],
        },
        {
          unlockMs: 3800,
          prefix: '② 合并:',
          tokens: [
            { text: resolveSolString(bag, '$sol.entities.tenDiff'), pill: true, color: '#DC2626', group: 'tenDiff' },
            { text: '+' },
            { text: resolveSolString(bag, '$sol.entities.splitOnes'), pill: true, color: '#059669', group: 'splitOnes' },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.finalResult'), pill: true, color: '#059669', group: 'finalResult' },
          ],
        },
      ],
      spokenCaptionAt: (t) => pickCaption(t, tracks).spoken,
      actionCaptionAt: (t) => pickCaption(t, tracks).action,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'number_bond_tree',
          minuend: '$sol.entities.minuend',
          subtrahend: '$sol.entities.subtrahend',
          split: ['$sol.entities.splitTen', '$sol.entities.splitOnes'],
          tenDiff: '$sol.entities.tenDiff',
          finalResult: '$sol.entities.finalResult',
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env) {
    return renderNumberBondTreeZoneB(
      env,
      buildNumberBondTreeConfig(SAMPLE_SOL_BAGS_A.number_bond_tree, env.stressMode)
    );
  },
};

// ============================================================================
// ⑬ matrix_grid_board（二维数表滑窗与推理格 · 34 题）
// ============================================================================

export function buildMatrixGridBoardConfig(bag: SolTruthBag, stressMode: boolean): MatrixGridBoardConfig {
  return {
    rows: 5,
    cols: 6,
    rowStride: 7,
    valueOffset: -1,
    minValidValue: 1,
    maxValidValue: 31,
    startCenterRow: 1,
    startCenterCol: 1,
    targetCenterRow: 2,
    targetCenterCol: 2,
    verticalPairText: stressMode
      ? resolveSolString(bag, '上下配对: $sol.entities.topVal+$sol.entities.bottomVal = 2×$sol.entities.centerVal')
      : resolveSolString(bag, '上下: $sol.entities.topVal+$sol.entities.bottomVal=2×$sol.entities.centerVal'),
    horizontalPairText: stressMode
      ? resolveSolString(bag, '左右配对: $sol.entities.leftVal+$sol.entities.rightVal = 2×$sol.entities.centerVal')
      : resolveSolString(bag, '左右: $sol.entities.leftVal+$sol.entities.rightVal=2×$sol.entities.centerVal'),
    fiveSumConclusionText: stressMode
      ? resolveSolString(bag, '5数总和 = 中间数$sol.entities.centerVal×5 = $sol.entities.crossSum')
      : resolveSolString(bag, '5数和 = $sol.entities.centerVal×5 = $sol.entities.crossSum'),
  };
}

export const MATRIX_GRID_BOARD_SAMPLE: PrimitiveSampleDescriptor = {
  id: 'matrix_grid_board',
  orderNo: 13,
  domain: '数学思维',
  topicsCovered: ['找规律', '日历数表十字框规律', '对称配对5倍求和'],
  badge: '⑬ 二维数表滑窗',
  subtitle: '5×6日历数表十字框 · 对称配对5倍规律',
  coverageCount: 34,
  getSceneMeta(stressMode) {
    const bag = SAMPLE_SOL_BAGS_A.matrix_grid_board;
    const tracks = [
      {
        t0: 0,
        t1: 1650,
        spoken: '在 5×6 日历数表上滑动彩色十字框，框住中间数 15 及其上下左右！',
        action: 'MatrixGridBoard.slideCrossWindow(center=15)',
      },
      {
        t0: 1650,
        t1: 2950,
        spoken: '看上下对称配对：8 比 15 少 7，22 比 15 多 7，8 + 22 正好等于 2 × 15！',
        action: 'MatrixGridBoard.arcPairVertical(8 + 22 = 30 = 2×15)',
      },
      {
        t0: 2950,
        t1: 4150,
        spoken: '再看左右对称配对：14 + 16 也等于 30，又是 2 个 15！',
        action: 'MatrixGridBoard.arcPairHorizontal(14 + 16 = 30 = 2×15)',
      },
      {
        t0: 4150,
        t1: 6000,
        spoken: '两对各是 2 个 15，加上中间自己 1 个 15：十字框 5 个数的和 = 15 × 5 = 75！',
        action: 'MatrixGridBoard.convergeCenterLaw(15 × 5 = 75)',
      },
    ];

    return {
      knownPills: stressMode
        ? [
            {
              text: resolveSolString(bag, '已知条件①：在每行递增 7 的 5×6 日历数表中，用十字滑窗框住中间数 $sol.entities.centerVal 及四周共 5 个数'),
              color: '#7C3AED',
            },
            {
              text: '已知条件②：利用上下、左右对称配对消去差值，推导十字框 5 数之和与中间数的倍数关系',
              color: '#059669',
            },
          ]
        : [
            { text: '5×6 日历数表', color: '#7C3AED' },
            { text: resolveSolString(bag, '十字框中心 $sol.entities.centerVal'), color: '#2563EB' },
            { text: '求十字 5 数之和', color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 3050,
          prefix: '① 对称配对:',
          tokens: [
            { text: '(' },
            { text: resolveSolString(bag, '$sol.entities.topVal+$sol.entities.bottomVal'), pill: true, color: '#2563EB', group: 'vPair' },
            { text: ')' },
            { text: '+' },
            { text: '(' },
            { text: resolveSolString(bag, '$sol.entities.leftVal+$sol.entities.rightVal'), pill: true, color: '#EA580C', group: 'hPair' },
            { text: ')' },
            { text: '=' },
            { text: '4×15', pill: true, color: '#7C3AED', group: 'center' },
          ],
        },
        {
          unlockMs: 4300,
          prefix: '② 五数总和:',
          tokens: [
            { text: resolveSolString(bag, '$sol.entities.centerVal'), pill: true, color: '#059669', group: 'center' },
            { text: '×' },
            { text: resolveSolString(bag, '$sol.entities.crossCount') },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.crossSum'), pill: true, color: '#059669', group: 'center' },
          ],
        },
      ],
      spokenCaptionAt: (t) => pickCaption(t, tracks).spoken,
      actionCaptionAt: (t) => pickCaption(t, tracks).action,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'matrix_grid_board',
          gridShape: [5, 6],
          rowStride: 7,
          centerVal: '$sol.entities.centerVal',
          neighbors: [
            '$sol.entities.topVal',
            '$sol.entities.bottomVal',
            '$sol.entities.leftVal',
            '$sol.entities.rightVal',
          ],
          crossSum: '$sol.entities.crossSum',
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env) {
    return renderMatrixGridBoardZoneB(
      env,
      buildMatrixGridBoardConfig(SAMPLE_SOL_BAGS_A.matrix_grid_board, env.stressMode)
    );
  },
};

// ============================================================================
// 统一导出表
// ============================================================================

export const SAMPLES_A: readonly PrimitiveSampleDescriptor[] = [
  OBJECT_CLUSTER_SAMPLE,
  SEGMENT_BAR_SAMPLE,
  FRACTION_PIE_GRID_SAMPLE,
  FORMULA_STACK_SAMPLE,
  INTERACTION_GATE_SAMPLE,
  VERTICAL_CALC_GRID_SAMPLE,
  NUMBER_BOND_TREE_SAMPLE,
  MATRIX_GRID_BOARD_SAMPLE,
];

export const SAMPLES_A_BY_ID: Partial<Record<PrimitiveId, PrimitiveSampleDescriptor>> = {
  object_cluster: OBJECT_CLUSTER_SAMPLE,
  segment_bar: SEGMENT_BAR_SAMPLE,
  fraction_pie_grid: FRACTION_PIE_GRID_SAMPLE,
  formula_stack: FORMULA_STACK_SAMPLE,
  interaction_gate: INTERACTION_GATE_SAMPLE,
  vertical_calc_grid: VERTICAL_CALC_GRID_SAMPLE,
  number_bond_tree: NUMBER_BOND_TREE_SAMPLE,
  matrix_grid_board: MATRIX_GRID_BOARD_SAMPLE,
};
