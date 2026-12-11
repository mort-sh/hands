import { beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../engine/editor';
import { SNAP_RELEASE_FACTOR } from '../engine/snap';
import { type GestureEvent, GestureEngine } from './gestures';
import { HandPipeline } from './pipeline';
import { generateLandmarks, type SyntheticHand, type SyntheticPose } from './synthetic';
import { cloneTuning, DEFAULT_TUNING, type Tuning } from './tuning';

/**
 * Grab invariant, regrab and the two-hand join debounce (docs/TEST_API.md §12.3, §12.12), driven
 * through the real pipeline with the DEFAULT timings.
 */

const FRAME = 33; // a 30 fps camera
let tuning: Tuning;
let editor: Editor;
let pipeline: HandPipeline;
let gestures: GestureEngine;
let events: GestureEvent[];
let t: number;

function setup(mutate?: (t: Tuning) => void): void {
  tuning = cloneTuning(DEFAULT_TUNING);
  tuning.smoothing.enabled = false;
  mutate?.(tuning);
  editor = new Editor();
  editor.setViewport(1000, 800);
  editor.camera.set(0, 0, 1);
  editor.snapSettings = tuning.snap;
  t = 0;
  editor.now = () => t;
  pipeline = new HandPipeline({ viewportWidth: 1000, viewportHeight: 800, aspect: 4 / 3, tuning });
  gestures = new GestureEngine(editor, tuning);
  events = [];
  gestures.onEvent = (e) => events.push(e);
}

beforeEach(() => setup());

function frame(...hands: SyntheticHand[]): void {
  pipeline.process(
    t,
    hands.map((h) => ({ handedness: h.handedness, score: 0.95, landmarks: generateLandmarks(h, pipeline.ctx) })),
    4 / 3,
  );
  gestures.update(t, pipeline.tracks);
  t += FRAME;
}
const R = (pose: SyntheticPose, x: number, y: number): SyntheticHand => ({ handedness: 'Right', pose, x, y });
const L = (pose: SyntheticPose, x: number, y: number): SyntheticHand => ({ handedness: 'Left', pose, x, y });
const add = (x: number, y: number, w = 100, h = 100): string => editor.addImages([{ src: 'a', width: w, height: h }], { x, y })[0]!;
const item = (id: string) => editor.board.get(id)!;

/** A board with many snap candidates around a 100×100 mover at (100, 400). */
function crowded(): string {
  const mover = add(100, 400);
  for (let i = 0; i < 6; i++) add(260 + i * 97 + (i % 2) * 13, 240 + (i % 3) * 37, 80, 120);
  for (let i = 0; i < 6; i++) add(280 + i * 89, 600 + (i % 2) * 21, 60, 60);
  editor.clearSelection();
  return mover;
}

/** Path of the dragging hand: slow, wavy, past every candidate. */
const path = (i: number, n: number) => ({ x: 100 + (i / n) * 700, y: 400 + Math.sin((i / n) * 9) * 60 });

describe('grab invariant (§12.3)', () => {
  it('rendered = unsnapped + bounded snap offset at every frame; 0 on axes without a guide', () => {
    const mover = crowded();
    const x0 = item(mover).x;
    const y0 = item(mover).y;
    for (let i = 0; i < 5; i++) frame(R('open', 100, 400));
    const R_PX = tuning.snap.handThresholdPx * SNAP_RELEASE_FACTOR;
    let snapped = 0;
    for (let i = 0; i <= 300; i++) {
      const p = path(i, 300);
      frame(R('pinch', p.x, p.y));
      const d = editor.drag!;
      expect(d).not.toBeNull();
      expect(item(mover).x).toBeCloseTo(x0 + d.udx + d.snapOx, 9);
      expect(item(mover).y).toBeCloseTo(y0 + d.udy + d.snapOy, 9);
      expect(d.udx).toBeCloseTo(d.curWX - d.grabWX, 9);
      expect(Math.abs(d.snapOx)).toBeLessThanOrEqual(R_PX + 1e-9);
      expect(Math.abs(d.snapOy)).toBeLessThanOrEqual(R_PX + 1e-9);
      const g = editor.snapGuides;
      let gx = false;
      let gy = false;
      for (let k = 0; k < g.count; k++) {
        if (g.list[k]!.axis === 'x') gx = true;
        else gy = true;
      }
      if (!gx) expect(d.snapOx).toBe(0);
      if (!gy) expect(d.snapOy).toBe(0);
      if (d.snapOx || d.snapOy) snapped++;
    }
    expect(snapped).toBeGreaterThan(20); // the path really crossed guides
  });

  it('two-hand join/leave cycles never accumulate the snap offset (snap on vs off stays within R)', () => {
    const run = (snap: boolean): { x: number; y: number }[] => {
      setup((tu) => {
        tu.snap.enabled = snap;
      });
      const mover = crowded();
      for (let i = 0; i < 8; i++) frame(R('open', 100, 400), L('open', 900, 100));
      const out: { x: number; y: number }[] = [];
      for (let i = 0; i <= 300; i++) {
        const p = path(i, 300);
        // Every 30 frames the other hand pinches for 6 frames (≈ 200 ms ≥ joinMs): join + leave.
        const other = i % 30 >= 24 ? L('pinch', 900, 100) : L('open', 900, 100);
        frame(R('pinch', p.x, p.y), other);
        out.push({ x: item(mover).x, y: item(mover).y });
      }
      expect(events.some((e) => e.type === 'start' && e.mode === 'twoHandItems')).toBe(true);
      return out;
    };
    const off = run(false);
    const on = run(true);
    const R_PX = tuning.snap.handThresholdPx * SNAP_RELEASE_FACTOR;
    for (let i = 0; i < on.length; i++) {
      expect(Math.abs(on[i]!.x - off[i]!.x)).toBeLessThanOrEqual(R_PX + 1e-6);
      expect(Math.abs(on[i]!.y - off[i]!.y)).toBeLessThanOrEqual(R_PX + 1e-6);
    }
  });

  it('the grabbed point stays under the hand when the camera pans and zooms mid-drag', () => {
    tuning.snap.enabled = false;
    const id = add(500, 400);
    for (let i = 0; i < 5; i++) frame(R('open', 520, 410));
    frame(R('pinch', 520, 410));
    const grab = { x: 520 - item(id).x, y: 410 - item(id).y }; // world offset at zoom 1
    editor.camera.set(-200, 50, 2);
    frame(R('pinch', 600, 300));
    const cw = { x: 600 / 2 - 200, y: 300 / 2 + 50 };
    // The same material point of the item (scaled by nothing: items do not scale) is under the cursor.
    expect(item(id).x + grab.x).toBeCloseTo(cw.x, 3);
    expect(item(id).y + grab.y).toBeCloseTo(cw.y, 3);
  });
});

describe('regrab (§12.3)', () => {
  /** Pinch-drags from x0 to x1 with a 3-frame real release every 12 frames. */
  function choppy(x0: number, x1: number, n: number, y = 400): void {
    for (let i = 0; i <= n; i++) {
      const x = x0 + ((x1 - x0) * i) / n;
      frame(R(i % 15 >= 12 ? 'open' : 'pinch', x, y));
    }
  }

  it('short releases resume the same drag: the item stays attached and it is one undo step', () => {
    tuning.snap.enabled = false;
    const id = add(300, 400);
    editor.clearSelection();
    for (let i = 0; i < 5; i++) frame(R('open', 310, 405));
    choppy(310, 710, 150, 405);
    expect(gestures.mode).toBe('move');
    expect(editor.drag!.resumed).toBe(10);
    // Grab point back under the hand: the item moved exactly as the (reported) cursor did.
    const hand = pipeline.tracks.find((tr) => tr.active)!;
    expect(item(id).x - 300).toBeCloseTo(hand.x - 310, 3);
    for (let i = 0; i < 4; i++) frame(R('open', 710, 405));
    for (let i = 0; i < 10; i++) frame(R('open', 710, 405)); // past the window
    expect(gestures.regrabInfo).toBeNull();
    expect(editor.history.undoLabel).toBe('Move');
    editor.undo();
    expect(item(id).x).toBeCloseTo(300, 9);
    expect(editor.history.canUndo).toBe(true); // only "Add image" left
    editor.undo();
    expect(editor.history.canUndo).toBe(false);
  });

  it('without regrab the same hand motion walks the cursor off the image (the bug it fixes)', () => {
    setup((tu) => {
      tu.snap.enabled = false;
      tu.regrab.enabled = false;
    });
    const id = add(300, 400);
    editor.clearSelection();
    for (let i = 0; i < 5; i++) frame(R('open', 310, 405));
    choppy(310, 710, 150, 405);
    expect(700 - item(id).x).toBeGreaterThan(40);
  });

  it('a regrab is never a tap and keeps the selection', () => {
    const id = add(300, 400);
    for (let i = 0; i < 5; i++) frame(R('open', 300, 400));
    for (let i = 0; i < 6; i++) frame(R('pinch', 300 + i * 10, 400));
    frame(R('open', 350, 400));
    frame(R('open', 350, 400));
    frame(R('pinch', 350, 400)); // resumed
    frame(R('open', 350, 400));
    frame(R('open', 350, 400));
    expect(events.filter((e) => e.type === 'tap')).toEqual([]);
    expect(editor.board.selection).toEqual([id]);
  });

  it('an aim on another image grabs that image; outside the window or radius a new drag starts', () => {
    tuning.snap.enabled = false;
    const a = add(300, 400);
    const b = add(600, 400);
    for (let i = 0; i < 5; i++) frame(R('open', 300, 400));
    for (let i = 0; i < 6; i++) frame(R('pinch', 300 + i * 10, 400));
    frame(R('open', 350, 400));
    frame(R('open', 350, 400));
    frame(R('open', 600, 400)); // jumped onto b
    frame(R('pinch', 600, 400));
    expect(editor.drag!.ids).toEqual([b]);
    expect(editor.drag!.resumed).toBe(0);
    expect(item(a).x).toBeCloseTo(350, 6);
  });

  it('a release while still moving, then an immediate still re-grab, resumes without moving the image', () => {
    const id = add(300, 400);
    add(500, 400); // a guide target so the drop is snapped
    for (let i = 0; i < 5; i++) frame(R('open', 300, 400));
    for (let i = 0; i <= 20; i++) frame(R('pinch', 300 + i * 4.6, 400));
    frame(R('open', 392, 400));
    frame(R('open', 392, 400));
    const x = item(id).x;
    frame(R('pinch', 392, 400));
    expect(editor.drag!.resumed).toBe(1);
    expect(item(id).x).toBeCloseTo(x, 9);
  });
});

describe('two-hand join debounce (§12.12)', () => {
  it('a 2-frame phantom pinch of a second hand never joins; the drag follows the hand exactly', () => {
    tuning.snap.enabled = false;
    const id = add(300, 400);
    for (let i = 0; i < 8; i++) frame(R('open', 300, 400), L('open', 800, 200));
    for (let i = 0; i <= 20; i++) {
      const other = i === 10 || i === 11 ? L('pinch', 800, 200) : L('open', 800, 200);
      frame(R('pinch', 300 + i * 10, 400), other);
      expect(gestures.mode).toBe('move');
    }
    expect(item(id).x).toBeCloseTo(500, 3);
    expect(item(id).scale).toBe(1);
  });

  it('a held second pinch joins, computed from its engage frame (no geometry lost)', () => {
    const id = add(500, 400);
    for (let i = 0; i < 8; i++) frame(R('open', 460, 400), L('open', 540, 400));
    frame(R('pinch', 460, 400), L('open', 540, 400));
    frame(R('pinch', 460, 400), L('pinch', 540, 400));
    expect(gestures.mode).toBe('move'); // debouncing
    frame(R('pinch', 460, 400), L('pinch', 620, 400));
    frame(R('pinch', 460, 400), L('pinch', 620, 400));
    expect(gestures.mode).toBe('twoHandItems');
    // Distance 80 → 160 since the second pinch engaged: scale ×2 about the midpoint.
    expect(item(id).scale).toBeCloseTo(2, 6);
  });

  it('a hand younger than twoHand.minTrackMs cannot join', () => {
    add(500, 400);
    for (let i = 0; i < 8; i++) frame(R('open', 460, 400));
    frame(R('pinch', 460, 400));
    // The left hand appears already pinching (it may pinch after its 100 ms gate): still too new.
    for (let i = 0; i < 5; i++) frame(R('pinch', 460, 400), L('pinch', 540, 400));
    expect(gestures.mode).toBe('move');
    for (let i = 0; i < 3; i++) frame(R('pinch', 460, 400), L('pinch', 540, 400));
    expect(gestures.mode).toBe('twoHandItems');
  });
});

describe('still press (§12.7.2)', () => {
  it('a slow still pinch on an image records nothing and leaves it where it was', () => {
    const id = add(500, 400);
    for (let i = 0; i < 5; i++) frame(R('open', 500, 400));
    for (let i = 0; i < 15; i++) frame(R('pinch', 500 + (i % 2) * 3, 400)); // 500 ms of jitter
    frame(R('open', 500, 400));
    frame(R('open', 500, 400));
    expect(item(id).x).toBe(500);
    expect(editor.history.undoLabel).toBe('Add image');
    expect(editor.board.selection).toEqual([id]);
    expect(events.filter((e) => e.type === 'tap')).toEqual([]);
  });
});
