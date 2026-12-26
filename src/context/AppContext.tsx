import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import i18n from '../i18n';
import {
  DEFAULT_PREFERENCES,
  type CachedFoodItem,
  type FavoriteMeal,
  type FoodPortion,
  type Language,
  type Meal,
  type ThemeMode,
  type UserPreferences,
  type UserProfileData,
} from '../types/models';
import { InvalidCredentialsError, normalizeUsername } from '../services/crypto';
import type { BiometricEnrollResult } from '../services/biometricService';
import {
  backupFileName,
  createBackup,
  minBackupIterations,
  openBackup,
  readBackupFile,
  type BackupFile,
} from '../services/backup';
import type { BackupSaveResult } from '../services/backupFileService';
import { ExitBackToast } from '../components/ExitBackToast';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import { StaleSessionDialog } from '../components/StaleSessionDialog';
import { UnsavedChangesDialog, type LeaveReason } from '../components/UnsavedChangesDialog';
import { useAppServices, type AppServiceOverrides } from '../hooks/useAppServices';
import { useAutoLock } from '../hooks/useAutoLock';
import { useLatestRef } from '../hooks/useLatestRef';
import { useProfileEdits } from '../hooks/useProfileEdits';
import { useToday } from '../hooks/useToday';
import {
  lookupFoodByBarcode,
  searchFoodsByQuery,
  type FoodLookupResult,
} from '../services/foodFinder';
import type { RestoreConflict, UnlockedSession } from '../services/profileService';
import { SaveQueue } from '../services/saveQueue';
import { playSoundEffect, type SoundEffectType } from '../services/sound';
import { StaleSessionError, type ProfileVersion } from '../services/storage/StorageAdapter';
import { announced } from '../services/tabSyncService';
import { isIdleTooLong } from '../utils/autoLock';
import { toDateKey } from '../utils/dates';

export interface AuthOptions {
  rememberMe?: boolean;
}

/** A decrypted backup, waiting for the user to decide how to restore it */
export interface OpenedBackup {
  profile: UserProfileData;
  password: string;
  conflict: RestoreConflict;
}

/** Why biometric login is offered right after signing in */
export type BiometricSetupReason = 'newProfile' | 'strongerKey';

/** Sign-in flags that belong to a session and change together with it */
interface SessionFlags {
  /** The profile can be unlocked with biometrics */
  biometricsEnabled: boolean;
  /** Offers to set up biometrics right after signing in */
  biometricSetup?: BiometricSetupReason | null;
}

export type RestoreChoice =
  | { mode: 'add' }
  | { mode: 'replace'; version: ProfileVersion }
  | { mode: 'copy'; username: string };

