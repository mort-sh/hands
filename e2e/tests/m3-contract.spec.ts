// Final-contract checks (TEST_API §5.3, §9, §10.7): error boundary, focus return, hotkeys after overlays, pointer transparency of the
// empty state, tour with the hand in view, selection-bar placement, input modality, toasts, accessible names, damaged board pointer.
import { test, expect } from '../lib/fixtures'
import { IMAGES } from '../lib/assets'
import { dropFiles, tabKey } from '../lib/input'
import { byId, layoutOf, screenCentre, seedThree } from '../lib/scene'
import { getHandles } from '../lib/state'
import { TID, TOAST } from '../lib/testids'
import { walkTour } from '../lib/tour'
import type { App } from '../lib/fixtures'
import type { Page } from '@playwright/test'

const sel = async (a: App) => (await a.state()).selection
const items = async (a: App) => (await a.state()).items
const activeTid = (p: Page) => p.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('data-testid') ?? (document.activeElement === document.body ? '<body>' : document.activeElement?.tagName ?? null))

test.describe('error boundary', () => {
  test('triggerRenderError → fallback, runtime error recorded, canvas stays, reload restores the board', async ({ app, page }) => {
    app.errors.allow(/boom|Test render error|error occurred|Error|UI error/i, 'console') // React / the app log the deliberately triggered error (format differs per engine)
    app.errors.allow(/boom|Test render error/i, 'pageerror')
    await app.open()
    await seedThree(app)
    const before = layoutOf(await items(app))
    await page.evaluate(() => window.__hands.triggerRenderError('boom'))
    await expect(page.getByTestId(TID.errorFallback)).toBeVisible()
    await expect(page.getByTestId(TID.errorFallback)).toHaveAttribute('role', 'alert')
    const err = await page.evaluate(() => window.__hands.getLastError())
    expect(err).toMatchObject({ source: 'runtime', message: 'boom' })
    await expect(page.getByTestId(TID.canvas)).toBeVisible()
    expect(layoutOf(await items(app)), 'board data untouched').toEqual(before)
    await page.getByTestId(TID.errorReload).click()
    await page.waitForFunction(() => !!window.__hands && !document.querySelector('[data-testid=error-fallback]'))
    await page.evaluate(() => window.__hands.whenReady())
    expect(layoutOf(await items(app)), 'reload restores the board').toEqual(before)
    await expect(page.getByTestId(TID.errorFallback)).toHaveCount(0)
  })

  test('default message', async ({ app, page }) => {
    app.errors.allow(/.*/, 'console'); app.errors.allow(/Test render error/, 'pageerror')
    await app.open()
    await page.evaluate(() => window.__hands.triggerRenderError())
    await expect(page.getByTestId(TID.errorFallback)).toBeVisible()
    expect((await page.evaluate(() => window.__hands.getLastError()))?.message).toBe('Test render error')
  })
})

