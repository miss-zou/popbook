/**
 * 标准黑板画图工具箱 · 图元演示与压测样例集 E（量与计量 + 统计与概率，orderNo: 26..30）
 *
 * 覆盖 5 大新增图元（共 9 个标准子模式）：
 * - 26 ruler_and_cm2_measure   : broken_ruler（断尺非零起点测量长度） / cm2_grid_sheet（1cm² 透明方格尺铺格测面积）
 * - 27 mass_and_liquid_kit     : spring_scale_kg（克与千克弹簧盘秤称重） / beaker_ml_liter（毫升与升刻度量杯合倒换算）
 * - 28 unit_stair_converter    : length_stair（四级长度阶梯顺跳与小数点右移） / area_mass_stair（面积进率100警示与逆跳）
 * - 29 stat_table_and_pie      : cross_table（复式统计表横纵光带双向验算） / sector_pie（扇形统计图 360° 展开与求部分量）
 * - 30 probability_spinner_bag : spinner_and_bag（不等分三色转盘与透明摸球盒可能性大小排序）
 */

import {
  type BBoxItem,
  type BeakerVolumeTransferConfig,
  type BrokenRulerMeasureConfig,
  type Cm2GridSheetConfig,
  type CrossStatTableConfig,
  type FormulaRowSpec,
  type PrimitiveSampleDescriptorE,
  type ProbabilitySpinnerBagConfig,
  type RenderEnv,
  type SectorPieChartConfig,
  type SpringScaleMeasureConfig,
  type UnitStairConverterConfig,
  clamp,
  renderBeakerVolumeTransfer,
  renderBrokenRulerMeasure,
  renderCm2GridSheet,
  renderCrossStatTable,
  renderProbabilitySpinnerBag,
  renderSectorPieChart,
  renderSpringScaleMeasure,
  renderUnitStairConverter,
} from './primitivesE';
import { resolveSolNumber, resolveSolString, type SolTruthBag } from './solBinding';

interface CaptionSegment {
  t0: number;
  t1: number;
  spoken: string;
  action: string;
}

function pickCaption(segments: readonly CaptionSegment[], timeMs: number): CaptionSegment {
  const tSec = clamp(timeMs, 0, 6000) / 1000;
  for (let i = 0; i < segments.length; i++) {
    if (tSec >= segments[i].t0 && tSec <= segments[i].t1 + 0.005) {
      return segments[i];
    }
  }
  return segments[segments.length - 1];
}

// ============================================================================
// 单源真理实体字典（全部严格采用 $sol.entities.<fieldName> 三段式绑定）
// ============================================================================

export const SAMPLE_SOL_BAGS_E: Record<string, SolTruthBag> = {
  'ruler_and_cm2_measure:broken_ruler': {
    entities: {
      rulerMinCm: 2,
      rulerMaxCm: 8,
      startCm: 2,
      endCm: 7.5,
      fullGrids: 5,
      halfGridCm: 0.5,
      actualLenCm: 5.5,
    },
  },
  'ruler_and_cm2_measure:cm2_grid_sheet': {
    entities: {
      lengthCm: 5,
      widthCm: 3,
      unitTileCm2: 1,
      rowTiles: 5,
      rowCount: 3,
      areaCm2: 15,
    },
  },
  'mass_and_liquid_kit:spring_scale_kg': {
    entities: {
      maxScaleKg: 5,
      minorStepG: 500,
      targetMassKg: 2.5,
      wholeKg: 2,
      wholeKgInG: 2000,
      extraG: 500,
      totalMassG: 2500,
    },
  },
  'mass_and_liquid_kit:beaker_ml_liter': {
    entities: {
      cupAMl: 600,
      cupBMl: 400,
      targetMaxMl: 1000,
      sumMl: 1000,
      totalLiter: 1,
    },
  },
  'unit_stair_converter:length_stair': {
    entities: {
      srcValM: 2.4,
      fromStepIdx: 0,
      toStepIdx: 2,
      hopCount: 2,
      rateFactor: 100,
      dstValCm: 240,
    },
  },
  'unit_stair_converter:area_mass_stair': {
    entities: {
      srcAreaDm2: 350,
      fromStepIdx: 1,
      toStepIdx: 0,
      hopCount: 1,
      areaStepRate: 100,
      dstAreaM2: 3.5,
    },
  },
  'stat_table_and_pie:cross_table': {
    entities: {
      c1Story: 24,
      c1Sci: 18,
      c2Story: 21,
      c2Sci: 17,
      row1Sum: 42,
      row2Sum: 38,
      col1Sum: 45,
      col2Sum: 35,
      grandTotal: 80,
    },
  },
  'stat_table_and_pie:sector_pie': {
    entities: {
      totalStudents: 40,
      pctBasket: 40,
      pctSoccer: 35,
      pctTableTennis: 25,
      fullAngleDeg: 360,
      basketCount: 16,
      soccerCount: 14,
      tableTennisCount: 10,
    },
  },
  'probability_spinner_bag:spinner_and_bag': {
    entities: {
      totalParts: 8,
      redParts: 4,
      yellowParts: 3,
      blueParts: 1,
      redFraction: '1/2',
      yellowFraction: '3/8',
      blueFraction: '1/8',
    },
  },
};

// ============================================================================
// 由 $sol 单源字典派生渲染器配置（供样例渲染与动态数值联动单测共用）
// ============================================================================

export function buildBrokenRulerConfig(
  bag: SolTruthBag,
  stressMode: boolean,
): BrokenRulerMeasureConfig {
  const minTickCm = resolveSolNumber(bag, '$sol.entities.rulerMinCm');
  const maxTickCm = resolveSolNumber(bag, '$sol.entities.rulerMaxCm');
  const startCm = resolveSolNumber(bag, '$sol.entities.startCm');
  const endCm = resolveSolNumber(bag, '$sol.entities.endCm');
  const fullGrids = resolveSolNumber(bag, '$sol.entities.fullGrids');
  const actualLenCm = resolveSolNumber(bag, '$sol.entities.actualLenCm');

  return {
    minTickCm,
    maxTickCm,
    startCm,
    endCm,
    unitLabel: 'cm',
    specimenColor: '#F97316',
    bigArcBadgeText: `${endCm} - ${startCm} = ${actualLenCm}cm`,
    hopVerifyBadgeText: `${fullGrids}格半 = ${actualLenCm}cm`,
    topStatusAt: (tSec) => {
      if (tSec < 1.1) {
        return stressMode
          ? `注意断尺缺 0 刻度！铅笔左端对准 ${startCm}cm，右端对准 ${endCm}cm（切勿误读 ${endCm}cm）`
          : `断尺起点对准 ${startCm}cm，右端对准 ${endCm}cm`;
      }
      if (tSec < 2.9) {
        return stressMode
          ? `方法一（尾减首）：终点 ${endCm}cm - 起点 ${startCm}cm = 实际长 ${actualLenCm}cm`
          : `大弧尾减首：${endCm} - ${startCm} = ${actualLenCm}cm`;
      }
      if (tSec < 5.0) {
        return stressMode
          ? `方法二（逐格跳数）：从 ${startCm}cm 起数 ${fullGrids} 个 1cm 大格再加半格`
          : `逐格跳数验证：${fullGrids} 整格 + 半格`;
      }
      return stressMode
        ? `双法验算一致：${endCm} - ${startCm} = ${fullGrids}格半 = ${actualLenCm}cm（根治直读右端错解）`
        : `验证完成：${fullGrids}格半 = ${actualLenCm}cm`;
    },
    bottomSummaryText: stressMode
      ? `非零起点测量铁律：终点刻度 ${endCm}cm - 起点刻度 ${startCm}cm = ${actualLenCm}cm`
      : `实际长度：${endCm} - ${startCm} = ${actualLenCm}cm`,
  };
}

