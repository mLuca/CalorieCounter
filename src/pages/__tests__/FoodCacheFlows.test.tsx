import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '../../i18n';
import { AppRoutes } from '../../App';
import { AppProvider } from '../../context/AppContext';
import { FoodLookupNetworkError, type FoodLookupResult } from '../../services/foodFinder';
import {
  MemoryDevicePrefsStorage,
  MemoryRememberedSessionStorage,
} from '../../services/sessionStorage';
import { MemoryStorageAdapter } from '../../services/storage/StorageAdapter';

const FIXED_TODAY = new Date(2026, 10, 29);
const FAST_ITERATIONS = 1_000;

function mountApp(lookupBarcodeOverride?: (barcode: string) => Promise<FoodLookupResult>) {
  return render(
    <AppProvider
      storageAdapter={new MemoryStorageAdapter()}
      devicePrefsStorage={new MemoryDevicePrefsStorage()}
      rememberedSessionStorage={new MemoryRememberedSessionStorage()}
      lookupBarcodeOverride={lookupBarcodeOverride}
      pbkdf2Iterations={FAST_ITERATIONS}
      todayOverride={FIXED_TODAY}
    >
      <MemoryRouter initialEntries={['/']}>
        <AppRoutes />
      </MemoryRouter>
    </AppProvider>,
  );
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

describe('Food cache & autocomplete dropdown on food-portion-page', () => {
  it('caches manually created foods, finds them via substring search, fills last values, and overwrites cache when nutrients are edited', async () => {
    const user = userEvent.setup();
    mountApp();
    await createAccount(user);

    // 1. Add Meal 1 with manually created food "Bio Haferflocken"
    await user.click(screen.getByRole('button', { name: /mahlzeit hinzufügen|add a meal/i }));
    await user.click(screen.getByRole('button', { name: /manuell hinzufügen|add manually/i }));

    await user.type(screen.getByLabelText(/lebensmittelname|food name/i), 'Bio Haferflocken');
    const calInput = screen.getByLabelText(/kalorien|calories/i);
    await user.clear(calInput);
    await user.type(calInput, '360');
    const carbInput = screen.getByLabelText(/kohlenhydrate|carbs/i);
    await user.clear(carbInput);
    await user.type(carbInput, '60');
    const protInput = screen.getByLabelText(/proteine|proteins/i);
    await user.clear(protInput);
    await user.type(protInput, '14');
    const fatInput = screen.getByLabelText(/fette|fats/i);
    await user.clear(fatInput);
    await user.type(fatInput, '7');

    // Save via Apply button back to add-meal-page
    await user.click(screen.getByRole('button', { name: /übernehmen|apply/i }));
    await waitFor(() => {
      expect(screen.getByText('Bio Haferflocken')).toBeInTheDocument();
    });

    // 2. Open a new empty food-portion-page and type a middle substring "flocken"
    await user.click(screen.getByRole('button', { name: /manuell hinzufügen|add manually/i }));
    const nameInput = screen.getByLabelText(/lebensmittelname|food name/i);
    await user.type(nameInput, 'flocken');

    // Dropdown should show "Bio Haferflocken" (substring match, not only starts-with!)
    const dropdown = await screen.findByRole('listbox');
    expect(within(dropdown).getByText('Bio Haferflocken')).toBeInTheDocument();

    // Selecting it fills name and last-inputted nutrient values automatically
    await user.click(within(dropdown).getByText('Bio Haferflocken'));
    expect(nameInput).toHaveValue('Bio Haferflocken');
    expect(screen.getByLabelText(/kalorien|calories/i)).toHaveValue(360);
    expect(screen.getByLabelText(/kohlenhydrate|carbs/i)).toHaveValue(60);
    expect(screen.getByLabelText(/proteine|proteins/i)).toHaveValue(14);
    expect(screen.getByLabelText(/fette|fats/i)).toHaveValue(7);

    // 3. Edit nutrient values of this manually inputted food -> should overwrite the cache!
    const calInput2 = screen.getByLabelText(/kalorien|calories/i);
    await user.clear(calInput2);
    await user.type(calInput2, '390');
    const protInput2 = screen.getByLabelText(/proteine|proteins/i);
    await user.clear(protInput2);
    await user.type(protInput2, '16');

    await user.click(screen.getByRole('button', { name: /übernehmen|apply/i }));
    await waitFor(() => {
      expect(screen.getAllByText('Bio Haferflocken')).toHaveLength(2);
    });

    // 4. Open another new portion, search "hafer" -> selecting it now uses the OVERWRITTEN values (390 kcal, 16g protein)!
    await user.click(screen.getByRole('button', { name: /manuell hinzufügen|add manually/i }));
    await user.type(screen.getByLabelText(/lebensmittelname|food name/i), 'hafer');
    const dropdown2 = await screen.findByRole('listbox');
    await user.click(within(dropdown2).getByText('Bio Haferflocken'));

    expect(screen.getByLabelText(/kalorien|calories/i)).toHaveValue(390);
    expect(screen.getByLabelText(/proteine|proteins/i)).toHaveValue(16);
  });

  it('re-queries the open database when selecting a barcode-cached item and falls back to cached nutrients if offline', async () => {
    const user = userEvent.setup();
    const lookupMock = vi
      .fn<(barcode: string) => Promise<FoodLookupResult>>()
      // 1st scan: original nutrient values
      .mockResolvedValueOnce({
        barcode: '4008400404127',
        name: 'Alpen Vollmilch',
        brand: 'Alpen',
        nutrientsPer100g: { calories: 64, carbs: 4.8, proteins: 3.3, fats: 3.5 },
        source: 'openfoodfacts-de',
      })
      // 2nd lookup (on dropdown select): updated nutrient values from DB!
      .mockResolvedValueOnce({
        barcode: '4008400404127',
        name: 'Alpen Vollmilch',
        brand: 'Alpen',
        nutrientsPer100g: { calories: 68, carbs: 5.0, proteins: 3.6, fats: 3.8 },
        source: 'openfoodfacts-de',
      })
      // 3rd lookup (offline simulation): network error -> falls back to cached values
      .mockRejectedValueOnce(new FoodLookupNetworkError());

    mountApp(lookupMock);
    await createAccount(user);

    // 1. Scan barcode & save portion into meal -> caches item with source='barcode'
    await user.click(screen.getByRole('button', { name: /mahlzeit hinzufügen|add a meal/i }));
    await user.click(screen.getByRole('button', { name: /barcode scannen|scan barcode/i }));
    await user.type(
      screen.getByLabelText(/oder barcode manuell eingeben|or enter barcode manually/i),
      '4008400404127',
    );
    await user.click(screen.getByRole('button', { name: /suchen|find/i }));

    await waitFor(() => {
      expect(screen.getByLabelText(/lebensmittelname|food name/i)).toHaveValue('Alpen Vollmilch');
    });
    expect(screen.getByLabelText(/kalorien|calories/i)).toHaveValue(64);

    // Save via Apply back to add-meal-page
    await user.click(screen.getByRole('button', { name: /übernehmen|apply/i }));
    await waitFor(() => {
      expect(screen.getByText('Alpen Vollmilch')).toBeInTheDocument();
    });

    // 2. Open new empty portion, type substring "milch", select "Alpen Vollmilch"
    await user.click(screen.getByRole('button', { name: /manuell hinzufügen|add manually/i }));
    await user.type(screen.getByLabelText(/lebensmittelname|food name/i), 'milch');
    const dropdown = await screen.findByRole('listbox');
    await user.click(within(dropdown).getByText('Alpen Vollmilch'));

    // Should have re-queried Open Food Facts and filled the FRESH updated values (68 kcal, 3.6g protein)!
    await waitFor(() => {
      expect(screen.getByLabelText(/kalorien|calories/i)).toHaveValue(68);
    });
    expect(screen.getByLabelText(/proteine|proteins/i)).toHaveValue(3.6);
    expect(lookupMock).toHaveBeenCalledTimes(2);
    expect(lookupMock).toHaveBeenNthCalledWith(2, '4008400404127');

    // Save updated barcode values into cache via Apply
    await user.click(screen.getByRole('button', { name: /übernehmen|apply/i }));
    await waitFor(() => {
      expect(screen.getAllByText('Alpen Vollmilch')).toHaveLength(2);
    });

    // 3. Open new portion when DB is offline -> re-query fails -> gracefully fills cached values (68 kcal)!
    await user.click(screen.getByRole('button', { name: /manuell hinzufügen|add manually/i }));
    await user.type(screen.getByLabelText(/lebensmittelname|food name/i), 'milch');
    const dropdownOffline = await screen.findByRole('listbox');
    await user.click(within(dropdownOffline).getByText('Alpen Vollmilch'));

    await waitFor(() => {
      expect(screen.getByLabelText(/kalorien|calories/i)).toHaveValue(68);
    });
    expect(lookupMock).toHaveBeenCalledTimes(3);
  });

  it('preselects Portion when barcode lookup returns portion data and deactivates Portion when unavailable', async () => {
    const user = userEvent.setup();
    const lookupMock = vi
      .fn<(barcode: string) => Promise<FoodLookupResult>>()
      .mockResolvedValueOnce({
        barcode: '4029679000123',
        name: 'Protein Riegel',
        brand: 'PowerBar',
        servingSize: '1 Riegel (45 g)',
        nutrientsPer100g: { calories: 400, carbs: 40, proteins: 30, fats: 12 },
        nutrientsPerPortion: { calories: 180, carbs: 18, proteins: 13.5, fats: 5.4 },
        source: 'openfoodfacts-de',
      })
      .mockResolvedValueOnce({
        barcode: '4001234567890',
        name: 'Naturreis',
        nutrientsPer100g: { calories: 350, carbs: 75, proteins: 7.5, fats: 2.2 },
        source: 'openfoodfacts-de',
      });

    mountApp(lookupMock);
    await createAccount(user);

    // 1. Scan product WITH portion info -> Portion is preselected & enabled with amount=1 and per-portion nutrients
    await user.click(screen.getByRole('button', { name: /mahlzeit hinzufügen|add a meal/i }));
    await user.click(screen.getByRole('button', { name: /barcode scannen|scan barcode/i }));
    await user.type(
      screen.getByLabelText(/oder barcode manuell eingeben|or enter barcode manually/i),
      '4029679000123',
    );
    await user.click(screen.getByRole('button', { name: /suchen|find/i }));

    await waitFor(() => {
      expect(screen.getByLabelText(/lebensmittelname|food name/i)).toHaveValue('Protein Riegel');
    });

    const portionRadio = screen.getByRole('radio', { name: 'Portion' });
    expect(portionRadio).toBeEnabled();
    expect(portionRadio).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText(/anzahl portionen|number of portions/i)).toHaveValue(1);
    expect(screen.getByLabelText(/kalorien|calories/i)).toHaveValue(180);
    expect(screen.getByTestId('serving-size-badge')).toHaveTextContent('1 Riegel (45 g)');

    // Switching to 100g restores exact per-100g database values (400 kcal)
    await user.click(screen.getByRole('radio', { name: '100 g' }));
    expect(screen.getByLabelText(/kalorien|calories/i)).toHaveValue(400);

    // Switching back to Portion restores exact per-portion database values (180 kcal)
    await user.click(portionRadio);
    expect(screen.getByLabelText(/kalorien|calories/i)).toHaveValue(180);

    await user.click(screen.getByRole('button', { name: /übernehmen|apply/i }));
    await waitFor(() => {
      expect(screen.getByText('Protein Riegel')).toBeInTheDocument();
    });

    // 2. Scan product WITHOUT portion info -> 100g is preselected and Portion button is deactivated
    await user.click(screen.getByRole('button', { name: /barcode scannen|scan barcode/i }));
    await user.type(
      screen.getByLabelText(/oder barcode manuell eingeben|or enter barcode manually/i),
      '4001234567890',
    );
    await user.click(screen.getByRole('button', { name: /suchen|find/i }));

    await waitFor(() => {
      expect(screen.getByLabelText(/lebensmittelname|food name/i)).toHaveValue('Naturreis');
    });

    const disabledPortionRadio = screen.getByRole('radio', { name: 'Portion' });
    expect(screen.getByRole('radio', { name: '100 g' })).toHaveAttribute('aria-checked', 'true');
    expect(disabledPortionRadio).toBeDisabled();
    expect(disabledPortionRadio).toHaveAttribute('aria-disabled', 'true');

    // Attempting to click disabled Portion does not change selection
    await user.click(disabledPortionRadio);
    expect(screen.getByRole('radio', { name: '100 g' })).toHaveAttribute('aria-checked', 'true');
    expect(disabledPortionRadio).toHaveAttribute('aria-checked', 'false');
  });
});
