/**
 * 标准黑板画图工具箱 · 图元演示与压测样例集 D（图形与几何全补齐 · orderNo: 20..25）
 *
 * 覆盖 6 类图形与几何标准图元（共 10 个子模式）：
 * - ⑳ solid_cross_section    : cylinder_cuts（圆柱横切 vs 竖切） / cut_add_faces（长方体锯木增面 +2截面）
 * - ㉑ protractor_angle       : acute_65_measure（半圆量角器对准顶点量出 65° 锐角）
 * - ㉒ polygon_area_derive    : parallelogram_cut（平行四边形作高剪拼） / triangle_double（三角形旋转180°倍拼）
 * - ㉓ circle_sector_rect     : sector_12_interlock（12等份扇形咬合化曲为直推导圆面积）
 * - ㉔ volume_water_displace  : stone_displace（鱼缸石块排水升水位） / cone_to_cylinder（圆锥倒水3次入圆柱）
 * - ㉕ symmetry_and_translate : axial_symmetry（轴对称等距找点补全） / grid_translate（方格小旗向右平移5格）
 */

import {
  type BBoxItem,
  type RenderEnv,
  clamp,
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
} from './primitivesD';
import type { SolTruthBag } from './solBinding';
import type { FormulaRowSpec } from './types';

export interface PrimitiveSampleDescriptorD {
  id: string;
  orderNo: number;
  domain: '图形与几何';
  topicsCovered: string[];
  badge: string;
  subtitle: string;
  coverageCount: number;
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
// 单源真理实体字典（供导演 JSON 校验与测试验证）
// ============================================================================

export const SAMPLE_SOL_BAGS_D: Record<string, SolTruthBag> = {
  'solid_cross_section:cylinder_cuts': {
    entities: {
      radius: 3,
      diameter: 6,
      height: 8,
      horizontalShape: 'circle',
      verticalShape: 'rectangle',
      horizontalAreaFormula: 'πr²',
      verticalAreaFormula: 'd×h',
    },
  },
  'solid_cross_section:cut_add_faces': {
    entities: {
      cutCount: 1,
      segmentCount: 2,
      addedFaceCount: 2,
      faceWidthCm: 4,
      faceHeightCm: 3,
      singleFaceAreaCm2: 12,
      addedSurfaceAreaCm2: 24,
    },
  },
  'protractor_angle:acute_65_measure': {
    entities: {
      vertex: 'O',
      baseRay: 'OA',
      targetRay: 'OB',
      measureDeg: 65,
      rightAngleDeg: 90,
      angleCategory: '锐角',
    },
  },
  'polygon_area_derive:parallelogram_cut': {
    entities: {
      baseLen: 6,
      heightLen: 4,
      skewLen: 2,
      rectLength: 6,
      rectWidth: 4,
      areaValue: 24,
    },
  },
  'polygon_area_derive:triangle_double': {
    entities: {
      baseLen: 6,
      heightLen: 4,
      rotationDeg: 180,
      parallelogramArea: 24,
      triangleArea: 12,
    },
  },
  'circle_sector_rect:sector_12_interlock': {
    entities: {
      sectorCount: 12,
      halfSectorCount: 6,
      rectLengthExpr: 'πr',
      rectWidthExpr: 'r',
      circleAreaExpr: 'πr²',
    },
  },
  'volume_water_displace:stone_displace': {
    entities: {
      tankLengthCm: 10,
      tankWidthCm: 8,
      tankHeightCm: 10,
      initialDepthCm: 5,
      finalDepthCm: 7,
      deltaDepthCm: 2,
      stoneVolumeCm3: 160,
    },
  },
  'volume_water_displace:cone_to_cylinder': {
    entities: {
      pourCount: 3,
      stepFraction: '1/3',
      fullFraction: '3/3',
      volumeRatioText: '1/3',
    },
  },
  'symmetry_and_translate:axial_symmetry': {
    entities: {
      axisCol: 5,
      sampleLeftDistGrids: 3,
      sampleRightDistGrids: 3,
      symmetricVertexCount: 5,
    },
  },
  'symmetry_and_translate:grid_translate': {
    entities: {
      shiftRightGrids: 5,
      gapTrapGrids: 3,
      originCol: 1,
      targetCol: 6,
    },
  },
};

// ============================================================================
// ⑳ solid_cross_section (orderNo: 20 · 立体刀切截面与锯木增面)
// ============================================================================

const SAMPLE_20_SOLID_CROSS_SECTION: PrimitiveSampleDescriptorD = {
  id: 'solid_cross_section',
  orderNo: 20,
  domain: '图形与几何',
  topicsCovered: ['立体图形截面', '圆柱横切与竖切', '切割增加表面积', '锯木头分段问题'],
  badge: '⑳ 立体截面与增面',
  subtitle: '横切竖切对比 · 锯木 +2 截面',
  coverageCount: 286,
  subModes: [
    { key: 'cylinder_cuts', label: '圆柱横切 vs 竖切' },
    { key: 'cut_add_faces', label: '长方体锯木增面' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'cylinder_cuts';
    if (mode === 'cut_add_faces') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 0.9,
          spoken: '摆出一根宽 4cm、高 3cm 的长方体木料，准备从正中间垂直锯一刀。',
          action: 'CuboidCut.initWood(width=4cm, height=3cm, cuts=1)',
        },
        {
          t0: 0.9,
          t1: 2.1,
          spoken: '红色锯线沿着中线垂直下切，只锯了 1 刀，木料就被分成了 2 段！',
          action: 'CuboidCut.sliceVertical(cutX=0.5, segments=2)',
        },
        {
          t0: 2.1,
          t1: 4.0,
          spoken: '向两侧拉开后看中间：左段露出了鲜橙色+截面①，右段露出了完全相同的+截面②！',
          action: 'CuboidCut.revealFaces(faces=["+截面①", "+截面②"], addedCount=2)',
        },
        {
          t0: 4.0,
          t1: 6.0,
          spoken: '每锯 1 刀就多出 2 个截面：表面积一共增加 2×(4×3)=24 cm²！',
          action: 'CuboidCut.sumAddedArea(single=12, addedCount=2, total=24)',
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：一根长方体木料的横截面宽 4cm、高 3cm，从中间垂直锯 1 刀分成 2 段', color: '#EA580C' },
              { text: '已知条件②：求锯开后左右两段总表面积比原来增加了多少平方厘米？', color: '#059669' },
            ]
          : [
              { text: '长方体木料横截面 4×3cm', color: '#EA580C' },
              { text: '中间锯 1 刀分 2 段', color: '#DC2626' },
              { text: '求增加的表面积', color: '#059669' },
            ],
        formulas: [
          {
            unlockMs: 2200,
            prefix: '新增面数:',
            tokens: [
              { text: '1刀', color: '#DC2626', group: 'newFaces', pill: true },
              { text: '→ 分' },
              { text: '2段', color: '#EA580C', group: 'newFaces', pill: true },
              { text: '→ 多' },
              { text: '2个截面', color: '#EA580C', group: 'newFaces', pill: true },
            ],
          },
          {
            unlockMs: 4200,
            prefix: '增面面积:',
            tokens: [
              { text: '2', color: '#EA580C', group: 'newFaces', pill: true },
              { text: '× (' },
              { text: '4×3', color: '#2563EB', pill: true },
              { text: ') =' },
              { text: '24 cm²', color: '#059669', group: 'newFaces', pill: true },
            ],
          },
        ],
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'solid_cross_section',
            subMode: 'cut_add_faces',
            cutCount: '$sol.entities.cutCount',
            segmentCount: '$sol.entities.segmentCount',
            addedFaceCount: '$sol.entities.addedFaceCount',
            faceDimsCm: ['$sol.entities.faceWidthCm', '$sol.entities.faceHeightCm'],
            addedSurfaceAreaCm2: '$sol.entities.addedSurfaceAreaCm2',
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
        spoken: '左右并排两个完全相同的 3D 圆柱（半径 r、直径 d、高 h），分别沿不同方向切开。',
        action: 'CylinderCuts.initPair(r=3, d=6, h=8)',
      },
      {
        t0: 0.9,
        t1: 2.1,
        spoken: '左边水平激光刀平行底面横切，右边竖直激光刀沿底面直径纵切！',
        action: 'CylinderCuts.laserSlice(left="horizontal", right="vertical_diameter")',
      },
      {
        t0: 2.1,
        t1: 4.1,
        spoken: '上下微张抽出蓝色圆形截面（S=πr²）；左右微张抽出橙色长方形截面（宽=d, 高=h）！',
        action: 'CylinderCuts.extractSections(left="circle", right="rectangle")',
      },
      {
        t0: 4.1,
        t1: 6.0,
        spoken: '切法不同截面完全不同：横切看底面圆，沿直径竖切看宽 d、高 h 的长方形！',
        action: 'CylinderCuts.compareSummary(leftArea="pi*r^2", rightArea="d*h")',
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：两个相同的圆柱（底面半径 r、直径 d=2r、高 h）分别进行横切与沿底面直径竖切', color: '#2563EB' },
            { text: '已知条件②：对比两种不同切法新露出的截面形状、边长参数与面积计算公式', color: '#EA580C' },
          ]
        : [
            { text: '圆柱横切（平行底面）', color: '#2563EB' },
            { text: '圆柱竖切（沿直径）', color: '#EA580C' },
            { text: '对比截面形状', color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 2400,
          prefix: '横切截面:',
          tokens: [
            { text: '圆形', color: '#2563EB', group: 'horizCut', pill: true },
            { text: '→' },
            { text: 'S = πr²', color: '#2563EB', group: 'horizCut', pill: true },
          ],
        },
        {
          unlockMs: 3600,
          prefix: '竖切截面:',
          tokens: [
            { text: '长方形', color: '#EA580C', group: 'vertCut', pill: true },
            { text: '→' },
            { text: 'S = d×h', color: '#EA580C', group: 'vertCut', pill: true },
          ],
        },
      ],
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'solid_cross_section',
          subMode: 'cylinder_cuts',
          radius: '$sol.entities.radius',
          diameter: '$sol.entities.diameter',
          height: '$sol.entities.height',
          horizontalSection: '$sol.entities.horizontalAreaFormula',
          verticalSection: '$sol.entities.verticalAreaFormula',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'cylinder_cuts';
    if (mode === 'cut_add_faces') {
      return renderCuboidCutAddFaces(env, {
        sectionLabelOne: '+截面①',
        sectionLabelTwo: '+截面②',
        dimensionTag: '截面 4×3cm',
        cutCountLabel: '锯 1 刀 → 分 2 段',
        topStatusAt: (tSec) => {
          if (tSec < 0.9) {
            return env.stressMode
              ? '长方体木料截面宽 4cm、高 3cm，准备从中间垂直锯开'
              : '长方体木料（截面 4×3cm）';
          }
          if (tSec < 2.2) {
            return env.stressMode
              ? '沿中线垂直锯 1 刀，完整长方体被切分成左右 2 段'
              : '① 中线垂直锯 1 刀分 2 段';
          }
          if (tSec < 4.1) {
            return env.stressMode
              ? '向两侧拉开后，中间新露出左右两片相同的鲜橙色截面'
              : '② 拉开露出 +截面① 与 +截面②';
          }
          return env.stressMode
            ? '锯 1 刀增加 2 个截面：表面积共增加 2×(4×3) = 24cm²'
            : '③ 锯 1 刀多 2 个面：+24cm²';
        },
        bottomSummaryText: env.stressMode
          ? '规律：锯 1 刀分 2 段 → 表面积多出 2 个相同截面 = 24cm²'
          : '锯1刀分2段 → +2个截面 = 24cm²',
      });
    }

    return renderCylinderCutsCompare(env, {
      leftPanelTitle: '横切（平行底面）',
      rightPanelTitle: '竖切（沿直径）',
      leftSectionFormula: '截面=圆 S=πr²',
      rightSectionFormula: '截面=长方形 d×h',
      radiusTag: 'r',
      diameterTag: 'd',
      heightTag: 'h',
      topStatusAt: (tSec) => {
        if (tSec < 0.9) {
          return env.stressMode
            ? '对比同一规格 3D 圆柱：左准备横切，右准备沿底面直径竖切'
            : '同一圆柱：左横切 vs 右竖切';
        }
        if (tSec < 2.1) {
          return env.stressMode
            ? '激光刀同步切入：左平行底面横切，右沿底面直径竖直切开'
            : '① 激光刀同步横切与竖切';
        }
        if (tSec < 4.1) {
          return env.stressMode
            ? '切开微张抽出真实截面：左为正圆(半径r)，右为长方形(宽d高h)'
            : '② 抽出截面：左圆形 vs 右长方形';
        }
        return env.stressMode
          ? '结论：横切截面 S=πr²，沿直径竖切截面宽=d、高=h'
          : '③ 横切 S=πr² · 竖切 S=d×h';
      },
      bottomSummaryText: env.stressMode
        ? '切面形状规律：横切平行底面得圆(πr²)，竖切沿直径得长方形(d×h)'
        : '横切=圆形(πr²) · 竖切=长方形(d×h)',
    });
  },
};

