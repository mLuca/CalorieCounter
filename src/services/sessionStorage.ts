import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Language } from '../types/models';

/**
 * Local device-only authentication convenience storage:
 *
 * 1. `DevicePrefsStorage`: stores the last signed-in username and the last used language, so
 *    the login screen can prefill the name, focus the password input and use that language.
 * 2. `RememberedSessionStorage`: stores a structured-cloned, non-extractable Web Crypto
 *    `CryptoKey` inside IndexedDB for Web "Remember me" auto-login without ever persisting
 *    the user's plaintext password.
 */

export interface DevicePrefsStorage {
  getLastUsername(): string | null;
  setLastUsername(username: string): void;
  clearLastUsername(): void;
  getLastLanguage(): Language | null;
  setLastLanguage(language: Language): void;
}

const LAST_USERNAME_KEY = 'calorie_counter_last_username';
const LAST_LANGUAGE_KEY = 'calorie_counter_last_language';

export class LocalDevicePrefsStorage implements DevicePrefsStorage {
  getLastUsername(): string | null {
    try {
      if (typeof localStorage === 'undefined') return null;
      return localStorage.getItem(LAST_USERNAME_KEY);
    } catch {
      return null;
    }
  }

  setLastUsername(username: string): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(LAST_USERNAME_KEY, username);
    } catch {
      // Ignore storage quota/privacy mode errors
    }
  }

  clearLastUsername(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.removeItem(LAST_USERNAME_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  getLastLanguage(): Language | null {
    try {
      if (typeof localStorage === 'undefined') return null;
      const stored = localStorage.getItem(LAST_LANGUAGE_KEY);
      return stored === 'de' || stored === 'en' ? stored : null;
    } catch {
      return null;
    }
  }

  setLastLanguage(language: Language): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(LAST_LANGUAGE_KEY, language);
    } catch {
      // Ignore storage quota/privacy mode errors
    }
  }
}

export class MemoryDevicePrefsStorage implements DevicePrefsStorage {
  private lastUsername: string | null = null;
  private lastLanguage: Language | null = null;

  getLastUsername(): string | null {
    return this.lastUsername;
  }

  setLastUsername(username: string): void {
    this.lastUsername = username;
  }

  clearLastUsername(): void {
    this.lastUsername = null;
  }

  getLastLanguage(): Language | null {
    return this.lastLanguage;
  }

  setLastLanguage(language: Language): void {
    this.lastLanguage = language;
  }
}

export interface RememberedSession {
  profileId: string;
  key: CryptoKey;
}

export interface RememberedSessionStorage {
  load(): Promise<RememberedSession | null>;
  save(session: RememberedSession): Promise<void>;
  clear(): Promise<void>;
}

interface SessionDbSchema extends DBSchema {
  session: {
    key: string;
    value: RememberedSession;
  };
}

const SESSION_DB_NAME = 'calorie-counter-session-db';
const SESSION_DB_VERSION = 1;
const SESSION_STORE_NAME = 'session';
const ACTIVE_SESSION_KEY = 'remembered';

export class IndexedDbRememberedSessionStorage implements RememberedSessionStorage {
  private dbPromise: Promise<IDBPDatabase<SessionDbSchema>> | null = null;

  private getDb(): Promise<IDBPDatabase<SessionDbSchema>> {
    if (!this.dbPromise) {
      this.dbPromise = openDB<SessionDbSchema>(SESSION_DB_NAME, SESSION_DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains(SESSION_STORE_NAME)) {
            db.createObjectStore(SESSION_STORE_NAME);
          }
        },
      });
    }
    return this.dbPromise;
  }

  async load(): Promise<RememberedSession | null> {
    try {
      const db = await this.getDb();
      return (await db.get(SESSION_STORE_NAME, ACTIVE_SESSION_KEY)) ?? null;
    } catch {
      return null;
    }
  }

  async save(session: RememberedSession): Promise<void> {
    const db = await this.getDb();
    await db.put(SESSION_STORE_NAME, session, ACTIVE_SESSION_KEY);
  }

  async clear(): Promise<void> {
    try {
      const db = await this.getDb();
      await db.delete(SESSION_STORE_NAME, ACTIVE_SESSION_KEY);
    } catch {
      // Ignore cleanup errors
    }
  }
}

export class MemoryRememberedSessionStorage implements RememberedSessionStorage {
  private current: RememberedSession | null = null;

  async load(): Promise<RememberedSession | null> {
    return this.current;
  }

  async save(session: RememberedSession): Promise<void> {
    this.current = session;
  }

  async clear(): Promise<void> {
    this.current = null;
  }
}

export function createDefaultDevicePrefsStorage(): DevicePrefsStorage {
  if (typeof localStorage !== 'undefined') {
    return new LocalDevicePrefsStorage();
  }
  return new MemoryDevicePrefsStorage();
}

export function createDefaultRememberedSessionStorage(): RememberedSessionStorage {
  if (typeof indexedDB !== 'undefined') {
    return new IndexedDbRememberedSessionStorage();
  }
  return new MemoryRememberedSessionStorage();
}
