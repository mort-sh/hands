import type { HandTrack } from '../tracking/pipeline';
import type { Item } from './board';
import { visibleSource } from './board';
import type { Editor } from './editor';
import { createSelectionFrame, cropHandles, selectionFrame } from './handles';
import type { ImageStore } from './imageStore';
import { boxAabb, type Rect } from './math';
import type { PerfStats } from './perf';

export const THEME = {
  bg: '#0d0f13',
  dot: 'rgba(205, 214, 235, 0.075)',
  accent: '#8db4ff',
  accentSoft: 'rgba(141, 180, 255, 0.16)',
  /** Snap guides (alignment and equal spacing); same value as `--guide` in index.css. */
  guide: '#ff4fc3',
  /** Dark halo under the guides so they stay visible over light images. */
  guideHalo: 'rgba(8, 10, 14, 0.6)',
  hover: 'rgba(226, 232, 245, 0.55)',
  placeholder: 'rgba(226, 232, 245, 0.05)',
  error: 'rgba(255, 128, 112, 0.5)',
  handleFill: '#0d0f13',
  cursor: 'rgba(240, 244, 252, 0.92)',
  cursorDim: 'rgba(240, 244, 252, 0.35)',
};

export interface OverlaySource {
  /** Screen-space marquee being dragged, or null. */
  marquee: Rect | null;
  /** Item under the mouse pointer. */
  pointerHoverId: string | null;
  /** Hand tracks to draw cursors for. */
  hands: readonly HandTrack[];
  /** Gesture input paused (cursors drawn muted). */
  paused: boolean;
  /** Bumped when hands / overlay change. */
  version: number;
}

export interface View {
  x: number;
  y: number;
  zoom: number;
  /** CSS px. */
  width: number;
  height: number;
}

const tmpRect: Rect = { x: 0, y: 0, width: 0, height: 0 };
/** How far alignment guides are drawn past the aligned items, CSS px (drawing only). */
const GUIDE_EXTEND_PX = 14;
const FLASH_MS = 380;

/**
 * Draws items (z-ordered) for a view. Shared by the live renderer and PNG export. Picks a mip level
 * per item from its on-screen size, honours crop / flip / opacity / grayscale, culls off-view items.
 */
export function drawItems(
  ctx: CanvasRenderingContext2D,
  items: readonly Item[],
  images: ImageStore,
  view: View,
  dpr: number,
  now: number,
  supportsFilter: boolean,
  cropGhostId: string | null = null,
): void {
  const wx0 = view.x;
  const wy0 = view.y;
  const wx1 = view.x + view.width / view.zoom;
  const wy1 = view.y + view.height / view.zoom;
  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    const bb = boxAabb(it, tmpRect);
    if (it.id !== cropGhostId && (bb.x > wx1 || bb.y > wy1 || bb.x + bb.width < wx0 || bb.y + bb.height < wy0)) continue;
    const s = view.zoom * it.scale * dpr;
    const c = Math.cos(it.rotation);
    const sn = Math.sin(it.rotation);
    const fx = it.flipX ? -1 : 1;
    const fy = it.flipY ? -1 : 1;
    ctx.setTransform(c * s * fx, sn * s * fx, -sn * s * fy, c * s * fy, (it.x - view.x) * view.zoom * dpr, (it.y - view.y) * view.zoom * dpr);
    const w = it.width;
    const h = it.height;
    const entry = images.get(it.src);
    if (entry && entry.status === 'ready') {
      const crop = it.crop;
      const srcW = crop ? crop.srcWidth : w;
      const bmp = images.pickLevel(entry, srcW * s, now);
      if (!bmp) continue;
      const kx = bmp.width / srcW;
      const ky = bmp.height / (crop ? crop.srcHeight : h);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = srcW * s < bmp.width ? 'high' : 'medium';
      if (it.grayscale && supportsFilter) ctx.filter = 'grayscale(1)';
      if (it.id === cropGhostId) {
        // Whole source dimmed behind the crop window, positioned relative to the visible centre.
        const v = visibleSource(it);
        ctx.globalAlpha = 0.28 * it.opacity;
        ctx.drawImage(bmp, -(v.x + v.width / 2), -(v.y + v.height / 2), v.srcWidth, v.srcHeight);
      }
      ctx.globalAlpha = it.opacity;
      if (crop) ctx.drawImage(bmp, crop.x * kx, crop.y * ky, crop.width * kx, crop.height * ky, -w / 2, -h / 2, w, h);
      else ctx.drawImage(bmp, -w / 2, -h / 2, w, h);
      if (it.grayscale && supportsFilter) ctx.filter = 'none';
      ctx.globalAlpha = 1;
    } else {
      if (!entry || entry.status === 'loading') void images.ensure(it.src);
      const broken = entry?.status === 'error';
      ctx.globalAlpha = 1;
      ctx.fillStyle = broken ? 'rgba(255, 128, 112, 0.10)' : THEME.placeholder;
      ctx.fillRect(-w / 2, -h / 2, w, h);
      if (broken) {
        // Broken-image mark: a diagonal cross, so a missing file is obvious but calm.
        ctx.strokeStyle = THEME.error;
        ctx.lineWidth = 2 / s;
        ctx.beginPath();
        ctx.moveTo(-w / 2, -h / 2);
        ctx.lineTo(w / 2, h / 2);
        ctx.moveTo(w / 2, -h / 2);
        ctx.lineTo(-w / 2, h / 2);
        ctx.stroke();
      }
    }
  }
}

