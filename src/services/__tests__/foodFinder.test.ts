import { describe, expect, it, vi } from 'vitest';
import {
  FoodLookupNetworkError,
  FoodLookupServiceUnavailableError,
  FoodLookupTimeoutError,
  FoodNotFoundError,
  decodeHtmlEntities,
  lookupFoodByBarcode,
  sanitizeBarcode,
  searchFoodsByQuery,
} from '../foodFinder';

describe('Open Food Facts food-finder service', () => {
  it('sanitizes barcodes to digits only', () => {
    expect(sanitizeBarcode(' 4008-4004 04127 ')).toBe('4008400404127');
  });

  it('prefers the German Open Food Facts endpoint and German product names', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        status: 1,
        product: {
          product_name: 'Oat Flakes',
          product_name_de: 'Kölln Kernige Haferflocken',
          brands: 'Kölln',
          nutriments: {
            'energy-kcal_100g': 372,
            carbohydrates_100g: 58.7,
            proteins_100g: 13.5,
            fat_100g: 7,
          },
        },
      }),
    });

    const result = await lookupFoodByBarcode('4008400404127', fetchMock as unknown as typeof fetch);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('de.openfoodfacts.org');
    expect(result).toEqual({
      barcode: '4008400404127',
      name: 'Kölln Kernige Haferflocken',
      brand: 'Kölln',
      nutrientsPer100g: {
        calories: 372,
        carbs: 58.7,
        proteins: 13.5,
        fats: 7,
      },
      source: 'openfoodfacts-de',
    });
  });

  it('falls back to the global Open Food Facts endpoint and converts kJ to kcal when needed', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 0 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          status: 1,
          product: {
            product_name: 'Sparkling Apple Juice',
            nutriments: {
              energy_100g: 418.4,
              carbohydrates_100g: 10.5,
              proteins_100g: 0.1,
              fat_100g: 0,
            },
          },
        }),
      });

    const result = await lookupFoodByBarcode('5449000000996', fetchMock as unknown as typeof fetch);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain('world.openfoodfacts.org');
    expect(result.source).toBe('openfoodfacts-world');
    expect(result.nutrientsPer100g.calories).toBe(100);
  });

  it('throws FoodNotFoundError when product is absent on both endpoints', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ status: 0 }),
    });

    await expect(
      lookupFoodByBarcode('9999999999999', fetchMock as unknown as typeof fetch),
    ).rejects.toBeInstanceOf(FoodNotFoundError);
  });

  it('throws FoodLookupNetworkError when network requests fail', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));

    await expect(
      lookupFoodByBarcode('4008400404127', fetchMock as unknown as typeof fetch),
    ).rejects.toBeInstanceOf(FoodLookupNetworkError);
  });

  it('extracts explicit *_serving portion nutrients and servingSize from Open Food Facts DE', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        status: 1,
        product: {
          product_name_de: 'Protein Riegel',
          brands: 'PowerBar',
          serving_size: '1 Riegel (45 g)',
          serving_quantity: 45,
          serving_quantity_unit: 'g',
          nutriments: {
            'energy-kcal_100g': 400,
            carbohydrates_100g: 40,
            proteins_100g: 30,
            fat_100g: 12,
            'energy-kcal_serving': 180,
            carbohydrates_serving: 18,
            proteins_serving: 13.5,
            fat_serving: 5.4,
          },
        },
      }),
    });

    const result = await lookupFoodByBarcode('4029679000123', fetchMock as unknown as typeof fetch);

    expect(fetchMock.mock.calls[0][0]).toContain('serving_size');
    expect(result.servingSize).toBe('1 Riegel (45 g)');
    expect(result.nutrientsPerPortion).toEqual({
      calories: 180,
      carbs: 18,
      proteins: 13.5,
      fats: 5.4,
    });
  });

  it('derives portion nutrients from serving_quantity / serving_size on the World fallback endpoint when *_serving fields are absent', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ status: 0 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          status: 1,
          product: {
            product_name: 'Granola Bar',
            serving_size: '1 bar (30 g)',
            nutriments: {
              'energy-kcal_100g': 500,
              carbohydrates_100g: 60,
              proteins_100g: 10,
              fat_100g: 20,
            },
          },
        }),
      });

    const result = await lookupFoodByBarcode('5449000000111', fetchMock as unknown as typeof fetch);

    expect(result.source).toBe('openfoodfacts-world');
    expect(result.servingSize).toBe('1 bar (30 g)');
    expect(result.nutrientsPerPortion).toEqual({
      calories: 150,
      carbs: 18,
      proteins: 3,
      fats: 6,
    });
  });

  it('omits nutrientsPerPortion when database has no serving/portion data', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        status: 1,
        product: {
          product_name_de: 'Reis',
          nutriments: {
            'energy-kcal_100g': 350,
            carbohydrates_100g: 78,
            proteins_100g: 7,
            fat_100g: 0.6,
          },
        },
      }),
    });

    const result = await lookupFoodByBarcode('4001234567890', fetchMock as unknown as typeof fetch);

    expect(result.nutrientsPerPortion).toBeUndefined();
    expect(result.servingSize).toBeUndefined();
  });

  it('searches Open Food Facts via Search-a-licious (langs=de) first, normalizing brand tag arrays and deduplicating by barcode', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        hits: [
          {
            code: '4008400404127',
            product_name_de: 'Kernige Haferflocken',
            brands: ['xx:Kölln', 'de:Kölln'],
            serving_size: '40 g',
            serving_quantity: 40,
            serving_quantity_unit: 'g',
          },
          // Duplicate barcode should be deduplicated
          {
            code: '4008400404127',
            product_name_de: 'Kernige Haferflocken',
            brands: ['xx:Kölln'],
          },
          // Entry without a name should be skipped
          {
            code: '4009999999999',
            brands: ['xx:Unknown'],
          },
        ],
      }),
    });

    const results = await searchFoodsByQuery(
      'Kölln Haferflocken',
      fetchMock as unknown as typeof fetch,
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('search.openfoodfacts.org/search');
    expect(fetchMock.mock.calls[0][0]).toContain('langs=de');
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      barcode: '4008400404127',
      name: 'Kernige Haferflocken',
      brand: 'Kölln',
      servingSize: '40 g',
      nutrientsLoaded: false,
      source: 'openfoodfacts-de',
    });
  });

  it('falls back to Search-a-licious langs=en when langs=de returns no matches', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ hits: [] }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          hits: [
            {
              code: '5449000000996',
              product_name: 'Cola Zero',
              brands: ['en:Coca-Cola'],
            },
          ],
        }),
      });

    const results = await searchFoodsByQuery('Cola Zero', fetchMock as unknown as typeof fetch);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toContain('search.openfoodfacts.org/search');
    expect(fetchMock.mock.calls[1][0]).toContain('langs=en');
    expect(results).toHaveLength(1);
    expect(results[0].brand).toBe('Coca-Cola');
    expect(results[0].source).toBe('openfoodfacts-world');
    expect(results[0].nutrientsLoaded).toBe(false);
  });

  it('falls back to legacy cgi/search.pl when Search-a-licious is unavailable', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          products: [
            {
              code: '4008400404127',
              product_name_de: 'Kernige Haferflocken',
              brands: 'Kölln',
              serving_size: '40 g',
              serving_quantity: 40,
              nutriments: {
                'energy-kcal_100g': 370,
                carbohydrates_100g: 59,
                proteins_100g: 13.5,
                fat_100g: 7,
              },
            },
          ],
        }),
      });

    const results = await searchFoodsByQuery(
      'Kölln Haferflocken',
      fetchMock as unknown as typeof fetch,
    );

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(fetchMock.mock.calls[2][0]).toContain('de.openfoodfacts.org/cgi/search.pl');
    expect(results[0]).toMatchObject({
      barcode: '4008400404127',
      name: 'Kernige Haferflocken',
      brand: 'Kölln',
      nutrientsPer100g: { calories: 370, carbs: 59, proteins: 13.5, fats: 7 },
      nutrientsPerPortion: { calories: 148, carbs: 23.6, proteins: 5.4, fats: 2.8 },
    });
  });

  it('throws FoodLookupServiceUnavailableError with HTTP status when endpoints return 503', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 503 });

    await expect(
      searchFoodsByQuery('Haferflocken', fetchMock as unknown as typeof fetch),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof FoodLookupServiceUnavailableError && err.status === 503,
    );
  });

  it('throws FoodLookupTimeoutError when all search requests abort due to timeout', async () => {
    const abortErr = new DOMException('Timed out', 'AbortError');
    const fetchMock = vi.fn().mockRejectedValue(abortErr);

    await expect(
      searchFoodsByQuery('Haferflocken', fetchMock as unknown as typeof fetch),
    ).rejects.toBeInstanceOf(FoodLookupTimeoutError);
  });

  it('throws FoodLookupNetworkError when all search endpoints fail with network errors', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(
      searchFoodsByQuery('Haferflocken', fetchMock as unknown as typeof fetch),
    ).rejects.toBeInstanceOf(FoodLookupNetworkError);
  });

  it('decodes HTML character entities in product names, brands, and serving sizes', async () => {
    expect(decodeHtmlEntities('Bio &quot;K&ouml;lln&quot; M&uuml;sli &amp; Co&#39;s &szlig;')).toBe(
      'Bio "Kölln" Müsli & Co\'s ß',
    );
    expect(decodeHtmlEntities('&amp;quot;Knusper&amp;quot;&nbsp;Riegel')).toBe('"Knusper" Riegel');

    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        hits: [
          {
            code: '4008400404999',
            product_name_de: 'Bio &quot;Knusper&quot; M&uuml;sli',
            brands: ['xx:M&uuml;ller &amp; S&ouml;hne'],
            serving_size: '1&nbsp;Portion (&quot;40 g&quot;)',
          },
        ],
      }),
    });

    const results = await searchFoodsByQuery('Knusper', fetchMock as unknown as typeof fetch);
    expect(results[0].name).toBe('Bio "Knusper" Müsli');
    expect(results[0].brand).toBe('Müller & Söhne');
    expect(results[0].servingSize).toBe('1 Portion ("40 g")');
  });

  describe('incomplete nutrition data', () => {
    async function lookup(product: Record<string, unknown>) {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ status: 1, product: { product_name: 'Test', ...product } }),
      });
      return lookupFoodByBarcode('4008400404127', fetchMock as unknown as typeof fetch);
    }

    it('never reports values entered per serving as values per 100 g', async () => {
      const result = await lookup({
        serving_size: '1 bar',
        nutriments: {
          'energy-kcal': 180,
          'energy-kcal_value': 180,
          carbohydrates: 18,
          proteins: 13.5,
          fat: 5.4,
          'energy-kcal_serving': 180,
          carbohydrates_serving: 18,
        },
      });
      expect(result.nutrientsPer100g).toEqual({});
      expect(result.nutrientsPerPortion).toEqual({ calories: 180, carbs: 18 });
    });

    it('converts each nutrient separately when the serving weight is known', async () => {
      const result = await lookup({
        serving_quantity: '45',
        nutriments: { 'energy-kj_serving': 753.12, carbohydrates_100g: 40, fat_serving: 5.4 },
      });
      expect(result.nutrientsPer100g).toEqual({ calories: 400, carbs: 40, fats: 12 });
      expect(result.nutrientsPerPortion).toEqual({ calories: 180, carbs: 18, fats: 5.4 });
    });

    it('keeps small converted values instead of rounding them to 0', async () => {
      const result = await lookup({
        serving_quantity: 15,
        nutriments: { 'energy-kcal_100g': 20, fat_100g: 0.3 },
      });
      expect(result.nutrientsPerPortion).toEqual({ calories: 3, fats: 0.05 });
    });

    it('leaves out missing and negative values, but keeps a real 0', async () => {
      const result = await lookup({
        nutriments: { 'energy-kcal_100g': 0, carbohydrates_100g: -1, fat_100g: '0' },
      });
      expect(result.nutrientsPer100g).toEqual({ calories: 0, fats: 0 });
    });

    it('offers no portion for a product without any nutrients', async () => {
      const result = await lookup({ serving_size: '1,5L', serving_quantity: 1500, nutriments: {} });
      expect(result.nutrientsPer100g).toEqual({});
      expect(result.nutrientsPerPortion).toBeUndefined();
    });
  });
});
