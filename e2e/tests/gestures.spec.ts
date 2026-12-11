import { test, expect } from '../lib/fixtures'
import { garbageRawHands, makeRawHand } from '../lib/raw-hand'
import { byId, dist, layoutOf, rad, screenCentre, seedThree, undoToLayout } from '../lib/scene'
import { expectCameraNear, expectItemNear, expectWorldPointFixed, historyDepth, screenToWorld, stateViolations } from '../lib/state'
import { TID } from '../lib/testids'
import { HAND_PRODUCT } from '../lib/fixtures'
import type { App } from '../lib/fixtures'
import type { Pose } from '../lib/types'

type Ids = Awaited<ReturnType<typeof seedThree>>
const sel = async (app: App) => (await app.state()).selection
const mode = async (app: App) => (await app.state()).gestureMode
const select = (app: App, ids: string[]) => app.page.evaluate((ids) => window.__hands.select(ids), ids)
const item = async (app: App, id: string) => byId((await app.state()).items, id)

test.describe('gestures (synthetic input)', () => {
  let ids: Ids
  let seeded: ReturnType<typeof layoutOf>
  let depth0 = 0
  test.beforeEach(async ({ app }) => {
    await app.open()
    await app.exactCursor()
    ids = await seedThree(app)
    seeded = layoutOf((await app.state()).items)
    depth0 = await historyDepth(app.page)
    await select(app, [])
  })

  /** Exactly one new history step exists, and one undo restores the seeded layout. */
  async function expectOneUndoStep(app: App, label: string) {
    expect(await historyDepth(app.page), `${label}: exactly one new history step`).toBe(depth0 + 1)
    await app.page.evaluate(() => window.__hands.undo())
    expect(layoutOf((await app.state()).items), `${label}: one undo restores the layout`).toEqual(seeded)
  }
  const expectNoHistory = async (app: App, label: string) =>
    expect(await historyDepth(app.page), `${label}: no history step`).toBe(depth0)

  test.describe('hover / cursor', () => {
    test('open hand moves only the cursor; nothing else changes', async ({ app }) => {
      const before = await app.state()
      const h = app.hands
      await h.move({ x: 300, y: 600 }, { ms: 0 })
      await h.move({ x: ids.pos.b.x, y: ids.pos.b.y }, { ms: 500 })
      const s = await app.state()
      expect(s.hands).toHaveLength(1)
      expect(s.hands[0]!.cursor.x).toBeCloseTo(ids.pos.b.x, 0)
      expect(s.hands[0]!.cursor.y).toBeCloseTo(ids.pos.b.y, 0)
      expect(s.hands[0]!.handedness).toBe('Right')
      expect(s.hands[0]!.pinching).toBe(false)
      expect(s.hands[0]!.hoverItemId).toBe(ids.b)
      expect(s.gestureMode).toBe('hover')
      expect(s.camera).toEqual(before.camera)
      expect(layoutOf(s.items)).toEqual(seeded)
      expect(s.selection).toEqual(before.selection)
      await expectNoHistory(app, 'hover')
    })

    test('every pose round-trips through the synthetic generator and classifier', async ({ app }) => {
      const h = app.hands
      await h.move({ x: 900, y: 600 }, { ms: 0 })
      const poses: Pose[] = ['open', 'pinch', 'middlePinch', 'fist', 'point', 'victory', 'thumbsUp']
      for (const pose of poses) {
        await h.holdPose(pose, 200)
        const hand = (await app.state()).hands[0]!
        expect(hand.pose, pose).toBe(pose)
        expect(hand.pinching, `${pose}.pinching`).toBe(pose === 'pinch')
        expect(hand.middlePinching, `${pose}.middlePinching`).toBe(pose === 'middlePinch')
        await h.holdPose('open', 200)
      }
    })

    test('non-pinch poses (fist, point, victory, thumbsUp, open) never trigger board edits', async ({ app }) => {
      const h = app.hands
      await h.move(ids.pos.a, { ms: 0 })
      for (const pose of ['fist', 'point', 'victory', 'thumbsUp', 'open'] as const) {
        await h.holdPose(pose, 150) // below the M2 pose-action holds (fist 250 ms, others 600 ms): M1 contract = poses alone never edit
        await h.move({ x: ids.pos.a.x + 200, y: ids.pos.a.y + 150 }, { ms: 300 })
        await h.move(ids.pos.a, { ms: 300 })
        const s = await app.state()
        expect(s.hands[0]!.pose, pose).toBe(pose)
        expect(s.hands[0]!.pinching, pose).toBe(false)
        expect(s.gestureMode, pose).toBe('hover')
      }
      const s = await app.state()
      expect(layoutOf(s.items)).toEqual(seeded)
      expect(s.camera).toEqual({ x: 0, y: 0, zoom: 1 })
      await expectNoHistory(app, 'non-pinch poses')
    })

    test('hand leaving the view returns to idle with no hands reported', async ({ app }) => {
      await app.hands.move({ x: 400, y: 600 }, { ms: 0 })
      expect(await mode(app)).toBe('hover')
      await app.hands.noHands(500)
      const s = await app.state()
      expect(s.hands).toEqual([])
      expect(s.gestureMode).toBe('idle')
    })

    test('two hands report independent cursors and handedness', async ({ app }) => {
      const h = app.hands
      await h.move({ x: 300, y: 600 }, { hand: 'Left', ms: 0 })
      await h.move({ x: 900, y: 500 }, { hand: 'Right', ms: 0 })
      await h.idle(100)
      const s = await app.state()
      expect(s.hands).toHaveLength(2)
      const L = s.hands.find((x) => x.handedness === 'Left')!, R = s.hands.find((x) => x.handedness === 'Right')!
      expect(dist(L.cursor, { x: 300, y: 600 })).toBeLessThan(0.5)
      expect(dist(R.cursor, { x: 900, y: 500 })).toBeLessThan(0.5)
      expect(s.gestureMode).toBe('hover')
    })

    test('smoothing: first frame lands exactly, then the cursor converges monotonically to a held jump target', async ({ app }) => {
      await app.page.evaluate(() => window.__hands.setTuning({ smoothing: { enabled: true } }))
      const h = app.newDriver({ fps: 60 })
      await h.show('Right', 'open', { x: 200, y: 200 })
      const first = (await app.state()).hands[0]!
      // landmarks travel as float32, so 'exact' means within float32 rounding (~1e-5 px at this magnitude)
      expect(first.cursor.x).toBeCloseTo(200, 3)
      expect(first.cursor.y).toBeCloseTo(200, 3)
      h.set('Right', { x: 600, y: 500 })
      const trace = await h.playRecorded(h.hold(2000))
      const d = trace.map((s) => dist(s.cursors[0]!, { x: 600, y: 500 }))
      expect(d[0]!, 'filter lags behind the jump on the first frame').toBeGreaterThan(1)
      for (let i = 1; i < d.length; i++) expect(d[i]!, `distance non-increasing at frame ${i}`).toBeLessThanOrEqual(d[i - 1]! + 1e-4) // 1e-4 px: float32 landmark rounding (see above) — the new active area has a ~3× gain, so the converged tail jitters at ~1e-5
      expect(d.at(-1)!, 'converged after 2 s').toBeLessThan(1)
    })
  })

  test.describe('one-hand pinch', () => {
    test('pinch-drag on empty canvas pans by the matching world delta', async ({ app }) => {
      const h = app.hands
      await h.move({ x: 1000, y: 650 }, { ms: 0 })
      await h.pinchDown()
      await h.dragTo({ x: 800, y: 500 }, { ms: 400 })
      expect(await mode(app)).toBe('pan')
      await h.idle(150)
      await h.release()
      await expectCameraNear(app.page, { x: 200, y: 150, zoom: 1 }, { pos: 0.5 })
      expect(await mode(app)).toBe('hover')
      await expectNoHistory(app, 'camera pan is not undoable')
    })

    test('pan delta is divided by zoom', async ({ app }) => {
      // camera placed so none of the seeded items is on screen: the pinch starts on empty canvas
      await app.page.evaluate(() => window.__hands.setCamera({ x: -1000, y: -1000, zoom: 2 }))
      await app.hands.pinchDrag({ x: 1000, y: 650 }, { x: 800, y: 550 }, { ms: 400 })
      await expectCameraNear(app.page, { x: -1000 + 100, y: -1000 + 50, zoom: 2 }, { pos: 0.5 })
    })

    test('pinch-drag on an image moves it by the cursor delta, selects it; one undo reverts', async ({ app }) => {
      const h = app.hands
      await h.move(ids.pos.a, { ms: 0 })
      await h.pinchDown()
      await h.dragTo({ x: ids.pos.a.x + 120, y: ids.pos.a.y + 60 }, { ms: 400 })
      const mid = await app.state()
      expect(mid.gestureMode).toBe('move')
      expect(mid.selection).toEqual([ids.a])
      await h.idle(100)
      await h.release()
      await expectItemNear(app.page, ids.a, { x: ids.pos.a.x + 120, y: ids.pos.a.y + 60 }, { pos: 0.5 })
      await expectCameraNear(app.page, { x: 0, y: 0 }, { pos: 0.001 })
      await expectOneUndoStep(app, 'move')
    })

    test('move scales with zoom (world delta = cursor delta / zoom)', async ({ app }) => {
      await app.page.evaluate(() => window.__hands.setCamera({ x: 0, y: 0, zoom: 2 }))
      await app.settle()
      const c = screenCentre(await item(app, ids.a))
      await app.hands.pinchDrag(c, { x: c.x + 100, y: c.y + 40 }, { ms: 300 })
      await expectItemNear(app.page, ids.a, { x: ids.pos.a.x + 50, y: ids.pos.a.y + 20 }, { pos: 0.5 })
    })

    test('dragging a selected item moves the whole multi-selection', async ({ app }) => {
      await select(app, [ids.a, ids.b])
      await app.hands.pinchDrag(ids.pos.a, { x: ids.pos.a.x + 50, y: ids.pos.a.y + 100 }, { ms: 300 })
      await expectItemNear(app.page, ids.a, { x: ids.pos.a.x + 50, y: ids.pos.a.y + 100 }, { pos: 0.5 })
      await expectItemNear(app.page, ids.b, { x: ids.pos.b.x + 50, y: ids.pos.b.y + 100 }, { pos: 0.5 })
      await expectItemNear(app.page, ids.c, ids.pos.c, { pos: 0.001 })
    })

    test('a locked item pans the canvas instead of moving', async ({ app, page }) => {
      await select(app, [ids.a])
      await page.keyboard.press('l')
      await app.hands.pinchDrag(ids.pos.a, { x: ids.pos.a.x - 100, y: ids.pos.a.y }, { ms: 300 })
      await expectItemNear(page, ids.a, ids.pos.a, { pos: 0.001 })
      await expectCameraNear(page, { x: 100 }, { pos: 0.5 })
    })

    test('pinch tap selects only the tapped item, tap on empty canvas clears; no history, no drift', async ({ app }) => {
      const h = app.hands
      await h.tap(ids.pos.a)
      expect(await sel(app)).toEqual([ids.a])
      await h.tap(ids.pos.b)
      expect(await sel(app)).toEqual([ids.b])
      await h.tap({ x: 1000, y: 650 })
      expect(await sel(app)).toEqual([])
      const s = await app.state()
      expect(layoutOf(s.items)).toEqual(seeded)
      expect(s.camera).toEqual({ x: 0, y: 0, zoom: 1 })
      await expectNoHistory(app, 'taps')
    })

    /** pinch for exactly `frames` frames (30 fps), moving `dx` px on the second frame, then release */
    async function pinchFor(app: App, at: { x: number; y: number }, frames: number, dx = 0) {
      const h = app.hands
      await h.move(at, { ms: 0 })
      h.set('Right', { pose: 'pinch' })
      await h.play([h.hold(h.frameMs)[0]!])
      if (dx) h.set('Right', { x: at.x + dx })
      await h.play(Array.from({ length: frames - 1 }, () => h.hold(h.frameMs)[0]!))
      await h.release({ holdMs: 200 })
    }

    test('tap duration boundary: 8 pinch frames (267 ms) is a tap, 11 frames (367 ms) is not (tap.maxMs = 300)', async ({ app }) => {
      await select(app, [ids.a])
      await pinchFor(app, { x: 1000, y: 650 }, 8)
      expect(await sel(app), 'short pinch on empty canvas clears the selection').toEqual([])
      await select(app, [ids.a])
      await pinchFor(app, { x: 1000, y: 650 }, 11)
      expect(await sel(app), 'long pinch is a pan, not a tap').toEqual([ids.a])
    })

    test('tap travel boundary: 12 px is a tap, 24 px is a pan (tap.maxMovePx = 16)', async ({ app }) => {
      await select(app, [ids.a])
      await pinchFor(app, { x: 1000, y: 650 }, 5, 12)
      expect(await sel(app)).toEqual([])
      await expectCameraNear(app.page, { x: 0, y: 0 }, { pos: 0.001 })
      await select(app, [ids.a])
      await pinchFor(app, { x: 1000, y: 650 }, 5, 24)
      expect(await sel(app)).toEqual([ids.a])
      await expectCameraNear(app.page, { x: -24, y: 0 }, { pos: 0.5 })
    })

    test('a tap with a few px of motion restores the item and records no history', async ({ app }) => {
      const h = app.hands
      await h.move(ids.pos.a, { ms: 0 })
      await h.pinchDown({ holdMs: 60 })
      await h.dragTo({ x: ids.pos.a.x + 8, y: ids.pos.a.y + 5 }, { ms: 60 })
      await h.release({ holdMs: 100 })
      expect(await sel(app)).toEqual([ids.a])
      await expectItemNear(app.page, ids.a, ids.pos.a, { pos: 0.001 })
      await expectNoHistory(app, 'micro-move tap')
    })

    test('release is confirmed after pinch.releaseMs of open frames; mode goes hover on that same frame; drag is frozen meanwhile', async ({ app }) => {
      const h = app.newDriver({ fps: 60 })
      await h.move(ids.pos.a, { ms: 0 })
      await h.pinchDown({ holdMs: 100 })
      await h.dragTo({ x: ids.pos.a.x + 100, y: ids.pos.a.y }, { ms: 300 })
      await h.idle(100)
      const frozenAt = await item(app, ids.a)
      h.set('Right', { pose: 'open', x: ids.pos.a.x + 160 }) // keeps moving while the release is pending
      const trace = await h.playRecorded(h.hold(150))
      const t0 = trace[0]!.t
      const releaseIdx = trace.findIndex((s) => s.t - t0 >= 15) // pinch.releaseMs = 15 (TEST_API §11.1): the second open frame at 60 fps
      expect(releaseIdx).toBe(1)
      trace.forEach((s, k) => {
        if (k < releaseIdx) { expect(s.pinching[0], `frame ${k} still pinching`).toBe(true); expect(s.mode, `frame ${k}`).toBe('move') }
        else { expect(s.pinching[0], `frame ${k} released`).toBe(false); expect(s.mode, `frame ${k}`).toBe('hover') }
      })
      await expectItemNear(app.page, ids.a, { x: frozenAt.x, y: frozenAt.y }, { pos: 0.5 })
    })

    test('one-hand zoom (thumb+middle pinch, move up) zooms about the pinch start point', async ({ app }) => {
      const p = { x: 640, y: 560 }
      const w0 = await screenToWorld(app.page, p)
      const h = app.hands
      await h.move(p, { ms: 0 })
      await h.holdPose('middlePinch', 100)
      await h.dragTo({ x: p.x, y: p.y - 100 }, { ms: 400 })
      expect(await mode(app)).toBe('oneHandZoom')
      await h.idle(100)
      await expectCameraNear(app.page, { zoom: Math.exp(0.6) }, { zoom: 0.002 })
      await expectWorldPointFixed(app.page, p, w0, 0.5)
      await h.release()
      await h.holdPose('middlePinch', 100)
      await h.dragTo({ x: p.x, y: p.y + 200 }, { ms: 400 })
      await h.idle(100)
      await h.release()
      const z = (await app.state()).camera.zoom
      expect(z).toBeLessThan(Math.exp(0.6))
      expect(z).toBeGreaterThan(0.02)
    })
  })

  test.describe('two-hand gestures', () => {
    // Canvas-mode gestures start in the free area right of the seeded items (x > 800 or y > 700).
    const free = { x: 1000, y: 560 }

    test('spread zooms the canvas about the midpoint (world point under the midpoint stays fixed)', async ({ app }) => {
      const w0 = await screenToWorld(app.page, free)
      await app.hands.twoHand({ center: free, spread: [200, 400], ms: 600, release: false })
      expect(await mode(app)).toBe('twoHandCanvas')
      const cam = (await app.state()).camera
      expect(cam.zoom).toBeCloseTo(2, 2) // zoom ∝ spread ratio (d / d0)
      await expectWorldPointFixed(app.page, free, w0, 0.5)
      await app.hands.dropHand(undefined, 2)
      await app.hands.noHands(300)
      expect(await mode(app)).toBe('idle')
    })

    test('pinching hands together zooms out', async ({ app }) => {
      await app.hands.twoHand({ center: free, spread: [500, 250], ms: 500 })
      await expectCameraNear(app.page, { zoom: 0.5 }, { zoom: 0.01 })
    })

    test('moving the midpoint pans with it (zoom unchanged when the spread is constant)', async ({ app }) => {
      const start = { x: 950, y: 600 }, end = { x: 1050, y: 450 }
      const w0 = await screenToWorld(app.page, start)
      await app.hands.twoHand({ center: [start, end], spread: [300, 300], ms: 500 })
      await expectWorldPointFixed(app.page, end, w0, 0.5)
      await expectCameraNear(app.page, { zoom: 1 }, { zoom: 0.001 })
    })

    test('canvas two-hand rotation does not rotate the canvas or items', async ({ app }) => {
      await app.hands.twoHand({ center: free, spread: [200, 200], angleDeg: [0, 60], ms: 400 })
      expect(layoutOf((await app.state()).items)).toEqual(seeded)
      await expectNoHistory(app, 'canvas two-hand')
    })

    test('extreme spread is clamped; state stays finite and zoom within [0.02, 32]', async ({ app }) => {
      await app.hands.twoHand({ center: free, spread: [20, 1200], ms: 600 })
      let s = await app.state()
      expect(stateViolations(s)).toEqual([])
      expect(s.camera.zoom).toBeCloseTo(32, 6)
      await app.hands.twoHand({ center: free, spread: [1200, 20], ms: 600 })
      s = await app.state()
      expect(stateViolations(s)).toEqual([])
      expect(s.camera.zoom).toBeGreaterThanOrEqual(0.02 - 1e-9)
    })

    test('two hands on an image scale and rotate it about the midpoint; whole gesture is one undo step', async ({ app }) => {
      const c = ids.pos.a
      await app.hands.twoHand({ center: c, spread: [100, 150], angleDeg: [0, 30], ms: 500, release: false })
      expect(await mode(app)).toBe('twoHandItems')
      await app.hands.idle(100)
      await app.hands.dropHand(undefined, 2)
      await app.hands.noHands(300)
      const it = await item(app, ids.a)
      expect(it.scale).toBeCloseTo(1.5, 2)
      expect(it.rotation).toBeCloseTo(rad(30), 2)
      expect(dist(it, c)).toBeLessThan(0.5)
      expect(await sel(app)).toContain(ids.a)
      await expectOneUndoStep(app, 'two-hand items')
      await expectCameraNear(app.page, { x: 0, y: 0, zoom: 1 }, { pos: 0.001 })
    })

    test('translating the midpoint moves the targeted item along with the gesture', async ({ app }) => {
      const a = ids.pos.a
      await app.hands.twoHand({ center: [a, { x: a.x + 60, y: a.y + 90 }], spread: [100, 100], ms: 400 })
      await expectItemNear(app.page, ids.a, { x: a.x + 60, y: a.y + 90, scale: 1 }, { pos: 0.5 })
    })

    test('with a selection but both pinches on empty space the canvas zooms and the selection is left alone (§12.12.4: only a pinch that started on an item targets items)', async ({ app }) => {
      await select(app, [ids.a])
      await app.hands.twoHand({ center: free, spread: [120, 240], ms: 400, release: false })
      expect(await mode(app)).toBe('twoHandCanvas')
      await app.hands.dropHand(undefined, 2)
      await app.hands.noHands(300)
      const it = await item(app, ids.a)
      expect(it.scale).toBe(1)
      expect([it.x, it.y]).toEqual([ids.pos.a.x, ids.pos.a.y])
      await expectCameraNear(app.page, { zoom: 2 }, { zoom: 0.01 })
    })

    test('releasing one hand continues as a one-hand drag (items: twoHandItems → move) on that same frame; one undo step', async ({ app }) => {
      const h = app.newDriver({ fps: 60 })
      await h.twoHand({ center: ids.pos.a, spread: [100, 100], ms: 100, release: false })
      expect(await mode(app)).toBe('twoHandItems')
      h.set('Left', { pose: 'open' })
      const trace = await h.playRecorded(h.hold(150))
      const first = trace.findIndex((s) => s.pinching.filter(Boolean).length === 1)
      expect(first, 'left release confirmed').toBeGreaterThan(0)
      expect(trace[first]!.mode, 'mode flips to move on the frame the release is confirmed').toBe('move')
      expect(trace[first - 1]!.mode).toBe('twoHandItems')
      const before = await item(app, ids.a)
      await h.dragTo({ x: h.position('Right').x + 80, y: h.position('Right').y + 40 }, { ms: 300 })
      await h.idle(100)
      await expectItemNear(app.page, ids.a, { x: before.x + 80, y: before.y + 40 }, { pos: 0.5 })
      await h.release()
      expect(await mode(app)).toBe('hover')
      await expectOneUndoStep(app, 'two-hand then one-hand')
    })

    test('releasing one hand of a canvas two-hand gesture continues as pan', async ({ app }) => {
      const h = app.newDriver({ fps: 60 })
      await h.twoHand({ center: free, spread: [300, 300], ms: 100, release: false })
      expect(await mode(app)).toBe('twoHandCanvas')
      h.set('Left', { pose: 'open' })
      const trace = await h.playRecorded(h.hold(150))
      const first = trace.findIndex((s) => s.pinching.filter(Boolean).length === 1)
      expect(trace[first]!.mode).toBe('pan')
      const cam0 = (await app.state()).camera
      await h.dragTo({ x: h.position('Right').x - 60, y: h.position('Right').y }, { ms: 300 })
      await h.idle(150)
      await expectCameraNear(app.page, { x: cam0.x + 60 / cam0.zoom, zoom: cam0.zoom }, { pos: 0.5 })
    })

    test('both hands released on the same frame → hover (idle if none remain)', async ({ app }) => {
      const h = app.newDriver({ fps: 60 })
      await h.twoHand({ center: free, spread: [300, 300], ms: 100, release: false })
      h.set('Left', { pose: 'open' }); h.set('Right', { pose: 'open' })
      const trace = await h.playRecorded(h.hold(150))
      const first = trace.findIndex((s) => s.pinching.every((p) => !p))
      expect(trace[first]!.mode).toBe('hover')
      await h.noHands(300)
      expect(await mode(app)).toBe('idle')
    })
  })

  test.describe('hand loss, flicker and bad input', () => {
    test('hand lost mid-drag commits cleanly; one undo reverts the entire drag', async ({ app }) => {
      const h = app.hands
      await h.pinchDrag(ids.pos.a, { x: ids.pos.a.x + 100, y: ids.pos.a.y + 50 }, { ms: 400, release: false })
      await h.dropHand('Right', 2)
      await h.noHands(400) // > lostGraceMs (150)
      const s = await app.state()
      expect(s.hands).toEqual([])
      expect(s.gestureMode).toBe('idle')
      await expectItemNear(app.page, ids.a, { x: ids.pos.a.x + 100, y: ids.pos.a.y + 50 }, { pos: 0.5 })
      await expectOneUndoStep(app, 'hand lost')
    })

    test('a hand that vanishes for less than the grace period keeps the gesture alive', async ({ app }) => {
      const h = app.hands
      await h.pinchDrag(ids.pos.a, { x: ids.pos.a.x + 60, y: ids.pos.a.y }, { ms: 300, release: false })
      await h.dropHand('Right', 2) // ~66 ms < 150 ms
      await h.show('Right', 'pinch', { x: ids.pos.a.x + 60, y: ids.pos.a.y })
      expect(await mode(app)).toBe('move')
      await h.dragTo({ x: ids.pos.a.x + 160, y: ids.pos.a.y + 40 }, { ms: 300 })
      await h.idle(100)
      await h.release()
      await expectItemNear(app.page, ids.a, { x: ids.pos.a.x + 160, y: ids.pos.a.y + 40 }, { pos: 0.5 })
      await expectOneUndoStep(app, 'grace re-appearance')
    })

    test('hand lost mid-pan commits; camera stays where the pan ended', async ({ app }) => {
      await app.hands.pinchDrag({ x: 1000, y: 650 }, { x: 900, y: 600 }, { ms: 300, release: false })
      await app.hands.idle(200)
      await app.hands.dropHand('Right', 2)
      await app.hands.noHands(400)
      await expectCameraNear(app.page, { x: 100, y: 50 }, { pos: 0.5 })
      expect(await mode(app)).toBe('idle')
    })

    test('position jitter during a motionless pinch does not flicker the pinch or the mode', async ({ app }) => {
      const h = app.hands
      await h.move(ids.pos.a, { ms: 0 })
      h.setJitter(2.5, 7)
      h.set('Right', { pose: 'pinch' })
      const trace = await h.playRecorded(h.hold(600))
      expect(trace.every((s) => s.pinching[0] === true), 'pinching stays true').toBe(true)
      expect(trace.every((s) => s.mode === 'move'), 'mode stays move').toBe(true)
      h.setJitter(0)
      await h.release()
      const it = await item(app, ids.a)
      // no dead-zone (TEST_API §5.5): the item follows the noisy cursor; the injected noise is bounded by ±2·jitterPx per axis (HandDriver), so |Δ| ≤ 2·2.5·√2
      expect(dist(it, ids.pos.a)).toBeLessThanOrEqual(2 * 2.5 * Math.SQRT2 + 0.01)
    })

    test('jitter on an open hand never engages a pinch', async ({ app }) => {
      const h = app.hands
      await h.move(ids.pos.b, { ms: 0 })
      h.setJitter(4, 3)
      const trace = await h.playRecorded(h.hold(1000))
      expect(trace.some((s) => s.pinching[0])).toBe(false)
      expect(trace.every((s) => s.mode === 'hover')).toBe(true)
      await expectNoHistory(app, 'open-hand jitter')
    })

    test('pinch hysteresis (TEST_API §11.1): between enter (0.22) and the adaptive release threshold the previous state holds', async ({ app }) => {
      // from open: nothing at or above enter engages
      const dead = [0.25, 0.3, 0.26, 0.29, 0.27, 0.3, 0.25]
      let r = await app.hands.rawPinchRatioSequence([1.0, 1.0, 0.9, ...dead, ...dead])
      expect(r.some(Boolean), 'ratios ≥ enter must not engage from open').toBe(false)
      // engaged at 0.10 (contact 0.10, release threshold 0.17): ratios up to 0.16 hold
      const held = [0.12, 0.16, 0.13, 0.15, 0.11, 0.16, 0.14]
      r = await app.newDriver().rawPinchRatioSequence([0.1, 0.1, 0.1, ...held, ...held, ...held])
      expect(r.slice(2).every(Boolean), 'ratios below contact + release must not release once engaged').toBe(true)
      // two consecutive frames above the threshold release (second one confirms)
      r = await app.newDriver().rawPinchRatioSequence([0.1, 0.1, 0.9, 0.9, 0.9])
      expect(r).toEqual([true, true, true, false, false]) // the first 0.9 frame only starts the pending release
    })

    test('low-score synthetic hands are ignored', async ({ app }) => {
      const h = app.hands
      h.set('Right', { x: ids.pos.a.x, y: ids.pos.a.y, pose: 'pinch', score: 0.1 })
      await h.idle(300)
      const s = await app.state()
      expect(s.hands).toEqual([])
      expect(s.gestureMode).toBe('idle')
      await expectNoHistory(app, 'low-score hand')
    })

    test('garbage raw frames (NaN, Infinity, zeros, far outside, low score) are ignored without throwing or corrupting state', async ({ app }) => {
      const { noLandmarks: _n, tooFewLandmarks: _t, ...garbage } = garbageRawHands()
      const h = app.hands
      const thrown: Record<string, string> = {}
      for (const [name, hand] of Object.entries(garbage)) {
        try { await h.pushRaw(hand); await h.pushRaw() } catch (e) { thrown[name] = String((e as Error).message) }
      }
      expect(thrown, 'pushRawFrame must not throw for malformed-but-21-landmark hands').toEqual({})
      await h.noHands(300)
      const s = await app.state()
      expect(stateViolations(s)).toEqual([])
      expect(layoutOf(s.items)).toEqual(seeded)
      expect(s.camera).toEqual({ x: 0, y: 0, zoom: 1 })
      await expectNoHistory(app, 'garbage frames')
      await h.move({ x: 500, y: 300 }, { ms: 0 })
      expect((await app.state()).hands, 'pipeline is not poisoned').toHaveLength(1)
    })

    test('raw frames that violate the 21-landmark contract are rejected with a clear error and change nothing', async ({ app }) => {
      const { noLandmarks, tooFewLandmarks } = garbageRawHands()
      const before = await app.state()
      const errs = await app.page.evaluate((hands) => hands.map((h) => { try { window.__hands.pushRawFrame({ t: 7_000_000, hands: [h] }); return null } catch (e) { return String((e as Error).message) } }), [noLandmarks!, tooFewLandmarks!])
      expect(errs.every((e) => e && /21/.test(e))).toBe(true)
      const after = await app.state()
      expect(after.hands).toEqual(before.hands)
      expect(layoutOf(after.items)).toEqual(seeded)
    })

    test('a plausible raw hand produces a cursor; duplicate timestamps do not break timing', async ({ app }) => {
      const hand = makeRawHand({ x: 0.5, y: 0.5, pose: 'open' })
      await app.page.evaluate((hand) => {
        window.__hands.pushRawFrame({ t: 9_000_000, hands: [hand] })
        window.__hands.pushRawFrame({ t: 9_000_000, hands: [hand] })
        window.__hands.pushRawFrame({ t: 9_000_033, hands: [hand] })
      }, hand)
      const s = await app.state()
      expect(stateViolations(s)).toEqual([])
      expect(s.hands.length).toBeLessThanOrEqual(1)
    })

    test('timestamps must be non-decreasing: a backwards frame is rejected', async ({ app }) => {
      const err = await app.page.evaluate(() => {
        window.__hands.pushFrame({ t: 8_000_100, hands: [] })
        try { window.__hands.pushFrame({ t: 8_000_000, hands: [] }); return null } catch (e) { return String((e as Error).message) }
      })
      expect(err).toMatch(/non-decreasing/)
    })
  })

  test.describe('pause', () => {
    test('paused: cursors are tracked but the board is untouched; resume re-enables gestures', async ({ app, page }) => {
      const pause = page.getByTestId(TID.pause)
      await pause.click()
      await expect(pause).toHaveAttribute('aria-pressed', 'true')
      expect((await app.state()).paused).toBe(true)
      await app.hands.pinchDrag(ids.pos.a, { x: ids.pos.a.x + 150, y: ids.pos.a.y + 80 }, { ms: 300, release: false })
      const s = await app.state()
      expect(s.hands).toHaveLength(1)
      expect(s.hands[0]!.cursor.x).toBeCloseTo(ids.pos.a.x + 150, 0)
      expect(s.gestureMode).toBe('hover')
      expect(layoutOf(s.items)).toEqual(seeded)
      expect(s.camera).toEqual({ x: 0, y: 0, zoom: 1 })
      await app.hands.release()
      await app.hands.dropHand(undefined, 2)
      await app.hands.noHands(300)
      expect(await mode(app), 'idle once no hand is tracked').toBe('idle')

      await page.keyboard.press('p') // hotkey toggles back
      await expect(pause).toHaveAttribute('aria-pressed', 'false')
      await app.hands.pinchDrag(ids.pos.a, { x: ids.pos.a.x + 50, y: ids.pos.a.y }, { ms: 300 })
      await expectItemNear(page, ids.a, { x: ids.pos.a.x + 50 }, { pos: 0.5 })
    })

    test('pausing mid-gesture commits it synchronously; gestureMode is exactly hover while a hand is tracked', async ({ app, page }) => {
      await app.hands.pinchDrag(ids.pos.a, { x: ids.pos.a.x + 90, y: ids.pos.a.y + 30 }, { ms: 300, release: false })
      expect(await mode(app)).toBe('move')
      const m = await page.evaluate(() => { window.__hands.setPaused(true); return window.__hands.getState().gestureMode })
      expect(m, 'committed inside setPaused(true)').toBe('hover')
      await app.hands.idle(200)
      expect(await mode(app)).toBe('hover')
      await expectItemNear(page, ids.a, { x: ids.pos.a.x + 90, y: ids.pos.a.y + 30 }, { pos: 0.5 })
      await expectOneUndoStep(app, 'pause commit')
    })

    test('pausing with no tracked hand reports idle', async ({ app, page }) => {
      const m = await page.evaluate(() => { window.__hands.setPaused(true); return window.__hands.getState().gestureMode })
      expect(m).toBe('idle')
    })

    test('the pause button and the P hotkey toggle the same flag', async ({ app, page }) => {
      await page.getByTestId(TID.pause).click()
      expect((await app.state()).paused).toBe(true)
      await page.keyboard.press('p')
      expect((await app.state()).paused).toBe(false)
      await page.evaluate(() => window.__hands.setPaused(true))
      await expect(page.getByTestId(TID.pause)).toHaveAttribute('aria-pressed', 'true')
    })
  })

  test.describe('gestures + mouse', () => {
    test('hand gesture is ignored while a mouse drag is active; both leave a consistent, fully undoable state', async ({ app, page }) => {
      await page.mouse.move(ids.pos.a.x, ids.pos.a.y)
      await page.mouse.down()
      await page.mouse.move(ids.pos.a.x + 60, ids.pos.a.y + 20, { steps: 6 })
      await app.hands.pinchDrag(ids.pos.b, { x: ids.pos.b.x + 100, y: ids.pos.b.y + 100 }, { ms: 300 })
      await expectItemNear(page, ids.b, ids.pos.b, { pos: 0.001 }) // hand ignored during the pointer drag
      await page.mouse.move(ids.pos.a.x + 100, ids.pos.a.y + 40, { steps: 6 })
      await page.mouse.up()
      await expectItemNear(page, ids.a, { x: ids.pos.a.x + 100, y: ids.pos.a.y + 40 }, { pos: 0.01 })
      expect(stateViolations(await app.state())).toEqual([])
      expect(await undoToLayout(app, seeded), 'unwinding returns to the seeded layout').toBeGreaterThan(0)
    })

    test('a mouse press during a hand drag cannot corrupt state', async ({ app, page }) => {
      const h = app.hands
      await h.pinchDrag(ids.pos.a, { x: ids.pos.a.x + 80, y: ids.pos.a.y + 40 }, { ms: 300, release: false })
      await page.mouse.move(ids.pos.c.x, ids.pos.c.y)
      await page.mouse.down()
      await h.dragTo({ x: ids.pos.a.x + 120, y: ids.pos.a.y + 60 }, { ms: 200 })
      await page.mouse.move(ids.pos.c.x + 50, ids.pos.c.y + 30, { steps: 5 })
      await page.mouse.up()
      await h.idle(100)
      await h.release()
      await h.dropHand(undefined, 2)
      await h.noHands(300)
      const s = await app.state()
      expect(stateViolations(s)).toEqual([])
      expect(s.items).toHaveLength(3)
      expect(['idle', 'hover']).toContain(s.gestureMode)
      expect(await undoToLayout(app, seeded)).toBeGreaterThan(0)
    })

    test('mouse wheel zoom while a hand hovers does not disturb the hand cursor', async ({ app, page }) => {
      await app.hands.move({ x: 700, y: 400 }, { ms: 0 })
      await page.mouse.move(300, 300)
      await page.mouse.wheel(0, -200)
      await app.hands.idle(100)
      const s = await app.state()
      expect(stateViolations(s)).toEqual([])
      expect(s.hands).toHaveLength(1)
      expect(s.hands[0]!.cursor.x).toBeCloseTo(700, 0)
    })
  })

  test.describe('fuzz', () => {
    for (const seed of [11, 2024, 90210]) {
      test(`seeded gesture fuzz (seed ${seed}) keeps every invariant`, async ({ app, page }) => {
        test.setTimeout(180_000)
        // the fuzz runs on PRODUCT defaults (every §12 hand feature on, snapping on, smoothing on): the invariants must hold with all of them
        await page.evaluate((p) => window.__hands.setTuning({ ...p, smoothing: { enabled: true }, snap: { enabled: true } }), HAND_PRODUCT)
        const v = app.viewport()
        const violations: string[] = []
        const log = await app.hands.fuzz({
          steps: 120, seed, bounds: { w: v.width, h: v.height },
          onStep: async (i, what) => {
            const s = await app.state()
            for (const m of stateViolations(s)) violations.push(`step ${i} (${what}): ${m}`)
            if (s.camera.zoom < 0.02 - 1e-9 || s.camera.zoom > 32 + 1e-9) violations.push(`step ${i} (${what}): zoom out of bounds ${s.camera.zoom}`)
            // (the old "exactly 3 items" invariant is gone: with radial duplicate / delete and the drag dock, gestures can add and remove items; history still unwinds below)
          },
        })
        expect(violations, `fuzz log tail: ${log.slice(-8).join(' | ')}`).toEqual([])
        await app.hands.dropHand(undefined, 3)
        await app.hands.noHands(600)
        const s = await app.state()
        expect(s.gestureMode).toBe('idle')
        expect(s.hands).toEqual([])
        expect(stateViolations(s)).toEqual([])
        // gestures only ever edit the 3 known items, so unwinding history must pass through the seeded layout exactly
        expect(await undoToLayout(app, seeded), 'history unwinds to the seeded layout').toBeGreaterThanOrEqual(0)
        await app.resetCamera() // gestures pan/zoom the camera
        await page.mouse.click(ids.pos.b.x, ids.pos.b.y)
        expect((await app.state()).selection).toEqual([ids.b])
      })
    }
  })
})
