// Double pinch (§12.7.1), still press (§12.7.2), hand multi-select: marquee and select mode (§12.6).
import { test, expect } from '../lib/fixtures'
import type { App } from '../lib/fixtures'
import { polar } from '../lib/paths'
import { arm } from '../lib/radial'
import type { HandDriver, Pt } from '../lib/hand-driver'
import { byId, seedThree } from '../lib/scene'
import type { ThreeIds } from '../lib/scene'
import { historyDepth } from '../lib/state'
import { settleLayout } from '../lib/ui'
import type { RadialState } from '../lib/types'

const open = async (app: App, patch: Record<string, unknown> = {}) => {
  await app.open({ hand: 'default', snap: false })
  await app.exactCursor()
  await app.page.evaluate(() => window.__hands.setMotionClock('manual'))
  if (Object.keys(patch).length) await app.page.evaluate((p) => window.__hands.setTuning(p as never), patch)
}
const settleMotion = (app: App) => app.page.evaluate(() => window.__hands.advanceMotion(3000))
const select = async (app: App, ids: string[]) => { await app.page.evaluate((ids) => window.__hands.select(ids), ids); await app.settle() }
const empty = { x: 1000, y: 470 }

/**
 * Two taps by `hand`: pinch 90 ms, `gapMs` of open hand (the hand glides to `second` on the last gap frame), pinch 90 ms, open 200 ms.
 * The first release is the first open frame; a gap of ~100 ms is "well inside" 350 ms, ~450 ms is well outside.
 */
async function doubleTap(h: HandDriver, first: Pt, second: Pt, gapMs: number, o: { hand?: 'Left' | 'Right'; secondHoldMs?: number } = {}) {
  const hand = o.hand ?? 'Right'
  await h.move(first, { hand, ms: 0 }); await h.idle(200)
  await h.pinchDown({ hand, holdMs: 90 })
  await h.play([...h.stay(Math.max(gapMs - 34, 34), { hand, pose: 'open' }), ...h.track([second], { hand, pose: 'open' })])
  await h.pinchDown({ hand, holdMs: o.secondHoldMs ?? 90 })
  await h.release({ hand, holdMs: 200 })
}

