import type { Handedness, Pose, RawFrame, RawHand, RawLandmark } from './types'

/** Local hand model in "hand-length" units: wrist at origin, y negative = toward fingertips (image-up). */
const OPEN: Array<[number, number]> = [
  [0, 0],
  [-0.45, -0.3], [-0.75, -0.6], [-0.95, -0.85], [-1.1, -1.1], // thumb
  [-0.4, -1.0], [-0.42, -1.45], [-0.43, -1.75], [-0.44, -2.0], // index
  [0, -1.05], [0, -1.55], [0, -1.9], [0, -2.15], // middle
  [0.38, -1.0], [0.4, -1.45], [0.41, -1.75], [0.42, -1.97], // ring
  [0.72, -0.9], [0.78, -1.25], [0.8, -1.48], [0.82, -1.65], // pinky
]

function localLandmarks(pose: Pose): Array<[number, number]> {
  const p = OPEN.map(([x, y]) => [x, y] as [number, number])
  const curl = (base: number) => {
    const mcp = p[base]!
    p[base + 1] = [mcp[0], mcp[1] - 0.3]
    p[base + 2] = [mcp[0], mcp[1] - 0.1]
    p[base + 3] = [mcp[0], mcp[1] + 0.2]
  }
  switch (pose) {
    case 'fist':
      ;[5, 9, 13, 17].forEach(curl)
      p[2] = [-0.5, -0.7]; p[3] = [-0.3, -0.8]; p[4] = [-0.1, -0.85]
      break
    case 'pinch':
      p[6] = [-0.5, -1.4]; p[7] = [-0.6, -1.55]; p[8] = [-0.7, -1.5]
      p[4] = [-0.7, -1.5]; p[3] = [-0.85, -1.25]
      break
    case 'middlePinch':
      p[10] = [-0.1, -1.5]; p[11] = [-0.25, -1.55]; p[12] = [-0.35, -1.5]
      p[4] = [-0.35, -1.5]; p[3] = [-0.7, -1.2]
      break
    case 'point':
      ;[9, 13, 17].forEach(curl)
      p[2] = [-0.5, -0.7]; p[3] = [-0.3, -0.8]; p[4] = [-0.1, -0.85]
      break
    case 'victory':
      ;[13, 17].forEach(curl)
      p[2] = [-0.5, -0.7]; p[3] = [-0.3, -0.8]; p[4] = [-0.1, -0.85]
      break
    case 'thumbsUp':
      ;[5, 9, 13, 17].forEach(curl)
      p[2] = [-0.55, -0.8]; p[3] = [-0.6, -1.3]; p[4] = [-0.62, -1.7]
      break
    case 'open':
      break
  }
  return p
}

export interface RawHandOptions {
  handedness?: Handedness
  /** wrist position, normalised image coords 0..1 */
  x?: number
  y?: number
  /** wrist -> middle-MCP length in normalised units */
  size?: number
  rotationRad?: number
  pose?: Pose
  score?: number
}

/** Procedural 21-landmark hand. Approximate geometry: good enough for "plausible hand" raw-path tests. */
export function makeRawHand(o: RawHandOptions = {}): RawHand {
  const { handedness = 'Right', x = 0.5, y = 0.6, size = 0.15, rotationRad = 0, pose = 'open', score = 0.95 } = o
  const c = Math.cos(rotationRad), s = Math.sin(rotationRad)
  const landmarks: RawLandmark[] = localLandmarks(pose).map(([lx, ly]) => [
    x + (lx * c - ly * s) * size,
    y + (lx * s + ly * c) * size,
    0,
  ])
  return { handedness, score, landmarks }
}

export const rawFrame = (t: number | undefined, ...hands: RawHand[]): RawFrame => ({ ...(t === undefined ? {} : { t }), hands })

/** Malformed / implausible hands a robust pipeline must ignore or survive without throwing or corrupting state. */
export function garbageRawHands(): Record<string, RawHand> {
  const good = makeRawHand()
  const map = (f: (l: RawLandmark) => RawLandmark) => good.landmarks.map(f)
  return {
    lowScore: { ...good, score: 0.05 },
    zeroScore: { ...good, score: 0 },
    nanLandmarks: { ...good, landmarks: map(() => [NaN, NaN, NaN]) },
    infLandmarks: { ...good, landmarks: map(() => [Infinity, -Infinity, 0]) },
    allZero: { ...good, landmarks: map(() => [0, 0, 0]) },
    farOutside: { ...good, landmarks: map(([x, y, z]) => [x * 1000, y * -1000, z]) },
    tooFewLandmarks: { ...good, landmarks: good.landmarks.slice(0, 5) },
    noLandmarks: { ...good, landmarks: [] },
  }
}
