#!/usr/bin/env node
// Reproducible fake-camera + image-ingest asset generator.
//   node scripts/make-assets.mjs [--force]
// Requires: ffmpeg on PATH, playwright chromium (for canvas rendering of labelled images), network (once) for the hand photo.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const here = dirname(fileURLToPath(import.meta.url))
const assets = resolve(here, '../assets')
const imagesDir = join(assets, 'images')
mkdirSync(imagesDir, { recursive: true })
const force = process.argv.includes('--force')

// Photo from MediaPipe's own hand_landmarker sample set (a real, clearly visible human hand on a dark backdrop).
const HAND_URLS = [
  'https://storage.googleapis.com/mediapipe-tasks/hand_landmarker/woman_hands.jpg',
]
const SRC = join(assets, 'source-hand.jpg')

const ff = (...args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' })
const size = (p) => (statSync(p).size / 1024).toFixed(0) + ' KiB'

async function fetchHand() {
  if (existsSync(SRC) && !force) return
  for (const url of HAND_URLS) {
    try {
      const res = await fetch(url)
      if (!res.ok) throw new Error(String(res.status))
      writeFileSync(SRC, Buffer.from(await res.arrayBuffer()))
      console.log('hand photo <-', url)
      return
    } catch (e) {
      console.warn('hand url failed', url, String(e))
    }
  }
  throw new Error('no hand photo source reachable; place a hand photo at ' + SRC)
}

// ---- Videos (640x480, 30fps MJPEG; Chromium loops these as a fake webcam) ----
function makeVideos() {
  // Crop the upper hand (palm + spread fingers) of the 640x960 photo to 4:3 and scale to 640x480.
  // Padding with black is seamless because the photo background is near-black.
  const cropStill = 'crop=380:285:150:270,scale=640:480:flags=lanczos'
  const mjpeg = ['-c:v', 'mjpeg', '-q:v', '6', '-pix_fmt', 'yuvj420p', '-f', 'mjpeg']

  // 1) static hand, 4s
  ff('-loop', '1', '-i', SRC, '-t', '4', '-r', '30', '-vf', `${cropStill},format=yuvj420p`, ...mjpeg, join(assets, 'hand.mjpeg'))

  // 2) hand translating: scaled to 70% and swept left->right->left (ping-pong, 6s period) over a black frame.
  //    x(t) goes 0 .. 192 px; the hand centre moves roughly 40% of frame width.
  ff(
    '-f', 'lavfi', '-i', 'color=c=black:s=640x480:r=30:d=6',
    '-loop', '1', '-i', SRC,
    '-t', '6',
    '-filter_complex',
    `[1:v]${cropStill},scale=448:336[h];[0:v][h]overlay=x='96+96*sin(2*PI*t/6-PI/2)':y='72':shortest=1,format=yuvj420p`,
    ...mjpeg, join(assets, 'hand-moving.mjpeg'),
  )

  // 3) no hand: soft animated gradient (never a skin-coloured shape)
  ff(
    '-f', 'lavfi', '-i', 'gradients=s=640x480:r=30:d=4:c0=0x203a5c:c1=0x0b1020:speed=0.02',
    '-vf', 'format=yuvj420p', ...mjpeg, join(assets, 'empty.mjpeg'),
  )
}

// ---- Labelled test images (rendered by headless Chromium canvas -> deterministic bytes per browser build) ----
async function makeImages() {
  const browser = await chromium.launch()
  const page = await browser.newPage()
  const render = async (spec) => {
    const dataUrl = await page.evaluate(async ({ w, h, color, label, mime, quality, gradient }) => {
      const c = document.createElement('canvas')
      c.width = w; c.height = h
      const g = c.getContext('2d')
      if (gradient) {
        const gr = g.createLinearGradient(0, 0, w, h)
        gr.addColorStop(0, color); gr.addColorStop(1, '#ffffff')
        g.fillStyle = gr
      } else g.fillStyle = color
      g.fillRect(0, 0, w, h)
      g.fillStyle = 'rgba(0,0,0,0.85)'
      g.font = `bold ${Math.round(Math.min(w, h) / 6)}px sans-serif`
      g.textAlign = 'center'; g.textBaseline = 'middle'
      g.fillText(label, w / 2, h / 2)
      g.strokeStyle = '#000'; g.lineWidth = Math.max(2, w / 100)
      g.strokeRect(0, 0, w, h)
      return c.toDataURL(mime, quality)
    }, spec)
    const buf = Buffer.from(dataUrl.split(',')[1], 'base64')
    writeFileSync(join(imagesDir, spec.file), buf)
    console.log(spec.file.padEnd(22), size(join(imagesDir, spec.file)))
  }
  const specs = [
    { file: 'red.png', w: 320, h: 240, color: '#e53935', label: 'RED', mime: 'image/png' },
    { file: 'green.png', w: 320, h: 240, color: '#43a047', label: 'GREEN', mime: 'image/png' },
    { file: 'blue.png', w: 240, h: 320, color: '#1e88e5', label: 'BLUE', mime: 'image/png' },
    { file: 'yellow.jpg', w: 400, h: 300, color: '#fdd835', label: 'YELLOW', mime: 'image/jpeg', quality: 0.9 },
    { file: 'purple.webp', w: 300, h: 300, color: '#8e24aa', label: 'PURPLE', mime: 'image/webp', quality: 0.9 },
    { file: 'wide.png', w: 1200, h: 200, color: '#00acc1', label: 'WIDE', mime: 'image/png' },
    { file: 'tiny.png', w: 16, h: 16, color: '#ff7043', label: '', mime: 'image/png' },
    { file: 'huge-6000.jpg', w: 6000, h: 4000, color: '#3949ab', label: 'HUGE 6000', mime: 'image/jpeg', quality: 0.5, gradient: true },
  ]
  for (const s of specs) await render(s)
  await browser.close()

  // Corrupt files: valid signature/extension, garbage payload.
  const png = Buffer.from('89504e470d0a1a0a', 'hex')
  writeFileSync(join(imagesDir, 'corrupt.png'), Buffer.concat([png, Buffer.from('this is definitely not a valid png chunk stream '.repeat(20))]))
  writeFileSync(join(imagesDir, 'not-an-image.txt'), 'hello, I am plain text\n')
  writeFileSync(join(imagesDir, 'empty.png'), Buffer.alloc(0))
  writeFileSync(join(imagesDir, 'fake.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="red"/></svg>')
  console.log('corrupt.png / not-an-image.txt / empty.png / fake.svg written')

  // Other accepted formats (TEST_API §8): first-frame GIF and BMP, converted with ffmpeg from the red/green PNGs.
  ff('-i', join(imagesDir, 'red.png'), '-frames:v', '1', join(imagesDir, 'red.gif'))
  ff('-i', join(imagesDir, 'green.png'), '-frames:v', '1', '-pix_fmt', 'bgr24', join(imagesDir, 'green.bmp'))
  console.log('red.gif / green.bmp written')
}

await fetchHand()
makeVideos()
for (const f of ['hand.mjpeg', 'hand-moving.mjpeg', 'empty.mjpeg']) console.log(f.padEnd(22), size(join(assets, f)))
await makeImages()
// Chrome's fake-capture loader reads the file by absolute path; emit a manifest for debugging.
writeFileSync(join(assets, 'MANIFEST.json'), JSON.stringify({
  videos: { hand: 'hand.mjpeg', handMoving: 'hand-moving.mjpeg', empty: 'empty.mjpeg' },
  handSource: HAND_URLS[0],
  note: 'Generated by scripts/make-assets.mjs',
}, null, 2))
