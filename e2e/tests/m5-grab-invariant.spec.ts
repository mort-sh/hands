// The grab invariant (TEST_API §12.3), tested the way the bug shows up for a user: long drags past many snap candidates with the
// per-FRAME state sampled (`getState().drag` after every pushed frame / pointer step), not just the final position.
//   1. unsnapped.dx/dy = cursorWorld − grabCursorWorld (current camera)       3. |snapOffsetPx| ≤ R = 1.5·T, and exactly 0 with no guide
//   2. rendered = x₀ + unsnapped + snapOffset                                  4. no accumulation through release/regrab, phantom hands, join/leave
import { test, expect } from '../lib/fixtures'
import type { Page } from '@playwright/test'
import type { App } from '../lib/fixtures'
import { dragViolations, kindsSeen, pointOverItem, positionsOf, resizeViolations, snapFrames } from '../lib/invariant'
import type { HandDriver, Step } from '../lib/hand-driver'
import { line, zigzag } from '../lib/paths'
import { addAt, byId, seedGrid } from '../lib/scene'
import { historyDepth } from '../lib/state'
import type { AppState } from '../lib/types'

const T_HAND = 10 // tuning.snap.handThresholdPx
const T_POINTER = 6 // tuning.snap.thresholdPx
const BOX = { x0: 90, y0: 140, x1: 1190, y1: 660 }

/** product defaults for everything except snapping being ON (it is the subject) */
const open = async (app: App) => { await app.open({ snap: true, hand: 'default' }); await app.exactCursor() }

/** park an open hand on `at`, let the track mature (> pinch.minTrackMs), pinch. Returns item positions BEFORE the grab. */
async function grab(app: App, at: { x: number; y: number }, ids: string[]) {
  const h = app.hands
  await h.move(at, { ms: 0 })
  await h.idle(200)
  const before = positionsOf((await app.state()).items, ids)
  await h.pinchDown({ holdMs: 100 })
  return before
}
const lastOf = (s: AppState[]) => s[s.length - 1]!

