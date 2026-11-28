import { describe, expect, it } from 'vitest';
import {
  MockBiometricService,
  WebNoopBiometricService,
} from '../biometricService';

describe('BiometricService contract', () => {
  it('reports unavailable on web platform', async () => {
    const webBio = new WebNoopBiometricService();
    expect(webBio.isAndroidApp()).toBe(false);
    expect(await webBio.isAvailable()).toBe(false);
    expect(await webBio.hasEnrollment('user-1')).toBe(false);
  });

  it('supports per-user biometric enrollment, unlock, cancellation, and unenrollment on Android', async () => {
    const bio = new MockBiometricService({ available: true });

    expect(bio.isAndroidApp()).toBe(true);
    expect(await bio.isAvailable()).toBe(true);

    // Enroll User A only
    const enrollA = await bio.enroll('id-a', 'secret-key-a', 'Enroll');
    expect(enrollA).toEqual({ enrolled: true, cancelled: false });
    expect(await bio.hasEnrollment('id-a')).toBe(true);
    expect(await bio.hasEnrollment('id-b')).toBe(false);

    // Unlock User A succeeds
    const unlockA = await bio.unlock('id-a', 'Unlock');
    expect(unlockA).toEqual({ secret: 'secret-key-a', cancelled: false });

    // Simulate user pressing Back / cancelling biometric prompt
    bio.setNextOutcome('cancel');
    const cancelled = await bio.unlock('id-a', 'Unlock');
    expect(cancelled).toEqual({ secret: null, cancelled: true });

    // Enroll User B and unenroll User A -> User B stays enrolled
    await bio.enroll('id-b', 'secret-key-b', 'Enroll');
    await bio.unenroll('id-a');
    expect(await bio.hasEnrollment('id-a')).toBe(false);
    expect(await bio.hasEnrollment('id-b')).toBe(true);
  });
});
