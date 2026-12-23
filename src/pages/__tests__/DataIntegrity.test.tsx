import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FoodLookupResult } from '../../services/foodFinder';
import {
  TODAY_KEY,
  makeCachedFood,
  makeMeal,
  makePortion,
  mountSeeded,
} from '../../test/mountSeeded';

const mealPath = `/day/${TODAY_KEY}/meal/m`;
const nameField = () => screen.findByLabelText('Name der Mahlzeit');

function withMeal(name = 'Old name') {
  return {
    logs: {
      [TODAY_KEY]: {
        date: TODAY_KEY,
        meals: [
          makeMeal('m', name, [makePortion('p1', 'Bread', 250), makePortion('p2', 'Jam', 50)]),
        ],
      },
    },
    // Newer values than the ones in the meal above
    foodCache: [makeCachedFood('Bread', 300), makeCachedFood('Jam', 60)],
  };
}

async function cachedCalories(
  readStored: Awaited<ReturnType<typeof mountSeeded>>['readStored'],
  name: string,
) {
  const item = (await readStored()).foodCache?.find((food) => food.name === name);
  return item?.nutrientsPerUnit.calories;
}

describe('meal names', () => {
  it('keeps a new name after opening a food item and going back', async () => {
    const user = userEvent.setup();
    await mountSeeded({ profile: withMeal(), path: mealPath });
    await user.clear(await nameField());
    await user.type(await nameField(), 'New name');
    await user.click(screen.getByText('Bread'));
    await screen.findByLabelText('Lebensmittelname');
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    expect(await nameField()).toHaveValue('New name');
  });

  it('keeps and stores a new name after editing and deleting food items', async () => {
    const user = userEvent.setup();
    const { readStored } = await mountSeeded({ profile: withMeal(), path: mealPath });
    await user.clear(await nameField());
    await user.type(await nameField(), 'New name');

    await user.click(screen.getByText('Bread'));
    const calories = await screen.findByLabelText('Kalorien (kcal)');
    await user.clear(calories);
    await user.type(calories, '260');
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
    expect(await nameField()).toHaveValue('New name');

    await user.click(screen.getByRole('button', { name: 'Lebensmittel Jam löschen' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(screen.queryByText('Jam')).not.toBeInTheDocument());
    expect(await nameField()).toHaveValue('New name');

    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    await screen.findByTestId('daily-calories-consumed');
    // Pages navigate before the save has finished, so stored data is awaited
    await waitFor(async () =>
      expect((await readStored()).logs[TODAY_KEY].meals[0].name).toBe('New name'),
    );
  });

  it('keeps a deliberately cleared name', async () => {
    const user = userEvent.setup();
    await mountSeeded({ profile: withMeal(), path: mealPath });
    await user.clear(await nameField());
    await user.click(screen.getByText('Bread'));
    await screen.findByLabelText('Lebensmittelname');
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    expect(await nameField()).toHaveValue('');
  });
});

describe('food cache', () => {
  it('is untouched, and nothing is saved, when a meal is only viewed', async () => {
    const user = userEvent.setup();
    const { storage, readStored } = await mountSeeded({ profile: withMeal(), path: mealPath });
    await nameField();
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    await screen.findByTestId('daily-calories-consumed');
    expect(storage.writeCount).toBe(0);
    expect(await cachedCalories(readStored, 'Bread')).toBe(300);
  });

  it('keeps newer nutrients when an old meal is renamed or saved as a favourite', async () => {
    const user = userEvent.setup();
    const { readStored } = await mountSeeded({ profile: withMeal(), path: mealPath });
    await nameField();
    await user.click(screen.getByRole('button', { name: 'Als Favorit speichern' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Speichern' }),
    );
    await waitFor(async () => expect((await readStored()).favoriteMeals).toHaveLength(1));
    expect(await cachedCalories(readStored, 'Bread')).toBe(300);

    await user.type(await nameField(), ' 2');
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    await screen.findByTestId('daily-calories-consumed');
    await waitFor(async () =>
      expect((await readStored()).logs[TODAY_KEY].meals[0].name).toBe('Old name 2'),
    );
    expect(await cachedCalories(readStored, 'Bread')).toBe(300);
  });

  it('keeps newer nutrients when only the amount changes, but takes over edited nutrients', async () => {
    const user = userEvent.setup();
    const { readStored } = await mountSeeded({ profile: withMeal(), path: mealPath });
    await user.click(await screen.findByText('Bread'));
    const amount = await screen.findByLabelText(/Menge/);
    await user.clear(amount);
    await user.type(amount, '150');
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
    await nameField();
    await waitFor(async () =>
      expect((await readStored()).logs[TODAY_KEY].meals[0].portions[0].amount).toBe(150),
    );
    expect(await cachedCalories(readStored, 'Bread')).toBe(300);

    await user.click(screen.getByText('Bread'));
    const calories = await screen.findByLabelText('Kalorien (kcal)');
    await user.clear(calories);
    await user.type(calories, '275');
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
    await nameField();
    await waitFor(async () => expect(await cachedCalories(readStored, 'Bread')).toBe(275));
  });
});

describe('daily calorie limit', () => {
  it('restores the saved value instead of storing an incomplete one', async () => {
    const user = userEvent.setup();
    const { storage } = await mountSeeded({ path: '/settings' });
    const input = await screen.findByLabelText(/Kalorienlimit/);
    await user.click(input);
    await user.keyboard('{End}{Backspace}{Backspace}{Backspace}{Backspace}');
    await user.tab();
    expect(input).toHaveValue(2000);
    expect(storage.writeCount).toBe(0);
  });

  it('is stored once with Enter, and on going back', async () => {
    const user = userEvent.setup();
    const { storage, readStored } = await mountSeeded({ path: '/settings' });
    const input = await screen.findByLabelText(/Kalorienlimit/);
    await user.clear(input);
    await user.type(input, '1800{Enter}');
    await waitFor(async () =>
      expect((await readStored()).preferences.dailyCalorieLimit).toBe(1800),
    );
    expect(storage.writeCount).toBe(1);

    await user.clear(input);
    await user.type(input, '1900');
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    expect(await screen.findByText('von 1900 kcal')).toBeInTheDocument();
    await waitFor(async () =>
      expect((await readStored()).preferences.dailyCalorieLimit).toBe(1900),
    );
  });
});

describe('leaving while a save is still running', () => {
  it.each([
    ['deleting', 'Lebensmittel löschen', 'Löschen'],
    ['applying', 'Übernehmen', null],
  ])('does not pull the user back after %s a food item', async (_label, action, confirm) => {
    const user = userEvent.setup();
    const { storage } = await mountSeeded({ profile: withMeal(), path: mealPath });
    await user.click(await screen.findByText('Jam'));
    await screen.findByLabelText('Lebensmittelname');
    storage.writeDelayMs = 300;

    await user.click(screen.getByRole('button', { name: action }));
    if (confirm) {
      await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: confirm }));
    }
    // The meal page is reached at once, so a single Back leads to the daily overview
    expect(screen.getByLabelText('Name der Mahlzeit')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();

    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
  });
});

describe('late barcode result', () => {
  it('does not pull the user back after leaving the meal', async () => {
    const user = userEvent.setup();
    let finishLookup: (result: FoodLookupResult) => void = () => {};
    await mountSeeded({
      path: mealPath,
      props: {
        lookupBarcodeOverride: () =>
          new Promise((resolve) => {
            finishLookup = resolve;
          }),
      },
    });
    await nameField();
    await user.click(screen.getByRole('button', { name: 'Barcode scannen' }));
    await user.type(screen.getByLabelText('Oder Barcode manuell eingeben'), '4008400404127');
    await user.click(screen.getByRole('button', { name: 'Suchen' }));
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    await screen.findByTestId('daily-calories-consumed');

    await act(async () =>
      finishLookup({
        barcode: '4008400404127',
        name: 'Chocolate',
        nutrientsPer100g: { calories: 500, carbs: 1, proteins: 1, fats: 1 },
        source: 'openfoodfacts-de',
      }),
    );
    expect(screen.queryByLabelText('Lebensmittelname')).not.toBeInTheDocument();
    expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
  });
});

describe('date rollover', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('allows moving to the new day without changing the viewed day', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 29, 23, 50));
    const user = userEvent.setup();
    await mountSeeded({ today: null });
    await screen.findByTestId('daily-calories-consumed');
    expect(screen.getByRole('button', { name: 'Nächster Tag' })).toBeDisabled();
    const viewedDay = screen.getByRole('heading', { level: 1 }).textContent;

    vi.setSystemTime(new Date(2026, 10, 30, 8, 0));
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(viewedDay ?? '');
    await user.click(screen.getByRole('button', { name: 'Nächster Tag' }));
    expect(screen.getByRole('heading', { level: 1 })).not.toHaveTextContent(viewedDay ?? '');
  });
});

