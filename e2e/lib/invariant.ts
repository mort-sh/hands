// The grab invariant of TEST_API §12.3, checked on EVERY sampled frame of a drag.
import type { AppState, DragState, ItemState } from './types'

export interface DragCheck {
  /** snap threshold T in screen px that applies (6 pointer / 10 hand); R = 1.5·T */
  thresholdPx: number
  /** item positions (world centre) BEFORE the gesture; when given, rendered positions are checked absolutely (no re-base in the gesture) */
  x0?: Record<string, { x: number; y: number }>
  /** world-unit tolerance */
  eps?: number
}

const EPS_PX = 1e-6

/**
 * Per-frame violations of §12.3 (1)–(4) for translation drags (`move`, and the `snapOffset` rules of `twoHand`/`resize`). Empty = healthy.
 *  (3) |snapOffsetPx| ≤ R on both axes; snapOffset.axis === 0 exactly whenever no guide on that axis is shown;
 *  (1) move: unsnapped.dx/dy = cursorWorld − grabCursorWorld;
 *  (2) rendered = x₀ + unsnapped + snapOffset — absolutely with `x0`, otherwise "constant offset" within a segment between re-bases
 *      (a segment ends when the drag kind, the moving ids or grabCursorWorld change).
 */
export function dragViolations(states: AppState[], o: DragCheck): string[] {
  const out: string[] = []
  const R = 1.5 * o.thresholdPx
  const eps = o.eps ?? 1e-4
  let segKey = ''
  const K: Record<string, { x: number; y: number }> = {}
  states.forEach((s, i) => {
    const d = s.drag
    if (!d) { segKey = ''; return }
    const where = `frame ${i} (mode ${s.gestureMode}, ${d.kind})`
    const Z = s.camera.zoom
    if (Math.abs(d.snapOffsetPx.x) > R + EPS_PX) out.push(`${where}: |snapOffsetPx.x| ${d.snapOffsetPx.x.toFixed(3)} > R ${R}`)
    if (Math.abs(d.snapOffsetPx.y) > R + EPS_PX) out.push(`${where}: |snapOffsetPx.y| ${d.snapOffsetPx.y.toFixed(3)} > R ${R}`)
    if (!s.snap.some((g) => g.axis === 'x') && d.snapOffset.x !== 0) out.push(`${where}: snapOffset.x ${d.snapOffset.x} !== 0 with no x guide`)
    if (!s.snap.some((g) => g.axis === 'y') && d.snapOffset.y !== 0) out.push(`${where}: snapOffset.y ${d.snapOffset.y} !== 0 with no y guide`)
    if (d.kind === 'move' || d.kind === 'twoHand') {
      if (Math.abs(d.snapOffsetPx.x - d.snapOffset.x * Z) > 1e-3 || Math.abs(d.snapOffsetPx.y - d.snapOffset.y * Z) > 1e-3) out.push(`${where}: snapOffsetPx ≠ snapOffset × zoom`)
    }
    if (d.kind !== 'move') { segKey = ''; return }
    if (Math.abs(d.unsnapped.dx - (d.cursorWorld.x - d.grabCursorWorld.x)) > eps || Math.abs(d.unsnapped.dy - (d.cursorWorld.y - d.grabCursorWorld.y)) > eps) {
      out.push(`${where}: unsnapped (${d.unsnapped.dx.toFixed(4)}, ${d.unsnapped.dy.toFixed(4)}) ≠ cursorWorld − grabCursorWorld (${(d.cursorWorld.x - d.grabCursorWorld.x).toFixed(4)}, ${(d.cursorWorld.y - d.grabCursorWorld.y).toFixed(4)})`)
    }
    const key = `${d.kind}|${d.ids.join(',')}|${d.grabCursorWorld.x.toFixed(6)},${d.grabCursorWorld.y.toFixed(6)}`
    for (const id of d.ids) {
      const it = s.items.find((x) => x.id === id)
      if (!it) { out.push(`${where}: drag id ${id} not in items`); continue }
      const kx = it.x - d.unsnapped.dx - d.snapOffset.x, ky = it.y - d.unsnapped.dy - d.snapOffset.y
      const want = o.x0?.[id]
      if (want) {
        if (Math.abs(kx - want.x) > eps || Math.abs(ky - want.y) > eps) out.push(`${where}: ${id} at (${it.x.toFixed(4)}, ${it.y.toFixed(4)}) but x₀ + unsnapped + snapOffset = (${(want.x + d.unsnapped.dx + d.snapOffset.x).toFixed(4)}, ${(want.y + d.unsnapped.dy + d.snapOffset.y).toFixed(4)})`)
      } else if (key !== segKey) {
        K[id] = { x: kx, y: ky }
      } else if (K[id] && (Math.abs(kx - K[id]!.x) > eps || Math.abs(ky - K[id]!.y) > eps)) {
        out.push(`${where}: ${id} rendered offset drifted by (${(kx - K[id]!.x).toFixed(4)}, ${(ky - K[id]!.y).toFixed(4)}) world within one grab`)
      }
    }
    segKey = key
  })
  return out
}

