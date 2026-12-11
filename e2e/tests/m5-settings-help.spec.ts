// Settings, help, tour and palette additions (TEST_API §12.13).
import { test, expect } from '../lib/fixtures'
import type { App } from '../lib/fixtures'
import { seedThree } from '../lib/scene'
import { centreOf, settleLayout } from '../lib/ui'
import type { Tuning } from '../lib/types'

const open = async (app: App) => { await app.open({ hand: 'default', snap: 'default' }); await app.exactCursor() }
const tuning = (app: App): Promise<Tuning> => app.page.evaluate(() => window.__hands.getTuning())
const openSettings = async (app: App, tab: 'gestures' | 'tracking' | 'camera' | 'display') => {
  await app.page.keyboard.press('ControlOrMeta+,')
  await expect(app.page.getByTestId('settings-dialog')).toBeVisible()
  await app.page.getByTestId(`settings-tab-${tab}`).click()
  await settleLayout(app.page, 150)
}
/** document order of testids inside the settings dialog */
const order = (app: App, ids: string[]) => app.page.evaluate((ids) => {
  const els = ids.map((id) => document.querySelector(`[data-testid="${id}"]`))
  return els.map((e, i) => (e ? ids[i] : null)).filter((x): x is string => !!x).sort((a, b) => {
    const ea = document.querySelector(`[data-testid="${a}"]`)!, eb = document.querySelector(`[data-testid="${b}"]`)!
    return ea.compareDocumentPosition(eb) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
  })
}, ids)

test.describe('Settings › Gestures (§12.13)', () => {
  test('the new rows exist, in order, after the pose rows and hold sliders (regrab first, then radial …)', async ({ app }) => {
    await open(app)
    await openSettings(app, 'gestures')
    const tail = ['setting-regrab', 'setting-regrab-ms', 'setting-radial', 'setting-radial-hold-ms', 'setting-rotate-input', 'setting-double-pinch', 'setting-kinetic', 'setting-autopan']
    const got = await order(app, ['pose-action-rock', 'setting-hold-ms', 'setting-grab-hold-ms', ...tail])
    expect(got.filter((x) => tail.includes(x))).toEqual(tail)
    for (const before of ['pose-action-rock', 'setting-hold-ms', 'setting-grab-hold-ms']) expect(got.indexOf(before), `${before} comes before setting-regrab`).toBeLessThan(got.indexOf('setting-regrab'))
  })

  test('M3: setting-dock comes after setting-autopan', async ({ app }) => {
    await open(app)
    await openSettings(app, 'gestures')
    expect(await order(app, ['setting-autopan', 'setting-dock'])).toEqual(['setting-autopan', 'setting-dock'])
  })

  const SWITCHES: Array<[string, RegExp, (t: Tuning) => boolean]> = [
    ['setting-regrab', /Keep dragging after a brief release/i, (t) => t.regrab.enabled],
    ['setting-radial', /Radial menu/i, (t) => t.radial.enabled],
    ['setting-double-pinch', /double pinch/i, (t) => t.doublePinch.enabled],
    ['setting-kinetic', /Glide after panning/i, (t) => t.kinetic.enabled],
    ['setting-autopan', /Scroll at the edges while dragging/i, (t) => t.autoPan.enabled],
    ['setting-dock', /Drop on the toolbar to delete or duplicate/i, (t) => t.dock.enabled],
  ]
  for (const [id, name, read] of SWITCHES) {
    test(`${id === 'setting-dock' ? 'M3: ' : ''}${id}: a labelled switch, on by default, toggles its tuning key`, async ({ app, page }) => {
      await open(app)
      await openSettings(app, 'gestures')
      const sw = page.getByTestId(id)
      await expect(sw).toHaveAttribute('role', 'switch')
      await expect(sw).toHaveAttribute('aria-checked', 'true')
      await expect(page.getByRole('switch', { name })).toHaveAttribute('data-testid', id)
      expect(read(await tuning(app))).toBe(true)
      await sw.click()
      await expect(sw).toHaveAttribute('aria-checked', 'false')
      expect(read(await tuning(app))).toBe(false)
    })
  }

  test('setting-radial-hold-ms: a slider 250–1200 ms, step 50, labelled; the arrow keys move radial.holdMs by 50', async ({ app, page }) => {
    await open(app)
    await openSettings(app, 'gestures')
    const thumb = page.getByTestId('setting-radial-hold-ms').getByRole('slider')
    await expect(thumb).toHaveAttribute('aria-valuemin', '250'); await expect(thumb).toHaveAttribute('aria-valuemax', '1200')
    await expect(thumb).toHaveAttribute('aria-valuenow', '500')
    await expect(thumb).toHaveAttribute('aria-orientation', 'horizontal')
    expect(await thumb.getAttribute('aria-label')).toBeTruthy()
    await thumb.focus(); await page.keyboard.press('ArrowRight')
    expect((await tuning(app)).radial.holdMs).toBe(550)
    await page.keyboard.press('Home')
    expect((await tuning(app)).radial.holdMs).toBe(250)
  })

  test('setting-regrab-ms: a slider 100–600 ms, step 25, "Brief release"; the arrow keys move regrab.windowMs by 25', async ({ app, page }) => {
    await open(app)
    await openSettings(app, 'gestures')
    const thumb = page.getByTestId('setting-regrab-ms').getByRole('slider')
    await expect(thumb).toHaveAttribute('aria-valuemin', '100'); await expect(thumb).toHaveAttribute('aria-valuemax', '600'); await expect(thumb).toHaveAttribute('aria-valuenow', '250')
    expect(await thumb.getAttribute('aria-label')).toMatch(/Brief release/i)
    await thumb.focus(); await page.keyboard.press('ArrowRight')
    expect((await tuning(app)).regrab.windowMs).toBe(275)
  })

  test('setting-rotate-input: a select "Twist your hand" / "Circle around the menu"', async ({ app, page }) => {
    await open(app)
    await openSettings(app, 'gestures')
    await page.getByTestId('setting-rotate-input').click()
    await expect(page.getByRole('option', { name: /Twist your hand/i })).toBeVisible()
    await page.getByRole('option', { name: /Circle around the menu/i }).click()
    expect((await tuning(app)).radial.rotateInput).toBe('dial')
    await page.getByTestId('setting-rotate-input').click()
    await page.getByRole('option', { name: /Twist your hand/i }).click()
    expect((await tuning(app)).radial.rotateInput).toBe('twist')
  })
})

