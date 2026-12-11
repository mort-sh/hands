import type { Pt } from './hand-driver'

export const lerpPt = (a: Pt, b: Pt, k: number): Pt => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k })
export const distPt = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)

/** points from `a` (exclusive) to `b` (inclusive), at most `stepPx` apart */
export function line(a: Pt, b: Pt, stepPx = 6): Pt[] {
  const n = Math.max(1, Math.ceil(distPt(a, b) / stepPx))
  return Array.from({ length: n }, (_, i) => lerpPt(a, b, (i + 1) / n))
}

/** a polyline through `via` starting at `from` (exclusive) */
export function polyline(from: Pt, via: Pt[], stepPx = 6): Pt[] {
  const out: Pt[] = []
  let cur = from
  for (const p of via) { out.push(...line(cur, p, stepPx)); cur = p }
  return out
}

/** zig-zag over a box: left→right, down, right→left, … `rows` passes; handy for a long drag past many snap candidates */
export function zigzag(box: { x0: number; y0: number; x1: number; y1: number }, rows: number, stepPx = 6): Pt[] {
  const via: Pt[] = []
  for (let r = 0; r < rows; r++) {
    const y = rows === 1 ? box.y0 : box.y0 + ((box.y1 - box.y0) * r) / (rows - 1)
    via.push(r % 2 === 0 ? { x: box.x0, y } : { x: box.x1, y }, r % 2 === 0 ? { x: box.x1, y } : { x: box.x0, y })
  }
  return polyline(via[0]!, via.slice(1), stepPx)
}

/** point at distance `r` from `origin` in direction `angle` (radians, 0 = up, clockwise: TEST_API §12.4.2) */
export const polar = (origin: Pt, angle: number, r: number): Pt => ({ x: origin.x + Math.sin(angle) * r, y: origin.y - Math.cos(angle) * r })

/** angle (0 = up, clockwise, in [0, 2π)) of `to` seen from `origin` */
export const angleOf = (origin: Pt, to: Pt) => ((Math.atan2(to.x - origin.x, -(to.y - origin.y)) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)

/** point-to-rectangle distance (0 inside) */
export function distToRect(p: Pt, r: { x: number; y: number; width: number; height: number }) {
  const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.width)), dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.height))
  return Math.hypot(dx, dy)
}
