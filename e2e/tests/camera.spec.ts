// Real camera + MediaPipe pipeline. Runs only in the chromium-camera* / chromium-no-camera projects (see playwright.config.ts):
//   @hand    chromium-camera         fake webcam = assets/hand.mjpeg
//   @moving  chromium-camera-moving  fake webcam = assets/hand-moving.mjpeg (hand sweeps left↔right, 6 s period)
//   @empty   chromium-camera-empty   fake webcam = assets/empty.mjpeg (no hand)
//   @failure chromium-camera         getUserMedia / model download stubbed to fail (deterministic error mapping)
//   @nocamera chromium-no-camera     real browser-level permission denial
// Cursor expectations come from assets/clip-truth.json (MediaPipe run offline on the same frames, scripts/clip-truth.mjs)
// pushed through the contract's cursor formula (TEST_API §5 "Cursor mapping").
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test, expect } from '../lib/fixtures'
import { anchorToCursor, getMapping } from '../lib/cursor'
import { recordMetric } from '../lib/metrics'
import { addAt, layoutOf, seedThree } from '../lib/scene'
import { mouseDrag } from '../lib/input'
import { sampleState } from '../lib/state'
import { TID, TOAST } from '../lib/testids'
import type { App } from '../lib/fixtures'
import type { Page } from '@playwright/test'
import type { TrackerStatus } from '../lib/types'

const MODEL_TIMEOUT = 120_000
const SOFTWARE_GL = !!process.env.CI // playwright.config.ts forces SwiftShader only on CI; the app then picks the CPU delegate

type Truth = Record<'hand' | 'handMoving', { fps: number; seconds: number; frames: Array<{ t: number; anchor: [number, number] | null; handedness: string | null }> }>
const truth = JSON.parse(readFileSync(resolve(__dirname, '../assets/clip-truth.json'), 'utf8')) as Truth

async function waitStatus(app: App, want: TrackerStatus | TrackerStatus[], timeout = MODEL_TIMEOUT) {
  const wants = Array.isArray(want) ? want : [want]
  await expect.poll(async () => wants.includes((await app.state()).tracker.status), { timeout, intervals: [250, 500, 1000], message: `tracker.status ∈ ${wants.join('|')}` }).toBe(true)
}
const waitHand = (app: App) => expect.poll(async () => (await app.state()).hands.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1)

/** Mean of tracker numbers over a steady window, plus the app's own latency estimate when the build exposes getPerf(). */
async function steadyMetrics(app: App, ms = 4000) {
  await app.page.waitForTimeout(1500) // let rolling 1 s windows fill
  const samples = await sampleState(app.page, ms, 250, (s) => [s.tracker.fps, s.tracker.inferenceMs] as const)
  const fps = samples.reduce((a, [f]) => a + f, 0) / samples.length
  const inf = samples.reduce((a, [, i]) => a + i, 0) / samples.length
  const perf = await app.page.evaluate(() => (typeof window.__hands.getPerf === 'function' ? window.__hands.getPerf() : null))
  const s = (await app.state()).tracker
  return { fps, inferenceMs: inf, delegate: s.delegate, runtime: s.runtime ?? null, driver: s.driver ?? null, captureToAppliedMs: perf?.captureToAppliedMs ?? null, captureToDrawnMs: perf?.captureToDrawnMs ?? null, latencyEstimated: perf?.latencyEstimated ?? null }
}

