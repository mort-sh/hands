import { test, expect } from '../lib/fixtures'
import { TID, TOAST } from '../lib/testids'
import { addAt, layoutOf, seedThree } from '../lib/scene'
import { getState } from '../lib/state'

test.describe('boot & empty state', () => {
  test('boots to an empty board with no console errors', async ({ app, page }) => {
    await app.open()
    await expect(page.getByTestId(TID.appRoot)).toHaveAttribute('data-ready', 'true')
    await expect(page.getByTestId(TID.canvas)).toBeVisible()
    await expect(page.getByTestId(TID.toolbar)).toBeVisible()
    await expect(page.getByTestId(TID.emptyState)).toBeVisible()
    await expect(page.getByTestId(TID.undo)).toBeDisabled()
    await expect(page.getByTestId(TID.redo)).toBeDisabled()

    const s = await app.state()
    expect(s.items).toEqual([])
    expect(s.selection).toEqual([])
    expect(s.tracker.source).toBe('synthetic')
    expect(s.tracker.status).not.toBe('error')
    expect(s.tracker.cameraOn).toBe(false)
    expect(s.hands).toEqual([])
    expect(s.paused).toBe(false)
    expect(s.history.canUndo).toBe(false)
    expect(await page.evaluate(() => window.__hands.getLastError())).toBeNull()
  })

  test('synthetic source never asks for the camera', async ({ app, page, appQuery }) => {
    test.skip(!appQuery.includes('source=synthetic'), 'synthetic projects only')
    await page.addInitScript(() => {
      const md = navigator.mediaDevices
      if (!md) return
      const orig = md.getUserMedia?.bind(md)
      ;(window as unknown as { __gumCalls: number }).__gumCalls = 0
      md.getUserMedia = (...a: Parameters<typeof md.getUserMedia>) => {
        ;(window as unknown as { __gumCalls: number }).__gumCalls++
        return orig ? orig(...a) : Promise.reject(new Error('no gum'))
      }
    })
    await app.open()
    await app.hands.move({ x: 300, y: 300 }, { ms: 100 })
    expect(await page.evaluate(() => (window as unknown as { __gumCalls: number }).__gumCalls)).toBe(0)
  })

  test('canvas fills the viewport and tracks resizes', async ({ app, page }) => {
    await app.open()
    const box = async () => (await page.getByTestId(TID.canvas).boundingBox())!
    expect(await box()).toMatchObject({ x: 0, y: 0, width: 1280, height: 800 })
    await page.setViewportSize({ width: 1024, height: 640 })
    await expect.poll(async () => (await app.state()).viewport).toEqual({ width: 1024, height: 640 })
    expect(await box()).toMatchObject({ x: 0, y: 0, width: 1024, height: 640 })
  })

  test('fresh board camera puts the world origin at the viewport centre', async ({ app, page }) => {
    await app.open({ clear: false })
    const s = await app.state()
    expect(s.camera).toEqual({ x: -s.viewport.width / 2, y: -s.viewport.height / 2, zoom: 1 })
    const o = await page.evaluate(() => window.__hands.worldToScreen({ x: 0, y: 0 }))
    expect(o).toEqual({ x: s.viewport.width / 2, y: s.viewport.height / 2 })
  })

  test('resizing the viewport keeps the world point at the viewport centre fixed', async ({ app, page }) => {
    await app.open()
    await page.evaluate(() => window.__hands.setCamera({ x: 100, y: 50, zoom: 2 }))
    const centre = await page.evaluate(() => window.__hands.screenToWorld({ x: innerWidth / 2, y: innerHeight / 2 }))
    await page.setViewportSize({ width: 1024, height: 640 })
    await expect.poll(async () => (await app.state()).viewport.width).toBe(1024)
    const after = await app.state()
    // x/y change by half the size delta ÷ zoom (TEST_API §2)
    expect(after.camera.x).toBeCloseTo(100 + (1280 - 1024) / 2 / 2, 6)
    expect(after.camera.y).toBeCloseTo(50 + (800 - 640) / 2 / 2, 6)
    const c2 = await page.evaluate(() => window.__hands.screenToWorld({ x: innerWidth / 2, y: innerHeight / 2 }))
    expect(c2.x).toBeCloseTo(centre.x, 6)
    expect(c2.y).toBeCloseTo(centre.y, 6)
  })

  test('empty state hides when an item exists and returns after clearing', async ({ app, page }) => {
    await app.open()
    await addAt(app, 'red', { x: 400, y: 300 })
    await expect(page.getByTestId(TID.emptyState)).toBeHidden()
    await app.clear()
    await expect(page.getByTestId(TID.emptyState)).toBeVisible()
  })

  test('help sheet opens with ? and closes with Escape', async ({ app, page }) => {
    await app.open()
    await page.keyboard.press('?')
    await expect(page.getByTestId(TID.helpSheet)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId(TID.helpSheet)).toBeHidden()
  })
})

