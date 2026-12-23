import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '../../i18n';
import { AppRoutes } from '../../App';
import { AppProvider } from '../../context/AppContext';
import { MockAppNavigationService } from '../../services/appNavigationService';
import { MockBiometricService } from '../../services/biometricService';
import {
  MemoryDevicePrefsStorage,
  MemoryRememberedSessionStorage,
} from '../../services/sessionStorage';
import { MemoryStorageAdapter } from '../../services/storage/StorageAdapter';
import { mountSeeded } from '../../test/mountSeeded';

const FIXED_TODAY = new Date(2026, 10, 28);
const FAST_ITERATIONS = 1_000;

interface MountAndroidOptions {
  storage?: MemoryStorageAdapter;
  appNavigationService?: MockAppNavigationService;
  biometricAvailable?: boolean;
  exitConfirmWindowMs?: number;
}

function mountAndroidApp({
  storage = new MemoryStorageAdapter(),
  appNavigationService = new MockAppNavigationService(),
  biometricAvailable = false,
  exitConfirmWindowMs = 2000,
}: MountAndroidOptions = {}) {
  const rendered = render(
    <AppProvider
      storageAdapter={storage}
      devicePrefsStorage={new MemoryDevicePrefsStorage()}
      rememberedSessionStorage={new MemoryRememberedSessionStorage()}
      biometricService={new MockBiometricService({ available: biometricAvailable })}
      appNavigationService={appNavigationService}
      exitConfirmWindowMs={exitConfirmWindowMs}
      pbkdf2Iterations={FAST_ITERATIONS}
      todayOverride={FIXED_TODAY}
    >
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>
    </AppProvider>,
  );

  return { ...rendered, storage, appNavigationService };
}

async function signUpAndEnterDaily(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => {
    expect(screen.getByLabelText(/benutzername|username/i)).toBeInTheDocument();
  });
  await user.type(screen.getByLabelText(/benutzername|username/i), 'Max');
  await user.type(screen.getByLabelText(/^passwort$|^password$/i), 'pass1234');
  await user.type(
    screen.getByLabelText(/passwort bestätigen|confirm password/i),
    'pass1234',
  );
  await user.click(screen.getByRole('button', { name: /profil erstellen|create profile/i }));

  await waitFor(() => {
    expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
  });
}

