import { test, expect } from '../lib/fixtures'
import { layoutOf, seedThree, undoToLayout } from '../lib/scene'
import { rng } from '../lib/hand-driver'
import { stateViolations } from '../lib/state'
import type { Handedness, Pose } from '../lib/types'

const KEYS = ['ArrowLeft', 'ArrowRight', 'Shift+ArrowUp', 'Delete', 'ControlOrMeta+a', 'ControlOrMeta+d', 'ControlOrMeta+z', 'ControlOrMeta+Shift+z', 'f', '0', 'h', 'v', 'g', '[', ']', '{', '}', 'Escape', 'l']
const POSES: Pose[] = ['fist', 'point', 'victory', 'thumbsUp', 'rock', 'open', 'pinch', 'middlePinch']

for (const seed of [7, 31337, 424242]) {
  test(`M2 mixed fuzz (seed ${seed}): mouse + keyboard + gestures + pose actions + board switches + undo/redo keep every invariant`, async ({ app, page }) => {
    test.setTimeout(300_000)
    await app.open({ snap: true, hand: 'default' }); await app.exactCursor() // snapping ON and every §12 hand feature on (product defaults): invariants only
    await seedThree(app)
    const r = rng(seed)
    const vp = app.viewport()
    const pt = () => ({ x: 30 + r() * (vp.width - 60), y: 60 + r() * (vp.height - 160) })
    const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)]!
    let checkpoint = layoutOf((await app.state()).items)
    const otherBoards: Array<{ id: string; layout: ReturnType<typeof layoutOf> }> = []
    const log: string[] = []
    const violations: string[] = []
    let h = app.hands

    for (let i = 0; i < 150; i++) {
      const k = r(); let what: string
      if (k < 0.18) { const a = pt(), b = pt(); what = 'mouse-drag'; await page.mouse.move(a.x, a.y); await page.mouse.down({ button: pick(['left', 'left', 'middle', 'right']) as 'left' }); await page.mouse.move(b.x, b.y, { steps: 5 }); await page.mouse.up({ button: 'left' }).catch(() => undefined); await page.mouse.up({ button: 'middle' }).catch(() => undefined); await page.mouse.up({ button: 'right' }).catch(() => undefined) }
      else if (k < 0.26) { const a = pt(); what = 'click'; await page.mouse.click(a.x, a.y) }
      else if (k < 0.32) { const a = pt(); what = 'wheel'; await page.mouse.move(a.x, a.y); await page.mouse.wheel(r() < 0.3 ? 15 : 0, (r() - 0.5) * 400) }
      else if (k < 0.45) { const key = pick(KEYS); what = `key ${key}`; await page.keyboard.press(key) }
      else if (k < 0.62) { what = 'gesture-fuzz'; await h.fuzz({ steps: 1, seed: seed * 1000 + i, bounds: { w: vp.width, h: vp.height } }) }
      else if (k < 0.74) { const p = pick(POSES); what = `pose ${p}`; await h.move(pt(), { ms: 100 }); await h.holdPose(p, p === 'fist' ? 400 : 700) ; await h.holdPose('open', 100) }
      else if (k < 0.80) { what = 'board-switch'; const cur = (await app.state()).boardId; const before = layoutOf((await app.state()).items)
        await page.evaluate(() => window.__hands.flushPersistence())
        const nb = await page.evaluate(() => window.__hands.createBoard('F' + Math.floor(Math.random() * 1e6)))
        otherBoards.push({ id: cur, layout: before }); expect((await app.state()).items).toEqual([])
        await page.evaluate((id) => window.__hands.switchBoard(id), cur)
        const s = await app.state(); expect(layoutOf(s.items), 'switching back restores the board').toEqual(before)
        checkpoint = layoutOf(s.items); void nb
        h = app.newDriver({ startT: 1000 + (i + 1) * 5_000_000 }) }
      else if (k < 0.88) { what = 'undo/redo'; await page.evaluate((u) => (u ? window.__hands.undo() : window.__hands.redo()), r() < 0.6) }
      else if (k < 0.93) { what = 'drop hands'; await h.dropHand(undefined, 3) }
      else { what = 'two-hand'; const c = pt(); await h.twoHand({ center: c, spread: [60 + r() * 200, 60 + r() * 300], angleDeg: [0, (r() - 0.5) * 120], ms: 200, release: r() < 0.8 }) }
      log.push(what)
      const s = await app.state()
      for (const v of stateViolations(s)) violations.push(`step ${i} (${what}): ${v}`)
      const zs = s.items.map((it) => it.z)
      if (zs.some((z, j) => z !== j)) violations.push(`step ${i} (${what}): z not contiguous ${zs}`)
      if (s.camera.zoom < 0.02 - 1e-9 || s.camera.zoom > 32 + 1e-9) violations.push(`step ${i} (${what}): zoom ${s.camera.zoom}`)
      if (violations.length) break
    }
    expect(violations, `last steps: ${log.slice(-6).join(' | ')}`).toEqual([])
    await h.dropHand(undefined, 3); await h.noHands(600)
    await page.keyboard.press('Escape')
    // everything undone on this board returns to the layout it had when it was last (re)opened
    expect(await undoToLayout(app, checkpoint), 'undo unwinds to the checkpoint layout').toBeGreaterThanOrEqual(0)
    // the other boards were not touched by anything that happened since
    const listed = await page.evaluate(() => window.__hands.listBoards())
    expect(listed.length, 'one extra empty board per switch step').toBe(1 + otherBoards.length)
    expect(listed.filter((b) => b.itemCount === 0).length).toBeGreaterThanOrEqual(otherBoards.length)
  })
}
