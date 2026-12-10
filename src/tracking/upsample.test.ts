import { describe, expect, it } from 'vitest';
import { FAST_RELEASE_BONUS, HandPipeline, PinchLatch } from './pipeline';
import { generateLandmarks } from './synthetic';
import { cloneTuning, DEFAULT_TUNING } from './tuning';

const P = DEFAULT_TUNING.pinch;

/** Engages a latch at contact 0.1, then feeds `ratio` for `frames` frames 33 ms apart at `speed` px/s. */
function run(ratio: number, frames: number, speed: number): PinchLatch {
  const l = new PinchLatch();
  l.update(0.1, true, P, 0, 0, 0, 0);
  l.update(0.1, true, P, 16, 0, 0, 0);
  expect(l.engaged).toBe(true);
  for (let i = 1; i <= frames; i++) l.update(ratio, true, P, 16 + i * 33, i * 10, 0, speed);
  return l;
}

describe('pinch release under fast motion', () => {
  it('motion-blur gap inflation during a fast drag does not drop the pinch', () => {
    // 0.23 is above the resting release threshold (0.1 + 0.07) but within the fast-motion allowance.
    expect(0.1 + P.release + FAST_RELEASE_BONUS).toBeGreaterThan(0.23);
    expect(run(0.23, 6, 2000).engaged).toBe(true);
  });

  it('the same gap while moving slowly releases', () => {
    expect(run(0.23, 6, 100).engaged).toBe(false);
  });

  it('a visibly open hand (ratio above exit) releases even at full speed', () => {
    expect(run(P.exit + 0.01, 6, 3000).engaged).toBe(false);
    expect(run(1.0, 6, 3000).engaged).toBe(false);
  });
});

describe('render-rate upsampling', () => {
  function pipeline() {
    const tuning = cloneTuning(DEFAULT_TUNING);
    tuning.smoothing.enabled = false;
    const p = new HandPipeline({ viewportWidth: 1000, viewportHeight: 800, aspect: 4 / 3, tuning });
    const at = (t: number, x: number) =>
      p.process(t, [{ handedness: 'Right', score: 0.95, landmarks: generateLandmarks({ handedness: 'Right', pose: 'open', x, y: 400 }, p.ctx) }], 4 / 3);
    return { p, at };
  }

  it('walks to each sample in equal steps, one per display frame, starting where it is shown', () => {
    const { p, at } = pipeline();
    at(0, 100); // a new track is never upsampled: it appears where the hand is
    const tr = p.tracks.find((t) => t.active)!;
    expect(tr.x).toBeCloseTo(100, 3);
    p.upsampleSteps = 3;
    at(50, 400); // arrives between display frames: nothing moves until the next frame
    expect(tr.x).toBeCloseTo(100, 3);
    const shown: number[] = [];
    while (p.advance()) shown.push(Math.round(tr.x));
    expect(shown).toEqual([200, 300, 400]);
  });

  it('a sample arriving mid-way continues from where the cursor is shown (no jump back)', () => {
    const { p, at } = pipeline();
    at(0, 100);
    const tr = p.tracks.find((t) => t.active)!;
    p.upsampleSteps = 2;
    at(33, 300);
    p.advance(); // shown at 200
    at(66, 300); // next sample before the remaining step was drawn: continues from 200
    expect(tr.x).toBeCloseTo(200, 3);
    p.advance();
    expect(tr.x).toBeCloseTo(250, 3);
    p.advance();
    expect(tr.x).toBeCloseTo(300, 3);
  });

  it('one step (camera keeps up with the display) applies samples immediately', () => {
    const { p, at } = pipeline();
    at(0, 100);
    p.upsampleSteps = 1;
    at(16, 500);
    expect(p.tracks.find((t) => t.active)!.x).toBeCloseTo(500, 3);
    expect(p.advance()).toBe(false);
  });
});