/**
 * Canvas2D renderer driven by its own rAF loop. Draws only when something changed (versions
 * compared per frame), never allocates in the draw path, and picks a mip level per item.
 */
export class Renderer {
  private ctx: CanvasRenderingContext2D | null;
  private dpr = 1;
  private raf = 0;
  private lastBoardV = -1;
  private lastCamV = -1;
  private lastOverlayV = -1;
  private lastEdOverlayV = -1;
  private lastImagesV = -1;
  imagesVersion = 0;
  private frames = 0;
  private fpsT0 = 0;
  /** Frames actually drawn per second (rolling 1 s). */
  renderFps = 0;
  /** requestAnimationFrame callbacks per second (display refresh while visible). */
  rafFps = 0;
  private rafFrames = 0;
  /** Called after each drawn frame with the frame time. */
  onFrame: ((now: number) => void) | null = null;
  /** Runs at the start of every display frame, before the dirty check (hand upsampling). */
  beforeFrame: (() => void) | null = null;
  private readonly frame = createSelectionFrame();
  private readonly cropPts = new Float64Array(16);
  private readonly supportsFilter: boolean;
  private contextLost = false;
  private running = false;
  private flashUntil = 0;
  private readonly view: View = { x: 0, y: 0, zoom: 1, width: 1, height: 1 };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly editor: Editor,
    private readonly images: ImageStore,
    private readonly overlay: OverlaySource,
    private readonly perf: PerfStats,
  ) {
    this.ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    this.supportsFilter = !!this.ctx && 'filter' in this.ctx;
    canvas.addEventListener('contextlost', this.onLost);
    canvas.addEventListener('contextrestored', this.onRestored);
  }

  private onLost = () => {
    this.contextLost = true;
  };

  private onRestored = () => {
    this.contextLost = false;
    this.invalidate();
  };

  /** Forces a redraw next frame. */
  invalidate(): void {
    this.lastBoardV = -1;
  }

  get canvasElement(): HTMLCanvasElement {
    return this.canvas;
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    this.dpr = dpr;
    const w = Math.max(1, Math.round(cssW * dpr));
    const h = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.editor.setViewport(cssW, cssH);
    this.invalidate();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.fpsT0 = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      this.tick(now);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  /** One frame: advance camera motion, draw if dirty. Returns true if drawn. */
  tick(now: number): boolean {
    this.beforeFrame?.();
    const ed = this.editor;
    ed.motion.tick(now);
    this.rafFrames++;
    if (now - this.fpsT0 >= 1000) {
      this.renderFps = (this.frames * 1000) / (now - this.fpsT0);
      this.rafFps = (this.rafFrames * 1000) / (now - this.fpsT0);
      this.frames = 0;
      this.rafFrames = 0;
      this.fpsT0 = now;
    }
    if (
      this.lastBoardV === ed.board.version &&
      this.lastCamV === ed.camera.version &&
      this.lastOverlayV === this.overlay.version &&
      this.lastEdOverlayV === ed.overlayVersion &&
      this.lastImagesV === this.imagesVersion &&
      now > this.flashUntil
    )
      return false;
    this.lastBoardV = ed.board.version;
    this.lastCamV = ed.camera.version;
    this.lastOverlayV = this.overlay.version;
    this.lastEdOverlayV = ed.overlayVersion;
    this.lastImagesV = this.imagesVersion;
    const t0 = performance.now();
    this.draw(now);
    const t1 = performance.now();
    this.images.enforceBudget(t1);
    this.frames++;
    this.perf.drawn(t1, t1 - t0);
    this.onFrame?.(now);
    return true;
  }

  private draw(now: number): void {
    const ctx = this.ctx;
    if (!ctx || this.contextLost) return;
    const ed = this.editor;
    const cam = ed.camera;
    const dpr = this.dpr;
    const v = this.view;
    v.x = cam.x;
    v.y = cam.y;
    v.zoom = cam.zoom;
    v.width = ed.viewport.width;
    v.height = ed.viewport.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = THEME.bg;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.drawGrid(ctx, v.width, v.height);
    drawItems(ctx, ed.board.order(), this.images, v, dpr, now, this.supportsFilter, ed.cropId);

    // ── overlays (screen space, CSS px) ────────────────────────────────
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (ed.cropId) this.drawCrop(ctx, ed.cropId);
    else {
      this.drawHover(ctx);
      this.drawSelection(ctx);
    }
    this.drawGuides(ctx);
    const m = this.overlay.marquee;
    if (m) {
      ctx.fillStyle = THEME.accentSoft;
      ctx.fillRect(m.x, m.y, m.width, m.height);
      ctx.strokeStyle = THEME.accent;
      ctx.lineWidth = 1;
      ctx.strokeRect(m.x + 0.5, m.y + 0.5, m.width, m.height);
    }
    this.drawHands(ctx, now);
  }

  /**
   * Smart guides, drawn above the selection outline and handles in their own colour: alignment
   * lines (one CSS px) extended GUIDE_EXTEND_PX past the aligned items with short end caps,
   * equal-spacing segments (two CSS px) with longer end ticks. Device-pixel aligned, each over a
   * dark halo so they read on light and dark images alike. Allocation free.
   */
  private drawGuides(ctx: CanvasRenderingContext2D): void {
    if (!this.editor.snapGuides.count) return;
    const dpr = this.dpr;
    const w = Math.max(1, Math.round(dpr));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.lineCap = 'butt';
    for (let spacing = 0; spacing < 2; spacing++) {
      const lw = spacing ? 2 * w : w;
      ctx.strokeStyle = THEME.guideHalo;
      ctx.lineWidth = lw + 2 * w;
      if (!this.guidePath(ctx, lw, spacing === 1)) continue;
      ctx.stroke();
      ctx.strokeStyle = THEME.guide;
      ctx.lineWidth = lw;
      this.guidePath(ctx, lw, spacing === 1);
      ctx.stroke();
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /**
   * Builds the path of the alignment (or spacing) guides in device px for a stroke `w` device px
   * wide. Returns false when there is none of that kind.
   */
  private guidePath(ctx: CanvasRenderingContext2D, w: number, spacing: boolean): boolean {
    const g = this.editor.snapGuides;
    const cam = this.editor.camera;
    const k = cam.zoom * this.dpr;
    const d = this.dpr;
    // Odd widths sit on pixel centres, even widths on pixel edges: crisp either way.
    const off = w % 2 === 1 ? 0.5 : 0;
    const ext = GUIDE_EXTEND_PX * d;
    let any = false;
    ctx.beginPath();
    for (let i = 0; i < g.count; i++) {
      const s = g.list[i]!;
      if ((s.kind === 'spacing') !== spacing) continue;
      any = true;
      const ax = s.axis === 'x';
      // Coordinate of the line across its length (p) and the span along it (a..b), device px.
      let p: number;
      let a: number;
      let b: number;
      let cap: number;
      if (!spacing) {
        p = Math.round((s.pos - (ax ? cam.x : cam.y)) * k) + off;
        a = Math.round((s.from - (ax ? cam.y : cam.x)) * k - ext);
        b = Math.round((s.to - (ax ? cam.y : cam.x)) * k + ext);
        cap = 3 * d;
      } else {
        p = Math.round((s.pos - (ax ? cam.y : cam.x)) * k) + off;
        a = Math.round((s.from - (ax ? cam.x : cam.y)) * k);
        b = Math.round((s.to - (ax ? cam.x : cam.y)) * k);
        cap = 6 * d;
      }
      // Align guides on x are vertical lines; spacing gaps along x are horizontal segments.
      const vertical = spacing !== ax;
      const ea = a + off;
      const eb = b - off;
      if (vertical) {
        ctx.moveTo(p, a);
        ctx.lineTo(p, b);
        ctx.moveTo(p - cap, ea);
        ctx.lineTo(p + cap, ea);
        ctx.moveTo(p - cap, eb);
        ctx.lineTo(p + cap, eb);
      } else {
        ctx.moveTo(a, p);
        ctx.lineTo(b, p);
        ctx.moveTo(ea, p - cap);
        ctx.lineTo(ea, p + cap);
        ctx.moveTo(eb, p - cap);
        ctx.lineTo(eb, p + cap);
      }
    }
    return any;
  }

  private drawGrid(ctx: CanvasRenderingContext2D, vw: number, vh: number): void {
    const cam = this.editor.camera;
    let step = 32 * cam.zoom;
    while (step < 14) step *= 4;
    while (step > 96) step /= 2;
    const dpr = this.dpr;
    const ox = -((cam.x * cam.zoom) % step);
    const oy = -((cam.y * cam.zoom) % step);
    ctx.fillStyle = THEME.dot;
    const r = Math.max(1, dpr);
    for (let y = oy; y < vh; y += step) {
      for (let x = ox; x < vw; x += step) {
        ctx.fillRect(Math.round(x * dpr), Math.round(y * dpr), r, r);
      }
    }
  }

  private outlineItem(ctx: CanvasRenderingContext2D, id: string): boolean {
    const ed = this.editor;
    const it = ed.board.get(id);
    if (!it) return false;
    const cam = ed.camera;
    const hw = (it.width * it.scale * cam.zoom) / 2;
    const hh = (it.height * it.scale * cam.zoom) / 2;
    const c = Math.cos(it.rotation);
    const s = Math.sin(it.rotation);
    const cx = (it.x - cam.x) * cam.zoom;
    const cy = (it.y - cam.y) * cam.zoom;
    ctx.beginPath();
    ctx.moveTo(cx - hw * c + hh * s, cy - hw * s - hh * c);
    ctx.lineTo(cx + hw * c + hh * s, cy + hw * s - hh * c);
    ctx.lineTo(cx + hw * c - hh * s, cy + hw * s + hh * c);
    ctx.lineTo(cx - hw * c - hh * s, cy - hw * s + hh * c);
    ctx.closePath();
    return true;
  }

  private drawHover(ctx: CanvasRenderingContext2D): void {
    const ed = this.editor;
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = THEME.hover;
    const pid = this.overlay.pointerHoverId;
    if (pid && !ed.board.isSelected(pid) && this.outlineItem(ctx, pid)) ctx.stroke();
    for (const tr of this.overlay.hands) {
      if (!tr.active || !tr.hoverItemId || ed.board.isSelected(tr.hoverItemId)) continue;
      if (this.outlineItem(ctx, tr.hoverItemId)) ctx.stroke();
    }
  }

  private drawSelection(ctx: CanvasRenderingContext2D): void {
    const ed = this.editor;
    const sel = ed.board.selection;
    if (!sel.length) return;
    ctx.strokeStyle = THEME.accent;
    ctx.lineWidth = 1.5;
    for (let i = 0; i < sel.length; i++) if (this.outlineItem(ctx, sel[i]!)) ctx.stroke();
    const f = selectionFrame(ed, this.frame);
    if (!f) return;
    const c = f.corners;
    if (f.kind === 'group') {
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(c[0]!, c[1]!);
      for (let i = 1; i < 4; i++) ctx.lineTo(c[i * 2]!, c[i * 2 + 1]!);
      ctx.closePath();
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (!f.editable || ed.gestureActive) return;
    const tmx = (c[0]! + c[2]!) / 2;
    const tmy = (c[1]! + c[3]!) / 2;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(tmx, tmy);
    ctx.lineTo(f.rx, f.ry);
    ctx.stroke();
    ctx.fillStyle = THEME.handleFill;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(f.rx, f.ry, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    for (let i = 0; i < 4; i++) {
      const x = c[i * 2]!;
      const y = c[i * 2 + 1]!;
      ctx.fillRect(x - 4.5, y - 4.5, 9, 9);
      ctx.strokeRect(x - 4.5, y - 4.5, 9, 9);
    }
  }

  private drawCrop(ctx: CanvasRenderingContext2D, id: string): void {
    if (!this.outlineItem(ctx, id)) return;
    ctx.strokeStyle = THEME.accent;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    const p = this.cropPts;
    if (!cropHandles(this.editor, id, p)) return;
    ctx.fillStyle = THEME.accent;
    for (let i = 0; i < 8; i++) {
      const corner = i % 2 === 0;
      const r = corner ? 5 : 4;
      ctx.fillRect(p[i * 2]! - r, p[i * 2 + 1]! - r, r * 2, r * 2);
    }
  }

  private drawHands(ctx: CanvasRenderingContext2D, now: number): void {
    const hands = this.overlay.hands;
    const ed = this.editor;
    const paused = this.overlay.paused;
    const mode = ed.gestureMode;
    if (mode === 'twoHandCanvas' || mode === 'twoHandItems') {
      let ax = Number.NaN;
      let ay = Number.NaN;
      for (const tr of hands) {
        if (!tr.active || !tr.index.engaged) continue;
        if (Number.isNaN(ax)) {
          ax = tr.x;
          ay = tr.y;
        } else {
          ctx.strokeStyle = THEME.accent;
          ctx.globalAlpha = 0.45;
          ctx.lineWidth = 1.5;
          ctx.setLineDash([2, 6]);
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(tr.x, tr.y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        }
      }
    }
    for (const tr of hands) {
      if (!tr.active) continue;
      // Freshest sample: tr.x/tr.y are written by the frame that arrived most recently.
      const x = tr.x;
      const y = tr.y;
      const pinch = tr.index.engaged && !tr.index.pending;
      const zoom = tr.middle.engaged && !tr.middle.pending;
      const grabbing = mode === 'pan' && tr.shape === 'fist' && tr.poseFired;
      const faded = !tr.present || paused;
      ctx.globalAlpha = faded ? 0.45 : 1;
      ctx.fillStyle = 'rgba(8, 10, 14, 0.35)';
      ctx.beginPath();
      ctx.arc(x, y, pinch ? 12 : 17, 0, Math.PI * 2);
      ctx.fill();
      if ((pinch || grabbing) && !paused) {
        ctx.fillStyle = THEME.accent;
        ctx.beginPath();
        ctx.arc(x, y, grabbing ? 9 : 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = THEME.accent;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, grabbing ? 14 : 11, 0, Math.PI * 2);
        ctx.stroke();
      } else if (zoom && !paused) {
        ctx.strokeStyle = THEME.accent;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 11, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x - 4, y - 16);
        ctx.lineTo(x, y - 20);
        ctx.lineTo(x + 4, y - 16);
        ctx.moveTo(x - 4, y + 16);
        ctx.lineTo(x, y + 20);
        ctx.lineTo(x + 4, y + 16);
        ctx.stroke();
      } else {
        ctx.strokeStyle = paused ? THEME.cursorDim : THEME.cursor;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(x, y, 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = paused ? THEME.cursorDim : THEME.cursor;
        ctx.beginPath();
        ctx.arc(x, y, 2, 0, Math.PI * 2);
        ctx.fill();
        if (tr.index.pending) {
          ctx.strokeStyle = THEME.accent;
          ctx.beginPath();
          ctx.arc(x, y, 14, -Math.PI / 2, Math.PI / 2);
          ctx.stroke();
        }
      }
      // Hold-to-confirm ring for pose actions.
      if (tr.posePending && !tr.poseFired && tr.poseProgress > 0) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = 'rgba(141, 180, 255, 0.25)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(x, y, 22, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = THEME.accent;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(x, y, 22, -Math.PI / 2, -Math.PI / 2 + tr.poseProgress * Math.PI * 2);
        ctx.stroke();
        ctx.lineCap = 'butt';
      }
      const since = now - tr.poseFiredAtWall;
      if (since >= 0 && since < FLASH_MS) {
        const u = since / FLASH_MS;
        ctx.globalAlpha = (1 - u) * 0.9;
        ctx.strokeStyle = THEME.accent;
        ctx.lineWidth = 2;
        ctx.beginPath();
        // Reduced motion: the confirm flash fades in place instead of expanding.
        ctx.arc(x, y, this.editor.motion.reducedMotion ? 26 : 22 + u * 18, 0, Math.PI * 2);
        ctx.stroke();
        this.flashUntil = Math.max(this.flashUntil, tr.poseFiredAtWall + FLASH_MS);
      }
      ctx.globalAlpha = 1;
    }
  }

  dispose(): void {
    this.stop();
    this.canvas.removeEventListener('contextlost', this.onLost);
    this.canvas.removeEventListener('contextrestored', this.onRestored);
  }
}
