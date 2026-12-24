import { describe, expect, it, vi } from 'vitest';
import type { UserProfileData } from '../../types/models';
import type { UnlockedSession } from '../profileService';
import { SaveQueue, type SaveQueueHandlers } from '../saveQueue';
import { RevisionConflictError, StaleSessionError } from '../storage/StorageAdapter';

/** A tiny stand-in for the stored profile: a list of entries, a key and a version */
interface Stored {
  entries: string[];
  key: string;
  version: number;
}

const toSession = ({ entries, key, version }: Stored) =>
  ({
    profile: { entries },
    key,
    envelopeMeta: { iv: String(version) },
  }) as unknown as UnlockedSession;
const entriesOf = (session: UnlockedSession | null) =>
  (session?.profile as unknown as { entries: string[] } | undefined)?.entries;
const add = (entry: string) => (profile: UserProfileData) =>
  ({ entries: [...(profile as unknown as Stored).entries, entry] }) as unknown as UserProfileData;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function setUp({ delayMs = 0, ...handlers }: Partial<SaveQueueHandlers> & { delayMs?: number } = {}) {
  const storage = {
    current: { entries: [], key: 'old', version: 1 } as Stored,
    fail: false,
    /** Saves like another tab */
    saveElsewhere(entry: string) {
      const { entries, key, version } = storage.current;
      storage.current = { entries: [...entries, entry], key, version: version + 1 };
    },
  };
  const saveWith = (key?: string) => async (session: UnlockedSession) => {
    await wait(delayMs);
    if (storage.fail) throw new Error('disk full');
    const { version } = storage.current;
    if (session.envelopeMeta.iv !== String(version)) throw new RevisionConflictError();
    storage.current = {
      entries: entriesOf(session)!,
      key: key ?? (session.key as unknown as string),
      version: version + 1,
    };
    return toSession(storage.current);
  };
  const save = vi.fn(saveWith());
  const load = vi.fn(async (session: UnlockedSession) =>
    session.envelopeMeta.iv === String(storage.current.version)
      ? session
      : toSession(storage.current),
  );
  const onChange = vi.fn();
  const onFailedChange = vi.fn();
  const onStale = vi.fn();
  const queue = new SaveQueue({ save, load, onChange, onFailedChange, onStale, ...handlers });
  queue.open(toSession(storage.current));
  return { queue, storage, save, saveWith, load, onChange, onFailedChange, onStale };
}

