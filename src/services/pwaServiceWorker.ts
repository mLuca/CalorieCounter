import { Capacitor } from '@capacitor/core';

export interface ServiceWorkerCleanupEnv {
  isNative: boolean;
  serviceWorker?: Pick<ServiceWorkerContainer, 'getRegistrations' | 'register' | 'controller'>;
  caches?: Pick<CacheStorage, 'keys' | 'delete'>;
  reload?: () => void;
}

/**
 * Manages PWA Service Worker lifecycle cleanly across Web and native Capacitor builds:
 * - On Web / PWA: registers `/sw.js` for offline support and installability.
 * - On native Android/iOS (Capacitor): assets are already bundled inside the app binary,
 *   so any previously registered Service Worker is unregistered and Workbox caches are
 *   cleared to prevent stale JS bundles from shadowing APK updates.
 */
export async function syncServiceWorkerForPlatform(
  env: ServiceWorkerCleanupEnv,
): Promise<{ unregisteredCount: number; reloaded: boolean }> {
  if (!env.serviceWorker) {
    return { unregisteredCount: 0, reloaded: false };
  }

  if (!env.isNative) {
    await env.serviceWorker.register('/sw.js', { scope: '/' });
    return { unregisteredCount: 0, reloaded: false };
  }

  const hadController = Boolean(env.serviceWorker.controller);
  const registrations = await env.serviceWorker.getRegistrations();
  let unregisteredCount = 0;

  for (const reg of registrations) {
    const ok = await reg.unregister();
    if (ok) unregisteredCount += 1;
  }

  if (env.caches) {
    const keys = await env.caches.keys();
    await Promise.all(keys.map((key) => env.caches!.delete(key)));
  }

  if (hadController && env.reload) {
    env.reload();
    return { unregisteredCount, reloaded: true };
  }

  return { unregisteredCount, reloaded: false };
}

export function initServiceWorkerForCurrentRuntime(): void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return;
  }

  const isNative = Capacitor.isNativePlatform();
  const run = () => {
    void syncServiceWorkerForPlatform({
      isNative,
      serviceWorker: navigator.serviceWorker,
      caches: typeof caches !== 'undefined' ? caches : undefined,
      reload: typeof window !== 'undefined' ? () => window.location.reload() : undefined,
    }).catch(() => {
      // Ignore SW registration/cleanup failures in restricted contexts
    });
  };

  if (isNative) {
    run();
  } else if (typeof window !== 'undefined') {
    window.addEventListener('load', run, { once: true });
  }
}
