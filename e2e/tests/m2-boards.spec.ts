import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import { test, expect } from '../lib/fixtures'
import { addAt, byId, layoutOf, seedThree } from '../lib/scene'
import { IMAGES } from '../lib/assets'
import { dataUrl } from '../lib/scene'
import type { App } from '../lib/fixtures'

const items = async (a: App) => (await a.state()).items
const boards = (a: App) => a.page.evaluate(() => window.__hands.listBoards())
const detail = (i: Awaited<ReturnType<typeof items>>[number]) => ({ x: i.x, y: i.y, width: i.width, height: i.height, scale: i.scale, rotation: i.rotation, flipX: i.flipX, flipY: i.flipY, locked: i.locked, opacity: i.opacity, grayscale: i.grayscale, crop: i.crop ?? null })

test.describe('multiple boards', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  test('create, rename, switch, delete — items, camera and history are isolated per board; persists', async ({ app, page }) => {
    const first = (await app.state()).boardId
    const { a } = await seedThree(app)
    await page.evaluate(() => window.__hands.setCamera({ x: 111, y: 222, zoom: 1.5 }))
    await page.evaluate(() => window.__hands.renameBoard('Alpha'))
    const second = await page.evaluate(() => window.__hands.createBoard('Beta'))
    let s = await app.state()
    expect(s.boardId).toBe(second); expect(s.boardName).toBe('Beta'); expect(s.items).toEqual([])
    expect(s.history.canUndo, 'history is per board').toBe(false)
    await addAt(app, 'yellow', { x: 300, y: 300 })
    await page.evaluate(() => window.__hands.setCamera({ x: -5, y: -6, zoom: 0.5 }))
    const list = await boards(app)
    expect(list.map((b) => [b.name, b.itemCount]).sort()).toEqual([['Alpha', 3], ['Beta', 1]])
    await page.evaluate((id) => window.__hands.switchBoard(id), first)
    s = await app.state()
    expect(s.boardName).toBe('Alpha'); expect(s.items).toHaveLength(3); expect(s.camera).toMatchObject({ x: 111, y: 222, zoom: 1.5 })
    expect(s.history.canUndo, 'switching clears undo history').toBe(false)
    expect(s.items.some((i) => i.id === a)).toBe(true)
    await page.evaluate(() => window.__hands.flushPersistence())
    await app.reload()
    expect((await app.state()).boardId).toBe(first)
    expect((await boards(app)).length).toBe(2)
    await page.evaluate((id) => window.__hands.switchBoard(id), second)
    expect((await app.state()).items).toHaveLength(1)
    expect((await app.state()).camera).toMatchObject({ x: -5, y: -6, zoom: 0.5 })
    await page.evaluate((id) => window.__hands.deleteBoard(id), second)
    expect((await app.state()).boardId).toBe(first)
    expect((await boards(app)).map((b) => b.id)).toEqual([first])
  })

  test('deleting the only board opens a fresh one; UI delete asks for confirmation', async ({ app, page }) => {
    await seedThree(app)
    const id = (await app.state()).boardId
    await page.getByTestId('board-menu').click(); await page.getByTestId('menu-board-delete').click()
    await expect(page.getByTestId('delete-board-dialog')).toBeVisible()
    await page.getByTestId('delete-board-confirm').click()
    await expect.poll(async () => (await app.state()).boardId).not.toBe(id)
    expect((await app.state()).items).toEqual([])
  })

  test('the palette lists other boards and switches to them', async ({ app, page }) => {
    const first = (await app.state()).boardId
    await page.evaluate(() => window.__hands.renameBoard('Home'))
    await page.evaluate(() => window.__hands.createBoard('Elsewhere'))
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByTestId('command-input').fill('Home')
    await page.getByRole('option', { name: /Home/ }).first().click()
    await expect.poll(async () => (await app.state()).boardId).toBe(first)
  })
})

async function exportFile(a: App) { return a.page.evaluate(() => window.__hands.exportBoardFile()) }
const entries = (b64: string) => unzipSync(new Uint8Array(Buffer.from(b64, 'base64')))

