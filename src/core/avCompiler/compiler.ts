/**
 * Bivvia Audiovisual Compiler V1 — Semantic Timeline Compiler
 *
 * Upgraded from Bivvia AV Compiler V0.1 reference implementation:
 * - Strictly binds animation spans, camera moves, formulas, focus spotlights, sound effects,
 *   captions, and interactive gates to REAL TTS word/sentence timestamps (never guesses by text ratio).
 * - Pure absolute-time state evaluation `evaluate(timeline, timeMs)` so forward/reverse seeking
 *   always reconstructs exact visual state with zero execution-history dependence.
 * - Enforces production resource bounds (clips, cues, actions, channels, gates, duration, strings)
 *   to harden against untrusted AI-generated JSON payloads.
 * - Keeps 100% API compatibility with V0.1's `compile()` and `evaluate()` contract.
 */

import {
  AudioTimeTransformTable,
  resolvePrecompiledCuesWithTransformTable,
  type ResolvedOutputCue,
  type ShardTokenSlice,
} from './audio';
import type { PrecompiledCue } from './cuePrecompiler';

export type Value = number | string | boolean;
export type State = Readonly<Record<string, Value>>;

export interface Token {
  startChar: number;
  endChar: number;
  startMs: number;
  endMs: number;
  text?: string;
}

export interface AudioClip {
  id: string;
  text: string;
  durationMs: number;
  trimStartMs: number;
  trimEndMs: number;
  gapAfterMs?: number;
  /** Optional audio URL for runtime fetch + Web Audio decode */
  audioUrl?: string;
  /** Optional semantic chapter index (0..3) mapping to top 4-step teaching scaffold */
  stepIndex?: 0 | 1 | 2 | 3;
  /** Provider adapter supplies exact UTF-16 offsets in the actual spoken text. */
  tokens: Token[];
  precision: 'word' | 'sentence';
}

export interface Cue {
  id: string;
  clipId: string;
  startChar: number;
  endChar: number;
  text: string;
}

export interface Anchor {
  cue: string;
  edge: 'start' | 'end';
  offsetMs?: number;
}

export type EasingMode = 'linear' | 'smooth' | 'easeOut' | 'easeInOut' | 'easeOutBack' | 'step';

export interface Action {
  id: string;
  channel: string;
  from: Anchor;
  to: Anchor;
  value: Value;
  easing?: EasingMode;
}

export interface Gate {
  id: string;
  at: Anchor;
  prompt?: string;
  skipLabel?: string;
}

export interface Plan {
  clips: AudioClip[];
  cues: Cue[];
  initial: State;
  actions: Action[];
  gates?: Gate[];
}

export interface CompiledClip extends AudioClip {
  offsetMs: number;
  keptMs: number;
}

export interface CueTime {
  startMs: number;
  endMs: number;
  precision: AudioClip['precision'];
}

export interface Span {
  id: string;
  channel: string;
  startMs: number;
  endMs: number;
  from: Value;
  to: Value;
  easing: EasingMode;
}

export interface CompiledGate {
  id: string;
  timeMs: number;
  prompt?: string;
  skipLabel?: string;
}

export interface Timeline {
  clips: CompiledClip[];
  cues: Record<string, CueTime>;
  initial: State;
  spans: Span[];
  gates: CompiledGate[];
  durationMs: number;
}

/** Production DoS / resource limits for untrusted AI-generated plans */
export const COMPILER_LIMITS = {
  MAX_CLIPS: 32,
  MAX_CUES: 256,
  MAX_ACTIONS: 512,
  MAX_CHANNELS: 64,
  MAX_GATES: 16,
  MAX_DURATION_MS: 600_000,
  MAX_STRING_VALUE_LEN: 512,
} as const;

const VALID_EASINGS: ReadonlySet<string> = new Set(['linear', 'smooth', 'easeOut', 'easeInOut', 'step']);
const V31_VALID_EASINGS: ReadonlySet<string> = new Set([
  'linear',
  'smooth',
  'easeOut',
  'easeInOut',
  'easeOutBack',
  'step',
]);

function check(ok: unknown, msg: string): asserts ok {
  if (!ok) throw new Error(msg);
}

function unique<T>(items: T[], key: (v: T) => string, what: string): void {
  const seen = new Set<string>();
  for (const v of items) {
    const k = key(v);
    check(k && !seen.has(k), `duplicate/empty ${what}: ${k}`);
    seen.add(k);
  }
}

function finite(n: number): boolean {
  return typeof n === 'number' && Number.isFinite(n);
}

function validValue(v: unknown): v is Value {
  if (typeof v === 'boolean') return true;
  if (typeof v === 'number') return finite(v);
  if (typeof v === 'string') return v.length <= COMPILER_LIMITS.MAX_STRING_VALUE_LEN;
  return false;
}

