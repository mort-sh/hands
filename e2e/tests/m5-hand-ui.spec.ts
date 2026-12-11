// The hand cursor operates the chrome (TEST_API §12.2): targeting, magnet + hysteresis, press / drag / release with capture, click slop,
// scroll, modal dialogs, reach, cursor layer. EVERYTHING goes through `pushFrame` (the production pipeline) — a real "hand click" is a
// hover, a pinch for ~90 ms and an open hand, exactly what `HandDriver.pinchClick` plays. Product defaults throughout (`hand: 'default'`).
import { test, expect } from '../lib/fixtures'
import type { App } from '../lib/fixtures'
import { distToRect, line } from '../lib/paths'
import { addAt, byId, seedThree } from '../lib/scene'
import type { ThreeIds } from '../lib/scene'
import { TOAST } from '../lib/testids'
import {
  centreOf, centreOfLocator, chromeTargets, clearEvents, HAND_POINTER_ID, handClick, handEvents, handUiState, hoverTestid, nearestTarget, recordEvents, rectOf, settleLayout,
} from '../lib/ui'
import type { ChromeTarget } from '../lib/types'

const open = async (app: App, o: { viewport?: { width: number; height: number }; smoothing?: boolean } = {}) => {
  await app.open({ hand: 'default', ...(o.viewport ? { viewport: o.viewport } : {}) })
  if (o.smoothing !== true) await app.exactCursor()
}
const handUi = (app: App) => handUiState(app.page)
const seed3 = async (app: App) => { const ids = await seedThree(app); await app.page.evaluate(() => window.__hands.select([])); await app.settle(); return ids }
const select = async (app: App, ids: string[]) => { await app.page.evaluate((ids) => window.__hands.select(ids), ids); await app.settle() }
const isOpen = (app: App, testid: string) => expect(app.page.getByTestId(testid)).toBeVisible()

