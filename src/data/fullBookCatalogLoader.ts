import { synthesizeProblemItemFromResponse } from '../core/apiClient';
import { EngineType, PopbookProblemItem, TextbookMeta } from '../core/schema';
import { BSDB_12_BOOK_SPECS, BsdbBookId, BsdbBookSpec } from './bsdb_12books_full_catalog';

export interface FullBookExtractedItem {
  id: string;
  bookId: string;          // e.g. "1A"
  pdfPage: number;         // e.g. 16
  printPage: number;       // e.g. 12 (印刷页码)
  unitTitle?: string;      // e.g. "第一单元 生活中的数"
  questionNo?: string;     // e.g. "例1" | "试一试" | "练一练1"
  title: string;
  stemText: string;
  engineType: EngineType;  // 16 大引擎之一，兼容别名 problem_family
  problem_family?: string;
  params: Record<string, unknown>;
  verified?: boolean;      // 本地确定性数学核验算是否通过
  has3DAnimation?: boolean;
  renderMode?: string;
  equationLines?: string[];
  summaryText?: string;
  fullAnswerText?: string;
  solution?: Record<string, unknown>;
  multimodalSpec?: Record<string, unknown>;
}

export interface FullBookCatalogPayload {
  bookId: string;
  grade?: string;
  semester?: string;
  totalContentPages?: number;
  extractedPagesCount?: number;
  totalProblemsCount?: number;
  verifiedProblemsCount?: number;
  animatedProblemsCount?: number;
  textOnlyProblemsCount?: number;
  items: FullBookExtractedItem[];
}

export const BOOK_ID_SHORT_LABELS: Record<BsdbBookId, string> = {
  '1A': '一上',
  '1B': '一下',
  '2A': '二上',
  '2B': '二下',
  '3A': '三上',
  '3B': '三下',
  '4A': '四上',
  '4B': '四下',
  '5A': '五上',
  '5B': '五下',
  '6A': '六上',
  '6B': '六下',
};

const VALID_ENGINE_SET = new Set<EngineType>([
  'GRID_FOLD_2D3D',
  'LINEAR_MOTION',
  'CUBE_NET_FOLD',
  'SOLID_SLICE',
  'CUBE_ROLL_STAMP',
  'COUNTERS_BLOCKS_3D',
  'BAR_FRACTION_3D',
  'BALANCE_LOGIC_3D',
  'MOTION_EXTENDED_3D',
  'PLANE_MORPHER_3D',
  'VOXEL_CONTAINER_3D',
  'DATA_COORDS_3D',
  'UNIVERSAL_MATH_3D',
  'CLOCK_TIME_MONEY_3D',
  'PROTRACTOR_SHADOW_3D',
  'PIE_PIGEONHOLE_3D',
  'LIVE_GEN_3D',
]);

const BOOK_SPEC_MAP = new Map<string, BsdbBookSpec>(
  BSDB_12_BOOK_SPECS.map((spec) => [spec.bookId, spec])
);

export function normalizeBookId(rawBookId: string | undefined | null): string {
  const cleaned = String(rawBookId ?? '1A').trim().toUpperCase();
  return cleaned || '1A';
}

export function resolveBookShortLabel(bookId: string): string {
  const norm = normalizeBookId(bookId) as BsdbBookId;
  if (BOOK_ID_SHORT_LABELS[norm]) {
    return BOOK_ID_SHORT_LABELS[norm];
  }
  return norm;
}

export const CATALOG_PLACEHOLDER_ANSWER_RE =
  /结合题干|按题目要求规范作图|紧扣题干各小题|按题目几何\/数量要求/;

/**
 * Returns true ONLY when a textbook catalog entry has a curated, verified `multimodalSpec`
 * and does NOT contain unrefined placeholder boilerplate in its answer/summary/guide.
 * Protects students & parents from ever seeing half-finished placeholder problems in the library.
 */
