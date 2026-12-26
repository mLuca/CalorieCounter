import type { SaveSession } from './saveQueue';

/**
 * Tells other browser tabs that a stored profile has changed, so they can load it. Only the
 * profile ID is sent: every tab reads the change from the encrypted storage by itself.
 */
export interface TabSyncService {
  notifyChanged(profileId: string): void;
  /** Returns a function that ends the subscription. */
  subscribe(onChanged: (profileId: string) => void): () => void;
}

const CHANNEL_NAME = 'calorie-counter-profiles';

export class BroadcastTabSyncService implements TabSyncService {
  /** Only open while subscribed. The channel that sends a message does not receive it. */
  private channel: BroadcastChannel | null = null;

  notifyChanged(profileId: string): void {
    this.channel?.postMessage({ profileId });
  }

  subscribe(onChanged: (profileId: string) => void): () => void {
    const channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<{ profileId?: unknown } | null>) => {
      const profileId = event.data?.profileId;
      if (typeof profileId === 'string') onChanged(profileId);
    };
    this.channel = channel;
    return () => {
      channel.close();
      if (this.channel === channel) this.channel = null;
    };
  }
}

/** For browsers without `BroadcastChannel`; tabs still update when the user returns to them */
export class NoopTabSyncService implements TabSyncService {
  notifyChanged(_profileId: string): void {}

  subscribe(_onChanged: (profileId: string) => void): () => void {
    return () => {};
  }
}

export function createDefaultTabSyncService(): TabSyncService {
  return typeof BroadcastChannel === 'undefined'
    ? new NoopTabSyncService()
    : new BroadcastTabSyncService();
}

/** Adds the message to other tabs to a function that stores a session. */
export function announced(tabSync: TabSyncService, save: SaveSession): SaveSession {
  return async (current) => {
    const stored = await save(current);
    tabSync.notifyChanged(stored.profile.id);
    return stored;
  };
}
