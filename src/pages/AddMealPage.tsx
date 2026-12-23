import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Info, Loader2, Plus, ScanBarcode, Star, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BarcodeScannerModal } from '../components/BarcodeScannerModal';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { PageShell } from '../components/PageShell';
import { SaveFavoriteModal } from '../components/SaveFavoriteModal';
import { useApp, useHardwareBackButton } from '../context/AppContext';
import { generateId } from '../services/crypto';
import { checkFavoriteNameConflict } from '../services/favoriteMeals';
import {
  FoodLookupNetworkError,
  FoodLookupServiceUnavailableError,
  FoodLookupTimeoutError,
  FoodNotFoundError,
} from '../services/foodFinder';
import { resolveAutoMealName } from '../services/mealNaming';
import { calculateMealTotals, calculatePortionTotals } from '../services/nutrition';
import type { FavoriteMeal, FoodPortion, Meal } from '../types/models';
import { parseSafeDateKey, toDateKey } from '../utils/dates';

export interface AddMealPageProps {
  mode?: 'meal' | 'favorite';
}

/**
 * Add / Edit Meal Page (`add-meal-page`), shared between daily meals (`mode="meal"`)
 * and favourite meal templates (`mode="favorite"`).
 *
 * - Preconfigures with saved meal/favourite data when opened for an existing entry.
 * - Provides a barcode scanner button that resolves nutrients via Open Food Facts
 *   and opens `food-portion-page` prefilled with the identified product.
 * - Provides a `+` button that opens an empty `food-portion-page` for manual entry.
 * - In daily meal mode, provides a "Save as favourite" trigger that always prompts for
 *   the favourite name and handles identical-duplicate / overwrite conflicts.
 */
