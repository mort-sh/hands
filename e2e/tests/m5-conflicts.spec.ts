// False-trigger guards from the §12.10 conflict table: for each row, the NEIGHBOURING gesture must not fire.
// (Rows whose guard is exercised in depth elsewhere are cross-referenced, not repeated: hysteresis / click slop / backdrop → m5-hand-ui,
// aim + steady pinch / first 100 ms / two-hand join → m5-pipeline, double pinch / still press / marquee → m5-select-double,
// radial hold / scrub → m5-radial, kinetic / auto-pan / dock → m5-kinetic-autopan + m5-extras.)
import { test, expect } from '../lib/fixtures'
import type { App } from '../lib/fixtures'
import { line } from '../lib/paths'
import { addAt, byId, seedThree } from '../lib/scene'
import { historyDepth } from '../lib/state'
import { centreOf, centreOfLocator, clearEvents, handEvents, recordEvents, settleLayout } from '../lib/ui'

const open = async (app: App) => { await app.open({ hand: 'default', snap: false }); await app.exactCursor(); await app.page.evaluate(() => window.__hands.setMotionClock('manual')) }
const select = async (app: App, ids: string[]) => { await app.page.evaluate((ids) => window.__hands.select(ids), ids); await app.settle() }
const empty = { x: 1000, y: 470 }

