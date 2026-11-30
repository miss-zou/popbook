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

export type EasingMode = 'linear' | 'smooth' | 'easeOut' | 'easeInOut' | 'step';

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

/** Finds the active spoken clip at a given global timeline timestamp. */
export function findActiveClipAt(t: Timeline, timeMs: number): CompiledClip | null {
  for (const c of t.clips) {
    if (timeMs >= c.offsetMs && timeMs < c.offsetMs + c.keptMs) {
      return c;
    }
  }
  return t.clips.at(-1) ?? null;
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
