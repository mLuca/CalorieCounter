import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Check, Loader2, PenLine, ScanBarcode, Search, Trash2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PageShell } from '../components/PageShell';
import { useApp, useHardwareBackButton } from '../context/AppContext';
import { generateId } from '../services/crypto';
import { searchCachedFoods } from '../services/foodCache';
import {
  FoodLookupNetworkError,
  FoodLookupServiceUnavailableError,
  FoodLookupTimeoutError,
  FoodNotFoundError,
  type FoodLookupResult,
} from '../services/foodFinder';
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
 * Formats an Open Food Facts search result label as `<Name> (<Brand>)` when a brand exists.
 */
function formatSearchResultTitle(item: FoodLookupResult): string {
  return item.brand ? `${item.name} (${item.brand})` : item.name;
}

/**
 * Food Portion Page (`food-portion-page`).
 *
 * - Preconfigures from Open Food Facts (`location.state.prefill`), an existing portion,
 *   or starts empty with `100g` preselected.
 * - Provides a database search button beside the food name input that queries Open Food
 *   Facts with the typed text and shows a scrollable overlay list (`Name (Brand)`).
 *   Pressing Back/Escape closes the overlay while leaving the page state intact.
 * - For barcode/database-identified items:
 *   - If Open Food Facts provides Portion/serving data, `Portion` is preselected.
 *   - If Open Food Facts has no Portion/serving data, `100g` is preselected and the
 *     `Portion` button is deactivated functionally and visibly.
 * - Changes are ONLY saved when the user presses the **Apply** button at the bottom.
 *   Exiting without Apply discards edits (and creates no meal when entered via `+`).
 * - When editing an existing food item and clearing its name, highlights the name input
 *   with a red border + red placeholder message and deactivates Apply.
 */
export interface FoodPortionPageProps {
  mode?: 'meal' | 'favorite';
}

