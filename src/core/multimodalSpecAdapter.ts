import { classifyProblemRenderMode, RenderModeCategory } from './renderModeRouter';
import { PopbookProblemItem, SolutionScript } from './schema';

/* ============================================================================
 * 1. Unified MultimodalLessonSpec Contract (Backend + Catalog + Local Fallback)
 * ============================================================================ */

export interface ThinkingGuideSpec {
  /** Key condition phrases / numbers / question clauses highlighted in Step ① */
  key_clues?: string[];
  /** ① 读懂题意：已知什么 → 要求什么 */
  step1_understand: string;
  /** ② 破题思路（核心！）：为什么这么想、突破口在哪 */
  step2_breakthrough: string;
  /** ③ 分步推演：每一步算什么现实含义 + 算式 */
  step3_derivation: string[];
  /** ④ 避坑与口诀总结 + 规范作答 */
  step4_takeaway: string;
}

export interface MultimodalQuizSpec {
  prompt: string;
  options: string[];
  correct_index: number;
  feedback_correct?: string;
  feedback_retry?: string;
}

export type MultimodalSubtype =
  // whiteboard_tutor
  | 'vertical_arith'
  | 'compare_eq'
  | 'word_equation'
  | 'general_whiteboard'
  // planar_25d
  | 'make_ten'
  | 'break_ten'
  | 'clock_elapsed'
  | 'ruler_measure'
  | 'fraction_shade'
  | 'number_line'
  | 'bar_compare'
  // spatial_3d
  | 'voxel_3view'
  | 'cuboid_volume'
  | 'cube_net'
  | 'scale_balance'
  // story_cinema
  | 'periodic_climb'
  | 'head_legs_lift'
  | 'meet_chase'
  | 'queue_between';

export interface MultimodalLessonSpec {
  render_mode: RenderModeCategory;
  subtype: MultimodalSubtype | string;
  title: string;
  stem: string;
  answer: string;
  formula_summary: string;
  thinking_guide: ThinkingGuideSpec;
  quiz: MultimodalQuizSpec;
  payload: Record<string, unknown>;
  /** 'backend' if hydrated from API/catalog spec, 'synthesized' if derived locally */
  source?: 'backend' | 'synthesized';
}

const VALID_RENDER_MODES = new Set<RenderModeCategory>([
  'whiteboard_tutor',
  'planar_25d',
  'spatial_3d',
  'story_cinema',
]);

/** Dedicated interactive 3D engines that render directly as the single optimal stage */
const DEDICATED_CLASSIC_3D_ENGINES = new Set<string>([
  'GRID_FOLD_2D3D',
  'CUBE_NET_FOLD',
  'SOLID_SLICE',
  'CUBE_ROLL_STAMP',
  'LINEAR_MOTION',
]);

/**
 * Deterministic one-problem-one-optimal-stage selector:
 * - Dedicated spatial folding / net / slice / roll / linear-motion 3D engines, OR bespoke
 *   LIVE_GEN_3D scenes with `sceneCode` and no explicit `multimodalSpec` -> `'classic_3d'`
 * - All remaining problems (including all 1,054+ curated multimodalSpec lessons) -> `'multimodal'`
 */
export function pickOptimalStageKind(
  item?: PopbookProblemItem | null
): 'classic_3d' | 'multimodal' {
  if (!item) return 'multimodal';
  if (DEDICATED_CLASSIC_3D_ENGINES.has(item.engineType)) {
    return 'classic_3d';
  }
  const liveCode =
    item.liveGen3D?.sceneCode ||
    (item.liveGen3D as unknown as { code?: string } | undefined)?.code;
  const hasExplicitMultimodalSpec = Boolean(extractRawMultimodalSpec(item));
  if (item.engineType === 'LIVE_GEN_3D' && Boolean(liveCode) && !hasExplicitMultimodalSpec) {
    return 'classic_3d';
  }
  return 'multimodal';
}

/* ============================================================================
 * 2. Helper Utilities (Snake/Camel Normalization + Stem Clue Extraction)
 * ============================================================================ */

function isRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function pickStr(...candidates: unknown[]): string {
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim().length > 0) {
      return c.trim();
    }
  }
  return '';
}

function pickStrArray(...candidates: unknown[]): string[] {
  for (const c of candidates) {
    if (Array.isArray(c)) {
      const cleaned = c
        .map((item) => (typeof item === 'string' ? item.trim() : String(item ?? '').trim()))
        .filter((s) => s.length > 0);
      if (cleaned.length > 0) return cleaned;
    }
  }
  return [];
}

function pickNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function normalizeRenderMode(raw: unknown): RenderModeCategory | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (VALID_RENDER_MODES.has(cleaned as RenderModeCategory)) {
    return cleaned as RenderModeCategory;
  }
  if (/whiteboard|tutor|board|text|handwrit/.test(cleaned)) return 'whiteboard_tutor';
  if (/planar|2\.?5d|2d|flat|clock|ruler|fraction|make_?10/.test(cleaned)) return 'planar_25d';
  if (/spatial|3d|voxel|volume|cube|solid|balance/.test(cleaned)) return 'spatial_3d';
  if (/story|cinema|video|movie|motion|climb|chicken|queue/.test(cleaned)) return 'story_cinema';
  return null;
}

/**
 * Extracts key condition numbers, expressions, logical signal words, and the
 * question phrase from an elementary math stem so Step ① can highlight them
 * with warm-yellow / mint markers just like a real teacher reviewing a problem.
 */
export function extractKeyCluesFromStem(stem: string): string[] {
  const s = (stem || '').trim();
  if (!s) return [];
  const clues: string[] = [];
  const addClue = (token: string) => {
    const t = token.trim();
    if (!t || t.length < 2 || t.length > 26) return;
    if (!clues.some((existing) => existing === t || existing.includes(t))) {
      clues.push(t);
    }
  };

  // 1) Time / fraction / arithmetic expressions / numbers with units
  const numericMatches = s.match(
    /\d{1,2}\s*[:：]\s*\d{2}|\d+\s*\/\s*\d+|\d+(?:\.\d+)?\s*(?:厘米|分米|毫米|千米|公里|米|分钟|小时|时|分|秒|天|块|个|只|人|元|角|分|千克|克|吨|升|毫升|平方厘米|立方厘米|cm³|cm|m|次|倍|岁|页|本|颗|条|张|排|层|头|脚|只脚)/g
  );
  if (numericMatches) {
    for (const m of numericMatches.slice(0, 5)) addClue(m);
  }

  // 2) Core arithmetic expressions (e.g., 38 + 27, 34 + 29 ○ 29 + 34)
  const exprMatches = s.match(/\d+\s*[+\-×÷*\/]\s*\d+/g);
  if (exprMatches) {
    for (const m of exprMatches.slice(0, 3)) addClue(m);
  }

  // 3) High-value pedagogical condition words
  const signalKeywords = [
    '同时相向',
    '相向而行',
    '相背而行',
    '同向而行',
    '追及',
    '从正面看',
    '从上面看',
    '从右面看',
    '平均分',
    '白天向上爬',
    '白天爬',
    '晚上滑',
    '之间',
    '一共',
    '还剩',
    '原来',
    '比.*多',
    '比.*少',
    '进位',
    '退位',
    '交换位置',
    '经过',
    '轴对称',
    '对折',
    '展开图',
    '相对的面',
    '体积',
    '表面积',
  ];
  for (const kw of signalKeywords) {
    const m = s.match(new RegExp(kw));
    if (m && m[0]) addClue(m[0]);
  }

  // 4) Final question phrase ("...多少...？" / "...几...？")
  const qMatch = s.match(/[^，,。；;！？?!]*(?:多少|几[^，,。；;？?]*|哪个|什么|填上)[^，,。；;？?]*[？?]?/);
  if (qMatch && qMatch[0]) {
    const q = qMatch[0].trim();
    if (q.length <= 24) addClue(q);
  }

  // Fallback: at least highlight bare integers if nothing matched yet
  if (clues.length === 0) {
    const bareNums = s.match(/\d+(?:\.\d+)?/g);
    if (bareNums) {
      for (const n of bareNums.slice(0, 4)) clues.push(n);
    }
  }

  return clues.slice(0, 6);
}

