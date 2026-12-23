import { z } from 'zod';
import { DEFAULT_PREFERENCES, type UserProfileData } from '../types/models';

/**
 * Structure of a decrypted profile, used to check backups before they are stored.
 *
 * - Everything added after version 1.0.0 is optional, so old backups stay valid.
 * - Unknown fields are kept, because a newer version may have added optional ones.
 * - JSON turns numbers like NaN into `null`; the app counts those as 0, and so does this.
 */
const amount = z
  .number()
  .nullable()
  .transform((value) => value ?? 0);

const optionalAmount = z
  .number()
  .nullish()
  .transform((value) => value ?? undefined);

const nutrients = z.looseObject({
  calories: amount,
  carbs: amount,
  proteins: amount,
  fats: amount,
});

const knownNutrients = z.looseObject({
  calories: optionalAmount,
  carbs: optionalAmount,
  proteins: optionalAmount,
  fats: optionalAmount,
});

/** Food data shared by logged portions and the food cache */
const foodFields = {
  name: z.string(),
  barcode: z.string().optional(),
  brand: z.string().optional(),
  unit: z.enum(['100g', 'cup', 'tbsp', 'portion']),
  nutrientsPerUnit: nutrients,
  servingSize: z.string().optional(),
  missingNutrients: z.array(z.enum(['calories', 'carbs', 'proteins', 'fats'])).optional(),
  dbName: z.string().optional(),
  hasCustomNutrients: z.boolean().optional(),
  dbNutrientsPer100g: knownNutrients.optional(),
  dbNutrientsPerPortion: knownNutrients.optional(),
};

const portion = z.looseObject({ id: z.string(), amount, ...foodFields });

const cachedFood = z.looseObject({
  key: z.string(),
  source: z.enum(['barcode', 'manual']),
  updatedAt: z.string(),
  ...foodFields,
});

const meal = z.looseObject({
  id: z.string(),
  name: z.string(),
  isAutoNamed: z.boolean().optional(),
  isUnmodifiedFavorite: z.boolean().optional(),
  portions: z.array(portion),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const favoriteMeal = z.looseObject({
  id: z.string(),
  name: z.string(),
  portions: z.array(portion),
  createdAt: z.string(),
  updatedAt: z.string(),
});

// A damaged setting must not prevent the meals from being restored
const preferences = z.looseObject({
  dailyCalorieLimit: z.number().positive().catch(DEFAULT_PREFERENCES.dailyCalorieLimit),
  language: z.enum(['de', 'en']).catch(DEFAULT_PREFERENCES.language),
  theme: z.enum(['light', 'dark', 'system']).catch(DEFAULT_PREFERENCES.theme),
  soundEnabled: z.boolean().catch(DEFAULT_PREFERENCES.soundEnabled),
});

const profile = z.looseObject({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  username: z.string().min(1),
  preferences,
  logs: z.record(
    z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    z.looseObject({ date: z.string(), meals: z.array(meal) }),
  ),
  foodCache: z.array(cachedFood).optional(),
  favoriteMeals: z.array(favoriteMeal).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/** Returns the checked profile, or `null` if the data does not describe one. */
export function parseProfileData(data: unknown): UserProfileData | null {
  const result = profile.safeParse(data);
  return result.success ? result.data : null;
}
