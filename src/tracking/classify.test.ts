import { describe, expect, it } from 'vitest';
import { anchorPoint, classifyShape, createMetrics, type Handedness, measureHand, PINCH_MIN_REACH } from './landmarks';
import { cameraNormToScreen, generateLandmarks, type MappingContext, type SyntheticPose } from './synthetic';
import { cloneTuning, DEFAULT_TUNING } from './tuning';

const POSES: readonly SyntheticPose[] = ['open', 'pinch', 'middlePinch', 'fist', 'point', 'victory', 'thumbsUp', 'rock'];
const HANDS: readonly Handedness[] = ['Left', 'Right'];
const ROTATIONS = [-0.4, 0, 0.4];
const SIZES = [0.1, 0.16, 0.25];
const { enter, exit } = DEFAULT_TUNING.pinch;

const ctx = (over: Partial<MappingContext['tuning']> = {}, aspect = 4 / 3): MappingContext => ({
  viewportWidth: 1000,
  viewportHeight: 800,
  aspect,
  tuning: { ...cloneTuning(DEFAULT_TUNING), ...over },
});

/** What the pipeline would report for these landmarks (pinch latches resolved from a cold start). */
function detectedPose(lm: Float32Array, aspect: number): string {
  const m = measureHand(lm, aspect, createMetrics());
  if (m.indexPinch < enter && m.reach[0]! > PINCH_MIN_REACH) return 'pinch';
  if (m.middlePinch < enter && m.reach[1]! > PINCH_MIN_REACH) return 'middlePinch';
  return classifyShape(m);
}

describe('synthetic generator ↔ classifier round-trip', () => {
  for (const pose of POSES) {
    describe(pose, () => {
      for (const handedness of HANDS)
        for (const rotation of ROTATIONS)
          for (const size of SIZES)
            for (const aspect of [4 / 3, 16 / 9])
              it(`${handedness} rot=${rotation} size=${size} aspect=${aspect.toFixed(2)}`, () => {
                const c = ctx({}, aspect);
                const lm = generateLandmarks({ handedness, pose, x: 400, y: 300, size, rotation }, c);
                const m = measureHand(lm, aspect, createMetrics());
                if (pose === 'pinch') {
                  // Clearly inside the engage zone (true contact), not merely below the threshold.
                  expect(m.indexPinch).toBeLessThan(enter / 2);
                  expect(m.reach[0]).toBeGreaterThan(PINCH_MIN_REACH);
                } else if (pose === 'middlePinch') {
                  expect(m.middlePinch).toBeLessThan(enter / 2);
                  expect(m.reach[1]).toBeGreaterThan(PINCH_MIN_REACH);
                  // Clearly not an index pinch (above the release threshold, not merely the engage one).
                  expect(m.indexPinch).toBeGreaterThan(exit);
                } else {
                  // Never engages an index pinch: either clearly open, or the reach gate rejects it.
                  expect(m.indexPinch > exit || m.reach[0]! <= PINCH_MIN_REACH).toBe(true);
                  expect(m.middlePinch > exit || m.reach[1]! <= PINCH_MIN_REACH).toBe(true);
                  expect(classifyShape(m)).toBe(pose);
                }
                expect(detectedPose(lm, aspect)).toBe(pose);
              });
    });
  }

  it('palm length matches the requested size (frame-height units)', () => {
    for (const size of SIZES) {
      const lm = generateLandmarks({ handedness: 'Left', pose: 'open', x: 500, y: 400, size, rotation: 0.3 }, ctx());
      // Palm = wrist → middle MCP; the canonical hand's knuckle sits slightly off-axis (≤ 1 %).
      expect(measureHand(lm, 4 / 3, createMetrics()).palm / size).toBeCloseTo(1, 2);
    }
  });

  it('fists never pinch: thumb near index tip but the reach gate fails', () => {
    for (const handedness of HANDS) {
      const lm = generateLandmarks({ handedness, pose: 'fist', x: 500, y: 400 }, ctx());
      const m = measureHand(lm, 4 / 3, createMetrics());
      expect(m.reach[0]).toBeLessThanOrEqual(PINCH_MIN_REACH);
      expect(m.reach[1]).toBeLessThanOrEqual(PINCH_MIN_REACH);
    }
  });
});

describe('cursor mapping exactness', () => {
  const configs: { name: string; tuning: Partial<MappingContext['tuning']> }[] = [
    { name: 'defaults (mirrored)', tuning: {} },
    { name: 'unmirrored', tuning: { mirror: false } },
    {
      name: 'custom active area + speed, mirrored',
      tuning: { activeArea: { x0: 0.2, y0: 0.05, x1: 0.7, y1: 0.85 }, cursorSpeed: 1.6 },
    },
    {
      name: 'custom active area + speed, unmirrored',
      tuning: { mirror: false, activeArea: { x0: 0, y0: 0.3, x1: 0.55, y1: 0.95 }, cursorSpeed: 0.7 },
    },
  ];
  const targets = [
    [0, 0],
    [500, 400],
    [1000, 800],
    [123.25, 678.5],
    [-80, 900], // off-viewport: mapping is not clamped
  ] as const;

  for (const { name, tuning } of configs) {
    it(name, () => {
      const c = ctx(tuning);
      const { activeArea: a, cursorSpeed } = c.tuning;
      // Viewport px per unit of normalized camera frame (landmarks are Float32, ~1e-7 resolution).
      const pxPerNormX = (c.viewportWidth / (a.x1 - a.x0)) * cursorSpeed;
      const pxPerNormY = (c.viewportHeight / (a.y1 - a.y0)) * cursorSpeed;
      const anchor = new Float64Array(2);
      const screen = new Float64Array(2);
      for (const pose of POSES)
        for (const handedness of HANDS)
          for (const [x, y] of targets) {
            const lm = generateLandmarks({ handedness, pose, x, y, rotation: 0.4, size: 0.2 }, c);
            anchorPoint(lm, anchor);
            cameraNormToScreen(anchor[0]!, anchor[1]!, c, screen);
            // Exact to 1e-6 in normalized camera coordinates …
            expect(Math.abs(screen[0]! - x) / pxPerNormX).toBeLessThan(1e-6);
            expect(Math.abs(screen[1]! - y) / pxPerNormY).toBeLessThan(1e-6);
            // … i.e. far below a pixel on screen.
            expect(Math.abs(screen[0]! - x)).toBeLessThan(1e-3);
            expect(Math.abs(screen[1]! - y)).toBeLessThan(1e-3);
          }
    });
  }

  it('mirroring: moving toward the frame’s left edge moves the cursor right', () => {
    const c = ctx();
    const l = generateLandmarks({ handedness: 'Right', pose: 'open', x: 200, y: 400 }, c);
    const r = generateLandmarks({ handedness: 'Right', pose: 'open', x: 800, y: 400 }, c);
    expect(r[0]!).toBeLessThan(l[0]!);
  });
});
