import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { useApp } from '../../context/AppContext';
import { MockBiometricService } from '../../services/biometricService';
import { PASSWORD, USERNAME, mountSeeded } from '../../test/mountSeeded';

const NEW_PASSWORD = 'new-pass';

async function submit(user: UserEvent, current = PASSWORD, next = NEW_PASSWORD, repeat = next) {
  await user.type(await screen.findByLabelText('Aktuelles Passwort'), current);
  await user.type(screen.getByLabelText('Neues Passwort'), next);
  await user.type(screen.getByLabelText('Neues Passwort bestätigen'), repeat);
  await user.click(screen.getByRole('button', { name: 'Passwort ändern' }));
}

describe('changing the password', () => {
  it('replaces the old password and keeps the profile signed in and remembered', async () => {
    const user = userEvent.setup();
    const { service, rememberedSession } = await mountSeeded({ path: '/settings' });
    await user.click(await screen.findByRole('button', { name: 'Passwort ändern' }));
    await submit(user);

    expect(await screen.findByText('Dein Passwort wurde geändert.')).toBeInTheDocument();
    await expect(service.authenticate(USERNAME, PASSWORD)).rejects.toThrow();
    const remembered = await rememberedSession.load();
    await expect(
      service.authenticateWithKey(remembered!.profileId, remembered!.key),
    ).resolves.toBeDefined();

    // Later edits must use the new key
    await user.click(screen.getByRole('button', { name: 'Fertig' }));
    await user.click(await screen.findByRole('radio', { name: 'Dunkel' }));
    await waitFor(async () =>
      expect(
        (await service.authenticate(USERNAME, NEW_PASSWORD)).profile.preferences.theme,
      ).toBe('dark'),
    );
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('leaves the remembered key of another profile alone', async () => {
    const user = userEvent.setup();
    const { service, rememberedSession } = await mountSeeded({ path: '/settings/password' });
    await screen.findByLabelText('Aktuelles Passwort');
    const other = await service.createProfile('Anna', 'anna-pass');
    await rememberedSession.save({ profileId: other.profile.id, key: other.key });

    await submit(user);
    await screen.findByText('Dein Passwort wurde geändert.');
    expect(await rememberedSession.load()).toEqual({
      profileId: other.profile.id,
      key: other.key,
    });
  });

  it.each([
    ['a wrong current password', ['wrong'], 'Das aktuelle Passwort ist falsch.'],
    ['different new passwords', [PASSWORD, 'abcd', 'abce'], 'Die Passwörter stimmen nicht überein.'],
    // Reported first, because checking the current password takes a while
    ['a new password that is too short', ['wrong', '1234567'], /mindestens 8 Zeichen/],
  ] as const)('refuses %s', async (_label, args, message) => {
    const user = userEvent.setup();
    const { service, storage } = await mountSeeded({ path: '/settings/password' });
    await submit(user, ...args);
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(storage.writeCount).toBe(0);
    await expect(service.authenticate(USERNAME, PASSWORD)).resolves.toBeDefined();
  });

  it('keeps an edit made while the password is being changed', async () => {
    const user = userEvent.setup();
    let edit = () => {};
    function Editor() {
      const { updatePreferences } = useApp();
      edit = () => void updatePreferences({ dailyCalorieLimit: 1234 });
      return null;
    }
    const { service, storage } = await mountSeeded({
      path: '/settings/password',
      extra: <Editor />,
    });
    storage.writeDelayMs = 80;
    await submit(user);
    await waitFor(() => expect(storage.writeCount).toBe(1));
    edit();

    await screen.findByText('Dein Passwort wurde geändert.');
    await waitFor(async () =>
      expect(
        (await service.authenticate(USERNAME, NEW_PASSWORD)).profile.preferences.dailyCalorieLimit,
      ).toBe(1234),
    );
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.queryByTestId('save-error-banner')).not.toBeInTheDocument();
  });

  it('keeps the old password and every sign-in method if saving fails', async () => {
    const user = userEvent.setup();
    const { service, storage, rememberedSession } = await mountSeeded({
      path: '/settings/password',
    });
    await screen.findByLabelText('Aktuelles Passwort');
    storage.failWrites = true;
    await submit(user);

    expect(await screen.findByRole('alert')).toHaveTextContent('Dein altes Passwort gilt weiterhin');
    await expect(service.authenticate(USERNAME, PASSWORD)).resolves.toBeDefined();
    const remembered = await rememberedSession.load();
    await expect(
      service.authenticateWithKey(remembered!.profileId, remembered!.key),
    ).resolves.toBeDefined();
  });
});

describe('changing the password with biometric login on Android', () => {
  async function mountWithBiometrics() {
    const user = userEvent.setup();
    const biometricService = new MockBiometricService();
    const view = await mountSeeded({ props: { biometricService } });
    await user.type(await screen.findByLabelText('Benutzername'), USERNAME);
    await user.type(screen.getByLabelText('Passwort'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Entsperren' }));
    await user.click(await screen.findByRole('button', { name: 'Einstellungen öffnen' }));
    await user.click(await screen.findByRole('switch', { name: /biometr/i }));
    await waitFor(() =>
      expect(screen.getByRole('switch', { name: /biometr/i })).toBeChecked(),
    );
    await user.click(screen.getByRole('button', { name: 'Passwort ändern' }));
    return { ...view, user, biometricService };
  }

  it('switches it off, and sets it up again with the new key on request', async () => {
    const { user, biometricService, profileId, service } = await mountWithBiometrics();
    await submit(user);
    const dialog = await screen.findByRole('dialog');
    expect(await biometricService.hasEnrollment(profileId)).toBe(false);

    await user.click(within(dialog).getByRole('button', { name: 'Aktivieren' }));
    await waitFor(async () => expect(await biometricService.hasEnrollment(profileId)).toBe(true));
    const { secret } = await biometricService.unlock(profileId);
    await expect(service.authenticateWithRawKey(profileId, secret!)).resolves.toBeDefined();
  });

  it('does not offer it again if the device no longer supports it', async () => {
    const user = userEvent.setup();
    const biometricService = new MockBiometricService();
    vi.spyOn(biometricService, 'isAvailable').mockResolvedValue(false);
    const { profileId } = await mountSeeded({
      props: { biometricService },
      beforeMount: async (_storage, id) => {
        await biometricService.enroll(id, 'old-key');
      },
    });
    await user.type(await screen.findByLabelText('Benutzername'), USERNAME);
    await user.type(screen.getByLabelText('Passwort'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Entsperren' }));
    await user.click(await screen.findByRole('button', { name: 'Einstellungen öffnen' }));
    await user.click(await screen.findByRole('button', { name: 'Passwort ändern' }));
    await submit(user);

    await screen.findByText('Dein Passwort wurde geändert.');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await biometricService.hasEnrollment(profileId)).toBe(false);
  });

  it('keeps it if saving fails', async () => {
    const { user, biometricService, profileId, service, storage } = await mountWithBiometrics();
    storage.failWrites = true;
    await submit(user);
    await screen.findByRole('alert');
    const { secret } = await biometricService.unlock(profileId);
    await expect(service.authenticateWithRawKey(profileId, secret!)).resolves.toBeDefined();
  });
});