// ============================================================================
// ㉑ protractor_angle (orderNo: 21 · 半圆量角器对准顶点量角与角分类)
// ============================================================================

const SAMPLE_21_PROTRACTOR_ANGLE: PrimitiveSampleDescriptorD = {
  id: 'protractor_angle',
  orderNo: 21,
  domain: '图形与几何',
  topicsCovered: ['角的度量', '半圆量角器使用', '点对点线对边口诀', '锐角直角钝角分类'],
  badge: '㉑ 半圆量角器',
  subtitle: '点对顶点线对边 · 读数分类',
  coverageCount: 245,
  subModes: [{ key: 'acute_65_measure', label: '量角器测 ∠AOB=65°' }],
  getSceneMeta(stressMode: boolean) {
    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 0.8,
        spoken: '先画出待测角 ∠AOB，底边 OA 水平向右，另一条边 OB 向右上方张开。',
        action: 'Protractor.drawAngle(vertex="O", baseRay="OA", targetDeg=65)',
      },
      {
        t0: 0.8,
        t1: 2.6,
        spoken: '半透明 180° 量角器从上方平移落位：中心点对准顶点 O，0° 刻度线严格对齐 OA！',
        action: 'Protractor.alignCenterAndZero(center="O", zeroLine="OA")',
      },
      {
        t0: 2.6,
        t1: 4.4,
        spoken: '从 0° 刻度线出发沿逆时针扫出彩色扇形弧，稳稳停在 65° 刻度线上！',
        action: 'Protractor.sweepSector(fromDeg=0, toDeg=65)',
      },
      {
        t0: 4.4,
        t1: 6.0,
        spoken: '放大读数 ∠AOB = 65°，它明显小于 90° 竖直虚线，所以这是一个锐角！',
        action: 'Protractor.classifyAngle(deg=65, category="锐角 (<90°)")',
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：待测角 ∠AOB 的底边 OA 水平向右，用半圆量角器测量它的度数', color: '#0284C7' },
            { text: '已知条件②：遵循“中心对顶点 O、0° 刻度线对齐 OA”读数并判断角的分类', color: '#059669' },
          ]
        : [
            { text: '待测角 ∠AOB', color: '#0284C7' },
            { text: '中心对 O · 0°对 OA', color: '#EA580C' },
            { text: '量出度数并分类', color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 2700,
          prefix: '量角读数:',
          tokens: [
            { text: '∠AOB =', color: '#334155' },
            { text: '65°', color: '#EA580C', group: 'degree', pill: true },
          ],
        },
        {
          unlockMs: 4400,
          prefix: '角的分类:',
          tokens: [
            { text: '65°', color: '#EA580C', group: 'degree', pill: true },
            { text: '< 90° →' },
            { text: '锐角', color: '#059669', group: 'angleType', pill: true },
          ],
        },
      ],
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'protractor_angle',
          subMode: 'acute_65_measure',
          vertex: '$sol.entities.vertex',
          baseRay: '$sol.entities.baseRay',
          targetRay: '$sol.entities.targetRay',
          measureDeg: '$sol.entities.measureDeg',
          angleCategory: '$sol.entities.angleCategory',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    return renderProtractorAngle(env, {
      targetDeg: 65,
      vertexLabel: 'O',
      rayALabel: 'A',
      rayBLabel: 'B',
      classificationText: '锐角 (<90°)',
      alignHintText: '0°线对齐OA',
      topStatusAt: (tSec) => {
        if (tSec < 0.8) {
          return env.stressMode
            ? '待测角 ∠AOB 底边 OA 水平向右，准备放入 180° 量角器'
            : '待测角 ∠AOB（OA 水平向右）';
        }
        if (tSec < 2.6) {
          return env.stressMode
            ? '量角器平移落位：红点中心对准 O，蓝线 0° 刻度对齐 OA'
            : '① 中心对顶点 O · 0°对齐 OA';
        }
        if (tSec < 4.4) {
          return env.stressMode
            ? '沿内圈从 0° 逆时针扫出彩色扇形弧，对齐射线 OB 读出 65°'
            : '② 从 0° 扫到 OB：读数 65°';
        }
        return env.stressMode
          ? '∠AOB = 65° 小于 90° 竖直直角基准，判定为锐角'
          : '③ ∠AOB = 65° < 90° → 锐角';
      },
      bottomSummaryText: env.stressMode
        ? '量角两对齐：中心对顶点 O、0°线对 OA → ∠AOB = 65°（锐角）'
        : '点对点、线对边 → 65°（锐角）',
    });
  },
};