describe('new favourites', () => {
  const editor = '/favorites/fav?date=2026-11-29';

  async function addFood(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(await screen.findByRole('button', { name: 'Manuell hinzufügen' }));
    await user.type(await screen.findByLabelText('Lebensmittelname'), name);
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
    await screen.findByRole('button', { name: `Lebensmittel ${name} löschen` });
  }

  it('stay a draft until they have a name, and are then stored completely', async () => {
    const user = userEvent.setup();
    const { readStored } = await mountSeeded({ path: editor });
    await addFood(user, 'Oats');
    await addFood(user, 'Milk');
    await addFood(user, 'Salt');
    await user.click(screen.getByRole('button', { name: 'Lebensmittel Salt löschen' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Löschen' }));
    await waitFor(() => expect(screen.queryByText('Salt')).not.toBeInTheDocument());

    // Editing a food of the draft
    await user.click(screen.getByText('Oats'));
    const calories = await screen.findByLabelText('Kalorien (kcal)');
    await user.clear(calories);
    await user.type(calories, '370');
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
    await waitFor(async () => expect(await cachedCalories(readStored, 'Oats')).toBe(370));
    expect((await readStored()).favoriteMeals ?? []).toEqual([]);

    await user.type(await screen.findByLabelText('Name des Favoriten'), 'Porridge');
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    expect(await screen.findByText('Porridge')).toBeInTheDocument();
    await waitFor(async () => {
      const [stored] = (await readStored()).favoriteMeals ?? [];
      expect(stored.portions.map((p) => p.name)).toEqual(['Oats', 'Milk']);
    });
  });

  it('are not stored under a name in use before the conflict is resolved', async () => {
    const user = userEvent.setup();
    const now = '2026-11-20T00:00:00.000Z';
    const { readStored } = await mountSeeded({
      profile: {
        favoriteMeals: [
          {
            id: 'old',
            name: 'Porridge',
            portions: [makePortion('p1', 'Oats', 370)],
            createdAt: now,
            updatedAt: now,
          },
        ],
      },
      path: editor,
    });
    await user.type(await screen.findByLabelText('Name des Favoriten'), 'Porridge');
    await addFood(user, 'Milk');
    await waitFor(async () => expect(await cachedCalories(readStored, 'Milk')).toBeDefined());
    expect((await readStored()).favoriteMeals).toHaveLength(1);
    expect(screen.getByLabelText('Name des Favoriten')).toHaveValue('Porridge');

    // A free name stores the favourite, next to the existing one
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Abbrechen' }),
    );
    expect((await readStored()).favoriteMeals).toHaveLength(1);
    await user.type(screen.getByLabelText('Name des Favoriten'), ' 2');
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    await waitFor(async () =>
      expect((await readStored()).favoriteMeals?.map((f) => [f.name, f.portions.length])).toEqual([
        ['Porridge', 1],
        ['Porridge 2', 1],
      ]),
    );
  });

  it('can be discarded without a name', async () => {
    const user = userEvent.setup();
    const { readStored } = await mountSeeded({ path: editor });
    await addFood(user, 'Oats');
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Bitte gib einen Namen');

    await user.click(screen.getByRole('button', { name: 'Entwurf verwerfen' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Entwurf verwerfen' }),
    );
    expect(await screen.findByText('Noch keine Favoriten gespeichert')).toBeInTheDocument();
    expect((await readStored()).favoriteMeals ?? []).toEqual([]);
  });
});
