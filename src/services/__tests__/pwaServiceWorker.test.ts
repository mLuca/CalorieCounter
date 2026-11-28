import { describe, expect, it, vi } from 'vitest';
import { syncServiceWorkerForPlatform } from '../pwaServiceWorker';

describe('PWA Service Worker platform synchronization', () => {
  it('registers /sw.js on Web', async () => {
    const register = vi.fn().mockResolvedValue(undefined);
    const result = await syncServiceWorkerForPlatform({
      isNative: false,
      serviceWorker: {
        register,
        getRegistrations: vi.fn().mockResolvedValue([]),
        controller: null,
      },
    });

    expect(register).toHaveBeenCalledWith('/sw.js', { scope: '/' });
    expect(result).toEqual({ unregisteredCount: 0, reloaded: false });
  });

  it('unregisters stale Service Workers, clears Workbox caches, and reloads once when controlled on native Android', async () => {
    const unregister = vi.fn().mockResolvedValue(true);
    const deleteCache = vi.fn().mockResolvedValue(true);
    const reload = vi.fn();

    const result = await syncServiceWorkerForPlatform({
      isNative: true,
      serviceWorker: {
        register: vi.fn(),
        getRegistrations: vi.fn().mockResolvedValue([{ unregister } as unknown as ServiceWorkerRegistration]),
        controller: {} as ServiceWorker,
      },
      caches: {
        keys: vi.fn().mockResolvedValue(['workbox-precache-v2']),
        delete: deleteCache,
      },
      reload,
    });

    expect(unregister).toHaveBeenCalledTimes(1);
    expect(deleteCache).toHaveBeenCalledWith('workbox-precache-v2');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ unregisteredCount: 1, reloaded: true });
  });

  it('does not reload on native Android when no stale Service Worker was controlling the page', async () => {
    const reload = vi.fn();
    const result = await syncServiceWorkerForPlatform({
      isNative: true,
      serviceWorker: {
        register: vi.fn(),
        getRegistrations: vi.fn().mockResolvedValue([]),
        controller: null,
      },
      caches: {
        keys: vi.fn().mockResolvedValue([]),
        delete: vi.fn(),
      },
      reload,
    });

    expect(reload).not.toHaveBeenCalled();
    expect(result).toEqual({ unregisteredCount: 0, reloaded: false });
  });
});
