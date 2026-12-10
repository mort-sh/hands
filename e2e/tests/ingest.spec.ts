import { test, expect } from '../lib/fixtures'
import { IMAGES, IMAGE_SIZES } from '../lib/assets'
import { chooseFiles, dropFiles, dropUrl, pasteClipboard, routeTestImages, setFileInput } from '../lib/input'
import { TID, TOAST } from '../lib/testids'
import { dataUrl, dist, screenCentre, undoAll } from '../lib/scene'
import type { App } from '../lib/fixtures'
import type { ItemState } from '../lib/types'

const items = async (app: App) => (await app.state()).items
const itemCount = async (app: App) => (await items(app)).length
const allLoaded = async (app: App) => (await items(app)).every((i) => i.loaded)
const lastError = (app: App) => app.page.evaluate(() => window.__hands.getLastError())

/** TEST_API §8 failures: a sonner toast AND getLastError() = { source: 'image' }; nothing added for that file. */
async function expectImageFailureSurfaced(app: App) {
  await expect(app.page.locator(TOAST).first()).toBeVisible()
  expect((await lastError(app))?.source).toBe('image')
}

/** screen-space union box of items */
const union = (xs: ItemState[]) => {
  const x0 = Math.min(...xs.map((i) => i.screenAabb.x)), y0 = Math.min(...xs.map((i) => i.screenAabb.y))
  const x1 = Math.max(...xs.map((i) => i.screenAabb.x + i.screenAabb.width)), y1 = Math.max(...xs.map((i) => i.screenAabb.y + i.screenAabb.height))
  return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 }
}
const overlaps = (a: ItemState, b: ItemState, gap = 0) =>
  a.screenAabb.x < b.screenAabb.x + b.screenAabb.width + gap && b.screenAabb.x < a.screenAabb.x + a.screenAabb.width + gap &&
  a.screenAabb.y < b.screenAabb.y + b.screenAabb.height + gap && b.screenAabb.y < a.screenAabb.y + a.screenAabb.height + gap

