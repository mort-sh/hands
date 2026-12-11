// Helpers for the hand-operates-chrome tests (TEST_API §12.2): where a control is, did the hand target it, what events reached it.
import { expect, type Page } from '@playwright/test'
import type { App } from './fixtures'
import type { Pt } from './hand-driver'
import type { ChromeTarget, HandUiState, Rect } from './types'

/** the pointer id every hand-dispatched pointer event carries (TEST_API §12.2.3) */
export const HAND_POINTER_ID = 0x48414e44

export const handUiState = (page: Page): Promise<HandUiState> => page.evaluate(() => window.__hands.getState().handUi)
export const chromeTargets = (page: Page): Promise<ChromeTarget[]> => page.evaluate(() => window.__hands.getChromeTargets())

/** wait for layout to settle after something opened (two animation frames + the 150 ms enter animation of Radix content) */
export async function settleLayout(page: Page, ms = 220) {
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
  await page.waitForTimeout(ms)
}

/** bring a control inside a scrollable dialog / list into the viewport (test setup) and wait until its box stops moving (scrolling may animate) */
async function stableBox(loc: ReturnType<Page['locator']>): Promise<Rect | null> {
  await loc.scrollIntoViewIfNeeded()
  let prev = await loc.boundingBox()
  for (let i = 0; i < 30; i++) {
    await loc.page().waitForTimeout(60)
    const now = await loc.boundingBox()
    if (prev && now && now.x === prev.x && now.y === prev.y) return now
    prev = now
  }
  return prev
}

export async function rectOf(page: Page, testid: string, nth = 0): Promise<Rect> {
  const loc = page.getByTestId(testid).nth(nth)
  await expect(loc, `${testid} visible`).toBeVisible()
  const r = await stableBox(loc)
  if (!r) throw new Error(`no bounding box for ${testid}`)
  return r
}
export const centreOf = async (page: Page, testid: string, nth = 0): Promise<Pt> => {
  const r = await rectOf(page, testid, nth)
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}
/** centre of the first element matching a Playwright-role locator string via a callback (for controls without a testid) */
export async function centreOfLocator(loc: ReturnType<Page['locator']>): Promise<Pt> {
  await expect(loc).toBeVisible()
  const r = await stableBox(loc)
  if (!r) throw new Error('no bounding box')
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}

/** park the (open) hand over `testid`'s centre and wait until the UI pointer targets it */
export async function hoverTestid(app: App, testid: string, o: { nth?: number; settleMs?: number } = {}): Promise<Pt> {
  const c = await centreOf(app.page, testid, o.nth ?? 0)
  await app.hands.hoverAt(c, { settleMs: o.settleMs ?? 200 })
  return c
}

/** hover + a pinch tap on `testid` (a hand click). Returns the point that was clicked. */
export async function handClick(app: App, testid: string, o: { nth?: number; holdMs?: number } = {}): Promise<Pt> {
  const c = await centreOf(app.page, testid, o.nth ?? 0)
  await app.hands.pinchClick(c, { holdMs: o.holdMs ?? 90 })
  return c
}

/** hand-dispatched DOM events recorded by recordEvents() */
export interface EventRec { type: string; testid: string | null; tag: string; pointerId: number | null; pointerType: string | null; detail: number; trusted: boolean; x: number; y: number; defaultPrevented: boolean }
const EVENT_TYPES = ['pointerover', 'pointerenter', 'pointerout', 'pointerleave', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'mouseover', 'mouseout', 'mousedown', 'mousemove', 'mouseup', 'click']

/** Start recording pointer/mouse/click events at the document (capture). Playwright's own mouse events are trusted; the hand's are not. */
export async function recordEvents(page: Page): Promise<void> {
  await page.evaluate((types) => {
    const w = window as unknown as { __recEvents?: unknown[]; __recInstalled?: boolean }
    w.__recEvents = []
    if (w.__recInstalled) return
    w.__recInstalled = true
    for (const type of types) {
      document.addEventListener(type, (e) => {
        const t = e.target as Element | null
        const pe = e as PointerEvent
        w.__recEvents!.push({
          type, testid: t?.closest?.('[data-testid]')?.getAttribute('data-testid') ?? null, tag: t?.tagName ?? '',
          pointerId: typeof pe.pointerId === 'number' ? pe.pointerId : null, pointerType: pe.pointerType ?? null,
          detail: (e as MouseEvent).detail ?? 0, trusted: e.isTrusted, x: (e as MouseEvent).clientX, y: (e as MouseEvent).clientY, defaultPrevented: e.defaultPrevented,
        })
      }, true)
    }
  }, EVENT_TYPES)
}
/** recorded events dispatched by the hand (untrusted), optionally of one type */
export const handEvents = (page: Page, type?: string): Promise<EventRec[]> =>
  page.evaluate((type) => ((window as unknown as { __recEvents?: EventRec[] }).__recEvents ?? []).filter((e) => !e.trusted && (!type || e.type === type)), type ?? null)
export const clearEvents = (page: Page) => page.evaluate(() => { (window as unknown as { __recEvents?: unknown[] }).__recEvents = [] })

/** names of the elements (by testid) that received `type` from the hand, in order */
export const handEventTargets = async (page: Page, type: string) => (await handEvents(page, type)).map((e) => e.testid)

/** the nearest base-layer chrome target to a point and its distance (the contract's magnet rule, evaluated from getChromeTargets) */
export function nearestTarget(targets: ChromeTarget[], p: Pt, layer: ChromeTarget['layer'] = 'base') {
  let best: { t: ChromeTarget; d: number } | null = null
  for (const t of targets) {
    if (t.layer !== layer) continue
    const r = t.rect
    const d = Math.hypot(Math.max(r.x - p.x, 0, p.x - (r.x + r.width)), Math.max(r.y - p.y, 0, p.y - (r.y + r.height)))
    if (!best || d < best.d) best = { t, d }
  }
  return best
}
