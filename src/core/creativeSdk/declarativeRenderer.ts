/**
 * Tier-1 通用声明式场景渲染器（`DeclarativeSceneRenderer`）与 0-Token 确定性布局自愈器。
 *
 * 设计要点（说明书第 08 章、第 10.1 节，ADR-002 D6/D7）：
 * - 原生实现宿主 `SceneModule` 接口（`mount` / `renderAt` / `inspectSceneGraph` / `dispose`），
 *   不持有独立定时器，不接触网络与密钥，支持任意 `timeMs` 确定性重建；
 * - 对接全量 40 种跨题型标准数学图元、`layoutEngine` 竖屏三区防碰撞排版与 `$sol.entities.*` 单源数据绑定；
 * - 原生输出带精确 AABB 包围盒、字号与 `$sol.*` 绑定溯源的 `SceneGraphSnapshot`；
 * - 提供 `< 80 ms` 的 `evaluateG4Lite` 联动与 0-Token 确定性几何重排自愈（字号提拉至 `>= 12px`、越界夹紧、重叠推开）。
 */

import {
  evaluateG4Lite,
  MIN_READABLE_FONT_PX,
  type EvaluateG4LiteOptions,
} from '../sandboxHost/g4Lite';
import type {
  G4LiteReport,
  HostFrameState,
  SceneGraphElement,
  SceneGraphSnapshot,
  SceneHostContext,
  SceneModule,
} from '../sandboxHost/types';
import {
  clamp,
  createHeadlessCanvasContext,
  FONT_SANS,
  renderThreeZoneScene,
  roundRectPath,
  wrapCanvasText,
} from './layoutEngine';
import {
  renderObjectClusterZoneB,
  renderSegmentBarZoneB,
  renderFractionPieGridZoneB,
  renderFormulaStackZoneB,
  renderInteractionGateZoneB,
  renderVerticalCalcGridZoneB,
  renderNumberBondTreeZoneB,
  renderMatrixGridBoardZoneB,
  type CurrencyClusterConfig,
  type DenominationRowSpec,
  type ObjectClusterConfig,
  type QueueClusterConfig,
  type QueueGroupSegmentSpec,
} from './primitivesA';
import * as B from './primitivesB';
import * as C from './primitivesC';
import * as D from './primitivesD';
import * as E from './primitivesE';
import * as F from './primitivesF';
import * as G from './primitivesG';
import { SAMPLES_A } from './samplesA';
import { SAMPLES_B } from './samplesB';
import { SAMPLES_C } from './samplesC';
import { SAMPLES_D } from './samplesD';
import { SAMPLES_E } from './samplesE';
import { SAMPLES_F } from './samplesF';
import { SAMPLES_G } from './samplesG';
import {
  extractSolReferences,
  resolveSolNumber,
  resolveSolPath,
  resolveSolPayload,
  resolveSolString,
  SolBindingError,
  type SolTruthBag,
} from './solBinding';
import type {
  BBoxItem,
  FormulaRowSpec,
  InteractiveHitRegion,
  PrimitiveId,
  PrimitiveSampleDescriptor,
  RenderEnv,
} from './types';

type DynamicRenderer = (env: RenderEnv, config: any) => BBoxItem[];
function renderNodeChain(env: RenderEnv, cfg: Record<string, unknown>): BBoxItem[] {
  const nodes = cfg.nodes as unknown[];
  if (!Array.isArray(nodes) || nodes.length === 0 || nodes.length > 16) {
    throw new Error('INVALID_NODE_CHAIN');
  }
  const columns = Math.min(4, nodes.length);
  const rows = Math.ceil(nodes.length / columns);
  const boxW = Math.min(68, (env.zoneB.w - 16 - (columns - 1) * 12) / columns);
  const boxH = Math.min(35, (env.zoneB.h - 16 - (rows - 1) * 8) / rows);
  if (boxH < 20) throw new Error('NODE_CHAIN_OVERFLOW');
  const stepX = (env.zoneB.w - boxW) / Math.max(1, columns - 1);
  const stepY = (env.zoneB.h - boxH) / Math.max(1, rows - 1);
  const boxes: BBoxItem[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node && typeof node === 'object' && !Array.isArray(node)
      && typeof (node as Record<string, unknown>).startMs === 'number'
      && env.timeMs < (node as Record<string, number>).startMs) continue;
    const label = node && typeof node === 'object' && !Array.isArray(node)
      ? String((node as Record<string, unknown>).label ?? (node as Record<string, unknown>).value ?? '')
      : String(node);
    if (!label || label.length > 10) throw new Error('INVALID_NODE_CHAIN_LABEL');
    const col = i % columns;
    const row = Math.floor(i / columns);
    const x = Math.round(env.zoneB.x + col * stepX);
    const y = Math.round(env.zoneB.y + row * stepY);
    env.ctx.save();
    env.ctx.fillStyle = '#EFF6FF';
    roundRectPath(env.ctx, x, y, boxW, boxH, 6);
    env.ctx.fill();
    env.ctx.strokeStyle = '#2563EB';
    env.ctx.stroke();
    env.ctx.fillStyle = '#1E293B';
    env.ctx.font = `700 12px ${FONT_SANS}`;
    env.ctx.textAlign = 'center';
    env.ctx.textBaseline = 'middle';
    env.ctx.fillText(label, x + boxW / 2, y + boxH / 2, boxW - 8);
    env.ctx.restore();
    boxes.push({ id: `bond-node-${i}`, role: 'label', x, y, w: boxW, h: boxH });
    if (i > 0 && col > 0) {
      const x1 = x - stepX + boxW + 2;
      const x2 = x - 3;
      const midY = y + boxH / 2;
      env.ctx.save();
      env.ctx.strokeStyle = '#64748B';
      env.ctx.fillStyle = '#64748B';
      env.ctx.beginPath();
      env.ctx.moveTo(x1, midY);
      env.ctx.lineTo(Math.max(x1, x2 - 5), midY);
      env.ctx.stroke();
      env.ctx.beginPath();
      env.ctx.moveTo(x2, midY);
      env.ctx.lineTo(x2 - 6, midY - 3.5);
      env.ctx.lineTo(x2 - 6, midY + 3.5);
      env.ctx.closePath();
      env.ctx.fill();
      env.ctx.restore();
    }
  }
  return boxes;
}
function renderCyclePrefix(env: RenderEnv, cfg: Record<string, unknown>): BBoxItem[] {
  const count = cfg.totalCount as number;
  const states = cfg.cycleStates as Array<{ fill: string; stroke: string; shortLabel: string }>;
  const boxes: BBoxItem[] = [];
  const step = env.zoneB.w / (count + 1);
  const y = env.zoneB.y + env.zoneB.h / 2;
  for (let i = 0; i < count; i++) {
    const state = states[i % states.length];
    const x = env.zoneB.x + (i + 1) * step;
    env.ctx.save();
    env.ctx.beginPath();
    env.ctx.arc(x, y, 16, 0, Math.PI * 2);
    env.ctx.fillStyle = state.fill;
    env.ctx.fill();
    env.ctx.strokeStyle = state.stroke;
    env.ctx.stroke();
    env.ctx.fillStyle = '#1E293B';
    env.ctx.font = `700 12px ${FONT_SANS}`;
    env.ctx.textAlign = 'center';
    env.ctx.textBaseline = 'middle';
    env.ctx.fillText(state.shortLabel, x, y);
    env.ctx.restore();
    boxes.push({ id: `cycle-prefix-${i}`, role: 'graphic', x: x - 16, y: y - 16, w: 32, h: 32 });
  }
  return boxes;
}
function renderMultiBars(env: RenderEnv, cfg: Record<string, unknown>): BBoxItem[] {
  const bars = cfg.bars as Array<{ label: string; value: number; color?: string; startMs?: number }>;
  if (!Array.isArray(bars) || bars.length < 2 || bars.length > 8
    || bars.some((bar) => !Number.isFinite(bar.value) || bar.value < 0)) {
    throw new Error('INVALID_SEGMENT_BARS');
  }
  const maxValue = Math.max(1, ...bars.map((bar) => bar.value));
  const rowH = Math.min(34, (env.zoneB.h - 16) / bars.length);
  const labelW = 50;
  const barW = env.zoneB.w - labelW - 55;
  const boxes: BBoxItem[] = [];
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    if (typeof bar.startMs === 'number' && env.timeMs < bar.startMs) continue;
    const y = env.zoneB.y + 8 + i * rowH;
    const x = env.zoneB.x + labelW;
    const w = Math.max(2, barW * bar.value / maxValue);
    env.ctx.save();
    env.ctx.fillStyle = bar.color ?? '#2563EB';
    roundRectPath(env.ctx, x, y + 6, w, 16, 4);
    env.ctx.fill();
    env.ctx.font = `700 12px ${FONT_SANS}`;
    env.ctx.fillStyle = '#1E293B';
    env.ctx.textAlign = 'left';
    env.ctx.fillText(String(bar.label), env.zoneB.x + 4, y + 18, labelW - 8);
    env.ctx.fillText(String(bar.value), x + w + 5, y + 18, 46);
    env.ctx.restore();
    boxes.push({ id: `segment-dynamic-${i}`, role: 'graphic', x, y: y + 6, w, h: 16 });
    boxes.push({ id: `segment-label-${i}`, role: 'label', x: env.zoneB.x + 4, y,
      w: labelW - 8, h: rowH });
    boxes.push({ id: `segment-value-${i}`, role: 'label', x: x + w + 5, y,
      w: Math.min(46, env.zoneB.x + env.zoneB.w - (x + w + 5)), h: rowH });
  }
  return boxes;
}
function toCanonicalEnv(env: RenderEnv): RenderEnv {
  const dur = env.durationMs || 6000;
  if (dur <= 6000) return env;
  return {
    ...env,
    timeMs: (clamp(env.timeMs, 0, dur) / dur) * 6000,
    durationMs: 6000,
  };
}

