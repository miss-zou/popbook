/**
 * 标准黑板画图工具箱 · 图元演示与压测样例集 B（orderNo: 4, 8, 9, 11, 12, 14）
 *
 * 所有具体教学例题文案、双轨字幕、变色算式与 $sol 导演 JSON 均集中在本演示配置文件中，
 * 底层渲染调用 primitivesB.ts 的纯数学几何接口。
 */

import {
  type BBoxItem,
  type FormulaRowSpec,
  type RenderEnv,
  clamp,
  renderBarMeanTransfer,
  renderBipartiteMatch,
  renderCompassBearing,
  renderCylinderUnroll,
  renderDialElapsed,
  renderDualLineTrend,
  renderEquationBalance,
  renderGridRotation,
  renderNumberLineJump,
  renderPolygonMerge,
  renderVennOverlap,
  renderVoxelThreeViews,
} from './primitivesB';
import type { PrimitiveSampleDescriptor } from './types';

interface CaptionSegment {
  t0: number;
  t1: number;
  spoken: string;
  action: string;
}

function pickCaption(segments: CaptionSegment[], timeMs: number): CaptionSegment {
  const tSec = clamp(timeMs, 0, 6000) / 1000;
  for (let i = 0; i < segments.length; i++) {
    if (tSec >= segments[i].t0 && tSec <= segments[i].t1 + 0.005) {
      return segments[i];
    }
  }
  return segments[segments.length - 1];
}

// ============================================================================
// ④ number_line_shape_2d (orderNo: 4 · 307 题)
// ============================================================================

const SAMPLE_4_NUMBER_LINE_SHAPE_2D: PrimitiveSampleDescriptor = {
  id: 'number_line_shape_2d',
  orderNo: 4,
  domain: '图形与几何',
  topicsCovered: ['周长', '平面图形', '图形拼接消隐边', '数轴跳格相遇'],
  badge: '④ 数轴跳格与多边形',
  subtitle: '拼图形消隐 · 数轴相遇',
  coverageCount: 307,
  subModes: [
    { key: 'polygon_merge', label: '正方形拼长方形' },
    { key: 'number_line_jump', label: '数轴跳格相遇' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'polygon_merge';
    if (mode === 'number_line_jump') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 0.9,
          spoken: '画出 0 到 12 的标准刻度数轴，青蛙甲在 0，青蛙乙在 12。',
          action: 'NumberLine.initAxis(min=0, max=12, origins=[0, 12])',
        },
        {
          t0: 0.9,
          t1: 2.8,
          spoken: '甲每次向右跳 +2 格，乙同时每次向左跳 -1 格，弧形箭头同步推进。',
          action: 'NumberLine.jumpStep(trackA=+2, trackB=-1, step=1..2)',
        },
        {
          t0: 2.8,
          t1: 4.5,
          spoken: '连续跳满 4 次：甲跳了 4×2=8 格，乙往回跳了 4×1=4 格。',
          action: 'NumberLine.jumpStep(trackA->8, trackB->8, step=3..4)',
        },
        {
          t0: 4.5,
          t1: 6.0,
          spoken: '两只小青蛙稳稳落在刻度 8 相遇！8 + 4 正好等于总路程 12 格！',
          action: 'NumberLine.convergeMeet(tick=8, verifySum=12)',
        },
      ];
      const formulas: FormulaRowSpec[] = [
        {
          unlockMs: 900,
          prefix: '跳次:',
          tokens: [
            { text: '12格', color: '#2563EB', group: 'trackA', pill: true },
            { text: '÷ (2 + 1) =' },
            { text: '4 次', color: '#7C3AED', group: 'meet', pill: true },
          ],
        },
        {
          unlockMs: 4400,
          prefix: '落点:',
          tokens: [
            { text: '0 + 2×', color: '#334155' },
            { text: '4', color: '#7C3AED', group: 'meet', pill: true },
            { text: '=' },
            { text: '刻度 8', color: '#059669', group: 'meet', pill: true },
          ],
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：数轴上小青蛙甲从起点 0 出发，每次向右连续跳 2 格', color: '#2563EB' },
              { text: '已知条件②：小青蛙乙同时从刻度 12 出发每次向左跳 1 格，求几步后在哪一格相遇？', color: '#EA580C' },
            ]
          : [
              { text: '甲从 0 每次 +2', color: '#2563EB' },
              { text: '乙从 12 每次 -1', color: '#EA580C' },
              { text: '求相遇刻度', color: '#059669' },
            ],
        formulas,
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'number_line_shape_2d',
            subMode: 'number_line_jump',
            axis: { min: '$sol.entities.axisMin', max: '$sol.entities.axisMax' },
            tracks: [
              { from: '$sol.entities.startA', delta: '$sol.entities.stepA', hops: '$sol.entities.hops' },
              { from: '$sol.entities.startB', delta: '$sol.entities.stepB', hops: '$sol.entities.hops' },
            ],
            meetAt: '$sol.entities.meetTick',
          },
          null,
          2,
        ),
      };
    }

    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 1.4,
        spoken: '先摆出两个边长都是 4 厘米的正方形，各自有 4 条边，合起来共 8 条边。',
        action: 'PolygonMerge.placeSquares(count=2, side=4cm, totalEdges=8)',
      },
      {
        t0: 1.4,
        t1: 2.9,
        spoken: '把两个正方形面对面平移靠拢，严丝合缝拼成一个大长方形。',
        action: 'PolygonMerge.translateTogether(gap: 44px -> 0px)',
      },
      {
        t0: 2.9,
        t1: 4.3,
        spoken: '注意看中间！拼缝处有 2 条边贴在一起藏进内部，算周长时必须减掉！',
        action: 'PolygonMerge.hideInternalSeam(hiddenEdges=2, style=redDashed)',
      },
      {
        t0: 4.3,
        t1: 6.0,
        spoken: '沿着外围绿线逐条数一圈：共 6 条 4 厘米边，新周长等于 24 厘米！',
        action: 'PolygonMerge.traceOuterPerimeter(edges=6, perim=24cm)',
      },
    ];
    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 800,
        prefix: '外边数:',
        tokens: [
          { text: '8条', color: '#2563EB', group: 'side', pill: true },
          { text: '-' },
          { text: '2条重合', color: '#DC2626', group: 'seam', pill: true },
          { text: '=' },
          { text: '6条', color: '#059669', group: 'perim', pill: true },
        ],
      },
      {
        unlockMs: 4500,
        prefix: '新周长:',
        tokens: [
          { text: '6条', color: '#059669', group: 'perim', pill: true },
          { text: '×' },
          { text: '4cm', color: '#2563EB', group: 'side', pill: true },
          { text: '=' },
          { text: '24 cm', color: '#059669', group: 'perim', pill: true },
        ],
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：桌上有两个完全相同、每条边长均为 4cm 的蓝色正方形纸片', color: '#2563EB' },
            { text: '已知条件②：把它们不重叠地拼成一个长方形，求拼成后大长方形的外围周长是多少？', color: '#059669' },
          ]
        : [
            { text: '2 个正方形', color: '#2563EB' },
            { text: '边长 4cm', color: '#EA580C' },
            { text: '拼长方形求周长', color: '#059669' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'number_line_shape_2d',
          subMode: 'polygon_merge',
          unitShape: { kind: 'square', sideCm: '$sol.entities.sideCm', count: 2 },
          hiddenSeamEdges: '$sol.entities.seamEdges',
          outerPerimeterEdges: '$sol.entities.outerEdges',
          perimeterCm: '$sol.entities.perimeterCm',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'polygon_merge';
    if (mode === 'number_line_jump') {
      return renderNumberLineJump(env, {
        minTick: 0,
        maxTick: 12,
        meetingTick: 8,
        tracks: [
          {
            id: 'frog-left',
            startTick: 0,
            stepDelta: 2,
            hopCount: 4,
            color: '#2563EB',
            stepBadge: '+2格/次',
            groupKey: 'trackA',
          },
          {
            id: 'frog-right',
            startTick: 12,
            stepDelta: -1,
            hopCount: 4,
            color: '#EA580C',
            stepBadge: '-1格/次',
            groupKey: 'trackB',
          },
        ],
        topStatusAt: (tSec) => {
          if (tSec < 0.9) {
            return env.stressMode
              ? '起点就位：小青蛙甲在刻度 0，小青蛙乙在刻度 12'
              : '起点：甲在 0，乙在 12';
          }
          if (tSec < 4.5) {
            const stepNow = Math.min(4, Math.max(1, Math.ceil(((tSec - 0.8) / 3.7) * 4)));
            return env.stressMode
              ? `同步第 ${stepNow}/4 跳：甲向右每次 +2 格，乙向左每次 -1 格`
              : `正在第 ${stepNow}/4 跳：甲 +2，乙 -1`;
          }
          return env.stressMode
            ? '跳满 4 次精准会师：两只小青蛙同时落在刻度 8！'
            : '4 次跳格完成：在刻度 8 相遇！';
        },
        bottomSummaryText: env.stressMode
          ? '甲右跳 8 格 + 乙左跳 4 格 = 总距 12 格 → 相遇点刻度 8'
          : '0 + 2×4 = 8（与 12 - 1×4 = 8 相遇）',
      });
    }

    return renderPolygonMerge(env, {
      sideLengthLabel: '4cm',
      outerEdgeCount: 6,
      initialPromptText: env.stressMode
        ? '两个边长 4cm 的正方形独立摆放，初始共有 8 条边'
        : '两个 4cm 正方形（共 8 条边）',
      seamHiddenText: env.stressMode
        ? '中间拼缝重合藏起 2 条 4cm 边（周长要减掉这 2 条）'
        : '✂ 中间重合消隐 2 条边',
      tracingProgressTemplate: (k, total) =>
        env.stressMode
          ? `正在描外围周长：第 ${k}/${total} 条边（每条 4cm，内部重合边不计）`
          : `正在描外围周长：第 ${k}/${total} 条边（每条 4cm）`,
      tracedCompleteText: env.stressMode
        ? '外围一圈描满：外围共 6 条边 × 4cm = 24cm'
        : '外围共 6 条边 × 4cm = 24cm',
    });
  },
};

