import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PREFERENCES,
  type CachedFoodItem,
  type FoodPortion,
  type UserProfileData,
} from '../../types/models';
import {
  getEffectiveFoodCache,
  searchCachedFoods,
  upsertFoodCacheFromPortion,
} from '../foodCache';

describe('foodCache service', () => {
  it('caches both manually entered and barcode-scanned food portions', () => {
    const manualPortion: FoodPortion = {
      id: 'p1',
      name: 'Bio Haferflocken',
      unit: '100g',
      amount: 80,
      nutrientsPerUnit: { calories: 360, carbs: 60, proteins: 14, fats: 7 },
    };

    const barcodePortion: FoodPortion = {
      id: 'p2',
      name: 'Kölln Müsli',
      barcode: '4008400404127',
      brand: 'Kölln',
      unit: '100g',
      amount: 100,
      nutrientsPerUnit: { calories: 410, carbs: 65, proteins: 11, fats: 9 },
    };

    let cache: CachedFoodItem[] = [];
    cache = upsertFoodCacheFromPortion(cache, manualPortion, '2026-11-29T08:00:00Z');
    cache = upsertFoodCacheFromPortion(cache, barcodePortion, '2026-11-29T08:05:00Z');

    expect(cache).toHaveLength(2);
    expect(cache.find((c) => c.source === 'manual')).toMatchObject({
      name: 'Bio Haferflocken',
      source: 'manual',
      unit: '100g',
      nutrientsPerUnit: { calories: 360, carbs: 60, proteins: 14, fats: 7 },
    });
    expect(cache.find((c) => c.source === 'barcode')).toMatchObject({
      name: 'Kölln Müsli',
      source: 'barcode',
      barcode: '4008400404127',
      brand: 'Kölln',
    });
  });

  it('overwrites cached nutrient values when a manually inputted food is edited', () => {
    const initial: FoodPortion = {
      id: 'p1',
      name: 'Protein Shake',
      unit: '100g',
      amount: 100,
      nutrientsPerUnit: { calories: 150, carbs: 5, proteins: 30, fats: 2 },
    };

    const edited: FoodPortion = {
      id: 'p2',
      name: '  protein shake ',
      unit: 'cup',
      amount: 1,
      nutrientsPerUnit: { calories: 185, carbs: 8, proteins: 34, fats: 3 },
    };

    let cache = upsertFoodCacheFromPortion([], initial, '2026-11-29T08:00:00Z');
    cache = upsertFoodCacheFromPortion(cache, edited, '2026-11-29T09:00:00Z');

    expect(cache).toHaveLength(1);
    expect(cache[0]).toMatchObject({
      source: 'manual',
      unit: 'cup',
      nutrientsPerUnit: { calories: 185, carbs: 8, proteins: 34, fats: 3 },
    });
  });

  it('matches cached foods by case-insensitive substring anywhere in the name (not only startsWith)', () => {
    const cache: CachedFoodItem[] = [
      {
        key: 'manual:bio haferflocken',
        name: 'Bio Haferflocken',
        source: 'manual',
        unit: '100g',
        nutrientsPerUnit: { calories: 360, carbs: 60, proteins: 14, fats: 7 },
        updatedAt: '2026-11-29T08:00:00Z',
      },
      {
        key: 'manual:vollmilch',
        name: 'Vollmilch',
        source: 'manual',
        unit: '100g',
        nutrientsPerUnit: { calories: 64, carbs: 4.8, proteins: 3.3, fats: 3.5 },
        updatedAt: '2026-11-29T08:05:00Z',
      },
      {
        key: 'manual:flockenmischung',
        name: 'Flockenmischung',
        source: 'manual',
        unit: '100g',
        nutrientsPerUnit: { calories: 350, carbs: 58, proteins: 12, fats: 6 },
        updatedAt: '2026-11-29T07:00:00Z',
      },
    ];

    // Mid-word substring "FLOCKEN" matches both "Flockenmischung" and "Bio Haferflocken"
    const matches = searchCachedFoods(cache, 'FLOCKEN');
    expect(matches.map((m) => m.name)).toEqual(['Flockenmischung', 'Bio Haferflocken']);

    // Mid-word substring "milch" matches "Vollmilch"
    expect(searchCachedFoods(cache, 'milch').map((m) => m.name)).toEqual(['Vollmilch']);

    // Empty / whitespace query yields no suggestions
    expect(searchCachedFoods(cache, '   ')).toEqual([]);
  });

  it('backfills cached foods from historical logs when foodCache is absent on older profiles', () => {
    const legacyProfile: UserProfileData = {
      schemaVersion: 1,
      id: 'u1',
      username: 'Anna',
      preferences: DEFAULT_PREFERENCES,
      logs: {
        '2026-11-28': {
          date: '2026-11-28',
          meals: [
            {
              id: 'm1',
              name: 'Frühstück',
              createdAt: '2026-11-28T08:00:00Z',
              updatedAt: '2026-11-28T08:00:00Z',
              portions: [
                {
                  id: 'p1',
                  name: 'Apfel',
                  unit: '100g',
                  amount: 150,
                  nutrientsPerUnit: { calories: 52, carbs: 14, proteins: 0.3, fats: 0.2 },
                },
              ],
            },
          ],
        },
      },
      createdAt: '2026-11-28T07:00:00Z',
      updatedAt: '2026-11-28T08:00:00Z',
    };

    const effective = getEffectiveFoodCache(legacyProfile);
    expect(effective).toHaveLength(1);
    expect(effective[0].name).toBe('Apfel');
    expect(effective[0].source).toBe('manual');

    // An existing cache is complete, so the history is not searched again
    expect(getEffectiveFoodCache({ ...legacyProfile, foodCache: [] })).toEqual([]);
  });

  it('decodes any HTML entities before saving to or reading from cache', () => {
    const portion: FoodPortion = {
      id: 'p1',
      name: 'Bio &quot;Knusper&quot; Flocken',
      barcode: '4008400404127',
      brand: 'B&auml;cker &amp; Co',
      servingSize: '1&nbsp;Riegel (40 g)',
      unit: '100g',
      amount: 100,
      nutrientsPerUnit: { calories: 350, carbs: 60, proteins: 12, fats: 5 },
    };

    const cache = upsertFoodCacheFromPortion([], portion, '2026-11-29T12:00:00Z');
    expect(cache[0].name).toBe('Bio "Knusper" Flocken');
    expect(cache[0].brand).toBe('Bäcker & Co');
    expect(cache[0].servingSize).toBe('1 Riegel (40 g)');
  });
});
