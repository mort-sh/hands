/** Static poses that can be bound to an action with hold-to-confirm. */
export const ACTION_POSES = ['fist', 'point', 'victory', 'thumbsUp', 'rock'] as const;
export type ActionPose = (typeof ACTION_POSES)[number];

/**
 * Actions a pose can trigger. `grab-pan` is continuous (pan while the pose is held); the rest are
 * one-shot ids from the action registry.
 */
export const POSE_ACTIONS = [
  'none',
  'grab-pan',
  'fit',
  'undo',
  'redo',
  'pause',
  'deselect',
  'select-all',
  'zoom-selection',
  'zoom-100',
  'reset-view',
  'arrange',
  'duplicate',
] as const;
export type PoseAction = (typeof POSE_ACTIONS)[number];

export type DominantHand = 'either' | 'Left' | 'Right';

export interface Tuning {
  smoothing: { enabled: boolean; minCutoff: number; beta: number; dCutoff: number };
  /** Short-horizon cursor extrapolation along the filtered velocity, ms (0 = off). */
  predictionMs: number;
  /**
   * When the camera delivers at most 2/3 as many frames as the display draws (e.g. 30 fps on
   * 60 Hz, or a ~20 fps CPU delegate), each new hand sample is reached in two display-frame steps,
   * so pans and drags move on every frame instead of every other one. Cost: the final position
   * lands one display frame later (measured +11 ms cursor lag at 30 fps / 60 Hz; never more than one
   * display frame). Opt-in (off by default: latency comes first). Off, or when the camera keeps up
   * with the display, adds no latency.
   */
  upsample: boolean;
  /**
   * Thumb-tip↔finger-tip distance divided by palm length (see `PinchLatch`). Engage below `enter`;
   * release `release` above the pinch's own contact level, never later than the absolute `exit`;
   * an open frame confirms the release `releaseMs` after the first open frame. A track cannot pinch
   * during its first `minTrackMs` (blocks "arrived pinched" grabs and short phantom detections).
   */
  pinch: { enter: number; exit: number; release: number; releaseMs: number; minTrackMs: number };
  /** Smart-guide snapping while moving / resizing items (screen-px thresholds). */
  snap: { enabled: boolean; thresholdPx: number; handThresholdPx: number; spacing: boolean };
  tap: { maxMs: number; maxMovePx: number };
  lostGraceMs: number;
  /** Grace for a hand whose pinch is engaged (motion blur drops detections in fast drags), ms. */
  pinchLostGraceMs: number;
  /**
   * Hand cursor operates the DOM chrome (see app/handUi.ts). `dwellMs` > 0: an open hand held on a
   * control clicks it (accessibility; 0 = off).
   */
  handUi: {
    enabled: boolean;
    magnetPx: number;
    clickSlopPx: number;
    scrollSlopPx: number;
    steadyPinch: boolean;
    dwellMs: number;
    hints: boolean;
  };
  /** A second pinch joins a running one-hand gesture only after these debounces (phantom hands). */
  twoHand: { joinMs: number; minTrackMs: number };
  /**
   * A short real release in the middle of a move resumes the same drag (see GestureEngine). Only a
   * release while the hand is still moving (≥ `minSpeed` px/s) is a micro-release; a release with
   * the hand at rest is a real drop.
   */
  regrab: { enabled: boolean; windowMs: number; radiusPx: number; minSpeed: number };
  /** Radial (pie) menu: pinch-and-hold still (hand), right-button / long-press hold (pointer), R. */
  radial: {
    enabled: boolean;
    mouse: boolean;
    holdMs: number;
    holdMovePx: number;
    ringDelayMs: number;
    deadZonePx: number;
    pushPx: number;
    escapePx: number;
    /** Hand: a slice must stay highlighted this long (with the hand within `armMovePx`) to arm. */
    armMs: number;
    armMovePx: number;
    rotateInput: 'twist' | 'dial';
  };
  /** Momentum after a hand pan is released while moving. */
  kinetic: { enabled: boolean; decayMs: number; minSpeed: number };
  /** The camera follows a drag that reaches the viewport edge. */
  autoPan: { enabled: boolean; edgePx: number; pointerEdgePx: number; maxSpeed: number; delayMs: number };
  /** Two quick pinches: zoom to the image / fit all. */
  doublePinch: { enabled: boolean; maxGapMs: number; maxDistPx: number };
  /** Drag dock: the toolbar turns into drop targets (delete / duplicate / back) during a move. */
  dock: { enabled: boolean; armMs: number };
  minConfidence: number;
  oneHandZoomPerPx: number;
  /** Sub-rectangle of the (mirrored) camera frame mapped onto the whole viewport, normalized. */
  activeArea: { x0: number; y0: number; x1: number; y1: number };
  mirror: boolean;
  cursorSpeed: number;
  /** Pose → action bindings. */
  poseActions: Record<ActionPose, PoseAction>;
  /** Hold-to-confirm duration for one-shot pose actions, ms. */
  poseHoldMs: number;
  /** Hold duration before a `grab-pan` pose starts panning, ms. */
  grabHoldMs: number;
  /** Max cursor travel while holding a pose before the hold restarts, px. */
  poseMaxMovePx: number;
  /** One-hand gestures only from this hand (the other hand can still join two-hand gestures). */
  dominantHand: DominantHand;
}

