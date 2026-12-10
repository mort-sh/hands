import { test, expect } from '../lib/fixtures'
import { addAt } from '../lib/scene'
import { TID, TOAST } from '../lib/testids'
import type { App } from '../lib/fixtures'
import type { TrackerStatus } from '../lib/types'

const SOFTWARE_GL = !!process.env.CI
const waitStatus = async (app: App, want: TrackerStatus | TrackerStatus[], timeout = 120_000) => {
  const w = Array.isArray(want) ? want : [want]
  await expect.poll(async () => w.includes((await app.state()).tracker.status), { timeout, intervals: [250, 500, 1000], message: `status ∈ ${w.join('|')}` }).toBe(true)
}
const perf = (app: App) => app.page.evaluate(() => window.__hands.getPerf!())

test.describe('camera toggling and error state (final contract)', () => {
  test.slow()

  test('camera off/on ×10 never leaves a stale hand or a stuck gesture @hand', { tag: '@hand' }, async ({ app, page }) => {
    test.setTimeout(240_000)
    await app.open()
    await waitStatus(app, 'tracking')
    const btn = page.getByTestId(TID.camera)
    for (let i = 0; i < 10; i++) {
      await expect.poll(async () => (await app.state()).hands.length, { timeout: 20_000, message: `cycle ${i}: hand visible before turning off` }).toBeGreaterThanOrEqual(1)
      await btn.click()
      const off = await app.state() // immediately: §10.7
      expect(off.hands, `cycle ${i}: hands right after off`).toEqual([])
      expect(off.gestureMode, `cycle ${i}: mode right after off`).toBe('idle')
      expect(off.tracker.cameraOn).toBe(false)
      await page.waitForTimeout(i % 2 ? 80 : 600) // short and long gaps: late results from the old session must not resurrect the hand
      expect((await app.state()).hands, `cycle ${i}: still no hand`).toEqual([])
      await btn.click()
      if (await page.getByTestId(TID.consent).isVisible().catch(() => false)) await page.getByTestId(TID.consentAccept).click()
      await waitStatus(app, ['tracking', 'no-hands'], 30_000)
    }
    await expect.poll(async () => (await app.state()).hands.length, { timeout: 20_000 }).toBeGreaterThanOrEqual(1)
  })

  test('a toggle in the middle of a pinch gesture commits it and leaves no mode behind @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open(); await waitStatus(app, 'tracking')
    await page.evaluate(() => window.__hands.setInputSource('synthetic'))
    await app.exactCursor()
    const id = await addAt(app, 'red', { x: 400, y: 300 })
    await app.hands.pinchDrag({ x: 400, y: 300 }, { x: 460, y: 300 }, { ms: 200, release: false })
    expect((await app.state()).gestureMode).toBe('move')
    await page.getByTestId(TID.camera).click() // turns the camera off while a synthetic gesture is running
    await app.hands.dropHand(undefined, 2); await app.hands.noHands(300)
    expect((await app.state()).gestureMode).toBe('idle')
    expect((await app.state()).items.find((i) => i.id === id)!.x).toBeCloseTo(460, 0)
  })

  test('error state: one tracker-retry, no camera preview, getLastError(tracker), no toast @failure', { tag: '@failure' }, async ({ app, page }) => {
    await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError')) })
    await app.open()
    await waitStatus(app, 'error', 30_000)
    await expect(page.getByTestId(TID.trackerRetry)).toHaveCount(1)
    await expect(page.getByTestId(TID.cameraPreview)).toHaveCount(0)
    const s = await app.state()
    expect(await page.evaluate(() => window.__hands.getLastError())).toMatchObject({ source: 'tracker', message: s.tracker.error!.message })
    expect(await page.locator(TOAST).count(), 'no toast for tracker errors').toBe(0)
    await page.getByTestId(TID.trackerStatus).click() // popover: message + "Turn camera off", no second Retry
    await expect(page.getByTestId(TID.trackerRetry)).toHaveCount(1)
    await expect(page.getByText(/Turn camera off/i)).toBeVisible()
  })

  test('preview reads "Starting camera…" then "Loading hand model…" before the first frames @hand', { tag: '@hand' }, async ({ app, page }) => {
    await page.addInitScript(() => { const md = navigator.mediaDevices; const real = md.getUserMedia.bind(md); md.getUserMedia = async (c) => { await new Promise((r) => setTimeout(r, 1500)); return real(c) } })
    await page.route('**/hand_landmarker.task', async (route) => { await new Promise((r) => setTimeout(r, 5000)); await route.continue() })
    await app.open({ clear: false })
    const prev = page.getByTestId(TID.cameraPreview)
    await expect(prev).toContainText(/Starting camera/i, { timeout: 5000 })
    await expect(prev).toContainText(/Loading hand model/i, { timeout: 10_000 })
    await waitStatus(app, 'tracking')
    await expect(prev).not.toContainText(/Loading hand model|Starting camera/i)
  })

  test('status pill with a real camera: label + detection fps @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open(); await waitStatus(app, 'tracking')
    await expect(page.getByTestId(TID.trackerStatus)).toContainText(/Tracking/)
    await expect(page.getByTestId(TID.trackerStatus)).toContainText(/\d+\s*fps/)
    await expect(page.getByTestId(TID.trackerStatus)).not.toContainText(/Synthetic/)
  })
})

