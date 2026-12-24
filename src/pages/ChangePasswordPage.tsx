import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Notice } from '../components/Notice';
import { PageShell } from '../components/PageShell';
import { PasswordField } from '../components/PasswordField';
import { useApp, useHardwareBackButton } from '../context/AppContext';
import { useBackupSaver } from '../hooks/useBackupSaver';
import { InvalidCredentialsError } from '../services/crypto';
import { MIN_PASSWORD_LENGTH, ValidationError, requireValidPassword } from '../services/profileService';
import { StaleSessionError } from '../services/storage/StorageAdapter';

const PRIMARY_BUTTON_CLASS =
  'w-full rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60';

/** Changes the password of the active profile (`settings/password`). */
export function ChangePasswordPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { profile, changePassword, enableBiometricsForCurrentUser, playSound } = useApp();
  const backup = useBackupSaver();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [offerBiometrics, setOfferBiometrics] = useState(false);

  const handleBack = () => {
    // Leaving now could not stop the change anymore
    if (!busy) navigate('/settings', { replace: true });
  };
  useHardwareBackButton(handleBack);

  const fail = (message: string) => {
    playSound('error');
    setError(message);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setError(null);
    if (newPassword !== confirmPassword) {
      fail(t('auth.errors.passwordMismatch'));
      return;
    }

    setBusy(true);
    try {
      // Checked before the slow verification of the current password
      requireValidPassword(newPassword);
      const { biometricsRemoved } = await changePassword(currentPassword, newPassword);
      playSound('save');
      setChanged(true);
      setOfferBiometrics(biometricsRemoved);
    } catch (err) {
      if (err instanceof InvalidCredentialsError) fail(t('password.wrongCurrent'));
      else if (err instanceof ValidationError) fail(t('auth.errors.passwordTooShort', { min: MIN_PASSWORD_LENGTH }));
      // `StaleSessionDialog` already explains an outdated session
      else if (!(err instanceof StaleSessionError)) fail(t('password.failed'));
    } finally {
      setBusy(false);
    }
  };

  if (!profile) return null;

  return (
    <PageShell title={t('password.title')} onBack={handleBack}>
      {changed ? (
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <Notice kind="success">{t('password.changed')}</Notice>
          <p className="text-sm text-slate-600 dark:text-slate-400">{t('password.oldBackups')}</p>
          <button
            type="button"
            disabled={backup.saving}
            onClick={() => void backup.save()}
            className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {t('backup.saveButton')}
          </button>
          {backup.message && <Notice kind={backup.message.kind}>{backup.message.text}</Notice>}
          <button type="button" onClick={handleBack} className={PRIMARY_BUTTON_CLASS}>
            {t('password.done')}
          </button>
        </section>
      ) : (
        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
        >
          {/* Lets password managers assign the new password to the right entry */}
          <input
            type="text"
            name="username"
            autoComplete="username"
            value={profile.username}
            readOnly
            hidden
          />
          <PasswordField
            label={t('password.currentLabel')}
            value={currentPassword}
            onChange={setCurrentPassword}
            autoComplete="current-password"
            autoFocus
          />
          <PasswordField
            label={t('password.newLabel')}
            value={newPassword}
            onChange={setNewPassword}
            autoComplete="new-password"
            placeholder={t('auth.passwordPlaceholder', { min: MIN_PASSWORD_LENGTH })}
            hint={t('auth.passwordHint')}
          />
          <PasswordField
            label={t('password.confirmLabel')}
            value={confirmPassword}
            onChange={setConfirmPassword}
            autoComplete="new-password"
          />
          {error && <Notice kind="error">{error}</Notice>}
          <button type="submit" disabled={busy} className={PRIMARY_BUTTON_CLASS}>
            {t(busy ? 'common.loading' : 'password.title')}
          </button>
        </form>
      )}

      <ConfirmDialog
        open={offerBiometrics}
        destructive={false}
        title={t('password.biometricTitle')}
        message={t('password.biometricMessage')}
        confirmLabel={t('auth.biometricSetupEnable')}
        cancelLabel={t('auth.biometricSetupSkip')}
        onConfirm={() => {
          setOfferBiometrics(false);
          void enableBiometricsForCurrentUser();
        }}
        onCancel={() => setOfferBiometrics(false)}
      />
    </PageShell>
  );
}
