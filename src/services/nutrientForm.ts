import type {
  CachedFoodItem,
  FoodPortion,
  NutrientKey,
  NutrientProfile,
  NutrientValues,
  WeightUnit,
} from '../types/models';
import type { FoodLookupResult } from './foodFinder';
import { NUTRIENT_KEYS, UNIT_GRAM_EQUIVALENTS, scaleNutrients } from './nutrition';

/**
 * State of the four nutrient inputs on `food-portion-page`, kept free of React so the
 * number handling can be tested on its own.
 *
 * Inputs show rounded text, but every calculation uses the exact values kept next to it.
 * Switching units back and forth therefore never changes a value, and editing one nutrient
 * leaves the exact values of the others alone. `undefined` always means "unknown", which is
 * different from a real 0.
 */
export interface NutrientForm {
  unit: WeightUnit;
  text: Record<NutrientKey, string>;
  /** Exact values for the selected unit */
  current: NutrientValues;
  /** Exact values used when switching to a weight unit / to `portion` */
  per100g: NutrientValues;
  perPortion: NutrientValues;
  /** Fields that were empty because no value is known, as opposed to being emptied by the user */
  unknown: NutrientKey[];
  /** Fields the user typed into since the values were loaded */
  edited: NutrientKey[];
  /** The loaded values had already been changed by the user in an earlier session */
  customWhenLoaded: boolean;
}

/** Values from Open Food Facts that a food is linked to */
export interface DatabaseNutrients {
  per100g?: NutrientValues;
  perPortion?: NutrientValues;
}

/**
 * The database product a food is linked to. Kept in one object, so unlinking a food always
 * removes all of its database data together.
 */
export interface DatabaseLink {
  barcode: string;
  /** Name in the database, if known; `loadedName` stands in for it on older entries */
  productName?: string;
  loadedName?: string;
  brand?: string;
  servingSize?: string;
  nutrients: DatabaseNutrients;
}

export function linkFromProduct(product: FoodLookupResult): DatabaseLink {
  return {
    barcode: product.barcode,
    // Products without a name are returned with their barcode as name
    productName: product.name === product.barcode ? undefined : product.name,
    brand: product.brand,
    servingSize: product.servingSize,
    nutrients: { per100g: product.nutrientsPer100g, perPortion: product.nutrientsPerPortion },
  };
}

export function linkFromFood(food: FoodPortion | CachedFoodItem): DatabaseLink | undefined {
  if (!food.barcode) return undefined;
  return {
    barcode: food.barcode,
    productName: food.dbName,
    loadedName: food.name === food.barcode ? undefined : food.name,
    brand: food.brand,
    servingSize: food.servingSize,
    nutrients: { per100g: food.dbNutrientsPer100g, perPortion: food.dbNutrientsPerPortion },
  };
}

/** `portion` if the database knows its nutrients */
export function getPreferredUnit(nutrients: DatabaseNutrients): WeightUnit {
  return nutrients.perPortion ? 'portion' : '100g';
}

export interface NutrientSource {
  unit: WeightUnit;
  nutrientsPerUnit: NutrientProfile;
  missingNutrients?: NutrientKey[];
  hasCustomNutrients?: boolean;
}

/** Smallest difference visible in an input, which shows two decimals */
const DISPLAY_TOLERANCE = 0.005;
/** Older versions stored values rounded to one decimal, so those may be off by this much */
const LEGACY_ROUNDING_TOLERANCE = 0.051;

function formatNutrient(value: number | undefined): string {
  return value === undefined ? '' : String(Math.round(value * 100) / 100);
}

function formatAll(values: NutrientValues): Record<NutrientKey, string> {
  return {
    calories: formatNutrient(values.calories),
    carbs: formatNutrient(values.carbs),
    proteins: formatNutrient(values.proteins),
    fats: formatNutrient(values.fats),
  };
}

function unknownKeys(values: NutrientValues): NutrientKey[] {
  return NUTRIENT_KEYS.filter((key) => values[key] === undefined);
}