export function compile(plan: Plan): Timeline {
  check(plan && typeof plan === 'object', 'plan must be an object');
  check(Array.isArray(plan.clips) && plan.clips.length > 0, 'no audio clips');
  check(plan.clips.length <= COMPILER_LIMITS.MAX_CLIPS, `too many clips (max ${COMPILER_LIMITS.MAX_CLIPS})`);
  check(Array.isArray(plan.cues) && plan.cues.length <= COMPILER_LIMITS.MAX_CUES, `too many cues (max ${COMPILER_LIMITS.MAX_CUES})`);
  check(Array.isArray(plan.actions) && plan.actions.length <= COMPILER_LIMITS.MAX_ACTIONS, `too many actions (max ${COMPILER_LIMITS.MAX_ACTIONS})`);
  check((plan.gates ?? []).length <= COMPILER_LIMITS.MAX_GATES, `too many gates (max ${COMPILER_LIMITS.MAX_GATES})`);

  unique(plan.clips, (c) => c.id, 'clip');
  unique(plan.cues, (c) => c.id, 'cue');
  unique(plan.actions, (a) => a.id, 'action');
  unique(plan.gates ?? [], (g) => g.id, 'gate');

  let cursor = 0;
  const clips: CompiledClip[] = plan.clips.map((c) => {
    const gap = c.gapAfterMs ?? 0;
    check(
      [c.durationMs, c.trimStartMs, c.trimEndMs, gap].every(finite) &&
        c.trimStartMs >= 0 &&
        c.trimEndMs > c.trimStartMs &&
        c.trimEndMs <= c.durationMs &&
        gap >= 0,
      `bad clip bounds: ${c.id}`
    );
    check(c.precision === 'word' || c.precision === 'sentence', `bad precision: ${c.id}`);
    let lastChar = 0;
    let lastMs = 0;
    for (const t of c.tokens) {
      check(
        Number.isInteger(t.startChar) &&
          Number.isInteger(t.endChar) &&
          t.startChar >= lastChar &&
          t.endChar > t.startChar &&
          t.endChar <= c.text.length &&
          finite(t.startMs) &&
          finite(t.endMs) &&
          t.startMs >= lastMs &&
          t.endMs > t.startMs &&
          t.endMs <= c.durationMs,
        `invalid/overlapping timestamp: ${c.id}`
      );
      lastChar = t.endChar;
      lastMs = t.endMs;
    }
    const keptMs = c.trimEndMs - c.trimStartMs;
    const result: CompiledClip = { ...c, offsetMs: cursor, keptMs };
    cursor += keptMs + gap;
    return result;
  });

  check(cursor <= COMPILER_LIMITS.MAX_DURATION_MS, `timeline exceeds max duration ${COMPILER_LIMITS.MAX_DURATION_MS}ms`);

  const cues: Record<string, CueTime> = Object.create(null);
  for (const q of plan.cues) {
    const c = clips.find((clip) => clip.id === q.clipId);
    check(c, `unknown clip ${q.clipId}`);
    check(
      Number.isInteger(q.startChar) &&
        Number.isInteger(q.endChar) &&
        q.startChar >= 0 &&
        q.endChar > q.startChar &&
        q.endChar <= c.text.length &&
        c.text.slice(q.startChar, q.endChar) === q.text,
      `cue text/offset mismatch: ${q.id}`
    );
    const tokens = c.tokens.filter((t) => t.startChar >= q.startChar && t.endChar <= q.endChar);
    const first = tokens[0];
    const last = tokens.at(-1);
    check(
      first && last && first.startChar === q.startChar && last.endChar === q.endChar,
      `no exact timestamp boundary for ${q.id}; do not guess`
    );
    // Interior gaps may only be whitespace/punctuation, never unaligned spoken characters.
    for (let i = 1; i < tokens.length; i += 1) {
      const prev = tokens[i - 1]!;
      const next = tokens[i]!;
      check(/^[\s\p{P}]*$/u.test(c.text.slice(prev.endChar, next.startChar)), `unaligned text inside ${q.id}`);
    }
    check(first.startMs >= c.trimStartMs && last.endMs <= c.trimEndMs, `trim cuts speech: ${q.id}`);
    cues[q.id] = {
      startMs: c.offsetMs + first.startMs - c.trimStartMs,
      endMs: c.offsetMs + last.endMs - c.trimStartMs,
      precision: c.precision,
    };
  }

  const resolve = (a: Anchor): number => {
    const c = cues[a.cue];
    check(c, `unknown cue ${a.cue}`);
    check(a.edge === 'start' || a.edge === 'end', 'bad anchor edge');
    const t = (a.edge === 'start' ? c.startMs : c.endMs) + (a.offsetMs ?? 0);
    check(finite(t) && t >= 0 && t <= cursor, `anchor outside timeline: ${a.cue}`);
    return t;
  };

  const initialEntries = Object.entries(plan.initial ?? {});
  check(initialEntries.length <= COMPILER_LIMITS.MAX_CHANNELS, `too many channels (max ${COMPILER_LIMITS.MAX_CHANNELS})`);
  const initial = Object.assign(Object.create(null), plan.initial) as Record<string, Value>;
  for (const [k, v] of Object.entries(initial)) {
    check(validValue(v), `invalid initial state ${k}`);
  }

  const spans: Span[] = [];
  const channelGroups = new Map<string, Action[]>();
  for (const a of plan.actions) {
    check(Object.hasOwn(initial, a.channel), `unknown channel ${a.channel}`);
    check(validValue(a.value), `invalid action value ${a.id}`);
    const list = channelGroups.get(a.channel) ?? [];
    list.push(a);
    channelGroups.set(a.channel, list);
  }

  for (const [channel, actions] of channelGroups) {
    let previousEnd = -1;
    let value: Value = initial[channel]!;
    const resolvedActions = actions
      .map((a) => ({ ...a, startMs: resolve(a.from), endMs: resolve(a.to) }))
      .sort((a, b) => a.startMs - b.startMs);

    for (const a of resolvedActions) {
      const easing: EasingMode = a.easing ?? (typeof value === 'number' && typeof a.value === 'number' ? 'smooth' : 'step');
      check(
        VALID_EASINGS.has(easing) && a.endMs >= a.startMs && a.startMs >= previousEnd,
        `overlapping/invalid span ${a.id}`
      );
      check(
        easing === 'step' || (typeof value === 'number' && typeof a.value === 'number' && a.endMs > a.startMs),
        `interpolation requires numeric values and positive duration: ${a.id}`
      );
      spans.push({
        id: a.id,
        channel,
        startMs: a.startMs,
        endMs: a.endMs,
        from: value,
        to: a.value,
        easing,
      });
      previousEnd = a.endMs;
      value = a.value;
    }
  }

  const gates: CompiledGate[] = (plan.gates ?? [])
    .map((g) => ({
      id: g.id,
      timeMs: resolve(g.at),
      ...(g.prompt ? { prompt: g.prompt } : {}),
      ...(g.skipLabel ? { skipLabel: g.skipLabel } : {}),
    }))
    .sort((a, b) => a.timeMs - b.timeMs);

  for (let i = 0; i < gates.length; i += 1) {
    check(
      gates[i]!.timeMs < cursor && (i === 0 || gates[i]!.timeMs > gates[i - 1]!.timeMs),
      'gates must be distinct and before end'
    );
  }

  return { clips, cues, initial, spans, gates, durationMs: cursor };
}

