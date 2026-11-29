import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Loader2, PenLine, ScanBarcode, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PageShell } from '../components/PageShell';
import { useApp, useHardwareBackButton } from '../context/AppContext';
import { generateId } from '../services/crypto';
import { searchCachedFoods } from '../services/foodCache';
import type { FoodLookupResult } from '../services/foodFinder';
import {
  calculatePortionTotals,
  convertNutrientsBetweenUnits,
  getDefaultAmountForUnit,
} from '../services/nutrition';
import type {
  CachedFoodItem,
  FoodPortion,
  NutrientProfile,
  WeightUnit,
} from '../types/models';
import { parseSafeDateKey, toDateKey } from '../utils/dates';

interface PortionLocationState {
  prefill?: FoodLookupResult;
}

const WEIGHT_UNITS: WeightUnit[] = ['100g', 'cup', 'tbsp', 'portion'];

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
 * - For barcode-identified items:
 *   - If Open Food Facts provides Portion/serving data, `Portion` is preselected.
 *   - If Open Food Facts has no Portion/serving data, `100g` is preselected and the
 *     `Portion` button is deactivated functionally and visibly.
 * - Typing a food name shows a substring-matched autocomplete dropdown of locally cached
 *   foods. Selecting a barcode-sourced cached item re-queries Open Food Facts for fresh
 *   nutrients (falling back to cached values if offline); selecting a manual cached item
 *   fills the last-saved nutrient values directly.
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
    cachedFoods,
    lookupBarcode,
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

  // When a fresh barcode lookup includes serving/portion data, preselect `portion` (amount 1)
  const initialHasPrefillPortion = Boolean(!existingPortion && prefill?.nutrientsPerPortion);
  const initialUnit: WeightUnit =
    existingPortion?.unit ?? (initialHasPrefillPortion ? 'portion' : '100g');
  const initialNutrients: NutrientProfile = existingPortion?.nutrientsPerUnit ??
    (initialHasPrefillPortion && prefill?.nutrientsPerPortion
      ? prefill.nutrientsPerPortion
      : prefill?.nutrientsPer100g) ?? { calories: 0, carbs: 0, proteins: 0, fats: 0 };

  const [name, setName] = useState<string>(
    () => existingPortion?.name ?? prefill?.name ?? '',
  );
  const [barcode, setBarcode] = useState<string | undefined>(
    () => existingPortion?.barcode ?? prefill?.barcode,
  );
  const [brand, setBrand] = useState<string | undefined>(
    () => existingPortion?.brand ?? prefill?.brand,
  );
  const [servingSize, setServingSize] = useState<string | undefined>(
    () => existingPortion?.servingSize ?? prefill?.servingSize,
  );
  const [dbNutrientsPer100g, setDbNutrientsPer100g] = useState<NutrientProfile | undefined>(
    () => existingPortion?.dbNutrientsPer100g ?? prefill?.nutrientsPer100g,
  );
  const [dbNutrientsPerPortion, setDbNutrientsPerPortion] = useState<
    NutrientProfile | undefined
  >(() => existingPortion?.dbNutrientsPerPortion ?? prefill?.nutrientsPerPortion);

  const [unit, setUnit] = useState<WeightUnit>(() => initialUnit);
  const [amountInput, setAmountInput] = useState<string>(() =>
    String(existingPortion?.amount ?? getDefaultAmountForUnit(initialUnit)),
  );
  const [caloriesInput, setCaloriesInput] = useState<string>(() =>
    String(initialNutrients.calories),
  );
  const [carbsInput, setCarbsInput] = useState<string>(() => String(initialNutrients.carbs));
  const [proteinsInput, setProteinsInput] = useState<string>(() =>
    String(initialNutrients.proteins),
  );
  const [fatsInput, setFatsInput] = useState<string>(() => String(initialNutrients.fats));
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [refreshingFromDb, setRefreshingFromDb] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState<string | null>(null);

  // Barcode items without database portion data disable the `Portion` unit functionally & visibly
  const isPortionDisabled = Boolean(barcode) && !dbNutrientsPerPortion;

  // Track dirty/deleted state via refs so unmount cleanup always reads fresh values
  const dirtyRef = useRef<boolean>(Boolean(existingPortion || prefill));
  const deletedRef = useRef<boolean>(false);
  const savedOnExitRef = useRef<boolean>(false);
  const nameFieldWrapperRef = useRef<HTMLDivElement | null>(null);

  const suggestions = useMemo(
    () => searchCachedFoods(cachedFoods, name),
    [cachedFoods, name],
  );

  // Close autocomplete dropdown on outside click
  useEffect(() => {
    if (!suggestionsOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        nameFieldWrapperRef.current &&
        !nameFieldWrapperRef.current.contains(event.target as Node)
      ) {
        setSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [suggestionsOpen]);

  const buildCurrentPortion = useCallback((): FoodPortion => {
    return {
      id: resolvedPortionId,
      name: name.trim() || t('portion.untitledFood'),
      barcode,
      brand,
      unit,
      amount: parseDecimalInput(amountInput),
      nutrientsPerUnit: {
        calories: parseDecimalInput(caloriesInput),
        carbs: parseDecimalInput(carbsInput),
        proteins: parseDecimalInput(proteinsInput),
        fats: parseDecimalInput(fatsInput),
      },
      servingSize,
      dbNutrientsPer100g,
      dbNutrientsPerPortion,
    };
  }, [
    resolvedPortionId,
    name,
    t,
    barcode,
    brand,
    unit,
    amountInput,
    caloriesInput,
    carbsInput,
    proteinsInput,
    fatsInput,
    servingSize,
    dbNutrientsPer100g,
    dbNutrientsPerPortion,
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

  const applyNutrientInputs = (nutrients: NutrientProfile) => {
    setCaloriesInput(String(nutrients.calories));
    setCarbsInput(String(nutrients.carbs));
    setProteinsInput(String(nutrients.proteins));
    setFatsInput(String(nutrients.fats));
  };

  /**
   * Populates the form when a cached food item is chosen from the substring dropdown:
   * - Barcode-cached items re-query Open Food Facts for up-to-date nutrients first,
   *   preselecting `Portion` if portion data is returned (or `100g` with `Portion`
   *   deactivated when unavailable), and falling back to cached values if offline.
   * - Manual-cached items fill the last saved unit and nutrient values directly.
   */
  const handleSelectCachedFood = async (item: CachedFoodItem) => {
    setSuggestionsOpen(false);
    setRefreshNotice(null);
    dirtyRef.current = true;

    if (item.source === 'barcode' && item.barcode) {
      setName(item.name);
      setBarcode(item.barcode);
      setBrand(item.brand);
      setRefreshingFromDb(true);

      try {
        const fresh = await lookupBarcode(item.barcode);
        setName(fresh.name);
        setBarcode(fresh.barcode);
        setBrand(fresh.brand);
        setServingSize(fresh.servingSize);
        setDbNutrientsPer100g(fresh.nutrientsPer100g);
        setDbNutrientsPerPortion(fresh.nutrientsPerPortion);

        if (fresh.nutrientsPerPortion) {
          setUnit('portion');
          setAmountInput('1');
          applyNutrientInputs(fresh.nutrientsPerPortion);
        } else {
          setUnit('100g');
          setAmountInput('100');
          applyNutrientInputs(fresh.nutrientsPer100g);
        }
        playSound('scan');
      } catch {
        // Offline / lookup failed -> use locally cached values so tracking stays uninterrupted
        const fallbackHasPortion = Boolean(item.dbNutrientsPerPortion);
        const fallbackUnit: WeightUnit =
          item.unit === 'portion' && !fallbackHasPortion ? '100g' : item.unit;

        setName(item.name);
        setBarcode(item.barcode);
        setBrand(item.brand);
        setServingSize(item.servingSize);
        setDbNutrientsPer100g(item.dbNutrientsPer100g);
        setDbNutrientsPerPortion(item.dbNutrientsPerPortion);
        setUnit(fallbackUnit);
        setAmountInput(String(getDefaultAmountForUnit(fallbackUnit)));
        applyNutrientInputs(item.nutrientsPerUnit);
        setRefreshNotice(t('portion.offlineFallbackNotice'));
        playSound('click');
      } finally {
        setRefreshingFromDb(false);
      }
      return;
    }

    // Manual cached food -> fill exact values inputted the last time
    setName(item.name);
    setBarcode(undefined);
    setBrand(undefined);
    setServingSize(undefined);
    setDbNutrientsPer100g(undefined);
    setDbNutrientsPerPortion(undefined);
    setUnit(item.unit);
    setAmountInput(String(getDefaultAmountForUnit(item.unit)));
    applyNutrientInputs(item.nutrientsPerUnit);
    playSound('click');
  };

  const handleUnitChange = (nextUnit: WeightUnit) => {
    if (nextUnit === unit) return;
    if (nextUnit === 'portion' && isPortionDisabled) return;

    dirtyRef.current = true;

    let nextNutrients: NutrientProfile;
    if (nextUnit === 'portion' && dbNutrientsPerPortion) {
      nextNutrients = { ...dbNutrientsPerPortion };
    } else if (unit === 'portion' && dbNutrientsPer100g) {
      // Switching away from database Portion -> derive from exact database per-100g baseline
      nextNutrients = convertNutrientsBetweenUnits(dbNutrientsPer100g, '100g', nextUnit);
    } else {
      nextNutrients = convertNutrientsBetweenUnits(
        {
          calories: parseDecimalInput(caloriesInput),
          carbs: parseDecimalInput(carbsInput),
          proteins: parseDecimalInput(proteinsInput),
          fats: parseDecimalInput(fatsInput),
        },
        unit,
        nextUnit,
      );
    }

    setUnit(nextUnit);
    setAmountInput(String(getDefaultAmountForUnit(nextUnit)));
    applyNutrientInputs(nextNutrients);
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
        : unit === 'tbsp'
          ? t('portion.amountLabelTbsp')
          : t('portion.amountLabelPortion');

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
        {/* Name, substring autocomplete dropdown & barcode metadata */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div ref={nameFieldWrapperRef} className="relative">
            <label
              htmlFor="portion-name"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              {t('portion.nameLabel')}
            </label>
            <input
              id="portion-name"
              type="text"
              autoComplete="off"
              role="combobox"
              aria-expanded={suggestionsOpen && suggestions.length > 0}
              aria-autocomplete="list"
              aria-controls="food-cache-suggestions"
              value={name}
              onFocus={() => {
                if (name.trim().length > 0) setSuggestionsOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setSuggestionsOpen(false);
              }}
              onChange={(e) => {
                dirtyRef.current = true;
                setRefreshNotice(null);
                setName(e.target.value);
                setSuggestionsOpen(e.target.value.trim().length > 0);
              }}
              placeholder={t('portion.namePlaceholder')}
              className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />

            {suggestionsOpen && suggestions.length > 0 && (
              <ul
                id="food-cache-suggestions"
                role="listbox"
                className="absolute z-20 mt-1.5 max-h-60 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
              >
                {suggestions.map((item) => (
                  <li key={item.key} role="option" aria-selected={false}>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => void handleSelectCachedFood(item)}
                      className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-sm transition hover:bg-emerald-50 dark:hover:bg-emerald-950/50"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                          {item.name}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                          {item.source === 'barcode' ? (
                            <ScanBarcode className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <PenLine className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          )}
                          <span className="truncate">
                            {item.brand
                              ? item.brand
                              : item.source === 'barcode'
                                ? t('portion.cachedSourceBarcode')
                                : t('portion.cachedSourceManual')}
                          </span>
                        </p>
                      </div>
                      <span className="shrink-0 text-xs font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                        {Math.round(item.nutrientsPerUnit.calories)} {t('common.kcal')} /{' '}
                        {t(`portion.units.${item.unit}`)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {refreshingFromDb && (
            <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>{t('portion.refreshingNutrients')}</span>
            </div>
          )}

          {refreshNotice && (
            <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">{refreshNotice}</p>
          )}

          {(barcode || servingSize) && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              {barcode && (
                <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono dark:bg-slate-800">
                  {t('portion.barcodeBadge', { barcode })}
                </span>
              )}
              {brand && <span>{brand}</span>}
              {servingSize && (
                <span
                  data-testid="serving-size-badge"
                  className="rounded-md bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                >
                  {t('portion.servingSizeBadge', { size: servingSize })}
                </span>
              )}
            </div>
          )}

          {/* Unit selector (100g / cup / tbsp / portion; Portion disabled when barcode lacks portion info) */}
          <div className="mt-4">
            <span className="block text-sm font-medium text-slate-700 dark:text-slate-300">
              {t('portion.unitLabel')}
            </span>
            <div
              className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4"
              role="radiogroup"
              aria-label={t('portion.unitLabel')}
            >
              {WEIGHT_UNITS.map((candidate) => {
                const disabled = candidate === 'portion' && isPortionDisabled;
                const selected = unit === candidate;
                return (
                  <button
                    key={candidate}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={disabled}
                    aria-disabled={disabled}
                    onClick={() => handleUnitChange(candidate)}
                    className={`rounded-xl border py-2 text-sm font-medium transition ${
                      disabled
                        ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400 opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-600'
                        : selected
                          ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                    }`}
                  >
                    {t(`portion.units.${candidate}`)}
                  </button>
                );
              })}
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
