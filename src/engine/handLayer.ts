import type { HandTrack } from '../tracking/pipeline';
import type { Editor } from './editor';
import type { RadialMenu } from './radial';
import { THEME } from './renderer';

const FLASH_MS = 380;
const TAU = Math.PI * 2;
/** Dark outline under every light stroke / fill: legible on white, yellow, grey and black. */
const OUTLINE = 'rgba(8, 10, 14, 0.8)';
/** Extra width of the outline pass (px on each side ≈ half of it). */
const OUTLINE_W = 3;
/** How far outside a targeted rect the cursor marker sits (px). */
const SNAP_PAD = 7;
/** Hint pill: 13 px text — readable from a webcam's distance — on a dark backing. */
const HINT_FONT = '500 13px "Geist Variable", system-ui, sans-serif';
const HINT_H = 24;
const HINT_PAD_X = 10;
const HINT_GAP = 10;
/** Everything a cursor draws lies within this radius of its point (rings, ticks, flash, outline). */
const CURSOR_EXTENT = 46;
/** The hand layer never renders above 2× (cursor strokes need no more; keeps the layer cheap). */
const MAX_DPR = 2;

/** What `snapToTarget` reads of a hand: its target rect (§12.8). */
export interface SnapTarget {
  snapOn: boolean;
  snapL: number;
  snapT: number;
  snapR: number;
  snapB: number;
  snapOx: number;
  snapOy: number;
}

/**
 * The cursor never covers what it targets (pure; §12.8). Inside the target rect + `SNAP_PAD` the
 * cursor point moves onto that padded border: above / below a wide target (nearer edge), beside a
 * tall one; for a radial chip (`snapOx/Oy` = menu centre), just outside the chip along the ray from
 * the menu centre through the chip. Writes `out`; false when the point is not on the target.
 */
export function snapToTarget(s: SnapTarget, x: number, y: number, out: { x: number; y: number }): boolean {
  if (!s.snapOn) return false;
  const l = s.snapL - SNAP_PAD;
  const t = s.snapT - SNAP_PAD;
  const r = s.snapR + SNAP_PAD;
  const b = s.snapB + SNAP_PAD;
  if (x < l || x > r || y < t || y > b) return false;
  if (!Number.isNaN(s.snapOx)) {
    const cx = (s.snapL + s.snapR) / 2;
    const cy = (s.snapT + s.snapB) / 2;
    let dx = cx - s.snapOx;
    let dy = cy - s.snapOy;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d;
    dy /= d;
    const hw = (r - l) / 2;
    const hh = (b - t) / 2;
    const k = Math.min(Math.abs(dx) > 1e-6 ? hw / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-6 ? hh / Math.abs(dy) : Infinity);
    out.x = cx + dx * k;
    out.y = cy + dy * k;
    return true;
  }
  out.x = x;
  out.y = y;
  if (r - l >= b - t) out.y = y - t <= b - y ? t : b;
  else out.x = x - l <= r - x ? l : r;
  return true;
}

/**
 * Hand cursors on their own canvas above all chrome and dialogs (docs/TEST_API.md §12.8). Drawn in
 * the renderer's animation-frame callback, right after the board (same frame, never a later one),
 * and only when `editor.handsVersion` changed (or a confirm flash runs) — moving a cursor never
 * redraws the board. Each redraw clears only the area the previous one painted (dirty rect), so the
 * layer's damage is the size of the cursors, not of the viewport. Allocation free.
 */
