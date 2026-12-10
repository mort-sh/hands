import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const ASSET_DIR = resolve(__dirname, '..', 'assets')
export const IMAGE_DIR = resolve(ASSET_DIR, 'images')

export const img = (name: string) => resolve(IMAGE_DIR, name)

export const IMAGES = {
  red: img('red.png'),
  green: img('green.png'),
  blue: img('blue.png'),
  yellow: img('yellow.jpg'),
  purple: img('purple.webp'),
  wide: img('wide.png'),
  tiny: img('tiny.png'),
  huge: img('huge-6000.jpg'),
  corrupt: img('corrupt.png'),
  emptyFile: img('empty.png'),
  notAnImage: img('not-an-image.txt'),
  svg: img('fake.svg'),
  gif: img('red.gif'),
  bmp: img('green.bmp'),
} as const

/** natural pixel sizes of the generated images (see scripts/make-assets.mjs) */
export const IMAGE_SIZES: Record<string, { w: number; h: number }> = {
  red: { w: 320, h: 240 },
  green: { w: 320, h: 240 },
  blue: { w: 240, h: 320 },
  yellow: { w: 400, h: 300 },
  purple: { w: 300, h: 300 },
  wide: { w: 1200, h: 200 },
  tiny: { w: 16, h: 16 },
  gif: { w: 320, h: 240 },
  bmp: { w: 320, h: 240 },
  huge: { w: 6000, h: 4000 },
}

export const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', txt: 'text/plain', gif: 'image/gif', bmp: 'image/bmp',
}

export const mimeOf = (path: string) => MIME[path.split('.').pop()!.toLowerCase()] ?? 'application/octet-stream'
export const readAsset = (path: string) => readFileSync(path)
