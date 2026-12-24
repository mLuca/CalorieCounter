/**
 * Core domain types for CalorieCounter.
 *
 * Notice the strict separation between `UserProfileData` (plaintext in-memory model
 * while a user session is unlocked) and `EncryptedProfileRecord` (the only shape ever
 * handed to a `StorageAdapter` for local or remote persistence).
 */

export type ThemeMode = 'light' | 'dark' | 'system';

export type Language = 'de' | 'en';

export type WeightUnit = '100g' | 'cup' | 'tbsp' | 'portion';

/** Minutes without use after which a profile is locked; 0 means never */
export const AUTO_LOCK_OPTIONS = [0, 5, 15, 60] as const;
export type AutoLockMinutes = (typeof AUTO_LOCK_OPTIONS)[number];

export interface UserPreferences {
  /** Target daily calorie intake in kcal */
  dailyCalorieLimit: number;
  /** UI language (German or English) */
  language: Language;
  /** Color theme preference */
  theme: ThemeMode;
  /** Toggle synthesized UI feedback sounds */
  soundEnabled: boolean;
  /** Absent on older profiles: off */
  autoLockMinutes?: AutoLockMinutes;
}

export interface NutrientProfile {
  /** Energy in kilocalories (kcal) */
  calories: number;
  /** Carbohydrates in grams */
  carbs: number;
  /** Protein in grams */
  proteins: number;
  /** Fat in grams */
  fats: number;
}

export type NutrientKey = keyof NutrientProfile;

/** Nutrients as far as they are known; a missing key means "unknown", not 0 */
export type NutrientValues = Partial<NutrientProfile>;

export interface FoodPortion {
  id: string;
  name: string;
  /** Optional EAN/UPC barcode when identified via Open Food Facts */
  barcode?: string;
  /** Optional brand name from Open Food Facts */
  brand?: string;
  /** Reference unit for `nutrientsPerUnit`: 100g, 1 cup, or 1 table spoon */
  unit: WeightUnit;
  /**
   * Consumed quantity:
   * - when `unit === '100g'`, measured in grams (e.g. 150 means 150g = 1.5 × 100g)
   * - when `unit === 'cup'`, measured in cups (e.g. 1.5 means 1.5 cups)
   * - when `unit === 'tbsp'`, measured in tablespoons (e.g. 2 means 2 tbsp)
   */
  amount: number;
  /** Nutritional values per 1 reference unit (per 100g, per 1 cup, per 1 tbsp, or per 1 portion) */
  nutrientsPerUnit: NutrientProfile;
  /** Optional serving/portion description from Open Food Facts (e.g., "1 Riegel (45 g)") */
  servingSize?: string;
  /** Nutrients without a known value. They count as 0 in `nutrientsPerUnit`. */
  missingNutrients?: NutrientKey[];
  // The fields below only exist while the food is linked to a database product (`barcode`)
  /** Product name in Open Food Facts, to recognize foods the user has renamed */
  dbName?: string;
  /** True when the user changed or completed the database nutrients. Absent on older entries. */
  hasCustomNutrients?: boolean;
  /** Original per-100g values from Open Food Facts for lossless switching back from Portion */
  dbNutrientsPer100g?: NutrientValues;
  /** Original per-portion values from Open Food Facts when available */
  dbNutrientsPerPortion?: NutrientValues;
}

export interface Meal {
  id: string;
  name: string;
  /** True when the name was auto-derived (single food name or "Mahlzeit <N>") rather than typed/selected by the user */
  isAutoNamed?: boolean;
  /**
   * True when this meal was imported from a favourite meal and has not been modified yet
   * (used to render an outlined star before the meal name on `daily-tracking-page`).
   */
  isUnmodifiedFavorite?: boolean;
  portions: FoodPortion[];
  createdAt: string;
  updatedAt: string;
}

/**
 * Reusable meal template saved with a name and a snapshot of its food items & portions.
 * Logging a favourite creates an independent copy on the target day.
 */
export interface FavoriteMeal {
  id: string;
  name: string;
  portions: FoodPortion[];
  createdAt: string;
  updatedAt: string;
}

export interface DailyLog {
  /** ISO calendar date key in YYYY-MM-DD local format */
  date: string;
  meals: Meal[];
}

export type CachedFoodSource = 'barcode' | 'manual';

/**
 * Cached food entry stored encrypted inside the user's profile so previously used
 * foods (from barcode scans or manual input) appear in `food-portion-page` suggestions.
 */
export interface CachedFoodItem {
  /** Stable deduplication key: `barcode:<ean>` or `manual:<normalizedName>` */
  key: string;
  name: string;
  source: CachedFoodSource;
  barcode?: string;
  brand?: string;
  unit: WeightUnit;
  nutrientsPerUnit: NutrientProfile;
  servingSize?: string;
  missingNutrients?: NutrientKey[];
  dbName?: string;
  hasCustomNutrients?: boolean;
  dbNutrientsPer100g?: NutrientValues;
  dbNutrientsPerPortion?: NutrientValues;
  updatedAt: string;
}

export interface UserProfileData {
  schemaVersion: 1;
  id: string;
  username: string;
  preferences: UserPreferences;
  /** Daily logs keyed by YYYY-MM-DD */
  logs: Record<string, DailyLog>;
  /** Local encrypted cache of previously used foods for substring autocomplete */
  foodCache?: CachedFoodItem[];
  /** Reusable favourite meals saved by the user */
  favoriteMeals?: FavoriteMeal[];
  createdAt: string;
  updatedAt: string;
}

/**
 * Encrypted envelope persisted by `StorageAdapter`.
 * Contains zero plaintext user data (no username, preferences, history, or password).
 */
export interface EncryptedProfileRecord {
  id: string;
  /** Base64 16-byte random salt used to hash the normalized username for lookup */
  usernameSalt: string;
  /** Base64 PBKDF2-SHA256 hash of normalized username (prevents plaintext leakage) */
  usernameHash: string;
  /** Base64 16-byte random salt used to derive the AES-256-GCM encryption key */
  keySalt: string;
  /** Base64 12-byte random IV regenerated on every single save */
  iv: string;
  /** PBKDF2 iteration count of the encryption key, which is raised at the next sign-in */
  iterations: number;
  /** PBKDF2 iteration count of `usernameHash`. Absent on older records: same as `iterations` */
  usernameIterations?: number;
  /** Base64 AES-256-GCM ciphertext + auth tag of JSON-encoded `UserProfileData` */
  ciphertext: string;
  updatedAt: string;
}

/** Limits for `dailyCalorieLimit` */
export const MIN_CALORIE_LIMIT = 100;
export const MAX_CALORIE_LIMIT = 20000;

export const DEFAULT_PREFERENCES: UserPreferences = {
  dailyCalorieLimit: 2000,
  language: 'de',
  theme: 'system',
  soundEnabled: true,
};
