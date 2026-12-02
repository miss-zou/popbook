export type PrimitiveId =
  // A + B 首批 14 种基础图元 (orderNo: 1..14)
  | 'object_cluster'             // ① 实物/钱币/点阵组 (A)
  | 'segment_bar'                // ② 对比线段图 (A)
  | 'fraction_pie_grid'          // ③ 等分圆饼/百格网 (A)
  | 'number_line_shape_2d'       // ④ 数轴跳格与平面多边形 (B)
  | 'formula_stack'              // ⑤ 分步变色算式栈 (A)
  | 'interaction_gate'           // ⑥ 课堂互动卡点 (A)
  | 'vertical_calc_grid'         // ⑦ 数位竖式与短除格 (A)
  | 'measure_dial'               // ⑧ 度量表盘与等式天平 (B)
  | 'chart_bar_line'             // ⑨ 统计图表 (B)
  | 'number_bond_tree'           // ⑩ 分合树枝图（凑十/破十/分解） (A)
  | 'relation_graph_venn'        // ⑪ 连线搭配与韦恩圈 (B)
  | 'coord_grid_plane'           // ⑫ 方格坐标、旋转与方向路线 (B)
  | 'matrix_grid_board'          // ⑬ 二维数表滑窗与推理格 (A)
  | 'solid_voxel_3d'             // ⑭ 三维搭积木三视图与立体展开 (B)
  // C 数与代数补齐 5 图元 (orderNo: 15..19)
  | 'place_value_abacus'         // ⑮ 计数器拨珠与四位分级读写 (C)
  | 'vertical_calc_advanced'     // ⑯ 竖式计算进阶三式 (C)
  | 'clever_calc_visualizer'     // ⑰ 简便运算搭桥与面积拼合 (C)
  | 'hundred_grid_percent'       // ⑱ 百格阵三态互化 (C)
  | 'proportion_graph'           // ⑲ 正比例直线与反比例曲线 (C)
  // D 图形与几何补齐 6 图元 (orderNo: 20..25)
  | 'solid_cross_section'        // ⑳ 立体刀切截面与锯木增面 (D)
  | 'protractor_angle'           // ㉑ 半圆量角器测角 (D)
  | 'polygon_area_derive'        // ㉒ 图形作高与割补倍拼推导 (D)
  | 'circle_sector_rect'         // ㉓ 圆面积扇形咬合化曲为直 (D)
  | 'volume_water_displace'      // ㉔ 排水法与圆锥倒水入圆柱 (D)
  | 'symmetry_and_translate'     // ㉕ 轴对称补全与方格平移 (D)
  // E 量与计量 + 统计与概率补齐 5 图元 (orderNo: 26..30)
  | 'ruler_and_cm2_measure'      // ㉖ 断尺测长与平方厘米方格尺 (E)
  | 'mass_and_liquid_kit'        // ㉗ 弹簧盘秤与刻度量杯容积 (E)
  | 'unit_stair_converter'       // ㉘ 进率阶梯与移小数点换算 (E)
  | 'stat_table_and_pie'         // ㉙ 复式统计表与扇形统计图 (E)
  | 'probability_spinner_bag'    // ㉚ 不等分转盘与摸球可能性 (E)
  // F 数学思维补齐 5 图元 (orderNo: 31..35)
  | 'pattern_cycle_gnomon'       // ㉛ 周期余数分组与点阵拐尺规律 (F)
  | 'criteria_Partition_bins'    // ㉜ 多标准分类分拣与守恒 (F)
  | 'interval_boundary_ruler'    // ㉝ 间隔配对与封闭环对比尺 (F)
  | 'dual_motion_track'          // ㉞ 双动点相遇与追及轨迹 (F)
  | 'logic_exclusion_matrix'     // ㉟ 二维真值表排除锁定矩阵 (F)
  // G 北师大特色专项补齐 5 图元 (orderNo: 36..40)
  | 'solid_revolution_3d'        // ㊱ 平面图形绕轴旋转成体 (G)
  | 'ray_sight_occlusion_2d'     // ㊲ 视线仰角盲区与点光源杆影 (G)
  | 'fraction_cross_and_make10'  // ㊳ 分数乘法交叉网格与加法凑十 (G)
  | 'thermometer_and_set_square' // ㊴ 正负温度计跨零与三角尺拼角 (G)
  | 'parallel_gantt_flow';       // ㊵ 并发工序统筹甘特时间流 (G)

