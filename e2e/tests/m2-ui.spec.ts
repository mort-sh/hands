import { test, expect } from '../lib/fixtures'
import { anchorToCursor } from '../lib/cursor'
import { byId, seedThree } from '../lib/scene'
import { TID } from '../lib/testids'
import { walkTour } from '../lib/tour'
import type { App } from '../lib/fixtures'

const sel = async (a: App) => (await a.state()).selection
const tuning = (a: App) => a.page.evaluate(() => window.__hands.getTuning())
const openSettings = async (a: App) => { await a.page.keyboard.press('ControlOrMeta+,'); await expect(a.page.getByTestId('settings-dialog')).toBeVisible() }

test.describe('settings dialog', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  test('opens with ⌘, and every tab shows its controls', async ({ app, page }) => {
    await openSettings(app)
    const tabs: Record<string, string> = { gestures: 'pose-action-fist', tracking: 'setting-pinch', camera: 'setting-quality', display: 'setting-hud' }
    for (const [tab, control] of Object.entries(tabs)) {
      await page.getByTestId(`settings-tab-${tab}`).click()
      await expect(page.getByTestId(control), `${tab} → ${control}`).toBeVisible()
    }
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-dialog')).toBeHidden()
  })

  test('mirror, active area and cursor speed change the cursor exactly as the contract formula says', async ({ app, page }) => {
    const cases = [
      { mirror: false }, { mirror: true, cursorSpeed: 2 }, { mirror: true, activeArea: { x0: 0, y0: 0, x1: 1, y1: 1 } }, { mirror: false, cursorSpeed: 0.5, activeArea: { x0: 0.2, y0: 0.1, x1: 0.8, y1: 0.9 } },
    ]
    for (const [i, c] of cases.entries()) {
      await page.evaluate((c) => window.__hands.setTuning(Object.assign({ mirror: true, cursorSpeed: 1, activeArea: { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.9 } } as object, c)), c)
      await app.newDriver({ startT: 50_000_000 * (i + 1) })
      const r = await page.evaluate(() => {
        const h = window.__hands, lm = h.generateLandmarks({ handedness: 'Right', pose: 'open', x: 300, y: 300 })
        const tt = h.getTuning(); h.setTuning({ smoothing: { enabled: false } })
        h.pushRawFrame({ t: performance.now() + 9e9, hands: [{ handedness: 'Right', landmarks: lm }] })
        return { raw: h.getState().hands[0]!.rawCursor, anchor: [0.325 * lm[4]![0] + 0.325 * lm[8]![0] + 0.35 * lm[5]![0], 0.325 * lm[4]![1] + 0.325 * lm[8]![1] + 0.35 * lm[5]![1]] as [number, number], vp: h.getState().viewport, tt }
      })
      const exp = anchorToCursor(r.anchor, r.vp, { mirror: r.tt.mirror, x0: r.tt.activeArea.x0, y0: r.tt.activeArea.y0, x1: r.tt.activeArea.x1, y1: r.tt.activeArea.y1, speed: r.tt.cursorSpeed })
      expect(r.raw.x, `case ${i} x`).toBeCloseTo(exp.x, 2); expect(r.raw.y, `case ${i} y`).toBeCloseTo(exp.y, 2)
      await app.reload()
    }
  })

  test('pinch sensitivity: a ratio of 0.4 only engages once pinch.enter is raised', async ({ app, page }) => {
    let r = await app.hands.rawPinchRatioSequence([0.4, 0.4, 0.4, 0.4])
    expect(r.some(Boolean)).toBe(false)
    await page.evaluate(() => window.__hands.setTuning({ pinch: { enter: 0.5, exit: 0.7 } }))
    await app.newDriver()
    r = await app.hands.rawPinchRatioSequence([0.4, 0.4, 0.4, 0.4])
    expect(r.at(-1)).toBe(true)
  })

  test('slider changes persist across reload, and Reset restores defaults', async ({ app, page }) => {
    await openSettings(app)
    await page.getByTestId('settings-tab-tracking').click()
    await page.getByTestId('setting-cursor-speed').getByRole('slider').focus()
    await page.keyboard.press('End')
    const t1 = await tuning(app)
    expect(t1.cursorSpeed).toBeGreaterThan(1)
    await page.getByTestId('settings-tab-gestures').click()
    await page.getByTestId('pose-action-point').click()
    await page.getByRole('option', { name: /fit/i }).first().click()
    await page.keyboard.press('Escape')
    await app.reload()
    const t2 = await tuning(app)
    expect(t2.cursorSpeed).toBe(t1.cursorSpeed)
    expect(t2.poseActions.point).toBe('fit')
    await openSettings(app)
    await page.getByTestId('settings-tab-tracking').click()
    await page.getByTestId('settings-reset').click()
    expect((await tuning(app)).cursorSpeed).toBe(1)
    expect((await tuning(app)).poseActions.point).toBe('none')
  })

  test('mirror switch and HUD / simulate switches drive state', async ({ app, page }) => {
    await openSettings(app)
    await page.getByTestId('settings-tab-tracking').click()
    await page.getByTestId('setting-mirror').click()
    expect((await tuning(app)).mirror).toBe(false)
    await page.getByTestId('settings-tab-display').click()
    await page.getByTestId('setting-hud').click()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('perf-hud')).toBeVisible()
  })
})

