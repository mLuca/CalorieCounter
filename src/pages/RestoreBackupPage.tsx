import { useEffect, useRef, useState } from 'react';
import { FileUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Notice } from '../components/Notice';
import { PageShell } from '../components/PageShell';
import { PasswordField, TEXT_INPUT_CLASS } from '../components/PasswordField';
import {
  useApp,
  useHardwareBackButton,
  type OpenedBackup,
  type RestoreChoice,
} from '../context/AppContext';
import { BackupFormatError, type BackupFile } from '../services/backup';
import { InvalidCredentialsError } from '../services/crypto';
import {
  MIN_USERNAME_LENGTH,
  UsernameTakenError,
  ValidationError,
  requireValidUsername,
} from '../services/profileService';
import { RevisionConflictError, StaleSessionError } from '../services/storage/StorageAdapter';
import { toDateKey } from '../utils/dates';

/** The stored profile is no longer the one the user has decided about */
const hasChangedMeanwhile = (error: unknown) =>
  error instanceof StaleSessionError || error instanceof RevisionConflictError;

const CARD_CLASS =
  'space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900';
const PRIMARY_BUTTON_CLASS =
  'w-full rounded-xl bg-emerald-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60';

/**
 * Restores a profile from a backup file (`restore`), with or without being signed in:
 * choose a file, enter its password, and decide what happens if the profile or its name
 * already exists on this device.
 */
