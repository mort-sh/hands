import type { Tuning } from '../tracking/tuning';
import { EdgeAutoPan } from './autopan';
import { CropDrag } from './cropDrag';
import { VelocityTracker } from './camera';
import { type Editor, ItemTransformSession } from './editor';
import {
  createSelectionFrame,
  HANDLE_HIT_PX,
  type HandleId,
  hitHandle,
  type SelectionFrame,
  selectionFrame,
} from './handles';
import { type Rect, segmentSimilarity, snapAngle, wrapAngle } from './math';
import type { RadialContext, RadialMenu, RadialSource } from './radial';
import type { OverlaySource } from './renderer';

type Mode =
  | 'none'
  | 'pending'
  | 'move'
  | 'pan'
  | 'marquee'
  | 'scale'
  | 'rotate'
  | 'touchPinch'
  | 'crop'
  | 'radial'
  | 'scrub';

const DRAG_THRESHOLD = 3;
const SNAP = Math.PI / 12;

/**
 * Mouse / pen / touch / wheel input on the board canvas. Never runs while a hand gesture is active
 * (and sets `editor.pointerActive` so hand gestures don't start while it drags).
 */
export class PointerController {
  private mode: Mode = 'none';
  /** False while "simulate hand with mouse" owns the canvas pointer (wheel still works). */
  enabled = true;
  private pointerId = -1;
  private sx = 0;
  private sy = 0;
  private lx = 0;
  private ly = 0;
  private cam0x = 0;
  private cam0y = 0;
  private cam0z = 1;
  private marqueeBase: string[] = [];
  private readonly marquee: Rect = { x: 0, y: 0, width: 0, height: 0 };
  /** World point where the marquee started (stays put while the camera auto-pans). */
  private mqWX = 0;
  private mqWY = 0;
  /** Radial menu (right-button / long-press hold) and the tuning it reads; set by the app. */
  radial: RadialMenu | null = null;
  tuning: Pick<Tuning, 'radial' | 'autoPan'> | null = null;
  private holdTimer = 0;
  private holdSource: RadialSource = 'mouse';
  /** Gesture the radial hold interrupted (resumed by an escape). */
  private rFrom: Mode = 'none';
  private rHit: string | null = null;
  /** The running scrub is the drag of a latched scrub (a click closes it without change). */
  private latchedDrag = false;
  private readonly autoPan = new EdgeAutoPan();
  private apT = 0;
  private readonly session: ItemTransformSession;
  private readonly frame: SelectionFrame = createSelectionFrame();
  private handle: HandleId | null = null;
  // scale/rotate state
  private pivotX = 0;
  private pivotY = 0;
  private dirX = 0;
  private dirY = 0;
  private dirLen2 = 1;
  private angle0 = 0;
  private rot0 = 0;
  private readonly vel = new VelocityTracker();
  private readonly v = { x: 0, y: 0 };
  private readonly touches = new Map<number, { x: number; y: number }>();
  private t0a = { x: 0, y: 0 };
  private t0b = { x: 0, y: 0 };
  private readonly sim = { scale: 1, rotation: 0 };
  spaceHeld = false;

