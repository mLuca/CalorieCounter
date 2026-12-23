import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FoodLookupNetworkError, FoodNotFoundError, type FoodLookupResult } from '../../services/foodFinder';
import type { CachedFoodItem, FoodPortion } from '../../types/models';
import { TODAY_KEY, makeMeal, mountSeeded } from '../../test/mountSeeded';

const BARCODE = '3017620422003';
const PORTION_PATH = `/day/${TODAY_KEY}/meal/m/portion/p`;
const PER_100G = { calories: 539, carbs: 57.5, proteins: 6.3, fats: 30.9 };

const product: FoodLookupResult = {
  barcode: BARCODE,
  name: 'Nutella 450g Glas',
  brand: 'Ferrero',
  nutrientsPer100g: PER_100G,
  source: 'openfoodfacts-de',
};

const cached: CachedFoodItem = {
  key: `barcode:${BARCODE}`,
  name: 'Nutella 450g Glas',
  source: 'barcode',
  barcode: BARCODE,
  brand: 'Ferrero',
  unit: '100g',
  nutrientsPerUnit: PER_100G,
  dbName: 'Nutella 450g Glas',
  hasCustomNutrients: false,
  dbNutrientsPer100g: PER_100G,
  updatedAt: '2026-11-20T00:00:00.000Z',
};

const linkedPortion: FoodPortion = {
  id: 'p',
  name: 'Nutella 450g Glas',
  barcode: BARCODE,
  brand: 'Ferrero',
  servingSize: '1 Glas',
  unit: '100g',
  amount: 20,
  nutrientsPerUnit: PER_100G,
  dbName: 'Nutella 450g Glas',
  hasCustomNutrients: false,
  dbNutrientsPer100g: PER_100G,
};

const nameField = () => screen.findByLabelText('Lebensmittelname');
const calories = () => screen.getByLabelText('Kalorien (kcal)');
const fats = () => screen.getByLabelText('Fette (g)');
const chip = () => screen.queryByTestId('database-link');
const set = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });

function openPortion(portion: FoodPortion) {
  return mountSeeded({
    profile: { logs: { [TODAY_KEY]: { date: TODAY_KEY, meals: [makeMeal('m', 'Snack', [portion])] } } },
    path: PORTION_PATH,
  });
}

async function pickCachedFood(
  item: CachedFoodItem,
  lookup: (barcode: string) => Promise<FoodLookupResult>,
) {
  const user = userEvent.setup();
  const app = await mountSeeded({
    profile: { foodCache: [item] },
    path: PORTION_PATH,
    props: { lookupBarcodeOverride: lookup },
  });
  await user.type(await nameField(), 'nut');
  await user.click(within(await screen.findByRole('listbox')).getByText(item.name));
  return { user, ...app };
}

