import { test, expect } from '../lib/fixtures'
import { addAt } from '../lib/scene'
import { TID } from '../lib/testids'
import type { App } from '../lib/fixtures'
import type { TrackerStatus } from '../lib/types'

const waitStatus = async (app: App, want: TrackerStatus | TrackerStatus[], timeout = 120_000) => {
  const w = Array.isArray(want) ? want : [want]
  await expect.poll(async () => w.includes((await app.state()).tracker.status), { timeout, intervals: [250, 500, 1000], message: `status ∈ ${w.join('|')}` }).toBe(true)
}

// ---------------- real camera (Chromium) ----------------
async function stubGum(page: import('@playwright/test').Page, body: string) {
  await page.addInitScript(`(() => { const md = navigator.mediaDevices; const real = md.getUserMedia.bind(md); window.__real = real; md.getUserMedia = async (c) => { ${body} } })()`)
}

test.describe('camera resilience', () => {
  test.slow()

  test('getUserMedia that never settles → camera-timeout (permission granted: 10 s); retry recovers @failure', { tag: '@failure' }, async ({ app, page }) => {
    await stubGum(page, "if (window.__hang) return new Promise(() => {}); return real(c)")
    await page.addInitScript(() => { (window as unknown as { __hang: boolean }).__hang = true })
    await app.open()
    await waitStatus(app, 'starting-camera', 15_000)
    const t0 = Date.now()
    await waitStatus(app, 'error', 30_000)
    expect(Date.now() - t0, 'timeout ≈ 10 s').toBeLessThan(20_000)
    expect((await app.state()).tracker.error?.code).toBe('camera-timeout')
    await expect(page.getByTestId(TID.trackerStatus)).toHaveAttribute('data-error-code', 'camera-timeout')
    await addAt(app, 'red', { x: 400, y: 300 }); expect((await app.state()).items).toHaveLength(1)
    await page.evaluate(() => { (window as unknown as { __hang: boolean }).__hang = false })
    await page.getByTestId(TID.trackerRetry).click()
    await waitStatus(app, ['tracking', 'no-hands'])
  })

  test('a stream that delivers no frames → camera-timeout after ~5 s @failure', { tag: '@failure' }, async ({ app, page }) => {
    await stubGum(page, "const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480; return cv.captureStream(0)")
    await app.open()
    await waitStatus(app, 'error', 45_000)
    expect((await app.state()).tracker.error?.code).toBe('camera-timeout')
  })

  test('a track muted for > 3 s → camera-disconnected; unmute auto-recovers @failure', { tag: '@failure' }, async ({ app, page }) => {
    await app.open()
    await waitStatus(app, 'tracking')
    await page.evaluate(() => {
      const t = (document.querySelector('video')!.srcObject as MediaStream).getVideoTracks()[0]!
      Object.defineProperty(t, 'muted', { configurable: true, get: () => true })
      t.dispatchEvent(new Event('mute'))
    })
    await waitStatus(app, 'error', 15_000)
    expect((await app.state()).tracker.error?.code).toBe('camera-disconnected')
    await page.evaluate(() => {
      const t = (document.querySelector('video')!.srcObject as MediaStream).getVideoTracks()[0]!
      Object.defineProperty(t, 'muted', { configurable: true, get: () => false })
      t.dispatchEvent(new Event('unmute'))
    })
    await waitStatus(app, ['tracking', 'no-hands'], 30_000)
  })

  test('tab hidden → paused; visible again resumes @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open()
    await waitStatus(app, 'tracking')
    const setHidden = (h: boolean) => page.evaluate((h) => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h })
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') })
      document.dispatchEvent(new Event('visibilitychange'))
    }, h)
    await setHidden(true)
    await waitStatus(app, 'paused', 10_000)
    await setHidden(false)
    await waitStatus(app, ['tracking', 'no-hands'], 15_000)
  })

  test('wasm runtime fetch failure → model-load-failed; retry succeeds @failure', { tag: '@failure' }, async ({ app, page }) => {
    app.errors.allow(/Failed to load resource|ERR_FAILED|wasm|Failed to fetch/i, 'console')
    app.errors.allow(/.*/, 'pageerror')
    await page.route('**/vision_wasm_*', (r) => r.abort())
    await app.open()
    await waitStatus(app, 'error', 60_000)
    expect((await app.state()).tracker.error?.code).toBe('model-load-failed')
    await page.unroute('**/vision_wasm_*')
    await page.getByTestId(TID.trackerRetry).click()
    await waitStatus(app, ['tracking', 'no-hands'])
  })

  test('camera tab lists the capture device(s) and switching does not break tracking @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open()
    await waitStatus(app, 'tracking')
    await page.keyboard.press('ControlOrMeta+,')
    await page.getByTestId('settings-tab-camera').click()
    await page.getByTestId('setting-device').click()
    const opts = page.getByRole('option')
    expect(await opts.count()).toBeGreaterThan(0)
    await opts.first().click()
    await page.keyboard.press('Escape')
    await waitStatus(app, ['tracking', 'no-hands'], 30_000)
  })

  test('perf HUD shows live tracking numbers with the camera @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open()
    await waitStatus(app, 'tracking')
    await page.keyboard.press('`')
    await expect(page.getByTestId('perf-hud')).toBeVisible()
    for (const k of ['tracking', 'inference', 'latency']) await expect.poll(async () => (await page.getByTestId(`hud-${k}`).innerText()).trim(), { timeout: 8000, message: k }).toMatch(/\d/)
  })

  test('camera consent: C asks, Cancel keeps the camera off, accept is remembered @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open({ query: 'e2e=1&source=synthetic' })
    await page.keyboard.press('c')
    await expect(page.getByTestId(TID.consent)).toBeVisible()
    await page.getByTestId(TID.consentCancel).click()
    await expect(page.getByTestId(TID.consent)).toBeHidden()
    expect((await app.state()).tracker.cameraOn).toBe(false)
    await page.keyboard.press('c')
    await page.getByTestId(TID.consentAccept).click()
    await expect.poll(async () => (await app.state()).tracker.cameraOn, { timeout: 30_000 }).toBe(true)
    expect((await app.state()).tracker.source).toBe('synthetic')
    await waitStatus(app, ['tracking', 'no-hands', 'paused'], 60_000)
    await page.getByTestId(TID.camera).click(); await expect.poll(async () => (await app.state()).tracker.cameraOn).toBe(false)
    await page.getByTestId(TID.camera).click() // consent was remembered: no dialog
    await expect(page.getByTestId(TID.consent)).toHaveCount(0)
  })
})
