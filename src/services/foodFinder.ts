import { decodeHTML } from 'entities/decode';
import type { NutrientKey, NutrientValues } from '../types/models';
import { NUTRIENT_KEYS, scaleNutrients } from './nutrition';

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
 * Nutrients are normalized to per-100g values (values the database lacks are left out rather
 * than reported as 0), and when the database (DE or World
 * fallback) also provides serving/portion data, `nutrientsPerPortion` and `servingSize`
 * are populated so `food-portion-page` can preselect the `Portion` unit.
 */
export interface FoodLookupResult {
  barcode: string;
  name: string;
  brand?: string;
  nutrientsPer100g: NutrientValues;
  /** Per-portion/serving nutrients when available in Open Food Facts */
  nutrientsPerPortion?: NutrientValues;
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

/** Reads a number; negative values are data errors and count as missing */
function toNumber(value: unknown): number | null {
  let parsed = NaN;
  if (typeof value === 'number') {
    parsed = value;
  } else if (typeof value === 'string' && value.trim() !== '') {
    parsed = Number(value.replace(',', '.'));
  }
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

const KJ_PER_KCAL = 4.184;

const NUTRIMENT_NAMES: Record<Exclude<NutrientKey, 'calories'>, string> = {
  carbs: 'carbohydrates',
  proteins: 'proteins',
  fats: 'fat',
};

/**
 * Reads the values stored for exactly one reference (`100g` or `serving`). The fields without
 * such a suffix are ignored: they hold whatever the label was entered with, often a serving.
 * Energy given only in kilojoules is converted.
 */
function readNutriments(
  nutriments: Record<string, unknown> | undefined,
  suffix: '100g' | 'serving',
): NutrientValues {
  const values: NutrientValues = {};
  if (!nutriments) return values;

  const kcal = toNumber(nutriments[`energy-kcal_${suffix}`]);
  const kj = toNumber(nutriments[`energy-kj_${suffix}`]) ?? toNumber(nutriments[`energy_${suffix}`]);
  if (kcal !== null) values.calories = kcal;
  else if (kj !== null) values.calories = kj / KJ_PER_KCAL;

  for (const key of ['carbs', 'proteins', 'fats'] as const) {
    const value = toNumber(nutriments[`${NUTRIMENT_NAMES[key]}_${suffix}`]);
    if (value !== null) values[key] = value;
  }
  return values;
}

/** Rounds to the two decimals the inputs show, so small amounts per serving do not become 0 */
function roundAll(values: NutrientValues): NutrientValues {
  const rounded: NutrientValues = {};
  for (const key of NUTRIENT_KEYS) {
    const value = values[key];
    if (value !== undefined) rounded[key] = Math.round(value * 100) / 100;
  }
  return rounded;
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
 * Resolves the nutrition of a product (works identically on the DE endpoint and World
 * fallback). Each nutrient is taken from the per-100g or per-serving value given for it. If
 * only the other one exists, it is converted when the serving weight is known, and otherwise
 * left out as unknown. `nutrientsPerPortion` is omitted without any serving values.
 */
function parseNutrition(
  product: OpenFoodFactsProduct,
): Pick<FoodLookupResult, 'nutrientsPer100g' | 'nutrientsPerPortion' | 'servingSize'> {
  const listed100g = readNutriments(product.nutriments, '100g');
  const listedServing = readNutriments(product.nutriments, 'serving');
  const servingQuantity = extractServingQuantityGrams(product);

  let per100g = listed100g;
  let perServing = listedServing;
  if (servingQuantity !== null) {
    const ratio = servingQuantity / 100;
    per100g = { ...scaleNutrients(listedServing, 1 / ratio), ...listed100g };
    perServing = { ...scaleNutrients(listed100g, ratio), ...listedServing };
  }

  const servingSize = describeServing(product, servingQuantity);
  const hasServing = Object.keys(perServing).length > 0;
  return {
    nutrientsPer100g: roundAll(per100g),
    ...(hasServing ? { nutrientsPerPortion: roundAll(perServing) } : {}),
    ...(servingSize && (hasServing || servingQuantity !== null) ? { servingSize } : {}),
  };
}

function describeServing(
  product: OpenFoodFactsProduct,
  servingQuantity: number | null,
): string | undefined {
  const label = decodeHtmlEntities(product.serving_size);
  if (label || servingQuantity === null) return label || undefined;
  return `${servingQuantity} ${decodeHtmlEntities(product.serving_quantity_unit) || 'g'}`;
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

      return {
        barcode,
        name: name || barcode,
        brand: normalizeBrand(product.brands),
        ...parseNutrition(product),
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

    if (product.nutriments || expectNutrients) {
      results.push({
        barcode,
        name,
        brand: normalizeBrand(product.brands),
        ...parseNutrition(product),
        source,
      });
    } else {
      const servingSize = describeServing(product, extractServingQuantityGrams(product));
      results.push({
        barcode,
        name,
        brand: normalizeBrand(product.brands),
        nutrientsPer100g: {},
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
