// Latency / frame-rate budgets (Chromium only; see playwright.config.ts). Thresholds are lenient for CI and overridable:
//   E2E_MAX_PUSH_MS (p95 pushFrame→state, default 15)   E2E_MAX_PAINT_MS (p95 pushFrame→next paint, default 60)
//   E2E_MIN_FPS (default 50 locally, 30 when CI is set)
// Measured numbers are always attached to the test report.
import { test, expect } from '../lib/fixtures'
import { addAt } from '../lib/scene'
import { recordMetric } from '../lib/metrics'
import { pct, startFrameRecorder, stopFrameRecorder, type FrameStats } from '../lib/perf'
import type { App } from '../lib/fixtures'

const MAX_PUSH_MS = Number(process.env.E2E_MAX_PUSH_MS ?? 15)
const MAX_PAINT_MS = Number(process.env.E2E_MAX_PAINT_MS ?? 60)
const MIN_FPS = Number(process.env.E2E_MIN_FPS ?? (process.env.CI ? 30 : 50))

/** Median CPU time per board draw (ms) as measured by the app itself (M2 getPerf); null on builds without it. rAF alone is vsync-capped at 60 fps, so this is the real headroom number. */
const appDrawMs = (page: import('@playwright/test').Page) => page.evaluate(() => (typeof window.__hands.getPerf === 'function' ? window.__hands.getPerf().drawMs : null))

const report = (name: string, data: unknown) => test.info().attach(name, { body: JSON.stringify(data, null, 2), contentType: 'application/json' })
const fmt = (s: FrameStats) => `${s.fps.toFixed(1)} fps, p95 ${s.p95Ms.toFixed(1)} ms, max ${s.maxMs.toFixed(1)} ms, ${s.over33ms} frames >33 ms`

async function seedMany(app: App, n: number) {
  const names = ['red', 'green', 'blue', 'yellow', 'purple'] as const
  const cols = 10
  for (let i = 0; i < n; i++) await addAt(app, names[i % names.length]!, { x: 150 + (i % cols) * 260, y: 120 + Math.floor(i / cols) * 220 }, 0.6)
}

