import { decodeHTML } from 'entities/decode';
import type { NutrientProfile } from '../types/models';
import { roundNutrient } from './nutrition';

/**
 * Decodes HTML character entities returned by Open Food Facts (e.g. `&quot;` -> `"`,
 * `&amp;` -> `&`, `&#39;` -> `'`, `&auml;` -> `ä`, `&nbsp;` -> space) before displaying
 * or caching strings. Performs a second pass when needed to clean double-encoded values.
 */
export function decodeHtmlEntities(raw?: string): string {
  if (!raw) return '';
  let decoded = decodeHTML(raw);
  const secondPass = decodeHTML(decoded);
  if (secondPass !== decoded) {
    decoded = secondPass;
  }
  return decoded.replace(/\u00A0/g, ' ').trim();
}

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
  /**
   * Indicates whether `nutrientsPer100g` was already returned by the lookup call.
   * Open Food Facts' Search-a-licious endpoint returns fast product matches without
   * `nutriments` (`nutrientsLoaded: false`), so the UI loads full nutrition via
   * `lookupFoodByBarcode(barcode)` when the user selects a search hit.
   */
  nutrientsLoaded?: boolean;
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
  readonly isOffline: boolean;
  constructor(message = 'Failed to reach Open Food Facts', isOffline = false) {
    super(message);
    this.name = 'FoodLookupNetworkError';
    this.isOffline = isOffline;
  }
}

export class FoodLookupServiceUnavailableError extends FoodLookupNetworkError {
  readonly status?: number;
  constructor(status?: number, message?: string) {
    super(
      message ??
        (status
          ? `Open Food Facts service unavailable (HTTP ${status})`
          : 'Open Food Facts service temporarily unavailable'),
      false,
    );
    this.name = 'FoodLookupServiceUnavailableError';
    this.status = status;
  }
}

export class FoodLookupTimeoutError extends FoodLookupNetworkError {
  constructor(message = 'Open Food Facts request timed out') {
    super(message, false);
    this.name = 'FoodLookupTimeoutError';
  }
}

interface OpenFoodFactsProduct {
  product_name_de?: string;
  product_name?: string;
  generic_name_de?: string;
  generic_name?: string;
  brands?: string | string[];
  serving_size?: string;
  serving_quantity?: number | string;
  serving_quantity_unit?: string;
  nutriments?: Record<string, unknown>;
}

interface OpenFoodFactsResponse {
  status?: number;
  product?: OpenFoodFactsProduct;
}

interface OpenFoodFactsSearchProduct extends OpenFoodFactsProduct {
  code?: string;
}

interface OpenFoodFactsSearchResponse {
  products?: OpenFoodFactsSearchProduct[];
  hits?: OpenFoodFactsSearchProduct[];
}

const DEFAULT_TIMEOUT_MS = 12_000;

const PRODUCT_ENDPOINTS: Array<{
  source: FoodLookupResult['source'];
  baseUrl: string;
  legacySearchUrl: string;
}> = [
  {
    source: 'openfoodfacts-de',
    baseUrl: 'https://de.openfoodfacts.org/api/v2/product',
    legacySearchUrl: 'https://de.openfoodfacts.org/cgi/search.pl',
  },
  {
    source: 'openfoodfacts-world',
    baseUrl: 'https://world.openfoodfacts.org/api/v2/product',
    legacySearchUrl: 'https://world.openfoodfacts.org/cgi/search.pl',
  },
];

const SEARCH_ALICIOUS_ENDPOINTS: Array<{
  source: FoodLookupResult['source'];
  url: string;
  langs: string;
}> = [
  {
    source: 'openfoodfacts-de',
    url: 'https://search.openfoodfacts.org/search',
    langs: 'de',
  },
  {
    source: 'openfoodfacts-world',
    url: 'https://search.openfoodfacts.org/search',
    langs: 'en',
  },
];

const FIELDS_PARAM =
  'fields=product_name,product_name_de,generic_name,generic_name_de,brands,serving_size,serving_quantity,serving_quantity_unit,nutriments';

const SEARCH_FIELDS_PARAM =
  'fields=code,product_name,product_name_de,generic_name,generic_name_de,brands,serving_size,serving_quantity,serving_quantity_unit,nutriments';

const SEARCH_ALICIOUS_FIELDS_PARAM =
  'fields=code,product_name,product_name_de,generic_name,generic_name_de,brands,serving_size,serving_quantity,serving_quantity_unit';

function isDeviceOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

/**
 * Executes a JSON GET request with an `AbortController` timeout so stalled Open Food Facts
 * nodes fail fast instead of hanging for up to a minute.
 */
async function fetchJsonWithTimeout(
  url: string,
  fetchFn: typeof fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, {
      headers: {
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Normalizes brand values from both Open Food Facts v2/legacy responses (comma-separated
 * string) and Search-a-licious responses (taxonomy tag array such as `["xx:Kölln"]`),
 * stripping language prefixes (`xx:`, `de:`, `en:`) and decoding HTML entities.
 */
function normalizeBrand(raw?: string | string[]): string | undefined {
  if (!raw) return undefined;
  if (typeof raw === 'string') {
    const cleaned = decodeHtmlEntities(raw);
    return cleaned || undefined;
  }

  const seen = new Set<string>();
  const parts: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const stripped = decodeHtmlEntities(entry.replace(/^[a-z]{2,3}:/i, ''));
    if (!stripped) continue;
    const key = stripped.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(stripped);
  }

  return parts.length > 0 ? parts.join(', ') : undefined;
}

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
  const rawServingSize = decodeHtmlEntities(product.serving_size);
  const servingSize =
    rawServingSize ||
    (servingQuantity !== null
      ? `${servingQuantity} ${decodeHtmlEntities(product.serving_quantity_unit) || 'g'}`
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

interface FailureTracker {
  sawFailure: boolean;
  lastHttpStatus?: number;
  sawTimeout: boolean;
}

function buildLookupError(tracker: FailureTracker): FoodLookupNetworkError {
  if (isDeviceOffline()) {
    return new FoodLookupNetworkError('Device is offline', true);
  }
  if (tracker.lastHttpStatus !== undefined) {
    return new FoodLookupServiceUnavailableError(tracker.lastHttpStatus);
  }
  if (tracker.sawTimeout) {
    return new FoodLookupTimeoutError();
  }
  return new FoodLookupNetworkError('Failed to reach Open Food Facts', false);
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

  const failure: FailureTracker = { sawFailure: false, sawTimeout: false };

  for (const endpoint of PRODUCT_ENDPOINTS) {
    try {
      const url = `${endpoint.baseUrl}/${encodeURIComponent(barcode)}.json?${FIELDS_PARAM}`;
      const response = await fetchJsonWithTimeout(url, fetchFn);

      if (response.status === 404) {
        continue;
      }
      if (!response.ok) {
        failure.sawFailure = true;
        failure.lastHttpStatus = response.status;
        continue;
      }

      const payload = (await response.json()) as OpenFoodFactsResponse;
      if (payload.status !== 1 || !payload.product) {
        continue;
      }

      const product = payload.product;
      const name = decodeHtmlEntities(
        product.product_name_de ||
          product.product_name ||
          product.generic_name_de ||
          product.generic_name ||
          '',
      );

      const nutrientsPer100g = parseNutrimentsPer100g(product.nutriments);
      const { nutrientsPerPortion, servingSize } = parsePortionInfo(product, nutrientsPer100g);

      return {
        barcode,
        name: name || barcode,
        brand: normalizeBrand(product.brands),
        nutrientsPer100g,
        ...(nutrientsPerPortion ? { nutrientsPerPortion } : {}),
        ...(servingSize ? { servingSize } : {}),
        source: endpoint.source,
      };
    } catch (error) {
      failure.sawFailure = true;
      if (isAbortError(error)) {
        failure.sawTimeout = true;
      }
    }
  }

  if (failure.sawFailure) {
    throw buildLookupError(failure);
  }
  throw new FoodNotFoundError(barcode);
}

/**
 * Normalizes a list of raw Open Food Facts search products/hits into deduplicated
 * `FoodLookupResult` items with decoded HTML entities and clean brand names.
 */
function parseSearchProducts(
  products: OpenFoodFactsSearchProduct[],
  source: FoodLookupResult['source'],
  expectNutrients: boolean,
): FoodLookupResult[] {
  const seenCodes = new Set<string>();
  const results: FoodLookupResult[] = [];

  for (const product of products) {
    const barcode = sanitizeBarcode(product.code ?? '');
    const name = decodeHtmlEntities(
      product.product_name_de ||
        product.product_name ||
        product.generic_name_de ||
        product.generic_name ||
        '',
    );

    if (!name || barcode.length < 4 || seenCodes.has(barcode)) {
      continue;
    }
    seenCodes.add(barcode);

    const hasNutriments = Boolean(product.nutriments) || expectNutrients;
    const nutrientsPer100g = hasNutriments
      ? parseNutrimentsPer100g(product.nutriments)
      : { calories: 0, carbs: 0, proteins: 0, fats: 0 };

    if (hasNutriments) {
      const { nutrientsPerPortion, servingSize } = parsePortionInfo(product, nutrientsPer100g);
      results.push({
        barcode,
        name,
        brand: normalizeBrand(product.brands),
        nutrientsPer100g,
        ...(nutrientsPerPortion ? { nutrientsPerPortion } : {}),
        ...(servingSize ? { servingSize } : {}),
        source,
      });
    } else {
      const servingQty = extractServingQuantityGrams(product);
      const rawServingSize = decodeHtmlEntities(product.serving_size);
      const servingSize =
        rawServingSize ||
        (servingQty !== null
          ? `${servingQty} ${decodeHtmlEntities(product.serving_quantity_unit) || 'g'}`
          : undefined);

      results.push({
        barcode,
        name,
        brand: normalizeBrand(product.brands),
        nutrientsPer100g,
        ...(servingSize ? { servingSize } : {}),
        nutrientsLoaded: false,
        source,
      });
    }
  }

  return results;
}

/**
 * Searches Open Food Facts by free-text product name and/or brand/company.
 *
 * Uses Open Food Facts' dedicated Search-a-licious API (`search.openfoodfacts.org/search`)
 * first — querying German (`langs=de`) before global (`langs=en`) — because legacy
 * `cgi/search.pl` endpoints frequently return HTTP 503 under load without CORS headers.
 * Falls back to `de.openfoodfacts.org/cgi/search.pl` and `world.openfoodfacts.org/cgi/search.pl`
 * only if Search-a-licious fails.
 */
export async function searchFoodsByQuery(
  rawQuery: string,
  fetchFn: typeof fetch = globalThis.fetch,
): Promise<FoodLookupResult[]> {
  const query = rawQuery.trim();
  if (!query) {
    return [];
  }

  const failure: FailureTracker = { sawFailure: false, sawTimeout: false };
  let sawSuccessfulResponse = false;

  // 1. Primary: Search-a-licious (fast, CORS-enabled, immune to legacy cgi/search.pl 503s)
  for (const endpoint of SEARCH_ALICIOUS_ENDPOINTS) {
    try {
      const url =
        `${endpoint.url}?q=${encodeURIComponent(query)}` +
        `&page_size=20&langs=${endpoint.langs}&${SEARCH_ALICIOUS_FIELDS_PARAM}`;

      const response = await fetchJsonWithTimeout(url, fetchFn);
      if (!response.ok) {
        failure.sawFailure = true;
        failure.lastHttpStatus = response.status;
        continue;
      }

      sawSuccessfulResponse = true;
      const payload = (await response.json()) as OpenFoodFactsSearchResponse;
      const results = parseSearchProducts(payload.hits ?? [], endpoint.source, false);
      if (results.length > 0) {
        return results;
      }
    } catch (error) {
      failure.sawFailure = true;
      if (isAbortError(error)) {
        failure.sawTimeout = true;
      }
    }
  }

  if (sawSuccessfulResponse) {
    return [];
  }

  // 2. Fallback: Legacy Open Food Facts cgi/search.pl (DE -> World) when Search-a-licious fails
  for (const endpoint of PRODUCT_ENDPOINTS) {
    try {
      const url =
        `${endpoint.legacySearchUrl}?search_terms=${encodeURIComponent(query)}` +
        `&search_simple=1&action=process&json=1&page_size=20&${SEARCH_FIELDS_PARAM}`;

      const response = await fetchJsonWithTimeout(url, fetchFn);
      if (!response.ok) {
        failure.sawFailure = true;
        failure.lastHttpStatus = response.status;
        continue;
      }

      sawSuccessfulResponse = true;
      const payload = (await response.json()) as OpenFoodFactsSearchResponse;
      const results = parseSearchProducts(payload.products ?? [], endpoint.source, true);
      if (results.length > 0) {
        return results;
      }
    } catch (error) {
      failure.sawFailure = true;
      if (isAbortError(error)) {
        failure.sawTimeout = true;
      }
    }
  }

  if (failure.sawFailure && !sawSuccessfulResponse) {
    throw buildLookupError(failure);
  }
  return [];
}