export function buildCm2GridConfig(
  bag: SolTruthBag,
  stressMode: boolean,
): Cm2GridSheetConfig {
  const cols = resolveSolNumber(bag, '$sol.entities.lengthCm');
  const rows = resolveSolNumber(bag, '$sol.entities.widthCm');
  const areaCm2 = resolveSolNumber(bag, '$sol.entities.areaCm2');

  return {
    cols,
    rows,
    lengthLabel: `长 ${cols}cm`,
    widthLabel: `宽 ${rows}cm`,
    unitSquareText: '1小格=1cm²',
    progressBadgeAt: (lit, total) => `已铺 ${lit}/${total} 格`,
    topStatusAt: (tSec, lit, total) => {
      if (tSec < 1.0) {
        return stressMode
          ? `待测长方形：长 ${cols}cm、宽 ${rows}cm，准备用 1cm² 透明方格尺铺格测量`
          : `长 ${cols}cm × 宽 ${rows}cm 长方形`;
      }
      if (tSec < 2.0) {
        return stressMode
          ? '第一步：左上角摆入 1 块边长 1cm 的标准正方形（面积 = 1cm²）'
          : '① 左上角摆 1 块标准 1cm²';
      }
      if (tSec < 3.5) {
        return stressMode
          ? `第二步：沿着长边排满第 1 行，每行刚好摆 ${cols} 块 1cm² 小方格`
          : `② 排满第 1 行：共 ${cols} 块 1cm²`;
      }
      if (lit < total) {
        return stressMode
          ? `第三步：透明方格尺向下扫满 ${rows} 行，正在铺第 ${lit}/${total} 块`
          : `③ 向下扫满 ${rows} 行（${lit}/${total}）`;
      }
      return stressMode
        ? `铺格完成：每行 ${cols} 块 × ${rows} 行 = ${areaCm2} 个 1cm²，面积为 ${areaCm2}cm²`
        : `铺满 ${rows} 行：${cols} × ${rows} = ${areaCm2}cm²`;
    },
    bottomSummaryText: stressMode
      ? `每行 ${cols} 个 1cm² × 共 ${rows} 行 = 总面积 ${areaCm2} cm²`
      : `长方形面积：${cols} × ${rows} = ${areaCm2} cm²`,
  };
}

export function buildSpringScaleConfig(
  bag: SolTruthBag,
  stressMode: boolean,
): SpringScaleMeasureConfig {
  const maxScaleKg = resolveSolNumber(bag, '$sol.entities.maxScaleKg');
  const targetMassKg = resolveSolNumber(bag, '$sol.entities.targetMassKg');
  const wholeKg = resolveSolNumber(bag, '$sol.entities.wholeKg');
  const wholeKgInG = resolveSolNumber(bag, '$sol.entities.wholeKgInG');
  const extraG = resolveSolNumber(bag, '$sol.entities.extraG');
  const totalMassG = resolveSolNumber(bag, '$sol.entities.totalMassG');

  return {
    maxScaleKg,
    targetMassKg,
    dialUnitText: 'kg',
    readingBadgeText: `读数: ${wholeKg}kg ${extraG}g`,
    kgToGramBadgeText: `${wholeKg}kg = ${wholeKgInG}g`,
    sumGramBadgeText: `${wholeKgInG}+${extraG}=${totalMassG}g`,
    topStatusAt: (tSec) => {
      if (tSec < 1.0) {
        return stressMode
          ? `弹簧盘秤量程 0~${maxScaleKg}kg（每大格中间细分 ${extraG}g 刻度），空秤指 0`
          : `0~${maxScaleKg}kg 盘秤（细分 ${extraG}g 格）`;
      }
      if (tSec < 2.6) {
        return stressMode
          ? `托盘放上物品弹簧下压，红指针顺时针停在 ${wholeKg} 与 ${wholeKg + 1} 正中间（${wholeKg}kg ${extraG}g）`
          : `指针停在 ${wholeKg}kg ${extraG}g（${targetMassKg}kg）`;
      }
      if (tSec < 4.1) {
        return stressMode
          ? `按 1kg = 1000g 换算整千克部分：${wholeKg}kg = ${wholeKgInG}g`
          : `整千克换算：${wholeKg}kg = ${wholeKgInG}g`;
      }
      return stressMode
        ? `合流相加得总质量：${wholeKgInG}g + ${extraG}g = ${totalMassG}g（即 ${targetMassKg}kg）`
        : `${wholeKgInG}g + ${extraG}g = ${totalMassG}g`;
    },
    bottomSummaryText: stressMode
      ? `${wholeKg}kg ${extraG}g = ${wholeKgInG}g + ${extraG}g = ${totalMassG}g（${targetMassKg}kg）`
      : `${wholeKg}kg ${extraG}g = ${totalMassG}g`,
  };
}

export function buildBeakerTransferConfig(
  bag: SolTruthBag,
  stressMode: boolean,
): BeakerVolumeTransferConfig {
  const cupAMl = resolveSolNumber(bag, '$sol.entities.cupAMl');
  const cupBMl = resolveSolNumber(bag, '$sol.entities.cupBMl');
  const targetMaxMl = resolveSolNumber(bag, '$sol.entities.targetMaxMl');
  const totalLiter = resolveSolNumber(bag, '$sol.entities.totalLiter');

  return {
    source1Ml: cupAMl,
    source2Ml: cupBMl,
    targetMaxMl,
    source1Tag: `甲杯 ${cupAMl}mL`,
    source2Tag: `乙杯 ${cupBMl}mL`,
    targetTag: `大杯 ${targetMaxMl}mL`,
    topRedLineBadge: `${targetMaxMl}mL=${totalLiter}L`,
    topStatusAt: (tSec, curMl) => {
      if (tSec < 1.1) {
        return stressMode
          ? `左杯装 ${cupAMl}mL、中杯装 ${cupBMl}mL，准备依次倒入右侧 ${targetMaxMl}mL(1L) 大量杯`
          : `初始：甲 ${cupAMl}mL，乙 ${cupBMl}mL`;
      }
      if (tSec < 2.9) {
        return stressMode
          ? `第一次倾倒：把甲杯 ${cupAMl}mL 蓝色液体注入大杯，当前液面 ${curMl}mL`
          : `① 倒入 ${cupAMl}mL → 大杯 ${curMl}mL`;
      }
      if (tSec < 4.7) {
        return stressMode
          ? `第二次倾倒：再把乙杯 ${cupBMl}mL 注入大杯，液面升向 ${targetMaxMl}mL 红线`
          : `② 再倒 ${cupBMl}mL → 升至 ${curMl}mL`;
      }
      return stressMode
        ? `液面稳稳齐平顶格红线：${cupAMl}mL + ${cupBMl}mL = ${targetMaxMl}mL = ${totalLiter}L！`
        : `满格红线：${targetMaxMl}mL = ${totalLiter}L！`;
    },
    bottomSummaryText: stressMode
      ? `容积合倒换算：${cupAMl}mL + ${cupBMl}mL = ${targetMaxMl}mL = ${totalLiter}L`
      : `${cupAMl}mL + ${cupBMl}mL = ${targetMaxMl}mL = ${totalLiter}L`,
  };
}

