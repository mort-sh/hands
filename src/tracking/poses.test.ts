import { beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../engine/editor';
import { type GestureEvent, GestureEngine } from './gestures';
import { HandPipeline } from './pipeline';
import { generateLandmarks, type SyntheticHand, type SyntheticPose } from './synthetic';
import { cloneTuning, DEFAULT_TUNING, mergeTuning, type Tuning } from './tuning';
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
  gestures.onEvent = (e) => events.push(e);
});

function frame(...hands: SyntheticHand[]): void {
  pipeline.process(
    t,
    hands.map((h) => ({ handedness: h.handedness, score: 0.95, landmarks: generateLandmarks(h, pipeline.ctx) })),
    4 / 3,
  );
  gestures.update(t, pipeline.tracks);
  t += FRAME;
}
const R = (pose: SyntheticPose, x = 500, y = 400): SyntheticHand => ({ handedness: 'Right', pose, x, y });
const L = (pose: SyntheticPose, x = 300, y = 400): SyntheticHand => ({ handedness: 'Left', pose, x, y });
const holdFor = (ms: number, ...hands: SyntheticHand[]) => {
  const end = t + ms;
  while (t <= end) frame(...hands);
};
const poseEvents = () => events.filter((e) => e.type === 'pose');

describe('pose hold-to-confirm', () => {
  it('fires the bound action once after poseHoldMs of a still pose, never before', () => {
    frame(R('victory'));
    holdFor(tuning.poseHoldMs - 40, R('victory'));
    expect(poseEvents()).toEqual([]);
    const tr = pipeline.tracks.find((x) => x.active)!;
    expect(tr.posePending).toBe('victory');
    expect(tr.poseProgress).toBeGreaterThan(0.8);
    expect(tr.poseProgress).toBeLessThan(1);
    holdFor(80, R('victory'));
    expect(poseEvents()).toEqual([{ type: 'pose', pose: 'victory', action: 'fit', handId: tr.id }]);
    // Keeps holding: does not repeat until the pose is released and shown again.
    holdFor(2000, R('victory'));
    expect(poseEvents()).toHaveLength(1);
    holdFor(100, R('open'));
    holdFor(tuning.poseHoldMs + 50, R('victory'));
    expect(poseEvents()).toHaveLength(2);
  });

  it('restarts the hold when the hand moves more than poseMaxMovePx', () => {
    frame(R('thumbsUp', 500, 400));
    holdFor(tuning.poseHoldMs * 0.75, R('thumbsUp', 500, 400));
    holdFor(16, R('thumbsUp', 500 + tuning.poseMaxMovePx + 20, 400));
    holdFor(tuning.poseHoldMs * 0.75, R('thumbsUp', 500 + tuning.poseMaxMovePx + 20, 400));
    expect(poseEvents()).toEqual([]);
    holdFor(tuning.poseHoldMs * 0.4, R('thumbsUp', 500 + tuning.poseMaxMovePx + 20, 400));
    expect(poseEvents().map((e) => e.type === 'pose' && e.action)).toEqual(['undo']);
  });

  it('ignores poses bound to "none" and respects remapping', () => {
    mergeTuning(tuning, { poseActions: { victory: 'none', point: 'select-all' } });
    holdFor(1500, R('victory'));
    expect(poseEvents()).toEqual([]);
    holdFor(100, R('open'));
    holdFor(tuning.poseHoldMs + 50, R('point'));
    expect(poseEvents().map((e) => e.type === 'pose' && e.action)).toEqual(['select-all']);
  });

  it('while paused only a pose bound to "pause" may fire (so a pose can resume)', () => {
    editor.paused = true;
    holdFor(1500, R('victory'));
    expect(poseEvents()).toEqual([]);
    holdFor(100, R('open'));
    holdFor(tuning.poseHoldMs + 50, R('rock'));
    expect(poseEvents().map((e) => e.type === 'pose' && e.action)).toEqual(['pause']);
  });

  it('pinching never counts as holding a pose', () => {
    holdFor(2000, R('pinch'));
    expect(poseEvents()).toEqual([]);
  });
});

describe('fist grab-pan', () => {
  it('pans the camera with the fist after grabHoldMs and ends when the fist opens', () => {
    editor.camera.set(0, 0, 1);
    frame(R('fist', 400, 400));
    holdFor(tuning.grabHoldMs + 20, R('fist', 400, 400));
    expect(gestures.mode).toBe('pan');
    for (let i = 1; i <= 10; i++) frame(R('fist', 400 + i * 10, 400));
    holdFor(150, R('fist', 500, 400)); // settle so no release glide
    expect(editor.camera.x).toBeCloseTo(-100, 3);
    expect(editor.history.canUndo).toBe(false);
    holdFor(200, R('open', 500, 400));
    expect(gestures.mode).toBe('hover');
    expect(events.filter((e) => e.type === 'end')).toEqual([{ type: 'end', mode: 'pan' }]);
  });

  it('a brief fist (shorter than grabHoldMs) does nothing', () => {
    editor.camera.set(0, 0, 1);
    holdFor(tuning.grabHoldMs - 60, R('fist', 400, 400));
    holdFor(100, R('open', 450, 400));
    expect(editor.camera.x).toBe(0);
    expect(gestures.mode).toBe('hover');
  });
});

describe('dominant hand', () => {
  it('ignores one-hand pinches from the other hand', () => {
    mergeTuning(tuning, { dominantHand: 'Right' });
    editor.camera.set(0, 0, 1);
    frame(L('pinch', 300, 300));
    for (let i = 1; i <= 5; i++) frame(L('pinch', 300 + i * 10, 300));
    expect(gestures.mode).toBe('hover');
    expect(editor.camera.x).toBe(0);
  });

  it('lets the other hand join a two-hand gesture', () => {
    mergeTuning(tuning, { dominantHand: 'Right' });
    editor.camera.set(0, 0, 1);
    frame(R('pinch', 600, 400), L('open', 400, 400));
    expect(gestures.mode).toBe('pan');
    frame(R('pinch', 600, 400), L('pinch', 400, 400));
    expect(gestures.mode).toBe('twoHandCanvas');
  });
});

describe('lifecycle events', () => {
  it('emits start and end for a gesture', () => {
    frame(R('pinch', 300, 300));
    for (let i = 1; i <= 5; i++) frame(R('pinch', 300 + i * 20, 300));
    holdFor(100, R('open', 400, 300));
    expect(events.map((e) => e.type)).toEqual(['start', 'end']);
    expect(events[0]).toMatchObject({ type: 'start', mode: 'pan' });
  });
});

describe('tuning merge', () => {
  it('rejects unknown actions and invalid values', () => {
    const t2 = cloneTuning(DEFAULT_TUNING);
    mergeTuning(t2, {
      poseActions: { fist: 'explode' as never, rock: 'fit' },
      dominantHand: 'Middle' as never,
      poseHoldMs: 1e9,
      cursorSpeed: Number.NaN,
    });
    expect(t2.poseActions.fist).toBe('grab-pan');
    expect(t2.poseActions.rock).toBe('fit');
    expect(t2.dominantHand).toBe('either');
    expect(t2.poseHoldMs).toBe(3000);
    expect(t2.cursorSpeed).toBe(1);
  });
});
