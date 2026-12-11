// Snapping / smart guides (TEST_API §11.3). Geometry: every scene is built so that, besides the alignment under test, NO other
// moving line comes within 6 px of a candidate line (stated per scene), and every probe is a single pointer jump (mouse.move with
// steps 1) so no transient snap on the way can leave hysteresis behind. Distances are screen px: `e` below is the raw distance of
// the moving line from the target line in screen px, i.e. the raw world position is target + e / zoom.
import { test, expect } from '../lib/fixtures'
import { mouseDrag } from '../lib/input'
import { addAt, byId, layoutOf, screenCentre } from '../lib/scene'
import { getHandles, historyDepth } from '../lib/state'
import { TOAST } from '../lib/testids'
import type { App } from '../lib/fixtures'
import type { ItemState, SnapGuide } from '../lib/types'

const snapTuning = (app: App, snap: Record<string, unknown>) => app.page.evaluate((snap) => window.__hands.setTuning({ snap }), snap)
const item = async (app: App, id: string): Promise<ItemState> => byId((await app.state()).items, id)
const guides = async (app: App): Promise<SnapGuide[]> => (await app.state()).snap
const select = (app: App, ids: string[]) => app.page.evaluate((ids) => window.__hands.select(ids), ids)
const setZoom = async (app: App, zoom: number) => { await app.page.evaluate((zoom) => window.__hands.setCamera({ x: 0, y: 0, zoom }), zoom); await app.settle() }
const right = (it: ItemState) => it.aabb.x + it.aabb.width
const bottom = (it: ItemState) => it.aabb.y + it.aabb.height
const align = (g: SnapGuide[], axis: 'x' | 'y') => g.filter((x) => x.kind === 'align' && x.axis === axis)
const spacing = (g: SnapGuide[]) => g.filter((x) => x.kind === 'spacing')

/**
 * Scene S1 (camera reset ⇒ world == screen at zoom 1). N = yellow 400×300 at (400,300): x 200..600, y 150..450, lines x 200/400/600,
 * y 150/300/450. M = red 320×240 at (80,230): x −80..240, y 110..350; its lines never lie within 20 px (40 world at zoom 0.5)
 * of N's lines on the axis that is not being moved, and for each x target below the other two M lines are ≥ 40 world away.
 */
async function s1(app: App, zoom = 1) {
  const n = await addAt(app, 'yellow', { x: 400, y: 300 })
  const m = await addAt(app, 'red', { x: 80, y: 230 })
  if (zoom !== 1) await setZoom(app, zoom)
  return { m, n }
}

/** Mouse down on the item's centre; `to({x,y})` moves the pointer so that the item's raw AABB origin would be at that world position. */
async function grab(app: App, id: string) {
  const s = await app.state()
  const it = byId(s.items, id)
  const z = s.camera.zoom
  const c = screenCentre(it)
  const a0 = it.aabb
  await app.page.mouse.move(c.x, c.y)
  await app.page.mouse.down()
  return {
    z, a0,
    to: (want: { x?: number; y?: number }) => app.page.mouse.move(c.x + ((want.x ?? a0.x) - a0.x) * z, c.y + ((want.y ?? a0.y) - a0.y) * z),
    up: () => app.page.mouse.up(),
  }
}

const X_LINES = [
  { name: 'left → left', target: 200, offset: 0, at: (it: ItemState) => it.aabb.x },
  { name: 'right → right', target: 600, offset: 320, at: (it: ItemState) => right(it) },
  { name: 'centre → centre', target: 400, offset: 160, at: (it: ItemState) => it.aabb.x + it.aabb.width / 2 },
  { name: 'right → left (M’s right edge to N’s left edge)', target: 200, offset: 320, at: (it: ItemState) => right(it) },
]
const Y_LINES = [
  { name: 'top → top', target: 150, offset: 0, at: (it: ItemState) => it.aabb.y },
  { name: 'centre → centre', target: 300, offset: 120, at: (it: ItemState) => it.aabb.y + it.aabb.height / 2 },
  { name: 'bottom → bottom', target: 450, offset: 240, at: (it: ItemState) => bottom(it) },
  { name: 'bottom → centre (M’s bottom edge to N’s centre)', target: 300, offset: 240, at: (it: ItemState) => bottom(it) },
]

for (const zoom of [0.5, 1, 2]) {
  test.describe(`mouse drag-move snaps within 6 screen px — zoom ${zoom}`, () => {
    test.beforeEach(async ({ app }) => { await app.open({ snap: true }) })

    for (const L of X_LINES) {
      test(`x: ${L.name} snaps at 5 px (either side), not at 7 px`, async ({ app }) => {
        const { m } = await s1(app, zoom)
        const g = await grab(app, m)
        const raw = (e: number) => ({ x: L.target + e / zoom - L.offset })
        await g.to(raw(7))
        expect(L.at(await item(app, m)), '7 px away: raw position').toBeCloseTo(L.target + 7 / zoom, 2)
        expect(align(await guides(app), 'x'), 'no guide beyond the threshold').toEqual([])
        await g.to(raw(-7))
        expect(L.at(await item(app, m)), '−7 px away: raw position').toBeCloseTo(L.target - 7 / zoom, 2)
        await g.to(raw(5))
        expect(L.at(await item(app, m)), '+5 px: snapped').toBeCloseTo(L.target, 4)
        expect(align(await guides(app), 'x').some((x) => Math.abs(x.pos - L.target) < 1e-3)).toBe(true)
        await g.up()
        expect(L.at(await item(app, m)), 'stays snapped after release').toBeCloseTo(L.target, 4)
        expect(await guides(app), 'guides gone after release').toEqual([])
      })
    }

    for (const L of Y_LINES) {
      test(`y: ${L.name} snaps at 5 px (either side), not at 7 px`, async ({ app }) => {
        const { m } = await s1(app, zoom)
        const g = await grab(app, m)
        const raw = (e: number) => ({ y: L.target + e / zoom - L.offset })
        await g.to(raw(7))
        expect(L.at(await item(app, m)), '7 px away: raw position').toBeCloseTo(L.target + 7 / zoom, 2)
        expect(align(await guides(app), 'y'), 'no guide beyond the threshold').toEqual([])
        await g.to(raw(-7))
        expect(L.at(await item(app, m))).toBeCloseTo(L.target - 7 / zoom, 2)
        await g.to(raw(-5))
        expect(L.at(await item(app, m)), '−5 px: snapped').toBeCloseTo(L.target, 4)
        expect(align(await guides(app), 'y').some((x) => Math.abs(x.pos - L.target) < 1e-3)).toBe(true)
        await g.to(raw(5))
        expect(L.at(await item(app, m)), '+5 px: snapped').toBeCloseTo(L.target, 4)
        await g.up()
        expect(await guides(app)).toEqual([])
      })
    }
  })
}

