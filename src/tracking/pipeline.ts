import {
  anchorPoint,
  classifyShape,
  createMetrics,
  type Handedness,
  type HandMetrics,
  LANDMARK_FLOATS,
  measureHand,
  PINCH_MIN_REACH,
  type Pose,
  type RawHandInput,
} from './landmarks';
import { OneEuroFilter } from './oneEuro';
import { cameraNormToScreen, type MappingContext } from './synthetic';
import type { Tuning } from './tuning';

/**
 * Fast hand motion blurs the camera image and can inflate the measured thumb↔finger gap. While
 * engaged, the release threshold rises by up to `FAST_RELEASE_BONUS` as the raw cursor speed goes
 * from `FAST_SPEED_MIN` to `FAST_SPEED_MAX` px/s — but never above the absolute `pinch.exit`, so a
 * visibly open hand releases at any speed.
 */
export const FAST_RELEASE_BONUS = 0.08;
const FAST_SPEED_MIN = 400;
const FAST_SPEED_MAX = 1600;
/** After a release, a re-pinch engages this far below the threshold it released at. */
export const PINCH_REARM_GAP = 0.03;

/**
 * Pinch latch (one per finger). Allocation free. See docs/TEST_API.md §11.1.
 *  - engage: ratio below `enter` (or, right after a release, below the re-arm level);
 *  - adaptive release: `release` above the lowest two-frame maximum seen during this pinch (the
 *    user's own contact level), capped by the absolute `exit` — so it lets go as soon as the
 *    fingertips visibly part, whatever their personal "touching" ratio is;
 *  - an open frame starts a pending release (motion frozen); the next open frame ≥ `releaseMs`
 *    later confirms it, or the first one does when the ratio was already rising through the band.
 */
export class PinchLatch {
  engaged = false;
  /** Engaged on this frame. */
  down = false;
  /** Release confirmed on this frame. */
  up = false;
  /** Fingers apart but release not yet confirmed (motion is frozen meanwhile). */
  pending = false;
  startT = 0;
  startX = 0;
  startY = 0;
  /** Cursor at the last frame the pinch was closed. */
  holdX = 0;
  holdY = 0;
  /** Frame time of the last closed frame. */
  holdT = 0;
  /** Max cursor distance from the start while closed, px. */
  travel = 0;
  /** Closed duration measured to the first open frame (valid when `up`). */
  duration = 0;
  /** Ratio fed on the latest frame. */
  ratio = Number.POSITIVE_INFINITY;
  /** Adaptive contact level while engaged (lowest two-frame maximum), else +∞. */
  contact = Number.POSITIVE_INFINITY;
  /** Engage threshold in force on the latest frame. */
  engageAt = 0;
  /** Release threshold in force on the latest frame (while not engaged: the most it could be). */
  releaseAt = 0;
  private prev = Number.POSITIVE_INFINITY;
  private rearm = Number.POSITIVE_INFINITY;
  private firstOpenT = 0;

  /** `speed`: raw cursor speed, px/s (widens the release threshold during fast motion, up to `exit`). */
  update(ratio: number, gateOk: boolean, p: Tuning['pinch'], t: number, x: number, y: number, speed = 0): void {
    this.down = false;
    this.up = false;
    const prev = this.prev;
    this.prev = ratio;
    this.ratio = ratio;
    if (!this.engaged) {
      if (!gateOk || ratio > p.enter) this.rearm = Number.POSITIVE_INFINITY;
      const e = Math.min(p.enter, this.rearm);
      this.engageAt = e;
      this.releaseAt = Math.min(p.exit, e + p.release);
      if (gateOk && ratio < e) {
        this.engaged = true;
        this.down = true;
        this.pending = false;
        this.rearm = Number.POSITIVE_INFINITY;
        this.contact = Math.min(p.enter, Math.max(ratio, prev));
        this.startT = this.holdT = t;
        this.startX = this.holdX = x;
        this.startY = this.holdY = y;
        this.travel = 0;
        this.releaseAt = Math.min(p.exit, this.contact + p.release);
      }
      return;
    }
    const fast = Math.min(1, Math.max(0, (speed - FAST_SPEED_MIN) / (FAST_SPEED_MAX - FAST_SPEED_MIN)));
    const threshold = Math.min(p.exit, Math.min(p.exit, this.contact + p.release) + FAST_RELEASE_BONUS * fast);
    this.releaseAt = threshold;
    if (gateOk && ratio <= threshold) {
      const two = Math.max(ratio, prev);
      if (two < this.contact) this.contact = two;
      this.pending = false;
      this.holdX = x;
      this.holdY = y;
      this.holdT = t;
      const d = Math.hypot(x - this.startX, y - this.startY);
      if (d > this.travel) this.travel = d;
      return;
    }
    if (!this.pending) {
      this.pending = true;
      this.firstOpenT = t;
      // Opening-velocity cue: the previous (closed) frame was already well into the band and the
      // ratio keeps rising → the fingers are parting, no need to wait for a second open frame.
      // Not during fast motion, where blur makes the ratio noisy (two open frames are needed then).
      if (gateOk && fast === 0 && prev > this.contact + p.release / 2 && ratio > prev) {
        this.release(threshold, p);
        return;
      }
    }
    if (t - this.firstOpenT >= p.releaseMs) this.release(threshold, p);
  }

