/**
 * Bivvia 黑板画图工具箱（Creative SDK）全量生产出口
 * 汇集：契约类型 + $sol 单源绑定 + 竖屏三区防重叠排版引擎 + 全部 40 种标准图元（A..G · 68 种动态画法）
 * + 5 大课程领域与 39 核心专题权威直达表 + Tier-2 自由 2D/3D 代码画布。
 */

export * from './types';
export * from './solBinding';
export * from './layoutEngine';
export * from './primitivesA';
export {
  detectBBoxCollisions,
  detectOutOfBounds,
  measureTextSafe,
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
  wrapTextLines,
  type BarMeanTransferConfig,
  type BarTransferMove,
  type BipartiteMatchConfig,
  type CompassBearingConfig,
  type CylinderUnrollConfig,
  type DialElapsedConfig,
  type DualLineTrendConfig,
  type EquationBalanceConfig,
  type GridPoint2D,
  type GridRotationConfig,
  type NumberLineJumpConfig,
  type NumberLineTrackSpec,
  type OrthographicView2D,
  type PolygonMergeConfig,
  type VennOverlapConfig,
  type VoxelCoord3D,
  type VoxelThreeViewsConfig,
} from './primitivesB';
export {
  renderCleverCalcVisualizer,
  renderHundredGridPercent,
  renderPlaceValueAbacus,
  renderProportionGraph,
  renderVerticalCalcAdvanced,
  type AbacusColumnSpec,
  type CleverCalcVisualizerConfig,
  type DecimalAlignVerticalConfig,
  type DirectProportionConfig,
  type DistributiveRectConfig,
  type HundredGridPercentConfig,
  type InverseProportionConfig,
  type MulIndentVerticalConfig,
  type PairArchCalcConfig,
  type PlaceValueAbacusConfig,
  type ProportionGraphConfig,
  type SubBorrowVerticalConfig,
  type VerticalCalcAdvancedConfig,
} from './primitivesC';
export {
  computeSectorInterlockGeometry,
  renderAxialSymmetry,
  renderCircleSectorToRect,
  renderConeToCylinderPour,
  renderCuboidCutAddFaces,
  renderCylinderCutsCompare,
  renderGridTranslate,
  renderParallelogramCutDerive,
  renderProtractorAngle,
  renderTriangleDoubleDerive,
  renderWaterDisplacement,
  rotatePoint2D,
  type AxialSymmetryConfig,
  type CircleSectorRectConfig,
  type ConeToCylinderConfig,
  type CutAddFacesConfig,
  type CylinderCutsCompareConfig,
  type GridTranslateConfig,
  type ParallelogramCutConfig,
  type ProtractorAngleConfig,
  type TriangleDoubleConfig,
  type WaterDisplacementConfig,
} from './primitivesD';
export {
  renderBeakerVolumeTransfer,
  renderBrokenRulerMeasure,
  renderCm2GridSheet,
  renderCrossStatTable,
  renderProbabilitySpinnerBag,
  renderSectorPieChart,
  renderSpringScaleMeasure,
  renderUnitStairConverter,
  type BeakerVolumeTransferConfig,
  type BrokenRulerMeasureConfig,
  type Cm2GridSheetConfig,
  type CrossStatTableConfig,
  type OutcomeCategorySpec,
  type PieSectorItem,
  type ProbabilitySpinnerBagConfig,
  type SectorPieChartConfig,
  type SpringScaleMeasureConfig,
  type UnitStairConverterConfig,
} from './primitivesE';
export {
  renderDualTopologyInterval,
  renderDualVectorTrackModel,
  renderExclusionTruthTable,
  renderGnomonLayerMatrix,
  renderIntervalBoundaryModel,
  renderLinearIntervalPairing,
  renderMultiCriteriaPartition,
  renderOppositeConvergenceTrack,
  renderParallelPursuitTrack,
  renderPeriodicAndGnomonPattern,
  renderPeriodicCycleGroup,
  type CrossBeamSpec,
  type DualTopologyIntervalConfig,
  type DualVectorTrackModelConfig,
  type ExclusionTruthTableConfig,
  type GnomonLayerMatrixConfig,
  type GnomonLayerSpec,
  type IntervalBoundaryModelConfig,
  type LinearIntervalPairingConfig,
  type MultiCriteriaPartitionConfig,
  type OppositeConvergenceTrackConfig,
  type ParallelPursuitTrackConfig,
  type PartitionBinSpec,
  type PartitionElementSpec,
  type PartitionFormKind,
  type PeriodicAndGnomonPatternConfig,
  type PeriodicCycleGroupConfig,
  type PeriodicStateStyle,
  type RowAssignmentSummary,
  type TruthCellRule,
} from './primitivesF';
export {
  renderFractionMulGrid,
  renderMakeTenAdd,
  renderParallelGanttFlow,
  renderPointLightShadow,
  renderSetSquareAngles,
  renderSightOcclusionRays,
  renderSignedThermometer,
  renderSolidRevolution3D,
  type FractionCrossGridConfig,
  type GanttTaskSpec,
  type MakeTenSplitConfig,
  type ParallelGanttConfig,
  type PointLightShadowConfig,
  type SetSquareAnglesConfig,
  type SightOcclusionConfig,
  type SignedThermometerConfig,
  type SolidRevolutionConfig,
  type SolidRevolutionProfile,
} from './primitivesG';
export * from './tier2Canvas3D';
export * from './declarativeRenderer';

