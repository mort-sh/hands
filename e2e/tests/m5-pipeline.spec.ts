// Pipeline changes (TEST_API §12.12, §12.2.1 reach, §12.2.4 aim / steady pinch, §12.11 new tuning groups, §12.3 target rules).
import { test, expect } from '../lib/fixtures'
import type { App } from '../lib/fixtures'
import { anchorToCursor, cursorToAnchor, getMapping } from '../lib/cursor'
import { line } from '../lib/paths'
import type { Pt } from '../lib/hand-driver'
import { byId, seedThree } from '../lib/scene'
import { historyDepth } from '../lib/state'
import { centreOf, chromeTargets, clearEvents, handEvents, recordEvents, settleLayout } from '../lib/ui'
import type { Tuning } from '../lib/types'

const open = async (app: App) => { await app.open({ hand: 'default', snap: false }); await app.exactCursor(); await app.page.evaluate(() => window.__hands.setMotionClock('manual')) }
const tuning = (app: App): Promise<Tuning> => app.page.evaluate(() => window.__hands.getTuning())
const select = async (app: App, ids: string[]) => { await app.page.evaluate((ids) => window.__hands.select(ids), ids); await app.settle() }
const empty = { x: 1000, y: 470 }

test.describe('new tuning groups: defaults, clamps, persistence (§12.2.8, §12.4.8, §12.5, §12.7, §12.9, §12.12)', () => {
  test('product defaults', async ({ app }) => {
    await app.open({ hand: 'default' })
    const t = await tuning(app)
    expect(t.handUi).toEqual({ enabled: true, magnetPx: 24, clickSlopPx: 24, scrollSlopPx: 12, steadyPinch: true, dwellMs: 0, hints: true })
    expect(t.radial).toEqual({ enabled: true, mouse: true, holdMs: 500, holdMovePx: 10, ringDelayMs: 150, deadZonePx: 28, pushPx: 96, escapePx: 200, armMs: 300, armMovePx: 12, rotateInput: 'twist' })
    expect(t.kinetic).toEqual({ enabled: true, decayMs: 325, minSpeed: 300 })
    expect(t.autoPan).toEqual({ enabled: true, edgePx: 64, pointerEdgePx: 32, maxSpeed: 1500, delayMs: 120 })
    expect(t.doublePinch).toEqual({ enabled: true, maxGapMs: 350, maxDistPx: 32 })
    expect(t.twoHand).toEqual({ joinMs: 60, minTrackMs: 200 })
    expect(t.regrab).toEqual({ enabled: true, windowMs: 250, radiusPx: 48, minSpeed: 30 }) // §12.3.1
    expect(t.pinchLostGraceMs).toBe(400)
    expect(t.pinch.minTrackMs).toBe(100)
    expect(t.activeArea).toEqual({ x0: 0.12, y0: 0.15, x1: 0.88, y1: 0.78 })
  })

  test('M3: dock defaults and handUi.dwellMs default (0)', async ({ app }) => {
    await app.open({ hand: 'default' })
    const t = await tuning(app)
    expect(t.dock).toEqual({ enabled: true, armMs: 250 })
    expect(t.handUi.dwellMs).toBe(0)
  })

  test('M3: dock.armMs is clamped to 0–1000; handUi.dwellMs is 0 or 500–2500; both persist across a reload', async ({ app, page }) => {
    await open(app)
    const set = (p: object) => page.evaluate((p) => window.__hands.setTuning(p as never), p)
    await set({ dock: { armMs: -5 } }); expect((await tuning(app)).dock.armMs).toBe(0)
    await set({ dock: { armMs: 99999 } }); expect((await tuning(app)).dock.armMs).toBe(1000)
    await set({ handUi: { dwellMs: 100 } }); expect((await tuning(app)).handUi.dwellMs).toBe(500)
    await set({ handUi: { dwellMs: 99999 } }); expect((await tuning(app)).handUi.dwellMs).toBe(2500)
    await set({ handUi: { dwellMs: 0 } }); expect((await tuning(app)).handUi.dwellMs).toBe(0)
    await set({ handUi: { dwellMs: 900 }, dock: { armMs: 400 } })
    await app.reload()
    const t = await tuning(app)
    expect(t.handUi.dwellMs).toBe(900); expect(t.dock.armMs).toBe(400)
  })

  // [group, key, low, high] — setTuning clamps (the values are the contract's ranges)
  const CLAMPS: Array<[string, string, number, number]> = [
    ['handUi', 'magnetPx', 0, 48], ['handUi', 'clickSlopPx', 4, 64], ['handUi', 'scrollSlopPx', 4, 48],
    ['radial', 'holdMs', 250, 1500], ['radial', 'holdMovePx', 4, 32], ['radial', 'deadZonePx', 12, 80], ['radial', 'armMs', 0, 1500], ['radial', 'armMovePx', 2, 48],
    ['doublePinch', 'maxGapMs', 150, 800], ['doublePinch', 'maxDistPx', 8, 96],
    ['twoHand', 'joinMs', 0, 300], ['twoHand', 'minTrackMs', 0, 1000], ['pinch', 'minTrackMs', 0, 500],
    ['regrab', 'windowMs', 0, 600], ['regrab', 'radiusPx', 8, 160], ['regrab', 'minSpeed', 0, 1000],
  ]
  for (const [g, k, lo, hi] of CLAMPS) {
    test(`${g}.${k} is clamped to ${lo}–${hi}`, async ({ app, page }) => {
      await open(app)
      const get = async () => ((await tuning(app)) as unknown as Record<string, Record<string, number>>)[g]![k]!
      await page.evaluate(([g, k, v]) => window.__hands.setTuning({ [g as string]: { [k as string]: v } } as never), [g, k, lo - 10_000] as const)
      expect(await get()).toBe(lo)
      await page.evaluate(([g, k, v]) => window.__hands.setTuning({ [g as string]: { [k as string]: v } } as never), [g, k, hi + 10_000] as const)
      expect(await get()).toBe(hi)
    })
  }

  test('dependent clamps: radial.pushPx ≥ deadZonePx + 24 (≤ 240), escapePx ≥ pushPx + 40 (≤ 480), ringDelayMs ≤ holdMs, pinchLostGraceMs ∈ [lostGraceMs, 1500], rotateInput only twist | dial', async ({ app, page }) => {
    await open(app)
    const set = (p: object) => page.evaluate((p) => window.__hands.setTuning(p as never), p)
    await set({ radial: { deadZonePx: 60, pushPx: 70 } })
    expect((await tuning(app)).radial.pushPx).toBeGreaterThanOrEqual(84)
    await set({ radial: { pushPx: 9999 } }); expect((await tuning(app)).radial.pushPx).toBe(240)
    await set({ radial: { escapePx: 1 } }); expect((await tuning(app)).radial.escapePx).toBeGreaterThanOrEqual((await tuning(app)).radial.pushPx + 40)
    await set({ radial: { escapePx: 99999 } }); expect((await tuning(app)).radial.escapePx).toBe(480)
    await set({ radial: { holdMs: 300, ringDelayMs: 900 } }); expect((await tuning(app)).radial.ringDelayMs).toBeLessThanOrEqual(300)
    const lost = (await tuning(app)).lostGraceMs
    await set({ pinchLostGraceMs: 1 }); expect((await tuning(app)).pinchLostGraceMs).toBe(lost)
    await set({ pinchLostGraceMs: 99999 }); expect((await tuning(app)).pinchLostGraceMs).toBe(1500)
    await set({ radial: { rotateInput: 'dial' } }); expect((await tuning(app)).radial.rotateInput).toBe('dial')
    await set({ radial: { rotateInput: 'bogus' } }); expect((await tuning(app)).radial.rotateInput, 'only twist | dial are accepted').toBe('dial')
  })

  test('the new groups persist across a reload', async ({ app, page }) => {
    await open(app)
    await page.evaluate(() => window.__hands.setTuning({ radial: { holdMs: 700, rotateInput: 'dial' }, handUi: { magnetPx: 30 }, kinetic: { enabled: false } }))
    await app.reload()
    const t = await tuning(app)
    expect(t.radial).toMatchObject({ holdMs: 700, rotateInput: 'dial' }); expect(t.handUi).toMatchObject({ magnetPx: 30 })
    expect(t.kinetic.enabled).toBe(false)
  })

  test('listActions gains radial (R, Edit), select-mode (Edit), next-board and prev-board (Board)', async ({ app, page }) => {
    await open(app)
    const a = await page.evaluate(() => window.__hands.listActions())
    expect(a.find((x) => x.id === 'radial')).toMatchObject({ group: 'Edit', keys: ['R'] })
    expect(a.find((x) => x.id === 'select-mode')?.group).toBe('Edit')
    expect(a.find((x) => x.id === 'next-board')?.group).toBe('Board')
    expect(a.find((x) => x.id === 'prev-board')?.group).toBe('Board')
  })

  test('saved tunings whose activeArea equals the OLD default exactly are migrated silently; any other saved area is kept', async ({ app, page }) => {
    await open(app)
    const store = (v: unknown) => page.evaluate((v) => localStorage.setItem('hands.tuning', JSON.stringify(v)), v)
    await store({ activeArea: { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.9 } })
    await app.reload()
    expect((await tuning(app)).activeArea).toEqual({ x0: 0.12, y0: 0.15, x1: 0.88, y1: 0.78 })
    await page.waitForTimeout(800)
    await expect(page.locator('section[aria-label^="Notifications"] li[data-sonner-toast]')).toHaveCount(0)
    await store({ activeArea: { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.85 } })
    await app.reload()
    expect((await tuning(app)).activeArea).toEqual({ x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.85 })
  })

  test('the default mapping lands the corners of the active area on the corners of the viewport (raw frames)', async ({ app, page }) => {
    await open(app)
    const v = app.viewport()
    const m = await getMapping(page)
    const h = app.newDriver({ startT: 5_000_000 })
    const corners: Pt[] = [{ x: 0, y: 0 }, { x: v.width, y: 0 }, { x: 0, y: v.height }, { x: v.width, y: v.height }, { x: v.width / 2, y: v.height / 2 }]
    for (const [i, c] of corners.entries()) {
      const [ax, ay] = cursorToAnchor(c, v, m)
      const t = h.t + i * 33
      const raw = await page.evaluate(({ ax, ay, t }) => {
        const hook = window.__hands
        const lm = hook.generateLandmarks({ handedness: 'Right', pose: 'open', x: 640, y: 400 })
        const a = [0.325 * lm[4]![0] + 0.325 * lm[8]![0] + 0.35 * lm[5]![0], 0.325 * lm[4]![1] + 0.325 * lm[8]![1] + 0.35 * lm[5]![1]]
        const moved = lm.map((p) => [p[0] + ax - a[0]!, p[1] + ay - a[1]!, p[2]] as [number, number, number])
        hook.pushRawFrame({ t, hands: [{ handedness: 'Right', landmarks: moved }] })
        return hook.getState().hands[0]!.rawCursor
      }, { ax, ay, t })
      expect(raw.x, `corner ${i} x`).toBeCloseTo(c.x, 0); expect(raw.y, `corner ${i} y`).toBeCloseTo(c.y, 0)
      expect(anchorToCursor([ax, ay], v, m).x).toBeCloseTo(c.x, 3)
    }
  })

  test('hands[i].twist is the hand roll (wrist → middle knuckle, 0 = up, clockwise +)', async ({ app }) => {
    await open(app)
    const h = app.hands
    for (const rot of [0, 0.5, -0.7, 1.2]) {
      await h.move({ x: 600, y: 400 }, { ms: 0, rotation: rot }); await h.idle(100)
      expect((await app.state()).hands[0]!.twist, `roll ${rot}`).toBeCloseTo(rot, 1)
    }
  })

  test('uiCursor = cursor clamped to [0, w−1] × [0, h−1]; cursor stays unclamped (including beyond the viewport)', async ({ app }) => {
    await open(app)
    const v = app.viewport()
    const h = app.hands
    for (const p of [{ x: -50, y: 400 }, { x: v.width + 80, y: -20 }, { x: 300, y: v.height + 200 }, { x: 640, y: 400 }]) {
      await h.dropHand(undefined, 2); await h.noHands(200)
      await h.move(p, { ms: 0 }); await h.idle(100)
      const s = (await app.state()).hands[0]!
      expect(s.cursor.x).toBeCloseTo(p.x, 0); expect(s.cursor.y).toBeCloseTo(p.y, 0)
      expect(s.uiCursor.x).toBeCloseTo(Math.min(Math.max(p.x, 0), v.width - 1), 0); expect(s.uiCursor.y).toBeCloseTo(Math.min(Math.max(p.y, 0), v.height - 1), 0)
    }
  })
})

