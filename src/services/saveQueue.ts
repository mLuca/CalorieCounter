import type { UnlockedSession } from './profileService';
import { StaleSessionError } from './storage/StorageAdapter';

/**
 * Serializes encrypted profile writes so rapid edits never race each other.
 *
 * - Every write stores a complete session snapshot, so only the newest unsaved snapshot
 *   has to be written. It is kept until a write succeeds, which makes a failed save
 *   recoverable by `retry()`, `flush()`, or simply the next edit.
 * - Returned promises never reject: they resolve to `false` when storing failed, and
 *   `onFailedChange` reports the current state so the UI can offer a retry.
 * - A `StaleSessionError` can never be solved by a retry. It drops the changes and is reported
 *   through `onStale` instead.
 * - Password change, restore and deletion use `runExclusive()`, so no write overlaps them.
 */
export class SaveQueue {
  private readonly save: (session: UnlockedSession) => Promise<unknown>;
  private readonly onFailedChange: (failed: boolean) => void;
  private readonly onStale: () => void;
  private unsaved: UnlockedSession | null = null;
  private tail: Promise<boolean> = Promise.resolve(true);
  private failed = false;

  constructor(
    save: (session: UnlockedSession) => Promise<unknown>,
    onFailedChange: (failed: boolean) => void = () => {},
    onStale: () => void = () => {},
  ) {
    this.save = save;
    this.onFailedChange = onFailedChange;
    this.onStale = onStale;
  }

  /** True while the most recent write attempt failed and its changes are still unsaved. */
  get hasFailed(): boolean {
    return this.failed;
  }

  /** True while there are changes that have not been stored yet. */
  get hasUnsaved(): boolean {
    return this.unsaved !== null;
  }

  enqueue(session: UnlockedSession): Promise<boolean> {
    this.unsaved = session;
    return this.scheduleWrite();
  }

  /** Attempts to store the retained snapshot again after a failure. */
  retry(): Promise<boolean> {
    return this.scheduleWrite();
  }

  /**
   * Gives previously failed changes one more attempt, then waits for all queued writes.
   * The attempt is queued first so that edits made while it runs are waited for as well.
   * Resolves to `true` only when nothing is left unsaved.
   */
  async flush(): Promise<boolean> {
    if (this.failed) void this.scheduleWrite();

    let awaited: Promise<boolean>;
    do {
      awaited = this.tail;
      await awaited;
    } while (awaited !== this.tail);

    return this.unsaved === null;
  }

  /**
   * Runs `task` once all earlier writes have finished and holds back later ones until it is
   * done. Unlike writes, the returned promise rejects when the task fails.
   */
  runExclusive<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task);
    this.tail = result.then(
      () => true,
      () => false,
    );
    return result;
  }

  /**
   * To be called inside `runExclusive()` after `stored` was written with a new key. Edits made
   * meanwhile still carry the old key, so they are moved to the new one before being written.
   */
  adoptKey(stored: UnlockedSession): void {
    if (!this.unsaved) return;
    if (this.unsaved.profile === stored.profile) {
      // Earlier failed changes were part of what has just been stored
      this.discard();
      return;
    }
    this.unsaved = { ...stored, profile: this.unsaved.profile };
  }

  /** Drops unsaved changes, e.g. after the user chose to sign out without saving. */
  discard(): void {
    this.unsaved = null;
    this.setFailed(false);
  }

  private scheduleWrite(): Promise<boolean> {
    this.tail = this.tail.then(() => this.writeUnsaved());
    return this.tail;
  }

  private async writeUnsaved(): Promise<boolean> {
    const snapshot = this.unsaved;
    // An earlier queued write already stored this (or a newer) snapshot
    if (!snapshot) return true;

    try {
      await this.save(snapshot);
    } catch (error) {
      if (error instanceof StaleSessionError) {
        // Without unsaved changes the session has already been replaced or signed out
        if (this.unsaved !== null) {
          this.discard();
          this.onStale();
        }
        return false;
      }
      // Stay silent if the changes were discarded while the write was running
      if (this.unsaved !== null) this.setFailed(true);
      return false;
    }

    // Keep `unsaved` when a newer edit arrived meanwhile; its own write is already queued
    if (this.unsaved === snapshot) this.unsaved = null;
    this.setFailed(false);
    return true;
  }

  private setFailed(failed: boolean): void {
    if (this.failed === failed) return;
    this.failed = failed;
    this.onFailedChange(failed);
  }
}
