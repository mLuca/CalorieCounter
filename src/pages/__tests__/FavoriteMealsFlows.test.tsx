import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '../../i18n';
import { AppRoutes } from '../../App';
import { AppProvider } from '../../context/AppContext';
import { MockAppNavigationService } from '../../services/appNavigationService';
import { MockBiometricService } from '../../services/biometricService';
import type { FoodLookupResult } from '../../services/foodFinder';
import {
  MemoryDevicePrefsStorage,
  MemoryRememberedSessionStorage,
} from '../../services/sessionStorage';
import { MemoryStorageAdapter } from '../../services/storage/StorageAdapter';

const FIXED_TODAY = new Date(2026, 10, 30); // Monday, 30.11.2026
const FAST_ITERATIONS = 1_000;

interface RenderOptions {
  storage?: MemoryStorageAdapter;
  lookupBarcodeOverride?: (barcode: string) => Promise<FoodLookupResult>;
  appNavigationService?: MockAppNavigationService;
}

function renderApp({
  storage = new MemoryStorageAdapter(),
  lookupBarcodeOverride,
  appNavigationService,
}: RenderOptions = {}) {
  const result = render(
    <AppProvider
      storageAdapter={storage}
      devicePrefsStorage={new MemoryDevicePrefsStorage()}
      rememberedSessionStorage={new MemoryRememberedSessionStorage()}
      biometricService={new MockBiometricService({ available: false })}
      appNavigationService={appNavigationService}
      pbkdf2Iterations={FAST_ITERATIONS}
      todayOverride={FIXED_TODAY}
      lookupBarcodeOverride={lookupBarcodeOverride}
    >
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>
    </AppProvider>,
  );
  return { ...result, storage };
}

async function createUser(
  user: ReturnType<typeof userEvent.setup>,
  username = 'Luca',
  password = 'password123',
) {
  await waitFor(() => {
    expect(screen.getByLabelText(/benutzername|username/i)).toBeInTheDocument();
  });
  await user.type(screen.getByLabelText(/benutzername|username/i), username);
  await user.type(screen.getByLabelText(/^passwort$|^password$/i), password);
  await user.type(
    screen.getByLabelText(/passwort bestätigen|confirm password/i),
    password,
  );
  await user.click(screen.getByRole('button', { name: /profil erstellen|create profile/i }));

  await waitFor(() => {
    expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
  });
}

async function addManualPortion(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  amountGrams: string,
  caloriesPer100g: string,
) {
  await user.click(screen.getByRole('button', { name: /manuell hinzufügen|add manually/i }));
  await user.type(screen.getByLabelText(/lebensmittelname|food name/i), name);

  const amountInput = screen.getByLabelText(/menge \(in gramm\)|amount \(grams\)/i);
  await user.clear(amountInput);
  await user.type(amountInput, amountGrams);

  const calsInput = screen.getByLabelText(/kalorien \(kcal\)|calories \(kcal\)/i);
  await user.clear(calsInput);
  await user.type(calsInput, caloriesPer100g);

  await user.click(screen.getByRole('button', { name: /übernehmen|apply/i }));
  await waitFor(() => {
    expect(screen.getByText(name)).toBeInTheDocument();
  });
}

