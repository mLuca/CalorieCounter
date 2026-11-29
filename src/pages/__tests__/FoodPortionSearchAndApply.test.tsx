import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '../../i18n';
import { AppRoutes } from '../../App';
import { AppProvider } from '../../context/AppContext';
import { MockAppNavigationService } from '../../services/appNavigationService';
import { MockBiometricService } from '../../services/biometricService';
import {
  FoodLookupNetworkError,
  FoodLookupServiceUnavailableError,
  FoodLookupTimeoutError,
  type FoodLookupResult,
} from '../../services/foodFinder';
import {
  MemoryDevicePrefsStorage,
  MemoryRememberedSessionStorage,
} from '../../services/sessionStorage';
import { MemoryStorageAdapter } from '../../services/storage/StorageAdapter';

const FIXED_TODAY = new Date(2026, 10, 29);
const FAST_ITERATIONS = 1_000;

function mountAndroidApp(
  searchFoodsOverride?: (query: string) => Promise<FoodLookupResult[]>,
  lookupBarcodeOverride?: (barcode: string) => Promise<FoodLookupResult>,
) {
  const appNavigationService = new MockAppNavigationService();
  const rendered = render(
    <AppProvider
      storageAdapter={new MemoryStorageAdapter()}
      devicePrefsStorage={new MemoryDevicePrefsStorage()}
      rememberedSessionStorage={new MemoryRememberedSessionStorage()}
      biometricService={new MockBiometricService({ available: false })}
      appNavigationService={appNavigationService}
      searchFoodsOverride={searchFoodsOverride}
      lookupBarcodeOverride={lookupBarcodeOverride}
      pbkdf2Iterations={FAST_ITERATIONS}
      todayOverride={FIXED_TODAY}
    >
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>
    </AppProvider>,
  );
  return { ...rendered, appNavigationService };
}

async function createAccount(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => {
    expect(screen.getByLabelText(/benutzername|username/i)).toBeInTheDocument();
  });
  await user.type(screen.getByLabelText(/benutzername|username/i), 'Max');
  await user.type(screen.getByLabelText(/^passwort$|^password$/i), 'pass1234');
  await user.type(
    screen.getByLabelText(/passwort bestätigen|confirm password/i),
    'pass1234',
  );
  await user.click(screen.getByRole('button', { name: /profil erstellen|create profile/i }));

  await waitFor(() => {
    expect(screen.getByTestId('daily-calories-consumed')).toBeInTheDocument();
  });
}

