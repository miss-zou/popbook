/**
 * BTP V3.1 校验器（与 server/btp_schema.py 同源、错误码逐一对应）。
 *
 * 分层约定：
 * - `validateBtpBundle`：**契约形状层**。只保证结构、跨字段一致性与（可选）验签；
 *   不强制 verified/gate 通过/未过期，因此不得单独作为生产放行依据。
 * - `validateTrustedBtpBundle`：**生产放行层**。在形状层之上强制 verifiedSolution.status==='verified'、
 *   gateResults 非空且全 PASS、未过期、cue codepoint 与 cleanText 对齐，且必须提供并通过 verifySignature。
 *
 * 预检顺序：schemaVersion → 迭代式安全遍历（深度≤MAX_DEPTH、孤立代理项、非有限数字，统一
 * INVALID_FIELD_VALUE）→ 包字节上限 → 旧时钟检测 → 形状 → 语义。
 */
import schema from '../../../contracts/btp_v3_1/schema.json';
import type { BtpV31Bundle } from './btpTypes';
import { answerLeaks, answerNumberText } from './answerLeak';

export const MAX_DEPTH = 32;

export type BtpErrorCode =
  | 'UNKNOWN_SCHEMA_VERSION' | 'MIXED_RUNTIME_CLOCK' | 'PACKAGE_TOO_LARGE'
  | 'MISSING_REQUIRED_FIELD' | 'INVALID_FIELD_TYPE' | 'INVALID_FIELD_VALUE'
  | 'UNAUTHORIZED_RUNTIME' | 'INVALID_TIME_RANGE' | 'NON_MONOTONIC_TIME'
  | 'DUPLICATE_ID' | 'DUPLICATE_CUE_ID' | 'INVALID_CUE_MARKUP'
  | 'BARE_MATH_SYMBOL' | 'INVALID_DATA_BINDING' | 'ANSWER_LEAK'
  | 'HASH_MISMATCH' | 'INVALID_SIGNATURE' | 'INVALID_SCENE_TIER'
  // 仅 validateTrustedBtpBundle（生产放行层）会返回：
  | 'SOLUTION_NOT_VERIFIED' | 'GATE_NOT_PASSED' | 'ARTIFACT_EXPIRED' | 'CUE_ALIGNMENT_MISMATCH';
export type ValidationResult =
  | { valid: true; bundle: BtpV31Bundle }
  | { valid: false; errorCode: BtpErrorCode; path: string };

type JsonSchema = {
  $ref?: string; type?: string; required?: string[]; properties?: Record<string, JsonSchema>;
  additionalProperties?: boolean | JsonSchema; items?: JsonSchema; enum?: unknown[];
  const?: unknown; anyOf?: JsonSchema[]; minimum?: number; minLength?: number; pattern?: string;
};
const definitions = schema.$defs as Record<string, JsonSchema>;
const fail = (errorCode: BtpErrorCode, path: string): ValidationResult => ({ valid: false, errorCode, path });
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isType = (value: unknown, type: string) =>
  type === 'object' ? isObject(value) :
  type === 'array' ? Array.isArray(value) :
  type === 'number' ? typeof value === 'number' && Number.isFinite(value) :
  type === 'string' ? typeof value === 'string' :
  type === 'boolean' ? typeof value === 'boolean' : false;

const hasOwn = (target: object, key: string) => Object.prototype.hasOwnProperty.call(target, key);
const codepointLength = (text: string) => { let n = 0; for (const _ of text) n++; return n; };
const patternCache = new Map<string, RegExp>();
/** 整串匹配：等价于 Python re.fullmatch，`$` 不放行尾换行。 */
const fullMatch = (pattern: string, value: string) => {
  let regex = patternCache.get(pattern);
  if (!regex) patternCache.set(pattern, regex = new RegExp(`^(?:${pattern})$`));
  return regex.test(value);
};
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
export const hasLoneSurrogate = (text: string) => LONE_SURROGATE.test(text);