// ============================================================================
// ⑧ measure_dial (orderNo: 8 · 302 题)
// ============================================================================

const SAMPLE_8_MEASURE_DIAL: PrimitiveSampleDescriptor = {
  id: 'measure_dial',
  orderNo: 8,
  domain: '量与计量',
  topicsCovered: ['时间', '方程', '钟面经过时间', '天平等式平衡性质'],
  badge: '⑧ 度量表盘与等式天平',
  subtitle: '天平解方程 · 跨整点钟表',
  coverageCount: 302,
  subModes: [
    { key: 'equation_balance', label: '等式天平 2x+10=50' },
    { key: 'clock_elapsed', label: '钟面经过时间' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'equation_balance';
    if (mode === 'clock_elapsed') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 0.6,
          spoken: '起始时刻是 2:45，分针正好指在数字 9，离整点 3:00 还差几格呢？',
          action: 'ClockDial.setStart(time="2:45", minuteHand=9)',
        },
        {
          t0: 0.6,
          t1: 2.7,
          spoken: '第一步凑整点：分针从 9 顺时针扫过蓝色扇形走到 12，经过了 15 分钟到 3:00！',
          action: 'ClockDial.sweepSector1(from=9, to=12, delta=+15min)',
        },
        {
          t0: 2.7,
          t1: 4.9,
          spoken: '第二步从整点 3:00 继续扫过绿色扇形走到 4，又经过了 20 分钟到达 3:20！',
          action: 'ClockDial.sweepSector2(from=12, to=4, delta=+20min)',
        },
        {
          t0: 4.9,
          t1: 6.0,
          spoken: '两段相加：15 分钟加 20 分钟，一共经过了 35 分钟！',
          action: 'ClockDial.sumElapsed(15 + 20 = 35min)',
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：学校下午第一节阅读课从 2:45 准时开始上课', color: '#2563EB' },
              { text: '已知条件②：下课铃在 3:20 响起，跨过整点 3:00 一共经过了多少分钟？', color: '#059669' },
            ]
          : [
              { text: '开始 2:45', color: '#2563EB' },
              { text: '结束 3:20', color: '#059669' },
              { text: '求经过几分', color: '#7C3AED' },
            ],
        formulas: [
          {
            unlockMs: 2400,
            prefix: '① 分段:',
            tokens: [
              { text: '15分(到3:00)', color: '#2563EB', group: 'seg1', pill: true },
              { text: '+' },
              { text: '20分(到3:20)', color: '#059669', group: 'seg2', pill: true },
            ],
          },
          {
            unlockMs: 4800,
            prefix: '② 合计经过:',
            tokens: [
              { text: '15', color: '#2563EB', group: 'seg1', pill: true },
              { text: '+' },
              { text: '20', color: '#059669', group: 'seg2', pill: true },
              { text: '=' },
              { text: '35 分钟', color: '#7C3AED', group: 'all', pill: true },
            ],
          },
        ],
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'measure_dial',
            subMode: 'clock_elapsed',
            startTime: '$sol.entities.startTime',
            endTime: '$sol.entities.endTime',
            bridgeHour: '3:00',
            segmentsMin: ['$sol.entities.toHourMin', '$sol.entities.afterHourMin'],
            totalMin: '$sol.entities.totalElapsedMin',
          },
          null,
          2,
        ),
      };
    }

    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 1.5,
        spoken: '天平保持水平平衡：左盘是 2 个 x 方块加 10 克砝码，右盘是 50 克砝码。',
        action: 'BalanceScale.initEquation("2x + 10 = 50", tilt=0deg)',
      },
      {
        t0: 1.5,
        t1: 3.3,
        spoken: '等式性质一：左右托盘同时吊走 10 克砝码，横梁微晃后依然水平，得到 2x = 40！',
        action: 'BalanceScale.deductBothSides(weight=10g) -> "2x = 40"',
      },
      {
        t0: 3.3,
        t1: 4.9,
        spoken: '等式性质二：把左盘的 2x 和右盘的 40 克同时平均分成 2 份！',
        action: 'BalanceScale.divideBothSides(divisor=2) -> highlightShare(1/2)',
      },
      {
        t0: 4.9,
        t1: 6.0,
        spoken: '取其中高亮的 1 份对比：1 个 x 正好对应 20 克，解得 x = 20！',
        action: 'BalanceScale.solveUnknown(x=20)',
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：天平左盘放有 2 个相同未知重量的蓝色方块 x 和 1 个 10g 砝码', color: '#2563EB' },
            { text: '已知条件②：天平右盘放有 50g 砝码恰好水平平衡，列方程 2x + 10 = 50 求 x', color: '#059669' },
          ]
        : [
            { text: '左盘 2x + 10g', color: '#2563EB' },
            { text: '右盘 50g 平衡', color: '#EA580C' },
            { text: '解方程求 x', color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 1600,
          prefix: '① 同减:',
          tokens: [
            { text: '2x + 10', color: '#2563EB', group: 'unknown', pill: true },
            { text: '-' },
            { text: '10', color: '#EA580C', group: 'deduct', pill: true },
            { text: '= 50 - 10 →' },
            { text: '2x = 40', color: '#0284C7', group: 'unknown', pill: true },
          ],
        },
        {
          unlockMs: 3600,
          prefix: '② 同除:',
          tokens: [
            { text: '2x ÷ 2 =' },
            { text: '40', color: '#0284C7', group: 'unknown', pill: true },
            { text: '÷ 2 →' },
            { text: 'x = 20', color: '#059669', group: 'solution', pill: true },
          ],
        },
      ],
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'measure_dial',
          subMode: 'equation_balance',
          equation: '2x + 10 = 50',
          coeff: '$sol.entities.coeff',
          constant: '$sol.entities.constant',
          rhs: '$sol.entities.rhs',
          solution: '$sol.entities.x',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'equation_balance';
    if (mode === 'clock_elapsed') {
      return renderDialElapsed(env, {
        startHour: 2,
        startMinute: 45,
        firstSweepMinutes: 15,
        secondSweepMinutes: 20,
        step1CardText: env.stressMode ? '① 2:45→3:00 蓝弧 +15分' : '① 到3:00: +15分',
        step2CardText: env.stressMode ? '② 3:00→3:20 绿弧 +20分' : '② 到3:20: +20分',
        topStatusAt: (tSec) => {
          if (tSec < 0.6) return env.stressMode ? '起始时刻 2:45（分针指 9），准备先凑整点 3:00' : '起始 2:45（分针指 9）';
          if (tSec < 2.75) return env.stressMode ? '第1段跨整点：分针从 9 扫到 12，走过 15 分钟到 3:00' : '蓝弧凑整点：2:45 → 3:00 (+15分)';
          return env.stressMode ? '第2段续走：分针从 12 扫到 4，再走 20 分钟到达 3:20' : '绿弧走余量：3:00 → 3:20 (+20分)';
        },
        bottomSummaryText: env.stressMode
          ? '跨整点分段相加：15 分 + 20 分 = 共经过 35 分钟'
          : '经过时间：15 + 20 = 35 分',
      });
    }

    return renderEquationBalance(env, {
      unknownSymbol: 'x',
      unknownCount: 2,
      initialRightTotalLabel: '50g',
      deductValueLabel: '10g',
      remainingTotalLabel: '40g',
      singleShareLabel: '20g',
      topStatusAt: (tSec) => {
        if (tSec < 1.5) {
          return env.stressMode
            ? '初始天平水平：左盘 2x + 10g = 右盘 50g'
            : '天平平衡：2x + 10 = 50';
        }
        if (tSec < 3.4) {
          return env.stressMode
            ? '第一步：左右托盘同时吊走 10g 砝码，横梁微晃恢复平衡 → 2x = 40'
            : '① 两边同时减 10g → 2x = 40';
        }
        return env.stressMode
          ? '第二步：左右同时平分成 2 份并高亮 1 份 → x = 20g'
          : '② 两边同时除以 2 → x = 20';
      },
      bottomConclusionText: env.stressMode
        ? '每 1 个 x 方块与 1 份 20g 砝码等重：解得 x = 20'
        : '单份等重锁定：x = 20',
    });
  },
};