// ============================================================================
// ㉒ polygon_area_derive (orderNo: 22 · 平面图形作高┐与面积割补倍拼推导)
// ============================================================================

const SAMPLE_22_POLYGON_AREA_DERIVE: PrimitiveSampleDescriptorD = {
  id: 'polygon_area_derive',
  orderNo: 22,
  domain: '图形与几何',
  topicsCovered: ['平面图形作高', '平行四边形面积推导', '三角形面积推导', '割补法与倍拼法'],
  badge: '㉒ 图形作高与推导',
  subtitle: '平行四边形剪拼 · 三角形倍拼',
  coverageCount: 342,
  subModes: [
    { key: 'parallelogram_cut', label: '平行四边形剪拼长方形' },
    { key: 'triangle_double', label: '三角形 180° 倍拼' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'parallelogram_cut';
    if (mode === 'triangle_double') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 0.8,
          spoken: '摆出一个底为 6、高为 4 的蓝色三角形，直接求面积不容易看清公式来源。',
          action: 'TriangleDouble.init(base=6, height=4)',
        },
        {
          t0: 0.8,
          t1: 2.6,
          spoken: '先从顶点向底边作红色垂线标直角符号┐（高=4），再复制一个完全相同的橙色三角形。',
          action: 'TriangleDouble.drawAltitudeAndClone(height=4, pivot="M")',
        },
        {
          t0: 2.6,
          t1: 4.5,
          spoken: '把复制的三角形绕右边中点 M 连续旋转 180°，严丝合缝拼成一个等底等高的平行四边形！',
          action: 'TriangleDouble.rotateAroundMidpoint(deg=180)',
        },
        {
          t0: 4.5,
          t1: 6.0,
          spoken: '两个完全一样的三角形拼成面积 6×4=24 的平行四边形，所以 1 个三角形面积必须 ÷ 2 = 12！',
          action: 'TriangleDouble.deriveDivideTwo(parallelArea=24, triArea=12)',
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：三角形底边长 6、对应高为 4，先从顶点向底边作高并标记直角符号 ┐', color: '#2563EB' },
              { text: '已知条件②：复制同款三角形绕斜边中点旋转 180° 拼合，推导为什么面积公式要 ÷ 2', color: '#EA580C' },
            ]
          : [
              { text: '三角形底 6 · 高 4', color: '#2563EB' },
              { text: '绕中点 M 转 180°', color: '#EA580C' },
              { text: '推导面积为何 ÷ 2', color: '#059669' },
            ],
        formulas: [
          {
            unlockMs: 3600,
            prefix: '拼合图形:',
            tokens: [
              { text: '底 6 × 高 4', color: '#2563EB', group: 'baseHeight', pill: true },
              { text: '=' },
              { text: '24（两倍）', color: '#EA580C', group: 'divideTwo', pill: true },
            ],
          },
          {
            unlockMs: 4600,
            prefix: '三角面积:',
            tokens: [
              { text: '6 × 4', color: '#2563EB', group: 'baseHeight', pill: true },
              { text: '÷ 2', color: '#DC2626', group: 'divideTwo', pill: true },
              { text: '=' },
              { text: '12', color: '#059669', group: 'divideTwo', pill: true },
            ],
          },
        ],
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'polygon_area_derive',
            subMode: 'triangle_double',
            base: '$sol.entities.baseLen',
            height: '$sol.entities.heightLen',
            rotationDeg: '$sol.entities.rotationDeg',
            parallelogramArea: '$sol.entities.parallelogramArea',
            triangleArea: '$sol.entities.triangleArea',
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
        spoken: '先看底为 6 的蓝色平行四边形，斜边不能直接当宽乘底。',
        action: 'ParallelogramCut.init(base=6, height=4)',
      },
      {
        t0: 0.9,
        t1: 2.6,
        spoken: '从左上角顶点向底边作红色垂线并标直角符号 ┐，量出高 = 4。',
        action: 'ParallelogramCut.drawAltitude(height=4, rightAngle=true)',
      },
      {
        t0: 2.6,
        t1: 4.4,
        spoken: '沿红色高把左端直角三角形剪下来，整体向右平移贴合到右端缺口！',
        action: 'ParallelogramCut.cutAndTranslateRight(dx=6)',
      },
      {
        t0: 4.4,
        t1: 6.0,
        spoken: '拼成了长 6、宽 4 的标准长方形！面积没变：S = 底 × 高 = 6 × 4 = 24！',
        action: 'ParallelogramCut.lockRectangle(length=6, width=4, area=24)',
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：平行四边形的底边长为 6、对应高为 4，过左上顶点作高并标出直角符号 ┐', color: '#2563EB' },
            { text: '已知条件②：沿高剪下左端直角三角形向右平移补齐右端，拼成长方形推导面积公式', color: '#059669' },
          ]
        : [
            { text: '平行四边形底 6 · 高 4', color: '#2563EB' },
            { text: '作高 ┐ 沿高剪拼', color: '#DC2626' },
            { text: '转化成 6×4 长方形', color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 2800,
          prefix: '转化关系:',
          tokens: [
            { text: '长 = 底 6', color: '#2563EB', group: 'baseHeight', pill: true },
            { text: '·' },
            { text: '宽 = 高 4', color: '#DC2626', group: 'baseHeight', pill: true },
          ],
        },
        {
          unlockMs: 4500,
          prefix: '面积推导:',
          tokens: [
            { text: '6 × 4', color: '#2563EB', group: 'rectArea', pill: true },
            { text: '=' },
            { text: '24', color: '#059669', group: 'rectArea', pill: true },
          ],
        },
      ],
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'polygon_area_derive',
          subMode: 'parallelogram_cut',
          base: '$sol.entities.baseLen',
          height: '$sol.entities.heightLen',
          rectLength: '$sol.entities.rectLength',
          rectWidth: '$sol.entities.rectWidth',
          area: '$sol.entities.areaValue',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'parallelogram_cut';
    if (mode === 'triangle_double') {
      return renderTriangleDoubleDerive(env, {
        baseValue: 6,
        heightValue: 4,
        baseLabel: '底 = 6',
        heightLabel: '高 = 4',
        halfRuleLabel: '2个△=平行四边形 → ÷2',
        topStatusAt: (tSec) => {
          if (tSec < 0.9) {
            return env.stressMode
              ? '底为 6、高为 4 的三角形，准备作高并复制旋转倍拼'
              : '三角形（底=6, 高=4）';
          }
          if (tSec < 2.6) {
            return env.stressMode
              ? '先作红色垂线高(┐)，再复制一个完全相同的橙色三角形'
              : '① 作高┐并复制同款三角形';
          }
          if (tSec < 4.5) {
            return env.stressMode
              ? '复制的三角形绕右边中点 M 连续旋转 180° 贴合拼成平行四边形'
              : '② 绕中点 M 旋转 180° 拼合';
          }
          return env.stressMode
            ? '拼成底 6 高 4 的平行四边形（面积24），故单个三角形 ÷2 = 12'
            : '③ 等底等高拼成 6×4 → ÷2 = 12';
        },
        bottomSummaryText: env.stressMode
          ? '核心原理：两个全等三角形拼成等底等高平行四边形，故 S△ = 底×高÷2'
          : '2 个全等△拼成平行四边形 → ÷2',
      });
    }

    return renderParallelogramCutDerive(env, {
      baseValue: 6,
      heightValue: 4,
      baseLabel: '底 = 6',
      heightLabel: '高 = 4',
      rectDimLabel: '长方形：6 × 4',
      topStatusAt: (tSec) => {
        if (tSec < 0.9) {
          return env.stressMode
            ? '底为 6 的平行四边形，过左上角顶点作垂线确定对应高'
            : '平行四边形（底 = 6）';
        }
        if (tSec < 2.6) {
          return env.stressMode
            ? '作红色垂线并标注直角符号 ┐（高 = 4），准备沿高剪下左角'
            : '① 作高┐(高=4) 并沿高剪开';
        }
        if (tSec < 4.4) {
          return env.stressMode
            ? '把左侧直角三角形向右平移贴合到右端，填补缺口变身长方形'
            : '② 左直角△向右平移补齐缺口';
        }
        return env.stressMode
          ? '剪拼后面积不变：转化为长 6、宽 4 的长方形，S = 6×4 = 24'
          : '③ 变成 6×4 长方形：S = 24';
      },
      bottomSummaryText: env.stressMode
        ? '割补面积不变：平行四边形的底=长方形的长(6)，高=宽(4) → S=24'
        : '割补面积不变：S = 底×高 = 6×4 = 24',
    });
  },
};