test.describe('threshold, hysteresis and guides', () => {
  test.beforeEach(async ({ app }) => { await app.open({ snap: true }) })

  test('snapping is on by default and the defaults are 6 / 10 / spacing on', async ({ app }) => {
    await app.open({ snap: 'default' })
    expect((await app.page.evaluate(() => window.__hands.getTuning())).snap).toEqual({ enabled: true, thresholdPx: 6, handThresholdPx: 10, spacing: true })
  })

  test('fresh boot with NO fixture intervention: snap.enabled is true and a default drag snaps', async ({ app, page }) => {
    await page.goto('/?e2e=1&source=synthetic')
    await page.waitForFunction(() => !!window.__hands)
    await page.evaluate(() => window.__hands.whenReady())
    await page.evaluate(() => { window.__hands.clearBoard(); window.__hands.setCamera({ x: 0, y: 0, zoom: 1 }) })
    expect(await page.evaluate(() => window.__hands.getTuning().snap.enabled)).toBe(true)
    const { m } = await s1(app)
    const g = await grab(app, m)
    await g.to({ x: 204 })
    expect((await item(app, m)).aabb.x).toBeCloseTo(200, 4)
    await g.up()
  })

  test('hysteresis: once snapped, the target is kept while the raw distance stays within 1.5 × threshold (9 px) and let go beyond', async ({ app }) => {
    const { m } = await s1(app)
    const g = await grab(app, m)
    await g.to({ x: 204 })
    expect((await item(app, m)).aabb.x).toBeCloseTo(200, 4)
    await g.to({ x: 208 })
    expect((await item(app, m)).aabb.x, '8 px: still held').toBeCloseTo(200, 4)
    expect(align(await guides(app), 'x')).not.toEqual([])
    await g.to({ x: 210 })
    expect((await item(app, m)).aabb.x, '10 px: released to the raw position').toBeCloseTo(210, 2)
    expect(align(await guides(app), 'x')).toEqual([])
    await g.to({ x: 204 })
    expect((await item(app, m)).aabb.x, 're-engages inside the threshold').toBeCloseTo(200, 4)
    // from the other side
    await g.to({ x: 192 })
    expect((await item(app, m)).aabb.x, '−8 px: held').toBeCloseTo(200, 4)
    await g.to({ x: 190 })
    expect((await item(app, m)).aabb.x, '−10 px: free').toBeCloseTo(190, 2)
    await g.up()
  })

  test('hysteresis scales with the threshold setting (thresholdPx 10 ⇒ engage ≤ 10, hold ≤ 15)', async ({ app }) => {
    await snapTuning(app, { thresholdPx: 10 })
    const { m } = await s1(app)
    const g = await grab(app, m)
    await g.to({ x: 209 })
    expect((await item(app, m)).aabb.x, '9 px engages at threshold 10').toBeCloseTo(200, 4)
    await g.to({ x: 214 })
    expect((await item(app, m)).aabb.x, '14 px held').toBeCloseTo(200, 4)
    await g.to({ x: 216 })
    expect((await item(app, m)).aabb.x, '16 px released').toBeCloseTo(216, 2)
    await g.up()
  })

  test('the hysteresis distance is also screen px: at zoom 2, 8 px (4 world) is held, 10 px (5 world) is not', async ({ app }) => {
    const { m } = await s1(app, 2)
    const g = await grab(app, m)
    await g.to({ x: 202 })
    expect((await item(app, m)).aabb.x).toBeCloseTo(200, 4)
    await g.to({ x: 204 })
    expect((await item(app, m)).aabb.x, '8 px held').toBeCloseTo(200, 4)
    await g.to({ x: 205 })
    expect((await item(app, m)).aabb.x, '10 px released').toBeCloseTo(205, 2)
    await g.up()
  })

  test('axes are independent: x snaps while y stays raw, and vice versa', async ({ app }) => {
    const { m } = await s1(app)
    // M raw: left 204 (x snaps to 200), top 170 (20 px from N’s top 150; centre 290 is 10 px from 300; bottom 410 is 40 from 450)
    let g = await grab(app, m)
    await g.to({ x: 204, y: 170 })
    let it = await item(app, m)
    expect(it.aabb.x).toBeCloseTo(200, 4)
    expect(it.aabb.y, 'y raw').toBeCloseTo(170, 2)
    await g.up()
    // now y snaps (top 154 → 150) while x is raw (left 220, 20 px away; centre 380 is 20 from 400)
    g = await grab(app, m)
    await g.to({ x: 220, y: 154 })
    it = await item(app, m)
    expect(it.aabb.x, 'x raw').toBeCloseTo(220, 2)
    expect(it.aabb.y).toBeCloseTo(150, 4)
    const gs = await guides(app)
    expect(align(gs, 'y').length).toBeGreaterThan(0)
    expect(align(gs, 'x')).toEqual([])
    await g.up()
    // both at once
    g = await grab(app, m)
    await g.to({ x: 204, y: 154 })
    it = await item(app, m)
    expect(it.aabb.x).toBeCloseTo(200, 4)
    expect(it.aabb.y).toBeCloseTo(150, 4)
    const both = await guides(app)
    expect(align(both, 'x').length).toBeGreaterThan(0)
    expect(align(both, 'y').length).toBeGreaterThan(0)
    await g.up()
  })

  test('guides: kind/axis/pos/extent while snapped (extent = min/max of moving box and neighbour), [] after release', async ({ app }) => {
    const { m, n } = await s1(app)
    const g = await grab(app, m)
    await g.to({ x: 204 })
    const gs = align(await guides(app), 'x')
    expect(gs).toHaveLength(1)
    const [guide] = gs
    expect(guide!.kind).toBe('align')
    expect(guide!.pos).toBeCloseTo(200, 3)
    const a = await item(app, m), b = await item(app, n)
    const lo = Math.min(a.aabb.y, b.aabb.y), hi = Math.max(bottom(a), bottom(b))
    // §11.6: from/to are pure world coordinates (min/max of the moving box and every box on the line); the 6 px extension is drawing only
    expect(guide!.from).toBeCloseTo(lo, 3)
    expect(guide!.to).toBeCloseTo(hi, 3)
    await g.to({ x: 210 })
    expect(align(await guides(app), 'x'), 'no guide when not snapped (10 px, beyond the 9 px hold)').toEqual([])
    await g.to({ x: 204 })
    await g.to({ y: 304, x: 204 }) // M top 304 ↔ N centre line 300 (and x snapped)
    const both = await guides(app)
    expect(align(both, 'x').length).toBeGreaterThan(0)
    const ys = align(both, 'y')
    expect(ys.length).toBeGreaterThan(0)
    expect(ys.some((x) => Math.abs(x.pos - 300) < 1e-3 || Math.abs(x.pos - 150) < 1e-3 || Math.abs(x.pos - 450) < 1e-3)).toBe(true)
    await g.up()
    expect(await guides(app)).toEqual([])
  })

  test('guide extents are pure world coordinates at any zoom (zoom 2)', async ({ app }) => {
    const { m, n } = await s1(app, 2)
    const g = await grab(app, m)
    await g.to({ x: 202 })
    const [guide] = align(await guides(app), 'x')
    const a = await item(app, m), b = await item(app, n)
    const lo = Math.min(a.aabb.y, b.aabb.y), hi = Math.max(bottom(a), bottom(b))
    expect(guide!.from).toBeCloseTo(lo, 3)
    expect(guide!.to).toBeCloseTo(hi, 3)
    await g.up()
  })

  test('pixels: the guide is drawn in #ff4fc3 about 10 px past the aligned items (drawing extends 14 px), above the selection outline', async ({ app, page, browserName }) => {
    test.skip(browserName !== 'chromium', 'pixel colour check is specified for chromium')
    expect(await page.evaluate(() => devicePixelRatio)).toBe(1)
    const { m } = await s1(app) // N bottom = 450 ⇒ the guide at x = 200 reaches 450 + 14
    const g = await grab(app, m)
    await g.to({ x: 204 })
    expect(align(await guides(app), 'x').some((x) => Math.abs(x.pos - 200) < 1e-3)).toBe(true)
    const png = await page.screenshot({ clip: { x: 193, y: 460, width: 15, height: 1 } })
    const px = await page.evaluate(async (b64) => {
      const bin = atob(b64); const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
      const c = new OffscreenCanvas(bmp.width, bmp.height); const ctx = c.getContext('2d')!
      ctx.drawImage(bmp, 0, 0)
      const d = ctx.getImageData(0, 0, bmp.width, 1).data
      return Array.from({ length: bmp.width }, (_, i) => [d[i * 4]!, d[i * 4 + 1]!, d[i * 4 + 2]!])
    }, png.toString('base64'))
    const dist = (p: number[]) => Math.hypot(p[0]! - 255, p[1]! - 79, p[2]! - 195)
    const nearest = Math.min(...px.map(dist))
    expect(nearest, `closest pixel to (255,79,195) in the row y=460 around x=200: ${JSON.stringify(px)}`).toBeLessThanOrEqual(30)
    await g.up()
  })

  for (const key of ['Control', 'Meta'] as const) {
    test(`holding ${key} suspends snapping (raw position, no guides); releasing it snaps again on the next move`, async ({ app, page }) => {
      const { m } = await s1(app)
      const g = await grab(app, m)
      await g.to({ x: 204 })
      expect((await item(app, m)).aabb.x).toBeCloseTo(200, 4)
      await page.keyboard.down(key)
      await g.to({ x: 205 })
      expect((await item(app, m)).aabb.x, 'suspended: raw').toBeCloseTo(205, 2)
      expect(await guides(app)).toEqual([])
      await g.to({ x: 203 })
      expect((await item(app, m)).aabb.x, 'still suspended').toBeCloseTo(203, 2)
      await page.keyboard.up(key)
      await g.to({ x: 204 })
      expect((await item(app, m)).aabb.x, 'snaps again').toBeCloseTo(200, 4)
      expect(align(await guides(app), 'x')).not.toEqual([])
      await g.up()
    })
  }

  test('one drag with snapping = one undo step that restores the pre-drag position', async ({ app, page }) => {
    const { m } = await s1(app)
    const before = layoutOf((await app.state()).items)
    const g = await grab(app, m)
    await g.to({ x: 100 }); await g.to({ x: 204 }); await g.to({ x: 204, y: 154 })
    await g.up()
    expect((await item(app, m)).aabb.x).toBeCloseTo(200, 4)
    await page.evaluate(() => window.__hands.undo())
    expect(layoutOf((await app.state()).items)).toEqual(before)
  })

  test('redo reapplies the SNAPPED position, not the raw pointer position', async ({ app, page }) => {
    const { m } = await s1(app)
    const g = await grab(app, m)
    await g.to({ x: 204 })
    await g.up()
    await page.evaluate(() => window.__hands.undo())
    expect((await item(app, m)).aabb.x).toBeCloseTo(-80, 4)
    await page.evaluate(() => window.__hands.redo())
    expect((await item(app, m)).aabb.x, 'redo reapplies the SNAPPED position').toBeCloseTo(200, 4)
  })
})