export interface AppContextValue {
  session: UnlockedSession | null;
  profile: UserProfileData | null;
  profileCount: number;
  isInitializing: boolean;
  today: Date;
  preAuthLanguage: Language;
  setPreAuthLanguage: (lang: Language) => void;
  lastUsername: string | null;
  isAndroidApp: boolean;
  biometricAvailable: boolean;
  biometricEnabledForCurrentUser: boolean;
  pendingBiometricSetup: BiometricSetupReason | null;
  shouldAutoPromptBiometric: boolean;
  /** Resolves to `false` when the user chose to stay because of unsaved changes */
  createProfile: (username: string, password: string, options?: AuthOptions) => Promise<boolean>;
  /**
   * `signedIn` is `false` when the user chose to stay because of unsaved changes. With
   * `offersBiometrics`, `pendingBiometricSetup` has to be answered before going on.
   */
  login: (
    username: string,
    password: string,
    options?: AuthOptions,
  ) => Promise<{ signedIn: boolean; offersBiometrics: boolean }>;
  /** Resolves to `false` when the user chose to stay because of unsaved changes */
  logout: () => Promise<boolean>;
  completeBiometricSetup: (enable: boolean) => Promise<void>;
  hasBiometricEnrollmentForUsername: (username: string) => Promise<string | null>;
  loginWithBiometrics: (
    profileId: string,
    usernameHint?: string,
  ) => Promise<{ success: boolean; cancelled: boolean }>;
  enableBiometricsForCurrentUser: () => Promise<BiometricEnrollResult>;
  disableBiometricsForCurrentUser: () => Promise<void>;
  showSoftKeyboard: () => Promise<void>;
  /** Saves the active profile, including changes that are not stored yet, to a file */
  saveBackup: () => Promise<BackupSaveResult>;
  readBackup: (file: File) => Promise<BackupFile>;
  unlockBackup: (backup: BackupFile, password: string) => Promise<OpenedBackup>;
  /**
   * Stores a backup and signs in to it. Resolves to `false` when the user chose to stay
   * because of unsaved changes.
   */
  restoreBackup: (backup: OpenedBackup, choice: RestoreChoice) => Promise<boolean>;
  /**
   * Resolves to whether biometric login was switched off, because it held the old key.
   * If this fails, the old password and all sign-in methods keep working.
   */
  changePassword: (
    currentPassword: string,
    newPassword: string,
  ) => Promise<{ biometricsRemoved: boolean }>;
  /** Deletes the active profile for good and signs out. If this fails, nothing changes. */
  deleteProfile: (password: string) => Promise<void>;
  // The edit functions below apply the change at once. Their promise resolves to whether it
  // was also stored; a failed save is kept and retried through `SaveErrorBanner`.
  updatePreferences: (partial: Partial<UserPreferences>) => Promise<boolean>;
  upsertMeal: (dateKey: string, meal: Meal) => Promise<boolean>;
  deleteMeal: (dateKey: string, mealId: string) => Promise<boolean>;
  upsertPortion: (
    dateKey: string,
    mealId: string,
    portion: FoodPortion,
    fallbackMealName?: string,
  ) => Promise<boolean>;
  deletePortion: (dateKey: string, mealId: string, portionId: string) => Promise<boolean>;
  favoriteMeals: FavoriteMeal[];
  saveFavoriteMeal: (
    name: string,
    portions: FoodPortion[],
    overwriteId?: string,
  ) => Promise<FavoriteMeal | null>;
  upsertFavoriteMeal: (
    favorite: FavoriteMeal,
    overwriteExistingId?: string,
  ) => Promise<boolean>;
  deleteFavoriteMeal: (favoriteId: string) => Promise<boolean>;
  upsertFavoritePortion: (favoriteId: string, portion: FoodPortion) => Promise<boolean>;
  deleteFavoritePortion: (favoriteId: string, portionId: string) => Promise<boolean>;
  /** Foods of new favourites, kept in memory until the editor stores the favourite */
  favoriteDrafts: Readonly<Record<string, FoodPortion[]>>;
  discardFavoriteDraft: (favoriteId: string) => void;
  addFavoriteMealToDay: (dateKey: string, favoriteId: string) => Promise<Meal | null>;
  getDraftMealName: (mealId: string) => string | undefined;
  setDraftMealName: (mealId: string, name: string) => void;
  clearDraftMealName: (mealId: string) => void;
  lookupBarcode: (barcode: string) => Promise<FoodLookupResult>;
  searchFoods: (query: string) => Promise<FoodLookupResult[]>;
  cachedFoods: CachedFoodItem[];
  playSound: (effect: SoundEffectType) => void;
  registerBackHandler: (handlerRef: React.MutableRefObject<() => void>) => () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export interface AppProviderProps extends AppServiceOverrides {
  children: React.ReactNode;
  exitConfirmWindowMs?: number;
  todayOverride?: Date;
  lookupBarcodeOverride?: (barcode: string) => Promise<FoodLookupResult>;
  searchFoodsOverride?: (query: string) => Promise<FoodLookupResult[]>;
}

/**
 * Applies the selected theme (`light`, `dark`, or `system`) to `document.documentElement`.
 */
function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const prefersDark =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;

  const isDark = theme === 'dark' || (theme === 'system' && prefersDark);
  root.classList.toggle('dark', isDark);
}

