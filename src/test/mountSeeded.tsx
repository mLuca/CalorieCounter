import type { ReactNode } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '../i18n';
import { AppRoutes } from '../App';
import { AppProvider, type AppProviderProps } from '../context/AppContext';
import { createSalt, deriveEncryptionKey } from '../services/crypto';
import { ProfileService, type UnlockedSession } from '../services/profileService';
import {
  MemoryDevicePrefsStorage,
  MemoryRememberedSessionStorage,
} from '../services/sessionStorage';
import { MemoryStorageAdapter, type ProfileVersion } from '../services/storage/StorageAdapter';
import type {
  CachedFoodItem,
  EncryptedProfileRecord,
  FoodPortion,
  Meal,
  UserProfileData,
} from '../types/models';

export const TODAY = new Date(2026, 10, 29);
export const TODAY_KEY = '2026-11-29';
export const USERNAME = 'Max';
export const PASSWORD = 'pass1234';

const FAST_ITERATIONS = 1_000;

/** In-memory storage whose writes can be counted, delayed or made to fail. */
export class ControllableStorage extends MemoryStorageAdapter {
  failWrites = false;
  failReads = false;
  writeDelayMs = 0;
  writeCount = 0;

  async getProfile(id: string): Promise<EncryptedProfileRecord | null> {
    if (this.failReads) throw new Error('UnknownError');
    return super.getProfile(id);
  }

  private async beforeWrite(): Promise<void> {
    this.writeCount += 1;
    if (this.writeDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.writeDelayMs));
    }
    if (this.failWrites) throw new Error('QuotaExceededError');
  }

  async saveProfile(record: EncryptedProfileRecord): Promise<void> {
    await this.beforeWrite();
    return super.saveProfile(record);
  }

  async updateProfile(record: EncryptedProfileRecord, expected: ProfileVersion): Promise<void> {
    await this.beforeWrite();
    return super.updateProfile(record, expected);
  }

  async deleteProfile(id: string): Promise<void> {
    await this.beforeWrite();
    return super.deleteProfile(id);
  }
}

/** Changes the password like another browser tab would */
export async function changePasswordElsewhere(service: ProfileService, newPassword: string) {
  const session = await service.authenticate(USERNAME, PASSWORD);
  return service.saveWithKey(session, await service.createPasswordKey(newPassword));
}

/** Gives a profile a password that was allowed in an earlier version, e.g. a very short one */
export async function setEarlierPassword(
  service: ProfileService,
  session: UnlockedSession,
  password: string,
) {
  const keySalt = createSalt();
  const key = await deriveEncryptionKey(password, keySalt, FAST_ITERATIONS);
  return service.saveWithKey(session, { key, keySalt, iterations: FAST_ITERATIONS });
}

export function makePortion(id: string, name: string, calories: number): FoodPortion {
  return {
    id,
    name,
    unit: '100g',
    amount: 100,
    nutrientsPerUnit: { calories, carbs: 1, proteins: 1, fats: 1 },
  };
}

export function makeMeal(id: string, name: string, portions: FoodPortion[]): Meal {
  return {
    id,
    name,
    isAutoNamed: false,
    portions,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
  };
}

export function makeCachedFood(name: string, calories: number): CachedFoodItem {
  return {
    key: `manual:${name.toLowerCase()}`,
    name,
    source: 'manual',
    unit: '100g',
    nutrientsPerUnit: { calories, carbs: 1, proteins: 1, fats: 1 },
    updatedAt: '2026-11-20T00:00:00.000Z',
  };
}

export interface MountSeededOptions {
  /** Called right before the app starts, e.g. to make its first reads fail */
  beforeMount?: (storage: ControllableStorage, profileId: string) => unknown;
  profile?: Partial<UserProfileData>;
  path?: string;
  /** Pass `null` to follow the system clock */
  today?: Date | null;
  props?: Partial<AppProviderProps>;
  /** Rendered next to the pages, e.g. to call app functions at a certain moment */
  extra?: ReactNode;
}

/** Mounts the app with a prepared profile that is already signed in. */
export async function mountSeeded({
  profile = {},
  path = `/day/${TODAY_KEY}`,
  today = TODAY,
  props = {},
  beforeMount,
  extra,
}: MountSeededOptions = {}) {
  const storage = new ControllableStorage();
  const service = new ProfileService(storage, FAST_ITERATIONS);
  const created = await service.createProfile(USERNAME, PASSWORD);
  const session = await service.saveSession(created, { ...created.profile, ...profile });
  const devicePrefs = new MemoryDevicePrefsStorage();
  const rememberedSession = new MemoryRememberedSessionStorage();
  await rememberedSession.save({ profileId: session.profile.id, key: session.key });
  storage.writeCount = 0;
  await beforeMount?.(storage, session.profile.id);

  /** Starts the app (again) on the same storage, like opening it in another browser tab */
  const openTab = (tabPath = path) =>
    render(
      <AppProvider
        storageAdapter={storage}
        devicePrefsStorage={devicePrefs}
        rememberedSessionStorage={rememberedSession}
        pbkdf2Iterations={FAST_ITERATIONS}
        todayOverride={today ?? undefined}
        {...props}
      >
        <MemoryRouter initialEntries={[tabPath]}>
          <AppRoutes />
          {extra}
        </MemoryRouter>
      </AppProvider>,
    );
  const view = openTab();

  /** Decrypts what is actually stored, independent of the app's in-memory state */
  const readStored = async () => (await service.authenticate(USERNAME, PASSWORD)).profile;

  return {
    ...view,
    openTab,
    storage,
    service,
    readStored,
    devicePrefs,
    rememberedSession,
    profileId: session.profile.id,
  };
}
