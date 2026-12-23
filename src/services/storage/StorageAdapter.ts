import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { EncryptedProfileRecord } from '../../types/models';

/**
 * The stored profile was deleted or got another encryption key (password change, restored
 * backup) since this session was opened, e.g. in another browser tab. Repeating the write can
 * never succeed; the user has to sign in again.
 */
export class StaleSessionError extends Error {
  constructor(message = 'The stored profile has changed since this session was opened') {
    super(message);
    this.name = 'StaleSessionError';
  }
}

/**
 * Storage abstraction decoupled from UI and domain logic.
 *
 * Currently backed locally by IndexedDB (`IndexedDbStorageAdapter`), while keeping
 * every operation async and operating strictly on encrypted envelopes so swapping
 * in a remote web database (REST API, Supabase, Firebase, etc.) later only requires
 * implementing this interface.
 */
export interface StorageAdapter {
  listProfiles(): Promise<EncryptedProfileRecord[]>;
  getProfile(id: string): Promise<EncryptedProfileRecord | null>;
  /** Stores a profile, replacing any existing one with the same ID */
  saveProfile(record: EncryptedProfileRecord): Promise<void>;
  /**
   * Replaces a stored profile only if it still exists with `expectedKeySalt`; otherwise throws
   * `StaleSessionError`. Check and write must be atomic, so an outdated session can neither
   * bring back a deleted profile nor undo a password change.
   */
  updateProfile(record: EncryptedProfileRecord, expectedKeySalt: string): Promise<void>;
  deleteProfile(id: string): Promise<void>;
  countProfiles(): Promise<number>;
}

interface CalorieCounterDbSchema extends DBSchema {
  profiles: {
    key: string;
    value: EncryptedProfileRecord;
  };
}

const DB_NAME = 'calorie-counter-encrypted-db';
const DB_VERSION = 1;
const STORE_NAME = 'profiles';

/**
 * Browser & Capacitor Android WebView local persistence via IndexedDB (`idb`).
 * Handles large meal histories smoothly without hitting localStorage's 5 MB quota.
 */
export class IndexedDbStorageAdapter implements StorageAdapter {
  private dbPromise: Promise<IDBPDatabase<CalorieCounterDbSchema>> | null = null;

  private getDb(): Promise<IDBPDatabase<CalorieCounterDbSchema>> {
    if (!this.dbPromise) {
      this.dbPromise = openDB<CalorieCounterDbSchema>(DB_NAME, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          }
        },
      });
    }
    return this.dbPromise;
  }

  async listProfiles(): Promise<EncryptedProfileRecord[]> {
    const db = await this.getDb();
    return db.getAll(STORE_NAME);
  }

  async getProfile(id: string): Promise<EncryptedProfileRecord | null> {
    const db = await this.getDb();
    return (await db.get(STORE_NAME, id)) ?? null;
  }

  async saveProfile(record: EncryptedProfileRecord): Promise<void> {
    const db = await this.getDb();
    await db.put(STORE_NAME, record);
  }

  async updateProfile(record: EncryptedProfileRecord, expectedKeySalt: string): Promise<void> {
    const db = await this.getDb();
    // Only await requests of this transaction here: it commits by itself as soon as it is idle
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const current = await tx.store.get(record.id);
    if (current?.keySalt !== expectedKeySalt) {
      await tx.done;
      throw new StaleSessionError();
    }
    await Promise.all([tx.store.put(record), tx.done]);
  }

  async deleteProfile(id: string): Promise<void> {
    const db = await this.getDb();
    await db.delete(STORE_NAME, id);
  }

  async countProfiles(): Promise<number> {
    const db = await this.getDb();
    return db.count(STORE_NAME);
  }
}

/**
 * In-memory implementation of `StorageAdapter` for deterministic unit tests
 * and fallback when IndexedDB is unavailable.
 */
export class MemoryStorageAdapter implements StorageAdapter {
  private readonly store = new Map<string, EncryptedProfileRecord>();

  async listProfiles(): Promise<EncryptedProfileRecord[]> {
    return Array.from(this.store.values()).map((r) => ({ ...r }));
  }

  async getProfile(id: string): Promise<EncryptedProfileRecord | null> {
    const record = this.store.get(id);
    return record ? { ...record } : null;
  }

  async saveProfile(record: EncryptedProfileRecord): Promise<void> {
    this.store.set(record.id, { ...record });
  }

  async updateProfile(record: EncryptedProfileRecord, expectedKeySalt: string): Promise<void> {
    if (this.store.get(record.id)?.keySalt !== expectedKeySalt) throw new StaleSessionError();
    this.store.set(record.id, { ...record });
  }

  async deleteProfile(id: string): Promise<void> {
    this.store.delete(id);
  }

  async countProfiles(): Promise<number> {
    return this.store.size;
  }
}

/**
 * Factory returning the default storage adapter for the current runtime.
 * To migrate to a web database later, replace or configure the adapter returned here.
 */
export function createDefaultStorageAdapter(): StorageAdapter {
  if (typeof indexedDB !== 'undefined') {
    return new IndexedDbStorageAdapter();
  }
  return new MemoryStorageAdapter();
}
