import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test as base, expect, type Page } from '@playwright/test'
import { getMapping, type Tuned } from './cursor'
import { HandDriver, type HandDriverOptions } from './hand-driver'
import { getState } from './state'
import type { AppState, DeepPartial, Tuning } from './types'

export interface HandsOptions {
  /** query string appended to the app URL, e.g. 'e2e=1&source=synthetic' */
  appQuery: string
  /**
   * WebKit only: run the test in a persistent (on-disk) browser context. Playwright's default WebKit context is ephemeral, and
   * WebKit cannot write Blobs to IndexedDB there ("Error preparing Blob/File data"), which breaks image persistence for reasons
   * unrelated to the app. Real Safari windows are persistent; a Safari *private* window behaves like the ephemeral context.
   */
  persistentContext: boolean
}

type Kind = 'pageerror' | 'console'
interface Captured { kind: Kind; text: string; allowed: boolean }
interface AllowRule { pattern: RegExp | string; kind?: Kind }

export interface ErrorTracker {
  /** everything captured (uncaught page errors + console.error), with allowlisted entries flagged */
  readonly all: ReadonlyArray<Captured>
  /** allow messages matching `pattern` (optionally only of one kind) from now on, including already captured ones */
  allow(pattern: RegExp | string, kind?: Kind): void
  /** remove captured entries matching pattern (e.g. after asserting that an expected error happened); returns count */
  consume(pattern: RegExp | string, kind?: Kind): number
  readonly unexpected: string[]
}

/**
 * The §12 hand features, forced OFF by `open()` (unless `hand: 'default'`) so that specs whose subject is something else keep measuring
 * the pre-§12 behaviour: the hand cursor does not operate the chrome, no radial menu, no kinetic pan, no edge auto-pan, no double pinch,
 * no drag dock, no regrab (a brief release ends the drag, as before §12.3.1), a new track may pinch at once, the second hand joins a two-hand gesture at once, and a pinching hand is kept for the
 * same grace as a hovering one. (The always-on §12 changes — still press, uiCursor clamp, two-hand target rule, modal swallowing — have no
 * switch; specs that depend on the old behaviour of those were updated.) New `m5-*` specs and the fuzz specs run on product defaults.
 */
export const HAND_LEGACY: DeepPartial<Tuning> = {
  handUi: { enabled: false },
  radial: { enabled: false, mouse: false },
  kinetic: { enabled: false },
  autoPan: { enabled: false },
  doublePinch: { enabled: false },
  dock: { enabled: false },
  regrab: { enabled: false },
  pinch: { minTrackMs: 0 },
  twoHand: { joinMs: 0, minTrackMs: 0 },
}

/** the product defaults of every key HAND_LEGACY switches off (for specs that open in legacy mode but need the real thing, e.g. fuzz) */
export const HAND_PRODUCT: DeepPartial<Tuning> = {
  handUi: { enabled: true },
  radial: { enabled: true, mouse: true },
  kinetic: { enabled: true },
  autoPan: { enabled: true },
  doublePinch: { enabled: true },
  dock: { enabled: true },
  regrab: { enabled: true },
  pinch: { minTrackMs: 100 },
  twoHand: { joinMs: 60, minTrackMs: 200 },
  pinchLostGraceMs: 400,
}

export interface OpenOptions {
  /** query string override (default: the project's appQuery) */
  query?: string
  /** clear the board + reset camera to (0,0,zoom 1) once ready (default true) */
  clear?: boolean
  viewport?: { width: number; height: number }
  /** wait for window.__hands + whenReady (default true) */
  ready?: boolean
  /**
   * Snapping (TEST_API §11.3) is ON by default in the app. `false` (the default here) turns it off via setTuning right after the
   * app is ready, so geometry tests whose subject is not snapping measure raw positions (the contract: with snapping off,
   * behaviour is identical to before). `true` turns it on explicitly; 'default' leaves the app's own default untouched.
   */
  snap?: boolean | 'default'
  /**
   * §12 hand features. `'legacy'` (the default here) forces them off with setTuning right after the app is ready (see HAND_LEGACY);
   * `'default'` leaves the product defaults untouched. An object is applied as an extra setTuning patch on top of the product defaults.
   */
  hand?: 'legacy' | 'default' | DeepPartial<Tuning>
}

export interface App {
  page: Page
  errors: ErrorTracker
  /** HandDriver bound to this page (fresh one after every open()/reload()) */
  hands: HandDriver
  newDriver(opts?: HandDriverOptions): HandDriver
  open(opts?: OpenOptions): Promise<void>
  reload(opts?: { ready?: boolean }): Promise<void>
  state(): Promise<AppState>
  /** wait two animation frames so DOM/canvas reflect state */
  settle(): Promise<void>
  addImage(src: string, opts?: { x?: number; y?: number; width?: number }): Promise<string>
  clear(): Promise<void>
  /** camera back to (0,0) @ zoom 1: world coords == viewport px */
  resetCamera(): Promise<void>
  /** disable cursor smoothing so cursor == pushed point exactly (TEST_API §5.1) */
  exactCursor(): Promise<void>
  /** the active cursor mapping, read from getTuning() (never hard-coded: the default active area changed in §12.2.1) */
  mapping(): Promise<Tuned>
  /** viewport centre in CSS px */
  readonly center: { x: number; y: number }
  viewport(): { width: number; height: number }
}

const matches = (text: string, r: AllowRule) => (typeof r.pattern === 'string' ? text.includes(r.pattern) : r.pattern.test(text))

