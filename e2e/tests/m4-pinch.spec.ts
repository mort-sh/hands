// Pinch v2 (TEST_API §11.1–§11.2): adaptive release, re-arm, fast-motion allowance, saved-tuning migration, live meter.
// Every ratio below is a raw measurement fed through pushRawFrame (HandDriver.rawPinchTrace): thumb tip placed exactly
// `ratio` × palm length from the finger tip, so the numbers in the contract's "Consequences tests can rely on" apply verbatim.
// Ratios are chosen ≥ 0.005 away from a threshold so float32 landmark rounding can never decide a result.
import { test, expect } from '../lib/fixtures'
import { rng, type PinchStep, type PinchTraceFrame } from '../lib/hand-driver'
import { addAt, byId, dist } from '../lib/scene'
import { historyDepth } from '../lib/state'
import { TOAST } from '../lib/testids'
import type { App } from '../lib/fixtures'
import type { Handedness, Pose } from '../lib/types'

const OPEN = [1, 1] // two clearly open frames: resets every latch (incl. re-arm) before a sequence
const still = (r: number, n: number): PinchStep[] => Array.from({ length: n }, () => ({ ratio: r }))
/** ≈ 2160 px/s raw cursor speed at 30 fps (≥ 1600: full allowance) */
const fast = (r: number, n: number): PinchStep[] => Array.from({ length: n }, () => ({ ratio: r, dx: 0.045 }))
const steps = (ratios: Array<number | PinchStep>): PinchStep[] => ratios.map((r) => (typeof r === 'number' ? { ratio: r } : r))

async function trace(app: App, ratios: Array<number | PinchStep>, o: { finger?: 'index' | 'middle'; pose?: Pose; handedness?: Handedness; at?: { x: number; y: number } } = {}) {
  return app.hands.rawPinchTrace(steps(ratios), o)
}
const pinching = (t: PinchTraceFrame[], finger: 'index' | 'middle' = 'index') => t.map((f) => (finger === 'index' ? f.pinching : f.middlePinching))
const tuning = (app: App) => app.page.evaluate(() => window.__hands.getTuning())

test.describe('pinch v2: engage', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  test('defaults are enter 0.22, release 0.07, exit 0.32, releaseMs 15, minTrackMs 100 (product defaults, no §12 legacy switches)', async ({ app }) => {
    await app.page.evaluate(() => localStorage.clear()) // the fixture's legacy patch was persisted by beforeEach: start from a clean tuning
    await app.open({ hand: 'default' })
    expect((await tuning(app)).pinch).toEqual({ enter: 0.22, release: 0.07, exit: 0.32, releaseMs: 15, minTrackMs: 100 })
  })

  test('from open, ratios 0.30 and 0.25 never engage; 0.21 engages on its first frame', async ({ app }) => {
    expect(pinching(await trace(app, [...OPEN, ...still(0.3, 4), ...still(0.25, 4)]))).toEqual(Array(10).fill(false))
    expect(pinching(await trace(app, [...OPEN, 0.21])).slice(1)).toEqual([false, true])
  })

  test('the engage threshold is strict around enter: 0.225 does not engage, 0.215 does', async ({ app }) => {
    expect(pinching(await trace(app, [...OPEN, ...still(0.225, 4)])).some(Boolean)).toBe(false)
    expect(pinching(await trace(app, [...OPEN, 0.215])).at(-1)).toBe(true)
  })

  test('a fist never pinches, even with the thumb touching the index tip (reach gate)', async ({ app }) => {
    const t = await trace(app, [...OPEN, ...still(0.05, 8)], { pose: 'fist' })
    expect(pinching(t).some(Boolean)).toBe(false)
    expect(pinching(t, 'middle').some(Boolean)).toBe(false)
    expect(t.every((f) => !f.index.engaged && f.index.contact === null)).toBe(true)
  })
})