describe('SaveQueue', () => {
  it('never runs two writes at once and stores every edit', async () => {
    let running = 0;
    let maxRunning = 0;
    const { queue, storage, save } = setUp();
    const original = save.getMockImplementation()!;
    save.mockImplementation(async (session) => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await wait(5);
      running -= 1;
      return original(session);
    });

    void queue.edit(add('1'));
    await Promise.resolve();
    void queue.edit(add('2'));
    void queue.edit(add('3'));
    expect(entriesOf(queue.session)).toEqual(['1', '2', '3']);

    expect(await queue.flush()).toBe(true);
    expect(maxRunning).toBe(1);
    expect(storage.current.entries).toEqual(['1', '2', '3']);
    // The third edit was already part of the second write
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('reports a failed save without rejecting and stores it on retry', async () => {
    const { queue, storage, onFailedChange } = setUp();
    storage.fail = true;
    expect(await queue.edit(add('a'))).toBe(false);
    expect(queue.hasFailed).toBe(true);
    expect(onFailedChange).toHaveBeenLastCalledWith(true);

    storage.fail = false;
    expect(await queue.retry()).toBe(true);
    expect(storage.current.entries).toEqual(['a']);
    expect(queue.hasFailed).toBe(false);
    expect(onFailedChange).toHaveBeenLastCalledWith(false);
  });

  it('clears the failure as soon as a later edit is stored', async () => {
    const { queue, storage } = setUp();
    storage.fail = true;
    await queue.edit(add('a'));
    storage.fail = false;

    expect(await queue.edit(add('b'))).toBe(true);
    expect(queue.hasFailed).toBe(false);
    expect(storage.current.entries).toEqual(['a', 'b']);
  });

  it('flush waits for edits added meanwhile and gives failed ones one more attempt', async () => {
    const { queue, storage } = setUp({ delayMs: 5 });
    void queue.edit(add('early'));
    const flushed = queue.flush();
    void queue.edit(add('late'));
    expect(await flushed).toBe(true);
    expect(storage.current.entries).toEqual(['early', 'late']);

    storage.fail = true;
    await queue.edit(add('retried'));
    storage.fail = false;
    expect(await queue.flush()).toBe(true);
    expect(storage.current.entries).toEqual(['early', 'late', 'retried']);
  });

  it.each([
    ['stored', false],
    ['failing', true],
  ])('flush also covers a %s edit made while it retries', async (_label, lateFails) => {
    const { queue, storage, save } = setUp();
    const original = save.getMockImplementation()!;
    // Write 1 is the failed one, write 2 its retry and write 3 the late edit
    let late: Promise<boolean> | undefined;
    save.mockImplementation(async (session) => {
      const write = save.mock.calls.length;
      if (write === 2) late = queue.edit(add('late'));
      storage.fail = write === 1 || (write === 3 && lateFails);
      return original(session);
    });
    await queue.edit(add('early'));

    expect(await queue.flush()).toBe(!lateFails);
    expect(await late).toBe(!lateFails);
    expect(storage.current.entries.includes('late')).toBe(!lateFails);
    expect(queue.hasFailed).toBe(lateFails);
  });

  it('flush does not repeat a write that fails while it is waiting', async () => {
    const { queue, storage, save } = setUp();
    storage.fail = true;
    void queue.edit(add('a'));
    expect(await queue.flush()).toBe(false);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('reports an outdated session once, without offering a retry', async () => {
    const save = vi.fn(async () => {
      throw new StaleSessionError();
    });
    const { queue, onFailedChange, onStale } = setUp({ save });

    expect(await queue.edit(add('a'))).toBe(false);
    expect(onStale).toHaveBeenCalledTimes(1);
    expect(onFailedChange).not.toHaveBeenCalled();
    expect(queue.hasUnsaved).toBe(false);

    // Nothing is left to save, so the user can sign out
    expect(await queue.flush()).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('passes on the error of an exclusive task and keeps saving afterwards', async () => {
    const { queue, save } = setUp();
    await expect(
      queue.runExclusive(async () => {
        throw new Error('wrong password');
      }),
    ).rejects.toThrow('wrong password');
    expect(await queue.edit(add('a'))).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('drops unsaved edits when another session is opened', async () => {
    const { queue, storage, save } = setUp();
    storage.fail = true;
    await queue.edit(add('a'));
    expect(await queue.flush()).toBe(false);

    queue.open(null);
    save.mockClear();
    expect(queue.hasFailed).toBe(false);
    expect(await queue.flush()).toBe(true);
    expect(await queue.edit(add('b'))).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it('ignores the outcome of a write for a session that was left', async () => {
    const { queue, storage, onFailedChange } = setUp({ delayMs: 10 });
    storage.fail = true;
    const saving = queue.edit(add('a'));
    await wait(2);
    const next = toSession({ entries: ['other user'], key: 'other', version: 7 });
    queue.open(next);

    expect(await saving).toBe(false);
    expect(queue.session).toBe(next);
    expect(onFailedChange).not.toHaveBeenCalled();
  });
});

describe('SaveQueue with several tabs', () => {
  it('repeats the edits on the newest version instead of overwriting it', async () => {
    const { queue, storage, onChange } = setUp();
    storage.saveElsewhere('other tab');
    expect(await queue.edit(add('mine'))).toBe(true);

    expect(storage.current.entries).toEqual(['other tab', 'mine']);
    expect(entriesOf(onChange.mock.lastCall![0])).toEqual(['other tab', 'mine']);
    // The next save is based on the new version, so there is no further conflict
    expect(await queue.edit(add('more'))).toBe(true);
    expect(storage.current.entries).toEqual(['other tab', 'mine', 'more']);
  });

  it('keeps an edit made while the newest version is being loaded', async () => {
    const { queue, storage, load } = setUp();
    const original = load.getMockImplementation()!;
    load.mockImplementation(async (session) => {
      await wait(10);
      return original(session);
    });
    storage.saveElsewhere('other tab');
    const first = queue.edit(add('1'));
    await wait(5);
    void queue.edit(add('2'));

    expect(await first).toBe(true);
    expect(await queue.flush()).toBe(true);
    expect(storage.current.entries).toEqual(['other tab', '1', '2']);
  });

  it('gives up after a few attempts and keeps the edit for a retry', async () => {
    const { queue, storage, save, onFailedChange } = setUp();
    const original = save.getMockImplementation()!;
    let busy = true;
    save.mockImplementation(async (session) => {
      if (busy) storage.saveElsewhere('busy tab');
      return original(session);
    });
    expect(await queue.edit(add('mine'))).toBe(false);
    expect(save).toHaveBeenCalledTimes(5);
    expect(onFailedChange).toHaveBeenLastCalledWith(true);

    busy = false;
    expect(await queue.retry()).toBe(true);
    expect(storage.current.entries.at(-1)).toBe('mine');
  });

  it('applies failed edits to a refreshed version without calling them saved', async () => {
    const { queue, storage } = setUp();
    storage.fail = true;
    await queue.edit(add('mine'));
    storage.saveElsewhere('other tab');

    await queue.refresh();
    expect(entriesOf(queue.session)).toEqual(['other tab', 'mine']);
    expect(queue.hasFailed).toBe(true);
    expect(queue.hasUnsaved).toBe(true);
    expect(storage.current.entries).toEqual(['other tab']);

    storage.fail = false;
    expect(await queue.retry()).toBe(true);
    expect(storage.current.entries).toEqual(['other tab', 'mine']);
  });

  it('refresh changes nothing if up to date, survives read errors and reports a lost profile', async () => {
    const { queue, load, onChange, onStale, onFailedChange } = setUp();
    await queue.refresh();
    expect(onChange).not.toHaveBeenCalled();

    load.mockRejectedValueOnce(new Error('UnknownError'));
    await queue.refresh();
    expect(onStale).not.toHaveBeenCalled();
    expect(onFailedChange).not.toHaveBeenCalled();

    load.mockRejectedValueOnce(new StaleSessionError());
    await queue.refresh();
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it('stores a new key together with edits made here and elsewhere meanwhile', async () => {
    const { queue, storage, saveWith } = setUp({ delayMs: 5 });
    storage.fail = true;
    await queue.edit(add('failed before'));
    storage.fail = false;

    const deriveKey = vi.fn(async () => {
      await wait(10);
      storage.saveElsewhere('other tab');
      return 'new';
    });
    const task = queue.runExclusive(async () => {
      const key = await deriveKey();
      await queue.store(saveWith(key));
    });
    await wait(5);
    void queue.edit(add('while deriving'));
    await wait(8);
    void queue.edit(add('while writing'));

    await task;
    expect(queue.hasFailed).toBe(false);
    expect(queue.session?.key).toBe('new');
    expect(await queue.flush()).toBe(true);
    expect(storage.current).toMatchObject({
      key: 'new',
      entries: ['other tab', 'failed before', 'while deriving', 'while writing'],
    });
    expect(deriveKey).toHaveBeenCalledTimes(1);
  });
});