describe('link between a food and its database product', () => {
  it('is removed with all database data by the button in the chip', async () => {
    const user = userEvent.setup();
    const { readStored } = await openPortion(linkedPortion);
    await nameField();
    expect(chip()).toHaveTextContent(`Barcode: ${BARCODE} · Ferrero`);
    expect(screen.getByRole('radio', { name: 'Portion' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Verknüpfung zum Datenbankprodukt lösen' }));
    expect(chip()).not.toBeInTheDocument();
    expect(screen.queryByTestId('serving-size-badge')).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Portion' })).toBeEnabled();
    expect(calories()).toHaveValue(539);

    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
    await waitFor(async () => {
      const [stored] = (await readStored()).logs[TODAY_KEY].meals[0].portions;
      expect(stored).toEqual({
        id: 'p',
        name: 'Nutella 450g Glas',
        unit: '100g',
        amount: 20,
        nutrientsPerUnit: PER_100G,
      });
    });
  });

  it('survives a new name or new nutrients alone, but not both', async () => {
    await openPortion(linkedPortion);
    set(await nameField(), 'Haselnusscreme');
    expect(chip()).toBeInTheDocument();
    set(calories(), '600');
    expect(chip()).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Portion' })).toBeEnabled();

    // Still typing: undoing one of the changes brings the link back
    set(calories(), '539');
    expect(chip()).toBeInTheDocument();
    set(calories(), '600');
    set(await nameField(), 'Nutella 450g Glas');
    expect(chip()).toBeInTheDocument();
  });

  it('stores an emptied nutrient as a custom 0 that does not return', async () => {
    const user = userEvent.setup();
    const { readStored } = await openPortion(linkedPortion);
    await nameField();
    await user.clear(fats());
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));
    await waitFor(async () => {
      const [stored] = (await readStored()).logs[TODAY_KEY].meals[0].portions;
      expect(stored).toMatchObject({ hasCustomNutrients: true, nutrientsPerUnit: { fats: 0 } });
    });

    await user.click(await screen.findByText('Nutella 450g Glas'));
    await nameField();
    await user.click(screen.getByRole('radio', { name: 'Esslöffel' }));
    await user.click(screen.getByRole('radio', { name: '100 g' }));
    expect(fats()).toHaveValue(0);
  });

  it('shows no portion size while the portion cannot be selected', async () => {
    await openPortion(linkedPortion);
    await nameField();
    expect(screen.getByRole('radio', { name: 'Portion' })).toBeDisabled();
    expect(screen.queryByTestId('serving-size-badge')).not.toBeInTheDocument();
  });

  it('accepts every value a unit change produces as valid input', async () => {
    const user = userEvent.setup();
    await openPortion(linkedPortion);
    await nameField();
    await user.click(screen.getByRole('radio', { name: 'Esslöffel' }));
    expect(calories()).toHaveValue(80.85);
    expect(calories()).toBeValid();
    expect(fats()).toBeValid();
  });

  it('is removed for good once a unit is chosen after both changes', async () => {
    const user = userEvent.setup();
    await openPortion(linkedPortion);
    set(await nameField(), 'Haselnusscreme');
    set(calories(), '600');
    await user.click(screen.getByRole('radio', { name: 'Portion' }));
    set(await nameField(), 'Nutella 450g Glas');
    expect(chip()).not.toBeInTheDocument();
    expect(calories()).toHaveValue(600);
  });
});

describe('refreshing a cached food', () => {
  const fresh = { ...product, nutrientsPer100g: { ...PER_100G, calories: 545 } };

  it('keeps a custom name and takes over new nutrients', async () => {
    await pickCachedFood({ ...cached, name: 'Nutella' }, async () => fresh);
    await waitFor(() => expect(calories()).toHaveValue(545));
    expect(await nameField()).toHaveValue('Nutella');
  });

  it('follows a new product name if the user had not renamed the food', async () => {
    await pickCachedFood(cached, async () => ({ ...fresh, name: 'Nutella Classic' }));
    await waitFor(() => expect(calories()).toHaveValue(545));
    expect(await nameField()).toHaveValue('Nutella Classic');
  });

  it('keeps edited nutrients and offers the database values without touching the name', async () => {
    // Saved by an older version: neither the flag nor the database name is known
    const legacy: CachedFoodItem = {
      ...cached,
      name: 'Nutella',
      nutrientsPerUnit: { ...PER_100G, calories: 500 },
      dbName: undefined,
      hasCustomNutrients: undefined,
    };
    const { user } = await pickCachedFood(legacy, async () => fresh);
    const button = await screen.findByRole('button', { name: 'Datenbankwerte verwenden' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Übernehmen' })).toBeEnabled());
    expect(calories()).toHaveValue(500);

    await user.click(button);
    expect(calories()).toHaveValue(545);
    expect(await nameField()).toHaveValue('Nutella');
    expect(chip()).toBeInTheDocument();
    expect(button).not.toBeInTheDocument();
  });

  it.each([
    ['name', async () => set(await nameField(), 'Mine')],
    ['amount', async () => set(screen.getByLabelText('Menge (in Gramm)'), '35')],
    ['nutrients', async () => set(calories(), '111')],
    ['unit', async () => fireEvent.click(screen.getByRole('radio', { name: 'Tasse' }))],
  ])('never overwrites a change of the %s made while waiting', async (_field, edit) => {
    let finish: (result: FoodLookupResult) => void = () => {};
    await pickCachedFood(cached, () => new Promise((resolve) => (finish = resolve)));
    // The cached values are usable at once
    expect(calories()).toHaveValue(539);
    await edit();
    expect(screen.getByRole('button', { name: 'Übernehmen' })).toBeEnabled();

    const values = () =>
      screen
        .getAllByRole<HTMLInputElement>('spinbutton')
        .map((input) => input.value)
        .concat(screen.getByLabelText<HTMLInputElement>('Lebensmittelname').value);
    const before = values();
    await act(async () => finish(fresh));
    expect(values()).toEqual(before);
  });

  it('keeps the values of the cached unit when the database cannot be reached', async () => {
    const perPortion = { calories: 81, carbs: 8.6, proteins: 0.9, fats: 4.6 };
    await pickCachedFood(
      { ...cached, unit: 'portion', nutrientsPerUnit: perPortion, dbNutrientsPerPortion: perPortion },
      async () => {
        throw new FoodLookupNetworkError();
      },
    );
    expect(await screen.findByText(/^Offline/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Portion' })).toBeChecked();
    expect(calories()).toHaveValue(81);
  });
});

describe('missing nutrients', () => {
  const notice = () => screen.queryByText('Einige Nährwerte sind nicht bekannt. Leere Felder zählen als 0.');

  async function searchAndSelect(result: FoodLookupResult) {
    const user = userEvent.setup();
    const app = await mountSeeded({
      path: PORTION_PATH,
      props: {
        searchFoodsOverride: async () => [result],
        lookupBarcodeOverride: vi.fn().mockRejectedValue(new FoodNotFoundError(BARCODE)),
      },
    });
    await user.type(await nameField(), 'water');
    await user.click(screen.getByRole('button', { name: 'In Datenbank suchen' }));
    const row = await screen.findByRole('button', { name: new RegExp(result.name) });
    return { user, row, ...app };
  }

  it('are marked, kept across units and stored as unknown', async () => {
    const { user, row, readStored } = await searchAndSelect({
      ...product,
      nutrientsPer100g: { calories: 539, proteins: 6.3 },
    });
    await user.click(row);
    expect(notice()).toBeInTheDocument();
    expect(fats()).toHaveValue(null);
    expect(fats()).toHaveAttribute('placeholder', 'fehlt');

    await user.click(screen.getByRole('radio', { name: 'Esslöffel' }));
    expect(fats()).toHaveValue(null);
    set(screen.getByLabelText('Kohlenhydrate (g)'), '8.6');
    expect(notice()).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));

    await user.click(await screen.findByText('Nutella 450g Glas'));
    expect(await nameField()).toBeInTheDocument();
    expect(fats()).toHaveAttribute('placeholder', 'fehlt');
    set(fats(), '0');
    expect(notice()).not.toBeInTheDocument();

    await waitFor(async () => {
      const [stored] = (await readStored()).logs[TODAY_KEY].meals[0].portions;
      expect(stored).toMatchObject({ missingNutrients: ['fats'], nutrientsPerUnit: { fats: 0 } });
    });
  });

  it('show no invented calories in the search and are all marked if details do not exist', async () => {
    const { user, row } = await searchAndSelect({
      ...product,
      nutrientsPer100g: {},
      nutrientsLoaded: false,
    });
    expect(row).not.toHaveTextContent('kcal');
    await user.click(row);
    await waitFor(() => expect(screen.getAllByPlaceholderText('fehlt')).toHaveLength(4));
  });

  it('show no invented calories for a search result with incomplete nutrients', async () => {
    const { row } = await searchAndSelect({ ...product, nutrientsPer100g: { proteins: 6.3 } });
    expect(row).not.toHaveTextContent('kcal');
  });

  it('are not reported for a real zero-calorie product', async () => {
    const { user, row } = await searchAndSelect({
      ...product,
      name: 'Mineral water',
      nutrientsPer100g: { calories: 0, carbs: 0, proteins: 0, fats: 0 },
    });
    expect(row).toHaveTextContent('0 kcal / 100 g');
    await user.click(row);
    expect(calories()).toHaveValue(0);
    expect(notice()).not.toBeInTheDocument();
  });
});
