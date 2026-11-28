import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Flame, Lock, ShieldCheck, UserPlus, LogIn } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useApp } from '../context/AppContext';
import { InvalidCredentialsError } from '../services/crypto';
import { UsernameTakenError, ValidationError } from '../services/profileService';
import { toDateKey } from '../utils/dates';

export interface AuthPageProps {
  /** When true, user is already signed in and explicitly chose "Switch User" */
  switchMode?: boolean;
}

/**
 * Welcome, profile creation, sign-in, and user-switching screen.
 *
 * - First run (`profileCount === 0`): welcomes the user and prompts for username + password.
 * - Subsequent runs / switch mode: defaults to Sign In with a tab to create another profile.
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
    createProfile,
    login,
    playSound,
  } = useApp();

  const isFirstRun = profileCount === 0;
  const [mode, setMode] = useState<'create' | 'login'>(isFirstRun ? 'create' : 'login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const activeMode = isFirstRun ? 'create' : mode;
  const activeLang = profile?.preferences.language ?? preAuthLanguage;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (activeMode === 'create') {
      if (username.trim().length < 2) {
        setError(t('auth.errors.usernameTooShort'));
        playSound('error');
        return;
      }
      if (password.length < 4) {
        setError(t('auth.errors.passwordTooShort'));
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
        await createProfile(username, password);
      } else {
        await login(username, password);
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
        setError(t('auth.errors.usernameTooShort'));
      } else if (err instanceof ValidationError && err.message === 'PASSWORD_TOO_SHORT') {
        setError(t('auth.errors.passwordTooShort'));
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
        {switchMode && profile ? (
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
                onChange={(e) => setUsername(e.target.value)}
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
                id="auth-password"
                type="password"
                autoComplete={activeMode === 'create' ? 'new-password' : 'current-password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t('auth.passwordPlaceholder')}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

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

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Lock className="h-4 w-4" />
              {submitting
                ? t('common.loading')
                : activeMode === 'create'
                  ? t('auth.createButton')
                  : t('auth.loginButton')}
            </button>
          </form>

          {profileCount > 0 && (
            <p className="mt-4 text-center text-xs text-slate-500 dark:text-slate-400">
              {t('auth.profilesStored', { count: profileCount })}
            </p>
          )}
        </div>

        <div className="mt-4 flex items-center justify-center gap-2 text-center text-xs text-slate-500 dark:text-slate-400">
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span>{t('auth.encryptionNote')}</span>
        </div>
      </div>
      </div>
    </div>
  );
}
