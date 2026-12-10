import { cloneItem, cropPatch, type ItemData, visibleSource } from './board';
import { VelocityTracker } from './camera';
import { type Editor, ItemTransformSession } from './editor';
import {
  CROP_HANDLE_UV,
  createSelectionFrame,
  cropHandles,
  HANDLE_HIT_PX,
  type HandleId,
  hitHandle,
  type SelectionFrame,
  selectionFrame,
} from './handles';
import { boxAabb, boxContains, type Rect, segmentSimilarity, snapAngle, wrapAngle } from './math';
import type { OverlaySource } from './renderer';

type Mode = 'none' | 'pending' | 'move' | 'pan' | 'marquee' | 'scale' | 'rotate' | 'touchPinch' | 'crop';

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

    if (e.button === 1 || e.button === 2 || (e.button === 0 && this.spaceHeld)) {
      if (e.button === 2) this.rightDownAt = p;
      this.startPan(p, e.timeStamp);
      e.preventDefault();
      return;
    }
    if (e.button !== 0) return;

    if (ed.cropId) {
      if (this.startCrop(p)) return;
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
      if (ed.board.isSelected(hit.id)) this.setMode('pending');
      else this.pointerId = -1;
      return;
    }
    if (e.pointerType === 'touch') {
      if (!modifier) ed.clearSelection();
      this.startPan(p, e.timeStamp);
      return;
    }
    this.marqueeBase = modifier ? [...ed.board.selection] : [];
    if (!modifier) ed.clearSelection();
    this.marquee.x = p.x;
    this.marquee.y = p.y;
    this.marquee.width = 0;
    this.marquee.height = 0;
    this.setMode('marquee');
  };

  private rightDownAt: { x: number; y: number } | null = null;

  // ── crop mode ─────────────────────────────────────────────────────────
  private cropStart: ItemData | null = null;
  private cropHandle = -1;
  private readonly cropPts = new Float64Array(16);
  private readonly cropR0 = { x: 0, y: 0, width: 0, height: 0 };
  private cropS0x = 0;
  private cropS0y = 0;
  private readonly srcPt = { x: 0, y: 0 };

  /** Screen point → source-pixel coords of the crop-start snapshot. */
  private toSource(it: ItemData, sx: number, sy: number, out: { x: number; y: number }): void {
    const ed = this.editor;
    const wx = sx / ed.camera.zoom + ed.camera.x - it.x;
    const wy = sy / ed.camera.zoom + ed.camera.y - it.y;
    const c = Math.cos(-it.rotation);
    const s = Math.sin(-it.rotation);
    const lx = ((wx * c - wy * s) / it.scale) * (it.flipX ? -1 : 1);
    const ly = ((wx * s + wy * c) / it.scale) * (it.flipY ? -1 : 1);
    const v = visibleSource(it);
    out.x = lx + v.x + v.width / 2;
    out.y = ly + v.y + v.height / 2;
  }

  private hitCropHandle(id: string, x: number, y: number): number {
    if (!cropHandles(this.editor, id, this.cropPts)) return -1;
    for (let i = 0; i < 8; i++) {
      if (Math.hypot(x - this.cropPts[i * 2]!, y - this.cropPts[i * 2 + 1]!) <= HANDLE_HIT_PX + 2) return i;
    }
    return -1;
  }

  /** Starts a crop-handle / crop-window drag if the press is on the cropped item. */
  private startCrop(p: { x: number; y: number }): boolean {
    const ed = this.editor;
    const id = ed.cropId!;
    const it = ed.board.get(id);
    if (!it) return false;
    const h = this.hitCropHandle(id, p.x, p.y);
    const z = ed.camera.zoom;
    if (h < 0 && !boxContains(it, p.x / z + ed.camera.x, p.y / z + ed.camera.y)) return false;
    this.cropHandle = h;
    this.cropStart = cloneItem(it);
    const v = visibleSource(it);
    this.cropR0.x = v.x;
    this.cropR0.y = v.y;
    this.cropR0.width = v.width;
    this.cropR0.height = v.height;
    this.toSource(this.cropStart, p.x, p.y, this.srcPt);
    this.cropS0x = this.srcPt.x;
    this.cropS0y = this.srcPt.y;
    ed.beginTransaction('Crop');
    ed.touchItem(id);
    this.setMode('crop');
    return true;
  }

  private moveCrop(p: { x: number; y: number }): void {
    const ed = this.editor;
    const start = this.cropStart;
    const it = ed.cropId ? ed.board.get(ed.cropId) : undefined;
    if (!start || !it) return;
    this.toSource(start, p.x, p.y, this.srcPt);
    const dx = this.srcPt.x - this.cropS0x;
    const dy = this.srcPt.y - this.cropS0y;
    const r0 = this.cropR0;
    const v = visibleSource(start);
    const min = 16;
    let x0 = r0.x;
    let y0 = r0.y;
    let x1 = r0.x + r0.width;
    let y1 = r0.y + r0.height;
    if (this.cropHandle < 0) {
      const w = r0.width;
      const h = r0.height;
      x0 = Math.min(Math.max(0, r0.x + dx), v.srcWidth - w);
      y0 = Math.min(Math.max(0, r0.y + dy), v.srcHeight - h);
      x1 = x0 + w;
      y1 = y0 + h;
    } else {
      const [u, w] = CROP_HANDLE_UV[this.cropHandle]!;
      if (u < 0) x0 = Math.min(Math.max(0, r0.x + dx), x1 - min);
      if (u > 0) x1 = Math.max(Math.min(v.srcWidth, x1 + dx), x0 + min);
      if (w < 0) y0 = Math.min(Math.max(0, r0.y + dy), y1 - min);
      if (w > 0) y1 = Math.max(Math.min(v.srcHeight, y1 + dy), y0 + min);
    }
    const patch = cropPatch(start, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
    it.x = patch.x;
    it.y = patch.y;
    it.width = patch.width;
    it.height = patch.height;
    if (patch.crop) it.crop = patch.crop;
    else delete it.crop;
    ed.board.touch();
  }

  private startPan(p: { x: number; y: number }, t: number): void {
    this.vel.reset(p.x, p.y, t);
    this.setMode('pan');
    this.canvas.style.cursor = 'grabbing';
  }

  private startHandle(h: HandleId | 'rotate', f: SelectionFrame, p: { x: number; y: number }): void {
    const ed = this.editor;
    ed.beginTransaction(h === 'rotate' ? 'Rotate' : 'Scale');
    // Corner handles snap (resize); the rotate handle never does.
    this.session.start(ed.movableSelection(), h === 'rotate' ? null : 'pointer');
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
    const z = ed.camera.zoom;
    // ⌘ / Ctrl held while dragging suspends snapping (Photoshop behaviour).
    if (this.mode !== 'pan' && this.mode !== 'marquee') ed.snapSuspended = e.metaKey || e.ctrlKey;
    switch (this.mode) {
      case 'crop':
        this.moveCrop(p);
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
        this.session.start(targets, 'pointer');
        this.setMode('move');
        this.session.translate((p.x - this.sx) / z, (p.y - this.sy) / z);
        break;
      }
      case 'move':
        this.session.translate((p.x - this.sx) / z, (p.y - this.sy) / z);
        break;
      case 'pan':
        this.vel.add(p.x, p.y, e.timeStamp);
        ed.camera.set(this.cam0x - (p.x - this.sx) / this.cam0z, this.cam0y - (p.y - this.sy) / this.cam0z, this.cam0z);
        break;
      case 'marquee': {
        const m = this.marquee;
        m.x = Math.min(this.sx, p.x);
        m.y = Math.min(this.sy, p.y);
        m.width = Math.abs(p.x - this.sx);
        m.height = Math.abs(p.y - this.sy);
        this.overlay.marquee = m;
        this.overlay.version++;
        break;
      }
      case 'scale': {
        const wx = p.x / z + ed.camera.x - this.pivotX;
        const wy = p.y / z + ed.camera.y - this.pivotY;
        const s = Math.max(0.02, (wx * this.dirX + wy * this.dirY) / this.dirLen2);
        this.session.scaleAbout(this.pivotX, this.pivotY, s, 0.02);
        break;
      }
      case 'rotate': {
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
      const it = ed.board.get(ed.cropId);
      const z = ed.camera.zoom;
      const ch = this.hitCropHandle(ed.cropId, p.x, p.y);
      if (ch >= 0) cursor = ch % 4 === 1 ? 'ns-resize' : ch % 4 === 3 ? 'ew-resize' : ch % 4 === 0 ? 'nwse-resize' : 'nesw-resize';
      else if (it && boxContains(it, p.x / z + ed.camera.x, p.y / z + ed.camera.y)) cursor = 'move';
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
    switch (this.mode) {
      case 'move':
      case 'scale':
      case 'rotate':
      case 'crop':
        ed.commitTransaction();
        this.cropStart = null;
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
          const z = ed.camera.zoom;
          const x0 = m.x / z + ed.camera.x;
          const y0 = m.y / z + ed.camera.y;
          const x1 = (m.x + m.width) / z + ed.camera.x;
          const y1 = (m.y + m.height) / z + ed.camera.y;
          const ids = [...this.marqueeBase];
          const bb: Rect = { x: 0, y: 0, width: 0, height: 0 };
          for (const it of ed.board.order()) {
            boxAabb(it, bb);
            if (bb.x >= x0 && bb.y >= y0 && bb.x + bb.width <= x1 && bb.y + bb.height <= y1 && !ids.includes(it.id))
              ids.push(it.id);
          }
          ed.select(ids);
        }
        this.overlay.marquee = null;
        this.overlay.version++;
        break;
      }
      default:
        break;
    }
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
    if (!hit) return;
    ed.select([hit.id]);
    ed.zoomToSelection();
  };

  private onContext = (e: MouseEvent) => {
    e.preventDefault();
  };

  get marqueeRect(): Rect | null {
    return this.mode === 'marquee' ? this.marquee : null;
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