export function AppProvider({
  children,
  exitConfirmWindowMs = 2000,
  todayOverride,
  lookupBarcodeOverride,
  searchFoodsOverride,
  ...serviceOverrides
}: AppProviderProps) {
  const services = useAppServices(serviceOverrides);
  const {
    profileService,
    biometricService,
    devicePrefs,
    rememberedStorage,
    backupFileService,
    tabSync,
    appNavigationService,
    systemBarsService,
    isAndroidApp,
  } = services;

  const [session, setSession] = useState<UnlockedSession | null>(null);
  const [profileCount, setProfileCount] = useState(0);
  const [isInitializing, setIsInitializing] = useState(true);
  const [preAuthLanguage, setPreAuthLanguageState] = useState<Language>(
    () => devicePrefs.getLastLanguage() ?? DEFAULT_PREFERENCES.language,
  );
  const [lastUsername, setLastUsername] = useState<string | null>(() =>
    devicePrefs.getLastUsername(),
  );
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricEnabledForCurrentUser, setBiometricEnabledForCurrentUser] = useState(false);
  const [pendingBiometricSetup, setPendingBiometricSetup] =
    useState<BiometricSetupReason | null>(null);
  const [shouldAutoPromptBiometric, setShouldAutoPromptBiometric] = useState(true);
  const [exitToastVisible, setExitToastVisible] = useState(false);
  const [exitToastFading, setExitToastFading] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [sessionStale, setSessionStale] = useState(false);
  const [leavePrompt, setLeavePrompt] = useState<{
    reason: LeaveReason;
    resolve: (canLeave: boolean) => void;
  } | null>(null);

  const backHandlersRef = useRef<Array<React.MutableRefObject<() => void>>>([]);
  const lastRootBackAtRef = useRef<number>(0);
  const exitToastFadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitToastHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const today = useToday(appNavigationService, todayOverride);

  // `saveQueue.session` always is the newest session; `session` follows it for rendering
  const saveQueue = useMemo(
    () =>
      new SaveQueue({
        save: announced(tabSync, (s) => profileService.saveSession(s, s.profile)),
        load: (s) => profileService.loadNewest(s),
        onChange: setSession,
        onFailedChange: setSaveFailed,
        onStale: () => setSessionStale(true),
      }),
    // Only the services it uses: a new queue would start without the open session
    [profileService, tabSync],
  );

  const refreshProfileCount = useCallback(async () => {
    const count = await profileService.getProfileCount();
    setProfileCount(count);
  }, [profileService]);

  const {
    upsertMeal,
    deleteMeal,
    upsertPortion,
    deletePortion,
    saveFavoriteMeal,
    upsertFavoriteMeal,
    deleteFavoriteMeal,
    upsertFavoritePortion,
    deleteFavoritePortion,
    addFavoriteMealToDay,
    favoriteDrafts,
    discardFavoriteDraft,
    getDraftMealName,
    setDraftMealName,
    clearDraftMealName,
    clearDrafts,
  } = useProfileEdits(saveQueue);

  /** Switches to another session, or to none, and drops the state of the previous one. */
  const replaceSession = useCallback(
    (next: UnlockedSession | null, flags: SessionFlags) => {
      // Anything still unsaved here was explicitly discarded in `UnsavedChangesDialog`
      saveQueue.open(next);
      setSession(next);
      setSessionStale(false);
      clearDrafts();
      setBiometricEnabledForCurrentUser(flags.biometricsEnabled);
      setPendingBiometricSetup(flags.biometricSetup ?? null);
    },
    [saveQueue, clearDrafts],
  );

  /**
   * The only way to open a session. Everything changes in one step, so pages never see the new
   * profile with flags of the previous one, and the sign-in page stays open for an offer.
   */
  const openSession = useCallback(
    (next: UnlockedSession, flags: SessionFlags) => {
      replaceSession(next, flags);
      devicePrefs.setLastUsername(next.profile.username);
      setLastUsername(next.profile.username);
    },
    [replaceSession, devicePrefs],
  );

  /**
   * The only way to close a session. `autoPromptBiometrics` decides whether the sign-in page
   * asks for biometrics by itself, or only when the user wants to.
   */
  const closeSession = useCallback(
    ({ autoPromptBiometrics }: { autoPromptBiometrics: boolean }) => {
      replaceSession(null, { biometricsEnabled: false });
      setShouldAutoPromptBiometric(autoPromptBiometrics);
    },
    [replaceSession],
  );

  /**
   * Startup sequence:
   * 1. Check profile count, last signed-in username, and Android biometric availability.
   * 2. In Web mode, restore a "Remember me" session from IndexedDB if present, unless its
   *    automatic lock would have locked it in the meantime.
   */
  useEffect(() => {
    let active = true;
    // Read before anything can count as new activity
    const lastActivity = devicePrefs.getLastActivity();
    void (async () => {
      try {
        const [count, bioAvail] = await Promise.all([
          profileService.getProfileCount(),
          biometricService.isAvailable(),
        ]);

        if (!active) return;
        setProfileCount(count);
        setBiometricAvailable(bioAvail);
        setLastUsername(devicePrefs.getLastUsername());

        if (!isAndroidApp && count > 0) {
          const remembered = await rememberedStorage.load();
          if (remembered && active) {
            try {
              const restored = await profileService.authenticateWithKey(
                remembered.profileId,
                remembered.key,
              );
              const autoLock = restored.profile.preferences.autoLockMinutes ?? 0;
              const lastUsed = lastActivity?.profileId === remembered.profileId ? lastActivity.at : null;
              if (autoLock > 0 && isIdleTooLong(lastUsed, autoLock)) {
                await rememberedStorage.clearFor(remembered.profileId);
              } else if (active) {
                openSession(restored, { biometricsEnabled: false });
              }
            } catch (error) {
              // Only forget a key that no longer fits, not one that could not be tried
              if (error instanceof InvalidCredentialsError) {
                await rememberedStorage.clearFor(remembered.profileId);
              }
            }
          }
        }
      } finally {
        if (active) setIsInitializing(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [
    profileService,
    biometricService,
    devicePrefs,
    rememberedStorage,
    isAndroidApp,
    openSession,
  ]);

  /**
   * Loads what other tabs have saved: at once while this tab is visible, otherwise when the
   * user returns to it. The latter also covers messages a suspended tab has missed.
   */
  useEffect(() => {
    if (isAndroidApp) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') void saveQueue.refresh();
    };
    const unsubscribe = tabSync.subscribe((profileId) => {
      if (profileId === saveQueue.session?.profile.id) refresh();
    });
    document.addEventListener('visibilitychange', refresh);
    return () => {
      unsubscribe();
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [isAndroidApp, tabSync, saveQueue]);

  // Synchronize i18next language with active user's preference or pre-auth language selector
  const activeLanguage = session?.profile.preferences.language ?? preAuthLanguage;
  useEffect(() => {
    if (i18n.language !== activeLanguage) {
      void i18n.changeLanguage(activeLanguage);
    }
    if (typeof document !== 'undefined') {
      document.documentElement.lang = activeLanguage;
    }
  }, [activeLanguage]);

  // Remember the profile's language on this device, so the sign-in screen keeps using it
  const profileLanguage = session?.profile.preferences.language;
  useEffect(() => {
    if (!profileLanguage) return;
    setPreAuthLanguageState(profileLanguage);
    devicePrefs.setLastLanguage(profileLanguage);
  }, [profileLanguage, devicePrefs]);

  // Synchronize light/dark/system theme and react to OS color-scheme changes in system mode
  const activeTheme = session?.profile.preferences.theme ?? 'system';
  useEffect(() => {
    applyThemeToDocument(activeTheme);
    if (
      activeTheme !== 'system' ||
      typeof window === 'undefined' ||
      typeof window.matchMedia !== 'function'
    ) {
      return;
    }

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => applyThemeToDocument('system');
    mediaQuery.addEventListener('change', handler);
    return () => mediaQuery.removeEventListener('change', handler);
  }, [activeTheme]);

  useEffect(() => {
    void systemBarsService.setTheme(activeTheme);
  }, [systemBarsService, activeTheme]);

  const setPreAuthLanguage = useCallback(
    (lang: Language) => {
      setPreAuthLanguageState(lang);
      devicePrefs.setLastLanguage(lang);
    },
    [devicePrefs],
  );

  const playSound = useCallback((effect: SoundEffectType) => {
    const enabled = saveQueue.session?.profile.preferences.soundEnabled ?? true;
    playSoundEffect(effect, enabled);
  }, [saveQueue]);

  /**
   * Must be called before the active session is replaced or a stored profile is read:
   * waits for pending writes, so nothing is lost and a re-login as the same user never
   * loads outdated data. If saving keeps failing, the user decides how to continue.
   */
  const prepareToLeaveSession = useCallback(
    async (reason: LeaveReason): Promise<boolean> => {
      if (!saveQueue.session || (await saveQueue.flush())) return true;
      return new Promise<boolean>((resolve) => setLeavePrompt({ reason, resolve }));
    },
    [saveQueue],
  );

  const closeLeavePrompt = (canLeave: boolean) => {
    leavePrompt?.resolve(canLeave);
    // Only close the prompt this handler belongs to: a retry may finish after the user has
    // cancelled, and must not close a newer prompt whose answer is still awaited
    setLeavePrompt((current) => (current === leavePrompt ? null : current));
  };

  const createProfile = useCallback(
    async (username: string, password: string, options?: AuthOptions) => {
      if (!(await prepareToLeaveSession('switchUser'))) return false;
      const created = await profileService.createProfile(username, password, {
        language: preAuthLanguage,
      });
      openSession(created, {
        biometricsEnabled: false,
        // Ask the newly registered Android user whether they want biometric login
        biometricSetup: isAndroidApp && biometricAvailable ? 'newProfile' : null,
      });

      if (!isAndroidApp) {
        if (options?.rememberMe) {
          await rememberedStorage.save({
            profileId: created.profile.id,
            key: created.key,
          });
        } else {
          await rememberedStorage.clear();
        }
      }

      await refreshProfileCount();
      return true;
    },
    [
      prepareToLeaveSession,
      openSession,
      profileService,
      preAuthLanguage,
      isAndroidApp,
      rememberedStorage,
      biometricAvailable,
      refreshProfileCount,
    ],
  );

  const login = useCallback(
    async (username: string, password: string, options?: AuthOptions) => {
      if (!(await prepareToLeaveSession('switchUser'))) {
        return { signedIn: false, offersBiometrics: false };
      }
      const { session: authenticated, keyUpgraded } = await profileService.signIn(
        username,
        password,
      );
      const { id } = authenticated.profile;
      if (keyUpgraded) tabSync.notifyChanged(id);

      let enrolled = isAndroidApp && (await biometricService.hasEnrollment(id));
      let offersBiometrics = false;
      if (enrolled && keyUpgraded) {
        // The enrollment holds the old key
        await biometricService.unenroll(id);
        enrolled = false;
        offersBiometrics = biometricAvailable;
      }

      openSession(authenticated, {
        biometricsEnabled: enrolled,
        biometricSetup: offersBiometrics ? 'strongerKey' : null,
      });

      if (!isAndroidApp) {
        if (options?.rememberMe) {
          await rememberedStorage.save({
            profileId: authenticated.profile.id,
            key: authenticated.key,
          });
        } else {
          await rememberedStorage.clear();
        }
      }

      await refreshProfileCount();
      return { signedIn: true, offersBiometrics };
    },
    [
      prepareToLeaveSession,
      openSession,
      profileService,
      tabSync,
      isAndroidApp,
      rememberedStorage,
      biometricService,
      biometricAvailable,
      refreshProfileCount,
    ],
  );

  const logout = useCallback(async (): Promise<boolean> => {
    if (!(await prepareToLeaveSession('signOut'))) return false;
    const profileId = saveQueue.session?.profile.id;
    // Avoid immediately popping the biometric prompt again after an explicit sign-out
    closeSession({ autoPromptBiometrics: false });
    // Another tab may have remembered a different profile
    if (profileId) void rememberedStorage.clearFor(profileId);
    return true;
  }, [prepareToLeaveSession, saveQueue, closeSession, rememberedStorage]);

  /**
   * Locks the open profile after a time without use. Unlike signing out, this never asks
   * anything: with changes that cannot be saved, the profile stays open and this resolves to
   * `false`. Waits for a running password change, restore or deletion.
   */
  const leavePromptRef = useLatestRef(leavePrompt);
  const lock = useCallback(async (): Promise<boolean> => {
    const lockedId = saveQueue.session?.profile.id;
    if (!(await saveQueue.flush())) return false;
    // Meanwhile replaced or signed out
    if (!lockedId || saveQueue.session?.profile.id !== lockedId) return true;

    leavePromptRef.current?.resolve(false);
    setLeavePrompt(null);
    // The user did not ask for this, so make coming back as easy as opening the app
    closeSession({ autoPromptBiometrics: true });
    if (!isAndroidApp) await rememberedStorage.clearFor(lockedId);
    return true;
  }, [saveQueue, leavePromptRef, closeSession, isAndroidApp, rememberedStorage]);

  /** The limit another tab may have changed, or `null` if the profile is no longer open */
  const loadAutoLockMinutes = useCallback(async () => {
    await saveQueue.refresh();
    const newest = saveQueue.session?.profile;
    return newest ? (newest.preferences.autoLockMinutes ?? 0) : null;
  }, [saveQueue]);

  const recordActivity = useAutoLock({
    profileId: session?.profile.id,
    minutes: session?.profile.preferences.autoLockMinutes ?? 0,
    saveFailed,
    devicePrefs,
    appNavigationService,
    loadMinutes: loadAutoLockMinutes,
    lock,
  });

  /**
   * Leaves a session whose stored profile was changed or deleted elsewhere. The remembered key
   * is kept: it is shared by all tabs and may already belong to the changed profile.
   */
  const leaveStaleSession = useCallback(async () => {
    closeSession({ autoPromptBiometrics: false });
    setLastUsername(devicePrefs.getLastUsername());
    await refreshProfileCount();
  }, [closeSession, devicePrefs, refreshProfileCount]);

  const saveBackup = useCallback(async (): Promise<BackupSaveResult> => {
    const active = saveQueue.session;
    if (!active) throw new Error('No active profile');
    const contents = await createBackup(active, __APP_VERSION__);
    return backupFileService.save(backupFileName(toDateKey(today)), contents);
  }, [backupFileService, saveQueue, today]);

  const readBackup = useCallback(
    (file: File) => readBackupFile(file, minBackupIterations(serviceOverrides.pbkdf2Iterations)),
    [serviceOverrides.pbkdf2Iterations],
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
    [saveQueue],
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
      closeSession,
    ],
  );

  const enableBiometricsForCurrentUser = useCallback(async (): Promise<BiometricEnrollResult> => {
    const active = saveQueue.session;
    if (!active || !isAndroidApp || !biometricAvailable) {
      return { enrolled: false, cancelled: false };
    }
    const rawKey = await profileService.exportSessionKey(active);
    const result = await biometricService.enroll(
      active.profile.id,
      rawKey,
      i18n.t('auth.biometricEnrollTitle'),
      i18n.t('auth.biometricEnrollSubtitle', { username: active.profile.username }),
      i18n.t('common.cancel'),
    );
    if (result.enrolled) {
      setBiometricEnabledForCurrentUser(true);
    }
    return result;
  }, [isAndroidApp, biometricAvailable, profileService, biometricService, saveQueue]);

  const disableBiometricsForCurrentUser = useCallback(async (): Promise<void> => {
    const active = saveQueue.session;
    if (!active || !isAndroidApp) return;
    await biometricService.unenroll(active.profile.id);
    setBiometricEnabledForCurrentUser(false);
  }, [isAndroidApp, biometricService, saveQueue]);

  const completeBiometricSetup = useCallback(
    async (enable: boolean) => {
      if (enable) {
        await enableBiometricsForCurrentUser();
      }
      setPendingBiometricSetup(null);
    },
    [enableBiometricsForCurrentUser],
  );

  const hasBiometricEnrollmentForUsername = useCallback(
    async (username: string): Promise<string | null> => {
      if (!isAndroidApp || !biometricAvailable || !username.trim()) {
        return null;
      }
      const profileId = await profileService.findProfileIdByUsername(username);
      if (!profileId) return null;
      const enrolled = await biometricService.hasEnrollment(profileId);
      return enrolled ? profileId : null;
    },
    [isAndroidApp, biometricAvailable, profileService, biometricService],
  );

  const loginWithBiometrics = useCallback(
    async (
      profileId: string,
      usernameHint?: string,
    ): Promise<{ success: boolean; cancelled: boolean }> => {
      if (!isAndroidApp || !biometricAvailable) {
        return { success: false, cancelled: false };
      }
      if (!(await prepareToLeaveSession('switchUser'))) {
        return { success: false, cancelled: true };
      }

      const unlockResult = await biometricService.unlock(
        profileId,
        i18n.t('auth.biometricPromptTitle'),
        usernameHint ? i18n.t('auth.biometricPromptSubtitle', { username: usernameHint }) : undefined,
        i18n.t('auth.biometricUsePassword'),
      );

      if (unlockResult.cancelled || !unlockResult.secret) {
        return { success: false, cancelled: unlockResult.cancelled };
      }

      try {
        const authenticated = await profileService.authenticateWithRawKey(
          profileId,
          unlockResult.secret,
        );
        openSession(authenticated, { biometricsEnabled: true });
        return { success: true, cancelled: false };
      } catch (error) {
        // Remove the enrollment if its key no longer fits, but keep it after a storage error
        if (error instanceof InvalidCredentialsError) await biometricService.unenroll(profileId);
        return { success: false, cancelled: false };
      }
    },
    [
      isAndroidApp,
      biometricAvailable,
      prepareToLeaveSession,
      openSession,
      biometricService,
      profileService,
    ],
  );

  const showSoftKeyboard = useCallback(async () => {
    await biometricService.showSoftKeyboard();
  }, [biometricService]);

  const updatePreferences = useCallback(
    async (partial: Partial<UserPreferences>) => {
      // A new limit counts from now, also for the other tabs that are about to load it
      if (partial.autoLockMinutes !== undefined) recordActivity();
      return saveQueue.edit((profile) => ({
        ...profile,
        preferences: {
          ...profile.preferences,
          ...partial,
        },
      }));
    },
    [saveQueue, recordActivity],
  );

  const favoriteMeals = useMemo(
    () => session?.profile.favoriteMeals ?? [],
    [session?.profile.favoriteMeals],
  );

  const lookupBarcode = useCallback(
    (barcode: string) => {
      if (lookupBarcodeOverride) {
        return lookupBarcodeOverride(barcode);
      }
      return lookupFoodByBarcode(barcode);
    },
    [lookupBarcodeOverride],
  );

  const searchFoods = useCallback(
    (query: string) => {
      if (searchFoodsOverride) {
        return searchFoodsOverride(query);
      }
      return searchFoodsByQuery(query);
    },
    [searchFoodsOverride],
  );

  const cachedFoods = useMemo(
    () => session?.profile.foodCache ?? [],
    [session?.profile.foodCache],
  );

  const registerBackHandler = useCallback(
    (handlerRef: React.MutableRefObject<() => void>) => {
      backHandlersRef.current.push(handlerRef);
      return () => {
        const idx = backHandlersRef.current.indexOf(handlerRef);
        if (idx >= 0) {
          backHandlersRef.current.splice(idx, 1);
        }
      };
    },
    [],
  );

  const clearExitToastTimers = useCallback(() => {
    if (exitToastFadeTimerRef.current !== null) {
      clearTimeout(exitToastFadeTimerRef.current);
      exitToastFadeTimerRef.current = null;
    }
    if (exitToastHideTimerRef.current !== null) {
      clearTimeout(exitToastHideTimerRef.current);
      exitToastHideTimerRef.current = null;
    }
  }, []);

  /**
   * Central Android hardware Back button / gesture dispatcher:
   * 1. Delegates to the topmost active modal or child view handler (LIFO stack).
   * 2. On the logged-in root view (`daily-tracking-page`), requires two Back presses
   *    within `exitConfirmWindowMs` (2 seconds), showing a fading toast on the first press.
   * 3. On the logged-out root view (`Login/UserSelection`), closes the app directly.
   */
  useEffect(() => {
    if (!appNavigationService.isAndroidApp()) return;

    let cancelled = false;
    let unsubscribe: (() => void) | null = null;

    void appNavigationService
      .addBackButtonListener(() => {
        const stack = backHandlersRef.current;
        if (stack.length > 0) {
          stack[stack.length - 1].current();
          return;
        }

        if (saveQueue.session !== null) {
          const now = Date.now();
          if (lastRootBackAtRef.current > 0 && now - lastRootBackAtRef.current <= exitConfirmWindowMs) {
            clearExitToastTimers();
            lastRootBackAtRef.current = 0;
            setExitToastVisible(false);
            setExitToastFading(false);
            void appNavigationService.exitApp();
            return;
          }

          clearExitToastTimers();
          lastRootBackAtRef.current = now;
          setExitToastVisible(true);
          setExitToastFading(false);

          const fadeDelay = Math.max(0, exitConfirmWindowMs - 300);
          exitToastFadeTimerRef.current = setTimeout(() => {
            setExitToastFading(true);
          }, fadeDelay);

          exitToastHideTimerRef.current = setTimeout(() => {
            lastRootBackAtRef.current = 0;
            setExitToastVisible(false);
            setExitToastFading(false);
          }, exitConfirmWindowMs);
          return;
        }

        void appNavigationService.exitApp();
      })
      .then((unsub) => {
        if (cancelled) {
          unsub();
        } else {
          unsubscribe = unsub;
        }
      });

    return () => {
      cancelled = true;
      clearExitToastTimers();
      if (unsubscribe) unsubscribe();
    };
  }, [appNavigationService, exitConfirmWindowMs, clearExitToastTimers, saveQueue]);

  const value = useMemo<AppContextValue>(
    () => ({
      session,
      profile: session?.profile ?? null,
      profileCount,
      isInitializing,
      today,
      preAuthLanguage,
      setPreAuthLanguage,
      lastUsername,
      isAndroidApp,
      biometricAvailable,
      biometricEnabledForCurrentUser,
      pendingBiometricSetup,
      shouldAutoPromptBiometric,
      createProfile,
      login,
      logout,
      completeBiometricSetup,
      hasBiometricEnrollmentForUsername,
      loginWithBiometrics,
      enableBiometricsForCurrentUser,
      disableBiometricsForCurrentUser,
      showSoftKeyboard,
      saveBackup,
      readBackup,
      unlockBackup,
      restoreBackup,
      changePassword,
      deleteProfile,
      updatePreferences,
      upsertMeal,
      deleteMeal,
      upsertPortion,
      deletePortion,
      favoriteMeals,
      saveFavoriteMeal,
      upsertFavoriteMeal,
      deleteFavoriteMeal,
      upsertFavoritePortion,
      deleteFavoritePortion,
      favoriteDrafts,
      discardFavoriteDraft,
      addFavoriteMealToDay,
      getDraftMealName,
      setDraftMealName,
      clearDraftMealName,
      lookupBarcode,
      searchFoods,
      cachedFoods,
      playSound,
      registerBackHandler,
    }),
    [
      session,
      profileCount,
      isInitializing,
      today,
      preAuthLanguage,
      setPreAuthLanguage,
      lastUsername,
      isAndroidApp,
      biometricAvailable,
      biometricEnabledForCurrentUser,
      pendingBiometricSetup,
      shouldAutoPromptBiometric,
      createProfile,
      login,
      logout,
      completeBiometricSetup,
      hasBiometricEnrollmentForUsername,
      loginWithBiometrics,
      enableBiometricsForCurrentUser,
      disableBiometricsForCurrentUser,
      showSoftKeyboard,
      saveBackup,
      readBackup,
      unlockBackup,
      restoreBackup,
      changePassword,
      deleteProfile,
      updatePreferences,
      upsertMeal,
      deleteMeal,
      upsertPortion,
      deletePortion,
      favoriteMeals,
      saveFavoriteMeal,
      upsertFavoriteMeal,
      deleteFavoriteMeal,
      upsertFavoritePortion,
      deleteFavoritePortion,
      favoriteDrafts,
      discardFavoriteDraft,
      addFavoriteMealToDay,
      getDraftMealName,
      setDraftMealName,
      clearDraftMealName,
      lookupBarcode,
      searchFoods,
      cachedFoods,
      playSound,
      registerBackHandler,
    ],
  );

  return (
    <AppContext.Provider value={value}>
      {children}
      <ExitBackToast visible={exitToastVisible} fadingOut={exitToastFading} />
      {saveFailed && session && <SaveErrorBanner onRetry={() => saveQueue.retry()} />}
      {leavePrompt && (
        <UnsavedChangesDialog
          reason={leavePrompt.reason}
          onRetry={async () => {
            const saved = await saveQueue.retry();
            // Changes of an outdated session were dropped, so nothing holds the user back
            if (saved || !saveQueue.hasUnsaved) closeLeavePrompt(true);
            return saved;
          }}
          onDiscard={() => closeLeavePrompt(true)}
          onCancel={() => closeLeavePrompt(false)}
        />
      )}
      {sessionStale && session && (
        <StaleSessionDialog onSignIn={() => void leaveStaleSession()} />
      )}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp must be used inside AppProvider');
  }
  return ctx;
}

/**
 * Registers a LIFO Android hardware Back handler while `active` is true.
 * Uses a ref so re-renders update the callback without disturbing stack priority
 * (ensuring modals always stay above their parent page).
 */
export function useHardwareBackButton(handler: () => void, active = true): void {
  // Depend on the stable callback, not the whole context value: re-registering whenever
  // any app state changes would move a parent page above its open modal.
  const registerBackHandler = useContext(AppContext)?.registerBackHandler;
  const handlerRef = useLatestRef(handler);

  useEffect(() => {
    if (!registerBackHandler || !active) return;
    return registerBackHandler(handlerRef);
  }, [registerBackHandler, active, handlerRef]);
}
