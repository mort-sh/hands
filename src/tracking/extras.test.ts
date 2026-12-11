import { beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../engine/editor';
import { GestureEngine } from './gestures';
import { HandPipeline } from './pipeline';
import { generateLandmarks, type SyntheticPose } from './synthetic';
import { cloneTuning, DEFAULT_TUNING, type Tuning } from './tuning';

/**
 * Drag dock (§12.9.1) and crop by hand (§12.9.4) through the real pipeline and gesture engine with
 * the default timings, 30 fps frames.
 */

const FRAME = 33;
let tuning: Tuning;
let editor: Editor;
let pipeline: HandPipeline;
let gestures: GestureEngine;
let t: number;

/** Delete / duplicate / back targets: 64 px squares at the bottom of the 1000×800 viewport. */
const RECTS = [0, 1, 2].map((i) => ({ left: 400 + i * 72, top: 720, right: 464 + i * 72, bottom: 784 }));
const DELETE = { x: 432, y: 752 };
const DUPLICATE = { x: 504, y: 752 };
const BACK = { x: 576, y: 752 };

beforeEach(() => {
  tuning = cloneTuning(DEFAULT_TUNING);
  tuning.smoothing.enabled = false;
  tuning.snap.enabled = false;
  editor = new Editor();
  editor.setViewport(1000, 800);
  editor.camera.set(0, 0, 1);
  editor.snapSettings = tuning.snap;
  editor.dock.settings = tuning.dock;
  t = 0;
  editor.now = () => t;
  pipeline = new HandPipeline({ viewportWidth: 1000, viewportHeight: 800, aspect: 4 / 3, tuning });
  gestures = new GestureEngine(editor, tuning);
});

function frame(pose: SyntheticPose, x: number, y: number): void {
  pipeline.process(t, [{ handedness: 'Right', score: 0.95, landmarks: generateLandmarks({ handedness: 'Right', pose, x, y }, pipeline.ctx) }], 4 / 3);
  gestures.update(t, pipeline.tracks);
  t += FRAME;
}
const add = (x: number, y: number, w = 100, h = 100): string => editor.addImages([{ src: 'a', width: w, height: h }], { x, y })[0]!;
const item = (id: string) => editor.board.get(id)!;
const frames = (ms: number) => Math.ceil(ms / FRAME);

/** Open hand, pinch at `from`, travel in 16 px steps to `to`, staying pinched; the chrome measures the dock once shown. */
function dragTo(from: { x: number; y: number }, to: { x: number; y: number }): void {
  for (let i = 0; i < 5; i++) frame('open', from.x, from.y);
  frame('pinch', from.x, from.y);
  const n = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 16);
  for (let i = 1; i <= n; i++) {
    frame('pinch', from.x + ((to.x - from.x) * i) / n, from.y + ((to.y - from.y) * i) / n);
    if (editor.dock.isVisible) editor.dock.setRects(RECTS);
  }
}
function stay(ms: number, p: { x: number; y: number }): void {
  for (let i = 0; i < frames(ms); i++) frame('pinch', p.x, p.y);
}
function release(p: { x: number; y: number }): void {
  for (let i = 0; i < 3; i++) frame('open', p.x, p.y);
}

