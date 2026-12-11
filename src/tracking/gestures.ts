import { EdgeAutoPan } from '../engine/autopan';
import { CropDrag } from '../engine/cropDrag';
import { type Editor, type GestureMode, ItemTransformSession } from '../engine/editor';
import type { HistoryEntry } from '../engine/history';
import { boxContains, segmentSimilarity } from '../engine/math';
import { MotionFit } from '../engine/motionFit';
import type { RadialContext, RadialMenu } from '../engine/radial';
import type { Pose } from './landmarks';
import type { HandTrack, PinchLatch } from './pipeline';
import { ACTION_POSES, type ActionPose, type PoseAction, type Tuning } from './tuning';

export type GestureEvent =
  | { type: 'start'; mode: GestureMode; handId: number }
  | { type: 'end'; mode: GestureMode }
  | { type: 'tap'; itemId: string | null }
  /** Second quick tap near the first (§12.7.1): zoom to the image, or fit all. */
  | { type: 'double'; itemId: string | null }
  | { type: 'pose'; pose: ActionPose; action: PoseAction; handId: number }
  /** A hand press on a chrome control produced a click (docs/TEST_API.md §12.2.5). */
  | { type: 'ui-click'; testid: string | null }
  /** A radial command ran (any input source; §12.4). */
  | { type: 'radial'; id: string; context: RadialContext };

/** What a hand currently does in the gesture engine (cursor state). */
export type HandRole = 'move' | 'pan' | 'zoom' | 'two' | 'radial' | 'scrub' | 'marquee' | 'crop' | null;

const isActionPose = (p: Pose): p is ActionPose => (ACTION_POSES as readonly string[]).includes(p);
/** Grab-pan ends after the fist has been gone this long (frame time). */
const GRAB_RELEASE_MS = 120;
/** Fastest hand speed the regrab radius allows for, px/ms. */
const REGRAB_MAX_SPEED = 3;
/** A latched scrub closes after this long without scrub input (hand frame time). */
export const LATCHED_SCRUB_TIMEOUT_MS = 6000;
/** Select mode ends after this long without a pinch (hand frame time). */
export const SELECT_MODE_TIMEOUT_MS = 20000;

/**
 * Hand-gesture state machine. Consumes hand tracks after each frame and drives the editor:
 *  - one-hand index pinch: move item(s) / pan canvas; quick pinch = tap (select / deselect);
 *    two quick taps = zoom to the image / fit; pinch-and-hold still = radial menu
 *  - one-hand middle pinch: zoom about the pinch-start point (vertical motion)
 *  - two-hand pinch: canvas zoom+pan, or scale+rotate+move items
 *  - static poses held still for a confirm time: bound actions (one-shot) or grab-pan (continuous)
 * All timing comes from frame timestamps; the wall clock is only used to hand release inertia to
 * the camera motion and to time the confirm flash.
 *
 * Item moves follow the grab invariant of docs/TEST_API.md §12.3: the unsnapped translation is the
 * world-space cursor delta since the grab (live camera), snapping is applied on top, and a short
 * real release in the middle of a move resumes the SAME drag ("regrab").
 */
export class GestureEngine {
  mode: GestureMode = 'idle';
  /** Radial menu driven by pinch-and-hold (set by the controller; null = no radial). */
  radial: RadialMenu | null = null;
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
  private readonly fit = new MotionFit();
  private readonly v = { x: 0, y: 0 };
  /** Frame time of the latest update, and when the current gesture mode started (hints). */
  lastT = 0;
  modeT = 0;
  // ── two-hand join candidate (debounced; docs/TEST_API.md §12.12) ──
  private cand: HandTrack | null = null;
  private candT = 0;
  private candAX = 0;
  private candAY = 0;
  private candBX = 0;
  private candBY = 0;
  // ── current move: resumed after a short release, has moved past tap distance ──
  private resumedDrag = false;
  private dragMoved = false;
  /** The gesture was resumed from a radial hold (escape / unarmed release): never a tap. */
  private fromRadial = false;
  /** The gesture ends as the unarmed release of a radial (a deliberate drop): no regrab window. */
  private radialDrop = false;
  // ── regrab window after a released move (the session stays suspended meanwhile) ──
  private rgTrackId = -1;
  private rgT = 0;
  private rgX = 0;
  private rgY = 0;
  private rgSpeed = 0;
  private rgEntry: HistoryEntry | null = null;
  private rgHistV = 0;
  private rgSelV = 0;
  // ── radial hold (§12.4.1) and the gesture it interrupted ──
  private holdOn = false;
  private holdT0 = 0;
  private holdX = 0;
  private holdY = 0;
  private rFrom: GestureMode = 'idle';
  private rTargets: string[] = [];
  private rGrabWX = 0;
  private rGrabWY = 0;
  /** The running hand scrub is the drag of a latched scrub (a tap closes it without change). */
  private latchedDrag = false;
  // ── marquee (select mode / select-area) ──
  private mqBase: string[] = [];
  /** Select mode: the pressed item was added to the selection by this press (a tap keeps it). */
  private smAdded = false;
  private smT = -1;
  // ── double pinch (§12.7.1): the previous tap ──
  private dtTrack = -1;
  private dtT = 0;
  private dtX = 0;
  private dtY = 0;
  private dtItem: string | null = null;
  // ── edge auto-pan (§12.7.3) ──
  private readonly autoPan = new EdgeAutoPan();
  /** Crop-mode drags by hand (§12.9.4). */
  private readonly crop: CropDrag;
  private apT = 0;
  onEvent: ((e: GestureEvent) => void) | null = null;

