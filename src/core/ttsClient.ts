import { toSpokenText } from './spokenText';

export type TtsVoice = 'xiaohe' | 'xiaoxiao' | 'yunxi';
export type TtsPlaybackStatus = 'idle' | 'loading' | 'playing';

export interface TtsVoiceOption {
  id: TtsVoice;
  label: string;
  desc: string;
}

export const TTS_VOICE_OPTIONS: TtsVoiceOption[] = [
  { id: 'xiaohe', label: '🌸 小何', desc: '温柔邻家姐姐' },
  { id: 'xiaoxiao', label: '✨ Vivi', desc: '灵动亲和女老师' },
  { id: 'yunxi', label: '🌟 逸辰', desc: '温润儒雅男老师' },
];

export interface TtsProgressPayload {
  currentTimeMs: number;
  durationMs: number | null;
  ratio: number; // 0..1 clamped from real active audio playback progress
}

export interface AudioTrimWindow {
  speechStartSec: number;
  speechEndSec: number;
  durationSec: number;
}

/**
 * Pure PCM RMS silence-window detector: trims dead leading/trailing silence from CosyVoice MP3s
 * (typically 150-480ms each) while preserving a gentle 30ms attack + 60ms word decay tail so
 * consecutive teaching beats flow like a single continuous human explanation.
 */
export function detectActiveSpeechWindow(
  pcm: Float32Array,
  sampleRate: number
): AudioTrimWindow {
  const safeRate = Math.max(1, Math.floor(sampleRate || 24000));
  const durationSec = pcm.length / safeRate;
  if (!pcm.length || durationSec <= 0.3) {
    return { speechStartSec: 0, speechEndSec: Math.max(0, durationSec), durationSec: Math.max(0, durationSec) };
  }

  const frameSize = Math.max(1, Math.floor(safeRate * 0.01)); // 10ms RMS windows
  const rmsThreshold = 0.014; // ~-37 dB: skips digital/room floor while keeping soft consonants
  const totalFrames = Math.ceil(pcm.length / frameSize);
  let firstActiveFrame = -1;
  let lastActiveFrame = -1;

  for (let f = 0; f < totalFrames; f += 1) {
    const start = f * frameSize;
    const end = Math.min(pcm.length, start + frameSize);
    let sumSq = 0;
    for (let i = start; i < end; i += 1) {
      const v = pcm[i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - start));
    if (rms >= rmsThreshold) {
      if (firstActiveFrame === -1) firstActiveFrame = f;
      lastActiveFrame = f;
    }
  }

  if (firstActiveFrame === -1 || lastActiveFrame === -1) {
    return { speechStartSec: 0, speechEndSec: durationSec, durationSec };
  }

  const speechStartSec = Math.max(0, (firstActiveFrame * frameSize) / safeRate - 0.03);
  const speechEndSec = Math.min(durationSec, ((lastActiveFrame + 1) * frameSize) / safeRate + 0.06);

  if (speechEndSec - speechStartSec < 0.25) {
    return { speechStartSec: 0, speechEndSec: durationSec, durationSec };
  }

  return {
    speechStartSec: Number(speechStartSec.toFixed(4)),
    speechEndSec: Number(speechEndSec.toFixed(4)),
    durationSec: Number(durationSec.toFixed(4)),
  };
}

export interface SpeakOptions {
  voice?: TtsVoice;
  rate?: number;
  onStart?: (meta: { durationMs: number | null; source: 'neural' | 'fallback' }) => void;
  onDuration?: (durationMs: number) => void;
  onProgress?: (progress: TtsProgressPayload) => void;
  onEnd?: () => void;
}

const FETCH_TIMEOUT_MS = 10000;
const PREFETCH_TIMEOUT_MS = 16000;
const DECODE_TIMEOUT_MS = 2500;
const AUDIO_CTX_RESUME_TIMEOUT_MS = 400;
const MAX_BLOB_CACHE_ENTRIES = 128;
const MAX_DECODED_BUFFER_ENTRIES = 32;
const VOICE_STORAGE_KEY = 'popbook_tts_voice';

interface DecodedAudioEntry {
  buffer: AudioBuffer;
  trim: AudioTrimWindow;
}

export function readSavedTtsVoice(): TtsVoice {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(VOICE_STORAGE_KEY);
      if (saved === 'xiaohe' || saved === 'xiaoxiao' || saved === 'yunxi') {
        return saved;
      }
    }
  } catch {
    // Ignore storage access errors in restricted webviews
  }
  return 'xiaohe';
}

export function saveTtsVoice(voice: TtsVoice): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(VOICE_STORAGE_KEY, voice);
    }
  } catch {
    // Ignore storage access errors
  }
}

export function pickPreferredChineseVoice(
  voices: SpeechSynthesisVoice[],
  targetVoice: TtsVoice
): SpeechSynthesisVoice | undefined {
  if (!voices || voices.length === 0) return undefined;

  const chineseVoices = voices.filter(
    (v) => /^(zh|cmn)/i.test(v.lang) || /Chinese|中文|普通话|Xiaoxiao|Xiaoyi|Yunxi|Ting|Meijia/i.test(v.name)
  );
  if (chineseVoices.length === 0) return undefined;

  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    let score = 0;
    const name = v.name || '';
    const lang = v.lang || '';

    if (targetVoice === 'yunxi' && /Yunxi|Yunjian|Kangkang/i.test(name)) {
      score += 120;
    } else if (targetVoice === 'xiaohe' && /Xiaoyi|Xiaoxiao/i.test(name)) {
      score += /Xiaoyi/i.test(name) ? 130 : 120;
    } else if (targetVoice === 'xiaoxiao' && /Xiaoxiao|Xiaoyi/i.test(name)) {
      score += /Xiaoxiao/i.test(name) ? 130 : 120;
    }

    if (/Xiaoyi|Xiaoxiao|Yunxi/i.test(name)) score += 80;
    if (/Natural|Neural/i.test(name)) score += 60;
    if (/Enhanced|Premium/i.test(name)) score += 40;
    if (/Tingting|Ting-Ting|Meijia|Mei-Jia|Sin-ji/i.test(name)) score += 25;
    if (/^zh[-_]CN$/i.test(lang)) score += 15;
    if (v.localService) score += 5;

    return score;
  };

  return [...chineseVoices].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0];
}

