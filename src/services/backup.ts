import { z } from 'zod';
import type { UserProfileData } from '../types/models';
import {
  DEFAULT_PBKDF2_ITERATIONS,
  decryptProfileData,
  deriveEncryptionKey,
  encryptProfileData,
} from './crypto';
import { getEffectiveFoodCache } from './foodCache';
import { parseProfileData } from './profileSchema';
import type { UnlockedSession } from './profileService';

/**
 * Backup files: a JSON envelope around the profile, encrypted with the profile's own key.
 * Everything that identifies the user (name, name hash, profile ID) is only inside the
 * encrypted part.
 */
const BACKUP_FORMAT = 'calorie-counter-backup';
const BACKUP_VERSION = 1;
const PROFILE_SCHEMA_VERSION = 1;

/** Far above a realistic history of many years, but small enough to be read into memory */
export const MAX_BACKUP_BYTES = 100 * 1024 * 1024;

/**
 * Key derivation cost accepted in a file. A higher number in a damaged or manipulated file
 * could block the app for minutes; the app has never written a lower one.
 */
const MIN_BACKUP_ITERATIONS = 100_000;
const MAX_BACKUP_ITERATIONS = 2_000_000;

const backupFileSchema = z.object({
  format: z.literal(BACKUP_FORMAT),
  version: z.literal(BACKUP_VERSION),
  appVersion: z.string(),
  createdAt: z.iso.datetime(),
  kdf: z.object({
    name: z.literal('PBKDF2-SHA256'),
    salt: z.base64().min(1),
    iterations: z.number().int().max(MAX_BACKUP_ITERATIONS),
  }),
  cipher: z.object({ name: z.literal('AES-256-GCM'), iv: z.base64().min(1) }),
  // Not checked as base64 here: a pattern match on many megabytes can exceed the engine's
  // limits, and decryption reports invalid characters anyway
  ciphertext: z.string().min(1),
});

export type BackupFile = z.infer<typeof backupFileSchema>;

export type BackupErrorReason = 'tooLarge' | 'notABackup' | 'tooNew';

export class BackupFormatError extends Error {
  readonly reason: BackupErrorReason;

  constructor(reason: BackupErrorReason) {
    super(`Backup cannot be used: ${reason}`);
    this.name = 'BackupFormatError';
    this.reason = reason;
  }
}

/** Contains the local day, so it matches the calendar even late in the evening */
export function backupFileName(dateKey: string): string {
  return `calorie-counter-backup-${dateKey}.json`;
}

/**
 * Creates the contents of a backup file from the profile in memory, so it also covers changes
 * that could not be saved. The result is opened again before it is returned: a backup that
 * cannot be restored would only be noticed when it is too late.
 */
export async function createBackup(
  session: UnlockedSession,
  appVersion: string,
): Promise<string> {
  const { iv, ciphertext } = await encryptProfileData(session.profile, session.key);
  const restored = await decryptProfileData(ciphertext, iv, session.key);
  if (!parseProfileData(restored)) throw new Error('The profile cannot be backed up');

  const file: BackupFile = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    appVersion,
    createdAt: new Date().toISOString(),
    kdf: {
      name: 'PBKDF2-SHA256',
      salt: session.envelopeMeta.keySalt,
      iterations: session.envelopeMeta.iterations,
    },
    cipher: { name: 'AES-256-GCM', iv },
    ciphertext,
  };
  return JSON.stringify(file);
}

/**
 * Reads a chosen file and checks everything that is possible without the password.
 * `minIterations` is only lowered by tests, which use cheap keys.
 */
export async function readBackupFile(
  file: Pick<File, 'size' | 'text'>,
  minIterations = MIN_BACKUP_ITERATIONS,
): Promise<BackupFile> {
  // Must come first: reading a huge file could already crash the app
  if (file.size > MAX_BACKUP_BYTES) throw new BackupFormatError('tooLarge');
  const text = await file.text();

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new BackupFormatError('notABackup');
  }

  const header = z.object({ format: z.literal(BACKUP_FORMAT), version: z.number() }).safeParse(data);
  if (!header.success) throw new BackupFormatError('notABackup');
  if (header.data.version > BACKUP_VERSION) throw new BackupFormatError('tooNew');

  const parsed = backupFileSchema.safeParse(data);
  if (!parsed.success || parsed.data.kdf.iterations < minIterations) {
    throw new BackupFormatError('notABackup');
  }
  return parsed.data;
}

/** Accepts the cheap keys of tests without lowering the limit in the real app. */
export function minBackupIterations(currentIterations = DEFAULT_PBKDF2_ITERATIONS): number {
  return Math.min(currentIterations, MIN_BACKUP_ITERATIONS);
}

/**
 * Decrypts and checks a backup. Throws `InvalidCredentialsError` for a wrong password or
 * damaged data (encryption cannot tell them apart).
 */
export async function openBackup(file: BackupFile, password: string): Promise<UserProfileData> {
  const key = await deriveEncryptionKey(password, file.kdf.salt, file.kdf.iterations);
  const data: unknown = await decryptProfileData(file.ciphertext, file.cipher.iv, key);

  const version = z.object({ schemaVersion: z.number() }).safeParse(data);
  if (version.success && version.data.schemaVersion > PROFILE_SCHEMA_VERSION) {
    throw new BackupFormatError('tooNew');
  }
  const profile = parseProfileData(data);
  if (!profile) throw new BackupFormatError('notABackup');
  return { ...profile, foodCache: getEffectiveFoodCache(profile) };
}
