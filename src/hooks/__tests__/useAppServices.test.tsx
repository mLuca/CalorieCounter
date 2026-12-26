import { act, render, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '../../i18n';
import { AppProvider, useApp, type AppContextValue } from '../../context/AppContext';
import type { BackupFileService } from '../../services/backupFileService';
import {
  MemoryDevicePrefsStorage,
  MemoryRememberedSessionStorage,
} from '../../services/sessionStorage';
import { MemoryStorageAdapter } from '../../services/storage/StorageAdapter';
import { useAppServices, type AppServiceOverrides } from '../useAppServices';

const backupFiles = (): BackupFileService => ({ save: async () => 'saved' }) as never;

describe('useAppServices', () => {
  it('only creates a service again if its own override changes', () => {
    const overrides: AppServiceOverrides = {
      storageAdapter: new MemoryStorageAdapter(),
      backupFileService: backupFiles(),
    };
    const { result, rerender } = renderHook(useAppServices, { initialProps: overrides });
    const first = result.current;
    rerender({ ...overrides });
    expect(result.current).toBe(first);

    const replacement = backupFiles();
    rerender({ ...overrides, backupFileService: replacement });
    expect(result.current).toEqual({ ...first, backupFileService: replacement });
    expect(result.current.profileService).toBe(first.profileService);
  });

  it('keeps the profile open and saving when an unrelated service changes', async () => {
    let app!: AppContextValue;
    function Capture() {
      app = useApp();
      return null;
    }
    const overrides: AppServiceOverrides = {
      storageAdapter: new MemoryStorageAdapter(),
      devicePrefsStorage: new MemoryDevicePrefsStorage(),
      rememberedSessionStorage: new MemoryRememberedSessionStorage(),
      pbkdf2Iterations: 1_000,
    };
    const provider = (changes: AppServiceOverrides = {}) => (
      <AppProvider {...overrides} {...changes}>
        <Capture />
      </AppProvider>
    );
    const view = render(provider());
    await waitFor(() => expect(app.isInitializing).toBe(false));
    await act(async () => void (await app.createProfile('Anna', 'pass1234')));

    view.rerender(provider({ backupFileService: backupFiles() }));

    let saved = false;
    await act(async () => void (saved = await app.updatePreferences({ soundEnabled: false })));
    expect(saved).toBe(true);
    expect(app.profile).toMatchObject({ username: 'Anna', preferences: { soundEnabled: false } });
  });
});