  setSpaceHeld(held: boolean): void {
    this.spaceHeld = held;
    if (this.mode === 'none') this.canvas.style.cursor = held ? 'grab' : 'default';
  }
  /** Last pointer position over the canvas (CSS px), or null when outside. */
  lastPointer: { x: number; y: number } | null = null;
  onContextMenu: ((x: number, y: number, itemId: string | null) => void) | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly editor: Editor,
    private readonly overlay: OverlaySource & { marquee: Rect | null; pointerHoverId: string | null },
  ) {
    this.session = new ItemTransformSession(editor);
    this.crop = new CropDrag(editor);
    canvas.addEventListener('pointerdown', this.onDown);
    canvas.addEventListener('pointermove', this.onMove);
    canvas.addEventListener('pointerup', this.onUp);
    canvas.addEventListener('pointercancel', this.onCancel);
    canvas.addEventListener('pointerleave', this.onLeave);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('dblclick', this.onDblClick);
    canvas.addEventListener('contextmenu', this.onContext);
  }

  dispose(): void {
    const c = this.canvas;
    c.removeEventListener('pointerdown', this.onDown);
    c.removeEventListener('pointermove', this.onMove);
    c.removeEventListener('pointerup', this.onUp);
    c.removeEventListener('pointercancel', this.onCancel);
    c.removeEventListener('pointerleave', this.onLeave);
    c.removeEventListener('wheel', this.onWheel);
    c.removeEventListener('dblclick', this.onDblClick);
    c.removeEventListener('contextmenu', this.onContext);
  }

  get active(): boolean {
    return this.mode !== 'none';
  }

  /** Aborts any drag (committing its changes). */
  cancel(): void {
    this.finish(false);
  }

  private pos(e: PointerEvent | WheelEvent | MouseEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private setMode(m: Mode): void {
    this.mode = m;
    this.editor.pointerActive = m !== 'none' && m !== 'pending';
  }

  private onDown = (e: PointerEvent) => {
    const ed = this.editor;
    if (ed.gestureActive || !this.enabled) return;
    const p = this.pos(e);
    this.lastPointer = p;
    if (e.pointerType === 'touch') {
      this.touches.set(e.pointerId, p);
      if (this.touches.size === 2) {
        this.finish(false);
        this.startTouchPinch();
        this.canvas.setPointerCapture(e.pointerId);
        return;
      }
      if (this.touches.size > 2) return;
    }
    if (this.mode !== 'none') return;
    ed.motion.stop();
    this.pointerId = e.pointerId;
    this.canvas.setPointerCapture(e.pointerId);
    this.sx = this.lx = p.x;
    this.sy = this.ly = p.y;
    this.cam0x = ed.camera.x;
    this.cam0y = ed.camera.y;
    this.cam0z = ed.camera.zoom;

    // A latched radial scrub: the next left drag on the canvas scrubs (§12.4.5).
    const r = this.radial;
    if (r?.isOpen && r.phase === 'scrub-latched' && (e.button === 0 || e.pointerType === 'touch')) {
      this.latchedDrag = true;
      r.beginLatchedDrag(p.x, p.y, 0, e.pointerType === 'touch' ? 'touch' : 'mouse');
      this.setMode('scrub');
      return;
    }

    if (e.button === 1 || e.button === 2 || (e.button === 0 && this.spaceHeld)) {
      if (e.button === 2) {
        this.rightDownAt = p;
        this.armHold('mouse');
      }
      this.startPan(p, e.timeStamp);
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;

    if (ed.cropId) {
      if (this.crop.begin(p.x, p.y, HANDLE_HIT_PX + 2)) {
        this.setMode('crop');
        return;
      }
      // Click outside the item ends crop mode (changes are already committed per drag).
      ed.endCrop();
      this.pointerId = -1;
      return;
    }

    // Handles first.
    const f = selectionFrame(ed, this.frame);
    if (f && e.pointerType !== 'touch') {
      const h = hitHandle(f, p.x, p.y);
      if (h) {
        this.startHandle(h, f, p);
        return;
      }
    }

    const hit = ed.hitTestScreen(p.x, p.y);
    const modifier = e.shiftKey || e.metaKey || e.ctrlKey;
    if (hit) {
      if (modifier) ed.board.toggleSelected(hit.id);
      else if (!ed.board.isSelected(hit.id)) ed.board.setSelection([hit.id]);
      ed.notify();
      if (ed.board.isSelected(hit.id)) {
        this.setMode('pending');
        if (e.pointerType === 'touch') this.armHold('touch');
      } else this.pointerId = -1;
      return;
    }
    if (e.pointerType === 'touch') {
      if (!modifier) ed.clearSelection();
      this.startPan(p, e.timeStamp);
      this.armHold('touch');
      return;
    }
    this.startMarquee(p, modifier ? [...ed.board.selection] : []);
    if (!modifier) ed.clearSelection();
  };

  /** Marquee from screen point `p`, added to `base` (world-anchored: survives auto-pan). */
  private startMarquee(p: { x: number; y: number }, base: string[]): void {
    const cam = this.editor.camera;
    this.marqueeBase = base;
    this.mqWX = p.x / cam.zoom + cam.x;
    this.mqWY = p.y / cam.zoom + cam.y;
    this.marquee.x = p.x;
    this.marquee.y = p.y;
    this.marquee.width = 0;
    this.marquee.height = 0;
    this.resetAutoPan(p);
    this.setMode('marquee');
  }

  private updateMarquee(p: { x: number; y: number }): void {
    const cam = this.editor.camera;
    const ox = (this.mqWX - cam.x) * cam.zoom;
    const oy = (this.mqWY - cam.y) * cam.zoom;
    const m = this.marquee;
    m.x = Math.min(ox, p.x);
    m.y = Math.min(oy, p.y);
    m.width = Math.abs(p.x - ox);
    m.height = Math.abs(p.y - oy);
    this.overlay.marquee = m;
    this.overlay.version++;
  }

  // ── radial hold (right button / touch long-press; §12.4.1) ────────────

  private armHold(source: RadialSource): void {
    const t = this.tuning;
    if (!this.radial || !t || !t.radial.enabled || !t.radial.mouse || this.editor.cropId) return;
    this.cancelHold();
    this.holdSource = source;
    this.holdTimer = window.setTimeout(this.onHold, t.radial.holdMs);
  }

  private cancelHold(): void {
    if (this.holdTimer) window.clearTimeout(this.holdTimer);
    this.holdTimer = 0;
  }

  /** The hold completed without moving: revert the pan / move and open the menu at the press. */
  private onHold = (): void => {
    this.holdTimer = 0;
    const ed = this.editor;
    const r = this.radial;
    if (!r || (this.mode !== 'pan' && this.mode !== 'pending' && this.mode !== 'move')) return;
    this.rFrom = this.mode;
    if (this.mode === 'move') {
      this.session.restore();
      ed.cancelTransaction();
      this.session.end();
    } else if (this.mode === 'pan') ed.camera.set(this.cam0x, this.cam0y, this.cam0z);
    const hit = ed.hitTestScreen(this.sx, this.sy);
    this.rHit = hit ? hit.id : null;
    let context: RadialContext = 'canvas';
    if (hit) {
      context = 'item';
      if (!ed.board.isSelected(hit.id)) ed.select([hit.id]);
    }
    r.open(context, hit ? ed.board.selection : [], this.holdSource, this.sx, this.sy);
    this.rightDownAt = null;
    this.setMode('radial');
    this.canvas.style.cursor = 'default';
  };

  /** Escape from the marking phase: the interrupted gesture continues from the press. */
  private resumeFromRadial(p: { x: number; y: number }, t: number): void {
    const ed = this.editor;
    if (this.rFrom === 'pan' || !this.rHit) {
      this.startPan({ x: this.sx, y: this.sy }, t);
      ed.camera.set(this.cam0x - (p.x - this.sx) / this.cam0z, this.cam0y - (p.y - this.sy) / this.cam0z, this.cam0z);
      return;
    }
    const targets = ed.movableSelection();
    if (!targets.length) {
      this.setMode('none');
      this.pointerId = -1;
      return;
    }
    ed.beginTransaction('Move');
    this.session.start(targets, 'pointer', 'move');
    this.session.grabWX = this.sx / this.cam0z + this.cam0x;
    this.session.grabWY = this.sy / this.cam0z + this.cam0y;
    this.resetAutoPan(p);
    ed.dock.begin(this.sx, this.sy);
    this.setMode('move');
    this.moveTo(p);
  }

  // ── edge auto-pan (§12.7.3) ───────────────────────────────────────────

  private resetAutoPan(p: { x: number; y: number }): void {
    const vp = this.editor.viewport;
    this.autoPan.reset(p.x, p.y, vp.width, vp.height, this.tuning?.autoPan.pointerEdgePx ?? 32);
    this.apT = performance.now();
  }

  /**
   * Per display frame (renderer): while a move / marquee / corner-resize drag holds the pointer
   * near a viewport edge, scrolls the camera and re-applies the drag at the same pointer position.
   */
  tick(now: number): void {
    const m = this.mode;
    const ed = this.editor;
    const ap = this.tuning?.autoPan;
    const p = this.lastPointer;
    const dt = Math.min(50, Math.max(0, now - this.apT));
    this.apT = now;
    // A pointer held still over a dock target still arms it.
    if (m === 'move' && p) ed.dock.update(p.x, p.y, now, 0);
    if ((m !== 'move' && m !== 'marquee' && m !== 'scale') || !ap || !ap.enabled || !p) return;
    if (ed.dock.over) {
      this.autoPan.stop();
      ed.autoPan.vx = ed.autoPan.vy = 0;
      return;
    }
    const vp = ed.viewport;
    const on = this.autoPan.update(p.x, p.y, now, vp.width, vp.height, ap.pointerEdgePx, ap.maxSpeed, ap.delayMs);
    ed.autoPan.vx = this.autoPan.vx;
    ed.autoPan.vy = this.autoPan.vy;
    if (!on || dt <= 0) return;
    const cam = ed.camera;
    cam.set(cam.x + (this.autoPan.vx * dt) / 1000 / cam.zoom, cam.y + (this.autoPan.vy * dt) / 1000 / cam.zoom, cam.zoom);
    if (m === 'move') this.moveTo(p);
    else if (m === 'marquee') this.updateMarquee(p);
    else this.scaleTo(p);
  }

  private rightDownAt: { x: number; y: number } | null = null;

  /** Crop-mode drags (handles / window), shared with the hand (§12.9.4). */
  private readonly crop: CropDrag;

  private startPan(p: { x: number; y: number }, t: number): void {
    this.vel.reset(p.x, p.y, t);
    this.setMode('pan');
    this.canvas.style.cursor = 'grabbing';
  }

  private startHandle(h: HandleId | 'rotate', f: SelectionFrame, p: { x: number; y: number }): void {
    const ed = this.editor;
    ed.beginTransaction(h === 'rotate' ? 'Rotate' : 'Scale');
    // Corner handles snap (resize); the rotate handle never does.
    this.session.start(ed.movableSelection(), h === 'rotate' ? null : 'pointer', h === 'rotate' ? null : 'resize');
    this.session.grabWX = this.session.curWX = p.x / ed.camera.zoom + ed.camera.x;
    this.session.grabWY = this.session.curWY = p.y / ed.camera.zoom + ed.camera.y;
    if (h === 'rotate') {
      this.pivotX = f.wx;
      this.pivotY = f.wy;
      this.angle0 = Math.atan2(p.y - f.cy, p.x - f.cx);
      this.rot0 = f.rotation;
      this.setMode('rotate');
    } else {
      const idx = ['nw', 'ne', 'se', 'sw'].indexOf(h);
      const opp = (idx + 2) % 4;
      const wc = f.worldCorners;
      this.pivotX = wc[opp * 2]!;
      this.pivotY = wc[opp * 2 + 1]!;
      this.dirX = wc[idx * 2]! - this.pivotX;
      this.dirY = wc[idx * 2 + 1]! - this.pivotY;
      this.dirLen2 = Math.max(1e-9, this.dirX * this.dirX + this.dirY * this.dirY);
      this.handle = h;
      this.resetAutoPan(p);
      this.setMode('scale');
    }
  }

  private startTouchPinch(): void {
    const ed = this.editor;
    const [a, b] = [...this.touches.values()];
    this.t0a = { ...a! };
    this.t0b = { ...b! };
    this.cam0x = ed.camera.x;
    this.cam0y = ed.camera.y;
    this.cam0z = ed.camera.zoom;
    this.setMode('touchPinch');
  }

  private onMove = (e: PointerEvent) => {
    const ed = this.editor;
    const p = this.pos(e);
    this.lastPointer = p;
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) this.touches.set(e.pointerId, p);
    if (this.mode === 'touchPinch') {
      const [a, b] = [...this.touches.values()];
      if (!a || !b) return;
      segmentSimilarity(this.t0a.x, this.t0a.y, this.t0b.x, this.t0b.y, a.x, a.y, b.x, b.y, this.sim);
      const m0x = (this.t0a.x + this.t0b.x) / 2;
      const m0y = (this.t0a.y + this.t0b.y) / 2;
      ed.camera.anchor(m0x / this.cam0z + this.cam0x, m0y / this.cam0z + this.cam0y, (a.x + b.x) / 2, (a.y + b.y) / 2, this.cam0z * this.sim.scale);
      return;
    }
    if (e.pointerId !== this.pointerId || this.mode === 'none') {
      if (this.mode === 'none' && e.pointerType !== 'touch') this.updateHover(p);
      return;
    }
    // Moving away from the press cancels a pending radial hold.
    if (this.holdTimer && Math.hypot(p.x - this.sx, p.y - this.sy) > (this.holdSource === 'touch' ? 8 : 4)) this.cancelHold();
    // ⌘ / Ctrl held while dragging suspends snapping (Photoshop behaviour).
    if (this.mode !== 'pan' && this.mode !== 'marquee') ed.snapSuspended = e.metaKey || e.ctrlKey;
    switch (this.mode) {
      case 'radial': {
        const r = this.radial;
        const out = r ? r.point(p.x, p.y, e.timeStamp) : 'none';
        if (out === 'escape') this.resumeFromRadial(p, e.timeStamp);
        else if (out === 'marquee' && r) {
          this.startMarquee(r.dragOrigin, [...ed.board.selection]);
          this.updateMarquee(p);
        } else if (out === 'scrub') this.setMode('scrub');
        break;
      }
      case 'scrub':
        this.radial?.point(p.x, p.y, e.timeStamp);
        break;
      case 'crop':
        this.crop.move(p.x, p.y);
        break;
      case 'pending': {
        if (Math.hypot(p.x - this.sx, p.y - this.sy) < DRAG_THRESHOLD) return;
        const targets = ed.movableSelection();
        if (!targets.length) {
          this.mode = 'none';
          this.pointerId = -1;
          return;
        }
        ed.beginTransaction('Move');
        this.session.start(targets, 'pointer', 'move');
        // Grab point = the world point under the press (camera at press time).
        this.session.grabWX = this.sx / this.cam0z + this.cam0x;
        this.session.grabWY = this.sy / this.cam0z + this.cam0y;
        this.resetAutoPan(p);
        ed.dock.begin(this.sx, this.sy);
        this.setMode('move');
        this.moveTo(p);
        ed.dock.update(p.x, p.y, e.timeStamp, 0);
        break;
      }
      case 'move':
        this.moveTo(p);
        ed.dock.update(p.x, p.y, e.timeStamp, 0);
        break;
      case 'pan':
        this.vel.add(p.x, p.y, e.timeStamp);
        ed.camera.set(this.cam0x - (p.x - this.sx) / this.cam0z, this.cam0y - (p.y - this.sy) / this.cam0z, this.cam0z);
        break;
      case 'marquee':
        this.updateMarquee(p);
        break;
      case 'scale':
        this.scaleTo(p);
        break;
      case 'rotate': {
        const z = ed.camera.zoom;
        const cx = (this.pivotX - ed.camera.x) * z;
        const cy = (this.pivotY - ed.camera.y) * z;
        let d = wrapAngle(Math.atan2(p.y - cy, p.x - cx) - this.angle0);
        if (e.shiftKey) d = snapAngle(this.rot0 + d, SNAP) - this.rot0;
        this.session.rotateAbout(this.pivotX, this.pivotY, d);
        break;
      }
      default:
        break;
    }
    this.lx = p.x;
    this.ly = p.y;
  };

  /**
   * Moves the dragged items so the grabbed world point stays under the pointer with the LIVE
   * camera (a wheel zoom or a glide mid-drag keeps the item attached; screen delta ÷ zoom did not).
   */
  private moveTo(p: { x: number; y: number }): void {
    const cam = this.editor.camera;
    const s = this.session;
    s.curWX = p.x / cam.zoom + cam.x;
    s.curWY = p.y / cam.zoom + cam.y;
    s.translate(s.curWX - s.grabWX, s.curWY - s.grabWY);
  }

  /** Corner-handle resize toward screen point `p` (live camera). */
  private scaleTo(p: { x: number; y: number }): void {
    const cam = this.editor.camera;
    const wx = p.x / cam.zoom + cam.x - this.pivotX;
    const wy = p.y / cam.zoom + cam.y - this.pivotY;
    this.session.curWX = wx + this.pivotX;
    this.session.curWY = wy + this.pivotY;
    const s = Math.max(0.02, (wx * this.dirX + wy * this.dirY) / this.dirLen2);
    this.session.scaleAbout(this.pivotX, this.pivotY, s, 0.02);
  }

  private updateHover(p: { x: number; y: number }): void {
    const ed = this.editor;
    const f = selectionFrame(ed, this.frame);
    const h = f ? hitHandle(f, p.x, p.y) : null;
    const hit = h ? null : ed.hitTestScreen(p.x, p.y);
    const id = hit ? hit.id : null;
    if (id !== this.overlay.pointerHoverId) {
      this.overlay.pointerHoverId = id;
      this.overlay.version++;
    }
    let cursor = 'default';
    if (this.spaceHeld) cursor = 'grab';
    else if (ed.cropId) {
      const ch = this.crop.handleAt(p.x, p.y, HANDLE_HIT_PX + 2);
      if (ch >= 0) cursor = ch % 4 === 1 ? 'ns-resize' : ch % 4 === 3 ? 'ew-resize' : ch % 4 === 0 ? 'nwse-resize' : 'nesw-resize';
      else if (this.crop.inside(p.x, p.y)) cursor = 'move';
    } else if (h === 'rotate') cursor = 'grab';
    else if (h) cursor = rotatedResizeCursor(h, f!.rotation);
    if (this.canvas.style.cursor !== cursor) this.canvas.style.cursor = cursor;
  }

  private onUp = (e: PointerEvent) => {
    if (e.pointerType === 'touch') {
      this.touches.delete(e.pointerId);
      if (this.mode === 'touchPinch') {
        if (this.touches.size < 2) this.finish(false);
        return;
      }
    }
    if (e.pointerId !== this.pointerId) return;
    this.cancelHold();
    if (this.mode === 'radial' || this.mode === 'scrub') {
      const p = this.pos(e);
      const r = this.radial;
      if (r?.isOpen) {
        if (this.mode === 'scrub' && this.latchedDrag && Math.hypot(p.x - this.sx, p.y - this.sy) < DRAG_THRESHOLD) r.close(false);
        else r.release(p.x, p.y);
      }
    }
    if (this.mode === 'pan' && e.button === 2 && this.rightDownAt) {
      const moved = Math.hypot(this.lx - this.rightDownAt.x, this.ly - this.rightDownAt.y);
      this.rightDownAt = null;
      if (moved < DRAG_THRESHOLD) {
        this.finish(false);
        const p = this.pos(e);
        this.onContextMenu?.(p.x, p.y, this.editor.hitTestScreen(p.x, p.y)?.id ?? null);
        return;
      }
    }
    this.finish(true, e.timeStamp);
  };

  private onCancel = (e: PointerEvent) => {
    this.touches.delete(e.pointerId);
    if (e.pointerId === this.pointerId || this.mode === 'touchPinch') this.finish(false);
  };

  private onLeave = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    if (this.mode === 'none') {
      this.lastPointer = null;
      if (this.overlay.pointerHoverId) {
        this.overlay.pointerHoverId = null;
        this.overlay.version++;
      }
    }
  };

  private finish(normal: boolean, t = 0): void {
    const ed = this.editor;
    this.cancelHold();
    const r = this.radial;
    switch (this.mode) {
      case 'move': {
        // Released on an armed dock target: the move is undone and the target's action runs.
        const target = ed.dock.end();
        if (normal && target) ed.dockDrop(target, this.session.ids);
        else ed.commitTransaction();
        break;
      }
      case 'scale':
      case 'rotate':
        ed.commitTransaction();
        break;
      case 'crop':
        this.crop.end();
        break;
      case 'pan':
        if (normal) {
          this.vel.releaseVelocity(t, this.v);
          ed.motion.fling(this.v.x, this.v.y, ed.now());
        }
        break;
      case 'marquee': {
        const m = this.marquee;
        if (m.width > 2 || m.height > 2) {
          const cam = ed.camera;
          const ids = this.marqueeBase;
          const inside = ed.itemsInRect(m.x / cam.zoom + cam.x, m.y / cam.zoom + cam.y, (m.x + m.width) / cam.zoom + cam.x, (m.y + m.height) / cam.zoom + cam.y);
          for (const id of inside) if (!ids.includes(id)) ids.push(id);
          ed.select(ids);
        }
        this.overlay.marquee = null;
        this.overlay.version++;
        break;
      }
      case 'radial':
        // Released in the marking phase → the menu may stay open in its click phase.
        if (r?.isOpen && r.phase === 'marking') r.close(false);
        break;
      case 'scrub':
        if (r?.isOpen && r.phase === 'scrubbing') r.close(true);
        break;
      default:
        break;
    }
    this.latchedDrag = false;
    ed.autoPan.vx = ed.autoPan.vy = 0;
    this.autoPan.stop();
    this.session.end();
    this.handle = null;
    this.pointerId = -1;
    this.setMode('none');
    if (this.canvas.style.cursor === 'grabbing') this.canvas.style.cursor = this.spaceHeld ? 'grab' : 'default';
  }

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const ed = this.editor;
    const p = this.pos(e);
    this.lastPointer = p;
    ed.motion.stop();
    let dx = e.deltaX;
    let dy = e.deltaY;
    if (e.deltaMode === 1) {
      dx *= 16;
      dy *= 16;
    } else if (e.deltaMode === 2) {
      dx *= ed.viewport.width;
      dy *= ed.viewport.height;
    }
    const pinch = e.ctrlKey || e.metaKey;
    const notch = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 40);
    if (pinch || (notch && !e.shiftKey)) {
      const k = pinch ? 0.01 : 0.0025;
      ed.camera.zoomAbout(p.x, p.y, ed.camera.zoom * Math.exp(-dy * k));
      return;
    }
    if (e.shiftKey && dx === 0) {
      dx = dy;
      dy = 0;
    }
    ed.camera.panByScreen(-dx, -dy);
  };

  private onDblClick = (e: MouseEvent) => {
    const ed = this.editor;
    const p = this.pos(e);
    const hit = ed.hitTestScreen(p.x, p.y);
    if (!hit) {
      // Double-click on empty canvas: fit everything (§12.7.1).
      ed.fitAll();
      return;
    }
    ed.select([hit.id]);
    ed.zoomToSelection();
  };

  private onContext = (e: MouseEvent) => {
    e.preventDefault();
  };

  get marqueeRect(): Rect | null {
    return this.mode === 'marquee' ? this.marquee : null;
  }

  /** The running marquee as world corners (origin, current pointer) for `getState().drag`. */
  get marqueeWorld(): { x0: number; y0: number; x1: number; y1: number } | null {
    const p = this.lastPointer;
    if (this.mode !== 'marquee' || !p) return null;
    const cam = this.editor.camera;
    return { x0: this.mqWX, y0: this.mqWY, x1: p.x / cam.zoom + cam.x, y1: p.y / cam.zoom + cam.y };
  }

  get currentHandle(): HandleId | null {
    return this.handle;
  }
}

const RESIZE_CURSORS = ['ns-resize', 'nesw-resize', 'ew-resize', 'nwse-resize'] as const;

function rotatedResizeCursor(h: HandleId, rotation: number): string {
  const base = h === 'nw' || h === 'se' ? 3 : 1; // index into RESIZE_CURSORS for 0 rotation
  const steps = Math.round(rotation / (Math.PI / 4));
  return RESIZE_CURSORS[(((base + steps) % 4) + 4) % 4]!;
}