export function buildCrossStatTableConfig(
  bag: SolTruthBag,
  stressMode: boolean,
): CrossStatTableConfig {
  const c1Story = resolveSolNumber(bag, '$sol.entities.c1Story');
  const c1Sci = resolveSolNumber(bag, '$sol.entities.c1Sci');
  const c2Story = resolveSolNumber(bag, '$sol.entities.c2Story');
  const c2Sci = resolveSolNumber(bag, '$sol.entities.c2Sci');
  const row1Sum = resolveSolNumber(bag, '$sol.entities.row1Sum');
  const row2Sum = resolveSolNumber(bag, '$sol.entities.row2Sum');
  const col1Sum = resolveSolNumber(bag, '$sol.entities.col1Sum');
  const col2Sum = resolveSolNumber(bag, '$sol.entities.col2Sum');
  const grandTotal = resolveSolNumber(bag, '$sol.entities.grandTotal');

  return {
    cornerHeader: '班\\书',
    colHeaders: ['故事书', '科普书', '合计'],
    rowHeaders: ['一班', '二班', '合计'],
    cells: [
      [c1Story, c1Sci],
      [c2Story, c2Sci],
    ],
    rowSums: [row1Sum, row2Sum],
    colSums: [col1Sum, col2Sum],
    grandTotal,
    topStatusAt: (tSec) => {
      if (tSec < 1.3) {
        return stressMode
          ? `复式统计表逐格填入：一班(${c1Story},${c1Sci})、二班(${c2Story},${c2Sci})`
          : '复式统计表：逐格填入两班图书数';
      }
      if (tSec < 2.9) {
        return stressMode
          ? `横向蓝光扫过算行合计：一班 ${c1Story}+${c1Sci}=${row1Sum}，二班 ${c2Story}+${c2Sci}=${row2Sum}`
          : `横向算行合计：一班 ${row1Sum}，二班 ${row2Sum}`;
      }
      if (tSec < 4.4) {
        return stressMode
          ? `纵向橙光扫过算列合计：故事书 ${c1Story}+${c2Story}=${col1Sum}，科普书 ${c1Sci}+${c2Sci}=${col2Sum}`
          : `纵向算列合计：故事 ${col1Sum}，科普 ${col2Sum}`;
      }
      return stressMode
        ? `右下角总计格双向验算吻合：${row1Sum} + ${row2Sum} = ${col1Sum} + ${col2Sum} = ${grandTotal}！`
        : `双向验算：${row1Sum}+${row2Sum} = ${col1Sum}+${col2Sum} = ${grandTotal}`;
    },
    bottomSummaryText: stressMode
      ? `总计双向验算：行和 ${row1Sum}+${row2Sum} = 列和 ${col1Sum}+${col2Sum} = ${grandTotal}`
      : `${row1Sum} + ${row2Sum} = ${col1Sum} + ${col2Sum} = ${grandTotal}`,
  };
}

export function buildSectorPieConfig(
  bag: SolTruthBag,
  stressMode: boolean,
): SectorPieChartConfig {
  const totalStudents = resolveSolNumber(bag, '$sol.entities.totalStudents');
  const pctBasket = resolveSolNumber(bag, '$sol.entities.pctBasket');
  const pctSoccer = resolveSolNumber(bag, '$sol.entities.pctSoccer');
  const pctTableTennis = resolveSolNumber(bag, '$sol.entities.pctTableTennis');
  const basketCount = resolveSolNumber(bag, '$sol.entities.basketCount');
  const soccerCount = resolveSolNumber(bag, '$sol.entities.soccerCount');
  const tableTennisCount = resolveSolNumber(bag, '$sol.entities.tableTennisCount');

  return {
    totalCount: totalStudents,
    sectors: [
      { label: '篮球', pct: pctBasket, countValue: basketCount, color: '#2563EB', isTarget: true },
      { label: '足球', pct: pctSoccer, countValue: soccerCount, color: '#059669' },
      { label: '乒乓球', pct: pctTableTennis, countValue: tableTennisCount, color: '#EA580C' },
    ],
    angleVerifyText: `总 ${totalStudents}人 · 展开合拢 360°`,
    legendSummaryText: `篮${pctBasket}% · 足${pctSoccer}% · 乒${pctTableTennis}%`,
    derivationCardText: `篮球: ${totalStudents}×${pctBasket}%=${basketCount}人`,
    topStatusAt: (tSec) => {
      if (tSec < 2.2) {
        return stressMode
          ? `全班共 ${totalStudents} 人：篮球 ${pctBasket}%、足球 ${pctSoccer}%、乒乓球 ${pctTableTennis}% 合拢成 360° 整圆`
          : `三扇区展开合拢成整圆 360°（共 ${totalStudents} 人）`;
      }
      if (tSec < 3.4) {
        return stressMode
          ? `高亮弹出篮球 ${pctBasket}% 扇区（圆心角 144°），按扇区占比求部分量`
          : `高亮突出篮球 ${pctBasket}% 扇区`;
      }
      return stressMode
        ? `总数 × 扇区百分比 = 部分人数：${totalStudents} × ${pctBasket}% = ${basketCount} 人！`
        : `扇区占比推导：${totalStudents} × ${pctBasket}% = ${basketCount} 人`;
    },
    bottomSummaryText: stressMode
      ? `篮球 ${totalStudents}×${pctBasket}%=${basketCount}人（足${soccerCount}+乒${tableTennisCount}+篮${basketCount}=${totalStudents}人）`
      : `${totalStudents} × ${pctBasket}% = ${basketCount} 人`,
  };
}

