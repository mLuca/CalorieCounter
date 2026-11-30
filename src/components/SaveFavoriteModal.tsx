import { useEffect, useState } from 'react';
import { AlertTriangle, Info, Star, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHardwareBackButton } from '../context/AppContext';
import { checkFavoriteNameConflict } from '../services/favoriteMeals';
import type { FavoriteMeal, FoodPortion } from '../types/models';

export interface SaveFavoriteModalProps {
  open: boolean;
  initialName: string;
  portions: FoodPortion[];
  existingFavorites: FavoriteMeal[];
  excludeFavoriteId?: string;
  onSave: (name: string, overwriteId?: string) => Promise<void> | void;
  onClose: () => void;
}

type ModalStep =
  | { kind: 'input' }
  | { kind: 'identical'; existing: FavoriteMeal }
  | { kind: 'overwrite'; existing: FavoriteMeal; pendingName: string };

/**
 * Dialog that prompts for a favourite meal name and resolves name conflicts:
 * - No conflict -> saves immediately.
 * - Same name + identical items & portions -> shows an info notice that it already exists.
 * - Same name + different items or portions -> asks whether to overwrite the existing favourite.
 */
export function SaveFavoriteModal({
  open,
  initialName,
  portions,
  existingFavorites,
  excludeFavoriteId,
  onSave,
  onClose,
}: SaveFavoriteModalProps) {
  const { t } = useTranslation();
  const [name, setName] = useState(initialName);
  const [step, setStep] = useState<ModalStep>({ kind: 'input' });
  const [emptyNameError, setEmptyNameError] = useState(false);
  const [saving, setSaving] = useState(false);

  // Reset modal state whenever opened
  useEffect(() => {
    if (!open) return;
    setName(initialName);
    setStep({ kind: 'input' });
    setEmptyNameError(false);
    setSaving(false);
  }, [open, initialName]);

  const handleDismiss = () => {
    if (saving) return;
    if (step.kind === 'overwrite') {
      setStep({ kind: 'input' });
      return;
    }
    onClose();
  };

  useHardwareBackButton(handleDismiss, open);

  // Lock background scroll and support Escape key while open
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleDismiss();
      }
    };
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  });

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const trimmed = name.trim();
    if (!trimmed) {
      setEmptyNameError(true);
      return;
    }

    const conflict = checkFavoriteNameConflict(
      existingFavorites,
      trimmed,
      portions,
      excludeFavoriteId,
    );

    if (conflict.kind === 'identical') {
      setStep({ kind: 'identical', existing: conflict.existing });
      return;
    }

    if (conflict.kind === 'different') {
      setStep({ kind: 'overwrite', existing: conflict.existing, pendingName: trimmed });
      return;
    }

    setSaving(true);
    try {
      await onSave(trimmed);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmOverwrite = async () => {
    if (saving || step.kind !== 'overwrite') return;
    setSaving(true);
    try {
      await onSave(step.pendingName, step.existing.id);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-favorite-modal-title"
    >
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-slate-900">
        {step.kind === 'overwrite' ? (
          <div>
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-600 dark:bg-amber-950 dark:text-amber-400">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h2
                  id="save-favorite-modal-title"
                  className="text-lg font-semibold text-slate-900 dark:text-slate-100"
                >
                  {t('favorites.overwriteTitle')}
                </h2>
                <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">
                  {t('favorites.overwriteMessage', { name: step.existing.name })}
                </p>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setStep({ kind: 'input' })}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmOverwrite()}
                className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-amber-700 disabled:opacity-50"
              >
                {t('favorites.overwriteButton')}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSubmit(e)}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Star className="h-5 w-5 text-amber-500" />
                <h2
                  id="save-favorite-modal-title"
                  className="text-lg font-semibold text-slate-900 dark:text-slate-100"
                >
                  {t('favorites.saveModalTitle')}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('common.close')}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4">
              <label
                htmlFor="save-favorite-name-input"
                className="block text-sm font-medium text-slate-700 dark:text-slate-300"
              >
                {t('favorites.nameLabel')}
              </label>
              <input
                id="save-favorite-name-input"
                type="text"
                autoFocus
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setEmptyNameError(false);
                  if (step.kind === 'identical') {
                    setStep({ kind: 'input' });
                  }
                }}
                placeholder={t('favorites.namePlaceholder')}
                className={`mt-1.5 w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm outline-none focus:ring-2 dark:bg-slate-950 ${
                  emptyNameError
                    ? 'border-rose-500 text-rose-600 placeholder:text-rose-500 focus:border-rose-500 focus:ring-rose-500/20 dark:border-rose-500 dark:text-rose-400'
                    : 'border-slate-300 text-slate-900 focus:border-emerald-500 focus:ring-emerald-500/20 dark:border-slate-700 dark:text-slate-100'
                }`}
              />
              {emptyNameError && (
                <p role="alert" className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">
                  {t('favorites.nameRequired')}
                </p>
              )}
            </div>

            {step.kind === 'identical' && (
              <div
                role="status"
                className="mt-3.5 flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-3 text-sm text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/50 dark:text-sky-200"
              >
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{t('favorites.alreadyExistsMessage', { name: step.existing.name })}</span>
              </div>
            )}

            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {step.kind === 'identical' ? t('common.close') : t('common.cancel')}
              </button>
              {step.kind !== 'identical' && (
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  {t('common.save')}
                </button>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
