import { beforeEach, describe, expect, it } from 'vitest';
import { Editor } from './editor';

let ed: Editor;

beforeEach(() => {
  ed = new Editor();
  ed.setViewport(1000, 800);
});

const add = (x = 0, y = 0): string => ed.addImages([{ src: 'a', width: 200, height: 100 }], { x, y })[0]!;
const item = (id: string) => ed.board.get(id);
const zOrder = (): string[] => ed.board.order().map((i) => i.id);

describe('add / delete / undo / redo', () => {
  it('adding is one undo step that undo removes and redo restores', () => {
    const id = add(10, 20);
    expect(ed.board.size).toBe(1);
    expect(item(id)).toMatchObject({ x: 10, y: 20, width: 200, height: 100, scale: 1, rotation: 0 });
    expect(ed.board.selection).toEqual([id]);
    expect(ed.history.undoLabel).toBe('Add image');

    ed.undo();
    expect(ed.board.size).toBe(0);
    expect(ed.history.canUndo).toBe(false);
    expect(ed.history.redoLabel).toBe('Add image');

    ed.redo();
    expect(item(id)).toMatchObject({ x: 10, y: 20 });
    expect(ed.board.selection).toEqual([id]);
    expect(ed.history.canRedo).toBe(false);
  });

  it('adding several images is a single step', () => {
    const ids = ed.addImages([
      { src: 'a', width: 100, height: 100 },
      { src: 'b', width: 100, height: 100 },
      { src: 'c', width: 100, height: 100 },
    ]);
    expect(ids).toHaveLength(3);
    expect(ed.history.undoLabel).toBe('Add 3 images');
    ed.undo();
    expect(ed.board.size).toBe(0);
  });

  it('delete removes items and undo brings them back with identical data', () => {
    const a = add(0, 0);
    const b = add(500, 0);
    const snapshot = { ...item(a)! };
    expect(ed.deleteItems([a, b])).toBe(2);
    expect(ed.board.size).toBe(0);
    expect(ed.history.undoLabel).toBe('Delete 2 items');
    ed.undo();
    expect(ed.board.size).toBe(2);
    expect(item(a)).toEqual(snapshot);
    expect(new Set(ed.board.selection)).toEqual(new Set([a, b]));
  });

  it('undo/redo with empty stacks are no-ops', () => {
    ed.undo();
    ed.redo();
    expect(ed.history.canUndo).toBe(false);
    expect(ed.history.canRedo).toBe(false);
  });

  it('a new commit clears the redo stack', () => {
    const a = add();
    ed.nudge([a], 10, 0);
    ed.undo();
    expect(ed.history.canRedo).toBe(true);
    ed.nudge([a], 0, 5);
    expect(ed.history.canRedo).toBe(false);
    ed.redo();
    expect(item(a)).toMatchObject({ x: 0, y: 5 });
  });
});

describe('transactions', () => {
  it('coalesces many touches and mutations into one entry', () => {
    const a = add();
    const b = add(400, 0);
    const before = ed.history.version;
    ed.beginTransaction('Move');
    for (let i = 1; i <= 50; i++) {
      ed.touchItem(a);
      ed.touchItem(b);
      item(a)!.x = i;
      item(b)!.y = i;
    }
    ed.commitTransaction();
    expect(ed.history.version).toBe(before + 1);
    expect(ed.history.undoLabel).toBe('Move');
    ed.undo();
    expect(item(a)!.x).toBe(0);
    expect(item(b)!.y).toBe(0);
    // A single undo reverted everything: the next entry is the second add.
    expect(ed.history.undoLabel).toBe('Add image');
    ed.redo();
    expect(item(a)!.x).toBe(50);
    expect(item(b)!.y).toBe(50);
  });

  it('a transaction with no net change records nothing', () => {
    const a = add();
    ed.beginTransaction('Move');
    ed.touchItem(a);
    item(a)!.x = 99;
    item(a)!.x = 0;
    ed.commitTransaction();
    expect(ed.history.undoLabel).toBe('Add image');
  });

  it('cancel restores every touched item and records nothing', () => {
    const a = add(5, 6);
    ed.beginTransaction('Move');
    ed.touchItem(a);
    item(a)!.x = 1000;
    item(a)!.scale = 3;
    ed.cancelTransaction();
    expect(item(a)).toMatchObject({ x: 5, y: 6, scale: 1 });
    expect(ed.history.undoLabel).toBe('Add image');
    expect(ed.history.inTransaction).toBe(false);
  });

  it('cancel removes items created inside the transaction', () => {
    ed.beginTransaction('Add');
    const ids = ed.addImages([{ src: 'x', width: 10, height: 10 }], { x: 0, y: 0 });
    expect(ed.board.size).toBe(1);
    ed.cancelTransaction();
    expect(ed.board.get(ids[0]!)).toBeUndefined();
    expect(ed.history.canUndo).toBe(false);
  });

  it('nested transact joins the outer step and keeps the outer label', () => {
    const a = add();
    const b = add(400, 0);
    ed.transact('Outer', () => {
      ed.nudge([a], 10, 0);
      ed.transact('Inner', () => ed.nudge([b], 0, 10));
      expect(ed.history.inTransaction).toBe(true);
    });
    expect(ed.history.inTransaction).toBe(false);
    expect(ed.history.undoLabel).toBe('Outer');
    ed.undo();
    expect(item(a)!.x).toBe(0);
    expect(item(b)!.y).toBe(0);
    expect(ed.history.undoLabel).toBe('Add image');
  });

  it('touch outside a transaction throws', () => {
    const a = add();
    expect(() => ed.touchItem(a)).toThrow();
  });

  it('undo while a transaction is open commits it first', () => {
    const a = add();
    ed.beginTransaction('Move');
    ed.touchItem(a);
    item(a)!.x = 77;
    ed.undo();
    expect(item(a)!.x).toBe(0);
    expect(ed.history.redoLabel).toBe('Move');
  });
});