test.describe('frame smoothing (upsample)', () => {
  test.slow()

  test('default is OFF: tuning.upsample false, getPerf().smoothing inactive for the setting, HUD says Off @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open(); await waitStatus(app, 'tracking')
    expect((await page.evaluate(() => window.__hands.getTuning())).upsample).toBe(false)
    await page.keyboard.press('`'); await expect(page.getByTestId('perf-hud')).toBeVisible()
    await page.waitForTimeout(2000)
    const p = await perf(app)
    expect(p.smoothing.active).toBe(false); expect(p.smoothing.reason).toMatch(/setting/i)
    await expect.poll(async () => page.getByTestId('hud-smoothing').innerText(), { timeout: 5000 }).toMatch(/Off/)
    expect(await page.evaluate(() => localStorage.getItem('hands.upsampleChosen'))).toBeNull()
  })

  test('turning smoothing ON: active on 60 Hz / 30 fps (not in software GL), HUD On, choice persists @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open(); await waitStatus(app, 'tracking')
    await page.keyboard.press('`'); await expect(page.getByTestId('perf-hud')).toBeVisible()
    await page.keyboard.press('ControlOrMeta+,'); await page.getByTestId('settings-tab-tracking').click()
    await page.getByTestId('setting-upsample').click()
    expect((await page.evaluate(() => window.__hands.getTuning())).upsample).toBe(true)
    await page.keyboard.press('Escape')
    await page.waitForTimeout(2500)
    const p = await perf(app)
    if (SOFTWARE_GL) { expect(p.smoothing.active).toBe(false); expect(p.smoothing.reason).toMatch(/software/i) }
    else {
      expect(p.smoothing).toMatchObject({ active: true, steps: 2 })
      await expect.poll(async () => page.getByTestId('hud-smoothing').innerText(), { timeout: 5000 }).toMatch(/^On\b.*\+1 frame/i)
    }
    expect(await page.evaluate(() => localStorage.getItem('hands.upsampleChosen'))).not.toBeNull()
    await app.reload({ ready: true })
    expect((await page.evaluate(() => window.__hands.getTuning())).upsample).toBe(true)
    await page.evaluate(() => window.__hands.setTuning({ upsample: false }))
    await waitStatus(app, 'tracking')
    await page.waitForTimeout(1500)
    expect((await perf(app)).smoothing.active).toBe(false)
  })

  test('no smoothing for synthetic frames: pushFrame is applied exactly as pushed @hand', { tag: '@hand' }, async ({ app, page }) => {
    await app.open({ query: 'e2e=1&source=synthetic' }); await app.exactCursor()
    await app.hands.move({ x: 300, y: 300 }, { ms: 0 }); await app.hands.move({ x: 700, y: 500 }, { ms: 0 })
    const c = (await app.state()).hands[0]!.rawCursor
    expect(c.x).toBeCloseTo(700, 3); expect(c.y).toBeCloseTo(500, 3)
    await expect(page.getByTestId('perf-hud')).toHaveCount(0)
  })
})
