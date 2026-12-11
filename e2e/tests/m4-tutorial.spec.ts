// Tutorial tab of the help sheet (TEST_API §11.4).
import AxeBuilder from '@axe-core/playwright'
import { test, expect } from '../lib/fixtures'
import { TID } from '../lib/testids'
import type { Page } from '@playwright/test'

const CARDS = ['add-images', 'camera', 'cursor', 'pinch', 'buttons', 'radial', 'two-hands', 'poses', 'snapping'] // §12.13: 9 cards (buttons + radial are new)
const HELP_TAB = 'hands.helpTab'

const activeTid = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('data-testid') ?? (document.activeElement === document.body ? '<body>' : document.activeElement?.tagName ?? null))
const tabSelected = (page: Page, which: 'tutorial' | 'reference') => expect(page.getByTestId(`help-tab-${which}`)).toHaveAttribute('aria-selected', 'true')

async function axeScan(page: Page, label: string) {
  await page.evaluate(() => Promise.race([Promise.all(document.getAnimations().filter((a) => a.timeline === document.timeline && a.effect?.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))), new Promise((r) => setTimeout(r, 5000))]))
  await page.waitForTimeout(300)
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()
  const summary = results.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 5).map((n) => n.target.join(' ')) }))
  await test.info().attach(`axe-${label}`, { body: JSON.stringify(summary, null, 2), contentType: 'application/json' })
  const blocking = results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious')
  expect(blocking.map((v) => `${v.id}: ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`), `axe ${label}: critical/serious violations`).toEqual([])
}

