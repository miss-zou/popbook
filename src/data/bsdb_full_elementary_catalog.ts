import {
  ActDefinition,
  EngineType,
  FollowUpQuiz,
  PopbookProblemItem,
  TextbookMeta,
} from '../core/schema';
import { BarFractionParams, CountersBlocksParams } from '../core/numberAlgebraSolvers';
import { BalanceLogicParams, MotionExtendedParams } from '../core/logicMotionExtSolvers';
import { PlaneMorpherParams, VoxelContainerParams } from '../core/geometrySolidExtSolvers';
import { DataCoordsParams, UniversalMathParams } from '../core/dataUniversalSolvers';

/**
 * Full Elementary Engine Type union across Wave 0 + Wave 1 + Wave 2 + Wave 3.
 * Ready for drop-in registration in schema.ts & App.tsx during final assembly!
 */
export type Wave123EngineType =
  | EngineType
  | 'COUNTERS_BLOCKS_3D'
  | 'BAR_FRACTION_3D'
  | 'BALANCE_LOGIC_3D'
  | 'MOTION_EXTENDED_3D'
  | 'PLANE_MORPHER_3D'
  | 'VOXEL_CONTAINER_3D'
  | 'DATA_COORDS_3D'
  | 'UNIVERSAL_MATH_3D';

export type PlaneMorpherCatalogParams = PlaneMorpherParams;
export type VoxelContainerCatalogParams = VoxelContainerParams;

export interface BsdbCatalogProblemItem
  extends Omit<PopbookProblemItem, 'engineType'> {
  id: string;
  title: string;
  badge: string;
  stemText: string;
  engineType: Wave123EngineType;
  textbookMeta: TextbookMeta;
  commonMisconception: string;
  acts: ActDefinition[];
  clueText: string;
  fullAnswerText: string;
  followUpQuiz: FollowUpQuiz;

  // Wave 1-3 Engine Parameter Payloads
  countersBlocks?: CountersBlocksParams;
  barFraction?: BarFractionParams;
  balanceLogic?: BalanceLogicParams;
  motionExtended?: MotionExtendedParams;
  planeMorpher?: PlaneMorpherCatalogParams;
  voxelContainer?: VoxelContainerCatalogParams;
  dataCoords?: DataCoordsParams;
  universalMath?: UniversalMathParams;
}

/**
 * 北师大版小学数学 1～6 年级全域新增标准课包（Wave 1～3 全引擎经典代表真题）
 */
