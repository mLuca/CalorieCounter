import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { AppNavigationService } from '../services/appNavigationService';
import type { SaveQueue } from '../services/saveQueue';

export interface AndroidBackNavigationOptions {
  appNavigationService: AppNavigationService;
  /** Tells whether a profile is open. Unlike a function, it is the same for every render. */
  saveQueue: SaveQueue;
  /** Time in which a second Back press leaves the app */
  exitConfirmWindowMs: number;
}

/**
 * Handles the hardware Back button and gesture of Android. Pages and dialogs add their handler
 * with `useHardwareBackButton`. The toast state belongs to `ExitBackToast`.
 */
export function useAndroidBackNavigation({
  appNavigationService,
  saveQueue,
  exitConfirmWindowMs,
}: AndroidBackNavigationOptions) {
  const [exitToastVisible, setExitToastVisible] = useState(false);
  const [exitToastFading, setExitToastFading] = useState(false);
  const backHandlersRef = useRef<Array<MutableRefObject<() => void>>>([]);
  const lastRootBackAtRef = useRef<number>(0);
  const exitToastFadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const exitToastHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const registerBackHandler = useCallback(
    (handlerRef: MutableRefObject<() => void>) => {
      backHandlersRef.current.push(handlerRef);
      return () => {
        const idx = backHandlersRef.current.indexOf(handlerRef);
        if (idx >= 0) {
          backHandlersRef.current.splice(idx, 1);
        }
      };
    },
    [],
  );

  const clearExitToastTimers = useCallback(() => {
    if (exitToastFadeTimerRef.current !== null) {
      clearTimeout(exitToastFadeTimerRef.current);
      exitToastFadeTimerRef.current = null;
    }
    if (exitToastHideTimerRef.current !== null) {
      clearTimeout(exitToastHideTimerRef.current);
      exitToastHideTimerRef.current = null;
    }
  }, []);

  /**
   * Central Android hardware Back button / gesture dispatcher:
   * 1. Delegates to the topmost active modal or child view handler (LIFO stack).
   * 2. On the logged-in root view (`daily-tracking-page`), requires two Back presses
   *    within `exitConfirmWindowMs` (2 seconds), showing a fading toast on the first press.
   * 3. On the logged-out root view (`Login/UserSelection`), closes the app directly.
   */
  useEffect(() => {
    if (!appNavigationService.isAndroidApp()) return;

    let cancelled = false;
    let unsubscribe: (() => void) | null = null;

    void appNavigationService
      .addBackButtonListener(() => {
        const stack = backHandlersRef.current;
        if (stack.length > 0) {
          stack[stack.length - 1].current();
          return;
        }

        if (saveQueue.session !== null) {
          const now = Date.now();
          if (lastRootBackAtRef.current > 0 && now - lastRootBackAtRef.current <= exitConfirmWindowMs) {
            clearExitToastTimers();
            lastRootBackAtRef.current = 0;
            setExitToastVisible(false);
            setExitToastFading(false);
            void appNavigationService.exitApp();
            return;
          }

          clearExitToastTimers();
          lastRootBackAtRef.current = now;
          setExitToastVisible(true);
          setExitToastFading(false);

          const fadeDelay = Math.max(0, exitConfirmWindowMs - 300);
          exitToastFadeTimerRef.current = setTimeout(() => {
            setExitToastFading(true);
          }, fadeDelay);

          exitToastHideTimerRef.current = setTimeout(() => {
            lastRootBackAtRef.current = 0;
            setExitToastVisible(false);
            setExitToastFading(false);
          }, exitConfirmWindowMs);
          return;
        }

        void appNavigationService.exitApp();
      })
      .then((unsub) => {
        if (cancelled) {
          unsub();
        } else {
          unsubscribe = unsub;
        }
      });

    return () => {
      cancelled = true;
      clearExitToastTimers();
      if (unsubscribe) unsubscribe();
    };
  }, [appNavigationService, exitConfirmWindowMs, clearExitToastTimers, saveQueue]);

  return { registerBackHandler, exitToastVisible, exitToastFading };
}
