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
  ratio: number; // 0..1 clamped from real HTMLAudioElement.currentTime / duration
}

export interface SpeakOptions {
  voice?: TtsVoice;
  rate?: number;
  onStart?: (meta: { durationMs: number | null; source: 'neural' | 'fallback' }) => void;
  onDuration?: (durationMs: number) => void;
  onProgress?: (progress: TtsProgressPayload) => void;
  onEnd?: () => void;
}

const FETCH_TIMEOUT_MS = 7500;
const PREFETCH_TIMEOUT_MS = 10000;
const MAX_BLOB_CACHE_ENTRIES = 128;
const VOICE_STORAGE_KEY = 'popbook_tts_voice';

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

  /** LRU-ordered Map<`${voice}|${spoken}`, blobObjectUrl> */
  private blobUrlCache = new Map<string, string>();
  /** Shared in-flight network requests Map<`${voice}|${spoken}`, Promise<string>> */
  private inflightMap = new Map<string, Promise<string>>();

  constructor() {
    this.installMobileAudioUnlockGuard();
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
    const timer = setTimeout(() => controller.abort(), timeoutMs);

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
        this.cacheBlobUrl(key, blobUrl);
        return blobUrl;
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

  /**
   * Pauses currently playing neural HTMLAudioElement in-place WITHOUT clearing currentTime
   * or triggering onEnd, enabling true millisecond-accurate resume().
   */
  public pause(): boolean {
    if (!this.audio || this.audio.paused || this.status !== 'playing' || !this.activeBlobUrl) {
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
   * Resumes a paused neural HTMLAudioElement from its exact paused millisecond and restarts onProgress.
   */
  public resume(): boolean {
    if (
      !this.isPausedMidSpeech ||
      this.pausedSessionSeq !== this.sessionSeq ||
      !this.audio ||
      !this.activeBlobUrl
    ) {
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

  /**
   * Immediately cuts any playing neural audio, pending fetch wait, or fallback Web Speech.
   * Guarantees zero audio overlap when jumping steps, pausing, or switching modes.
   */
  public stop(): void {
    this.sessionSeq += 1;
    this.clearSafetyTimer();
    this.stopProgressPump();
    this.isPausedMidSpeech = false;
    this.pausedSessionSeq = -1;
    this.activeOnProgress = null;
    this.activeFinishOnce = null;
    this.activeSpokenLength = 0;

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

    this.setStatus('idle');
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
   * so step transitions play in 0ms!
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
   * Speaks raw math subtitle/step text using neural TTS (with spoken-text cleaning),
   * falling back seamlessly to preferred local Chinese speechSynthesis if offline/blocked,
   * and NEVER blocking the animation timeline even if all audio APIs are unavailable.
   */
  public speak(rawText: string, options: SpeakOptions = {}): void {
    this.stop();

    const mySeq = this.sessionSeq;
    const voice: TtsVoice = options.voice ?? this.currentVoice;
    const rate = options.rate ?? this.currentRate;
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
      this.setStatus('idle');
      onEnd?.();
    };

    const spoken = toSpokenText(rawText);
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

    const audioEl = this.getAudioElement();
    if (!audioEl) {
      this.speakFallback(spoken, voice, rate, mySeq, finishOnce, emitStart, onProgress);
      return;
    }

    const cacheKey = `${voice}|${spoken}`;
    if (!this.blobUrlCache.has(cacheKey)) {
      this.setStatus('loading');
    }

    const abortController = new AbortController();
    this.activeSpeakAbort = abortController;

    const blobPromise = this.ensureFetchBlobUrl(spoken, voice, PREFETCH_TIMEOUT_MS);

    this.raceWithSpeakAbort(blobPromise, abortController.signal, FETCH_TIMEOUT_MS)
      .then((blobUrl) => {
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

        // Safety ceiling so a backgrounded mobile tab never stalls step progression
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
              // Ignore AbortError if triggered by stop(), otherwise fallback to Web Speech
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
      })
      .catch((err: unknown) => {
        if (mySeq !== this.sessionSeq) return;
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        this.speakFallback(spoken, voice, this.currentRate, mySeq, finishOnce, emitStart, onProgress);
      });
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
    this.audioUnlocked = false;
    this.blobUrlCache.clear();
    this.inflightMap.clear();
  }
}

export const ttsClient = new TtsClientSingleton();
