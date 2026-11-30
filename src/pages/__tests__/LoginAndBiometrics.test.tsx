import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '../../i18n';
import { AppRoutes } from '../../App';
import { AppProvider } from '../../context/AppContext';
import {
  MockBiometricService,
  WebNoopBiometricService,
  type BiometricService,
} from '../../services/biometricService';
import {
  MemoryDevicePrefsStorage,
  MemoryRememberedSessionStorage,
} from '../../services/sessionStorage';
import { MemoryStorageAdapter } from '../../services/storage/StorageAdapter';

const FIXED_TODAY = new Date(2026, 10, 28);
const FAST_ITERATIONS = 1_000;

interface MountOptions {
  storage?: MemoryStorageAdapter;
  devicePrefs?: MemoryDevicePrefsStorage;
  rememberedSession?: MemoryRememberedSessionStorage;
  biometricService?: BiometricService;
  initialEntries?: string[];
}

function mountApp({
  storage = new MemoryStorageAdapter(),
  devicePrefs = new MemoryDevicePrefsStorage(),
  rememberedSession = new MemoryRememberedSessionStorage(),
  biometricService = new WebNoopBiometricService(),
  initialEntries = ['/'],
}: MountOptions = {}) {
  const rendered = render(
    <AppProvider
      storageAdapter={storage}
      devicePrefsStorage={devicePrefs}
      rememberedSessionStorage={rememberedSession}
      biometricService={biometricService}
      pbkdf2Iterations={FAST_ITERATIONS}
      todayOverride={FIXED_TODAY}
    >
      <MemoryRouter initialEntries={initialEntries}>
        <AppRoutes />
      </MemoryRouter>
    </AppProvider>,
  );

  return {
    ...rendered,
    storage,
    devicePrefs,
    rememberedSession,
    biometricService,
  };
}

