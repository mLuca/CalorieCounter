import type { FavoriteMeal, FoodPortion, UserProfileData } from '../types/models';
import { updateFoodCache } from './foodCache';
import type { ProfileEdit } from './saveQueue';

/*
 * Edits of favourite meals. An edit is repeated on a newer profile if another tab has saved
 * first, so everything that would differ the second time (IDs, times, copies) is passed in.
 */

/** Adds a food to a list, or replaces the one with the same ID. */
export function putPortion(portions: FoodPortion[], portion: FoodPortion): FoodPortion[] {
  return portions.some((p) => p.id === portion.id)
    ? portions.map((p) => (p.id === portion.id ? portion : p))
    : [...portions, portion];
}

export interface FavoriteSnapshot {
  /** Used if a new favourite is created */
  newId: string;
  name: string;
  /** Copies with their own IDs, independent of the meal they come from */
  portions: FoodPortion[];
  /** An existing favourite to replace. If it is gone, a new one is created. */
  overwriteId?: string;
  now: string;
}

/** Saves a meal as a favourite and also returns the favourite as it was stored. */
export function saveFavorite(
  profile: UserProfileData,
  { newId, name, portions, overwriteId, now }: FavoriteSnapshot,
): { profile: UserProfileData; saved: FavoriteMeal } {
  const favorites = profile.favoriteMeals ?? [];
  const target = overwriteId ? favorites.find((f) => f.id === overwriteId) : undefined;
  const saved: FavoriteMeal = target
    ? { ...target, name, portions, updatedAt: now }
    : { id: newId, name, portions, createdAt: now, updatedAt: now };
  return {
    profile: {
      ...profile,
      favoriteMeals: target
        ? favorites.map((f) => (f === target ? saved : f))
        : [...favorites, saved],
    },
    saved,
  };
}

export interface FavoriteChange {
  favorite: FavoriteMeal;
  /** Another favourite whose name was taken over, and which this one replaces */
  overwriteExistingId?: string;
  /** Copies of the foods, used when replacing another favourite */
  portionCopies: FoodPortion[];
  now: string;
}

/**
 * Creates or renames a favourite. Like for meals, the foods of an existing favourite are only
 * changed by portion edits. With `overwriteExistingId`, that favourite gets the edited content
 * and the edited one is removed.
 */
export function upsertFavorite({
  favorite,
  overwriteExistingId,
  portionCopies,
  now,
}: FavoriteChange): ProfileEdit {
  return (profile) => {
    const favorites = profile.favoriteMeals ?? [];
    const changes = { name: favorite.name.trim(), updatedAt: now };
    // Another tab may have deleted the favourite that was to be overwritten
    const overwrites =
      overwriteExistingId !== favorite.id && favorites.some((f) => f.id === overwriteExistingId);

    let nextFavorites: FavoriteMeal[];
    if (overwrites) {
      // Overwrite the conflicting favourite with the edited content and drop the old source ID
      nextFavorites = favorites
        .filter((f) => f.id !== favorite.id)
        .map((f) =>
          f.id === overwriteExistingId ? { ...f, ...changes, portions: portionCopies } : f,
        );
    } else {
      nextFavorites = favorites.some((f) => f.id === favorite.id)
        ? favorites.map((f) => (f.id === favorite.id ? { ...f, ...changes } : f))
        : [...favorites, { ...favorite, ...changes }];
    }
    return { ...profile, favoriteMeals: nextFavorites };
  };
}

export function deleteFavorite(favoriteId: string): ProfileEdit {
  return (profile) => ({
    ...profile,
    favoriteMeals: (profile.favoriteMeals ?? []).filter((f) => f.id !== favoriteId),
  });
}

/** Adds or replaces a food of a stored favourite. */
export function upsertFavoritePortion(
  favoriteId: string,
  portion: FoodPortion,
  now: string,
): ProfileEdit {
  return (profile) => {
    const favorites = profile.favoriteMeals ?? [];
    const previousPortion = favorites
      .find((f) => f.id === favoriteId)
      ?.portions.find((p) => p.id === portion.id);
    return {
      ...profile,
      foodCache: updateFoodCache(profile, previousPortion, portion, now),
      favoriteMeals: favorites.map((f) =>
        f.id === favoriteId
          ? { ...f, portions: putPortion(f.portions, portion), updatedAt: now }
          : f,
      ),
    };
  };
}

/** Only remembers a food of a favourite that is still a draft and not stored itself. */
export function cacheDraftPortion(
  previousPortion: FoodPortion | undefined,
  portion: FoodPortion,
  now: string,
): ProfileEdit {
  return (profile) => ({
    ...profile,
    foodCache: updateFoodCache(profile, previousPortion, portion, now),
  });
}

export function deleteFavoritePortion(
  favoriteId: string,
  portionId: string,
  now: string,
): ProfileEdit {
  return (profile) => ({
    ...profile,
    favoriteMeals: (profile.favoriteMeals ?? []).map((f) =>
      f.id === favoriteId
        ? { ...f, portions: f.portions.filter((p) => p.id !== portionId), updatedAt: now }
        : f,
    ),
  });
}
