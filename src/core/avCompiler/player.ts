import { evaluate, type State, type Timeline } from './compiler';
import {
  audioBufferToWavBlob,
  type AudioTimeTransformTable,
  type OutputToSourceResult,
} from './audio';

export type Status = 'paused' | 'playing' | 'buffering' | 'gate' | 'exploring' | 'ended';

export interface Frame {
  timeMs: number;
  state: State;
  status: Status;
  gateId?: string;
  rate: number;
  outputLatencyMs: number;
  reason?: 'normal' | 'resume_guided';
}

export interface PlayerOptions {
  /** Override measured Web Audio output latency (ms) for real-device hardware calibration */
  outputLatencyMs?: number;
  /** Enable subtle procedural Web Audio SFX synthesis on the `sfx` channel (default true) */
  enableProceduralSfx?: boolean;
  /** Enable pitch-preserving WAV HTMLAudioElement backend when rate !== 1.0 (default true in browsers) */
  preservePitchOnRateChange?: boolean;
  /** Explicit clock path tag ('v1' default; 'v31' consumes AudioTimeTransformTable provenance) */
  runtimeClock?: 'v1' | 'v31';
  /** Optional immutable AudioTimeTransformTable for v31 source-time provenance (latency compensation stays single-stage in Player) */
  transformTable?: AudioTimeTransformTable;
}

const MAX_CLAMPED_LATENCY_MS = 250;

function measureAudioOutputLatencyMs(ctx: AudioContext, overrideMs?: number): number {
  if (typeof overrideMs === 'number' && Number.isFinite(overrideMs)) {
    return Math.max(0, Math.min(MAX_CLAMPED_LATENCY_MS, overrideMs));
  }
  const extended = ctx as AudioContext & { outputLatency?: number; baseLatency?: number };
  const rawSec =
    (typeof extended.outputLatency === 'number' && Number.isFinite(extended.outputLatency) && extended.outputLatency > 0
      ? extended.outputLatency
      : 0) +
    (typeof extended.baseLatency === 'number' && Number.isFinite(extended.baseLatency) && extended.baseLatency > 0
      ? extended.baseLatency
      : 0);
  return Math.max(0, Math.min(MAX_CLAMPED_LATENCY_MS, Math.round(rawSec * 1000)));
}

function applyPitchPreserve(el: HTMLAudioElement, rate: number): void {
  el.defaultPlaybackRate = rate;
  el.playbackRate = rate;
  if ('preservesPitch' in el) el.preservesPitch = true;
  const vendor = el as HTMLAudioElement & { webkitPreservesPitch?: boolean; mozPreservesPitch?: boolean };
  if ('webkitPreservesPitch' in vendor) vendor.webkitPreservesPitch = true;
  if ('mozPreservesPitch' in vendor) vendor.mozPreservesPitch = true;
}

function playProceduralSfx(ctx: AudioContext, cue: string): void {
  if (!cue || ctx.state !== 'running' || typeof ctx.createOscillator !== 'function') return;
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (cue === 'whistle') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1480, now);
      osc.frequency.exponentialRampToValueAtTime(2150, now + 0.09);
      osc.frequency.exponentialRampToValueAtTime(1820, now + 0.22);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.08, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      osc.start(now);
      osc.stop(now + 0.26);
    } else if (cue === 'chime' || cue === 'celebrate') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(660, now);
      osc.frequency.setValueAtTime(880, now + 0.08);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.06, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      osc.start(now);
      osc.stop(now + 0.25);
    } else {
      // 'pop' / 'tick' / default gentle cue
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(780, now + 0.05);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.045, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      osc.start(now);
      osc.stop(now + 0.08);
    }
  } catch {
    // Never allow optional SFX synthesis to interrupt playback clock
  }
}

/**
 * Single Unified Audio-Clock Player:
 * - One AudioContext clock at `1.0x` (sample-accurate `AudioBufferSourceNode` with output-latency compensation).
 * - Seamless pitch-preserving `HTMLAudioElement` (`preservesPitch = true`) backed by the exact same
 *   assembled PCM WAV Blob at `rate !== 1.0` (so `0.75x / 1.25x / 1.5x` never chipmunk-distort voice!).
 * - Supports pause/resume, forward/reverse seek, interactive gates, free-exploration interrupt/resume,
 *   progressive buffering horizon, and procedural `sfx` track cues.
 */
