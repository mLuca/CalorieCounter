import { describe, expect, it, vi } from 'vitest';
import type { UserProfileData } from '../../types/models';
import {
  BackupFormatError,
  MAX_BACKUP_BYTES,
  backupFileName,
  createBackup,
  minBackupIterations,
  openBackup,
  readBackupFile,
} from '../backup';
import { InvalidCredentialsError, deriveEncryptionKey, encryptProfileData } from '../crypto';
import { parseProfileData } from '../profileSchema';
import { ProfileService } from '../profileService';
import { MemoryStorageAdapter } from '../storage/StorageAdapter';

const ITERATIONS = 1_000;

const asFile = (text: string, size = text.length) => ({ size, text: vi.fn(async () => text) });
const read = (text: string) => readBackupFile(asFile(text), ITERATIONS);

async function createSession() {
  const service = new ProfileService(new MemoryStorageAdapter(), ITERATIONS);
  return service.createProfile('Anna', 'pass1234');
}

/** A backup whose encrypted part contains any data, as another app version might write it */
async function backupOf(data: unknown): Promise<string> {
  const session = await createSession();
  const file = JSON.parse(await createBackup(session, '1.1.0'));
  const key = await deriveEncryptionKey('pass1234', file.kdf.salt, ITERATIONS);
  const { iv, ciphertext } = await encryptProfileData(data as UserProfileData, key);
  return JSON.stringify({ ...file, cipher: { ...file.cipher, iv }, ciphertext });
}

/** Exactly the fields of a profile written by version 1.0.0 */
const oldProfile = {
  schemaVersion: 1,
  id: 'old-id',
  username: 'Anna',
  preferences: { dailyCalorieLimit: 1800, language: 'en', theme: 'dark', soundEnabled: false },
  logs: {
    '2026-11-01': {
      date: '2026-11-01',
      meals: [
        {
          id: 'm',
          name: 'Lunch',
          portions: [
            {
              id: 'p',
              name: 'Bread',
              unit: '100g',
              amount: 50,
              nutrientsPerUnit: { calories: 250, carbs: 49, proteins: 9, fats: 3 },
            },
          ],
          createdAt: '2026-11-01T10:00:00.000Z',
          updatedAt: '2026-11-01T10:00:00.000Z',
        },
      ],
    },
  },
  createdAt: '2026-11-01T09:00:00.000Z',
  updatedAt: '2026-11-01T10:00:00.000Z',
};

describe('backup files', () => {
  it('restore the complete profile and reveal nothing that identifies the user', async () => {
    const session = await createSession();
    session.profile.logs = oldProfile.logs as UserProfileData['logs'];
    const text = await createBackup(session, '1.1.0');

    expect(text).not.toContain('Anna');
    expect(text).not.toContain(session.profile.id);
    expect(text).not.toContain(session.envelopeMeta.usernameHash);
    expect(text).not.toContain('Bread');

    const opened = await openBackup(await read(text), 'pass1234');
    expect(opened).toEqual({ ...session.profile, foodCache: opened.foodCache });
  });

  it('reject a wrong password and damaged data', async () => {
    const text = await createBackup(await createSession(), '1.1.0');
    await expect(openBackup(await read(text), 'wrong')).rejects.toThrow(InvalidCredentialsError);

    const damaged = JSON.parse(text);
    damaged.ciphertext = `AAAA${damaged.ciphertext.slice(4)}`;
    await expect(openBackup(await read(JSON.stringify(damaged)), 'pass1234')).rejects.toThrow(
      InvalidCredentialsError,
    );
    damaged.ciphertext = '%%%';
    await expect(openBackup(await read(JSON.stringify(damaged)), 'pass1234')).rejects.toThrow(
      InvalidCredentialsError,
    );
  });

  it.each([
    ['no JSON', 'hello'],
    ['cut off', '{"format":"calorie-counter-backup","ver'],
    ['other JSON', '{"name":"x"}'],
    ['a JSON value', 'null'],
    ['missing parts', '{"format":"calorie-counter-backup","version":1}'],
  ])('are refused if the file is %s', async (_label, text) => {
    await expect(read(text)).rejects.toMatchObject({ reason: 'notABackup' });
  });

  it('from a newer app version are recognised, whether the file or the profile is newer', async () => {
    const file = JSON.parse(await createBackup(await createSession(), '9.0.0'));
    await expect(
      read(JSON.stringify({ format: file.format, version: 2, changed: true })),
    ).rejects.toMatchObject({ reason: 'tooNew' });

    const newerProfile = await read(await backupOf({ ...oldProfile, schemaVersion: 2 }));
    await expect(openBackup(newerProfile, 'pass1234')).rejects.toMatchObject({ reason: 'tooNew' });
  });

  it('that are too large are refused without being read', async () => {
    const file = asFile('', MAX_BACKUP_BYTES + 1);
    await expect(readBackupFile(file)).rejects.toMatchObject({ reason: 'tooLarge' });
    expect(file.text).not.toHaveBeenCalled();
  });

  it('must use a key derivation cost the app could have written', async () => {
    const file = JSON.parse(await createBackup(await createSession(), '1.1.0'));
    const withIterations = (iterations: number) =>
      asFile(JSON.stringify({ ...file, kdf: { ...file.kdf, iterations } }));

    await expect(readBackupFile(withIterations(1e9))).rejects.toThrow(BackupFormatError);
    await expect(readBackupFile(withIterations(99_999))).rejects.toThrow(BackupFormatError);
    await expect(readBackupFile(withIterations(150_000))).resolves.toBeDefined();
    // Tests may lower the limit, but the real configuration must not
    expect(minBackupIterations()).toBe(100_000);
    expect(minBackupIterations(600_000)).toBe(100_000);
  });

  it('from version 1.0.0 are accepted and get a food cache', async () => {
    const opened = await openBackup(await read(await backupOf(oldProfile)), 'pass1234');
    expect(opened).toMatchObject(oldProfile);
    expect(opened.foodCache?.map((food) => food.name)).toEqual(['Bread']);
  });

  it('with a valid password but no profile inside are refused', async () => {
    const withoutLogs = { ...oldProfile, logs: undefined };
    const file = await read(await backupOf(withoutLogs));
    await expect(openBackup(file, 'pass1234')).rejects.toMatchObject({ reason: 'notABackup' });
  });

  it('larger than ten megabytes can be read', async () => {
    const session = await createSession();
    session.profile.logs = structuredClone(oldProfile.logs) as UserProfileData['logs'];
    const day = session.profile.logs['2026-11-01'];
    const portion = { ...day.meals[0].portions[0], name: 'x'.repeat(10_000) };
    day.meals[0].portions = Array.from({ length: 800 }, () => portion);

    const text = await createBackup(session, '1.1.0');
    expect(text.length).toBeGreaterThan(10_000_000);
    const opened = await openBackup(await read(text), 'pass1234');
    expect(opened.logs['2026-11-01'].meals[0].portions).toHaveLength(800);
  });

  it('are named after the local day', () => {
    expect(backupFileName('2026-12-23')).toBe('calorie-counter-backup-2026-12-23.json');
  });
});

