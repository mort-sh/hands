import { describe, expect, it } from 'vitest';
import { findFreeSpot, packShelf, type Size } from './layout';
import { type Rect, rectsIntersect } from './math';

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

const rects = (sizes: readonly Size[], pos: readonly { x: number; y: number }[]): Rect[] =>
  sizes.map((s, i) => ({ x: pos[i]!.x, y: pos[i]!.y, width: s.width, height: s.height }));

describe('packShelf', () => {
  it('returns an empty block for no items', () => {
    expect(packShelf([])).toEqual({ positions: [], width: 0, height: 0 });
  });

  it('places a single item at the origin', () => {
    expect(packShelf([{ width: 30, height: 20 }])).toEqual({ positions: [{ x: 0, y: 0 }], width: 30, height: 20 });
  });

  it('produces non-overlapping placements with the gap respected, inside the reported block', () => {
    const r = rng(7);
    for (let trial = 0; trial < 20; trial++) {
      const n = 1 + Math.floor(r() * 25);
      const sizes = Array.from({ length: n }, () => ({ width: 20 + r() * 300, height: 20 + r() * 300 }));
      const gap = 16;
      const res = packShelf(sizes, gap);
      expect(res.positions).toHaveLength(n);
      const rs = rects(sizes, res.positions);
      for (let i = 0; i < n; i++) {
        const a = rs[i]!;
        expect(a.x).toBeGreaterThanOrEqual(0);
        expect(a.y).toBeGreaterThanOrEqual(0);
        expect(a.x + a.width).toBeLessThanOrEqual(res.width + 1e-9);
        expect(a.y + a.height).toBeLessThanOrEqual(res.height + 1e-9);
        for (let j = i + 1; j < n; j++) {
          // Shrinking the gap slightly must still leave them separated (gap ≥ 16 − ε).
          expect(rectsIntersect(a, rs[j]!, gap - 1e-6)).toBe(false);
        }
      }
    }
  });

  it('keeps input order in positions (sorting is internal)', () => {
    const sizes = [
      { width: 100, height: 10 },
      { width: 100, height: 300 },
      { width: 100, height: 50 },
    ];
    const res = packShelf(sizes, 0, 100); // very wide target: one row
    // Tallest first in the row, but positions[i] still describe sizes[i].
    expect(res.positions[1]).toEqual({ x: 0, y: 0 });
    expect(res.positions[2]).toEqual({ x: 100, y: 0 });
    expect(res.positions[0]).toEqual({ x: 200, y: 0 });
    expect(res.width).toBe(300);
    expect(res.height).toBe(300);
  });

  it('approaches the target aspect ratio for many equal items', () => {
    const sizes = Array.from({ length: 64 }, () => ({ width: 100, height: 100 }));
    for (const aspect of [16 / 10, 1, 3]) {
      const res = packShelf(sizes, 10, aspect);
      const got = res.width / res.height;
      expect(got).toBeGreaterThan(aspect * 0.6);
      expect(got).toBeLessThan(aspect * 1.6);
    }
  });

  it('never makes a row narrower than the widest item', () => {
    const sizes = [{ width: 1000, height: 10 }, { width: 10, height: 10 }, { width: 10, height: 10 }];
    const res = packShelf(sizes, 0, 1);
    expect(res.width).toBeGreaterThanOrEqual(1000);
  });
});

describe('findFreeSpot', () => {
  const W = 100;
  const H = 60;

  it('centres on the anchor when that spot is free', () => {
    expect(findFreeSpot(W, H, { x: 500, y: 300 }, [{ x: 0, y: 0, width: 50, height: 50 }])).toEqual({
      x: 450,
      y: 270,
    });
    expect(findFreeSpot(W, H, { x: 0, y: 0 }, [])).toEqual({ x: -50, y: -30 });
  });

  it('never overlaps obstacles (inflated by the gap)', () => {
    const r = rng(3);
    for (let trial = 0; trial < 30; trial++) {
      const obstacles: Rect[] = Array.from({ length: 1 + Math.floor(r() * 8) }, () => ({
        x: r() * 600 - 300,
        y: r() * 600 - 300,
        width: 40 + r() * 200,
        height: 40 + r() * 200,
      }));
      const gap = 16;
      const p = findFreeSpot(W, H, { x: 0, y: 0 }, obstacles, gap);
      const probe = { x: p.x, y: p.y, width: W, height: H };
      for (const o of obstacles) expect(rectsIntersect(probe, o, gap)).toBe(false);
    }
  });

  it('moves to the nearest free ring position when the anchor is covered', () => {
    // A wide obstacle over the anchor; free space is directly above/below.
    const obstacle: Rect = { x: -1000, y: -20, width: 2000, height: 40 };
    const gap = 16;
    const p = findFreeSpot(W, H, { x: 0, y: 0 }, [obstacle], gap);
    const cx = p.x + W / 2;
    const cy = p.y + H / 2;
    expect(cx).toBe(0); // straight up or down: the nearest candidate on its ring
    // Needed clearance: obstacle half-height 20 + gap 16 + half block 30 = 66 → step 24 ⇒ ring 3 (72).
    expect(Math.abs(cy)).toBe(72);
  });

  it('prefers the closer side of the ring', () => {
    // Obstacle covers anchor and the whole area to the left/up/down; only the right is free nearby.
    const obstacle: Rect = { x: -2000, y: -2000, width: 2050, height: 4000 };
    const p = findFreeSpot(W, H, { x: 0, y: 0 }, [obstacle], 16);
    const cx = p.x + W / 2;
    const cy = p.y + H / 2;
    expect(cy).toBe(0);
    // Need left edge > 50 + 16 → cx − 50 ≥ 66 → cx ≥ 116 ⇒ first step multiple of 24 above 116 is 120.
    expect(cx).toBe(120);
  });
});