test.describe('new tracks cannot pinch for 100 ms (§12.12.1)', () => {
  test('a pinch closed on a track’s first frames engages on the first frame at or after age 100 ms, at THAT frame’s cursor', async ({ app }) => {
    await open(app)
    await seedThree(app)
    const h = app.newDriver({ fps: 25 }) // frames at 0, 40, 80, 120 ms
    const pts = Array.from({ length: 12 }, (_, i) => ({ x: 1200 - 10 * i, y: 470 }))
    const states = await h.playStates(h.track(pts, { hand: 'Right', pose: 'pinch' }))
    const pinching = states.map((s) => s.hands[0]?.pinching ?? false)
    expect(pinching.slice(0, 5)).toEqual([false, false, false, true, true])
    // the pan starts at the engage frame's cursor (frame 3): the camera moved only by what happened after it
    expect(states[2]!.camera.x).toBe(0); expect(states[3]!.camera.x).toBe(0)
    expect(states.at(-1)!.camera.x).toBeCloseTo(10 * 8, 0) // frames 4..11 moved 8 × 10 px
  })

  test('a 3-frame phantom pinch detection (new track, pinched for 3 frames, then gone) never pinches, selects or edits anything', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [ids.a])
    const before = await app.state()
    const h = app.newDriver({ fps: 25 })
    const states = await h.playStates([...h.track(Array.from({ length: 3 }, () => ids.pos.b), { hand: 'Right', pose: 'pinch' }), ...(() => { h.forget('Right'); return h.hold(400) })()])
    expect(states.some((s) => s.hands[0]?.pinching)).toBe(false)
    const after = await app.state()
    expect(after.selection).toEqual(before.selection)
    expect(after.items.map((i) => [i.x, i.y])).toEqual(before.items.map((i) => [i.x, i.y]))
    expect(after.history).toEqual(before.history)
  })

  test('a mature track pinches on the very frame it closes', async ({ app }) => {
    await open(app)
    const h = app.newDriver({ fps: 25 })
    await h.move(empty, { ms: 0 }); await h.idle(400)
    const st = await h.playStates(h.stay(80, { pose: 'pinch' }))
    expect(st[0]!.hands[0]!.pinching).toBe(true)
  })

  test('a track that opens then closes at age 60 ms engages at age 100 ms, not before', async ({ app }) => {
    await open(app)
    const h = app.newDriver({ fps: 50 }) // 20 ms frames
    const frames = [...h.track([empty, empty, empty], { hand: 'Right', pose: 'open' }), ...h.track(Array.from({ length: 8 }, () => empty), { hand: 'Right', pose: 'pinch' })]
    const st = await h.playStates(frames)
    const first = st.findIndex((s) => s.hands[0]?.pinching)
    expect(first * 20, 'engaged at age ≥ 100 ms').toBeGreaterThanOrEqual(100)
    expect(first * 20, 'and at the first frame that old').toBeLessThan(100 + 20)
  })
})

