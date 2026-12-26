import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useApp, type AppContextValue } from '../../context/AppContext';
import { MockAppNavigationService } from '../../services/appNavigationService';
import { MockBiometricService } from '../../services/biometricService';
import { MemoryDevicePrefsStorage } from '../../services/sessionStorage';
import {
  DEFAULT_PREFERENCES,
  type AutoLockMinutes,
  type UserProfileData,
} from '../../types/models';
import {
  PASSWORD,
  USERNAME,
  mountSeeded,
  type MountSeededOptions,
} from '../../test/mountSeeded';

const MINUTE = 60_000;
const realNow = Date.now.bind(Date);
let clockOffset = 0;
/** Lets time pass without running timers, like a browser or Android does in the background */
const pass = (minutes: number) => {
  clockOffset += minutes * MINUTE;
};
let clock: { mockRestore: () => void };
beforeEach(() => {
  clockOffset = 0;
  clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + clockOffset);
});
afterEach(() => {
  clock.mockRestore();
  vi.useRealTimers();
});

const returnToApp = () => act(async () => void window.dispatchEvent(new Event('focus')));
const withAutoLock = (autoLockMinutes?: AutoLockMinutes): Partial<UserProfileData> => ({
  preferences: { ...DEFAULT_PREFERENCES, autoLockMinutes },
});

async function mount(options: MountSeededOptions = {}) {
  let app: AppContextValue | undefined;
  function Capture() {
    app = useApp();
    return null;
  }
  const devicePrefs = new MemoryDevicePrefsStorage();
  const view = await mountSeeded({
    profile: withAutoLock(5),
    extra: <Capture />,
    ...options,
    beforeMount: (storage, profileId) => {
      devicePrefs.setLastActivity({ profileId, at: Date.now() });
      return options.beforeMount?.(storage, profileId);
    },
    props: { devicePrefsStorage: devicePrefs, ...options.props },
  });
  await waitFor(() => expect(app?.isInitializing).toBe(false));
  // The page can be visible before React has run the effect that records the unlocking. Tests
  // move the clock right away, which would make the profile look unlocked minutes later.
  await act(async () => {});
  return { ...view, devicePrefs, app: () => app! };
}

const expectLocked = async () => {
  expect(await screen.findByRole('button', { name: 'Entsperren' })).toBeInTheDocument();
  expect(screen.queryByTestId('daily-calories-consumed')).not.toBeInTheDocument();
};
const expectOpen = () =>
  expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();

describe('locking automatically', () => {
  it('locks when the user returns too late and forgets the remembered key', async () => {
    const { rememberedSession } = await mount();
    pass(4);
    await returnToApp();
    expectOpen();
    pass(5);
    await returnToApp();
    await expectLocked();
    await waitFor(async () => expect(await rememberedSession.load()).toBeNull());
  });

  it('is off by default', async () => {
    await mount({ profile: withAutoLock(undefined) });
    pass(10_000);
    await returnToApp();
    expectOpen();
  });

  it('locks an open app nobody touches, and starts again with every use', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    await mount();
    const wait = (minutes: number) =>
      act(async () => {
        pass(minutes);
        await vi.advanceTimersByTimeAsync(minutes * MINUTE);
      });
    await wait(4);
    act(() => void window.dispatchEvent(new Event('pointerdown')));
    await wait(4);
    expectOpen();
    await wait(1.1);
    await expectLocked();
  });

  it('does not take the first touch after a long pause for continued use', async () => {
    await mount();
    pass(6);
    await act(async () => void window.dispatchEvent(new Event('pointerdown')));
    await expectLocked();
  });

  it('stays open while the same profile is used in another tab', async () => {
    const { devicePrefs, profileId } = await mount();
    pass(4);
    devicePrefs.setLastActivity({ profileId, at: Date.now() });
    pass(4);
    await returnToApp();
    expectOpen();

    // Using another profile there does not count
    devicePrefs.setLastActivity({ profileId: 'somebody-else', at: Date.now() });
    pass(2);
    await returnToApp();
    await expectLocked();
  });

  it('never drops changes: with failing storage it only locks once they are saved', async () => {
    const { storage, app, readStored } = await mount();
    storage.failWrites = true;
    await act(async () => void (await app().updatePreferences({ dailyCalorieLimit: 1234 })));
    storage.writeCount = 0;
    pass(6);
    await returnToApp();
    await waitFor(() => expect(storage.writeCount).toBe(1));
    await waitFor(expectOpen);
    expect(screen.getByTestId('save-error-banner')).toBeInTheDocument();

    // Using it does not repeat the attempt, but saving again completes it
    await act(async () => void window.dispatchEvent(new Event('pointerdown')));
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(storage.writeCount).toBe(1);
    storage.failWrites = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await expectLocked();
    expect((await readStored()).preferences.dailyCalorieLimit).toBe(1234);
  });

  it('waits for a running password change', async () => {
    const { storage, app, service } = await mount();
    storage.writeDelayMs = 50;
    let changing: Promise<unknown> | undefined;
    act(() => {
      changing = app().changePassword(PASSWORD, 'new-password');
    });
    pass(6);
    await returnToApp();
    expectOpen();
    await act(async () => void (await changing));
    await expectLocked();
    await expect(service.authenticate(USERNAME, 'new-password')).resolves.toBeDefined();
  });

  it.each(['/switch-user', '/restore'])('leaves %s for the sign-in screen', async (path) => {
    await mount({ path });
    pass(6);
    await returnToApp();
    // Prefilled, unlike the screen for switching users
    await waitFor(() => expect(screen.getByLabelText('Benutzername')).toHaveValue(USERNAME));
    expect(screen.queryByText('Sicherung auswählen')).not.toBeInTheDocument();
  });

  it('offers biometric login again right after locking on Android', async () => {
    const biometricService = new MockBiometricService();
    const navigation = new MockAppNavigationService();
    const { app } = await mount({ props: { biometricService, appNavigationService: navigation } });
    // Android never remembers a session, so sign in first
    await act(async () => void (await app().login(USERNAME, PASSWORD)));
    await act(async () => void (await app().enableBiometricsForCurrentUser()));
    const unlock = vi.spyOn(biometricService, 'unlock');

    pass(6);
    await act(async () => navigation.triggerResume());
    await waitFor(() => expect(unlock).toHaveBeenCalledTimes(1));
    await waitFor(expectOpen);
  });

  it('can be chosen in the settings', async () => {
    const { readStored } = await mount({ path: '/settings', profile: withAutoLock(undefined) });
    const user = userEvent.setup();
    expect(await screen.findByRole('radio', { name: 'Aus' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: '15 Min.' }));
    await waitFor(async () =>
      expect((await readStored()).preferences.autoLockMinutes).toBe(15),
    );
    pass(16);
    await returnToApp();
    await expectLocked();
  });
});

