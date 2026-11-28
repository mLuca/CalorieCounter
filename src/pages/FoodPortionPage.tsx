import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PageShell } from '../components/PageShell';
import { useApp, useHardwareBackButton } from '../context/AppContext';
import { generateId } from '../services/crypto';
import type { FoodLookupResult } from '../services/foodFinder';
import {
  calculatePortionTotals,
  convertNutrientsBetweenUnits,
  getDefaultAmountForUnit,
} from '../services/nutrition';
import type { FoodPortion, WeightUnit } from '../types/models';
import { parseSafeDateKey, toDateKey } from '../utils/dates';

interface PortionLocationState {
  prefill?: FoodLookupResult;
}

const WEIGHT_UNITS: WeightUnit[] = ['100g', 'cup', 'tbsp'];

function parseDecimalInput(raw: string): number {
  const normalized = raw.replace(',', '.');
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return parsed;
}

/**
 * Food Portion Page (`food-portion-page`).
 *
 * - Preconfigures from Open Food Facts (`location.state.prefill`), an existing portion,
 *   or starts empty with `100g` preselected.
 * - Allows switching the reference weight unit (`100g`, `cup`, `tbsp`) and editing
 *   name, amount, calories, carbs, proteins, and fats per unit.
 * - Automatically saves changes whenever the user leaves the page.
 * - Provides a trashbin button with confirmation dialog to delete and go back.
 */