test.describe('pinch grace while dragging (§12.12.2)', () => {
  test('a hovering hand is dropped after lostGraceMs (150 ms); a pinching hand that drives a gesture survives 400 ms of lost tracking and the drag continues', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    const h = app.hands
    // hovering
    await h.move(empty, { ms: 0 }); await h.idle(200)
    const lostHover = await h.playStates((() => { h.forget('Right'); return h.hold(100) })())
    expect(lostHover.at(-1)!.hands[0]?.cursorState, 'kept through the grace, but not seen').toBe('lost')
    const gone = await h.playStates(h.hold(150))
    expect(gone.at(-1)!.hands, 'dropped after 150 ms').toEqual([])
    // pinching an item
    await h.move(ids.pos.a, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.play(h.track(Array.from({ length: 5 }, (_, i) => ({ x: ids.pos.a.x + 6 * (i + 1), y: ids.pos.a.y })), { pose: 'pinch' }))
    const g0 = (await app.state()).drag!.grabCursorWorld
    const pos0 = byId((await app.state()).items, ids.a)
    const away = await h.playStates((() => { h.forget('Right'); return h.hold(360) })())
    expect(away.every((s) => s.gestureMode === 'move'), 'still a move after 360 ms without the hand').toBe(true)
    const frozen = byId(away.at(-1)!.items, ids.a)
    expect([frozen.x, frozen.y], 'frozen at its hold position').toEqual([pos0.x, pos0.y])
    // it reappears still pinched, 40 px further on
    const back = await h.playStates(h.track(line({ x: ids.pos.a.x + 70, y: ids.pos.a.y }, { x: ids.pos.a.x + 70, y: ids.pos.a.y }, 5), { hand: 'Right', pose: 'pinch' }))
    expect(back.at(-1)!.gestureMode).toBe('move')
    expect(back.at(-1)!.drag!.grabCursorWorld, 'same drag, same grab point').toEqual(g0)
    expect(byId(back.at(-1)!.items, ids.a).x).toBeCloseTo(ids.pos.a.x + 70, 0)
    await h.idle(100); await h.release()
  })

  test('after pinchLostGraceMs (400 ms) the gesture is committed: one undo step, mode idle', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    const depth0 = await historyDepth(app.page)
    const h = app.hands
    await h.move(ids.pos.a, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.play(h.track(Array.from({ length: 8 }, (_, i) => ({ x: ids.pos.a.x + 10 * (i + 1), y: ids.pos.a.y })), { pose: 'pinch' }))
    h.forget('Right')
    const st = await h.playStates(h.hold(520))
    expect(st.at(-1)!.gestureMode).toBe('idle')
    expect(byId(st.at(-1)!.items, ids.a).x).toBeCloseTo(ids.pos.a.x + 80, 0)
    expect(await historyDepth(app.page)).toBe(depth0 + 1)
  })

  test('camera off still clears at once (§10.7) and pinchLostGraceMs follows the setting', async ({ app, page }) => {
    await open(app)
    await page.evaluate(() => window.__hands.setTuning({ pinchLostGraceMs: 800 }))
    const ids = await seedThree(app)
    const h = app.hands
    await h.move(ids.pos.a, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    h.forget('Right')
    const st = await h.playStates(h.hold(700))
    expect(st.at(-1)!.gestureMode, 'still alive after 700 ms with a longer grace').toBe('move')
  })
})

test.describe('two-hand join (§12.12.3, §12.10)', () => {
  /** Right pinches `at1` (index pinch), then a mature Left hovers at `lAt`, pinches at `lAt` and stays; returns the states from the Left engage on */
  async function join(app: App, at1: Pt, lAt: Pt, o: { lPinchMs?: number; lAgeMs?: number } = {}) {
    const h = app.newDriver({ fps: 50 })
    await h.move(at1, { hand: 'Right', ms: 0 }); await h.idle(300); await h.pinchDown({ hand: 'Right', holdMs: 100 })
    await h.play(h.track([{ x: at1.x + 11, y: at1.y }, { x: at1.x + 22, y: at1.y }], { hand: 'Right', pose: 'pinch' })) // > holdMovePx (10): no radial hold, and > tap.maxMovePx (16): not a still press
    h.set('Left', { pose: 'open', x: lAt.x, y: lAt.y })
    await h.play(h.hold(o.lAgeMs ?? 400))
    const st = await h.playStates([...h.stay(o.lPinchMs ?? 300, { hand: 'Left', pose: 'pinch' })])
    return { h, st }
  }

  test('the mode stays pan until the second pinch has been held ≥ 60 ms, then becomes twoHandCanvas', async ({ app }) => {
    await open(app)
    await seedThree(app)
    const { st } = await join(app, empty, { x: 300, y: 600 })
    expect(st[0]!.gestureMode, 'on the engage frame').toBe('pan')
    expect(st[1]!.gestureMode, '20 ms later').toBe('pan')
    expect(st[5]!.gestureMode, '100 ms later').toBe('twoHandCanvas')
    expect(st.slice(5).every((s) => s.gestureMode === 'twoHandCanvas')).toBe(true)
  })

  test('primary move + second pinch on empty space → twoHandItems; primary pan + second pinch whose aim hit an unlocked item → twoHandItems; … on a locked item → twoHandCanvas', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    let { st } = await join(app, ids.pos.a, { x: 1000, y: 500 })
    expect(st.at(-1)!.gestureMode, 'primary move, second on empty').toBe('twoHandItems')
    await app.reload(); await open(app); const ids2 = await seedThree(app)
    ;({ st } = await join(app, empty, ids2.pos.c))
    expect(st.at(-1)!.gestureMode, 'primary pan, second aimed at an unlocked item').toBe('twoHandItems')
    await app.reload(); await open(app); const ids3 = await seedThree(app)
    await select(app, [ids3.c]); await page.keyboard.press('l')
    ;({ st } = await join(app, empty, ids3.pos.c))
    expect(st.at(-1)!.gestureMode, 'second aimed at a LOCKED item').toBe('twoHandCanvas')
  })

  test('both pinches on empty canvas with a selection → twoHandCanvas (a selection alone no longer targets the items)', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    await select(app, [ids.a, ids.b])
    const { st } = await join(app, empty, { x: 300, y: 600 })
    expect(st.at(-1)!.gestureMode).toBe('twoHandCanvas')
  })

  test('final values are unchanged: spread 200 → 400 zooms ×2 about the midpoint even though the mode arrived 60+ ms after the second pinch', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    const w0 = await page.evaluate((p) => window.__hands.screenToWorld(p), { x: 900, y: 450 })
    await app.hands.twoHand({ center: { x: 900, y: 450 }, spread: [200, 400], ms: 500, approachMs: 400, release: false })
    expect((await app.state()).gestureMode).toBe('twoHandCanvas')
    expect((await app.state()).camera.zoom).toBeCloseTo(2, 2)
    const s = await page.evaluate((w) => window.__hands.worldToScreen(w), w0)
    expect(Math.hypot(s.x - 900, s.y - 450), 'the world point under the midpoint stays fixed').toBeLessThan(0.6)
  })

  test('a second pinch released before confirmation (40 ms) or on a track younger than 200 ms never affects the first gesture', async ({ app }) => {
    await open(app)
    await seedThree(app)
    const cam0 = (await app.state()).camera
    // (a) pinch of 40 ms on a mature second track
    const a = await join(app, empty, { x: 300, y: 600 }, { lPinchMs: 40 })
    await a.h.play(a.h.stay(300, { hand: 'Left', pose: 'open' }))
    expect(a.st.every((s) => s.gestureMode === 'pan'), '40 ms pinch: never joined').toBe(true)
    await a.h.release({ hand: 'Right', holdMs: 200 })
    expect((await app.state()).camera.x, 'only the 22 px of the right hand’s own drag').toBeCloseTo(cam0.x - 22, 0)
    await app.hands.dropHand(undefined, 2); await app.hands.noHands(300)
    // (b) Left appears 100 ms before pinching and releases at age 160 ms (< 200): never joins
    const h = app.newDriver({ fps: 50 })
    await h.move(empty, { hand: 'Right', ms: 0 }); await h.idle(300); await h.pinchDown({ hand: 'Right', holdMs: 100 })
    h.set('Left', { pose: 'open', x: 300, y: 600 })
    const st = await h.playStates([...h.hold(100), ...h.stay(60, { hand: 'Left', pose: 'pinch' }), ...h.stay(300, { hand: 'Left', pose: 'open' })])
    expect(st.every((s) => !s.gestureMode.startsWith('twoHand')), 'a young track (< 200 ms) never joins').toBe(true)
  })
})