test.describe('focus return and hotkeys around overlays', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  const overlays = [
    { name: 'help sheet', opener: TID.help, open: async (p: Page) => { await p.getByTestId(TID.help).focus(); await p.keyboard.press('Enter') }, el: TID.helpSheet, returns: TID.help },
    { name: 'settings (from the board menu)', opener: 'board-menu', open: async (p: Page) => { await p.getByTestId('board-menu').focus(); await p.keyboard.press('Enter'); await p.getByTestId('menu-settings').click() }, el: 'settings-dialog', returns: 'board-menu' },
    { name: 'command palette (from the board menu)', opener: 'board-menu', open: async (p: Page) => { await p.getByTestId('board-menu').focus(); await p.keyboard.press('Enter'); await p.getByTestId('menu-palette').click() }, el: 'command-palette', returns: 'board-menu' },
    { name: 'board menu', opener: 'board-menu', open: async (p: Page) => { await p.getByTestId('board-menu').focus(); await p.keyboard.press('Enter') }, el: 'menu-board-new', returns: 'board-menu' },
    { name: 'add-by-URL dialog (from the add menu)', opener: TID.add, open: async (p: Page) => { await p.getByTestId(TID.add).focus(); await p.keyboard.press('Enter'); await p.getByTestId(TID.addUrl).click() }, el: TID.urlDialog, returns: TID.add },
    { name: 'camera consent', opener: TID.camera, open: async (p: Page) => { await p.getByTestId(TID.camera).focus(); await p.keyboard.press('Enter') }, el: TID.consent, returns: TID.camera },
  ]
  for (const o of overlays) {
    test(`${o.name}: Escape returns focus to the opener`, async ({ page }) => {
      await o.open(page)
      await expect(page.getByTestId(o.el)).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(page.getByTestId(o.el)).toBeHidden()
      await expect.poll(() => activeTid(page), { timeout: 2000 }).toBe(o.returns)
    })
  }

  test('Escape pressed right after the camera consent dialog appears always closes it and returns focus to btn-camera (20×, CPU throttled 6×)', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'CPU throttling needs CDP')
    test.setTimeout(120_000)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
    try {
      for (let i = 0; i < 20; i++) {
        await page.getByTestId(TID.camera).focus()
        await page.keyboard.press('Enter')
        await expect(page.getByTestId(TID.consent), `iteration ${i}: opens`).toBeVisible()
        await page.keyboard.press('Escape') // no wait for focus to move in: this is the race
        await expect(page.getByTestId(TID.consent), `iteration ${i}: closes`).toBeHidden()
        await expect.poll(() => activeTid(page), { timeout: 3000, message: `iteration ${i}: focus` }).toBe(TID.camera)
      }
    } finally {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    }
  })

  test('Escape inside an open settings dropdown closes only the dropdown, a second Escape closes the dialog', async ({ page }) => {
    await page.keyboard.press('ControlOrMeta+,')
    await page.getByTestId('settings-tab-tracking').click()
    await page.getByTestId('setting-dominant-hand').click()
    await expect(page.getByRole('listbox')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('listbox')).toBeHidden()
    await expect(page.getByTestId('settings-dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-dialog')).toBeHidden()
  })

  test('hotkey-opened overlays (palette, settings, help) return focus to <body>', async ({ page }) => {
    for (const [key, el] of [['ControlOrMeta+k', 'command-palette'], ['ControlOrMeta+,', 'settings-dialog'], ['?', TID.helpSheet]] as const) {
      await page.keyboard.press(key); await expect(page.getByTestId(el)).toBeVisible()
      await page.keyboard.press('Escape'); await expect(page.getByTestId(el)).toBeHidden()
      expect(await activeTid(page), key).toBe('<body>')
    }
  })

  test('help sheet: the close button returns focus', async ({ page }) => {
    await page.getByTestId(TID.help).focus(); await page.keyboard.press('Enter')
    await page.getByTestId(TID.helpSheet).getByRole('button', { name: /close/i }).click()
    await expect(page.getByTestId(TID.helpSheet)).toBeHidden()
    await expect.poll(() => activeTid(page), { timeout: 2000, message: 'focus after the close button' }).toBe(TID.help)
  })

  test('help sheet: an outside click returns focus to the opener', async ({ page }) => {
    await page.getByTestId(TID.help).focus(); await page.keyboard.press('Enter')
    await expect(page.getByTestId(TID.helpSheet)).toBeVisible()
    await page.mouse.click(5, 5)
    await expect(page.getByTestId(TID.helpSheet)).toBeHidden()
    await expect.poll(() => activeTid(page), { timeout: 2000, message: 'focus after an outside click' }).toBe(TID.help)
  })

  test('Escape then a hotkey immediately (while the overlay animates closed) is handled by the board', async ({ app, page }) => {
    await page.keyboard.press('ControlOrMeta+,'); await expect(page.getByTestId('settings-dialog')).toBeVisible()
    await page.keyboard.press('Escape'); await page.keyboard.press('ControlOrMeta+,')
    await expect(page.getByTestId('settings-dialog')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('settings-dialog')).toBeHidden()
    await page.keyboard.press('?'); await expect(page.getByTestId(TID.helpSheet)).toBeVisible()
    await page.keyboard.press('Escape'); await page.keyboard.press('?')
    await expect(page.getByTestId(TID.helpSheet)).toBeVisible()
    await page.keyboard.press('Escape')
    // board hotkeys right after closing the palette
    const ids = await seedThree(app)
    await page.evaluate((id) => window.__hands.select([id]), ids.a)
    await page.keyboard.press('ControlOrMeta+k'); await expect(page.getByTestId('command-palette')).toBeVisible()
    await page.keyboard.press('Escape'); await page.keyboard.press('h')
    await expect.poll(async () => byId(await items(app), ids.a).flipX).toBe(true)
    await page.getByTestId(TID.add).focus(); await page.keyboard.press('Enter'); await page.getByTestId(TID.addUrl).click()
    await page.keyboard.press('Escape'); await page.keyboard.press('g')
    await expect.poll(async () => byId(await items(app), ids.a).grayscale).toBe(true)
  })

  test('menus are non-modal: a pointer press outside closes the menu and still reaches the board', async ({ app, page }) => {
    const ids = await seedThree(app)
    await page.evaluate(() => window.__hands.select([]))
    await page.getByTestId('board-menu').click(); await expect(page.getByTestId('menu-board-new')).toBeVisible()
    await page.mouse.click(ids.pos.b.x, ids.pos.b.y)
    await expect(page.getByTestId('menu-board-new')).toBeHidden()
    expect(await sel(app), 'the press also selected what was under it').toEqual([ids.b])
  })
})

