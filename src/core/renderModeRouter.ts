/**
 * Elementary Math Multi-Modal Render Mode Router (4 Golden Modes)
 *
 * Classifies every elementary math problem into one of 4 mutually exclusive,
 * collectively exhaustive presentation modes based on the student's core
 * Cognitive Bottleneck:
 *
 *  1. `whiteboard_tutor` (~35%, Universal Fallback Ace): AI 1-on-1 teacher + voice-synced streaming
 *     handwriting whiteboard (equations, fill-in-the-blank, comparison, vertical arithmetic, clever calc)
 *  2. `planar_25d`       (~25%): zero-distortion interactive manipulatives (make-10 ten-frame, clock hands,
 *     ruler ticks, fraction coloring, symmetry/translation)
 *  3. `spatial_3d`       (~25%): 3D occlusion, hidden back faces, spatial folding/layering, volume/surface
 *  4. `story_cinema`     (~15%): multi-round temporal evolution & classic word-problem traps (16:9 micro-cinema)
 *
 * Production 3-tier latency funnel:
 *   Tier 1: Textbook Bank Pre-Tagged (0 ms)
 *   Tier 2: Local Deterministic Rule Router (< 1 ms, this module)
 *   Tier 3: Solver LLM Streaming First-Token Piggyback (< 200 ms, when `fallbackToLlmFirstToken: true`)
 */

export type RenderModeCategory =
  | 'whiteboard_tutor'
  | 'planar_25d'
  | 'spatial_3d'
  | 'story_cinema';

export interface RenderModeDecision {
  category: RenderModeCategory;
  categoryLabel: string;
  shareLabel: string;
  cognitiveBottleneck: string;
  matchedSignals: string[];
  fallbackToLlmFirstToken: boolean;
  latencyMs: number;
}

export interface RenderModeCategoryMeta {
  category: RenderModeCategory;
  label: string;
  shortLabel: string;
  shareLabel: string;
  badgeColor: string;
  badgeBg: string;
  borderColor: string;
  cognitiveBottleneck: string;
  whyThisMode: string;
  typicalTopics: string;
}

export const RENDER_MODE_CATALOG: readonly RenderModeCategoryMeta[] = [
  {
    category: 'whiteboard_tutor',
    label: 'AI 老师同步手写板书（1v1 陪讲 · 通用兜底王牌）',
    shortLabel: 'AI 同步手写板书',
    shareLabel: '约占 35%',
    badgeColor: '#9d174d',
    badgeBg: '#fce7f3',
    borderColor: '#ec4899',
    cognitiveBottleneck: '算式巧比大小、竖式进退位、填空与规律推导，重在名师语音陪讲 + 荧光笔圈画 + 逐字手写板书与互动提问。',
    whyThisMode: '左 AI 老师口型手势陪讲 + 右米白信纸/方格纸流式手写板书 + 弧线连线 + 苏格拉底选答',
    typicalTopics: '比大小填空(> < =)、两位数进退位竖式、递等式巧算、口算规律、通用文字兜底',
  },
  {
    category: 'planar_25d',
    label: '平面教具微交互（2.5D 零畸变）',
    shortLabel: '平面教具 2.5D',
    shareLabel: '约占 25%',
    badgeColor: '#065f46',
    badgeBg: '#d1fae5',
    borderColor: '#10b981',
    cognitiveBottleneck: '十格阵数量具象拆分、表盘/直尺刻度读取、分数涂色与平移对称，绝不能有 3D 近大远小透视畸变。',
    whyThisMode: 'HiDPI 超清零畸变教具 + Q 弹挤压拉伸反馈 + 手指直接拨针/拖拽',
    typicalTopics: '凑十法/破十法、钟表经过时间、直尺测量、分数涂色、线段图、轴对称与平移、统计图',
  },
  {
    category: 'spatial_3d',
    label: '空间立体交互（3D 柔光棚）',
    shortLabel: '空间立体 3D',
    shareLabel: '约占 25%',
    badgeColor: '#92400e',
    badgeBg: '#fef3c7',
    borderColor: '#f59e0b',
    cognitiveBottleneck: '三维遮挡、背面盲区、展开折叠与立体分层，2D 平面画不清，必须 360° 旋转或分层透视。',
    whyThisMode: 'Three.js 皮克斯柔光棚 + 自由旋转 / 三视图切镜 / 悬浮分层拆解',
    typicalTopics: '搭积木三视图、长方体/正方体体积与展开图、圆柱圆锥切分、滚骰子、立体天平',
  },
  {
    category: 'story_cinema',
    label: '动态叙事播片（微动画电影）',
    shortLabel: '动态叙事播片',
    shareLabel: '约占 15%',
    badgeColor: '#3730a3',
    badgeBg: '#e0e7ff',
    borderColor: '#6366f1',
    cognitiveBottleneck: '多回合时间演变与经典应用题陷阱，孩子识字但脑内演不出连续过程，需要分幕角色演绎。',
    whyThisMode: '16:9 宽银幕微电影 + 4 幕分镜剧本 + 进度条倍速 + WebM 短视频导出',
    typicalTopics: '蜗牛爬井、鸡兔同笼、相遇追及、火车过桥、排队之间、植树间隔、烙饼渡河、周期循环',
  },
];

