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
