// A/B latency harness, synthetic path (pushFrame → getState / next paint). Runs only with AB_RUN=1. See ab-camera.spec.ts.
import { appendFileSync } from 'node:fs'
import { test, expect } from '../lib/fixtures'
import { addAt } from '../lib/scene'

const pct = (a: number[], q: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]! }

if (process.env.AB_RUN) {
  test('A/B synthetic: pushFrame → state / next paint, 480 frames', async ({ app, page }) => {
    await app.open({ hand: process.env.AB_HAND === 'default' ? 'default' : 'legacy' }); await app.exactCursor()
    await addAt(app, 'red', { x: 400, y: 300 })
    const res = await page.evaluate(async () => {
      const hook = window.__hands
      const toState: number[] = [], toPaint: number[] = []
      const ch = new MessageChannel()
      const afterPaint = () => new Promise<number>((resolve) => requestAnimationFrame(() => { ch.port1.onmessage = () => resolve(performance.now()); ch.port2.postMessage(0) }))
      for (let i = 0; i < 480; i++) {
        const x = 200 + (i % 120) * 5, y = 300 + Math.sin(i / 10) * 100
        const t0 = performance.now()
        hook.pushFrame({ t: t0 + i * 16.7, hands: [{ handedness: 'Right', pose: 'open', x, y }] })
        hook.getState()
        const t1 = performance.now()
        toState.push(t1 - t0)
        toPaint.push((await afterPaint()) - t0)
      }
      return { toState, toPaint, hasChromeTargets: typeof (hook as unknown as { getChromeTargets?: unknown }).getChromeTargets }
    })
    const out = { kind: 'synthetic', label: process.env.AB_LABEL, hand: process.env.AB_HAND ?? 'legacy', stateP50: pct(res.toState, 0.5), stateP95: pct(res.toState, 0.95), paintP50: pct(res.toPaint, 0.5), paintP95: pct(res.toPaint, 0.95), hasChromeTargets: res.hasChromeTargets }
    appendFileSync(process.env.AB_OUT ?? '/tmp/ab.jsonl', JSON.stringify(out) + '\n')
    expect(res.toState.length).toBe(480)
  })
}
