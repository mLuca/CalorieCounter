import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../i18n';
import { MockAppNavigationService } from '../../services/appNavigationService';
import { MockBiometricService } from '../../services/biometricService';
import { ProfileService } from '../../services/profileService';
import {
  MemoryDevicePrefsStorage,
  MemoryRememberedSessionStorage,
} from '../../services/sessionStorage';
import { MemoryStorageAdapter } from '../../services/storage/StorageAdapter';
import { AppProvider, useApp, type AppContextValue, type OpenedBackup } from '../AppContext';

/*
 * Opening and closing a session also decides about several sign-in flags. A forgotten one offers
 * biometrics to the wrong profile, or asks for a fingerprint right after signing out. Every way
 * in and out is therefore started here with all flags set, and has to change them together.
 */

const ITERATIONS = 1_000;
const PASSWORD = 'pass1234';

/** The state pages get to see */
interface Flags {
  user: string | null;
  setupOffer: AppContextValue['pendingBiometricSetup'];
  biometrics: boolean;
  autoPrompt: boolean;
}

async function start({ available = true } = {}) {
  const storage = new MemoryStorageAdapter();
  const devicePrefs = new MemoryDevicePrefsStorage();
  const biometrics = new MockBiometricService({ available });
  let app!: AppContextValue;
  let seen: Flags[] = [];
  const flags = (): Flags => ({
    user: app.profile?.username ?? null,
    setupOffer: app.pendingBiometricSetup,
    biometrics: app.biometricEnabledForCurrentUser,
    autoPrompt: app.shouldAutoPromptBiometric,
  });
  function Capture() {
    app = useApp();
    seen.push(flags());
    return null;
  }
  render(
    <AppProvider
      storageAdapter={storage}
      devicePrefsStorage={devicePrefs}
      rememberedSessionStorage={new MemoryRememberedSessionStorage()}
      biometricService={biometrics}
      appNavigationService={new MockAppNavigationService()}
      pbkdf2Iterations={ITERATIONS}
    >
      <Capture />
    </AppProvider>,
  );
  await waitFor(() => expect(app.isInitializing).toBe(false));

  const call = (action: () => Promise<unknown>) => act(async () => void (await action()));
  return {
    app: () => app,
    flags,
    call,
    storage,
    devicePrefs,
    biometrics,
    /** Creates a profile with biometrics switched on, while they are still being offered */
    openWithAllFlags: async (username: string) => {
      await call(() => app.createProfile(username, PASSWORD));
      await call(() => app.enableBiometricsForCurrentUser());
      expect(flags()).toMatchObject({ user: username, setupOffer: 'newProfile', biometrics: true });
      return app.profile!.id;
    },
    /** Expects the action to lead to `after` in one step, and to drop the drafts */
    expectTransition: async (action: () => Promise<unknown>, after: Flags) => {
      const before = flags();
      app.setDraftMealName('meal', 'Draft');
      seen = [];
      await call(action);
      await waitFor(() => expect(flags()).toEqual(after));
      const states = [before, ...seen].map((state) => JSON.stringify(state));
      expect([...new Set(states)]).toEqual([before, after].map((state) => JSON.stringify(state)));
      expect(app.getDraftMealName('meal')).toBeUndefined();
    },
    expectUnchanged: async (action: () => Promise<unknown>) => {
      const before = flags();
      app.setDraftMealName('meal', 'Draft');
      await call(action);
      expect(flags()).toEqual(before);
      expect(app.getDraftMealName('meal')).toBe('Draft');
    },
  };
}

afterEach(() => void vi.restoreAllMocks());

describe('opening a session', () => {
  it('offers biometrics to a new profile, whatever the previous one had chosen', async () => {
    const page = await start();
    await page.openWithAllFlags('Anna');
    await page.expectTransition(() => page.app().createProfile('Ben', PASSWORD), {
      user: 'Ben',
      setupOffer: 'newProfile',
      biometrics: false,
      autoPrompt: true,
    });
    expect(page.app().lastUsername).toBe('Ben');
    expect(page.devicePrefs.getLastUsername()).toBe('Ben');
  });

  it('offers nothing if the device has no biometrics', async () => {
    const page = await start({ available: false });
    await page.expectTransition(() => page.app().createProfile('Ben', PASSWORD), {
      user: 'Ben',
      setupOffer: null,
      biometrics: false,
      autoPrompt: true,
    });
  });

  it.each([
    ['with biometrics', true],
    ['without biometrics', false],
  ])('signs in to a profile %s', async (_name, enrolled) => {
    const page = await start();
    await page.call(() => page.app().createProfile('Ben', PASSWORD));
    if (enrolled) await page.call(() => page.app().enableBiometricsForCurrentUser());
    await page.openWithAllFlags('Anna');
    await page.expectTransition(() => page.app().login('Ben', PASSWORD), {
      user: 'Ben',
      setupOffer: null,
      biometrics: enrolled,
      autoPrompt: true,
    });
    expect(page.app().lastUsername).toBe('Ben');
    expect(page.devicePrefs.getLastUsername()).toBe('Ben');
  });

  it('signs in with biometrics', async () => {
    const page = await start();
    const ben = await page.openWithAllFlags('Ben');
    await page.call(() => page.app().createProfile('Anna', PASSWORD));
    await page.expectTransition(() => page.app().loginWithBiometrics(ben), {
      user: 'Ben',
      setupOffer: null,
      biometrics: true,
      autoPrompt: true,
    });
    expect(page.app().lastUsername).toBe('Ben');
    expect(page.devicePrefs.getLastUsername()).toBe('Ben');
  });

  it('signs in to a restored backup without biometrics', async () => {
    const page = await start();
    await page.openWithAllFlags('Anna');
    const backup: OpenedBackup = {
      profile: page.app().profile!,
      password: PASSWORD,
      conflict: { kind: 'none' },
    };
    await page.expectTransition(
      () => page.app().restoreBackup(backup, { mode: 'copy', username: 'Copy' }),
      { user: 'Copy', setupOffer: null, biometrics: false, autoPrompt: true },
    );
    expect(page.app().lastUsername).toBe('Copy');
    expect(page.devicePrefs.getLastUsername()).toBe('Copy');
  });
});

