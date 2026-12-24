import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { EncryptedProfileRecord } from '../../../types/models';
import {
  IndexedDbStorageAdapter,
  MemoryStorageAdapter,
  RevisionConflictError,
  StaleSessionError,
} from '../StorageAdapter';

function makeRecord(id: string): EncryptedProfileRecord {
  return {
    id,
    usernameSalt: 'c2FsdA==',
    usernameHash: 'aGFzaA==',
    keySalt: 'a2V5c2FsdA==',
    iv: 'aXY=',
    iterations: 1000,
    ciphertext: 'Y2lwaGVydGV4dA==',
    updatedAt: '2026-11-27T12:00:00.000Z',
  };
}

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

describe.each([
  ['MemoryStorageAdapter', MemoryStorageAdapter],
  ['IndexedDbStorageAdapter', IndexedDbStorageAdapter],
])('StorageAdapter contract (%s)', (_name, Adapter) => {
  it('supports save, get, list, count, update, and delete on encrypted records', async () => {
    const adapter = new Adapter();

    expect(await adapter.countProfiles()).toBe(0);
    expect(await adapter.getProfile('p1')).toBeNull();

    const r1 = makeRecord('p1');
    const r2 = makeRecord('p2');
    await adapter.saveProfile(r1);
    await adapter.saveProfile(r2);

    expect(await adapter.countProfiles()).toBe(2);
    expect(await adapter.getProfile('p1')).toEqual(r1);
    expect((await adapter.listProfiles()).map((r) => r.id).sort()).toEqual(['p1', 'p2']);

    // Updating an existing profile overwrites by id
    const r1Updated = { ...r1, ciphertext: 'bmV3Y2lwaGVy', iv: 'bmV3aXY=' };
    await adapter.saveProfile(r1Updated);
    expect(await adapter.countProfiles()).toBe(2);
    expect(await adapter.getProfile('p1')).toEqual(r1Updated);

    // Deleting removes only the specified profile
    await adapter.deleteProfile('p1');
    expect(await adapter.countProfiles()).toBe(1);
    expect(await adapter.getProfile('p1')).toBeNull();
    expect(await adapter.getProfile('p2')).toEqual(r2);
  });

  it('only updates a profile that still exists with the expected key', async () => {
    const adapter = new Adapter();
    const original = makeRecord('p1');
    await adapter.saveProfile(original);

    const newKey = { ...original, keySalt: 'bmV3', iv: 'aXYy', ciphertext: 'bmV3Y2lwaGVy' };
    await adapter.updateProfile(newKey, original);
    expect(await adapter.getProfile('p1')).toEqual(newKey);

    // A session opened before the password change must not write its old version back
    await expect(adapter.updateProfile(original, original)).rejects.toThrow(
      StaleSessionError,
    );
    expect(await adapter.getProfile('p1')).toEqual(newKey);

    // ... nor bring back a deleted profile
    await adapter.deleteProfile('p1');
    await expect(adapter.updateProfile(newKey, newKey)).rejects.toThrow(
      StaleSessionError,
    );
    expect(await adapter.countProfiles()).toBe(0);
  });

  it('lets only one of two saves based on the same version succeed', async () => {
    const adapter = new Adapter();
    const original = makeRecord('p1');
    await adapter.saveProfile(original);
    const [first, second] = ['Zmlyc3Q=', 'c2Vjb25k'].map((iv) => ({ ...original, iv }));

    const results = await Promise.allSettled([
      adapter.updateProfile(first, original),
      adapter.updateProfile(second, original),
    ]);
    expect(results.map((result) => result.status)).toEqual(['fulfilled', 'rejected']);
    expect((results[1] as PromiseRejectedResult).reason).toBeInstanceOf(RevisionConflictError);
    expect(await adapter.getProfile('p1')).toEqual(first);

    await adapter.updateProfile(second, first);
    expect(await adapter.getProfile('p1')).toEqual(second);
  });
});
