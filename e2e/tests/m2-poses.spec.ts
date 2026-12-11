import { test, expect } from '../lib/fixtures'
import { layoutOf, seedThree } from '../lib/scene'
import { historyDepth } from '../lib/state'
import { TOAST } from '../lib/testids'
import type { App } from '../lib/fixtures'
import type { Pose } from '../lib/types'

const FREE = { x: 1000, y: 600 }
const mode = async (a: App) => (await a.state()).gestureMode
/** hold `pose` for exactly n frames at 30 fps (elapsed at the last frame = (n−1)·33.3 ms) */
async function holdFrames(app: App, pose: Pose, n: number, at = FREE) {
  const h = app.hands
  await h.move(at, { ms: 0 })
  await h.idle(100)
  h.set('Right', { pose })
  await h.play(Array.from({ length: n }, () => h.hold(h.frameMs)[0]!))
}
const open = (app: App) => app.hands.holdPose('open', 100)

test.describe('M2 pose gestures (hold-to-confirm)', () => {
  let ids: Awaited<ReturnType<typeof seedThree>>
  test.beforeEach(async ({ app }) => {
    await app.open(); await app.exactCursor(); ids = await seedThree(app)
    await app.page.evaluate(() => window.__hands.select([]))
  })

  test('victory (600 ms) fits all; 18 frames (567 ms) is just under, 20 frames (633 ms) just over', async ({ app, page }) => {
    await page.evaluate(() => window.__hands.setCamera({ x: 5000, y: 5000, zoom: 0.3 }))
    await holdFrames(app, 'victory', 18)
    expect((await app.state()).camera.x, 'under the hold: nothing').toBe(5000)
    const prog = (await app.state()).hands[0]!.poseHold
    expect(prog?.pose).toBe('victory'); expect(prog!.progress).toBeGreaterThan(0.8); expect(prog!.progress).toBeLessThan(1)
    await open(app)
    await holdFrames(app, 'victory', 20)
    await expect.poll(async () => (await app.state()).items.every((i) => i.screenAabb.x >= -1 && i.screenAabb.x + i.screenAabb.width <= 1281)).toBe(true)
  })

  test('the action fires once; the pose must change before it can fire again', async ({ app, page }) => {
    await page.evaluate(() => window.__hands.setTuning({ poseActions: { thumbsUp: 'zoom-100' } }))
    await page.evaluate(() => window.__hands.setCamera({ zoom: 3 }))
    await holdFrames(app, 'thumbsUp', 20)
    await expect.poll(async () => (await app.state()).camera.zoom).toBeCloseTo(1, 3) // zoom-100 animates
    await page.evaluate(() => window.__hands.setCamera({ zoom: 3 }))
    await app.settle()
    await app.hands.idle(1500) // still holding: must not re-fire
    expect((await app.state()).camera.zoom).toBe(3)
    await open(app)
    await holdFrames(app, 'thumbsUp', 20)
    await expect.poll(async () => (await app.state()).camera.zoom).toBeCloseTo(1, 3) // zoom-100 animates
  })

  test('thumbs-up undoes the last edit and shows a toast', async ({ app, page }) => {
    await page.evaluate(() => window.__hands.select([]))
    await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.press('ArrowRight')
    const moved = layoutOf((await app.state()).items)
    await holdFrames(app, 'thumbsUp', 20)
    expect(layoutOf((await app.state()).items)).not.toEqual(moved)
    await expect(page.getByTestId('toast-pose-action').filter({ hasText: /undo.*thumb/i })).toBeVisible()
  })

  test('rock toggles pause, including resuming while paused', async ({ app }) => {
    await holdFrames(app, 'rock', 20)
    expect((await app.state()).paused).toBe(true)
    await open(app)
    await holdFrames(app, 'rock', 20)
    expect((await app.state()).paused).toBe(false)
  })

  test('while paused only the pause pose is recognised', async ({ app, page }) => {
    await page.evaluate(() => window.__hands.setPaused(true))
    await page.evaluate(() => window.__hands.setCamera({ x: 5000, zoom: 0.3 }))
    await holdFrames(app, 'victory', 22)
    expect((await app.state()).camera.x).toBe(5000)
  })

  test('point does nothing', async ({ app }) => {
    const before = layoutOf((await app.state()).items); const cam = (await app.state()).camera
    await holdFrames(app, 'point', 60)
    const s = await app.state()
    expect(layoutOf(s.items)).toEqual(before); expect(s.camera).toEqual(cam); expect(s.paused).toBe(false)
  })

  test('fist: after grabHoldMs the board pans with the hand until it opens; no history', async ({ app }) => {
    const h = app.hands
    const depth0 = await historyDepth(app.page)
    await holdFrames(app, 'fist', 6) // 167 ms < 250
    expect(await mode(app)).toBe('hover')
    await holdFrames(app, 'fist', 12) // total > 250 ms
    expect(await mode(app)).toBe('pan')
    const c0 = (await app.state()).camera
    await h.move({ x: FREE.x - 100, y: FREE.y - 50 }, { ms: 300 })
    await h.idle(150)
    const c1 = (await app.state()).camera
    expect(c1.x - c0.x).toBeCloseTo(100, 0); expect(c1.y - c0.y).toBeCloseTo(50, 0)
    await open(app); await h.idle(300)
    expect(await mode(app)).toBe('hover')
    expect(await historyDepth(app.page)).toBe(depth0)
  })

  test('moving beyond poseMaxMovePx (48) restarts the hold; staying within it does not', async ({ app, page }) => {
    await page.evaluate(() => window.__hands.setCamera({ x: 5000, zoom: 0.3 }))
    const h = app.hands
    await holdFrames(app, 'victory', 12) // 367 ms
    await h.move({ x: FREE.x + 120, y: FREE.y }, { ms: 100 }) // far: restart
    await h.holdPose('victory', 333) // another 333 ms: total would be >600 without the restart
    expect((await app.state()).camera.x, 'restarted').toBe(5000)
    await open(app); await holdFrames(app, 'victory', 10, { x: 800, y: 600 })
    await h.move({ x: 830, y: 600 }, { ms: 100 }) // 30 px: within
    await h.holdPose('victory', 400)
    await expect.poll(async () => (await app.state()).camera.x).not.toBe(5000)
  })

  test('remap via setTuning: point → duplicate, toast offers Undo and it reverts', async ({ app, page }) => {
    await page.evaluate(() => window.__hands.setTuning({ poseActions: { point: 'duplicate' } }))
    await page.evaluate((id) => window.__hands.select([id]), ids.a)
    await holdFrames(app, 'point', 20)
    expect((await app.state()).items).toHaveLength(4)
    const toast = page.getByTestId('toast-pose-action').filter({ hasText: /duplicate/i })
    await expect(toast).toBeVisible()
    await toast.getByRole('button', { name: /undo/i }).click()
    expect((await app.state()).items).toHaveLength(3)
  })

  test('disabling a pose (none) turns its action off', async ({ app, page }) => {
    await page.evaluate(() => window.__hands.setTuning({ poseActions: { rock: 'none' } }))
    await holdFrames(app, 'rock', 30)
    expect((await app.state()).paused).toBe(false)
  })

  test('poseHoldMs tuning changes the hold time', async ({ app, page }) => {
    await page.evaluate(() => window.__hands.setTuning({ poseHoldMs: 300 }))
    await page.evaluate(() => window.__hands.setCamera({ x: 5000, zoom: 0.3 }))
    await holdFrames(app, 'victory', 12) // 367 ms ≥ 300
    await expect.poll(async () => (await app.state()).camera.x).not.toBe(5000)
  })

  test('remap via the settings UI', async ({ app, page }) => {
    await page.keyboard.press('ControlOrMeta+,')
    await expect(page.getByTestId('settings-dialog')).toBeVisible()
    await page.getByTestId('pose-action-point').click()
    await page.getByRole('option', { name: /duplicate/i }).click()
    expect((await page.evaluate(() => window.__hands.getTuning())).poseActions.point).toBe('duplicate')
    await page.keyboard.press('Escape')
    await page.evaluate((id) => window.__hands.select([id]), ids.a)
    await holdFrames(app, 'point', 20)
    expect((await app.state()).items).toHaveLength(4)
  })

  test('dominantHand: only that hand starts one-hand pinch gestures', async ({ app, page }) => {
    await page.evaluate(() => window.__hands.setTuning({ dominantHand: 'Left' }))
    await app.hands.pinchDrag(ids.pos.a, { x: ids.pos.a.x + 80, y: ids.pos.a.y }, { hand: 'Right', ms: 200 })
    await expect.poll(async () => (await app.state()).items.find((i) => i.id === ids.a)!.x).toBe(ids.pos.a.x)
    await app.hands.pinchDrag(ids.pos.a, { x: ids.pos.a.x + 80, y: ids.pos.a.y }, { hand: 'Left', ms: 200 })
    await expect.poll(async () => (await app.state()).items.find((i) => i.id === ids.a)!.x).toBeCloseTo(ids.pos.a.x + 80, 0)
  })

  test('lock semantics under gestures: locked item is not scaled by two hands', async ({ app, page }) => {
    await page.evaluate((id) => window.__hands.select([id]), ids.a); await page.keyboard.press('l')
    await app.hands.twoHand({ center: ids.pos.a, spread: [100, 200], ms: 300 })
    const it = (await app.state()).items.find((i) => i.id === ids.a)!
    expect(it.scale).toBe(1)
  })
})
