import type {
  CachedFoodItem,
  FoodPortion,
  UserProfileData,
} from '../types/models';
import { hasSameFoodData } from './favoriteMeals';
import { decodeHtmlEntities } from './foodFinder';

const IGNORED_PLACEHOLDER_NAMES = new Set([
  'unbenanntes lebensmittel',
  'untitled food',
]);

export function normalizeFoodName(name: string): string {
  return name.trim().toLowerCase();
}

export function makeFoodCacheKey(portion: Pick<FoodPortion, 'name' | 'barcode'>): string | null {
  if (portion.barcode && portion.barcode.trim()) {
    return `barcode:${portion.barcode.trim()}`;
  }
  const normalized = normalizeFoodName(portion.name);
  if (!normalized || IGNORED_PLACEHOLDER_NAMES.has(normalized)) {
    return null;
  }
  return `manual:${normalized}`;
}

function toCachedFood(key: string, portion: FoodPortion, updatedAt: string): CachedFoodItem {
  const barcode = portion.barcode?.trim() || undefined;
  return {
    key,
    name: decodeHtmlEntities(portion.name),
    source: barcode ? 'barcode' : 'manual',
    barcode,
    brand: decodeHtmlEntities(portion.brand) || undefined,
    unit: portion.unit,
    nutrientsPerUnit: { ...portion.nutrientsPerUnit },
    servingSize: decodeHtmlEntities(portion.servingSize) || undefined,
    missingNutrients: portion.missingNutrients,
    dbName: portion.dbName,
    hasCustomNutrients: portion.hasCustomNutrients,
    dbNutrientsPer100g: portion.dbNutrientsPer100g ? { ...portion.dbNutrientsPer100g } : undefined,
    dbNutrientsPerPortion: portion.dbNutrientsPerPortion
      ? { ...portion.dbNutrientsPerPortion }
      : undefined,
    updatedAt,
  };
}

/**
 * Adds or updates a `CachedFoodItem` entry derived from a saved `FoodPortion`.
 *
 * - Barcode items are keyed by `barcode:<ean>` with `source: 'barcode'`.
 * - Manual items are keyed by `manual:<normalizedName>` with `source: 'manual'`,
 *   so editing a manually inputted food's nutrients overwrites its cached values.
 */
export function upsertFoodCacheFromPortion(
  existingCache: CachedFoodItem[] | undefined,
  portion: FoodPortion,
  timestampIso: string = new Date().toISOString(),
): CachedFoodItem[] {
  const current = existingCache ?? [];
  const key = makeFoodCacheKey(portion);
  if (!key) return [...current];

  const nextItem = toCachedFood(key, portion, timestampIso);
  return current.some((item) => item.key === key)
    ? current.map((item) => (item.key === key ? nextItem : item))
    : [...current, nextItem];
}

/**
 * Returns the food cache after saving a portion. Changing only the amount of an existing
 * portion leaves it untouched, so editing an old meal cannot bring back outdated nutrients.
 */
export function updateFoodCache(
  profile: UserProfileData,
  previous: FoodPortion | undefined,
  saved: FoodPortion,
  timestampIso: string,
): CachedFoodItem[] {
  const cache = profile.foodCache ?? [];
  if (previous && hasSameFoodData(previous, saved)) return cache;
  return upsertFoodCacheFromPortion(cache, saved, timestampIso);
}

/**
 * Returns the profile's food cache. Profiles older than the cache get one built from their
 * logged foods (oldest to newest, so the latest values win). Called once when a profile is
 * opened; every version that stored a cache stored a complete one, so an existing cache only
 * has its texts cleaned up.
 */
export function getEffectiveFoodCache(
  profile: Pick<UserProfileData, 'logs' | 'foodCache'>,
): CachedFoodItem[] {
  if (profile.foodCache) {
    return profile.foodCache.map((item) => ({
      ...item,
      name: decodeHtmlEntities(item.name),
      brand: decodeHtmlEntities(item.brand) || undefined,
      servingSize: decodeHtmlEntities(item.servingSize) || undefined,
    }));
  }

  const map = new Map<string, CachedFoodItem>();
  for (const dateKey of Object.keys(profile.logs).sort()) {
    for (const meal of profile.logs[dateKey].meals) {
      for (const portion of meal.portions) {
        const key = makeFoodCacheKey(portion);
        if (key) map.set(key, toCachedFood(key, portion, meal.updatedAt || meal.createdAt));
      }
    }
  }
  return Array.from(map.values());
}

/**
 * Searches cached foods using case-insensitive substring matching (anywhere inside
 * the food name or brand, not just starts-with). Ranks prefix matches first, then
 * most recently updated items.
 */
export function searchCachedFoods(
  cache: CachedFoodItem[],
  rawQuery: string,
  limit = 8,
): CachedFoodItem[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) {
    return [];
  }

  const matches = cache.filter((item) => {
    const nameMatch = item.name.toLowerCase().includes(query);
    const brandMatch = item.brand ? item.brand.toLowerCase().includes(query) : false;
    return nameMatch || brandMatch;
  });

  matches.sort((a, b) => {
    const aStarts = a.name.toLowerCase().startsWith(query) ? 1 : 0;
    const bStarts = b.name.toLowerCase().startsWith(query) ? 1 : 0;
    if (aStarts !== bStarts) return bStarts - aStarts;
    return b.updatedAt.localeCompare(a.updatedAt);
  });

  return matches.slice(0, limit);
}