export function buildProbabilitySpinnerBagConfig(
  bag: SolTruthBag,
  stressMode: boolean,
): ProbabilitySpinnerBagConfig {
  const totalParts = resolveSolNumber(bag, '$sol.entities.totalParts');
  const redParts = resolveSolNumber(bag, '$sol.entities.redParts');
  const yellowParts = resolveSolNumber(bag, '$sol.entities.yellowParts');
  const blueParts = resolveSolNumber(bag, '$sol.entities.blueParts');
  const redFraction = resolveSolString(bag, '$sol.entities.redFraction');
  const yellowFraction = resolveSolString(bag, '$sol.entities.yellowFraction');
  const blueFraction = resolveSolString(bag, '$sol.entities.blueFraction');

  return {
    totalParts,
    pointerStopSectorIndex: 0,
    outcomes: [
      {
        id: 'red',
        name: '红',
        parts: redParts,
        fractionText: redFraction,
        rankTag: '最大',
        color: '#DC2626',
        softBg: '#FEF2F2',
        groupKey: 'outcomeHigh',
      },
      {
        id: 'yellow',
        name: '黄',
        parts: yellowParts,
        fractionText: yellowFraction,
        rankTag: '居中',
        color: '#D97706',
        softBg: '#FFFBEB',
        groupKey: 'outcomeMid',
      },
      {
        id: 'blue',
        name: '蓝',
        parts: blueParts,
        fractionText: blueFraction,
        rankTag: '最小',
        color: '#2563EB',
        softBg: '#EFF6FF',
        groupKey: 'outcomeLow',
      },
    ],
    topStatusAt: (tSec) => {
      if (tSec < 1.0) {
        return stressMode
          ? `转盘等分 ${totalParts} 份：红占 ${redFraction}(${redParts}份)、黄占 ${yellowFraction}(${yellowParts}份)、蓝占 ${blueFraction}(${blueParts}份)`
          : `不等分转盘：红${redParts}份 · 黄${yellowParts}份 · 蓝${blueParts}份`;
      }
      if (tSec < 3.2) {
        return stressMode
          ? `转盘指针旋转停驻演示：红色扇区占半圆面积最大，指针最易停在红区`
          : '指针旋转停驻：红区面积最大最易停靠';
      }
      if (tSec < 4.7) {
        return stressMode
          ? `右侧透明摸球盒同步对比：${redParts}红、${yellowParts}黄、${blueParts}蓝条形占比一目了然`
          : `摸球盒对比：${redParts}红 > ${yellowParts}黄 > ${blueParts}蓝`;
      }
      return stressMode
        ? '数量/面积占比决定可能性大小：红(可能性最大) > 黄 > 蓝(最小)！'
        : '红(可能性最大) > 黄 > 蓝(最小)';
    },
    bottomSummaryText: stressMode
      ? `占比 ${redParts}/${totalParts} > ${yellowParts}/${totalParts} > ${blueParts}/${totalParts} ⇒ 红(可能性最大) > 黄 > 蓝(最小)`
      : '红(可能性最大) > 黄 > 蓝(最小)',
  };
}

// ============================================================================
// 26. ruler_and_cm2_measure（长度直尺/断尺 + 面积方格尺测量，orderNo: 26）
// ============================================================================

const SAMPLE_26_RULER_AND_CM2: PrimitiveSampleDescriptorE = {
  id: 'ruler_and_cm2_measure',
  orderNo: 26,
  domain: '量与计量',
  topicsCovered: [
    '厘米与毫米认识',
    '断尺非零起点测量长度',
    '面积概念与1平方厘米认识',
    '透明方格尺铺格测长方形面积',
  ],
  badge: '㉖ 断尺与方格尺测量',
  subtitle: '断尺尾减首 · 1cm²铺格测面积',
  coverageCount: 168,
  subModes: [
    { key: 'broken_ruler', label: '断尺非零起点测长' },
    { key: 'cm2_grid_sheet', label: '1cm²透明方格尺测面积' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'broken_ruler';
    if (mode === 'cm2_grid_sheet') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 1.0,
          spoken: '桌面上有一个长 5 厘米、宽 3 厘米的长方形，它的面积是多少平方厘米？',
          action: 'Cm2Grid.initRectangle(lengthCm=5, widthCm=3)',
        },
        {
          t0: 1.0,
          t1: 2.0,
          spoken: '先在左上角摆上 1 块边长 1 厘米的标准正方形，它的面积就是 1 平方厘米。',
          action: 'Cm2Grid.placeUnitSquare(row=0, col=0, unit="1cm²")',
        },
        {
          t0: 2.0,
          t1: 3.5,
          spoken: '沿着长边向右依次摆满第 1 行，5 厘米正好摆下 5 块 1 平方厘米小方格。',
          action: 'Cm2Grid.fillFirstRow(cols=5)',
        },
        {
          t0: 3.5,
          t1: 6.0,
          spoken: '透明方格尺向下扫满 3 行：每行 5 块乘 3 行，一共 15 平方厘米！',
          action: 'Cm2Grid.sweepAllRows(rows=3, totalCm2=15)',
        },
      ];
      const formulas: FormulaRowSpec[] = [
        {
          unlockMs: 2200,
          prefix: '每行铺:',
          tokens: [
            { text: '5格', color: '#2563EB', group: 'rowCols', pill: true },
            { text: '×' },
            { text: '3行', color: '#EA580C', group: 'rowCount', pill: true },
          ],
        },
        {
          unlockMs: 4800,
          prefix: '总面积:',
          tokens: [
            { text: '5cm', color: '#2563EB', group: 'rowCols', pill: true },
            { text: '×' },
            { text: '3cm', color: '#EA580C', group: 'rowCount', pill: true },
            { text: '=' },
            { text: '15 cm²', color: '#059669', group: 'totalArea', pill: true },
          ],
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：待测长方形纸片的长为 5cm，宽为 3cm', color: '#2563EB' },
              { text: '已知条件②：用边长 1cm（面积 1cm²）的标准透明方格尺铺格测量总面积', color: '#059669' },
            ]
          : [
              { text: '长方形长 5cm', color: '#2563EB' },
              { text: '宽 3cm', color: '#EA580C' },
              { text: '1cm²方格测面积', color: '#059669' },
            ],
        formulas,
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'ruler_and_cm2_measure',
            subMode: 'cm2_grid_sheet',
            lengthCm: '$sol.entities.lengthCm',
            widthCm: '$sol.entities.widthCm',
            unitTileCm2: '$sol.entities.unitTileCm2',
            rowTiles: '$sol.entities.rowTiles',
            rowCount: '$sol.entities.rowCount',
            areaCm2: '$sol.entities.areaCm2',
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
        spoken: '这把断尺左边缺了 0 刻度！铅笔左端对准 2 厘米，右端对准 7.5 厘米。',
        action: 'BrokenRuler.alignEndpoints(minTick=2, start=2, end=7.5)',
      },
      {
        t0: 1.1,
        t1: 2.9,
        spoken: '千万别直接读 7.5！用右端刻度减去起点刻度：7.5 减 2 等于 5.5 厘米。',
        action: 'BrokenRuler.arcSubtract(end=7.5, start=2, span=5.5)',
      },
      {
        t0: 2.9,
        t1: 5.0,
        spoken: '再一格一格跳着数验证：从 2 到 7 共 5 个整厘米大格，再多半格。',
        action: 'BrokenRuler.hopVerify(fullSteps=5, halfStep=0.5)',
      },
      {
        t0: 5.0,
        t1: 6.0,
        spoken: '5 格半就是 5.5 厘米！两种方法完全一致，彻底告别直读右端错解！',
        action: 'BrokenRuler.lockResult(lengthCm=5.5)',
      },
    ];
    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 1200,
        prefix: '尾减首:',
        tokens: [
          { text: '7.5cm', color: '#2563EB', group: 'endTick', pill: true },
          { text: '-' },
          { text: '2cm', color: '#DC2626', group: 'startTick', pill: true },
          { text: '=' },
          { text: '5.5 cm', color: '#059669', group: 'spanLen', pill: true },
        ],
      },
      {
        unlockMs: 4600,
        prefix: '数大格:',
        tokens: [
          { text: '5整格', color: '#059669', group: 'fullGrid', pill: true },
          { text: '+' },
          { text: '0.5格', color: '#EA580C', group: 'halfGrid', pill: true },
          { text: '=' },
          { text: '5.5 cm', color: '#059669', group: 'spanLen', pill: true },
        ],
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：一把左侧缺损从 2cm 起刻度的断尺，铅笔左端严格对准 2cm 刻度线', color: '#DC2626' },
            { text: '已知条件②：铅笔尖右端对准 7.5cm 刻度线，求这支铅笔的实际长度是多少厘米？', color: '#2563EB' },
          ]
        : [
            { text: '断尺 2cm 起刻度', color: '#DC2626' },
            { text: '右端对准 7.5cm', color: '#2563EB' },
            { text: '求铅笔实际长度', color: '#059669' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'ruler_and_cm2_measure',
          subMode: 'broken_ruler',
          rulerMinCm: '$sol.entities.rulerMinCm',
          rulerMaxCm: '$sol.entities.rulerMaxCm',
          startCm: '$sol.entities.startCm',
          endCm: '$sol.entities.endCm',
          fullGrids: '$sol.entities.fullGrids',
          halfGridCm: '$sol.entities.halfGridCm',
          actualLenCm: '$sol.entities.actualLenCm',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'broken_ruler';
    if (mode === 'cm2_grid_sheet') {
      return renderCm2GridSheet(
        env,
        buildCm2GridConfig(SAMPLE_SOL_BAGS_E['ruler_and_cm2_measure:cm2_grid_sheet'], env.stressMode),
      );
    }
    return renderBrokenRulerMeasure(
      env,
      buildBrokenRulerConfig(SAMPLE_SOL_BAGS_E['ruler_and_cm2_measure:broken_ruler'], env.stressMode),
    );
  },
};

