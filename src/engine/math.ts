export interface Vec2 {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const dist = (ax: number, ay: number, bx: number, by: number): number => Math.hypot(bx - ax, by - ay);

/** Point-to-rect distance (0 inside); rect as left, top, right, bottom. */
export function rectDist(x: number, y: number, l: number, t: number, r: number, b: number): number {
  const dx = x < l ? l - x : x > r ? x - r : 0;
  const dy = y < t ? t - y : y > b ? y - b : 0;
  return dx === 0 ? dy : dy === 0 ? dx : Math.hypot(dx, dy);
}

/** Wraps an angle to (-π, π]. */
export function wrapAngle(a: number): number {
  const twoPi = Math.PI * 2;
  a %= twoPi;
  if (a <= -Math.PI) a += twoPi;
  else if (a > Math.PI) a -= twoPi;
  return a;
}

/** Snaps an angle (radians) to the nearest multiple of `step`. */
export function snapAngle(a: number, step: number): number {
  return Math.round(a / step) * step;
}

export function rectContains(r: Rect, x: number, y: number): boolean {
  return x >= r.x && y >= r.y && x <= r.x + r.width && y <= r.y + r.height;
}

export function rectsIntersect(a: Rect, b: Rect, pad = 0): boolean {
  return (
    a.x < b.x + b.width + pad &&
    b.x < a.x + a.width + pad &&
    a.y < b.y + b.height + pad &&
    b.y < a.y + a.height + pad
  );
}

export function unionRect(out: Rect, r: Rect, first: boolean): Rect {
  if (first) {
    out.x = r.x;
    out.y = r.y;
    out.width = r.width;
    out.height = r.height;
    return out;
  }
  const x0 = Math.min(out.x, r.x);
  const y0 = Math.min(out.y, r.y);
  const x1 = Math.max(out.x + out.width, r.x + r.width);
  const y1 = Math.max(out.y + out.height, r.y + r.height);
  out.x = x0;
  out.y = y0;
  out.width = x1 - x0;
  out.height = y1 - y0;
  return out;
}

/** Geometry of a centred, uniformly scaled, rotated rectangle. */
export interface OrientedBox {
  x: number; // centre
  y: number;
  width: number; // unscaled
  height: number;
  scale: number;
  rotation: number;
}

/** Writes the world AABB of an oriented box into `out`. */
export function boxAabb(b: OrientedBox, out: Rect): Rect {
  const hw = (b.width * b.scale) / 2;
  const hh = (b.height * b.scale) / 2;
  const c = Math.abs(Math.cos(b.rotation));
  const s = Math.abs(Math.sin(b.rotation));
  const ex = hw * c + hh * s;
  const ey = hw * s + hh * c;
  out.x = b.x - ex;
  out.y = b.y - ey;
  out.width = ex * 2;
  out.height = ey * 2;
  return out;
}

/** Point-in-oriented-box test (world coords). `pad` grows the box in world units. */
export function boxContains(b: OrientedBox, px: number, py: number, pad = 0): boolean {
  const dx = px - b.x;
  const dy = py - b.y;
  const c = Math.cos(-b.rotation);
  const s = Math.sin(-b.rotation);
  const lx = dx * c - dy * s;
  const ly = dx * s + dy * c;
  return Math.abs(lx) <= (b.width * b.scale) / 2 + pad && Math.abs(ly) <= (b.height * b.scale) / 2 + pad;
}

const CX = [-1, 1, 1, -1] as const;
const CY = [-1, -1, 1, 1] as const;

/** Writes the 4 world-space corners (tl, tr, br, bl) of an oriented box into `out` (length ≥ 8). */
export function boxCorners(b: OrientedBox, out: Float64Array | number[]): void {
  const hw = (b.width * b.scale) / 2;
  const hh = (b.height * b.scale) / 2;
  const c = Math.cos(b.rotation);
  const s = Math.sin(b.rotation);
  for (let i = 0; i < 4; i++) {
    const lx = CX[i]! * hw;
    const ly = CY[i]! * hh;
    out[i * 2] = b.x + lx * c - ly * s;
    out[i * 2 + 1] = b.y + lx * s + ly * c;
  }
}

/**
 * Similarity transform taking segment (a0,b0) to (a1,b1): writes the scale ratio and rotation
 * delta into `out`. Degenerate segments yield scale 1 / rotation 0.
 */
export function segmentSimilarity(
  a0x: number,
  a0y: number,
  b0x: number,
  b0y: number,
  a1x: number,
  a1y: number,
  b1x: number,
  b1y: number,
  out: { scale: number; rotation: number },
): void {
  const d0 = Math.hypot(b0x - a0x, b0y - a0y);
  const d1 = Math.hypot(b1x - a1x, b1y - a1y);
  if (d0 < 1e-6 || d1 < 1e-6) {
    out.scale = 1;
    out.rotation = 0;
    return;
  }
  out.scale = d1 / d0;
  out.rotation = wrapAngle(Math.atan2(b1y - a1y, b1x - a1x) - Math.atan2(b0y - a0y, b0x - a0x));
}