  /**
   * After a release, a re-pinch must close `PINCH_REARM_GAP` below the release point (which may be
   * below `enter` for tight pinchers), until the ratio has risen above `enter` on a later frame.
   */
  private release(threshold: number, p: Tuning['pinch']): void {
    this.engaged = false;
    this.pending = false;
    this.up = true;
    this.duration = this.firstOpenT - this.startT;
    this.contact = Number.POSITIVE_INFINITY;
    this.rearm = threshold - PINCH_REARM_GAP;
    this.engageAt = Math.min(p.enter, this.rearm);
    this.releaseAt = Math.min(p.exit, this.engageAt + p.release);
  }

  /** Force-release (hand lost / reset). Not a tap. */
  reset(): void {
    this.engaged = false;
    this.pending = false;
    this.down = false;
    this.up = false;
    this.travel = Number.POSITIVE_INFINITY;
    this.contact = Number.POSITIVE_INFINITY;
    this.prev = Number.POSITIVE_INFINITY;
    this.rearm = Number.POSITIVE_INFINITY;
    this.ratio = Number.POSITIVE_INFINITY;
  }
}

export class HandTrack {
  id = 0;
  active = false;
  /** Seen in the latest frame. */
  present = false;
  /** Dropped on this frame (grace expired). */
  lost = false;
  handedness: Handedness = 'Right';
  score = 0;
  firstSeen = 0;
  lastSeen = 0;
  readonly landmarks = new Float32Array(LANDMARK_FLOATS);
  aspect = 4 / 3;
  readonly metrics: HandMetrics = createMetrics();
  rawX = 0;
  rawY = 0;
  x = 0;
  y = 0;
  readonly fx = new OneEuroFilter();
  readonly fy = new OneEuroFilter();
  shape: Pose = 'unknown';
  readonly index = new PinchLatch();
  readonly middle = new PinchLatch();
  /** Id of the top-most item under the cursor (maintained by the gesture engine). */
  hoverItemId: string | null = null;
  // ── pose hold-to-confirm state (maintained by the gesture engine) ──
  /** Pose currently being held toward an action, or null. */
  posePending: Pose | null = null;
  poseSince = 0;
  poseStartX = 0;
  poseStartY = 0;
  /** 0..1 hold progress for `posePending`. */
  poseProgress = 0;
  /** The held pose already fired; it must be released before it can fire again. */
  poseFired = false;
  /** performance.now() when the last pose action fired (for the confirm flash). */
  poseFiredAtWall = -1e9;
  /** Frame time the shape last matched the grab pose (grab-pan release debounce). */
  grabSeenT = 0;
  // ── render-rate upsampling (see Tuning.upsample) ──
  /** Display position when the latest sample arrived, and the sample itself. */
  upFromX = 0;
  upFromY = 0;
  upToX = 0;
  upToY = 0;
  /** Steps taken / total steps from `upFrom` to `upTo` (0 = not upsampling). */
  upStep = 0;
  upSteps = 0;
  // ── hand UI / steady pinch (docs/TEST_API.md §12.2) ──
  /** Cursor clamped to the viewport: chrome targeting, single-hand drags, the drawn cursor. */
  uiX = 0;
  uiY = 0;
  /** Aim point of the current / last index pinch (cursor just before the fingers started closing). */
  aimX = 0;
  aimY = 0;
  /** Frame time of the aim sample. */
  aimT = 0;
  /** Steady-pinch offset added to the cursor while the index pinch is engaged, px. */
  jx = 0;
  jy = 0;
  /** Recent frames (ring of HIST): t, uiX, uiY, index ratio. */
  readonly hist = new Float64Array(HIST * 4);
  histN = 0;
  histHead = 0;
  /** Hand roll: wrist → middle knuckle, radians, 0 = fingers up, clockwise positive (screen). */
  twist = 0;
  /** Written by the hand UI each frame: cursor over chrome / targeting a control. */
  overChrome = false;
  uiTarget = false;
  /** This hand's current index pinch belongs to the chrome (pressed there; ignored by gestures). */
  uiCaptured = false;
  /** This hand's current middle pinch started over chrome (swallowed: no zoom). */
  middleSwallowed = false;
  /** What the cursor shows (docs/TEST_API.md §12.8), written once per frame by the controller. */
  cursorState: CursorState = 'idle';
  /** Short text drawn under the cursor (constant strings; null = none). */
  hint: string | null = null;
  /** Radial hold progress 0–1 of this hand's pinch (§12.4.1), or −1 when no hold runs. */
  radialHold = -1;
  /** The hold ring is drawn (hold running ≥ `radial.ringDelayMs`). */
  radialRing = false;
  /** Dwell-to-click progress 0–1 of this hand on its chrome target (§12.9.2), or −1. */
  dwell = -1;
  /**
   * Viewport rect of the thing this cursor targets — a chrome control, a dock target, a radial chip
   * (§12.8) — while `snapOn`. The hand layer keeps the cursor and its hint off that rect so they
   * never cover the target's glyph or label. Written each frame by the hand UI / controller.
   */
  snapOn = false;
  snapL = 0;
  snapT = 0;
  snapR = 0;
  snapB = 0;
  /** Radial chip: the menu centre (the cursor is pushed outward from it); NaN = an edge snap. */
  snapOx = Number.NaN;
  snapOy = Number.NaN;

