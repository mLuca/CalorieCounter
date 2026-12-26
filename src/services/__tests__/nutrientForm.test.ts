import { describe, expect, it } from 'vitest';
import type { FoodPortion, NutrientProfile, WeightUnit } from '../../types/models';
import type { FoodLookupResult } from '../foodFinder';
import {
  compareWithDatabase,
  editNutrient,
  getMissingNutrients,
  getPreferredUnit,
  linkFromFood,
  linkFromProduct,
  loadDatabaseNutrients,
  loadNutrientForm,
  switchNutrientUnit,
  toNutrientProfile,
  type DatabaseNutrients,
  type NutrientForm,
} from '../nutrientForm';

const PER_100G: NutrientProfile = { calories: 364, carbs: 57.3, proteins: 6.3, fats: 0.3 };
const DATABASE: DatabaseNutrients = {
  per100g: { calories: 400, carbs: 40, proteins: 30, fats: 12 },
  perPortion: { calories: 180, carbs: 18, proteins: 13.5, fats: 5.4 },
};

function visit(form: NutrientForm, units: WeightUnit[], database?: DatabaseNutrients) {
  return units.reduce((current, unit) => switchNutrientUnit(current, unit, database), form);
}

describe('switching units', () => {
  it('returns exactly to the original values of a self-entered food', () => {
    const start = loadNutrientForm({ unit: '100g', nutrientsPerUnit: PER_100G });
    const end = visit(start, ['tbsp', 'cup', 'tbsp', '100g']);
    expect(end.text).toEqual(start.text);
    for (const key of ['calories', 'carbs', 'proteins', 'fats'] as const) {
      expect(end.current[key]).toBeCloseTo(PER_100G[key], 9);
    }
  });

  it('returns to the original values after saving and reopening in between', () => {
    const inTablespoons = visit(loadNutrientForm({ unit: '100g', nutrientsPerUnit: PER_100G }), [
      'tbsp',
    ]);
    const reopened = loadNutrientForm({
      unit: 'tbsp',
      nutrientsPerUnit: toNutrientProfile(inTablespoons.current),
    });
    expect(visit(reopened, ['100g']).text.fats).toBe('0.3');
  });

  it('keeps the exact values of nutrients that were not edited', () => {
    let form = visit(loadNutrientForm({ unit: '100g', nutrientsPerUnit: PER_100G }), ['tbsp']);
    form = editNutrient(form, 'calories', '60');
    form = visit(form, ['100g']);
    expect(form.text).toMatchObject({ calories: '400', fats: '0.3' });
  });

  it('takes over the values of a self-entered portion unchanged', () => {
    const start = loadNutrientForm({ unit: '100g', nutrientsPerUnit: PER_100G });
    expect(visit(start, ['portion']).text.calories).toBe('364');
    expect(visit(start, ['portion', '100g']).text.calories).toBe('364');
  });

  it('uses the database values for each unit and keeps an edited portion', () => {
    let form = loadDatabaseNutrients(DATABASE, 'portion');
    expect(visit(form, ['100g'], DATABASE).text.calories).toBe('400');

    form = editNutrient(form, 'calories', '200', DATABASE);
    const per100g = visit(form, ['100g'], DATABASE);
    // The portion weighs 45 g, so the correction also applies to 100 g
    expect(per100g.current.calories).toBeCloseTo(200 / 0.45, 6);
    expect(per100g.text.carbs).toBe('40');
    expect(visit(per100g, ['portion'], DATABASE).text).toMatchObject({
      calories: '200',
      carbs: '18',
    });
  });

  it('keeps an edited portion when the weight of the portion is unknown', () => {
    const database = { per100g: {}, perPortion: { calories: 180 } };
    const form = editNutrient(loadDatabaseNutrients(database, 'portion'), 'calories', '200', database);
    expect(visit(form, ['100g', 'portion'], database).text.calories).toBe('200');
  });
});

describe('missing values', () => {
  const partial: DatabaseNutrients = { per100g: { calories: 0, proteins: 5, fats: 0 } };

  it('marks only unknown values, not a real 0', () => {
    const water = { per100g: { calories: 0, carbs: 0, proteins: 0, fats: 0 } };
    expect(getMissingNutrients(loadDatabaseNutrients(water, '100g'))).toEqual([]);
    const form = loadDatabaseNutrients(partial, '100g');
    expect(getMissingNutrients(form)).toEqual(['carbs']);
    expect(form.text).toMatchObject({ calories: '0', carbs: '' });
  });

  it('stay empty and marked when switching units, and are cleared one by one', () => {
    let form = visit(loadDatabaseNutrients({ per100g: { calories: 50 } }, '100g'), ['tbsp']);
    expect(form.text.carbs).toBe('');
    expect(getMissingNutrients(form)).toEqual(['carbs', 'proteins', 'fats']);
    form = editNutrient(form, 'carbs', '3');
    expect(getMissingNutrients(form)).toEqual(['proteins', 'fats']);
    form = editNutrient(form, 'carbs', '');
    expect(getMissingNutrients(form)).toEqual(['carbs', 'proteins', 'fats']);
  });

  it('are marked for 100 g when only the values of a portion are known', () => {
    const portionOnly = { per100g: {}, perPortion: { calories: 90, carbs: 1, proteins: 1, fats: 1 } };
    const form = loadDatabaseNutrients(portionOnly, 'portion');
    expect(getMissingNutrients(form)).toEqual([]);
    const per100g = visit(form, ['100g'], portionOnly);
    expect(per100g.text.calories).toBe('');
    expect(getMissingNutrients(per100g)).toHaveLength(4);
  });

  it('are not reported for a known field the user has just emptied', () => {
    const start = loadNutrientForm({ unit: '100g', nutrientsPerUnit: PER_100G });
    const form = visit(editNutrient(start, 'carbs', ''), ['tbsp']);
    expect(form.text.carbs).toBe('');
    expect(getMissingNutrients(form)).toEqual([]);
  });

  it('survive saving and reopening', () => {
    const form = loadNutrientForm(
      { unit: '100g', nutrientsPerUnit: { ...PER_100G, carbs: 0 }, missingNutrients: ['carbs'] },
      { per100g: { calories: 364, proteins: 6.3, fats: 0.3 } },
    );
    expect(getMissingNutrients(form)).toEqual(['carbs']);
  });
});