test.describe('what snaps and what is a candidate', () => {
  test.beforeEach(async ({ app }) => { await app.open({ snap: true }) })

  test('locked items are candidates', async ({ app }) => {
    const { m, n } = await s1(app)
    await select(app, [n]); await app.page.evaluate(() => window.__hands.runAction('lock')); await select(app, [])
    expect((await item(app, n)).locked).toBe(true)
    const g = await grab(app, m)
    await g.to({ x: 204 })
    expect((await item(app, m)).aabb.x).toBeCloseTo(200, 4)
    await g.up()
  })

  test('selected items are not candidates for each other, and a multi-selection snaps by its UNION box', async ({ app }) => {
    const { m, n } = await s1(app)
    // M2 = purple 300×300 at (50,600): x −100..200, y 450..750 ⇒ union with M: x −100..240, y 110..750 (union y lines 110/430/750 are ≥ 20 px from N’s)
    const m2 = await addAt(app, 'purple', { x: 50, y: 600 }) // x −100..200, y 450..750
    await select(app, [m, m2])
    const g = await grab(app, m)
    // union left = −100 ⇒ raw union left 204 means delta +304; M alone would be 20 px away from N's left edge (220 vs 200)
    await g.to({ x: -80 + 304 })
    const a = await item(app, m), b = await item(app, m2)
    expect(Math.min(a.aabb.x, b.aabb.x), 'union left edge on N’s left edge').toBeCloseTo(200, 4)
    expect(a.aabb.x, 'M keeps its offset inside the union').toBeCloseTo(220, 4)
    expect(align(await guides(app), 'x').some((x) => Math.abs(x.pos - 200) < 1e-3)).toBe(true)
    await g.up()
    void n
  })

  test('rotated items snap by their AABB (moving item rotated 45°)', async ({ app }) => {
    const n = await addAt(app, 'yellow', { x: 400, y: 300 }) // x 200..600
    const m = await addAt(app, 'purple', { x: 100, y: 415 }) // 300×300 (rotate handle at y 237, clear of the top chrome); AABB y lines 203/415/627 are ≥ 35 px from N’s 150/300/450
    await select(app, [m])
    const rot = (await getHandles(app.page)).rotate!
    const c = screenCentre(await item(app, m))
    await mouseDrag(app.page, rot, { x: c.x + 100 * Math.SQRT1_2, y: c.y - 100 * Math.SQRT1_2 }, { steps: 20, modifiers: ['Shift'] })
    const r = await item(app, m)
    expect(r.rotation, 'rotated 45°').toBeCloseTo(Math.PI / 4, 3)
    expect(r.aabb.width, 'AABB of a 300×300 square at 45°').toBeCloseTo(300 * Math.SQRT2, 2)
    expect(await guides(app), 'rotating never snaps').toEqual([])
    // AABB centre is 212 px right of its left edge: left 204 ⇒ centre 416 (16 px from N’s centre), right 628 (28 from 600): only “left” can snap
    const g = await grab(app, m)
    await g.to({ x: 204 })
    const s = await item(app, m)
    expect(s.aabb.x, 'AABB left edge on N’s left edge').toBeCloseTo(200, 3)
    expect(s.rotation).toBeCloseTo(Math.PI / 4, 6)
    expect(s.scale).toBeCloseTo(1, 6)
    await g.up()
    void n
  })

  test('rotated candidates contribute their AABB lines', async ({ app }) => {
    const n = await addAt(app, 'yellow', { x: 400, y: 300 })
    const m = await addAt(app, 'red', { x: 80, y: 230 })
    await select(app, [n])
    const rot = (await getHandles(app.page)).rotate!
    const c = screenCentre(await item(app, n))
    await mouseDrag(app.page, rot, { x: c.x + 100 * Math.SQRT1_2, y: c.y - 100 * Math.SQRT1_2 }, { steps: 20, modifiers: ['Shift'] })
    const N = await item(app, n)
    expect(N.rotation).toBeCloseTo(Math.PI / 4, 3)
    await select(app, [])
    const g = await grab(app, m)
    await g.to({ x: N.aabb.x + 4 })
    expect((await item(app, m)).aabb.x, 'M’s left edge on the rotated N’s AABB left').toBeCloseTo(N.aabb.x, 3)
    await g.up()
  })

  test('only items in the viewport at drag start are candidates', async ({ app }) => {
    const { m } = await s1(app)
    // an item entirely right of the 1280 px viewport is not a candidate (gathered once, at drag start)
    const off = await addAt(app, 'red', { x: 1500, y: 600 }) // x 1340..1660 — outside the 1280×800 viewport
    const g = await grab(app, m)
    await g.to({ x: 1340 - 4 - 320, y: 400 })
    expect((await item(app, m)).aabb.x, 'M’s right edge (1336 raw) does not snap to an off-screen item’s left edge (1340)').toBeCloseTo(1340 - 4 - 320, 2)
    await g.up()
    void off
  })

  test('no snapping on rotate, nudge, tap or align/arrange actions', async ({ app, page }) => {
    const n = await addAt(app, 'yellow', { x: 400, y: 300 }) // x 200..600
    const m = await addAt(app, 'red', { x: 357, y: 230 }) // left edge 197: 3 px from N’s left edge
    await select(app, [m])
    // rotate: centre untouched, no guides while the handle is held
    const rot = (await getHandles(page)).rotate!
    const c = screenCentre(await item(app, m))
    await page.mouse.move(rot.x, rot.y); await page.mouse.down(); await page.mouse.move(c.x + 70, c.y - 70)
    expect(await guides(app), 'no guides while rotating').toEqual([])
    await page.mouse.up()
    expect((await item(app, m)).x).toBeCloseTo(357, 6)
    expect((await item(app, m)).rotation).not.toBeCloseTo(0, 2)
    await page.keyboard.press('ControlOrMeta+z')
    expect((await item(app, m)).rotation).toBeCloseTo(0, 6)
    // nudge: exactly 1 screen px per press
    await select(app, [m])
    await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight')
    expect((await item(app, m)).aabb.x, 'nudge ×2 lands on 199, not on the line at 200').toBeCloseTo(199, 4)
    expect(await guides(app)).toEqual([])
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft')
    expect((await item(app, m)).aabb.x).toBeCloseTo(197, 4)
    // tap: a click without movement does not shift the item onto the line
    await select(app, [])
    const cc = screenCentre(await item(app, m))
    await page.mouse.click(cc.x, cc.y)
    expect((await item(app, m)).aabb.x, 'tap leaves the item where it was').toBeCloseTo(197, 4)
    expect(await guides(app)).toEqual([])
    void n
  })
})

