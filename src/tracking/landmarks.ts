/** MediaPipe hand landmark indices. */
export const LM = {
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
} as const;

export const NUM_LANDMARKS = 21;
export const LANDMARK_FLOATS = NUM_LANDMARKS * 3;

/** Skeleton edges for drawing. */
export const HAND_EDGES: readonly (readonly [number, number])[] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

export type Handedness = 'Left' | 'Right';
export type Pose =
  | 'open'
  | 'pinch'
  | 'middlePinch'
  | 'fist'
  | 'point'
  | 'victory'
  | 'thumbsUp'
  | 'rock'
  | 'unknown';

/** One detected hand as delivered by a source (camera or synthetic). */
export interface RawHandInput {
  handedness: Handedness;
  score: number;
  /** 21×(x,y,z) normalized, unmirrored camera frame. */
  landmarks: Float32Array;
}

/** Cursor anchor weights: blend of the thumb/index pinch point and the index knuckle (stable while pinching). */
export const ANCHOR_WEIGHTS: readonly (readonly [number, number])[] = [
  [LM.THUMB_TIP, 0.325],
  [LM.INDEX_TIP, 0.325],
  [LM.INDEX_MCP, 0.35],
];

/** Writes the anchor point (normalized camera coords) of `lm` into out[0..1]. */
export function anchorPoint(lm: Float32Array, out: Float64Array): void {
  let x = 0;
  let y = 0;
  for (let k = 0; k < ANCHOR_WEIGHTS.length; k++) {
    const i = ANCHOR_WEIGHTS[k]![0];
    const w = ANCHOR_WEIGHTS[k]![1];
    x += lm[i * 3]! * w;
    y += lm[i * 3 + 1]! * w;
  }
  out[0] = x;
  out[1] = y;
}

/** Distance between landmarks a and b in frame-height units (x scaled by aspect; z ~ x scale). */
export function lmDist(lm: Float32Array, a: number, b: number, aspect: number): number {
  const dx = (lm[a * 3]! - lm[b * 3]!) * aspect;
  const dy = lm[a * 3 + 1]! - lm[b * 3 + 1]!;
  const dz = (lm[a * 3 + 2]! - lm[b * 3 + 2]!) * aspect;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Palm length: wrist → middle-finger MCP, frame-height units. Used to normalise all distances. */
export function palmLength(lm: Float32Array, aspect: number): number {
  return Math.max(1e-4, lmDist(lm, LM.WRIST, LM.MIDDLE_MCP, aspect));
}

/** Per-frame hand measurements (scale-invariant). */
export interface HandMetrics {
  palm: number;
  /** thumb tip ↔ index tip / palm */
  indexPinch: number;
  /** thumb tip ↔ middle tip / palm */
  middlePinch: number;
  /** finger tip → own MCP / palm, for index, middle, ring, pinky */
  reach: Float64Array;
  /** extension ratio tip→wrist / pip→wrist for index, middle, ring, pinky */
  ext: Float64Array;
  thumbExtended: boolean;
  thumbUp: boolean;
}

export function createMetrics(): HandMetrics {
  return {
    palm: 1,
    indexPinch: 1,
    middlePinch: 1,
    reach: new Float64Array(4),
    ext: new Float64Array(4),
    thumbExtended: false,
    thumbUp: false,
  };
}

const FINGERS = [
  [LM.INDEX_MCP, LM.INDEX_PIP, LM.INDEX_TIP],
  [LM.MIDDLE_MCP, LM.MIDDLE_PIP, LM.MIDDLE_TIP],
  [LM.RING_MCP, LM.RING_PIP, LM.RING_TIP],
  [LM.PINKY_MCP, LM.PINKY_PIP, LM.PINKY_TIP],
] as const;

export function measureHand(lm: Float32Array, aspect: number, m: HandMetrics): HandMetrics {
  const palm = palmLength(lm, aspect);
  m.palm = palm;
  m.indexPinch = lmDist(lm, LM.THUMB_TIP, LM.INDEX_TIP, aspect) / palm;
  m.middlePinch = lmDist(lm, LM.THUMB_TIP, LM.MIDDLE_TIP, aspect) / palm;
  for (let f = 0; f < 4; f++) {
    const finger = FINGERS[f]!;
    const mcp = finger[0];
    const pip = finger[1];
    const tip = finger[2];
    m.reach[f] = lmDist(lm, tip, mcp, aspect) / palm;
    m.ext[f] = lmDist(lm, tip, LM.WRIST, aspect) / Math.max(1e-4, lmDist(lm, pip, LM.WRIST, aspect));
  }
  const thumbReach = lmDist(lm, LM.THUMB_TIP, LM.INDEX_MCP, aspect) / palm;
  m.thumbExtended = thumbReach > 0.6;
  // Thumb pointing up in the image, independent of hand roll.
  m.thumbUp = lm[LM.THUMB_MCP * 3 + 1]! - lm[LM.THUMB_TIP * 3 + 1]! > 0.35 * palm;
  return m;
}

const EXTENDED = 1.12;
const CURLED = 0.98;

/** Classifies the static (non-pinch) pose from metrics. Pinch states come from hysteresis. */
export function classifyShape(m: HandMetrics): Pose {
  let ext = 0;
  let curled = 0;
  const e = m.ext;
  for (let f = 0; f < 4; f++) {
    if (e[f]! > EXTENDED) ext |= 1 << f;
    else if (e[f]! < CURLED) curled |= 1 << f;
  }
  if (curled === 0b1111) {
    if (m.thumbExtended && m.thumbUp) return 'thumbsUp';
    return 'fist';
  }
  if (ext === 0b0001 && (curled & 0b1110) === 0b1110) return 'point';
  if (ext === 0b0011 && (curled & 0b1100) === 0b1100) return 'victory';
  if (ext === 0b1001 && (curled & 0b0110) === 0b0110) return 'rock';
  if (ext === 0b1111) return 'open';
  if (ext !== 0 && curled === 0) return 'open';
  return 'unknown';
}

/** Index finger must be reaching out (not curled into a fist) for a pinch to count. */
export const PINCH_MIN_REACH = 0.3;
