import { EngineType, PopbookProblemItem } from '../core/schema';
import { CubeRollParams, RollDirection } from '../core/cubeRollSolver';

export type ExtendedEngineType = EngineType | 'CUBE_ROLL_STAMP';

export interface ExtendedProblemItem extends Omit<PopbookProblemItem, 'engineType'> {
  engineType: ExtendedEngineType;
  cubeRoll?: CubeRollParams;
  commonMisconception?: string;
}

const P83_STRIP_LABELS: Record<string, string> = (() => {
  const map: Record<string, string> = { '1,0': '起点' };
  for (let c = 1; c <= 15; c++) {
    map[`1,${c}`] = String(c);
  }
  return map;
})();

/**
 * 标准课「常见误解字典」（覆盖原有 6 题 + 新增 5 题共 11 道标准课）
 * 对齐《Popbook_3D动画讲题产品说明书》第 2 节：标准课带有教材出处、关键演示、常见误解和一题可选练习。
 */
export const COMMON_MISCONCEPTIONS: Record<string, string> = {
  // ---- 原有 6 道标准课 ----
  spec_grid_fold_4col:
    '常见误解：误以为右边“平移”过来和左边对齐就能重合（把第 4 列当成落在第 2 列），忽略了沿折线对折是轴对称翻转——离折线 2 格的第 4 列会对称落到最外侧第 1 列。',
  bsdb_3b_p22_fold_cut:
    '常见误解：选错图①（以为剪在右下角的圆孔展开后会跑到最右边外角），忽略了右下圆孔紧挨折痕（对称轴），展开后两个下圆孔必须紧贴中线两侧。',
  bsdb_5b_p14_cube_net:
    '常见误解：把展开图里相邻挨着的面当成相对面（如以为 3 号和 5 号相对），或者不会判断不在同行同列的 2 号与 4 号（“Z 字两端”折起后平行相对）。',
  bsdb_4a_p79_solid_slice:
    '常见误解：误以为斜切圆柱切出来还是圆形，或者以为任何角度斜切都是完整椭圆（其实倾角过大一旦切穿上下底面，就会出现平直弦边变成截口椭圆）。',
  bsdb_5b_p71_meet_840:
    '常见误解：直觉以为两人一定在正中间 420m 处相遇，忽略了淘气速度（70m/分）比笑笑（50m/分）快，相同时间淘气走得更多，相遇点必然跨过中点偏向笑笑家一侧。',
  spec_meet_300:
    '常见误解：把“同向追及”也用速度和（60 + 40）去算！同向出发时前面的人也在往前走，每分钟拉近的距离是“速度差（60 − 40 = 20米）”。',

  // ---- 新增 5 道北师大跨年级标准课 ----
  bsdb_2a_p72_sym_fold:
    '常见误解：对折彩纸后，没有沿着“折痕（闭口边）”画半件衣服，而是画在了“开口外边”上——结果一剪开变成左右断开的两半碎片，拼不成一整件对称 T 恤！',
  bsdb_3b_p68_unfold_cube_box:
    '常见误解：像课本里笑笑最初想的那样“以为剪开 2 条边就能把盒子摊平”——正方体有 12 条棱，要把 6 个面展平且保持相连，需要剪开 7 条棱、保留 5 条折痕棱！',
  bsdb_4a_p83_roll_cube:
    '常见误解：误以为正方体向右滚第 1 次，顶上的蓝色面就会落在「1」上；其实第 1 滚蓝色面才从顶面转到右侧面，第 2 滚才会贴地印在「2」上，且每滚 4 格（非 6 格！）循环一次。',
  bsdb_4a_p92_jiuzhang_meet:
    '常见误解：① 忘记把古制单位统一换算（1 尺 = 10 寸，墙高 9 尺 = 90 寸，不能直接用 9 ÷ (5 + 1) 计算！）；② 误拿 90 ÷ 5 单算瓜蔓爬到底的时间，忽略了两蔓同时相向生长。',
  bsdb_4a_p79_cube_slice:
    '常见误解：误以为正方体六个面都是正方形，所以不管横切、竖切还是沿斜面切开，截面一定全都是正方形！实际上斜切正方体侧面时，斜截边比棱长更长，截面是长方形。',
};

