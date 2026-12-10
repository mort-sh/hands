import { describe, expect, it } from 'vitest';
import { packBoard, safeFileName, unpackBoard } from '../app/exporter';
import { cropPatch, type ItemData } from './board';
import { fitCamera } from './camera';
import { Editor } from './editor';
import { chooseEvictions } from './imageStore';
import { boxAabb } from './math';
import { serializeBoard } from './serialize';

const base: ItemData = {
  id: 'a',
  kind: 'image',
  src: 'sha_aaaa',
  x: 100,
  y: 50,
  width: 400,
  height: 200,
  scale: 0.5,
  rotation: 0,
  z: 0,
  flipX: false,
  flipY: false,
  locked: false,
  opacity: 1,
  grayscale: false,
};

/** World position of source pixel (sx, sy) for an item (inverse of the renderer's transform). */
function sourceToWorld(it: ItemData, sx: number, sy: number) {
  const v = it.crop ?? { x: 0, y: 0, width: it.width, height: it.height };
  const lx = (sx - (v.x + v.width / 2)) * (it.flipX ? -1 : 1) * it.scale;
  const ly = (sy - (v.y + v.height / 2)) * (it.flipY ? -1 : 1) * it.scale;
  const c = Math.cos(it.rotation);
  const s = Math.sin(it.rotation);
  return { x: it.x + lx * c - ly * s, y: it.y + lx * s + ly * c };
}

describe('cropPatch', () => {
  for (const variant of [
    {},
    { rotation: 0.7 },
    { flipX: true },
    { flipY: true, rotation: -1.2, scale: 1.7 },
  ] as Partial<ItemData>[]) {
    it(`keeps image content in place (${JSON.stringify(variant)})`, () => {
      const it = { ...base, ...variant };
      const before = sourceToWorld(it, 250, 120);
      const next = { ...it, ...cropPatch(it, { x: 100, y: 40, width: 200, height: 120 }) };
      expect(next.width).toBe(200);
      expect(next.height).toBe(120);
      expect(next.crop).toEqual({ x: 100, y: 40, width: 200, height: 120, srcWidth: 400, srcHeight: 200 });
      const after = sourceToWorld(next as ItemData, 250, 120);
      expect(after.x).toBeCloseTo(before.x, 9);
      expect(after.y).toBeCloseTo(before.y, 9);
    });
  }

  it('clamps to the source and drops the crop when it covers everything', () => {
    const cropped = { ...base, ...cropPatch(base, { x: -50, y: 150, width: 900, height: 300 }) } as ItemData;
    expect(cropped.crop).toBeUndefined();
    expect(cropped.width).toBe(400);
    expect(cropped.x).toBeCloseTo(base.x, 9);
    const inner = { ...base, ...cropPatch(base, { x: 350, y: 180, width: 100, height: 100 }) } as ItemData;
    expect(inner.crop).toMatchObject({ x: 300, y: 100, width: 100, height: 100 });
  });

  it('is undoable as one step through the editor and survives reset', () => {
    const ed = new Editor();
    ed.setViewport(1000, 800);
    const [id] = ed.addImages([{ src: 's', width: 400, height: 200 }], { x: 0, y: 0, width: 400 });
    ed.setCrop(id!, { x: 0, y: 0, width: 200, height: 200 });
    expect(ed.board.get(id!)!.width).toBe(200);
    expect(ed.history.undoLabel).toBe('Crop');
    ed.setCrop(id!, null);
    expect(ed.board.get(id!)!.crop).toBeUndefined();
    expect(ed.board.get(id!)!.x).toBeCloseTo(0, 9);
    ed.undo();
    expect(ed.board.get(id!)!.crop).toMatchObject({ width: 200 });
    ed.undo();
    expect(ed.board.get(id!)!.crop).toBeUndefined();
  });
});

function editorWith(rects: [number, number, number, number][]) {
  const ed = new Editor();
  ed.setViewport(1200, 800);
  const ids = rects.map(([x, y, w, h], i) => ed.addImages([{ src: `s${i}`, width: w, height: h }], { x, y, width: w })[0]!);
  ed.select(ids);
  return { ed, ids, box: (id: string) => boxAabb(ed.board.get(id)!, { x: 0, y: 0, width: 0, height: 0 }) };
}

