import { fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useOverlay } from '../useOverlay';

function Overlay({ open, onDismiss }: { open: boolean; onDismiss: () => void }) {
  useOverlay(open, onDismiss);
  return null;
}

const pressEscape = () => fireEvent.keyDown(window, { key: 'Escape' });

describe('useOverlay', () => {
  afterEach(() => vi.restoreAllMocks());

  it('registers its listener once, but always calls the newest callback', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const registrations = () => add.mock.calls.filter(([type]) => type === 'keydown').length;
    const first = vi.fn();
    const second = vi.fn();

    const { rerender } = render(<Overlay open onDismiss={first} />);
    expect(registrations()).toBe(1);
    rerender(<Overlay open onDismiss={second} />);
    expect(registrations()).toBe(1);

    pressEscape();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('blocks scrolling only while open and restores the previous state', () => {
    document.body.style.overflow = 'scroll';
    const onDismiss = vi.fn();
    const { rerender, unmount } = render(<Overlay open={false} onDismiss={onDismiss} />);
    pressEscape();
    expect(onDismiss).not.toHaveBeenCalled();
    expect(document.body.style.overflow).toBe('scroll');

    rerender(<Overlay open onDismiss={onDismiss} />);
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.documentElement.style.overflow).toBe('hidden');

    unmount();
    expect(document.body.style.overflow).toBe('scroll');
    expect(document.documentElement.style.overflow).toBe('');
    document.body.style.overflow = '';
  });
});