test.describe('help sheet: tutorial tab', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  test('opens on the Tutorial tab by default (both ? and the toolbar button)', async ({ page }) => {
    await page.keyboard.press('?')
    await expect(page.getByTestId(TID.helpSheet)).toBeVisible()
    await tabSelected(page, 'tutorial')
    await expect(page.getByTestId('tutorial')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId(TID.helpSheet)).toBeHidden()
    await page.getByTestId(TID.help).click()
    await tabSelected(page, 'tutorial')
    await expect(page.getByTestId('tutorial')).toBeVisible()
  })

  test('the tabs are "Tutorial" (first) and "Gestures & shortcuts"; arrow keys switch between them', async ({ page }) => {
    await page.keyboard.press('?')
    const tabs = page.getByTestId(TID.helpSheet).getByRole('tab')
    await expect(tabs).toHaveCount(2)
    await expect(tabs.nth(0)).toHaveAttribute('data-testid', 'help-tab-tutorial')
    await expect(tabs.nth(0)).toHaveText(/Tutorial/)
    await expect(tabs.nth(1)).toHaveAttribute('data-testid', 'help-tab-reference')
    await expect(tabs.nth(1)).toHaveText(/Gestures\s*&\s*shortcuts/)
    await page.getByTestId('help-tab-tutorial').focus()
    await page.keyboard.press('ArrowRight')
    await tabSelected(page, 'reference')
    await page.keyboard.press('ArrowLeft')
    await tabSelected(page, 'tutorial')
  })

  test('the reference tab shows the previous content (Move the cursor, keycaps)', async ({ page }) => {
    await page.keyboard.press('?')
    await page.getByTestId('help-tab-reference').click()
    await tabSelected(page, 'reference')
    const sheet = page.getByTestId(TID.helpSheet)
    await expect(sheet).toContainText('Move the cursor')
    expect(await sheet.locator('kbd').count()).toBeGreaterThan(10)
    await expect(page.getByTestId('tutorial')).toBeHidden()
  })

  test('remembers the last tab (localStorage hands.helpTab), across close/reopen and reload', async ({ app, page }) => {
    await page.keyboard.press('?')
    await page.getByTestId('help-tab-reference').click()
    expect(await page.evaluate((k) => localStorage.getItem(k), HELP_TAB)).toBe('reference')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId(TID.helpSheet)).toBeHidden()
    await page.keyboard.press('?')
    await tabSelected(page, 'reference')
    await app.reload()
    await page.keyboard.press('?')
    await tabSelected(page, 'reference')
    await page.getByTestId('help-tab-tutorial').click()
    expect(await page.evaluate((k) => localStorage.getItem(k), HELP_TAB)).toBe('tutorial')
    await page.keyboard.press('Escape')
    await page.keyboard.press('?')
    await tabSelected(page, 'tutorial')
  })

  test('setting localStorage hands.helpTab = reference before load opens the reference tab', async ({ app, page }) => {
    await page.evaluate((k) => localStorage.setItem(k, 'reference'), HELP_TAB)
    await app.reload()
    await page.keyboard.press('?')
    await tabSelected(page, 'reference')
  })

  test('M3: 9 tutorial cards in the documented order, each with a heading, copy and an aria-hidden SVG illustration', async ({ page }) => {
    await page.keyboard.press('?')
    const cards = page.getByTestId('tutorial-card')
    await expect(cards).toHaveCount(9)
    expect(await cards.evaluateAll((els) => els.map((e) => e.getAttribute('data-card')))).toEqual(CARDS)
    for (const [i, id] of CARDS.entries()) {
      const c = cards.nth(i)
      await expect(c.getByRole('heading'), `${id}: heading`).toHaveCount(1)
      expect((await c.getByRole('heading').innerText()).trim().length, `${id}: heading text`).toBeGreaterThan(2)
      const text = (await c.innerText()).replace((await c.getByRole('heading').innerText()), '').trim()
      expect(text.length, `${id}: copy`).toBeGreaterThan(10)
      const svg = c.locator('svg[aria-hidden="true"]')
      expect(await svg.count(), `${id}: aria-hidden inline SVG`).toBeGreaterThanOrEqual(1)
    }
  })

  test('the interactive tour button closes the sheet and opens the gesture tour; closing the tour returns focus to the opener', async ({ page }) => {
    await page.getByTestId(TID.help).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('tutorial-start-tour')).toBeVisible()
    await expect(page.getByTestId('tutorial-start-tour')).toHaveText(/Start the interactive tour/i)
    await page.getByTestId('tutorial-start-tour').click()
    await expect(page.getByTestId(TID.helpSheet)).toBeHidden()
    await expect(page.getByTestId('coach')).toBeVisible()
    await page.getByTestId('coach-close').click()
    await expect(page.getByTestId('coach')).toBeHidden()
    await expect.poll(() => activeTid(page), { timeout: 2000, message: 'focus after the tour closes' }).toBe(TID.help)
  })

  test('the tour opened from the sheet is the same tour as the board-menu one (first step "show")', async ({ page }) => {
    await page.keyboard.press('?')
    await page.getByTestId('tutorial-start-tour').click()
    await expect(page.getByTestId('coach-step')).toHaveAttribute('data-step', 'show')
  })
})

