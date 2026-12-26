import { useCallback, useRef, useState } from 'react';
import { generateId } from '../services/crypto';
import * as favoriteEdits from '../services/favoriteEdits';
import { cloneFavoriteToMeal, clonePortions } from '../services/favoriteMeals';
import * as mealEdits from '../services/mealEdits';
import type { SaveQueue } from '../services/saveQueue';
import type { FavoriteMeal, FoodPortion, Meal } from '../types/models';

/**
 * Changes meals and favourites of the open profile, and holds what is not stored yet: typed
 * meal names and new favourites. The edits themselves are in `mealEdits` and `favoriteEdits`.
 * They may be repeated, so everything they need (IDs, times, copies, drafts) is created here.
 */
export function useProfileEdits(saveQueue: SaveQueue) {
  /** Foods of new favourites by favourite ID */
  const [favoriteDrafts, setFavoriteDrafts] = useState<Record<string, FoodPortion[]>>({});
  /** Meal names that were typed but not stored, by meal ID */
  const draftMealNamesRef = useRef<Map<string, string>>(new Map());

  const upsertMeal = useCallback(
    (dateKey: string, meal: Meal) => saveQueue.edit(mealEdits.upsertMeal(dateKey, meal)),
    [saveQueue],
  );

  const deleteMeal = useCallback(
    (dateKey: string, mealId: string) => saveQueue.edit(mealEdits.deleteMeal(dateKey, mealId)),
    [saveQueue],
  );

  const upsertPortion = useCallback(
    (dateKey: string, mealId: string, portion: FoodPortion, fallbackMealName?: string) => {
      // Read once: the draft is gone when the edit has to be repeated on a newer version
      const draftName =
        draftMealNamesRef.current.get(mealId)?.trim() || fallbackMealName?.trim() || '';
      const now = new Date().toISOString();
      return saveQueue.edit(
        mealEdits.upsertPortion({ dateKey, mealId, portion, draftName, now }),
      );
    },
    [saveQueue],
  );

  const deletePortion = useCallback(
    (dateKey: string, mealId: string, portionId: string) =>
      saveQueue.edit(
        mealEdits.deletePortion(dateKey, mealId, portionId, new Date().toISOString()),
      ),
    [saveQueue],
  );

  /**
   * Saves a meal snapshot (name + cloned portions) as a favourite meal.
   * When `overwriteId` is supplied, updates that existing favourite in place.
   * Resolves to `null` when the favourite could not be stored.
   */
  const saveFavoriteMeal = useCallback(
    async (
      name: string,
      portions: FoodPortion[],
      overwriteId?: string,
    ): Promise<FavoriteMeal | null> => {
      const trimmedName = name.trim();
      if (!trimmedName) return null;

      // Created once, so the returned IDs stay valid if the edit has to be repeated
      const snapshot = {
        newId: generateId(),
        name: trimmedName,
        portions: clonePortions(portions),
        overwriteId,
        now: new Date().toISOString(),
      };
      let savedFavorite: FavoriteMeal | null = null;
      const stored = await saveQueue.edit((current) => {
        const result = favoriteEdits.saveFavorite(current, snapshot);
        savedFavorite = result.saved;
        return result.profile;
      });

      return stored ? savedFavorite : null;
    },
    [saveQueue],
  );

  const discardFavoriteDraft = useCallback((favoriteId: string) => {
    setFavoriteDrafts((drafts) => {
      if (!(favoriteId in drafts)) return drafts;
      const { [favoriteId]: _discarded, ...others } = drafts;
      return others;
    });
  }, []);

  const upsertFavoriteMeal = useCallback(
    (favorite: FavoriteMeal, overwriteExistingId?: string) => {
      discardFavoriteDraft(favorite.id);
      return saveQueue.edit(
        favoriteEdits.upsertFavorite({
          favorite,
          overwriteExistingId,
          portionCopies: clonePortions(favorite.portions),
          now: new Date().toISOString(),
        }),
      );
    },
    [saveQueue, discardFavoriteDraft],
  );

  const deleteFavoriteMeal = useCallback(
    (favoriteId: string) => saveQueue.edit(favoriteEdits.deleteFavorite(favoriteId)),
    [saveQueue],
  );

  /**
   * Adds or updates a food of a favourite. A new favourite stays a draft until the editor has
   * checked its name and stores it with `upsertFavoriteMeal`, so neither nameless nor duplicate
   * entries reach the favourites list. The food itself is cached either way.
   */
  const upsertFavoritePortion = useCallback(
    (favoriteId: string, portion: FoodPortion) => {
      const now = new Date().toISOString();
      const isStored = saveQueue.session?.profile.favoriteMeals?.some((f) => f.id === favoriteId);
      if (isStored) {
        return saveQueue.edit(favoriteEdits.upsertFavoritePortion(favoriteId, portion, now));
      }

      const previousPortion = favoriteDrafts[favoriteId]?.find((p) => p.id === portion.id);
      setFavoriteDrafts((drafts) => ({
        ...drafts,
        [favoriteId]: favoriteEdits.putPortion(drafts[favoriteId] ?? [], portion),
      }));
      return saveQueue.edit(favoriteEdits.cacheDraftPortion(previousPortion, portion, now));
    },
    [saveQueue, favoriteDrafts],
  );

  const deleteFavoritePortion = useCallback(
    async (favoriteId: string, portionId: string) => {
      if (favoriteDrafts[favoriteId]) {
        setFavoriteDrafts((drafts) => ({
          ...drafts,
          [favoriteId]: (drafts[favoriteId] ?? []).filter((p) => p.id !== portionId),
        }));
        return true;
      }
      return saveQueue.edit(
        favoriteEdits.deleteFavoritePortion(favoriteId, portionId, new Date().toISOString()),
      );
    },
    [saveQueue, favoriteDrafts],
  );

  /**
   * Imports an independent deep copy of a favourite meal into the specified day.
   * Marks the logged meal with `isUnmodifiedFavorite: true` so the UI displays an
   * outlined star until the user edits it.
   */
  const addFavoriteMealToDay = useCallback(
    async (dateKey: string, favoriteId: string): Promise<Meal | null> => {
      const favorite = saveQueue.session?.profile.favoriteMeals?.find((f) => f.id === favoriteId);
      if (!favorite) return null;

      // Copied once, so the meal stays the same if the edit has to be repeated
      const createdMeal = cloneFavoriteToMeal(favorite, new Date().toISOString());
      const stored = await saveQueue.edit(mealEdits.addMeal(dateKey, createdMeal));
      return stored ? createdMeal : null;
    },
    [saveQueue],
  );

  const getDraftMealName = useCallback(
    (mealId: string) => draftMealNamesRef.current.get(mealId),
    [],
  );

  const setDraftMealName = useCallback((mealId: string, name: string) => {
    draftMealNamesRef.current.set(mealId, name);
  }, []);

  const clearDraftMealName = useCallback((mealId: string) => {
    draftMealNamesRef.current.delete(mealId);
  }, []);

  /** Must be called when another profile is opened, or none. */
  const clearDrafts = useCallback(() => {
    draftMealNamesRef.current.clear();
    setFavoriteDrafts({});
  }, []);

  return {
    upsertMeal,
    deleteMeal,
    upsertPortion,
    deletePortion,
    saveFavoriteMeal,
    upsertFavoriteMeal,
    deleteFavoriteMeal,
    upsertFavoritePortion,
    deleteFavoritePortion,
    addFavoriteMealToDay,
    favoriteDrafts,
    discardFavoriteDraft,
    getDraftMealName,
    setDraftMealName,
    clearDraftMealName,
    clearDrafts,
  };
}