// ============================================================================
// ⑨ chart_bar_line (orderNo: 9 · 156 题)
// ============================================================================

const SAMPLE_9_CHART_BAR_LINE: PrimitiveSampleDescriptor = {
  id: 'chart_bar_line',
  orderNo: 9,
  domain: '统计与概率',
  topicsCovered: ['条形图', '折线图', '平均数', '移多补少与复式折线温差'],
  badge: '⑨ 统计图表推演',
  subtitle: '条形移多补少 · 复式折线温差',
  coverageCount: 156,
  subModes: [
    { key: 'bar_average', label: '条形图移多补少' },
    { key: 'line_trend', label: '复式折线最大温差' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'bar_average';
    if (mode === 'line_trend') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 1.0,
          spoken: '展开周一到周五的气温坐标网，橙线记录最高气温，蓝线记录最低气温。',
          action: 'DualLineChart.initAxes(days=5, yRange=[8, 28])',
        },
        {
          t0: 1.0,
          t1: 3.5,
          spoken: '逐日描点连线：可以一眼看出每天最高温与最低温的起伏趋势。',
          action: 'DualLineChart.traceSeries(high=[18,21,26,22,19], low=[11,13,14,15,13])',
        },
        {
          t0: 3.5,
          t1: 5.0,
          spoken: '寻找两条折线竖直距离最宽的一天：周三最高 26°C、最低 14°C！',
          action: 'DualLineChart.annotateMaxDelta(index=2, high=26, low=14)',
        },
        {
          t0: 5.0,
          t1: 6.0,
          spoken: '竖直双向红箭头精准锁定：周三昼夜温差最大，达到 26 - 14 = 12°C！',
          action: 'DualLineChart.lockConclusion(maxDiff=12)',
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：气象站记录了周一至周五每天的最高气温与最低气温复式数据', color: '#EA580C' },
              { text: '已知条件②：观察两条折线的竖直开口间距，找出哪一天的昼夜温差最大是多少度？', color: '#2563EB' },
            ]
          : [
              { text: '橙线: 最高温', color: '#EA580C' },
              { text: '蓝线: 最低温', color: '#2563EB' },
              { text: '找最大温差', color: '#DC2626' },
            ],
        formulas: [
          {
            unlockMs: 3600,
            prefix: '周三极差:',
            tokens: [
              { text: '26°C', color: '#EA580C', group: 'upper', pill: true },
              { text: '-' },
              { text: '14°C', color: '#2563EB', group: 'lower', pill: true },
              { text: '=' },
              { text: '12°C', color: '#DC2626', group: 'delta', pill: true },
            ],
          },
        ],
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'chart_bar_line',
            subMode: 'line_trend',
            xLabels: ['周一', '周二', '周三', '周四', '周五'],
            highSeries: '$sol.entities.highTemps',
            lowSeries: '$sol.entities.lowTemps',
            maxDeltaDayIndex: '$sol.entities.maxDeltaIdx',
            maxDeltaValue: '$sol.entities.maxDelta',
          },
          null,
          2,
        ),
      };
    }

    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 1.35,
        spoken: '4 个小组收集的矿泉水瓶分别是 8 个、5 个、3 个、4 个，柱子高矮不一。',
        action: 'BarChart.growColumns(values=[8, 5, 3, 4])',
      },
      {
        t0: 1.35,
        t1: 2.4,
        spoken: '拉出高度为 5 的红色目标水平虚线，看看谁比虚线高、谁比虚线矮！',
        action: 'BarChart.sweepTargetLine(targetMean=5)',
      },
      {
        t0: 2.4,
        t1: 4.7,
        spoken: '移多补少：把第 1 组高出的 3 格切下来，飞过去补给第 3 组 2 格、第 4 组 1 格！',
        action: 'BarChart.transferBlocks(col1[-3] -> col3[+2], col4[+1])',
      },
      {
        t0: 4.7,
        t1: 6.0,
        spoken: '四列条形整整齐齐平齐在 5！总数 20 除以 4 组，平均每组正是 5 个！',
        action: 'BarChart.convergeEqualHeight(mean=5)',
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：环保小队四个小组收集空瓶数量依次为 8 个、5 个、3 个、4 个', color: '#2563EB' },
            { text: '已知条件②：用条形统计图“移多补少”法把四列变一样高，求平均每组收集几个？', color: '#059669' },
          ]
        : [
            { text: '四组: 8, 5, 3, 4', color: '#2563EB' },
            { text: '移多补少拉平', color: '#EA580C' },
            { text: '求平均数', color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 1200,
          prefix: '求和:',
          tokens: [
            { text: '8 + 5 + 3 + 4 =' },
            { text: '20 个', color: '#2563EB', group: 'excess', pill: true },
          ],
        },
        {
          unlockMs: 4600,
          prefix: '平均:',
          tokens: [
            { text: '20', color: '#2563EB', group: 'excess', pill: true },
            { text: '÷ 4 =' },
            { text: '平均 5 个', color: '#059669', group: 'mean', pill: true },
          ],
        },
      ],
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'chart_bar_line',
          subMode: 'bar_average',
          bars: '$sol.entities.groupCounts',
          targetMean: '$sol.entities.mean',
          transfers: [
            { fromCol: 0, count: 2, toCol: 2 },
            { fromCol: 0, count: 1, toCol: 3 },
          ],
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'bar_average';
    if (mode === 'line_trend') {
      return renderDualLineTrend(env, {
        xLabels: ['一', '二', '三', '四', '五'],
        upperSeries: [18, 21, 26, 22, 19],
        lowerSeries: [11, 13, 14, 15, 13],
        upperName: '最高温',
        lowerName: '最低温',
        minY: 8,
        maxY: 28,
        focusIndex: 2,
        deltaBadgeText: '差 12°C',
        topStatusAt: (tSec) => {
          if (tSec < 3.5) {
            return env.stressMode
              ? '逐日描点绘制最高温(橙)与最低温(蓝)复式折线统计图'
              : '逐点连线：最高温 vs 最低温';
          }
          return env.stressMode
            ? '周三竖直开口最大：最高 26°C 与最低 14°C 相差 12°C'
            : '↕ 锁定周三最大温差：26 - 14 = 12°C';
        },
        bottomSummaryText: env.stressMode
          ? '复式折线同列求差：周三昼夜最大温差 = 12°C'
          : '最大温差在周三：12°C',
      });
    }

    return renderBarMeanTransfer(env, {
      barValues: [8, 5, 3, 4],
      barLabels: ['一组', '二组', '三组', '四组'],
      targetMean: 5,
      maxAxisValue: 8,
      transfers: [
        { fromCol: 0, fromUnitIndex: 7, toCol: 2, toUnitIndex: 3 },
        { fromCol: 0, fromUnitIndex: 6, toCol: 2, toUnitIndex: 4 },
        { fromCol: 0, fromUnitIndex: 5, toCol: 3, toUnitIndex: 4 },
      ],
      meanLineBadge: '均值 5',
      topStatusAt: (tSec) => {
        if (tSec < 1.35) return env.stressMode ? '四列初始高度：8、5、3、4（第一组明显高出一截）' : '初始条形：8, 5, 3, 4';
        if (tSec < 2.4) return env.stressMode ? '拉出高度 5 的水平基准虚线，识别第 1 组多出的 3 格' : '拉出目标均值虚线：5';
        if (tSec < 4.7) return env.stressMode ? '移多补少：第 1 组顶部 3 格飞向第 3 组(+2)与第 4 组(+1)' : '移多补少：切 3 格补齐第 3、4 组';
        return env.stressMode ? '四列条形全部齐平在高度 5，直观得出平均数为 5' : '四列齐平：平均每组 5 个！';
      },
      bottomSummaryText: env.stressMode
        ? '移多补少总数不变：(8 + 5 + 3 + 4) ÷ 4 = 5 个'
        : '四列齐平在 5 → 平均数 = 5',
    });
  },
};

