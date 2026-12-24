import { useEffect, useRef } from 'react';
import type { AppNavigationService } from '../services/appNavigationService';
import type { DevicePrefsStorage } from '../services/sessionStorage';
import { isIdleTooLong } from '../utils/autoLock';

const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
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
  /** Resolves to `false` if the profile stays open because changes could not be saved */
  lock: () => Promise<boolean>;
}

/**
 * Locks the open profile once it has not been used for a while.
 *
 * - Compares times instead of counting them, because browsers and Android suspend timers in the
 *   background. A hidden app is checked when the user returns, which also lets Android show the
 *   biometric prompt at a moment when somebody can see it.
 * - Activity is shared, so using one tab does not lock the profile in another.
 * - If changes cannot be saved, the profile stays open. It is then tried again after the next
 *   successful save or return to the app, not by a timer.
 */
export function useAutoLock({
  profileId,
  minutes,
  saveFailed,
  devicePrefs,
  appNavigationService,
  lock,
}: AutoLockOptions): void {
  /** Set while locking is overdue because changes could not be saved */
  const overdueLockRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!profileId || !minutes) return;

    // Unlocking a profile or switching this on counts as activity
    let lastActivity = Date.now();
    let lastShared = lastActivity;
    devicePrefs.setLastActivity({ profileId, at: lastActivity });

    let timer: ReturnType<typeof setTimeout> | undefined;
    let locking = false;
    let disposed = false;

    /** The latest activity in any tab, or `null` if there was none within the limit */
    const recentActivity = (): number | null => {
      const shared = devicePrefs.getLastActivity();
      const times = [lastActivity, shared?.profileId === profileId ? shared.at : null];
      const recent = times.filter((at): at is number => !isIdleTooLong(at, minutes));
      return recent.length > 0 ? Math.max(...recent) : null;
    };

    const check = async () => {
      clearTimeout(timer);
      if (locking || disposed || document.visibilityState !== 'visible') return;

      const recent = recentActivity();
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

    const share = () => {
      lastShared = lastActivity;
      devicePrefs.setLastActivity({ profileId, at: lastActivity });
    };
    const handleActivity = () => {
      if (locking || overdueLockRef.current) return;
      // The first touch after a suspended timer must not count as using the app all along
      if (recentActivity() === null) {
        void check();
        return;
      }
      lastActivity = Date.now();
      if (lastActivity - lastShared >= SHARE_INTERVAL_MS) share();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void check();
      // The page may be closed next, and the next start needs the exact time
      else if (lastActivity > lastShared) share();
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
  }, [profileId, minutes, devicePrefs, appNavigationService, lock]);

  useEffect(() => {
    if (!saveFailed) overdueLockRef.current?.();
  }, [saveFailed]);
}