export function getCommonMisconception(itemId: string): string | undefined {
  return COMMON_MISCONCEPTIONS[itemId];
}

/** 1. 二年级上册（2025秋新课标版）P72《折一折，做一做》 */
export const bsdb_2a_p72_sym_fold: ExtendedProblemItem = {
  id: 'bsdb_2a_p72_sym_fold',
  title: '折一折，做一做：对折彩纸剪对称T恤图案',
  badge: '北师大真题 · 二上P72',
  stemText:
    '手工课上淘气和笑笑想剪出一件左右完全对称的蓝色小 T 恤（如图）。先把 5 行 6 列方格纸沿中间第 3｜4 列折线对折，观察两侧 T 恤图样折合后能否 100% 重合？领口应该贴着哪一边剪？',
  engineType: 'GRID_FOLD_2D3D',
  textbookMeta: {
    publisher: '北师大版',
    editionLabel: '2025秋新课标版',
    grade: '二年级',
    semester: '上册',
    unitTitle: '第五单元 图形的变化',
    lessonTitle: '折一折，做一做',
    printPage: 72,
    sliceImageUrl: '/textbook_slices/bsdb_2a_p72_sym_fold.png',
  },
  gridFold: {
    rows: 5,
    cols: 6,
    foldOrientation: 'vertical',
    foldIndex: 3,
    foldDirection: 'high_to_low',
    targetTrackCell: { row: 1, col: 5 },
    shadedCells: [
      // Row 0: shoulders (cols 0,1 and 4,5), U-neck collar empty at center cols 2,3!
      { row: 0, col: 0 },
      { row: 0, col: 1 },
      { row: 0, col: 4 },
      { row: 0, col: 5 },
      // Row 1: full sleeves + chest (cols 0..5)
      { row: 1, col: 0 },
      { row: 1, col: 1 },
      { row: 1, col: 2 },
      { row: 1, col: 3 },
      { row: 1, col: 4 },
      { row: 1, col: 5 },
      // Rows 2..4: shirt body (cols 1..4)
      { row: 2, col: 1 },
      { row: 2, col: 2 },
      { row: 2, col: 3 },
      { row: 2, col: 4 },
      { row: 3, col: 1 },
      { row: 3, col: 2 },
      { row: 3, col: 3 },
      { row: 3, col: 4 },
      { row: 4, col: 1 },
      { row: 4, col: 2 },
      { row: 4, col: 3 },
      { row: 4, col: 4 },
    ],
  },
  acts: [
    {
      id: 'act1_pattern',
      title: '第 1 幕 · 看对称T恤',
      subtitle:
        '方格纸上画好了蓝色小 T 恤：领口正对中间红虚线折痕，左右两只袖子外伸。先想一想：对折后能完全重合吗？',
      cameraPreset: 'top_ortho',
      defaultProgress: 0,
      quickQuestion: {
        prompt: '要把彩纸对折后一刀剪出连在一起的一整件 T 恤，半个领口应该画在哪一侧？',
        options: ['紧贴着折痕（闭口边）画半个领口', '画在远离折痕的开口外边上'],
        correctIndex: 0,
        feedbackCorrect: '太棒啦！紧贴折痕剪半个领口，展开后左右相连正好拼成正中间的圆领！',
        feedbackRetry: '想一想：如果把领口剪在开口外边，中间折痕被剪断了吗？展开会不会裂成两半？',
      },
    },
    {
      id: 'act2_half_fold',
      title: '第 2 幕 · 沿折痕折起 90°',
      subtitle: '把右半件衣服沿中线折起 90°：右袖口对准左袖口，右衣摆对准左衣摆！',
      cameraPreset: 'iso_45',
      defaultProgress: 0.52,
    },
    {
      id: 'act3_overlap_ok',
      title: '第 3 幕 · 180° 完全重合',
      subtitle: '完全合拢！右侧 11 格与左侧 11 格严丝合缝重合——对折后只需画这“半件衣服”就能剪出整件 T 恤！',
      cameraPreset: 'top_ortho',
      defaultProgress: 1,
    },
    {
      id: 'act4_diy_王',
      title: '第 4 幕 · 动手设计“王”字图案',
      subtitle: '切回 0° 平铺，试着点击方格把图案改成课本上的对称“王”字或小树，再对折检验！',
      cameraPreset: 'iso_45',
      defaultProgress: 0.85,
    },
  ],
  clueText:
    '剪对称图形两步秘诀：① 先把纸对折压平；② 紧贴着“折痕闭口边”画出一半图案再剪，展开就成完整对称图案！',
  fullAnswerText:
    '能 100% 完全重合。沿中间第 3｜4 列折线对折后，左右肩部、袖口和衣身共 11 组涂色格到折痕距离相等、一一重合；剪纸时必须紧贴折痕画半件 T 恤（半个领口贴折痕），展开才能连成一整件。',
  commonMisconception: COMMON_MISCONCEPTIONS.bsdb_2a_p72_sym_fold,
  followUpQuiz: {
    prompt: '【课本同页思考】想用对折法剪出汉字“王”，对折后需要在折痕边剪出几道横画突起？',
    options: ['上中下 3 道横画（一长一短一长）', '6 道横画', '不用贴着折痕剪'],
    correctIndex: 0,
    retryHint: '把“王”字从正中间竖笔处左右对折，右半边有几横？展开后每一半横都会连成完整一横！',
    explanation: '“王”字关于中间竖画左右对称，对折后贴着折痕剪出半条竖干和上、中、下 3 道半横，展开就是完整的“王”字。',
  },
};

