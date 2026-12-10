import { resolve } from 'node:path'
import { test, expect } from '../lib/fixtures'

const OUT = resolve(__dirname, '../screenshots')

test('camera preview with skeleton (real fake-webcam hand)', async ({ app, page }) => {
  await app.open({ clear: false })
  await expect.poll(async () => (await app.state()).tracker.status, { timeout: 120_000 }).toBe('tracking')
  await page.getByTestId('camera-preview').waitFor(); await page.waitForTimeout(1500)
  await page.screenshot({ path: `${OUT}/16-camera-preview-skeleton.png` })
})

test('tracker error state (permission denied)', async ({ app, page }) => {
  await page.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError')) })
  await app.open({ clear: false })
  await expect.poll(async () => (await app.state()).tracker.status, { timeout: 30_000 }).toBe('error')
  await page.getByTestId('tracker-status').click().catch(() => undefined)
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${OUT}/17-tracker-error-permission-denied.png` })
})
