import { screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { useApp } from '../../context/AppContext';
import { MockBiometricService } from '../../services/biometricService';
import { PASSWORD, USERNAME, mountSeeded } from '../../test/mountSeeded';

async function confirmDeletion(user: UserEvent, password = PASSWORD) {
  await user.type(await screen.findByLabelText('Passwort zur Bestätigung'), password);
  await user.click(screen.getByRole('button', { name: 'Endgültig löschen' }));
}

describe('deleting a profile', () => {
  it('removes the last profile with everything that belongs to it and starts over', async () => {
    const user = userEvent.setup();
    const { storage, rememberedSession, devicePrefs } = await mountSeeded({ path: '/settings' });
    await user.click(await screen.findByRole('button', { name: 'Profil löschen' }));
    expect(screen.getByText(new RegExp(`„${USERNAME}“ wird mit allen`))).toBeInTheDocument();
    await confirmDeletion(user);

    expect(await screen.findByRole('button', { name: 'Profil erstellen' })).toBeInTheDocument();
    expect(screen.getByLabelText('Benutzername')).toHaveValue('');
    expect(await storage.countProfiles()).toBe(0);
    expect(await rememberedSession.load()).toBeNull();
    expect(devicePrefs.getLastUsername()).toBeNull();
  });

  it('keeps other profiles and what the device remembers about them', async () => {
    const user = userEvent.setup();
    const { service, storage, rememberedSession, devicePrefs } = await mountSeeded({
      path: '/settings/delete',
    });
    await screen.findByLabelText('Passwort zur Bestätigung');
    const other = await service.createProfile('Anna', 'anna-pass');
    await rememberedSession.save({ profileId: other.profile.id, key: other.key });
    devicePrefs.setLastUsername('Anna');

    await confirmDeletion(user);
    expect(await screen.findByRole('button', { name: 'Entsperren' })).toBeInTheDocument();
    expect(await storage.countProfiles()).toBe(1);
    expect((await rememberedSession.load())?.profileId).toBe(other.profile.id);
    expect(devicePrefs.getLastUsername()).toBe('Anna');
    await expect(service.authenticate('Anna', 'anna-pass')).resolves.toBeDefined();
  });

  it.each([
    ['the password is wrong', 'wrong', false, 'Das Passwort ist falsch.'],
    ['storage fails', PASSWORD, true, /noch vollständig vorhanden/],
  ] as const)('changes nothing if %s', async (_label, password, failWrites, message) => {
    const user = userEvent.setup();
    const { storage, rememberedSession, devicePrefs, readStored } = await mountSeeded({
      path: '/settings/delete',
    });
    await screen.findByLabelText('Passwort zur Bestätigung');
    storage.failWrites = failWrites;
    await confirmDeletion(user, password);

    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect((await readStored()).username).toBe(USERNAME);
    expect(await rememberedSession.load()).not.toBeNull();
    expect(devicePrefs.getLastUsername()).toBe(USERNAME);
  });

  it('is not undone by an edit made at the same time', async () => {
    const user = userEvent.setup();
    let edit = async () => false;
    function Editor() {
      const { updatePreferences } = useApp();
      edit = () => updatePreferences({ dailyCalorieLimit: 1234 });
      return null;
    }
    const { storage } = await mountSeeded({ path: '/settings/delete', extra: <Editor /> });
    await screen.findByLabelText('Passwort zur Bestätigung');
    storage.writeDelayMs = 80;
    await confirmDeletion(user);
    await waitFor(() => expect(storage.writeCount).toBe(1));
    const edited = edit();

    await screen.findByRole('button', { name: 'Profil erstellen' });
    await edited;
    expect(await storage.countProfiles()).toBe(0);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.queryByTestId('save-error-banner')).not.toBeInTheDocument();
  });

  it('removes the biometric enrollment on Android', async () => {
    const user = userEvent.setup();
    const biometricService = new MockBiometricService();
    const { profileId } = await mountSeeded({ props: { biometricService } });
    await user.type(await screen.findByLabelText('Benutzername'), USERNAME);
    await user.type(screen.getByLabelText('Passwort'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Entsperren' }));
    await user.click(await screen.findByRole('button', { name: 'Einstellungen öffnen' }));
    await user.click(await screen.findByRole('switch', { name: /biometr/i }));
    await waitFor(async () => expect(await biometricService.hasEnrollment(profileId)).toBe(true));

    await user.click(screen.getByRole('button', { name: 'Profil löschen' }));
    expect(screen.getByText(/Google-Sicherung/)).toBeInTheDocument();
    await confirmDeletion(user);
    await screen.findByRole('button', { name: 'Profil erstellen' });
    expect(await biometricService.hasEnrollment(profileId)).toBe(false);
  });
});