test.describe('pinch v2: adaptive release', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  test('engaged at contact 0.10: ratios ≤ 0.17 (here ≤ 0.165) hold the pinch', async ({ app }) => {
    const t = await trace(app, [...OPEN, 0.1, 0.1, 0.12, 0.165, 0.14, 0.165, 0.11, 0.165, 0.165, 0.165])
    expect(pinching(t).slice(2)).toEqual(Array(10).fill(true))
  })

  for (const v of [0.19, 0.25, 0.3, 0.315]) {
    test(`two consecutive frames at ${v} release on the second one`, async ({ app }) => {
      const t = await trace(app, [...OPEN, 0.1, 0.1, v, v, v])
      // the first open frame only starts the pending release (drag frozen); the second confirms it (≥ releaseMs later at 30 fps)
      expect(pinching(t)).toEqual([false, false, true, true, true, false, false])
    })
  }

  test('a single frame above the threshold followed by a closed frame does not release', async ({ app }) => {
    const t = await trace(app, [...OPEN, 0.1, 0.1, 0.2, 0.1, 0.1, 0.9, 0.12, 0.1, 0.25, 0.11, 0.1])
    expect(pinching(t).slice(2)).toEqual(Array(11).fill(true))
  })

  test('rising cue: 0.10, 0.10, 0.15, 0.20 releases on the 0.20 frame (not one frame later)', async ({ app }) => {
    const t = await trace(app, [...OPEN, 0.1, 0.1, 0.15, 0.2])
    expect(pinching(t).slice(2)).toEqual([true, true, true, false])
  })

  test('fast open (a jump through the band) releases on the first frame past the threshold', async ({ app }) => {
    const t = await trace(app, [...OPEN, 0.1, 0.1, 0.12, 0.14, 0.18, 0.5])
    expect(pinching(t).slice(2)).toEqual([true, true, true, true, false, false])
  })

  test('slow open releases on the first frame above contact + release (0.172 > 0.17; 0.16 still holds)', async ({ app }) => {
    const t = await trace(app, [...OPEN, 0.1, 0.1, 0.112, 0.124, 0.136, 0.148, 0.16, 0.172, 0.184])
    expect(pinching(t).slice(2)).toEqual([true, true, true, true, true, true, true, false, false])
  })

  test('the threshold follows the pinch’s own contact level: contact 0.15 holds 0.21 and releases at 0.23', async ({ app }) => {
    // engaged at 0.15 (two frames) ⇒ T = 0.22
    expect(pinching(await trace(app, [...OPEN, 0.15, 0.15, 0.21, 0.21, 0.21, 0.15])).slice(1)).toEqual([false, true, true, true, true, true, true])
    expect(pinching(await trace(app, [...OPEN, 0.15, 0.15, 0.23, 0.23])).slice(-2)).toEqual([true, false])
  })

  test('jitter of ±0.02 around the contact level never releases (contact 0.08 and 0.15)', async ({ app }) => {
    for (const base of [0.08, 0.15]) {
      const r = rng(11 + Math.round(base * 100))
      const jitter = Array.from({ length: 90 }, () => base + (r() * 2 - 1) * 0.02)
      // three open frames: when the previous loop left the latch engaged, the 2nd open frame only confirms its release (and sets the re-arm); the 3rd resets it
      const t = await trace(app, [...OPEN, 1, base, base, ...jitter])
      expect(pinching(t).slice(3).every(Boolean), `contact ${base}`).toBe(true)
    }
  })

  test('a single open frame between closed frames never releases', async ({ app }) => {
    const t = await trace(app, [...OPEN, 0.1, 0.1, 0.1, 0.9, 0.1, 0.1, 0.5, 0.1, 0.1, 0.1, 1.0, 0.09])
    expect(pinching(t).slice(2).every(Boolean)).toBe(true)
  })

  test('a failing reach gate counts as an open frame: a fist after a pinch releases on the second frame', async ({ app }) => {
    // same hand, thumb stays at the index tip, but the finger curls (fist pose): gate fails
    await trace(app, [...OPEN, 0.1, 0.1, 0.1])
    const t = await trace(app, [0.05, 0.05, 0.05], { pose: 'fist' })
    expect(pinching(t)).toEqual([true, false, false])
  })

  test('the drag stays frozen while the release is pending and pinching flips on the confirming frame (60 fps synthetic pinch → open)', async ({ app }) => {
    const h = app.newDriver({ fps: 60 })
    await h.move({ x: 640, y: 400 }, { ms: 0 })
    await h.holdPose('pinch', 150)
    h.set('Right', { pose: 'open' })
    const t = await h.playRecorded(h.hold(100))
    // synthetic pinch ratio ≈ 0.05–0.07: the first open frame starts the pending release, the SECOND confirms it (it was the 4th with the old 60 ms)
    expect(t.slice(0, 4).map((s) => s.pinching[0])).toEqual([true, false, false, false])
  })
})

