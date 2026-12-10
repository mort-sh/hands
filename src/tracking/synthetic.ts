import { ANCHOR_WEIGHTS, type Handedness, LANDMARK_FLOATS, type Pose } from './landmarks';
import type { Tuning } from './tuning';

export type SyntheticPose = Exclude<Pose, 'unknown'>;

export interface SyntheticHand {
  handedness: Handedness;
  pose: SyntheticPose;
  /** Viewport CSS px where the cursor must land. */
  x: number;
  y: number;
  /** Palm length as a fraction of camera-frame height. */
  size?: number;
  /** Hand roll, radians, clockwise on screen; 0 = fingers up. */
  rotation?: number;
  score?: number;
}

export interface MappingContext {
  viewportWidth: number;
  viewportHeight: number;
  /** Camera frame width / height. */
  aspect: number;
  tuning: Pick<Tuning, 'activeArea' | 'mirror' | 'cursorSpeed'>;
}

export const DEFAULT_HAND_SIZE = 0.16;

type P3 = readonly [number, number, number];

// Canonical hand in "display space" (as seen on the mirrored screen) for a LEFT hand: thumb at +x,
// wrist at origin, fingers up (−y), units = palm length. Right hands mirror x.
const WRIST: P3 = [0, 0, 0];
const THUMB_CMC: P3 = [0.25, -0.15, 0];
const MCP = {
  index: [0.28, -0.95, 0] as P3,
  middle: [0.05, -1.0, 0] as P3,
  ring: [-0.17, -0.95, 0] as P3,
  pinky: [-0.36, -0.85, 0] as P3,
};
const EXTENDED = {
  index: [[0.33, -1.35, 0], [0.36, -1.6, 0], [0.38, -1.82, 0]] as P3[],
  middle: [[0.05, -1.45, 0], [0.05, -1.72, 0], [0.05, -1.95, 0]] as P3[],
  ring: [[-0.2, -1.35, 0], [-0.22, -1.6, 0], [-0.23, -1.8, 0]] as P3[],
  pinky: [[-0.42, -1.15, 0], [-0.46, -1.35, 0], [-0.49, -1.52, 0]] as P3[],
};
const curled = (m: P3): P3[] => [
  [m[0], m[1] - 0.28, -0.15],
  [m[0], m[1] - 0.12, -0.25],
  [m[0], m[1] + 0.08, -0.2],
];
const THUMB = {
  open: [[0.45, -0.35, 0], [0.6, -0.55, 0], [0.72, -0.72, 0]] as P3[],
  tucked: [[0.4, -0.4, 0], [0.32, -0.62, -0.1], [0.12, -0.7, -0.15]] as P3[],
  up: [[0.42, -0.55, 0], [0.52, -1.05, 0], [0.6, -1.5, 0]] as P3[],
  pinchIndex: [[0.45, -0.45, 0], [0.6, -0.8, 0], [0.58, -1.17, -0.05]] as P3[],
  pinchMiddle: [[0.45, -0.45, 0], [0.5, -0.78, 0], [0.4, -1.1, -0.05]] as P3[],
};
const INDEX_PINCH: P3[] = [[0.36, -1.32, 0], [0.5, -1.33, -0.05], [0.6, -1.22, -0.05]];
const MIDDLE_PINCH: P3[] = [[0.1, -1.4, 0], [0.24, -1.33, -0.05], [0.36, -1.15, -0.05]];

type FingerShape = 'ext' | 'curl';

function poseShape(pose: SyntheticPose): {
  thumb: P3[];
  index: P3[];
  middle: P3[];
  ring: FingerShape;
  pinky: FingerShape;
} {
  const ext = (f: keyof typeof EXTENDED) => EXTENDED[f];
  const cur = (f: keyof typeof MCP) => curled(MCP[f]);
  switch (pose) {
    case 'open':
      return { thumb: THUMB.open, index: ext('index'), middle: ext('middle'), ring: 'ext', pinky: 'ext' };
    case 'pinch':
      return { thumb: THUMB.pinchIndex, index: INDEX_PINCH, middle: ext('middle'), ring: 'ext', pinky: 'ext' };
    case 'middlePinch':
      return { thumb: THUMB.pinchMiddle, index: ext('index'), middle: MIDDLE_PINCH, ring: 'ext', pinky: 'ext' };
    case 'fist':
      return { thumb: THUMB.tucked, index: cur('index'), middle: cur('middle'), ring: 'curl', pinky: 'curl' };
    case 'point':
      return { thumb: THUMB.tucked, index: ext('index'), middle: cur('middle'), ring: 'curl', pinky: 'curl' };
    case 'victory':
      return { thumb: THUMB.tucked, index: ext('index'), middle: ext('middle'), ring: 'curl', pinky: 'curl' };
    case 'thumbsUp':
      return { thumb: THUMB.up, index: cur('index'), middle: cur('middle'), ring: 'curl', pinky: 'curl' };
    case 'rock':
      return { thumb: THUMB.tucked, index: ext('index'), middle: cur('middle'), ring: 'curl', pinky: 'ext' };
  }
}

