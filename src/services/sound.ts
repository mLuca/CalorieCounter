/**
 * Lightweight synthesized UI sound effects powered by the Web Audio API.
 * Strictly respects the user's `soundEnabled` preference and fails silently
 * in environments where AudioContext is unavailable or blocked.
 */

export type SoundEffectType = 'scan' | 'save' | 'delete' | 'click' | 'error';

interface ToneStep {
  frequency: number;
  durationSec: number;
  type: OscillatorType;
  gain: number;
  offsetSec: number;
}

const SOUND_PATTERNS: Record<SoundEffectType, ToneStep[]> = {
  scan: [
    { frequency: 880, durationSec: 0.08, type: 'sine', gain: 0.08, offsetSec: 0 },
    { frequency: 1320, durationSec: 0.12, type: 'sine', gain: 0.08, offsetSec: 0.08 },
  ],
  save: [
    { frequency: 523.25, durationSec: 0.07, type: 'triangle', gain: 0.06, offsetSec: 0 },
    { frequency: 659.25, durationSec: 0.1, type: 'triangle', gain: 0.06, offsetSec: 0.06 },
  ],
  delete: [
    { frequency: 340, durationSec: 0.09, type: 'sine', gain: 0.07, offsetSec: 0 },
    { frequency: 220, durationSec: 0.12, type: 'sine', gain: 0.07, offsetSec: 0.07 },
  ],
  click: [{ frequency: 640, durationSec: 0.035, type: 'sine', gain: 0.04, offsetSec: 0 }],
  error: [
    { frequency: 240, durationSec: 0.12, type: 'sawtooth', gain: 0.05, offsetSec: 0 },
    { frequency: 190, durationSec: 0.15, type: 'sawtooth', gain: 0.05, offsetSec: 0.11 },
  ],
};

let sharedAudioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedAudioContext) {
    sharedAudioContext = new AudioCtx();
  }
  return sharedAudioContext;
}

export function playSoundEffect(effect: SoundEffectType, enabled: boolean): boolean {
  if (!enabled) return false;

  try {
    const ctx = getAudioContext();
    if (!ctx) return false;

    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const now = ctx.currentTime;
    const steps = SOUND_PATTERNS[effect];

    for (const step of steps) {
      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      osc.type = step.type;
      osc.frequency.setValueAtTime(step.frequency, now + step.offsetSec);

      gainNode.gain.setValueAtTime(step.gain, now + step.offsetSec);
      gainNode.gain.exponentialRampToValueAtTime(
        0.0001,
        now + step.offsetSec + step.durationSec,
      );

      osc.connect(gainNode);
      gainNode.connect(ctx.destination);

      osc.start(now + step.offsetSec);
      osc.stop(now + step.offsetSec + step.durationSec);
    }

    return true;
  } catch {
    return false;
  }
}

export function resetAudioContextForTest(): void {
  sharedAudioContext = null;
}
