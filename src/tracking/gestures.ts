import { VelocityTracker } from '../engine/camera';
import { type Editor, type GestureMode, ItemTransformSession } from '../engine/editor';
import { segmentSimilarity } from '../engine/math';
import type { Pose } from './landmarks';
import type { HandTrack, PinchLatch } from './pipeline';
import { ACTION_POSES, type ActionPose, type PoseAction, type Tuning } from './tuning';

export type GestureEvent =
  | { type: 'start'; mode: GestureMode; handId: number }
  | { type: 'end'; mode: GestureMode }
  | { type: 'tap'; itemId: string | null }
  | { type: 'pose'; pose: ActionPose; action: PoseAction; handId: number };

const isActionPose = (p: Pose): p is ActionPose => (ACTION_POSES as readonly string[]).includes(p);
/** Grab-pan ends after the fist has been gone this long (frame time). */
const GRAB_RELEASE_MS = 120;

/**
 * Hand-gesture state machine. Consumes hand tracks after each frame and drives the editor:
 *  - one-hand index pinch: move item(s) / pan canvas; quick pinch = tap (select / deselect)
 *  - one-hand middle pinch: zoom about the pinch-start point (vertical motion)
 *  - two-hand pinch: canvas zoom+pan, or scale+rotate+move items
 *  - static poses held still for a confirm time: bound actions (one-shot) or grab-pan (continuous)
 * All timing comes from frame timestamps; the wall clock is only used to hand release inertia to
 * the camera motion and to time the confirm flash.
 */
export class GestureEngine {
  mode: GestureMode = 'idle';
  private a: HandTrack | null = null;
  private b: HandTrack | null = null;
  private readonly session: ItemTransformSession;
  private txOpen = false;
  private twoHandUsed = false;
  /** Current pan is a fist grab-pan (no pinch latch). */
  private grab = false;
  private startHit: string | null = null;
  private cam0x = 0;
  private cam0y = 0;
  private cam0z = 1;
  private c0x = 0;
  private c0y = 0;
  private a0x = 0;
  private a0y = 0;
  private b0x = 0;
  private b0y = 0;
  private p0x = 0;
  private p0y = 0;
  private readonly sim = { scale: 1, rotation: 0 };
  private readonly vel = new VelocityTracker();
  private readonly v = { x: 0, y: 0 };
  onEvent: ((e: GestureEvent) => void) | null = null;

  constructor(
    private readonly editor: Editor,
    private readonly tuning: Tuning,
  ) {
    this.session = new ItemTransformSession(editor);
  }

  get active(): boolean {
    return this.mode !== 'idle' && this.mode !== 'hover';
  }

  /** Ends any gesture, committing its changes (pause, pointer takeover, source switch). */
  cancelAll(): void {
    if (this.active) this.finish(false, false);
  }