test.describe('pinch v2: fast-motion allowance (contact 0.10 ⇒ T = 0.17, T_eff = min(0.32, 0.17 + 0.08·k))', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  test('≥ 1600 px/s: 0.24 holds, 0.26 releases', async ({ app }) => {
    expect(pinching(await trace(app, [...OPEN, 0.1, 0.1, ...fast(0.24, 8)])).slice(2).every(Boolean)).toBe(true)
    expect(pinching(await trace(app, [...OPEN, 0.1, 0.1, ...fast(0.26, 4)])).at(-1)).toBe(false)
  })

  test('the same 0.24 releases when the hand is still', async ({ app }) => {
    expect(pinching(await trace(app, [...OPEN, 0.1, 0.1, ...fast(0.24, 3), ...still(0.24, 6)])).at(-1)).toBe(false)
  })

  test('a ratio above exit (0.32) releases at any speed', async ({ app }) => {
    expect(pinching(await trace(app, [...OPEN, 0.1, 0.1, ...fast(0.34, 4)])).at(-1)).toBe(false)
    expect(pinching(await trace(app, [...OPEN, 0.1, 0.1, ...fast(1.0, 4)])).at(-1)).toBe(false)
  })

  test('the meter reports T_eff while moving fast (0.25) and T while still (0.17)', async ({ app }) => {
    const t = await trace(app, [...OPEN, 0.1, 0.1, ...fast(0.1, 4)])
    expect(t.at(-1)!.index.releaseAt).toBeCloseTo(0.25, 2)
    const t2 = await trace(app, [...still(0.1, 4)])
    expect(t2.at(-1)!.index.releaseAt).toBeCloseTo(0.17, 2)
  })
})

test.describe('pinch v2: re-arm', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  // release at contact 0.10: T_eff = 0.17 ⇒ rearm = 0.14 until the ratio exceeds enter
  test('re-pinching right after a release engages below T_eff − 0.03 (0.12 → yes, even though < enter)', async ({ app }) => {
    const t = await trace(app, [...OPEN, 0.1, 0.1, 0.2, 0.2, 0.12])
    expect(pinching(t)).toEqual([false, false, true, true, true, false, true])
  })

  test('between rearm (0.14) and enter (0.22) a re-pinch is refused; below 0.14 it engages', async ({ app }) => {
    const t = await trace(app, [...OPEN, 0.1, 0.1, 0.2, 0.2, 0.18, 0.16, 0.18, 0.12])
    expect(pinching(t).slice(5)).toEqual([false, false, false, false, true])
  })

  test('after the hand has opened beyond enter, the normal enter applies again (0.20 engages)', async ({ app }) => {
    const t = await trace(app, [...OPEN, 0.1, 0.1, 0.2, 0.2, 0.25, 0.2])
    expect(pinching(t).slice(6)).toEqual([false, true])
  })

  test('meter: engageAt shows the re-arm threshold after a release and enter again afterwards', async ({ app }) => {
    const t = await trace(app, [...OPEN, 0.1, 0.1, 0.2, 0.2])
    expect(t.at(-1)!.index.engageAt).toBeCloseTo(0.14, 2)
    expect(t.at(-1)!.index.releaseAt).toBeCloseTo(0.21, 2) // min(exit, engageAt + release) while not engaged
    const t2 = await trace(app, [0.3])
    expect(t2[0]!.index.engageAt).toBeCloseTo(0.22, 5)
  })
})