/** Local (display-space, palm units) 21 landmarks for a pose, left-hand chirality. */
export function localPose(pose: SyntheticPose): P3[] {
  const s = poseShape(pose);
  return [
    WRIST,
    THUMB_CMC,
    ...s.thumb,
    MCP.index,
    ...s.index,
    MCP.middle,
    ...s.middle,
    MCP.ring,
    ...(s.ring === 'ext' ? EXTENDED.ring : curled(MCP.ring)),
    MCP.pinky,
    ...(s.pinky === 'ext' ? EXTENDED.pinky : curled(MCP.pinky)),
  ];
}

/** Inverse of the cursor mapping: viewport px → display-normalized (mirrored) frame coords. */
export function screenToDisplayNorm(sx: number, sy: number, ctx: MappingContext, out: Float64Array): void {
  const { activeArea: a, cursorSpeed } = ctx.tuning;
  const cx = ctx.viewportWidth / 2;
  const cy = ctx.viewportHeight / 2;
  const gx = cx + (sx - cx) / cursorSpeed;
  const gy = cy + (sy - cy) / cursorSpeed;
  out[0] = a.x0 + (gx / ctx.viewportWidth) * (a.x1 - a.x0);
  out[1] = a.y0 + (gy / ctx.viewportHeight) * (a.y1 - a.y0);
}

/** Forward cursor mapping: anchor in unmirrored camera-normalized coords → viewport px. */
export function cameraNormToScreen(ax: number, ay: number, ctx: MappingContext, out: Float64Array): void {
  const { activeArea: a, mirror, cursorSpeed } = ctx.tuning;
  const u = mirror ? 1 - ax : ax;
  const gx = ((u - a.x0) / (a.x1 - a.x0)) * ctx.viewportWidth;
  const gy = ((ay - a.y0) / (a.y1 - a.y0)) * ctx.viewportHeight;
  const cx = ctx.viewportWidth / 2;
  const cy = ctx.viewportHeight / 2;
  out[0] = cx + (gx - cx) * cursorSpeed;
  out[1] = cy + (gy - cy) * cursorSpeed;
}

const tmp2 = new Float64Array(2);

/**
 * Builds 21 MediaPipe-style landmarks (normalized, unmirrored camera frame) for a hand whose
 * cursor maps exactly to (hand.x, hand.y) under `ctx`.
 */
export function generateLandmarks(hand: SyntheticHand, ctx: MappingContext, out?: Float32Array): Float32Array {
  const lm = out ?? new Float32Array(LANDMARK_FLOATS);
  const pts = localPose(hand.pose);
  const size = hand.size ?? DEFAULT_HAND_SIZE;
  const rot = hand.rotation ?? 0;
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  const flip = hand.handedness === 'Right' ? -1 : 1;
  for (let i = 0; i < 21; i++) {
    const p = pts[i]!;
    const x = p[0] * flip;
    const y = p[1];
    const rx = x * c - y * s;
    const ry = x * s + y * c;
    lm[i * 3] = (rx * size) / ctx.aspect; // display-normalized u
    lm[i * 3 + 1] = ry * size;
    lm[i * 3 + 2] = (p[2] * size) / ctx.aspect;
  }
  let ax = 0;
  let ay = 0;
  for (const [i, w] of ANCHOR_WEIGHTS) {
    ax += lm[i * 3]! * w;
    ay += lm[i * 3 + 1]! * w;
  }
  screenToDisplayNorm(hand.x, hand.y, ctx, tmp2);
  const dx = tmp2[0]! - ax;
  const dy = tmp2[1]! - ay;
  const mirror = ctx.tuning.mirror;
  for (let i = 0; i < 21; i++) {
    const u = lm[i * 3]! + dx;
    lm[i * 3] = mirror ? 1 - u : u;
    lm[i * 3 + 1] = lm[i * 3 + 1]! + dy;
  }
  return lm;
}
