import { useEffect } from 'react';
import { useLatestRef } from './useLatestRef';

/**
 * Behaviour shared by full-screen overlays: while open, the page behind does not scroll and
 * Escape calls `onDismiss`. The callback may change with every render; only opening and closing
 * registers or removes the listener.
 */
export function useOverlay(open: boolean, onDismiss: () => void): void {
  const onDismissRef = useLatestRef(onDismiss);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onDismissRef.current();
    };
    const { body, documentElement: root } = document;
    const previousBodyOverflow = body.style.overflow;
    const previousRootOverflow = root.style.overflow;
    body.style.overflow = 'hidden';
    root.style.overflow = 'hidden';

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      body.style.overflow = previousBodyOverflow;
      root.style.overflow = previousRootOverflow;
    };
  }, [open, onDismissRef]);
}
