import type { Page } from '@playwright/test'

// TEST_API §5 "Cursor mapping": expected viewport cursor for a raw (unmirrored, normalised) anchor.
// The active area is a tuning value whose DEFAULT changed in §12.2.1 (0.1/0.9 → 0.12–0.88 × 0.15–0.78), so the mapping is always
// read from the app (`getMapping`) instead of being hard-coded here.
export interface Tuned { mirror: boolean; x0: number; y0: number; x1: number; y1: number; speed: number }

export const mappingFromTuning = (t: { mirror: boolean; cursorSpeed: number; activeArea: { x0: number; y0: number; x1: number; y1: number } }): Tuned =>
  ({ mirror: t.mirror, x0: t.activeArea.x0, y0: t.activeArea.y0, x1: t.activeArea.x1, y1: t.activeArea.y1, speed: t.cursorSpeed })

/** the mapping currently in force in the page (`getTuning()`) */
export const getMapping = (page: Page): Promise<Tuned> => page.evaluate(() => {
  const t = window.__hands.getTuning()
  return { mirror: t.mirror, x0: t.activeArea.x0, y0: t.activeArea.y0, x1: t.activeArea.x1, y1: t.activeArea.y1, speed: t.cursorSpeed }
})

export function anchorToCursor(anchor: [number, number], viewport: { width: number; height: number }, m: Tuned) {
  const u = m.mirror ? 1 - anchor[0] : anchor[0]
  const gx = ((u - m.x0) / (m.x1 - m.x0)) * viewport.width
  const gy = ((anchor[1] - m.y0) / (m.y1 - m.y0)) * viewport.height
  const cx = viewport.width / 2, cy = viewport.height / 2
  return { x: cx + (gx - cx) * m.speed, y: cy + (gy - cy) * m.speed }
}

/** inverse of anchorToCursor: the raw (unmirrored) normalised anchor that lands the cursor at `cursor` */
export function cursorToAnchor(cursor: { x: number; y: number }, viewport: { width: number; height: number }, m: Tuned): [number, number] {
  const cx = viewport.width / 2, cy = viewport.height / 2
  const gx = cx + (cursor.x - cx) / m.speed, gy = cy + (cursor.y - cy) / m.speed
  const u = m.x0 + (gx / viewport.width) * (m.x1 - m.x0)
  return [m.mirror ? 1 - u : u, m.y0 + (gy / viewport.height) * (m.y1 - m.y0)]
}

/** the anchor of 21 landmarks per §5: 0.325·L4 + 0.325·L8 + 0.35·L5 */
export const anchorOf = (lm: Array<[number, number, number]>): [number, number] =>
  [0.325 * lm[4]![0] + 0.325 * lm[8]![0] + 0.35 * lm[5]![0], 0.325 * lm[4]![1] + 0.325 * lm[8]![1] + 0.35 * lm[5]![1]]
