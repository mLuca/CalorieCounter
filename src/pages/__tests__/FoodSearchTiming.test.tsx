import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { MockAppNavigationService } from '../../services/appNavigationService';
import { FoodLookupNetworkError, type FoodLookupResult } from '../../services/foodFinder';
import * as sound from '../../services/sound';
import { TODAY_KEY, mountSeeded } from '../../test/mountSeeded';
import type { CachedFoodItem } from '../../types/models';

/*
 * The database can answer at any moment: after the user has picked something else, closed the
 * search or started a new one. Every request here is answered by hand to test these moments.
 */

const nutrients = (calories: number) => ({ calories, carbs: 1, proteins: 1, fats: 1 });

const cached: CachedFoodItem = {
  key: 'barcode:111',
  name: 'Nutella',
  source: 'barcode',
  barcode: '111',
  unit: '100g',
  nutrientsPerUnit: nutrients(500),
  dbName: 'Nutella',
  hasCustomNutrients: false,
  dbNutrientsPer100g: nutrients(500),
  updatedAt: '2026-11-20T00:00:00.000Z',
};

const product = (barcode: string, name: string, calories: number): FoodLookupResult => ({
  barcode,
  name,
  nutrientsPer100g: nutrients(calories),
  source: 'openfoodfacts-de',
});
const refreshed = product('111', 'Nutella 450g', 510);
const jam = product('222', 'Jam', 250);
/** A search result whose nutrients are only loaded once it is picked */
const jamPreview: FoodLookupResult = { ...jam, nutrientsPer100g: {}, nutrientsLoaded: false };

/** A function whose calls stay unanswered until the test answers them, by number */
function answeredByHand<T>() {
  const calls: Array<{ resolve: (value: T) => void; reject: (error: unknown) => void }> = [];
  const request = vi.fn(
    (_input: string) => new Promise<T>((resolve, reject) => calls.push({ resolve, reject })),
  );
  return {
    request,
    resolve: (call: number, value: T) => act(async () => calls[call].resolve(value)),
    reject: (call: number, error: unknown) => act(async () => calls[call].reject(error)),
  };
}

const nameField = () => screen.getByLabelText('Lebensmittelname');
const calories = () => screen.getByLabelText('Kalorien (kcal)');
const overlay = () => screen.queryByTestId('food-search-overlay');
const searchButton = () => screen.getByRole('button', { name: 'In Datenbank suchen' });
const resultRow = () => within(overlay()!).findByRole('button', { name: /^Jam/ });

async function openFoodPage() {
  const user = userEvent.setup();
  const search = answeredByHand<FoodLookupResult[]>();
  const lookup = answeredByHand<FoodLookupResult>();
  const appNavigationService = new MockAppNavigationService();
  await mountSeeded({
    profile: { foodCache: [cached] },
    path: `/day/${TODAY_KEY}/meal/m/portion/p`,
    props: {
      appNavigationService,
      searchFoodsOverride: search.request,
      lookupBarcodeOverride: lookup.request,
    },
  });
  await screen.findByLabelText('Lebensmittelname');
  return {
    user,
    search,
    lookup,
    pressBack: () => act(async () => appNavigationService.triggerBack()),
    /** Fills the form from the cache, which starts a refresh (lookup 0) */
    pickCachedFood: async () => {
      await user.type(nameField(), 'nut');
      await user.click(within(await screen.findByRole('listbox')).getByText('Nutella'));
      expect(lookup.request).toHaveBeenCalledTimes(1);
    },
  };
}

let playSound: MockInstance<typeof sound.playSoundEffect>;
beforeEach(() => {
  playSound = vi.spyOn(sound, 'playSoundEffect').mockReturnValue(true);
  return () => playSound.mockRestore();
});
const soundsPlayed = () => playSound.mock.calls.map(([effect]) => effect);