describe('align / distribute / arrange / match', () => {
  it('aligns left edges and bottom edges to the selection bounds (one undo step each)', () => {
    const { ed, ids, box } = editorWith([
      [0, 0, 100, 50],
      [300, 200, 80, 120],
      [-200, 90, 60, 40],
    ]);
    ed.align(ids, 'left');
    for (const id of ids) expect(box(id).x).toBeCloseTo(-230, 9);
    ed.align(ids, 'bottom');
    const bottoms = ids.map((id) => box(id).y + box(id).height);
    for (const b of bottoms) expect(b).toBeCloseTo(260, 9);
    ed.undo();
    ed.undo();
    expect(box(ids[1]!).x).toBeCloseTo(260, 9);
  });

  it('distributes with equal gaps, keeping the outer items fixed', () => {
    const { ed, ids, box } = editorWith([
      [0, 0, 100, 50],
      [130, 0, 40, 50],
      [600, 0, 100, 50],
    ]);
    ed.distribute(ids, 'h');
    const [a, b, c] = ids.map(box);
    expect(a!.x).toBeCloseTo(-50, 9);
    expect(c!.x).toBeCloseTo(550, 9);
    const gap1 = b!.x - (a!.x + a!.width);
    const gap2 = c!.x - (b!.x + b!.width);
    expect(gap1).toBeCloseTo(gap2, 9);
  });

  it('arrange packs items without overlaps around the previous centre', () => {
    const { ed, ids, box } = editorWith([
      [0, 0, 300, 200],
      [10, 10, 200, 300],
      [20, 20, 150, 150],
      [900, 900, 400, 100],
    ]);
    const before = { x: 0, y: 0, width: 0, height: 0 };
    ed.board.bounds(before, ids);
    ed.arrange(ids);
    const boxes = ids.map(box);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const p = boxes[i]!;
        const q = boxes[j]!;
        const overlap = p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;
        expect(overlap).toBe(false);
      }
    const after = { x: 0, y: 0, width: 0, height: 0 };
    ed.board.bounds(after, ids);
    expect(after.x + after.width / 2).toBeCloseTo(before.x + before.width / 2, 6);
    expect(after.width * after.height).toBeLessThan(before.width * before.height);
    expect(ed.history.undoLabel).toBe('Arrange');
  });

  it('match heights scales the others to the first item’s displayed height', () => {
    const { ed, ids, box } = editorWith([
      [0, 0, 100, 80],
      [300, 0, 50, 200],
    ]);
    ed.normalizeSize(ids, 'height');
    expect(box(ids[1]!).height).toBeCloseTo(box(ids[0]!).height, 9);
  });
});

describe('fitCamera with chrome insets', () => {
  it('centres the rect in the free area between insets', () => {
    const c = fitCamera({ x: 0, y: 0, width: 100, height: 100 }, 1000, 800, { top: 100, right: 0, bottom: 100, left: 200 }, 1);
    expect(c.zoom).toBe(1);
    // rect centre (50,50) lands at the free-area centre (600, 400)
    expect((50 - c.x) * c.zoom).toBeCloseTo(600, 9);
    expect((50 - c.y) * c.zoom).toBeCloseTo(400, 9);
  });
});

describe('chooseEvictions (bitmap LRU)', () => {
  const MB = 1024 * 1024;
  it('evicts least recently used first until under the target', () => {
    const entries = [
      { key: 'old', bytes: 40 * MB, lastUsed: 1000 },
      { key: 'mid', bytes: 40 * MB, lastUsed: 5000 },
      { key: 'new', bytes: 40 * MB, lastUsed: 9000 },
    ];
    expect(chooseEvictions(entries, 120 * MB, 60 * MB, 20000)).toEqual(['old', 'mid']);
    expect(chooseEvictions(entries, 120 * MB, 200 * MB, 20000)).toEqual([]);
  });

  it('never evicts something used in the last minIdleMs (on screen)', () => {
    const entries = [
      { key: 'visible', bytes: 100 * MB, lastUsed: 9900 },
      { key: 'idle', bytes: 10 * MB, lastUsed: 100 },
    ];
    expect(chooseEvictions(entries, 110 * MB, 10 * MB, 10000, 1500)).toEqual(['idle']);
  });
});

describe('board file round-trip', () => {
  it('packs items, camera and blobs, and unpacks them identically', async () => {
    const items: ItemData[] = [
      { ...base, id: 'i1', src: 'sha_0001', crop: { x: 10, y: 10, width: 100, height: 50, srcWidth: 400, srcHeight: 200 }, width: 100, height: 50 },
      { ...base, id: 'i2', src: 'sha_0002', z: 1, name: 'two.png' },
    ];
    const rec = serializeBoard({ id: 'b1', name: 'Refs / 2026', createdAt: 5 }, items, { x: 1, y: 2, zoom: 0.5 }, 7);
    const blobs: Record<string, Blob> = {
      sha_0001: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
      sha_0002: new Blob([new Uint8Array([4, 5])], { type: 'image/jpeg' }),
    };
    const { bytes, missing } = await packBoard(rec, async (k) => blobs[k] ?? null);
    expect(missing).toBe(0);
    const un = unpackBoard(bytes);
    expect(un.board).toEqual(rec);
    expect(un.dropped).toBe(0);
    expect([...un.blobs.keys()].sort()).toEqual(['sha_0001', 'sha_0002']);
    expect(new Uint8Array(await un.blobs.get('sha_0001')!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    expect(un.blobs.get('sha_0002')!.type).toBe('image/jpeg');
  });

  it('drops items whose image is missing and rejects non-board input', async () => {
    const rec = serializeBoard({ id: 'b', name: 'B', createdAt: 1 }, [{ ...base, src: 'sha_missing' }], { x: 0, y: 0, zoom: 1 });
    const { bytes, missing } = await packBoard(rec, async () => null);
    expect(missing).toBe(1);
    const un = unpackBoard(bytes);
    expect(un.board!.items).toEqual([]);
    expect(un.dropped).toBe(1);
    expect(() => unpackBoard(new Uint8Array([1, 2, 3, 4]))).toThrow(/isn’t a Hands board/);
  });

  it('makes safe file names', () => {
    expect(safeFileName('a/b:c*?\u0001')).toBe('a b c');
    expect(safeFileName('   ')).toBe('board');
  });
});