describe('reorder', () => {
  let a: string;
  let b: string;
  let c: string;
  let d: string;
  beforeEach(() => {
    a = add(0, 0);
    b = add(300, 0);
    c = add(600, 0);
    d = add(900, 0);
  });

  it('front / back move the set to the ends, keeping relative order', () => {
    ed.reorder([a, c], 'front');
    expect(zOrder()).toEqual([b, d, a, c]);
    ed.reorder([c, d], 'back');
    expect(zOrder()).toEqual([d, c, b, a]);
    expect(ed.board.order().map((i) => i.z)).toEqual([0, 1, 2, 3]);
  });

  it('forward / backward step one place, without passing other selected items', () => {
    ed.reorder([b], 'forward');
    expect(zOrder()).toEqual([a, c, b, d]);
    ed.reorder([b, d], 'forward'); // b's upper neighbour d is selected too: neither moves
    expect(zOrder()).toEqual([a, c, b, d]);
    ed.reorder([c], 'backward');
    expect(zOrder()).toEqual([c, a, b, d]);
    ed.reorder([c], 'backward');
    expect(zOrder()).toEqual([c, a, b, d]);
  });

  it('is undoable as one step and changes hit testing', () => {
    // Overlap all four at the same spot.
    ed.transact('Stack', () => {
      for (const id of [a, b, c, d]) {
        ed.touchItem(id);
        item(id)!.x = 0;
      }
    });
    expect(ed.board.hitTest(0, 0)!.id).toBe(d);
    ed.reorder([a], 'front');
    expect(ed.board.hitTest(0, 0)!.id).toBe(a);
    expect(ed.history.undoLabel).toBe('Bring to front');
    ed.undo();
    expect(zOrder()).toEqual([a, b, c, d]);
    expect(ed.board.hitTest(0, 0)!.id).toBe(d);
  });
});

describe('duplicate', () => {
  it('creates offset, unlocked copies on top, selected, as one step', () => {
    const a = add(0, 0);
    ed.toggleLock([a]);
    const [copy] = ed.duplicate([a]);
    expect(copy).toBeDefined();
    expect(copy).not.toBe(a);
    expect(item(copy!)).toMatchObject({ x: 24, y: 24, locked: false, src: 'a', width: 200, height: 100 });
    expect(item(copy!)!.z).toBeGreaterThan(item(a)!.z);
    expect(ed.board.selection).toEqual([copy]);
    expect(ed.history.undoLabel).toBe('Duplicate');
    ed.undo();
    expect(item(copy!)).toBeUndefined();
    expect(ed.board.size).toBe(1);
  });

  it('offsets by 24 screen px regardless of zoom', () => {
    const a = add(0, 0);
    ed.camera.set(0, 0, 2);
    const [copy] = ed.duplicate([a]);
    expect(item(copy!)).toMatchObject({ x: 12, y: 12 });
  });
});

describe('toggleLock', () => {
  it('locked items cannot be deleted, nudged or edited, but can be unlocked', () => {
    const a = add(0, 0);
    ed.toggleLock([a]);
    expect(item(a)!.locked).toBe(true);
    expect(ed.history.undoLabel).toBe('Lock');

    expect(ed.deleteItems([a])).toBe(0);
    expect(item(a)).toBeDefined();
    ed.nudge([a], 50, 50);
    expect(item(a)).toMatchObject({ x: 0, y: 0 });
    ed.toggleFlip([a], 'x');
    expect(item(a)!.flipX).toBe(false);
    expect(ed.history.undoLabel).toBe('Lock');
    expect(ed.movableSelection()).toEqual([]);

    ed.toggleLock([a]);
    expect(item(a)!.locked).toBe(false);
    expect(ed.history.undoLabel).toBe('Unlock');
    expect(ed.deleteItems([a])).toBe(1);
  });

  it('mixed selection locks all; delete skips only the locked ones', () => {
    const a = add(0, 0);
    const b = add(400, 0);
    ed.toggleLock([a]);
    ed.toggleLock([a, b]); // some unlocked → lock all
    expect(item(a)!.locked && item(b)!.locked).toBe(true);
    ed.toggleLock([b]);
    expect(ed.deleteItems([a, b])).toBe(1);
    expect(item(a)).toBeDefined();
    expect(item(b)).toBeUndefined();
  });
});