function applyEasing(p: number, easing: EasingMode): number {
  if (easing === 'smooth') return p * p * (3 - 2 * p);
  if (easing === 'easeOut') return 1 - (1 - p) * (1 - p) * (1 - p);
  if (easing === 'easeInOut') return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
  if (easing === 'easeOutBack') {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
  }
  return p;
}

/** Pure absolute-time evaluation: seeking never relies on past events. Step switches at start. */
export function evaluate(t: Timeline, timeMs: number): State {
  check(finite(timeMs), 'invalid playback time');
  const now = Math.max(0, Math.min(t.durationMs, timeMs));
  const state = Object.assign(Object.create(null), t.initial) as Record<string, Value>;

  for (const s of t.spans) {
    if (now < s.startMs) continue;
    if (s.easing === 'step' || now >= s.endMs) {
      state[s.channel] = s.to;
      continue;
    }
    const rawP = (now - s.startMs) / (s.endMs - s.startMs);
    const p = applyEasing(rawP, s.easing);
    state[s.channel] = (s.from as number) + ((s.to as number) - (s.from as number)) * p;
  }

  return state;
}

/**
 * Finds the active spoken clip at a given global timeline timestamp.
 *
 * L-010 fix: returns `null` for `timeMs < 0`, non-finite timestamps, inter-segment `gapAfterMs`
 * pauses, and post-timeline timestamps — NEVER falling back to `t.clips.at(-1)` during gaps
 * (which previously flashed the final chapter/subtitle/consolidation quiz mid-lesson).
 * At exact `timeMs === t.durationMs`, returns the final clip only if it ends right at `t.durationMs`
 * with zero trailing gap.
 */
