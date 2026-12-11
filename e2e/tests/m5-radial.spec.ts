// Radial menu (TEST_API §12.4). Hand tests go through pushFrame only; mouse / touch / keyboard through real input events.
// Geometry: slices at θᵢ = i·2π/N (0 = up, clockwise); direction v = cursor − origin; dead zone 28 px, push 96 px, escape 200 px.
import { test, expect } from '../lib/fixtures'
import type { Page } from '@playwright/test'
import type { App } from '../lib/fixtures'
import { angleOf, polar } from '../lib/paths'
import { aim, arm } from '../lib/radial'
import { byId, layoutNoId, seedThree } from '../lib/scene'
import type { ThreeIds } from '../lib/scene'
import { historyDepth } from '../lib/state'
import { TOAST } from '../lib/testids'
import { settleLayout } from '../lib/ui'
import type { AppState, RadialSlice, RadialState } from '../lib/types'

const open = async (app: App, o: { snap?: boolean } = {}) => {
  await app.open({ hand: 'default', snap: o.snap ?? false })
  await app.exactCursor()
  await app.page.evaluate(() => window.__hands.setMotionClock('manual')) // glides / fly-to only advance through advanceMotion (§12.5): deterministic
}
const radial = async (app: App): Promise<RadialState | null> => (await app.state()).radial
const select = async (app: App, ids: string[]) => { await app.page.evaluate((ids) => window.__hands.select(ids), ids); await app.settle() }
const empty = { x: 1000, y: 470 } // empty canvas in seedThree's layout
const D = Math.PI / 180

/** Hand: appear at `at`, mature the track, pinch and hold still past radial.holdMs (500 ms). Returns the radial state. */
async function holdOpen(app: App, at: { x: number; y: number }, hand: 'Left' | 'Right' = 'Right') {
  const h = app.hands
  await h.move(at, { hand, ms: 0 }); await h.idle(200)
  await h.pinchDown({ hand, holdMs: 100 })
  await h.pinchHold(480, { hand })
  const r = await radial(app)
  if (!r) throw new Error('the hold did not open the radial menu')
  return r
}
const slice = (r: RadialState, id: string) => r.slices.find((s) => s.id === id)!
const release = (app: App, ms = 150) => app.hands.release({ holdMs: ms })
const toasts = (app: App) => app.page.locator(TOAST)

// ---- the contract's slice tables (§12.4.4); index = position, kind per slice ----
type Row = Array<[string, RadialSlice['kind']]>
const ITEM_L1: Row = [['more', 'submenu'], ['rotate', 'scrub'], ['front', 'command'], ['scale', 'scrub'], ['delete', 'command'], ['duplicate', 'command'], ['back', 'command'], ['opacity', 'scrub']]
const ITEM_MORE: Row = [['zoom-selection', 'command'], ['flip-h', 'command'], ['flip-v', 'command'], ['grayscale', 'command'], ['crop', 'command'], ['lock', 'command'], ['select-more', 'command'], ['arrange', 'command']]
const CANVAS_L1: Row = [['fit', 'command'], ['zoom', 'scrub'], ['redo', 'command'], ['select-area', 'drag'], ['add', 'submenu'], ['arrange-all', 'command'], ['undo', 'command'], ['more', 'submenu']]
const CANVAS_ADD: Row = [['samples', 'command'], ['paste', 'command'], ['add-files', 'command'], ['add-url', 'command']]
const CANVAS_MORE: Row = [['snap', 'command'], ['select-all', 'command'], ['next-board', 'command'], ['settings', 'command'], ['quick-tutorial', 'command'], ['pause', 'command'], ['prev-board', 'command'], ['reset-view', 'command']]