function toPer100g(values: NutrientValues, unit: Exclude<WeightUnit, 'portion'>): NutrientValues {
  return scaleNutrients(values, 100 / UNIT_GRAM_EQUIVALENTS[unit]);
}

function fromPer100g(values: NutrientValues, unit: Exclude<WeightUnit, 'portion'>): NutrientValues {
  return scaleNutrients(values, UNIT_GRAM_EQUIVALENTS[unit] / 100);
}

/** What the database says for one unit; fields it does not know are `undefined` */
function databaseValuesFor(database: DatabaseNutrients, unit: WeightUnit): NutrientValues {
  if (unit === 'portion') return database.perPortion ?? {};
  return database.per100g ? fromPer100g(database.per100g, unit) : {};
}

/**
 * How many times 100 g one portion is, read from the nutrient with the largest value because
 * it is least affected by rounding. `undefined` when the database does not know both.
 */
function portionRatio({ per100g, perPortion }: DatabaseNutrients): number | undefined {
  let best: { ratio: number; size: number } | undefined;
  for (const key of NUTRIENT_KEYS) {
    const base = per100g?.[key];
    const portion = perPortion?.[key];
    if (!base || !portion) continue;
    const size = Math.min(base, portion);
    if (!best || size > best.size) best = { ratio: portion / base, size };
  }
  return best?.ratio;
}

function differs(value: number, expected: number, tolerance: number): boolean {
  return Math.abs(value - expected) > tolerance;
}

/** Carries a value in the selected unit over to the per-100 g and per-portion values. */
function withAnchors(
  form: NutrientForm,
  keys: readonly NutrientKey[],
  database: DatabaseNutrients | undefined,
): NutrientForm {
  const per100g = { ...form.per100g };
  const perPortion = { ...form.perPortion };
  const ratio = database ? portionRatio(database) : undefined;

  for (const key of keys) {
    const value = form.current[key];
    if (form.unit === 'portion') {
      perPortion[key] = value;
      if (ratio) per100g[key] = value === undefined ? undefined : value / ratio;
    } else {
      const base = value === undefined ? undefined : (value * 100) / UNIT_GRAM_EQUIVALENTS[form.unit];
      per100g[key] = base;
      if (ratio) perPortion[key] = base === undefined ? undefined : base * ratio;
    }
  }
  return { ...form, per100g, perPortion };
}

/** Loads the values of a saved or cached food, optionally linked to database values. */
export function loadNutrientForm(
  source: NutrientSource,
  database?: DatabaseNutrients,
): NutrientForm {
  const current: NutrientValues = { ...source.nutrientsPerUnit };
  for (const key of source.missingNutrients ?? []) current[key] = undefined;

  const expected = database ? databaseValuesFor(database, source.unit) : {};
  // Entries saved before the flag existed are compared with the database values instead
  const customWhenLoaded = Boolean(
    database &&
      (source.hasCustomNutrients ??
        NUTRIENT_KEYS.some((key) => {
          const value = current[key];
          const known = expected[key];
          return (
            value !== undefined &&
            known !== undefined &&
            differs(value, known, LEGACY_ROUNDING_TOLERANCE)
          );
        })),
  );

  const form: NutrientForm = {
    unit: source.unit,
    text: formatAll(current),
    current,
    per100g: { ...database?.per100g },
    perPortion: { ...database?.perPortion },
    unknown: unknownKeys(current),
    edited: [],
    customWhenLoaded,
  };

  // Unchanged database foods convert from the exact database values. Otherwise the values
  // that differ from the database are the reference.
  const ownKeys =
    database && (source.unit === 'portion' ? database.perPortion : database.per100g)
      ? NUTRIENT_KEYS.filter((key) => {
          const value = current[key];
          const known = expected[key];
          if (!customWhenLoaded || value === undefined) return false;
          return known === undefined || differs(value, known, DISPLAY_TOLERANCE);
        })
      : NUTRIENT_KEYS;
  return withAnchors(form, ownKeys, database);
}