export function findActiveClipAt(t: Timeline, timeMs: number): CompiledClip | null {
  if (!finite(timeMs) || timeMs < 0 || t.clips.length === 0) return null;
  for (const c of t.clips) {
    if (timeMs >= c.offsetMs && timeMs < c.offsetMs + c.keptMs) {
      return c;
    }
  }
  const last = t.clips.at(-1)!;
  if (timeMs === t.durationMs && last.offsetMs + last.keptMs === t.durationMs) {
    return last;
  }
  return null;
}

/**
 * Deterministically resolves a Chinese phrase onto exact UTF-16 token boundaries inside
 * provider `spokenText`. Refuses partial-token matches (never guesses by character length).
 */
export function resolveCuePhraseOnTokens(
  clipId: string,
  cueId: string,
  spokenText: string,
  tokens: Token[],
  phrase: string,
  occurrence = 0
): Cue {
  const cleanPhrase = phrase.replace(/[\s\p{P}]/gu, '');
  check(cleanPhrase.length > 0, `empty cue phrase for ${cueId}`);

  const contentTokens: Token[] = [];
  const normChars: Array<{ ch: string; tokIdx: number }> = [];
  for (const tok of tokens) {
    const raw = spokenText.slice(tok.startChar, tok.endChar);
    const stripped = raw.replace(/[\s\p{P}]/gu, '');
    if (!stripped) continue;
    const tokIdx = contentTokens.length;
    contentTokens.push(tok);
    for (const ch of stripped) {
      normChars.push({ ch, tokIdx });
    }
  }

  const normStr = normChars.map((x) => x.ch).join('');
  const matches: Array<[number, number]> = [];
  let searchFrom = 0;
  while (true) {
    const idx = normStr.indexOf(cleanPhrase, searchFrom);
    if (idx === -1) break;
    const endIdx = idx + cleanPhrase.length;
    const firstTokIdx = normChars[idx]!.tokIdx;
    const lastTokIdx = normChars[endIdx - 1]!.tokIdx;
    const atTokStart = idx === 0 || normChars[idx - 1]!.tokIdx !== firstTokIdx;
    const atTokEnd = endIdx === normChars.length || normChars[endIdx]!.tokIdx !== lastTokIdx;
    if (atTokStart && atTokEnd) {
      const sc = contentTokens[firstTokIdx]!.startChar;
      const ec = contentTokens[lastTokIdx]!.endChar;
      matches.push([sc, ec]);
    }
    searchFrom = idx + 1;
  }

  check(
    matches.length > 0,
    `phrase "${phrase}" has no exact token boundary in clip ${clipId} ("${spokenText}")`
  );
  const picked = matches[Math.min(Math.max(0, occurrence), matches.length - 1)]!;
  return {
    id: cueId,
    clipId,
    startChar: picked[0],
    endChar: picked[1],
    text: spokenText.slice(picked[0], picked[1]),
  };
}

/* ============================================================================
 * BTP V3.1 Semantic Constraint Solver & AudioTimeTransformTable Integration
 * (DEVELOPMENT_SPEC.md 5.1 Step 3–4, ADR-002 D4/D5)
 * ============================================================================ */

export type SemanticCompileErrorCode =
  | 'INVALID_ANCHOR_SYNTAX'
  | 'UNKNOWN_CUE'
  | 'ANCHOR_OUT_OF_BOUNDS'
  | 'NEGATIVE_SPAN_DURATION'
  | 'MIN_DURATION_INSUFFICIENT'
  | 'CHANNEL_CONFLICT'
  | 'INVALID_INTERPOLATION'
  | 'RESOURCE_LIMIT_EXCEEDED';

export class SemanticCompileError extends Error {
  readonly code: SemanticCompileErrorCode;
  constructor(code: SemanticCompileErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'SemanticCompileError';
    this.code = code;
  }
}

/** Supports string expressions like `"c_lift.start - 80ms"`, `"c_two.end + 120ms"`, `"segment.end"` or `Anchor`. */
export type SemanticAnchorSpec = string | Anchor;

export interface SemanticActionV31 {
  id: string;
  channel: string;
  from: SemanticAnchorSpec;
  to: SemanticAnchorSpec;
  value: Value;
  easing?: EasingMode;
  /** Minimum observation duration (ms); inserts controlled pedagogical pause or rejects, NEVER speeds up animation. */
  minDurationMs?: number;
}

export interface SemanticGateV31 {
  id: string;
  at: SemanticAnchorSpec;
  prompt?: string;
  skipLabel?: string;
}

export interface RawShardCueInput {
  cueId: string;
  shardIndex: number;
  rawStartMs: number;
  rawEndMs: number;
  startCodepoint: number;
  endCodepoint: number;
}