  setSnap(l: number, t: number, r: number, b: number, ox = Number.NaN, oy = Number.NaN): void {
    this.snapOn = true;
    this.snapL = l;
    this.snapT = t;
    this.snapR = r;
    this.snapB = b;
    this.snapOx = ox;
    this.snapOy = oy;
  }

  resetPose(): void {
    this.posePending = null;
    this.poseProgress = 0;
    this.poseFired = false;
  }

  resetUi(): void {
    this.jx = 0;
    this.jy = 0;
    this.histN = 0;
    this.histHead = 0;
    this.overChrome = false;
    this.uiTarget = false;
    this.uiCaptured = false;
    this.middleSwallowed = false;
    this.radialHold = -1;
    this.radialRing = false;
    this.dwell = -1;
    this.snapOn = false;
  }

  get pose(): Pose {
    if (this.index.engaged) return 'pinch';
    if (this.middle.engaged) return 'middlePinch';
    return this.shape;
  }
}

/** Drawn cursor state of a hand (docs/TEST_API.md §12.8). */
export type CursorState =
  | 'idle'
  | 'item'
  | 'chrome'
  | 'target'
  | 'pressed'
  | 'hold'
  | 'move'
  | 'pan'
  | 'zoom'
  | 'two'
  | 'radial'
  | 'scrub'
  | 'marquee'
  | 'crop'
  | 'lost'
  | 'paused';

/** Frames kept per track for the aim point. */
const HIST = 8;
/** Aim look-back window, ms, and how far above `enter` counts as "fingers clearly apart". */
const AIM_WINDOW_MS = 120;
const AIM_OPEN_MARGIN = 0.06;
/** Largest closing jump the steady pinch compensates, px (larger = real motion). */
const STEADY_MAX_PX = 24;
/** Motion over which the steady-pinch offset is absorbed, px. */
const STEADY_DECAY_PX = 40;