test.describe('corner-handle resize snaps the moving edge (aspect stays locked)', () => {
  test.beforeEach(async ({ app }) => { await app.open({ snap: true }) })
  const diag = (s: number) => ({ x: -80 + 320 * s, y: 110 + 240 * s }) // pointer on M’s diagonal for uniform scale s about the nw corner (−80,110)

  test('right edge within 5 px of N’s centre line snaps; scale is the one that puts the edge on it', async ({ app }) => {
    const { m } = await s1(app)
    await select(app, [m])
    const se = (await getHandles(app.page)).resize.find((r) => r.id === 'se')!
    await mouseDrag(app.page, se, diag((404 + 80) / 320), { steps: 1 })
    const it = await item(app, m)
    expect(it.scale, '(400 − (−80)) / 320').toBeCloseTo(1.5, 5)
    expect(right(it)).toBeCloseTo(400, 3)
    expect(it.aabb.x, 'opposite corner fixed').toBeCloseTo(-80, 3)
    expect(it.aabb.y).toBeCloseTo(110, 3)
    expect(it.aabb.width / it.aabb.height, 'aspect preserved').toBeCloseTo(320 / 240, 5)
  })

  test('7 px away does not snap (raw scale)', async ({ app }) => {
    const { m } = await s1(app)
    await select(app, [m])
    const se = (await getHandles(app.page)).resize.find((r) => r.id === 'se')!
    await mouseDrag(app.page, se, diag((407 + 80) / 320), { steps: 1 })
    expect((await item(app, m)).scale).toBeCloseTo((407 + 80) / 320, 2)
  })

  test('the bottom edge snaps too (shrinking: bottom 304 → N’s centre line 300) and the guide is shown mid-drag', async ({ app, page }) => {
    const { m } = await s1(app)
    await select(app, [m])
    const se = (await getHandles(page)).resize.find((r) => r.id === 'se')!
    await page.mouse.move(se.x, se.y); await page.mouse.down()
    const p = diag((304 - 110) / 240)
    await page.mouse.move(p.x, p.y)
    const it = await item(app, m)
    expect(bottom(it)).toBeCloseTo(300, 3)
    expect(it.scale).toBeCloseTo(190 / 240, 5)
    expect(align(await guides(app), 'y').some((g) => Math.abs(g.pos - 300) < 1e-3)).toBe(true)
    await page.mouse.up()
    expect(await guides(app)).toEqual([])
  })

  test('resize is one undo step and undo restores the original scale', async ({ app, page }) => {
    const { m } = await s1(app)
    await select(app, [m])
    const before = layoutOf((await app.state()).items)
    const se = (await getHandles(page)).resize.find((r) => r.id === 'se')!
    await mouseDrag(page, se, diag((404 + 80) / 320), { steps: 6 })
    expect((await item(app, m)).scale).toBeCloseTo(1.5, 5)
    await page.evaluate(() => window.__hands.undo())
    expect(layoutOf((await app.state()).items)).toEqual(before)
  })

  test('a group resize snaps the union’s moving edge; every item scales by the same factor', async ({ app }) => {
    const { m } = await s1(app)
    const m2 = await addAt(app, 'blue', { x: -20, y: 330 }) // x −140..100, y 170..490 ⇒ union x −140..240, y 110..490 (380 × 380)
    await select(app, [m, m2])
    const se = (await getHandles(app.page)).resize.find((r) => r.id === 'se')!
    expect(se.x).toBeCloseTo(240, 3); expect(se.y).toBeCloseTo(490, 3)
    const s = (404 + 140) / 380 // union right edge 4 px beyond N’s left… N’s centre line x = 400
    await mouseDrag(app.page, se, { x: -140 + 380 * s, y: 110 + 380 * s }, { steps: 1 })
    const a = await item(app, m), b = await item(app, m2)
    expect(Math.max(right(a), right(b)), 'union right edge on x = 400').toBeCloseTo(400, 3)
    expect(Math.min(a.aabb.x, b.aabb.x), 'opposite corner fixed').toBeCloseTo(-140, 3)
    expect(a.scale).toBeCloseTo((400 + 140) / 380, 4)
    expect(b.scale).toBeCloseTo((400 + 140) / 380, 4)
  })
})

