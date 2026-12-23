import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Plus,
  Settings,
  Star,
  Trash2,
  Utensils,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FavoritePickerModal } from '../components/FavoritePickerModal';
import { PageShell } from '../components/PageShell';
import { useApp } from '../context/AppContext';
import { generateId } from '../services/crypto';
import { calculateDayTotals, calculateMealTotals } from '../services/nutrition';
import type { Meal } from '../types/models';
import {
  formatWeekdayAndDate,
  getNextDayKey,
  getPreviousDayKey,
  parseSafeDateKey,
  toDateKey,
} from '../utils/dates';

/**
 * Daily Tracking Page (`daily-tracking-page`).
 *
 * Displays:
 * - Current weekday & date with left/right arrows (clamped to today) and calendar button
 * - Calorie consumption vs daily limit + carbs, proteins, and fats breakdown
 * - Add-meal trigger and ordered list of logged meals with delete confirmation
 */
export function DailyTrackingPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { dateKey: routeDateKey } = useParams();
  const { profile, today, favoriteMeals, deleteMeal, addFavoriteMealToDay, playSound } = useApp();

  const [mealPendingDelete, setMealPendingDelete] = useState<Meal | null>(null);
  const [favoritePickerOpen, setFavoritePickerOpen] = useState(false);

  if (!profile) return null;

  const selectedDate = parseSafeDateKey(routeDateKey, today);
  const dateKey = toDateKey(selectedDate);
  const prevDateKey = getPreviousDayKey(selectedDate);
  const nextDateKey = getNextDayKey(selectedDate, today);

  const dayLog = profile.logs[dateKey];
  const meals = dayLog?.meals ?? [];
  const totals = calculateDayTotals(dayLog);
  const dailyLimit = profile.preferences.dailyCalorieLimit;

  const percent = dailyLimit > 0 ? Math.min(100, (totals.calories / dailyLimit) * 100) : 0;
  const isOverLimit = totals.calories > dailyLimit;
  const diffCalories = Math.round(Math.abs(dailyLimit - totals.calories));

  const handleAddMeal = () => {
    playSound('click');
    const newMealId = generateId();
    navigate(`/day/${dateKey}/meal/${newMealId}`);
  };

  const handleConfirmDelete = async () => {
    if (!mealPendingDelete) return;
    const saved = await deleteMeal(dateKey, mealPendingDelete.id);
    playSound(saved ? 'delete' : 'error');
    setMealPendingDelete(null);
  };

  return (
    <PageShell
      leftSlot={
        <span className="truncate text-sm font-semibold text-emerald-700 dark:text-emerald-400">
          {profile.username}
        </span>
      }
      rightSlot={
        <>
          <button
            type="button"
            onClick={() => {
              playSound('click');
              navigate(`/favorites?date=${dateKey}`);
            }}
            aria-label={t('daily.openFavorites')}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <Star className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              playSound('click');
              navigate(`/calendar?date=${dateKey}`);
            }}
            aria-label={t('daily.openCalendar')}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <Calendar className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              playSound('click');
              navigate('/settings');
            }}
            aria-label={t('daily.openSettings')}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <Settings className="h-5 w-5" />
          </button>
        </>
      }
    >
      {/* Weekday + Date navigation bar */}
      <section
        aria-label={t('daily.title')}
        className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
      >
        <button
          type="button"
          onClick={() => {
            playSound('click');
            navigate(`/day/${prevDateKey}`);
          }}
          aria-label={t('daily.prevDay')}
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-700 transition hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>

        <div className="min-w-0 text-center">
          <h1 className="truncate text-base font-bold text-slate-900 dark:text-slate-100">
            {formatWeekdayAndDate(selectedDate, profile.preferences.language)}
          </h1>
        </div>

        <button
          type="button"
          disabled={!nextDateKey}
          onClick={() => {
            if (!nextDateKey) return;
            playSound('click');
            navigate(`/day/${nextDateKey}`);
          }}
          aria-label={t('daily.nextDay')}
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-30 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </section>

      {/* Calorie progress & macronutrient breakdown */}
      <section className="mt-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {t('daily.caloriesConsumed')}
            </p>
            <div className="mt-1 flex items-baseline gap-2">
              <span
                data-testid="daily-calories-consumed"
                className={`text-3xl font-extrabold tabular-nums ${
                  isOverLimit
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-900 dark:text-white'
                }`}
              >
                {Math.round(totals.calories)}
              </span>
              <span className="text-sm font-medium text-slate-500 dark:text-slate-400">
                {t('daily.ofLimit', { limit: dailyLimit })}
              </span>
            </div>
          </div>

          <span
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              isOverLimit
                ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300'
                : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
            }`}
          >
            {isOverLimit
              ? t('daily.overLimit', { amount: diffCalories })
              : t('daily.remaining', { amount: diffCalories })}
          </span>
        </div>

        <div className="mt-3.5 h-3 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              isOverLimit ? 'bg-rose-500' : 'bg-emerald-500'
            }`}
            style={{ width: `${percent}%` }}
          />
        </div>

        <div className="mt-5 grid grid-cols-3 gap-3">
          <div className="rounded-xl bg-amber-50/80 p-3 dark:bg-amber-950/30">
            <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
              {t('daily.carbs')}
            </p>
            <p
              data-testid="daily-carbs"
              className="mt-1 text-lg font-bold tabular-nums text-slate-900 dark:text-white"
            >
              {totals.carbs} {t('common.gramsShort')}
            </p>
          </div>
          <div className="rounded-xl bg-sky-50/80 p-3 dark:bg-sky-950/30">
            <p className="text-xs font-medium text-sky-700 dark:text-sky-300">
              {t('daily.proteins')}
            </p>
            <p
              data-testid="daily-proteins"
              className="mt-1 text-lg font-bold tabular-nums text-slate-900 dark:text-white"
            >
              {totals.proteins} {t('common.gramsShort')}
            </p>
          </div>
          <div className="rounded-xl bg-violet-50/80 p-3 dark:bg-violet-950/30">
            <p className="text-xs font-medium text-violet-700 dark:text-violet-300">
              {t('daily.fats')}
            </p>
            <p
              data-testid="daily-fats"
              className="mt-1 text-lg font-bold tabular-nums text-slate-900 dark:text-white"
            >
              {totals.fats} {t('common.gramsShort')}
            </p>
          </div>
        </div>
      </section>

      {/* Visual horizontal divider between daily summary and meals list */}
      <hr
        data-testid="daily-meals-divider"
        className="my-6 border-t border-slate-200 dark:border-slate-800"
      />

      {/* Add meal button + meal list */}
      <section>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {t('daily.mealsHeading')}
          </h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                playSound('click');
                setFavoritePickerOpen(true);
              }}
              aria-label={t('daily.addFromFavorites')}
              title={t('daily.addFromFavorites')}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 text-sm font-semibold text-amber-700 shadow-xs transition hover:bg-amber-100 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-300 dark:hover:bg-amber-900/50"
            >
              <Star className="h-4 w-4" />
              <span className="hidden sm:inline">{t('favorites.pickerButtonShort')}</span>
            </button>

            <button
              type="button"
              onClick={handleAddMeal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-700"
            >
              <Plus className="h-4 w-4" />
              {t('daily.addMeal')}
            </button>
          </div>
        </div>

        {meals.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-10 text-center dark:border-slate-700 dark:bg-slate-900/50">
            <Utensils className="mx-auto h-8 w-8 text-slate-400" />
            <p className="mt-2.5 text-sm text-slate-500 dark:text-slate-400">
              {t('daily.noMealsYet')}
            </p>
          </div>
        ) : (
          <ul className="space-y-2.5" data-testid="meal-list">
            {meals.map((meal) => {
              const mealTotals = calculateMealTotals(meal);
              return (
                <li
                  key={meal.id}
                  className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs transition hover:border-emerald-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-emerald-700"
                >
                  <button
                    type="button"
                    onClick={() => {
                      playSound('click');
                      navigate(`/day/${dateKey}/meal/${meal.id}`);
                    }}
                    className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left"
                  >
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                        {meal.isUnmodifiedFavorite && (
                          <Star
                            className="h-4 w-4 shrink-0 text-amber-500 dark:text-amber-400"
                            aria-label={t('favorites.importedBadgeAria')}
                            data-testid={`meal-favorite-star-${meal.id}`}
                          />
                        )}
                        <span className="truncate">{meal.name}</span>
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {t('daily.portionsCount', { count: meal.portions.length })}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-lg bg-slate-100 px-2.5 py-1 text-sm font-bold tabular-nums text-slate-800 dark:bg-slate-800 dark:text-slate-100">
                      {Math.round(mealTotals.calories)} {t('common.kcal')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMealPendingDelete(meal)}
                    aria-label={t('daily.deleteMealAria', { name: meal.name })}
                    className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <FavoritePickerModal
        open={favoritePickerOpen}
        favorites={favoriteMeals}
        onAddFavorite={async (fav) => {
          const added = await addFavoriteMealToDay(dateKey, fav.id);
          playSound(added ? 'save' : 'error');
        }}
        onManageFavorites={() => {
          setFavoritePickerOpen(false);
          playSound('click');
          navigate(`/favorites?date=${dateKey}`);
        }}
        onClose={() => setFavoritePickerOpen(false)}
      />

      <ConfirmDialog
        open={mealPendingDelete !== null}
        title={t('daily.deleteMealTitle')}
        message={t('daily.deleteMealMessage', { name: mealPendingDelete?.name ?? '' })}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setMealPendingDelete(null)}
      />
    </PageShell>
  );
}