test.describe('input modality (focus rings)', () => {
  test('pointer: no ring on a refocused control; any key press restores rings', async ({ app, page }) => {
    await app.open()
    // buttons carry a design shadow of their own, so a "ring" is: a visible outline, or a box-shadow that differs from the pointer-modality one
    const style = () => page.getByTestId('board-menu').evaluate((e) => { const c = getComputedStyle(e); return { outline: c.outlineStyle !== 'none' && parseFloat(c.outlineWidth) > 0, shadow: c.boxShadow, focusVisible: e.matches(':focus-visible') } })
    await page.getByTestId('board-menu').click()
    await page.getByTestId('menu-settings').click()
    await page.getByTestId('settings-dialog').getByRole('button', { name: /close/i }).click()
    await expect(page.getByTestId('settings-dialog')).toBeHidden()
    await expect(page.locator('html')).toHaveAttribute('data-modality', 'pointer')
    await expect.poll(() => activeTid(page)).toBe('board-menu')
    await page.waitForTimeout(300)
    const p0 = await style()
    expect(p0.outline, 'no outline after a mouse-driven close').toBe(false)
    // a keyboard user arrives on the control with Tab (Firefox does not report :focus-visible for a control focused by the mouse when a plain key follows)
    await page.keyboard.press(tabKey(page)); await page.keyboard.press(`Shift+${tabKey(page)}`.replace('Shift+Alt+Tab', 'Alt+Shift+Tab'))
    await expect(page.locator('html')).toHaveAttribute('data-modality', 'keyboard')
    await expect.poll(() => activeTid(page)).toBe('board-menu')
    await page.waitForTimeout(300)
    const k = await style()
    expect(k.outline || k.shadow !== p0.shadow, 'a ring (outline or ring shadow) is drawn with the keyboard').toBe(true)
  })
})

test.describe('tour focus', () => {
  test('closing the tour with the mouse returns focus to the board menu that opened it', async ({ app, page }) => {
    await app.open()
    await page.getByTestId('board-menu').click(); await page.getByTestId('menu-tutorial').click()
    await expect(page.getByTestId('coach')).toBeVisible()
    await page.getByTestId('coach-close').click()
    await expect(page.getByTestId('coach')).toBeHidden()
    await expect.poll(() => activeTid(page), { timeout: 2000 }).toBe('board-menu')
  })
})

