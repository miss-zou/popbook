/**
 * G4-Lite 线上极速几何盒审计器（说明书第 10.1 节，预算 `< 80 ms`）。
 *
 * 基于宿主可信 `inspectSceneGraph(timeMs)` 输出的 `SceneGraphSnapshot`，
 * 在首帧、末帧、每个 `cue` 起止点与互动停顿点做纯数学几何审计：
 * - `EMPTY_CANVAS` / `LAST_FRAME_BLANK`（拦截 `u06` 末帧空白丢图）
 * - `PLACEHOLDER_TEXT`（拦截 `u04` 残留 `TODO` / `undefined` / `NaN` / 占位词）
 * - `FONT_TOO_SMALL`（拦截 `< 12px` 字号）
 * - `OUT_OF_VIEWPORT`（拦截越出安全视口）
 * - `TEXT_COLLISION`（拦截 `u05` 文本/算式/胶囊重叠）
 * - `LABEL_OCCLUDED`（拦截 `u07` / `u08` 标签被图形遮挡）
 * - `GRAPHIC_OVERLAP`（拦截非预期图形互压）
 * - `G4_LITE_BUDGET_EXCEEDED`（预算超 `80 ms` 显式告警）
 */

import type {
  G4LiteFinding,
  G4LiteReport,
  SceneGraphElement,
  SceneGraphSnapshot,
} from './types';

export const DEFAULT_G4_LITE_BUDGET_MS = 80;
export const MIN_READABLE_FONT_PX = 12;

const PLACEHOLDER_RE =
  /\b(?:TODO|TBD|FIXME|XXX|undefined|NaN)\b|(?:\{\{[^}]*\}\})|审题标题|占位符|待填写/i;

const TEXT_LIKE_ROLES = new Set(['label', 'pill', 'formula', 'zoneBadge', 'gate']);

export interface EvaluateG4LiteOptions {
  /** 课程总时长（ms），用于自动纳入首帧 `0` 与末帧 `durationMs`。 */
  durationMs: number;
  /** 额外必查采样点（如 `cue` 起止毫秒、互动门禁毫秒）。 */
  cueAndGateTimesMs?: readonly number[];
  /** 耗时预算（默认 `80 ms`）。 */
  budgetMs?: number;
  /** 快速审计最大采样点数（默认 8；始终保留首/中/末并均匀覆盖关键 cue）。 */
  maxSampleTimes?: number;
  /** AABB 碰撞容差（默认 `1.5 px`）。 */
  overlapTolerancePx?: number;
  /** 视口越界容差（默认 `1.5 px`）。 */
  viewportTolerancePx?: number;
  /** 可注入高精度时钟（便于单测验证预算超时分支）。 */
  nowMs?: () => number;
}

function defaultNowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function shouldIgnorePair(a: SceneGraphElement, b: SceneGraphElement): boolean {
  if (a.ignoreCollisionWith && a.ignoreCollisionWith.includes(b.id)) return true;
  if (b.ignoreCollisionWith && b.ignoreCollisionWith.includes(a.id)) return true;
  return false;
}

/** 构造去重升序关键帧采样表：首帧 + cue/gate 点 + 中点 + 末帧。 */
export function buildG4LiteSampleTimes(
  durationMs: number,
  extraTimesMs: readonly number[] = []
): number[] {
  const safeDur = Math.max(0, Math.round(durationMs));
  const points = new Set<number>([0, Math.round(safeDur / 2), safeDur]);
  for (const t of extraTimesMs) {
    if (typeof t === 'number' && Number.isFinite(t)) {
      const clamped = Math.max(0, Math.min(safeDur, Math.round(t)));
      points.add(clamped);
    }
  }
  return Array.from(points).sort((a, b) => a - b);
}