// ============================================================================
// ㉓ circle_sector_rect (orderNo: 23 · 圆面积 12 等份扇形咬合“化曲为直”)
// ============================================================================

const SAMPLE_23_CIRCLE_SECTOR_RECT: PrimitiveSampleDescriptorD = {
  id: 'circle_sector_rect',
  orderNo: 23,
  domain: '图形与几何',
  topicsCovered: ['圆面积推导', '化曲为直极限思想', '扇形拼接长方形'],
  badge: '㉓ 圆面积化曲为直',
  subtitle: '12 等份扇形上下咬合拼长方形',
  coverageCount: 218,
  subModes: [{ key: 'sector_12_interlock', label: '12等份扇形上下咬合' }],
  getSceneMeta(stressMode: boolean) {
    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 1.0,
        spoken: '把半径为 r 的圆平均分成 12 等份：上半圆涂成 6 个蓝扇形，下半圆涂成 6 个橙扇形。',
        action: 'CircleSectorRect.splitCircle(sectors=12, blue=6, orange=6)',
      },
      {
        t0: 1.0,
        t1: 2.6,
        spoken: '上下两个半圆分别展开成两排锯齿，蓝色弧边朝上，橙色弧边朝下错开半格！',
        action: 'CircleSectorRect.unrollSawtooth(topBlue=6, botOrange=6)',
      },
      {
        t0: 2.6,
        t1: 4.5,
        spoken: '两排锯齿相对平移、严丝合缝交错咬合，曲线边被拉直拼成一个近似长方形！',
        action: 'CircleSectorRect.interlockMesh(alignOffset=0.5)',
      },
      {
        t0: 4.5,
        t1: 6.0,
        spoken: '看边长：长方形的长等于圆周长的一半 πr，宽就是圆的半径 r，所以 S = πr × r = πr²！',
        action: 'CircleSectorRect.deriveArea(length="pi*r", width="r", area="pi*r^2")',
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：把半径为 r 的圆沿半径平均分成 12 等份（上半圆 6 蓝、下半圆 6 橙）', color: '#2563EB' },
            { text: '已知条件②：上下展开并交错咬合拼成近似长方形，推导“化曲为直”圆面积公式', color: '#EA580C' },
          ]
        : [
            { text: '12 等份（6 蓝 + 6 橙）', color: '#2563EB' },
            { text: '展开锯齿交错咬合', color: '#EA580C' },
            { text: '化曲为直推 S=πr²', color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 2800,
          prefix: '拼合边长:',
          tokens: [
            { text: '长 ≈ πr', color: '#2563EB', group: 'rectApprox', pill: true },
            { text: '·' },
            { text: '宽 = r', color: '#EA580C', group: 'rectApprox', pill: true },
          ],
        },
        {
          unlockMs: 4500,
          prefix: '面积公式:',
          tokens: [
            { text: 'πr × r', color: '#059669', group: 'rectApprox', pill: true },
            { text: '=' },
            { text: 'πr²', color: '#059669', group: 'rectApprox', pill: true },
          ],
        },
      ],
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'circle_sector_rect',
          subMode: 'sector_12_interlock',
          sectorCount: '$sol.entities.sectorCount',
          halfSectorCount: '$sol.entities.halfSectorCount',
          approxLength: '$sol.entities.rectLengthExpr',
          approxWidth: '$sol.entities.rectWidthExpr',
          areaFormula: '$sol.entities.circleAreaExpr',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    return renderCircleSectorToRect(env, {
      sectorCount: 12,
      halfCircumferenceLabel: '长 ≈ πr',
      radiusLabel: '宽 = r',
      topStatusAt: (tSec) => {
        if (tSec < 1.0) {
          return env.stressMode
            ? '把半径为 r 的圆平均分成 12 等份：上 6 蓝扇形、下 6 橙扇形'
            : '圆 12 等份（6 蓝 + 6 橙）';
        }
        if (tSec < 2.7) {
          return env.stressMode
            ? '上下半圆展开成两排尖齿相对的锯齿条，准备交错咬合'
            : '① 上下展开成两排锯齿';
        }
        if (tSec < 4.5) {
          return env.stressMode
            ? '上下锯齿相对平移、严丝合缝交错咬合，拼成近似长方形'
            : '② 上下交错咬合拼成近似长方形';
        }
        return env.stressMode
          ? '长方形长=半周长 πr、宽=半径 r → 圆面积 S = πr×r = πr²'
          : '③ 长≈πr、宽=r → S = πr²';
      },
      bottomSummaryText: env.stressMode
        ? '化曲为直：近似长方形长=πr、宽=r → 圆面积 S = πr × r = πr²'
        : '化曲为直：底≈πr、宽=r → S=πr²',
    });
  },
};