test.describe('double pinch (§12.7.1)', () => {
  test('on an item: the first tap selects at once (no added latency), the second release selects it and zooms to it', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [])
    const h = app.hands
    const z0 = (await app.state()).camera.zoom
    await h.move(ids.pos.b, { ms: 0 }); await h.idle(200)
    await h.pinchDown({ holdMs: 90 }); await h.release({ holdMs: 100 })
    expect((await app.state()).selection, 'the first tap acted on its own').toEqual([ids.b])
    expect((await app.state()).camera.zoom, 'no zoom yet').toBe(z0)
    await h.pinchDown({ holdMs: 90 }); await h.release({ holdMs: 200 })
    await settleMotion(app)
    const s = await app.state()
    expect(s.selection).toEqual([ids.b])
    expect(s.camera.zoom, 'zoom-selection ran').toBeGreaterThan(z0 * 1.3)
    const it = byId(s.items, ids.b)
    expect(it.screenAabb.x).toBeGreaterThanOrEqual(0); expect(it.screenAabb.x + it.screenAabb.width).toBeLessThanOrEqual(s.viewport.width)
  })

  test('on empty canvas: it fits all items', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await page.evaluate(() => window.__hands.setCamera({ x: 3000, y: 2000, zoom: 0.3 })); await app.settle()
    await doubleTap(app.hands, empty, { x: empty.x + 10, y: empty.y }, 100)
    await settleMotion(app)
    const s = await app.state()
    for (const id of [ids.a, ids.b, ids.c]) {
      const it = byId(s.items, id).screenAabb
      expect(it.x, `${id} on screen after fit`).toBeGreaterThanOrEqual(-1); expect(it.x + it.width).toBeLessThanOrEqual(s.viewport.width + 1)
      expect(it.y).toBeGreaterThanOrEqual(-1); expect(it.y + it.height).toBeLessThanOrEqual(s.viewport.height + 1)
    }
  })

  const NOT: Array<{ name: string; run: (app: App, ids: ThreeIds) => Promise<void>; patch?: Record<string, unknown> }> = [
    { name: 'the second tap engages 450 ms after the first release (> 350 ms)', run: async (app, ids) => doubleTap(app.hands, ids.pos.b, ids.pos.b, 450) },
    { name: 'the aim points are 60 px apart (> 32 px)', run: async (app, ids) => doubleTap(app.hands, ids.pos.b, { x: ids.pos.b.x + 60, y: ids.pos.b.y }, 100) },
    { name: 'the second press is slow (400 ms: a still press, not a tap)', run: async (app, ids) => doubleTap(app.hands, ids.pos.b, ids.pos.b, 100, { secondHoldMs: 400 }) },
    { name: 'the taps come from different hands', run: async (app, ids) => {
      const h = app.hands
      await h.move({ x: 100, y: 600 }, { hand: 'Left', ms: 0 }) // a mature Left track, away from the image
      await h.move(ids.pos.b, { hand: 'Right', ms: 0 }); await h.idle(300)
      await h.pinchDown({ hand: 'Right', holdMs: 90 }); await h.release({ hand: 'Right', holdMs: 70 })
      h.set('Left', { x: ids.pos.b.x + 5, y: ids.pos.b.y }); await h.play(h.hold(34))
      await h.pinchDown({ hand: 'Left', holdMs: 90 }); await h.release({ hand: 'Left', holdMs: 200 })
    } },
    { name: 'doublePinch.enabled = false', patch: { doublePinch: { enabled: false } }, run: async (app, ids) => doubleTap(app.hands, ids.pos.b, ids.pos.b, 100) },
  ]
  for (const c of NOT) {
    test(`does NOT zoom: ${c.name}`, async ({ app }) => {
      await open(app, c.patch)
      const ids = await seedThree(app)
      await select(app, [])
      const cam = (await app.state()).camera
      await c.run(app, ids)
      await settleMotion(app)
      expect((await app.state()).camera, 'the camera never moved').toEqual(cam)
    })
  }

  test('in select mode the taps still toggle, then the double zooms to the item (and it ends up selected)', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [])
    await page.evaluate(() => window.__hands.runAction('select-mode'))
    expect((await app.state()).selectMode).toBe(true)
    const z0 = (await app.state()).camera.zoom
    await doubleTap(app.hands, ids.pos.b, ids.pos.b, 100)
    await settleMotion(app)
    const s = await app.state()
    expect(s.selection, 'the double selects the item alone').toEqual([ids.b])
    expect(s.camera.zoom).toBeGreaterThan(z0 * 1.3)
  })

  test('mouse: double-click on empty canvas fits all (changed); on an image it still zooms to it', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await page.evaluate(() => window.__hands.setCamera({ x: 3000, y: 2000, zoom: 0.3 })); await app.settle()
    await page.mouse.dblclick(500, 300)
    await settleMotion(app)
    const s = await app.state()
    expect(s.camera.x).not.toBe(3000)
    for (const id of [ids.a, ids.b, ids.c]) { const it = byId(s.items, id).screenAabb; expect(it.x).toBeGreaterThanOrEqual(-1); expect(it.x + it.width).toBeLessThanOrEqual(s.viewport.width + 1) }
    await page.evaluate(() => window.__hands.setCamera({ x: 0, y: 0, zoom: 1 })); await app.settle()
    await page.mouse.dblclick(ids.pos.b.x, ids.pos.b.y)
    await settleMotion(app)
    expect((await app.state()).camera.zoom).toBeGreaterThan(1.3)
  })
})

