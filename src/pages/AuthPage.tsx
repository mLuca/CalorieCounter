import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArchiveRestore,
  ArrowLeft,
  Fingerprint,
  Flame,
  Lock,
  LogIn,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useApp, useHardwareBackButton } from '../context/AppContext';
import { InvalidCredentialsError } from '../services/crypto';
import {
  MIN_PASSWORD_LENGTH,
  MIN_USERNAME_LENGTH,
  UsernameTakenError,
  ValidationError,
} from '../services/profileService';
import { toDateKey } from '../utils/dates';

/** Looking up a user hashes the name against every profile, so wait for a pause in typing */
const BIOMETRIC_LOOKUP_DELAY_MS = 400;

export interface AuthPageProps {
  /** When true, user is already signed in and explicitly chose "Switch User" */
  switchMode?: boolean;
}

/**
 * Welcome, profile creation, sign-in, and user-switching screen.
 *
 * - Prefills the last signed-in user's name on app open and focuses the password input
 *   (opening the soft keyboard directly on Android when biometrics aren't active).
 * - Web mode: shows a "Remember me" checkbox for automatic login on future page opens.
 * - Android-app mode: prompts newly registered users to activate biometric login and
 *   automatically launches biometric unlock on subsequent opens, falling back cleanly
 *   to password entry when Back/Cancel is pressed.
 */