function applyPitchPreservingRate(el: HTMLAudioElement, rate: number): void {
  const safeRate = Math.min(2.0, Math.max(0.5, Number.isFinite(rate) ? rate : 1));
  el.defaultPlaybackRate = safeRate;
  el.playbackRate = safeRate;

  if ('preservesPitch' in el) {
    el.preservesPitch = true;
  }
  const vendorEl = el as HTMLAudioElement & {
    webkitPreservesPitch?: boolean;
    mozPreservesPitch?: boolean;
  };
  if ('webkitPreservesPitch' in vendorEl) {
    vendorEl.webkitPreservesPitch = true;
  }
  if ('mozPreservesPitch' in vendorEl) {
    vendorEl.mozPreservesPitch = true;
  }
}

// Tiny 1-sample silent WAV (44 bytes) used solely to unlock iOS Safari / WeChat WebView Audio on first tap
const SILENT_UNLOCK_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

class TtsClientSingleton {
  private audio: HTMLAudioElement | null = null;
  private audioCtx: AudioContext | null = null;
  private audioUnlocked = false;
  private unlockListenersBound = false;
  private sessionSeq = 0;
  private activeSpeakAbort: AbortController | null = null;
  private safetyTimerId: ReturnType<typeof setTimeout> | null = null;
  private progressRafId: number | null = null;
  private isPausedMidSpeech = false;
  private pausedSessionSeq = -1;
  private activeOnProgress: ((progress: TtsProgressPayload) => void) | null = null;
  private activeFinishOnce: (() => void) | null = null;
  private activeSpokenLength = 0;
  private currentRate = 1;
  private currentVoice: TtsVoice = 'xiaohe';
  private activeBlobUrl: string | null = null;
  private status: TtsPlaybackStatus = 'idle';
  private listeners = new Set<(status: TtsPlaybackStatus) => void>();

  // Web Audio gapless silence-trimmed engine state (used for rate === 1 in real browsers)
  private isWebAudioActive = false;
  private activeBufferSource: AudioBufferSourceNode | null = null;
  private activeGainNode: GainNode | null = null;
  private activeWebAudioEntry: DecodedAudioEntry | null = null;
  private webAudioStartedAtCtxSec = 0;
  private webAudioOffsetSec = 0;

  /** LRU-ordered Map<`${voice}|${spoken}`, blobObjectUrl> */
  private blobUrlCache = new Map<string, string>();
  /** Raw Blob cache for lazy/pre-warmed Web Audio PCM decoding */
  private blobCache = new Map<string, Blob>();
  /** LRU-ordered pre-decoded PCM AudioBuffer + silence trim windows for 0ms gapless handoff */
  private decodedBufferCache = new Map<string, DecodedAudioEntry>();
  /** Shared in-flight decode promises */
  private decodeInflightMap = new Map<string, Promise<DecodedAudioEntry | null>>();
  /** Shared in-flight network requests Map<`${voice}|${spoken}`, Promise<string>> */
  private inflightMap = new Map<string, Promise<string>>();

  constructor() {
    this.installMobileAudioUnlockGuard();
  }

