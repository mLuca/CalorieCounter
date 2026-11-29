import type { NutrientProfile } from '../types/models';
import { roundNutrient } from './nutrition';

/**
 * Result returned by the Open Food Facts food-finder service.
 * Nutrients are normalized to per-100g values, and when the database (DE or World
 * fallback) also provides serving/portion data, `nutrientsPerPortion` and `servingSize`
 * are populated so `food-portion-page` can preselect the `Portion` unit.
 */
export interface FoodLookupResult {
  barcode: string;
  name: string;
  brand?: string;
  nutrientsPer100g: NutrientProfile;
  /** Per-portion/serving nutrients when available in Open Food Facts */
  nutrientsPerPortion?: NutrientProfile;
  /** Human-readable portion description (e.g., "1 Riegel (45 g)" or "30 g") */
  servingSize?: string;
  source: 'openfoodfacts-de' | 'openfoodfacts-world';
}

export class FoodNotFoundError extends Error {
  readonly barcode: string;
  constructor(barcode: string) {
    super(`No food found for barcode ${barcode}`);
    this.name = 'FoodNotFoundError';
    this.barcode = barcode;
  }
}

export class FoodLookupNetworkError extends Error {
  constructor(message = 'Failed to reach Open Food Facts') {
    super(message);
    this.name = 'FoodLookupNetworkError';
  }
}

interface OpenFoodFactsProduct {
  product_name_de?: string;
  product_name?: string;
  generic_name_de?: string;
  generic_name?: string;
  brands?: string;
  serving_size?: string;
  serving_quantity?: number | string;
  serving_quantity_unit?: string;
  nutriments?: Record<string, unknown>;
}

interface OpenFoodFactsResponse {
  status?: number;
  product?: OpenFoodFactsProduct;
}

const ENDPOINTS: Array<{
  source: FoodLookupResult['source'];
  baseUrl: string;
}> = [
  {
    source: 'openfoodfacts-de',
    baseUrl: 'https://de.openfoodfacts.org/api/v2/product',
  },
  {
    source: 'openfoodfacts-world',
    baseUrl: 'https://world.openfoodfacts.org/api/v2/product',
  },
];

const FIELDS_PARAM =
  'fields=product_name,product_name_de,generic_name,generic_name_de,brands,serving_size,serving_quantity,serving_quantity_unit,nutriments';

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.replace(',', '.'));
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Extracts per-100g calories, carbs, proteins, and fats from an Open Food Facts
 * nutriments payload. Falls back from `energy-kcal_100g` to converting kJ (`energy_100g`)
 * when German labels only report kilojoules.
 */
function parseNutrimentsPer100g(nutriments?: Record<string, unknown>): NutrientProfile {
  if (!nutriments) {
    return { calories: 0, carbs: 0, proteins: 0, fats: 0 };
  }

  let calories =
    toNumber(nutriments['energy-kcal_100g']) ??
    toNumber(nutriments['energy-kcal_value']) ??
    toNumber(nutriments['energy-kcal']);

  if (calories === null) {
    const energyKj =
      toNumber(nutriments['energy-kj_100g']) ?? toNumber(nutriments['energy_100g']);
    calories = energyKj !== null ? energyKj / 4.184 : 0;
  }

  const carbs =
    toNumber(nutriments['carbohydrates_100g']) ?? toNumber(nutriments['carbohydrates']) ?? 0;
  const proteins =
    toNumber(nutriments['proteins_100g']) ?? toNumber(nutriments['proteins']) ?? 0;
  const fats = toNumber(nutriments['fat_100g']) ?? toNumber(nutriments['fat']) ?? 0;

  return {
    calories: roundNutrient(calories),
    carbs: roundNutrient(carbs),
    proteins: roundNutrient(proteins),
    fats: roundNutrient(fats),
  };
}

/**
 * Extracts a serving weight/volume in grams or milliliters from Open Food Facts
 * `serving_quantity` or a free-text `serving_size` string (e.g., "1 Riegel (45 g)" -> 45).
 */
function extractServingQuantityGrams(product: OpenFoodFactsProduct): number | null {
  const unit = product.serving_quantity_unit?.trim().toLowerCase();
  const unitIsGramOrMl = !unit || unit === 'g' || unit === 'ml';

  const directQty = toNumber(product.serving_quantity);
  if (directQty !== null && directQty > 0 && unitIsGramOrMl) {
    return directQty;
  }

  if (product.serving_size) {
    const match = product.serving_size.match(/(\d+(?:[.,]\d+)?)\s*(g|ml)\b/i);
    if (match) {
      const parsed = toNumber(match[1]);
      if (parsed !== null && parsed > 0) {
        return parsed;
      }
    }
  }

  return null;
}