test.describe('grab invariant — hand move (§12.3)', () => {
  test('a long hand drag past dozens of snap candidates keeps the invariant on every frame; the cursor ends over the grabbed image', async ({ app }) => {
    await open(app)
    const { mover, moverPos } = await seedGrid(app)
    const h = app.hands
    const x0 = await grab(app, moverPos, [mover])
    const frames = h.track(zigzag(BOX, 3, 7), { pose: 'pinch' })
    const states = await h.playStates(frames)
    expect(kindsSeen(states).move, 'the drag really was a `move` drag for most frames').toBeGreaterThan(frames.length * 0.8)
    expect(snapFrames(states), 'a drag across the grid must have snapped many times').toBeGreaterThan(20)
    expect(dragViolations(states, { thresholdPx: T_HAND, x0 })).toEqual([])
    const end = lastOf(states)
    expect(pointOverItem(end.hands[0]!.cursor, byId(end.items, mover)), 'cursor still over the grabbed image').toBe(true)
    await h.idle(150); await h.release()
    const done = await app.state()
    expect(done.drag).toBeNull()
    expect(done.snap, 'guides gone after release').toEqual([])
  })

  test('the same with the default cursor smoothing on (filtered cursor, §5.1)', async ({ app }) => {
    await app.open({ snap: true, hand: 'default' })
    const { mover, moverPos } = await seedGrid(app)
    const h = app.hands
    const x0 = await grab(app, moverPos, [mover])
    const states = await h.playStates(h.track(zigzag(BOX, 2, 9), { pose: 'pinch' }))
    expect(snapFrames(states)).toBeGreaterThan(10)
    expect(dragViolations(states, { thresholdPx: T_HAND, x0 })).toEqual([])
    expect(pointOverItem(lastOf(states).hands[0]!.cursor, byId(lastOf(states).items, mover))).toBe(true)
  })

  test('micro-releases / regrabs (§12.3.1): the drag resumes as the SAME drag (same grab point, drag.resumed counts, one undo step), invariant exact on every frame', async ({ app }) => {
    await open(app)
    const { mover, moverPos } = await seedGrid(app)
    const h = app.hands
    const depth0 = await historyDepth(app.page)
    const x0 = await grab(app, moverPos, [mover])
    // 2 open frames (66 ms: the release IS confirmed) every 14 closed frames, hand moving ≤ 7 px per frame (≤ 14 px per gap)
    const frames = h.microReleaseTrack(zigzag(BOX, 2, 7), { everyFrames: 14, openFrames: 2 })
    const states = await h.playStates(frames)
    const grabs = new Set(states.filter((s) => s.drag).map((s) => `${s.drag!.grabCursorWorld.x.toFixed(4)},${s.drag!.grabCursorWorld.y.toFixed(4)}`))
    const firstUp = states.findIndex((s) => s.gestureMode === 'hover')
    expect(firstUp, 'the micro-releases were real releases').toBeGreaterThan(0)
    const up = states[firstUp]!
    expect(up.drag, 'no drag is reported while the regrab window is open').toBeNull()
    expect(up.regrab, 'a regrab window opened on the release').toMatchObject({ handId: up.hands[0]!.id })
    expect(up.regrab!.until, 'until = release frame time + regrab.windowMs (250)').toBeCloseTo(frames[firstUp]!.t! + 250, 0)
    expect(up.history.undoLabel, 'the drop is committed at once').toBe('Move')
    expect(grabs.size, 'one grab point for the whole drag').toBe(1)
    const resumed = states.filter((s) => s.drag).map((s) => s.drag!.resumed)
    expect(resumed.every((n, i) => i === 0 || n >= resumed[i - 1]!), 'resumed only grows').toBe(true)
    expect(resumed.at(-1)!, 'one resume per micro-release').toBeGreaterThanOrEqual(10)
    expect(dragViolations(states, { thresholdPx: T_HAND, x0 })).toEqual([])
    await h.idle(150); await h.release()
    // the history is measured last (undoes and redoes everything): depth0 steps existed before, the whole drag is ONE more
    expect(await historyDepth(app.page), 'one undo step for the whole micro-released drag').toBe(depth0 + 1)
  })

  /** a 320×240 image at (640,400); the hand pinches its centre and drags to (760,430) at 8 px / frame, still MOVING when it releases (§12.3.1: release speed ≥ regrab.minSpeed) */
  async function dragBig(app: App, o: { fps?: number } = {}) {
    const big = await addAt(app, 'red', { x: 640, y: 400 }, 1)
    const h = o.fps ? app.newDriver({ fps: o.fps }) : app.hands
    await h.move({ x: 640, y: 400 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.play(h.track(line({ x: 640, y: 400 }, { x: 760, y: 430 }, 8), { pose: 'pinch' }))
    return { big, h }
  }

  test('regrab: window state — closes by itself after windowMs; the drop is committed at once; a tap-sized drag never opens one; a pan never does', async ({ app }) => {
    await open(app)
    const { h } = await dragBig(app)
    await h.release({ holdMs: 100 })
    expect((await app.state()).regrab).not.toBeNull()
    expect((await app.state()).history.undoLabel).toBe('Move')
    const gone = await h.playStates(h.hold(400))
    expect(gone.at(-1)!.regrab, 'expired').toBeNull()
    // a drag of 10 px (≤ tap.maxMovePx 16) and a pan
    await h.dropHand(undefined, 2); await h.noHands(300)
    await addAt(app, 'purple', { x: 300, y: 600 }, 0.3)
    await h.move({ x: 300, y: 600 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.play(h.track(line({ x: 300, y: 600 }, { x: 310, y: 600 }, 3), { pose: 'pinch' })); await h.idle(300)
    await h.release({ holdMs: 100 })
    expect((await app.state()).regrab, 'a tap-sized drag opens no window').toBeNull()
    await h.dropHand(undefined, 2); await h.noHands(300)
    await h.move({ x: 1000, y: 470 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.play(h.track(line({ x: 1000, y: 470 }, { x: 900, y: 470 }, 10), { pose: 'pinch' })); await h.idle(150)
    await h.release({ holdMs: 100 })
    expect((await app.state()).regrab, 'pan is not resumed').toBeNull()
  })

  test('regrab: a re-pinch after the release resumes the same drag even when the aim slipped off the image onto empty canvas (≤ 48 px away)', async ({ app }) => {
    await open(app)
    const mover = await addAt(app, 'purple', { x: 400, y: 400 }, 0.3) // 90×90: x 355..445
    const h = app.hands
    await h.move({ x: 430, y: 400 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 }) // grabbed 15 px from its right edge
    await h.play(h.track(line({ x: 430, y: 400 }, { x: 530, y: 400 }, 10), { pose: 'pinch' }))
    const g0 = (await app.state()).drag!.grabCursorWorld
    await h.release({ holdMs: 100 })
    h.set('Right', { x: 575, y: 400 }) // 45 px along: the image's right edge is at 545 → the cursor is on empty canvas
    await h.play(h.hold(34))
    await h.pinchDown({ holdMs: 100 })
    const s = await app.state()
    expect(s.gestureMode).toBe('move'); expect(s.drag).toMatchObject({ ids: [mover], resumed: 1 })
    expect(s.drag!.grabCursorWorld, 'same grab point').toEqual(g0)
    await h.idle(100); await h.release({ holdMs: 200 })
  })

  test('regrab: an aim on a DIFFERENT unlocked image grabs that image instead (a new drag, the window closes)', async ({ app }) => {
    await open(app)
    const n = await addAt(app, 'tiny', { x: 400, y: 380 }, 10) // 160×160: x 320..480, y 300..460 (added first: below m)
    const m = await addAt(app, 'purple', { x: 400, y: 400 }, 0.3) // 90×90 on top: x 355..445, y 355..445
    const h = app.hands
    await h.move({ x: 400, y: 370 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 }) // m is the top-most image there
    expect((await app.state()).drag?.ids).toEqual([m])
    await h.play(h.track(line({ x: 400, y: 370 }, { x: 400, y: 470 }, 8), { pose: 'pinch' })) // m now spans y 455..545
    await h.release({ holdMs: 70 })
    h.set('Right', { x: 400, y: 440 }) // 30 px above the release point: off m (its top edge is 455), on n
    await h.play(h.hold(34))
    await h.pinchDown({ holdMs: 100 })
    const s = await app.state()
    expect(s.drag, 'a new drag on the other image').toMatchObject({ ids: [n], resumed: 0 })
    expect(s.regrab, 'the window closed').toBeNull()
  })

  test('regrab: radius grows with the release speed — a fast hand’s re-pinch 150 px further on still resumes', async ({ app }) => {
    await open(app)
    const big = await addAt(app, 'red', { x: 640, y: 400 }, 1)
    const h = app.hands
    await h.move({ x: 500, y: 400 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    // 45 px per frame ≈ 1.35 px/ms, still inside the image for 4 frames, then the hand opens while travelling on
    await h.play(h.track(Array.from({ length: 5 }, (_, i) => ({ x: 500 + 45 * (i + 1), y: 400 })), { pose: 'pinch' }))
    const g0 = (await app.state()).drag!.grabCursorWorld
    // the hand opens at the end of its stroke and then sits 120 px beyond the release hold point (725): outside radiusPx (48), inside 48 + v·(t − tUp) once ~100 ms have passed since the release was confirmed
    await h.play(h.track(Array.from({ length: 5 }, () => ({ x: 845, y: 400 })), { pose: 'open' }))
    expect((await app.state()).regrab).not.toBeNull()
    await h.play(h.track([{ x: 845, y: 400 }], { pose: 'pinch' }))
    const s = await app.state()
    expect(s.gestureMode).toBe('move'); expect(s.drag).toMatchObject({ ids: [big], resumed: 1 })
    expect(s.drag!.grabCursorWorld).toEqual(g0)
  })

  test('regrab: not for another hand, not after an undo in the gap, not when gestures are paused, regrab.enabled = false and windowMs = 0 turn it off', async ({ app, page }) => {
    await open(app)
    const run = async (gap: (h: HandDriver) => Promise<void>, label: string, expectResume: boolean) => {
      await app.reload(); await open(app)
      const { big, h } = await dragBig(app)
      await h.release({ holdMs: 70 })
      await gap(h)
      await h.pinchDown({ holdMs: 100 })
      const s = await app.state()
      expect(s.gestureMode, `${label}: a drag runs`).toMatch(/move|pan/)
      expect(Boolean(s.drag && s.drag.resumed > 0), label).toBe(expectResume)
      void big
    }
    await run(async () => undefined, 'baseline', true)
    await run(async () => { await page.evaluate(() => window.__hands.undo()) }, 'undo in the gap', false)
    await run(async () => { await page.evaluate(() => { window.__hands.setPaused(true); window.__hands.setPaused(false) }) }, 'paused in the gap', false)
    await run(async () => { await page.evaluate(() => window.__hands.setTuning({ regrab: { enabled: false } })) }, 'regrab.enabled = false', false)
    await page.evaluate(() => window.__hands.setTuning({ regrab: { enabled: true, windowMs: 0 } }))
    await run(async () => undefined, 'windowMs = 0', false)
  })

  test('regrab: another hand’s pinch in the gap is an ordinary new gesture (the window is for the same track only)', async ({ app }) => {
    await open(app)
    const { big, h } = await dragBig(app)
    await h.release({ hand: 'Right', holdMs: 70 })
    h.set('Left', { pose: 'open', x: 760, y: 430 }); await h.play(h.hold(34))
    await h.pinchDown({ hand: 'Left', holdMs: 100 })
    const s = await app.state()
    expect(s.drag?.resumed ?? 0).toBe(0)
    void big
  })

  test('regrab: a pointer DRAG in the gap (a marquee here) closes the window — the re-pinch is an ordinary new gesture (§12.3.1)', async ({ app, page }) => {
    await open(app)
    const { h } = await dragBig(app)
    await h.release({ holdMs: 70 })
    expect((await app.state()).regrab, 'the window is open').not.toBeNull()
    await page.mouse.move(100, 700); await page.mouse.down(); await page.mouse.move(140, 720, { steps: 4 })
    expect((await app.state()).regrab, 'a pointer drag has started').toBeNull()
    await page.mouse.up()
    await h.pinchDown({ holdMs: 100 })
    const s = await app.state()
    expect(Boolean(s.drag && s.drag.resumed > 0), 'not resumed').toBe(false)
  })

  // §12.3.1 exact closer list: getState().regrab reads null at once (no hand frame), and the re-pinch is an ordinary gesture
  const CLOSERS: Array<[string, (page: Page, app: App) => Promise<void>]> = [
    ['a bare pointer press', async (p) => { await p.mouse.move(100, 700); await p.mouse.down(); await p.mouse.up() }],
    ['a wheel', async (p) => { await p.mouse.move(900, 600); await p.mouse.wheel(0, 10) }],
    ['a key', async (p) => { await p.keyboard.press('a') }],
    ['an arrow key on its own', async (p) => { await p.keyboard.press('ArrowLeft') }],
    ['a pointer drag', async (p) => { await p.mouse.move(100, 700); await p.mouse.down(); await p.mouse.move(140, 720, { steps: 4 }); await p.mouse.up() }],
    ['a right-button press', async (p) => { await p.mouse.move(100, 700); await p.mouse.down({ button: 'right' }); await p.mouse.up({ button: 'right' }) }],
    ['a selection change (test API)', async (p) => { await p.evaluate(() => window.__hands.select([])) }],
    ['an undo', async (p) => { await p.evaluate(() => window.__hands.undo()) }],
    ['gestures paused', async (p) => { await p.evaluate(() => { window.__hands.setPaused(true); window.__hands.setPaused(false) }) }],
    ['a board switch', async (p) => { await p.evaluate(() => window.__hands.createBoard('Other')) }],
    ['regrab.enabled = false', async (p) => { await p.evaluate(() => window.__hands.setTuning({ regrab: { enabled: false } })) }],
  ]
  for (const [name, close] of CLOSERS) {
    test(`regrab window closes at once on ${name}`, async ({ app, page }) => {
      await open(app)
      const { h } = await dragBig(app)
      await h.release({ holdMs: 70 })
      expect((await app.state()).regrab, 'open').not.toBeNull()
      await close(page, app)
      expect((await app.state()).regrab, 'null immediately, no hand frame').toBeNull()
      await h.pinchDown({ holdMs: 100 })
      const st = await app.state()
      expect(Boolean(st.drag && st.drag.resumed > 0), 'not resumed').toBe(false)
    })
  }

  test('regrab window stays open on a bare modifier (⌘ held to place freely) and on synthetic hand-UI events', async ({ app, page }) => {
    await open(app)
    const { h } = await dragBig(app)
    await h.release({ holdMs: 70 })
    await page.keyboard.down('Meta'); await page.keyboard.up('Meta'); await page.keyboard.down('Shift'); await page.keyboard.up('Shift')
    expect((await app.state()).regrab, 'bare modifiers keep it').not.toBeNull()
    await h.pinchDown({ holdMs: 100 })
    expect((await app.state()).drag?.resumed, 'and the re-pinch resumes').toBe(1)
  })

  test('regrab window closes on a hand press on chrome', async ({ app, page }) => {
    await open(app)
    const { h } = await dragBig(app)
    await h.release({ holdMs: 70 })
    expect((await app.state()).regrab).not.toBeNull()
    const r = (await page.getByTestId('btn-help').boundingBox())!
    await h.hoverAt({ x: r.x + r.width / 2, y: r.y + r.height / 2 }, { settleMs: 10 })
    await h.pinchDown({ holdMs: 100 })
    expect((await app.state()).regrab).toBeNull()
  })

  test('a resumed drag is never a tap, a still press or the start of a radial hold: holding still after the regrab keeps the item where it is and opens no radial', async ({ app }) => {
    await open(app)
    const { big, h } = await dragBig(app)
    const before = (await app.state()).items.find((i) => i.id === big)!
    await h.release({ holdMs: 70 })
    await h.pinchDown({ holdMs: 100 })
    expect((await app.state()).drag?.resumed).toBe(1)
    const still = await h.playStates(h.stay(800, { pose: 'pinch' }))
    expect(still.every((s) => s.radial === null), 'no radial hold after a resume').toBe(true)
    await h.release({ holdMs: 200 })
    const after = (await app.state()).items.find((i) => i.id === big)!
    expect(after.x, 'not restored like a still press').toBeCloseTo(before.x, 3); expect(after.y).toBeCloseTo(before.y, 3)
  })

  test('a release with the hand AT REST is a real drop (§12.3.1, M2): no regrab window, the next pinch is a fresh gesture — the image does not move, two undo steps, and holding it still opens the radial', async ({ app }) => {
    await open(app)
    const depth0 = await historyDepth(app.page)
    const { big, h } = await dragBig(app)
    await h.idle(100) // the hand stops 100 ms before the release: v = 0
    const before = (await app.state()).items.find((i) => i.id === big)!
    await h.release({ holdMs: 100 })
    expect((await app.state()).regrab, 'no window for a release at rest').toBeNull()
    expect((await app.state()).history.undoLabel).toBe('Move')
    await h.pinchDown({ holdMs: 100 })
    expect((await app.state()).drag?.resumed ?? 0, 'a new drag, not a resume').toBe(0)
    await h.pinchHold(480)
    expect((await app.state()).radial, 'its radial hold works').not.toBeNull()
    await app.page.keyboard.press('Escape')
    await h.release({ holdMs: 200 })
    const after = (await app.state()).items.find((i) => i.id === big)!
    expect(after.x, 'the image did not move on the re-grab').toBeCloseTo(before.x, 0)
    expect(await historyDepth(app.page)).toBeGreaterThanOrEqual(depth0 + 2)
  })

  test('a locked image under the aim does not stop a regrab', async ({ app, page }) => {
    await open(app)
    const lock = await addAt(app, 'tiny', { x: 400, y: 380 }, 10) // 160×160 under the drop
    await page.evaluate((id) => window.__hands.select([id]), lock); await page.keyboard.press('l')
    await page.evaluate(() => window.__hands.select([]))
    const m = await addAt(app, 'purple', { x: 400, y: 400 }, 0.3)
    const h = app.hands
    await h.move({ x: 400, y: 370 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.play(h.track(line({ x: 400, y: 370 }, { x: 400, y: 470 }, 8), { pose: 'pinch' }))
    await h.release({ holdMs: 70 })
    h.set('Right', { x: 400, y: 440 }) // off m, on the locked image
    await h.play(h.hold(34))
    await h.pinchDown({ holdMs: 100 })
    expect((await app.state()).drag).toMatchObject({ ids: [m], resumed: 1 })
  })

  test('a hand lost during a drag ends it for good (no regrab window)', async ({ app }) => {
    await open(app)
    const { h } = await dragBig(app)
    h.forget('Right')
    await h.play(h.hold(520))
    expect((await app.state()).regrab).toBeNull()
  })

  test('a regrab after > 250 ms of release is a NEW drag (new grab point, its own undo step)', async ({ app }) => {
    await open(app)
    await addAt(app, 'red', { x: 640, y: 400 }, 1) // 320×240
    const h = app.hands
    const depth0 = await historyDepth(app.page)
    await h.move({ x: 640, y: 400 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.playStates(h.track(line({ x: 640, y: 400 }, { x: 700, y: 440 }, 6), { pose: 'pinch' }))
    await h.idle(100)
    const g1 = (await app.state()).drag!.grabCursorWorld
    await h.release({ holdMs: 400 }) // standing still, 400 ms > the ~250 ms regrab window
    await h.pinchDown({ holdMs: 100 })
    await h.playStates(h.track(line({ x: 700, y: 440 }, { x: 740, y: 440 }, 6), { pose: 'pinch' }))
    const g2 = (await app.state()).drag!.grabCursorWorld
    expect(Math.hypot(g2.x - g1.x, g2.y - g1.y), 'the grab point is where the hand re-pinched, not the old one').toBeGreaterThan(30)
    await h.idle(100); await h.release()
    expect(await historyDepth(app.page), 'two drags, two undo steps').toBe(depth0 + 2)
  })

  test('a re-pinch within 250 ms but > 48 px away from the release is a NEW drag too', async ({ app }) => {
    await open(app)
    await addAt(app, 'red', { x: 640, y: 400 }, 1)
    const h = app.hands
    const depth0 = await historyDepth(app.page)
    await h.move({ x: 640, y: 400 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.playStates(h.track(line({ x: 640, y: 400 }, { x: 700, y: 440 }, 6), { pose: 'pinch' }))
    await h.idle(100)
    const g1 = (await app.state()).drag!.grabCursorWorld
    await h.release({ holdMs: 70 }) // two open frames: the release is confirmed
    h.set('Right', { x: 770, y: 440 }) // 70 px away (> 48), still over the image
    await h.play(h.hold(34))
    await h.pinchDown({ holdMs: 100 })
    await h.playStates(h.track(line({ x: 770, y: 440 }, { x: 800, y: 440 }, 6), { pose: 'pinch' }))
    const g2 = (await app.state()).drag!.grabCursorWorld
    expect(Math.hypot(g2.x - g1.x, g2.y - g1.y), 'new grab point').toBeGreaterThan(30)
    await h.idle(100); await h.release()
    expect(await historyDepth(app.page), 'two drags, two undo steps').toBe(depth0 + 2)
  })

  test('phantom second-hand pinches during a drag (a new track pinching for 2 frames; an old hovering track pinching for 40 ms) never join and never perturb the grab', async ({ app }) => {
    await open(app)
    const { mover, moverPos } = await seedGrid(app)
    const h = app.newDriver({ fps: 50 })
    const x0 = await grab(app, moverPos, [mover])
    const path = zigzag(BOX, 2, 5)
    const frames = [
      ...h.track(path.slice(0, 40), { pose: 'pinch' }),
      // (a) a brand-new Left track appears already pinched for 2 frames, then vanishes (a 1–3 frame phantom detection)
      ...(() => { h.set('Left', { pose: 'pinch', x: 900, y: 500 }); return h.hold(40) })(),
      ...(() => { h.forget('Left'); return h.track(path.slice(40, 80), { pose: 'pinch' }) })(),
      // (b) an old Left track hovers 300 ms, pinches for 40 ms (< twoHand.joinMs 60), opens
      ...(() => { h.set('Left', { pose: 'open', x: 900, y: 500 }); return h.hold(300) })(),
      ...(() => h.stay(40, { hand: 'Left', pose: 'pinch' }))(),
      ...(() => h.stay(200, { hand: 'Left', pose: 'open' }))(),
      ...h.track(path.slice(80, 160), { pose: 'pinch' }),
    ]
    const states = await h.playStates(frames)
    expect(states.map((s) => s.gestureMode).filter((m) => m.startsWith('twoHand')), 'a phantom pinch never produces a two-hand mode').toEqual([])
    expect(states.every((s) => s.gestureMode === 'move'), 'the right hand keeps moving the item throughout').toBe(true)
    expect(dragViolations(states, { thresholdPx: T_HAND, x0 })).toEqual([])
  })

  test('a real second hand joining and leaving: the item does not jump at either switch (hands still), and the one-hand drag afterwards is exact', async ({ app }) => {
    await open(app)
    const { mover, moverPos } = await seedGrid(app)
    const h = app.newDriver({ fps: 50 })
    await grab(app, moverPos, [mover])
    // drag onto a snap (the mover's left edge to the first grid item's left edge ≈ x) then hold still so the transform is steady
    const states0 = await h.playStates(h.track(line(moverPos, { x: 420, y: 330 }, 4), { pose: 'pinch' }))
    const settled = lastOf(states0)
    // Left hand: hovers 300 ms (a mature track), pinches on empty canvas (join), stays 200 ms, releases, 200 ms more
    h.set('Left', { pose: 'open', x: 1000, y: 330 })
    const seq: Step[] = [...h.hold(300), ...h.stay(200, { hand: 'Left', pose: 'pinch' }), ...h.stay(200, { hand: 'Left', pose: 'open' }), ...h.hold(200)]
    const states = await h.playStates(seq)
    const modes = states.map((s) => s.gestureMode)
    expect(modes, 'it joined').toContain('twoHandItems')
    expect(modes.at(-1), 'and left again: the right hand continues as a one-hand move').toBe('move')
    const p0 = byId(settled.items, mover)
    for (const [i, s] of states.entries()) {
      const p = byId(s.items, mover)
      expect(Math.hypot(p.x - p0.x, p.y - p0.y), `frame ${i} (${s.gestureMode}): the item must not move while both hands are still`).toBeLessThan(1e-3)
    }
    // keep dragging with the right hand: still exact (no baked-in offset)
    const states2 = await h.playStates(h.track(zigzag({ x0: 420, y0: 330, x1: 1100, y1: 560 }, 2, 6), { pose: 'pinch' }))
    expect(dragViolations(states2, { thresholdPx: T_HAND })).toEqual([])
    const k = (s: AppState) => { const d = s.drag!; const it = byId(s.items, mover); return { x: it.x - d.unsnapped.dx - d.snapOffset.x, y: it.y - d.unsnapped.dy - d.snapOffset.y } }
    const a = k(states2[3]!), b = k(lastOf(states2))
    expect(Math.hypot(a.x - b.x, a.y - b.y), 'x₀ constant over the final segment').toBeLessThan(1e-3)
  })

  test('wheel zoom and a camera change mid-drag keep the grabbed point under the cursor (unsnapped follows cursorWorld with the CURRENT camera)', async ({ app }) => {
    await open(app)
    const { mover, moverPos } = await seedGrid(app)
    const h = app.hands
    const x0 = await grab(app, moverPos, [mover])
    const path = zigzag(BOX, 2, 7)
    const steps: Parameters<typeof h.playStates>[0] = [
      ...h.track(path.slice(0, 40), { pose: 'pinch' }),
      { op: 'wheel', at: { x: 300, y: 300 }, deltaY: -120 }, // zoom in about (300,300): not about the cursor, so cursorWorld changes
      ...h.track(path.slice(40, 80), { pose: 'pinch' }),
      { op: 'camera', camera: { x: 60, y: -40 } },
      ...h.track(path.slice(80, 120), { pose: 'pinch' }),
      { op: 'wheel', at: { x: 900, y: 500 }, deltaY: 160 },
      ...h.track(path.slice(120, 200), { pose: 'pinch' }),
    ]
    const states = await h.playStates(steps)
    const zooms = new Set(states.map((s) => s.camera.zoom.toFixed(4)))
    expect(zooms.size, 'the zoom changed during the drag').toBeGreaterThan(1)
    expect(dragViolations(states, { thresholdPx: T_HAND, x0 })).toEqual([])
  })

  test('edge auto-pan: the world scrolls under the drag, yet the invariant holds on every frame and the cursor stays over the image', async ({ app }) => {
    await open(app)
    const { mover, moverPos } = await seedGrid(app)
    const h = app.hands
    const x0 = await grab(app, moverPos, [mover])
    // to the right edge (uiCursor x 1262, 17 px from the edge, inside the 64 px zone), travel ≥ 24 px, stay 700 ms, then back
    const out = line(moverPos, { x: 1262, y: 400 }, 8)
    const states = await h.playStates([...h.track(out, { pose: 'pinch' }), ...h.stay(700, { pose: 'pinch' }), ...h.track(line({ x: 1262, y: 400 }, { x: 800, y: 420 }, 8), { pose: 'pinch' })])
    expect(Math.max(...states.map((s) => s.autoPan.x)), 'auto-pan engaged toward the right edge').toBeGreaterThan(100)
    expect(lastOf(states).camera.x, 'the camera scrolled right').toBeGreaterThan(50)
    expect(dragViolations(states, { thresholdPx: T_HAND, x0 })).toEqual([])
    expect(pointOverItem(lastOf(states).hands[0]!.cursor, byId(lastOf(states).items, mover))).toBe(true)
  })

  test('multi-selection: every moving item satisfies the invariant (3 items, one grab point)', async ({ app }) => {
    await open(app)
    const { mover, others, moverPos } = await seedGrid(app)
    const ids = [mover, others[0]!, others[7]!]
    await app.page.evaluate((ids) => window.__hands.select(ids), ids)
    const h = app.hands
    const x0 = await grab(app, moverPos, ids)
    const states = await h.playStates(h.track(zigzag({ x0: 90, y0: 200, x1: 700, y1: 640 }, 2, 6), { pose: 'pinch' }))
    expect(lastOf(states).drag?.ids.slice().sort()).toEqual(ids.slice().sort())
    expect(dragViolations(states, { thresholdPx: T_HAND, x0 })).toEqual([])
  })

  test('snapping off, and ⌘/Ctrl held: snapOffset is exactly 0 on every frame and no guide is ever shown', async ({ app, page }) => {
    await open(app)
    const { mover, moverPos } = await seedGrid(app)
    const h = app.hands
    // (a) suspended with the modifier
    await grab(app, moverPos, [mover])
    await page.keyboard.down('ControlOrMeta')
    const a = await h.playStates(h.track(zigzag(BOX, 2, 7), { pose: 'pinch' }))
    await page.keyboard.up('ControlOrMeta')
    expect(a.filter((s) => s.drag).every((s) => s.drag!.snapOffset.x === 0 && s.drag!.snapOffset.y === 0 && s.snap.length === 0), 'suspended').toBe(true)
    await h.idle(150); await h.release()
    // (b) snapping disabled
    await page.evaluate(() => window.__hands.setTuning({ snap: { enabled: false } }))
    const here = byId((await app.state()).items, mover)
    const c = { x: here.screenAabb.x + here.screenAabb.width / 2, y: here.screenAabb.y + here.screenAabb.height / 2 }
    await h.move(c, { ms: 150 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    const b = await h.playStates(h.track(zigzag(BOX, 2, 7), { pose: 'pinch' }))
    expect(b.filter((s) => s.drag).length).toBeGreaterThan(50)
    expect(b.filter((s) => s.drag).every((s) => s.drag!.snapOffset.x === 0 && s.drag!.snapOffset.y === 0 && s.snap.length === 0), 'disabled').toBe(true)
  })
})

test.describe('grab invariant — pointer (§12.3)', () => {
  /** mouse-drag `id` along `path`, sampling state after every move (and after the optional wheel steps) */
  async function drag(app: App, from: { x: number; y: number }, path: Array<{ x: number; y: number }>, wheelAt?: Map<number, number>) {
    const states: AppState[] = []
    const page = app.page
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    for (const [i, p] of path.entries()) {
      await page.mouse.move(p.x, p.y)
      if (wheelAt?.has(i)) await page.mouse.wheel(0, wheelAt.get(i)!)
      states.push(await app.state())
    }
    await page.mouse.up()
    return states
  }

  test('a long mouse drag past many candidates (with wheel zoom mid-drag) keeps the invariant at T = 6 px on every event', async ({ app }) => {
    await open(app)
    const { mover, moverPos } = await seedGrid(app)
    const x0 = positionsOf((await app.state()).items, [mover])
    const path = zigzag(BOX, 2, 9)
    const states = await drag(app, moverPos, path, new Map([[40, -120], [90, 120]]))
    expect(kindsSeen(states).move).toBeGreaterThan(path.length * 0.8)
    expect(snapFrames(states)).toBeGreaterThan(10)
    expect(new Set(states.map((s) => s.camera.zoom.toFixed(3))).size, 'zoom changed mid-drag').toBeGreaterThan(1)
    expect(states.filter((s) => s.drag).every((s) => s.drag!.source === 'pointer')).toBe(true)
    expect(dragViolations(states, { thresholdPx: T_POINTER, x0 })).toEqual([])
  })

  test('a held pointer near the right edge auto-pans without move events and keeps the grab invariant', async ({ app, page }) => {
    await open(app)
    const { mover, moverPos } = await seedGrid(app)
    const x0 = positionsOf((await app.state()).items, [mover])
    await page.mouse.move(moverPos.x, moverPos.y); await page.mouse.down()
    await page.mouse.move(1262, 420, { steps: 30 }) // 18 px from the edge: inside the 32 px pointer zone
    const states: AppState[] = []
    for (let i = 0; i < 10; i++) { await page.waitForTimeout(60); states.push(await app.state()) }
    await page.mouse.up()
    expect(Math.max(...states.map((s) => s.autoPan.x))).toBeGreaterThan(50)
    expect(states.at(-1)!.camera.x).toBeGreaterThan(states[0]!.camera.x)
    expect(dragViolations(states, { thresholdPx: T_POINTER, x0 })).toEqual([])
  })

  test('corner resize of a 1:4 image: the dragged corner stays within R of the raw pointer position on BOTH axes (T = 6 → R = 9)', async ({ app, page }) => {
    await open(app)
    // 60×240 (1:4) image, scale 1 at (200, 330) → box x 170..230, y 210..450; 14 tiny candidates whose lines run through the corner's path
    const tall = await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 60; c.height = 240
      const g = c.getContext('2d')!; g.fillStyle = '#3a7'; g.fillRect(0, 0, 60, 240); g.fillStyle = '#fff'; g.fillRect(0, 0, 60, 8)
      return window.__hands.addImage(c.toDataURL('image/png'), { x: 200, y: 330, width: 60 })
    })
    for (let i = 0; i < 14; i++) await addAt(app, 'tiny', { x: 250 + i * 6, y: 470 + i * 16 }, 2)
    const it0 = byId((await app.state()).items, tall)
    expect(it0.scale).toBeCloseTo(1, 6)
    await page.evaluate((id) => window.__hands.select([id]), tall)
    await app.settle()
    const se = (await page.evaluate(() => window.__hands.getHandles())).resize.find((r) => r.id === 'se')!
    const arm0 = { x: 60, y: 240 }
    const len = Math.hypot(arm0.x, arm0.y)
    const dir = { x: arm0.x / len, y: arm0.y / len }
    const path = Array.from({ length: 150 }, (_, i) => ({ x: se.x + dir.x * (i + 1) * 2, y: se.y + dir.y * (i + 1) * 2 }))
    const states = await drag(app, { x: se.x, y: se.y }, path)
    expect(kindsSeen(states).resize, 'resize drag').toBeGreaterThan(100)
    expect(snapFrames(states), 'the corner snapped at least a few times on the way').toBeGreaterThan(2)
    expect(resizeViolations(states, { id: tall, scale0: 1, arm0, thresholdPx: T_POINTER })).toEqual([])
  })
})
