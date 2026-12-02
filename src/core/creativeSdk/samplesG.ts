/**
 * 标准黑板画图工具箱 · 北师大教材特色专项样例集 G（orderNo: 36..40）
 *
 * 覆盖最后 5 个代表性单元核心图元（共 9 个可切换子模式）：
 * - 36 solid_revolution_3d        : rect_to_cylinder / tri_to_cone
 * - 37 ray_sight_occlusion_2d     : blind_zone_ray / lamp_shadow_len
 * - 38 fraction_cross_and_make10  : fraction_mul_grid / make_ten_add
 * - 39 thermometer_and_set_square : zero_thermometer / set_square_angles
 * - 40 parallel_gantt_flow        : 并发统筹时间甘特条
 *
 * 所有 $sol 引用均严格遵循三段式 `$sol.entities.<fieldName>` 契约，
 * 所有底层渲染委托给 primitivesG.ts 纯数学确定性渲染函数。
 */

import {
  type BBoxItem,
  type FormulaRowSpec,
  type FractionCrossGridConfig,
  type MakeTenSplitConfig,
  type ParallelGanttConfig,
  type PointLightShadowConfig,
  type PrimitiveSampleDescriptorG,
  type RenderEnv,
  type SetSquareAnglesConfig,
  type SightOcclusionConfig,
  type SignedThermometerConfig,
  type SolidRevolutionConfig,
  clamp,
  renderFractionMulGrid,
  renderMakeTenAdd,
  renderParallelGanttFlow,
  renderPointLightShadow,
  renderSetSquareAngles,
  renderSightOcclusionRays,
  renderSignedThermometer,
  renderSolidRevolution3D,
} from './primitivesG';
import { type SolTruthBag, resolveSolNumber, resolveSolString } from './solBinding';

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
// $sol.entities.* 单源真理字典集（用于绑定校验与动态配置派生）
// ============================================================================

export const SAMPLE_SOL_BAGS_G: Record<string, SolTruthBag> = {
  'solid_revolution_3d:rect_to_cylinder': {
    entities: {
      profileKind: 'rectangle',
      radius: 3,
      height: 5,
      unit: 'cm',
      sweepDeg: 360,
      volumeCoeffPi: 45,
    },
  },
  'solid_revolution_3d:tri_to_cone': {
    entities: {
      profileKind: 'right_triangle',
      radius: 3,
      height: 5,
      unit: 'cm',
      sweepDeg: 360,
      volumeCoeffPi: 15,
    },
  },
  'ray_sight_occlusion_2d:blind_zone_ray': {
    entities: {
      observerStartDist: 10,
      observerEndDist: 4,
      occluderHeight: 3,
      targetHeight: 9,
      angleStartDeg: 14,
      angleEndDeg: 31,
    },
  },
  'ray_sight_occlusion_2d:lamp_shadow_len': {
    entities: {
      sourceHeight: 6,
      rodHeight: 2,
      rodStartDist: 4,
      rodEndDist: 12,
      shadowStartLen: 2,
      shadowEndLen: 6,
    },
  },
  'fraction_cross_and_make10:fraction_mul_grid': {
    entities: {
      numA: 3,
      denA: 4,
      numB: 2,
      denB: 5,
      crossNum: 6,
      crossDen: 20,
      simpNum: 3,
      simpDen: 10,
    },
  },
  'fraction_cross_and_make10:make_ten_add': {
    entities: {
      augend: 9,
      addend: 6,
      splitNear: 1,
      splitRest: 5,
      tenTarget: 10,
      sumTotal: 15,
    },
  },
  'thermometer_and_set_square:zero_thermometer': {
    entities: {
      minScale: -10,
      maxScale: 10,
      highTemp: 5,
      lowTemp: -8,
      diffTemp: 13,
    },
  },
  'thermometer_and_set_square:set_square_angles': {
    entities: {
      angleA: 45,
      angleB: 30,
      sumAngle: 75,
    },
  },
  parallel_gantt_flow: {
    entities: {
      prepMin: 1,
      mainMin: 8,
      subAMin: 2,
      subBMin: 1,
      serialTotalMin: 12,
      parallelTotalMin: 9,
      savedMin: 3,
    },
  },
};

// ============================================================================
// 由 $sol 字典动态派生各图元配置对象
// ============================================================================

export function buildSolidRevolutionConfig(
  bag: SolTruthBag,
  profile: 'rectangle' | 'right_triangle',
): SolidRevolutionConfig {
  const r = resolveSolNumber(bag, '$sol.entities.radius');
  const h = resolveSolNumber(bag, '$sol.entities.height');
  const unit = resolveSolString(bag, '$sol.entities.unit');
  if (profile === 'right_triangle') {
    return {
      profile: 'right_triangle',
      radiusValue: r,
      heightValue: h,
      unitLabel: unit,
      radiusLabel: `r = ${r}${unit}`,
      heightLabel: `h = ${h}${unit}`,
      axisLabel: '竖直轴',
      topBannerInitial: `直角三角形 (底${r}${unit},高${h}${unit}) 贴紧竖轴`,
      topBannerSweeping: (deg) => `绕竖直直角边旋转 ${deg}° · 扫掠包络`,
      topBannerClosed: `360° 闭合圆锥 (r=${r}${unit}, h=${h}${unit})`,
      botBannerText: '直角边贴轴旋转一周扫掠成圆锥体',
    };
  }
  return {
    profile: 'rectangle',
    radiusValue: r,
    heightValue: h,
    unitLabel: unit,
    radiusLabel: `r = ${r}${unit}`,
    heightLabel: `h = ${h}${unit}`,
    axisLabel: '竖直轴',
    topBannerInitial: `长方形 (宽r=${r}${unit},高h=${h}${unit}) 贴紧竖轴`,
    topBannerSweeping: (deg) => `绕竖直轴旋转 ${deg}° · 实时三维扫掠`,
    topBannerClosed: `360° 闭合圆柱 (r=${r}${unit}, h=${h}${unit})`,
    botBannerText: '长方形绕一边旋转一周扫掠成圆柱体',
  };
}

