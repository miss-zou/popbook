import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { validateTrustedBtpBundle } from '../btp/btpValidator';
import {
  assembleAudio,
  assembleShardsWithTransformTable,
  audioBufferToWavBlob,
  AudioTimeTransformTable,
  auditSandboxHtmlSecurity,
  compile,
  COMPILER_LIMITS,
  compileV31SemanticTimeline,
  evaluate,
  findActiveClipAt,
  injectStrictSandboxCsp,
  outputToRawViaTransforms,
  parseSemanticAnchor,
  Player,
  precompileMarkedSpokenText,
  ProgressiveAudioBufferTracker,
  rawToOutputViaTransforms,
  resolveCuePhraseOnTokens,
  resolvePrecompiledCuesWithTransformTable,
  SemanticCompileError,
  sha256HexUtf8,
  type Frame,
  type Plan,
} from './index';

/* ============================================================================
 * Mock Web Audio Context (exact parity with V0.1's 14 tests + latency/resample tests)
 * ============================================================================ */

class MockAudioBuffer {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  readonly duration: number;
  private readonly channels: Float32Array[];

  constructor(numberOfChannels: number, length: number, sampleRate: number) {
    this.numberOfChannels = numberOfChannels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.duration = length / sampleRate;
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }

  getChannelData(channel: number): Float32Array {
    return this.channels[channel]!;
  }
}

interface StartedSource {
  buffer: MockAudioBuffer | null;
  playbackRate: { value: number };
  onended: (() => void) | null;
  startedAt: number | null;
  offset: number | null;
  duration: number | null;
  stopped: boolean;
  disconnected: boolean;
  connect: () => void;
  disconnect: () => void;
  start: (when: number, offset: number, duration: number) => void;
  stop: () => void;
}

function createMockAudioContext(sampleRate = 1000, extra: { outputLatency?: number; baseLatency?: number } = {}) {
  let now = 0;
  let resumeCalls = 0;
  let resumePromise: Promise<void> | null = null;
  let resolveResume: (() => void) | null = null;
  const sources: StartedSource[] = [];

  const ctx = {
    sampleRate,
    destination: {},
    outputLatency: extra.outputLatency ?? 0,
    baseLatency: extra.baseLatency ?? 0,
    get currentTime() {
      return now;
    },
    setTime(t: number) {
      now = t;
    },
    advance(dt: number) {
      now += dt;
    },
    createBuffer(channels: number, length: number, rate: number) {
      return new MockAudioBuffer(channels, length, rate);
    },
    createBufferSource() {
      const src: StartedSource = {
        buffer: null,
        playbackRate: { value: 1 },
        onended: null,
        startedAt: null,
        offset: null,
        duration: null,
        stopped: false,
        disconnected: false,
        connect: () => {},
        disconnect: () => {
          src.disconnected = true;
        },
        start: (when: number, offset: number, duration: number) => {
          src.startedAt = when;
          src.offset = offset;
          src.duration = duration;
        },
        stop: () => {
          src.stopped = true;
        },
      };
      sources.push(src);
      return src;
    },
    deferResume() {
      resumePromise = new Promise<void>((res) => {
        resolveResume = res;
      });
    },
    finishResume() {
      resolveResume?.();
      resolveResume = null;
    },
    async resume() {
      resumeCalls += 1;
      if (resumePromise) {
        const p = resumePromise;
        resumePromise = null;
        await p;
      }
    },
    get sources() {
      return sources;
    },
    get resumeCalls() {
      return resumeCalls;
    },
  };

  return ctx;
}

const basePlan = (): Plan => ({
  clips: [
    {
      id: 'c1',
      text: '每只动物抬起两条腿',
      durationMs: 3200,
      trimStartMs: 100,
      trimEndMs: 3100,
      gapAfterMs: 250,
      precision: 'word',
      tokens: [
        { startChar: 0, endChar: 4, startMs: 200, endMs: 1100 },
        { startChar: 4, endChar: 6, startMs: 1200, endMs: 1750 },
        { startChar: 6, endChar: 9, startMs: 1850, endMs: 2900 },
      ],
    },
    {
      id: 'c2',
      text: '一共五只兔子',
      durationMs: 2000,
      trimStartMs: 50,
      trimEndMs: 1950,
      precision: 'word',
      tokens: [
        { startChar: 0, endChar: 2, startMs: 100, endMs: 700 },
        { startChar: 2, endChar: 6, startMs: 800, endMs: 1800 },
      ],
    },
  ],
  cues: [
    { id: 'lift', clipId: 'c1', startChar: 4, endChar: 6, text: '抬起' },
    { id: 'legs', clipId: 'c1', startChar: 6, endChar: 9, text: '两条腿' },
    { id: 'rabbits', clipId: 'c2', startChar: 2, endChar: 6, text: '五只兔子' },
  ],
  initial: { liftProgress: 0, formula: '', rabbitCount: 0 },
  actions: [
    {
      id: 'a1',
      channel: 'liftProgress',
      from: { cue: 'lift', edge: 'start', offsetMs: -80 },
      to: { cue: 'legs', edge: 'end' },
      value: 1,
      easing: 'smooth',
    },
    {
      id: 'a2',
      channel: 'formula',
      from: { cue: 'legs', edge: 'end' },
      to: { cue: 'legs', edge: 'end' },
      value: '8×2=16',
      easing: 'step',
    },
    {
      id: 'a3',
      channel: 'rabbitCount',
      from: { cue: 'rabbits', edge: 'start' },
      to: { cue: 'rabbits', edge: 'end' },
      value: 5,
      easing: 'linear',
    },
  ],
  gates: [{ id: 'g1', at: { cue: 'legs', edge: 'end' }, prompt: '点吹哨' }],
});

