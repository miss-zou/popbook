import { describe, expect, it } from 'vitest';
import {
  classifyProblemRenderMode,
  RENDER_MODE_CATALOG,
  ROUTER_DEMO_PRESETS,
} from './renderModeRouter';

describe('renderModeRouter — 小学数学多模态呈现四分类路由引擎单测', () => {
  it('defines mutually exclusive & exhaustive 4-category cognitive catalog with whiteboard_tutor first', () => {
    expect(RENDER_MODE_CATALOG.map((c) => c.category)).toEqual([
      'whiteboard_tutor',
      'planar_25d',
      'spatial_3d',
      'story_cinema',
    ]);
    for (const item of RENDER_MODE_CATALOG) {
      expect(item.cognitiveBottleneck.length).toBeGreaterThan(10);
      expect(item.label.length).toBeGreaterThan(4);
    }
  });

  it('routes whiteboard_tutor problems accurately (comparison ○, vertical carry/borrow, clever calc, fill-in-blank)', () => {
    const cases = [
      '在 ○ 里填上 “>”“<” 或 “=”，并与同伴说一说：34 + 29 ○ 29 + 34',
      '用竖式计算 38 + 27，注意满十进位。',
      '用简便计算/巧算：25 × 17 × 4 等于多少？',
      '算一算，直接写出得数：49 - 37 = （ ）',
      '括号里最大能填几？（ ）× 6 < 40',
      '38 + 27 = ?',
    ];
    for (const stem of cases) {
      const res = classifyProblemRenderMode(stem);
      expect(res.category).toBe('whiteboard_tutor');
      expect(res.matchedSignals.length).toBeGreaterThan(0);
      expect(res.fallbackToLlmFirstToken).toBe(false);
      expect(res.latencyMs).toBeGreaterThan(0);
      expect(res.latencyMs).toBeLessThan(10);
    }
  });

  it('routes spatial_3d problems accurately (3-view blocks, volume, folding nets, solid cuts, scale)', () => {
    const cases = [
      '用小正方体搭积木，从正面看是5格，从上面看是5格，从右面看是4格，一共几块？',
      '一个长方体长3厘米、宽2厘米、高2厘米，它的体积是多少立方厘米？',
      '把下面正方体展开图折叠成正方体后，与3号面相对的面是几号？',
      '把一根圆柱形木料锯成3段，表面积增加了12平方分米。',
      '天平左边放1个西瓜，右边放3个橙子正好平衡。',
      '小正方体骰子向前翻滚两格后，朝上的点数是几？',
    ];
    for (const stem of cases) {
      const res = classifyProblemRenderMode(stem);
      expect(res.category).toBe('spatial_3d');
      expect(res.matchedSignals.length).toBeGreaterThan(0);
      expect(res.fallbackToLlmFirstToken).toBe(false);
    }
  });

  it('routes planar_25d manipulative problems accurately (make-10, clock, ruler, fractions, symmetry, charts)', () => {
    const cases = [
      '用凑十法计算 8 + 5 等于多少？',
      '钟面上现在是 7 时 45 分，过 35 分钟是几时几分？',
      '用直尺量一量这支铅笔长多少厘米几毫米？',
      '把一个圆平均分成 4 份，涂色部分占整体的几分之几？',
      '画出下面轴对称图形的另一半，并向右平移 4 格。',
      '小明买文具付了 10 元，找回 3 元 5 角，元角分换算一共花了多少钱？',
      '根据条形图统计图回答：二班比一班多几人？',
    ];
    for (const stem of cases) {
      const res = classifyProblemRenderMode(stem);
      expect(res.category).toBe('planar_25d');
      expect(res.matchedSignals.length).toBeGreaterThan(0);
      expect(res.fallbackToLlmFirstToken).toBe(false);
    }
  });

  it('routes story_cinema problems accurately (snail well, chicken-rabbit, motion, train, queue, trees, cycles)', () => {
    const cases = [
      '蜗牛爬 10 米深的井，白天爬 3 米，晚上滑 2 米，几天爬出？',
      '鸡兔同笼，共有 5 个头、14 只脚，鸡和兔各几只？',
      '甲乙两人从两地相向而行，甲每分钟走 60 米，乙每分钟走 40 米，几分钟后相遇？',
      '一列火车长 120 米，通过一座 480 米长的大桥，需要多少秒？',
      '小朋友排队买票，小明排第 3 到第 12 之间有几个人？',
      '在一条小路一旁植树，每隔 5 米栽一棵，两端都栽共栽多少棵？',
      '平底锅每次最多烙 2 张烙饼，两面都要烙，烙 3 张饼最少需要几分钟？',
      '红黄蓝灯笼照这样排下去，第 28 个是什么颜色？',
    ];
    for (const stem of cases) {
      const res = classifyProblemRenderMode(stem);
      expect(res.category).toBe('story_cinema');
      expect(res.matchedSignals.length).toBeGreaterThan(0);
      expect(res.fallbackToLlmFirstToken).toBe(false);
    }
  });

  it('uses whiteboard_tutor as universal fallback ace and respects has3DDiagramHint override', () => {
    // Generic text without keywords + 3D diagram hint -> spatial_3d
    const hinted = classifyProblemRenderMode('请你仔细观察下图，数一数一共有几个？', true);
    expect(hinted.category).toBe('spatial_3d');
    expect(hinted.matchedSignals).toContain('3D 题图结构提示');
    expect(hinted.fallbackToLlmFirstToken).toBe(false);

    // Multiples / equal-groups & concrete object count/add/sub/compare -> planar_25d animation!
    const multiples = classifyProblemRenderMode(
      '松鼠有2只，小鸡有(4)个2只，小鸡的只数是松鼠的(4)倍。求倍数关系。',
      false
    );
    expect(multiples.category).toBe('planar_25d');
    expect(multiples.matchedSignals).toContain('倍数与分组乘除');

    const objectSub = classifyProblemRenderMode(
      '小红有 12 颗糖，给了弟弟一些后还剩 7 颗，给了几颗？',
      false
    );
    expect(objectSub.category).toBe('planar_25d');
    expect(objectSub.matchedSignals).toContain('实物点数增减比多少');

    // Carnival ring-toss pairing scene -> planar_25d interactive animation!
    const ringToss = classifyProblemRenderMode(
      '游乐场套圈游戏：小鹿11分、小熊13分、小兔16分、小狗20分、白鹅29分、小猴32分、小猫36分、小羊41分。奇思套中了2只不同的动物，总得分是52分，他可能套中了哪两只？',
      false
    );
    expect(ringToss.category).toBe('planar_25d');
    expect(ringToss.matchedSignals).toContain('互动场景配对与组合');
    expect(ringToss.fallbackToLlmFirstToken).toBe(false);

    // Unmatched non-empty word/story problem -> flipped fallback defaults to animated planar_25d (never dry text!)
    const fallback = classifyProblemRenderMode('已知甲数与乙数的关系满足某种规律，请你根据条件推理结论。', false);
    expect(fallback.category).toBe('planar_25d');
    expect(fallback.matchedSignals).toEqual([]);
    expect(fallback.fallbackToLlmFirstToken).toBe(true);

    // Empty string without hint -> safe whiteboard_tutor fallback
    const empty = classifyProblemRenderMode('');
    expect(empty.category).toBe('whiteboard_tutor');
    expect(empty.fallbackToLlmFirstToken).toBe(true);
  });

  it('classifies all 8 showcase presets into their exact target categories', () => {
    expect(ROUTER_DEMO_PRESETS).toHaveLength(8);
    for (const preset of ROUTER_DEMO_PRESETS) {
      const res = classifyProblemRenderMode(preset.question);
      expect(res.category).toBe(preset.expectedCategory);
      expect(res.fallbackToLlmFirstToken).toBe(false);
    }
  });
});
