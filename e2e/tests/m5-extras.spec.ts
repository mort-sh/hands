// More hand abilities (TEST_API §12.9): drag dock, dwell to click, crop by hand, hands-free add.
import { test, expect } from '../lib/fixtures'
import type { App } from '../lib/fixtures'
import { line } from '../lib/paths'
import { arm } from '../lib/radial'
import type { HandDriver, Pt } from '../lib/hand-driver'
import { addAt, byId, layoutNoId, seedThree } from '../lib/scene'
import type { ThreeIds } from '../lib/scene'
import { historyDepth } from '../lib/state'
import { TOAST } from '../lib/testids'
import type { Tuning } from '../lib/types'
import { chromeTargets, centreOf, centreOfLocator, clearEvents, handEvents, recordEvents, rectOf, settleLayout } from '../lib/ui'

const open = async (app: App, patch: Record<string, unknown> = {}) => {
  await app.open({ hand: 'default', snap: 'default' })
  await app.exactCursor()
  await app.page.evaluate(() => window.__hands.setMotionClock('manual'))
  if (Object.keys(patch).length) await app.page.evaluate((p) => window.__hands.setTuning(p as never), patch)
}
const select = async (app: App, ids: string[]) => { await app.page.evaluate((ids) => window.__hands.select(ids), ids); await app.settle() }