test.describe('pinch v2: thumb + middle finger', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  test('same rules: engage < 0.22, hold ≤ contact + 0.07, release on the second open frame; index stays false', async ({ app }) => {
    const mid = { finger: 'middle' as const }
    expect(pinching(await trace(app, [...OPEN, ...still(0.3, 3), ...still(0.25, 3)], mid), 'middle').some(Boolean)).toBe(false)
    const t = await trace(app, [...OPEN, 0.1, 0.1, 0.12, 0.165, 0.12, 0.2, 0.2], mid)
    expect(pinching(t, 'middle')).toEqual([false, false, true, true, true, true, true, true, false])
    expect(pinching(t).some(Boolean), 'the index latch never engages').toBe(false)
  })

  test('rising cue, single-frame glitch and re-arm apply to the middle latch too', async ({ app }) => {
    const mid = { finger: 'middle' as const }
    expect(pinching(await trace(app, [...OPEN, 0.1, 0.1, 0.15, 0.2], mid), 'middle').slice(2)).toEqual([true, true, true, false])
    expect(pinching(await trace(app, [...OPEN, 0.1, 0.1, 0.9, 0.1, 0.1], mid), 'middle').slice(2).every(Boolean)).toBe(true)
    expect(pinching(await trace(app, [...OPEN, 0.1, 0.1, 0.2, 0.2, 0.16, 0.12], mid), 'middle').slice(5)).toEqual([false, false, true])
  })

  test('meter: the middle finger is reported on its own entry', async ({ app }) => {
    const t = await trace(app, [...OPEN, 0.1, 0.1], { finger: 'middle' })
    const m = t.at(-1)!
    expect(m.middle.engaged).toBe(true)
    expect(m.middle.ratio).toBeCloseTo(0.1, 2)
    expect(m.middle.contact).toBeCloseTo(0.1, 2)
    expect((await trace(app, [0.1], { finger: 'middle' })).at(-1)!.middle.releaseAt).toBeCloseTo(0.17, 2)
    expect(m.index.engaged).toBe(false)
    expect(m.index.contact).toBeNull()
  })
})

test.describe('pinch v2: pinchMeter state', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  test('fields while open, engaged and after a release', async ({ app }) => {
    const open = (await trace(app, OPEN)).at(-1)!
    expect(open.index.engaged).toBe(false)
    expect(open.index.contact).toBeNull()
    expect(open.index.ratio).toBeCloseTo(1, 2)
    expect(open.index.engageAt).toBeCloseTo(0.22, 5)
    expect(open.index.releaseAt).toBeCloseTo(0.29, 5) // min(exit 0.32, engageAt + release)

    const closed = (await trace(app, [0.1, 0.1])).at(-1)!
    expect(closed.index).toMatchObject({ engaged: true })
    expect(closed.index.ratio).toBeCloseTo(0.1, 2)
    expect(closed.index.contact).toBeCloseTo(0.1, 2)
    expect(closed.index.engageAt).toBeCloseTo(0.22, 5)
    expect(closed.index.releaseAt).toBeCloseTo(0.29, 2) // see below: on the 2nd closed frame releaseAt is still the one used for that frame (contact was 0.22 when it was evaluated)
    const settled = (await trace(app, [0.1])).at(-1)!
    expect(settled.index.releaseAt).toBeCloseTo(0.17, 2)
    expect(closed.middle.engaged).toBe(false)
    expect(closed.middle.contact).toBeNull()
  })

  test('the contact level is the lowest two-frame maximum: a single dip does not lower it', async ({ app }) => {
    const t = await trace(app, [...OPEN, 0.15, 0.15, 0.02, 0.15, 0.15])
    // dip frame: max(0.02, 0.15) = 0.15, then max(0.15, 0.02) = 0.15 ⇒ contact stays 0.15
    expect(t.at(-1)!.index.contact).toBeCloseTo(0.15, 2)
    expect((await trace(app, [0.08, 0.08])).at(-1)!.index.contact).toBeCloseTo(0.08, 2)
  })

  test('the first engaged frame has contact = min(enter, max(r, previous r))', async ({ app }) => {
    const t = await trace(app, [...OPEN, 0.1])
    expect(t.at(-1)!.index.engaged).toBe(true)
    expect(t.at(-1)!.index.contact).toBeCloseTo(0.22, 2)
  })
})

