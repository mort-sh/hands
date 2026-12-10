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
   * an open frame confirms the release `releaseMs` after the first open frame.
   */
  pinch: { enter: number; exit: number; release: number; releaseMs: number };
  /** Smart-guide snapping while moving / resizing items (screen-px thresholds). */
  snap: { enabled: boolean; thresholdPx: number; handThresholdPx: number; spacing: boolean };
  tap: { maxMs: number; maxMovePx: number };
  lostGraceMs: number;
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
  pinch: { enter: 0.22, exit: 0.32, release: 0.07, releaseMs: 15 },
  snap: { enabled: true, thresholdPx: 6, handThresholdPx: 10, spacing: true },
  tap: { maxMs: 300, maxMovePx: 16 },
  lostGraceMs: 150,
  minConfidence: 0.5,
  oneHandZoomPerPx: 0.006,
  activeArea: { x0: 0.1, y0: 0.1, x1: 0.9, y1: 0.9 },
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
  if (p.exit < p.enter + 0.02) p.exit = p.enter + 0.02;
  const s = target.snap;
  s.thresholdPx = Math.min(24, Math.max(2, s.thresholdPx));
  s.handThresholdPx = Math.min(32, Math.max(2, s.handThresholdPx));
  target.cursorSpeed = Math.min(4, Math.max(0.25, target.cursorSpeed));
  target.poseHoldMs = Math.min(3000, Math.max(150, target.poseHoldMs));
  target.grabHoldMs = Math.min(2000, Math.max(0, target.grabHoldMs));
  return target;
}