export type ShowcaseTargetCaseId = 'W1' | 'W2' | '2A' | '2B' | '1A' | '1B' | '3A' | '3B';

export interface RouterPresetExample {
  id: string;
  label: string;
  question: string;
  expectedCategory: RenderModeCategory;
  targetCaseId: ShowcaseTargetCaseId;
}

export const ROUTER_DEMO_PRESETS: readonly RouterPresetExample[] = [
  {
    id: 'preset_compare_eq',
    label: '✏️ 算式巧比大小',
    question: '在 ○ 里填上 “>”“<” 或 “=”，并与同伴说一说：34 + 29 ○ 29 + 34，53 - 36 ○ 54 - 36。',
    expectedCategory: 'whiteboard_tutor',
    targetCaseId: 'W1',
  },
  {
    id: 'preset_vertical_add',
    label: '📝 进位竖式 38+27',
    question: '用竖式计算两位数进位加法：38 + 27 等于多少？注意个位满十向十位进 1。',
    expectedCategory: 'whiteboard_tutor',
    targetCaseId: 'W2',
  },
  {
    id: 'preset_make10',
    label: '🍓 凑十法 8+5',
    question: '一年级数学：用凑十法计算 8 + 5 等于多少？把 5 分成几和几？',
    expectedCategory: 'planar_25d',
    targetCaseId: '2A',
  },
  {
    id: 'preset_clock',
    label: '⏰ 钟表经过时间',
    question: '钟面上现在是 7 时 45 分，再过 35 分钟是几时几分？',
    expectedCategory: 'planar_25d',
    targetCaseId: '2B',
  },
  {
    id: 'preset_blocks',
    label: '🧱 搭积木三视图',
    question: '用相同的小正方体搭积木，从正面看有 5 格，从上面看有 5 格，从右面看有 4 格，一共搭了几块？',
    expectedCategory: 'spatial_3d',
    targetCaseId: '1A',
  },
  {
    id: 'preset_volume',
    label: '🧊 长方体体积',
    question: '一个长方体长 3 厘米、宽 2 厘米、高 2 厘米，一共可以摆多少个 1 立方厘米的小正方体？求体积。',
    expectedCategory: 'spatial_3d',
    targetCaseId: '1B',
  },
  {
    id: 'preset_snail',
    label: '🐌 蜗牛爬井',
    question: '一只小蜗牛掉进 10 米深的井里，白天向上爬 3 米，晚上往下滑 2 米，几天能爬出井口？',
    expectedCategory: 'story_cinema',
    targetCaseId: '3A',
  },
  {
    id: 'preset_chicken_rabbit',
    label: '🐥 鸡兔同笼',
    question: '鸡兔同笼，从上面数有 5 个头，从下面数有 14 只脚，鸡和兔各有几只？',
    expectedCategory: 'story_cinema',
    targetCaseId: '3B',
  },
];

interface SignalRule {
  label: string;
  pattern: RegExp;
}

const STORY_CINEMA_RULES: readonly SignalRule[] = [
  { label: '蜗牛爬井', pattern: /蜗牛.{0,12}爬|白天.{0,8}爬.{0,12}(晚上|夜).{0,8}滑/ },
  { label: '鸡兔同笼', pattern: /鸡兔同笼|(?:头.{0,14}(?:脚|腿)|(?:脚|腿).{0,14}头)/ },
  { label: '行程相遇追及', pattern: /相向而行|相遇|追及|追上|背向而行/ },
  { label: '火车过桥', pattern: /火车.{0,24}(?:过桥|通过.{0,20}(?:桥|隧道))|车长.{0,20}桥长/ },
  { label: '排队之间', pattern: /排队.{0,16}(?:之间|中间|第)|从(?:前|左)数第.{0,12}第|第\s*\d+\s*到第\s*\d+/ },
  { label: '植树间隔', pattern: /植树|栽树|每隔\s*\d+\s*米|路灯.{0,10}每隔/ },
  { label: '烙饼优化', pattern: /烙饼|平底锅.{0,10}(?:两面|每次)/ },
  { label: '渡河问题', pattern: /渡河|过河.{0,14}(?:小船|最多坐)/ },
  { label: '曹冲称象', pattern: /曹冲称象|船.{0,8}石头.{0,8}大象/ },
  { label: '喝牛奶兑水', pattern: /喝.{0,8}牛奶.{0,12}(?:加满水|兑水)/ },
  { label: '周期循环', pattern: /周期|规律.{0,10}第\s*\d+\s*个|循环排列|照这样排下去/ },
];

