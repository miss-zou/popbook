import type { AudioClip, Timeline, Token } from './compiler';
import { codepointLength, codepointToUtf16Index, type PrecompiledCue } from './cuePrecompiler';

/* ============================================================================
 * 唯一 AudioTimeTransformTable（说明书 5.1 第 3 步 / ADR-002 D5）
 *
 * 链路：cleanText 码点 → Provider 原始字级时间戳（分片本地 raw ms）→ 首尾静音裁剪
 *       （trimHeadMs / trimTailMs）→ 跨分片拼接偏移（concatOffsetMs）→ 教学留白（pauseAfterMs）
 *       → 作品全局播放时间轴（output ms）。
 *
 * 所有 cue / Span / 字幕 / 门禁时间点只允许经由这张不可变的表一次性映射；严禁裁剪音频后沿用旧偏移，
 * 也严禁在表外再做任何偏移加减（设备输出延迟补偿只在 `player.ts` 做且仅一次，不属于本表）。
 * ============================================================================ */

export interface TransformShardInput {
  shardId: string;
  /** Provider 原始音频（本分片）时长，ms。 */
  rawDurationMs: number;
  /** 保留窗口起点（= trimHeadMs），ms。 */
  keepStartMs: number;
  /** 保留窗口终点（rawDurationMs - trimTailMs），ms。 */
  keepEndMs: number;
  /** 教学留白（静音）ms，接在本分片保留段之后。 */
  pauseAfterMs?: number;
}

export interface TransformShard {
  readonly index: number;
  readonly shardId: string;
  readonly rawDurationMs: number;
  /** 本分片在“全部原始音频顺序拼接”坐标系中的起点。 */
  readonly rawOffsetMs: number;
  readonly keepStartMs: number;
  readonly keepEndMs: number;
  readonly trimHeadMs: number;
  readonly trimTailMs: number;
  readonly keptMs: number;
  readonly pauseAfterMs: number;
  /** 本分片保留段在输出时间轴上的起点（跨分片拼接偏移）。 */
  readonly concatOffsetMs: number;
}

export interface TransformSegment {
  /** 原始音频（全部分片顺序拼接）坐标。 */
  sourceStartMs: number;
  outputStartMs: number;
  durationMs: number;
}

export interface OutputToSourceResult {
  shardIndex: number;
  /** 分片本地原始时间（ms）。 */
  localRawMs: number;
  /** 输出时间落在 `pauseAfterMs` 静音留白内。 */
  inPause: boolean;
}