/** 对单个时间点的 `SceneGraphSnapshot` 执行几何与文本健康检查。 */
export function auditSnapshotGeometry(
  snapshot: SceneGraphSnapshot,
  isLastFrame: boolean,
  overlapTol = 1.5,
  viewportTol = 1.5
): G4LiteFinding[] {
  const findings: G4LiteFinding[] = [];
  const t = snapshot.timeMs;
  const cw = snapshot.canvas.width;
  const ch = snapshot.canvas.height;

  const visible = snapshot.elements.filter((el) => el.visible && el.opacity > 0.02);

  if (visible.length === 0) {
    findings.push({
      code: isLastFrame ? 'LAST_FRAME_BLANK' : 'EMPTY_CANVAS',
      timeMs: t,
      elementIds: [],
      detail: isLastFrame
        ? `末帧 (${t}ms) 没有任何可见图元`
        : `采样帧 (${t}ms) 画布为空`,
    });
    return findings;
  }

  if (isLastFrame) {
    const hasCoreContent = visible.some(
      (el) => el.role === 'graphic' || el.role === 'formula' || el.role === 'gate'
    );
    if (!hasCoreContent) {
      findings.push({
        code: 'LAST_FRAME_BLANK',
        timeMs: t,
        elementIds: visible.map((v) => v.id),
        detail: `末帧 (${t}ms) 缺少主图形或收敛算式图元`,
      });
    }
  }

  for (const el of visible) {
    // 1. 占位符残留检查（根治 u04）
    if (el.text && PLACEHOLDER_RE.test(el.text)) {
      findings.push({
        code: 'PLACEHOLDER_TEXT',
        timeMs: t,
        elementIds: [el.id],
        detail: `元素 "${el.id}" 含未替换占位符或异常字面量: "${el.text}"`,
      });
    }

    // 2. 最小可读字号检查（>= 12px）
    if (el.fontPx !== null && el.text.trim().length > 0 && el.fontPx < MIN_READABLE_FONT_PX) {
      findings.push({
        code: 'FONT_TOO_SMALL',
        timeMs: t,
        elementIds: [el.id],
        detail: `元素 "${el.id}" 字号 ${el.fontPx}px 低于最小可读红线 ${MIN_READABLE_FONT_PX}px`,
      });
    }

    // 3. 视口越界检查
    if (
      !Number.isFinite(el.x) ||
      !Number.isFinite(el.y) ||
      !Number.isFinite(el.w) ||
      !Number.isFinite(el.h) ||
      el.w < 0 ||
      el.h < 0 ||
      el.x < -viewportTol ||
      el.y < -viewportTol ||
      el.x + el.w > cw + viewportTol ||
      el.y + el.h > ch + viewportTol
    ) {
      findings.push({
        code: 'OUT_OF_VIEWPORT',
        timeMs: t,
        elementIds: [el.id],
        detail: `元素 "${el.id}" (${el.x},${el.y},${el.w}×${el.h}) 超出视口 (0,0,${cw}×${ch})`,
      });
    }
  }

  // 4. 两两 AABB 碰撞与遮挡审计（根治 u05 / u07 / u08）
  for (let i = 0; i < visible.length; i++) {
    const a = visible[i];
    for (let j = i + 1; j < visible.length; j++) {
      const b = visible[j];
      if (shouldIgnorePair(a, b)) continue;

      const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (overlapX <= overlapTol || overlapY <= overlapTol) continue;

      const aIsText = TEXT_LIKE_ROLES.has(a.role);
      const bIsText = TEXT_LIKE_ROLES.has(b.role);

      if (aIsText && bIsText) {
        findings.push({
          code: 'TEXT_COLLISION',
          timeMs: t,
          elementIds: [a.id, b.id],
          detail: `文本/标签重叠 "${a.id}" 与 "${b.id}" (overlap ${overlapX.toFixed(1)}×${overlapY.toFixed(1)}px)`,
        });
      } else if (aIsText !== bIsText) {
        const textEl = aIsText ? a : b;
        const graphicEl = aIsText ? b : a;
        // 无论是图形压住文字还是文字压在图形上（未显式声明白名单），均判为遮挡缺陷
        findings.push({
          code: 'LABEL_OCCLUDED',
          timeMs: t,
          elementIds: [textEl.id, graphicEl.id],
          detail: `标签 "${textEl.id}" 与图形 "${graphicEl.id}" 发生遮挡叠压 (zIndex ${textEl.zIndex} vs ${graphicEl.zIndex})`,
        });
      } else {
        findings.push({
          code: 'GRAPHIC_OVERLAP',
          timeMs: t,
          elementIds: [a.id, b.id],
          detail: `图形元素 "${a.id}" 与 "${b.id}" 非预期碰撞 (overlap ${overlapX.toFixed(1)}×${overlapY.toFixed(1)}px)`,
        });
      }
    }
  }

  return findings;
}