const MAX_HANDS = 2;
const anchor = new Float64Array(2);
const screen = new Float64Array(2);

/**
 * Turns per-frame detections into stable hand tracks: confidence gating, identity matching across
 * frames (position + handedness), dropout grace, One-Euro cursor smoothing, pose + pinch latches.
 */
export class HandPipeline {
  readonly tracks: HandTrack[] = [];
  private nextId = 1;
  private readonly detX = new Float64Array(MAX_HANDS);
  private readonly detY = new Float64Array(MAX_HANDS);
  private readonly detUsed = [false, false];
  private readonly valid: RawHandInput[] = [];
  lastT = -1;
  /**
   * Display frames each new sample is spread over (1 = apply immediately). Set by the controller
   * from the measured camera vs display rates; `advance()` takes the remaining steps.
   */
  upsampleSteps = 1;

  constructor(
    readonly ctx: MappingContext & { tuning: Tuning },
  ) {
    for (let i = 0; i < MAX_HANDS; i++) this.tracks.push(new HandTrack());
  }

  get tuning(): Tuning {
    return this.ctx.tuning;
  }

  activeCount(): number {
    let n = 0;
    for (const tr of this.tracks) if (tr.active) n++;
    return n;
  }

  /**
   * One display frame of upsampling: moves every track that is still catching up one step toward its
   * latest sample. Returns true when a cursor moved (the gesture engine should re-apply).
   */
  advance(): boolean {
    let moved = false;
    for (const tr of this.tracks) {
      if (!tr.active || !tr.present || tr.upStep >= tr.upSteps) continue;
      tr.upStep++;
      const k = tr.upStep / tr.upSteps;
      tr.x = tr.upFromX + (tr.upToX - tr.upFromX) * k;
      tr.y = tr.upFromY + (tr.upToY - tr.upFromY) * k;
      this.clampUi(tr);
      moved = true;
    }
    return moved;
  }

  /** Drops every track immediately (source switch / camera stop). */
  clear(): void {
    for (const tr of this.tracks) {
      if (!tr.active) continue;
      tr.active = false;
      tr.present = false;
      tr.lost = true;
      tr.index.reset();
      tr.middle.reset();
      tr.resetUi();
    }
  }

  /**
   * Processes one frame. `hands` may contain more than MAX_HANDS entries (extras ignored).
   * After this call, inspect `tracks` (active / present / lost / latches).
   */
  process(t: number, hands: readonly RawHandInput[], aspect: number): void {
    const tun = this.ctx.tuning;
    this.lastT = t;
    this.ctx.aspect = aspect;
    // Confidence gate.
    const valid = this.valid;
    valid.length = 0;
    for (let i = 0; i < hands.length && valid.length < MAX_HANDS; i++) {
      if (hands[i]!.score >= tun.minConfidence) valid.push(hands[i]!);
    }
    const nd = valid.length;
    for (let d = 0; d < nd; d++) {
      anchorPoint(valid[d]!.landmarks, anchor);
      cameraNormToScreen(anchor[0]!, anchor[1]!, this.ctx, screen);
      this.detX[d] = screen[0]!;
      this.detY[d] = screen[1]!;
      this.detUsed[d] = false;
    }
    for (const tr of this.tracks) {
      tr.lost = false;
      if (tr.active) tr.present = false;
    }

    // Greedy matching on (distance + handedness penalty); at most 2×2 pairs.
    const penalty = 0.3 * Math.hypot(this.ctx.viewportWidth, this.ctx.viewportHeight);
    for (let round = 0; round < nd; round++) {
      let best = Number.POSITIVE_INFINITY;
      let bt = -1;
      let bd = -1;
      for (let ti = 0; ti < this.tracks.length; ti++) {
        const tr = this.tracks[ti]!;
        if (!tr.active || tr.present) continue;
        for (let d = 0; d < nd; d++) {
          if (this.detUsed[d]) continue;
          const cost =
            Math.hypot(this.detX[d]! - tr.rawX, this.detY[d]! - tr.rawY) +
            (valid[d]!.handedness === tr.handedness ? 0 : penalty);
          if (cost < best) {
            best = cost;
            bt = ti;
            bd = d;
          }
        }
      }
      if (bt < 0) break;
      this.detUsed[bd] = true;
      this.updateTrack(this.tracks[bt]!, valid[bd]!, this.detX[bd]!, this.detY[bd]!, t, aspect, false);
    }
    // Unmatched detections start new tracks.
    for (let d = 0; d < nd; d++) {
      if (this.detUsed[d]) continue;
      const tr = this.tracks.find((x) => !x.active);
      if (!tr) break;
      this.updateTrack(tr, valid[d]!, this.detX[d]!, this.detY[d]!, t, aspect, true);
    }
    // Absent tracks: hold state through the grace period, then drop.
    for (const tr of this.tracks) {
      if (!tr.active || tr.present) continue;
      tr.index.down = tr.index.up = false;
      tr.middle.down = tr.middle.up = false;
      // A hand holding a pinch survives longer gaps (motion blur drops detections in fast drags).
      const grace = tr.index.engaged || tr.middle.engaged ? tun.pinchLostGraceMs : tun.lostGraceMs;
      if (t - tr.lastSeen > grace) {
        tr.active = false;
        tr.lost = true;
        tr.index.reset();
        tr.middle.reset();
        tr.hoverItemId = null;
        tr.resetPose();
        tr.resetUi();
      }
    }
  }

