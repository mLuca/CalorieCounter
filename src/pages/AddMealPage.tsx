import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Check, Loader2, Plus, ScanBarcode } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { PageShell } from '../components/PageShell';
import { useApp, useHardwareBackButton } from '../context/AppContext';
import { generateId } from '../services/crypto';
import {
  FoodLookupNetworkError,
  FoodLookupServiceUnavailableError,
  FoodLookupTimeoutError,
  FoodNotFoundError,
} from '../services/foodFinder';
import { calculateMealTotals, calculatePortionTotals } from '../services/nutrition';
import type { Meal } from '../types/models';
import { parseSafeDateKey, toDateKey } from '../utils/dates';

/**
 * Add / Edit Meal Page (`add-meal-page`).
 *
 * - Preconfigures with saved meal data when opened from an existing meal.
 * - Provides a barcode scanner button that resolves nutrients via Open Food Facts
 *   and opens `food-portion-page` prefilled with the identified product.
 * - Provides a `+` button that opens an empty `food-portion-page` for manual entry.
 */
export function AddMealPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { dateKey: routeDateKey, mealId } = useParams();
  const {
    profile,
    today,
    upsertMeal,
    getDraftMealName,
    setDraftMealName,
    clearDraftMealName,
    lookupBarcode,
    playSound,
  } = useApp();

  const safeDate = parseSafeDateKey(routeDateKey, today);
  const dateKey = toDateKey(safeDate);
  const resolvedMealId = mealId ?? generateId();

  const existingMeals = profile?.logs[dateKey]?.meals ?? [];
  const existingMeal = existingMeals.find((m) => m.id === resolvedMealId);

  const [mealName, setMealName] = useState<string>(() => {
    const draft = getDraftMealName(resolvedMealId);
    if (draft !== undefined) return draft;
    if (existingMeal && !existingMeal.isAutoNamed) return existingMeal.name;
    return '';
  });
  const [scannerOpen, setScannerOpen] = useState(false);
  const [lookupPending, setLookupPending] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);

  useEffect(() => {
    if (!existingMeal) return;
    if (existingMeal.isAutoNamed) {
      if (!getDraftMealName(resolvedMealId)) {
        setMealName('');
      }
    } else {
      setMealName(existingMeal.name);
    }
  }, [existingMeal, resolvedMealId, getDraftMealName]);

  const portions = existingMeal?.portions ?? [];
  const totals = existingMeal
    ? calculateMealTotals(existingMeal)
    : { calories: 0, carbs: 0, proteins: 0, fats: 0 };

  const handleNameChange = (nextName: string) => {
    setMealName(nextName);
    setDraftMealName(resolvedMealId, nextName);
  };

  /**
   * Commits meal name changes (or creates a named meal) before returning to `daily-tracking-page`.
   * - If the user entered a name or picked a preset, preserves that exact name (`isAutoNamed: false`).
   * - If left blank, defaults to the single food item's name when there is exactly 1 item,
   *   otherwise defaults to the generic localized "Mahlzeit <Number>" (`isAutoNamed: true`).
   * - If a brand-new meal has neither a custom name nor any portions, leaves the day unchanged.
   */
  const commitAndReturn = async () => {
    const trimmedName = mealName.trim();
    const shouldSave = Boolean(existingMeal || portions.length > 0 || trimmedName.length > 0);

    if (shouldSave) {
      const now = new Date().toISOString();
      const existingIndex = existingMeal
        ? existingMeals.findIndex((m) => m.id === existingMeal.id)
        : -1;
      const mealNumber = existingIndex >= 0 ? existingIndex + 1 : existingMeals.length + 1;

      const isAutoNamed = trimmedName.length === 0;
      const resolvedName = isAutoNamed
        ? portions.length === 1 && portions[0].name.trim()
          ? portions[0].name.trim()
          : t('meal.defaultName', { index: mealNumber })
        : trimmedName;

      const nextMeal: Meal = {
        id: resolvedMealId,
        name: resolvedName,
        isAutoNamed,
        portions,
        createdAt: existingMeal?.createdAt ?? now,
        updatedAt: now,
      };
      await upsertMeal(dateKey, nextMeal);
      clearDraftMealName(resolvedMealId);
      playSound('save');
    }

    navigate(`/day/${dateKey}`);
  };

  useHardwareBackButton(() => {
    void commitAndReturn();
  }, Boolean(profile));

  if (!profile) return null;

  const handleOpenEmptyPortion = () => {
    setDraftMealName(resolvedMealId, mealName);
    playSound('click');
    const portionId = generateId();
    navigate(`/day/${dateKey}/meal/${resolvedMealId}/portion/${portionId}`);
  };

  const handleBarcodeDetected = async (barcode: string) => {
    setScannerOpen(false);
    setLookupError(null);
    setLookupPending(true);
    setDraftMealName(resolvedMealId, mealName);

    try {
      const result = await lookupBarcode(barcode);
      playSound('scan');
      const portionId = generateId();
      navigate(`/day/${dateKey}/meal/${resolvedMealId}/portion/${portionId}`, {
        state: { prefill: result },
      });
    } catch (err) {
      playSound('error');
      if (err instanceof FoodNotFoundError) {
        setLookupError(t('meal.foodNotFound', { barcode }));
      } else if (err instanceof FoodLookupServiceUnavailableError) {
        setLookupError(
          t('meal.foodLookupServiceUnavailable', { status: err.status ?? '503' }),
        );
      } else if (err instanceof FoodLookupTimeoutError) {
        setLookupError(t('meal.foodLookupTimeout'));
      } else if (err instanceof FoodLookupNetworkError && err.isOffline) {
        setLookupError(t('meal.foodLookupOffline'));
      } else {
        setLookupError(t('meal.foodLookupError'));
      }
    } finally {
      setLookupPending(false);
    }
  };

  const presetNames = [
    t('meal.presets.breakfast'),
    t('meal.presets.lunch'),
    t('meal.presets.dinner'),
    t('meal.presets.snack'),
  ];

  return (
    <PageShell
      title={existingMeal ? t('meal.editTitle') : t('meal.addTitle')}
      onBack={() => void commitAndReturn()}
      rightSlot={
        <button
          type="button"
          onClick={() => void commitAndReturn()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-sm font-semibold text-white transition hover:bg-emerald-700"
        >
          <Check className="h-4 w-4" />
          {t('meal.doneButton')}
        </button>
      }
    >
      {/* Meal name & quick presets */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <label
          htmlFor="meal-name-input"
          className="block text-sm font-medium text-slate-700 dark:text-slate-300"
        >
          {t('meal.nameLabel')}
        </label>
        <input
          id="meal-name-input"
          type="text"
          value={mealName}
          onChange={(e) => handleNameChange(e.target.value)}
          placeholder={
            existingMeal?.isAutoNamed ? existingMeal.name : t('meal.namePlaceholder')
          }
          className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
        />

        <div className="mt-3 flex flex-wrap gap-2">
          {presetNames.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => handleNameChange(preset)}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                mealName === preset
                  ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                  : 'border-slate-200 text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:text-slate-400'
              }`}
            >
              {preset}
            </button>
          ))}
        </div>
      </section>

      {/* Food portions list with Barcode Scanner & Manual '+' icons */}
      <section className="mt-5">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            {t('meal.portionsHeading')}
          </h2>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setLookupError(null);
                setScannerOpen(true);
              }}
              aria-label={t('meal.scanBarcode')}
              title={t('meal.scanBarcode')}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
            >
              <ScanBarcode className="h-5 w-5" />
              <span className="hidden sm:inline">{t('meal.scanBarcode')}</span>
            </button>

            <button
              type="button"
              onClick={handleOpenEmptyPortion}
              aria-label={t('meal.addManual')}
              title={t('meal.addManual')}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs transition hover:bg-emerald-700"
            >
              <Plus className="h-5 w-5" />
            </button>
          </div>
        </div>

        {lookupPending && (
          <div className="mb-3 flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>{t('meal.lookingUpFood')}</span>
          </div>
        )}

        {lookupError && (
          <div
            role="alert"
            className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300"
          >
            {lookupError}
          </div>
        )}

        {portions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white/70 px-6 py-10 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900/50 dark:text-slate-400">
            {t('meal.emptyPortions')}
          </div>
        ) : (
          <ul className="space-y-2.5" data-testid="portion-list">
            {portions.map((portion) => {
              const pTotals = calculatePortionTotals(portion);
              const unitLabel =
                portion.unit === '100g'
                  ? `${portion.amount} g`
                  : `${portion.amount} × ${t(`portion.units.${portion.unit}`)}`;

              return (
                <li key={portion.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftMealName(resolvedMealId, mealName);
                      playSound('click');
                      navigate(
                        `/day/${dateKey}/meal/${resolvedMealId}/portion/${portion.id}`,
                      );
                    }}
                    className="flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-xs transition hover:border-emerald-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-emerald-700"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
                        {portion.name}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {unitLabel} · {t('daily.carbs')}: {pTotals.carbs}g · {t('daily.proteins')}:{' '}
                        {pTotals.proteins}g · {t('daily.fats')}: {pTotals.fats}g
                      </p>
                    </div>
                    <span className="shrink-0 rounded-lg bg-slate-100 px-2.5 py-1 text-sm font-bold tabular-nums text-slate-800 dark:bg-slate-800 dark:text-slate-100">
                      {Math.round(pTotals.calories)} {t('common.kcal')}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Meal totals summary bar */}
      {portions.length > 0 && (
        <section className="mt-5 rounded-2xl border border-slate-200 bg-slate-100/80 p-4 dark:border-slate-800 dark:bg-slate-900/80">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-700 dark:text-slate-300">
              {t('meal.totalLabel')}
            </span>
            <span
              data-testid="meal-total-calories"
              className="text-lg font-bold tabular-nums text-emerald-700 dark:text-emerald-400"
            >
              {Math.round(totals.calories)} {t('common.kcal')}
            </span>
          </div>
          <div className="mt-2 flex gap-4 text-xs text-slate-600 dark:text-slate-400">
            <span>
              {t('daily.carbs')}: <strong>{totals.carbs}g</strong>
            </span>
            <span>
              {t('daily.proteins')}: <strong>{totals.proteins}g</strong>
            </span>
            <span>
              {t('daily.fats')}: <strong>{totals.fats}g</strong>
            </span>
          </div>
        </section>
      )}

      <BarcodeScannerModal
        open={scannerOpen}
        onDetected={(code) => void handleBarcodeDetected(code)}
        onClose={() => setScannerOpen(false)}
      />
    </PageShell>
  );
}