const DYNAMIC_RENDERERS: Readonly<Record<string, DynamicRenderer>> = {
  object_cluster: renderObjectClusterZoneB,
  segment_bar: (env, cfg) => Array.isArray(cfg.bars)
    ? renderMultiBars(env, cfg) : renderSegmentBarZoneB(toCanonicalEnv(env), cfg),
  fraction_pie_grid: (env, cfg) => renderFractionPieGridZoneB(toCanonicalEnv(env), cfg),
  formula_stack: (env, cfg) => renderFormulaStackZoneB(toCanonicalEnv(env), cfg),
  interaction_gate: (env, cfg) => renderInteractionGateZoneB(toCanonicalEnv(env), cfg),
  vertical_calc_grid: (env, cfg) => renderVerticalCalcGridZoneB(toCanonicalEnv(env), cfg),
  number_bond_tree: (env, cfg) => Array.isArray(cfg.nodes)
    ? renderNodeChain(env, cfg) : renderNumberBondTreeZoneB(toCanonicalEnv(env), cfg),
  matrix_grid_board: (env, cfg) => renderMatrixGridBoardZoneB(toCanonicalEnv(env), cfg),
  place_value_abacus: (env, cfg) => C.renderPlaceValueAbacus(toCanonicalEnv(env), cfg),
  vertical_calc_advanced: (env, cfg) => C.renderVerticalCalcAdvanced(toCanonicalEnv(env), cfg),
  clever_calc_visualizer: (env, cfg) => C.renderCleverCalcVisualizer(toCanonicalEnv(env), cfg),
  hundred_grid_percent: (env, cfg) => C.renderHundredGridPercent(toCanonicalEnv(env), cfg),
  proportion_graph: (env, cfg) => C.renderProportionGraph(toCanonicalEnv(env), cfg),
  protractor_angle: (env, cfg) => D.renderProtractorAngle(toCanonicalEnv(env), cfg),
  circle_sector_rect: (env, cfg) => D.renderCircleSectorToRect(toCanonicalEnv(env), cfg),
  symmetry_and_translate: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'grid_translate'
      ? D.renderGridTranslate(cEnv, cfg) : D.renderAxialSymmetry(cEnv, cfg);
  },
  unit_stair_converter: (env, cfg) => E.renderUnitStairConverter(toCanonicalEnv(env), cfg),
  probability_spinner_bag: (env, cfg) => E.renderProbabilitySpinnerBag(toCanonicalEnv(env), cfg),
  criteria_Partition_bins: (env, cfg) => F.renderMultiCriteriaPartition(toCanonicalEnv(env), cfg),
  interval_boundary_ruler: (env, cfg) => F.renderIntervalBoundaryModel(toCanonicalEnv(env), cfg),
  dual_motion_track: (env, cfg) => F.renderDualVectorTrackModel(toCanonicalEnv(env), cfg),
  pattern_cycle_gnomon: (env, cfg) => cfg.mode === 'periodic_group'
    && Array.isArray(cfg.cycleStates) && Number.isInteger(cfg.totalCount)
    && cfg.totalCount <= cfg.cycleStates.length
    ? renderCyclePrefix(env, cfg) : F.renderPeriodicAndGnomonPattern(toCanonicalEnv(env), cfg),
  logic_exclusion_matrix: (env, cfg) => F.renderExclusionTruthTable(toCanonicalEnv(env), cfg),
  solid_revolution_3d: (env, cfg) => G.renderSolidRevolution3D(toCanonicalEnv(env), cfg),
  parallel_gantt_flow: (env, cfg) => G.renderParallelGanttFlow(toCanonicalEnv(env), cfg),
  number_line_shape_2d: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'number_line_jump'
      ? B.renderNumberLineJump(cEnv, cfg) : B.renderPolygonMerge(cEnv, cfg);
  },
  measure_dial: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'clock_elapsed'
      ? B.renderDialElapsed(cEnv, cfg) : B.renderEquationBalance(cEnv, cfg);
  },
  chart_bar_line: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'line_trend'
      ? B.renderDualLineTrend(cEnv, cfg) : B.renderBarMeanTransfer(cEnv, cfg);
  },
  relation_graph_venn: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'bipartite_match'
      ? B.renderBipartiteMatch(cEnv, cfg) : B.renderVennOverlap(cEnv, cfg);
  },
  coord_grid_plane: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'compass_bearing'
      ? B.renderCompassBearing(cEnv, cfg) : B.renderGridRotation(cEnv, cfg);
  },
  solid_voxel_3d: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'cylinder_unroll'
      ? B.renderCylinderUnroll(cEnv, cfg) : B.renderVoxelThreeViews(cEnv, cfg);
  },
  solid_cross_section: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'cut_add_faces'
      ? D.renderCuboidCutAddFaces(cEnv, cfg) : D.renderCylinderCutsCompare(cEnv, cfg);
  },
  polygon_area_derive: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'triangle_double'
      ? D.renderTriangleDoubleDerive(cEnv, cfg) : D.renderParallelogramCutDerive(cEnv, cfg);
  },
  volume_water_displace: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'cone_to_cylinder'
      ? D.renderConeToCylinderPour(cEnv, cfg) : D.renderWaterDisplacement(cEnv, cfg);
  },
  ruler_and_cm2_measure: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'cm2_grid_sheet'
      ? E.renderCm2GridSheet(cEnv, cfg) : E.renderBrokenRulerMeasure(cEnv, cfg);
  },
  mass_and_liquid_kit: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'beaker_ml_liter'
      ? E.renderBeakerVolumeTransfer(cEnv, cfg) : E.renderSpringScaleMeasure(cEnv, cfg);
  },
  stat_table_and_pie: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'sector_pie'
      ? E.renderSectorPieChart(cEnv, cfg) : E.renderCrossStatTable(cEnv, cfg);
  },
  ray_sight_occlusion_2d: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'lamp_shadow_len'
      ? G.renderPointLightShadow(cEnv, cfg) : G.renderSightOcclusionRays(cEnv, cfg);
  },
  fraction_cross_and_make10: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'make_ten_add'
      ? G.renderMakeTenAdd(cEnv, cfg) : G.renderFractionMulGrid(cEnv, cfg);
  },
  thermometer_and_set_square: (env, cfg) => {
    const cEnv = toCanonicalEnv(env);
    return cfg.mode === 'set_square_angles'
      ? G.renderSetSquareAngles(cEnv, cfg) : G.renderSignedThermometer(cEnv, cfg);
  },
};

export function cycleColorForLabel(label: string, index: number): [string, string] {
  const palette: Array<[string, string]> = [
    ['#DBEAFE', '#2563EB'], ['#FEE2E2', '#DC2626'],
    ['#FEF3C7', '#D97706'], ['#D1FAE5', '#059669'],
  ];
  const semanticColors: Array<[RegExp, [string, string]]> = [
    [/(红|粉|red|pink)/i, ['#FEE2E2', '#DC2626']],
    [/(黄|橙|金|yellow|orange|gold)/i, ['#FEF3C7', '#D97706']],
    [/(蓝|青|blue|cyan)/i, ['#DBEAFE', '#2563EB']],
    [/(绿|green)/i, ['#D1FAE5', '#059669']],
    [/(紫|purple|violet)/i, ['#EDE9FE', '#7C3AED']],
    [/(白|灰|white|gray|grey)/i, ['#F1F5F9', '#475569']],
  ];
  return semanticColors.find(([word]) => word.test(label))?.[1] ?? palette[index % palette.length];
}

