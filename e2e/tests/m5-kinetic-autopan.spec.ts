// Kinetic hand pan (TEST_API §12.5), edge auto-pan (§12.7.3) and the uiCursor clamp for single-hand drags (§12.0).
// Glides use the manual motion clock (`setMotionClock('manual')` + `advanceMotion`), so every number below is deterministic — except the
// one "real clock" test, which only checks the shape of the glide.
import { test, expect } from '../lib/fixtures'
import type { App } from '../lib/fixtures'
import { line } from '../lib/paths'
import type { Pt } from '../lib/hand-driver'
import { addAt, byId, seedThree } from '../lib/scene'
import type { AppState } from '../lib/types'

const FPS_MS = 1000 / 30
const open = async (app: App, patch: Record<string, unknown> = {}) => {
  await app.open({ hand: 'default', snap: false })
  await app.exactCursor()
  await app.page.evaluate(() => window.__hands.setMotionClock('manual'))
  if (Object.keys(patch).length) await app.page.evaluate((p) => window.__hands.setTuning(p as never), patch)
}
const speed = (s: AppState) => Math.hypot(s.motion.vx, s.motion.vy)
const advance = (app: App, ms: number) => app.page.evaluate((ms) => window.__hands.advanceMotion(ms), ms)

/** One-hand pan release: pinch on empty canvas at `from`, move `perFrame` px/frame along (−1, 0) for `n` frames, release moving. Returns the camera at release. */
async function panAndRelease(app: App, perFrame: number, n = 10, o: { from?: Pt; stillFrames?: number } = {}) {
  const h = app.hands
  const from = o.from ?? { x: 1200, y: 450 }
  await h.move(from, { ms: 0 }); await h.idle(200)
  await h.pinchDown({ holdMs: 100 })
  const pts = Array.from({ length: n }, (_, i) => ({ x: from.x - perFrame * (i + 1), y: from.y }))
  await h.play(h.track(pts, { pose: 'pinch' }))
  if (o.stillFrames) await h.play(h.stay(o.stillFrames * FPS_MS, { pose: 'pinch' }))
  const cam = (await app.state()).camera
  // the hand opens while still travelling at the same speed: only the CLOSED frames count (§12.5)
  const last = pts.at(-1)!
  await h.play(h.track([{ x: last.x - perFrame, y: last.y }, { x: last.x - 2 * perFrame, y: last.y }, { x: last.x - 3 * perFrame, y: last.y }], { pose: 'open' }))
  return { cam: (await app.state()).camera, camAtLastClosed: cam }
}

