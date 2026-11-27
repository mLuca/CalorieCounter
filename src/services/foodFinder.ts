import type { NutrientProfile } from '../types/models';
import { roundNutrient } from './nutrition';

/**
 * Result returned by the Open Food Facts food-finder service.
 * Nutrients are normalized to per-100g values so `food-portion-page` can
 * pre-populate its default `100g` unit cleanly.
 */
export interface FoodLookupResult {
  barcode: string;
  name: string;
  brand?: string;
  nutrientsPer100g: NutrientProfile;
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
  'fields=product_name,product_name_de,generic_name,generic_name_de,brands,nutriments';

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Extracts per-100g calories, carbs, proteins, and fats from an Open Food Facts
 * nutriments payload. Falls back from `energy-kcal_100g` to converting kJ (`energy_100g`)
 * when German labels only report kilojoules.
 */
function parseNutriments(nutriments?: Record<string, unknown>): NutrientProfile {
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

      return {
        barcode,
        name: name || barcode,
        brand: product.brands?.trim() || undefined,
        nutrientsPer100g: parseNutriments(product.nutriments),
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