test.describe('still press (§12.7.2)', () => {
  test('a slow (> 300 ms), still (≤ 16 px) pinch on an image restores its micro-motion and records NO history; selection is as at the start (the item is selected)', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [])
    const before = byId((await app.state()).items, ids.a)
    const label0 = (await app.state()).history.undoLabel
    const h = app.hands
    await h.move(ids.pos.a, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    const pts = Array.from({ length: 6 }, (_, i) => ({ x: ids.pos.a.x + (i + 1), y: ids.pos.a.y }))
    const during = await h.playStates([...h.track(pts, { pose: 'pinch' }), ...h.stay(100, { pose: 'pinch' })])
    expect(during.some((s) => byId(s.items, ids.a).x !== before.x), 'it moved while pinched').toBe(true)
    await h.release({ holdMs: 200 })
    const s = await app.state()
    expect(byId(s.items, ids.a).x).toBe(before.x); expect(byId(s.items, ids.a).y).toBe(before.y)
    expect(s.history.undoLabel, 'no history step').toBe(label0)
    expect(s.drag).toBeNull()
    expect(s.selection).toEqual([ids.a])
    void page
  })

  test('the same on empty canvas restores the camera exactly; a still press that travelled 24 px (> 16) is a real pan', async ({ app }) => {
    await open(app, { kinetic: { enabled: false } })
    await seedThree(app)
    const cam0 = (await app.state()).camera
    const h = app.hands
    await h.move(empty, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.play([...h.track(Array.from({ length: 6 }, (_, i) => ({ x: empty.x - (i + 1), y: empty.y })), { pose: 'pinch' }), ...h.stay(100, { pose: 'pinch' })])
    await h.release({ holdMs: 200 })
    expect((await app.state()).camera).toEqual(cam0)
    await h.idle(200)
    await h.pinchDown({ holdMs: 100 })
    await h.play([...h.track(Array.from({ length: 6 }, (_, i) => ({ x: empty.x - 8 - 4 * (i + 1), y: empty.y })), { pose: 'pinch' }), ...h.stay(300, { pose: 'pinch' })])
    await h.release({ holdMs: 200 })
    expect((await app.state()).camera.x, 'a drag of 32 px is a pan').toBeGreaterThan(cam0.x + 20)
  })

  test('a slow pinch that moved > 16 px on an image IS a move (one history step)', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    const depth0 = await historyDepth(app.page)
    const h = app.hands
    await h.move(ids.pos.a, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.play([...h.track(Array.from({ length: 8 }, (_, i) => ({ x: ids.pos.a.x + 4 * (i + 1), y: ids.pos.a.y })), { pose: 'pinch' }), ...h.stay(300, { pose: 'pinch' })])
    await h.release({ holdMs: 200 })
    expect(byId((await app.state()).items, ids.a).x).toBeCloseTo(ids.pos.a.x + 32, 1)
    expect(await historyDepth(app.page)).toBe(depth0 + 1)
  })
})