export type CurriculumDomain =
  | '数与代数'
  | '图形与几何'
  | '量与计量'
  | '统计与概率'
  | '数学思维';

export interface CanonicalTopicMapping {
  label: string;
  domain: CurriculumDomain;
  primitiveId: PrimitiveId;
  subMode?: string;
}

export interface BBoxItem {
  id: string;
  role: 'pill' | 'graphic' | 'label' | 'formula' | 'zoneBadge' | 'gate';
  x: number;
  y: number;
  w: number;
  h: number;
  ignoreCollisionWith?: string[];
}

export interface ZoneRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RenderEnv {
  ctx: CanvasRenderingContext2D;
  zoneB: ZoneRect;
  timeMs: number;        // 0 .. durationMs (默认 6000ms)
  durationMs: number;
  stressMode: boolean;
  showBBox: boolean;
  subMode?: string;      // 用于同一图元切换代表子模式
  highlightGroup?: string | null;
  gateState?: { resolved: boolean; selectedOption?: number | null };
}

export interface FormulaToken {
  text: string;
  color?: string;
  group?: string;
  pill?: boolean;
}

export interface FormulaRowSpec {
  unlockMs: number;
  prefix: string;
  tokens: FormulaToken[];
}

export interface PrimitiveSampleDescriptor {
  id: PrimitiveId;
  orderNo: number;          // 1..40
  domain: CurriculumDomain;
  topicsCovered: string[];
  badge: string;            // 如 "⑦ 数位竖式格"
  subtitle: string;         // 如 "长除试商落数 · 进退位 · 短除"
  coverageCount: number;    // 对应 3,828 题库覆盖题数
  subModes?: { key: string; label: string }[];
  getSceneMeta: (stressMode: boolean, subMode?: string) => {
    knownPills: { text: string; color: string }[];
    formulas: FormulaRowSpec[];
    spokenCaptionAt: (timeMs: number) => string;
    actionCaptionAt: (timeMs: number) => string;
    sampleDirectorJson: string;
    gateAtMs?: number;
  };
  renderZoneB: (env: RenderEnv) => BBoxItem[];
}

export type SceneMetaSnapshot = ReturnType<PrimitiveSampleDescriptor['getSceneMeta']>;

export interface InteractiveHitRegion {
  id: string;
  role: 'formulaToken' | 'gateOption';
  x: number;
  y: number;
  w: number;
  h: number;
  group?: string;
  optionIndex?: number;
  isCorrectOption?: boolean;
  label?: string;
  color?: string;
}

export interface ThreeZoneGeometry {
  canvasW: number;
  canvasH: number;
  headerBand: number;
  zoneGap: number;
  zoneA: ZoneRect;
  zoneB: ZoneRect;
  zoneBContent: ZoneRect;
  zoneC: ZoneRect;
}

export interface CollisionPair {
  aId: string;
  bId: string;
  aRole: BBoxItem['role'];
  bRole: BBoxItem['role'];
  overlapX: number;
  overlapY: number;
}

export interface OutOfBoundsViolation {
  id: string;
  role: BBoxItem['role'];
  itemRect: ZoneRect;
  containerRect: ZoneRect;
  reason: string;
}

export interface SceneGraphInspection {
  collisionCount: number;
  outOfBoundsCount: number;
  totalBBoxes: number;
  collisions: CollisionPair[];
  outOfBounds: OutOfBoundsViolation[];
}