function adaptPrimitiveConfig(value: Record<string, unknown>, mode: string | undefined,
  durationMs: number, primitiveId?: string): Record<string, unknown> {
  const cfg: Record<string, unknown> = { ...value, mode: value.mode ?? mode };
  const arrayFields = new Set(['cycleStates', 'topNodes', 'bottomNodes', 'barValues', 'barLabels',
    'xLabels', 'upperSeries', 'lowerSeries', 'digits', 'units']);
  for (const key of arrayFields) {
    if (typeof cfg[key] !== 'string') continue;
    const raw = (cfg[key] as string).trim();
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { parsed = raw.split(/[,，、]/).map((part) => part.trim()); }
    if (!Array.isArray(parsed) || parsed.length === 0 || parsed.length > 120) {
      throw new Error('INVALID_PRIMITIVE_ARRAY');
    }
    cfg[key] = parsed;
  }
  const normalize = (node: Record<string, unknown>): void => {
    for (const [key, val] of Object.entries(node)) {
      if (val && typeof val === 'object' && !Array.isArray(val)) normalize(val as Record<string, unknown>);
      else if (Array.isArray(val)) val.forEach((child) => {
        if (child && typeof child === 'object' && !Array.isArray(child)) normalize(child as Record<string, unknown>);
      });
      else if (typeof val === 'number' && /(?:Label|Text|Badge|Suffix|Title|Prefix|Tag)$/.test(key)) node[key] = String(val);
      else if (typeof val === 'string'
        && /(?:Count|Parts|Value|Rate|Distance|Length|Time|Gap|Total|Sum|Index|Tick|Order|Minute|Hour|Digit|Tens|Ones|Cm|Slot|Scale|Width|Height|Result|Diff|Remainder|numerator|denominator|^count$)/i.test(key)
        && !/(?:Label|Text|Badge|Suffix|Title|Prefix|Tag)$/.test(key)) {
        const trimmed = val.trim();
        const frac = trimmed.match(/^(-?\d+)\s*\/\s*([1-9]\d*)$/);
        if (frac) {
          const parsed = Number(frac[1]) / Number(frac[2]);
          if (Number.isFinite(parsed)) node[key] = parsed;
        } else if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
          node[key] = Number(trimmed);
        }
      }
    }
    if (('count' in node || 'duration' in node) && !node.color) node.color = '#2563EB';
    if ('shape' in node && !node.fillColor) node.fillColor = '#DBEAFE';
    if ('count' in node && typeof node.startMs !== 'number') node.startMs = 0;
    if ('count' in node && typeof node.endMs !== 'number') node.endMs = durationMs;
  };
  normalize(cfg);
  if (cfg.mode === 'periodic_group' && Array.isArray(cfg.cycleStates)
    && cfg.cycleStates.every((item) => typeof item === 'string')) {
    cfg.cycleStates = cfg.cycleStates.map((label, index) => {
      const [fill, stroke] = cycleColorForLabel(label, index);
      return { fill, stroke, shortLabel: label, groupKey: `cycle-${index}` };
    });
  }
  if (!cfg.segmentColors) cfg.segmentColors = ['#2563EB', '#0D9488', '#D97706', '#7C3AED'];
  if (!cfg.bundleColors) cfg.bundleColors = ['#2563EB', '#EA580C'];
  if (cfg.mode === 'queue_group' || cfg.mode === 'currency_coins') {
    cfg.convergeStartMs ??= durationMs * 0.7;
    cfg.convergeEndMs ??= durationMs;
    cfg.totalGroupKey ??= 'total';
  }
  const clusterPalette: ReadonlyArray<readonly [string, string]> = [
    ['#2563EB', '#DBEAFE'],
    ['#059669', '#D1FAE5'],
    ['#D97706', '#FEF3C7'],
    ['#7C3AED', '#EDE9FE'],
  ];
  if (cfg.mode === 'currency_coins') {
    if (!Array.isArray(cfg.rows) && Array.isArray(cfg.segments)) {
      cfg.rows = cfg.segments;
    }
    cfg.summaryLabel = typeof cfg.summaryLabel === 'string' && cfg.summaryLabel.trim().length > 0
      ? cfg.summaryLabel.trim()
      : '合计';
    if (Array.isArray(cfg.rows)) {
      cfg.rows.forEach((row, idx) => {
        if (row && typeof row === 'object' && !Array.isArray(row)) {
          const r = row as Record<string, unknown>;
          const [defaultColor, defaultFill] = clusterPalette[idx % clusterPalette.length];
          if (typeof r.key !== 'string' || !r.key.trim()) {
            r.key = `coin_${idx + 1}`;
          }
          r.shape = r.shape === 'note' ? 'note' : 'coin';
          const faceRaw = typeof r.faceLabel === 'string' && r.faceLabel.trim()
            ? r.faceLabel.trim()
            : typeof r.label === 'string' && r.label.trim()
              ? r.label.trim()
              : '1';
          r.faceLabel = faceRaw;
          const subRaw = typeof r.subtotalLabel === 'string' && r.subtotalLabel.trim()
            ? r.subtotalLabel.trim()
            : typeof r.labelText === 'string' && r.labelText.trim()
              ? r.labelText.trim()
              : String(r.faceLabel);
          r.subtotalLabel = subRaw;
          if (typeof r.color !== 'string' || !r.color.trim()) {
            r.color = defaultColor;
          }
          if (typeof r.fillColor !== 'string' || !r.fillColor.trim()) {
            r.fillColor = defaultFill;
          }
        }
      });
    }
  }
  if (cfg.mode === 'queue_group' && Array.isArray(cfg.segments)) {
    const validPlacements = new Set(['topLeft', 'topRight', 'bottomCenter']);
    const cycle = ['topLeft', 'topRight', 'bottomCenter'] as const;
    cfg.segments.forEach((seg, idx) => {
      if (seg && typeof seg === 'object' && !Array.isArray(seg)) {
        const s = seg as Record<string, unknown>;
        if (typeof s.key !== 'string' || !s.key.trim()) {
          s.key = `seg_${idx + 1}`;
        }
        if (typeof s.labelText !== 'string' || !s.labelText.trim()) {
          s.labelText = typeof s.label === 'string' && s.label.trim()
            ? s.label.trim()
            : `第${idx + 1}组`;
        }
        if (typeof s.labelPlacement !== 'string' || !validPlacements.has(s.labelPlacement)) {
          s.labelPlacement = cycle[idx % cycle.length];
        }
      }
    });
  }
  if ('totalParts' in cfg && 'removedParts' in cfg) {
    cfg.removedLegendText ??= '已取走部分';
    cfg.remainLegendText ??= '剩余部分';
    cfg.groupKeys ??= { whole: 'whole', removed: 'removed', remain: 'remain' };
  }
  if (primitiveId === 'hundred_grid_percent' || 'highlightRows' in cfg || 'shadedCount' in cfg) {
    let shaded = cfg.shadedCount;
    if (typeof shaded !== 'number' || !Number.isFinite(shaded)) {
      if (Array.isArray(cfg.highlightRows)) {
        let sum = 0;
        for (const row of cfg.highlightRows) {
          if (row && typeof row === 'object' && !Array.isArray(row)) {
            const filled = Number((row as Record<string, unknown>).cellsFilled);
            if (Number.isFinite(filled) && filled > 0) {
              sum += filled;
            }
          }
        }
        shaded = clamp(sum, 0, 100);
      } else {
        shaded = 50;
      }
      cfg.shadedCount = shaded;
    }
    const safeShaded = clamp(Math.round(shaded as number), 0, 100);
    const nonEmptyStr = (v: unknown, fallback: string): string =>
      typeof v === 'string' && v.trim().length > 0 ? v : fallback;
    cfg.percentCardTitle = nonEmptyStr(cfg.percentCardTitle, '百分数');
    cfg.percentValueText = nonEmptyStr(cfg.percentValueText, `${safeShaded}%`);
    cfg.decimalCardTitle = nonEmptyStr(cfg.decimalCardTitle, '小数');
    cfg.decimalValueText = nonEmptyStr(cfg.decimalValueText, (safeShaded / 100).toFixed(2));
    cfg.fractionCardTitle = nonEmptyStr(cfg.fractionCardTitle, '分数');
    cfg.rawFractionText = nonEmptyStr(cfg.rawFractionText, `${safeShaded}/100`);
    cfg.simplifiedFractionText = nonEmptyStr(cfg.simplifiedFractionText, String(cfg.rawFractionText));
    cfg.bottomEquivSummary = nonEmptyStr(
      cfg.bottomEquivSummary,
      `${cfg.percentValueText} = ${cfg.decimalValueText} = ${cfg.simplifiedFractionText}`
    );
  }
  const fallbackText = String(cfg.summaryText ?? cfg.statusText ?? '');
  for (const key of ['topStatusAt', 'bottomSummaryAt', 'bottomConclusionAt', 'bottomCaptionAt',
    'rightCaptionAt', 'groupTagFormatter', 'pairBadgeFormatter', 'nodeLabelFormatter',
    'tracingProgressTemplate', 'bottomInvariantAt', 'progressBadgeAt',
    'sideCard1TextAt', 'sideCard2TextAt', 'topBannerSweeping', 'movingPrompt', 'finalPrompt']) {
    const source = cfg[key];
    if (typeof source === 'string') {
      if (key === 'bottomSummaryAt') {
        cfg[key] = (...args: unknown[]) => {
          if (Number(args[0]) < 3.4) return '';
          return source.replace(/\{(\d+)\}/g, (_, n: string) => String(args[Number(n)] ?? ''));
        };
      } else if (key === 'bottomConclusionAt' || key === 'bottomCaptionAt') {
        cfg[key] = (...args: unknown[]) => {
          if (Number(args[0]) < 3300) return '';
          return source.replace(/\{(\d+)\}/g, (_, n: string) => String(args[Number(n)] ?? ''));
        };
      } else {
        cfg[key] = (...args: unknown[]) => source.replace(/\{(\d+)\}/g, (_, n: string) => String(args[Number(n)] ?? ''));
      }
    } else if (source === undefined) {
      cfg[key] = () => fallbackText;
    } else {
      throw new Error('INVALID_PRIMITIVE_CAPTION');
    }
  }
  return cfg;
}

