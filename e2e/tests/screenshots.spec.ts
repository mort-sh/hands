// Design-review gallery (Chromium, 1440x900 @2x). Run: npx playwright test --project=screenshots
import { resolve } from 'node:path'
import { test } from '../lib/fixtures'
import { addAt, seedThree } from '../lib/scene'
import type { App } from '../lib/fixtures'

const OUT = resolve(__dirname, '../screenshots')
const settle = async (app: App, ms = 700) => { await app.page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.timeline === document.timeline && a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined)))); await app.page.waitForTimeout(ms) }
const shot = async (app: App, name: string) => { await settle(app); await app.page.screenshot({ path: `${OUT}/${name}.png` }) }
/** the sample button adds 6 generated images; run it twice for ~12 */
const samples = async (app: App) => {
  await app.page.getByTestId('btn-sample-images').click()
  await app.page.waitForFunction(() => window.__hands.getState().items.length >= 6)
  await app.page.evaluate(() => window.__hands.runAction('samples'))
  await app.page.waitForFunction(() => window.__hands.getState().items.length >= 12 && window.__hands.getState().items.every((i) => i.loaded))
  await app.page.waitForTimeout(600)
}

test.describe.configure({ mode: 'serial' })
test.describe('screenshots', () => {
  test.beforeEach(async ({ app }) => { await app.open({ clear: false }) })

  test('empty state', async ({ app }) => { await shot(app, '01-empty-state') })

  test('board with sample images, selection, handles', async ({ app, page }) => {
    await samples(app)
    await page.keyboard.press('f'); await page.waitForTimeout(800)
    await shot(app, '02-board-samples')
    const it = (await app.state()).items[3]!
    await page.mouse.click(it.screenAabb.x + it.screenAabb.width / 2, it.screenAabb.y + it.screenAabb.height / 2)
    await shot(app, '03-selection-handles-bar')
    await page.keyboard.press('ControlOrMeta+a'); await shot(app, '03b-multi-selection')
  })

  test('two synthetic hands mid two-hand zoom, and pose hold ring', async ({ app, page }) => {
    await samples(app); await page.keyboard.press('f'); await page.waitForTimeout(800); await page.evaluate(() => window.__hands.select([]))
    await app.exactCursor()
    const h = app.hands
    await h.twoHand({ center: { x: 720, y: 450 }, spread: [260, 460], ms: 400, release: false })
    await shot(app, '04-two-hand-zoom-cursors')
    await h.dropHand(undefined, 3); await h.noHands(300)
    await h.move({ x: 1100, y: 700 }, { ms: 0 }); await h.idle(100)
    h.set('Right', { pose: 'victory' }); await h.play(h.hold(360))
    await shot(app, '05-pose-hold-ring')
  })

  test('camera consent dialog', async ({ app, page }) => { await page.keyboard.press('c'); await page.getByTestId('camera-consent').waitFor(); await shot(app, '06-camera-consent') })

  for (const tab of ['gestures', 'tracking', 'camera', 'display']) {
    test(`settings: ${tab}`, async ({ app, page }) => { await page.keyboard.press('ControlOrMeta+,'); await page.getByTestId(`settings-tab-${tab}`).click(); await shot(app, `07-settings-${tab}`) })
  }

  test('command palette, help sheet, gesture tour, HUD', async ({ app, page }) => {
    await samples(app); await page.evaluate(() => window.__hands.select([]))
    await page.keyboard.press('ControlOrMeta+k'); await page.getByTestId('command-input').fill('a'); await shot(app, '08-command-palette'); await page.keyboard.press('Escape')
    await page.waitForTimeout(500); await page.keyboard.press('?'); await page.getByTestId('help-sheet').waitFor(); await shot(app, '09-help-sheet'); await page.keyboard.press('Escape')
    await page.getByTestId('board-menu').click(); await page.getByTestId('menu-tutorial').click(); await page.getByTestId('coach').waitFor(); await shot(app, '10-gesture-tour'); await page.getByTestId('coach-close').click()
    await page.keyboard.press('`'); await page.waitForTimeout(1200); await shot(app, '11-perf-hud'); await page.keyboard.press('`')
  })

  test('context menu, board menu, crop mode', async ({ app, page }) => {
    await samples(app); await page.keyboard.press('f'); await page.waitForTimeout(800)
    const it = (await app.state()).items[4]!
    const c = { x: it.screenAabb.x + it.screenAabb.width / 2, y: it.screenAabb.y + it.screenAabb.height / 2 }
    await page.mouse.move(c.x, c.y); await page.mouse.click(c.x, c.y, { button: 'right' }); await page.getByTestId('context-menu').waitFor(); await shot(app, '12-context-menu'); await page.keyboard.press('Escape')
    await page.evaluate(() => window.__hands.select([])); await page.getByTestId('board-menu').click(); await shot(app, '13-board-menu'); await page.keyboard.press('Escape')
    await page.evaluate((id) => { window.__hands.select([id]); window.__hands.beginCrop(id) }, it.id); await page.getByTestId('crop-bar').waitFor(); await shot(app, '14-crop-mode'); await page.keyboard.press('Escape')
  })

  test('small viewport 1024x640', async ({ app, page }) => {
    await samples(app); await page.setViewportSize({ width: 1024, height: 640 }); await page.keyboard.press('f'); await page.waitForTimeout(800)
    await shot(app, '15-small-viewport-board')
    await page.keyboard.press('ControlOrMeta+a'); await shot(app, '15b-small-viewport-selection')
    await page.evaluate(() => window.__hands.select([])); await page.setViewportSize({ width: 1024, height: 640 })
    await page.getByTestId('board-menu').click(); await shot(app, '15c-small-viewport-board-menu')
    void seedThree
  })
  // ---- snapping, pinch v2 and tutorial (TEST_API §11) ----
  test('help sheet: tutorial tab', async ({ app, page }) => {
    await page.keyboard.press('?'); await page.getByTestId('help-sheet').waitFor(); await page.getByTestId('tutorial').waitFor()
    await shot(app, '17-tutorial-tab')
  })

  /** drag M by `pointer` and hold the mouse down mid-snap while the screenshot is taken */
  async function heldDrag(app: App, id: string, to: { x: number; y: number }) {
    const it = (await app.state()).items.find((i) => i.id === id)!
    const c = { x: it.screenAabb.x + it.screenAabb.width / 2, y: it.screenAabb.y + it.screenAabb.height / 2 }
    await app.page.mouse.move(c.x, c.y); await app.page.mouse.down(); await app.page.mouse.move(c.x + to.x, c.y + to.y)
  }

  test('active snap with alignment guides (mouse drag held mid-snap)', async ({ app, page }) => {
    await app.clear(); await app.resetCamera()
    await page.evaluate(() => window.__hands.setTuning({ snap: { enabled: true } }))
    await addAt(app, 'yellow', { x: 760, y: 420 }) // x 560..960, y 270..570
    await addAt(app, 'purple', { x: 1150, y: 300 })
    const m = await addAt(app, 'red', { x: 300, y: 460 }) // x 140..460
    await app.settle()
    await heldDrag(app, m, { x: 564 - 140, y: 0 }) // left edge 4 px past the yellow item's left edge ⇒ snapped to it
    await shot(app, '18-snap-guides')
    await page.mouse.up()
  })

  test('equal-spacing guides', async ({ app, page }) => {
    await app.clear(); await app.resetCamera()
    await page.evaluate(() => window.__hands.setTuning({ snap: { enabled: true } }))
    await addAt(app, 'red', { x: 260, y: 450 }) // 100..420
    await addAt(app, 'green', { x: 1180, y: 450 }) // 1020..1340
    const m = await addAt(app, 'purple', { x: 720, y: 220 }) // 300 wide: centred ⇒ left = 570
    await app.settle()
    await heldDrag(app, m, { x: 4, y: 230 }) // raw left 574, y 4 px over ⇒ equal gaps (150 / 150)
    await shot(app, '19-snap-equal-spacing')
    await page.mouse.up()
  })

  test('settings → tracking: pinch sliders and the live pinch meter with a pinching hand', async ({ app, page }) => {
    await page.keyboard.press('ControlOrMeta+,'); await page.getByTestId('settings-tab-tracking').click()
    const h = app.newDriver({ realtime: true })
    await h.move({ x: 720, y: 450 }, { ms: 0 }); h.set('Right', { pose: 'pinch' })
    const play = h.play(h.hold(4000))
    await page.locator('[data-testid="pinch-meter-row"][data-engaged="true"]').first().waitFor()
    await shot(app, '20-settings-pinch-meter')
    await play
  })

  test('perf HUD with the pinch row', async ({ app, page }) => {
    await samples(app)
    const h = app.newDriver({ realtime: true })
    await h.move({ x: 720, y: 450 }, { ms: 0 }); h.set('Right', { pose: 'pinch' })
    const play = h.play(h.hold(4000))
    await page.keyboard.press('`')
    await page.getByTestId('hud-pinch').waitFor()
    await shot(app, '21-perf-hud-pinch')
    await play
    await page.keyboard.press('`')
  })
})
