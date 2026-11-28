import { Capacitor, registerPlugin } from '@capacitor/core';

/**
 * Platform-abstracted biometric authentication & Android soft-keyboard helper.
 *
 * - On Web / PWA: `WebNoopBiometricService` reports `isAndroidApp() === false` and
 *   hides all Android-only biometric controls.
 * - On Android (Capacitor): `NativeAndroidBiometricService` bridges to the native
 *   `BiometricAuthPlugin` backed by `androidx.biometric.BiometricPrompt` + `AndroidKeyStore`.
 * - In tests: `MockBiometricService` provides deterministic control over enrollment,
 *   unlock success, and Back/Cancel behavior.
 */

export interface BiometricEnrollResult {
  enrolled: boolean;
  cancelled: boolean;
}

export interface BiometricUnlockResult {
  secret: string | null;
  cancelled: boolean;
}

export interface BiometricService {
  isAndroidApp(): boolean;
  isAvailable(): Promise<boolean>;
  hasEnrollment(profileId: string): Promise<boolean>;
  enroll(
    profileId: string,
    secret: string,
    promptTitle: string,
    promptSubtitle?: string,
    negativeButtonText?: string,
  ): Promise<BiometricEnrollResult>;
  unlock(
    profileId: string,
    promptTitle: string,
    promptSubtitle?: string,
    negativeButtonText?: string,
  ): Promise<BiometricUnlockResult>;
  unenroll(profileId: string): Promise<void>;
  showSoftKeyboard(): Promise<void>;
}

interface NativeBiometricPluginContract {
  isAvailable(): Promise<{ available: boolean }>;
  hasEnrollment(options: { profileId: string }): Promise<{ enrolled: boolean }>;
  enroll(options: {
    profileId: string;
    secret: string;
    title: string;
    subtitle?: string;
    negativeButtonText?: string;
  }): Promise<{ enrolled: boolean; cancelled: boolean }>;
  unlock(options: {
    profileId: string;
    title: string;
    subtitle?: string;
    negativeButtonText?: string;
  }): Promise<{ secret?: string | null; cancelled: boolean }>;
  unenroll(options: { profileId: string }): Promise<void>;
  showKeyboard(): Promise<void>;
}

const NativeBiometricPlugin = registerPlugin<NativeBiometricPluginContract>('BiometricAuth');

export class WebNoopBiometricService implements BiometricService {
  isAndroidApp(): boolean {
    return false;
  }

  async isAvailable(): Promise<boolean> {
    return false;
  }

  async hasEnrollment(_profileId: string): Promise<boolean> {
    return false;
  }

  async enroll(
    _profileId: string,
    _secret: string,
    _promptTitle: string,
    _promptSubtitle?: string,
    _negativeButtonText?: string,
  ): Promise<BiometricEnrollResult> {
    return { enrolled: false, cancelled: false };
  }

  async unlock(
    _profileId: string,
    _promptTitle: string,
    _promptSubtitle?: string,
    _negativeButtonText?: string,
  ): Promise<BiometricUnlockResult> {
    return { secret: null, cancelled: false };
  }

  async unenroll(_profileId: string): Promise<void> {
    // No-op on web
  }

  async showSoftKeyboard(): Promise<void> {
    // Browser handles focus natively
  }
}

export class NativeAndroidBiometricService implements BiometricService {
  isAndroidApp(): boolean {
    return true;
  }

  async isAvailable(): Promise<boolean> {
    try {
      const res = await NativeBiometricPlugin.isAvailable();
      return Boolean(res.available);
    } catch {
      return false;
    }
  }

  async hasEnrollment(profileId: string): Promise<boolean> {
    try {
      const res = await NativeBiometricPlugin.hasEnrollment({ profileId });
      return Boolean(res.enrolled);
    } catch {
      return false;
    }
  }

  async enroll(
    profileId: string,
    secret: string,
    promptTitle: string,
    promptSubtitle?: string,
    negativeButtonText?: string,
  ): Promise<BiometricEnrollResult> {
    try {
      const res = await NativeBiometricPlugin.enroll({
        profileId,
        secret,
        title: promptTitle,
        subtitle: promptSubtitle,
        negativeButtonText,
      });
      return {
        enrolled: Boolean(res.enrolled),
        cancelled: Boolean(res.cancelled),
      };
    } catch {
      return { enrolled: false, cancelled: true };
    }
  }

  async unlock(
    profileId: string,
    promptTitle: string,
    promptSubtitle?: string,
    negativeButtonText?: string,
  ): Promise<BiometricUnlockResult> {
    try {
      const res = await NativeBiometricPlugin.unlock({
        profileId,
        title: promptTitle,
        subtitle: promptSubtitle,
        negativeButtonText,
      });
      return {
        secret: res.secret ?? null,
        cancelled: Boolean(res.cancelled),
      };
    } catch {
      return { secret: null, cancelled: true };
    }
  }

  async unenroll(profileId: string): Promise<void> {
    try {
      await NativeBiometricPlugin.unenroll({ profileId });
    } catch {
      // Ignore cleanup errors
    }
  }

  async showSoftKeyboard(): Promise<void> {
    try {
      await NativeBiometricPlugin.showKeyboard();
    } catch {
      // Ignore keyboard helper errors
    }
  }
}

/**
 * Deterministic in-memory mock implementation used by unit and UI feature tests.
 */
export class MockBiometricService implements BiometricService {
  private readonly available: boolean;
  private readonly secrets = new Map<string, string>();
  private nextOutcome: 'success' | 'cancel' = 'success';

  constructor(options: { available?: boolean } = {}) {
    this.available = options.available ?? true;
  }

  setNextOutcome(outcome: 'success' | 'cancel'): void {
    this.nextOutcome = outcome;
  }

  isAndroidApp(): boolean {
    return true;
  }

  async isAvailable(): Promise<boolean> {
    return this.available;
  }

  async hasEnrollment(profileId: string): Promise<boolean> {
    return this.secrets.has(profileId);
  }

  async enroll(
    profileId: string,
    secret: string,
    _promptTitle?: string,
    _promptSubtitle?: string,
    _negativeButtonText?: string,
  ): Promise<BiometricEnrollResult> {
    const outcome = this.nextOutcome;
    this.nextOutcome = 'success';
    if (!this.available || outcome === 'cancel') {
      return { enrolled: false, cancelled: outcome === 'cancel' };
    }
    this.secrets.set(profileId, secret);
    return { enrolled: true, cancelled: false };
  }

  async unlock(
    profileId: string,
    _promptTitle?: string,
    _promptSubtitle?: string,
    _negativeButtonText?: string,
  ): Promise<BiometricUnlockResult> {
    const outcome = this.nextOutcome;
    this.nextOutcome = 'success';
    if (!this.available || outcome === 'cancel') {
      return { secret: null, cancelled: true };
    }
    const secret = this.secrets.get(profileId) ?? null;
    return { secret, cancelled: false };
  }

  async unenroll(profileId: string): Promise<void> {
    this.secrets.delete(profileId);
  }

  async showSoftKeyboard(): Promise<void> {
    // Trackable via spy in tests
  }
}

export function createDefaultBiometricService(): BiometricService {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    return new NativeAndroidBiometricService();
  }
  return new WebNoopBiometricService();
}