export interface SemanticPlanV31 {
  segmentId: string;
  transformTable: AudioTimeTransformTable;
  /** Option A: precompiled `<cue>` codepoint anchors + per-shard provider tokens. */
  precompiled?: {
    cleanText: string;
    cues: readonly PrecompiledCue[];
    shardSlices: readonly ShardTokenSlice[];
  };
  /** Option B: shard-local raw timestamps per cue (mapped via `transformTable`). */
  rawShardCues?: readonly RawShardCueInput[];
  initial: State;
  actions: readonly SemanticActionV31[];
  gates?: readonly SemanticGateV31[];
  displaySubtitles?: string;
  subtitles?: ReadonlyArray<{ text: string; from?: SemanticAnchorSpec; to?: SemanticAnchorSpec }>;
  transitionMode?: 'continuous' | 'clean_stage';
  /** Policy when `(to - from) < minDurationMs`: `'insert_pause'` (default) adds controlled end-of-shard pause; `'reject'` throws `MIN_DURATION_INSUFFICIENT`. */
  insufficientDurationPolicy?: 'insert_pause' | 'reject';
  compilerVersion?: string;
}

export interface BtpCompiledTimelineV31 {
  segmentId: string;
  durationMs: number;
  tracks: Array<{ channel: string; keyframes: Array<{ timeMs: number; value: number | string; easing: string }> }>;
  entrySnapshot: Record<string, unknown>;
  exitSnapshot: Record<string, unknown>;
  transitionMode: 'continuous' | 'clean_stage';
  subtitles: Array<{ text: string; startMs: number; endMs: number }>;
  pausePointsMs: number[];
  compilerVersion: string;
  timelineHash: string;
}

export interface SemanticCompileResultV31 {
  compiledTimeline: BtpCompiledTimelineV31;
  runtimeTimeline: Timeline;
  transformTable: AudioTimeTransformTable;
  resolvedCues: ResolvedOutputCue[];
  insertedPauseByShard: Record<number, number>;
}

const ANCHOR_EXPR_RE = /^([A-Za-z_][A-Za-z0-9_-]*)\.(start|end)(?:\s*([+-])\s*(\d+(?:\.\d+)?)\s*(?:ms)?)?$/;

export function parseSemanticAnchor(spec: SemanticAnchorSpec): Anchor {
  if (typeof spec === 'object' && spec !== null) {
    if (
      typeof spec.cue !== 'string' ||
      !spec.cue ||
      (spec.edge !== 'start' && spec.edge !== 'end') ||
      (spec.offsetMs !== undefined && !finite(spec.offsetMs))
    ) {
      throw new SemanticCompileError('INVALID_ANCHOR_SYNTAX', `invalid anchor object ${JSON.stringify(spec)}`);
    }
    return { cue: spec.cue, edge: spec.edge, ...(spec.offsetMs !== undefined ? { offsetMs: spec.offsetMs } : {}) };
  }
  if (typeof spec !== 'string') {
    throw new SemanticCompileError('INVALID_ANCHOR_SYNTAX', `anchor must be string or object`);
  }
  const m = ANCHOR_EXPR_RE.exec(spec.trim());
  if (!m) {
    throw new SemanticCompileError('INVALID_ANCHOR_SYNTAX', `cannot parse semantic anchor ${JSON.stringify(spec)}`);
  }
  const cue = m[1]!;
  const edge = m[2] as 'start' | 'end';
  const sign = m[3];
  const mag = m[4] !== undefined ? Number(m[4]) : 0;
  const offsetMs = sign === '-' ? -mag : mag;
  return offsetMs !== 0 ? { cue, edge, offsetMs } : { cue, edge };
}