export class Player {
  private source?: AudioBufferSourceNode;
  private pitchEl?: HTMLAudioElement;
  private pitchBlobUrl?: string;
  private usingPitchAudio = false;
  private raf = 0;
  private generation = 0;
  private pending = false;
  private base = 0;
  private anchor = 0;
  private limit = 0;
  private rate = 1;
  private done = new Set<string>();
  private status: Status = 'paused';
  private gateId?: string;
  private lastSfxValue = '';
  private resumeReason: 'normal' | 'resume_guided' = 'normal';
  private bufferedHorizonMs: number;
  private readonly outputLatencyMs: number;
  private readonly enableProceduralSfx: boolean;
  private readonly preservePitchOnRateChange: boolean;
  private readonly runtimeClock: 'v1' | 'v31';
  private readonly transformTable?: AudioTimeTransformTable;

  constructor(
    private ctx: AudioContext,
    private audio: AudioBuffer,
    private timeline: Timeline,
    private render: (f: Frame) => void,
    options: PlayerOptions = {}
  ) {
    if (Math.abs(audio.duration * 1000 - timeline.durationMs) > 4) {
      throw new Error('audio and timeline duration differ');
    }
    if (options.transformTable && Math.abs(options.transformTable.totalDurationMs - timeline.durationMs) > 1) {
      throw new Error('transformTable and timeline duration differ');
    }
    this.bufferedHorizonMs = timeline.durationMs;
    this.outputLatencyMs = measureAudioOutputLatencyMs(ctx, options.outputLatencyMs);
    this.enableProceduralSfx = options.enableProceduralSfx ?? true;
    this.preservePitchOnRateChange = options.preservePitchOnRateChange ?? true;
    this.runtimeClock = options.runtimeClock ?? 'v1';
    this.transformTable = options.transformTable;
    this.emit(false);
  }

  get timeMs(): number {
    if (this.status !== 'playing') return this.base;
    if (this.usingPitchAudio && this.pitchEl) {
      const rawMs = (this.pitchEl.currentTime || 0) * 1000;
      // Single-stage hardware output latency compensation (matches WebAudio clock path; 0 shift when outputLatencyMs === 0)
      const compensatedMs = rawMs - this.outputLatencyMs * this.rate;
      return Math.max(this.base, Math.min(this.limit, compensatedMs));
    }
    const elapsedWallSec = Math.max(0, this.ctx.currentTime - this.anchor);
    const compensatedWallSec = Math.max(0, elapsedWallSec - this.outputLatencyMs / 1000);
    return Math.min(this.limit, this.base + compensatedWallSec * 1000 * this.rate);
  }

  get currentStatus(): Status {
    return this.status;
  }

  get playbackRate(): number {
    return this.rate;
  }

  get latencyCompensationMs(): number {
    return this.outputLatencyMs;
  }

  get clockMode(): 'v1' | 'v31' {
    return this.runtimeClock;
  }

  /** Hardware output latency is compensated at most once (1 when outputLatencyMs > 0, 0 otherwise). */
  get latencyCompensationStages(): 0 | 1 {
    return this.outputLatencyMs > 0 ? 1 : 0;
  }

  /** Maps output timeline `atTimeMs` back to shard-local source coordinates via `transformTable` without re-applying outputLatencyMs. */
  resolveSourcePosition(atTimeMs = this.timeMs): OutputToSourceResult | null {
    return this.transformTable ? this.transformTable.outputToLocal(atTimeMs) : null;
  }

  setBufferedHorizonMs(horizonMs: number): void {
    this.bufferedHorizonMs = Math.max(0, Math.min(this.timeline.durationMs, horizonMs));
    if (this.status === 'buffering' && this.bufferedHorizonMs > this.base + 150) {
      this.status = 'paused';
      void this.play();
    }
  }

