import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import '../../i18n';
import { AppRoutes } from '../../App';
import { AppProvider } from '../../context/AppContext';
import { MockBiometricService } from '../../services/biometricService';
import { ProfileService } from '../../services/profileService';
import {
  MemoryDevicePrefsStorage,
  MemoryRememberedSessionStorage,
} from '../../services/sessionStorage';
import { ControllableStorage, PASSWORD, USERNAME } from '../../test/mountSeeded';

const OLD_ITERATIONS = 1_000;
const NEW_ITERATIONS = 2_000;

/** Opens the app at the sign-in screen with a profile whose key has the former cost */
async function mountWithOldProfile({ android = false, bioAvailable = true } = {}) {
  const storage = new ControllableStorage();
  const oldService = new ProfileService(storage, OLD_ITERATIONS, android);
  const created = await oldService.createProfile(USERNAME, PASSWORD);
  const profileId = created.profile.id;

  const biometricService = new MockBiometricService({ available: bioAvailable });
  if (android) {
    // Enrolled earlier, even if the sensor is not available today
    const earlier = new MockBiometricService();
    await earlier.enroll(profileId, await oldService.exportSessionKey(created));
    biometricService.hasEnrollment = (id) => earlier.hasEnrollment(id);
    biometricService.unenroll = (id) => earlier.unenroll(id);
    biometricService.enroll = (...args) => earlier.enroll(...args);
    biometricService.unlock = (...args) => earlier.unlock(...args);
    // The user prefers to type the password this time
    earlier.setNextOutcome('cancel');
  }
  const devicePrefs = new MemoryDevicePrefsStorage();
  devicePrefs.setLastUsername(USERNAME);
  const rememberedSession = new MemoryRememberedSessionStorage();

  render(
    <AppProvider
      storageAdapter={storage}
      devicePrefsStorage={devicePrefs}
      rememberedSessionStorage={rememberedSession}
      biometricService={android ? biometricService : undefined}
      pbkdf2Iterations={NEW_ITERATIONS}
    >
      <MemoryRouter>
        <AppRoutes />
      </MemoryRouter>
    </AppProvider>,
  );
  const user = userEvent.setup();
  const signIn = async () => {
    await user.type(await screen.findByLabelText('Passwort'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Entsperren' }));
  };
  const iterations = async () => (await storage.getProfile(profileId))?.iterations;
  return { user, storage, profileId, biometricService, rememberedSession, signIn, iterations };
}

const TRACKING = 'daily-calories-consumed';

describe('signing in to a profile with a weaker key', () => {
  it('replaces the key and remembers the new one', async () => {
    const { user, storage, rememberedSession, signIn, iterations } = await mountWithOldProfile();
    await user.click(await screen.findByLabelText('Angemeldet bleiben'));
    await signIn();
    expect(await screen.findByTestId(TRACKING)).toBeInTheDocument();
    expect(await iterations()).toBe(NEW_ITERATIONS);

    const service = new ProfileService(storage, NEW_ITERATIONS);
    await waitFor(async () => expect(await rememberedSession.load()).not.toBeNull());
    const remembered = await rememberedSession.load();
    await expect(
      service.authenticateWithKey(remembered!.profileId, remembered!.key),
    ).resolves.toBeDefined();
  });

  it('still signs in, with biometric login intact, if the new key cannot be stored', async () => {
    const { storage, profileId, biometricService, signIn, iterations } = await mountWithOldProfile({
      android: true,
    });
    storage.failWrites = true;
    await signIn();
    expect(await screen.findByTestId(TRACKING)).toBeInTheDocument();
    expect(await iterations()).toBe(OLD_ITERATIONS);
    expect(await biometricService.hasEnrollment(profileId)).toBe(true);
    expect(screen.queryByTestId('save-error-banner')).not.toBeInTheDocument();
  });

  it.each([
    ['Aktivieren', true],
    ['Überspringen', false],
  ])('offers biometric login again before going on (%s)', async (button, enrolled) => {
    const { user, storage, profileId, biometricService, signIn } = await mountWithOldProfile({
      android: true,
    });
    await signIn();
    const dialog = await screen.findByRole('dialog', {
      name: 'Biometrische Anmeldung aktivieren?',
    });
    expect(dialog).toHaveTextContent('Schlüssel erneuert');
    expect(screen.queryByTestId(TRACKING)).not.toBeInTheDocument();
    expect(await biometricService.hasEnrollment(profileId)).toBe(false);

    await user.click(within(dialog).getByRole('button', { name: button }));
    expect(await screen.findByTestId(TRACKING)).toBeInTheDocument();
    expect(await biometricService.hasEnrollment(profileId)).toBe(enrolled);
    if (enrolled) {
      const { secret } = await biometricService.unlock(profileId);
      const service = new ProfileService(storage, NEW_ITERATIONS, true);
      await expect(service.authenticateWithRawKey(profileId, secret!)).resolves.toBeDefined();
    }
  });

  it('does not offer it if the device cannot use it at the moment', async () => {
    const { profileId, biometricService, signIn } = await mountWithOldProfile({
      android: true,
      bioAvailable: false,
    });
    await signIn();
    expect(await screen.findByTestId(TRACKING)).toBeInTheDocument();
    expect(await biometricService.hasEnrollment(profileId)).toBe(false);
  });
});