test.describe('opening (§12.4.1)', () => {
  test('hand: a pinch held still on empty canvas opens the canvas radial on the frame t − engageT ≥ 500 ms; the hold progress and ring are reported before', async ({ app }) => {
    await open(app)
    await seedThree(app)
    const h = app.hands
    await h.move(empty, { ms: 0 }); await h.idle(200)
    await h.pinchDown({ holdMs: 100 })
    const states = await h.playStates(h.hold(520))
    const holds = states.map((s) => s.hands[0]!.radialHold)
    const firstOpen = states.findIndex((s) => s.radial)
    expect(firstOpen, 'it opened').toBeGreaterThan(0)
    const nums = holds.slice(0, firstOpen).filter((x): x is number => x !== null)
    expect(nums.length).toBeGreaterThan(5)
    expect(nums.every((v, i) => i === 0 || v >= nums[i - 1]!), 'radialHold only grows').toBe(true)
    expect(nums.at(-1)!).toBeGreaterThan(0.8); expect(nums.at(-1)!).toBeLessThanOrEqual(1)
    expect(states.slice(0, firstOpen).some((s) => s.hands[0]!.cursorState === 'hold'), 'the ring (cursorState hold) shows during the hold').toBe(true)
    const r = states[firstOpen]!.radial!
    expect(r).toMatchObject({ context: 'canvas', level: 1, parent: null, phase: 'marking', source: 'hand', highlighted: null, targets: [] })
    expect(states[firstOpen]!.gestureMode).toBe('radial')
    expect(r.slices).toHaveLength(8)
    expect(r.origin.x).toBeCloseTo(empty.x, 0); expect(r.origin.y).toBeCloseTo(empty.y, 0)
    expect(r.centre).toEqual(r.origin)
  })

  test('radial-menu renders with its data attributes and 8 items, centre disc shows the highlighted slice label', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    const r = await holdOpen(app, empty)
    const menu = page.getByTestId('radial-menu')
    await expect(menu).toBeVisible()
    await expect(menu).toHaveAttribute('role', 'menu')
    await expect(menu).toHaveAttribute('data-context', 'canvas'); await expect(menu).toHaveAttribute('data-level', '1')
    await expect(menu).toHaveAttribute('data-phase', 'marking'); await expect(menu).toHaveAttribute('data-source', 'hand')
    await expect(page.getByTestId('radial-item')).toHaveCount(8)
    await expect(page.getByTestId('radial-item').first()).toHaveAttribute('role', 'menuitem')
    await aim(app, 'fit')
    await expect(page.getByTestId('radial-centre')).toContainText(slice(r, 'fit').label)
    await expect(page.locator('[data-testid="radial-item"][data-highlighted="true"]')).toHaveCount(1)
    await expect(page.locator('[data-testid="radial-item"][data-highlighted="true"]')).toHaveAttribute('data-slice', 'fit')
  })

  test('the normal pan runs during the hold (no added latency) and is reverted on open: camera restored exactly, no history, selection untouched', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    await page.evaluate(() => window.__hands.setCamera({ x: 100, y: 50, zoom: 1.5 })); await app.settle()
    const before = await app.state()
    const depth0 = before.history.canUndo
    const h = app.hands
    await h.move(empty, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.playStates(h.track([{ x: empty.x + 8, y: empty.y }], { pose: 'pinch' })) // 8 px ≤ holdMovePx 10: the pan starts
    expect((await app.state()).gestureMode).toBe('pan')
    expect((await app.state()).camera.x).not.toBe(before.camera.x)
    await h.pinchHold(500)
    const s = await app.state()
    expect(s.radial).not.toBeNull()
    expect(s.camera).toEqual(before.camera)
    expect(s.history.canUndo).toBe(depth0)
  })

  test('item context: the aim hit an item → it is selected, targets = [item]; already part of a multi-selection → targets = the selection', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [])
    let r = await holdOpen(app, ids.pos.b)
    expect(r).toMatchObject({ context: 'item', targets: [ids.b] })
    expect((await app.state()).selection).toEqual([ids.b])
    await app.page.keyboard.press('Escape')
    await release(app, 100)
    await select(app, [ids.a, ids.b])
    await app.hands.idle(100)
    r = await holdOpen(app, ids.pos.b)
    expect(r.context).toBe('item')
    expect(r.targets.slice().sort()).toEqual([ids.a, ids.b].sort())
  })

  test('the item is NOT moved by the hold and nothing is recorded in history when it opens', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    const before = byId((await app.state()).items, ids.c)
    const d0 = (await app.state()).history.undoLabel
    await holdOpen(app, ids.pos.c)
    const it = byId((await app.state()).items, ids.c)
    expect([it.x, it.y]).toEqual([before.x, before.y])
    expect((await app.state()).history.undoLabel).toBe(d0)
  })

  test('does NOT open: tap, release before 500 ms, > 10 px of motion (even if the hand comes back), a second hand pinching, a middle pinch', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    const h = app.hands
    const never = async (label: string, states: AppState[]) => expect(states.some((s) => s.radial), label).toBe(false)
    // tap
    await h.move(empty, { ms: 0 }); await h.idle(200)
    await never('tap', await h.playStates([...h.stay(90, { pose: 'pinch' }), ...h.stay(200, { pose: 'open' })]))
    // released at 400 ms
    await never('released at 400 ms', await h.playStates([...h.stay(400, { pose: 'pinch' }), ...h.stay(200, { pose: 'open' })]))
    // 14 px of motion at 150 ms, then back and hold still for 800 ms
    const away = { x: empty.x + 14, y: empty.y }
    await never('moved > 10 px then came back', await h.playStates([...h.stay(100, { pose: 'pinch' }), ...h.track([away], { pose: 'pinch' }), ...h.track([empty], { pose: 'pinch' }), ...h.hold(800), ...h.stay(200, { pose: 'open' })]))
    // second hand pinching while the first holds
    h.set('Left', { pose: 'open', x: 300, y: 560 })
    await h.play(h.hold(300))
    const sec = await h.playStates([...h.stay(100, { pose: 'pinch' }), ...h.stay(40, { hand: 'Left', pose: 'pinch' }), ...h.hold(700)])
    await never('a second hand engaged during the hold', sec)
    await h.playStates([...h.stay(100, { hand: 'Left', pose: 'open' }), ...h.stay(100, { pose: 'open' })])
    h.forget('Left')
    // middle pinch (zoom) instead of index pinch
    await h.idle(100)
    const mid = await h.playStates([...h.stay(900, { pose: 'middlePinch' }), ...h.stay(150, { pose: 'open' })])
    await never('middle pinch (one-hand zoom)', mid)
  })

  test('does NOT open: on chrome, with a modal open, while paused, with radial.enabled = false, in crop mode', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    const h = app.hands
    const tryHold = async (at: { x: number; y: number }) => {
      await h.dropHand(undefined, 3); await h.noHands(250)
      await h.move(at, { ms: 0 }); await h.idle(200)
      const st = await h.playStates([...h.stay(700, { pose: 'pinch' }), ...h.stay(150, { pose: 'open' })])
      return st.some((s) => s.radial)
    }
    expect(await tryHold(await (async () => { const r = (await page.getByTestId('btn-fit').boundingBox())!; return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()), 'on chrome').toBe(false)
    await page.keyboard.press('?'); await settleLayout(page)
    expect(await tryHold(empty), 'modal open').toBe(false)
    await page.keyboard.press('Escape'); await settleLayout(page)
    await page.evaluate(() => window.__hands.setPaused(true))
    expect(await tryHold(empty), 'paused').toBe(false)
    await page.evaluate(() => { window.__hands.setPaused(false); window.__hands.setTuning({ radial: { enabled: false } }) })
    expect(await tryHold(empty), 'radial.enabled = false').toBe(false)
    await page.evaluate(() => window.__hands.setTuning({ radial: { enabled: true } }))
    await select(app, [ids.b])
    await page.evaluate((id) => window.__hands.beginCrop(id), ids.b)
    expect(await tryHold(ids.pos.b), 'crop mode').toBe(false)
  })

  test('mouse: right button held still ≥ 500 ms opens it (source mouse, item under the pointer); a quick right click is still the context menu; a right drag still pans', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await page.mouse.move(ids.pos.b.x, ids.pos.b.y)
    await page.mouse.down({ button: 'right' })
    await page.waitForTimeout(650)
    const r = (await radial(app))!
    expect(r).toMatchObject({ source: 'mouse', context: 'item', phase: 'marking' })
    expect(r.targets).toEqual([ids.b])
    await page.mouse.up({ button: 'right' }) // dead zone → click phase for the mouse
    await expect.poll(async () => (await radial(app))?.phase).toBe('click')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('radial-menu')).toBeHidden()
    // quick right click → context menu
    await page.mouse.click(empty.x, empty.y, { button: 'right' })
    await expect(page.getByTestId('context-menu')).toBeVisible()
    await page.keyboard.press('Escape')
    // right drag before the hold → pan
    const cam0 = (await app.state()).camera
    await page.mouse.move(empty.x, empty.y); await page.mouse.down({ button: 'right' })
    await page.mouse.move(empty.x - 80, empty.y + 20, { steps: 6 })
    await page.waitForTimeout(650)
    expect(await radial(app), 'no radial after a drag').toBeNull()
    await page.mouse.up({ button: 'right' })
    expect((await app.state()).camera.x).not.toBe(cam0.x)
  })

  test('mouse: radial.mouse = false disables the right-button hold (keyboard still works)', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    await page.evaluate(() => window.__hands.setTuning({ radial: { mouse: false } }))
    await page.mouse.move(empty.x, empty.y); await page.mouse.down({ button: 'right' })
    await page.waitForTimeout(650)
    expect(await radial(app)).toBeNull()
    await page.mouse.up({ button: 'right' })
    await page.keyboard.press('Escape')
    await page.keyboard.press('r')
    expect(await radial(app)).not.toBeNull()
  })

  test('touch: one finger held still ≥ 500 ms opens it (source touch)', async ({ app, page, browserName }) => {
    test.skip(browserName !== 'chromium', 'raw touch events are only scriptable over CDP (Chromium)')
    await open(app)
    await seedThree(app)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: empty.x, y: empty.y }] })
    await page.waitForTimeout(650)
    const r = await radial(app)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    expect(r).toMatchObject({ source: 'touch', context: 'canvas', phase: 'marking' })
  })

  test('keyboard R / palette / openRadial: click phase, item context iff a selection exists, at the last pointer position, else the selection centre, else the viewport centre', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    const v = app.viewport()
    await select(app, [])
    await page.keyboard.press('r')
    let r = (await radial(app))!
    expect(r).toMatchObject({ source: 'keyboard', phase: 'click', context: 'canvas' })
    expect(r.origin.x).toBeCloseTo(v.width / 2, 0); expect(r.origin.y).toBeCloseTo(v.height / 2, 0)
    await page.keyboard.press('Escape')
    await select(app, [ids.b])
    await page.keyboard.press('r')
    r = (await radial(app))!
    expect(r.context).toBe('item')
    expect(r.origin.x).toBeCloseTo(ids.pos.b.x, 0); expect(r.origin.y).toBeCloseTo(ids.pos.b.y, 0)
    await page.keyboard.press('Escape')
    await select(app, [])
    await page.mouse.move(300, 560)
    await page.keyboard.press('r')
    r = (await radial(app))!
    expect(r.origin.x).toBeCloseTo(300, 0); expect(r.origin.y).toBeCloseTo(560, 0)
    await page.keyboard.press('Escape')
    await page.evaluate(() => window.__hands.openRadial({ x: 777, y: 333, context: 'canvas' }))
    r = (await radial(app))!
    expect(r).toMatchObject({ source: 'keyboard', phase: 'click', context: 'canvas' })
    expect(r.origin.x).toBeCloseTo(777, 0); expect(r.origin.y).toBeCloseTo(333, 0)
    await expect(page.getByTestId('radial-menu')).toHaveAttribute('data-phase', 'click')
  })
})

