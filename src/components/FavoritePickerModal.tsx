import { useEffect, useMemo, useState } from 'react';
import { Check, Plus, Search, Settings2, Star, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHardwareBackButton } from '../context/AppContext';
import { filterFavoriteMeals } from '../services/favoriteMeals';
import { calculateMealTotals } from '../services/nutrition';
import type { FavoriteMeal } from '../types/models';

export interface FavoritePickerModalProps {
  open: boolean;
  favorites: FavoriteMeal[];
  onAddFavorite: (favorite: FavoriteMeal) => Promise<void> | void;
  onManageFavorites: () => void;
  onClose: () => void;
}

/**
 * Scrollable overlay modal for quickly adding one or multiple favourite meals to the
 * currently selected day. Each row features a dedicated `+` button that adds an
 * independent copy immediately without closing the modal.
 */
export function FavoritePickerModal({
  open,
  favorites,
  onAddFavorite,
  onManageFavorites,
  onClose,
}: FavoritePickerModalProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [addedCounts, setAddedCounts] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setAddedCounts({});
  }, [open]);

  useHardwareBackButton(onClose, open);

  // Lock background scroll and close on Escape while open
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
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
  }, [open, onClose]);

  const filteredFavorites = useMemo(
    () => filterFavoriteMeals(favorites, query),
    [favorites, query],
  );

  if (!open) return null;

  const handleAdd = async (favorite: FavoriteMeal) => {
    await onAddFavorite(favorite);
    setAddedCounts((prev) => ({
      ...prev,
      [favorite.id]: (prev[favorite.id] ?? 0) + 1,
    }));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="favorite-picker-title"
      data-testid="favorite-picker-modal"
    >
      <div className="flex max-h-[82dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
        {/* Modal header */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex min-w-0 items-center gap-2">
            <Star className="h-5 w-5 shrink-0 text-amber-500" />
            <h2
              id="favorite-picker-title"
              className="truncate text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              {t('favorites.pickerTitle')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Search bar when favourites exist */}
        {favorites.length > 0 && (
          <div className="border-b border-slate-100 px-5 py-3 dark:border-slate-800/80">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('favorites.searchPlaceholder')}
                aria-label={t('favorites.searchPlaceholder')}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>
        )}

        {/* Scrollable favourites list */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4">
          {favorites.length === 0 ? (
            <div className="py-8 text-center">
              <Star className="mx-auto h-9 w-9 text-slate-300 dark:text-slate-600" />
              <p className="mt-3 text-sm font-medium text-slate-700 dark:text-slate-300">
                {t('favorites.emptyTitle')}
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {t('favorites.emptyPickerHint')}
              </p>
              <button
                type="button"
                onClick={onManageFavorites}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-700"
              >
                <Plus className="h-4 w-4" />
                {t('favorites.createFirst')}
              </button>
            </div>
          ) : filteredFavorites.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
              {t('favorites.noSearchResults')}
            </p>
          ) : (
            <ul className="space-y-2.5" data-testid="favorite-picker-list">
              {filteredFavorites.map((fav) => {
                const totals = calculateMealTotals(fav);
                const addedCount = addedCounts[fav.id] ?? 0;

                return (
                  <li
                    key={fav.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-950/60"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
                          {fav.name}
                        </p>
                        {addedCount > 0 && (
                          <span
                            data-testid={`favorite-added-badge-${fav.id}`}
                            className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300"
                          >
                            <Check className="h-3 w-3" />
                            {addedCount > 1 ? `×${addedCount}` : t('favorites.addedShort')}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {t('daily.portionsCount', { count: fav.portions.length })} ·{' '}
                        {Math.round(totals.calories)} {t('common.kcal')}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-400 dark:text-slate-500">
                        {t('daily.carbs')}: {totals.carbs}g · {t('daily.proteins')}:{' '}
                        {totals.proteins}g · {t('daily.fats')}: {totals.fats}g
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleAdd(fav)}
                      aria-label={t('favorites.addToDayAria', { name: fav.name })}
                      title={t('favorites.addToDayAria', { name: fav.name })}
                      className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs transition hover:bg-emerald-700 active:scale-95"
                    >
                      <Plus className="h-5 w-5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          {favorites.length > 0 ? (
            <button
              type="button"
              onClick={onManageFavorites}
              className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <Settings2 className="h-3.5 w-3.5" />
              {t('favorites.manageButton')}
            </button>
          ) : (
            <span />
          )}

          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white transition hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
          >
            {t('meal.doneButton')}
          </button>
        </div>
      </div>
    </div>
  );
}
