import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mountSeeded } from '../../test/mountSeeded';

describe('settings', () => {
  it('match the Android system bars to the theme, and to the system after signing out', async () => {
    const user = userEvent.setup();
    const setTheme = vi.fn(async () => {});
    await mountSeeded({ path: '/settings', props: { systemBarsService: { setTheme } } });

    await user.click(await screen.findByRole('radio', { name: 'Dunkel' }));
    await waitFor(() => expect(setTheme).toHaveBeenLastCalledWith('dark'));
    await user.click(screen.getByRole('radio', { name: 'Hell' }));
    await waitFor(() => expect(setTheme).toHaveBeenLastCalledWith('light'));

    await user.click(screen.getByRole('button', { name: 'Abmelden / Sperren' }));
    await waitFor(() => expect(setTheme).toHaveBeenLastCalledWith('system'));
  });

  it('name the source and licence of the nutrition data', async () => {
    await mountSeeded({ path: '/settings' });
    expect(await screen.findByTestId('nutrition-data-source')).toHaveTextContent(
      'Nährwertdaten: Open Food Facts (ODbL)',
    );
    expect(screen.getByRole('link', { name: 'ODbL' })).toHaveAttribute(
      'href',
      'https://opendatacommons.org/licenses/odbl/1-0/',
    );
  });

  it('store a new calorie limit when the page is left without leaving the field', async () => {
    const user = userEvent.setup();
    const { readStored, unmount } = await mountSeeded({ path: '/settings' });
    const input = await screen.findByLabelText(/Kalorienlimit/);
    await user.clear(input);
    await user.type(input, '1750');
    unmount();
    await waitFor(async () =>
      expect((await readStored()).preferences.dailyCalorieLimit).toBe(1750),
    );
  });
});
