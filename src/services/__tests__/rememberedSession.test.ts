import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { ProfileService } from '../profileService';
import {
  IndexedDbRememberedSessionStorage,
  LocalDevicePrefsStorage,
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

  it('stores the last use of a profile and treats damaged data as unknown', () => {
    const prefs = new LocalDevicePrefsStorage();
    expect(prefs.getLastActivity()).toBeNull();
    prefs.setLastActivity({ profileId: 'p1', at: 1_000 });
    expect(new LocalDevicePrefsStorage().getLastActivity()).toEqual({ profileId: 'p1', at: 1_000 });

    const key = localStorage.key(0)!;
    for (const damaged of ['{', '5', '{"profileId":"p1"}', '{"profileId":"p1","at":"1000"}']) {
      localStorage.setItem(key, damaged);
      expect(prefs.getLastActivity()).toBeNull();
    }
  });

  it.each([
    ['IndexedDB', () => new IndexedDbRememberedSessionStorage()],
    ['memory', () => new MemoryRememberedSessionStorage()],
  ])('only clears the key of the given profile (%s)', async (_label, create) => {
    const remembered = create();
    await remembered.clearFor('p1');
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
    ]);
    await remembered.save({ profileId: 'p1', key });
    await remembered.clearFor('p2');
    expect((await remembered.load())?.profileId).toBe('p1');
    await remembered.clearFor('p1');
    expect(await remembered.load()).toBeNull();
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
