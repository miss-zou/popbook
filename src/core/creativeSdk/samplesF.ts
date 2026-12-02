/**
 * 标准黑板画图工具箱 · 图元演示与压测样例集 F（数学思维全补齐专员，orderNo: 31..35）
 *
 * 覆盖「数学思维」领域 5 大新增核心图元（展开共 8 个视图变体）：
 * - ㉛ pattern_cycle_gnomon    (orderNo: 31) : 周期余数分组 (19÷4=4组……余3→蓝) / 点阵L形拐尺递增 (1+3+5+7=4²=16)
 * - ㉜ criteria_Partition_bins (orderNo: 32) : 多标准分类分拣 (0~3s按形状 2+2+2 ↔ 3~6s按颜色 3+2+1，总数恒=6)
 * - ㉝ interval_boundary_ruler (orderNo: 33) : 两端都种一配一封口+1 (20m÷5m+1=5) / 两端不种(4-1=3) vs 封闭圆环(=4)
 * - ㉞ dual_motion_track       (orderNo: 34) : 相向相遇色带切分(300m, 60+40, 180m会师) / 同向追及削差(差30m, 25追15)
 * - ㉟ logic_exclusion_matrix  (orderNo: 35) : 3×3 真值表排除推理 (甲乙丙×语数英：线索打× + 十字激光封锁 + 唯一格锁定✓)
 */

import { clamp } from './layoutEngine';
import {
  type DualTopologyIntervalConfig,
  type ExclusionTruthTableConfig,
  type GnomonLayerMatrixConfig,
  type LinearIntervalPairingConfig,
  type MultiCriteriaPartitionConfig,
  type OppositeConvergenceTrackConfig,
  type ParallelPursuitTrackConfig,
  type PeriodicCycleGroupConfig,
  renderDualVectorTrackModel,
  renderExclusionTruthTable,
  renderIntervalBoundaryModel,
  renderMultiCriteriaPartition,
  renderPeriodicAndGnomonPattern,
} from './primitivesF';
import { resolveSolNumber, resolveSolString, type SolTruthBag } from './solBinding';
import type { BBoxItem, FormulaRowSpec, PrimitiveSampleDescriptor, RenderEnv } from './types';

export type MathThinkingPrimitiveId =
  | 'pattern_cycle_gnomon'
  | 'criteria_Partition_bins'
  | 'interval_boundary_ruler'
  | 'dual_motion_track'
  | 'logic_exclusion_matrix';

