// A/B latency harness (RESULTS.md "same-session A/B"): only getPerf() / getState().tracker, which both builds have. Runs only with AB_RUN=1.
// Env: AB_LABEL (run label), AB_OUT (jsonl file), AB_HAND ('legacy' = the suite's forced-off patch, 'default' = the app's own defaults).
import { appendFileSync } from 'node:fs'
import { test, expect } from '../lib/fixtures'

const pct = (a: number[], q: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]! }

if (process.env.AB_RUN) {
  test('A/B real camera: capture→applied / capture→drawn windows over 12 s @hand', { tag: '@hand' }, async ({ app, page }) => {
    test.setTimeout(180_000)
    await app.open({ hand: process.env.AB_HAND === 'default' ? 'default' : 'legacy' })
    await expect.poll(async () => (await app.state()).tracker.status, { timeout: 120_000, intervals: [250, 500, 1000] }).toBe('tracking')
    await expect.poll(async () => (await app.state()).hands.length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1)
    await page.waitForTimeout(4000) // rolling windows (~90 frames) fill and the model is warm
    const rows: Array<{ applied: number; drawn: number; appliedToDrawn: number; drawMs: number; renderFps: number; fps: number; inf: number }> = []
    for (let i = 0; i < 48; i++) {
      const r = await page.evaluate(() => { const p = window.__hands.getPerf!(); const t = window.__hands.getState().tracker; return { applied: p.captureToAppliedMs, drawn: p.captureToDrawnMs, appliedToDrawn: p.appliedToDrawnMs, drawMs: p.drawMs, renderFps: p.renderFps, fps: t.fps, inf: t.inferenceMs } })
      if (r.applied !== null && r.drawn !== null) rows.push(r as never)
      await page.waitForTimeout(250)
    }
    const col = (k: keyof (typeof rows)[number]) => rows.map((r) => Number(r[k]))
    const st = (a: number[]) => ({ p50: pct(a, 0.5), p95: pct(a, 0.95), min: Math.min(...a), max: Math.max(...a) })
    const tr = (await app.state()).tracker
    const out = { label: process.env.AB_LABEL, hand: process.env.AB_HAND ?? 'legacy', n: rows.length, applied: st(col('applied')), drawn: st(col('drawn')), appliedToDrawn: st(col('appliedToDrawn')), drawMs: st(col('drawMs')), renderFps: st(col('renderFps')), trackerFps: st(col('fps')), inferenceMs: st(col('inf')), delegate: tr.delegate, runtime: tr.runtime ?? null, driver: tr.driver ?? null, hasChromeTargets: await page.evaluate(() => typeof (window.__hands as unknown as { getChromeTargets?: unknown }).getChromeTargets) }
    appendFileSync(process.env.AB_OUT ?? '/tmp/ab.jsonl', JSON.stringify({ kind: 'camera', ...out }) + '\n')
    expect(rows.length).toBeGreaterThan(30)
  })
}