/**
 * §12.3 (5): resize. `scale0`/`arm0` describe the single dragged item at the start: its scale and the world vector from the pivot
 * (opposite corner) to the dragged corner. The corner's rendered displacement from where the raw pointer would put it is
 * |arm0|·|rendered factor − unsnapped.scale|·zoom per axis, and must stay ≤ R on BOTH axes (the 1:4 image case).
 */
export function resizeViolations(states: AppState[], o: { id: string; scale0: number; arm0: { x: number; y: number }; thresholdPx: number }): string[] {
  const out: string[] = []
  const R = 1.5 * o.thresholdPx
  states.forEach((s, i) => {
    const d = s.drag
    if (!d || d.kind !== 'resize') return
    const it = s.items.find((x) => x.id === o.id)
    if (!it) return
    const Z = s.camera.zoom
    const diff = Math.abs(it.scale / o.scale0 - d.unsnapped.scale)
    const dx = Math.abs(o.arm0.x) * diff * Z, dy = Math.abs(o.arm0.y) * diff * Z
    if (dx > R + 1e-3 || dy > R + 1e-3) out.push(`frame ${i}: dragged corner is ${dx.toFixed(2)} / ${dy.toFixed(2)} px (x / y) from its raw position; R = ${R}`)
    if (Math.abs(d.snapOffsetPx.x) > R + 1e-3 || Math.abs(d.snapOffsetPx.y) > R + 1e-3) out.push(`frame ${i}: snapOffsetPx ${JSON.stringify(d.snapOffsetPx)} beyond R ${R}`)
    if (!s.snap.some((g) => g.axis === 'x') && !s.snap.some((g) => g.axis === 'y') && (Math.abs(d.snapOffsetPx.x) > 1e-6 || Math.abs(d.snapOffsetPx.y) > 1e-6)) out.push(`frame ${i}: snapOffsetPx ${JSON.stringify(d.snapOffsetPx)} ≠ 0 with no guide`)
  })
  return out
}

export const positionsOf = (items: ItemState[], ids: string[]): Record<string, { x: number; y: number }> =>
  Object.fromEntries(ids.map((id) => { const it = items.find((i) => i.id === id)!; return [id, { x: it.x, y: it.y }] }))

/** true if the viewport point is over the item's screen AABB (valid for unrotated items) */
export const pointOverItem = (p: { x: number; y: number }, it: ItemState) =>
  p.x >= it.screenAabb.x && p.x <= it.screenAabb.x + it.screenAabb.width && p.y >= it.screenAabb.y && p.y <= it.screenAabb.y + it.screenAabb.height

/** number of frames in which each DragState.kind was seen (to prove a test really exercised the thing it claims to) */
export const kindsSeen = (states: AppState[]): Record<string, number> => {
  const m: Record<string, number> = {}
  for (const s of states) if (s.drag) m[s.drag.kind] = (m[s.drag.kind] ?? 0) + 1
  return m
}
export const snapFrames = (states: AppState[]) => states.filter((s) => s.drag && s.snap.length > 0).length
export type { DragState }