test.describe('targeting and events (§12.2.3)', () => {
  test('hovering a control targets it: handUi.target, data-hand-hover, hand-target-ring, cursorState — and leaving clears all of it', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    const c = await hoverTestid(app, 'btn-fit')
    const s = await app.state()
    expect(s.handUi).toMatchObject({ over: true, pressed: false, modal: false, target: { testid: 'btn-fit', role: 'button' } })
    expect(s.handUi.target!.name).toMatch(/fit/i)
    expect(s.handUi.handId).toBe(s.hands[0]!.id)
    expect(s.hands[0]!.cursorState).toBe('target')
    expect(s.hands[0]!.hoverItemId, 'no image outline under chrome').toBeNull()
    expect(s.hands[0]!.uiCursor.x).toBeCloseTo(c.x, 2); expect(s.hands[0]!.uiCursor.y).toBeCloseTo(c.y, 2)
    await expect(page.getByTestId('btn-fit')).toHaveAttribute('data-hand-hover', 'true')
    await expect(page.getByTestId('hand-target-ring')).toHaveAttribute('data-target-testid', 'btn-fit')
    // leave to empty canvas
    await app.hands.move({ x: 640, y: 420 }, { ms: 150 }); await app.hands.idle(100)
    const t = await app.state()
    expect(t.handUi.over).toBe(false)
    expect(t.handUi.target).toBeNull()
    await expect(page.getByTestId('btn-fit')).not.toHaveAttribute('data-hand-hover', 'true')
    await expect(page.getByTestId('hand-target-ring'), 'the ring is gone (absent or hidden)').toBeHidden()
  })

  test('hand events carry the hand pointer id and are dispatched over → enter → move, then out → leave on exit', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await recordEvents(page)
    await hoverTestid(app, 'btn-fit')
    const types = (await handEvents(page)).map((e) => `${e.type}:${e.testid}`)
    expect(types).toContain('pointerover:btn-fit')
    expect(types).toContain('pointerenter:btn-fit')
    expect(types).toContain('pointermove:btn-fit')
    expect(types).toContain('mouseover:btn-fit')
    const first = (await handEvents(page, 'pointerover')).find((e) => e.testid === 'btn-fit')!
    expect(first).toMatchObject({ pointerId: HAND_POINTER_ID, pointerType: 'mouse', trusted: false })
    await clearEvents(page)
    await app.hands.move({ x: 640, y: 420 }, { ms: 150 }); await app.hands.idle(100)
    const left = (await handEvents(page)).map((e) => `${e.type}:${e.testid}`)
    expect(left).toContain('pointerout:btn-fit')
    expect(left).toContain('pointerleave:btn-fit')
  })

  test('a hand click is pointerdown → mousedown → pointerup → mouseup → click(detail 1) on the target, and does NOT focus it (§12.2.5 step 1), modality "pointer"', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await hoverTestid(app, 'btn-fit')
    await recordEvents(page)
    await app.hands.pinchDown({ holdMs: 90 })
    expect((await app.state()).handUi, 'while pressed').toMatchObject({ pressed: true })
    expect((await app.state()).hands[0]).toMatchObject({ uiCaptured: true, cursorState: 'pressed' })
    await expect(page.getByTestId('btn-fit')).toHaveAttribute('data-hand-active', 'true')
    await app.hands.release({ holdMs: 150 })
    const ev = (await handEvents(page)).filter((e) => ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].includes(e.type))
    expect(ev.map((e) => e.type)).toEqual(['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'])
    expect(ev.every((e) => e.testid === 'btn-fit' && e.pointerType === 'mouse' || e.type === 'click' || e.type === 'mousedown' || e.type === 'mouseup')).toBe(true)
    expect(ev.at(-1)).toMatchObject({ type: 'click', testid: 'btn-fit', detail: 1 })
    await expect(page.getByTestId('btn-fit'), 'a hand click leaves focus where it was').not.toBeFocused()
    expect(await page.evaluate(() => document.activeElement === document.body), 'focus stays on <body>').toBe(true)
    await expect(page.locator('html')).toHaveAttribute('data-modality', 'pointer')
    await expect(page.getByTestId('btn-fit')).not.toHaveAttribute('data-hand-active', 'true')
    expect((await app.state()).handUi.pressed).toBe(false)
  })

  test('pointer events are dispatched inside the target: a cursor 18 px outside the control dispatches at the nearest point of its rect inset by 2 px', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    const r = await rectOf(page, 'btn-fit')
    // find a side where the point 18 px away is nearer to btn-fit than to anything else
    const targets = await chromeTargets(page)
    const sides = [{ x: r.x + r.width / 2, y: r.y - 18 }, { x: r.x + r.width / 2, y: r.y + r.height + 18 }, { x: r.x - 18, y: r.y + r.height / 2 }, { x: r.x + r.width + 18, y: r.y + r.height / 2 }]
    const p = sides.find((s) => s.y >= 0 && s.y < 799 && nearestTarget(targets, s)?.t.testid === 'btn-fit' && (nearestTarget(targets.filter((t) => t.testid !== 'btn-fit'), s)?.d ?? 99) > 20)
    expect(p, 'a point 18 px from btn-fit that no other control is nearer to').toBeTruthy()
    await recordEvents(page)
    await app.hands.hoverAt(p!)
    expect((await handUi(app)).target?.testid).toBe('btn-fit')
    const mv = (await handEvents(page, 'pointermove')).filter((e) => e.testid === 'btn-fit').at(-1)!
    expect(mv.x).toBeGreaterThanOrEqual(r.x + 2 - 0.01); expect(mv.x).toBeLessThanOrEqual(r.x + r.width - 2 + 0.01)
    expect(mv.y).toBeGreaterThanOrEqual(r.y + 2 - 0.01); expect(mv.y).toBeLessThanOrEqual(r.y + r.height - 2 + 0.01)
  })

  /** Right appears first (track id 1), Left second; both are parked on empty canvas */
  async function twoHandsParked(app: App) {
    await open(app)
    await seed3(app)
    const fit = await centreOf(app.page, 'btn-fit'), cam = await centreOf(app.page, 'btn-camera')
    const h = app.hands
    await h.move({ x: 640, y: 420 }, { hand: 'Right', ms: 0 }); await h.idle(100)
    await h.move({ x: 700, y: 420 }, { hand: 'Left', ms: 0 }); await h.idle(100)
    const id = async (who: 'Left' | 'Right') => (await app.state()).hands.find((x) => x.handedness === who)!.id
    return { h, fit, cam, id }
  }

  test('UI pointer ownership: only the hand over chrome owns it; both arriving over chrome on the same frame → the lower track id', async ({ app }) => {
    const { h, fit, cam, id } = await twoHandsParked(app)
    h.set('Left', { x: fit.x, y: fit.y }); await h.play(h.hold(150))
    expect((await app.state()).handUi.handId, 'only Left is over chrome').toBe(await id('Left'))
    h.set('Left', { x: 700, y: 420 }); await h.play(h.hold(150))
    expect((await app.state()).handUi.handId, 'nobody over chrome').toBeNull()
    h.set('Right', { x: cam.x, y: cam.y }); h.set('Left', { x: fit.x, y: fit.y }); await h.play(h.hold(200))
    expect((await app.state()).handUi.handId, 'both over chrome at once → the lower track id (Right appeared first)').toBe(await id('Right'))
  })

  test('UI pointer ownership: with both hands over chrome the dominantHand one owns the pointer (§12.2.3)', async ({ app }) => {
    const { h, fit, cam, id } = await twoHandsParked(app)
    await app.page.evaluate(() => window.__hands.setTuning({ dominantHand: 'Left' }))
    h.set('Right', { x: cam.x, y: cam.y }); h.set('Left', { x: fit.x, y: fit.y }); await h.play(h.hold(200))
    expect((await app.state()).handUi.handId, 'both over chrome, dominant Left (the lower id is Right)').toBe(await id('Left'))
    await app.page.evaluate(() => window.__hands.setTuning({ dominantHand: 'Right' }))
    await h.play(h.hold(100))
    expect((await app.state()).handUi.handId, 'dominant switched to Right').toBe(await id('Right'))
  })

  test('UI pointer ownership rule 3 (\'either\'): the owner keeps the pointer while it stays over chrome — a second hand drifting over the bars never steals it', async ({ app }) => {
    const { h, fit, cam, id } = await twoHandsParked(app)
    h.set('Left', { x: fit.x, y: fit.y }); await h.play(h.hold(150))
    expect((await app.state()).handUi.handId).toBe(await id('Left'))
    h.set('Right', { x: cam.x, y: cam.y }); await h.play(h.hold(150))
    const s = await app.state()
    expect(s.handUi.handId, 'Right (lower id) is a candidate but Left owns').toBe(await id('Left'))
    expect(s.handUi.target?.testid).toBe('btn-fit')
  })

  test('UI pointer ownership rule 4: the other hand takes the pointer by PINCHING over chrome and presses what it aimed at; with the dominant hand as owner the pinch is swallowed', async ({ app, page }) => {
    const { h, fit, cam, id } = await twoHandsParked(app)
    h.set('Left', { x: fit.x, y: fit.y }); h.set('Right', { x: cam.x, y: cam.y }); await h.play(h.hold(150))
    expect((await app.state()).handUi.handId, 'both arrived together: lower id').toBe(await id('Right'))
    await recordEvents(page)
    await h.pinchDown({ hand: 'Left', holdMs: 100 })
    let s = await app.state()
    expect(s.handUi.handId, 'Left pinched over chrome → Left owns').toBe(await id('Left'))
    expect(s.handUi.pressed).toBe(true)
    expect((await handEvents(page, 'pointerdown')).map((e) => e.testid)).toEqual(['btn-fit'])
    await h.release({ hand: 'Left', holdMs: 200 })
    // dominant Right: it owns whenever it is over chrome; Left's pinch is swallowed (no press, no event)
    await page.evaluate(() => window.__hands.setTuning({ dominantHand: 'Right' }))
    await h.play(h.hold(100))
    await clearEvents(page)
    await h.pinchDown({ hand: 'Left', holdMs: 100 })
    s = await app.state()
    expect(s.handUi.handId, 'Right is dominant and over chrome').toBe(await id('Right'))
    expect(s.handUi.pressed, 'Left\'s pinch is swallowed').toBe(false)
    expect(await handEvents(page, 'pointerdown')).toEqual([])
  })

  test('UI pointer ownership rule 5: the owner leaving chrome hands the pointer to the other candidate on that same frame', async ({ app }) => {
    const { h, fit, cam, id } = await twoHandsParked(app)
    h.set('Left', { x: fit.x, y: fit.y }); await h.play(h.hold(150))
    h.set('Right', { x: cam.x, y: cam.y }); await h.play(h.hold(150))
    expect((await app.state()).handUi.handId).toBe(await id('Left'))
    h.set('Left', { x: 700, y: 420 })
    const st = await h.playStates(h.hold(1))
    expect(st[0]!.handUi.handId, 'on the frame Left leaves').toBe(await id('Right'))
    expect(st[0]!.handUi.target?.testid).toBe('btn-camera')
  })

  test('UI pointer ownership: the pressing hand keeps the pointer while the other hand hovers another control', async ({ app }) => {
    const { h, fit, cam, id } = await twoHandsParked(app)
    h.set('Left', { x: fit.x, y: fit.y }); await h.play(h.hold(150))
    await h.pinchDown({ hand: 'Left', holdMs: 100 })
    h.set('Right', { x: cam.x, y: cam.y }); await h.play(h.hold(150))
    const s = await app.state()
    expect(s.handUi.pressed).toBe(true)
    expect(s.handUi.handId, 'Left presses; Right (lower id) hovers chrome').toBe(await id('Left'))
  })

  test('disabled controls are not targets, and getChromeTargets lists enabled ones with role, layer and a rect that matches the DOM', async ({ app, page }) => {
    await open(app)
    const t = await chromeTargets(page)
    expect(t.find((x) => x.testid === 'btn-undo'), 'btn-undo is disabled on an empty history').toBeUndefined()
    const fit = t.find((x) => x.testid === 'btn-fit')
    expect(fit).toMatchObject({ role: 'button', layer: 'base' })
    const box = (await page.getByTestId('btn-fit').boundingBox())!
    expect(Math.abs(fit!.rect.x - box.x)).toBeLessThan(1.5); expect(Math.abs(fit!.rect.width - box.width)).toBeLessThan(1.5)
    expect(Math.abs(fit!.rect.y - box.y)).toBeLessThan(1.5); expect(Math.abs(fit!.rect.height - box.height)).toBeLessThan(1.5)
    // hovering the disabled control targets nothing (no target on btn-undo)
    const c = await centreOf(page, 'btn-undo')
    await app.hands.hoverAt(c)
    expect((await handUi(app)).target?.testid).not.toBe('btn-undo')
  })

  test('paused or handUi.enabled = false: no UI pointer, no clicks (cursorState paused on pause)', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await page.evaluate(() => window.__hands.setPaused(true))
    await hoverTestid(app, 'btn-help')
    expect(await handUi(app)).toMatchObject({ over: false, target: null, handId: null })
    expect((await app.state()).hands[0]!.cursorState).toBe('paused')
    await app.hands.pinchDown({ holdMs: 90 }); await app.hands.release({ holdMs: 150 })
    await expect(page.getByTestId('help-sheet')).toBeHidden()
    await page.evaluate(() => { window.__hands.setPaused(false); window.__hands.setTuning({ handUi: { enabled: false } }) })
    await hoverTestid(app, 'btn-help')
    expect((await handUi(app)).target).toBeNull()
    await app.hands.pinchDown({ holdMs: 90 }); await app.hands.release({ holdMs: 150 })
    await expect(page.getByTestId('help-sheet')).toBeHidden()
  })

  test('hovering long enough (real time) opens the control’s tooltip, like a mouse', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    const h = app.newDriver({ realtime: true })
    const c = await centreOf(page, 'btn-fit')
    await h.move(c, { ms: 100 })
    await h.idle(1500)
    await expect(page.getByRole('tooltip').first()).toBeVisible()
  })

  test('Radix menu items highlight from the hand’s pointermove (a hovered item is highlighted before any press)', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await handClick(app, 'btn-add')
    await isOpen(app, 'menu-add-url'); await settleLayout(page)
    await hoverTestid(app, 'menu-add-url')
    await expect(page.getByTestId('menu-add-url')).toHaveAttribute('data-highlighted', '')
    expect((await handUi(app)).target).toMatchObject({ testid: 'menu-add-url', role: 'menuitem' })
  })
})

