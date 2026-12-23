import { describe, expect, it } from 'vitest';
import {
  InvalidCredentialsError,
  base64ToBytes,
  bytesToBase64,
  createSalt,
  decryptProfileData,
  deriveEncryptionKey,
  encryptProfileData,
  hashUsername,
  normalizeUsername,
} from '../crypto';
import { DEFAULT_PREFERENCES, type UserProfileData } from '../../types/models';

const FAST_ITERATIONS = 1_000;

function sampleProfile(): UserProfileData {
  return {
    schemaVersion: 1,
    id: 'profile-1',
    username: 'MaxMustermann',
    preferences: { ...DEFAULT_PREFERENCES, dailyCalorieLimit: 2350 },
    logs: {
      '2026-11-27': {
        date: '2026-11-27',
        meals: [
          {
            id: 'meal-1',
            name: 'Frühstück',
            createdAt: '2026-11-27T08:00:00.000Z',
            updatedAt: '2026-11-27T08:00:00.000Z',
            portions: [
              {
                id: 'portion-1',
                name: 'Haferflocken',
                unit: '100g',
                amount: 80,
                nutrientsPerUnit: { calories: 370, carbs: 59, proteins: 13.5, fats: 7 },
              },
            ],
          },
        ],
      },
    },
    createdAt: '2026-11-27T07:00:00.000Z',
    updatedAt: '2026-11-27T08:00:00.000Z',
  };
}

describe('crypto service', () => {
  it('normalizes usernames consistently regardless of case or surrounding spaces', () => {
    expect(normalizeUsername('  MaxMustermann  ')).toBe('maxmustermann');
  });

  it('produces deterministic salted username hashes without exposing plaintext', async () => {
    const first = await hashUsername('Anna', undefined, FAST_ITERATIONS);
    const second = await hashUsername('  anna ', first.salt, FAST_ITERATIONS);
    const other = await hashUsername('Berta', first.salt, FAST_ITERATIONS);

    expect(first.hash).toBe(second.hash);
    expect(first.hash).not.toBe(other.hash);
    expect(first.hash.toLowerCase()).not.toContain('anna');
  });

  it('encrypts and decrypts a full user profile with AES-256-GCM and hides all plaintext', async () => {
    const profile = sampleProfile();
    const salt = createSalt();
    const key = await deriveEncryptionKey('s3cr3t-pass', salt, FAST_ITERATIONS);

    const encrypted = await encryptProfileData(profile, key);

    // Ciphertext must never leak sensitive profile details
    expect(encrypted.ciphertext).not.toContain('MaxMustermann');
    expect(encrypted.ciphertext).not.toContain('Haferflocken');
    expect(encrypted.ciphertext).not.toContain('2350');

    const decrypted = await decryptProfileData(encrypted.ciphertext, encrypted.iv, key);
    expect(decrypted).toEqual(profile);
  });

  it('rotates the IV on every encryption so identical data produces different ciphertexts', async () => {
    const profile = sampleProfile();
    const salt = createSalt();
    const key = await deriveEncryptionKey('s3cr3t-pass', salt, FAST_ITERATIONS);

    const a = await encryptProfileData(profile, key);
    const b = await encryptProfileData(profile, key);

    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
  });

  it('rejects decryption with the wrong password or tampered ciphertext', async () => {
    const profile = sampleProfile();
    const salt = createSalt();
    const rightKey = await deriveEncryptionKey('correct-horse', salt, FAST_ITERATIONS);
    const wrongKey = await deriveEncryptionKey('wrong-horse', salt, FAST_ITERATIONS);

    const encrypted = await encryptProfileData(profile, rightKey);

    await expect(
      decryptProfileData(encrypted.ciphertext, encrypted.iv, wrongKey),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);

    const tampered =
      encrypted.ciphertext.slice(0, -2) + (encrypted.ciphertext.endsWith('AA') ? 'BB' : 'AA');
    await expect(
      decryptProfileData(tampered, encrypted.iv, rightKey),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
  });

  it('converts binary data to Base64 and back across chunk boundaries', () => {
    for (const length of [0, 1, 2, 3, 0x8000 - 1, 0x8000, 0x8000 + 1, 200_003]) {
      const bytes = Uint8Array.from({ length }, (_, index) => (index * 31) % 256);
      const encoded = bytesToBase64(bytes);
      // Compare as strings/booleans: element-wise matchers are slow for large arrays
      expect(encoded === Buffer.from(bytes).toString('base64')).toBe(true);
      expect(Buffer.from(base64ToBytes(encoded)).equals(Buffer.from(bytes))).toBe(true);
    }
  });
});
