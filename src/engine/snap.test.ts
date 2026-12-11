import { beforeEach, describe, expect, it } from 'vitest';
import { Editor, ItemTransformSession } from './editor';
import { boxAabb, type Rect } from './math';

let ed: Editor;
let session: ItemTransformSession;

beforeEach(() => {
  ed = new Editor();
  ed.setViewport(1000, 800);
  ed.camera.set(0, 0, 1);
  session = new ItemTransformSession(ed);
});

/** Adds a w×h item centred at (x, y) and returns its id (selection cleared). */
function add(x: number, y: number, w = 100, h = 100): string {
  const id = ed.addImages([{ src: 'a', width: w, height: h }], { x, y, width: w })[0]!;
  ed.clearSelection();
  return id;
}
const aabb = (id: string): Rect => boxAabb(ed.board.get(id)!, { x: 0, y: 0, width: 0, height: 0 });
const guides = () => ed.snapGuides.list.slice(0, ed.snapGuides.count).map((g) => ({ ...g }));

/** Starts a move session on `id` as a drag would (selected, transaction open). */
function startMove(id: string, source: 'pointer' | 'hand' = 'pointer'): void {
  ed.select([id]);
  ed.beginTransaction('Move');
  session.start([id], source);
}

describe('translation snap', () => {
  it('snaps the nearest edge within the screen-px threshold and draws a guide spanning both items', () => {
    add(100, 100); // x 50..150, y 50..150
    const m = add(400, 400);
    startMove(m);
    // Left edge raw: 350 − 296 = 54 → 4 px from 50 (≤ 6) → snaps to 50.
    session.translate(-296, -100);
    expect(aabb(m).x).toBeCloseTo(50, 9);
    const g = guides().filter((x) => x.kind === 'align' && x.axis === 'x');
    expect(g.length).toBeGreaterThan(0);
    expect(g[0]).toMatchObject({ pos: 50, from: 50, to: 350 });
  });

  it('threshold is in screen px: at zoom 2 a 4-world-unit gap (8 px) does not snap', () => {
    add(100, 100);
    const m = add(400, 400);
    ed.camera.set(0, 0, 2);
    startMove(m);
    session.translate(-296, -100);
    expect(aabb(m).x).toBeCloseTo(54, 9);
    expect(guides().some((g) => g.axis === 'x')).toBe(false);
  });

  it('per axis and nearest wins (centre beats a farther edge)', () => {
    add(100, 100); // lines x: 50, 100, 150
    const m = add(400, 400, 60, 60); // half 30
    startMove(m);
    // Raw centre x = 400 − 297 = 103 (3 from 100); left = 73 (23 from 50); right = 133 (17 from 150).
    session.translate(-297, 0);
    expect(ed.board.get(m)!.x).toBeCloseTo(100, 9);
    expect(ed.board.get(m)!.y).toBeCloseTo(400, 9); // nothing near on y
  });

  it('sticky hysteresis: holds until 1.5× the threshold, then lets go', () => {
    add(100, 100);
    const m = add(400, 400);
    startMove(m);
    session.translate(-296, 0); // left 54 → snapped to 50
    expect(aabb(m).x).toBeCloseTo(50, 9);
    session.translate(-292, 0); // raw left 58: 8 px away (> 6, ≤ 9) → still held
    expect(aabb(m).x).toBeCloseTo(50, 9);
    session.translate(-290, 0); // raw 60: 10 px → released
    expect(aabb(m).x).toBeCloseTo(60, 9);
    session.translate(-292, 0); // 8 px again but not snapped any more → free
    expect(aabb(m).x).toBeCloseTo(58, 9);
  });

  it('hand input uses the larger hand threshold', () => {
    add(100, 100);
    const m = add(400, 400);
    startMove(m, 'hand');
    session.translate(-292, 0); // 8 px: beyond 6 (pointer) but within 10 (hand)
    expect(aabb(m).x).toBeCloseTo(50, 9);
  });

  it('snapping off, or suspended with ⌘/Ctrl, moves exactly by the drag delta and draws nothing', () => {
    add(100, 100);
    const m = add(400, 400);
    ed.snapSettings.enabled = false;
    startMove(m);
    session.translate(-296, -100);
    expect(aabb(m).x).toBeCloseTo(54, 9);
    expect(ed.snapGuides.count).toBe(0);
    ed.snapSettings.enabled = true;
    ed.snapSuspended = true;
    session.translate(-296, -100);
    expect(aabb(m).x).toBeCloseTo(54, 9);
    expect(ed.snapGuides.count).toBe(0);
    ed.snapSuspended = false;
    session.translate(-296, -100);
    expect(aabb(m).x).toBeCloseTo(50, 9);
  });

  it('a multi-selection snaps by its bounding box; selected and moving items are not candidates', () => {
    add(100, 100); // candidate, lines 50/100/150
    const a = add(400, 400);
    const b = add(600, 400); // group box x 350..650
    ed.select([a, b]);
    ed.beginTransaction('Move');
    session.start([a, b], 'pointer');
    session.translate(-296, 0); // group left 54 → 50
    expect(aabb(a).x).toBeCloseTo(50, 9);
    expect(aabb(b).x).toBeCloseTo(250, 9);
  });

  it('rotated items snap by their axis-aligned bounds', () => {
    const c = add(100, 100);
    ed.board.get(c)!.rotation = Math.PI / 4; // AABB half-size 70.71
    const m = add(400, 400);
    startMove(m);
    const left = 100 - 50 * Math.SQRT2;
    session.translate(left - 350 + 3, 0);
    expect(aabb(m).x).toBeCloseTo(left, 9);
  });

  it('only items visible when the drag starts are candidates', () => {
    add(-5000, 400);
    const m = add(400, 400);
    startMove(m);
    session.translate(-5000 + 50 - 350 + 3 + 0, 0); // left edge 3 px from the far item's right edge (-4950)
    expect(aabb(m).x).toBeCloseTo(-4947, 9);
  });

  it('the committed position is the snapped one, in one undo step', () => {
    add(100, 100);
    const m = add(400, 400);
    const undoBefore = ed.history.undoLabel;
    startMove(m);
    session.translate(-296, -10);
    ed.commitTransaction();
    session.end();
    expect(aabb(m).x).toBeCloseTo(50, 9);
    expect(ed.snapGuides.count).toBe(0);
    expect(ed.history.undoLabel).toBe('Move');
    ed.undo();
    expect(ed.board.get(m)!.x).toBe(400);
    expect(ed.history.undoLabel).toBe(undoBefore);
  });
});