// ============================================================================
// 27. mass_and_liquid_kit（质量盘秤 + 容积刻度量杯，orderNo: 27）
// ============================================================================

const SAMPLE_27_MASS_AND_LIQUID: PrimitiveSampleDescriptorE = {
  id: 'mass_and_liquid_kit',
  orderNo: 27,
  domain: '量与计量',
  topicsCovered: [
    '克与千克的认识及换算',
    '弹簧盘秤指针读数(kg与g复合刻度)',
    '升与毫升的认识及换算',
    '刻度量杯合倒容积累加',
  ],
  badge: '㉗ 质量盘秤与刻度量杯',
  subtitle: '盘秤读千克与克 · 量杯合倒1升',
  coverageCount: 154,
  subModes: [
    { key: 'spring_scale_kg', label: '弹簧盘秤 2kg500g' },
    { key: 'beaker_ml_liter', label: '量杯合倒 1000mL=1L' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'spring_scale_kg';
    if (mode === 'beaker_ml_liter') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 1.1,
          spoken: '左边量杯有 600 毫升水，中间量杯有 400 毫升水，右边是 1 升空大量杯。',
          action: 'BeakerKit.initBeakers(src1=600mL, src2=400mL, targetCap=1000mL)',
        },
        {
          t0: 1.1,
          t1: 2.9,
          spoken: '先把左边 600 毫升蓝色液体倒入右侧大量杯，液面平稳升到 600 毫升。',
          action: 'BeakerKit.pourFirst(volume=600mL, targetNow=600mL)',
        },
        {
          t0: 2.9,
          t1: 4.7,
          spoken: '再把中间 400 毫升全部倒进去，600 加 400，液面继续上升到 1000 毫升！',
          action: 'BeakerKit.pourSecond(volume=400mL, targetNow=1000mL)',
        },
        {
          t0: 4.7,
          t1: 6.0,
          spoken: '正好稳稳齐平顶格 1 升红线！1000 毫升就等于 1 升！',
          action: 'BeakerKit.reachRedLine(sumMl=1000, equivLiter=1)',
        },
      ];
      const formulas: FormulaRowSpec[] = [
        {
          unlockMs: 2800,
          prefix: '合倒量:',
          tokens: [
            { text: '600mL', color: '#2563EB', group: 'cupA', pill: true },
            { text: '+' },
            { text: '400mL', color: '#0284C7', group: 'cupB', pill: true },
            { text: '=' },
            { text: '1000mL', color: '#059669', group: 'cupTotal', pill: true },
          ],
        },
        {
          unlockMs: 4700,
          prefix: '升换算:',
          tokens: [
            { text: '1000mL', color: '#059669', group: 'cupTotal', pill: true },
            { text: '=' },
            { text: '1 L', color: '#DC2626', group: 'literLine', pill: true },
          ],
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：甲量杯装有 600mL 蓝色液体，乙量杯装有 400mL 蓝色液体', color: '#2563EB' },
              { text: '已知条件②：将两杯液体全部合倒入 1000mL 大量杯，合起来是多少毫升、合多少升？', color: '#DC2626' },
            ]
          : [
              { text: '甲杯 600mL', color: '#2563EB' },
              { text: '乙杯 400mL', color: '#0284C7' },
              { text: '合倒求多少升', color: '#DC2626' },
            ],
        formulas,
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'mass_and_liquid_kit',
            subMode: 'beaker_ml_liter',
            cupAMl: '$sol.entities.cupAMl',
            cupBMl: '$sol.entities.cupBMl',
            targetMaxMl: '$sol.entities.targetMaxMl',
            sumMl: '$sol.entities.sumMl',
            totalLiter: '$sol.entities.totalLiter',
          },
          null,
          2,
        ),
      };
    }

    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 1.0,
        spoken: '这是一台 0 到 5 千克的弹簧盘秤，每两个整千克数字正中间有 500 克半格线。',
        action: 'SpringScale.initDial(maxKg=5, minorTickG=500)',
      },
      {
        t0: 1.0,
        t1: 2.6,
        spoken: '把物品放上托盘，弹簧下压，红色指针顺时针停在 2 和 3 正中间：2 千克 500 克！',
        action: 'SpringScale.weighTarget(pointerKg=2.5, read="2kg 500g")',
      },
      {
        t0: 2.6,
        t1: 4.2,
        spoken: '因为 1 千克等于 1000 克，所以 2 千克就等于 2000 克。',
        action: 'SpringScale.convertWholeKg(wholeKg=2, grams=2000)',
      },
      {
        t0: 4.2,
        t1: 6.0,
        spoken: '再用 2000 克加上半格的 500 克，一共重 2500 克！',
        action: 'SpringScale.sumGrams(baseG=2000, extraG=500, totalG=2500)',
      },
    ];
    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 2600,
        prefix: '化整克:',
        tokens: [
          { text: '2kg', color: '#2563EB', group: 'kgPart', pill: true },
          { text: '=' },
          { text: '2000g', color: '#2563EB', group: 'kgPart', pill: true },
        ],
      },
      {
        unlockMs: 4400,
        prefix: '总质量:',
        tokens: [
          { text: '2000g', color: '#2563EB', group: 'kgPart', pill: true },
          { text: '+' },
          { text: '500g', color: '#EA580C', group: 'gramPart', pill: true },
          { text: '=' },
          { text: '2500 g', color: '#059669', group: 'totalGram', pill: true },
        ],
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：圆形弹簧盘秤量程 0~5kg，每 1kg 大格平分为 2 个 500g 半格', color: '#2563EB' },
            { text: '已知条件②：放上重物后红色指针停在 2kg 与 3kg 正中间刻度，合多少克？', color: '#059669' },
          ]
        : [
            { text: '0~5kg 弹簧盘秤', color: '#2563EB' },
            { text: '指针停 2kg500g', color: '#DC2626' },
            { text: '换算共多少克', color: '#059669' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'mass_and_liquid_kit',
          subMode: 'spring_scale_kg',
          maxScaleKg: '$sol.entities.maxScaleKg',
          minorStepG: '$sol.entities.minorStepG',
          targetMassKg: '$sol.entities.targetMassKg',
          wholeKg: '$sol.entities.wholeKg',
          wholeKgInG: '$sol.entities.wholeKgInG',
          extraG: '$sol.entities.extraG',
          totalMassG: '$sol.entities.totalMassG',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'spring_scale_kg';
    if (mode === 'beaker_ml_liter') {
      return renderBeakerVolumeTransfer(
        env,
        buildBeakerTransferConfig(SAMPLE_SOL_BAGS_E['mass_and_liquid_kit:beaker_ml_liter'], env.stressMode),
      );
    }
    return renderSpringScaleMeasure(
      env,
      buildSpringScaleConfig(SAMPLE_SOL_BAGS_E['mass_and_liquid_kit:spring_scale_kg'], env.stressMode),
    );
  },
};