// ============================================================================
// ⑪ relation_graph_venn (orderNo: 11 · 48 题)
// ============================================================================

const SAMPLE_11_RELATION_GRAPH_VENN: PrimitiveSampleDescriptor = {
  id: 'relation_graph_venn',
  orderNo: 11,
  domain: '数学思维',
  topicsCovered: ['分类', '集合韦恩重叠容斥', '二分图连线搭配乘法原理'],
  badge: '⑪ 连线搭配与韦恩圈',
  subtitle: '韦恩重叠容斥 · 2×3连线搭配',
  coverageCount: 48,
  subModes: [
    { key: 'venn_overlap', label: '韦恩重叠圈 6+5-2' },
    { key: 'bipartite_match', label: '帽裤 2×3 搭配连线' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'venn_overlap';
    if (mode === 'bipartite_match') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 0.9,
          spoken: '上排摆好 2 顶不同的帽子，下排摆好 3 条不同的裤子。',
          action: 'BipartiteMatch.placeNodes(top=2, bottom=3)',
        },
        {
          t0: 0.9,
          t1: 2.9,
          spoken: '先选第 1 顶蓝帽：分别和下排 3 条裤子连线，发射出第 1 束 3 种搭配！',
          action: 'BipartiteMatch.connectBundle(topIndex=0, count=3)',
        },
        {
          t0: 2.9,
          t1: 4.9,
          spoken: '再选第 2 顶橙帽：同样能和下排 3 条裤子各连一条线，又添 3 种搭配！',
          action: 'BipartiteMatch.connectBundle(topIndex=1, count=3)',
        },
        {
          t0: 4.9,
          t1: 6.0,
          spoken: '2 个 3 相加就是乘法：2 × 3 = 6 种不重不漏的穿衣搭配！',
          action: 'BipartiteMatch.completeProduct(2 * 3 = 6)',
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：衣柜上层有 2 顶不同颜色的太阳帽（蓝帽、橙帽）', color: '#2563EB' },
              { text: '已知条件②：下层有 3 条不同款式的运动裤，每次选 1 顶帽配 1 条裤共几种穿法？', color: '#059669' },
            ]
          : [
              { text: '上装: 2 顶帽子', color: '#2563EB' },
              { text: '下装: 3 条裤子', color: '#059669' },
              { text: '求共有几种搭配', color: '#EA580C' },
            ],
        formulas: [
          {
            unlockMs: 2600,
            prefix: '分束:',
            tokens: [
              { text: '3种(帽①)', color: '#2563EB', group: 'top0', pill: true },
              { text: '+' },
              { text: '3种(帽②)', color: '#EA580C', group: 'top1', pill: true },
            ],
          },
          {
            unlockMs: 4800,
            prefix: '乘法:',
            tokens: [
              { text: '2', color: '#2563EB', group: 'top0', pill: true },
              { text: '×' },
              { text: '3', color: '#059669', group: 'top1', pill: true },
              { text: '=' },
              { text: '6 种搭配', color: '#059669', group: 'total', pill: true },
            ],
          },
        ],
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'relation_graph_venn',
            subMode: 'bipartite_match',
            topSetCount: '$sol.entities.hats',
            bottomSetCount: '$sol.entities.pants',
            totalCombinations: '$sol.entities.combinations',
          },
          null,
          2,
        ),
      };
    }

    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 1.3,
        spoken: '左圈表示参加跳绳的 6 人，右圈表示参加踢毽的 5 人。',
        action: 'VennDiagram.initCircles(left=6, right=5, separated=true)',
      },
      {
        t0: 1.3,
        t1: 3.6,
        spoken: '两圈平滑相向移动重叠！中间紫色交集圈出既跳绳又踢毽的 2 人！',
        action: 'VennDiagram.intersect(overlap=2, leftOnly=4, rightOnly=3)',
      },
      {
        t0: 3.6,
        t1: 5.0,
        spoken: '看两侧月牙：只跳绳变成 6-2=4 人，只踢毽变成 5-2=3 人。',
        action: 'VennDiagram.updateExclusiveCounts(leftOnly=4, rightOnly=3)',
      },
      {
        t0: 5.0,
        t1: 6.0,
        spoken: '减去重复多算的 2 人：6 + 5 - 2 = 9 人，和 4 + 2 + 3 完全一致！',
        action: 'VennDiagram.lockUnionTotal(total=9)',
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：三(1)班报名参加跳绳比赛的有 6 人，参加踢毽比赛的有 5 人', color: '#2563EB' },
            { text: '已知条件②：其中有 2 名同学两项比赛都报了名，求参赛同学一共有多少人？', color: '#7C3AED' },
          ]
        : [
            { text: '跳绳 6 人', color: '#2563EB' },
            { text: '踢毽 5 人', color: '#EA580C' },
            { text: '两项都参加 2 人', color: '#7C3AED' },
          ],
      formulas: [
        {
          unlockMs: 1100,
          prefix: '容斥:',
          tokens: [
            { text: '6人', color: '#2563EB', group: 'leftSet', pill: true },
            { text: '+' },
            { text: '5人', color: '#EA580C', group: 'rightSet', pill: true },
            { text: '-' },
            { text: '2重叠', color: '#7C3AED', group: 'overlap', pill: true },
            { text: '=' },
            { text: '9 人', color: '#059669', group: 'all', pill: true },
          ],
        },
      ],
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'relation_graph_venn',
          subMode: 'venn_overlap',
          setA: { label: '跳绳', count: '$sol.entities.setA' },
          setB: { label: '踢毽', count: '$sol.entities.setB' },
          intersection: '$sol.entities.both',
          unionTotal: '$sol.entities.unionTotal',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'venn_overlap';
    if (mode === 'bipartite_match') {
      return renderBipartiteMatch(env, {
        topNodes: ['帽子①', '帽子②'],
        bottomNodes: ['裤子A', '裤子B', '裤子C'],
        bundleColors: ['#2563EB', '#EA580C'],
        topStatusAt: (tSec, activeEdges) => {
          if (tSec < 0.85) return env.stressMode ? '上排 2 顶帽子 × 下排 3 条裤子，准备按序连线搭配' : '上排 2 顶帽 · 下排 3 条裤';
          if (activeEdges < 6) {
            return env.stressMode
              ? `按序逐束发射贝塞尔连线：已连出 ${activeEdges}/6 种不重复搭配`
              : `正在连线搭配：第 ${Math.max(1, activeEdges)}/6 种`;
          }
          return env.stressMode ? '2 束各连 3 条线全部完成：共 2 × 3 = 6 种搭配！' : '连线完成：2 × 3 = 6 种搭配！';
        },
        bottomSummaryText: env.stressMode
          ? '每顶帽子配 3 条裤子：2 × 3 = 6 种搭配方法'
          : '搭配总数：2 × 3 = 6 种',
      });
    }

    return renderVennOverlap(env, {
      leftSetTitle: '跳绳',
      rightSetTitle: '踢毽',
      intersectionTitle: '既跳又踢',
      leftTotal: 6,
      rightTotal: 5,
      overlapCount: 2,
      unitSuffix: '人',
      topStatusAt: (tSec) => {
        if (tSec < 1.3) return env.stressMode ? '合并前两圈独立：跳绳 6 人，踢毽 5 人' : '跳绳 6 人 · 踢毽 5 人';
        if (tSec < 3.6) return env.stressMode ? '两圈相向重叠出交集 2 人：两侧同步刷新为 6-2=4 与 5-2=3' : '相交重叠 2 人 → 只跳4 · 只踢3';
        return env.stressMode ? '三块互不重数：只跳 4 + 都参加 2 + 只踢 3 = 共 9 人' : '6 + 5 - 2 = 9 人（4+2+3=9）';
      },
      bottomSummaryText: env.stressMode
        ? '容斥原理去重：6 + 5 - 2 = 9 人'
        : '总人数：6 + 5 - 2 = 9 人',
    });
  },
};

