import { useCallback, useEffect, useState } from 'react';
import i18n from '../i18n';
import type { DevicePrefsStorage } from '../services/sessionStorage';
import type { SystemBarsService } from '../services/systemBarsService';
import { DEFAULT_PREFERENCES, type Language, type ThemeMode } from '../types/models';

/**
 * Applies the selected theme (`light`, `dark`, or `system`) to `document.documentElement`.
 */
function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const prefersDark =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;

  const isDark = theme === 'dark' || (theme === 'system' && prefersDark);
  root.classList.toggle('dark', isDark);
}

export interface AppearanceSyncOptions {
  /** Preferences of the open profile, or `undefined` while nobody is signed in */
  profileLanguage: Language | undefined;
  profileTheme: ThemeMode | undefined;
  devicePrefs: DevicePrefsStorage;
  systemBarsService: SystemBarsService;
}

/**
 * Applies language and theme to everything outside React: i18next, the document and the
 * Android system bars. Returns the language used while nobody is signed in.
 */
export function useAppearanceSync({
  profileLanguage,
  profileTheme,
  devicePrefs,
  systemBarsService,
}: AppearanceSyncOptions) {
  const [preAuthLanguage, setPreAuthLanguageState] = useState<Language>(
    () => devicePrefs.getLastLanguage() ?? DEFAULT_PREFERENCES.language,
  );

  // Synchronize i18next language with active user's preference or pre-auth language selector
  const activeLanguage = profileLanguage ?? preAuthLanguage;
  useEffect(() => {
    if (i18n.language !== activeLanguage) {
      void i18n.changeLanguage(activeLanguage);
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = activeLanguage;
    }
  }, [activeLanguage]);

  // Remember the profile's language on this device, so the sign-in screen keeps using it
  useEffect(() => {
    if (!profileLanguage) return;
    setPreAuthLanguageState(profileLanguage);
    devicePrefs.setLastLanguage(profileLanguage);
  }, [profileLanguage, devicePrefs]);

  // Synchronize light/dark/system theme and react to OS color-scheme changes in system mode
  const activeTheme = profileTheme ?? 'system';
  useEffect(() => {
    applyThemeToDocument(activeTheme);
    if (
      activeTheme !== 'system' ||
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => applyThemeToDocument('system');
    mediaQuery.addEventListener('change', handler);
    return () => mediaQuery.removeEventListener('change', handler);
  }, [activeTheme]);

  useEffect(() => {
    void systemBarsService.setTheme(activeTheme);
  }, [systemBarsService, activeTheme]);

  const setPreAuthLanguage = useCallback(
    (lang: Language) => {
      setPreAuthLanguageState(lang);
      devicePrefs.setLastLanguage(lang);
    },
    [devicePrefs],
  );

  return { preAuthLanguage, setPreAuthLanguage };
}