test.describe('equal spacing', () => {
  test.beforeEach(async ({ app }) => { await app.open({ snap: true }) })

  /** A red (0..320) and B green (800..1120), y 280..520 ⇒ lines y 280/400/520. M purple 300×300 ⇒ y lines (top = 300) 300/450/600. */
  async function between(app: App) {
    await addAt(app, 'red', { x: 160, y: 400 })
    await addAt(app, 'green', { x: 960, y: 400 })
    const m = await addAt(app, 'purple', { x: 640, y: 250 })
    return m
  }

  test('between: the box is centred between its two neighbours (gaps 90 / 90) within 6 px; both gaps are guided', async ({ app }) => {
    const m = await between(app)
    const g = await grab(app, m)
    await g.to({ x: 414, y: 300 }) // gap A↔M 94, M↔B 86 ⇒ equal at x = 410
    const it = await item(app, m)
    expect(it.aabb.x).toBeCloseTo(410, 3)
    expect(it.aabb.y, 'y raw').toBeCloseTo(300, 2)
    const sp = spacing(await guides(app))
    expect(sp.every((x) => x.axis === 'x')).toBe(true)
    const has = (from: number, to: number) => sp.some((x) => Math.abs(x.from - from) < 0.01 && Math.abs(x.to - to) < 0.01)
    expect(has(320, 410), 'gap A↔M').toBe(true)
    expect(has(710, 800), 'gap M↔B').toBe(true)
    expect(sp, 'exactly two spacing entries').toHaveLength(2)
    for (const x of sp) expect(x.pos, 'pos = lo + 0.7·(hi − lo) of the y-overlap (300..520)').toBeCloseTo(300 + 0.7 * 220, 3)
    await g.up()
    expect(await guides(app)).toEqual([])
    expect((await item(app, m)).aabb.x).toBeCloseTo(410, 3)
  })

  test('between: 8 px away from equal does not snap', async ({ app }) => {
    const m = await between(app)
    const g = await grab(app, m)
    await g.to({ x: 418, y: 300 })
    expect((await item(app, m)).aabb.x).toBeCloseTo(418, 2)
    expect(spacing(await guides(app))).toEqual([])
    await g.up()
  })

  test('snap.spacing = false disables it', async ({ app }) => {
    await snapTuning(app, { spacing: false })
    const m = await between(app)
    const g = await grab(app, m)
    await g.to({ x: 414, y: 300 })
    expect((await item(app, m)).aabb.x).toBeCloseTo(414, 2)
    expect(spacing(await guides(app))).toEqual([])
    await g.up()
  })

  test('continue a gap to the right: M goes gap(A′, A) = 80 to the right of A', async ({ app }) => {
    await addAt(app, 'red', { x: 160, y: 400 }) // A′ 0..320
    await addAt(app, 'green', { x: 560, y: 400 }) // A 400..720
    const m = await addAt(app, 'purple', { x: 900, y: 250 }) // 300 wide
    const g = await grab(app, m)
    await g.to({ x: 804, y: 300 })
    expect((await item(app, m)).aabb.x).toBeCloseTo(800, 3)
    const sp = spacing(await guides(app))
    const has = (from: number, to: number) => sp.some((x) => x.axis === 'x' && Math.abs(x.from - from) < 0.01 && Math.abs(x.to - to) < 0.01)
    expect(has(320, 400), 'existing gap').toBe(true)
    expect(has(720, 800), 'new gap').toBe(true)
    expect(sp).toHaveLength(2)
    expect(sp.find((x) => x.from === 320 || Math.abs(x.from - 320) < 0.01)!.pos, 'A′↔A overlap 280..520').toBeCloseTo(280 + 0.7 * 240, 3)
    expect(sp.find((x) => Math.abs(x.from - 720) < 0.01)!.pos, 'A↔M overlap 300..520').toBeCloseTo(300 + 0.7 * 220, 3)
    await g.up()
  })

  test('continue a gap to the left: M goes gap(B, B′) = 80 to the left of B', async ({ app }) => {
    await addAt(app, 'red', { x: 640, y: 400 }) // B 480..800
    await addAt(app, 'green', { x: 1040, y: 400 }) // B′ 880..1200
    const m = await addAt(app, 'purple', { x: 240, y: 250 })
    const g = await grab(app, m)
    await g.to({ x: 96, y: 300 }) // right edge 396 ⇒ 4 px from B.left − 80 = 400
    expect((await item(app, m)).aabb.x).toBeCloseTo(100, 3)
    const sp = spacing(await guides(app))
    const has = (from: number, to: number) => sp.some((x) => x.axis === 'x' && Math.abs(x.from - from) < 0.01 && Math.abs(x.to - to) < 0.01)
    expect(has(400, 480), 'new gap').toBe(true)
    expect(has(800, 880), 'existing gap').toBe(true)
    expect(sp).toHaveLength(2)
    expect(sp.find((x) => Math.abs(x.from - 400) < 0.01)!.pos).toBeCloseTo(300 + 0.7 * 220, 3)
    expect(sp.find((x) => Math.abs(x.from - 800) < 0.01)!.pos).toBeCloseTo(280 + 0.7 * 240, 3)
    await g.up()
  })

  test('spacing along y: M is centred vertically between a neighbour above and below', async ({ app }) => {
    await addAt(app, 'red', { x: 640, y: 120 }) // A 0..240 (y), x 480..800
    await addAt(app, 'green', { x: 640, y: 700 }) // B 580..820
    const m = await addAt(app, 'purple', { x: 200, y: 400 }) // 300 tall
    // centred: gaps (580 − 240 − 300) / 2 = 20 ⇒ top = 260; M x 520..820 overlaps the column (no x alignment within 20 px)
    const g = await grab(app, m)
    await g.to({ x: 520, y: 264 })
    expect((await item(app, m)).aabb.y).toBeCloseTo(260, 3)
    const sp = spacing(await guides(app))
    expect(sp).toHaveLength(2)
    expect(sp.every((x) => x.axis === 'y')).toBe(true)
    const hasY = (from: number, to: number) => sp.some((x) => Math.abs(x.from - from) < 0.01 && Math.abs(x.to - to) < 0.01)
    expect(hasY(240, 260)).toBe(true)
    expect(hasY(560, 580)).toBe(true)
    for (const x of sp) expect(x.pos, 'x-overlap 520..800').toBeCloseTo(520 + 0.7 * 280, 3)
    await g.up()
  })
})