  private updateTrack(
    tr: HandTrack,
    det: RawHandInput,
    sx: number,
    sy: number,
    t: number,
    aspect: number,
    fresh: boolean,
  ): void {
    const tun = this.ctx.tuning;
    if (fresh) {
      tr.id = this.nextId++;
      tr.active = true;
      tr.firstSeen = t;
      tr.fx.reset();
      tr.fy.reset();
      tr.index.reset();
      tr.middle.reset();
      tr.index.travel = 0;
      tr.middle.travel = 0;
      tr.hoverItemId = null;
      tr.resetPose();
      tr.resetUi();
    }
    // Raw (unfiltered) cursor speed since the previous sample, for the fast-motion pinch tolerance.
    const dt = fresh ? 0 : (t - tr.lastSeen) / 1000;
    const rawStep = fresh ? 0 : Math.hypot(sx - tr.rawX, sy - tr.rawY);
    const speed = dt > 0 ? rawStep / dt : 0;
    tr.present = true;
    tr.lastSeen = t;
    tr.handedness = det.handedness;
    tr.score = det.score;
    tr.landmarks.set(det.landmarks);
    tr.aspect = aspect;
    tr.rawX = sx;
    tr.rawY = sy;
    const sm = tun.smoothing;
    let x = sx;
    let y = sy;
    if (sm.enabled) {
      tr.fx.minCutoff = tr.fy.minCutoff = sm.minCutoff;
      tr.fx.beta = tr.fy.beta = sm.beta;
      tr.fx.dCutoff = tr.fy.dCutoff = sm.dCutoff;
      x = tr.fx.filter(sx, t);
      y = tr.fy.filter(sy, t);
      if (tun.predictionMs > 0) {
        x += (tr.fx.velocity * tun.predictionMs) / 1000;
        y += (tr.fy.velocity * tun.predictionMs) / 1000;
      }
    } else {
      tr.fx.reset();
      tr.fy.reset();
    }
    // Steady pinch: the offset taken when the pinch closed is absorbed only by motion (§12.2.4).
    if (tr.jx !== 0 || tr.jy !== 0) {
      const k = Math.max(0, 1 - rawStep / STEADY_DECAY_PX);
      tr.jx *= k;
      tr.jy *= k;
      x += tr.jx;
      y += tr.jy;
    }
    const n = this.upsampleSteps;
    if (n > 1 && !fresh) {
      // The cursor stays where it is shown and walks to the sample in `n` equal steps, one per
      // display frame (`advance()`). Taking a step here instead would land in the same drawn frame
      // as the next advance (results arrive between frames), halving the effective rate again.
      tr.upFromX = tr.x;
      tr.upFromY = tr.y;
      tr.upToX = x;
      tr.upToY = y;
      tr.upSteps = n;
      tr.upStep = 0;
    } else {
      tr.upSteps = 0;
      tr.upStep = 0;
      tr.x = x;
      tr.y = y;
    }
    this.clampUi(tr);
    const m = measureHand(tr.landmarks, aspect, tr.metrics);
    tr.shape = classifyShape(m);
    // A brand-new track cannot pinch yet: hands that arrive pinched and short phantom detections.
    const grown = t - tr.firstSeen >= tun.pinch.minTrackMs;
    const indexGate = grown && m.reach[0]! > PINCH_MIN_REACH;
    const middleGate = grown && m.reach[1]! > PINCH_MIN_REACH;
    tr.index.update(m.indexPinch, indexGate, tun.pinch, t, tr.x, tr.y, speed);
    // Middle pinch only when the index pinch is not engaged (index takes precedence).
    tr.middle.update(
      tr.index.engaged ? Number.POSITIVE_INFINITY : m.middlePinch,
      middleGate && !tr.index.engaged,
      tun.pinch,
      t,
      tr.x,
      tr.y,
      speed,
    );
    if (tr.index.down) this.engageAim(tr, t);
    else if (!tr.index.engaged) {
      tr.jx = 0;
      tr.jy = 0;
    }
    // Hand roll for the rotate scrub: wrist → middle knuckle in display space.
    const lm = tr.landmarks;
    const rx = (lm[27]! - lm[0]!) * aspect * (this.ctx.tuning.mirror ? -1 : 1);
    const ry = lm[28]! - lm[1]!;
    tr.twist = Math.atan2(rx, -ry);
    // History for the next aim point.
    const h = tr.hist;
    const i = tr.histHead * 4;
    h[i] = t;
    h[i + 1] = tr.uiX;
    h[i + 2] = tr.uiY;
    h[i + 3] = m.indexPinch;
    tr.histHead = (tr.histHead + 1) % HIST;
    if (tr.histN < HIST) tr.histN++;
  }