function finiteNum(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

export class AudioTimeTransformTable {
  readonly shards: readonly TransformShard[];
  readonly totalDurationMs: number;

  private constructor(shards: TransformShard[], total: number) {
    this.shards = Object.freeze(shards.map((s) => Object.freeze({ ...s })));
    this.totalDurationMs = total;
    Object.freeze(this);
  }

  static build(inputs: readonly TransformShardInput[]): AudioTimeTransformTable {
    if (!Array.isArray(inputs) || inputs.length === 0) throw new Error('transform table needs at least one shard');
    const shards: TransformShard[] = [];
    let cursor = 0;
    let rawCursor = 0;
    const seen = new Set<string>();
    inputs.forEach((c, index) => {
      const pause = c.pauseAfterMs ?? 0;
      if (
        !c.shardId ||
        seen.has(c.shardId) ||
        ![c.rawDurationMs, c.keepStartMs, c.keepEndMs, pause].every(finiteNum) ||
        c.keepStartMs < 0 ||
        c.keepEndMs <= c.keepStartMs ||
        c.keepEndMs > c.rawDurationMs ||
        pause < 0
      ) {
        throw new Error(`bad transform shard: ${c.shardId}`);
      }
      seen.add(c.shardId);
      const keptMs = c.keepEndMs - c.keepStartMs;
      shards.push({
        index,
        shardId: c.shardId,
        rawDurationMs: c.rawDurationMs,
        rawOffsetMs: rawCursor,
        keepStartMs: c.keepStartMs,
        keepEndMs: c.keepEndMs,
        trimHeadMs: c.keepStartMs,
        trimTailMs: c.rawDurationMs - c.keepEndMs,
        keptMs,
        pauseAfterMs: pause,
        concatOffsetMs: cursor,
      });
      cursor += keptMs + pause;
      rawCursor += c.rawDurationMs;
    });
    return new AudioTimeTransformTable(shards, cursor);
  }

  /** 从 V1/V3.1 音频分片描述直接构造不可变变换表。 */
  static fromClips(
    clips: ReadonlyArray<Pick<AudioClip, 'id' | 'durationMs' | 'trimStartMs' | 'trimEndMs' | 'gapAfterMs'>>
  ): AudioTimeTransformTable {
    return AudioTimeTransformTable.build(
      clips.map((c) => ({
        shardId: c.id,
        rawDurationMs: c.durationMs,
        keepStartMs: c.trimStartMs,
        keepEndMs: c.trimEndMs,
        pauseAfterMs: c.gapAfterMs ?? 0,
      }))
    );
  }

  /**
   * 在指定分片句末追加受控教学停顿窗口（`extraPauseMs >= 0`），返回一张全新的不可变变换表。
   * 供 V3.1 语义约束求解在语音过快、观察时长不足时插入教学留白，绝不机械加速动画。
   */
  withExtendedPauses(extraPauseByShard: ReadonlyMap<number, number> | Readonly<Record<number, number>>): AudioTimeTransformTable {
    const inputs: TransformShardInput[] = this.shards.map((s) => {
      const extra =
        extraPauseByShard instanceof Map
          ? (extraPauseByShard.get(s.index) ?? 0)
          : ((extraPauseByShard as Readonly<Record<number, number>>)[s.index] ?? 0);
      if (!finiteNum(extra) || extra < 0) {
        throw new Error(`invalid extra pause ${extra}ms on shard ${s.shardId}`);
      }
      return {
        shardId: s.shardId,
        rawDurationMs: s.rawDurationMs,
        keepStartMs: s.keepStartMs,
        keepEndMs: s.keepEndMs,
        pauseAfterMs: s.pauseAfterMs + extra,
      };
    });
    return AudioTimeTransformTable.build(inputs);
  }

  /**
   * 分片本地原始时间 → 输出时间。落在被裁剪区域内会抛错（“裁剪不得切到语音”）。
   * 运算顺序固定为 `(concatOffset + raw) - trimHead`，与 V1 `compile()` 的浮点结果逐位一致。
   */
  localToOutput(shardIndex: number, localRawMs: number): number {
    const s = this.shards[shardIndex];
    if (!s) throw new Error(`unknown shard index ${shardIndex}`);
    if (!finiteNum(localRawMs) || localRawMs < s.keepStartMs || localRawMs > s.keepEndMs) {
      throw new Error(`trim cuts speech: shard ${s.shardId} raw ${localRawMs}ms outside kept [${s.keepStartMs}, ${s.keepEndMs}]`);
    }
    return s.concatOffsetMs + localRawMs - s.keepStartMs;
  }

  /** 全部原始音频顺序拼接坐标 → 输出时间（跨分片接缝优先命中处于保留窗口内的分片）。 */
  globalRawToOutput(globalRawMs: number): number {
    const inKept = this.shards.find(
      (x) => globalRawMs >= x.rawOffsetMs + x.keepStartMs && globalRawMs <= x.rawOffsetMs + x.keepEndMs
    );
    if (inKept) {
      return this.localToOutput(inKept.index, globalRawMs - inKept.rawOffsetMs);
    }
    const s = this.shards.find((x) => globalRawMs >= x.rawOffsetMs && globalRawMs <= x.rawOffsetMs + x.rawDurationMs);
    if (!s) throw new Error(`raw time ${globalRawMs}ms outside concatenated audio`);
    return this.localToOutput(s.index, globalRawMs - s.rawOffsetMs);
  }

  /** 输出时间 → 分片本地原始时间；越界返回 null。 */
  outputToLocal(outputMs: number): OutputToSourceResult | null {
    if (!finiteNum(outputMs) || outputMs < 0 || outputMs > this.totalDurationMs) return null;
    for (const s of this.shards) {
      const keptEnd = s.concatOffsetMs + s.keptMs;
      if (outputMs < keptEnd || (s.index === this.shards.length - 1 && s.pauseAfterMs === 0)) {
        return { shardIndex: s.index, localRawMs: outputMs - s.concatOffsetMs + s.keepStartMs, inPause: false };
      }
      if (outputMs < keptEnd + s.pauseAfterMs) {
        return { shardIndex: s.index, localRawMs: s.keepEndMs, inPause: true };
      }
    }
    const last = this.shards[this.shards.length - 1]!;
    return { shardIndex: last.index, localRawMs: last.keepEndMs, inPause: true };
  }

  /** 与 `AlignedAudio.transforms` 同形（原始拼接坐标 → 输出坐标，斜率恒为 1）。 */
  toTransforms(): TransformSegment[] {
    return this.shards.map((s) => ({
      sourceStartMs: s.rawOffsetMs + s.keepStartMs,
      outputStartMs: s.concatOffsetMs,
      durationMs: s.keptMs,
    }));
  }
}

/** 直接消费后端 `AlignedAudio.transforms`：原始拼接坐标 → 输出时间；落入被裁/留白区返回 null。 */
export function rawToOutputViaTransforms(transforms: readonly TransformSegment[], rawMs: number): number | null {
  for (const t of transforms) {
    if (rawMs >= t.sourceStartMs && rawMs <= t.sourceStartMs + t.durationMs) {
      return t.outputStartMs + (rawMs - t.sourceStartMs);
    }
  }
  return null;
}

/** 输出时间 → 原始拼接坐标；落入留白区返回 null。 */
export function outputToRawViaTransforms(transforms: readonly TransformSegment[], outputMs: number): number | null {
  for (const t of transforms) {
    if (outputMs >= t.outputStartMs && outputMs <= t.outputStartMs + t.durationMs) {
      return t.sourceStartMs + (outputMs - t.outputStartMs);
    }
  }
  return null;
}

export interface ShardTokenSlice {
  shardIndex: number;
  /** 本分片对应的纯口语文本片段。 */
  text: string;
  /** 分片本地 UTF-16 `[startChar, endChar)` 与分片本地原始时间 `[startMs, endMs]`。 */
  tokens: readonly Token[];
}

export interface ResolvedOutputCue {
  cueId: string;
  startMs: number;
  endMs: number;
  startCodepoint: number;
  endCodepoint: number;
}

interface GlobalIndexedToken {
  shardIndex: number;
  globalStartChar: number;
  globalEndChar: number;
  localStartMs: number;
  localEndMs: number;
}

/**
 * 将预编译产出的 Unicode 码点 `<cue>`（含 `range` 与 `point`）经由唯一 `AudioTimeTransformTable`
 * 一次性映射为输出时间轴毫秒坐标（兼容跨分片拼接与首尾静音裁剪，绝不按字数比例插值）。
 */
export function resolvePrecompiledCuesWithTransformTable(
  cleanText: string,
  cues: readonly PrecompiledCue[],
  shardSlices: readonly ShardTokenSlice[],
  table: AudioTimeTransformTable
): ResolvedOutputCue[] {
  const joinedText = shardSlices.map((s) => s.text).join('');
  if (joinedText !== cleanText) {
    throw new Error('CUE_ALIGNMENT_MISMATCH: shard texts do not concatenate to cleanText');
  }
  const indexed: GlobalIndexedToken[] = [];
  let u16Offset = 0;
  for (const slice of shardSlices) {
    let prevChar = 0;
    let prevMs = 0;
    for (const tok of slice.tokens) {
      if (
        !Number.isInteger(tok.startChar) ||
        !Number.isInteger(tok.endChar) ||
        tok.startChar < prevChar ||
        tok.endChar <= tok.startChar ||
        tok.endChar > slice.text.length ||
        !finiteNum(tok.startMs) ||
        !finiteNum(tok.endMs) ||
        tok.startMs < prevMs ||
        tok.endMs <= tok.startMs
      ) {
        throw new Error(`ALIGNMENT_DEGENERATE: invalid token bounds in shard ${slice.shardIndex}`);
      }
      indexed.push({
        shardIndex: slice.shardIndex,
        globalStartChar: u16Offset + tok.startChar,
        globalEndChar: u16Offset + tok.endChar,
        localStartMs: tok.startMs,
        localEndMs: tok.endMs,
      });
      prevChar = tok.endChar;
      prevMs = tok.endMs;
    }
    u16Offset += slice.text.length;
  }
  if (indexed.length === 0) {
    throw new Error('ALIGNMENT_DEGENERATE: empty token list');
  }

  const totalCp = codepointLength(cleanText);
  return cues.map((cue) => {
    if (cue.kind === 'point') {
      const cp = cue.startCodepoint;
      if (cp < 0 || cp > totalCp) {
        throw new Error(`CUE_ALIGNMENT_MISMATCH: point cue ${cue.cueId} out of bounds`);
      }
      if (cp === 0) {
        const first = indexed[0]!;
        const tMs = table.localToOutput(first.shardIndex, first.localStartMs);
        return { cueId: cue.cueId, startMs: tMs, endMs: tMs, startCodepoint: cp, endCodepoint: cp };
      }
      if (cp === totalCp) {
        const last = indexed[indexed.length - 1]!;
        const tMs = table.localToOutput(last.shardIndex, last.localEndMs);
        return { cueId: cue.cueId, startMs: tMs, endMs: tMs, startCodepoint: cp, endCodepoint: cp };
      }
      const u16Pos = codepointToUtf16Index(cleanText, cp);
      const splitMid = indexed.find((t) => t.globalStartChar < u16Pos && u16Pos < t.globalEndChar);
      if (splitMid) {
        throw new Error(`CUE_ALIGNMENT_MISMATCH: point cue ${cue.cueId} splits multi-char token; refusing to guess`);
      }
      const nextTok = indexed.find((t) => t.globalStartChar >= u16Pos);
      if (nextTok) {
        const tMs = table.localToOutput(nextTok.shardIndex, nextTok.localStartMs);
        return { cueId: cue.cueId, startMs: tMs, endMs: tMs, startCodepoint: cp, endCodepoint: cp };
      }
      const last = indexed[indexed.length - 1]!;
      const tMs = table.localToOutput(last.shardIndex, last.localEndMs);
      return { cueId: cue.cueId, startMs: tMs, endMs: tMs, startCodepoint: cp, endCodepoint: cp };
    }

    const startChar = codepointToUtf16Index(cleanText, cue.startCodepoint);
    const endChar = codepointToUtf16Index(cleanText, cue.endCodepoint);
    const spanTokens = indexed.filter((t) => t.globalStartChar >= startChar && t.globalEndChar <= endChar);
    const first = spanTokens[0];
    const last = spanTokens[spanTokens.length - 1];
    if (!first || !last || first.globalStartChar !== startChar || last.globalEndChar !== endChar) {
      throw new Error(`CUE_ALIGNMENT_MISMATCH: no exact timestamp boundary for ${cue.cueId}; refusing to guess`);
    }
    for (let i = 1; i < spanTokens.length; i += 1) {
      const prev = spanTokens[i - 1]!;
      const curr = spanTokens[i]!;
      const gapStr = cleanText.slice(prev.globalEndChar, curr.globalStartChar);
      if (!/^[\s\p{P}]*$/u.test(gapStr)) {
        throw new Error(`CUE_ALIGNMENT_MISMATCH: unaligned spoken text inside ${cue.cueId}`);
      }
    }
    const startMs = table.localToOutput(first.shardIndex, first.localStartMs);
    const endMs = table.localToOutput(last.shardIndex, last.localEndMs);
    return {
      cueId: cue.cueId,
      startMs,
      endMs,
      startCodepoint: cue.startCodepoint,
      endCodepoint: cue.endCodepoint,
    };
  });
}

/**
 * 直接消费唯一 `AudioTimeTransformTable` 裁剪并拼接多分片 `AudioBuffer`（含采样率归一化与可选微淡入淡出）。
 * 确保输出 PCM 波形上任一语音采样点与 `table.localToOutput()` 毫秒坐标零漂移对齐。
 */
export function assembleShardsWithTransformTable(
  ctx: BaseAudioContext,
  table: AudioTimeTransformTable,
  buffers: ReadonlyMap<string, AudioBuffer>,
  options: { applyBoundaryFade?: boolean } = {}
): AudioBuffer {
  const pseudoTimeline: Timeline = {
    clips: table.shards.map((s) => ({
      id: s.shardId,
      text: '',
      durationMs: s.rawDurationMs,
      trimStartMs: s.keepStartMs,
      trimEndMs: s.keepEndMs,
      gapAfterMs: s.pauseAfterMs,
      offsetMs: s.concatOffsetMs,
      keptMs: s.keptMs,
      tokens: [],
      precision: 'word',
    })),
    cues: Object.create(null),
    initial: Object.create(null),
    spans: [],
    gates: [],
    durationMs: table.totalDurationMs,
  };
  return assembleAudio(ctx, pseudoTimeline, buffers, options);
}

/**
 * Resamples a mono/multi-channel PCM Float32Array linearly when source sample rate differs
 * from AudioContext sample rate (prevents crashes between 24kHz CosyVoice WAV and 48kHz devices).
 */
export function resampleChannelLinear(
  src: Float32Array,
  srcRate: number,
  dstRate: number
): Float32Array {
  if (srcRate === dstRate || src.length === 0) return src;
  const ratio = srcRate / dstRate;
  const dstLen = Math.max(1, Math.round(src.length / ratio));
  const out = new Float32Array(dstLen);
  for (let i = 0; i < dstLen; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = src[Math.min(src.length - 1, idx)]!;
    const s1 = src[Math.min(src.length - 1, idx + 1)]!;
    out[i] = s0 + (s1 - s0) * frac;
  }
  return out;
}

/**
 * Joins decoded clips at compiled positions with optional sample-rate normalization
 * and gentle 6ms/12ms click-free micro-fades on clip boundaries.
 * Gaps are explicit digital silence. Quantization is at most one sample per boundary.
 */
export function assembleAudio(
  ctx: BaseAudioContext,
  t: Timeline,
  buffers: ReadonlyMap<string, AudioBuffer>,
  options: { applyBoundaryFade?: boolean } = {}
): AudioBuffer {
  const rate = ctx.sampleRate;
  const channels = Math.max(...t.clips.map((c) => buffers.get(c.id)?.numberOfChannels ?? 0));
  if (!channels) throw new Error('no decoded audio');

  const totalSamples = Math.max(1, Math.ceil((t.durationMs * rate) / 1000));
  const dst = ctx.createBuffer(channels, totalSamples, rate);
  const fadeInSamples = options.applyBoundaryFade ? Math.round(rate * 0.006) : 0;
  const fadeOutSamples = options.applyBoundaryFade ? Math.round(rate * 0.012) : 0;

  for (const c of t.clips) {
    const src = buffers.get(c.id);
    if (!src || Math.abs(src.duration * 1000 - c.durationMs) > 4) {
      throw new Error(`decoded audio mismatch ${c.id}`);
    }

    const srcRate = src.sampleRate;
    const startSrc = Math.round((c.trimStartMs * srcRate) / 1000);
    const endSrc = Math.round((c.trimEndMs * srcRate) / 1000);
    if (endSrc > src.length || endSrc <= startSrc) {
      throw new Error(`audio range mismatch ${c.id}`);
    }

    const at = Math.round((c.offsetMs * rate) / 1000);
    for (let k = 0; k < channels; k += 1) {
      const rawSlice = src
        .getChannelData(Math.min(k, src.numberOfChannels - 1))
        .subarray(startSrc, endSrc);
      const alignedSlice = srcRate === rate ? rawSlice : resampleChannelLinear(rawSlice, srcRate, rate);
      const copyLen = Math.min(alignedSlice.length, dst.length - at);
      if (copyLen <= 0) throw new Error(`audio range mismatch ${c.id}`);

      const dstChan = dst.getChannelData(k);
      if (fadeInSamples > 0 || fadeOutSamples > 0) {
        for (let i = 0; i < copyLen; i += 1) {
          let gain = 1.0;
          if (fadeInSamples > 0 && i < fadeInSamples) {
            gain *= i / fadeInSamples;
          }
          if (fadeOutSamples > 0 && i >= copyLen - fadeOutSamples) {
            gain *= (copyLen - 1 - i) / fadeOutSamples;
          }
          dstChan[at + i] = alignedSlice[i]! * gain;
        }
      } else {
        dstChan.set(alignedSlice.subarray(0, copyLen), at);
      }
    }
  }

  return dst;
}

/**
 * Encodes an assembled `AudioBuffer` into a lossless 16-bit PCM RIFF WAV `Blob`.
 * Used by `Player` when `rate !== 1.0` so `HTMLAudioElement` (`preservesPitch = true`)
 * plays the EXACT same assembled timeline without chipmunk pitch distortion!
 */
export function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, Math.max(1, buffer.numberOfChannels));
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);

  const chans: Float32Array[] = [];
  for (let c = 0; c < numChannels; c += 1) {
    chans.push(buffer.getChannelData(c));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i += 1) {
    for (let c = 0; c < numChannels; c += 1) {
      const clamped = Math.max(-1, Math.min(1, chans[c]![i]!));
      const int16 = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
      view.setInt16(offset, int16, true);
      offset += 2;
    }
  }

  return new Blob([out], { type: 'audio/wav' });
}

/**
 * Progressive pre-buffering coordinator for streaming / multi-segment AI lessons:
 * Tracks which clips have decoded into memory and tells `Player` the highest contiguous
 * playable millisecond boundary so playback NEVER lets audio run ahead of unbuffered segments.
 */
export class ProgressiveAudioBufferTracker {
  private readyClipIds = new Set<string>();

  constructor(private readonly timeline: Timeline) {}

  markReady(clipId: string): void {
    this.readyClipIds.add(clipId);
  }

  isClipReady(clipId: string): boolean {
    return this.readyClipIds.has(clipId);
  }

  /** Highest contiguous timeline time (ms) from 0 where all preceding clips are decoded */
  getBufferedHorizonMs(): number {
    let horizon = 0;
    for (const c of this.timeline.clips) {
      if (!this.readyClipIds.has(c.id)) {
        break;
      }
      horizon = c.offsetMs + c.keptMs + (c.gapAfterMs ?? 0);
    }
    return Math.min(this.timeline.durationMs, horizon);
  }

  isFullyBuffered(): boolean {
    return this.timeline.clips.every((c) => this.readyClipIds.has(c.id));
  }
}