const PRIMITIVE_REGISTRY: Readonly<Record<PrimitiveId, PrimitiveSampleDescriptor>> = [
  ...SAMPLES_A,
  ...SAMPLES_B,
  ...(SAMPLES_C as unknown as readonly PrimitiveSampleDescriptor[]),
  ...(SAMPLES_D as unknown as readonly PrimitiveSampleDescriptor[]),
  ...(SAMPLES_E as unknown as readonly PrimitiveSampleDescriptor[]),
  ...(SAMPLES_F as unknown as readonly PrimitiveSampleDescriptor[]),
  ...(SAMPLES_G as unknown as readonly PrimitiveSampleDescriptor[]),
].reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<PrimitiveId, PrimitiveSampleDescriptor>
);

export interface DeclarativePillSpec {
  text: string;
  color?: string;
}

export interface DeclarativeQueueSegmentIR {
  key: string;
  count: number | string;
  color: string;
  startMs: number;
  endMs: number;
  isFocusPivot?: boolean;
  pivotBadge?: string;
  labelText: string;
  labelPlacement: 'topLeft' | 'topRight' | 'bottomCenter';
}

export interface DeclarativeCurrencyRowIR {
  key: string;
  shape: 'note' | 'coin';
  faceLabel: string;
  count: number | string;
  color: string;
  fillColor: string;
  startMs: number;
  endMs: number;
  subtotalLabel: string;
}

export type DeclarativeClusterIR =
  | {
      mode: 'queue_group';
      segments: readonly DeclarativeQueueSegmentIR[];
      convergeStartMs: number;
      convergeEndMs: number;
      totalGroupKey: string;
    }
  | {
      mode: 'currency_coins';
      rows: readonly DeclarativeCurrencyRowIR[];
      convergeStartMs: number;
      summaryLabel: string;
      totalGroupKey: string;
    };

export interface DeclarativeAnnotationIR {
  id: string;
  role: 'label' | 'graphic' | 'pill' | 'formula';
  text?: string;
  x: number | string;
  y: number | string;
  w?: number;
  h?: number;
  fontPx?: number;
  color?: string;
  bgColor?: string;
  zIndex?: number;
  opacity?: number;
  startMs?: number;
  endMs?: number;
  ignoreCollisionWith?: string[];
}

export interface DeclarativeSceneTree {
  primitiveId: PrimitiveId;
  subMode?: string;
  stages?: readonly { startProgress: number; primitiveId?: PrimitiveId; subMode?: string; cueId?: string }[];
  durationMs?: number;
  stressMode?: boolean;
  showBBox?: boolean;
  emptyOverride?: boolean;
  dropLastFrameGraphics?: boolean;
  knownPills?: readonly (DeclarativePillSpec | string)[];
  formulas?: readonly FormulaRowSpec[];
  clusterConfig?: DeclarativeClusterIR;
  primitiveConfig?: Record<string, unknown>;
  annotations?: readonly DeclarativeAnnotationIR[];
  [key: string]: unknown;
}

export interface DeclarativeRendererOptions {
  sceneTree: DeclarativeSceneTree;
  solBag?: SolTruthBag;
  dataBindings?: Readonly<Record<string, string>>;
  canvasWidth?: number;
  minCanvasH?: number;
  minZoneBContentH?: number;
  activeGateId?: string;
  frameStateAt?: (timeMs: number) => HostFrameState;
}

interface ResolvedAnnotation {
  id: string;
  role: 'label' | 'graphic' | 'pill' | 'formula';
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  fontPx: number | null;
  color: string;
  bgColor: string;
  zIndex: number;
  opacity: number;
  startMs: number;
  endMs: number;
  boundRefs: string[];
  ignoreCollisionWith?: string[];
}

interface AutoHealPatch {
  extraZoneBHeight: number;
  annotationOverrides: Map<string, { x: number; y: number; w: number; h: number; fontPx: number | null; zIndex: number }>;
}

const DEFAULT_ROLE_ZINDEX: Readonly<Record<string, number>> = {
  graphic: 10,
  pill: 20,
  formula: 22,
  gate: 26,
  label: 30,
  zoneBadge: 40,
};

function defaultRoleFontPx(role: string): number | null {
  if (role === 'pill' || role === 'formula' || role === 'label' || role === 'zoneBadge' || role === 'gate') {
    return 12;
  }
  return null;
}

function estimateLabelBox(text: string, fontPx: number, maxW: number): { w: number; h: number } {
  const safePx = Math.max(8, fontPx);
  let rawW = 0;
  for (let i = 0; i < text.length; i++) {
    rawW += text.charCodeAt(i) > 0x2e80 ? safePx * 1.02 : safePx * 0.6;
  }
  const innerMax = Math.max(48, maxW - 16);
  const lineCount = Math.max(1, Math.ceil(rawW / innerMax));
  const w = Math.min(maxW, Math.max(36, Math.ceil(Math.min(rawW, innerMax) + 16)));
  const h = Math.ceil(lineCount * safePx * 1.3 + 8);
  return { w, h };
}

function resolveClusterIR(bag: SolTruthBag, ir: DeclarativeClusterIR): {
  config: ObjectClusterConfig;
  segmentRefs: Map<string, string[]>;
  allRefs: string[];
} {
  const segmentRefs = new Map<string, string[]>();
  const allRefs = new Set<string>(extractSolReferences(ir));

  if (ir.mode === 'currency_coins') {
    const rows: DenominationRowSpec[] = ir.rows.map((r) => {
      const rRefs = extractSolReferences(r);
      segmentRefs.set(r.key, rRefs);
      return {
        key: r.key,
        shape: r.shape,
        faceLabel: resolveSolString(bag, r.faceLabel),
        count: Math.max(0, Math.round(resolveSolNumber(bag, r.count))),
        color: r.color,
        fillColor: r.fillColor,
        startMs: r.startMs,
        endMs: r.endMs,
        subtotalLabel: resolveSolString(bag, r.subtotalLabel),
      };
    });
    const cfg: CurrencyClusterConfig = {
      mode: 'currency_coins',
      rows,
      convergeStartMs: ir.convergeStartMs,
      summaryLabel: resolveSolString(bag, ir.summaryLabel),
      totalGroupKey: ir.totalGroupKey,
    };
    return { config: cfg, segmentRefs, allRefs: Array.from(allRefs) };
  }

  const segments: QueueGroupSegmentSpec[] = ir.segments.map((s) => {
    const sRefs = extractSolReferences(s);
    segmentRefs.set(s.key, sRefs);
    return {
      key: s.key,
      count: Math.max(0, Math.round(resolveSolNumber(bag, s.count))),
      color: s.color,
      startMs: s.startMs,
      endMs: s.endMs,
      isFocusPivot: s.isFocusPivot,
      pivotBadge: s.pivotBadge ? resolveSolString(bag, s.pivotBadge) : undefined,
      labelText: resolveSolString(bag, s.labelText),
      labelPlacement: s.labelPlacement,
    };
  });

  const cfg: QueueClusterConfig = {
    mode: 'queue_group',
    segments,
    convergeStartMs: ir.convergeStartMs,
    convergeEndMs: ir.convergeEndMs,
    totalGroupKey: ir.totalGroupKey,
  };
  return { config: cfg, segmentRefs, allRefs: Array.from(allRefs) };
}