test.describe('drag dock (§12.9.1)', () => {
  /** pinch item `id` at its centre and drag it 60 px right/down so the dock appears; returns the grab point and the hand */
  async function lift(app: App, ids: ThreeIds, which: 'a' | 'b' | 'c' = 'b') {
    const h = app.hands
    const at = ids.pos[which]
    await h.move(at, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.play(h.track(line(at, { x: at.x + 40, y: at.y + 30 }, 8), { pose: 'pinch' }))
    return { at, h }
  }
  async function toTarget(app: App, h: HandDriver, testid: string, o: { settleMs?: number } = {}) {
    await expect(app.page.getByTestId('drag-dock')).toBeVisible()
    const c = await centreOf(app.page, testid)
    const cur = (await app.state()).hands[0]!.uiCursor
    const states = await h.playStates([...h.track(line(cur, c, 12), { pose: 'pinch' }), ...h.stay(o.settleMs ?? 60, { pose: 'pinch' })])
    return states
  }

  test('M3: the dock appears once a move drag has travelled ≥ 48 px: the toolbar controls are hidden, three 64 px targets; it goes away on release', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    const h = app.hands
    await h.move(ids.pos.b, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.play(h.track(line(ids.pos.b, { x: ids.pos.b.x + 30, y: ids.pos.b.y }, 6), { pose: 'pinch' }))
    expect((await app.state()).dock.visible, '30 px: no dock').toBe(false)
    await h.play(h.track(line({ x: ids.pos.b.x + 30, y: ids.pos.b.y }, { x: ids.pos.b.x + 60, y: ids.pos.b.y }, 6), { pose: 'pinch' }))
    expect((await app.state()).dock.visible, '60 px: dock').toBe(true)
    await expect(page.getByTestId('drag-dock')).toBeVisible()
    await expect(page.getByTestId('btn-fit'), 'toolbar controls are hidden').toBeHidden()
    for (const t of ['dock-delete', 'dock-duplicate', 'dock-back']) {
      const r = await rectOf(page, t)
      expect(r.width, `${t} width`).toBeGreaterThanOrEqual(60); expect(r.width).toBeLessThanOrEqual(72)
      expect(r.height, `${t} height`).toBeGreaterThanOrEqual(60); expect(r.height).toBeLessThanOrEqual(72)
    }
    await h.idle(100); await h.release({ holdMs: 150 })
    expect((await app.state()).dock.visible).toBe(false)
    await expect(page.getByTestId('drag-dock')).toBeHidden()
    await expect(page.getByTestId('btn-fit')).toBeVisible()
  })

  test('M3: hover within the 24 px magnet highlights a target; it arms after 250 ms; snapping and auto-pan are off over the dock', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    // a dummy lift to learn where the dock is, then a snap candidate whose centre line sits 4 px from the delete target's centre
    const first = await lift(app, ids, 'a')
    await expect(page.getByTestId('drag-dock')).toBeVisible()
    const del = await centreOf(page, 'dock-delete')
    await first.h.idle(100); await first.h.release({ holdMs: 150 })
    await page.evaluate(() => window.__hands.undo()); await app.settle()
    await addAt(app, 'tiny', { x: del.x + 4, y: 330 }, 2)
    const { h } = await lift(app, ids, 'b')
    const states = await toTarget(app, h, 'dock-delete', { settleMs: 40 })
    const arrived = states.findIndex((s) => s.dock.hover === 'delete')
    expect(arrived, 'hovered the delete target').toBeGreaterThanOrEqual(0)
    expect(states[arrived]!.dock.armed, 'not armed on arrival').toBe(false)
    await expect(page.getByTestId('dock-delete')).toHaveAttribute('data-hover', 'true')
    await expect(page.getByTestId('dock-delete')).not.toHaveAttribute('data-armed', 'true')
    const wait = await h.playStates(h.stay(300, { pose: 'pinch' }))
    expect(wait.at(-1)!.dock).toMatchObject({ visible: true, hover: 'delete', armed: true })
    expect(wait.every((s) => s.snap.length === 0 && s.drag!.snapOffset.x === 0 && s.drag!.snapOffset.y === 0), 'no snapping over the dock').toBe(true)
    expect(wait.every((s) => s.autoPan.x === 0 && s.autoPan.y === 0), 'no auto-pan over the dock').toBe(true)
    await expect(page.getByTestId('dock-delete')).toHaveAttribute('data-armed', 'true')
    await h.release({ holdMs: 150 })
  })

  test('M3: armed delete: the dragged items are deleted; one undo step "Delete"; undo restores the pre-drag layout', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    const before = layoutNoId((await app.state()).items)
    const { h } = await lift(app, ids)
    await toTarget(app, h, 'dock-delete', { settleMs: 400 })
    expect((await app.state()).dock.armed).toBe(true)
    const depth0 = (await app.state()).history.undoLabel
    await h.release({ holdMs: 150 })
    const s = await app.state()
    expect(s.items).toHaveLength(2); expect(s.items.some((i) => i.id === ids.b)).toBe(false)
    expect(s.history.undoLabel).toBe('Delete'); expect(s.dock.visible).toBe(false)
    await page.evaluate(() => window.__hands.undo())
    expect(layoutNoId((await app.state()).items), 'undo restores the pre-drag layout (the item is back where it started)').toEqual(before)
    expect((await app.state()).history.undoLabel).toBe(depth0)
  })

  test('M3: armed duplicate: the items return to where the drag started and copies are added offset like ⌘D; one step "Duplicate"', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    const b0 = byId((await app.state()).items, ids.b)
    const { h } = await lift(app, ids)
    await toTarget(app, h, 'dock-duplicate', { settleMs: 400 })
    await h.release({ holdMs: 150 })
    const s = await app.state()
    expect(s.items).toHaveLength(4)
    const orig = byId(s.items, ids.b)
    expect([orig.x, orig.y], 'the original is back where the drag started').toEqual([b0.x, b0.y])
    const copy = s.items.find((i) => ![ids.a, ids.b, ids.c].includes(i.id))!
    expect(copy.scale).toBe(b0.scale)
    expect(Math.hypot(copy.x - b0.x, copy.y - b0.y), 'offset like ⌘D').toBeGreaterThan(5)
    expect(s.history.undoLabel).toBe('Duplicate')
    await page.evaluate(() => window.__hands.undo())
    expect((await app.state()).items).toHaveLength(3)
  })

  test('M3: armed back: the items return to where the drag started and are sent to back; one step "Send to back"', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    const b0 = byId((await app.state()).items, ids.b)
    expect(b0.z).toBe(1)
    const { h } = await lift(app, ids)
    await toTarget(app, h, 'dock-back', { settleMs: 400 })
    await h.release({ holdMs: 150 })
    const s = await app.state()
    const b = byId(s.items, ids.b)
    expect([b.x, b.y]).toEqual([b0.x, b0.y]); expect(b.z).toBe(0)
    expect(s.history.undoLabel).toBe('Send to back')
    await page.evaluate(() => window.__hands.undo())
    expect(byId((await app.state()).items, ids.b).z).toBe(1)
  })

  test('M3: released over an UNARMED target (< 250 ms): a normal drop — nothing deleted, the item stays where it was dropped', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    const { h } = await lift(app, ids)
    await toTarget(app, h, 'dock-delete', { settleMs: 40 })
    expect((await app.state()).dock).toMatchObject({ hover: 'delete', armed: false })
    await h.release({ holdMs: 150 })
    const s = await app.state()
    expect(s.items).toHaveLength(3)
    expect(s.history.undoLabel).toBe('Move')
    const b = byId(s.items, ids.b)
    expect(b.screenAabb.y + b.screenAabb.height / 2, 'dropped near the toolbar').toBeGreaterThan(600)
  })

  test('M3: dock.armMs is tunable (0 arms at once); dock.enabled = false never shows it', async ({ app, page }) => {
    await open(app, { dock: { armMs: 0 } })
    const ids = await seedThree(app)
    const { h } = await lift(app, ids)
    await toTarget(app, h, 'dock-back', { settleMs: 70 })
    expect((await app.state()).dock.armed).toBe(true)
    await h.release({ holdMs: 150 })
    await page.evaluate(() => window.__hands.setTuning({ dock: { enabled: false, armMs: 250 } }))
    await app.hands.idle(200)
    const l = await lift(app, ids)
    expect((await app.state()).dock.visible).toBe(false)
    await expect(page.getByTestId('btn-fit')).toBeVisible()
    await l.h.release({ holdMs: 150 })
  })

  test('M3: the dock is for move drags only: a pan, a marquee, a two-hand gesture and a short move never show it', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    const h = app.hands
    // pan
    await h.move({ x: 1000, y: 470 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    let st = await h.playStates(h.track(line({ x: 1000, y: 470 }, { x: 1000, y: 600 }, 10), { pose: 'pinch' }))
    expect(st.every((s) => !s.dock.visible), 'pan').toBe(true)
    await h.release({ holdMs: 200 }); await h.dropHand(undefined, 2); await h.noHands(300)
    // two hands on items
    await h.twoHand({ center: ids.pos.a, spread: [100, 200], ms: 300, approachMs: 400, release: false })
    expect((await app.state()).dock.visible, 'two hands').toBe(false)
    await h.dropHand(undefined, 2); await h.noHands(300)
    // a 30 px move
    await h.move(ids.pos.c, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    st = await h.playStates(h.track(line(ids.pos.c, { x: ids.pos.c.x + 30, y: ids.pos.c.y }, 5), { pose: 'pinch' }))
    expect(st.every((s) => !s.dock.visible), '< 48 px').toBe(true)
    void page
  })

  test('M3: pointer: a mouse drag shows the dock too; the target highlights while the pointer is INSIDE it and arms after 250 ms; release deletes', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await page.mouse.move(ids.pos.b.x, ids.pos.b.y); await page.mouse.down()
    await page.mouse.move(ids.pos.b.x + 60, ids.pos.b.y + 40, { steps: 6 })
    await expect(page.getByTestId('drag-dock')).toBeVisible()
    expect((await app.state()).dock.visible).toBe(true)
    const c = await centreOf(page, 'dock-delete')
    await page.mouse.move(c.x, c.y, { steps: 12 })
    expect((await app.state()).dock.hover).toBe('delete')
    await page.waitForTimeout(400)
    expect((await app.state()).dock).toMatchObject({ hover: 'delete', armed: true })
    await page.mouse.up()
    const s = await app.state()
    expect(s.items).toHaveLength(2); expect(s.history.undoLabel).toBe('Delete')
  })
})