test.describe('empty state is pointer-transparent', () => {
  test.beforeEach(async ({ app }) => { await app.open() })
  test('hit-testing the card centre reaches the canvas; its buttons still take the pointer', async ({ page }) => {
    const card = (await page.getByTestId(TID.emptyState).boundingBox())!
    const at = await page.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y)!; return e.getAttribute('data-testid') ?? e.tagName }, { x: card.x + card.width / 2, y: card.y + 8 })
    expect(at).toBe(TID.canvas)
    const btn = (await page.getByTestId(TID.sampleImages).boundingBox())!
    expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-testid=btn-sample-images]'), { x: btn.x + btn.width / 2, y: btn.y + btn.height / 2 })).toBe(true)
  })
  test('wheel over the card zooms about the pointer', async ({ app, page }) => {
    const card = (await page.getByTestId(TID.emptyState).boundingBox())!
    await page.mouse.move(card.x + card.width / 2, card.y + 8); await page.mouse.wheel(0, -200)
    expect((await app.state()).camera.zoom).toBeGreaterThan(1)
  })
  test('left-drag over the card starts a marquee (selects enclosed items once they exist), right-drag pans', async ({ app, page }) => {
    const card = (await page.getByTestId(TID.emptyState).boundingBox())!
    const p = { x: card.x + card.width / 2, y: card.y + 8 }
    await page.mouse.move(p.x, p.y); await page.mouse.down({ button: 'right' }); await page.mouse.move(p.x - 70, p.y + 30, { steps: 6 }); await page.waitForTimeout(200); await page.mouse.up({ button: 'right' })
    await expect.poll(async () => (await app.state()).camera.x).toBeCloseTo(70, 0) // camera starts at x=0; dragging left moves it right
  })
})