/** 迭代式安全遍历：深度、孤立代理项（值与键）、非有限数字、非 JSON 类型，一律 false。 */
function isWellFormedJson(input: unknown): boolean {
  const stack: Array<[unknown, number]> = [[input, 0]];
  while (stack.length) {
    const [value, depth] = stack.pop()!;
    if (typeof value === 'string') { if (LONE_SURROGATE.test(value)) return false; }
    else if (typeof value === 'number') { if (!Number.isFinite(value)) return false; }
    else if (typeof value === 'boolean' || value === null) continue;
    else if (typeof value === 'object') {
      if (depth + 1 > MAX_DEPTH) return false;
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) stack.push([value[i], depth + 1]);
      } else {
        for (const key of Object.keys(value)) {
          if (LONE_SURROGATE.test(key)) return false;
          stack.push([(value as Record<string, unknown>)[key], depth + 1]);
        }
      }
    } else return false;
  }
  return true;
}

function checkShape(value: unknown, rule: JsonSchema, path: string, depth = 0): ValidationResult | null {
  if (depth > MAX_DEPTH) return fail('INVALID_FIELD_VALUE', path);
  if (rule.$ref) return checkShape(value, definitions[rule.$ref.split('/').pop()!], path, depth);
  if (rule.anyOf) {
    return rule.anyOf.some(choice => !checkShape(value, choice, path, depth))
      ? null : fail('INVALID_FIELD_TYPE', path);
  }
  if (rule.type && !isType(value, rule.type)) return fail('INVALID_FIELD_TYPE', path);
  if (rule.const !== undefined && value !== rule.const) return fail('INVALID_FIELD_VALUE', path);
  if (rule.enum && !rule.enum.includes(value))
    return fail(path.endsWith('.requiredRuntimes[]') ? 'UNAUTHORIZED_RUNTIME' : 'INVALID_FIELD_VALUE', path);
  if (typeof value === 'number' && rule.minimum !== undefined && value < rule.minimum)
    return fail(/(?:Ms|durationMs|timeMs)$/.test(path) ? 'INVALID_TIME_RANGE' : 'INVALID_FIELD_VALUE', path);
  if (typeof value === 'string') {
    if (rule.minLength !== undefined && codepointLength(value) < rule.minLength) return fail('INVALID_FIELD_VALUE', path);
    if (rule.pattern && !fullMatch(rule.pattern, value))
      return fail(path.endsWith('.signature') ? 'INVALID_SIGNATURE' : 'INVALID_FIELD_VALUE', path);
  }
  if (Array.isArray(value) && rule.items) {
    for (let i = 0; i < value.length; i++) {
      const error = checkShape(value[i], rule.items, `${path}[]`, depth + 1);
      if (error) return error;
    }
  }
  if (isObject(value)) {
    for (const key of rule.required ?? [])
      if (!hasOwn(value, key)) return fail('MISSING_REQUIRED_FIELD', `${path}.${key}`);
    const properties = rule.properties;
    for (const key of Object.keys(value)) {
      const child = value[key];
      if (properties && hasOwn(properties, key)) {
        const error = checkShape(child, properties[key], `${path}.${key}`, depth + 1);
        if (error) return error;
      } else if (rule.additionalProperties === false) {
        return fail('INVALID_FIELD_VALUE', `${path}.${key}`);
      } else if (isObject(rule.additionalProperties)) {
        const error = checkShape(child, rule.additionalProperties, `${path}.${key}`, depth + 1);
        if (error) return error;
      }
    }
  }
  return null;
}

/** 迭代式旧时钟检测（调用前已保证深度 ≤ MAX_DEPTH）。 */
function hasLegacyClock(input: unknown): boolean {
  const stack: unknown[] = [input];
  while (stack.length) {
    const value = stack.pop();
    if (Array.isArray(value)) stack.push(...value);
    else if (isObject(value)) {
      if (value.version === 'av_v1' || value.runtimeClock === 'v1') return true;
      stack.push(...Object.values(value));
    }
  }
  return false;
}

