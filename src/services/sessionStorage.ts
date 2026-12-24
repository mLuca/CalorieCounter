import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Language } from '../types/models';

/**
 * Local device-only authentication convenience storage:
 *
 * 1. `DevicePrefsStorage`: stores the last signed-in username and the last used language, so
 *    the login screen can prefill the name, focus the password input and use that language.
 *    Also stores when a profile was last used, for the automatic lock.
 * 2. `RememberedSessionStorage`: stores a structured-cloned, non-extractable Web Crypto
 *    `CryptoKey` inside IndexedDB for Web "Remember me" auto-login without ever persisting
 *    the user's plaintext password.
 */

/** Belongs to one profile, so using another one cannot keep it unlocked */
export interface LastActivity {
  profileId: string;
  /** Milliseconds since 1970 */
  at: number;
}

export interface DevicePrefsStorage {
  getLastUsername(): string | null;
  setLastUsername(username: string): void;
  clearLastUsername(): void;
  getLastLanguage(): Language | null;
  setLastLanguage(language: Language): void;
  /** Shared by all tabs. `null` if unknown or damaged. */
  getLastActivity(): LastActivity | null;
  setLastActivity(activity: LastActivity): void;
}

const LAST_USERNAME_KEY = 'calorie_counter_last_username';
const LAST_LANGUAGE_KEY = 'calorie_counter_last_language';
const LAST_ACTIVITY_KEY = 'calorie_counter_last_activity';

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

  getLastActivity(): LastActivity | null {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(LAST_ACTIVITY_KEY) ?? 'null');
      const activity = stored as Partial<LastActivity> | null;
      return typeof activity?.profileId === 'string' && typeof activity.at === 'number'
        ? { profileId: activity.profileId, at: activity.at }
        : null;
    } catch {
      return null;
    }
  }

  setLastActivity(activity: LastActivity): void {
    try {
      localStorage.setItem(LAST_ACTIVITY_KEY, JSON.stringify(activity));
    } catch {
      // Without it, the next start asks for the password
    }
  }
}

export class MemoryDevicePrefsStorage implements DevicePrefsStorage {
  private lastUsername: string | null = null;
  private lastLanguage: Language | null = null;
  private lastActivity: LastActivity | null = null;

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

  getLastActivity(): LastActivity | null {
    return this.lastActivity;
  }

  setLastActivity(activity: LastActivity): void {
    this.lastActivity = activity;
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
  /** Only clears the key of this profile. Another tab may have remembered a different one. */
  clearFor(profileId: string): Promise<void>;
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

  async clearFor(profileId: string): Promise<void> {
    try {
      const db = await this.getDb();
      // One transaction, so a key another tab stores meanwhile is not deleted unseen
      const tx = db.transaction(SESSION_STORE_NAME, 'readwrite');
      const current = await tx.store.get(ACTIVE_SESSION_KEY);
      if (current?.profileId === profileId) await tx.store.delete(ACTIVE_SESSION_KEY);
      await tx.done;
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

  async clearFor(profileId: string): Promise<void> {
    if (this.current?.profileId === profileId) this.current = null;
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