test.describe('the hand clicks every kind of chrome (the user-reported failure)', () => {
  // toolbar + top bar: [testid, what happens]
  const TOOLBAR: Array<{ id: string; setup?: (app: App) => Promise<void>; expectOpen?: string; check?: (app: App) => Promise<void> }> = [
    { id: 'btn-add', expectOpen: 'menu-add-url' },
    { id: 'btn-fit', setup: async (app) => { await app.page.evaluate(() => window.__hands.setCamera({ x: 4000, y: 0, zoom: 0.3 })) }, check: async (app) => { await expect.poll(async () => (await app.state()).camera.x).not.toBe(4000) } },
    { id: 'btn-undo', check: async (app) => { await expect.poll(async () => (await app.state()).items.length).toBe(2) } },
    { id: 'btn-redo', setup: async (app) => { await app.page.evaluate(() => window.__hands.undo()); await app.settle() }, check: async (app) => { await expect.poll(async () => (await app.state()).items.length).toBe(3) } },
    { id: 'zoom-indicator', expectOpen: 'menu-zoom-100' },
    { id: 'btn-camera', expectOpen: 'camera-consent' },
    { id: 'btn-gestures-pause', check: async (app) => { await expect.poll(async () => (await app.state()).paused).toBe(true); await expect(app.page.getByTestId('btn-gestures-pause')).toHaveAttribute('aria-pressed', 'true') } },
    { id: 'btn-help', expectOpen: 'help-sheet' },
    { id: 'board-menu', expectOpen: 'menu-board-new' },
  ]
  for (const c of TOOLBAR) {
    test(`toolbar / top bar: ${c.id}`, async ({ app }) => {
      await open(app)
      await seed3(app)
      await c.setup?.(app)
      await handClick(app, c.id)
      if (c.expectOpen) await isOpen(app, c.expectOpen)
      await c.check?.(app)
    })
  }

  // selection bar: [button, selection, effect]
  const BAR: Array<{ id: string; pick: 'a' | 'b' | 'c' | 'ab'; check: (app: App, ids: ThreeIds) => Promise<void> }> = [
    { id: 'btn-duplicate', pick: 'b', check: async (app) => { await expect.poll(async () => (await app.state()).items.length).toBe(4) } },
    { id: 'btn-flip-h', pick: 'b', check: async (app, ids) => { await expect.poll(async () => byId((await app.state()).items, ids.b).flipX).toBe(true) } },
    { id: 'btn-flip-v', pick: 'b', check: async (app, ids) => { await expect.poll(async () => byId((await app.state()).items, ids.b).flipY).toBe(true) } },
    { id: 'btn-bring-front', pick: 'a', check: async (app, ids) => { await expect.poll(async () => byId((await app.state()).items, ids.a).z).toBe(2) } },
    { id: 'btn-send-back', pick: 'c', check: async (app, ids) => { await expect.poll(async () => byId((await app.state()).items, ids.c).z).toBe(0) } },
    { id: 'btn-lock', pick: 'b', check: async (app, ids) => { await expect.poll(async () => byId((await app.state()).items, ids.b).locked).toBe(true) } },
    { id: 'btn-grayscale', pick: 'b', check: async (app, ids) => { await expect.poll(async () => byId((await app.state()).items, ids.b).grayscale).toBe(true) } },
    { id: 'btn-delete', pick: 'b', check: async (app) => { await expect.poll(async () => (await app.state()).items.length).toBe(2) } },
    { id: 'btn-crop', pick: 'b', check: async (app, ids) => { await expect.poll(async () => (await app.state()).cropId).toBe(ids.b) } },
    { id: 'btn-arrange', pick: 'ab', check: async (app) => { await isOpen(app, 'menu-align-left') } },
    { id: 'btn-opacity', pick: 'b', check: async (app) => { await isOpen(app, 'opacity-slider') } },
  ]
  for (const c of BAR) {
    test(`selection bar: ${c.id}`, async ({ app }) => {
      await open(app)
      const ids = await seed3(app)
      await select(app, c.pick === 'ab' ? [ids.a, ids.b] : [ids[c.pick]])
      await expect(app.page.getByTestId('selection-bar')).toBeVisible()
      await settleLayout(app.page, 120)
      await handClick(app, c.id)
      await c.check(app, ids)
    })
  }

  test('top-bar and board-menu items: rename, new board, settings, palette (a menu opens, the hand moves onto an item and presses it)', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    const chain = async (...tids: string[]) => { for (const t of tids) { await handClick(app, t); await settleLayout(page) } }
    await chain('board-menu', 'menu-board-rename')
    await isOpen(app, 'rename-dialog'); await page.keyboard.press('Escape'); await expect(page.getByTestId('rename-dialog')).toBeHidden()
    await chain('board-menu', 'menu-settings')
    await isOpen(app, 'settings-dialog'); await page.keyboard.press('Escape'); await expect(page.getByTestId('settings-dialog')).toBeHidden()
    await chain('board-menu', 'menu-palette')
    await isOpen(app, 'command-palette'); await page.keyboard.press('Escape'); await expect(page.getByTestId('command-palette')).toBeHidden()
    const before = (await page.evaluate(() => window.__hands.listBoards())).length
    await chain('board-menu', 'menu-board-new')
    await expect.poll(async () => (await page.evaluate(() => window.__hands.listBoards())).length).toBe(before + 1)
  })

  test('zoom menu: pinch the indicator, move onto "100 %", pinch → zoom 100 %; add menu → URL dialog', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await page.evaluate(() => window.__hands.setCamera({ x: 0, y: 0, zoom: 0.5 })); await app.settle()
    await handClick(app, 'zoom-indicator'); await settleLayout(page)
    await handClick(app, 'menu-zoom-100')
    await expect.poll(async () => (await app.state()).camera.zoom).toBeCloseTo(1, 2)
    await handClick(app, 'btn-add'); await settleLayout(page)
    await handClick(app, 'menu-add-url')
    await isOpen(app, 'url-dialog')
  })

  test('settings: tabs, a switch, a slider (pinch-drag, captured), a Radix select and its option, the reset button, the close button', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await page.keyboard.press('ControlOrMeta+,')
    await isOpen(app, 'settings-dialog'); await settleLayout(page)
    // tabs (Radix Tabs activate on mousedown)
    await handClick(app, 'settings-tab-tracking'); await settleLayout(page)
    await expect(page.getByTestId('settings-tab-tracking')).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByTestId('settings-dialog')).toContainText(/Tracking settings/)
    // slider: press the thumb, drag right 150 px
    const thumb = page.getByTestId('setting-cursor-speed').getByRole('slider')
    const t0 = (await page.evaluate(() => window.__hands.getTuning())).cursorSpeed
    const c = await centreOfLocator(thumb)
    await app.hands.hoverAt(c)
    await app.hands.pinchDown({ holdMs: 100 })
    const states = await app.hands.playStates(app.hands.track(line(c, { x: c.x + 150, y: c.y }, 10), { pose: 'pinch' }))
    expect(states.some((s) => s.handUi.captured && s.handUi.pressed), 'the slider captured the press').toBe(true)
    expect(states.every((s) => s.gestureMode === 'hover'), 'the board never moved while a slider was dragged').toBe(true)
    await app.hands.idle(100); await app.hands.release({ holdMs: 150 })
    expect((await page.evaluate(() => window.__hands.getTuning())).cursorSpeed, 'the slider followed the hand').toBeGreaterThan(t0)
    // reset button
    await handClick(app, 'settings-reset')
    await expect.poll(async () => (await page.evaluate(() => window.__hands.getTuning())).cursorSpeed).toBe(t0)
    // Gestures tab: a select → listbox → option
    await handClick(app, 'settings-tab-gestures'); await settleLayout(page)
    await handClick(app, 'pose-action-point'); await settleLayout(page)
    await expect(page.getByRole('listbox')).toBeVisible()
    const opt = await centreOfLocator(page.getByRole('option', { name: /duplicate/i }))
    await app.hands.pinchClick(opt)
    await expect.poll(async () => (await page.evaluate(() => window.__hands.getTuning())).poseActions.point).toBe('duplicate')
    // Display tab: a switch
    await handClick(app, 'settings-tab-display'); await settleLayout(page)
    const snap0 = (await page.evaluate(() => window.__hands.getTuning())).snap.enabled
    await handClick(app, 'setting-snap')
    await expect.poll(async () => (await page.evaluate(() => window.__hands.getTuning())).snap.enabled).toBe(!snap0)
    // close button
    const close = await centreOfLocator(page.getByTestId('settings-dialog').getByRole('button', { name: /close/i }).first())
    await app.hands.pinchClick(close)
    await expect(page.getByTestId('settings-dialog')).toBeHidden()
  })

  test('command palette: the hand presses a row (cmdk item)', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    const snap0 = (await page.evaluate(() => window.__hands.getTuning())).snap.enabled
    await page.keyboard.press('ControlOrMeta+k')
    await isOpen(app, 'command-palette'); await settleLayout(page)
    await handClick(app, 'cmd-snap')
    await expect.poll(async () => (await page.evaluate(() => window.__hands.getTuning())).snap.enabled).toBe(!snap0)
    await expect(page.getByTestId('command-palette')).toBeHidden()
  })

  test('help sheet: switch tabs by hand, start the tour, close with the close button', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await page.keyboard.press('?')
    await isOpen(app, 'help-sheet'); await settleLayout(page)
    await handClick(app, 'help-tab-reference')
    await expect(page.getByTestId('help-tab-reference')).toHaveAttribute('aria-selected', 'true')
    await handClick(app, 'help-tab-tutorial')
    await expect(page.getByTestId('help-tab-tutorial')).toHaveAttribute('aria-selected', 'true')
    await handClick(app, 'tutorial-start-tour')
    await isOpen(app, 'coach')
    await expect(page.getByTestId('help-sheet')).toBeHidden()
    await page.keyboard.press('?'); await isOpen(app, 'help-sheet'); await settleLayout(page)
    const close = await centreOfLocator(page.getByTestId('help-sheet').getByRole('button', { name: /close/i }).first())
    await app.hands.pinchClick(close)
    await expect(page.getByTestId('help-sheet')).toBeHidden()
  })

  test('coach: the hand presses next and close', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await page.evaluate(() => window.__hands.runAction('tutorial'))
    await isOpen(app, 'coach'); await settleLayout(page)
    await recordEvents(page)
    await handClick(app, 'coach-next')
    expect((await handEvents(page, 'click')).map((e) => e.testid)).toContain('coach-next')
    await handClick(app, 'coach-close')
    await expect(page.getByTestId('coach')).toBeHidden()
  })

  test('a toast’s action button runs when pinched (Undo of a pose action)', async ({ app, page }) => {
    await open(app)
    const ids = await seed3(app)
    await page.evaluate(() => window.__hands.setTuning({ poseActions: { point: 'duplicate' } }))
    await select(app, [ids.b])
    const h = app.hands
    await h.move({ x: 1100, y: 330 }, { ms: 0 }); await h.idle(150)
    await h.holdPose('point', 700) // pose hold (600 ms) fires "Duplicate"
    await expect.poll(async () => (await app.state()).items.length).toBe(4)
    const undo = page.getByTestId('toast-pose-action').getByRole('button', { name: /undo/i })
    await expect(undo).toBeVisible()
    await h.holdPose('open', 100)
    const c = await centreOfLocator(undo)
    await h.pinchClick(c)
    await expect.poll(async () => (await app.state()).items.length).toBe(3)
  })

  test('the empty-state buttons (base layer) are clickable by hand', async ({ app, page }) => {
    await open(app)
    await handClick(app, 'empty-how-it-works')
    await isOpen(app, 'help-sheet')
    await expect(page.getByTestId('help-tab-tutorial')).toHaveAttribute('aria-selected', 'true')
    void page
  })

  test('with default cursor smoothing and 2 px of landmark jitter the target never flips between controls and the click still lands', async ({ app, page }) => {
    await open(app, { smoothing: true })
    await seed3(app)
    const h = app.newDriver({ jitterPx: 2, seed: 7 })
    const c = await centreOf(page, 'btn-fit')
    await page.evaluate(() => window.__hands.setCamera({ x: 4000, y: 0, zoom: 0.3 }))
    await h.move(c, { ms: 200 })
    const states = await h.playStates(h.hold(500))
    expect(new Set(states.map((s) => s.handUi.target?.testid)), 'the same single target on every frame').toEqual(new Set(['btn-fit']))
    await h.pinchDown({ holdMs: 100 }); await h.release({ holdMs: 150 })
    await expect.poll(async () => (await app.state()).camera.x).not.toBe(4000)
  })
})