export function FoodPortionPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const { dateKey: routeDateKey, mealId, portionId } = useParams();
  const {
    profile,
    today,
    upsertPortion,
    deletePortion,
    getDraftMealName,
    playSound,
  } = useApp();

  const safeDate = parseSafeDateKey(routeDateKey, today);
  const dateKey = toDateKey(safeDate);
  const resolvedMealId = mealId ?? generateId();
  const resolvedPortionId = portionId ?? generateId();

  const prefill = (location.state as PortionLocationState | null)?.prefill;
  const existingMeal = profile?.logs[dateKey]?.meals.find((m) => m.id === resolvedMealId);
  const existingPortion = existingMeal?.portions.find((p) => p.id === resolvedPortionId);

  const [name, setName] = useState<string>(
    () => existingPortion?.name ?? prefill?.name ?? '',
  );
  const [unit, setUnit] = useState<WeightUnit>(() => existingPortion?.unit ?? '100g');
  const [amountInput, setAmountInput] = useState<string>(() =>
    String(existingPortion?.amount ?? 100),
  );
  const [caloriesInput, setCaloriesInput] = useState<string>(() =>
    String(existingPortion?.nutrientsPerUnit.calories ?? prefill?.nutrientsPer100g.calories ?? 0),
  );
  const [carbsInput, setCarbsInput] = useState<string>(() =>
    String(existingPortion?.nutrientsPerUnit.carbs ?? prefill?.nutrientsPer100g.carbs ?? 0),
  );
  const [proteinsInput, setProteinsInput] = useState<string>(() =>
    String(existingPortion?.nutrientsPerUnit.proteins ?? prefill?.nutrientsPer100g.proteins ?? 0),
  );
  const [fatsInput, setFatsInput] = useState<string>(() =>
    String(existingPortion?.nutrientsPerUnit.fats ?? prefill?.nutrientsPer100g.fats ?? 0),
  );
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);

  // Track dirty/deleted state via refs so unmount cleanup always reads fresh values
  const dirtyRef = useRef<boolean>(Boolean(existingPortion || prefill));
  const deletedRef = useRef<boolean>(false);
  const savedOnExitRef = useRef<boolean>(false);

  const buildCurrentPortion = useCallback((): FoodPortion => {
    return {
      id: resolvedPortionId,
      name: name.trim() || t('portion.untitledFood'),
      barcode: existingPortion?.barcode ?? prefill?.barcode,
      brand: existingPortion?.brand ?? prefill?.brand,
      unit,
      amount: parseDecimalInput(amountInput),
      nutrientsPerUnit: {
        calories: parseDecimalInput(caloriesInput),
        carbs: parseDecimalInput(carbsInput),
        proteins: parseDecimalInput(proteinsInput),
        fats: parseDecimalInput(fatsInput),
      },
    };
  }, [
    resolvedPortionId,
    name,
    t,
    existingPortion?.barcode,
    existingPortion?.brand,
    prefill?.barcode,
    prefill?.brand,
    unit,
    amountInput,
    caloriesInput,
    carbsInput,
    proteinsInput,
    fatsInput,
  ]);

  const latestPortionRef = useRef<FoodPortion>(buildCurrentPortion());
  useEffect(() => {
    latestPortionRef.current = buildCurrentPortion();
  }, [buildCurrentPortion]);

  const persistIfNeeded = useCallback(() => {
    if (deletedRef.current || savedOnExitRef.current) return;
    if (!dirtyRef.current && !existingPortion) return;
    savedOnExitRef.current = true;
    void upsertPortion(
      dateKey,
      resolvedMealId,
      latestPortionRef.current,
      getDraftMealName(resolvedMealId),
    );
  }, [dateKey, resolvedMealId, upsertPortion, getDraftMealName, existingPortion]);

  // Auto-save whenever the user navigates away (browser back, route change, or Back button)
  useEffect(() => {
    return () => {
      persistIfNeeded();
    };
  }, [persistIfNeeded]);

  const handleBack = useCallback(() => {
    persistIfNeeded();
    if (!deletedRef.current && dirtyRef.current) {
      playSound('save');
    }
    navigate(`/day/${dateKey}/meal/${resolvedMealId}`);
  }, [persistIfNeeded, playSound, navigate, dateKey, resolvedMealId]);

  useHardwareBackButton(handleBack, true);

  if (!profile) return null;

  const currentPortion = buildCurrentPortion();
  const computedTotals = calculatePortionTotals(currentPortion);

  const handleUnitChange = (nextUnit: WeightUnit) => {
    if (nextUnit === unit) return;
    dirtyRef.current = true;
    const converted = convertNutrientsBetweenUnits(
      {
        calories: parseDecimalInput(caloriesInput),
        carbs: parseDecimalInput(carbsInput),
        proteins: parseDecimalInput(proteinsInput),
        fats: parseDecimalInput(fatsInput),
      },
      unit,
      nextUnit,
    );
    setUnit(nextUnit);
    setAmountInput(String(getDefaultAmountForUnit(nextUnit)));
    setCaloriesInput(String(converted.calories));
    setCarbsInput(String(converted.carbs));
    setProteinsInput(String(converted.proteins));
    setFatsInput(String(converted.fats));
    playSound('click');
  };

  const handleConfirmDelete = async () => {
    deletedRef.current = true;
    setDeleteDialogOpen(false);
    if (existingPortion) {
      await deletePortion(dateKey, resolvedMealId, resolvedPortionId);
    }
    playSound('delete');
    navigate(`/day/${dateKey}/meal/${resolvedMealId}`);
  };

  const amountLabel =
    unit === '100g'
      ? t('portion.amountLabelGrams')
      : unit === 'cup'
        ? t('portion.amountLabelCup')
        : t('portion.amountLabelTbsp');

  return (
    <PageShell
      title={t('portion.title')}
      onBack={handleBack}
      rightSlot={
        <button
          type="button"
          onClick={() => setDeleteDialogOpen(true)}
          aria-label={t('portion.deleteAria')}
          className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-rose-600 transition hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/60"
        >
          <Trash2 className="h-5 w-5" />
        </button>
      }
    >
      <p className="mb-4 text-xs text-slate-500 dark:text-slate-400">
        {t('portion.autoSaveHint')}
      </p>

      <div className="space-y-4">
        {/* Name & barcode metadata */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <label
            htmlFor="portion-name"
            className="block text-sm font-medium text-slate-700 dark:text-slate-300"
          >
            {t('portion.nameLabel')}
          </label>
          <input
            id="portion-name"
            type="text"
            value={name}
            onChange={(e) => {
              dirtyRef.current = true;
              setName(e.target.value);
            }}
            placeholder={t('portion.namePlaceholder')}
            className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
          />

          {(existingPortion?.barcode || prefill?.barcode) && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono dark:bg-slate-800">
                {t('portion.barcodeBadge', {
                  barcode: existingPortion?.barcode ?? prefill?.barcode,
                })}
              </span>
              {(existingPortion?.brand || prefill?.brand) && (
                <span>{existingPortion?.brand ?? prefill?.brand}</span>
              )}
            </div>
          )}

          {/* Unit selector (100g preselected, switchable to cup or table spoon) */}
          <div className="mt-4">
            <span className="block text-sm font-medium text-slate-700 dark:text-slate-300">
              {t('portion.unitLabel')}
            </span>
            <div
              className="mt-1.5 grid grid-cols-3 gap-2"
              role="radiogroup"
              aria-label={t('portion.unitLabel')}
            >
              {WEIGHT_UNITS.map((candidate) => (
                <button
                  key={candidate}
                  type="button"
                  role="radio"
                  aria-checked={unit === candidate}
                  onClick={() => handleUnitChange(candidate)}
                  className={`rounded-xl border py-2 text-sm font-medium transition ${
                    unit === candidate
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                  }`}
                >
                  {t(`portion.units.${candidate}`)}
                </button>
              ))}
            </div>
          </div>

          {/* Amount input */}
          <div className="mt-4">
            <label
              htmlFor="portion-amount"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              {amountLabel}
            </label>
            <input
              id="portion-amount"
              type="number"
              min="0"
              step={unit === '100g' ? '1' : '0.25'}
              value={amountInput}
              onChange={(e) => {
                dirtyRef.current = true;
                setAmountInput(e.target.value);
              }}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
          </div>
        </section>

        {/* Nutrients per selected unit */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            {t('portion.nutrientsPerUnitHeading', { unit: t(`portion.units.${unit}`) })}
          </h2>

          <div className="mt-3.5 grid grid-cols-2 gap-3.5">
            <div>
              <label
                htmlFor="portion-calories"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                {t('portion.caloriesLabel')}
              </label>
              <input
                id="portion-calories"
                type="number"
                min="0"
                step="0.1"
                value={caloriesInput}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setCaloriesInput(e.target.value);
                }}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="portion-carbs"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                {t('portion.carbsLabel')}
              </label>
              <input
                id="portion-carbs"
                type="number"
                min="0"
                step="0.1"
                value={carbsInput}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setCarbsInput(e.target.value);
                }}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="portion-proteins"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                {t('portion.proteinsLabel')}
              </label>
              <input
                id="portion-proteins"
                type="number"
                min="0"
                step="0.1"
                value={proteinsInput}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setProteinsInput(e.target.value);
                }}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="portion-fats"
                className="block text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                {t('portion.fatsLabel')}
              </label>
              <input
                id="portion-fats"
                type="number"
                min="0"
                step="0.1"
                value={fatsInput}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setFatsInput(e.target.value);
                }}
                className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-emerald-500 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          </div>
        </section>

        {/* Computed totals preview */}
        <section className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/30">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-emerald-900 dark:text-emerald-200">
              {t('portion.computedHeading')}
            </span>
            <span
              data-testid="portion-computed-calories"
              className="text-lg font-extrabold tabular-nums text-emerald-700 dark:text-emerald-300"
            >
              {Math.round(computedTotals.calories)} {t('common.kcal')}
            </span>
          </div>
          <div className="mt-2 flex gap-4 text-xs text-emerald-900/80 dark:text-emerald-200/80">
            <span>
              {t('daily.carbs')}: <strong>{computedTotals.carbs}g</strong>
            </span>
            <span>
              {t('daily.proteins')}: <strong>{computedTotals.proteins}g</strong>
            </span>
            <span>
              {t('daily.fats')}: <strong>{computedTotals.fats}g</strong>
            </span>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={deleteDialogOpen}
        title={t('portion.deleteTitle')}
        message={t('portion.deleteMessage')}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteDialogOpen(false)}
      />
    </PageShell>
  );
}
