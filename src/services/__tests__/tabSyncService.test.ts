import { afterEach, describe, expect, it, vi } from 'vitest';
import { BroadcastTabSyncService, createDefaultTabSyncService } from '../tabSyncService';

afterEach(() => vi.unstubAllGlobals());

describe('BroadcastTabSyncService', () => {
  it('tells every other tab, but not itself, and stops after unsubscribing', async () => {
    const [sender, receiver, closed] = [1, 2, 3].map(() => new BroadcastTabSyncService());
    const onSender = vi.fn();
    const onReceiver = vi.fn();
    const onClosed = vi.fn();
    const stops = [sender.subscribe(onSender), receiver.subscribe(onReceiver)];
    closed.subscribe(onClosed)();

    sender.notifyChanged('p1');
    await vi.waitFor(() => expect(onReceiver).toHaveBeenCalledWith('p1'));
    expect(onSender).not.toHaveBeenCalled();
    expect(onClosed).not.toHaveBeenCalled();

    stops.forEach((stop) => stop());
    expect(() => sender.notifyChanged('p1')).not.toThrow();
  });

  it('is replaced where the browser does not support it', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    const service = createDefaultTabSyncService();
    expect(() => service.notifyChanged('p1')).not.toThrow();
    expect(() => service.subscribe(() => {})()).not.toThrow();
  });
});