test.describe('persistence', () => {
  test.describe('strict: no unhandled rejections from IndexedDB', () => {
    test.use({ persistentContext: false }) // ephemeral WebKit context ≙ Safari private window: blob writes fail, and must be handled
    test('a failed IndexedDB write is reported, never an uncaught page error (WebKit ephemeral: aborted blob transaction)', async ({ app, page }) => {
      await app.open()
      await addAt(app, 'red', { x: 400, y: 300 })
      await page.evaluate(() => window.__hands.flushPersistence()).catch(() => undefined)
      await page.waitForTimeout(800)
      // a failed write may be reported (toast / getLastError) but must be handled, never an unhandled rejection
      expect(app.errors.all.filter((e) => e.kind === 'pageerror').map((e) => e.text)).toEqual([])
      app.errors.consume(/.*/, 'console')
    })
  })

  test('items, z-order and camera survive a reload', async ({ app, page }) => {
    await app.open()
    const { a, b, c } = await seedThree(app)
    // reorder: send `c` to the very back, bring `a` to front, so the stored z-order is not the creation order
    await page.evaluate(([c]) => window.__hands.select([c!]), [c])
    await page.keyboard.press('{') // ⇧[ on a US layout produces key '{'
    await page.evaluate(([a]) => window.__hands.select([a!]), [a])
    await page.keyboard.press('}') // ⇧] on a US layout produces key '}'
    await page.evaluate(() => window.__hands.setCamera({ x: 123, y: -45, zoom: 1.7 }))
    await app.settle()
    const before = await app.state()
    expect(before.items.map((i) => i.id)).toEqual([c, b, a])

    await page.evaluate(() => window.__hands.flushPersistence())
    await app.reload()

    const after = await app.state()
    expect(after.items).toHaveLength(3)
    expect(layoutOf(after.items)).toEqual(layoutOf(before.items))
    expect(after.items.map((i) => i.id)).toEqual([c, b, a])
    // flushPersistence() includes the current camera (TEST_API §9): no debounce wait needed
    expect(after.camera).toEqual({ x: 123, y: -45, zoom: 1.7 })
    await expect.poll(async () => (await app.state()).items.every((i) => i.loaded)).toBe(true)
    expect(after.selection, 'selection is not restored').toEqual([])
    expect(after.history.canUndo, 'undo history is not persisted').toBe(false)
    await expect(page.getByTestId(TID.emptyState)).toBeHidden()
  })

  test('lock, grayscale and flip flags persist', async ({ app, page }) => {
    await app.open()
    const { a } = await seedThree(app)
    await page.evaluate(([a]) => window.__hands.select([a!]), [a])
    await page.keyboard.press('g')
    await page.keyboard.press('h')
    await page.keyboard.press('l') // last: a locked item is not editable by flip/grayscale hotkeys
    await page.evaluate(() => window.__hands.flushPersistence())
    await app.reload()
    const it = (await app.state()).items.find((i) => i.id === a)!
    expect(it.locked).toBe(true)
    expect(it.grayscale).toBe(true)
    expect(it.flipX).toBe(true)
  })

  test('image bytes persist (items decode after reload)', async ({ app }) => {
    await app.open()
    await addAt(app, 'yellow', { x: 400, y: 300 })
    await app.page.evaluate(() => window.__hands.flushPersistence())
    await app.reload()
    await expect.poll(async () => (await app.state()).items.map((i) => i.loaded)).toEqual([true])
  })

  test('a second reload is idempotent', async ({ app }) => {
    await app.open()
    await seedThree(app)
    await app.page.evaluate(() => window.__hands.flushPersistence())
    await app.reload()
    const first = layoutOf((await app.state()).items)
    await app.page.evaluate(() => window.__hands.flushPersistence())
    await app.reload()
    expect(layoutOf((await app.state()).items)).toEqual(first)
  })

  test('?fresh=1 ignores the persisted board; the empty board is then autosaved', async ({ app, page, appQuery }) => {
    await app.open()
    await seedThree(app)
    await page.evaluate(() => window.__hands.flushPersistence())
    await app.open({ clear: false, query: `${appQuery}&fresh=1` })
    expect((await app.state()).items).toEqual([])
    await page.evaluate(() => window.__hands.flushPersistence())
    await app.open({ clear: false }) // normal boot: the empty board replaced the old one
    expect((await app.state()).items).toEqual([])
  })
})


