import { SpeakOptions, ttsClient, TtsVoice } from './ttsClient';

/* ============================================================================
 * AI Teaching Choreographer — Segmented-Beat Real Audio Clock Engine (v2.0)
 * ============================================================================ */

export interface TeachingInteractiveGate {
  id: string;
  prompt: string;
  skipLabel?: string;
}

export interface TeachingBeat {
  id: string;
  stepIndex: 0 | 1 | 2 | 3;
  narration: string;
  caption: string;
  cue: string;
  cueParams?: Record<string, unknown>;
  pedagogicalGoal: string;
  pauseAfterMs?: number;
  interactiveGate?: TeachingInteractiveGate;
}

export interface TeachingChoreography {
  version: '2.0';
  beats: TeachingBeat[];
}

export interface ChoreographerTtsAdapter {
  speak: (rawText: string, options?: SpeakOptions) => void;
  stop: () => void;
  pause: () => boolean;
  resume: () => boolean;
  prefetch: (rawText: string, voice?: TtsVoice) => Promise<void>;
  /** Optional: pre-decode & load the next beat into a standby <audio> slot for gapless handoff */
  prepareNext?: (rawText: string, voice?: TtsVoice) => Promise<void>;
}

export interface ChoreographerSnapshot {
  beatIndex: number;
  activeStep: number;
  stepRunNonce: number;
  beatRunNonce: number;
  isPlaying: boolean;
  beatProgress: number; // 0..1 driven by real HTMLAudioElement.currentTime / duration
  audioTimeMs: number;
  audioDurationMs: number | null;
  audioStarted: boolean;
  audioEnded: boolean;
  inThinkingPause: boolean;
  waitingGate: TeachingInteractiveGate | null;
  userExploring: boolean;
  quizSolved: boolean;
  resumeReason: 'normal' | 'resume_guided';
}

export interface ChoreographerCallbacks {
  onBeatStart?: (beat: TeachingBeat, snapshot: ChoreographerSnapshot) => void;
  onTimelineTick?: (beat: TeachingBeat, snapshot: ChoreographerSnapshot) => void;
  onPlaybackStateChange?: (isPlaying: boolean, reason: 'normal' | 'resume_guided') => void;
}

export interface TeachingChoreographerController {
  getSnapshot: () => ChoreographerSnapshot;
  getCurrentBeat: () => TeachingBeat | null;
  getBeats: () => readonly TeachingBeat[];
  subscribe: (listener: () => void) => () => void;
  start: () => void;
  dispose: () => void;
  syncProps: (next: {
    choreography: TeachingChoreography;
    voiceEnabled: boolean;
    ttsVoice: TtsVoice;
    takeawayText?: string;
  }) => void;
  pause: () => void;
  resume: () => void;
  togglePlayPause: () => void;
  goBeat: (idx: number) => void;
  goStep: (stepIdx: number) => void;
  nextBeat: () => void;
  prevBeat: () => void;
  handleUserInteracted: () => void;
  resumeGuidedFromExploration: () => void;
  completeGate: (gateId: string) => void;
  skipGate: () => void;
  replayFromStart: () => void;
  replayCurrentBeat: () => void;
  markQuizSolved: () => void;
  handleQuizAttempt: (correct: boolean, feedback: string) => void;
}

const DEFAULT_BREATH_PAUSE_MS = 0;
const INTENTIONAL_THINKING_PAUSE_MIN_MS = 600;