test.describe('capture, magnet, slop, scroll (§12.2.4–5)', () => {
  test('a press that STARTS on chrome never touches the canvas: dragging over an image moves nothing, and the release elsewhere does not click', async ({ app, page }) => {
    await open(app)
    const ids = await seed3(app)
    await page.evaluate(() => window.__hands.setCamera({ x: 0, y: 0, zoom: 0.8 })); await app.settle()
    const before = await app.state()
    await recordEvents(page)
    await hoverTestid(app, 'btn-fit')
    await app.hands.pinchDown({ holdMs: 100 })
    const to = { x: before.items.find((i) => i.id === ids.b)!.screenAabb.x + 40, y: before.items.find((i) => i.id === ids.b)!.screenAabb.y + 40 }
    const states = await app.hands.playStates(app.hands.track(line(await centreOf(page, 'btn-fit'), to, 12), { pose: 'pinch' }))
    expect(states.every((s) => s.gestureMode === 'hover' && s.hands[0]!.uiCaptured), 'captured by the chrome for the whole press').toBe(true)
    await app.hands.idle(100); await app.hands.release({ holdMs: 150 })
    const after = await app.state()
    expect(after.camera, 'the fit action did NOT run (released > 24 px away, not on the target)').toEqual(before.camera)
    expect(after.items.map((i) => [i.x, i.y])).toEqual(before.items.map((i) => [i.x, i.y]))
    expect(after.selection).toEqual(before.selection)
    const ev = await handEvents(page)
    expect(ev.some((e) => e.type === 'click')).toBe(false)
    expect(ev.some((e) => e.type === 'pointerdown' && e.testid === 'btn-fit')).toBe(true)
    expect(ev.some((e) => e.type === 'pointerup')).toBe(true)
  })

  test('a canvas gesture that CROSSES chrome never sends chrome events or clicks (pan across the toolbar and release over a button)', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    const fit = await centreOf(page, 'btn-fit')
    await page.evaluate(() => window.__hands.setCamera({ x: 4000, y: 0, zoom: 0.3 })); await app.settle()
    await recordEvents(page)
    const h = app.hands
    await h.move({ x: fit.x, y: 300 }, { ms: 0 }); await h.idle(150) // empty canvas above (camera moved away from the items)
    await h.pinchDown({ holdMs: 100 })
    const states = await h.playStates(h.track(line({ x: fit.x, y: 300 }, fit, 10), { pose: 'pinch' }))
    expect(states.some((s) => s.gestureMode === 'pan')).toBe(true)
    expect(states.every((s) => !s.hands[0]!.uiCaptured && !s.handUi.pressed), 'never chrome-captured').toBe(true)
    await h.idle(150); await h.release({ holdMs: 150 })
    const ev = (await handEvents(page)).filter((e) => e.type === 'pointerdown' || e.type === 'pointerup' || e.type === 'click' || e.type === 'mousedown')
    expect(ev, 'no press events at all for a canvas pinch').toEqual([])
    expect((await app.state()).camera.zoom, 'the toolbar button was not activated').toBeCloseTo(0.3, 5)
  })

  test('a pinch on the board that starts a move keeps going over chrome (only the drag dock may react) and moves the item', async ({ app, page }) => {
    await open(app)
    const ids = await seed3(app)
    const a = (await app.state()).items.find((i) => i.id === ids.a)!
    await recordEvents(page)
    const h = app.hands
    await h.move(ids.pos.a, { ms: 0 }); await h.idle(150); await h.pinchDown({ holdMs: 100 })
    // across the top bar area (board menu at the top-left) and back
    const states = await h.playStates(h.track([...line(ids.pos.a, { x: 90, y: 30 }, 10), ...line({ x: 90, y: 30 }, { x: 300, y: 300 }, 10)], { pose: 'pinch' }))
    expect(states.every((s) => s.gestureMode === 'move')).toBe(true)
    await h.idle(100); await h.release({ holdMs: 150 })
    const ev = (await handEvents(page)).filter((e) => ['pointerdown', 'click', 'mousedown'].includes(e.type))
    expect(ev).toEqual([])
    const after = byId((await app.state()).items, ids.a)
    expect(after.x).toBeGreaterThan(a.x + 20)
  })

  // ---- magnet + hysteresis ----
  /** any base-layer control X with a side where, at distance d ∈ {18, 30, 40} from X's rect, X is the nearest control and every OTHER control is > 36 px away (so neither magnet nor hysteresis can pick a neighbour) */
  async function freeSide(app: App, targets: ChromeTarget[]) {
    const vp = app.viewport()
    const base = targets.filter((t) => t.layer === 'base' && t.testid)
    const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0], [0.7, -0.7], [-0.7, -0.7], [0.7, 0.7], [-0.7, 0.7]]
    for (const X of base) {
      const r = X.rect
      const others = base.filter((t) => t !== X)
      for (const [dx, dy] of dirs) {
        const edge = (d: number) => ({ x: Math.min(Math.max(r.x + r.width / 2 + dx! * 1e4, r.x), r.x + r.width) + dx! * d, y: Math.min(Math.max(r.y + r.height / 2 + dy! * 1e4, r.y), r.y + r.height) + dy! * d })
        const ok = [18, 30, 40].every((d) => { const p = edge(d); return p.x > 2 && p.y > 2 && p.x < vp.width - 3 && p.y < vp.height - 3 && Math.abs(distToRect(p, r) - d) < 1.5 && others.every((o) => distToRect(p, o.rect) > 37) })
        if (ok) return { X, edge }
      }
    }
    return null
  }
  const surfaceAt = (app: App, p: { x: number; y: number }) => app.page.evaluate((p) => !!document.elementFromPoint(p.x, p.y)?.closest('.island, [role=dialog], [role=menu], [data-radix-popper-content-wrapper], [data-sonner-toast], [data-hand-surface], button, a, input, select, [role=button]'), p)

  test('magnet: a cursor 18 px from a control targets it; 40 px away (outside the inflated rect) it does not; a fresh approach at 30 px (> 24) does not acquire', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    const g = await freeSide(app, await chromeTargets(page))
    expect(g, 'a control with a free side (every other control > 36 px away)').toBeTruthy()
    const id = g!.X.testid
    const h = app.hands
    await h.move({ x: 640, y: 420 }, { ms: 0 }); await h.idle(100)
    await h.hoverAt(g!.edge(18))
    expect((await handUi(app)).target?.testid, `18 px from ${id}: inside the 24 px magnet`).toBe(id)
    await h.hoverAt(g!.edge(40))
    expect((await handUi(app)).target, '40 px: dropped').toBeNull()
    await h.hoverAt({ x: 640, y: 420 })
    if (!(await surfaceAt(app, g!.edge(30)))) { await h.hoverAt(g!.edge(30)); expect((await handUi(app)).target, '30 px on a fresh approach').toBeNull() }
  })

  test('hysteresis between neighbours: from the gap between two adjacent buttons the previous target is kept (the other one must be an exact hit, or ≥ 8 px nearer)', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    const base = (await chromeTargets(page)).filter((x) => x.layer === 'base' && x.testid && /^btn-/.test(x.testid) && x.rect.y > 600)
    let pair: { p: ChromeTarget; q: ChromeTarget } | null = null
    for (const p of base) for (const q of base) {
      const gap = q.rect.x - (p.rect.x + p.rect.width)
      if (p !== q && gap >= 2 && gap <= 8 && Math.abs(p.rect.y - q.rect.y) < 4) pair = pair ?? { p, q }
    }
    expect(pair, 'two adjacent toolbar buttons with a 2–8 px gap').toBeTruthy()
    const { p, q } = pair!
    const mid = { x: (p.rect.x + p.rect.width + q.rect.x) / 2, y: p.rect.y + p.rect.height / 2 }
    const h = app.hands
    await h.move({ x: 640, y: 420 }, { ms: 0 }); await h.idle(100)
    await h.hoverAt({ x: p.rect.x + p.rect.width / 2, y: mid.y })
    expect((await handUi(app)).target?.testid).toBe(p.testid)
    await h.hoverAt(mid)
    expect((await handUi(app)).target?.testid, 'in the gap, coming from p: p is kept').toBe(p.testid)
    await h.hoverAt({ x: q.rect.x + q.rect.width / 2, y: mid.y })
    expect((await handUi(app)).target?.testid).toBe(q.testid)
    await h.hoverAt(mid)
    expect((await handUi(app)).target?.testid, 'in the gap, coming from q: q is kept').toBe(q.testid)
  })

  test('hysteresis radius: a target is kept while its distance ≤ 36 px (1.5 × magnetPx) — §12.2.3 item 3 (cf. SPEC_GAPS round 2: the surfaces rule only inflates control rects by 24 px)', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    const g = await freeSide(app, await chromeTargets(page))
    expect(g).toBeTruthy()
    const h = app.hands
    await h.move({ x: 640, y: 420 }, { ms: 0 }); await h.idle(100)
    await h.hoverAt(g!.edge(18))
    expect((await handUi(app)).target?.testid).toBe(g!.X.testid)
    await h.hoverAt(g!.edge(30))
    expect((await handUi(app)).target?.testid, '30 px, coming from the target: kept by hysteresis (≤ 36)').toBe(g!.X.testid)
    await h.hoverAt(g!.edge(40))
    expect((await handUi(app)).target, '40 px: dropped').toBeNull()
  })

  test('magnet press: pinching 18 px next to a control presses THAT control (pointerdown goes to it)', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    const g = await freeSide(app, await chromeTargets(page))
    expect(g).toBeTruthy()
    await recordEvents(page)
    await app.hands.pinchClick(g!.edge(18))
    expect((await handEvents(page, 'pointerdown')).map((e) => e.testid), `pointerdown on ${g!.X.testid}`).toEqual([g!.X.testid])
  })

  test('click slop: press on a control, release on its neighbour ≤ 24 px of travel away → the press target still gets the click', async ({ app, page }) => {
    await open(app)
    const ids = await seed3(app)
    await select(app, [ids.b])
    const t = await chromeTargets(page)
    // two horizontally adjacent toolbar buttons whose centres are close
    const base = t.filter((x) => x.layer === 'base' && x.testid && /^btn-/.test(x.testid) && x.rect.y > 600)
    let pair: { p: ChromeTarget; q: ChromeTarget } | null = null
    for (const p of base) for (const q of base) {
      if (p === q) continue
      const gap = q.rect.x - (p.rect.x + p.rect.width)
      if (gap >= -1 && gap <= 8 && Math.abs(p.rect.y - q.rect.y) < 4 && p.rect.width + q.rect.width < 120) pair = pair ?? { p, q }
    }
    expect(pair, 'two adjacent toolbar buttons').toBeTruthy()
    const { p, q } = pair!
    const press = { x: p.rect.x + p.rect.width - 4, y: p.rect.y + p.rect.height / 2 }
    const rel = { x: q.rect.x + 4, y: q.rect.y + q.rect.height / 2 }
    expect(Math.hypot(rel.x - press.x, rel.y - press.y)).toBeLessThanOrEqual(24)
    await recordEvents(page)
    const h = app.hands
    await h.hoverAt(press)
    await h.pinchDown({ holdMs: 100 })
    await h.playStates(h.track(line(press, rel, 2), { pose: 'pinch' }))
    expect((await handUi(app)).pressed).toBe(true)
    await h.idle(60); await h.release({ holdMs: 150 })
    const clicks = (await handEvents(page, 'click')).map((e) => e.testid)
    expect(clicks, 'the click goes to the control that was pressed').toEqual([p.testid])
  })

  test('click slop: more than 24 px away and not on the target → no click', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await recordEvents(page)
    const h = app.hands
    const c = await centreOf(page, 'btn-fit')
    await h.hoverAt(c); await h.pinchDown({ holdMs: 100 })
    await h.playStates(h.track(line(c, { x: c.x, y: c.y - 150 }, 5), { pose: 'pinch' }))
    await h.idle(60); await h.release({ holdMs: 150 })
    expect(await handEvents(page, 'click')).toEqual([])
  })

  test('release back over the pressed control after a long excursion still clicks (target at release is P)', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await page.evaluate(() => window.__hands.setCamera({ x: 4000, y: 0, zoom: 0.3 }))
    const c = await centreOf(page, 'btn-fit')
    const h = app.hands
    await h.hoverAt(c); await h.pinchDown({ holdMs: 100 })
    await h.playStates(h.track([...line(c, { x: c.x, y: c.y - 150 }, 10), ...line({ x: c.x, y: c.y - 150 }, c, 10)], { pose: 'pinch' }))
    await h.idle(60); await h.release({ holdMs: 150 })
    await expect.poll(async () => (await app.state()).camera.x).not.toBe(4000)
  })

  test('scroll: a pinch-drag inside the help sheet body scrolls it 1:1 after the 12 px slop (scrollTop₀ − (Δy − sign·slop)), cancels the click, and does not glide', async ({ app, page }) => {
    await open(app, { viewport: { width: 1024, height: 640 } })
    await seed3(app)
    await page.keyboard.press('?')
    await isOpen(app, 'help-sheet'); await settleLayout(page)
    await handClick(app, 'help-tab-reference'); await settleLayout(page)
    const region = page.getByTestId('help-sheet').getByRole('region').first()
    const scrollTop = () => region.evaluate((el) => el.scrollTop)
    expect(await scrollTop()).toBe(0)
    const box = (await region.boundingBox())!
    const start = { x: box.x + 24, y: box.y + box.height - 40 } // a text area near the bottom of the body, away from the tabs
    await recordEvents(page)
    const h = app.hands
    await h.hoverAt(start)
    await h.pinchDown({ holdMs: 100 })
    const states = await h.playStates(h.track(line(start, { x: start.x, y: start.y - 160 }, 8), { pose: 'pinch' }))
    expect(states.some((s) => s.handUi.scrolling), 'press turned into a scroll drag').toBe(true)
    expect(await scrollTop()).toBeGreaterThan(100)
    expect(Math.abs((await scrollTop()) - 148), 'scrollTop = 0 − (−160 − (−1)(12))').toBeLessThanOrEqual(2)
    await h.idle(100); await h.release({ holdMs: 150 })
    const st = await scrollTop()
    await page.waitForTimeout(400)
    expect(await scrollTop(), 'no glide after the release').toBe(st)
    expect(await handEvents(page, 'click'), 'scrolling cancelled the click').toEqual([])
    expect((await handEvents(page, 'pointercancel')).length).toBeGreaterThan(0)
    expect((await handUi(app)).scrolling).toBe(false)
  })
})