test.describe('geometry and highlighting (§12.4.2)', () => {
  test('slice tables: listRadial equals the contract for every context and submenu, angles i·2π/N', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [ids.b])
    const lr = (c: 'item' | 'canvas', p?: string) => page.evaluate(([c, p]) => window.__hands.listRadial(c as 'item' | 'canvas', (p ?? undefined) as string | undefined), [c, p ?? null] as const)
    const check = async (c: 'item' | 'canvas', p: string | undefined, rows: Row) => {
      const got = await lr(c, p)
      expect(got.map((s) => [s.id, s.kind]), `${c} ${p ?? 'level 1'}`).toEqual(rows)
      got.forEach((s, i) => expect(s.angle, `${s.id} angle`).toBeCloseTo((i * 2 * Math.PI) / rows.length, 6))
      for (const s of got) expect(typeof s.label).toBe('string')
    }
    await check('item', undefined, ITEM_L1); await check('item', 'more', ITEM_MORE)
    await check('canvas', undefined, CANVAS_L1); await check('canvas', 'add', CANVAS_ADD); await check('canvas', 'more', CANVAS_MORE)
  })

  test('dead zone (< 28 px: nothing highlighted), then all 8 directions pick the slice whose sector contains the angle', async ({ app }) => {
    await open(app)
    await seedThree(app)
    const r0 = await holdOpen(app, empty)
    const h = app.hands
    for (const d of [0, 90, 180, 270]) {
      await h.move(polar(r0.origin, d * D, 20), { ms: 0 })
      expect((await radial(app))!.highlighted, `inside the dead zone at ${d}°`).toBeNull()
    }
    for (const [i, s] of r0.slices.entries()) {
      await h.move(r0.origin, { ms: 0 })
      await h.move(polar(r0.origin, i * 45 * D, 60), { ms: 0 })
      expect((await radial(app))!.highlighted, `direction ${i * 45}°`).toBe(s.id)
    }
    await h.move(polar(r0.origin, 0, 29), { ms: 0 })
    expect((await radial(app))!.highlighted, '29 px is outside the dead zone').toBe(r0.slices[0]!.id)
  })

  test('hysteresis: a highlighted slice is kept until the angle is more than π/N + 8° (30.5°) from its centre — both directions', async ({ app }) => {
    await open(app)
    await seedThree(app)
    const r0 = await holdOpen(app, empty)
    const h = app.hands
    const at = async (deg: number) => { await h.move(polar(r0.origin, deg * D, 70), { ms: 0 }); return (await radial(app))!.highlighted }
    expect(await at(0)).toBe(r0.slices[0]!.id)
    expect(await at(24), '24° is already in slice 1’s sector (> 22.5°) but within 30.5° of slice 0').toBe(r0.slices[0]!.id)
    expect(await at(29)).toBe(r0.slices[0]!.id)
    expect(await at(33), '33° > 30.5°: slice 1').toBe(r0.slices[1]!.id)
    expect(await at(66), 'back to 66° (21° from slice 1’s centre)').toBe(r0.slices[1]!.id)
    expect(await at(16), '16° is 29° from slice 1’s centre → still 1').toBe(r0.slices[1]!.id)
    expect(await at(13), '13° is 32° from slice 1’s centre → slice 0').toBe(r0.slices[0]!.id)
  })

  test('a menu clamped to the viewport edge never pre-highlights: it is drawn inset but the direction is measured from the origin; moving 60 px still selects by direction', async ({ app }) => {
    await open(app)
    await seedThree(app)
    const v = app.viewport()
    const r = await holdOpen(app, { x: v.width - 30, y: 470 })
    expect(r.origin.x).toBeCloseTo(v.width - 30, 0)
    expect(r.centre.x, 'visual radius 132 + 8 stays inside').toBeLessThanOrEqual(v.width - 140 + 0.5)
    expect(r.centre.y).toBeCloseTo(470, 0)
    expect(r.highlighted).toBeNull()
    await app.hands.move(polar(r.origin, 0, 60), { ms: 0 }) // straight up from the ORIGIN
    expect((await radial(app))!.highlighted).toBe(r.slices[0]!.id)
    await app.hands.release({ holdMs: 100 })
    const l = await (async () => { await app.hands.dropHand(undefined, 3); await app.hands.noHands(250); return holdOpen(app, { x: 30, y: 470 }) })()
    expect(l.centre.x).toBeGreaterThanOrEqual(140 - 0.5)
    expect(l.highlighted).toBeNull()
  })

  test('disabled slices can be highlighted (shown aria-disabled) but never arm or run; releasing there closes the menu and completes the interrupted drag', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    await page.evaluate(() => { window.__hands.clearBoard(); window.__hands.setCamera({ x: 0, y: 0, zoom: 1 }) }); await app.settle()
    await page.evaluate(() => window.__hands.createBoard('Fresh')) // no history at all
    const r = await holdOpen(app, empty)
    expect(slice(r, 'undo').enabled).toBe(false)
    await aim(app, 'undo')
    await app.hands.idle(400)
    const hl = (await radial(app))!
    expect(hl.highlighted).toBe('undo')
    expect(hl.armed, 'a disabled slice never arms').toBeNull()
    await expect(page.locator('[data-testid="radial-item"][data-slice="undo"]')).toHaveAttribute('aria-disabled', 'true')
    const before = await app.state()
    await release(app)
    const after = await app.state()
    expect(after.radial, 'the menu closed').toBeNull()
    expect(after.history).toEqual(before.history)
    expect(after.items).toEqual(before.items)
  })

  test('enabled flags follow the selection: locked target → delete / rotate / scale / crop / arrange disabled, lock always enabled; two unlocked → arrange enabled; one → crop enabled', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    const lr = (p?: string) => page.evaluate((p) => window.__hands.listRadial('item', p ?? undefined), p ?? null)
    const en = (s: RadialSlice[], id: string) => s.find((x) => x.id === id)!.enabled
    await select(app, [ids.b])
    expect(en(await lr(), 'delete')).toBe(true); expect(en(await lr('more'), 'crop')).toBe(true); expect(en(await lr('more'), 'arrange'), 'arrange needs ≥ 2').toBe(false)
    await select(app, [ids.a, ids.b])
    expect(en(await lr('more'), 'arrange')).toBe(true); expect(en(await lr('more'), 'crop'), 'crop needs exactly one').toBe(false)
    await select(app, [ids.b]); await page.keyboard.press('l'); await app.settle()
    const L = await lr(), M = await lr('more')
    for (const id of ['delete', 'rotate', 'scale']) expect(en(L, id), `${id} on a locked item`).toBe(false)
    expect(en(M, 'crop')).toBe(false); expect(en(M, 'arrange')).toBe(false); expect(en(M, 'lock'), 'lock is always enabled').toBe(true)
  })
})