// ============================================================================
// ㉔ volume_water_displace (orderNo: 24 · 排水法石块升水位 & 圆锥倒水 3 次)
// ============================================================================

const SAMPLE_24_VOLUME_WATER_DISPLACE: PrimitiveSampleDescriptorD = {
  id: 'volume_water_displace',
  orderNo: 24,
  domain: '图形与几何',
  topicsCovered: ['排水法求不规则物体体积', '水位上升Δh计算', '圆锥与圆柱体积关系', '等底等高容器倒水实验'],
  badge: '㉔ 排水与圆锥倒水',
  subtitle: '石块升水位 Δh · 圆锥倒水 3 次',
  coverageCount: 274,
  subModes: [
    { key: 'stone_displace', label: '排水法石块升水位' },
    { key: 'cone_to_cylinder', label: '圆锥倒水 3 次入圆柱' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'stone_displace';
    if (mode === 'cone_to_cylinder') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 0.9,
          spoken: '把一个装满水的圆锥和一个空圆柱并排摆在水平面上，虚线对齐证明它们等底等高。',
          action: 'ConePour.initEqualVessels(equalBase=true, equalHeight=true)',
        },
        {
          t0: 0.9,
          t1: 2.4,
          spoken: '第 1 次倾倒：圆锥里的水全部倒入圆柱，水面正好升到圆柱高度的 1/3！',
          action: 'ConePour.pourStep(step=1, cylinderFill="1/3")',
        },
        {
          t0: 2.4,
          t1: 3.9,
          spoken: '第 2 次继续装满倒进去，水面稳稳升到了 2/3 刻度线！',
          action: 'ConePour.pourStep(step=2, cylinderFill="2/3")',
        },
        {
          t0: 3.9,
          t1: 6.0,
          spoken: '第 3 次倒完刚好 3/3 满杯！3 个等底等高圆锥 = 1 个圆柱，所以 V锥 = 1/3 V柱！',
          action: 'ConePour.completeThreePours(step=3, ratio="1/3")',
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：圆锥容器与空圆柱容器等底等高，每次把圆锥装满水连续倒入圆柱', color: '#EA580C' },
              { text: '已知条件②：观察连续倾倒几次刚好倒满圆柱，推导圆锥与圆柱的体积关系', color: '#059669' },
            ]
          : [
              { text: '圆锥与圆柱等底等高', color: '#EA580C' },
              { text: '圆锥连续倒水 3 次', color: '#0284C7' },
              { text: '推导 V锥 = 1/3 V柱', color: '#059669' },
            ],
        formulas: [
          {
            unlockMs: 2200,
            prefix: '倒水累加:',
            tokens: [
              { text: '1/3', color: '#0284C7', group: 'threePours', pill: true },
              { text: '+' },
              { text: '1/3', color: '#0284C7', group: 'threePours', pill: true },
              { text: '+' },
              { text: '1/3', color: '#0284C7', group: 'threePours', pill: true },
              { text: '=' },
              { text: '3/3 满杯', color: '#059669', group: 'threePours', pill: true },
            ],
          },
          {
            unlockMs: 5200,
            prefix: '体积关系:',
            tokens: [
              { text: 'V锥 =', color: '#EA580C' },
              { text: '1/3 V柱', color: '#059669', group: 'oneThird', pill: true },
            ],
          },
        ],
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'volume_water_displace',
            subMode: 'cone_to_cylinder',
            pourCount: '$sol.entities.pourCount',
            stepFraction: '$sol.entities.stepFraction',
            fullFraction: '$sol.entities.fullFraction',
            volumeRatio: '$sol.entities.volumeRatioText',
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
        spoken: '透明鱼缸底面长 10cm、宽 8cm，缸里原有清水深 5cm，石块准备浸入水中。',
        action: 'WaterDisplace.initTank(L=10, W=8, initialH=5)',
      },
      {
        t0: 1.4,
        t1: 3.6,
        spoken: '石块慢慢沉入水底并完全浸没，原本 5cm 的水面被排开向上升到了 7cm！',
        action: 'WaterDisplace.submergeObject(fromCm=5, toCm=7)',
      },
      {
        t0: 3.6,
        t1: 4.8,
        spoken: '高亮橙色上升水层：水位上升了 Δh = 7 - 5 = 2cm，这一层水的体积就是石块的体积！',
        action: 'WaterDisplace.highlightRiseLayer(deltaCm=2)',
      },
      {
        t0: 4.8,
        t1: 6.0,
        spoken: '代入公式：V石 = 底面积 × 上升高度 = 10 × 8 × 2 = 160 cm³！',
        action: 'WaterDisplace.computeVolume(L=10, W=8, deltaH=2, vol=160)',
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：透明鱼缸底面长 10cm、宽 8cm，缸内原有水深 5cm', color: '#2563EB' },
            { text: '已知条件②：放入石块完全浸没后液面升至 7cm，求石块的体积是多少立方厘米？', color: '#D97706' },
          ]
        : [
            { text: '鱼缸底 10×8cm', color: '#2563EB' },
            { text: '水深 5cm → 7cm', color: '#D97706' },
            { text: '排水法求石块体积', color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 3600,
          prefix: '上升高度:',
          tokens: [
            { text: '7 - 5 =', color: '#334155' },
            { text: 'Δh = 2cm', color: '#D97706', group: 'deltaHeight', pill: true },
          ],
        },
        {
          unlockMs: 4600,
          prefix: '石块体积:',
          tokens: [
            { text: '10×8×', color: '#2563EB' },
            { text: '2', color: '#D97706', group: 'deltaHeight', pill: true },
            { text: '=' },
            { text: '160 cm³', color: '#059669', group: 'immersedVol', pill: true },
          ],
        },
      ],
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'volume_water_displace',
          subMode: 'stone_displace',
          tankDimsCm: ['$sol.entities.tankLengthCm', '$sol.entities.tankWidthCm'],
          initialDepthCm: '$sol.entities.initialDepthCm',
          finalDepthCm: '$sol.entities.finalDepthCm',
          deltaDepthCm: '$sol.entities.deltaDepthCm',
          stoneVolumeCm3: '$sol.entities.stoneVolumeCm3',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'stone_displace';
    if (mode === 'cone_to_cylinder') {
      return renderConeToCylinderPour(env, {
        coneLabel: '圆锥',
        cylinderLabel: '圆柱',
        equalBaseHeightLabel: '等底等高容器',
        pourFormulaLabel: 'V锥 = 1/3 V柱',
        topStatusAt: (tSec) => {
          if (tSec < 0.9) {
            return env.stressMode
              ? '等底等高的圆锥和空圆柱并排放置，圆锥装满清水准备倾倒'
              : '等底等高圆锥与空圆柱';
          }
          if (tSec < 2.4) {
            return env.stressMode
              ? '第 1 次倾倒：圆锥满杯水倒入圆柱，水位刚好到达 1/3 刻度'
              : '① 第 1 次倒水 → 满 1/3';
          }
          if (tSec < 3.9) {
            return env.stressMode
              ? '第 2 次装满再次倾倒：圆柱内水位连续上升到 2/3 刻度'
              : '② 第 2 次倒水 → 满 2/3';
          }
          if (tSec < 5.3) {
            return env.stressMode
              ? '第 3 次倒完刚好到达 3/3 满杯！3 次倒满说明什么？'
              : '③ 第 3 次倒水 → 3/3 满杯';
          }
          return env.stressMode
            ? '3 个等底等高圆锥倒满 1 个圆柱 → V锥 = 1/3 V柱'
            : '结论：倒满 3 次 → V锥 = 1/3 V柱';
        },
        bottomSummaryText: env.stressMode
          ? '实验结论：1/3 + 1/3 + 1/3 = 1，等底等高圆锥体积 = 圆柱体积的 1/3'
          : '3 次倒满圆柱 → V锥 = 1/3 V柱',
      });
    }

    return renderWaterDisplacement(env, {
      lengthCm: 10,
      widthCm: 8,
      tankHeightCm: 10,
      initialWaterCm: 5,
      finalWaterCm: 7,
      baseDimLabel: '底 10×8cm',
      riseHeightLabel: 'Δh = 7 - 5 = 2cm',
      volumeResultLabel: 'V石 = 160 cm³',
      topStatusAt: (tSec) => {
        if (tSec < 1.4) {
          return env.stressMode
            ? '透明鱼缸底 10×8cm，原水深 5cm，石块悬在上方准备浸入'
            : '鱼缸底 10×8cm，原水深 5cm';
        }
        if (tSec < 3.6) {
          return env.stressMode
            ? '石块沉底完全浸没排开水体，液面从 5cm 平稳升至 7cm'
            : '① 石块浸没：水位 5cm → 7cm';
        }
        return env.stressMode
          ? '高亮上升水层 Δh=2cm：V石 = 10×8×2 = 160 cm³'
          : '② 高亮 Δh=2cm：V石 = 160 cm³';
      },
      bottomSummaryText: env.stressMode
        ? '排水法等量转化：V石 = 上升水层体积 = 10×8×(7-5) = 160 cm³'
        : 'V石 = 底面积×Δh = 10×8×2 = 160cm³',
    });
  },
};