test.describe('modal dialogs and non-modal menus (§12.2.7)', () => {
  test('a modal dialog: the whole viewport is chrome; a pinch on the backdrop or the canvas behind is swallowed (nothing moves, the dialog stays open)', async ({ app, page }) => {
    await open(app)
    const ids = await seed3(app)
    await page.keyboard.press('?')
    await isOpen(app, 'help-sheet'); await settleLayout(page)
    const before = await app.state()
    const h = app.hands
    await h.move(ids.pos.a, { ms: 0 }); await h.idle(150)
    expect((await handUi(app)).modal).toBe(true)
    expect((await handUi(app)).over, 'the whole viewport is chrome').toBe(true)
    await h.pinchDown({ holdMs: 100 })
    const states = await h.playStates(h.track(line(ids.pos.a, { x: ids.pos.a.x + 200, y: ids.pos.a.y + 60 }, 10), { pose: 'pinch' }))
    expect(states.every((s) => s.gestureMode === 'hover')).toBe(true)
    await h.idle(100); await h.release({ holdMs: 200 })
    const after = await app.state()
    expect(after.camera).toEqual(before.camera)
    expect(after.items.map((i) => [i.x, i.y])).toEqual(before.items.map((i) => [i.x, i.y]))
    expect(after.selection).toEqual(before.selection)
    await expect(page.getByTestId('help-sheet'), 'a hand never dismisses a dialog by an outside press').toBeVisible()
    expect(await page.getByTestId('help-tab-reference').count()).toBeGreaterThan(0)
  })

  test('with a modal open only modal-layer controls are targetable (no magnet onto the toolbar behind)', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await page.keyboard.press('?')
    await isOpen(app, 'help-sheet'); await settleLayout(page)
    const t = await chromeTargets(page)
    expect(t.some((x) => x.layer === 'modal' && x.testid === 'help-tab-reference')).toBe(true)
    const fit = t.find((x) => x.testid === 'btn-fit')
    if (fit) {
      await app.hands.hoverAt({ x: fit.rect.x + fit.rect.width / 2, y: fit.rect.y + fit.rect.height / 2 })
      expect((await handUi(app)).target?.testid, 'the toolbar behind a modal is not targetable').not.toBe('btn-fit')
    }
  })

  test('a non-modal menu: a pinch outside it sends pointerdown to <body> (Radix closes it) and then proceeds on the canvas (here: selects the tapped image)', async ({ app, page }) => {
    await open(app)
    const ids = await seed3(app)
    await handClick(app, 'board-menu'); await isOpen(app, 'menu-board-new'); await settleLayout(page)
    await recordEvents(page)
    const h = app.hands
    await h.move(ids.pos.b, { ms: 200 }); await h.idle(200)
    await h.pinchDown({ holdMs: 90 }); await h.release({ holdMs: 150 })
    const pd = (await handEvents(page, 'pointerdown')).map((e) => e.tag)
    expect(pd, 'a pointerdown went to document.body').toContain('BODY')
    await expect(page.getByTestId('menu-board-new')).toBeHidden()
    await expect.poll(async () => (await app.state()).selection).toEqual([ids.b])
  })
})