test.describe('Settings › Tracking (§12.13)', () => {
  test('the new rows exist, in order: after "Dominant hand", and setting-pinch-grace after "Active area"', async ({ app }) => {
    await open(app)
    await openSettings(app, 'tracking')
    const want = ['setting-dominant-hand', 'setting-hand-ui', 'setting-magnet', 'setting-click-slop', 'setting-steady-pinch', 'setting-hints']
    expect(await order(app, want)).toEqual(want)
    expect(await order(app, ['setting-area-y', 'setting-pinch-grace'])).toEqual(['setting-area-y', 'setting-pinch-grace'])
  })

  test('M3: setting-dwell sits between setting-steady-pinch and setting-hints', async ({ app }) => {
    await open(app)
    await openSettings(app, 'tracking')
    const want = ['setting-steady-pinch', 'setting-dwell', 'setting-hints']
    expect(await order(app, want)).toEqual(want)
  })

  const SLIDERS: Array<{ id: string; label: RegExp; min: string; max: string; now: string; step: number; read: (t: Tuning) => number; start: number }> = [
    { id: 'setting-magnet', label: /Button magnet/i, min: '0', max: '48', now: '24', step: 2, read: (t) => t.handUi.magnetPx, start: 24 },
    { id: 'setting-click-slop', label: /Click tolerance/i, min: '4', max: '64', now: '24', step: 2, read: (t) => t.handUi.clickSlopPx, start: 24 },
    { id: 'setting-pinch-grace', label: /Keep a pinch through tracking gaps/i, min: '150', max: '800', now: '400', step: 50, read: (t) => t.pinchLostGraceMs, start: 400 },
  ]
  for (const s of SLIDERS) {
    test(`${s.id}: slider ${s.min}–${s.max} step ${s.step}, labelled, arrow keys change the tuning by one step`, async ({ app, page }) => {
      await open(app)
      await openSettings(app, 'tracking')
      const thumb = page.getByTestId(s.id).getByRole('slider')
      await thumb.scrollIntoViewIfNeeded()
      await expect(thumb).toHaveAttribute('aria-valuemin', s.min); await expect(thumb).toHaveAttribute('aria-valuemax', s.max); await expect(thumb).toHaveAttribute('aria-valuenow', s.now)
      expect(await thumb.getAttribute('aria-label')).toMatch(s.label)
      await thumb.focus(); await page.keyboard.press('ArrowRight')
      expect(s.read(await tuning(app))).toBe(s.start + s.step)
    })
  }

  const SWITCHES: Array<[string, RegExp, (t: Tuning) => boolean]> = [
    ['setting-hand-ui', /Use buttons with your hand/i, (t) => t.handUi.enabled],
    ['setting-steady-pinch', /steady/i, (t) => t.handUi.steadyPinch],
    ['setting-hints', /hint/i, (t) => t.handUi.hints],
  ]
  for (const [id, name, read] of SWITCHES) {
    test(`${id}: a labelled switch, on by default, toggles its tuning key`, async ({ app, page }) => {
      await open(app)
      await openSettings(app, 'tracking')
      const sw = page.getByTestId(id)
      await sw.scrollIntoViewIfNeeded()
      await expect(sw).toHaveAttribute('role', 'switch'); await expect(sw).toHaveAttribute('aria-checked', 'true')
      await expect(page.getByRole('switch', { name })).toHaveAttribute('data-testid', id)
      await sw.click()
      expect(read(await tuning(app))).toBe(false)
    })
  }

  test('M3: setting-dwell: a select Off / 600 / 900 / 1200 / 1800 ms, "Dwell to click"', async ({ app, page }) => {
    await open(app)
    await openSettings(app, 'tracking')
    const sel = page.getByTestId('setting-dwell')
    await sel.scrollIntoViewIfNeeded(); await sel.click()
    const names = await page.getByRole('option').allInnerTexts()
    expect(names.map((n) => n.trim())).toEqual([expect.stringMatching(/^Off$/i), expect.stringMatching(/^600/), expect.stringMatching(/^900/), expect.stringMatching(/^1200/), expect.stringMatching(/^1800/)])
    await page.getByRole('option', { name: /^900/ }).click()
    expect((await tuning(app)).handUi.dwellMs).toBe(900)
    await sel.click(); await page.getByRole('option', { name: /^Off$/i }).click()
    expect((await tuning(app)).handUi.dwellMs).toBe(0)
  })

  test('"Reset gestures & tracking" resets every one of these (and still leaves snap alone)', async ({ app, page }) => {
    await open(app)
    await page.evaluate(() => window.__hands.setTuning({
      radial: { enabled: false, holdMs: 900, rotateInput: 'dial' }, doublePinch: { enabled: false }, kinetic: { enabled: false }, autoPan: { enabled: false },
      handUi: { enabled: false, magnetPx: 40, clickSlopPx: 40, steadyPinch: false, hints: false }, pinchLostGraceMs: 700, snap: { enabled: false },
      regrab: { enabled: false, windowMs: 500, radiusPx: 100 },
    }))
    await openSettings(app, 'tracking')
    await page.getByTestId('settings-reset').click()
    const t = await tuning(app)
    expect(t.radial).toMatchObject({ enabled: true, holdMs: 500, rotateInput: 'twist' })
    expect(t.doublePinch.enabled).toBe(true); expect(t.kinetic.enabled).toBe(true); expect(t.autoPan.enabled).toBe(true)
    expect(t.handUi).toEqual({ enabled: true, magnetPx: 24, clickSlopPx: 24, scrollSlopPx: 12, steadyPinch: true, dwellMs: 0, hints: true })
    expect(t.pinchLostGraceMs).toBe(400)
    expect(t.regrab).toEqual({ enabled: true, windowMs: 250, radiusPx: 48, minSpeed: 30 })
    expect(t.snap.enabled, 'snap is a Display setting: reset leaves it as it was').toBe(false)
  })

  test('M3: "Reset gestures & tracking" also resets dock and handUi.dwellMs', async ({ app, page }) => {
    await open(app)
    await page.evaluate(() => window.__hands.setTuning({ dock: { enabled: false, armMs: 700 }, handUi: { dwellMs: 900 } }))
    await openSettings(app, 'tracking')
    await page.getByTestId('settings-reset').click()
    const t = await tuning(app)
    expect(t.dock).toEqual({ enabled: true, armMs: 250 }); expect(t.handUi.dwellMs).toBe(0)
  })

  test('pinching over an empty part of Settings is swallowed (nothing behind moves, the dialog stays) and the pinch meter shows the hand pinched', async ({ app, page }) => {
    await open(app)
    await seedThree(app)
    await openSettings(app, 'tracking')
    const meter = page.getByTestId('pinch-meter')
    await meter.scrollIntoViewIfNeeded(); await settleLayout(page, 100)
    const c = await centreOf(page, 'pinch-meter')
    const h = app.hands
    await h.move(c, { ms: 0 }); await h.idle(300)
    const before = await app.state()
    await h.pinchDown({ holdMs: 300 })
    await expect(page.locator('[data-testid="pinch-meter-row"][data-engaged="true"]').first()).toBeVisible()
    expect((await app.state()).gestureMode, 'no canvas gesture under a modal').toBe('hover')
    await h.release({ holdMs: 200 })
    const after = await app.state()
    expect(after.camera).toEqual(before.camera); expect(after.items).toEqual(before.items)
    await expect(page.getByTestId('settings-dialog')).toBeVisible()
  })
})