export function buildSightOcclusionConfig(bag: SolTruthBag): SightOcclusionConfig {
  const targetH = resolveSolNumber(bag, '$sol.entities.targetHeight');
  const angleStartDeg = resolveSolNumber(bag, '$sol.entities.angleStartDeg');
  const angleEndDeg = resolveSolNumber(bag, '$sol.entities.angleEndDeg');
  return {
    angleStartDeg,
    angleEndDeg,
    observerLabel: '观察点',
    occluderLabel: '矮墙',
    targetLabel: `高楼(${targetH}m)`,
    blindZoneLabel: '视线盲区',
    initialPrompt: `观察点距矮墙较远，仰角约 ${angleStartDeg}°`,
    movingPrompt: (deg) => `向矮墙平滑移近 · 仰角增至 ${deg}°`,
    finalPrompt: (deg) => `越近仰角越陡 (${deg}°) · 盲区显著扩大`,
    bottomRuleText: '观察点越靠近遮挡物，盲区范围越大',
  };
}

export function buildPointLightShadowConfig(bag: SolTruthBag): PointLightShadowConfig {
  const sourceHeight = resolveSolNumber(bag, '$sol.entities.sourceHeight');
  const rodHeight = resolveSolNumber(bag, '$sol.entities.rodHeight');
  const rodStartDist = resolveSolNumber(bag, '$sol.entities.rodStartDist');
  const rodEndDist = resolveSolNumber(bag, '$sol.entities.rodEndDist');
  const s0 = resolveSolNumber(bag, '$sol.entities.shadowStartLen');
  const s1 = resolveSolNumber(bag, '$sol.entities.shadowEndLen');
  return {
    sourceHeight,
    rodHeight,
    rodStartDist,
    rodEndDist,
    shadowStartLen: s0,
    shadowEndLen: s1,
    lightLabel: '顶部光源',
    rodLabel: '竖杆',
    shadowLabel: '影子',
    unitLabel: '倍',
    initialPrompt: `竖杆靠近光源下方，初始影长 ${s0} 单位`,
    movingPrompt: (v) => `竖杆向右走远 · 影长增至 ${v} 倍`,
    finalPrompt: (v) => `远离光源位置 · 影子拉长至 ${v} 倍 (${s1} 单位)`,
    bottomRuleText: '同一高度竖杆远离点光源，影子逐渐变长',
  };
}

export function buildFractionCrossGridConfig(bag: SolTruthBag): FractionCrossGridConfig {
  const numA = resolveSolNumber(bag, '$sol.entities.numA');
  const denA = resolveSolNumber(bag, '$sol.entities.denA');
  const numB = resolveSolNumber(bag, '$sol.entities.numB');
  const denB = resolveSolNumber(bag, '$sol.entities.denB');
  const crossNum = resolveSolNumber(bag, '$sol.entities.crossNum');
  const crossDen = resolveSolNumber(bag, '$sol.entities.crossDen');
  const simpNum = resolveSolNumber(bag, '$sol.entities.simpNum');
  const simpDen = resolveSolNumber(bag, '$sol.entities.simpDen');
  return {
    numA,
    denA,
    numB,
    denB,
    simplifiedText: `${simpNum}/${simpDen}`,
    colFractionLabel: `${numA}/${denA}`,
    rowFractionLabel: `${numB}/${denB}`,
    overlapPendingLabel: '交集: ?',
    overlapResolvedLabel: `${crossNum}/${crossDen}=${simpNum}/${simpDen}`,
    topBannerInitial: '铺开单位正方形，准备竖分与横分',
    topBannerCols: `先竖分 ${denA} 列并涂蓝 ${numA} 列 (${numA}/${denA})`,
    topBannerRows: `再横分 ${denB} 行并叠涂橙斜纹 ${numB} 行 (${numB}/${denB})`,
    topBannerCross: `双重交集共 ${crossNum}/${crossDen} = ${simpNum}/${simpDen}`,
    botBannerText: `交叉网格直观推导：${numA}/${denA} × ${numB}/${denB} = ${simpNum}/${simpDen}`,
  };
}

export function buildMakeTenSplitConfig(bag: SolTruthBag): MakeTenSplitConfig {
  const augend = resolveSolNumber(bag, '$sol.entities.augend');
  const addend = resolveSolNumber(bag, '$sol.entities.addend');
  const splitNear = resolveSolNumber(bag, '$sol.entities.splitNear');
  const splitRest = resolveSolNumber(bag, '$sol.entities.splitRest');
  const tenTarget = resolveSolNumber(bag, '$sol.entities.tenTarget');
  const sumTotal = resolveSolNumber(bag, '$sol.entities.sumTotal');
  return {
    augend,
    addend,
    splitNear,
    splitRest,
    tenTarget,
    sumTotal,
    topBannerInitial: `看大数 ${augend}，准备拆小数 ${addend}`,
    topBannerSplit: `把 ${addend} 劈出分枝拆成 ${splitNear} 和 ${splitRest}`,
    topBannerMakeTen: `${augend} 补 ${splitNear} 凑满十格阵得 ${tenTarget}`,
    topBannerDone: `${tenTarget} 再合 ${splitRest} 等于 ${sumTotal}`,
    botBannerText: `凑十法：看大数 ${augend}，拆小数 ${addend}，凑成 ${tenTarget} 再加 ${splitRest}`,
  };
}