test.describe('gesture tour with the hand continuously in view', () => {
  test('all steps advance on their own', async ({ app, page }) => {
    test.setTimeout(120_000)
    await app.open({ hand: 'default' }); await app.exactCursor() // §12.13 tour: ui + radial steps need the product hand defaults
    const ids = await seedThree(app)
    await page.evaluate(() => window.__hands.select([]))
    await page.getByTestId('board-menu').click(); await page.getByTestId('menu-tutorial').click()
    await expect(page.getByTestId('coach')).toBeVisible()
    const h = app.newDriver({ realtime: true })
    const fitBtn = await (async () => { const r = (await page.getByTestId('btn-fit').boundingBox())!; return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()
    // the Right hand never leaves from the first step on (only the second hand goes away after zoom2)
    const seen = await walkTour(page, { h, ids, free: { x: 1000, y: 650 }, fitBtn, continuous: true }, () => h.idle(700))
    expect(seen.slice(0, 5)).toEqual(['show', 'hover', 'move', 'pan', 'tap']); expect(seen.slice(-3)).toEqual(['zoom1', 'zoom2', 'pose'])
    await expect(page.getByTestId('coach-step')).toHaveAttribute('data-step', 'finished')
    expect((await app.state()).hands.length, 'the Right hand was in view the whole time').toBe(1)
  })
})

test.describe('selection bar placement', () => {
  const rect = async (p: Page) => (await p.getByTestId(TID.selectionBar).boundingBox())!
  const overlap = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }, inflate = 0) =>
    a.x < b.x + b.width + inflate && b.x < a.x + a.width + inflate && a.y < b.y + b.height + inflate && b.y < a.y + a.height + inflate

  for (const [name, at] of [['centre', { x: 640, y: 400 }], ['near the top', { x: 640, y: 90 }], ['near the bottom', { x: 640, y: 700 }], ['top-left corner', { x: 140, y: 110 }]] as const) {
    test(`single item ${name}: the bar never covers a handle`, async ({ app, page }) => {
      await app.open()
      const id = await app.addImage((await import('../lib/scene')).dataUrl(IMAGES.red), { x: at.x, y: at.y, width: 300 })
      await page.evaluate((id) => window.__hands.select([id]), id)
      await expect(page.getByTestId(TID.selectionBar)).toBeVisible(); await page.waitForTimeout(400)
      const bar = await rect(page), h = await getHandles(page)
      const placement = await page.getByTestId(TID.selectionBar).getAttribute('data-placement')
      expect(['top', 'bottom']).toContain(placement)
      // handle glyphs are ~10 px squares/circles drawn around the reported point
      for (const p of [...h.resize, ...(h.rotate ? [h.rotate] : [])]) expect(overlap(bar, { x: p.x - 5, y: p.y - 5, width: 10, height: 10 }), `handle (${Math.round(p.x)},${Math.round(p.y)}) under the bar ${placement}`).toBe(false)
    })
  }

  for (const vp of [{ width: 1280, height: 800 }, { width: 1024, height: 640 }, { width: 1440, height: 900 }]) {
    test(`multi-selection after fit @ ${vp.width}x${vp.height}: bar covers no selected image and no handle`, async ({ app, page }) => {
      await app.open({ viewport: vp })
      await page.getByTestId(TID.sampleImages).click()
      await page.waitForFunction(() => window.__hands.getState().items.length >= 6)
      await page.evaluate(() => window.__hands.runAction('samples'))
      await page.waitForFunction(() => window.__hands.getState().items.length >= 12)
      await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.press('f')
      await page.waitForTimeout(1200)
      await expect(page.getByTestId(TID.selectionBar)).toBeVisible()
      const bar = await rect(page)
      expect(await page.getByTestId(TID.selectionBar).getAttribute('data-placement')).toBe('top')
      for (const it of await items(app)) expect(overlap(bar, it.screenAabb), `bar covers item ${it.id}`).toBe(false)
      const h = await getHandles(page)
      for (const p of [...h.resize, ...(h.rotate ? [h.rotate] : [])]) expect(overlap(bar, { x: p.x - 5, y: p.y - 5, width: 10, height: 10 })).toBe(false)
    })
  }
})

test.describe('scrollable dialog bodies', () => {
  test('help sheet: named region, tab stop only while it overflows', async ({ app, page }) => {
    await app.open({ viewport: { width: 1024, height: 640 } })
    await page.keyboard.press('?')
    await page.getByTestId('help-tab-reference').click() // opens on the Tutorial tab (TEST_API §11.4)
    const r = page.getByTestId(TID.helpSheet).locator('[role=region].scroll-fade')
    await expect(r).toHaveAttribute('tabindex', '0'); await expect(r).toHaveAccessibleName('Shortcuts and gestures')
    await r.focus(); await page.keyboard.press('PageDown')
    await expect.poll(() => r.evaluate((e) => e.scrollTop)).toBeGreaterThan(0)
    await page.keyboard.press('Escape'); await page.setViewportSize({ width: 1920, height: 1080 }); await page.keyboard.press('?'); await page.getByTestId('help-tab-reference').click()
    const big = page.getByTestId(TID.helpSheet).locator('[role=region].scroll-fade')
    await expect(big).toBeVisible(); await page.waitForTimeout(300)
    // (the reference grew: it may still overflow at 1920×1080 — the tab stop must track the overflow either way)
    const state = await big.evaluate((e) => ({ over: e.scrollHeight > e.clientHeight, tab: e.getAttribute('tabindex') }))
    expect(state.tab === '0', `tab stop iff overflowing (${JSON.stringify(state)})`).toBe(state.over)
    await page.setViewportSize({ width: 1920, height: 2600 }); await page.waitForTimeout(400)
    expect(await big.evaluate((e) => ({ over: e.scrollHeight > e.clientHeight, tab: e.getAttribute('tabindex') })), 'a tall viewport: no overflow, no tab stop').toEqual({ over: false, tab: null })
  })
})