// ============================================================================
// 28. unit_stair_converter（进率阶梯跳格与小数点移位，orderNo: 28）
// ============================================================================

const SAMPLE_28_UNIT_STAIR: PrimitiveSampleDescriptorE = {
  id: 'unit_stair_converter',
  orderNo: 28,
  domain: '量与计量',
  topicsCovered: [
    '长度单位阶梯换算(m/dm/cm/mm)',
    '高级单位化低级单位乘进率与小数点右移',
    '面积单位进率100辨析(m²/dm²/cm²)',
    '低级单位化高级单位除以进率与小数点左移',
  ],
  badge: '㉘ 进率阶梯与移小数点',
  subtitle: '顺跳×100右移点 · 面积进率100逆跳',
  coverageCount: 192,
  subModes: [
    { key: 'length_stair', label: '长度阶梯 2.4m=240cm' },
    { key: 'area_mass_stair', label: '面积进率100逆跳 3.5m²' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'length_stair';
    if (mode === 'area_mass_stair') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 1.1,
          spoken: '面积台阶要特别警惕：平方米、平方分米、平方厘米相邻进率是 100，绝不是 10！',
          action: 'UnitStair.initAreaStair(units=["m²","dm²","cm²"], stepRate=100)',
        },
        {
          t0: 1.1,
          t1: 2.9,
          spoken: '把 350 平方分米化成平方米：从低级单位向上逆跳 1 级，必须除以 100！',
          action: 'UnitStair.hopUpward(from="dm²", to="m²", op="÷100")',
        },
        {
          t0: 2.9,
          t1: 4.7,
          spoken: '除以 100，就把 350 末尾的小数点向左连跳 2 位，落在 3 和 5 中间！',
          action: 'UnitStair.shiftDecimalLeft(digits="350", hops=2, landed="3.50")',
        },
        {
          t0: 4.7,
          t1: 6.0,
          spoken: '去掉末尾的 0，350 平方分米等于 3.5 平方米！',
          action: 'UnitStair.simplifyResult(result="3.5 m²")',
        },
      ];
      const formulas: FormulaRowSpec[] = [
        {
          unlockMs: 1200,
          prefix: '面积率:',
          tokens: [
            { text: '1m²', color: '#7C3AED', group: 'areaRate', pill: true },
            { text: '=' },
            { text: '100dm²', color: '#DC2626', group: 'areaRate', pill: true },
          ],
        },
        {
          unlockMs: 4600,
          prefix: '逆跳格:',
          tokens: [
            { text: '350dm²', color: '#2563EB', group: 'srcArea', pill: true },
            { text: '÷' },
            { text: '100', color: '#DC2626', group: 'areaRate', pill: true },
            { text: '=' },
            { text: '3.5 m²', color: '#059669', group: 'dstArea', pill: true },
          ],
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：面积阶梯 m² → dm² → cm² 相邻两级进率均为 100（切勿当成 10！）', color: '#DC2626' },
              { text: '已知条件②：低级单位化高级单位逆向跳格：350 dm² 等于多少 m²？', color: '#7C3AED' },
            ]
          : [
              { text: '面积相邻进率 100', color: '#DC2626' },
              { text: '已知 350 dm²', color: '#2563EB' },
              { text: '逆跳化为 m²', color: '#059669' },
            ],
        formulas,
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'unit_stair_converter',
            subMode: 'area_mass_stair',
            srcAreaDm2: '$sol.entities.srcAreaDm2',
            fromStepIdx: '$sol.entities.fromStepIdx',
            toStepIdx: '$sol.entities.toStepIdx',
            hopCount: '$sol.entities.hopCount',
            areaStepRate: '$sol.entities.areaStepRate',
            dstAreaM2: '$sol.entities.dstAreaM2',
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
        spoken: '画出米、分米、厘米、毫米四级台阶，每相邻两级进率都是 10。',
        action: 'UnitStair.initLengthStair(units=["m","dm","cm","mm"], stepRate=10)',
      },
      {
        t0: 1.1,
        t1: 2.9,
        spoken: '2.4 米等于多少厘米？从米顺台阶向下连跳 2 级到厘米，乘 10 再乘 10 即乘 100！',
        action: 'UnitStair.hopDownward(from="m", to="cm", hops=2, factor=100)',
      },
      {
        t0: 2.9,
        t1: 4.7,
        spoken: '乘 100，就把 2.40 的红色小数点向右连跳 2 个弧线，位数不够补 0！',
        action: 'UnitStair.shiftDecimalRight(digits="240", hops=2)',
      },
      {
        t0: 4.7,
        t1: 6.0,
        spoken: '小数点落到个位右边，稳稳得出 2.4 米等于 240 厘米！',
        action: 'UnitStair.lockResult(result="240 cm")',
      },
    ];
    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 1400,
        prefix: '跨两级:',
        tokens: [
          { text: 'm→dm→cm', color: '#2563EB', group: 'stairHop', pill: true },
          { text: '⇒' },
          { text: '×100', color: '#EA580C', group: 'stairHop', pill: true },
        ],
      },
      {
        unlockMs: 4600,
        prefix: '右移点:',
        tokens: [
          { text: '2.4m', color: '#2563EB', group: 'srcVal', pill: true },
          { text: '×' },
          { text: '100', color: '#EA580C', group: 'stairHop', pill: true },
          { text: '=' },
          { text: '240 cm', color: '#059669', group: 'dstVal', pill: true },
        ],
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：长度单位四级台阶 m → dm → cm → mm（每下一级 ×10，每上一级 ÷10）', color: '#2563EB' },
            { text: '已知条件②：把 2.4 m 换算成 cm，需要顺台阶跳几级、小数点怎样移动？', color: '#EA580C' },
          ]
        : [
            { text: 'm→dm→cm→mm', color: '#2563EB' },
            { text: '每级 ×10 / ÷10', color: '#EA580C' },
            { text: '2.4 m = ? cm', color: '#059669' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'unit_stair_converter',
          subMode: 'length_stair',
          srcValM: '$sol.entities.srcValM',
          fromStepIdx: '$sol.entities.fromStepIdx',
          toStepIdx: '$sol.entities.toStepIdx',
          hopCount: '$sol.entities.hopCount',
          rateFactor: '$sol.entities.rateFactor',
          dstValCm: '$sol.entities.dstValCm',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'length_stair';
    if (mode === 'area_mass_stair') {
      const cfg: UnitStairConverterConfig = {
        units: ['m²', 'dm²', 'cm²'],
        stepRateBadge: '每级 100',
        warningBadge: '警示:进率100(≠10)',
        fromIndex: 1,
        toIndex: 0,
        hopSummaryLabel: '逆跳1级 ÷100',
        digits: ['3', '5', '0'],
        dotFromSlot: 3,
        dotToSlot: 1,
        finalResultBadge: '= 3.5 m²',
        topStatusAt: (tSec) => {
          if (tSec < 1.1) {
            return env.stressMode
              ? '面积台阶警示：m² → dm² → cm² 每相邻两级进率是 100（绝不是 10！）'
              : '面积台阶：每级进率 100（不是 10！）';
          }
          if (tSec < 2.9) {
            return env.stressMode
              ? '低级化高级：从 dm² 逆台阶向上跳 1 级到 m²，要除以进率 100'
              : 'dm² 逆跳 1 级到 m²：÷ 100';
          }
          if (tSec < 4.7) {
            return env.stressMode
              ? '除以 100：把 350. 的红色小数点向左连移 2 位落到 3 和 5 之间'
              : '红色小数点向左移 2 位 → 3.50';
          }
          return env.stressMode
            ? '化简末尾零：350 dm² ÷ 100 = 3.5 m²！'
            : '换算完成：350 dm² = 3.5 m²';
        },
        bottomSummaryText: env.stressMode
          ? '面积进率 100 逆换算：350 dm² ÷ 100 = 3.5 m²'
          : '350 dm² ÷ 100 = 3.5 m²',
      };
      return renderUnitStairConverter(env, cfg);
    }

    const cfg: UnitStairConverterConfig = {
      units: ['m', 'dm', 'cm', 'mm'],
      stepRateBadge: '每级 ×10 / ÷10',
      fromIndex: 0,
      toIndex: 2,
      hopSummaryLabel: '下跳2级 ×100',
      digits: ['2', '4', '0'],
      dotFromSlot: 1,
      dotToSlot: 3,
      finalResultBadge: '= 240 cm',
      topStatusAt: (tSec) => {
        if (tSec < 1.1) {
          return env.stressMode
            ? '长度四级台阶 m → dm → cm → mm（每级 ×10 / ÷10），起点 2.4m'
            : '四级台阶：2.4 m 准备换算为 cm';
        }
        if (tSec < 2.9) {
          return env.stressMode
            ? '从 m 顺台阶向下连跳 2 级到 cm：×10 再 ×10，一共 ×100'
            : '顺台阶向下连跳 2 级：×100';
        }
        if (tSec < 4.7) {
          return env.stressMode
            ? '2.40 的红色小数点向右连跳 2 个弧线，末尾补 0 落位'
            : '红色小数点向右连跳 2 位 → 240.';
        }
        return env.stressMode
          ? '移位完成：2.4 m × 100 = 240 cm！'
          : '换算完成：2.4 m = 240 cm';
      },
      bottomSummaryText: env.stressMode
        ? '顺跳 2 级 ×100 · 小数点右移 2 位：2.4 m = 240 cm'
        : '2.4 m × 100 = 240 cm',
    };
    return renderUnitStairConverter(env, cfg);
  },
};

