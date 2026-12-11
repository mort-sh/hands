import { describe, expect, it } from 'vitest';
import { type SnapTarget, snapToTarget } from './handLayer';

const rect = (l: number, t: number, r: number, b: number, ox = Number.NaN, oy = Number.NaN): SnapTarget => ({
  snapOn: true,
  snapL: l,
  snapT: t,
  snapR: r,
  snapB: b,
  snapOx: ox,
  snapOy: oy,
});

describe('cursor never covers its target (§12.8)', () => {
  const out = { x: 0, y: 0 };

  it('outside the padded rect, or with no target, the cursor stays where it is', () => {
    expect(snapToTarget(rect(100, 100, 136, 136), 160, 118, out)).toBe(false);
    expect(snapToTarget({ ...rect(100, 100, 136, 136), snapOn: false }, 118, 118, out)).toBe(false);
  });

  it('a wide or square control: the marker sits on the nearer of the top / bottom padded edges, following x', () => {
    expect(snapToTarget(rect(100, 100, 136, 136), 110, 112, out)).toBe(true);
    expect(out).toEqual({ x: 110, y: 93 });
    expect(snapToTarget(rect(100, 100, 136, 136), 125, 130, out)).toBe(true);
    expect(out).toEqual({ x: 125, y: 143 });
  });

  it('a tall control: beside it instead', () => {
    expect(snapToTarget(rect(100, 100, 120, 200), 104, 150, out)).toBe(true);
    expect(out).toEqual({ x: 93, y: 150 });
  });

  it('a radial chip: just outside the chip on the ray from the menu centre, wherever on the chip the cursor is', () => {
    // Chip right of the centre (300, 300): centre (378, 300), 60×40.
    expect(snapToTarget(rect(348, 280, 408, 320, 300, 300), 370, 310, out)).toBe(true);
    expect(out.x).toBeCloseTo(408 + 7, 6);
    expect(out.y).toBeCloseTo(300, 6);
    // Chip straight up: pushed above it.
    expect(snapToTarget(rect(270, 202, 330, 242, 300, 300), 300, 230, out)).toBe(true);
    expect(out.x).toBeCloseTo(300, 6);
    expect(out.y).toBeCloseTo(202 - 7, 6);
  });
});