export { SAMPLE_SOL_BAGS_A, SAMPLES_A, SAMPLES_A_BY_ID } from './samplesA';
export { SAMPLES_B } from './samplesB';
export { SAMPLE_SOL_BAGS_C, SAMPLES_C } from './samplesC';
export { SAMPLES_D } from './samplesD';
export { SAMPLE_SOL_BAGS_E, SAMPLES_E } from './samplesE';
export { SAMPLE_SOL_BAGS_F, SAMPLES_F } from './samplesF';
export { SAMPLE_SOL_BAGS_G, SAMPLES_G } from './samplesG';

import { SAMPLES_A } from './samplesA';
import { SAMPLES_B } from './samplesB';
import { SAMPLES_C } from './samplesC';
import { SAMPLES_D } from './samplesD';
import { SAMPLES_E } from './samplesE';
import { SAMPLES_F } from './samplesF';
import { SAMPLES_G } from './samplesG';
import type {
  CanonicalTopicMapping,
  CurriculumDomain,
  PrimitiveId,
  PrimitiveSampleDescriptor,
} from './types';

/** 全题库覆盖指标常量（40 标准图元 · 69 种动态画法 · 覆盖 3,771 / 3,828 题 = 98.5%） */
export const TOTAL_PRIMITIVE_COUNT = 40;
export const TOTAL_DYNAMIC_VIEW_COUNT = 69;
export const FULL_STANDARD_COVERAGE_COUNT = 3771;
export const TIER2_FREE_CANVAS_REST_COUNT = 57;
export const TIER1_UNIQUE_COVERAGE_COUNT = 3601;
export const TIER1_CROSS_TAG_OVERLAP_COUNT = 86;
export const TIER2_COVERAGE_COUNT = 227;
export const TOTAL_QUESTION_BANK_COUNT = 3828;

export const CURRICULUM_DOMAINS: readonly CurriculumDomain[] = [
  '数与代数',
  '图形与几何',
  '量与计量',
  '统计与概率',
  '数学思维',
];

/** 严格按 orderNo 1..40 升序排列的全量 40 种标准黑板图元描述符表 */
export const ALL_40_PRIMITIVE_SAMPLES: readonly PrimitiveSampleDescriptor[] = [
  ...SAMPLES_A,
  ...SAMPLES_B,
  ...(SAMPLES_C as unknown as readonly PrimitiveSampleDescriptor[]),
  ...(SAMPLES_D as unknown as readonly PrimitiveSampleDescriptor[]),
  ...(SAMPLES_E as unknown as readonly PrimitiveSampleDescriptor[]),
  ...(SAMPLES_F as unknown as readonly PrimitiveSampleDescriptor[]),
  ...(SAMPLES_G as unknown as readonly PrimitiveSampleDescriptor[]),
].sort((a, b) => a.orderNo - b.orderNo);

/** 兼容首批 14 图元测试别名 */
export const ALL_14_PRIMITIVE_SAMPLES: readonly PrimitiveSampleDescriptor[] =
  ALL_40_PRIMITIVE_SAMPLES.slice(0, 14);

export const ALL_40_PRIMITIVES_BY_ID: Readonly<Record<PrimitiveId, PrimitiveSampleDescriptor>> =
  ALL_40_PRIMITIVE_SAMPLES.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<PrimitiveId, PrimitiveSampleDescriptor>
  );

export const ALL_14_PRIMITIVES_BY_ID: Readonly<Record<PrimitiveId, PrimitiveSampleDescriptor>> =
  ALL_40_PRIMITIVES_BY_ID;

/**
 * 负责人钦定的「五大领域 · 39 个核心专题」权威一键直达映射表
 * - 数与代数 (10) | 图形与几何 (10) | 量与计量 (6) | 统计与概率 (6) | 数学思维 (7)
 */
