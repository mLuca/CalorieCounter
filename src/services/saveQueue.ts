import type { UnlockedSession } from './profileService';

/**
 * Serializes encrypted profile writes so rapid edits never race each other.
 *
 * - Every write stores a complete session snapshot, so only the newest unsaved snapshot
 *   has to be written. It is kept until a write succeeds, which makes a failed save
 *   recoverable by `retry()`, `flush()`, or simply the next edit.
 * - Returned promises never reject: they resolve to `false` when storing failed, and
 *   `onFailedChange` reports the current state so the UI can offer a retry.
 */
export class SaveQueue {
  private readonly save: (session: UnlockedSession) => Promise<unknown>;
  private readonly onFailedChange: (failed: boolean) => void;
  private unsaved: UnlockedSession | null = null;
  private tail: Promise<boolean> = Promise.resolve(true);
  private failed = false;

  constructor(
    save: (session: UnlockedSession) => Promise<unknown>,
    onFailedChange: (failed: boolean) => void = () => {},
  ) {
    this.save = save;
    this.onFailedChange = onFailedChange;
  }

  /** True while the most recent write attempt failed and its changes are still unsaved. */
  get hasFailed(): boolean {
    return this.failed;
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
    } catch {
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
