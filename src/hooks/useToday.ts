import { useEffect, useMemo, useState } from 'react';
import type { AppNavigationService } from '../services/appNavigationService';
import { addDays, startOfDay } from 'date-fns';
import { getToday } from '../utils/dates';

/**
 * Returns the current local calendar day and keeps it current while the app stays open.
 *
 * A midnight timer alone is not enough because browsers and Android suspend timers in the
 * background, so the date is also re-checked whenever the app becomes active again.
 * The `Date` instance only changes when the day changes, which avoids needless re-renders.
 */
export function useToday(
  appNavigationService: AppNavigationService,
  todayOverride?: Date,
): Date {
  const [currentDay, setCurrentDay] = useState(() => getToday());

  useEffect(() => {
    if (todayOverride) return;

    const refresh = () => {
      setCurrentDay((previous) => {
        const next = getToday();
        return next.getTime() === previous.getTime() ? previous : next;
      });
    };

    let timer: ReturnType<typeof setTimeout>;
    const scheduleMidnightRefresh = () => {
      const now = new Date();
      const nextMidnight = startOfDay(addDays(now, 1));
      timer = setTimeout(() => {
        refresh();
        scheduleMidnightRefresh();
      }, nextMidnight.getTime() - now.getTime() + 1000);
    };
    scheduleMidnightRefresh();

    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);

    // Android: resuming the activity does not reliably trigger the browser events above
    let disposed = false;
    let removeResumeListener: (() => void) | null = null;
    void appNavigationService.addResumeListener(refresh).then((remove) => {
      if (disposed) remove();
      else removeResumeListener = remove;
    });

    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      removeResumeListener?.();
    };
  }, [appNavigationService, todayOverride]);

  return useMemo(
    () => (todayOverride ? getToday(todayOverride) : currentDay),
    [todayOverride, currentDay],
  );
}