export const CANONICAL_39_TOPICS: readonly CanonicalTopicMapping[] = [
  // 一、数与代数（10 项）
  { domain: '数与代数', label: '整数', primitiveId: 'place_value_abacus' },
  { domain: '数与代数', label: '小数', primitiveId: 'vertical_calc_advanced', subMode: 'decimal_align' },
  { domain: '数与代数', label: '分数', primitiveId: 'fraction_pie_grid' },
  { domain: '数与代数', label: '四则运算', primitiveId: 'number_bond_tree' },
  { domain: '数与代数', label: '竖式计算', primitiveId: 'vertical_calc_grid', subMode: 'long_div' },
  { domain: '数与代数', label: '简便运算', primitiveId: 'clever_calc_visualizer', subMode: 'pair_arch' },
  { domain: '数与代数', label: '方程', primitiveId: 'measure_dial', subMode: 'equation_balance' },
  { domain: '数与代数', label: '比和比例', primitiveId: 'proportion_graph', subMode: 'direct_line' },
  { domain: '数与代数', label: '百分数', primitiveId: 'hundred_grid_percent' },
  { domain: '数与代数', label: '应用题', primitiveId: 'object_cluster', subMode: 'queue_group' },

  // 二、图形与几何（10 项）
  { domain: '图形与几何', label: '平面图形', primitiveId: 'polygon_area_derive', subMode: 'triangle_double' },
  { domain: '图形与几何', label: '立体图形', primitiveId: 'solid_voxel_3d', subMode: 'voxel_3views' },
  { domain: '图形与几何', label: '截面', primitiveId: 'solid_cross_section', subMode: 'cylinder_cuts' },
  { domain: '图形与几何', label: '角', primitiveId: 'protractor_angle', subMode: 'acute_65_measure' },
  { domain: '图形与几何', label: '周长', primitiveId: 'number_line_shape_2d', subMode: 'polygon_merge' },
  { domain: '图形与几何', label: '面积', primitiveId: 'circle_sector_rect', subMode: 'sector_12_interlock' },
  { domain: '图形与几何', label: '体积', primitiveId: 'volume_water_displace', subMode: 'stone_displace' },
  { domain: '图形与几何', label: '位置与方向', primitiveId: 'coord_grid_plane', subMode: 'compass_bearing' },
  { domain: '图形与几何', label: '平移旋转', primitiveId: 'coord_grid_plane', subMode: 'grid_rotate' },
  { domain: '图形与几何', label: '对称', primitiveId: 'symmetry_and_translate', subMode: 'axial_symmetry' },

  // 三、量与计量（6 项）
  { domain: '量与计量', label: '长度', primitiveId: 'ruler_and_cm2_measure', subMode: 'broken_ruler' },
  { domain: '量与计量', label: '面积(计量)', primitiveId: 'ruler_and_cm2_measure', subMode: 'cm2_grid_sheet' },
  { domain: '量与计量', label: '体积(计量)', primitiveId: 'mass_and_liquid_kit', subMode: 'beaker_ml_liter' },
  { domain: '量与计量', label: '质量', primitiveId: 'mass_and_liquid_kit', subMode: 'spring_scale_kg' },
  { domain: '量与计量', label: '时间', primitiveId: 'measure_dial', subMode: 'clock_elapsed' },
  { domain: '量与计量', label: '单位换算', primitiveId: 'unit_stair_converter', subMode: 'length_stair' },

  // 四、统计与概率（6 项）
  { domain: '统计与概率', label: '统计表', primitiveId: 'stat_table_and_pie', subMode: 'cross_table' },
  { domain: '统计与概率', label: '条形图', primitiveId: 'chart_bar_line', subMode: 'bar_average' },
  { domain: '统计与概率', label: '折线图', primitiveId: 'chart_bar_line', subMode: 'line_trend' },
  { domain: '统计与概率', label: '扇形图', primitiveId: 'stat_table_and_pie', subMode: 'sector_pie' },
  { domain: '统计与概率', label: '平均数', primitiveId: 'chart_bar_line', subMode: 'bar_average' },
  { domain: '统计与概率', label: '可能性', primitiveId: 'probability_spinner_bag', subMode: 'spinner_and_bag' },

  // 五、数学思维（7 项）
  { domain: '数学思维', label: '找规律', primitiveId: 'pattern_cycle_gnomon', subMode: 'periodic_group' },
  { domain: '数学思维', label: '分类', primitiveId: 'criteria_Partition_bins' },
  { domain: '数学思维', label: '植树问题', primitiveId: 'interval_boundary_ruler', subMode: 'both_ends' },
  { domain: '数学思维', label: '鸡兔同笼', primitiveId: 'formula_stack' },
  { domain: '数学思维', label: '行程问题', primitiveId: 'dual_motion_track', subMode: 'meet_opposite' },
  { domain: '数学思维', label: '盈亏问题', primitiveId: 'segment_bar', subMode: 'surplus_deficit' },
  { domain: '数学思维', label: '逻辑推理', primitiveId: 'logic_exclusion_matrix' },
];
