const SILENT_WAV_URI = 'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
const SILENT_PREFIX = 'data:audio/wav;base64,UklGRig';

let sharedAudio: HTMLAudioElement | null = null;
let audioUnlocked = false;
let unlockInFlight = false;

function detachGestureListeners(): void {
  if (typeof window === 'undefined') return;
  for (const type of ['pointerdown', 'touchstart', 'keydown']) {
    window.removeEventListener(type, primeV31AudioFromUserGesture, true);
  }
}

function attachGestureListeners(): void {
  if (typeof window === 'undefined') return;
  for (const type of ['pointerdown', 'touchstart', 'keydown']) {
    window.addEventListener(type, primeV31AudioFromUserGesture, { passive: true, capture: true });
  }
}

export function primeV31AudioFromUserGesture(): void {
  if (typeof window === 'undefined' || typeof Audio !== 'function' || audioUnlocked || unlockInFlight) return;
  if (!sharedAudio) {
    sharedAudio = new Audio();
    sharedAudio.setAttribute('playsinline', 'true');
  }
  const audio = sharedAudio;
  if (!audio.paused && audio.src && !audio.src.startsWith(SILENT_PREFIX)) return;
  audio.muted = true;
  audio.src = SILENT_WAV_URI;
  unlockInFlight = true;
  void audio.play().then(() => {
    if (sharedAudio === audio && audio.src.startsWith(SILENT_PREFIX)) {
      audio.pause();
      audio.muted = false;
      audioUnlocked = true;
      detachGestureListeners();
    }
  }).catch(() => {}).finally(() => {
    unlockInFlight = false;
  });
}

export function bindV31LessonAudio(url: string): HTMLAudioElement | null {
  if (typeof Audio !== 'function') return null;
  const audio = sharedAudio ?? new Audio(url);
  sharedAudio = audio;
  audio.pause();
  audio.muted = false;
  audio.preload = 'auto';
  audio.src = url;
  audio.load?.();
  return audio;
}

export function isV31AudioUnlocked(): boolean {
  return audioUnlocked;
}

export function resetV31AudioForTests(): void {
  sharedAudio?.pause();
  sharedAudio = null;
  audioUnlocked = false;
  unlockInFlight = false;
  detachGestureListeners();
  attachGestureListeners();
}

if (typeof window !== 'undefined') attachGestureListeners();