// ============================================================================
// 29. stat_table_and_pie（复式统计表 + 扇形统计图，orderNo: 29）
// ============================================================================

const SAMPLE_29_STAT_TABLE_AND_PIE: PrimitiveSampleDescriptorE = {
  id: 'stat_table_and_pie',
  orderNo: 29,
  domain: '统计与概率',
  topicsCovered: [
    '复式统计表结构与表头解读',
    '横行合计与纵列合计双向总计验算',
    '扇形统计图百分比与圆心角认识',
    '已知总数与扇形百分比求部分量',
  ],
  badge: '㉙ 复式统计表与扇形图',
  subtitle: '横纵合计双向验算 · 扇形百分比求人数',
  coverageCount: 146,
  subModes: [
    { key: 'cross_table', label: '复式表双向验算=80' },
    { key: 'sector_pie', label: '扇形图 40×40%=16人' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'cross_table';
    if (mode === 'sector_pie') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 2.2,
          spoken: '全班 40 人参加球类活动：篮球 40%、足球 35%、乒乓球 25%，合拢正好是 360 度整圆！',
          action: 'SectorPie.sweepFullCircle(total=40, pcts=[40,35,25], sumDeg=360)',
        },
        {
          t0: 2.2,
          t1: 3.5,
          spoken: '喜欢篮球的有多少人？把蓝色 40% 扇区高亮弹出，按扇区占比求部分量。',
          action: 'SectorPie.explodeTarget(label="篮球", pct=40)',
        },
        {
          t0: 3.5,
          t1: 6.0,
          spoken: '用全班总人数 40 乘 40%，40 乘 0.4 等于 16 人！',
          action: 'SectorPie.derivePart(total=40, pct=0.4, count=16)',
        },
      ];
      const formulas: FormulaRowSpec[] = [
        {
          unlockMs: 2000,
          prefix: '占整圆:',
          tokens: [
            { text: '40%', color: '#2563EB', group: 'targetSector', pill: true },
            { text: '+' },
            { text: '35%', color: '#059669', group: 'otherSector', pill: true },
            { text: '+' },
            { text: '25%', color: '#EA580C', group: 'otherSector', pill: true },
            { text: '=' },
            { text: '100%', color: '#7C3AED', group: 'fullCircle', pill: true },
          ],
        },
        {
          unlockMs: 4200,
          prefix: '求人数:',
          tokens: [
            { text: '40人', color: '#334155', group: 'totalGroup', pill: true },
            { text: '×' },
            { text: '40%', color: '#2563EB', group: 'targetSector', pill: true },
            { text: '=' },
            { text: '16 人', color: '#2563EB', group: 'targetSector', pill: true },
          ],
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：六(1)班共 40 人，扇形统计图中篮球占 40%、足球占 35%、乒乓球占 25%', color: '#2563EB' },
              { text: '已知条件②：整圆对应总人数 100%（360°），求喜欢篮球的有多少人？', color: '#059669' },
            ]
          : [
              { text: '总人数 40 人', color: '#334155' },
              { text: '篮球占 40%', color: '#2563EB' },
              { text: '求篮球人数', color: '#059669' },
            ],
        formulas,
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'stat_table_and_pie',
            subMode: 'sector_pie',
            totalStudents: '$sol.entities.totalStudents',
            pctBasket: '$sol.entities.pctBasket',
            pctSoccer: '$sol.entities.pctSoccer',
            pctTableTennis: '$sol.entities.pctTableTennis',
            fullAngleDeg: '$sol.entities.fullAngleDeg',
            basketCount: '$sol.entities.basketCount',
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
        spoken: '先看复式统计表表头：横向分故事书、科普书，纵向分一班、二班，填入四格数据。',
        action: 'CrossTable.fillCells(r1=[24,18], r2=[21,17])',
      },
      {
        t0: 1.3,
        t1: 2.9,
        spoken: '蓝色光带横向扫过算行合计：一班共 42 本，二班共 38 本。',
        action: 'CrossTable.sweepRows(rowSums=[42, 38])',
      },
      {
        t0: 2.9,
        t1: 4.4,
        spoken: '橙色光带纵向扫过算列合计：故事书共 45 本，科普书共 35 本。',
        action: 'CrossTable.sweepCols(colSums=[45, 35])',
      },
      {
        t0: 4.4,
        t1: 6.0,
        spoken: '看右下角总计格双向验算：42 加 38 等于 80，45 加 35 也等于 80，完全正确！',
        action: 'CrossTable.verifyGrandTotal(rowCheck="42+38=80", colCheck="45+35=80")',
      },
    ];
    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 2600,
        prefix: '横行和:',
        tokens: [
          { text: '42本', color: '#2563EB', group: 'rowSum', pill: true },
          { text: '+' },
          { text: '38本', color: '#2563EB', group: 'rowSum', pill: true },
          { text: '=' },
          { text: '80本', color: '#059669', group: 'grandSum', pill: true },
        ],
      },
      {
        unlockMs: 4500,
        prefix: '纵列验:',
        tokens: [
          { text: '45本', color: '#EA580C', group: 'colSum', pill: true },
          { text: '+' },
          { text: '35本', color: '#EA580C', group: 'colSum', pill: true },
          { text: '=' },
          { text: '80本', color: '#059669', group: 'grandSum', pill: true },
        ],
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：一班捐故事书 24 本、科普书 18 本；二班捐故事书 21 本、科普书 17 本', color: '#2563EB' },
            { text: '已知条件②：完成复式统计表行合计与列合计，并双向验算右下角总计本数', color: '#059669' },
          ]
        : [
            { text: '一班 24 和 18', color: '#2563EB' },
            { text: '二班 21 和 17', color: '#EA580C' },
            { text: '横纵合计双向验算', color: '#059669' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'stat_table_and_pie',
          subMode: 'cross_table',
          c1Story: '$sol.entities.c1Story',
          c1Sci: '$sol.entities.c1Sci',
          c2Story: '$sol.entities.c2Story',
          c2Sci: '$sol.entities.c2Sci',
          row1Sum: '$sol.entities.row1Sum',
          row2Sum: '$sol.entities.row2Sum',
          col1Sum: '$sol.entities.col1Sum',
          col2Sum: '$sol.entities.col2Sum',
          grandTotal: '$sol.entities.grandTotal',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'cross_table';
    if (mode === 'sector_pie') {
      return renderSectorPieChart(
        env,
        buildSectorPieConfig(SAMPLE_SOL_BAGS_E['stat_table_and_pie:sector_pie'], env.stressMode),
      );
    }
    return renderCrossStatTable(
      env,
      buildCrossStatTableConfig(SAMPLE_SOL_BAGS_E['stat_table_and_pie:cross_table'], env.stressMode),
    );
  },
};