test.describe('real camera: hand present', () => {
  test.slow()

  for (const on of [false, true]) {
    test(`latency with frame smoothing ${on ? 'ON' : 'OFF (default)'} @hand`, { tag: '@hand' }, async ({ app, page }) => {
      await app.open(); await waitStatus(app, 'tracking'); await waitHand(app)
      if (on) await page.evaluate(() => window.__hands.setTuning({ upsample: true }))
      await page.waitForTimeout(1500)
      const m = await steadyMetrics(app)
      recordMetric(`tracker-smoothing-${on ? 'on' : 'off'}`, { ...m, smoothingActive: await page.evaluate(() => window.__hands.getPerf!().smoothing.active) })
      expect(m.fps).toBeGreaterThan(10)
    })
  }

  test('tracker reaches tracking and reports a real hand @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open()
    await waitStatus(app, 'tracking')
    await expect(page.getByTestId(TID.trackerStatus)).toHaveAttribute('data-status', 'tracking')
    await waitHand(app)
    const s = await app.state()
    expect(s.tracker.source).toBe('camera')
    expect(s.tracker.cameraOn).toBe(true)
    expect(s.tracker.error).toBeNull()
    expect(s.tracker.delegate, SOFTWARE_GL ? 'software GL ⇒ app chooses CPU' : 'real GPU ⇒ GPU delegate').toBe(SOFTWARE_GL ? 'CPU' : 'GPU')
    await expect.poll(async () => (await app.state()).tracker.fps, { timeout: 10_000 }).toBeGreaterThan(1)
    const hand = s.hands[0]!
    expect(['Left', 'Right']).toContain(hand.handedness)
    expect(hand.score).toBeGreaterThan(0.5)
    expect(s.gestureMode).toBe('hover')
    const m = await steadyMetrics(app)
    recordMetric('tracker-default', { ...m })
    expect(m.fps, 'fake camera delivers 30 fps').toBeGreaterThan(10)
  })

  test('default runtime: inference worker, GPU delegate where a GPU exists @hand', { tag: '@hand' }, async ({ app }) => {
    await app.open()
    await waitStatus(app, 'tracking')
    const tr = (await app.state()).tracker
    if (tr.runtime !== undefined) expect(tr.runtime).toBe('worker')
    expect(app.page.workers().some((w) => /landmarker/.test(w.url())), 'a landmarker worker exists').toBe(true)
  })

  test('?delegate=cpu forces the CPU delegate and still tracks @hand', { tag: '@hand' }, async ({ app }) => {
    await app.open({ query: 'e2e=1&delegate=cpu' })
    await waitStatus(app, 'tracking')
    await waitHand(app)
    const m = await steadyMetrics(app)
    expect(m.delegate).toBe('CPU')
    recordMetric('tracker-delegate-cpu', { ...m })
    expect(m.fps).toBeGreaterThan(5)
  })

  test('?inference=main runs inference on the main thread and still tracks @hand', { tag: '@hand' }, async ({ app }) => {
    await app.open({ query: 'e2e=1&inference=main' })
    await waitStatus(app, 'tracking')
    await waitHand(app)
    expect(app.page.workers().some((w) => /landmarker/.test(w.url())), 'no landmarker worker on the main-thread path').toBe(false)
    const m = await steadyMetrics(app)
    if (m.runtime !== null) expect(m.runtime).toBe('main')
    recordMetric('tracker-inference-main', { ...m })
    expect(m.fps).toBeGreaterThan(5)
  })

  test('a static hand yields a cursor at the contract position and stays put @hand', { tag: '@hand' }, async ({ app }) => {
    await app.open()
    await waitStatus(app, 'tracking')
    await waitHand(app)
    await app.page.waitForTimeout(1500) // One-Euro convergence (TEST_API §5.1) before measuring
    const v = app.viewport()
    const ref = truth.hand.frames[0]!
    const expected = anchorToCursor(ref.anchor!, v, await getMapping(app.page)) // the active area default changed in §12.2.1: read it from the app
    const raw = await sampleState(app.page, 3000, 100, (s) => (s.hands[0] ? { c: s.hands[0].cursor, r: s.hands[0].rawCursor, h: s.hands[0].handedness } : null))
    const pts = raw.filter((p): p is NonNullable<typeof p> => !!p)
    expect(pts.length).toBeGreaterThan(20)
    const mean = (k: 'c' | 'r', a: 'x' | 'y') => pts.reduce((s, p) => s + p[k][a], 0) / pts.length
    const err = Math.hypot(mean('c', 'x') - expected.x, mean('c', 'y') - expected.y)
    const spread = (a: 'x' | 'y') => Math.max(...pts.map((p) => p.c[a])) - Math.min(...pts.map((p) => p.c[a]))
    recordMetric('cursor-static', { expectedX: expected.x, expectedY: expected.y, meanX: mean('c', 'x'), meanY: mean('c', 'y'), errPx: err, spreadX: spread('x'), spreadY: spread('y') })
    // Tolerance: the app runs MediaPipe in VIDEO mode on the fake-webcam MJPEG, the truth runs IMAGE mode on ffmpeg-decoded PNGs of the
    // same frames. Measured agreement is 0.7 px with 0.2 px of jitter (see metrics 'cursor-static'); 8 px (0.6 % of the viewport width) leaves
    // room for run-to-run landmark noise without hiding a wrong mapping (a mirror or active-area error moves the cursor by hundreds of px).
    expect(err, `cursor (${mean('c', 'x').toFixed(0)}, ${mean('c', 'y').toFixed(0)}) vs contract formula (${expected.x.toFixed(0)}, ${expected.y.toFixed(0)})`).toBeLessThan(8)
    expect(spread('x'), 'cursor x jitter after convergence (px)').toBeLessThan(5)
    expect(spread('y'), 'cursor y jitter after convergence (px)').toBeLessThan(5)
    expect(pts.every((p) => p.h === ref.handedness), 'handedness label is used as MediaPipe reports it (unmirrored input)').toBe(true)
  })

  test('a visible hand in the clip never edits the board by itself @hand', { tag: '@hand' }, async ({ app }) => {
    await app.open()
    await seedThree(app)
    const before = layoutOf((await app.state()).items)
    await waitStatus(app, 'tracking')
    await app.page.waitForTimeout(3000)
    const s = await app.state()
    expect(layoutOf(s.items)).toEqual(before)
    expect(s.gestureMode === 'hover' || s.gestureMode === 'idle').toBe(true)
  })

  test('camera button toggles tracking off and on @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open()
    await waitStatus(app, 'tracking')
    const btn = page.getByTestId(TID.camera)
    await expect(btn).toHaveAttribute('aria-pressed', 'true')
    await btn.click()
    await expect.poll(async () => (await app.state()).tracker.cameraOn, { timeout: 15_000 }).toBe(false)
    await expect(btn).toHaveAttribute('aria-pressed', 'false')
    // TEST_API §10.7: turning the camera off clears hands and gestureMode immediately (no lostGraceMs wait)
    expect((await app.state()).hands).toEqual([])
    expect((await app.state()).gestureMode).toBe('idle')
    await btn.click()
    if (await page.getByTestId(TID.consent).isVisible().catch(() => false)) await page.getByTestId(TID.consentAccept).click()
    await waitStatus(app, 'tracking')
    expect((await app.state()).tracker.cameraOn).toBe(true)
  })

  test('first camera-on toast offers "Start tour" and "Tutorial"; Tutorial opens the help sheet on the Tutorial tab (TEST_API §11.4) @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open()
    await waitStatus(app, 'tracking')
    const btn = page.getByTestId(TID.camera)
    await btn.click()
    await expect.poll(async () => (await app.state()).tracker.cameraOn, { timeout: 15_000 }).toBe(false)
    await page.evaluate(() => { localStorage.removeItem('hands.toured'); localStorage.setItem('hands.helpTab', 'reference') })
    await btn.click()
    if (await page.getByTestId(TID.consent).isVisible().catch(() => false)) await page.getByTestId(TID.consentAccept).click()
    const toast = page.locator(TOAST).filter({ hasText: /Hand control is on/ })
    await expect(toast.first()).toBeVisible()
    await expect(toast.first().getByRole('button', { name: 'Start tour' })).toBeVisible()
    await toast.first().getByRole('button', { name: 'Tutorial' }).click()
    await expect(page.getByTestId(TID.helpSheet)).toBeVisible()
    await expect(page.getByTestId('help-tab-tutorial')).toHaveAttribute('aria-selected', 'true')
  })

  test('pausing gestures reports paused status while hands stay tracked @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open()
    await waitStatus(app, 'tracking')
    await page.getByTestId(TID.pause).click()
    await waitStatus(app, 'paused', 15_000)
    await expect(page.getByTestId(TID.trackerStatus)).toHaveAttribute('data-status', 'paused')
    await page.getByTestId(TID.pause).click()
    await waitStatus(app, ['tracking', 'no-hands'], 15_000)
  })

  test('camera preview is visible and can be collapsed/hidden @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open()
    await waitStatus(app, 'tracking')
    const preview = page.getByTestId(TID.cameraPreview)
    await expect(preview).toBeVisible()
    await page.getByTestId(TID.cameraPreviewCollapse).click()
    await expect(preview).toBeVisible()
    await page.getByTestId(TID.cameraPreviewHide).click()
    await expect(preview).toBeHidden()
  })

  test('mouse input works while the camera runs @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open()
    await waitStatus(app, 'tracking')
    const id = await addAt(app, 'red', { x: 400, y: 300 })
    await mouseDrag(page, { x: 400, y: 300 }, { x: 500, y: 380 })
    const it = (await app.state()).items.find((i) => i.id === id)!
    expect(it.x).toBeCloseTo(500, 0)
    expect(it.y).toBeCloseTo(380, 0)
  })

  test('switching to the synthetic source hands control to pushFrame @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open()
    await waitStatus(app, 'tracking')
    await page.evaluate(() => window.__hands.setInputSource('synthetic'))
    await app.exactCursor()
    await app.hands.move({ x: 321, y: 234 }, { ms: 0 })
    await app.hands.idle(200)
    const s = await app.state()
    expect(s.tracker.source).toBe('synthetic')
    expect(s.hands).toHaveLength(1)
    expect(s.hands[0]!.cursor.x).toBeCloseTo(321, 0)
    expect(s.hands[0]!.cursor.y).toBeCloseTo(234, 0)
  })

  test('status semantics: starting-camera while getUserMedia is pending, loading-model while the model loads @hand', { tag: '@hand' }, async ({ app, page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __statusLog: string[] }
      w.__statusLog = []
      const md = navigator.mediaDevices
      const real = md.getUserMedia.bind(md)
      md.getUserMedia = async (c?: MediaStreamConstraints) => { await new Promise((r) => setTimeout(r, 1500)); return real(c) }
      setInterval(() => {
        const h = (window as unknown as { __hands?: { getState(): { tracker: { status: string } } } }).__hands
        if (h) w.__statusLog.push(h.getState().tracker.status)
      }, 20)
    })
    // hold the model back so "camera open, model still loading" lasts long enough to observe
    await page.route('**/hand_landmarker.task', async (route) => { await new Promise((r) => setTimeout(r, 5000)); await route.continue() })
    await app.open({ clear: false })
    await waitStatus(app, 'tracking')
    const log = await page.evaluate(() => (window as unknown as { __statusLog: string[] }).__statusLog)
    const seq = log.filter((s, i) => s !== log[i - 1] && s !== 'idle')
    const at = (s: string) => seq.indexOf(s)
    expect(seq, `status sequence: ${seq.join(' → ')}`).toContain('starting-camera')
    expect(seq).toContain('loading-model')
    expect(at('starting-camera')).toBeLessThan(at('loading-model'))
    expect(at('loading-model')).toBeLessThan(at('tracking'))
    expect(seq).not.toContain('error')
  })

  test('a camera track that ends reports camera-disconnected, and retry recovers @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open()
    await waitStatus(app, 'tracking')
    app.errors.allow(/.*/, 'console')
    await page.evaluate(() => {
      const v = document.querySelector('video')
      const track = (v?.srcObject as MediaStream | null)?.getVideoTracks()[0]
      if (!track) throw new Error('no camera track on the <video> element')
      track.dispatchEvent(new Event('ended'))
    })
    await waitStatus(app, 'error', 15_000)
    expect((await app.state()).tracker.error?.code).toBe('camera-disconnected')
    await expect(page.getByTestId(TID.trackerStatus)).toHaveAttribute('data-error-code', 'camera-disconnected')
    await page.getByTestId(TID.trackerRetry).click()
    await waitStatus(app, ['tracking', 'no-hands'])
    expect((await app.state()).tracker.error).toBeNull()
  })
})