export function FoodPortionPage({ mode = 'meal' }: FoodPortionPageProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { dateKey: routeDateKey, mealId, favoriteId, portionId } = useParams();
  const {
    profile,
    today,
    cachedFoods,
    favoriteMeals,
    lookupBarcode,
    searchFoods,
    upsertPortion,
    deletePortion,
    upsertFavoritePortion,
    deleteFavoritePortion,
    getDraftMealName,
    playSound,
  } = useApp();

  const isFavoriteMode = mode === 'favorite';
  const safeDate = parseSafeDateKey(
    isFavoriteMode ? (searchParams.get('date') ?? undefined) : routeDateKey,
    today,
  );
  const dateKey = toDateKey(safeDate);
  const resolvedParentId = (isFavoriteMode ? favoriteId : mealId) ?? generateId();
  const resolvedPortionId = portionId ?? generateId();
  const parentPath = isFavoriteMode
    ? `/favorites/${resolvedParentId}?date=${dateKey}`
    : `/day/${dateKey}/meal/${resolvedParentId}`;

  const prefill = (location.state as PortionLocationState | null)?.prefill;
  const existingParentPortions = isFavoriteMode
    ? favoriteMeals.find((f) => f.id === resolvedParentId)?.portions
    : profile?.logs[dateKey]?.meals.find((m) => m.id === resolvedParentId)?.portions;
  const existingPortion = existingParentPortions?.find((p) => p.id === resolvedPortionId);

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

  // Database search overlay state (does not mutate FoodPortionPage form state until an item is chosen)
  const [searchOverlayOpen, setSearchOverlayOpen] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [selectingBarcode, setSelectingBarcode] = useState<string | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchResults, setSearchResults] = useState<FoodLookupResult[]>([]);
  const searchRequestIdRef = useRef(0);

  const nameFieldWrapperRef = useRef<HTMLDivElement | null>(null);

  const trimmedName = name.trim();
  const isNameEmpty = trimmedName.length === 0;
  // When editing an existing food item and clearing its name, highlight error state visibly
  const showExistingNameError = Boolean(existingPortion) && isNameEmpty;
  const isApplyDisabled = isNameEmpty || refreshingFromDb;
  // Barcode/DB items without database portion data disable `Portion` functionally & visibly
  const isPortionDisabled = Boolean(barcode) && !dbNutrientsPerPortion;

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

  const handleCloseSearchOverlay = useCallback(() => {
    searchRequestIdRef.current += 1;
    setSearchOverlayOpen(false);
    setSearchLoading(false);
    setSelectingBarcode(null);
  }, []);

  // Close search results overlay on Escape key (desktop) and lock background page scrolling
  useEffect(() => {
    if (!searchOverlayOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleCloseSearchOverlay();
      }
    };
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  }, [searchOverlayOpen, handleCloseSearchOverlay]);

  const buildCurrentPortion = useCallback((): FoodPortion => {
    return {
      id: resolvedPortionId,
      name: trimmedName,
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
    trimmedName,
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

  // Exiting without pressing Apply discards unsaved changes and navigates back to the parent editor
  const handleBack = useCallback(() => {
    playSound('click');
    navigate(parentPath);
  }, [playSound, navigate, parentPath]);

  // LIFO hardware back registration: page handler first, then search overlay on top when open
  useHardwareBackButton(handleBack, true);
  useHardwareBackButton(handleCloseSearchOverlay, searchOverlayOpen);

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
   * Populates form fields from a fresh Open Food Facts product (from search or barcode refresh).
   */
  const applyDatabaseProduct = (product: FoodLookupResult) => {
    setName(product.name);
    setBarcode(product.barcode);
    setBrand(product.brand);
    setServingSize(product.servingSize);
    setDbNutrientsPer100g(product.nutrientsPer100g);
    setDbNutrientsPerPortion(product.nutrientsPerPortion);

    if (product.nutrientsPerPortion) {
      setUnit('portion');
      setAmountInput('1');
      applyNutrientInputs(product.nutrientsPerPortion);
    } else {
      setUnit('100g');
      setAmountInput('100');
      applyNutrientInputs(product.nutrientsPer100g);
    }
  };

  /**
   * Maps lookup/search failures to an accurate user-facing error message rather than
   * blaming the user's internet connection for HTTP 503/429 server outages or timeouts.
   */
  const describeSearchError = (error: unknown): string => {
    if (error instanceof FoodLookupServiceUnavailableError) {
      return error.status
        ? t('portion.searchErrorServiceUnavailable', { status: error.status })
        : t('portion.searchErrorServiceUnavailableGeneric');
    }
    if (error instanceof FoodLookupTimeoutError) {
      return t('portion.searchErrorTimeout');
    }
    if (error instanceof FoodLookupNetworkError) {
      return error.isOffline ? t('portion.searchErrorOffline') : t('portion.searchError');
    }
    return t('portion.searchErrorUnexpected');
  };

  const handleOpenDatabaseSearch = async () => {
    if (!trimmedName || searchLoading) return;
    setSuggestionsOpen(false);
    setRefreshNotice(null);
    setSearchError(null);
    setSelectingBarcode(null);
    setSearchResults([]);
    setSearchOverlayOpen(true);
    setSearchLoading(true);
    playSound('click');

    const requestId = ++searchRequestIdRef.current;
    try {
      const results = await searchFoods(trimmedName);
      if (searchRequestIdRef.current !== requestId) return;
      setSearchResults(results);
    } catch (err) {
      if (searchRequestIdRef.current !== requestId) return;
      setSearchError(describeSearchError(err));
      playSound('error');
    } finally {
      if (searchRequestIdRef.current === requestId) {
        setSearchLoading(false);
      }
    }
  };

  /**
   * Applies a selected search result. When Search-a-licious returned a lightweight match
   * without `nutriments` (`nutrientsLoaded === false`), fetches full nutrition & serving
   * info via `/api/v2/product/{barcode}` while keeping the underlying page state intact
   * so pressing Back during loading still restores the exact previous state.
   */
  const handleSelectSearchResult = async (product: FoodLookupResult) => {
    if (selectingBarcode) return;

    if (product.nutrientsLoaded !== false) {
      applyDatabaseProduct(product);
      setSearchOverlayOpen(false);
      setRefreshNotice(null);
      playSound('scan');
      return;
    }

    setSearchError(null);
    setSelectingBarcode(product.barcode);
    const requestId = ++searchRequestIdRef.current;

    try {
      const detailed = await lookupBarcode(product.barcode);
      if (searchRequestIdRef.current !== requestId) return;
      applyDatabaseProduct({
        ...detailed,
        name: detailed.name || product.name,
        brand: detailed.brand ?? product.brand,
      });
      setSearchOverlayOpen(false);
      setRefreshNotice(null);
      playSound('scan');
    } catch (err) {
      if (searchRequestIdRef.current !== requestId) return;
      if (err instanceof FoodNotFoundError) {
        applyDatabaseProduct(product);
        setSearchOverlayOpen(false);
        setRefreshNotice(null);
        playSound('click');
        return;
      }
      setSearchError(describeSearchError(err));
      playSound('error');
    } finally {
      if (searchRequestIdRef.current === requestId) {
        setSelectingBarcode(null);
      }
    }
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

    if (item.source === 'barcode' && item.barcode) {
      setName(item.name);
      setBarcode(item.barcode);
      setBrand(item.brand);
      setRefreshingFromDb(true);

      try {
        const fresh = await lookupBarcode(item.barcode);
        applyDatabaseProduct(fresh);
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

  // Edits are applied in memory at once, so both handlers leave without waiting for the
  // encrypted write: navigating afterwards could pull back a user who already moved on.
  const handleApply = async () => {
    if (isApplyDisabled) return;
    const saving = isFavoriteMode
      ? upsertFavoritePortion(
          resolvedParentId,
          buildCurrentPortion(),
          getDraftMealName(resolvedParentId),
        )
      : upsertPortion(
          dateKey,
          resolvedParentId,
          buildCurrentPortion(),
          getDraftMealName(resolvedParentId),
        );
    navigate(parentPath);
    playSound((await saving) ? 'save' : 'error');
  };

  const handleConfirmDelete = async () => {
    setDeleteDialogOpen(false);
    const saving = !existingPortion
      ? true
      : isFavoriteMode
        ? deleteFavoritePortion(resolvedParentId, resolvedPortionId)
        : deletePortion(dateKey, resolvedParentId, resolvedPortionId);
    navigate(parentPath);
    playSound((await saving) ? 'delete' : 'error');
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
      <div className="space-y-4">
        {/* Name, database search button, substring autocomplete dropdown & barcode metadata */}
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div ref={nameFieldWrapperRef} className="relative">
            <label
              htmlFor="portion-name"
              className="block text-sm font-medium text-slate-700 dark:text-slate-300"
            >
              {t('portion.nameLabel')}
            </label>
            <div className="mt-1.5 flex items-center gap-2">
              <input
                id="portion-name"
                type="text"
                autoComplete="off"
                role="combobox"
                aria-expanded={suggestionsOpen && suggestions.length > 0}
                aria-autocomplete="list"
                aria-controls="food-cache-suggestions"
                aria-invalid={showExistingNameError}
                value={name}
                onFocus={() => {
                  if (name.trim().length > 0) setSuggestionsOpen(true);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setSuggestionsOpen(false);
                }}
                onChange={(e) => {
                  setRefreshNotice(null);
                  setName(e.target.value);
                  setSuggestionsOpen(e.target.value.trim().length > 0);
                }}
                placeholder={
                  showExistingNameError
                    ? t('portion.nameRequiredPlaceholder')
                    : t('portion.namePlaceholder')
                }
                className={`min-w-0 flex-1 rounded-xl border bg-white px-3.5 py-2.5 text-sm outline-none focus:ring-2 dark:bg-slate-950 ${
                  showExistingNameError
                    ? 'border-rose-500 text-rose-600 placeholder:text-rose-500 focus:border-rose-500 focus:ring-rose-500/20 dark:border-rose-500 dark:text-rose-400 dark:placeholder:text-rose-400'
                    : 'border-slate-300 text-slate-900 focus:border-emerald-500 focus:ring-emerald-500/20 dark:border-slate-700 dark:text-slate-100'
                }`}
              />

              <button
                type="button"
                disabled={isNameEmpty || searchLoading}
                onClick={() => void handleOpenDatabaseSearch()}
                aria-label={t('portion.searchDatabase')}
                title={t('portion.searchDatabase')}
                className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-emerald-900 dark:bg-emerald-950/60 dark:text-emerald-300 dark:hover:bg-emerald-900/60"
              >
                <Search className="h-5 w-5" />
              </button>
            </div>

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
              onChange={(e) => setAmountInput(e.target.value)}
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
                onChange={(e) => setCaloriesInput(e.target.value)}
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
                onChange={(e) => setCarbsInput(e.target.value)}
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
                onChange={(e) => setProteinsInput(e.target.value)}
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
                onChange={(e) => setFatsInput(e.target.value)}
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

        {/* Explicit Apply button (the only way changes are saved) */}
        <button
          type="button"
          disabled={isApplyDisabled}
          aria-disabled={isApplyDisabled}
          onClick={() => void handleApply()}
          className={`flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold shadow-sm transition ${
            isApplyDisabled
              ? 'cursor-not-allowed bg-slate-200 text-slate-400 dark:bg-slate-800 dark:text-slate-600'
              : 'bg-emerald-600 text-white hover:bg-emerald-700'
          }`}
        >
          <Check className="h-4 w-4" />
          {t('portion.applyButton')}
        </button>
      </div>

      {/* Scrollable Open Food Facts search result overlay */}
      {searchOverlayOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="food-search-overlay-title"
          data-testid="food-search-overlay"
          className="fixed inset-0 z-40 flex items-center justify-center overscroll-none bg-slate-950/65 p-4 backdrop-blur-xs"
        >
          <div className="flex max-h-[80dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div className="min-w-0">
                <h2
                  id="food-search-overlay-title"
                  className="truncate text-base font-semibold text-slate-900 dark:text-slate-100"
                >
                  {t('portion.searchResultsTitle')}
                </h2>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  „{trimmedName}“
                </p>
              </div>
              <button
                type="button"
                onClick={handleCloseSearchOverlay}
                aria-label={t('common.close')}
                className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div
              data-testid="food-search-scroll-container"
              className="flex-1 overflow-y-auto overscroll-contain p-3"
            >
              {searchLoading ? (
                <div className="flex items-center justify-center gap-2.5 py-12 text-sm text-slate-600 dark:text-slate-300">
                  <Loader2 className="h-5 w-5 animate-spin text-emerald-600" />
                  <span>{t('portion.searchingDatabase')}</span>
                </div>
              ) : (
                <>
                  {searchError && (
                    <div
                      role="alert"
                      className="m-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300"
                    >
                      {searchError}
                    </div>
                  )}

                  {searchResults.length === 0 ? (
                    !searchError && (
                      <p className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                        {t('portion.searchNoResults')}
                      </p>
                    )
                  ) : (
                    <ul
                      className="divide-y divide-slate-100 dark:divide-slate-800"
                      data-testid="food-search-results"
                    >
                      {searchResults.map((result) => {
                        const isSelectingThis = selectingBarcode === result.barcode;
                        const showCaloriesPreview = result.nutrientsLoaded !== false;
                        return (
                          <li key={result.barcode}>
                            <button
                              type="button"
                              disabled={Boolean(selectingBarcode)}
                              onClick={() => void handleSelectSearchResult(result)}
                              className="flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-3 text-left transition hover:bg-emerald-50 disabled:opacity-60 dark:hover:bg-emerald-950/40"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                                  {formatSearchResultTitle(result)}
                                </p>
                                {(result.servingSize || showCaloriesPreview) && (
                                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                                    {result.servingSize
                                      ? t('portion.servingSizeBadge', { size: result.servingSize })
                                      : ''}
                                    {result.servingSize && showCaloriesPreview ? ' · ' : ''}
                                    {showCaloriesPreview
                                      ? `${Math.round(result.nutrientsPer100g.calories)} ${t('common.kcal')} / 100 g`
                                      : ''}
                                  </p>
                                )}
                              </div>
                              {isSelectingThis && (
                                <span className="inline-flex shrink-0 items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                  {t('portion.loadingProductDetails')}
                                </span>
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}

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
