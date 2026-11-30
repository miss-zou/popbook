import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ChoreographerTtsAdapter,
  createTeachingChoreographerController,
  TeachingChoreography,
} from './teachingChoreographer';
import { SpeakOptions } from './ttsClient';
import {
  CHICKEN_RABBIT_CHOREOGRAPHY,
  buildZeroApiSandboxProblemItem,
  resolveMultimodalSpecForProblem,
} from './multimodalSpecAdapter';
import {
  createSandboxBridgeController,
  SANDBOX_IFRAME_POLICY,
} from '../engines/multimodal/InteractiveSandboxStage';

interface FakeSpeakCall {
  rawText: string;
  options: SpeakOptions;
  cancelled: boolean;
}

function createMockTts() {
  const calls: FakeSpeakCall[] = [];
  const prefetched: string[] = [];
  let activeCall: FakeSpeakCall | null = null;
  let pausedCall: FakeSpeakCall | null = null;
  let pauseCount = 0;
  let resumeCount = 0;
  let stopCount = 0;

  const adapter: ChoreographerTtsAdapter = {
    speak: (rawText, options = {}) => {
      if (activeCall) activeCall.cancelled = true;
      pausedCall = null;
      const call: FakeSpeakCall = { rawText, options, cancelled: false };
      calls.push(call);
      activeCall = call;
    },
    stop: () => {
      stopCount += 1;
      if (activeCall) activeCall.cancelled = true;
      activeCall = null;
      pausedCall = null;
    },
    pause: () => {
      if (!activeCall || activeCall.cancelled) return false;
      pauseCount += 1;
      pausedCall = activeCall;
      return true;
    },
    resume: () => {
      if (!pausedCall || pausedCall.cancelled) return false;
      resumeCount += 1;
      activeCall = pausedCall;
      pausedCall = null;
      return true;
    },
    prefetch: async (rawText) => {
      prefetched.push(rawText);
    },
  };

  return {
    adapter,
    calls,
    prefetched,
    getActiveCall: () => activeCall,
    getCounts: () => ({ pauseCount, resumeCount, stopCount }),
    emitStart: (durationMs: number | null = 3000) => {
      const c = activeCall;
      if (c && !c.cancelled) {
        c.options.onStart?.({ durationMs, source: 'neural' });
      }
    },
    emitProgress: (currentTimeMs: number, durationMs = 3000) => {
      const c = activeCall;
      if (c && !c.cancelled) {
        c.options.onProgress?.({
          currentTimeMs,
          durationMs,
          ratio: Math.max(0, Math.min(1, currentTimeMs / durationMs)),
        });
      }
    },
    emitEnd: () => {
      const c = activeCall;
      if (c && !c.cancelled) {
        activeCall = null;
        c.options.onEnd?.();
      }
    },
  };
}

const SAMPLE_CHOREO: TeachingChoreography = {
  version: '2.0',
  beats: [
    {
      id: 'b1',
      stepIndex: 0,
      cue: 'mystery_fence',
      narration: '先数上面的 8 个脑袋。',
      caption: '① 数出 8 个脑袋',
      pedagogicalGoal: '建立总数',
      pauseAfterMs: 700,
    },
    {
      id: 'b2',
      stepIndex: 1,
      cue: 'interactive_whistle_gate',
      narration: '点一下吹哨按钮！',
      caption: '② 点吹哨按钮',
      pedagogicalGoal: '孩子动手发动变换',
      interactiveGate: {
        id: 'gate_whistle_lift',
        prompt: '👆 点画面里的吹哨按钮！',
        skipLabel: '帮我吹哨 →',
      },
    },
    {
      id: 'b3',
      stepIndex: 2,
      cue: 'lift_legs_count_16',
      narration: '8 只动物抬起 16 条腿。',
      caption: '③ 8 × 2 = 16 条腿',
      pedagogicalGoal: '对应算式',
      pauseAfterMs: 400,
    },
    {
      id: 'b4',
      stepIndex: 3,
      cue: 'quiz_handover',
      narration: '考考你，剩下的 10 条腿是谁的？',
      caption: '④ 考考你',
      pedagogicalGoal: '巩固检测',
    },
  ],
};