function checkCueMarkup(text: string): { ids: string[]; clean: string; error?: BtpErrorCode } {
  const tags = /<[^>]*>/g;
  const ids: string[] = [];
  const stack: string[] = [];
  let bad = false;
  const clean = text.replace(tags, tag => {
    const open = /^<cue id="([A-Za-z][A-Za-z0-9_-]*)">$/u.exec(tag);
    const self = /^<cue id="([A-Za-z][A-Za-z0-9_-]*)"\/>$/u.exec(tag);
    if (open || self) {
      const id = (open ?? self)![1];
      ids.push(id);
      if (open) stack.push(id);
    } else if (tag === '</cue>') {
      if (!stack.pop()) bad = true;
    } else bad = true;
    return '';
  });
  if (bad || stack.length || /[<>]/u.test(clean)) return { ids, clean, error: 'INVALID_CUE_MARKUP' };
  if (/[+*/=×÷$]/u.test(clean)) return { ids, clean, error: 'BARE_MATH_SYMBOL' };
  if (new Set(ids).size !== ids.length) return { ids, clean, error: 'DUPLICATE_CUE_ID' };
  return { ids, clean };
}

function checkIntervals(items: Array<{ startMs: number; endMs: number }>, duration: number, path: string): ValidationResult | null {
  let previousEnd = 0;
  for (const item of items) {
    if (item.startMs < 0 || item.endMs < item.startMs || item.endMs > duration)
      return fail('INVALID_TIME_RANGE', path);
    if (item.startMs < previousEnd) return fail('NON_MONOTONIC_TIME', path);
    previousEnd = item.endMs;
  }
  return null;
}

