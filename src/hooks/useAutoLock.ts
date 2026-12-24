import { useCallback, useEffect, useRef } from 'react';
import type { AppNavigationService } from '../services/appNavigationService';
import type { DevicePrefsStorage } from '../services/sessionStorage';
import { AUTO_LOCK_OPTIONS } from '../types/models';
import { isIdleTooLong } from '../utils/autoLock';

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
const SHORTEST_LIMIT = Math.min(...AUTO_LOCK_OPTIONS.filter((minutes) => minutes > 0));
/** Other tabs may see activity this late, which does not matter for a limit of minutes */
const SHARE_INTERVAL_MS = 5_000;

export interface AutoLockOptions {
  /** The unlocked profile, or `undefined` while nobody is signed in */
  profileId: string | undefined;
  /** 0 switches it off */
  minutes: number;
  saveFailed: boolean;
  devicePrefs: DevicePrefsStorage;
  appNavigationService: AppNavigationService;
  /** Loads the newest limit, or `null` if the profile is no longer open */
  loadMinutes: () => Promise<number | null>;
  /** Resolves to `false` if the profile stays open because changes could not be saved */
  lock: () => Promise<boolean>;
}

/**
 * Locks the open profile once it has not been used for a while.
 *
 * - Compares times instead of counting them, because browsers and Android suspend timers in the
 *   background. A hidden app is checked when the user returns, which also lets Android show the
 *   biometric prompt at a moment when somebody can see it.
 * - Activity is shared, so using one tab does not lock the profile in another. It is recorded
 *   even while this is off, so a tab that learns of a new limit late knows the real last use.
 * - If changes cannot be saved, the profile stays open. It is then tried again after the next
 *   successful save or return to the app, not by a timer.
 *
 * Returns a function that records activity, for changes that must count at once.
 */
export function useAutoLock({
  profileId,
  minutes,
  saveFailed,
  devicePrefs,
  appNavigationService,
  loadMinutes,
  lock,
}: AutoLockOptions): () => void {
  const lastActivityRef = useRef(0);
  const lastSharedRef = useRef(0);
  /** Set while locking is overdue because changes could not be saved */
  const overdueLockRef = useRef<(() => void) | null>(null);

  const recordActivity = useCallback(() => {
    if (!profileId) return;
    lastActivityRef.current = Date.now();
    lastSharedRef.current = lastActivityRef.current;
    devicePrefs.setLastActivity({ profileId, at: lastActivityRef.current });
  }, [profileId, devicePrefs]);

  // Unlocking a profile counts as activity. A new limit does not, because it may come from
  // another tab while nobody has used this one for a long time.
  useEffect(() => recordActivity(), [recordActivity]);

  useEffect(() => {
    if (!profileId) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let locking = false;
    let loadingLimit = false;
    let disposed = false;

    /** The latest activity in any tab, or `null` if there was none within `limit` minutes */
    const recentActivity = (limit: number): number | null => {
      const shared = devicePrefs.getLastActivity();
      const times = [lastActivityRef.current, shared?.profileId === profileId ? shared.at : null];
      const recent = times.filter((at): at is number => !isIdleTooLong(at, limit));
      return recent.length > 0 ? Math.max(...recent) : null;
    };

    const check = async () => {
      clearTimeout(timer);
      if (!minutes || locking || disposed || document.visibilityState !== 'visible') return;

      const recent = recentActivity(minutes);
      if (recent !== null) {
        timer = setTimeout(() => void check(), recent + minutes * 60_000 - Date.now());
        return;
      }
      locking = true;
      overdueLockRef.current = null;
      const locked = await lock();
      locking = false;
      if (!locked && !disposed) overdueLockRef.current = () => void check();
    };

    const recordAfterPause = async () => {
      loadingLimit = true;
      const newest = await loadMinutes();
      loadingLimit = false;
      if (disposed || newest === null) return;
      // With a limit that has already passed, the profile is locked as soon as it is rendered
      if (newest === 0 || recentActivity(newest) !== null) recordActivity();
    };
    const handleActivity = () => {
      if (locking || loadingLimit || overdueLockRef.current) return;
      // The first touch after a suspended timer must not count as using the app all along
      if (minutes && recentActivity(minutes) === null) {
        void check();
        return;
      }
      // Another tab may have chosen a shorter limit, and this one has not loaded it yet
      if (recentActivity(SHORTEST_LIMIT) === null) {
        void recordAfterPause();
        return;
      }
      lastActivityRef.current = Date.now();
      if (lastActivityRef.current - lastSharedRef.current >= SHARE_INTERVAL_MS) recordActivity();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void check();
      // The page may be closed next, and the next start needs the exact time
      else if (lastActivityRef.current > lastSharedRef.current) {
        lastSharedRef.current = lastActivityRef.current;
        devicePrefs.setLastActivity({ profileId, at: lastActivityRef.current });
      }
    };

    void check();
    ACTIVITY_EVENTS.forEach((type) =>
      window.addEventListener(type, handleActivity, { capture: true, passive: true }),
    );
    document.addEventListener('visibilitychange', handleVisibility);
    const handleReturn = () => void check();
    window.addEventListener('focus', handleReturn);
    let removeResumeListener: (() => void) | null = null;
    void appNavigationService.addResumeListener(handleReturn).then((remove) => {
      if (disposed) remove();
      else removeResumeListener = remove;
    });

    return () => {
      disposed = true;
      overdueLockRef.current = null;
      clearTimeout(timer);
      ACTIVITY_EVENTS.forEach((type) =>
        window.removeEventListener(type, handleActivity, { capture: true }),
      );
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleReturn);
      removeResumeListener?.();
    };
  }, [
    profileId,
    minutes,
    devicePrefs,
    appNavigationService,
    loadMinutes,
    lock,
    recordActivity,
  ]);

  useEffect(() => {
    if (!saveFailed) overdueLockRef.current?.();
  }, [saveFailed]);

  return recordActivity;
}