  update(t: number, tracks: readonly HandTrack[]): void {
    const ed = this.editor;
    let any = false;
    for (const tr of tracks) {
      if (!tr.active) continue;
      any = true;
      const hit = ed.hitTestScreen(tr.x, tr.y);
      const id = hit ? hit.id : null;
      if (id !== tr.hoverItemId) {
        tr.hoverItemId = id;
        ed.overlayVersion++;
      }
    }

    if (ed.paused || ed.pointerActive) {
      if (this.active) this.finish(false, false);
      this.setMode(any ? 'hover' : 'idle');
      // While paused, only a pose bound to "pause" may act (so a pose can resume).
      if (ed.paused && !ed.pointerActive) this.updatePoses(t, tracks, true);
      else for (const tr of tracks) this.clearPose(tr);
      return;
    }

    // ── endings ─────────────────────────────────────────────────────────
    const a = this.a;
    const b = this.b;
    switch (this.mode) {
      case 'pan':
        if (this.grab) {
          if (a && (!a.active || a.index.engaged || a.middle.engaged || t - a.grabSeenT >= GRAB_RELEASE_MS))
            this.finish(false, !!a && a.active);
        } else if (a && (!a.active || !a.index.engaged)) this.endAtHold(t, a);
        break;
      case 'move':
        if (a && (!a.active || !a.index.engaged)) this.endAtHold(t, a);
        break;
      case 'oneHandZoom':
        if (a && (!a.active || !a.middle.engaged)) this.finish(false, false);
        break;
      case 'twoHandCanvas':
      case 'twoHandItems': {
        const aOn = !!a && a.active && a.index.engaged;
        const bOn = !!b && b.active && b.index.engaged;
        if (!aOn && !bOn) this.finish(false, false);
        else if (!aOn || !bOn) this.toSingle(aOn ? a! : b!);
        break;
      }
      default:
        break;
    }

    // ── starts ──────────────────────────────────────────────────────────
    if (!this.active) {
      for (const tr of tracks) {
        if (!tr.active || !tr.present || !tr.index.down) continue;
        if (this.allowedSingle(tr)) {
          this.startSingle(tr);
        } else {
          // Non-dominant hand pinched: only meaningful together with a pinching dominant hand.
          const other = tracks.find((o) => o !== tr && o.active && o.index.engaged && this.allowedSingle(o));
          if (other) this.startSingle(other);
        }
        if (this.active) break;
      }
      if (this.active && (this.mode === 'pan' || this.mode === 'move')) {
        // A second hand that was already pinching (e.g. ignored non-dominant hand) joins in.
        const other = tracks.find((o) => o !== this.a && o.active && o.present && o.index.engaged);
        if (other) this.startTwo(this.a!, other);
      }
      if (!this.active) {
        for (const tr of tracks) {
          if (tr.active && tr.present && tr.middle.down && this.allowedSingle(tr)) {
            this.startZoom(tr);
            break;
          }
        }
      }
    } else if ((this.mode === 'pan' || this.mode === 'move') && this.a && !this.grab) {
      for (const tr of tracks) {
        if (tr !== this.a && tr.active && tr.present && tr.index.down) {
          this.startTwo(this.a, tr);
          break;
        }
      }
    }

    // ── poses (only while no pinch gesture runs) ────────────────────────
    this.updatePoses(t, tracks, false);

    // ── apply ───────────────────────────────────────────────────────────
    this.apply(t);
    if (!this.active) this.setMode(any ? 'hover' : 'idle');
  }

  private allowedSingle(tr: HandTrack): boolean {
    const d = this.tuning.dominantHand;
    return d === 'either' || tr.handedness === d;
  }

  private clearPose(tr: HandTrack): void {
    if (tr.posePending !== null) {
      tr.resetPose();
      this.editor.overlayVersion++;
    }
  }

  /** Hold-to-confirm recognition for static poses bound to actions. */
  private updatePoses(t: number, tracks: readonly HandTrack[], pausedOnly: boolean): void {
    const tun = this.tuning;
    for (const tr of tracks) {
      if (!tr.active) continue;
      const shape = tr.shape;
      if (this.grab && tr === this.a && shape === 'fist') tr.grabSeenT = t;
      const pinching = tr.index.engaged || tr.middle.engaged;
      const action = isActionPose(shape) ? tun.poseActions[shape] : 'none';
      const usable =
        tr.present &&
        !pinching &&
        action !== 'none' &&
        (!pausedOnly || action === 'pause') &&
        !(this.active && (tr === this.a || tr === this.b));
      if (!usable || !isActionPose(shape)) {
        // Keep "fired" latched while the same pose is still shown, so it can't re-fire.
        if (tr.posePending !== null && (shape !== tr.posePending || !tr.present)) this.clearPose(tr);
        else if (tr.posePending !== null && !tr.poseFired && tr.poseProgress > 0) {
          tr.poseProgress = 0;
          tr.poseSince = t;
          this.editor.overlayVersion++;
        }
        continue;
      }
      if (tr.posePending !== shape) {
        tr.posePending = shape;
        tr.poseSince = t;
        tr.poseStartX = tr.x;
        tr.poseStartY = tr.y;
        tr.poseProgress = 0;
        tr.poseFired = false;
        this.editor.overlayVersion++;
      }
      if (tr.poseFired) continue;
      if (Math.hypot(tr.x - tr.poseStartX, tr.y - tr.poseStartY) > tun.poseMaxMovePx) {
        tr.poseSince = t;
        tr.poseStartX = tr.x;
        tr.poseStartY = tr.y;
      }
      const hold = action === 'grab-pan' ? tun.grabHoldMs : tun.poseHoldMs;
      const p = hold <= 0 ? 1 : Math.min(1, (t - tr.poseSince) / hold);
      if (p !== tr.poseProgress) {
        tr.poseProgress = p;
        this.editor.overlayVersion++;
      }
      if (p < 1) continue;
      if (action === 'grab-pan') {
        if (this.active) continue;
        tr.poseFired = true;
        tr.grabSeenT = t;
        this.startGrab(tr, t);
      } else {
        tr.poseFired = true;
        tr.poseFiredAtWall = performance.now();
        this.onEvent?.({ type: 'pose', pose: shape, action, handId: tr.id });
      }
    }
  }