export function validateBtpBundle(
  input: unknown,
  verifySignature?: (bundle: BtpV31Bundle) => boolean,
): ValidationResult {
  if (!isObject(input)) return fail('INVALID_FIELD_TYPE', '$');
  if (!hasOwn(input, 'schemaVersion')) return fail('MISSING_REQUIRED_FIELD', '$.schemaVersion');
  if (input.schemaVersion !== 'btp.v3.1') return fail('UNKNOWN_SCHEMA_VERSION', '$.schemaVersion');
  // 先做不会递归的安全遍历，再序列化/递归，超深嵌套、孤立代理项、NaN/Infinity 统一确定性拒绝。
  if (!isWellFormedJson(input)) return fail('INVALID_FIELD_VALUE', '$');
  let encoded: string;
  try {
    encoded = JSON.stringify(input);
  } catch {
    return fail('INVALID_FIELD_VALUE', '$');
  }
  if (typeof encoded !== 'string') return fail('INVALID_FIELD_VALUE', '$');
  if (new TextEncoder().encode(encoded).length > schema['x-maxBytes'])
    return fail('PACKAGE_TOO_LARGE', '$');
  if (hasLegacyClock(input)) return fail('MIXED_RUNTIME_CLOCK', '$');
  const shapeError = checkShape(input, schema as JsonSchema, '$');
  if (shapeError) return shapeError;
  const bundle = input as unknown as BtpV31Bundle;
  const { avScript, alignedAudio, compiledTimeline, verifiedSolution, sceneArtifact, approvedArtifact } = bundle;
  const { finalAnswer, stage0Warmup } = verifiedSolution;
  if (answerLeaks(
    [finalAnswer.displayText, typeof finalAnswer.value === 'string' ? finalAnswer.value : answerNumberText(finalAnswer.value),
      finalAnswer.exactFraction],
    [...stage0Warmup.knownConditions, stage0Warmup.coreQuestion, stage0Warmup.unitReminder],
  )) return fail('ANSWER_LEAK', '$.verifiedSolution.stage0Warmup');
  const cueIds = new Set<string>();
  let cleanText = '';
  const segmentIds = new Set<string>();
  for (const segment of avScript.segments) {
    if (segmentIds.has(segment.segmentId)) return fail('DUPLICATE_ID', '$.avScript.segments');
    segmentIds.add(segment.segmentId);
    const parsed = checkCueMarkup(segment.markedSpokenText);
    if (parsed.error) return fail(parsed.error, '$.avScript.segments[].markedSpokenText');
    for (const id of parsed.ids) {
      if (cueIds.has(id)) return fail('DUPLICATE_CUE_ID', '$.avScript.segments[].markedSpokenText');
      cueIds.add(id);
    }
    for (const span of segment.spans)
      if (!cueIds.has(span.cueId)) return fail('INVALID_CUE_MARKUP', '$.avScript.segments[].spans');
    cleanText += parsed.clean;
  }
  if (cleanText !== alignedAudio.cleanText) return fail('INVALID_CUE_MARKUP', '$.alignedAudio.cleanText');
  if (new Set(alignedAudio.cues.map(c => c.cueId)).size !== alignedAudio.cues.length
      || alignedAudio.cues.length !== cueIds.size
      || alignedAudio.cues.some(c => !cueIds.has(c.cueId)))
    return fail('DUPLICATE_CUE_ID', '$.alignedAudio.cues');
  const audioError = checkIntervals(alignedAudio.cues, alignedAudio.durationMs, '$.alignedAudio.cues');
  if (audioError) return audioError;
  let previousCodepointEnd = 0;
  for (const cue of alignedAudio.cues) {
    if (cue.endCodepoint < cue.startCodepoint || cue.startCodepoint < previousCodepointEnd
        || cue.endCodepoint > [...alignedAudio.cleanText].length)
      return fail('NON_MONOTONIC_TIME', '$.alignedAudio.cues');
    previousCodepointEnd = cue.endCodepoint;
  }
  if (!segmentIds.has(compiledTimeline.segmentId)) return fail('INVALID_FIELD_VALUE', '$.compiledTimeline.segmentId');
  for (const track of compiledTimeline.tracks) {
    let previous = -1;
    for (const frame of track.keyframes) {
      if (frame.timeMs > compiledTimeline.durationMs) return fail('INVALID_TIME_RANGE', '$.compiledTimeline.tracks');
      if (frame.timeMs < previous) return fail('NON_MONOTONIC_TIME', '$.compiledTimeline.tracks');
      previous = frame.timeMs;
    }
  }
  const subtitleError = checkIntervals(compiledTimeline.subtitles, compiledTimeline.durationMs, '$.compiledTimeline.subtitles');
  if (subtitleError) return subtitleError;
  let previousPause = -1;
  for (const pause of compiledTimeline.pausePointsMs) {
    if (pause > compiledTimeline.durationMs) return fail('INVALID_TIME_RANGE', '$.compiledTimeline.pausePointsMs');
    if (pause < previousPause) return fail('NON_MONOTONIC_TIME', '$.compiledTimeline.pausePointsMs');
    previousPause = pause;
  }
  for (const gate of bundle.gateResults) {
    const error = checkIntervals([gate.timeRangeMs], compiledTimeline.durationMs, '$.gateResults[].timeRangeMs');
    if (error) return error;
  }
  for (const binding of Object.values(sceneArtifact.dataBindings)) {
    const match = /^\$sol\.entities\.([A-Za-z_][A-Za-z0-9_]*)$/u.exec(binding);
    if (!match || !hasOwn(verifiedSolution.entities, match[1])
        || ['__proto__', 'constructor', 'prototype'].includes(match[1]))
      return fail('INVALID_DATA_BINDING', '$.sceneArtifact.dataBindings');
  }
  if (sceneArtifact.tier === 'tier1_ir' ? !sceneArtifact.sceneTree || !!sceneArtifact.moduleCode
      : !sceneArtifact.moduleCode || !!sceneArtifact.sceneTree)
    return fail('INVALID_SCENE_TIER', '$.sceneArtifact');
  if (approvedArtifact.sceneHash !== sceneArtifact.contentHash
      || approvedArtifact.audioHash !== alignedAudio.audioHash
      || approvedArtifact.timelineHash !== compiledTimeline.timelineHash
      || approvedArtifact.solutionHash !== verifiedSolution.solutionHash)
    return fail('HASH_MISMATCH', '$.approvedArtifact');
  // Trusted loading supplies a verifier; contract validation alone checks signature shape.
  if (verifySignature) {
    try {
      if (!verifySignature(bundle)) return fail('INVALID_SIGNATURE', '$.approvedArtifact.signature');
    } catch {
      return fail('INVALID_SIGNATURE', '$.approvedArtifact.signature');
    }
  }
  return { valid: true, bundle };
}