  private getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.audioCtx) return this.audioCtx;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (typeof Ctor !== 'function') return null;
    try {
      this.audioCtx = new Ctor();
      return this.audioCtx;
    } catch {
      return null;
    }
  }

  private cacheDecodedEntry(key: string, entry: DecodedAudioEntry): void {
    if (this.decodedBufferCache.has(key)) {
      this.decodedBufferCache.delete(key);
    }
    this.decodedBufferCache.set(key, entry);
    while (this.decodedBufferCache.size > MAX_DECODED_BUFFER_ENTRIES) {
      const oldestKey = this.decodedBufferCache.keys().next().value;
      if (!oldestKey) break;
      this.decodedBufferCache.delete(oldestKey);
    }
  }

  private decodeAudioForKey(key: string, blob?: Blob): Promise<DecodedAudioEntry | null> {
    const existing = this.decodedBufferCache.get(key);
    if (existing) {
      this.decodedBufferCache.delete(key);
      this.decodedBufferCache.set(key, existing);
      return Promise.resolve(existing);
    }
    const inflight = this.decodeInflightMap.get(key);
    if (inflight) return inflight;

    const ctx = this.getAudioContext();
    const targetBlob = blob ?? this.blobCache.get(key);
    if (!ctx || !targetBlob || typeof targetBlob.arrayBuffer !== 'function') {
      return Promise.resolve(null);
    }

    const p = targetBlob
      .arrayBuffer()
      .then((ab) => ctx.decodeAudioData(ab.slice(0)))
      .then((buffer) => {
        const pcm = buffer.numberOfChannels > 0 ? buffer.getChannelData(0) : new Float32Array(0);
        const trim = detectActiveSpeechWindow(pcm, buffer.sampleRate);
        const entry: DecodedAudioEntry = { buffer, trim };
        this.cacheDecodedEntry(key, entry);
        return entry;
      })
      .catch(() => null)
      .finally(() => {
        this.decodeInflightMap.delete(key);
      });

    this.decodeInflightMap.set(key, p);
    return p;
  }

  private recordAudioTelemetry(info: Record<string, unknown>): void {
    try {
      if (typeof window === 'undefined') return;
      const w = window as unknown as {
        __POPBOOK_TTS_PLAY_LOG__?: Array<Record<string, unknown>>;
        __POPBOOK_TTS_ACTIVE__?: Record<string, unknown>;
      };
      if (!Array.isArray(w.__POPBOOK_TTS_PLAY_LOG__)) {
        w.__POPBOOK_TTS_PLAY_LOG__ = [];
      }
      w.__POPBOOK_TTS_PLAY_LOG__.push(info);
      w.__POPBOOK_TTS_ACTIVE__ = info;
    } catch {
      // Ignore telemetry errors
    }
  }

  /**
   * Silently unlocks HTMLAudioElement & Web Speech on the user's first tap/click
   * in iOS Safari / Mobile WeChat WebView so subsequent async TTS playback is never muted.
   */
  public unlockAudio = (): void => {
    if (this.audioUnlocked) return;
    this.audioUnlocked = true;

    try {
      // Do not disturb active or in-flight speech sessions
      if (this.status === 'idle' && !this.activeSpeakAbort && typeof Audio !== 'undefined') {
        const el = this.getAudioElement();
        if (el && el.paused && !el.src) {
          const prevMuted = el.muted;
          el.muted = true;
          el.src = SILENT_UNLOCK_WAV_DATA_URI;
          const p = el.play();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              if (this.status === 'idle' && el.src === SILENT_UNLOCK_WAV_DATA_URI) {
                el.pause();
                el.currentTime = 0;
                el.removeAttribute('src');
              }
              el.muted = prevMuted;
            }).catch(() => {
              el.muted = prevMuted;
            });
          } else {
            el.muted = prevMuted;
          }
        }
      }
    } catch {
      // Ignore strict autoplay errors
    }

    try {
      const ctx = this.getAudioContext();
      if (ctx && ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    } catch {
      // Ignore Web Audio unlock errors
    }

    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis) {
        window.speechSynthesis.getVoices?.();
      }
    } catch {
      // Ignore Web Speech warmup errors
    }
  };

  private installMobileAudioUnlockGuard(): void {
    if (this.unlockListenersBound || typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    this.unlockListenersBound = true;

    const events = ['touchstart', 'pointerdown', 'click', 'keydown'] as const;
    const onFirstGesture = () => {
      this.unlockAudio();
      for (const ev of events) {
        window.removeEventListener(ev, onFirstGesture, true);
      }
    };

    for (const ev of events) {
      window.addEventListener(ev, onFirstGesture, { capture: true, passive: true });
    }

    // WeChat iOS built-in browser bridge hook
    document.addEventListener(
      'WeixinJSBridgeReady',
      () => {
        this.unlockAudio();
      },
      { once: true }
    );
  }

  private setStatus(next: TtsPlaybackStatus): void {
    if (this.status === next) return;
    this.status = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }

  public getStatus = (): TtsPlaybackStatus => {
    return this.status;
  };

  public subscribe = (listener: (status: TtsPlaybackStatus) => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private getAudioElement(): HTMLAudioElement | null {
    if (this.audio) return this.audio;
    if (typeof Audio === 'undefined') return null;
    const el = new Audio();
    el.preload = 'auto';
    this.audio = el;
    return el;
  }

  private clearSafetyTimer(): void {
    if (this.safetyTimerId !== null) {
      clearTimeout(this.safetyTimerId);
      this.safetyTimerId = null;
    }
  }

  private stopProgressPump(): void {
    if (this.progressRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.progressRafId);
    }
    this.progressRafId = null;
  }

  private emitAudioProgress(
    el: HTMLAudioElement,
    onProgress: ((progress: TtsProgressPayload) => void) | null,
    forceEnd = false
  ): void {
    if (!onProgress) return;
    const rawDurSec =
      typeof el.duration === 'number' && Number.isFinite(el.duration) && el.duration > 0
        ? el.duration
        : null;
    const rawCurSec =
      typeof el.currentTime === 'number' && Number.isFinite(el.currentTime) && el.currentTime >= 0
        ? el.currentTime
        : 0;
    const durationMs = rawDurSec !== null ? Math.round(rawDurSec * 1000) : null;
    const currentTimeMs = forceEnd && durationMs !== null ? durationMs : Math.round(rawCurSec * 1000);
    const ratio = forceEnd
      ? 1
      : rawDurSec !== null
        ? Math.max(0, Math.min(1, rawCurSec / rawDurSec))
        : 0;
    onProgress({ currentTimeMs, durationMs, ratio });
  }

  private startProgressPump(
    el: HTMLAudioElement,
    expectedSeq: number,
    onProgress: ((progress: TtsProgressPayload) => void) | null
  ): void {
    this.stopProgressPump();
    if (!onProgress) return;

    // Emit initial progress snapshot immediately
    if (expectedSeq === this.sessionSeq && !el.paused && !this.isPausedMidSpeech) {
      this.emitAudioProgress(el, onProgress, false);
    }

    if (typeof requestAnimationFrame !== 'function') {
      return;
    }

    const tick = () => {
      if (
        expectedSeq !== this.sessionSeq ||
        this.isPausedMidSpeech ||
        this.status !== 'playing' ||
        el.paused
      ) {
        this.progressRafId = null;
        return;
      }
      this.emitAudioProgress(el, onProgress, false);
      this.progressRafId = requestAnimationFrame(tick);
    };

    this.progressRafId = requestAnimationFrame(tick);
  }

  private cacheBlobUrl(key: string, url: string): void {
    if (this.blobUrlCache.has(key)) {
      this.blobUrlCache.delete(key);
    }
    this.blobUrlCache.set(key, url);

    while (this.blobUrlCache.size > MAX_BLOB_CACHE_ENTRIES) {
      const oldestKey = this.blobUrlCache.keys().next().value;
      if (!oldestKey) break;
      const evictedUrl = this.blobUrlCache.get(oldestKey);
      this.blobUrlCache.delete(oldestKey);
      this.blobCache.delete(oldestKey);
      if (evictedUrl && evictedUrl !== this.activeBlobUrl && typeof URL !== 'undefined') {
        try {
          URL.revokeObjectURL(evictedUrl);
        } catch {
          // Ignore revoke errors
        }
      }
    }
  }

  private getCachedBlobUrl(key: string): string | undefined {
    const existing = this.blobUrlCache.get(key);
    if (!existing) return undefined;
    // Refresh LRU order
    this.blobUrlCache.delete(key);
    this.blobUrlCache.set(key, existing);
    return existing;
  }

  private buildApiUrl(spoken: string, voice: TtsVoice): string {
    return `/api/tts?voice=${encodeURIComponent(voice)}&text=${encodeURIComponent(spoken)}`;
  }

  private ensureFetchBlobUrl(
    spoken: string,
    voice: TtsVoice,
    timeoutMs: number
  ): Promise<string> {
    const key = `${voice}|${spoken}`;
    const cached = this.getCachedBlobUrl(key);
    if (cached) {
      return Promise.resolve(cached);
    }

    const existingInflight = this.inflightMap.get(key);
    if (existingInflight) {
      return existingInflight;
    }

    if (typeof fetch === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      return Promise.reject(new Error('Fetch or Blob URL API unavailable'));
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const requestPromise = fetch(this.buildApiUrl(spoken, voice), {
      method: 'GET',
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`TTS HTTP ${res.status}`);
        }
        const contentType = res.headers.get('content-type') || '';
        if (!contentType.includes('audio') && !contentType.includes('octet-stream')) {
          throw new Error(`Unexpected TTS content-type: ${contentType}`);
        }
        const blob = await res.blob();
        if (!blob || blob.size < 128) {
          throw new Error('Empty TTS audio payload');
        }
        const blobUrl = URL.createObjectURL(blob);
        this.blobCache.set(key, blob);
        this.cacheBlobUrl(key, blobUrl);
        // Background PCM decode + silence-window detection so next beat fires in <2ms!
        void this.decodeAudioForKey(key, blob);
        return blobUrl;
      })
      .catch((err) => {
        if (timedOut) {
          throw new Error('TTS request timeout');
        }
        throw err;
      })
      .finally(() => {
        clearTimeout(timer);
        this.inflightMap.delete(key);
      });

    this.inflightMap.set(key, requestPromise);
    return requestPromise;
  }

  private raceWithSpeakAbort<T>(
    promise: Promise<T>,
    signal: AbortSignal,
    timeoutMs: number
  ): Promise<T> {
    if (signal.aborted) {
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    }

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error('TTS fetch timeout'));
      }, timeoutMs);

      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
      };

      signal.addEventListener('abort', onAbort, { once: true });

      promise.then(
        (val) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(val);
        },
        (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        }
      );
    });
  }

  private stopActiveWebAudioSource(): void {
    if (this.activeBufferSource) {
      this.activeBufferSource.onended = null;
      try {
        this.activeBufferSource.stop();
      } catch {
        // Ignore already-stopped source errors
      }
      try {
        this.activeBufferSource.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.activeBufferSource = null;
    }
    if (this.activeGainNode) {
      try {
        this.activeGainNode.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      this.activeGainNode = null;
    }
  }

  private getWebAudioActiveDurationSec(entry: DecodedAudioEntry): number {
    return Math.max(0.05, entry.trim.speechEndSec - entry.trim.speechStartSec);
  }

  private emitWebAudioProgress(
    ctx: AudioContext,
    entry: DecodedAudioEntry,
    onProgress: ((progress: TtsProgressPayload) => void) | null,
    forceEnd = false
  ): void {
    if (!onProgress) return;
    const activeDurSec = this.getWebAudioActiveDurationSec(entry);
    const elapsedSec = forceEnd
      ? activeDurSec
      : Math.max(0, Math.min(activeDurSec, this.webAudioOffsetSec + (ctx.currentTime - this.webAudioStartedAtCtxSec)));
    const durationMs = Math.round(activeDurSec * 1000);
    const currentTimeMs = Math.round(elapsedSec * 1000);
    const ratio = forceEnd ? 1 : Math.max(0, Math.min(1, elapsedSec / activeDurSec));
    onProgress({ currentTimeMs, durationMs, ratio });
  }

  private startWebAudioProgressPump(
    ctx: AudioContext,
    entry: DecodedAudioEntry,
    expectedSeq: number,
    onProgress: ((progress: TtsProgressPayload) => void) | null
  ): void {
    this.stopProgressPump();
    if (!onProgress) return;

    if (expectedSeq === this.sessionSeq && this.isWebAudioActive && !this.isPausedMidSpeech) {
      this.emitWebAudioProgress(ctx, entry, onProgress, false);
    }

    if (typeof requestAnimationFrame !== 'function') {
      return;
    }

    const tick = () => {
      if (
        expectedSeq !== this.sessionSeq ||
        this.isPausedMidSpeech ||
        !this.isWebAudioActive ||
        this.status !== 'playing'
      ) {
        this.progressRafId = null;
        return;
      }
      this.emitWebAudioProgress(ctx, entry, onProgress, false);
      this.progressRafId = requestAnimationFrame(tick);
    };

    this.progressRafId = requestAnimationFrame(tick);
  }

  private launchWebAudioSegment(
    ctx: AudioContext,
    entry: DecodedAudioEntry,
    offsetWithinActiveSec: number,
    mySeq: number,
    onProgress: ((progress: TtsProgressPayload) => void) | null,
    finishOnce: () => void
  ): void {
    this.stopActiveWebAudioSource();
    const activeDurSec = this.getWebAudioActiveDurationSec(entry);
    const clampedOffset = Math.max(0, Math.min(activeDurSec - 0.02, offsetWithinActiveSec));
    const remainingSec = Math.max(0.02, activeDurSec - clampedOffset);
    const bufferStartSec = entry.trim.speechStartSec + clampedOffset;

    const source = ctx.createBufferSource();
    source.buffer = entry.buffer;

    const gain = ctx.createGain();
    const now = ctx.currentTime;
    const fadeIn = Math.min(0.008, remainingSec * 0.15);
    const fadeOut = Math.min(0.018, remainingSec * 0.25);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(1.0, now + fadeIn);
    if (remainingSec > fadeIn + fadeOut) {
      gain.gain.setValueAtTime(1.0, now + remainingSec - fadeOut);
      gain.gain.linearRampToValueAtTime(0.001, now + remainingSec);
    }

    source.connect(gain);
    gain.connect(ctx.destination);

    this.activeBufferSource = source;
    this.activeGainNode = gain;
    this.activeWebAudioEntry = entry;
    this.isWebAudioActive = true;
    this.webAudioOffsetSec = clampedOffset;
    this.webAudioStartedAtCtxSec = now;

    source.onended = () => {
      if (mySeq !== this.sessionSeq || this.isPausedMidSpeech) return;
      this.stopProgressPump();
      this.isWebAudioActive = false;
      this.stopActiveWebAudioSource();
      this.emitWebAudioProgress(ctx, entry, onProgress, true);
      finishOnce();
    };

    this.clearSafetyTimer();
    this.safetyTimerId = setTimeout(finishOnce, Math.round(remainingSec * 1000) + 4500);

    source.start(now, bufferStartSec, remainingSec);
    this.startWebAudioProgressPump(ctx, entry, mySeq, onProgress);
  }

  /**
   * Returns current playback clock snapshot for both Web Audio and HTMLAudioElement
   * (used for diagnostics & pause/resume verification).
   */
  public getPlaybackClock(): { currentTimeSec: number; paused: boolean; backend: 'webaudio' | 'html_audio' | 'none' } {
    if (this.activeWebAudioEntry && this.audioCtx && (this.isWebAudioActive || this.isPausedMidSpeech)) {
      const activeDur = this.getWebAudioActiveDurationSec(this.activeWebAudioEntry);
      const elapsed = this.isPausedMidSpeech
        ? this.webAudioOffsetSec
        : Math.max(0, Math.min(activeDur, this.webAudioOffsetSec + (this.audioCtx.currentTime - this.webAudioStartedAtCtxSec)));
      return {
        currentTimeSec: Number(elapsed.toFixed(3)),
        paused: this.isPausedMidSpeech || !this.isWebAudioActive,
        backend: 'webaudio',
      };
    }
    if (this.audio) {
      return {
        currentTimeSec: Number((this.audio.currentTime || 0).toFixed(3)),
        paused: this.audio.paused,
        backend: 'html_audio',
      };
    }
    return { currentTimeSec: 0, paused: true, backend: 'none' };
  }

  /**
   * Pauses currently playing neural audio (Web Audio OR HTMLAudioElement) in-place WITHOUT
   * clearing currentTime or triggering onEnd, enabling true millisecond-accurate resume().
   */
  public pause(): boolean {
    if (this.status !== 'playing') {
      return false;
    }

    // 1) Web Audio gapless engine true millisecond pause
    if (this.isWebAudioActive && this.audioCtx && this.activeWebAudioEntry) {
      const activeDur = this.getWebAudioActiveDurationSec(this.activeWebAudioEntry);
      this.webAudioOffsetSec = Math.max(
        0,
        Math.min(activeDur, this.webAudioOffsetSec + (this.audioCtx.currentTime - this.webAudioStartedAtCtxSec))
      );
      this.stopProgressPump();
      this.clearSafetyTimer();
      this.isWebAudioActive = false;
      this.isPausedMidSpeech = true;
      this.pausedSessionSeq = this.sessionSeq;
      this.stopActiveWebAudioSource();
      this.setStatus('idle');
      return true;
    }

    // 2) HTMLAudioElement pause
    if (!this.audio || this.audio.paused || !this.activeBlobUrl) {
      return false;
    }
    this.stopProgressPump();
    this.clearSafetyTimer();
    try {
      this.audio.pause();
    } catch {
      return false;
    }
    this.isPausedMidSpeech = true;
    this.pausedSessionSeq = this.sessionSeq;
    this.setStatus('idle');
    return true;
  }

  /**
   * Resumes a paused neural audio (Web Audio OR HTMLAudioElement) from its exact paused millisecond.
   */
  public resume(): boolean {
    if (!this.isPausedMidSpeech || this.pausedSessionSeq !== this.sessionSeq) {
      return false;
    }

    // 1) Web Audio exact millisecond resume
    if (this.activeWebAudioEntry && this.audioCtx && this.activeFinishOnce) {
      const ctx = this.audioCtx;
      const entry = this.activeWebAudioEntry;
      const mySeq = this.sessionSeq;
      const onProg = this.activeOnProgress;
      const finishCb = this.activeFinishOnce;
      this.isPausedMidSpeech = false;
      this.pausedSessionSeq = -1;
      this.setStatus('playing');
      const startNow = () => {
        if (mySeq !== this.sessionSeq || this.isPausedMidSpeech) return;
        this.launchWebAudioSegment(ctx, entry, this.webAudioOffsetSec, mySeq, onProg, finishCb);
      };
      if (ctx.state === 'suspended') {
        void ctx.resume().then(startNow).catch(() => this.setStatus('idle'));
      } else {
        startNow();
      }
      return true;
    }

    // 2) HTMLAudioElement exact millisecond resume
    if (!this.audio || !this.activeBlobUrl) {
      return false;
    }
    const el = this.audio;
    const mySeq = this.sessionSeq;
    this.isPausedMidSpeech = false;
    this.pausedSessionSeq = -1;

    // Re-arm safety ceiling based on remaining duration
    const rawDurSec =
      typeof el.duration === 'number' && Number.isFinite(el.duration) && el.duration > 0
        ? el.duration
        : null;
    const rawCurSec =
      typeof el.currentTime === 'number' && Number.isFinite(el.currentTime) && el.currentTime >= 0
        ? el.currentTime
        : 0;
    const remainingMs =
      rawDurSec !== null
        ? Math.max(3000, Math.round(((rawDurSec - rawCurSec) * 1000) / Math.max(0.5, this.currentRate))) + 5000
        : Math.max(8000, Math.round((this.activeSpokenLength * 360) / Math.max(0.5, this.currentRate))) + 6000;
    this.clearSafetyTimer();
    if (this.activeFinishOnce) {
      const finishCb = this.activeFinishOnce;
      this.safetyTimerId = setTimeout(finishCb, remainingMs);
    }

    applyPitchPreservingRate(el, this.currentRate);
    this.setStatus('playing');
    try {
      const playPromise = el.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (mySeq !== this.sessionSeq || this.isPausedMidSpeech) return;
            this.startProgressPump(el, mySeq, this.activeOnProgress);
          })
          .catch(() => {
            if (mySeq !== this.sessionSeq) return;
            this.stopProgressPump();
            this.setStatus('idle');
          });
      } else {
        this.startProgressPump(el, mySeq, this.activeOnProgress);
      }
      return true;
    } catch {
      this.setStatus('idle');
      return false;
    }
  }

  private stopInternal(preserveStatus: boolean): void {
    this.sessionSeq += 1;
    this.clearSafetyTimer();
    this.stopProgressPump();
    this.isPausedMidSpeech = false;
    this.pausedSessionSeq = -1;
    this.activeOnProgress = null;
    this.activeFinishOnce = null;
    this.activeSpokenLength = 0;

    // Stop Web Audio source cleanly
    this.isWebAudioActive = false;
    this.activeWebAudioEntry = null;
    this.webAudioOffsetSec = 0;
    this.stopActiveWebAudioSource();

    if (this.activeSpeakAbort) {
      this.activeSpeakAbort.abort();
      this.activeSpeakAbort = null;
    }

    if (this.audio) {
      this.audio.onended = null;
      this.audio.onerror = null;
      this.audio.onloadedmetadata = null;
      try {
        this.audio.pause();
        this.audio.currentTime = 0;
      } catch {
        // Ignore media reset errors
      }
    }
    this.activeBlobUrl = null;

    if (typeof window !== 'undefined' && 'speechSynthesis' in window && window.speechSynthesis) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore speechSynthesis cancel errors
      }
    }

    if (!preserveStatus) {
      this.setStatus('idle');
    }
  }

  /**
   * Immediately cuts any playing neural audio, pending fetch wait, or fallback Web Speech.
   * Guarantees zero audio overlap when jumping steps, pausing, or switching modes.
   */
  public stop(): void {
    this.stopInternal(false);
  }

  /**
   * Updates playback speed in real time (0.75x / 1x / 1.25x) while preserving voice pitch!
   */
  public setRate(rate: number): void {
    this.currentRate = Math.min(2.0, Math.max(0.5, Number.isFinite(rate) ? rate : 1));
    if (this.audio && !this.audio.paused) {
      applyPitchPreservingRate(this.audio, this.currentRate);
    }
  }

  /**
   * Silently prefetches next step's neural TTS MP3 into the in-memory Blob URL cache
   * and starts background PCM decoding so step transitions play in 0ms!
   */
  public prefetch(rawText: string, voice: TtsVoice = this.currentVoice): Promise<void> {
    const spoken = toSpokenText(rawText);
    if (!spoken) return Promise.resolve();
    return this.ensureFetchBlobUrl(spoken, voice, PREFETCH_TIMEOUT_MS).then(
      () => undefined,
      () => undefined
    );
  }

  /**
   * Prefetches AND awaits PCM AudioBuffer decoding + silence-window detection for the
   * immediately upcoming beat so the beat handoff fires with <2ms latency and zero dead air.
   */
  public prepareNext(rawText: string, voice: TtsVoice = this.currentVoice): Promise<void> {
    const spoken = toSpokenText(rawText);
    if (!spoken) return Promise.resolve();
    const key = `${voice}|${spoken}`;
    return this.ensureFetchBlobUrl(spoken, voice, PREFETCH_TIMEOUT_MS)
      .then(() => this.decodeAudioForKey(key))
      .then(
        () => undefined,
        () => undefined
      );
  }

  /**
   * Speaks raw math subtitle/step text using neural TTS (with spoken-text cleaning),
   * falling back seamlessly to preferred local Chinese speechSynthesis if offline/blocked,
   * and NEVER blocking the animation timeline even if all audio APIs are unavailable.
   */
  public speak(rawText: string, options: SpeakOptions = {}): void {
    const voice: TtsVoice = options.voice ?? this.currentVoice;
    const rate = options.rate ?? this.currentRate;
    const spoken = toSpokenText(rawText);
    const cacheKey = `${voice}|${spoken}`;
    const hasWarmBuffer =
      Boolean(spoken) && Math.abs(rate - 1) < 0.01 && this.decodedBufferCache.has(cacheKey);
    const preservePlayingStatus = hasWarmBuffer && this.status === 'playing';

    this.stopInternal(preservePlayingStatus);

    const mySeq = this.sessionSeq;
    this.currentVoice = voice;
    this.currentRate = rate;
    const onEnd = options.onEnd;
    const onStart = options.onStart;
    const onDuration = options.onDuration;
    const onProgress = options.onProgress ?? null;

    let ended = false;
    let started = false;
    let reportedDurationMs: number | null = null;

    const emitDuration = (durationMs: number | null) => {
      if (mySeq !== this.sessionSeq || durationMs === null || !Number.isFinite(durationMs) || durationMs <= 0) {
        return;
      }
      if (reportedDurationMs === durationMs) return;
      reportedDurationMs = durationMs;
      onDuration?.(durationMs);
    };

    const emitStart = (durationMs: number | null, source: 'neural' | 'fallback') => {
      if (started || mySeq !== this.sessionSeq) return;
      started = true;
      if (durationMs !== null) {
        emitDuration(durationMs);
      }
      onStart?.({ durationMs, source });
    };

    const readAudioDurationMs = (el: HTMLAudioElement): number | null => {
      const rawDur = el.duration;
      if (typeof rawDur === 'number' && Number.isFinite(rawDur) && rawDur > 0) {
        return Math.round((rawDur * 1000) / Math.max(0.5, this.currentRate));
      }
      return null;
    };

    const finishOnce = () => {
      if (ended || mySeq !== this.sessionSeq) return;
      ended = true;
      this.clearSafetyTimer();
      this.stopProgressPump();
      this.isPausedMidSpeech = false;
      this.pausedSessionSeq = -1;
      this.activeOnProgress = null;
      this.activeFinishOnce = null;
      onEnd?.();
      if (mySeq === this.sessionSeq) {
        this.setStatus('idle');
      }
    };

    this.activeOnProgress = onProgress;
    this.activeFinishOnce = finishOnce;
    this.activeSpokenLength = spoken.length;

    if (!spoken) {
      setTimeout(() => {
        if (mySeq === this.sessionSeq) {
          onProgress?.({ currentTimeMs: 0, durationMs: 0, ratio: 1 });
        }
        finishOnce();
      }, 0);
      return;
    }

    // ---- Fast-Path: Pre-decoded Web Audio Gapless Silence-Trimmed Playback (0ms handoff at 1.0x!) ----
    const playViaWebAudio = (ctx: AudioContext, entry: DecodedAudioEntry): boolean => {
      if (mySeq !== this.sessionSeq) return true;
      const activeDurMs = Math.round(this.getWebAudioActiveDurationSec(entry) * 1000);
      const startSegment = () => {
        if (mySeq !== this.sessionSeq || this.isPausedMidSpeech) return;
        this.setStatus('playing');
        this.recordAudioTelemetry({
          text: spoken,
          backend: 'webaudio',
          startPerfMs: typeof performance !== 'undefined' ? Math.round(performance.now()) : Date.now(),
          speechStartSec: entry.trim.speechStartSec,
          speechEndSec: entry.trim.speechEndSec,
          rawDurationSec: entry.trim.durationSec,
          activeDurationMs: activeDurMs,
        });
        emitStart(activeDurMs, 'neural');
        this.launchWebAudioSegment(ctx, entry, 0, mySeq, onProgress, finishOnce);
      };

      if (ctx.state === 'running') {
        startSegment();
        return true;
      }
      if (ctx.state === 'suspended') {
        let resumeSettled = false;
        const fallbackFromSuspended = () => {
          if (resumeSettled || mySeq !== this.sessionSeq) return;
          resumeSettled = true;
          const fallbackUrl = this.getCachedBlobUrl(cacheKey);
          const fallbackEl = this.getAudioElement();
          if (fallbackUrl && fallbackEl) {
            playViaHtmlAudio(fallbackEl, fallbackUrl);
          } else {
            this.speakFallback(spoken, voice, this.currentRate, mySeq, finishOnce, emitStart, onProgress);
          }
        };
        const resumeGuard = setTimeout(fallbackFromSuspended, AUDIO_CTX_RESUME_TIMEOUT_MS);
        ctx
          .resume()
          .then(() => {
            clearTimeout(resumeGuard);
            if (resumeSettled || mySeq !== this.sessionSeq) return;
            resumeSettled = true;
            if (ctx.state === 'running') {
              startSegment();
            } else {
              const fallbackUrl = this.getCachedBlobUrl(cacheKey);
              const fallbackEl = this.getAudioElement();
              if (fallbackUrl && fallbackEl) {
                playViaHtmlAudio(fallbackEl, fallbackUrl);
              } else {
                this.speakFallback(spoken, voice, this.currentRate, mySeq, finishOnce, emitStart, onProgress);
              }
            }
          })
          .catch(() => {
            clearTimeout(resumeGuard);
            fallbackFromSuspended();
          });
        return true;
      }
      return false;
    };

    const playViaHtmlAudio = (audioEl: HTMLAudioElement, blobUrl: string) => {
      if (mySeq !== this.sessionSeq) return;

      this.activeBlobUrl = blobUrl;
      audioEl.onended = null;
      audioEl.onerror = null;
      audioEl.onloadedmetadata = null;

      audioEl.src = blobUrl;
      applyPitchPreservingRate(audioEl, this.currentRate);

      audioEl.onloadedmetadata = () => {
        if (mySeq !== this.sessionSeq) return;
        applyPitchPreservingRate(audioEl, this.currentRate);
        emitDuration(readAudioDurationMs(audioEl));
        if (!audioEl.paused && !this.isPausedMidSpeech) {
          this.emitAudioProgress(audioEl, onProgress, false);
        }
      };

      audioEl.onended = () => {
        if (mySeq !== this.sessionSeq) return;
        this.stopProgressPump();
        this.emitAudioProgress(audioEl, onProgress, true);
        this.activeBlobUrl = null;
        finishOnce();
      };

      audioEl.onerror = () => {
        if (mySeq !== this.sessionSeq) return;
        this.stopProgressPump();
        this.activeBlobUrl = null;
        this.speakFallback(spoken, voice, this.currentRate, mySeq, finishOnce, emitStart, onProgress);
      };

      const maxAudioMs = Math.max(8000, Math.round((spoken.length * 360) / this.currentRate)) + 6000;
      this.clearSafetyTimer();
      this.safetyTimerId = setTimeout(finishOnce, maxAudioMs);

      this.setStatus('playing');
      const playPromise = audioEl.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise
          .then(() => {
            if (mySeq !== this.sessionSeq || this.isPausedMidSpeech) return;
            emitStart(readAudioDurationMs(audioEl), 'neural');
            this.startProgressPump(audioEl, mySeq, onProgress);
          })
          .catch((err: unknown) => {
            if (mySeq !== this.sessionSeq) return;
            if (err instanceof DOMException && err.name === 'AbortError') {
              return;
            }
            this.clearSafetyTimer();
            this.stopProgressPump();
            this.activeBlobUrl = null;
            this.speakFallback(spoken, voice, this.currentRate, mySeq, finishOnce, emitStart, onProgress);
          });
      } else {
        emitStart(readAudioDurationMs(audioEl), 'neural');
        this.startProgressPump(audioEl, mySeq, onProgress);
      }
    };

    // Instant synchronous start if PCM AudioBuffer is already pre-decoded in RAM!
    if (hasWarmBuffer) {
      const ctx = this.getAudioContext();
      const entry = this.decodedBufferCache.get(cacheKey);
      if (ctx && entry && playViaWebAudio(ctx, entry)) {
        return;
      }
    }

    const audioEl = this.getAudioElement();
    const webAudioCtx = Math.abs(this.currentRate - 1) < 0.01 ? this.getAudioContext() : null;
    if (!audioEl && !webAudioCtx) {
      this.speakFallback(spoken, voice, rate, mySeq, finishOnce, emitStart, onProgress);
      return;
    }

    if (!this.blobUrlCache.has(cacheKey)) {
      this.setStatus('loading');
    }

    const abortController = new AbortController();
    this.activeSpeakAbort = abortController;

    const joinedExistingInflight = !this.blobUrlCache.has(cacheKey) && this.inflightMap.has(cacheKey);

    const fetchAndPlay = (allowFreshRetry: boolean): void => {
      if (mySeq !== this.sessionSeq || abortController.signal.aborted) return;

      const blobPromise = this.ensureFetchBlobUrl(spoken, voice, PREFETCH_TIMEOUT_MS);

      this.raceWithSpeakAbort(blobPromise, abortController.signal, FETCH_TIMEOUT_MS)
        .then(async (blobUrl) => {
          if (mySeq !== this.sessionSeq || abortController.signal.aborted) return;

          // Try silence-trimmed Web Audio engine first at 1.0x for seamless zero-stutter transitions,
          // bounded by DECODE_TIMEOUT_MS so stalled PCM decoding falls back cleanly to HTMLAudioElement.
          if (webAudioCtx && Math.abs(this.currentRate - 1) < 0.01) {
            const decoded = await this.raceWithSpeakAbort(
              this.decodeAudioForKey(cacheKey),
              abortController.signal,
              DECODE_TIMEOUT_MS
            ).catch(() => null);
            if (mySeq !== this.sessionSeq || abortController.signal.aborted) return;
            if (decoded && playViaWebAudio(webAudioCtx, decoded)) {
              return;
            }
          }

          if (audioEl) {
            playViaHtmlAudio(audioEl, blobUrl);
          } else {
            this.speakFallback(spoken, voice, this.currentRate, mySeq, finishOnce, emitStart, onProgress);
          }
        })
        .catch(() => {
          // CRITICAL: Only suppress recovery when THIS speak() call was explicitly aborted via stop()/new speak().
          // A shared prefetch AbortError/timeout must NEVER trap status in 'loading'!
          if (mySeq !== this.sessionSeq || abortController.signal.aborted) {
            return;
          }
          if (allowFreshRetry) {
            // If we joined an older in-flight prefetch that timed out/failed, retry once cleanly before fallback
            this.inflightMap.delete(cacheKey);
            fetchAndPlay(false);
            return;
          }
          this.speakFallback(spoken, voice, this.currentRate, mySeq, finishOnce, emitStart, onProgress);
        });
    };

    fetchAndPlay(joinedExistingInflight);
  }

  private speakFallback(
    spoken: string,
    voice: TtsVoice,
    rate: number,
    mySeq: number,
    finishOnce: () => void,
    emitStart?: (durationMs: number | null, source: 'neural' | 'fallback') => void,
    onProgress?: ((progress: TtsProgressPayload) => void) | null
  ): void {
    if (mySeq !== this.sessionSeq) return;

    if (
      typeof window === 'undefined' ||
      !('speechSynthesis' in window) ||
      !window.speechSynthesis ||
      typeof SpeechSynthesisUtterance === 'undefined'
    ) {
      setTimeout(() => {
        if (mySeq === this.sessionSeq) {
          onProgress?.({ currentTimeMs: 0, durationMs: 0, ratio: 1 });
        }
        finishOnce();
      }, 0);
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(spoken);
      utter.lang = 'zh-CN';
      utter.rate = Math.min(1.4, Math.max(0.7, rate * 1.02));

      const voices = window.speechSynthesis.getVoices?.() ?? [];
      const preferred = pickPreferredChineseVoice(voices, voice);
      if (preferred) {
        utter.voice = preferred;
      }

      const estimatedDurationMs = Math.max(
        1800,
        Math.round((spoken.length * 210) / Math.max(0.7, rate))
      );

      utter.onend = () => {
        if (mySeq === this.sessionSeq) {
          onProgress?.({ currentTimeMs: estimatedDurationMs, durationMs: estimatedDurationMs, ratio: 1 });
        }
        finishOnce();
      };
      utter.onerror = () => finishOnce();

      const maxFallbackMs = Math.max(3500, Math.round((spoken.length * 220) / Math.max(0.7, rate))) + 5000;
      this.clearSafetyTimer();
      this.safetyTimerId = setTimeout(finishOnce, maxFallbackMs);

      this.setStatus('playing');
      emitStart?.(estimatedDurationMs, 'fallback');
      onProgress?.({ currentTimeMs: 0, durationMs: estimatedDurationMs, ratio: 0 });
      window.speechSynthesis.speak(utter);
    } catch {
      setTimeout(finishOnce, 0);
    }
  }

  /** Test helper to reset internal state between unit tests */
  public _resetForTests(): void {
    this.stop();
    this.audio = null;
    this.audioCtx = null;
    this.audioUnlocked = false;
    this.blobUrlCache.clear();
    this.blobCache.clear();
    this.decodedBufferCache.clear();
    this.decodeInflightMap.clear();
    this.inflightMap.clear();
  }
}

export const ttsClient = new TtsClientSingleton();
if (typeof window !== 'undefined') {
  (window as unknown as { __POPBOOK_TTS_CLOCK__?: () => ReturnType<TtsClientSingleton['getPlaybackClock']> }).__POPBOOK_TTS_CLOCK__ =
    () => ttsClient.getPlaybackClock();
}
