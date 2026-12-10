#!/usr/bin/env node
// Runs MediaPipe HandLandmarker (same model family as the app) on frames extracted from the fake-camera clips,
// proving the hand clips genuinely contain a detectable hand and the empty clip does not.
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve, extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const tmp = join(root, '.tmp-verify'); mkdirSync(tmp, { recursive: true })
const MODEL = join(tmp, 'hand_landmarker.task')
if (!existsSync(MODEL)) {
  const r = await fetch('https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task')
  if (!r.ok) throw new Error('model download failed ' + r.status)
  writeFileSync(MODEL, Buffer.from(await r.arrayBuffer()))
}
const frames = []
for (const [clip, times] of [['hand', [0, 2]], ['hand-moving', [0, 1.5, 3, 4.5]], ['empty', [0, 2]]]) {
  for (const t of times) {
    const f = `${clip}_${t}.png`
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'mjpeg', '-i', join(root, 'assets', `${clip}.mjpeg`), '-ss', String(t), '-frames:v', '1', join(tmp, f)])
    frames.push({ clip, t, f })
  }
}
const types = { '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.png': 'image/png', '.task': 'application/octet-stream', '.html': 'text/html' }
const server = createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0])
  const p = u.startsWith('/mp/') ? join(root, 'node_modules/@mediapipe/tasks-vision', u.slice(4)) : join(tmp, u)
  if (u === '/') { res.setHeader('content-type', 'text/html'); return res.end('<html><body></body></html>') }
  if (!existsSync(p)) { res.statusCode = 404; return res.end() }
  res.setHeader('content-type', types[extname(p)] ?? 'application/octet-stream'); res.end(readFileSync(p))
}).listen(0)
const port = server.address().port
const browser = await chromium.launch()
const page = await browser.newPage()
page.on('console', (m) => { if (m.type() === 'error') console.log('[page]', m.text()) })
await page.goto(`http://localhost:${port}/`)
const out = await page.evaluate(async ({ frames }) => {
  const { FilesetResolver, HandLandmarker } = await import('/mp/vision_bundle.mjs')
  const fileset = await FilesetResolver.forVisionTasks('/mp/wasm')
  const lm = await HandLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: '/hand_landmarker.task', delegate: 'CPU' }, runningMode: 'IMAGE', numHands: 2 })
  const res = []
  for (const fr of frames) {
    const img = new Image(); img.src = '/' + fr.f; await img.decode()
    const r = lm.detect(img)
    res.push({ clip: fr.clip, t: fr.t, hands: r.landmarks.length, handedness: r.handednesses.map((h) => h[0].categoryName + ':' + h[0].score.toFixed(2)), wrist: r.landmarks.map((l) => [+l[0].x.toFixed(2), +l[0].y.toFixed(2)]) })
  }
  return res
}, { frames })
for (const r of out) console.log(JSON.stringify(r))
await browser.close(); server.close()
const bad = out.filter((r) => (r.clip === 'empty') !== (r.hands === 0))
if (bad.length) { console.error('UNEXPECTED DETECTION RESULTS', bad); process.exit(1) }
console.log('clips verified')
