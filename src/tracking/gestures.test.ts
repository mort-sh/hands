import { beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../engine/editor';
import type { Vec2 } from '../engine/math';
import { type GestureEvent, GestureEngine } from './gestures';
import type { Handedness } from './landmarks';
import { HandPipeline } from './pipeline';
import { generateLandmarks, type SyntheticHand, type SyntheticPose } from './synthetic';
import { cloneTuning, DEFAULT_TUNING, type Tuning } from './tuning';
import { legacyTiming } from './legacyTiming';

const FRAME = 16;

let tuning: Tuning;
let editor: Editor;
let pipeline: HandPipeline;
let gestures: GestureEngine;
let events: GestureEvent[];
let t: number;

beforeEach(() => {
  tuning = legacyTiming(cloneTuning(DEFAULT_TUNING));
  tuning.smoothing.enabled = false;
  editor = new Editor();
  editor.setViewport(1000, 800);
  t = 0;
  editor.now = () => t;
  pipeline = new HandPipeline({ viewportWidth: 1000, viewportHeight: 800, aspect: 4 / 3, tuning });
  gestures = new GestureEngine(editor, tuning);
  events = [];
  // Lifecycle "start" events are covered by the pose/coach tests; these assertions track outcomes.
  gestures.onEvent = (e) => {
    if (e.type !== 'start') events.push(e);
  };
});

/** Pushes one frame (16 ms after the previous one) through pipeline → gesture engine. */
function frame(...hands: SyntheticHand[]): void {
  pipeline.process(
    t,
    hands.map((h) => ({ handedness: h.handedness, score: h.score ?? 0.95, landmarks: generateLandmarks(h, pipeline.ctx) })),
    4 / 3,
  );
  gestures.update(t, pipeline.tracks);
  t += FRAME;
}

const R = (pose: SyntheticPose, x: number, y: number): SyntheticHand => ({ handedness: 'Right', pose, x, y });
const L = (pose: SyntheticPose, x: number, y: number): SyntheticHand => ({ handedness: 'Left', pose, x, y });

/** Holds `pose` at (x, y) for `n` frames. */
function hold(n: number, ...hands: SyntheticHand[]): void {
  for (let i = 0; i < n; i++) frame(...hands);
}

/** Drags a pinching hand linearly from (x0, y0) to (x1, y1) over `steps` frames. */
function drag(h: Handedness, x0: number, y0: number, x1: number, y1: number, steps = 10, pose: SyntheticPose = 'pinch') {
  for (let i = 1; i <= steps; i++) {
    const k = i / steps;
    frame({ handedness: h, pose, x: x0 + (x1 - x0) * k, y: y0 + (y1 - y0) * k });
  }
}

/** Opens the hand long enough to confirm the release (≥ releaseMs). */
function release(...hands: SyntheticHand[]): void {
  hold(6, ...hands);
}

const addItem = (x: number, y: number): string => editor.addImages([{ src: 'a', width: 200, height: 100 }], { x, y })[0]!;
const item = (id: string) => editor.board.get(id)!;
const cam = () => ({ x: editor.camera.x, y: editor.camera.y, zoom: editor.camera.zoom });
const near = (x: number, y: number) => ({ x: expect.closeTo(x, 3), y: expect.closeTo(y, 3) });
const toScreen = (p: Vec2): Vec2 => editor.camera.worldToScreen(p.x, p.y, { x: 0, y: 0 });

describe('one-hand pinch', () => {
  it('pans on empty canvas: camera moves by −delta/zoom, no history, ends in hover', () => {
    const id = addItem(-2000, -2000); // far away, off-screen
    editor.camera.set(10, 20, 2);
    frame(R('open', 300, 300));
    expect(gestures.mode).toBe('hover');
    frame(R('pinch', 300, 300));
    expect(gestures.mode).toBe('pan');
    expect(editor.gestureActive).toBe(true);
    drag('Right', 300, 300, 400, 360);
    expect(gestures.mode).toBe('pan');
    expect(cam()).toMatchObject({ ...near(10 - 100 / 2, 20 - 60 / 2), zoom: 2 });
    hold(10, R('pinch', 400, 360)); // hold still before release → no fling
    release(R('open', 400, 360));
    expect(gestures.mode).toBe('hover');
    expect(editor.gestureActive).toBe(false);
    expect(editor.motion.active).toBe(false);
    expect(cam()).toMatchObject({ ...near(-40, -10), zoom: 2 });
    expect(item(id)).toMatchObject(near(-2000, -2000));
    expect(editor.history.undoLabel).toBe('Add image');
    expect(events).toEqual([{ type: 'end', mode: 'pan' }]);
  });

  it('a fast pan release hands off inertia to the camera motion', () => {
    frame(R('pinch', 300, 300));
    drag('Right', 300, 300, 600, 300, 5);
    release(R('open', 600, 300));
    expect(gestures.mode).toBe('hover');
    expect(editor.motion.active).toBe(true);
    const x = editor.camera.x;
    editor.motion.tick(t + 16);
    expect(editor.camera.x).toBeLessThan(x); // keeps gliding in the drag direction
  });

  it('moves an item: delta/zoom in world units, selected, exactly one undo step labelled Move', () => {
    const id = addItem(500, 400);
    editor.clearSelection();
    editor.camera.set(0, 0, 1);
    const cam0 = cam();
    frame(R('pinch', 500, 400));
    expect(gestures.mode).toBe('move');
    expect(editor.board.selection).toEqual([id]);
    expect(editor.history.inTransaction).toBe(true);
    drag('Right', 500, 400, 620, 330);
    expect(item(id)).toMatchObject(near(620, 330));
    release(R('open', 620, 330));
    expect(gestures.mode).toBe('hover');
    expect(editor.history.inTransaction).toBe(false);
    expect(cam()).toEqual(cam0);
    expect(item(id)).toMatchObject(near(620, 330));
    expect(editor.history.undoLabel).toBe('Move');
    editor.undo();
    expect(item(id)).toMatchObject(near(500, 400));
    expect(editor.history.undoLabel).toBe('Add image');
  });

  it('move respects zoom (screen delta / zoom)', () => {
    const id = addItem(100, 100);
    editor.camera.set(0, 0, 4); // item centre at screen (400, 400)
    frame(R('pinch', 400, 400));
    drag('Right', 400, 400, 480, 360);
    expect(item(id)).toMatchObject(near(120, 90));
  });

  it('dragging a member of a multi-selection moves the whole selection', () => {
    const a = addItem(200, 400);
    const b = addItem(700, 400);
    editor.select([a, b]);
    frame(R('pinch', 700, 400));
    drag('Right', 700, 400, 750, 450);
    release(R('open', 750, 450));
    expect(item(a)).toMatchObject(near(250, 450));
    expect(item(b)).toMatchObject(near(750, 450));
    editor.undo();
    expect(item(a)).toMatchObject(near(200, 400));
    expect(item(b)).toMatchObject(near(700, 400));
  });

  it('a pinch on a locked item pans instead of moving it', () => {
    const id = addItem(500, 400);
    editor.toggleLock([id]);
    frame(R('pinch', 500, 400));
    expect(gestures.mode).toBe('pan');
    drag('Right', 500, 400, 550, 400);
    expect(item(id)).toMatchObject(near(500, 400));
    expect(editor.camera.x).toBeCloseTo(-50, 3);
    hold(10, R('pinch', 550, 400));
    release(R('open', 550, 400));
    expect(editor.history.undoLabel).toBe('Lock');
  });
});

describe('snapping with hands', () => {
  // Items are 200×100. Target at (300, 200): x 200..400, y 150..250.
  it('a one-hand move snaps to another item’s edge (hand threshold), commits the snapped spot in one step', () => {
    addItem(300, 200);
    const id = addItem(700, 500);
    editor.clearSelection();
    editor.camera.set(0, 0, 1);
    frame(R('pinch', 700, 500));
    // Raw drop: left edge 600 − 392 = 208, 8 px from 200 (pointer would not snap; hands do at 10).
    drag('Right', 700, 500, 308, 700);
    expect(item(id).x).toBeCloseTo(300, 6);
    expect(editor.snapGuides.count).toBeGreaterThan(0);
    release(R('open', 308, 700));
    expect(gestures.mode).toBe('hover');
    expect(item(id).x).toBeCloseTo(300, 6);
    expect(editor.snapGuides.count).toBe(0);
    expect(editor.history.undoLabel).toBe('Move');
    editor.undo();
    expect(item(id)).toMatchObject(near(700, 500));
  });

  it('with snapping off a hand move is exactly the hand delta', () => {
    addItem(300, 200);
    const id = addItem(700, 500);
    tuning.snap.enabled = false;
    editor.snapSettings = tuning.snap;
    frame(R('pinch', 700, 500));
    drag('Right', 700, 500, 308, 700);
    release(R('open', 308, 700));
    expect(item(id)).toMatchObject(near(308, 700));
    expect(editor.snapGuides.count).toBe(0);
  });

  it('⌘ / Ctrl held suspends snapping for hand drags too', () => {
    addItem(300, 200);
    const id = addItem(700, 500);
    editor.snapSuspended = true;
    frame(R('pinch', 700, 500));
    drag('Right', 700, 500, 308, 700);
    expect(item(id)).toMatchObject(near(308, 700));
    editor.snapSuspended = false;
    frame(R('pinch', 308, 700));
    expect(item(id).x).toBeCloseTo(300, 6);
  });

  it('a quick pinch (tap) never snaps or moves anything', () => {
    addItem(300, 200);
    const id = addItem(205, 500); // left edge 105: no line within 10 px
    frame(R('pinch', 205, 500));
    frame(R('pinch', 203, 500));
    release(R('open', 203, 500));
    expect(item(id)).toMatchObject(near(205, 500));
    expect(editor.board.selection).toEqual([id]);
  });
});

describe('tap', () => {
  it('tap on an item selects only it, with no history and no residual movement', () => {
    const a = addItem(200, 400);
    const b = addItem(600, 400);
    editor.select([a]);
    const before = { ...item(b) };
    frame(R('pinch', 600, 400));
    frame(R('pinch', 606, 403)); // micro-movement within the tap budget
    expect(item(b).x).toBeCloseTo(606, 3);
    release(R('open', 606, 403));
    expect(editor.board.selection).toEqual([b]);
    expect(item(b)).toEqual(before);
    expect(editor.history.undoLabel).toBe('Add image');
    expect(editor.history.canRedo).toBe(false);
    expect(events).toEqual([{ type: 'tap', itemId: b }]);
    expect(gestures.mode).toBe('hover');
  });

  it('tap on empty canvas clears the selection and restores the camera', () => {
    const a = addItem(500, 400);
    editor.select([a]);
    const cam0 = cam();
    frame(R('pinch', 100, 100));
    frame(R('pinch', 108, 104));
    expect(editor.camera.x).toBeCloseTo(cam0.x - 8, 3);
    release(R('open', 108, 104));
    expect(editor.board.selection).toEqual([]);
    expect(cam()).toEqual(cam0);
    expect(editor.motion.active).toBe(false);
    expect(events).toEqual([{ type: 'tap', itemId: null }]);
    expect(editor.history.undoLabel).toBe('Add image');
  });

  it('too much travel or too long a hold is not a tap', () => {
    const a = addItem(500, 400);
    editor.clearSelection();
    frame(R('pinch', 500, 400));
    drag('Right', 500, 400, 530, 400, 2);
    release(R('open', 530, 400));
    expect(events.at(-1)).toEqual({ type: 'end', mode: 'move' });
    expect(item(a).x).toBeCloseTo(530, 3);

    events.length = 0;
    editor.clearSelection();
    frame(R('pinch', 100, 100));
    hold(Math.ceil(tuning.tap.maxMs / FRAME) + 2, R('pinch', 100, 100));
    release(R('open', 100, 100));
    expect(events).toEqual([{ type: 'end', mode: 'pan' }]);
  });
});

describe('two hands', () => {
  it('canvas zoom about the midpoint: distance ×2 → zoom ×2, start midpoint world point follows the midpoint', () => {
    editor.camera.set(-100, 50, 1.5);
    const z0 = editor.camera.zoom;
    frame(R('pinch', 400, 400));
    expect(gestures.mode).toBe('pan');
    frame(R('pinch', 400, 400), L('pinch', 600, 400));
    expect(gestures.mode).toBe('twoHandCanvas');
    const pivot = editor.camera.screenToWorld(500, 400, { x: 0, y: 0 });
    for (let i = 1; i <= 10; i++) {
      const k = i / 10;
      frame(R('pinch', 400 - 100 * k + 50 * k, 400 - 100 * k), L('pinch', 600 + 100 * k + 50 * k, 400 - 100 * k));
    }
    // Hands now at (350, 300) and (750, 300): distance 400 (was 200), midpoint (550, 300).
    expect(editor.camera.zoom).toBeCloseTo(z0 * 2, 3);
    const s = toScreen(pivot);
    expect(s.x).toBeCloseTo(550, 3);
    expect(s.y).toBeCloseTo(300, 3);
    release(R('open', 350, 300), L('open', 750, 300));
    expect(gestures.mode).toBe('hover');
    expect(editor.history.canUndo).toBe(false);
  });

  it('items: scale ×2 and rotate +π/2 when the second hand orbits; one undo step', () => {
    const id = addItem(500, 400);
    editor.clearSelection();
    frame(R('pinch', 450, 400));
    expect(gestures.mode).toBe('move');
    frame(R('pinch', 450, 400), L('pinch', 550, 400));
    expect(gestures.mode).toBe('twoHandItems');
    // Second hand orbits the first: radius 100 → 200, angle 0 → +π/2 (clockwise on screen).
    for (let i = 1; i <= 12; i++) {
      const k = i / 12;
      const r = 100 + 100 * k;
      const a = (Math.PI / 2) * k;
      frame(R('pinch', 450, 400), L('pinch', 450 + r * Math.cos(a), 400 + r * Math.sin(a)));
    }
    const it = item(id);
    expect(it.scale).toBeCloseTo(2, 3);
    expect(it.rotation).toBeCloseTo(Math.PI / 2, 3);
    // Pivot: world point under the start midpoint (500, 400) maps to the current midpoint (450, 500).
    expect(it.x).toBeCloseTo(450, 3);
    expect(it.y).toBeCloseTo(500, 3);
    release(R('open', 450, 400), L('open', 450, 600));
    expect(gestures.mode).toBe('hover');
    expect(editor.history.undoLabel).toBe('Transform');
    editor.undo();
    expect(item(id)).toMatchObject({ x: 500, y: 400, scale: 1, rotation: 0 });
    expect(editor.history.undoLabel).toBe('Add image');
  });

  it('two pinches on empty canvas zoom the board even with a selection; a second pinch on an item transforms it', () => {
    const id = addItem(500, 400);
    editor.select([id]);
    editor.camera.set(0, 0, 1);
    frame(R('pinch', 100, 100));
    frame(R('pinch', 100, 100), L('pinch', 300, 100));
    expect(gestures.mode).toBe('twoHandCanvas');
    hold(3, R('pinch', 100, 100), L('pinch', 500, 100));
    expect(item(id).scale).toBe(1);
    expect(editor.camera.zoom).toBeCloseTo(2, 3);
    release(R('open', 100, 100), L('open', 500, 100));
    editor.camera.set(0, 0, 1);
    frame(R('pinch', 100, 100));
    frame(R('pinch', 100, 100), L('pinch', 500, 400));
    expect(gestures.mode).toBe('twoHandItems');
  });

  it('twoHandItems → move when one hand releases, rebased on the remaining hand', () => {
    const id = addItem(500, 400);
    frame(R('pinch', 450, 400));
    frame(R('pinch', 450, 400), L('pinch', 550, 400));
    hold(2, R('pinch', 450, 400), L('pinch', 650, 400)); // scale ×2 about midpoint
    expect(item(id).scale).toBeCloseTo(2, 3);
    const x0 = item(id).x;
    const y0 = item(id).y;
    // Left hand opens; release confirmed after ≥ 60 ms.
    const modes: string[] = [];
    for (let i = 0; i < 6; i++) {
      frame(R('pinch', 450, 400), L('open', 650, 400));
      modes.push(gestures.mode);
    }
    expect(modes.at(-1)).toBe('move');
    expect(modes[0]).toBe('twoHandItems'); // still pending on the first open frame
    // Frozen while the release was pending: nothing moved.
    expect(item(id)).toMatchObject({ x: x0, y: y0, scale: expect.closeTo(2, 6) });
    drag('Right', 450, 400, 480, 420, 3);
    expect(item(id).x).toBeCloseTo(x0 + 30, 3);
    expect(item(id).y).toBeCloseTo(y0 + 20, 3);
    expect(item(id).scale).toBeCloseTo(2, 3);
    release(R('open', 480, 420));
    expect(gestures.mode).toBe('hover');
    expect(editor.history.undoLabel).toBe('Transform');
    editor.undo();
    expect(item(id)).toMatchObject({ x: 500, y: 400, scale: 1 });
  });

  it('twoHandCanvas → pan when one hand is lost', () => {
    frame(R('pinch', 300, 400));
    frame(R('pinch', 300, 400), L('pinch', 700, 400));
    expect(gestures.mode).toBe('twoHandCanvas');
    // Left hand disappears; dropped after lostGraceMs.
    let n = 0;
    while (gestures.mode === 'twoHandCanvas' && n++ < 30) frame(R('pinch', 300, 400));
    expect(gestures.mode).toBe('pan');
    expect(n * FRAME).toBeGreaterThan(tuning.lostGraceMs);
    const c0 = cam();
    drag('Right', 300, 400, 340, 380, 4);
    expect(editor.camera.x).toBeCloseTo(c0.x - 40 / c0.zoom, 3);
    expect(editor.camera.y).toBeCloseTo(c0.y + 20 / c0.zoom, 3);
  });

  it('both hands releasing on the same frame ends in hover', () => {
    frame(R('pinch', 300, 400));
    frame(R('pinch', 300, 400), L('pinch', 700, 400));
    release(R('open', 300, 400), L('open', 700, 400));
    expect(gestures.mode).toBe('hover');
    expect(events).toEqual([{ type: 'end', mode: 'twoHandCanvas' }]);
  });
});

describe('one-hand zoom', () => {
  it('middle pinch moving up 100 px zooms ×exp(0.6) about the pinch-start point', () => {
    editor.camera.set(30, -40, 1);
    const pivot = editor.camera.screenToWorld(500, 400, { x: 0, y: 0 });
    frame(R('middlePinch', 500, 400));
    expect(gestures.mode).toBe('oneHandZoom');
    drag('Right', 500, 400, 520, 300, 8, 'middlePinch'); // horizontal motion is ignored
    expect(editor.camera.zoom).toBeCloseTo(Math.exp(0.6), 5);
    const s = toScreen(pivot);
    expect(s.x).toBeCloseTo(500, 3);
    expect(s.y).toBeCloseTo(400, 3);
    drag('Right', 520, 300, 520, 500, 8, 'middlePinch');
    expect(editor.camera.zoom).toBeCloseTo(Math.exp(-0.6), 5);
    release(R('open', 520, 500));
    expect(gestures.mode).toBe('hover');
    expect(editor.history.canUndo).toBe(false);
  });
});

describe('robustness', () => {
  it('hand lost mid-move holds the item, then commits after lostGraceMs', () => {
    const id = addItem(500, 400);
    frame(R('pinch', 500, 400));
    drag('Right', 500, 400, 560, 430, 3);
    expect(item(id)).toMatchObject(near(560, 430));
    const lastSeen = t - FRAME;
    while (t - lastSeen <= tuning.lostGraceMs) {
      frame();
      expect(gestures.mode).toBe('move');
      expect(editor.history.inTransaction).toBe(true);
    }
    frame();
    expect(gestures.mode).toBe('idle');
    expect(editor.history.inTransaction).toBe(false);
    expect(item(id)).toMatchObject(near(560, 430));
    expect(editor.history.undoLabel).toBe('Move');
    expect(events).toEqual([{ type: 'end', mode: 'move' }]);
  });

  it('a hand reappearing within the grace continues the move', () => {
    const id = addItem(500, 400);
    frame(R('pinch', 500, 400));
    drag('Right', 500, 400, 540, 400, 2);
    frame();
    frame();
    frame(R('pinch', 560, 400));
    expect(gestures.mode).toBe('move');
    expect(item(id).x).toBeCloseTo(560, 3);
  });

  it('a quick pinch lost before release is not a tap', () => {
    const a = addItem(500, 400);
    editor.select([a]);
    frame(R('pinch', 100, 100));
    hold(15);
    expect(gestures.mode).toBe('idle');
    expect(events).toEqual([{ type: 'end', mode: 'pan' }]);
    expect(editor.board.selection).toEqual([a]);
  });

  it('paused editor: cursors tracked, nothing moves, mode stays hover', () => {
    const id = addItem(500, 400);
    editor.clearSelection();
    editor.paused = true;
    const cam0 = cam();
    frame(R('pinch', 500, 400));
    expect(gestures.mode).toBe('hover');
    drag('Right', 500, 400, 700, 500);
    release(R('open', 700, 500));
    frame(R('pinch', 100, 100));
    drag('Right', 100, 100, 300, 300);
    expect(gestures.mode).toBe('hover');
    expect(item(id)).toMatchObject(near(500, 400));
    expect(cam()).toEqual(cam0);
    expect(editor.board.selection).toEqual([]);
    expect(editor.history.undoLabel).toBe('Add image');
    expect(pipeline.tracks.find((tr) => tr.active)!.hoverItemId).toBeNull();
    hold(1, R('open', 500, 400));
    expect(pipeline.tracks.find((tr) => tr.active)!.hoverItemId).toBe(id);
    expect(events).toEqual([]);
  });

  it('pausing mid-gesture commits it and freezes further motion', () => {
    const id = addItem(500, 400);
    frame(R('pinch', 500, 400));
    drag('Right', 500, 400, 550, 400, 2);
    editor.paused = true;
    frame(R('pinch', 560, 400));
    expect(gestures.mode).toBe('hover');
    expect(editor.history.inTransaction).toBe(false);
    expect(editor.history.undoLabel).toBe('Move');
    drag('Right', 560, 400, 700, 400, 3);
    expect(item(id).x).toBeCloseTo(550, 3);
  });

  it('no hands → idle', () => {
    frame(R('open', 500, 400));
    expect(gestures.mode).toBe('hover');
    hold(15);
    expect(gestures.mode).toBe('idle');
    expect(editor.gestureMode).toBe('idle');
  });
});