export function isCatalogItemVerifiedReady(entry: FullBookExtractedItem): boolean {
  if (!entry || entry.verified === false) return false;
  const spec = entry.multimodalSpec;
  if (!spec || typeof spec !== 'object' || Array.isArray(spec)) return false;

  const hasModeOrGuide =
    (typeof spec.render_mode === 'string' && spec.render_mode.trim().length > 0) ||
    (typeof spec.renderMode === 'string' && spec.renderMode.trim().length > 0) ||
    Boolean(spec.thinking_guide && typeof spec.thinking_guide === 'object') ||
    Boolean(spec.thinkingGuide && typeof spec.thinkingGuide === 'object');
  if (!hasModeOrGuide) return false;

  const textsToCheck: string[] = [];
  if (typeof entry.fullAnswerText === 'string') textsToCheck.push(entry.fullAnswerText);
  if (typeof entry.summaryText === 'string') textsToCheck.push(entry.summaryText);
  if (typeof spec.answer === 'string') textsToCheck.push(spec.answer);
  const guide =
    (spec.thinking_guide && typeof spec.thinking_guide === 'object'
      ? (spec.thinking_guide as Record<string, unknown>)
      : spec.thinkingGuide && typeof spec.thinkingGuide === 'object'
        ? (spec.thinkingGuide as Record<string, unknown>)
        : null);
  if (guide) {
    for (const k of ['step1_understand', 'step2_breakthrough', 'step4_takeaway']) {
      if (typeof guide[k] === 'string') textsToCheck.push(guide[k] as string);
    }
  }

  for (const t of textsToCheck) {
    if (CATALOG_PLACEHOLDER_ANSWER_RE.test(t)) return false;
  }
  return true;
}

export function resolveBookSpec(bookId: string): BsdbBookSpec | undefined {
  return BOOK_SPEC_MAP.get(normalizeBookId(bookId));
}

export function resolveEngineType(
  engineType?: string | null,
  problemFamily?: string | null
): EngineType {
  const primary = typeof engineType === 'string' ? engineType.trim() : '';
  if (VALID_ENGINE_SET.has(primary as EngineType)) {
    return primary as EngineType;
  }
  const fallback = typeof problemFamily === 'string' ? problemFamily.trim() : '';
  if (VALID_ENGINE_SET.has(fallback as EngineType)) {
    return fallback as EngineType;
  }
  return 'UNIVERSAL_MATH_3D';
}

function pickOptionalString(...candidates: unknown[]): string | undefined {
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return undefined;
}

