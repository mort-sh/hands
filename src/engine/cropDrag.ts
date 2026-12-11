import { cloneItem, cropPatch, type ItemData, visibleSource } from './board';
import type { Editor } from './editor';
import { CROP_HANDLE_UV, cropHandles } from './handles';
import { boxContains } from './math';

/**
 * One crop drag on the item in crop mode (§10.6, §12.9.4): a handle moves its edges, a press inside
 * the item slides the crop window. Shared by the pointer and the hand; one undo step "Crop" each.
 * Screen points are converted to source pixels of the item as it was when the drag started.
 */
export class CropDrag {
  private start: ItemData | null = null;
  private handle = -1;
  private readonly pts = new Float64Array(16);
  private readonly r0 = { x: 0, y: 0, width: 0, height: 0 };
  private s0x = 0;
  private s0y = 0;
  private readonly src = { x: 0, y: 0 };

  constructor(private readonly editor: Editor) {}

  get active(): boolean {
    return this.start !== null;
  }

  /** Nearest crop handle of the cropped item within `radius` screen px of (x, y), else −1. */
  handleAt(x: number, y: number, radius: number): number {
    const id = this.editor.cropId;
    if (!id || !cropHandles(this.editor, id, this.pts)) return -1;
    let best = -1;
    let bestD = radius;
    for (let i = 0; i < 8; i++) {
      const d = Math.hypot(x - this.pts[i * 2]!, y - this.pts[i * 2 + 1]!);
      if (d <= bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  /** (x, y) lies on the cropped item. */
  inside(x: number, y: number): boolean {
    const ed = this.editor;
    const it = ed.cropId ? ed.board.get(ed.cropId) : undefined;
    const z = ed.camera.zoom;
    return !!it && boxContains(it, x / z + ed.camera.x, y / z + ed.camera.y);
  }

  /**
   * Starts a drag at (x, y): on a handle within `radius`, else inside the item (slides the window).
   * Returns false (nothing started) when the press is on neither.
   */
  begin(x: number, y: number, radius: number): boolean {
    const ed = this.editor;
    const id = ed.cropId;
    const it = id ? ed.board.get(id) : undefined;
    if (!id || !it) return false;
    const h = this.handleAt(x, y, radius);
    if (h < 0 && !this.inside(x, y)) return false;
    this.handle = h;
    this.start = cloneItem(it);
    const v = visibleSource(it);
    this.r0.x = v.x;
    this.r0.y = v.y;
    this.r0.width = v.width;
    this.r0.height = v.height;
    this.toSource(this.start, x, y);
    this.s0x = this.src.x;
    this.s0y = this.src.y;
    ed.beginTransaction('Crop');
    ed.touchItem(id);
    return true;
  }

  move(x: number, y: number): void {
    const ed = this.editor;
    const start = this.start;
    const it = ed.cropId ? ed.board.get(ed.cropId) : undefined;
    if (!start || !it) return;
    this.toSource(start, x, y);
    // Whole source pixels: crops stay exact (no float drift from the hand / pointer mapping).
    const dx = Math.round(this.src.x - this.s0x);
    const dy = Math.round(this.src.y - this.s0y);
    const r0 = this.r0;
    const v = visibleSource(start);
    const min = 16;
    let x0 = r0.x;
    let y0 = r0.y;
    let x1 = r0.x + r0.width;
    let y1 = r0.y + r0.height;
    if (this.handle < 0) {
      x0 = Math.min(Math.max(0, r0.x + dx), v.srcWidth - r0.width);
      y0 = Math.min(Math.max(0, r0.y + dy), v.srcHeight - r0.height);
      x1 = x0 + r0.width;
      y1 = y0 + r0.height;
    } else {
      const [u, w] = CROP_HANDLE_UV[this.handle]!;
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

  /** Ends the drag: commits its step (one "Crop"), or with `cancel` restores the start. */
  end(cancel = false): void {
    if (!this.start) return;
    this.start = null;
    if (cancel) this.editor.cancelTransaction();
    else this.editor.commitTransaction();
  }

  /** Screen point → source-pixel coords of the drag-start snapshot. */
  private toSource(it: ItemData, sx: number, sy: number): void {
    const ed = this.editor;
    const wx = sx / ed.camera.zoom + ed.camera.x - it.x;
    const wy = sy / ed.camera.zoom + ed.camera.y - it.y;
    const c = Math.cos(-it.rotation);
    const s = Math.sin(-it.rotation);
    const lx = ((wx * c - wy * s) / it.scale) * (it.flipX ? -1 : 1);
    const ly = ((wx * s + wy * c) / it.scale) * (it.flipY ? -1 : 1);
    const v = visibleSource(it);
    this.src.x = lx + v.x + v.width / 2;
    this.src.y = ly + v.y + v.height / 2;
  }
}
