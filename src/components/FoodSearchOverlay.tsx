import { useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useHardwareBackButton } from '../context/AppContext';
import { useLatestRef } from '../hooks/useLatestRef';
import { useOverlay } from '../hooks/useOverlay';
import {
  FoodLookupNetworkError,
  FoodLookupServiceUnavailableError,
  FoodLookupTimeoutError,
  FoodNotFoundError,
  type FoodLookupResult,
} from '../services/foodFinder';
import type { SoundEffectType } from '../services/sound';

/**
 * Formats an Open Food Facts search result label as `<Name> (<Brand>)` when a brand exists.
 */
function formatSearchResultTitle(item: FoodLookupResult): string {
  return item.brand ? `${item.name} (${item.brand})` : item.name;
}

export interface FoodSearchOverlayProps {
  /** Text to search for. The search runs once, for the text given when the overlay opens. */
  query: string;
  searchFoods: (query: string) => Promise<FoodLookupResult[]>;
  lookupBarcode: (barcode: string) => Promise<FoodLookupResult>;
  playSound: (effect: SoundEffectType) => void;
  /** A result was picked, but its details may still have to be loaded */
  onSelectStart: () => void;
  /** The picked result with all details that are available */
  onSelect: (product: FoodLookupResult) => void;
  onClose: () => void;
}

/**
 * Searches Open Food Facts and shows the results in a scrollable list (`Name (Brand)`).
 *
 * Mount it only while it is open. Mounting starts the search, and its Back handler then sits
 * above the one of the page behind it. The page is not changed until a result is selected, so
 * Back, Escape and the close button always return to the exact previous state.
 */
export function FoodSearchOverlay({
  query,
  searchFoods,
  lookupBarcode,
  playSound,
  onSelectStart,
  onSelect,
  onClose,
}: FoodSearchOverlayProps) {
  const { t } = useTranslation();
  // The name on the page can still change while the overlay is open, for example when a refresh
  // of a cached food finishes. The results and the title belong to the text at the start.
  const [searchedQuery] = useState(query);
  const [loading, setLoading] = useState(true);
  const [selectingBarcode, setSelectingBarcode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<FoodLookupResult[]>([]);
  // Identifies the current search or details request, so late answers can be ignored
  const requestIdRef = useRef(0);

  /**
   * Maps lookup/search failures to an accurate user-facing error message rather than
   * blaming the user's internet connection for HTTP 503/429 server outages or timeouts.
   */
  const describeError = (err: unknown): string => {
    if (err instanceof FoodLookupServiceUnavailableError) {
      return err.status
        ? t('portion.searchErrorServiceUnavailable', { status: err.status })
        : t('portion.searchErrorServiceUnavailableGeneric');
    }
    if (err instanceof FoodLookupTimeoutError) {
      return t('portion.searchErrorTimeout');
    }
    if (err instanceof FoodLookupNetworkError) {
      return err.isOffline ? t('portion.searchErrorOffline') : t('portion.searchError');
    }
    return t('portion.searchErrorUnexpected');
  };

  const search = async () => {
    const requestId = ++requestIdRef.current;
    try {
      const found = await searchFoods(searchedQuery);
      if (requestIdRef.current !== requestId) return;
      setResults(found);
    } catch (err) {
      if (requestIdRef.current !== requestId) return;
      setError(describeError(err));
      playSound('error');
    } finally {
      if (requestIdRef.current === requestId) setLoading(false);
    }
  };

  // Only opening the overlay starts a search, not a later render
  const searchRef = useLatestRef(search);
  useEffect(() => {
    void searchRef.current();
    return () => {
      requestIdRef.current += 1;
    };
  }, [searchRef]);

  const handleClose = () => {
    // At once: an answer could still arrive before React has removed the overlay
    requestIdRef.current += 1;
    onClose();
  };
  useOverlay(true, handleClose);
  useHardwareBackButton(handleClose);

  /**
   * Selects a result. When Search-a-licious returned a lightweight match without `nutriments`
   * (`nutrientsLoaded === false`), full nutrition & serving info is fetched first via
   * `/api/v2/product/{barcode}`.
   */
  const handleSelect = async (product: FoodLookupResult) => {
    if (selectingBarcode) return;

    onSelectStart();
    if (product.nutrientsLoaded !== false) {
      onSelect(product);
      playSound('scan');
      return;
    }

    setError(null);
    setSelectingBarcode(product.barcode);
    const requestId = ++requestIdRef.current;
    try {
      const detailed = await lookupBarcode(product.barcode);
      if (requestIdRef.current !== requestId) return;
      onSelect({
        ...detailed,
        name: detailed.name === detailed.barcode ? product.name : detailed.name,
        brand: detailed.brand ?? product.brand,
      });
      playSound('scan');
    } catch (err) {
      if (requestIdRef.current !== requestId) return;
      if (err instanceof FoodNotFoundError) {
        onSelect(product);
        playSound('click');
        return;
      }
      setError(describeError(err));
      playSound('error');
    } finally {
      if (requestIdRef.current === requestId) setSelectingBarcode(null);
    }
  };

  return (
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
              „{searchedQuery}“
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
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
          {loading ? (
            <div className="flex items-center justify-center gap-2.5 py-12 text-sm text-slate-600 dark:text-slate-300">
              <Loader2 className="h-5 w-5 animate-spin text-emerald-600" />
              <span>{t('portion.searchingDatabase')}</span>
            </div>
          ) : (
            <>
              {error && (
                <div
                  role="alert"
                  className="m-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/50 dark:text-rose-300"
                >
                  {error}
                </div>
              )}

              {results.length === 0 ? (
                !error && (
                  <p className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                    {t('portion.searchNoResults')}
                  </p>
                )
              ) : (
                <ul
                  className="divide-y divide-slate-100 dark:divide-slate-800"
                  data-testid="food-search-results"
                >
                  {results.map((result) => {
                    const isSelectingThis = selectingBarcode === result.barcode;
                    const calories = result.nutrientsPer100g.calories;
                    const showCaloriesPreview =
                      result.nutrientsLoaded !== false && calories !== undefined;
                    return (
                      <li key={result.barcode}>
                        <button
                          type="button"
                          disabled={Boolean(selectingBarcode)}
                          onClick={() => void handleSelect(result)}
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
                                  ? `${Math.round(calories)} ${t('common.kcal')} / 100 g`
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
  );
}