describe('Login, Remember Me (Web), and Biometrics (Android) flows', () => {
  it('prefills the last signed-in user and focuses the password input when reopening the app', async () => {
    const user = userEvent.setup();
    const storage = new MemoryStorageAdapter();
    const devicePrefs = new MemoryDevicePrefsStorage();
    const rememberedSession = new MemoryRememberedSessionStorage();

    // 1. Register first user (Anna)
    const first = mountApp({ storage, devicePrefs, rememberedSession });
    await waitFor(() => {
      expect(screen.getByLabelText(/benutzername|username/i)).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText(/benutzername|username/i), 'Anna');
    await user.type(screen.getByLabelText(/^passwort$|^password$/i), 'anna1234');
    await user.type(
      screen.getByLabelText(/passwort bestätigen|confirm password/i),
      'anna1234',
    );
    await user.click(screen.getByRole('button', { name: /profil erstellen|create profile/i }));
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
    });

    // 2. Register second user (Lukas) via Settings -> Switch User
    await user.click(screen.getByRole('button', { name: /einstellungen|preferences/i }));
    await user.click(screen.getByRole('button', { name: /benutzer wechseln|switch user/i }));
    await user.click(screen.getByRole('button', { name: /neues profil|new profile/i }));
    await user.type(screen.getByLabelText(/benutzername|username/i), 'Lukas');
    await user.type(screen.getByLabelText(/^passwort$|^password$/i), 'lukas1234');
    await user.type(
      screen.getByLabelText(/passwort bestätigen|confirm password/i),
      'lukas1234',
    );
    await user.click(screen.getByRole('button', { name: /profil erstellen|create profile/i }));
    await waitFor(() => {
      expect(screen.getByText('Lukas')).toBeInTheDocument();
    });

    // 3. Switch back to Anna via Settings so Anna is the last signed-in user
    await user.click(screen.getByRole('button', { name: /einstellungen|preferences/i }));
    await user.click(screen.getByRole('button', { name: /benutzer wechseln|switch user/i }));
    await user.type(screen.getByLabelText(/benutzername|username/i), 'Anna');
    await user.type(screen.getByLabelText(/^passwort$|^password$/i), 'anna1234');
    await user.click(screen.getByRole('button', { name: /entsperren|unlock/i }));
    await waitFor(() => {
      expect(screen.getByText('Anna')).toBeInTheDocument();
    });

    // 4. Simulate closing & reopening the app
    first.unmount();
    mountApp({ storage, devicePrefs, rememberedSession });

    await waitFor(() => {
      expect(screen.getByLabelText(/benutzername|username/i)).toHaveValue('Anna');
    });

    // Password field should be preselected/focused so the user can type immediately
    const passwordInput = screen.getByLabelText(/^passwort$|^password$/i);
    await waitFor(() => {
      expect(passwordInput).toHaveFocus();
    });
  });

  it('supports "Remember me" in web mode for automatic login on reopen and hides Android biometric settings', async () => {
    const user = userEvent.setup();
    const storage = new MemoryStorageAdapter();
    const devicePrefs = new MemoryDevicePrefsStorage();
    const rememberedSession = new MemoryRememberedSessionStorage();

    // Create user & sign out so we can test the login screen's "Remember me" checkbox
    const app1 = mountApp({ storage, devicePrefs, rememberedSession });
    await waitFor(() => {
      expect(screen.getByLabelText(/benutzername|username/i)).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText(/benutzername|username/i), 'Sophie');
    await user.type(screen.getByLabelText(/^passwort$|^password$/i), 'sophie123');
    await user.type(
      screen.getByLabelText(/passwort bestätigen|confirm password/i),
      'sophie123',
    );
    await user.click(screen.getByRole('button', { name: /profil erstellen|create profile/i }));
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
    });

    // In web mode, Settings must NOT display the Android biometric toggle
    await user.click(screen.getByRole('button', { name: /einstellungen|preferences/i }));
    expect(screen.queryByRole('switch', { name: /biometr/i })).not.toBeInTheDocument();

    // Sign out -> login screen shows "Remember me" checkbox in web mode
    await user.click(screen.getByRole('button', { name: /abmelden|sign out/i }));
    await waitFor(() => {
      expect(screen.getByRole('checkbox', { name: /angemeldet bleiben|remember me/i })).toBeInTheDocument();
    });

    // Username is prefilled with Sophie; check "Remember me" and log in
    expect(screen.getByLabelText(/benutzername|username/i)).toHaveValue('Sophie');
    await user.click(screen.getByRole('checkbox', { name: /angemeldet bleiben|remember me/i }));
    await user.type(screen.getByLabelText(/^passwort$|^password$/i), 'sophie123');
    await user.click(screen.getByRole('button', { name: /entsperren|unlock/i }));
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
    });

    // Reopen webpage -> automatically logged in directly without password!
    app1.unmount();
    const app2 = mountApp({ storage, devicePrefs, rememberedSession });
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
    });
    expect(screen.getByText('Sophie')).toBeInTheDocument();

    // Explicitly signing out clears "Remember me" so reopening asks for password again
    await user.click(screen.getByRole('button', { name: /einstellungen|preferences/i }));
    await user.click(screen.getByRole('button', { name: /abmelden|sign out/i }));
    await waitFor(() => {
      expect(screen.getByLabelText(/^passwort$|^password$/i)).toBeInTheDocument();
    });

    app2.unmount();
    mountApp({ storage, devicePrefs, rememberedSession });
    await waitFor(() => {
      expect(screen.getByLabelText(/benutzername|username/i)).toHaveValue('Sophie');
    });
    expect(screen.queryByTestId('daily-calories-consumed')).not.toBeInTheDocument();
  });

  it('in Android mode asks new users to enable biometrics, auto-unlocks on reopen, hides Remember me, and falls back to password when Back/Cancel is pressed', async () => {
    const user = userEvent.setup();
    const storage = new MemoryStorageAdapter();
    const devicePrefs = new MemoryDevicePrefsStorage();
    const rememberedSession = new MemoryRememberedSessionStorage();
    const bio = new MockBiometricService({ available: true });
    const showKeyboardSpy = vi.spyOn(bio, 'showSoftKeyboard');

    // 1. First launch on Android -> register new user (Tim)
    const app1 = mountApp({
      storage,
      devicePrefs,
      rememberedSession,
      biometricService: bio,
    });
    await waitFor(() => {
      expect(screen.getByLabelText(/benutzername|username/i)).toBeInTheDocument();
    });
    // Remember me must NOT appear in Android-app mode
    expect(
      screen.queryByRole('checkbox', { name: /angemeldet bleiben|remember me/i }),
    ).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/benutzername|username/i), 'Tim');
    await user.type(screen.getByLabelText(/^passwort$|^password$/i), 'tim-pass');
    await user.type(
      screen.getByLabelText(/passwort bestätigen|confirm password/i),
      'tim-pass',
    );
    await user.click(screen.getByRole('button', { name: /profil erstellen|create profile/i }));

    // 2. Post-registration prompt asks whether Tim wants to use biometrics
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/biometr/i);
    await user.click(screen.getByRole('button', { name: /aktivieren|enable/i }));

    // Navigates straight into daily tracking
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
    });

    // 3. Reopen Android app -> automatically validates biometrics and logs Tim in directly!
    app1.unmount();
    const app2 = mountApp({
      storage,
      devicePrefs,
      rememberedSession,
      biometricService: bio,
    });
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
    });
    expect(screen.getByText('Tim')).toBeInTheDocument();

    // 4. Reopen Android app when user cancels / presses Back on biometric prompt
    app2.unmount();
    bio.setNextOutcome('cancel');
    mountApp({
      storage,
      devicePrefs,
      rememberedSession,
      biometricService: bio,
    });

    // Biometric query closes -> back on login screen with Tim prefilled and password focused
    await waitFor(() => {
      expect(screen.getByLabelText(/benutzername|username/i)).toHaveValue('Tim');
    });
    const passwordInput = screen.getByLabelText(/^passwort$|^password$/i);
    await waitFor(() => {
      expect(passwordInput).toHaveFocus();
    });
    expect(showKeyboardSpy).toHaveBeenCalled();

    // Typing password still logs Tim in normally (manual biometric button also remains available)
    expect(
      screen.getByRole('button', { name: /mit biometrie entsperren|unlock with biometrics/i }),
    ).toBeInTheDocument();
    await user.type(passwordInput, 'tim-pass');
    await user.click(screen.getByRole('button', { name: /^(entsperren|unlock)$/i }));
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
    });
  });

  it('allows toggling biometric login per-user in Settings in Android mode only', async () => {
    const user = userEvent.setup();
    const storage = new MemoryStorageAdapter();
    const devicePrefs = new MemoryDevicePrefsStorage();
    const rememberedSession = new MemoryRememberedSessionStorage();
    const bio = new MockBiometricService({ available: true });

    // Register User 1 (Mia) and enable biometrics
    const app1 = mountApp({
      storage,
      devicePrefs,
      rememberedSession,
      biometricService: bio,
    });
    await waitFor(() => {
      expect(screen.getByLabelText(/benutzername|username/i)).toBeInTheDocument();
    });
    await user.type(screen.getByLabelText(/benutzername|username/i), 'Mia');
    await user.type(screen.getByLabelText(/^passwort$|^password$/i), 'mia1234');
    await user.type(
      screen.getByLabelText(/passwort bestätigen|confirm password/i),
      'mia1234',
    );
    await user.click(screen.getByRole('button', { name: /profil erstellen|create profile/i }));
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: /aktivieren|enable/i }));
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
    });

    // Open Settings -> biometric switch is ON for Mia
    await user.click(screen.getByRole('button', { name: /einstellungen|preferences/i }));
    const bioSwitch = await screen.findByRole('switch', { name: /biometr/i });
    expect(bioSwitch).toHaveAttribute('aria-checked', 'true');

    // Switch to new User 2 (Ben) and skip biometrics
    await user.click(screen.getByRole('button', { name: /benutzer wechseln|switch user/i }));
    await user.click(screen.getByRole('button', { name: /neues profil|new profile/i }));
    await user.type(screen.getByLabelText(/benutzername|username/i), 'Ben');
    await user.type(screen.getByLabelText(/^passwort$|^password$/i), 'ben1234');
    await user.type(
      screen.getByLabelText(/passwort bestätigen|confirm password/i),
      'ben1234',
    );
    await user.click(screen.getByRole('button', { name: /profil erstellen|create profile/i }));
    await screen.findByRole('dialog');
    await user.click(screen.getByRole('button', { name: /überspringen|not now|nein/i }));
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
    });

    // Ben's Settings -> biometric switch is OFF; toggling it ON activates it for Ben
    await user.click(screen.getByRole('button', { name: /einstellungen|preferences/i }));
    const benBioSwitch = await screen.findByRole('switch', { name: /biometr/i });
    expect(benBioSwitch).toHaveAttribute('aria-checked', 'false');
    await user.click(benBioSwitch);
    await waitFor(() => {
      expect(benBioSwitch).toHaveAttribute('aria-checked', 'true');
    });

    // Toggling Ben's biometrics back OFF deactivates it for Ben without touching Mia
    await user.click(benBioSwitch);
    await waitFor(() => {
      expect(benBioSwitch).toHaveAttribute('aria-checked', 'false');
    });

    // Reopen as Ben -> should NOT auto-trigger biometrics (stays on login screen with Ben prefilled)
    app1.unmount();
    const unlockSpy = vi.spyOn(bio, 'unlock');
    mountApp({
      storage,
      devicePrefs,
      rememberedSession,
      biometricService: bio,
    });
    await waitFor(() => {
      expect(screen.getByLabelText(/benutzername|username/i)).toHaveValue('Ben');
    });
    expect(unlockSpy).not.toHaveBeenCalled();
  });
});