export function buildSignedThermometerConfig(bag: SolTruthBag): SignedThermometerConfig {
  const minScale = resolveSolNumber(bag, '$sol.entities.minScale');
  const maxScale = resolveSolNumber(bag, '$sol.entities.maxScale');
  const highTemp = resolveSolNumber(bag, '$sol.entities.highTemp');
  const lowTemp = resolveSolNumber(bag, '$sol.entities.lowTemp');
  const diffTemp = resolveSolNumber(bag, '$sol.entities.diffTemp');
  return {
    minScale,
    maxScale,
    highTemp,
    lowTemp,
    diffTemp,
    topBannerInitial: `红色 0℃ 分界：零上 +${highTemp}℃ 与零下 ${lowTemp}℃`,
    topBannerSpan: `跨零双向温差：${highTemp} + ${Math.abs(lowTemp)} = ${diffTemp}℃`,
  };
}

export function buildSetSquareAnglesConfig(bag: SolTruthBag): SetSquareAnglesConfig {
  const angleA = resolveSolNumber(bag, '$sol.entities.angleA');
  const angleB = resolveSolNumber(bag, '$sol.entities.angleB');
  const sumAngle = resolveSolNumber(bag, '$sol.entities.sumAngle');
  return {
    angleA,
    angleB,
    sumAngle,
    topBannerInitial: `准备两把标准三角尺 (${angleA}° 角与 ${angleB}° 角)`,
    topBannerAligning: '平滑靠拢：使两角顶点重合且一条边贴合',
    topBannerCombined: `两角无缝拼接成 ${angleA}°+${angleB}°=${sumAngle}° 组合角`,
    botBannerText: `顶点重合 + 一边贴合 = 特殊组合角 ${sumAngle}°`,
  };
}

export function buildParallelGanttConfig(bag: SolTruthBag): ParallelGanttConfig {
  const prepMin = resolveSolNumber(bag, '$sol.entities.prepMin');
  const mainMin = resolveSolNumber(bag, '$sol.entities.mainMin');
  const subAMin = resolveSolNumber(bag, '$sol.entities.subAMin');
  const subBMin = resolveSolNumber(bag, '$sol.entities.subBMin');
  const serialTotal = resolveSolNumber(bag, '$sol.entities.serialTotalMin');
  const parallelTotal = resolveSolNumber(bag, '$sol.entities.parallelTotalMin');
  return {
    tasks: [
      {
        id: 't-prep',
        label: `前置${prepMin}分`,
        shortLabel: `${prepMin}`,
        duration: prepMin,
        color: '#475569',
        softBg: '#F1F5F9',
        laneRole: 'prep',
        groupKey: 'prep',
      },
      {
        id: 't-main',
        label: `主工序 ${mainMin}分钟`,
        shortLabel: `${mainMin}分`,
        duration: mainMin,
        color: '#2563EB',
        softBg: '#DBEAFE',
        laneRole: 'main',
        groupKey: 'main',
      },
      {
        id: 't-sub-a',
        label: `${subAMin}分`,
        shortLabel: `${subAMin}`,
        duration: subAMin,
        color: '#EA580C',
        softBg: '#FFEDD5',
        laneRole: 'parallel',
        groupKey: 'parallel',
      },
      {
        id: 't-sub-b',
        label: `${subBMin}分`,
        shortLabel: `${subBMin}`,
        duration: subBMin,
        color: '#059669',
        softBg: '#D1FAE5',
        laneRole: 'parallel',
        groupKey: 'parallel',
      },
    ],
    unitLabel: '分钟',
    serialTotal,
    parallelTotal,
    topBannerInitial: `上排串行：逐项顺序执行总耗时 ${serialTotal} 分钟`,
    topBannerMoving: `统筹调优：${subAMin}分与${subBMin}分工序移入${mainMin}分槽并行`,
    topBannerOptimized: `统筹完成：总时间由 ${serialTotal} 分钟缩至 ${parallelTotal} 分钟`,
    botBannerText: `主工序等待期内并发执行辅工序，总用时 = ${prepMin} + ${mainMin} = ${parallelTotal} 分钟`,
  };
}

// ============================================================================
// 36. solid_revolution_3d (orderNo: 36 · 图形与几何)
// ============================================================================