test.describe('committing (§12.4.3, marking phase)', () => {
  test('hand: a command slice ARMS after dwelling armMs (300) within armMovePx (12) — radial.armed, data-armed — and releasing while armed runs it, closes the menu, toasts its label, gestureMode → hover', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    await page.evaluate(() => window.__hands.setCamera({ x: 3000, y: 0, zoom: 0.4 })); await app.settle()
    const r = await holdOpen(app, empty)
    await aim(app, 'fit')
    expect((await radial(app))!.armed, 'not armed on arrival').toBeNull()
    await app.hands.idle(340)
    expect((await radial(app))!.armed).toBe('fit')
    await expect(page.locator('[data-testid="radial-item"][data-slice="fit"]')).toHaveAttribute('data-armed', 'true')
    await release(app)
    expect(await radial(app)).toBeNull()
    expect((await app.state()).gestureMode).toBe('hover')
    await app.page.evaluate(() => window.__hands.advanceMotion(3000))
    expect((await app.state()).camera.x).not.toBe(3000)
    await expect(toasts(app).first()).toContainText(slice(r, 'fit').label)
  })

  test('hand: moving more than 12 px restarts the arming; changing the highlight disarms', async ({ app }) => {
    await open(app)
    await seedThree(app)
    const r = await holdOpen(app, empty)
    const h = app.hands
    await aim(app, 'fit', 60)
    await h.idle(200) // 200 ms of the 300
    await h.move(polar(r.origin, 0, 76), { ms: 0 }) // 16 px further: restarts
    await h.idle(200)
    expect((await radial(app))!.armed, '200 ms since the restart: not armed').toBeNull()
    await h.idle(140)
    expect((await radial(app))!.armed).toBe('fit')
    await h.move(polar(r.origin, 90 * (Math.PI / 180), 60), { ms: 0 })
    expect((await radial(app))!.armed, 'a new highlight disarms').toBeNull()
  })

  test('hand: delete runs like any armed command (no confirmation toast any more): one undo step, with an Undo button; highlighted only 100 ms → released unarmed: no command, the interrupted drag completes (one "Move" step)', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    const b0 = byId((await app.state()).items, ids.b)
    await holdOpen(app, ids.pos.b)
    const o = (await radial(app))!.origin
    await aim(app, 'delete', 60, { ms: 0 }) // highlights on this frame
    await app.hands.idle(100) // 100 ms < armMs
    const cur = (await app.state()).hands[0]!.uiCursor
    await release(app, 100)
    let s = await app.state()
    expect(s.items, 'nothing deleted').toHaveLength(3)
    expect(s.radial).toBeNull()
    expect(s.history.undoLabel, 'the interrupted move was committed').toBe('Move')
    expect(byId(s.items, ids.b).x, 'moved by the hold-to-release displacement').toBeCloseTo(b0.x + (cur.x - o.x), 0)
    expect(s.regrab, 'no regrab window').toBeNull()
    await expect(toasts(app).filter({ hasText: /Hold on Delete/i })).toHaveCount(0)
    await page.evaluate(() => window.__hands.undo())
    await app.hands.dropHand(undefined, 2); await app.hands.noHands(400)
    await holdOpen(app, ids.pos.b)
    await arm(app, 'delete')
    await release(app)
    s = await app.state()
    expect(s.items).toHaveLength(2)
    await expect(toasts(app).first().getByRole('button', { name: /undo/i })).toBeVisible()
    expect(s.history.undoLabel).toBe('Delete')
    await page.evaluate(() => window.__hands.undo())
    expect((await app.state()).items).toHaveLength(3)
  })

  test('hand: release in the dead zone keeps the menu open in the click phase (chips are buttons); nothing runs', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    await holdOpen(app, empty)
    await app.hands.move(polar((await radial(app))!.origin, 0, 10), { ms: 50 })
    const before = await app.state()
    await release(app)
    const after = await app.state()
    expect(after.radial).toMatchObject({ phase: 'click', source: 'hand', level: 1 })
    expect(after.history).toEqual(before.history); expect(after.camera).toEqual(before.camera)
    await expect(page.getByTestId('radial-menu')).toHaveAttribute('data-phase', 'click')
  })

  test('hand: a scrub slice that ARMS starts the scrub on that frame; a submenu that arms opens level 2 at the cursor, still marking; select-area that arms starts the marquee; no push needed', async ({ app }) => {
    await open(app)
    await seedThree(app)
    await holdOpen(app, empty)
    await arm(app, 'zoom')
    let r = (await radial(app))!
    expect(r.phase).toBe('scrubbing'); expect((await app.state()).gestureMode).toBe('scrub')
    expect(r.scrub).toMatchObject({ id: 'zoom', input: 'horizontal' })
    await app.page.keyboard.press('Escape'); await release(app, 100); await app.hands.idle(200)
    await holdOpen(app, empty)
    await arm(app, 'add')
    r = (await radial(app))!
    expect(r).toMatchObject({ level: 2, parent: 'add', phase: 'marking', context: 'canvas' })
    expect(r.slices.map((s) => s.id)).toEqual(CANVAS_ADD.map(([id]) => id))
    const h = (await app.state()).hands[0]!.uiCursor
    expect(r.origin.x).toBeCloseTo(h.x, 0); expect(r.origin.y).toBeCloseTo(h.y, 0)
    await app.page.keyboard.press('Escape'); await release(app, 100); await app.hands.idle(200)
    await holdOpen(app, empty)
    await arm(app, 'select-area')
    const s = await app.state()
    expect(s.gestureMode).toBe('marquee'); expect(s.drag?.kind).toBe('marquee')
  })

  test('click phase (R): clicking a scrub chip latches it; clicking a submenu chip opens level 2 at the same centre', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    await select(app, []) // (seedThree leaves the last image selected → R would open the item menu)
    await page.keyboard.press('r')
    await page.locator('[data-testid="radial-item"][data-slice="zoom"]').click()
    expect(await radial(app)).toMatchObject({ phase: 'scrub-latched', scrub: { id: 'zoom' } })
    await page.keyboard.press('Escape')
    await page.keyboard.press('r')
    const c0 = (await radial(app))!.centre
    await page.locator('[data-testid="radial-item"][data-slice="more"]').click()
    const r = (await radial(app))!
    expect(r).toMatchObject({ level: 2, parent: 'more' })
    expect(r.centre.x).toBeCloseTo(c0.x, 0); expect(r.centre.y).toBeCloseTo(c0.y, 0)
    expect(r.slices.map((s) => s.id)).toEqual(CANVAS_MORE.map(([id]) => id))
  })

  test('drag-through (≥ 200 px, command slice or nothing): item context → the same `move` resumes from the original grab (item jumps under the cursor); canvas → pan', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    const it0 = byId((await app.state()).items, ids.c)
    await holdOpen(app, ids.pos.c)
    const o = (await radial(app))!.origin
    await aim(app, 'front', 215, { ms: 100 }) // 215 px toward `front` (→): a command slice
    let s = await app.state()
    expect(s.radial).toBeNull()
    expect(s.gestureMode).toBe('move')
    expect(s.drag).toMatchObject({ source: 'hand', kind: 'move' })
    const cur = s.hands[0]!.uiCursor
    const it = byId(s.items, ids.c)
    expect(it.x - it0.x).toBeCloseTo(cur.x - o.x, 0); expect(it.y - it0.y).toBeCloseTo(cur.y - o.y, 0)
    await app.hands.idle(150); await release(app)
    // canvas → pan
    const cam0 = (await app.state()).camera
    await app.hands.idle(200)
    await holdOpen(app, empty)
    const o2 = (await radial(app))!.origin
    await aim(app, 'redo', 215, { ms: 100 })
    s = await app.state()
    expect(s.radial).toBeNull(); expect(s.gestureMode).toBe('pan')
    expect(s.camera.x - cam0.x).toBeCloseTo(-(s.hands[0]!.uiCursor.x - o2.x), 0)
    await app.hands.idle(150); await release(app)
  })

  test('Esc closes at any phase; a running scrub is cancelled (values restored, no history)', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    const d0 = (await app.state()).history.undoLabel
    await holdOpen(app, ids.pos.b)
    await arm(app, 'opacity')
    await app.hands.move({ x: (await app.state()).hands[0]!.uiCursor.x - 100, y: (await app.state()).hands[0]!.uiCursor.y }, { ms: 100 })
    expect(byId((await app.state()).items, ids.b).opacity).toBeLessThan(1)
    await page.keyboard.press('Escape')
    expect(await radial(app)).toBeNull()
    expect(byId((await app.state()).items, ids.b).opacity).toBe(1)
    expect((await app.state()).history.undoLabel).toBe(d0)
    await release(app, 100)
    expect(byId((await app.state()).items, ids.b).opacity).toBe(1)
  })

  test('hand dropped: during marking the menu closes and nothing runs; during a scrub it commits', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    await holdOpen(app, ids.pos.b)
    await aim(app, 'duplicate')
    await app.hands.dropHand('Right', 2); await app.hands.noHands(700)
    expect(await radial(app)).toBeNull()
    expect((await app.state()).items).toHaveLength(3)
    await app.hands.move(ids.pos.b, { ms: 0 }); await app.hands.idle(200)
    await holdOpen(app, ids.pos.b)
    await arm(app, 'opacity')
    await app.hands.move({ x: (await app.state()).hands[0]!.uiCursor.x - 100, y: (await app.state()).hands[0]!.uiCursor.y }, { ms: 100 })
    await app.hands.dropHand('Right', 2); await app.hands.noHands(700)
    expect(await radial(app)).toBeNull()
    expect(byId((await app.state()).items, ids.b).opacity).toBeCloseTo(0.6, 2)
    expect((await app.state()).history.undoLabel).toBe('Opacity')
  })
})

