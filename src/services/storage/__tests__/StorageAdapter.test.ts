import { describe, expect, it } from 'vitest';
import type { EncryptedProfileRecord } from '../../../types/models';
import { MemoryStorageAdapter } from '../StorageAdapter';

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

describe('StorageAdapter contract (MemoryStorageAdapter)', () => {
  it('supports save, get, list, count, update, and delete on encrypted records', async () => {
    const adapter = new MemoryStorageAdapter();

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
});
