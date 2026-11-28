import { describe, expect, it } from 'vitest';
import { ProfileService } from '../profileService';
import {
  MemoryDevicePrefsStorage,
  MemoryRememberedSessionStorage,
} from '../sessionStorage';
import { MemoryStorageAdapter } from '../storage/StorageAdapter';

const FAST_ITERATIONS = 1_000;

describe('Remembered web session & last signed-in user storage', () => {
  it('stores and updates the last signed-in username', () => {
    const prefs = new MemoryDevicePrefsStorage();
    expect(prefs.getLastUsername()).toBeNull();

    prefs.setLastUsername('Anna');
    expect(prefs.getLastUsername()).toBe('Anna');

    prefs.setLastUsername('Lukas');
    expect(prefs.getLastUsername()).toBe('Lukas');

    prefs.clearLastUsername();
    expect(prefs.getLastUsername()).toBeNull();
  });

  it('restores an encrypted profile directly using a stored CryptoKey (Remember me) without storing plaintext passwords', async () => {
    const storage = new MemoryStorageAdapter();
    const remembered = new MemoryRememberedSessionStorage();
    const service = new ProfileService(storage, FAST_ITERATIONS);

    const created = await service.createProfile('Clara', 'secret-pw');
    await remembered.save({
      profileId: created.profile.id,
      key: created.key,
    });

    const saved = await remembered.load();
    expect(saved).not.toBeNull();
    expect(saved!.profileId).toBe(created.profile.id);

    // Restore session using the remembered CryptoKey
    const restored = await service.authenticateWithKey(saved!.profileId, saved!.key);
    expect(restored.profile.username).toBe('Clara');
    expect(restored.profile.id).toBe(created.profile.id);

    // Clearing the remembered session prevents subsequent auto-login
    await remembered.clear();
    expect(await remembered.load()).toBeNull();
  });

  it('exports and restores an encrypted profile via raw AES key bytes for Android Keystore biometric unlock', async () => {
    const storage = new MemoryStorageAdapter();
    const service = new ProfileService(storage, FAST_ITERATIONS, true);

    const created = await service.createProfile('Max', 'max-pass');
    const rawKeyBase64 = await service.exportSessionKey(created);
    expect(rawKeyBase64.length).toBeGreaterThan(20);

    const restored = await service.authenticateWithRawKey(created.profile.id, rawKeyBase64);
    expect(restored.profile.username).toBe('Max');
    expect(restored.profile.id).toBe(created.profile.id);
  });
});