function makeChoreographyKey(choreo: TeachingChoreography): string {
  return `${choreo.version}|${choreo.beats.map((b) => `${b.id}:${b.cue}`).join(',')}`;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

export function createTeachingChoreographerController(init: {
  choreography: TeachingChoreography;
  voiceEnabled: boolean;
  ttsVoice: TtsVoice;
  takeawayText?: string;
  tts?: ChoreographerTtsAdapter;
  callbacks?: ChoreographerCallbacks;
}): TeachingChoreographerController {
  const tts: ChoreographerTtsAdapter = init.tts ?? ttsClient;
  const callbacks = init.callbacks;

  let currentChoreo = init.choreography;
  let currentChoreoKey = makeChoreographyKey(init.choreography);
  let currentVoiceEnabled = init.voiceEnabled;
  let currentTtsVoice = init.ttsVoice;
  let currentTakeawayText = init.takeawayText ?? '';

  const firstBeat = currentChoreo.beats[0] ?? null;

  let snapshot: ChoreographerSnapshot = {
    beatIndex: 0,
    activeStep: firstBeat ? firstBeat.stepIndex : 0,
    stepRunNonce: 0,
    beatRunNonce: 0,
    isPlaying: true,
    beatProgress: 0,
    audioTimeMs: 0,
    audioDurationMs: null,
    audioStarted: false,
    audioEnded: false,
    inThinkingPause: false,
    waitingGate: null,
    userExploring: false,
    quizSolved: false,
    resumeReason: 'normal',
  };

  let started = false;
  let runSeq = 0;
  let canResumeAudio = false;
  let thinkingPauseTimer: ReturnType<typeof setTimeout> | null = null;
  let mutedRafId: number | null = null;
  let mutedIntervalId: ReturnType<typeof setInterval> | null = null;
  let mutedElapsedMs = 0;
  let mutedLastTs = 0;
  let mutedTargetMs = 2000;

  const listeners = new Set<() => void>();

  const emit = () => {
    listeners.forEach((fn) => fn());
  };

  const updateSnapshot = (patch: Partial<ChoreographerSnapshot>) => {
    snapshot = { ...snapshot, ...patch };
    emit();
  };

  const getBeatAt = (idx: number): TeachingBeat | null => {
    if (!currentChoreo.beats.length) return null;
    const clamped = Math.max(0, Math.min(currentChoreo.beats.length - 1, idx));
    return currentChoreo.beats[clamped] ?? null;
  };

  const clearThinkingPauseTimer = () => {
    if (thinkingPauseTimer !== null) {
      clearTimeout(thinkingPauseTimer);
      thinkingPauseTimer = null;
    }
  };

  const stopMutedTicker = () => {
    if (mutedRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(mutedRafId);
    }
    mutedRafId = null;
    if (mutedIntervalId !== null) {
      clearInterval(mutedIntervalId);
      mutedIntervalId = null;
    }
  };

  const clearAllTimers = () => {
    clearThinkingPauseTimer();
    stopMutedTicker();
  };

  const prefetchUpcomingBeats = (fromIdx: number, expectedSeq: number) => {
    if (!currentVoiceEnabled) return;
    const next1 = currentChoreo.beats[fromIdx + 1];
    const next2 = currentChoreo.beats[fromIdx + 2];
    if (next1?.narration && tts.prepareNext) {
      // Stagger next2 AFTER next1 is warmed & PCM-decoded so each lesson keeps at most 2 concurrent
      // TTS requests in flight (preventing upstream QPS bursts while still warming beat+2 ahead of time).
      void tts.prepareNext(next1.narration, currentTtsVoice).finally(() => {
        if (started && expectedSeq === runSeq && currentVoiceEnabled && next2?.narration) {
          void tts.prefetch(next2.narration, currentTtsVoice);
        }
      });
      return;
    }
    if (next1?.narration) {
      void tts.prefetch(next1.narration, currentTtsVoice);
    }
    if (next2?.narration) {
      void tts.prefetch(next2.narration, currentTtsVoice);
    }
  };

  const handleBeatFinished = (expectedSeq: number) => {
    if (!started || expectedSeq !== runSeq) return;
    if (!snapshot.isPlaying || snapshot.userExploring) return;

    const beat = getBeatAt(snapshot.beatIndex);
    if (!beat) return;

    // 1) Interactive gate: hold gently and let the child click inside the sandbox (or skip)
    if (beat.interactiveGate) {
      clearThinkingPauseTimer();
      canResumeAudio = false;
      updateSnapshot({
        beatProgress: 1,
        audioEnded: true,
        inThinkingPause: false,
        waitingGate: beat.interactiveGate,
        isPlaying: false,
      });
      callbacks?.onPlaybackStateChange?.(false, 'normal');
      return;
    }

    // 2) Final beat (Step ④ quiz handover): settle smoothly for student interaction
    if (snapshot.beatIndex >= currentChoreo.beats.length - 1) {
      clearThinkingPauseTimer();
      canResumeAudio = false;
      updateSnapshot({
        beatProgress: 1,
        audioEnded: true,
        inThinkingPause: false,
        isPlaying: false,
      });
      callbacks?.onPlaybackStateChange?.(false, 'normal');
      return;
    }

    // 3) Seamless zero-stutter handoff vs intentional pedagogical thinking pause
    const pauseMs =
      typeof beat.pauseAfterMs === 'number' && beat.pauseAfterMs >= 0
        ? beat.pauseAfterMs
        : DEFAULT_BREATH_PAUSE_MS;

    clearThinkingPauseTimer();

    // Connected clauses (pauseMs <= 30ms): advance synchronously in the same tick for gapless playback!
    if (pauseMs <= 30) {
      enterBeat(snapshot.beatIndex + 1, false);
      return;
    }

    // Only surface the "停一停，想一想…" indicator on true deliberate thinking pauses (>= 600ms)
    const isDeliberateThinkingPause = pauseMs >= INTENTIONAL_THINKING_PAUSE_MIN_MS;
    updateSnapshot({
      beatProgress: 1,
      audioEnded: true,
      inThinkingPause: isDeliberateThinkingPause,
    });

    thinkingPauseTimer = setTimeout(() => {
      thinkingPauseTimer = null;
      if (!started || expectedSeq !== runSeq) return;
      if (!snapshot.isPlaying || snapshot.userExploring || snapshot.waitingGate) {
        updateSnapshot({ inThinkingPause: false });
        return;
      }
      enterBeat(snapshot.beatIndex + 1, false);
    }, pauseMs);
  };

  const startMutedTicker = (expectedSeq: number, beat: TeachingBeat, resetElapsed: boolean) => {
    stopMutedTicker();
    if (!started || expectedSeq !== runSeq || !snapshot.isPlaying) return;

    mutedTargetMs = Math.max(1600, beat.narration.length * 145);
    if (resetElapsed) {
      mutedElapsedMs = 0;
    }
    mutedLastTs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const stepTick = (nowMs: number) => {
      if (!started || expectedSeq !== runSeq || !snapshot.isPlaying || snapshot.userExploring) {
        stopMutedTicker();
        return;
      }
      const dt = Math.min(120, Math.max(0, nowMs - mutedLastTs));
      mutedLastTs = nowMs;
      mutedElapsedMs = Math.min(mutedTargetMs, mutedElapsedMs + dt);
      const ratio = clamp01(mutedElapsedMs / mutedTargetMs);

      updateSnapshot({
        audioTimeMs: Math.round(mutedElapsedMs),
        audioDurationMs: mutedTargetMs,
        beatProgress: ratio,
      });
      callbacks?.onTimelineTick?.(beat, snapshot);

      if (mutedElapsedMs >= mutedTargetMs) {
        stopMutedTicker();
        handleBeatFinished(expectedSeq);
      }
    };

    if (typeof requestAnimationFrame === 'function') {
      const rafLoop = (now: number) => {
        stepTick(now);
        if (started && expectedSeq === runSeq && snapshot.isPlaying && mutedElapsedMs < mutedTargetMs) {
          mutedRafId = requestAnimationFrame(rafLoop);
        }
      };
      mutedRafId = requestAnimationFrame(rafLoop);
    } else {
      mutedIntervalId = setInterval(() => {
        stepTick(typeof performance !== 'undefined' ? performance.now() : Date.now());
      }, 32);
    }
  };

  const startBeatPlayback = (expectedSeq: number, beat: TeachingBeat) => {
    if (!started || expectedSeq !== runSeq) return;
    if (!snapshot.isPlaying) {
      tts.stop();
      return;
    }

    if (!currentVoiceEnabled) {
      tts.stop();
      startMutedTicker(expectedSeq, beat, true);
      return;
    }

    canResumeAudio = false;
    prefetchUpcomingBeats(snapshot.beatIndex, expectedSeq);

    tts.speak(beat.narration, {
      voice: currentTtsVoice,
      onStart: (meta) => {
        if (!started || expectedSeq !== runSeq) return;
        updateSnapshot({
          audioStarted: true,
          audioDurationMs: meta.durationMs !== null ? meta.durationMs : snapshot.audioDurationMs,
        });
        callbacks?.onBeatStart?.(beat, snapshot);
      },
      onDuration: (durationMs) => {
        if (!started || expectedSeq !== runSeq) return;
        updateSnapshot({ audioDurationMs: durationMs });
      },
      onProgress: ({ currentTimeMs, durationMs, ratio }) => {
        if (!started || expectedSeq !== runSeq || !snapshot.isPlaying) return;
        const clamped = clamp01(ratio);
        updateSnapshot({
          audioTimeMs: currentTimeMs,
          audioDurationMs: durationMs !== null ? durationMs : snapshot.audioDurationMs,
          beatProgress: clamped,
        });
        callbacks?.onTimelineTick?.(beat, snapshot);
      },
      onEnd: () => {
        if (!started || expectedSeq !== runSeq) return;
        canResumeAudio = false;
        const finalDuration = snapshot.audioDurationMs;
        updateSnapshot({
          beatProgress: 1,
          audioTimeMs: finalDuration !== null ? finalDuration : snapshot.audioTimeMs,
          audioEnded: true,
        });
        callbacks?.onTimelineTick?.(beat, snapshot);
        handleBeatFinished(expectedSeq);
      },
    });
  };

  const enterBeat = (
    nextIdx: number,
    forcePlaying: boolean,
    reason: 'normal' | 'resume_guided' = 'normal'
  ) => {
    const total = currentChoreo.beats.length;
    if (total === 0) return;

    clearAllTimers();
    const clampedIdx = Math.max(0, Math.min(total - 1, nextIdx));
    const beat = currentChoreo.beats[clampedIdx];
    const stepChanged = beat.stepIndex !== snapshot.activeStep;
    const nextPlaying = forcePlaying ? true : snapshot.isPlaying;

    // Only explicitly stop TTS here when we are NOT about to synchronously hand off to tts.speak()
    // (tts.speak stops the previous utterance itself while preserving 'playing' status on warm buffers!)
    if (!started || !nextPlaying || !currentVoiceEnabled) {
      tts.stop();
    }
    canResumeAudio = false;
    runSeq += 1;
    const mySeq = runSeq;

    updateSnapshot({
      beatIndex: clampedIdx,
      activeStep: beat.stepIndex,
      stepRunNonce: stepChanged ? snapshot.stepRunNonce + 1 : snapshot.stepRunNonce,
      beatRunNonce: snapshot.beatRunNonce + 1,
      isPlaying: nextPlaying,
      beatProgress: 0,
      audioTimeMs: 0,
      audioDurationMs: null,
      audioStarted: false,
      audioEnded: false,
      inThinkingPause: false,
      waitingGate: null,
      userExploring: false,
      resumeReason: reason,
    });

    callbacks?.onBeatStart?.(beat, snapshot);

    if (started) {
      startBeatPlayback(mySeq, beat);
    }
  };

  const controller: TeachingChoreographerController = {
    getSnapshot: () => snapshot,
    getCurrentBeat: () => getBeatAt(snapshot.beatIndex),
    getBeats: () => currentChoreo.beats,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start: () => {
      if (started) return;
      started = true;
      const beat = getBeatAt(snapshot.beatIndex);
      if (!beat) return;
      runSeq += 1;
      const mySeq = runSeq;
      callbacks?.onBeatStart?.(beat, snapshot);
      startBeatPlayback(mySeq, beat);
    },
    dispose: () => {
      started = false;
      runSeq += 1;
      canResumeAudio = false;
      clearAllTimers();
      tts.stop();
    },
    syncProps: ({ choreography, voiceEnabled, ttsVoice, takeawayText }) => {
      const nextKey = makeChoreographyKey(choreography);
      const choreoChanged = nextKey !== currentChoreoKey;
      const voiceChanged = voiceEnabled !== currentVoiceEnabled;
      const voiceModelChanged = ttsVoice !== currentTtsVoice;

      currentChoreo = choreography;
      currentChoreoKey = nextKey;
      currentVoiceEnabled = voiceEnabled;
      currentTtsVoice = ttsVoice;
      if (typeof takeawayText === 'string') {
        currentTakeawayText = takeawayText;
      }

      if (choreoChanged) {
        clearAllTimers();
        tts.stop();
        canResumeAudio = false;
        runSeq += 1;
        const mySeq = runSeq;
        const nextFirst = currentChoreo.beats[0] ?? null;
        updateSnapshot({
          beatIndex: 0,
          activeStep: nextFirst ? nextFirst.stepIndex : 0,
          stepRunNonce: snapshot.stepRunNonce + 1,
          beatRunNonce: snapshot.beatRunNonce + 1,
          isPlaying: true,
          beatProgress: 0,
          audioTimeMs: 0,
          audioDurationMs: null,
          audioStarted: false,
          audioEnded: false,
          inThinkingPause: false,
          waitingGate: null,
          userExploring: false,
          quizSolved: false,
          resumeReason: 'normal',
        });
        if (started && nextFirst) {
          callbacks?.onBeatStart?.(nextFirst, snapshot);
          startBeatPlayback(mySeq, nextFirst);
        }
        return;
      }

      if (!started) return;

      if (voiceChanged) {
        const beat = getBeatAt(snapshot.beatIndex);
        clearAllTimers();
        canResumeAudio = false;
        runSeq += 1;
        const mySeq = runSeq;
        if (!currentVoiceEnabled) {
          tts.stop();
          if (snapshot.isPlaying && beat && !snapshot.waitingGate && !snapshot.userExploring) {
            startMutedTicker(mySeq, beat, snapshot.beatProgress <= 0.02);
          }
        } else if (snapshot.isPlaying && beat && !snapshot.waitingGate && !snapshot.userExploring) {
          startBeatPlayback(mySeq, beat);
        }
        return;
      }

      if (
        voiceModelChanged &&
        currentVoiceEnabled &&
        snapshot.isPlaying &&
        !snapshot.waitingGate &&
        !snapshot.userExploring
      ) {
        const beat = getBeatAt(snapshot.beatIndex);
        if (beat) {
          clearAllTimers();
          tts.stop();
          canResumeAudio = false;
          runSeq += 1;
          startBeatPlayback(runSeq, beat);
        }
      }
    },
    pause: () => {
      clearAllTimers();
      const pausedRealAudio = currentVoiceEnabled ? tts.pause() : false;
      canResumeAudio = pausedRealAudio;
      if (!pausedRealAudio && currentVoiceEnabled && !snapshot.audioEnded) {
        // Still loading fetch — abort pending fetch cleanly so it does not burst out while paused
        runSeq += 1;
        tts.stop();
      }
      updateSnapshot({
        isPlaying: false,
        inThinkingPause: false,
        resumeReason: 'normal',
      });
      callbacks?.onPlaybackStateChange?.(false, 'normal');
    },
    resume: () => {
      const beat = getBeatAt(snapshot.beatIndex);
      if (!beat) return;

      if (snapshot.userExploring) {
        controller.resumeGuidedFromExploration();
        return;
      }

      if (snapshot.waitingGate) {
        controller.skipGate();
        return;
      }

      // 1) True millisecond resume for paused neural audio!
      if (canResumeAudio && currentVoiceEnabled && !snapshot.audioEnded) {
        const resumed = tts.resume();
        if (resumed) {
          canResumeAudio = false;
          updateSnapshot({
            isPlaying: true,
            resumeReason: 'normal',
          });
          callbacks?.onPlaybackStateChange?.(true, 'normal');
          return;
        }
      }

      // 2) Exact progress resume for muted mode!
      if (!currentVoiceEnabled && !snapshot.audioEnded && snapshot.beatProgress < 1) {
        updateSnapshot({ isPlaying: true, resumeReason: 'normal' });
        callbacks?.onPlaybackStateChange?.(true, 'normal');
        startMutedTicker(runSeq, beat, false);
        return;
      }

      // 3) If current beat had already finished speaking, advance cleanly to next beat!
      if (snapshot.audioEnded && snapshot.beatIndex < currentChoreo.beats.length - 1) {
        enterBeat(snapshot.beatIndex + 1, true);
        return;
      }

      // 4) Otherwise replay current beat from start
      enterBeat(snapshot.beatIndex, true);
    },
    togglePlayPause: () => {
      if (snapshot.beatIndex >= currentChoreo.beats.length - 1 && !snapshot.isPlaying && snapshot.audioEnded) {
        enterBeat(0, true);
        return;
      }
      if (snapshot.isPlaying) {
        controller.pause();
      } else {
        controller.resume();
      }
    },
    goBeat: (idx) => {
      enterBeat(idx, true);
    },
    goStep: (stepIdx) => {
      const clampedStep = Math.max(0, Math.min(3, stepIdx));
      let targetIdx = currentChoreo.beats.findIndex((b) => b.stepIndex === clampedStep);
      if (targetIdx < 0) {
        // Fallback to closest beat <= target step
        for (let i = currentChoreo.beats.length - 1; i >= 0; i -= 1) {
          if (currentChoreo.beats[i].stepIndex <= clampedStep) {
            targetIdx = i;
            break;
          }
        }
      }
      if (targetIdx < 0) targetIdx = 0;
      enterBeat(targetIdx, true);
    },
    nextBeat: () => {
      if (snapshot.waitingGate) {
        controller.skipGate();
        return;
      }
      if (snapshot.beatIndex < currentChoreo.beats.length - 1) {
        enterBeat(snapshot.beatIndex + 1, true);
      }
    },
    prevBeat: () => {
      if (snapshot.beatIndex > 0) {
        enterBeat(snapshot.beatIndex - 1, true);
      } else {
        enterBeat(0, true);
      }
    },
    handleUserInteracted: () => {
      clearAllTimers();
      const pausedRealAudio = currentVoiceEnabled ? tts.pause() : false;
      canResumeAudio = pausedRealAudio;
      if (!pausedRealAudio && currentVoiceEnabled && !snapshot.audioEnded) {
        runSeq += 1;
        tts.stop();
      }
      updateSnapshot({
        isPlaying: false,
        inThinkingPause: false,
        userExploring: true,
        resumeReason: 'normal',
      });
      callbacks?.onPlaybackStateChange?.(false, 'normal');
    },
    resumeGuidedFromExploration: () => {
      const beat = getBeatAt(snapshot.beatIndex);
      if (!beat) return;

      // Try true millisecond resume first if audio paused mid-sentence
      if (canResumeAudio && currentVoiceEnabled && !snapshot.audioEnded) {
        const resumed = tts.resume();
        if (resumed) {
          canResumeAudio = false;
          updateSnapshot({
            isPlaying: true,
            userExploring: false,
            resumeReason: 'resume_guided',
          });
          callbacks?.onPlaybackStateChange?.(true, 'resume_guided');
          return;
        }
      }

      if (!currentVoiceEnabled && !snapshot.audioEnded && snapshot.beatProgress < 1) {
        updateSnapshot({
          isPlaying: true,
          userExploring: false,
          resumeReason: 'resume_guided',
        });
        callbacks?.onPlaybackStateChange?.(true, 'resume_guided');
        startMutedTicker(runSeq, beat, false);
        return;
      }

      if (snapshot.audioEnded && !snapshot.waitingGate && snapshot.beatIndex < currentChoreo.beats.length - 1) {
        enterBeat(snapshot.beatIndex + 1, true, 'resume_guided');
        return;
      }

      enterBeat(snapshot.beatIndex, true, 'resume_guided');
    },
    completeGate: (gateId) => {
      const beat = getBeatAt(snapshot.beatIndex);
      const expectedGateId = snapshot.waitingGate?.id ?? beat?.interactiveGate?.id;
      if (!expectedGateId) return;
      if (gateId && gateId !== expectedGateId) return;

      const nextIdx = Math.min(currentChoreo.beats.length - 1, snapshot.beatIndex + 1);
      enterBeat(nextIdx, true, 'resume_guided');
    },
    skipGate: () => {
      const beat = getBeatAt(snapshot.beatIndex);
      if (!snapshot.waitingGate && !beat?.interactiveGate) return;
      const nextIdx = Math.min(currentChoreo.beats.length - 1, snapshot.beatIndex + 1);
      enterBeat(nextIdx, true, 'resume_guided');
    },
    replayFromStart: () => {
      enterBeat(0, true, 'resume_guided');
    },
    replayCurrentBeat: () => {
      enterBeat(snapshot.beatIndex, true, 'resume_guided');
    },
    markQuizSolved: () => {
      clearAllTimers();
      canResumeAudio = false;
      runSeq += 1;
      updateSnapshot({
        quizSolved: true,
        isPlaying: false,
        inThinkingPause: false,
        waitingGate: null,
      });
      if (started && currentVoiceEnabled) {
        const congrats = currentTakeawayText
          ? `真棒！记住这个小口诀，${currentTakeawayText}`
          : '太棒了，完全答对啦！';
        tts.speak(congrats, { voice: currentTtsVoice });
      }
    },
    handleQuizAttempt: (correct, feedback) => {
      if (!correct && currentVoiceEnabled && feedback) {
        tts.speak(feedback, { voice: currentTtsVoice });
      }
    },
  };

  return controller;
}
