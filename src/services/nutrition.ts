import type {
  DailyLog,
  FoodPortion,
  Meal,
  NutrientProfile,
  WeightUnit,
} from '../types/models';

/**
 * Culinary weight equivalents in grams used when switching a food item's reference unit
 * between 100g, cup (Tasse, ~240g), and tablespoon (Esslöffel, ~15g).
 * `portion` intentionally has no fixed gram weight (it represents a full meal/recipe serving).
 */
export const UNIT_GRAM_EQUIVALENTS: Record<Exclude<WeightUnit, 'portion'>, number> = {
  '100g': 100,
  cup: 240,
  tbsp: 15,
};

export const EMPTY_NUTRIENTS: NutrientProfile = {
  calories: 0,
  carbs: 0,
  proteins: 0,
  fats: 0,
};

export function roundNutrient(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.round(value * 10) / 10;
}

export function getDefaultAmountForUnit(unit: WeightUnit): number {
  return unit === '100g' ? 100 : 1;
}

/**
 * Converts per-unit nutritional values proportionally when the user switches between
 * weight/volume units (`100g`, `cup`, `tbsp`). Switching to or from `portion` preserves
 * the entered values unchanged because a meal/recipe portion has no universal gram weight.
 */
export function convertNutrientsBetweenUnits(
  nutrients: NutrientProfile,
  fromUnit: WeightUnit,
  toUnit: WeightUnit,
): NutrientProfile {
  if (fromUnit === toUnit || fromUnit === 'portion' || toUnit === 'portion') {
    return { ...nutrients };
  }
  const factor = UNIT_GRAM_EQUIVALENTS[toUnit] / UNIT_GRAM_EQUIVALENTS[fromUnit];
  return {
    calories: roundNutrient(nutrients.calories * factor),
    carbs: roundNutrient(nutrients.carbs * factor),
    proteins: roundNutrient(nutrients.proteins * factor),
    fats: roundNutrient(nutrients.fats * factor),
  };
}

/**
 * Calculates total calories and macronutrients consumed for a single food portion.
 * - For `100g`, `amount` is expressed in grams (so 150g scales per-100g nutrients by 1.5).
 * - For `cup` and `tbsp`, `amount` is the number of cups/tablespoons directly.
 */
export function calculatePortionTotals(portion: FoodPortion): NutrientProfile {
  const safeAmount = Number.isFinite(portion.amount) && portion.amount > 0 ? portion.amount : 0;
  const multiplier = portion.unit === '100g' ? safeAmount / 100 : safeAmount;

  return {
    calories: roundNutrient(portion.nutrientsPerUnit.calories * multiplier),
    carbs: roundNutrient(portion.nutrientsPerUnit.carbs * multiplier),
    proteins: roundNutrient(portion.nutrientsPerUnit.proteins * multiplier),
    fats: roundNutrient(portion.nutrientsPerUnit.fats * multiplier),
  };
}

/**
 * Sums total nutrition across every food portion inside a meal or favourite meal.
 */
export function calculateMealTotals(meal: Pick<Meal, 'portions'>): NutrientProfile {
  const sum = meal.portions.reduce(
    (acc, portion) => {
      const totals = calculatePortionTotals(portion);
      return {
        calories: acc.calories + totals.calories,
        carbs: acc.carbs + totals.carbs,
        proteins: acc.proteins + totals.proteins,
        fats: acc.fats + totals.fats,
      };
    },
    { ...EMPTY_NUTRIENTS },
  );

  return {
    calories: roundNutrient(sum.calories),
    carbs: roundNutrient(sum.carbs),
    proteins: roundNutrient(sum.proteins),
    fats: roundNutrient(sum.fats),
  };
}

/**
 * Sums total nutrition across all meals logged on a given day.
 */
export function calculateDayTotals(log?: DailyLog): NutrientProfile {
  if (!log || log.meals.length === 0) {
    return { ...EMPTY_NUTRIENTS };
  }

  const sum = log.meals.reduce(
    (acc, meal) => {
      const totals = calculateMealTotals(meal);
      return {
        calories: acc.calories + totals.calories,
        carbs: acc.carbs + totals.carbs,
        proteins: acc.proteins + totals.proteins,
        fats: acc.fats + totals.fats,
      };
    },
    { ...EMPTY_NUTRIENTS },
  );

  return {
    calories: roundNutrient(sum.calories),
    carbs: roundNutrient(sum.carbs),
    proteins: roundNutrient(sum.proteins),
    fats: roundNutrient(sum.fats),
  };
}

export type DayCalorieStatus = 'empty' | 'within' | 'over';

/**
 * Determines the calendar color state for a given day:
 * - `'empty'`: no meals recorded (unmarked)
 * - `'within'`: meals recorded and total calories <= daily calorie limit (green)
 * - `'over'`: meals recorded and total calories > daily calorie limit (red)
 */
export function getDayCalorieStatus(
  log: DailyLog | undefined,
  dailyLimit: number,
): DayCalorieStatus {
  if (!log || log.meals.length === 0) {
    return 'empty';
  }
  const totals = calculateDayTotals(log);
  return totals.calories <= dailyLimit ? 'within' : 'over';
}