export const SAMPLE_36_SOLID_REVOLUTION_3D: PrimitiveSampleDescriptorG = {
  id: 'solid_revolution_3d',
  orderNo: 36,
  domain: '图形与几何',
  topicsCovered: ['六下·圆柱与圆锥', '长方形绕轴旋转成圆柱', '直角三角形绕轴旋转成圆锥'],
  badge: '36 立体旋转成体',
  subtitle: '长方形→圆柱 · 直角三角形→圆锥',
  coverageCount: 112,
  subModes: [
    { key: 'rect_to_cylinder', label: '长方形绕轴成圆柱' },
    { key: 'tri_to_cone', label: '直角三角形绕轴成圆锥' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'rect_to_cylinder';
    if (mode === 'tri_to_cone') {
      const bag = SAMPLE_SOL_BAGS_G['solid_revolution_3d:tri_to_cone'];
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 0.9,
          spoken: '直角三角形底 r=3cm、高 h=5cm，将竖直直角边紧贴中心旋转轴固定。',
          action: 'Revolution3D.mountProfile(right_triangle, r=3, h=5)',
        },
        {
          t0: 0.9,
          t1: 3.1,
          spoken: '斜边与底边绕竖直轴平滑旋转扫掠，实时生成三维半透明圆锥包络。',
          action: 'Revolution3D.sweep(0deg -> 180deg)',
        },
        {
          t0: 3.1,
          t1: 4.8,
          spoken: '继续旋转跨越背面直至 360°，底边扫出完整圆形底面，斜边扫成圆锥侧面。',
          action: 'Revolution3D.sweep(180deg -> 360deg)',
        },
        {
          t0: 4.8,
          t1: 6.0,
          spoken: '最终闭合成底面半径 r=3cm、高 h=5cm 的标准圆锥体！',
          action: 'Revolution3D.closeSolid(cone, r=3, h=5)',
        },
      ];
      const formulas: FormulaRowSpec[] = [
        {
          unlockMs: 900,
          prefix: '旋转:',
          tokens: [
            { text: '直角三角形绕直角边', color: '#334155' },
            { text: '360°', color: '#7C3AED', group: 'axis', pill: true },
            { text: '→' },
            { text: '圆锥体', color: '#059669', group: 'solid', pill: true },
          ],
        },
        {
          unlockMs: 4200,
          prefix: '体式:',
          tokens: [
            { text: '(1/3)×π×', color: '#334155' },
            { text: '3²', color: '#EA580C', group: 'radius', pill: true },
            { text: '×' },
            { text: '5', color: '#059669', group: 'solid', pill: true },
            { text: '=' },
            { text: '15π cm³', color: '#2563EB', group: 'solid', pill: true },
          ],
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：直角三角形底边长 r=3cm、竖直直角边高 h=5cm', color: '#2563EB' },
              { text: '已知条件②：以竖直直角边为旋转轴连续旋转一周（360°）后形成什么立体图形？', color: '#7C3AED' },
            ]
          : [
              { text: '直角三角形底 r=3', color: '#EA580C' },
              { text: '竖直边高 h=5', color: '#059669' },
              { text: '绕轴旋转 360°', color: '#7C3AED' },
            ],
        formulas,
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'solid_revolution_3d',
            subMode: 'tri_to_cone',
            profile: '$sol.entities.profileKind',
            radius: '$sol.entities.radius',
            height: '$sol.entities.height',
            sweepDeg: '$sol.entities.sweepDeg',
            volumeCoeffPi: '$sol.entities.volumeCoeffPi',
          },
          null,
          2,
        ),
      };
    }

    const bag = SAMPLE_SOL_BAGS_G['solid_revolution_3d:rect_to_cylinder'];
    void bag;
    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 0.9,
        spoken: '先在竖直轴右侧摆出宽 r=3cm、高 h=5cm 的长方形，左边紧贴旋转轴。',
        action: 'Revolution3D.mountProfile(rectangle, r=3, h=5)',
      },
      {
        t0: 0.9,
        t1: 3.1,
        spoken: '长方形绕竖直轴平滑旋转，上下底边同步扫出圆形轨迹，外侧生成曲面包络。',
        action: 'Revolution3D.sweep(0deg -> 180deg)',
      },
      {
        t0: 3.1,
        t1: 4.8,
        spoken: '旋转继续穿过背面回到起点，半透明三维扫掠包络逐步闭合成完整柱面。',
        action: 'Revolution3D.sweep(180deg -> 360deg)',
      },
      {
        t0: 4.8,
        t1: 6.0,
        spoken: '旋转满 360° 完美闭合成底面半径 r=3cm、高 h=5cm 的标准圆柱体！',
        action: 'Revolution3D.closeSolid(cylinder, r=3, h=5)',
      },
    ];
    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 900,
        prefix: '旋转:',
        tokens: [
          { text: '长方形绕轴', color: '#334155' },
          { text: '360°', color: '#7C3AED', group: 'axis', pill: true },
          { text: '→' },
          { text: '圆柱体', color: '#059669', group: 'solid', pill: true },
        ],
      },
      {
        unlockMs: 4200,
        prefix: '体式:',
        tokens: [
          { text: 'π×', color: '#334155' },
          { text: '3²', color: '#EA580C', group: 'radius', pill: true },
          { text: '×' },
          { text: '5', color: '#059669', group: 'solid', pill: true },
          { text: '=' },
          { text: '45π cm³', color: '#2563EB', group: 'solid', pill: true },
        ],
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：竖直旋转轴右侧有一个宽 r=3cm、高 h=5cm 的标准长方形', color: '#2563EB' },
            { text: '已知条件②：长方形绕竖直边连续旋转一周（0°→360°），推演其形成的立体体积。', color: '#7C3AED' },
          ]
        : [
            { text: '长方形宽 r=3', color: '#EA580C' },
            { text: '长方形高 h=5', color: '#059669' },
            { text: '绕竖轴 360°', color: '#7C3AED' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'solid_revolution_3d',
          subMode: 'rect_to_cylinder',
          profile: '$sol.entities.profileKind',
          radius: '$sol.entities.radius',
          height: '$sol.entities.height',
          sweepDeg: '$sol.entities.sweepDeg',
          volumeCoeffPi: '$sol.entities.volumeCoeffPi',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'rect_to_cylinder';
    const bagKey =
      mode === 'tri_to_cone'
        ? 'solid_revolution_3d:tri_to_cone'
        : 'solid_revolution_3d:rect_to_cylinder';
    const profile = mode === 'tri_to_cone' ? 'right_triangle' : 'rectangle';
    return renderSolidRevolution3D(env, buildSolidRevolutionConfig(SAMPLE_SOL_BAGS_G[bagKey], profile));
  },
};

// ============================================================================
// 37. ray_sight_occlusion_2d (orderNo: 37 · 图形与几何)
// ============================================================================