test.describe('reach (§12.2.1) and the cursor layer (§12.8)', () => {
  test('the default active area is 0.12–0.88 × 0.15–0.78 and gains are ≈ isotropic for a 4:3 frame', async ({ app, page }) => {
    await open(app)
    const t = await page.evaluate(() => window.__hands.getTuning())
    expect(t.activeArea).toEqual({ x0: 0.12, y0: 0.15, x1: 0.88, y1: 0.78 })
    const v = app.viewport()
    const gx = v.width / ((t.activeArea.x1 - t.activeArea.x0) * 640), gy = v.height / ((t.activeArea.y1 - t.activeArea.y0) * 480)
    expect(gx / gy).toBeGreaterThan(0.9); expect(gx / gy).toBeLessThan(1.1)
  })

  test('the wrist of a typical hand (palm 0.16) stays inside the camera frame when the cursor reaches the toolbar, the top bar and every corner', async ({ app, page }) => {
    await open(app)
    const v = app.viewport()
    const reach = [{ x: v.width / 2, y: v.height - 40 }, { x: v.width / 2, y: 24 }, { x: 2, y: 2 }, { x: v.width - 3, y: 2 }, { x: 2, y: v.height - 3 }, { x: v.width - 3, y: v.height - 3 }]
    for (const p of reach) {
      const lm = await page.evaluate((p) => window.__hands.generateLandmarks({ handedness: 'Right', pose: 'open', x: p.x, y: p.y, size: 0.16 }), p)
      const xs = lm.map((l) => l[0]), ys = lm.map((l) => l[1])
      expect(Math.min(...xs), `x ≥ 0 at (${p.x},${p.y})`).toBeGreaterThanOrEqual(0); expect(Math.max(...xs), `x ≤ 1 at (${p.x},${p.y})`).toBeLessThanOrEqual(1)
      expect(Math.min(...ys), `y ≥ 0 at (${p.x},${p.y})`).toBeGreaterThanOrEqual(0); expect(Math.max(...ys), `y ≤ 1 at (${p.x},${p.y})`).toBeLessThanOrEqual(1)
    }
  })

  test('overshooting every edge and corner: cursor is unclamped, uiCursor is clamped to the viewport and the nearest control within the magnet (24 px) is targeted', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await select(app, [(await app.state()).items[0]!.id]) // so the selection bar exists too
    await settleLayout(page, 150)
    const v = app.viewport()
    const targets = await chromeTargets(page)
    const spots = [
      { at: { x: -120, y: -120 }, ui: { x: 0, y: 0 } }, { at: { x: v.width + 120, y: -120 }, ui: { x: v.width - 1, y: 0 } },
      { at: { x: -120, y: v.height + 120 }, ui: { x: 0, y: v.height - 1 } }, { at: { x: v.width + 120, y: v.height + 120 }, ui: { x: v.width - 1, y: v.height - 1 } },
      { at: { x: v.width / 2, y: -150 }, ui: { x: v.width / 2, y: 0 } }, { at: { x: v.width / 2, y: v.height + 150 }, ui: { x: v.width / 2, y: v.height - 1 } },
      { at: { x: -150, y: v.height / 2 }, ui: { x: 0, y: v.height / 2 } }, { at: { x: v.width + 150, y: v.height / 2 }, ui: { x: v.width - 1, y: v.height / 2 } },
    ]
    for (const s of spots) {
      await app.hands.dropHand(undefined, 3); await app.hands.noHands(200)
      await app.hands.move(s.at, { ms: 0 }); await app.hands.idle(150)
      const st = await app.state()
      const hand = st.hands[0]!
      expect(hand.cursor.x, 'cursor unclamped').toBeCloseTo(s.at.x, 0); expect(hand.cursor.y).toBeCloseTo(s.at.y, 0)
      expect(hand.uiCursor.x).toBeCloseTo(s.ui.x, 0); expect(hand.uiCursor.y).toBeCloseTo(s.ui.y, 0)
      const near = nearestTarget(targets, hand.uiCursor)
      if (near && near.d <= 24) expect(st.handUi.target?.testid, `nearest control within the magnet at (${s.ui.x},${s.ui.y}) is ${near.t.testid}`).toBe(near.t.testid)
      else expect(st.handUi.target, `no control within 24 px of (${s.ui.x},${s.ui.y})`).toBeNull()
    }
  })

  test('every base-layer control within 24 px of the viewport edge is reachable by overshooting its edge', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await settleLayout(page, 150)
    const v = app.viewport()
    const targets = (await chromeTargets(page)).filter((t) => t.layer === 'base' && t.testid)
    const edge = targets.filter((t) => t.rect.x < 24 + 16 || t.rect.y < 24 + 16 || t.rect.x + t.rect.width > v.width - 40 || t.rect.y + t.rect.height > v.height - 40)
    expect(edge.length, 'the islands have controls at the screen edges').toBeGreaterThan(0)
    for (const t of edge) {
      // overshoot on the nearest side(s), staying level with the control on the other axis
      const cx = t.rect.x + t.rect.width / 2, cy = t.rect.y + t.rect.height / 2
      const at = { x: t.rect.x < 40 ? -100 : t.rect.x + t.rect.width > v.width - 40 ? v.width + 100 : cx, y: t.rect.y < 40 ? -100 : t.rect.y + t.rect.height > v.height - 40 ? v.height + 100 : cy }
      await app.hands.dropHand(undefined, 3); await app.hands.noHands(200)
      await app.hands.move(at, { ms: 0 }); await app.hands.idle(150)
      const ui = (await app.state()).hands[0]!.uiCursor
      const near = nearestTarget(targets, ui)!
      expect(near.d, `${t.testid} is within the magnet of the clamped cursor`).toBeLessThanOrEqual(24)
      expect((await handUi(app)).target?.testid).toBe(near.t.testid)
    }
  })

  test('hand cursors are drawn on hand-layer (aria-hidden, pointer-events none, above the islands), not on board-canvas', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    const layer = page.getByTestId('hand-layer')
    await expect(layer).toHaveAttribute('aria-hidden', 'true')
    const info = await layer.evaluate((el) => {
      const cs = getComputedStyle(el)
      const z = (e: Element | null) => { const n = e ? parseInt(getComputedStyle(e).zIndex, 10) : NaN; return Number.isFinite(n) ? n : 0 }
      return { pe: cs.pointerEvents, pos: cs.position, z: z(el), islands: Math.max(0, ...Array.from(document.querySelectorAll('.island, [role=dialog]')).map(z)), w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height }
    })
    expect(info.pe).toBe('none'); expect(info.pos).toBe('fixed')
    expect(info.z, 'above every island / dialog').toBeGreaterThanOrEqual(info.islands)
    expect(info.w).toBeCloseTo(app.viewport().width, 0); expect(info.h).toBeCloseTo(app.viewport().height, 0)
    expect(await page.evaluate(() => document.elementFromPoint(640, 400)?.getAttribute('data-testid') !== 'hand-layer')).toBe(true)
    // pixels: with a hand over empty canvas, hand-layer has ink around the cursor and board-canvas does not change
    const probe = (tid: string, p: { x: number; y: number }) => page.evaluate(({ tid, p }) => {
      const src = document.querySelector(`[data-testid="${tid}"]`) as HTMLCanvasElement
      const sx = src.width / innerWidth, sy = src.height / innerHeight
      const c = document.createElement('canvas'); c.width = 48; c.height = 48
      const g = c.getContext('2d')!
      g.drawImage(src, (p.x - 24) * sx, (p.y - 24) * sy, 48 * sx, 48 * sy, 0, 0, 48, 48)
      const d = g.getImageData(0, 0, 48, 48).data
      let n = 0, sum = 0
      for (let i = 0; i < d.length; i += 4) { if (d[i + 3]! > 0) n++; sum += d[i]! + d[i + 1]! + d[i + 2]! + d[i + 3]! }
      return { ink: n, sum }
    }, { tid, p })
    const spot = { x: 900, y: 640 }
    const boardBefore = await probe('board-canvas', spot), layerBefore = await probe('hand-layer', spot)
    expect(layerBefore.ink, 'no hand, no ink on the layer').toBe(0)
    await app.hands.hoverAt(spot, { settleMs: 250 })
    await app.settle(); await page.waitForTimeout(120)
    expect((await probe('hand-layer', spot)).ink, 'the cursor is drawn on hand-layer').toBeGreaterThan(8)
    expect(await probe('board-canvas', spot), 'board-canvas is unchanged by the cursor').toEqual(boardBefore)
  })

  test('cursorState follows the situation: idle on canvas, item over an image, chrome / target over the islands', async ({ app, page }) => {
    await open(app)
    const ids = await seed3(app)
    const h = app.hands
    await h.move({ x: 900, y: 650 }, { ms: 0 }); await h.idle(150)
    expect((await app.state()).hands[0]!.cursorState).toBe('idle')
    await h.move(ids.pos.a, { ms: 100 }); await h.idle(100)
    expect((await app.state()).hands[0]).toMatchObject({ cursorState: 'item', hoverItemId: ids.a })
    // an image under the toolbar: over chrome the image has no hover outline
    const hidden = await addAt(app, 'purple', { x: (await centreOf(page, 'btn-fit')).x, y: (await centreOf(page, 'btn-fit')).y }, 0.3)
    await hoverTestid(app, 'btn-fit')
    expect((await app.state()).hands[0]).toMatchObject({ cursorState: 'target', hoverItemId: null })
    void hidden
  })
})

