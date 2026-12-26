import type { FoodPortion, Meal, UserProfileData } from '../types/models';
import { arePortionsEquivalent } from './favoriteMeals';
import { updateFoodCache } from './foodCache';
import { resolveAutoMealName } from './mealNaming';
import type { ProfileEdit } from './saveQueue';

/*
 * Edits of logged meals. An edit is repeated on a newer profile if another tab has saved first,
 * so everything that would differ the second time (IDs, times, drafts) is passed in.
 */

function mealsOf(profile: UserProfileData, dateKey: string): Meal[] {
  return profile.logs[dateKey]?.meals ?? [];
}

function withMeals(profile: UserProfileData, dateKey: string, meals: Meal[]): UserProfileData {
  return { ...profile, logs: { ...profile.logs, [dateKey]: { date: dateKey, meals } } };
}

export function addMeal(dateKey: string, meal: Meal): ProfileEdit {
  return (profile) => withMeals(profile, dateKey, [...mealsOf(profile, dateKey), meal]);
}

/**
 * Adds a meal or renames an existing one. The foods of an existing meal are only changed by
 * portion edits, so a rename cannot undo what another tab did to them.
 */
export function upsertMeal(dateKey: string, meal: Meal): ProfileEdit {
  return (profile) => {
    const meals = mealsOf(profile, dateKey);

    const rename = (existing: Meal): Meal => {
      const name = meal.isAutoNamed
        ? resolveAutoMealName(meal.id, existing.portions, meals)
        : meal.name;
      return {
        ...existing,
        name,
        isAutoNamed: meal.isAutoNamed,
        ...(existing.isUnmodifiedFavorite
          ? { isUnmodifiedFavorite: name.trim() === existing.name.trim() }
          : {}),
        updatedAt: meal.updatedAt,
      };
    };

    // The food cache is only updated by portion edits: this meal may be old, and its
    // values must not replace newer ones.
    return withMeals(
      profile,
      dateKey,
      meals.some((m) => m.id === meal.id)
        ? meals.map((m) => (m.id === meal.id ? rename(m) : m))
        : [...meals, meal],
    );
  };
}

/** Deletes a meal, and the day with its last one. */
export function deleteMeal(dateKey: string, mealId: string): ProfileEdit {
  return (profile) => {
    if (!profile.logs[dateKey]) return profile;

    const nextMeals = mealsOf(profile, dateKey).filter((m) => m.id !== mealId);
    if (nextMeals.length > 0) return withMeals(profile, dateKey, nextMeals);
    const { [dateKey]: _emptyDay, ...otherDays } = profile.logs;
    return { ...profile, logs: otherDays };
  };
}

export interface MealPortionChange {
  dateKey: string;
  mealId: string;
  portion: FoodPortion;
  /** A name typed for the meal before the food was opened, or an empty text */
  draftName: string;
  now: string;
}

/** Adds or replaces a food of a meal. A meal that does not exist yet is created with it. */
export function upsertPortion({
  dateKey,
  mealId,
  portion,
  draftName,
  now,
}: MealPortionChange): ProfileEdit {
  return (profile) => {
    const meals = mealsOf(profile, dateKey);
    const mealIndex = meals.findIndex((m) => m.id === mealId);

    let nextMeals: Meal[];
    let previousPortion: FoodPortion | undefined;
    if (mealIndex >= 0) {
      const targetMeal = meals[mealIndex];
      const portionIndex = targetMeal.portions.findIndex((p) => p.id === portion.id);
      previousPortion = targetMeal.portions[portionIndex];
      const nextPortions =
        portionIndex >= 0
          ? targetMeal.portions.map((p, idx) => (idx === portionIndex ? portion : p))
          : [...targetMeal.portions, portion];

      let nextName = targetMeal.name;
      let nextIsAutoNamed = targetMeal.isAutoNamed;
      if (targetMeal.isAutoNamed) {
        if (draftName) {
          nextName = draftName;
          nextIsAutoNamed = false;
        } else {
          nextName = resolveAutoMealName(mealId, nextPortions, meals);
          nextIsAutoNamed = true;
        }
      } else if (draftName) {
        // Keep a rename the user typed before opening this food item
        nextName = draftName;
      }

      const portionChanged =
        portionIndex < 0 || !arePortionsEquivalent(targetMeal.portions[portionIndex], portion);
      const nextIsUnmodifiedFavorite =
        targetMeal.isUnmodifiedFavorite &&
        !portionChanged &&
        nextName.trim() === targetMeal.name.trim();

      const updatedMeal: Meal = {
        ...targetMeal,
        name: nextName,
        ...(nextIsAutoNamed !== undefined ? { isAutoNamed: nextIsAutoNamed } : {}),
        ...(targetMeal.isUnmodifiedFavorite !== undefined
          ? { isUnmodifiedFavorite: Boolean(nextIsUnmodifiedFavorite) }
          : {}),
        portions: nextPortions,
        updatedAt: now,
      };
      nextMeals = meals.map((m, idx) => (idx === mealIndex ? updatedMeal : m));
    } else {
      // Meal does not exist yet: create it and append it to the end of the day's meals
      const isAutoNamed = draftName.length === 0;
      const newMeal: Meal = {
        id: mealId,
        name: isAutoNamed ? resolveAutoMealName(mealId, [portion], meals) : draftName,
        isAutoNamed,
        portions: [portion],
        createdAt: now,
        updatedAt: now,
      };
      nextMeals = [...meals, newMeal];
    }

    return {
      ...withMeals(profile, dateKey, nextMeals),
      foodCache: updateFoodCache(profile, previousPortion, portion, now),
    };
  };
}

export function deletePortion(
  dateKey: string,
  mealId: string,
  portionId: string,
  now: string,
): ProfileEdit {
  return (profile) => {
    if (!profile.logs[dateKey]) return profile;

    const meals = mealsOf(profile, dateKey);
    const nextMeals = meals.map((meal) => {
      if (meal.id !== mealId) return meal;
      const nextPortions = meal.portions.filter((p) => p.id !== portionId);
      const removed = nextPortions.length !== meal.portions.length;
      return {
        ...meal,
        ...(meal.isAutoNamed ? { name: resolveAutoMealName(mealId, nextPortions, meals) } : {}),
        ...(removed && meal.isUnmodifiedFavorite ? { isUnmodifiedFavorite: false } : {}),
        portions: nextPortions,
        updatedAt: now,
      };
    });
    return withMeals(profile, dateKey, nextMeals);
  };
}