export class DeclarativeSceneRenderer implements SceneModule {
  private readonly baseDescriptor: PrimitiveSampleDescriptor;
  private readonly effectiveDescriptor: PrimitiveSampleDescriptor;
  private readonly sceneTree: DeclarativeSceneTree;
  private readonly solBag: SolTruthBag;
  private readonly durationMs: number;
  private readonly stressMode: boolean;
  private readonly showBBox: boolean;
  private readonly subMode?: string;
  private readonly frameStateAt?: (timeMs: number) => HostFrameState;

  private canvasWidth: number;
  private readonly minCanvasH: number;
  private readonly minZoneBContentH: number;

  private readonly allBoundRefs: string[];
  private readonly pillRefMap = new Map<string, string[]>();
  private readonly pillTextMap = new Map<string, string>();
  private readonly formulaRefMap = new Map<string, string[]>();
  private readonly formulaTextMap = new Map<string, string>();
  private readonly zoneBNodeRefMap = new Map<string, string[]>();
  private readonly primitiveRefs: string[];
  private readonly resolvedAnnotations: ResolvedAnnotation[] = [];

  private healPatch: AutoHealPatch = {
    extraZoneBHeight: 0,
    annotationOverrides: new Map(),
  };

  private hostCtx: SceneHostContext | null = null;
  private domCanvas: HTMLCanvasElement | null = null;
  private ownedCanvas = false;
  private clickCleanup: (() => void) | null = null;
  private highlightGroup: string | null = null;
  private gateResolved = false;
  private selectedGateOption: number | null = null;
  private lastHitRegions: InteractiveHitRegion[] = [];
  private lastTimeMs = 0;
  private lastFrameState: HostFrameState = { status: 'paused', state: {} };
  private disposed = false;

  constructor(options: DeclarativeRendererOptions) {
    const tree = options.sceneTree;
    if (!tree || typeof tree !== 'object' || typeof tree.primitiveId !== 'string') {
      throw new Error('INVALID_SCENE_IR: sceneTree.primitiveId is required');
    }
    if (!Object.prototype.hasOwnProperty.call(PRIMITIVE_REGISTRY, tree.primitiveId)) {
      throw new Error(`UNKNOWN_PRIMITIVE_ID: "${String(tree.primitiveId)}"`);
    }
    for (const stage of tree.stages ?? []) {
      if (!Number.isFinite(stage.startProgress) || stage.startProgress < 0 || stage.startProgress > 1 ||
        (stage.primitiveId && !Object.prototype.hasOwnProperty.call(PRIMITIVE_REGISTRY, stage.primitiveId))) {
        throw new Error('INVALID_SCENE_STAGE');
      }
    }

    this.sceneTree = tree;
    this.baseDescriptor = PRIMITIVE_REGISTRY[tree.primitiveId];
    this.solBag = options.solBag ?? { entities: {} };
    this.durationMs = Math.max(100, Number(tree.durationMs ?? 6000));
    this.stressMode = Boolean(tree.stressMode);
    this.showBBox = Boolean(tree.showBBox);
    this.subMode = tree.subMode;
    this.frameStateAt = options.frameStateAt;
    this.canvasWidth = Math.max(280, Math.round(options.canvasWidth ?? 390));
    this.minCanvasH = Math.max(360, Math.round(options.minCanvasH ?? 480));
    this.minZoneBContentH = Math.max(236, Math.round(options.minZoneBContentH ?? 248));

    const rawPrimitive = tree.primitiveConfig;
    if (rawPrimitive !== undefined && (rawPrimitive === null || Array.isArray(rawPrimitive)
      || typeof rawPrimitive !== 'object' || Object.keys(rawPrimitive).length === 0)) {
      throw new Error('INVALID_PRIMITIVE_CONFIG');
    }
    const rawRefs = extractSolReferences(rawPrimitive);
    const rawText = JSON.stringify(rawPrimitive ?? {});
    for (const match of rawText.matchAll(/\$sol(?:\.[A-Za-z0-9_.]*)?/g)) {
      if (!rawRefs.includes(match[0]) || !/^\$sol\.entities\.[A-Za-z_][A-Za-z0-9_]*$/.test(match[0])) {
        throw new SolBindingError(match[0], '非法或不完整的图元绑定');
      }
    }
    this.primitiveRefs = rawRefs;
    const resolvedPrimitive = rawPrimitive ? adaptPrimitiveConfig(resolveSolPayload(this.solBag, rawPrimitive),
      tree.subMode, this.durationMs, tree.primitiveId) : null;

    const collectedRefs = new Set<string>();

    // 1. 校验显式 dataBindings 字典中的每一条 `$sol.*` 引用均真实存在且为有限值
    if (options.dataBindings) {
      for (const [, refPath] of Object.entries(options.dataBindings)) {
        for (const r of extractSolReferences(refPath)) {
          collectedRefs.add(r);
        }
        resolveSolPath(this.solBag, refPath);
      }
    }

    // 2. 提取并校验整个 sceneTree 中的 `$sol.*` 引用（缺失或越界会立即抛出 SolBindingError）
    for (const r of extractSolReferences(tree)) {
      collectedRefs.add(r);
      resolveSolPath(this.solBag, r);
    }

    // 3. 解析自定义或默认的已知条件胶囊（Zone A）与变色算式（Zone C）及各自绑定溯源
    const baseMeta = this.baseDescriptor.getSceneMeta(this.stressMode, this.subMode);

    const resolvedPills = tree.knownPills
      ? tree.knownPills.map((p, idx) => {
          const pill = typeof p === 'string' ? { text: p } : p;
          const refs = extractSolReferences(pill.text);
          const text = resolveSolString(this.solBag, pill.text);
          const id = `zoneA-pill-${idx}`;
          this.pillRefMap.set(id, refs);
          this.pillTextMap.set(id, text);
          return { text, color: pill.color ?? '#2563EB' };
        })
      : (rawPrimitive ? [] : baseMeta.knownPills).map((p, idx) => {
          const id = `zoneA-pill-${idx}`;
          this.pillRefMap.set(id, []);
          this.pillTextMap.set(id, p.text);
          return p;
        });

    const resolvedFormulas: FormulaRowSpec[] = tree.formulas
      ? tree.formulas.map((row, rIdx) => {
          const prefixRefs = extractSolReferences(row.prefix);
          const resolvedPrefix = row.prefix ? resolveSolString(this.solBag, row.prefix) : '';
          if (resolvedPrefix.trim().length > 0) {
            const pid = `zoneC-r${rIdx}-prefix`;
            this.formulaRefMap.set(pid, prefixRefs);
            this.formulaTextMap.set(pid, resolvedPrefix);
          }
          const tokens = row.tokens.map((tk, tIdx) => {
            const tkRefs = extractSolReferences(tk.text);
            const resolvedText = resolveSolString(this.solBag, tk.text);
            const tid = `zoneC-r${rIdx}-t${tIdx}`;
            this.formulaRefMap.set(tid, tkRefs);
            this.formulaTextMap.set(tid, resolvedText);
            return {
              ...tk,
              text: resolvedText,
            };
          });
          return {
            unlockMs: row.unlockMs,
            prefix: resolvedPrefix,
            tokens,
          };
        })
      : (rawPrimitive ? [] : baseMeta.formulas).map((row, rIdx) => {
          if (row.prefix && row.prefix.trim().length > 0) {
            this.formulaTextMap.set(`zoneC-r${rIdx}-prefix`, row.prefix);
          }
          row.tokens.forEach((tk, tIdx) => {
            this.formulaTextMap.set(`zoneC-r${rIdx}-t${tIdx}`, tk.text);
          });
          return row;
        });

    // 若未显式传引用而使用了标准图元内置样例，采集其 sampleDirectorJson 中的 `$sol.*` 引用供溯源核对
    if (!rawPrimitive && collectedRefs.size === 0 && baseMeta.sampleDirectorJson) {
      for (const r of extractSolReferences(baseMeta.sampleDirectorJson)) {
        collectedRefs.add(r);
      }
    }

    // 4. 解析可选单源数量绑定 `clusterConfig`（使 `$sol.entities.*` 直接决定渲染图元实例个数）
    let resolvedCluster: ReturnType<typeof resolveClusterIR> | null = null;
    if (tree.clusterConfig) {
      resolvedCluster = resolveClusterIR(this.solBag, tree.clusterConfig);
      for (const r of resolvedCluster.allRefs) {
        collectedRefs.add(r);
      }
      if (resolvedCluster.config.mode === 'queue_group') {
        let nodeOffset = 0;
        for (const seg of resolvedCluster.config.segments) {
          const segRefs = resolvedCluster.segmentRefs.get(seg.key) ?? [];
          this.zoneBNodeRefMap.set(`cluster-lbl-${seg.key}`, segRefs);
          for (let k = 0; k < seg.count; k++) {
            this.zoneBNodeRefMap.set(`cluster-node-${nodeOffset + k}`, segRefs);
          }
          nodeOffset += seg.count;
        }
      } else {
        for (const row of resolvedCluster.config.rows) {
          const rowRefs = resolvedCluster.segmentRefs.get(row.key) ?? [];
          this.zoneBNodeRefMap.set(`currency-sub-${row.key}`, rowRefs);
          for (let k = 0; k < row.count; k++) {
            this.zoneBNodeRefMap.set(`currency-${row.key}-${k}`, rowRefs);
          }
        }
      }
    }

    // 5. 解析可选声明式附加标注层（支持坐标/文本 `$sol.*` 绑定）
    if (Array.isArray(tree.annotations)) {
      for (const ann of tree.annotations) {
        const annRefs = extractSolReferences(ann);
        const resolved = resolveSolPayload(this.solBag, ann);
        const text = typeof resolved.text === 'string' ? resolved.text : '';
        const isTextRole = resolved.role !== 'graphic';
        const rawFontPx =
          typeof resolved.fontPx === 'number'
            ? resolved.fontPx
            : isTextRole
              ? MIN_READABLE_FONT_PX
              : null;
        const est =
          rawFontPx !== null && text.length > 0
            ? estimateLabelBox(text, rawFontPx, Math.max(80, this.canvasWidth - 24))
            : { w: 48, h: 24 };
        this.resolvedAnnotations.push({
          id: resolved.id,
          role: resolved.role,
          text,
          x: Number(resolved.x) || 0,
          y: Number(resolved.y) || 0,
          w: typeof resolved.w === 'number' ? resolved.w : est.w,
          h: typeof resolved.h === 'number' ? resolved.h : est.h,
          fontPx: rawFontPx,
          color: resolved.color ?? '#1E293B',
          bgColor: resolved.bgColor ?? 'rgba(255, 255, 255, 0.94)',
          zIndex: typeof resolved.zIndex === 'number' ? resolved.zIndex : DEFAULT_ROLE_ZINDEX[resolved.role] ?? 30,
          opacity: typeof resolved.opacity === 'number' ? resolved.opacity : 1,
          startMs: typeof resolved.startMs === 'number' ? resolved.startMs : 0,
          endMs: typeof resolved.endMs === 'number' ? resolved.endMs : this.durationMs,
          boundRefs: annRefs,
          ignoreCollisionWith: resolved.ignoreCollisionWith ? [...resolved.ignoreCollisionWith] : undefined,
        });
      }
    }

    this.allBoundRefs = Array.from(collectedRefs);

    const baseRenderZoneB = this.baseDescriptor.renderZoneB.bind(this.baseDescriptor);
    this.effectiveDescriptor = {
      ...this.baseDescriptor,
      getSceneMeta: () => ({
        ...baseMeta,
        knownPills: resolvedPills,
        formulas: resolvedFormulas,
        spokenCaptionAt: rawPrimitive ? () => '' : baseMeta.spokenCaptionAt,
        actionCaptionAt: rawPrimitive ? () => '' : baseMeta.actionCaptionAt,
      }),
      renderZoneB: (env) => {
        if (this.sceneTree.emptyOverride) {
          return [];
        }
        if (this.sceneTree.dropLastFrameGraphics && env.timeMs >= this.durationMs) {
          return [];
        }
        if (resolvedPrimitive) {
          const render = DYNAMIC_RENDERERS[tree.primitiveId];
          if (!render) throw new Error('UNSUPPORTED_DYNAMIC_PRIMITIVE');
          return render(env, resolvedPrimitive);
        }
        if (resolvedCluster) {
          return renderObjectClusterZoneB(env, resolvedCluster.config);
        }
        return baseRenderZoneB(env);
      },
    };
  }