test.describe('focus and tooltips after hand use (§12.2.3, §12.2.5 step 1, polish round)', () => {
  const activeIsBody = (page: import('@playwright/test').Page) => page.evaluate(() => document.activeElement === document.body)

  test('Space / Enter after a hand click do not re-press the button', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await page.evaluate(() => window.__hands.setCamera({ x: 4000, y: 0, zoom: 0.3 }))
    await app.hands.pinchClick(await centreOf(page, 'btn-fit'))
    await page.evaluate(() => window.__hands.setCamera({ x: 4000, y: 0, zoom: 0.3 })) // put the camera back; a re-press of Fit would move it again
    for (const key of ['Space', 'Enter']) {
      await page.keyboard.press(key)
      await page.waitForTimeout(150)
      expect((await app.state()).camera.x, `${key} did not re-press Fit all`).toBe(4000)
    }
    expect(await activeIsBody(page)).toBe(true)
  })

  test('a text field pressed by hand IS focused (typing follows); a range / checkbox / button is not', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByTestId('command-palette')).toBeVisible(); await settleLayout(page)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await app.hands.pinchClick(await centreOf(page, 'command-input'))
    await expect(page.getByTestId('command-input')).toBeFocused()
    await page.keyboard.type('fit')
    await expect(page.getByTestId('command-input')).toHaveValue('fit')
  })

  test('closing a menu opened by hand returns focus to <body> (not the trigger) until the next key press', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await app.hands.pinchClick(await centreOf(page, 'board-menu'))
    await expect(page.getByTestId('menu-settings')).toBeVisible()
    await app.hands.pinchClick({ x: 1000, y: 470 }) // an outside press by hand closes it
    await expect(page.getByTestId('menu-settings')).toBeHidden()
    await page.waitForTimeout(300)
    expect(await activeIsBody(page), 'focus is on <body>, not the board-menu trigger').toBe(true)
    await expect(page.getByTestId('board-menu')).not.toHaveAttribute('data-focus-visible', 'true')
  })

  test('keyboard and mouse users keep §10.7 focus return: Escape on a keyboard-opened menu returns focus to its trigger', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    await page.getByTestId('board-menu').focus(); await page.keyboard.press('Enter')
    await expect(page.getByTestId('menu-settings')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('board-menu')).toBeFocused()
    await page.getByTestId('board-menu').click()
    await expect(page.getByTestId('menu-settings')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('board-menu')).toBeFocused()
  })

  const tooltipUp = (page: import('@playwright/test').Page) => page.getByRole('tooltip').count()

  test('the tooltip opened by a hovering hand is gone after the hand moves to the canvas', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    const h = app.newDriver({ realtime: true })
    await h.move(await centreOf(page, 'btn-fit'), { ms: 100 }); await h.idle(1500)
    await expect(page.getByRole('tooltip').first()).toBeVisible()
    await h.move({ x: 1000, y: 470 }, { ms: 100 }); await h.idle(400)
    await expect.poll(() => tooltipUp(page), { timeout: 3000 }).toBe(0)
  })

  test('the tooltip is gone after the hand vanishes', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    const h = app.newDriver({ realtime: true })
    await h.move(await centreOf(page, 'btn-fit'), { ms: 100 }); await h.idle(1500)
    await expect(page.getByRole('tooltip').first()).toBeVisible()
    await h.dropHand(undefined, 4); await h.noHands(400)
    await expect.poll(() => tooltipUp(page), { timeout: 3000 }).toBe(0)
  })

  test('a hand click on btn-fit then leaving: no tooltip, no focus ring', async ({ app, page }) => {
    await open(app)
    await seed3(app)
    const h = app.newDriver({ realtime: true })
    const c = await centreOf(page, 'btn-fit')
    await h.move(c, { ms: 100 }); await h.idle(300); await h.pinchDown({ holdMs: 100 }); await h.release({ holdMs: 150 })
    await h.idle(1200)
    await h.move({ x: 1000, y: 470 }, { ms: 100 }); await h.idle(600)
    await expect.poll(() => tooltipUp(page), { timeout: 3000 }).toBe(0)
    expect(await page.evaluate(() => document.querySelectorAll(':focus-visible').length), 'no focus ring').toBe(0)
  })
})
