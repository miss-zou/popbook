import { describe, expect, it, vi } from 'vitest';
import {
  assembleAudio,
  audioBufferToWavBlob,
  auditSandboxHtmlSecurity,
  compile,
  COMPILER_LIMITS,
  evaluate,
  injectStrictSandboxCsp,
  Player,
  ProgressiveAudioBufferTracker,
  resolveCuePhraseOnTokens,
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
