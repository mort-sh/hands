import { describe, expect, it } from 'vitest';
import {
  boxAabb,
  boxContains,
  boxCorners,
  type OrientedBox,
  type Rect,
  segmentSimilarity,
  snapAngle,
  wrapAngle,
} from './math';

const PI = Math.PI;
const rect = (): Rect => ({ x: 0, y: 0, width: 0, height: 0 });

describe('wrapAngle', () => {
  it('leaves angles already in (-π, π] unchanged', () => {
    for (const a of [0, 0.5, -0.5, 3, -3, PI]) expect(wrapAngle(a)).toBeCloseTo(a, 12);
  });

  it('maps -π to π (half-open interval)', () => {
    expect(wrapAngle(-PI)).toBeCloseTo(PI, 12);
  });

  it('wraps multiples of 2π back into range', () => {
    expect(wrapAngle(2 * PI)).toBeCloseTo(0, 12);
    expect(wrapAngle(3 * PI / 2)).toBeCloseTo(-PI / 2, 12);
    expect(wrapAngle(-3 * PI / 2)).toBeCloseTo(PI / 2, 12);
    expect(wrapAngle(7 * PI + 0.25)).toBeCloseTo(-PI + 0.25, 10);
    expect(wrapAngle(-10 * PI - 0.1)).toBeCloseTo(-0.1, 10);
  });

  it('always returns a value in (-π, π] that differs by a multiple of 2π', () => {
    for (let a = -20; a <= 20; a += 0.37) {
      const w = wrapAngle(a);
      expect(w).toBeGreaterThan(-PI);
      expect(w).toBeLessThanOrEqual(PI);
      const k = (a - w) / (2 * PI);
      expect(k).toBeCloseTo(Math.round(k), 9);
    }
  });
});

describe('snapAngle', () => {
  const step = PI / 12; // 15°
  it('snaps to the nearest multiple of the step', () => {
    expect(snapAngle(0.1, step)).toBeCloseTo(0, 12);
    expect(snapAngle(0.2, step)).toBeCloseTo(step, 12);
    expect(snapAngle(PI / 2 + 0.05, step)).toBeCloseTo(PI / 2, 12);
    expect(snapAngle(-0.2, step)).toBeCloseTo(-step, 12);
  });

  it('is idempotent', () => {
    for (const a of [0.3, -1.7, 2.9]) expect(snapAngle(snapAngle(a, step), step)).toBeCloseTo(snapAngle(a, step), 12);
  });
});