describe('locking automatically with several tabs', () => {
  const setVisibility = (state: DocumentVisibilityState) =>
    act(async () => {
      visibility.mockReturnValue(state);
      document.dispatchEvent(new Event('visibilitychange'));
    });
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  afterEach(() => void visibility.mockReturnValue('visible'));

  /** Another tab chooses a limit, which is also the last time anybody uses the profile */
  async function chooseElsewhere(
    { service, devicePrefs, profileId }: Awaited<ReturnType<typeof mount>>,
    autoLockMinutes: AutoLockMinutes,
  ) {
    const other = await service.authenticate(USERNAME, PASSWORD);
    const preferences = { ...other.profile.preferences, autoLockMinutes };
    await service.saveSession(other, { ...other.profile, preferences });
    devicePrefs.setLastActivity({ profileId, at: Date.now() });
  }

  it.each([
    ['switched on', 0],
    ['shortened', 60],
  ] as const)('locks a hidden tab if the lock was %s elsewhere long ago', async (_label, before) => {
    const view = await mount({ profile: withAutoLock(before) });
    await setVisibility('hidden');
    await chooseElsewhere(view, 5);
    pass(20);

    // Clicking a covered window shows it and hits the page before the new setting is loaded
    visibility.mockReturnValue('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pointerdown'));
    });
    await expectLocked();
  });

  it('keeps a hidden tab open if the profile was used recently', async () => {
    const view = await mount({ profile: withAutoLock(0) });
    await setVisibility('hidden');
    await chooseElsewhere(view, 5);
    pass(3);
    await setVisibility('visible');
    await waitFor(() => expect(view.app().profile?.preferences.autoLockMinutes).toBe(5));
    expectOpen();
    pass(3);
    await returnToApp();
    await expectLocked();
  });

  it('counts choosing a limit as use, however long the profile was idle before', async () => {
    const { app, devicePrefs } = await mount({ profile: withAutoLock(0) });
    pass(20);
    await act(async () => void (await app().updatePreferences({ autoLockMinutes: 5 })));
    await returnToApp();
    expectOpen();
    expect(devicePrefs.getLastActivity()?.at).toBeGreaterThan(Date.now() - MINUTE);
  });

  it.each([
    ['locking', async () => (pass(6), returnToApp())],
    ['signing out', async (app: AppContextValue) => act(async () => void (await app.logout()))],
  ])('%s only forgets the remembered key of its own profile', async (_label, leave) => {
    const { app, service, rememberedSession } = await mount();
    const other = await service.createProfile('Erika', PASSWORD);
    const remembered = { profileId: other.profile.id, key: other.key };
    await rememberedSession.save(remembered);
    await leave(app());
    await expectLocked();
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(await rememberedSession.load()).toEqual(remembered);
  });
});

describe('opening the app with a remembered profile', () => {
  /** `lastUse` is what the last visit has stored */
  const reopen = async (
    lastUse: (profileId: string) => { profileId: string; at: number } | null,
    minutes: AutoLockMinutes = 5,
  ) => {
    const devicePrefs = new MemoryDevicePrefsStorage();
    const view = await mount({
      profile: withAutoLock(minutes),
      props: { devicePrefsStorage: devicePrefs },
      beforeMount: (_storage, profileId) => {
        const activity = lastUse(profileId);
        if (activity) devicePrefs.setLastActivity(activity);
      },
    });
    return view;
  };

  it('opens it after a short absence', async () => {
    await reopen((profileId) => ({ profileId, at: Date.now() - 4 * MINUTE }));
    expectOpen();
  });

  it.each([
    ['a long absence', (profileId: string) => ({ profileId, at: Date.now() - 6 * MINUTE })],
    ['an unknown time', () => null],
    ['a time in the future', (profileId: string) => ({ profileId, at: Date.now() + 60 * MINUTE })],
    ['using another profile', () => ({ profileId: 'other', at: Date.now() })],
  ])('asks for the password after %s', async (_label, lastUse) => {
    const { rememberedSession } = await reopen(lastUse);
    await expectLocked();
    expect(await rememberedSession.load()).toBeNull();
  });

  it('opens it in any case if the lock is off', async () => {
    await reopen(() => null, 0);
    expectOpen();
  });
});