export const SAMPLE_37_RAY_SIGHT_OCCLUSION_2D: PrimitiveSampleDescriptorG = {
  id: 'ray_sight_occlusion_2d',
  orderNo: 37,
  domain: '图形与几何',
  topicsCovered: ['六上·观察物体', '天安门广场/搭积木观察范围', '光影投射与影长变化规律'],
  badge: '37 视线盲区与光影',
  subtitle: '越近盲区越大 · 杆走远影变长',
  coverageCount: 86,
  subModes: [
    { key: 'blind_zone_ray', label: '视线仰角与盲区扩大' },
    { key: 'lamp_shadow_len', label: '固定光源与杆影拉长' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'blind_zone_ray';
    if (mode === 'lamp_shadow_len') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 0.9,
          spoken: '顶部固定点光源高高悬在左侧，下方竖杆站在近处，过杆顶连线投出较短影子。',
          action: 'PointLight.init(rodDist=near, shadow=short)',
        },
        {
          t0: 0.9,
          t1: 3.1,
          spoken: '竖杆从左向右不断走远，连接光源与杆顶的光线斜率越来越平缓。',
          action: 'PointLight.moveRodRight(raySlope -> flatter)',
        },
        {
          t0: 3.1,
          t1: 4.9,
          spoken: '地面投影终点随射线迅速向右延伸，影长对比初始虚线短影明显拉长。',
          action: 'PointLight.extendShadow(ratio -> 3.0x)',
        },
        {
          t0: 4.9,
          t1: 6.0,
          spoken: '结论一目了然：高度不变的竖杆离固定光源越远，地面上的影子就越长！',
          action: 'PointLight.lockConclusion(shadowGrow=true)',
        },
      ];
      const formulas: FormulaRowSpec[] = [
        {
          unlockMs: 1000,
          prefix: '规律:',
          tokens: [
            { text: '竖杆离光源越远', color: '#334155' },
            { text: '光线变平缓', color: '#EA580C', group: 'ray', pill: true },
          ],
        },
        {
          unlockMs: 4300,
          prefix: '影长:',
          tokens: [
            { text: '影子由', color: '#334155' },
            { text: '2单位', color: '#2563EB', group: 'shadow', pill: true },
            { text: '拉长至' },
            { text: '6单位', color: '#059669', group: 'shadow', pill: true },
          ],
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：顶部固定点光源高度不变，下方竖杆高度固定并向右匀速远离', color: '#EA580C' },
              { text: '已知条件②：过光源与杆顶画射线交地面，观察地面投影长度如何动态变化？', color: '#2563EB' },
            ]
          : [
              { text: '顶部固定光源', color: '#EA580C' },
              { text: '竖杆向右走远', color: '#2563EB' },
              { text: '过顶射线投地影', color: '#059669' },
            ],
        formulas,
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'ray_sight_occlusion_2d',
            subMode: 'lamp_shadow_len',
            sourceHeight: '$sol.entities.sourceHeight',
            rodHeight: '$sol.entities.rodHeight',
            rodStartDist: '$sol.entities.rodStartDist',
            rodEndDist: '$sol.entities.rodEndDist',
            shadowStartLen: '$sol.entities.shadowStartLen',
            shadowEndLen: '$sol.entities.shadowEndLen',
          },
          null,
          2,
        ),
      };
    }

    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 0.9,
        spoken: '观察点站在远处，过矮墙顶端的视线仰角较缓，能看到后方高楼的大半部分。',
        action: 'SightRay.init(observer=far, blindZone=small)',
      },
      {
        t0: 0.9,
        t1: 3.1,
        spoken: '观察点向中间矮墙平滑移近，过矮墙顶射向高楼的视线射线仰角明显变陡！',
        action: 'SightRay.moveCloser(elevationAngle -> steeper)',
      },
      {
        t0: 3.1,
        t1: 4.8,
        spoken: '高楼上被遮挡的分界点迅速上移，灰色斜纹阴影盲区正在急剧扩大。',
        action: 'SightRay.expandBlindPolygon(heightRatio -> 86%)',
      },
      {
        t0: 4.8,
        t1: 6.0,
        spoken: '秒懂观察规律：离遮挡矮墙越近，仰角越陡，后方看不见的视线盲区越大！',
        action: 'SightRay.lockRule(closer => largerBlindZone)',
      },
    ];
    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 1000,
        prefix: '仰角:',
        tokens: [
          { text: '移近矮墙时仰角由', color: '#334155' },
          { text: '14°', color: '#2563EB', group: 'ray', pill: true },
          { text: '升至' },
          { text: '31°', color: '#DC2626', group: 'ray', pill: true },
        ],
      },
      {
        unlockMs: 4300,
        prefix: '盲区:',
        tokens: [
          { text: '越靠近遮挡物', color: '#334155' },
          { text: '视线盲区越大', color: '#7C3AED', group: 'blind', pill: true },
        ],
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：观察点从远处沿着水平地面向中间矮墙平滑移近', color: '#2563EB' },
            { text: '已知条件②：连接观察点与矮墙顶端并延长至后方高楼，分析盲区与可见范围变化。', color: '#EA580C' },
          ]
        : [
            { text: '观察点向矮墙移近', color: '#2563EB' },
            { text: '过墙顶射向高楼', color: '#EA580C' },
            { text: '判断盲区变化', color: '#7C3AED' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'ray_sight_occlusion_2d',
          subMode: 'blind_zone_ray',
          observerStartDist: '$sol.entities.observerStartDist',
          observerEndDist: '$sol.entities.observerEndDist',
          occluderHeight: '$sol.entities.occluderHeight',
          targetHeight: '$sol.entities.targetHeight',
          angleStartDeg: '$sol.entities.angleStartDeg',
          angleEndDeg: '$sol.entities.angleEndDeg',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'blind_zone_ray';
    if (mode === 'lamp_shadow_len') {
      return renderPointLightShadow(
        env,
        buildPointLightShadowConfig(SAMPLE_SOL_BAGS_G['ray_sight_occlusion_2d:lamp_shadow_len']),
      );
    }
    return renderSightOcclusionRays(
      env,
      buildSightOcclusionConfig(SAMPLE_SOL_BAGS_G['ray_sight_occlusion_2d:blind_zone_ray']),
    );
  },
};

// ============================================================================
// 38. fraction_cross_and_make10 (orderNo: 38 · 数与代数)
// ============================================================================