export function AuthPage({ switchMode = false }: AuthPageProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    profile,
    profileCount,
    today,
    preAuthLanguage,
    setPreAuthLanguage,
    lastUsername,
    isAndroidApp,
    biometricAvailable,
    pendingBiometricSetup,
    shouldAutoPromptBiometric,
    createProfile,
    login,
    completeBiometricSetup,
    hasBiometricEnrollmentForUsername,
    loginWithBiometrics,
    showSoftKeyboard,
    playSound,
  } = useApp();

  const isFirstRun = profileCount === 0;
  const shouldPrefill = !isFirstRun && !switchMode && Boolean(lastUsername);

  const [mode, setMode] = useState<'create' | 'login'>(isFirstRun ? 'create' : 'login');
  const [username, setUsername] = useState(() => (shouldPrefill ? (lastUsername ?? '') : ''));
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [enrolledProfileId, setEnrolledProfileId] = useState<string | null>(null);
  const [biometricPending, setBiometricPending] = useState(false);

  const passwordInputRef = useRef<HTMLInputElement | null>(null);
  const autoBiometricAttemptedRef = useRef(false);
  // The startup check below covers the prefilled name; other names are looked up once typed
  const [usernameEdited, setUsernameEdited] = useState(false);
  const usernameEditedRef = useRef(false);

  const activeMode = isFirstRun ? 'create' : mode;
  const activeLang = profile?.preferences.language ?? preAuthLanguage;

  // When opened via "Switch User" from daily-tracking or preferences, Back returns to that view
  useHardwareBackButton(
    () => navigate(-1),
    Boolean(switchMode && profile && !pendingBiometricSetup),
  );

  const focusPasswordInput = useCallback(() => {
    const input = passwordInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
    void showSoftKeyboard();
  }, [showSoftKeyboard]);

  // Keep prefilled username synced if lastUsername becomes available after initialization
  useEffect(() => {
    if (shouldPrefill && !usernameEdited && !username && lastUsername) {
      setUsername(lastUsername);
    }
  }, [shouldPrefill, usernameEdited, username, lastUsername]);

  const handleUsernameChange = (value: string) => {
    setUsername(value);
    setUsernameEdited(true);
    usernameEditedRef.current = true;
    // Never offer the previous user's biometric unlock under a different name
    setEnrolledProfileId(null);
  };

  /**
   * Startup login orchestration:
   * - Checks whether the prefilled user has Android biometric unlock enrolled.
   * - If enrolled and this is an app open (not an explicit sign-out), launches the
   *   biometric query automatically; if cancelled/backed out, focuses the password input.
   * - Otherwise, focuses the password input right away so typing begins immediately.
   */
  useEffect(() => {
    if (isFirstRun || switchMode || activeMode !== 'login' || pendingBiometricSetup) {
      return;
    }

    let cancelled = false;

    const runStartupAuthCheck = async () => {
      const targetUsername = lastUsername?.trim() ?? '';
      if (!targetUsername) return;

      const profileId = await hasBiometricEnrollmentForUsername(targetUsername);
      // Do not interrupt someone who has started typing another name
      if (cancelled || usernameEditedRef.current) return;
      setEnrolledProfileId(profileId);

      if (profileId && shouldAutoPromptBiometric && !autoBiometricAttemptedRef.current) {
        autoBiometricAttemptedRef.current = true;
        setBiometricPending(true);
        const result = await loginWithBiometrics(profileId, targetUsername);
        // Always end the pending state, even if this effect was restarted meanwhile
        setBiometricPending(false);
        if (cancelled) return;

        if (result.success) {
          playSound('save');
          navigate(`/day/${toDateKey(today)}`, { replace: true });
          return;
        }
        // User pressed Back or cancelled biometric prompt -> focus password field immediately
        focusPasswordInput();
        return;
      }

      focusPasswordInput();
    };

    void runStartupAuthCheck();

    return () => {
      cancelled = true;
    };
  }, [
    isFirstRun,
    switchMode,
    activeMode,
    pendingBiometricSetup,
    lastUsername,
    shouldAutoPromptBiometric,
    hasBiometricEnrollmentForUsername,
    loginWithBiometrics,
    focusPasswordInput,
    playSound,
    navigate,
    today,
  ]);

  // Update manual biometric button availability when typing another username on Android
  useEffect(() => {
    if (!isAndroidApp || !biometricAvailable || activeMode !== 'login') {
      setEnrolledProfileId(null);
      return;
    }

    if (!usernameEdited || !username.trim()) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      const id = await hasBiometricEnrollmentForUsername(username);
      if (!cancelled) setEnrolledProfileId(id);
    }, BIOMETRIC_LOOKUP_DELAY_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    isAndroidApp,
    biometricAvailable,
    activeMode,
    username,
    usernameEdited,
    hasBiometricEnrollmentForUsername,
  ]);

  const handleManualBiometricUnlock = async () => {
    if (!enrolledProfileId || biometricPending) return;
    setError(null);
    setBiometricPending(true);
    const result = await loginWithBiometrics(enrolledProfileId, username.trim());
    setBiometricPending(false);

    if (result.success) {
      playSound('save');
      navigate(`/day/${toDateKey(today)}`, { replace: true });
    } else {
      focusPasswordInput();
    }
  };

  const handleBiometricSetupDecision = async (enable: boolean) => {
    await completeBiometricSetup(enable);
    playSound('save');
    navigate(`/day/${toDateKey(today)}`, { replace: true });
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (activeMode === 'create') {
      if (username.trim().length < MIN_USERNAME_LENGTH) {
        setError(t('auth.errors.usernameTooShort', { min: MIN_USERNAME_LENGTH }));
        playSound('error');
        return;
      }
      if (password.length < MIN_PASSWORD_LENGTH) {
        setError(t('auth.errors.passwordTooShort', { min: MIN_PASSWORD_LENGTH }));
        playSound('error');
        return;
      }
      if (password !== confirmPassword) {
        setError(t('auth.errors.passwordMismatch'));
        playSound('error');
        return;
      }
    }

    setSubmitting(true);
    try {
      if (activeMode === 'create') {
        const created = await createProfile(username, password, {
          rememberMe: !isAndroidApp && rememberMe,
        });
        if (!created) return;
        // In Android mode with available biometrics, stay on screen to show setup dialog
        if (isAndroidApp && biometricAvailable) {
          return;
        }
      } else {
        const { signedIn, offersBiometrics } = await login(username, password, {
          rememberMe: !isAndroidApp && rememberMe,
        });
        if (!signedIn || offersBiometrics) return;
      }
      playSound('save');
      navigate(`/day/${toDateKey(today)}`, { replace: true });
    } catch (err) {
      playSound('error');
      if (err instanceof UsernameTakenError) {
        setError(t('auth.errors.usernameTaken'));
      } else if (err instanceof InvalidCredentialsError) {
        setError(t('auth.errors.invalidCredentials'));
      } else if (err instanceof ValidationError && err.message === 'USERNAME_TOO_SHORT') {
        setError(t('auth.errors.usernameTooShort', { min: MIN_USERNAME_LENGTH }));
      } else if (err instanceof ValidationError && err.message === 'PASSWORD_TOO_SHORT') {
        setError(t('auth.errors.passwordTooShort', { min: MIN_PASSWORD_LENGTH }));
      } else {
        setError(t('auth.errors.generic'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const title = isFirstRun
    ? t('auth.welcomeTitle')
    : switchMode
      ? t('auth.switchTitle')
      : t('auth.loginTitle');

  const subtitle = isFirstRun
    ? t('auth.welcomeSubtitle')
    : switchMode
      ? t('auth.switchSubtitle')
      : t('auth.loginSubtitle');

  return (
    <div className="safe-pt safe-pb safe-px flex min-h-dvh flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="flex flex-1 flex-col px-4 py-6">
        <div className="mx-auto flex w-full max-w-md items-center justify-between">
          {switchMode && profile && !pendingBiometricSetup ? (
            <button
              type="button"
              onClick={() => navigate(-1)}
              className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium text-slate-600 transition hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="h-4 w-4" />
              {t('common.back')}
            </button>
          ) : (
            <div />
          )}

          {!profile && (
            <div
              className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-xs font-medium dark:border-slate-800 dark:bg-slate-900"
              role="group"
              aria-label={t('settings.languageLabel')}
            >
              <button
                type="button"
                onClick={() => setPreAuthLanguage('de')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  activeLang === 'de'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                DE
              </button>
              <button
                type="button"
                onClick={() => setPreAuthLanguage('en')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  activeLang === 'en'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                }`}
              >
                EN
              </button>
            </div>
          )}
        </div>

        <div className="mx-auto my-auto w-full max-w-md py-6">
          <div className="mb-6 text-center">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white shadow-lg shadow-emerald-500/25">
              <Flame className="h-8 w-8" />
            </div>
            <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{subtitle}</p>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            {!isFirstRun && (
              <div className="mb-5 grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 p-1 dark:bg-slate-950">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError(null);
                    // Coming back without a typed name offers the last user again
                    if (activeMode !== 'login' && !username.trim()) {
                      setUsernameEdited(false);
                      usernameEditedRef.current = false;
                    }
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-medium transition ${
                    activeMode === 'login'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <LogIn className="h-4 w-4" />
                  {t('auth.loginTab')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('create');
                    setError(null);
                    handleUsernameChange('');
                    setPassword('');
                    setConfirmPassword('');
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-sm font-medium transition ${
                    activeMode === 'create'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
                  }`}
                >
                  <UserPlus className="h-4 w-4" />
                  {t('auth.createTab')}
                </button>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="auth-username"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  {t('auth.usernameLabel')}
                </label>
                <input
                  id="auth-username"
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => handleUsernameChange(e.target.value)}
                  placeholder={t('auth.usernamePlaceholder')}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="auth-password"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  {t('auth.passwordLabel')}
                </label>
                <input
                  ref={passwordInputRef}
                  id="auth-password"
                  type="password"
                  autoComplete={activeMode === 'create' ? 'new-password' : 'current-password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  // No length hint at sign-in: passwords from earlier versions may be shorter
                  placeholder={
                    activeMode === 'create'
                      ? t('auth.passwordPlaceholder', { min: MIN_PASSWORD_LENGTH })
                      : undefined
                  }
                  aria-describedby={activeMode === 'create' ? 'auth-password-hint' : undefined}
                  className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                />
              </div>

              {activeMode === 'create' && (
                <p
                  id="auth-password-hint"
                  className="-mt-2 text-xs text-slate-500 dark:text-slate-400"
                >
                  {t('auth.passwordHint')}
                </p>
              )}

              {activeMode === 'create' && (
                <div>
                  <label
                    htmlFor="auth-confirm-password"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                  >
                    {t('auth.confirmPasswordLabel')}
                  </label>
                  <input
                    id="auth-confirm-password"
                    type="password"
                    autoComplete="new-password"
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder={t('auth.confirmPasswordPlaceholder')}
                    className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                  />
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300"
                >
                  {error}
                </div>
              )}

              {biometricPending && (
                <div className="flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200">
                  <Fingerprint className="h-4 w-4 animate-pulse" />
                  <span>{t('auth.biometricWaiting')}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || biometricPending}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Lock className="h-4 w-4" />
                {submitting
                  ? t('common.loading')
                  : activeMode === 'create'
                    ? t('auth.createButton')
                    : t('auth.loginButton')}
              </button>

              {/* Web-only "Remember me" option below login */}
              {!isAndroidApp && activeMode === 'login' && (
                <label className="flex cursor-pointer items-center gap-2.5 pt-1 text-sm text-slate-600 select-none dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(e) => setRememberMe(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600 accent-emerald-600 focus:ring-emerald-500 dark:border-slate-700"
                  />
                  <span>{t('auth.rememberMe')}</span>
                </label>
              )}

              {/* Android-only biometric trigger button when current username has biometrics enabled */}
              {isAndroidApp &&
                activeMode === 'login' &&
                enrolledProfileId &&
                !biometricPending && (
                  <button
                    type="button"
                    onClick={() => void handleManualBiometricUnlock()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
                  >
                    <Fingerprint className="h-4 w-4" />
                    {t('auth.unlockWithBiometrics')}
                  </button>
                )}
            </form>

            {profileCount > 0 && (
              <p className="mt-4 text-center text-xs text-slate-500 dark:text-slate-400">
                {t('auth.profilesStored', { count: profileCount })}
              </p>
            )}
          </div>

          <div className="mt-4 text-center">
            <button
              type="button"
              disabled={submitting || biometricPending}
              onClick={() => navigate('/restore')}
              className="inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-emerald-700 transition hover:bg-slate-200/70 disabled:opacity-60 dark:text-emerald-400 dark:hover:bg-slate-800"
            >
              <ArchiveRestore className="h-4 w-4" />
              {t('restore.title')}
            </button>
          </div>

          <div className="mt-4 flex items-center justify-center gap-2 text-center text-xs text-slate-500 dark:text-slate-400">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>{t('auth.encryptionNote')}</span>
          </div>
        </div>
      </div>

      {/* Android: offers biometric login for a new profile, or again after a key upgrade */}
      <ConfirmDialog
        open={pendingBiometricSetup !== null}
        destructive={false}
        title={t('auth.biometricSetupTitle')}
        message={t(
          pendingBiometricSetup === 'strongerKey'
            ? 'auth.biometricRenewMessage'
            : 'auth.biometricSetupMessage',
        )}
        confirmLabel={t('auth.biometricSetupEnable')}
        cancelLabel={t('auth.biometricSetupSkip')}
        onConfirm={() => void handleBiometricSetupDecision(true)}
        onCancel={() => void handleBiometricSetupDecision(false)}
      />
    </div>
  );
}
