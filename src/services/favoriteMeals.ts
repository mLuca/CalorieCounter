import { generateId } from './crypto';
import type { FavoriteMeal, FoodPortion, Meal, NutrientProfile } from '../types/models';

const FLOAT_EPSILON = 1e-6;

/**
 * Normalizes a favourite meal name for case-insensitive duplicate checks.
 */
export function normalizeFavoriteName(name: string): string {
  return name.trim().toLocaleLowerCase();
}

function numbersEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= FLOAT_EPSILON;
}

function nutrientsEqual(a: NutrientProfile | undefined, b: NutrientProfile | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    numbersEqual(a.calories, b.calories) &&
    numbersEqual(a.carbs, b.carbs) &&
    numbersEqual(a.proteins, b.proteins) &&
    numbersEqual(a.fats, b.fats)
  );
}

/**
 * Checks whether two food portions represent the exact same food item, quantity,
 * unit, and nutrient profile (ignoring runtime `id`s).
 */
export function arePortionsEquivalent(a: FoodPortion, b: FoodPortion): boolean {
  return (
    a.name.trim() === b.name.trim() &&
    (a.barcode ?? '').trim() === (b.barcode ?? '').trim() &&
    (a.brand ?? '').trim() === (b.brand ?? '').trim() &&
    (a.servingSize ?? '').trim() === (b.servingSize ?? '').trim() &&
    a.unit === b.unit &&
    numbersEqual(a.amount, b.amount) &&
    nutrientsEqual(a.nutrientsPerUnit, b.nutrientsPerUnit)
  );
}

/**
 * Checks whether two portions describe the same food with the same nutrients, ignoring
 * how much of it was eaten. A confirmed 0 is not the same as a missing value.
 */
export function hasSameFoodData(a: FoodPortion, b: FoodPortion): boolean {
  const missing = (portion: FoodPortion) => [...(portion.missingNutrients ?? [])].sort().join();
  return arePortionsEquivalent({ ...a, amount: b.amount }, b) && missing(a) === missing(b);
}

/**
 * Produces a deterministic canonical key for a portion so two portion lists can be
 * compared order-independently without false negatives when items are reordered.
 */
function buildPortionCanonicalKey(portion: FoodPortion): string {
  const n = portion.nutrientsPerUnit;
  return JSON.stringify([
    portion.name.trim(),
    (portion.barcode ?? '').trim(),
    (portion.brand ?? '').trim(),
    (portion.servingSize ?? '').trim(),
    portion.unit,
    Math.round(portion.amount * 1e6),
    Math.round(n.calories * 1e6),
    Math.round(n.carbs * 1e6),
    Math.round(n.proteins * 1e6),
    Math.round(n.fats * 1e6),
  ]);
}

/**
 * Returns true when two portion lists contain the exact same food items and portions
 * (ignoring `id` values and list order).
 */
export function arePortionListsEquivalent(a: FoodPortion[], b: FoodPortion[]): boolean {
  if (a.length !== b.length) return false;
  const keysA = a.map(buildPortionCanonicalKey).sort();
  const keysB = b.map(buildPortionCanonicalKey).sort();
  for (let i = 0; i < keysA.length; i += 1) {
    if (keysA[i] !== keysB[i]) return false;
  }
  return true;
}

export type FavoriteNameConflict =
  | { kind: 'none' }
  | { kind: 'identical'; existing: FavoriteMeal }
  | { kind: 'different'; existing: FavoriteMeal };

/**
 * Checks whether saving a favourite meal with `name` and `portions` conflicts with an
 * existing favourite (excluding `excludeId` when editing an existing favourite):
 * - `'none'`: no favourite uses this name
 * - `'identical'`: a favourite with the same name already has identical items & portions
 * - `'different'`: a favourite with the same name exists with different items or portions
 */
export function checkFavoriteNameConflict(
  favorites: FavoriteMeal[],
  name: string,
  portions: FoodPortion[],
  excludeId?: string,
): FavoriteNameConflict {
  const normalizedTarget = normalizeFavoriteName(name);
  if (!normalizedTarget) {
    return { kind: 'none' };
  }

  const match = favorites.find(
    (fav) => fav.id !== excludeId && normalizeFavoriteName(fav.name) === normalizedTarget,
  );
  if (!match) {
    return { kind: 'none' };
  }

  if (arePortionListsEquivalent(match.portions, portions)) {
    return { kind: 'identical', existing: match };
  }
  return { kind: 'different', existing: match };
}

/**
 * Deep-clones a list of food portions with freshly generated IDs so saved favourites
 * and logged meals remain strictly independent snapshots.
 */
export function clonePortions(
  portions: FoodPortion[],
  idFactory: () => string = generateId,
): FoodPortion[] {
  return portions.map((portion) => ({
    ...portion,
    id: idFactory(),
    nutrientsPerUnit: { ...portion.nutrientsPerUnit },
    ...(portion.dbNutrientsPer100g ? { dbNutrientsPer100g: { ...portion.dbNutrientsPer100g } } : {}),
    ...(portion.dbNutrientsPerPortion
      ? { dbNutrientsPerPortion: { ...portion.dbNutrientsPerPortion } }
      : {}),
  }));
}

/**
 * Creates a brand-new independent `Meal` snapshot from a `FavoriteMeal`, flagged with
 * `isUnmodifiedFavorite: true` so the daily view shows an outlined star until edited.
 */
export function cloneFavoriteToMeal(
  favorite: FavoriteMeal,
  nowIso: string = new Date().toISOString(),
  idFactory: () => string = generateId,
): Meal {
  return {
    id: idFactory(),
    name: favorite.name,
    isAutoNamed: false,
    isUnmodifiedFavorite: true,
    portions: clonePortions(favorite.portions, idFactory),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

/**
 * Case-insensitive substring filter for searching saved favourite meals by meal name
 * or by any contained food item's name/brand.
 */
export function filterFavoriteMeals(favorites: FavoriteMeal[], query: string): FavoriteMeal[] {
  const trimmed = query.trim().toLocaleLowerCase();
  if (!trimmed) return favorites;
  return favorites.filter(
    (fav) =>
      fav.name.toLocaleLowerCase().includes(trimmed) ||
      fav.portions.some(
        (p) =>
          p.name.toLocaleLowerCase().includes(trimmed) ||
          (p.brand ? p.brand.toLocaleLowerCase().includes(trimmed) : false),
      ),
  );
}