/* ============================================================================
 * 3. Extract Raw Backend/Catalog Spec (Any Supported Nesting & Casing)
 * ============================================================================ */

export function extractRawMultimodalSpec(
  item?: Partial<PopbookProblemItem> | Record<string, unknown> | null,
  solution?: Record<string, unknown> | null
): Record<string, unknown> | null {
  const itemRec = isRecord(item) ? (item as Record<string, unknown>) : null;
  if (itemRec) {
    const direct = itemRec.multimodalSpec ?? itemRec.multimodal_spec;
    if (isRecord(direct)) return direct;
  }
  if (isRecord(solution)) {
    const fromSol = solution.multimodalSpec ?? solution.multimodal_spec;
    if (isRecord(fromSol)) return fromSol;
  }
  if (itemRec) {
    const paramBuckets = [
      itemRec.params,
      itemRec.universalMath,
      itemRec.countersBlocks,
      itemRec.barFraction,
      itemRec.clockTimeMoney,
      itemRec.voxelContainer,
      itemRec.linearMotion,
      itemRec.motionExtended,
      itemRec.balanceLogic,
      itemRec.cubeNet,
      itemRec.piePigeonhole,
      itemRec.liveGen3D,
    ];
    for (const bucket of paramBuckets) {
      if (isRecord(bucket)) {
        const nested = bucket.multimodalSpec ?? bucket.multimodal_spec;
        if (isRecord(nested)) return nested;
      }
    }
  }
  return null;
}

/* ============================================================================
 * 4. Normalize Raw Spec (Snake/Camel Safe + Zero Missing Required Fields)
 * ============================================================================ */

function normalizeQuiz(
  rawQuiz: unknown,
  fallbackQuiz: MultimodalQuizSpec
): MultimodalQuizSpec {
  if (!isRecord(rawQuiz)) return fallbackQuiz;
  const prompt = pickStr(rawQuiz.prompt, rawQuiz.question);
  const options = pickStrArray(rawQuiz.options, rawQuiz.choices);
  const idxRaw = pickNum(rawQuiz.correct_index ?? rawQuiz.correctIndex);
  if (!prompt || options.length < 2) return fallbackQuiz;
  const correctIndex =
    idxRaw !== null && idxRaw >= 0 && idxRaw < options.length ? Math.floor(idxRaw) : 0;
  return {
    prompt,
    options,
    correct_index: correctIndex,
    feedback_correct:
      pickStr(rawQuiz.feedback_correct, rawQuiz.feedbackCorrect, rawQuiz.explanation) ||
      fallbackQuiz.feedback_correct,
    feedback_retry:
      pickStr(rawQuiz.feedback_retry, rawQuiz.feedbackRetry, rawQuiz.retryHint) ||
      fallbackQuiz.feedback_retry,
  };
}

export function normalizeMultimodalSpec(
  raw: Record<string, unknown>,
  fallback: MultimodalLessonSpec
): MultimodalLessonSpec {
  const renderMode =
    normalizeRenderMode(raw.render_mode ?? raw.renderMode) ?? fallback.render_mode;
  const subtype = pickStr(raw.subtype, raw.sub_type, raw.subType) || fallback.subtype;
  const title = pickStr(raw.title) || fallback.title;
  const stem = pickStr(raw.stem, raw.stem_text, raw.stemText) || fallback.stem;
  const answer = pickStr(raw.answer, raw.full_answer, raw.fullAnswer) || fallback.answer;
  const formulaSummary =
    pickStr(raw.formula_summary, raw.formulaSummary, raw.formula) || fallback.formula_summary;

  const rawGuide = isRecord(raw.thinking_guide)
    ? raw.thinking_guide
    : isRecord(raw.thinkingGuide)
      ? raw.thinkingGuide
      : {};

  const keyClues = pickStrArray(
    rawGuide.key_clues,
    rawGuide.keyClues,
    raw.key_clues,
    raw.keyClues
  );

  const step3 = pickStrArray(
    rawGuide.step3_derivation,
    rawGuide.step3Derivation,
    rawGuide.derivation_steps,
    rawGuide.derivationSteps
  );

  const thinkingGuide: ThinkingGuideSpec = {
    key_clues: keyClues.length > 0 ? keyClues : fallback.thinking_guide.key_clues,
    step1_understand:
      pickStr(rawGuide.step1_understand, rawGuide.step1Understand) ||
      fallback.thinking_guide.step1_understand,
    step2_breakthrough:
      pickStr(rawGuide.step2_breakthrough, rawGuide.step2Breakthrough) ||
      fallback.thinking_guide.step2_breakthrough,
    step3_derivation:
      step3.length > 0 ? step3 : fallback.thinking_guide.step3_derivation,
    step4_takeaway:
      pickStr(rawGuide.step4_takeaway, rawGuide.step4Takeaway) ||
      fallback.thinking_guide.step4_takeaway,
  };

  const payload = isRecord(raw.payload)
    ? { ...fallback.payload, ...raw.payload }
    : fallback.payload;

  const quiz = normalizeQuiz(raw.quiz ?? raw.socratic_quiz ?? raw.socraticQuiz, fallback.quiz);

  return {
    render_mode: renderMode,
    subtype,
    title,
    stem,
    answer,
    formula_summary: formulaSummary,
    thinking_guide: thinkingGuide,
    quiz,
    payload,
    source: 'backend',
  };
}

/* ============================================================================
 * 5. Pure Local Heuristic Synthesizer (100% Zero-Error Coverage for Any Problem)
 * ============================================================================ */

function parseCompareEquations(stem: string): Array<{
  left: string;
  right: string;
  symbol: '>' | '<' | '=';
  reason: string;
}> {
  const results: Array<{ left: string; right: string; symbol: '>' | '<' | '='; reason: string }> = [];
  const evalSimple = (expr: string): number | null => {
    const cleaned = expr.replace(/\s+/g, '');
    const m = cleaned.match(/^(\d+(?:\.\d+)?)([+\-×÷*\/])(\d+(?:\.\d+)?)$/);
    if (!m) {
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : null;
    }
    const a = Number(m[1]);
    const op = m[2];
    const b = Number(m[3]);
    if (op === '+') return a + b;
    if (op === '-') return a - b;
    if (op === '×' || op === '*') return a * b;
    if ((op === '÷' || op === '/') && b !== 0) return a / b;
    return null;
  };

  const re =
    /(\d+(?:\s*[+\-×÷*\/]\s*\d+)?)\s*(?:○|◯|〇|□|\(\s*\)|（\s*）|__+)\s*(\d+(?:\s*[+\-×÷*\/]\s*\d+)?)/g;
  let m: RegExpExecArray | null = null;
  while ((m = re.exec(stem)) !== null && results.length < 4) {
    const left = m[1].trim();
    const right = m[2].trim();
    const lv = evalSimple(left);
    const rv = evalSimple(right);
    if (lv !== null && rv !== null) {
      const symbol: '>' | '<' | '=' = lv > rv ? '>' : lv < rv ? '<' : '=';
      const reason =
        symbol === '='
          ? `两边结果都是 ${lv}（相等填 “=”）`
          : `左边得 ${lv}，右边得 ${rv}（${lv} ${symbol} ${rv}）`;
      results.push({ left, right, symbol, reason });
    }
  }
  return results;
}

function parseVerticalArith(stem: string): {
  a: number;
  b: number;
  op: '+' | '-';
  result: number;
  hasCarryOrBorrow: boolean;
} | null {
  const m = stem.match(/(\d{2,3})\s*([+\-－＋])\s*(\d{1,3})/);
  if (!m) return null;
  const a = parseInt(m[1], 10);
  const op: '+' | '-' = m[2] === '-' || m[2] === '－' ? '-' : '+';
  const b = parseInt(m[3], 10);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a > 999 || b > 999) return null;
  if (op === '-' && a < b) return null;
  const result = op === '+' ? a + b : a - b;
  const hasCarryOrBorrow =
    op === '+'
      ? (a % 10) + (b % 10) >= 10 || Math.floor(a / 10) % 10 + Math.floor(b / 10) % 10 >= 10
      : a % 10 < b % 10;
  return { a, b, op, result, hasCarryOrBorrow };
}