// ============================================================================
// 30. probability_spinner_bag（不等分转盘与摸球盒，orderNo: 30）
// ============================================================================

const SAMPLE_30_PROBABILITY_SPINNER_BAG: PrimitiveSampleDescriptorE = {
  id: 'probability_spinner_bag',
  orderNo: 30,
  domain: '统计与概率',
  topicsCovered: [
    '事件发生的确定性与不确定性',
    '不等分转盘面积占比与可能性大小',
    '摸球盒数量多少与可能性大小排序',
  ],
  badge: '㉚ 不等分转盘与摸球盒',
  subtitle: '转盘份数占比 · 摸球可能性排序',
  coverageCount: 118,
  subModes: [{ key: 'spinner_and_bag', label: '不等分转盘与摸球盒' }],
  getSceneMeta(stressMode: boolean) {
    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 1.0,
        spoken: '左边三色转盘平均分成 8 份：红区占 4 份即二分之一，黄区 3 份，蓝区只有 1 份。',
        action: 'ProbKit.initSpinner(totalParts=8, red=4, yellow=3, blue=1)',
      },
      {
        t0: 1.0,
        t1: 3.2,
        spoken: '转动指针！因为红色区域面积占了一大半，指针停在红区的可能性最大！',
        action: 'ProbKit.spinPointer(turns=4, stopAt="red")',
      },
      {
        t0: 3.2,
        t1: 4.7,
        spoken: '右边透明摸球盒同样放着 4 红、3 黄、1 蓝，排成条形一比高下立判。',
        action: 'ProbKit.compareBagBars(balls=[4, 3, 1])',
      },
      {
        t0: 4.7,
        t1: 6.0,
        spoken: '数量越多、面积越大，可能性就越大：红最大，大于黄，大于蓝最小！',
        action: 'ProbKit.lockOrder(order="红(最大) > 黄 > 蓝(最小)")',
      },
    ];
    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 2400,
        prefix: '份数比:',
        tokens: [
          { text: '红 4/8', color: '#DC2626', group: 'outcomeHigh', pill: true },
          { text: '>' },
          { text: '黄 3/8', color: '#D97706', group: 'outcomeMid', pill: true },
          { text: '>' },
          { text: '蓝 1/8', color: '#2563EB', group: 'outcomeLow', pill: true },
        ],
      },
      {
        unlockMs: 4600,
        prefix: '可能性:',
        tokens: [
          { text: '红(最大)', color: '#DC2626', group: 'outcomeHigh', pill: true },
          { text: '>' },
          { text: '黄(居中)', color: '#D97706', group: 'outcomeMid', pill: true },
          { text: '>' },
          { text: '蓝(最小)', color: '#2563EB', group: 'outcomeLow', pill: true },
        ],
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：不等分转盘共 8 等份（红占 1/2=4份、黄占 3/8=3份、蓝占 1/8=1份）', color: '#DC2626' },
            { text: '已知条件②：摸球盒装有 4红、3黄、1蓝，比较指针停靠或摸出各色球的可能性大小', color: '#2563EB' },
          ]
        : [
            { text: '红 1/2(4份)', color: '#DC2626' },
            { text: '黄 3/8(3份)', color: '#D97706' },
            { text: '蓝 1/8(1份)', color: '#2563EB' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'probability_spinner_bag',
          subMode: 'spinner_and_bag',
          totalParts: '$sol.entities.totalParts',
          redParts: '$sol.entities.redParts',
          yellowParts: '$sol.entities.yellowParts',
          blueParts: '$sol.entities.blueParts',
          redFraction: '$sol.entities.redFraction',
          yellowFraction: '$sol.entities.yellowFraction',
          blueFraction: '$sol.entities.blueFraction',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    return renderProbabilitySpinnerBag(
      env,
      buildProbabilitySpinnerBagConfig(
        SAMPLE_SOL_BAGS_E['probability_spinner_bag:spinner_and_bag'],
        env.stressMode,
      ),
    );
  },
};

export const SAMPLES_E: PrimitiveSampleDescriptorE[] = [
  SAMPLE_26_RULER_AND_CM2,
  SAMPLE_27_MASS_AND_LIQUID,
  SAMPLE_28_UNIT_STAIR,
  SAMPLE_29_STAT_TABLE_AND_PIE,
  SAMPLE_30_PROBABILITY_SPINNER_BAG,
];