test.describe('command palette', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  test('⌘K opens, search filters, Enter runs, Esc closes', async ({ app, page }) => {
    const ids = await seedThree(app)
    await page.evaluate(() => window.__hands.setCamera({ x: 4000, y: 4000, zoom: 0.2 }))
    await page.keyboard.press('ControlOrMeta+k')
    await expect(page.getByTestId('command-palette')).toBeVisible()
    await page.getByTestId('command-input').fill('fit')
    await expect(page.getByTestId('cmd-fit')).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('command-palette')).toBeHidden()
    await expect.poll(async () => byId((await app.state()).items, ids.a).screenAabb.x).toBeGreaterThan(-1)
    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('command-palette')).toBeHidden()
  })

  test('runs several actions from the palette', async ({ app, page }) => {
    await seedThree(app)
    const run = async (q: string, id: string) => { await page.keyboard.press('ControlOrMeta+k'); await page.getByTestId('command-input').fill(q); await page.getByTestId(`cmd-${id}`).click() }
    // the palette closes first and runs the action on the next animation frame, so assert by polling
    await run('select all', 'select-all')
    await expect.poll(() => sel(app).then((s) => s.length)).toBe(3)
    await run('duplicate', 'duplicate')
    await expect.poll(async () => (await app.state()).items.length).toBe(6)
    await run('undo', 'undo')
    await expect.poll(async () => (await app.state()).items.length).toBe(3)
    await page.evaluate(() => window.__hands.runAction('select-all'))
    await run('lock', 'lock')
    await expect.poll(async () => (await app.state()).items.filter((i) => i.locked).length).toBeGreaterThan(0)
  })

  test('every listed action id is runnable without throwing', async ({ app, page }) => {
    await seedThree(app)
    const actions = await page.evaluate(() => window.__hands.listActions())
    expect(actions.length).toBeGreaterThan(20)
    const skip = /export|import|settings|palette|tutorial|add-files|paste|delete-board|new-board|camera|help|simulate/i
    for (const a of actions.filter((x) => !skip.test(x.id))) {
      await page.evaluate((id) => window.__hands.runAction(id), a.id)
      await page.keyboard.press('Escape')
    }
    const s = await app.state()
    expect(s.items.every((i) => Number.isFinite(i.x) && Number.isFinite(i.scale))).toBe(true)
  })
})

