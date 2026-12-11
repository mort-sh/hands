// Hand helpers for the radial menu (TEST_API §12.4.3): marking is by dwell — a slice ARMS after radial.armMs (300 ms) within radial.armMovePx (12 px).
import type { App } from './fixtures'
import { polar } from './paths'

/** Move the pinching hand to `r` px from the radial's origin toward slice `target` (an id, or an explicit angle). */
export async function aim(app: App, target: string | number, r = 60, o: { ms?: number } = {}): Promise<void> {
  const s = (await app.state()).radial
  if (!s) throw new Error('no radial menu is open')
  const angle = typeof target === 'number' ? target : s.slices.find((x) => x.id === target)?.angle
  if (angle === undefined) throw new Error(`no slice "${String(target)}" at level ${s.level}`)
  await app.hands.move(polar(s.origin, angle, r), { ms: o.ms ?? 100 })
  await app.hands.idle(70)
}

/** aim, then dwell > armMs within armMovePx: the highlighted slice arms (scrub / submenu / select-area engage at that moment). */
export async function arm(app: App, target: string, r = 60): Promise<void> {
  await aim(app, target, r)
  await app.hands.idle(340)
}