export const BSDB_WAVE123_ITEMS: BsdbCatalogProblemItem[] = [
  // =========================================================================
  // 1. 一年级上册《凑十法：9加6等于几》（COUNTERS_BLOCKS_3D）
  // =========================================================================
  {
    id: 'bsdb_1a_p79_make_ten_9_6',
    title: '有几瓶牛奶：凑十法算 9 + 6',
    badge: '北师大真题 · 一上P79',
    stemText:
      '左边盒子里有 9 瓶牛奶，右边盒子里有 6 瓶牛奶，一共有几瓶牛奶？用 3D 十格框摆一摆，看看怎样“凑成十”算得最快！',
    engineType: 'COUNTERS_BLOCKS_3D',
    textbookMeta: {
      publisher: '北师大版',
      editionLabel: '2024新课标版（一上）',
      grade: '一年级',
      semester: '上册',
      unitTitle: '第七单元 加与减（二）',
      lessonTitle: '有几瓶牛奶（9加几凑十法）',
      printPage: 79,
    },
    countersBlocks: {
      mode: 'make_ten_add',
      operandA: 9,
      operandB: 6,
      itemLabel: '牛奶块',
      unitLabel: '瓶',
    },
    commonMisconception:
      '容易一瓶一瓶掰手指硬数容易数漏，或把 6 拆成 2 和 4 导致左盒放不下；记住“看大数 9，差 1 凑成 10，分小数 6 成 1 和 5”！',
    acts: [
      {
        id: 'act1_tenframe_look',
        title: '第 1 幕 · 看左框差几满十',
        subtitle: '左十格框装了 9 瓶蓝牛奶，还差几个空格就能凑满整整 10 瓶？',
        cameraPreset: 'iso_45',
        defaultProgress: 0,
        quickQuestion: {
          prompt: '左边十格框里已经有 9 瓶牛奶，从右边 6 瓶里搬几瓶过来刚好装满 10 瓶？',
          options: ['搬 1 瓶', '搬 2 瓶', '搬 5 瓶'],
          correctIndex: 0,
          feedbackCorrect: '太棒啦！9 和 1 凑成 10，右边的 6 分成 1 和 5！',
          feedbackRetry: '数一数左边十格框里还空着几个小方格？',
        },
      },
      {
        id: 'act2_move_one',
        title: '第 2 幕 · 搬 1 瓶凑满整十',
        subtitle: '把 6 分成 1 和 5，1 瓶飞进左框凑满 10 瓶（9 + 1 = 10），右框还剩 5 瓶！',
        cameraPreset: 'iso_45',
        defaultProgress: 0.56,
      },
      {
        id: 'act3_ten_plus_five',
        title: '第 3 幕 · 整十加零头得 15',
        subtitle: '1 个十加 5 个一，10 + 5 = 15 瓶，一眼报出答案！',
        cameraPreset: 'top_ortho',
        defaultProgress: 1,
      },
    ],
    clueText: '看大数，分小数，凑成十，加剩数：9 差 1 到 10，就把 6 拆成 1 和 5。',
    fullAnswerText:
      '把 6 分成 1 和 5，先算 9 + 1 = 10，再算 10 + 5 = 15（瓶）。答：一共有 15 瓶牛奶。',
    followUpQuiz: {
      prompt: '【同原理小题】用凑十法计算 8 + 5 时，应该把 5 分成几和几来给 8 凑十？',
      options: ['分成 1 和 4', '分成 2 和 3', '分成 3 和 2（给5凑）'],
      correctIndex: 1,
      retryHint: '8 离 10 还差几？先给 8 补满 10！',
      explanation: '8 差 2 凑成 10，所以把 5 分成 2 和 3：8 + 2 = 10，10 + 3 = 13。',
    },
  },

  // =========================================================================
  // 2. 二年级下册《分草莓：有余数的除法 23÷5》（COUNTERS_BLOCKS_3D）
  // =========================================================================
  {
    id: 'bsdb_2b_p08_div_rem_23_5',
    title: '分草莓：有余数的除法 23 ÷ 5',
    badge: '北师大真题 · 二下P8',
    stemText:
      '桌上有 23 个草莓，每盘装 5 个草莓，可以装满几盘？还剩几个？观察余数与除数的大小关系。',
    engineType: 'COUNTERS_BLOCKS_3D',
    textbookMeta: {
      publisher: '北师大版',
      editionLabel: '2024新课标版（二下）',
      grade: '二年级',
      semester: '下册',
      unitTitle: '第一单元 除法',
      lessonTitle: '分草莓（有余数除法与试商）',
      printPage: 8,
    },
    countersBlocks: {
      mode: 'equal_division_plates',
      operandA: 23,
      operandB: 5,
      itemLabel: '草莓',
      containerLabel: '盘',
      unitLabel: '个',
    },
    commonMisconception:
      '试商偏小写成“23 ÷ 5 = 3（盘）…… 8（个）”，忽略了余数 8 里还能再装满 1 盘（余数必须严格小于除数）！',
    acts: [
      {
        id: 'act1_count_23',
        title: '第 1 幕 · 清点 23 个草莓',
        subtitle: '规定每满 5 个装一盘。背五的乘法口诀：五几最接近 23 且不超过 23？',
        cameraPreset: 'iso_45',
        defaultProgress: 0,
        quickQuestion: {
          prompt: '想乘法口诀：（ ）× 5 < 23，括号里最大能填几？',
          options: ['3（三五十五）', '4（四五二十）', '5（五五二十五）'],
          correctIndex: 1,
          feedbackCorrect: '答对啦！四五二十最接近 23，五五二十五就超啦！',
          feedbackRetry: '试试 4 × 5 = 20，5 × 5 = 25，23 够不够装 5 盘？',
        },
      },
      {
        id: 'act2_fill_plates',
        title: '第 2 幕 · 装满 4 盘用掉 20 个',
        subtitle: '草莓每 5 个飞入 1 个托盘，连装 4 盘分走 4 × 5 = 20 个！',
        cameraPreset: 'iso_45',
        defaultProgress: 0.75,
      },
      {
        id: 'act3_check_rem',
        title: '第 3 幕 · 检验余数 3 < 5',
        subtitle: '剩下 3 个草莓飞入余数席：3 < 5 不够再装 1 盘，算式成立！',
        cameraPreset: 'top_ortho',
        defaultProgress: 1,
      },
    ],
    clueText: '试商口诀“四五二十”，再用剩下的 3 个和除数 5 比大小：余数一定要比除数小！',
    fullAnswerText:
      '23 ÷ 5 = 4（盘）…… 3（个）。因为 4 × 5 = 20（个），23 - 20 = 3（个），且余数 3 < 5，所以可以装满 4 盘，还剩 3 个。',
    followUpQuiz: {
      prompt: '【同原理小题】在有余数的除法算式 □ ÷ 6 = 4 …… ☆ 中，余数 ☆ 最大可能是几？',
      options: ['5', '6', '7'],
      correctIndex: 0,
      retryHint: '如果剩到 6 个，就又能再装满 1 份了！余数要比 6 小。',
      explanation: '余数必须严格小于除数 6，比 6 小的最大整数是 5。',
    },
  },

  // =========================================================================
  // 3. 三上/四下《果园和倍问题：共160棵，3倍多20》（BAR_FRACTION_3D）
  // =========================================================================
  {
    id: 'bsdb_3a_orchard_sum_mult_160',
    title: '果园植树和倍问题：共 160 棵，桃树比梨树 3 倍多 20 棵',
    badge: '北师大真题 · 三上/四下应用',
    stemText:
      '果园里梨树和桃树一共有 160 棵，其中桃树的棵数比梨树的 3 倍还多 20 棵。果园里梨树和桃树各有多少棵？',
    engineType: 'BAR_FRACTION_3D',
    textbookMeta: {
      publisher: '北师大版',
      editionLabel: '2024新课标版（三上/四下）',
      grade: '三年级',
      semester: '上册',
      unitTitle: '第四单元 乘与除·倍数数量关系',
      lessonTitle: '和倍数量关系建模（截长补短法）',
      printPage: 72,
    },
    barFraction: {
      mode: 'sum_diff_multiple',
      sumDiffVariant: 'sum_multiple',
      labelA: '梨树',
      labelB: '桃树',
      partsA: 1,
      multiple: 3,
      extraOffset: 20,
      totalOrDiff: 160,
      unitLabel: '棵',
    },
    commonMisconception:
      '最常见两大易错点：① 直接拿 160 ÷ 3（漏加梨树本身的 1 份）；② 忘记先把多出来的“零头 20 棵”移走，直接算 160 ÷ 4！',
    acts: [
      {
        id: 'act1_bars_init',
        title: '第 1 幕 · 摆出 1 份与 3 份+20',
        subtitle: '梨树摆 1 块标准条，桃树摆 3 块标准条外加 1 块橙色“+20棵”零头块，合起来共 160 棵。',
        cameraPreset: 'iso_45',
        defaultProgress: 0,
        quickQuestion: {
          prompt: '想让剩下的积木全是整整齐齐相等的“1份”，第一步应该怎么处理多出的 20 棵？',
          options: ['从总数 160 里先减去 20，剩 140 棵', '在总数 160 上再加 20', '直接用 160 除以 3'],
          correctIndex: 0,
          feedbackCorrect: '一针见血！移走多出的 20 棵后，140 棵正好对应 1 + 3 = 4 等份！',
          feedbackRetry: '桃树多长出一截 20 棵，把它先挪开，总数 160 会变多还是变少？',
        },
      },
      {
        id: 'act2_detach_20',
        title: '第 2 幕 · 移走 +20 对齐 4 等份',
        subtitle: '橙色 +20 块向右滑出：160 - 20 = 140 棵，正好对齐 1 + 3 = 4 份！每份 = 35 棵！',
        cameraPreset: 'iso_45',
        defaultProgress: 0.52,
      },
      {
        id: 'act3_reattach_verify',
        title: '第 3 幕 · 接回 +20 验算桃树',
        subtitle: '梨树 = 35 棵；桃树 = 35 × 3 + 20 = 125 棵，35 + 125 = 160 棵完全吻合！',
        cameraPreset: 'top_ortho',
        defaultProgress: 1,
      },
    ],
    clueText: '先“去多补少”凑整倍：160 减去多出的 20 得 140，再除以（1 + 3）份求出 1 份梨树。',
    fullAnswerText:
      '把梨树看作 1 份，先移走桃树多出的 20 棵：160 - 20 = 140（棵），对应 1 + 3 = 4（份）；梨树有 140 ÷ 4 = 35（棵），桃树有 35 × 3 + 20 = 125（棵）。',
    followUpQuiz: {
      prompt: '【同原理变式】如果梨树和桃树共 160 棵，桃树比梨树的 3 倍“少 20 棵”，那么梨树有多少棵？',
      options: ['35 棵', '40 棵', '45 棵'],
      correctIndex: 2,
      retryHint: '“少 20 棵”时，给桃树借来 20 棵补齐满 3 份，总数就变成 160 + 20 = 180 棵啦！',
      explanation: '补齐缺少的 20 棵：160 + 20 = 180（棵），除以（1 + 3）= 4 份，梨树 = 180 ÷ 4 = 45（棵）。',
    },
  },

  // =========================================================================
  // 4. 五下/六上《分数应用题：一桶水用去 2/5 还剩 18 升》（BAR_FRACTION_3D）
  // =========================================================================
  {
    id: 'bsdb_6a_p27_water_unit_one',
    title: '分数混合运算：一桶水用去 2/5 还剩 18 升，求原重',
    badge: '北师大真题 · 六上P27',
    stemText:
      '一桶矿泉水，用去了整桶水的 2/5 后，桶里还剩下 18 升水。这桶水原来满桶时有多少升？',
    engineType: 'BAR_FRACTION_3D',
    textbookMeta: {
      publisher: '北师大版',
      editionLabel: '2013审定版（现行六上）',
      grade: '六年级',
      semester: '上册',
      unitTitle: '第二单元 分数混合运算',
      lessonTitle: '分数混合运算（三）· 量率对应求单位“1”',
      printPage: 27,
    },
    barFraction: {
      mode: 'fraction_vessel_pie',
      fractionVariant: 'unit_one_discovery',
      numerator: 2,
      denominator: 5,
      knownPartAmount: 18,
      knownPartKind: 'remaining',
      unitLabel: '升',
      wholeLabel: '整桶水(单位“1”)',
      partALabel: '已用',
      partBLabel: '剩余',
      visualStyle: 'both',
    },
    commonMisconception:
      '张冠李戴拿“剩下的 18 升”直接除以“用去的分率 2/5”（算成 18 ÷ 2/5 = 45 升），没有先找准 18 升对应的剩余分率是 1 - 2/5 = 3/5！',
    acts: [
      {
        id: 'act1_vessel_5ticks',
        title: '第 1 幕 · 整桶平分 5 等份',
        subtitle: '把整桶水看作单位“1”平分成 5 格：上方虚线是用去的 2/5，下方蓝水是剩下的 18 升。',
        cameraPreset: 'iso_45',
        defaultProgress: 0.15,
        quickQuestion: {
          prompt: '剩下的 18 升水，占整桶水（单位“1”）的几分之几？',
          options: ['2/5', '3/5', '1/5'],
          correctIndex: 1,
          feedbackCorrect: '量率完全对应！用去 2/5，剩下的 18 升正好占 1 - 2/5 = 3/5（3 格）！',
          feedbackRetry: '整桶水一共 5 格，用掉 2 格后，蓝色水位占了几格？',
        },
      },
      {
        id: 'act2_find_unit_tick',
        title: '第 2 幕 · 量率对应求 1 格水量',
        subtitle: '3 格水对应 18 升 ⇒ 每 1 格（1/5）就是 18 ÷ 3 = 6 升！',
        cameraPreset: 'iso_45',
        defaultProgress: 0.58,
      },
      {
        id: 'act3_restore_full',
        title: '第 3 幕 · 灌满 5 格还原单位“1”',
        subtitle: '5 格灌满：6 × 5 = 30 升（标准列式：18 ÷ (1 - 2/5) = 30 升）！',
        cameraPreset: 'iso_45',
        defaultProgress: 1,
      },
    ],
    clueText: '找准“量率对应”：已知剩余 18 升，必须除以剩余分率（1 - 2/5 = 3/5），才能求出单位“1”。',
    fullAnswerText:
      '把整桶水看作单位“1”，剩下的水占整桶的 1 - 2/5 = 3/5；量率对应求原水量：18 ÷ (1 - 2/5) = 18 ÷ 3/5 = 30（升）。方程法：设原来有 x 升，x - 2/5 x = 18，解得 x = 30。',
    followUpQuiz: {
      prompt: '【同原理小题】一根彩带剪去 1/4 后还剩 12 米，这根彩带原来长多少米？',
      options: ['15 米', '16 米', '48 米'],
      correctIndex: 1,
      retryHint: '剪去 1/4 后还剩 3/4，12 米对应 3 份，每份是 4 米，4 份一共多少米？',
      explanation: '剩余分率为 1 - 1/4 = 3/4，原长 = 12 ÷ (3/4) = 16（米）。',
    },
  },

  // =========================================================================
  // 5. 四下《天平解方程：3x + 5 = 20》（BALANCE_LOGIC_3D）
  // =========================================================================
  {
    id: 'bsdb_4b_p70_balance_3x_5_20',
    title: '猜数游戏与天平解方程：3x + 5 = 20',
    badge: '北师大真题 · 四下P70',
    stemText:
      '等臂天平左盘放着 3 盒同样重的未知积木（每盒 x 克）和 1 个 5 克砝码，右盘放着 20 克砝码，天平恰好水平平衡。请利用天平平衡性质求出 x 的值。',
    engineType: 'BALANCE_LOGIC_3D',
    textbookMeta: {
      publisher: '北师大版',
      editionLabel: '2024新课标版（四下）',
      grade: '四年级',
      semester: '下册',
      unitTitle: '第五单元 认识方程',
      lessonTitle: '猜数游戏（解形如 ax + b = c 的方程）',
      printPage: 70,
    },
    balanceLogic: {
      mode: 'equation_scale',
      coeffLeftX: 3,
      constLeft: 5,
      coeffRightX: 0,
      constRight: 20,
      unknownLabel: 'x',
      weightUnit: '克',
    },
    commonMisconception:
      '顺序搞反先除以 3（算成 x + 5 = 20÷3），或者左边减了 5、右边却忘记同时减 5 导致天平倾斜失衡！',
    acts: [
      {
        id: 'act1_scale_init',
        title: '第 1 幕 · 观察初始平衡方程',
        subtitle: '左盘 3 个蓝 x 盒 + 5g 砝码 = 右盘 20g 砝码，横梁水平，写出方程 3x + 5 = 20。',
        cameraPreset: 'iso_45',
        defaultProgress: 0,
        quickQuestion: {
          prompt: '想让左盘只留下 3 个 x 盒且天平不歪，第一步应该把左右托盘同时怎样操作？',
          options: ['两边同时拿走 5 克砝码', '两边同时除以 3', '只在左盘拿走 5 克砝码'],
          correctIndex: 0,
          feedbackCorrect: '太稳啦！运用等式性质一：两边同时减 5，得到 3x = 15！',
          feedbackRetry: '如果只动左边不动右边，天平立马就歪啦！先把左盘零散的 5 克砝码成对消掉吧！',
        },
      },
      {
        id: 'act2_sub_5',
        title: '第 2 幕 · 两边同拿走 5 克砝码',
        subtitle: '左右托盘同时飞走 5 克砝码，天平依然水平：3x = 20 - 5 = 15！',
        cameraPreset: 'side_low',
        defaultProgress: 0.65,
      },
      {
        id: 'act3_div_3',
        title: '第 3 幕 · 平均分成 3 组得 x = 5',
        subtitle: '把两边平均分成 3 等份：1 个 x 盒对应 15 ÷ 3 = 5 克！',
        cameraPreset: 'iso_45',
        defaultProgress: 1,
      },
    ],
    clueText: '把“3x”先看成一个整体，利用等式性质一先两边同减 5，再利用等式性质二两边同除以 3。',
    fullAnswerText:
      '解：3x + 5 = 20 → 方程两边同时减 5：3x = 15 → 方程两边同时除以 3：x = 5。检验：3 × 5 + 5 = 20，等于右边。',
    followUpQuiz: {
      prompt: '【同原理小题】解方程 4x - 6 = 18，第一步两边同时加 6 后得到什么？',
      options: ['4x = 12', '4x = 24', 'x = 6'],
      correctIndex: 1,
      retryHint: '左边 -6 加 6 抵消剩 4x，右边 18 也要加 6！',
      explanation: '两边同时加 6 得 4x = 18 + 6 = 24，再除以 4 解得 x = 6。',
    },
  },

  // =========================================================================
  // 6. 五上《数学好玩·鸡兔同笼：8头26足》（BALANCE_LOGIC_3D）
  // =========================================================================
  {
    id: 'bsdb_5a_p99_chicken_rabbit_8_26',
    title: '尝试与猜测（鸡兔同笼）：8 个头、26 条腿',
    badge: '北师大真题 · 五上P99',
    stemText:
      '鸡兔同笼，从上面数有 8 个头，从下面数有 26 条腿。鸡和兔各有几只？用 3D 假设添腿法一探究竟！',
    engineType: 'BALANCE_LOGIC_3D',
    textbookMeta: {
      publisher: '北师大版',
      editionLabel: '2013审定版（现行五上）',
      grade: '五年级',
      semester: '上册',
      unitTitle: '数学好玩',
      lessonTitle: '尝试与猜测（鸡兔同笼）',
      printPage: 99,
    },
    balanceLogic: {
      mode: 'chicken_rabbit',
      totalHeads: 8,
      totalLegs: 26,
      animalAName: '鸡',
      animalALegs: 2,
      animalBName: '兔',
      animalBLegs: 4,
      legUnitLabel: '条腿',
    },
    commonMisconception:
      '假设全是鸡算出少 10 条腿后，误除以 4（兔的总腿数）而不是除以腿数差 4 - 2 = 2；或者把算出来的 5 只当成鸡而不是兔！',
    acts: [
      {
        id: 'act1_assume_chickens',
        title: '第 1 幕 · 假设 8 只全是鸡',
        subtitle: '给 8 个身体各安上 2 条腿：8 × 2 = 16 条腿，比题目的 26 条腿少了 10 条腿！',
        cameraPreset: 'iso_45',
        defaultProgress: 0.33,
        quickQuestion: {
          prompt: '把其中 1 只鸡换成 1 只兔（头数不变），总腿数会增加几条？',
          options: ['增加 2 条腿', '增加 4 条腿', '增加 6 条腿'],
          correctIndex: 0,
          feedbackCorrect: '完全正确！原来已有 2 条腿，换成 4 条腿的兔子，净添 4 - 2 = 2 条腿！',
          feedbackRetry: '鸡本来就有 2 条腿，换成 4 条腿的兔，多长出来几条腿？',
        },
      },
      {
        id: 'act2_gap_10',
        title: '第 2 幕 · 看清少算的 10 条腿缺口',
        subtitle: '26 - 16 = 10 条腿缺口！每换 1 只兔补上 2 条腿，一共要换 10 ÷ 2 = 5 只！',
        cameraPreset: 'side_low',
        defaultProgress: 0.55,
      },
      {
        id: 'act3_upgrade_5_rabbits',
        title: '第 3 幕 · 添腿变出 5 只兔、剩 3 只鸡',
        subtitle: '5 只依次添上 2 条橙色前腿升级成兔！最终兔 5 只（20腿）+ 鸡 3 只（6腿）= 26 腿！',
        cameraPreset: 'iso_45',
        defaultProgress: 1,
      },
    ],
    clueText: '假设全是鸡，少算的腿都是把兔当成鸡少算的（每只兔少算 2 条腿），所以先求出的是兔的只数！',
    fullAnswerText:
      '假设 8 只全是鸡，共有 8 × 2 = 16（条）腿，比实际少 26 - 16 = 10（条）腿；每把 1 只鸡换成兔多 4 - 2 = 2（条）腿，所以兔有 10 ÷ 2 = 5（只），鸡有 8 - 5 = 3（只）。',
    followUpQuiz: {
      prompt: '【课本同课练习】停车场有三轮车和小轿车共 10 辆，总共有 36 个轮子。小轿车有几辆？',
      options: ['4 辆', '6 辆', '8 辆'],
      correctIndex: 1,
      retryHint: '假设 10 辆全是三轮车共 30 个轮子，少算的 6 个轮子每换 1 辆小轿车补几个轮子？',
      explanation: '假设全是三轮车：10 × 3 = 30（个），少 36 - 30 = 6（个）轮；每辆轿车比三轮车多 4 - 3 = 1 个轮，小轿车有 6 ÷ 1 = 6（辆）。',
    },
  },

  // =========================================================================
  // 7. 五上/六上《火车过桥：桥长420米车长180米》（MOTION_EXTENDED_3D）
  // =========================================================================
  {
    id: 'bsdb_5a_train_bridge_420_180',
    title: '火车过桥行程问题：桥长 420 米、车长 180 米',
    badge: '北师大拓展 · 五下/六上行程',
    stemText:
      '一列高铁列车长 180 米，以每秒 30 米的速度匀速通过一座长 420 米的跨江大桥。从车头刚开上桥头，到车尾完全离开桥尾，一共需要多少秒？',
    engineType: 'MOTION_EXTENDED_3D',
    textbookMeta: {
      publisher: '北师大版',
      editionLabel: '2013审定版（五下行程拓展）',
      grade: '五年级',
      semester: '下册',
      unitTitle: '第七单元 行程问题深化',
      lessonTitle: '火车过桥（车身长度不可忽略）',
      printPage: 74,
    },
    motionExtended: {
      mode: 'train_bridge',
      bridgeLengthM: 420,
      trainLengthM: 180,
      trainSpeedMps: 30,
      structureName: '跨江大桥',
    },
    commonMisconception:
      '把火车当成一个没有长度的点，直接用桥长除以速度（420 ÷ 30 = 14 秒），忘了车头到桥尾时整列 180 米车身还停在桥上！',
    acts: [
      {
        id: 'act1_head_on_bridge',
        title: '第 1 幕 · 盯住车头旗帜上桥',
        subtitle: 't = 0 秒：车头刚抵桥头（0 米），车尾还在桥后 -180 米处。盯住车头走过的总路程！',
        cameraPreset: 'iso_45',
        defaultProgress: 0,
        quickQuestion: {
          prompt: '当车头刚刚到达 420 米桥尾的那一瞬间，火车算“完全过完桥”了吗？',
          options: ['算过完了', '还没过完，180 米长的车身还在桥面上！'],
          correctIndex: 1,
          feedbackCorrect: '火眼金睛！车头必须继续往前再开 1 个车长（180 米），车尾才能离桥！',
          feedbackRetry: '想想看，车头刚到桥尾时，车厢和车尾在哪里？',
        },
      },
      {
        id: 'act2_head_at_end',
        title: '第 2 幕 · 车头到桥尾（车身仍在桥上）',
        subtitle: '第 14 秒车头走了 420 米到达桥尾，但整列 180 米车身还留在桥面上，不能停！',
        cameraPreset: 'side_low',
        defaultProgress: 0.7,
      },
      {
        id: 'act3_tail_clear',
        title: '第 3 幕 · 车尾离桥：桥长 + 车长 = 600 米',
        subtitle: '车头总共走过 420 + 180 = 600 米，车尾完全离桥！600 ÷ 30 = 20 秒！',
        cameraPreset: 'iso_45',
        defaultProgress: 1,
      },
    ],
    clueText: '盯住同一个参考点（如车头）：从上桥到车尾离桥，车头走过的总路程 = 桥长 + 车长。',
    fullAnswerText:
      '火车完全过桥的总路程 = 桥长 + 车长 = 420 + 180 = 600（米）；过桥时间 = 600 ÷ 30 = 20（秒）。',
    followUpQuiz: {
      prompt: '【同原理小题】一列长 200 米的火车以 25 米/秒穿过一条长 800 米的隧道，完全穿过需要多少秒？',
      options: ['32 秒', '40 秒', '48 秒'],
      correctIndex: 1,
      retryHint: '先算总路程 = 隧道长 800 米 + 车长 200 米！',
      explanation: '总路程 = 800 + 200 = 1000（米），穿过时间 = 1000 ÷ 25 = 40（秒）。',
    },
  },

  // =========================================================================
  // 8. 六上《圆的面积推导：16等分扇形切拼长方形》（PLANE_MORPHER_3D）
  // =========================================================================
  {
    id: 'bsdb_6a_p14_circle_area_16_sectors',
    title: '圆的面积（一）：16 等分扇形切拼近似长方形推导 S = πr²',
    badge: '北师大真题 · 六上P14',
    stemText:
      '把一个半径 r = 4 厘米的圆平均分成 16 等份扇形，上下两半像梳子齿一样交错咬合拼成一个近似的长方形。长方形的长和宽分别对应圆的什么？面积是多少？',
    engineType: 'PLANE_MORPHER_3D',
    textbookMeta: {
      publisher: '北师大版',
      editionLabel: '2013审定版（现行六上）',
      grade: '六年级',
      semester: '上册',
      unitTitle: '第一单元 圆',
      lessonTitle: '圆的面积（一）· 化曲为直切拼推导',
      printPage: 14,
    },
    planeMorpher: {
      mode: 'circle_sectors_rect',
      radiusCm: 4,
      sectorCount: 16,
      piApprox: 3.14,
      unitLabel: 'cm',
    },
    commonMisconception:
      '误以为拼成的长方形的长等于整个圆周长 2πr（实际上下两条长边平分了圆周，长只是圆周长的一半 πr）！以及求周长变式时漏加左右两条半径 2r！',
    acts: [
      {
        id: 'act1_slice_16',
        title: '第 1 幕 · 沿半径切开 16 等份',
        subtitle: '将圆分成蓝橙两半各 8 个小扇形，圆弧总长是 2πr，每条半径长 r = 4 cm。',
        cameraPreset: 'top_ortho',
        defaultProgress: 0,
        quickQuestion: {
          prompt: '把上下各 8 个扇形拉开交错拼成长方形后，长方形的一条“长”等于圆周长的多少？',
          options: ['整圈圆周长 2πr', '圆周长的一半 πr', '圆的直径 2r'],
          correctIndex: 1,
          feedbackCorrect: '回答精准！圆周弧线平分到上下两条长边，所以长 = πr，宽 = r！',
          feedbackRetry: '看圆弧外圈：上半圆弧在顶边，下半圆弧在底边，一条长边只分到几分之几的圆周？',
        },
      },
      {
        id: 'act2_unroll_comb',
        title: '第 2 幕 · 化曲为直交错咬合',
        subtitle: '上下两排扇形展开拉直、齿齿相扣，严丝合缝拼成近似长方形！',
        cameraPreset: 'iso_45',
        defaultProgress: 0.65,
      },
      {
        id: 'act3_formula_pi_r2',
        title: '第 3 幕 · 长(πr) × 宽(r) = πr²',
        subtitle: '切拼前后面积不变：S = πr × r = πr² = 3.14 × 4² = 50.24 cm²！',
        cameraPreset: 'top_ortho',
        defaultProgress: 1,
      },
    ],
    clueText: '抓不变量“切拼前后面积相等”：长方形的长 = 圆周长的一半（πr），长方形的宽 = 半径（r）。',
    fullAnswerText:
      '拼成的近似长方形的长相当于圆周长的一半（πr = 3.14 × 4 = 12.56 cm），宽相当于圆的半径（r = 4 cm）；圆的面积 S = πr × r = πr² = 3.14 × 4² = 50.24（cm²）。',
    followUpQuiz: {
      prompt: '【高频考题】把半径为 4 cm 的圆剪拼成近似长方形后，长方形的“周长”比原来圆的周长增加了多少厘米？',
      options: ['不增加（0 厘米）', '增加 4 厘米（1条半径）', '增加 8 厘米（2条半径）'],
      correctIndex: 2,
      retryHint: '上下两条长边合起来正好等于原来的圆周长，左右两侧多露出了哪两条直边？',
      explanation: '上下两条边之和等于原圆周长 2πr，左右两侧新露出 2 条半径，所以周长增加了 2r = 2 × 4 = 8（厘米）。',
    },
  },

  // =========================================================================
  // 9. 五下/六下《排水法测石块体积 & 圆锥倒水3次推导体积》（VOXEL_CONTAINER_3D）
  // =========================================================================
  {
    id: 'bsdb_5b_p46_stone_displacement',
    title: '有趣的测量：排水法测不规则石块体积（及圆锥倒水实验）',
    badge: '北师大真题 · 五下P46 & 六下P11',
    stemText:
      '一个长方体透明玻璃水缸从里面量长 15 cm、宽 10 cm，原本水深 8 cm。把一块不规则鹅卵石完全浸没水中（水未溢出），水面上升到 10 cm。这块石块的体积是多少立方厘米？',
    engineType: 'VOXEL_CONTAINER_3D',
    textbookMeta: {
      publisher: '北师大版',
      editionLabel: '2013审定版（现行五下）',
      grade: '五年级',
      semester: '下册',
      unitTitle: '第四单元 长方体（二）',
      lessonTitle: '有趣的测量（排水法等体积转化）',
      printPage: 46,
    },
    voxelContainer: {
      mode: 'water_displacement',
      tankShape: 'cuboid',
      tankLengthCm: 15,
      tankWidthCm: 10,
      tankMaxHeightCm: 14,
      initialWaterHeightCm: 8,
      stoneVolumeCm3: 300,
      radiusCm: 3,
      heightCm: 9,
    },
    commonMisconception:
      '误拿上升后的总水深 10 cm 直接乘底面积（15 × 10 × 10 = 1500 cm³），把原来的水也算进了石块体积！必须只算“水面上升那一层（10 - 8 = 2 cm）”的体积！',
    acts: [
      {
        id: 'act1_before_submerge',
        title: '第 1 幕 · 记录初始水位 8 cm',
        subtitle: '水缸底面积 = 15 × 10 = 150 cm²，石块悬在水面上方，初始水深 8 cm。',
        cameraPreset: 'iso_45',
        defaultProgress: 0,
        quickQuestion: {
          prompt: '石块完全沉入水底后水面从 8 cm 升到 10 cm，石块的体积等于哪一部分水的体积？',
          options: ['全部 10 cm 深的水体积', '水面上升那 2 cm 厚的一层水体积', '原来 8 cm 深的水体积'],
          correctIndex: 1,
          feedbackCorrect: '阿基米德为你点赞！石块挤占空间推高了水面，上升那 2 cm 水柱体积就是石块体积！',
          feedbackRetry: '原来的水一滴没多一滴没少，是谁把水面往上顶高了 10 - 8 = 2 cm？',
        },
      },
      {
        id: 'act2_submerge_rise',
        title: '第 2 幕 · 石块沉底推高水面 +2 cm',
        subtitle: '石块完全浸没，琥珀色高亮显示“上升水层 Δh = 10 - 8 = 2 cm”！',
        cameraPreset: 'side_low',
        defaultProgress: 0.72,
      },
      {
        id: 'act3_calc_volume',
        title: '第 3 幕 · 底面积 × 上升高度 = 300 cm³',
        subtitle: 'V石 = 15 × 10 × (10 - 8) = 150 × 2 = 300 cm³！（沙盒还可切六下“圆锥倒水3次满圆柱”实验）',
        cameraPreset: 'iso_45',
        defaultProgress: 1,
      },
    ],
    clueText: '排水法核心等量关系：不规则物体体积 = 容器底面积 × 水面上升的高度（h后 - h前）。',
    fullAnswerText:
      '水面上升高度 Δh = 10 - 8 = 2（cm）；石块体积等于上升那层水的体积：15 × 10 × 2 = 300（cm³）。',
    followUpQuiz: {
      prompt: '【六下联动小题】用等底等高的圆锥形杯装满水往空圆柱杯里倒，正好倒几次能把圆柱装满？',
      options: ['2 次', '3 次', '4 次'],
      correctIndex: 1,
      retryHint: '回忆圆锥体积公式 V = 1/3 Sh，圆锥体积是等底等高圆柱的几分之一？',
      explanation: '等底等高的圆锥体积是圆柱体积的 1/3（V圆锥 = 1/3 V圆柱），因此正好倒满 3 次装满圆柱。',
    },
  },

  // =========================================================================
  // 10. 四下《平均数：投篮移多补少》（DATA_COORDS_3D）
  // =========================================================================
  {
    id: 'bsdb_4b_p90_mean_hoops_leveling',
    title: '平均数：淘气 4 天投篮命中“移多补少”求代表值',
    badge: '北师大真题 · 四下P90',
    stemText:
      '淘气连续 4 天练习一分钟投篮，命中个数分别是：第 1 天 8 个、第 2 天 12 个、第 3 天 6 个、第 4 天 10 个。用哪个数代表淘气的投篮整体水平最合适？用 3D“移多补少”与算式两种方法验证！',
    engineType: 'DATA_COORDS_3D',
    textbookMeta: {
      publisher: '北师大版',
      editionLabel: '2024新课标版（四下）',
      grade: '四年级',
      semester: '下册',
      unitTitle: '第六单元 数据的表示和分析',
      lessonTitle: '平均数（移多补少与总数÷份数）',
      printPage: 90,
    },
    dataCoords: {
      mode: 'mean_leveling',
      meanSubMode: 'leveling_bars',
      datasetTitle: '淘气4天投篮命中统计',
      barLabels: ['第1天', '第2天', '第3天', '第4天'],
      barValues: [8, 12, 6, 10],
      unitLabel: '个',
      showTrendLine: false,
    },
    commonMisconception:
      '误以为“平均数是 9 个”就代表每天实际都投中了 9 个（其实这 4 天没有哪一天投中 9 个！平均数是反映整体水平的虚拟代表值），或估计平均数超出最大值 12 / 低于最小值 6！',
    acts: [
      {
        id: 'act1_compare_bars',
        title: '第 1 幕 · 先估范围（在 6 和 12 之间）',
        subtitle: '4 根柱子高度为 8、12、6、10。不用动笔算，平均数可能比 6 还小或比 12 还大吗？',
        cameraPreset: 'iso_45',
        defaultProgress: 0,
        quickQuestion: {
          prompt: '把多的移给少的拉平之后，齐平的高度一定落在哪个范围里？',
          options: ['比最小的 6 还小', '介于最小的 6 和最大的 12 之间', '比最大的 12 还大'],
          correctIndex: 1,
          feedbackCorrect: '直觉超准！削峰填谷之后，平均数必定严格大于最小数 6、小于最大数 12！',
          feedbackRetry: '把高柱子削下来填到矮柱子上，矮柱子变高了、高柱子变矮了，能超过最高柱吗？',
        },
      },
      {
        id: 'act2_red_line_9',
        title: '第 2 幕 · 拉出红线 9：清点多出的 4 块',
        subtitle: '以 9 为基准线：第 2 天多 3 个、第 4 天多 1 个（共多 4 个）；第 1 天少 1 个、第 3 天少 3 个（共少 4 个）！',
        cameraPreset: 'side_low',
        defaultProgress: 0.45,
      },
      {
        id: 'act3_fly_leveling',
        title: '第 3 幕 · 移多补少瞬间齐平为 9',
        subtitle: '4 块橙色积木飞起填平缺口，4 根柱子全部齐平为 9 个！(8+12+6+10)÷4 = 9！',
        cameraPreset: 'iso_45',
        defaultProgress: 1,
      },
    ],
    clueText: '平均数既能通过“移多补少”把高处多出的部分补给低处拉平，也能用“总数量 ÷ 总份数”精确算出。',
    fullAnswerText:
      '方法一（移多补少）：从第 2 天的 12 个里移 1 个给第 1 天、移 2 个给第 3 天，再从第 4 天的 10 个里移 1 个给第 3 天，4 天全部齐平为 9 个。方法二（求和均分）：(8 + 12 + 6 + 10) ÷ 4 = 36 ÷ 4 = 9（个）。',
    followUpQuiz: {
      prompt: '【课本易错辨析】一条小河“平均水深 1.1 米”，身高 1.4 米且不会游泳的淘气下水过河安全吗？',
      options: ['绝对安全，1.4 米比 1.1 米高多了', '不安全！平均水深 1.1 米，深水区可能超过 1.5 米甚至 2 米'],
      correctIndex: 1,
      retryHint: '想想投篮：平均 9 个时第 2 天有 12 个！平均水深 1.1 米，河心最深处会是多少？',
      explanation: '平均水深是浅滩（如 0.4 米）和深槽（如 1.8 米）拉平后的虚拟均值，深水区完全可能没过 1.4 米，有溺水危险！',
    },
  },

  // =========================================================================
  // 11. 四上《数学好玩·沏茶时间统筹与搭配连线》（UNIVERSAL_MATH_3D）
  // =========================================================================
  {
    id: 'bsdb_4a_p105_tea_scheduling',
    title: '数学好玩·沏茶时间统筹：怎样安排最省时间？',
    badge: '北师大真题 · 四上P105',
    stemText:
      '妈妈让小明给客人烧水沏茶。洗水壶要 1 分钟，烧开水要 8 分钟，洗茶杯要 2 分钟，找茶叶要 1 分钟，泡茶要 1 分钟。小明怎样合理安排工序，才能让客人最快喝上茶？至少需要几分钟？',
    engineType: 'UNIVERSAL_MATH_3D',
    textbookMeta: {
      publisher: '北师大版',
      editionLabel: '2024新课标版（四上）',
      grade: '四年级',
      semester: '上册',
      unitTitle: '数学好玩',
      lessonTitle: '优化（沏茶时间统筹与并行工序）',
      printPage: 105,
    },
    universalMath: {
      archetype: 'tea_scheduling',
      washKettleMin: 1,
      boilWaterMin: 8,
      washCupMin: 2,
      findTeaMin: 1,
      brewTeaMin: 1,
    },
    commonMisconception:
      '要么把所有工序简单相加（1+8+2+1+1 = 13 分钟，坐在炉子旁干等水开），要么违反客观先后顺序（还没洗水壶就开始烧水，或水还没烧开就提前泡茶）！',
    acts: [
      {
        id: 'act1_serial_13',
        title: '第 1 幕 · 看串行傻等要 13 分钟',
        subtitle: '如果一件做完再做下一件：1 + 8 + 2 + 1 + 1 = 13 分钟。哪些事可以“同时做”？',
        cameraPreset: 'iso_45',
        defaultProgress: 0,
        quickQuestion: {
          prompt: '电水壶插上电自动烧开水（8 分钟）的这段时间里，小明可以同时完成哪两件事？',
          options: ['洗水壶和泡茶', '洗茶杯（2分）和找茶叶（1分）', '先泡好茶再等水开'],
          correctIndex: 1,
          feedbackCorrect: '统筹大师！烧水 8 分钟足够同时洗茶杯+找茶叶（共 3 分钟），省下整整 3 分钟！',
          feedbackRetry: '水壶已经在烧水了不能再洗水壶，水没开也不能泡茶，那手头能提前准备什么？',
        },
      },
      {
        id: 'act2_main_chain',
        title: '第 2 幕 · 锁定先后主干时间线',
        subtitle: '①洗水壶(1分) → ②烧水(8分) → ③泡茶(1分) 环环相扣，主干长 1 + 8 + 1 = 10 分钟！',
        cameraPreset: 'iso_45',
        defaultProgress: 0.5,
      },
      {
        id: 'act3_parallel_10',
        title: '第 3 幕 · 并行折叠省下 3 分钟（最短 10 分）',
        subtitle: '洗茶杯(2分)+找茶叶(1分)叠放在烧水(8分)正下方同时完成，最快 10 分钟喝上热茶！（沙盒还可切烙饼/搭配握手/分段计费）',
        cameraPreset: 'top_ortho',
        defaultProgress: 1,
      },
    ],
    clueText: '先理清“必须谁先谁后”的主干工序，再把互不冲突的小工序塞进漫长的等待工序（烧水 8 分钟）里并行完成！',
    fullAnswerText:
      '最优流程：①洗水壶（1分）→ ②烧开水（8分，同时洗茶杯 2 分 + 找茶叶 1 分）→ ③泡茶（1分）。因为 2 + 1 = 3（分）< 8（分），洗茶杯和找茶叶不额外占用总时间，至少需要 1 + 8 + 1 = 10（分钟）。',
    followUpQuiz: {
      prompt: '【同单元经典·烙饼问题】平底锅每次最多放 2 张饼，两面都要烙，每面 3 分钟。烙熟 3 张饼最少需要几分钟？',
      options: ['6 分钟', '9 分钟', '12 分钟'],
      correctIndex: 1,
      retryHint: '3 张饼一共 6 个面，每次锅里都放满 2 个面不空锅，一共需要烙几次？',
      explanation: '用交替烙饼法（饼1正+饼2正 → 饼1反+饼3正 → 饼2反+饼3反），6 个面每次烙 2 面共烙 3 次，最少需要 3 × 3 = 9（分钟）。',
    },
  },
];
