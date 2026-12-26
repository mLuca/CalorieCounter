import { describe, expect, it } from 'vitest';
import * as mealEdits from '../mealEdits';
import type { ProfileEdit } from '../saveQueue';
import type { UserProfileData } from '../../types/models';
import { CREATED, DAY, NOW, deepFreeze, food, meal, profileWith } from './profileEditFixtures';

const apply = (edit: ProfileEdit, profile: UserProfileData) => edit(deepFreeze(profile));
const mealsOf = (profile: UserProfileData) => profile.logs[DAY]?.meals ?? [];

const change = (changes: Partial<mealEdits.MealPortionChange> = {}) =>
  mealEdits.upsertPortion({
    dateKey: DAY,
    mealId: 'm1',
    portion: food('p1', 'Apple'),
    draftName: '',
    now: NOW,
    ...changes,
  });

describe('upsertMeal', () => {
  it('renames a meal without touching its foods, even if it was given old ones', () => {
    const stored = meal('m1', [food('p1', 'Apple'), food('p2', 'Bread')]);
    const outdated = meal('m1', [food('p1', 'Pear')], { name: 'Dinner', updatedAt: NOW });

    const [renamed] = mealsOf(
      apply(mealEdits.upsertMeal(DAY, outdated), profileWith({ meals: [stored] })),
    );

    expect(renamed).toEqual({ ...stored, name: 'Dinner', updatedAt: NOW });
  });

  it('names an automatically named meal after the foods that are stored', () => {
    const stored = meal('m1', [food('p1', 'Apple')], { name: 'Old', isAutoNamed: true });
    const edit = mealEdits.upsertMeal(DAY, { ...stored, portions: [], updatedAt: NOW });

    expect(mealsOf(apply(edit, profileWith({ meals: [stored] })))[0].name).toBe('Apple');
  });

  it('adds an unknown meal at the end, also to a day without meals', () => {
    const added = meal('m2', []);
    const edit = mealEdits.upsertMeal(DAY, added);

    expect(mealsOf(apply(edit, profileWith()))).toEqual([added]);
    const extended = apply(edit, profileWith({ meals: [meal('m1', [])] }));
    expect(mealsOf(extended).map((m) => m.id)).toEqual(['m1', 'm2']);
  });

  it('keeps the star of an added favourite only while its name stays the same', () => {
    const stored = meal('m1', [], { isUnmodifiedFavorite: true });
    const starAfter = (name: string) => {
      const edit = mealEdits.upsertMeal(DAY, { ...stored, name });
      return mealsOf(apply(edit, profileWith({ meals: [stored] })))[0].isUnmodifiedFavorite;
    };

    expect(starAfter('Lunch ')).toBe(true);
    expect(starAfter('Dinner')).toBe(false);
  });
});

describe('deleteMeal', () => {
  it('removes the day together with its last meal', () => {
    const profile = profileWith({ meals: [meal('m1', []), meal('m2', [])] });
    const withoutFirst = apply(mealEdits.deleteMeal(DAY, 'm1'), profile);

    expect(mealsOf(withoutFirst).map((m) => m.id)).toEqual(['m2']);
    expect(apply(mealEdits.deleteMeal(DAY, 'm2'), withoutFirst).logs).toEqual({});
  });

  it('changes nothing on a day that does not exist', () => {
    const profile = profileWith();
    expect(apply(mealEdits.deleteMeal(DAY, 'm1'), profile)).toBe(profile);
    expect(apply(mealEdits.deletePortion(DAY, 'm1', 'p1', NOW), profile)).toBe(profile);
  });
});