describe('oriented boxes', () => {
  const box = (rotation: number, scale = 1): OrientedBox => ({ x: 100, y: 50, width: 40, height: 20, scale, rotation });

  it('boxAabb of an unrotated box is the scaled rectangle centred on (x, y)', () => {
    expect(boxAabb(box(0, 2), rect())).toEqual({ x: 60, y: 30, width: 80, height: 40 });
  });

  it('boxAabb of a quarter-turn swaps width and height', () => {
    const r = boxAabb(box(PI / 2), rect());
    expect(r.x).toBeCloseTo(90, 10);
    expect(r.y).toBeCloseTo(30, 10);
    expect(r.width).toBeCloseTo(20, 10);
    expect(r.height).toBeCloseTo(40, 10);
  });

  it('boxAabb tightly bounds the rotated corners', () => {
    for (const rot of [0.3, -1.1, 2.5, PI]) {
      const b = box(rot, 1.5);
      const r = boxAabb(b, rect());
      const c = new Float64Array(8);
      boxCorners(b, c);
      const xs = [c[0]!, c[2]!, c[4]!, c[6]!];
      const ys = [c[1]!, c[3]!, c[5]!, c[7]!];
      expect(r.x).toBeCloseTo(Math.min(...xs), 9);
      expect(r.y).toBeCloseTo(Math.min(...ys), 9);
      expect(r.x + r.width).toBeCloseTo(Math.max(...xs), 9);
      expect(r.y + r.height).toBeCloseTo(Math.max(...ys), 9);
    }
  });

  it('boxCorners returns tl, tr, br, bl rotated clockwise about the centre', () => {
    const c = new Float64Array(8);
    boxCorners(box(0), c);
    expect([...c]).toEqual([80, 40, 120, 40, 120, 60, 80, 60]);
    // Quarter-turn clockwise (y down): the top-left corner (-20,-10) goes to (+10,-20).
    boxCorners(box(PI / 2), c);
    const expected = [110, 30, 110, 70, 90, 70, 90, 30];
    expected.forEach((v, i) => expect(c[i]).toBeCloseTo(v, 10));
  });

  it('boxCorners preserves side lengths under rotation and scale', () => {
    const c: number[] = new Array(8).fill(0);
    boxCorners(box(0.7, 3), c);
    expect(Math.hypot(c[2]! - c[0]!, c[3]! - c[1]!)).toBeCloseTo(120, 9);
    expect(Math.hypot(c[4]! - c[2]!, c[5]! - c[3]!)).toBeCloseTo(60, 9);
  });

  it('boxContains respects rotation', () => {
    // Unrotated: (118, 50) inside (half-width 20), (100, 58) inside, (100, 65) outside.
    expect(boxContains(box(0), 118, 50)).toBe(true);
    expect(boxContains(box(0), 100, 58)).toBe(true);
    expect(boxContains(box(0), 100, 65)).toBe(false);
    // Quarter turn: the long axis is vertical now.
    expect(boxContains(box(PI / 2), 118, 50)).toBe(false);
    expect(boxContains(box(PI / 2), 100, 65)).toBe(true);
  });

  it('boxContains accepts the corners, rejects points just past them, and honours pad', () => {
    const b = box(0.6, 1.3);
    const c = new Float64Array(8);
    boxCorners(b, c);
    for (let i = 0; i < 4; i++) {
      const px = c[i * 2]!;
      const py = c[i * 2 + 1]!;
      // Nudge slightly toward the centre / away from it.
      const inX = px + (b.x - px) * 1e-6;
      const inY = py + (b.y - py) * 1e-6;
      const outX = px + (px - b.x) * 0.05;
      const outY = py + (py - b.y) * 0.05;
      expect(boxContains(b, inX, inY)).toBe(true);
      expect(boxContains(b, outX, outY)).toBe(false);
      expect(boxContains(b, outX, outY, 5)).toBe(true);
    }
  });

  it('boxContains uses the scaled size', () => {
    expect(boxContains(box(0, 1), 130, 50)).toBe(false);
    expect(boxContains(box(0, 2), 130, 50)).toBe(true);
  });
});

describe('segmentSimilarity', () => {
  const out = { scale: 0, rotation: 0 };

  it('reports scale ratio and rotation delta', () => {
    segmentSimilarity(0, 0, 10, 0, 5, 5, 5, 25, out);
    expect(out.scale).toBeCloseTo(2, 12);
    expect(out.rotation).toBeCloseTo(PI / 2, 12);
  });

  it('is invariant to translation', () => {
    segmentSimilarity(0, 0, 3, 4, 100, -50, 103, -46, out);
    expect(out.scale).toBeCloseTo(1, 12);
    expect(out.rotation).toBeCloseTo(0, 12);
  });

  it('wraps the rotation delta across the ±π seam', () => {
    // From angle 170° to -170°: +20°, not -340°.
    const a0 = (170 * PI) / 180;
    const a1 = (-170 * PI) / 180;
    segmentSimilarity(0, 0, Math.cos(a0), Math.sin(a0), 0, 0, Math.cos(a1), Math.sin(a1), out);
    expect(out.rotation).toBeCloseTo((20 * PI) / 180, 10);
  });

  it('falls back to identity for degenerate segments', () => {
    segmentSimilarity(1, 1, 1, 1, 0, 0, 10, 10, out);
    expect(out).toEqual({ scale: 1, rotation: 0 });
    segmentSimilarity(0, 0, 10, 0, 3, 3, 3, 3, out);
    expect(out).toEqual({ scale: 1, rotation: 0 });
  });
});