test.describe('Help, tutorial, coach, palette (§12.13)', () => {
  test('M3: tutorial: the two new cards (buttons, radial) have the documented headings', async ({ app, page }) => {
    await open(app)
    await page.keyboard.press('?')
    await expect(page.getByTestId('help-sheet')).toBeVisible()
    const cards = page.getByTestId('tutorial-card')
    await expect(cards).toHaveCount(9)
    await expect(page.locator('[data-testid="tutorial-card"][data-card="buttons"]')).toContainText(/Use the buttons/i)
    await expect(page.locator('[data-testid="tutorial-card"][data-card="radial"]')).toContainText(/Hold for the menu/i)
    expect(await cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-card')))).toEqual(['add-images', 'camera', 'cursor', 'pinch', 'buttons', 'radial', 'two-hands', 'poses', 'snapping'])
  })

  test('M3: reference tab: the new Hand / Keyboard / Mouse rows', async ({ app, page }) => {
    await open(app)
    await page.keyboard.press('?')
    await page.getByTestId('help-tab-reference').click()
    const sheet = page.getByTestId('help-sheet')
    for (const t of [/Pinch a button/i, /press it/i, /Pinch-drag a slider or list/i, /drag \/ scroll it/i, /Pinch and hold still/i, /radial menu/i, /Double pinch/i, /zoom to image \/ fit all/i, /Drag to the screen edge/i, /scroll the board/i, /Drop on the toolbar/i, /delete, duplicate, send back/i, /Hold right button/i, /Double-click empty space/i, /fit all/i]) {
      await expect(sheet, String(t)).toContainText(t)
    }
    await expect(sheet.locator('kbd', { hasText: /^R$/ }).first(), 'R radial menu in the Keyboard group').toBeVisible()
    await expect(sheet).toContainText('Move the cursor')
  })

  test('M3: coach: the ui and radial steps carry the documented prompts', async ({ app, page }) => {
    await open(app)
    await page.getByTestId('board-menu').click(); await page.getByTestId('menu-tutorial').click()
    const step = page.getByTestId('coach-step')
    const go = async (id: string) => { for (let i = 0; i < 12 && (await step.getAttribute('data-step')) !== id; i++) await page.getByTestId('coach-next').click(); await expect(step).toHaveAttribute('data-step', id) }
    await go('ui')
    await expect(page.getByTestId('coach')).toContainText(/Press a button/i); await expect(page.getByTestId('coach')).toContainText(/Fit/i)
    await go('radial')
    await expect(page.getByTestId('coach')).toContainText(/hold still/i); await expect(page.getByTestId('coach')).toContainText(/Fit/i)
  })

  test('palette rows: cmd-radial opens the menu, cmd-select-mode enters select mode', async ({ app, page }) => {
    await open(app)
    const ids = await seedThree(app)
    await page.keyboard.press('ControlOrMeta+k'); await expect(page.getByTestId('command-palette')).toBeVisible()
    await page.getByTestId('command-input').fill('radial')
    await expect(page.getByTestId('cmd-radial')).toBeVisible()
    await page.getByTestId('cmd-radial').click()
    await expect.poll(async () => (await app.state()).radial?.source).toBe('keyboard')
    await page.keyboard.press('Escape')
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByTestId('command-input').fill('select')
    await expect(page.getByTestId('cmd-select-mode')).toBeVisible()
    await page.getByTestId('cmd-select-mode').click()
    await expect.poll(async () => (await app.state()).selectMode).toBe(true)
    void ids
  })

  test('palette rows cmd-next-board / cmd-prev-board exist; with two boards next-board switches to the other one (and prev-board back)', async ({ app, page }) => {
    await open(app)
    const first = (await app.state()).boardId
    await page.evaluate(() => window.__hands.createBoard('Second'))
    const second = (await app.state()).boardId
    expect(second).not.toBe(first)
    for (const [row, term] of [['cmd-next-board', 'next board'], ['cmd-prev-board', 'previous board']] as const) {
      await page.keyboard.press('ControlOrMeta+k')
      await page.getByTestId('command-input').fill(term)
      await expect(page.getByTestId(row)).toBeVisible()
      await page.getByTestId(row).click()
      await expect.poll(async () => (await app.state()).boardId, row).not.toBe(row === 'cmd-next-board' ? second : first)
    }
  })

  test('hotkey R opens the radial (action radial, keys R); typing r in a text field does not', async ({ app, page }) => {
    await open(app)
    await page.getByTestId('btn-add').click(); await page.getByTestId('menu-add-url').click()
    await page.getByTestId('url-input').fill('r')
    expect((await app.state()).radial).toBeNull()
    await page.keyboard.press('Escape')
    await page.keyboard.press('r')
    expect((await app.state()).radial).not.toBeNull()
  })
})
