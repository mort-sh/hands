import type { Page } from '@playwright/test'

export interface FrameStats { frames: number; seconds: number; fps: number; p50Ms: number; p95Ms: number; maxMs: number; over33ms: number }

/** Start recording requestAnimationFrame timestamps in the page. */
export async function startFrameRecorder(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __recording: boolean }
    w.__frames = []; w.__recording = true
    const loop = (t: number) => { if (!w.__recording) return; w.__frames.push(t); requestAnimationFrame(loop) }
    requestAnimationFrame(loop)
  })
}

export async function stopFrameRecorder(page: Page): Promise<FrameStats> {
  return page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __recording: boolean }
    w.__recording = false
    const f = w.__frames
    const deltas = f.slice(1).map((t, i) => t - f[i]!).sort((a, b) => a - b)
    const q = (p: number) => deltas[Math.min(deltas.length - 1, Math.floor(p * deltas.length))] ?? 0
    const seconds = (f[f.length - 1]! - f[0]!) / 1000
    return { frames: f.length, seconds, fps: seconds > 0 ? (f.length - 1) / seconds : 0, p50Ms: q(0.5), p95Ms: q(0.95), maxMs: deltas[deltas.length - 1] ?? 0, over33ms: deltas.filter((d) => d > 33.4).length }
  })
}

export const pct = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(p * s.length))] ?? 0 }
