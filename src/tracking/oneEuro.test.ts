import { describe, expect, it } from 'vitest';
import { OneEuroFilter } from './oneEuro';

/** Deterministic PRNG (mulberry32) for reproducible noise. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const variance = (xs: readonly number[]): number => {
  const m = xs.reduce((s, x) => s + x, 0) / xs.length;
  return xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length;
};

describe('OneEuroFilter', () => {
  it('passes the first sample through unchanged', () => {
    const f = new OneEuroFilter();
    expect(f.initialized).toBe(false);
    expect(f.filter(123.5, 1000)).toBe(123.5);
    expect(f.initialized).toBe(true);
    expect(f.value).toBe(123.5);
    expect(f.velocity).toBe(0);
  });

  it('converges to a constant input after a jump', () => {
    const f = new OneEuroFilter();
    f.filter(0, 0);
    let y = 0;
    let prev = 0;
    for (let t = 16; t <= 3000; t += 16) {
      y = f.filter(100, t);
      expect(y).toBeGreaterThanOrEqual(prev); // monotone approach, no overshoot
      expect(y).toBeLessThanOrEqual(100);
      prev = y;
    }
    expect(y).toBeCloseTo(100, 3);
  });

  it('jitters less than the raw signal at rest', () => {
    const r = rng(42);
    const f = new OneEuroFilter();
    const raw: number[] = [];
    const out: number[] = [];
    for (let i = 0; i < 600; i++) {
      const x = 500 + (r() - 0.5) * 6; // ±3 px noise around a constant
      const y = f.filter(x, i * 16);
      if (i >= 60) {
        raw.push(x);
        out.push(y);
      }
    }
    expect(variance(out)).toBeLessThan(variance(raw) * 0.25);
    const mean = out.reduce((s, x) => s + x, 0) / out.length;
    expect(mean).toBeCloseTo(500, 0);
  });

  it('lags less than a fixed low-cutoff EMA on a ramp', () => {
    const euro = new OneEuroFilter(1.2, 0.02, 1);
    const ema = new OneEuroFilter(1.2, 0, 1); // beta 0 ⇒ fixed 1.2 Hz low-pass
    const speed = 0.8; // px/ms = 800 px/s
    let lagEuro = 0;
    let lagEma = 0;
    for (let t = 0; t <= 1000; t += 16) {
      const x = speed * t;
      lagEuro = x - euro.filter(x, t);
      lagEma = x - ema.filter(x, t);
    }
    expect(lagEuro).toBeGreaterThan(0);
    expect(lagEuro).toBeLessThan(lagEma * 0.5);
    // Velocity estimate (units per second) follows the ramp speed.
    expect(euro.velocity).toBeGreaterThan(speed * 1000 * 0.8);
  });

  it('returns the current estimate unchanged on a duplicate timestamp', () => {
    const f = new OneEuroFilter();
    f.filter(0, 0);
    const y1 = f.filter(50, 16);
    const y2 = f.filter(9999, 16);
    expect(y2).toBe(y1);
    // And filtering continues from the old estimate, not the dropped sample.
    const ref = new OneEuroFilter();
    ref.filter(0, 0);
    ref.filter(50, 16);
    expect(f.filter(50, 32)).toBe(ref.filter(50, 32));
  });

  it('reset() makes the next sample pass through', () => {
    const f = new OneEuroFilter();
    f.filter(0, 0);
    f.filter(10, 16);
    f.reset();
    expect(f.initialized).toBe(false);
    expect(f.filter(-40, 32)).toBe(-40);
  });
});