test.describe('kinetic pan (§12.5)', () => {
  test('a 3000 px/s release glides ≈ 1.6 s and ≈ 975 px: v(t) = v₀·exp(−t/325 ms), stops below 20 px/s; state.motion reports it', async ({ app }) => {
    await open(app)
    await seedThree(app)
    const { cam } = await panAndRelease(app, 100, 8, { from: { x: 1270, y: 560 } })
    const s0 = await app.state()
    expect(s0.motion.kind).toBe('inertia')
    expect(speed(s0)).toBeGreaterThan(3000 * 0.92); expect(speed(s0)).toBeLessThan(3000 * 1.08)
    expect(s0.camera, 'the glide has not advanced yet (manual clock)').toEqual(cam)
    let elapsed = 0
    const trace: Array<{ t: number; v: number }> = []
    while ((await app.state()).motion.kind === 'inertia' && elapsed < 4000) { await advance(app, 50); elapsed += 50; trace.push({ t: elapsed, v: speed(await app.state()) }) }
    expect(elapsed, 'glide duration ≈ 1.6 s').toBeGreaterThan(1400); expect(elapsed).toBeLessThan(1900)
    const end = (await app.state()).camera
    const dist = Math.hypot(end.x - cam.x, end.y - cam.y)
    expect(dist, '(3000 − 20) · 0.325 s ≈ 968 px').toBeGreaterThan(870); expect(dist).toBeLessThan(1070)
    expect(end.x, 'the camera keeps moving the way the pan was moving (hand left → camera right)').toBeGreaterThan(cam.x)
    // exponential decay: v at 325 ms ≈ v₀/e
    const at325 = trace.find((p) => p.t >= 300 && p.t <= 350)!
    expect(at325.v / speed(s0), 'v(≈ 325 ms) / v₀').toBeGreaterThan(0.33); expect(at325.v / speed(s0)).toBeLessThan(0.43)
    expect((await app.state()).motion.kind).toBe('none')
  })

  test('below kinetic.minSpeed (300 px/s) there is no glide; just above there is one', async ({ app }) => {
    await open(app)
    await seedThree(app)
    await panAndRelease(app, 6.5) // 195 px/s
    expect((await app.state()).motion.kind).toBe('none')
    await app.hands.dropHand(undefined, 3); await app.hands.noHands(300)
    await panAndRelease(app, 14, 8) // 420 px/s
    expect((await app.state()).motion.kind).toBe('inertia')
  })

  test('the release velocity is capped at 6000 px/s', async ({ app }) => {
    await open(app)
    await seedThree(app)
    await panAndRelease(app, 400, 5, { from: { x: 1200, y: 560 } }) // 12 000 px/s of hand motion (pan uses the UNCLAMPED cursor)
    const s = await app.state()
    expect(s.motion.kind).toBe('inertia')
    expect(speed(s)).toBeLessThanOrEqual(6000 * 1.01); expect(speed(s)).toBeGreaterThan(6000 * 0.9)
  })

  test('a hand that was still for the last ≥ 80 ms before releasing (closed frames) does not glide', async ({ app }) => {
    await open(app)
    await seedThree(app)
    await panAndRelease(app, 100, 6, { from: { x: 1200, y: 560 }, stillFrames: 4 })
    expect((await app.state()).motion.kind).toBe('none')
  })

  test('kinetic.enabled = false and prefers-reduced-motion: no glide (motion.kind stays none)', async ({ app, page }) => {
    await open(app, { kinetic: { enabled: false } })
    await seedThree(app)
    await panAndRelease(app, 60)
    expect((await app.state()).motion.kind, 'kinetic.enabled = false').toBe('none')
    await page.evaluate(() => window.__hands.setTuning({ kinetic: { enabled: true } }))
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await app.hands.dropHand(undefined, 3); await app.hands.noHands(300)
    await panAndRelease(app, 60)
    expect((await app.state()).motion.kind, 'reduced motion').toBe('none')
  })

  test('decayMs and minSpeed are tunable and clamped (100–1200 / 50–2000)', async ({ app, page }) => {
    await open(app)
    const set = async (k: Record<string, number>) => { await page.evaluate((k) => window.__hands.setTuning({ kinetic: k }), k); return (await page.evaluate(() => window.__hands.getTuning())).kinetic }
    expect(await set({ decayMs: 5000 })).toMatchObject({ decayMs: 1200 })
    expect(await set({ decayMs: 5 })).toMatchObject({ decayMs: 100 })
    expect(await set({ minSpeed: 1 })).toMatchObject({ minSpeed: 50 })
    expect(await set({ minSpeed: 9999 })).toMatchObject({ minSpeed: 2000 })
    expect(await set({ decayMs: 325, minSpeed: 300 })).toMatchObject({ enabled: true, decayMs: 325, minSpeed: 300 })
  })

  // every one of these stops the glide on the frame / event
  const STOPS: Array<{ name: string; stop: (app: App) => Promise<void> }> = [
    { name: 'any index pinch engage by any hand (the other hand, on the canvas)', stop: async (app) => { const h = app.hands; await h.move({ x: 300, y: 600 }, { hand: 'Left', ms: 0 }); await h.idle(200); await h.pinchDown({ hand: 'Left', holdMs: 40 }) } },
    { name: 'a pinch on chrome', stop: async (app) => { const r = (await app.page.getByTestId('btn-fit').boundingBox())!; const h = app.hands; await h.move({ x: r.x + r.width / 2, y: r.y + r.height / 2 }, { hand: 'Left', ms: 0 }); await h.idle(200); await h.pinchDown({ hand: 'Left', holdMs: 40 }) } },
    { name: 'a middle pinch', stop: async (app) => { const h = app.hands; await h.move({ x: 300, y: 600 }, { hand: 'Left', ms: 0 }); await h.idle(200); await h.holdPose('middlePinch', 40, { hand: 'Left' }) } },
    { name: 'a pointer down on the canvas', stop: async (app) => { await app.page.mouse.move(300, 600); await app.page.mouse.down(); await app.page.mouse.up() } },
    { name: 'a wheel on the canvas', stop: async (app) => { await app.page.mouse.move(300, 600); await app.page.mouse.wheel(0, 120) } },
    { name: 'setCamera', stop: async (app) => { await app.page.evaluate(() => window.__hands.setCamera({ x: 10 })) } },
    { name: 'a fit action', stop: async (app) => { await app.page.evaluate(() => window.__hands.runAction('fit')) } },
  ]
  for (const s of STOPS) {
    test(`stops instantly on ${s.name}`, async ({ app }) => {
      await open(app)
      await seedThree(app)
      await panAndRelease(app, 60)
      expect((await app.state()).motion.kind, 'gliding').toBe('inertia')
      await s.stop(app)
      expect((await app.state()).motion.kind, 'stopped on that frame / event').not.toBe('inertia')
      const cam = (await app.state()).camera
      await advance(app, 500)
      const after = (await app.state()).camera
      if (!/fit/.test(s.name)) expect(after, 'and the camera no longer moves').toEqual(cam)
    })
  }

  test('real clock: the glide runs by itself and settles on its own (shape only: moving, then still, ≈ the closed-form distance within 25 %)', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    await page.evaluate(() => window.__hands.setMotionClock('real'))
    const { cam } = await panAndRelease(app, 66, 8, { from: { x: 1270, y: 560 } }) // ≈ 2000 px/s
    expect((await app.state()).motion.kind).toBe('inertia')
    await expect.poll(async () => (await app.state()).motion.kind, { timeout: 6000 }).toBe('none')
    const end = (await app.state()).camera
    const d = Math.hypot(end.x - cam.x, end.y - cam.y)
    expect(d, '(2000 − 20) · 0.325 ≈ 643 px').toBeGreaterThan(643 * 0.75); expect(d).toBeLessThan(643 * 1.25)
  })

  test('fist grab-pan also glides (release velocity from the closed frames)', async ({ app }) => {
    await open(app)
    await seedThree(app)
    const h = app.hands
    await h.move({ x: 1200, y: 560 }, { ms: 0 }); await h.idle(150)
    await h.holdPose('fist', 320) // grabHoldMs 250: the board is now panned with the fist
    expect((await app.state()).gestureMode).toBe('pan')
    await h.play(h.track(Array.from({ length: 8 }, (_, i) => ({ x: 1200 - 50 * (i + 1), y: 560 })), { pose: 'fist' }))
    await h.holdPose('open', 260) // the grab-pan ends ~120 ms after the last closed frame; then the glide starts
    expect((await app.state()).motion.kind).toBe('inertia')
  })
})

