import { describe, expect, it, vi } from 'vitest';
import { InvalidCredentialsError } from '../crypto';
import { ProfileService, UsernameTakenError, ValidationError } from '../profileService';
import { MemoryStorageAdapter } from '../storage/StorageAdapter';

const FAST_ITERATIONS = 1_000;

describe('ProfileService (encrypted multi-user storage)', () => {
  it('creates encrypted profiles without storing plaintext usernames, passwords, or history', async () => {
    const storage = new MemoryStorageAdapter();
    const service = new ProfileService(storage, FAST_ITERATIONS);

    expect(await service.hasProfiles()).toBe(false);

    const session = await service.createProfile('Lukas', 'geheim123', {
      dailyCalorieLimit: 2400,
    });

    expect(session.profile.username).toBe('Lukas');
    expect(session.profile.preferences.dailyCalorieLimit).toBe(2400);
    expect(await service.getProfileCount()).toBe(1);

    // Inspect raw persisted record in storage adapter
    const rawRecords = await storage.listProfiles();
    expect(rawRecords).toHaveLength(1);
    const serialized = JSON.stringify(rawRecords[0]);
    expect(serialized).not.toContain('Lukas');
    expect(serialized).not.toContain('geheim123');
    expect(serialized).not.toContain('2400');
  });

  it('validates username/password length and prevents duplicate usernames case-insensitively', async () => {
    const storage = new MemoryStorageAdapter();
    const service = new ProfileService(storage, FAST_ITERATIONS);

    await expect(service.createProfile('a', '12345678')).rejects.toBeInstanceOf(ValidationError);
    await expect(service.createProfile('Anna', '1234567')).rejects.toBeInstanceOf(ValidationError);

    await service.createProfile('Anna', 'pass1234');
    await expect(service.createProfile('  anna ', 'otherpass')).rejects.toBeInstanceOf(
      UsernameTakenError,
    );
  });

  it('authenticates users, rejects wrong passwords, and isolates history across users', async () => {
    const storage = new MemoryStorageAdapter();
    const service = new ProfileService(storage, FAST_ITERATIONS);

    const aliceSession = await service.createProfile('Alice', 'alice-pw');
    const bobSession = await service.createProfile('Bob', 'bob-secret');

    // Save distinct history for Alice
    await service.saveSession(aliceSession, {
      ...aliceSession.profile,
      preferences: { ...aliceSession.profile.preferences, dailyCalorieLimit: 1800, language: 'en' },
      logs: {
        '2026-11-27': {
          date: '2026-11-27',
          meals: [
            {
              id: 'm-alice',
              name: 'Alice Salad',
              createdAt: '2026-11-27T12:00:00Z',
              updatedAt: '2026-11-27T12:00:00Z',
              portions: [],
            },
          ],
        },
      },
    });

    // Save distinct history for Bob
    await service.saveSession(bobSession, {
      ...bobSession.profile,
      preferences: { ...bobSession.profile.preferences, dailyCalorieLimit: 2600, theme: 'dark' },
    });

    // Wrong password rejected
    await expect(service.authenticate('Alice', 'bob-secret')).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    );
    await expect(service.authenticate('Unknown', 'alice-pw')).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    );

    // Switching back to Alice restores her exact preferences and meals
    const reloadedAlice = await service.authenticate('alice', 'alice-pw');
    expect(reloadedAlice.profile.preferences.dailyCalorieLimit).toBe(1800);
    expect(reloadedAlice.profile.preferences.language).toBe('en');
    expect(reloadedAlice.profile.logs['2026-11-27'].meals[0].name).toBe('Alice Salad');

    // Switching to Bob restores Bob's own isolated profile
    const reloadedBob = await service.authenticate('Bob', 'bob-secret');
    expect(reloadedBob.profile.preferences.dailyCalorieLimit).toBe(2600);
    expect(reloadedBob.profile.preferences.theme).toBe('dark');
    expect(reloadedBob.profile.logs['2026-11-27']).toBeUndefined();
  });
});