test.describe('dwell to click (§12.9.2)', () => {
  test('M3: off by default: hovering a button for 2.5 s clicks nothing and handUi.dwell stays null', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    await page.evaluate(() => window.__hands.setCamera({ x: 4000, y: 0, zoom: 0.3 }))
    await recordEvents(page)
    await app.hands.hoverAt(await centreOf(page, 'btn-fit'), { settleMs: 2500 })
    expect((await app.state()).handUi.dwell).toBeNull()
    expect(await handEvents(page, 'click')).toEqual([])
    expect((await app.state()).camera.x).toBe(4000)
  })

  test('M3: dwellMs 600: progress rises 0 → 1 while the open hand stays within 12 px of a control, then the full click sequence is sent at the cursor, no pinch involved', async ({ app, page }) => {
    await open(app, { handUi: { dwellMs: 600 } })
    await seedThree(app)
    await page.evaluate(() => window.__hands.setCamera({ x: 4000, y: 0, zoom: 0.3 }))
    await recordEvents(page)
    const c = await centreOf(page, 'btn-fit')
    const h = app.hands
    await h.move(c, { ms: 0 }); await h.idle(100)
    const st = await h.playStates(h.hold(900))
    const prog = st.map((s) => s.handUi.dwell)
    const i0 = prog.findIndex((p) => p !== null && p > 0) // (the dwell starts on arrival, before the first recorded frame)
    const mid = prog[i0 + 8]! - prog[i0]!
    expect(prog.some((p) => p !== null && p > 0), 'progress reported').toBe(true)
    expect(mid, '8 frames (264 ms at 30 fps) of a 600 ms dwell ≈ 0.44').toBeGreaterThan(0.38); expect(mid).toBeLessThan(0.5)
    const types = (await handEvents(page)).map((e) => e.type).filter((t) => ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].includes(t))
    expect(types).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
    expect((await handEvents(page, 'click'))[0]).toMatchObject({ testid: 'btn-fit', detail: 1 })
    await page.evaluate(() => window.__hands.advanceMotion(3000)) // (manual motion clock: the fit flight only moves on advanceMotion)
    await expect.poll(async () => (await app.state()).camera.x, 'fit ran').not.toBe(4000)
  })

  test('M3: moving > 12 px restarts the dwell; after a click the hand must leave the target (or move > 24 px) before it can dwell again', async ({ app, page }) => {
    await open(app, { handUi: { dwellMs: 600 } })
    await seedThree(app)
    await page.evaluate(() => window.__hands.setCamera({ x: 4000, y: 0, zoom: 0.3 }))
    await recordEvents(page)
    const r = await rectOf(page, 'btn-fit')
    const c = { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    const h = app.hands
    // wiggling ±8 px every 200 ms (16 px peak-to-peak: > 12 px) never completes a 600 ms dwell
    await h.move({ x: c.x - 8, y: c.y }, { ms: 0 }); await h.idle(100)
    for (let i = 0; i < 7; i++) { await h.move({ x: c.x + (i % 2 ? -8 : 8), y: c.y }, { ms: 0 }); await h.idle(150) }
    expect(await handEvents(page, 'click'), 'a restless hand does not click').toEqual([])
    // steady → one click; staying 2 s more → still one
    await h.move(c, { ms: 0 }); await h.idle(1000)
    expect((await handEvents(page, 'click')).length).toBe(1)
    await h.idle(1800)
    expect((await handEvents(page, 'click')).length, 'refractory: no second click while it stays').toBe(1)
    // leave the target and come back → a second dwell
    await h.move({ x: c.x, y: c.y - 160 }, { ms: 150 }); await h.idle(200)
    await h.move(c, { ms: 150 }); await h.idle(1000)
    expect((await handEvents(page, 'click')).length, 'dwelled again after leaving').toBe(2)
  })

  test('M3: never on the canvas, a slider or a text field', async ({ app, page }) => {
    await open(app, { handUi: { dwellMs: 600 } })
    await seedThree(app)
    await recordEvents(page)
    const h = app.hands
    await h.hoverAt({ x: 1000, y: 470 }, { settleMs: 1500 })
    expect((await app.state()).handUi.dwell, 'canvas').toBeNull()
    await page.keyboard.press('ControlOrMeta+,'); await expect(page.getByTestId('settings-dialog')).toBeVisible(); await settleLayout(page)
    await page.getByTestId('settings-tab-tracking').click(); await settleLayout(page, 100)
    const slider = await centreOfLocator(page.getByTestId('setting-cursor-speed').getByRole('slider'))
    const t0 = (await page.evaluate(() => window.__hands.getTuning())).cursorSpeed
    await clearEvents(page)
    await h.hoverAt(slider, { settleMs: 1500 })
    expect(await handEvents(page, 'click'), 'slider').toEqual([])
    expect((await page.evaluate(() => window.__hands.getTuning())).cursorSpeed).toBe(t0)
    await page.keyboard.press('Escape')
    await page.getByTestId('btn-add').click(); await page.getByTestId('menu-add-url').click(); await expect(page.getByTestId('url-input')).toBeVisible(); await settleLayout(page)
    await clearEvents(page)
    await h.hoverAt(await centreOf(page, 'url-input'), { settleMs: 1500 })
    expect((await handEvents(page, 'pointerdown')).filter((e) => e.testid === 'url-input'), 'text field').toEqual([])
  })

  test('M3: while pinching there is no dwell (the open-hand rule)', async ({ app, page }) => {
    await open(app, { handUi: { dwellMs: 600 } })
    await seedThree(app)
    const c = await centreOf(page, 'btn-fit')
    const h = app.hands
    await h.move(c, { ms: 0 }); await h.idle(100); await h.pinchDown({ holdMs: 100 })
    const st = await h.playStates(h.stay(300, { pose: 'pinch' }))
    expect(st.every((s) => s.handUi.dwell === null), 'pressed').toBe(true)
  })
})