/** 2. 三年级下册（2026春新课标版）P68《动手做·拆盒子》 */
export const bsdb_3b_p68_unfold_cube_box: ExtendedProblemItem = {
  id: 'bsdb_3b_p68_unfold_cube_box',
  title: '动手做·拆盒子：正方体纸盒剪开与展开图',
  badge: '北师大真题 · 三下P68',
  stemText:
    '把一个正方体纸盒沿着棱剪开，平铺在桌面上得到 6 个相连的正方形（如图课本拆盒展开图）。固定 2 号面做底面，把它重新折回正方体盒子，1 号、2 号、3 号面分别和几号面相对？',
  engineType: 'CUBE_NET_FOLD',
  textbookMeta: {
    publisher: '北师大版',
    editionLabel: '2026春新课标版',
    grade: '三年级',
    semester: '下册',
    unitTitle: '第五单元 数学好玩',
    lessonTitle: '动手做·拆盒子',
    printPage: 68,
    sliceImageUrl: '/textbook_slices/bsdb_3b_p68_unfold_cube_box.png',
  },
  cubeNet: {
    presetName: '课本P68拆盒图 (1-4-1型)',
    rootFaceId: 2,
    questionFaceIds: [1, 2, 3],
    faces: [
      { id: 1, row: 0, col: 0, label: '1', color: '#f59e0b' },
      { id: 2, row: 1, col: 0, label: '2', color: '#3b82f6' },
      { id: 3, row: 1, col: 1, label: '3', color: '#10b981' },
      { id: 4, row: 1, col: 2, label: '4', color: '#3b82f6' },
      { id: 5, row: 1, col: 3, label: '5', color: '#10b981' },
      { id: 6, row: 2, col: 0, label: '6', color: '#f59e0b' },
    ],
  },
  acts: [
    {
      id: 'act1_unfolded_box',
      title: '第 1 幕 · 看拆开的纸盒',
      subtitle: '正方体盒子剪开后都是 6 个正方形连在一起！固定 2 号面做底面，猜猜谁会折到正上方做盒盖？',
      cameraPreset: 'top_ortho',
      defaultProgress: 0,
      quickQuestion: {
        prompt: '在中间横排 2—3—4—5 四个相连的正方形里，如果 2 号在盒底，哪个面会翻到 2 号正上方做盒盖？',
        options: ['3 号面（紧挨着 2 号）', '4 号面（隔着 3 号）', '5 号面（隔了两格）'],
        correctIndex: 1,
        feedbackCorrect: '太准啦！3 号折起 90° 做右侧立墙，再连着的 4 号又折 90°（共 180°）刚好封在 2 号正上方！',
        feedbackRetry: '3 号紧挨 2 号，折起来是立着的侧墙，再往后折一次的是几号？',
      },
    },
    {
      id: 'act2_fold_up',
      title: '第 2 幕 · 沿保留的 5 条棱折起',
      subtitle: '折起 60°：1 号、6 号前后立起，3—4—5 像卷帘一样依次向右上方合拢！',
      cameraPreset: 'iso_45',
      defaultProgress: 0.67,
    },
    {
      id: 'act3_box_closed',
      title: '第 3 幕 · 还原正方体纸盒',
      subtitle: '90° 合拢成盒！点任意面透视查看三组平行相对面：1⇔6，2⇔4，3⇔5。',
      cameraPreset: 'iso_45',
      defaultProgress: 1,
    },
    {
      id: 'act4_explore_nets',
      title: '第 4 幕 · 探索不同的剪法',
      subtitle: '来回拖动折叠滑杆，体会为什么 6 个正方形必须保留 5 条相连棱才能折回完整纸盒！',
      cameraPreset: 'iso_45',
      defaultProgress: 0.85,
    },
  ],
  clueText: '同一直线上“隔一相对”：竖列 1 隔着 2 对 6；横排 2 隔着 3 对 4，3 隔着 4 对 5！',
  fullAnswerText: '1 号面相对的是 6 号面；2 号面相对的是 4 号面；3 号面相对的是 5 号面。',
  commonMisconception: COMMON_MISCONCEPTIONS.bsdb_3b_p68_unfold_cube_box,
  followUpQuiz: {
    prompt: '【拆盒棱数奥秘】一个封闭的正方体纸盒共有 12 条棱。要把它剪开平铺成 6 个面相连的一张展开图，一共要剪开几条棱？',
    options: ['2 条棱', '6 条棱', '7 条棱'],
    correctIndex: 2,
    retryHint: '6 个正方形连成一片而不散开，中间最少要保留几条折痕棱把它们串起来？（6 − 1 = 5 条折痕！）',
    explanation: '6 个面连成一片需要保留 5 条公共折痕棱，其余 12 − 5 = 7 条棱都需要剪开才能完全展平。',
  },
};

