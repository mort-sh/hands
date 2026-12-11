// Drives the interactive gesture tour (coach) by performing whatever step it is on — so the same walk works with and without the `ui` / `radial` steps (§12.13).
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import type { HandDriver, Pt } from './hand-driver'
import type { ThreeIds } from './scene'

export interface TourCtx { h: HandDriver; ids: ThreeIds; free: Pt; fitBtn: Pt; /** keep the Right hand in view the whole time (the Left one goes away after zoom2) */ continuous: boolean }

/** perform the gesture the named step asks for (images are hit at b / c: the coach card covers a, and a hand over the card is over chrome) */
export async function performTourStep(id: string, c: TourCtx): Promise<void> {
  const { h, ids, free, fitBtn } = c
  switch (id) {
    case 'show': await h.move(free, { ms: 0 }); await h.idle(600); break
    case 'hover': await h.move(ids.pos.b, { ms: 100 }); await h.idle(700); break
    case 'move': await h.pinchDrag(ids.pos.b, { x: ids.pos.b.x + 60, y: ids.pos.b.y }, { ms: 300 }); break
    case 'pan': await h.pinchDrag(free, { x: 900, y: 650 }, { ms: 300 }); break
    case 'tap': await h.tap(free); break
    case 'ui': await h.pinchClick(fitBtn); break // completes on any `ui-click`
    case 'radial':
      await h.move(free, { ms: 100 }); await h.idle(250); await h.pinchDown({ holdMs: 100 }); await h.pinchHold(500)
      await h.move({ x: free.x, y: free.y - 60 }, { ms: 100 }); await h.idle(340); await h.release() // toward Fit (↑), dwell until it arms, let go: any radial command completes it
      break
    case 'zoom1': await h.move(free, { ms: 100 }); await h.holdPose('middlePinch', 100); await h.dragTo({ x: free.x, y: 560 }, { ms: 300 }); await h.release(); break
    case 'zoom2':
      await h.twoHand({ center: { x: 1000, y: 600 }, spread: [150, 300], ms: 400, approachMs: 400 }) // the second track must be ≥ 200 ms old to join (§12.12.3)
      if (c.continuous) await h.dropHand('Left', 2)
      break
    case 'pose': await h.move({ x: 1000, y: 600 }, { ms: 100 }); await h.holdPose('victory', 800); await h.holdPose('open', 100); break
    default: throw new Error(`no gesture known for the tour step "${id}"`)
  }
}

/** Walk the tour from its current step to `finished`; `between` runs after each step's gesture (e.g. lowering the hand so the auto-advance timer can run). Returns the steps in the order seen. */
export async function walkTour(page: Page, c: TourCtx, between: () => Promise<void>, timeout = 10_000): Promise<string[]> {
  const step = page.getByTestId('coach-step')
  const seen: string[] = []
  for (let i = 0; i < 14; i++) {
    const id = (await step.getAttribute('data-step'))!
    if (id === 'finished') return seen
    seen.push(id)
    await performTourStep(id, c)
    await between()
    await expect(step, `step "${id}" completes and the tour moves on`).not.toHaveAttribute('data-step', id, { timeout })
  }
  throw new Error(`the tour did not finish; saw ${seen.join(', ')}`)
}