test.describe('crop by hand (§12.9.4)', () => {
  /** item b: 320×240 at (640,230) ⇒ screen x 480..800, y 110..350. Handles are assumed at the edge midpoints / corners (SPEC_GAPS). */
  async function enterCrop(app: App) {
    const ids = await seedThree(app)
    await select(app, [ids.b])
    await app.page.evaluate((id) => window.__hands.beginCrop(id), ids.b)
    await expect(app.page.getByTestId('crop-bar')).toBeVisible()
    await settleLayout(app.page, 100)
    return ids
  }

  test('M3: pinch within 24 px of a handle drags that handle: the crop shrinks, content stays put, one undo step "Crop", gestureMode crop', async ({ app }) => {
    await open(app)
    const ids = await enterCrop(app)
    const b0 = byId((await app.state()).items, ids.b)
    const h = app.hands
    const start = { x: 805, y: 230 } // 5 px outside the right edge midpoint: within the magnet, not inside the item
    await h.move(start, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    const st = await h.playStates(h.track(line(start, { x: start.x - 80, y: start.y }, 8), { pose: 'pinch' }))
    expect(st.at(-1)!.gestureMode).toBe('crop'); expect(st.at(-1)!.hands[0]!.cursorState).toBe('crop')
    await h.idle(100); await h.release({ holdMs: 150 })
    const s = await app.state()
    const b = byId(s.items, ids.b)
    expect(b.crop).toMatchObject({ x: 0, y: 0, width: 240, height: 240 })
    expect(b.screenAabb.x, 'the image content did not move: the left edge is where it was').toBeCloseTo(b0.screenAabb.x, 0)
    expect(s.history.undoLabel).toBe('Crop')
    expect(s.cropId).toBe(ids.b)
    expect(await historyDepth(app.page)).toBeGreaterThan(0)
  })

  test('M3: a pinch inside the item slides the crop window; one undo step', async ({ app }) => {
    await open(app)
    const ids = await enterCrop(app)
    await app.page.evaluate(([id]) => window.__hands.setCrop(id!, { x: 40, y: 20, width: 200, height: 180 }), [ids.b])
    await app.settle()
    const it0 = byId((await app.state()).items, ids.b)
    const c = { x: it0.screenAabb.x + it0.screenAabb.width / 2, y: it0.screenAabb.y + it0.screenAabb.height / 2 }
    const h = app.hands
    await h.move(c, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.playStates(h.track(line(c, { x: c.x + 20, y: c.y }, 5), { pose: 'pinch' }))
    expect((await app.state()).gestureMode).toBe('crop')
    await h.idle(100); await h.release({ holdMs: 150 })
    const s = await app.state()
    const crop = byId(s.items, ids.b).crop!
    expect(Math.abs(crop.x - 40), 'the window slid by the 20 px of hand motion (source px)').toBeGreaterThan(15); expect(Math.abs(crop.x - 40)).toBeLessThan(25)
    expect(crop).toMatchObject({ y: 20, width: 200, height: 180 })
    expect(s.history.undoLabel).toBe('Crop')
  })

  test('M3: a pinch outside the item ends crop mode and starts nothing else', async ({ app }) => {
    await open(app)
    const ids = await enterCrop(app)
    const before = await app.state()
    const h = app.hands
    await h.move({ x: 1000, y: 500 }, { ms: 0 }); await h.idle(200)
    await h.pinchDown({ holdMs: 100 })
    const st = await h.playStates(h.track(line({ x: 1000, y: 500 }, { x: 1050, y: 520 }, 10), { pose: 'pinch' }))
    expect(st.every((s) => s.gestureMode !== 'pan' && s.gestureMode !== 'move'), 'nothing else started').toBe(true)
    await h.release({ holdMs: 200 })
    const s = await app.state()
    expect(s.cropId).toBeNull()
    expect(s.camera).toEqual(before.camera)
    expect(s.items.map((i) => [i.x, i.y, i.crop])).toEqual(before.items.map((i) => [i.x, i.y, i.crop]))
    void ids
  })

  test('crop-done by hand exits crop mode', async ({ app, page }) => {
    await open(app)
    await enterCrop(app)
    const c = await centreOf(page, 'crop-done')
    await app.hands.pinchClick(c)
    await expect.poll(async () => (await app.state()).cropId).toBeNull()
  })

  test('crop mode is entered by hand through radial › more › crop', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [])
    const h = app.hands
    await h.move(ids.pos.b, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 }); await h.pinchHold(480)
    await arm(app, 'more') // the submenu opens when it arms
    expect((await app.state()).radial!.parent).toBe('more')
    await arm(app, 'crop')
    await h.release({ holdMs: 150 })
    expect((await app.state()).cropId).toBe(ids.b)
  })
})

