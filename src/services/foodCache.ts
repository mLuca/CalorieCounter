import type {
  CachedFoodItem,
  FoodPortion,
  UserProfileData,
} from '../types/models';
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
  const key = makeFoodCacheKey(portion);
  if (!key) {
    return existingCache ? [...existingCache] : [];
  }

  const trimmedName = decodeHtmlEntities(portion.name);
  const isBarcode = Boolean(portion.barcode && portion.barcode.trim());
  const nextItem: CachedFoodItem = {
    key,
    name: trimmedName,
    source: isBarcode ? 'barcode' : 'manual',
    barcode: isBarcode ? portion.barcode?.trim() : undefined,
    brand: decodeHtmlEntities(portion.brand) || undefined,
    unit: portion.unit,
    nutrientsPerUnit: { ...portion.nutrientsPerUnit },
    servingSize: decodeHtmlEntities(portion.servingSize) || undefined,
    dbNutrientsPer100g: portion.dbNutrientsPer100g ? { ...portion.dbNutrientsPer100g } : undefined,
    dbNutrientsPerPortion: portion.dbNutrientsPerPortion
      ? { ...portion.dbNutrientsPerPortion }
      : undefined,
    updatedAt: timestampIso,
  };

  const current = existingCache ?? [];
  const existingIdx = current.findIndex((item) => item.key === key);
  if (existingIdx >= 0) {
    return current.map((item, idx) => (idx === existingIdx ? nextItem : item));
  }
  return [...current, nextItem];
}

/**
 * Returns the user's cached foods, automatically backfilling any food portions
 * logged before `foodCache` existed so older profiles work seamlessly.
 */
export function getEffectiveFoodCache(profile: UserProfileData): CachedFoodItem[] {
  const map = new Map<string, CachedFoodItem>();

  // Backfill from historical logs first (oldest -> newest) so explicit cache entries take precedence
  const sortedDates = Object.keys(profile.logs).sort();
  for (const dateKey of sortedDates) {
    const log = profile.logs[dateKey];
    for (const meal of log.meals) {
      for (const portion of meal.portions) {
        const key = makeFoodCacheKey(portion);
        if (!key) continue;
        const isBarcode = Boolean(portion.barcode && portion.barcode.trim());
        map.set(key, {
          key,
          name: decodeHtmlEntities(portion.name),
          source: isBarcode ? 'barcode' : 'manual',
          barcode: isBarcode ? portion.barcode?.trim() : undefined,
          brand: decodeHtmlEntities(portion.brand) || undefined,
          unit: portion.unit,
          nutrientsPerUnit: { ...portion.nutrientsPerUnit },
          servingSize: decodeHtmlEntities(portion.servingSize) || undefined,
          dbNutrientsPer100g: portion.dbNutrientsPer100g
            ? { ...portion.dbNutrientsPer100g }
            : undefined,
          dbNutrientsPerPortion: portion.dbNutrientsPerPortion
            ? { ...portion.dbNutrientsPerPortion }
            : undefined,
          updatedAt: meal.updatedAt || meal.createdAt,
        });
      }
    }
  }

  for (const item of profile.foodCache ?? []) {
    map.set(item.key, {
      ...item,
      name: decodeHtmlEntities(item.name),
      brand: decodeHtmlEntities(item.brand) || undefined,
      servingSize: decodeHtmlEntities(item.servingSize) || undefined,
    });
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