export const SAMPLE_38_FRACTION_CROSS_AND_MAKE10: PrimitiveSampleDescriptorG = {
  id: 'fraction_cross_and_make10',
  orderNo: 38,
  domain: '数与代数',
  topicsCovered: ['五下·分数乘法交叉网格', '一上·20以内加法凑十法', '十格阵数形结合'],
  badge: '38 交叉网格与凑十',
  subtitle: '3/4×2/5 交叉格 · 9+6 凑十阵',
  coverageCount: 168,
  subModes: [
    { key: 'fraction_mul_grid', label: '分数乘法交叉网格' },
    { key: 'make_ten_add', label: '加法凑十法与十格阵' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'fraction_mul_grid';
    if (mode === 'make_ten_add') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 0.8,
          spoken: '计算 9+6：左侧列出算式，右侧十格阵里先放好 9 颗蓝珠，盒外留 6 颗橙珠。',
          action: 'MakeTen.init(augend=9, addend=6)',
        },
        {
          t0: 0.8,
          t1: 2.0,
          spoken: '看大数 9、拆小数 6：从 6 劈出分枝，拆成 1 和 5。',
          action: 'MakeTen.splitAddend(6 -> [1, 5])',
        },
        {
          t0: 2.0,
          t1: 3.7,
          spoken: '弯弧将 9 和 1 凑成 10！同时右边 1 颗橙珠飞入十格阵空位刚好满盒。',
          action: 'MakeTen.transferBeadAndArc(9 + 1 -> 10)',
        },
        {
          t0: 3.7,
          t1: 6.0,
          spoken: '满盒的 10 再合上剩下的 5，立刻得出 10 + 5 = 15！',
          action: 'MakeTen.combineFinal(10 + 5 -> 15)',
        },
      ];
      const formulas: FormulaRowSpec[] = [
        {
          unlockMs: 900,
          prefix: '拆数:',
          tokens: [
            { text: '6', color: '#334155', pill: true },
            { text: '拆成' },
            { text: '1', color: '#EA580C', group: 'ten', pill: true },
            { text: '和' },
            { text: '5', color: '#059669', group: 'rest', pill: true },
          ],
        },
        {
          unlockMs: 2800,
          prefix: '凑十:',
          tokens: [
            { text: '9 +' },
            { text: '1', color: '#EA580C', group: 'ten', pill: true },
            { text: '=' },
            { text: '10', color: '#7C3AED', group: 'ten', pill: true },
          ],
        },
        {
          unlockMs: 4300,
          prefix: '结果:',
          tokens: [
            { text: '10', color: '#7C3AED', group: 'ten', pill: true },
            { text: '+' },
            { text: '5', color: '#059669', group: 'rest', pill: true },
            { text: '=' },
            { text: '15', color: '#047857', group: 'rest', pill: true },
          ],
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：需要计算一年级 20 以内进位加法 9 + 6', color: '#2563EB' },
              { text: '已知条件②：使用“看大数、拆小数、凑成十、再相加”结合十格阵推演结果。', color: '#EA580C' },
            ]
          : [
              { text: '算式: 9 + 6', color: '#2563EB' },
              { text: '看大数 9 拆小数 6', color: '#EA580C' },
              { text: '十格阵凑满 10', color: '#7C3AED' },
            ],
        formulas,
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'fraction_cross_and_make10',
            subMode: 'make_ten_add',
            augend: '$sol.entities.augend',
            addend: '$sol.entities.addend',
            splitNear: '$sol.entities.splitNear',
            splitRest: '$sol.entities.splitRest',
            tenTarget: '$sol.entities.tenTarget',
            sumTotal: '$sol.entities.sumTotal',
          },
          null,
          2,
        ),
      };
    }

    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 1.9,
        spoken: '先把单位正方形竖直平均分成 4 列，涂蓝其中 3 列表示 3/4。',
        action: 'FractionGrid.shadeColumns(3/4)',
      },
      {
        t0: 1.9,
        t1: 3.6,
        spoken: '再把正方形横向平均分成 5 行，在前 2 行叠涂橙色斜纹表示取它的 2/5。',
        action: 'FractionGrid.overlayRowsHatch(2/5)',
      },
      {
        t0: 3.6,
        t1: 5.0,
        spoken: '看蓝橙双重交集区域：一共分成 4×5=20 小格，重叠占了 3×2=6 格，即 6/20！',
        action: 'FractionGrid.highlightIntersection(6/20)',
      },
      {
        t0: 5.0,
        t1: 6.0,
        spoken: '分子分母同时约去公因数 2，最简分数结果就是 3/10！',
        action: 'FractionGrid.simplify(6/20 -> 3/10)',
      },
    ];
    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 1800,
        prefix: '交叉:',
        tokens: [
          { text: '3/4', color: '#2563EB', group: 'cols', pill: true },
          { text: '×' },
          { text: '2/5', color: '#EA580C', group: 'rows', pill: true },
          { text: '=' },
          { text: '6/20', color: '#7C3AED', group: 'cross', pill: true },
        ],
      },
      {
        unlockMs: 4400,
        prefix: '化简:',
        tokens: [
          { text: '6/20', color: '#7C3AED', group: 'cross', pill: true },
          { text: '约分 =', color: '#334155' },
          { text: '3/10', color: '#059669', group: 'cross', pill: true },
        ],
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：单位正方形先竖分 4 等份取其中 3 份表示分数 3/4', color: '#2563EB' },
            { text: '已知条件②：再横分 5 等份取 2/5 叠涂交叉，求交集面积占总体的最简分数。', color: '#EA580C' },
          ]
        : [
            { text: '竖分涂蓝 3/4', color: '#2563EB' },
            { text: '横分橙纹 2/5', color: '#EA580C' },
            { text: '求双交集最简分', color: '#7C3AED' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'fraction_cross_and_make10',
          subMode: 'fraction_mul_grid',
          numA: '$sol.entities.numA',
          denA: '$sol.entities.denA',
          numB: '$sol.entities.numB',
          denB: '$sol.entities.denB',
          crossNum: '$sol.entities.crossNum',
          crossDen: '$sol.entities.crossDen',
          simpNum: '$sol.entities.simpNum',
          simpDen: '$sol.entities.simpDen',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'fraction_mul_grid';
    if (mode === 'make_ten_add') {
      return renderMakeTenAdd(
        env,
        buildMakeTenSplitConfig(SAMPLE_SOL_BAGS_G['fraction_cross_and_make10:make_ten_add']),
      );
    }
    return renderFractionMulGrid(
      env,
      buildFractionCrossGridConfig(SAMPLE_SOL_BAGS_G['fraction_cross_and_make10:fraction_mul_grid']),
    );
  },
};