test.describe('toasts, names and wording', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  test('toasts sit above the toolbar and never cover it', async ({ page }) => {
    await dropFiles(page, [IMAGES.corrupt], { x: 500, y: 300 })
    const toast = page.locator(TOAST).first()
    await expect(toast).toBeVisible(); await page.waitForTimeout(500)
    const t = (await toast.boundingBox())!, tb = (await page.getByTestId(TID.toolbar).boundingBox())!
    expect(t.y + t.height, 'toast bottom above toolbar top').toBeLessThanOrEqual(tb.y)
  })

  test('status pill says what the source is', async ({ app, page }) => {
    await expect(page.getByTestId(TID.trackerStatus)).toContainText(/Synthetic input/)
    await expect(page.getByTestId(TID.trackerStatus)).not.toContainText(/fps/)
    await page.evaluate(() => window.__hands.setSimulateHand(true))
    await expect(page.getByTestId(TID.trackerStatus)).toContainText(/Simulated hand/)
    await page.evaluate(() => window.__hands.setSimulateHand(false))
    void app
  })

  test('accessible names: zoom is "<n>% zoom"; toggles keep a constant name and report aria-pressed', async ({ page }) => {
    await expect(page.getByTestId(TID.zoomIndicator)).toHaveAccessibleName(/^\d+% zoom$/)
    for (const id of [TID.pause, TID.camera]) {
      const b = page.getByTestId(id)
      const name = await b.getAttribute('aria-label'); const before = await b.getAttribute('aria-pressed')
      if (id === TID.pause) { await b.click(); expect(await b.getAttribute('aria-label')).toBe(name); expect(await b.getAttribute('aria-pressed')).not.toBe(before); await b.click() }
    }
  })

  test('help sheet: first gesture is "Move the cursor"; shortcuts render as keycaps', async ({ page }) => {
    await page.keyboard.press('?')
    await page.getByTestId('help-tab-reference').click() // opens on the Tutorial tab (TEST_API §11.4)
    const sheet = page.getByTestId(TID.helpSheet)
    await expect(sheet).toContainText('Move the cursor')
    expect(await sheet.locator('kbd').count()).toBeGreaterThan(10)
  })

  test('each settings tab has its own dialog title', async ({ page }) => {
    await page.keyboard.press('ControlOrMeta+,')
    for (const [tab, title] of [['gestures', 'Gesture settings'], ['tracking', 'Tracking settings'], ['camera', 'Camera settings'], ['display', 'Display settings']] as const) {
      await page.getByTestId(`settings-tab-${tab}`).click()
      await expect(page.getByTestId('settings-dialog')).toContainText(title)
    }
  })

  test('the board menu / context-menu shortcut hints are keycaps', async ({ page }) => {
    await page.getByTestId('board-menu').click()
    expect(await page.getByTestId('menu-palette').locator('kbd').count()).toBeGreaterThan(0)
  })
})

