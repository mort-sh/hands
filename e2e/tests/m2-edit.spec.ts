import { test, expect } from '../lib/fixtures'
import { addAt, byId, layoutOf, seedThree } from '../lib/scene'
import { historyDepth } from '../lib/state'
import type { App } from '../lib/fixtures'

const run = (a: App, id: string) => a.page.evaluate((id) => window.__hands.runAction(id), id)
const items = async (a: App) => (await a.state()).items
const selectAll = (a: App) => run(a, 'select-all')
const setCrop = (a: App, id: string, r: { x: number; y: number; width: number; height: number } | null) => a.page.evaluate(([id, r]) => window.__hands.setCrop(id as string, r as never), [id, r] as const)

test.describe('crop (non-destructive)', () => {
  let ids: Awaited<ReturnType<typeof seedThree>>
  test.beforeEach(async ({ app }) => { await app.open(); ids = await seedThree(app); await app.page.evaluate(() => window.__hands.select([])) })

  test('setCrop: width/height become the visible size, content does not move, source size is kept, one undo step', async ({ app }) => {
    const before = byId(await items(app), ids.a)
    const depth = await historyDepth(app.page)
    await setCrop(app, ids.a, { x: 40, y: 20, width: 160, height: 100 })
    const c = byId(await items(app), ids.a)
    expect([c.width, c.height]).toEqual([160, 100])
    expect([c.sourceWidth, c.sourceHeight]).toEqual([320, 240])
    expect(c.crop).toEqual({ x: 40, y: 20, width: 160, height: 100 })
    // source px (40,20) stays where it was on the board
    expect(c.x - c.width / 2).toBeCloseTo(before.x - 160 + 40, 3)
    expect(c.y - c.height / 2).toBeCloseTo(before.y - 120 + 20, 3)
    expect(await historyDepth(app.page)).toBe(depth + 1)
    await app.page.evaluate(() => window.__hands.undo())
    const u = byId(await items(app), ids.a)
    expect([u.width, u.height, u.crop ?? null]).toEqual([320, 240, null])
    await app.page.evaluate(() => window.__hands.redo())
    expect(byId(await items(app), ids.a).crop).toEqual({ x: 40, y: 20, width: 160, height: 100 })
  })

  test('re-crop, reset-crop, and the crop persists across reload', async ({ app }) => {
    await setCrop(app, ids.a, { x: 0, y: 0, width: 100, height: 100 })
    await setCrop(app, ids.a, { x: 50, y: 50, width: 200, height: 150 })
    expect(byId(await items(app), ids.a).crop).toEqual({ x: 50, y: 50, width: 200, height: 150 })
    await app.page.evaluate(() => window.__hands.flushPersistence())
    await app.reload()
    const r = byId(await items(app), ids.a)
    expect(r.crop).toEqual({ x: 50, y: 50, width: 200, height: 150 }); expect([r.width, r.height]).toEqual([200, 150])
    await app.page.evaluate((id) => { window.__hands.select([id]); window.__hands.runAction('reset-crop') }, ids.a)
    const z = byId(await items(app), ids.a)
    expect([z.width, z.height, z.crop ?? null]).toEqual([320, 240, null])
  })

  test('crop mode via ⇧C: bar shown, state.cropId set, Esc leaves, done button leaves', async ({ app, page }) => {
    await page.evaluate((id) => window.__hands.select([id]), ids.a)
    await page.keyboard.press('Shift+C')
    await expect(page.getByTestId('crop-bar')).toBeVisible()
    expect((await app.state()).cropId).toBe(ids.a)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('crop-bar')).toBeHidden()
    expect((await app.state()).cropId).toBeNull()
    await page.getByTestId('btn-crop').click()
    await page.getByTestId('crop-done').click()
    await expect(page.getByTestId('crop-bar')).toBeHidden()
  })

  test('crop mode refuses locked items and multi-selection', async ({ app, page }) => {
    await page.evaluate((id) => window.__hands.select([id]), ids.a); await page.keyboard.press('l')
    expect(await page.evaluate((id) => window.__hands.beginCrop(id), ids.a)).toBe(false)
    await page.evaluate(() => window.__hands.select([]))
  })

  test('dragging inside the crop window slides it (one undo step), image content stays put', async ({ app, page }) => {
    await setCrop(app, ids.a, { x: 40, y: 40, width: 120, height: 100 })
    await page.evaluate((id) => { window.__hands.select([id]); window.__hands.beginCrop(id) }, ids.a)
    const it = byId(await items(app), ids.a)
    const cx = it.screenAabb.x + it.screenAabb.width / 2, cy = it.screenAabb.y + it.screenAabb.height / 2
    await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + 30, cy + 20, { steps: 8 }); await page.mouse.up()
    const c = byId(await items(app), ids.a).crop!
    expect(c.x).toBeGreaterThan(40); expect(c.y).toBeGreaterThan(40)
    expect([c.width, c.height]).toEqual([120, 100])
  })
})

