import { describe, expect, it } from 'vitest';
import { POPBOOK_LIBRARY } from '../data/bsdb_library';
import { buildLiveNarration } from './narrator';
import { buildSolutionScript } from './solutionScript';
import { solveCubeNet, solveGridFold, solveLinearMotion, solveSolidSlice } from './solvers';
import { solveCubeRoll } from './cubeRollSolver';
import { toSpokenText } from './spokenText';

describe('toSpokenText — 数学讲题口语化清洗层完备测试', () => {
  it('剔除标题方括号装饰、工程标签与前导图标，保留核心自然语句', () => {
    expect(
      toSpokenText(
        '【课本P14真题 (1-4-1型) · 解答】能围成正方体，三组相对面分别为：1号面 ⇔ 5号面。'
      )
    ).toBe('能围成正方体，三组相对面分别为：1 号面和 5 号面相对。');

    expect(toSpokenText('【当前纸面实时解答】✅ 能完全重合！')).toBe('能完全重合！');
    expect(toSpokenText('💡 ★ 🤔 先想一想：折过去能重合吗？')).toBe(
      '先想一想：折过去能重合吗？'
    );
    expect(toSpokenText('（1）估计在何处相遇？（2）出发后多长时间相遇？')).toBe(
      '第 1 问，估计在何处相遇？第 2 问，出发后多长时间相遇？'
    );
  });

  it('转换折线竖线与数值/角度区间', () => {
    expect(toSpokenText('折线在第 2｜3 列之间')).toBe('折线在第 2 列和第 3 列之间');
    expect(toSpokenText('2｜3列')).toBe('第 2 列和第 3 列之间');
    expect(toSpokenText('第 1|2 行之间')).toBe('第 1 行和第 2 行之间');
    expect(toSpokenText('自由滑动切刀倾角 0°～90°')).toBe('自由滑动切刀倾角 0 度到 90 度');
    expect(toSpokenText('标有 1～6 号面')).toBe('标有 1 到 6 号面');
  });

  it('转换相对面双向箭头与推导/落点箭头，不产生重复动词', () => {
    expect(toSpokenText('1号面 ⇔ 5号面')).toBe('1 号面和 5 号面相对');
    expect(toSpokenText('1⇔5，2 ⇔ 4，3⇔6')).toBe(
      '1 号和 5 号相对，2 号和 4 号相对，3 号和 6 号相对'
    );
    expect(toSpokenText('第 4 列离折线 2 格→落到第 1 列')).toBe(
      '第 4 列离折线 2 格，落到第 1 列'
    );
    expect(toSpokenText('第 2 行第 3 列→第 2 列')).toBe('第 2 行第 3 列，落到第 2 列');
    expect(toSpokenText('70x + 50x = 840 ⇒ 120x = 840 ⇒ x = 7')).toBe(
      '70 x 加 50 x 等于 840，所以 120 x 等于 840，所以 x 等于 7'
    );
  });

  it('转换速度单位、紧跟数字的英文单位与角度符号，不误伤未知数 x', () => {
    expect(toSpokenText('淘气（70m/分）比笑笑（80米/分）慢')).toBe(
      '淘气，每分钟 70 米，比笑笑，每分钟 80 米，慢'
    );
    expect(toSpokenText('高铁速度 630千米/时')).toBe('高铁速度 每小时 630 千米');
    expect(toSpokenText('总长 840m，走了 490m，追及 3360m，折起 90°')).toBe(
      '总长 840 米，走了 490 米，追及 3360 米，折起 90 度'
    );
  });

  it('转换代数方程与四则运算算式为自然老师口语', () => {
    expect(toSpokenText('70x + 50x = 840')).toBe('70 x 加 50 x 等于 840');
    expect(toSpokenText('80x − 60x = 840')).toBe('80 x 减 60 x 等于 840');
    expect(toSpokenText('80x - 60x = 840')).toBe('80 x 减 60 x 等于 840');
    expect(toSpokenText('120x = 840')).toBe('120 x 等于 840');
    expect(toSpokenText('x = 7')).toBe('x 等于 7');
    expect(toSpokenText('70 × 7 = 490')).toBe('70 乘 7 等于 490');
    expect(toSpokenText('300 ÷ (60 + 40) = 3')).toBe('300 除以，60 加 40 的和，等于 3');
    expect(toSpokenText('2×2 + 1 − 原列')).toBe('2 乘 2 加 1，减原来的列');
  });

  it('处理括号韵律优化与幂等性（二次调用结果完全一致）', () => {
    const sample =
      '当前展开图：课本P14真题（1-4-1型）。淘气走了 70 × 7 = 490（m），恰好在「邮局」处相遇！';
    const once = toSpokenText(sample);
    expect(once).toBe(
      '当前展开图：课本第 14 页真题。淘气走了 70 乘 7 等于 490 米，恰好在邮局处相遇！'
    );
    expect(toSpokenText(once)).toBe(once);
  });

  it('转换圆面积 π/平方/立方单位、分数与有余数除法省略号为自然老师口语', () => {
    expect(toSpokenText('S = πr × r = πr² = 3.14 × 4² = 50.24 cm²')).toBe(
      'S 等于 派 r 乘 r 等于 派 r 的平方 等于 3.14 乘 4 的平方 等于 50.24 平方厘米'
    );
    expect(toSpokenText('V石 = 150 × 2 = 300（cm³），上升 Δh = 2 cm')).toBe(
      'V石 等于 150 乘 2 等于 300 立方厘米，上升 高度差 等于 2 厘米'
    );
    expect(toSpokenText('18 ÷ (1 - 2/5) = 30 升')).toBe(
      '18 除以，1 减 5 分之 2 的差，等于 30 升'
    );
    expect(toSpokenText('23 ÷ 5 = 4（盘）…… 3（个）')).toBe(
      '23 除以 5 等于 4 盘 余 3 个'
    );
  });

  it('转换电子钟表时刻、地图比例尺、角度符号、绝对值与平方指数为自然老师口语', () => {
    expect(toSpokenText('从 8:40 到 9:00 经过 20 分钟，8:00 整时出发')).toBe(
      '从 8 点 40 分 到 9 点整 经过 20 分钟，8 点整 整时出发'
    );
    expect(toSpokenText('比例尺 1:500000，浓缩汁与水之比是 2 : 3')).toBe(
      '比例尺 1 比 500000，浓缩汁与水之比是 2 比 3'
    );
    expect(toSpokenText('锐角 ∠1 = 60°，|105° - 180°| = 75°，2² × 3 = 12')).toBe(
      '锐角 角 1 等于 60 度，105 度 减 180 度 的绝对值，等于 75 度，2 的平方 乘 3 等于 12'
    );
  });

  it('将独立「2 + 量词」自然转换为「两 + 量词」，且严格保护多位数字、小数、序数、算式等号结果与度量衡单位', () => {
    expect(toSpokenText('2 条腿、2 本书、2 次、2 步、2 份')).toBe(
      '两条腿、两本书、两次、两步、两份'
    );
    expect(toSpokenText('每换 1 只添 2 条腿，每个抽屉先放 2 本书，印出 2 次')).toBe(
      '每换 1 只添两条腿，每个抽屉先放两本书，印出两次'
    );
    // 边界保护：多位数字与小数不转
    expect(toSpokenText('12 条腿，22 本书，0.2 倍，2.5 倍')).toBe(
      '12 条腿，22 本书，0.2 倍，2.5 倍'
    );
    // 边界保护：序数或编号不转
    expect(toSpokenText('第 2 步，第 2 次，第 2 个，第 2 层，第 2 排，2 号位')).toBe(
      '第 2 步，第 2 次，第 2 个，第 2 层，第 2 排，2 号位'
    );
    // 边界保护：算式等号结果与度量衡单位不转
    expect(toSpokenText('4 ÷ 2 = 2（本），1 + 1 = 2（个）')).toBe(
      '4 除以 2 等于 2 本，1 加 1 等于 2 个'
    );
    expect(toSpokenText('2 厘米、2 米、2 千米、2 克、2 千克、2 吨、2 升、2 毫升、2 元、2 角、2 分、2 时、2 秒、2 度')).toBe(
      '2 厘米、2 米、2 千米、2 克、2 千克、2 吨、2 升、2 毫升、2 元、2 角、2 分、2 时、2 秒、2 度'
    );
    // 二次调用 100% 幂等
    const samples = [
      '每换 1 只添 2 条腿',
      '4 ÷ 2 = 2（本）',
      '第 2 步落在 2 号位',
      '12 条腿与 0.2 倍',
    ];
    for (const raw of samples) {
      const once = toSpokenText(raw);
      expect(toSpokenText(once)).toBe(once);
    }
  });

  it('清理重复单位 1 病句、重复时间词「时」、汉字数字粘连与叠用标点', () => {
    expect(toSpokenText('把原来整桶水（单位“1”）看作单位“1”')).toBe(
      '把原来一整桶水看作单位 1'
    );
    expect(toSpokenText('把原来整桶水，单位 1，看作单位 1')).toBe(
      '把原来一整桶水看作单位 1'
    );
    expect(toSpokenText('在 3 时 30 分 时，时针与分针夹角是多少')).toBe(
      '在 3 时 30 分，时针与分针夹角是多少'
    );
    expect(toSpokenText('在 3 点 30 分 时')).toBe('在 3 时 30 分');
    expect(toSpokenText('落在2！。真的吗？。')).toBe('落在 2！真的吗？');
    expect(toSpokenText('落在「2」（目标「蓝」面贴地盖章！）。')).toBe(
      '落在 2，目标蓝面贴地盖章！'
    );
  });

  it('一二年级 1,054 题全量扫描回归：数学图形占位符、对错号、中文省略号、列表竖线、配对破折号与填空横线括号 100% 自然朗读且幂等', () => {
    // 1. 数学图形占位符（□ / ○ / △ / ★ / ☆），同时保留纯装饰星标被删除
    expect(
      toSpokenText('已知★+★=12，△+△+△+△=12，求★和△分别代表的数。')
    ).toBe(
      '已知五角星 加 五角星 等于 12，三角形 加 三角形 加 三角形 加 三角形 等于 12，求五角星和三角形分别代表的数。'
    );
    expect(
      toSpokenText('在○里填上“>”“<”或“=”，在□里填上合适的数：7○3，2>□')
    ).toBe('在圆圈里填上 大于 小于 或 等于，在方框里填上合适的数：7 圆圈 3，2 大于 方框');
    expect(toSpokenText('5-□=□，1+3=□，5个□，8个○，3个△，画△，★ = 6')).toBe(
      '5 减 方框 等于 方框，1 加 3 等于 方框，5个方框，8个圆圈，3个三角形，画三角形，五角星 等于 6'
    );

    // 2. 对号 √ 和错号 (×) 不误读为根号和乘
    expect(toSpokenText('在□里画“√”，判断：3(×)、1(×)，画“×”或打“×”')).toBe(
      '在方框里画对号，判断：3，打叉，1，打叉，画错号或打叉'
    );
    expect(toSpokenText('5(√) 对了，2 × 3 = 6')).toBe('5，打对号，对了，2 乘 3 等于 6');

    // 3. 中文省略号 …… 只在有余数除法语境读“余”，其余转为自然逗号停顿
    expect(toSpokenText('余1根、余2根、余3根……可再添1根')).toBe(
      '余 1根、余 2根、余 3根，可再添 1根'
    );
    expect(toSpokenText('一千，二千，三千……九千')).toBe('一千，二千，三千，九千');
    expect(toSpokenText('7 ÷ 2 = 3……1，9 ÷ 4 = 2……□')).toBe(
      '7 除以 2 等于 3 余 1，9 除以 4 等于 2 余 方框'
    );

    // 4. 中文列表竖线 | 不误读为“的绝对值”
    expect(toSpokenText('上：十字 | 细长条 | 长方形 | 熊形')).toBe(
      '上：十字，细长条，长方形，熊形'
    );
    expect(toSpokenText('|A - B| = 5')).toBe('A 减 B 的绝对值，等于 5');

    // 5. 箭头 ←、配对破折号 —/——、vs、填空横线 ____、空括号 ()、范围 1-7号、“-”是减号、每次 -1、第1、2组
    expect(toSpokenText('正方形←蓝正方体')).toBe('正方形，对应 蓝正方体');
    expect(toSpokenText('1架飞机—1，卷笔刀—8，方法一——画图')).toBe(
      '1架飞机 对应 1，卷笔刀 对应 8，方法一，画图'
    );
    expect(toSpokenText('乘法 vs 加法')).toBe('乘法 对比 加法');
    expect(toSpokenText('门高约2____，一共有____个，3 + ____ = 8')).toBe(
      '门高约 2 空格，一共有 几 个，3 加 几 等于 8'
    );
    expect(toSpokenText('（）个千，1000+900+（）+（）')).toBe(
      '几个千，1000 加 900 加 几 加 几'
    );
    expect(toSpokenText('1-7号图形，“-”是减号，每次 -1，第1、2组')).toBe(
      '1 到 7 号图形，短横线是减号，每次减 1，第 1、2组'
    );

    // 全部新增场景严格满足二次调用 100% 幂等且零禁止符号残留
    const newSamples = [
      '已知★+★=12，△+△+△+△=12，求★和△分别代表的数。',
      '在○里填上“>”“<”或“=”，在□里填上合适的数：7○3，2>□',
      '5-□=□',
      '在□里画“√”，3(×)、1(×)',
      '余1根、余2根、余3根……可再添1根',
      '一千，二千，三千……九千',
      '上：十字 | 细长条 | 长方形 | 熊形',
      '正方形←蓝正方体，1架飞机—1，乘法 vs 加法',
      '门高约2____，（）个千，1000+900+（）+（），1-7号图形，“-”是减号，每次 -1，第1、2组',
    ];
    for (const raw of newSamples) {
      const once = toSpokenText(raw);
      expect(once).not.toMatch(/[□○◯△★☆√×←—_|……]/);
      expect(toSpokenText(once)).toBe(once);
    }
  });

  it('全题库 95 门标准课（覆盖 1～6 年级 12 册与全部 16 大引擎）的所有动画讲解步骤与探究字幕 100% 零机械符号残留且完全幂等', () => {
    const forbiddenSymbols = /[｜|⇔↔→⇒【】（）()/／×÷−°～~π²³⁴⁵⁶Δ≈≠＜＞＝∠⊥℃±⌈⌉:✅💡★☆□🤔]/;
    expect(POPBOOK_LIBRARY.length).toBe(95);

    for (const item of POPBOOK_LIBRARY) {
      const gridParams = item.gridFold ?? null;
      const gridSolution = gridParams ? solveGridFold(gridParams) : null;
      const motionParams = item.linearMotion ?? null;
      const motionSolution = motionParams ? solveLinearMotion(motionParams) : null;
      const cubeParams = item.cubeNet ?? null;
      const cubeSolution = cubeParams ? solveCubeNet(cubeParams) : null;
      const sliceParams = item.solidSlice ?? null;
      const sliceSolution = sliceParams ? solveSolidSlice(sliceParams) : null;
      const rollParams = item.cubeRoll ?? null;
      const rollSolution = rollParams ? solveCubeRoll(rollParams) : null;

      const narration = buildLiveNarration(item, {
        gridParams,
        gridSolution,
        motionParams,
        motionSolution,
        cubeParams,
        cubeSolution,
        sliceParams,
        sliceSolution,
        rollParams,
        rollSolution,
      });

      const script = buildSolutionScript(item, {
        gridParams,
        gridSolution,
        motionParams,
        motionSolution,
        cubeParams,
        cubeSolution,
        sliceParams,
        sliceSolution,
        rollParams,
        rollSolution,
      });

      const allRawTexts = [
        item.stemText,
        narration.clueText,
        narration.fullAnswerText,
        ...narration.acts.map((a) => a.subtitle),
        ...script.steps.map((s) => s.text),
        ...script.steps.map((s) => s.formula).filter((f): f is string => Boolean(f)),
      ];

      for (const raw of allRawTexts) {
        const spoken = toSpokenText(raw);
        expect(spoken.length).toBeGreaterThan(0);
        expect(spoken).not.toMatch(forbiddenSymbols);
        // Must not contain raw "= " or "+" math symbols either
        expect(spoken).not.toMatch(/[+=]/);
        // Must be strictly idempotent
        expect(toSpokenText(spoken)).toBe(spoken);
      }
    }
  });
});
