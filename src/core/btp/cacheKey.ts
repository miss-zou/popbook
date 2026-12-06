import { hasLoneSurrogate } from './btpValidator';

export interface CacheKeyParts {
  problemHash: string;
  modelVersion: string;
  promptVersion: string;
  protocolVersion: string;
  validatorVersion: string;
}

/** Ordered compact UTF-8 JSON is identical to Python's ensure_ascii=False encoding. */
export async function btpCacheKey(parts: CacheKeyParts): Promise<string> {
  const ordered: CacheKeyParts = {
    problemHash: parts.problemHash,
    modelVersion: parts.modelVersion,
    promptVersion: parts.promptVersion,
    protocolVersion: parts.protocolVersion,
    validatorVersion: parts.validatorVersion,
  };
  for (const value of Object.values(ordered))
    if (typeof value !== 'string' || !value) throw new TypeError('Cache key fields must be nonempty strings');
  // 孤立代理项：JSON.stringify 会转义成 \ud800，而 Python 编码 UTF-8 会抛错，两端统一抛异常。
  for (const value of Object.values(ordered))
    if (hasLoneSurrogate(value)) throw new TypeError('Cache key fields must not contain lone surrogates');
  const bytes = new TextEncoder().encode(JSON.stringify(ordered));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