  private setMode(m: GestureMode): void {
    const was = this.mode;
    this.mode = m;
    this.editor.gestureActive = this.active;
    this.editor.setGestureMode(m);
    if (m !== was && this.active && this.a) this.onEvent?.({ type: 'start', mode: m, handId: this.a.id });
  }

  /** Drag position for a pinch: frozen at the last closed frame while a release is pending or confirmed. */
  private cx(tr: HandTrack, l: PinchLatch): number {
    if (this.grab) return tr.x;
    return l.pending || l.up || !tr.present ? l.holdX : tr.x;
  }
  private cy(tr: HandTrack, l: PinchLatch): number {
    if (this.grab) return tr.y;
    return l.pending || l.up || !tr.present ? l.holdY : tr.y;
  }

  /**
   * Ends a one-hand pinch drag. On a confirmed release the gesture is applied once more at the last
   * closed position first (the opening-velocity cue can release without a pending frame), so the
   * drop never smears toward where the opening hand drifted.
   */
  private endAtHold(t: number, a: HandTrack): void {
    if (a.active && a.index.up) this.apply(t);
    this.finish(a.index.up && a.active, a.active);
  }

  private startSingle(tr: HandTrack): void {
    const ed = this.editor;
    this.a = tr;
    this.b = null;
    this.grab = false;
    this.twoHandUsed = false;
    this.c0x = tr.index.startX;
    this.c0y = tr.index.startY;
    this.clearPose(tr);
    const hit = ed.hitTestScreen(this.c0x, this.c0y);
    this.startHit = hit ? hit.id : null;
    ed.motion.stop();
    if (hit && !hit.locked) {
      const targets = ed.board.isSelected(hit.id) ? ed.movableSelection() : [hit.id];
      if (!ed.board.isSelected(hit.id)) ed.select([hit.id]);
      ed.beginTransaction('Move');
      this.txOpen = true;
      this.session.start(targets, 'hand');
      this.setMode('move');
    } else {
      this.cam0x = ed.camera.x;
      this.cam0y = ed.camera.y;
      this.cam0z = ed.camera.zoom;
      this.vel.reset(this.c0x, this.c0y, tr.index.startT);
      this.setMode('pan');
    }
  }

  private startGrab(tr: HandTrack, t: number): void {
    const ed = this.editor;
    this.a = tr;
    this.b = null;
    this.grab = true;
    this.twoHandUsed = true; // never a tap
    this.c0x = tr.x;
    this.c0y = tr.y;
    this.cam0x = ed.camera.x;
    this.cam0y = ed.camera.y;
    this.cam0z = ed.camera.zoom;
    this.vel.reset(tr.x, tr.y, t);
    ed.motion.stop();
    this.setMode('pan');
  }

  private startZoom(tr: HandTrack): void {
    const ed = this.editor;
    this.a = tr;
    this.b = null;
    this.grab = false;
    this.clearPose(tr);
    this.c0x = tr.middle.startX;
    this.c0y = tr.middle.startY;
    this.cam0z = ed.camera.zoom;
    // World point under the pinch-start position stays fixed while zooming.
    this.p0x = this.c0x / ed.camera.zoom + ed.camera.x;
    this.p0y = this.c0y / ed.camera.zoom + ed.camera.y;
    ed.motion.stop();
    this.setMode('oneHandZoom');
  }

  private startTwo(a: HandTrack, b: HandTrack): void {
    const ed = this.editor;
    this.b = b;
    this.twoHandUsed = true;
    this.clearPose(b);
    const bx = this.cx(b, b.index);
    const by = this.cy(b, b.index);
    let itemsMode = this.mode === 'move';
    if (!itemsMode) {
      const hit = ed.hitTestScreen(bx, by);
      let targets: string[];
      if (hit && !hit.locked) {
        targets = ed.board.isSelected(hit.id) ? ed.movableSelection() : [hit.id];
        if (!ed.board.isSelected(hit.id)) ed.select([hit.id]);
      } else {
        targets = ed.movableSelection();
      }
      if (targets.length) {
        itemsMode = true;
        ed.beginTransaction('Transform');
        this.txOpen = true;
        this.session.start(targets, 'hand');
      }
    } else {
      ed.history.relabel('Transform');
      this.session.rebase();
    }
    this.a0x = this.cx(a, a.index);
    this.a0y = this.cy(a, a.index);
    this.b0x = bx;
    this.b0y = by;
    const mx = (this.a0x + this.b0x) / 2;
    const my = (this.a0y + this.b0y) / 2;
    this.cam0x = ed.camera.x;
    this.cam0y = ed.camera.y;
    this.cam0z = ed.camera.zoom;
    this.p0x = mx / this.cam0z + this.cam0x;
    this.p0y = my / this.cam0z + this.cam0y;
    this.setMode(itemsMode ? 'twoHandItems' : 'twoHandCanvas');
  }