test.describe('pinch v2: gestures keep working', () => {
  test('a tap still selects the item and records no history', async ({ app }) => {
    await app.open(); await app.exactCursor()
    const id = await addAt(app, 'red', { x: 400, y: 300 })
    await app.page.evaluate(() => window.__hands.select([]))
    const depth = await historyDepth(app.page)
    await app.hands.tap({ x: 400, y: 300 })
    expect((await app.state()).selection).toEqual([id])
    expect(await historyDepth(app.page)).toBe(depth)
  })

  test('drop position equals the last closed cursor: an opening, moving hand does not smear the item', async ({ app }) => {
    await app.open(); await app.exactCursor()
    const at = { x: 400, y: 300 }
    const id = await addAt(app, 'red', at)
    const h = app.hands
    const closed = await h.rawPinchTrace(steps([...OPEN, 0.1, 0.1, 0.1, ...Array.from({ length: 6 }, () => ({ ratio: 0.1, dx: 0.01, dy: 0.008 }))]), { at })
    expect(closed.at(-1)!.mode).toBe('move')
    const p1 = byId((await app.state()).items, id)
    expect(dist(p1, at), 'the item followed the closed hand').toBeGreaterThan(20)
    // keep travelling fast while opening: first open frame is pending (frozen), second confirms
    const opening = await h.rawPinchTrace(steps(Array.from({ length: 4 }, () => ({ ratio: 0.9, dx: 0.03, dy: 0.02 }))), { at })
    expect(pinching(opening)).toEqual([true, false, false, false])
    expect(dist(opening.at(-1)!.cursor, closed.at(-1)!.cursor), 'the hand did travel while opening').toBeGreaterThan(60)
    const p2 = byId((await app.state()).items, id)
    expect(p2.x).toBeCloseTo(p1.x, 2)
    expect(p2.y).toBeCloseTo(p1.y, 2)
  })
})

