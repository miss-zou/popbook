/// <reference types="vite/client" />
/**
 * Bivvia 流水线特性开关（ADR-002 D13）。
 *
 * - 构建期环境变量 `VITE_BIVVIA_PIPELINE`：`v1` | `v31`，缺省或非法值一律回落 `v1`。
 * - URL 参数 `?pipeline=v1|v31` 仅在开发模式（`import.meta.env.DEV`）或显式开启
 *   `VITE_BIVVIA_PIPELINE_URL_OVERRIDE=1` 的本地预览构建中生效；生产构建默认忽略。
 * - 本阶段只提供开关读取，不接入任何业务分流。
 */

export type BivviaPipeline = 'v1' | 'v31';

export const DEFAULT_PIPELINE: BivviaPipeline = 'v1';
export const PIPELINE_VALUES: readonly BivviaPipeline[] = ['v1', 'v31'];
export const PIPELINE_ENV_KEY = 'VITE_BIVVIA_PIPELINE';
export const PIPELINE_URL_OVERRIDE_ENV_KEY = 'VITE_BIVVIA_PIPELINE_URL_OVERRIDE';
export const PIPELINE_URL_PARAM = 'pipeline';

/** 解析单个取值；非法值返回 null（由调用方决定回落）。 */
export function parsePipeline(raw: unknown): BivviaPipeline | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  return (PIPELINE_VALUES as readonly string[]).includes(v) ? (v as BivviaPipeline) : null;
}

export interface PipelineFlagSources {
  /** 构建期环境变量映射（通常为 `import.meta.env`）。 */
  env?: Readonly<Record<string, unknown>>;
  /** 当前页面查询串，如 `?pipeline=v31`。 */
  search?: string;
}

function isTruthyFlag(raw: unknown): boolean {
  if (raw === true) return true;
  if (typeof raw !== 'string') return false;
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

/** URL 覆盖是否允许：开发模式或显式本地预览开关。 */
export function isUrlOverrideAllowed(env: Readonly<Record<string, unknown>> = {}): boolean {
  return env.DEV === true || isTruthyFlag(env[PIPELINE_URL_OVERRIDE_ENV_KEY]);
}

/** 纯函数：按“URL（仅开发预览）> 环境变量 > 默认 v1”解析。 */
export function resolvePipeline(sources: PipelineFlagSources = {}): BivviaPipeline {
  const env = sources.env ?? {};
  if (sources.search && isUrlOverrideAllowed(env)) {
    const fromUrl = parsePipeline(new URLSearchParams(sources.search).get(PIPELINE_URL_PARAM));
    if (fromUrl) return fromUrl;
  }
  return parsePipeline(env[PIPELINE_ENV_KEY]) ?? DEFAULT_PIPELINE;
}

function readBuildEnv(): Readonly<Record<string, unknown>> {
  try {
    return {
      DEV: import.meta.env.DEV,
      VITE_BIVVIA_PIPELINE: import.meta.env.VITE_BIVVIA_PIPELINE,
      VITE_BIVVIA_PIPELINE_URL_OVERRIDE: import.meta.env.VITE_BIVVIA_PIPELINE_URL_OVERRIDE,
    };
  } catch {
    return {};
  }
}

/** 运行时读取当前流水线取值。 */
export function getPipeline(): BivviaPipeline {
  const search = typeof window !== 'undefined' && window.location ? window.location.search : '';
  return resolvePipeline({ env: readBuildEnv(), search });
}

export function isV31Pipeline(): boolean {
  return getPipeline() === 'v31';
}
