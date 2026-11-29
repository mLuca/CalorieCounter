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
  type FoodPortion,
  type Language,
  type Meal,
  type ThemeMode,
  type UserPreferences,
  type UserProfileData,
} from '../types/models';
import {
  getEffectiveFoodCache,
  upsertFoodCacheFromPortion,
} from '../services/foodCache';
import {
  createDefaultAppNavigationService,
  type AppNavigationService,
} from '../services/appNavigationService';
import {
  createDefaultBiometricService,
  type BiometricEnrollResult,
  type BiometricService,
} from '../services/biometricService';
import { ExitBackToast } from '../components/ExitBackToast';
import {
  lookupFoodByBarcode,
  searchFoodsByQuery,
  type FoodLookupResult,
} from '../services/foodFinder';
import { ProfileService, type UnlockedSession } from '../services/profileService';
import {
  createDefaultDevicePrefsStorage,
  createDefaultRememberedSessionStorage,
  type DevicePrefsStorage,
  type RememberedSessionStorage,
} from '../services/sessionStorage';
import { playSoundEffect, type SoundEffectType } from '../services/sound';
import {
  createDefaultStorageAdapter,
  type StorageAdapter,
} from '../services/storage/StorageAdapter';
import { getToday } from '../utils/dates';

export interface AuthOptions {
  rememberMe?: boolean;
}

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
  pendingBiometricSetup: boolean;
  shouldAutoPromptBiometric: boolean;
  createProfile: (username: string, password: string, options?: AuthOptions) => Promise<void>;
  login: (username: string, password: string, options?: AuthOptions) => Promise<void>;
  logout: () => void;
  completeBiometricSetup: (enable: boolean) => Promise<void>;
  hasBiometricEnrollmentForUsername: (username: string) => Promise<string | null>;
  loginWithBiometrics: (
    profileId: string,
    usernameHint?: string,
  ) => Promise<{ success: boolean; cancelled: boolean }>;
  enableBiometricsForCurrentUser: () => Promise<BiometricEnrollResult>;
  disableBiometricsForCurrentUser: () => Promise<void>;
  showSoftKeyboard: () => Promise<void>;
  updatePreferences: (partial: Partial<UserPreferences>) => Promise<void>;
  upsertMeal: (dateKey: string, meal: Meal) => Promise<void>;
  deleteMeal: (dateKey: string, mealId: string) => Promise<void>;
  upsertPortion: (
    dateKey: string,
    mealId: string,
    portion: FoodPortion,
    fallbackMealName?: string,
  ) => Promise<void>;
  deletePortion: (dateKey: string, mealId: string, portionId: string) => Promise<void>;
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

