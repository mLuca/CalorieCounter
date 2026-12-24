import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import '../../i18n';
import { AppRoutes } from '../../App';
import { AppProvider } from '../../context/AppContext';
import type { FoodLookupResult } from '../../services/foodFinder';
import { MemoryStorageAdapter } from '../../services/storage/StorageAdapter';

const FIXED_TODAY = new Date(2026, 10, 27); // Friday, 27.11.2026
const FAST_ITERATIONS = 1_000;

interface RenderTestAppOptions {
  storage?: MemoryStorageAdapter;
  initialEntries?: string[];
  lookupBarcodeOverride?: (barcode: string) => Promise<FoodLookupResult>;
}

function renderTestApp({
  storage = new MemoryStorageAdapter(),
  initialEntries = ['/'],
  lookupBarcodeOverride,
}: RenderTestAppOptions = {}) {
  const result = render(
    <AppProvider
      storageAdapter={storage}
      pbkdf2Iterations={FAST_ITERATIONS}
      todayOverride={FIXED_TODAY}
      lookupBarcodeOverride={lookupBarcodeOverride}
    >
      <MemoryRouter initialEntries={initialEntries}>
        <AppRoutes />
      </MemoryRouter>
    </AppProvider>,
  );
  return { ...result, storage };
}

async function createFirstUser(
  user: ReturnType<typeof userEvent.setup>,
  username = 'Max',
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

describe('CalorieCounter end-to-end feature flows', () => {
  it('welcomes a new user, sets up an encrypted profile, and opens today’s daily tracking page', async () => {
    const user = userEvent.setup();
    const { storage } = renderTestApp();

    await waitFor(() => {
      expect(screen.getByText('Willkommen bei CalorieCounter')).toBeInTheDocument();
    });

    await createFirstUser(user, 'Lena', 'supersecret');

    // Lands on today's daily-tracking-page with weekday & date, horizontal divider, disabled next-day arrow, and no top-bar switch-user button
    expect(screen.getByText('Freitag, 27.11.2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nächster Tag' })).toBeDisabled();
    expect(screen.getByTestId('daily-calories-consumed')).toHaveTextContent('0');
    expect(screen.getByTestId('daily-meals-divider')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Benutzer wechseln' })).not.toBeInTheDocument();

    // Verify encrypted storage has no plaintext username or password
    const raw = JSON.stringify(await storage.listProfiles());
    expect(raw).not.toContain('Lena');
    expect(raw).not.toContain('supersecret');
  });

  it('scans a barcode via food-finder, preconfigures food-portion-page, switches units, auto-saves on leave, and supports meal editing + deletion confirmation', async () => {
    const user = userEvent.setup();
    const mockLookup = vi.fn().mockResolvedValue({
      barcode: '4008400404127',
      name: 'Bio Haferflocken',
      brand: 'Kölln',
      nutrientsPer100g: { calories: 360, carbs: 60, proteins: 14, fats: 7 },
      source: 'openfoodfacts-de',
    } satisfies FoodLookupResult);

    renderTestApp({ lookupBarcodeOverride: mockLookup });
    await createFirstUser(user, 'Max', 'pass1234');

    // 1. Add a meal
    await user.click(screen.getByRole('button', { name: 'Mahlzeit hinzufügen' }));
    await user.type(screen.getByLabelText('Name der Mahlzeit'), 'Frühstück');

    // 2. Open barcode scanner -> submit barcode -> Open Food Facts preconfigures food-portion-page
    await user.click(screen.getByRole('button', { name: 'Barcode scannen' }));
    await user.type(screen.getByLabelText('Oder Barcode manuell eingeben'), '4008400404127');
    await user.click(screen.getByRole('button', { name: 'Suchen' }));

    await waitFor(() => {
      expect(screen.getByLabelText('Lebensmittelname')).toHaveValue('Bio Haferflocken');
    });
    expect(mockLookup).toHaveBeenCalledWith('4008400404127');

    // Unit 100g is preselected by default
    expect(screen.getByRole('radio', { name: '100 g' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByLabelText('Kalorien (kcal)')).toHaveValue(360);

    // Adjust amount to 150g -> 540 kcal
    const amountInput = screen.getByLabelText('Menge (in Gramm)');
    await user.clear(amountInput);
    await user.type(amountInput, '150');
    expect(screen.getByTestId('portion-computed-calories')).toHaveTextContent('540 kcal');

    // Save via Apply button back to add-meal-page
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));

    await waitFor(() => {
      expect(screen.getByText('Bio Haferflocken')).toBeInTheDocument();
    });
    expect(screen.getByTestId('meal-total-calories')).toHaveTextContent('540 kcal');

    // 3. Add a second manual portion using '+' icon, switch unit to 'Portion', enter recipe macros, save via Apply
    await user.click(screen.getByRole('button', { name: 'Manuell hinzufügen' }));
    await user.type(screen.getByLabelText('Lebensmittelname'), 'Honig');
    await user.click(screen.getByRole('radio', { name: 'Portion' }));
    expect(screen.getByRole('radio', { name: 'Portion' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByLabelText('Anzahl Portionen')).toHaveValue(1);
    const calInput = screen.getByLabelText('Kalorien (kcal)');
    await user.clear(calInput);
    await user.type(calInput, '60');
    await user.click(screen.getByRole('button', { name: 'Übernehmen' }));

    await waitFor(() => {
      expect(screen.getByText('Honig')).toBeInTheDocument();
    });
    expect(screen.getByTestId('meal-total-calories')).toHaveTextContent('600 kcal');

    // 4. Delete 'Honig' directly from add-meal-page via trashbin -> cancel preserves it, confirm removes it
    expect(screen.queryByRole('button', { name: /^fertig$|^done$/i })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Lebensmittel Honig löschen' }));
    const cancelPortionDialog = screen.getByRole('dialog');
    expect(within(cancelPortionDialog).getByText('Lebensmittel löschen?')).toBeInTheDocument();
    await user.click(within(cancelPortionDialog).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.getByText('Honig')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Lebensmittel Honig löschen' }));
    const portionDialog = screen.getByRole('dialog');
    await user.click(within(portionDialog).getByRole('button', { name: 'Löschen' }));

    await waitFor(() => {
      expect(screen.queryByText('Honig')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('meal-total-calories')).toHaveTextContent('540 kcal');

    // 5. Return to daily tracking page via Back (auto-saves without a Done button) -> meal appears with calories & macros
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    await waitFor(() => {
      expect(screen.getByTestId('daily-calories-consumed')).toHaveTextContent('540');
    });
    expect(screen.getByTestId('daily-carbs')).toHaveTextContent('90 g');
    expect(screen.getByTestId('daily-proteins')).toHaveTextContent('21 g');
    expect(screen.getByTestId('daily-fats')).toHaveTextContent('10.5 g');
    expect(screen.getByText('Frühstück')).toBeInTheDocument();

    // 6. Selecting existing meal reopens preconfigured add-meal-page with saved data
    await user.click(screen.getByText('Frühstück'));
    expect(screen.getByLabelText('Name der Mahlzeit')).toHaveValue('Frühstück');
    expect(screen.getByText('Bio Haferflocken')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Zurück' }));

    // 7. Trashbin on meal asks before deletion -> canceling preserves meal, confirming deletes it
    await user.click(
      await screen.findByRole('button', { name: 'Mahlzeit Frühstück löschen' }),
    );
    const cancelDialog = screen.getByRole('dialog');
    await user.click(within(cancelDialog).getByRole('button', { name: 'Abbrechen' }));
    expect(screen.getByText('Frühstück')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Mahlzeit Frühstück löschen' }));
    const confirmDialog = screen.getByRole('dialog');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Löschen' }));
    await waitFor(() => {
      expect(screen.queryByText('Frühstück')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('daily-calories-consumed')).toHaveTextContent('0');
  });

  it('supports preferences (calorie limit, DE/EN language, light/dark/system theme, sound toggle) and calendar color coding + navigation', async () => {
    const user = userEvent.setup();
    renderTestApp();
    await createFirstUser(user, 'Clara', 'clara-pw');

    // Configure preferences: limit = 1000, switch to English, Dark theme, Sound off
    await user.click(screen.getByRole('button', { name: 'Einstellungen öffnen' }));
    // App version (from package.json) is shown at the bottom of the preferences page
    expect(screen.getByTestId('app-version')).toHaveTextContent(`Version ${__APP_VERSION__}`);
    const limitInput = screen.getByLabelText('Tägliches Kalorienlimit (kcal)');
    await user.clear(limitInput);
    await user.type(limitInput, '1000');

    await user.click(screen.getByRole('radio', { name: 'English' }));
    await waitFor(() => {
      expect(screen.getByText('Preferences')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    const soundSwitch = screen.getByRole('switch', { name: 'Sound effects' });
    expect(soundSwitch).toHaveAttribute('aria-checked', 'true');
    await user.click(soundSwitch);
    expect(soundSwitch).toHaveAttribute('aria-checked', 'false');

    // Go back to daily tracking (now in English, 1000 kcal limit)
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('Friday, Nov 27, 2026')).toBeInTheDocument();
    expect(screen.getByText('of 1000 kcal')).toBeInTheDocument();

    // Log 500 kcal on Nov 27 (within limit -> green)
    await user.click(screen.getByRole('button', { name: 'Add a meal' }));
    await user.type(screen.getByLabelText('Meal Name'), 'Lunch');
    await user.click(screen.getByRole('button', { name: 'Add manually' }));
    await user.type(screen.getByLabelText('Food name'), 'Salad Bowl');
    const cals1 = screen.getByLabelText('Calories (kcal)');
    await user.clear(cals1);
    await user.type(cals1, '500');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await user.click(await screen.findByRole('button', { name: 'Back' }));

    // Navigate to previous day (Nov 26) and log 1400 kcal (over limit -> red)
    await user.click(await screen.findByRole('button', { name: 'Previous day' }));
    expect(screen.getByText('Thursday, Nov 26, 2026')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add a meal' }));
    await user.type(screen.getByLabelText('Meal Name'), 'Pizza Night');
    await user.click(screen.getByRole('button', { name: 'Add manually' }));
    await user.type(screen.getByLabelText('Food name'), 'Pizza');
    const cals2 = screen.getByLabelText('Calories (kcal)');
    await user.clear(cals2);
    await user.type(cals2, '1400');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await user.click(await screen.findByRole('button', { name: 'Back' }));

    // Open calendar page
    await user.click(await screen.findByRole('button', { name: 'Open calendar' }));
    expect(screen.getByTestId('calendar-current-date')).toHaveTextContent('Friday, Nov 27, 2026');
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();

    // Year dropdown only contains 2026 or earlier
    const yearSelect = screen.getByLabelText('Select year') as HTMLSelectElement;
    const years = Array.from(yearSelect.options).map((o) => Number(o.value));
    expect(Math.max(...years)).toBe(2026);

    // Verify green (within), red (over), unmarked (empty), and disabled future day
    const grid = screen.getByTestId('calendar-grid');
    expect(grid.querySelector('[data-date="2026-11-27"]')).toHaveAttribute(
      'data-status',
      'within',
    );
    expect(grid.querySelector('[data-date="2026-11-26"]')).toHaveAttribute('data-status', 'over');
    expect(grid.querySelector('[data-date="2026-11-25"]')).toHaveAttribute('data-status', 'empty');
    expect(grid.querySelector('[data-date="2026-11-28"]')).toBeDisabled();

    // Selecting Nov 27 brings the user to Nov 27's daily-tracking-page
    await user.click(grid.querySelector('[data-date="2026-11-27"]') as HTMLElement);
    expect(screen.getByText('Friday, Nov 27, 2026')).toBeInTheDocument();
    expect(screen.getByText('Lunch')).toBeInTheDocument();
  });

  it('switches between multiple user profiles with passwords while retaining each user’s separate history', async () => {
    const user = userEvent.setup();
    renderTestApp();

    // Create User 1 (Alice) and log a meal
    await createFirstUser(user, 'Alice', 'alice123');
    await user.click(screen.getByRole('button', { name: 'Mahlzeit hinzufügen' }));
    await user.type(screen.getByLabelText('Name der Mahlzeit'), 'Alice Müsli');
    await user.click(screen.getByRole('button', { name: 'Zurück' }));
    expect(await screen.findByText('Alice Müsli')).toBeInTheDocument();

    // Switch user via Settings -> create User 2 (Bob)
    await user.click(screen.getByRole('button', { name: 'Einstellungen öffnen' }));
    await user.click(screen.getByRole('button', { name: 'Benutzer wechseln' }));
    await user.click(screen.getByRole('button', { name: 'Neues Profil' }));
    await user.type(screen.getByLabelText('Benutzername'), 'Bob');
    await user.type(screen.getByLabelText('Passwort'), 'bob12345');
    await user.type(screen.getByLabelText('Passwort bestätigen'), 'bob12345');
    await user.click(screen.getByRole('button', { name: 'Profil erstellen' }));

    await waitFor(() => {
      expect(screen.getByText('Bob')).toBeInTheDocument();
    });
    expect(screen.queryByText('Alice Müsli')).not.toBeInTheDocument();

    // Switch back to Alice via Settings -> wrong password fails, right password restores Alice's meal
    await user.click(screen.getByRole('button', { name: 'Einstellungen öffnen' }));
    await user.click(screen.getByRole('button', { name: 'Benutzer wechseln' }));
    await user.type(screen.getByLabelText('Benutzername'), 'Alice');
    await user.type(screen.getByLabelText('Passwort'), 'wrongpw');
    await user.click(screen.getByRole('button', { name: 'Entsperren' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Benutzername oder Passwort ist falsch.');
    });

    const pwInput = screen.getByLabelText('Passwort');
    await user.clear(pwInput);
    await user.type(pwInput, 'alice123');
    await user.click(screen.getByRole('button', { name: 'Entsperren' }));

    await waitFor(() => {
      expect(screen.getByText('Alice Müsli')).toBeInTheDocument();
    });
  });
});
