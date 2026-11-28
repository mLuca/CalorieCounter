import { describe, expect, it } from 'vitest';
import {
  calculateDayTotals,
  calculateMealTotals,
  calculatePortionTotals,
  convertNutrientsBetweenUnits,
  getDayCalorieStatus,
} from '../nutrition';
import type { DailyLog, FoodPortion, Meal } from '../../types/models';

describe('nutrition domain calculations', () => {
  it('scales nutrients accurately for 100g, cup, and table spoon units', () => {
    const oats: FoodPortion = {
      id: 'p1',
      name: 'Haferflocken',
      unit: '100g',
      amount: 150,
      nutrientsPerUnit: { calories: 360, carbs: 60, proteins: 14, fats: 7 },
    };

    expect(calculatePortionTotals(oats)).toEqual({
      calories: 540,
      carbs: 90,
      proteins: 21,
      fats: 10.5,
    });

    const milkCup: FoodPortion = {
      id: 'p2',
      name: 'Vollmilch',
      unit: 'cup',
      amount: 1.5,
      nutrientsPerUnit: { calories: 150, carbs: 12, proteins: 8, fats: 8.4 },
    };

    expect(calculatePortionTotals(milkCup)).toEqual({
      calories: 225,
      carbs: 18,
      proteins: 12,
      fats: 12.6,
    });

    const oilTbsp: FoodPortion = {
      id: 'p3',
      name: 'Olivenöl',
      unit: 'tbsp',
      amount: 2,
      nutrientsPerUnit: { calories: 120, carbs: 0, proteins: 0, fats: 13.5 },
    };

    expect(calculatePortionTotals(oilTbsp)).toEqual({
      calories: 240,
      carbs: 0,
      proteins: 0,
      fats: 27,
    });

    const recipePortion: FoodPortion = {
      id: 'p4',
      name: 'Selbstgemachte Lasagne',
      unit: 'portion',
      amount: 1.5,
      nutrientsPerUnit: { calories: 600, carbs: 50, proteins: 32, fats: 28 },
    };

    expect(calculatePortionTotals(recipePortion)).toEqual({
      calories: 900,
      carbs: 75,
      proteins: 48,
      fats: 42,
    });
  });

  it('converts per-unit nutrients proportionally between 100g, cup, and tbsp while leaving portion unchanged', () => {
    const per100g = { calories: 100, carbs: 10, proteins: 5, fats: 2 };
    const perCup = convertNutrientsBetweenUnits(per100g, '100g', 'cup');
    expect(perCup).toEqual({ calories: 240, carbs: 24, proteins: 12, fats: 4.8 });

    const perTbsp = convertNutrientsBetweenUnits(per100g, '100g', 'tbsp');
    expect(perTbsp).toEqual({ calories: 15, carbs: 1.5, proteins: 0.8, fats: 0.3 });

    const perPortion = convertNutrientsBetweenUnits(per100g, '100g', 'portion');
    expect(perPortion).toEqual(per100g);
  });

  it('aggregates meal totals, day totals, and calendar status (empty / within / over)', () => {
    const meal1: Meal = {
      id: 'm1',
      name: 'Frühstück',
      createdAt: '',
      updatedAt: '',
      portions: [
        {
          id: 'p1',
          name: 'Müsli',
          unit: '100g',
          amount: 100,
          nutrientsPerUnit: { calories: 400, carbs: 65, proteins: 10, fats: 8 },
        },
      ],
    };

    const meal2: Meal = {
      id: 'm2',
      name: 'Abendessen',
      createdAt: '',
      updatedAt: '',
      portions: [
        {
          id: 'p2',
          name: 'Pasta',
          unit: '100g',
          amount: 200,
          nutrientsPerUnit: { calories: 350, carbs: 70, proteins: 12, fats: 2 },
        },
      ],
    };

    expect(calculateMealTotals(meal2)).toEqual({
      calories: 700,
      carbs: 140,
      proteins: 24,
      fats: 4,
    });

    const dayLog: DailyLog = { date: '2026-11-27', meals: [meal1, meal2] };
    expect(calculateDayTotals(dayLog)).toEqual({
      calories: 1100,
      carbs: 205,
      proteins: 34,
      fats: 12,
    });

    expect(getDayCalorieStatus(undefined, 2000)).toBe('empty');
    expect(getDayCalorieStatus({ date: '2026-11-27', meals: [] }, 2000)).toBe('empty');
    expect(getDayCalorieStatus(dayLog, 2000)).toBe('within');
    expect(getDayCalorieStatus(dayLog, 1100)).toBe('within');
    expect(getDayCalorieStatus(dayLog, 1000)).toBe('over');
  });
});