test.describe('real camera: translating hand', () => {
  test.slow()

  test('cursor follows the sweeping hand clip with the mirrored mapping @moving', { tag: '@moving' }, async ({ app }) => {
    await app.open()
    await waitStatus(app, 'tracking')
    await waitHand(app)
    const v = app.viewport()
    const mapping = await getMapping(app.page)
    // Observed: cursor.x / y over 9 s (1.5 clip periods), timestamped in the page.
    const obs = (await sampleState(app.page, 9000, 50, (s) => (s.hands[0] ? { t: performance.now() / 1000, x: s.hands[0].cursor.x, y: s.hands[0].cursor.y } : null))).filter((p): p is { t: number; x: number; y: number } => !!p)
    expect(obs.length).toBeGreaterThan(100)
    const frames = truth.handMoving.frames.filter((f) => f.anchor)
    const period = truth.handMoving.seconds
    const truthAt = (tt: number, mirror: boolean) => {
      const t = ((tt % period) + period) % period
      const i = Math.min(frames.length - 2, Math.max(0, Math.floor(t * truth.handMoving.fps)))
      const a = frames[i]!, b = frames[i + 1]!
      const k = Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)))
      const anchor: [number, number] = [a.anchor![0] + (b.anchor![0] - a.anchor![0]) * k, a.anchor![1] + (b.anchor![1] - a.anchor![1]) * k]
      return anchorToCursor(anchor, v, { ...mapping, mirror })
    }
    // The clip's phase at sampling time is unknown: find the circular shift of the truth series that best explains the observation.
    const bestRmse = (mirror: boolean) => {
      let best = { rmse: Infinity, shift: 0 }
      for (let shift = 0; shift < period; shift += 0.05) {
        let se = 0
        for (const o of obs) { const e = truthAt(o.t - obs[0]!.t + shift, mirror); se += (o.x - e.x) ** 2 + (o.y - e.y) ** 2 }
        const rmse = Math.sqrt(se / obs.length)
        if (rmse < best.rmse) best = { rmse, shift }
      }
      return best
    }
    const mirrored = bestRmse(true)
    const unmirrored = bestRmse(false)
    const xs = obs.map((o) => o.x)
    recordMetric('cursor-moving', { rmseMirroredPx: mirrored.rmse, rmseUnmirroredPx: unmirrored.rmse, bestShiftS: mirrored.shift, rangeXPx: Math.max(...xs) - Math.min(...xs), samples: obs.length })
    // Tolerance: One-Euro lag (~50–100 ms at up to ~200 px/s ⇒ ≤ ~20 px), 50 ms sampling/frame-phase quantisation (≤ ~10 px), and the
    // VIDEO-vs-IMAGE-mode landmark difference (~1 % of frame ⇒ ~16 px): rms error of 60 px ≈ 4.7 % of the viewport width.
    expect(mirrored.rmse, 'cursor trajectory matches the contract formula (mirror: true)').toBeLessThan(60)
    expect(unmirrored.rmse, 'and fits the un-mirrored mapping clearly worse (direction check)').toBeGreaterThan(2 * mirrored.rmse)
    // truth range: anchor.x 0.52…0.81 ⇒ cursor x ≈ 138…608 px at 1280 wide
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(300)
  })
})

