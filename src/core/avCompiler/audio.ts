import type { Timeline } from './compiler';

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