test.describe('aim point and steady pinch (§12.2.4)', () => {
  // ratios: open ×4 (track age 133 ms), then closing: 0.6, 0.4, 0.33 (≥ enter + 0.06 = 0.28: the AIM frame), 0.2 (engage), 0.1 ×4
  const CLOSE = [1, 1, 1, 1, 0.6, 0.4, 0.33, 0.2, 0.1, 0.1, 0.1, 0.1].map((ratio) => ({ ratio }))
  const AIM_IDX = 6, ENGAGE_IDX = 7

  test('aim = the uiCursor of the most recent clearly-apart frame (ratio ≥ 0.28) within 120 ms before the engage; null while not pinching', async ({ app }) => {
    await open(app)
    const st = await app.hands.rawPinchStates(CLOSE, { at: { x: 600, y: 400 } })
    expect(st[AIM_IDX]!.hands[0]!.aim).toBeNull()
    expect(st[ENGAGE_IDX]!.hands[0]!.pinching).toBe(true)
    const aim = st[ENGAGE_IDX]!.hands[0]!.aim!
    const apart = st[AIM_IDX]!.hands[0]!.uiCursor
    expect(aim.x).toBeCloseTo(apart.x, 1); expect(aim.y).toBeCloseTo(apart.y, 1)
    const engageRaw = st[ENGAGE_IDX]!.hands[0]!.rawCursor
    expect(Math.hypot(engageRaw.x - apart.x, engageRaw.y - apart.y), 'closing the fingers moved the anchor (the whole point of the aim)').toBeGreaterThan(3)
  })

  test('jump compensation: the reported cursor is offset by j = aim − uiCursor(engage) (|j| ≤ 24) while engaged; rawCursor never; j shrinks only with motion; released → 0', async ({ app }) => {
    await open(app)
    const MOVING = [...CLOSE, ...Array.from({ length: 4 }, () => ({ ratio: 0.1, dx: -0.02 })), { ratio: 1 }, { ratio: 1 }, { ratio: 1 }]
    const st = await app.hands.rawPinchStates(MOVING, { at: { x: 600, y: 400 } })
    const hand = (i: number) => st[i]!.hands[0]!
    const aim = hand(ENGAGE_IDX).aim!
    expect(hand(ENGAGE_IDX).cursor.x, 'cursor at the engage frame = the aim').toBeCloseTo(aim.x, 0); expect(hand(ENGAGE_IDX).cursor.y).toBeCloseTo(aim.y, 0)
    const j = (i: number) => ({ x: hand(i).cursor.x - hand(i).rawCursor.x, y: hand(i).cursor.y - hand(i).rawCursor.y })
    const j0 = j(ENGAGE_IDX)
    expect(Math.hypot(j0.x, j0.y)).toBeGreaterThan(3); expect(Math.hypot(j0.x, j0.y)).toBeLessThanOrEqual(24)
    // (the last closing frame, 0.2 → 0.1, moves the anchor a little: j settles on frame 8, then stays while the hand is steady)
    const j8 = j(8)
    for (const i of [9, 10, 11]) expect(Math.hypot(j(i).x - j8.x, j(i).y - j8.y), `steady frame ${i}`).toBeLessThan(0.6)
    // −0.02 normalised ≈ 34 px per frame: j ← j · max(0, 1 − 34/40) ≈ 0.15 j after one frame, ≈ 0 after two
    const j12 = j(12), j14 = j(14)
    expect(Math.hypot(j12.x, j12.y)).toBeLessThan(Math.hypot(j0.x, j0.y) * 0.4)
    expect(Math.hypot(j14.x, j14.y), 'shrinks only with motion, to ~0').toBeLessThan(1)
    const rel = st.at(-1)!.hands[0]!
    expect(rel.pinching).toBe(false)
    expect(rel.cursor.x).toBeCloseTo(rel.rawCursor.x, 0); expect(rel.cursor.y).toBeCloseTo(rel.rawCursor.y, 0)
  })

  test('handUi.steadyPinch = false: no compensation (cursor = rawCursor at the engage frame); the aim is still reported', async ({ app, page }) => {
    await open(app)
    await page.evaluate(() => window.__hands.setTuning({ handUi: { steadyPinch: false } }))
    const st = await app.hands.rawPinchStates(CLOSE, { at: { x: 600, y: 400 } })
    const h = st[ENGAGE_IDX]!.hands[0]!
    expect(h.cursor.x).toBeCloseTo(h.rawCursor.x, 1); expect(h.cursor.y).toBeCloseTo(h.rawCursor.y, 1)
    expect(h.aim).not.toBeNull()
  })

  test('the item does not jump when the fingers close over it: the drag starts at the engage cursor, then follows the REPORTED cursor frame by frame', async ({ app }) => {
    await open(app)
    const ids = await seedThree(app)
    const a0 = byId((await app.state()).items, ids.a)
    // fingers close over the middle of item a (the aim frame is clearly inside it), then the hand drifts left 5 px per frame
    const steps = [...CLOSE, { ratio: 0.1 }, { ratio: 0.1 }, ...Array.from({ length: 5 }, () => ({ ratio: 0.1, dx: 0.003 }))]
    const st = await app.hands.rawPinchStates(steps, { at: { x: ids.pos.a.x, y: ids.pos.a.y } })
    expect(st[ENGAGE_IDX]!.gestureMode, 'the hit-test used the aim: a move started on the item').toBe('move')
    expect(st[ENGAGE_IDX]!.drag?.ids).toEqual([ids.a])
    expect(byId(st[ENGAGE_IDX]!.items, ids.a).x, 'engage frame: no jump').toBeCloseTo(a0.x, 0)
    const c7 = st[ENGAGE_IDX]!.hands[0]!.cursor
    for (const i of [ENGAGE_IDX + 1, ENGAGE_IDX + 2, ENGAGE_IDX + 3, ENGAGE_IDX + 5, ENGAGE_IDX + 7]) {
      const c = st[i]!.hands[0]!.cursor
      expect(byId(st[i]!.items, ids.a).x - a0.x, `frame ${i}: the item moved by the REPORTED cursor since the engage frame`).toBeCloseTo(c.x - c7.x, 0)
    }
  })

  test('press target = the control hovered at the AIM frame: the closing shift lands the cursor on the neighbour, the press still goes to the aimed button', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    const targets = (await chromeTargets(page)).filter((t) => t.layer === 'base' && t.testid && /^btn-/.test(t.testid) && t.rect.y > 600)
    let pair: { p: (typeof targets)[number]; q: (typeof targets)[number] } | null = null
    for (const p of targets) for (const q of targets) if (p !== q && q.rect.x - (p.rect.x + p.rect.width) >= -1 && q.rect.x - (p.rect.x + p.rect.width) <= 8 && Math.abs(p.rect.y - q.rect.y) < 4) pair = pair ?? { p, q }
    expect(pair, 'two adjacent toolbar buttons').toBeTruthy()
    const { p, q } = pair!
    // calibrate (neutral spot): where do the aim frame and the engage frame land for a given `at`?
    const cal = await app.hands.rawPinchStates(CLOSE, { at: { x: 300, y: 300 } })
    const r6 = cal[AIM_IDX]!.hands[0]!.rawCursor, r7 = cal[ENGAGE_IDX]!.hands[0]!.rawCursor
    const shift = { x: r7.x - r6.x, y: r7.y - r6.y }
    await app.hands.dropHand(undefined, 3); await app.hands.noHands(300)
    const aimPt = { x: p.rect.x + p.rect.width - 3, y: p.rect.y + p.rect.height / 2 }
    const at = { x: 300 + (aimPt.x - r6.x), y: 300 + (aimPt.y - r6.y) }
    await recordEvents(page); await clearEvents(page)
    const h = app.newDriver({ startT: 20_000_000 })
    const st = await h.rawPinchStates([...CLOSE, ...Array.from({ length: 3 }, () => ({ ratio: 0.1 })), { ratio: 1 }, { ratio: 1 }, { ratio: 1 }], { at })
    expect(st[AIM_IDX]!.hands[0]!.rawCursor.x).toBeCloseTo(aimPt.x, 0)
    expect(st[ENGAGE_IDX]!.hands[0]!.rawCursor.x, 'the engage frame is shifted toward the neighbour').toBeCloseTo(aimPt.x + shift.x, 0)
    const down = (await handEvents(page, 'pointerdown'))[0]
    expect(down?.testid, `pointerdown went to ${p.testid}, not ${q.testid}`).toBe(p.testid)
    await settleLayout(page, 50)
  })
})

