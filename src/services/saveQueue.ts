import type { UserProfileData } from '../types/models';
import type { UnlockedSession } from './profileService';
import { RevisionConflictError, StaleSessionError } from './storage/StorageAdapter';

/**
 * Changes the profile. It may run again on a newer version if another browser tab has saved
 * meanwhile, so it must not depend on anything that changes, like new IDs or drafts.
 */
export type ProfileEdit = (current: UserProfileData) => UserProfileData;

/** Stores a session based on the version in its envelope and resolves to what was stored */
export type SaveSession = (session: UnlockedSession) => Promise<UnlockedSession>;

export interface SaveQueueHandlers {
  save: SaveSession;
  /** Loads the newest stored version, or returns the same session if it is up to date */
  load: SaveSession;
  /** The profile or its key has changed. The envelope alone changes with every save. */
  onChange?: (session: UnlockedSession) => void;
  onFailedChange?: (failed: boolean) => void;
  onStale?: () => void;
}

/** Tabs that keep saving at the same time must not hold each other up forever */
const MAX_SAVE_ATTEMPTS = 5;

/**
 * Holds the open profile and serializes its encrypted writes, so rapid edits never race each
 * other.
 *
 * - Edits apply at once. They are also kept until they are stored, which makes a failed save
 *   recoverable by `retry()`, `flush()`, or simply the next edit.
 * - If another tab has saved in the meantime, the newest version is loaded and the kept edits
 *   are applied to it, so no tab overwrites the changes of another.
 * - Returned promises never reject: they resolve to `false` when storing failed, and
 *   `onFailedChange` reports the current state so the UI can offer a retry.
 * - A `StaleSessionError` can never be solved by a retry. It drops the edits and is reported
 *   through `onStale` instead.
 * - Password change, restore and deletion use `runExclusive()`, so no write overlaps them.
 */
export class SaveQueue {
  private readonly handlers: SaveQueueHandlers;
  /** Newest profile in memory, with the key and envelope of the version it is based on */
  private current: UnlockedSession | null = null;
  private unsavedEdits: ProfileEdit[] = [];
  /** Changes with every `open()`, so work for an earlier session can tell that it is over */
  private generation = 0;
  private tail: Promise<boolean> = Promise.resolve(true);
  private failed = false;

  constructor(handlers: SaveQueueHandlers) {
    this.handlers = handlers;
  }

  get session(): UnlockedSession | null {
    return this.current;
  }

  /** True while the most recent write attempt failed and its changes are still unsaved. */
  get hasFailed(): boolean {
    return this.failed;
  }

  /** True while there are changes that have not been stored yet. */
  get hasUnsaved(): boolean {
    return this.unsavedEdits.length > 0;
  }

  /** Switches to another stored session, or to none, and drops unsaved edits. */
  open(session: UnlockedSession | null): void {
    this.generation += 1;
    this.current = session;
    this.unsavedEdits = [];
    this.setFailed(false);
  }

  /** Applies an edit at once and queues a write. */
  edit(edit: ProfileEdit): Promise<boolean> {
    if (!this.current) return Promise.resolve(false);
    const next = { ...this.current, profile: edit(this.current.profile) };
    this.unsavedEdits.push(edit);
    this.change(next);
    return this.scheduleWrite();
  }

  /** Attempts to store the kept edits again after a failure. */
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

    return !this.hasUnsaved;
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
   * Loads what another tab may have stored. Unsaved edits are applied to it and stay unsaved.
   * Never rejects: after a read error, the next edit or refresh tries again.
   */
  async refresh(): Promise<void> {
    const { generation } = this;
    try {
      await this.runExclusive(() => this.rebase(generation));
    } catch (error) {
      if (error instanceof StaleSessionError) this.reportStale(generation);
    }
  }

  /**
   * Stores the newest profile, including unsaved edits, and rejects if that fails. Only to be
   * called inside `runExclusive()`, with a `save` that may also change the key.
   */
  async store(save: SaveSession): Promise<void> {
    const { generation } = this;
    for (let attempt = 1; this.current && generation === this.generation; attempt += 1) {
      const session = this.current;
      const editCount = this.unsavedEdits.length;
      try {
        const stored = await save(session);
        if (generation !== this.generation) return;
        // Edits made during the write stay unsaved; their own write is already queued
        this.unsavedEdits.splice(0, editCount);
        const next = { ...this.current, key: stored.key, envelopeMeta: stored.envelopeMeta };
        if (stored.key === session.key) this.current = next;
        else this.change(next);
        this.setFailed(false);
        return;
      } catch (error) {
        if (!(error instanceof RevisionConflictError) || attempt === MAX_SAVE_ATTEMPTS) throw error;
        await this.rebase(generation);
      }
    }
  }

  private scheduleWrite(): Promise<boolean> {
    this.tail = this.tail.then(() => this.writeUnsaved());
    return this.tail;
  }

  private async writeUnsaved(): Promise<boolean> {
    // An earlier queued write already stored these edits
    if (!this.hasUnsaved) return true;

    const { generation } = this;
    try {
      await this.store(this.handlers.save);
      return true;
    } catch (error) {
      if (error instanceof StaleSessionError) this.reportStale(generation);
      // Stay silent if the edits were discarded while the write was running
      else if (generation === this.generation) this.setFailed(true);
      return false;
    }
  }

  /** Replaces the profile with the newest stored version and applies unsaved edits to it. */
  private async rebase(generation: number): Promise<void> {
    if (!this.current || generation !== this.generation) return;
    const before = this.current;
    const loaded = await this.handlers.load(before);
    if (loaded === before || generation !== this.generation) return;
    // Includes edits made while loading
    const profile = this.unsavedEdits.reduce((current, edit) => edit(current), loaded.profile);
    this.change({ ...loaded, profile });
  }

  private reportStale(generation: number): void {
    // Otherwise the session has already been replaced or signed out
    if (generation !== this.generation) return;
    this.unsavedEdits = [];
    this.setFailed(false);
    this.handlers.onStale?.();
  }

  private change(session: UnlockedSession): void {
    this.current = session;
    this.handlers.onChange?.(session);
  }

  private setFailed(failed: boolean): void {
    if (this.failed === failed) return;
    this.failed = failed;
    this.handlers.onFailedChange?.(failed);
  }
}