function normalizeExtractedItem(
  raw: Record<string, unknown>,
  fallbackBookId: string,
  index: number
): FullBookExtractedItem | null {
  const bookId = normalizeBookId(
    pickOptionalString(raw.bookId, raw.book_id) ?? fallbackBookId
  );
  const rawPrintPage = Number(
    raw.printPage ?? raw.print_page ?? raw.pageNumber ?? raw.page ?? 1
  );
  const printPage = Number.isFinite(rawPrintPage) && rawPrintPage > 0 ? Math.round(rawPrintPage) : 1;
  const rawPdfPage = Number(raw.pdfPage ?? raw.pdf_page ?? printPage);
  const pdfPage = Number.isFinite(rawPdfPage) && rawPdfPage > 0 ? Math.round(rawPdfPage) : printPage;

  const unitTitle = pickOptionalString(raw.unitTitle, raw.unit_title, raw.unit);
  const questionNo = pickOptionalString(
    raw.questionNo,
    raw.question_no,
    raw.problemNo,
    raw.problem_no,
    raw.sourceProblemLabel,
    raw.label
  );
  const stemText =
    pickOptionalString(raw.stemText, raw.stem_text, raw.stem, raw.questionText, raw.title) ?? '';
  const title =
    pickOptionalString(raw.title, raw.lessonTitle, questionNo) ??
    (stemText ? stemText.slice(0, 22) : `第 ${printPage} 页原题`);

  if (!stemText && !title) {
    return null;
  }

  const problemFamily = pickOptionalString(
    raw.problem_family,
    raw.problemFamily,
    raw.engine_type
  );
  const engineType = resolveEngineType(
    pickOptionalString(raw.engineType),
    problemFamily
  );

  const params =
    raw.params && typeof raw.params === 'object' && !Array.isArray(raw.params)
      ? (raw.params as Record<string, unknown>)
      : {};

  const solution =
    raw.solution && typeof raw.solution === 'object' && !Array.isArray(raw.solution)
      ? (raw.solution as Record<string, unknown>)
      : undefined;

  const renderMode = pickOptionalString(raw.renderMode, raw.render_mode);
  const has3DAnimation =
    raw.has3DAnimation !== false &&
    raw.has_3d_animation !== false &&
    renderMode !== 'text_only';

  const rawEqLines = Array.isArray(raw.equationLines)
    ? raw.equationLines
    : Array.isArray(raw.equation_lines)
      ? raw.equation_lines
      : solution && Array.isArray(solution.equationLines)
        ? solution.equationLines
        : solution && Array.isArray(solution.equation_lines)
          ? solution.equation_lines
          : Array.isArray(params.equationLines)
            ? params.equationLines
            : undefined;
  const equationLines = rawEqLines
    ? rawEqLines.map((line) => String(line).trim()).filter(Boolean)
    : undefined;

  const verified =
    typeof raw.verified === 'boolean'
      ? raw.verified
      : !has3DAnimation
        ? true
        : typeof raw.invariants_passed === 'boolean'
          ? raw.invariants_passed
          : undefined;

  const id =
    pickOptionalString(raw.id, raw.problem_id) ??
    `bsdb_${bookId.toLowerCase()}_p${printPage}_q${index + 1}`;

  const rawMultimodalSpec =
    raw.multimodalSpec && typeof raw.multimodalSpec === 'object' && !Array.isArray(raw.multimodalSpec)
      ? (raw.multimodalSpec as Record<string, unknown>)
      : raw.multimodal_spec && typeof raw.multimodal_spec === 'object' && !Array.isArray(raw.multimodal_spec)
        ? (raw.multimodal_spec as Record<string, unknown>)
        : solution && solution.multimodalSpec && typeof solution.multimodalSpec === 'object' && !Array.isArray(solution.multimodalSpec)
          ? (solution.multimodalSpec as Record<string, unknown>)
          : solution && solution.multimodal_spec && typeof solution.multimodal_spec === 'object' && !Array.isArray(solution.multimodal_spec)
            ? (solution.multimodal_spec as Record<string, unknown>)
            : undefined;

  return {
    id,
    bookId,
    pdfPage,
    printPage,
    unitTitle,
    questionNo,
    title,
    stemText: stemText || title,
    engineType,
    ...(problemFamily ? { problem_family: problemFamily } : {}),
    params,
    ...(verified !== undefined ? { verified } : {}),
    has3DAnimation,
    ...(renderMode ? { renderMode } : {}),
    ...(equationLines && equationLines.length > 0 ? { equationLines } : {}),
    summaryText: pickOptionalString(
      raw.summaryText,
      raw.summary_text,
      solution?.summaryText,
      solution?.summary_text,
      params.summaryText
    ),
    fullAnswerText: pickOptionalString(
      raw.fullAnswerText,
      raw.full_answer_text,
      solution?.fullAnswerText,
      solution?.full_answer_text,
      params.fullAnswerText
    ),
    ...(solution ? { solution } : {}),
    ...(rawMultimodalSpec ? { multimodalSpec: rawMultimodalSpec } : {}),
  };
}

/**
 * 按需加载 `/book_catalogs/${bookId}.json` 全册逐页原题目录。
 * - 若 HTTP 404 / 非 2xx 或 Vite SPA fallback 返回 HTML / 非法 JSON，优雅返回 null；
 * - 完整保留该分册全部有效原题（含 `has3DAnimation === false` 文字解析题！），并按印刷页码升序排列。
 */
