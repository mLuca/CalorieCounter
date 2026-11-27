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
});