describe('equal spacing', () => {
  it('centres between the nearest neighbours on both sides with spacing guides', () => {
    add(100, 400); // x 50..150
    add(500, 400); // x 450..550
    const m = add(300, 700, 100, 100);
    startMove(m);
    // Equal gaps → left at 250 (gaps 100/100). Raw left 254 (y overlaps the row).
    session.translate(4, -300);
    expect(aabb(m).x).toBeCloseTo(250, 9);
    const sp = guides().filter((g) => g.kind === 'spacing' && g.axis === 'x');
    expect(sp).toHaveLength(2);
    expect(sp.map((g) => [g.from, g.to])).toEqual([
      [150, 250],
      [350, 450],
    ]);
  });

  it('continues a neighbour pair’s gap', () => {
    add(100, 400); // 50..150
    add(300, 400); // 250..350 → gap 100
    const m = add(700, 400);
    startMove(m);
    // Gap continuation → left at 450. Raw left 650 − 197 = 453.
    session.translate(-197, 0);
    expect(aabb(m).x).toBeCloseTo(450, 9);
    expect(guides().filter((g) => g.kind === 'spacing')).toHaveLength(2);
  });

  it('spacing off: no spacing targets', () => {
    add(100, 400);
    add(300, 400);
    const m = add(700, 400);
    ed.snapSettings.spacing = false;
    startMove(m);
    session.translate(-197, 0);
    expect(aabb(m).x).toBeCloseTo(453, 9);
  });

  it('alignment beats spacing at equal distance', () => {
    add(100, 400); // 50..150
    add(300, 400); // 250..350 → continuation target 450
    add(500, 100); // lines 450/500/550 (other row, no y overlap with the moving box)
    const m = add(700, 400);
    startMove(m);
    session.translate(-197, 0); // both targets 3 px away
    expect(aabb(m).x).toBeCloseTo(450, 9);
    expect(guides().some((g) => g.kind === 'align' && g.axis === 'x' && g.pos === 450)).toBe(true);
    expect(guides().some((g) => g.kind === 'spacing')).toBe(false);
  });
});