test.describe('.hands export / import', () => {
  test('round trip: items, transforms, crop, z-order, flags and image bytes survive', async ({ app, page }) => {
    await app.open()
    const a = await addAt(app, 'red', { x: 260, y: 230 }), b = await addAt(app, 'yellow', { x: 640, y: 230 }, 0.8), c = await app.addImage(dataUrl(IMAGES.purple), { x: 520, y: 520, width: 200 })
    await page.evaluate(([a, b, c]) => { const h = window.__hands; h.select([a!]); h.runAction('flip-h'); h.runAction('opacity-50'); h.setCrop(b!, { x: 20, y: 10, width: 300, height: 200 }); h.select([b!]); h.runAction('lock'); h.select([c!]); h.runAction('grayscale'); h.runAction('front') }, [a, b, c])
    await page.evaluate(() => window.__hands.flushPersistence())
    const orig = await items(app)
    const file = await exportFile(app)
    expect(file.missing).toBe(0); expect(file.size).toBeGreaterThan(1000)
    const names = Object.keys(entries(file.base64))
    expect(names).toContain('board.json'); expect(names.filter((n) => n.startsWith('images/')).length).toBe(3)
    const board = JSON.parse(Buffer.from(entries(file.base64)['board.json']!).toString())
    expect(board).toMatchObject({ format: 'hands-board', version: 1 })

    await app.clear()
    expect(await page.evaluate((f) => window.__hands.importBoardFile(f, 'roundtrip.hands'), file.base64)).toBe(true)
    await expect.poll(async () => (await items(app)).length).toBe(3)
    await expect.poll(async () => (await items(app)).every((i) => i.loaded)).toBe(true)
    const got = await items(app)
    expect(got.map(detail)).toEqual(orig.map(detail)) // z-ascending order preserved
    expect((await app.state()).boardName).toMatch(/roundtrip/i)
    // image bytes: re-export and compare entry hashes
    const again = entries((await exportFile(app)).base64)
    const hash = (u: Uint8Array) => createHash('sha256').update(u).digest('hex')
    const e1 = entries(file.base64)
    const imgs = (e: Record<string, Uint8Array>) => Object.entries(e).filter(([n]) => n.startsWith('images/')).map(([, v]) => hash(v)).sort()
    expect(imgs(again)).toEqual(imgs(e1))
    // the original board is still there
    expect((await boards(app)).length).toBe(2)
  })

  test('import via the hidden input and by dropping a .hands file; a corrupt file is rejected without damage', async ({ app, page }) => {
    await app.open(); await seedThree(app)
    const file = await exportFile(app)
    await page.getByTestId('import-input').setInputFiles({ name: 'viaInput.hands', mimeType: 'application/zip', buffer: Buffer.from(file.base64, 'base64') })
    await expect.poll(async () => (await app.state()).boardName).toMatch(/viaInput/)
    expect((await app.state()).items).toHaveLength(3)
    const before = (await boards(app)).length
    const ok = await page.evaluate(() => window.__hands.importBoardFile(btoa('this is not a zip'), 'bad.hands')).catch(() => false)
    expect(ok).toBe(false)
    expect((await boards(app)).length).toBe(before)
    expect((await app.state()).items).toHaveLength(3)
  })
})

