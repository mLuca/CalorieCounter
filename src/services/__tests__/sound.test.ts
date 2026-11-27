import { beforeEach, describe, expect, it, vi } from 'vitest';
import { playSoundEffect, resetAudioContextForTest } from '../sound';

describe('sound effect service', () => {
  beforeEach(() => {
    resetAudioContextForTest();
  });

  it('does not play audio when soundEnabled is false', () => {
    const ctorSpy = vi.fn();
    vi.stubGlobal('AudioContext', ctorSpy);

    expect(playSoundEffect('scan', false)).toBe(false);
    expect(ctorSpy).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });

  it('synthesizes Web Audio oscillator tones when soundEnabled is true', () => {
    const startSpy = vi.fn();
    const stopSpy = vi.fn();

    class MockAudioContext {
      currentTime = 0;
      state = 'running';
      destination = {};
      resume = vi.fn();
      createOscillator = () => ({
        type: 'sine',
        frequency: { setValueAtTime: vi.fn() },
        connect: vi.fn(),
        start: startSpy,
        stop: stopSpy,
      });
      createGain = () => ({
        gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(),
      });
    }

    vi.stubGlobal('AudioContext', MockAudioContext);

    expect(playSoundEffect('scan', true)).toBe(true);
    expect(startSpy).toHaveBeenCalledTimes(2);
    expect(stopSpy).toHaveBeenCalledTimes(2);

    vi.unstubAllGlobals();
  });
});
