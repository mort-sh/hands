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

  // ---- hand UI, radial menu and hand features (TEST_API §12) ----
  // The suite's fixture opens in "legacy" mode (the §12 hand features forced off); these shots need the product defaults, so the tuning
  // the fixture persisted is cleared and the app re-opened.
  const reopen = async (app: App) => { await app.page.evaluate(() => localStorage.clear()); await app.open({ hand: 'default', snap: 'default' }) }
  const centre = async (app: App, testid: string) => { const r = (await app.page.getByTestId(testid).boundingBox())!; return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }

  test('hand over the toolbar: target ring (hover) and pressed ring', async ({ app, page }) => {
    await reopen(app)
    await seedThree(app)
    const h = app.hands
    await h.move(await centre(app, 'btn-fit'), { ms: 0 }); await h.idle(300)
    await shot(app, '22a-hand-toolbar-hover')
    await h.pinchDown({ holdMs: 100 })
    await shot(app, '22b-hand-toolbar-pressed')
    await h.release({ holdMs: 100 })
    await page.keyboard.press('Escape')
  })

  test('hand over a menu item (Radix highlight + target ring)', async ({ app, page }) => {
    await reopen(app)
    await seedThree(app)
    const h = app.hands
    await h.pinchClick(await centre(app, 'btn-add'))
    await page.getByTestId('menu-add-url').waitFor(); await page.waitForTimeout(300)
    await h.hoverAt(await centre(app, 'menu-add-url'))
    await shot(app, '22c-hand-menu-item')
  })

  test('radial menu: item context, canvas context, scrub', async ({ app, page }) => {
    await reopen(app)
    const ids = await seedThree(app)
    await page.evaluate(() => window.__hands.select([]))
    const h = app.hands
    const polar = (o: { x: number; y: number }, a: number, r: number) => ({ x: o.x + Math.sin(a) * r, y: o.y - Math.cos(a) * r })
    // item
    await h.move(ids.pos.b, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 }); await h.pinchHold(480)
    let r = (await app.state()).radial!
    await h.move(polar(r.origin, r.slices.find((s) => s.id === 'duplicate')!.angle, 62), { ms: 100 }); await h.idle(100)
    await shot(app, '23a-radial-item')
    // scrub: opacity
    await h.move(polar(r.origin, r.slices.find((s) => s.id === 'opacity')!.angle, 112), { ms: 100 })
    const at = (await app.state()).hands[0]!.uiCursor
    await h.move({ x: at.x - 90, y: at.y }, { ms: 200 }); await h.idle(100)
    await shot(app, '23c-radial-scrub-opacity')
    await page.keyboard.press('Escape'); await h.release({ holdMs: 100 }); await h.dropHand(undefined, 2); await h.noHands(300)
    // canvas
    await h.move({ x: 1050, y: 470 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 }); await h.pinchHold(480)
    r = (await app.state()).radial!
    await h.move(polar(r.origin, r.slices.find((s) => s.id === 'fit')!.angle, 62), { ms: 100 }); await h.idle(100)
    await shot(app, '23b-radial-canvas')
    await page.keyboard.press('Escape'); await h.release({ holdMs: 100 })
  })

  test('select mode chip', async ({ app, page }) => {
    await reopen(app)
    const ids = await seedThree(app)
    await page.evaluate((ids) => { window.__hands.select(ids); window.__hands.runAction('select-mode') }, [ids.a, ids.b])
    await shot(app, '24-select-mode-chip')
    await page.keyboard.press('Escape')
  })

  test('drag dock: the toolbar turns into delete / duplicate / send back; delete armed', async ({ app, page }) => {
    await reopen(app)
    const ids = await seedThree(app)
    const h = app.hands
    await h.move(ids.pos.b, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 })
    await h.play(h.track([{ x: ids.pos.b.x + 30, y: ids.pos.b.y + 20 }, { x: ids.pos.b.x + 60, y: ids.pos.b.y + 40 }], { pose: 'pinch' }))
    await page.getByTestId('drag-dock').waitFor()
    await shot(app, '25a-drag-dock')
    const c = await centre(app, 'dock-delete')
    await h.play(h.track([{ x: (ids.pos.b.x + c.x) / 2, y: (ids.pos.b.y + c.y) / 2 }, c], { pose: 'pinch' }))
    await h.play(h.hold(400))
    await shot(app, '25b-drag-dock-armed')
    await h.release({ holdMs: 100 }); await page.evaluate(() => window.__hands.undo())
  })

  test('tutorial: the two new cards (use the buttons, hold for the menu)', async ({ app, page }) => {
    await reopen(app)
    await page.keyboard.press('?')
    await page.locator('[data-testid="tutorial-card"][data-card="buttons"]').scrollIntoViewIfNeeded()
    await shot(app, '26a-tutorial-buttons-radial')
    await page.locator('[data-testid="tutorial-card"][data-card="buttons"]').screenshot({ path: `${OUT}/26b-tutorial-card-buttons.png` })
    await page.locator('[data-testid="tutorial-card"][data-card="radial"]').screenshot({ path: `${OUT}/26c-tutorial-card-radial.png` })
  })

  test('settings: the new gesture and tracking rows', async ({ app, page }) => {
    await reopen(app)
    await page.keyboard.press('ControlOrMeta+,'); await page.getByTestId('settings-tab-gestures').click()
    await page.getByTestId('setting-dock').scrollIntoViewIfNeeded()
    await shot(app, '27a-settings-gestures-new-rows')
    await page.getByTestId('settings-tab-tracking').click()
    await page.getByTestId('setting-hand-ui').scrollIntoViewIfNeeded()
    await shot(app, '27b-settings-tracking-hand-ui-rows')
    await page.getByTestId('setting-pinch-grace').scrollIntoViewIfNeeded()
    await shot(app, '27c-settings-tracking-pinch-grace')
  })

  test('tour: the new ui and radial steps', async ({ app, page }) => {
    await reopen(app)
    await seedThree(app)
    await page.getByTestId('board-menu').click(); await page.getByTestId('menu-tutorial').click()
    for (let i = 0; i < 12 && (await page.getByTestId('coach-step').getAttribute('data-step')) !== 'ui'; i++) await page.getByTestId('coach-next').click()
    await shot(app, '28a-coach-ui-step')
    await page.getByTestId('coach-next').click()
    await shot(app, '28b-coach-radial-step')
  })

  test('settings: Fine-tuning groups', async ({ app, page }) => {
    await reopen(app)
    await page.keyboard.press('ControlOrMeta+,'); await page.getByTestId('settings-tab-gestures').click()
    await page.getByTestId('setting-dock-arm-ms').scrollIntoViewIfNeeded()
    await shot(app, '27d-settings-gestures-fine-tuning')
    await page.getByTestId('settings-tab-tracking').click()
    await page.getByTestId('setting-scroll-slop').scrollIntoViewIfNeeded()
    await shot(app, '27e-settings-tracking-fine-tuning')
  })

  test('first-use hints: "Pinch to press" over the toolbar, "Pinch & hold for menu" on the board', async ({ app, page }) => {
    await reopen(app)
    await seedThree(app)
    const h = app.hands
    await h.move(await centre(app, 'btn-fit'), { ms: 0 }); await h.idle(400)
    await shot(app, '29a-hint-pinch-to-press')
    await h.dropHand(undefined, 3); await h.noHands(300)
    await h.move({ x: 1000, y: 470 }, { ms: 0 }); await h.idle(2800)
    await shot(app, '29b-hint-pinch-and-hold-for-menu')
  })

  test('light image underneath: radial menu, cursor hint and hover ring over yellow', async ({ app, page }) => {
    await reopen(app)
    const id = await addAt(app, 'yellow', { x: 700, y: 400 }, 1)
    await page.evaluate((id) => window.__hands.select([id]), id)
    const h = app.hands
    await h.move({ x: 700, y: 400 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 }); await h.pinchHold(700)
    await h.move({ x: 700 - 60 * Math.sin(Math.PI / 4), y: 400 - 60 * Math.cos(Math.PI / 4) }, { ms: 100 }); await h.idle(400)
    await shot(app, '30a-radial-over-light-image')
    await h.release({ holdMs: 200 }); await page.keyboard.press('Escape')
    await h.dropHand(undefined, 3); await h.noHands(300)
    await h.move({ x: 700, y: 400 }, { ms: 0 }); await h.idle(250); await h.pinchDown({ holdMs: 100 }); await h.play(h.track([{ x: 730, y: 410 }, { x: 760, y: 420 }], { pose: 'pinch' }))
    await shot(app, '30b-move-hint-over-light-image')
  })

  test('light image underneath: radial chips (open, arming a command), cursor', async ({ app, page }) => {
    await reopen(app)
    const id = await addAt(app, 'yellow', { x: 700, y: 400 }, 1)
    await page.evaluate((id) => window.__hands.select([id]), id)
    const h = app.hands
    await h.move({ x: 700, y: 400 }, { ms: 0 }); await h.idle(200); await h.pinchDown({ holdMs: 100 }); await h.pinchHold(700)
    await shot(app, '30c-radial-chips-over-light-image')
    const r = (await app.state()).radial!
    const dup = r.slices.find((x) => x.id === 'duplicate')!
    await h.move({ x: r.origin.x + Math.sin(dup.angle) * 62, y: r.origin.y - Math.cos(dup.angle) * 62 }, { ms: 100 }); await h.idle(170)
    await shot(app, '30d-radial-arming-over-light-image')
  })

  test('hand over the top-bar board menu: target ring and first-use hint beside it', async ({ app }) => {
    await reopen(app)
    await seedThree(app)
    const h = app.hands
    await h.move(await centre(app, 'board-menu'), { ms: 0 }); await h.idle(400)
    await shot(app, '22d-hand-topbar-hover')
  })
})