test.describe('scrub slices (§12.4.5)', () => {
  /** open the item radial on b, push to `id` (≥ 96), return {origin} — the scrub starts at the push point */
  async function startScrub(app: App, ids: ThreeIds, id: string) {
    await holdOpen(app, ids.pos.b)
    await arm(app, id)
    expect((await radial(app))!.phase).toBe('scrubbing')
    return (await app.state()).hands[0]!.uiCursor
  }
  const dx = (app: App, from: { x: number; y: number }, d: number) => app.hands.move({ x: from.x + d, y: from.y }, { ms: 100 })

  test('opacity: v₀ + Δx·0.004 (250 px = the full range), same value for all targets, readout "Opacity 60 %", one undo step "Opacity"', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [ids.b])
    const depth0 = (await app.state()).history.undoLabel
    const from = await startScrub(app, ids, 'opacity')
    expect((await radial(app))!.scrub).toMatchObject({ id: 'opacity', input: 'horizontal', start: 1, value: 1 })
    await dx(app, from, -100)
    expect((await radial(app))!.scrub!.value).toBeCloseTo(0.6, 3)
    await expect(page.getByTestId('radial-scrub-value')).toContainText(/Opacity\s*60\s*%/)
    await expect(page.getByTestId('radial-scrub')).toHaveAttribute('data-kind', 'opacity')
    await dx(app, from, -400)
    expect((await radial(app))!.scrub!.value, 'clamped at 0.05').toBeCloseTo(0.05, 3)
    await dx(app, from, 100)
    expect((await radial(app))!.scrub!.value, 'clamped at 1').toBeCloseTo(1, 3)
    await dx(app, from, -100)
    await app.hands.idle(100); await release(app)
    expect(await radial(app)).toBeNull()
    expect(byId((await app.state()).items, ids.b).opacity).toBeCloseTo(0.6, 3)
    expect((await app.state()).history.undoLabel).toBe('Opacity')
    await page.evaluate(() => window.__hands.undo())
    expect(byId((await app.state()).items, ids.b).opacity).toBe(1)
    expect((await app.state()).history.undoLabel).toBe(depth0)
  })

  test('scale: exp(Δx·0.004) about the targets’ AABB centre, readout "Scale 149 %", one undo step "Scale"', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    const b0 = byId((await app.state()).items, ids.b)
    const from = await startScrub(app, ids, 'scale')
    await dx(app, from, 100)
    const val = (await radial(app))!.scrub!.value
    expect(val).toBeCloseTo(Math.exp(0.4), 3)
    await expect(page.getByTestId('radial-scrub-value')).toContainText(/Scale\s*149\s*%/)
    const live = byId((await app.state()).items, ids.b)
    expect(live.scale).toBeCloseTo(b0.scale * Math.exp(0.4), 3)
    expect([live.x, live.y]).toEqual([b0.x, b0.y])
    await app.hands.idle(100); await release(app)
    expect((await app.state()).history.undoLabel).toBe('Scale')
    expect(byId((await app.state()).items, ids.b).scale).toBeCloseTo(b0.scale * Math.exp(0.4), 3)
  })

  test('rotate by hand twist (default): Δ = roll − roll at scrub start, 15° detents (±3°); readout "Rotate +30°"; one undo step "Rotate"', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await startScrub(app, ids, 'rotate')
    expect((await radial(app))!.scrub).toMatchObject({ id: 'rotate', input: 'twist' })
    const h = app.hands
    const twist = async (deg: number) => { await h.playStates(h.stay(100, { pose: 'pinch', rotation: deg * D })); return (await radial(app))!.scrub!.value }
    expect((await app.state()).hands[0]!.twist, 'hands[i].twist = the hand roll').toBeCloseTo(0, 1)
    expect(await twist(20), '20° is > 3° from the 15° and 30° detents').toBeCloseTo(20 * D, 2)
    expect(await twist(28), '28° snaps to the 30° detent').toBeCloseTo(30 * D, 3)
    expect((await app.state()).hands[0]!.twist).toBeCloseTo(28 * D, 1)
    await expect(page.getByTestId('radial-scrub-value')).toContainText(/Rotate\s*\+30\s*°/)
    expect(await twist(-45)).toBeCloseTo(-45 * D, 3)
    expect(await twist(30)).toBeCloseTo(30 * D, 3)
    await h.idle(100); await release(app)
    expect((await app.state()).history.undoLabel).toBe('Rotate')
    expect(byId((await app.state()).items, ids.b).rotation).toBeCloseTo(30 * D, 3)
  })

  test('rotate with rotateInput = "dial": the cursor’s angle around the menu centre, relative to where the scrub started', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await page.evaluate(() => window.__hands.setTuning({ radial: { rotateInput: 'dial' } }))
    const from = await startScrub(app, ids, 'rotate')
    expect((await radial(app))!.scrub).toMatchObject({ id: 'rotate', input: 'dial' })
    const centre = (await radial(app))!.centre
    const a0 = angleOf(centre, from), r = Math.hypot(from.x - centre.x, from.y - centre.y)
    await app.hands.move(polar(centre, a0 + 30 * D, r), { ms: 100 })
    expect((await radial(app))!.scrub!.value).toBeCloseTo(30 * D, 2)
    await app.hands.idle(100); await release(app)
    expect(byId((await app.state()).items, ids.b).rotation).toBeCloseTo(30 * D, 2)
  })

  test('zoom (canvas): z₀·exp(Δx·0.005) about the menu centre (the world point under it stays), camera only — no history', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    const z0 = (await app.state()).camera.zoom
    const depth0 = (await app.state()).history.undoLabel
    await holdOpen(app, empty)
    const centre = (await radial(app))!.centre
    const w0 = await page.evaluate((c) => window.__hands.screenToWorld(c), centre)
    await arm(app, 'zoom')
    const from = (await app.state()).hands[0]!.uiCursor
    await dx(app, from, 100)
    expect((await app.state()).camera.zoom).toBeCloseTo(z0 * Math.exp(0.5), 3)
    await expect(page.getByTestId('radial-scrub-value')).toContainText(/Zoom\s*165\s*%/)
    const w1 = await page.evaluate((c) => window.__hands.screenToWorld(c), centre)
    expect(Math.hypot(w1.x - w0.x, w1.y - w0.y), 'the world point under the menu centre is fixed').toBeLessThan(0.5)
    await app.hands.idle(100); await release(app)
    expect((await app.state()).history.undoLabel).toBe(depth0)
    expect((await app.state()).camera.zoom).toBeCloseTo(z0 * Math.exp(0.5), 3)
  })

  test('latched scrub: Enter / arrows / done / cancel / the next canvas drag / a tap / Esc / 6 s idle', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [ids.b])
    const op = async () => byId((await app.state()).items, ids.b).opacity
    // R → 8 (opacity) → Enter, each key once the menu has reacted to the previous one (the menu opens / focuses asynchronously after a close)
    const latchOpacity = async (page: Page) => {
      await page.mouse.move(2, 2) // a resting pointer under a freshly opened menu would hover (and highlight) a chip a moment later
      await page.keyboard.press('r'); await expect.poll(async () => (await radial(app))?.phase).toBe('click')
      await page.keyboard.press('8'); await expect.poll(async () => (await radial(app))?.highlighted).toBe('opacity')
      await page.keyboard.press('Enter'); await expect.poll(async () => (await radial(app))?.phase).toBe('scrub-latched')
    }
    // keyboard: R → 8 (opacity) → Enter latches; ← ← = −0.10; Enter commits
    await latchOpacity(page)
    expect(await radial(app)).toMatchObject({ phase: 'scrub-latched', scrub: { id: 'opacity' } }) // (what `scrub.input` reads after an Enter latch is not specified: SPEC_GAPS round 2)
    await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft')
    expect((await radial(app))!.scrub!.value).toBeCloseTo(0.9, 3)
    await page.keyboard.press('Shift+ArrowLeft')
    expect((await radial(app))!.scrub!.value, 'Shift = 0.01').toBeCloseTo(0.89, 3)
    await page.keyboard.press('Enter')
    expect(await radial(app)).toBeNull(); expect(await op()).toBeCloseTo(0.89, 3)
    // done / cancel buttons
    await latchOpacity(page)
    await expect(page.getByTestId('radial-scrub-done')).toBeVisible(); await expect(page.getByTestId('radial-scrub-cancel')).toBeVisible()
    await page.keyboard.press('ArrowLeft')
    await page.getByTestId('radial-scrub-cancel').click()
    expect(await radial(app)).toBeNull(); expect(await op(), 'cancel: no change').toBeCloseTo(0.89, 3)
    await latchOpacity(page)
    await page.keyboard.press('ArrowLeft')
    await page.getByTestId('radial-scrub-done').click()
    expect(await radial(app)).toBeNull(); expect(await op()).toBeCloseTo(0.84, 3)
    // the next canvas left-drag scrubs from its own start point, release commits and closes
    await latchOpacity(page)
    await page.mouse.move(900, 600); await page.mouse.down(); await page.mouse.move(800, 600, { steps: 8 }); await page.mouse.up()
    expect(await radial(app)).toBeNull(); expect(await op()).toBeCloseTo(0.84 - 0.4, 2)
    // a tap on the canvas closes without change; Esc closes
    const o1 = await op()
    await latchOpacity(page)
    await page.mouse.click(900, 600)
    expect(await radial(app)).toBeNull(); expect(await op()).toBe(o1)
    await latchOpacity(page)
    await page.keyboard.press('Escape')
    expect(await radial(app)).toBeNull(); expect(await op()).toBe(o1)
    // time-out: hand-frame time (§12.4.5): without hand frames it stays open; the first hand frame ≥ 6000 ms later closes it, committing the key-step change
    await latchOpacity(page)
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(1200)
    expect(await radial(app), 'no hand frames: it stays open').not.toBeNull()
    await app.hands.move({ x: 1100, y: 600 }, { ms: 0 })
    await app.hands.idle(6200)
    expect(await radial(app), '6 s of hand frame time').toBeNull()
    expect(await op(), 'the key step was committed').toBeCloseTo(o1 - 0.05, 3)
  })
})