test.describe('latency', () => {
  test.beforeEach(async ({ app }) => { await app.open(); await app.exactCursor() })

  test('pushFrame → state applied, and → next painted frame', async ({ app, page }) => {
    await addAt(app, 'red', { x: 400, y: 300 })
    const t0 = app.hands.t + 1000
    const res = await page.evaluate(async (t0) => {
      const hook = window.__hands
      const toState: number[] = [], toPaint: number[] = [], wrong: number[] = []
      const ch = new MessageChannel()
      const afterPaint = () => new Promise<number>((resolve) => requestAnimationFrame(() => { ch.port1.onmessage = () => resolve(performance.now()); ch.port2.postMessage(0) }))
      for (let i = 0; i < 240; i++) {
        const x = 200 + (i % 120) * 5, y = 300 + Math.sin(i / 10) * 100
        const t0 = performance.now()
        hook.pushFrame({ t: t0 + i * 16.7, hands: [{ handedness: 'Right', pose: 'open', x, y }] })
        const st = hook.getState()
        const t1 = performance.now()
        if (!st.hands[0] || Math.abs(st.hands[0].cursor.x - x) > 1) wrong.push(i)
        toState.push(t1 - t0)
        toPaint.push((await afterPaint()) - t0)
      }
      return { toState, toPaint, wrong }
    }, t0)
    const stats = {
      pushToState: { p50: pct(res.toState, 0.5), p95: pct(res.toState, 0.95), max: Math.max(...res.toState) },
      pushToPaint: { p50: pct(res.toPaint, 0.5), p95: pct(res.toPaint, 0.95), max: Math.max(...res.toPaint) },
      framesNotApplied: res.wrong.length,
    }
    await report('latency', stats)
    recordMetric('latency', { pushToStateP50Ms: stats.pushToState.p50, pushToStateP95Ms: stats.pushToState.p95, pushToStateMaxMs: stats.pushToState.max, pushToPaintP50Ms: stats.pushToPaint.p50, pushToPaintP95Ms: stats.pushToPaint.p95, pushToPaintMaxMs: stats.pushToPaint.max })
    test.info().annotations.push({ type: 'latency', description: `push→state p50 ${stats.pushToState.p50.toFixed(2)} / p95 ${stats.pushToState.p95.toFixed(2)} ms; push→paint p50 ${stats.pushToPaint.p50.toFixed(1)} / p95 ${stats.pushToPaint.p95.toFixed(1)} ms` })
    expect(res.wrong, 'every pushed frame is reflected in state immediately').toEqual([])
    expect(stats.pushToState.p95).toBeLessThan(MAX_PUSH_MS)
    expect(stats.pushToPaint.p95).toBeLessThan(MAX_PAINT_MS)
  })

  test('a gesture-driven move is visible in the very next paint', async ({ app, page }) => {
    const id = await addAt(app, 'red', { x: 400, y: 300 })
    const h = app.hands
    await h.move({ x: 400, y: 300 }, { ms: 0 })
    await h.pinchDown()
    const lag = await page.evaluate(async ({ id, t0 }) => {
      const hook = window.__hands
      const out: number[] = []
      for (let i = 1; i <= 30; i++) {
        const p0 = performance.now()
        hook.pushFrame({ t: t0 + i * 16.7, hands: [{ handedness: 'Right', pose: 'pinch', x: 400 + i * 4, y: 300 }] })
        const it = hook.getState().items.find((x) => x.id === id)!
        if (Math.abs(it.x - (400 + i * 4)) > 1.5) out.push(-1)
        await new Promise<void>((r) => requestAnimationFrame(() => r()))
        out.push(performance.now() - p0)
      }
      return out
    }, { id, t0: h.t + 1000 })
    expect(lag.filter((v) => v < 0), 'item follows the hand on the same frame').toEqual([])
    expect(pct(lag, 0.95)).toBeLessThan(MAX_PAINT_MS)
  })
})

test.describe('render performance', () => {
  test.slow()

  test('render loop with 100 images during a scripted camera pan', async ({ app, page }) => {
    await app.open()
    await seedMany(app, 100)
    await page.evaluate(() => window.__hands.setCamera({ x: 0, y: 0, zoom: 0.5 }))
    await app.settle()
    await startFrameRecorder(page)
    await page.evaluate(async () => {
      const hook = window.__hands
      const t0 = performance.now()
      await new Promise<void>((done) => {
        const step = (now: number) => {
          const k = (now - t0) / 3000
          if (k >= 1) return done()
          hook.setCamera({ x: Math.sin(k * Math.PI * 2) * 1200, y: Math.cos(k * Math.PI * 2) * 600, zoom: 0.5 })
          requestAnimationFrame(step)
        }
        requestAnimationFrame(step)
      })
    })
    const stats = await stopFrameRecorder(page)
    await report('fps-camera-pan-100-images', stats)
    recordMetric('fps-camera-pan-100-images', { appDrawMs: await appDrawMs(page), fps: stats.fps, p50FrameMs: stats.p50Ms, p95FrameMs: stats.p95Ms, maxFrameMs: stats.maxMs, framesOver33ms: stats.over33ms, frames: stats.frames })
    test.info().annotations.push({ type: 'fps', description: `camera pan, 100 images: ${fmt(stats)}` })
    expect(stats.fps).toBeGreaterThanOrEqual(MIN_FPS)
  })

  test('render loop with 100 images during a hand-driven pan (pipeline + render)', async ({ app, page }) => {
    await app.open()
    await app.exactCursor()
    await seedMany(app, 100)
    await page.evaluate(() => window.__hands.setCamera({ x: 0, y: 0, zoom: 0.3 }))
    await app.settle()
    const h = app.newDriver({ realtime: true, fps: 60 })
    await h.move({ x: 1100, y: 760 }, { ms: 0 })
    await startFrameRecorder(page)
    await h.pinchDown({ holdMs: 100 })
    for (let i = 0; i < 3; i++) {
      await h.dragTo({ x: 200, y: 600 }, { ms: 700, easing: 'smooth' })
      await h.dragTo({ x: 1100, y: 200 }, { ms: 700, easing: 'smooth' })
    }
    await h.release()
    const stats = await stopFrameRecorder(page)
    await report('fps-hand-pan-100-images', stats)
    recordMetric('fps-hand-pan-100-images', { appDrawMs: await appDrawMs(page), fps: stats.fps, p50FrameMs: stats.p50Ms, p95FrameMs: stats.p95Ms, maxFrameMs: stats.maxMs, framesOver33ms: stats.over33ms, frames: stats.frames })
    test.info().annotations.push({ type: 'fps', description: `hand pan, 100 images: ${fmt(stats)}` })
    expect(stats.fps).toBeGreaterThanOrEqual(MIN_FPS)
    expect((await app.state()).items).toHaveLength(100)
  })

  test('mouse-wheel zoom with 100 images stays smooth', async ({ app, page }) => {
    await app.open()
    await seedMany(app, 100)
    await app.settle()
    await page.mouse.move(640, 400)
    await startFrameRecorder(page)
    for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, i < 20 ? -80 : 80); await page.waitForTimeout(40) }
    const stats = await stopFrameRecorder(page)
    await report('fps-wheel-zoom-100-images', stats)
    recordMetric('fps-wheel-zoom-100-images', { appDrawMs: await appDrawMs(page), fps: stats.fps, p50FrameMs: stats.p50Ms, p95FrameMs: stats.p95Ms, maxFrameMs: stats.maxMs, framesOver33ms: stats.over33ms, frames: stats.frames })
    test.info().annotations.push({ type: 'fps', description: `wheel zoom, 100 images: ${fmt(stats)}` })
    expect(stats.fps).toBeGreaterThanOrEqual(MIN_FPS * 0.8)
  })
})