test.describe('conflict table (§12.10): the neighbouring gesture does not fire', () => {
  test('Hover: an open hand over images, chrome and empty space for 1.5 s engages nothing (no select, no radial, no history)', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [ids.c])
    const before = await app.state()
    const h = app.hands
    await recordEvents(page)
    for (const p of [ids.pos.a, await centreOf(page, 'btn-fit'), empty]) await h.hoverAt(p, { settleMs: 1500 })
    const s = await app.state()
    expect(s.selection).toEqual(before.selection); expect(s.camera).toEqual(before.camera); expect(s.history).toEqual(before.history)
    expect(s.radial).toBeNull()
    expect((await handEvents(page)).filter((e) => ['pointerdown', 'mousedown', 'click'].includes(e.type))).toEqual([])
  })

  test('Chrome press: a pinch on a button over an image never selects, moves or taps the image underneath', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    const c = await centreOf(page, 'btn-fit')
    const under = await addAt(app, 'purple', c, 0.3) // sits under the toolbar button
    const depth0 = await historyDepth(page) // (walks undo/redo: it leaves the last-added image selected)
    await select(app, [])
    await app.hands.pinchClick(c)
    const s = await app.state()
    expect(s.selection, 'the image behind the button is not selected').toEqual([])
    expect(byId(s.items, under).x).toBeCloseTo(c.x, 0)
    expect(await historyDepth(page), 'no new history beyond what fit (a camera move) records: none').toBe(depth0)
  })

  test('Chrome slider drag vs scroll: dragging a slider thumb vertically captures the press — it never turns into a scroll of the settings body', async ({ app, page }) => {
    await open(app)
    await page.setViewportSize({ width: 1280, height: 600 })
    await page.keyboard.press('ControlOrMeta+,')
    await expect(page.getByTestId('settings-dialog')).toBeVisible()
    await page.getByTestId('settings-tab-tracking').click(); await settleLayout(page)
    const body = page.getByTestId('settings-dialog').getByRole('region').first()
    const thumb = page.getByTestId('setting-cursor-speed').getByRole('slider')
    await thumb.scrollIntoViewIfNeeded(); await settleLayout(page, 100)
    const top0 = await body.evaluate((el) => el.scrollTop)
    const c = await centreOfLocator(thumb)
    const h = app.hands
    await h.hoverAt(c)
    await h.pinchDown({ holdMs: 100 })
    const st = await h.playStates(h.track(line(c, { x: c.x, y: c.y - 90 }, 6), { pose: 'pinch' }))
    expect(st.some((s) => s.handUi.captured), 'captured by the slider').toBe(true)
    expect(st.every((s) => !s.handUi.scrolling), 'never became a scroll').toBe(true)
    await h.release({ holdMs: 200 })
    // (Radix focuses the thumb on press, which can nudge the body by a pixel; a real scroll would be tens of px)
    expect(Math.abs((await body.evaluate((el) => el.scrollTop)) - top0)).toBeLessThanOrEqual(2)
  })

  test('Tap: a single quick pinch on an image selects it at once and never zooms (no double-pinch latency); 600 ms later still no camera change', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [])
    const z = (await app.state()).camera
    const h = app.hands
    await h.move(ids.pos.b, { ms: 0 }); await h.idle(200)
    await h.pinchDown({ holdMs: 90 }); await h.release({ holdMs: 700 })
    await app.page.evaluate(() => window.__hands.advanceMotion(3000))
    const s = await app.state()
    expect(s.selection).toEqual([ids.b]); expect(s.camera).toEqual(z)
  })

  test('Still press vs tap: a slow still pinch on EMPTY canvas does not clear the selection (only a tap does)', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [ids.b])
    const h = app.hands
    await h.move(empty, { ms: 0 }); await h.idle(200)
    await h.pinchDown({ holdMs: 100 }); await h.pinchHold(260); await h.release({ holdMs: 200 }) // 360 ms: not a tap, no radial (< 500)
    expect((await app.state()).selection, 'selection as at the start of the gesture').toEqual([ids.b])
    await h.idle(300); await h.pinchDown({ holdMs: 90 }); await h.release({ holdMs: 500 })
    expect((await app.state()).selection, 'a real tap clears it').toEqual([])
  })

  test('Radial hold: the ring (cursorState hold) is only shown from 150 ms; motion beyond 10 px cancels it for that pinch', async ({ app }) => {
    await open(app)
    await seedThree(app)
    const h = app.hands
    await h.move(empty, { ms: 0 }); await h.idle(200)
    const st = await h.playStates(h.stay(500, { pose: 'pinch' })) // recorded from the first closing frame
    const e = st.findIndex((s) => s.hands[0]!.pinching)
    expect(e, 'the pinch engaged').toBeGreaterThanOrEqual(0)
    const k = st.map((s) => s.hands[0]!.cursorState)
    expect(k.slice(e, e + 4).every((x) => x !== 'hold'), 'no ring in the first ~100 ms after the engage').toBe(true)
    expect(k.slice(e + 5, e + 12).some((x) => x === 'hold'), 'ring from 150 ms').toBe(true)
    // now cancel it by moving 14 px: the progress disappears and no radial can open
    const moved = await h.playStates([...h.track([{ x: empty.x + 14, y: empty.y }], { pose: 'pinch' }), ...h.hold(700)])
    expect(moved.every((s) => s.radial === null)).toBe(true)
    expect(moved.at(-1)!.hands[0]!.radialHold, 'no hold running any more').toBeNull()
  })

  test('One-hand zoom: with the index pinch engaged, a middle finger that also touches the thumb does not start oneHandZoom (index wins)', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    const h = app.hands
    const t0 = h.t
    const modes = await page.evaluate(async ({ t0, step }) => {
      const hook = window.__hands
      const base = hook.generateLandmarks({ handedness: 'Right', pose: 'open', x: 1000, y: 470 })
      const out: Array<{ mode: string; pinching: boolean; middle: boolean }> = []
      for (let i = 0; i < 14; i++) {
        const lm = base.map((p) => [...p] as [number, number, number])
        if (i >= 5) { lm[4] = [lm[8]![0] - 0.002, lm[8]![1] + 0.002, lm[8]![2]]; lm[12] = [lm[4]![0] + 0.003, lm[4]![1] + 0.003, lm[4]![2]] }
        hook.pushRawFrame({ t: t0 + i * step, hands: [{ handedness: 'Right', landmarks: lm }] })
        const s = hook.getState(); out.push({ mode: s.gestureMode, pinching: s.hands[0]!.pinching, middle: s.hands[0]!.middlePinching })
      }
      return out
    }, { t0, step: 33 })
    expect(modes.at(-1)!.pinching).toBe(true)
    expect(modes.every((m) => m.mode !== 'oneHandZoom'), 'index wins over middle').toBe(true)
    expect(modes.at(-1)!.middle).toBe(false)
  })

  test('One-hand zoom is swallowed over chrome: a middle pinch on a toolbar button neither zooms nor presses', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    const c = await centreOf(page, 'btn-fit')
    await recordEvents(page); await clearEvents(page)
    const z0 = (await app.state()).camera
    const h = app.hands
    await h.hoverAt(c)
    const st = await h.playStates([...h.stay(300, { pose: 'middlePinch' }), ...h.track(line(c, { x: c.x, y: c.y - 60 }, 10), { pose: 'middlePinch' }), ...h.stay(150, { pose: 'open' })])
    expect(st.every((s) => s.gestureMode !== 'oneHandZoom')).toBe(true)
    expect((await app.state()).camera).toEqual(z0)
    expect((await handEvents(page)).filter((e) => ['pointerdown', 'click'].includes(e.type))).toEqual([])
  })

  test('Twist rotate: a hand roll while dragging an item, hovering or panning rotates nothing (only inside the rotate scrub)', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    const h = app.hands
    const r0 = byId((await app.state()).items, ids.a).rotation
    await h.move(ids.pos.a, { ms: 0 }); await h.idle(200)
    await h.playStates(h.stay(200, { pose: 'open', rotation: 0.8 })) // hover with a rolled hand
    await h.pinchDown({ holdMs: 100 })
    const st = await h.playStates(h.track(line(ids.pos.a, { x: ids.pos.a.x + 40, y: ids.pos.a.y }, 8), { pose: 'pinch', rotation: (i) => 0.8 + 0.1 * i }))
    expect(st.at(-1)!.gestureMode).toBe('move')
    await h.idle(100); await h.release({ holdMs: 150 })
    expect(byId((await app.state()).items, ids.a).rotation).toBeCloseTo(r0, 6)
  })

  test('Fist grab-pan: a fist held over the canvas for 250 ms starts it, but over a toolbar button it never does', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    const h = app.hands
    const c = await centreOf(page, 'btn-fit')
    await h.move(c, { ms: 0 }); await h.idle(200)
    const over = await h.playStates(h.stay(500, { pose: 'fist' }))
    expect(over.every((s) => s.gestureMode !== 'pan')).toBe(true)
    await h.holdPose('open', 200)
    await h.move(empty, { ms: 100 }); await h.idle(100)
    const on = await h.playStates(h.stay(500, { pose: 'fist' }))
    expect(on.some((s) => s.gestureMode === 'pan'), 'on empty canvas the fist does pan').toBe(true)
  })

  test('Dwell click: off by default — an open hand parked on a button for 3 s never clicks it', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    await recordEvents(page)
    await app.hands.hoverAt(await centreOf(page, 'btn-help'), { settleMs: 3000 })
    expect(await handEvents(page, 'click')).toEqual([])
    await expect(page.getByTestId('help-sheet')).toBeHidden()
  })
})
