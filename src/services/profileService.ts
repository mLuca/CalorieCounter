import {
  DEFAULT_PREFERENCES,
  type EncryptedProfileRecord,
  type UserPreferences,
  type UserProfileData,
} from '../types/models';
import {
  DEFAULT_PBKDF2_ITERATIONS,
  InvalidCredentialsError,
  createSalt,
  decryptProfileData,
  deriveEncryptionKey,
  encryptProfileData,
  generateId,
  hashUsername,
} from './crypto';
import type { StorageAdapter } from './storage/StorageAdapter';

export class UsernameTakenError extends Error {
  constructor(message = 'Username already exists') {
    super(message);
    this.name = 'UsernameTakenError';
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

/**
 * In-memory authenticated user session.
 * Holds the decrypted profile alongside the non-extractable AES-256-GCM key and
 * non-sensitive envelope metadata so subsequent edits re-encrypt seamlessly without
 * re-prompting for the user's password.
 */
export interface UnlockedSession {
  profile: UserProfileData;
  key: CryptoKey;
  envelopeMeta: Pick<
    EncryptedProfileRecord,
    'id' | 'usernameSalt' | 'usernameHash' | 'keySalt' | 'iterations'
  >;
}

/**
 * Orchestrates encrypted user profile creation, authentication, user switching,
 * and re-encryption on save using any injected `StorageAdapter`.
 */
export class ProfileService {
  private readonly storage: StorageAdapter;
  private readonly iterations: number;

  constructor(storage: StorageAdapter, iterations = DEFAULT_PBKDF2_ITERATIONS) {
    this.storage = storage;
    this.iterations = iterations;
  }

  async getProfileCount(): Promise<number> {
    return this.storage.countProfiles();
  }

  async hasProfiles(): Promise<boolean> {
    return (await this.storage.countProfiles()) > 0;
  }

  /**
   * Locates an encrypted profile record matching the provided username by recomputing
   * each record's salted PBKDF2 username hash. Never exposes usernames in plaintext.
   */
  private async findRecordByUsername(username: string): Promise<EncryptedProfileRecord | null> {
    const records = await this.storage.listProfiles();
    for (const record of records) {
      const { hash } = await hashUsername(username, record.usernameSalt, record.iterations);
      if (hash === record.usernameHash) {
        return record;
      }
    }
    return null;
  }

  /**
   * Registers a new encrypted user profile and immediately returns an unlocked session.
   */
  async createProfile(
    rawUsername: string,
    password: string,
    initialPreferences?: Partial<UserPreferences>,
  ): Promise<UnlockedSession> {
    const username = rawUsername.trim();
    if (username.length < 2) {
      throw new ValidationError('USERNAME_TOO_SHORT');
    }
    if (password.length < 4) {
      throw new ValidationError('PASSWORD_TOO_SHORT');
    }

    const existing = await this.findRecordByUsername(username);
    if (existing) {
      throw new UsernameTakenError();
    }

    const now = new Date().toISOString();
    const id = generateId();
    const profile: UserProfileData = {
      schemaVersion: 1,
      id,
      username,
      preferences: {
        ...DEFAULT_PREFERENCES,
        ...initialPreferences,
      },
      logs: {},
      createdAt: now,
      updatedAt: now,
    };

    // Derive username lookup hash and encryption key with independent random salts
    const { hash: usernameHash, salt: usernameSalt } = await hashUsername(
      username,
      undefined,
      this.iterations,
    );
    const keySalt = createSalt();
    const key = await deriveEncryptionKey(password, keySalt, this.iterations);
    const { iv, ciphertext } = await encryptProfileData(profile, key);

    const record: EncryptedProfileRecord = {
      id,
      usernameSalt,
      usernameHash,
      keySalt,
      iv,
      iterations: this.iterations,
      ciphertext,
      updatedAt: now,
    };

    await this.storage.saveProfile(record);

    return {
      profile,
      key,
      envelopeMeta: {
        id,
        usernameSalt,
        usernameHash,
        keySalt,
        iterations: this.iterations,
      },
    };
  }

  /**
   * Authenticates an existing user with username + password and decrypts their profile.
   * Used both at app startup and when switching between user profiles.
   */
  async authenticate(rawUsername: string, password: string): Promise<UnlockedSession> {
    const username = rawUsername.trim();
    if (!username || !password) {
      throw new InvalidCredentialsError();
    }

    const record = await this.findRecordByUsername(username);
    if (!record) {
      throw new InvalidCredentialsError();
    }

    const key = await deriveEncryptionKey(password, record.keySalt, record.iterations);
    const profile = await decryptProfileData(record.ciphertext, record.iv, key);

    return {
      profile,
      key,
      envelopeMeta: {
        id: record.id,
        usernameSalt: record.usernameSalt,
        usernameHash: record.usernameHash,
        keySalt: record.keySalt,
        iterations: record.iterations,
      },
    };
  }

  /**
   * Re-encrypts an updated profile with a fresh IV and saves it to the storage adapter.
   */
  async saveSession(
    session: UnlockedSession,
    updatedProfile: UserProfileData,
  ): Promise<UnlockedSession> {
    const now = new Date().toISOString();
    const nextProfile: UserProfileData = {
      ...updatedProfile,
      updatedAt: now,
    };

    const { iv, ciphertext } = await encryptProfileData(nextProfile, session.key);

    const record: EncryptedProfileRecord = {
      ...session.envelopeMeta,
      iv,
      ciphertext,
      updatedAt: now,
    };

    await this.storage.saveProfile(record);

    return {
      ...session,
      profile: nextProfile,
    };
  }
}