  constructor(
    private readonly editor: Editor,
    private readonly tuning: Tuning,
  ) {
    this.session = new ItemTransformSession(editor);
    this.crop = new CropDrag(editor);
    // Another input took over (real pointer / wheel / key, board load, hand press on the chrome).
    editor.events.on('interrupt', () => this.dropRegrab());
  }

  get active(): boolean {
    return this.mode !== 'idle' && this.mode !== 'hover';
  }

  /** The hand driving the current gesture (the first one of a two-hand gesture), or null. */
  get primary(): HandTrack | null {
    return this.a;
  }

  /** Regrab state for `getState().regrab`: the hand that may resume and until when (frame time). */
  get regrabInfo(): { handId: number; until: number } | null {
    return this.rgTrackId >= 0 && this.regrabValid(this.lastT) ? { handId: this.rgTrackId, until: this.rgT + this.tuning.regrab.windowMs } : null;
  }

  /**
   * The open regrab window is still valid at frame time `t` (§12.3.1). Everything that ends it
   * without an event lives here: expiry, regrab switched off, any history change, any selection
   * change, pause, a pointer drag in progress, a modal dialog. Event-like endings (another
   * input's press / wheel / key, a board load, a hand press on the chrome) arrive through the
   * editor's `interrupt` event; another hand gesture starting drops it where it starts.
   */
  private regrabValid(t: number): boolean {
    const ed = this.editor;
    return (
      this.tuning.regrab.enabled &&
      t - this.rgT <= this.tuning.regrab.windowMs &&
      ed.history.version === this.rgHistV &&
      ed.board.selectionVersion === this.rgSelV &&
      !ed.paused &&
      !ed.pointerActive &&
      !ed.chromeModal
    );
  }

  /** Ends any gesture, committing its changes (pause, pointer takeover, source switch). */
  cancelAll(): void {
    if (this.active) this.finish(false, false);
    this.dropRegrab();
  }

  /** What `tr` is doing in the running gesture (for its cursor), or null. */
  roleOf(tr: HandTrack): HandRole {
    if (!this.active) return null;
    if (tr === this.b) return 'two';
    if (tr !== this.a) return null;
    switch (this.mode) {
      case 'move':
        return 'move';
      case 'pan':
        return 'pan';
      case 'oneHandZoom':
        return 'zoom';
      case 'twoHandCanvas':
      case 'twoHandItems':
        return 'two';
      case 'radial':
        return 'radial';
      case 'scrub':
        return 'scrub';
      case 'marquee':
        return 'marquee';
      case 'crop':
        return 'crop';
      default:
        return null;
    }
  }

  update(t: number, tracks: readonly HandTrack[]): void {
    const ed = this.editor;
    this.lastT = t;
    let any = false;
    let pinching = false;
    for (const tr of tracks) {
      if (!tr.active) continue;
      any = true;
      // No image hover under the chrome (or behind a modal dialog).
      const hit = tr.overChrome || ed.chromeModal ? null : ed.hitTestScreen(tr.x, tr.y);
      const id = hit ? hit.id : null;
      if (id !== tr.hoverItemId) {
        tr.hoverItemId = id;
        ed.overlayVersion++;
      }
      if (tr.index.engaged || tr.middle.engaged) pinching = true;
      // Any new pinch stops a camera glide (§12.5).
      if (tr.present && (tr.index.down || tr.middle.down)) ed.motion.stop();
    }

    if (ed.paused || ed.pointerActive) {
      if (this.active) this.finish(false, false);
      this.dropRegrab();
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
      case 'marquee':
      case 'crop':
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
      case 'radial':
        if (a && (!a.active || !a.index.engaged)) this.radialRelease(t, a);
        break;
      case 'scrub':
        if (a && (!a.active || !a.index.engaged)) this.scrubRelease(a);
        break;
      default:
        break;
    }
    if (this.rgTrackId >= 0 && !this.regrabValid(t)) this.dropRegrab();
    this.updateTimeouts(t, pinching);

    // ── starts ──────────────────────────────────────────────────────────
    if (!this.active && !ed.chromeModal) {
      for (const tr of tracks) {
        if (!tr.active || !tr.present || !tr.index.down || tr.uiCaptured) continue;
        const r = this.radial;
        if (ed.cropId) {
          // Crop mode: a pinch near a handle / on the item crops; anywhere else ends crop mode.
          if (this.allowedSingle(tr)) this.startCrop(tr);
          break;
        }
        if (r?.isOpen && r.phase === 'click') {
          // A canvas pinch outside the open menu closes it and does nothing else.
          r.close(false);
          break;
        }
        if (r?.isOpen && r.phase === 'scrub-latched') {
          this.startLatchedScrub(tr);
          break;
        }
        if (this.tryRegrab(t, tr)) break;
        if (this.allowedSingle(tr)) {
          this.startSingle(tr, false, tracks);
        } else {
          // Non-dominant hand pinched: only meaningful together with a pinching dominant hand.
          const other = tracks.find((o) => o !== tr && o.active && o.index.engaged && !o.uiCaptured && this.allowedSingle(o));
          if (other) this.startSingle(other, true, tracks);
        }
        if (this.active) break;
      }
      if (this.active && (this.mode === 'pan' || this.mode === 'move')) {
        // A second hand that was already pinching (e.g. an ignored non-dominant hand) may join in,
        // through the same debounce, from the current positions.
        const other = tracks.find((o) => o !== this.a && o.active && o.present && o.index.engaged && !o.uiCaptured);
        if (other) this.setCandidate(other, Math.min(t, other.index.startT), true);
      }
      if (!this.active) {
        for (const tr of tracks) {
          if (tr.active && tr.present && tr.middle.down && !tr.middleSwallowed && this.allowedSingle(tr)) {
            this.startZoom(tr);
            break;
          }
        }
      }
    } else if ((this.mode === 'pan' || this.mode === 'move') && this.a && !this.grab) {
      for (const tr of tracks) {
        if (tr !== this.a && tr.active && tr.present && tr.index.down && !tr.uiCaptured) {
          this.setCandidate(tr, t, false);
          break;
        }
      }
    }
    this.updateJoin(t);
    this.updateHold(t, tracks);

    // ── poses (only while no pinch gesture runs) ────────────────────────
    this.updatePoses(t, tracks, false);

    // ── apply ───────────────────────────────────────────────────────────
    this.apply(t);
    if (!this.active) this.setMode(any ? 'hover' : 'idle');
  }

