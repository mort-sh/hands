import { expect, type Page } from '@playwright/test'
import { basename } from 'node:path'
import { mimeOf, readAsset } from './assets'
import { TID } from './testids'
import type { Pt } from './hand-driver'

interface Payload { name: string; type: string; b64: string }
/** `type` overrides the MIME type of every file ('' = an unknown/empty MIME type, as some OS drags produce). */
const payloads = (paths: string[], type?: string): Payload[] => paths.map((p) => ({ name: basename(p), type: type ?? mimeOf(p), b64: readAsset(p).toString('base64') }))

/**
 * Real DOM drag-and-drop of files: dispatches dragenter/dragover/drop with a DataTransfer holding real File objects at
 * the given viewport point (default: viewport centre), targeting whatever element is there.
 */
export async function dropFiles(page: Page, paths: string[], at?: Pt, opts: { type?: string } = {}) {
  await page.evaluate(({ files, at }) => {
    const dt = new DataTransfer()
    for (const f of files) {
      const bin = atob(f.b64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      dt.items.add(new File([bytes], f.name, { type: f.type }))
    }
    const x = at?.x ?? innerWidth / 2, y = at?.y ?? innerHeight / 2
    const target = document.elementFromPoint(x, y) ?? document.body
    const fire = (type: string) => target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, dataTransfer: dt }))
    fire('dragenter'); fire('dragover'); fire('drop')
  }, { files: payloads(paths, opts.type), at: at ?? null })
}

/** Drop a URL (text/uri-list + text/plain) like dragging an <img>/link from another tab. */
export async function dropUrl(page: Page, url: string, at?: Pt, kind: 'uri-list' | 'html' | 'plain' = 'uri-list') {
  await page.evaluate(({ url, at, kind }) => {
    const dt = new DataTransfer()
    if (kind === 'uri-list') dt.setData('text/uri-list', url)
    else if (kind === 'html') dt.setData('text/html', `<meta charset="utf-8"><img src="${url}" alt="">`)
    else dt.setData('text/plain', url)
    const x = at?.x ?? innerWidth / 2, y = at?.y ?? innerHeight / 2
    const target = document.elementFromPoint(x, y) ?? document.body
    for (const type of ['dragenter', 'dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, dataTransfer: dt }))
  }, { url, at: at ?? null, kind })
}

/**
 * REAL clipboard paste: write to the system clipboard through the async Clipboard API (after a key press for user activation),
 * then press Ctrl/Cmd+V. Works in Chromium, Firefox and WebKit; synthetic ClipboardEvents don't (Firefox hides their data).
 */
export async function pasteClipboard(page: Page, data: { text?: string; html?: string; image?: string }) {
  const image = data.image ? payloads([data.image])[0]! : null
  await page.keyboard.press('Shift') // user activation: clipboard.write() is gesture-gated
  await page.evaluate(async ({ text, html, image }) => {
    const items: Record<string, Blob> = {}
    if (text) items['text/plain'] = new Blob([text], { type: 'text/plain' })
    if (html) items['text/html'] = new Blob([html], { type: 'text/html' })
    if (image) {
      const bin = atob(image.b64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      items[image.type] = new Blob([bytes], { type: image.type })
    }
    await navigator.clipboard.write([new ClipboardItem(items)])
  }, { text: data.text ?? null, html: data.html ?? null, image })
  await page.keyboard.press('ControlOrMeta+V')
}

/** Add menu → "files" opens the native chooser; satisfy it with real files. */
export async function chooseFiles(page: Page, paths: string[]) {
  await page.getByTestId(TID.add).click()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId(TID.addFiles).click()])
  await chooser.setFiles(paths)
}

/** Bypass the menu: feed the hidden <input type=file> directly (still a real change event). */
export async function setFileInput(page: Page, paths: string[]) {
  await page.getByTestId(TID.fileInput).setInputFiles(paths)
}

/** Serve the generated images from a fake origin so "paste/drop URL" tests need no network. CORS-open. */
export async function routeTestImages(page: Page, origin = 'https://images.test') {
  await page.route(`${origin}/**`, async (route) => {
    const name = new URL(route.request().url()).pathname.slice(1)
    const path = (Object.values(await import('./assets').then((m) => m.IMAGES)) as string[]).find((p) => basename(p) === name)
    if (!path) return route.fulfill({ status: 404, body: 'nope' })
    return route.fulfill({ status: 200, contentType: mimeOf(path), headers: { 'access-control-allow-origin': '*' }, body: readAsset(path) })
  })
  return (name: string) => `${origin}/${name}`
}

/** wheel at a viewport point (ctrlKey = trackpad pinch-zoom convention) */
export async function wheelAt(page: Page, at: Pt, deltaY: number, o: { ctrl?: boolean; meta?: boolean; deltaX?: number } = {}) {
  await page.mouse.move(at.x, at.y)
  if (o.ctrl) await page.keyboard.down('Control')
  if (o.meta) await page.keyboard.down('Meta')
  await page.mouse.wheel(o.deltaX ?? 0, deltaY)
  if (o.meta) await page.keyboard.up('Meta')
  if (o.ctrl) await page.keyboard.up('Control')
}

/**
 * `dwellMs`: stand still before releasing. A pan released while moving fast glides for ≤ ~350 ms (TEST_API §8), so tests that
 * assert an exact camera position must dwell (≥ 150 ms) or they measure the glide.
 */
export async function mouseDrag(page: Page, from: Pt, to: Pt, o: { steps?: number; button?: 'left' | 'middle' | 'right'; modifiers?: Array<'Shift' | 'Alt' | 'Control' | 'Meta'>; dwellMs?: number } = {}) {
  await page.mouse.move(from.x, from.y)
  for (const m of o.modifiers ?? []) await page.keyboard.down(m)
  await page.mouse.down({ button: o.button ?? 'left' })
  await page.mouse.move(to.x, to.y, { steps: o.steps ?? 12 })
  if (o.dwellMs) await page.waitForTimeout(o.dwellMs)
  await page.mouse.up({ button: o.button ?? 'left' })
  for (const m of (o.modifiers ?? []).slice().reverse()) await page.keyboard.up(m)
}

export async function expectNoItems(page: Page) {
  await expect.poll(() => page.evaluate(() => window.__hands.getState().items.length)).toBe(0)
}

/**
 * Move focus with the keyboard. Safari/WebKit on macOS only Tab-focuses form controls unless Option is held
 * (system "Press Tab to highlight each item" is off), and Playwright's WebKit follows that.
 */
export const tabKey = (page: Page) => (page.context().browser()?.browserType().name() === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab')