// ============================================================================
// ㉕ symmetry_and_translate (orderNo: 25 · 轴对称补全与方格平移计数)
// ============================================================================

const SAMPLE_25_SYMMETRY_AND_TRANSLATE: PrimitiveSampleDescriptorD = {
  id: 'symmetry_and_translate',
  orderNo: 25,
  domain: '图形与几何',
  topicsCovered: ['轴对称图形特征', '方格对称作图补全', '方格纸图形平移', '平移格数防误数技巧'],
  badge: '㉕ 对称与方格平移',
  subtitle: '等距定对称点 · 对应点跳弧数格',
  coverageCount: 263,
  subModes: [
    { key: 'axial_symmetry', label: '轴对称等距找点补全' },
    { key: 'grid_translate', label: '方格小旗向右平移 5 格' },
  ],
  getSceneMeta(stressMode: boolean, subMode?: string) {
    const mode = subMode || 'axial_symmetry';
    if (mode === 'grid_translate') {
      const captions: CaptionSegment[] = [
        {
          t0: 0.0,
          t1: 0.9,
          spoken: '方格纸左侧画着一面蓝色小旗，我们先锁定旗杆顶部的关键点，准备整体向右平移 5 格。',
          action: 'GridTranslate.initFlag(originCol=1, shiftRight=5)',
        },
        {
          t0: 0.9,
          t1: 3.1,
          spoken: '小旗整体向右平滑移动，原位置保留虚影对照，新位置旗杆落在第 6 列！',
          action: 'GridTranslate.slideRight(fromCol=1, toCol=6, keepGhost=true)',
        },
        {
          t0: 3.1,
          t1: 5.0,
          spoken: '用 5 段橙色跳弧一格一格数对应顶点：1、2、3、4、5，对应点刚好相距 5 格！',
          action: 'GridTranslate.countVertexHops(hops=[1,2,3,4,5])',
        },
        {
          t0: 5.0,
          t1: 6.0,
          spoken: '千万注意：两面旗子中间的空隙只有 3 格，数平移格数必须数对应点距离 5 格！',
          action: 'GridTranslate.warnGapTrap(gapGrids=3, trueShift=5)',
        },
      ];
      return {
        knownPills: stressMode
          ? [
              { text: '已知条件①：方格纸内小旗原在左侧，整体向右平滑平移 5 格并保留原位置虚影', color: '#2563EB' },
              { text: '已知条件②：标记对应顶点验证平移格数，区分“对应点距离 5 格”与“中间空隙 3 格”', color: '#EA580C' },
            ]
          : [
              { text: '小旗向右平移 5 格', color: '#2563EB' },
              { text: '保留虚影数对应点', color: '#EA580C' },
              { text: '不数中间 3 格空隙', color: '#DC2626' },
            ],
        formulas: [
          {
            unlockMs: 3200,
            prefix: '对应点距:',
            tokens: [
              { text: '1→2→3→4→5', color: '#EA580C', group: 'hopCount', pill: true },
              { text: '=' },
              { text: '右移 5 格', color: '#059669', group: 'hopCount', pill: true },
            ],
          },
          {
            unlockMs: 5000,
            prefix: '防错口诀:',
            tokens: [
              { text: '数对应点', color: '#059669', group: 'hopCount', pill: true },
              { text: '≠' },
              { text: '空隙 3 格', color: '#DC2626', group: 'noGapTrap', pill: true },
            ],
          },
        ],
        spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
        actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
        sampleDirectorJson: JSON.stringify(
          {
            primitive: 'symmetry_and_translate',
            subMode: 'grid_translate',
            shiftRightGrids: '$sol.entities.shiftRightGrids',
            gapTrapGrids: '$sol.entities.gapTrapGrids',
            originCol: '$sol.entities.originCol',
            targetCol: '$sol.entities.targetCol',
          },
          null,
          2,
        ),
      };
    }

    const captions: CaptionSegment[] = [
      {
        t0: 0.0,
        t1: 0.85,
        spoken: '方格纸正中央有一条竖直红色对称轴虚线，左侧画出了轴对称图形的一半。',
        action: 'AxialSymmetry.initHalfShape(axisCol=5)',
      },
      {
        t0: 0.85,
        t1: 3.25,
        spoken: '从左侧每个关键顶点向对称轴引水平点划线：下枝尖左距 3 格，就在右边也数 3 格定对称点！',
        action: 'AxialSymmetry.traceEquidistantPoints(sampleDist=3)',
      },
      {
        t0: 3.25,
        t1: 5.0,
        spoken: '找到所有右侧对称点后，从上到下顺次用绿色实线连起来，完美补全图形另一半！',
        action: 'AxialSymmetry.connectSymmetricHalf(vertices=5)',
      },
      {
        t0: 5.0,
        t1: 6.0,
        spoken: '沿红虚线对折左右完全重合：对称点到对称轴的格数永远相等！',
        action: 'AxialSymmetry.verifyFoldMatch(axisCol=5)',
      },
    ];
    return {
      knownPills: stressMode
        ? [
            { text: '已知条件①：方格纸中央为竖直红色对称轴，左侧已知半棵轴对称图形轮廓', color: '#DC2626' },
            { text: '已知条件②：根据“对应点到对称轴距离相等”（如左距 3 格 → 右数 3 格）补全另一半', color: '#059669' },
          ]
        : [
            { text: '中央红色对称轴', color: '#DC2626' },
            { text: '左距 3 格 → 右数 3 格', color: '#EA580C' },
            { text: '顺次连线补全右半', color: '#059669' },
          ],
      formulas: [
        {
          unlockMs: 2200,
          prefix: '定对称点:',
          tokens: [
            { text: '左距 3 格', color: '#2563EB', group: 'symAxis', pill: true },
            { text: '→' },
            { text: '右数 3 格', color: '#059669', group: 'mirrorHalf', pill: true },
          ],
        },
        {
          unlockMs: 4400,
          prefix: '作图三步:',
          tokens: [
            { text: '找顶点', color: '#2563EB', pill: true },
            { text: '→' },
            { text: '定对称点', color: '#EA580C', pill: true },
            { text: '→' },
            { text: '顺次连线', color: '#059669', group: 'mirrorHalf', pill: true },
          ],
        },
      ],
      spokenCaptionAt: (ms) => pickCaption(captions, ms).spoken,
      actionCaptionAt: (ms) => `renderAt(${Math.round(ms)}ms) · ${pickCaption(captions, ms).action}`,
      sampleDirectorJson: JSON.stringify(
        {
          primitive: 'symmetry_and_translate',
          subMode: 'axial_symmetry',
          axisCol: '$sol.entities.axisCol',
          sampleLeftDistGrids: '$sol.entities.sampleLeftDistGrids',
          sampleRightDistGrids: '$sol.entities.sampleRightDistGrids',
          symmetricVertexCount: '$sol.entities.symmetricVertexCount',
        },
        null,
        2,
      ),
    };
  },
  renderZoneB(env: RenderEnv): BBoxItem[] {
    const mode = env.subMode || 'axial_symmetry';
    if (mode === 'grid_translate') {
      return renderGridTranslate(env, {
        gridCols: 10,
        gridRows: 5,
        shiftRightGrids: 5,
        gapTrapGrids: 3,
        pivotVertex: { x: 1, y: 1 },
        stemBottom: { x: 1, y: 4 },
        markerPolygon: [
          { x: 1, y: 1 },
          { x: 3, y: 2 },
          { x: 1, y: 3 },
        ],
        ruleCards: ['① 对应顶点跳 5 格', '② 不数中间 3 格空隙'],
        topStatusAt: (tSec) => {
          if (tSec < 0.9) {
            return env.stressMode
              ? '方格纸内小旗位于左侧，锁定旗杆顶点准备向右平移 5 格'
              : '小旗准备向右平移 5 格';
          }
          if (tSec < 3.1) {
            return env.stressMode
              ? '小旗整体向右平移，保留原位置虚影方便对照对应顶点'
              : '① 向右平移保留原位置虚影';
          }
          if (tSec < 5.0) {
            return env.stressMode
              ? '从原顶点向右逐格画出 5 段跳弧，对应点恰好相距 5 格'
              : '② 5 段跳弧数对应点 = 5 格';
          }
          return env.stressMode
            ? '警示：两旗中间空隙只有 3 格，平移必须数对应点距离 5 格'
            : '③ 数对应点 5 格（非空隙3格）';
        },
        bottomSummaryText: env.stressMode
          ? '平移计数铁律：数对应顶点之间的距离 = 5 格，不数中间空隙 3 格'
          : '对应点跳 5 格 · 不数中间 3 格空隙',
      });
    }

    return renderAxialSymmetry(env, {
      gridCols: 10,
      gridRows: 7,
      axisCol: 5,
      halfPolyVertices: [
        { x: 5, y: 1 }, // 轴上顶点
        { x: 3, y: 3 }, // 上枝左尖（距轴 2 格）
        { x: 4, y: 3 }, // 上枝内凹（距轴 1 格）
        { x: 2, y: 5 }, // 下枝左尖（距轴 3 格）
        { x: 4, y: 5 }, // 树干顶左（距轴 1 格）
        { x: 4, y: 6 }, // 树干底左（距轴 1 格）
        { x: 5, y: 6 }, // 轴上底点
      ],
      keyTraceVertexIndices: [1, 3, 5],
      stepCards: ['① 左距3格→右数3格', '② 顺次连线补全右半'],
      topStatusAt: (tSec) => {
        if (tSec < 0.85) {
          return env.stressMode
            ? '方格纸中央为竖直红色对称轴，左侧已知半棵图形轮廓'
            : '红色对称轴 + 左侧半棵图形';
        }
        if (tSec < 3.25) {
          return env.stressMode
            ? '向对称轴引点划线：左距 3 格，右侧等距数 3 格定出对称点'
            : '① 左距 3 格 → 右数 3 格定点';
        }
        if (tSec < 5.0) {
          return env.stressMode
            ? '把定位好的对称点从上到下顺次连线，补全右侧对称图形'
            : '② 顺次连线补全右侧另一半';
        }
        return env.stressMode
          ? '沿对称轴对折完全重合：每对对称点到对称轴距离相等'
          : '③ 左右等距对称，对折完全重合';
      },
      bottomSummaryText: env.stressMode
        ? '轴对称作图口诀：找关键点 → 量左距等距右数定点 → 顺次连线'
        : '左距几格右数几格 → 顺次连线补全',
    });
  },
};

export const SAMPLES_D: PrimitiveSampleDescriptorD[] = [
  SAMPLE_20_SOLID_CROSS_SECTION,
  SAMPLE_21_PROTRACTOR_ANGLE,
  SAMPLE_22_POLYGON_AREA_DERIVE,
  SAMPLE_23_CIRCLE_SECTOR_RECT,
  SAMPLE_24_VOLUME_WATER_DISPLACE,
  SAMPLE_25_SYMMETRY_AND_TRANSLATE,
];
