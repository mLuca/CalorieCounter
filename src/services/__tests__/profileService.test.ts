import { describe, expect, it } from 'vitest';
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

    await expect(service.createProfile('a', '1234')).rejects.toBeInstanceOf(ValidationError);
    await expect(service.createProfile('Anna', '123')).rejects.toBeInstanceOf(ValidationError);

    await service.createProfile('Anna', 'pass1234');
    await expect(service.createProfile('  anna ', 'otherpass')).rejects.toBeInstanceOf(
      UsernameTakenError,
    );
  });

  it('authenticates users, rejects wrong passwords, and isolates history across users', async () => {
    const storage = new MemoryStorageAdapter();
    const service = new ProfileService(storage, FAST_ITERATIONS);

    const aliceSession = await service.createProfile('Alice', 'alice-pw');
    const bobSession = await service.createProfile('Bob', 'bob-pw');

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
    await expect(service.authenticate('Alice', 'bob-pw')).rejects.toBeInstanceOf(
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
    const reloadedBob = await service.authenticate('Bob', 'bob-pw');
    expect(reloadedBob.profile.preferences.dailyCalorieLimit).toBe(2600);
    expect(reloadedBob.profile.preferences.theme).toBe('dark');
    expect(reloadedBob.profile.logs['2026-11-27']).toBeUndefined();
  });
});
