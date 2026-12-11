import { beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../engine/editor';
import { RadialMenu, type RadialHost, type SliceKind, type SliceSpec } from '../engine/radial';
import { type GestureEvent, GestureEngine, LATCHED_SCRUB_TIMEOUT_MS, SELECT_MODE_TIMEOUT_MS } from './gestures';
import { HandPipeline } from './pipeline';
import { generateLandmarks, type SyntheticHand, type SyntheticPose } from './synthetic';
import { cloneTuning, DEFAULT_TUNING, type Tuning } from './tuning';

/**
 * Hand radial menu, select mode, double pinch, kinetic pan and edge auto-pan (docs/TEST_API.md
 * §12.4–§12.7) through the real pipeline with the DEFAULT timings, 30 fps frames.
 */

const FRAME = 33;
let tuning: Tuning;
let editor: Editor;
let pipeline: HandPipeline;
let gestures: GestureEngine;
let radial: RadialMenu;
let events: GestureEvent[];
let ran: string[];
let t: number;

const S = (id: string, kind: SliceKind = 'command'): SliceSpec => ({ id, label: id, kind, enabled: true });
const host: RadialHost = {
  slices: (context, parent) =>
    context === 'item'
      ? parent
        ? [S('zoom-selection'), S('flip-h'), S('flip-v'), S('grayscale')]
        : [S('more', 'submenu'), S('rotate', 'scrub'), S('front'), S('scale', 'scrub'), S('delete'), S('duplicate'), S('back'), S('opacity', 'scrub')]
      : [S('fit'), S('zoom', 'scrub'), S('redo'), S('select-area', 'drag'), S('add', 'submenu'), S('arrange-all'), S('undo'), S('more', 'submenu')],
  run: (id, info) => {
    ran.push(id);
    if (id === 'front') editor.reorder(info.targets, 'front');
  },
};

function setup(mutate?: (t: Tuning) => void): void {
  tuning = cloneTuning(DEFAULT_TUNING);
  tuning.smoothing.enabled = false;
  tuning.snap.enabled = false;
  mutate?.(tuning);
  editor = new Editor();
  editor.setViewport(1000, 800);
  editor.camera.set(0, 0, 1);
  editor.snapSettings = tuning.snap;
  t = 0;
  editor.now = () => t;
  pipeline = new HandPipeline({ viewportWidth: 1000, viewportHeight: 800, aspect: 4 / 3, tuning });
  gestures = new GestureEngine(editor, tuning);
  radial = new RadialMenu(editor, tuning);
  radial.host = host;
  radial.onCommand = (id, context) => events.push({ type: 'radial', id, context });
  gestures.radial = radial;
  events = [];
  ran = [];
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
const add = (x: number, y: number, w = 100, h = 100): string => editor.addImages([{ src: 'a', width: w, height: h }], { x, y })[0]!;
const item = (id: string) => editor.board.get(id)!;
const hand = () => pipeline.tracks.find((tr) => tr.active)!;
/** Frames needed to cover `ms` of frame time. */
const frames = (ms: number) => Math.ceil(ms / FRAME);

/** Open hand for 5 frames (past `pinch.minTrackMs`), then pinch at (x, y) and hold still until the menu opens. */
function openByHold(x: number, y: number): void {
  for (let i = 0; i < 5; i++) frame(R('open', x, y));
  frame(R('pinch', x, y));
  for (let i = 0; i < frames(tuning.radial.holdMs); i++) frame(R('pinch', x, y));
}

describe('radial hold (§12.4.1)', () => {
  it('opens after holdMs still: the move is reverted, no history, item context with the image selected', () => {
    const id = add(300, 400);
    editor.clearSelection();
    for (let i = 0; i < 5; i++) frame(R('open', 300, 400));
    frame(R('pinch', 300, 400));
    expect(gestures.mode).toBe('move');
    const tr = hand();
    expect(tr.radialHold).toBe(0);
    // Drift 8 px (inside holdMovePx): the image follows meanwhile.
    for (let i = 0; i < 5; i++) frame(R('pinch', 302 + Math.min(i, 3) * 2, 400));
    expect(item(id).x).toBeGreaterThan(300);
    expect(tr.radialRing).toBe(true); // ≥ ringDelayMs
    expect(tr.radialHold).toBeGreaterThan(0.2);
    while (!radial.isOpen) frame(R('pinch', 308, 400));
    expect(gestures.mode).toBe('radial');
    expect(radial.context).toBe('item');
    expect(radial.targets).toEqual([id]);
    expect(editor.board.selection).toEqual([id]);
    expect(item(id).x).toBe(300); // reverted
    expect(editor.history.undoLabel).toBe('Add image');
    expect(tr.radialHold).toBe(-1);
    expect(events.some((e) => e.type === 'start' && e.mode === 'radial')).toBe(true);
  });

  it('moving beyond holdMovePx cancels the hold for that pinch', () => {
    add(300, 400);
    for (let i = 0; i < 5; i++) frame(R('open', 300, 400));
    frame(R('pinch', 300, 400));
    frame(R('pinch', 314, 400));
    expect(hand().radialHold).toBe(-1);
    for (let i = 0; i < frames(1000); i++) frame(R('pinch', 314, 400));
    expect(radial.isOpen).toBe(false);
    expect(gestures.mode).toBe('move');
  });

  it('a pan hold on empty canvas opens the canvas menu and restores the camera', () => {
    for (let i = 0; i < 5; i++) frame(R('open', 600, 300));
    frame(R('pinch', 600, 300));
    frame(R('pinch', 606, 300));
    expect(editor.camera.x).toBeCloseTo(-6, 3);
    while (!radial.isOpen) frame(R('pinch', 606, 300));
    expect(radial.context).toBe('canvas');
    expect(editor.camera.x).toBe(0);
  });
});

describe('hand marking (§12.4.3): hesitate on an image, then drag', () => {
  it('releasing while moving (nothing armed) drops the image at the release point; no command runs', () => {
    const id = add(300, 400);
    openByHold(300, 400);
    expect(radial.isOpen).toBe(true);
    // An ordinary drag right: highlights "front" (→) without ever dwelling on it.
    for (let i = 1; i <= 8; i++) {
      frame(R('pinch', 300 + i * 16, 400));
      if (i >= 3) expect(radial.highlightedSlice?.id).toBe('front');
      expect(radial.armed).toBe(-1);
    }
    frame(R('open', 428, 400));
    frame(R('open', 428, 400));
    expect(radial.isOpen).toBe(false);
    expect(ran).toEqual([]);
    expect(gestures.mode).toBe('hover');
    // The drag completed from the original grab: the image moved with the hand.
    expect(item(id).x).toBeCloseTo(300 + (hand().index.holdX - 300), 3);
    expect(item(id).x).toBeGreaterThan(400);
    expect(editor.history.undoLabel).toBe('Move');
  });

  it('a slice arms after dwelling armMs still on it; releasing then runs it', () => {
    const id = add(300, 400);
    const other = add(700, 200); // above `id` in z
    editor.select([id]);
    openByHold(300, 400);
    frame(R('pinch', 340, 400));
    frame(R('pinch', 380, 400));
    expect(radial.highlightedSlice?.id).toBe('front');
    for (let i = 0; i < frames(tuning.radial.armMs) + 1; i++) frame(R('pinch', 381, 400));
    expect(radial.store.get()?.armed).toBe('front');
    frame(R('open', 381, 400));
    frame(R('open', 381, 400));
    expect(ran).toEqual(['front']);
    expect(events.some((e) => e.type === 'radial' && e.id === 'front')).toBe(true);
    expect(editor.board.order().at(-1)!.id).toBe(id);
    expect(item(id).x).toBe(300); // the command ran instead of a move
    void other;
  });

  it('moving beyond escapePx drags through: the original move resumes from its grab point', () => {
    const id = add(300, 400);
    openByHold(300, 400);
    for (let i = 1; i <= 6; i++) frame(R('pinch', 300 + i * 40, 400));
    expect(radial.isOpen).toBe(false);
    expect(gestures.mode).toBe('move');
    expect(item(id).x - 300).toBeCloseTo(hand().x - 300, 3);
    frame(R('open', 540, 400));
    frame(R('open', 540, 400));
    expect(ran).toEqual([]);
    expect(events.filter((e) => e.type === 'tap')).toEqual([]);
  });

  it('a release in the dead zone keeps the menu open in its click phase', () => {
    add(300, 400);
    openByHold(300, 400);
    frame(R('open', 300, 400));
    frame(R('open', 300, 400));
    expect(radial.isOpen).toBe(true);
    expect(radial.phase).toBe('click');
    expect(gestures.mode).toBe('hover');
  });

  it('an armed scrub slice scrubs from the arming frame; release commits one undo step', () => {
    const id = add(300, 400);
    openByHold(300, 400);
    // "opacity" is ↖ (315°): 80 px up-left of the origin.
    frame(R('pinch', 272, 372));
    frame(R('pinch', 244, 344));
    for (let i = 0; i < frames(tuning.radial.armMs) + 1; i++) frame(R('pinch', 244, 344));
    expect(radial.phase).toBe('scrubbing');
    expect(gestures.mode).toBe('scrub');
    const x0 = hand().x;
    frame(R('pinch', 244 - 50, 344));
    expect(item(id).opacity).toBeCloseTo(1 + (hand().x - x0) * 0.004, 6); // clamps at 0.05..1
    expect(radial.scrubValue).toBeCloseTo(0.8, 2);
    frame(R('open', 194, 344));
    frame(R('open', 194, 344));
    expect(radial.isOpen).toBe(false);
    expect(editor.history.undoLabel).toBe('Opacity');
    expect(item(id).opacity).toBeCloseTo(0.8, 2);
  });

  it('a latched scrub closes after 6 s of hand frames without input', () => {
    add(300, 400);
    radial.open('item', [editor.board.order()[0]!.id], 'keyboard', 300, 400);
    radial.activate('opacity');
    expect(radial.phase).toBe('scrub-latched');
    for (let i = 0; i < frames(LATCHED_SCRUB_TIMEOUT_MS) + 1; i++) frame(R('open', 700, 700));
    expect(radial.isOpen).toBe(false);
  });
});

describe('regrab and the radial hold do not fight', () => {
  it('a resumed drag never starts a radial hold', () => {
    const id = add(300, 400);
    for (let i = 0; i < 5; i++) frame(R('open', 300, 400));
    for (let i = 0; i < 8; i++) frame(R('pinch', 300 + i * 10, 400));
    frame(R('open', 380, 400)); // micro-release while moving
    frame(R('open', 380, 400));
    expect(gestures.regrabInfo).not.toBeNull();
    frame(R('pinch', 380, 400));
    expect(editor.drag!.resumed).toBe(1);
    expect(hand().radialHold).toBe(-1);
    for (let i = 0; i < frames(1000); i++) frame(R('pinch', 380, 400));
    expect(radial.isOpen).toBe(false);
    expect(gestures.mode).toBe('move');
    void id;
  });

  it('a release at rest is a real drop: no regrab window, and the next still pinch opens the radial', () => {
    const id = add(300, 400);
    for (let i = 0; i < 5; i++) frame(R('open', 300, 400));
    for (let i = 0; i < 8; i++) frame(R('pinch', 300 + i * 10, 400));
    for (let i = 0; i < 4; i++) frame(R('pinch', 370, 400)); // stop (≥ 80 ms)
    frame(R('open', 370, 400));
    frame(R('open', 370, 400));
    expect(gestures.regrabInfo).toBeNull();
    const x = item(id).x;
    frame(R('pinch', 370, 400));
    expect(editor.drag!.resumed).toBe(0);
    for (let i = 0; i < frames(tuning.radial.holdMs); i++) frame(R('pinch', 370, 400));
    expect(radial.isOpen).toBe(true);
    expect(item(id).x).toBe(x);
  });

  it('regrab.minSpeed = 0 restores the M1 rule (any moving-or-still release opens the window)', () => {
    setup((tu) => {
      tu.regrab.minSpeed = 0;
    });
    add(300, 400);
    for (let i = 0; i < 5; i++) frame(R('open', 300, 400));
    for (let i = 0; i < 8; i++) frame(R('pinch', 300 + i * 10, 400));
    for (let i = 0; i < 4; i++) frame(R('pinch', 370, 400));
    frame(R('open', 370, 400));
    frame(R('open', 370, 400));
    expect(gestures.regrabInfo).not.toBeNull();
  });
});

describe('regrab window closes when another input takes over (§12.3.1, bug 14)', () => {
  /** Moving micro-release of a drag of image at (300, 400): the window is open at (380, 400). */
  function openWindow(): string {
    const id = add(300, 400);
    for (let i = 0; i < 5; i++) frame(R('open', 300, 400));
    for (let i = 0; i < 8; i++) frame(R('pinch', 300 + i * 10, 400));
    frame(R('open', 380, 400));
    frame(R('open', 380, 400));
    expect(gestures.regrabInfo).not.toBeNull();
    return id;
  }
  /** The re-pinch at the release point starts a NEW gesture (no resume). */
  function expectFreshPinch(): void {
    frame(R('pinch', 380, 400));
    expect(editor.drag?.resumed ?? 0).toBe(0);
    expect(editor.history.undoLabel).toBe('Move');
  }

  it('an interrupt (real pointer press / wheel / key, board load, hand chrome press) closes it at once', () => {
    openWindow();
    editor.interruptHands();
    expect(gestures.regrabInfo).toBeNull();
    expectFreshPinch();
  });

  it('a pointer drag in progress closes it, even with no hand frame in between', () => {
    openWindow();
    editor.pointerActive = true; // a mouse marquee / move / pan is running
    expect(gestures.regrabInfo).toBeNull();
    editor.pointerActive = false; // released before the next hand frame
    expect(gestures.regrabInfo).toBeNull();
    expectFreshPinch();
  });

  it('a selection change from elsewhere closes it', () => {
    const id = openWindow();
    editor.clearSelection();
    expect(gestures.regrabInfo).toBeNull();
    expectFreshPinch();
    void id;
  });

  it('a board load closes it', () => {
    openWindow();
    editor.load([]);
    expect(gestures.regrabInfo).toBeNull();
  });
});

describe('double pinch (§12.7.1)', () => {
  const tap = (x: number, y: number) => {
    frame(R('pinch', x, y));
    frame(R('pinch', x, y));
    frame(R('open', x, y));
    frame(R('open', x, y));
  };

  it('two quick taps on an image zoom to it; on empty canvas they fit all', () => {
    const id = add(300, 400);
    add(900, 700);
    for (let i = 0; i < 5; i++) frame(R('open', 300, 400));
    tap(300, 400);
    tap(305, 402);
    expect(events.filter((e) => e.type === 'double')).toEqual([{ type: 'double', itemId: id }]);
    expect(editor.board.selection).toEqual([id]);
    expect(editor.motion.active).toBe(true); // flying to the image
    editor.motion.tick(t + 1000);
    expect(editor.camera.zoom).toBeGreaterThan(2);
    events = [];
    editor.camera.set(0, 0, 1);
    editor.motion.stop();
    for (let i = 0; i < 10; i++) frame(R('open', 600, 150));
    tap(600, 150);
    tap(600, 150);
    expect(events.filter((e) => e.type === 'double')).toEqual([{ type: 'double', itemId: null }]);
  });

  it('a slow second tap is two single taps', () => {
    add(300, 400);
    for (let i = 0; i < 5; i++) frame(R('open', 300, 400));
    tap(300, 400);
    for (let i = 0; i < frames(400); i++) frame(R('open', 300, 400));
    tap(300, 400);
    expect(events.filter((e) => e.type === 'double')).toEqual([]);
  });
});

describe('select mode (§12.6)', () => {
  const tap = (x: number, y: number) => {
    frame(R('pinch', x, y));
    frame(R('pinch', x, y));
    frame(R('open', x, y));
    frame(R('open', x, y));
    for (let i = 0; i < frames(400); i++) frame(R('open', x, y)); // no double pinch
  };

  it('taps toggle images; a tap on empty space ends the mode and keeps the selection', () => {
    const a = add(200, 400);
    const b = add(500, 400);
    editor.clearSelection();
    editor.setSelectMode(true);
    for (let i = 0; i < 5; i++) frame(R('open', 200, 400));
    tap(200, 400);
    tap(500, 400);
    expect([...editor.board.selection].sort()).toEqual([a, b].sort());
    tap(200, 400);
    expect(editor.board.selection).toEqual([b]);
    tap(800, 150);
    expect(editor.selectMode).toBe(false);
    expect(editor.board.selection).toEqual([b]);
  });

  it('a drag on empty space draws an additive marquee', () => {
    const a = add(200, 200, 50, 50);
    const b = add(400, 400, 50, 50);
    const c = add(700, 600, 50, 50);
    editor.select([c]);
    editor.setSelectMode(true);
    for (let i = 0; i < 5; i++) frame(R('open', 120, 120));
    frame(R('pinch', 120, 120));
    expect(gestures.mode).toBe('marquee');
    for (let i = 1; i <= 10; i++) frame(R('pinch', 120 + i * 35, 120 + i * 35));
    expect(editor.handMarqueeOn).toBe(true);
    frame(R('open', 470, 470));
    frame(R('open', 470, 470));
    expect([...editor.board.selection].sort()).toEqual([a, b, c].sort());
    expect(editor.handMarqueeOn).toBe(false);
    expect(editor.selectMode).toBe(true);
  });

  it('ends after 20 s of hand frames without a pinch', () => {
    editor.setSelectMode(true);
    for (let i = 0; i < frames(SELECT_MODE_TIMEOUT_MS) + 2; i++) frame(R('open', 500, 150));
    expect(editor.selectMode).toBe(false);
  });
});

describe('kinetic pan (§12.5)', () => {
  it('a fast hand pan glides with decayMs; a slow one does not', () => {
    for (let i = 0; i < 5; i++) frame(R('open', 200, 400));
    for (let i = 0; i <= 8; i++) frame(R('pinch', 200 + i * 60, 400)); // ≈ 1800 px/s
    frame(R('open', 680, 400));
    frame(R('open', 680, 400));
    expect(editor.motion.kind).toBe('inertia');
    expect(Math.abs(editor.motion.velocityX) * 1000).toBeGreaterThan(1500);
    const x0 = editor.camera.x;
    editor.motion.tick(t);
    editor.motion.tick(t + 325);
    // One time constant: ≈ 63 % of v₀·τ travelled (dt capped at 50 ms per tick → advance in steps).
    expect(editor.camera.x).toBeLessThan(x0);

    setup();
    for (let i = 0; i < 5; i++) frame(R('open', 200, 400));
    for (let i = 0; i <= 8; i++) frame(R('pinch', 200 + i * 6, 400)); // ≈ 180 px/s
    frame(R('open', 248, 400));
    frame(R('open', 248, 400));
    expect(editor.motion.kind).toBe('none');
  });

  it('any new pinch stops the glide on its engage frame', () => {
    for (let i = 0; i < 5; i++) frame(R('open', 200, 400));
    for (let i = 0; i <= 8; i++) frame(R('pinch', 200 + i * 60, 400));
    frame(R('open', 680, 400));
    frame(R('open', 680, 400));
    expect(editor.motion.active).toBe(true);
    frame(R('pinch', 680, 400));
    expect(editor.motion.active).toBe(false);
  });
});

describe('edge auto-pan (§12.7.3)', () => {
  it('a hand drag held at the right edge scrolls the camera and keeps the image under the hand', () => {
    const id = add(700, 400);
    for (let i = 0; i < 5; i++) frame(R('open', 700, 400));
    frame(R('pinch', 700, 400));
    for (let i = 1; i <= 10; i++) frame(R('pinch', 700 + i * 30, 400)); // reaches x ≈ 1000 → clamped 999
    const cam0 = editor.camera.x;
    for (let i = 0; i < 10; i++) frame(R('pinch', 1010, 400));
    expect(editor.camera.x).toBeGreaterThan(cam0 + 100);
    expect(editor.autoPan.vx).toBeCloseTo(tuning.autoPan.maxSpeed, 0);
    // Grab invariant: the grabbed world point is under the clamped cursor.
    const d = editor.drag!;
    expect(d.curWX).toBeCloseTo(999 / editor.camera.zoom + editor.camera.x, 6);
    expect(item(id).x - 700).toBeCloseTo(d.curWX - d.grabWX, 6);
    frame(R('open', 1010, 400));
    frame(R('open', 1010, 400));
    expect(editor.autoPan.vx).toBe(0);
  });
});