const SPATIAL_3D_RULES: readonly SignalRule[] = [
  { label: '立体几何体', pattern: /正方体|长方体|圆柱|圆锥|立体图形|三棱柱|棱锥/ },
  { label: '搭积木三视图', pattern: /搭积木|小正方体|三视图|从正面看|从上面看|从左面看|从右面看|观察物体/ },
  { label: '展开与折叠', pattern: /展开图|折叠|相对的面|对面是几|折成正方体/ },
  { label: '滚骰子', pattern: /滚骰子|骰子.{0,8}(?:翻滚|滚动|点数)/ },
  { label: '立体体积表面积', pattern: /体积|容积|表面积|立方厘米|立方分米|立方米/ },
  { label: '立体切分', pattern: /(?:切开|锯成|截成).{0,12}(?:段|块|表面积|增加)/ },
  { label: '立体沙盘方位', pattern: /东南西北.{0,14}(?:沙盘|立体|建筑|楼)|立体沙盘/ },
  { label: '实物天平等量', pattern: /天平|砝码|翘翘板.{0,10}(?:西瓜|苹果|一样重)/ },
];

const PLANAR_25D_RULES: readonly SignalRule[] = [
  { label: '凑十破十十格阵', pattern: /凑十|破十|借十|平十法|十格阵/ },
  { label: '钟表经过时间', pattern: /钟面|钟表|几时几分|经过多少分|过\s*\d+\s*分钟|分针|时针/ },
  { label: '直尺长度测量', pattern: /直尺|刻度|厘米|毫米|量一量|测量长度/ },
  { label: '线段图与数轴', pattern: /线段图|数轴|跳一跳/ },
  { label: '分数与涂色', pattern: /分数|几分之几|涂色|平均分成\s*\d+\s*份|\d+\s*\/\s*\d+/ },
  {
    label: '倍数与分组乘除',
    pattern:
      /几倍|倍数|的\s*[（(]?\d*[)）]?\s*倍|\d+\s*个\s*\d+\s*[只个根支条朵棵份]|平均分|每(?:盒|盘|组|排|行|份|袋|箱|人)\s*\d+/,
  },
  {
    label: '实物点数增减比多少',
    pattern: /数一数|一共有|还剩|飞走|吃掉|送给|拿走|划掉|又来|比.{1,10}(?:多|少)/,
  },
  {
    label: '互动场景配对与组合',
    pattern:
      /套圈|游乐场|得分|配对|组合|搭配|购物|凑钱|握手|卡片|比赛|选两样|相加等于|和为|和是/,
  },
  { label: '平面图形变换', pattern: /轴对称|对称轴|平移|旋转\s*\d+\s*度|周长|面积/ },
  { label: '统计图表', pattern: /统计图|条形图|折线图|统计表/ },
  { label: '元角分换算', pattern: /元角分|找回.{0,8}元|付了.{0,8}元/ },
];

/** Concrete story/character/game/shopping nouns that belong in visual animation, not dry text whiteboard */
const VISUAL_STORY_SCENE_RE =
  /小[明红华丽刚鹿熊兔狗猴猫羊鸡鸭鸟]|白鹅|大鹅|松鼠|孔雀|游乐场|套圈|商店|超市|买|卖|购物|搭配|组合|握手|卡片|比赛|得分|苹果|香蕉|桃|梨|草莓|西瓜|糖|花|气球|铅笔|钢笔|书包|橡皮|尺子|笔记本|本子|硬币|动物|奇思|妙想|淘气|笑笑/;

