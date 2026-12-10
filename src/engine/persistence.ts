import { type IDBPDatabase, type IDBPObjectStore, openDB } from 'idb';
import { newId } from './board';
import { type BoardRecord, parseBoard } from './serialize';

export const DB_NAME = 'hands';
const DB_VERSION = 1;

export type PersistStatus = 'pending' | 'ok' | 'unavailable' | 'quota' | 'error';

/**
 * One stored image. `blob` normally; `data` (raw bytes) where the engine refuses Blobs in
 * IndexedDB — Safari/WebKit private and ephemeral sessions fail with "Error preparing Blob/File
 * data to be stored in object store".
 */
interface BlobRow {
  key: string;
  blob?: Blob;
  data?: ArrayBuffer;
  type: string;
  size: number;
  addedAt: number;
}

const isBlobStorageRefused = (err: unknown): boolean =>
  err instanceof Error && /blob|file/i.test(err.message) && /prepar|store|serializ/i.test(err.message);

export interface LoadResult {
  record: BoardRecord | null;
  /** Human-readable problem found while loading (corrupt record, dropped items…). */
  warning: string | null;
}

export interface BoardSummary {
  id: string;
  name: string;
  updatedAt: number;
  itemCount: number;
}

function isQuota(err: unknown): boolean {
  return (
    err instanceof DOMException &&
    (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED')
  );
}

function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  const { promise, resolve, reject } = Promise.withResolvers<T>();
  const timer = setTimeout(() => reject(new Error(msg)), ms);
  p.then(resolve, reject).finally(() => clearTimeout(timer));
  return promise;
}

type StoreName = 'boards' | 'blobs' | 'meta';
type Store<M extends IDBTransactionMode> = IDBPObjectStore<unknown, [StoreName], StoreName, M>;

/**
 * Runs requests in their own transaction and always observes its completion. idb's shortcut
 * methods (`db.get`, `db.getAll`…) leave a read transaction's `done` promise unobserved, so any
 * abort (e.g. WebKit refusing a value) surfaced as an unhandled `AbortError` rejection.
 */
async function inTx<T, M extends IDBTransactionMode>(
  db: IDBPDatabase,
  store: StoreName,
  mode: M,
  fn: (s: Store<M>) => Promise<T>,
): Promise<T> {
  const tx = db.transaction(store, mode);
  const [value] = await Promise.all([fn(tx.store), tx.done]);
  return value;
}

const idbGet = (db: IDBPDatabase, store: StoreName, key: string): Promise<unknown> =>
  inTx(db, store, 'readonly', (s) => s.get(key));
const idbGetAll = (db: IDBPDatabase, store: StoreName): Promise<unknown[]> => inTx(db, store, 'readonly', (s) => s.getAll());
const idbGetAllKeys = (db: IDBPDatabase, store: StoreName): Promise<IDBValidKey[]> =>
  inTx(db, store, 'readonly', (s) => s.getAllKeys());
const idbPut = (db: IDBPDatabase, store: StoreName, value: unknown, key?: string): Promise<IDBValidKey> =>
  inTx(db, store, 'readwrite', (s) => s.put(value, key));
const idbDelete = (db: IDBPDatabase, store: StoreName, key: string): Promise<void> =>
  inTx(db, store, 'readwrite', (s) => s.delete(key));

/**
 * Autosave of the board (debounced) and image blobs to IndexedDB. Every failure degrades to
 * in-memory operation and is reported once through `onError`; nothing here throws to callers.
 */
export class Persistence {
  private db: IDBPDatabase | null = null;
  status: PersistStatus = 'pending';
  boardId = '';
  boardName = 'Board';
  createdAt = Date.now();
  private saveTimer: number | undefined;
  private inflight = new Set<Promise<unknown>>();
  private reportedQuota = false;
  /** Set once the engine refused a Blob value; images are then stored as raw bytes. */
  private blobsAsBytes = false;
  /** Produces the record to save (wired by the app). */
  snapshot: (() => BoardRecord) | null = null;
  onError: ((message: string) => void) | null = null;
  /** Called when saving works again after a write failure (not after IndexedDB was unavailable). */
  onRecovered: (() => void) | null = null;

