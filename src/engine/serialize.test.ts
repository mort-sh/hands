import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { ItemData } from './board';
import { Persistence } from './persistence';
import { BOARD_VERSION, parseBoard, parseItem, serializeBoard } from './serialize';

const item = (id: string, z: number, extra: Partial<ItemData> = {}): ItemData => ({
  id,
  kind: 'image',
  src: `sha_${id}`,
  x: 10 * z,
  y: -5,
  width: 400,
  height: 300,
  scale: 0.5,
  rotation: 0.3,
  z,
  flipX: false,
  flipY: true,
  locked: false,
  opacity: 0.8,
  grayscale: false,
  ...extra,
});

describe('serializeBoard / parseBoard', () => {
  it('round-trips items (sorted by z) and camera exactly', () => {
    const rec = serializeBoard(
      { id: 'b1', name: 'Refs', createdAt: 1 },
      [item('b', 1, { name: 'two.png' }), item('a', 0)],
      { x: -100, y: 50, zoom: 2 },
      42,
    );
    expect(rec.items.map((i) => i.id)).toEqual(['a', 'b']);
    const parsed = parseBoard(JSON.parse(JSON.stringify(rec)));
    expect(parsed.error).toBeNull();
    expect(parsed.dropped).toBe(0);
    expect(parsed.board).toEqual(rec);
  });

  it('drops invalid items individually and renumbers z contiguously', () => {
    const raw = {
      version: BOARD_VERSION,
      id: 'b',
      camera: { x: 0, y: 0, zoom: 1 },
      items: [item('a', 5), { id: 'bad', x: 'nope' }, item('c', 9), item('a', 7), null, item('d', 1, { width: -3 })],
    };
    const { board, dropped } = parseBoard(raw);
    expect(dropped).toBe(4);
    expect(board!.items.map((i) => [i.id, i.z])).toEqual([
      ['a', 0],
      ['c', 1],
    ]);
  });

  it('sanitises out-of-range values instead of rejecting the item', () => {
    const it = parseItem({ ...item('a', 0), opacity: 7, scale: -1, rotation: Number.NaN, locked: 'yes' });
    expect(it).toMatchObject({ opacity: 1, scale: 1, rotation: 0, locked: false });
  });

  it('rejects unreadable records with a reason', () => {
    expect(parseBoard(null).board).toBeNull();
    expect(parseBoard({ version: 99, id: 'x' }).error).toMatch(/version/);
    expect(parseBoard({ version: BOARD_VERSION }).error).toMatch(/id/);
  });

  it('falls back to a default camera when the stored one is invalid', () => {
    const { board } = parseBoard({ version: BOARD_VERSION, id: 'b', camera: { x: 1, y: 2, zoom: 0 }, items: [] });
    expect(board!.camera).toEqual({ x: 1, y: 2, zoom: 1 });
  });
});

describe('Persistence (IndexedDB)', () => {
  it('saves and restores the current board and its blobs', async () => {
    const p = new Persistence();
    await p.open();
    expect(p.available).toBe(true);
    const first = await p.loadCurrent();
    expect(first.record).toBeNull();
    const items = [item('a', 0)];
    p.snapshot = () => serializeBoard({ id: p.boardId, name: 'B', createdAt: 1 }, items, { x: 3, y: 4, zoom: 1.5 });
    const blob = new Blob(['png-bytes'], { type: 'image/png' });
    void p.putBlob('sha_a', blob);
    p.scheduleSave();
    await p.flush();

    const q = new Persistence();
    await q.open();
    const res = await q.loadCurrent();
    expect(res.warning).toBeNull();
    expect(res.record!.items).toEqual(items);
    expect(res.record!.camera).toEqual({ x: 3, y: 4, zoom: 1.5 });
    const back = await q.getBlob('sha_a');
    expect(back?.size).toBe(blob.size);
  });

  it('replaces a corrupt record with a fresh board and reports it', async () => {
    const p = new Persistence();
    await p.open();
    await p.loadCurrent();
    p.snapshot = () => ({ version: 99, id: p.boardId }) as never;
    await p.saveNow();
    const q = new Persistence();
    await q.open();
    const res = await q.loadCurrent();
    expect(res.record).toBeNull();
    expect(res.warning).toMatch(/could not be read/);
    expect(q.boardId).not.toBe(p.boardId);
  });
});
