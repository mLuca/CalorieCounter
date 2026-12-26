import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '../../i18n';
import { makeCachedFood } from '../../test/mountSeeded';
import { FoodNameField, type FoodNameFieldProps } from '../FoodNameField';

const apple = makeCachedFood('Apple', 52);

function setUp(changes: Partial<FoodNameFieldProps> = {}) {
  const props = {
    name: '',
    required: false,
    cachedFoods: [apple, makeCachedFood('Bread', 250)],
    refreshing: false,
    notice: null,
    link: undefined,
    searchDisabled: false,
    onNameChange: vi.fn(),
    onSelectCachedFood: vi.fn(),
    onSearch: vi.fn(),
    onUnlink: vi.fn(),
    ...changes,
  };
  /** Keeps the name like the page does */
  function Page() {
    const [name, setName] = useState(props.name);
    const change = (next: string) => {
      props.onNameChange(next);
      setName(next);
    };
    return <FoodNameField {...props} name={name} onNameChange={change} />;
  }
  render(<Page />);
  return props;
}

const field = () => screen.getByRole('combobox');
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const suggestions = () => screen.queryByRole('listbox');
const searchButton = () => screen.getByRole('button', { name: 'In Datenbank suchen' });

describe('FoodNameField', () => {
  it('suggests foods while typing and closes the list with the choice', () => {
    const { onNameChange, onSelectCachedFood } = setUp();
    type('app');
    expect(onNameChange).toHaveBeenCalledWith('app');
    expect(screen.getAllByRole('option')).toHaveLength(1);

    fireEvent.click(screen.getByText('Apple'));
    expect(onSelectCachedFood).toHaveBeenCalledWith(apple);
    expect(suggestions()).not.toBeInTheDocument();
  });

  it.each([
    ['Escape', () => fireEvent.keyDown(field(), { key: 'Escape' })],
    ['a click elsewhere', () => fireEvent.mouseDown(document.body)],
    ['the search', () => fireEvent.click(searchButton())],
    ['an empty name', () => type(' ')],
  ])('closes the suggestions with %s', (_way, close) => {
    setUp();
    type('app');
    expect(suggestions()).toBeInTheDocument();
    close();
    expect(suggestions()).not.toBeInTheDocument();
  });

  it('can only search for a name', () => {
    const { onSearch } = setUp();
    expect(searchButton()).toBeDisabled();
    type('app');
    fireEvent.click(searchButton());
    expect(onSearch).toHaveBeenCalledTimes(1);
  });

  it('is disabled for searching while a search is open', () => {
    setUp({ name: 'Apple', searchDisabled: true });
    expect(searchButton()).toBeDisabled();
  });

  it('marks an empty name only if it is required', () => {
    setUp({ required: true, name: 'Apple' });
    expect(field()).toHaveAttribute('aria-invalid', 'false');
    type('');
    expect(field()).toHaveAttribute('aria-invalid', 'true');
  });

  it('shows the linked product and removes the link', () => {
    const { onUnlink } = setUp({
      name: 'Apple',
      link: { barcode: '123', brand: 'Brand', servingSize: '1 piece', nutrients: {} },
    });
    expect(screen.getByTestId('database-link')).toHaveTextContent('123 · Brand');
    // Without nutrients for a portion, its size would only confuse
    expect(screen.queryByTestId('serving-size-badge')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Verknüpfung zum Datenbankprodukt lösen' }));
    expect(onUnlink).toHaveBeenCalledTimes(1);
  });
});
