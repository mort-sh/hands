import { test, expect } from '../lib/fixtures'
import { mouseDrag, wheelAt } from '../lib/input'
import { addAt, byId, dist, layoutNoId, layoutOf, screenCentre, seedThree } from '../lib/scene'
import { dispatchWheel, expectCameraNear, expectItemNear, expectWorldPointFixed, getHandles, getState, historyDepth, screenToWorld } from '../lib/state'
import { TID } from '../lib/testids'
import type { App } from '../lib/fixtures'

const select = (app: App, ids: string[]) => app.page.evaluate((ids) => window.__hands.select(ids), ids)
const sel = async (app: App) => (await app.state()).selection
const zOrder = async (app: App) => (await app.state()).items.map((i) => i.id)
const zs = async (app: App) => (await app.state()).items.map((i) => i.z)
const centreOf = async (app: App, id: string) => screenCentre(byId((await app.state()).items, id))
const camera = async (app: App) => (await app.state()).camera

// Wheel factors, TEST_API §8: notch exp(−Δy·0.0025), ctrl/pinch exp(−Δy·0.01). Applied immediately.
const NOTCH = (dy: number) => Math.exp(-dy * 0.0025)
const PINCH = (dy: number) => Math.exp(-dy * 0.01)

test.describe('camera: wheel zoom & trackpad scroll', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  test('mouse-wheel notch zooms by exp(−Δy·0.0025) about the pointer, immediately', async ({ app }) => {
    const p = { x: 400, y: 300 }
    const w0 = await screenToWorld(app.page, p)
    await wheelAt(app.page, p, -300)
    await expectCameraNear(app.page, { zoom: NOTCH(-300) }, { zoom: 0.002 })
    await expectWorldPointFixed(app.page, p, w0, 0.5)
    await wheelAt(app.page, p, 600)
    await expectCameraNear(app.page, { zoom: NOTCH(-300) * NOTCH(600) }, { zoom: 0.002 })
    await expectWorldPointFixed(app.page, p, w0, 0.5)
  })

  test('ctrl+wheel (trackpad pinch) zooms by exp(−Δy·0.01) about the pointer', async ({ app }) => {
    const p = { x: 900, y: 500 }
    const w0 = await screenToWorld(app.page, p)
    await wheelAt(app.page, p, -100, { ctrl: true })
    await expectCameraNear(app.page, { zoom: PINCH(-100) }, { zoom: 0.002 })
    await expectWorldPointFixed(app.page, p, w0, 0.5)
  })

  test('meta+wheel zooms like ctrl+wheel', async ({ app }) => {
    await dispatchWheel(app.page, { x: 700, y: 500 }, { deltaY: -50, metaKey: true })
    await expectCameraNear(app.page, { zoom: PINCH(-50) }, { zoom: 0.002 })
  })

  test('two-finger trackpad scroll (deltaX ≠ 0) pans by (Δx, Δy) screen px ÷ zoom', async ({ app }) => {
    await app.page.evaluate(() => window.__hands.setCamera({ x: 10, y: 20, zoom: 2 }))
    await wheelAt(app.page, { x: 300, y: 300 }, 24, { deltaX: 30 })
    await expectCameraNear(app.page, { x: 10 + 30 / 2, y: 20 + 24 / 2, zoom: 2 }, { pos: 0.01 })
  })

  test('small vertical-only scroll deltas (|Δy| < 40) pan instead of zooming', async ({ app }) => {
    await wheelAt(app.page, { x: 300, y: 300 }, 20)
    await expectCameraNear(app.page, { x: 0, y: 20, zoom: 1 }, { pos: 0.01 })
  })

  test('notch detection boundary: |Δy| = 40 with Δx = 0 zooms, 39 pans', async ({ app }) => {
    await dispatchWheel(app.page, { x: 300, y: 300 }, { deltaY: -40 })
    await expectCameraNear(app.page, { zoom: NOTCH(-40) }, { zoom: 0.002 })
    await app.resetCamera()
    await dispatchWheel(app.page, { x: 300, y: 300 }, { deltaY: -39 })
    await expectCameraNear(app.page, { x: 0, y: -39, zoom: 1 }, { pos: 0.01 })
  })

  test('line-mode wheel (deltaMode ≠ 0) counts as a notch and zooms', async ({ app }) => {
    await dispatchWheel(app.page, { x: 300, y: 300 }, { deltaY: -3, deltaMode: 1 })
    expect((await camera(app)).zoom).toBeGreaterThan(1)
  })

  test('shift+wheel pans', async ({ app }) => {
    await dispatchWheel(app.page, { x: 300, y: 300 }, { deltaX: 100, deltaY: 0, shiftKey: true })
    await expectCameraNear(app.page, { x: 100, y: 0, zoom: 1 }, { pos: 0.01 })
  })

  test('zoom is clamped to [0.02, 32] and never degenerates', async ({ app }) => {
    const p = { x: 640, y: 200 }
    for (let i = 0; i < 40; i++) await wheelAt(app.page, p, 1000)
    let cam = await camera(app)
    expect(cam.zoom).toBeCloseTo(0.02, 10)
    for (let i = 0; i < 80; i++) await wheelAt(app.page, p, -1000)
    cam = await camera(app)
    expect(cam.zoom).toBeCloseTo(32, 10)
    for (const v of [cam.x, cam.y, cam.zoom]) expect(Number.isFinite(v)).toBe(true)
  })

  test('zoom indicator shows the zoom percentage; menu 100% resets', async ({ app }) => {
    await wheelAt(app.page, { x: 640, y: 200 }, -400)
    const cam = await camera(app)
    await expect(app.page.getByTestId(TID.zoomIndicator)).toHaveText(new RegExp(`^\\s*${Math.round(cam.zoom * 100)}\\s*%`))
    await app.page.getByTestId(TID.zoomIndicator).click()
    await app.page.getByTestId(TID.zoom100).click()
    await expectCameraNear(app.page, { zoom: 1 }, { zoom: 0.001 })
  })

  test('0 key and Ctrl/Cmd+0 return to 100%', async ({ app, page }) => {
    await wheelAt(page, { x: 640, y: 200 }, -400)
    await page.keyboard.press('0')
    await expectCameraNear(page, { zoom: 1 }, { zoom: 0.001 })
    await wheelAt(page, { x: 640, y: 200 }, 400)
    await page.keyboard.press('ControlOrMeta+0')
    await expectCameraNear(page, { zoom: 1 }, { zoom: 0.001 })
  })
})

