import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MockAppNavigationService } from '../../services/appNavigationService';
import { MockBiometricService } from '../../services/biometricService';
import * as sound from '../../services/sound';
import {
  PASSWORD,
  TODAY_KEY,
  USERNAME,
  makeMeal,
  makePortion,
  mountSeeded,
} from '../../test/mountSeeded';

const lunchToday = {
  logs: {
    [TODAY_KEY]: {
      date: TODAY_KEY,
      meals: [makeMeal('m', 'Lunch', [makePortion('p', 'Bread', 250)])],
    },
  },
};

const signOutButton = () => screen.getByRole('button', { name: /Abmelden \/ Sperren|^Abmelden/ });

async function signInFromSwitchUser(user: UserEvent, password = PASSWORD) {
  await user.type(screen.getByLabelText('Benutzername'), USERNAME);
  await user.type(screen.getByLabelText('Passwort'), password);
  await user.click(screen.getByRole('button', { name: 'Entsperren' }));
}

async function deleteLunch(user: UserEvent) {
  await user.click(await screen.findByRole('button', { name: 'Mahlzeit Lunch löschen' }));
  await user.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: 'Löschen' }),
  );
}

describe('saving, signing out and switching users', () => {
  it('stores all queued edits before signing out', async () => {
    const user = userEvent.setup();
    const { storage, readStored } = await mountSeeded({ path: '/settings' });
    await screen.findByLabelText(/Kalorienlimit/);
    storage.writeDelayMs = 100;

    await user.click(screen.getByRole('radio', { name: 'Dunkel' }));
    await user.click(screen.getByRole('switch', { name: 'Soundeffekte' }));
    await user.click(signOutButton());

    await screen.findByLabelText('Passwort');
    expect((await readStored()).preferences).toMatchObject({
      theme: 'dark',
      soundEnabled: false,
    });
  });

  it('stores a calorie limit that is still being edited when Sign Out is clicked', async () => {
    const user = userEvent.setup();
    const { storage, readStored } = await mountSeeded({ path: '/settings' });
    const input = await screen.findByLabelText(/Kalorienlimit/);
    storage.writeDelayMs = 100;

    await user.clear(input);
    await user.type(input, '1750');
    expect(storage.writeCount).toBe(0);
    await user.click(signOutButton());

    await screen.findByLabelText('Passwort');
    expect((await readStored()).preferences.dailyCalorieLimit).toBe(1750);
  });

  it('keeps pending edits when the same user signs in again through Switch User', async () => {
    const user = userEvent.setup();
    const { storage, readStored } = await mountSeeded({ path: '/settings' });
    await screen.findByLabelText(/Kalorienlimit/);
    storage.writeDelayMs = 400;

    await user.click(screen.getByRole('radio', { name: 'Dunkel' }));
    await user.click(screen.getByRole('switch', { name: 'Soundeffekte' }));
    await user.click(screen.getByRole('button', { name: 'Benutzer wechseln' }));
    await signInFromSwitchUser(user);

    // A further edit would write back outdated data if the old profile had been loaded
    await user.click(
      await screen.findByRole('button', { name: 'Einstellungen öffnen' }, { timeout: 4000 }),
    );
    await user.click(screen.getByRole('radio', { name: 'English' }));
    await waitFor(
      async () =>
        expect((await readStored()).preferences).toMatchObject({
          theme: 'dark',
          soundEnabled: false,
          language: 'en',
        }),
      { timeout: 4000 },
    );
  });

  it('shows a failed save, plays no success sound, and saves on retry', async () => {
    const user = userEvent.setup();
    const playSoundEffect = vi.spyOn(sound, 'playSoundEffect');
    const { storage, readStored } = await mountSeeded({ profile: lunchToday });
    await screen.findByText('Lunch');
    storage.failWrites = true;

    await deleteLunch(user);
    const banner = await screen.findByTestId('save-error-banner');
    expect(screen.queryByText('Lunch')).not.toBeInTheDocument();
    await waitFor(() => expect(playSoundEffect).toHaveBeenCalledWith('error', true));
    expect(playSoundEffect).not.toHaveBeenCalledWith('delete', expect.anything());

    storage.failWrites = false;
    await user.click(within(banner).getByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(() =>
      expect(screen.queryByTestId('save-error-banner')).not.toBeInTheDocument(),
    );
    expect((await readStored()).logs[TODAY_KEY]?.meals ?? []).toHaveLength(0);
    playSoundEffect.mockRestore();
  });

  it('removes the banner when a later edit is saved', async () => {
    const user = userEvent.setup();
    const { storage, readStored } = await mountSeeded({ path: '/settings' });
    await screen.findByLabelText(/Kalorienlimit/);

    storage.failWrites = true;
    await user.click(screen.getByRole('radio', { name: 'Dunkel' }));
    await screen.findByTestId('save-error-banner');

    storage.failWrites = false;
    await user.click(screen.getByRole('switch', { name: 'Soundeffekte' }));
    await waitFor(() =>
      expect(screen.queryByTestId('save-error-banner')).not.toBeInTheDocument(),
    );
    expect((await readStored()).preferences).toMatchObject({
      theme: 'dark',
      soundEnabled: false,
    });
  });

  it('asks before signing out with unsaved changes: cancel stays, retry saves and continues', async () => {
    const user = userEvent.setup();
    const { storage, readStored } = await mountSeeded({ path: '/settings' });
    await screen.findByLabelText(/Kalorienlimit/);
    storage.failWrites = true;
    await user.click(screen.getByRole('radio', { name: 'Dunkel' }));

    await user.click(signOutButton());
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Erneut versuchen' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Kalorienlimit/)).toBeInTheDocument();

    await waitFor(() => expect(signOutButton()).toBeEnabled());
    await user.click(signOutButton());
    const secondDialog = await screen.findByRole('dialog');
    storage.failWrites = false;
    await user.click(within(secondDialog).getByRole('button', { name: 'Erneut versuchen' }));
    await screen.findByLabelText('Passwort');
    expect((await readStored()).preferences.theme).toBe('dark');
  });

  it('can sign out and discard when saving is permanently impossible', async () => {
    const user = userEvent.setup();
    const { storage, readStored } = await mountSeeded({ path: '/settings' });
    await screen.findByLabelText(/Kalorienlimit/);
    storage.failWrites = true;
    await user.click(screen.getByRole('radio', { name: 'Dunkel' }));

    await user.click(signOutButton());
    await user.click(
      await screen.findByRole('button', { name: 'Abmelden und Änderungen verwerfen' }),
    );
    await screen.findByLabelText('Passwort');
    expect(screen.queryByTestId('save-error-banner')).not.toBeInTheDocument();
    expect((await readStored()).preferences.theme).toBe('system');
  });

  it('asks before switching users with unsaved changes and keeps them after a wrong password', async () => {
    const user = userEvent.setup();
    const { storage, readStored } = await mountSeeded({ path: '/settings' });
    await screen.findByLabelText(/Kalorienlimit/);
    storage.failWrites = true;
    await user.click(screen.getByRole('radio', { name: 'Dunkel' }));
    await user.click(screen.getByRole('button', { name: 'Benutzer wechseln' }));
    await signInFromSwitchUser(user, 'wrong-password');

    await user.click(
      await screen.findByRole('button', { name: 'Benutzer wechseln und Änderungen verwerfen' }),
    );
    expect(await screen.findByText('Benutzername oder Passwort ist falsch.')).toBeInTheDocument();

    // Nobody else was signed in, so the current user's changes must still be recoverable
    storage.failWrites = false;
    await user.click(
      within(screen.getByTestId('save-error-banner')).getByRole('button', {
        name: 'Erneut versuchen',
      }),
    );
    await waitFor(async () => expect((await readStored()).preferences.theme).toBe('dark'));
  });

  it('lets the user cancel while a retry is running and sign out once it has succeeded', async () => {
    const user = userEvent.setup();
    const { storage, readStored } = await mountSeeded({ path: '/settings' });
    await screen.findByLabelText(/Kalorienlimit/);
    storage.failWrites = true;
    await user.click(screen.getByRole('radio', { name: 'Dunkel' }));
    await user.click(signOutButton());
    const dialog = await screen.findByRole('dialog');

    storage.failWrites = false;
    storage.writeDelayMs = 200;
    await user.click(within(dialog).getByRole('button', { name: 'Erneut versuchen' }));
    await user.click(within(dialog).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await waitFor(() => expect(signOutButton()).toBeEnabled());
    await user.click(signOutButton());
    expect(await screen.findByLabelText('Passwort')).toBeInTheDocument();
    expect((await readStored()).preferences.theme).toBe('dark');
  });

  it('cancels the dialog with the Android Back button and stays on the settings page', async () => {
    const user = userEvent.setup();
    const appNavigationService = new MockAppNavigationService();
    const { storage } = await mountSeeded({ props: { appNavigationService } });
    await user.click(await screen.findByRole('button', { name: 'Einstellungen öffnen' }));

    storage.failWrites = true;
    await user.click(screen.getByRole('radio', { name: 'Dunkel' }));
    await user.click(signOutButton());
    await screen.findByRole('dialog');

    act(() => appNavigationService.triggerBack());
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Kalorienlimit/)).toBeInTheDocument();

    act(() => appNavigationService.triggerBack());
    expect(await screen.findByTestId('daily-calories-consumed')).toBeInTheDocument();
  });

  it('plays the normal sound for actions unrelated to an earlier failed save', async () => {
    const user = userEvent.setup();
    const { storage } = await mountSeeded({
      props: {
        appNavigationService: new MockAppNavigationService(),
        biometricService: new MockBiometricService({ available: true }),
      },
    });
    await screen.findByLabelText('Passwort');
    await signInFromSwitchUser(user);
    await user.click(await screen.findByRole('button', { name: 'Einstellungen öffnen' }));
    const biometricSwitch = await screen.findByRole('switch', { name: /biometr/i });
    storage.failWrites = true;
    await user.click(screen.getByRole('radio', { name: 'Dunkel' }));
    await screen.findByTestId('save-error-banner');

    const playSoundEffect = vi.spyOn(sound, 'playSoundEffect');
    await user.click(biometricSwitch);
    await waitFor(() => expect(playSoundEffect).toHaveBeenCalledWith('save', true));
    expect(playSoundEffect).not.toHaveBeenCalledWith('error', expect.anything());
    playSoundEffect.mockRestore();
  });
});
