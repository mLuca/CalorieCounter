import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n';
import { MemoryDevicePrefsStorage } from '../../services/sessionStorage';
import type { Language, ThemeMode } from '../../types/models';
import { useAppearanceSync } from '../useAppearanceSync';

const root = document.documentElement;
const systemBarsService = { setTheme: vi.fn(async () => {}) };

function setUp(profile: { language?: Language; theme?: ThemeMode } = {}) {
  const devicePrefs = new MemoryDevicePrefsStorage();
  const view = renderHook(
    ({ language, theme }: typeof profile) =>
      useAppearanceSync({
        profileLanguage: language,
        profileTheme: theme,
        devicePrefs,
        systemBarsService,
      }),
    { initialProps: profile },
  );
  return { ...view, devicePrefs };
}

afterEach(async () => {
  systemBarsService.setTheme.mockClear();
  root.classList.remove('dark');
  await act(async () => void (await i18n.changeLanguage('de')));
});

describe('useAppearanceSync', () => {
  it('uses the language of the profile, and keeps it after signing out', () => {
    const { result, rerender, devicePrefs } = setUp();
    expect(root.lang).toBe('de');

    rerender({ language: 'en' });
    expect(i18n.language).toBe('en');
    expect(root.lang).toBe('en');
    expect(devicePrefs.getLastLanguage()).toBe('en');

    rerender({});
    expect(result.current.preAuthLanguage).toBe('en');
    expect(i18n.language).toBe('en');
  });

  it('remembers a language chosen before signing in', () => {
    const { result, devicePrefs } = setUp();
    act(() => result.current.setPreAuthLanguage('en'));
    expect(i18n.language).toBe('en');
    expect(devicePrefs.getLastLanguage()).toBe('en');
  });

  it('applies the theme to the document and the system bars', () => {
    const { rerender } = setUp({ theme: 'dark' });
    expect(root).toHaveClass('dark');
    expect(systemBarsService.setTheme).toHaveBeenLastCalledWith('dark');

    rerender({ theme: 'light' });
    expect(root).not.toHaveClass('dark');
    expect(systemBarsService.setTheme).toHaveBeenLastCalledWith('light');

    rerender({});
    expect(systemBarsService.setTheme).toHaveBeenLastCalledWith('system');
  });

  it('follows the device while the theme is `system`, and only then', () => {
    let deviceIsDark = false;
    const listeners = new Set<() => void>();
    const matchMedia = vi.spyOn(window, 'matchMedia').mockImplementation(
      () =>
        ({
          matches: deviceIsDark,
          addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
          removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
        }) as unknown as MediaQueryList,
    );
    const { rerender } = setUp({ theme: 'system' });
    expect(root).not.toHaveClass('dark');

    deviceIsDark = true;
    listeners.forEach((listener) => listener());
    expect(root).toHaveClass('dark');

    rerender({ theme: 'light' });
    expect(listeners.size).toBe(0);
    matchMedia.mockRestore();
  });
});