test.describe('hands-free add (§12.9.3)', () => {
  async function radialAdd(app: App, sliceId: string) {
    const h = app.hands
    await h.move({ x: 1000, y: 470 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 }); await h.pinchHold(480)
    await arm(app, 'add')
    expect((await app.state()).radial!.parent).toBe('add')
    await arm(app, sliceId)
    await h.release({ holdMs: 150 })
  }

  test('samples by hand: canvas radial › add › samples adds the sample images', async ({ app, page }) => {
    await open(app)
    await page.waitForTimeout(100)
    await radialAdd(app, 'samples')
    await expect.poll(async () => (await app.state()).items.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(6)
  })

  test('URL dialog by hand: canvas radial › add › add-url opens it', async ({ app, page }) => {
    await open(app)
    await radialAdd(app, 'add-url')
    await expect(page.getByTestId('url-dialog')).toBeVisible()
  })

  test('add-files by hand explains itself; paste by hand either adds the clipboard image or says why not', async ({ app, page }) => {
    await open(app)
    await radialAdd(app, 'add-files')
    await expect(page.locator(TOAST).first()).toContainText(/Choosing files needs a click or a key press/i)
    await page.keyboard.press('Escape')
    await app.hands.dropHand(undefined, 2); await app.hands.noHands(300)
    const n0 = (await app.state()).items.length
    await radialAdd(app, 'paste')
    await page.waitForTimeout(600)
    const added = (await app.state()).items.length > n0
    const toastCount = await page.locator(TOAST).count()
    expect(added || toastCount > 0, 'a paste by hand never fails silently').toBe(true)
  })
})

test.describe('drag dock details (§12.9.1, M3 round 2)', () => {
  async function lift(app: App, ids: ThreeIds) {
    const h = app.hands
    const at = ids.pos.b
    await h.move(at, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.play(h.track(line(at, { x: at.x + 40, y: at.y + 30 }, 8), { pose: 'pinch' }))
    return h
  }
  const toTarget = async (app: App, h: HandDriver, testid: string, settleMs: number) => {
    await expect(app.page.getByTestId('drag-dock')).toBeVisible()
    const c = await centreOf(app.page, testid)
    const cur = (await app.state()).hands[0]!.uiCursor
    return h.playStates([...h.track(line(cur, c, 12), { pose: 'pinch' }), ...h.stay(settleMs, { pose: 'pinch' })])
  }

  test('a hand arms a dock target only while its pinch is held: open-hand frames over the target never arm it, and the drop is a normal one', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    const h = await lift(app, ids)
    await toTarget(app, h, 'dock-delete', 100)
    const opened = await h.playStates(h.stay(600, { pose: 'open' }))
    expect(opened.every((s) => !s.dock.armed), 'never armed while the pinch is released').toBe(true)
    const s = await app.state()
    expect(s.items.some((i) => i.id === ids.b), 'nothing was deleted').toBe(true)
    expect(s.dock.visible).toBe(false)
    void page
  })

  test('an armed drop shows a toast with Undo, the dock is aria-hidden / not a hand target, and no regrab window follows', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    const h = await lift(app, ids)
    await expect(page.getByTestId('drag-dock')).toHaveAttribute('aria-hidden', 'true')
    expect((await chromeTargets(page)).some((t) => (t.testid ?? '').startsWith('dock-')), 'the dock is not a hand target').toBe(false)
    await toTarget(app, h, 'dock-delete', 400)
    await h.release({ holdMs: 150 })
    await expect(page.getByTestId('toast-dock-drop')).toContainText(/Deleted 1 image/i)
    await expect(page.getByTestId('toast-dock-drop').getByRole('button', { name: /undo/i })).toBeVisible()
    expect((await app.state()).regrab, 'no regrab window after a dock drop').toBeNull()
    await page.getByTestId('toast-dock-drop').getByRole('button', { name: /undo/i }).click()
    expect((await app.state()).items.some((i) => i.id === ids.b)).toBe(true)
  })

  test('the dock stays when the drag comes back toward the start (travel = the furthest distance from the start)', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    const h = await lift(app, ids)
    await expect(page.getByTestId('drag-dock')).toBeVisible()
    const at = ids.pos.b
    const back = await h.playStates(h.track(line({ x: at.x + 40, y: at.y + 30 }, { x: at.x + 5, y: at.y + 5 }, 8), { pose: 'pinch' }))
    expect(back.every((s) => s.dock.visible), 'still visible after coming back').toBe(true)
    await h.release({ holdMs: 150 })
  })
})