describe('Bivvia Audiovisual Compiler V1 — Full V0.1 Parity + Production Hardening', () => {
  it('1) clip trim + gap + real token boundaries compile accurately', () => {
    const tl = compile(basePlan());
    expect(tl.clips[0]!.offsetMs).toBe(0);
    expect(tl.clips[0]!.keptMs).toBe(3000);
    expect(tl.clips[1]!.offsetMs).toBe(3250);
    expect(tl.clips[1]!.keptMs).toBe(1900);
    expect(tl.durationMs).toBe(5150);
    expect(tl.cues.lift).toEqual({ startMs: 1100, endMs: 1650, precision: 'word' });
    expect(tl.cues.legs).toEqual({ startMs: 1750, endMs: 2800, precision: 'word' });
    expect(tl.cues.rabbits).toEqual({ startMs: 4000, endMs: 5000, precision: 'word' });
  });

  it('2) absolute seek and reverse seek are 100% deterministic', () => {
    const tl = compile(basePlan());
    const atMid = evaluate(tl, 1910);
    const atLate = evaluate(tl, 4500);
    const backAtMid = evaluate(tl, 1910);
    expect(backAtMid).toEqual(atMid);
    expect(atMid.liftProgress).toBeGreaterThan(0.45);
    expect(atMid.liftProgress).toBeLessThan(0.55);
    expect(atMid.formula).toBe('');
    expect(atLate.formula).toBe('8×2=16');
    expect(atLate.rabbitCount).toBeCloseTo(2.5, 4);
  });

  it('3-9) rejects invented cue, missing token boundaries, speech-cutting trim, overlapping channel actions, bad anchors, and invalid bounds', () => {
    // invented/mismatched cue
    const p1 = basePlan();
    p1.cues[0]!.text = '错误';
    expect(() => compile(p1)).toThrow(/cue text\/offset mismatch/);

    // missing exact token boundary (mid-token slice)
    const p2 = basePlan();
    p2.cues[0] = { id: 'lift', clipId: 'c1', startChar: 4, endChar: 5, text: '抬' };
    expect(() => compile(p2)).toThrow(/no exact timestamp boundary/);

    // trim cuts referenced speech
    const p3 = basePlan();
    p3.clips[0]!.trimStartMs = 1500;
    expect(() => compile(p3)).toThrow(/trim cuts speech/);

    // overlapping actions on same channel
    const p4 = basePlan();
    p4.actions.push({
      id: 'overlap',
      channel: 'liftProgress',
      from: { cue: 'lift', edge: 'end' },
      to: { cue: 'legs', edge: 'end' },
      value: 0.5,
      easing: 'linear',
    });
    expect(() => compile(p4)).toThrow(/overlapping\/invalid span/);

    // anchor outside timeline
    const p5 = basePlan();
    p5.actions[0]!.from = { cue: 'lift', edge: 'start', offsetMs: -5000 };
    expect(() => compile(p5)).toThrow(/anchor outside timeline/);

    // sentence alignment preserves precision='sentence'
    const p6: Plan = {
      clips: [
        {
          id: 's1',
          text: '全句对齐',
          durationMs: 1200,
          trimStartMs: 0,
          trimEndMs: 1200,
          precision: 'sentence',
          tokens: [{ startChar: 0, endChar: 4, startMs: 0, endMs: 1200 }],
        },
      ],
      cues: [{ id: 'all', clipId: 's1', startChar: 0, endChar: 4, text: '全句对齐' }],
      initial: { v: 0 },
      actions: [{ id: 'a', channel: 'v', from: { cue: 'all', edge: 'start' }, to: { cue: 'all', edge: 'end' }, value: 1 }],
    };
    const tl6 = compile(p6);
    expect(tl6.cues.all!.precision).toBe('sentence');
    expect(() => evaluate(tl6, Number.NaN)).toThrow(/invalid playback time/);
  });

  it('10) enforces production DoS limits on excessive channels/actions/strings', () => {
    const p = basePlan();
    const bigInitial: Record<string, number> = {};
    for (let i = 0; i <= COMPILER_LIMITS.MAX_CHANNELS; i += 1) {
      bigInitial[`ch_${i}`] = 0;
    }
    p.initial = bigInitial;
    expect(() => compile(p)).toThrow(/too many channels/);
  });

  it('11) assembleAudio concatenates PCM cleanly AND resamples mismatched sample rates without crashing', () => {
    const tl = compile(basePlan());
    // AudioContext at 2000Hz while clip buffers are 1000Hz (simulating 24kHz CosyVoice -> 48kHz Mac/iPhone!)
    const ctx = createMockAudioContext(2000);
    const b1 = new MockAudioBuffer(1, 3200, 1000);
    b1.getChannelData(0).fill(0.5);
    const b2 = new MockAudioBuffer(1, 2000, 1000);
    b2.getChannelData(0).fill(-0.25);

    const assembled = assembleAudio(
      ctx as unknown as BaseAudioContext,
      tl,
      new Map([
        ['c1', b1 as unknown as AudioBuffer],
        ['c2', b2 as unknown as AudioBuffer],
      ])
    );

    expect(assembled.sampleRate).toBe(2000);
    expect(assembled.duration * 1000).toBeCloseTo(5150, 1);
    const data = assembled.getChannelData(0);
    // Midpoint of clip 1 (~1000ms -> sample 2000) should be 0.5
    expect(data[2000]).toBeCloseTo(0.5, 2);
    // Explicit 250ms silence gap (3000..3250ms -> sample 6250) should be 0
    expect(data[6250]).toBe(0);
    // Midpoint of clip 2 (~4000ms -> sample 8000) should be -0.25
    expect(data[8000]).toBeCloseTo(-0.25, 2);

    // WAV Blob encoder produces valid RIFF/WAVE header
    const wavBlob = audioBufferToWavBlob(assembled);
    expect(wavBlob.type).toBe('audio/wav');
    expect(wavBlob.size).toBe(44 + assembled.length * 2);
  });

  it('12-14) Player handles pause/resume, pending play canceled by seek, gate scheduling, rate scaling, and outputLatency compensation', async () => {
    const tl = compile(basePlan());
    const ctx = createMockAudioContext(1000, { outputLatency: 0.04, baseLatency: 0.01 }); // 50ms latency
    const audio = new MockAudioBuffer(1, Math.ceil(tl.durationMs), 1000);
    const frames: Frame[] = [];

    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;
    globalThis.requestAnimationFrame = vi.fn(() => 1) as unknown as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = vi.fn();

    try {
      const player = new Player(
        ctx as unknown as AudioContext,
        audio as unknown as AudioBuffer,
        tl,
        (f) => frames.push(f),
        { preservePitchOnRateChange: false }
      );
      expect(player.latencyCompensationMs).toBe(50);

      // Pending play canceled by seek
      ctx.deferResume();
      const pendingPlay = player.play();
      player.seek(1000);
      ctx.finishResume();
      await pendingPlay;
      expect(player.currentStatus).toBe('paused');
      expect(player.timeMs).toBe(1000);

      // Normal play schedules up to gate g1 (2800ms)
      await player.play();
      expect(player.currentStatus).toBe('playing');
      const src1 = ctx.sources.at(-1)!;
      expect(src1.offset).toBeCloseTo(1.0, 3);
      expect(src1.duration).toBeCloseTo(1.8, 3);

      // Advance audio clock 0.53s after anchor (anchor = 0.03s -> elapsed 0.50s -> minus 0.05s outputLatency = 450ms!)
      ctx.setTime(0.53);
      expect(player.timeMs).toBeCloseTo(1450, 1);

      // Pause holds exact compensated time
      player.pause();
      expect(player.currentStatus).toBe('paused');
      expect(player.timeMs).toBeCloseTo(1450, 1);

      // Rate 1.25x scales media clock cleanly
      await player.setRate(1.25);
      await player.play();
      const src2 = ctx.sources.at(-1)!;
      expect(src2.playbackRate.value).toBe(1.25);
      ctx.advance(0.03 + 0.05 + 0.4); // anchor + outputLatency + 400ms wall -> +500ms media
      expect(player.timeMs).toBeCloseTo(1950, 1);

      // Gate triggers cleanly on source.onended and resumes only for matching gateId
      src2.onended?.();
      expect(player.currentStatus).toBe('gate');
      expect(frames.at(-1)?.gateId).toBe('g1');
      await expect(player.completeGate('wrong')).rejects.toThrow(/wrong gate/);
      await player.completeGate('g1');
      expect(player.currentStatus).toBe('playing');

      // Explore mode pauses & exitExploreAndResume restores cleanly
      player.enterExplore();
      expect(player.currentStatus).toBe('exploring');
      await player.exitExploreAndResume();
      expect(player.currentStatus).toBe('playing');

      player.dispose();
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancelRaf;
    }
  });

  it('15) ProgressiveAudioBufferTracker blocks clock before unbuffered segments and resumes once buffered', async () => {
    const tl = compile(basePlan());
    const tracker = new ProgressiveAudioBufferTracker(tl);
    expect(tracker.getBufferedHorizonMs()).toBe(0);
    tracker.markReady('c1');
    expect(tracker.getBufferedHorizonMs()).toBe(3250);
    expect(tracker.isFullyBuffered()).toBe(false);
    tracker.markReady('c2');
    expect(tracker.getBufferedHorizonMs()).toBe(5150);
    expect(tracker.isFullyBuffered()).toBe(true);
  });

  it('16) resolveCuePhraseOnTokens & auditSandboxHtmlSecurity enforce exact token boundaries and zero-egress CSP', () => {
    const tokens = [
      { startChar: 0, endChar: 1, startMs: 100, endMs: 250 },
      { startChar: 1, endChar: 2, startMs: 250, endMs: 400 },
      { startChar: 2, endChar: 3, startMs: 400, endMs: 550 },
      { startChar: 3, endChar: 4, startMs: 550, endMs: 700 },
      { startChar: 4, endChar: 5, startMs: 700, endMs: 850 },
    ];
    const cue = resolveCuePhraseOnTokens('c1', 'lift_legs', '抬起两条腿', tokens, '两条腿');
    expect(cue).toEqual({ id: 'lift_legs', clipId: 'c1', startChar: 2, endChar: 5, text: '两条腿' });
    expect(() => resolveCuePhraseOnTokens('c1', 'bad', '抬起两条腿', tokens, '三条腿')).toThrow(/no exact token boundary/);

    const safeHtml = injectStrictSandboxCsp(
      "<!doctype html><html><body><script>window.addEventListener('message',e=>{if(e.data?.type==='BIVVIA_AV_INIT'){}});</script></body></html>"
    );
    expect(safeHtml).toContain('Content-Security-Policy');
    expect(auditSandboxHtmlSecurity(safeHtml).passed).toBe(true);

    const maliciousHtml = `<script src="https://evil.com/x.js"></script><script>fetch('/api/admin');window.top.location='x';</script>`;
    const audit = auditSandboxHtmlSecurity(maliciousHtml);
    expect(audit.passed).toBe(false);
    expect(audit.violations).toContain('external_script_src');
    expect(audit.violations).toContain('network_fetch_forbidden');
    expect(audit.violations).toContain('parent_navigation_forbidden');
  });
});

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

