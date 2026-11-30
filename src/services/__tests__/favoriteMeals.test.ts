import { describe, expect, it } from 'vitest';
import {
  arePortionListsEquivalent,
  arePortionsEquivalent,
  checkFavoriteNameConflict,
  cloneFavoriteToMeal,
  clonePortions,
  filterFavoriteMeals,
  normalizeFavoriteName,
} from '../favoriteMeals';
import type { FavoriteMeal, FoodPortion } from '../../types/models';

const OATS: FoodPortion = {
  id: 'p-oats',
  name: 'Haferflocken',
  unit: '100g',
  amount: 80,
  nutrientsPerUnit: { calories: 360, carbs: 60, proteins: 14, fats: 7 },
};

const MILK: FoodPortion = {
  id: 'p-milk',
  name: 'Vollmilch',
  brand: 'Weihenstephan',
  barcode: '4008452010012',
  unit: '100g',
  amount: 200,
  nutrientsPerUnit: { calories: 64, carbs: 4.8, proteins: 3.3, fats: 3.5 },
};

function makeFavorite(overrides: Partial<FavoriteMeal> = {}): FavoriteMeal {
  return {
    id: 'fav-1',
    name: 'Porridge',
    portions: [OATS, MILK],
    createdAt: '2026-11-27T08:00:00.000Z',
    updatedAt: '2026-11-27T08:00:00.000Z',
    ...overrides,
  };
}

describe('favoriteMeals domain service', () => {
  it('normalizes names case-insensitively and trims whitespace', () => {
    expect(normalizeFavoriteName('  Porridge  ')).toBe('porridge');
    expect(normalizeFavoriteName('PORRIDGE')).toBe('porridge');
  });

  it('compares individual portions ignoring runtime IDs', () => {
    expect(arePortionsEquivalent(OATS, { ...OATS, id: 'different-id' })).toBe(true);
    expect(arePortionsEquivalent(OATS, { ...OATS, amount: 100 })).toBe(false);
    expect(arePortionsEquivalent(OATS, { ...OATS, unit: 'cup' })).toBe(false);
    expect(
      arePortionsEquivalent(OATS, {
        ...OATS,
        nutrientsPerUnit: { ...OATS.nutrientsPerUnit, calories: 370 },
      }),
    ).toBe(false);
  });

  it('compares portion lists order-independently and detects any difference', () => {
    const reordered = [
      { ...MILK, id: 'new-2' },
      { ...OATS, id: 'new-1' },
    ];
    expect(arePortionListsEquivalent([OATS, MILK], reordered)).toBe(true);
    expect(arePortionListsEquivalent([OATS, MILK], [OATS])).toBe(false);
    expect(
      arePortionListsEquivalent([OATS, MILK], [{ ...OATS, amount: 90 }, MILK]),
    ).toBe(false);
  });

  it('classifies name conflicts into none, identical, and different', () => {
    const favorites = [makeFavorite()];

    // Unrelated name -> none
    expect(checkFavoriteNameConflict(favorites, 'Protein Shake', [OATS])).toEqual({
      kind: 'none',
    });

    // Same name (case-insensitive) + same items & portions -> identical
    const identical = checkFavoriteNameConflict(favorites, '  porridge ', [
      { ...MILK, id: 'x1' },
      { ...OATS, id: 'x2' },
    ]);
    expect(identical.kind).toBe('identical');

    // Same name + different portion amount -> different
    const different = checkFavoriteNameConflict(favorites, 'Porridge', [
      { ...OATS, amount: 120 },
      MILK,
    ]);
    expect(different.kind).toBe('different');
    if (different.kind === 'different') {
      expect(different.existing.id).toBe('fav-1');
    }

    // Excluding self when editing an existing favourite ignores self-collision
    expect(
      checkFavoriteNameConflict(favorites, 'Porridge', [OATS], 'fav-1'),
    ).toEqual({ kind: 'none' });
  });

  it('deep-clones portions and favourites with fresh IDs and isUnmodifiedFavorite=true', () => {
    let counter = 0;
    const idFactory = () => `fresh-${++counter}`;
    const fav = makeFavorite();

    const meal = cloneFavoriteToMeal(fav, '2026-11-30T09:00:00.000Z', idFactory);
    expect(meal.id).toBe('fresh-1');
    expect(meal.name).toBe('Porridge');
    expect(meal.isAutoNamed).toBe(false);
    expect(meal.isUnmodifiedFavorite).toBe(true);
    expect(meal.portions.map((p) => p.id)).toEqual(['fresh-2', 'fresh-3']);

    // Mutating cloned meal nutrients does not affect original favourite
    meal.portions[0].nutrientsPerUnit.calories = 999;
    expect(fav.portions[0].nutrientsPerUnit.calories).toBe(360);

    const cloned = clonePortions([OATS], idFactory);
    expect(cloned[0].id).toBe('fresh-4');
    expect(cloned[0]).not.toBe(OATS);
  });

  it('filters favourites by meal name, food item name, or brand', () => {
    const favorites = [
      makeFavorite({ id: '1', name: 'Porridge', portions: [OATS, MILK] }),
      makeFavorite({
        id: '2',
        name: 'Quick Lunch',
        portions: [
          {
            id: 'p-chicken',
            name: 'Hähnchenbrust',
            unit: '100g',
            amount: 150,
            nutrientsPerUnit: { calories: 165, carbs: 0, proteins: 31, fats: 3.6 },
          },
        ],
      }),
    ];

    expect(filterFavoriteMeals(favorites, '')).toHaveLength(2);
    expect(filterFavoriteMeals(favorites, 'porr').map((f) => f.id)).toEqual(['1']);
    expect(filterFavoriteMeals(favorites, 'weihenstephan').map((f) => f.id)).toEqual(['1']);
    expect(filterFavoriteMeals(favorites, 'hähnchen').map((f) => f.id)).toEqual(['2']);
    expect(filterFavoriteMeals(favorites, 'pizza')).toEqual([]);
  });
});