/** Browser-safe FIPS 180-4 SHA-256 hex digest (zero Node-only imports; keeps main bundle lean). */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256HexUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLenHi = Math.floor((bytes.length * 8) / 0x100000000);
  const bitLenLo = (bytes.length * 8) >>> 0;
  const paddedLen = (((bytes.length + 9 + 63) >> 6) << 6);
  const buf = new Uint8Array(paddedLen);
  buf.set(bytes);
  buf[bytes.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(paddedLen - 8, bitLenHi, false);
  dv.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const x = w[i - 15]!;
      const y = w[i - 2]!;
      const s0 = (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) >>> 0;
      const s1 = (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)) >>> 0;
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i += 1) {
      const S1 = (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = (((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map((v) => v.toString(16).padStart(8, '0')).join('');
}

function serializeKeyframesValue(v: Value): number | string {
  return typeof v === 'boolean' ? (v ? 1 : 0) : v;
}

export function compileV31SemanticTimeline(plan: SemanticPlanV31): SemanticCompileResultV31 {
  if (!plan || typeof plan !== 'object' || !plan.segmentId) {
    throw new SemanticCompileError('RESOURCE_LIMIT_EXCEEDED', 'segmentId is required');
  }
  if (
    plan.actions.length > COMPILER_LIMITS.MAX_ACTIONS ||
    (plan.gates?.length ?? 0) > COMPILER_LIMITS.MAX_GATES ||
    Object.keys(plan.initial ?? {}).length > COMPILER_LIMITS.MAX_CHANNELS
  ) {
    throw new SemanticCompileError('RESOURCE_LIMIT_EXCEEDED', 'plan exceeds V3.1 compiler resource limits');
  }
  if (!plan.precompiled && !plan.rawShardCues) {
    throw new SemanticCompileError('UNKNOWN_CUE', 'either precompiled or rawShardCues must be supplied');
  }

  const policy = plan.insufficientDurationPolicy ?? 'insert_pause';
  const resolveCuesForTable = (table: AudioTimeTransformTable): {
    list: ResolvedOutputCue[];
    byId: Map<string, { startMs: number; endMs: number; shardIndex: number }>;
  } => {
    const byId = new Map<string, { startMs: number; endMs: number; shardIndex: number }>();
    let list: ResolvedOutputCue[];
    if (plan.precompiled) {
      list = resolvePrecompiledCuesWithTransformTable(
        plan.precompiled.cleanText,
        plan.precompiled.cues,
        plan.precompiled.shardSlices,
        table
      );
      for (const rc of list) {
        const loc = table.outputToLocal(rc.endMs);
        byId.set(rc.cueId, {
          startMs: rc.startMs,
          endMs: rc.endMs,
          shardIndex: loc ? loc.shardIndex : table.shards.length - 1,
        });
      }
    } else {
      list = [];
      for (const q of plan.rawShardCues!) {
        if (byId.has(q.cueId)) {
          throw new SemanticCompileError('CHANNEL_CONFLICT', `duplicate cueId ${q.cueId}`);
        }
        const startMs = table.localToOutput(q.shardIndex, q.rawStartMs);
        const endMs = table.localToOutput(q.shardIndex, q.rawEndMs);
        if (endMs < startMs) {
          throw new SemanticCompileError('NEGATIVE_SPAN_DURATION', `cue ${q.cueId} endMs < startMs`);
        }
        list.push({
          cueId: q.cueId,
          startMs,
          endMs,
          startCodepoint: q.startCodepoint,
          endCodepoint: q.endCodepoint,
        });
        byId.set(q.cueId, { startMs, endMs, shardIndex: q.shardIndex });
      }
    }
    return { list, byId };
  };

  const resolveAnchorWith = (
    spec: SemanticAnchorSpec,
    byId: Map<string, { startMs: number; endMs: number; shardIndex: number }>,
    totalMs: number
  ): { timeMs: number; shardIndex: number } => {
    const a = parseSemanticAnchor(spec);
    if (a.cue === 'segment') {
      const base = a.edge === 'start' ? 0 : totalMs;
      const t = base + (a.offsetMs ?? 0);
      if (!finite(t) || t < 0 || t > totalMs) {
        throw new SemanticCompileError('ANCHOR_OUT_OF_BOUNDS', `anchor ${JSON.stringify(spec)} outside [0, ${totalMs}]`);
      }
      return { timeMs: t, shardIndex: a.edge === 'start' ? 0 : Math.max(0, plan.transformTable.shards.length - 1) };
    }
    const found = byId.get(a.cue);
    if (!found) {
      throw new SemanticCompileError('UNKNOWN_CUE', `unknown cue ${a.cue}`);
    }
    const t = (a.edge === 'start' ? found.startMs : found.endMs) + (a.offsetMs ?? 0);
    if (!finite(t) || t < 0 || t > totalMs) {
      throw new SemanticCompileError('ANCHOR_OUT_OF_BOUNDS', `anchor ${a.cue}.${a.edge} (${t}ms) outside [0, ${totalMs}]`);
    }
    return { timeMs: t, shardIndex: found.shardIndex };
  };

  // Pass 1: evaluate observation windows against initial transformTable
  let workingTable = plan.transformTable;
  let { list: resolvedCues, byId } = resolveCuesForTable(workingTable);
  const extraPauseByShard = new Map<number, number>();

  for (const act of plan.actions) {
    const fromRes = resolveAnchorWith(act.from, byId, workingTable.totalDurationMs);
    const toRes = resolveAnchorWith(act.to, byId, workingTable.totalDurationMs);
    if (toRes.timeMs < fromRes.timeMs) {
      throw new SemanticCompileError(
        'NEGATIVE_SPAN_DURATION',
        `action ${act.id} resolves to negative duration (${fromRes.timeMs}ms -> ${toRes.timeMs}ms)`
      );
    }
    if (act.minDurationMs !== undefined) {
      if (!finite(act.minDurationMs) || act.minDurationMs < 0) {
        throw new SemanticCompileError('NEGATIVE_SPAN_DURATION', `invalid minDurationMs on ${act.id}`);
      }
      const actualDur = toRes.timeMs - fromRes.timeMs;
      if (actualDur < act.minDurationMs) {
        if (policy === 'reject') {
          throw new SemanticCompileError(
            'MIN_DURATION_INSUFFICIENT',
            `action ${act.id} duration ${actualDur}ms < minDurationMs ${act.minDurationMs}ms`
          );
        }
        const neededEndMs = fromRes.timeMs + act.minDurationMs;
        const targetShard = workingTable.shards[toRes.shardIndex]!;
        const shardWindowEnd = targetShard.concatOffsetMs + targetShard.keptMs + targetShard.pauseAfterMs;
        if (neededEndMs > shardWindowEnd) {
          const extra = neededEndMs - shardWindowEnd;
          extraPauseByShard.set(targetShard.index, Math.max(extraPauseByShard.get(targetShard.index) ?? 0, extra));
        }
      }
    }
  }

  // Pass 2: if controlled pedagogical pause windows were needed, rebuild immutable transformTable once
  const insertedPauseRecord: Record<number, number> = {};
  if (extraPauseByShard.size > 0) {
    for (const [idx, ms] of extraPauseByShard) {
      insertedPauseRecord[idx] = ms;
    }
    workingTable = workingTable.withExtendedPauses(extraPauseByShard);
    const updated = resolveCuesForTable(workingTable);
    resolvedCues = updated.list;
    byId = updated.byId;
  }

  if (workingTable.totalDurationMs > COMPILER_LIMITS.MAX_DURATION_MS) {
    throw new SemanticCompileError('RESOURCE_LIMIT_EXCEEDED', 'timeline exceeds max duration');
  }

  const initial = Object.assign(Object.create(null), plan.initial) as Record<string, Value>;
  for (const [k, v] of Object.entries(initial)) {
    if (!validValue(v)) {
      throw new SemanticCompileError('INVALID_INTERPOLATION', `invalid initial value for ${k}`);
    }
  }

  unique([...plan.actions], (a) => a.id, 'action');
  unique([...(plan.gates ?? [])], (g) => g.id, 'gate');

  const channelGroups = new Map<string, SemanticActionV31[]>();
  for (const a of plan.actions) {
    if (!Object.prototype.hasOwnProperty.call(initial, a.channel)) {
      throw new SemanticCompileError('CHANNEL_CONFLICT', `unknown channel ${a.channel}`);
    }
    if (!validValue(a.value)) {
      throw new SemanticCompileError('INVALID_INTERPOLATION', `invalid action value on ${a.id}`);
    }
    const list = channelGroups.get(a.channel) ?? [];
    list.push(a);
    channelGroups.set(a.channel, list);
  }

  const spans: Span[] = [];
  const tracks: BtpCompiledTimelineV31['tracks'] = [];
  const exitSnapshot: Record<string, unknown> = { ...initial };

  for (const [channel, actions] of channelGroups) {
    let previousEnd = -1;
    let value: Value = initial[channel]!;
    const resolved = actions
      .map((a) => {
        const s = resolveAnchorWith(a.from, byId, workingTable.totalDurationMs).timeMs;
        const rawE = resolveAnchorWith(a.to, byId, workingTable.totalDurationMs).timeMs;
        if (rawE < s) {
          throw new SemanticCompileError('NEGATIVE_SPAN_DURATION', `action ${a.id} has endMs < startMs`);
        }
        const e = a.minDurationMs !== undefined ? Math.max(rawE, s + a.minDurationMs) : rawE;
        if (e > workingTable.totalDurationMs) {
          throw new SemanticCompileError('ANCHOR_OUT_OF_BOUNDS', `action ${a.id} exceeds timeline duration`);
        }
        return { ...a, startMs: s, endMs: e };
      })
      .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

    const keyframes: Array<{ timeMs: number; value: number | string; easing: string }> = [];
    for (const a of resolved) {
      const easing: EasingMode = a.easing ?? (typeof value === 'number' && typeof a.value === 'number' ? 'smooth' : 'step');
      if (!V31_VALID_EASINGS.has(easing) || a.startMs < previousEnd) {
        throw new SemanticCompileError('CHANNEL_CONFLICT', `overlapping or invalid span ${a.id} on channel ${channel}`);
      }
      if (easing !== 'step' && (typeof value !== 'number' || typeof a.value !== 'number' || a.endMs <= a.startMs)) {
        throw new SemanticCompileError(
          'INVALID_INTERPOLATION',
          `interpolation requires numeric values and positive duration on ${a.id}`
        );
      }
      spans.push({
        id: a.id,
        channel,
        startMs: a.startMs,
        endMs: a.endMs,
        from: value,
        to: a.value,
        easing,
      });
      if (keyframes.length === 0 || keyframes[keyframes.length - 1]!.timeMs < a.startMs) {
        keyframes.push({ timeMs: a.startMs, value: serializeKeyframesValue(value), easing: 'linear' });
      }
      keyframes.push({ timeMs: a.endMs, value: serializeKeyframesValue(a.value), easing });
      previousEnd = a.endMs;
      value = a.value;
    }
    tracks.push({ channel, keyframes });
    exitSnapshot[channel] = value;
  }

  const gates: CompiledGate[] = (plan.gates ?? [])
    .map((g) => ({
      id: g.id,
      timeMs: resolveAnchorWith(g.at, byId, workingTable.totalDurationMs).timeMs,
      ...(g.prompt ? { prompt: g.prompt } : {}),
      ...(g.skipLabel ? { skipLabel: g.skipLabel } : {}),
    }))
    .sort((a, b) => a.timeMs - b.timeMs);

  for (let i = 0; i < gates.length; i += 1) {
    if (gates[i]!.timeMs >= workingTable.totalDurationMs || (i > 0 && gates[i]!.timeMs <= gates[i - 1]!.timeMs)) {
      throw new SemanticCompileError('ANCHOR_OUT_OF_BOUNDS', 'gates must be distinct and strictly before segment end');
    }
  }

  const subtitles: Array<{ text: string; startMs: number; endMs: number }> = plan.subtitles
    ? plan.subtitles.map((sub) => {
        const s = sub.from ? resolveAnchorWith(sub.from, byId, workingTable.totalDurationMs).timeMs : 0;
        const e = sub.to ? resolveAnchorWith(sub.to, byId, workingTable.totalDurationMs).timeMs : workingTable.totalDurationMs;
        if (!sub.text.trim() || e < s) {
          throw new SemanticCompileError('NEGATIVE_SPAN_DURATION', 'invalid subtitle range');
        }
        return { text: sub.text, startMs: s, endMs: e };
      })
    : plan.displaySubtitles && plan.displaySubtitles.trim()
      ? [{ text: plan.displaySubtitles, startMs: 0, endMs: workingTable.totalDurationMs }]
      : [];

  const compilerVersion = plan.compilerVersion ?? 'btp-av-v3.1.0';
  const transitionMode = plan.transitionMode ?? 'continuous';
  const pausePointsMs = gates.map((g) => g.timeMs);

  const hashPayload = JSON.stringify({
    segmentId: plan.segmentId,
    durationMs: workingTable.totalDurationMs,
    tracks,
    entrySnapshot: { ...initial },
    exitSnapshot,
    transitionMode,
    subtitles,
    pausePointsMs,
    compilerVersion,
  });
  const timelineHash = sha256HexUtf8(hashPayload);

  const compiledTimeline: BtpCompiledTimelineV31 = {
    segmentId: plan.segmentId,
    durationMs: workingTable.totalDurationMs,
    tracks,
    entrySnapshot: { ...initial },
    exitSnapshot,
    transitionMode,
    subtitles,
    pausePointsMs,
    compilerVersion,
    timelineHash,
  };

  const cueMap: Record<string, CueTime> = Object.create(null);
  for (const rc of resolvedCues) {
    cueMap[rc.cueId] = { startMs: rc.startMs, endMs: rc.endMs, precision: 'word' };
  }

  const runtimeClips: CompiledClip[] = workingTable.shards.map((s, idx) => ({
    id: s.shardId,
    text: plan.precompiled?.shardSlices[idx]?.text ?? '',
    durationMs: s.rawDurationMs,
    trimStartMs: s.keepStartMs,
    trimEndMs: s.keepEndMs,
    gapAfterMs: s.pauseAfterMs,
    offsetMs: s.concatOffsetMs,
    keptMs: s.keptMs,
    tokens: [...(plan.precompiled?.shardSlices[idx]?.tokens ?? [])],
    precision: 'word',
  }));

  const runtimeTimeline: Timeline = {
    clips: runtimeClips,
    cues: cueMap,
    initial,
    spans,
    gates,
    durationMs: workingTable.totalDurationMs,
  };

  return {
    compiledTimeline,
    runtimeTimeline,
    transformTable: workingTable,
    resolvedCues,
    insertedPauseByShard: insertedPauseRecord,
  };
}
