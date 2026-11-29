import { describe, expect, it } from 'vitest';
import {
  adaptLessonSpec,
  DynamicScenePayload,
  extractKeyCluesFromStem,
  parseDynamicSceneFromStem,
  parseGroupMultiplesFromStem,
  parseObjectActionFromStem,
  pickOptimalStageKind,
  resolveMultimodalSpecForProblem,
} from './multimodalSpecAdapter';
import { pickVisualEmoji } from '../engines/multimodal/PlanarObjectAnimations';
import { PopbookProblemItem } from './schema';

function makeMinimalItem(overrides: Partial<PopbookProblemItem>): PopbookProblemItem {
  return {
    id: 'test_item',
    title: '测试题',
    badge: '测试',
    stemText: '',
    engineType: 'UNIVERSAL_MATH_3D',
    acts: [],
    clueText: '',
    fullAnswerText: '',
    followUpQuiz: {
      prompt: '',
      options: [],
      correctIndex: 0,
      retryHint: '',
      explanation: '',
    },
    ...overrides,
  };
}

describe('multimodalSpecAdapter — Unified 4-Step Heuristic Spec Resolver', () => {
  it('hydrates backend snake_case multimodal_spec faithfully and preserves source=backend', () => {
    const item = makeMinimalItem({
      title: '后端下发进位加法',
      stemText: '用竖式计算 46 + 28 = ?',
      multimodalSpec: {
        render_mode: 'whiteboard_tutor',
        subtype: 'vertical_arith',
        title: '进位加法 46 + 28',
        stem: '用竖式计算 46 + 28',
        answer: '74',
        formula_summary: '46 + 28 = 74',
        thinking_guide: {
          key_clues: ['46', '28', '竖式计算'],
          step1_understand: '已知两个两位数 46 和 28，求它们的和。',
          step2_breakthrough: '相同数位对齐，从个位加起，6+8=14 满十向十位进 1！',
          step3_derivation: ['① 个位 6+8=14，写 4 进 1', '② 十位 4+2+1=7，得 74'],
          step4_takeaway: '记住进位小 1，答案是 74。',
        },
        quiz: {
          prompt: '个位 6+8=14，向十位进几？',
          options: ['1', '4', '10'],
          correct_index: 0,
        },
        payload: { a: 46, b: 28, op: '+', result: 74, hasCarryOrBorrow: true },
      },
    });

    const spec = resolveMultimodalSpecForProblem(item);
    expect(spec.source).toBe('backend');
    expect(spec.render_mode).toBe('whiteboard_tutor');
    expect(spec.subtype).toBe('vertical_arith');
    expect(spec.answer).toBe('74');
    expect(spec.thinking_guide.key_clues).toEqual(['46', '28', '竖式计算']);
    expect(spec.thinking_guide.step2_breakthrough).toContain('满十向十位进 1');
    expect(spec.thinking_guide.step3_derivation).toHaveLength(2);
    expect(spec.quiz.correct_index).toBe(0);
    expect(spec.payload.result).toBe(74);
  });

  it('normalizes camelCase multimodalSpec nested inside solution and backfills omitted fields', () => {
    const item = makeMinimalItem({
      title: '目录驼峰兼容',
      stemText: '长方体长 4 厘米、宽 3 厘米、高 2 厘米，体积是多少立方厘米？',
      engineType: 'VOXEL_CONTAINER_3D',
    });

    const spec = resolveMultimodalSpecForProblem(item, {
      multimodalSpec: {
        renderMode: 'spatial_3d',
        subtype: 'cuboid_volume',
        formulaSummary: '4 × 3 × 2 = 24 (cm³)',
        thinkingGuide: {
          keyClues: ['长 4 厘米', '宽 3 厘米', '高 2 厘米'],
          step1Understand: '已知长 4、宽 3、高 2，求体积。',
          step2Breakthrough: '底层 4×3=12 块，叠 2 层共 24 块！',
        },
      },
    });

    expect(spec.source).toBe('backend');
    expect(spec.render_mode).toBe('spatial_3d');
    expect(spec.subtype).toBe('cuboid_volume');
    expect(spec.formula_summary).toBe('4 × 3 × 2 = 24 (cm³)');
    expect(spec.thinking_guide.step1_understand).toContain('长 4');
    // Omitted step3 & step4 are defensively backfilled from local exact synthesis!
    expect(spec.thinking_guide.step3_derivation.length).toBeGreaterThanOrEqual(2);
    expect(spec.thinking_guide.step4_takeaway.length).toBeGreaterThan(5);
    expect(spec.payload.volume).toBe(24);
  });

  it('synthesizes exact whiteboard_tutor specs for compare_eq and vertical_arith when backend spec is missing', () => {
    const compareSpec = resolveMultimodalSpecForProblem(
      makeMinimalItem({
        stemText: '在 ○ 里填上 > < 或 =：34 + 29 ○ 29 + 34，53 - 36 ○ 54 - 36',
      })
    );
    expect(compareSpec.source).toBe('synthesized');
    expect(compareSpec.render_mode).toBe('whiteboard_tutor');
    expect(compareSpec.subtype).toBe('compare_eq');
    const items = compareSpec.payload.items as Array<{ symbol: string }>;
    expect(items).toHaveLength(2);
    expect(items[0].symbol).toBe('=');
    expect(items[1].symbol).toBe('<');

    const vertSpec = resolveMultimodalSpecForProblem(
      makeMinimalItem({
        stemText: '用竖式计算两位数进位加法：38 + 27 = ?',
      })
    );
    expect(vertSpec.render_mode).toBe('whiteboard_tutor');
    expect(vertSpec.subtype).toBe('vertical_arith');
    expect(vertSpec.payload.result).toBe(65);
    expect(vertSpec.payload.hasCarryOrBorrow).toBe(true);
    expect(vertSpec.quiz.options[vertSpec.quiz.correct_index]).toBe('55');
  });

  it('synthesizes exact planar_25d payloads for make_ten, clock_elapsed, ruler_measure, and fraction_shade', () => {
    const make10 = resolveMultimodalSpecForProblem(
      makeMinimalItem({ stemText: '用凑十法计算 8 + 5 等于多少？' })
    );
    expect(make10.render_mode).toBe('planar_25d');
    expect(make10.subtype).toBe('make_ten');
    expect(make10.payload).toMatchObject({ a: 8, b: 5, need: 2, rest: 3, result: 13 });

    const clock = resolveMultimodalSpecForProblem(
      makeMinimalItem({ stemText: '小明 7:45 出发，经过 35 分钟到达学校，到达时间是几时几分？' })
    );
    expect(clock.render_mode).toBe('planar_25d');
    expect(clock.subtype).toBe('clock_elapsed');
    expect(clock.payload).toMatchObject({
      startHour: 7,
      startMin: 45,
      deltaMin: 35,
      endHour: 8,
      endMin: 20,
      toWhole: 15,
      afterWhole: 20,
    });

    const ruler = resolveMultimodalSpecForProblem(
      makeMinimalItem({ stemText: '用直尺量一支铅笔，从刻度 2 到刻度 9，铅笔长几厘米？' })
    );
    expect(ruler.render_mode).toBe('planar_25d');
    expect(ruler.subtype).toBe('ruler_measure');
    expect(ruler.payload).toMatchObject({ startCm: 2, endCm: 9, length: 7 });

    const frac = resolveMultimodalSpecForProblem(
      makeMinimalItem({ stemText: '把一个蛋糕平均分，涂色部分占 3/4，还剩几分之几？' })
    );
    expect(frac.render_mode).toBe('planar_25d');
    expect(frac.subtype).toBe('fraction_shade');
    expect(frac.payload).toMatchObject({ numerator: 3, denominator: 4 });
  });

  it('synthesizes exact spatial_3d and story_cinema specs across classic traps', () => {
    const vol = resolveMultimodalSpecForProblem(
      makeMinimalItem({
        stemText: '一个长方体木箱长 5 厘米、宽 3 厘米、高 2 厘米，它的体积是多少？',
      })
    );
    expect(vol.render_mode).toBe('spatial_3d');
    expect(vol.subtype).toBe('cuboid_volume');
    expect(vol.payload.volume).toBe(30);

    const snail = resolveMultimodalSpecForProblem(
      makeMinimalItem({
        stemText: '一只蜗牛掉进 10 米深的深井，白天爬 3 米，晚上滑 2 米，第几天能爬出井口？',
      })
    );
    expect(snail.render_mode).toBe('story_cinema');
    expect(snail.subtype).toBe('periodic_climb');
    expect(snail.payload.days).toBe(8);

    const cr = resolveMultimodalSpecForProblem(
      makeMinimalItem({
        stemText: '鸡兔同笼，共有 5 个头，14 只脚，鸡和兔各有多少只？',
      })
    );
    expect(cr.render_mode).toBe('story_cinema');
    expect(cr.subtype).toBe('head_legs_lift');
    expect(cr.payload).toMatchObject({ heads: 5, legs: 14, chickens: 3, rabbits: 2 });

    const queue = resolveMultimodalSpecForProblem(
      makeMinimalItem({
        stemText: '同学们排队做操，小明排第 3 个，小红排第 9 个，他们之间有几人？',
      })
    );
    expect(queue.render_mode).toBe('story_cinema');
    expect(queue.subtype).toBe('queue_between');
    expect(queue.payload).toMatchObject({ posA: 3, posB: 9, between: 5 });

    const meet = resolveMultimodalSpecForProblem(
      makeMinimalItem({
        stemText: '甲乙两人相距 600 米同时相向而行，甲每分钟走 70 米，乙每分钟走 50 米，几分钟相遇？',
      })
    );
    expect(meet.render_mode).toBe('story_cinema');
    expect(meet.subtype).toBe('meet_chase');
    expect(meet.payload).toMatchObject({ mode: 'meet', distance: 600, relSpeed: 120, eventTime: 5 });
  });

  it('extracts meaningful stem clues and guarantees non-empty 4-step guide even for minimal inputs', () => {
    const clues = extractKeyCluesFromStem(
      '小明 7:45 出发，经过 35 分钟到达学校，一共走了 600 米，问到达时间是多少？'
    );
    expect(clues.length).toBeGreaterThanOrEqual(3);
    expect(clues.some((c) => c.includes('7:45'))).toBe(true);
    expect(clues.some((c) => c.includes('35'))).toBe(true);

    const emptySafe = resolveMultimodalSpecForProblem(null);
    expect(emptySafe.thinking_guide.step1_understand.length).toBeGreaterThan(0);
    expect(emptySafe.thinking_guide.step2_breakthrough.length).toBeGreaterThan(0);
    expect(emptySafe.thinking_guide.step3_derivation.length).toBeGreaterThan(0);
    expect(emptySafe.thinking_guide.step4_takeaway.length).toBeGreaterThan(0);
    expect(emptySafe.quiz.options.length).toBeGreaterThanOrEqual(2);
    expect(emptySafe.quiz.correct_index).toBeGreaterThanOrEqual(0);
    expect(emptySafe.quiz.correct_index).toBeLessThan(emptySafe.quiz.options.length);
  });

  it('pickOptimalStageKind strictly routes dedicated 3D & raw LIVE_GEN_3D to classic_3d and curated multimodalSpec lessons to multimodal', () => {
    expect(pickOptimalStageKind(makeMinimalItem({ engineType: 'GRID_FOLD_2D3D' }))).toBe('classic_3d');
    expect(pickOptimalStageKind(makeMinimalItem({ engineType: 'CUBE_NET_FOLD' }))).toBe('classic_3d');
    expect(pickOptimalStageKind(makeMinimalItem({ engineType: 'SOLID_SLICE' }))).toBe('classic_3d');
    expect(pickOptimalStageKind(makeMinimalItem({ engineType: 'CUBE_ROLL_STAMP' }))).toBe('classic_3d');
    expect(pickOptimalStageKind(makeMinimalItem({ engineType: 'LINEAR_MOTION' }))).toBe('classic_3d');

    // Bespoke LIVE_GEN_3D without multimodalSpec -> classic_3d directly!
    expect(
      pickOptimalStageKind(
        makeMinimalItem({
          engineType: 'LIVE_GEN_3D',
          liveGen3D: {
            title: '折纸打孔',
            stemText: '对折打孔',
            summaryText: '展开得 2 孔',
            fullAnswerText: '展开得 2 孔',
            equationLines: [],
            steps: [],
            sceneCode: 'return { update() {} };',
          },
        })
      )
    ).toBe('classic_3d');

    // Curated Grade 1-2 lesson WITH explicit multimodalSpec -> multimodal!
    expect(
      pickOptimalStageKind(
        makeMinimalItem({
          engineType: 'LIVE_GEN_3D',
          liveGen3D: {
            title: '一上数一数',
            stemText: '数一数',
            summaryText: '共 5 个',
            fullAnswerText: '共 5 个',
            equationLines: [],
            steps: [],
            sceneCode: 'return { update() {} };',
          },
          multimodalSpec: { render_mode: 'whiteboard_tutor' },
        })
      )
    ).toBe('multimodal');

    expect(pickOptimalStageKind(makeMinimalItem({ engineType: 'UNIVERSAL_MATH_3D' }))).toBe('multimodal');
    expect(pickOptimalStageKind(makeMinimalItem({ engineType: 'CLOCK_TIME_MONEY_3D' }))).toBe('multimodal');
  });

  it('parseGroupMultiplesFromStem accurately parses user multi-pair multiples problem & equal-groups mul/div', () => {
    const userPhotoStem =
      '松鼠有2只，小鸡有(4)个2只，小鸡的只数是松鼠的(4)倍。松鼠有(2)只，鹅有(3)个(2)只，孔雀1只，猴子3个1只。求倍数关系。';
    const parsed = parseGroupMultiplesFromStem(userPhotoStem);
    expect(parsed).not.toBeNull();
    expect(parsed?.mode).toBe('multiples_pairs');
    if (parsed?.mode === 'multiples_pairs') {
      expect(parsed.pairs).toHaveLength(3);
      expect(parsed.pairs[0]).toMatchObject({
        baseLabel: '松鼠',
        baseCount: 2,
        targetLabel: '小鸡',
        targetCount: 8,
        groupSize: 2,
        groups: 4,
        unit: '只',
      });
      expect(parsed.pairs[1]).toMatchObject({
        baseLabel: '松鼠',
        baseCount: 2,
        targetLabel: '鹅',
        targetCount: 6,
        groupSize: 2,
        groups: 3,
        unit: '只',
      });
      expect(parsed.pairs[2]).toMatchObject({
        baseLabel: '孔雀',
        baseCount: 1,
        targetLabel: '猴子',
        targetCount: 3,
        groupSize: 1,
        groups: 3,
        unit: '只',
      });
    }

    // Equal-groups multiplication: 4 盒钢笔 × 6 支 = 24 支
    const mul = parseGroupMultiplesFromStem('4 盒钢笔，每盒 6 支，一共有多少支？');
    expect(mul).toMatchObject({
      mode: 'equal_groups',
      groupCount: 4,
      groupSize: 6,
      itemLabel: '钢笔',
      containerLabel: '盒',
      unit: '支',
      total: 24,
      isDivision: false,
    });

    // Equal-groups division: 12 个苹果平均分给 3 个盘子
    const div = parseGroupMultiplesFromStem('12 个苹果平均分给 3 个盘子，每盘放几个？');
    expect(div).toMatchObject({
      mode: 'equal_groups',
      groupCount: 3,
      groupSize: 4,
      itemLabel: '苹果',
      unit: '个',
      total: 12,
      isDivision: true,
    });
  });

  it('parseObjectActionFromStem parses count, add, sub, and compare accurately', () => {
    const count = parseObjectActionFromStem('数一数，草地上有几只小兔？', '数小兔', '草地上有 2 只小兔');
    expect(count).toMatchObject({
      actionKind: 'count',
      itemLabel: '小兔',
      countA: 2,
      unit: '只',
      result: 2,
    });

    const sub = parseObjectActionFromStem('5 个苹果吃掉 2 个，还剩几个？');
    expect(sub).toMatchObject({
      actionKind: 'sub',
      itemLabel: '苹果',
      countA: 5,
      countB: 2,
      unit: '个',
      result: 3,
      formula: '5 - 2 = 3',
    });

    const subMissing = parseObjectActionFromStem('小红有 12 颗糖，给了弟弟一些后还剩 7 颗，给了几颗？');
    expect(subMissing).toMatchObject({
      actionKind: 'sub',
      itemLabel: '糖',
      countA: 12,
      countB: 5,
      result: 5,
      formula: '12 - 7 = 5',
      askTaken: true,
    });

    const add = parseObjectActionFromStem('左边有 3 朵花，右边有 4 朵花，一共有几朵花？');
    expect(add).toMatchObject({
      actionKind: 'add',
      itemLabel: '花',
      countA: 3,
      countB: 4,
      unit: '朵',
      result: 7,
      formula: '3 + 4 = 7',
    });

    const cmp = parseObjectActionFromStem('红花有 9 朵，黄花有 5 朵，红花比黄花多几朵？');
    expect(cmp).toMatchObject({
      actionKind: 'compare',
      itemLabel: '红花',
      itemLabelB: '黄花',
      countA: 9,
      countB: 5,
      unit: '朵',
      result: 4,
      formula: '9 - 5 = 4',
    });
  });

  it('auto-upgrades legacy text-only whiteboard_tutor specs to animated planar_25d while preserving thinking_guide & quiz', () => {
    // 1) Legacy whiteboard_tutor backend spec for user's multiples photo -> upgrades to group_multiples!
    const multiplesItem = makeMinimalItem({
      title: '动物倍数关系',
      stemText:
        '松鼠有2只，小鸡有(4)个2只，小鸡的只数是松鼠的(4)倍。松鼠有(2)只，鹅有(3)个(2)只，孔雀1只，猴子3个1只。求倍数关系。',
      multimodalSpec: {
        render_mode: 'whiteboard_tutor',
        subtype: 'word_board',
        thinking_guide: {
          step1_understand: '后端精编审题文案',
          step2_breakthrough: '后端精编倍数圈组思路',
          step3_derivation: ['8 ÷ 2 = 4', '6 ÷ 2 = 3', '3 ÷ 1 = 3'],
          step4_takeaway: '后端精编口诀',
        },
        quiz: {
          prompt: '小鸡是松鼠的几倍？',
          options: ['4 倍', '3 倍', '2 倍'],
          correct_index: 0,
        },
      },
    });
    const upgradedMult = resolveMultimodalSpecForProblem(multiplesItem);
    expect(upgradedMult.render_mode).toBe('planar_25d');
    expect(upgradedMult.subtype).toBe('group_multiples');
    expect(upgradedMult.thinking_guide.step1_understand).toBe('后端精编审题文案');
    expect(upgradedMult.quiz.prompt).toBe('小鸡是松鼠的几倍？');
    expect((upgradedMult.payload.pairs as unknown[]).length).toBe(3);

    // 2) Legacy whiteboard_tutor catalog spec for《数小兔》-> upgrades to object_action count!
    const rabbitItem = makeMinimalItem({
      title: '数小兔',
      stemText: '数一数，图中有几只小兔？',
      fullAnswerText: '图中有 2 只小兔',
      multimodalSpec: {
        render_mode: 'whiteboard_tutor',
        subtype: 'fill_blank',
        answer: '2只',
        thinking_guide: {
          step1_understand: '数清图中有几只小兔。',
          step2_breakthrough: '一个一个按顺序点数！',
          step3_derivation: ['第 1 只、第 2 只，一共 2 只。'],
          step4_takeaway: '数到 2 就是 2 只小兔！',
        },
      },
    });
    const upgradedRabbit = resolveMultimodalSpecForProblem(rabbitItem);
    expect(upgradedRabbit.render_mode).toBe('planar_25d');
    expect(upgradedRabbit.subtype).toBe('object_action');
    expect(upgradedRabbit.payload).toMatchObject({ actionKind: 'count', itemLabel: '小兔', countA: 2 });
    expect(upgradedRabbit.thinking_guide.step2_breakthrough).toBe('一个一个按顺序点数！');
  });

  it('pickVisualEmoji maps elementary math object labels to vivid icons with safe default', () => {
    expect(pickVisualEmoji('松鼠')).toBe('🐿️');
    expect(pickVisualEmoji('小鹿')).toBe('🦌');
    expect(pickVisualEmoji('小鸡')).toBe('🐥');
    expect(pickVisualEmoji('白鹅')).toBe('🦢');
    expect(pickVisualEmoji('鹅')).toBe('🦢');
    expect(pickVisualEmoji('小羊')).toBe('🐑');
    expect(pickVisualEmoji('孔雀')).toBe('🦚');
    expect(pickVisualEmoji('猴子')).toBe('🐒');
    expect(pickVisualEmoji('小兔')).toBe('🐰');
    expect(pickVisualEmoji('苹果')).toBe('🍎');
    expect(pickVisualEmoji('钢笔')).toBe('✏️');
    expect(pickVisualEmoji('尺子')).toBe('📏');
    expect(pickVisualEmoji('书包')).toBe('🎒');
    expect(pickVisualEmoji('橡皮')).toBe('🧼');
    expect(pickVisualEmoji('笔记本')).toBe('📓');
    expect(pickVisualEmoji('卡片')).toBe('🃏');
    expect(pickVisualEmoji('硬币')).toBe('🪙');
    expect(pickVisualEmoji('握手')).toBe('🤝');
    expect(pickVisualEmoji('套圈')).toBe('⭕');
    expect(pickVisualEmoji('气球')).toBe('🎈');
    expect(pickVisualEmoji('未知对象')).toBe('🔵');
  });

  it('parseDynamicSceneFromStem & adaptLessonSpec handle carnival 8-animal ring-toss (target 52) and auto-upgrade legacy whiteboard specs', () => {
    const ringTossStem =
      '游乐场套圈游戏：小鹿11分、小熊13分、小兔16分、小狗20分、白鹅29分、小猴32分、小猫36分、小羊41分。奇思套中了2只不同的动物，总得分是52分，他可能套中了哪两只？';

    // 1) Direct offline synthesis
    const synthesized = adaptLessonSpec(makeMinimalItem({ title: '游乐场套圈游戏', stemText: ringTossStem }));
    expect(synthesized.render_mode).toBe('planar_25d');
    expect(synthesized.subtype).toBe('dynamic_scene');
    const payload = synthesized.payload as unknown as DynamicScenePayload;
    expect(payload.backdrop).toBe('carnival');
    expect(payload.entities).toHaveLength(8);
    expect(payload.entities.map((e) => e.label)).toEqual([
      '小鹿',
      '小熊',
      '小兔',
      '小狗',
      '白鹅',
      '小猴',
      '小猫',
      '小羊',
    ]);
    expect(payload.entities.map((e) => e.emoji)).toEqual(['🦌', '🐻', '🐰', '🐶', '🦢', '🐒', '🐱', '🐑']);
    expect(payload.sceneSteps).toHaveLength(4);
    const step2Arcs = payload.sceneSteps[2].arcs ?? [];
    expect(step2Arcs.map((a) => a.label)).toEqual(['11 + 41 = 52', '16 + 36 = 52', '20 + 32 = 52']);
    expect(payload.sceneSteps[2].ringIds).toHaveLength(6);
    expect(payload.sceneSteps[1].crossIds).toEqual(['e2', 'e5']); // 小熊 13分, 白鹅 29分

    // 2) Legacy whiteboard_tutor / word_board backend spec -> auto-upgraded to planar_25d / dynamic_scene while preserving guide & quiz!
    const legacyItem = makeMinimalItem({
      title: '游乐场套圈游戏',
      stemText: ringTossStem,
      multimodalSpec: {
        render_mode: 'whiteboard_tutor',
        subtype: 'word_board',
        thinking_guide: {
          step1_understand: '后端原版审题文案',
          step2_breakthrough: '后端原版个位配对思路',
          step3_derivation: ['11+41=52', '16+36=52', '20+32=52'],
          step4_takeaway: '后端原版口诀',
        },
        quiz: {
          prompt: '一共能配出几种 52 分？',
          options: ['3 种', '2 种', '1 种'],
          correct_index: 0,
        },
      },
    });
    const upgraded = adaptLessonSpec(legacyItem);
    expect(upgraded.render_mode).toBe('planar_25d');
    expect(upgraded.subtype).toBe('dynamic_scene');
    expect(upgraded.thinking_guide.step1_understand).toBe('后端原版审题文案');
    expect(upgraded.quiz.prompt).toBe('一共能配出几种 52 分？');
    expect((upgraded.payload as unknown as DynamicScenePayload).entities).toHaveLength(8);
    expect((upgraded.payload as unknown as DynamicScenePayload).sceneSteps[2].arcs).toHaveLength(3);

    // 3) Backend dynamic_scene payload nested inside payload.params with snake_case keys hydrates faithfully
    const backendNested = adaptLessonSpec(
      makeMinimalItem({
        stemText: '商店选两样文具刚好花 10 元',
        multimodalSpec: {
          render_mode: 'planar_25d',
          subtype: 'dynamic_scene',
          payload: {
            params: {
              backdrop: 'shop',
              banner: '🛍️ 刚好花 10 元',
              entities: [
                { id: 'a', label: '笔记本', value: '7元' },
                { id: 'b', label: '橡皮', value: '3元' },
              ],
              scene_steps: [
                { caption: '看清文具价钱' },
                { caption: '7 + 3 = 10', ring_ids: ['a', 'b'], arcs: [{ from: 'a', to: 'b', label: '7 + 3 = 10' }] },
              ],
            },
          },
        },
      })
    );
    expect(backendNested.render_mode).toBe('planar_25d');
    expect(backendNested.subtype).toBe('dynamic_scene');
    const nestedP = backendNested.payload as unknown as DynamicScenePayload;
    expect(nestedP.backdrop).toBe('shop');
    expect(nestedP.entities[0].emoji).toBe('📓');
    expect(nestedP.entities[1].emoji).toBe('🧼');
    expect(nestedP.sceneSteps[1].ringIds).toEqual(['a', 'b']);

    // 4) Fallback parseDynamicSceneFromStem never produces empty stage even on minimal text
    const minimalDyn = parseDynamicSceneFromStem('把两个条件合起来思考一下', '答案 15', '8 + 7 = 15');
    expect(minimalDyn.entities.length).toBeGreaterThanOrEqual(2);
    expect(minimalDyn.sceneSteps).toHaveLength(4);
  });
});