const OPEN_CUE = /^<cue id="([A-Za-z][A-Za-z0-9_-]*)">$/u;
const SELF_CUE = /^<cue id="([A-Za-z][A-Za-z0-9_-]*)"\/>$/u;

/** 由 markedSpokenText 计算每个 cue 在整段 cleanText 中的 [start, end) codepoint。 */
function expectedCueSpans(bundle: BtpV31Bundle): Map<string, [number, number]> {
  const spans = new Map<string, [number, number]>();
  let offset = 0;
  for (const segment of bundle.avScript.segments) {
    const text = segment.markedSpokenText;
    const open: Array<{ id: string; start: number }> = [];
    let clean = 0;
    let last = 0;
    for (const match of text.matchAll(/<[^>]*>/g)) {
      const index = match.index ?? 0;
      clean += codepointLength(text.slice(last, index));
      last = index + match[0].length;
      const self = SELF_CUE.exec(match[0]);
      const opened = OPEN_CUE.exec(match[0]);
      if (self) spans.set(self[1], [offset + clean, offset + clean]);
      else if (opened) open.push({ id: opened[1], start: offset + clean });
      else if (match[0] === '</cue>') {
        const top = open.pop();
        if (top) spans.set(top.id, [top.start, offset + clean]);
      }
    }
    clean += codepointLength(text.slice(last));
    offset += clean;
  }
  return spans;
}

/**
 * 生产放行层：在 validateBtpBundle 形状校验之上强制可信语义。
 * 必须传入 verifySignature（缺失即 fail-closed），且其返回值必须严格为 true。
 */
export function validateTrustedBtpBundle(
  input: unknown,
  verifySignature?: (bundle: BtpV31Bundle) => boolean,
  nowMs: number = Date.now(),
): ValidationResult {
  const signaturePath = '$.approvedArtifact.signature';
  if (typeof verifySignature !== 'function') return fail('INVALID_SIGNATURE', signaturePath);
  const shape = validateBtpBundle(input);
  if (!shape.valid) return shape;
  const { bundle } = shape;
  if (bundle.verifiedSolution.status !== 'verified') return fail('SOLUTION_NOT_VERIFIED', '$.verifiedSolution.status');
  if (bundle.gateResults.length === 0 || bundle.gateResults.some(gate => gate.status !== 'PASS'))
    return fail('GATE_NOT_PASSED', '$.gateResults');
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || !(bundle.approvedArtifact.expiresAtMs > nowMs))
    return fail('ARTIFACT_EXPIRED', '$.approvedArtifact.expiresAtMs');
  const expected = expectedCueSpans(bundle);
  const cues = bundle.alignedAudio.cues;
  if (expected.size !== cues.length || cues.some(cue => {
    const span = expected.get(cue.cueId);
    return !span || span[0] !== cue.startCodepoint || span[1] !== cue.endCodepoint;
  })) return fail('CUE_ALIGNMENT_MISMATCH', '$.alignedAudio.cues');
  try {
    if (verifySignature(bundle) !== true) return fail('INVALID_SIGNATURE', signaturePath);
  } catch {
    return fail('INVALID_SIGNATURE', signaturePath);
  }
  return shape;
}