describe('FoodPortionPage database search overlay, explicit Apply save, and name validation', () => {
  it('searches the database using typed food name, shows "Name (Brand)" overlay, preserves state on Back, and fills data on item selection', async () => {
    const user = userEvent.setup();
    const searchMock = vi.fn<(q: string) => Promise<FoodLookupResult[]>>().mockResolvedValue([
      {
        barcode: '4008400404127',
        name: 'Kernige Haferflocken',
        brand: 'Kölln',
        servingSize: '40 g',
        nutrientsPer100g: { calories: 370, carbs: 59, proteins: 13.5, fats: 7 },
        nutrientsPerPortion: { calories: 148, carbs: 23.6, proteins: 5.4, fats: 2.8 },
        source: 'openfoodfacts-de',
      },
      {
        barcode: '4001234567890',
        name: 'Haferflocken Fein',
        nutrientsPer100g: { calories: 365, carbs: 58, proteins: 13, fats: 6.5 },
        source: 'openfoodfacts-de',
      },
    ]);

    const { appNavigationService } = mountAndroidApp(searchMock);
    await createAccount(user);

    await user.click(screen.getByRole('button', { name: /mahlzeit hinzufügen|add a meal/i }));
    await user.click(screen.getByRole('button', { name: /manuell hinzufügen|add manually/i }));

    // Enter a query and custom calories before opening the search overlay
    const nameInput = screen.getByLabelText(/lebensmittelname|food name/i);
    await user.type(nameInput, 'Kölln Haferflocken');
    const calInput = screen.getByLabelText(/kalorien|calories/i);
    await user.clear(calInput);
    await user.type(calInput, '250');

    // Click search button beside food name input
    await user.click(screen.getByRole('button', { name: /in datenbank suchen|search database/i }));
    expect(searchMock).toHaveBeenCalledWith('Kölln Haferflocken');

    // Overlay displays scrollable list with "Food Name (Brand)" and locks background scroll
    const overlay = await screen.findByTestId('food-search-overlay');
    expect(within(overlay).getByText('Kernige Haferflocken (Kölln)')).toBeInTheDocument();
    expect(within(overlay).getByText('Haferflocken Fein')).toBeInTheDocument();
    expect(document.body.style.overflow).toBe('hidden');
    expect(screen.getByTestId('food-search-scroll-container').className).toContain(
      'overscroll-contain',
    );

    // Pressing device Back closes overlay, unlocks background scroll, and preserves exact state
    act(() => {
      appNavigationService.triggerBack();
    });
    await waitFor(() => {
      expect(screen.queryByTestId('food-search-overlay')).not.toBeInTheDocument();
    });
    expect(document.body.style.overflow).toBe('');
    expect(nameInput).toHaveValue('Kölln Haferflocken');
    expect(calInput).toHaveValue(250);
    expect(appNavigationService.exitCount).toBe(0);

    // Search again and select "Kernige Haferflocken (Kölln)" -> fills page & preselects Portion
    await user.click(screen.getByRole('button', { name: /in datenbank suchen|search database/i }));
    const overlay2 = await screen.findByTestId('food-search-overlay');
    await user.click(within(overlay2).getByText('Kernige Haferflocken (Kölln)'));

    await waitFor(() => {
      expect(screen.queryByTestId('food-search-overlay')).not.toBeInTheDocument();
    });
    expect(nameInput).toHaveValue('Kernige Haferflocken');
    expect(screen.getByRole('radio', { name: 'Portion' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText(/kalorien|calories/i)).toHaveValue(148);

    // Press Apply to save into meal
    await user.click(screen.getByRole('button', { name: /übernehmen|apply/i }));
    await waitFor(() => {
      expect(screen.getByText('Kernige Haferflocken')).toBeInTheDocument();
    });
  });

  it('only saves when Apply is pressed, creates no meal when entered via + without a name, and highlights empty name error when editing an existing item', async () => {
    const user = userEvent.setup();
    mountAndroidApp();
    await createAccount(user);

    // 1. Enter via '+' on a new meal, enter nothing -> Apply is disabled, leaving creates NO meal
    await user.click(screen.getByRole('button', { name: /mahlzeit hinzufügen|add a meal/i }));
    await user.click(screen.getByRole('button', { name: /manuell hinzufügen|add manually/i }));

    const applyBtnNew = screen.getByRole('button', { name: /übernehmen|apply/i });
    expect(applyBtnNew).toBeDisabled();
    // Fresh '+' entry should NOT show red error styling before any existing name was deleted
    expect(screen.getByLabelText(/lebensmittelname|food name/i)).toHaveAttribute(
      'aria-invalid',
      'false',
    );

    // Back to add-meal, then Done/Back to daily-tracking -> NO meal created!
    await user.click(screen.getByRole('button', { name: /zurück|back/i }));
    await user.click(screen.getByRole('button', { name: /fertig|done/i }));
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toHaveTextContent('0');
    });
    expect(screen.queryByTestId('meal-list')).not.toBeInTheDocument();

    // 2. Create a real food item via Apply, then reopen it for editing
    await user.click(screen.getByRole('button', { name: /mahlzeit hinzufügen|add a meal/i }));
    await user.type(screen.getByLabelText(/name der mahlzeit|meal name/i), 'Frühstück');
    await user.click(screen.getByRole('button', { name: /manuell hinzufügen|add manually/i }));
    await user.type(screen.getByLabelText(/lebensmittelname|food name/i), 'Joghurt');
    const cals = screen.getByLabelText(/kalorien|calories/i);
    await user.clear(cals);
    await user.type(cals, '120');
    await user.click(screen.getByRole('button', { name: /übernehmen|apply/i }));

    await waitFor(() => {
      expect(screen.getByText('Joghurt')).toBeInTheDocument();
    });

    // 3. Reopen existing item, change calories, and exit WITHOUT clicking Apply -> change NOT saved
    await user.click(screen.getByText('Joghurt'));
    const calsEdit = screen.getByLabelText(/kalorien|calories/i);
    await user.clear(calsEdit);
    await user.type(calsEdit, '999');
    await user.click(screen.getByRole('button', { name: /zurück|back/i }));
    await waitFor(() => {
      expect(screen.getByTestId('meal-total-calories')).toHaveTextContent('120 kcal');
    });

    // 4. Reopen existing item and delete the food name -> red border, red placeholder, Apply disabled!
    await user.click(screen.getByText('Joghurt'));
    const nameEdit = screen.getByLabelText(/lebensmittelname|food name/i);
    await user.clear(nameEdit);

    expect(nameEdit).toHaveAttribute('aria-invalid', 'true');
    expect(nameEdit).toHaveAttribute('placeholder', 'Name ist erforderlich');
    expect(nameEdit.className).toContain('border-rose-500');
    expect(nameEdit.className).toContain('placeholder:text-rose-500');

    const applyBtnEdit = screen.getByRole('button', { name: /übernehmen|apply/i });
    expect(applyBtnEdit).toBeDisabled();
    expect(applyBtnEdit).toHaveAttribute('aria-disabled', 'true');

    // Typing a name clears the error and re-enables Apply
    await user.type(nameEdit, 'Naturjoghurt');
    expect(nameEdit).toHaveAttribute('aria-invalid', 'false');
    expect(applyBtnEdit).toBeEnabled();
    await user.click(applyBtnEdit);

    await waitFor(() => {
      expect(screen.getByText('Naturjoghurt')).toBeInTheDocument();
    });
  });

  it('fetches full product nutrients via lookupBarcode when selecting a lightweight Search-a-licious hit and shows specific server/timeout/offline errors', async () => {
    const user = userEvent.setup();
    const searchMock = vi
      .fn<(q: string) => Promise<FoodLookupResult[]>>()
      .mockRejectedValueOnce(new FoodLookupServiceUnavailableError(503))
      .mockRejectedValueOnce(new FoodLookupTimeoutError())
      .mockRejectedValueOnce(new FoodLookupNetworkError('offline', true))
      .mockResolvedValueOnce([
        {
          barcode: '4000540050301',
          name: 'Echte Kölln Kernige Vollkorn-Haferflocken',
          brand: 'Kölln',
          nutrientsPer100g: { calories: 0, carbs: 0, proteins: 0, fats: 0 },
          nutrientsLoaded: false,
          source: 'openfoodfacts-de',
        },
      ]);

    const lookupMock = vi.fn<(b: string) => Promise<FoodLookupResult>>().mockResolvedValue({
      barcode: '4000540050301',
      name: 'Echte Kölln Kernige Vollkorn-Haferflocken',
      brand: 'Kölln',
      servingSize: '40 g',
      nutrientsPer100g: { calories: 372, carbs: 58.7, proteins: 13.5, fats: 7 },
      nutrientsPerPortion: { calories: 148.8, carbs: 23.5, proteins: 5.4, fats: 2.8 },
      source: 'openfoodfacts-de',
    });

    mountAndroidApp(searchMock, lookupMock);
    await createAccount(user);

    await user.click(screen.getByRole('button', { name: /mahlzeit hinzufügen|add a meal/i }));
    await user.click(screen.getByRole('button', { name: /manuell hinzufügen|add manually/i }));

    const nameInput = screen.getByLabelText(/lebensmittelname|food name/i);
    await user.type(nameInput, 'Kölln Haferflocken');
    const searchBtn = screen.getByRole('button', { name: /in datenbank suchen|search database/i });

    // 1. HTTP 503 error shows specific server-unavailable message with status 503
    await user.click(searchBtn);
    expect(await screen.findByRole('alert')).toHaveTextContent(/HTTP 503/);
    await user.click(screen.getByRole('button', { name: /schließen|close/i }));

    // 2. Timeout error shows timeout message (not offline message)
    await user.click(searchBtn);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Zeitüberschreitung|timed out/i);
    await user.click(screen.getByRole('button', { name: /schließen|close/i }));

    // 3. Offline error explicitly mentions no internet connection
    await user.click(searchBtn);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Keine Internetverbindung|No internet connection/i,
    );
    await user.click(screen.getByRole('button', { name: /schließen|close/i }));

    // 4. Lightweight Search-a-licious hit omits bogus "0 kcal / 100 g" and loads full nutrients on click
    await user.click(searchBtn);
    const overlay = await screen.findByTestId('food-search-overlay');
    expect(
      within(overlay).getByText('Echte Kölln Kernige Vollkorn-Haferflocken (Kölln)'),
    ).toBeInTheDocument();
    expect(within(overlay).queryByText(/0 kcal \/ 100 g/)).not.toBeInTheDocument();

    await user.click(within(overlay).getByText('Echte Kölln Kernige Vollkorn-Haferflocken (Kölln)'));
    await waitFor(() => {
      expect(screen.queryByTestId('food-search-overlay')).not.toBeInTheDocument();
    });
    expect(lookupMock).toHaveBeenCalledWith('4000540050301');
    expect(screen.getByRole('radio', { name: 'Portion' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText(/kalorien|calories/i)).toHaveValue(148.8);
  });
});