/** 3. 四年级上册（2026秋新课标版）P83《翻滚正方体》 */
export const bsdb_4a_p83_roll_cube: ExtendedProblemItem = {
  id: 'bsdb_4a_p83_roll_cube',
  title: '翻滚正方体：蓝色面在数字带上的印迹规律',
  badge: '北师大真题 · 四上P83',
  stemText:
    '如图，正方体的顶面是蓝色的。当正方体从「起点」开始在写有 1～15 的带子上向右滚动时：（1）蓝色面经过（贴地落在）的第一个数是几？（2）从起点滚动到 15，蓝色面经过的数分别是多少？',
  engineType: 'CUBE_ROLL_STAMP',
  textbookMeta: {
    publisher: '北师大版',
    editionLabel: '2026秋新课标版',
    grade: '四年级',
    semester: '上册',
    unitTitle: '第六单元 图形的奥秘',
    lessonTitle: '翻滚正方体',
    printPage: 83,
    sliceImageUrl: '/textbook_slices/bsdb_4a_p83_roll_cube.png',
  },
  cubeRoll: {
    rows: 3,
    cols: 16,
    startRow: 1,
    startCol: 0,
    initialFaces: {
      top: '蓝',
      bottom: '底',
      front: '前',
      back: '后',
      left: '左',
      right: '右',
    },
    faceColors: {
      '蓝': '#38bdf8',
    },
    cellLabels: P83_STRIP_LABELS,
    steps: Array<RollDirection>(15).fill('right'),
    targetFaceLabel: '蓝',
    questionSlot: 'bottom',
  },
  acts: [
    {
      id: 'act1_start_pose',
      title: '第 1 幕 · 看起点朝向',
      subtitle:
        '正方体放在「起点」格，蓝色面朝上（在顶面）。先猜一猜：向右翻滚后，蓝色面贴地经过的第一个数是 1 还是 2？',
      cameraPreset: 'iso_45',
      defaultProgress: 0,
      quickQuestion: {
        prompt: '正方体在起点时蓝色面在“顶面”，向右滚动后，蓝色面经过（贴在地面上）的第一个数是几？',
        options: ['1（第一次滚动就落在 1 上）', '2（第 1 滚转到右侧面，第 2 滚才贴地落在 2 上）', '4（滚满一圈才落下）'],
        correctIndex: 1,
        feedbackCorrect: '空间想象力满分！第 1 滚原右侧面落在 1 上、蓝色面转到右侧；第 2 滚蓝色面才拍在数字 2 上！',
        feedbackRetry: '注意起点蓝色面在“顶上”不在右侧哦！向右翻 90° 到 1 时，顶面转到了哪一侧？点第 2 幕亲眼看！',
      },
    },
    {
      id: 'act2_first_stamp_2',
      title: '第 2 幕 · 滚两步印在 2 上',
      subtitle: '滚第 1 步到 1 时蓝面刚转到右侧；再绕右底棱滚第 2 步到 2，蓝色面啪地贴地，印出第 1 枚蓝印「2」！',
      cameraPreset: 'iso_45',
      defaultProgress: 2 / 15,
      pauseHint: '拖动下方步进滑杆到“满1圈(4步)”，看看滚到 4 时蓝色面回到了哪里！',
    },
    {
      id: 'act3_period_4_to_15',
      title: '第 3 幕 · 滚到 15 找周期规律',
      subtitle: '每滚 4 步转满一圈（360°）！从 2 开始每次加 4，蓝色面依次印在 2、6、10、14 上！',
      cameraPreset: 'top_ortho',
      defaultProgress: 1,
    },
    {
      id: 'act4_free_roll_lab',
      title: '第 4 幕 · 上下左右自由滚印实验',
      subtitle: '点击下方 ⬆️⬇️⬅️➡️ 方向键（或切换 5×5 骰子棋盘），试试“右→下→左→上”转一圈回起点朝向变没变！',
      cameraPreset: 'iso_45',
      defaultProgress: 1,
    },
  ],
  clueText:
    '正方体沿同一方向翻滚时，只有顶、右、底、左 4 个面轮流着地（前后面只自转不着地），所以每滚 4 格就是一个完整周期！',
  fullAnswerText:
    '（1）蓝色面经过的第一个数是 2（第 1 次滚到 1 时蓝色面转到右侧，第 2 次滚到 2 才贴地）。（2）正方体每向右滚 4 格循环一圈，从起点滚到 15，蓝色面经过的数依次是：2、6、10、14。',
  commonMisconception: COMMON_MISCONCEPTIONS.bsdb_4a_p83_roll_cube,
  followUpQuiz: {
    prompt: '【规律延伸小题】如果这条数字带继续往右延长，蓝色面第 5 次经过的数会是多少？',
    options: ['16', '18', '20'],
    correctIndex: 1,
    retryHint: '前四次分别是 2、6、10、14，每次相隔几个数？用第 4 次的 14 再往后加一个周期试试！',
    explanation: '正方体沿直线翻滚一圈经过 4 个数（周期为 4），第 4 次在 14，因此第 5 次在 14 + 4 = 18。',
  },
};

