import { StrictMode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '../../i18n';
import { FoodNotFoundError, type FoodLookupResult } from '../../services/foodFinder';
import { FoodSearchOverlay, type FoodSearchOverlayProps } from '../FoodSearchOverlay';

const jam: FoodLookupResult = {
  barcode: '222',
  name: 'Jam',
  brand: 'Brand',
  nutrientsPer100g: { calories: 250 },
  source: 'openfoodfacts-de',
};
/** A search result whose nutrients are only loaded once it is picked */
const preview: FoodLookupResult = { ...jam, nutrientsPer100g: {}, nutrientsLoaded: false };

function setUp(changes: Partial<FoodSearchOverlayProps> = {}) {
  const props = {
    query: 'jam',
    searchFoods: vi.fn(async () => [preview]),
    lookupBarcode: vi.fn(async () => jam),
    playSound: vi.fn(),
    onSelectStart: vi.fn(),
    onSelect: vi.fn(),
    onClose: vi.fn(),
    ...changes,
  };
  return { props, overlay: <FoodSearchOverlay {...props} /> };
}

const row = () => screen.findByRole('button', { name: /^Jam/ });
const pick = async () => {
  const button = await row();
  await act(async () => fireEvent.click(button));
};

describe('FoodSearchOverlay', () => {
  it('searches once for the text it was opened with, and keeps showing it', async () => {
    const searchFoods = vi.fn(async (_query: string) => [preview]);
    const { props, overlay } = setUp({ searchFoods });
    const view = render(overlay);
    await row();

    // A refresh behind the overlay may change the name, and callbacks change with every render
    const searchAgain = vi.fn(async () => []);
    view.rerender(<FoodSearchOverlay {...props} query="other" searchFoods={searchAgain} />);

    expect(await row()).toBeInTheDocument();
    expect(searchFoods.mock.calls).toEqual([['jam']]);
    expect(searchAgain).not.toHaveBeenCalled();
    expect(screen.getByText('„jam“')).toBeInTheDocument();
  });

  it('shows results in strict mode, where React starts every effect twice', async () => {
    render(<StrictMode>{setUp().overlay}</StrictMode>);
    expect(await row()).toBeEnabled();
  });

  it('reports a pick before loading its details, and then the complete product', async () => {
    let answer: (product: FoodLookupResult) => void = () => {};
    const { props, overlay } = setUp({
      lookupBarcode: () => new Promise((resolve) => (answer = resolve)),
    });
    render(overlay);
    await pick();
    expect(props.onSelectStart).toHaveBeenCalledTimes(1);
    expect(props.onSelect).not.toHaveBeenCalled();

    // Details without a name or brand are completed from the search result
    await act(async () => answer({ ...jam, name: jam.barcode, brand: undefined }));
    expect(props.onSelect).toHaveBeenCalledWith(jam);
    expect(props.playSound).toHaveBeenCalledWith('scan');
  });

  it('uses the search result itself if there are no details', async () => {
    const { props, overlay } = setUp({
      lookupBarcode: () => Promise.reject(new FoodNotFoundError(jam.barcode)),
    });
    render(overlay);
    await pick();
    expect(props.onSelect).toHaveBeenCalledWith(preview);
  });

  it('stays open with the results if the details cannot be loaded', async () => {
    const { props, overlay } = setUp({ lookupBarcode: () => Promise.reject(new Error('broken')) });
    render(overlay);
    await pick();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(await row()).toBeEnabled();
    expect(props.onSelect).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('ignores an answer that arrives between closing and being removed', async () => {
    let answer: (product: FoodLookupResult) => void = () => {};
    const { props, overlay } = setUp({
      lookupBarcode: () => new Promise((resolve) => (answer = resolve)),
    });
    render(overlay);
    await pick();
    // The page has been told to close the overlay, but has not removed it yet
    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    await act(async () => answer(jam));

    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onSelect).not.toHaveBeenCalled();
  });
});