describe('resize snap', () => {
  it('snaps the moving edge (aspect locked) about the fixed opposite corner', () => {
    add(400, 100, 100, 100); // x 350..450
    const m = add(100, 400, 100, 100); // x 50..150, y 350..450
    ed.select([m]);
    ed.beginTransaction('Scale');
    session.start([m], 'pointer');
    // Pivot = top-left (50, 350); right edge raw 50 + 100·s. s = 2.97 → 347 (3 from 350).
    session.scaleAbout(50, 350, 2.97, 0.02);
    const r = aabb(m);
    expect(r.x).toBeCloseTo(50, 9);
    expect(r.x + r.width).toBeCloseTo(350, 9);
    expect(r.width).toBeCloseTo(r.height, 9);
    expect(guides().some((g) => g.kind === 'align' && g.axis === 'x' && Math.abs(g.pos - 350) < 1e-9)).toBe(true);
  });

  it('rotation never snaps', () => {
    add(100, 100);
    const m = add(400, 400);
    ed.select([m]);
    ed.beginTransaction('Rotate');
    session.start([m], null);
    session.rotateAbout(400, 400, 0.3);
    expect(ed.board.get(m)!.rotation).toBeCloseTo(0.3, 9);
    expect(ed.board.get(m)!.x).toBe(400);
    expect(ed.snapGuides.count).toBe(0);
  });
});

describe('two-hand similarity', () => {
  it('translates the transformed box onto a guide without changing scale or rotation', () => {
    add(100, 100);
    const m = add(400, 400);
    ed.select([m]);
    ed.beginTransaction('Transform');
    session.start([m], 'hand');
    // Scale 1.2 about the centre and move left: box 340..460 → raw left after move 340 − 284 = 56.
    session.similarity(400, 400, 116, 400, 1.2, 0.1);
    const it = ed.board.get(m)!;
    expect(it.scale).toBeCloseTo(1.2, 9);
    expect(it.rotation).toBeCloseTo(0.1, 9);
    expect(aabb(m).x).toBeCloseTo(50, 9);
  });
});

describe('resize snap on elongated items (§12.3.5)', () => {
  it('never moves either far edge more than the release distance away from the unsnapped size', () => {
    // A 1:4 tall item resized about its top-left corner; candidate lines everywhere on x.
    for (let i = 0; i < 20; i++) add(400 + i * 7, 700 + (i % 3) * 5, 2, 2);
    const m = add(150, 300, 100, 400); // x 100..200, y 100..500 → pivot (100, 100)
    ed.select([m]);
    ed.beginTransaction('Scale');
    session.start([m], 'pointer', 'resize');
    const R = 6 * 1.5;
    let snaps = 0;
    for (let s = 1; s <= 4; s += 0.003) {
      session.scaleAbout(100, 100, s, 0.02);
      const it = ed.board.get(m)!;
      // Far edges: x = 100 + 100·k, y = 100 + 400·k; unsnapped k = s.
      const k = it.scale;
      expect(Math.abs((k - s) * 100)).toBeLessThanOrEqual(R + 1e-9);
      expect(Math.abs((k - s) * 400)).toBeLessThanOrEqual(R + 1e-9);
      expect(session.resizeOy).toBeCloseTo((k - s) * 400, 9);
      if (k !== s) snaps++;
    }
    expect(snaps).toBeGreaterThan(0);
  });
});