test.describe('hand marquee and select mode (§12.6)', () => {
  /** open the canvas radial on an empty spot with the hand */
  async function radialAt(app: App, at: Pt): Promise<RadialState> {
    const h = app.hands
    await h.move(at, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 }); await h.pinchHold(480)
    return (await app.state()).radial!
  }
  const origin = { x: 900, y: 400 }

  test('radial › select-area pushed ≥ 96 px: a marquee rubber-bands from the origin to the cursor; release selects the fully enclosed items; select mode stays off', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [])
    const r = await radialAt(app, origin)
    const sa = r.slices.find((s) => s.id === 'select-area')!
    await app.hands.move(polar(r.origin, sa.angle, 60), { ms: 100 }); await app.hands.idle(340) // select-area ARMS (dwell 300 ms): no push for hands
    let s = await app.state()
    expect(s.gestureMode).toBe('marquee'); expect(s.drag).toMatchObject({ kind: 'marquee', source: 'hand', ids: [] })
    await app.hands.move({ x: 80, y: 100 }, { ms: 300 })
    s = await app.state()
    expect(s.hands[0]!.cursorState).toBe('marquee')
    await app.hands.release({ holdMs: 150 })
    s = await app.state()
    expect(s.selection.slice().sort()).toEqual([ids.a, ids.b].sort())
    expect(s.selectMode).toBe(false); expect(s.gestureMode).toBe('hover'); expect(s.drag).toBeNull()
  })

  test('the hand marquee is additive when the selection is non-empty (hands have no Shift)', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [ids.c])
    const r = await radialAt(app, origin)
    const sa = r.slices.find((s) => s.id === 'select-area')!
    await app.hands.move(polar(r.origin, sa.angle, 60), { ms: 100 }); await app.hands.idle(340)
    await app.hands.move({ x: 80, y: 100 }, { ms: 300 })
    await app.hands.release({ holdMs: 150 })
    expect((await app.state()).selection.slice().sort()).toEqual([ids.a, ids.b, ids.c].sort())
  })

  test('a plain pinch-drag on empty canvas is a PAN, never a marquee (only reachable through the radial / select mode)', async ({ app }) => {
    await open(app)
    await seedThree(app)
    const h = app.hands
    await h.move(origin, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    const st = await h.playStates(h.track([{ x: 700, y: 300 }, { x: 500, y: 200 }, { x: 300, y: 100 }], { pose: 'pinch' }))
    expect(st.every((s) => s.gestureMode === 'pan')).toBe(true)
    expect(st.every((s) => s.drag === null || s.drag.kind !== 'marquee')).toBe(true)
  })

  test('select mode by hand: release in the radial dead zone → click phase → pinch the `select-area` chip enters select mode; the chip appears at the top centre with its done button', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    await radialAt(app, origin)
    await app.hands.move(polar(origin, 0, 8), { ms: 50 })
    await app.hands.release({ holdMs: 150 })
    expect((await app.state()).radial).toMatchObject({ phase: 'click', source: 'hand' })
    await settleLayout(page, 150)
    const sa = (await page.locator('[data-testid="radial-item"][data-slice="select-area"]').boundingBox())!
    await app.hands.pinchClick({ x: sa.x + sa.width / 2, y: sa.y + sa.height / 2 })
    await expect.poll(async () => (await app.state()).selectMode).toBe(true)
    const chip = page.getByTestId('select-mode')
    await expect(chip).toBeVisible()
    await expect(chip).toContainText(/Selecting/i)
    await expect(page.getByTestId('select-mode-done')).toBeVisible()
    const box = (await chip.boundingBox())!, vw = app.viewport().width
    expect(Math.abs(box.x + box.width / 2 - vw / 2), 'top centre').toBeLessThan(40)
    expect(box.y).toBeGreaterThan(60); expect(box.y).toBeLessThan(90)
  })

  test('select mode: quick pinch on an item toggles it; on a selected item removes it; on empty space the FIRST ends the mode (selection kept), the second clears', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [])
    await page.evaluate(() => window.__hands.runAction('select-mode'))
    const h = app.hands
    const tap = async (at: Pt) => { await h.move(at, { ms: 100 }); await h.idle(150); await h.pinchDown({ holdMs: 90 }); await h.release({ holdMs: 500 }) } // 500 ms: never a double
    await tap(ids.pos.a)
    expect((await app.state()).selection).toEqual([ids.a])
    await tap(ids.pos.b)
    expect((await app.state()).selection).toEqual([ids.a, ids.b])
    await tap(ids.pos.a)
    expect((await app.state()).selection, 'a selected item is removed').toEqual([ids.b])
    expect((await app.state()).selectMode).toBe(true)
    await tap(empty)
    expect((await app.state()).selectMode, 'the first empty-space tap ends the mode').toBe(false)
    expect((await app.state()).selection, '…and keeps the selection').toEqual([ids.b])
    await tap(empty)
    expect((await app.state()).selection, 'the second one clears it').toEqual([])
  })

  test('select mode: pinch-drag on empty space draws an ADDITIVE marquee; pinch-drag on a selected item moves the whole selection; the radial still opens', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [ids.c])
    await page.evaluate(() => window.__hands.runAction('select-mode'))
    const h = app.hands
    await h.move({ x: 860, y: 400 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    const st = await h.playStates(h.track([{ x: 700, y: 300 }, { x: 400, y: 200 }, { x: 80, y: 100 }], { pose: 'pinch' }))
    expect(st.at(-1)!.gestureMode).toBe('marquee')
    await h.idle(100); await h.release({ holdMs: 150 })
    expect((await app.state()).selection.slice().sort()).toEqual([ids.a, ids.b, ids.c].sort())
    // move the selection by dragging a selected item
    const b0 = byId((await app.state()).items, ids.b), a0 = byId((await app.state()).items, ids.a)
    await h.move(ids.pos.b, { ms: 100 }); await h.idle(150); await h.pinchDown({ holdMs: 100 })
    await h.playStates(h.track(Array.from({ length: 6 }, (_, i) => ({ x: ids.pos.b.x + 10 * (i + 1), y: ids.pos.b.y })), { pose: 'pinch' }))
    expect((await app.state()).gestureMode).toBe('move')
    await h.idle(150); await h.release({ holdMs: 150 })
    expect(byId((await app.state()).items, ids.b).x).toBeCloseTo(b0.x + 60, 0); expect(byId((await app.state()).items, ids.a).x).toBeCloseTo(a0.x + 60, 0)
    // the radial still opens in select mode
    await h.dropHand(undefined, 2); await h.noHands(300)
    await h.move(empty, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 }); await h.pinchHold(480)
    expect((await app.state()).radial).not.toBeNull()
  })

  test('select mode ends with Esc, the done button (mouse and hand), and after 20 s without a pinch', async ({ app, page }) => {
    test.setTimeout(90_000)
    await open(app)
    await seedThree(app)
    await page.evaluate(() => window.__hands.runAction('select-mode'))
    await expect(page.getByTestId('select-mode')).toBeVisible()
    await page.keyboard.press('Escape')
    expect((await app.state()).selectMode).toBe(false)
    await expect(page.getByTestId('select-mode')).toBeHidden()
    await page.evaluate(() => window.__hands.runAction('select-mode'))
    await page.getByTestId('select-mode-done').click()
    expect((await app.state()).selectMode).toBe(false)
    await page.evaluate(() => window.__hands.runAction('select-mode'))
    await settleLayout(page, 100)
    const r = (await page.getByTestId('select-mode-done').boundingBox())!
    await app.hands.pinchClick({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
    await expect.poll(async () => (await app.state()).selectMode).toBe(false)
    await page.evaluate(() => window.__hands.runAction('select-mode'))
    expect((await app.state()).selectMode).toBe(true)
    // 20 s of HAND-FRAME time without a pinch (§12.6): without hand frames it never times out
    await page.waitForTimeout(1500)
    expect((await app.state()).selectMode, 'no hand frames: still on').toBe(true)
    await app.hands.move({ x: 1100, y: 600 }, { ms: 0 })
    await app.hands.idle(20_600)
    expect((await app.state()).selectMode, 'ended itself on the first hand frame ≥ 20 s later').toBe(false)
  })

  test('radial › item › more › select-more enters select mode with the targets selected', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [])
    const h = app.hands
    await h.move(ids.pos.b, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 }); await h.pinchHold(480)
    await arm(app, 'more')
    expect((await app.state()).radial!.level, 'the submenu opened when it armed').toBe(2)
    await arm(app, 'select-more')
    await h.release({ holdMs: 150 })
    const s = await app.state()
    expect(s.selectMode).toBe(true)
    expect(s.selection).toEqual([ids.b])
  })
})
