import { expect, type Page } from '@playwright/test'
import type { AppState, Camera, ItemState } from './types'

export const getState = (page: Page): Promise<AppState> => page.evaluate(() => window.__hands.getState())

export const getItem = async (page: Page, id: string): Promise<ItemState> => {
  const it = (await getState(page)).items.find((i) => i.id === id)
  if (!it) throw new Error(`no item ${id}`)
  return it
}

/** World-space centre of an item (x,y are the item's centre per TEST_API.md; adjust here if that changes). */
export const itemCenterWorld = (it: ItemState) => ({ x: it.x, y: it.y })

export const worldToScreen = (page: Page, p: { x: number; y: number }) => page.evaluate((p) => window.__hands.worldToScreen(p), p)
export const screenToWorld = (page: Page, p: { x: number; y: number }) => page.evaluate((p) => window.__hands.screenToWorld(p), p)

export async function itemCenterScreen(page: Page, id: string) {
  const it = await getItem(page, id)
  return worldToScreen(page, itemCenterWorld(it))
}

export interface Tol { pos?: number; zoom?: number }

export async function expectCameraNear(page: Page, want: Partial<Camera>, tol: Tol = {}, message?: string) {
  const { pos = 2, zoom = 0.005 } = tol
  await expect.poll(async () => {
    const c = (await getState(page)).camera
    return {
      x: want.x === undefined ? 0 : Math.abs(c.x - want.x) <= pos ? 0 : c.x - want.x,
      y: want.y === undefined ? 0 : Math.abs(c.y - want.y) <= pos ? 0 : c.y - want.y,
      zoom: want.zoom === undefined ? 0 : Math.abs(c.zoom / want.zoom - 1) <= zoom ? 0 : c.zoom / want.zoom,
    }
  }, { message: message ?? `camera near ${JSON.stringify(want)}` }).toEqual({ x: 0, y: 0, zoom: 0 })
}

export async function expectItemNear(page: Page, id: string, want: Partial<Pick<ItemState, 'x' | 'y' | 'width' | 'height' | 'rotation' | 'scale'>>, tol: { pos?: number; rot?: number; rel?: number } = {}) {
  const { pos = 2, rot = 1, rel = 0.01 } = tol
  await expect.poll(async () => {
    const it = await getItem(page, id)
    const miss: Record<string, number> = {}
    for (const k of ['x', 'y'] as const) if (want[k] !== undefined && Math.abs(it[k] - want[k]!) > pos) miss[k] = it[k]
    for (const k of ['width', 'height', 'scale'] as const) if (want[k] !== undefined && Math.abs(it[k] / want[k]! - 1) > rel) miss[k] = it[k]
    if (want.rotation !== undefined) {
      const d = ((((it.rotation - want.rotation) % 360) + 540) % 360) - 180
      if (Math.abs(d) > rot) miss.rotation = it.rotation
    }
    return miss
  }, { message: `item ${id} near ${JSON.stringify(want)}` }).toEqual({})
}

/** Camera screen-space delta of a world point: used for "world point under the cursor stays fixed" assertions. */
export async function expectWorldPointFixed(page: Page, screen: { x: number; y: number }, world: { x: number; y: number }, tolPx = 6) {
  await expect.poll(async () => {
    const s = await worldToScreen(page, world)
    return Math.hypot(s.x - screen.x, s.y - screen.y) <= tolPx
  }, { message: `world point ${JSON.stringify(world)} stays under screen ${JSON.stringify(screen)}` }).toBe(true)
}

export const MIN_ZOOM_GUESS = 1e-3
export const MAX_ZOOM_GUESS = 1e3

/** Structural invariants that must hold after ANY input sequence. Returns violations (empty = healthy). */
export function stateViolations(s: AppState): string[] {
  const v: string[] = []
  const finite = (n: unknown, what: string) => { if (typeof n !== 'number' || !Number.isFinite(n)) v.push(`${what} not finite: ${String(n)}`) }
  finite(s.camera.x, 'camera.x'); finite(s.camera.y, 'camera.y'); finite(s.camera.zoom, 'camera.zoom')
  if (Number.isFinite(s.camera.zoom) && s.camera.zoom <= 0) v.push(`camera.zoom <= 0: ${s.camera.zoom}`)
  const ids = new Set<string>()
  for (const it of s.items) {
    for (const k of ['x', 'y', 'width', 'height', 'rotation', 'scale', 'z'] as const) finite(it[k], `item ${it.id}.${k}`)
    if (it.width <= 0 || it.height <= 0) v.push(`item ${it.id} non-positive size`)
    if (it.scale <= 0) v.push(`item ${it.id} non-positive scale`)
    if (ids.has(it.id)) v.push(`duplicate item id ${it.id}`)
    ids.add(it.id)
  }
  for (const id of s.selection) if (!ids.has(id)) v.push(`selection references missing item ${id}`)
  const sel = new Set(s.selection)
  for (const it of s.items) if (it.selected !== sel.has(it.id)) v.push(`item ${it.id}.selected disagrees with selection`)
  for (const h of s.hands) if (h.cursor) { finite(h.cursor.x, 'cursor.x'); finite(h.cursor.y, 'cursor.y') }
  return v
}

export async function expectHealthyState(page: Page) {
  const s = await getState(page)
  expect(stateViolations(s), 'state invariants').toEqual([])
}

/** Poll app state inside the page every `everyMs` for `durationMs` (no Playwright round trips) and return the picked samples. */
export async function sampleState<T>(page: Page, durationMs: number, everyMs: number, pick: (s: AppState) => T): Promise<T[]> {
  const src = pick.toString()
  return page.evaluate(async ({ durationMs, everyMs, src }) => {
    const fn = (0, eval)(`(${src})`) as (s: unknown) => unknown
    const out: unknown[] = []
    const end = performance.now() + durationMs
    while (performance.now() < end) {
      out.push(fn(window.__hands.getState()))
      await new Promise((r) => setTimeout(r, everyMs))
    }
    return out
  }, { durationMs, everyMs, src }) as Promise<T[]>
}

export const getHandles = (page: Page) => page.evaluate(() => window.__hands.getHandles())

/**
 * Number of undo steps currently in history. Undoes everything then redoes it in one page round trip, so call it LAST in a
 * test (undo/redo may change the selection).
 */
export const historyDepth = (page: Page) =>
  page.evaluate(() => {
    const h = window.__hands
    let n = 0
    while (h.getState().history.canUndo && n < 10_000) { h.undo(); n++ }
    for (let i = 0; i < n; i++) h.redo()
    return n
  })

/** Dispatch a raw WheelEvent on the board canvas (for deltas Playwright's mouse.wheel cannot express, e.g. deltaMode, shift swap). */
export const dispatchWheel = (page: Page, at: { x: number; y: number }, init: { deltaX?: number; deltaY?: number; deltaMode?: number; ctrlKey?: boolean; shiftKey?: boolean; metaKey?: boolean }) =>
  page.evaluate(({ at, init }) => {
    const el = document.elementFromPoint(at.x, at.y) ?? document.body
    el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, composed: true, clientX: at.x, clientY: at.y, ...init }))
  }, { at, init })