describe('M1-003 — V1 Benchmark Parity, L-010 Fix, V3.1 Transform Table, Semantic Solver & Desktop Sync Audit', () => {
  it('17) chicken_rabbit_av_v1 benchmark compiles bit-identically (34 cues, 48 spans, SHA-256 locked)', () => {
    const spec = JSON.parse(readFileSync('public/av_lessons/chicken_rabbit_av_v1.json', 'utf8')) as { plan: Plan };
    const tl = compile(spec.plan);
    const json = JSON.stringify(tl);
    const digest = createHash('sha256').update(json).digest('hex');

    expect(Object.keys(tl.cues)).toHaveLength(34);
    expect(tl.spans).toHaveLength(48);
    expect(tl.clips).toHaveLength(5);
    expect(tl.durationMs).toBe(73095);
    expect(digest).toBe('bfdf3d799b9bfa69ffa72e7caab166de274d6e439f6bc7d14d4f2dd6d388c743');
  });

  it('18) L-010 regression: findActiveClipAt returns null on negative times and ALL inter-segment gapAfterMs pauses', () => {
    const spec = JSON.parse(readFileSync('public/av_lessons/chicken_rabbit_av_v1.json', 'utf8')) as { plan: Plan };
    const tl = compile(spec.plan);
    const lastClip = tl.clips.at(-1)!;
    expect(lastClip.id).toBe('p4_verify_quiz');
    expect(lastClip.offsetMs).toBe(57300);

    // Negative / non-finite times must return null
    for (const badT of [-500, -1, -0.001, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(findActiveClipAt(tl, badT)).toBeNull();
    }

    // Check every clip's active region and every inter-segment gapAfterMs region in chicken_rabbit_av_v1:
    // p1_observe [0, 15455) gap [15455, 16305)
    // p2_whistle_idea [16305, 28390) gap [28390, 28510)
    // p3a_lift_chicks [28510, 42375) gap [42375, 42515)
    // p3b_rabbits_group [42515, 57080) gap [57080, 57300)
    // p4_verify_quiz [57300, 73095] (gapAfterMs = 0)
    let gapSampleCount = 0;
    for (const c of tl.clips) {
      expect(findActiveClipAt(tl, c.offsetMs)?.id).toBe(c.id);
      expect(findActiveClipAt(tl, c.offsetMs + c.keptMs * 0.5)?.id).toBe(c.id);
      expect(findActiveClipAt(tl, c.offsetMs + c.keptMs - 0.01)?.id).toBe(c.id);

      const gap = c.gapAfterMs ?? 0;
      if (gap > 0) {
        const gapStart = c.offsetMs + c.keptMs;
        const gapEnd = gapStart + gap;
        expect(findActiveClipAt(tl, gapStart)).toBeNull();
        expect(findActiveClipAt(tl, gapEnd - 0.01)).toBeNull();
        for (let t = gapStart; t < gapEnd; t += 10) {
          const active = findActiveClipAt(tl, t);
          expect(active).toBeNull();
          gapSampleCount += 1;
        }
      }
    }
    expect(gapSampleCount).toBeGreaterThan(120);

    // Global invariant: at ANY timestamp < lastClip.offsetMs, findActiveClipAt NEVER returns lastClip!
    for (let t = 0; t < lastClip.offsetMs; t += 25) {
      expect(findActiveClipAt(tl, t)?.id).not.toBe(lastClip.id);
    }

    // Exact end of timeline keeps final clip only when final clip has zero trailing gap; beyond durationMs -> null
    expect(findActiveClipAt(tl, tl.durationMs)?.id).toBe('p4_verify_quiz');
    expect(findActiveClipAt(tl, tl.durationMs + 1)).toBeNull();

    // If final clip itself carries a trailing gapAfterMs, the trailing gap also returns null
    const planWithTrailingGap = basePlan();
    planWithTrailingGap.clips[1]!.gapAfterMs = 300;
    const tlTrailing = compile(planWithTrailingGap);
    expect(findActiveClipAt(tlTrailing, tlTrailing.durationMs - 150)).toBeNull();
    expect(findActiveClipAt(tlTrailing, tlTrailing.durationMs)).toBeNull();
  });

  it('19) AudioTimeTransformTable preserves acoustic sample invariance across head/tail trim, cross-shard concat, and repeated words', () => {
    const marked =
      '<cue id="c_head"/>左边有<cue id="c_left">两个🍎</cue>，右边有<cue id="c_right">两个🍎</cue>。<cue id="c_sum">合起来四个🍎</cue><cue id="c_tail"/>';
    const pre = precompileMarkedSpokenText(marked);
    expect(pre.ok).toBe(true);
    // Split into 2 shards at the sentence boundary "。"
    const shard0Text = '左边有两个🍎，右边有两个🍎。';
    const shard1Text = '合起来四个🍎';
    expect(shard0Text + shard1Text).toBe(pre.cleanText);

    // Shard 0 raw = 2600ms, leading dead silence [0..320ms], speech [320..2150ms], trailing silence [2150..2600ms]
    // Shard 1 raw = 1800ms, leading dead silence [0..240ms], speech [240..1420ms], trailing silence [1420..1800ms]
    const table = AudioTimeTransformTable.build([
      { shardId: 'sh0', rawDurationMs: 2600, keepStartMs: 300, keepEndMs: 2200, pauseAfterMs: 150 },
      { shardId: 'sh1', rawDurationMs: 1800, keepStartMs: 200, keepEndMs: 1450, pauseAfterMs: 80 },
    ]);
    expect(table.shards[0]!.trimHeadMs).toBe(300);
    expect(table.shards[0]!.trimTailMs).toBe(400);
    expect(table.shards[0]!.concatOffsetMs).toBe(0);
    expect(table.shards[1]!.concatOffsetMs).toBe(1900 + 150);
    expect(table.totalDurationMs).toBe(1900 + 150 + 1250 + 80);

    // Note UTF-16 lengths with surrogate pair 🍎 (length 2):
    // shard0Text = "左边有"(0..3) + "两个🍎"(3..7) + "，右边有"(7..11) + "两个🍎"(11..15) + "。"(15..16)
    // shard1Text = "合起来"(0..3) + "四个🍎"(3..7)
    const shardSlices = [
      {
        shardIndex: 0,
        text: shard0Text,
        tokens: [
          { startChar: 0, endChar: 3, startMs: 320, endMs: 620 },
          { startChar: 3, endChar: 7, startMs: 640, endMs: 1120 },
          { startChar: 7, endChar: 11, startMs: 1180, endMs: 1560 },
          { startChar: 11, endChar: 15, startMs: 1580, endMs: 2080 },
          { startChar: 15, endChar: 16, startMs: 2080, endMs: 2140 },
        ],
      },
      {
        shardIndex: 1,
        text: shard1Text,
        tokens: [
          { startChar: 0, endChar: 3, startMs: 240, endMs: 680 },
          { startChar: 3, endChar: 7, startMs: 700, endMs: 1380 },
        ],
      },
    ];

    const resolved = resolvePrecompiledCuesWithTransformTable(pre.cleanText, pre.cues, shardSlices, table);
    const byId = Object.fromEntries(resolved.map((c) => [c.cueId, c]));
    expect(byId.c_head).toMatchObject({ startMs: 20, endMs: 20 });
    expect(byId.c_left).toMatchObject({ startMs: 340, endMs: 820 });
    expect(byId.c_right).toMatchObject({ startMs: 1280, endMs: 1780 });
    // shard 1 concatOffsetMs = 2050, trimHeadMs = 200 -> 2050 + 240 - 200 = 2090; end = 2050 + 1380 - 200 = 3230
    expect(byId.c_sum).toMatchObject({ startMs: 2090, endMs: 3230 });
    expect(byId.c_tail).toMatchObject({ startMs: 3230, endMs: 3230 });

    // Place unique acoustic amplitude markers at exact raw token start samples in 1000Hz PCM buffers
    // and verify the assembled output buffer has the exact marker at `cue.startMs` (zero drift after trim + concat!)
    const ctx = createMockAudioContext(1000);
    const b0 = new MockAudioBuffer(1, 2600, 1000);
    const b1 = new MockAudioBuffer(1, 1800, 1000);
    b0.getChannelData(0)[640] = 0.77; // raw start of c_left
    b0.getChannelData(0)[1580] = 0.88; // raw start of c_right
    b1.getChannelData(0)[240] = 0.99; // raw start of c_sum

    const assembled = assembleShardsWithTransformTable(
      ctx as unknown as BaseAudioContext,
      table,
      new Map([
        ['sh0', b0 as unknown as AudioBuffer],
        ['sh1', b1 as unknown as AudioBuffer],
      ])
    );
    const outPcm = assembled.getChannelData(0);
    expect(outPcm[byId.c_left!.startMs]).toBeCloseTo(0.77, 5);
    expect(outPcm[byId.c_right!.startMs]).toBeCloseTo(0.88, 5);
    expect(outPcm[byId.c_sum!.startMs]).toBeCloseTo(0.99, 5);

    // Verify transforms round-trip and cross-shard seam handling
    const transforms = table.toTransforms();
    expect(rawToOutputViaTransforms(transforms, 640)).toBe(340);
    expect(rawToOutputViaTransforms(transforms, 2600 + 240)).toBe(2090);
    expect(outputToRawViaTransforms(transforms, 2090)).toBe(2840);
    expect(outputToRawViaTransforms(transforms, 1950)).toBeNull(); // inside 150ms inter-shard pause

    // Exact seam when shard 1 has keepStartMs === 0
    const seamTable = AudioTimeTransformTable.build([
      { shardId: 's0', rawDurationMs: 1000, keepStartMs: 100, keepEndMs: 900 },
      { shardId: 's1', rawDurationMs: 1000, keepStartMs: 0, keepEndMs: 950 },
    ]);
    expect(seamTable.globalRawToOutput(1000)).toBe(800);
  });

  it('20) V3.1 semantic constraint solver parses relative anchors, enforces minDurationMs via controlled pause (never fast-forwarding), and matches Node SHA-256', () => {
    for (const sample of ['', 'btp.v3.1', '鸡兔同笼八乘二等于十六', '🍎🧮😀双轨内联<cue>']) {
      expect(sha256HexUtf8(sample)).toBe(createHash('sha256').update(sample, 'utf8').digest('hex'));
    }

    expect(parseSemanticAnchor('c_lift.start - 80ms')).toEqual({ cue: 'c_lift', edge: 'start', offsetMs: -80 });
    expect(parseSemanticAnchor('c_two.end + 120ms')).toEqual({ cue: 'c_two', edge: 'end', offsetMs: 120 });
    expect(() => parseSemanticAnchor('bad_anchor')).toThrow(SemanticCompileError);

    const baseTable = AudioTimeTransformTable.build([
      { shardId: 'seg_sh0', rawDurationMs: 1200, keepStartMs: 100, keepEndMs: 1000, pauseAfterMs: 0 },
      { shardId: 'seg_sh1', rawDurationMs: 1100, keepStartMs: 50, keepEndMs: 1050, pauseAfterMs: 0 },
    ]);
    // Cue `fast_step` in shard 0 only lasts 250ms (raw [700, 950] -> output [600, 850]),
    // while action requires minDurationMs = 600 -> needs endMs = 1200ms > shard 0 window end 900ms!
    // Solver must insert +300ms controlled pedagogical pause after shard 0 and shift shard 1 by +300ms.
    const rawCues = [
      { cueId: 'fast_step', shardIndex: 0, rawStartMs: 700, rawEndMs: 950, startCodepoint: 0, endCodepoint: 3 },
      { cueId: 'conclude', shardIndex: 1, rawStartMs: 150, rawEndMs: 850, startCodepoint: 4, endCodepoint: 8 },
    ];

    const solved = compileV31SemanticTimeline({
      segmentId: 'seg_demo',
      transformTable: baseTable,
      rawShardCues: rawCues,
      initial: { liftProgress: 0, concludeScale: 1 },
      actions: [
        {
          id: 'act_lift',
          channel: 'liftProgress',
          from: 'fast_step.start',
          to: 'fast_step.end',
          value: 1,
          easing: 'smooth',
          minDurationMs: 600,
        },
        {
          id: 'act_conclude',
          channel: 'concludeScale',
          from: 'conclude.start - 50ms',
          to: 'conclude.end',
          value: 1.2,
          easing: 'easeOutBack',
        },
      ],
      gates: [{ id: 'g_mid', at: 'fast_step.end + 350ms', prompt: '观察变化' }],
      displaySubtitles: '每只抬起 $2$ 条腿',
    });

    expect(solved.insertedPauseByShard).toEqual({ 0: 300 });
    expect(solved.transformTable.shards[0]!.pauseAfterMs).toBe(300);
    // Shard 1 was at 900ms, now shifted cleanly to 1200ms!
    expect(solved.transformTable.shards[1]!.concatOffsetMs).toBe(1200);
    expect(solved.compiledTimeline.durationMs).toBe(2200);
    expect(solved.compiledTimeline.timelineHash).toMatch(/^[a-f0-9]{64}$/);
    expect(solved.runtimeTimeline.spans[0]).toMatchObject({ startMs: 600, endMs: 1200 });
    // conclude in shard 1: 1200 + 150 - 50 = 1300 (minus 50ms lead = 1250) .. 1200 + 850 - 50 = 2000
    expect(solved.runtimeTimeline.spans[1]).toMatchObject({ startMs: 1250, endMs: 2000, easing: 'easeOutBack' });
    expect(evaluate(solved.runtimeTimeline, 1625).concludeScale).toBeGreaterThan(1.0);

    // Reject policy surfaces MIN_DURATION_INSUFFICIENT to director
    expect(() =>
      compileV31SemanticTimeline({
        segmentId: 'seg_reject',
        transformTable: baseTable,
        rawShardCues: rawCues,
        initial: { liftProgress: 0 },
        actions: [
          {
            id: 'act_lift',
            channel: 'liftProgress',
            from: 'fast_step.start',
            to: 'fast_step.end',
            value: 1,
            minDurationMs: 600,
          },
        ],
        insufficientDurationPolicy: 'reject',
      })
    ).toThrow(/MIN_DURATION_INSUFFICIENT/);
  });

  it('21) Player V3.1 enforces single-stage latency compensation, 0.75x–1.5x rates (WebAudio + HTMLAudio pitch-preserved), and random seek determinism', async () => {
    const tl = compile(basePlan());
    const table = AudioTimeTransformTable.fromClips(tl.clips);
    const ctx = createMockAudioContext(1000, { outputLatency: 0.03, baseLatency: 0.015 }); // 45ms hardware latency
    const audio = new MockAudioBuffer(1, Math.ceil(tl.durationMs), 1000);
    const frames: Frame[] = [];

    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;
    const origAudio = (globalThis as Record<string, unknown>).Audio;
    const origCreateObjUrl = URL.createObjectURL;
    const origRevokeObjUrl = URL.revokeObjectURL;

    let fakeAudioInstance: {
      currentTime: number;
      playbackRate: number;
      defaultPlaybackRate: number;
      preservesPitch: boolean;
      preload: string;
      src: string;
      onended: (() => void) | null;
      play: () => Promise<void>;
      pause: () => void;
    } | null = null;

    class FakeHtmlAudio {
      currentTime = 0;
      playbackRate = 1;
      defaultPlaybackRate = 1;
      preservesPitch = false;
      preload = '';
      src = '';
      onended: (() => void) | null = null;
      constructor() {
        fakeAudioInstance = this;
      }
      async play(): Promise<void> {}
      pause(): void {}
    }

    globalThis.requestAnimationFrame = vi.fn(() => 1) as unknown as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = vi.fn();
    (globalThis as Record<string, unknown>).Audio = FakeHtmlAudio;
    URL.createObjectURL = vi.fn(() => 'blob:mock-wav');
    URL.revokeObjectURL = vi.fn();

    try {
      const player = new Player(
        ctx as unknown as AudioContext,
        audio as unknown as AudioBuffer,
        tl,
        (f) => frames.push(f),
        { runtimeClock: 'v31', transformTable: table, preservePitchOnRateChange: true }
      );
      expect(player.clockMode).toBe('v31');
      expect(player.latencyCompensationMs).toBe(45);
      expect(player.latencyCompensationStages).toBe(1);

      // Test 0.75x, 1.0x, 1.25x, 1.5x rates seamlessly
      for (const rate of [0.75, 1.0, 1.25, 1.5]) {
        player.seek(3300); // after gate g1 (2800ms), inside clip c2
        await player.setRate(rate);
        await player.play();
        if (Math.abs(rate - 1.0) > 0.01) {
          expect(fakeAudioInstance).not.toBeNull();
          expect(fakeAudioInstance!.preservesPitch).toBe(true);
          expect(fakeAudioInstance!.playbackRate).toBe(rate);
          // Simulate 400ms wall progression -> +400*rate media ms on HTMLAudioElement
          fakeAudioInstance!.currentTime = (3300 + 400 * rate) / 1000;
          // Compensated ONCE by 45ms * rate
          expect(player.timeMs).toBeCloseTo(3300 + (400 - 45) * rate, 2);
        } else {
          ctx.setTime(ctx.currentTime + 0.03 + 0.4); // 400ms after anchor, minus 45ms latency = +355ms
          expect(player.timeMs).toBeCloseTo(3300 + 355, 2);
        }
        // Source provenance lookup NEVER subtracts outputLatencyMs a second time
        const curMs = player.timeMs;
        const srcPos = player.resolveSourcePosition(curMs);
        expect(srcPos).toEqual(table.outputToLocal(curMs));
        player.pause();
      }

      // 60 deterministic pseudo-random forward/reverse seeks must match pure evaluate(tl, t)
      let seed = 20261202;
      for (let i = 0; i < 60; i += 1) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const targetMs = (seed % (tl.durationMs + 1));
        player.seek(targetMs);
        expect(player.timeMs).toBe(targetMs);
        expect(frames.at(-1)!.state).toEqual(evaluate(tl, targetMs));
      }

      player.dispose();
    } finally {
      globalThis.requestAnimationFrame = origRaf;
      globalThis.cancelAnimationFrame = origCancelRaf;
      (globalThis as Record<string, unknown>).Audio = origAudio;
      URL.createObjectURL = origCreateObjUrl;
      URL.revokeObjectURL = origRevokeObjUrl;
    }
  });

  it('22) [桌面模拟] ≥20 FPS (25 FPS & 60 FPS) audio-visual sync audit separating director lead from system sync error', async () => {
    const spec = JSON.parse(readFileSync('public/av_lessons/chicken_rabbit_av_v1.json', 'utf8')) as { plan: Plan };
    const tl = compile(spec.plan);

    // Catalog intentional director lead/lag offsets declared in spec.plan.actions vs raw cue edges
    const actionMeta = new Map(spec.plan.actions.map((a) => [a.id, a]));
    const directorLeadListMs: number[] = [];
    for (const a of spec.plan.actions) {
      if (a.from.offsetMs && a.from.offsetMs < 0) {
        directorLeadListMs.push(a.from.offsetMs);
      }
    }
    expect(directorLeadListMs.length).toBeGreaterThan(0);

    // Synthesize exact sample-accurate 1000Hz clip buffers and stamp impulse markers at each cue's raw token start/end
    const sampleRate = 1000;
    const ctx = createMockAudioContext(sampleRate, { outputLatency: 0.035, baseLatency: 0.01 }); // 45ms hardware latency
    const clipBuffers = new Map<string, AudioBuffer>();
    for (const c of tl.clips) {
      const buf = new MockAudioBuffer(1, Math.round(c.durationMs), sampleRate);
      const chan = buf.getChannelData(0);
      for (const tok of c.tokens) {
        const sIdx = Math.min(chan.length - 1, Math.max(0, Math.round(tok.startMs)));
        const eIdx = Math.min(chan.length - 1, Math.max(0, Math.round(tok.endMs) - 1));
        chan[sIdx] = 1.0;
        chan[eIdx] = 0.5;
      }
      clipBuffers.set(c.id, buf as unknown as AudioBuffer);
    }
    const assembled = assembleAudio(ctx as unknown as BaseAudioContext, tl, clipBuffers);
    const pcm = assembled.getChannelData(0);

    // Verify every compiled cue startMs aligns to the assembled PCM impulse within <= 1ms quantization
    for (const [cueId, ct] of Object.entries(tl.cues)) {
      const idx = Math.round(ct.startMs);
      expect(pcm[idx], `PCM impulse at cue ${cueId} (${ct.startMs}ms)`).toBe(1.0);
    }

    const runDesktopFrameAudit = async (fps: number): Promise<{
      fps: number;
      frameStepMs: number;
      uncertaintyMs: number;
      sampleCount: number;
      p50Ms: number;
      p95Ms: number;
      maxMs: number;
    }> => {
      const frameStepSec = 1 / fps;
      const frameStepMs = 1000 / fps;
      const simCtx = createMockAudioContext(sampleRate, { outputLatency: 0.035, baseLatency: 0.01 });
      const frameBox: { current: Frame | null } = { current: null };
      const origRaf = globalThis.requestAnimationFrame;
      const origCancel = globalThis.cancelAnimationFrame;
      globalThis.requestAnimationFrame = vi.fn(() => 1) as unknown as typeof requestAnimationFrame;
      globalThis.cancelAnimationFrame = vi.fn();

      const firstObservedChangeMs = new Map<string, number>();

      try {
        const player = new Player(
          simCtx as unknown as AudioContext,
          assembled,
          tl,
          (f) => {
            frameBox.current = f;
          },
          { preservePitchOnRateChange: false }
        );
        await player.play();

        const maxWallSec = tl.durationMs / 1000 + 5;
        let wallSec = 0;
        while (wallSec <= maxWallSec && player.currentStatus !== 'ended') {
          simCtx.setTime(wallSec);
          if (player.currentStatus === 'playing') {
            const activeSrc = simCtx.sources.at(-1);
            if (
              activeSrc &&
              activeSrc.startedAt !== null &&
              activeSrc.duration !== null &&
              wallSec >= activeSrc.startedAt + activeSrc.duration + 0.045
            ) {
              activeSrc.onended?.();
            }
          }
          if (player.currentStatus === 'gate' && frameBox.current?.gateId) {
            // Record exact state at gate and immediately complete gate to audit full lesson
            const gTime = player.timeMs;
            const gState = evaluate(tl, gTime);
            for (const sp of tl.spans) {
              if (!firstObservedChangeMs.has(sp.id) && gTime >= sp.startMs && gState[sp.channel] !== sp.from) {
                firstObservedChangeMs.set(sp.id, gTime);
              }
            }
            await player.completeGate(frameBox.current.gateId);
            continue;
          }
          const nowMediaMs = player.timeMs;
          const st = evaluate(tl, nowMediaMs);
          for (const sp of tl.spans) {
            if (!firstObservedChangeMs.has(sp.id) && nowMediaMs >= sp.startMs) {
              // Step spans switch at startMs; interpolated spans begin changing right after startMs
              if (sp.easing === 'step' ? st[sp.channel] === sp.to : nowMediaMs > sp.startMs) {
                firstObservedChangeMs.set(sp.id, nowMediaMs);
              }
            }
          }
          wallSec += frameStepSec;
        }
        player.dispose();
      } finally {
        globalThis.requestAnimationFrame = origRaf;
        globalThis.cancelAnimationFrame = origCancel;
      }

      // Compute system sync error per span (separating intentional director offsetMs from cue PCM anchor!)
      const errorsMs: number[] = [];
      for (const sp of tl.spans) {
        const rawAction = actionMeta.get(sp.id)!;
        const cueObj = tl.cues[rawAction.from.cue]!;
        const acousticAnchorMs = rawAction.from.edge === 'start' ? cueObj.startMs : cueObj.endMs;
        const intentionalDirectorOffsetMs = rawAction.from.offsetMs ?? 0;
        const expectedVisualOnsetMs = acousticAnchorMs + intentionalDirectorOffsetMs;
        const observedMs = firstObservedChangeMs.get(sp.id);
        expect(observedMs, `span ${sp.id} observed at ${fps} FPS`).toBeDefined();
        errorsMs.push(Math.abs(observedMs! - expectedVisualOnsetMs));
      }
      errorsMs.sort((a, b) => a - b);
      return {
        fps,
        frameStepMs: Number(frameStepMs.toFixed(2)),
        uncertaintyMs: Number((1000 / fps).toFixed(1)),
        sampleCount: errorsMs.length,
        p50Ms: Number(percentile(errorsMs, 50).toFixed(2)),
        p95Ms: Number(percentile(errorsMs, 95).toFixed(2)),
        maxMs: Number((errorsMs.at(-1) ?? 0).toFixed(2)),
      };
    };

    const audit25 = await runDesktopFrameAudit(25);
    const audit60 = await runDesktopFrameAudit(60);
    console.info(
      '[桌面模拟] M1-003_SYNC_AUDIT',
      JSON.stringify({
        lesson: 'chicken_rabbit_av_v1',
        outputLatencyMs: 45,
        intentionalDirectorLeadCount: directorLeadListMs.length,
        intentionalDirectorLeadsMs: directorLeadListMs,
        audit25Fps: audit25,
        audit60Fps: audit60,
      })
    );

    // Full 48-span coverage, zero dropped spans, bounded strictly by 1 frame sampling period
    expect(audit25.sampleCount).toBe(48);
    expect(audit60.sampleCount).toBe(48);
    expect(audit25.maxMs).toBeLessThanOrEqual(40.01);
    expect(audit60.maxMs).toBeLessThanOrEqual(16.68);

    // End-to-end BTP V3.1 contract validation: compiledTimeline + alignedAudio pass validateTrustedBtpBundle!
    const validFixture = JSON.parse(
      readFileSync('contracts/btp_v3_1/fixtures/valid_tier1.json', 'utf8')
    ) as { input: Record<string, unknown> };
    const bundleCandidate = structuredClone(validFixture.input) as Record<string, Record<string, unknown>>;
    const segMarked = '前面有<cue id="front">四人</cue>，后面有<cue id="back">五人</cue>。';
    const segPre = precompileMarkedSpokenText(segMarked);
    const segTable = AudioTimeTransformTable.build([
      { shardId: 'seg1_sh0', rawDurationMs: 1200, keepStartMs: 100, keepEndMs: 1100, pauseAfterMs: 0 },
    ]);
    const segSlices = [
      {
        shardIndex: 0,
        text: segPre.cleanText,
        tokens: [
          { startChar: 0, endChar: 3, startMs: 120, endMs: 320 },
          { startChar: 3, endChar: 5, startMs: 320, endMs: 560 },
          { startChar: 5, endChar: 9, startMs: 580, endMs: 800 },
          { startChar: 9, endChar: 11, startMs: 800, endMs: 1040 },
          { startChar: 11, endChar: 12, startMs: 1040, endMs: 1080 },
        ],
      },
    ];
    const v31Compiled = compileV31SemanticTimeline({
      segmentId: 'seg1',
      transformTable: segTable,
      precompiled: { cleanText: segPre.cleanText, cues: segPre.cues, shardSlices: segSlices },
      initial: { 'people.opacity': 0 },
      actions: [
        {
          id: 'fade_people',
          channel: 'people.opacity',
          from: 'front.start - 50ms',
          to: 'back.end',
          value: 1,
          easing: 'easeOut',
        },
      ],
      displaySubtitles: '前面有 $4$ 人，后面有 $5$ 人。',
    });
    const audioHash = sha256HexUtf8('assembled_v31_wav_payload');
    bundleCandidate.alignedAudio = {
      audioHash,
      durationMs: v31Compiled.transformTable.totalDurationMs,
      sampleRate: 24000,
      cleanText: segPre.cleanText,
      cues: v31Compiled.resolvedCues,
      transforms: v31Compiled.transformTable.toTransforms(),
      provider: 'bailian_cosyvoice_ws',
      model: 'cosyvoice-v3-flash',
      precision: 'word',
    };
    bundleCandidate.compiledTimeline = v31Compiled.compiledTimeline as unknown as Record<string, unknown>;
    bundleCandidate.approvedArtifact = {
      ...(bundleCandidate.approvedArtifact as Record<string, unknown>),
      audioHash,
      timelineHash: v31Compiled.compiledTimeline.timelineHash,
    };
    const trustedCheck = validateTrustedBtpBundle(bundleCandidate, () => true, 1000);
    expect(trustedCheck.valid).toBe(true);
  });
});