  /**
   * Frame-time timeouts (deterministic under `pushFrame`): a latched scrub closes after 6 s and
   * select mode ends after 20 s of hand frames without input. Without hand frames nothing expires.
   */
  private updateTimeouts(t: number, pinching: boolean): void {
    const ed = this.editor;
    const r = this.radial;
    if (r?.isOpen && r.phase === 'scrub-latched' && this.mode !== 'scrub') {
      if (r.latchedT < 0) r.latchedT = t;
      else if (t - r.latchedT >= LATCHED_SCRUB_TIMEOUT_MS) r.close(true);
    }
    if (ed.selectMode) {
      if (this.smT < 0 || pinching) this.smT = t;
      else if (t - this.smT >= SELECT_MODE_TIMEOUT_MS) {
        ed.setSelectMode(false);
        this.smT = -1;
      }
    } else this.smT = -1;
  }

  private allowedSingle(tr: HandTrack): boolean {
    const d = this.tuning.dominantHand;
    return d === 'either' || tr.handedness === d;
  }

  private clearPose(tr: HandTrack): void {
    if (tr.posePending !== null) {
      tr.resetPose();
      this.editor.handsVersion++;
    }
  }

  /** Hold-to-confirm recognition for static poses bound to actions. */
  private updatePoses(t: number, tracks: readonly HandTrack[], pausedOnly: boolean): void {
    const tun = this.tuning;
    const ed = this.editor;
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
        // Grab-pan moves the board: never from over the chrome or behind a modal dialog.
        !(action === 'grab-pan' && (tr.overChrome || ed.chromeModal)) &&
        !(this.active && (tr === this.a || tr === this.b));
      if (!usable || !isActionPose(shape)) {
        // Keep "fired" latched while the same pose is still shown, so it can't re-fire.
        if (tr.posePending !== null && (shape !== tr.posePending || !tr.present)) this.clearPose(tr);
        else if (tr.posePending !== null && !tr.poseFired && tr.poseProgress > 0) {
          tr.poseProgress = 0;
          tr.poseSince = t;
          ed.handsVersion++;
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
        ed.handsVersion++;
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
        ed.handsVersion++;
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
    if (m !== was) {
      this.modeT = this.lastT;
      this.editor.handsVersion++;
      if (this.active && this.a) this.onEvent?.({ type: 'start', mode: m, handId: this.a.id });
    }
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

  /** Single-hand move drag position: clamped to the viewport (the item never leaves the screen). */
  private mx(x: number): number {
    const w = this.editor.viewport.width;
    return x < 0 ? 0 : x > w - 1 ? w - 1 : x;
  }
  private my(y: number): number {
    const h = this.editor.viewport.height;
    return y < 0 ? 0 : y > h - 1 ? h - 1 : y;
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

  /** Common reset when a new one-hand gesture takes over. */
  private begin(tr: HandTrack): void {
    this.a = tr;
    this.b = null;
    this.cand = null;
    this.grab = false;
    this.twoHandUsed = false;
    this.resumedDrag = false;
    this.dragMoved = false;
    this.fromRadial = false;
    this.latchedDrag = false;
    this.smAdded = false;
    this.cancelHold();
    this.clearPose(tr);
  }

  /**
   * Starts a one-hand pinch gesture. `late`: the hand was already pinching (a non-dominant pinch
   * started it), so the drag starts from where the hand is now — not from its old engage point.
   */
  private startSingle(tr: HandTrack, late: boolean, tracks: readonly HandTrack[]): void {
    const ed = this.editor;
    this.dropRegrab();
    this.begin(tr);
    this.c0x = late ? this.cx(tr, tr.index) : tr.index.startX;
    this.c0y = late ? this.cy(tr, tr.index) : tr.index.startY;
    // Item vs empty is decided where the user aimed (before the closing fingers moved the cursor).
    const hit = late ? ed.hitTestScreen(this.c0x, this.c0y) : ed.hitTestScreen(tr.aimX, tr.aimY);
    this.startHit = hit ? hit.id : null;
    ed.motion.stop();
    this.fit.reset();
    this.fit.add(tr.index.startT, this.c0x, this.c0y);
    if (hit && !hit.locked) {
      if (!ed.board.isSelected(hit.id)) {
        if (ed.selectMode) {
          // Select mode adds the pressed item (the tap's toggle) and drags the whole selection.
          ed.select([...ed.board.selection, hit.id]);
          this.smAdded = true;
        } else ed.select([hit.id]);
      }
      ed.beginTransaction('Move');
      this.txOpen = true;
      this.session.start(ed.movableSelection(), 'hand', 'move');
      const cam = ed.camera;
      this.session.grabWX = this.session.curWX = this.mx(this.c0x) / cam.zoom + cam.x;
      this.session.grabWY = this.session.curWY = this.my(this.c0y) / cam.zoom + cam.y;
      this.resetAutoPan(this.c0x, this.c0y, tr.index.startT);
      ed.dock.begin(this.mx(this.c0x), this.my(this.c0y));
      this.setMode('move');
    } else if (ed.selectMode && !hit) {
      this.startMarquee(this.c0x, this.c0y, tr.index.startT);
    } else {
      this.cam0x = ed.camera.x;
      this.cam0y = ed.camera.y;
      this.cam0z = ed.camera.zoom;
      this.setMode('pan');
    }
    // Pinch-and-hold still opens the radial menu (only a fresh, single pinch; §12.4.1).
    const others = tracks.some((o) => o !== tr && o.active && o.index.engaged);
    if (!late && !others && this.radial && this.tuning.radial.enabled && !ed.cropId) {
      this.holdOn = true;
      this.holdT0 = tr.index.startT;
      this.holdX = this.mx(this.c0x);
      this.holdY = this.my(this.c0y);
      tr.radialHold = 0;
      tr.radialRing = this.tuning.radial.ringDelayMs <= 0;
    }
  }

  /**
   * Crop mode (§12.9.4): a pinch within `handUi.magnetPx` of a crop handle drags that handle, a
   * pinch on the item slides the crop window (one "Crop" step per drag); a pinch anywhere else
   * ends crop mode and starts nothing else.
   */
  private startCrop(tr: HandTrack): void {
    const ed = this.editor;
    this.dropRegrab();
    const x = this.mx(tr.index.startX);
    const y = this.my(tr.index.startY);
    if (!this.crop.begin(x, y, this.tuning.handUi.magnetPx)) {
      ed.endCrop();
      return;
    }
    this.begin(tr);
    this.twoHandUsed = true; // never a tap
    ed.motion.stop();
    this.resetAutoPan(x, y, tr.index.startT);
    this.setMode('crop');
  }

  /** Marquee from screen (x, y): additive to the current selection (§12.6). */
  private startMarquee(x: number, y: number, t: number): void {
    const ed = this.editor;
    const cam = ed.camera;
    const m = ed.handMarquee;
    m.x0 = m.x1 = this.mx(x) / cam.zoom + cam.x;
    m.y0 = m.y1 = this.my(y) / cam.zoom + cam.y;
    ed.handMarqueeOn = true;
    ed.overlayVersion++;
    this.mqBase = [...ed.board.selection];
    this.resetAutoPan(x, y, t);
    this.setMode('marquee');
  }

  private cancelHold(): void {
    this.holdOn = false;
    const a = this.a;
    if (a && (a.radialHold >= 0 || a.radialRing)) {
      a.radialHold = -1;
      a.radialRing = false;
      this.editor.handsVersion++;
    }
  }

  /** Radial hold: open after `holdMs` within `holdMovePx` of the engage point (§12.4.1). */
  private updateHold(t: number, tracks: readonly HandTrack[]): void {
    if (!this.holdOn) return;
    const a = this.a;
    const m = this.mode;
    if (!a || !a.active || !a.index.engaged || (m !== 'move' && m !== 'pan' && m !== 'marquee') || this.cand || this.editor.dock.over) {
      this.cancelHold();
      return;
    }
    for (const o of tracks) {
      if (o !== a && o.active && o.index.engaged) {
        this.cancelHold();
        return;
      }
    }
    if (a.index.pending || !a.present) return; // frozen while a release is pending
    const r = this.tuning.radial;
    const d = Math.hypot(this.mx(a.x) - this.holdX, this.my(a.y) - this.holdY);
    if (d > r.holdMovePx || this.autoPan.vx !== 0 || this.autoPan.vy !== 0) {
      this.cancelHold();
      return;
    }
    const el = t - this.holdT0;
    a.radialHold = Math.min(1, el / r.holdMs);
    a.radialRing = el >= r.ringDelayMs;
    if (el >= r.holdMs) this.openRadial(a);
  }

  /** The hold completed: revert the running move / pan / marquee and open the menu. */
  private openRadial(a: HandTrack): void {
    const ed = this.editor;
    const r = this.radial!;
    const from = this.mode;
    this.rFrom = from;
    if (from === 'move') {
      this.rTargets = [...this.session.ids];
      this.rGrabWX = this.session.grabWX;
      this.rGrabWY = this.session.grabWY;
      this.session.restore();
      if (this.txOpen) ed.cancelTransaction();
      this.txOpen = false;
      this.session.end();
      ed.dock.end();
    } else if (from === 'pan') {
      ed.camera.set(this.cam0x, this.cam0y, this.cam0z);
    } else if (from === 'marquee') {
      ed.handMarqueeOn = false;
      ed.overlayVersion++;
    }
    this.stopAutoPan();
    this.cancelHold();
    const it = this.startHit ? ed.board.get(this.startHit) : undefined;
    let context: RadialContext = 'canvas';
    let targets: readonly string[] = [];
    if (it) {
      context = 'item';
      if (!ed.board.isSelected(it.id)) ed.select([it.id]);
      targets = ed.board.selection;
    }
    r.open(context, targets, 'hand', this.mx(this.cx(a, a.index)), this.my(this.cy(a, a.index)));
    this.setMode('radial');
  }

  /**
   * Continues the gesture the hold interrupted, from its original grab (grab invariant: the items
   * jump back under the cursor): escape (moved ≥ `escapePx`) or an unarmed release.
   */
  private resumeFromRadial(t: number, a: HandTrack): void {
    const ed = this.editor;
    this.fromRadial = true;
    this.dragMoved = true;
    switch (this.rFrom) {
      case 'move': {
        ed.beginTransaction('Move');
        this.txOpen = true;
        this.session.start(this.rTargets, 'hand', 'move');
        this.session.grabWX = this.session.curWX = this.rGrabWX;
        this.session.grabWY = this.session.curWY = this.rGrabWY;
        this.resetAutoPan(this.cx(a, a.index), this.cy(a, a.index), t);
        ed.dock.begin(this.mx(this.c0x), this.my(this.c0y));
        this.setMode('move');
        break;
      }
      case 'marquee':
        ed.handMarqueeOn = true;
        ed.overlayVersion++;
        this.resetAutoPan(this.cx(a, a.index), this.cy(a, a.index), t);
        this.setMode('marquee');
        break;
      default:
        this.setMode('pan');
        break;
    }
    this.fit.reset();
  }

  /** Release (or loss) of the marking pinch. */
  private radialRelease(t: number, a: HandTrack): void {
    const r = this.radial;
    if (!a.active || !r) {
      r?.close(false);
      this.finish(false, false);
      return;
    }
    const out = r.release(this.mx(a.index.holdX), this.my(a.index.holdY));
    if (out === 'drop') {
      // Unarmed release outside the dead zone: the original drag completes at the release point.
      this.resumeFromRadial(t, a);
      this.radialDrop = true;
      this.endAtHold(t, a);
      return;
    }
    this.finish(false, false);
  }

  private scrubRelease(a: HandTrack): void {
    const r = this.radial;
    if (r?.isOpen) {
      if (!a.active) r.close(true);
      else if (this.latchedDrag && a.index.travel <= this.tuning.tap.maxMovePx) r.close(false);
      else r.release(this.mx(a.index.holdX), this.my(a.index.holdY));
    }
    this.finish(false, false);
  }

  /** A pinch while a scrub is latched scrubs from its own start point (§12.4.5). */
  private startLatchedScrub(tr: HandTrack): void {
    this.dropRegrab();
    this.begin(tr);
    this.latchedDrag = true;
    this.radial!.beginLatchedDrag(this.mx(tr.index.startX), this.my(tr.index.startY), tr.twist, 'hand');
    this.editor.motion.stop();
    this.setMode('scrub');
  }

  /**
   * Regrab (docs/TEST_API.md §12.3): the same hand re-pinches shortly after releasing a move, near
   * where it let go (allowing for how fast it was moving) → the SAME drag continues: original grab
   * point and unsnapped base, snap state carried, one undo step. Only an aim that lands on another
   * (unlocked) image and on none of the dragged ones grabs that image instead — a dragged image
   * passing under others, or an aim that slipped off onto empty canvas, still resumes. A resumed
   * drag never starts a radial hold.
   */
  private tryRegrab(t: number, tr: HandTrack): boolean {
    const ed = this.editor;
    const rg = this.tuning.regrab;
    if (this.rgTrackId !== tr.id) return false;
    const gap = t - this.rgT;
    const reach = rg.radiusPx + this.rgSpeed * gap;
    const ok = this.regrabValid(t) && Math.hypot(tr.uiX - this.rgX, tr.uiY - this.rgY) <= reach;
    const hit = ok ? ed.hitTestScreen(tr.aimX, tr.aimY) : null;
    if (!ok || (hit && !hit.locked && !this.session.ids.includes(hit.id) && !this.aimOnDragged(tr))) {
      this.dropRegrab();
      return false;
    }
    if (this.rgEntry) {
      if (!ed.reopenTransaction(this.rgEntry)) {
        this.dropRegrab();
        return false;
      }
    } else ed.beginTransaction('Move');
    if (!this.session.resume()) {
      ed.commitTransaction();
      this.dropRegrab();
      return false;
    }
    this.rgTrackId = -1;
    this.rgEntry = null;
    this.begin(tr);
    this.resumedDrag = true;
    this.txOpen = true;
    this.startHit = this.session.ids[0] ?? null;
    ed.motion.stop();
    this.fit.reset();
    this.resetAutoPan(tr.x, tr.y, t);
    ed.dock.begin(this.mx(tr.x), this.my(tr.y));
    this.setMode('move');
    return true;
  }

  /** The hand's aim point lies on one of the suspended drag's items. */
  private aimOnDragged(tr: HandTrack): boolean {
    const ed = this.editor;
    const cam = ed.camera;
    const wx = tr.aimX / cam.zoom + cam.x;
    const wy = tr.aimY / cam.zoom + cam.y;
    for (const id of this.session.ids) {
      const it = ed.board.get(id);
      if (it && boxContains(it, wx, wy)) return true;
    }
    return false;
  }

  /** Closes the regrab window: the suspended drag is over for good. */
  private dropRegrab(): void {
    if (this.rgTrackId < 0) return;
    this.rgTrackId = -1;
    this.rgEntry = null;
    if (this.session.suspended) this.session.end();
  }

  private startGrab(tr: HandTrack, t: number): void {
    const ed = this.editor;
    this.dropRegrab();
    this.begin(tr);
    this.grab = true;
    this.twoHandUsed = true; // never a tap
    this.c0x = tr.x;
    this.c0y = tr.y;
    this.cam0x = ed.camera.x;
    this.cam0y = ed.camera.y;
    this.cam0z = ed.camera.zoom;
    this.fit.reset();
    this.fit.add(t, tr.x, tr.y);
    ed.motion.stop();
    this.setMode('pan');
  }

  private startZoom(tr: HandTrack): void {
    const ed = this.editor;
    this.dropRegrab();
    this.begin(tr);
    this.c0x = tr.middle.startX;
    this.c0y = tr.middle.startY;
    this.cam0z = ed.camera.zoom;
    // World point under the pinch-start position stays fixed while zooming.
    this.p0x = this.c0x / ed.camera.zoom + ed.camera.x;
    this.p0y = this.c0y / ed.camera.zoom + ed.camera.y;
    ed.motion.stop();
    this.setMode('oneHandZoom');
  }

  /**
   * A second pinch during a one-hand move/pan becomes a join candidate; it joins once debounced
   * (`updateJoin`). `current`: take both positions now (the hand was already pinching).
   */
  private setCandidate(b: HandTrack, engageT: number, current: boolean): void {
    if (this.cand === b) return;
    const a = this.a!;
    this.cand = b;
    this.candT = engageT;
    this.candAX = this.cx(a, a.index);
    this.candAY = this.cy(a, a.index);
    this.candBX = current ? this.cx(b, b.index) : b.index.startX;
    this.candBY = current ? this.cy(b, b.index) : b.index.startY;
  }

  /**
   * Debounced two-hand join: the candidate's track must be `twoHand.minTrackMs` old and its pinch
   * held `twoHand.joinMs`. A phantom pinch that lets go earlier never touches the gesture.
   */
  private updateJoin(t: number): void {
    const b = this.cand;
    if (!b) return;
    if (!this.a || (this.mode !== 'pan' && this.mode !== 'move') || this.grab || !b.active || !b.index.engaged || b.uiCaptured) {
      this.cand = null;
      return;
    }
    const th = this.tuning.twoHand;
    // Held CLOSED that long (a pending release does not count) and the hand tracked long enough.
    if (b.index.pending || b.index.holdT - this.candT < th.joinMs || t - b.firstSeen < th.minTrackMs) return;
    this.cand = null;
    this.startTwo(b);
  }

  /**
   * Starts the two-hand gesture as if it had begun on the frame the second pinch engaged: the
   * primary's state is rolled to that frame (absolute formulas, so this is exact) and both
   * reference points are the cursors of that frame.
   */
  private startTwo(b: HandTrack): void {
    const ed = this.editor;
    this.cancelHold();
    this.stopAutoPan();
    ed.dock.end();
    this.b = b;
    this.twoHandUsed = true;
    this.clearPose(b);
    const ax = this.candAX;
    const ay = this.candAY;
    const bx = this.candBX;
    const by = this.candBY;
    let itemsMode = this.mode === 'move';
    if (itemsMode) {
      this.moveTo(ax, ay);
      ed.history.relabel('Transform');
      this.session.rebase();
      this.session.kind = 'twoHand';
    } else {
      ed.camera.set(this.cam0x - (ax - this.c0x) / this.cam0z, this.cam0y - (ay - this.c0y) / this.cam0z, this.cam0z);
      // Items only when the second pinch is on an item; a selection alone no longer suffices
      // (two hands on empty space zoom the board even with something selected).
      const hit = ed.hitTestScreen(b.aimX, b.aimY);
      if (hit && !hit.locked) {
        const targets = ed.board.isSelected(hit.id) ? ed.movableSelection() : [hit.id];
        if (!ed.board.isSelected(hit.id)) ed.select([hit.id]);
        ed.beginTransaction('Transform');
        this.txOpen = true;
        this.session.start(targets, 'hand', 'twoHand');
        itemsMode = true;
      }
    }
    this.a0x = ax;
    this.a0y = ay;
    this.b0x = bx;
    this.b0y = by;
    const mx = (ax + bx) / 2;
    const my = (ay + by) / 2;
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
    this.cand = null;
    this.c0x = this.cx(r, r.index);
    this.c0y = this.cy(r, r.index);
    this.fit.reset();
    if (this.mode === 'twoHandItems') {
      // Re-based on the UNSNAPPED transform: the grab point is the unsnapped point under the hand.
      this.session.rebase();
      this.session.kind = 'move';
      const cam = ed.camera;
      this.session.grabWX = this.session.curWX = this.mx(this.c0x) / cam.zoom + cam.x;
      this.session.grabWY = this.session.curWY = this.my(this.c0y) / cam.zoom + cam.y;
      this.resetAutoPan(this.c0x, this.c0y, this.lastT);
      ed.dock.begin(this.mx(this.c0x), this.my(this.c0y));
      this.setMode('move');
    } else {
      this.cam0x = ed.camera.x;
      this.cam0y = ed.camera.y;
      this.cam0z = ed.camera.zoom;
      this.setMode('pan');
    }
  }

  /** Move drag: the grabbed world point follows the (clamped) drag position with the live camera. */
  private moveTo(x: number, y: number): void {
    const cam = this.editor.camera;
    const s = this.session;
    s.curWX = this.mx(x) / cam.zoom + cam.x;
    s.curWY = this.my(y) / cam.zoom + cam.y;
    s.translate(s.curWX - s.grabWX, s.curWY - s.grabWY);
  }

  private resetAutoPan(x: number, y: number, t: number): void {
    const vp = this.editor.viewport;
    this.autoPan.reset(this.mx(x), this.my(y), vp.width, vp.height, this.tuning.autoPan.edgePx);
    this.apT = t;
  }

  private stopAutoPan(): void {
    this.autoPan.stop();
    this.editor.autoPan.vx = this.editor.autoPan.vy = 0;
  }

  /**
   * Edge auto-pan for a move / marquee drag at clamped drag position (x, y): scrolls the camera by
   * velocity × frame gap (capped 50 ms). The drag is re-applied afterwards with the live camera.
   */
  private stepAutoPan(t: number, x: number, y: number, present: boolean): void {
    const ed = this.editor;
    const ap = this.tuning.autoPan;
    const dt = Math.min(50, Math.max(0, t - this.apT));
    this.apT = t;
    if (!ap.enabled || !present || ed.dock.over) {
      this.stopAutoPan();
      return;
    }
    const vp = ed.viewport;
    if (this.autoPan.update(x, y, t, vp.width, vp.height, ap.edgePx, ap.maxSpeed, ap.delayMs) && dt > 0) {
      const cam = ed.camera;
      cam.set(cam.x + (this.autoPan.vx * dt) / 1000 / cam.zoom, cam.y + (this.autoPan.vy * dt) / 1000 / cam.zoom, cam.zoom);
    }
    ed.autoPan.vx = this.autoPan.vx;
    ed.autoPan.vy = this.autoPan.vy;
  }

  private apply(t: number): void {
    const ed = this.editor;
    const a = this.a;
    if (!a) return;
    switch (this.mode) {
      case 'move': {
        const x = this.cx(a, a.index);
        const y = this.cy(a, a.index);
        const closed = a.present && !a.index.pending && !a.index.up;
        if (closed) this.fit.add(t, x, y);
        this.stepAutoPan(t, this.mx(x), this.my(y), closed);
        this.moveTo(x, y);
        if (closed) ed.dock.update(this.mx(x), this.my(y), t, this.tuning.handUi.magnetPx);
        if (!this.dragMoved && a.index.travel > this.tuning.tap.maxMovePx) this.dragMoved = true;
        break;
      }
      case 'marquee': {
        const x = this.mx(this.cx(a, a.index));
        const y = this.my(this.cy(a, a.index));
        this.stepAutoPan(t, x, y, a.present && !a.index.pending && !a.index.up);
        const cam = ed.camera;
        ed.handMarquee.x1 = x / cam.zoom + cam.x;
        ed.handMarquee.y1 = y / cam.zoom + cam.y;
        ed.overlayVersion++;
        break;
      }
      case 'crop': {
        const x = this.mx(this.cx(a, a.index));
        const y = this.my(this.cy(a, a.index));
        this.stepAutoPan(t, x, y, a.present && !a.index.pending && !a.index.up);
        this.crop.move(x, y);
        break;
      }
      case 'pan': {
        const x = this.cx(a, a.index);
        const y = this.cy(a, a.index);
        if (a.present && (this.grab || (!a.index.pending && !a.index.up))) this.fit.add(t, x, y);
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
          const s = this.session;
          s.curWX = mx / z + ed.camera.x;
          s.curWY = my / z + ed.camera.y;
          s.grabWX = this.p0x;
          s.grabWY = this.p0y;
          s.similarity(this.p0x, this.p0y, s.curWX, s.curWY, this.sim.scale, this.sim.rotation);
        }
        break;
      }
      case 'radial': {
        const r = this.radial;
        if (!r?.isOpen || !a.present || a.index.pending) break;
        const out = r.point(this.mx(a.x), this.my(a.y), t, a.twist);
        if (out === 'escape') {
          this.resumeFromRadial(t, a);
          this.apply(t);
        } else if (out === 'marquee') {
          this.fromRadial = true;
          this.startMarquee(r.dragOrigin.x, r.dragOrigin.y, t);
          this.apply(t);
        } else if (out === 'scrub') this.setMode('scrub');
        break;
      }
      case 'scrub': {
        const r = this.radial;
        if (!r?.isOpen || !a.present || a.index.pending || a.index.up) break;
        r.point(this.mx(a.x), this.my(a.y), t, a.twist);
        if (r.phase === 'scrub-latched' || r.phase === 'scrubbing') r.latchedT = -1;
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
    const tun = this.tuning;
    const single =
      !this.twoHandUsed && !this.resumedDrag && !this.fromRadial && !!a && (mode === 'pan' || mode === 'move' || mode === 'marquee');
    const tap = tapCandidate && single && a!.index.duration <= tun.tap.maxMs && a!.index.travel <= tun.tap.maxMovePx;
    // A slow but still pinch: undo its jitter, record nothing (§12.7.2).
    const still = !tap && tapCandidate && single && a!.index.travel <= tun.tap.maxMovePx;
    let regrab = false;
    // A lost / interrupted hand: marking closes without running, a held scrub commits. A menu the
    // release left in its click / latched phase stays open.
    const rm = this.radial;
    if (mode === 'radial' && rm?.isOpen && rm.phase === 'marking') rm.close(false);
    else if (mode === 'scrub' && rm?.isOpen && rm.phase === 'scrubbing') rm.close(true);
    // A move released on an armed dock target: the move is undone and the target's action runs.
    const dockTarget = mode === 'move' ? ed.dock.end() : null;
    if (mode === 'crop') this.crop.end();
    if (tap || still) {
      if (mode === 'move') this.session.restore();
      else if (mode === 'pan') ed.camera.set(this.cam0x, this.cam0y, this.cam0z);
      if (this.txOpen) ed.cancelTransaction();
    } else if (dockTarget && tapCandidate) {
      this.txOpen = false;
      ed.dockDrop(dockTarget, this.session.ids);
    } else {
      if (this.txOpen) ed.commitTransaction();
      if (mode === 'pan' && allowFling && a && tun.kinetic.enabled) {
        this.fit.velocity(this.grab ? a.grabSeenT : a.index.holdT, this.v);
        ed.motion.fling(this.v.x, this.v.y, ed.now(), tun.kinetic.decayMs, tun.kinetic.minSpeed / 1000);
      }
      if (mode === 'marquee') {
        const m = ed.handMarquee;
        const ids = this.mqBase;
        for (const id of ed.itemsInRect(m.x0, m.y0, m.x1, m.y1)) if (!ids.includes(id)) ids.push(id);
        ed.select(ids);
      }
      // A released move keeps its session for a short regrab window — only a release while the
      // hand was still moving (a micro-release); a release at rest is a real drop.
      if (mode === 'move' && tapCandidate && a && this.dragMoved && !this.radialDrop && tun.regrab.enabled && tun.regrab.windowMs > 0) {
        this.fit.velocity(a.index.holdT, this.v);
        const speed = Math.hypot(this.v.x, this.v.y);
        if (speed * 1000 >= tun.regrab.minSpeed) {
          regrab = true;
          this.rgTrackId = a.id;
          this.rgT = this.lastT;
          this.rgX = this.mx(a.index.holdX);
          this.rgY = this.my(a.index.holdY);
          this.rgSpeed = Math.min(REGRAB_MAX_SPEED, speed);
          this.rgEntry = ed.history.lastEntry;
          this.rgHistV = ed.history.version;
          this.rgSelV = ed.board.selectionVersion;
        }
      }
    }
    if (mode === 'marquee' || ed.handMarqueeOn) {
      ed.handMarqueeOn = false;
      ed.overlayVersion++;
    }
    this.stopAutoPan();
    this.cancelHold();
    this.txOpen = false;
    this.grab = false;
    this.cand = null;
    if (regrab) this.session.suspend();
    else this.session.end();
    this.a = null;
    this.b = null;
    this.resumedDrag = false;
    this.fromRadial = false;
    this.radialDrop = false;
    this.latchedDrag = false;
    if ((tap || still) && ed.selectMode) {
      // Select mode: a press that does not drag toggles the item; on empty canvas it ends the mode.
      if (this.startHit) {
        if (!this.smAdded) {
          ed.board.toggleSelected(this.startHit);
          ed.notify();
        }
      } else ed.setSelectMode(false);
    } else if (tap) {
      if (this.startHit) ed.select([this.startHit]);
      else ed.clearSelection();
    }
    this.smAdded = false;
    if (tap) {
      this.onEvent?.({ type: 'tap', itemId: this.startHit });
      if (a) this.doubleTap(a);
    } else {
      this.dtTrack = -1;
      this.onEvent?.({ type: 'end', mode });
    }
    this.setMode('hover');
  }

  /** Double pinch (§12.7.1): a second tap of the same hand soon after and near the first. */
  private doubleTap(a: HandTrack): void {
    const dp = this.tuning.doublePinch;
    const ed = this.editor;
    if (!dp.enabled) return;
    if (
      this.dtTrack === a.id &&
      a.index.startT - this.dtT <= dp.maxGapMs &&
      Math.hypot(a.aimX - this.dtX, a.aimY - this.dtY) <= dp.maxDistPx
    ) {
      const id = this.dtItem && ed.board.get(this.dtItem) ? this.dtItem : null;
      this.dtTrack = -1;
      if (id) {
        ed.select([id]);
        ed.zoomToSelection();
      } else ed.fitAll();
      this.onEvent?.({ type: 'double', itemId: id });
      return;
    }
    this.dtTrack = a.id;
    this.dtT = this.lastT;
    this.dtX = a.aimX;
    this.dtY = a.aimY;
    this.dtItem = this.startHit;
  }
}