test.describe('edge auto-pan, hands (§12.7.3)', () => {
  /** pinch the item at `at` (mover) and play `steps`; returns the per-frame states */
  async function dragTo(app: App, at: Pt, path: Pt[], opts: { hold?: number; fps?: number } = {}) {
    const mover = await addAt(app, 'purple', at, 0.3)
    const h = opts.fps ? app.newDriver({ fps: opts.fps }) : app.hands
    await h.move(at, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    const states = await h.playStates([...h.track(path, { pose: 'pinch' }), ...(opts.hold ? h.stay(opts.hold, { pose: 'pinch' }) : [])])
    return { mover, states, h }
  }

  test('speed = maxSpeed · ((Z − d) / Z)² per axis with Z = 64: 0 at d = 64, 375 px/s at d = 32, ≈ 844 at d = 16, 1500 at the edge (and beyond: the uiCursor is clamped)', async ({ app }) => {
    await open(app)
    for (const [d, want] of [[64, 0], [32, 375], [16, 843.75], [0, 1500]] as const) {
      await app.open({ hand: 'default', snap: false }); await app.exactCursor(); await app.page.evaluate(() => window.__hands.setMotionClock('manual'))
      const x = 1279 - d
      const { states } = await dragTo(app, { x: 640, y: 400 }, line({ x: 640, y: 400 }, { x: d === 0 ? 1400 : x, y: 400 }, 20), { hold: 600 })
      const v = states.at(-1)!.autoPan.x
      if (want === 0) expect(v, `d = ${d}`).toBeCloseTo(0, 6) // (≈ 1e-11: float32 hand coordinates)
      else { expect(v, `d = ${d}`).toBeGreaterThan(want * 0.95); expect(v, `d = ${d}`).toBeLessThan(want * 1.05) }
      expect(states.at(-1)!.autoPan.y).toBe(0)
    }
  })

  test('applied once per hand frame with dt = the frame gap capped at 50 ms: Δcamera = autoPan · dt on every frame', async ({ app }) => {
    await open(app)
    const { states } = await dragTo(app, { x: 640, y: 400 }, line({ x: 640, y: 400 }, { x: 1263, y: 400 }, 20), { hold: 700 })
    const tail = states.slice(-12)
    for (let i = 1; i < tail.length; i++) {
      const dCam = tail[i]!.camera.x - tail[i - 1]!.camera.x
      expect(dCam, `frame ${i}`).toBeCloseTo((tail[i]!.autoPan.x * FPS_MS) / 1000, 1)
    }
    // a frame gap of 125 ms is capped at 50 ms (8 fps driver)
    await app.open({ hand: 'default', snap: false }); await app.exactCursor(); await app.page.evaluate(() => window.__hands.setMotionClock('manual'))
    const slow = await dragTo(app, { x: 640, y: 400 }, line({ x: 640, y: 400 }, { x: 1263, y: 400 }, 160), { hold: 1500, fps: 8 })
    const t2 = slow.states.slice(-4)
    for (let i = 1; i < t2.length; i++) expect(t2[i]!.camera.x - t2[i - 1]!.camera.x, `8 fps frame ${i}`).toBeCloseTo(t2[i]!.autoPan.x * 0.05, 1)
  })

  test('armed only after ≥ 24 px of travel and ≥ 120 ms in the zone', async ({ app }) => {
    await open(app)
    const { states } = await dragTo(app, { x: 640, y: 400 }, [...line({ x: 640, y: 400 }, { x: 1200, y: 400 }, 40), ...line({ x: 1200, y: 400 }, { x: 1230, y: 400 }, 30)], { hold: 400 })
    const entry = states.findIndex((s) => s.hands[0]!.uiCursor.x >= 1279 - 64)
    const first = states.findIndex((s) => s.autoPan.x > 0)
    expect(entry).toBeGreaterThanOrEqual(0); expect(first).toBeGreaterThan(entry)
    expect((first - entry) * FPS_MS, 'at least delayMs (120 ms) after entering the zone').toBeGreaterThanOrEqual(120 - FPS_MS)
    expect((first - entry) * FPS_MS, 'and not much later').toBeLessThan(120 + 3 * FPS_MS)
  })

  test('a drag that starts INSIDE a zone does not pan until it has travelled 24 px toward the edge', async ({ app }) => {
    await open(app)
    const mover = await addAt(app, 'purple', { x: 1215, y: 400 }, 0.3) // its centre is 64 px from the right edge: the cursor is in the zone from the start
    const h = app.hands
    await h.move({ x: 1215, y: 400 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    let st = await h.playStates(h.stay(100, { pose: 'pinch' })) // (a still hold > 500 ms would open the radial instead)
    // (1215 → 1230: d = 49, inside the zone)
    st = await h.playStates([...h.track(line({ x: 1215, y: 400 }, { x: 1227, y: 400 }, 3), { pose: 'pinch' }), ...h.stay(400, { pose: 'pinch' })])
    expect(st.every((s) => s.autoPan.x === 0), '12 px of travel: not armed').toBe(true)
    st = await h.playStates([...h.track(line({ x: 1227, y: 400 }, { x: 1245, y: 400 }, 3), { pose: 'pinch' }), ...h.stay(400, { pose: 'pinch' })])
    expect(st.at(-1)!.autoPan.x, '30 px of travel: armed').toBeGreaterThan(0)
    void mover
  })

  test('left / top / bottom edges and corners: the sign follows the edge (positive = camera moving right / down)', async ({ app }) => {
    await open(app)
    const cases: Array<{ at: Pt; to: Pt; sx: number; sy: number }> = [
      { at: { x: 500, y: 400 }, to: { x: -50, y: 400 }, sx: -1, sy: 0 },
      { at: { x: 500, y: 400 }, to: { x: 500, y: -50 }, sx: 0, sy: -1 },
      { at: { x: 400, y: 400 }, to: { x: 100, y: 850 }, sx: 0, sy: 1 }, // bottom edge, left of the toolbar island (and its dock)
      { at: { x: 500, y: 400 }, to: { x: 1400, y: 900 }, sx: 1, sy: 1 },
    ]
    for (const c of cases) {
      await app.open({ hand: 'default', snap: false }); await app.exactCursor(); await app.page.evaluate(() => window.__hands.setMotionClock('manual'))
      const { states } = await dragTo(app, c.at, line(c.at, c.to, 25), { hold: 500 })
      const a = states.at(-1)!.autoPan
      if (c.sx) expect(Math.sign(a.x), `x for ${JSON.stringify(c.to)}`).toBe(c.sx); else expect(a.x).toBe(0)
      if (c.sy) expect(Math.sign(a.y), `y for ${JSON.stringify(c.to)}`).toBe(c.sy); else expect(a.y).toBe(0)
    }
  })

  test('only drags that move content auto-pan: a hand pan (empty canvas) and a two-hand gesture do not; autoPan.enabled = false disables it', async ({ app, page }) => {
    await open(app)
    const h = app.hands
    await h.move({ x: 500, y: 400 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    let st = await h.playStates([...h.track(line({ x: 500, y: 400 }, { x: 1270, y: 400 }, 25), { pose: 'pinch' }), ...h.stay(500, { pose: 'pinch' })])
    expect(st.every((s) => s.autoPan.x === 0 && s.autoPan.y === 0), 'pan: no auto-pan').toBe(true)
    await h.release(); await h.dropHand(undefined, 2); await h.noHands(300)
    await h.twoHand({ center: { x: 1100, y: 400 }, spread: [100, 400], ms: 300, approachMs: 300, release: false })
    st = await h.playStates(h.hold(300))
    expect(st.every((s) => s.autoPan.x === 0 && s.autoPan.y === 0), 'two hands: no auto-pan').toBe(true)
    await h.dropHand(undefined, 2); await h.noHands(300)
    await page.evaluate(() => { window.__hands.setTuning({ autoPan: { enabled: false }, kinetic: { enabled: false } }); window.__hands.setCamera({ x: 0, y: 0, zoom: 1 }) })
    const { states } = await dragTo(app, { x: 500, y: 400 }, line({ x: 500, y: 400 }, { x: 1270, y: 400 }, 25), { hold: 500 })
    expect(states.every((s) => s.autoPan.x === 0), 'autoPan.enabled = false').toBe(true)
    expect(states.at(-1)!.camera.x).toBe(0)
  })

  test('tuning clamps: edgePx 16–160, pointerEdgePx 8–96, maxSpeed 200–5000, delayMs 0–1000', async ({ app, page }) => {
    await open(app)
    const set = async (k: Record<string, number>) => { await page.evaluate((k) => window.__hands.setTuning({ autoPan: k }), k); return (await page.evaluate(() => window.__hands.getTuning())).autoPan }
    expect(await set({ edgePx: 1, pointerEdgePx: 1, maxSpeed: 1, delayMs: -5 })).toMatchObject({ edgePx: 16, pointerEdgePx: 8, maxSpeed: 200, delayMs: 0 })
    expect(await set({ edgePx: 999, pointerEdgePx: 999, maxSpeed: 99999, delayMs: 99999 })).toMatchObject({ edgePx: 160, pointerEdgePx: 96, maxSpeed: 5000, delayMs: 1000 })
  })
})

test.describe('edge auto-pan, pointer (§12.7.3)', () => {
  test('pointer zone is 32 px: a held pointer 20 px from the edge pans at ≈ 1500·((32−20)/32)² ≈ 211 px/s; 40 px away it does not; a marquee pans too', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    // marquee over empty canvas, held 20 px from the right edge
    await page.mouse.move(900, 600); await page.mouse.down()
    await page.mouse.move(1259, 620, { steps: 20 })
    await page.waitForTimeout(500)
    const s = await app.state()
    expect(s.autoPan.x).toBeGreaterThan(180); expect(s.autoPan.x).toBeLessThan(215)
    expect(s.camera.x).toBeGreaterThan(20)
    await page.mouse.up()
    // 40 px from the edge: no pan
    await app.page.evaluate(() => window.__hands.setCamera({ x: 0, y: 0, zoom: 1 }))
    await page.mouse.move(900, 600); await page.mouse.down()
    await page.mouse.move(1239, 620, { steps: 20 })
    await page.waitForTimeout(400)
    expect((await app.state()).autoPan).toEqual({ x: 0, y: 0 })
    await page.mouse.up()
  })

  test('autoPan.enabled = false: the pointer does not pan either', async ({ app, page }) => {
    await open(app, { autoPan: { enabled: false } })
    await seedThree(app)
    await page.mouse.move(900, 600); await page.mouse.down()
    await page.mouse.move(1270, 620, { steps: 20 })
    await page.waitForTimeout(400)
    expect((await app.state()).camera.x).toBe(0)
    await page.mouse.up()
  })
})

test.describe('uiCursor clamp for single-hand drags (§12.0)', () => {
  test('an image dragged beyond the viewport stays under the (clamped) cursor, one edge pixel inside; cursor itself stays unclamped', async ({ app }) => {
    await open(app, { autoPan: { enabled: false } })
    const v = app.viewport()
    const a = await addAt(app, 'purple', { x: 600, y: 400 }, 0.3)
    const h = app.hands
    await h.move({ x: 600, y: 400 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    const states = await h.playStates(h.track(line({ x: 600, y: 400 }, { x: 1500, y: 400 }, 30), { pose: 'pinch' }))
    const s = states.at(-1)!
    expect(s.hands[0]!.cursor.x, 'cursor is not clamped').toBeCloseTo(1500, 0)
    expect(s.hands[0]!.uiCursor.x).toBeCloseTo(v.width - 1, 0)
    expect(byId(s.items, a).screenAabb.x + byId(s.items, a).screenAabb.width / 2, 'the image follows the CLAMPED cursor').toBeCloseTo(600 + (v.width - 1 - 600), 0)
  })

  test('a hand pan keeps using the unclamped cursor: the camera moves by the full overshoot', async ({ app }) => {
    await open(app, { autoPan: { enabled: false }, kinetic: { enabled: false } })
    await seedThree(app) // (an empty board shows the empty-state card, a hand surface)
    const h = app.hands
    await h.move({ x: 1000, y: 470 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    const states = await h.playStates(h.track(line({ x: 1000, y: 470 }, { x: 1900, y: 470 }, 30), { pose: 'pinch' }))
    expect(states.at(-1)!.camera.x).toBeCloseTo(-900, 0)
  })
})