test.describe('modal dialogs and poses (§12.2.7)', () => {
  test('with a modal open, pose actions still fire (victory → fit) but grab-pan does not start', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    await page.evaluate(() => window.__hands.setCamera({ x: 3000, y: 900, zoom: 0.4 })); await app.settle()
    await page.keyboard.press('?'); await expect(page.getByTestId('help-sheet')).toBeVisible(); await settleLayout(page)
    const h = app.hands
    await h.move(empty, { ms: 0 }); await h.idle(200)
    const fist = await h.playStates(h.stay(500, { pose: 'fist' }))
    expect(fist.every((s) => s.gestureMode !== 'pan'), 'no grab-pan under a modal').toBe(true)
    await h.holdPose('open', 150)
    await h.holdPose('victory', 700)
    await page.evaluate(() => window.__hands.advanceMotion(3000))
    expect((await app.state()).camera.x, 'victory (fit) still fired').not.toBe(3000)
  })

  test('a fist held over chrome does not start a grab-pan', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    const c = await centreOf(page, 'btn-fit')
    const h = app.hands
    await h.move(c, { ms: 0 }); await h.idle(200)
    const st = await h.playStates(h.stay(600, { pose: 'fist' }))
    expect(st.every((s) => s.gestureMode !== 'pan')).toBe(true)
  })
})