describe('a refresh that is still running when the search is opened', () => {
  it('is stopped as soon as a result is picked, while its details are still loading', async () => {
    const { user, search, lookup, pickCachedFood } = await openFoodPage();
    await pickCachedFood();
    await user.click(searchButton());
    await search.resolve(0, [jamPreview]);
    await user.click(await resultRow());

    await lookup.resolve(0, refreshed);
    expect(nameField()).toHaveValue('Nutella');
    expect(calories()).toHaveValue(500);
    expect(overlay()).toBeInTheDocument();

    await lookup.resolve(1, jam);
    expect(overlay()).not.toBeInTheDocument();
    expect(nameField()).toHaveValue('Jam');
    expect(calories()).toHaveValue(250);
  });

  it('stays stopped if the user goes back instead of waiting for the details', async () => {
    const { user, search, lookup, pickCachedFood, pressBack } = await openFoodPage();
    await pickCachedFood();
    expect(screen.getByRole('button', { name: 'Übernehmen' })).toBeDisabled();
    await user.click(searchButton());
    await search.resolve(0, [jamPreview]);
    await user.click(await resultRow());
    await pressBack();

    expect(screen.getByRole('button', { name: 'Übernehmen' })).toBeEnabled();
    await lookup.resolve(0, refreshed);
    expect(nameField()).toHaveValue('Nutella');
    expect(calories()).toHaveValue(500);
  });

  it('is stopped by a result that needs no details', async () => {
    const { user, search, lookup, pickCachedFood } = await openFoodPage();
    await pickCachedFood();
    await user.click(searchButton());
    await search.resolve(0, [jam]);
    await user.click(await resultRow());

    await lookup.resolve(0, refreshed);
    expect(nameField()).toHaveValue('Jam');
    expect(calories()).toHaveValue(250);
  });

  it('may finish behind the open search, without starting the search again', async () => {
    const { user, search, lookup, pickCachedFood, pressBack } = await openFoodPage();
    await pickCachedFood();
    await user.click(searchButton());
    await search.resolve(0, [jamPreview]);

    await lookup.resolve(0, refreshed);
    expect(nameField()).toHaveValue('Nutella 450g');
    expect(calories()).toHaveValue(510);
    expect(await resultRow()).toBeEnabled();
    expect(search.request).toHaveBeenCalledTimes(1);

    await pressBack();
    expect(nameField()).toHaveValue('Nutella 450g');
  });
});

describe('answers that arrive after the search was closed', () => {
  type Page = Awaited<ReturnType<typeof openFoodPage>>;
  const waysToClose: Array<[string, (page: Page) => Promise<unknown>]> = [
    ['Android Back', (page) => page.pressBack()],
    ['Escape', async () => fireEvent.keyDown(window, { key: 'Escape' })],
    ['the button', (page) => page.user.click(screen.getByRole('button', { name: 'Schließen' }))],
  ];

  it.each(waysToClose)('do not change the food (%s)', async (_way, close) => {
    const page = await openFoodPage();
    await page.user.type(nameField(), 'jam');
    fireEvent.change(calories(), { target: { value: '99' } });
    await page.user.click(searchButton());
    await page.search.resolve(0, [jamPreview]);
    await page.user.click(await resultRow());
    await close(page);
    playSound.mockClear();

    await page.lookup.resolve(0, jam);

    expect(overlay()).not.toBeInTheDocument();
    expect(nameField()).toHaveValue('jam');
    expect(calories()).toHaveValue(99);
    expect(soundsPlayed()).toEqual([]);
  });

  it('do not open the search again or appear in the next one', async () => {
    const { user, search, pressBack } = await openFoodPage();
    await user.type(nameField(), 'jam');
    await user.click(searchButton());
    await pressBack();
    await user.click(searchButton());

    await search.resolve(0, [product('333', 'Old result', 1)]);
    expect(within(overlay()!).queryByText('Old result')).not.toBeInTheDocument();
    expect(within(overlay()!).getByText('Durchsuche Open Food Facts...')).toBeInTheDocument();

    // Results of the first search would show up here, below the error of the second one
    await search.reject(1, new FoodLookupNetworkError());
    expect(within(overlay()!).getByRole('alert')).toBeInTheDocument();
    expect(within(overlay()!).queryByText('Old result')).not.toBeInTheDocument();
  });

  it('do not close a search that was started meanwhile', async () => {
    const { user, search, lookup, pressBack } = await openFoodPage();
    await user.type(nameField(), 'jam');
    await user.click(searchButton());
    await search.resolve(0, [jamPreview]);
    await user.click(await resultRow());
    await pressBack();
    await user.click(searchButton());
    await search.resolve(1, [jamPreview]);

    await lookup.resolve(0, jam);
    expect(await resultRow()).toBeEnabled();
    expect(nameField()).toHaveValue('jam');
  });

  it('report no error', async () => {
    const { user, search, lookup, pressBack } = await openFoodPage();
    await user.type(nameField(), 'jam');
    await user.click(searchButton());
    await pressBack();
    await search.reject(0, new FoodLookupNetworkError());

    await user.click(searchButton());
    await search.resolve(1, [jamPreview]);
    await user.click(await resultRow());
    await pressBack();
    await lookup.reject(0, new FoodLookupNetworkError());
    expect(soundsPlayed()).not.toContain('error');

    await user.click(searchButton());
    expect(within(overlay()!).queryByRole('alert')).not.toBeInTheDocument();
  });
});
