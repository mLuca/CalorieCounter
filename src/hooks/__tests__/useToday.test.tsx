import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockAppNavigationService } from '../../services/appNavigationService';
import { toDateKey } from '../../utils/dates';
import { useToday } from '../useToday';

const nextMorning = new Date(2026, 10, 30, 8, 0);

describe('useToday', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 29, 23, 50));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('moves to the new day at midnight, and again the night after', () => {
    const { result } = renderHook(() => useToday(new MockAppNavigationService()));
    expect(toDateKey(result.current)).toBe('2026-11-29');

    act(() => void vi.advanceTimersByTime(11 * 60_000));
    expect(toDateKey(result.current)).toBe('2026-11-30');

    act(() => void vi.advanceTimersByTime(24 * 60 * 60_000));
    expect(toDateKey(result.current)).toBe('2026-12-01');
  });

  it.each([
    ['the page becomes visible', () => document.dispatchEvent(new Event('visibilitychange'))],
    ['the window gets focus', () => window.dispatchEvent(new Event('focus'))],
  ])('re-checks the date when %s', (_label, wake) => {
    const { result } = renderHook(() => useToday(new MockAppNavigationService()));

    // Changing only the clock simulates timers that were suspended in the background
    vi.setSystemTime(nextMorning);
    act(() => void wake());
    expect(toDateKey(result.current)).toBe('2026-11-30');
  });

  it('re-checks the date when the Android app resumes and stops after unmount', async () => {
    const navigation = new MockAppNavigationService();
    const { result, unmount } = renderHook(() => useToday(navigation));
    await act(async () => {});

    vi.setSystemTime(nextMorning);
    act(() => navigation.triggerResume());
    expect(toDateKey(result.current)).toBe('2026-11-30');

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the same Date instance while the day is unchanged', () => {
    const { result } = renderHook(() => useToday(new MockAppNavigationService()));
    const before = result.current;
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(result.current).toBe(before);
  });
});
