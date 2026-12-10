import { type Rect, rectsIntersect } from './math';

export interface Size {
  width: number;
  height: number;
}

export interface PackResult {
  /** Top-left positions relative to the block origin, in input order. */
  positions: { x: number; y: number }[];
  width: number;
  height: number;
}

/**
 * Shelf packing (PureRef "optimize"-style): items sorted by height descending, rows filled up to
 * a target row width chosen so the block's aspect ratio approaches `aspect`. Output keeps input order.
 */
export function packShelf(sizes: readonly Size[], gap = 16, aspect = 16 / 10): PackResult {
  const n = sizes.length;
  if (n === 0) return { positions: [], width: 0, height: 0 };
  let area = 0;
  let maxW = 0;
  for (const s of sizes) {
    area += (s.width + gap) * (s.height + gap);
    maxW = Math.max(maxW, s.width);
  }
  const rowWidth = Math.max(maxW, Math.sqrt(area * aspect));
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b]!.height - sizes[a]!.height || a - b);
  const positions: { x: number; y: number }[] = new Array(n);
  let x = 0;
  let y = 0;
  let rowH = 0;
  let width = 0;
  for (const i of order) {
    const s = sizes[i]!;
    if (x > 0 && x + s.width > rowWidth) {
      y += rowH + gap;
      x = 0;
      rowH = 0;
    }
    positions[i] = { x, y };
    x += s.width + gap;
    rowH = Math.max(rowH, s.height);
    width = Math.max(width, x - gap);
  }
  return { positions, width, height: y + rowH };
}

/**
 * Finds the top-left for a block of size (w, h) whose centre is as close as possible to `anchor`
 * without intersecting any obstacle (inflated by `gap`). Searches square rings outward.
 */
export function findFreeSpot(
  w: number,
  h: number,
  anchor: { x: number; y: number },
  obstacles: readonly Rect[],
  gap = 16,
  maxRings = 80,
): { x: number; y: number } {
  const probe: Rect = { x: 0, y: 0, width: w, height: h };
  const free = (cx: number, cy: number) => {
    probe.x = cx - w / 2;
    probe.y = cy - h / 2;
    for (const o of obstacles) if (rectsIntersect(probe, o, gap)) return false;
    return true;
  };
  if (free(anchor.x, anchor.y)) return { x: probe.x, y: probe.y };
  const step = Math.max(24, Math.min(w, h) / 3);
  let best = null as { x: number; y: number; d: number } | null;
  for (let r = 1; r <= maxRings; r++) {
    // Walk the ring; keep the closest free candidate on the first ring that has one.
    for (let i = -r; i <= r; i++) {
      for (const [dx, dy] of [
        [i, -r],
        [i, r],
        [-r, i],
        [r, i],
      ] as const) {
        const cx = anchor.x + dx * step;
        const cy = anchor.y + dy * step;
        if (!free(cx, cy)) continue;
        const d = Math.hypot(dx, dy);
        if (!best || d < best.d) best = { x: probe.x, y: probe.y, d };
      }
    }
    if (best) return { x: best.x, y: best.y };
  }
  // Fallback: to the right of everything.
  let maxX = anchor.x;
  for (const o of obstacles) maxX = Math.max(maxX, o.x + o.width);
  return { x: maxX + gap, y: anchor.y - h / 2 };
}