export interface PrimitiveSampleDescriptorF extends Omit<PrimitiveSampleDescriptor, 'id'> {
  id: MathThinkingPrimitiveId;
  domain: '数学思维';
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
// 单源真理实体字典（严格三段式 $sol.entities.* 绑定，纯抽象字段命名）
// ============================================================================

export const SAMPLE_SOL_BAGS_F: Record<string, SolTruthBag> = {
  'pattern_cycle_gnomon:periodic_group': {
    entities: {
      totalItems: 19,
      cycleLength: 4,
      fullGroups: 4,
      remainderCount: 3,
      targetColorLabel: '蓝色',
    },
  },
  'pattern_cycle_gnomon:square_gnomon': {
    entities: {
      gridOrder: 4,
      layer0Count: 1,
      layer1Delta: 3,
      layer2Delta: 5,
      layer3Delta: 7,
      squareTotal: 16,
    },
  },
  criteria_Partition_bins: {
    entities: {
      totalItems: 6,
      circleCount: 2,
      squareCount: 2,
      triangleCount: 2,
      redCount: 3,
      blueCount: 2,
      greenCount: 1,
    },
  },
  'interval_boundary_ruler:both_ends': {
    entities: {
      totalSpanMeters: 20,
      unitSpanMeters: 5,
      intervalCount: 4,
      closingExtra: 1,
      bothEndsTotal: 5,
    },
  },
  'interval_boundary_ruler:neither_or_loop': {
    entities: {
      intervalCount: 4,
      endDeduction: 1,
      openInteriorNodes: 3,
      closedLoopNodes: 4,
    },
  },
  'dual_motion_track:meet_opposite': {
    entities: {
      totalDistance: 300,
      leftRate: 60,
      rightRate: 40,
      combinedRate: 100,
      meetMinutes: 3,
      meetOffsetMeters: 180,
    },
  },
  'dual_motion_track:chase_same_dir': {
    entities: {
      initialGapMeters: 30,
      fastRate: 25,
      slowRate: 15,
      rateDiff: 10,
      catchUpMinutes: 3,
      catchUpPointMeters: 75,
    },
  },
  logic_exclusion_matrix: {
    entities: {
      matrixOrder: 3,
      clueCount: 2,
      roleAResult: '英语',
      roleBResult: '数学',
      roleCResult: '语文',
    },
  },
};

// ============================================================================
// 参数化配置构造函数（由 $sol 单源字典直接派生渲染参数）
// ============================================================================

export function buildPeriodicCycleConfig(
  bag: SolTruthBag,
  stressMode: boolean
): PeriodicCycleGroupConfig {
  const totalCount = resolveSolNumber(bag, '$sol.entities.totalItems');
  const fullGroups = resolveSolNumber(bag, '$sol.entities.fullGroups');
  const remCount = resolveSolNumber(bag, '$sol.entities.remainderCount');
  const targetColor = resolveSolString(bag, '$sol.entities.targetColorLabel');

  return {
    mode: 'periodic_group',
    totalCount,
    cycleStates: [
      { fill: '#EF4444', stroke: '#B91C1C', shortLabel: '红', groupKey: 'cycleGroup' },
      { fill: '#F59E0B', stroke: '#B45309', shortLabel: '黄', groupKey: 'cycleGroup' },
      { fill: '#2563EB', stroke: '#1D4ED8', shortLabel: '蓝', groupKey: 'targetState' },
      { fill: '#10B981', stroke: '#047857', shortLabel: '绿', groupKey: 'cycleGroup' },
    ],
    legendPrefix: '周期4:',
    groupTagFormatter: (idx) => `第${idx}组`,
    remainderGroupTag: `余${remCount}`,
    targetCalloutText: targetColor,
    topStatusAt: (tSec) => {
      if (tSec < 1.2) {
        return stressMode
          ? `彩珠按“红-黄-蓝-绿”4颗一周期排列，共摆出 ${totalCount} 颗`
          : `${totalCount} 颗彩珠：按“红-黄-蓝-绿”循环`;
      }
      if (tSec < 3.4) {
        return stressMode
          ? `虚线胶囊每 4 颗框成 1 组：共框满 ${fullGroups} 整组（4×4=16颗）`
          : `每 4 颗框 1 组：框满 ${fullGroups} 组`;
      }
      if (tSec < 4.5) {
        return stressMode
          ? `还余下 ${remCount} 颗彩珠：按红(余1) → 黄(余2) → 蓝(余3) 逐颗点亮`
          : `余下 ${remCount} 颗：从头逐颗数 1红、2黄、3蓝`;
      }
      return stressMode
        ? `停在余数第 ${remCount} 颗！第 ${totalCount} 颗彩珠精准锁定为【${targetColor}】`
        : `余 ${remCount} 停在第 ${remCount} 颗 → 【${targetColor}】！`;
    },
    bottomSummaryAt: (tSec) => {
      if (tSec < 3.4) {
        return stressMode
          ? `周期长度 = 4（红·黄·蓝·绿），先用除法求有几整组、余几颗`
          : `周期 = 4，按每 4 颗一组切分`;
      }
      return stressMode
        ? `${totalCount} ÷ 4 = ${fullGroups}(组)……${remCount}(颗) → 看余数 ${remCount} 对应【${targetColor}】`
        : `${totalCount} ÷ 4 = ${fullGroups}组……余${remCount}颗 → ${targetColor}`;
    },
  };
}

export function buildLinearIntervalConfig(
  bag: SolTruthBag,
  stressMode: boolean
): LinearIntervalPairingConfig {
  const totalSpan = resolveSolNumber(bag, '$sol.entities.totalSpanMeters');
  const unitSpan = resolveSolNumber(bag, '$sol.entities.unitSpanMeters');
  const intervalCount = resolveSolNumber(bag, '$sol.entities.intervalCount');
  const bothEndsTotal = resolveSolNumber(bag, '$sol.entities.bothEndsTotal');

  return {
    mode: 'both_ends',
    intervalCount,
    unitLengthLabel: `${unitSpan}m`,
    pairBadgeFormatter: () => '1树1段',
    closingBadgeText: '+1封口',
    nodeLabelFormatter: (idx) => `${idx}棵`,
    segmentColors: ['#2563EB', '#0D9488', '#D97706', '#7C3AED'],
    topStatusAt: (tSec) => {
      if (tSec < 1.0) {
        return stressMode
          ? `小路全长 ${totalSpan}m，每隔 ${unitSpan}m 分一段：${totalSpan}÷${unitSpan} = ${intervalCount} 个间隔段`
          : `全长 ${totalSpan}m，每 ${unitSpan}m 一段 → 共 ${intervalCount} 段`;
      }
      if (tSec < 3.6) {
        return stressMode
          ? `一一配对：每段左端绑 1 棵树，“1树配1段”刚好配出 ${intervalCount} 组`
          : `每段左端绑 1 棵树：1树配1段 × ${intervalCount} 组`;
      }
      return stressMode
        ? `看最右端终点！还差 1 棵树封口，点亮第 ${bothEndsTotal} 棵树（段数 + 1）`
        : `右端终点补种封口第 ${bothEndsTotal} 棵 → 段数 + 1！`;
    },
    bottomSummaryAt: (tSec) => {
      if (tSec < 3.6) {
        return stressMode
          ? `前 ${intervalCount} 棵树各自配对 1 个 ${unitSpan}m 间隔段，观察右端终点是否封口`
          : `前 ${intervalCount} 组“1树配1段”已就位`;
      }
      return stressMode
        ? `两端都种：棵数 = 间隔数 ${intervalCount} + 封口 1 = ${bothEndsTotal} 棵`
        : `两端都种：${intervalCount} 段 + 1 = ${bothEndsTotal} 棵`;
    },
  };
}

// ============================================================================
// ㉛ pattern_cycle_gnomon（找规律 · 周期余数分组 + 点阵 L 形拐尺递增）
// ============================================================================

export const PATTERN_CYCLE_GNOMON_SAMPLE: PrimitiveSampleDescriptorF = {
  id: 'pattern_cycle_gnomon',
  orderNo: 31,
  domain: '数学思维',
  topicsCovered: [
    '图形与数字周期找规律',
    '有余数除法周期定位',
    '正方形点阵数与拐尺奇数和规律',
  ],
  badge: '㉛ 周期与点阵规律',
  subtitle: '周期余数分组 · 拐尺点阵递增',
  coverageCount: 168,
  subModes: [
    { key: 'periodic_group', label: '周期余数分组 (19÷4)' },
    { key: 'square_gnomon', label: '点阵L形递增 (1+3+5+7)' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    if (subMode === 'square_gnomon') {
      const bag = SAMPLE_SOL_BAGS_F['pattern_cycle_gnomon:square_gnomon'];
      const tracks: CaptionTrackItem[] = [
        {
          t0: 0.0,
          t1: 1.1,
          spoken: '左上角先放 1 个蓝点，构成 1×1 的第一层点阵，总点数是 1。',
          action: 'GnomonMatrix.placeOrigin(layer=1, dots=1, square=1^2)',
        },
        {
          t0: 1.1,
          t1: 2.5,
          spoken: '外包第 1 层橙色 L 形拐尺，新增 3 个点拼成 2×2 正方形，1+3=4！',
          action: 'GnomonMatrix.wrapLShape(layer=2, delta=+3, square=2^2=4)',
        },
        {
          t0: 2.5,
          t1: 3.9,
          spoken: '再外包绿色 L 形拐尺新增 5 个点，拼成 3×3 正方形，1+3+5=9！',
          action: 'GnomonMatrix.wrapLShape(layer=3, delta=+5, square=3^2=9)',
        },
        {
          t0: 3.9,
          t1: 6.0,
          spoken: '继续外包紫色 L 形新增 7 个点成 4×4！连续奇数相加 1+3+5+7 = 4² = 16！',
          action: 'GnomonMatrix.wrapLShape(layer=4, delta=+7, verify=4^2=16)',
        },
      ];

      const formulas: FormulaRowSpec[] = [
        {
          unlockMs: 2600,
          prefix: '拐尺累加:',
          tokens: [
            { text: '1', color: '#2563EB', group: 'layer0', pill: true },
            { text: '+' },
            { text: '3', color: '#EA580C', group: 'layer1', pill: true },
            { text: '+' },
            { text: '5', color: '#059669', group: 'layer2', pill: true },
            { text: '+' },
            { text: '7', color: '#7C3AED', group: 'layer3', pill: true },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.squareTotal'), color: '#7C3AED', group: 'squareTotal', pill: true },
          ],
        },
        {
          unlockMs: 4700,
          prefix: '平方规律:',
          tokens: [
            { text: resolveSolString(bag, '$sol.entities.gridOrder层点阵'), color: '#2563EB', group: 'squareTotal', pill: true },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.gridOrder² ($sol.entities.squareTotal个)'), color: '#059669', group: 'squareTotal', pill: true },
          ],
        },
      ];

      return {
        knownPills: stressMode
          ? [
              {
                text: '已知条件①：正方形点阵从左上角 1 个点出发，每向外扩展一层就包上一圈 L 形拐尺',
                color: '#2563EB',
              },
              {
                text: resolveSolString(
                  bag,
                  '已知条件②：各层依次增加 +$sol.entities.layer1Delta、+$sol.entities.layer2Delta、+$sol.entities.layer3Delta 个点，求第 $sol.entities.gridOrder 个正方形点阵总点数'
                ),
                color: '#7C3AED',
              },
            ]
          : [
              { text: '首层 1 个点', color: '#2563EB' },
              { text: 'L形 +3, +5, +7', color: '#EA580C' },
              { text: resolveSolString(bag, '求 $sol.entities.gridOrder×$sol.entities.gridOrder 总点数'), color: '#7C3AED' },
            ],
        formulas,
        spokenCaptionAt: (ms) => pickCaption(tracks, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(tracks, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'pattern_cycle_gnomon',
            subMode: 'square_gnomon',
            gridOrder: '$sol.entities.gridOrder',
            oddIncrements: [
              '$sol.entities.layer0Count',
              '$sol.entities.layer1Delta',
              '$sol.entities.layer2Delta',
              '$sol.entities.layer3Delta',
            ],
            squareSum: '$sol.entities.squareTotal',
          },
          null,
          2
        ),
      };
    }

    const bag = SAMPLE_SOL_BAGS_F['pattern_cycle_gnomon:periodic_group'];
    const tracks: CaptionTrackItem[] = [
      {
        t0: 0.0,
        t1: 1.2,
        spoken: '一排彩珠按照“红、黄、蓝、绿”每 4 颗一个周期有规律地排列。',
        action: 'PeriodicCycle.spawnSequence(total=19, cycle=["红","黄","蓝","绿"])',
      },
      {
        t0: 1.2,
        t1: 3.4,
        spoken: '用虚线胶囊每 4 颗框成 1 组：19 除以 4，刚好框满 4 整组共 16 颗！',
        action: 'PeriodicCycle.wrapCapsules(cycleLen=4, fullGroups=4)',
      },
      {
        t0: 3.4,
        t1: 4.8,
        spoken: '最后还余下 3 颗！按周期顺序逐颗点亮：第 1 颗红、第 2 颗黄、第 3 颗蓝！',
        action: 'PeriodicCycle.scanRemainder(rem=3, step=1..3)',
      },
      {
        t0: 4.8,
        t1: 6.0,
        spoken: '余数是 3 就停在周期第 3 颗，所以第 19 颗彩珠一定是蓝色！',
        action: 'PeriodicCycle.lockTarget(index=19, rem=3, color="蓝色")',
      },
    ];

    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 1800,
        prefix: '分组试除:',
        tokens: [
          { text: resolveSolString(bag, '$sol.entities.totalItems颗'), color: '#0F766E', group: 'cycleGroup', pill: true },
          { text: '÷' },
          { text: resolveSolString(bag, '$sol.entities.cycleLength'), color: '#0F766E', group: 'cycleGroup', pill: true },
          { text: '=' },
          { text: resolveSolString(bag, '$sol.entities.fullGroups组……余$sol.entities.remainderCount颗'), color: '#2563EB', group: 'remainder', pill: true },
        ],
      },
      {
        unlockMs: 4600,
        prefix: '余数定位:',
        tokens: [
          { text: resolveSolString(bag, '余$sol.entities.remainderCount'), color: '#2563EB', group: 'remainder', pill: true },
          { text: '→' },
          { text: resolveSolString(bag, '周期第$sol.entities.remainderCount颗($sol.entities.targetColorLabel)'), color: '#2563EB', group: 'targetState', pill: true },
        ],
      },
    ];

    return {
      knownPills: stressMode
        ? [
            {
              text: '已知条件①：一串彩珠严格按“红、黄、蓝、绿”每 4 颗为一个周期循环排列',
              color: '#0F766E',
            },
            {
              text: resolveSolString(
                bag,
                '已知条件②：照这样排下去，请问第 $sol.entities.totalItems 颗彩珠是什么颜色？'
              ),
              color: '#2563EB',
            },
          ]
        : [
            { text: '红-黄-蓝-绿循环', color: '#0F766E' },
            { text: resolveSolString(bag, '每 $sol.entities.cycleLength 颗一组'), color: '#EA580C' },
            { text: resolveSolString(bag, '求第 $sol.entities.totalItems 颗颜色'), color: '#2563EB' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(tracks, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(tracks, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'pattern_cycle_gnomon',
          subMode: 'periodic_group',
          totalCount: '$sol.entities.totalItems',
          cycleLength: '$sol.entities.cycleLength',
          quotientGroups: '$sol.entities.fullGroups',
          remainder: '$sol.entities.remainderCount',
          targetLabel: '$sol.entities.targetColorLabel',
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    if (env.subMode === 'square_gnomon') {
      const bag = SAMPLE_SOL_BAGS_F['pattern_cycle_gnomon:square_gnomon'];
      const order = resolveSolNumber(bag, '$sol.entities.gridOrder');
      const total = resolveSolNumber(bag, '$sol.entities.squareTotal');
      const cfg: GnomonLayerMatrixConfig = {
        mode: 'square_gnomon',
        gridOrder: order,
        layers: [
          {
            layerIndex: 0,
            color: '#2563EB',
            bgTint: 'rgba(219, 234, 254, 0.78)',
            deltaBadge: '首层 1',
            squareBadge: '1²=1',
            startSec: 0.1,
            endSec: 0.95,
            groupKey: 'layer0',
          },
          {
            layerIndex: 1,
            color: '#EA580C',
            bgTint: 'rgba(255, 237, 213, 0.82)',
            deltaBadge: 'L₁ +3',
            squareBadge: '2²=4',
            startSec: 1.15,
            endSec: 2.35,
            groupKey: 'layer1',
          },
          {
            layerIndex: 2,
            color: '#059669',
            bgTint: 'rgba(209, 250, 229, 0.82)',
            deltaBadge: 'L₂ +5',
            squareBadge: '3²=9',
            startSec: 2.55,
            endSec: 3.75,
            groupKey: 'layer2',
          },
          {
            layerIndex: 3,
            color: '#7C3AED',
            bgTint: 'rgba(237, 233, 254, 0.84)',
            deltaBadge: 'L₃ +7',
            squareBadge: '4²=16',
            startSec: 3.95,
            endSec: 5.05,
            groupKey: 'layer3',
          },
        ],
        topStatusAt: (tSec) => {
          if (tSec < 1.1) {
            return env.stressMode ? '起点：左上角 1 个蓝点，组成 1×1 点阵（1² = 1）' : '第1层：左上 1 个点（1×1）';
          }
          if (tSec < 2.5) {
            return env.stressMode ? '外包橙色 L 形拐尺 +3 个点 → 拼成 2×2 正方形（1+3=4）' : '外包橙色 L 形 +3 → 2×2 = 4';
          }
          if (tSec < 3.9) {
            return env.stressMode ? '外包绿色 L 形拐尺 +5 个点 → 拼成 3×3 正方形（1+3+5=9）' : '外包绿色 L 形 +5 → 3×3 = 9';
          }
          return env.stressMode
            ? `外包紫色 L 形拐尺 +7 个点 → 拼成 ${order}×${order} 正方形（共 ${total} 点）`
            : `外包紫色 L 形 +7 → ${order}×${order} = ${total}`;
        },
        bottomSummaryAt: (tSec) => {
          if (tSec < 4.5) {
            return env.stressMode
              ? '每加一层 L 形拐尺就多一组连续奇数：1, +3, +5, +7……'
              : 'L 形拐尺逐层递增：1 → +3 → +5 → +7';
          }
          return env.stressMode
            ? `连续奇数和定理：1 + 3 + 5 + 7 = ${order}² = ${total}（一眼看懂平方数！）`
            : `1 + 3 + 5 + 7 = ${order}² = ${total}`;
        },
      };
      return renderPeriodicAndGnomonPattern(env, cfg);
    }

    const bag = SAMPLE_SOL_BAGS_F['pattern_cycle_gnomon:periodic_group'];
    return renderPeriodicAndGnomonPattern(env, buildPeriodicCycleConfig(bag, env.stressMode));
  },
};

// ============================================================================
// ㉜ criteria_Partition_bins（分类 · 一年级多标准分类分拣与总数守恒）
// ============================================================================

export const CRITERIA_PARTITION_BINS_SAMPLE: PrimitiveSampleDescriptorF = {
  id: 'criteria_Partition_bins',
  orderNo: 32,
  domain: '数学思维',
  topicsCovered: [
    '按形状单一标准分类计数',
    '按颜色切换标准重分类',
    '多标准分类结果对比与总数守恒',
  ],
  badge: '㉜ 多标准分类分拣',
  subtitle: '先按形状分 · 再按颜色分 · 总数恒为6',
  coverageCount: 96,
  getSceneMeta(stressMode: boolean) {
    const bag = SAMPLE_SOL_BAGS_F.criteria_Partition_bins;
    const tracks: CaptionTrackItem[] = [
      {
        t0: 0.0,
        t1: 0.7,
        spoken: '桌上有 6 个杂乱摆放的图形：红圆、蓝圆、红方、绿方、蓝三角、红三角。',
        action: 'MultiPartition.initScatter(items=6, forms=[圆,方,三角])',
      },
      {
        t0: 0.7,
        t1: 3.0,
        spoken: '前半段按【形状】分拣：圆形框 2 个、正方形框 2 个、三角形框 2 个，合起来 6 个！',
        action: 'MultiPartition.flyByCriterionA(mode="shape", bins=[2,2,2], sum=6)',
      },
      {
        t0: 3.0,
        t1: 4.8,
        spoken: '后半段切换标准按【颜色】重组：红色组 3 个、蓝色组 2 个、绿色组 1 个！',
        action: 'MultiPartition.repartitionByCriterionB(mode="color", bins=[3,2,1])',
      },
      {
        t0: 4.8,
        t1: 6.0,
        spoken: '看！分类标准不同，分法虽然不同，但图形总数恒等于 6！',
        action: 'MultiPartition.highlightInvariant(sumA=6, sumB=6)',
      },
    ];

    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 2000,
        prefix: '按形状分:',
        tokens: [
          { text: resolveSolString(bag, '$sol.entities.circleCount圆'), color: '#2563EB', group: 'shapeBin0', pill: true },
          { text: '+' },
          { text: resolveSolString(bag, '$sol.entities.squareCount方'), color: '#7C3AED', group: 'shapeBin1', pill: true },
          { text: '+' },
          { text: resolveSolString(bag, '$sol.entities.triangleCount三角'), color: '#0D9488', group: 'shapeBin2', pill: true },
          { text: '=' },
          { text: resolveSolString(bag, '$sol.entities.totalItems个'), color: '#059669', group: 'invariantTotal', pill: true },
        ],
      },
      {
        unlockMs: 4650,
        prefix: '按颜色分:',
        tokens: [
          { text: resolveSolString(bag, '$sol.entities.redCount红'), color: '#DC2626', group: 'colorBin0', pill: true },
          { text: '+' },
          { text: resolveSolString(bag, '$sol.entities.blueCount蓝'), color: '#2563EB', group: 'colorBin1', pill: true },
          { text: '+' },
          { text: resolveSolString(bag, '$sol.entities.greenCount绿'), color: '#059669', group: 'colorBin2', pill: true },
          { text: '=' },
          { text: resolveSolString(bag, '恒为$sol.entities.totalItems个'), color: '#059669', group: 'invariantTotal', pill: true },
        ],
      },
    ];

    return {
      knownPills: stressMode
        ? [
            {
              text: '已知条件①：顶部散放红圆、蓝圆、红方、绿方、蓝三角、红三角共 6 个平面图形',
              color: '#2563EB',
            },
            {
              text: '已知条件②：先后按【形状】和【颜色】两种不同标准分类，比较各组数量与总数关系',
              color: '#059669',
            },
          ]
        : [
            { text: resolveSolString(bag, '杂乱图形 $sol.entities.totalItems 个'), color: '#2563EB' },
            { text: '①按形状 ②按颜色', color: '#7C3AED' },
            { text: '验证总数守恒', color: '#059669' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(tracks, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(tracks, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'criteria_Partition_bins',
          totalCount: '$sol.entities.totalItems',
          byShape: [
            '$sol.entities.circleCount',
            '$sol.entities.squareCount',
            '$sol.entities.triangleCount',
          ],
          byColor: [
            '$sol.entities.redCount',
            '$sol.entities.blueCount',
            '$sol.entities.greenCount',
          ],
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const cfg: MultiCriteriaPartitionConfig = {
      sourceTrayTitle: env.stressMode ? '分类中转区（共 6 个图形，不重不漏）' : '原图形区（共 6 个）',
      elements: [
        {
          id: 'el-red-circle',
          formKind: 'circle',
          fillHex: '#EF4444',
          strokeHex: '#991B1B',
          scatterOrder: 0,
          scatterJitterY: -0.7,
          criterionABin: 0,
          criterionASlot: 0,
          criterionASlotTotal: 2,
          criterionBBin: 0,
          criterionBSlot: 0,
          criterionBSlotTotal: 3,
        },
        {
          id: 'el-blue-circle',
          formKind: 'circle',
          fillHex: '#3B82F6',
          strokeHex: '#1D4ED8',
          scatterOrder: 1,
          scatterJitterY: 0.65,
          criterionABin: 0,
          criterionASlot: 1,
          criterionASlotTotal: 2,
          criterionBBin: 1,
          criterionBSlot: 0,
          criterionBSlotTotal: 2,
        },
        {
          id: 'el-red-square',
          formKind: 'square',
          fillHex: '#EF4444',
          strokeHex: '#991B1B',
          scatterOrder: 2,
          scatterJitterY: -0.5,
          criterionABin: 1,
          criterionASlot: 0,
          criterionASlotTotal: 2,
          criterionBBin: 0,
          criterionBSlot: 1,
          criterionBSlotTotal: 3,
        },
        {
          id: 'el-green-square',
          formKind: 'square',
          fillHex: '#10B981',
          strokeHex: '#047857',
          scatterOrder: 3,
          scatterJitterY: 0.75,
          criterionABin: 1,
          criterionASlot: 1,
          criterionASlotTotal: 2,
          criterionBBin: 2,
          criterionBSlot: 0,
          criterionBSlotTotal: 1,
        },
        {
          id: 'el-blue-tri',
          formKind: 'triangle',
          fillHex: '#3B82F6',
          strokeHex: '#1D4ED8',
          scatterOrder: 4,
          scatterJitterY: -0.6,
          criterionABin: 2,
          criterionASlot: 0,
          criterionASlotTotal: 2,
          criterionBBin: 1,
          criterionBSlot: 1,
          criterionBSlotTotal: 2,
        },
        {
          id: 'el-red-tri',
          formKind: 'triangle',
          fillHex: '#EF4444',
          strokeHex: '#991B1B',
          scatterOrder: 5,
          scatterJitterY: 0.55,
          criterionABin: 2,
          criterionASlot: 1,
          criterionASlotTotal: 2,
          criterionBBin: 0,
          criterionBSlot: 2,
          criterionBSlotTotal: 3,
        },
      ],
      criterionABins: [
        {
          title: '圆形框',
          targetCount: 2,
          accentColor: '#2563EB',
          bgTint: 'rgba(239, 246, 255, 0.9)',
          groupKey: 'shapeBin0',
        },
        {
          title: '正方形框',
          targetCount: 2,
          accentColor: '#7C3AED',
          bgTint: 'rgba(245, 243, 255, 0.9)',
          groupKey: 'shapeBin1',
        },
        {
          title: '三角形框',
          targetCount: 2,
          accentColor: '#0D9488',
          bgTint: 'rgba(240, 253, 250, 0.9)',
          groupKey: 'shapeBin2',
        },
      ],
      criterionBBins: [
        {
          title: '红色组',
          targetCount: 3,
          accentColor: '#DC2626',
          bgTint: 'rgba(254, 242, 242, 0.92)',
          groupKey: 'colorBin0',
        },
        {
          title: '蓝色组',
          targetCount: 2,
          accentColor: '#2563EB',
          bgTint: 'rgba(239, 246, 255, 0.92)',
          groupKey: 'colorBin1',
        },
        {
          title: '绿色组',
          targetCount: 1,
          accentColor: '#059669',
          bgTint: 'rgba(236, 253, 245, 0.92)',
          groupKey: 'colorBin2',
        },
      ],
      topStatusAt: (tSec) => {
        if (tSec < 3.0) {
          return env.stressMode
            ? '标准① 按【形状】分拣：沿曲线飞入圆形框(2) · 正方形框(2) · 三角形框(2)'
            : '① 按【形状】分：圆(2) · 正方形(2) · 三角形(2)';
        }
        if (tSec < 4.75) {
          return env.stressMode
            ? '标准② 切换按【颜色】重组：红色组(3) · 蓝色组(2) · 绿色组(1)'
            : '② 切换按【颜色】分：红(3) · 蓝(2) · 绿(1)';
        }
        return env.stressMode
          ? '对比发现：分类标准不同分法不同，但图形总数恒等于 6！'
          : '标准不同分法不同，总数恒等于 6！';
      },
      bottomInvariantAt: (tSec) => {
        if (tSec < 2.0) {
          return env.stressMode ? '待分拣图形总数：6 个（红圆·蓝圆·红方·绿方·蓝三角·红三角）' : '图形总数：6 个';
        }
        if (tSec < 3.0) {
          return env.stressMode ? '按形状合计：2 + 2 + 2 = 6（个）' : '按形状：2 + 2 + 2 = 6';
        }
        if (tSec < 4.65) {
          return env.stressMode ? '正在按颜色重新归类，观察总数是否改变……' : '切换颜色标准重新分拣……';
        }
        return env.stressMode
          ? '总数守恒：2+2+2 = 3+2+1 = 6（标准不同，总数不变！）'
          : '标准不同分法不同，但总数恒等于 6！';
      },
    };
    return renderMultiCriteriaPartition(env, cfg);
  },
};

// ============================================================================
// ㉝ interval_boundary_ruler（植树/间隔模型 · 端点与间隔段一一配对标尺）
// ============================================================================

export const INTERVAL_BOUNDARY_RULER_SAMPLE: PrimitiveSampleDescriptorF = {
  id: 'interval_boundary_ruler',
  orderNo: 33,
  domain: '数学思维',
  topicsCovered: [
    '两端都种间隔与棵数关系(+1)',
    '两端不种间隔模型(-1)',
    '封闭环形首尾闭合植树(棵数=段数)',
    '锯木头与爬楼梯间隔配对问题',
  ],
  badge: '㉝ 植树间隔配对尺',
  subtitle: '一树配一段 · 封口+1 · 环形闭合',
  coverageCount: 142,
  subModes: [
    { key: 'both_ends', label: '两端都放 (20m÷5m+1)' },
    { key: 'neither_or_loop', label: '两端不放 vs 封闭环形' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    if (subMode === 'neither_or_loop') {
      const bag = SAMPLE_SOL_BAGS_F['interval_boundary_ruler:neither_or_loop'];
      const tracks: CaptionTrackItem[] = [
        {
          t0: 0.0,
          t1: 2.5,
          spoken: '先看上方：路两端都有墙不能种，4 个间隔段只有中间 3 个分界点，4 减 1 等于 3 棵！',
          action: 'IntervalTopology.renderOpenInterior(segments=4, walls=2, nodes=3)',
        },
        {
          t0: 2.5,
          t1: 4.6,
          spoken: '再看下方：把 4 段首尾弯成封闭圆环，每 1 棵树刚好顺时针配 1 段弧！',
          action: 'IntervalTopology.bendClosedRing(segments=4, oneToOnePairs=4)',
        },
        {
          t0: 4.6,
          t1: 6.0,
          spoken: '上下对比秒懂：两端有墙是段数减 1 得 3 棵；封闭圆环棵数等于段数，正好 4 棵！',
          action: 'IntervalTopology.compareSummary(neither=3, closedLoop=4)',
        },
      ];

      const formulas: FormulaRowSpec[] = [
        {
          unlockMs: 1800,
          prefix: '两端禁种:',
          tokens: [
            { text: resolveSolString(bag, '$sol.entities.intervalCount段'), color: '#2563EB', group: 'openInterior', pill: true },
            { text: '-' },
            { text: resolveSolString(bag, '$sol.entities.endDeduction'), color: '#DC2626', group: 'openInterior', pill: true },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.openInteriorNodes棵'), color: '#DC2626', group: 'openInterior', pill: true },
          ],
        },
        {
          unlockMs: 4400,
          prefix: '闭合圆环:',
          tokens: [
            { text: '一树配一弧', color: '#059669', group: 'closedLoop', pill: true },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.closedLoopNodes棵(等于段数)'), color: '#059669', group: 'closedLoop', pill: true },
          ],
        },
      ];

      return {
        knownPills: stressMode
          ? [
              {
                text: resolveSolString(
                  bag,
                  '已知条件①：同样切成 $sol.entities.intervalCount 个相等间隔段，上方小路两端立有围墙不栽树'
                ),
                color: '#DC2626',
              },
              {
                text: '已知条件②：下方花坛首尾相接围成封闭圆环，对比两种情形各栽多少棵树？',
                color: '#059669',
              },
            ]
          : [
              { text: resolveSolString(bag, '共 $sol.entities.intervalCount 个间隔段'), color: '#2563EB' },
              { text: '上：两端有墙不种', color: '#DC2626' },
              { text: '下：封闭圆环植树', color: '#059669' },
            ],
        formulas,
        spokenCaptionAt: (ms) => pickCaption(tracks, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(tracks, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'interval_boundary_ruler',
            subMode: 'neither_or_loop',
            intervalCount: '$sol.entities.intervalCount',
            deduction: '$sol.entities.endDeduction',
            neitherEndsCount: '$sol.entities.openInteriorNodes',
            closedLoopCount: '$sol.entities.closedLoopNodes',
          },
          null,
          2
        ),
      };
    }

    const bag = SAMPLE_SOL_BAGS_F['interval_boundary_ruler:both_ends'];
    const tracks: CaptionTrackItem[] = [
      {
        t0: 0.0,
        t1: 1.0,
        spoken: '全长 20 米的小路，每隔 5 米分成一段，20 除以 5 一共切成 4 段间隔。',
        action: 'IntervalRuler.sliceSegments(total=20m, step=5m, intervals=4)',
      },
      {
        t0: 1.0,
        t1: 3.6,
        spoken: '每段左端种 1 棵树绑定配对：“1 棵树配 1 段间隔”，4 段配好 4 棵树！',
        action: 'IntervalRuler.pairLeftNodes(pairs=4, pattern="1树配1段")',
      },
      {
        t0: 3.6,
        t1: 5.0,
        spoken: '看最右端 20 米终点！还空着没封口，必须补种多出来的第 5 棵封口树！',
        action: 'IntervalRuler.dropClosingEndpoint(node=5, reason="+1封口")',
      },
      {
        t0: 5.0,
        t1: 6.0,
        spoken: '4 组配对加 1 棵封口树等于 5 棵，一眼看懂为什么两端都种要加 1！',
        action: 'IntervalRuler.convergeTotal(intervals=4, closing=1, total=5)',
      },
    ];

    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 1200,
        prefix: '间隔段数:',
        tokens: [
          { text: resolveSolString(bag, '$sol.entities.totalSpanMeters米'), color: '#2563EB', group: 'intervals', pill: true },
          { text: '÷' },
          { text: resolveSolString(bag, '$sol.entities.unitSpanMeters米'), color: '#0D9488', group: 'intervals', pill: true },
          { text: '=' },
          { text: resolveSolString(bag, '$sol.entities.intervalCount段'), color: '#2563EB', group: 'pairGroup', pill: true },
        ],
      },
      {
        unlockMs: 4200,
        prefix: '封口总棵:',
        tokens: [
          { text: resolveSolString(bag, '$sol.entities.intervalCount'), color: '#2563EB', group: 'pairGroup', pill: true },
          { text: '+' },
          { text: resolveSolString(bag, '$sol.entities.closingExtra(右端封口)'), color: '#EA580C', group: 'closingNode', pill: true },
          { text: '=' },
          { text: resolveSolString(bag, '$sol.entities.bothEndsTotal棵'), color: '#059669', group: 'totalNodes', pill: true },
        ],
      },
    ];

    return {
      knownPills: stressMode
        ? [
            {
              text: resolveSolString(
                bag,
                '已知条件①：在全长 $sol.entities.totalSpanMeters 米的小路一侧植树，每隔 $sol.entities.unitSpanMeters 米栽一棵'
              ),
              color: '#2563EB',
            },
            {
              text: '已知条件②：小路两端都要栽树，用“一树配一段”标尺求一共要栽多少棵？',
              color: '#059669',
            },
          ]
        : [
            { text: resolveSolString(bag, '全长 $sol.entities.totalSpanMeters米'), color: '#2563EB' },
            { text: resolveSolString(bag, '每 $sol.entities.unitSpanMeters米 一段'), color: '#0D9488' },
            { text: '两端都种求棵数', color: '#EA580C' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(tracks, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(tracks, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'interval_boundary_ruler',
          subMode: 'both_ends',
          totalSpan: '$sol.entities.totalSpanMeters',
          unitSpan: '$sol.entities.unitSpanMeters',
          intervalCount: '$sol.entities.intervalCount',
          closingNode: '$sol.entities.closingExtra',
          totalNodes: '$sol.entities.bothEndsTotal',
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    if (env.subMode === 'neither_or_loop') {
      const bag = SAMPLE_SOL_BAGS_F['interval_boundary_ruler:neither_or_loop'];
      const nSeg = resolveSolNumber(bag, '$sol.entities.intervalCount');
      const openNodes = resolveSolNumber(bag, '$sol.entities.openInteriorNodes');
      const loopNodes = resolveSolNumber(bag, '$sol.entities.closedLoopNodes');

      const cfg: DualTopologyIntervalConfig = {
        mode: 'neither_or_loop',
        intervalCount: nSeg,
        boundaryBlockLabel: '墙',
        openInteriorTitle: '两端有墙不种',
        openFormulaBadge: `${nSeg}段 - 1 = ${openNodes}棵`,
        closedLoopTitle: '首尾闭合圆环',
        closedFormulaBadge: `棵数 = 段数 = ${loopNodes}`,
        segmentColors: ['#2563EB', '#0D9488', '#D97706', '#7C3AED'],
        topStatusAt: (tSec) => {
          if (tSec < 2.55) {
            return env.stressMode
              ? `上方两端有墙禁种：${nSeg} 段只有内部 ${openNodes} 个分界点（${nSeg}-1=${openNodes}棵）`
              : `上方两端有墙：${nSeg} 段 - 1 = ${openNodes} 棵`;
          }
          return env.stressMode
            ? `下方首尾弯成圆环闭合：每棵树顺时针配 1 段，棵数 = 段数 = ${loopNodes}！`
            : `下方圆环闭合：1树配1段 → 棵数 = 段数 = ${loopNodes}`;
        },
        bottomSummaryAt: () =>
          env.stressMode
            ? `拓扑对比：两端有墙(${nSeg}-1=${openNodes}棵) vs 封闭圆环(棵数=段数=${loopNodes}棵)`
            : `两端不种=${openNodes}棵 · 封闭环形=${loopNodes}棵`,
      };
      return renderIntervalBoundaryModel(env, cfg);
    }

    const bag = SAMPLE_SOL_BAGS_F['interval_boundary_ruler:both_ends'];
    return renderIntervalBoundaryModel(env, buildLinearIntervalConfig(bag, env.stressMode));
  },
};

// ============================================================================
// ㉞ dual_motion_track（行程问题 · 连续路线相向相遇与同向追及双动点矢量）
// ============================================================================

export const DUAL_MOTION_TRACK_SAMPLE: PrimitiveSampleDescriptorF = {
  id: 'dual_motion_track',
  orderNo: 34,
  domain: '数学思维',
  topicsCovered: [
    '相向而行相遇问题与速度和',
    '按单位时间色带切分合走路程',
    '同向而行追及问题与速度差',
    '初始路程差逐分钟削减归零模型',
  ],
  badge: '㉞ 双动点行程轨迹',
  subtitle: '相向色带会师 · 同向削差追平',
  coverageCount: 184,
  subModes: [
    { key: 'meet_opposite', label: '相向相遇 (300m会师)' },
    { key: 'chase_same_dir', label: '同向追及 (追平30m差)' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    if (subMode === 'chase_same_dir') {
      const bag = SAMPLE_SOL_BAGS_F['dual_motion_track:chase_same_dir'];
      const tracks: CaptionTrackItem[] = [
        {
          t0: 0.0,
          t1: 0.8,
          spoken: '上下平行跑道对齐：慢者在前方领先 30 米红框差距，快者在 0 米处同向起跑。',
          action: 'PursuitTrack.alignLanes(initialGap=30m, fast=25m/min, slow=15m/min)',
        },
        {
          t0: 0.8,
          t1: 3.1,
          spoken: '快者每分钟走 25 米，慢者走 15 米，每过 1 分钟快者就多走 10 米削掉一段差距！',
          action: 'PursuitTrack.erodeGap(rateDiff=10m/min, minute=1..2)',
        },
        {
          t0: 3.1,
          t1: 4.5,
          spoken: '跑满 3 分钟，3 个 10 米把初始 30 米差距全部削平！',
          action: 'PursuitTrack.convergeFinish(minute=3, remainingGap=0m)',
        },
        {
          t0: 4.5,
          t1: 6.0,
          spoken: '两人在 75 米同一条竖直绿色终点线稳稳追平！30 ÷ (25 - 15) = 3 分钟！',
          action: 'PursuitTrack.lockCatchUpLine(at=75m, time=3min)',
        },
      ];

      const formulas: FormulaRowSpec[] = [
        {
          unlockMs: 1400,
          prefix: '每分追近:',
          tokens: [
            { text: resolveSolString(bag, '$sol.entities.fastRate米/分'), color: '#2563EB', group: 'fastRate', pill: true },
            { text: '-' },
            { text: resolveSolString(bag, '$sol.entities.slowRate米/分'), color: '#EA580C', group: 'rateDiff', pill: true },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.rateDiff米/分'), color: '#059669', group: 'rateDiff', pill: true },
          ],
        },
        {
          unlockMs: 4400,
          prefix: '追平用时:',
          tokens: [
            { text: resolveSolString(bag, '$sol.entities.initialGapMeters米差'), color: '#DC2626', group: 'initialGap', pill: true },
            { text: '÷' },
            { text: resolveSolString(bag, '$sol.entities.rateDiff米/分'), color: '#059669', group: 'rateDiff', pill: true },
            { text: '=' },
            { text: resolveSolString(bag, '$sol.entities.catchUpMinutes分钟'), color: '#059669', group: 'catchUpTime', pill: true },
          ],
        },
      ];

      return {
        knownPills: stressMode
          ? [
              {
                text: resolveSolString(
                  bag,
                  '已知条件①：快慢两人同向出发，初始相距 $sol.entities.initialGapMeters米，慢者在前每分钟走 $sol.entities.slowRate米'
                ),
                color: '#DC2626',
              },
              {
                text: resolveSolString(
                  bag,
                  '已知条件②：快者在后每分钟走 $sol.entities.fastRate米，求几分钟后快者追上慢者？'
                ),
                color: '#2563EB',
              },
            ]
          : [
              { text: resolveSolString(bag, '初始差 $sol.entities.initialGapMeters米'), color: '#DC2626' },
              { text: resolveSolString(bag, '快 $sol.entities.fastRate米/分'), color: '#2563EB' },
              { text: resolveSolString(bag, '慢 $sol.entities.slowRate米/分'), color: '#EA580C' },
            ],
        formulas,
        spokenCaptionAt: (ms) => pickCaption(tracks, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(tracks, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'dual_motion_track',
            subMode: 'chase_same_dir',
            initialGap: '$sol.entities.initialGapMeters',
            fastRate: '$sol.entities.fastRate',
            slowRate: '$sol.entities.slowRate',
            rateDiff: '$sol.entities.rateDiff',
            catchUpTime: '$sol.entities.catchUpMinutes',
            catchUpDistance: '$sol.entities.catchUpPointMeters',
          },
          null,
          2
        ),
      };
    }

    const bag = SAMPLE_SOL_BAGS_F['dual_motion_track:meet_opposite'];
    const tracks: CaptionTrackItem[] = [
      {
        t0: 0.0,
        t1: 0.8,
        spoken: '全长 300 米直路，甲从左端每分钟走 60 米，乙从右端每分钟走 40 米，同时相向出发。',
        action: 'OppositeTrack.init(distance=300m, left=60m/min, right=40m/min)',
      },
      {
        t0: 0.8,
        t1: 3.2,
        spoken: '路面上按第 1、2 分钟切出蓝橙配对色带：每过 1 分钟两人合走 60+40=100 米！',
        action: 'OppositeTrack.sliceMinuteBands(combinedRate=100m/min, step=1..2)',
      },
      {
        t0: 3.2,
        t1: 4.5,
        spoken: '第 3 分钟色带严丝合缝铺满 300 米！两人在距左端 180 米处插上小红旗精准会师！',
        action: 'OppositeTrack.plantFlag(time=3min, meetOffset=180m)',
      },
      {
        t0: 4.5,
        t1: 6.0,
        spoken: '总路程 300 除以速度和 100 等于 3 分钟，相遇点在 60×3 = 180 米处！',
        action: 'OppositeTrack.verifyMeet(time=3min, pos=180m)',
      },
    ];

    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 1300,
        prefix: '每分合走:',
        tokens: [
          { text: resolveSolString(bag, '$sol.entities.leftRate米/分'), color: '#2563EB', group: 'leftRate', pill: true },
          { text: '+' },
          { text: resolveSolString(bag, '$sol.entities.rightRate米/分'), color: '#EA580C', group: 'rightRate', pill: true },
          { text: '=' },
          { text: resolveSolString(bag, '$sol.entities.combinedRate米/分'), color: '#7C3AED', group: 'combinedRate', pill: true },
        ],
      },
      {
        unlockMs: 4350,
        prefix: '相遇会师:',
        tokens: [
          { text: resolveSolString(bag, '$sol.entities.totalDistance米'), color: '#334155', group: 'combinedRate', pill: true },
          { text: '÷' },
          { text: resolveSolString(bag, '$sol.entities.combinedRate'), color: '#7C3AED', group: 'combinedRate', pill: true },
          { text: '=' },
          { text: resolveSolString(bag, '$sol.entities.meetMinutes分($sol.entities.meetOffsetMeters米处)'), color: '#DC2626', group: 'meetPoint', pill: true },
        ],
      },
    ];

    return {
      knownPills: stressMode
        ? [
            {
              text: resolveSolString(
                bag,
                '已知条件①：甲、乙从相距 $sol.entities.totalDistance米 的两地同时相向而行，甲速 $sol.entities.leftRate米/分'
              ),
              color: '#2563EB',
            },
            {
              text: resolveSolString(
                bag,
                '已知条件②：乙速 $sol.entities.rightRate米/分，求经过几分钟相遇及距甲出发点多少米？'
              ),
              color: '#EA580C',
            },
          ]
        : [
            { text: resolveSolString(bag, '相距 $sol.entities.totalDistance米'), color: '#7C3AED' },
            { text: resolveSolString(bag, '甲 $sol.entities.leftRate米/分'), color: '#2563EB' },
            { text: resolveSolString(bag, '乙 $sol.entities.rightRate米/分'), color: '#EA580C' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(tracks, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(tracks, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'dual_motion_track',
          subMode: 'meet_opposite',
          totalDistance: '$sol.entities.totalDistance',
          leftRate: '$sol.entities.leftRate',
          rightRate: '$sol.entities.rightRate',
          combinedRate: '$sol.entities.combinedRate',
          meetMinutes: '$sol.entities.meetMinutes',
          meetOffset: '$sol.entities.meetOffsetMeters',
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    if (env.subMode === 'chase_same_dir') {
      const bag = SAMPLE_SOL_BAGS_F['dual_motion_track:chase_same_dir'];
      const gap = resolveSolNumber(bag, '$sol.entities.initialGapMeters');
      const fast = resolveSolNumber(bag, '$sol.entities.fastRate');
      const slow = resolveSolNumber(bag, '$sol.entities.slowRate');
      const diff = resolveSolNumber(bag, '$sol.entities.rateDiff');
      const mins = resolveSolNumber(bag, '$sol.entities.catchUpMinutes');
      const endDist = resolveSolNumber(bag, '$sol.entities.catchUpPointMeters');

      const cfg: ParallelPursuitTrackConfig = {
        mode: 'chase_same_dir',
        totalTrackScale: endDist,
        initialGap: gap,
        fastRate: fast,
        slowRate: slow,
        stepCount: mins,
        fastLaneBadge: `快${fast}/分`,
        slowLaneBadge: `慢${slow}/分`,
        initialGapBadge: `差${gap}m`,
        catchUpBadge: `${endDist}m追平`,
        distanceUnitSuffix: 'm',
        topStatusAt: (tSec) => {
          if (tSec < 0.8) {
            return env.stressMode
              ? `同向起跑：慢者领先 ${gap}m（红框），快者 ${fast}m/分 追 慢者 ${slow}m/分`
              : `初始相距 ${gap}m：快 ${fast}m/分 追 慢 ${slow}m/分`;
          }
          if (tSec < 4.35) {
            const curMin = Math.min(mins, Math.max(1, Math.ceil(((tSec - 0.75) / 3.6) * mins)));
            return env.stressMode
              ? `第 ${curMin}/${mins} 分钟：每分钟快者多走 ${diff}m，削掉一段红框差距`
              : `第 ${curMin}/${mins} 分钟：每分追近 ${diff}m 削减差距`;
          }
          return env.stressMode
            ? `满 ${mins} 分钟差距清零！两人在 ${endDist}m 同一竖直终点线追平`
            : `${mins} 分钟在 ${endDist}m 线精准追平！`;
        },
        bottomSummaryAt: (tSec) => {
          if (tSec < 4.35) {
            return env.stressMode
              ? `速度差 = ${fast} - ${slow} = ${diff}m/分（每分钟缩短 ${diff}m）`
              : `速度差：${fast} - ${slow} = ${diff}m/分`;
          }
          return env.stressMode
            ? `追及时间 = 路程差 ${gap} ÷ 速度差 ${diff} = ${mins} 分钟（于 ${endDist}m 追上）`
            : `${gap} ÷ (${fast} - ${slow}) = ${mins} 分钟追平`;
        },
      };
      return renderDualVectorTrackModel(env, cfg);
    }

    const bag = SAMPLE_SOL_BAGS_F['dual_motion_track:meet_opposite'];
    const total = resolveSolNumber(bag, '$sol.entities.totalDistance');
    const rateL = resolveSolNumber(bag, '$sol.entities.leftRate');
    const rateR = resolveSolNumber(bag, '$sol.entities.rightRate');
    const comb = resolveSolNumber(bag, '$sol.entities.combinedRate');
    const mins = resolveSolNumber(bag, '$sol.entities.meetMinutes');
    const meetPos = resolveSolNumber(bag, '$sol.entities.meetOffsetMeters');

    const cfg: OppositeConvergenceTrackConfig = {
      mode: 'meet_opposite',
      totalDistance: total,
      leftRate: rateL,
      rightRate: rateR,
      stepCount: mins,
      leftVectorBadge: `甲 ${rateL}m/分 →`,
      rightVectorBadge: `← 乙 ${rateR}m/分`,
      convergeFlagBadge: '会师!',
      distanceUnitSuffix: 'm',
      topStatusAt: (tSec) => {
        if (tSec < 0.8) {
          return env.stressMode
            ? `相向出发：总长 ${total}m，甲从左端 ${rateL}m/分，乙从右端 ${rateR}m/分`
            : `全长 ${total}m：甲 ${rateL}m/分 ↔ 乙 ${rateR}m/分`;
        }
        if (tSec < 4.35) {
          const curMin = Math.min(mins, Math.max(1, Math.ceil(((tSec - 0.75) / 3.6) * mins)));
          return env.stressMode
            ? `第 ${curMin}/${mins} 分钟色带推进：每分钟蓝(${rateL}m)+橙(${rateR}m)合走 ${comb}m`
            : `第 ${curMin}/${mins} 分钟：每分合走 ${rateL}+${rateR}=${comb}m`;
        }
        return env.stressMode
          ? `${mins} 分钟色带合拢！在距左端 ${meetPos}m 处插小红旗精准会师`
          : `${mins} 分钟在 ${meetPos}m 处插小红旗会师！`;
      },
      bottomSummaryAt: (tSec) => {
        if (tSec < 4.35) {
          return env.stressMode
            ? `速度和 = ${rateL} + ${rateR} = ${comb}m/分，观察蓝橙色带逐分钟铺满全程`
            : `速度和：${rateL} + ${rateR} = ${comb}m/分`;
        }
        return env.stressMode
          ? `${total} ÷ (${rateL}+${rateR}) = ${mins}分 · 会师点 ${rateL}×${mins} = ${meetPos}m`
          : `${total} ÷ ${comb} = ${mins}分 → ${meetPos}m 处相遇`;
      },
    };
    return renderDualVectorTrackModel(env, cfg);
  },
};

// ============================================================================
// ㉟ logic_exclusion_matrix（逻辑推理 · 二维真值 ✓ / × 排除矩阵表）
// ============================================================================

export const LOGIC_EXCLUSION_MATRIX_SAMPLE: PrimitiveSampleDescriptorF = {
  id: 'logic_exclusion_matrix',
  orderNo: 35,
  domain: '数学思维',
  topicsCovered: [
    '二维列表法逻辑推理',
    '肯定格行列十字排除定律',
    '唯一剩余空格链式锁定推理',
  ],
  badge: '㉟ 逻辑排除真值表',
  subtitle: '线索打× · 十字封锁 · 唯一格亮✓',
  coverageCount: 112,
  getSceneMeta(stressMode: boolean) {
    const bag = SAMPLE_SOL_BAGS_F.logic_exclusion_matrix;
    const tracks: CaptionTrackItem[] = [
      {
        t0: 0.0,
        t1: 0.8,
        spoken: '画出甲、乙、丙与语文、数学、英语的 3×3 逻辑推理真值表。',
        action: 'TruthTable.initGrid(rows=["甲","乙","丙"], cols=["语文","数学","英语"])',
      },
      {
        t0: 0.8,
        t1: 1.9,
        spoken: '线索①“甲不教语文”：直接在（甲，语文）格打上醒目的红叉 ×！',
        action: 'TruthTable.markFalseDirect(row="甲", col="语文")',
      },
      {
        t0: 1.9,
        t1: 3.6,
        spoken: '线索②“乙教数学”：（乙，数学）亮绿底打 ✓，十字激光扫过把同行同列其余格全封锁打灰 ×！',
        action: 'TruthTable.markTrueWithCrossLaser(row="乙", col="数学")',
      },
      {
        t0: 3.6,
        t1: 6.0,
        spoken: '看甲这一行只剩（甲，英语）唯一空格亮绿 ✓，最后丙自动锁定（丙，语文）✓！',
        action: 'TruthTable.chainResolveUnique(甲->"英语", 丙->"语文")',
      },
    ];

    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 2200,
        prefix: '十字定律:',
        tokens: [
          { text: resolveSolString(bag, '乙→$sol.entities.roleBResult✓'), color: '#059669', group: 'roleB', pill: true },
          { text: '→' },
          { text: '同行同列其余打×', color: '#64748B', group: 'roleB', pill: true },
        ],
      },
      {
        unlockMs: 4950,
        prefix: '唯一锁定:',
        tokens: [
          { text: resolveSolString(bag, '甲:$sol.entities.roleAResult'), color: '#2563EB', group: 'roleA', pill: true },
          { text: '·' },
          { text: resolveSolString(bag, '乙:$sol.entities.roleBResult'), color: '#059669', group: 'roleB', pill: true },
          { text: '·' },
          { text: resolveSolString(bag, '丙:$sol.entities.roleCResult'), color: '#7C3AED', group: 'roleC', pill: true },
        ],
      },
    ];

    return {
      knownPills: stressMode
        ? [
            {
              text: '已知条件①：甲、乙、丙三位老师分别教语文、数学、英语中的一门，且每人所教学科互不相同',
              color: '#2563EB',
            },
            {
              text: '已知条件②：线索给出“甲不教语文”、“乙教数学”，用 3×3 真值表推演三人各教哪一科？',
              color: '#059669',
            },
          ]
        : [
            { text: '甲乙丙教语数英', color: '#2563EB' },
            { text: '①甲不教语文', color: '#DC2626' },
            { text: '②乙教数学', color: '#059669' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(tracks, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(tracks, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'logic_exclusion_matrix',
          matrixOrder: '$sol.entities.matrixOrder',
          clueCount: '$sol.entities.clueCount',
          deducedMapping: {
            roleA: '$sol.entities.roleAResult',
            roleB: '$sol.entities.roleBResult',
            roleC: '$sol.entities.roleCResult',
          },
        },
        null,
        2
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const cfg: ExclusionTruthTableConfig = {
      rowHeaders: ['甲', '乙', '丙'],
      colHeaders: ['语文', '数学', '英语'],
      cellRules: [
        // ① 甲不教语文 -> (0,0) 红 ×
        { row: 0, col: 0, mark: 'falseDirect', triggerSec: 0.85 },
        // ② 乙教数学 -> (1,1) 绿 ✓ + 同行同列十字排除灰 ×
        { row: 1, col: 1, mark: 'true', triggerSec: 1.95 },
        { row: 1, col: 0, mark: 'falseAuto', triggerSec: 2.55 },
        { row: 1, col: 2, mark: 'falseAuto', triggerSec: 2.65 },
        { row: 0, col: 1, mark: 'falseAuto', triggerSec: 2.75 },
        { row: 2, col: 1, mark: 'falseAuto', triggerSec: 2.85 },
        // ③ 甲只剩 (0,2) 英语 唯一空格亮 ✓ -> 同列 (2,2) 打灰 × -> 丙锁定 (2,0) 语文 ✓
        { row: 0, col: 2, mark: 'true', triggerSec: 3.75 },
        { row: 2, col: 2, mark: 'falseAuto', triggerSec: 4.35 },
        { row: 2, col: 0, mark: 'true', triggerSec: 4.95 },
      ],
      crossBeams: [
        { pivotRow: 1, pivotCol: 1, startSec: 2.3, endSec: 3.05, rowOnlyOrColOnly: 'both' },
        { pivotRow: 0, pivotCol: 2, startSec: 4.1, endSec: 4.55, rowOnlyOrColOnly: 'colOnly' },
      ],
      rowSummaries: [
        {
          rowLabel: '甲',
          pendingText: '甲 : 待定',
          resolvedText: '甲→英语 ✓',
          resolveSec: 3.75,
          accentColor: '#2563EB',
          groupKey: 'roleA',
        },
        {
          rowLabel: '乙',
          pendingText: '乙 : 待定',
          resolvedText: '乙→数学 ✓',
          resolveSec: 1.95,
          accentColor: '#059669',
          groupKey: 'roleB',
        },
        {
          rowLabel: '丙',
          pendingText: '丙 : 待定',
          resolvedText: '丙→语文 ✓',
          resolveSec: 4.95,
          accentColor: '#7C3AED',
          groupKey: 'roleC',
        },
      ],
      topStatusAt: (tSec) => {
        if (tSec < 0.85) {
          return env.stressMode ? '建立 3×3 真值推理表：行=甲/乙/丙，列=语文/数学/英语' : '3×3 推理表（甲乙丙 × 语数英）';
        }
        if (tSec < 1.95) {
          return env.stressMode ? '线索①“甲不教语文”：在 (甲, 语文) 格直接打红 ×' : '① 甲不教语文 → (甲,语) 打红 ×';
        }
        if (tSec < 3.7) {
          return env.stressMode
            ? '线索②“乙教数学”：(乙,数)亮绿 ✓，十字激光将同行同列其余格封锁打灰 ×'
            : '② (乙,数)亮 ✓，十字激光封锁同行同列';
        }
        if (tSec < 4.9) {
          return env.stressMode
            ? '步骤③ 甲行只剩唯一空格 (甲,英语) → 自动亮绿 ✓ 并封锁英语列'
            : '③ 甲行仅剩 (甲,英) 唯一空格 → 亮绿 ✓';
        }
        return env.stressMode
          ? '推理完成！丙自动锁定唯一空格 (丙,语文) ✓ → 甲英·乙数·丙语'
          : '全部锁定：甲教英语 · 乙教数学 · 丙教语文！';
      },
      bottomSummaryAt: (tSec) => {
        if (tSec < 3.7) {
          return env.stressMode ? '排除法则：每行每列恰有 1 个 ✓，一旦定 ✓ 其余同行同列必为 ×' : '定一 ✓ 则同行同列其余必为 ×';
        }
        return env.stressMode
          ? '唯一格锁定：甲 → 英语 ✓ ，乙 → 数学 ✓ ，丙 → 语文 ✓'
          : '结论：甲(英) · 乙(数) · 丙(语)';
      },
    };
    return renderExclusionTruthTable(env, cfg);
  },
};

// ============================================================================
// 导出数学思维领域全量 5 个新增图元样例数组 SAMPLES_F
// ============================================================================

export const SAMPLES_F: PrimitiveSampleDescriptorF[] = [
  PATTERN_CYCLE_GNOMON_SAMPLE,
  CRITERIA_PARTITION_BINS_SAMPLE,
  INTERVAL_BOUNDARY_RULER_SAMPLE,
  DUAL_MOTION_TRACK_SAMPLE,
  LOGIC_EXCLUSION_MATRIX_SAMPLE,
];
