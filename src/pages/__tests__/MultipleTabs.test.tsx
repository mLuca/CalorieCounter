import { useState } from 'react';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useApp, type AppContextValue } from '../../context/AppContext';
import { NoopTabSyncService } from '../../services/tabSyncService';
import {
  PASSWORD,
  TODAY_KEY,
  USERNAME,
  makeMeal,
  makePortion,
  mountSeeded,
  type MountSeededOptions,
} from '../../test/mountSeeded';

const withLunch = {
  logs: {
    [TODAY_KEY]: {
      date: TODAY_KEY,
      meals: [makeMeal('lunch', 'Lunch', [makePortion('p1', 'Bread', 250)])],
    },
  },
  favoriteMeals: [
    {
      id: 'fav',
      name: 'Muesli',
      portions: [makePortion('f1', 'Oats', 370)],
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    },
  ],
};

/** Opens the same profile in two tabs. `tabs` gives access to the functions of each app. */
async function openTwoTabs(options: MountSeededOptions = {}) {
  const tabs: AppContextValue[] = [];
  let opened = 0;
  function Capture() {
    const [index] = useState(() => opened++);
    tabs[index] = useApp();
    return null;
  }
  const view = await mountSeeded({ profile: withLunch, extra: <Capture />, ...options });
  const first = within(view.container);
  await waitFor(() => expect(tabs[0]?.session).not.toBeNull());
  const second = within(view.openTab().container);
  await waitFor(() => expect(tabs[1]?.session).not.toBeNull());
  return { ...view, tabs, first, second };
}

// Reset by hand, because `restoreAllMocks` would also reset the global `matchMedia` mock
const visibility = vi.spyOn(document, 'visibilityState', 'get');
function setVisibility(state: DocumentVisibilityState) {
  visibility.mockReturnValue(state);
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}

afterEach(() => void visibility.mockReturnValue('visible'));

