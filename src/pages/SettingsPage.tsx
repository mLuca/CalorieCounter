import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArchiveRestore,
  Download,
  Fingerprint,
  KeyRound,
  Lock,
  LogOut,
  Monitor,
  Moon,
  Sun,
  Trash2,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Notice } from '../components/Notice';
import { PageShell } from '../components/PageShell';
import { useApp, useHardwareBackButton } from '../context/AppContext';
import { useBackupSaver } from '../hooks/useBackupSaver';
import { useLatestRef } from '../hooks/useLatestRef';
import {
  AUTO_LOCK_OPTIONS,
  MAX_CALORIE_LIMIT,
  MIN_CALORIE_LIMIT,
  type AutoLockMinutes,
  type Language,
  type ThemeMode,
} from '../types/models';
import { toDateKey } from '../utils/dates';

const SECONDARY_BUTTON_CLASS =
  'inline-flex items-center gap-2 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800';

/**
 * Preferences Page (`settings`).
 *
 * Allows configuring:
 * - Daily calorie limit
 * - Language (German / English)
 * - Theme (Light / Dark / System)
 * - Sound effects on/off
 * - Automatic lock after a time without use
 * Plus switching user profiles, locking the active encrypted session, and backups.
 */
export function SettingsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    profile,
    today,
    isAndroidApp,
    biometricAvailable,
    biometricEnabledForCurrentUser,
    enableBiometricsForCurrentUser,
    disableBiometricsForCurrentUser,
    updatePreferences,
    logout,
    playSound,
  } = useApp();

  const [limitInput, setLimitInput] = useState<string>(() =>
    String(profile?.preferences.dailyCalorieLimit ?? 2000),
  );
  const savedLimitRef = useRef(profile?.preferences.dailyCalorieLimit ?? 2000);
  const [biometricBusy, setBiometricBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const backup = useBackupSaver();

  /** Saves a finished edit of the calorie limit, or restores the saved value if invalid. */
  const commitLimit = () => {
    const parsed = Math.round(Number(limitInput));
    if (!(parsed >= MIN_CALORIE_LIMIT && parsed <= MAX_CALORIE_LIMIT)) {
      setLimitInput(String(savedLimitRef.current));
      return;
    }
    setLimitInput(String(parsed));
    if (parsed !== savedLimitRef.current) {
      savedLimitRef.current = parsed;
      void updatePreferences({ dailyCalorieLimit: parsed });
    }
  };

  // Follow a change made in another tab, unless the user is editing the limit here
  const storedLimit = profile?.preferences.dailyCalorieLimit;
  useEffect(() => {
    if (storedLimit === undefined || storedLimit === savedLimitRef.current) return;
    const previous = String(savedLimitRef.current);
    savedLimitRef.current = storedLimit;
    setLimitInput((input) => (input === previous ? String(storedLimit) : input));
  }, [storedLimit]);

  // Leaving without blurring the field first (e.g. browser history) must not lose the edit
  const commitLimitRef = useLatestRef(commitLimit);
  useEffect(() => () => commitLimitRef.current(), [commitLimitRef]);

  const handleBack = () => {
    commitLimit();
    playSound('click');
    navigate(`/day/${toDateKey(today)}`);
  };

  useHardwareBackButton(handleBack, Boolean(profile));

  if (!profile) return null;

  const { language, theme, soundEnabled, autoLockMinutes = 0 } = profile.preferences;

  const handleLanguageChange = (nextLang: Language) => {
    playSound('click');
    void updatePreferences({ language: nextLang });
  };

  const handleThemeChange = (nextTheme: ThemeMode) => {
    playSound('click');
    void updatePreferences({ theme: nextTheme });
  };

  const handleAutoLockChange = (minutes: AutoLockMinutes) => {
    playSound('click');
    void updatePreferences({ autoLockMinutes: minutes });
  };

  const handleSoundToggle = () => {
    const next = !soundEnabled;
    void updatePreferences({ soundEnabled: next });
    if (next) {
      playSound('click');
    }
  };

  const handleLock = async () => {
    if (signingOut) return;
    commitLimit();
    setSigningOut(true);
    const signedOut = await logout();
    setSigningOut(false);
    if (signedOut) navigate('/auth', { replace: true });
  };

  const handleBiometricToggle = async () => {
    if (biometricBusy) return;
    setBiometricBusy(true);
    try {
      if (biometricEnabledForCurrentUser) {
        await disableBiometricsForCurrentUser();
        playSound('click');
      } else {
        const res = await enableBiometricsForCurrentUser();
        if (res.enrolled) {
          playSound('save');
        }
      }
    } finally {
      setBiometricBusy(false);
    }
  };

  const themeOptions: Array<{ value: ThemeMode; label: string; icon: typeof Sun }> = [
    { value: 'light', label: t('settings.themeLight'), icon: Sun },
    { value: 'dark', label: t('settings.themeDark'), icon: Moon },
    { value: 'system', label: t('settings.themeSystem'), icon: Monitor },
  ];

  return (
    <PageShell
      title={t('settings.title')}
      onBack={handleBack}
    >
      <div className="space-y-4">
        {/* Active profile & user switching */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {t('settings.profileSection')}
          </h2>
          <p className="mt-1.5 text-base font-semibold text-slate-900 dark:text-white">
            {t('settings.signedInAs', { username: profile.username })}
          </p>

          <div className="mt-4 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => {
                playSound('click');
                navigate('/switch-user');
              }}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Users className="h-4 w-4" />
              {t('settings.switchUserButton')}
            </button>

            <button
              type="button"
              onClick={() => {
                playSound('click');
                navigate('/settings/password');
              }}
              className={SECONDARY_BUTTON_CLASS}
            >
              <KeyRound className="h-4 w-4" />
              {t('password.title')}
            </button>

            <button
              type="button"
              disabled={signingOut}
              onClick={() => void handleLock()}
              className="inline-flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-sm font-medium text-rose-700 transition hover:bg-rose-100 disabled:opacity-60 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300"
            >
              <LogOut className="h-4 w-4" />
              {t('settings.lockButton')}
            </button>
          </div>
        </section>

        {/* Daily calorie limit */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <label
            htmlFor="daily-calorie-limit"
            className="block text-sm font-semibold text-slate-800 dark:text-slate-200"
          >
            {t('settings.dailyLimitLabel')}
          </label>
          <input
            id="daily-calorie-limit"
            type="number"
            min={MIN_CALORIE_LIMIT}
            max={MAX_CALORIE_LIMIT}
            step="50"
            value={limitInput}
            onChange={(e) => setLimitInput(e.target.value)}
            onBlur={commitLimit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitLimit();
            }}
            className="mt-2 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />
        </section>

        {/* Language */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <span className="block text-sm font-semibold text-slate-800 dark:text-slate-200">
            {t('settings.languageLabel')}
          </span>
          <div
            className="mt-2.5 grid grid-cols-2 gap-2"
            role="radiogroup"
            aria-label={t('settings.languageLabel')}
          >
            <button
              type="button"
              role="radio"
              aria-checked={language === 'de'}
              onClick={() => handleLanguageChange('de')}
              className={`rounded-xl border py-2.5 text-sm font-medium transition ${
                language === 'de'
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                  : 'border-slate-200 text-slate-700 hover:border-slate-300 dark:border-slate-700 dark:text-slate-300'
              }`}
            >
              {t('settings.languageDe')}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={language === 'en'}
              onClick={() => handleLanguageChange('en')}
              className={`rounded-xl border py-2.5 text-sm font-medium transition ${
                language === 'en'
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                  : 'border-slate-200 text-slate-700 hover:border-slate-300 dark:border-slate-700 dark:text-slate-300'
              }`}
            >
              {t('settings.languageEn')}
            </button>
          </div>
        </section>

        {/* Theme */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <span className="block text-sm font-semibold text-slate-800 dark:text-slate-200">
            {t('settings.themeLabel')}
          </span>
          <div
            className="mt-2.5 grid grid-cols-3 gap-2"
            role="radiogroup"
            aria-label={t('settings.themeLabel')}
          >
            {themeOptions.map(({ value, label, icon: Icon }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={theme === value}
                onClick={() => handleThemeChange(value)}
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-sm font-medium transition ${
                  theme === value
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                    : 'border-slate-200 text-slate-700 hover:border-slate-300 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            ))}
          </div>
        </section>

        {/* Automatic lock */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start gap-3">
            <Lock className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                {t('settings.autoLockLabel')}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {t(
                  isAndroidApp ? 'settings.autoLockDescription' : 'settings.autoLockDescriptionWeb',
                )}
              </p>
            </div>
          </div>
          <div
            className="mt-2.5 grid grid-cols-4 gap-2"
            role="radiogroup"
            aria-label={t('settings.autoLockLabel')}
          >
            {AUTO_LOCK_OPTIONS.map((minutes) => (
              <button
                key={minutes}
                type="button"
                role="radio"
                aria-checked={autoLockMinutes === minutes}
                onClick={() => handleAutoLockChange(minutes)}
                className={`rounded-xl border py-2.5 text-sm font-medium transition ${
                  autoLockMinutes === minutes
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                    : 'border-slate-200 text-slate-700 hover:border-slate-300 dark:border-slate-700 dark:text-slate-300'
                }`}
              >
                {minutes === 0
                  ? t('settings.autoLockOff')
                  : t('settings.autoLockMinutes', { minutes })}
              </button>
            ))}
          </div>
        </section>

        {/* Sound effects */}
        <section className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 text-emerald-600 dark:text-emerald-400">
              {soundEnabled ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                {t('settings.soundLabel')}
              </p>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                {t('settings.soundDescription')}
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={soundEnabled}
            aria-label={t('settings.soundLabel')}
            onClick={handleSoundToggle}
            className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition ${
              soundEnabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition ${
                soundEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </section>

        {/* Per-user Android biometric login toggle (Android-app mode only) */}
        {isAndroidApp && biometricAvailable && (
          <section className="flex items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 text-emerald-600 dark:text-emerald-400">
                <Fingerprint className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  {t('settings.biometricLabel')}
                </p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {t('settings.biometricDescription')}
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              disabled={biometricBusy}
              aria-checked={biometricEnabledForCurrentUser}
              aria-label={t('settings.biometricLabel')}
              onClick={() => void handleBiometricToggle()}
              className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition disabled:opacity-60 ${
                biometricEnabledForCurrentUser
                  ? 'bg-emerald-600'
                  : 'bg-slate-300 dark:bg-slate-700'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition ${
                  biometricEnabledForCurrentUser ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </section>
        )}

        {/* Backup of the active profile */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            {t('backup.title')}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {t('backup.description')}
          </p>
          <div className="mt-4 flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={backup.saving}
              onClick={() => {
                commitLimit();
                void backup.save();
              }}
              className={SECONDARY_BUTTON_CLASS}
            >
              <Download className="h-4 w-4" />
              {t('backup.saveButton')}
            </button>
            <button
              type="button"
              onClick={() => {
                playSound('click');
                navigate('/restore');
              }}
              className={SECONDARY_BUTTON_CLASS}
            >
              <ArchiveRestore className="h-4 w-4" />
              {t('restore.title')}
            </button>
          </div>
          {backup.message && (
            <div className="mt-3">
              <Notice kind={backup.message.kind}>{backup.message.text}</Notice>
            </div>
          )}
        </section>

        <div className="text-center">
          <button
            type="button"
            onClick={() => {
              playSound('click');
              navigate('/settings/delete');
            }}
            className="inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium text-rose-700 transition hover:bg-rose-100 dark:text-rose-300 dark:hover:bg-rose-950/50"
          >
            <Trash2 className="h-4 w-4" />
            {t('deleteProfile.title')}
          </button>
        </div>

        {/* Attribution required by the database licence */}
        <p
          data-testid="nutrition-data-source"
          className="pt-1 text-center text-xs text-slate-500 dark:text-slate-400"
        >
          {t('settings.nutritionDataLabel')}{' '}
          <a
            href="https://world.openfoodfacts.org"
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            Open Food Facts
          </a>{' '}
          (
          <a
            href="https://opendatacommons.org/licenses/odbl/1-0/"
            target="_blank"
            rel="license noreferrer"
            className="underline"
          >
            ODbL
          </a>
          )
        </p>

        {/* App version (single source of truth: package.json) */}
        <p
          data-testid="app-version"
          className="pt-1 text-center text-xs text-slate-400 dark:text-slate-500"
        >
          {t('settings.versionLabel', { version: __APP_VERSION__ })}
        </p>
      </div>
    </PageShell>
  );
}