  async open(): Promise<void> {
    try {
      if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is not available');
      this.db = await withTimeout(
        openDB(DB_NAME, DB_VERSION, {
          upgrade(db) {
            if (!db.objectStoreNames.contains('boards')) db.createObjectStore('boards', { keyPath: 'id' });
            if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs', { keyPath: 'key' });
            if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
          },
          blocked: () => {
            /* another tab holds an old version; we time out below */
          },
        }),
        4000,
        'Opening local storage timed out',
      );
      this.status = 'ok';
    } catch (err) {
      this.db = null;
      this.status = 'unavailable';
      this.onError?.(`Local storage is unavailable, so this board won't be saved (${errMsg(err)}).`);
    }
  }

  get available(): boolean {
    return this.db !== null;
  }

  /**
   * Loads the current board. `fresh` ignores (and replaces) whatever is stored. A storage backend
   * that stops answering degrades to in-memory mode instead of blocking boot.
   */
  async loadCurrent(fresh = false): Promise<LoadResult> {
    this.boardId = newId('board');
    const db = this.db;
    if (!db) return { record: null, warning: null };
    try {
      return await withTimeout(this.readCurrent(db, fresh), 5000, 'Local storage did not respond');
    } catch (err) {
      this.db = null;
      this.status = 'unavailable';
      this.onError?.(`Local storage is unavailable, so this board won't be saved (${errMsg(err)}).`);
      return { record: null, warning: null };
    }
  }

  private async readCurrent(db: IDBPDatabase, fresh: boolean): Promise<LoadResult> {
    try {
      const pointer: unknown = await idbGet(db, 'meta', 'currentBoard');
      if (typeof pointer === 'string' && pointer) {
        this.boardId = pointer;
        if (fresh) return { record: null, warning: null };
        const res = await this.readBoard(db, pointer);
        if (res.record || res.warning) return res;
        // The pointer names a board that no longer exists: reopen the most recent one, if any.
        return await this.reopenLatest(db, fresh, null);
      }
      if (pointer === undefined) return await this.reopenLatest(db, fresh, null);
      // Anything else is a damaged pointer. Keep it for manual recovery and reopen the most
      // recently saved board rather than silently orphaning it behind an empty one.
      await idbPut(db, 'meta', pointer, `corrupt:${Date.now()}`).catch(() => undefined);
      return await this.reopenLatest(db, fresh, 'The saved board index was damaged.');
    } catch (err) {
      return { record: null, warning: `The saved board could not be loaded (${errMsg(err)}).` };
    }
  }

  /**
   * Makes the most recently updated readable board current (or a new board when there is none)
   * and loads it. `problem`, when set, is reported together with what was done about it.
   */
  private async reopenLatest(db: IDBPDatabase, fresh: boolean, problem: string | null): Promise<LoadResult> {
    let latest: BoardRecord | null = null;
    let unreadable = 0;
    for (const raw of await idbGetAll(db, 'boards')) {
      const p = parseBoard(raw);
      if (!p.board) unreadable++;
      else if (!latest || p.board.updatedAt > latest.updatedAt) latest = p.board;
    }
    if (!latest) {
      await idbPut(db, 'meta', this.boardId, 'currentBoard');
      const why = problem ?? (unreadable ? `The saved board${unreadable === 1 ? '' : 's'} could not be read.` : null);
      return { record: null, warning: why && `${why} Starting a new board.` };
    }
    this.boardId = latest.id;
    await idbPut(db, 'meta', latest.id, 'currentBoard');
    const note = problem && `${problem} Reopened your most recent board, “${latest.name}”.`;
    if (fresh) return { record: null, warning: note };
    const res = await this.readBoard(db, latest.id);
    return { record: res.record, warning: [note, res.warning].filter(Boolean).join(' ') || null };
  }

