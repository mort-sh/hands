import { type Board, cloneItem, type ItemData, itemsEqual } from './board';

interface Change {
  before: ItemData | null;
  after: ItemData | null;
}

export interface HistoryEntry {
  label: string;
  changes: Map<string, Change>;
}

/**
 * Snapshot-diff command history. Every mutation of an item happens inside a transaction; the
 * first touch of an item in a transaction captures its "before" state, commit captures "after".
 * Gestures keep one transaction open for their whole duration, so a drag coalesces into one step.
 */
export class History {
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];
  private tx: { label: string; before: Map<string, ItemData | null>; depth: number } | null = null;
  /** Bumped whenever canUndo/canRedo/labels may have changed. */
  version = 0;

  constructor(
    private readonly board: Board,
    readonly limit = 300,
  ) {}

  get inTransaction(): boolean {
    return this.tx !== null;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
  get undoLabel(): string | null {
    return this.undoStack.at(-1)?.label ?? null;
  }
  get redoLabel(): string | null {
    return this.redoStack.at(-1)?.label ?? null;
  }

  begin(label: string): void {
    if (this.tx) {
      this.tx.depth++;
      return;
    }
    this.tx = { label, before: new Map(), depth: 1 };
  }

  /** Records the before-state of `id` (null = did not exist) if not yet captured. */
  touch(id: string): void {
    const tx = this.tx;
    if (!tx) throw new Error('History.touch outside a transaction');
    if (tx.before.has(id)) return;
    const it = this.board.get(id);
    tx.before.set(id, it ? cloneItem(it) : null);
  }

  /** Renames the open transaction (e.g. a move that became a two-hand transform). */
  relabel(label: string): void {
    if (this.tx) this.tx.label = label;
  }

  /** Commits the transaction. Returns true if an undoable entry was recorded. */
  commit(): boolean {
    const tx = this.tx;
    if (!tx) return false;
    if (--tx.depth > 0) return false;
    this.tx = null;
    const changes = new Map<string, Change>();
    for (const [id, before] of tx.before) {
      const cur = this.board.get(id);
      const after = cur ? cloneItem(cur) : null;
      if (before === null && after === null) continue;
      if (before && after && itemsEqual(before, after)) continue;
      changes.set(id, { before, after });
    }
    if (changes.size === 0) return false;
    this.undoStack.push({ label: tx.label, changes });
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack.length = 0;
    this.version++;
    return true;
  }

  /** The entry on top of the undo stack (the one the last commit recorded), or null. */
  get lastEntry(): HistoryEntry | null {
    return this.undoStack.at(-1) ?? null;
  }

  /**
   * Re-opens `entry` — which must still be on top of the undo stack — as the open transaction, so
   * the next commit records ONE step from its original before-state (a drag resumed after a short
   * release). Returns false (nothing changed) if it is no longer on top or a transaction is open.
   */
  reopen(entry: HistoryEntry): boolean {
    if (this.tx || this.undoStack.at(-1) !== entry) return false;
    this.undoStack.pop();
    const before = new Map<string, ItemData | null>();
    for (const [id, c] of entry.changes) before.set(id, c.before);
    this.tx = { label: entry.label, before, depth: 1 };
    this.version++;
    return true;
  }

  /** Aborts the transaction, restoring every touched item to its before-state. */
  cancel(): void {
    const tx = this.tx;
    if (!tx) return;
    this.tx = null;
    for (const [id, before] of tx.before) this.applySnap(id, before);
  }

  undo(): HistoryEntry | null {
    if (this.tx) this.commit();
    const e = this.undoStack.pop();
    if (!e) return null;
    for (const [id, c] of e.changes) this.applySnap(id, c.before);
    this.redoStack.push(e);
    this.restoreSelection(e, 'before');
    this.version++;
    return e;
  }

  redo(): HistoryEntry | null {
    if (this.tx) this.commit();
    const e = this.redoStack.pop();
    if (!e) return null;
    for (const [id, c] of e.changes) this.applySnap(id, c.after);
    this.undoStack.push(e);
    this.restoreSelection(e, 'after');
    this.version++;
    return e;
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this.tx = null;
    this.version++;
  }

  /** Every blob key referenced anywhere in history (so blobs are not garbage-collected). */
  referencedSrcs(into: Set<string>): Set<string> {
    for (const stack of [this.undoStack, this.redoStack])
      for (const e of stack)
        for (const c of e.changes.values()) {
          if (c.before) into.add(c.before.src);
          if (c.after) into.add(c.after.src);
        }
    return into;
  }

  private applySnap(id: string, snap: ItemData | null): void {
    if (snap) this.board.put(snap);
    else this.board.remove(id);
  }

  private restoreSelection(e: HistoryEntry, side: 'before' | 'after'): void {
    const ids: string[] = [];
    for (const [id, c] of e.changes) if (c[side] && this.board.get(id)) ids.push(id);
    this.board.setSelection(ids);
  }
}