test.describe('pinch settings and live meter (§11.2)', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  const openTracking = async (app: App) => {
    await app.page.keyboard.press('ControlOrMeta+,')
    await app.page.getByTestId('settings-tab-tracking').click()
  }
  const slider = (app: App, id: string) => app.page.getByTestId(id).getByRole('slider')

  test('setting-pinch is pinch.enter (0.12–0.40, step 0.01) and also sets exit = enter + 0.10', async ({ app }) => {
    await openTracking(app)
    const s = slider(app, 'setting-pinch')
    await expect(s).toHaveAttribute('aria-valuenow', '0.22')
    await expect(s).toHaveAttribute('aria-valuemin', '0.12')
    await expect(s).toHaveAttribute('aria-valuemax', '0.4')
    await s.focus()
    await app.page.keyboard.press('End')
    await expect.poll(async () => (await tuning(app)).pinch.enter).toBeCloseTo(0.4, 5)
    expect((await tuning(app)).pinch.exit).toBeCloseTo(0.5, 5)
    await app.page.keyboard.press('Home')
    await expect.poll(async () => (await tuning(app)).pinch.enter).toBeCloseTo(0.12, 5)
    expect((await tuning(app)).pinch.exit).toBeCloseTo(0.22, 5)
    await app.page.keyboard.press('ArrowRight')
    await expect.poll(async () => (await tuning(app)).pinch.enter).toBeCloseTo(0.13, 5)
    expect((await tuning(app)).pinch.exit).toBeCloseTo(0.23, 5)
  })

  test('setting-pinch-release is pinch.release (0.03–0.15, step 0.01), leaves enter/exit alone', async ({ app }) => {
    await openTracking(app)
    const s = slider(app, 'setting-pinch-release')
    await expect(s).toHaveAttribute('aria-valuenow', '0.07')
    await expect(s).toHaveAttribute('aria-valuemin', '0.03')
    await expect(s).toHaveAttribute('aria-valuemax', '0.15')
    await s.focus()
    await app.page.keyboard.press('Home')
    await expect.poll(async () => (await tuning(app)).pinch.release).toBeCloseTo(0.03, 5)
    await app.page.keyboard.press('End')
    await expect.poll(async () => (await tuning(app)).pinch.release).toBeCloseTo(0.15, 5)
    const p = (await tuning(app)).pinch
    expect(p.enter).toBeCloseTo(0.22, 5)
    expect(p.exit).toBeCloseTo(0.32, 5)
  })

  test('the sliders change behaviour: release 0.03 releases at contact + 0.03; enter 0.30 engages at 0.28', async ({ app }) => {
    await app.page.evaluate(() => window.__hands.setTuning({ pinch: { release: 0.03 } }))
    // contact 0.10 ⇒ T = 0.13: 0.14 now releases (it held at the default 0.07)
    expect(pinching(await trace(app, [...OPEN, 0.1, 0.1, 0.14, 0.14])).at(-1)).toBe(false)
    await app.page.evaluate(() => window.__hands.setTuning({ pinch: { release: 0.07, enter: 0.3, exit: 0.4 } }))
    expect(pinching(await trace(app, [...OPEN, 0.28])).at(-1)).toBe(true)
  })

  test('setTuning clamps: enter 0.05–0.6, release 0.02–0.3, releaseMs 0–200, exit ≥ enter + 0.02', async ({ app }) => {
    const set = async (p: Record<string, number>) => { await app.page.evaluate((p) => window.__hands.setTuning({ pinch: p }), p); return (await tuning(app)).pinch }
    expect((await set({ enter: 0.01 })).enter).toBeCloseTo(0.05, 5)
    expect((await set({ enter: 0.9, exit: 0.99 })).enter).toBeCloseTo(0.6, 5)
    expect((await set({ enter: 0.22, exit: 0.32, release: 0.001 })).release).toBeCloseTo(0.02, 5)
    expect((await set({ release: 0.9 })).release).toBeCloseTo(0.3, 5)
    expect((await set({ release: 0.07, releaseMs: 999 })).releaseMs).toBe(200)
    expect((await set({ releaseMs: -4 })).releaseMs).toBe(0)
    const p = await set({ releaseMs: 15, enter: 0.3, exit: 0.31 })
    expect(p.exit).toBeCloseTo(0.32, 5)
  })

  test('pinch-meter shows pinch-meter-empty with no tracked hand', async ({ app }) => {
    await openTracking(app)
    await expect(app.page.getByTestId('pinch-meter')).toBeVisible()
    await expect(app.page.getByTestId('pinch-meter-empty')).toBeVisible()
    await expect(app.page.getByTestId('pinch-meter-row')).toHaveCount(0)
  })

  test('pinch-meter rows follow a synthetic hand: ratio, engaged flag and the words Pinched / Open', async ({ app }) => {
    await openTracking(app)
    const h = app.newDriver({ realtime: true })
    await h.move({ x: 640, y: 400 }, { ms: 0 })
    h.set('Right', { pose: 'pinch' })
    const play = h.play(h.hold(2400))
    const rows = app.page.getByTestId('pinch-meter-row')
    await expect(rows).toHaveCount(2)
    const index = rows.and(app.page.locator('[data-hand="Right"][data-finger="index"]'))
    const middle = rows.and(app.page.locator('[data-hand="Right"][data-finger="middle"]'))
    await expect(index).toHaveAttribute('data-engaged', 'true')
    await expect(index).toHaveAttribute('data-ratio', /^0\.0[4-9]$/) // synthetic pinch ratio ≈ 0.05–0.07 (2 decimals)
    await expect(index).toContainText('Pinched')
    await expect(middle).toHaveAttribute('data-engaged', 'false')
    expect(Number(await middle.getAttribute('data-ratio'))).toBeGreaterThan(0.3)
    await expect(middle).toContainText('Open')
    await play
    expect((await app.state()).hands[0]!.pinching).toBe(true)
  })

  test('pinch-meter rows update when the hand opens and list both hands', async ({ app }) => {
    await openTracking(app)
    const h = app.newDriver({ realtime: true })
    await h.move({ x: 400, y: 400 }, { hand: 'Left', ms: 0 })
    await h.move({ x: 900, y: 400 }, { hand: 'Right', ms: 0 })
    h.set('Left', { pose: 'pinch' }); h.set('Right', { pose: 'open' })
    const play = h.play(h.hold(2400))
    const rows = app.page.getByTestId('pinch-meter-row')
    await expect(rows).toHaveCount(4)
    await expect(app.page.locator('[data-testid="pinch-meter-row"][data-hand="Left"][data-finger="index"]')).toHaveAttribute('data-engaged', 'true')
    await expect(app.page.locator('[data-testid="pinch-meter-row"][data-hand="Right"][data-finger="index"]')).toHaveAttribute('data-engaged', 'false')
    await play
  })

  test('hud-pinch shows N/A without a hand and `R <ratio> · pinched|open` per hand', async ({ app }) => {
    await app.page.evaluate(() => window.__hands.setHud(true))
    const hud = app.page.getByTestId('hud-pinch')
    await expect(hud).toContainText('N/A')
    const h = app.newDriver({ realtime: true })
    await h.move({ x: 640, y: 400 }, { ms: 0 })
    h.set('Right', { pose: 'pinch' })
    const play = h.play(h.hold(1500))
    await expect(hud).toContainText(/^R 0\.0\d · pinched$/)
    await play
    const h2 = app.newDriver({ realtime: true })
    await h2.move({ x: 640, y: 400 }, { ms: 0 })
    const play2 = h2.play(h2.hold(1500))
    await expect(hud).toContainText(/^R \d\.\d\d · open$/)
    await play2
  })
})

