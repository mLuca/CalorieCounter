import i18n from '../i18n';
import type { FoodPortion, Meal } from '../types/models';

const NAME_KEY = 'meal.defaultName';
const NUMBER_PLACEHOLDER = '{{index}}';

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Reads the number from a generic meal name ("Mahlzeit 2", "Meal 2"). All languages are
 * recognized, because meals keep the name they got before the language was switched.
 */
export function parseMealNumber(name: string): number | null {
  for (const language of Object.keys(i18n.services.resourceStore.data)) {
    const template: unknown = i18n.getResource(language, 'translation', NAME_KEY);
    if (typeof template !== 'string') continue;
    const pattern = template.split(NUMBER_PLACEHOLDER).map(escapeRegExp).join('(\\d+)');
    const match = new RegExp(`^${pattern}$`, 'i').exec(name.trim());
    if (match) return Number(match[1]);
  }
  return null;
}

/**
 * Name of a meal the user has not named: its only food, or otherwise "Mahlzeit <Number>".
 * A meal keeps the number it already has. A new number starts at the meal's position in the
 * day and skips numbers other meals use, which can happen after a meal was deleted.
 */
export function resolveAutoMealName(
  mealId: string,
  portions: FoodPortion[],
  mealsOfDay: Meal[],
): string {
  const onlyFoodName = portions.length === 1 ? portions[0].name.trim() : '';
  if (onlyFoodName) return onlyFoodName;

  const index = mealsOfDay.findIndex((meal) => meal.id === mealId);
  const existing = mealsOfDay[index];
  let mealNumber = existing?.isAutoNamed ? parseMealNumber(existing.name) : null;
  if (mealNumber === null) {
    const used = new Set(
      mealsOfDay.filter((meal) => meal.id !== mealId).map((meal) => parseMealNumber(meal.name)),
    );
    mealNumber = (index >= 0 ? index : mealsOfDay.length) + 1;
    while (used.has(mealNumber)) mealNumber += 1;
  }
  return i18n.t(NAME_KEY, { index: mealNumber });
}