export const DEFAULT_TUNING: Tuning = {
  smoothing: { enabled: true, minCutoff: 1.2, beta: 0.02, dCutoff: 1 },
  predictionMs: 0,
  upsample: false,
  pinch: { enter: 0.22, exit: 0.32, release: 0.07, releaseMs: 15, minTrackMs: 100 },
  snap: { enabled: true, thresholdPx: 6, handThresholdPx: 10, spacing: true },
  tap: { maxMs: 300, maxMovePx: 16 },
  lostGraceMs: 150,
  pinchLostGraceMs: 400,
  handUi: { enabled: true, magnetPx: 24, clickSlopPx: 24, scrollSlopPx: 12, steadyPinch: true, dwellMs: 0, hints: true },
  twoHand: { joinMs: 60, minTrackMs: 200 },
  regrab: { enabled: true, windowMs: 250, radiusPx: 48, minSpeed: 30 },
  radial: {
    enabled: true,
    mouse: true,
    holdMs: 500,
    holdMovePx: 10,
    ringDelayMs: 150,
    deadZonePx: 28,
    pushPx: 96,
    escapePx: 200,
    armMs: 300,
    armMovePx: 12,
    rotateInput: 'twist',
  },
  kinetic: { enabled: true, decayMs: 325, minSpeed: 300 },
  autoPan: { enabled: true, edgePx: 64, pointerEdgePx: 32, maxSpeed: 1500, delayMs: 120 },
  doublePinch: { enabled: true, maxGapMs: 350, maxDistPx: 32 },
  dock: { enabled: true, armMs: 250 },
  minConfidence: 0.5,
  oneHandZoomPerPx: 0.006,
  activeArea: { x0: 0.12, y0: 0.15, x1: 0.88, y1: 0.78 },
  mirror: true,
  cursorSpeed: 1,
  poseActions: { fist: 'grab-pan', point: 'none', victory: 'fit', thumbsUp: 'undo', rock: 'pause' },
  poseHoldMs: 600,
  grabHoldMs: 250,
  poseMaxMovePx: 48,
  dominantHand: 'either',
};

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export function cloneTuning(t: Tuning): Tuning {
  return {
    ...t,
    smoothing: { ...t.smoothing },
    pinch: { ...t.pinch },
    snap: { ...t.snap },
    tap: { ...t.tap },
    activeArea: { ...t.activeArea },
    handUi: { ...t.handUi },
    twoHand: { ...t.twoHand },
    regrab: { ...t.regrab },
    radial: { ...t.radial },
    kinetic: { ...t.kinetic },
    autoPan: { ...t.autoPan },
    doublePinch: { ...t.doublePinch },
    dock: { ...t.dock },
    poseActions: { ...t.poseActions },
  };
}

const isPoseAction = (v: unknown): v is PoseAction => (POSE_ACTIONS as readonly unknown[]).includes(v);
const DOMINANT: readonly unknown[] = ['either', 'Left', 'Right'];