// ============================================================================
// 39. thermometer_and_set_square (orderNo: 39 · 量与计量)
// ============================================================================

export const SAMPLE_39_THERMOMETER_AND_SET_SQUARE: PrimitiveSampleDescriptorG = {
  id: 'thermometer_and_set_square',
  orderNo: 39,
  domain: '量与计量',
  topicsCovered: ['四上·生活中的负数', '正负温度计与跨零温差', '四上·线与角', '标准三角尺拼特殊角'],
  badge: '39 温度计与三角尺',
  subtitle: '跨零温差 13℃ · 拼出 75° 角',
  coverageCount: 104,
  subModes: [
    { key: 'zero_thermometer', label: '正负温度计与跨零温差' },
    { key: 'set_square_angles', label: '三角尺拼 75° 组合角' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'zero_thermometer';
    if (mode === 'set_square_angles') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 1.0,
          spoken: '摆出两把标准三角尺：左边选中 45° 等腰角，右边选中 30° 锐角。',
          action: 'SetSquare.mount(angleA=45deg, angleB=30deg)',
        },
        {
          t0: 1.0,
          t1: 3.4,
          spoken: '两把三角尺平滑靠拢并旋正角度，使两角顶点完全重合且一条斜边严密贴合。',
          action: 'SetSquare.alignVertexAndEdge(45deg, 30deg)',
        },
        {
          t0: 3.4,
          t1: 4.8,
          spoken: '高亮紫色外侧大角弧线，把 45° 与 30° 连续合二为一。',
          action: 'SetSquare.sweepCombinedArc(45deg + 30deg)',
        },
        {
          t0: 4.8,
          t1: 6.0,
          spoken: '拼出标准特殊组合角：45° + 30° = 75°！',
          action: 'SetSquare.lockResult(75deg)',
        },
      ];
      const formulas: FormulaRowSpec[] = [
        {
          unlockMs: 1100,
          prefix: '选角:',
          tokens: [
            { text: '等腰尺', color: '#334155' },
            { text: '45°', color: '#2563EB', group: 'angleA', pill: true },
            { text: '+ 锐角尺' },
            { text: '30°', color: '#EA580C', group: 'angleB', pill: true },
          ],
        },
        {
          unlockMs: 4200,
          prefix: '拼角:',
          tokens: [
            { text: '顶点与一边贴合 =', color: '#334155' },
            { text: '75°', color: '#7C3AED', group: 'sum', pill: true },
          ],
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：提供一副标准三角尺（含 45°-45°-90° 与 30°-60°-90°）', color: '#2563EB' },
              { text: '已知条件②：分别选取 45° 角和 30° 角，将顶点重合且一边贴合，求拼出的组合角。', color: '#EA580C' },
            ]
          : [
              { text: '三角尺 A 选 45°', color: '#2563EB' },
              { text: '三角尺 B 选 30°', color: '#EA580C' },
              { text: '顶点边贴合拼角', color: '#7C3AED' },
            ],
        formulas,
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'thermometer_and_set_square',
            subMode: 'set_square_angles',
            angleA: '$sol.entities.angleA',
            angleB: '$sol.entities.angleB',
            sumAngle: '$sol.entities.sumAngle',
          },
          null,
          2,
        ),
      };
    }

    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 0.9,
        spoken: '先认准温度计中间的红色 0℃ 分界线，它把零上温度和零下温度分成上下两段。',
        action: 'Thermometer.markZeroBoundary(0C)',
      },
      {
        t0: 0.9,
        t1: 3.1,
        spoken: '左管暖红液柱升到零上 +5℃（距 0℃ 有 5 格），右管冰蓝液柱降到零下 -8℃（距 0℃ 有 8 格）。',
        action: 'Thermometer.fillColumns(+5C, -8C)',
      },
      {
        t0: 3.1,
        t1: 4.9,
        spoken: '右侧双向箭头从 0℃ 分别向上延展 5℃、向下延展 8℃，直观标出跨零总跨度。',
        action: 'Thermometer.extendBidirectionalSpan(5 + 8)',
      },
      {
        t0: 4.9,
        t1: 6.0,
        spoken: '跨零温差等于零上格数加零下格数：5 + 8 = 13℃！',
        action: 'Thermometer.resolveDiff(13C)',
      },
    ];
    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 1200,
        prefix: '分段:',
        tokens: [
          { text: '0℃ 以上', color: '#334155' },
          { text: '5℃', color: '#DC2626', group: 'zero', pill: true },
          { text: '· 0℃ 以下' },
          { text: '8℃', color: '#0284C7', group: 'zero', pill: true },
        ],
      },
      {
        unlockMs: 4000,
        prefix: '温差:',
        tokens: [
          { text: '5', color: '#DC2626', group: 'span', pill: true },
          { text: '+' },
          { text: '8', color: '#0284C7', group: 'span', pill: true },
          { text: '=' },
          { text: '13℃', color: '#7C3AED', group: 'span', pill: true },
        ],
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：竖直温度计上红色 0℃ 为分界，白天气温 +5℃，夜间气温 -8℃', color: '#DC2626' },
            { text: '已知条件②：利用温度计刻度与跨零双向箭头，计算这一天的昼夜最大温差。', color: '#0284C7' },
          ]
        : [
            { text: '零上 +5℃ (暖红)', color: '#DC2626' },
            { text: '零下 -8℃ (冰蓝)', color: '#0284C7' },
            { text: '红色 0℃ 分界求差', color: '#7C3AED' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'thermometer_and_set_square',
          subMode: 'zero_thermometer',
          minScale: '$sol.entities.minScale',
          maxScale: '$sol.entities.maxScale',
          highTemp: '$sol.entities.highTemp',
          lowTemp: '$sol.entities.lowTemp',
          diffTemp: '$sol.entities.diffTemp',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'zero_thermometer';
    if (mode === 'set_square_angles') {
      return renderSetSquareAngles(
        env,
        buildSetSquareAnglesConfig(SAMPLE_SOL_BAGS_G['thermometer_and_set_square:set_square_angles']),
      );
    }
    return renderSignedThermometer(
      env,
      buildSignedThermometerConfig(SAMPLE_SOL_BAGS_G['thermometer_and_set_square:zero_thermometer']),
    );
  },
};