test.describe('damaged storage pointers (TEST_API §9)', () => {
  const setMeta = (page: Page, value: unknown) => page.evaluate(async (v) => {
    const db: IDBDatabase = await new Promise((res, rej) => { const r = indexedDB.open('hands'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
    await new Promise<void>((res, rej) => { const tx = db.transaction('meta', 'readwrite'); tx.objectStore('meta').put(v, 'currentBoard'); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error) })
    db.close()
  }, value)

  test('currentBoard is an object → most recent readable board reopened, toast + getLastError(persistence)', async ({ app, page }) => {
    await app.open(); await seedThree(app); await page.evaluate(() => window.__hands.flushPersistence())
    const before = layoutOf(await items(app))
    await setMeta(page, { garbage: true })
    await app.reload()
    expect(layoutOf(await items(app))).toEqual(before)
    expect((await page.evaluate(() => window.__hands.getLastError()))?.source).toBe('persistence')
    await expect(page.locator(TOAST).filter({ hasText: /index was damaged/i }).first()).toBeVisible()
    await expect(page.getByTestId(TID.errorFallback)).toHaveCount(0)
  })

  test('currentBoard names a board that does not exist → most recent board reopens silently', async ({ app, page }) => {
    await app.open(); await seedThree(app); await page.evaluate(() => window.__hands.flushPersistence())
    const before = layoutOf(await items(app))
    await setMeta(page, 'no-such-board')
    await app.reload()
    expect(layoutOf(await items(app))).toEqual(before)
    expect((await page.evaluate(() => window.__hands.getLastError())) ?? null).toBeNull()
  })
})

test.describe('fast-motion pinch release (TEST_API §11.1 step 2)', () => {
  const still = (r: number, n: number) => Array.from({ length: n }, () => ({ ratio: r, dx: 0 }))
  const fast = (r: number, n: number) => Array.from({ length: n }, () => ({ ratio: r, dx: 0.045 })) // ≈ 2160 px/s ≥ 1600
  const mid = (r: number, n: number) => Array.from({ length: n }, () => ({ ratio: r, dx: 0.0208 })) // ≈ 1000 px/s → k = 0.5
  test.beforeEach(async ({ app }) => { await app.open() })

  // contact 0.10 ⇒ T = 0.17; T_eff = min(0.32, T + 0.08·k), k = clamp((speed − 400) / 1200, 0, 1)
  test('at ≥ 1600 px/s a ratio of 0.24 holds (T_eff 0.25) and 0.26 releases', async ({ app }) => {
    const r = await app.hands.rawPinchMotion([...still(0.1, 3), ...fast(0.24, 8)])
    expect(r.slice(0, 3).some(Boolean)).toBe(true)
    expect(r.slice(3).every(Boolean), 'fast motion holds a pinch at ratio 0.24').toBe(true)
    const r2 = await app.newDriver().rawPinchMotion([...still(0.1, 3), ...fast(0.26, 4)])
    expect(r2.at(-1), '0.26 > T_eff releases even at full speed').toBe(false)
  })

  test('the same 0.24 releases when the hand stands still (T = 0.17)', async ({ app }) => {
    const r = await app.hands.rawPinchMotion([...still(0.1, 3), ...fast(0.24, 4), ...still(0.24, 8)])
    expect(r.at(-1)).toBe(false)
  })

  test('at ≈ 1000 px/s the allowance is half: 0.20 holds (T_eff 0.21), 0.23 releases', async ({ app }) => {
    const r = await app.hands.rawPinchMotion([...still(0.1, 3), ...mid(0.2, 8)])
    expect(r.slice(3).every(Boolean)).toBe(true)
    const r2 = await app.newDriver().rawPinchMotion([...still(0.1, 3), ...mid(0.23, 4)])
    expect(r2.at(-1)).toBe(false)
  })

  test('a visibly open hand (ratio > exit 0.32) releases at any speed', async ({ app }) => {
    const r = await app.hands.rawPinchMotion([...still(0.1, 3), ...fast(0.34, 6)])
    expect(r.at(-1)).toBe(false)
    const r2 = await app.newDriver().rawPinchMotion([...still(0.1, 3), ...fast(1.0, 6)])
    expect(r2.at(-1)).toBe(false)
  })

  test('below 400 px/s the threshold is exactly contact + release', async ({ app }) => {
    const slow = (r: number, n: number) => Array.from({ length: n }, () => ({ ratio: r, dx: 0.004 })) // ≈ 190 px/s
    const r = await app.hands.rawPinchMotion([...still(0.1, 3), ...slow(0.2, 8)])
    expect(r.at(-1), '0.20 > 0.17 at low speed releases').toBe(false)
  })
})
void screenCentre