test.describe('corrupt storage recovery', () => {
  type P = import('@playwright/test').Page
  /** Overwrite every record of every object store in the `hands` IndexedDB with junk. */
  const corruptIndexedDb = (mode: 'wrong-shape' | 'strings', only?: string[]) =>
    async (page: P) => {
      await page.evaluate(async ({ mode, only }) => {
        const db: IDBDatabase = await new Promise((res, rej) => { const r = indexedDB.open('hands'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
        const names = Array.from(db.objectStoreNames).filter((n) => !only || only.includes(n))
        for (const name of names) {
          await new Promise<void>((res, rej) => {
            const tx = db.transaction(name, 'readwrite')
            const st = tx.objectStore(name)
            const keysReq = st.getAllKeys()
            keysReq.onsuccess = () => {
              for (const k of keysReq.result) {
                const junk = mode === 'strings' ? 'ÿØÿà-not-json-{{{' : { garbage: true, items: 'nope', camera: [NaN], blob: 42 }
                try {
                  if (st.keyPath) st.put(typeof junk === 'object' ? { ...junk, [st.keyPath as string]: k } : { [st.keyPath as string]: k, v: junk })
                  else st.put(junk, k)
                } catch { /* ignore */ }
              }
            }
            tx.oncomplete = () => res()
            tx.onerror = () => rej(tx.error)
          })
        }
        db.close()
      }, { mode, only })
    }

  /** TEST_API §9: toast + getLastError().source === 'persistence', never error-fallback. */
  async function expectPersistenceProblemSurfaced(app: import('../lib/fixtures').App) {
    await expect.poll(() => app.page.evaluate(() => window.__hands.getLastError()?.source), { message: 'getLastError().source' }).toBe('persistence')
    await expect(app.page.locator(TOAST).first()).toBeVisible()
    await expect(app.page.getByTestId(TID.errorFallback)).toHaveCount(0)
  }

  for (const mode of ['wrong-shape', 'strings'] as const) {
    test(`app recovers from IndexedDB records with ${mode} contents`, async ({ app, page }) => {
      await app.open()
      await seedThree(app)
      await page.evaluate(() => window.__hands.flushPersistence())
      await corruptIndexedDb(mode)(page)
      await app.reload()
      await expect(page.getByTestId(TID.appRoot)).toHaveAttribute('data-ready', 'true')
      await expectPersistenceProblemSurfaced(app)
      const s = await getState(page)
      expect(s.items.every((i) => Number.isFinite(i.x) && Number.isFinite(i.y) && i.width > 0 && i.scale > 0)).toBe(true)
      // and it stays fully usable and persistent
      const id = await addAt(app, 'red', { x: 500, y: 400 })
      expect((await app.state()).items.some((i) => i.id === id)).toBe(true)
      await page.evaluate(() => window.__hands.flushPersistence())
      await app.reload()
      expect((await app.state()).items.some((i) => i.id === id)).toBe(true)
    })
  }

  test('a corrupt board record (other stores intact) → empty board, toast, getLastError(persistence), still usable', async ({ app, page }) => {
    await app.open()
    await seedThree(app)
    await page.evaluate(() => window.__hands.flushPersistence())
    await corruptIndexedDb('wrong-shape', ['boards'])(page)
    await app.reload()
    await expectPersistenceProblemSurfaced(app)
    expect((await app.state()).items).toEqual([])
    const id = await addAt(app, 'red', { x: 500, y: 400 })
    await page.evaluate(() => window.__hands.flushPersistence())
    await app.reload()
    expect((await app.state()).items.map((i) => i.id)).toEqual([id])
  })

  test('invalid items are dropped individually; the valid subset survives', async ({ app, page }) => {
    await app.open()
    const { a, b, c } = await seedThree(app)
    await page.evaluate(() => window.__hands.flushPersistence())
    await page.evaluate(async ([b, c]) => {
      const db: IDBDatabase = await new Promise((res, rej) => { const r = indexedDB.open('hands'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
      await new Promise<void>((res, rej) => {
        const tx = db.transaction('boards', 'readwrite')
        const st = tx.objectStore('boards')
        const req = st.getAll()
        req.onsuccess = () => {
          for (const rec of req.result as Array<{ items: Array<Record<string, unknown>> }>) {
            for (const it of rec.items) {
              if (it.id === b) it.width = -5 // violates width > 0
              if (it.id === c) it.x = 'oops' // not a finite number
            }
            st.put(rec)
          }
        }
        tx.oncomplete = () => res()
        tx.onerror = () => rej(tx.error)
      })
      db.close()
    }, [b, c] as const)
    await app.reload()
    await expectPersistenceProblemSurfaced(app)
    expect((await app.state()).items.map((i) => i.id)).toEqual([a])
    await expect.poll(async () => (await app.state()).items[0]?.loaded).toBe(true)
  })

  test('database deleted underneath a running app → clean empty boot', async ({ app, page }) => {
    await app.open()
    await seedThree(app)
    await page.evaluate(() => window.__hands.flushPersistence())
    // Delete from a same-origin document that has no connection open (a delete issued by the unloading app page is dropped by WebKit).
    await page.route('**/__blank', (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' }))
    await page.goto('/__blank')
    await page.evaluate(() => new Promise<void>((res, rej) => { const r = indexedDB.deleteDatabase('hands'); r.onsuccess = () => res(); r.onerror = () => rej(r.error) }))
    await app.open({ clear: false })
    expect((await app.state()).items).toEqual([])
    await addAt(app, 'green', { x: 300, y: 300 })
    await page.evaluate(() => window.__hands.flushPersistence())
    await app.reload()
    expect((await app.state()).items).toHaveLength(1)
  })

  test('localStorage junk does not break boot', async ({ app, page }) => {
    await app.open()
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) localStorage.setItem(k, '{{{not json'); localStorage.setItem('hands', '\u0000\uFFFF') })
    await app.reload()
    await expect(page.getByTestId(TID.errorFallback)).toHaveCount(0)
    await addAt(app, 'red', { x: 400, y: 300 })
    expect((await app.state()).items).toHaveLength(1)
  })

  test('IndexedDB unavailable → the persistent "not saving" indicator (TEST_API §10.5 storage-warning) is shown', async ({ app, page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true })
    })
    await app.open()
    await expect(page.getByTestId(TID.storageWarning)).toBeVisible()
    expect((await page.evaluate(() => window.__hands.getLastError()))?.source).toBe('persistence')
  })

  test('IndexedDB unavailable → app boots, shows a toast (§9), and keeps working in memory', async ({ app, page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'indexedDB', { value: undefined, configurable: true })
    })
    await app.open()
    await expectPersistenceProblemSurfaced(app)
    await addAt(app, 'red', { x: 400, y: 300 })
    expect((await app.state()).items).toHaveLength(1)
    expect(await getState(page).then((s) => s.camera.zoom)).toBeGreaterThan(0)
  })
})
