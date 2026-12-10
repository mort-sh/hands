#!/usr/bin/env node
// Sanity check: Chromium accepts each .mjpeg as a fake webcam and delivers 640x480 frames (hand clips differ over time).
import { chromium } from '@playwright/test'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const assets = resolve(dirname(fileURLToPath(import.meta.url)), '../assets')
let failed = false
for (const clip of ['hand', 'hand-moving', 'empty']) {
  const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${assets}/${clip}.mjpeg`] })
  const ctx = await browser.newContext({ permissions: ['camera'] })
  const page = await ctx.newPage()
  await page.route('https://cam.test/', (r) => r.fulfill({ contentType: 'text/html', body: '<html><body></body></html>' }))
  await page.goto('https://cam.test/')
  const r = await page.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true })
    const v = document.createElement('video'); v.srcObject = stream; v.muted = true; await v.play()
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight
    const g = c.getContext('2d')
    const sums = []
    for (let i = 0; i < 8; i++) { await new Promise((r) => setTimeout(r, 700)); g.drawImage(v, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let s = 0, cx = 0, n = 0; for (let p = 0; p < d.length; p += 4 * 16) { const l = d[p] + d[p + 1] + d[p + 2]; s += l; if (l > 300) { cx += (p / 4) % c.width; n++ } } sums.push({ mean: Math.round(s / (d.length / 64)), brightCx: n ? Math.round(cx / n) : null }) }
    return { w: v.videoWidth, h: v.videoHeight, sums }
  })
  console.log(clip, JSON.stringify(r))
  if (r.w !== 640 || r.h !== 480) failed = true
  await browser.close()
}
process.exit(failed ? 1 : 0)
