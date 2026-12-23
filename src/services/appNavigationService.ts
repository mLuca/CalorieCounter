import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';

/**
 * Platform-abstracted Android hardware Back button / gesture navigation service.
 *
 * Uses the industry-standard `@capacitor/app` plugin on native Android (which hooks
 * AndroidX `OnBackPressedDispatcher` for both 3-button and gesture navigation),
 * degrades to a clean no-op on Web, and provides a deterministic mock for tests.
 */
export interface AppNavigationService {
  isAndroidApp(): boolean;
  addBackButtonListener(handler: () => void): Promise<() => void>;
  /** Notifies when the Android app returns to the foreground */
  addResumeListener(handler: () => void): Promise<() => void>;
  exitApp(): Promise<void>;
}

export class WebNoopAppNavigationService implements AppNavigationService {
  isAndroidApp(): boolean {
    return false;
  }

  async addBackButtonListener(_handler: () => void): Promise<() => void> {
    return () => {};
  }

  async addResumeListener(_handler: () => void): Promise<() => void> {
    return () => {};
  }

  async exitApp(): Promise<void> {
    // Web browsers manage tab lifecycle natively
  }
}

export class CapacitorAppNavigationService implements AppNavigationService {
  isAndroidApp(): boolean {
    return true;
  }

  async addBackButtonListener(handler: () => void): Promise<() => void> {
    const handle = await CapacitorApp.addListener('backButton', () => {
      handler();
    });
    return () => {
      void handle.remove();
    };
  }

  async addResumeListener(handler: () => void): Promise<() => void> {
    const handle = await CapacitorApp.addListener('resume', handler);
    return () => {
      void handle.remove();
    };
  }

  async exitApp(): Promise<void> {
    await CapacitorApp.exitApp();
  }
}

/**
 * Deterministic mock implementation used in unit and end-to-end UI tests.
 */
export class MockAppNavigationService implements AppNavigationService {
  private readonly listeners = new Set<() => void>();
  private readonly resumeListeners = new Set<() => void>();
  public exitCount = 0;

  isAndroidApp(): boolean {
    return true;
  }

  async addBackButtonListener(handler: () => void): Promise<() => void> {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  triggerBack(): void {
    for (const listener of Array.from(this.listeners)) {
      listener();
    }
  }

  async addResumeListener(handler: () => void): Promise<() => void> {
    this.resumeListeners.add(handler);
    return () => {
      this.resumeListeners.delete(handler);
    };
  }

  triggerResume(): void {
    for (const listener of Array.from(this.resumeListeners)) {
      listener();
    }
  }

  async exitApp(): Promise<void> {
    this.exitCount += 1;
  }
}

export function createDefaultAppNavigationService(): AppNavigationService {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    return new CapacitorAppNavigationService();
  }
  return new WebNoopAppNavigationService();
}