test.describe('image ingest', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  test('drop a single PNG: lands centred on the drop point, natural geometry, capped display size, one undo step', async ({ app }) => {
    await dropFiles(app.page, [IMAGES.red], { x: 500, y: 250 })
    await expect.poll(() => itemCount(app)).toBe(1)
    await expect.poll(() => allLoaded(app)).toBe(true)
    const [it] = await items(app)
    expect(it!.kind).toBe('image')
    expect([it!.width, it!.height]).toEqual([IMAGE_SIZES.red!.w, IMAGE_SIZES.red!.h])
    expect(dist(screenCentre(it!), { x: 500, y: 250 }), 'item centred on drop point').toBeLessThan(2)
    const v = app.viewport()
    const cap = Math.max(120, 0.45 * Math.min(v.width, v.height))
    expect(Math.max(it!.screenAabb.width, it!.screenAabb.height)).toBeLessThanOrEqual(cap + 1)
    await expect(app.page.getByTestId(TID.emptyState)).toBeHidden()
    expect(await undoAll(app)).toBe(1)
    expect(await itemCount(app)).toBe(0)
  })

  test('initial display size is the natural size capped to 45% of the smaller viewport dimension', async ({ app }) => {
    await dropFiles(app.page, [IMAGES.wide], { x: 640, y: 200 }) // 1200x200 natural
    await expect.poll(() => itemCount(app)).toBe(1)
    const [it] = await items(app)
    const cap = 0.45 * Math.min(...Object.values(app.viewport()))
    expect(it!.width).toBe(1200)
    expect(Math.max(it!.screenAabb.width, it!.screenAabb.height)).toBeCloseTo(cap, 0)
    expect(it!.screenAabb.width / it!.screenAabb.height).toBeCloseTo(6, 3) // aspect preserved
  })

  test('dropping onto an existing item shifts the new one so nothing overlaps', async ({ app }) => {
    await dropFiles(app.page, [IMAGES.red], { x: 500, y: 300 })
    await expect.poll(() => itemCount(app)).toBe(1)
    const [first] = await items(app)
    await dropFiles(app.page, [IMAGES.green], screenCentre(first!))
    await expect.poll(() => itemCount(app)).toBe(2)
    const [a, b] = await items(app)
    expect(overlaps(a!, b!), 'items must not overlap').toBe(false)
  })

  test('drop several files: one packed block centred on the drop point, 16 px gaps, one undo step', async ({ app }) => {
    await dropFiles(app.page, [IMAGES.red, IMAGES.yellow, IMAGES.purple], { x: 640, y: 300 })
    await expect.poll(() => itemCount(app)).toBe(3)
    await expect.poll(() => allLoaded(app)).toBe(true)
    const its = await items(app)
    expect(new Set(its.map((i) => i.id)).size).toBe(3)
    expect(its.map((i) => `${i.width}x${i.height}`).sort()).toEqual([IMAGE_SIZES.red, IMAGE_SIZES.yellow, IMAGE_SIZES.purple].map((n) => `${n!.w}x${n!.h}`).sort())
    for (let i = 0; i < its.length; i++) for (let j = i + 1; j < its.length; j++) {
      expect(overlaps(its[i]!, its[j]!, 15.5), `gap between item ${i} and ${j} (shelf layout keeps 16 px)`).toBe(false)
    }
    const u = union(its)
    expect(dist({ x: u.cx, y: u.cy }, { x: 640, y: 300 }), 'packed block centred on the drop point').toBeLessThan(3)
    expect(await undoAll(app), 'one add action = one undo step whatever the file count').toBe(1)
    expect(await itemCount(app)).toBe(0)
  })

  test('gif, bmp, jpeg, webp and png are accepted', async ({ app }) => {
    await dropFiles(app.page, [IMAGES.gif, IMAGES.bmp, IMAGES.yellow, IMAGES.purple, IMAGES.blue], { x: 640, y: 300 })
    await expect.poll(() => itemCount(app)).toBe(5)
    await expect.poll(() => allLoaded(app)).toBe(true)
  })

  test('files with an empty MIME type are sniffed by extension; unknown extensions are rejected', async ({ app }) => {
    await dropFiles(app.page, [IMAGES.red], { x: 400, y: 250 }, { type: '' })
    await expect.poll(() => itemCount(app)).toBe(1)
    await dropFiles(app.page, [IMAGES.notAnImage], { x: 800, y: 250 }, { type: '' })
    await expectImageFailureSurfaced(app)
    expect(await itemCount(app)).toBe(1)
  })

  test('drop is handled anywhere on the page, including over the toolbar', async ({ app }) => {
    const tb = (await app.page.getByTestId(TID.toolbar).boundingBox())!
    await dropFiles(app.page, [IMAGES.red], { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 })
    await expect.poll(() => itemCount(app)).toBe(1)
  })

  test('file picker via the add menu', async ({ app }) => {
    await chooseFiles(app.page, [IMAGES.blue, IMAGES.wide])
    await expect.poll(() => itemCount(app)).toBe(2)
    await expect.poll(() => allLoaded(app)).toBe(true)
  })

  test('hidden file input with no pointer on the canvas places the item at the viewport centre', async ({ app }) => {
    await setFileInput(app.page, [IMAGES.purple])
    await expect.poll(() => itemCount(app)).toBe(1)
    const [it] = await items(app)
    const v = app.viewport()
    expect(dist(screenCentre(it!), { x: v.width / 2, y: v.height / 2 })).toBeLessThan(2)
  })

  test('empty-state "add files" button opens a file chooser', async ({ app }) => {
    const [chooser] = await Promise.all([app.page.waitForEvent('filechooser'), app.page.getByTestId(TID.emptyAddFiles).click()])
    await chooser.setFiles([IMAGES.red])
    await expect.poll(() => itemCount(app)).toBe(1)
  })

  test('paste an image: placed at the last pointer position over the canvas', async ({ app }) => {
    await app.page.mouse.move(250, 260)
    await pasteClipboard(app.page, { image: IMAGES.green })
    await expect.poll(() => itemCount(app)).toBe(1)
    await expect.poll(() => allLoaded(app)).toBe(true)
    const [it] = await items(app)
    expect(dist(screenCentre(it!), { x: 250, y: 260 })).toBeLessThan(2)
  })

  test('paste an image URL as text, and an <img src> from html', async ({ app }) => {
    const url = await routeTestImages(app.page)
    await app.page.mouse.move(300, 250)
    await pasteClipboard(app.page, { text: url('yellow.jpg') })
    await expect.poll(() => itemCount(app)).toBe(1)
    await pasteClipboard(app.page, { text: 'copied from a web page', html: `<meta charset="utf-8"><img src="${url('red.png')}">` })
    await expect.poll(() => itemCount(app)).toBe(2)
    await expect.poll(() => allLoaded(app)).toBe(true)
  })

  test('paste of non-image text adds nothing', async ({ app }) => {
    await pasteClipboard(app.page, { text: 'just some words, not a url' })
    await app.settle()
    expect(await itemCount(app)).toBe(0)
  })

  test('paste is ignored while an input is focused', async ({ app }) => {
    await app.page.getByTestId(TID.add).click()
    await app.page.getByTestId(TID.addUrl).click()
    await app.page.getByTestId(TID.urlInput).focus()
    await pasteClipboard(app.page, { image: IMAGES.red })
    await app.page.waitForTimeout(400)
    expect(await itemCount(app)).toBe(0)
  })

  test('add by URL dialog', async ({ app }) => {
    const url = await routeTestImages(app.page)
    await app.page.getByTestId(TID.add).click()
    await app.page.getByTestId(TID.addUrl).click()
    await expect(app.page.getByTestId(TID.urlDialog)).toBeVisible()
    await app.page.getByTestId(TID.urlInput).fill(url('purple.webp'))
    await app.page.getByTestId(TID.urlSubmit).click()
    await expect.poll(() => itemCount(app)).toBe(1)
    await expect(app.page.getByTestId(TID.urlDialog)).toBeHidden()
  })

  test('add by URL: HTTP error → toast + getLastError(image), nothing added', async ({ app }) => {
    app.errors.allow(/Failed to load resource: .*404/, 'console') // Chrome itself logs the failed request
    await app.page.route('https://broken.test/**', (r) => r.fulfill({ status: 404, body: 'nope' }))
    await app.page.getByTestId(TID.add).click()
    await app.page.getByTestId(TID.addUrl).click()
    await app.page.getByTestId(TID.urlInput).fill('https://broken.test/x.png')
    await app.page.getByTestId(TID.urlSubmit).click()
    await expectImageFailureSurfaced(app)
    expect(await itemCount(app)).toBe(0)
  })

  test('add by URL: CORS-blocked image → toast + getLastError(image), nothing added', async ({ app }) => {
    // page.route() fulfilments bypass CORS enforcement, so serve the image from a REAL second origin without ACAO headers
    const { createServer } = await import('node:http')
    const bytes = (await import('node:fs')).readFileSync(IMAGES.red)
    const srv = createServer((_req, res) => { res.writeHead(200, { 'content-type': 'image/png' }); res.end(bytes) })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const port = (srv.address() as import('node:net').AddressInfo).port
    try {
      app.errors.allow(/CORS|Cross-Origin|Access-Control|Failed to load resource|NetworkError|ERR_FAILED/i, 'console') // each engine words the blocked request differently
      app.errors.allow(/access control checks/i, 'pageerror') // WebKit raises a pageerror even for a fetch() that the page catches (reproduced with a plain try/catch fetch)
      await app.page.getByTestId(TID.add).click()
      await app.page.getByTestId(TID.addUrl).click()
      await app.page.getByTestId(TID.urlInput).fill(`http://127.0.0.1:${port}/red.png`)
      await app.page.getByTestId(TID.urlSubmit).click()
      await expectImageFailureSurfaced(app)
      expect(await itemCount(app)).toBe(0)
    } finally { srv.close() }
  })

  test('drop an image URL (uri-list, <img> html, plain text)', async ({ app }) => {
    const url = await routeTestImages(app.page)
    await dropUrl(app.page, url('red.png'), { x: 300, y: 250 }, 'uri-list')
    await expect.poll(() => itemCount(app)).toBe(1)
    await dropUrl(app.page, url('green.png'), { x: 800, y: 250 }, 'html')
    await expect.poll(() => itemCount(app)).toBe(2)
    await dropUrl(app.page, url('blue.png'), { x: 300, y: 600 }, 'plain')
    await expect.poll(() => itemCount(app)).toBe(3)
  })

  test('sample images are generated locally (no network) and added as one undo step', async ({ app }) => {
    const external: string[] = []
    app.page.on('request', (r) => { const u = new URL(r.url()); if (!['localhost', '127.0.0.1'].includes(u.hostname) && u.protocol.startsWith('http')) external.push(r.url()) })
    await app.page.getByTestId(TID.sampleImages).click()
    await expect.poll(() => itemCount(app)).toBeGreaterThan(1)
    await expect.poll(() => allLoaded(app)).toBe(true)
    expect(external).toEqual([])
    expect(await undoAll(app)).toBe(1)
    expect(await itemCount(app)).toBe(0)
  })

  test('huge 6000px image: natural geometry, capped display, app stays responsive', async ({ app }) => {
    test.setTimeout(120_000)
    await dropFiles(app.page, [IMAGES.huge], { x: 600, y: 300 })
    await expect.poll(() => itemCount(app), { timeout: 60_000 }).toBe(1)
    await expect.poll(() => allLoaded(app), { timeout: 60_000 }).toBe(true)
    const [it] = await items(app)
    expect([it!.width, it!.height]).toEqual([IMAGE_SIZES.huge!.w, IMAGE_SIZES.huge!.h])
    const v = app.viewport()
    expect(Math.max(it!.screenAabb.width, it!.screenAabb.height)).toBeLessThanOrEqual(0.45 * Math.min(v.width, v.height) + 1)
    await app.page.evaluate(() => window.__hands.setCamera({ x: 2000, y: 1000, zoom: 0.5 }))
    const id = await app.addImage(dataUrl(IMAGES.red), { x: 2500, y: 1200, width: 320 })
    expect((await app.state()).items.some((i) => i.id === id)).toBe(true)
    await app.page.mouse.move(640, 400)
    await app.page.mouse.wheel(0, -200)
    const z = (await app.state()).camera.zoom
    expect(Number.isFinite(z) && z > 0).toBe(true)
    await app.page.evaluate(() => window.__hands.flushPersistence())
    await app.reload()
    await expect.poll(async () => (await app.state()).items.every((i) => i.loaded), { timeout: 60_000 }).toBe(true)
  })

  test('corrupt PNG → toast + getLastError(image), no item, app keeps working', async ({ app }) => {
    await dropFiles(app.page, [IMAGES.corrupt], { x: 500, y: 250 })
    await expectImageFailureSurfaced(app)
    expect(await itemCount(app)).toBe(0)
    await expect(app.page.getByTestId(TID.errorFallback)).toHaveCount(0)
    await dropFiles(app.page, [IMAGES.red], { x: 500, y: 250 })
    await expect.poll(() => itemCount(app)).toBe(1)
  })

  test('non-image, empty and zero-byte files are rejected, each with a toast naming the file', async ({ app }) => {
    for (const f of [IMAGES.notAnImage, IMAGES.emptyFile]) {
      const name = f.split('/').pop()!
      await dropFiles(app.page, [f], { x: 500, y: 250 })
      await expect(app.page.locator(TOAST).filter({ hasText: name }), `toast for ${name}`).toBeVisible()
      expect((await lastError(app))?.source).toBe('image')
    }
    expect(await itemCount(app)).toBe(0)
    await expect(app.page.getByTestId(TID.errorFallback)).toHaveCount(0)
  })

  test('mixed drop: valid images are added together, the corrupt one is reported; one undo step', async ({ app }) => {
    await dropFiles(app.page, [IMAGES.red, IMAGES.corrupt, IMAGES.green], { x: 600, y: 300 })
    await expect.poll(() => itemCount(app)).toBe(2)
    await expectImageFailureSurfaced(app)
    expect(await undoAll(app)).toBe(1)
    expect(await itemCount(app)).toBe(0)
  })

  test('SVG is accepted with its declared size as geometry', async ({ app }) => {
    await dropFiles(app.page, [IMAGES.svg], { x: 600, y: 300 })
    await expect.poll(() => itemCount(app)).toBe(1)
    await expect.poll(() => allLoaded(app)).toBe(true)
    const [it] = await items(app)
    expect([it!.width, it!.height]).toEqual([10, 10]) // fake.svg declares width/height 10
  })

  test('addImage() rejects on an undecodable source and records an image error', async ({ app }) => {
    const msg = await app.page.evaluate(async () => {
      try { await window.__hands.addImage('data:image/png;base64,AAAA'); return null } catch (e) { return String((e as Error).message ?? e) }
    })
    expect(msg).not.toBeNull()
    expect(await itemCount(app)).toBe(0)
    expect((await lastError(app))?.source).toBe('image')
  })

  test('50 rapid drops do not lose or duplicate items', async ({ app }) => {
    test.setTimeout(120_000)
    for (let i = 0; i < 50; i++) await dropFiles(app.page, [i % 2 ? IMAGES.red : IMAGES.green], { x: 100 + (i % 10) * 90, y: 100 + Math.floor(i / 10) * 90 })
    await expect.poll(() => itemCount(app), { timeout: 30_000 }).toBe(50)
    expect(new Set((await items(app)).map((i) => i.id)).size).toBe(50)
  })
})