// ============================================================================
// ⑫ coord_grid_plane (orderNo: 12 · 286 题)【高年级重头】
// ============================================================================

const SAMPLE_12_COORD_GRID_PLANE: PrimitiveSampleDescriptor = {
  id: 'coord_grid_plane',
  orderNo: 12,
  domain: '图形与几何',
  topicsCovered: ['位置与方向', '平移旋转', '方格绕点旋转90°', '方位角与比例尺路线'],
  badge: '⑫ 方格坐标与方向路线',
  subtitle: '绕点旋转90° · 北偏东比例尺',
  coverageCount: 286,
  subModes: [
    { key: 'grid_rotate', label: '方格绕点旋转 90°' },
    { key: 'compass_bearing', label: '北偏东 40° 比例尺' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'grid_rotate';
    if (mode === 'compass_bearing') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 1.0,
          spoken: '先在观测点 O 立起上北下南、左西右东的十字方向标，明确比例尺 1 段代表 100 米。',
          action: 'CompassMap.initOrigin(origin="O", scale="1cm:100m")',
        },
        {
          t0: 1.0,
          t1: 2.85,
          spoken: '“北偏东 40°”要以正北虚线为起点，向东顺时针张开 40° 扇形量角弧！',
          action: 'CompassMap.sweepBearingFromNorth(clockwiseDeg=40)',
        },
        {
          t0: 2.85,
          t1: 5.0,
          spoken: '距离 300 米对应 3 段：沿着 40° 射线一格一格延伸 100m、200m、300m！',
          action: 'CompassMap.extendSegments(unit=100m, count=3 -> 300m)',
        },
        {
          t0: 5.0,
          t1: 6.0,
          spoken: '精准抵达目标点 P！方向角 40° 与比例尺 3 段缺一不可！',
          action: 'CompassMap.lockTarget(point="P", bearing="N40E", dist=300m)',
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：在平面图上以观测站 O 为中心，目标灯塔 P 位于北偏东 40° 方向', color: '#D97706' },
              { text: '已知条件②：图上比例尺每 1 段代表实际 100m，求相距 300m 的目标点 P 位置', color: '#059669' },
            ]
          : [
              { text: '方向: 北偏东 40°', color: '#D97706' },
              { text: '比例尺 1段=100m', color: '#2563EB' },
              { text: '总距离 300m', color: '#059669' },
            ],
        formulas: [
          {
            unlockMs: 1800,
            prefix: '定方向:',
            tokens: [
              { text: '正北向东偏转' },
              { text: '40°', color: '#D97706', group: 'angle', pill: true },
            ],
          },
          {
            unlockMs: 3600,
            prefix: '算段数:',
            tokens: [
              { text: '300m ÷ 100m =' },
              { text: '3 段', color: '#059669', group: 'distance', pill: true },
            ],
          },
        ],
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'coord_grid_plane',
            subMode: 'compass_bearing',
            baseAxis: 'NORTH',
            sweepDirection: 'EAST',
            angleDeg: '$sol.entities.bearingDeg',
            unitMeters: '$sol.entities.scaleMeters',
            segments: '$sol.entities.segmentCount',
          },
          null,
          2,
        ),
      };
    }

    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 1.1,
        spoken: '方格纸上直角三角形 ABC 顶点为 A(3,4)、B(1,1)，直角顶点 C 与旋转中心 O(3,1) 重合。',
        action: 'CoordGrid.plotTriangle(A=[3,4], B=[1,1], O_C=[3,1])',
      },
      {
        t0: 1.1,
        t1: 4.2,
        spoken: '绕点 O 顺时针连续旋转 90°！注意看 OA 和 OB 画出两条互相垂直的圆弧轨迹！',
        action: 'CoordGrid.rotateRigidCW(pivot=[3,1], angle: 0 -> 90deg)',
      },
      {
        t0: 4.2,
        t1: 6.0,
        spoken: '旋转到位！竖边 OA(长3)转成横边 OA′(6,1)，横边 OB(长2)转成竖边 OB′(3,3)！',
        action: 'CoordGrid.lockRotatedCoords(A_prime=[6,1], B_prime=[3,3], C_prime=[3,1])',
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：方格坐标纸上原直角三角形顶点为 A(3,4)、B(1,1)、直角点 C(3,1)', color: '#2563EB' },
            { text: '已知条件②：将三角形 ABC 绕点 O(3,1) 顺时针旋转 90°，画出旋转后图形并写出新数对', color: '#059669' },
          ]
        : [
            { text: 'A(3,4) B(1,1) O(3,1)', color: '#2563EB' },
            { text: '绕 O 顺时针转 90°', color: '#7C3AED' },
            { text: '求 A′B′C′ 数对', color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 1200,
          prefix: '不动点:',
          tokens: [
            { text: '中心 O/C' },
            { text: '(3, 1)', color: '#EA580C', group: 'pivot', pill: true },
          ],
        },
        {
          unlockMs: 4300,
          prefix: '新数对:',
          tokens: [
            { text: "A'(6,1)", color: '#059669', group: 'rotated', pill: true },
            { text: "B'(3,3)", color: '#059669', group: 'rotated', pill: true },
          ],
        },
      ],
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'coord_grid_plane',
          subMode: 'grid_rotate',
          pivot: '$sol.entities.pivot',
          clockwiseDeg: 90,
          verticesBefore: '$sol.entities.vertices',
          verticesAfter: '$sol.entities.rotatedVertices',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'grid_rotate';
    if (mode === 'compass_bearing') {
      return renderCompassBearing(env, {
        bearingDegFromNorthClockwise: 40,
        segmentCount: 3,
        unitDistanceLabel: '100m',
        totalDistanceLabel: '300m',
        scaleLegendText: '1段=100m',
        originLabel: 'O',
        targetLabel: 'P',
        directionLabels: { north: '北N', south: '南S', west: '西W', east: '东E' },
        topStatusAt: (tSec) => {
          if (tSec < 1.0) return env.stressMode ? '建立观测点 O 十字方向标（上北下南左西右东）与比例尺' : '建立十字方向标与比例尺';
          if (tSec < 2.9) return env.stressMode ? '从正北虚线顺时针向东张开 40° 扇形量角弧（北偏东 40°）' : '正北向东顺时针量出 40°';
          return env.stressMode ? '沿北偏东 40° 射线按 1段=100m 连续延伸 3 段到达目标 P(300m)' : '沿射线延伸 3 段 × 100m = 300m';
        },
        bottomSummaryText: env.stressMode
          ? '锁定目标 P：北偏东 40° 方向，3 段 × 100m = 300m'
          : '目标 P：北偏东 40°，距离 300m',
      });
    }

    return renderGridRotation(env, {
      gridCols: 7,
      gridRows: 5,
      pivot: { x: 3, y: 1, label: 'O' },
      vertices: [
        { x: 3, y: 4, label: 'A', rotatedLabel: "A'" },
        { x: 1, y: 1, label: 'B', rotatedLabel: "B'" },
        { x: 3, y: 1, label: 'C', rotatedLabel: "C'" },
      ],
      rotationDegClockwise: 90,
      coordReadoutLines: ['原: A(3,4) B(1,1)', "新: A'(6,1) B'(3,3)"],
      topStatusAt: (tSec, curDeg) => {
        if (tSec < 1.1) return env.stressMode ? '原直角三角形：A(3,4)、B(1,1)，绕直角顶点 O(3,1) 准备旋转' : '原图形：A(3,4), B(1,1), O(3,1)';
        if (curDeg < 90) return env.stressMode ? `正在绕中心 O(3,1) 顺时针旋转：当前转角 ${curDeg}° / 90°` : `绕 O 顺时针旋转中：${curDeg}° / 90°`;
        return env.stressMode ? '顺时针旋转 90° 完成：两条直角边均旋转成互相垂直新位置' : "旋转 90° 完成：落定 A'(6,1) B'(3,3)";
      },
      bottomSummaryText: env.stressMode
        ? "旋转中心 O(3,1) 不动，A(3,4)→A'(6,1)，B(1,1)→B'(3,3)"
        : "新顶点：A'(6,1)，B'(3,3)，C'(3,1)",
    });
  },
};

