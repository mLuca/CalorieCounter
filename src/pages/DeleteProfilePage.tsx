import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Notice } from '../components/Notice';
import { PageShell } from '../components/PageShell';
import { PasswordField } from '../components/PasswordField';
import { useApp, useHardwareBackButton } from '../context/AppContext';
import { useBackupSaver } from '../hooks/useBackupSaver';
import { InvalidCredentialsError } from '../services/crypto';
import { StaleSessionError } from '../services/storage/StorageAdapter';

/** Deletes the active profile after offering a backup and asking for the password. */
export function DeleteProfilePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { profile, isAndroidApp, deleteProfile, playSound } = useApp();
  const backup = useBackupSaver();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleBack = () => {
    // Leaving now could not stop the deletion anymore
    if (!busy) navigate('/settings', { replace: true });
  };
  useHardwareBackButton(handleBack);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await deleteProfile(password);
      playSound('delete');
      navigate('/auth', { replace: true });
    } catch (err) {
      // `StaleSessionDialog` already explains an outdated session
      if (!(err instanceof StaleSessionError)) {
        playSound('error');
        setError(
          t(err instanceof InvalidCredentialsError ? 'deleteProfile.wrongPassword' : 'deleteProfile.failed'),
        );
      }
      setBusy(false);
    }
  };

  if (!profile) return null;

  return (
    <PageShell title={t('deleteProfile.title')} onBack={handleBack}>
      <div className="space-y-4">
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            {t('deleteProfile.warning', { username: profile.username })}
          </p>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {t('deleteProfile.backupHint')}
          </p>
          <button
            type="button"
            disabled={busy || backup.saving}
            onClick={() => void backup.save()}
            className="w-full rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {t('backup.saveButton')}
          </button>
          {backup.message && <Notice kind={backup.message.kind}>{backup.message.text}</Notice>}
        </section>

        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-2xl border border-rose-200 bg-white p-5 shadow-xs dark:border-rose-900/60 dark:bg-slate-900"
        >
          <PasswordField
            label={t('deleteProfile.passwordLabel')}
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
          />
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {t(isAndroidApp ? 'deleteProfile.copiesAndroid' : 'deleteProfile.copies')}
          </p>
          {error && <Notice kind="error">{error}</Notice>}
          <button
            type="submit"
            disabled={busy || backup.saving || !password}
            className="w-full rounded-xl bg-rose-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {t(busy ? 'common.loading' : 'deleteProfile.confirmButton')}
          </button>
        </form>
      </div>
    </PageShell>
  );
}
