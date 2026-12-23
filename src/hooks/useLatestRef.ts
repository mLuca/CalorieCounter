import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Keeps the newest value (usually a callback) in a ref, so an effect can use it without being
 * restarted by every render. It is updated when a render is committed, never while rendering.
 */
export function useLatestRef<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