  private recordTelemetry(frame: Frame): void {
    try {
      if (typeof window === 'undefined') return;
      const w = window as unknown as {
        __BIVVIA_AV_TELEMETRY__?: Record<string, unknown>;
      };
      w.__BIVVIA_AV_TELEMETRY__ = {
        timeMs: Number(frame.timeMs.toFixed(2)),
        durationMs: Number(this.timeline.durationMs.toFixed(2)),
        status: frame.status,
        rate: frame.rate,
        outputLatencyMs: frame.outputLatencyMs,
        latencyCompensationStages: this.latencyCompensationStages,
        runtimeClock: this.runtimeClock,
        backend: this.usingPitchAudio ? 'html_pitch_preserved' : 'webaudio_clock',
        ctxCurrentTimeSec: Number((this.ctx.currentTime || 0).toFixed(4)),
        gateId: frame.gateId ?? null,
      };
    } catch {
      // Ignore telemetry errors
    }
  }

  private emit(allowSfx = false): void {
    const timeMs = this.timeMs;
    const state = evaluate(this.timeline, timeMs);
    if (allowSfx && this.enableProceduralSfx && typeof state.sfx === 'string') {
      if (state.sfx !== this.lastSfxValue) {
        this.lastSfxValue = state.sfx;
        if (state.sfx) {
          playProceduralSfx(this.ctx, state.sfx);
        }
      }
    } else if (!allowSfx && typeof state.sfx === 'string') {
      this.lastSfxValue = state.sfx;
    }

    const frame: Frame = {
      timeMs,
      state,
      status: this.status,
      ...(this.gateId ? { gateId: this.gateId } : {}),
      rate: this.rate,
      outputLatencyMs: this.outputLatencyMs,
      reason: this.resumeReason,
    };
    this.recordTelemetry(frame);
    this.render(frame);
  }

