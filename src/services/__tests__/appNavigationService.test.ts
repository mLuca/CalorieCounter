import { describe, expect, it, vi } from 'vitest';
import {
  MockAppNavigationService,
  WebNoopAppNavigationService,
} from '../appNavigationService';

describe('AppNavigationService contract', () => {
  it('reports non-Android on web platform and performs no-op back registration', async () => {
    const webNav = new WebNoopAppNavigationService();
    expect(webNav.isAndroidApp()).toBe(false);
    const unsub = await webNav.addBackButtonListener(vi.fn());
    expect(typeof unsub).toBe('function');
    unsub();
    await expect(webNav.exitApp()).resolves.toBeUndefined();
  });

  it('dispatches hardware back button events and tracks exitApp calls in Android mock', async () => {
    const nav = new MockAppNavigationService();
    const handler = vi.fn();

    expect(nav.isAndroidApp()).toBe(true);
    const unsub = await nav.addBackButtonListener(handler);

    nav.triggerBack();
    expect(handler).toHaveBeenCalledTimes(1);

    unsub();
    nav.triggerBack();
    expect(handler).toHaveBeenCalledTimes(1);

    expect(nav.exitCount).toBe(0);
    await nav.exitApp();
    expect(nav.exitCount).toBe(1);
  });

  it('notifies resume listeners until they are removed', async () => {
    const nav = new MockAppNavigationService();
    const handler = vi.fn();
    const unsub = await nav.addResumeListener(handler);
    nav.triggerResume();
    unsub();
    nav.triggerResume();
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