describe('AI Teaching Choreographer + PopbookSandboxBridge v2', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('1) drives beatProgress 0 -> 1 purely from real audio onProgress, prefetches next 2 beats, and advances strictly after onEnd + pauseAfterMs', () => {
    const mockTts = createMockTts();
    const beatStarts: string[] = [];
    const tickRatios: number[] = [];

    const ctrl = createTeachingChoreographerController({
      choreography: SAMPLE_CHOREO,
      voiceEnabled: true,
      ttsVoice: 'xiaohe',
      tts: mockTts.adapter,
      callbacks: {
        onBeatStart: (b) => beatStarts.push(b.id),
        onTimelineTick: (_b, snap) => tickRatios.push(snap.beatProgress),
      },
    });

    ctrl.start();
    expect(ctrl.getSnapshot().beatIndex).toBe(0);
    expect(ctrl.getSnapshot().activeStep).toBe(0);
    expect(mockTts.calls).toHaveLength(1);
    expect(mockTts.calls[0].rawText).toBe('先数上面的 8 个脑袋。');
    // Immediately prefetches beats[1] and beats[2]
    expect(mockTts.prefetched).toEqual(['点一下吹哨按钮！', '8 只动物抬起 16 条腿。']);

    // Even after 10 seconds without onEnd, choreographer NEVER guesses or prematurely advances!
    vi.advanceTimersByTime(10000);
    expect(ctrl.getSnapshot().beatIndex).toBe(0);

    // Real audio starts & streams progress
    mockTts.emitStart(4000);
    expect(ctrl.getSnapshot().audioStarted).toBe(true);
    expect(ctrl.getSnapshot().audioDurationMs).toBe(4000);

    mockTts.emitProgress(1000, 4000);
    expect(ctrl.getSnapshot().beatProgress).toBeCloseTo(0.25, 3);
    expect(ctrl.getSnapshot().audioTimeMs).toBe(1000);

    mockTts.emitProgress(3000, 4000);
    expect(ctrl.getSnapshot().beatProgress).toBeCloseTo(0.75, 3);
    expect(tickRatios).toEqual([0.25, 0.75]);

    // Real audio ends -> enters deliberate 700ms thinking pause
    mockTts.emitEnd();
    expect(ctrl.getSnapshot().beatProgress).toBe(1);
    expect(ctrl.getSnapshot().inThinkingPause).toBe(true);
    expect(ctrl.getSnapshot().beatIndex).toBe(0);

    vi.advanceTimersByTime(699);
    expect(ctrl.getSnapshot().beatIndex).toBe(0);

    vi.advanceTimersByTime(1);
    expect(ctrl.getSnapshot().beatIndex).toBe(1);
    expect(ctrl.getSnapshot().activeStep).toBe(1);
    expect(beatStarts).toContain('b2');

    ctrl.dispose();
  });

  it('1b) connected beats with pauseAfterMs=0 advance synchronously in 0ms without flashing inThinkingPause', () => {
    const mockTts = createMockTts();
    const seamlessChoreo: TeachingChoreography = {
      version: '2.0',
      beats: [
        {
          id: 's1',
          stepIndex: 2,
          cue: 'lift_legs_count_16',
          narration: '一共抬起 16 条腿。',
          caption: '③ 8×2=16',
          pedagogicalGoal: '抬腿计数',
          pauseAfterMs: 0,
        },
        {
          id: 's2',
          stepIndex: 2,
          cue: 'chicks_sit_down',
          narration: '小鸡全坐地上了。',
          caption: '③ 小鸡 0 条腿',
          pedagogicalGoal: '理解过滤小鸡',
          pauseAfterMs: 0,
        },
      ],
    };

    const ctrl = createTeachingChoreographerController({
      choreography: seamlessChoreo,
      voiceEnabled: true,
      ttsVoice: 'xiaohe',
      tts: mockTts.adapter,
    });

    ctrl.start();
    mockTts.emitStart(2500);
    mockTts.emitEnd();

    // Must advance SYNCHRONOUSLY with ZERO timer wait and ZERO inThinkingPause flash!
    expect(ctrl.getSnapshot().beatIndex).toBe(1);
    expect(ctrl.getSnapshot().inThinkingPause).toBe(false);
    expect(mockTts.calls).toHaveLength(2);
    expect(mockTts.calls[1].rawText).toBe('小鸡全坐地上了。');

    ctrl.dispose();
  });

  it('2) pause() invokes tts.pause() and resume() invokes tts.resume() for true millisecond breakpoint resumption', () => {
    const mockTts = createMockTts();
    const playbackEvents: Array<{ playing: boolean; reason: string }> = [];

    const ctrl = createTeachingChoreographerController({
      choreography: SAMPLE_CHOREO,
      voiceEnabled: true,
      ttsVoice: 'xiaohe',
      tts: mockTts.adapter,
      callbacks: {
        onPlaybackStateChange: (playing, reason) => playbackEvents.push({ playing, reason }),
      },
    });

    ctrl.start();
    mockTts.emitStart(3000);
    mockTts.emitProgress(1500, 3000);
    expect(ctrl.getSnapshot().beatProgress).toBeCloseTo(0.5, 3);
    expect(mockTts.calls).toHaveLength(1);

    // Pause mid-beat -> calls tts.pause(), preserves beatIndex & beatProgress
    ctrl.pause();
    expect(mockTts.getCounts().pauseCount).toBe(1);
    expect(ctrl.getSnapshot().isPlaying).toBe(false);
    expect(ctrl.getSnapshot().beatIndex).toBe(0);
    expect(ctrl.getSnapshot().beatProgress).toBeCloseTo(0.5, 3);

    // Resume -> calls tts.resume() WITHOUT re-calling tts.speak()!
    ctrl.resume();
    expect(mockTts.getCounts().resumeCount).toBe(1);
    expect(mockTts.calls).toHaveLength(1);
    expect(ctrl.getSnapshot().isPlaying).toBe(true);

    // Progress continues cleanly from 0.5 -> 0.85 -> 1.0
    mockTts.emitProgress(2550, 3000);
    expect(ctrl.getSnapshot().beatProgress).toBeCloseTo(0.85, 3);
    expect(playbackEvents).toEqual([
      { playing: false, reason: 'normal' },
      { playing: true, reason: 'normal' },
    ]);

    ctrl.dispose();
  });

  it('3) goBeat() and goStep() immediately clear stale audio and reject superseded callbacks', () => {
    const mockTts = createMockTts();
    const ctrl = createTeachingChoreographerController({
      choreography: SAMPLE_CHOREO,
      voiceEnabled: true,
      ttsVoice: 'xiaohe',
      tts: mockTts.adapter,
    });

    ctrl.start();
    const firstCall = mockTts.calls[0];
    mockTts.emitStart(2000);

    // Jump directly to Step 2 (beat index 2: b3)
    ctrl.goStep(2);
    expect(ctrl.getSnapshot().beatIndex).toBe(2);
    expect(ctrl.getSnapshot().activeStep).toBe(2);
    expect(firstCall.cancelled).toBe(true);
    expect(mockTts.calls[1].rawText).toBe('8 只动物抬起 16 条腿。');

    // Stale onEnd from beat 0 must NOT corrupt beat 2!
    firstCall.options.onEnd?.();
    expect(ctrl.getSnapshot().beatIndex).toBe(2);
    expect(ctrl.getSnapshot().audioEnded).toBe(false);

    // Jump directly to beat 0 via goBeat(0)
    ctrl.goBeat(0);
    expect(ctrl.getSnapshot().beatIndex).toBe(0);
    expect(ctrl.getSnapshot().activeStep).toBe(0);

    ctrl.dispose();
  });

  it('4) interactiveGate pauses cleanly after beat narration and advances via completeGate() or skipGate()', () => {
    const mockTts = createMockTts();
    const ctrl = createTeachingChoreographerController({
      choreography: SAMPLE_CHOREO,
      voiceEnabled: true,
      ttsVoice: 'xiaohe',
      tts: mockTts.adapter,
    });

    ctrl.start();
    ctrl.goBeat(1); // b2 with interactiveGate: gate_whistle_lift
    mockTts.emitStart(2000);
    mockTts.emitEnd();

    // Must stop cleanly in waitingGate state (no auto advance!)
    expect(ctrl.getSnapshot().waitingGate?.id).toBe('gate_whistle_lift');
    expect(ctrl.getSnapshot().isPlaying).toBe(false);
    vi.advanceTimersByTime(10000);
    expect(ctrl.getSnapshot().beatIndex).toBe(1);

    // Wrong gateId is ignored
    ctrl.completeGate('wrong_gate');
    expect(ctrl.getSnapshot().beatIndex).toBe(1);

    // Matching gateId unlocks and advances immediately to beat 2!
    ctrl.completeGate('gate_whistle_lift');
    expect(ctrl.getSnapshot().waitingGate).toBeNull();
    expect(ctrl.getSnapshot().beatIndex).toBe(2);
    expect(ctrl.getSnapshot().isPlaying).toBe(true);

    // Also test skipGate() directly from beat 1
    ctrl.goBeat(1);
    mockTts.emitEnd();
    expect(ctrl.getSnapshot().waitingGate?.id).toBe('gate_whistle_lift');
    ctrl.skipGate();
    expect(ctrl.getSnapshot().waitingGate).toBeNull();
    expect(ctrl.getSnapshot().beatIndex).toBe(2);
    expect(ctrl.getSnapshot().isPlaying).toBe(true);

    ctrl.dispose();
  });

  it('5) handleUserInteracted() enters free exploration & resumeGuidedFromExploration() resumes with reason=resume_guided', () => {
    const mockTts = createMockTts();
    const playbackEvents: Array<{ playing: boolean; reason: string }> = [];

    const ctrl = createTeachingChoreographerController({
      choreography: SAMPLE_CHOREO,
      voiceEnabled: true,
      ttsVoice: 'xiaohe',
      tts: mockTts.adapter,
      callbacks: {
        onPlaybackStateChange: (playing, reason) => playbackEvents.push({ playing, reason }),
      },
    });

    ctrl.start();
    mockTts.emitStart(3000);
    mockTts.emitProgress(900, 3000);

    // Child touches slider inside sandbox
    ctrl.handleUserInteracted();
    expect(ctrl.getSnapshot().userExploring).toBe(true);
    expect(ctrl.getSnapshot().isPlaying).toBe(false);
    expect(mockTts.getCounts().pauseCount).toBe(1);

    // Child clicks "▶ 回到老师讲解"
    ctrl.resumeGuidedFromExploration();
    expect(ctrl.getSnapshot().userExploring).toBe(false);
    expect(ctrl.getSnapshot().isPlaying).toBe(true);
    expect(ctrl.getSnapshot().resumeReason).toBe('resume_guided');
    expect(mockTts.getCounts().resumeCount).toBe(1);
    expect(playbackEvents[playbackEvents.length - 1]).toEqual({
      playing: true,
      reason: 'resume_guided',
    });

    ctrl.dispose();
  });

  it('6) PopbookSandboxBridge v2 forwards BEAT_START / TIMELINE_TICK / GATE_COMPLETED, deduplicates POPBOOK_HEIGHT (<4px), and mounts 11-beat chicken_rabbit choreography', () => {
    expect(SANDBOX_IFRAME_POLICY).toBe('allow-scripts');
    expect(CHICKEN_RABBIT_CHOREOGRAPHY.version).toBe('2.0');
    expect(CHICKEN_RABBIT_CHOREOGRAPHY.beats).toHaveLength(11);
    expect(CHICKEN_RABBIT_CHOREOGRAPHY.beats.map((b) => b.cue)).toEqual([
      'mystery_fence',
      'count_legs_below',
      'thinking_pause_why',
      'whistle_idea',
      'interactive_whistle_gate',
      'lift_legs_count_16',
      'chicks_sit_down',
      'rabbits_remain_10',
      'group_by_2_rabbits',
      'find_chickens_and_verify',
      'quiz_handover',
    ]);

    // Verify zero-API builder mounts choreography + exact quiz
    const crItem = buildZeroApiSandboxProblemItem('鸡兔同笼，共有 8 个头、26 条腿，鸡和兔各有多少只？');
    expect(crItem).not.toBeNull();
    const spec = resolveMultimodalSpecForProblem(crItem!);
    expect(spec.choreography?.beats).toHaveLength(11);
    expect(spec.quiz.correct_index).toBe(0);
    expect(spec.quiz.prompt).toContain('10 条腿');

    // Test PopbookSandboxBridge v2 protocol + POPBOOK_HEIGHT storm deduplication
    const iframeWin = { postMessage: vi.fn() };
    const spoofedWin = { postMessage: vi.fn() };
    const onHeightChange = vi.fn();
    const onGateCompleted = vi.fn();

    let state = {
      activeStep: 1,
      stepRunNonce: 1,
      isPlaying: true,
      quizSolved: false,
      choreographyBeat: CHICKEN_RABBIT_CHOREOGRAPHY.beats[4], // interactive_whistle_gate
      beatIndex: 4,
      totalBeats: 11,
      beatRunNonce: 5,
      beatProgress: 0,
      audioTimeMs: 0,
      audioDurationMs: 2800 as number | null,
      resumeReason: 'normal' as 'normal' | 'resume_guided',
    };

    const bridge = createSandboxBridgeController({
      getTargetWindow: () => iframeWin,
      getState: () => state,
      onHeightChange,
      onGateCompleted,
    });

    // POPBOOK_READY immediately triggers v2 POPBOOK_BEAT_START (NOT v1 POPBOOK_SYNC)
    bridge.handleMessageEvent({
      source: iframeWin as unknown as MessageEventSource,
      data: { type: 'POPBOOK_READY', bridgeVersion: 2 },
    });
    expect(iframeWin.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'POPBOOK_BEAT_START',
        beatId: 'b5_interactive_whistle_gate',
        beatIndex: 4,
        totalBeats: 11,
        cue: 'interactive_whistle_gate',
        interactiveGate: expect.objectContaining({ id: 'gate_whistle_lift' }),
      }),
      '*'
    );

    // POPBOOK_TIMELINE_TICK forwards real audio clock progress
    state = { ...state, beatProgress: 0.62, audioTimeMs: 1736 };
    bridge.postTimelineTickIfReady();
    expect(iframeWin.postMessage).toHaveBeenLastCalledWith(
      {
        type: 'POPBOOK_TIMELINE_TICK',
        beatId: 'b5_interactive_whistle_gate',
        cue: 'interactive_whistle_gate',
        audioTimeMs: 1736,
        audioDurationMs: 2800,
        beatProgress: 0.62,
        isPlaying: true,
      },
      '*'
    );

    // POPBOOK_PLAYBACK_STATE supports resume_guided reason
    bridge.postPlaybackStateIfReady('resume_guided');
    expect(iframeWin.postMessage).toHaveBeenLastCalledWith(
      {
        type: 'POPBOOK_PLAYBACK_STATE',
        isPlaying: true,
        reason: 'resume_guided',
      },
      '*'
    );

    // POPBOOK_GATE_COMPLETED rejects spoofed source, accepts real iframe source
    expect(
      bridge.handleMessageEvent({
        source: spoofedWin as unknown as MessageEventSource,
        data: { type: 'POPBOOK_GATE_COMPLETED', gateId: 'gate_whistle_lift' },
      })
    ).toBe(false);
    expect(onGateCompleted).not.toHaveBeenCalled();

    expect(
      bridge.handleMessageEvent({
        source: iframeWin as unknown as MessageEventSource,
        data: { type: 'POPBOOK_GATE_COMPLETED', gateId: 'gate_whistle_lift' },
      })
    ).toBe(true);
    expect(onGateCompleted).toHaveBeenCalledWith('gate_whistle_lift');

    // POPBOOK_HEIGHT deduplication: ignore < 4px jitter storm, accept >= 4px real resize
    // Initial lastAppliedHeight = 380
    bridge.handleMessageEvent({
      source: iframeWin as unknown as MessageEventSource,
      data: { type: 'POPBOOK_HEIGHT', height: 382 }, // delta = 2 (< 4) -> ignored!
    });
    bridge.handleMessageEvent({
      source: iframeWin as unknown as MessageEventSource,
      data: { type: 'POPBOOK_HEIGHT', height: 383 }, // delta = 3 (< 4) -> ignored!
    });
    expect(onHeightChange).not.toHaveBeenCalled();

    bridge.handleMessageEvent({
      source: iframeWin as unknown as MessageEventSource,
      data: { type: 'POPBOOK_HEIGHT', height: 420 }, // delta = 40 (>= 4) -> applied!
    });
    expect(onHeightChange).toHaveBeenCalledTimes(1);
    expect(onHeightChange).toHaveBeenLastCalledWith(420);

    // Repeated 421px / 422px resize jitters are silenced!
    bridge.handleMessageEvent({
      source: iframeWin as unknown as MessageEventSource,
      data: { type: 'POPBOOK_HEIGHT', height: 421 },
    });
    bridge.handleMessageEvent({
      source: iframeWin as unknown as MessageEventSource,
      data: { type: 'POPBOOK_HEIGHT', height: 422 },
    });
    expect(onHeightChange).toHaveBeenCalledTimes(1);
  });
});