// ============================================================================
// 40. parallel_gantt_flow (orderNo: 40 · 数学思维)
// ============================================================================

export const SAMPLE_40_PARALLEL_GANTT_FLOW: PrimitiveSampleDescriptorG = {
  id: 'parallel_gantt_flow',
  orderNo: 40,
  domain: '数学思维',
  topicsCovered: ['四下/数学好玩·优化', '并发工序统筹', '甘特时间轴压缩'],
  badge: '40 并发统筹甘特',
  subtitle: '串行 12 分 → 统筹并行 9 分',
  coverageCount: 74,
  getSceneMeta(stressMode: boolean) {
    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 1.4,
        spoken: '上排把 4 道工序依次串行排开：1+8+2+1 一共需要 12 分钟。',
        action: 'Gantt.drawSerialTrack(1+8+2+1 = 12min)',
      },
      {
        t0: 1.4,
        t1: 3.3,
        spoken: '观察 8 分钟主工序正在运行的等待期：可以把 2 分钟和 1 分钟辅助工序挪进来同时做！',
        action: 'Gantt.slideParallelSubtasks([2min, 1min] -> mainSlot)',
      },
      {
        t0: 3.3,
        t1: 4.5,
        spoken: '两条辅助工序平稳滑入 8 分钟主工序下方并行时间槽，无需额外排队等待。',
        action: 'Gantt.dockSubLane(totalSub=3min <= main=8min)',
      },
      {
        t0: 4.5,
        t1: 6.0,
        spoken: '省下整整 3 分钟！总用时压缩为关键路径 1 + 8 = 9 分钟！',
        action: 'Gantt.highlightSavings(saved=3min, total=9min)',
      },
    ];
    const formulas: FormulaRowSpec[] = [
      {
        unlockMs: 800,
        prefix: '串行:',
        tokens: [
          { text: '1 + 8 + 2 + 1 =' },
          { text: '12分钟', color: '#475569', group: 'main', pill: true },
        ],
      },
      {
        unlockMs: 4100,
        prefix: '统筹:',
        tokens: [
          { text: '1', color: '#475569', group: 'prep', pill: true },
          { text: '+' },
          { text: '8', color: '#2563EB', group: 'main', pill: true },
          { text: '=' },
          { text: '9分钟', color: '#059669', group: 'saved', pill: true },
          { text: '(省' },
          { text: '3分钟', color: '#EA580C', group: 'parallel', pill: true },
          { text: ')' },
        ],
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：完成全套流程需前置准备 1 分钟、主工序运行 8 分钟（可等待）', color: '#2563EB' },
            { text: '已知条件②：另有两道并行辅工序分别需 2 分钟和 1 分钟，统筹安排最少需要几分钟？', color: '#EA580C' },
          ]
        : [
            { text: '前置 1分 · 主工序 8分', color: '#2563EB' },
            { text: '可并行辅工序 2分 + 1分', color: '#EA580C' },
            { text: '统筹最短总时长', color: '#059669' },
          ],
      formulas,
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'parallel_gantt_flow',
          prepMin: '$sol.entities.prepMin',
          mainMin: '$sol.entities.mainMin',
          subAMin: '$sol.entities.subAMin',
          subBMin: '$sol.entities.subBMin',
          serialTotalMin: '$sol.entities.serialTotalMin',
          parallelTotalMin: '$sol.entities.parallelTotalMin',
          savedMin: '$sol.entities.savedMin',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    return renderParallelGanttFlow(
      env,
      buildParallelGanttConfig(SAMPLE_SOL_BAGS_G.parallel_gantt_flow),
    );
  },
};

// ============================================================================
// 统一导出表
// ============================================================================

export const SAMPLES_G: readonly PrimitiveSampleDescriptorG[] = [
  SAMPLE_36_SOLID_REVOLUTION_3D,
  SAMPLE_37_RAY_SIGHT_OCCLUSION_2D,
  SAMPLE_38_FRACTION_CROSS_AND_MAKE10,
  SAMPLE_39_THERMOMETER_AND_SET_SQUARE,
  SAMPLE_40_PARALLEL_GANTT_FLOW,
];

export const SAMPLES_G_BY_ID: Readonly<Record<string, PrimitiveSampleDescriptorG>> =
  SAMPLES_G.reduce(
    (acc, item) => {
      acc[item.id] = item;
      return acc;
    },
    {} as Record<string, PrimitiveSampleDescriptorG>,
  );