test.describe('real camera: no hand in view', () => {
  test.slow()
  test('empty scene reports no hands and stays idle @empty', { tag: '@empty' }, async ({ app, page }) => {
    await app.open()
    await waitStatus(app, 'no-hands')
    await expect(page.getByTestId(TID.trackerStatus)).toHaveAttribute('data-status', 'no-hands')
    const samples = await sampleState(app.page, 3000, 100, (s) => [s.hands.length, s.gestureMode] as const)
    expect(samples.every(([n, m]) => n === 0 && m === 'idle')).toBe(true)
    const s = await app.state()
    expect(s.tracker.cameraOn).toBe(true)
    expect(s.tracker.fps).toBeGreaterThan(1)
  })
})

/** Reject getUserMedia like the browser would, but let a test flip it back to the (fake) real device. */
async function stubGetUserMedia(page: Page, errorName: string) {
  await page.addInitScript((errorName) => {
    const w = window as unknown as { __gumFail: string | null }
    w.__gumFail = errorName
    const md = navigator.mediaDevices
    const real = md.getUserMedia.bind(md)
    md.getUserMedia = (c?: MediaStreamConstraints) =>
      w.__gumFail ? Promise.reject(new DOMException(`stubbed ${w.__gumFail}`, w.__gumFail)) : real(c)
  }, errorName)
}