describe('Android hardware back button & gesture hierarchy', () => {
  it('navigates up the view hierarchy (barcode scanner -> add-meal, food-portion -> add-meal -> daily, calendar -> daily, switch-user -> preferences -> daily) without closing the app', async () => {
    const user = userEvent.setup();
    const { appNavigationService } = mountAndroidApp();
    await signUpAndEnterDaily(user);

    // 1. daily -> add-meal -> barcode scanner -> Back closes scanner to add-meal
    await user.click(screen.getByRole('button', { name: /mahlzeit hinzufügen|add a meal/i }));
    await user.type(screen.getByLabelText(/name der mahlzeit|meal name/i), 'Snack');
    await user.click(screen.getByRole('button', { name: /barcode scannen|scan barcode/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    act(() => {
      appNavigationService.triggerBack();
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByLabelText(/name der mahlzeit|meal name/i)).toHaveValue('Snack');

    // 2. add-meal -> food-portion -> Back discards unsaved input and returns to add-meal
    await user.click(screen.getByRole('button', { name: /manuell hinzufügen|add manually/i }));
    await user.type(screen.getByLabelText(/lebensmittelname|food name/i), 'Unsaved');

    act(() => {
      appNavigationService.triggerBack();
    });
    await waitFor(() => {
      expect(screen.getByLabelText(/name der mahlzeit|meal name/i)).toHaveValue('Snack');
    });
    expect(screen.queryByText('Unsaved')).not.toBeInTheDocument();

    // Add Banane and save via Apply button
    await user.click(screen.getByRole('button', { name: /manuell hinzufügen|add manually/i }));
    await user.type(screen.getByLabelText(/lebensmittelname|food name/i), 'Banane');
    const cals = screen.getByLabelText(/kalorien|calories/i);
    await user.clear(cals);
    await user.type(cals, '95');
    await user.click(screen.getByRole('button', { name: /übernehmen|apply/i }));

    await waitFor(() => {
      expect(screen.getByText('Banane')).toBeInTheDocument();
    });

    // 3. add-meal -> Back commits meal and returns to daily-tracking-page
    act(() => {
      appNavigationService.triggerBack();
    });
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toHaveTextContent('95');
    });
    expect(screen.getByText('Snack')).toBeInTheDocument();

    // 4. daily -> calendar -> Back returns to daily-tracking-page
    await user.click(screen.getByRole('button', { name: /kalender öffnen|open calendar/i }));
    expect(screen.getByTestId('calendar-grid')).toBeInTheDocument();

    act(() => {
      appNavigationService.triggerBack();
    });
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
    });

    // 5. daily -> preferences -> switch-user -> Back returns to preferences -> Back returns to daily
    await user.click(screen.getByRole('button', { name: /einstellungen|preferences/i }));
    expect(screen.getByLabelText(/kalorienlimit|calorie limit/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /benutzer wechseln|switch user/i }));
    expect(screen.getByLabelText(/^passwort$|^password$/i)).toBeInTheDocument();

    act(() => {
      appNavigationService.triggerBack();
    });
    await waitFor(() => {
      expect(screen.getByLabelText(/kalorienlimit|calorie limit/i)).toBeInTheDocument();
    });

    act(() => {
      appNavigationService.triggerBack();
    });
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
    });

    // App was never closed during nested navigation
    expect(appNavigationService.exitCount).toBe(0);
  });

  it('treats daily-tracking-page as root once logged in: never navigates back to login, shows overlay on first back, resets after 2s window, and exits on second back within 2s', async () => {
    const user = userEvent.setup();
    // Use a short window (150ms) so testing window expiration is fast and deterministic
    const { appNavigationService } = mountAndroidApp({ exitConfirmWindowMs: 150 });
    await signUpAndEnterDaily(user);

    // 1st back press on daily-tracking-page -> shows overlay, does NOT exit or go to Login
    act(() => {
      appNavigationService.triggerBack();
    });
    expect(appNavigationService.exitCount).toBe(0);
    expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
    expect(screen.getByTestId('exit-back-toast')).toBeVisible();

    // Wait past the confirmation window -> toast fades out and resets
    await waitFor(
      () => {
        expect(screen.queryByTestId('exit-back-toast')).not.toBeInTheDocument();
      },
      { timeout: 1000 },
    );

    // Another single back press after window expired -> shows toast again, still does NOT exit
    act(() => {
      appNavigationService.triggerBack();
    });
    expect(appNavigationService.exitCount).toBe(0);
    expect(screen.getByTestId('exit-back-toast')).toBeVisible();

    // Second back press within the window -> closes the app!
    act(() => {
      appNavigationService.triggerBack();
    });
    expect(appNavigationService.exitCount).toBe(1);
  });

  it('closes the app on back when on the logged-out login root view', async () => {
    const { appNavigationService } = mountAndroidApp();
    await waitFor(() => {
      expect(screen.getByLabelText(/benutzername|username/i)).toBeInTheDocument();
    });

    act(() => {
      appNavigationService.triggerBack();
    });
    expect(appNavigationService.exitCount).toBe(1);
  });

  it('closes an open dialog first, even if app state changed while it was open', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 10, 29, 23, 50));
      const user = userEvent.setup();
      const appNavigationService = new MockAppNavigationService();
      await mountSeeded({
        path: '/day/2026-11-29/meal/m',
        today: null,
        props: { appNavigationService },
      });
      await user.click(await screen.findByRole('button', { name: 'Barcode scannen' }));

      // The new day changes the app context, which must not put the page above its dialog
      vi.setSystemTime(new Date(2026, 10, 30, 8, 0));
      act(() => appNavigationService.triggerResume());
      act(() => appNavigationService.triggerBack());

      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByLabelText('Name der Mahlzeit')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