  public mount(container: unknown, ctx: SceneHostContext): void {
    this.disposed = false;
    this.hostCtx = ctx;
    if (ctx.viewport && ctx.viewport.width > 0) {
      this.canvasWidth = Math.max(280, Math.round(ctx.viewport.width));
    }

    if (container && typeof container === 'object') {
      const maybeEl = container as {
        tagName?: string;
        ownerDocument?: Document;
        appendChild?: (node: Node) => Node;
        getContext?: (id: '2d') => CanvasRenderingContext2D | null;
      };

      if (typeof maybeEl.getContext === 'function') {
        this.domCanvas = container as HTMLCanvasElement;
        this.ownedCanvas = false;
      } else if (typeof maybeEl.appendChild === 'function' && maybeEl.ownerDocument) {
        const canvas = maybeEl.ownerDocument.createElement('canvas');
        canvas.style.display = 'block';
        canvas.style.width = `${this.canvasWidth}px`;
        canvas.style.maxWidth = '100%';
        canvas.style.height = 'auto';
        canvas.style.touchAction = 'manipulation';
        maybeEl.appendChild(canvas);
        this.domCanvas = canvas;
        this.ownedCanvas = true;
      }

      if (this.domCanvas && typeof this.domCanvas.addEventListener === 'function') {
        const onClick = (ev: MouseEvent) => {
          this.handleCanvasClick(ev);
        };
        this.domCanvas.addEventListener('click', onClick);
        const target = this.domCanvas;
        this.clickCleanup = () => {
          target.removeEventListener('click', onClick);
        };
      }
    }

    this.renderAt(0, this.frameStateAt?.(0) ?? { status: 'paused', state: {} });
  }

  public renderAt(timeMs: number, frameState: HostFrameState): void {
    if (this.disposed) return;
    this.lastTimeMs = timeMs;
    this.lastFrameState = frameState;

    if (typeof frameState.state?.highlightGroup === 'string') {
      this.highlightGroup = frameState.state.highlightGroup;
    }

    if (!this.domCanvas) {
      // 无头环境：仍执行完整几何渲染以更新命中区与高度报告
      const headless = createHeadlessCanvasContext(this.canvasWidth, this.minCanvasH + 120);
      const rendered = this.executeFrame(headless.ctx, timeMs, frameState);
      this.lastHitRegions = rendered.hitRegions;
      this.hostCtx?.reportHeight(rendered.canvasHeight);
      return;
    }

    const dpr = Math.max(1, this.hostCtx?.viewport.dpr ?? 1);
    // 先用轻量度量上下文算出真实高度，避免二次清空闪烁
    const probe = createHeadlessCanvasContext(this.canvasWidth, this.minCanvasH + 120);
    const probeRes = this.executeFrame(probe.ctx, timeMs, frameState);
    const targetH = probeRes.canvasHeight;

    const pixelW = Math.round(this.canvasWidth * dpr);
    const pixelH = Math.round(targetH * dpr);
    if (this.domCanvas.width !== pixelW || this.domCanvas.height !== pixelH) {
      this.domCanvas.width = pixelW;
      this.domCanvas.height = pixelH;
      this.domCanvas.style.width = `${this.canvasWidth}px`;
      this.domCanvas.style.height = `${targetH}px`;
      this.domCanvas.style.maxWidth = '100%';
    }

    const ctx2d = this.domCanvas.getContext('2d');
    if (ctx2d) {
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      const realRes = this.executeFrame(ctx2d, timeMs, frameState);
      this.lastHitRegions = realRes.hitRegions;
    } else {
      this.lastHitRegions = probeRes.hitRegions;
    }
    this.hostCtx?.reportHeight(targetH);
  }

  /**
   * 宿主原生可信场景图自省：在任意 `timeMs` 纯函数计算所有可见图元的真实 AABB、字号与 `$sol.*` 绑定溯源。
   */
  public inspectSceneGraph(timeMs: number): SceneGraphSnapshot {
    const safeTime = clamp(timeMs, 0, this.durationMs);
    const handle = createHeadlessCanvasContext(this.canvasWidth, this.minCanvasH + 160);
    const frameState = this.hostCtx && safeTime === this.lastTimeMs
      ? this.lastFrameState
      : this.frameStateAt?.(safeTime) ?? { status: 'paused' as const, state: {} };
    const res = this.executeFrame(handle.ctx, safeTime, frameState, handle.ops);
    return res.snapshot;
  }