/** Console noise that is environment, not app behaviour. Keep tiny and commented. */
const GLOBAL_ALLOWLIST: AllowRule[] = [
  // missing favicon in the preview build is not an app bug
  { pattern: /Failed to load resource: .*favicon/i, kind: 'console' },
  // MediaPipe's wasm runtime prints this informational line through console.error when the CPU delegate starts
  { pattern: /^INFO: Created TensorFlow Lite XNNPACK delegate for CPU/, kind: 'console' },
]

export const test = base.extend<HandsOptions & { app: App }>({
  appQuery: ['e2e=1&source=synthetic', { option: true }],
  persistentContext: [false, { option: true }],

  page: async ({ page, playwright, browserName, persistentContext, viewport, hasTouch, userAgent, deviceScaleFactor }, use) => {
    if (browserName !== 'webkit' || !persistentContext) { await use(page); return }
    const dir = mkdtempSync(join(tmpdir(), 'hands-e2e-webkit-'))
    const ctx = await playwright.webkit.launchPersistentContext(dir, {
      viewport, ...(hasTouch !== undefined ? { hasTouch } : {}), ...(userAgent ? { userAgent } : {}), ...(deviceScaleFactor ? { deviceScaleFactor } : {}),
    })
    const p = ctx.pages()[0] ?? (await ctx.newPage())
    await use(p)
    await ctx.close()
    rmSync(dir, { recursive: true, force: true })
  },

  app: async ({ page, appQuery, baseURL }, use, testInfo) => {
    const captured: Captured[] = []
    const rules: AllowRule[] = [...GLOBAL_ALLOWLIST]
    const record = (kind: Kind, text: string) => captured.push({ kind, text, allowed: rules.some((r) => (!r.kind || r.kind === kind) && matches(text, r)) })
    page.on('pageerror', (e) => record('pageerror', e.stack || `${e.name}: ${e.message}`))
    page.on('console', (m) => { if (m.type() === 'error') record('console', m.text()) })

    const errors: ErrorTracker = {
      get all() { return captured },
      allow(pattern, kind) {
        const r: AllowRule = kind ? { pattern, kind } : { pattern }
        rules.push(r)
        for (const c of captured) if ((!r.kind || r.kind === c.kind) && matches(c.text, r)) c.allowed = true
      },
      consume(pattern, kind) {
        let n = 0
        for (let i = captured.length - 1; i >= 0; i--) {
          const c = captured[i]!
          if ((!kind || kind === c.kind) && matches(c.text, { pattern })) { captured.splice(i, 1); n++ }
        }
        return n
      },
      get unexpected() { return captured.filter((c) => !c.allowed).map((c) => `[${c.kind}] ${c.text}`) },
    }

    let driverSeq = 0
    const mk = (opts?: HandDriverOptions) => new HandDriver(page, { seed: 1 + testInfo.workerIndex, startT: 1000 + driverSeq++ * 1_000_000, ...opts })
    const whenReady = async () => {
      await page.waitForFunction(() => !!window.__hands, undefined, { timeout: 30_000 })
      await page.evaluate(() => window.__hands.whenReady())
    }

    const app: App = {
      page,
      errors,
      hands: mk(),
      newDriver(opts) { const d = mk(opts); app.hands = d; return d },
      async open(o = {}) {
        if (o.viewport) await page.setViewportSize(o.viewport)
        await page.goto(`${baseURL ?? ''}/?${o.query ?? appQuery}`)
        if (o.ready ?? true) {
          await whenReady()
          if (o.snap !== 'default') await page.evaluate((on) => window.__hands.setTuning({ snap: { enabled: on } }), o.snap === true)
          const hand = o.hand ?? 'legacy'
          if (hand === 'legacy') await page.evaluate((p) => { const h = window.__hands; h.setTuning({ ...p, pinchLostGraceMs: h.getTuning().lostGraceMs }) }, HAND_LEGACY)
          else if (hand !== 'default') await page.evaluate((p) => window.__hands.setTuning(p), hand)
          if (o.clear ?? true) {
            await page.evaluate(() => { window.__hands.clearBoard(); window.__hands.setCamera({ x: 0, y: 0, zoom: 1 }) })
            await app.settle()
          }
        }
        app.newDriver()
      },
      async reload(o = {}) {
        await page.reload()
        if (o.ready ?? true) await whenReady()
        app.newDriver()
      },
      state: () => getState(page),
      settle: () => page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))),
      addImage: (src, o) => page.evaluate(([src, o]) => window.__hands.addImage(src as string, o as { x?: number; y?: number; width?: number } | undefined), [src, o] as const),
      clear: async () => { await page.evaluate(() => window.__hands.clearBoard()); await app.settle() },
      resetCamera: async () => { await page.evaluate(() => window.__hands.setCamera({ x: 0, y: 0, zoom: 1 })); await app.settle() },
      mapping: () => getMapping(page),
      exactCursor: async () => { await page.evaluate(() => window.__hands.setTuning({ smoothing: { enabled: false } })) },
      get center() { const v = page.viewportSize() ?? { width: 1280, height: 800 }; return { x: v.width / 2, y: v.height / 2 } },
      viewport: () => page.viewportSize() ?? { width: 1280, height: 800 },
    }

    await use(app)

    // any uncaught page error / console.error that was not explicitly allowed fails the test
    expect.soft(errors.unexpected, 'uncaught page errors / console.error during test').toEqual([])
  },
})

export { expect }
