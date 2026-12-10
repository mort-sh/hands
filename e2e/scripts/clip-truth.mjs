#!/usr/bin/env node
// Ground truth for the camera tests: runs MediaPipe HandLandmarker (the app's own model + wasm, copied from ../public) on frames
// of each fake-camera clip and stores the *raw* cursor anchor the app derives from them (TEST_API §5 "Cursor mapping"):
//   anchor = 0.325·L[4] + 0.325·L[8] + 0.35·L[5]   (x, y; normalised, unmirrored camera frame)
// Output: assets/clip-truth.json   { hand: {...}, handMoving: { periodS, fps, frames: [{t, anchor:[x,y]|null, handedness}] } }
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repo = resolve(root, '..')
const tmp = join(root, '.tmp-truth'); mkdirSync(tmp, { recursive: true })
const clips = { hand: { file: 'hand.mjpeg', fps: 5, seconds: 2 }, handMoving: { file: 'hand-moving.mjpeg', fps: 10, seconds: 6 } }
const frames = []
for (const [name, c] of Object.entries(clips)) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'mjpeg', '-i', join(root, 'assets', c.file), '-t', String(c.seconds), '-vf', `fps=${c.fps}`, join(tmp, `${name}_%03d.png`)])
  const n = c.fps * c.seconds
  for (let i = 1; i <= n; i++) frames.push({ clip: name, i, t: (i - 1) / c.fps, f: `${name}_${String(i).padStart(3, '0')}.png` })
}
const types = { '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.png': 'image/png', '.task': 'application/octet-stream', '.html': 'text/html' }
const server = createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0])
  if (u === '/') { res.setHeader('content-type', 'text/html'); return res.end('<html><body></body></html>') }
  const p = u.startsWith('/mp/') ? join(root, 'node_modules/@mediapipe/tasks-vision', u.slice(4)) : u === '/wasm/' || u.startsWith('/wasm/') ? join(repo, 'public/mediapipe', u.slice(1)) : u === '/model.task' ? join(repo, 'public/models/hand_landmarker.task') : join(tmp, u)
  if (!existsSync(p)) { res.statusCode = 404; return res.end() }
  res.setHeader('content-type', types[extname(p)] ?? 'application/octet-stream'); res.end(readFileSync(p))
}).listen(0)
const port = server.address().port
const browser = await chromium.launch()
const page = await browser.newPage()
await page.goto(`http://localhost:${port}/`)
const out = await page.evaluate(async ({ frames }) => {
  const { FilesetResolver, HandLandmarker } = await import('/mp/vision_bundle.mjs')
  const fileset = await FilesetResolver.forVisionTasks('/wasm')
  const lm = await HandLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: '/model.task', delegate: 'CPU' }, runningMode: 'IMAGE', numHands: 2 })
  const res = []
  for (const fr of frames) {
    const img = new Image(); img.src = '/' + fr.f; await img.decode()
    const r = lm.detect(img)
    const L = r.landmarks[0]
    res.push({ clip: fr.clip, t: fr.t, handedness: r.handednesses[0]?.[0]?.categoryName ?? null, anchor: L ? [0.325 * L[4].x + 0.325 * L[8].x + 0.35 * L[5].x, 0.325 * L[4].y + 0.325 * L[8].y + 0.35 * L[5].y] : null })
  }
  return res
}, { frames })
await browser.close(); server.close()
const truth = {}
for (const [name, c] of Object.entries(clips)) truth[name] = { fps: c.fps, seconds: c.seconds, frames: out.filter((o) => o.clip === name).map(({ t, anchor, handedness }) => ({ t, anchor, handedness })) }
writeFileSync(join(root, 'assets', 'clip-truth.json'), JSON.stringify(truth, null, 1))
for (const [name, t] of Object.entries(truth)) {
  const xs = t.frames.filter((f) => f.anchor).map((f) => f.anchor[0])
  console.log(name, 'frames', t.frames.length, 'detected', xs.length, 'anchor.x range', Math.min(...xs).toFixed(3), Math.max(...xs).toFixed(3))
}
