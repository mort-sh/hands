import { beforeEach, describe, expect, it } from 'vitest';
import type { RawHandInput } from './landmarks';
import { HandPipeline, PinchLatch } from './pipeline';
import { generateLandmarks, type SyntheticHand } from './synthetic';
import { cloneTuning, DEFAULT_TUNING, type Tuning } from './tuning';

const P = DEFAULT_TUNING.pinch; // enter 0.32, exit 0.45, releaseMs 60

describe('PinchLatch', () => {
  let l: PinchLatch;
  beforeEach(() => {
    l = new PinchLatch();
  });

  it('engages immediately below enter, with down on that frame only', () => {
    l.update(0.31, true, P, 0, 10, 20);
    expect(l.engaged).toBe(true);
    expect(l.down).toBe(true);
    expect([l.startT, l.startX, l.startY]).toEqual([0, 10, 20]);
    l.update(0.2, true, P, 16, 10, 20);
    expect(l.engaged).toBe(true);
    expect(l.down).toBe(false);
  });

  it('does not engage inside the hysteresis band or when the gate fails', () => {
    l.update(0.4, true, P, 0, 0, 0);
    expect(l.engaged).toBe(false);
    l.update(0.1, false, P, 16, 0, 0);
    expect(l.engaged).toBe(false);
  });

  it('stays engaged inside the band without going pending', () => {
    l.update(0.1, true, P, 0, 0, 0);
    l.update(0.44, true, P, 16, 0, 0);
    l.update(0.44, true, P, 200, 0, 0);
    expect(l.engaged).toBe(true);
    expect(l.pending).toBe(false);
  });

  it('releases only after releaseMs of open frames, measuring duration to the first open frame', () => {
    l.update(0.1, true, P, 0, 0, 0);
    l.update(0.1, true, P, 16, 0, 0);
    l.update(0.6, true, P, 32, 0, 0); // first open frame
    expect(l.engaged).toBe(true);
    expect(l.pending).toBe(true);
    expect(l.up).toBe(false);
    l.update(0.6, true, P, 48, 0, 0);
    l.update(0.6, true, P, 80, 0, 0); // 48 ms after the first open frame
    expect(l.engaged).toBe(true);
    l.update(0.6, true, P, 92, 0, 0); // 60 ms
    expect(l.engaged).toBe(false);
    expect(l.up).toBe(true);
    expect(l.pending).toBe(false);
    expect(l.duration).toBe(32);
    l.update(0.6, true, P, 108, 0, 0);
    expect(l.up).toBe(false);
  });

  it('a single long open frame is not enough: needs two frames spanning releaseMs', () => {
    l.update(0.1, true, P, 0, 0, 0);
    l.update(0.9, true, P, 1000, 0, 0);
    expect(l.engaged).toBe(true);
    l.update(0.9, true, P, 1060, 0, 0);
    expect(l.up).toBe(true);
  });

  it('a gate failure counts as open (fist while pinching releases)', () => {
    l.update(0.1, true, P, 0, 0, 0);
    l.update(0.1, false, P, 16, 0, 0);
    expect(l.pending).toBe(true);
    l.update(0.1, false, P, 76, 0, 0);
    expect(l.up).toBe(true);
  });

  it('re-closing during pending cancels the release and resumes tracking', () => {
    l.update(0.1, true, P, 0, 0, 0);
    l.update(0.6, true, P, 16, 0, 0);
    l.update(0.2, true, P, 32, 5, 5);
    expect(l.pending).toBe(false);
    l.update(0.6, true, P, 48, 5, 5);
    l.update(0.6, true, P, 100, 5, 5); // 52 ms since the new first-open frame
    expect(l.engaged).toBe(true);
    l.update(0.6, true, P, 108, 5, 5);
    expect(l.up).toBe(true);
    expect(l.duration).toBe(48);
  });

  it('freezes hold position while pending and tracks travel while closed', () => {
    l.update(0.1, true, P, 0, 100, 100);
    l.update(0.1, true, P, 16, 130, 140); // 50 px from start
    l.update(0.1, true, P, 32, 110, 100); // back to 10 px
    expect([l.holdX, l.holdY, l.holdT]).toEqual([110, 100, 32]);
    l.update(0.6, true, P, 48, 400, 400); // opening: cursor jumps, hold stays
    expect([l.holdX, l.holdY, l.holdT]).toEqual([110, 100, 32]);
    expect(l.travel).toBe(50); // max, not final; open frames do not count
  });

  it('reset force-releases without an up edge and poisons travel (never a tap)', () => {
    l.update(0.1, true, P, 0, 0, 0);
    l.reset();
    expect(l.engaged).toBe(false);
    expect(l.up).toBe(false);
    expect(l.travel).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('HandPipeline', () => {
  let tuning: Tuning;
  let pipe: HandPipeline;
  beforeEach(() => {
    tuning = cloneTuning(DEFAULT_TUNING);
    pipe = new HandPipeline({ viewportWidth: 1000, viewportHeight: 800, aspect: 4 / 3, tuning });
  });

  const raw = (h: SyntheticHand): RawHandInput => ({
    handedness: h.handedness,
    score: h.score ?? 0.95,
    landmarks: generateLandmarks(h, pipe.ctx),
  });
  const frame = (t: number, ...hands: SyntheticHand[]) => pipe.process(t, hands.map(raw), 4 / 3);
  const active = () => pipe.tracks.filter((tr) => tr.active);
  const byHand = (h: 'Left' | 'Right') => pipe.tracks.find((tr) => tr.active && tr.handedness === h)!;

  it('creates a track whose first cursor lands exactly (even with smoothing)', () => {
    frame(0, { handedness: 'Right', pose: 'open', x: 321, y: 456 });
    const [tr] = active();
    expect(tr).toBeDefined();
    expect(tr!.present).toBe(true);
    expect(tr!.id).toBeGreaterThan(0);
    expect(tr!.x).toBeCloseTo(321, 3);
    expect(tr!.y).toBeCloseTo(456, 3);
    expect(tr!.rawX).toBeCloseTo(321, 3);
    expect(tr!.pose).toBe('open');
    expect(pipe.activeCount()).toBe(1);
  });

  it('smooths jumps when enabled and is exact when disabled', () => {
    frame(0, { handedness: 'Right', pose: 'open', x: 100, y: 100 });
    frame(16, { handedness: 'Right', pose: 'open', x: 300, y: 100 });
    const tr = active()[0]!;
    expect(tr.rawX).toBeCloseTo(300, 3);
    expect(tr.x).toBeGreaterThan(100);
    expect(tr.x).toBeLessThan(300);
    tuning.smoothing.enabled = false;
    frame(32, { handedness: 'Right', pose: 'open', x: 500, y: 100 });
    expect(tr.x).toBeCloseTo(500, 3);
  });

  it('keeps track identity when detection order swaps', () => {
    frame(0, { handedness: 'Left', pose: 'open', x: 200, y: 400 }, { handedness: 'Right', pose: 'open', x: 800, y: 400 });
    const leftId = byHand('Left').id;
    const rightId = byHand('Right').id;
    expect(leftId).not.toBe(rightId);
    const leftTrack = byHand('Left');
    frame(16, { handedness: 'Right', pose: 'open', x: 790, y: 410 }, { handedness: 'Left', pose: 'open', x: 210, y: 390 });
    expect(byHand('Left').id).toBe(leftId);
    expect(byHand('Right').id).toBe(rightId);
    expect(byHand('Left')).toBe(leftTrack);
    expect(byHand('Left').rawX).toBeCloseTo(210, 3);
  });

  it('matches by position when both hands report the same handedness', () => {
    frame(0, { handedness: 'Right', pose: 'open', x: 200, y: 400 }, { handedness: 'Right', pose: 'open', x: 800, y: 400 });
    const near200 = active().find((t) => t.rawX < 500)!.id;
    frame(16, { handedness: 'Right', pose: 'open', x: 780, y: 400 }, { handedness: 'Right', pose: 'open', x: 220, y: 400 });
    expect(active().find((t) => t.rawX < 500)!.id).toBe(near200);
  });

  it('handedness penalty: prefers a farther same-hand detection over a nearer other-hand one', () => {
    frame(0, { handedness: 'Left', pose: 'open', x: 300, y: 400 });
    const id = active()[0]!.id;
    // Right hand appears exactly where the Left track was; the Left hand moved 300 px (< penalty ≈ 384 px).
    frame(16, { handedness: 'Right', pose: 'open', x: 300, y: 400 }, { handedness: 'Left', pose: 'open', x: 600, y: 400 });
    expect(byHand('Left').id).toBe(id);
    expect(byHand('Left').rawX).toBeCloseTo(600, 3);
    expect(byHand('Right').id).not.toBe(id);
  });

  it('distance wins over the handedness penalty for a far jump', () => {
    frame(0, { handedness: 'Left', pose: 'open', x: 100, y: 400 });
    const id = active()[0]!.id;
    // Handedness flips (mis-classification) at nearly the same spot; the only Left detection is 800 px away.
    frame(16, { handedness: 'Right', pose: 'open', x: 105, y: 400 }, { handedness: 'Left', pose: 'open', x: 900, y: 400 });
    const kept = pipe.tracks.find((t) => t.id === id)!;
    expect(kept.handedness).toBe('Right');
    expect(kept.rawX).toBeCloseTo(105, 3);
  });

  it('ignores detections below minConfidence and extra hands beyond two', () => {
    frame(0, { handedness: 'Right', pose: 'open', x: 500, y: 400, score: 0.49 });
    expect(pipe.activeCount()).toBe(0);
    frame(16, { handedness: 'Right', pose: 'open', x: 500, y: 400, score: 0.5 });
    expect(pipe.activeCount()).toBe(1);
    pipe.clear();
    frame(
      32,
      { handedness: 'Right', pose: 'open', x: 100, y: 100 },
      { handedness: 'Left', pose: 'open', x: 500, y: 100 },
      { handedness: 'Left', pose: 'open', x: 900, y: 100 },
    );
    expect(pipe.activeCount()).toBe(2);
    expect(active().some((t) => t.rawX > 800)).toBe(false);
  });

  it('a low-confidence frame counts as missing (grace), not as a new hand', () => {
    frame(0, { handedness: 'Right', pose: 'open', x: 500, y: 400 });
    const id = active()[0]!.id;
    frame(16, { handedness: 'Right', pose: 'open', x: 500, y: 400, score: 0.1 });
    expect(active()[0]!.present).toBe(false);
    frame(32, { handedness: 'Right', pose: 'open', x: 500, y: 400 });
    expect(active()[0]!.id).toBe(id);
    expect(active()[0]!.present).toBe(true);
  });

  it('holds a missing hand through lostGraceMs, then drops it with lost set for one frame', () => {
    frame(0, { handedness: 'Right', pose: 'pinch', x: 500, y: 400 });
    const tr = active()[0]!;
    expect(tr.index.engaged).toBe(true);
    frame(100);
    expect(tr.active).toBe(true);
    expect(tr.present).toBe(false);
    expect(tr.lost).toBe(false);
    expect(tr.index.engaged).toBe(true); // latch held through the gap
    frame(150);
    expect(tr.active).toBe(true);
    frame(151);
    expect(tr.active).toBe(false);
    expect(tr.lost).toBe(true);
    expect(tr.index.engaged).toBe(false);
    expect(tr.index.up).toBe(false); // a drop is not a release
    frame(167);
    expect(tr.lost).toBe(false);
  });

  it('re-appearance within the grace keeps the id; after a drop it gets a new one', () => {
    frame(0, { handedness: 'Right', pose: 'open', x: 500, y: 400 });
    const id = active()[0]!.id;
    frame(80);
    frame(140, { handedness: 'Right', pose: 'open', x: 520, y: 400 });
    expect(active()[0]!.id).toBe(id);
    frame(300);
    expect(pipe.activeCount()).toBe(0);
    frame(316, { handedness: 'Right', pose: 'open', x: 520, y: 400 });
    expect(active()[0]!.id).not.toBe(id);
  });

  it('drives the index latch from the pinch pose: engage, frozen pending, release with duration', () => {
    tuning.smoothing.enabled = false;
    frame(0, { handedness: 'Left', pose: 'pinch', x: 400, y: 300 });
    const tr = active()[0]!;
    expect(tr.index.down).toBe(true);
    expect(tr.pose).toBe('pinch');
    frame(16, { handedness: 'Left', pose: 'pinch', x: 410, y: 300 });
    expect(tr.index.down).toBe(false);
    frame(32, { handedness: 'Left', pose: 'open', x: 480, y: 300 });
    expect(tr.index.engaged).toBe(true);
    expect(tr.index.pending).toBe(true);
    expect(tr.index.holdX).toBeCloseTo(410, 3);
    frame(48, { handedness: 'Left', pose: 'open', x: 480, y: 300 });
    frame(64, { handedness: 'Left', pose: 'open', x: 480, y: 300 });
    frame(80, { handedness: 'Left', pose: 'open', x: 480, y: 300 });
    expect(tr.index.engaged).toBe(true);
    frame(96, { handedness: 'Left', pose: 'open', x: 480, y: 300 });
    expect(tr.index.up).toBe(true);
    expect(tr.index.duration).toBe(32);
    expect(tr.index.travel).toBeCloseTo(10, 3);
    expect(tr.pose).toBe('open');
  });

  it('middle pinch engages only the middle latch; fists engage neither', () => {
    frame(0, { handedness: 'Right', pose: 'middlePinch', x: 500, y: 400 });
    const tr = active()[0]!;
    expect(tr.middle.engaged).toBe(true);
    expect(tr.index.engaged).toBe(false);
    expect(tr.pose).toBe('middlePinch');
    pipe.clear();
    frame(16, { handedness: 'Right', pose: 'fist', x: 500, y: 400 });
    const f = active()[0]!;
    expect(f.index.engaged || f.middle.engaged).toBe(false);
    expect(f.pose).toBe('fist');
  });

  it('clear() drops every track immediately', () => {
    frame(0, { handedness: 'Right', pose: 'pinch', x: 500, y: 400 }, { handedness: 'Left', pose: 'open', x: 100, y: 400 });
    pipe.clear();
    expect(pipe.activeCount()).toBe(0);
    expect(pipe.tracks.every((t) => t.lost && !t.index.engaged)).toBe(true);
  });
});