test.describe('slices run the same code path as the equivalent action (§12.4.4)', () => {
  interface Case { ctx: 'item' | 'canvas'; parent?: string; id: string; idx: number; n: number }
  const cases: Case[] = [
    ...ITEM_L1.flatMap(([id, kind], idx) => kind === 'command' ? [{ ctx: 'item' as const, id, idx, n: 8 }] : []),
    ...ITEM_MORE.map(([id], idx) => ({ ctx: 'item' as const, parent: 'more', id, idx, n: 8 })),
    ...CANVAS_L1.flatMap(([id, kind], idx) => kind === 'command' ? [{ ctx: 'canvas' as const, id, idx, n: 8 }] : []),
    ...CANVAS_ADD.flatMap(([id], idx) => id === 'add-files' ? [] : [{ ctx: 'canvas' as const, parent: 'add', id, idx, n: 4 }]),
    ...CANVAS_MORE.map(([id], idx) => ({ ctx: 'canvas' as const, parent: 'more', id, idx, n: 8 })),
  ]
  /** what the contract says the slice does when there is no action of the same id */
  const NO_ACTION: Record<string, string> = { 'select-more': 'select mode on, selection = targets' }

  interface Fp { items: number; layout: unknown; selection: number; camera: { x: number; y: number; zoom: number }; paused: boolean; selectMode: boolean; crop: boolean; snap: boolean; boardChanged: boolean; dialogs: string[] }

  async function prepare(app: App, c: Case): Promise<{ ids: ThreeIds; before: AppState; targets: string[] }> {
    const ids = await seedThree(app)
    await select(app, [])
    const page = app.page
    if (c.id === 'fit' || c.id === 'reset-view') await page.evaluate(() => window.__hands.setCamera({ x: 3000, y: 900, zoom: 0.4 }))
    if (c.id === 'redo') await page.evaluate(() => window.__hands.undo())
    if (c.id === 'next-board' || c.id === 'prev-board') await page.evaluate(() => window.__hands.createBoard('Second'))
    if (c.id === 'next-board' || c.id === 'prev-board') await page.evaluate(() => { window.__hands.clearBoard() })
    await app.settle()
    const targets = c.ctx === 'item' ? (c.id === 'arrange' ? [ids.a, ids.b] : [ids.b]) : []
    if (c.ctx === 'item') await select(app, targets) // the item menu's targets = the current selection
    return { ids, before: await app.state(), targets }
  }
  async function fingerprint(app: App, before: AppState): Promise<Fp> {
    await app.page.evaluate(() => window.__hands.advanceMotion(5000))
    await settleLayout(app.page, 500)
    const s = await app.state()
    const dialogs = await app.page.evaluate(() => Array.from(document.querySelectorAll('[role=dialog],[role=alertdialog]')).map((e) => e.getAttribute('data-testid') ?? e.getAttribute('aria-label') ?? '?').sort())
    const snap = await app.page.evaluate(() => window.__hands.getTuning().snap.enabled)
    const cam = (n: number) => Math.round(n * 1000) / 1000
    return {
      items: s.items.length, layout: layoutNoId(s.items).map((l) => JSON.stringify(l)).sort(), selection: s.selection.length,
      camera: { x: cam(s.camera.x), y: cam(s.camera.y), zoom: cam(s.camera.zoom) }, paused: s.paused, selectMode: s.selectMode, crop: s.cropId !== null, snap, boardChanged: s.boardId !== before.boardId, dialogs,
    }
  }
  async function viaRadial(app: App, c: Case, ids: ThreeIds) {
    const at = c.ctx === 'item' ? (c.id === 'arrange' ? ids.pos.b : ids.pos.b) : empty
    await holdOpen(app, at)
    expect((await radial(app))!.context).toBe(c.ctx)
    if (c.parent) {
      await arm(app, c.parent)
      expect((await radial(app))!.level).toBe(2)
    }
    const r = (await radial(app))!
    const sl = slice(r, c.id)
    expect(sl, `slice ${c.id} present at level ${r.level}`).toBeTruthy()
    expect(sl.angle).toBeCloseTo((c.idx * 2 * Math.PI) / c.n, 6)
    await arm(app, c.id)
    expect((await radial(app))!.highlighted).toBe(c.id)
    expect((await radial(app))!.armed).toBe(c.id)
    await release(app, 150)
  }

  for (const c of cases) {
    test(`${c.ctx}${c.parent ? ` › ${c.parent}` : ''} › ${c.id}: by hand = the same effect as runAction`, async ({ app, page }) => {
      await open(app)
      const actions = (await page.evaluate(() => window.__hands.listActions())).map((a) => a.id)
      const hasAction = actions.includes(c.id)
      expect(hasAction || c.id in NO_ACTION, `slice ${c.id} has an action of the same id or a documented special case`).toBe(true)
      // (A) through the radial
      const a = await prepare(app, c)
      expect(slice({ slices: await page.evaluate(([x, p]) => window.__hands.listRadial(x as 'item' | 'canvas', (p ?? undefined) as string | undefined), [c.ctx, c.parent ?? null] as const) } as RadialState, c.id).enabled, `${c.id} enabled in this scene`).toBe(true)
      await viaRadial(app, c, a.ids)
      const fa = await fingerprint(app, a.before)
      expect(await radial(app)).toBeNull()
      // (B) the same scene through the action
      await page.evaluate(() => localStorage.clear())
      await open(app)
      const b = await prepare(app, c)
      if (c.ctx === 'item') await select(app, b.targets)
      if (hasAction) await page.evaluate((id) => window.__hands.runAction(id), c.id)
      else { await page.evaluate(() => window.__hands.runAction('select-mode')) }
      const fb = await fingerprint(app, b.before)
      if (c.id === 'select-more') { expect(fa.selectMode).toBe(true); expect(fa.selection).toBe(1) }
      if (c.id === 'next-board' || c.id === 'prev-board') {
        // boards persist across the two scenarios (IndexedDB), so the board contents differ; compare the switch itself and the shell state
        expect({ ...fa, items: 0, layout: [], selection: 0, camera: fb.camera }, `${c.id}: radial vs action`).toEqual({ ...fb, items: 0, layout: [], selection: 0 })
        expect(fa.boardChanged).toBe(true)
      } else expect(fa, `${c.id}: radial vs action`).toEqual(fb)
    })
  }

  test('canvas › add › add-files by hand explains itself (needs a real click / key); with a real click in the click phase it opens the file chooser', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    await holdOpen(app, empty)
    await arm(app, 'add')
    await arm(app, 'add-files')
    await release(app)
    await expect(toasts(app).first()).toContainText(/Choosing files needs a click or a key press/i)
    // keyboard-opened: a real click on the slice opens the chooser
    await page.keyboard.press('Escape')
    await page.evaluate((p) => window.__hands.openRadial({ x: p.x, y: p.y, context: 'canvas' }), empty)
    await page.getByTestId('radial-item').nth(4).click() // add (submenu) in click phase → level 2
    await expect.poll(async () => (await radial(app))?.level).toBe(2)
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-testid="radial-item"][data-slice="add-files"]').click()])
    expect(chooser.isMultiple()).toBe(true)
  })
})

