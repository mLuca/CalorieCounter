import { useMemo } from 'react';
import {
  createDefaultAppNavigationService,
  type AppNavigationService,
} from '../services/appNavigationService';
import {
  createDefaultBackupFileService,
  type BackupFileService,
} from '../services/backupFileService';
import {
  createDefaultBiometricService,
  type BiometricService,
} from '../services/biometricService';
import { ProfileService } from '../services/profileService';
import {
  createDefaultDevicePrefsStorage,
  createDefaultRememberedSessionStorage,
  type DevicePrefsStorage,
  type RememberedSessionStorage,
} from '../services/sessionStorage';
import { createDefaultStorageAdapter, type StorageAdapter } from '../services/storage/StorageAdapter';
import {
  createDefaultSystemBarsService,
  type SystemBarsService,
} from '../services/systemBarsService';
import { createDefaultTabSyncService, type TabSyncService } from '../services/tabSyncService';

/** Replacements for the default services, mainly for tests */
export interface AppServiceOverrides {
  storageAdapter?: StorageAdapter;
  devicePrefsStorage?: DevicePrefsStorage;
  rememberedSessionStorage?: RememberedSessionStorage;
  biometricService?: BiometricService;
  appNavigationService?: AppNavigationService;
  systemBarsService?: SystemBarsService;
  backupFileService?: BackupFileService;
  tabSyncService?: TabSyncService;
  pbkdf2Iterations?: number;
}

export interface AppServices {
  profileService: ProfileService;
  biometricService: BiometricService;
  devicePrefs: DevicePrefsStorage;
  rememberedStorage: RememberedSessionStorage;
  backupFileService: BackupFileService;
  tabSync: TabSyncService;
  appNavigationService: AppNavigationService;
  systemBarsService: SystemBarsService;
  isAndroidApp: boolean;
}

/**
 * Creates the services once. Each one is only created again if its own override changes. Code
 * that keeps state, like the save queue, must depend on the single services it uses and not on
 * the returned object, or it would start over whenever any of them changes.
 */
export function useAppServices(overrides: AppServiceOverrides): AppServices {
  const biometricService = useMemo(
    () => overrides.biometricService ?? createDefaultBiometricService(),
    [overrides.biometricService],
  );
  const appNavigationService = useMemo(
    () => overrides.appNavigationService ?? createDefaultAppNavigationService(),
    [overrides.appNavigationService],
  );
  const systemBarsService = useMemo(
    () => overrides.systemBarsService ?? createDefaultSystemBarsService(),
    [overrides.systemBarsService],
  );
  const backupFileService = useMemo(
    () => overrides.backupFileService ?? createDefaultBackupFileService(),
    [overrides.backupFileService],
  );
  const tabSync = useMemo(
    () => overrides.tabSyncService ?? createDefaultTabSyncService(),
    [overrides.tabSyncService],
  );
  const devicePrefs = useMemo(
    () => overrides.devicePrefsStorage ?? createDefaultDevicePrefsStorage(),
    [overrides.devicePrefsStorage],
  );
  const rememberedStorage = useMemo(
    () => overrides.rememberedSessionStorage ?? createDefaultRememberedSessionStorage(),
    [overrides.rememberedSessionStorage],
  );
  const isAndroidApp = biometricService.isAndroidApp();

  // Keys stay non-extractable on Web; on Android native builds they are extractable solely
  // to seal into hardware-backed Android Keystore when the user activates biometrics.
  const { storageAdapter, pbkdf2Iterations } = overrides;
  const profileService = useMemo(
    () =>
      new ProfileService(
        storageAdapter ?? createDefaultStorageAdapter(),
        pbkdf2Iterations,
        isAndroidApp,
      ),
    [storageAdapter, pbkdf2Iterations, isAndroidApp],
  );

  return useMemo(
    () => ({
      profileService,
      biometricService,
      devicePrefs,
      rememberedStorage,
      backupFileService,
      tabSync,
      appNavigationService,
      systemBarsService,
      isAndroidApp,
    }),
    [
      profileService,
      biometricService,
      devicePrefs,
      rememberedStorage,
      backupFileService,
      tabSync,
      appNavigationService,
      systemBarsService,
      isAndroidApp,
    ],
  );
}
