import { Capacitor, registerPlugin } from '@capacitor/core';
import type { ThemeMode } from '../types/models';

/**
 * Matches the Android status and navigation bar to the theme selected in the app. The native
 * side (`SystemBarsPlugin`) receives the mode instead of a color, so it can follow the system
 * on its own while the theme is `system`.
 *
 * The official `@capacitor/status-bar` plugin is not used because on Android 15+ it can change
 * neither the background nor the navigation bar.
 */
export interface SystemBarsService {
  setTheme(theme: ThemeMode): Promise<void>;
}

const NativeSystemBars = registerPlugin<{
  setTheme(options: { theme: ThemeMode }): Promise<void>;
}>('SystemBars');

export class WebNoopSystemBarsService implements SystemBarsService {
  async setTheme(_theme: ThemeMode): Promise<void> {
    // Browsers style their own interface
  }
}

export class NativeAndroidSystemBarsService implements SystemBarsService {
  async setTheme(theme: ThemeMode): Promise<void> {
    try {
      await NativeSystemBars.setTheme({ theme });
    } catch {
      // Purely cosmetic, so a failure must not affect the app
    }
  }
}

export function createDefaultSystemBarsService(): SystemBarsService {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    return new NativeAndroidSystemBarsService();
  }
  return new WebNoopSystemBarsService();
}
