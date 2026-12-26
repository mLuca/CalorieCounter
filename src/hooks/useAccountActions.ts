import { useCallback, type Dispatch, type SetStateAction } from 'react';
import type { LeaveReason } from '../components/UnsavedChangesDialog';
import type {
  AppContextValue,
  OpenedBackup,
  RestoreChoice,
  SessionFlags,
} from '../context/appContextTypes';
import {
  backupFileName,
  createBackup,
  minBackupIterations,
  openBackup,
  readBackupFile,
  type BackupFile,
} from '../services/backup';
import type { BackupSaveResult } from '../services/backupFileService';
import { normalizeUsername } from '../services/crypto';
import type { UnlockedSession } from '../services/profileService';
import type { SaveQueue } from '../services/saveQueue';
import { StaleSessionError } from '../services/storage/StorageAdapter';
import { announced } from '../services/tabSyncService';
import { toDateKey } from '../utils/dates';
import type { AppServices } from './useAppServices';

export interface AccountActionsOptions {
  services: AppServices;
  saveQueue: SaveQueue;
  today: Date;
  pbkdf2Iterations: number | undefined;
  biometricAvailable: boolean;
  /** Resolves to `false` when the user chose to stay because of unsaved changes */
  prepareToLeaveSession: (reason: LeaveReason) => Promise<boolean>;
  openSession: (next: UnlockedSession, flags: SessionFlags) => void;
  closeSession: (options: { autoPromptBiometrics: boolean }) => void;
  refreshProfileCount: () => Promise<void>;
  setProfileCount: Dispatch<SetStateAction<number>>;
  setLastUsername: (username: string | null) => void;
  setSessionStale: (stale: boolean) => void;
  setBiometricEnabledForCurrentUser: (enabled: boolean) => void;
}

/**
 * Changes a whole account: backup, restore, password change and deletion. Signing in and out
 * is not part of this; `AppProvider` owns the session and passes in how to open and close it.
 */
export function useAccountActions({
  services,
  saveQueue,
  today,
  pbkdf2Iterations,
  biometricAvailable,
  prepareToLeaveSession,
  openSession,
  closeSession,
  refreshProfileCount,
  setProfileCount,
  setLastUsername,
  setSessionStale,
  setBiometricEnabledForCurrentUser,
}: AccountActionsOptions): Pick<
  AppContextValue,
  | 'saveBackup'
  | 'readBackup'
  | 'unlockBackup'
  | 'restoreBackup'
  | 'changePassword'
  | 'deleteProfile'