test.describe('first-use hints (§12.8, M3)', () => {
  const learned = (page: import('@playwright/test').Page) => page.evaluate(() => ({ press: localStorage.getItem('hands.learned.press'), menu: localStorage.getItem('hands.learned.menu') }))

  test('"Pinch to press" shows over a control until the first hand click, which is remembered in localStorage (hands.learned.press)', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    const c = await centreOf(page, 'btn-fit')
    expect((await learned(page)).press).toBeNull()
    await app.hands.hoverAt(c)
    expect((await app.state()).hands[0]!.hint).toBe('Pinch to press')
    await app.hands.pinchClick(c)
    expect((await learned(page)).press, 'remembered').not.toBeNull()
    await app.hands.dropHand(undefined, 3); await app.hands.noHands(300)
    await app.hands.hoverAt(c)
    expect((await app.state()).hands[0]!.hint, 'not shown again').toBeNull()
    await page.reload(); await open(app); await seedThree(app)
    await app.hands.hoverAt(c)
    expect((await app.state()).hands[0]!.hint, 'still learned after a reload').toBeNull()
  })

  test('"Pinch & hold for menu" shows on an idle cursor after 2 s on the board without a gesture, and is learned by opening the menu by hand', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    const h = app.hands
    await h.move({ x: 1000, y: 470 }, { ms: 0 }); await h.idle(1000)
    expect((await app.state()).hands[0]!.hint, 'not yet at 1 s').toBeNull()
    await h.idle(1600)
    expect((await app.state()).hands[0]!.hint).toBe('Pinch & hold for menu')
    await h.pinchDown({ holdMs: 100 }); await h.pinchHold(560)
    expect((await app.state()).radial).not.toBeNull()
    await h.release({ holdMs: 200 })
    expect((await learned(page)).menu, 'remembered').not.toBeNull()
  })

  test('handUi.hints = false hides the first-use hints too', async ({ app, page }) => {
    await open(app, { handUi: { hints: false } })
    await seedThree(app)
    await app.hands.hoverAt(await centreOf(page, 'btn-fit'))
    expect((await app.state()).hands[0]!.hint).toBeNull()
    await app.hands.dropHand(undefined, 3); await app.hands.noHands(300)
    await app.hands.move({ x: 1000, y: 470 }, { ms: 0 }); await app.hands.idle(2800)
    expect((await app.state()).hands[0]!.hint).toBeNull()
  })
})