/** Loads the unchanged database values for a unit. */
export function loadDatabaseNutrients(
  database: DatabaseNutrients,
  unit: WeightUnit,
): NutrientForm {
  const current = databaseValuesFor(database, unit);
  return {
    unit,
    text: formatAll(current),
    current,
    per100g: { ...database.per100g },
    perPortion: { ...database.perPortion },
    unknown: unknownKeys(current),
    edited: [],
    customWhenLoaded: false,
  };
}

export function editNutrient(
  form: NutrientForm,
  key: NutrientKey,
  rawText: string,
  database?: DatabaseNutrients,
): NutrientForm {
  const next: NutrientForm = {
    ...form,
    text: { ...form.text, [key]: rawText },
    current: {
      ...form.current,
      [key]: rawText.trim() === '' ? undefined : parseDecimalInput(rawText),
    },
    edited: form.edited.includes(key) ? form.edited : [...form.edited, key],
  };
  return withAnchors(next, [key], database);
}

export function switchNutrientUnit(
  form: NutrientForm,
  nextUnit: WeightUnit,
  database?: DatabaseNutrients,
): NutrientForm {
  if (nextUnit === form.unit) return form;

  const crossesPortion = nextUnit === 'portion' || form.unit === 'portion';
  let current: NutrientValues;
  let { per100g, perPortion } = form;
  if (!database && crossesPortion) {
    // A self-entered portion has no known weight, so its values are taken over unchanged
    current = form.current;
    if (nextUnit === 'portion') perPortion = current;
    else per100g = toPer100g(current, nextUnit);
  } else {
    current =
      nextUnit === 'portion' ? { ...form.perPortion } : fromPer100g(form.per100g, nextUnit);
  }

  // A field the user emptied stays an ordinary empty field; anything else without a value
  // is unknown for the new unit
  const emptiedByUser = NUTRIENT_KEYS.filter(
    (key) => form.current[key] === undefined && !form.unknown.includes(key),
  );
  return {
    ...form,
    unit: nextUnit,
    current,
    per100g,
    perPortion,
    text: formatAll(current),
    unknown: unknownKeys(current).filter((key) => !emptiedByUser.includes(key)),
  };
}

/** Fields still without a known value; they count as 0 and are marked in the form. */
export function getMissingNutrients(form: NutrientForm): NutrientKey[] {
  return form.unknown.filter((key) => form.current[key] === undefined);
}

export function toNutrientProfile(values: NutrientValues): NutrientProfile {
  return {
    calories: values.calories ?? 0,
    carbs: values.carbs ?? 0,
    proteins: values.proteins ?? 0,
    fats: values.fats ?? 0,
  };
}

/**
 * Compares the form with the database it is linked to:
 * - `custom`: the user entered values of their own, including ones the database lacks
 * - `changed`: a value the database does know was replaced or emptied. Only this suggests a
 *   different food; adding a missing value does not.
 */
export function compareWithDatabase(
  form: NutrientForm,
  database: DatabaseNutrients,
): { custom: boolean; changed: boolean } {
  const expected = databaseValuesFor(database, form.unit);
  const candidates = form.customWhenLoaded ? NUTRIENT_KEYS : form.edited;
  let custom = false;
  let changed = false;
  for (const key of candidates) {
    // Still unknown is no answer, but a field the user emptied is saved as 0
    if (form.current[key] === undefined && form.unknown.includes(key)) continue;
    const value = form.current[key] ?? 0;
    const known = expected[key];
    if (known === undefined) {
      custom = true;
    } else if (differs(value, known, DISPLAY_TOLERANCE)) {
      custom = true;
      changed = true;
    }
  }
  return { custom, changed };
}

export function parseDecimalInput(raw: string): number {
  const parsed = Number(raw.replace(',', '.'));
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return parsed;
}