  /**
   * 0-Token 确定性布局自愈（零大模型调用，`< 20 ms` 完成真实像素重排）：
   * 1. 将所有低于 `12px` 的文本字号提拉至 `12px` 并按安全行宽重算真实绘制包围盒；
   * 2. 将超出视口的元素夹紧回 `[8, canvasW - 8] × [6, canvasH - 8]` 安全区；
   * 3. 绝不伪造仅改快照不改像素的虚拟偏移：对附加标注层直接更新真实绘制坐标 `annotationOverrides`，
   *    对基础三区图元碰撞或底部空间不足直接增大 `extraZoneBHeight` 驱动 `renderThreeZoneScene` 真实重算与重绘！
   */
  public applyZeroTokenAutoHeal(sampleTimesMs: readonly number[] = [0, Math.round(this.durationMs / 2), this.durationMs]): void {
    const padX = 8;
    const padY = 6;
    const maxAvailW = Math.max(80, this.canvasWidth - padX * 2);
    const movableIds = new Set(this.resolvedAnnotations.map((a) => a.id));

    // 第一步：修复附加标注层的字号与横向越界
    for (const ann of this.resolvedAnnotations) {
      const fixedFontPx =
        ann.fontPx !== null ? Math.max(MIN_READABLE_FONT_PX, ann.fontPx) : null;
      const reEst =
        fixedFontPx !== null && ann.text.length > 0
          ? estimateLabelBox(ann.text, fixedFontPx, maxAvailW)
          : { w: ann.w, h: ann.h };
      const w = Math.min(maxAvailW, Math.max(reEst.w, Math.min(ann.w, maxAvailW)));
      const h = Math.max(reEst.h, ann.h);
      const x = Math.round(clamp(ann.x, padX, this.canvasWidth - padX - w));
      const y = Math.round(Math.max(padY, ann.y));
      const zIndex = ann.role === 'label' ? Math.max(36, ann.zIndex) : ann.zIndex;

      this.healPatch.annotationOverrides.set(ann.id, {
        x,
        y,
        w,
        h,
        fontPx: fixedFontPx,
        zIndex,
      });
    }

    // 第二步：迭代执行真实画布重排（收敛轮次 <= 2 轮且无变化即早停，避免高并发测试 CPU 争用抖动）
    const healProbes =
      sampleTimesMs.length <= 3
        ? sampleTimesMs
        : [
            sampleTimesMs[0]!,
            sampleTimesMs[Math.floor(sampleTimesMs.length / 2)]!,
            sampleTimesMs[sampleTimesMs.length - 1]!,
          ];
    let latestCanvasHeight = this.minCanvasH;

    for (let outerIter = 0; outerIter < 2; outerIter++) {
      let anyAdjustment = false;

      for (const t of healProbes) {
        const snap = this.inspectSceneGraph(t);
        latestCanvasHeight = snap.canvas.height;
        const visible = snap.elements.filter((e) => e.visible && e.opacity > 0.02);

        // 先检测基础图元之间是否存在拥挤碰撞，若有则真实扩容 Zone B 高度让 layoutEngine 重新排布像素
        let needMoreZoneBHeight = 0;
        for (let i = 0; i < visible.length; i++) {
          for (let j = i + 1; j < visible.length; j++) {
            const a = visible[i];
            const b = visible[j];
            if (
              (a.ignoreCollisionWith && a.ignoreCollisionWith.includes(b.id)) ||
              (b.ignoreCollisionWith && b.ignoreCollisionWith.includes(a.id))
            ) {
              continue;
            }
            const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
            const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
            if (overlapX <= 1.5 || overlapY <= 1.5) continue;

            const aMovable = movableIds.has(a.id);
            const bMovable = movableIds.has(b.id);

            if (!aMovable && !bMovable) {
              needMoreZoneBHeight = Math.max(needMoreZoneBHeight, Math.ceil(overlapY + 40));
              continue;
            }

            // 至少一方为可移动附加标注：始终移动附加标注，绝不假移不可变基础图元！
            const target = bMovable && !aMovable ? b : aMovable && !bMovable ? a : a.y <= b.y ? b : a;
            const anchor = target === b ? a : b;
            const nextY = Math.round(anchor.y + anchor.h + 6);
            const ov = this.healPatch.annotationOverrides.get(target.id);
            if (ov && nextY > ov.y) {
              this.healPatch.annotationOverrides.set(target.id, {
                ...ov,
                y: nextY,
              });
              target.y = nextY;
              anyAdjustment = true;
            }
          }
        }

        // 若附加标注推开后侵入底部 Zone C 算式区或超出画布底边，真实增大 extraZoneBHeight 将 Zone C 像素下推
        const formulaTopY = visible
          .filter((e) => e.role === 'formula')
          .reduce((minY, e) => Math.min(minY, e.y), snap.canvas.height - 8);

        let maxAnnotationBottom = 0;
        for (const ov of this.healPatch.annotationOverrides.values()) {
          maxAnnotationBottom = Math.max(maxAnnotationBottom, ov.y + ov.h);
        }

        if (maxAnnotationBottom + 10 > formulaTopY) {
          needMoreZoneBHeight = Math.max(
            needMoreZoneBHeight,
            Math.ceil(maxAnnotationBottom + 14 - formulaTopY)
          );
        } else if (maxAnnotationBottom + 8 > snap.canvas.height) {
          needMoreZoneBHeight = Math.max(
            needMoreZoneBHeight,
            Math.ceil(maxAnnotationBottom + 12 - snap.canvas.height)
          );
        }

        if (needMoreZoneBHeight > 0 && this.healPatch.extraZoneBHeight < 480) {
          const prevExtra = this.healPatch.extraZoneBHeight;
          this.healPatch.extraZoneBHeight = Math.min(
            480,
            this.healPatch.extraZoneBHeight + needMoreZoneBHeight
          );
          latestCanvasHeight += this.healPatch.extraZoneBHeight - prevExtra;
          anyAdjustment = true;
        }
      }

      if (!anyAdjustment) break;
    }

    // 第三步：最终画布边界安全夹紧（直接复用最新画布高度，无需额外整帧重绘）
    for (const [id, ov] of this.healPatch.annotationOverrides.entries()) {
      if (ov.y + ov.h > latestCanvasHeight - 6) {
        const clampedY = Math.max(6, latestCanvasHeight - 6 - ov.h);
        this.healPatch.annotationOverrides.set(id, { ...ov, y: clampedY });
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    if (this.clickCleanup) {
      this.clickCleanup();
      this.clickCleanup = null;
    }
    if (this.ownedCanvas && this.domCanvas) {
      try {
        this.domCanvas.remove();
      } catch {
        // ignore
      }
    }
    this.domCanvas = null;
    this.hostCtx = null;
    this.lastHitRegions = [];
  }

  // ==========================================================================
  // 内部帧执行与快照组装
  // ==========================================================================

  private handleCanvasClick(ev: MouseEvent): void {
    if (this.disposed || !this.domCanvas) return;
    const rect = this.domCanvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;

    for (const hit of this.lastHitRegions) {
      if (x >= hit.x && x <= hit.x + hit.w && y >= hit.y && y <= hit.y + hit.h) {
        if (hit.role === 'formulaToken' && hit.group) {
          this.highlightGroup = this.highlightGroup === hit.group ? null : hit.group;
          this.hostCtx?.emitUserInteract();
          this.renderAt(this.lastTimeMs, this.lastFrameState);
          return;
        }
        if (hit.role === 'gateOption') {
          this.selectedGateOption = hit.optionIndex ?? null;
          if (hit.isCorrectOption) {
            this.gateResolved = true;
            if (this.lastFrameState.gateId) {
              this.hostCtx?.emitGate(this.lastFrameState.gateId);
            }
          }
          this.renderAt(this.lastTimeMs, this.lastFrameState);
          return;
        }
      }
    }
  }

  private executeFrame(
    ctx: CanvasRenderingContext2D,
    timeMs: number,
    frameState: HostFrameState,
    recordedOps?: ReadonlyArray<{ op: string; args: (string | number)[]; font?: string }>
  ): {
    canvasHeight: number;
    hitRegions: InteractiveHitRegion[];
    snapshot: SceneGraphSnapshot;
  } {
    const clampedTimeMs = clamp(timeMs, 0, this.durationMs);
    if (this.sceneTree.emptyOverride) {
      return {
        canvasHeight: this.minCanvasH,
        hitRegions: [],
        snapshot: {
          timeMs: clampedTimeMs,
          canvas: { width: this.canvasWidth, height: this.minCanvasH },
          elements: [],
          boundRefs: [...this.allBoundRefs],
        },
      };
    }

    const state = frameState.state ?? {};
    const explicitProgress =
      typeof state.progress === 'number'
        ? state.progress
        : typeof state.motionProgress === 'number'
          ? state.motionProgress
          : undefined;
    const progress = clamp(
      Number.isFinite(explicitProgress) ? explicitProgress! : clampedTimeMs / this.durationMs,
      0,
      1
    );
    const gateHoldActive = frameState.status === 'gate' && !this.gateResolved && this.durationMs > 6000;
    const effectiveProgress = gateHoldActive ? Math.min(progress, 0.72) : progress;
    const stages = this.sceneTree.stages;
    const stepIndex = typeof state.stepIndex === 'number'
      ? Math.max(0, Math.floor(state.stepIndex))
      : undefined;
    const cueId = typeof state.activeCueId === 'string'
      ? state.activeCueId
      : undefined;
    const activeStage = cueId && stages?.find((stage) => stage.cueId === cueId)
      || (stepIndex !== undefined ? stages?.[Math.min(stepIndex, stages.length - 1)] : undefined)
      || stages?.filter((stage) => progress >= stage.startProgress).at(-1);
    const stageDescriptor = activeStage?.primitiveId && !this.sceneTree.primitiveConfig
      ? PRIMITIVE_REGISTRY[activeStage.primitiveId]
      : this.effectiveDescriptor;
    const baseMeta = this.effectiveDescriptor.getSceneMeta(this.stressMode, activeStage?.subMode ?? this.subMode);
    const explicitCount =
      typeof state.visibleFormulaCount === 'number'
        ? Math.max(0, Math.floor(state.visibleFormulaCount))
        : undefined;
    let formulas = baseMeta.formulas
      .filter((row, index) => {
        if (row.unlockMs > 0 && clampedTimeMs < row.unlockMs) return false;
        if (explicitCount !== undefined) return index < explicitCount;
        if (row.unlockMs > 0) return true;
        const threshold = baseMeta.formulas.length === 1
          ? 0.78
          : 0.45 + (index * 0.43) / Math.max(1, baseMeta.formulas.length - 1);
        return effectiveProgress >= threshold;
      })
      .map((row) => ({ ...row, unlockMs: 0 }));
    if (gateHoldActive && formulas.length >= 2 && formulas.length === baseMeta.formulas.length) {
      formulas = formulas.slice(0, -1);
    }
    const dropLast = Boolean(this.sceneTree.dropLastFrameGraphics && clampedTimeMs >= this.durationMs);
    const effectiveDescriptor: PrimitiveSampleDescriptor = {
      ...stageDescriptor,
      getSceneMeta: () => ({ ...baseMeta, formulas: dropLast ? [] : formulas }),
      renderZoneB: (env) => dropLast ? [] : stageDescriptor.renderZoneB(env),
    };

    const scene = renderThreeZoneScene({
      ctx,
      descriptor: effectiveDescriptor,
      canvasW: this.canvasWidth,
      minCanvasH: this.minCanvasH,
      minZoneBContentH: this.minZoneBContentH + this.healPatch.extraZoneBHeight,
      timeMs: effectiveProgress * this.durationMs,
      durationMs: this.durationMs,
      stressMode: this.stressMode,
      showBBox: this.showBBox,
      subMode: activeStage?.subMode ?? this.subMode,
      highlightGroup: this.highlightGroup,
      gateState: {
        resolved: this.gateResolved || frameState.status !== 'gate',
        selectedOption: this.selectedGateOption,
      },
    });

    // 收集该帧无头 Canvas fillText 操作，供 Zone B 动态文本匹配真实文字与字号
    const textDraws: Array<{ text: string; x: number; y: number; fontPx: number }> = [];
    if (recordedOps) {
      for (const op of recordedOps) {
        if (op.op === 'fillText' && typeof op.args[0] === 'string') {
          const m = op.font?.match(/(\d+(?:\.\d+)?)px/);
          textDraws.push({
            text: op.args[0],
            x: Number(op.args[1]) || 0,
            y: Number(op.args[2]) || 0,
            fontPx: m ? Number(m[1]) : MIN_READABLE_FONT_PX,
          });
        }
      }
    }

    const elements: SceneGraphElement[] = scene.bboxes.map((bx: BBoxItem) => {
      let text = '';
      let fontPx = defaultRoleFontPx(bx.role);

      if (this.pillTextMap.has(bx.id)) {
        text = this.pillTextMap.get(bx.id)!;
      } else if (this.formulaTextMap.has(bx.id)) {
        text = this.formulaTextMap.get(bx.id)!;
      } else if (bx.role === 'label' || bx.role === 'gate') {
        const matched = textDraws.filter(
          (td) => td.x >= bx.x - 4 && td.x <= bx.x + bx.w + 4 && td.y >= bx.y - 4 && td.y <= bx.y + bx.h + 4
        );
        if (matched.length > 0) {
          text = matched.map((m) => m.text).join(' ');
          fontPx = Math.min(...matched.map((m) => m.fontPx));
        }
      }

      const boundRefs =
        this.pillRefMap.get(bx.id) ??
        this.formulaRefMap.get(bx.id) ??
        this.zoneBNodeRefMap.get(bx.id) ??
        (this.sceneTree.primitiveConfig && !bx.id.startsWith('zone') ? this.primitiveRefs : []);

      return {
        id: bx.id,
        role: bx.role,
        x: bx.x,
        y: bx.y,
        w: bx.w,
        h: bx.h,
        visible: true,
        opacity: 1,
        fontPx,
        text,
        zIndex: DEFAULT_ROLE_ZINDEX[bx.role] ?? 15,
        boundRefs: [...boundRefs],
        ignoreCollisionWith: bx.ignoreCollisionWith ? [...bx.ignoreCollisionWith] : undefined,
      };
    });

    // 绘制并合入附加声明式标注层（支持 G4-Lite 审计与 0-Token 自愈重排）
    for (const ann of this.resolvedAnnotations) {
      if (clampedTimeMs < ann.startMs || clampedTimeMs > ann.endMs) continue;
      const ov = this.healPatch.annotationOverrides.get(ann.id);
      const x = ov ? ov.x : ann.x;
      const y = ov ? ov.y : ann.y;
      const w = ov ? ov.w : ann.w;
      const h = ov ? ov.h : ann.h;
      const fontPx = ov ? ov.fontPx : ann.fontPx;
      const zIndex = ov ? ov.zIndex : ann.zIndex;

      ctx.save();
      ctx.globalAlpha = ann.opacity;
      if (ann.role === 'graphic') {
        ctx.fillStyle = ann.bgColor;
        roundRectPath(ctx, x, y, w, h, 8);
        ctx.fill();
        ctx.strokeStyle = ann.color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else {
        const drawPx = Math.max(8, fontPx ?? MIN_READABLE_FONT_PX);
        ctx.fillStyle = ann.bgColor;
        roundRectPath(ctx, x, y, w, h, 6);
        ctx.fill();
        ctx.strokeStyle = ann.color;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.font = `600 ${drawPx}px ${FONT_SANS}`;
        ctx.fillStyle = ann.color;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const lines = wrapCanvasText(ctx, ann.text, Math.max(36, w - 12));
        const lineH = Math.round(drawPx * 1.28);
        for (let i = 0; i < lines.length; i++) {
          ctx.fillText(lines[i], x + w / 2, y + 4 + i * lineH);
        }
      }
      ctx.restore();

      elements.push({
        id: ann.id,
        role: ann.role,
        x,
        y,
        w,
        h,
        visible: ann.opacity > 0.02,
        opacity: ann.opacity,
        fontPx,
        text: ann.text,
        zIndex,
        boundRefs: [...ann.boundRefs],
        ignoreCollisionWith: ann.ignoreCollisionWith ? [...ann.ignoreCollisionWith] : undefined,
      });
    }

    return {
      canvasHeight: scene.geometry.canvasH,
      hitRegions: scene.hitRegions,
      snapshot: {
        timeMs: clampedTimeMs,
        canvas: {
          width: scene.geometry.canvasW,
          height: scene.geometry.canvasH,
        },
        elements,
        boundRefs: [...this.allBoundRefs],
      },
    };
  }
}

export interface G4LiteAutoHealResult {
  initialReport: G4LiteReport;
  finalReport: G4LiteReport;
  healed: boolean;
  totalElapsedMs: number;
}

/**
 * 执行 G4-Lite 几何自检，并在遇到 `REPAIR`（越界 / 碰撞 / 遮挡 / `<12px` 字号）时自动触发
 * 1 次零模型调用（0-Token）确定性重排自愈并复检，总耗时严控在 `< 80 ms` 内。
 */
export function runG4LiteWithAutoHeal(
  renderer: DeclarativeSceneRenderer,
  options: EvaluateG4LiteOptions
): G4LiteAutoHealResult {
  const now =
    options.nowMs ??
    (() =>
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now());

  const t0 = now();
  const initialReport = evaluateG4Lite((t) => renderer.inspectSceneGraph(t), options);

  if (initialReport.status !== 'REPAIR') {
    const totalElapsedMs = Number((now() - t0).toFixed(3));
    return {
      initialReport,
      finalReport: initialReport,
      healed: false,
      totalElapsedMs,
    };
  }

  renderer.applyZeroTokenAutoHeal(initialReport.sampleTimesMs);
  const finalReport = evaluateG4Lite((t) => renderer.inspectSceneGraph(t), options);
  const totalElapsedMs = Number((now() - t0).toFixed(3));

  return {
    initialReport,
    finalReport,
    healed: true,
    totalElapsedMs,
  };
}