> {
  const {
    profileService,
    biometricService,
    devicePrefs,
    rememberedStorage,
    backupFileService,
    tabSync,
    isAndroidApp,
  } = services;

  const saveBackup = useCallback(async (): Promise<BackupSaveResult> => {
    const active = saveQueue.session;
    if (!active) throw new Error('No active profile');
    const contents = await createBackup(active, __APP_VERSION__);
    return backupFileService.save(backupFileName(toDateKey(today)), contents);
  }, [backupFileService, saveQueue, today]);

  const readBackup = useCallback(
    (file: File) => readBackupFile(file, minBackupIterations(pbkdf2Iterations)),
    [pbkdf2Iterations],
  );

  const unlockBackup = useCallback(
    async (backup: BackupFile, password: string): Promise<OpenedBackup> => {
      const opened = await openBackup(backup, password);
      // The date of the last change is read from storage, so pending changes must be there
      await saveQueue.flush();
      const conflict = await profileService.findRestoreConflict(
        opened,
        password,
        saveQueue.session?.profile.id ?? null,
      );
      return { profile: opened, password, conflict };
    },
    [profileService, saveQueue],
  );

  /**
   * Gives the remembered key of a profile its current value, if it is the remembered one.
   * Keys of other profiles are left alone.
   */
  const updateRememberedKey = useCallback(
    async (current: UnlockedSession): Promise<void> => {
      const remembered = await rememberedStorage.load();
      if (remembered?.profileId !== current.profile.id) return;
      try {
        await rememberedStorage.save({ profileId: current.profile.id, key: current.key });
      } catch {
        // The old key no longer fits, so the user has to enter the password next time
        await rememberedStorage.clearFor(current.profile.id);
      }
    },
    [rememberedStorage],
  );

  const restoreBackup = useCallback(
    async ({ profile, password }: OpenedBackup, choice: RestoreChoice): Promise<boolean> => {
      if (!(await prepareToLeaveSession('switchUser'))) return false;

      // Nothing changes for the current session unless the backup has been stored
      await saveQueue.runExclusive(async () => {
        const restored =
          choice.mode === 'replace'
            ? await profileService.restoreOverExisting(profile, password, choice.version)
            : await profileService.restoreAsNew(
                profile,
                password,
                choice.mode === 'copy' ? choice.username : undefined,
              );
        tabSync.notifyChanged(restored.profile.id);
        openSession(restored, { biometricsEnabled: false });

        if (isAndroidApp) {
          // An enrollment of the replaced version holds a key that no longer fits
          await biometricService.unenroll(restored.profile.id);
        } else {
          // Like signing in without "Remember me", even if this profile was remembered before:
          // a restore must not keep a device signed in with the password of the backup
          await rememberedStorage.clear();
        }
      });
      await refreshProfileCount();
      return true;
    },
    [
      prepareToLeaveSession,
      saveQueue,
      profileService,
      tabSync,
      openSession,
      isAndroidApp,
      biometricService,
      rememberedStorage,
      refreshProfileCount,
    ],
  );

  /**
   * Runs a change of the active account between two saves. Everything belonging to it, like
   * updating remembered keys, must happen inside, because signing out waits for its end.
   */
  const runAccountTask = useCallback(
    <T,>(task: (active: UnlockedSession) => Promise<T>): Promise<T> =>
      saveQueue.runExclusive(async () => {
        const active = saveQueue.session;
        if (!active) throw new Error('No active profile');
        try {
          return await task(active);
        } catch (error) {
          if (error instanceof StaleSessionError) setSessionStale(true);
          throw error;
        }
      }),
    [saveQueue, setSessionStale],
  );

  const changePassword = useCallback(
    (currentPassword: string, newPassword: string) =>
      runAccountTask(async (active) => {
        await profileService.verifyPassword(active, currentPassword);
        const newKey = await profileService.createPasswordKey(newPassword);
        // Stores the newest profile, including edits made here or in another tab meanwhile
        await saveQueue.store(announced(tabSync, (s) => profileService.saveWithKey(s, newKey)));

        const next = saveQueue.session;
        if (!next) throw new Error('No active profile');
        if (!isAndroidApp) {
          await updateRememberedKey(next);
          return { biometricsRemoved: false };
        }
        const enrolled = await biometricService.hasEnrollment(next.profile.id);
        if (enrolled) await biometricService.unenroll(next.profile.id);
        setBiometricEnabledForCurrentUser(false);
        // Setting it up again is only offered if the device still supports it
        return { biometricsRemoved: enrolled && biometricAvailable };
      }),
    [
      runAccountTask,
      profileService,
      saveQueue,
      tabSync,
      isAndroidApp,
      updateRememberedKey,
      biometricService,
      biometricAvailable,
      setBiometricEnabledForCurrentUser,
    ],
  );

  const deleteProfile = useCallback(
    (password: string) =>
      runAccountTask(async (active) => {
        await profileService.verifyPassword(active, password);
        const { id, username } = active.profile;
        await profileService.deleteProfile(id);
        tabSync.notifyChanged(id);

        // From here on the profile is gone, so cleaning up must not report a failure.
        // Everything below belongs to all users of the device and is only cleared for this one.
        if (isAndroidApp) {
          await biometricService.unenroll(id);
        } else {
          await rememberedStorage.clearFor(id);
        }
        const lastUsername = devicePrefs.getLastUsername();
        if (lastUsername && normalizeUsername(lastUsername) === normalizeUsername(username)) {
          devicePrefs.clearLastUsername();
          setLastUsername(null);
        }
        try {
          await refreshProfileCount();
        } catch {
          setProfileCount((count) => Math.max(0, count - 1));
        }

        // Also drops edits made meanwhile, which could not be stored anymore
        closeSession({ autoPromptBiometrics: false });
      }),
    [
      runAccountTask,
      profileService,
      tabSync,
      isAndroidApp,
      biometricService,
      rememberedStorage,
      devicePrefs,
      refreshProfileCount,
      setProfileCount,
      setLastUsername,
      closeSession,
    ],
  );

  return {
    saveBackup,
    readBackup,
    unlockBackup,
    restoreBackup,
    changePassword,
    deleteProfile,
  };
}
