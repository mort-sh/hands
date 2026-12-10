import { test, expect } from '../lib/fixtures'
import { IMAGES } from '../lib/assets'
import { addAt, dataUrl, seedThree } from '../lib/scene'
import { TID } from '../lib/testids'


// ---------------- engine-independent (synthetic) ----------------
test.describe('storage and memory resilience', () => {
  test('quota-exceeded write: reported, board keeps working in memory', async ({ app, page }) => {
    await app.open()
    await page.evaluate(() => {
      const fail = () => { throw new DOMException('quota', 'QuotaExceededError') }
      IDBObjectStore.prototype.put = fail; IDBObjectStore.prototype.add = fail
    })
    await addAt(app, 'red', { x: 400, y: 300 }).catch(() => undefined)
    await page.evaluate(() => window.__hands.flushPersistence()).catch(() => undefined)
    await expect.poll(() => page.evaluate(() => window.__hands.getLastError()?.source), { timeout: 8000 }).toMatch(/persistence|runtime/)
    await expect(page.getByTestId(TID.storageWarning)).toBeVisible()
    await expect(page.getByTestId(TID.errorFallback)).toHaveCount(0)
    const id = await addAt(app, 'green', { x: 600, y: 300 }).catch(() => null)
    expect((await app.state()).items.length).toBeGreaterThan(0)
    void id
  })

  test('full-resolution bitmaps are evicted under a tiny budget and re-decoded on demand', async ({ app, page }) => {
    test.setTimeout(120_000)
    await app.open()
    const id = await app.addImage(dataUrl(IMAGES.huge), { x: 0, y: 0, width: 6000 })
    await page.evaluate(() => window.__hands.setCamera({ x: -640, y: -400, zoom: 1 })) // 100 %: full-res detail is needed
    await expect.poll(() => page.evaluate(() => window.__hands.getImageMemory().detailBytes), { timeout: 20_000 }).toBeGreaterThan(10_000_000)
    await page.waitForTimeout(1700) // detail levels are only evictable once unused for ≥ 1.5 s
    await page.evaluate(() => window.__hands.setImageMemoryBudget(1))
    await expect.poll(() => page.evaluate(() => window.__hands.getImageMemory().evictions), { timeout: 10_000 }).toBeGreaterThan(0)
    const m = await page.evaluate(() => window.__hands.getImageMemory())
    expect(m.budget).toBe(1024 * 1024); expect(m.detailBytes).toBe(0)
    expect((await app.state()).items.find((i) => i.id === id)!.loaded, 'low-res levels stay resident').toBe(true)
    await page.evaluate(() => { window.__hands.setImageMemoryBudget(512); window.__hands.setCamera({ x: -641, y: -400, zoom: 1 }) })
    await expect.poll(() => page.evaluate(() => window.__hands.getImageMemory().reloads), { timeout: 15_000 }).toBeGreaterThan(0)
    expect((await page.evaluate(() => window.__hands.getImageMemory())).detailBytes).toBeGreaterThan(10_000_000)
  })

  test('over-budget detail that was in use is evicted once it becomes idle (no further trigger needed)', async ({ app, page }) => {
    await app.open()
    await app.addImage(dataUrl(IMAGES.huge), { x: 0, y: 0, width: 6000 })
    await page.evaluate(() => window.__hands.setCamera({ x: -640, y: -400, zoom: 1 }))
    await expect.poll(() => page.evaluate(() => window.__hands.getImageMemory().detailBytes), { timeout: 20_000 }).toBeGreaterThan(10_000_000)
    await page.evaluate(() => window.__hands.setImageMemoryBudget(1)) // detail is fresh: not evictable yet
    await page.waitForTimeout(5000) // ≥ 1.5 s idle, no input, no new images
    expect((await page.evaluate(() => window.__hands.getImageMemory())).evictions).toBeGreaterThan(0)
  })

  test('the error boundary fallback is not exposed by the contract (no trigger) — app never shows it in normal use', async ({ app, page }) => {
    await app.open(); await seedThree(app)
    await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.press('Delete'); await page.keyboard.press('ControlOrMeta+z')
    await expect(page.getByTestId(TID.errorFallback)).toHaveCount(0)
  })
})

