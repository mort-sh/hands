import { describe, expect, it } from 'vitest';
import { DOCK_MIN_TRAVEL, DragDock } from './dock';

/** Three 64 px targets in a row at the bottom of a 1000×800 viewport. */
const RECTS = [0, 1, 2].map((i) => ({ left: 400 + i * 72, top: 720, right: 464 + i * 72, bottom: 784 }));

function shown(): DragDock {
  const d = new DragDock();
  d.begin(100, 100);
  d.update(100, 100 + DOCK_MIN_TRAVEL, 0, 0);
  d.setRects(RECTS);
  return d;
}

describe('DragDock (§12.9.1)', () => {
  it('appears only once the drag has travelled 48 px, and only when enabled', () => {
    const d = new DragDock();
    d.begin(100, 100);
    d.update(140, 100, 0, 0);
    expect(d.store.get().visible).toBe(false);
    d.update(100 + DOCK_MIN_TRAVEL, 100, 16, 0);
    expect(d.store.get().visible).toBe(true);
    // Travel is the furthest distance reached: coming back keeps it shown.
    d.update(100, 100, 32, 0);
    expect(d.store.get().visible).toBe(true);
    expect(d.end()).toBeNull();
    expect(d.store.get()).toEqual({ visible: false, hover: null, armed: false });

    const off = new DragDock();
    off.settings = { enabled: false, armMs: 250 };
    off.begin(0, 0);
    off.update(300, 0, 0, 0);
    expect(off.store.get().visible).toBe(false);
  });

  it('hover needs the cursor inside (pointer) or within the magnet (hand); arming takes armMs on the same target', () => {
    const d = shown();
    d.update(432, 700, 0, 0); // 20 px above delete: outside for the pointer
    expect(d.store.get().hover).toBeNull();
    d.update(432, 700, 10, 24); // inside the hand magnet
    expect(d.store.get()).toMatchObject({ hover: 'delete', armed: false });
    expect(d.over).toBe(true);
    d.update(432, 700, 259, 24);
    expect(d.store.get().armed).toBe(false);
    d.update(432, 700, 260, 24);
    expect(d.store.get().armed).toBe(true);
    // Moving to the next target restarts the arming clock.
    d.update(504, 750, 270, 24);
    expect(d.store.get()).toMatchObject({ hover: 'duplicate', armed: false });
    d.update(504, 750, 530, 24);
    expect(d.end()).toBe('duplicate');
  });

  it('the nearest target wins inside the magnet; leaving disarms; an unarmed release is a normal drop', () => {
    const d = shown();
    d.update(467, 750, 0, 24); // 3 px right of delete, 5 px left of duplicate
    expect(d.store.get().hover).toBe('delete');
    d.update(467, 750, 300, 24);
    expect(d.store.get().armed).toBe(true);
    d.update(467, 600, 310, 24);
    expect(d.store.get()).toMatchObject({ hover: null, armed: false });
    expect(d.over).toBe(false);
    d.update(576, 750, 320, 24);
    expect(d.store.get().hover).toBe('back');
    expect(d.end()).toBeNull();
  });

  it('armMs 0 arms on arrival; no hit-testing before the chrome has measured the targets', () => {
    const d = new DragDock();
    d.settings = { enabled: true, armMs: 0 };
    d.begin(0, 0);
    d.update(0, 100, 0, 0);
    d.update(432, 750, 10, 0);
    expect(d.store.get().hover).toBeNull(); // rects not measured yet
    d.setRects(RECTS);
    d.update(432, 750, 20, 0);
    expect(d.store.get()).toMatchObject({ hover: 'delete', armed: true });
    expect(d.end()).toBe('delete');
  });
});
