import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * Persistent notice shown while the latest changes could not be written to storage.
 * Rendered after the page and `sticky` rather than `fixed`: it stays visible while scrolling
 * but takes up its own space at the end, so it never covers the last controls of a page.
 */
export function SaveErrorBanner({ onRetry }: { onRetry: () => Promise<unknown> }) {
  const { t } = useTranslation();
  const [retrying, setRetrying] = useState(false);

  const handleRetry = async () => {
    setRetrying(true);
    await onRetry();
    setRetrying(false);
  };

  return (
    <div
      role="alert"
      data-testid="save-error-banner"
      className="safe-pb sticky bottom-0 z-40 flex justify-center px-4"
    >
      <div className="my-3 flex w-full max-w-md items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800 shadow-lg dark:border-rose-900 dark:bg-rose-950 dark:text-rose-200">
        <AlertTriangle className="h-5 w-5 shrink-0" />
        <span className="min-w-0 flex-1">{t('saveError.banner')}</span>
        <button
          type="button"
          disabled={retrying}
          onClick={() => void handleRetry()}
          className="shrink-0 rounded-xl bg-rose-600 px-3 py-1.5 font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60"
        >
          {t('saveError.retry')}
        </button>
      </div>
    </div>
  );
}