function parseMakeOrBreakTen(stem: string): {
  kind: 'make_ten' | 'break_ten';
  a: number;
  b: number;
  result: number;
} | null {
  const addM = stem.match(/\b([6-9])\s*[+＋]\s*([2-9])\b/);
  if (addM) {
    const a = parseInt(addM[1], 10);
    const b = parseInt(addM[2], 10);
    if (a + b > 10 && a + b <= 18) {
      return { kind: 'make_ten', a, b, result: a + b };
    }
  }
  const subM = stem.match(/\b(1[1-8])\s*[\-－]\s*([2-9])\b/);
  if (subM) {
    const a = parseInt(subM[1], 10);
    const b = parseInt(subM[2], 10);
    if (a % 10 < b) {
      return { kind: 'break_ten', a, b, result: a - b };
    }
  }
  return null;
}

function parseClockProblem(
  stem: string,
  item?: PopbookProblemItem
): { startHour: number; startMin: number; deltaMin: number } | null {
  if (item?.clockTimeMoney) {
    const c = item.clockTimeMoney;
    const h = pickNum((c as unknown as Record<string, unknown>).startHour ?? (c as unknown as Record<string, unknown>).hour);
    const mn = pickNum((c as unknown as Record<string, unknown>).startMinute ?? (c as unknown as Record<string, unknown>).minute);
    const dm = pickNum((c as unknown as Record<string, unknown>).elapsedMinutes ?? (c as unknown as Record<string, unknown>).deltaMinutes);
    if (h !== null && mn !== null) {
      return {
        startHour: Math.max(1, Math.min(12, Math.round(h))),
        startMin: Math.max(0, Math.min(59, Math.round(mn))),
        deltaMin: dm !== null && dm > 0 ? Math.min(180, Math.round(dm)) : 30,
      };
    }
  }
  const tMatch = stem.match(/(\d{1,2})\s*(?:[:：]|时|点)\s*(\d{1,2})?\s*分?/);
  if (!tMatch) return null;
  const startHour = Math.max(1, Math.min(12, parseInt(tMatch[1], 10) || 7));
  const startMin = Math.max(0, Math.min(59, parseInt(tMatch[2] || '0', 10) || 0));
  const deltaMatch = stem.match(/(?:经过|过了|走了|再过|需要|用了)\s*(\d{1,3})\s*分/);
  const endMatch = stem.match(/(?:到|至)\s*(\d{1,2})\s*(?:[:：]|时|点)\s*(\d{1,2})?/);
  let deltaMin = 35;
  if (deltaMatch) {
    deltaMin = Math.max(5, Math.min(180, parseInt(deltaMatch[1], 10)));
  } else if (endMatch) {
    const eh = parseInt(endMatch[1], 10);
    const em = parseInt(endMatch[2] || '0', 10);
    const diff = (eh * 60 + em) - (startHour * 60 + startMin);
    if (diff > 0 && diff <= 360) deltaMin = diff;
  }
  return { startHour, startMin, deltaMin };
}

function parseRulerProblem(stem: string): { startCm: number; endCm: number; objName: string } | null {
  const rangeM = stem.match(/刻度\s*(\d+(?:\.\d+)?)\s*(?:到|至|对准).{0,6}?(\d+(?:\.\d+)?)/);
  if (rangeM) {
    const s = Number(rangeM[1]);
    const e = Number(rangeM[2]);
    if (Number.isFinite(s) && Number.isFinite(e) && e > s && e <= 20) {
      const objName = /铅笔/.test(stem) ? '铅笔' : /橡皮/.test(stem) ? '橡皮' : /蜡笔/.test(stem) ? '蜡笔' : '小木条';
      return { startCm: s, endCm: e, objName };
    }
  }
  const lenM = stem.match(/(\d{1,2})\s*厘米/);
  if (lenM && /直尺|尺子|测量|刻度/.test(stem)) {
    const len = Math.max(1, Math.min(14, parseInt(lenM[1], 10)));
    return { startCm: 0, endCm: len, objName: /铅笔/.test(stem) ? '铅笔' : '物体' };
  }
  return null;
}

function parseFractionProblem(stem: string, item?: PopbookProblemItem): { numerator: number; denominator: number } | null {
  if (item?.piePigeonhole) {
    const p = item.piePigeonhole as unknown as Record<string, unknown>;
    const num = pickNum(p.numerator ?? p.shadedParts ?? p.highlightedSlices);
    const den = pickNum(p.denominator ?? p.totalParts ?? p.totalSlices);
    if (num !== null && den !== null && den >= 2 && den <= 12) {
      return { numerator: Math.max(0, Math.min(den, Math.round(num))), denominator: Math.round(den) };
    }
  }
  const slashM = stem.match(/(\d{1,2})\s*\/\s*(\d{1,2})/);
  if (slashM) {
    const num = parseInt(slashM[1], 10);
    const den = parseInt(slashM[2], 10);
    if (den >= 2 && den <= 12 && num >= 0 && num <= den) {
      return { numerator: num, denominator: den };
    }
  }
  const cnMap: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  const cnM = stem.match(/([二三四五六七八九十])分之([一二三四五六七八九])/);
  if (cnM && cnMap[cnM[1]] && cnMap[cnM[2]]) {
    const den = cnMap[cnM[1]];
    const num = cnMap[cnM[2]];
    if (num <= den) return { numerator: num, denominator: den };
  }
  return null;
}

function parseCuboidDims(stem: string, item?: PopbookProblemItem): { L: number; W: number; H: number } | null {
  if (item?.voxelContainer) {
    const v = item.voxelContainer as unknown as Record<string, unknown>;
    const L = pickNum(v.length ?? v.cols ?? v.dimX);
    const W = pickNum(v.width ?? v.depth ?? v.dimZ);
    const H = pickNum(v.height ?? v.layers ?? v.dimY);
    if (L && W && H) return { L: Math.round(L), W: Math.round(W), H: Math.round(H) };
  }
  const lM = stem.match(/长\s*(?:是|为)?\s*(\d+(?:\.\d+)?)/);
  const wM = stem.match(/宽\s*(?:是|为)?\s*(\d+(?:\.\d+)?)/);
  const hM = stem.match(/高\s*(?:是|为)?\s*(\d+(?:\.\d+)?)/);
  if (lM && wM && hM) {
    const L = Number(lM[1]);
    const W = Number(wM[1]);
    const H = Number(hM[1]);
    if (L > 0 && W > 0 && H > 0) return { L, W, H };
  }
  const edgeM = stem.match(/棱长\s*(?:是|为)?\s*(\d+(?:\.\d+)?)/);
  if (edgeM) {
    const e = Number(edgeM[1]);
    if (e > 0) return { L: e, W: e, H: e };
  }
  return null;
}

function parseClimbProblem(stem: string): { wellHeight: number; up: number; down: number; days: number } | null {
  const hM = stem.match(/(\d+)\s*米(?:深|高)?(?:的)?(?:深井|井|竹竿|树|墙壁|旗杆)/) || stem.match(/(?:深|高)\s*(\d+)\s*米/);
  const upM = stem.match(/(?:白天|每次|向上).{0,5}?爬\s*(\d+)\s*米/);
  const downM = stem.match(/(?:晚上|夜里|下滑|滑下|掉下).{0,5}?(?:滑|掉|落)?\s*(\d+)\s*米/);
  if (!hM || !upM || !downM) return null;
  const wellHeight = parseInt(hM[1], 10);
  const up = parseInt(upM[1], 10);
  const down = parseInt(downM[1], 10);
  if (wellHeight <= 0 || up <= down || up <= 0) return null;
  const net = up - down;
  const days = wellHeight <= up ? 1 : Math.ceil((wellHeight - up) / net) + 1;
  return { wellHeight, up, down, days };
}