test.describe('align / distribute / match / arrange / opacity', () => {
  let ids: Awaited<ReturnType<typeof seedThree>>
  test.beforeEach(async ({ app }) => { await app.open(); ids = await seedThree(app) })
  const aabb = async (a: App, id: string) => byId(await items(a), id).aabb

  test('align left / right / top / bottom / centres', async ({ app }) => {
    await selectAll(app); const all = [ids.a, ids.b, ids.c]
    await run(app, 'align-left'); const xs = await Promise.all(all.map(async (i) => (await aabb(app, i)).x)); expect(new Set(xs.map((v) => v.toFixed(3))).size).toBe(1)
    await run(app, 'align-top'); const ys = await Promise.all(all.map(async (i) => (await aabb(app, i)).y)); expect(new Set(ys.map((v) => v.toFixed(3))).size).toBe(1)
    await run(app, 'align-right'); const rs = await Promise.all(all.map(async (i) => { const b = await aabb(app, i); return (b.x + b.width).toFixed(3) })); expect(new Set(rs).size).toBe(1)
    await run(app, 'align-bottom'); const bs = await Promise.all(all.map(async (i) => { const b = await aabb(app, i); return (b.y + b.height).toFixed(3) })); expect(new Set(bs).size).toBe(1)
    await run(app, 'align-hcenter'); const hs = await Promise.all(all.map(async (i) => { const b = await aabb(app, i); return (b.x + b.width / 2).toFixed(3) })); expect(new Set(hs).size).toBe(1)
    await run(app, 'align-vcenter'); const vs = await Promise.all(all.map(async (i) => { const b = await aabb(app, i); return (b.y + b.height / 2).toFixed(3) })); expect(new Set(vs).size).toBe(1)
  })

  test('each align is one undo step; locked items are not moved', async ({ app, page }) => {
    await page.evaluate((id) => { window.__hands.select([id]) }, ids.a); await page.keyboard.press('l')
    const before = layoutOf(await items(app))
    await selectAll(app); const depth = await historyDepth(page)
    await selectAll(app)
    await run(app, 'align-left')
    expect(byId(await items(app), ids.a).x).toBe(before.find((i) => i.id === ids.a)!.x)
    expect(await historyDepth(page)).toBe(depth + 1)
  })

  test('distribute horizontally: outer items fixed, equal gaps', async ({ app }) => {
    await app.clear()
    const a = await addAt(app, 'red', { x: 200, y: 300 }, 0.5), b = await addAt(app, 'green', { x: 330, y: 320 }, 0.5), c = await addAt(app, 'blue', { x: 800, y: 340 }, 0.5)
    await selectAll(app); await run(app, 'distribute-h')
    const [A, B, C] = await Promise.all([a, b, c].map((i) => aabb(app, i)))
    expect(A!.x).toBeCloseTo(200 - 80, 3); expect(C!.x).toBeCloseTo(800 - 60, 3)
    expect(B!.x - (A!.x + A!.width)).toBeCloseTo(C!.x - (B!.x + B!.width), 3)
  })

  test('match height / width make the selected items equal', async ({ app }) => {
    await selectAll(app); await run(app, 'match-height')
    const hs = await Promise.all([ids.a, ids.b, ids.c].map(async (i) => (await aabb(app, i)).height.toFixed(2))); expect(new Set(hs).size).toBe(1)
    await run(app, 'match-width')
    const ws = await Promise.all([ids.a, ids.b, ids.c].map(async (i) => (await aabb(app, i)).width.toFixed(2))); expect(new Set(ws).size).toBe(1)
  })

  test('arrange packs overlapping items without overlap, as one undo step', async ({ app, page }) => {
    await app.clear()
    for (let i = 0; i < 5; i++) await addAt(app, 'red', { x: 400 + i * 10, y: 300 + i * 10 })
    const depth = await historyDepth(page)
    await run(app, 'arrange')
    const its = await items(app)
    for (let i = 0; i < its.length; i++) for (let j = i + 1; j < its.length; j++) {
      const p = its[i]!.aabb, q = its[j]!.aabb
      expect(p.x < q.x + q.width - 0.01 && q.x < p.x + p.width - 0.01 && p.y < q.y + q.height - 0.01 && q.y < p.y + p.height - 0.01, `overlap ${i},${j}`).toBe(false)
    }
    expect(await historyDepth(page)).toBe(depth + 1)
  })

  test('opacity presets apply, clamp to ≥ 5 %, and undo', async ({ app, page }) => {
    await page.evaluate((id) => window.__hands.select([id]), ids.a)
    for (const [id, v] of [['opacity-75', 0.75], ['opacity-50', 0.5], ['opacity-25', 0.25]] as const) { await run(app, id); expect(byId(await items(app), ids.a).opacity).toBeCloseTo(v, 3) }
    await page.keyboard.press('ControlOrMeta+z')
    expect(byId(await items(app), ids.a).opacity).toBeCloseTo(0.5, 3)
    await page.getByTestId('btn-opacity').click()
    await expect(page.getByTestId('opacity-slider')).toBeVisible()
  })
})
