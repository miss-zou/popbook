import { describe, expect, it, vi } from 'vitest';

import { evaluateG4Lite } from '../sandboxHost/g4Lite';
import { auditSnapshotGeometry } from '../sandboxHost/g4Lite';
import { SandboxHost } from '../sandboxHost/sandboxHost';
import {
  ALL_40_PRIMITIVE_SAMPLES,
  createHeadlessCanvasContext,
  DeclarativeSceneRenderer,
  resolveSolNumber,
  runG4LiteWithAutoHeal,
  SolBindingError,
} from './index';
import { cycleColorForLabel } from './declarativeRenderer';

describe('周期标签颜色语义', () => {
  it.each([
    ['红', 0, '#FEE2E2', '#DC2626'], ['黄', 1, '#FEF3C7', '#D97706'],
    ['蓝', 2, '#DBEAFE', '#2563EB'], ['绿', 3, '#D1FAE5', '#059669'],
    ['粉色', 0, '#FEE2E2', '#DC2626'], ['orange', 0, '#FEF3C7', '#D97706'],
    ['cyan', 0, '#DBEAFE', '#2563EB'], ['purple', 0, '#EDE9FE', '#7C3AED'],
    ['灰色', 0, '#F1F5F9', '#475569'], ['无颜色词', 0, '#DBEAFE', '#2563EB'],
  ])('%s 对应填充与描边', (label, index, fill, stroke) => {
    expect(cycleColorForLabel(label, index as number)).toEqual([fill, stroke]);
  });
});

