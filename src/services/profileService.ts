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
  exportEncryptionKey,
  generateId,
  hashUsername,
  importEncryptionKey,
} from './crypto';
import { getEffectiveFoodCache } from './foodCache';
import { StaleSessionError, type StorageAdapter } from './storage/StorageAdapter';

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

export const MIN_USERNAME_LENGTH = 2;
const MIN_PASSWORD_LENGTH = 4;

/** Returns the trimmed username, or throws `ValidationError` if it is too short. */
export function requireValidUsername(rawUsername: string): string {
  const username = rawUsername.trim();
  if (username.length < MIN_USERNAME_LENGTH) throw new ValidationError('USERNAME_TOO_SHORT');
  return username;
}

/** Throws `ValidationError` if a new password is too short. */
export function requireValidPassword(password: string): void {
  if (password.length < MIN_PASSWORD_LENGTH) throw new ValidationError('PASSWORD_TOO_SHORT');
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

/** What has to be decided before a backup can be stored on this device. */
export type RestoreConflict =
  | { kind: 'none' }
  /** The same profile exists. `keySalt` identifies the version the user agreed to replace. */
  | { kind: 'sameProfile'; canReplace: boolean; updatedAt: string; keySalt: string }
  /** Another profile uses the name */
  | { kind: 'nameTaken' };

/**
 * Orchestrates encrypted user profile creation, authentication, user switching,
 * and re-encryption on save using any injected `StorageAdapter`.
 */
export class ProfileService {
  private readonly storage: StorageAdapter;
  private readonly iterations: number;
  private readonly extractableKeys: boolean;

  constructor(
    storage: StorageAdapter,
    iterations = DEFAULT_PBKDF2_ITERATIONS,
    extractableKeys = false,
  ) {
    this.storage = storage;
    this.iterations = iterations;
    this.extractableKeys = extractableKeys;
  }

  async getProfileCount(): Promise<number> {
    return this.storage.countProfiles();
  }

  async hasProfiles(): Promise<boolean> {
    return (await this.storage.countProfiles()) > 0;
  }

  /**
   * Resolves a typed or remembered username to its opaque profile ID without
   * ever storing usernames in plaintext inside the storage adapter.
   */
  async findProfileIdByUsername(rawUsername: string): Promise<string | null> {
    const username = rawUsername.trim();
    if (!username) return null;
    const record = await this.findRecordByUsername(username);
    return record?.id ?? null;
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
    const username = requireValidUsername(rawUsername);
    requireValidPassword(password);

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
      foodCache: [],
      createdAt: now,
      updatedAt: now,
    };

    const { record, session } = await this.sealProfile(profile, password);
    await this.storage.saveProfile(record);
    return session;
  }

  /**
   * Encrypts a profile for a password with fresh salts and the current key derivation cost.
   * Only builds the record; the caller decides how to store it.
   */
  private async sealProfile(
    profile: UserProfileData,
    password: string,
  ): Promise<{ record: EncryptedProfileRecord; session: UnlockedSession }> {
    // Derive username lookup hash and encryption key with independent random salts
    const { hash: usernameHash, salt: usernameSalt } = await hashUsername(
      profile.username,
      undefined,
      this.iterations,
    );
    const keySalt = createSalt();
    const key = await deriveEncryptionKey(
      password,
      keySalt,
      this.iterations,
      this.extractableKeys,
    );
    const { iv, ciphertext } = await encryptProfileData(profile, key);

    const envelopeMeta = {
      id: profile.id,
      usernameSalt,
      usernameHash,
      keySalt,
      iterations: this.iterations,
    };
    return {
      record: { ...envelopeMeta, iv, ciphertext, updatedAt: new Date().toISOString() },
      session: { profile, key, envelopeMeta },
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

    const key = await deriveEncryptionKey(
      password,
      record.keySalt,
      record.iterations,
      this.extractableKeys,
    );
    return this.unlockRecord(record, key);
  }

  /**
   * Restores an encrypted profile directly using a remembered Web Crypto `CryptoKey`
   * (Web "Remember me" mode via IndexedDB structured clone).
   */
  async authenticateWithKey(profileId: string, key: CryptoKey): Promise<UnlockedSession> {
    const record = await this.storage.getProfile(profileId);
    if (!record) {
      throw new InvalidCredentialsError();
    }
    return this.unlockRecord(record, key);
  }

  /**
   * Decrypts a stored profile and brings its food cache up to date once, so pages never have
   * to go through the whole history. The result is stored with the next edit.
   */
  private async unlockRecord(
    record: EncryptedProfileRecord,
    key: CryptoKey,
  ): Promise<UnlockedSession> {
    const profile = await decryptProfileData(record.ciphertext, record.iv, key);
    return {
      profile: { ...profile, foodCache: getEffectiveFoodCache(profile) },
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
   * Exports the active session's AES-256-GCM key as base64 for sealing inside Android Keystore.
   */
  async exportSessionKey(session: UnlockedSession): Promise<string> {
    return exportEncryptionKey(session.key);
  }

  /**
   * Restores an encrypted profile using raw key bytes unlocked from Android Keystore via BiometricPrompt.
   */
  async authenticateWithRawKey(profileId: string, rawKeyBase64: string): Promise<UnlockedSession> {
    let key: CryptoKey;
    try {
      key = await importEncryptionKey(rawKeyBase64, this.extractableKeys);
    } catch {
      throw new InvalidCredentialsError();
    }
    return this.authenticateWithKey(profileId, key);
  }

  /**
   * Checks the password of an open session against the stored profile. Throws
   * `InvalidCredentialsError` if it is wrong, or `StaleSessionError` if the profile was
   * deleted or got another key in the meantime.
   */
  async verifyPassword(session: UnlockedSession, password: string): Promise<void> {
    const record = await this.storage.getProfile(session.envelopeMeta.id);
    if (record?.keySalt !== session.envelopeMeta.keySalt) throw new StaleSessionError();
    const key = await deriveEncryptionKey(password, record.keySalt, record.iterations);
    await decryptProfileData(record.ciphertext, record.iv, key);
  }

  /**
   * Stores the session's profile encrypted for a new password. The stored profile is replaced
   * in a single write, so the old password keeps working if anything fails.
   */
  async changePassword(session: UnlockedSession, newPassword: string): Promise<UnlockedSession> {
    requireValidPassword(newPassword);
    const { record, session: next } = await this.sealProfile(session.profile, newPassword);
    await this.storage.updateProfile(record, session.envelopeMeta.keySalt);
    return next;
  }

  /**
   * Compares an opened backup with the stored profiles. Replacing the same profile requires
   * access to it: either it is the active one, or the backup's password opens it as well.
   */
  async findRestoreConflict(
    backup: UserProfileData,
    password: string,
    activeProfileId: string | null,
  ): Promise<RestoreConflict> {
    const sameName = await this.findRecordByUsername(backup.username);
    if (sameName && sameName.id !== backup.id) return { kind: 'nameTaken' };

    const existing = await this.storage.getProfile(backup.id);
    if (!existing) return { kind: 'none' };
    return {
      kind: 'sameProfile',
      canReplace: existing.id === activeProfileId || (await this.canOpen(existing, password)),
      updatedAt: existing.updatedAt,
      keySalt: existing.keySalt,
    };
  }

  private async canOpen(record: EncryptedProfileRecord, password: string): Promise<boolean> {
    const key = await deriveEncryptionKey(password, record.keySalt, record.iterations);
    try {
      await decryptProfileData(record.ciphertext, record.iv, key);
      return true;
    } catch {
      return false;
    }
  }

  /** Adds a backup as a new profile. With `newUsername` it becomes an independent copy. */
  async restoreAsNew(
    backup: UserProfileData,
    password: string,
    newUsername?: string,
  ): Promise<UnlockedSession> {
    const profile =
      newUsername === undefined
        ? backup
        : { ...backup, id: generateId(), username: requireValidUsername(newUsername) };
    // Checked again, as another tab may have added a profile since the backup was opened
    if (
      (await this.findRecordByUsername(profile.username)) ||
      (await this.storage.getProfile(profile.id))
    ) {
      throw new UsernameTakenError();
    }
    const { record, session } = await this.sealProfile(profile, password);
    await this.storage.saveProfile(record);
    return session;
  }

  /**
   * Replaces the stored version of the same profile. `expectedKeySalt` comes from
   * `findRestoreConflict()`; throws `StaleSessionError` if the profile has changed since.
   */
  async restoreOverExisting(
    backup: UserProfileData,
    password: string,
    expectedKeySalt: string,
  ): Promise<UnlockedSession> {
    const { record, session } = await this.sealProfile(backup, password);
    await this.storage.updateProfile(record, expectedKeySalt);
    return session;
  }

  async deleteProfile(profileId: string): Promise<void> {
    await this.storage.deleteProfile(profileId);
  }

  /**
   * Re-encrypts an updated profile with a fresh IV and saves it to the storage adapter.
   * Throws `StaleSessionError` if the profile was deleted or got another key meanwhile.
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

    await this.storage.updateProfile(record, session.envelopeMeta.keySalt);

    return {
      ...session,
      profile: nextProfile,
    };
  }
}
