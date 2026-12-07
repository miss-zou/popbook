/**
 * $sol.entities.* 单源真理数据绑定解析器
 * 保证场景图形参数、已知条件胶囊与分步算式全部由同一份已验证数学实体字典派生，杜绝硬编码不一致。
 */

export type SolScalarValue = string | number | boolean;
export type SolEntityValue =
  | SolScalarValue
  | readonly SolScalarValue[]
  | readonly (readonly SolScalarValue[])[];

export interface SolTruthBag {
  entities: Record<string, SolEntityValue>;
  cond?: Record<string, string>;
  steps?: Record<string, string>;
}

export class SolBindingError extends Error {
  readonly refPath: string;

  constructor(refPath: string, detail: string) {
    super(`[SolBindingError] "${refPath}": ${detail}`);
    this.name = 'SolBindingError';
    this.refPath = refPath;
  }
}

const EXACT_SOL_REF_RE = /^\$sol\.([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)$/;
const INLINE_SOL_REF_RE = /\$sol\.([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)+)/g;

export function hasSolReference(value: unknown): boolean {
  if (typeof value === 'string') {
    INLINE_SOL_REF_RE.lastIndex = 0;
    return INLINE_SOL_REF_RE.test(value);
  }
  if (Array.isArray(value)) {
    return value.some((item) => hasSolReference(item));
  }
  if (value !== null && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).some((v) => hasSolReference(v));
  }
  return false;
}

export function extractSolReferences(payload: unknown): string[] {
  const found = new Set<string>();

  function walk(node: unknown): void {
    if (typeof node === 'string') {
      const matches = node.matchAll(INLINE_SOL_REF_RE);
      for (const m of matches) {
        found.add(`$sol.${m[1]}`);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (node !== null && typeof node === 'object') {
      for (const val of Object.values(node as Record<string, unknown>)) {
        walk(val);
      }
    }
  }

  walk(payload);
  return Array.from(found);
}

export function resolveSolPath(bag: SolTruthBag, refPath: string): SolEntityValue {
  const trimmed = refPath.trim();
  const exact = trimmed.match(EXACT_SOL_REF_RE);
  if (!exact) {
    throw new SolBindingError(refPath, '非法绑定语法，必须形如 $sol.entities.<fieldName>');
  }

  const segments = exact[1].split('.');
  let current: unknown = bag;

  for (const seg of segments) {
    if (current === null || current === undefined) {
      throw new SolBindingError(refPath, `路径段 "${seg}" 的上级对象为空`);
    }
    if (Array.isArray(current)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        throw new SolBindingError(refPath, `数组下标 "${seg}" 越界 (长度 ${current.length})`);
      }
      current = current[idx];
    } else if (typeof current === 'object') {
      const rec = current as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(rec, seg)) {
        throw new SolBindingError(refPath, `字段 "${seg}" 在 $sol 单源字典中未定义`);
      }
      current = rec[seg];
    } else {
      throw new SolBindingError(refPath, `无法在标量值上继续读取子属性 "${seg}"`);
    }
  }

  if (current === undefined || current === null) {
    throw new SolBindingError(refPath, '解析结果为空值');
  }
  if (typeof current === 'number' && !Number.isFinite(current)) {
    throw new SolBindingError(refPath, '解析结果为非有限数值 (NaN/Infinity)');
  }

  return current as SolEntityValue;
}

export function resolveSolNumber(bag: SolTruthBag, input: number | string): number {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      throw new SolBindingError(String(input), '输入数值不是有限实数');
    }
    return input;
  }
  const val = resolveSolPath(bag, input);
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val;
  }
  if (typeof val === 'string' && val.trim() !== '') {
    const trimmed = val.trim();
    const fracMatch = trimmed.match(/^(-?\d+)\s*\/\s*([1-9]\d*)$/);
    if (fracMatch) {
      const parsed = Number(fracMatch[1]) / Number(fracMatch[2]);
      if (Number.isFinite(parsed)) return parsed;
    }
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) return parsed;
  }
  throw new SolBindingError(input, `期望解析为数值，实际得到 ${typeof val} (${String(val)})`);
}

export function resolveSolString(bag: SolTruthBag, template: string): string {
  const exact = template.trim().match(EXACT_SOL_REF_RE);
  if (exact && template === template.trim()) {
    const val = resolveSolPath(bag, template);
    return Array.isArray(val) ? val.join(', ') : String(val);
  }

  return template.replace(INLINE_SOL_REF_RE, (fullMatch) => {
    const resolved = resolveSolPath(bag, fullMatch);
    if (Array.isArray(resolved)) {
      return resolved.map((x) => (Array.isArray(x) ? x.join(',') : String(x))).join(',');
    }
    return String(resolved);
  });
}

export function resolveSolPayload<T>(bag: SolTruthBag, payload: T): T {
  function transform(node: unknown): unknown {
    if (typeof node === 'string') {
      if (EXACT_SOL_REF_RE.test(node.trim()) && node === node.trim()) {
        return resolveSolPath(bag, node);
      }
      INLINE_SOL_REF_RE.lastIndex = 0;
      if (INLINE_SOL_REF_RE.test(node)) {
        return resolveSolString(bag, node);
      }
      return node;
    }
    if (Array.isArray(node)) {
      return node.map((item) => transform(item));
    }
    if (node !== null && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        out[k] = transform(v);
      }
      return out;
    }
    return node;
  }

  return transform(payload) as T;
}

export interface DirectorJsonValidationResult {
  valid: boolean;
  refs: string[];
  entityRefs: string[];
  resolved: unknown;
  errors: string[];
}

export function validateDirectorJsonAgainstSol(
  directorJsonText: string,
  bag: SolTruthBag
): DirectorJsonValidationResult {
  const errors: string[] = [];
  let parsed: unknown = null;

  try {
    parsed = JSON.parse(directorJsonText);
  } catch (err) {
    return {
      valid: false,
      refs: [],
      entityRefs: [],
      resolved: null,
      errors: [`JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`],
    };
  }

  const refs = extractSolReferences(parsed);
  const entityRefs = refs.filter((r) => r.startsWith('$sol.entities.'));
  if (entityRefs.length === 0) {
    errors.push('导演 JSON 未包含任何 $sol.entities.* 单源实体引用');
  }

  let resolved: unknown = null;
  try {
    resolved = resolveSolPayload(bag, parsed);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }

  return {
    valid: errors.length === 0,
    refs,
    entityRefs,
    resolved,
    errors,
  };
}
