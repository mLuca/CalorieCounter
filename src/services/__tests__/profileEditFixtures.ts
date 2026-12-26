import {
  DEFAULT_PREFERENCES,
  type FavoriteMeal,
  type FoodPortion,
  type Meal,
  type UserProfileData,
} from '../../types/models';

/* Small profiles for the tests of meal and favourite edits */

export const DAY = '2026-12-20';
export const CREATED = '2026-12-20T08:00:00.000Z';
export const NOW = '2026-12-20T12:00:00.000Z';

export function food(id: string, name: string, changes: Partial<FoodPortion> = {}): FoodPortion {
  return {
    id,
    name,
    unit: '100g',
    amount: 100,
    nutrientsPerUnit: { calories: 100, carbs: 10, proteins: 5, fats: 2 },
    ...changes,
  };
}

export function meal(id: string, portions: FoodPortion[], changes: Partial<Meal> = {}): Meal {
  return {
    id,
    name: 'Lunch',
    isAutoNamed: false,
    portions,
    createdAt: CREATED,
    updatedAt: CREATED,
    ...changes,
  };
}

export function favorite(id: string, name: string, portions: FoodPortion[]): FavoriteMeal {
  return { id, name, portions, createdAt: CREATED, updatedAt: CREATED };
}

export function profileWith({
  meals = [],
  ...changes
}: Partial<UserProfileData> & { meals?: Meal[] } = {}): UserProfileData {
  return {
    schemaVersion: 1,
    id: 'profile',
    username: 'Test',
    preferences: DEFAULT_PREFERENCES,
    logs: meals.length > 0 ? { [DAY]: { date: DAY, meals } } : {},
    foodCache: [],
    favoriteMeals: [],
    createdAt: CREATED,
    updatedAt: CREATED,
    ...changes,
  };
}

/** Fails the test if an edit changes the profile it is given instead of returning a new one */
export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
