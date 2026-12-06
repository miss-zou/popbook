import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  ALL_14_PRIMITIVE_SAMPLES,
  ALL_40_PRIMITIVE_SAMPLES,
  ALL_40_PRIMITIVES_BY_ID,
  CANONICAL_39_TOPICS,
  createHeadlessCanvasContext,
  CURRICULUM_DOMAINS,
  FULL_STANDARD_COVERAGE_COUNT,
  renderThreeZoneScene,
  TIER2_DEMOS,
  TOTAL_DYNAMIC_VIEW_COUNT,
  TOTAL_PRIMITIVE_COUNT,
  TOTAL_QUESTION_BANK_COUNT,
  type PrimitiveSampleDescriptor,
} from './index';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

describe('Creative SDK All (A..G 全量 40 图元 · 5 大领域 39 专题终极门禁)', () => {
  it('1. ALL_40_PRIMITIVE_SAMPLES 精确包含 orderNo 1..40 共 40 种图元、68 种动态画法视图，且兼容 ALL_14 别名', () => {
    expect(ALL_40_PRIMITIVE_SAMPLES).toHaveLength(40);
    expect(TOTAL_PRIMITIVE_COUNT).toBe(40);
    expect(ALL_14_PRIMITIVE_SAMPLES).toHaveLength(14);

    const expectedOrders = Array.from({ length: 40 }, (_, idx) => idx + 1);
    expect(ALL_40_PRIMITIVE_SAMPLES.map((s) => s.orderNo)).toEqual(expectedOrders);

    const uniqueIds = new Set(ALL_40_PRIMITIVE_SAMPLES.map((s) => s.id));
    expect(uniqueIds.size).toBe(40);
    expect(Object.keys(ALL_40_PRIMITIVES_BY_ID)).toHaveLength(40);

    // 校验每个图元均声明合法的五大领域与非空 topicsCovered
    for (const item of ALL_40_PRIMITIVE_SAMPLES) {
      expect(CURRICULUM_DOMAINS).toContain(item.domain);
      expect(Array.isArray(item.topicsCovered)).toBe(true);
      expect(item.topicsCovered.length).toBeGreaterThan(0);
    }

    // 核验全部可切换子模式动态画法总数严格为 68 种
    const viewCount = ALL_40_PRIMITIVE_SAMPLES.reduce(
      (acc, item) => acc + (item.subModes && item.subModes.length > 0 ? item.subModes.length : 1),
      0
    );
    expect(viewCount).toBe(69);
    expect(TOTAL_DYNAMIC_VIEW_COUNT).toBe(69);
    expect(FULL_STANDARD_COVERAGE_COUNT).toBe(3771);
    expect(TOTAL_QUESTION_BANK_COUNT).toBe(3828);
    expect(TIER2_DEMOS).toHaveLength(2);
  });

  it('2. CANONICAL_39_TOPICS 精确覆盖五大领域全部 39 个核心专题，且每项均可真实定位并渲染出非空 BBox', () => {
    expect(CANONICAL_39_TOPICS).toHaveLength(39);

    const byDomain = CURRICULUM_DOMAINS.map(
      (dom) => CANONICAL_39_TOPICS.filter((t) => t.domain === dom).length
    );
    // 数与代数(10) + 图形与几何(10) + 量与计量(6) + 统计与概率(6) + 数学思维(7) = 39
    expect(byDomain).toEqual([10, 10, 6, 6, 7]);

    const expectedLabels = [
      // 数与代数 (10)
      '整数', '小数', '分数', '四则运算', '竖式计算', '简便运算', '方程', '比和比例', '百分数', '应用题',
      // 图形与几何 (10)
      '平面图形', '立体图形', '截面', '角', '周长', '面积', '体积', '位置与方向', '平移旋转', '对称',
      // 量与计量 (6)
      '长度', '面积(计量)', '体积(计量)', '质量', '时间', '单位换算',
      // 统计与概率 (6)
      '统计表', '条形图', '折线图', '扇形图', '平均数', '可能性',
      // 数学思维 (7)
      '找规律', '分类', '植树问题', '鸡兔同笼', '行程问题', '盈亏问题', '逻辑推理',
    ];
    expect(CANONICAL_39_TOPICS.map((t) => t.label)).toEqual(expectedLabels);

    for (const topic of CANONICAL_39_TOPICS) {
      const desc = ALL_40_PRIMITIVES_BY_ID[topic.primitiveId];
      expect(desc, `Topic "${topic.label}" points to missing primitive "${topic.primitiveId}"`).toBeDefined();

      if (topic.subMode !== undefined) {
        const subKeys = (desc.subModes ?? []).map((sm) => sm.key);
        expect(
          subKeys,
          `Topic "${topic.label}" subMode "${topic.subMode}" missing on "${topic.primitiveId}"`
        ).toContain(topic.subMode);
      }

      const handle = createHeadlessCanvasContext(390, 620);
      const scene = renderThreeZoneScene({
        ctx: handle.ctx,
        descriptor: desc,
        canvasW: 390,
        timeMs: 3200,
        stressMode: false,
        showBBox: false,
        subMode: topic.subMode,
      });
      expect(scene.bboxes.length, `Topic "${topic.label}" rendered empty bboxes`).toBeGreaterThan(2);
    }
  });

  it('3. 全目录全部非 samples*.ts 核心渲染器与引擎文件（含 primitivesA..G.ts）反模板命名扫描 0 命中', () => {
    const coreTsFiles = fs
      .readdirSync(__dirname)
      .filter(
        (name) =>
          name.endsWith('.ts') &&
          !name.startsWith('samples') &&
          !name.endsWith('.test.ts')
      )
      .sort();

    expect(coreTsFiles).toEqual([
      'declarativeRenderer.ts',
      'index.ts',
      'layoutEngine.ts',
      'primitivesA.ts',
      'primitivesB.ts',
      'primitivesC.ts',
      'primitivesD.ts',
      'primitivesE.ts',
      'primitivesF.ts',
      'primitivesG.ts',
      'solBinding.ts',
      'tier2Canvas3D.ts',
      'types.ts',
    ]);

    const forbiddenRe =
      /chickenRabbit|treePlanting|boatRiver|watermelon|\bchicken\b|\brabbit\b|\bcandy\b|\bmonkey\b|\bxiaoming\b|\bxiaohong\b/i;

    for (const fileName of coreTsFiles) {
      const raw = fs.readFileSync(path.join(__dirname, fileName), 'utf8');
      const hit = raw.match(forbiddenRe);
      expect(hit, `Forbidden template identifier "${hit?.[0]}" in ${fileName}`).toBeNull();
    }
  });

  it('4. 全量 40 个图元（含全部 68 个子模式视图）经 layoutEngine 三区完整流水线（390px × stressMode=true × showBBox=true）0 碰撞、0 越界', () => {
    interface FullViewCase {
      desc: PrimitiveSampleDescriptor;
      subMode?: string;
      gateState?: { resolved: boolean; selectedOption?: number | null };
      tag: string;
    }

    const viewCases: FullViewCase[] = [];
    for (const desc of ALL_40_PRIMITIVE_SAMPLES) {
      if (desc.subModes && desc.subModes.length > 0) {
        for (const sm of desc.subModes) {
          viewCases.push({
            desc,
            subMode: sm.key,
            tag: `#${desc.orderNo}:${desc.id}[${sm.key}]`,
          });
        }
      } else {
        viewCases.push({
          desc,
          gateState: desc.id === 'interaction_gate' ? { resolved: false, selectedOption: null } : undefined,
          tag: `#${desc.orderNo}:${desc.id}`,
        });
      }
    }

    expect(viewCases).toHaveLength(69);
    // 额外附加第 ⑥ 项门禁解锁庆祝态一并扫描
    const gateDesc = ALL_40_PRIMITIVES_BY_ID.interaction_gate;
    const allScanCases: FullViewCase[] = [
      ...viewCases,
      {
        desc: gateDesc,
        gateState: { resolved: true, selectedOption: 1 },
        tag: `#${gateDesc.orderNo}:interaction_gate[resolved]`,
      },
    ];

    let totalScannedFrames = 0;

    for (const v of allScanCases) {
      for (let t = 0; t <= 6000; t += 250) {
        const handle = createHeadlessCanvasContext(390, 680);
        const scene = renderThreeZoneScene({
          ctx: handle.ctx,
          descriptor: v.desc,
          canvasW: 390,
          timeMs: t,
          stressMode: true,
          showBBox: true,
          subMode: v.subMode,
          gateState: v.gateState,
        });

        totalScannedFrames++;

        expect(handle.minFontSizePx, `${v.tag} font < 12px at ${t}ms`).toBeGreaterThanOrEqual(12);
        expect(scene.bboxes.filter((b) => b.role === 'zoneBadge')).toHaveLength(3);

        if (scene.inspection.collisionCount > 0 || scene.inspection.outOfBoundsCount > 0) {
          throw new Error(
            `[Full 40-Primitive Violation] ${v.tag} @ width=390px, t=${t}ms -> ` +
              `collisions=${JSON.stringify(scene.inspection.collisions)}, ` +
              `outOfBounds=${JSON.stringify(scene.inspection.outOfBounds)}`
          );
        }
      }
    }

    // 70 个扫描流 × 25 个时间帧 = 1,750 帧全量 40 图元端到端零碰撞零越界扫描
    expect(totalScannedFrames).toBe(70 * 25);
  });
});