  private cancel(): void {
    this.generation += 1;
    this.pending = false;
    if (typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.raf);
    }
    if (this.source) {
      this.source.onended = null;
      try {
        this.source.stop();
      } catch {
        // Already stopped
      }
      try {
        this.source.disconnect();
      } catch {
        // Ignore disconnect error
      }
      this.source = undefined;
    }
    if (this.pitchEl) {
      this.pitchEl.onended = null;
      try {
        this.pitchEl.pause();
      } catch {
        // Ignore pause error
      }
    }
    this.usingPitchAudio = false;
  }

  private finish(id: number, gate?: { id: string; timeMs: number }, hitBufferLimit = false): void {
    if (id !== this.generation) return;
    this.base = this.limit;
    this.cancel();
    if (hitBufferLimit && this.limit < this.timeline.durationMs) {
      this.gateId = undefined;
      this.status = 'buffering';
      this.emit(false);
      return;
    }
    this.gateId = gate?.id;
    this.status = gate ? 'gate' : 'ended';
    this.emit(false);
  }

  private canUsePitchPreservingHtmlAudio(): boolean {
    return (
      this.preservePitchOnRateChange &&
      Math.abs(this.rate - 1.0) > 0.01 &&
      typeof Audio === 'function' &&
      typeof Blob === 'function' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function'
    );
  }

  private ensurePitchAudioElement(): HTMLAudioElement {
    if (!this.pitchBlobUrl) {
      const wavBlob = audioBufferToWavBlob(this.audio);
      this.pitchBlobUrl = URL.createObjectURL(wavBlob);
    }
    if (!this.pitchEl) {
      const el = new Audio();
      el.preload = 'auto';
      el.src = this.pitchBlobUrl;
      this.pitchEl = el;
    }
    return this.pitchEl;
  }

  async play(): Promise<void> {
    if (this.status === 'playing' || this.status === 'gate' || this.pending) return;
    if (this.status === 'ended') {
      this.seek(0);
    }

    const id = ++this.generation;
    this.pending = true;
    try {
      await this.ctx.resume();
    } catch (e) {
      if (id === this.generation) this.pending = false;
      throw e;
    }
    if (id !== this.generation) return;
    this.pending = false;

    const gate = this.timeline.gates.find((g) => g.timeMs >= this.base && !this.done.has(g.id));
    const targetLimit = gate?.timeMs ?? this.timeline.durationMs;
    const hitBufferLimit = this.bufferedHorizonMs < targetLimit;
    this.limit = Math.min(targetLimit, this.bufferedHorizonMs);

    if (this.limit <= this.base) {
      this.finish(id, hitBufferLimit ? undefined : gate, hitBufferLimit);
      return;
    }

    this.gateId = undefined;

    // Pitch-preserving WAV HTMLAudioElement backend when playbackRate !== 1.0 in real browsers
    if (this.canUsePitchPreservingHtmlAudio()) {
      const el = this.ensurePitchAudioElement();
      applyPitchPreserve(el, this.rate);
      el.currentTime = this.base / 1000;
      this.usingPitchAudio = true;
      this.status = 'playing';

      el.onended = () => this.finish(id, hitBufferLimit ? undefined : gate, hitBufferLimit);
      try {
        await el.play();
      } catch {
        // Fallback smoothly to Web Audio if HTMLAudioElement is unavailable/blocked
        if (id !== this.generation) return;
        this.usingPitchAudio = false;
      }

      if (this.usingPitchAudio && id === this.generation) {
        const tickPitch = () => {
          if (id !== this.generation) return;
          if (this.timeMs >= this.limit - 12) {
            this.finish(id, hitBufferLimit ? undefined : gate, hitBufferLimit);
            return;
          }
          this.emit(true);
          if (id === this.generation && typeof requestAnimationFrame === 'function') {
            this.raf = requestAnimationFrame(tickPitch);
          }
        };
        tickPitch();
        this.resumeReason = 'normal';
        return;
      }
    }

    // Primary sample-accurate Web Audio AudioBufferSourceNode clock
    const source = this.ctx.createBufferSource();
    this.source = source;
    source.buffer = this.audio;
    source.playbackRate.value = this.rate;
    source.connect(this.ctx.destination);
    this.anchor = this.ctx.currentTime + 0.03;
    this.status = 'playing';

    source.onended = () => this.finish(id, hitBufferLimit ? undefined : gate, hitBufferLimit);
    source.start(this.anchor, this.base / 1000, (this.limit - this.base) / 1000);

    const tick = () => {
      if (id !== this.generation) return;
      this.emit(true);
      if (id === this.generation && typeof requestAnimationFrame === 'function') {
        this.raf = requestAnimationFrame(tick);
      }
    };
    tick();
    this.resumeReason = 'normal';
  }

  pause(): void {
    if (this.status === 'gate') return;
    const t = this.timeMs;
    this.cancel();
    this.base = t;
    this.status = 'paused';
    this.emit(false);
  }

  enterExplore(): void {
    if (this.status === 'gate') return;
    const t = this.timeMs;
    this.cancel();
    this.base = t;
    this.status = 'exploring';
    this.emit(false);
  }

  async exitExploreAndResume(): Promise<void> {
    if (this.status !== 'exploring') return;
    this.resumeReason = 'resume_guided';
    this.status = 'paused';
    await this.play();
  }

  seek(ms: number): void {
    if (!Number.isFinite(ms)) throw new Error('invalid seek');
    this.cancel();
    this.base = Math.max(0, Math.min(ms, this.timeline.durationMs));
    this.done = new Set(this.timeline.gates.filter((g) => g.timeMs < this.base).map((g) => g.id));
    this.gateId = undefined;
    this.status = this.base === this.timeline.durationMs ? 'ended' : 'paused';
    this.emit(false);
  }

  async completeGate(id: string): Promise<void> {
    if (this.status !== 'gate' || this.gateId !== id) throw new Error('wrong gate');
    this.done.add(id);
    this.gateId = undefined;
    this.status = 'paused';
    await this.play();
  }

  async setRate(rate: number): Promise<void> {
    if (!Number.isFinite(rate) || rate < 0.5 || rate > 2) throw new Error('unsupported rate');
    const running = this.status === 'playing';
    if (running) this.pause();
    this.rate = rate;
    if (running) {
      await this.play();
    } else {
      this.emit(false);
    }
  }

  dispose(): void {
    this.cancel();
    if (this.pitchBlobUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(this.pitchBlobUrl);
      } catch {
        // Ignore revoke error
      }
      this.pitchBlobUrl = undefined;
    }
    this.pitchEl = undefined;
    this.status = 'paused';
  }
}
