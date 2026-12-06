import type { AvCompiledLessonSpec, VersionedLessonSpec } from '../avCompiler/avLessonTypes';
import { validateBtpBundle, type ValidationResult } from './btpValidator';

export type LoadResult = { valid: true; lesson: VersionedLessonSpec } | Extract<ValidationResult, { valid: false }>;

/** Keeps historical V1 data intact and never attaches a V3.1 clock. */
export function loadVersionedLesson(input: unknown): LoadResult {
  if (typeof input === 'object' && input !== null && !Array.isArray(input)
      && (input as Record<string, unknown>).version === 'av_v1') {
    const record = input as Record<string, unknown>;
    if ('schemaVersion' in record || 'runtimeClock' in record)
      return { valid: false, errorCode: 'MIXED_RUNTIME_CLOCK', path: '$' };
    if (!record.plan || typeof record.plan !== 'object' || !Array.isArray((record.plan as Record<string, unknown>).clips))
      return { valid: false, errorCode: 'MISSING_REQUIRED_FIELD', path: '$.plan.clips' };
    return { valid: true, lesson: { kind: 'v1_legacy', runtimeClock: 'v1', v1Spec: input as AvCompiledLessonSpec } };
  }
  // 带顶层 version 但不是 av_v1（如 av_v2/AV_V1）：未知历史版本，fail-closed。
  if (typeof input === 'object' && input !== null && !Array.isArray(input)
      && Object.prototype.hasOwnProperty.call(input, 'version'))
    return { valid: false, errorCode: 'UNKNOWN_SCHEMA_VERSION', path: '$.version' };
  const result = validateBtpBundle(input);
  return result.valid
    ? { valid: true, lesson: { kind: 'btp_v3_1', runtimeClock: 'v31', bundle: result.bundle } }
    : result;
}
