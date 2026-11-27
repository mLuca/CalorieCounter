import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { EncryptedProfileRecord } from '../../types/models';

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
  saveProfile(record: EncryptedProfileRecord): Promise<void>;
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
