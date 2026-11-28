import { useTranslation } from 'react-i18next';

export interface ExitBackToastProps {
  visible: boolean;
  fadingOut: boolean;
}

/**
 * Subtle floating overlay pill shown on the first Android Back press from
 * `daily-tracking-page`, fading in and out over the 2-second exit window.
 */
export function ExitBackToast({ visible, fadingOut }: ExitBackToastProps) {
  const { t } = useTranslation();

  if (!visible) return null;

  return (
    <div
      data-testid="exit-back-toast"
      role="status"
      aria-live="polite"
      className={`animate-toast-fade-in pointer-events-none fixed inset-x-0 bottom-10 z-[9999] flex justify-center px-4 transition-opacity duration-300 ${
        fadingOut ? 'opacity-0' : 'opacity-100'
      }`}
    >
      <div className="rounded-full bg-slate-900/90 px-4 py-2.5 text-center text-sm font-medium text-white shadow-lg backdrop-blur-sm dark:bg-slate-100/95 dark:text-slate-900">
        {t('common.pressBackAgainToExit')}
      </div>
    </div>
  );
}
