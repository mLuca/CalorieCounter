import type { ReactNode } from 'react';

const STYLES = {
  error:
    'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300',
  success:
    'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200',
  info: 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200',
};

/** Short message inside a page. Errors and results are announced by screen readers. */
export function Notice({ kind, children }: { kind: keyof typeof STYLES; children: ReactNode }) {
  return (
    <div
      role={kind === 'error' ? 'alert' : kind === 'success' ? 'status' : undefined}
      className={`rounded-xl border px-3.5 py-2.5 text-sm ${STYLES[kind]}`}
    >
      {children}
    </div>
  );
}
