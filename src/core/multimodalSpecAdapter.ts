import { classifyProblemRenderMode, RenderModeCategory } from './renderModeRouter';
import { PopbookProblemItem, SolutionScript } from './schema';
import type { TeachingChoreography } from './teachingChoreographer';
import type { AvCompiledLessonSpec } from './avCompiler';
import type { BtpV31Bundle } from './btp/btpTypes';
import { isV31Pipeline } from '../config/featureFlags';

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

export type Planar25DSubtype =
  | 'make_ten'
  | 'break_ten'
  | 'clock_elapsed'
  | 'ruler_measure'
  | 'fraction_shade'
  | 'group_multiples'
  | 'object_action'
  | 'dynamic_scene'
  | 'interactive_sandbox'
  | 'number_line'
  | 'bar_compare';

export interface InteractiveSandboxPayload {
  widgetUrl?: string;
  htmlCode?: string;
  interactiveHint?: string;
}

export interface ZeroApiSandboxMatch {
  widgetId: 'ring_toss_52' | 'chicken_rabbit' | 'fraction_lab' | 'cube_fold_3d';
  widgetUrl: string;
  interactiveHint: string;
  title: string;
}

export type MultimodalSubtype =
  // whiteboard_tutor
  | 'vertical_arith'
  | 'compare_eq'
  | 'word_equation'
  | 'general_whiteboard'
  // planar_25d
  | Planar25DSubtype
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

export interface DynamicSceneEntity {
  id: string;
  label: string;
  value?: string;
  emoji: string;
}

export interface DynamicSceneArc {
  from: string;
  to: string;
  label: string;
  color?: string;
}

export interface DynamicSceneGroup {
  ids: string[];
  label?: string;
  color?: string;
}

export interface DynamicSceneStep {
  caption?: string;
  highlightIds?: string[];
  ringIds?: string[];
  arcs?: DynamicSceneArc[];
  groups?: DynamicSceneGroup[];
  crossIds?: string[];
}

export type DynamicSceneBackdrop = 'carnival' | 'meadow' | 'shop' | 'classroom' | 'track';

export interface DynamicScenePayload {
  backdrop: DynamicSceneBackdrop;
  banner?: string;
  entities: DynamicSceneEntity[];
  sceneSteps: DynamicSceneStep[];
}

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
  /** Optional v2.0 Segmented-Beat Real Audio Clock Teaching Choreography */
  choreography?: TeachingChoreography;
  /** Optional Bivvia Audiovisual Compiler V1 spec (real word-level timestamps + single unified audio clock) */
  avPlan?: AvCompiledLessonSpec;
  /** Optional BTP V3.1 signed lesson bundle */
  btpBundle?: BtpV31Bundle;
  btpCacheKey?: string;
  btpAudioUrl?: string;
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
  if (isV31Pipeline()) return 'multimodal';
  const rawSpec = extractRawMultimodalSpec(item);
  if (rawSpec && (rawSpec.btpBundle || rawSpec.avPlan)) return 'multimodal';
  const rawSubtype = rawSpec ? pickStr(rawSpec.subtype, rawSpec.sub_type, rawSpec.subType) : '';
  if (rawSubtype === 'interactive_sandbox') {
    return 'multimodal';
  }
  if (DEDICATED_CLASSIC_3D_ENGINES.has(item.engineType)) {
    return 'classic_3d';
  }
  const liveCode =
    item.liveGen3D?.sceneCode ||
    (item.liveGen3D as unknown as { code?: string } | undefined)?.code;
  const hasExplicitMultimodalSpec = Boolean(rawSpec);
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

export function resolveQuizCorrectIndex(
  rawQuiz: Record<string, unknown>,
  options: string[]
): number {
  if (options.length === 0) return 0;
  const idxRaw = pickNum(rawQuiz.correct_index ?? rawQuiz.correctIndex);
  if (idxRaw !== null && idxRaw >= 0 && idxRaw < options.length) {
    return Math.floor(idxRaw);
  }

  const answerText = pickStr(rawQuiz.answer, rawQuiz.correct_answer, rawQuiz.correctAnswer);
  if (answerText) {
    const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();
    const normAns = norm(answerText);

    // 1) Exact match (ignoring whitespace/case)
    const exactIdx = options.findIndex((opt) => norm(opt) === normAns);
    if (exactIdx >= 0) return exactIdx;

    // 2) Option letter match (e.g. "B" or "B." or "选C")
    const letterMatch = answerText.trim().match(/^(?:选\s*)?([A-Da-d])(?:[.、)）\s]|$)/);
    if (letterMatch) {
      const letterIdx = letterMatch[1].toUpperCase().charCodeAt(0) - 65;
      if (letterIdx >= 0 && letterIdx < options.length) {
        return letterIdx;
      }
    }

    // 3) Normalized substring containment match (strip leading "A."/"B、" labels too)
    const stripLabel = (s: string) => norm(s).replace(/^[a-d][.、)）:：]/, '');
    const cleanAns = stripLabel(answerText);
    if (cleanAns.length > 0) {
      const strippedExact = options.findIndex((opt) => stripLabel(opt) === cleanAns);
      if (strippedExact >= 0) return strippedExact;

      const containsIdx = options.findIndex((opt) => {
        const cleanOpt = stripLabel(opt);
        return cleanOpt.length > 0 && (cleanOpt.includes(cleanAns) || cleanAns.includes(cleanOpt));
      });
      if (containsIdx >= 0) return containsIdx;
    }
  }

  return 0;
}