const WHITEBOARD_PURE_CALC_RULES: readonly SignalRule[] = [
  {
    label: '算式比大小填空',
    pattern: /比大小|填上.{0,10}[>＞<＜=＝]|在\s*[○〇()（）]\s*里填|[>＞]\s*[“"']?\s*[<＜]/,
  },
  { label: '竖式进退位计算', pattern: /竖式|进位|退位|满十进|借一当十|验算/ },
  { label: '递等式与巧算', pattern: /递等式|脱式|巧算|简便计算|交换律|结合律|分配律/ },
];

const WHITEBOARD_ARITH_FILL_RULES: readonly SignalRule[] = [
  {
    label: '口算与算式填空',
    pattern: /口算|算一算|直接写出得数|括号里最大能填|填一填|乘法口诀|口诀/,
  },
  {
    label: '纯算式计算',
    pattern: /^\s*[\d()（）\s+\-×÷*/=＝?？.]+$/,
  },
];

function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function matchRules(text: string, rules: readonly SignalRule[]): string[] {
  const hits: string[] = [];
  for (let i = 0; i < rules.length; i += 1) {
    if (rules[i].pattern.test(text)) {
      hits.push(rules[i].label);
    }
  }
  return hits;
}

function buildDecision(
  category: RenderModeCategory,
  matchedSignals: string[],
  fallbackToLlmFirstToken: boolean,
  t0: number
): RenderModeDecision {
  const meta =
    RENDER_MODE_CATALOG.find((m) => m.category === category) ?? RENDER_MODE_CATALOG[0];
  const elapsed = Math.max(0.01, Number((nowMs() - t0).toFixed(2)));
  return {
    category,
    categoryLabel: meta.label,
    shareLabel: meta.shareLabel,
    cognitiveBottleneck: meta.cognitiveBottleneck,
    matchedSignals,
    fallbackToLlmFirstToken,
    latencyMs: elapsed,
  };
}

/**
 * Classifies an elementary math problem text into one of the 4 golden modes:
 * `whiteboard_tutor` | `planar_25d` | `spatial_3d` | `story_cinema` in < 1 ms.
 *
 * Priority resolution:
 * 1) Strong `story_cinema` multi-round narrative / trap patterns (e.g. 蜗牛爬井, 鸡兔同笼, 相遇追及)
 * 2) Strong `spatial_3d` 3D occlusion / folding / volume patterns (e.g. 三视图, 展开图, 长方体体积)
 * 3) Strong `planar_25d` manipulative patterns (e.g. 凑十法, 钟表经过时间, 直尺, 分数, 轴对称)
 * 4) Strong `whiteboard_tutor` equation / comparison / vertical calculation patterns (e.g. 比大小 ○, 竖式, 巧算)
 * 5) Visual diagram hint (`has3DDiagramHint === true`) -> `spatial_3d`
 * 6) Universal safe fallback -> `whiteboard_tutor` with `fallbackToLlmFirstToken: true`
 *    (AI 1-on-1 teacher + handwriting whiteboard can gracefully teach ANY problem while LLM first token refines <200ms)
 */
export function classifyProblemRenderMode(
  questionText: string,
  has3DDiagramHint = false
): RenderModeDecision {
  const t0 = nowMs();
  const normalized = (questionText || '').trim();

  if (!normalized) {
    if (has3DDiagramHint) {
      return buildDecision('spatial_3d', ['3D 题图结构提示'], false, t0);
    }
    return buildDecision('whiteboard_tutor', [], true, t0);
  }

  const storyHits = matchRules(normalized, STORY_CINEMA_RULES);
  const spatialHits = matchRules(normalized, SPATIAL_3D_RULES);
  const planarHits = matchRules(normalized, PLANAR_25D_RULES);
  const pureCalcHits = matchRules(normalized, WHITEBOARD_PURE_CALC_RULES);
  const arithFillHits = !VISUAL_STORY_SCENE_RE.test(normalized)
    ? matchRules(normalized, WHITEBOARD_ARITH_FILL_RULES)
    : [];
  const whiteboardHits = [...pureCalcHits, ...arithFillHits];

  // 1) Narrative / multi-round word problem traps need temporal storytelling cinema
  if (storyHits.length > 0 && storyHits.length >= spatialHits.length) {
    return buildDecision('story_cinema', storyHits, false, t0);
  }

  // 2) Spatial 3D geometry / occlusion / folding needs interactive 3D orbit & layer reveal
  if (spatialHits.length > 0) {
    return buildDecision('spatial_3d', spatialHits, false, t0);
  }

  // 3) Precision 2.5D manipulatives (make-10, clock, ruler, fractions, multiples/groups, object actions, dynamic scenes)
  //    Preserve explicit 3D diagram hint when the only planar hit is generic counting ("数一数一共有几个").
  if (planarHits.length > 0) {
    if (
      has3DDiagramHint &&
      planarHits.length === 1 &&
      planarHits[0] === '实物点数增减比多少'
    ) {
      return buildDecision('spatial_3d', ['3D 题图结构提示'], false, t0);
    }
    return buildDecision('planar_25d', planarHits, false, t0);
  }

  // 4) Pure calculation whiteboard tutor ONLY (comparison ○, vertical arithmetic, clever calc, pure arithmetic fill)
  if (whiteboardHits.length > 0) {
    return buildDecision('whiteboard_tutor', whiteboardHits, false, t0);
  }

  // 5) Diagram hint from upstream OCR/VLM detector indicates 3D solid figure
  if (has3DDiagramHint) {
    return buildDecision('spatial_3d', ['3D 题图结构提示'], false, t0);
  }

  // 6) Flipped universal animation fallback: non-empty story/application problems default to animated planar_25d!
  return buildDecision('planar_25d', [], true, t0);
}
