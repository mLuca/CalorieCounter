import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import '../../i18n';
import { AppRoutes } from '../../App';
import { AppProvider } from '../../context/AppContext';
import {
  MemoryDevicePrefsStorage,
  MemoryRememberedSessionStorage,
} from '../../services/sessionStorage';
import { MemoryStorageAdapter } from '../../services/storage/StorageAdapter';

const FIXED_TODAY = new Date(2026, 10, 29);
const FAST_ITERATIONS = 1_000;

function mountApp() {
  return render(
    <AppProvider
      storageAdapter={new MemoryStorageAdapter()}
      devicePrefsStorage={new MemoryDevicePrefsStorage()}
      rememberedSessionStorage={new MemoryRememberedSessionStorage()}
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

async function addManualPortion(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  calories: string,
) {
  await user.click(screen.getByRole('button', { name: /manuell hinzufügen|add manually/i }));
  await user.type(screen.getByLabelText(/lebensmittelname|food name/i), name);
  const cals = screen.getByLabelText(/kalorien|calories/i);
  await user.clear(cals);
  await user.type(cals, calories);
  await user.click(screen.getByRole('button', { name: /übernehmen|apply/i }));
  await waitFor(() => {
    expect(screen.getByText(name)).toBeInTheDocument();
  });
}

describe('Default meal naming rules', () => {
  it('defaults an unnamed single-item meal to the food name, switches to "Mahlzeit <N>" when a 2nd item is added, and reverts if reduced back to 1 item', async () => {
    const user = userEvent.setup();
    mountApp();
    await createAccount(user);

    // 1. Add a meal with no name and 1 food item ("Banane") -> defaults to "Banane"
    await user.click(screen.getByRole('button', { name: /mahlzeit hinzufügen|add a meal/i }));
    await addManualPortion(user, 'Banane', '90');

    // Name input stays empty (showing "Banane" as auto placeholder) so user can still type freely
    const mealNameInput = screen.getByLabelText(/name der mahlzeit|meal name/i);
    expect(mealNameInput).toHaveValue('');
    expect(mealNameInput).toHaveAttribute('placeholder', 'Banane');

    await user.click(screen.getByRole('button', { name: /fertig|done/i }));
    const mealList = await screen.findByTestId('meal-list');
    expect(within(mealList).getByText('Banane')).toBeInTheDocument();

    // 2. Reopen that meal and add a 2nd food item ("Apfel") -> auto-name becomes "Mahlzeit 1"
    await user.click(within(mealList).getByText('Banane'));
    await addManualPortion(user, 'Apfel', '60');
    expect(screen.getByLabelText(/name der mahlzeit|meal name/i)).toHaveAttribute(
      'placeholder',
      'Mahlzeit 1',
    );
    await user.click(screen.getByRole('button', { name: /fertig|done/i }));

    const mealListAfterTwo = await screen.findByTestId('meal-list');
    expect(within(mealListAfterTwo).getByText('Mahlzeit 1')).toBeInTheDocument();
    expect(within(mealListAfterTwo).queryByText('Banane')).not.toBeInTheDocument();

    // 3. Reopen "Mahlzeit 1" and delete "Apfel" -> back to 1 item -> auto-name returns to "Banane"
    await user.click(within(mealListAfterTwo).getByText('Mahlzeit 1'));
    await user.click(screen.getByText('Apfel'));
    await user.click(screen.getByRole('button', { name: /lebensmittel löschen|delete food item/i }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /löschen|delete/i }));
    await waitFor(() => {
      expect(screen.queryByText('Apfel')).not.toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /fertig|done/i }));

    const mealListAfterDelete = await screen.findByTestId('meal-list');
    expect(within(mealListAfterDelete).getByText('Banane')).toBeInTheDocument();

    // 4. Add a 2nd unnamed meal with 2 items directly -> defaults to "Mahlzeit 2"
    await user.click(screen.getByRole('button', { name: /mahlzeit hinzufügen|add a meal/i }));
    await addManualPortion(user, 'Vollkornbrot', '210');
    await addManualPortion(user, 'Käse', '120');
    await user.click(screen.getByRole('button', { name: /fertig|done/i }));

    const mealListTwoMeals = await screen.findByTestId('meal-list');
    expect(within(mealListTwoMeals).getByText('Banane')).toBeInTheDocument();
    expect(within(mealListTwoMeals).getByText('Mahlzeit 2')).toBeInTheDocument();
  });

  it('keeps user-entered custom names and preset names ("Frühstück", etc.) even for single-item meals', async () => {
    const user = userEvent.setup();
    mountApp();
    await createAccount(user);

    // 1. Preset button ("Frühstück") with 1 food item -> stays "Frühstück"
    await user.click(screen.getByRole('button', { name: /mahlzeit hinzufügen|add a meal/i }));
    await user.click(screen.getByRole('button', { name: 'Frühstück' }));
    await addManualPortion(user, 'Haferflocken', '350');
    await user.click(screen.getByRole('button', { name: /fertig|done/i }));

    // 2. Custom typed name ("Post-Workout") with 1 food item -> stays "Post-Workout"
    await user.click(screen.getByRole('button', { name: /mahlzeit hinzufügen|add a meal/i }));
    await user.type(screen.getByLabelText(/name der mahlzeit|meal name/i), 'Post-Workout');
    await addManualPortion(user, 'Whey Shake', '130');
    await user.click(screen.getByRole('button', { name: /fertig|done/i }));

    const mealList = await screen.findByTestId('meal-list');
    expect(within(mealList).getByText('Frühstück')).toBeInTheDocument();
    expect(within(mealList).getByText('Post-Workout')).toBeInTheDocument();
    expect(within(mealList).queryByText('Haferflocken')).not.toBeInTheDocument();
    expect(within(mealList).queryByText('Whey Shake')).not.toBeInTheDocument();
  });
});