test.describe('saved tuning migration (§11.1)', () => {
  const OLD_DEFAULTS = { pinch: { enter: 0.32, exit: 0.45, releaseMs: 60 } }
  const store = (app: App, v: unknown) => app.page.evaluate((v) => localStorage.setItem('hands.tuning', JSON.stringify(v)), v)
  const savedPinch = (app: App) => app.page.evaluate(() => JSON.parse(localStorage.getItem('hands.tuning') ?? '{}').pinch)
  const tighter = (app: App) => app.page.getByTestId('toast-pinch-migrated').filter({ hasText: /Pinch detection is tighter/i })

  test('old defaults (no pinch.release key) → new defaults, silently, saved at once', async ({ app }) => {
    await app.open({ snap: 'default', hand: 'default' })
    await store(app, OLD_DEFAULTS)
    await app.reload()
    expect((await tuning(app)).pinch).toEqual({ enter: 0.22, release: 0.07, exit: 0.32, releaseMs: 15, minTrackMs: 100 })
    await app.page.waitForTimeout(1500)
    await expect(tighter(app)).toHaveCount(0)
    expect(await savedPinch(app)).toMatchObject({ release: 0.07, enter: 0.22 })
  })

  test('a customised old sensitivity keeps enter/exit, gets release 0.07 / releaseMs 15, and shows one toast once', async ({ app }) => {
    await app.open({ snap: 'default', hand: 'default' })
    await store(app, { pinch: { enter: 0.28, exit: 0.38, releaseMs: 60 } })
    await app.reload()
    expect((await tuning(app)).pinch).toEqual({ enter: 0.28, release: 0.07, exit: 0.38, releaseMs: 15, minTrackMs: 100 })
    await expect(tighter(app).first()).toBeVisible()
    expect(await savedPinch(app)).toMatchObject({ enter: 0.28, exit: 0.38, release: 0.07 })
    // the migration happens once: no toast and no change on the next load
    await app.reload()
    expect((await tuning(app)).pinch).toEqual({ enter: 0.28, release: 0.07, exit: 0.38, releaseMs: 15, minTrackMs: 100 })
    await app.page.waitForTimeout(1500)
    await expect(tighter(app)).toHaveCount(0)
  })

  test('a tuning that already has pinch.release is left alone (no toast)', async ({ app }) => {
    await app.open({ snap: 'default', hand: 'default' })
    await store(app, { pinch: { enter: 0.26, exit: 0.36, release: 0.1, releaseMs: 30 } })
    await app.reload()
    expect((await tuning(app)).pinch).toEqual({ enter: 0.26, release: 0.1, exit: 0.36, releaseMs: 30, minTrackMs: 100 })
    await app.page.waitForTimeout(1200)
    await expect(tighter(app)).toHaveCount(0)
  })
})