function parseChickenRabbitProblem(stem: string): { heads: number; legs: number; chickens: number; rabbits: number } | null {
  const headM = stem.match(/(?:有|共)\s*(\d+)\s*(?:个头|只鸡和兔|只)/);
  const legM = stem.match(/(\d+)\s*(?:只脚|条腿|只腿)/);
  if (!headM || !legM) return null;
  const heads = parseInt(headM[1], 10);
  const legs = parseInt(legM[1], 10);
  if (heads <= 0 || legs < 2 * heads || legs > 4 * heads || (legs - 2 * heads) % 2 !== 0) return null;
  const rabbits = (legs - 2 * heads) / 2;
  const chickens = heads - rabbits;
  return { heads, legs, chickens, rabbits };
}

function parseQueueBetweenProblem(stem: string): { posA: number; posB: number; between: number } | null {
  const m = stem.match(/第\s*(\d+)\s*(?:个|位|名)?.{0,12}?第\s*(\d+)\s*(?:个|位|名)?/);
  if (!m) return null;
  const a = parseInt(m[1], 10);
  const b = parseInt(m[2], 10);
  if (Math.abs(b - a) < 2) return null;
  const posA = Math.min(a, b);
  const posB = Math.max(a, b);
  return { posA, posB, between: posB - posA - 1 };
}

function buildFallbackQuiz(
  item: PopbookProblemItem | null | undefined,
  answer: string,
  breakthrough: string
): MultimodalQuizSpec {
  if (
    item?.followUpQuiz &&
    item.followUpQuiz.prompt &&
    Array.isArray(item.followUpQuiz.options) &&
    item.followUpQuiz.options.length >= 2
  ) {
    const idx = Math.max(
      0,
      Math.min(item.followUpQuiz.options.length - 1, item.followUpQuiz.correctIndex ?? 0)
    );
    return {
      prompt: item.followUpQuiz.prompt,
      options: item.followUpQuiz.options,
      correct_index: idx,
      feedback_correct: item.followUpQuiz.explanation || '✅ 太棒啦！你已经完全抓住这道题的解题思路啦！',
      feedback_retry: item.followUpQuiz.retryHint || '💡 再回看第 ② 步的破题思路，想想关键条件怎么用！',
    };
  }
  const shortAns = answer.slice(0, 28) || '按步骤算出的最终结果';
  const shortIdea = breakthrough.slice(0, 34) || '先圈出已知条件和问题，再一步步列式求解';
  return {
    prompt: '回顾一下，解这道题最关键的破题第一步是什么？',
    options: [
      shortIdea,
      '不看条件直接把题里的数字随便相加',
      '只猜一个大概数字不用验证',
    ],
    correct_index: 0,
    feedback_correct: `✅ 答对啦！记住核心思路，就能稳稳得出：${shortAns}`,
    feedback_retry: '💡 数学题不能靠蒙哦，再看看第 ② 步老师圈出的破题关键点！',
  };
}

/**
 * Pure deterministic adapter that ALWAYS returns a complete, valid, mathematically
 * consistent `MultimodalLessonSpec` for ANY Popbook problem — prioritizing backend/catalog
 * `multimodalSpec` when present, and synthesizing a full 4-step heuristic spec locally
 * whenever missing (offline mode, live parameter edit, or legacy cache).
 */