describe('profile check', () => {
  it('counts numbers JSON could not store as 0, and keeps fields it does not know', () => {
    const profile = JSON.parse(JSON.stringify(oldProfile));
    const portion = profile.logs['2026-11-01'].meals[0].portions[0];
    portion.nutrientsPerUnit.fats = null;
    portion.addedLater = 'kept';

    const parsed = parseProfileData(profile)?.logs['2026-11-01'].meals[0].portions[0];
    expect(parsed?.nutrientsPerUnit.fats).toBe(0);
    expect(parsed).toHaveProperty('addedLater', 'kept');
  });

  it('treats negative amounts like the rest of the app', () => {
    const profile = JSON.parse(JSON.stringify(oldProfile));
    const portion = profile.logs['2026-11-01'].meals[0].portions[0];
    portion.amount = -50;
    portion.nutrientsPerUnit.carbs = -1;
    portion.dbNutrientsPer100g = { calories: 0, carbs: -1 };

    const parsed = parseProfileData(profile)?.logs['2026-11-01'].meals[0].portions[0];
    expect(parsed?.amount).toBe(0);
    expect(parsed?.nutrientsPerUnit).toEqual({ calories: 250, carbs: 0, proteins: 9, fats: 3 });
    // Database values distinguish between zero and unknown
    expect(parsed?.dbNutrientsPer100g?.calories).toBe(0);
    expect(parsed?.dbNutrientsPer100g?.carbs).toBeUndefined();
  });

  it.each([
    [5, 100],
    [100, 100],
    [1800.4, 1800],
    [20000, 20000],
    [999999, 20000],
    [-5, 2000],
  ])('turns a calorie limit of %d into %d', (dailyCalorieLimit, expected) => {
    const preferences = { ...oldProfile.preferences, dailyCalorieLimit };
    const parsed = parseProfileData({ ...oldProfile, preferences });
    expect(parsed?.preferences.dailyCalorieLimit).toBe(expected);
  });

  it('removes spaces around the username', () => {
    expect(parseProfileData({ ...oldProfile, username: ' Anna ' })?.username).toBe('Anna');
  });

  it('replaces damaged settings instead of refusing the meals', () => {
    const parsed = parseProfileData({ ...oldProfile, preferences: { theme: 'pink' } });
    expect(parsed?.preferences).toEqual({
      dailyCalorieLimit: 2000,
      language: 'de',
      theme: 'system',
      soundEnabled: true,
    });
  });

  it.each([
    [undefined, undefined],
    [15, 15],
    [7, 0],
    ['15', 0],
  ])('turns an automatic lock of %s into %s minutes', (autoLockMinutes, expected) => {
    const preferences = { ...oldProfile.preferences, autoLockMinutes };
    const parsed = parseProfileData({ ...oldProfile, preferences });
    expect(parsed?.preferences.autoLockMinutes).toBe(expected);
  });

  it.each([
    ['a day that is no date', { logs: { yesterday: { date: 'yesterday', meals: [] } } }],
    ['a meal without foods', { logs: { '2026-11-01': { date: '2026-11-01', meals: [{}] } } }],
    ['no username', { username: '' }],
    ['a blank username', { username: '   ' }],
    ['a username that is too short', { username: ' a ' }],
  ])('refuses %s', (_label, change) => {
    expect(parseProfileData({ ...oldProfile, ...change })).toBeNull();
  });
});
