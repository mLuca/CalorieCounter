import { afterEach, describe, expect, it } from 'vitest';
import i18n from '../../i18n';
import { makeMeal, makePortion } from '../../test/mountSeeded';
import { parseMealNumber, resolveAutoMealName } from '../mealNaming';

const two = [makePortion('a', 'Bread', 250), makePortion('b', 'Jam', 50)];
const auto = (id: string, name: string) => ({ ...makeMeal(id, name, two), isAutoNamed: true });

afterEach(async () => {
  await i18n.changeLanguage('de');
});

describe('automatic meal names', () => {
  it('reads numbers from the generic names of every language only', () => {
    expect(parseMealNumber('Mahlzeit 2')).toBe(2);
    expect(parseMealNumber('Meal 12')).toBe(12);
    expect(parseMealNumber('Mahlzeit 2 Reste')).toBeNull();
    expect(parseMealNumber('Mahlzeit')).toBeNull();
  });

  it('starts at the position in the day and skips numbers in use', () => {
    expect(resolveAutoMealName('new', two, [])).toBe('Mahlzeit 1');
    // "Mahlzeit 1" was deleted, so the next meal is second in the list again
    expect(resolveAutoMealName('new', two, [auto('x', 'Mahlzeit 2')])).toBe('Mahlzeit 3');
    expect(resolveAutoMealName('new', two, [auto('x', 'Meal 2')])).toBe('Mahlzeit 3');
    // Typed by the user, but still taken
    expect(resolveAutoMealName('new', two, [makeMeal('x', 'mahlzeit 2', two)])).toBe('Mahlzeit 3');
  });

  it('keeps the number a meal already has, also after switching the language', async () => {
    const meals = [auto('x', 'Mahlzeit 2'), auto('y', 'Mahlzeit 3')];
    expect(resolveAutoMealName('x', two, meals)).toBe('Mahlzeit 2');
    await i18n.changeLanguage('en');
    expect(resolveAutoMealName('y', two, meals)).toBe('Meal 3');
  });

  it('uses the name of the only food', () => {
    expect(resolveAutoMealName('x', [two[0]], [auto('x', 'Mahlzeit 1')])).toBe('Bread');
  });
});

describe('plural forms', () => {
  it.each([
    ['de', '1 Zutat', '3 Zutaten', '2 verschlüsselte Profile auf diesem Gerät'],
    ['en', '1 item', '3 items', '2 encrypted profiles on this device'],
  ])('are correct in "%s"', async (language, one, many, profiles) => {
    await i18n.changeLanguage(language);
    expect(i18n.t('daily.portionsCount', { count: 1 })).toBe(one);
    expect(i18n.t('daily.portionsCount', { count: 3 })).toBe(many);
    expect(i18n.t('auth.profilesStored', { count: 2 })).toBe(profiles);
  });
});