test.describe('hand gestures snap with the 10 px hand threshold', () => {
  test.beforeEach(async ({ app }) => { await app.open({ snap: true }); await app.exactCursor() })
  const M0 = { x: 80, y: 230 }

  test('move: 8 px from the line snaps for a hand (10 px) — and the same 8 px does not for the mouse (6 px)', async ({ app }) => {
    const { m } = await s1(app)
    const h = app.hands
    const depth = await historyDepth(app.page)
    await h.pinchDrag(M0, { x: M0.x + 288, y: M0.y }, { ms: 0, release: false }) // raw left = −80 + 288 = 208
    await h.idle(100)
    expect((await app.state()).gestureMode).toBe('move')
    expect((await item(app, m)).aabb.x, 'hand: snapped').toBeCloseTo(200, 3)
    expect(align(await guides(app), 'x').some((x) => Math.abs(x.pos - 200) < 1e-3)).toBe(true)
    await h.release()
    expect(await guides(app), 'guides gone after release').toEqual([])
    expect((await item(app, m)).aabb.x).toBeCloseTo(200, 3)
    expect(await historyDepth(app.page)).toBe(depth + 1)
  })

  test('mouse contrast: the same 8 px stays raw', async ({ app }) => {
    const { m } = await s1(app)
    const g = await grab(app, m)
    await g.to({ x: 208 })
    expect((await item(app, m)).aabb.x).toBeCloseTo(208, 2)
    await g.up()
  })

  test('move: 12 px from the line does not snap', async ({ app }) => {
    const { m } = await s1(app)
    await app.hands.pinchDrag(M0, { x: M0.x + 268, y: M0.y }, { ms: 0, release: false }) // raw left 188
    await app.hands.idle(100)
    const it = await item(app, m)
    expect(it.aabb.x, 'raw (tolerance 0.5 px: hand drags are asserted to ±0.5 elsewhere in this suite)').toBeCloseTo(188, 0)
    expect(align(await guides(app), 'x')).toEqual([])
    await app.hands.release()
  })

  test('move: one undo step restores the pre-drag position', async ({ app, page }) => {
    const { m } = await s1(app)
    const before = layoutOf((await app.state()).items)
    await app.hands.pinchDrag(M0, { x: M0.x + 288, y: M0.y }, { ms: 0 })
    expect((await item(app, m)).aabb.x).toBeCloseTo(200, 3)
    await page.evaluate(() => window.__hands.undo())
    expect(layoutOf((await app.state()).items)).toEqual(before)
  })

  test('twoHandItems: translating two pinched hands snaps the item (8 px ⇒ snapped, 12 px ⇒ raw)', async ({ app }) => {
    const { m } = await s1(app)
    const h = app.hands
    await h.twoHand({ center: [M0, { x: M0.x + 288, y: M0.y }], spread: [100, 100], ms: 0, release: false })
    expect((await app.state()).gestureMode).toBe('twoHandItems')
    let it = await item(app, m)
    expect(it.aabb.x, 'snapped').toBeCloseTo(200, 3)
    expect(it.scale).toBeCloseTo(1, 6)
    expect(it.rotation).toBeCloseTo(0, 6)
    expect(align(await guides(app), 'x')).not.toEqual([])
    h.set('Left', { pose: 'open' }); h.set('Right', { pose: 'open' })
    await h.play(h.hold(200))
    expect(await guides(app)).toEqual([])
    await app.page.evaluate(() => window.__hands.undo())
    const h2 = app.newDriver()
    await h2.twoHand({ center: [M0, { x: M0.x + 268, y: M0.y }], spread: [100, 100], ms: 0, release: false })
    it = await item(app, m)
    expect(it.aabb.x, '12 px: raw').toBeCloseTo(188, 0)
    expect(align(await guides(app), 'x')).toEqual([])
    h2.set('Left', { pose: 'open' }); h2.set('Right', { pose: 'open' })
    await h2.play(h2.hold(200))
  })

  test('the ⌘/Ctrl key held on the keyboard suspends hand snapping', async ({ app, page }) => {
    const { m } = await s1(app)
    await page.keyboard.down('Control')
    await app.hands.pinchDrag(M0, { x: M0.x + 288, y: M0.y }, { ms: 0, release: false })
    await app.hands.idle(100)
    expect((await item(app, m)).aabb.x, 'suspended: raw').toBeCloseTo(208, 0)
    expect(await guides(app)).toEqual([])
    await page.keyboard.up('Control')
    await app.hands.idle(100)
    expect((await item(app, m)).aabb.x, 'snaps again on the next frame').toBeCloseTo(200, 3)
    await app.hands.release()
  })

  test('with snapping off a hand drag lands on the raw position', async ({ app }) => {
    await snapTuning(app, { enabled: false })
    const { m } = await s1(app)
    await app.hands.pinchDrag(M0, { x: M0.x + 288, y: M0.y }, { ms: 0 })
    expect((await item(app, m)).aabb.x).toBeCloseTo(208, 0)
    expect(await guides(app)).toEqual([])
  })
})