describe('ProfileService key derivation cost', () => {
  const OLD = 1_000;
  const NEW = 2_000;

  /** A profile as an older app version has stored it, without `usernameIterations` */
  async function setUp() {
    const storage = new MemoryStorageAdapter();
    const created = await new ProfileService(storage, OLD).createProfile('Anna', 'pass1234');
    const { id } = created.profile;
    const { usernameIterations: _absent, ...record } = (await storage.getProfile(id))!;
    await storage.saveProfile(record);
    const readRecord = async () => (await storage.getProfile(id))!;
    const { updatedAt } = created.profile;
    return { storage, service: new ProfileService(storage, NEW), id, record, updatedAt, readRecord };
  }

  it('is raised once at sign-in, keeping the name lookup and the date of the last change', async () => {
    const { service, record, updatedAt, readRecord } = await setUp();
    const { session, keyUpgraded } = await service.signIn('anna', 'pass1234');
    expect(keyUpgraded).toBe(true);
    expect(session.envelopeMeta.iterations).toBe(NEW);

    const upgraded = await readRecord();
    expect(upgraded).toMatchObject({
      iterations: NEW,
      usernameIterations: OLD,
      usernameHash: record.usernameHash,
      updatedAt,
    });
    expect(upgraded.keySalt).not.toBe(record.keySalt);

    expect((await service.signIn('Anna', 'pass1234')).keyUpgraded).toBe(false);
    expect((await readRecord()).keySalt).toBe(upgraded.keySalt);
    await expect(service.signIn('Anna', 'wrong')).rejects.toBeInstanceOf(InvalidCredentialsError);
  });

  it('keeps the name lookup when a password change raises the cost', async () => {
    const { service } = await setUp();
    const session = await service.authenticate('Anna', 'pass1234');
    await service.saveWithKey(session, await service.createPasswordKey('new-password'));
    await expect(service.authenticate('Anna', 'new-password')).resolves.toBeDefined();
  });

  it('keeps what another tab saves during the upgrade', async () => {
    const { storage, service, id } = await setUp();
    const update = storage.updateProfile.bind(storage);
    vi.spyOn(storage, 'updateProfile').mockImplementationOnce(async (record, expected) => {
      const other = await service.authenticate('Anna', 'pass1234');
      const preferences = { ...other.profile.preferences, dailyCalorieLimit: 1234 };
      await service.saveSession(other, { ...other.profile, preferences });
      return update(record, expected);
    });
    const { session, keyUpgraded } = await service.signIn('Anna', 'pass1234');
    expect(keyUpgraded).toBe(true);
    expect(session.profile.preferences.dailyCalorieLimit).toBe(1234);
    expect((await storage.getProfile(id))?.iterations).toBe(NEW);
  });

  it('uses the key of another tab that upgrades at the same time', async () => {
    const { service } = await setUp();
    const results = await Promise.all([
      service.signIn('Anna', 'pass1234'),
      service.signIn('Anna', 'pass1234'),
    ]);
    // Both sessions fit the stored version, so either of them can save
    expect(results.filter((result) => result.keyUpgraded)).toHaveLength(1);
    for (const { session } of results) {
      await expect(service.loadNewest(session)).resolves.toBe(session);
    }
  });

  it('finds a name whose cost an older app version has dropped, and stores it again', async () => {
    const { storage, id, readRecord } = await setUp();
    // Name and key have different costs, but the record only tells the one of the key
    const upgraded = new ProfileService(storage, OLD);
    const session = await upgraded.authenticate('Anna', 'pass1234');
    const key = await new ProfileService(storage, NEW).createPasswordKey('pass1234');
    await upgraded.saveWithKey(session, key);
    const { usernameIterations: _dropped, ...record } = await readRecord();
    await storage.saveProfile(record);

    // The usual cost of a name comes first, as the one of the key is much higher
    expect(await lookupCosts(upgraded, 'Anna')).toEqual([OLD]);
    const found = await upgraded.authenticate('Anna', 'pass1234');
    expect(found.profile.id).toBe(id);
    await upgraded.saveSession(found, found.profile);
    expect((await readRecord()).usernameIterations).toBe(OLD);
  });

  it('only tries the stored cost of a name, even if the usual one has changed', async () => {
    const { storage, service, id } = await setUp();
    expect(await lookupCosts(service, 'Berta')).toEqual([NEW, OLD]);
    const session = await service.authenticate('Anna', 'pass1234');
    await service.saveSession(session, session.profile);
    expect((await storage.getProfile(id))?.usernameIterations).toBe(OLD);
    expect(await lookupCosts(service, 'Berta')).toEqual([OLD]);
  });

  /** The iteration counts used to look for a name, in order */
  async function lookupCosts(service: ProfileService, username: string): Promise<number[]> {
    const derive = vi.spyOn(crypto.subtle, 'deriveBits');
    try {
      await service.findProfileIdByUsername(username);
      return derive.mock.calls.map(([algorithm]) => (algorithm as Pbkdf2Params).iterations);
    } finally {
      derive.mockRestore();
    }
  }
});