describe('the same profile in two tabs', () => {
  it('shows a change of the other tab at once', async () => {
    const user = userEvent.setup();
    const { tabs, first, second } = await openTwoTabs({ path: '/settings' });
    // Not found by label: both tabs share one document here, so their label IDs collide
    const [limitHere, limitThere] = await Promise.all(
      [first, second].map((tab) => tab.findByRole('spinbutton')),
    );
    await user.clear(limitThere);
    await user.type(limitThere, '1750{Enter}');
    await waitFor(() => expect(limitHere).toHaveValue(1750));

    // An untouched field follows, but typing is not interrupted
    await user.clear(limitHere);
    await user.type(limitHere, '19');
    // A click in the second tab would take the focus from this field and store it
    await act(async () => {
      await tabs[1].updatePreferences({ dailyCalorieLimit: 1600, theme: 'dark' });
    });
    await waitFor(() => expect(tabs[0].profile?.preferences.theme).toBe('dark'));
    expect(limitHere).toHaveValue(19);
  });

  it('keeps the edits of both tabs when they save at the same time', async () => {
    const { tabs, readStored, storage } = await openTwoTabs();
    storage.writeDelayMs = 30;
    let results: unknown[] = [];
    await act(async () => {
      results = await Promise.all([
        tabs[0].upsertPortion(TODAY_KEY, 'lunch', makePortion('p2', 'Cheese', 300)),
        tabs[1].upsertPortion(TODAY_KEY, 'lunch', makePortion('p3', 'Apple', 50)),
        tabs[1].addFavoriteMealToDay(TODAY_KEY, 'fav'),
      ]);
    });

    const stored = await readStored();
    const [lunch, muesli] = stored.logs[TODAY_KEY].meals;
    expect(lunch.portions.map((p) => p.name).sort()).toEqual(['Apple', 'Bread', 'Cheese']);
    // The returned meal is the stored one, although the edit was applied twice
    expect(muesli).toEqual(results[2]);
    await waitFor(() =>
      expect(tabs[0].profile?.logs[TODAY_KEY]).toEqual(tabs[1].profile?.logs[TODAY_KEY]),
    );
  });

  it('uses a typed meal name even if the edit has to be repeated', async () => {
    const { tabs, readStored, storage } = await openTwoTabs();
    storage.writeDelayMs = 20;
    await act(async () => {
      tabs[1].setDraftMealName('dinner', 'Dinner');
      const saving = Promise.all([
        tabs[0].updatePreferences({ soundEnabled: false }),
        tabs[1].upsertPortion(TODAY_KEY, 'dinner', makePortion('p2', 'Soup', 80)),
      ]);
      tabs[1].clearDraftMealName('dinner');
      await saving;
    });
    const stored = await readStored();
    expect(stored.preferences.soundEnabled).toBe(false);
    expect(stored.logs[TODAY_KEY].meals.map((meal) => meal.name)).toEqual(['Lunch', 'Dinner']);
  });

  it('renames a meal without losing a food the other tab adds', async () => {
    const { tabs, readStored, storage } = await openTwoTabs();
    storage.writeDelayMs = 20;
    const renamed = { ...withLunch.logs[TODAY_KEY].meals[0], name: 'Brunch' };
    const renamedFavorite = { ...withLunch.favoriteMeals[0], name: 'Porridge' };
    await act(async () => {
      await Promise.all([
        tabs[0].upsertPortion(TODAY_KEY, 'lunch', makePortion('p2', 'Cheese', 300)),
        tabs[0].upsertFavoritePortion('fav', makePortion('f2', 'Milk', 60)),
        tabs[1].upsertMeal(TODAY_KEY, renamed),
        tabs[1].upsertFavoriteMeal(renamedFavorite),
      ]);
    });
    const stored = await readStored();
    const names = ({ name, portions }: { name: string; portions: { name: string }[] }) => [
      name,
      ...portions.map((p) => p.name),
    ];
    expect(names(stored.logs[TODAY_KEY].meals[0])).toEqual(['Brunch', 'Bread', 'Cheese']);
    expect(names(stored.favoriteMeals![0])).toEqual(['Porridge', 'Oats', 'Milk']);
  });

  it('does not bring back a favourite the other tab has deleted', async () => {
    const { tabs, readStored, storage } = await openTwoTabs();
    storage.writeDelayMs = 20;
    await act(async () => {
      await Promise.all([
        tabs[0].deleteFavoriteMeal('fav'),
        tabs[1].upsertFavoritePortion('fav', makePortion('f2', 'Milk', 60)),
      ]);
    });
    expect((await readStored()).favoriteMeals).toEqual([]);
  });

  it('keeps an edited favourite if the one it should overwrite was deleted', async () => {
    const { tabs, readStored, storage } = await openTwoTabs();
    storage.writeDelayMs = 20;
    const edited = { ...withLunch.favoriteMeals[0], id: 'new', name: 'Muesli' };
    await act(async () => {
      await Promise.all([
        tabs[0].deleteFavoriteMeal('fav'),
        tabs[1].upsertFavoriteMeal(edited, 'fav'),
      ]);
    });
    expect((await readStored()).favoriteMeals?.map((f) => f.id)).toEqual(['new']);
  });

  it('keeps an edit the other tab saves while the password is being changed', async () => {
    const { tabs, service, storage, rememberedSession } = await openTwoTabs();
    // Tab 2 saves right after tab 1 has derived the new key and starts to write
    const update = storage.updateProfile.bind(storage);
    let savedElsewhere = false;
    vi.spyOn(storage, 'updateProfile').mockImplementation(async (record, expected) => {
      if (!savedElsewhere) {
        savedElsewhere = true;
        const other = await service.authenticate(USERNAME, PASSWORD);
        await service.saveSession(other, {
          ...other.profile,
          preferences: { ...other.profile.preferences, dailyCalorieLimit: 1234 },
        });
      }
      return update(record, expected);
    });
    await act(async () => {
      await tabs[0].changePassword(PASSWORD, 'new-password');
    });

    const changed = await service.authenticate(USERNAME, 'new-password');
    expect(changed.profile.preferences.dailyCalorieLimit).toBe(1234);
    expect(tabs[0].profile?.preferences.dailyCalorieLimit).toBe(1234);
    const remembered = await rememberedSession.load();
    await expect(
      service.authenticateWithKey(remembered!.profileId, remembered!.key),
    ).resolves.toBeDefined();
  });

  it.each([
    ['a password change', (tab: AppContextValue) => tab.changePassword(PASSWORD, 'new-password')],
    ['a deletion', (tab: AppContextValue) => tab.deleteProfile(PASSWORD)],
  ])('asks the other tab to sign in right after %s', async (_label, change) => {
    const { tabs, first, second } = await openTwoTabs();
    await act(async () => {
      await change(tabs[0]);
    });
    expect(await second.findByRole('alertdialog')).toHaveTextContent('Bitte erneut anmelden');
    expect(first.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('updates a hidden tab when the user returns, even without messages', async () => {
    const { tabs } = await openTwoTabs({ props: { tabSyncService: new NoopTabSyncService() } });
    setVisibility('hidden');
    await act(async () => {
      await tabs[0].updatePreferences({ dailyCalorieLimit: 1500 });
    });
    expect(tabs[1].profile?.preferences.dailyCalorieLimit).toBe(2000);

    setVisibility('visible');
    await waitFor(() => expect(tabs[1].profile?.preferences.dailyCalorieLimit).toBe(1500));
    expect(screen.queryByTestId('save-error-banner')).not.toBeInTheDocument();
  });
});