export class HandLayer {
  private readonly ctx: CanvasRenderingContext2D | null;
  private dpr = 1;
  private cssW = 1;
  private cssH = 1;
  private lastV = -1;
  private flashUntil = 0;
  /** CSS-px box painted by the last draw (cleared by the next); empty when x0 > x1. */
  private px0 = 0;
  private py0 = 0;
  private px1 = -1;
  private py1 = -1;
  private fullClear = true;
  /** Box being painted by the current draw. */
  private bx0 = 0;
  private by0 = 0;
  private bx1 = -1;
  private by1 = -1;
  /** Snapped cursor point (written by `snapPoint`). */
  private sx = 0;
  private sy = 0;
  private readonly snapOut = { x: 0, y: 0 };
  private readonly textW = new Map<string, number>();
  /** Radial menu (rubber band of a hand in the marking phase). */
  radial: RadialMenu | null = null;

  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly editor: Editor,
    private readonly hands: { readonly hands: readonly HandTrack[]; paused: boolean },
  ) {
    this.ctx = canvas.getContext('2d');
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    this.dpr = Math.min(dpr, MAX_DPR);
    this.cssW = cssW;
    this.cssH = cssH;
    const w = Math.max(1, Math.round(cssW * this.dpr));
    const h = Math.max(1, Math.round(cssH * this.dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.fullClear = true;
    this.lastV = -1;
  }

  /** Draws if dirty. Returns true when drawn. */
  tick(now: number): boolean {
    const v = this.editor.handsVersion;
    if (v === this.lastV && now > this.flashUntil) return false;
    this.lastV = v;
    this.draw(now);
    return true;
  }

  private draw(now: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const tracks = this.hands.hands;
    let any = false;
    for (const tr of tracks) if (tr.active) any = true;
    if (!any && this.px1 < this.px0 && !this.fullClear) return;
    const dpr = this.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (this.fullClear) {
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      this.fullClear = false;
    } else if (this.px1 >= this.px0) {
      const x0 = Math.max(0, Math.floor((this.px0 - 2) * dpr));
      const y0 = Math.max(0, Math.floor((this.py0 - 2) * dpr));
      const x1 = Math.min(this.canvas.width, Math.ceil((this.px1 + 2) * dpr));
      const y1 = Math.min(this.canvas.height, Math.ceil((this.py1 + 2) * dpr));
      if (x1 > x0 && y1 > y0) ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
    }
    this.bx0 = this.by0 = 0;
    this.bx1 = this.by1 = -1;
    if (any) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.drawLink(ctx);
      for (const tr of tracks) if (tr.active) this.drawCursor(ctx, tr, now);
      ctx.globalAlpha = 1;
    }
    this.px0 = this.bx0;
    this.py0 = this.by0;
    this.px1 = this.bx1;
    this.py1 = this.by1;
  }

  /** Grows the painted box (CSS px). */
  private grow(x0: number, y0: number, x1: number, y1: number): void {
    if (this.bx1 < this.bx0) {
      this.bx0 = x0;
      this.by0 = y0;
      this.bx1 = x1;
      this.by1 = y1;
      return;
    }
    if (x0 < this.bx0) this.bx0 = x0;
    if (y0 < this.by0) this.by0 = y0;
    if (x1 > this.bx1) this.bx1 = x1;
    if (y1 > this.by1) this.by1 = y1;
  }

  /** Dashed link between the two hands of a two-hand gesture. */
  private drawLink(ctx: CanvasRenderingContext2D): void {
    const mode = this.editor.gestureMode;
    if (mode !== 'twoHandCanvas' && mode !== 'twoHandItems') return;
    let ax = Number.NaN;
    let ay = Number.NaN;
    for (const tr of this.hands.hands) {
      if (!tr.active || tr.cursorState !== 'two') continue;
      if (Number.isNaN(ax)) {
        ax = tr.x;
        ay = tr.y;
        continue;
      }
      ctx.globalAlpha = 0.6;
      ctx.setLineDash([2, 6]);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(tr.x, tr.y);
      this.stroke(ctx, THEME.accent, 1.5);
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
      this.grow(Math.min(ax, tr.x) - 4, Math.min(ay, tr.y) - 4, Math.max(ax, tr.x) + 4, Math.max(ay, tr.y) + 4);
    }
  }

  /** Strokes the current path twice: a dark outline, then the colour on top. */
  private stroke(ctx: CanvasRenderingContext2D, color: string, width: number): void {
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = width + OUTLINE_W;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  private ring(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string, width: number): void {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    this.stroke(ctx, color, width);
  }

  /** Arc from 12 o'clock, clockwise, `p` of a full turn (progress rings). */
  private progress(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, p: number, width: number): void {
    ctx.lineCap = 'round';
    ctx.globalAlpha = 0.45;
    this.ring(ctx, x, y, r, THEME.accent, width);
    ctx.globalAlpha = 1;
    if (p > 0) {
      ctx.beginPath();
      ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.min(1, p) * TAU);
      this.stroke(ctx, THEME.accent, width);
    }
    ctx.lineCap = 'butt';
  }

  private dot(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
    ctx.fillStyle = OUTLINE;
    ctx.beginPath();
    ctx.arc(x, y, r + OUTLINE_W / 2, 0, TAU);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  /** A soft dark disc under every cursor so it reads on light images and chrome alike. */
  private halo(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
    ctx.fillStyle = 'rgba(8, 10, 14, 0.35)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }

  /** Four short radial strokes between r0 and r1 at the diagonals (grab affordance / pan glyph). */
  private ticks(ctx: CanvasRenderingContext2D, x: number, y: number, r0: number, r1: number, diagonal: boolean, color: string): void {
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + (diagonal ? Math.PI / 4 : 0);
      const c = Math.cos(a);
      const s = Math.sin(a);
      ctx.moveTo(x + c * r0, y + s * r0);
      ctx.lineTo(x + c * r1, y + s * r1);
    }
    ctx.lineCap = 'round';
    this.stroke(ctx, color, 2);
    ctx.lineCap = 'butt';
  }

  private snapPoint(tr: HandTrack, x: number, y: number): boolean {
    if (!snapToTarget(tr, x, y, this.snapOut)) return false;
    this.sx = this.snapOut.x;
    this.sy = this.snapOut.y;
    return true;
  }

  private drawCursor(ctx: CanvasRenderingContext2D, tr: HandTrack, now: number): void {
    const st = tr.cursorState;
    const paused = this.hands.paused;
    // Canvas gestures that can leave the screen draw at the true cursor; everything else at the
    // clamped one, so the cursor stays visible at the edge where it targets the bars.
    const free = st === 'pan' || st === 'zoom' || st === 'two';
    let x = free ? tr.x : tr.uiX;
    let y = free ? tr.y : tr.uiY;
    const snapped = !free && this.snapPoint(tr, x, y);
    if (snapped) {
      x = this.sx;
      y = this.sy;
    }
    this.grow(x - CURSOR_EXTENT, y - CURSOR_EXTENT, x + CURSOR_EXTENT, y + CURSOR_EXTENT);
    ctx.globalAlpha = st === 'lost' || st === 'paused' ? 0.45 : 1;
    ctx.lineCap = 'butt';
    switch (st) {
      case 'chrome':
        this.halo(ctx, x, y, 9);
        this.ring(ctx, x, y, 7, THEME.cursor, 2);
        break;
      case 'target':
        this.dot(ctx, x, y, 4, THEME.cursor);
        break;
      case 'pressed':
        this.dot(ctx, x, y, 4, THEME.accent);
        this.ring(ctx, x, y, 8, THEME.accent, 2);
        break;
      case 'move':
      case 'two': {
        const grabbing = tr.shape === 'fist' && tr.poseFired;
        if (snapped) {
          // Over a dock target: a small marker on its edge, the target itself shows hover / armed.
          this.dot(ctx, x, y, 5, THEME.accent);
          break;
        }
        this.halo(ctx, x, y, 12);
        this.dot(ctx, x, y, grabbing ? 9 : 7, THEME.accent);
        this.ring(ctx, x, y, grabbing ? 14 : 11, THEME.accent, 2);
        break;
      }
      case 'pan': {
        const grabbing = tr.shape === 'fist' && tr.poseFired;
        this.halo(ctx, x, y, 12);
        if (grabbing) {
          this.dot(ctx, x, y, 9, THEME.accent);
          this.ring(ctx, x, y, 14, THEME.accent, 2);
        } else {
          this.ring(ctx, x, y, 11, THEME.accent, 2);
          this.ticks(ctx, x, y, 15, 20, false, THEME.accent);
        }
        break;
      }
      case 'hold':
        if (!tr.radialRing) {
          this.idleCursor(ctx, x, y, st, paused);
          break;
        }
        this.halo(ctx, x, y, 12);
        this.dot(ctx, x, y, 5, THEME.accent);
        this.ring(ctx, x, y, 11, THEME.accent, 2);
        // Dashed track + fill: the menu opens when the ring closes (§12.4.1).
        ctx.globalAlpha = 0.5;
        ctx.setLineDash([3, 4]);
        this.ring(ctx, x, y, 22, THEME.accent, 2);
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(x, y, 22, -Math.PI / 2, -Math.PI / 2 + Math.max(0, tr.radialHold) * TAU);
        this.stroke(ctx, THEME.accent, 3);
        ctx.lineCap = 'butt';
        break;
      case 'radial': {
        const r = this.radial;
        if (r?.isOpen && r.phase === 'marking' && !snapped) {
          // Rubber band from the menu origin to the cursor, starting at the centre disc's edge so
          // it never strikes through the centre label. On a chip (snapped) the lit wedge and the
          // chip's own arming border say it all — nothing is drawn over the chip (§12.8).
          const dx = x - r.originX;
          const dy = y - r.originY;
          const len = Math.hypot(dx, dy);
          if (len > 40) {
            ctx.globalAlpha = 0.6;
            ctx.beginPath();
            ctx.moveTo(r.originX + (dx * 38) / len, r.originY + (dy * 38) / len);
            ctx.lineTo(x, y);
            this.stroke(ctx, THEME.accent, 2);
            ctx.globalAlpha = 1;
            this.grow(Math.min(r.originX, x) - 4, Math.min(r.originY, y) - 4, Math.max(r.originX, x) + 4, Math.max(r.originY, y) + 4);
          }
        }
        this.dot(ctx, x, y, 4, THEME.accent);
        break;
      }
      case 'scrub':
        this.halo(ctx, x, y, 12);
        this.dot(ctx, x, y, 4, THEME.accent);
        this.ring(ctx, x, y, 11, THEME.accent, 2);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        if (this.radial?.scrubId === 'rotate') {
          // Curved arrow (clockwise, top-right quadrant) for the rotate scrub.
          ctx.arc(x, y, 17, -Math.PI * 0.85, -Math.PI * 0.15);
          const ex = x + 17 * Math.cos(-Math.PI * 0.15);
          const ey = y + 17 * Math.sin(-Math.PI * 0.15);
          ctx.moveTo(ex - 5, ey - 3);
          ctx.lineTo(ex, ey);
          ctx.lineTo(ex - 1, ey - 6);
        } else {
          ctx.moveTo(x - 16, y - 5);
          ctx.lineTo(x - 21, y);
          ctx.lineTo(x - 16, y + 5);
          ctx.moveTo(x + 16, y - 5);
          ctx.lineTo(x + 21, y);
          ctx.lineTo(x + 16, y + 5);
        }
        this.stroke(ctx, THEME.accent, 2.5);
        ctx.lineCap = 'butt';
        ctx.lineJoin = 'miter';
        break;
      case 'marquee':
        this.halo(ctx, x, y, 12);
        this.dot(ctx, x, y, 4, THEME.accent);
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.rect(x - 11, y - 11, 22, 22);
        this.stroke(ctx, THEME.accent, 1.5);
        ctx.setLineDash([]);
        break;
      case 'crop':
        // Crop bracket: two opposite L corners around the dot.
        this.halo(ctx, x, y, 12);
        this.dot(ctx, x, y, 4, THEME.accent);
        ctx.beginPath();
        ctx.moveTo(x - 12, y - 4);
        ctx.lineTo(x - 12, y - 12);
        ctx.lineTo(x - 4, y - 12);
        ctx.moveTo(x + 12, y + 4);
        ctx.lineTo(x + 12, y + 12);
        ctx.lineTo(x + 4, y + 12);
        this.stroke(ctx, THEME.accent, 2);
        break;
      case 'zoom':
        this.halo(ctx, x, y, 12);
        this.ring(ctx, x, y, 11, THEME.accent, 2);
        ctx.beginPath();
        ctx.moveTo(x - 4, y - 16);
        ctx.lineTo(x, y - 20);
        ctx.lineTo(x + 4, y - 16);
        ctx.moveTo(x - 4, y + 16);
        ctx.lineTo(x, y + 20);
        ctx.lineTo(x + 4, y + 16);
        this.stroke(ctx, THEME.accent, 2);
        break;
      case 'lost':
        ctx.setLineDash([4, 4]);
        this.ring(ctx, x, y, 14, THEME.cursor, 2);
        ctx.setLineDash([]);
        break;
      default:
        this.idleCursor(ctx, x, y, st, paused);
        break;
    }
    ctx.globalAlpha = 1;
    // Release pending (fingers apart, not yet confirmed): half ring.
    if (tr.index.pending) {
      ctx.beginPath();
      ctx.arc(x, y, 14, -Math.PI / 2, Math.PI / 2);
      this.stroke(ctx, THEME.accent, 2);
    }
    // Hold-to-confirm ring for pose actions.
    if (tr.posePending && !tr.poseFired && tr.poseProgress > 0) this.progress(ctx, x, y, 22, tr.poseProgress, 3);
    // Dwell-to-click progress (§12.9.2): around the marker on the control's edge.
    if (tr.dwell > 0) this.progress(ctx, x, y, snapped ? 9 : 18, tr.dwell, 3);
    if (tr.hint) this.drawHint(ctx, tr, tr.hint, x, y);
    const since = now - tr.poseFiredAtWall;
    if (since >= 0 && since < FLASH_MS) {
      const u = since / FLASH_MS;
      ctx.globalAlpha = (1 - u) * 0.9;
      // Reduced motion: the confirm flash fades in place instead of expanding.
      this.ring(ctx, x, y, this.editor.motion.reducedMotion ? 26 : 22 + u * 18, THEME.accent, 2);
      this.flashUntil = Math.max(this.flashUntil, tr.poseFiredAtWall + FLASH_MS);
    }
    ctx.globalAlpha = 1;
  }

  /**
   * Hint text on a dark pill (§12.8). Next to a target it sits outside the target's rect, so it
   * never covers the target's label: beside a chrome control (right, else left — its tooltip opens
   * above or below it, so the two never overlap); above a dock target or radial chip in the lower
   * half of the viewport, below it in the upper half. Elsewhere under the cursor (above it near the
   * bottom edge).
   */
  private drawHint(ctx: CanvasRenderingContext2D, tr: HandTrack, text: string, x: number, y: number): void {
    ctx.font = HINT_FONT;
    let tw = this.textW.get(text);
    if (tw === undefined) {
      tw = ctx.measureText(text).width;
      this.textW.set(text, tw);
    }
    const w = Math.ceil(tw) + HINT_PAD_X * 2;
    let left: number;
    let top: number;
    const st = tr.cursorState;
    if (tr.snapOn && (st === 'target' || st === 'pressed')) {
      left = tr.snapR + SNAP_PAD + HINT_GAP;
      if (left + w > this.cssW - 4) left = tr.snapL - SNAP_PAD - HINT_GAP - w;
      top = (tr.snapT + tr.snapB) / 2 - HINT_H / 2;
    } else {
      let cx = x;
      if (tr.snapOn) {
        cx = (tr.snapL + tr.snapR) / 2;
        top = (tr.snapT + tr.snapB) / 2 > this.cssH / 2 ? tr.snapT - SNAP_PAD - HINT_GAP - HINT_H : tr.snapB + SNAP_PAD + HINT_GAP;
      } else {
        top = y + 24;
        if (top + HINT_H > this.cssH - 4) top = y - 24 - HINT_H;
      }
      left = cx - w / 2;
    }
    left = Math.max(4, Math.min(this.cssW - 4 - w, left));
    top = Math.max(4, Math.min(this.cssH - 4 - HINT_H, top));
    ctx.globalAlpha = 1;
    ctx.beginPath();
    ctx.roundRect(left, top, w, HINT_H, HINT_H / 2);
    ctx.fillStyle = 'rgba(12, 14, 19, 0.9)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(240, 244, 252, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = THEME.cursor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, left + w / 2, top + HINT_H / 2 + 0.5);
    this.grow(left - 2, top - 2, left + w + 2, top + HINT_H + 2);
  }

  /** idle / item / pose hold / paused cursor. */
  private idleCursor(ctx: CanvasRenderingContext2D, x: number, y: number, st: string, paused: boolean): void {
    const color = paused ? THEME.cursorDim : THEME.cursor;
    this.halo(ctx, x, y, 17);
    this.ring(ctx, x, y, 14, color, 2);
    this.dot(ctx, x, y, 2, color);
    if (st === 'item') this.ticks(ctx, x, y, 17, 21, true, color);
  }
}