  private clampUi(tr: HandTrack): void {
    const w = this.ctx.viewportWidth;
    const h = this.ctx.viewportHeight;
    tr.uiX = tr.x < 0 ? 0 : tr.x > w - 1 ? w - 1 : tr.x;
    tr.uiY = tr.y < 0 ? 0 : tr.y > h - 1 ? h - 1 : tr.y;
  }

  /**
   * The index pinch engaged on this frame: the aim point is where the cursor was just before the
   * fingers started closing (the latest recent frame with the fingers clearly apart), and with the
   * steady pinch the cursor is offset back to it so closing the fingers does not move it.
   */
  private engageAim(tr: HandTrack, t: number): void {
    const tun = this.ctx.tuning;
    const open = tun.pinch.enter + AIM_OPEN_MARGIN;
    let found = -1;
    let oldest = -1;
    for (let k = 1; k <= tr.histN; k++) {
      const i = ((tr.histHead - k + HIST * 2) % HIST) * 4;
      if (t - tr.hist[i]! > AIM_WINDOW_MS) break;
      const r = tr.hist[i + 3]!;
      // Fallback: the oldest recent frame with the fingers not yet closed (a slow pinch).
      if (r > tun.pinch.enter) oldest = i;
      if (found < 0 && r >= open) found = i;
    }
    const i = found >= 0 ? found : oldest;
    tr.jx = 0;
    tr.jy = 0;
    // Farther than a closing jump: the hand really moved — aim where the pinch closed.
    if (i < 0 || Math.hypot(tr.hist[i + 1]! - tr.uiX, tr.hist[i + 2]! - tr.uiY) > STEADY_MAX_PX) {
      tr.aimX = tr.uiX;
      tr.aimY = tr.uiY;
      tr.aimT = t;
      return;
    }
    tr.aimX = tr.hist[i + 1]!;
    tr.aimY = tr.hist[i + 2]!;
    tr.aimT = tr.hist[i]!;
    if (!tun.handUi.steadyPinch) return;
    const jx = tr.aimX - tr.uiX;
    const jy = tr.aimY - tr.uiY;
    tr.jx = jx;
    tr.jy = jy;
    tr.x += jx;
    tr.y += jy;
    tr.upFromX += jx;
    tr.upFromY += jy;
    tr.upToX += jx;
    tr.upToY += jy;
    const l = tr.index;
    l.startX += jx;
    l.startY += jy;
    l.holdX += jx;
    l.holdY += jy;
    this.clampUi(tr);
  }
}