test.describe('PNG export', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  async function downloadPng(app: App, trigger: () => Promise<void>) {
    const [dl] = await Promise.all([app.page.waitForEvent('download'), trigger()])
    const buf = readFileSync(await dl.path())
    return { name: dl.suggestedFilename(), buf }
  }
  const ihdr = (b: Buffer) => ({ sig: b.subarray(0, 8).toString('hex'), w: b.readUInt32BE(16), h: b.readUInt32BE(20) })
  const nonBlank = (a: App, b64: string) => a.page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob())
    const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d')!; g.drawImage(bmp, 0, 0)
    const d = g.getImageData(0, 0, bmp.width, bmp.height).data; const k = [d[0], d[1], d[2], d[3]]
    let diff = 0; for (let i = 0; i < d.length; i += 4 * 7) if (d[i] !== k[0] || d[i + 1] !== k[1] || d[i + 2] !== k[2]) diff++
    return diff
  }, b64)

  for (const [scope, item] of [['view', 'menu-export-png-view'], ['selection', 'menu-export-png-selection'], ['board', 'menu-export-png-board']] as const) {
    test(`${scope}: download fires, valid PNG, sane size, non-blank`, async ({ app, page }) => {
      const ids = await seedThree(app)
      await page.evaluate((id) => window.__hands.select([id]), ids.a)
      const viewport = (await app.state()).viewport
      const r = await page.evaluate((s) => window.__hands.exportPng(s), scope)
      expect(r.type).toBe('image/png'); expect(r.size).toBeGreaterThan(200)
      const { name, buf } = await downloadPng(app, async () => { await page.getByTestId('board-menu').click(); await page.getByTestId('menu-export-png').hover(); await expect(page.getByTestId(item)).toBeVisible(); await page.getByTestId(item).click() })
      const h = ihdr(buf)
      expect(h.sig, 'PNG signature').toBe('89504e470d0a1a0a'); expect(name).toMatch(/\.png$/)
      expect([h.w, h.h]).toEqual([r.width, r.height])
      expect(await nonBlank(app, buf.toString('base64')), 'has image pixels').toBeGreaterThan(20)
      if (scope === 'view') { expect(h.w % viewport.width).toBe(0); expect(h.w / viewport.width).toBe(h.h / viewport.height) } // viewport × integer scale
      if (scope === 'selection') { expect(h.w).toBeGreaterThanOrEqual(300); expect(h.w).toBeLessThanOrEqual(340) } // red is 320×240 natural
      if (scope === 'board') { expect(h.w).toBeGreaterThan(600); expect(h.w).toBeLessThanOrEqual(8192) }
    })
  }

  test('selection export of a cropped item has the cropped size', async ({ app, page }) => {
    const a = await addAt(app, 'red', { x: 400, y: 300 })
    await page.evaluate((id) => { window.__hands.setCrop(id, { x: 0, y: 0, width: 160, height: 120 }); window.__hands.select([id]) }, a)
    const r = await page.evaluate(() => window.__hands.exportPng('selection'))
    expect(r.width).toBeGreaterThanOrEqual(150); expect(r.width).toBeLessThanOrEqual(170); expect(r.width / r.height).toBeCloseTo(160 / 120, 1)
  })
})

test.describe('simulate hand with mouse', () => {
  test('a left-button drag moves an item through the synthetic hand pipeline', async ({ app, page }) => {
    await app.open(); const ids = await seedThree(app)
    await page.evaluate(() => window.__hands.select([]))
    await page.evaluate(() => window.__hands.setSimulateHand(true))
    expect((await app.state()).tracker.source).toBe('synthetic')
    await page.mouse.move(ids.pos.a.x, ids.pos.a.y); await page.waitForTimeout(100)
    expect((await app.state()).hands.length, 'hover creates a simulated hand').toBe(1)
    await page.mouse.down(); await page.waitForTimeout(100)
    expect((await app.state()).hands[0]!.pinching).toBe(true)
    await page.mouse.move(ids.pos.a.x + 100, ids.pos.a.y + 40, { steps: 10 })
    // the cursor filter settles on the raw position within ~150 ms (WebKit: ~100–200 ms); release only once converged, since release freezes the item where it is
    await expect.poll(async () => { const h = (await app.state()).hands[0]!; return Math.max(Math.hypot(h.cursor.x - h.rawCursor.x, h.cursor.y - h.rawCursor.y), Math.hypot(h.rawCursor.x - (ids.pos.a.x + 100), h.rawCursor.y - (ids.pos.a.y + 40))) }, { timeout: 3000 }).toBeLessThan(0.2)
    await page.mouse.up(); await page.waitForTimeout(300)
    const it = byId(await items(app), ids.a)
    expect(it.x).toBeCloseTo(ids.pos.a.x + 100, 0); expect(it.y).toBeCloseTo(ids.pos.a.y + 40, 0)
    await page.evaluate(() => window.__hands.setSimulateHand(false))
    void layoutOf
  })
})