// ============================================================================
// ⑭ solid_voxel_3d (orderNo: 14 · 244 题)【高年级重头】
// ============================================================================

const SAMPLE_14_SOLID_VOXEL_3D: PrimitiveSampleDescriptor = {
  id: 'solid_voxel_3d',
  orderNo: 14,
  domain: '图形与几何',
  topicsCovered: ['立体图形', '搭积木三视图投影', '圆柱侧面平铺展开图'],
  badge: '⑭ 三维积木与立体展开',
  subtitle: '4块积木三视图 · 圆柱侧面展开',
  coverageCount: 244,
  subModes: [
    { key: 'voxel_3views', label: '积木三视图投影' },
    { key: 'cylinder_unroll', label: '圆柱侧面展开图' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'voxel_3views';
    if (mode === 'cylinder_unroll') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 1.0,
          spoken: '这是一个底面半径 r=2cm、高 h=5cm 的立体圆柱，表面包含两个底面和一个曲面。',
          action: 'Cylinder3D.initSolid(r=2cm, h=5cm)',
        },
        {
          t0: 1.0,
          t1: 2.4,
          spoken: '先把上下两个圆形底面平滑分离，它们是大小完全相等的两个圆！',
          action: 'Cylinder3D.detachBaseCircles(count=2, radius=2cm)',
        },
        {
          t0: 2.4,
          t1: 4.4,
          spoken: '再沿着高把圆柱侧面剪开，像画卷一样向左右平铺展开成一个长方形！',
          action: 'Cylinder3D.unrollLateralSurface(shape="rectangle", width="2*pi*r")',
        },
        {
          t0: 4.4,
          t1: 6.0,
          spoken: '红线高亮对比：长方形的长正好等于底面圆的周长 C = 2πr！',
          action: 'Cylinder3D.highlightCircumferenceMatch(C="12.56cm", sideArea="62.8cm2")',
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：一个圆柱形罐头底面半径 r = 2cm，高 h = 5cm（π取 3.14）', color: '#2563EB' },
              { text: '已知条件②：沿高剪开侧面平铺成平面展开图，求侧面积与完整表面积', color: '#DC2626' },
            ]
          : [
              { text: '圆柱半径 r=2cm', color: '#2563EB' },
              { text: '高 h=5cm', color: '#059669' },
              { text: '展开求表面积', color: '#DC2626' },
            ],
        formulas: [
          {
            unlockMs: 2600,
            prefix: '侧面积:',
            tokens: [
              { text: 'C=2πr=12.56', color: '#DC2626', group: 'sideArea', pill: true },
              { text: '× 5 =' },
              { text: '62.8 cm²', color: '#059669', group: 'sideArea', pill: true },
            ],
          },
          {
            unlockMs: 4600,
            prefix: '表面积:',
            tokens: [
              { text: '62.8', color: '#059669', group: 'sideArea', pill: true },
              { text: '+' },
              { text: '2底(25.12)', color: '#2563EB', group: 'baseArea', pill: true },
              { text: '=' },
              { text: '87.92 cm²', color: '#059669', group: 'all', pill: true },
            ],
          },
        ],
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'solid_voxel_3d',
            subMode: 'cylinder_unroll',
            radiusCm: '$sol.entities.r',
            heightCm: '$sol.entities.h',
            circumferenceCm: '$sol.entities.circumference',
            lateralAreaCm2: '$sol.entities.lateralArea',
            totalSurfaceAreaCm2: '$sol.entities.surfaceArea',
          },
          null,
          2,
        ),
      };
    }

    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 1.2,
        spoken: '左后角叠 2 层，左前角与右前角各摆 1 层，一共搭起 4 块全可见小正方体。',
        action: 'Voxel3D.stackIsometric(count=4, voxels=[[0,0,0],[0,1,0],[0,0,1],[1,0,1]])',
      },
      {
        t0: 1.2,
        t1: 2.6,
        spoken: '站在右下方看蓝色【正面】：左列高 2 层、右列高 1 层，点亮左 2 右 1 共 3 格！',
        action: 'Voxel3D.projectOrthographic(view="front", litCells=[[0,0],[0,1],[1,0]])',
      },
      {
        t0: 2.6,
        t1: 4.0,
        spoken: '从正上方俯视看黄色【上面】：后排左 1 格、前排左右 2 格，呈左下 L 形 3 格！',
        action: 'Voxel3D.projectOrthographic(view="top", litCells=[[0,1],[0,0],[1,0]])',
      },
      {
        t0: 4.0,
        t1: 6.0,
        spoken: '站在左下方看绿色【左面】：后排左列高 2 层、前排右列高 1 层，三面颜色严丝合缝！',
        action: 'Voxel3D.projectOrthographic(view="left", litCells=[[0,0],[0,1],[1,0]])',
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：用 4 个小正方体搭成立体图形（左后角叠 2 层，左前角 1 层，右前角 1 层）', color: '#2563EB' },
            { text: '已知条件②：按蓝=正面(右下看)、黄=上面(往下看)、绿=左面(左下看)画出对应三视图', color: '#059669' },
          ]
        : [
            { text: '4 块正方体积木', color: '#2563EB' },
            { text: '蓝正 · 黄上 · 绿左', color: '#D97706' },
            { text: '画正/上/左三视图', color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 1400,
          prefix: '三视图:',
          tokens: [
            { text: '正面(左2右1)', color: '#2563EB', group: 'front', pill: true },
            { text: '上面(L形3格)', color: '#D97706', group: 'top', pill: true },
            { text: '左面(左2右1)', color: '#059669', group: 'left', pill: true },
          ],
        },
      ],
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'solid_voxel_3d',
          subMode: 'voxel_3views',
          voxels: '$sol.entities.voxels',
          frontSquares: '$sol.entities.frontSquares',
          topSquares: '$sol.entities.topSquares',
          leftSquares: '$sol.entities.leftSquares',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'voxel_3views';
    if (mode === 'cylinder_unroll') {
      return renderCylinderUnroll(env, {
        radiusLabel: 'r=2',
        heightLabel: 'h=5',
        circumferenceMatchLabel: '长 = 底面周长 2πr',
        topStatusAt: (tSec) => {
          if (tSec < 1.0) return env.stressMode ? '立体圆柱：底面半径 r=2cm，高 h=5cm' : '3D 圆柱（r=2cm, h=5cm）';
          if (tSec < 2.4) return env.stressMode ? '第一步：上下两个圆形底面平滑分离展平' : '① 上下两个圆底平滑分离';
          if (tSec < 4.4) return env.stressMode ? '第二步：侧面沿高剪开向两侧徐徐铺平为长方形' : '② 侧面沿高剪开平铺成长方形';
          return env.stressMode ? '红边等长对应：长方形的长 = 底面圆周长 C = 2πr = 12.56cm' : '红圈周长 = 红边长 C = 2πr';
        },
        bottomSummaryText: env.stressMode
          ? '表面积 = 侧面积 2πrh(62.8) + 2个底面积 2πr²(25.12) = 87.92cm²'
          : '长方形长 = C = 2πr · 表面积 87.92cm²',
      });
    }

    return renderVoxelThreeViews(env, {
      voxels: [
        { x: 0, y: 0, z: 0 }, // 左后底层
        { x: 0, y: 1, z: 0 }, // 左后第2层
        { x: 0, y: 0, z: 1 }, // 左前底层
        { x: 1, y: 0, z: 1 }, // 右前底层
      ],
      views: [
        {
          key: 'front',
          title: '正面',
          color: '#2563EB',
          cols: 2,
          rows: 2,
        },
        {
          key: 'top',
          title: '上面',
          color: '#D97706',
          cols: 2,
          rows: 2,
        },
        {
          key: 'left',
          title: '左面',
          color: '#059669',
          cols: 2,
          rows: 2,
        },
      ],
      topStatusAt: (tSec) => {
        if (tSec < 1.25) return env.stressMode ? '4 块积木：蓝=正面(右下看)、黄=上面(俯视)、绿=左面(左下看)' : '4 块积木（蓝正 · 黄上 · 绿左）';
        if (tSec < 2.65) return env.stressMode ? '右下方看蓝色【正面】：左列 2 层高、右列 1 层高 → 左2右1' : '① 蓝色【正面】：左 2 高、右 1 高';
        if (tSec < 4.05) return env.stressMode ? '正上方看黄色【上面】：后排左 1 格、前排左右 2 格 → 左下L形' : '② 黄色【上面】：左下 L 形 3 格';
        return env.stressMode ? '左下方看绿色【左面】：后排左 2 层高、前排右 1 层高 → 左2右1' : '③ 绿色【左面】：左 2 高、右 1 高';
      },
      bottomSummaryText: env.stressMode
        ? '三色面与三视图完全一致：正面(左2右1) · 上面(左下L) · 左面(左2右1)'
        : '正(左2右1) · 上(左下L) · 左(左2右1)',
    });
  },
};

export const SAMPLES_B: PrimitiveSampleDescriptor[] = [
  SAMPLE_4_NUMBER_LINE_SHAPE_2D,
  SAMPLE_8_MEASURE_DIAL,
  SAMPLE_9_CHART_BAR_LINE,
  SAMPLE_11_RELATION_GRAPH_VENN,
  SAMPLE_12_COORD_GRID_PLANE,
  SAMPLE_14_SOLID_VOXEL_3D,
];