describe('M2-003 DeclarativeSceneRenderer + inspectSceneGraph + G4-Lite (< 80ms) 与 0-Token 自愈', () => {
  it.each([
    ['segment_bar', 'sum_diff', { baseValue: '$sol.entities.base', diffValue: '$sol.entities.diff',
      totalValue: '$sol.entities.total', remainEqualSum: '$sol.entities.equal',
      labelA: '甲', labelB: '乙', unitSuffix: '个', diffMarkLabel: '差',
      diffDetachedLabel: '移开', equalResolvedLabel: '一样多',
      groupKeys: { base: 'a', diff: 'b', total: 'all' } }],
    ['fraction_pie_grid', undefined, { totalParts: '$sol.entities.base', removedParts: '$sol.entities.diff',
      remainParts: '$sol.entities.remain', removedLegendText: '取走', remainLegendText: '剩余',
      groupKeys: { whole: 'whole', removed: 'gone', remain: 'left' } }],
    ['interval_boundary_ruler', 'both_ends', { mode: 'both_ends', intervalCount: '$sol.entities.base',
      unitLengthLabel: '$sol.entities.unit', closingBadgeText: '终点', segmentColors: ['#2563EB'],
      pairBadgeFormatter: '第{0}段', nodeLabelFormatter: '第{0}点',
      topStatusAt: '观察间隔', bottomSummaryAt: '数端点' }],
    ['dual_motion_track', 'meet_opposite', { mode: 'meet_opposite', totalDistance: '$sol.entities.total',
      leftRate: '$sol.entities.speedA', rightRate: '$sol.entities.speedB', stepCount: '$sol.entities.base',
      leftVectorBadge: '甲', rightVectorBadge: '乙', convergeFlagBadge: '相遇', distanceUnitSuffix: '米',
      topStatusAt: '相向移动', bottomSummaryAt: '核对路程' }],
    ['pattern_cycle_gnomon', 'periodic_group', { mode: 'periodic_group', totalCount: '$sol.entities.total',
      cycleStates: '$sol.entities.cycleStates',
      legendPrefix: '周期', groupTagFormatter: '第{0}组', remainderGroupTag: '余数',
      targetCalloutText: '目标', topStatusAt: '逐组数', bottomSummaryAt: '看余数' }],
  ] as const)('动态 %s / %s 使用真实绑定并保持 AABB 合法', (primitiveId, subMode, primitiveConfig) => {
    const renderer = new DeclarativeSceneRenderer({
      sceneTree: { primitiveId, subMode, primitiveConfig: { ...primitiveConfig }, durationMs: 6000,
        knownPills: [{ text: '已知 $sol.entities.base' }],
        formulas: [{ unlockMs: 4000, prefix: '核对', tokens: [{ text: '$sol.entities.total' }] }] },
      solBag: { entities: { base: 4, diff: 1, total: 20, equal: 19, remain: 3,
        unit: 5, speedA: 2, speedB: 3, cycleStates: '["蓝","红"]' } },
    });
    const snap = renderer.inspectSceneGraph(3200);
    expect(snap.elements.length).toBeGreaterThan(2);
    expect(snap.elements.some((el) => el.role === 'graphic' && el.boundRefs.length > 0)).toBe(true);
    expect(snap.boundRefs).toContain('$sol.entities.base');
    expect(auditSnapshotGeometry(snap, false).filter((finding) =>
      ['OUT_OF_VIEWPORT', 'TEXT_COLLISION', 'LABEL_OCCLUDED'].includes(finding.code))).toEqual([]);
  });

  it('动态配置非法或缺失的引用在构造时拒绝', () => {
    expect(() => new DeclarativeSceneRenderer({ sceneTree: {
      primitiveId: 'fraction_pie_grid', primitiveConfig: { totalParts: '$sol.entities.missing' },
    }, solBag: { entities: {} } })).toThrow(SolBindingError);
    expect(() => new DeclarativeSceneRenderer({ sceneTree: {
      primitiveId: 'fraction_pie_grid', primitiveConfig: { totalParts: '$sol.other.value' },
    }, solBag: { entities: {} } })).toThrow(SolBindingError);
  });

  it('短周期与多步倒推链精确使用实体数组和真实节点，不补画样例数量', () => {
    const cycle = new DeclarativeSceneRenderer({ sceneTree: {
      primitiveId: 'pattern_cycle_gnomon', subMode: 'periodic_group',
      primitiveConfig: { mode: 'periodic_group', totalCount: '$sol.entities.index',
        cycleStates: '$sol.entities.labels' },
    }, solBag: { entities: { index: 2, labels: '["蓝","红","绿"]' } } });
    const first = cycle.inspectSceneGraph(3000);
    expect(first.elements.filter((el) => el.id.startsWith('cycle-prefix-'))).toHaveLength(2);
    const chain = new DeclarativeSceneRenderer({ sceneTree: {
      primitiveId: 'number_bond_tree', primitiveConfig: { nodes: [
        { value: '$sol.entities.a', startMs: 0 },
        { value: '$sol.entities.b', startMs: 1200 },
        { value: '$sol.entities.c', startMs: 2400 },
      ] },
    }, solBag: { entities: { a: 12, b: 7, c: 3 } } });
    expect(chain.inspectSceneGraph(0).elements.filter((el) => el.id.startsWith('bond-node-'))).toHaveLength(1);
    const end = chain.inspectSceneGraph(3000);
    expect(end.elements.filter((el) => el.id.startsWith('bond-node-'))).toHaveLength(3);
    expect(auditSnapshotGeometry(end, false).filter((item) => item.code === 'TEXT_COLLISION')).toEqual([]);
    const bars = new DeclarativeSceneRenderer({ sceneTree: {
      primitiveId: 'segment_bar', subMode: 'sum_diff', primitiveConfig: { bars: [
        { label: '甲', value: '$sol.entities.a', startMs: 0 },
        { label: '乙', value: '$sol.entities.b', startMs: 1200 },
        { label: '丙', value: '$sol.entities.c', startMs: 2400 },
      ] },
    }, solBag: { entities: { a: 12, b: 7, c: 3 } } });
    expect(bars.inspectSceneGraph(0).elements.filter((el) => el.id.startsWith('segment-dynamic-'))).toHaveLength(1);
    expect(bars.inspectSceneGraph(3000).elements.filter((el) => el.id.startsWith('segment-dynamic-'))).toHaveLength(3);
  });

  it.each([
    ['number_line_shape_2d', 'polygon_merge', { mode: 'polygon_merge',
      sideLengthLabel: '$sol.entities.side', outerEdgeCount: '$sol.entities.edges',
      initialPromptText: '原图', seamHiddenText: '消去内部边',
      tracingProgressTemplate: '第{0}/{1}条', tracedCompleteText: '完成' }],
    ['relation_graph_venn', 'venn_overlap', { mode: 'venn_overlap',
      leftSetTitle: '甲', rightSetTitle: '乙', intersectionTitle: '都有',
      leftTotal: '$sol.entities.left', rightTotal: '$sol.entities.right',
      overlapCount: '$sol.entities.overlap', unitSuffix: '人',
      topStatusAt: '比较集合', bottomSummaryText: '去重' }],
    ['polygon_area_derive', 'parallelogram_cut', { mode: 'parallelogram_cut',
      baseValue: '$sol.entities.base', heightValue: '$sol.entities.height',
      baseLabel: '底', heightLabel: '高', rectDimLabel: '等积长方形',
      topStatusAt: '沿高割补', bottomSummaryText: '面积不变' }],
    ['volume_water_displace', 'stone_displace', { mode: 'stone_displace',
      lengthCm: '$sol.entities.length', widthCm: '$sol.entities.width',
      tankHeightCm: '$sol.entities.tank', initialWaterCm: '$sol.entities.initial',
      finalWaterCm: '$sol.entities.final', baseDimLabel: '底面', riseHeightLabel: '上升',
      volumeResultLabel: '排水体积', topStatusAt: '观察水位', bottomSummaryText: '计算体积' }],
    ['unit_stair_converter', 'length_stair', { mode: 'length_stair',
      units: ['米', '分米', '厘米'], stepRateBadge: '进率十',
      fromIndex: '$sol.entities.from', toIndex: '$sol.entities.to',
      hopSummaryLabel: '跨级', digits: '$sol.entities.digits',
      dotFromSlot: '$sol.entities.dotFrom', dotToSlot: '$sol.entities.dotTo',
      finalResultBadge: '结果', topStatusAt: '数阶梯', bottomSummaryText: '核对单位' }],
    ['parallel_gantt_flow', undefined, { tasks: [
      { id: 'a', label: '准备', shortLabel: '备', duration: '$sol.entities.taskA',
        color: '#2563EB', softBg: '#DBEAFE', laneRole: 'prep', groupKey: 'a' },
      { id: 'b', label: '主流程', shortLabel: '主', duration: '$sol.entities.taskB',
        color: '#059669', softBg: '#D1FAE5', laneRole: 'main', groupKey: 'b' },
    ], unitLabel: '分', serialTotal: '$sol.entities.serial',
      parallelTotal: '$sol.entities.parallel', topBannerInitial: '顺序',
      topBannerMoving: '并行', topBannerOptimized: '完成', botBannerText: '省时' }],
  ] as const)('额外动态 %s / %s 渲染', (primitiveId, subMode, primitiveConfig) => {
    const renderer = new DeclarativeSceneRenderer({ sceneTree: {
      primitiveId, subMode, primitiveConfig: { ...primitiveConfig }, durationMs: 6000,
      knownPills: [{ text: '已知' }], formulas: [{ unlockMs: 5000, prefix: '核对', tokens: [{ text: '关系' }] }],
    }, solBag: { entities: { side: 4, edges: 6, left: 6, right: 5, overlap: 2,
      base: 6, height: 4, length: 10, width: 8, tank: 10, initial: 5, final: 7,
      from: 0, to: 2, digits: '["1","2","3"]', dotFrom: 1, dotTo: 3,
      taskA: 3, taskB: 5, serial: 8, parallel: 5 } } });
    const snap = renderer.inspectSceneGraph(3200);
    expect(snap.elements.some((el) => el.boundRefs.length > 0)).toBe(true);
    expect(snap.elements.length).toBeGreaterThan(2);
  });
  it('首帧隐藏结论，分步算式与真实 Canvas 在任意 Seek 时一致', () => {
    const renderer = new DeclarativeSceneRenderer({
      sceneTree: {
        primitiveId: 'segment_bar',
        durationMs: 6000,
        knownPills: [{ text: '已知条件' }],
        formulas: [
          { unlockMs: 0, prefix: '第一步：', tokens: [{ text: '先观察' }] },
          { unlockMs: 0, prefix: '结论：', tokens: [{ text: '42' }] },
        ],
      },
    });
    const canvas = createHeadlessCanvasContext(390, 760);
    const fakeCanvas = {
      width: 390,
      height: 760,
      style: { width: '', height: '', display: '', touchAction: '' },
      getContext: () => canvas.ctx,
    };
    const host = new SandboxHost({ hooks: { pauseAudio: vi.fn() } });
    host.mountTrustedModule(renderer, fakeCanvas);
    for (const [time, expectedRows] of [[0, 0], [3000, 1], [5800, 2], [0, 0]] as const) {
      canvas.ops.length = 0;
      host.renderAt(time, { status: 'playing', state: {} });
      const snap = renderer.inspectSceneGraph(time);
      const rows = snap.elements.filter((element) => element.role === 'formula');
      expect(rows.filter((element) => element.id.endsWith('prefix'))).toHaveLength(expectedRows);
      expect(canvas.ops.some((op) => op.op === 'fillText' && op.args[0] === '42')).toBe(time >= 5800);
      expect(snap.elements.some((element) => element.text === '42')).toBe(time >= 5800);
    }
    host.dispose();
  });

  it('首帧审计读取真实时间轴状态，显式算式轨道按同一状态绘制', () => {
    const renderer = new DeclarativeSceneRenderer({
      sceneTree: {
        primitiveId: 'segment_bar',
        durationMs: 6000,
        formulas: [{ unlockMs: 0, prefix: '已推得：', tokens: [{ text: '42' }] }],
      },
      frameStateAt: (timeMs) => ({
        status: 'paused',
        state: { visibleFormulaCount: timeMs >= 2500 ? 1 : 0 },
      }),
    });
    expect(renderer.inspectSceneGraph(0).elements.some((element) => element.text === '42')).toBe(false);
    expect(renderer.inspectSceneGraph(3000).elements.some((element) => element.text === '42')).toBe(true);
    expect(renderer.inspectSceneGraph(0).elements.some((element) => element.text === '42')).toBe(false);
  });
  it('1. 对接全量 40 大标准图元与 SandboxHost 可信模块生命周期，输出精确 AABB 与确定性 Seek 快照', () => {
    for (const desc of ALL_40_PRIMITIVE_SAMPLES) {
      const subMode = desc.subModes?.[0]?.key;
      const renderer = new DeclarativeSceneRenderer({
        sceneTree: {
          primitiveId: desc.id,
          subMode,
          durationMs: 6000,
        },
        canvasWidth: 390,
      });

      const host = new SandboxHost({
        hooks: { pauseAudio: vi.fn() },
      });
      host.mountTrustedModule(renderer, null);
      expect(host.getState()).toBe('READY');

      host.renderAt(3200, { status: 'playing', state: {} });
      expect(host.getState()).toBe('RENDERING');

      const snapA = renderer.inspectSceneGraph(3200);
      expect(snapA.canvas.width).toBe(390);
      expect(snapA.elements.length).toBeGreaterThan(2);

      for (const el of snapA.elements) {
        expect(Number.isFinite(el.x)).toBe(true);
        expect(Number.isFinite(el.y)).toBe(true);
        expect(el.w).toBeGreaterThanOrEqual(0);
        expect(el.h).toBeGreaterThanOrEqual(0);
        if (el.fontPx !== null) {
          expect(el.fontPx).toBeGreaterThanOrEqual(12);
        }
      }

      // 乱序 Seek 后再回同一时刻，场景树快照 100% 一致
      host.renderAt(5800, { status: 'playing', state: {} });
      host.renderAt(150, { status: 'playing', state: {} });
      const snapB = renderer.inspectSceneGraph(3200);
      expect(snapB).toEqual(snapA);

      host.dispose();
      expect(host.getState()).toBe('DISPOSED');
    }
  });

  it('2. $sol.entities.* 构造期单源数量展开与绑定溯源（根治 u10 10 人画 12 圆缺陷，非法引用立即拒绝）', () => {
    const buildQueueScene = (entities: Record<string, number>) =>
      new DeclarativeSceneRenderer({
        sceneTree: {
          primitiveId: 'object_cluster',
          subMode: 'queue_group',
          durationMs: 6000,
          knownPills: [
            { text: '前方 $sol.entities.partA 人', color: '#2563EB' },
            { text: '主角 $sol.entities.pivot 人', color: '#EA580C' },
            { text: '后方 $sol.entities.partB 人', color: '#059669' },
          ],
          formulas: [
            {
              unlockMs: 2000,
              prefix: '总人数：',
              tokens: [
                { text: '$sol.entities.partA', pill: true, color: '#2563EB', group: 'partA' },
                { text: '+' },
                { text: '$sol.entities.pivot', pill: true, color: '#EA580C', group: 'pivot' },
                { text: '+' },
                { text: '$sol.entities.partB', pill: true, color: '#059669', group: 'partB' },
                { text: '=' },
                { text: '$sol.entities.totalCount', pill: true, color: '#7C3AED', group: 'total' },
              ],
            },
          ],
          clusterConfig: {
            mode: 'queue_group',
            segments: [
              {
                key: 'partA',
                count: '$sol.entities.partA',
                color: '#2563EB',
                startMs: 100,
                endMs: 1200,
                labelText: '前 $sol.entities.partA 人',
                labelPlacement: 'topLeft',
              },
              {
                key: 'pivot',
                count: '$sol.entities.pivot',
                color: '#EA580C',
                startMs: 1300,
                endMs: 2000,
                isFocusPivot: true,
                pivotBadge: '主',
                labelText: '主角 $sol.entities.pivot 人',
                labelPlacement: 'bottomCenter',
              },
              {
                key: 'partB',
                count: '$sol.entities.partB',
                color: '#059669',
                startMs: 2100,
                endMs: 3500,
                labelText: '后 $sol.entities.partB 人',
                labelPlacement: 'topRight',
              },
            ],
            convergeStartMs: 3800,
            convergeEndMs: 4800,
            totalGroupKey: 'total',
          },
        },
        solBag: { entities },
        dataBindings: {
          partA: '$sol.entities.partA',
          pivot: '$sol.entities.pivot',
          partB: '$sol.entities.partB',
          totalCount: '$sol.entities.totalCount',
        },
      });

    // 4 + 1 + 5 = 10：画面真实圆点个数精确为 10，绝不会画出 12 个
    const renderer10 = buildQueueScene({ partA: 4, pivot: 1, partB: 5, totalCount: 10 });
    const snap10 = renderer10.inspectSceneGraph(5000);
    const circleNodes10 = snap10.elements.filter((e) => e.id.startsWith('cluster-node-'));
    expect(circleNodes10).toHaveLength(10);
    expect(snap10.boundRefs).toEqual(
      expect.arrayContaining([
        '$sol.entities.partA',
        '$sol.entities.pivot',
        '$sol.entities.partB',
        '$sol.entities.totalCount',
      ])
    );

    const pill0 = snap10.elements.find((e) => e.id === 'zoneA-pill-0')!;
    expect(pill0.text).toBe('前方 4 人');
    expect(pill0.boundRefs).toEqual(['$sol.entities.partA']);
    expect(circleNodes10[0].boundRefs).toEqual(['$sol.entities.partA']);
    expect(circleNodes10[4].boundRefs).toEqual(['$sol.entities.pivot']);
    expect(circleNodes10[9].boundRefs).toEqual(['$sol.entities.partB']);

    // 当单源实体更新为 2 + 1 + 3 = 6 时，渲染圆点自动同步变为 6 个
    const renderer6 = buildQueueScene({ partA: 2, pivot: 1, partB: 3, totalCount: 6 });
    const snap6 = renderer6.inspectSceneGraph(5000);
    expect(snap6.elements.filter((e) => e.id.startsWith('cluster-node-'))).toHaveLength(6);

    // 缺失实体字段或语法非法时构造期直接抛出 SolBindingError（fail-closed）
    expect(() =>
      new DeclarativeSceneRenderer({
        sceneTree: {
          primitiveId: 'segment_bar',
          knownPills: [{ text: '未知量 $sol.entities.nonExistentField' }],
        },
        solBag: { entities: { a: 1 } },
      })
    ).toThrow(SolBindingError);
  });

  it('3. evaluateG4Lite < 80ms 完成空画布 / 末帧丢图 (u06) / 占位符 (u04) REJECT 拦截', () => {
    // 正常标准场景 < 80ms PASS
    const cleanRenderer = new DeclarativeSceneRenderer({
      sceneTree: { primitiveId: 'segment_bar', subMode: 'sum_diff', durationMs: 6000 },
    });
    const cleanReport = evaluateG4Lite((t) => cleanRenderer.inspectSceneGraph(t), {
      durationMs: 6000,
      cueAndGateTimesMs: [800, 2400, 4500],
    });
    expect(cleanReport.status).toBe('PASS');
    expect(cleanReport.withinBudget).toBe(true);
    expect(cleanReport.elapsedMs).toBeLessThan(80);

    // 空画布 -> REJECT (EMPTY_CANVAS)
    const emptyRenderer = new DeclarativeSceneRenderer({
      sceneTree: { primitiveId: 'segment_bar', emptyOverride: true, durationMs: 6000 },
    });
    const emptyReport = evaluateG4Lite((t) => emptyRenderer.inspectSceneGraph(t), {
      durationMs: 6000,
    });
    expect(emptyReport.status).toBe('REJECT');
    expect(emptyReport.findings.some((f) => f.code === 'EMPTY_CANVAS')).toBe(true);

    // 末帧丢主图形与算式 (u06) -> REJECT (LAST_FRAME_BLANK)
    const blankLastRenderer = new DeclarativeSceneRenderer({
      sceneTree: {
        primitiveId: 'segment_bar',
        dropLastFrameGraphics: true,
        durationMs: 6000,
      },
    });
    const blankLastReport = evaluateG4Lite((t) => blankLastRenderer.inspectSceneGraph(t), {
      durationMs: 6000,
    });
    expect(blankLastReport.status).toBe('REJECT');
    expect(blankLastReport.findings.some((f) => f.code === 'LAST_FRAME_BLANK')).toBe(true);

    // 占位符残留 (u04: 审题标题 / TODO / undefined) -> REJECT (PLACEHOLDER_TEXT)
    const placeholderRenderer = new DeclarativeSceneRenderer({
      sceneTree: {
        primitiveId: 'formula_stack',
        knownPills: [{ text: '审题标题：TODO 待补充条件' }],
      },
    });
    const placeholderReport = evaluateG4Lite((t) => placeholderRenderer.inspectSceneGraph(t), {
      durationMs: 6000,
    });
    expect(placeholderReport.status).toBe('REJECT');
    expect(placeholderReport.findings.some((f) => f.code === 'PLACEHOLDER_TEXT')).toBe(true);
  });

  it('4. evaluateG4Lite 精准捕获碰撞 (u05) / 遮挡 (u07,u08) / 越界 / <12px 字号，且 0-Token 自愈真实同步移动 Canvas 绘制像素（[P2-4] 回归）', () => {
    const renderer = new DeclarativeSceneRenderer({
      sceneTree: {
        primitiveId: 'formula_stack',
        durationMs: 6000,
        annotations: [
          // 1) < 12px 过小字号 + 横向超出 390px 右边界
          {
            id: 'ann-tiny-oob',
            role: 'label',
            text: '关键步骤推导说明',
            x: 340,
            y: 120,
            w: 110,
            h: 22,
            fontPx: 9,
          },
          // 2) 与上方标签发生同位置重叠碰撞 (TEXT_COLLISION)
          {
            id: 'ann-overlap-text',
            role: 'label',
            text: '等量代换核验无误',
            x: 270,
            y: 122,
            w: 112,
            h: 22,
            fontPx: 12,
          },
          // 3) 压在 Zone A 胶囊区上的不透明装饰图形，制造 LABEL_OCCLUDED
          {
            id: 'ann-occluding-box',
            role: 'graphic',
            x: 20,
            y: 14,
            w: 90,
            h: 24,
            zIndex: 50,
          },
          // 4) 压在底部 Zone C 算式区顶部的标签，迫使自愈器真实增大 extraZoneBHeight 下推算式像素
          {
            id: 'ann-crowd-formula',
            role: 'label',
            text: '底部推导提示标注',
            x: 40,
            y: 382,
            w: 130,
            h: 24,
            fontPx: 12,
          },
        ],
      },
      canvasWidth: 390,
    });

    // 自愈前采集真实 Canvas 2D 绘制指令与快照坐标
    const beforeCanvas = createHeadlessCanvasContext(390, 760);
    const fakeBeforeDomCanvas = {
      width: 390,
      height: 760,
      style: { width: '', height: '', display: '', touchAction: '' },
      getContext: () => beforeCanvas.ctx,
    };
    const host = new SandboxHost({ hooks: { pauseAudio: vi.fn() } });
    host.mountTrustedModule(renderer, fakeBeforeDomCanvas);
    beforeCanvas.ops.length = 0;
    host.renderAt(5000, { status: 'playing', state: {} });

    const beforeSnap = renderer.inspectSceneGraph(5000);
    const beforeFormulaBox = beforeSnap.elements.find((e) => e.id === 'zoneC-r0-prefix')!;
    const beforeFormulaDraw = beforeCanvas.ops.find(
      (op) => op.op === 'fillText' && op.args[0] === beforeFormulaBox.text
    )!;
    const beforeOverlapDraw = beforeCanvas.ops.find(
      (op) => op.op === 'fillText' && String(op.args[0]).includes('等量代换核验无误')
    )!;

    const healOutcome = runG4LiteWithAutoHeal(renderer, {
      durationMs: 6000,
      cueAndGateTimesMs: [1500, 3500, 5000],
    });

    // 初检必须命中全部四类版式缺陷并路由至 REPAIR
    expect(healOutcome.initialReport.status).toBe('REPAIR');
    const initialCodes = new Set(healOutcome.initialReport.findings.map((f) => f.code));
    expect(initialCodes.has('FONT_TOO_SMALL')).toBe(true);
    expect(initialCodes.has('OUT_OF_VIEWPORT')).toBe(true);
    expect(initialCodes.has('TEXT_COLLISION')).toBe(true);
    expect(initialCodes.has('LABEL_OCCLUDED')).toBe(true);

    // 0-Token 确定性布局重排后复检必须 PASS，且端到端总耗时严格 < 80ms！
    expect(healOutcome.healed).toBe(true);
    expect(healOutcome.finalReport.status).toBe('PASS');
    expect(healOutcome.finalReport.findings).toEqual([]);
    expect(healOutcome.totalElapsedMs).toBeLessThan(80);

    // 自愈后再次在真实 Canvas 上渲染，断言真实像素坐标与快照坐标 100% 同步移动！
    beforeCanvas.ops.length = 0;
    host.renderAt(5000, { status: 'playing', state: {} });
    const afterSnap = renderer.inspectSceneGraph(5000);

    const fixedTiny = afterSnap.elements.find((e) => e.id === 'ann-tiny-oob')!;
    expect(fixedTiny.fontPx).toBeGreaterThanOrEqual(12);
    expect(fixedTiny.x + fixedTiny.w).toBeLessThanOrEqual(afterSnap.canvas.width);

    const fixedOverlap = afterSnap.elements.find((e) => e.id === 'ann-overlap-text')!;
    const afterOverlapDraw = beforeCanvas.ops.find(
      (op) => op.op === 'fillText' && String(op.args[0]).includes('等量代换核验无误')
    )!;
    // 标注框内 fillText 顶部 y = box.y + 4，必须与快照 box.y 精确对应且真实下移
    expect(Number(afterOverlapDraw.args[2])).toBe(fixedOverlap.y + 4);
    expect(Number(afterOverlapDraw.args[2])).toBeGreaterThan(Number(beforeOverlapDraw.args[2]));

    const afterFormulaBox = afterSnap.elements.find((e) => e.id === 'zoneC-r0-prefix')!;
    const afterFormulaDraw = beforeCanvas.ops.find(
      (op) => op.op === 'fillText' && op.args[0] === afterFormulaBox.text
    )!;
    const snapDeltaY = afterFormulaBox.y - beforeFormulaBox.y;
    const realDrawDeltaY = Number(afterFormulaDraw.args[2]) - Number(beforeFormulaDraw.args[2]);
    expect(snapDeltaY).toBeGreaterThan(0);
    expect(Math.abs(realDrawDeltaY - snapDeltaY)).toBeLessThanOrEqual(0.5);

    host.dispose();
  });

  it('v3.1.8: object_cluster 28 元素自动多行零碰撞，且 4 段标签不叠压，通过 G4-Lite', () => {
    const renderer = new DeclarativeSceneRenderer({
      sceneTree: {
        primitiveId: 'object_cluster',
        subMode: 'queue_group',
        durationMs: 6000,
        knownPills: [{ text: '左图 7 双鞋 × 2 只' }, { text: '右图 2 行诗 × 7 字' }],
        primitiveConfig: {
          mode: 'queue_group',
          convergeStartMs: 4800,
          convergeEndMs: 5600,
          totalGroupKey: 'all',
          segments: [
            { key: 'a', count: '$sol.entities.a', color: '#2563EB', startMs: 0, endMs: 1200, labelText: '鞋子 14 只', labelPlacement: 'topLeft' },
            { key: 'b', count: '$sol.entities.b', color: '#16A34A', startMs: 1500, endMs: 2800, labelText: '古诗 14 字', labelPlacement: 'topRight' },
          ],
        },
        formulas: [
          { unlockMs: 2000, prefix: '鞋：', tokens: [{ text: '7 × 2 = 14', color: '#2563EB' }] },
          { unlockMs: 3600, prefix: '诗：', tokens: [{ text: '2 × 7 = 14', color: '#16A34A' }] },
        ],
      },
      solBag: { entities: { a: 14, b: 14 } },
      canvasWidth: 356,
      minCanvasH: 480,
    });
    const res = runG4LiteWithAutoHeal(renderer, {
      durationMs: 6000,
      cueAndGateTimesMs: [0, 1200, 1500, 2800, 4800, 6000],
    });
    expect(res.finalReport.status).toBe('PASS');
    const finalSnap = renderer.inspectSceneGraph(5900);
    const nodes = finalSnap.elements.filter((e) => e.id.startsWith('cluster-node-'));
    expect(nodes.length).toBe(28);
    // 确认已自动分成至少 2 行而非单行硬挤
    const distinctRows = new Set(nodes.map((n) => n.y));
    expect(distinctRows.size).toBeGreaterThanOrEqual(2);
    renderer.dispose();
  });

  it('v3.1.8: fraction_pie_grid 省略 groupKeys/legendText 时不崩溃且多时间点存在真实动态演进', () => {
    const renderer = new DeclarativeSceneRenderer({
      sceneTree: {
        primitiveId: 'fraction_pie_grid',
        durationMs: 6000,
        knownPills: [{ text: '平均切成 10 块' }],
        primitiveConfig: {
          totalParts: '$sol.entities.total',
          removedParts: '$sol.entities.eaten',
          remainParts: '$sol.entities.remain',
        },
        formulas: [
          { unlockMs: 2400, prefix: '剩余：', tokens: [{ text: '10 - 7 = 3', color: '#059669' }] },
          { unlockMs: 4200, prefix: '占比：', tokens: [{ text: '3 ÷ 10 = 3/10', color: '#059669' }] },
        ],
      },
      solBag: { entities: { total: 10, eaten: 7, remain: 3 } },
      canvasWidth: 356,
      minCanvasH: 480,
    });
    const res = runG4LiteWithAutoHeal(renderer, {
      durationMs: 6000,
      cueAndGateTimesMs: [0, 800, 2500, 4500, 6000],
    });
    expect(res.finalReport.status).toBe('PASS');
    const snapEarly = renderer.inspectSceneGraph(100);
    const snapMid = renderer.inspectSceneGraph(2600);
    const snapLate = renderer.inspectSceneGraph(5000);
    expect(snapEarly.elements.some((e) => e.id === 'fraction-pie-disk')).toBe(true);
    expect(snapEarly.elements.some((e) => e.id === 'fraction-legend-removed')).toBe(false);
    expect(snapMid.elements.some((e) => e.id === 'fraction-legend-removed')).toBe(true);
    expect(snapLate.elements.some((e) => e.id === 'fraction-legend-remain')).toBe(true);
    renderer.dispose();
  });

  it('v3.1.11: resolveSolNumber 兼容分数实体字符串（1/10、111/100）且动态图元渲染不抛 SolBindingError', () => {
    const bag = {
      entities: {
        yuan: 1,
        jiao: '1/10',
        fen: '1/100',
        total: '111/100',
        spaced: '-3 / 4',
        zeroDen: '1/0',
      },
    };
    expect(resolveSolNumber(bag, '$sol.entities.jiao')).toBeCloseTo(0.1, 10);
    expect(resolveSolNumber(bag, '$sol.entities.fen')).toBeCloseTo(0.01, 10);
    expect(resolveSolNumber(bag, '$sol.entities.total')).toBeCloseTo(1.11, 10);
    expect(resolveSolNumber(bag, '$sol.entities.spaced')).toBeCloseTo(-0.75, 10);
    expect(() => resolveSolNumber(bag, '$sol.entities.zeroDen')).toThrow(SolBindingError);

    const renderer = new DeclarativeSceneRenderer({
      sceneTree: {
        primitiveId: 'segment_bar',
        subMode: 'sum_diff',
        durationMs: 6000,
        knownPills: [{ text: '1.11 元拆解' }],
        primitiveConfig: {
          bars: [
            { label: '1元', value: '$sol.entities.yuan', startMs: 0 },
            { label: '1角', value: '$sol.entities.jiao', startMs: 1200 },
            { label: '合计', value: '$sol.entities.total', startMs: 2400 },
          ],
        },
        formulas: [
          { unlockMs: 2000, prefix: '合：', tokens: [{ text: '1 + 0.1 + 0.01 = 1.11 元' }] },
        ],
      },
      solBag: bag,
    });
    const snap = renderer.inspectSceneGraph(3000);
    expect(snap.elements.filter((el) => el.id.startsWith('segment-dynamic-'))).toHaveLength(3);
    renderer.dispose();
  });

  it('v3.1.12: hundred_grid_percent 缺省字段与 highlightRows 安全兜底无 NaN/undefined 且通过 G4-Lite', () => {
    const renderer = new DeclarativeSceneRenderer({
      sceneTree: {
        primitiveId: 'hundred_grid_percent',
        durationMs: 6000,
        knownPills: [{ text: '百格图涂色' }],
        primitiveConfig: {
          highlightRows: [
            { row: 0, cellsFilled: '$sol.entities.row0' },
            { row: 1, cellsFilled: '$sol.entities.row1' },
            { row: 2, cellsFilled: '$sol.entities.row2' },
          ],
          topStatusAt: '数一数涂色格数',
        },
        formulas: [
          { unlockMs: 2200, prefix: '共：', tokens: [{ text: '35 格 = 35% = 0.35' }] },
        ],
      },
      solBag: { entities: { row0: 10, row1: 10, row2: 15 } },
      canvasWidth: 356,
      minCanvasH: 480,
    });

    const canvas = createHeadlessCanvasContext(356, 480);
    const fakeCanvas = {
      width: 356,
      height: 480,
      style: { width: '', height: '', display: '', touchAction: '' },
      getContext: () => canvas.ctx,
    };
    const host = new SandboxHost({ hooks: { pauseAudio: vi.fn() } });
    host.mountTrustedModule(renderer, fakeCanvas);
    for (const t of [0, 1500, 3200, 5600]) {
      canvas.ops.length = 0;
      host.renderAt(t, { status: 'playing', state: {} });
      const texts = canvas.ops
        .filter((op) => op.op === 'fillText')
        .map((op) => String(op.args[0] ?? ''));
      for (const txt of texts) {
        expect(txt).not.toMatch(/NaN|undefined/);
      }
      if (t >= 5600) {
        expect(texts.some((txt) => txt.includes('35%'))).toBe(true);
        expect(texts.some((txt) => txt.includes('0.35'))).toBe(true);
        expect(texts.some((txt) => txt.includes('35/100'))).toBe(true);
      }
    }
    host.dispose();

    const g4 = runG4LiteWithAutoHeal(renderer, {
      durationMs: 6000,
      cueAndGateTimesMs: [0, 1500, 3200, 5600],
    });
    expect(g4.finalReport.status).toBe('PASS');
    renderer.dispose();
  });

  it('v3.1.17: object_cluster (currency_coins) 缺省展示标签与 shape 时安全兜底且产出有效 Canvas 包围盒', () => {
    const renderer = new DeclarativeSceneRenderer({
      sceneTree: {
        primitiveId: 'object_cluster',
        subMode: 'currency_coins',
        durationMs: 6000,
        knownPills: [{ text: '1元 = 10角' }],
        primitiveConfig: {
          mode: 'currency_coins',
          rows: [
            { count: '$sol.entities.yuan_part' },
            { count: '$sol.entities.jiao_part', label: '1角' },
            { count: '$sol.entities.fen_part', shape: 'invalid_shape' },
          ],
        },
        formulas: [
          { unlockMs: 2200, prefix: '共：', tokens: [{ text: '1.11元 = 111分' }] },
        ],
      },
      solBag: { entities: { yuan_part: 1, jiao_part: 1, fen_part: 1 } },
      canvasWidth: 356,
      minCanvasH: 480,
    });

    const canvas = createHeadlessCanvasContext(356, 480);
    const fakeCanvas = {
      width: 356,
      height: 480,
      style: { width: '', height: '', display: '', touchAction: '' },
      getContext: () => canvas.ctx,
    };
    const host = new SandboxHost({ hooks: { pauseAudio: vi.fn() } });
    host.mountTrustedModule(renderer, fakeCanvas);
    for (const t of [0, 2000, 5600]) {
      canvas.ops.length = 0;
      expect(() => host.renderAt(t, { status: 'playing', state: {} })).not.toThrow();
      const texts = canvas.ops
        .filter((op) => op.op === 'fillText')
        .map((op) => String(op.args[0] ?? ''));
      for (const txt of texts) {
        expect(txt).not.toMatch(/NaN|undefined/);
      }
      const snap = renderer.inspectSceneGraph(t);
      if (t > 0) {
        expect(snap.elements.length).toBeGreaterThan(2);
      } else {
        expect(snap.elements.length).toBeGreaterThan(0);
      }
      for (const el of snap.elements) {
        expect(Number.isFinite(el.x)).toBe(true);
        expect(Number.isFinite(el.y)).toBe(true);
        expect(el.w).toBeGreaterThanOrEqual(0);
        expect(el.h).toBeGreaterThanOrEqual(0);
      }
    }
    host.dispose();
    renderer.dispose();
  });
});
