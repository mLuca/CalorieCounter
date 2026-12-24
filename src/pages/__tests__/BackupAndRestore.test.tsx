import { screen, waitFor, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { MockBiometricService } from '../../services/biometricService';
import type { BackupFileService } from '../../services/backupFileService';
import { createBackup, openBackup, readBackupFile } from '../../services/backup';
import { ProfileService } from '../../services/profileService';
import { MemoryStorageAdapter } from '../../services/storage/StorageAdapter';
import {
  PASSWORD,
  TODAY_KEY,
  USERNAME,
  changePasswordElsewhere,
  makeMeal,
  makePortion,
  mountSeeded,
  setEarlierPassword,
  type MountSeededOptions,
} from '../../test/mountSeeded';

const dayWith = (name: string) => ({
  logs: {
    [TODAY_KEY]: {
      date: TODAY_KEY,
      meals: [makeMeal(name, name, [makePortion('p', 'Bread', 250)])],
    },
  },
});

class RecordingBackupFiles implements BackupFileService {
  files: { name: string; contents: string }[] = [];
  result: 'saved' | 'started' | 'cancelled' | Error = 'saved';

  async save(name: string, contents: string) {
    if (this.result instanceof Error) throw this.result;
    if (this.result !== 'cancelled') this.files.push({ name, contents });
    return this.result;
  }
}

async function mountSettings(options: MountSeededOptions = {}) {
  const backupFileService = new RecordingBackupFiles();
  const view = await mountSeeded({
    path: '/settings',
    ...options,
    props: { backupFileService, ...options.props },
  });
  await screen.findByLabelText(/Kalorienlimit/);
  return { ...view, backupFileService };
}

async function save(user: UserEvent) {
  await user.click(screen.getByRole('button', { name: 'Sicherung speichern' }));
}

/** jsdom files cannot be read as text, unlike those of every supported browser */
function backupFile(contents: string): File {
  const file = new File([contents], 'backup.json', { type: 'application/json' });
  return Object.assign(file, { text: async () => contents });
}

async function openRestore(user: UserEvent, contents: string, password = PASSWORD) {
  await user.click(screen.getByRole('button', { name: 'Sicherung wiederherstellen' }));
  await user.upload(await screen.findByLabelText(/Datei auswählen/), backupFile(contents));
  await user.type(await screen.findByLabelText('Passwort der Sicherung'), password);
  await user.click(screen.getByRole('button', { name: 'Wiederherstellen' }));
}

/** A backup of a profile that was never on this device */
async function foreignBackup(username: string, password = PASSWORD, meal = 'Foreign') {
  const service = new ProfileService(new MemoryStorageAdapter(), 1_000);
  const created = await service.createProfile(username, password);
  return createBackup({ ...created, profile: { ...created.profile, ...dayWith(meal) } }, '1.1.0');
}

describe('a backup with a password that is too short today', () => {
  it('can still be restored and used to sign in', async () => {
    const user = userEvent.setup();
    const service = new ProfileService(new MemoryStorageAdapter(), 1_000);
    const created = await service.createProfile('Erika', PASSWORD);
    const old = await setEarlierPassword(service, created, '1234');
    const contents = await createBackup({ ...old, profile: { ...old.profile, ...dayWith('Old') } }, '1.0.0');

    const view = await mountSettings();
    await user.click(screen.getByRole('button', { name: 'Abmelden / Sperren' }));
    await screen.findByLabelText('Benutzername');
    await openRestore(user, contents, '1234');
    expect(await screen.findByText('Old')).toBeInTheDocument();
    await expect(view.service.authenticate('Erika', '1234')).resolves.toBeDefined();
  });
});

describe('saving a backup', () => {
  it('includes the latest edits under a file name with the local date', async () => {
    const user = userEvent.setup();
    const { backupFileService } = await mountSettings();
    const input = screen.getByLabelText(/Kalorienlimit/);
    await user.clear(input);
    await user.type(input, '1750');
    await save(user);

    expect(await screen.findByRole('status')).toHaveTextContent('Sicherung gespeichert');
    const [{ name, contents }] = backupFileService.files;
    expect(name).toBe(`calorie-counter-backup-${TODAY_KEY}.json`);
    const saved = await openBackup(await readBackupFile(backupFile(contents), 1_000), PASSWORD);
    expect(saved.preferences.dailyCalorieLimit).toBe(1750);
  });

  it('works while the profile itself cannot be stored', async () => {
    const user = userEvent.setup();
    const { storage, backupFileService } = await mountSettings({ profile: dayWith('Lunch') });
    storage.failWrites = true;
    await user.click(screen.getByRole('radio', { name: 'Dunkel' }));
    await screen.findByTestId('save-error-banner');
    await save(user);
    await screen.findByRole('status');

    // The unsaved change must be inside the backup
    storage.failWrites = false;
    await user.click(screen.getByRole('radio', { name: 'Hell' }));
    await openRestore(user, backupFileService.files[0].contents);
    await user.click(await screen.findByRole('button', { name: 'Profil ersetzen' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Profil ersetzen' }),
    );
    await screen.findByText('Lunch');
    expect(document.documentElement).toHaveClass('dark');
  });

  it('shows a failure, and nothing after cancelling', async () => {
    const user = userEvent.setup();
    const { backupFileService } = await mountSettings();
    backupFileService.result = 'cancelled';
    await save(user);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Sicherung speichern' })).toBeEnabled(),
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    backupFileService.result = new Error('disk full');
    await save(user);
    expect(await screen.findByRole('alert')).toHaveTextContent(/konnte nicht gespeichert werden/);
  });
});

describe('restoring a backup', () => {
  it('adds a missing profile and signs in to it, also without any profile on the device', async () => {
    const user = userEvent.setup();
    const { storage, service, profileId, rememberedSession, devicePrefs } = await mountSeeded({
      beforeMount: (seeded, id) => seeded.deleteProfile(id),
    });
    await screen.findByRole('button', { name: 'Profil erstellen' });
    await openRestore(user, await foreignBackup('Anna'));

    expect(await screen.findByText('Foreign')).toBeInTheDocument();
    expect(await storage.getProfile(profileId)).toBeNull();
    expect((await service.authenticate('Anna', PASSWORD)).profile.username).toBe('Anna');
    expect(devicePrefs.getLastUsername()).toBe('Anna');
    expect(await rememberedSession.load()).toBeNull();
  });

  it('replaces the active profile only after confirmation, and later edits are saved', async () => {
    const user = userEvent.setup();
    const { readStored, backupFileService, rememberedSession } = await mountSettings({
      profile: dayWith('Lunch'),
    });
    await save(user);
    await screen.findByRole('status');
    await user.click(screen.getByRole('radio', { name: 'Dunkel' }));
    const { contents } = backupFileService.files[0];

    await openRestore(user, contents);
    await user.click(await screen.findByRole('button', { name: 'Profil ersetzen' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Abbrechen' }));
    expect((await readStored()).preferences.theme).toBe('dark');

    await user.click(screen.getByRole('button', { name: 'Profil ersetzen' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Profil ersetzen' }),
    );
    await screen.findByText('Lunch');
    expect((await readStored()).preferences.theme).toBe('system');

    // The open session uses the new key, but the device is no longer remembered
    await user.click(screen.getByRole('button', { name: 'Einstellungen öffnen' }));
    await user.click(screen.getByRole('switch', { name: 'Soundeffekte' }));
    await waitFor(async () =>
      expect((await readStored()).preferences.soundEnabled).toBe(false),
    );
    expect(await rememberedSession.load()).toBeNull();
  });

  it('does not remember a profile that was restored while signed out', async () => {
    const user = userEvent.setup();
    // The profile is remembered, but could not be read when the app started
    const { storage, service, readStored, rememberedSession, profileId } = await mountSeeded({
      beforeMount: (seeded) => {
        seeded.failReads = true;
      },
    });
    await screen.findByLabelText('Passwort');
    storage.failReads = false;
    expect((await rememberedSession.load())?.profileId).toBe(profileId);
    const contents = await createBackup(await service.authenticate(USERNAME, PASSWORD), '1.1.0');

    await openRestore(user, contents);
    await user.click(await screen.findByRole('button', { name: 'Profil ersetzen' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Profil ersetzen' }),
    );
    await screen.findByTestId('daily-calories-consumed');
    expect((await readStored()).id).toBe(profileId);
    expect(await rememberedSession.load()).toBeNull();
  });

  it('refuses a name that is too short before asking about unsaved changes', async () => {
    const user = userEvent.setup();
    const { storage } = await mountSettings();
    storage.failWrites = true;
    await user.click(screen.getByRole('radio', { name: 'Dunkel' }));
    await screen.findByTestId('save-error-banner');
    await openRestore(user, await foreignBackup(USERNAME));

    await user.type(await screen.findByLabelText('Anderer Benutzername'), 'M');
    await user.click(screen.getByRole('button', { name: 'Unter diesem Namen wiederherstellen' }));
    expect(await screen.findByText(/mindestens 2 Zeichen/)).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Benutzer wechseln und Änderungen verwerfen' }),
    ).not.toBeInTheDocument();
  });

  it('never replaces a profile it has no access to, but can be added under another name', async () => {
    const user = userEvent.setup();
    const { storage, service, backupFileService, profileId } = await mountSettings({
      profile: dayWith('Lunch'),
    });
    await save(user);
    await screen.findByRole('status');
    await changePasswordElsewhere(service, 'new-pass');
    await user.click(screen.getByRole('button', { name: 'Abmelden / Sperren' }));
    await screen.findByLabelText('Passwort');

    await openRestore(user, backupFileService.files[0].contents);
    expect(await screen.findByText(/mit einem anderen Passwort/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Profil ersetzen' })).not.toBeInTheDocument();

    const copyButton = screen.getByRole('button', { name: 'Unter diesem Namen wiederherstellen' });
    await user.type(screen.getByLabelText('Anderer Benutzername'), USERNAME);
    await user.click(copyButton);
    expect(await screen.findByRole('alert')).toHaveTextContent('existiert bereits');

    await user.type(screen.getByLabelText('Anderer Benutzername'), '2');
    await user.click(copyButton);
    expect(await screen.findByText('Lunch')).toBeInTheDocument();
    const copy = await service.authenticate(`${USERNAME}2`, PASSWORD);
    expect(copy.profile.id).not.toBe(profileId);
    expect(copy.envelopeMeta.id).toBe(copy.profile.id);
    expect(await storage.countProfiles()).toBe(2);
    await expect(service.authenticate(USERNAME, 'new-pass')).resolves.toBeDefined();
  });

  it('does not offer to replace a different profile with the same name', async () => {
    const user = userEvent.setup();
    const { storage } = await mountSettings();
    await openRestore(user, await foreignBackup(USERNAME));

    expect(await screen.findByText(/schon zu einem anderen Profil/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Profil ersetzen' })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Anderer Benutzername'), 'Maxi');
    await user.click(screen.getByRole('button', { name: 'Unter diesem Namen wiederherstellen' }));
    expect(await screen.findByText('Foreign')).toBeInTheDocument();
    expect(await storage.countProfiles()).toBe(2);
  });

  it('keeps the current profile and its unsaved changes when storing fails', async () => {
    const user = userEvent.setup();
    const { storage, readStored } = await mountSettings();
    storage.failWrites = true;
    await user.click(screen.getByRole('radio', { name: 'Dunkel' }));
    await screen.findByTestId('save-error-banner');
    await openRestore(user, await foreignBackup('Anna'));
    await user.click(
      await screen.findByRole('button', { name: 'Benutzer wechseln und Änderungen verwerfen' }),
    );
    expect(await screen.findByText(/konnte nicht wiederhergestellt werden/)).toBeInTheDocument();

    storage.failWrites = false;
    await user.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await waitFor(async () => expect((await readStored()).preferences.theme).toBe('dark'));
    expect(await storage.countProfiles()).toBe(1);
  });

  it('explains a wrong password and an unusable file', async () => {
    const user = userEvent.setup();
    await mountSettings();
    await openRestore(user, await foreignBackup('Anna'), 'wrong');
    expect(await screen.findByRole('alert')).toHaveTextContent('Das Passwort ist falsch');

    await user.upload(screen.getByLabelText(/Datei auswählen/), backupFile('{}'));
    expect(await screen.findByRole('alert')).toHaveTextContent('keine gültige Sicherung');
    expect(screen.queryByLabelText('Passwort der Sicherung')).not.toBeInTheDocument();
  });

  it('removes the biometric enrollment of the replaced version on Android', async () => {
    const user = userEvent.setup();
    const biometricService = new MockBiometricService();
    const unenroll = vi.spyOn(biometricService, 'unenroll');
    const backupFileService = new RecordingBackupFiles();
    const { profileId } = await mountSeeded({ props: { biometricService, backupFileService } });
    await user.type(await screen.findByLabelText('Benutzername'), USERNAME);
    await user.type(screen.getByLabelText('Passwort'), PASSWORD);
    await user.click(screen.getByRole('button', { name: 'Entsperren' }));
    await user.click(await screen.findByRole('button', { name: 'Einstellungen öffnen' }));
    await user.click(await screen.findByRole('switch', { name: /biometr/i }));
    await waitFor(async () =>
      expect(await biometricService.hasEnrollment(profileId)).toBe(true),
    );

    await save(user);
    await screen.findByRole('status');
    await openRestore(user, backupFileService.files[0].contents);
    await user.click(await screen.findByRole('button', { name: 'Profil ersetzen' }));
    expect(unenroll).not.toHaveBeenCalled();
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Profil ersetzen' }),
    );
    // Skipping the offer to set it up again leaves it switched off
    await user.click(await screen.findByRole('button', { name: 'Überspringen' }));
    await screen.findByTestId('daily-calories-consumed');
    expect(unenroll).toHaveBeenCalledWith(profileId);
    expect(await biometricService.hasEnrollment(profileId)).toBe(false);
  });

  describe('while signed out on Android', () => {
    async function restoreSignedOut(biometricService: MockBiometricService) {
      const user = userEvent.setup();
      const view = await mountSeeded({
        beforeMount: (seeded, id) => seeded.deleteProfile(id),
        props: { biometricService },
      });
      await screen.findByRole('button', { name: 'Profil erstellen' });
      await openRestore(user, await foreignBackup('Anna'));
      return { ...view, user };
    }

    it('offers biometric login, which then opens the restored profile', async () => {
      const biometricService = new MockBiometricService();
      const { user, service } = await restoreSignedOut(biometricService);
      const dialog = await screen.findByRole('dialog');
      expect(dialog).toHaveTextContent('Biometrische Anmeldung aktivieren?');
      await user.click(within(dialog).getByRole('button', { name: 'Aktivieren' }));

      expect(await screen.findByText('Foreign')).toBeInTheDocument();
      const id = (await service.findProfileIdByUsername('Anna'))!;
      const { secret } = await biometricService.unlock(id);
      await expect(service.authenticateWithRawKey(id, secret!)).resolves.toBeDefined();
    });

    it('opens the profile even if setting up biometric login is cancelled', async () => {
      const biometricService = new MockBiometricService();
      const { user, service } = await restoreSignedOut(biometricService);
      biometricService.setNextOutcome('cancel');
      await user.click(await screen.findByRole('button', { name: 'Aktivieren' }));

      expect(await screen.findByText('Foreign')).toBeInTheDocument();
      const id = (await service.findProfileIdByUsername('Anna'))!;
      expect(await biometricService.hasEnrollment(id)).toBe(false);
    });

    it('does not offer it on a device without biometrics', async () => {
      await restoreSignedOut(new MockBiometricService({ available: false }));
      expect(await screen.findByText('Foreign')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });
});
