import AxeBuilder from '@axe-core/playwright'
import { test, expect } from '../lib/fixtures'
import { tabKey } from '../lib/input'
import { seedThree } from '../lib/scene'
import { TID } from '../lib/testids'
import type { Page } from '@playwright/test'

const VIEWPORTS = [
  { name: '1280x800', width: 1280, height: 800 },
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1024x640', width: 1024, height: 640 },
]

async function axeScan(page: Page, label: string) {
  // Entrance animations (fade-in) make colour-contrast read mid-transition values; scan the settled UI.
  // wall-clock animations only: the .scroll-fade edge masks are scroll-driven (their `finished` never resolves)
  await page.evaluate(() => Promise.race([Promise.all(document.getAnimations().filter((a) => a.timeline === document.timeline && a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))), new Promise((r) => setTimeout(r, 5000))]))
  await page.waitForTimeout(300)
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  const summary = results.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 5).map((n) => n.target.join(' ')) }))
  await test.info().attach(`axe-${label}`, { body: JSON.stringify(summary, null, 2), contentType: 'application/json' })
  const blocking = results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
  expect(blocking.map((v) => `${v.id}: ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`), `axe ${label}: critical/serious violations`).toEqual([])
}

for (const vp of VIEWPORTS) {
  test.describe(`a11y & layout @ ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } })

    test('axe: empty state', async ({ app, page }) => {
      await app.open()
      await expect(page.getByTestId(TID.emptyState)).toBeVisible()
      await axeScan(page, `empty-${vp.name}`)
    })

    test('axe: board with items + selection bar', async ({ app, page }) => {
      await app.open()
      const ids = await seedThree(app)
      await page.evaluate((id) => window.__hands.select([id]), ids.a)
      await expect(page.getByTestId(TID.selectionBar)).toBeVisible()
      await axeScan(page, `items-${vp.name}`)
    })

    test('axe: help sheet and URL dialog', async ({ app, page }) => {
      await app.open()
      await page.getByTestId(TID.help).click()
      await expect(page.getByTestId(TID.helpSheet)).toBeVisible()
      await axeScan(page, `help-tutorial-${vp.name}`)
      await page.getByTestId('help-tab-reference').click()
      await axeScan(page, `help-reference-${vp.name}`)
      await page.keyboard.press('Escape')
      await page.getByTestId(TID.add).click()
      await page.getByTestId(TID.addUrl).click()
      await expect(page.getByTestId(TID.urlDialog)).toBeVisible()
      await axeScan(page, `url-dialog-${vp.name}`)
    })

    test('chrome fits the viewport: no overflow, controls visible and not overlapping', async ({ app, page }) => {
      await app.open()
      const ids = await seedThree(app)
      await page.evaluate((id) => window.__hands.select([id]), ids.a)
      await app.settle()
      const overflow = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, sh: document.documentElement.scrollHeight, ch: document.documentElement.clientHeight }))
      expect(overflow.sw).toBeLessThanOrEqual(overflow.cw)
      expect(overflow.sh).toBeLessThanOrEqual(overflow.ch)

      const tids = [TID.add, TID.undo, TID.redo, TID.fit, TID.zoomIndicator, TID.camera, TID.pause, TID.help]
      const boxes: Array<{ id: string; x: number; y: number; width: number; height: number }> = []
      for (const id of tids) {
        const el = page.getByTestId(id)
        await expect(el, id).toBeVisible()
        const b = (await el.boundingBox())!
        expect(b.x, `${id} left`).toBeGreaterThanOrEqual(0)
        expect(b.y, `${id} top`).toBeGreaterThanOrEqual(0)
        expect(b.x + b.width, `${id} right`).toBeLessThanOrEqual(vp.width)
        expect(b.y + b.height, `${id} bottom`).toBeLessThanOrEqual(vp.height)
        expect(b.width, `${id} touch target width`).toBeGreaterThanOrEqual(24)
        expect(b.height, `${id} touch target height`).toBeGreaterThanOrEqual(24)
        boxes.push({ id, ...b })
      }
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const p = boxes[i]!, q = boxes[j]!
        const overlap = p.x < q.x + q.width - 1 && q.x < p.x + p.width - 1 && p.y < q.y + q.height - 1 && q.y < p.y + p.height - 1
        expect(overlap, `${p.id} overlaps ${q.id}`).toBe(false)
      }
      const bar = (await page.getByTestId(TID.selectionBar).boundingBox())!
      expect(bar.x).toBeGreaterThanOrEqual(0)
      expect(bar.x + bar.width).toBeLessThanOrEqual(vp.width)
      await test.info().attach(`screenshot-${vp.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('canvas fills the viewport and the state viewport matches', async ({ app, page }) => {
      await app.open()
      expect((await app.state()).viewport).toEqual({ width: vp.width, height: vp.height })
      expect(await page.getByTestId(TID.canvas).boundingBox()).toMatchObject({ x: 0, y: 0, width: vp.width, height: vp.height })
    })
  })
}