describe('closing a session', () => {
  it('does not ask for biometrics again after signing out', async () => {
    const page = await start();
    await page.openWithAllFlags('Anna');
    await page.expectTransition(() => page.app().logout(), {
      user: null,
      setupOffer: null,
      biometrics: false,
      autoPrompt: false,
    });
    expect(page.app().lastUsername).toBe('Anna');
  });

  it('asks for biometrics at once after locking, even if the user had signed out before', async () => {
    const page = await start();
    await page.call(() => page.app().createProfile('Ben', PASSWORD));
    await page.call(() => page.app().logout());
    await page.openWithAllFlags('Anna');
    await page.call(() => page.app().updatePreferences({ autoLockMinutes: 5 }));
    expect(page.flags().autoPrompt).toBe(false);

    const later = Date.now() + 6 * 60_000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    await page.expectTransition(async () => void window.dispatchEvent(new Event('focus')), {
      user: null,
      setupOffer: null,
      biometrics: false,
      autoPrompt: true,
    });
    expect(page.app().lastUsername).toBe('Anna');
  });

  it('leaves an outdated session, and learns the newest username of the device', async () => {
    const page = await start();
    await page.openWithAllFlags('Anna');
    // Another tab changes the password and signs in to a different profile
    const elsewhere = new ProfileService(page.storage, ITERATIONS);
    const session = await elsewhere.authenticate('Anna', PASSWORD);
    await elsewhere.saveWithKey(session, await elsewhere.createPasswordKey('changed-1234'));
    page.devicePrefs.setLastUsername('Ben');
    await page.call(() => page.app().updatePreferences({ soundEnabled: false }));

    const signIn = await screen.findByRole('button', { name: 'Zur Anmeldung' });
    await page.expectTransition(async () => void fireEvent.click(signIn), {
      user: null,
      setupOffer: null,
      biometrics: false,
      autoPrompt: false,
    });
    expect(page.app().lastUsername).toBe('Ben');

    // The next session is not outdated anymore, so the dialog must not come back
    await page.call(() => page.app().login('Anna', 'changed-1234'));
    expect(page.flags().user).toBe('Anna');
    expect(screen.queryByRole('button', { name: 'Zur Anmeldung' })).not.toBeInTheDocument();
  });

  it('forgets everything about a deleted profile', async () => {
    const page = await start();
    await page.openWithAllFlags('Anna');
    await page.expectTransition(() => page.app().deleteProfile(PASSWORD), {
      user: null,
      setupOffer: null,
      biometrics: false,
      autoPrompt: false,
    });
    expect(page.app().lastUsername).toBeNull();
    expect(page.devicePrefs.getLastUsername()).toBeNull();
    expect(page.app().profileCount).toBe(0);
  });
});

describe('an open session', () => {
  it('follows what the user decides about biometrics', async () => {
    const page = await start();
    await page.call(() => page.app().createProfile('Anna', PASSWORD));
    await page.call(() => page.app().completeBiometricSetup(true));
    expect(page.flags()).toMatchObject({ setupOffer: null, biometrics: true });

    await page.call(() => page.app().disableBiometricsForCurrentUser());
    expect(page.flags().biometrics).toBe(false);

    // The enrollment holds the old key, so a new password switches biometrics off
    await page.call(() => page.app().enableBiometricsForCurrentUser());
    await page.call(() => page.app().changePassword(PASSWORD, 'changed-1234'));
    expect(page.flags()).toMatchObject({ user: 'Anna', biometrics: false });
  });
});

describe('a failed attempt', () => {
  it('changes nothing', async () => {
    const page = await start();
    const anna = await page.openWithAllFlags('Anna');
    const { app } = page;
    await page.expectUnchanged(() => expect(app().login('Anna', 'wrong-123')).rejects.toThrow());
    await page.expectUnchanged(() =>
      expect(app().createProfile('Anna', PASSWORD)).rejects.toThrow(),
    );
    await page.expectUnchanged(() => expect(app().deleteProfile('wrong-123')).rejects.toThrow());
    page.biometrics.setNextOutcome('cancel');
    await page.expectUnchanged(() => app().loginWithBiometrics(anna));
  });
});