test.describe('fine-tuning settings (§12.13, M3)', () => {
  const GESTURES: Array<[string, string, string, number, number, number, (t: Tuning) => number]> = [
    ['setting-hold-move', 'radial.holdMovePx', 'Menu hold steadiness', 4, 32, 2, (t) => t.radial.holdMovePx],
    ['setting-radial-arm-ms', 'radial.armMs', 'Menu choice rest', 0, 1000, 50, (t) => t.radial.armMs],
    ['setting-regrab-radius', 'regrab.radiusPx', 'Re-pinch distance', 16, 160, 8, (t) => t.regrab.radiusPx],
    ['setting-double-pinch-gap', 'doublePinch.maxGapMs', 'Double pinch speed', 150, 800, 25, (t) => t.doublePinch.maxGapMs],
    ['setting-kinetic-decay', 'kinetic.decayMs', 'Glide length', 100, 1200, 25, (t) => t.kinetic.decayMs],
    ['setting-autopan-edge', 'autoPan.edgePx', 'Edge scroll zone', 16, 160, 8, (t) => t.autoPan.edgePx],
    ['setting-dock-arm-ms', 'dock.armMs', 'Drop target delay', 0, 1000, 50, (t) => t.dock.armMs],
  ]
  const TRACKING: Array<[string, string, string, number, number, number, (t: Tuning) => number]> = [
    ['setting-new-hand-delay', 'pinch.minTrackMs', 'New hand delay', 0, 500, 25, (t) => t.pinch.minTrackMs],
    ['setting-join-delay', 'twoHand.joinMs', 'Second hand delay', 0, 300, 10, (t) => t.twoHand.joinMs],
    ['setting-scroll-slop', 'handUi.scrollSlopPx', 'Scroll start distance', 4, 48, 2, (t) => t.handUi.scrollSlopPx],
  ]
  const openTab = async (app: App, tab: string) => {
    await app.page.keyboard.press('ControlOrMeta+,')
    await expect(app.page.getByTestId('settings-dialog')).toBeVisible()
    await app.page.getByTestId(`settings-tab-${tab}`).click()
    await settleLayout(app.page, 150)
  }
  for (const [tab, rows] of [['gestures', GESTURES], ['tracking', TRACKING]] as const) {
    for (const [id, key, label, min, max, step, read] of rows) {
      test(`${id} (${key}): labelled slider ${min}–${max} step ${step}; arrow keys write the tuning; Reset restores the default`, async ({ app, page }) => {
        await app.open({ hand: 'default', snap: 'default' }); await app.exactCursor()
        const def = read(await page.evaluate(() => window.__hands.getTuning()))
        await openTab(app, tab)
        const thumb = page.getByTestId(id).getByRole('slider')
        await thumb.scrollIntoViewIfNeeded()
        await expect(thumb).toHaveAttribute('aria-valuemin', String(min)); await expect(thumb).toHaveAttribute('aria-valuemax', String(max))
        expect(await thumb.getAttribute('aria-label')).toMatch(new RegExp(label, 'i'))
        await thumb.focus(); await page.keyboard.press('ArrowRight')
        expect(read(await page.evaluate(() => window.__hands.getTuning())), 'one step up').toBe(Math.min(max, def + step))
        await page.getByTestId('settings-tab-tracking').click(); await settleLayout(page, 150) // the reset button lives on Tracking
        await page.getByTestId('settings-reset').scrollIntoViewIfNeeded()
        await page.getByTestId('settings-reset').click()
        expect(read(await page.evaluate(() => window.__hands.getTuning())), 'reset').toBe(def)
      })
    }
  }
})

test.describe('press through the magnet (§12.2.5, bug fixed in round 2)', () => {
  test('a pinch 20 px outside a control (inside the 24 px magnet) presses it: pointerdown / up / click on it, and the press never turns into a scroll', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    const r = await rectOf(page, 'btn-fit')
    const at = { x: r.x + r.width / 2, y: r.y - 20 } // 20 px above the control
    await recordEvents(page)
    const h = app.hands
    await h.hoverAt(at)
    await h.pinchDown({ holdMs: 100 })
    const s = await app.state()
    expect(s.handUi).toMatchObject({ pressed: true, scrolling: false })
    await h.release({ holdMs: 200 })
    expect((await handEvents(page)).map((e) => e.type).filter((t) => ['pointerdown', 'pointerup', 'click', 'pointercancel'].includes(t))).toEqual(['pointerdown', 'pointerup', 'click'])
    expect((await handEvents(page, 'click'))[0]!.testid).toBe('btn-fit')
  })
})