describe('upsertPortion', () => {
  it('creates the meal with its first food and remembers the food', () => {
    const result = apply(change(), profileWith());

    expect(mealsOf(result)).toEqual([
      meal('m1', [food('p1', 'Apple')], {
        name: 'Apple',
        isAutoNamed: true,
        createdAt: NOW,
        updatedAt: NOW,
      }),
    ]);
    expect(result.foodCache).toEqual([expect.objectContaining({ name: 'Apple', updatedAt: NOW })]);
  });

  it('uses a typed name for new, automatically named and named meals', () => {
    const automatic = meal('m1', [], { name: 'Meal 1', isAutoNamed: true });
    for (const meals of [[], [automatic], [meal('m1', [])]]) {
      const [result] = mealsOf(apply(change({ draftName: 'Snack' }), profileWith({ meals })));
      expect(result).toMatchObject({ name: 'Snack', isAutoNamed: false });
    }
  });

  it('replaces a food in place and leaves other meals alone', () => {
    const other = meal('m2', [food('p1', 'Cheese')]);
    const stored = meal('m1', [food('p1', 'Pear'), food('p2', 'Bread')]);
    const result = mealsOf(apply(change(), profileWith({ meals: [stored, other] })));

    expect(result[0].portions.map((p) => p.name)).toEqual(['Apple', 'Bread']);
    expect(result[1]).toEqual(other);
  });

  it('does not bring back old nutrients when only the amount changes', () => {
    const old = food('p1', 'Apple');
    const newest = food('p9', 'Apple', {
      nutrientsPerUnit: { calories: 52, carbs: 14, proteins: 0, fats: 0 },
    });
    const before = apply(
      change({ mealId: 'm2', portion: newest }),
      profileWith({ meals: [meal('m1', [old])] }),
    );

    const amountChanged = apply(change({ portion: { ...old, amount: 250 } }), before);

    expect(mealsOf(amountChanged)[0].portions[0].amount).toBe(250);
    expect(amountChanged.foodCache).toBe(before.foodCache);
  });

  it('removes the star only if the food really changed', () => {
    const profile = profileWith({
      meals: [meal('m1', [food('p1', 'Apple')], { isUnmodifiedFavorite: true })],
    });
    const starAfter = (edit: ProfileEdit) => mealsOf(apply(edit, profile))[0].isUnmodifiedFavorite;

    expect(starAfter(change())).toBe(true);
    expect(starAfter(change({ portion: food('p1', 'Apple', { amount: 90 }) }))).toBe(false);
    expect(starAfter(change({ draftName: 'Snack' }))).toBe(false);
  });
});

describe('deletePortion', () => {
  it('removes the food, the star and an automatic name that came from it', () => {
    const stored = meal('m1', [food('p1', 'Apple'), food('p2', 'Bread')], {
      name: 'Meal 1',
      isAutoNamed: true,
      isUnmodifiedFavorite: true,
    });
    const [result] = mealsOf(
      apply(mealEdits.deletePortion(DAY, 'm1', 'p1', NOW), profileWith({ meals: [stored] })),
    );

    expect(result).toEqual({
      ...stored,
      name: 'Bread',
      isUnmodifiedFavorite: false,
      portions: [food('p2', 'Bread')],
      updatedAt: NOW,
    });
  });
});

describe('repeating an edit on a newer profile', () => {
  // Another tab renamed the meal, added a food to it and added a second meal
  const mine = meal('m1', [food('p1', 'Pear')]);
  const newer = profileWith({
    meals: [
      meal('m1', [food('p1', 'Pear'), food('p2', 'Bread')], { name: 'Renamed elsewhere' }),
      meal('m2', [food('p3', 'Cheese')]),
    ],
  });

  it('gives the same result every time', () => {
    const edits = [
      mealEdits.addMeal(DAY, meal('m9', [])),
      mealEdits.upsertMeal(DAY, { ...mine, name: 'Dinner' }),
      mealEdits.deleteMeal(DAY, 'm1'),
      change(),
      change({ mealId: 'new' }),
      mealEdits.deletePortion(DAY, 'm1', 'p1', NOW),
    ];
    for (const edit of edits) {
      apply(edit, profileWith({ meals: [mine] }));
      expect(apply(edit, newer)).toEqual(apply(edit, newer));
    }
  });

  it('keeps what the other tab did', () => {
    const saved = mealsOf(apply(change(), newer));
    expect(saved[0]).toMatchObject({ name: 'Renamed elsewhere', createdAt: CREATED });
    expect(saved[0].portions.map((p) => p.name)).toEqual(['Apple', 'Bread']);
    expect(saved[1].id).toBe('m2');

    const renamed = mealsOf(apply(mealEdits.upsertMeal(DAY, { ...mine, name: 'Dinner' }), newer));
    expect(renamed[0].name).toBe('Dinner');
    expect(renamed[0].portions).toHaveLength(2);

    const deleted = mealsOf(apply(mealEdits.deletePortion(DAY, 'm1', 'p1', NOW), newer));
    expect(deleted[0].portions.map((p) => p.name)).toEqual(['Bread']);
  });

  it('creates the meal again if the other tab deleted it', () => {
    const [recreated] = mealsOf(apply(change(), profileWith()));
    expect(recreated).toMatchObject({ id: 'm1', portions: [food('p1', 'Apple')], createdAt: NOW });
  });
});
