import React from 'react';
import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export interface PageShellProps {
  title?: string;
  onBack?: () => void;
  leftSlot?: React.ReactNode;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
}

/**
 * Mobile-first page shell with sticky top header and clean centered container
 * that scales smoothly from Android phones to desktop browsers.
 */
export function PageShell({
  title,
  onBack,
  leftSlot,
  rightSlot,
  children,
}: PageShellProps) {
  const { t } = useTranslation();

  return (
    <div className="safe-pb safe-px min-h-dvh bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="safe-pt sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md dark:border-slate-800/80 dark:bg-slate-900/90">
        <div className="mx-auto flex h-14 max-w-2xl items-center justify-between gap-2 px-4">
          <div className="flex min-w-0 items-center gap-2">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label={t('common.back')}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            )}
            {leftSlot}
            {title && (
              <h1 className="truncate text-base font-semibold text-slate-900 dark:text-slate-100">
                {title}
              </h1>
            )}
          </div>
          {rightSlot && <div className="flex shrink-0 items-center gap-1.5">{rightSlot}</div>}
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 pb-10 pt-5">{children}</main>
    </div>
  );
}