export function AddMealPage({ mode = 'meal' }: AddMealPageProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { dateKey: routeDateKey, mealId, favoriteId } = useParams();
  const [searchParams] = useSearchParams();
  const {
    profile,
    today,
    favoriteMeals,
    upsertMeal,
    deletePortion,
    saveFavoriteMeal,
    upsertFavoriteMeal,
    deleteFavoriteMeal,
    deleteFavoritePortion,
    favoriteDrafts,
    discardFavoriteDraft,
    getDraftMealName,
    setDraftMealName,
    clearDraftMealName,
    lookupBarcode,
    playSound,
  } = useApp();

  const isFavoriteMode = mode === 'favorite';
  const safeDate = parseSafeDateKey(
    isFavoriteMode ? (searchParams.get('date') ?? undefined) : routeDateKey,
    today,
  );
  const dateKey = toDateKey(safeDate);
  const resolvedEntityId = (isFavoriteMode ? favoriteId : mealId) ?? generateId();

  const existingMeals = !isFavoriteMode ? (profile?.logs[dateKey]?.meals ?? []) : [];
  const existingMeal = !isFavoriteMode
    ? existingMeals.find((m) => m.id === resolvedEntityId)
    : undefined;
  const existingFavorite = isFavoriteMode
    ? favoriteMeals.find((f) => f.id === resolvedEntityId)
    : undefined;

  const [mealName, setMealName] = useState<string>(() => {
    const draft = getDraftMealName(resolvedEntityId);
    if (draft !== undefined) return draft;
    if (isFavoriteMode) {
      return existingFavorite?.name ?? '';
    }
    if (existingMeal && !existingMeal.isAutoNamed) return existingMeal.name;
    return '';
  });
  const [scannerOpen, setScannerOpen] = useState(false);
  const [lookupPending, setLookupPending] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  // Identifies the current barcode lookup so results arriving after leaving are ignored
  const lookupRequestIdRef = useRef(0);

  // Favourite-related UI states
  const [saveFavoriteModalOpen, setSaveFavoriteModalOpen] = useState(false);
  const [savedFavoriteNotice, setSavedFavoriteNotice] = useState<string | null>(null);
  const [favoriteNameError, setFavoriteNameError] = useState(false);
  const [favoriteConflictInfo, setFavoriteConflictInfo] = useState<string | null>(null);
  const [pendingOverwriteFavorite, setPendingOverwriteFavorite] = useState<FavoriteMeal | null>(
    null,
  );
  const [deleteFavoriteDialogOpen, setDeleteFavoriteDialogOpen] = useState(false);
  const [portionPendingDelete, setPortionPendingDelete] = useState<FoodPortion | null>(null);

  useEffect(
    () => () => {
      lookupRequestIdRef.current += 1;
    },
    [],
  );

  // Sync the name with stored data, but never replace what the user has typed (including a
  // deliberately emptied name), e.g. after opening or deleting a food item
  useEffect(() => {
    if (isFavoriteMode) {
      if (!existingFavorite) return;
      if (getDraftMealName(resolvedEntityId) === undefined) {
        setMealName(existingFavorite.name);
      }
      return;
    }

    if (!existingMeal || getDraftMealName(resolvedEntityId) !== undefined) return;
    setMealName(existingMeal.isAutoNamed ? '' : existingMeal.name);
  }, [isFavoriteMode, existingFavorite, existingMeal, resolvedEntityId, getDraftMealName]);

  const portions = isFavoriteMode
    ? (existingFavorite?.portions ?? favoriteDrafts[resolvedEntityId] ?? [])
    : (existingMeal?.portions ?? []);
  const totals =
    portions.length > 0
      ? calculateMealTotals({ portions })
      : { calories: 0, carbs: 0, proteins: 0, fats: 0 };

  const returnPath = isFavoriteMode ? `/favorites?date=${dateKey}` : `/day/${dateKey}`;
  const buildPortionPath = (portionId: string) =>
    isFavoriteMode
      ? `/favorites/${resolvedEntityId}/portion/${portionId}?date=${dateKey}`
      : `/day/${dateKey}/meal/${resolvedEntityId}/portion/${portionId}`;

  const handleNameChange = (nextName: string) => {
    setMealName(nextName);
    setDraftMealName(resolvedEntityId, nextName);
    setFavoriteNameError(false);
    setFavoriteConflictInfo(null);
  };

  /**
   * Commits meal or favourite changes before returning to the parent page.
   * - In `favorite` mode: requires a non-empty name if anything is being saved and
   *   enforces identical/overwrite duplicate rules.
   * - In `meal` mode: preserves `isUnmodifiedFavorite` if the user made no changes,
   *   clears it as soon as the name changes, and retains default auto-naming rules.
   * - Food items are stored as soon as they are edited, so an unchanged name means there is
   *   nothing to save.
   * - Leaves without waiting for the encrypted write (the edit is already applied in
   *   memory), so a slow save can never pull back a user who has moved on.
   */
  const commitAndReturn = async () => {
    const trimmedName = mealName.trim();

    if (isFavoriteMode) {
      const shouldSave = Boolean(existingFavorite || portions.length > 0 || trimmedName.length > 0);
      if (!shouldSave) {
        clearDraftMealName(resolvedEntityId);
        discardFavoriteDraft(resolvedEntityId);
        navigate(returnPath);
        return;
      }

      if (trimmedName.length === 0) {
        setFavoriteNameError(true);
        playSound('error');
        return;
      }

      const conflict = checkFavoriteNameConflict(
        favoriteMeals,
        trimmedName,
        portions,
        resolvedEntityId,
      );
      if (conflict.kind === 'identical') {
        setFavoriteConflictInfo(conflict.existing.name);
        playSound('error');
        return;
      }
      if (conflict.kind === 'different') {
        setPendingOverwriteFavorite(conflict.existing);
        return;
      }

      if (existingFavorite?.name === trimmedName) {
        clearDraftMealName(resolvedEntityId);
        playSound('click');
        navigate(returnPath);
        return;
      }

      const now = new Date().toISOString();
      const nextFavorite: FavoriteMeal = {
        id: resolvedEntityId,
        name: trimmedName,
        portions,
        createdAt: existingFavorite?.createdAt ?? now,
        updatedAt: now,
      };
      const saving = upsertFavoriteMeal(nextFavorite);
      clearDraftMealName(resolvedEntityId);
      navigate(returnPath);
      playSound((await saving) ? 'save' : 'error');
      return;
    }

    const isUnchanged = existingMeal
      ? existingMeal.isAutoNamed
        ? trimmedName.length === 0
        : trimmedName === existingMeal.name
      : trimmedName.length === 0;

    if (isUnchanged) {
      clearDraftMealName(resolvedEntityId);
      playSound('click');
      navigate(returnPath);
    } else {
      const now = new Date().toISOString();
      const isAutoNamed = trimmedName.length === 0;
      const resolvedName = isAutoNamed
        ? resolveAutoMealName(resolvedEntityId, portions, existingMeals)
        : trimmedName;

      // Preserve the unmodified-favourite badge only if the user did not change the name
      const keepUnmodifiedFavorite = Boolean(
        existingMeal?.isUnmodifiedFavorite &&
          !isAutoNamed &&
          trimmedName === existingMeal.name.trim(),
      );

      const nextMeal: Meal = {
        id: resolvedEntityId,
        name: resolvedName,
        isAutoNamed,
        ...(existingMeal?.isUnmodifiedFavorite !== undefined
          ? { isUnmodifiedFavorite: keepUnmodifiedFavorite }
          : {}),
        portions,
        createdAt: existingMeal?.createdAt ?? now,
        updatedAt: now,
      };
      const saving = upsertMeal(dateKey, nextMeal);
      clearDraftMealName(resolvedEntityId);
      navigate(returnPath);
      playSound((await saving) ? 'save' : 'error');
    }
  };

  useHardwareBackButton(() => {
    void commitAndReturn();
  }, Boolean(profile));

  if (!profile) return null;

  const handleConfirmOverwriteFavorite = async () => {
    if (!pendingOverwriteFavorite) return;
    const now = new Date().toISOString();
    const nextFavorite: FavoriteMeal = {
      id: resolvedEntityId,
      name: mealName.trim(),
      portions,
      createdAt: existingFavorite?.createdAt ?? now,
      updatedAt: now,
    };
    const saving = upsertFavoriteMeal(nextFavorite, pendingOverwriteFavorite.id);
    clearDraftMealName(resolvedEntityId);
    setPendingOverwriteFavorite(null);
    navigate(returnPath);
    playSound((await saving) ? 'save' : 'error');
  };

  const handleConfirmDeleteFavorite = async () => {
    setDeleteFavoriteDialogOpen(false);
    const saving = existingFavorite ? deleteFavoriteMeal(existingFavorite.id) : true;
    clearDraftMealName(resolvedEntityId);
    discardFavoriteDraft(resolvedEntityId);
    navigate(returnPath);
    playSound((await saving) ? 'delete' : 'error');
  };

  const handleConfirmDeletePortion = async () => {
    if (!portionPendingDelete) return;
    const saved = isFavoriteMode
      ? await deleteFavoritePortion(resolvedEntityId, portionPendingDelete.id)
      : await deletePortion(dateKey, resolvedEntityId, portionPendingDelete.id);
    playSound(saved ? 'delete' : 'error');
    setPortionPendingDelete(null);
  };

  const handleOpenEmptyPortion = () => {
    setDraftMealName(resolvedEntityId, mealName);
    playSound('click');
    const portionId = generateId();
    navigate(buildPortionPath(portionId));
  };

  const handleBarcodeDetected = async (barcode: string) => {
    setScannerOpen(false);
    setLookupError(null);
    setLookupPending(true);
    setDraftMealName(resolvedEntityId, mealName);
    const requestId = ++lookupRequestIdRef.current;

    try {
      const result = await lookupBarcode(barcode);
      if (lookupRequestIdRef.current !== requestId) return;
      playSound('scan');
      const portionId = generateId();
      navigate(buildPortionPath(portionId), {
        state: { prefill: result },
      });
    } catch (err) {
      if (lookupRequestIdRef.current !== requestId) return;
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
      if (lookupRequestIdRef.current === requestId) setLookupPending(false);
    }
  };

  const presetNames = [
    t('meal.presets.breakfast'),
    t('meal.presets.lunch'),
    t('meal.presets.dinner'),
    t('meal.presets.snack'),
  ];

  const defaultFavoritePromptName =
    mealName.trim() ||
    (existingMeal?.name ?? (portions.length === 1 ? portions[0].name.trim() : ''));

  const pageTitle = isFavoriteMode
    ? existingFavorite
      ? t('favorites.editTitle')
      : t('favorites.createTitle')
    : existingMeal
      ? t('meal.editTitle')
      : t('meal.addTitle');

  return (
    <PageShell
      title={pageTitle}
      onBack={() => void commitAndReturn()}
      rightSlot={
        !isFavoriteMode ? (
          <button
            type="button"
            disabled={portions.length === 0}
            onClick={() => {
              setSavedFavoriteNotice(null);
              playSound('click');
              setSaveFavoriteModalOpen(true);
            }}
            aria-label={t('favorites.saveAsFavorite')}
            title={t('favorites.saveAsFavorite')}
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-amber-200 bg-amber-50 text-amber-600 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-40 dark:border-amber-900/70 dark:bg-amber-950/50 dark:text-amber-400 dark:hover:bg-amber-900/50"
          >
            <Star className="h-4 w-4" />
          </button>
        ) : existingFavorite || portions.length > 0 ? (
          <button
            type="button"
            onClick={() => setDeleteFavoriteDialogOpen(true)}
            aria-label={
              existingFavorite
                ? t('favorites.deleteAria', { name: existingFavorite.name })
                : t('favorites.discardDraft')
            }
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-rose-600 transition hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/60"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        ) : undefined
      }
    >
      {savedFavoriteNotice && (
        <div
          role="status"
          className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-200"
        >
          <Star className="h-4 w-4 shrink-0 text-amber-500" />
          <span>{savedFavoriteNotice}</span>
        </div>
      )}

      {/* Meal / Favourite name & quick presets */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <label
          htmlFor="meal-name-input"
          className="block text-sm font-medium text-slate-700 dark:text-slate-300"
        >
          {isFavoriteMode ? t('favorites.nameLabel') : t('meal.nameLabel')}
        </label>
        <input
          id="meal-name-input"
          type="text"
          value={mealName}
          aria-invalid={favoriteNameError}
          onChange={(e) => handleNameChange(e.target.value)}
          placeholder={
            favoriteNameError
              ? t('favorites.nameRequired')
              : isFavoriteMode
                ? t('favorites.namePlaceholder')
                : existingMeal?.isAutoNamed
                  ? existingMeal.name
                  : t('meal.namePlaceholder')
          }
          className={`mt-1.5 w-full rounded-xl border bg-white px-3.5 py-2.5 text-sm outline-none focus:ring-2 dark:bg-slate-950 ${
            favoriteNameError
              ? 'border-rose-500 text-rose-600 placeholder:text-rose-500 focus:border-rose-500 focus:ring-rose-500/20 dark:border-rose-500 dark:text-rose-400'
              : 'border-slate-300 text-slate-900 focus:border-emerald-500 focus:ring-emerald-500/20 dark:border-slate-700 dark:text-slate-100'
          }`}
        />

        {favoriteNameError && (
          <p role="alert" className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">
            {t('favorites.nameRequired')}
          </p>
        )}

        {favoriteConflictInfo && (
          <div
            role="status"
            className="mt-3 flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs text-sky-800 dark:border-sky-900/60 dark:bg-sky-950/50 dark:text-sky-200"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{t('favorites.alreadyExistsMessage', { name: favoriteConflictInfo })}</span>
          </div>
        )}

        {!isFavoriteMode && (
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
        )}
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
                <li
                  key={portion.id}
                  className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs transition hover:border-emerald-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-emerald-700"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setDraftMealName(resolvedEntityId, mealName);
                      playSound('click');
                      navigate(buildPortionPath(portion.id));
                    }}
                    className="flex min-w-0 flex-1 items-center justify-between gap-3 text-left"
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

                  <button
                    type="button"
                    onClick={() => setPortionPendingDelete(portion)}
                    aria-label={t('meal.deletePortionAria', { name: portion.name })}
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

      <ConfirmDialog
        open={portionPendingDelete !== null}
        title={t('meal.deletePortionTitle')}
        message={t('meal.deletePortionMessage', { name: portionPendingDelete?.name ?? '' })}
        onConfirm={() => void handleConfirmDeletePortion()}
        onCancel={() => setPortionPendingDelete(null)}
      />

      {!isFavoriteMode && (
        <SaveFavoriteModal
          open={saveFavoriteModalOpen}
          initialName={defaultFavoritePromptName}
          portions={portions}
          existingFavorites={favoriteMeals}
          onSave={async (favName, overwriteId) => {
            const saved = await saveFavoriteMeal(favName, portions, overwriteId);
            playSound(saved ? 'save' : 'error');
            if (saved) setSavedFavoriteNotice(t('favorites.savedNotice', { name: favName }));
          }}
          onClose={() => setSaveFavoriteModalOpen(false)}
        />
      )}

      {isFavoriteMode && (
        <>
          <ConfirmDialog
            open={pendingOverwriteFavorite !== null}
            title={t('favorites.overwriteTitle')}
            message={t('favorites.overwriteMessage', {
              name: pendingOverwriteFavorite?.name ?? '',
            })}
            confirmLabel={t('favorites.overwriteButton')}
            destructive={false}
            onConfirm={() => void handleConfirmOverwriteFavorite()}
            onCancel={() => setPendingOverwriteFavorite(null)}
          />

          <ConfirmDialog
            open={deleteFavoriteDialogOpen}
            title={existingFavorite ? t('favorites.deleteTitle') : t('favorites.discardDraftTitle')}
            message={
              existingFavorite
                ? t('favorites.deleteMessage', { name: existingFavorite.name })
                : t('favorites.discardDraftMessage')
            }
            confirmLabel={existingFavorite ? undefined : t('favorites.discardDraft')}
            onConfirm={() => void handleConfirmDeleteFavorite()}
            onCancel={() => setDeleteFavoriteDialogOpen(false)}
          />
        </>
      )}
    </PageShell>
  );
}
