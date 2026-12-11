// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { Editor } from '../engine/editor';
import { PerfStats } from '../engine/perf';
import type { OverlaySource } from '../engine/renderer';
import { HandsController } from './hands';
import type { RawHandInput } from './landmarks';
import { generateLandmarks } from './synthetic';

let editor: Editor;
let hands: HandsController;
let hand: RawHandInput;

beforeEach(() => {
  editor = new Editor();
  editor.setViewport(1000, 800);
  const overlay: OverlaySource = { marquee: null, pointerHoverId: null, hands: [], paused: false, version: 0 };
  hands = new HandsController(editor, overlay, 'camera', new PerfStats());
  hands.state.patch({ cameraOn: true });
  hand = { handedness: 'Right', score: 0.95, landmarks: generateLandmarks({ handedness: 'Right', pose: 'open', x: 500, y: 400 }, hands.ctx) };
});

const visibleHands = () => hands.pipeline.tracks.filter((t) => t.active).length;

describe('camera results after the session ended', () => {
  it('a result arriving after the camera stopped never creates a (ghost) hand', () => {
    hands.onCameraFrame(0, [hand], 4 / 3, 0);
    expect(visibleHands()).toBe(1);
    expect(editor.gestureMode).toBe('hover');

    hands.stopCamera();
    expect(visibleHands()).toBe(0);
    expect(editor.gestureMode).toBe('idle');

    // The worker's last in-flight result lands after teardown.
    hands.onCameraFrame(33, [hand], 4 / 3, 0);
    expect(visibleHands()).toBe(0);
    expect(editor.gestureMode).toBe('idle');
    expect(hands.state.get().status).toBe('idle');
  });

  it('a stopped camera ends an in-flight pinch gesture and commits it', () => {
    hands.setTuning({ pinch: { minTrackMs: 0 } });
    const pinch = { ...hand, landmarks: generateLandmarks({ handedness: 'Right', pose: 'pinch', x: 500, y: 400 }, hands.ctx) };
    hands.onCameraFrame(0, [pinch], 4 / 3, 0);
    hands.onCameraFrame(16, [{ ...pinch, landmarks: generateLandmarks({ handedness: 'Right', pose: 'pinch', x: 560, y: 400 }, hands.ctx) }], 4 / 3, 0);
    expect(editor.gestureMode).toBe('pan');
    hands.stopCamera();
    expect(editor.gestureMode).toBe('idle');
    expect(visibleHands()).toBe(0);
  });

  it('camera results are ignored while the source is synthetic or the tab is hidden', () => {
    hands.setInputSource('synthetic');
    hands.onCameraFrame(0, [hand], 4 / 3, 0);
    expect(visibleHands()).toBe(0);
    hands.setInputSource('camera');
    hands.setHidden(true);
    hands.onCameraFrame(16, [hand], 4 / 3, 0);
    expect(visibleHands()).toBe(0);
  });
});

describe('frame smoothing default', () => {
  const make = () => new HandsController(new Editor(), { marquee: null, pointerHoverId: null, hands: [], paused: false, version: 0 }, 'camera', new PerfStats());
  beforeEach(() => localStorage.clear());

  it('is off for new users', () => {
    expect(make().tuning.upsample).toBe(false);
  });

  it('ignores an upsample value saved only as the old default', () => {
    localStorage.setItem('hands.tuning', JSON.stringify({ upsample: true, predictionMs: 12 }));
    const t = make().tuning;
    expect(t.upsample).toBe(false);
    expect(t.predictionMs).toBe(12);
  });

  it('keeps an explicit choice across reloads', () => {
    make().setTuning({ upsample: true });
    expect(make().tuning.upsample).toBe(true);
  });
});

describe('pinch v2 migration of saved tunings', () => {
  const make = () => new HandsController(new Editor(), { marquee: null, pointerHoverId: null, hands: [], paused: false, version: 0 }, 'camera', new PerfStats());
  const saved = () => JSON.parse(localStorage.getItem('hands.tuning')!) as { pinch: Record<string, number> };
  beforeEach(() => localStorage.clear());

  it('old defaults are replaced by the new ones silently, once', () => {
    localStorage.setItem('hands.tuning', JSON.stringify({ pinch: { enter: 0.32, exit: 0.45, releaseMs: 60 }, cursorSpeed: 1.5 }));
    const h = make();
    expect(h.pinchMigration).toBe('defaults');
    expect(h.tuning.pinch).toEqual({ enter: 0.22, exit: 0.32, release: 0.07, releaseMs: 15, minTrackMs: 100 });
    expect(h.tuning.cursorSpeed).toBe(1.5);
    expect(saved().pinch.release).toBe(0.07);
    expect(make().pinchMigration).toBe('none');
  });

  it('a slider choice keeps its sensitivity, gets the new release behaviour, and is reported', () => {
    localStorage.setItem('hands.tuning', JSON.stringify({ pinch: { enter: 0.38, exit: 0.51, releaseMs: 60 } }));
    const h = make();
    expect(h.pinchMigration).toBe('custom');
    expect(h.tuning.pinch).toEqual({ enter: 0.38, exit: 0.51, release: 0.07, releaseMs: 15, minTrackMs: 100 });
    expect(make().pinchMigration).toBe('none');
  });

  it('a v2 tuning is loaded as saved', () => {
    make().setTuning({ pinch: { enter: 0.18, release: 0.05 } });
    const h = make();
    expect(h.pinchMigration).toBe('none');
    expect(h.tuning.pinch).toMatchObject({ enter: 0.18, release: 0.05 });
  });
});
