import { IDBFactory } from 'fake-indexeddb';
import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ItemData } from './board';
import { DB_NAME, Persistence } from './persistence';
import { serializeBoard } from './serialize';

const item: ItemData = {
  id: 'i1',
  kind: 'image',
  src: 'sha_0001',
  x: 0,
  y: 0,
  width: 100,
  height: 50,
  scale: 1,
  rotation: 0,
  z: 0,
  flipX: false,
  flipY: false,
  locked: false,
  opacity: 1,
  grayscale: false,
};

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);
// Node's process (the app's tsconfig has no Node types).
const nodeProcess = (globalThis as unknown as { process: { on(e: string, f: (r: unknown) => void): void; off(e: string, f: (r: unknown) => void): void } }).process;

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
  unhandled.length = 0;
  nodeProcess.on('unhandledRejection', onUnhandled);
});
afterEach(() => {
  nodeProcess.off('unhandledRejection', onUnhandled);
});

/** Seeds a board record and an arbitrary `meta.currentBoard` value directly. */
async function seed(pointer: unknown, boards: unknown[]): Promise<void> {
  const db = await openDB(DB_NAME, 1, {
    upgrade(d) {
      d.createObjectStore('boards', { keyPath: 'id' });
      d.createObjectStore('blobs', { keyPath: 'key' });
      d.createObjectStore('meta');
    },
  });
  for (const b of boards) await db.put('boards', b);
  if (pointer !== undefined) await db.put('meta', pointer, 'currentBoard');
  db.close();
}

const board = (id: string, name: string, updatedAt: number) =>
  serializeBoard({ id, name, createdAt: 1 }, [item], { x: 0, y: 0, zoom: 1 }, updatedAt);

async function boot(): Promise<{ p: Persistence; errors: string[] }> {
  const p = new Persistence();
  const errors: string[] = [];
  p.onError = (m) => errors.push(m);
  await p.open();
  return { p, errors };
}

describe('loading the current board', () => {
  it('a damaged board pointer reopens the most recent board and reports it', async () => {
    await seed({ junk: true }, [board('b-old', 'Old', 10), board('b-new', 'Latest', 20)]);
    const { p } = await boot();
    const res = await p.loadCurrent();
    expect(res.record?.id).toBe('b-new');
    expect(res.record?.items).toHaveLength(1);
    expect(res.warning).toMatch(/index was damaged.*“Latest”/);
    expect(p.boardId).toBe('b-new');
    // The pointer is repaired: the next boot is silent.
    const again = await (await boot()).p.loadCurrent();
    expect(again).toMatchObject({ record: { id: 'b-new' }, warning: null });
  });

  it('a damaged pointer with no readable board starts a new board and reports it', async () => {
    await seed('', [{ id: 'x', junk: 1 }]);
    const { p } = await boot();
    const res = await p.loadCurrent();
    expect(res.record).toBeNull();
    expect(res.warning).toMatch(/damaged.*Starting a new board/);
  });

  it('a garbage string pointer and only unreadable boards: new board, and the loss is reported', async () => {
    await seed('ÿØÿà-not-json-{{{', [{ id: 'b1', v: 'junk' }]);
    const res = await (await boot()).p.loadCurrent();
    expect(res.record).toBeNull();
    expect(res.warning).toMatch(/could not be read.*Starting a new board/);
  });

  it('a pointer to a board that no longer exists reopens the latest board silently', async () => {
    await seed('gone', [board('b1', 'One', 5)]);
    const res = await (await boot()).p.loadCurrent();
    expect(res).toMatchObject({ record: { id: 'b1' }, warning: null });
  });

  it('first run: no pointer, no boards → empty board, no warning', async () => {
    const res = await (await boot()).p.loadCurrent();
    expect(res).toEqual({ record: null, warning: null });
  });
});

describe('storage failures', () => {
  it('IndexedDB missing: reports once and keeps boards in memory', async () => {
    const saved = globalThis.indexedDB;
    // @ts-expect-error simulating a browser without IndexedDB
    delete globalThis.indexedDB;
    try {
      const { p, errors } = await boot();
      expect(p.available).toBe(false);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toMatch(/unavailable/);
      p.snapshot = () => board('m1', 'Mem', 1);
      await p.saveNow();
      expect((await p.listBoards()).map((b) => b.id)).toContain('m1');
    } finally {
      globalThis.indexedDB = saved;
    }
  });

  it('an engine that refuses Blob values: images are stored as bytes, with no unhandled rejection', async () => {
    const { p, errors } = await boot();
    // WebKit ephemeral sessions reject Blob values with this message and abort the transaction.
    const realPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (value && typeof value === 'object' && (value as { blob?: unknown }).blob instanceof Blob) {
        // As in WebKit, the failed request takes its transaction down with it (tx.done rejects).
        this.transaction.abort();
        throw new DOMException('Error preparing Blob/File data to be stored in object store', 'DataError');
      }
      return realPut.call(this, value, key);
    };
    try {
      const ok = await p.putBlob('sha_0001', new Blob([new Uint8Array([7, 8, 9])], { type: 'image/png' }));
      expect(ok).toBe(true);
      const back = await p.getBlob('sha_0001');
      expect(back?.type).toBe('image/png');
      expect([...new Uint8Array(await back!.arrayBuffer())]).toEqual([7, 8, 9]);
      expect(errors).toEqual([]);
    } finally {
      IDBObjectStore.prototype.put = realPut;
    }
    // Node reports unhandled rejections after the microtask queue drains: one macrotask turn is enough.
    await new Promise((r) => setTimeout(r, 0));
    expect(unhandled).toEqual([]);
  });
});