test.describe('perf HUD, context menu, board menu', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  test('backtick toggles the HUD and its numbers are populated', async ({ app, page }) => {
    await seedThree(app)
    await page.keyboard.press('`')
    const hud = page.getByTestId('perf-hud')
    await expect(hud).toBeVisible()
    for (const k of ['tracking', 'inference', 'latency', 'drawn', 'smoothing', 'render', 'draw', 'pipeline', 'memory']) await expect(page.getByTestId(`hud-${k}`)).toBeVisible()
    await expect.poll(async () => (await page.getByTestId('hud-render').innerText()).trim(), { timeout: 5000 }).not.toMatch(/^(N\/A)?$/)
    await expect.poll(async () => (await page.getByTestId('hud-memory').innerText()).trim()).not.toMatch(/^(N\/A)?$/)
    await page.keyboard.press('`')
    await expect(hud).toBeHidden()
  })

  test('item context menu actions', async ({ app, page }) => {
    const ids = await seedThree(app)
    await page.mouse.click(ids.pos.a.x, ids.pos.a.y, { button: 'right' })
    await expect(page.getByTestId('context-menu')).toBeVisible()
    expect(await sel(app)).toEqual([ids.a])
    await page.getByTestId('ctx-flip-h').click()
    expect(byId((await app.state()).items, ids.a).flipX).toBe(true)
    await page.mouse.click(ids.pos.a.x, ids.pos.a.y, { button: 'right' })
    await page.getByTestId('ctx-opacity').hover(); await page.getByTestId('ctx-opacity-50').click()
    expect(byId((await app.state()).items, ids.a).opacity).toBeCloseTo(0.5, 2)
    await page.mouse.click(ids.pos.a.x, ids.pos.a.y, { button: 'right' })
    await page.getByTestId('ctx-lock').click()
    expect(byId((await app.state()).items, ids.a).locked).toBe(true)
    await page.mouse.click(ids.pos.b.x, ids.pos.b.y, { button: 'right' })
    await page.getByTestId('ctx-delete').click()
    expect((await app.state()).items).toHaveLength(2)
  })

  test('canvas context menu and the keyboard route (Shift+F10)', async ({ app, page }) => {
    await seedThree(app)
    await page.evaluate(() => window.__hands.select([])) // with a selection the menu is the item menu
    await page.mouse.move(1000, 600)
    await page.mouse.click(1000, 600, { button: 'right' })
    await expect(page.getByTestId('ctx-select-all')).toBeVisible()
    await page.getByTestId('ctx-select-all').click()
    expect(await sel(app)).toHaveLength(3)
    await page.keyboard.press('Shift+F10')
    await expect(page.getByTestId('context-menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('context-menu')).toBeHidden()
  })

  test('board menu: rename, new board, settings/tutorial/palette entries', async ({ app, page }) => {
    await page.getByTestId('board-menu').click()
    await page.getByTestId('menu-board-rename').click()
    await page.getByTestId('rename-input').fill('Moodboard')
    await page.getByTestId('rename-submit').click()
    await expect(page.getByTestId('board-name')).toHaveText('Moodboard')
    await page.getByTestId('board-menu').click()
    await page.getByTestId('menu-board-new').click()
    await expect(page.getByTestId('board-name')).not.toHaveText('Moodboard')
    await expect(page.getByTestId('menu-board-new')).toBeHidden() // menu fully closed before reopening
    await page.getByTestId('board-menu').click()
    await expect(page.getByTestId('menu-board-item')).toHaveCount(2)
    await page.keyboard.press('Escape')
  })

  test('board menu entries open settings, the tutorial and the palette', async ({ app, page }) => {
    for (const [item, target] of [['menu-settings', 'settings-dialog'], ['menu-tutorial', 'coach'], ['menu-palette', 'command-palette']] as const) {
      await page.getByTestId('board-menu').click()
      await page.getByTestId(item).click()
      await expect(page.getByTestId(target)).toBeVisible()
      await page.keyboard.press('Escape')
      if (target === 'coach') await page.getByTestId('coach-close').click()
    }
  })

  test('help sheet lists the pose gestures', async ({ app, page }) => {
    await page.keyboard.press('?')
    await expect(page.getByTestId(TID.helpSheet)).toBeVisible()
    await page.getByTestId('help-tab-reference').click() // the sheet opens on the Tutorial tab (TEST_API §11.4)
    await expect(page.getByTestId(TID.helpSheet)).toContainText(/fist/i)
  })
})

test.describe('gesture tour', () => {
  async function startTour(app: App) {
    await app.open({ hand: 'default' }); await app.exactCursor() // the tour has `ui` and `radial` steps (§12.13): product hand defaults
    const ids = await seedThree(app)
    await app.page.evaluate(() => window.__hands.select([]))
    await app.page.getByTestId('board-menu').click(); await app.page.getByTestId('menu-tutorial').click()
    await expect(app.page.getByTestId('coach')).toBeVisible()
    return ids
  }

  test('the first step advances while the hand stays in view (auto-advance 650 ms after completion)', async ({ app, page }) => {
    await startTour(app)
    await app.hands.move({ x: 1000, y: 650 }, { ms: 0 })
    await expect(page.getByTestId('coach-step')).toHaveAttribute('data-done', 'true', { timeout: 5000 })
    for (let i = 0; i < 12; i++) { await app.hands.idle(100); await page.waitForTimeout(150) } // hand stays visible ≈ 3 s
    await expect(page.getByTestId('coach-step')).not.toHaveAttribute('data-step', 'show')
  })

  test('steps complete when the gesture is performed synthetically (whatever steps the tour has: show … pose); close and reopen', async ({ app, page }) => {
    const ids = await startTour(app)
    const h = app.newDriver({ realtime: true })
    const fitBtn = await (async () => { const r = (await page.getByTestId('btn-fit').boundingBox())!; return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()
    // the hand is lowered after each step so the tour's auto-advance timer can run (see the test above for the bug)
    const lower = async () => { await h.dropHand(undefined, 3); await h.noHands(100) }
    const seen = await walkTour(page, { h, ids, free: { x: 1000, y: 650 }, fitBtn, continuous: false }, lower, 8000)
    expect(seen.slice(0, 5), 'the tour starts with the original five steps').toEqual(['show', 'hover', 'move', 'pan', 'tap'])
    expect(seen.slice(-3), 'and ends with zoom1, zoom2, pose').toEqual(['zoom1', 'zoom2', 'pose'])
    await expect(page.getByTestId('coach-step')).toHaveAttribute('data-step', 'finished')
    await page.getByTestId('coach-close').click()
    await expect(page.getByTestId('coach')).toBeHidden()
    await page.getByTestId('board-menu').click(); await page.getByTestId('menu-tutorial').click()
    await expect(page.getByTestId('coach')).toBeVisible()
  })

  test('M3: the step order is show, hover, move, pan, tap, ui, radial, zoom1, zoom2, pose, finished (next / back walk it without gestures)', async ({ app, page }) => {
    await app.open()
    await page.getByTestId('board-menu').click(); await page.getByTestId('menu-tutorial').click()
    const seen: string[] = []
    for (let i = 0; i < 10; i++) {
      seen.push((await page.getByTestId('coach-step').getAttribute('data-step'))!)
      await page.getByTestId('coach-next').click()
    }
    seen.push((await page.getByTestId('coach-step').getAttribute('data-step'))!)
    expect(seen).toEqual(['show', 'hover', 'move', 'pan', 'tap', 'ui', 'radial', 'zoom1', 'zoom2', 'pose', 'finished'])
  })

  test('next / back navigate without performing gestures', async ({ app, page }) => {
    await app.open()
    await page.getByTestId('board-menu').click(); await page.getByTestId('menu-tutorial').click()
    await page.getByTestId('coach-next').click()
    await expect(page.getByTestId('coach-step')).toHaveAttribute('data-step', 'hover')
    await page.getByTestId('coach-back').click()
    await expect(page.getByTestId('coach-step')).toHaveAttribute('data-step', 'show')
  })
})