/**
 * 执行 G4-Lite 线上极速几何审计（默认预算 `80 ms`）：
 * - 零发现且未超预算 -> `PASS`
 * - 空画布 / 末帧空白 / 占位符 / 自省异常 -> `REJECT`
 * - 局部越界 / 碰撞 / 遮挡 / 字号偏小 -> `REPAIR`（可交由确定性 0-Token 布局自愈重排）
 */
export function evaluateG4Lite(
  inspectAt: (timeMs: number) => SceneGraphSnapshot,
  options: EvaluateG4LiteOptions
): G4LiteReport {
  const now = options.nowMs ?? defaultNowMs;
  const budgetMs = options.budgetMs ?? DEFAULT_G4_LITE_BUDGET_MS;
  const overlapTol = options.overlapTolerancePx ?? 1.5;
  const viewportTol = options.viewportTolerancePx ?? 1.5;

  const startMs = now();
  const allSampleTimes = buildG4LiteSampleTimes(options.durationMs, options.cueAndGateTimesMs);
  const maxSamples = Math.max(5, Math.floor(options.maxSampleTimes ?? 8));
  const sampleTimesMs = allSampleTimes.length > maxSamples
    ? Array.from({ length: maxSamples }, (_, index) => allSampleTimes[
      Math.round(index * (allSampleTimes.length - 1) / (maxSamples - 1))
    ])
    : allSampleTimes;
  const findings: G4LiteFinding[] = [];
  const lastTimeMs = sampleTimesMs[sampleTimesMs.length - 1] ?? 0;

  for (const t of sampleTimesMs) {
    let snapshot: SceneGraphSnapshot;
    try {
      snapshot = inspectAt(t);
    } catch (err) {
      findings.push({
        code: 'INSPECT_FAILED',
        timeMs: t,
        elementIds: [],
        detail: `inspectSceneGraph(${t}) 失败: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }
    const frameFindings = auditSnapshotGeometry(
      snapshot,
      t === lastTimeMs,
      overlapTol,
      viewportTol
    );
    for (const f of frameFindings) {
      findings.push(f);
    }
  }

  const elapsedMs = Math.max(0, Number((now() - startMs).toFixed(3)));
  const withinBudget = elapsedMs <= budgetMs;
  if (!withinBudget) {
    findings.push({
      code: 'G4_LITE_BUDGET_EXCEEDED',
      timeMs: lastTimeMs,
      elementIds: [],
      detail: `G4-Lite 耗时 ${elapsedMs}ms 超出预算 ${budgetMs}ms`,
    });
  }

  if (findings.length === 0) {
    return {
      status: 'PASS',
      findings,
      sampleTimesMs,
      elapsedMs,
      budgetMs,
      withinBudget: true,
    };
  }

  const hardRejectCodes = new Set([
    'EMPTY_CANVAS',
    'LAST_FRAME_BLANK',
    'PLACEHOLDER_TEXT',
    'INSPECT_FAILED',
  ]);
  const hasHardReject = findings.some((f) => hardRejectCodes.has(f.code));

  return {
    status: hasHardReject ? 'REJECT' : 'REPAIR',
    findings,
    sampleTimesMs,
    elapsedMs,
    budgetMs,
    withinBudget,
  };
}
