import { beforeEach, describe, expect, it } from 'vitest';
import { PINCH_MIN_REACH, type RawHandInput } from './landmarks';
import { HandPipeline, PinchLatch } from './pipeline';
import { generateLandmarks, type SyntheticHand } from './synthetic';
import { cloneTuning, DEFAULT_TUNING, type Tuning } from './tuning';
import { legacyTiming } from './legacyTiming';

const P = DEFAULT_TUNING.pinch; // enter 0.22, release 0.07, exit 0.32, releaseMs 15

/** Deterministic noise in [−1, 1] (mulberry32). */
function noise(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

/**
 * Feeds a ratio timeline (one entry per frame, `dt` ms apart, optional raw speed px/s per frame) and
 * returns the engaged state after each frame.
 */
function play(l: PinchLatch, ratios: readonly number[], dt = 33, speed: number | readonly number[] = 0, t0 = 0): boolean[] {
  return ratios.map((r, i) => {
    l.update(r, true, P, t0 + i * dt, i, 0, typeof speed === 'number' ? speed : speed[i]!);
    return l.engaged;
  });
}

describe('PinchLatch (pinch v2)', () => {
  let l: PinchLatch;
  beforeEach(() => {
    l = new PinchLatch();
  });

  it('engages immediately below enter, with down on that frame only', () => {
    l.update(0.21, true, P, 0, 10, 20);
    expect(l.engaged).toBe(true);
    expect(l.down).toBe(true);
    expect([l.startT, l.startX, l.startY]).toEqual([0, 10, 20]);
    l.update(0.12, true, P, 16, 10, 20);
    expect(l.engaged).toBe(true);
    expect(l.down).toBe(false);
  });

  it('a fingertip gap that is not contact never engages; a failing gate (fist) never engages', () => {
    expect(play(l, [0.6, 0.4, 0.3, 0.25, 0.23, 0.25])).toEqual([false, false, false, false, false, false]);
    l.update(0.05, false, P, 400, 0, 0);
    expect(l.engaged).toBe(false);
  });

  it('learns the contact level from two-frame maxima and releases `release` above it', () => {
    play(l, [0.5, 0.2, 0.1, 0.1, 0.1]);
    expect(l.contact).toBeCloseTo(0.1, 9);
    expect(l.releaseAt).toBeCloseTo(0.17, 9);
    // 0.17 holds; two frames above it release on the second.
    expect(play(l, [0.17, 0.12, 0.18, 0.18], 33, 0, 200)).toEqual([true, true, true, false]);
    expect(l.up).toBe(true);
  });

  it('a single jittery dip does not lower the contact level', () => {
    play(l, [0.5, 0.2, 0.15, 0.15, 0.02, 0.15, 0.15]);
    expect(l.contact).toBeCloseTo(0.15, 9);
  });

  it('slow open: releases on the frame the ratio crosses the threshold (opening-velocity cue)', () => {
    const open = [0.5, 0.2, 0.1, 0.1, 0.1, 0.12, 0.14, 0.16, 0.18, 0.2, 0.24, 0.3];
    const r = play(l, open);
    expect(r.slice(1, 8).every(Boolean)).toBe(true);
    expect(r[8]).toBe(false); // 0.18 > 0.17 with 0.16 already rising through the band
    expect(r.slice(9).some(Boolean)).toBe(false);
  });

  it('fast open (one big step): the second open frame confirms, ≈ one frame later', () => {
    const r = play(l, [0.5, 0.1, 0.1, 0.1, 0.9, 0.9, 0.9]);
    expect(r).toEqual([false, true, true, true, true, false, false]);
    expect(l.duration).toBe(99); // engage frame (33) → first open frame (132)
  });

  it('releaseMs 0 releases on the first open frame', () => {
    const p0 = { ...P, releaseMs: 0 };
    l.update(0.1, true, p0, 0, 0, 0);
    l.update(0.1, true, p0, 33, 0, 0);
    l.update(0.9, true, p0, 66, 0, 0);
    expect(l.up).toBe(true);
  });

  it('jitter around the engage threshold engages once and never flickers', () => {
    const n = noise(1);
    const ratios = Array.from({ length: 120 }, () => 0.22 + n() * 0.03);
    const r = play(l, ratios, 16);
    const first = r.indexOf(true);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(r.slice(first).every(Boolean)).toBe(true);
  });

  it('a held pinch with ±0.03 jitter never releases', () => {
    const n = noise(2);
    const ratios = [0.5, ...Array.from({ length: 300 }, () => 0.12 + n() * 0.03)];
    expect(play(l, ratios, 16).slice(1).every(Boolean)).toBe(true);
  });

  it('jitter around the release threshold releases once and does not re-engage (re-arm)', () => {
    play(l, [0.5, 0.1, 0.1, 0.1]);
    const n = noise(3);
    const ratios = Array.from({ length: 120 }, () => 0.17 + n() * 0.02);
    const r = play(l, ratios, 16, 0, 1000);
    const off = r.indexOf(false);
    expect(off).toBeGreaterThanOrEqual(0);
    expect(r.slice(off).some(Boolean)).toBe(false);
  });

  it('re-pinch right after a release engages again (below the re-arm level)', () => {
    play(l, [0.5, 0.1, 0.1, 0.1, 0.18, 0.19]);
    expect(l.engaged).toBe(false);
    expect(l.engageAt).toBeCloseTo(0.14, 9); // released at 0.17 → re-arm 0.03 below
    expect(play(l, [0.15, 0.12], 33, 0, 300)).toEqual([false, true]);
    expect(l.down).toBe(true);
  });

  it('tap: a short pinch reports its closed duration up to the first open frame', () => {
    play(l, [0.6, 0.1, 0.1, 0.1, 0.8, 0.8], 33);
    expect(l.up).toBe(true);
    expect(l.duration).toBe(99);
  });

  it('fast drag with blur-like noise keeps the grab; isolated spikes never release', () => {
    const n = noise(4);
    const ratios = [0.5, 0.1, ...Array.from({ length: 60 }, (_, i) => 0.1 + Math.abs(n()) * 0.1 + (i % 9 === 4 ? 0.12 : 0))];
    expect(play(l, ratios, 33, 2000).slice(1).every(Boolean)).toBe(true);
  });

  it('fast motion raises the threshold by up to 0.08 but never above exit', () => {
    play(l, [0.5, 0.1, 0.1]);
    expect(play(l, [0.24, 0.24, 0.24], 33, 2000, 100).every(Boolean)).toBe(true);
    expect(l.releaseAt).toBeCloseTo(0.25, 9);
    expect(play(l, [0.26, 0.26], 33, 2000, 300)).toEqual([true, false]);
    const k = new PinchLatch();
    const loose = { ...P, release: 0.3 };
    k.update(0.1, true, loose, 0, 0, 0);
    k.update(0.1, true, loose, 33, 0, 0, 5000);
    expect(k.releaseAt).toBe(loose.exit);
    k.update(0.33, true, loose, 66, 0, 0, 5000);
    k.update(0.33, true, loose, 99, 0, 0, 5000);
    expect(k.engaged).toBe(false); // a visibly open hand releases at any speed
  });

  it('a gate failure counts as open (fist while pinching releases)', () => {
    l.update(0.1, true, P, 0, 0, 0);
    l.update(0.1, false, P, 16, 0, 0);
    expect(l.pending).toBe(true);
    l.update(0.1, false, P, 32, 0, 0);
    expect(l.up).toBe(true);
  });

  it('re-closing during pending cancels the release and resumes tracking', () => {
    l.update(0.1, true, P, 0, 0, 0);
    l.update(0.1, true, P, 16, 0, 0);
    l.update(0.6, true, P, 32, 0, 0);
    expect(l.pending).toBe(true);
    l.update(0.1, true, P, 48, 5, 5);
    expect(l.pending).toBe(false);
    expect(l.engaged).toBe(true);
    l.update(0.6, true, P, 64, 5, 5);
    l.update(0.6, true, P, 80, 5, 5);
    expect(l.up).toBe(true);
    expect(l.duration).toBe(64);
  });

  it('freezes the hold position while pending and tracks travel while closed', () => {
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
    tuning = legacyTiming(cloneTuning(DEFAULT_TUNING));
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
    expect(tr.index.up).toBe(true);
    expect(tr.index.duration).toBe(32);
    expect(tr.index.travel).toBeCloseTo(10, 3);
    expect(tr.pose).toBe('open');
  });

  it('synthetic poses sit clearly inside engage (pinches) or outside release / the reach gate (others)', () => {
    for (const pose of ['pinch', 'middlePinch', 'open', 'point', 'victory', 'rock', 'thumbsUp'] as const) {
      pipe.clear();
      frame(0, { handedness: 'Right', pose, x: 500, y: 400 });
      const m = active()[0]!.metrics;
      if (pose === 'pinch') expect(m.indexPinch).toBeLessThan(P.enter / 2);
      else if (pose === 'middlePinch') expect(m.middlePinch).toBeLessThan(P.enter / 2);
      else {
        expect(m.indexPinch > P.exit * 2 || m.reach[0]! <= PINCH_MIN_REACH).toBe(true);
        expect(m.middlePinch > P.exit * 2 || m.reach[1]! <= PINCH_MIN_REACH).toBe(true);
      }
    }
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

describe('HandPipeline §12 (default timings)', () => {
  let tuning: Tuning;
  let pipe: HandPipeline;
  beforeEach(() => {
    tuning = cloneTuning(DEFAULT_TUNING);
    tuning.smoothing.enabled = false;
    pipe = new HandPipeline({ viewportWidth: 1000, viewportHeight: 800, aspect: 4 / 3, tuning });
  });
  const frame = (t: number, ...hands: SyntheticHand[]) =>
    pipe.process(t, hands.map((h) => ({ handedness: h.handedness, score: 0.95, landmarks: generateLandmarks(h, pipe.ctx) })), 4 / 3);
  const R = (pose: SyntheticHand['pose'], x: number, y: number): SyntheticHand => ({ handedness: 'Right', pose, x, y });
  const track = () => pipe.tracks.find((tr) => tr.active)!;

  it('a new track cannot pinch for pinch.minTrackMs, then engages where the hand is', () => {
    frame(0, R('pinch', 300, 300));
    expect(track().index.engaged).toBe(false);
    frame(66, R('pinch', 310, 300));
    expect(track().index.engaged).toBe(false);
    frame(100, R('pinch', 320, 300));
    expect(track().index.down).toBe(true);
    expect(track().index.startX).toBeCloseTo(320, 3);
  });

  it('a pinching hand survives pinchLostGraceMs of missing frames; a hovering one only lostGraceMs', () => {
    frame(0, R('open', 300, 300));
    frame(120, R('pinch', 300, 300));
    expect(track().index.engaged).toBe(true);
    frame(400);
    expect(track().active).toBe(true);
    frame(521);
    expect(pipe.tracks.some((tr) => tr.active)).toBe(false);
    frame(600, R('open', 300, 300));
    frame(760);
    expect(pipe.tracks.some((tr) => tr.active)).toBe(false);
  });

  it('steady pinch: the closing jump is cancelled at the aim point and absorbed only by motion', () => {
    frame(0, R('open', 500, 400));
    frame(120, R('open', 500, 400));
    frame(153, R('pinch', 510, 400)); // the fingers closed and pulled the anchor 10 px
    const tr = track();
    expect(tr.index.down).toBe(true);
    expect([tr.aimX, tr.aimY]).toEqual([expect.closeTo(500, 3), expect.closeTo(400, 3)]);
    expect(tr.x).toBeCloseTo(500, 3);
    frame(186, R('pinch', 510, 400)); // still: offset kept
    expect(tr.x).toBeCloseTo(500, 3);
    frame(219, R('pinch', 530, 400)); // 20 px of motion absorbs half of it
    expect(tr.x).toBeCloseTo(525, 3);
    frame(252, R('open', 530, 400));
    frame(285, R('open', 530, 400));
    expect(tr.index.engaged).toBe(false);
    expect(tr.x).toBeCloseTo(525, 3); // the release frame still shows the drop position
    frame(318, R('open', 530, 400));
    expect(tr.x).toBeCloseTo(530, 3); // offset gone once the hand is open
  });

  it('a jump larger than a closing jump is real motion: aim and cursor stay where the pinch closed', () => {
    frame(0, R('open', 500, 400));
    frame(120, R('open', 500, 400));
    frame(153, R('pinch', 540, 400));
    const tr = track();
    expect([tr.aimX, tr.x]).toEqual([expect.closeTo(540, 3), expect.closeTo(540, 3)]);
  });

  it('uiCursor is the cursor clamped to the viewport; cursor itself is not clamped', () => {
    frame(0, R('open', -40, 900));
    const tr = track();
    expect(tr.x).toBeCloseTo(-40, 3);
    expect([tr.uiX, tr.uiY]).toEqual([0, 799]);
  });
});