test.describe('toggling and persistence', () => {
  test('⇧S toggles snapping with an info toast (“Snapping off” / “Snapping on”)', async ({ app, page }) => {
    await app.open({ snap: 'default' })
    const enabled = () => page.evaluate(() => window.__hands.getTuning().snap.enabled)
    expect(await enabled()).toBe(true)
    await page.keyboard.press('Shift+S')
    await expect.poll(enabled).toBe(false)
    await expect(page.getByTestId('toast-snap-toggle').filter({ hasText: /Snapping off/i })).toBeVisible()
    await page.keyboard.press('Shift+S')
    await expect.poll(enabled).toBe(true)
    await expect(page.getByTestId('toast-snap-toggle').filter({ hasText: /Snapping on/i })).toBeVisible()
  })

  test('the command palette entry cmd-snap toggles it, shows the toast, and the choice persists across reload', async ({ app, page }) => {
    await app.open({ snap: 'default' })
    const enabled = () => page.evaluate(() => window.__hands.getTuning().snap.enabled)
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByTestId('command-input').fill('snap')
    await expect(page.getByTestId('cmd-snap')).toBeVisible()
    await page.getByTestId('cmd-snap').click()
    await expect.poll(enabled).toBe(false)
    await expect(page.getByTestId('toast-snap-toggle').filter({ hasText: /Snapping off/i })).toBeVisible()
    await app.reload()
    expect(await enabled(), 'persisted').toBe(false)
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByTestId('command-input').fill('snap')
    await page.getByTestId('cmd-snap').click()
    await expect.poll(enabled).toBe(true)
    await app.reload()
    expect(await enabled()).toBe(true)
  })

  test('Settings → Display: setting-snap reflects and drives the toggle', async ({ app, page }) => {
    await app.open({ snap: 'default' })
    const enabled = () => page.evaluate(() => window.__hands.getTuning().snap.enabled)
    await page.keyboard.press('ControlOrMeta+,')
    await page.getByTestId('settings-tab-display').click()
    const sw = page.getByTestId('setting-snap')
    await expect(sw).toBeVisible()
    await expect(sw).toHaveAttribute('aria-checked', 'true')
    await sw.click()
    await expect.poll(enabled).toBe(false)
    await expect(sw).toHaveAttribute('aria-checked', 'false')
    await sw.click()
    await expect.poll(enabled).toBe(true)
  })

  test('listActions has snap (⇧S, group Layout)', async ({ app, page }) => {
    await app.open({ snap: 'default' })
    const a = (await page.evaluate(() => window.__hands.listActions())).find((x) => x.id === 'snap')
    expect(a).toMatchObject({ keys: ['⇧', 'S'], group: 'Layout' })
  })

  test('runAction(snap) toggles', async ({ app, page }) => {
    await app.open({ snap: 'default' })
    await page.evaluate(() => window.__hands.runAction('snap'))
    expect(await page.evaluate(() => window.__hands.getTuning().snap.enabled)).toBe(false)
  })

  test('tuning clamps: thresholdPx 2–24, handThresholdPx 2–32', async ({ app, page }) => {
    await app.open({ snap: 'default' })
    const set = async (snap: Record<string, number>) => { await snapTuning(app, snap); return (await page.evaluate(() => window.__hands.getTuning())).snap }
    expect((await set({ thresholdPx: 0 })).thresholdPx).toBe(2)
    expect((await set({ thresholdPx: 99 })).thresholdPx).toBe(24)
    expect((await set({ handThresholdPx: 0 })).handThresholdPx).toBe(2)
    expect((await set({ handThresholdPx: 99 })).handThresholdPx).toBe(32)
  })

  test('with snapping disabled a drag lands exactly on the raw position (no guides, even 1 px from a line)', async ({ app }) => {
    await app.open({ snap: false })
    const { m } = await s1(app)
    const g = await grab(app, m)
    await g.to({ x: 201, y: 151 })
    const it = await item(app, m)
    expect(it.aabb.x).toBeCloseTo(201, 4)
    expect(it.aabb.y).toBeCloseTo(151, 4)
    expect(await guides(app)).toEqual([])
    await g.up()
    expect((await item(app, m)).aabb.x).toBeCloseTo(201, 4)
  })

  test('with snapping disabled, resize is raw as well', async ({ app }) => {
    await app.open({ snap: false })
    const { m } = await s1(app)
    await select(app, [m])
    const se = (await getHandles(app.page)).resize.find((r) => r.id === 'se')!
    await mouseDrag(app.page, se, { x: -80 + 320 * 1.5125, y: 110 + 240 * 1.5125 }, { steps: 1 })
    expect((await item(app, m)).scale).toBeCloseTo(1.5125, 2)
  })
})