  private async readBoard(db: IDBPDatabase, id: string): Promise<LoadResult> {
    const raw: unknown = await idbGet(db, 'boards', id);
    if (raw === undefined) return { record: null, warning: null };
    const parsed = parseBoard(raw);
    if (!parsed.board) {
      // Keep the unreadable record for manual recovery, start fresh.
      await idbPut(db, 'meta', raw, `corrupt:${Date.now()}`).catch(() => undefined);
      await idbDelete(db, 'boards', id).catch(() => undefined);
      this.boardId = newId('board');
      await idbPut(db, 'meta', this.boardId, 'currentBoard').catch(() => undefined);
      return { record: null, warning: `The saved board could not be read (${parsed.error}). Starting a new one.` };
    }
    this.boardName = parsed.board.name;
    this.createdAt = parsed.board.createdAt;
    return {
      record: parsed.board,
      warning: parsed.dropped
        ? `${parsed.dropped} damaged item${parsed.dropped === 1 ? '' : 's'} could not be restored.`
        : null,
    };
  }

  // ── multiple boards ────────────────────────────────────────────────────

  /** In-memory boards when IndexedDB is unavailable (switching still works within the tab). */
  private readonly mem = new Map<string, BoardRecord>();

  async listBoards(): Promise<BoardSummary[]> {
    const recs: unknown[] = [];
    if (this.db) {
      try {
        recs.push(...(await idbGetAll(this.db, 'boards')));
      } catch {
        /* fall through with what we have */
      }
    } else recs.push(...this.mem.values());
    const out: BoardSummary[] = [];
    for (const r of recs) {
      const p = parseBoard(r);
      if (p.board) out.push({ id: p.board.id, name: p.board.name, updatedAt: p.board.updatedAt, itemCount: p.board.items.length });
    }
    if (!out.some((b) => b.id === this.boardId)) {
      out.push({ id: this.boardId, name: this.boardName, updatedAt: Date.now(), itemCount: 0 });
    }
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** Makes `id` the current board and loads it. */
  async openBoard(id: string): Promise<LoadResult> {
    this.boardId = id;
    if (!this.db) {
      const rec = this.mem.get(id) ?? null;
      if (rec) {
        this.boardName = rec.name;
        this.createdAt = rec.createdAt;
      }
      return { record: rec, warning: null };
    }
    try {
      await withTimeout(idbPut(this.db, 'meta', id, 'currentBoard'), 5000, 'storage did not respond');
      return await withTimeout(this.readBoard(this.db, id), 5000, 'storage did not respond');
    } catch (err) {
      return { record: null, warning: `That board could not be opened (${errMsg(err)}).` };
    }
  }

  /** Starts a new, empty current board (saved on the next save). */
  newBoard(name: string): string {
    this.boardId = newId('board');
    this.boardName = name;
    this.createdAt = Date.now();
    return this.boardId;
  }

  async deleteBoard(id: string): Promise<void> {
    this.mem.delete(id);
    if (!this.db) return;
    try {
      await idbDelete(this.db, 'boards', id);
    } catch (err) {
      this.fail(err);
    }
  }

  /** Stores a complete board record (import). */
  async putBoard(rec: BoardRecord): Promise<void> {
    if (!this.db) {
      this.mem.set(rec.id, rec);
      return;
    }
    try {
      await idbPut(this.db, 'boards', rec);
    } catch (err) {
      this.fail(err);
    }
  }

  async getBlob(key: string): Promise<Blob | null> {
    if (!this.db) return null;
    try {
      const row = (await idbGet(this.db, 'blobs', key)) as BlobRow | undefined;
      if (row?.blob instanceof Blob) return row.blob;
      if (row?.data instanceof ArrayBuffer) return new Blob([row.data], { type: row.type });
      return null;
    } catch {
      return null;
    }
  }

  /** Stores an image blob (idempotent per key). Resolves true when it is safely stored. */
  putBlob(key: string, blob: Blob): Promise<boolean> {
    const db = this.db;
    if (!db) return Promise.resolve(false);
    const p = (async () => {
      try {
        await this.writeBlob(db, key, blob);
        return true;
      } catch (err) {
        if (this.blobsAsBytes || !isBlobStorageRefused(err)) {
          this.fail(err);
          return false;
        }
        // This engine cannot store Blobs: store raw bytes from now on.
        this.blobsAsBytes = true;
        try {
          await this.writeBlob(db, key, blob);
          return true;
        } catch (err2) {
          this.fail(err2);
          return false;
        }
      }
    })();
    this.track(p);
    return p;
  }

  private async writeBlob(db: IDBPDatabase, key: string, blob: Blob): Promise<void> {
    // Bytes are read before the transaction opens: awaiting anything else inside it would let it
    // auto-commit.
    const data = this.blobsAsBytes ? await blob.arrayBuffer() : undefined;
    const tx = db.transaction('blobs', 'readwrite');
    // tx.done is awaited alongside the requests: a failed request aborts the transaction, and
    // an unobserved tx.done would surface as an unhandled rejection.
    const write = (async () => {
      if (await tx.store.getKey(key)) return;
      const row: BlobRow = data
        ? { key, data, type: blob.type, size: blob.size, addedAt: Date.now() }
        : { key, blob, type: blob.type, size: blob.size, addedAt: Date.now() };
      await tx.store.put(row);
    })();
    await Promise.all([write, tx.done]);
  }

  /** Debounced board save. */
  scheduleSave(delay = 400): void {
    if (!this.db) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      void this.saveNow();
    }, delay);
  }

  saveNow(): Promise<void> {
    const db = this.db;
    if (!this.snapshot) return Promise.resolve();
    if (!db) {
      const rec = this.snapshot();
      this.mem.set(rec.id, rec);
      return Promise.resolve();
    }
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    const rec = this.snapshot();
    const p = (async () => {
      try {
        const tx = db.transaction(['boards', 'meta'], 'readwrite');
        await Promise.all([tx.objectStore('boards').put(rec), tx.objectStore('meta').put(rec.id, 'currentBoard'), tx.done]);
        if (this.status === 'error' || this.status === 'quota') this.onRecovered?.();
        this.status = 'ok';
        this.reportedQuota = false;
      } catch (err) {
        this.fail(err);
      }
    })();
    this.track(p);
    return p;
  }

  /** Writes everything pending (board incl. camera, blobs) and waits for completion. */
  async flush(): Promise<void> {
    // Wait for blob writes first so the board never references a blob that is not stored.
    while (this.inflight.size) await Promise.all([...this.inflight]);
    await this.saveNow();
    while (this.inflight.size) await Promise.all([...this.inflight]);
  }

  /** Deletes blobs not referenced by `keep` (call after load; keep must include undo history refs). */
  async collectGarbage(keep: Set<string>): Promise<void> {
    const db = this.db;
    if (!db) return;
    try {
      const keys = await idbGetAllKeys(db, 'blobs');
      const boards = await idbGetAll(db, 'boards');
      for (const b of boards) {
        const parsed = parseBoard(b);
        for (const it of parsed.board?.items ?? []) keep.add(it.src);
      }
      const tx = db.transaction('blobs', 'readwrite');
      const deletes: Promise<void>[] = [];
      for (const k of keys) if (typeof k === 'string' && !keep.has(k)) deletes.push(tx.store.delete(k));
      await Promise.all([...deletes, tx.done]);
    } catch {
      /* best effort */
    }
  }

  private track(p: Promise<unknown>): void {
    this.inflight.add(p);
    const done = () => void this.inflight.delete(p);
    p.then(done, done);
  }

  private fail(err: unknown): void {
    if (isQuota(err)) {
      this.status = 'quota';
      if (!this.reportedQuota) {
        this.reportedQuota = true;
        this.onError?.('Storage is full — recent changes are kept in this tab but not saved. Remove some images or free up disk space.');
      }
      return;
    }
    this.status = 'error';
    this.onError?.(`Saving failed: ${errMsg(err)}`);
  }
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
