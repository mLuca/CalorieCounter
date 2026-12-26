import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, PenLine, ScanBarcode, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { searchCachedFoods } from '../services/foodCache';
import type { DatabaseLink } from '../services/nutrientForm';
import type { CachedFoodItem } from '../types/models';

export interface FoodNameFieldProps {
  name: string;
  /** Marks an empty name as an error. New foods simply start without one. */
  required: boolean;
  /** Foods used before, suggested while typing */
  cachedFoods: CachedFoodItem[];
  /** The selected food is being updated from the database */
  refreshing: boolean;
  /** Shown below the field, e.g. if the update failed */
  notice: string | null;
  /** Database product the food is linked to */
  link: DatabaseLink | undefined;
  searchDisabled: boolean;
  onNameChange: (name: string) => void;
  onSelectCachedFood: (item: CachedFoodItem) => void;
  onSearch: () => void;
  onUnlink: () => void;
}

/**
 * Name of a food, with suggestions from the foods used before, a button that searches the
 * database, and a chip with the linked product that also removes the link.
 */
export function FoodNameField({
  name,
  required,
  cachedFoods,
  refreshing,
  notice,
  link,
  searchDisabled,
  onNameChange,
  onSelectCachedFood,
  onSearch,
  onUnlink,
}: FoodNameFieldProps) {
  const { t } = useTranslation();
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  const isNameEmpty = name.trim().length === 0;
  const showRequired = required && isNameEmpty;
  const suggestions = useMemo(
    () => searchCachedFoods(cachedFoods, name),
    [cachedFoods, name],
  );

  // Close autocomplete dropdown on outside click
  useEffect(() => {
    if (!suggestionsOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setSuggestionsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [suggestionsOpen]);

  return (
    <>
      <div ref={wrapperRef} className="relative">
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
            aria-invalid={showRequired}
            value={name}
            onFocus={() => {
              if (name.trim().length > 0) setSuggestionsOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setSuggestionsOpen(false);
            }}
            onChange={(e) => {
              onNameChange(e.target.value);
              setSuggestionsOpen(e.target.value.trim().length > 0);
            }}
            placeholder={
              showRequired
                ? t('portion.nameRequiredPlaceholder')
                : t('portion.namePlaceholder')
            }
            className={`min-w-0 flex-1 rounded-xl border bg-white px-3.5 py-2.5 text-sm outline-none focus:ring-2 dark:bg-slate-950 ${
              showRequired
                ? 'border-rose-500 text-rose-600 placeholder:text-rose-500 focus:border-rose-500 focus:ring-rose-500/20 dark:border-rose-500 dark:text-rose-400 dark:placeholder:text-rose-400'
                : 'border-slate-300 text-slate-900 focus:border-emerald-500 focus:ring-emerald-500/20 dark:border-slate-700 dark:text-slate-100'
            }`}
          />

          <button
            type="button"
            disabled={isNameEmpty || searchDisabled}
            onClick={() => {
              setSuggestionsOpen(false);
              onSearch();
            }}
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
                  onClick={() => {
                    setSuggestionsOpen(false);
                    onSelectCachedFood(item);
                  }}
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
                    {item.missingNutrients?.includes('calories')
                      ? '–'
                      : Math.round(item.nutrientsPerUnit.calories)}{' '}
                    {t('common.kcal')} /{' '}
                    {t(`portion.units.${item.unit}`)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {refreshing && (
        <div className="mt-2.5 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>{t('portion.refreshingNutrients')}</span>
        </div>
      )}

      {notice && (
        <p className="mt-2 text-xs text-amber-700 dark:text-amber-300">{notice}</p>
      )}

      {link && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
          <span
            data-testid="database-link"
            className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 pl-2.5 dark:border-slate-700 dark:bg-slate-800"
          >
            <ScanBarcode className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span className="min-w-0 truncate py-1.5">
              {t('portion.barcodeBadge', { barcode: link.barcode })}
              {link.brand && ` · ${link.brand}`}
            </span>
            <button
              type="button"
              onClick={onUnlink}
              aria-label={t('portion.unlinkProduct')}
              title={t('portion.unlinkProduct')}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-r-lg text-slate-500 transition hover:bg-rose-50 hover:text-rose-600 dark:text-slate-400 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
            >
              <X className="h-4 w-4" />
            </button>
          </span>
          {link.servingSize && link.nutrients.perPortion && (
            <span
              data-testid="serving-size-badge"
              className="rounded-md bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
            >
              {t('portion.servingSizeBadge', { size: link.servingSize })}
            </span>
          )}
        </div>
      )}
    </>
  );
}