test.describe('camera failures', () => {
  const cases = [
    { name: 'NotAllowedError', code: 'permission-denied' },
    { name: 'NotFoundError', code: 'no-camera' },
    { name: 'NotReadableError', code: 'camera-in-use' },
  ] as const

  for (const c of cases) {
    test(`${c.name} → clear error UI with retry; app usable by mouse; retry recovers @failure`, { tag: '@failure' }, async ({ app, page }) => {
      test.slow()
      await stubGetUserMedia(page, c.name)
      await app.open()
      await waitStatus(app, 'error', 30_000)
      const s = await app.state()
      expect(s.tracker.error?.code).toBe(c.code)
      expect(s.tracker.error?.message ?? '').not.toBe('')
      const pill = page.getByTestId(TID.trackerStatus)
      await expect(pill).toHaveAttribute('data-status', 'error')
      await expect(pill).toHaveAttribute('data-error-code', c.code)
      await expect(page.getByTestId(TID.trackerRetry)).toBeVisible()
      // §10.7: tracker errors are recorded for getLastError with the same message as tracker.error
      expect(await page.evaluate(() => window.__hands.getLastError())).toMatchObject({ source: 'tracker', message: s.tracker.error!.message })

      // usable by mouse + keyboard
      const id = await addAt(app, 'green', { x: 400, y: 300 })
      await mouseDrag(page, { x: 400, y: 300 }, { x: 450, y: 340 })
      expect((await app.state()).items.find((i) => i.id === id)!.x).toBeCloseTo(450, 0)
      await page.keyboard.press('ControlOrMeta+z')
      expect((await app.state()).items.find((i) => i.id === id)!.x).toBeCloseTo(400, 0)

      // retry while still failing: stays in a coherent error state
      await page.getByTestId(TID.trackerRetry).click()
      await waitStatus(app, 'error', 30_000)
      expect((await app.state()).tracker.error?.code).toBe(c.code)

      // fix the "device" and retry → real fake-device pipeline comes up
      await page.evaluate(() => { (window as unknown as { __gumFail: string | null }).__gumFail = null })
      await page.getByTestId(TID.trackerRetry).click()
      await waitStatus(app, ['tracking', 'no-hands'])
      const ok = await app.state()
      expect(ok.tracker.error).toBeNull()
      expect(ok.tracker.cameraOn).toBe(true)
      await expect(page.getByTestId(TID.trackerRetry)).toHaveCount(0)
    })
  }

  test('model download failure → model-load-failed with retry; retry recovers @failure', { tag: '@failure' }, async ({ app, page }) => {
    test.slow()
    app.errors.allow(/Failed to load resource|ERR_FAILED/i, 'console') // Chrome logs the aborted model request itself
    await page.route('**/hand_landmarker.task', (r) => r.abort())
    await app.open()
    await waitStatus(app, 'error', 60_000)
    expect((await app.state()).tracker.error?.code).toBe('model-load-failed')
    await expect(page.getByTestId(TID.trackerStatus)).toHaveAttribute('data-error-code', 'model-load-failed')
    await expect(page.getByTestId(TID.trackerRetry)).toBeVisible()
    // board still usable
    await addAt(app, 'blue', { x: 400, y: 300 })
    expect((await app.state()).items).toHaveLength(1)
    await page.unroute('**/hand_landmarker.task')
    await page.getByTestId(TID.trackerRetry).click()
    await waitStatus(app, ['tracking', 'no-hands'])
    expect((await app.state()).tracker.error).toBeNull()
  })

  test('real browser-level permission denial shows the error UI and the app stays usable @nocamera', { tag: '@nocamera' }, async ({ app, page }) => {
    await app.open()
    await waitStatus(app, 'error', 30_000)
    const s = await app.state()
    expect(s.tracker.error?.code).toBe('permission-denied')
    await expect(page.getByTestId(TID.trackerRetry)).toBeVisible()
    const id = await addAt(app, 'blue', { x: 500, y: 400 })
    await page.mouse.click(500, 400)
    expect((await app.state()).selection).toEqual([id])
  })
})