/** Merges a partial patch into `target` in place, ignoring unknown keys and invalid values. */
export function mergeTuning(target: Tuning, patch: DeepPartial<Tuning>): Tuning {
  const rec = (t: Record<string, unknown>, p: Record<string, unknown>, path: string) => {
    for (const k of Object.keys(p)) {
      if (!(k in t)) continue;
      const pv = p[k];
      const tv = t[k];
      if (path === 'poseActions') {
        if (isPoseAction(pv)) t[k] = pv;
      } else if (k === 'dominantHand') {
        if (DOMINANT.includes(pv)) t[k] = pv;
      } else if (k === 'rotateInput') {
        if (pv === 'twist' || pv === 'dial') t[k] = pv;
      } else if (tv && typeof tv === 'object' && pv && typeof pv === 'object') {
        rec(tv as Record<string, unknown>, pv as Record<string, unknown>, k);
      } else if (typeof tv === 'number' && typeof pv === 'number' && Number.isFinite(pv)) {
        t[k] = pv;
      } else if (typeof tv === 'boolean' && typeof pv === 'boolean') {
        t[k] = pv;
      }
    }
  };
  rec(target as unknown as Record<string, unknown>, patch as Record<string, unknown>, '');
  const a = target.activeArea;
  a.x0 = Math.min(Math.max(a.x0, 0), 0.9);
  a.y0 = Math.min(Math.max(a.y0, 0), 0.9);
  if (a.x1 - a.x0 < 0.1) a.x1 = Math.min(1, a.x0 + 0.1);
  if (a.y1 - a.y0 < 0.1) a.y1 = Math.min(1, a.y0 + 0.1);
  const p = target.pinch;
  p.enter = Math.min(0.6, Math.max(0.05, p.enter));
  p.release = Math.min(0.3, Math.max(0.02, p.release));
  p.releaseMs = Math.min(200, Math.max(0, p.releaseMs));
  p.minTrackMs = Math.min(500, Math.max(0, p.minTrackMs));
  if (p.exit < p.enter + 0.02) p.exit = p.enter + 0.02;
  const s = target.snap;
  s.thresholdPx = Math.min(24, Math.max(2, s.thresholdPx));
  s.handThresholdPx = Math.min(32, Math.max(2, s.handThresholdPx));
  target.cursorSpeed = Math.min(4, Math.max(0.25, target.cursorSpeed));
  target.poseHoldMs = Math.min(3000, Math.max(150, target.poseHoldMs));
  target.grabHoldMs = Math.min(2000, Math.max(0, target.grabHoldMs));
  target.pinchLostGraceMs = Math.min(1500, Math.max(target.lostGraceMs, target.pinchLostGraceMs));
  const u = target.handUi;
  u.magnetPx = Math.min(48, Math.max(0, u.magnetPx));
  u.clickSlopPx = Math.min(64, Math.max(4, u.clickSlopPx));
  u.scrollSlopPx = Math.min(48, Math.max(4, u.scrollSlopPx));
  u.dwellMs = u.dwellMs <= 0 ? 0 : Math.min(2500, Math.max(500, u.dwellMs));
  target.twoHand.joinMs = Math.min(300, Math.max(0, target.twoHand.joinMs));
  target.twoHand.minTrackMs = Math.min(1000, Math.max(0, target.twoHand.minTrackMs));
  const g = target.regrab;
  g.windowMs = Math.min(600, Math.max(0, g.windowMs));
  g.radiusPx = Math.min(160, Math.max(8, g.radiusPx));
  g.minSpeed = Math.min(1000, Math.max(0, g.minSpeed));
  const r = target.radial;
  r.holdMs = Math.min(1500, Math.max(250, r.holdMs));
  r.holdMovePx = Math.min(32, Math.max(4, r.holdMovePx));
  r.ringDelayMs = Math.min(r.holdMs, Math.max(0, r.ringDelayMs));
  r.deadZonePx = Math.min(80, Math.max(12, r.deadZonePx));
  r.pushPx = Math.min(240, Math.max(r.deadZonePx + 24, r.pushPx));
  r.escapePx = Math.min(480, Math.max(r.pushPx + 40, r.escapePx));
  r.armMs = Math.min(1500, Math.max(0, r.armMs));
  r.armMovePx = Math.min(48, Math.max(2, r.armMovePx));
  const k = target.kinetic;
  k.decayMs = Math.min(1200, Math.max(100, k.decayMs));
  k.minSpeed = Math.min(2000, Math.max(50, k.minSpeed));
  const ap = target.autoPan;
  ap.edgePx = Math.min(160, Math.max(16, ap.edgePx));
  ap.pointerEdgePx = Math.min(96, Math.max(8, ap.pointerEdgePx));
  ap.maxSpeed = Math.min(5000, Math.max(200, ap.maxSpeed));
  ap.delayMs = Math.min(1000, Math.max(0, ap.delayMs));
  const dp = target.doublePinch;
  dp.maxGapMs = Math.min(800, Math.max(150, dp.maxGapMs));
  dp.maxDistPx = Math.min(96, Math.max(8, dp.maxDistPx));
  target.dock.armMs = Math.min(1000, Math.max(0, target.dock.armMs));
  return target;
}