test.describe('other entry points', () => {
  test.beforeEach(async ({ app }) => { await app.open() })

  test('empty-state "How it works" opens the sheet on the Tutorial tab (even if the last tab was the reference)', async ({ app, page }) => {
    await page.evaluate((k) => localStorage.setItem(k, 'reference'), HELP_TAB)
    await app.reload()
    await expect(page.getByTestId(TID.emptyState)).toBeVisible()
    await page.getByTestId('empty-how-it-works').click()
    await expect(page.getByTestId(TID.helpSheet)).toBeVisible()
    await tabSelected(page, 'tutorial')
    await expect(page.getByTestId('tutorial')).toBeVisible()
  })

  test('command palette: cmd-quick-tutorial opens the sheet on the Tutorial tab', async ({ app, page }) => {
    await page.evaluate((k) => localStorage.setItem(k, 'reference'), HELP_TAB)
    await app.reload()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByTestId('command-input').fill('tutorial')
    const cmd = page.getByTestId('cmd-quick-tutorial')
    await expect(cmd).toBeVisible()
    await expect(cmd).toContainText(/Tutorial\s*[—–-]\s*quick start/i)
    await cmd.click()
    await expect(page.getByTestId(TID.helpSheet)).toBeVisible()
    await tabSelected(page, 'tutorial')
  })

  test('runAction(quick-tutorial) opens it; listActions: quick-tutorial is in group Help', async ({ page }) => {
    const a = (await page.evaluate(() => window.__hands.listActions())).find((x) => x.id === 'quick-tutorial')
    expect(a).toMatchObject({ group: 'Help' })
    expect(a!.label).toMatch(/Tutorial\s*[—–-]\s*quick start/i)
    await page.evaluate(() => window.__hands.runAction('quick-tutorial'))
    await expect(page.getByTestId(TID.helpSheet)).toBeVisible()
    await tabSelected(page, 'tutorial')
  })

  test('the old tutorial action is relabelled "Interactive gesture tour" (palette, board menu, listActions) and still opens the tour', async ({ page }) => {
    const a = (await page.evaluate(() => window.__hands.listActions())).find((x) => x.id === 'tutorial')
    expect(a!.label).toBe('Interactive gesture tour')
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByTestId('command-input').fill('interactive')
    await expect(page.getByTestId('cmd-tutorial')).toContainText('Interactive gesture tour')
    await page.getByTestId('cmd-tutorial').click()
    await expect(page.getByTestId('coach')).toBeVisible()
    await page.getByTestId('coach-close').click()
    await page.getByTestId('board-menu').click()
    await expect(page.getByTestId('menu-tutorial')).toContainText('Interactive gesture tour')
    await page.getByTestId('menu-tutorial').click()
    await expect(page.getByTestId('coach')).toBeVisible()
  })
})

for (const vp of [{ width: 1280, height: 800 }, { width: 1024, height: 640 }]) {
  test(`axe: tutorial tab @ ${vp.width}x${vp.height}`, async ({ app, page }) => {
    await app.open({ viewport: vp })
    await page.getByTestId(TID.help).click()
    await expect(page.getByTestId('tutorial')).toBeVisible()
    await axeScan(page, `tutorial-${vp.width}x${vp.height}`)
  })
}

test.describe('illustrations and motion', () => {
  /** running CSS/WAAPI animations inside the tutorial panel, plus SMIL animation elements that are not paused */
  const motion = (page: Page) => page.getByTestId('tutorial').evaluate((root) => {
    const css = root.getAnimations({ subtree: true }).filter((a) => a.playState === 'running').length
    const svgs = [...root.querySelectorAll('svg')] as SVGSVGElement[]
    const smil = svgs.filter((s) => s.querySelector('animate, animateTransform, animateMotion') && !s.animationsPaused()).length
    return { css, smil, svgs: svgs.length }
  })

  test('with normal motion the illustrations loop', async ({ app, page }) => {
    await app.open()
    await page.keyboard.press('?')
    await expect(page.getByTestId('tutorial')).toBeVisible()
    await page.waitForTimeout(400)
    const m = await motion(page)
    expect(m.svgs).toBeGreaterThanOrEqual(7)
    expect(m.css + m.smil, 'at least one running illustration animation').toBeGreaterThan(0)
  })

  test.describe('prefers-reduced-motion: reduce', () => {
    test.use({ reducedMotion: 'reduce' })
    test('illustrations are static: no running animations, no unpaused SMIL', async ({ app, page }) => {
      await app.open()
      await page.keyboard.press('?')
      await expect(page.getByTestId('tutorial')).toBeVisible()
      await page.waitForTimeout(800)
      expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true)
      const m = await motion(page)
      expect(m.svgs).toBeGreaterThanOrEqual(7)
      expect(m.css, 'no running CSS/WAAPI animation in the tutorial').toBe(0)
      expect(m.smil, 'no running SMIL animation in the tutorial').toBe(0)
    })
  })
})
