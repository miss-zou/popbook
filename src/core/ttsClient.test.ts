import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  detectActiveSpeechWindow,
  pickPreferredChineseVoice,
  readSavedTtsVoice,
  TTS_VOICE_OPTIONS,
  ttsClient,
  TtsPlaybackStatus,
} from './ttsClient';

describe('ttsClient — 全局单例高响应语音播放器与降级兜底测试', () => {
  const origFetch = globalThis.fetch;
  const origAudio = globalThis.Audio;
  const origURL = globalThis.URL;

  beforeEach(() => {
    ttsClient._resetForTests();
  });

  afterEach(() => {
    ttsClient._resetForTests();
    globalThis.fetch = origFetch;
    globalThis.Audio = origAudio;
    globalThis.URL = origURL;
    vi.restoreAllMocks();
  });

  it('默认音色为最温柔的 xiaohe（🌸 小何），并暴露三款超拟人温度老师音色胶囊', () => {
    expect(readSavedTtsVoice()).toBe('xiaohe');
    expect(TTS_VOICE_OPTIONS.map((o) => o.id)).toEqual(['xiaohe', 'xiaoxiao', 'yunxi']);
    expect(TTS_VOICE_OPTIONS.map((o) => o.label)).toEqual(['🌸 小何', '✨ Vivi', '🌟 逸辰']);
  });

  it('pickPreferredChineseVoice 优先挑选 Xiaoyi / Xiaoxiao / Yunxi / Natural / Enhanced 中文音色', () => {
    const mockVoices = [
      { name: 'Alex', lang: 'en-US', localService: true, default: false, voiceURI: 'alex' },
      { name: 'Sin-ji', lang: 'zh-HK', localService: true, default: false, voiceURI: 'sinji' },
      {
        name: 'Ting-Ting',
        lang: 'zh-CN',
        localService: true,
        default: true,
        voiceURI: 'tingting',
      },
      {
        name: 'Microsoft Xiaoyi Online (Natural) - Chinese (Mainland)',
        lang: 'zh-CN',
        localService: false,
        default: false,
        voiceURI: 'xiaoyi',
      },
      {
        name: 'Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)',
        lang: 'zh-CN',
        localService: false,
        default: false,
        voiceURI: 'xiaoxiao',
      },
      {
        name: 'Microsoft Yunxi Online (Natural) - Chinese (Mainland)',
        lang: 'zh-CN',
        localService: false,
        default: false,
        voiceURI: 'yunxi',
      },
    ] as SpeechSynthesisVoice[];

    expect(pickPreferredChineseVoice(mockVoices, 'xiaohe')?.voiceURI).toBe('xiaoyi');
    expect(pickPreferredChineseVoice(mockVoices, 'xiaoxiao')?.voiceURI).toBe('xiaoxiao');
    expect(pickPreferredChineseVoice(mockVoices, 'yunxi')?.voiceURI).toBe('yunxi');
  });

  it('prefetch 与 speak 共享内存 Blob 缓存，支持实时变速不变调，且切步绝不串音', async () => {
    let playCount = 0;
    let pauseCount = 0;

    class MockAudio {
      public src = '';
      public preload = 'auto';
      public currentTime = 0;
      public playbackRate = 1;
      public defaultPlaybackRate = 1;
      public preservesPitch = false;
      public paused = true;
      public onended: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public onloadedmetadata: (() => void) | null = null;

      constructor() {
        createdAudios.push(this);
      }

      play() {
        this.paused = false;
        playCount += 1;
        return Promise.resolve();
      }

      pause() {
        this.paused = true;
        pauseCount += 1;
      }
    }

    const createdAudios: MockAudio[] = [];

    const fetchMock = vi.fn().mockImplementation(async () => {
      const payload = new Uint8Array(512).fill(1);
      return new Response(payload, {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      });
    });

    globalThis.Audio = MockAudio as unknown as typeof Audio;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:mock-tts-audio');
    globalThis.URL.revokeObjectURL = vi.fn();

    // 1. Prefetch raw math sentence -> fetches cleaned spoken text once
    await ttsClient.prefetch('70x + 50x = 840', 'xiaoxiao');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const requestedUrl = String(fetchMock.mock.calls[0][0]);
    expect(decodeURIComponent(requestedUrl)).toContain('70 x 加 50 x 等于 840');

    // 2. Speak same sentence at 0.75x -> hits memory Blob cache (0 new network fetches!)
    let firstEnded = false;
    ttsClient.speak('70x + 50x = 840', {
      voice: 'xiaoxiao',
      rate: 0.75,
      onEnd: () => {
        firstEnded = true;
      },
    });

    await new Promise((r) => setTimeout(r, 15));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(playCount).toBe(1);
    const singletonAudio = createdAudios[0];
    expect(singletonAudio).toBeDefined();
    expect(singletonAudio.playbackRate).toBe(0.75);
    expect(singletonAudio.preservesPitch).toBe(true);

    // 3. Real-time speed switch to 1.25x mid-playback updates playbackRate immediately
    ttsClient.setRate(1.25);
    expect(singletonAudio.playbackRate).toBe(1.25);
    expect(singletonAudio.preservesPitch).toBe(true);

    // 4. Calling speak() for next step immediately stops previous sentence & never fires stale onEnd
    let secondEnded = false;
    ttsClient.speak('x = 7', {
      voice: 'xiaoxiao',
      rate: 1.25,
      onEnd: () => {
        secondEnded = true;
      },
    });
    expect(pauseCount).toBeGreaterThanOrEqual(1);
    expect(firstEnded).toBe(false);

    await new Promise((r) => setTimeout(r, 15));
    singletonAudio.onended?.();
    expect(firstEnded).toBe(false);
    expect(secondEnded).toBe(true);
  });

  it('当 /api/tts 离线报错且无 Web Speech 时，立即安全回调 onEnd 绝不卡死动画时间轴', async () => {
    class MockAudio {
      public src = '';
      public paused = true;
      play() {
        return Promise.resolve();
      }
      pause() {}
    }

    globalThis.Audio = MockAudio as unknown as typeof Audio;
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network offline'));

    let ended = false;
    ttsClient.speak('1号面 ⇔ 5号面', {
      voice: 'yunxi',
      rate: 1,
      onEnd: () => {
        ended = true;
      },
    });

    await new Promise((r) => setTimeout(r, 30));
    expect(ended).toBe(true);
    expect(ttsClient.getStatus()).toBe('idle');
  });

  it('暴露 subscribe / getStatus 状态流（idle -> loading -> playing -> idle）供顶栏实时微反馈', async () => {
    const observed: TtsPlaybackStatus[] = [];
    const unsubscribe = ttsClient.subscribe((st) => observed.push(st));

    let currentAudio: { onended: (() => void) | null } | null = null;
    class MockAudio {
      public src = '';
      public preload = 'auto';
      public currentTime = 0;
      public playbackRate = 1;
      public defaultPlaybackRate = 1;
      public preservesPitch = false;
      public paused = true;
      public onended: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public onloadedmetadata: (() => void) | null = null;
      constructor() {
        currentAudio = this;
      }
      play() {
        this.paused = false;
        return Promise.resolve();
      }
      pause() {
        this.paused = true;
      }
    }

    globalThis.Audio = MockAudio as unknown as typeof Audio;
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:cold-start-mp3');
    globalThis.fetch = vi.fn().mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 15));
      return new Response(new Uint8Array(512).fill(1), {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      });
    });

    expect(ttsClient.getStatus()).toBe('idle');
    ttsClient.speak('第 2｜3 列之间', { voice: 'xiaoxiao', rate: 1 });
    // Cold-start synthesis immediately enters 'loading'
    expect(ttsClient.getStatus()).toBe('loading');

    await new Promise((r) => setTimeout(r, 30));
    expect(ttsClient.getStatus()).toBe('playing');

    (currentAudio as { onended: (() => void) | null } | null)?.onended?.();
    expect(ttsClient.getStatus()).toBe('idle');
    expect(observed).toEqual(['loading', 'playing', 'idle']);
    unsubscribe();
  });

  it('unlockAudio 在首次用户手势时静默解锁移动端 iOS Safari / 微信 WebView Audio 且仅执行一次', async () => {
    let playCalls = 0;
    class UnlockMockAudio {
      public src = '';
      public preload = 'auto';
      public currentTime = 0;
      public muted = false;
      public paused = true;
      removeAttribute(attr: string) {
        if (attr === 'src') this.src = '';
      }
      play() {
        playCalls += 1;
        this.paused = false;
        return Promise.resolve();
      }
      pause() {
        this.paused = true;
      }
    }

    globalThis.Audio = UnlockMockAudio as unknown as typeof Audio;
    ttsClient.unlockAudio();
    ttsClient.unlockAudio();
    await new Promise((r) => setTimeout(r, 10));
    expect(playCalls).toBe(1);
    expect(ttsClient.getStatus()).toBe('idle');
  });

  it('在神经网络音频播放与元数据加载时准确触发 onStart 和 onDuration（按倍速换算真实时长）', async () => {
    let created: { duration: number; onloadedmetadata: (() => void) | null; onended: (() => void) | null } | null = null;
    class DurationMockAudio {
      public src = '';
      public preload = 'auto';
      public currentTime = 0;
      public playbackRate = 1;
      public defaultPlaybackRate = 1;
      public preservesPitch = false;
      public paused = true;
      public duration = Number.NaN;
      public onended: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public onloadedmetadata: (() => void) | null = null;
      constructor() {
        created = this;
      }
      play() {
        this.paused = false;
        return Promise.resolve();
      }
      pause() {
        this.paused = true;
      }
    }

    globalThis.Audio = DurationMockAudio as unknown as typeof Audio;
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:duration-sync-mp3');
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(new Uint8Array(512).fill(1), {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      })
    );

    const starts: Array<{ durationMs: number | null; source: string }> = [];
    const durations: number[] = [];

    ttsClient.speak('第一步，先读懂题意。', {
      voice: 'xiaoxiao',
      rate: 1.25,
      onStart: (meta) => starts.push(meta),
      onDuration: (ms) => durations.push(ms),
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(starts).toEqual([{ durationMs: null, source: 'neural' }]);
    expect(durations).toEqual([]);

    // Metadata arrives with 5.0s raw duration -> at 1.25x playbackRate, actual duration is 4000ms
    const audioRef = created as { duration: number; onloadedmetadata: (() => void) | null } | null;
    if (audioRef) {
      audioRef.duration = 5.0;
      audioRef.onloadedmetadata?.();
    }
    expect(durations).toEqual([4000]);
  });

  it('在降级 Web Speech 兜底播报时按字数估算 durationMs 并触发 onStart/onDuration', async () => {
    const origWindow = globalThis.window;
    const origUtter = globalThis.SpeechSynthesisUtterance;
    const spokenUtters: Array<{ text: string; onend: (() => void) | null }> = [];

    class MockUtterance {
      public text: string;
      public lang = '';
      public rate = 1;
      public voice: SpeechSynthesisVoice | null = null;
      public onend: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      constructor(t: string) {
        this.text = t;
      }
    }

    (globalThis as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance =
      MockUtterance;
    (globalThis as unknown as { window: unknown }).window = {
      ...(origWindow || {}),
      speechSynthesis: {
        cancel: vi.fn(),
        getVoices: () => [],
        speak: (u: { text: string; onend: (() => void) | null }) => {
          spokenUtters.push(u);
        },
      },
    };
    globalThis.Audio = undefined as unknown as typeof Audio;

    const starts: Array<{ durationMs: number | null; source: string }> = [];
    const durations: number[] = [];

    try {
      ttsClient.speak('第一步，先读懂题意，再找关键条件！', {
        voice: 'xiaohe',
        rate: 1,
        onStart: (m) => starts.push(m),
        onDuration: (ms) => durations.push(ms),
      });

      expect(spokenUtters).toHaveLength(1);
      expect(starts).toHaveLength(1);
      expect(starts[0].source).toBe('fallback');
      expect(starts[0].durationMs).toBeGreaterThanOrEqual(1800);
      expect(durations).toEqual([starts[0].durationMs]);
      spokenUtters[0].onend?.();
      expect(ttsClient.getStatus()).toBe('idle');
    } finally {
      (globalThis as unknown as { window: unknown }).window = origWindow;
      (globalThis as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance =
        origUtter;
    }
  });

  it('支持真实音频 onProgress（currentTime / duration）与真 pause()/resume() 断点续播，并在 ended 前补发 ratio=1', async () => {
    let created: {
      currentTime: number;
      duration: number;
      paused: boolean;
      playCalls: number;
      pauseCalls: number;
      onloadedmetadata: (() => void) | null;
      onended: (() => void) | null;
    } | null = null;

    class ProgressPauseMockAudio {
      public src = '';
      public preload = 'auto';
      public currentTime = 0;
      public duration = 4.0;
      public playbackRate = 1;
      public defaultPlaybackRate = 1;
      public preservesPitch = false;
      public paused = true;
      public playCalls = 0;
      public pauseCalls = 0;
      public onended: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public onloadedmetadata: (() => void) | null = null;
      constructor() {
        created = this;
      }
      play() {
        this.paused = false;
        this.playCalls += 1;
        return Promise.resolve();
      }
      pause() {
        this.paused = true;
        this.pauseCalls += 1;
      }
    }

    globalThis.Audio = ProgressPauseMockAudio as unknown as typeof Audio;
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:progress-pause-mp3');
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(new Uint8Array(512).fill(1), {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      })
    );

    const progressEvents: Array<{ currentTimeMs: number; durationMs: number | null; ratio: number }> = [];
    let ended = false;

    ttsClient.speak('吹一声哨子，让每只动物都抬起 2 条腿！', {
      voice: 'xiaohe',
      rate: 1,
      onProgress: (p) => progressEvents.push(p),
      onEnd: () => {
        ended = true;
      },
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(created).not.toBeNull();
    expect(ttsClient.getStatus()).toBe('playing');
    expect(progressEvents.length).toBeGreaterThanOrEqual(1);

    // Advance currentTime to 2.0s / 4.0s and pause mid-sentence
    created!.currentTime = 2.0;
    const pausedOk = ttsClient.pause();
    expect(pausedOk).toBe(true);
    expect(created!.paused).toBe(true);
    expect(created!.currentTime).toBe(2.0); // currentTime MUST NOT be reset!
    expect(ended).toBe(false);
    expect(ttsClient.getStatus()).toBe('idle');

    // Resume from exact paused millisecond (2.0s)
    const resumedOk = ttsClient.resume();
    expect(resumedOk).toBe(true);
    expect(created!.paused).toBe(false);
    expect(created!.currentTime).toBe(2.0);
    expect(created!.playCalls).toBe(2);
    expect(ttsClient.getStatus()).toBe('playing');

    // Finish playback -> must emit ratio: 1 before onEnd!
    created!.currentTime = 4.0;
    created!.onended?.();
    expect(ended).toBe(true);
    expect(progressEvents[progressEvents.length - 1]).toEqual({
      currentTimeMs: 4000,
      durationMs: 4000,
      ratio: 1,
    });
  });

  it('detectActiveSpeechWindow 精准裁剪 CosyVoice 首尾静音（保留 30ms 起音 + 60ms 尾音）以消除句间卡顿', () => {
    const sampleRate = 10000;
    // 2.0s total: 0.45s leading silence + 1.15s spoken sine wave + 0.40s trailing silence
    const pcm = new Float32Array(20000);
    for (let i = 4500; i < 16000; i += 1) {
      pcm[i] = Math.sin((i / sampleRate) * 2 * Math.PI * 440) * 0.25;
    }

    const win = detectActiveSpeechWindow(pcm, sampleRate);
    expect(win.durationSec).toBeCloseTo(2.0, 2);
    // Trimmed start should be ~0.42s (0.45s - 0.03s attack pad)
    expect(win.speechStartSec).toBeGreaterThanOrEqual(0.4);
    expect(win.speechStartSec).toBeLessThanOrEqual(0.45);
    // Trimmed end should be ~1.66s (1.60s + 0.06s tail pad)
    expect(win.speechEndSec).toBeGreaterThanOrEqual(1.62);
    expect(win.speechEndSec).toBeLessThanOrEqual(1.7);

    // Pure silence buffer safely falls back to full range without clipping to zero
    const silent = new Float32Array(10000);
    const silentWin = detectActiveSpeechWindow(silent, sampleRate);
    expect(silentWin.speechStartSec).toBe(0);
    expect(silentWin.speechEndSec).toBeCloseTo(1.0, 2);
  });

  it('当 speak() 复用的 prefetch 请求因超时抛出 AbortError 时，绝不卡死在 loading，而是自动重试一次并正常播放或兜底', async () => {
    let playCount = 0;
    class RetryMockAudio {
      public src = '';
      public preload = 'auto';
      public currentTime = 0;
      public playbackRate = 1;
      public defaultPlaybackRate = 1;
      public preservesPitch = false;
      public paused = true;
      public onended: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public onloadedmetadata: (() => void) | null = null;
      play() {
        this.paused = false;
        playCount += 1;
        return Promise.resolve();
      }
      pause() {
        this.paused = true;
      }
    }

    const rejectRef: { fn: ((err: unknown) => void) | null } = { fn: null };
    let fetchCalls = 0;
    const fetchMock = vi.fn().mockImplementation(() => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        return new Promise((_resolve, reject) => {
          rejectRef.fn = reject;
        });
      }
      return Promise.resolve(
        new Response(new Uint8Array(512).fill(2), {
          status: 200,
          headers: { 'Content-Type': 'audio/wav' },
        })
      );
    });

    globalThis.Audio = RetryMockAudio as unknown as typeof Audio;
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    globalThis.URL.createObjectURL = vi.fn(() => 'blob:retry-recovered-wav');

    // 1. Prefetch starts an in-flight request for Beat 2
    void ttsClient.prefetch('再往木板底下瞧瞧，一共站着 26 条腿呢！', 'xiaohe');
    expect(fetchCalls).toBe(1);

    // 2. Beat 1 ends and speak() joins that existing in-flight prefetch -> enters 'loading'
    ttsClient.speak('再往木板底下瞧瞧，一共站着 26 条腿呢！', { voice: 'xiaohe', rate: 1 });
    expect(ttsClient.getStatus()).toBe('loading');

    // 3. The shared prefetch aborts with DOMException('AbortError') (exact task-4896 failure mode!)
    rejectRef.fn?.(new DOMException('The operation was aborted', 'AbortError'));
    await new Promise((r) => setTimeout(r, 30));

    // Must automatically retry once, recover real neural audio, and NEVER hang on 'loading'!
    expect(fetchCalls).toBe(2);
    expect(playCount).toBe(1);
    expect(ttsClient.getStatus()).toBe('playing');
  });
});