export async function fetchFullBookCatalog(
  bookId: string,
  fetchImpl: typeof fetch = fetch
): Promise<FullBookCatalogPayload | null> {
  const normalizedBookId = normalizeBookId(bookId);
  const url = `/book_catalogs/${encodeURIComponent(normalizedBookId)}.json?t=${Date.now()}`;

  try {
    const response = await fetchImpl(url, {
      method: 'GET',
      cache: 'no-cache',
      headers: {
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      return null;
    }

    const contentType = (response.headers?.get?.('content-type') ?? '').toLowerCase();
    if (contentType.includes('text/html')) {
      return null;
    }

    const rawText = (await response.text()).trim();
    if (!rawText || rawText.startsWith('<')) {
      return null;
    }

    const parsed: unknown = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }

    const payloadObj = parsed as Record<string, unknown>;
    const rawItemsCandidate =
      payloadObj.items ?? payloadObj.problems ?? payloadObj.entries;
    if (!Array.isArray(rawItemsCandidate)) {
      return null;
    }

    const allNormalized: FullBookExtractedItem[] = [];
    rawItemsCandidate.forEach((rawEntry, idx) => {
      if (rawEntry && typeof rawEntry === 'object' && !Array.isArray(rawEntry)) {
        const normalized = normalizeExtractedItem(
          rawEntry as Record<string, unknown>,
          normalizedBookId,
          idx
        );
        if (normalized) {
          allNormalized.push(normalized);
        }
      }
    });

    const retainedItems = allNormalized
      .filter((entry) => entry.verified !== false || entry.has3DAnimation === false)
      .map((entry, idx) => ({ entry, idx }))
      .sort((a, b) => {
        if (a.entry.printPage !== b.entry.printPage) {
          return a.entry.printPage - b.entry.printPage;
        }
        return a.idx - b.idx;
      })
      .map((wrapped) => wrapped.entry);

    const spec = resolveBookSpec(normalizedBookId);
    const distinctPages = new Set(retainedItems.map((it) => it.printPage));
    const animatedCount = retainedItems.filter((it) => it.has3DAnimation !== false).length;
    const textOnlyCount = retainedItems.length - animatedCount;

    return {
      bookId: pickOptionalString(payloadObj.bookId)?.toUpperCase() ?? normalizedBookId,
      grade: pickOptionalString(payloadObj.grade) ?? spec?.grade,
      semester: pickOptionalString(payloadObj.semester) ?? spec?.semester,
      totalContentPages:
        typeof payloadObj.totalContentPages === 'number'
          ? payloadObj.totalContentPages
          : spec?.pdfPages,
      extractedPagesCount:
        typeof payloadObj.extractedPagesCount === 'number'
          ? payloadObj.extractedPagesCount
          : distinctPages.size,
      totalProblemsCount:
        typeof payloadObj.totalProblemsCount === 'number'
          ? payloadObj.totalProblemsCount
          : retainedItems.length,
      verifiedProblemsCount:
        typeof payloadObj.verifiedProblemsCount === 'number'
          ? payloadObj.verifiedProblemsCount
          : retainedItems.length,
      animatedProblemsCount:
        typeof payloadObj.animatedProblemsCount === 'number'
          ? payloadObj.animatedProblemsCount
          : animatedCount,
      textOnlyProblemsCount:
        typeof payloadObj.textOnlyProblemsCount === 'number'
          ? payloadObj.textOnlyProblemsCount
          : textOnlyCount,
      items: retainedItems,
    };
  } catch {
    return null;
  }
}

/**
 * 将单条提取原题实时合成为 100% 驱动 16 引擎 3D 舞台 + 分步运镜 + TTS 讲解的 PopbookProblemItem
 */
export function convertExtractedItemToPopbookProblem(
  entry: FullBookExtractedItem
): PopbookProblemItem {
  const normalizedBookId = normalizeBookId(entry.bookId);
  const shortLabel = resolveBookShortLabel(normalizedBookId);
  const spec = resolveBookSpec(normalizedBookId);
  const printPage =
    Number.isFinite(entry.printPage) && entry.printPage > 0 ? Math.round(entry.printPage) : 1;
  const questionNo = entry.questionNo?.trim() || undefined;

  const isKnownEngine =
    (typeof entry.engineType === 'string' &&
      VALID_ENGINE_SET.has(entry.engineType.trim() as EngineType)) ||
    (typeof entry.problem_family === 'string' &&
      VALID_ENGINE_SET.has(entry.problem_family.trim() as EngineType));

  const resolvedFamily: EngineType = isKnownEngine
    ? resolveEngineType(entry.engineType, entry.problem_family)
    : 'UNIVERSAL_MATH_3D';

  const badge =
    '北师大' + shortLabel + ' · P' + printPage + (questionNo ? ' · ' + questionNo : '');

  const semester: '上册' | '下册' =
    spec?.semester ?? (normalizedBookId.endsWith('B') ? '下册' : '上册');

  const textbookMeta: TextbookMeta = {
    publisher: '北师大版',
    editionLabel: spec?.editionLabel ?? '北师大版新课标教材',
    grade: spec?.grade ?? '一年级',
    semester,
    unitTitle: entry.unitTitle?.trim() || '课本同步原题',
    lessonTitle: entry.title?.trim() || questionNo || `第 ${printPage} 页原题`,
    printPage,
    pageNumber: printPage,
    ...(questionNo ? { sourceProblemLabel: questionNo } : {}),
  };

  const baseParams: Record<string, unknown> = { ...(entry.params ?? {}) };
  if (resolvedFamily === 'UNIVERSAL_MATH_3D' && !isKnownEngine && !baseParams.archetype) {
    baseParams.archetype = 'custom_declarative';
  }
  if (
    resolvedFamily === 'UNIVERSAL_MATH_3D' &&
    !baseParams.archetype &&
    !baseParams.mode &&
    (Array.isArray(baseParams.bars) ||
      Array.isArray(baseParams.stepSnapshots) ||
      typeof baseParams.expression === 'string' ||
      Boolean(entry.summaryText || entry.equationLines?.length || entry.fullAnswerText))
  ) {
    baseParams.archetype = 'custom_declarative';
  }

  const effectiveSolution: Record<string, unknown> | null = entry.solution
    ? {
        ...entry.solution,
        ...(entry.summaryText && !entry.solution.summaryText
          ? { summaryText: entry.summaryText }
          : {}),
        ...(entry.fullAnswerText && !entry.solution.fullAnswerText
          ? { fullAnswerText: entry.fullAnswerText }
          : {}),
        ...(entry.equationLines &&
        entry.equationLines.length > 0 &&
        !Array.isArray(entry.solution.equationLines)
          ? { equationLines: entry.equationLines }
          : {}),
      }
    : entry.summaryText ||
        entry.fullAnswerText ||
        (entry.equationLines && entry.equationLines.length > 0) ||
        Array.isArray(baseParams.bars) ||
        Array.isArray(baseParams.stepSnapshots)
      ? {
          archetype: 'custom_declarative',
          isValid: true,
          title: entry.title,
          ...(Array.isArray(baseParams.bars) ? { bars: baseParams.bars } : {}),
          ...(Array.isArray(baseParams.stepSnapshots)
            ? { stepSnapshots: baseParams.stepSnapshots }
            : {}),
          ...(entry.equationLines && entry.equationLines.length > 0
            ? { equationLines: entry.equationLines }
            : {}),
          ...(entry.summaryText ? { summaryText: entry.summaryText } : {}),
          ...(entry.fullAnswerText ? { fullAnswerText: entry.fullAnswerText } : {}),
        }
      : null;

  const fallbackBookItemId =
    entry.id?.trim() || `book_${normalizedBookId.toLowerCase()}_p${printPage}`;

  let synthesized: PopbookProblemItem | null = null;
  try {
    synthesized = synthesizeProblemItemFromResponse(
      {
        status: 'OK',
        session_id: fallbackBookItemId,
        problem_family: resolvedFamily,
        params: baseParams,
        solution: effectiveSolution,
        title: entry.title,
        stem_text: entry.stemText,
        textbook_meta: textbookMeta,
      },
      entry.stemText
    );
  } catch {
    synthesized = null;
  }

  if (!synthesized) {
    synthesized = synthesizeProblemItemFromResponse(
      {
        status: 'OK',
        session_id: fallbackBookItemId,
        problem_family: 'UNIVERSAL_MATH_3D',
        params: {
          archetype: 'custom_declarative',
          title: entry.title,
          ...(Array.isArray(baseParams.bars) ? { bars: baseParams.bars } : {}),
          ...(Array.isArray(baseParams.stepSnapshots)
            ? { stepSnapshots: baseParams.stepSnapshots }
            : {}),
          ...(typeof baseParams.expression === 'string'
            ? { expression: baseParams.expression }
            : {}),
          ...(entry.equationLines && entry.equationLines.length > 0
            ? { equationLines: entry.equationLines }
            : {}),
          summaryText: entry.summaryText,
          fullAnswerText: entry.fullAnswerText || entry.stemText,
        },
        solution: effectiveSolution,
        title: entry.title,
        stem_text: entry.stemText,
        textbook_meta: textbookMeta,
      },
      entry.stemText
    )!;
  }

  return {
    ...synthesized,
    id: fallbackBookItemId,
    title: entry.title?.trim() || synthesized.title,
    badge,
    stemText: entry.stemText?.trim() || synthesized.stemText,
    textbookMeta,
    clueText: entry.summaryText?.trim() || synthesized.clueText,
    fullAnswerText: entry.fullAnswerText?.trim() || synthesized.fullAnswerText,
    ...(entry.multimodalSpec ? { multimodalSpec: entry.multimodalSpec } : {}),
  };
}