test.describe('load', () => {
  test('time-to-interactive and initial JS bytes', async ({ app, page, baseURL, appQuery }) => {
    const runs: Array<{ tti: number; navToReady: number; jsBytes: number; jsEncoded: number; jsDecoded: number; scripts: number }> = []
    for (let i = 0; i < 3; i++) {
      const ctx = await page.context().browser()!.newContext({ viewport: { width: 1280, height: 800 } }) // cold cache each run
      const p = await ctx.newPage()
      const t0 = Date.now()
      await p.goto(`${baseURL}/?${appQuery}`, { waitUntil: 'commit' })
      await p.waitForFunction(() => !!window.__hands)
      await p.evaluate(() => window.__hands.whenReady())
      const tti = Date.now() - t0
      const r = await p.evaluate(() => {
        const res = performance.getEntriesByType('resource') as PerformanceResourceTiming[]
        const js = res.filter((e) => /\.js(\?|$)/.test(e.name))
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming
        return { navToReady: performance.now(), dcl: nav.domContentLoadedEventEnd, jsBytes: js.reduce((a, e) => a + e.transferSize, 0), jsEncoded: js.reduce((a, e) => a + e.encodedBodySize, 0), jsDecoded: js.reduce((a, e) => a + e.decodedBodySize, 0), scripts: js.length }
      })
      runs.push({ tti, ...r })
      await ctx.close()
    }
    const med = (k: keyof (typeof runs)[number]) => [...runs].map((x) => x[k]).sort((a, b) => a - b)[1]!
    recordMetric('load', { ttiMsMedian: med('tti'), navToReadyMsMedian: med('navToReady'), initialJsTransferBytes: med('jsBytes'), initialJsEncodedBytes: med('jsEncoded'), initialJsDecodedBytes: med('jsDecoded'), initialScripts: runs[0]!.scripts })
    const MAX_TTI = Number(process.env.E2E_MAX_TTI_MS ?? 4000)
    expect(med('tti')).toBeLessThan(MAX_TTI)
    void app
  })
})