export interface AppProviderProps {
  children: React.ReactNode;
  storageAdapter?: StorageAdapter;
  devicePrefsStorage?: DevicePrefsStorage;
  rememberedSessionStorage?: RememberedSessionStorage;
  biometricService?: BiometricService;
  appNavigationService?: AppNavigationService;
  exitConfirmWindowMs?: number;
  pbkdf2Iterations?: number;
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
  storageAdapter,
  devicePrefsStorage: devicePrefsOverride,
  rememberedSessionStorage: rememberedOverride,
  biometricService: biometricOverride,
  appNavigationService: appNavigationOverride,
  exitConfirmWindowMs = 2000,
  pbkdf2Iterations,
  todayOverride,
  lookupBarcodeOverride,
  searchFoodsOverride,
}: AppProviderProps) {
  const biometricService = useMemo(
    () => biometricOverride ?? createDefaultBiometricService(),
    [biometricOverride],
  );
  const appNavigationService = useMemo(
    () => appNavigationOverride ?? createDefaultAppNavigationService(),
    [appNavigationOverride],
  );
  const isAndroidApp = biometricService.isAndroidApp();

  const devicePrefs = useMemo(
    () => devicePrefsOverride ?? createDefaultDevicePrefsStorage(),
    [devicePrefsOverride],
  );
  const rememberedStorage = useMemo(
    () => rememberedOverride ?? createDefaultRememberedSessionStorage(),
    [rememberedOverride],
  );

  // Keys stay non-extractable on Web; on Android native builds they are extractable solely
  // to seal into hardware-backed Android Keystore when the user activates biometrics.
  const profileService = useMemo(
    () =>
      new ProfileService(
        storageAdapter ?? createDefaultStorageAdapter(),
        pbkdf2Iterations,
        isAndroidApp,
      ),
    [storageAdapter, pbkdf2Iterations, isAndroidApp],
  );

  const [session, setSession] = useState<UnlockedSession | null>(null);
  const [profileCount, setProfileCount] = useState(0);
  const [isInitializing, setIsInitializing] = useState(true);
  const [preAuthLanguage, setPreAuthLanguageState] = useState<Language>(
    DEFAULT_PREFERENCES.language,
  );
  const [lastUsername, setLastUsername] = useState<string | null>(() =>
    devicePrefs.getLastUsername(),
  );
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricEnabledForCurrentUser, setBiometricEnabledForCurrentUser] = useState(false);
  const [pendingBiometricSetup, setPendingBiometricSetup] = useState(false);
  const [shouldAutoPromptBiometric, setShouldAutoPromptBiometric] = useState(true);
  const [exitToastVisible, setExitToastVisible] = useState(false);
  const [exitToastFading, setExitToastFading] = useState(false);

  // Refs keep sequential persistence atomic so rapid edits never overwrite each other
  const sessionRef = useRef<UnlockedSession | null>(null);
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const draftMealNamesRef = useRef<Map<string, string>>(new Map());
  const backHandlersRef = useRef<Array<React.MutableRefObject<() => void>>>([]);
  const lastRootBackAtRef = useRef<number>(0);
  const exitToastFadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitToastHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const today = useMemo(() => getToday(todayOverride), [todayOverride]);

  const refreshProfileCount = useCallback(async () => {
    const count = await profileService.getProfileCount();
    setProfileCount(count);
  }, [profileService]);

  /**
   * Startup sequence:
   * 1. Check profile count, last signed-in username, and Android biometric availability.
   * 2. In Web mode, restore a "Remember me" session from IndexedDB if present.
   */
  useEffect(() => {
    let active = true;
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
              if (active) {
                sessionRef.current = restored;
                setSession(restored);
                devicePrefs.setLastUsername(restored.profile.username);
                setLastUsername(restored.profile.username);
              }
            } catch {
              await rememberedStorage.clear();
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
  }, [profileService, biometricService, devicePrefs, rememberedStorage, isAndroidApp]);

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

  const setPreAuthLanguage = useCallback((lang: Language) => {
    setPreAuthLanguageState(lang);
  }, []);

  const playSound = useCallback((effect: SoundEffectType) => {
    const enabled = sessionRef.current?.profile.preferences.soundEnabled ?? true;
    playSoundEffect(effect, enabled);
  }, []);

  /**
   * Applies an immutable transform to the active profile, updates React state immediately
   * for crisp UI responsiveness, and enqueues an AES-256-GCM re-encryption write.
   */
  const mutateProfile = useCallback(
    (updater: (current: UserProfileData) => UserProfileData): Promise<void> => {
      const currentSession = sessionRef.current;
      if (!currentSession) {
        return Promise.resolve();
      }

      const nextProfile = updater(currentSession.profile);
      const optimisticSession: UnlockedSession = {
        ...currentSession,
        profile: nextProfile,
      };
      sessionRef.current = optimisticSession;
      setSession(optimisticSession);

      const nextWrite = persistQueueRef.current.then(async () => {
        const latest = sessionRef.current;
        if (!latest || latest.profile.id !== currentSession.profile.id) return;
        const saved = await profileService.saveSession(latest, latest.profile);
        if (sessionRef.current?.profile.id === saved.profile.id) {
          sessionRef.current = {
            ...sessionRef.current,
            profile: {
              ...sessionRef.current.profile,
              updatedAt: saved.profile.updatedAt,
            },
          };
        }
      });

      persistQueueRef.current = nextWrite.catch(() => {
        // Keep queue alive even if an individual write fails
      });
      return nextWrite;
    },
    [profileService],
  );

  const createProfile = useCallback(
    async (username: string, password: string, options?: AuthOptions) => {
      const created = await profileService.createProfile(username, password, {
        language: preAuthLanguage,
      });
      sessionRef.current = created;
      setSession(created);
      setBiometricEnabledForCurrentUser(false);
      draftMealNamesRef.current.clear();

      devicePrefs.setLastUsername(created.profile.username);
      setLastUsername(created.profile.username);

      if (!isAndroidApp) {
        if (options?.rememberMe) {
          await rememberedStorage.save({
            profileId: created.profile.id,
            key: created.key,
          });
        } else {
          await rememberedStorage.clear();
        }
      } else if (biometricAvailable) {
        // Ask the newly registered Android user whether they want biometric login
        setPendingBiometricSetup(true);
      }

      await refreshProfileCount();
    },
    [
      profileService,
      preAuthLanguage,
      devicePrefs,
      isAndroidApp,
      rememberedStorage,
      biometricAvailable,
      refreshProfileCount,
    ],
  );

  const login = useCallback(
    async (username: string, password: string, options?: AuthOptions) => {
      const authenticated = await profileService.authenticate(username, password);
      sessionRef.current = authenticated;
      setSession(authenticated);
      setPendingBiometricSetup(false);
      draftMealNamesRef.current.clear();

      devicePrefs.setLastUsername(authenticated.profile.username);
      setLastUsername(authenticated.profile.username);

      if (!isAndroidApp) {
        if (options?.rememberMe) {
          await rememberedStorage.save({
            profileId: authenticated.profile.id,
            key: authenticated.key,
          });
        } else {
          await rememberedStorage.clear();
        }
        setBiometricEnabledForCurrentUser(false);
      } else {
        const enrolled = await biometricService.hasEnrollment(authenticated.profile.id);
        setBiometricEnabledForCurrentUser(enrolled);
      }

      await refreshProfileCount();
    },
    [
      profileService,
      devicePrefs,
      isAndroidApp,
      rememberedStorage,
      biometricService,
      refreshProfileCount,
    ],
  );

  const logout = useCallback(() => {
    sessionRef.current = null;
    setSession(null);
    setPendingBiometricSetup(false);
    setBiometricEnabledForCurrentUser(false);
    // Avoid immediately popping the biometric prompt again after an explicit sign-out
    setShouldAutoPromptBiometric(false);
    draftMealNamesRef.current.clear();
    void rememberedStorage.clear();
  }, [rememberedStorage]);

  const enableBiometricsForCurrentUser = useCallback(async (): Promise<BiometricEnrollResult> => {
    const active = sessionRef.current;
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
  }, [isAndroidApp, biometricAvailable, profileService, biometricService]);

  const disableBiometricsForCurrentUser = useCallback(async (): Promise<void> => {
    const active = sessionRef.current;
    if (!active || !isAndroidApp) return;
    await biometricService.unenroll(active.profile.id);
    setBiometricEnabledForCurrentUser(false);
  }, [isAndroidApp, biometricService]);

  const completeBiometricSetup = useCallback(
    async (enable: boolean) => {
      if (enable) {
        await enableBiometricsForCurrentUser();
      }
      setPendingBiometricSetup(false);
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
        sessionRef.current = authenticated;
        setSession(authenticated);
        setBiometricEnabledForCurrentUser(true);
        setPendingBiometricSetup(false);
        draftMealNamesRef.current.clear();
        devicePrefs.setLastUsername(authenticated.profile.username);
        setLastUsername(authenticated.profile.username);
        return { success: true, cancelled: false };
      } catch {
        // Stored key no longer decrypts this profile; clear stale enrollment
        await biometricService.unenroll(profileId);
        return { success: false, cancelled: false };
      }
    },
    [isAndroidApp, biometricAvailable, biometricService, profileService, devicePrefs],
  );

  const showSoftKeyboard = useCallback(async () => {
    await biometricService.showSoftKeyboard();
  }, [biometricService]);

  const updatePreferences = useCallback(
    async (partial: Partial<UserPreferences>) => {
      await mutateProfile((profile) => ({
        ...profile,
        preferences: {
          ...profile.preferences,
          ...partial,
        },
      }));
    },
    [mutateProfile],
  );

  const upsertMeal = useCallback(
    async (dateKey: string, meal: Meal) => {
      await mutateProfile((profile) => {
        const existingLog = profile.logs[dateKey] ?? { date: dateKey, meals: [] };
        const existingIndex = existingLog.meals.findIndex((m) => m.id === meal.id);

        // Update in place if editing an existing meal; append to the end when adding a new meal
        const nextMeals =
          existingIndex >= 0
            ? existingLog.meals.map((m, idx) => (idx === existingIndex ? meal : m))
            : [...existingLog.meals, meal];

        let nextFoodCache = getEffectiveFoodCache(profile);
        for (const p of meal.portions) {
          nextFoodCache = upsertFoodCacheFromPortion(
            nextFoodCache,
            p,
            meal.updatedAt || meal.createdAt,
          );
        }

        return {
          ...profile,
          foodCache: nextFoodCache,
          logs: {
            ...profile.logs,
            [dateKey]: {
              date: dateKey,
              meals: nextMeals,
            },
          },
        };
      });
    },
    [mutateProfile],
  );

  const deleteMeal = useCallback(
    async (dateKey: string, mealId: string) => {
      await mutateProfile((profile) => {
        const existingLog = profile.logs[dateKey];
        if (!existingLog) return profile;

        const nextMeals = existingLog.meals.filter((m) => m.id !== mealId);
        const nextLogs = { ...profile.logs };

        if (nextMeals.length === 0) {
          delete nextLogs[dateKey];
        } else {
          nextLogs[dateKey] = {
            date: dateKey,
            meals: nextMeals,
          };
        }

        return {
          ...profile,
          logs: nextLogs,
        };
      });
    },
    [mutateProfile],
  );

  /**
   * Resolves the automatic meal name when the user has not typed a custom name or picked
   * a preset: uses the sole food item's name for 1-item meals, and falls back to the
   * generic localized "Mahlzeit <Number>" / "Meal <Number>" for 0 or 2+ items.
   */
  const resolveAutoMealName = useCallback(
    (portions: FoodPortion[], mealNumber: number): string => {
      if (portions.length === 1 && portions[0].name.trim()) {
        return portions[0].name.trim();
      }
      return i18n.t('meal.defaultName', { index: mealNumber });
    },
    [],
  );

  const upsertPortion = useCallback(
    async (
      dateKey: string,
      mealId: string,
      portion: FoodPortion,
      fallbackMealName?: string,
    ) => {
      await mutateProfile((profile) => {
        const existingLog = profile.logs[dateKey] ?? { date: dateKey, meals: [] };
        const mealIndex = existingLog.meals.findIndex((m) => m.id === mealId);
        const now = new Date().toISOString();

        let nextMeals: Meal[];
        if (mealIndex >= 0) {
          const targetMeal = existingLog.meals[mealIndex];
          const portionIndex = targetMeal.portions.findIndex((p) => p.id === portion.id);
          const nextPortions =
            portionIndex >= 0
              ? targetMeal.portions.map((p, idx) => (idx === portionIndex ? portion : p))
              : [...targetMeal.portions, portion];

          const draftName =
            draftMealNamesRef.current.get(mealId)?.trim() || fallbackMealName?.trim() || '';

          let nextName = targetMeal.name;
          let nextIsAutoNamed = targetMeal.isAutoNamed;
          if (targetMeal.isAutoNamed) {
            if (draftName) {
              nextName = draftName;
              nextIsAutoNamed = false;
            } else {
              nextName = resolveAutoMealName(nextPortions, mealIndex + 1);
              nextIsAutoNamed = true;
            }
          }

          const updatedMeal: Meal = {
            ...targetMeal,
            name: nextName,
            ...(nextIsAutoNamed !== undefined ? { isAutoNamed: nextIsAutoNamed } : {}),
            portions: nextPortions,
            updatedAt: now,
          };
          nextMeals = existingLog.meals.map((m, idx) => (idx === mealIndex ? updatedMeal : m));
        } else {
          // Meal does not exist yet: create it and append it to the end of the day's meals
          const customName =
            draftMealNamesRef.current.get(mealId)?.trim() || fallbackMealName?.trim() || '';
          const isAutoNamed = customName.length === 0;
          const resolvedName = isAutoNamed
            ? resolveAutoMealName([portion], existingLog.meals.length + 1)
            : customName;

          const newMeal: Meal = {
            id: mealId,
            name: resolvedName,
            isAutoNamed,
            portions: [portion],
            createdAt: now,
            updatedAt: now,
          };
          nextMeals = [...existingLog.meals, newMeal];
        }

        const nextFoodCache = upsertFoodCacheFromPortion(
          getEffectiveFoodCache(profile),
          portion,
          now,
        );

        return {
          ...profile,
          foodCache: nextFoodCache,
          logs: {
            ...profile.logs,
            [dateKey]: {
              date: dateKey,
              meals: nextMeals,
            },
          },
        };
      });
    },
    [mutateProfile, resolveAutoMealName],
  );

  const deletePortion = useCallback(
    async (dateKey: string, mealId: string, portionId: string) => {
      await mutateProfile((profile) => {
        const existingLog = profile.logs[dateKey];
        if (!existingLog) return profile;

        const now = new Date().toISOString();
        const nextMeals = existingLog.meals.map((meal, mealIdx) => {
          if (meal.id !== mealId) return meal;
          const nextPortions = meal.portions.filter((p) => p.id !== portionId);
          return {
            ...meal,
            ...(meal.isAutoNamed
              ? { name: resolveAutoMealName(nextPortions, mealIdx + 1) }
              : {}),
            portions: nextPortions,
            updatedAt: now,
          };
        });

        return {
          ...profile,
          logs: {
            ...profile.logs,
            [dateKey]: {
              date: dateKey,
              meals: nextMeals,
            },
          },
        };
      });
    },
    [mutateProfile, resolveAutoMealName],
  );

  const getDraftMealName = useCallback(
    (mealId: string) => draftMealNamesRef.current.get(mealId),
    [],
  );

  const setDraftMealName = useCallback((mealId: string, name: string) => {
    draftMealNamesRef.current.set(mealId, name);
  }, []);

  const clearDraftMealName = useCallback((mealId: string) => {
    draftMealNamesRef.current.delete(mealId);
  }, []);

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
    () => (session?.profile ? getEffectiveFoodCache(session.profile) : []),
    [session?.profile],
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

        if (sessionRef.current !== null) {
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
  }, [appNavigationService, exitConfirmWindowMs, clearExitToastTimers]);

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
      updatePreferences,
      upsertMeal,
      deleteMeal,
      upsertPortion,
      deletePortion,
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
      updatePreferences,
      upsertMeal,
      deleteMeal,
      upsertPortion,
      deletePortion,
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
  const ctx = useContext(AppContext);
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!ctx || !active) return;
    return ctx.registerBackHandler(handlerRef);
  }, [ctx, active]);
}