/** 4. 四年级上册（2026秋新课标版）P92《九章算术·两蔓相遇》 */
export const bsdb_4a_p92_jiuzhang_meet: ExtendedProblemItem = {
  id: 'bsdb_4a_p92_jiuzhang_meet',
  title: '九章算术·两蔓相遇：高墙瓜蔓与葫芦蔓相逢',
  badge: '北师大真题 · 四上P92',
  stemText:
    '【改编自《九章算术》】一墙高 9 尺（1 尺 = 10 寸，即 90 寸）。瓜蔓从墙顶往下爬，每日长 5 寸；葫芦蔓从墙根往上爬，每日长 1 尺（10 寸）。问：两蔓几日相遇？相遇处距墙顶多少寸？',
  engineType: 'LINEAR_MOTION',
  textbookMeta: {
    publisher: '北师大版',
    editionLabel: '2026秋新课标版',
    grade: '四年级',
    semester: '上册',
    unitTitle: '数学好玩 · 传统文化名题',
    lessonTitle: '相遇问题（九章算术·两蔓相遇）',
    printPage: 92,
    sliceImageUrl: '/textbook_slices/bsdb_4a_p92_jiuzhang_meet.png',
  },
  linearMotion: {
    mode: 'meet',
    totalDistanceM: 90,
    actorAName: '瓜蔓',
    actorBName: '葫芦蔓',
    speedAMPerMin: 5,
    speedBMPerMin: 10,
    unitLabel: '寸',
    timeUnitLabel: '日',
    landmarks: [
      { name: '相逢处(距顶30寸)', positionM: 30, icon: 'flag' },
      { name: '墙腰中点(45寸)', positionM: 45, icon: 'post' },
    ],
  },
  acts: [
    {
      id: 'act1_unit_convert',
      title: '第 1 幕 · 统一尺寸看方向',
      subtitle:
        '先把古制单位化成寸：墙高 9 尺 = 90 寸，瓜蔓每日长 5 寸，葫芦蔓每日长 1 尺 = 10 寸，上下相向生长！',
      cameraPreset: 'iso_45',
      defaultProgress: 0,
      motionTargetKind: 'start',
      quickQuestion: {
        prompt: '瓜蔓从上往下每日长 5 寸，葫芦蔓从下往上每日长 10 寸，两蔓会在墙腰中点（45寸）偏向哪一侧相遇？',
        options: ['偏墙顶一侧（距瓜蔓起点更近）', '正中间 45 寸处', '偏墙根一侧（距葫芦蔓起点更近）'],
        correctIndex: 0,
        feedbackCorrect: '判断精准！葫芦蔓每日长 10 寸是瓜蔓的 2 倍，爬得更快，所以会在偏上方的 30 寸处相逢！',
        feedbackRetry: '两蔓生长的天数相同，瓜蔓每天只长 5 寸、葫芦蔓每天长 10 寸，谁走的路程更短？',
      },
    },
    {
      id: 'act2_one_day',
      title: '第 2 幕 · 看 1 日合长多少寸',
      subtitle: '第 1 日结束：瓜蔓长 5 寸，葫芦蔓长 10 寸，每过 1 日两蔓尖端就靠近 5 + 10 = 15 寸！',
      cameraPreset: 'iso_45',
      defaultProgress: 1 / 6,
      motionTargetKind: 'one_unit',
    },
    {
      id: 'act3_six_days_meet',
      title: '第 3 幕 · 第 6 日两蔓相逢',
      subtitle: '90 ÷ (5 + 10) = 6 日相逢！此时瓜蔓向下长了 5 × 6 = 30 寸（3尺），葫芦蔓向上长了 60 寸（6尺）！',
      cameraPreset: 'iso_45',
      defaultProgress: 1,
      motionTargetKind: 'event',
    },
    {
      id: 'act4_jiuzhang_origin',
      title: '第 4 幕 · 还原《九章算术》古籍原数',
      subtitle: '试着把路程改为古籍原题 102 寸（十尺二寸）、两蔓速度改为 7 寸/日与 10 寸/日，看看是不是也是 6 日相逢！',
      cameraPreset: 'top_ortho',
      defaultProgress: 0.5,
      motionTargetKind: 'sandbox',
    },
  ],
  clueText: '先统一单位（1 尺 = 10 寸 ⇒ 9 尺 = 90 寸，1 尺/日 = 10 寸/日），再用“总墙高 ÷ 每日合长寸数 = 相遇日数”。',
  fullAnswerText:
    '解：1 尺 = 10 寸，墙高 9 尺 = 90 寸，葫芦蔓每日长 10 寸。两蔓每日合长 5 + 10 = 15（寸），90 ÷ 15 = 6（日）相遇，相遇处距墙顶 5 × 6 = 30（寸）（即 3 尺）。',
  commonMisconception: COMMON_MISCONCEPTIONS.bsdb_4a_p92_jiuzhang_meet,
  followUpQuiz: {
    prompt:
      '【《九章算术》古籍原题】“今有垣高一丈二寸（10尺2寸 = 102寸）。瓠生于堂下，蔓日长七寸；瓜生于堂上，蔓日长一尺（10寸）。问几何日相逢？”',
    options: ['5 日', '6 日', '7 日'],
    correctIndex: 1,
    retryHint: '先算两蔓一日共长多少寸：7 + 10 = 17（寸），再看 102 寸里面有几个 17 寸？',
    explanation: '每日合长 7 + 10 = 17（寸），总距 102 ÷ 17 = 6（日）相逢！课本改编题与《九章算术》原题答案同为 6 日！',
  },
};