test.describe('click phase, keyboard navigation, focus, outside presses (§12.4.3, §12.4.6)', () => {
  test('click phase: slices are real buttons; a mouse click runs it, hover highlights; Backspace at level 2 returns to level 1', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [ids.b])
    await page.keyboard.press('r')
    await expect(page.getByTestId('radial-menu')).toHaveAttribute('data-phase', 'click')
    await page.getByTestId('radial-item').nth(0).click() // more → level 2
    await expect.poll(async () => (await radial(app))?.level).toBe(2)
    expect((await radial(app))!.parent).toBe('more')
    await page.keyboard.press('Backspace')
    expect((await radial(app))!.level).toBe(1)
    await page.getByTestId('radial-item').nth(1).hover()
    await expect(page.locator('[data-testid="radial-item"][data-slice="rotate"]')).toHaveAttribute('data-highlighted', 'true')
    await page.locator('[data-testid="radial-item"][data-slice="duplicate"]').click()
    expect(await radial(app)).toBeNull()
    expect((await app.state()).items).toHaveLength(4)
  })

  test('arrows highlight the slice in that direction, 1–8 pick an index, Enter / Space run, Esc closes, board hotkeys are inactive while open, focus goes in and returns', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [])
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('r')
    const menu = page.getByTestId('radial-menu')
    await expect(menu).toBeVisible()
    expect(await menu.evaluate((el) => el.contains(document.activeElement)), 'the menu takes focus').toBe(true)
    await page.keyboard.press('ArrowUp')
    expect((await radial(app))!.highlighted).toBe('fit')
    await page.keyboard.press('ArrowRight')
    expect((await radial(app))!.highlighted, 'from up, right → the ↗ / → neighbour').toMatch(/zoom|redo/)
    await page.keyboard.press('7')
    expect((await radial(app))!.highlighted).toBe('undo') // index 6
    await page.keyboard.press('1')
    expect((await radial(app))!.highlighted).toBe('fit')
    const cam0 = (await app.state()).camera
    await page.keyboard.press('0') // a board hotkey (100 %): inactive while the menu is open
    expect((await app.state()).camera).toEqual(cam0)
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    expect(await page.evaluate(() => document.activeElement === document.body || document.activeElement === document.documentElement), 'focus returns on close').toBe(true)
    await page.keyboard.press('r')
    await page.keyboard.press('6') // arrange-all
    await page.keyboard.press('Space')
    expect(await radial(app)).toBeNull()
  })

  test('a press outside the menu closes it and is consumed (does not reach the board: no selection change); `R` and Esc close it too', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [ids.a])
    await page.keyboard.press('r')
    await expect(page.getByTestId('radial-menu')).toBeVisible()
    await page.mouse.click(ids.pos.c.x, ids.pos.c.y) // an image outside the menu
    expect(await radial(app)).toBeNull()
    expect((await app.state()).selection, 'the click did not select the image under it').toEqual([ids.a])
    await page.keyboard.press('r'); await page.keyboard.press('r')
    expect(await radial(app), 'R toggles').toBeNull()
  })

  test('reduced motion: the menu appears instantly (no running animations on open)', async ({ app, page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await open(app)
    const ids = await seedThree(app)
    await select(app, [ids.b])
    await page.keyboard.press('r')
    // (the app's reduced-motion CSS clamps every duration to 0.01 ms, so the focus ring's outline transitions still exist as Animation objects: instant, not running motion)
    const n = await page.getByTestId('radial-menu').evaluate((el) => ({ own: el.getAnimations({ subtree: true }).filter((a) => Number(a.effect?.getComputedTiming().duration ?? 0) > 1).length, opacity: getComputedStyle(el).opacity }))
    expect(n.own, 'no animation longer than 1 ms').toBe(0)
    expect(n.opacity).toBe('1')
  })

  test('a hand click works on click-phase slices (they are [data-hand-target] chrome): R, then pinch the `duplicate` slice', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [ids.b])
    await page.keyboard.press('r')
    await settleLayout(page)
    const box = (await page.locator('[data-testid="radial-item"][data-slice="duplicate"]').boundingBox())!
    await app.hands.pinchClick({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
    await expect.poll(async () => (await app.state()).items.length).toBe(4)
  })
})

test.describe('scrub.input after a latch (§12.4.5, SPEC_GAPS 75)', () => {
  test('entering scrub-latched reads the input the next drag will use (horizontal); a key step reads keys', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [ids.b])
    await page.mouse.move(2, 2)
    await page.keyboard.press('r'); await expect.poll(async () => (await radial(app))?.phase).toBe('click')
    await page.keyboard.press('8'); await page.keyboard.press('Enter')
    await expect.poll(async () => (await radial(app))?.phase).toBe('scrub-latched')
    expect((await radial(app))!.scrub!.input).toBe('horizontal')
    await page.keyboard.press('ArrowLeft')
    expect((await radial(app))!.scrub!.input).toBe('keys')
  })
})
