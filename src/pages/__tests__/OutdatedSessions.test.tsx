import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import '../../i18n';
import { AppRoutes } from '../../App';
import { AppProvider } from '../../context/AppContext';
import { MockBiometricService } from '../../services/biometricService';
import { ProfileService } from '../../services/profileService';
import { MemoryDevicePrefsStorage } from '../../services/sessionStorage';
import { ControllableStorage, PASSWORD, USERNAME, mountSeeded } from '../../test/mountSeeded';

async function editSettings(user: UserEvent) {
  await user.click(await screen.findByRole('radio', { name: 'Dunkel' }));
}

describe('a profile changed in another tab', () => {
  it('asks to sign in again after a password change and never undoes it', async () => {
    const user = userEvent.setup();
    const { service, rememberedSession } = await mountSeeded({ path: '/settings' });
    await screen.findByLabelText(/Kalorienlimit/);
    await service.changePassword(await service.authenticate(USERNAME, PASSWORD), 'new-pass');

    await editSettings(user);
    const dialog = await screen.findByRole('alertdialog', { name: 'Bitte erneut anmelden' });
    expect(screen.queryByTestId('save-error-banner')).not.toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Zur Anmeldung' }));
    expect(await screen.findByLabelText('Passwort')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    // The remembered key is shared by all tabs and may already be the new one
    expect(await rememberedSession.load()).not.toBeNull();
    await expect(service.authenticate(USERNAME, 'new-pass')).resolves.toBeDefined();
    await expect(service.authenticate(USERNAME, PASSWORD)).rejects.toThrow();
  });

  it('does not bring back a deleted profile and offers to create a new one', async () => {
    const user = userEvent.setup();
    const { storage, profileId } = await mountSeeded({ path: '/settings' });
    await screen.findByLabelText(/Kalorienlimit/);
    await storage.deleteProfile(profileId);

    await editSettings(user);
    await user.click(await screen.findByRole('button', { name: 'Zur Anmeldung' }));
    expect(await screen.findByRole('button', { name: 'Profil erstellen' })).toBeInTheDocument();
    expect(await storage.countProfiles()).toBe(0);
  });

  it('can still be left through Sign Out', async () => {
    const user = userEvent.setup();
    const { storage, profileId } = await mountSeeded({ path: '/settings' });
    const input = await screen.findByLabelText(/Kalorienlimit/);
    await storage.deleteProfile(profileId);

    await user.clear(input);
    await user.type(input, '1500');
    await user.click(screen.getByRole('button', { name: 'Abmelden / Sperren' }));
    await waitFor(() => expect(screen.queryByLabelText(/Kalorienlimit/)).not.toBeInTheDocument());
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });
});

describe('a temporary storage error while opening a profile', () => {
  it('keeps the remembered key', async () => {
    const { rememberedSession } = await mountSeeded({
      beforeMount: (storage) => {
        storage.failReads = true;
      },
    });
    await screen.findByLabelText('Benutzername');
    expect(await rememberedSession.load()).not.toBeNull();
  });

  it('keeps the biometric enrollment', async () => {
    const storage = new ControllableStorage();
    const service = new ProfileService(storage, 1_000, true);
    const session = await service.createProfile(USERNAME, PASSWORD);
    const biometricService = new MockBiometricService();
    await biometricService.enroll(session.profile.id, await service.exportSessionKey(session));
    const devicePrefs = new MemoryDevicePrefsStorage();
    devicePrefs.setLastUsername(USERNAME);

    storage.failReads = true;
    render(
      <AppProvider
        storageAdapter={storage}
        devicePrefsStorage={devicePrefs}
        biometricService={biometricService}
        pbkdf2Iterations={1_000}
      >
        <MemoryRouter>
          <AppRoutes />
        </MemoryRouter>
      </AppProvider>,
    );
    const unlock = await screen.findByRole('button', { name: 'Mit Biometrie entsperren' });
    expect(await biometricService.hasEnrollment(session.profile.id)).toBe(true);

    storage.failReads = false;
    await userEvent.setup().click(unlock);
    expect(await screen.findByTestId('daily-calories-consumed')).toBeInTheDocument();
  });
});