function normalizeQuiz(
  rawQuiz: unknown,
  fallbackQuiz: MultimodalQuizSpec
): MultimodalQuizSpec {
  if (!isRecord(rawQuiz)) return fallbackQuiz;
  const prompt = pickStr(rawQuiz.prompt, rawQuiz.question);
  const options = pickStrArray(rawQuiz.options, rawQuiz.choices);
  if (!prompt || options.length < 2) return fallbackQuiz;
  const correctIndex = resolveQuizCorrectIndex(rawQuiz, options);
  return {
    prompt,
    options,
    correct_index: correctIndex,
    feedback_correct:
      pickStr(rawQuiz.feedback_correct, rawQuiz.feedbackCorrect, rawQuiz.explanation) ||
      fallbackQuiz.feedback_correct,
    feedback_retry:
      pickStr(
        rawQuiz.feedback_retry,
        rawQuiz.feedbackRetry,
        rawQuiz.retry_hint,
        rawQuiz.retryHint,
        rawQuiz.hint
      ) || fallbackQuiz.feedback_retry,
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

  const payload =
    renderMode === 'planar_25d' && subtype === 'interactive_sandbox'
      ? (() => {
          const rawP = isRecord(raw.payload) ? raw.payload : {};
          const widgetUrl = pickStr(rawP.widgetUrl, rawP.widget_url, raw.widgetUrl, raw.widget_url);
          const htmlCode = pickStr(rawP.htmlCode, rawP.html_code, raw.htmlCode, raw.html_code);
          const interactiveHint = pickStr(
            rawP.interactiveHint,
            rawP.interactive_hint,
            raw.interactiveHint,
            raw.interactive_hint
          );
          return {
            ...fallback.payload,
            ...rawP,
            ...(widgetUrl ? { widgetUrl } : {}),
            ...(htmlCode ? { htmlCode } : {}),
            ...(interactiveHint ? { interactiveHint } : {}),
          };
        })()
      : renderMode === 'planar_25d' && subtype === 'dynamic_scene'
        ? (normalizeDynamicScenePayload(
            isRecord(raw.payload) ? raw.payload : {},
            stem,
            answer,
            formulaSummary,
            thinkingGuide
          ) as unknown as Record<string, unknown>)
        : isRecord(raw.payload)
          ? { ...fallback.payload, ...raw.payload }
          : fallback.payload;

  const quiz = normalizeQuiz(raw.quiz ?? raw.socratic_quiz ?? raw.socraticQuiz, fallback.quiz);

  const rawChoreo = raw.choreography;
  const normalizedChoreography: TeachingChoreography | undefined =
    isRecord(rawChoreo) &&
    rawChoreo.version === '2.0' &&
    Array.isArray(rawChoreo.beats) &&
    rawChoreo.beats.length > 0
      ? (rawChoreo as unknown as TeachingChoreography)
      : fallback.choreography;

  const hydrated: MultimodalLessonSpec = {
    render_mode: renderMode,
    subtype,
    title,
    stem,
    answer,
    formula_summary: formulaSummary,
    thinking_guide: thinkingGuide,
    quiz,
    payload,
    ...(normalizedChoreography ? { choreography: normalizedChoreography } : {}),
    ...(isRecord(raw.avPlan) && raw.avPlan.version === 'av_v1'
      ? { avPlan: raw.avPlan as unknown as AvCompiledLessonSpec } : {}),
    ...(isRecord(raw.btpBundle) && raw.btpBundle.schemaVersion === 'btp.v3.1'
      ? {
          btpBundle: raw.btpBundle as unknown as BtpV31Bundle,
          ...(typeof raw.btpCacheKey === 'string' ? { btpCacheKey: raw.btpCacheKey } : {}),
          ...(typeof raw.btpAudioUrl === 'string' ? { btpAudioUrl: raw.btpAudioUrl } : {}),
        } : {}),
    source: 'backend',
  };

  return upgradeWhiteboardSpecToAnimation(hydrated);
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

/* ============================================================================
 * 4b. Structured Visual Parsers: Group Multiples & Concrete Object Actions
 * ============================================================================ */

export interface GroupMultiplePair {
  baseLabel: string;
  baseCount: number;
  targetLabel: string;
  targetCount: number;
  groupSize: number;
  groups: number;
  unit: string;
}

export type GroupMultiplesPayload =
  | {
      mode: 'multiples_pairs';
      pairs: GroupMultiplePair[];
    }
  | {
      mode: 'equal_groups';
      groupCount: number;
      groupSize: number;
      itemLabel: string;
      containerLabel?: string;
      unit: string;
      total: number;
      isDivision?: boolean;
      formula?: string;
    };

export interface ObjectActionPayload {
  actionKind: 'count' | 'add' | 'sub' | 'compare';
  itemLabel: string;
  itemLabelB?: string;
  countA: number;
  countB: number;
  unit: string;
  result: number;
  formula?: string;
  /** True for "原有 a，拿走一些后还剩 b，拿走几个" so canvas highlights taken items as the asked result */
  askTaken?: boolean;
}

const KNOWN_OBJECT_NOUNS: readonly string[] = [
  '松鼠', '小鹿', '小鸡', '小鸭', '白鹅', '大鹅', '孔雀', '猴子', '小猴',
  '小兔', '兔子', '白兔', '灰兔', '小羊', '绵羊', '山羊',
  '小猫', '小狗', '小鸟', '小熊', '小鱼', '青蛙', '蝴蝶', '蜜蜂',
  '苹果', '桃子', '草莓', '橘子', '橙子', '香蕉', '西瓜',
  '钢笔', '铅笔', '彩笔', '尺子', '书包', '橡皮', '笔记本', '本子',
  '书本', '故事书', '卡片', '硬币', '握手', '套圈',
  '红花', '黄花', '蓝花', '小花', '花朵',
  '小树', '星星', '气球', '小汽车', '汽车', '飞机', '足球', '篮球', '皮球',
  '糖果', '蛋糕', '杯子', '盒子', '小棒', '小朋友', '同学', '萝卜', '松果', '铅笔盒',
  '鹿', '鹅', '鸭', '鸡', '猴', '兔', '羊', '猫', '狗', '鸟', '熊', '鱼',
  '桃', '梨', '花', '树', '星', '车', '球', '糖', '笔', '书',
];

const SHARED_VISUAL_EMOJI_MAP: ReadonlyArray<[RegExp, string]> = [
  [/小鹿|鹿/, '🦌'],
  [/白鹅|大鹅|鹅/, '🦢'],
  [/小羊|绵羊|山羊|羊/, '🐑'],
  [/松鼠/, '🐿️'],
  [/小鸡|公鸡|母鸡|鸡/, '🐥'],
  [/小鸭|鸭/, '🦆'],
  [/孔雀/, '🦚'],
  [/猴子|小猴|猴/, '🐒'],
  [/小兔|白兔|灰兔|兔子|兔/, '🐰'],
  [/小猫|猫咪|猫/, '🐱'],
  [/小狗|狗狗|狗/, '🐶'],
  [/小鸟|鸟/, '🐦'],
  [/小熊|熊/, '🐻'],
  [/小鱼|金鱼|鱼/, '🐟'],
  [/青蛙|蛙/, '🐸'],
  [/蝴蝶/, '🦋'],
  [/蜜蜂/, '🐝'],
  [/苹果/, '🍎'],
  [/桃/, '🍑'],
  [/梨/, '🍐'],
  [/草莓/, '🍓'],
  [/橘|橙/, '🍊'],
  [/香蕉/, '🍌'],
  [/西瓜/, '🍉'],
  [/尺子|直尺/, '📏'],
  [/书包/, '🎒'],
  [/橡皮/, '🧼'],
  [/笔记本|本子/, '📓'],
  [/卡片/, '🃏'],
  [/硬币|元/, '🪙'],
  [/握手/, '🤝'],
  [/套圈/, '⭕'],
  [/钢笔|铅笔|彩笔|画笔|笔/, '✏️'],
  [/书|本/, '📘'],
  [/花/, '🌸'],
  [/树/, '🌳'],
  [/星星|星/, '⭐'],
  [/气球/, '🎈'],
  [/汽车|小汽车|货车|公交车|车/, '🚗'],
  [/飞机/, '✈️'],
  [/足球|篮球|皮球|球/, '⚽'],
  [/糖/, '🍬'],
  [/蛋糕/, '🧁'],
  [/杯子|水杯|杯/, '🥤'],
  [/盒子|盒/, '📦'],
  [/小棒|木棒|棒/, '🪵'],
  [/小朋友|同学|学生|人/, '🧒'],
];

export function pickVisualEmoji(label: string): string {
  const s = (label || '').trim();
  if (!s) return '🔵';
  for (let i = 0; i < SHARED_VISUAL_EMOJI_MAP.length; i += 1) {
    if (SHARED_VISUAL_EMOJI_MAP[i][0].test(s)) {
      return SHARED_VISUAL_EMOJI_MAP[i][1];
    }
  }
  return '🔵';
}

const ENTITY_STOPWORDS = new Set([
  '一共', '共有', '还剩', '剩下', '原来', '现在', '答案', '题目', '问题',
  '它们', '其中', '如果', '已经', '左边', '右边', '上面', '下面', '这里',
  '小计', '合计', '总共', '求', '问', '几', '多少', '全部', '所有',
]);

const MEASURE_UNITS = '只个根支条朵棵把盆排块辆颗本张枚架头匹串束包粒';

function cleanEntityLabel(raw: string): string {
  let s = (raw || '')
    .trim()
    .replace(/^[，,。.;；:：!！?？\s]+|[，,。.;；:：!！?？\s]+$/g, '')
    .replace(/^(?:图中有|草地上有|池塘里有|树上有|原来有|一共有|桌上有|篮子里有|盘子里有|教室里有|动物园里有|公园里有|商店里有|手里有|左边有|右边有|现在有|还有|已知|其中|并且|而且|如果|那么|但是|可是|接着|然后|又|共|和|与|有|是|把|给|买|画|数|的)/, '')
    .replace(/(?:的只数|的个数|的数量|的朵数|的支数|的棵数|的条数|的颗数|有|是)$/, '')
    .trim();

  // Prefer the rightmost-ending, longest concrete noun if embedded inside a longer phrase
  let bestNoun = '';
  let bestEnd = -1;
  for (const noun of KNOWN_OBJECT_NOUNS) {
    const idx = s.lastIndexOf(noun);
    if (idx >= 0) {
      const end = idx + noun.length;
      if (end > bestEnd || (end === bestEnd && noun.length > bestNoun.length)) {
        bestEnd = end;
        bestNoun = noun;
      }
    }
  }
  if (bestNoun) return bestNoun;
  if (!s || ENTITY_STOPWORDS.has(s)) return '';
  return s.slice(0, 4);
}

const PERSON_OWNER_RE = /^(?:小[明红华刚丽芳军强兰芳芳亮芳芳宇]|爸爸|妈妈|爷爷|奶奶|哥哥|弟弟|姐姐|妹妹|老师|阿姨|叔叔|同学|小红|小明)$/;

function isKnownConcreteNoun(label: string): boolean {
  return KNOWN_OBJECT_NOUNS.includes(label);
}

function findConcreteNounInText(text: string, fallback = '物体'): string {
  for (const noun of KNOWN_OBJECT_NOUNS) {
    if (text.includes(noun)) return noun;
  }
  const m = text.match(new RegExp(`\\d+\\s*[${MEASURE_UNITS}]([\\u4e00-\\u9fa5]{1,3})`));
  if (m && m[1]) {
    const cleaned = cleanEntityLabel(m[1]);
    if (cleaned) return cleaned;
  }
  return fallback;
}

interface EntityCountHit {
  label: string;
  count: number;
  unit: string;
  index: number;
}

function extractEntityCounts(stem: string): EntityCountHit[] {
  const hits: EntityCountHit[] = [];
  const usedIndices = new Set<number>();

  // Pattern A: "松鼠有 2 只" / "红花 9 朵" / "孔雀1只" / "小红有 12 颗糖"
  const reBefore = new RegExp(
    `([\\u4e00-\\u9fa5]{1,5}?)(?:有|共有|买了|摘了|画了|养了|种了|是)?\\s*[（(]?(\\d+)[)）]?\\s*([${MEASURE_UNITS}])([\\u4e00-\\u9fa5]{0,4})`,
    'g'
  );
  let m: RegExpExecArray | null;
  while ((m = reBefore.exec(stem)) !== null) {
    const beforeLabel = cleanEntityLabel(m[1]);
    const afterLabel = m[4] ? cleanEntityLabel(m[4]) : '';
    const count = parseInt(m[2], 10);
    const unit = m[3];
    // Prefer concrete object noun right after measure word (e.g. "小红有 12 颗糖" -> "糖")
    const label =
      afterLabel && isKnownConcreteNoun(afterLabel) && (!beforeLabel || !isKnownConcreteNoun(beforeLabel) || PERSON_OWNER_RE.test(beforeLabel))
        ? afterLabel
        : beforeLabel || afterLabel;
    if (!label || !Number.isFinite(count) || count <= 0 || count > 200) continue;
    // Skip "(4)个2只" middle fragment where m[1] is empty or "个"
    if (m[1].endsWith('个') && /^\d/.test(stem.slice(m.index + m[0].length))) continue;
    hits.push({ label, count, unit, index: m.index });
    usedIndices.add(m.index);
  }

  // Pattern B: "5 个苹果" / "2 只小兔"
  const reAfter = new RegExp(
    `(\\d+)\\s*([${MEASURE_UNITS}])([\\u4e00-\\u9fa5]{1,4})`,
    'g'
  );
  while ((m = reAfter.exec(stem)) !== null) {
    const count = parseInt(m[1], 10);
    const unit = m[2];
    const label = cleanEntityLabel(m[3]);
    if (!label || !Number.isFinite(count) || count <= 0 || count > 200) continue;
    // Avoid duplicating an overlapping Pattern A hit
    const overlaps = Array.from(usedIndices).some((idx) => Math.abs(idx - m!.index) <= 4);
    if (overlaps) continue;
    hits.push({ label, count, unit, index: m.index });
  }

  hits.sort((a, b) => a.index - b.index);
  return hits;
}

/**
 * Parses multiples pairs (including multi-pair problems like
 * "松鼠有2只，小鸡有(4)个2只... 松鼠有(2)只，鹅有(3)个(2)只，孔雀1只，猴子3个1只")
 * and equal-groups multiplication / division problems into `GroupMultiplesPayload`.
 */
export function parseGroupMultiplesFromStem(stem: string): GroupMultiplesPayload | null {
  const s = (stem || '').trim();
  if (!s) return null;

  // Never hijack explicit fraction shading problems ("平均分成 4 份，涂色部分占 3/4")
  if (/分数|几分之几|涂色|\d+\s*\/\s*\d+/.test(s) && !/倍|\d+\s*个\s*\d+/.test(s)) {
    return null;
  }

  // 1) Multi-pair or single-pair "A有m只，B有(n)个m只" structure
  const multiPairRe = new RegExp(
    `([\\u4e00-\\u9fa5]{1,5}?)(?:有|是)?\\s*[（(]?(\\d+)[)）]?\\s*([${MEASURE_UNITS}])[，,、；;：:\\s]+([\\u4e00-\\u9fa5]{1,5}?)(?:有|是)?\\s*[（(]?(\\d+)[)）]?\\s*个\\s*[（(]?(\\d+)[)）]?\\s*([${MEASURE_UNITS}])?`,
    'g'
  );
  const pairs: GroupMultiplePair[] = [];
  const seenKeys = new Set<string>();
  let pm: RegExpExecArray | null;
  while ((pm = multiPairRe.exec(s)) !== null) {
    const baseLabel = cleanEntityLabel(pm[1]) || '标准量';
    const baseCount = parseInt(pm[2], 10);
    const unit = pm[7] || pm[3] || '个';
    const targetLabel = cleanEntityLabel(pm[4]) || '比较量';
    const groups = parseInt(pm[5], 10);
    const groupSize = parseInt(pm[6], 10);
    if (
      baseCount >= 1 &&
      baseCount <= 20 &&
      groups >= 1 &&
      groups <= 15 &&
      groupSize >= 1 &&
      groupSize <= 20
    ) {
      const targetCount = groups * groupSize;
      const key = `${baseLabel}|${targetLabel}|${baseCount}|${groups}|${groupSize}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        pairs.push({
          baseLabel,
          baseCount,
          targetLabel,
          targetCount,
          groupSize,
          groups,
          unit,
        });
      }
    }
  }
  if (pairs.length > 0) {
    return { mode: 'multiples_pairs', pairs: pairs.slice(0, 3) };
  }

  // 2) Direct multiples comparison: "松鼠有 2 只，小鸡有 8 只，小鸡是松鼠的几倍？"
  if (/几倍|倍数|的\s*[（(]?\d*[)）]?\s*倍/.test(s)) {
    const entities = extractEntityCounts(s);
    if (entities.length >= 2) {
      const a = entities[0];
      const b = entities[1];
      const base = a.count <= b.count ? a : b;
      const target = a.count <= b.count ? b : a;
      if (
        base.count >= 1 &&
        target.count >= base.count &&
        target.count % base.count === 0 &&
        target.count / base.count <= 12
      ) {
        const groups = target.count / base.count;
        return {
          mode: 'multiples_pairs',
          pairs: [
            {
              baseLabel: base.label,
              baseCount: base.count,
              targetLabel: target.label,
              targetCount: target.count,
              groupSize: base.count,
              groups,
              unit: target.unit || base.unit || '个',
            },
          ],
        };
      }
    }

    // 2b) Base count + "是它的 N 倍": "苹果有 3 个，梨的个数是苹果的 4 倍"
    const multM = s.match(/([一-龥]{1,5}?)(?:的[\u4e00-\u9fa5]{1,3})?是.{1,8}?的\s*[（(]?(\d+)[)）]?\s*倍/);
    if (entities.length >= 1 && multM) {
      const base = entities[0];
      const groups = parseInt(multM[2], 10);
      const targetLabel = cleanEntityLabel(multM[1]) || '另一组';
      if (base.count >= 1 && base.count <= 20 && groups >= 2 && groups <= 12) {
        return {
          mode: 'multiples_pairs',
          pairs: [
            {
              baseLabel: base.label,
              baseCount: base.count,
              targetLabel: targetLabel !== base.label ? targetLabel : '目标量',
              targetCount: base.count * groups,
              groupSize: base.count,
              groups,
              unit: base.unit || '个',
            },
          ],
        };
      }
    }
  }

  // 3) Equal-groups Division ("12 个苹果平均分给 3 个盘子" / "15 颗糖平均分成 3 份")
  const divByGroupsRe = new RegExp(
    `(\\d+)\\s*([${MEASURE_UNITS}])([\\u4e00-\\u9fa5]{0,4}).{0,10}?平均分(?:给|成|到|在)?\\s*(\\d+)\\s*(?:个)?(盘子|盒子|小组|袋子|小朋友|同学|盘|组|份|盒|袋|箱|排|行|人)`
  );
  const divM = s.match(divByGroupsRe);
  if (divM) {
    const total = parseInt(divM[1], 10);
    const unit = divM[2] || '个';
    const itemLabel = cleanEntityLabel(divM[3]) || findConcreteNounInText(s, '物品');
    const groupCount = parseInt(divM[4], 10);
    const containerLabel = divM[5].replace(/子$/, '') || '份';
    if (
      total >= 2 &&
      total <= 96 &&
      groupCount >= 2 &&
      groupCount <= 9 &&
      total % groupCount === 0
    ) {
      const groupSize = total / groupCount;
      return {
        mode: 'equal_groups',
        groupCount,
        groupSize,
        itemLabel,
        containerLabel,
        unit,
        total,
        isDivision: true,
        formula: `${total} ÷ ${groupCount} = ${groupSize}`,
      };
    }
  }

  // 3b) Division by group size ("12 个苹果，每 3 个放一盘")
  const divBySizeRe = new RegExp(
    `(\\d+)\\s*([${MEASURE_UNITS}])([\\u4e00-\\u9fa5]{0,4}).{0,10}?每\\s*(\\d+)\\s*[${MEASURE_UNITS}].{0,6}?(?:放|装|分|摆|扎)一(盘|盒|袋|组|捆|份|箱)`
  );
  const divSizeM = s.match(divBySizeRe);
  if (divSizeM) {
    const total = parseInt(divSizeM[1], 10);
    const unit = divSizeM[2] || '个';
    const itemLabel = cleanEntityLabel(divSizeM[3]) || findConcreteNounInText(s, '物品');
    const groupSize = parseInt(divSizeM[4], 10);
    const containerLabel = divSizeM[5] || '份';
    if (
      total >= 2 &&
      total <= 96 &&
      groupSize >= 1 &&
      groupSize <= 16 &&
      total % groupSize === 0 &&
      total / groupSize <= 9
    ) {
      const groupCount = total / groupSize;
      return {
        mode: 'equal_groups',
        groupCount,
        groupSize,
        itemLabel,
        containerLabel,
        unit,
        total,
        isDivision: true,
        formula: `${total} ÷ ${groupSize} = ${groupCount}`,
      };
    }
  }

  // 4) Equal-groups Multiplication ("4 盒钢笔，每盒 6 支" / "每盘 4 个苹果，3 盘一共几个")
  const mulForwardRe = new RegExp(
    `(\\d+)\\s*(?:个)?(盒|盘|组|排|行|袋|箱|篮|筐|串|束|包|桌|队)([\\u4e00-\\u9fa5]{0,4}).{0,10}?每(?:盒|盘|组|排|行|袋|箱|篮|筐|串|束|包|桌|队|份|个)[^\\d]{0,5}?(\\d+)\\s*([${MEASURE_UNITS}])?`
  );
  const mulFM = s.match(mulForwardRe);
  if (mulFM) {
    const groupCount = parseInt(mulFM[1], 10);
    const containerLabel = mulFM[2];
    const itemLabel = cleanEntityLabel(mulFM[3]) || findConcreteNounInText(s, '物品');
    const groupSize = parseInt(mulFM[4], 10);
    const unit = mulFM[5] || '个';
    if (groupCount >= 1 && groupCount <= 9 && groupSize >= 1 && groupSize <= 16) {
      const total = groupCount * groupSize;
      return {
        mode: 'equal_groups',
        groupCount,
        groupSize,
        itemLabel,
        containerLabel,
        unit,
        total,
        isDivision: false,
        formula: `${groupCount} × ${groupSize} = ${total}`,
      };
    }
  }

  const mulReverseRe = new RegExp(
    `每(盒|盘|组|排|行|袋|箱|篮|筐|份)[^\\d]{0,5}?(\\d+)\\s*([${MEASURE_UNITS}])([\\u4e00-\\u9fa5]{0,4}).{0,12}?(\\d+)\\s*(?:个)?(?:盒|盘|组|排|行|袋|箱|篮|筐|份)`
  );
  const mulRM = s.match(mulReverseRe);
  if (mulRM) {
    const containerLabel = mulRM[1];
    const groupSize = parseInt(mulRM[2], 10);
    const unit = mulRM[3] || '个';
    const itemLabel = cleanEntityLabel(mulRM[4]) || findConcreteNounInText(s, '物品');
    const groupCount = parseInt(mulRM[5], 10);
    if (groupCount >= 1 && groupCount <= 9 && groupSize >= 1 && groupSize <= 16) {
      const total = groupCount * groupSize;
      return {
        mode: 'equal_groups',
        groupCount,
        groupSize,
        itemLabel,
        containerLabel,
        unit,
        total,
        isDivision: false,
        formula: `${groupCount} × ${groupSize} = ${total}`,
      };
    }
  }

  return null;
}

/**
 * Parses concrete object counting, addition (combining), subtraction (take-away/fly-away),
 * and one-to-one comparison problems into `ObjectActionPayload`.
 */
export function parseObjectActionFromStem(
  stem: string,
  title = '',
  answer = ''
): ObjectActionPayload | null {
  const s = (stem || '').trim();
  const combined = `${title} ${s}`.trim();
  if (!combined) return null;

  // Guard out dedicated precision manipulatives / pure symbol tasks
  if (/钟面|几时几分|直尺|刻度|几分之几|分数|\d+\s*\/\s*\d+|正方体|长方体|圆柱|展开图|天平|蜗牛|鸡兔同笼|竖式|在\s*[○〇]\s*里填/.test(s)) {
    return null;
  }

  const entities = extractEntityCounts(s);
  const rawNums = (s.match(/\d+/g) || []).map((n) => parseInt(n, 10)).filter((n) => n > 0 && n <= 90);
  const defaultNoun = findConcreteNounInText(combined, '物体');
  const defaultUnit =
    entities[0]?.unit ||
    (s.match(new RegExp(`\\d+\\s*([${MEASURE_UNITS}])`))?.[1] ?? '个');

  // 1) One-to-one comparison ("红花有9朵，黄花有5朵，红花比黄花多几朵")
  if (/比.{1,10}(?:多|少)/.test(s) && !/几倍|倍数|条形图|统计图/.test(s)) {
    // Case 1a: Two explicit counts compared ("红花 9 朵，黄花 5 朵，多几朵")
    if (entities.length >= 2 && /多几|少几|多多少|少多少|相差/.test(s)) {
      const a = entities[0];
      const b = entities[1];
      if (a.count !== b.count && a.count <= 60 && b.count <= 60) {
        const hi = a.count >= b.count ? a : b;
        const lo = a.count >= b.count ? b : a;
        const diff = hi.count - lo.count;
        return {
          actionKind: 'compare',
          itemLabel: hi.label,
          itemLabelB: lo.label !== hi.label ? lo.label : '另一组',
          countA: hi.count,
          countB: lo.count,
          unit: hi.unit || defaultUnit,
          result: diff,
          formula: `${hi.count} - ${lo.count} = ${diff}`,
        };
      }
    }
    // Case 1b: Two numbers without full entity tags + "多几/少几"
    if (rawNums.length >= 2 && /多几|少几|多多少|少多少|相差/.test(s)) {
      const a = rawNums[0];
      const b = rawNums[1];
      if (a !== b && a <= 60 && b <= 60) {
        const hi = Math.max(a, b);
        const lo = Math.min(a, b);
        return {
          actionKind: 'compare',
          itemLabel: entities[0]?.label || defaultNoun,
          itemLabelB: entities[1]?.label || '另一组',
          countA: hi,
          countB: lo,
          unit: defaultUnit,
          result: hi - lo,
          formula: `${hi} - ${lo} = ${hi - lo}`,
        };
      }
    }
    // Case 1c: "A 有 X，B 比 A 多/少 Y，求 B"
    const deltaM = s.match(/比.{1,8}?(多|少)\s*(\d+)/);
    if (deltaM && rawNums.length >= 2) {
      const baseVal = rawNums[0];
      const delta = parseInt(deltaM[2], 10);
      const isMore = deltaM[1] === '多';
      const targetVal = isMore ? baseVal + delta : baseVal - delta;
      if (targetVal > 0 && targetVal <= 60 && baseVal <= 60 && delta > 0) {
        return {
          actionKind: 'compare',
          itemLabel: isMore ? '较多的一组' : entities[0]?.label || defaultNoun,
          itemLabelB: isMore ? entities[0]?.label || defaultNoun : '较少的一组',
          countA: Math.max(baseVal, targetVal),
          countB: Math.min(baseVal, targetVal),
          unit: defaultUnit,
          result: targetVal,
          formula: isMore
            ? `${baseVal} + ${delta} = ${targetVal}`
            : `${baseVal} - ${delta} = ${targetVal}`,
        };
      }
    }
  }

  // 2) Subtraction / take-away / fly-away ("5个苹果吃掉2个还剩几个" / "12颗糖给弟弟一些还剩7颗")
  if (/飞走|吃掉|吃了|拿走|送给|给了|划掉|卖掉|卖出|剪掉|用去|用了|游走|跑走|摘走|借走|还剩|剩下/.test(s)) {
    // Case 2a: "原有 a，给/拿走一些后还剩 rem，问给了多少"
    const remM = s.match(/(?:还剩|剩下)\s*(\d+)/);
    if (remM && /一些|若干|几个|几颗|几只|几朵|几支|几本/.test(s) && rawNums.length >= 2) {
      const total = rawNums[0];
      const rem = parseInt(remM[1], 10);
      if (total > rem && rem > 0 && total <= 80) {
        const taken = total - rem;
        return {
          actionKind: 'sub',
          itemLabel: entities[0]?.label || defaultNoun,
          countA: total,
          countB: taken,
          unit: defaultUnit,
          result: taken,
          formula: `${total} - ${rem} = ${taken}`,
          askTaken: true,
        };
      }
    }
    // Case 2b: "原有 a，吃掉/飞走/拿走 b，还剩多少"
    if (rawNums.length >= 2) {
      const a = rawNums[0];
      const b = rawNums[1];
      if (a > b && b > 0 && a <= 80) {
        const res = a - b;
        return {
          actionKind: 'sub',
          itemLabel: entities[0]?.label || defaultNoun,
          countA: a,
          countB: b,
          unit: defaultUnit,
          result: res,
          formula: `${a} - ${b} = ${res}`,
        };
      }
    }
  }

  // 3) Addition / combining ("左边3朵右边4朵一共" / "原来6只又跑来3只")
  if (/一共有|一共|合起来|又来|又跑来|又飞来|又买|又摘|又画|又游来|左边.{1,10}右边/.test(s)) {
    if (rawNums.length >= 2) {
      const a = rawNums[0];
      const b = rawNums[1];
      if (a > 0 && b > 0 && a + b <= 80) {
        return {
          actionKind: 'add',
          itemLabel: entities[0]?.label || defaultNoun,
          itemLabelB:
            entities[1]?.label && entities[1].label !== entities[0]?.label
              ? entities[1].label
              : undefined,
          countA: a,
          countB: b,
          unit: defaultUnit,
          result: a + b,
          formula: `${a} + ${b} = ${a + b}`,
        };
      }
    }
  }

  // 4) Counting ("数小兔 2 只" / "数一数图中有几只小兔" with answer "2只")
  const isCountingIntent =
    /数一数|点数|图中有几|草地上有几|共有几[只个根支条朵棵把块辆颗本]/.test(s) ||
    /^数[\u4e00-\u9fa5]{1,4}/.test(title.trim());

  if (isCountingIntent) {
    let countVal: number | null = rawNums.length === 1 ? rawNums[0] : null;
    if (countVal === null && answer) {
      const ansM = answer.match(/(\d+)/);
      if (ansM) countVal = parseInt(ansM[1], 10);
    }
    if (countVal !== null && countVal >= 1 && countVal <= 30) {
      const noun =
        entities[0]?.label ||
        findConcreteNounInText(combined, title.replace(/^数/, '').trim() || '小动物');
      const unitFromAns = answer.match(new RegExp(`\\d+\\s*([${MEASURE_UNITS}])`))?.[1];
      const unit = entities[0]?.unit || unitFromAns || defaultUnit;
      return {
        actionKind: 'count',
        itemLabel: noun,
        countA: countVal,
        countB: 0,
        unit,
        result: countVal,
        formula: `一共有 ${countVal} ${unit}${noun}`,
      };
    }
  }

  return null;
}

const DYNAMIC_SCENE_ARC_COLORS = ['#2563eb', '#059669', '#d97706', '#db2777', '#7c3aed'] as const;

const DYNAMIC_SCENE_SKIP_LABEL_RE =
  /^(?:总得分|总分|得分|总价|总计|合计|一共|总共|共有|套中|套中了|选了|选两样|买了|花了|共花|刚好花|正好花|相加|和为|和是|等于|差是|相差|还剩|剩下|多出|少了|第|需要|最多|最少|奇思|妙想|淘气|笑笑|小明|小红|小华)$/;

function detectDynamicBackdrop(stem: string): DynamicSceneBackdrop {
  if (/套圈|游乐场|摩天轮|嘉年华|得分|游戏|抽奖/.test(stem)) return 'carnival';
  if (/商店|超市|价钱|价格|书包|文具|购物|付了|元|角|尺子|橡皮|笔记本/.test(stem)) return 'shop';
  if (/跑道|赛跑|运动会|跳远|跑步|游泳|比赛/.test(stem)) return 'track';
  if (/草地|动物|森林|农场|池塘|果园|小鹿|小兔|松鼠|白鹅|小羊/.test(stem)) return 'meadow';
  return 'classroom';
}

interface ParsedSceneEntityItem extends DynamicSceneEntity {
  num: number;
  unit: string;
}

function extractDynamicSceneEntities(stem: string): ParsedSceneEntityItem[] {
  const results: ParsedSceneEntityItem[] = [];
  const seenLabels = new Set<string>();

  // Match "小鹿11分", "白鹅 29 分", "笔记本 8 元", "铅笔：3元"
  const pairRe =
    /([\u4e00-\u9fa5]{1,6}?)(?:得分|标价|价格|价钱|是|为|有|得|卖)?\s*[：:（(]?\s*(\d+(?:\.\d+)?)\s*(分|元|角|块|颗|个|只|本|支|米|厘米|克|千克|岁|号|张|朵|辆|把|盒)\s*[)）]?/g;

  let m: RegExpExecArray | null;
  while ((m = pairRe.exec(stem)) !== null) {
    const rawPrefix = m[1].trim();
    const num = Number(m[2]);
    const unit = m[3];
    if (!Number.isFinite(num) || num <= 0 || num > 10000) continue;

    // Skip target / summary clauses like "总得分是52分", "套中了2只", "一共花10元"
    const clauseBefore = stem.slice(Math.max(0, m.index - 4), m.index + rawPrefix.length);
    if (/(?:总得分|总分|总价|一共|共花|刚好花|正好花|花了|套中|套了|选了|选两|相加|和为|和是|等于|需要|至少|最多)/.test(clauseBefore)) {
      continue;
    }

    const cleaned = cleanEntityLabel(rawPrefix);
    if (!cleaned || DYNAMIC_SCENE_SKIP_LABEL_RE.test(cleaned)) continue;
    // Skip pure question fragments like "哪两只" / "两种"
    if (/^(?:哪|几|两|每|不同)/.test(cleaned)) continue;

    const dedupeKey = `${cleaned}|${num}|${unit}`;
    if (seenLabels.has(dedupeKey)) continue;
    seenLabels.add(dedupeKey);

    results.push({
      id: `e${results.length + 1}`,
      label: cleaned,
      value: `${num}${unit}`,
      emoji: pickVisualEmoji(cleaned),
      num,
      unit,
    });
    if (results.length >= 10) break;
  }

  return results;
}

/**
 * Offline / deterministic 2.5D director parser for open-ended interactive scenes:
 * - Carnival ring-toss / two-sum pairing (e.g. 8 animals summing to 52 points -> exact 3 arcs!)
 * - Shopping budget / combinations / handshakes / card pairings
 * - General story/application problem fallback (2~4 visual clue cards so stage is NEVER empty!)
 */
export function parseDynamicSceneFromStem(
  stem: string,
  answer = '',
  formulaSummary = '',
  thinkingGuide?: Partial<ThinkingGuideSpec>
): DynamicScenePayload {
  const s = (stem || '').trim();
  const backdrop = detectDynamicBackdrop(s);
  const parsedEntities = extractDynamicSceneEntities(s);

  // Detect target sum (e.g. "总得分是52分" / "相加等于52" / "和为52" / "刚好花10元")
  const targetM = s.match(
    /(?:总得分|总分|总价|一共|共花|刚好花|正好花|花了|相加等于|和为|和是|合起来(?:是|为)|凑成|凑足)\s*(?:是|为)?\s*(\d+(?:\.\d+)?)\s*(分|元|角|块|个|只|本|颗)?/
  );
  const targetSum = targetM ? Number(targetM[1]) : null;
  const targetUnit = targetM?.[2] || parsedEntities[0]?.unit || '';

  // Case 1: Rich multi-entity pairing with target sum (e.g., 8 animals targeting 52 points!)
  if (parsedEntities.length >= 2 && targetSum !== null && Number.isFinite(targetSum)) {
    const arcs: DynamicSceneArc[] = [];
    const winningSet = new Set<string>();
    const pairLabels: string[] = [];

    for (let i = 0; i < parsedEntities.length; i += 1) {
      for (let j = i + 1; j < parsedEntities.length; j += 1) {
        const a = parsedEntities[i];
        const b = parsedEntities[j];
        if (Math.abs(a.num + b.num - targetSum) < 1e-6) {
          const color = DYNAMIC_SCENE_ARC_COLORS[arcs.length % DYNAMIC_SCENE_ARC_COLORS.length];
          arcs.push({
            from: a.id,
            to: b.id,
            label: `${a.num} + ${b.num} = ${targetSum}`,
            color,
          });
          winningSet.add(a.id);
          winningSet.add(b.id);
          pairLabels.push(`${a.label}+${b.label}`);
        }
      }
    }

    const entities: DynamicSceneEntity[] = parsedEntities.map(({ id, label, value, emoji }) => ({
      id,
      label,
      value,
      emoji,
    }));
    const ringIds = entities.filter((e) => winningSet.has(e.id)).map((e) => e.id);
    const crossIds = entities.filter((e) => !winningSet.has(e.id)).map((e) => e.id);

    const isRingToss = /套圈/.test(s);
    const isShop = backdrop === 'shop';
    const banner = isRingToss
      ? `🎯 套中 2 只不同动物 · 总分 = ${targetSum}${targetUnit}`
      : isShop
        ? `🛍️ 选 2 样商品 · 刚好花 ${targetSum}${targetUnit}`
        : `🎯 找出相加等于 ${targetSum}${targetUnit} 的配对组合`;

    const onesDigit = Math.abs(Math.round(targetSum)) % 10;
    const crossNames = entities
      .filter((e) => crossIds.includes(e.id))
      .map((e) => e.label)
      .join('、');

    if (arcs.length > 0) {
      return {
        backdrop,
        banner,
        entities,
        sceneSteps: [
          {
            caption: `先看清场上全部 ${entities.length} 个对象和对应数值，目标总数是 ${targetSum}${targetUnit}！`,
          },
          {
            caption:
              crossIds.length > 0
                ? `破题妙招：先看个位能否凑成 ${onesDigit}，快速排除凑不出的${crossNames}！`
                : `破题妙招：先看个位数字能不能凑成 ${onesDigit}，有序配对不重不漏！`,
            highlightIds: ringIds,
            crossIds,
          },
          {
            caption: `${isRingToss ? '套圈配对成功' : '成功配对'}：共找到 ${arcs.length} 组相加正好等于 ${targetSum}${targetUnit}！`,
            ringIds,
            arcs,
            crossIds,
          },
          {
            caption: `答案：${pairLabels.join('、')}，共有 ${arcs.length} 种可能！`,
            highlightIds: ringIds,
            ringIds,
            arcs,
            crossIds,
          },
        ],
      };
    }
  }

  // Case 2: Multiple concrete entities without two-sum (e.g. combinations, handshakes, comparison, shopping)
  if (parsedEntities.length >= 2) {
    const entities: DynamicSceneEntity[] = parsedEntities.map(({ id, label, value, emoji }) => ({
      id,
      label,
      value,
      emoji,
    }));
    const allIds = entities.map((e) => e.id);
    const arcs: DynamicSceneArc[] = [];
    if (/握手|比赛|两两|组合|搭配|配对/.test(s)) {
      const cap = Math.min(entities.length, 4);
      for (let i = 0; i < cap; i += 1) {
        for (let j = i + 1; j < cap && arcs.length < 4; j += 1) {
          arcs.push({
            from: entities[i].id,
            to: entities[j].id,
            label: `第 ${arcs.length + 1} 组`,
            color: DYNAMIC_SCENE_ARC_COLORS[arcs.length % DYNAMIC_SCENE_ARC_COLORS.length],
          });
        }
      }
    } else {
      arcs.push({
        from: entities[0].id,
        to: entities[1].id,
        label: formulaSummary.slice(0, 18) || `${entities[0].value ?? ''} ↔ ${entities[1].value ?? ''}`,
        color: DYNAMIC_SCENE_ARC_COLORS[0],
      });
    }

    return {
      backdrop,
      banner:
        formulaSummary && formulaSummary.length <= 28
          ? `✨ ${formulaSummary}`
          : `✨ 场景条件拆解 · 共 ${entities.length} 个关键对象`,
      entities,
      sceneSteps: [
        { caption: thinkingGuide?.step1_understand || `先认清场景里的 ${entities.length} 个关键对象与数据！` },
        {
          caption: thinkingGuide?.step2_breakthrough || '圈出彼此关联的关键对象，理清它们之间的数量关系！',
          highlightIds: allIds.slice(0, 4),
          groups: [{ ids: allIds.slice(0, Math.min(4, allIds.length)), label: '核心条件组', color: '#2563eb' }],
        },
        {
          caption: thinkingGuide?.step3_derivation?.[0] || `按顺序连线推演，得出关键关系：${formulaSummary || answer}`,
          ringIds: allIds.slice(0, 2),
          arcs,
        },
        {
          caption: thinkingGuide?.step4_takeaway || `整理答案：${answer}`,
          highlightIds: allIds,
          arcs,
        },
      ],
    };
  }

  // Case 3: General fallback from thinking_guide.key_clues + numbers (NEVER empty!)
  const clues =
    thinkingGuide?.key_clues && thinkingGuide.key_clues.length > 0
      ? thinkingGuide.key_clues.slice(0, 4)
      : extractKeyCluesFromStem(s).slice(0, 4);

  const fallbackEntities: DynamicSceneEntity[] = [];
  const mainNoun = findConcreteNounInText(s, '线索');

  clues.forEach((clue, idx) => {
    const numM = clue.match(/\d+(?:\.\d+)?/);
    const cleanLabel = clue.replace(/\d+(?:\.\d+)?/g, '').replace(/[，。？?！!：:]/g, '').trim();
    fallbackEntities.push({
      id: `e${idx + 1}`,
      label: (cleanLabel || `条件 ${idx + 1}`).slice(0, 6),
      value: numM ? clue.slice(0, 10) : undefined,
      emoji: pickVisualEmoji(clue) !== '🔵' ? pickVisualEmoji(clue) : pickVisualEmoji(mainNoun),
    });
  });

  if (fallbackEntities.length < 2) {
    const nums = (s.match(/\d+(?:\.\d+)?/g) || []).slice(0, 3);
    if (nums.length >= 2) {
      fallbackEntities.length = 0;
      nums.forEach((n, idx) => {
        fallbackEntities.push({
          id: `e${idx + 1}`,
          label: idx === 0 ? mainNoun : `数量 ${idx + 1}`,
          value: n,
          emoji: pickVisualEmoji(mainNoun),
        });
      });
    } else {
      while (fallbackEntities.length < 2) {
        const idx = fallbackEntities.length;
        fallbackEntities.push({
          id: `e${idx + 1}`,
          label: idx === 0 ? '已知条件' : '目标问题',
          value: idx === 0 ? (nums[0] ?? '审题') : (answer.match(/\d+(?:\.\d+)?/)?.[0] ?? '?'),
          emoji: idx === 0 ? pickVisualEmoji(mainNoun) : '🎯',
        });
      }
    }
  }

  const fIds = fallbackEntities.map((e) => e.id);
  const fArc: DynamicSceneArc = {
    from: fIds[0],
    to: fIds[fIds.length - 1],
    label: (formulaSummary || answer || '关键关系').slice(0, 18),
    color: '#2563eb',
  };

  return {
    backdrop,
    banner: `✨ 互动情景拆解`,
    entities: fallbackEntities,
    sceneSteps: [
      { caption: thinkingGuide?.step1_understand || '先把题目中的核心条件拆成卡片看清楚！' },
      {
        caption: thinkingGuide?.step2_breakthrough || '找准已知条件和目标问题之间的联系！',
        highlightIds: fIds,
      },
      {
        caption: thinkingGuide?.step3_derivation?.[0] || `连线理清数量关系：${formulaSummary || answer}`,
        ringIds: [fIds[0], fIds[fIds.length - 1]],
        arcs: [fArc],
      },
      {
        caption: thinkingGuide?.step4_takeaway || `最终答案：${answer}`,
        highlightIds: fIds,
        arcs: [fArc],
      },
    ],
  };
}

/**
 * Normalizes backend `dynamic_scene` payload (supports fields at `payload` top-level OR inside `payload.params`,
 * and supports both camelCase and snake_case keys), backfilling via `parseDynamicSceneFromStem` if incomplete.
 */
export function normalizeDynamicScenePayload(
  rawPayload: Record<string, unknown>,
  stem: string,
  answer = '',
  formulaSummary = '',
  thinkingGuide?: Partial<ThinkingGuideSpec>
): DynamicScenePayload {
  const source: Record<string, unknown> =
    isRecord(rawPayload.params) &&
    (Array.isArray(rawPayload.params.entities) ||
      Array.isArray(rawPayload.params.sceneSteps) ||
      Array.isArray(rawPayload.params.scene_steps))
      ? rawPayload.params
      : rawPayload;

  const validBackdrops = new Set<DynamicSceneBackdrop>(['carnival', 'meadow', 'shop', 'classroom', 'track']);
  const rawBackdrop = pickStr(source.backdrop) as DynamicSceneBackdrop;
  const backdrop: DynamicSceneBackdrop = validBackdrops.has(rawBackdrop)
    ? rawBackdrop
    : detectDynamicBackdrop(stem);

  const rawEntities = Array.isArray(source.entities) ? source.entities : [];
  const entities: DynamicSceneEntity[] = rawEntities
    .filter((e): e is Record<string, unknown> => isRecord(e))
    .slice(0, 10)
    .map((e, idx) => {
      const label = pickStr(e.label, e.name) || `对象 ${idx + 1}`;
      const value = pickStr(e.value, e.score, e.price);
      const rawEmoji = pickStr(e.emoji, e.icon);
      return {
        id: pickStr(e.id) || `e${idx + 1}`,
        label,
        value: value || undefined,
        emoji: rawEmoji || pickVisualEmoji(label),
      };
    });

  const rawSteps = Array.isArray(source.sceneSteps)
    ? source.sceneSteps
    : Array.isArray(source.scene_steps)
      ? source.scene_steps
      : [];

  const sceneSteps: DynamicSceneStep[] = rawSteps
    .filter((st): st is Record<string, unknown> => isRecord(st))
    .slice(0, 4)
    .map((st) => {
      const rawArcs = Array.isArray(st.arcs) ? st.arcs : [];
      const arcs: DynamicSceneArc[] = rawArcs
        .filter((a): a is Record<string, unknown> => isRecord(a))
        .map((a, idx) => ({
          from: pickStr(a.from, a.fromId, a.from_id),
          to: pickStr(a.to, a.toId, a.to_id),
          label: pickStr(a.label, a.text),
          color: pickStr(a.color) || DYNAMIC_SCENE_ARC_COLORS[idx % DYNAMIC_SCENE_ARC_COLORS.length],
        }))
        .filter((a) => Boolean(a.from && a.to));

      const rawGroups = Array.isArray(st.groups) ? st.groups : [];
      const groups: DynamicSceneGroup[] = rawGroups
        .filter((g): g is Record<string, unknown> => isRecord(g))
        .map((g, idx) => ({
          ids: pickStrArray(g.ids, g.memberIds, g.member_ids),
          label: pickStr(g.label) || undefined,
          color: pickStr(g.color) || DYNAMIC_SCENE_ARC_COLORS[idx % DYNAMIC_SCENE_ARC_COLORS.length],
        }))
        .filter((g) => g.ids.length > 0);

      const highlightIds = pickStrArray(st.highlightIds, st.highlight_ids);
      const ringIds = pickStrArray(st.ringIds, st.ring_ids);
      const crossIds = pickStrArray(st.crossIds, st.cross_ids);
      const caption = pickStr(st.caption, st.text) || undefined;

      return {
        caption,
        highlightIds: highlightIds.length > 0 ? highlightIds : undefined,
        ringIds: ringIds.length > 0 ? ringIds : undefined,
        arcs: arcs.length > 0 ? arcs : undefined,
        groups: groups.length > 0 ? groups : undefined,
        crossIds: crossIds.length > 0 ? crossIds : undefined,
      };
    });

  if (entities.length >= 2 && sceneSteps.length >= 1) {
    return {
      backdrop,
      banner: pickStr(source.banner, source.goalBanner, source.goal_banner) || undefined,
      entities,
      sceneSteps,
    };
  }

  return parseDynamicSceneFromStem(stem, answer, formulaSummary, thinkingGuide);
}

/**
 * Automatically upgrades text-only `whiteboard_tutor` specs (e.g. legacy word_board /
 * fill_blank / general_whiteboard) into tactile `planar_25d` animations (`group_multiples`,
 * `object_action`, or `dynamic_scene`) while preserving curated `thinking_guide`, `quiz`,
 * and `source` intact! Pure arithmetic / comparison / vertical problems stay `whiteboard_tutor`.
 */
export function upgradeWhiteboardSpecToAnimation(
  spec: MultimodalLessonSpec
): MultimodalLessonSpec {
  if (spec.render_mode !== 'whiteboard_tutor') return spec;
  if (spec.subtype === 'vertical_arith' || spec.subtype === 'compare_eq') return spec;
  if (/比大小|在\s*[○〇]\s*里填|竖式|递等式|脱式|巧算|简便计算/.test(spec.stem)) {
    return spec;
  }

  const gm = parseGroupMultiplesFromStem(spec.stem);
  if (gm) {
    return {
      ...spec,
      render_mode: 'planar_25d',
      subtype: 'group_multiples',
      payload: { ...spec.payload, ...gm },
    };
  }

  const oa = parseObjectActionFromStem(spec.stem, spec.title, spec.answer);
  if (oa) {
    return {
      ...spec,
      render_mode: 'planar_25d',
      subtype: 'object_action',
      payload: { ...spec.payload, ...oa },
    };
  }

  // Upgrade story / game / pairing / shopping / combination word problems to animated `dynamic_scene`
  const isPureArithOnly =
    /^\s*[\d()（）\s+\-×÷*/=＝?？.]+$/.test(spec.stem) ||
    (/口算|算一算|直接写出得数|括号里最大能填|乘法口诀/.test(spec.stem) &&
      !/套圈|游乐场|得分|配对|组合|搭配|购物|凑钱|握手|卡片|比赛|选两样|小[明红鹿熊兔狗猴猫羊鸡鸭鸟]|白鹅|动物|苹果|书包|元/.test(
        spec.stem
      ));

  if (!isPureArithOnly && spec.stem.trim().length > 0) {
    const dyn = parseDynamicSceneFromStem(
      spec.stem,
      spec.answer,
      spec.formula_summary,
      spec.thinking_guide
    );
    const hasRichSceneTrigger =
      spec.subtype === 'word_board' ||
      extractDynamicSceneEntities(spec.stem).length >= 2 ||
      /套圈|游乐场|得分|配对|组合|搭配|购物|凑钱|握手|卡片|比赛|选两样|相加等于|和为|和是|商店|超市|买|卖|奇思|妙想|淘气|笑笑|小[明红华鹿熊兔狗猴猫羊鸡鸭鸟]|白鹅|动物/.test(
        spec.stem
      );
    if (hasRichSceneTrigger) {
      return {
        ...spec,
        render_mode: 'planar_25d',
        subtype: 'dynamic_scene',
        payload: { ...spec.payload, ...dyn },
      };
    }
  }

  return spec;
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
    const groupMult = parseGroupMultiplesFromStem(stem);
    const objAction = parseObjectActionFromStem(stem, title, answer);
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
    } else if (groupMult) {
      subtype = 'group_multiples';
      payload = { ...groupMult };
      if (groupMult.mode === 'multiples_pairs') {
        const p0 = groupMult.pairs[0];
        step1Understand =
          groupMult.pairs.length > 1
            ? `题目给出了 ${groupMult.pairs.length} 组数量对比：先看第 1 组，${p0.baseLabel}有 ${p0.baseCount}${p0.unit}，${p0.targetLabel}有 ${p0.groups} 个 ${p0.groupSize}${p0.unit}（共 ${p0.targetCount}${p0.unit}），求它们之间的倍数关系。`
            : `已知${p0.baseLabel}有 ${p0.baseCount}${p0.unit}，${p0.targetLabel}有 ${p0.targetCount}${p0.unit}，求${p0.targetLabel}是${p0.baseLabel}的几倍。`;
        step2Breakthrough = `理解「倍」的核心方法就是圈一圈！把数量少的${p0.baseLabel}（${p0.baseCount}${p0.unit}）看作 1 份标准量，再把${p0.targetLabel}每 ${p0.groupSize}${p0.unit} 圈成 1 份，数一数一共能圈出几份！`;
        step3Derivation = groupMult.pairs.map(
          (pr, i) =>
            `${i + 1}. ${pr.baseLabel}有 ${pr.baseCount}${pr.unit}（1 份标准量），${pr.targetLabel}每 ${pr.groupSize}${pr.unit} 圈 1 份，圈出 ${pr.groups} 份 → ${pr.targetCount} ÷ ${pr.baseCount} = ${pr.groups}，是 ${pr.groups} 倍！`
        );
        step4Takeaway = `求一个数是另一个数的几倍，就是看大数里面有几个小数，用除法计算（${p0.targetCount} ÷ ${p0.baseCount} = ${p0.groups}），记住“倍”不是单位哦！`;
        quiz = {
          prompt: `把${p0.baseLabel}的 ${p0.baseCount}${p0.unit} 看成 1 份，${p0.targetLabel}圈出了 ${p0.groups} 份，所以${p0.targetLabel}是${p0.baseLabel}的几倍？`,
          options: [`${p0.groups} 倍`, `${p0.groups + 1} 倍`, `${p0.baseCount} 倍`],
          correct_index: 0,
          feedback_correct: `✅ 太棒啦！有 ${p0.groups} 个 ${p0.groupSize}${p0.unit}，就是 ${p0.groups} 倍！`,
          feedback_retry: `💡 数一数上面第二排一共圈出了几个彩色圆圈哦！`,
        };
      } else {
        step1Understand = groupMult.isDivision
          ? `一共有 ${groupMult.total}${groupMult.unit}${groupMult.itemLabel}，要平均分到 ${groupMult.groupCount}${groupMult.containerLabel || '份'}里，看看每份有几${groupMult.unit}。`
          : `一共有 ${groupMult.groupCount}${groupMult.containerLabel || '组'}${groupMult.itemLabel}，每${groupMult.containerLabel || '组'}有 ${groupMult.groupSize}${groupMult.unit}，求一共是多少${groupMult.unit}。`;
        step2Breakthrough = groupMult.isDivision
          ? `「平均分」就是每份分得同样多！把 ${groupMult.total}${groupMult.unit} 依次装进 ${groupMult.groupCount} 个${groupMult.containerLabel || '份'}里，用除法算最清楚。`
          : `每${groupMult.containerLabel || '组'}数量完全一样，求 ${groupMult.groupCount} 个 ${groupMult.groupSize} 合起来是多少，用乘法又快又准！`;
        step3Derivation = [
          `① 先数清组数和每组数量：共 ${groupMult.groupCount}${groupMult.containerLabel || '组'}，每${groupMult.containerLabel || '组'} ${groupMult.groupSize}${groupMult.unit}`,
          `② 列出算式：${groupMult.formula || `${groupMult.groupCount} × ${groupMult.groupSize} = ${groupMult.total}`}`,
        ];
        step4Takeaway = groupMult.isDivision
          ? `平均分用除法，记住算式 ${groupMult.formula}！`
          : `求几个相同加数的和用乘法，记住 ${groupMult.formula}！`;
      }
    } else if (objAction) {
      subtype = 'object_action';
      payload = { ...objAction };
      if (objAction.actionKind === 'count') {
        step1Understand = `请仔细看画面上的${objAction.itemLabel}，一个一个按顺序数清楚一共有多少${objAction.unit}。`;
        step2Breakthrough = `点数不重不漏的小窍门：从左到右按顺序指一个、数一个，聚光圈点到谁就大声数出它的编号！`;
        step3Derivation = [
          `① 从第 1 ${objAction.unit}开始顺着点数，一共点到第 ${objAction.result} ${objAction.unit}`,
          `② 核对总数：一共有 ${objAction.result} ${objAction.unit}${objAction.itemLabel}`,
        ];
        step4Takeaway = `按顺序点一个数一个，数到最后一个数就是总数：${objAction.result} ${objAction.unit}！`;
      } else if (objAction.actionKind === 'add') {
        step1Understand = `一边有 ${objAction.countA}${objAction.unit}${objAction.itemLabel}，另一边有 ${objAction.countB}${objAction.unit}，问合起来一共有多少${objAction.unit}。`;
        step2Breakthrough = `把两部分合起来求总数，要用加法！把右边的${objAction.itemLabel}移过来和左边合并，就能一眼看出总数。`;
        step3Derivation = [
          `① 找出两部分数量：${objAction.countA}${objAction.unit} 和 ${objAction.countB}${objAction.unit}`,
          `② 合起来列加法算式：${objAction.formula}`,
        ];
        step4Takeaway = `合起来求一共用加法，${objAction.formula}！`;
      } else if (objAction.actionKind === 'sub') {
        step1Understand = objAction.askTaken
          ? `原来一共有 ${objAction.countA}${objAction.unit}${objAction.itemLabel}，分出去一些后还剩 ${objAction.countA - objAction.countB}${objAction.unit}，求分出去了几${objAction.unit}。`
          : `原来有 ${objAction.countA}${objAction.unit}${objAction.itemLabel}，拿走或飞走了 ${objAction.countB}${objAction.unit}，问还剩几${objAction.unit}。`;
        step2Breakthrough = objAction.askTaken
          ? `用原来的总数减去剩下的数量，剩下的差就是拿走的那一部分！`
          : `从总数里去掉拿走的部分，求还剩多少要用减法！`;
        step3Derivation = [
          `① 确定原来总数是 ${objAction.countA}${objAction.unit}`,
          `② 列减法算式：${objAction.formula}`,
        ];
        step4Takeaway = `求去掉或剩下的部分用减法，${objAction.formula}！`;
      } else {
        step1Understand = `把${objAction.itemLabel}（${objAction.countA}${objAction.unit}）和${objAction.itemLabelB || '另一组'}（${objAction.countB}${objAction.unit}）上下排成两排，比一比谁多、多出几${objAction.unit}。`;
        step2Breakthrough = `比多少最清楚的方法是「一一对应」！把两排手拉手一对一连起来，多出来的尾巴一眼就能看出来！`;
        step3Derivation = [
          `① 一一对应连线：相同部分对齐的各有 ${Math.min(objAction.countA, objAction.countB)}${objAction.unit}`,
          `② 算出相差结果：${objAction.formula}`,
        ];
        step4Takeaway = `比多比少先一一对应，大数减小数算相差：${objAction.formula}！`;
      }
    } else if (/数轴|跳格|青蛙跳/.test(stem)) {
      subtype = 'number_line';
      const nums = (stem.match(/\d+/g) || []).map(Number);
      const start = nums[0] !== undefined && nums[0] <= 20 ? nums[0] : 3;
      const step = nums[1] !== undefined && nums[1] >= 1 && nums[1] <= 12 ? nums[1] : 5;
      const isSub = /减|向左|退/.test(stem);
      const end = isSub ? Math.max(0, start - step) : start + step;
      payload = { start, step, dir: isSub ? -1 : 1, end };
    } else if (
      /条形图|统计图/.test(stem) ||
      (item?.barFraction && Array.isArray((item.barFraction as unknown as Record<string, unknown>).bars))
    ) {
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
    } else {
      subtype = 'dynamic_scene';
      const dyn = parseDynamicSceneFromStem(stem, answer, formulaSummary, {
        key_clues: keyClues,
        step1_understand: step1Understand,
        step2_breakthrough: step2Breakthrough,
        step3_derivation: step3Derivation,
        step4_takeaway: step4Takeaway,
      });
      payload = { ...dyn };
      if (dyn.sceneSteps[0]?.caption) step1Understand = dyn.sceneSteps[0].caption;
      if (dyn.sceneSteps[1]?.caption) step2Breakthrough = dyn.sceneSteps[1].caption;
      const arcStep = dyn.sceneSteps[2];
      if (arcStep?.arcs && arcStep.arcs.length > 0) {
        step3Derivation = arcStep.arcs.map((arc, i) => {
          const fromE = dyn.entities.find((e) => e.id === arc.from);
          const toE = dyn.entities.find((e) => e.id === arc.to);
          return `${i + 1}. ${fromE?.label ?? arc.from}和${toE?.label ?? arc.to}配对：${arc.label}`;
        });
      }
      if (dyn.sceneSteps[3]?.caption) step4Takeaway = dyn.sceneSteps[3].caption;
      if (arcStep?.arcs && arcStep.arcs.length >= 2) {
        const arcCount = arcStep.arcs.length;
        quiz = {
          prompt: `数一数刚才动画里一共连出了几组满足条件的配对方案？`,
          options: [`共 ${arcCount} 种`, `只有 1 种`, `共 ${arcCount + 2} 种`],
          correct_index: 0,
          feedback_correct: `✅ 太棒啦！有序配对不重不漏，正好找到 ${arcCount} 种方案！`,
          feedback_retry: '💡 看看画布中间一共有几条不同颜色的彩色配对弧线哦！',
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
  return upgradeWhiteboardSpecToAnimation(synthesized);
}

/** Alias exported for backend/frontend symmetry */
export const adaptLessonSpec = resolveMultimodalSpecForProblem;

/* ============================================================================
 * 7. Zero-API Benchmark Interactive Sandbox Matcher & Verified Problem Builder
 * ============================================================================ */

/**
 * Precisely matches ONLY our 4 curated benchmark problems to their zero-API interactive
 * HTML sandbox widgets under `/interactive_widgets/`. Strictly guards against false positives
 * so arbitrary user questions always flow to the live cloud solver!
 */
export function matchZeroApiSandboxWidget(stem: string): ZeroApiSandboxMatch | null {
  const s = String(stem ?? '').trim();
  if (!s) return null;

  // 1) 8-animal Ring Toss 52 points (requires 小鹿11 + 小羊41 + 52)
  if (
    /小鹿\s*11/.test(s) &&
    /小羊\s*41/.test(s) &&
    /(?:^|[^\d])52(?:[^\d]|$)/.test(s)
  ) {
    return {
      widgetId: 'ring_toss_52',
      widgetUrl: '/interactive_widgets/ring_toss_52.html',
      interactiveHint: '点击任意两只小动物套圈试算，找齐全部 3 组 52 分组合',
      title: '游乐场套圈凑 52 分',
    };
  }

  // 2) Chicken & Rabbit: strictly 8 heads and 26 legs/feet
  if (
    /鸡兔同笼/.test(s) &&
    /(?:(?<!\d)8\s*个?\s*头|头\s*[:：]?\s*8(?!\d))/.test(s) &&
    /(?:(?<!\d)26\s*(?:条|只)?\s*[脚腿足]|[脚腿足]\s*[:：]?\s*26(?!\d))/.test(s)
  ) {
    return {
      widgetId: 'chicken_rabbit',
      widgetUrl: '/interactive_widgets/chicken_rabbit.html',
      interactiveHint: '跟着林老师看清 8 个头、26 条腿，一会儿一起吹哨揭秘！',
      title: '鸡兔同笼 · 8 头 26 腿',
    };
  }

  // 3) Curated 1/4 Fraction Lab benchmark example
  if (
    /圆饼/.test(s) &&
    /平均分成\s*4\s*份/.test(s) &&
    /取出[^\n。！？]*1\s*份/.test(s)
  ) {
    return {
      widgetId: 'fraction_lab',
      widgetUrl: '/interactive_widgets/fraction_lab.html',
      interactiveHint: '点击扇形块或调整平均份数，动手切出不同分数',
      title: '认识分数 · 1/4',
    };
  }

  // 4) Curated 1-4-1 Cube Net Fold 3D benchmark example
  if (
    /正方体/.test(s) &&
    /展开图/.test(s) &&
    (/1\s*-\s*4\s*-\s*1/.test(s) || (/6\s*个面|六个面/.test(s) && /相对的面|对面/.test(s)))
  ) {
    return {
      widgetId: 'cube_fold_3d',
      widgetUrl: '/interactive_widgets/cube_fold_3d.html',
      interactiveHint: '拖动滑块把展开图折成 3D 正方体，点击任意面找它的对面',
      title: '正方体展开与折叠',
    };
  }

  return null;
}

/**
 * 11-Beat 3Blue1Brown x Math Antics Real-Audio-Clock Teaching Choreography for
 * Chicken & Rabbit (8 Heads, 26 Legs) — strictly synced cue-by-cue with
 * `public/interactive_widgets/chicken_rabbit.html` (PopbookSandboxBridge v2).
 */
export const CHICKEN_RABBIT_CHOREOGRAPHY: TeachingChoreography = {
  version: '2.0',
  beats: [
    {
      id: 'b1_mystery_fence',
      stepIndex: 0,
      cue: 'mystery_fence',
      narration: '哎呀，笼子被木板挡住啦！咱们先一起数数，上面一共露出了8个小脑袋。',
      caption: '① 先数笼子上方：一共露出 8 个脑袋',
      pedagogicalGoal: '制造悬念并建立总数（8 只动物）的直觉',
      pauseAfterMs: 0,
    },
    {
      id: 'b2_count_legs_below',
      stepIndex: 0,
      cue: 'count_legs_below',
      narration: '再往木板底下瞧瞧，哇，一共站着26条腿呢！每只鸡2条腿，每只兔有4条腿。',
      caption: '① 再数木板下方：26 条腿（鸡 2 条、兔 4 条）',
      pedagogicalGoal: '建立总腿数 26 与单只脚数差（4 vs 2）',
      pauseAfterMs: 100,
    },
    {
      id: 'b3_thinking_pause_why',
      stepIndex: 1,
      cue: 'thinking_pause_why',
      narration: '可是鸡和兔混在一起，数都数不清，怎么才能一眼看出有几只兔呢？你先想想看！',
      caption: '② 停下来想一想：怎么把鸡和兔分开？',
      pedagogicalGoal: '留出黄金思考空白，激发孩子主动猜想',
      pauseAfterMs: 950,
    },
    {
      id: 'b4_whistle_idea',
      stepIndex: 1,
      cue: 'whistle_idea',
      narration: '哈哈，老师教你一招超好玩的吹哨魔法！吹一声哨子，让每只小动物都乖乖抬起2条腿！',
      caption: '② 破题魔法：吹哨让每只动物都抬起 2 条腿！',
      pedagogicalGoal: '把抽象“假设法”转化为形象的物理动作',
      pauseAfterMs: 0,
    },
    {
      id: 'b5_interactive_whistle_gate',
      stepIndex: 1,
      cue: 'interactive_whistle_gate',
      narration: '现在轮到你当小小驯兽师啦！快点一下画面里的吹哨按钮，看看会发生什么奇迹吧！',
      caption: '② 动手时刻：点击画面里的「📣 吹哨」按钮！',
      pedagogicalGoal: '让孩子亲手发动变换，建立因果记忆',
      interactiveGate: {
        id: 'gate_whistle_lift',
        prompt: '👆 点画面里的「📣 吹哨」按钮，亲自发动魔法！',
        skipLabel: '帮我吹哨 →',
      },
    },
    {
      id: 'b6_lift_legs_count_16',
      stepIndex: 2,
      cue: 'lift_legs_count_16',
      narration: '嘀——！快看哪，8只小动物齐刷刷抬起了2条腿，一共抬起了8乘2，也就是16条腿！',
      caption: '③ 8 只各抬 2 条腿：8 × 2 = 16（条）',
      pedagogicalGoal: '将算式 8×2=16 与抬腿画面一一对应',
      pauseAfterMs: 0,
    },
    {
      id: 'b7_chicks_sit_down',
      stepIndex: 2,
      cue: 'chicks_sit_down',
      narration: '哈哈你看小鸡！它本来就只有2条腿，一抬脚，全噗通一声坐草地上啦，地上0条腿！',
      caption: '③ 小鸡全坐下了：地上 0 条鸡腿！',
      pedagogicalGoal: '直观理解为什么抬 2 条腿能“消掉所有鸡”',
      pauseAfterMs: 0,
    },
    {
      id: 'b8_rabbits_remain_10',
      stepIndex: 2,
      cue: 'rabbits_remain_10',
      narration: '所以呀，地上还站着的26减16等于10条腿，全都是小兔子的啦！',
      caption: '③ 地上还剩：26 - 16 = 10（条），全是兔腿！',
      pedagogicalGoal: '理解差值 26-16=10 的真实物理含义',
      pauseAfterMs: 0,
    },
    {
      id: 'b9_group_by_2_rabbits',
      stepIndex: 2,
      cue: 'group_by_2_rabbits',
      narration: '每只小兔还剩2条腿稳稳站着，咱们把地上10条腿每2条圈成1只兔，10除以2，正好圈出5只兔！',
      caption: '③ 每 2 条腿圈成 1 只兔：10 ÷ 2 = 5（只兔）',
      pedagogicalGoal: '攻克最大易错点：为什么除以 2（4-2）得到兔数',
      pauseAfterMs: 80,
    },
    {
      id: 'b10_find_chickens_and_verify',
      stepIndex: 2,
      cue: 'find_chickens_and_verify',
      narration: '8只里减去5只兔，剩下的3只当然就是小鸡啦！验算一下，6加20正好26条腿，完全对得上！',
      caption: '③ 鸡：8 - 5 = 3（只）· 验算：6 + 20 = 26 条腿 ✓',
      pedagogicalGoal: '完成求解并养成代入验算的好习惯',
      pauseAfterMs: 150,
    },
    {
      id: 'b11_quiz_handover',
      stepIndex: 3,
      cue: 'quiz_handover',
      narration: '是不是一下子就通啦？记住哦，总脚减两倍头，再除以2就是兔！那考考你，抬脚后地上剩下的10条腿，全都是谁的呀？',
      caption: '④ 口诀总结 + 考考你：剩下的 10 条腿是谁的？',
      pedagogicalGoal: '检验孩子是否真正理解假设法的核心本质',
    },
  ],
};

/**
 * Builds a complete, mathematically verified, zero-spoiler PopbookProblemItem for the
 * 4 curated zero-API sandbox benchmarks so they launch in 0ms from TextProblemInput.
 */
export function buildZeroApiSandboxProblemItem(stem: string): PopbookProblemItem | null {
  const matched = matchZeroApiSandboxWidget(stem);
  if (!matched) return null;

  const trimmedStem = stem.trim();

  if (matched.widgetId === 'ring_toss_52') {
    const answer = '共有 3 组：小鹿(11分)+小羊(41分)=52分、小兔(16分)+小猫(36分)=52分、小狗(20分)+小猴(32分)=52分。';
    const guide = {
      key_clues: ['套中了两个不同的动物', '总得分是52分', '小鹿11分', '小羊41分'],
      step1_understand:
        '场地上一共有 8 只小动物，各自标着不同的分数。小亮套中了两个不同的动物，总得分正好是 52 分，我们要把所有合起来是 52 分的组合找出来。',
      step2_breakthrough:
        '别一个一个乱试！巧用「个位凑 2（或凑 12）」和「大小配对」法：先看分数的个位，1 配 1 得 2、6 配 6 得 12、0 配 2 得 2，立刻就能锁定候选搭档！',
      step3_derivation: [
        '第 1 组（1 + 1 = 2）：小鹿 11 分 + 小羊 41 分 = 52 分',
        '第 2 组（6 + 6 = 12）：小兔 16 分 + 小猫 36 分 = 52 分',
        '第 3 组（0 + 2 = 2）：小狗 20 分 + 小猴 32 分 = 52 分',
        '检查剩下的小熊 13 分和白鹅 29 分：13 + 29 = 42 分，不等于 52 分',
      ],
      step4_takeaway: '找两数凑目标和，先盯紧个位配对，再算十位核对，不重不漏又快又准！',
    };
    const quiz = {
      prompt: '除了小鹿(11分)和小羊(41分)，下面哪一组两个动物合起来也正好是 52 分？',
      options: ['小熊(13分)和白鹅(29分)', '小兔(16分)和小猫(36分)', '小狗(20分)和小猫(36分)'],
      correct_index: 1,
      feedback_correct: '太棒啦！16 + 36 = 52 分，个位 6+6=12 进 1，十位 1+3+1=5，完全正确！',
      feedback_retry: '算算个位相加是不是得 2 或 12，再去互动场地上点点看吧！',
    };
    return {
      id: 'zero_api_sandbox_ring_toss_52',
      badge: '互动实验室',
      title: matched.title,
      stemText: trimmedStem,
      engineType: 'UNIVERSAL_MATH_3D',
      clueText: guide.step2_breakthrough,
      fullAnswerText: answer,
      multimodalSpec: {
        render_mode: 'planar_25d',
        subtype: 'interactive_sandbox',
        title: matched.title,
        stem: trimmedStem,
        answer,
        formula_summary: '11 + 41 = 52，16 + 36 = 52，20 + 32 = 52',
        thinking_guide: guide,
        quiz,
        payload: {
          widgetUrl: matched.widgetUrl,
          interactiveHint: matched.interactiveHint,
        },
      },
      acts: [
        { id: 'act1', title: '① 审题', subtitle: guide.step1_understand, defaultProgress: 0, cameraPreset: 'top_ortho' },
        { id: 'act2', title: '② 思路', subtitle: guide.step2_breakthrough, defaultProgress: 0.35, cameraPreset: 'iso_45' },
        { id: 'act3', title: '③ 推演', subtitle: guide.step3_derivation.join('；'), defaultProgress: 0.75, cameraPreset: 'iso_45' },
        { id: 'act4', title: '④ 巩固', subtitle: guide.step4_takeaway, defaultProgress: 1, cameraPreset: 'top_ortho' },
      ],
      followUpQuiz: {
        prompt: quiz.prompt,
        options: quiz.options,
        correctIndex: quiz.correct_index,
        retryHint: quiz.feedback_retry,
        explanation: quiz.feedback_correct,
      },
    };
  }

  if (matched.widgetId === 'chicken_rabbit') {
    const answer = '兔有 5 只，鸡有 3 只（验算：3×2 + 5×4 = 6 + 20 = 26 条腿）。';
    const guide = {
      key_clues: ['鸡兔同笼', '8 个头', '26 条腿', '鸡和兔各有多少只'],
      step1_understand:
        '笼子里关着鸡和兔，一共数出 8 个头、26 条腿。每只鸡有 2 条腿，每只兔有 4 条腿，我们要算出鸡和兔各有几只。',
      step2_breakthrough:
        '用超好玩的「吹哨抬脚（假设法）」：吹一声哨子让 8 只动物全都抬起 2 条腿，小鸡噗通坐地上（0 条腿），地上还站着的腿全都是小兔子的！',
      step3_derivation: [
        '① 8 只动物各抬 2 条腿：8 × 2 = 16（条）',
        '② 地上还剩下的全是兔腿：26 - 16 = 10（条）',
        '③ 每只兔还剩 4 - 2 = 2 条腿站着，兔有：10 ÷ 2 = 5（只）',
        '④ 鸡的只数：8 - 5 = 3（只），验算 3×2 + 5×4 = 26 条腿！',
      ],
      step4_takeaway: '总脚减两倍头，再除以 2 就是兔；再用总头数减兔数，轻松算出鸡的只数！',
    };
    const quiz = {
      prompt: '吹哨让 8 只动物都抬起 2 条腿后，地上剩下的 10 条腿全都是谁的？',
      options: [
        '全是兔子的（每只兔剩 2 条腿，所以 10 ÷ 2 = 5 只兔）',
        '全是小鸡的',
        '鸡和兔各占一半',
      ],
      correct_index: 0,
      feedback_correct: '完全答对啦！小鸡只有 2 条腿全坐下了，地上剩下的 10 条腿全是兔子的，每只兔剩 2 条，10 ÷ 2 = 5 只兔！',
      feedback_retry: '回想一下吹哨魔法：小鸡本来只有 2 条腿，抬起 2 条后地上还剩几条鸡腿呢？',
    };
    return {
      id: 'zero_api_sandbox_chicken_rabbit_8_26',
      badge: '互动实验室',
      title: matched.title,
      stemText: trimmedStem,
      engineType: 'UNIVERSAL_MATH_3D',
      clueText: guide.step2_breakthrough,
      fullAnswerText: answer,
      multimodalSpec: {
        render_mode: 'planar_25d',
        subtype: 'interactive_sandbox',
        title: matched.title,
        stem: trimmedStem,
        answer,
        formula_summary: '兔 = (26 - 8×2) ÷ (4 - 2) = 5 只，鸡 = 8 - 5 = 3 只',
        thinking_guide: guide,
        quiz,
        choreography: CHICKEN_RABBIT_CHOREOGRAPHY,
        payload: {
          widgetUrl: matched.widgetUrl,
          interactiveHint: matched.interactiveHint,
        },
      },
      acts: [
        { id: 'act1', title: '① 审题', subtitle: guide.step1_understand, defaultProgress: 0, cameraPreset: 'top_ortho' },
        { id: 'act2', title: '② 思路', subtitle: guide.step2_breakthrough, defaultProgress: 0.35, cameraPreset: 'iso_45' },
        { id: 'act3', title: '③ 推演', subtitle: guide.step3_derivation.join('；'), defaultProgress: 0.75, cameraPreset: 'iso_45' },
        { id: 'act4', title: '④ 巩固', subtitle: guide.step4_takeaway, defaultProgress: 1, cameraPreset: 'top_ortho' },
      ],
      followUpQuiz: {
        prompt: quiz.prompt,
        options: quiz.options,
        correctIndex: quiz.correct_index,
        retryHint: quiz.feedback_retry,
        explanation: quiz.feedback_correct,
      },
    };
  }

  if (matched.widgetId === 'fraction_lab') {
    const answer = '取出的 1 份占整块圆饼的四分之一，记作 1/4。';
    const guide = {
      key_clues: ['平均分成 4 份', '取出其中的 1 份', '几分之几'],
      step1_understand: '把这块完整的圆饼当作一个整体 1，先看清它被平均分成了 4 份，取出其中的 1 份。',
      step2_breakthrough:
        '认识分数的核心是「平均分」：每一份的大小必须完全一样，下方写总份数（分母），上方写取出的份数（分子）。',
      step3_derivation: [
        '分母 4 写在下面，表示把整块圆饼平均分成 4 份',
        '分子 1 写在上面，表示取出其中的 1 份，合起来记作 1/4',
      ],
      step4_takeaway: '下分母看平均分的总份数，上分子看取出的份数，1/4 就是 4 份里的 1 份！',
    };
    const quiz = {
      prompt: '把圆饼平均分成 4 份，取出 1 份后，剩下的部分占整块圆饼的几分之几？',
      options: ['3/4', '1/4', '1/3'],
      correct_index: 0,
      feedback_correct: '答对啦！4 份里拿走 1 份还剩 3 份，就是 3/4！',
      feedback_retry: '点一点上方互动分数盘，数一数还剩几份没有涂色吧！',
    };
    return {
      id: 'zero_api_sandbox_fraction_lab',
      badge: '互动实验室',
      title: matched.title,
      stemText: trimmedStem,
      engineType: 'UNIVERSAL_MATH_3D',
      clueText: guide.step2_breakthrough,
      fullAnswerText: answer,
      multimodalSpec: {
        render_mode: 'planar_25d',
        subtype: 'interactive_sandbox',
        title: matched.title,
        stem: trimmedStem,
        answer: '1/4',
        formula_summary: '平均分成 4 份，取 1 份 = 1/4',
        thinking_guide: guide,
        quiz,
        payload: {
          widgetUrl: matched.widgetUrl,
          interactiveHint: matched.interactiveHint,
        },
      },
      acts: [
        { id: 'act1', title: '① 审题', subtitle: guide.step1_understand, defaultProgress: 0, cameraPreset: 'top_ortho' },
        { id: 'act2', title: '② 思路', subtitle: guide.step2_breakthrough, defaultProgress: 0.35, cameraPreset: 'iso_45' },
        { id: 'act3', title: '③ 推演', subtitle: guide.step3_derivation.join('；'), defaultProgress: 0.75, cameraPreset: 'iso_45' },
        { id: 'act4', title: '④ 巩固', subtitle: guide.step4_takeaway, defaultProgress: 1, cameraPreset: 'top_ortho' },
      ],
      followUpQuiz: {
        prompt: quiz.prompt,
        options: quiz.options,
        correctIndex: quiz.correct_index,
        retryHint: quiz.feedback_retry,
        explanation: quiz.feedback_correct,
      },
    };
  }

  // cube_fold_3d
  const answer = '1-4-1 型展开图折成正方体后：面 1 ⇔ 面 6、面 2 ⇔ 面 4、面 3 ⇔ 面 5。';
  const guide = {
    key_clues: ['1-4-1 型正方体展开图', '六个面', '相对的面'],
    step1_understand:
      '观察这个“1-4-1”型正方体展开图，上面标着 1 到 6 六个正方形面，我们要把它们沿着棱立起来折成正方体，找出哪两个面正好相对。',
    step2_breakthrough:
      '找正方体相对面的黄金口诀是「相间排列必相对」：同一行或同一列里，中间隔着 1 个面的两个正方形，折成 90° 后一定会面对面站在一起！',
    step3_derivation: [
      '上下两侧隔着底面：面 1 ⇔ 面 6（蓝色一对）',
      '中间一排相间成对：面 2 ⇔ 面 4（绿色一对）',
      '底面与顶面相间成对：面 3 ⇔ 面 5（橙色一对）',
    ],
    step4_takeaway: '记住口诀「同行同列隔一格，折起必定面对面」，拖一拖 3D 滑块马上验证！',
  };
  const quiz = {
    prompt: '把这个“1-4-1”型正方体展开图折成正方体后，与 1 号面正相对的是几号面？',
    options: ['4 号面', '5 号面', '6 号面'],
    correct_index: 2,
    feedback_correct: '太棒啦！1 号面和 6 号面隔着底面相间排列，折起来正好面对面！',
    feedback_retry: '拖动上方 3D 折叠滑块，点一下「1」号面看看哪个同色面和它正相对吧！',
  };
  return {
    id: 'zero_api_sandbox_cube_fold_3d',
    badge: '互动实验室',
    title: matched.title,
    stemText: trimmedStem,
    engineType: 'UNIVERSAL_MATH_3D',
    clueText: guide.step2_breakthrough,
    fullAnswerText: answer,
    multimodalSpec: {
      render_mode: 'planar_25d',
      subtype: 'interactive_sandbox',
      title: matched.title,
      stem: trimmedStem,
      answer,
      formula_summary: '面 1 ⇔ 面 6 · 面 2 ⇔ 面 4 · 面 3 ⇔ 面 5',
      thinking_guide: guide,
      quiz,
      payload: {
        widgetUrl: matched.widgetUrl,
        interactiveHint: matched.interactiveHint,
      },
    },
    acts: [
      { id: 'act1', title: '① 审题', subtitle: guide.step1_understand, defaultProgress: 0, cameraPreset: 'top_ortho' },
      { id: 'act2', title: '② 思路', subtitle: guide.step2_breakthrough, defaultProgress: 0.35, cameraPreset: 'iso_45' },
      { id: 'act3', title: '③ 推演', subtitle: guide.step3_derivation.join('；'), defaultProgress: 0.75, cameraPreset: 'iso_45' },
      { id: 'act4', title: '④ 巩固', subtitle: guide.step4_takeaway, defaultProgress: 1, cameraPreset: 'top_ortho' },
    ],
    followUpQuiz: {
      prompt: quiz.prompt,
      options: quiz.options,
      correctIndex: quiz.correct_index,
      retryHint: quiz.feedback_retry,
      explanation: quiz.feedback_correct,
    },
  };
}