test.describe('camera: drag pan', () => {
  test.beforeEach(async ({ app }) => { await app.open() })
  // Start points avoid the 448×133 px empty-state card at the viewport centre (see BUGS.md: card swallows pointer events).

  test('space+drag pans by the drag delta ÷ zoom (zoom 2)', async ({ app }) => {
    await app.page.evaluate(() => window.__hands.setCamera({ x: 100, y: 50, zoom: 2 }))
    await app.page.keyboard.down('Space')
    await mouseDrag(app.page, { x: 200, y: 200 }, { x: 320, y: 140 }, { dwellMs: 200 })
    await app.page.keyboard.up('Space')
    await expectCameraNear(app.page, { x: 100 - 120 / 2, y: 50 + 60 / 2, zoom: 2 }, { pos: 0.5 })
  })

  test('middle-button drag pans', async ({ app }) => {
    await mouseDrag(app.page, { x: 300, y: 200 }, { x: 220, y: 280 }, { button: 'middle', dwellMs: 200 })
    await expectCameraNear(app.page, { x: 80, y: -80, zoom: 1 }, { pos: 0.5 })
  })

  test('right-button drag pans and does not open a context menu', async ({ app }) => {
    await mouseDrag(app.page, { x: 300, y: 200 }, { x: 250, y: 260 }, { button: 'right', dwellMs: 200 })
    await expectCameraNear(app.page, { x: 50, y: -60, zoom: 1 }, { pos: 0.5 })
    await expect(app.page.locator('[role="menu"]')).toHaveCount(0)
  })

  test('space+drag on top of an item pans instead of moving it', async ({ app }) => {
    const id = await addAt(app, 'red', { x: 500, y: 400 })
    await app.page.keyboard.down('Space')
    await mouseDrag(app.page, { x: 500, y: 400 }, { x: 560, y: 440 }, { dwellMs: 200 })
    await app.page.keyboard.up('Space')
    await expectItemNear(app.page, id, { x: 500, y: 400 }, { pos: 0.01 })
    await expectCameraNear(app.page, { x: -60, y: -40 }, { pos: 0.5 })
  })

  test('empty board: dragging under the empty-state card still pans (card must not swallow pointer input)', async ({ app }) => {
    const card = (await app.page.getByTestId(TID.emptyState).boundingBox())!
    const at = { x: card.x + card.width / 2, y: card.y + card.height / 2 }
    await mouseDrag(app.page, at, { x: at.x - 60, y: at.y + 40 }, { button: 'middle', dwellMs: 200 })
    await expectCameraNear(app.page, { x: 60, y: -40 }, { pos: 0.5 })
  })

  test('a fast pan glides after release for a short time, then stops', async ({ app, page }) => {
    // The app derives the release velocity from the last pointer samples and zeroes it if the pointer was idle for > 80 ms before the
    // button went up (src/engine/camera.ts VelocityTracker.releaseVelocity). A harness stall between the last move and the release
    // (seen once in a loaded Firefox run) therefore legitimately yields no glide; the precondition "released within 60 ms of the last
    // move" is measured in-page and a drag that violates it is redone (the glide assertions themselves are never relaxed).
    let gap = Infinity
    for (let attempt = 0; attempt < 5 && gap > 60; attempt++) {
      await page.evaluate(() => window.__hands.setCamera({ x: 0, y: 0, zoom: 1 }))
      await page.evaluate(() => {
        const w = window as unknown as { __gap?: { move: number; up: number } }
        w.__gap = { move: 0, up: 0 }
        addEventListener('pointermove', (e) => { w.__gap!.move = e.timeStamp }, { capture: true })
        addEventListener('pointerup', (e) => { w.__gap!.up = e.timeStamp }, { capture: true, once: true })
      })
      await mouseDrag(page, { x: 300, y: 200 }, { x: 150, y: 200 }, { button: 'middle', steps: 4 })
      gap = await page.evaluate(() => { const g = (window as unknown as { __gap: { move: number; up: number } }).__gap; return g.up - g.move })
    }
    expect(gap, 'harness delivered the release within 60 ms of the last move').toBeLessThanOrEqual(60)
    const atRelease = await camera(app)
    await app.page.waitForTimeout(700)
    const settled1 = await camera(app)
    await app.page.waitForTimeout(300)
    const settled2 = await camera(app)
    expect(settled1.x, 'camera kept gliding in the drag direction').toBeGreaterThan(atRelease.x + 1)
    expect(settled2, 'glide ends within ~350 ms').toEqual(settled1)
  })

  test('with reduced motion a fast pan does not glide', async ({ app, page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await mouseDrag(page, { x: 300, y: 200 }, { x: 150, y: 200 }, { button: 'middle', steps: 4 })
    const atRelease = await camera(app)
    await page.waitForTimeout(600)
    expect(await camera(app)).toEqual(atRelease)
  })

  test('fit-all (F key and button) frames every item inside the viewport', async ({ app, page }) => {
    await seedThree(app)
    for (const trigger of ['key', 'button'] as const) {
      await page.evaluate(() => window.__hands.setCamera({ x: 5000, y: -3000, zoom: 0.1 }))
      if (trigger === 'key') await page.keyboard.press('f'); else await page.getByTestId(TID.fit).click()
      await expect.poll(async () => {
        const s = await app.state()
        return s.items.every((it) => it.screenAabb.x >= -1 && it.screenAabb.y >= -1 && it.screenAabb.x + it.screenAabb.width <= s.viewport.width + 1 && it.screenAabb.y + it.screenAabb.height <= s.viewport.height + 1)
      }, { message: `${trigger}: all items inside the viewport` }).toBe(true)
    }
  })

  test('fit-all on an empty board leaves a finite, valid camera', async ({ app }) => {
    await app.page.keyboard.press('f')
    await app.settle()
    const after = await camera(app)
    for (const v of [after.x, after.y, after.zoom]) expect(Number.isFinite(v)).toBe(true)
    expect(after.zoom).toBeGreaterThan(0)
  })

  test('Shift+F and the zoom menu zoom to the selection; double-click zooms to an item', async ({ app, page }) => {
    const ids = await seedThree(app)
    await select(app, [ids.a])
    await page.keyboard.press('Shift+F')
    await expect.poll(async () => byId((await app.state()).items, ids.a).screenAabb.width).toBeGreaterThan(500)
    await app.resetCamera()
    await page.mouse.dblclick(ids.pos.b.x, ids.pos.b.y)
    await expect.poll(async () => byId((await app.state()).items, ids.b).screenAabb.width).toBeGreaterThan(500)
  })
})

test.describe('selection', () => {
  let ids: Awaited<ReturnType<typeof seedThree>>
  let depth0 = 0
  test.beforeEach(async ({ app }) => { await app.open(); ids = await seedThree(app); depth0 = await historyDepth(app.page); await select(app, []) })

  test('click selects, click on empty canvas deselects, Escape clears', async ({ app, page }) => {
    await page.mouse.click(ids.pos.a.x, ids.pos.a.y)
    expect(await sel(app)).toEqual([ids.a])
    expect(byId((await app.state()).items, ids.a).selected).toBe(true)
    await expect(page.getByTestId(TID.selectionBar)).toBeVisible()
    await page.mouse.click(900, 500)
    expect(await sel(app)).toEqual([])
    await expect(page.getByTestId(TID.selectionBar)).toBeHidden()
    await page.mouse.click(ids.pos.b.x, ids.pos.b.y)
    await page.keyboard.press('Escape')
    expect(await sel(app)).toEqual([])
  })

  test('selecting records no undo step', async ({ app, page }) => {
    await page.mouse.click(ids.pos.a.x, ids.pos.a.y)
    await page.mouse.click(ids.pos.b.x, ids.pos.b.y)
    expect(await historyDepth(page)).toBe(depth0)
  })

  test('shift+click and ctrl/cmd+click toggle', async ({ app, page }) => {
    await page.mouse.click(ids.pos.a.x, ids.pos.a.y)
    await page.keyboard.down('Shift')
    await page.mouse.click(ids.pos.b.x, ids.pos.b.y)
    expect(new Set(await sel(app))).toEqual(new Set([ids.a, ids.b]))
    await page.mouse.click(ids.pos.a.x, ids.pos.a.y)
    await page.keyboard.up('Shift')
    expect(await sel(app)).toEqual([ids.b])
    await page.keyboard.down('ControlOrMeta')
    await page.mouse.click(ids.pos.c.x, ids.pos.c.y)
    await page.keyboard.up('ControlOrMeta')
    expect(new Set(await sel(app))).toEqual(new Set([ids.b, ids.c]))
  })

  test('plain click on another item replaces the selection', async ({ app, page }) => {
    await select(app, [ids.a, ids.b])
    await page.mouse.click(ids.pos.c.x, ids.pos.c.y)
    expect(await sel(app)).toEqual([ids.c])
  })

  test('marquee selects exactly the fully enclosed items and draws on empty canvas', async ({ app, page }) => {
    await mouseDrag(page, { x: 60, y: 60 }, { x: 860, y: 355 })
    expect(new Set(await sel(app))).toEqual(new Set([ids.a, ids.b]))
  })

  test('marquee does not select items it only partially covers', async ({ app, page }) => {
    // a spans x 100..420, y 110..350: this marquee cuts through it
    await mouseDrag(page, { x: 60, y: 60 }, { x: 300, y: 300 })
    expect(await sel(app)).toEqual([])
  })

  test('a plain marquee replaces the selection; shift+marquee adds to it', async ({ app, page }) => {
    await page.mouse.click(ids.pos.c.x, ids.pos.c.y)
    await mouseDrag(page, { x: 60, y: 60 }, { x: 860, y: 355 })
    expect(new Set(await sel(app))).toEqual(new Set([ids.a, ids.b]))
    await select(app, [ids.c])
    await mouseDrag(page, { x: 60, y: 60 }, { x: 860, y: 355 }, { modifiers: ['Shift'] })
    expect(new Set(await sel(app))).toEqual(new Set([ids.a, ids.b, ids.c]))
  })

  test('select all with Ctrl/Cmd+A', async ({ app, page }) => {
    await page.keyboard.press('ControlOrMeta+a')
    expect(new Set(await sel(app))).toEqual(new Set([ids.a, ids.b, ids.c]))
  })

  test('locked items are selectable but not moved by dragging', async ({ app, page }) => {
    await select(app, [ids.a])
    await page.keyboard.press('l')
    await select(app, [])
    await mouseDrag(page, ids.pos.a, { x: ids.pos.a.x + 80, y: ids.pos.a.y + 30 })
    expect(await sel(app)).toEqual([ids.a])
    await expectItemNear(page, ids.a, ids.pos.a, { pos: 0.01 })
  })
})

test.describe('transform handles (getHandles)', () => {
  let ids: Awaited<ReturnType<typeof seedThree>>
  test.beforeEach(async ({ app }) => { await app.open(); ids = await seedThree(app) })

  test('no selection ⇒ no handles; selection ⇒ 4 corners + rotate handle 28 px above the top edge', async ({ app, page }) => {
    await select(app, [])
    expect(await getHandles(page)).toEqual({ resize: [], rotate: null })
    await select(app, [ids.a])
    const h = await getHandles(page)
    const a = byId((await app.state()).items, ids.a).screenAabb
    expect(h.resize.map((r) => r.id)).toEqual(['nw', 'ne', 'se', 'sw'])
    const corner = (id: string) => h.resize.find((r) => r.id === id)!
    expect(corner('nw').x).toBeCloseTo(a.x, 4)
    expect(corner('nw').y).toBeCloseTo(a.y, 4)
    expect(corner('se').x).toBeCloseTo(a.x + a.width, 4)
    expect(corner('se').y).toBeCloseTo(a.y + a.height, 4)
    expect(h.rotate!.x).toBeCloseTo(a.x + a.width / 2, 4)
    expect(h.rotate!.y).toBeCloseTo(a.y - 28, 4)
  })

  test('multi-selection exposes the corners of the group AABB', async ({ app, page }) => {
    await select(app, [ids.a, ids.b])
    const s = await app.state()
    const [a, b] = [byId(s.items, ids.a).screenAabb, byId(s.items, ids.b).screenAabb]
    const h = await getHandles(page)
    expect(h.resize.find((r) => r.id === 'nw')!.x).toBeCloseTo(Math.min(a.x, b.x), 4)
    expect(h.resize.find((r) => r.id === 'nw')!.y).toBeCloseTo(Math.min(a.y, b.y), 4)
    expect(h.resize.find((r) => r.id === 'se')!.x).toBeCloseTo(Math.max(a.x + a.width, b.x + b.width), 4)
    expect(h.resize.find((r) => r.id === 'se')!.y).toBeCloseTo(Math.max(a.y + a.height, b.y + b.height), 4)
  })

  test('all-locked selection has no handles; a mixed selection still has them', async ({ app, page }) => {
    await select(app, [ids.a])
    await page.keyboard.press('l')
    expect(await getHandles(page)).toEqual({ resize: [], rotate: null })
    await select(app, [ids.a, ids.b])
    expect((await getHandles(page)).resize).toHaveLength(4)
  })

  test('corner drag scales aspect-locked about the opposite corner; one undo step', async ({ app, page }) => {
    await select(app, [ids.a])
    const before = byId((await app.state()).items, ids.a)
    const depth = await historyDepth(page)
    await select(app, [ids.a])
    const se = (await getHandles(page)).resize.find((r) => r.id === 'se')!
    await mouseDrag(page, se, { x: se.x + 100, y: se.y + 75 })
    const after = byId((await app.state()).items, ids.a)
    expect(after.scale).toBeGreaterThan(before.scale * 1.1)
    expect(after.screenAabb.x).toBeCloseTo(before.screenAabb.x, 1) // opposite (nw) corner fixed
    expect(after.screenAabb.y).toBeCloseTo(before.screenAabb.y, 1)
    expect(after.screenAabb.width / after.screenAabb.height).toBeCloseTo(before.screenAabb.width / before.screenAabb.height, 5)
    expect(after.rotation).toBeCloseTo(0, 6)
    expect(await historyDepth(page)).toBe(depth + 1)
    await select(app, [ids.a])
    await page.keyboard.press('ControlOrMeta+z')
    await expectItemNear(page, ids.a, { scale: before.scale, x: before.x, y: before.y }, { pos: 0.01, rel: 1e-6 })
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await expectItemNear(page, ids.a, { scale: after.scale }, { rel: 1e-6 })
  })

  test('handle hit radius is 8 px: 7 px away grabs it, 14 px away starts a marquee instead', async ({ app, page }) => {
    await select(app, [ids.a])
    const before = byId((await app.state()).items, ids.a)
    const se = (await getHandles(page)).resize.find((r) => r.id === 'se')!
    await mouseDrag(page, { x: se.x + 5, y: se.y + 5 }, { x: se.x + 105, y: se.y + 105 }) // |Δ| ≈ 7.07 px
    expect(byId((await app.state()).items, ids.a).scale).toBeGreaterThan(before.scale * 1.05)
    await page.keyboard.press('ControlOrMeta+z')
    await select(app, [ids.a])
    const se2 = (await getHandles(page)).resize.find((r) => r.id === 'se')!
    await mouseDrag(page, { x: se2.x + 10, y: se2.y + 10 }, { x: se2.x + 110, y: se2.y + 110 }) // |Δ| ≈ 14.1 px
    expect(byId((await app.state()).items, ids.a).scale).toBeCloseTo(before.scale, 8)
  })

  test('group corner drag scales every selected item about the opposite group corner', async ({ app, page }) => {
    await select(app, [ids.a, ids.b])
    const s0 = await app.state()
    const handles = await getHandles(page)
    const se = handles.resize.find((r) => r.id === 'se')!
    const nw = handles.resize.find((r) => r.id === 'nw')!
    await mouseDrag(page, se, { x: se.x + 80, y: se.y + 40 })
    const s1 = await app.state()
    const k = byId(s1.items, ids.a).scale / byId(s0.items, ids.a).scale
    expect(k).toBeGreaterThan(1.05)
    expect(byId(s1.items, ids.b).scale / byId(s0.items, ids.b).scale).toBeCloseTo(k, 6)
    const nw1 = (await getHandles(page)).resize.find((r) => r.id === 'nw')!
    expect(nw1.x).toBeCloseTo(nw.x, 1)
    expect(nw1.y).toBeCloseTo(nw.y, 1)
  })

  test('rotate handle rotates about the box centre (angle follows the pointer), handle follows; undo restores', async ({ app, page }) => {
    await select(app, [ids.a])
    const it0 = byId((await app.state()).items, ids.a)
    const c = screenCentre(it0)
    const h0 = (await getHandles(page)).rotate!
    const R = dist(h0, c)
    const th = Math.PI / 4
    await mouseDrag(page, h0, { x: c.x + R * Math.sin(th), y: c.y - R * Math.cos(th) }, { steps: 20 })
    const it1 = byId((await app.state()).items, ids.a)
    expect(it1.rotation).toBeCloseTo(th, 2)
    expect(dist(screenCentre(it1), c), 'rotation is about the centre').toBeLessThan(0.5)
    const h1 = (await getHandles(page)).rotate!
    expect(dist(h1, c)).toBeCloseTo(R, 3)
    // pointer coordinates reach the page as integers in some engines (Firefox), so allow ≤ 1 px of quantisation
    expect(Math.abs(h1.x - (c.x + R * Math.sin(th)))).toBeLessThan(1)
    expect(Math.abs(h1.y - (c.y - R * Math.cos(th)))).toBeLessThan(1)
    await page.keyboard.press('ControlOrMeta+z')
    await expectItemNear(page, ids.a, { rotation: 0 }, { rot: 0.01 })
  })

  test('shift while rotating snaps to 15° steps', async ({ app, page }) => {
    await select(app, [ids.a])
    const c = screenCentre(byId((await app.state()).items, ids.a))
    const h0 = (await getHandles(page)).rotate!
    const R = dist(h0, c)
    const th = (37 * Math.PI) / 180
    await mouseDrag(page, h0, { x: c.x + R * Math.sin(th), y: c.y - R * Math.cos(th) }, { steps: 20, modifiers: ['Shift'] })
    const deg = (byId((await app.state()).items, ids.a).rotation * 180) / Math.PI
    expect(Math.abs(deg - 15 * Math.round(deg / 15))).toBeLessThan(0.01)
    expect(Math.round(deg)).toBe(30) // 37° is nearer 30° than 45°
  })
})

test.describe('editing: move / delete / duplicate / z-order (+undo/redo)', () => {
  let ids: Awaited<ReturnType<typeof seedThree>>
  let depth0 = 0
  test.beforeEach(async ({ app }) => { await app.open(); ids = await seedThree(app); depth0 = await historyDepth(app.page); await select(app, []) })

  test('drag moves an item by the screen delta ÷ zoom, selects it, one undo step', async ({ app, page }) => {
    await mouseDrag(page, ids.pos.a, { x: ids.pos.a.x + 140, y: ids.pos.a.y + 70 })
    await expectItemNear(page, ids.a, { x: ids.pos.a.x + 140, y: ids.pos.a.y + 70 }, { pos: 0.01 })
    expect(await sel(app)).toEqual([ids.a])
    expect(await historyDepth(page)).toBe(depth0 + 1)
    await select(app, [])
    await page.keyboard.press('ControlOrMeta+z')
    await expectItemNear(page, ids.a, ids.pos.a, { pos: 0.01 })
    await page.keyboard.press('ControlOrMeta+Shift+z')
    await expectItemNear(page, ids.a, { x: ids.pos.a.x + 140, y: ids.pos.a.y + 70 }, { pos: 0.01 })
  })

  test('drag at zoom 2 moves by delta/2 in world space', async ({ app, page }) => {
    await page.evaluate(() => window.__hands.setCamera({ x: 0, y: 0, zoom: 2 }))
    await app.settle()
    const c = await centreOf(app, ids.a)
    await mouseDrag(page, c, { x: c.x + 100, y: c.y + 60 })
    await expectItemNear(page, ids.a, { x: ids.pos.a.x + 50, y: ids.pos.a.y + 30 }, { pos: 0.01 })
  })

  test('drags of ≤ 3 px are clicks (no move, no history); beyond that the item moves', async ({ app, page }) => {
    await mouseDrag(page, ids.pos.a, { x: ids.pos.a.x + 2, y: ids.pos.a.y + 1 }, { steps: 2 })
    await expectItemNear(page, ids.a, ids.pos.a, { pos: 0.001 })
    expect(await historyDepth(page)).toBe(depth0)
    await select(app, [])
    await mouseDrag(page, ids.pos.a, { x: ids.pos.a.x + 10, y: ids.pos.a.y }, { steps: 5 })
    await expectItemNear(page, ids.a, { x: ids.pos.a.x + 10, y: ids.pos.a.y }, { pos: 0.01 })
  })

  test('dragging a multi-selection moves every selected item (one undo step)', async ({ app, page }) => {
    await select(app, [ids.a, ids.b])
    await mouseDrag(page, ids.pos.a, { x: ids.pos.a.x + 30, y: ids.pos.a.y + 90 })
    await expectItemNear(page, ids.a, { x: ids.pos.a.x + 30, y: ids.pos.a.y + 90 }, { pos: 0.01 })
    await expectItemNear(page, ids.b, { x: ids.pos.b.x + 30, y: ids.pos.b.y + 90 }, { pos: 0.01 })
    await expectItemNear(page, ids.c, ids.pos.c, { pos: 0.001 })
    expect(await historyDepth(page)).toBe(depth0 + 1)
  })

  test('a click without a drag creates no undo step and does not move the item', async ({ app, page }) => {
    await page.mouse.click(ids.pos.a.x, ids.pos.a.y)
    await expectItemNear(page, ids.a, ids.pos.a, { pos: 0.001 })
    expect(await historyDepth(page)).toBe(depth0)
  })

  test('arrow keys nudge the selection by 1 screen px (Shift: 10) ÷ zoom', async ({ app, page }) => {
    await select(app, [ids.a])
    await page.keyboard.press('ArrowRight')
    await expectItemNear(page, ids.a, { x: ids.pos.a.x + 1, y: ids.pos.a.y }, { pos: 1e-6 })
    await page.keyboard.press('Shift+ArrowDown')
    await expectItemNear(page, ids.a, { x: ids.pos.a.x + 1, y: ids.pos.a.y + 10 }, { pos: 1e-6 })
    await page.evaluate(() => window.__hands.setCamera({ zoom: 2 }))
    await page.keyboard.press('ArrowLeft')
    await expectItemNear(page, ids.a, { x: ids.pos.a.x + 0.5, y: ids.pos.a.y + 10 }, { pos: 1e-6 })
  })

  test('locked items cannot be moved or deleted; unlocking restores both', async ({ app, page }) => {
    await select(app, [ids.a])
    await page.keyboard.press('l')
    expect(byId((await app.state()).items, ids.a).locked).toBe(true)
    await mouseDrag(page, ids.pos.a, { x: ids.pos.a.x + 80, y: ids.pos.a.y })
    await expectItemNear(page, ids.a, ids.pos.a, { pos: 0.001 })
    await page.keyboard.press('Delete')
    expect((await app.state()).items.some((i) => i.id === ids.a)).toBe(true)
    await select(app, [ids.a])
    await page.keyboard.press('l')
    await mouseDrag(page, ids.pos.a, { x: ids.pos.a.x + 80, y: ids.pos.a.y })
    await expectItemNear(page, ids.a, { x: ids.pos.a.x + 80, y: ids.pos.a.y }, { pos: 0.01 })
  })

  test('Delete and Backspace remove the selection; undo restores, redo removes again', async ({ app, page }) => {
    for (const key of ['Delete', 'Backspace']) {
      await app.open()
      const s = await seedThree(app)
      await select(app, [s.b])
      await page.keyboard.press(key)
      expect((await zOrder(app)).includes(s.b), key).toBe(false)
      await page.keyboard.press('ControlOrMeta+z')
      expect((await zOrder(app)).includes(s.b), `${key} undo`).toBe(true)
      await expectItemNear(page, s.b, s.pos.b, { pos: 0.001 })
      await page.keyboard.press('ControlOrMeta+Shift+z')
      expect((await zOrder(app)).includes(s.b), `${key} redo`).toBe(false)
    }
  })

  test('delete via the selection bar button', async ({ app, page }) => {
    await select(app, [ids.c])
    await page.getByTestId(TID.delete).click()
    expect((await app.state()).items).toHaveLength(2)
    expect(await sel(app)).toEqual([])
  })

  test('duplicate (Ctrl/Cmd+D and button) adds a copy without disturbing the original; undo removes it', async ({ app, page }) => {
    await select(app, [ids.a])
    const orig = layoutOf((await app.state()).items)
    await page.keyboard.press('ControlOrMeta+d')
    let s = await app.state()
    expect(s.items).toHaveLength(4)
    expect(layoutOf(s.items.filter((i) => orig.some((o) => o.id === i.id))).map((i) => ({ ...i, z: 0 }))).toEqual(orig.map((i) => ({ ...i, z: 0 })))
    const copy = s.items.find((i) => !orig.some((o) => o.id === i.id))!
    expect(copy.width).toBe(byId(s.items, ids.a).width)
    await page.keyboard.press('ControlOrMeta+z')
    expect((await app.state()).items).toHaveLength(3)
    await select(app, [ids.b])
    await page.getByTestId(TID.duplicate).click()
    s = await app.state()
    expect(s.items).toHaveLength(4)
  })

  test('z-order hotkeys and buttons keep z contiguous and reorder correctly', async ({ app, page }) => {
    await app.clear()
    const a = await addAt(app, 'red', { x: 400, y: 300 })
    const b = await addAt(app, 'green', { x: 440, y: 330 })
    const c = await addAt(app, 'blue', { x: 480, y: 360 })
    expect(await zOrder(app)).toEqual([a, b, c])
    // ⇧] / ⇧[ produce keys '}' / '{' on a US layout
    await select(app, [a]); await page.keyboard.press('}')
    expect(await zOrder(app)).toEqual([b, c, a])
    await select(app, [a]); await page.keyboard.press('{')
    expect(await zOrder(app)).toEqual([a, b, c])
    await select(app, [a]); await page.keyboard.press(']')
    expect(await zOrder(app)).toEqual([b, a, c])
    await select(app, [c]); await page.keyboard.press('[')
    expect(await zOrder(app)).toEqual([b, c, a])
    await select(app, [b]); await page.getByTestId(TID.bringFront).click()
    expect(await zOrder(app)).toEqual([c, a, b])
    await select(app, [b]); await page.getByTestId(TID.sendBack).click()
    expect(await zOrder(app)).toEqual([b, c, a])
    expect(await zs(app)).toEqual([0, 1, 2])
    await page.keyboard.press('ControlOrMeta+z')
    expect(await zOrder(app)).toEqual([c, a, b])
    await page.keyboard.press('ControlOrMeta+z')
    expect(await zOrder(app)).toEqual([b, c, a])
  })

  test('clicking overlapping items selects the top-most', async ({ app, page }) => {
    await app.clear()
    const a = await addAt(app, 'red', { x: 400, y: 300 })
    const b = await addAt(app, 'green', { x: 440, y: 330 })
    await page.mouse.click(420, 315)
    expect(await sel(app)).toEqual([b])
    await select(app, [a]); await page.keyboard.press('}')
    await page.mouse.click(420, 315)
    expect(await sel(app)).toEqual([a])
  })

  test('flip H / V toggle and undo', async ({ app, page }) => {
    await select(app, [ids.a])
    await page.keyboard.press('h')
    expect(byId((await app.state()).items, ids.a).flipX).toBe(true)
    await page.keyboard.press('v')
    expect(byId((await app.state()).items, ids.a).flipY).toBe(true)
    await page.keyboard.press('ControlOrMeta+z')
    await page.keyboard.press('ControlOrMeta+z')
    const it = byId((await app.state()).items, ids.a)
    expect([it.flipX, it.flipY]).toEqual([false, false])
  })

  test('undo/redo walk a mixed edit history exactly, via keys and toolbar buttons', async ({ app, page }) => {
    const snaps: Array<ReturnType<typeof layoutNoId>> = []
    const snap = async () => snaps.push(layoutNoId((await app.state()).items))
    await snap() // 0: seeded
    await mouseDrag(page, ids.pos.a, { x: 300, y: 330 }); await snap() // move
    await select(app, [ids.b]); await page.keyboard.press('h'); await snap() // flip
    await select(app, [ids.a]); await page.keyboard.press('}'); await snap() // z (a is not yet front-most)
    await select(app, [ids.b]); await page.keyboard.press('ControlOrMeta+d'); await snap() // duplicate
    await select(app, [ids.c]); await page.keyboard.press('Delete'); await snap() // delete

    const undoBtn = page.getByTestId(TID.undo), redoBtn = page.getByTestId(TID.redo)
    for (let i = snaps.length - 2; i >= 0; i--) {
      await expect(undoBtn).toBeEnabled()
      await undoBtn.click()
      expect(layoutNoId((await app.state()).items), `undo → snapshot ${i}`).toEqual(snaps[i])
    }
    for (let i = 1; i < snaps.length; i++) {
      await expect(redoBtn).toBeEnabled()
      await redoBtn.click()
      expect(layoutNoId((await app.state()).items), `redo → snapshot ${i}`).toEqual(snaps[i])
    }
    await expect(redoBtn).toBeDisabled()
    await page.keyboard.press('ControlOrMeta+z')
    await page.keyboard.press('Control+y') // alternative redo binding
    expect(layoutNoId((await app.state()).items)).toEqual(snaps[snaps.length - 1])
  })

  test('a new edit after undo clears the redo stack', async ({ app, page }) => {
    await mouseDrag(page, ids.pos.a, { x: 300, y: 330 })
    await page.keyboard.press('ControlOrMeta+z')
    await expect(page.getByTestId(TID.redo)).toBeEnabled()
    await mouseDrag(page, ids.pos.b, { x: 700, y: 330 })
    await expect(page.getByTestId(TID.redo)).toBeDisabled()
  })
})

test.describe('hotkeys are ignored while typing', () => {
  test('keys typed into the URL input never reach the board', async ({ app, page }) => {
    await app.open()
    const ids = await seedThree(app)
    await select(app, [ids.a])
    await page.getByTestId(TID.add).click()
    await page.getByTestId(TID.addUrl).click()
    const input = page.getByTestId(TID.urlInput)
    await expect(input).toBeVisible()
    await input.focus()
    const before = await app.state()
    await page.keyboard.type('fhvlgpc0][')
    await expect(input).toHaveValue('fhvlgpc0][')
    await page.keyboard.press('ControlOrMeta+a')       // selects the input text, not all items
    await page.keyboard.press('Backspace')             // deletes text, not the item
    await expect(input).toHaveValue('')
    await page.keyboard.press('Delete')
    await page.keyboard.press('ControlOrMeta+d')       // must not duplicate
    const after = await app.state()
    expect(layoutOf(after.items)).toEqual(layoutOf(before.items))
    expect(after.camera).toEqual(before.camera)
    expect(after.paused).toBe(before.paused)
    expect(after.history.canUndo).toBe(before.history.canUndo)
    expect(after.history.undoLabel).toBe(before.history.undoLabel)
    expect(after.selection).toEqual(before.selection)
    expect(after.tracker.cameraOn).toBe(false)
    await page.keyboard.type('abc')
    await expect(input).toHaveValue('abc')
  })
})

test.describe('touch', () => {
  test.use({ hasTouch: true })
  test('tap selects an item and tap on empty space deselects', async ({ app, page, browserName }) => {
    test.skip(browserName === 'firefox', 'touchscreen.tap is not supported on Firefox')
    await app.open()
    const ids = await seedThree(app)
    await page.touchscreen.tap(ids.pos.a.x, ids.pos.a.y)
    expect(await sel(app)).toEqual([ids.a])
    await page.touchscreen.tap(900, 500)
    expect(await sel(app)).toEqual([])
  })
})

test('seed fixture geometry sanity: camera reset, items do not overlap', async ({ app }) => {
  await app.open()
  const ids = await seedThree(app)
  const s = await getState(app.page)
  expect(s.camera).toEqual({ x: 0, y: 0, zoom: 1 })
  expect(dist(ids.pos.a, ids.pos.b)).toBeGreaterThan(300)
  const [a, b, c] = [ids.a, ids.b, ids.c].map((id) => byId(s.items, id).screenAabb)
  const overlap = (p: typeof a, q: typeof a) => p!.x < q!.x + q!.width && q!.x < p!.x + p!.width && p!.y < q!.y + q!.height && q!.y < p!.y + p!.height
  expect(overlap(a, b) || overlap(a, c) || overlap(b, c)).toBe(false)
})
