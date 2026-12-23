import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Search, Star, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PageShell } from '../components/PageShell';
import { useApp, useHardwareBackButton } from '../context/AppContext';
import { generateId } from '../services/crypto';
import { filterFavoriteMeals } from '../services/favoriteMeals';
import { calculateMealTotals } from '../services/nutrition';
import type { FavoriteMeal } from '../types/models';
import { parseSafeDateKey, toDateKey } from '../utils/dates';

/**
 * Dedicated Favourite Meals Manager (`favorites-page`).
 *
 * - Lists all saved favourite meals with search, calories, and macro breakdown.
 * - Provides `+ New Favourite` to create a favourite from scratch using the meal editor.
 * - Tapping any favourite opens the meal editor in favourite mode; trash icon deletes with confirmation.
 */
export function FavoritesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { profile, today, favoriteMeals, deleteFavoriteMeal, playSound } = useApp();

  const [query, setQuery] = useState('');
  const [pendingDelete, setPendingDelete] = useState<FavoriteMeal | null>(null);

  const returnDateKey = toDateKey(parseSafeDateKey(searchParams.get('date') ?? undefined, today));

  const handleBack = () => {
    playSound('click');
    navigate(`/day/${returnDateKey}`);
  };

  useHardwareBackButton(handleBack, Boolean(profile));

  const filteredFavorites = useMemo(
    () => filterFavoriteMeals(favoriteMeals, query),
    [favoriteMeals, query],
  );

  if (!profile) return null;

  const handleCreateFavorite = () => {
    playSound('click');
    const newFavoriteId = generateId();
    navigate(`/favorites/${newFavoriteId}?date=${returnDateKey}`);
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    const saved = await deleteFavoriteMeal(pendingDelete.id);
    playSound(saved ? 'delete' : 'error');
    setPendingDelete(null);
  };

  return (
    <PageShell
      title={t('favorites.title')}
      onBack={handleBack}
      rightSlot={
        <button
          type="button"
          onClick={handleCreateFavorite}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-700"
        >
          <Plus className="h-4 w-4" />
          {t('favorites.newButton')}
        </button>
      }
    >
      {favoriteMeals.length > 0 && (
        <div className="mb-4 relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('favorites.searchPlaceholder')}
            aria-label={t('favorites.searchPlaceholder')}
            className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-900 shadow-xs outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
          />
        </div>
      )}

      {favoriteMeals.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-12 text-center dark:border-slate-700 dark:bg-slate-900/50">
          <Star className="mx-auto h-9 w-9 text-slate-400" />
          <p className="mt-3 text-sm font-semibold text-slate-700 dark:text-slate-300">
            {t('favorites.emptyTitle')}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {t('favorites.emptyDescription')}
          </p>
          <button
            type="button"
            onClick={handleCreateFavorite}
            className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-700"
          >
            <Plus className="h-4 w-4" />
            {t('favorites.newButton')}
          </button>
        </div>
      ) : filteredFavorites.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-10 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400">
          {t('favorites.noSearchResults')}
        </div>
      ) : (
        <ul className="space-y-2.5" data-testid="favorites-list">
          {filteredFavorites.map((fav) => {
            const totals = calculateMealTotals(fav);
            return (
              <li
                key={fav.id}
                className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs transition hover:border-emerald-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-emerald-700"
              >
                <button
                  type="button"
                  onClick={() => {
                    playSound('click');
                    navigate(`/favorites/${fav.id}?date=${returnDateKey}`);
                  }}
                  className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
                      {fav.name}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {t('daily.portionsCount', { count: fav.portions.length })} ·{' '}
                      {t('daily.carbs')}: {totals.carbs}g · {t('daily.proteins')}:{' '}
                      {totals.proteins}g · {t('daily.fats')}: {totals.fats}g
                    </p>
                  </div>
                  <span className="shrink-0 rounded-lg bg-slate-100 px-2.5 py-1 text-sm font-bold tabular-nums text-slate-800 dark:bg-slate-800 dark:text-slate-100">
                    {Math.round(totals.calories)} {t('common.kcal')}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setPendingDelete(fav)}
                  aria-label={t('favorites.deleteAria', { name: fav.name })}
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={pendingDelete !== null}
        title={t('favorites.deleteTitle')}
        message={t('favorites.deleteMessage', { name: pendingDelete?.name ?? '' })}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setPendingDelete(null)}
      />
    </PageShell>
  );
}
