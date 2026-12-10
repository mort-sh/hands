// TEST_API §5 "Cursor mapping": expected viewport cursor for a raw (unmirrored, normalised) anchor, default tuning.
export interface Tuned { mirror: boolean; x0: number; y0: number; x1: number; y1: number; speed: number }
export const DEFAULT_MAPPING: Tuned = { mirror: true, x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.9, speed: 1 }

export function anchorToCursor(anchor: [number, number], viewport: { width: number; height: number }, m: Tuned = DEFAULT_MAPPING) {
  const u = m.mirror ? 1 - anchor[0] : anchor[0]
  const gx = ((u - m.x0) / (m.x1 - m.x0)) * viewport.width
  const gy = ((anchor[1] - m.y0) / (m.y1 - m.y0)) * viewport.height
  const cx = viewport.width / 2, cy = viewport.height / 2
  return { x: cx + (gx - cx) * m.speed, y: cy + (gy - cy) * m.speed }
}
