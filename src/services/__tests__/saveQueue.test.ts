import { describe, expect, it, vi } from 'vitest';
import type { UnlockedSession } from '../profileService';
import { SaveQueue } from '../saveQueue';
import { StaleSessionError } from '../storage/StorageAdapter';

const snapshot = (label: string, key = 'old') =>
  ({ profile: { label }, key }) as unknown as UnlockedSession;

describe('SaveQueue', () => {
  it('never runs two writes at once and stores the newest snapshot last', async () => {
    let running = 0;
    let maxRunning = 0;
    const stored: UnlockedSession[] = [];
    const queue = new SaveQueue(async (session) => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      stored.push(session);
      running -= 1;
    });
    const [first, second, third] = ['1', '2', '3'].map((label) => snapshot(label));

    void queue.enqueue(first);
    await Promise.resolve();
    void queue.enqueue(second);
    void queue.enqueue(third);

    expect(await queue.flush()).toBe(true);
    expect(maxRunning).toBe(1);
    expect(stored.at(-1)).toBe(third);
  });

  it('reports a failed save without rejecting and stores it on retry', async () => {
    let fail = true;
    const save = vi.fn(async () => {
      if (fail) throw new Error('disk full');
    });
    const onFailedChange = vi.fn();
    const queue = new SaveQueue(save, onFailedChange);
    const session = snapshot('a');

    expect(await queue.enqueue(session)).toBe(false);
    expect(queue.hasFailed).toBe(true);
    expect(onFailedChange).toHaveBeenLastCalledWith(true);

    fail = false;
    expect(await queue.retry()).toBe(true);
    expect(save).toHaveBeenLastCalledWith(session);
    expect(queue.hasFailed).toBe(false);
    expect(onFailedChange).toHaveBeenLastCalledWith(false);
  });

  it('clears the failure as soon as a later edit is stored', async () => {
    let fail = true;
    const queue = new SaveQueue(async () => {
      if (fail) throw new Error('disk full');
    });
    await queue.enqueue(snapshot('a'));
    fail = false;

    expect(await queue.enqueue(snapshot('b'))).toBe(true);
    expect(queue.hasFailed).toBe(false);
  });

  it('flush waits for writes added meanwhile and gives failed changes one more attempt', async () => {
    const stored: UnlockedSession[] = [];
    let failures = 1;
    const queue = new SaveQueue(async (session) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (failures-- > 0) throw new Error('temporary');
      stored.push(session);
    });
    const late = snapshot('late');

    void queue.enqueue(snapshot('early'));
    const flushed = queue.flush();
    void queue.enqueue(late);
    expect(await flushed).toBe(true);
    expect(stored.at(-1)).toBe(late);

    failures = 1;
    const retried = snapshot('retried');
    await queue.enqueue(retried);
    expect(await queue.flush()).toBe(true);
    expect(stored.at(-1)).toBe(retried);
  });

  it.each([
    ['stored', true],
    ['failing', false],
  ])('flush also covers a %s edit made while it retries', async (_label, lateSucceeds) => {
    const outcomes = [false, true, lateSucceeds];
    const stored: UnlockedSession[] = [];
    const queue = new SaveQueue(async (session) => {
      const succeeds = outcomes.shift();
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (!succeeds) throw new Error('disk full');
      stored.push(session);
    });
    const late = snapshot('late');
    await queue.enqueue(snapshot('early'));

    const flushed = queue.flush();
    await new Promise((resolve) => setTimeout(resolve, 2));
    void queue.enqueue(late);

    expect(await flushed).toBe(lateSucceeds);
    expect(stored.includes(late)).toBe(lateSucceeds);
    expect(queue.hasFailed).toBe(!lateSucceeds);
  });

  it('flush does not repeat a write that fails while it is waiting', async () => {
    const save = vi.fn(async () => {
      throw new Error('disk full');
    });
    const queue = new SaveQueue(save);
    void queue.enqueue(snapshot('a'));
    expect(await queue.flush()).toBe(false);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('reports an outdated session once, without offering a retry', async () => {
    const onFailedChange = vi.fn();
    const onStale = vi.fn();
    const save = vi.fn(async () => {
      throw new StaleSessionError();
    });
    const queue = new SaveQueue(save, onFailedChange, onStale);

    expect(await queue.enqueue(snapshot('a'))).toBe(false);
    expect(onStale).toHaveBeenCalledTimes(1);
    expect(onFailedChange).not.toHaveBeenCalled();
    expect(queue.hasUnsaved).toBe(false);

    // Nothing is left to save, so the user can sign out
    expect(await queue.flush()).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('runs an exclusive task between writes and gives edits made meanwhile the new key', async () => {
    const events: string[] = [];
    const stored: UnlockedSession[] = [];
    const queue = new SaveQueue(async (session) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      events.push('write');
      stored.push(session);
    });
    const late = snapshot('late');

    void queue.enqueue(snapshot('early'));
    const task = queue.runExclusive(async () => {
      events.push('task start');
      await new Promise((resolve) => setTimeout(resolve, 20));
      events.push('task end');
      queue.adoptKey(snapshot('changed', 'new'));
    });
    await new Promise((resolve) => setTimeout(resolve, 12));
    void queue.enqueue(late);

    await task;
    expect(await queue.flush()).toBe(true);
    expect(events).toEqual(['write', 'task start', 'task end', 'write']);
    expect(stored.at(-1)).toMatchObject({ profile: late.profile, key: 'new' });
  });

  it('clears an earlier failure when an exclusive task has stored the same changes', async () => {
    const queue = new SaveQueue(async () => {
      throw new Error('disk full');
    });
    const failed = snapshot('a');
    await queue.enqueue(failed);

    await queue.runExclusive(async () => {
      queue.adoptKey({ ...failed, key: 'new' } as unknown as UnlockedSession);
    });
    expect(queue.hasFailed).toBe(false);
    expect(queue.hasUnsaved).toBe(false);
  });

  it('passes on the error of an exclusive task and keeps saving afterwards', async () => {
    const save = vi.fn(async () => {});
    const queue = new SaveQueue(save);
    await expect(
      queue.runExclusive(async () => {
        throw new Error('wrong password');
      }),
    ).rejects.toThrow('wrong password');
    expect(await queue.enqueue(snapshot('a'))).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('drops unsaved changes only when told to', async () => {
    const save = vi.fn(async () => {
      throw new Error('disk full');
    });
    const queue = new SaveQueue(save);
    await queue.enqueue(snapshot('a'));
    expect(await queue.flush()).toBe(false);

    queue.discard();
    save.mockClear();
    expect(queue.hasFailed).toBe(false);
    expect(await queue.flush()).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });
});