/**
 * Resolves per-portion (per-serving) nutrition from Open Food Facts (works identically
 * on both the DE endpoint and World fallback):
 * 1. Uses explicit `*_serving` nutriments when provided by the database.
 * 2. Otherwise derives per-portion nutrients from `nutrientsPer100g` × (`servingQuantity / 100`)
 *    when a valid gram/ml `serving_quantity` or `serving_size` is present.
 * Returns `undefined` when the database contains no portion/serving information.
 */
function parsePortionInfo(
  product: OpenFoodFactsProduct,
  nutrientsPer100g: NutrientProfile,
): { nutrientsPerPortion?: NutrientProfile; servingSize?: string } {
  const nutriments = product.nutriments;
  const servingQuantity = extractServingQuantityGrams(product);
  const rawServingSize = product.serving_size?.trim();
  const servingSize =
    rawServingSize ||
    (servingQuantity !== null
      ? `${servingQuantity} ${product.serving_quantity_unit?.trim() || 'g'}`
      : undefined);

  if (nutriments) {
    let servingCalories = toNumber(nutriments['energy-kcal_serving']);
    if (servingCalories === null) {
      const servingKj =
        toNumber(nutriments['energy-kj_serving']) ?? toNumber(nutriments['energy_serving']);
      if (servingKj !== null) {
        servingCalories = servingKj / 4.184;
      }
    }

    const servingCarbs = toNumber(nutriments['carbohydrates_serving']);
    const servingProteins = toNumber(nutriments['proteins_serving']);
    const servingFats = toNumber(nutriments['fat_serving']);

    const hasExplicitServing =
      servingCalories !== null ||
      servingCarbs !== null ||
      servingProteins !== null ||
      servingFats !== null;

    if (hasExplicitServing) {
      const ratio = servingQuantity !== null ? servingQuantity / 100 : null;
      return {
        servingSize,
        nutrientsPerPortion: {
          calories: roundNutrient(
            servingCalories ?? (ratio !== null ? nutrientsPer100g.calories * ratio : 0),
          ),
          carbs: roundNutrient(
            servingCarbs ?? (ratio !== null ? nutrientsPer100g.carbs * ratio : 0),
          ),
          proteins: roundNutrient(
            servingProteins ?? (ratio !== null ? nutrientsPer100g.proteins * ratio : 0),
          ),
          fats: roundNutrient(
            servingFats ?? (ratio !== null ? nutrientsPer100g.fats * ratio : 0),
          ),
        },
      };
    }
  }

  // Fallback: derive per-portion values from serving quantity (g/ml) + per-100g nutriments
  if (servingQuantity !== null) {
    const factor = servingQuantity / 100;
    return {
      servingSize,
      nutrientsPerPortion: {
        calories: roundNutrient(nutrientsPer100g.calories * factor),
        carbs: roundNutrient(nutrientsPer100g.carbs * factor),
        proteins: roundNutrient(nutrientsPer100g.proteins * factor),
        fats: roundNutrient(nutrientsPer100g.fats * factor),
      },
    };
  }

  return {};
}

/**
 * Sanitizes a scanned or typed barcode to digits only (EAN-8, EAN-13, UPC-A, etc.).
 */
export function sanitizeBarcode(raw: string): string {
  return raw.replace(/\D/g, '').trim();
}

/**
 * Looks up a barcode against the German Open Food Facts endpoint first, falling back
 * to the global Open Food Facts endpoint if not found in the regional index.
 */
export async function lookupFoodByBarcode(
  rawBarcode: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<FoodLookupResult> {
  const barcode = sanitizeBarcode(rawBarcode);
  if (barcode.length < 4) {
    throw new FoodNotFoundError(rawBarcode);
  }

  let sawNetworkFailure = false;

  for (const endpoint of ENDPOINTS) {
    try {
      const url = `${endpoint.baseUrl}/${encodeURIComponent(barcode)}.json?${FIELDS_PARAM}`;
      const response = await fetchFn(url, {
        headers: {
          Accept: 'application/json',
        },
      });

      if (response.status === 404) {
        continue;
      }
      if (!response.ok) {
        sawNetworkFailure = true;
        continue;
      }

      const payload = (await response.json()) as OpenFoodFactsResponse;
      if (payload.status !== 1 || !payload.product) {
        continue;
      }

      const product = payload.product;
      const name = (
        product.product_name_de ||
        product.product_name ||
        product.generic_name_de ||
        product.generic_name ||
        ''
      ).trim();

      const nutrientsPer100g = parseNutrimentsPer100g(product.nutriments);
      const { nutrientsPerPortion, servingSize } = parsePortionInfo(product, nutrientsPer100g);

      return {
        barcode,
        name: name || barcode,
        brand: product.brands?.trim() || undefined,
        nutrientsPer100g,
        ...(nutrientsPerPortion ? { nutrientsPerPortion } : {}),
        ...(servingSize ? { servingSize } : {}),
        source: endpoint.source,
      };
    } catch {
      sawNetworkFailure = true;
    }
  }

  if (sawNetworkFailure) {
    throw new FoodLookupNetworkError();
  }
  throw new FoodNotFoundError(barcode);
}