describe('Favourite Meals end-to-end flows', () => {
  it('saves a meal as a favourite with name prompt, detects identical duplicates, and asks to overwrite when items differ', async () => {
    const user = userEvent.setup();
    const { storage } = renderApp();
    await createUser(user);

    // Create a daily meal with 1 food item
    await user.click(screen.getByRole('button', { name: /mahlzeit hinzufügen|add a meal/i }));
    await user.type(screen.getByLabelText(/name der mahlzeit|meal name/i), 'Power Porridge');
    await addManualPortion(user, 'Haferflocken', '100', '360');

    // Click Save as favourite -> prompt opens prefilled with meal name
    await user.click(screen.getByRole('button', { name: /als favorit speichern|save as favourite/i }));
    const favNameInput = screen.getByLabelText(/name des favoriten|favourite name/i);
    expect(favNameInput).toHaveValue('Power Porridge');

    await user.click(screen.getByRole('button', { name: /^speichern$|^save$/i }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
    expect(screen.getByText(/als favorit gespeichert|saved .* as a favourite/i)).toBeInTheDocument();

    // Verify encrypted storage does not leak the favourite name in plaintext
    const raw = JSON.stringify(await storage.listProfiles());
    expect(raw).not.toContain('Power Porridge');

    // Saving the exact same meal under the same name -> shows informational notice only
    await user.click(screen.getByRole('button', { name: /als favorit speichern|save as favourite/i }));
    await user.click(screen.getByRole('button', { name: /^speichern$|^save$/i }));
    expect(
      screen.getByText(/denselben lebensmitteln und portionen existiert bereits|same food items and portions already exists/i),
    ).toBeInTheDocument();
    // Save button is hidden in identical-exists state; close dialog
    await user.click(screen.getByText(/^schließen$|^close$/i));

    // Add a second food item, then save under the same name -> overwrite confirmation appears
    await addManualPortion(user, 'Blaubeeren', '50', '60');
    await user.click(screen.getByRole('button', { name: /als favorit speichern|save as favourite/i }));
    await user.click(screen.getByRole('button', { name: /^speichern$|^save$/i }));

    expect(screen.getByText(/favorit überschreiben\?|overwrite favourite\?/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /überschreiben|overwrite/i }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // Return to daily page via Back (no Done button on AddMealPage), open Favourites page, and confirm there is still 1 favourite with updated kcal (360 + 30 = 390)
    expect(screen.queryByRole('button', { name: /^fertig$|^done$/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /zurück|back/i }));
    await user.click(
      await screen.findByRole('button', { name: /favoriten öffnen|open favourites/i }),
    );
    const favList = screen.getByTestId('favorites-list');
    expect(within(favList).getAllByRole('listitem')).toHaveLength(1);
    expect(within(favList).getByText('Power Porridge')).toBeInTheDocument();
    expect(within(favList).getByText('390 kcal')).toBeInTheDocument();
  });

  it('allows multi-adding favourites via the picker + button without closing, shows outlined star until edited, and keeps copies independent', async () => {
    const user = userEvent.setup();
    renderApp();
    await createUser(user);

    // Create two favourites from scratch via the dedicated Favourites page
    await user.click(screen.getByRole('button', { name: /favoriten öffnen|open favourites/i }));

    // Favourite 1: Frühstücks-Bowl (400 kcal) — Back saves with no Done button in favourite editor
    await user.click(screen.getAllByRole('button', { name: /neuer favorit|new favourite/i })[0]);
    expect(screen.queryByRole('button', { name: /^fertig$|^done$/i })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText(/name des favoriten|favourite name/i), 'Frühstücks-Bowl');
    await addManualPortion(user, 'Joghurt', '200', '100'); // 200 kcal
    await addManualPortion(user, 'Granola', '50', '400'); // 200 kcal
    await user.click(screen.getByRole('button', { name: /zurück|back/i }));
    await waitFor(() => {
      expect(screen.getByText('Frühstücks-Bowl')).toBeInTheDocument();
    });

    // Favourite 2: Protein-Shake (150 kcal)
    await user.click(screen.getByRole('button', { name: /neuer favorit|new favourite/i }));
    await user.type(screen.getByLabelText(/name des favoriten|favourite name/i), 'Protein-Shake');
    await addManualPortion(user, 'Whey', '40', '375'); // 150 kcal
    await user.click(screen.getByRole('button', { name: /zurück|back/i }));
    await waitFor(() => {
      expect(screen.getByText('Protein-Shake')).toBeInTheDocument();
    });

    // Return to daily tracking page
    await user.click(screen.getByRole('button', { name: /zurück|back/i }));
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toHaveTextContent('0');
    });

    // Open multi-add Favourite Picker and add BOTH favourites (and Protein-Shake twice!) without closing
    await user.click(screen.getByRole('button', { name: /aus favoriten hinzufügen|add from favourites/i }));
    expect(screen.getByTestId('favorite-picker-modal')).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: /frühstücks-bowl zum tag hinzufügen|add favourite frühstücks-bowl/i }),
    );
    // Picker remains open!
    expect(screen.getByTestId('favorite-picker-modal')).toBeInTheDocument();

    const addShakeBtn = screen.getByRole('button', {
      name: /protein-shake zum tag hinzufügen|add favourite protein-shake/i,
    });
    await user.click(addShakeBtn);
    await user.click(addShakeBtn);
    expect(screen.getByText('×2')).toBeInTheDocument();

    // Close picker
    await user.click(screen.getByRole('button', { name: /fertig|done/i }));
    await waitFor(() => {
      expect(screen.queryByTestId('favorite-picker-modal')).not.toBeInTheDocument();
    });

    // Total daily calories: 400 + 150 + 150 = 700 kcal, and all 3 imported meals show outlined star
    expect(screen.getByTestId('daily-calories-consumed')).toHaveTextContent('700');
    const mealList = screen.getByTestId('meal-list');
    const mealItems = within(mealList).getAllByRole('listitem');
    expect(mealItems).toHaveLength(3);
    expect(
      within(mealList).getAllByLabelText(/aus favorit hinzugefügt|added from favourite/i),
    ).toHaveLength(3);

    // 1. Merely viewing Frühstücks-Bowl and pressing Back keeps the outlined star!
    await user.click(within(mealItems[0]).getByText('Frühstücks-Bowl'));
    await user.click(screen.getByRole('button', { name: /zurück|back/i }));
    await waitFor(() => {
      expect(screen.getByTestId('meal-list')).toBeInTheDocument();
    });
    expect(
      within(screen.getByTestId('meal-list')).getAllByLabelText(
        /aus favorit hinzugefügt|added from favourite/i,
      ),
    ).toHaveLength(3);

    // 2. Editing a portion inside Frühstücks-Bowl removes its outlined star AND leaves the favourite untouched
    await user.click(within(screen.getByTestId('meal-list')).getByText('Frühstücks-Bowl'));
    await user.click(screen.getByText('Joghurt'));
    const amountInput = screen.getByLabelText(/menge \(in gramm\)|amount \(grams\)/i);
    await user.clear(amountInput);
    await user.type(amountInput, '300'); // +100 kcal -> 500 kcal total for this day's meal
    await user.click(screen.getByRole('button', { name: /übernehmen|apply/i }));
    await screen.findByText('Joghurt');
    await user.click(screen.getByRole('button', { name: /zurück|back/i }));

    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toHaveTextContent('800');
    });
    // Only the 2 untouched Protein-Shake meals still have the outlined star
    expect(
      within(screen.getByTestId('meal-list')).getAllByLabelText(
        /aus favorit hinzugefügt|added from favourite/i,
      ),
    ).toHaveLength(2);

    // 3. Renaming one of the Protein-Shake meals also removes its outlined star
    const shakeEntries = within(screen.getByTestId('meal-list')).getAllByText('Protein-Shake');
    await user.click(shakeEntries[0]);
    const nameInput = screen.getByLabelText(/name der mahlzeit|meal name/i);
    await user.clear(nameInput);
    await user.type(nameInput, 'Post-Workout Shake');
    await user.click(screen.getByRole('button', { name: /zurück|back/i }));

    await waitFor(() => {
      expect(screen.getByText('Post-Workout Shake')).toBeInTheDocument();
    });
    expect(
      within(screen.getByTestId('meal-list')).getAllByLabelText(
        /aus favorit hinzugefügt|added from favourite/i,
      ),
    ).toHaveLength(1);

    // 4. Deleting a portion via the AddMealPage trashbin on the last untouched favourite also clears its outlined star
    await user.click(within(screen.getByTestId('meal-list')).getByText('Protein-Shake'));
    await user.click(screen.getByRole('button', { name: /lebensmittel whey löschen|delete food item whey/i }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^löschen$|^delete$/i }));
    await waitFor(() => {
      expect(screen.queryByText('Whey')).not.toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /zurück|back/i }));
    const updatedMealList = await screen.findByTestId('meal-list');
    expect(
      within(updatedMealList).queryByLabelText(
        /aus favorit hinzugefügt|added from favourite/i,
      ),
    ).not.toBeInTheDocument();

    // Verify original favourite "Frühstücks-Bowl" is still 400 kcal (independent copy!)
    await user.click(screen.getByRole('button', { name: /favoriten öffnen|open favourites/i }));
    const favRow = within(screen.getByTestId('favorites-list'))
      .getByText('Frühstücks-Bowl')
      .closest('li')!;
    expect(within(favRow).getByText('400 kcal')).toBeInTheDocument();
  });

  it('supports editing, searching, and deleting favourites on the Favourites page without affecting past daily logs', async () => {
    const user = userEvent.setup();
    const mockLookup = vi.fn().mockResolvedValue({
      barcode: '4008400404127',
      name: 'Bio Müsli',
      brand: 'Alnatura',
      nutrientsPer100g: { calories: 350, carbs: 60, proteins: 10, fats: 6 },
      source: 'openfoodfacts-de',
    } satisfies FoodLookupResult);

    renderApp({ lookupBarcodeOverride: mockLookup });
    await createUser(user);

    // Create a favourite using barcode scan on /favorites
    await user.click(screen.getByRole('button', { name: /favoriten öffnen|open favourites/i }));
    await user.click(screen.getAllByRole('button', { name: /neuer favorit|new favourite/i })[0]);
    await user.type(screen.getByLabelText(/name des favoriten|favourite name/i), 'Müsli Mix');

    await user.click(screen.getByRole('button', { name: /barcode scannen|scan barcode/i }));
    await user.type(
      screen.getByLabelText(/oder barcode manuell eingeben|enter barcode manually/i),
      '4008400404127',
    );
    await user.click(screen.getByRole('button', { name: /^suchen$|^find$/i }));
    await waitFor(() => {
      expect(screen.getByLabelText(/lebensmittelname|food name/i)).toHaveValue('Bio Müsli');
    });
    await user.click(screen.getByRole('button', { name: /übernehmen|apply/i }));
    await screen.findByText('Bio Müsli');
    await user.click(screen.getByRole('button', { name: /zurück|back/i }));

    await waitFor(() => {
      expect(screen.getByText('Müsli Mix')).toBeInTheDocument();
    });

    // Log it to today
    await user.click(screen.getByRole('button', { name: /zurück|back/i }));
    await user.click(screen.getByRole('button', { name: /aus favoriten hinzufügen|add from favourites/i }));
    await user.click(
      screen.getByRole('button', { name: /müsli mix zum tag hinzufügen|add favourite müsli mix/i }),
    );
    await user.click(screen.getByRole('button', { name: /fertig|done/i }));
    expect(screen.getByTestId('daily-calories-consumed')).toHaveTextContent('350');

    // Edit the favourite (rename + change portion to 200g -> 700 kcal)
    await user.click(screen.getByRole('button', { name: /favoriten öffnen|open favourites/i }));
    await user.click(within(screen.getByTestId('favorites-list')).getByText('Müsli Mix'));
    const favInput = screen.getByLabelText(/name des favoriten|favourite name/i);
    await user.clear(favInput);
    await user.type(favInput, 'Großer Müsli Mix');
    await user.click(screen.getByText('Bio Müsli'));
    const amt = screen.getByLabelText(/menge \(in gramm\)|amount \(grams\)/i);
    await user.clear(amt);
    await user.type(amt, '200');
    await user.click(screen.getByRole('button', { name: /übernehmen|apply/i }));
    await screen.findByText('Bio Müsli');
    await user.click(screen.getByRole('button', { name: /zurück|back/i }));

    await waitFor(() => {
      expect(screen.getByText('Großer Müsli Mix')).toBeInTheDocument();
    });
    expect(screen.getByText('700 kcal')).toBeInTheDocument();

    // Delete favourite with confirmation
    await user.click(
      screen.getByRole('button', { name: /favorit großer müsli mix löschen|delete favourite großer müsli mix/i }),
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^löschen$|^delete$/i }));
    await waitFor(() => {
      expect(screen.queryByText('Großer Müsli Mix')).not.toBeInTheDocument();
    });

    // Return to daily page: already-logged meal is untouched (350 kcal, named "Müsli Mix")
    await user.click(screen.getByRole('button', { name: /zurück|back/i }));
    expect(screen.getByTestId('daily-calories-consumed')).toHaveTextContent('350');
    expect(screen.getByText('Müsli Mix')).toBeInTheDocument();
  });

  it('unwinds FavouritePickerModal and FavoritesPage cleanly on Android hardware Back', async () => {
    const user = userEvent.setup();
    const appNavigationService = new MockAppNavigationService();
    renderApp({ appNavigationService });
    await createUser(user);

    // Open picker -> hardware Back closes modal without exiting app
    await user.click(screen.getByRole('button', { name: /aus favoriten hinzufügen|add from favourites/i }));
    expect(screen.getByTestId('favorite-picker-modal')).toBeInTheDocument();
    act(() => {
      appNavigationService.triggerBack();
    });
    await waitFor(() => {
      expect(screen.queryByTestId('favorite-picker-modal')).not.toBeInTheDocument();
    });
    expect(appNavigationService.exitCount).toBe(0);

    // Navigate to /favorites -> hardware Back returns to daily page
    await user.click(screen.getByRole('button', { name: /favoriten öffnen|open favourites/i }));
    expect(screen.getByRole('heading', { name: /favoriten|favourites/i })).toBeInTheDocument();
    act(() => {
      appNavigationService.triggerBack();
    });
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
    });
    expect(appNavigationService.exitCount).toBe(0);
  });
});