/** 5. 四年级上册（2026秋新课标版）P79《切开立体图形·正方体横竖斜切拓展》 */
export const bsdb_4a_p79_cube_slice: ExtendedProblemItem = {
  id: 'bsdb_4a_p79_cube_slice',
  title: '切开立体图形：正方体横切、竖切与斜切截面拓展',
  badge: '北师大拓展 · 四上P79',
  stemText:
    '学完圆柱的横切、竖切与斜切后，再来切一切正方体豆腐块！如果分别按①平行底面横切（0°）、②垂直底面竖切（90°）、③沿侧面斜切（35°）切开正方体，切口分别是什么形状？斜切还会是正方形吗？',
  engineType: 'SOLID_SLICE',
  textbookMeta: {
    publisher: '北师大版',
    editionLabel: '2026秋新课标版',
    grade: '四年级',
    semester: '上册',
    unitTitle: '第六单元 图形的奥秘',
    lessonTitle: '切开立体图形（正方体拓展）',
    printPage: 79,
    sliceImageUrl: '/textbook_slices/bsdb_4a_p79_solid_slice.png',
  },
  solidSlice: {
    solid: 'cube',
    slicePreset: 'horizontal',
    tiltAngleDeg: 0,
    offsetNormalized: 0,
  },
  acts: [
    {
      id: 'act1_cube_horiz',
      title: '第 1 幕 · ① 平行底面横切（0°）',
      subtitle: '刀面水平切过正方体（0°），拉开上下两半：四条边都与正方体棱等长且垂直，截面是正方形！',
      cameraPreset: 'iso_45',
      defaultProgress: 0.8,
      quickQuestion: {
        prompt: '如果把切刀倾斜 35° 斜着切穿正方体的前后两个面（未碰到上下底棱），切出来的截面是什么形状？',
        options: ['还是正方形', '长方形（斜截边比棱长更长）', '椭圆形'],
        correctIndex: 1,
        feedbackCorrect: '一眼看穿本质！斜切的一对边仍等于正方体棱长，但另一对斜边被拉长了，邻边不等长所以是长方形！',
        feedbackRetry: '直角三角形的斜边比直角边长！斜着切过去的那条交线跟原来的棱还一样长吗？',
      },
    },
    {
      id: 'act2_cube_vert',
      title: '第 2 幕 · ② 垂直底面竖切（90°）',
      subtitle: '把刀竖直（90°）平行于左右侧面切下：四条交线依然等于棱长，截面仍是正方形！',
      cameraPreset: 'iso_45',
      defaultProgress: 0.85,
    },
    {
      id: 'act3_cube_oblique',
      title: '第 3 幕 · ③ 倾斜 35° 斜切验证',
      subtitle: '刀面斜转 35°：看下方 2D 截面卡！一对边保持棱长不变，另一对斜截边明显拉长，截面变成了长方形！',
      cameraPreset: 'iso_45',
      defaultProgress: 0.9,
    },
    {
      id: 'act4_cube_sandbox',
      title: '第 4 幕 · 自由转刀对比圆柱与正方体',
      subtitle: '拖动切刀倾角滑杆（0°～90°）对比观察：平面围成的正方体切出直边图形，曲面圆柱斜切出椭圆曲线！',
      cameraPreset: 'iso_45',
      defaultProgress: 0.9,
    },
  ],
  clueText:
    '正方体每个面都是平面，平面与平面相交必定是直的线段！只有平行于正方体面切开时四边才等长成正方形，斜切会使一对边变长成长方形。',
  fullAnswerText:
    '① 平行于底面横切（0°）截面是正方形；② 平行于侧面竖切（90°）截面也是正方形；③ 倾斜 35° 斜切正方体时，一对边等于正方体棱长，另一对斜截边大于棱长，因此截面是长方形。',
  commonMisconception: COMMON_MISCONCEPTIONS.bsdb_4a_p79_cube_slice,
  followUpQuiz: {
    prompt: '【对比辨析小题】用平直的刀斜着（35°）分别切圆柱和正方体（均不碰上下底面），得到的截面分别是什么？',
    options: ['圆柱是椭圆形，正方体是长方形', '两个都是长方形', '圆柱是圆形，正方体是正方形'],
    correctIndex: 0,
    retryHint: '圆柱侧面是弯曲的曲面，正方体侧面是平直的平面，斜刀切在曲面上和切在平面上边缘一样吗？',
    explanation: '圆柱侧面是曲面，斜切截出光滑闭合曲线即椭圆形；正方体侧面都是平面，斜切截出四条直边且邻边不等长，即长方形。',
  },
};