  /** Two-hand → one-hand continuation with the remaining pinching hand. */
  private toSingle(r: HandTrack): void {
    const ed = this.editor;
    this.a = r;
    this.b = null;
    this.c0x = this.cx(r, r.index);
    this.c0y = this.cy(r, r.index);
    if (this.mode === 'twoHandItems') {
      this.session.rebase();
      this.setMode('move');
    } else {
      this.cam0x = ed.camera.x;
      this.cam0y = ed.camera.y;
      this.cam0z = ed.camera.zoom;
      this.vel.reset(this.c0x, this.c0y, r.index.holdT);
      this.setMode('pan');
    }
  }

  private apply(t: number): void {
    const ed = this.editor;
    const a = this.a;
    if (!a) return;
    switch (this.mode) {
      case 'move': {
        const x = this.cx(a, a.index);
        const y = this.cy(a, a.index);
        const z = ed.camera.zoom;
        this.session.translate((x - this.c0x) / z, (y - this.c0y) / z);
        break;
      }
      case 'pan': {
        const x = this.cx(a, a.index);
        const y = this.cy(a, a.index);
        if (a.present && (this.grab || (!a.index.pending && !a.index.up))) this.vel.add(x, y, t);
        ed.camera.set(this.cam0x - (x - this.c0x) / this.cam0z, this.cam0y - (y - this.c0y) / this.cam0z, this.cam0z);
        break;
      }
      case 'oneHandZoom': {
        const y = this.cy(a, a.middle);
        const zoom = this.cam0z * Math.exp(-(y - this.c0y) * this.tuning.oneHandZoomPerPx);
        ed.camera.anchor(this.p0x, this.p0y, this.c0x, this.c0y, zoom);
        break;
      }
      case 'twoHandCanvas':
      case 'twoHandItems': {
        const b = this.b;
        if (!b) return;
        const ax = this.cx(a, a.index);
        const ay = this.cy(a, a.index);
        const bx = this.cx(b, b.index);
        const by = this.cy(b, b.index);
        segmentSimilarity(this.a0x, this.a0y, this.b0x, this.b0y, ax, ay, bx, by, this.sim);
        const mx = (ax + bx) / 2;
        const my = (ay + by) / 2;
        if (this.mode === 'twoHandCanvas') {
          ed.camera.anchor(this.p0x, this.p0y, mx, my, this.cam0z * this.sim.scale);
        } else {
          const z = ed.camera.zoom;
          this.session.similarity(this.p0x, this.p0y, mx / z + ed.camera.x, my / z + ed.camera.y, this.sim.scale, this.sim.rotation);
        }
        break;
      }
      default:
        break;
    }
  }

  /**
   * Ends the current gesture.
   * @param tapCandidate the primary pinch was released normally (not lost) — check for a tap
   * @param allowFling hand released normally — pan may glide
   */
  private finish(tapCandidate: boolean, allowFling: boolean): void {
    const ed = this.editor;
    const a = this.a;
    const mode = this.mode;
    const tap =
      tapCandidate &&
      !this.twoHandUsed &&
      !!a &&
      (mode === 'pan' || mode === 'move') &&
      a.index.duration <= this.tuning.tap.maxMs &&
      a.index.travel <= this.tuning.tap.maxMovePx;
    if (tap) {
      if (mode === 'move') this.session.restore();
      else ed.camera.set(this.cam0x, this.cam0y, this.cam0z);
      if (this.txOpen) ed.cancelTransaction();
    } else {
      if (this.txOpen) ed.commitTransaction();
      if (mode === 'pan' && allowFling && a) {
        this.vel.releaseVelocity(this.grab ? a.grabSeenT : a.index.holdT, this.v);
        ed.motion.fling(this.v.x, this.v.y, ed.now());
      }
    }
    this.txOpen = false;
    this.grab = false;
    this.session.end();
    this.a = null;
    this.b = null;
    if (tap) {
      if (this.startHit) ed.select([this.startHit]);
      else ed.clearSelection();
      this.onEvent?.({ type: 'tap', itemId: this.startHit });
    } else {
      this.onEvent?.({ type: 'end', mode });
    }
    this.setMode('hover');
  }
}
