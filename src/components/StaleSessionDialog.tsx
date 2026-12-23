import { useTranslation } from 'react-i18next';
import { useHardwareBackButton } from '../context/AppContext';

/**
 * Shown when the open profile was deleted or got another password elsewhere, e.g. in another
 * browser tab. This session can never save again, so signing in again is the only way on.
 */
export function StaleSessionDialog({ onSignIn }: { onSignIn: () => void }) {
  const { t } = useTranslation();
  useHardwareBackButton(onSignIn);

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="stale-session-title"
      aria-describedby="stale-session-message"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        <h2
          id="stale-session-title"
          className="text-lg font-semibold text-slate-900 dark:text-slate-100"
        >
          {t('staleSession.title')}
        </h2>
        <p
          id="stale-session-message"
          className="mt-1.5 text-sm text-slate-600 dark:text-slate-400"
        >
          {t('staleSession.message')}
        </p>
        <button
          type="button"
          autoFocus
          onClick={onSignIn}
          className="mt-6 w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-emerald-700"
        >
          {t('staleSession.signIn')}
        </button>
      </div>
    </div>
  );
}
