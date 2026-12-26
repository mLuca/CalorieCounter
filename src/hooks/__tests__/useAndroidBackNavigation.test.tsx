import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MockAppNavigationService } from '../../services/appNavigationService';
import type { UnlockedSession } from '../../services/profileService';
import { SaveQueue } from '../../services/saveQueue';
import { useAndroidBackNavigation } from '../useAndroidBackNavigation';

function setUp({ signedIn = true } = {}) {
  const appNavigationService = new MockAppNavigationService();
  const addListener = vi.spyOn(appNavigationService, 'addBackButtonListener');
  const saveQueue = new SaveQueue({ save: async (s) => s, load: async (s) => s });
  if (signedIn) saveQueue.open({ profile: { id: 'p' } } as unknown as UnlockedSession);
  const view = renderHook(() =>
    useAndroidBackNavigation({ appNavigationService, saveQueue, exitConfirmWindowMs: 2000 }),
  );
  return {
    ...view,
    addListener,
    exitCount: () => appNavigationService.exitCount,
    pressBack: () => act(() => appNavigationService.triggerBack()),
  };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('useAndroidBackNavigation', () => {
  it('calls only the newest handler, and the one below once that is gone', () => {
    const { result, pressBack, exitCount } = setUp();
    const page = vi.fn();
    const dialog = vi.fn();
    result.current.registerBackHandler({ current: page });
    const removeDialog = result.current.registerBackHandler({ current: dialog });

    pressBack();
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(page).not.toHaveBeenCalled();

    removeDialog();
    pressBack();
    expect(page).toHaveBeenCalledTimes(1);
    expect(exitCount()).toBe(0);
  });

  it('leaves the app with a second press in time', () => {
    const { result, pressBack, exitCount } = setUp();
    pressBack();
    expect(result.current.exitToastVisible).toBe(true);
    expect(exitCount()).toBe(0);

    pressBack();
    expect(exitCount()).toBe(1);
    expect(result.current.exitToastVisible).toBe(false);
  });

  it('starts over if the second press comes too late', () => {
    const { result, pressBack, exitCount } = setUp();
    pressBack();
    act(() => void vi.advanceTimersByTime(1800));
    expect(result.current.exitToastFading).toBe(true);
    act(() => void vi.advanceTimersByTime(300));
    expect(result.current.exitToastVisible).toBe(false);

    pressBack();
    expect(exitCount()).toBe(0);
    expect(result.current.exitToastVisible).toBe(true);
  });

  it('leaves the app at once while nobody is signed in', () => {
    const { pressBack, exitCount } = setUp({ signedIn: false });
    pressBack();
    expect(exitCount()).toBe(1);
  });

  it('listens to Android only once, however often the app renders', () => {
    const { rerender, addListener } = setUp();
    rerender();
    rerender();
    expect(addListener).toHaveBeenCalledTimes(1);
  });
});