export function resolveMultimodalSpecForProblem(
  item?: PopbookProblemItem | null,
  solution?: Record<string, unknown> | null,
  solutionScript?: SolutionScript | null
): MultimodalLessonSpec {
  const stem =
    (item?.stemText || pickStr(solution?.stemText, solution?.stem_text) || item?.title || '').trim();
  const title = (item?.title || '名师四步思路精讲').trim();
  const keyClues = extractKeyCluesFromStem(stem);

  // Pull existing script steps & answer strings cleanly
  const scriptSteps = solutionScript?.steps ?? [];
  const derivationFromScript = scriptSteps
    .map((s) => {
      const f = s.formula ? `（${s.formula}）` : '';
      return `${s.text}${f}`.trim();
    })
    .filter(Boolean);

  const equationLinesFromSol = pickStrArray(
    solution?.equationLines,
    solution?.equation_lines,
    item?.universalMath && (item.universalMath as unknown as Record<string, unknown>).equationLines
  );

  const answer =
    pickStr(
      item?.fullAnswerText,
      solutionScript?.answerText,
      solution?.fullAnswerText,
      solution?.summaryText
    ) || '按步骤推理计算得出最终结果。';

  const formulaSummary =
    pickStr(
      equationLinesFromSol[equationLinesFromSol.length - 1],
      scriptSteps.map((s) => s.formula).filter(Boolean).pop(),
      solution?.summaryText,
      item?.clueText
    ) || answer;

  // Determine best render mode using router + engine hints
  const engine = item?.engineType;
  const has3DEngineHint =
    engine === 'CUBE_NET_FOLD' ||
    engine === 'SOLID_SLICE' ||
    engine === 'CUBE_ROLL_STAMP' ||
    engine === 'VOXEL_CONTAINER_3D' ||
    engine === 'BALANCE_LOGIC_3D';

  const routed = classifyProblemRenderMode(stem, has3DEngineHint);
  let renderMode: RenderModeCategory = routed.category;

  // Respect explicit domain engines when stem is terse
  if (engine === 'CLOCK_TIME_MONEY_3D' && /钟|表|时|分|经过/.test(stem)) {
    renderMode = 'planar_25d';
  } else if (engine === 'PIE_PIGEONHOLE_3D' && /几分之几|分数|\/|平均分/.test(stem)) {
    renderMode = 'planar_25d';
  } else if (engine === 'LINEAR_MOTION' || engine === 'MOTION_EXTENDED_3D') {
    renderMode = 'story_cinema';
  } else if (has3DEngineHint && renderMode === 'whiteboard_tutor') {
    renderMode = 'spatial_3d';
  }

  // Infer subtype + exact mathematical payload + pedagogical thinking_guide
  let subtype: MultimodalSubtype = 'general_whiteboard';
  let payload: Record<string, unknown> = {};
  let step1Understand =
    keyClues.length > 0
      ? `先读题抓关键信息：题目给出的核心条件有「${keyClues.slice(0, 4).join('」「')}」，要解决最后的问题。`
      : `仔细通读题目「${title}」，分清哪些是已知条件、哪个是最终要求解的问题。`;
  let step2Breakthrough =
    item?.clueText?.trim() ||
    routed.cognitiveBottleneck ||
    '先找出数量之间的核心关系，再把大问题拆成一步步好算的小步骤！';
  let step3Derivation: string[] =
    derivationFromScript.length > 0
      ? derivationFromScript.slice(0, 4)
      : equationLinesFromSol.length > 0
        ? equationLinesFromSol.slice(0, 4)
        : [`根据题意列出关键算式：${formulaSummary}`, `核对计算结果与单位：${answer}`];
  let step4Takeaway = item?.commonMisconception
    ? `${item.commonMisconception.replace(/^常见误解：\s*/, '避坑提醒：')} 规范作答：${answer}`
    : `口诀锦囊：审清条件→找准关系→分步验证。规范作答：${answer}`;
  let quiz: MultimodalQuizSpec = buildFallbackQuiz(item, answer, step2Breakthrough);

  // ---- Mode-Specific Subtype Inference & Exact Payload Generation ----
  if (renderMode === 'whiteboard_tutor') {
    const compareItems = parseCompareEquations(stem);
    const vertical = parseVerticalArith(stem);
    if (compareItems.length > 0) {
      subtype = 'compare_eq';
      payload = { items: compareItems };
      step1Understand = `题目要求在圆圈里填 “>”“<” 或 “=”，共 ${compareItems.length} 组算式需要比较两边大小。`;
      step2Breakthrough =
        '破题妙招：先别急着闷头硬算！先用荧光笔标出左右两边相同的数，观察「加数交换位置」或「同一个数加减不同数」的大小变化规律，一眼就能判断！';
      step3Derivation = compareItems.map(
        (c, i) => `(${i + 1}) ${c.left} ○ ${c.right}：${c.reason} → 填 “${c.symbol}”`
      );
      step4Takeaway = `巧比大小口诀：相同部分先圈出，加数越大和越大，减数越大差越小！`;
      const target = compareItems[compareItems.length - 1];
      quiz = {
        prompt: `考考你：${target.left} ○ ${target.right} 圆圈里应该填哪个符号？`,
        options: ['>', '<', '='],
        correct_index: target.symbol === '>' ? 0 : target.symbol === '<' ? 1 : 2,
        feedback_correct: `✅ 答对啦！${target.reason}！`,
        feedback_retry: `💡 再比一比两边算式的大小哦：${target.left} 和 ${target.right}，哪边更大呢？`,
      };
    } else if (vertical && (/竖式|进位|退位|笔算/.test(stem) || stem.length <= 42)) {
      subtype = 'vertical_arith';
      payload = vertical;
      const opWord = vertical.op === '+' ? '加法' : '减法';
      const uA = vertical.a % 10;
      const uB = vertical.b % 10;
      const tA = Math.floor(vertical.a / 10);
      const tB = Math.floor(vertical.b / 10);
      step1Understand = `已知两个数 ${vertical.a} 和 ${vertical.b}，要求用竖式精确计算 ${vertical.a} ${vertical.op} ${vertical.b} 的结果。`;
      step2Breakthrough =
        vertical.op === '+'
          ? `列${opWord}竖式核心口诀：「相同数位严格对齐，从个位加起，满十向十位进 1」！${vertical.hasCarryOrBorrow ? `这里个位 ${uA}+${uB}=${uA + uB} 满十啦，一定要标出红色进位小 1！` : ''}`
          : `列${opWord}竖式核心口诀：「相同数位对齐，从个位减起，不够减就向十位借 1 当 10」！${vertical.hasCarryOrBorrow ? `这里个位 ${uA} 不够减 ${uB}，要向十位借 1 当 10 再减！` : ''}`;
      step3Derivation =
        vertical.op === '+'
          ? [
              `① 写好方格对齐：十位 ${tA} 对 ${tB}，个位 ${uA} 对 ${uB}。`,
              `② 先算个位：${uA} + ${uB} = ${uA + uB}${uA + uB >= 10 ? `，个位写 ${(uA + uB) % 10}，向十位进 1` : `，个位写 ${uA + uB}`}。`,
              `③ 再算十位：${tA} + ${tB}${uA + uB >= 10 ? ' + 1(进位)' : ''} = ${Math.floor(vertical.result / 10)} → 最终答案 ${vertical.a} + ${vertical.b} = ${vertical.result}！`,
            ]
          : [
              `① 写好方格对齐：十位 ${tA} 对 ${tB}，个位 ${uA} 对 ${uB}。`,
              `② 先算个位：${uA < uB ? `${uA} 不够减 ${uB}，借 1 当 10，${uA + 10} - ${uB} = ${uA + 10 - uB}` : `${uA} - ${uB} = ${uA - uB}`}。`,
              `③ 再算十位：${uA < uB ? `${tA} 借走 1 剩 ${tA - 1}，${tA - 1} - ${tB} = ${Math.floor(vertical.result / 10)}` : `${tA} - ${tB} = ${Math.floor(vertical.result / 10)}`} → 最终答案 ${vertical.a} - ${vertical.b} = ${vertical.result}！`,
            ];
      step4Takeaway = `防错口诀：数位对齐从个位起，${vertical.hasCarryOrBorrow ? (vertical.op === '+' ? '千万别忘加进位小 1' : '十位借走 1 记得先减 1') : '算完再验算一遍'}！答：${vertical.result}。`;
      if (vertical.hasCarryOrBorrow) {
        const wrongVal = vertical.op === '+' ? vertical.result - 10 : vertical.result + 10;
        quiz = {
          prompt:
            vertical.op === '+'
              ? `防错考考你：计算 ${vertical.a} + ${vertical.b} 时，如果十位粗心漏加了进位小 1，会误算成几？`
              : `防错考考你：计算 ${vertical.a} - ${vertical.b} 时，如果十位忘了减去借走的 1，会误算成几？`,
          options: [String(wrongVal), String(vertical.result), String(vertical.result + 1)],
          correct_index: 0,
          feedback_correct: `✅ 火眼金睛！漏算进/退位就会误算成 ${wrongVal}，牢记正确结果是 ${vertical.result}！`,
          feedback_retry: `💡 再看看十位哦：正确结果是 ${vertical.result}，如果漏了十位上的 1，结果会差 10！`,
        };
      }
    } else {
      subtype = equationLinesFromSol.length > 0 ? 'word_equation' : 'general_whiteboard';
      payload = { equationLines: equationLinesFromSol };
    }
  } else if (renderMode === 'planar_25d') {
    const mb = parseMakeOrBreakTen(stem);
    const clk = parseClockProblem(stem, item ?? undefined);
    const ruler = parseRulerProblem(stem);
    const frac = parseFractionProblem(stem, item ?? undefined);
    if (mb && (mb.kind === 'make_ten' || /凑十|破十/.test(stem) || engine === 'COUNTERS_BLOCKS_3D')) {
      subtype = mb.kind;
      const need = mb.kind === 'make_ten' ? 10 - mb.a : mb.b;
      const rest = mb.kind === 'make_ten' ? mb.b - need : mb.a - 10;
      payload = { a: mb.a, b: mb.b, result: mb.result, need, rest };
      step1Understand = `题目要计算 ${mb.a} ${mb.kind === 'make_ten' ? '+' : '-'} ${mb.b}，我们可以借助十格阵把抽象数字变成看得见的果子数量。`;
      step2Breakthrough =
        mb.kind === 'make_ten'
          ? `凑十法核心思路：「看大数 ${mb.a}，差 ${need} 凑成整 10」，所以把小数 ${mb.b} 拆成 ${need} 和 ${rest}，先凑满 10 再加剩下的 ${rest}！`
          : `破十法核心思路：个位 ${mb.a % 10} 不够减 ${mb.b}，把 ${mb.a} 拆成 10 和 ${mb.a - 10}，先用 10 - ${mb.b} = ${10 - mb.b}，再加回 ${mb.a - 10}！`;
      step3Derivation =
        mb.kind === 'make_ten'
          ? [
              `① 拆小数：把 ${mb.b} 分成 ${need} 和 ${rest}（因为 ${mb.a} + ${need} = 10）`,
              `② 凑整十：${mb.a} + ${need} = 10（左盘十格阵正好装满！）`,
              `③ 加余数：10 + ${rest} = ${mb.result} → 所以 ${mb.a} + ${mb.b} = ${mb.result}！`,
            ]
          : [
              `① 拆被减数：把 ${mb.a} 拆成 10 和 ${mb.a - 10}`,
              `② 先用十去减：10 - ${mb.b} = ${10 - mb.b}`,
              `③ 再加剩余：${10 - mb.b} + ${mb.a - 10} = ${mb.result} → 所以 ${mb.a} - ${mb.b} = ${mb.result}！`,
            ];
      step4Takeaway = `口诀：${mb.kind === 'make_ten' ? '看大数、分小数、凑成十、加剩数' : '看大数、分出十、减小数、加剩数'}！答：${mb.result}。`;
      quiz = {
        prompt:
          mb.kind === 'make_ten'
            ? `考考你：用凑十法算 ${mb.a} + ${mb.b}，需要把 ${mb.b} 拆成哪两个数？`
            : `考考你：用破十法算 ${mb.a} - ${mb.b}，第一步先算什么？`,
        options:
          mb.kind === 'make_ten'
            ? [`${need} 和 ${rest}`, `1 和 ${mb.b - 1}`, `0 和 ${mb.b}`]
            : [`10 - ${mb.b} = ${10 - mb.b}`, `${mb.a} + ${mb.b}`, `${mb.b} - ${mb.a % 10}`],
        correct_index: 0,
        feedback_correct: `✅ 完全正确！这样一步凑成整十，口算又快又准，答案是 ${mb.result}！`,
        feedback_retry: `💡 想想 ${mb.a} 离整 10 还差几呢？`,
      };
    } else if (clk && (/钟|表|经过|分针|时针|\d{1,2}\s*[:：]\s*\d{2}/.test(stem) || engine === 'CLOCK_TIME_MONEY_3D')) {
      subtype = 'clock_elapsed';
      const totalEnd = clk.startHour * 60 + clk.startMin + clk.deltaMin;
      const endHourRaw = Math.floor(totalEnd / 60) % 12;
      const endHour = endHourRaw === 0 ? 12 : endHourRaw;
      const endMin = totalEnd % 60;
      const toWhole = clk.startMin === 0 ? 0 : Math.min(clk.deltaMin, 60 - clk.startMin);
      const afterWhole = Math.max(0, clk.deltaMin - toWhole);
      const fmtT = (h: number, mn: number) => `${h}:${String(mn).padStart(2, '0')}`;
      payload = { ...clk, endHour, endMin, toWhole, afterWhole };
      step1Understand = `已知起始时刻是 ${fmtT(clk.startHour, clk.startMin)}，经过了 ${clk.deltaMin} 分钟，要求结束时刻（或验证钟表分针走过的格数）。`;
      step2Breakthrough =
        toWhole > 0 && afterWhole > 0
          ? `跨整点不出错的黄金思路：「先凑整点，再走剩余」！先走 ${toWhole} 分钟凑到整点，再继续走剩下的 ${afterWhole} 分钟！`
          : `1 小时 = 60 分钟，表盘 1 大格 = 5 分钟；拨动分针走过 ${clk.deltaMin} 分钟即可精准读出时刻！`;
      step3Derivation =
        toWhole > 0 && afterWhole > 0
          ? [
              `① 先凑整点：${fmtT(clk.startHour, clk.startMin)} + ${toWhole} 分 = ${endHour}:00`,
              `② 再走余下：${clk.deltaMin} - ${toWhole} = ${afterWhole} 分钟`,
              `③ 到达时刻：${endHour}:00 + ${afterWhole} 分 = ${fmtT(endHour, endMin)}！`,
            ]
          : [
              `① 起始时刻：${fmtT(clk.startHour, clk.startMin)}`,
              `② 经过 ${clk.deltaMin} 分钟（相当于 ${Math.floor(clk.deltaMin / 5)} 大格${clk.deltaMin % 5 ? `零 ${clk.deltaMin % 5} 小格` : ''}）`,
              `③ 结束时刻：${fmtT(endHour, endMin)}！`,
            ];
      step4Takeaway = `时间计算口诀：满 60 分进 1 时，跨整点先凑整再加余数！答：${fmtT(endHour, endMin)}。`;
      quiz = {
        prompt: `考考你：从 ${fmtT(clk.startHour, clk.startMin)} 经过 ${clk.deltaMin} 分钟后是几点几分？`,
        options: [
          fmtT(endHour, endMin),
          fmtT(clk.startHour, (clk.startMin + 10) % 60),
          fmtT(endHour, (endMin + 10) % 60),
        ],
        correct_index: 0,
        feedback_correct: `✅ 算得真准！正确时刻就是 ${fmtT(endHour, endMin)}！`,
        feedback_retry: '💡 试着在上方表盘上动手拨一拨分针，看看跨过 12 点后停在哪里！',
      };
    } else if (ruler) {
      subtype = 'ruler_measure';
      const length = Number((ruler.endCm - ruler.startCm).toFixed(1));
      payload = { ...ruler, length };
      step1Understand = `用直尺测量${ruler.objName}：左端对准刻度 ${ruler.startCm} cm，右端对准刻度 ${ruler.endCm} cm，求它的实际长度。`;
      step2Breakthrough =
        ruler.startCm > 0
          ? `避坑破题思路：左端没有对准 0 刻度！不能直接读右端 ${ruler.endCm} cm，要用「末端刻度 − 起始刻度」算出中间隔了几厘米！`
          : `物体左端正好对准 0 刻度线，右端指向的数字 ${ruler.endCm} cm 就是它的实际长度！`;
      step3Derivation = [
        `① 读左端起点刻度：${ruler.startCm} 厘米`,
        `② 读右端终点刻度：${ruler.endCm} 厘米`,
        `③ 计算实际长度：${ruler.endCm} - ${ruler.startCm} = ${length}（厘米）`,
      ];
      step4Takeaway = `直尺测量口诀：不是从 0 起，终点减起点！答：${length} 厘米。`;
      quiz = {
        prompt: `考考你：如果起点在刻度 ${ruler.startCm}，终点在刻度 ${ruler.endCm}，实际长度是多少厘米？`,
        options: [`${length} 厘米`, `${ruler.endCm} 厘米`, `${ruler.endCm + ruler.startCm} 厘米`],
        correct_index: 0,
        feedback_correct: `✅ 答对啦！${ruler.endCm} - ${ruler.startCm} = ${length} 厘米，绝不掉进直接读终点的坑！`,
        feedback_retry: '💡 仔细看直尺上从起点到终点之间一共有多少个 1 厘米的大格！',
      };
    } else if (frac) {
      subtype = 'fraction_shade';
      payload = frac;
      step1Understand = `把一个整体平均分成 ${frac.denominator} 份，涂色/取走其中的 ${frac.numerator} 份，用分数表示为 ${frac.numerator}/${frac.denominator}。`;
      step2Breakthrough = `理解分数的核心：「平均分」是前提！分母 ${frac.denominator} 表示一共平均分了多少份，分子 ${frac.numerator} 表示取了其中的几份。`;
      step3Derivation = [
        `① 看分母：整个图形平均分成 ${frac.denominator} 份`,
        `② 看分子：高亮选中其中的 ${frac.numerator} 份`,
        `③ 写出分数：${frac.numerator}/${frac.denominator}（剩余未选部分占 ${frac.denominator - frac.numerator}/${frac.denominator}）`,
      ];
      step4Takeaway = `分数口诀：下分母看总份数，上分子看取几份，前提一定要平均分！`;
      quiz = {
        prompt: `考考你：把圆饼平均分成 ${frac.denominator} 份，涂色 ${frac.numerator} 份后，还剩几分之几没涂？`,
        options: [
          `${frac.denominator - frac.numerator}/${frac.denominator}`,
          `${frac.numerator}/${frac.denominator}`,
          `1/${frac.denominator + 1}`,
        ],
        correct_index: 0,
        feedback_correct: `✅ 太棒了！1 - ${frac.numerator}/${frac.denominator} = ${frac.denominator - frac.numerator}/${frac.denominator}！`,
        feedback_retry: `💡 总共 ${frac.denominator} 份，已经涂了 ${frac.numerator} 份，数数还有几份白色的！`,
      };
    } else if (/数轴|跳格|青蛙跳/.test(stem)) {
      subtype = 'number_line';
      const nums = (stem.match(/\d+/g) || []).map(Number);
      const start = nums[0] !== undefined && nums[0] <= 20 ? nums[0] : 3;
      const step = nums[1] !== undefined && nums[1] >= 1 && nums[1] <= 12 ? nums[1] : 5;
      const isSub = /减|向左|退/.test(stem);
      const end = isSub ? Math.max(0, start - step) : start + step;
      payload = { start, step, dir: isSub ? -1 : 1, end };
    } else {
      subtype = 'bar_compare';
      const rawBars =
        item?.barFraction && Array.isArray((item.barFraction as unknown as Record<string, unknown>).bars)
          ? ((item.barFraction as unknown as Record<string, unknown>).bars as Array<Record<string, unknown>>)
          : item?.universalMath && Array.isArray((item.universalMath as unknown as Record<string, unknown>).bars)
            ? ((item.universalMath as unknown as Record<string, unknown>).bars as Array<Record<string, unknown>>)
            : null;
      if (rawBars && rawBars.length > 0) {
        payload = {
          bars: rawBars.slice(0, 4).map((b, i) => ({
            label: pickStr(b.label, b.name) || `数量 ${i + 1}`,
            value: pickNum(b.value) ?? 10,
          })),
        };
      } else {
        const nums = (stem.match(/\d+(?:\.\d+)?/g) || []).map(Number).filter((n) => n > 0 && n <= 10000);
        payload = {
          bars:
            nums.length >= 2
              ? [
                  { label: '条件量 A', value: nums[0] },
                  { label: '条件量 B', value: nums[1] },
                ]
              : [
                  { label: '已知量', value: nums[0] ?? 12 },
                  { label: '目标量', value: Math.max(4, Math.round((nums[0] ?? 12) * 0.6)) },
                ],
        };
      }
    }
  } else if (renderMode === 'spatial_3d') {
    const dims = parseCuboidDims(stem, item ?? undefined);
    if (engine === 'CUBE_NET_FOLD' || /展开图|相对的面|对面/.test(stem)) {
      subtype = 'cube_net';
      const labels = item?.cubeNet?.faces?.map((f) => f.label) ?? ['1', '2', '3', '4', '5', '6'];
      payload = { faceLabels: labels };
      step1Understand = `已知一个正方体的平面展开图（标有 ${labels.slice(0, 6).join('、')}），要求判断折叠成立体后哪些面相对。`;
      step2Breakthrough = '空间破题口诀：「相间 Z 端是对面」！先选定一个底面不动，拖动下方滑块把周围的面依次向上折 90°，就能亲眼看到谁和谁正对！';
    } else if (engine === 'BALANCE_LOGIC_3D' || /天平|等量代换|一样重/.test(stem)) {
      subtype = 'scale_balance';
      const nums = (stem.match(/\d+/g) || []).map(Number).filter((n) => n >= 1 && n <= 12);
      const ratio = nums[1] ?? nums[0] ?? 3;
      payload = { leftLabel: '1 个西瓜', rightLabel: `${ratio} 个橙子`, ratio };
      step1Understand = `天平左右两边保持水平平衡，说明左右两边总重量完全相等（1 个大物体 = ${ratio} 个小物体）。`;
      step2Breakthrough = '等量代换破题思路：天平平衡就像等号 “=”，把相等的一边整体替换成另一边，就能把两个未知量变成同一个量来算！';
    } else if (dims || /体积|容积|长方体|正方体/.test(stem)) {
      subtype = 'cuboid_volume';
      const L = dims ? dims.L : 3;
      const W = dims ? dims.W : 2;
      const H = dims ? dims.H : 2;
      const vol = Number((L * W * H).toFixed(2));
      const baseArea = Number((L * W).toFixed(2));
      payload = {
        L,
        W,
        H,
        visualL: Math.max(1, Math.min(5, Math.round(L))),
        visualW: Math.max(1, Math.min(4, Math.round(W))),
        visualH: Math.max(1, Math.min(4, Math.round(H))),
        volume: vol,
      };
      step1Understand = `已知长方体长 ${L}、宽 ${W}、高 ${H}，要求计算它一共能摆下多少个单位小正方体（即体积）。`;
      step2Breakthrough = `空间分层破题思路：别一块一块乱数！按「一行摆 ${L} 块 → 底层铺 ${W} 行共 ${baseArea} 块 → 一共叠 ${H} 层」的三层逻辑，长 × 宽 × 高自然就懂了！`;
      step3Derivation = [
        `① 先铺一行：沿着长边摆 ${L} 块`,
        `② 铺满底面：${L} × ${W} = ${baseArea}（每层 ${baseArea} 块）`,
        `③ 叠满 ${H} 层：${baseArea} × ${H} = ${vol}（总体积 = ${L} × ${W} × ${H} = ${vol}）`,
      ];
      step4Takeaway = `长方体体积公式：V = 长 × 宽 × 高 = 底面积 × 高。本题答：${vol}。`;
      quiz = {
        prompt: `考考你：这个 ${L}×${W}×${H} 的长方体，铺满最底层需要多少单位体积？`,
        options: [`${baseArea}`, `${L + W}`, `${vol}`],
        correct_index: 0,
        feedback_correct: `✅ 空间感超棒！底层面积 = 长 ${L} × 宽 ${W} = ${baseArea}，再乘高 ${H} 就是总体积 ${vol}！`,
        feedback_retry: `💡 切到「② 铺满底面」看一看底部方格：一行 ${L} 块，有 ${W} 行，应该用乘法哦！`,
      };
    } else {
      subtype = 'voxel_3view';
      const rawVoxels =
        item?.voxelContainer && Array.isArray((item.voxelContainer as unknown as Record<string, unknown>).voxels)
          ? ((item.voxelContainer as unknown as Record<string, unknown>).voxels as Array<[number, number, number]>)
          : [
              [-1, 0, 0],
              [0, 0, 0],
              [1, 0, 0],
              [-1, 0, -1],
              [0, 0, -1],
              [-1, 1, 0],
              [0, 1, -1],
            ];
      payload = { voxels: rawVoxels, totalCount: rawVoxels.length };
      step1Understand = `由若干个相同小正方体搭成的立体图形，要求从正面、上面、右面观察形状或数出隐藏在后面的小正方体总数。`;
      step2Breakthrough = `防遮挡破题思路：从正面看容易漏掉被挡住的后排底层积木！结合「上面看确定占地底座」+「抬起上层透视」就能一块不漏地数清总共 ${rawVoxels.length} 块！`;
    }
  } else {
    // story_cinema
    const climb = parseClimbProblem(stem);
    const cr = parseChickenRabbitProblem(stem);
    const qb = parseQueueBetweenProblem(stem);
    if (climb || /蜗牛|青蛙.*井|白天.*爬.*晚上.*滑/.test(stem)) {
      subtype = 'periodic_climb';
      const p = climb ?? { wellHeight: 10, up: 3, down: 2, days: 8 };
      const net = p.up - p.down;
      const beforeLast = p.wellHeight - p.up;
      payload = { ...p, net, beforeLast };
      step1Understand = `井深 ${p.wellHeight} 米，白天向上爬 ${p.up} 米，晚上滑下 ${p.down} 米，问第几天能爬出井口。`;
      step2Breakthrough = `经典陷阱破题关键：最后一天白天一旦爬出 ${p.wellHeight} 米井口就「不会再滑下来了」！所以必须先留出最后一天白天冲刺的 ${p.up} 米，只算前面 ${beforeLast} 米每天净爬 ${net} 米需要几天！`;
      step3Derivation = [
        `① 先算前几天每天净爬：${p.up} - ${p.down} = ${net}（米/天）`,
        `② 预留最后一天白天冲刺 ${p.up} 米：前面只需爬 ${p.wellHeight} - ${p.up} = ${beforeLast}（米）`,
        `③ 前面所需天数：${beforeLast} ÷ ${net} = ${p.days - 1} 天，加上最后冲顶的 1 天 → 共 ${p.days} 天！`,
      ];
      step4Takeaway = `避坑口诀：蜗牛爬井先减最后一天爬的高度，绝不能直接 ${p.wellHeight} ÷ ${net}！答：第 ${p.days} 天。`;
      quiz = {
        prompt: `防坑考考你：为什么答案不是 ${Math.ceil(p.wellHeight / net)} 天，而是第 ${p.days} 天？`,
        options: [
          `第 ${p.days} 天白天已经爬到 ${p.wellHeight} 米出井了，晚上不再下滑`,
          '因为蜗牛最后一天走得比平时快一倍',
          '因为题目把井深算错了',
        ],
        correct_index: 0,
        feedback_correct: `✅ 彻底看穿陷阱啦！第 ${p.days} 天白天冲顶就出井了，答案是 ${p.days} 天！`,
        feedback_retry: '💡 播放微动画第 3 幕看看第 7 天晚上的高度和第 8 天白天发生了什么！',
      };
    } else if (cr || /鸡兔同笼|鸡和兔/.test(stem)) {
      subtype = 'head_legs_lift';
      const p = cr ?? { heads: 5, legs: 14, chickens: 3, rabbits: 2 };
      const lifted = p.heads * 2;
      const remainLegs = p.legs - lifted;
      payload = { ...p, lifted, remainLegs };
      step1Understand = `已知鸡和兔共 ${p.heads} 个头、${p.legs} 只脚（每只鸡 2 只脚，每只兔 4 只脚），求鸡和兔各有几只。`;
      step2Breakthrough = `「吹哨抬脚法」破题思路：吹两声哨子让所有动物都抬起 2 只脚！这时每只鸡 2 只脚全抬起噗通坐地，地上剩下的脚全都是每只兔子多余的 2 只脚！`;
      step3Derivation = [
        `① 全员抬 2 只脚，共抬起：${p.heads} × 2 = ${lifted}（只脚）`,
        `② 地上还剩的脚（全是兔子的）：${p.legs} - ${lifted} = ${remainLegs}（只脚）`,
        `③ 每只兔还站着 2 只脚 → 兔子：${remainLegs} ÷ 2 = ${p.rabbits} 只，鸡：${p.heads} - ${p.rabbits} = ${p.chickens} 只！`,
      ];
      step4Takeaway = `鸡兔同笼抬脚口诀：总脚减两倍头，再除以 2 得兔数！答：兔 ${p.rabbits} 只，鸡 ${p.chickens} 只。`;
      quiz = {
        prompt: `考考你：全员抬起 2 只脚后，地上剩下的 ${remainLegs} 只脚都是谁的？`,
        options: [
          `全是兔子的（每只兔剩 2 只脚，所以兔有 ${p.rabbits} 只）`,
          '全是小鸡的',
          '鸡和兔各占一半',
        ],
        correct_index: 0,
        feedback_correct: `✅ 秒懂假设法精髓！${remainLegs} ÷ 2 = ${p.rabbits} 只兔，${p.heads} - ${p.rabbits} = ${p.chickens} 只鸡！`,
        feedback_retry: '💡 想想小鸡总共只有 2 只脚，抬起 2 只脚之后地上还剩脚吗？',
      };
    } else if (qb && /排队|之间|第\s*\d+/.test(stem)) {
      subtype = 'queue_between';
      payload = qb;
      step1Understand = `一排队伍中，小明排第 ${qb.posA}，小红排第 ${qb.posB}，要求他们「之间」有几人（不含两端本人）。`;
      step2Breakthrough = `排队防错核心思路：「之间」不包括第 ${qb.posA} 和第 ${qb.posB} 这两个人！用 ${qb.posB} - ${qb.posA} 还会多算上第 ${qb.posB} 本人，所以必须再减 1！`;
      step3Derivation = [
        `① 先数从第 ${qb.posA + 1} 到第 ${qb.posB} 一共多出：${qb.posB} - ${qb.posA} = ${qb.posB - qb.posA} 人`,
        `② 去掉末尾第 ${qb.posB} 本人：${qb.posB - qb.posA} - 1 = ${qb.between} 人`,
        `③ 核对中间位置：共 ${qb.between} 人！`,
      ];
      step4Takeaway = `排队「之间」口诀：大数减小数，再减 1（两头都不算）！答：${qb.between} 人。`;
      quiz = {
        prompt: `防坑考考你：算第 ${qb.posA} 和第 ${qb.posB} 「之间」有几人，为什么 ${qb.posB} - ${qb.posA} 还要再减 1？`,
        options: [
          `因为 ${qb.posB} - ${qb.posA} 把第 ${qb.posB} 本人也算进去了，「之间」两头都不算`,
          '因为少算了第 1 个人',
          '只是习惯随便减 1',
        ],
        correct_index: 0,
        feedback_correct: `✅ 完全避开排队经典大坑！${qb.posB} - ${qb.posA} - 1 = ${qb.between} 人！`,
        feedback_retry: '💡 看微动画里高亮闪烁的中间小朋友，两头的两个人不能算进「之间」哦！',
      };
    } else {
      subtype = 'meet_chase';
      const lm = item?.linearMotion;
      const mode: 'meet' | 'chase' =
        lm?.mode === 'pursuit' || /追及|追上|同向/.test(stem) ? 'chase' : 'meet';
      const nums = (stem.match(/\d+(?:\.\d+)?/g) || []).map(Number);
      const distance = lm?.totalDistanceM ?? (nums[0] && nums[0] >= 20 ? nums[0] : 600);
      const speedA = lm?.speedAMPerMin ?? (nums[1] && nums[1] > 0 ? nums[1] : 70);
      const speedB = lm?.speedBMPerMin ?? (nums[2] && nums[2] > 0 ? nums[2] : 50);
      const actorA = lm?.actorAName ?? '小明';
      const actorB = lm?.actorBName ?? '小红';
      const unit = lm?.unitLabel ?? '米';
      const timeUnit = lm?.timeUnitLabel ?? '分钟';
      const relSpeed = mode === 'meet' ? speedA + speedB : Math.max(1, Math.abs(speedA - speedB));
      const eventTime = Number((distance / relSpeed).toFixed(2));
      payload = { mode, distance, speedA, speedB, actorA, actorB, unit, timeUnit, relSpeed, eventTime };
      step1Understand = `已知${actorA}（${speedA}${unit}/${timeUnit}）与${actorB}（${speedB}${unit}/${timeUnit}）初始相距 ${distance}${unit}，同时${mode === 'meet' ? '相向而行' : '同向追赶'}，求几${timeUnit}后${mode === 'meet' ? '相遇' : '追上'}。`;
      step2Breakthrough =
        mode === 'meet'
          ? `相遇问题核心思路：每过 1 ${timeUnit}，两人面对面一起缩短「速度和 = ${speedA} + ${speedB} = ${relSpeed}${unit}」，看总路程 ${distance}${unit} 里有几个 ${relSpeed}${unit}！`
          : `追及问题核心思路：每过 1 ${timeUnit}，快者能拉近「速度差 = |${speedA} - ${speedB}| = ${relSpeed}${unit}」，追完初始距离 ${distance}${unit} 需要路程差 ÷ 速度差！`;
      step3Derivation = [
        `① 求每 ${timeUnit} 缩短的距离：${mode === 'meet' ? `${speedA} + ${speedB}` : `${Math.max(speedA, speedB)} - ${Math.min(speedA, speedB)}`} = ${relSpeed}（${unit}/${timeUnit}）`,
        `② 求${mode === 'meet' ? '相遇' : '追及'}时间：${distance} ÷ ${relSpeed} = ${eventTime}（${timeUnit}）`,
        `③ 核对路程：${actorA}走 ${Number((speedA * eventTime).toFixed(1))}${unit}，${actorB}走 ${Number((speedB * eventTime).toFixed(1))}${unit}！`,
      ];
      step4Takeaway = `${mode === 'meet' ? '相遇时间 = 总路程 ÷ 速度和' : '追及时间 = 路程差 ÷ 速度差'}！答：${eventTime} ${timeUnit}。`;
    }
  }

  const synthesized: MultimodalLessonSpec = {
    render_mode: renderMode,
    subtype,
    title,
    stem: stem || title,
    answer,
    formula_summary: formulaSummary,
    thinking_guide: {
      key_clues: keyClues,
      step1_understand: step1Understand,
      step2_breakthrough: step2Breakthrough,
      step3_derivation: step3Derivation,
      step4_takeaway: step4Takeaway,
    },
    quiz,
    payload,
    source: 'synthesized',
  };

  // Prefer backend/catalog MultimodalLessonSpec when present, normalizing & backfilling any omitted field cleanly
  const rawSpec = extractRawMultimodalSpec(item, solution);
  if (rawSpec) {
    return normalizeMultimodalSpec(rawSpec, synthesized);
  }
  return synthesized;
}
