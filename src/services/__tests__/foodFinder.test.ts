import { describe, expect, it, vi } from 'vitest';
import {
  FoodLookupNetworkError,
  FoodNotFoundError,
  lookupFoodByBarcode,
  sanitizeBarcode,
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
});