export function RestoreBackupPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const {
    session,
    today,
    isAndroidApp,
    biometricAvailable,
    enableBiometricsForCurrentUser,
    readBackup,
    unlockBackup,
    restoreBackup,
    playSound,
  } = useApp();

  const [backup, setBackup] = useState<BackupFile | null>(null);
  const [password, setPassword] = useState('');
  const [opened, setOpened] = useState<OpenedBackup | null>(null);
  const [newUsername, setNewUsername] = useState('');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [offerBiometrics, setOfferBiometrics] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Locked while this page was open: do not leave a decrypted backup behind
  const signedInRef = useRef(false);
  useEffect(() => {
    if (session) signedInRef.current = true;
    else if (signedInRef.current) navigate('/auth', { replace: true });
  }, [session, navigate]);

  const handleBack = () => {
    // Leaving now could not stop the restore anymore
    if (busy) return;
    navigate(session ? '/settings' : '/auth', { replace: true });
  };
  useHardwareBackButton(handleBack);

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });

  const describeError = (err: unknown): string => {
    if (err instanceof BackupFormatError) return t(`restore.errors.${err.reason}`);
    if (err instanceof InvalidCredentialsError) return t('restore.errors.wrongPassword');
    if (err instanceof UsernameTakenError) return t('auth.errors.usernameTaken');
    if (err instanceof ValidationError) {
      return t('auth.errors.usernameTooShort', { min: MIN_USERNAME_LENGTH });
    }
    if (hasChangedMeanwhile(err)) return t('restore.errors.changedMeanwhile');
    return t('restore.errors.generic');
  };

  /** Runs one step at a time and shows its error, if any. */
  const run = async (step: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await step();
    } catch (err) {
      playSound('error');
      setError(describeError(err));
      // The situation on the device is different now, so it has to be checked again
      if (hasChangedMeanwhile(err)) setOpened(null);
    } finally {
      setBusy(false);
    }
  };

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    setBackup(null);
    setOpened(null);
    setPassword('');
    void run(async () => setBackup(await readBackup(file)));
  };

  const openToday = () => navigate(`/day/${toDateKey(today)}`, { replace: true });

  const restore = async (target: OpenedBackup, choice: RestoreChoice) => {
    if (!(await restoreBackup(target, choice))) return;
    playSound('save');
    // A restored profile never has biometric login yet, so offer it as for a new profile
    if (isAndroidApp && biometricAvailable) setOfferBiometrics(true);
    else openToday();
  };

  const handleBiometricDecision = (enable: boolean) => {
    setOfferBiometrics(false);
    void run(async () => {
      // The profile is restored either way, so a failed setup must not keep the user here
      try {
        if (enable) await enableBiometricsForCurrentUser();
      } finally {
        openToday();
      }
    });
  };

  const handleUnlock = (event: React.FormEvent) => {
    event.preventDefault();
    if (!backup) return;
    void run(async () => {
      const result = await unlockBackup(backup, password);
      if (result.conflict.kind === 'none') {
        await restore(result, { mode: 'add' });
        return;
      }
      setNewUsername('');
      setOpened(result);
    });
  };

  const handleCopy = (event: React.FormEvent) => {
    event.preventDefault();
    if (!opened) return;
    void run(async () => {
      // Checked first: restoring may ask whether to discard unsaved changes
      const username = requireValidUsername(newUsername);
      await restore(opened, { mode: 'copy', username });
    });
  };

  const conflict = opened?.conflict;
  const replaceable = conflict?.kind === 'sameProfile' && conflict.canReplace ? conflict : null;

  return (
    <PageShell title={t('restore.title')} onBack={handleBack}>
      <div className="space-y-4">
        <section className={CARD_CLASS}>
          <p className="text-sm text-slate-600 dark:text-slate-400">{t('restore.intro')}</p>
          <div>
            <input
              id="backup-file"
              type="file"
              // Android grays out files whose type the storage provider does not know
              accept={isAndroidApp ? undefined : '.json,application/json'}
              disabled={busy}
              className="peer sr-only"
              onChange={(event) => {
                handleFile(event.target.files?.[0]);
                // Otherwise choosing the same file again would do nothing
                event.target.value = '';
              }}
            />
            <label
              htmlFor="backup-file"
              className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-700 transition peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <FileUp className="h-4 w-4" />
              {t(backup ? 'restore.chooseOther' : 'restore.choose')}
            </label>
          </div>
          {backup && (
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              {t('restore.backupFrom', { date: formatDate(backup.createdAt) })}
            </p>
          )}
        </section>

        {backup && !opened && (
          <form onSubmit={handleUnlock} className={CARD_CLASS}>
            <PasswordField
              label={t('restore.passwordLabel')}
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
              autoFocus
            />
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {t('restore.passwordHint')}
            </p>
            <button type="submit" disabled={busy || !password} className={PRIMARY_BUTTON_CLASS}>
              {t(busy ? 'common.loading' : 'restore.restoreButton')}
            </button>
          </form>
        )}

        {opened && conflict && conflict.kind !== 'none' && (
          <section className={CARD_CLASS}>
            <Notice kind="info">
              {conflict.kind === 'nameTaken'
                ? t('restore.nameTaken', { username: opened.profile.username })
                : t(replaceable ? 'restore.exists' : 'restore.existsLocked', {
                    username: opened.profile.username,
                    date: formatDate(conflict.updatedAt),
                  })}
            </Notice>

            {replaceable && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmReplace(true)}
                className="w-full rounded-xl bg-rose-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60"
              >
                {t('restore.replaceButton')}
              </button>
            )}

            <form onSubmit={handleCopy} className="space-y-4">
              <div>
                <label
                  htmlFor="restore-username"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  {t('restore.newNameLabel')}
                </label>
                <input
                  id="restore-username"
                  type="text"
                  required
                  autoComplete="off"
                  value={newUsername}
                  onChange={(event) => setNewUsername(event.target.value)}
                  className={TEXT_INPUT_CLASS}
                />
              </div>
              <button
                type="submit"
                disabled={busy || !newUsername.trim()}
                className={PRIMARY_BUTTON_CLASS}
              >
                {t(busy ? 'common.loading' : 'restore.copyButton')}
              </button>
            </form>
          </section>
        )}

        {error && <Notice kind="error">{error}</Notice>}
      </div>

      <ConfirmDialog
        open={confirmReplace && replaceable !== null}
        title={t('restore.confirmTitle')}
        message={t('restore.confirmMessage', {
          backupDate: backup ? formatDate(backup.createdAt) : '',
          deviceDate: replaceable ? formatDate(replaceable.updatedAt) : '',
        })}
        confirmLabel={t('restore.replaceButton')}
        onCancel={() => setConfirmReplace(false)}
        onConfirm={() => {
          setConfirmReplace(false);
          if (!opened || !replaceable) return;
          void run(() => restore(opened, { mode: 'replace', version: replaceable.version }));
        }}
      />

      <ConfirmDialog
        open={offerBiometrics}
        destructive={false}
        title={t('auth.biometricSetupTitle')}
        message={t('auth.biometricSetupMessage')}
        confirmLabel={t('auth.biometricSetupEnable')}
        cancelLabel={t('auth.biometricSetupSkip')}
        onConfirm={() => handleBiometricDecision(true)}
        onCancel={() => handleBiometricDecision(false)}
      />
    </PageShell>
  );
}
