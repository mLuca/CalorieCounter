import { describe, expect, it } from 'vitest';
import * as favoriteEdits from '../favoriteEdits';
import type { ProfileEdit } from '../saveQueue';
import type { UserProfileData } from '../../types/models';
import { CREATED, NOW, deepFreeze, favorite, food, profileWith } from './profileEditFixtures';

const apply = (edit: ProfileEdit, profile: UserProfileData) => edit(deepFreeze(profile));

const apple = food('p1', 'Apple');
const bread = food('p2', 'Bread');
const breakfast = favorite('f1', 'Breakfast', [apple]);
const snack = favorite('f2', 'Snack', [bread]);
const stored = () => profileWith({ favoriteMeals: [breakfast, snack] });

describe('saveFavorite', () => {
  const snapshot = { newId: 'new', name: 'Lunch', portions: [food('copy', 'Soup')], now: NOW };

  it('adds a new favourite and returns it', () => {
    const { profile, saved } = favoriteEdits.saveFavorite(deepFreeze(stored()), snapshot);

    expect(saved).toEqual({
      id: 'new',
      name: 'Lunch',
      portions: snapshot.portions,
      createdAt: NOW,
      updatedAt: NOW,
    });
    expect(profile.favoriteMeals).toEqual([breakfast, snack, saved]);
  });

  it('replaces the content of an existing one in place', () => {
    const { profile, saved } = favoriteEdits.saveFavorite(deepFreeze(stored()), {
      ...snapshot,
      overwriteId: 'f1',
    });

    expect(saved).toMatchObject({ id: 'f1', name: 'Lunch', createdAt: CREATED, updatedAt: NOW });
    expect(profile.favoriteMeals).toEqual([saved, snack]);
  });

  it('adds a new one if the favourite to replace is gone', () => {
    const { profile, saved } = favoriteEdits.saveFavorite(deepFreeze(stored()), {
      ...snapshot,
      overwriteId: 'deleted elsewhere',
    });

    expect(saved.id).toBe('new');
    expect(profile.favoriteMeals).toHaveLength(3);
  });

  it('works for a profile that never had favourites', () => {
    const withoutFavorites = profileWith({ favoriteMeals: undefined });
    const { profile } = favoriteEdits.saveFavorite(withoutFavorites, snapshot);
    expect(profile.favoriteMeals).toHaveLength(1);
  });
});

describe('upsertFavorite', () => {
  const upsert = (changes: Partial<favoriteEdits.FavoriteChange>) =>
    favoriteEdits.upsertFavorite({
      favorite: breakfast,
      portionCopies: [food('copy', 'Apple')],
      now: NOW,
      ...changes,
    });

  it('renames without touching the foods, even if it was given old ones', () => {
    const edit = upsert({ favorite: { ...breakfast, name: ' Brunch ', portions: [] } });

    expect(apply(edit, stored()).favoriteMeals).toEqual([
      { ...breakfast, name: 'Brunch', updatedAt: NOW },
      snack,
    ]);
  });

  it('adds a favourite that was a draft', () => {
    const draft = favorite('draft', 'Dinner', [bread]);
    expect(apply(upsert({ favorite: draft }), stored()).favoriteMeals?.[2]).toEqual({
      ...draft,
      updatedAt: NOW,
    });
  });

  it('merges into the favourite whose name it takes over', () => {
    const edit = upsert({
      favorite: { ...breakfast, name: 'Snack' },
      overwriteExistingId: 'f2',
    });

    expect(apply(edit, stored()).favoriteMeals).toEqual([
      { ...snack, portions: [food('copy', 'Apple')], updatedAt: NOW },
    ]);
  });

  it('keeps the edited favourite if the one to replace was deleted elsewhere', () => {
    const edit = upsert({ favorite: { ...breakfast, name: 'Snack' }, overwriteExistingId: 'f2' });
    const newer = profileWith({ favoriteMeals: [breakfast] });

    expect(apply(edit, newer).favoriteMeals).toEqual([
      { ...breakfast, name: 'Snack', updatedAt: NOW },
    ]);
  });
});

describe('foods of a favourite', () => {
  it('are added or replaced, and remembered', () => {
    const pear = food('p1', 'Pear');
    const replaced = apply(favoriteEdits.upsertFavoritePortion('f1', pear, NOW), stored());
    expect(replaced.favoriteMeals).toEqual([
      { ...breakfast, portions: [pear], updatedAt: NOW },
      snack,
    ]);
    expect(replaced.foodCache).toEqual([expect.objectContaining({ name: 'Pear', updatedAt: NOW })]);

    const added = apply(favoriteEdits.upsertFavoritePortion('f1', bread, NOW), stored());
    expect(added.favoriteMeals?.[0].portions).toEqual([apple, bread]);
  });

  it('are deleted from that favourite only', () => {
    const both = profileWith({
      favoriteMeals: [breakfast, favorite('f2', 'Snack', [apple, bread])],
    });
    const result = apply(favoriteEdits.deleteFavoritePortion('f2', 'p1', NOW), both);
    expect(result.favoriteMeals?.map((f) => f.portions)).toEqual([[apple], [bread]]);
  });

  it('are only remembered while the favourite is a draft', () => {
    const profile = stored();
    const result = apply(favoriteEdits.cacheDraftPortion(undefined, bread, NOW), profile);
    expect(result.favoriteMeals).toBe(profile.favoriteMeals);
    expect(result.foodCache).toHaveLength(1);

    const amountOnly = favoriteEdits.cacheDraftPortion(bread, { ...bread, amount: 30 }, NOW);
    expect(apply(amountOnly, profile).foodCache).toEqual([]);
  });
});

describe('repeating an edit after another tab deleted the favourite', () => {
  it('does not bring it back', () => {
    const newer = profileWith({ favoriteMeals: [snack] });
    for (const edit of [
      favoriteEdits.deleteFavorite('f1'),
      favoriteEdits.upsertFavoritePortion('f1', bread, NOW),
      favoriteEdits.deleteFavoritePortion('f1', 'p1', NOW),
    ]) {
      apply(edit, stored());
      expect(apply(edit, newer).favoriteMeals).toEqual([snack]);
    }
  });
});