export const BSDB_2A_P72_SYM_FOLD_ITEM = bsdb_2a_p72_sym_fold as PopbookProblemItem;
export const BSDB_3B_P68_UNFOLD_CUBE_BOX_ITEM = bsdb_3b_p68_unfold_cube_box as PopbookProblemItem;
export const BSDB_4A_P83_ROLL_CUBE_ITEM = bsdb_4a_p83_roll_cube;
export const BSDB_4A_P92_JIUZHANG_MEET_ITEM = bsdb_4a_p92_jiuzhang_meet as PopbookProblemItem;
export const BSDB_4A_P79_CUBE_SLICE_ITEM = bsdb_4a_p79_cube_slice as PopbookProblemItem;

export const BSDB_REUSABLE_EXTRA_ITEMS: PopbookProblemItem[] = [
  BSDB_2A_P72_SYM_FOLD_ITEM,
  BSDB_3B_P68_UNFOLD_CUBE_BOX_ITEM,
  BSDB_4A_P92_JIUZHANG_MEET_ITEM,
  BSDB_4A_P79_CUBE_SLICE_ITEM,
];

export const BSDB_EXTRA_ITEMS: ExtendedProblemItem[] = [
  bsdb_2a_p72_sym_fold,
  bsdb_3b_p68_unfold_cube_box,
  bsdb_4a_p83_roll_cube,
  bsdb_4a_p92_jiuzhang_meet,
  bsdb_4a_p79_cube_slice,
];