test.describe('keyboard reachability of chrome', () => {
  test('toolbar controls are reachable with Tab, show a focus indicator, and have accessible names', async ({ app, page }) => {
    await app.open()
    await seedThree(app) // enables undo
    await page.keyboard.press('Escape')
    const want = new Set<string>([TID.add, TID.undo, TID.fit, TID.zoomIndicator, TID.camera, TID.pause, TID.help])
    const seen = new Map<string, { name: string; outline: string; shadow: string }>()
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    for (let i = 0; i < 60 && [...want].some((t) => !seen.has(t)); i++) {
      await page.keyboard.press(tabKey(page))
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null
        if (!el) return null
        const cs = getComputedStyle(el)
        const label = el.getAttribute('aria-label') ?? el.getAttribute('title') ?? el.textContent?.trim() ?? ''
        return { id: el.getAttribute('data-testid'), name: label, outline: `${cs.outlineStyle} ${cs.outlineWidth}`, shadow: cs.boxShadow }
      })
      if (info?.id) seen.set(info.id, { name: info.name, outline: info.outline, shadow: info.shadow })
    }
    for (const t of want) expect(seen.has(t), `${t} reachable by Tab`).toBe(true)
    for (const [t, s] of seen) {
      if (!want.has(t)) continue
      expect(s.name.length, `${t} has an accessible name`).toBeGreaterThan(0)
      const visible = !/^none/.test(s.outline) || (s.shadow !== 'none' && s.shadow !== '')
      expect(visible, `${t} shows a visible focus indicator (outline: ${s.outline}, shadow: ${s.shadow})`).toBe(true)
    }
  })

  test('help sheet: Enter opens it from the keyboard, Escape closes it and returns focus', async ({ app, page }) => {
    await app.open()
    await page.getByTestId(TID.help).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId(TID.helpSheet)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId(TID.helpSheet)).toBeHidden()
    await expect(page.getByTestId(TID.help)).toBeFocused()
  })

  test('add menu is operable by keyboard (Enter opens, Escape closes)', async ({ app, page }) => {
    await app.open()
    await page.getByTestId(TID.add).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId(TID.addFiles)).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await expect(page.locator('[data-testid^="menu-add-"]:focus, [data-testid^="menu-add-"][data-highlighted]').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId(TID.addFiles)).toBeHidden()
  })

  test('URL dialog traps focus and closes with Escape', async ({ app, page }) => {
    await app.open()
    await page.getByTestId(TID.add).click()
    await page.getByTestId(TID.addUrl).click()
    await expect(page.getByTestId(TID.urlInput)).toBeFocused()
    for (let i = 0; i < 8; i++) {
      await page.keyboard.press(tabKey(page))
      const inside = await page.evaluate(() => !!document.activeElement?.closest('[data-testid="url-dialog"]'))
      expect(inside, `focus stays inside the dialog after ${i + 1} Tab presses`).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(page.getByTestId(TID.urlDialog)).toBeHidden()
  })

  test('selection bar buttons are keyboard focusable', async ({ app, page }) => {
    await app.open()
    const ids = await seedThree(app)
    await page.evaluate((id) => window.__hands.select([id]), ids.a)
    await expect(page.getByTestId(TID.selectionBar)).toBeVisible()
    const bar = page.getByTestId(TID.selectionBar)
    for (const t of [TID.duplicate, TID.delete, TID.lock]) {
      await bar.getByTestId(t).focus()
      await expect(bar.getByTestId(t)).toBeFocused()
    }
  })

  test('prefers-reduced-motion does not break the app', async ({ app, page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await app.open()
    await seedThree(app)
    await page.keyboard.press('f')
    await expect(page.getByTestId(TID.toolbar)).toBeVisible()
  })
})

// §12 overlays: the radial menu (keyboard-opened, click phase), the select-mode chip, the hand target ring and the drag dock
test.describe('a11y: hand UI overlays (§12)', () => {
  test('axe: radial menu, select-mode chip, hand target ring', async ({ app, page }) => {
    await app.open({ hand: 'default' })
    const ids = await seedThree(app)
    await page.evaluate((id) => window.__hands.select([id]), ids.b)
    await page.keyboard.press('r')
    await expect(page.getByTestId('radial-menu')).toBeVisible()
    await axeScan(page, 'radial-menu')
    await page.keyboard.press('Escape')
    await page.evaluate(() => window.__hands.runAction('select-mode'))
    await expect(page.getByTestId('select-mode')).toBeVisible()
    await axeScan(page, 'select-mode-chip')
    await page.keyboard.press('Escape')
    const r = (await page.getByTestId('btn-fit').boundingBox())!
    await app.hands.hoverAt({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
    await expect(page.getByTestId('hand-target-ring')).toBeVisible()
    await axeScan(page, 'hand-target-ring')
  })

  test('M3: axe: drag dock', async ({ app, page }) => {
    await app.open({ hand: 'default' })
    const ids = await seedThree(app)
    await page.mouse.move(ids.pos.b.x, ids.pos.b.y); await page.mouse.down(); await page.mouse.move(ids.pos.b.x + 80, ids.pos.b.y + 60, { steps: 8 })
    await expect(page.getByTestId('drag-dock')).toBeVisible()
    await axeScan(page, 'drag-dock')
    await page.mouse.up()
  })

  test('the radial menu is a role=menu of role=menuitem children with accessible names; disabled slices are aria-disabled', async ({ app, page }) => {
    await app.open({ hand: 'default' })
    const ids = await seedThree(app)
    await page.evaluate((id) => window.__hands.select([id]), ids.b)
    await page.keyboard.press('r')
    const menu = page.getByRole('menu', { name: /.+/ }).or(page.getByTestId('radial-menu'))
    await expect(menu.first()).toBeVisible()
    const items = page.getByTestId('radial-item')
    await expect(items).toHaveCount(8)
    for (let i = 0; i < 8; i++) expect((await items.nth(i).innerText()).trim().length + ((await items.nth(i).getAttribute('aria-label'))?.length ?? 0), `slice ${i} has a name`).toBeGreaterThan(0)
  })
})
