import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useHardwareBackButton } from '../context/AppContext';

export type LeaveReason = 'signOut' | 'switchUser';

export interface UnsavedChangesDialogProps {
  reason: LeaveReason;
  /** Tries to save again; resolves to `false` when saving still fails */
  onRetry: () => Promise<boolean>;
  onDiscard: () => void;
  onCancel: () => void;
}

/**
 * Asks how to continue when the active profile has changes that cannot be saved and the
 * user wants to leave it. Back and Escape cancel, so data is only discarded explicitly.
 */
export function UnsavedChangesDialog({
  reason,
  onRetry,
  onDiscard,
  onCancel,
}: UnsavedChangesDialogProps) {
  const { t } = useTranslation();
  const [retrying, setRetrying] = useState(false);

  useHardwareBackButton(onCancel);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  const handleRetry = async () => {
    setRetrying(true);
    await onRetry();
    setRetrying(false);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="unsaved-changes-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <h2
          id="unsaved-changes-title"
          className="text-lg font-semibold text-slate-900 dark:text-slate-100"
        >
          {t('saveError.dialogTitle')}
        </h2>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
          {t('saveError.dialogMessage')}
        </p>
        <div className="mt-6 flex flex-col gap-2.5">
          <button
            type="button"
            autoFocus
            disabled={retrying}
            onClick={() => void handleRetry()}
            className="rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"
          >
            {t('saveError.retry')}
          </button>
          <button
            type="button"
            disabled={retrying}
            onClick={onDiscard}
            className="rounded-xl border border-rose-300 px-4 py-2.5 text-sm font-medium text-rose-700 transition hover:bg-rose-50 disabled:opacity-60 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/60"
          >
            {t(reason === 'signOut' ? 'saveError.discardSignOut' : 'saveError.discardSwitchUser')}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </div>
  );
}
