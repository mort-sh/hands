import { IMAGES, IMAGE_SIZES, mimeOf, readAsset } from './assets'
import type { App } from './fixtures'
import type { ItemState } from './types'
import type { Pt } from './hand-driver'

export const dataUrl = (path: string) => `data:${mimeOf(path)};base64,${readAsset(path).toString('base64')}`

export type ImageName = 'red' | 'green' | 'blue' | 'yellow' | 'purple' | 'wide' | 'tiny'

/** Add a named test image centred at world (x,y) at natural size × `scale` (camera reset ⇒ world == viewport px). */
export async function addAt(app: App, name: ImageName, at: Pt, scale = 1): Promise<string> {
  const nat = IMAGE_SIZES[name]!
  return app.addImage(dataUrl(IMAGES[name]), { x: at.x, y: at.y, width: nat.w * scale })
}

/**
 * Three non-overlapping images at fixed world positions (camera reset ⇒ viewport px):
 * a red 320x240 @ (260,230) [100..420 × 110..350], b green 320x240 @ (640,230) [480..800 × 110..350],
 * c blue 240x320 @ (520,520) [400..640 × 360..680].
 */
export interface ThreeIds { a: string; b: string; c: string; pos: { a: Pt; b: Pt; c: Pt } }
export async function seedThree(app: App): Promise<ThreeIds> {
  const a = await addAt(app, 'red', { x: 260, y: 230 })
  const b = await addAt(app, 'green', { x: 640, y: 230 })
  const c = await addAt(app, 'blue', { x: 520, y: 520 })
  return { a, b, c, pos: { a: { x: 260, y: 230 }, b: { x: 640, y: 230 }, c: { x: 520, y: 520 } } }
}

export const byId = (items: ItemState[], id: string): ItemState => {
  const it = items.find((i) => i.id === id)
  if (!it) throw new Error(`item ${id} not in state`)
  return it
}

/** Item layout snapshot for before/after comparisons (ignores selection). */
export const layoutOf = (items: ItemState[]) =>
  items.map((i) => ({ id: i.id, x: i.x, y: i.y, scale: i.scale, rotation: i.rotation, z: i.z, flipX: i.flipX, flipY: i.flipY, locked: i.locked }))

export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y)
export const deg = (r: number) => (r * 180) / Math.PI
export const rad = (d: number) => (d * Math.PI) / 180

/**
 * Undo one step at a time until the item layout equals `target` (ignores selection). Returns the number of undo steps taken,
 * or -1 if history ran out before the layout matched. Use with a layout captured BEFORE the action under test, so seeding
 * steps are never unwound.
 */
export async function undoToLayout(app: App, target: ReturnType<typeof layoutOf>, limit = 200): Promise<number> {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  let n = 0
  while (!same(layoutOf((await app.state()).items), target)) {
    if (n >= limit || !(await app.state()).history.canUndo) return -1
    await app.page.evaluate(() => window.__hands.undo())
    n++
  }
  return n
}

/** Undo until history is empty; returns the number of steps. Only for tests with no seeding steps in history. */
export async function undoAll(app: App, limit = 200): Promise<number> {
  let n = 0
  while (n < limit && (await app.state()).history.canUndo) {
    await app.page.evaluate(() => window.__hands.undo())
    n++
  }
  return n
}

/** screen-space centre of an item's axis-aligned bounds */
export const screenCentre = (i: ItemState): Pt => ({ x: i.screenAabb.x + i.screenAabb.width / 2, y: i.screenAabb.y + i.screenAabb.height / 2 })

/** layout without ids (ids of duplicated/restored items may be regenerated) */
export const layoutNoId = (items: ItemState[]) => layoutOf(items).map(({ id: _id, ...rest }) => rest)

/**
 * A snap-candidate-rich scene (camera reset ⇒ world == viewport px): 15 small images on a jittered 5 × 3 grid (so a drag across it passes
 * dozens of alignment / spacing candidates) and one `mover` (purple, 90×90) at the bottom-left, clear of the grid and of the chrome.
 */
export async function seedGrid(app: App) {
  const kinds: ImageName[] = ['red', 'green', 'yellow', 'blue', 'purple', 'wide', 'tiny']
  const scales: Record<string, number> = { red: 0.35, green: 0.3, yellow: 0.3, blue: 0.3, purple: 0.28, wide: 0.1, tiny: 4 }
  const others: string[] = []
  let n = 0
  for (let j = 0; j < 3; j++) {
    for (let i = 0; i < 5; i++) {
      const kind = kinds[(i * 3 + j * 2) % kinds.length]!
      others.push(await addAt(app, kind, { x: 190 + i * 220 + ((n * 37) % 41), y: 200 + j * 150 + ((n * 53) % 29) }, scales[kind]!))
      n++
    }
  }
  const mover = await addAt(app, 'purple', { x: 140, y: 620 }, 0.3)
  return { mover, others, moverPos: { x: 140, y: 620 } }
}