describe('comparing with the database', () => {
  it('does not mistake a unit change for an edit', () => {
    const odd = { per100g: { calories: 333, carbs: 3.3, proteins: 7.7, fats: 0.1 } };
    const form = visit(loadDatabaseNutrients(odd, '100g'), ['tbsp'], odd);
    expect(compareWithDatabase(form, odd)).toEqual({ custom: false, changed: false });

    // Entries from older versions hold values rounded to one decimal and have no flag
    const legacy = loadNutrientForm(
      { unit: 'tbsp', nutrientsPerUnit: { calories: 50, carbs: 0.5, proteins: 1.2, fats: 0 } },
      odd,
    );
    expect(compareWithDatabase(legacy, odd)).toEqual({ custom: false, changed: false });
    expect(visit(legacy, ['100g'], odd).text.proteins).toBe('7.7');
  });

  it('recognizes edits, including those of older entries, and restored values', () => {
    let form = editNutrient(loadDatabaseNutrients(DATABASE, '100g'), 'fats', '15', DATABASE);
    expect(compareWithDatabase(form, DATABASE)).toEqual({ custom: true, changed: true });
    form = editNutrient(form, 'fats', '12', DATABASE);
    expect(compareWithDatabase(form, DATABASE)).toEqual({ custom: false, changed: false });

    const legacy = loadNutrientForm(
      { unit: '100g', nutrientsPerUnit: { calories: 450, carbs: 40, proteins: 30, fats: 12 } },
      DATABASE,
    );
    expect(compareWithDatabase(legacy, DATABASE).custom).toBe(true);
  });

  it('treats an emptied known value as a change to 0, also after saving and reopening', () => {
    const emptied = editNutrient(loadDatabaseNutrients(DATABASE, '100g'), 'carbs', '');
    expect(compareWithDatabase(emptied, DATABASE)).toEqual({ custom: true, changed: true });
    const inTablespoons = visit(emptied, ['tbsp'], DATABASE);
    expect(compareWithDatabase(inTablespoons, DATABASE)).toEqual({ custom: true, changed: true });

    const reopened = loadNutrientForm(
      {
        unit: '100g',
        nutrientsPerUnit: toNutrientProfile(emptied.current),
        missingNutrients: getMissingNutrients(emptied),
        hasCustomNutrients: compareWithDatabase(emptied, DATABASE).custom,
      },
      DATABASE,
    );
    expect(visit(reopened, ['tbsp', '100g'], DATABASE).text.carbs).toBe('0');
    expect(visit(reopened, ['portion', '100g'], DATABASE).text.carbs).toBe('0');
  });

  it('does not treat an emptied 0 or a still unknown value as a change', () => {
    const database = { per100g: { calories: 0, carbs: 5 } };
    let form = editNutrient(loadDatabaseNutrients(database, '100g'), 'calories', '');
    form = editNutrient(editNutrient(form, 'fats', '3'), 'fats', '');
    expect(compareWithDatabase(form, database)).toEqual({ custom: false, changed: false });
  });

  it('treats completing a missing value as custom, but not as a changed food', () => {
    const database = { per100g: { calories: 50 } };
    const form = editNutrient(loadDatabaseNutrients(database, '100g'), 'carbs', '3', database);
    expect(compareWithDatabase(form, database)).toEqual({ custom: true, changed: false });
  });
});

describe('link to a database product', () => {
  const nutrients = { per100g: DATABASE.per100g, perPortion: DATABASE.perPortion };
  const product: FoodLookupResult = {
    barcode: '123',
    name: 'Muesli',
    brand: 'Brand',
    servingSize: '45 g',
    nutrientsPer100g: DATABASE.per100g!,
    nutrientsPerPortion: DATABASE.perPortion,
    source: 'openfoodfacts-de',
  };
  const food: FoodPortion = {
    id: 'p',
    name: 'My muesli',
    unit: '100g',
    amount: 45,
    nutrientsPerUnit: PER_100G,
    barcode: '123',
    brand: 'Brand',
    servingSize: '45 g',
    dbName: 'Muesli',
    dbNutrientsPer100g: DATABASE.per100g,
    dbNutrientsPerPortion: DATABASE.perPortion,
  };

  it('is the same for a product and a food saved from it, apart from the own name', () => {
    const link = {
      barcode: '123',
      productName: 'Muesli',
      brand: 'Brand',
      servingSize: '45 g',
      nutrients,
    };
    expect(linkFromProduct(product)).toEqual(link);
    expect(linkFromFood(food)).toEqual({ ...link, loadedName: 'My muesli' });
  });

  it('does not take a barcode for a name', () => {
    expect(linkFromProduct({ ...product, name: '123' }).productName).toBeUndefined();
    expect(linkFromFood({ ...food, name: '123' })?.loadedName).toBeUndefined();
  });

  it('does not exist for a food without a barcode', () => {
    expect(linkFromFood({ ...food, barcode: undefined })).toBeUndefined();
  });

  it('prefers the portion if the database knows it', () => {
    expect(getPreferredUnit(nutrients)).toBe('portion');
    expect(getPreferredUnit({ per100g: DATABASE.per100g })).toBe('100g');
  });
});
