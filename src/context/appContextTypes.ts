import type { MutableRefObject, ReactNode } from 'react';
import type { AppServiceOverrides } from '../hooks/useAppServices';
import type { BackupFile } from '../services/backup';
import type { BackupSaveResult } from '../services/backupFileService';
import type { BiometricEnrollResult } from '../services/biometricService';
import type { FoodLookupResult } from '../services/foodFinder';
import type { RestoreConflict, UnlockedSession } from '../services/profileService';
import type { SoundEffectType } from '../services/sound';
import type { ProfileVersion } from '../services/storage/StorageAdapter';
import type {
  CachedFoodItem,
  FavoriteMeal,
  FoodPortion,
  Language,
  Meal,
  UserPreferences,
  UserProfileData,
} from '../types/models';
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
export interface SessionFlags {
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
  registerBackHandler: (handlerRef: MutableRefObject<() => void>) => () => void;
}

export interface AppProviderProps extends AppServiceOverrides {
  children: ReactNode;
  exitConfirmWindowMs?: number;
  todayOverride?: Date;
  lookupBarcodeOverride?: (barcode: string) => Promise<FoodLookupResult>;
  searchFoodsOverride?: (query: string) => Promise<FoodLookupResult[]>;
}