describe('drag dock by hand (§12.9.1)', () => {
  it('shows after 48 px of move travel, never for a pan', () => {
    add(300, 300);
    dragTo({ x: 300, y: 300 }, { x: 330, y: 300 });
    expect(editor.dock.store.get().visible).toBe(false);
    stay(0, { x: 330, y: 300 });
    dragTo({ x: 330, y: 300 }, { x: 360, y: 300 });
    release({ x: 360, y: 300 });
    // (the second dragTo re-pinched: a regrab of the same move)
    dragTo({ x: 700, y: 200 }, { x: 700, y: 400 });
    expect(gestures.mode).toBe('pan');
    expect(editor.dock.store.get().visible).toBe(false);
  });

  it('armed delete: the item is deleted as one "Delete" step; undo restores the pre-drag layout', () => {
    const id = add(300, 300);
    const before = { x: item(id).x, y: item(id).y };
    dragTo({ x: 300, y: 300 }, DELETE);
    expect(editor.dock.store.get()).toMatchObject({ visible: true, hover: 'delete' });
    stay(tuning.dock.armMs + FRAME, DELETE);
    expect(editor.dock.store.get().armed).toBe(true);
    expect(editor.snapGuides.count).toBe(0);
    release(DELETE);
    expect(editor.board.get(id)).toBeUndefined();
    expect(editor.history.undoLabel).toBe('Delete');
    expect(editor.dock.store.get().visible).toBe(false);
    expect(gestures.regrabInfo).toBeNull();
    editor.undo();
    expect({ x: item(id).x, y: item(id).y }).toEqual(before);
    expect(editor.history.undoLabel).toBe('Add image');
  });

  it('armed duplicate: the original returns to where the drag started; the copy is selected', () => {
    const id = add(300, 300);
    const before = { x: item(id).x, y: item(id).y };
    dragTo({ x: 300, y: 300 }, DUPLICATE);
    stay(300, DUPLICATE);
    release(DUPLICATE);
    expect(editor.board.size).toBe(2);
    expect({ x: item(id).x, y: item(id).y }).toEqual(before);
    expect(editor.board.selection).not.toContain(id);
    expect(editor.history.undoLabel).toBe('Duplicate');
  });

  it('armed back: the item returns and goes to the back', () => {
    const a = add(600, 300);
    const b = add(300, 300);
    expect(item(b).z).toBeGreaterThan(item(a).z);
    dragTo({ x: 300, y: 300 }, BACK);
    stay(300, BACK);
    release(BACK);
    expect(item(b).x).toBe(300);
    expect(item(b).z).toBeLessThan(item(a).z);
    expect(editor.history.undoLabel).toBe('Send to back');
  });

  it('released before arming: a normal drop at the release point', () => {
    const id = add(300, 300);
    dragTo({ x: 300, y: 300 }, DELETE);
    stay(66, DELETE);
    expect(editor.dock.store.get()).toMatchObject({ hover: 'delete', armed: false });
    release(DELETE);
    expect(editor.board.get(id)).toBeDefined();
    expect(item(id).y).toBeGreaterThan(600);
    expect(editor.history.undoLabel).toBe('Move');
  });

  it('dock.enabled = false never shows it', () => {
    tuning.dock.enabled = false;
    add(300, 300);
    dragTo({ x: 300, y: 300 }, DELETE);
    stay(400, DELETE);
    expect(editor.dock.store.get().visible).toBe(false);
    release(DELETE);
    expect(editor.board.size).toBe(1);
  });
});

describe('crop by hand (§12.9.4)', () => {
  /** 320×240 image centred at (300, 400): x 140..460, y 280..520. */
  function enter(): string {
    const id = add(300, 400, 320, 240);
    expect(editor.beginCrop(id)).toBe(true);
    return id;
  }

  it('a pinch within the magnet of a handle drags it: the crop shrinks, the content stays, one "Crop" step', () => {
    const id = enter();
    const left = item(id).x - item(id).width / 2;
    for (let i = 0; i < 5; i++) frame('open', 465, 400);
    frame('pinch', 465, 400);
    expect(gestures.mode).toBe('crop');
    expect(gestures.roleOf(pipeline.tracks.find((tr) => tr.active)!)).toBe('crop');
    for (let i = 1; i <= 8; i++) frame('pinch', 465 - i * 10, 400);
    release({ x: 385, y: 400 });
    expect(item(id).crop).toMatchObject({ x: 0, y: 0, width: 240, height: 240 });
    expect(item(id).x - item(id).width / 2).toBe(left);
    expect(editor.history.undoLabel).toBe('Crop');
    expect(editor.cropId).toBe(id);
    expect(gestures.mode).not.toBe('crop');
  });

  it('a pinch inside the item slides the crop window', () => {
    const id = enter();
    editor.setCrop(id, { x: 40, y: 20, width: 200, height: 180 });
    const it0 = item(id);
    const c = { x: it0.x, y: it0.y };
    for (let i = 0; i < 5; i++) frame('open', c.x, c.y);
    frame('pinch', c.x, c.y);
    for (let i = 1; i <= 4; i++) frame('pinch', c.x + i * 5, c.y);
    release({ x: c.x + 20, y: c.y });
    expect(item(id).crop!.x).toBeCloseTo(60, 5);
    expect(item(id).crop).toMatchObject({ y: 20, width: 200, height: 180 });
    expect(editor.history.undoLabel).toBe('Crop');
  });

  it('a pinch outside the item ends crop mode and starts nothing else', () => {
    const id = enter();
    const cam = { x: editor.camera.x, y: editor.camera.y };
    for (let i = 0; i < 5; i++) frame('open', 800, 200);
    frame('pinch', 800, 200);
    for (let i = 1; i <= 6; i++) frame('pinch', 800 + i * 10, 200);
    expect(editor.cropId).toBeNull();
    expect(gestures.mode === 'pan' || gestures.mode === 'move').toBe(false);
    expect({ x: editor.camera.x, y: editor.camera.y }).toEqual(cam);
    expect(item(id).crop).toBeUndefined();
  });
});
