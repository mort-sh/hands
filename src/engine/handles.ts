import type { Editor } from './editor';
import { boxCorners, type Rect } from './math';

export type HandleId = 'nw' | 'ne' | 'se' | 'sw';
export const HANDLE_IDS: readonly HandleId[] = ['nw', 'ne', 'se', 'sw'];
export const ROTATE_OFFSET_PX = 28;
export const HANDLE_HIT_PX = 8;

export interface SelectionFrame {
  kind: 'single' | 'group';
  /** Screen-space corners nw, ne, se, sw as x0,y0,…,x3,y3. */
  corners: Float64Array;
  /** World-space corners (same order). */
  worldCorners: Float64Array;
  /** Screen-space centre. */
  cx: number;
  cy: number;
  /** World-space centre. */
  wx: number;
  wy: number;
  rotation: number;
  /** Rotate handle (screen). */
  rx: number;
  ry: number;
  /** Handles are interactive (false when every selected item is locked). */
  editable: boolean;
}

const tmpRect: Rect = { x: 0, y: 0, width: 0, height: 0 };

/** Computes the selection frame for the current selection, or null. Reuses `out`. */
export function selectionFrame(ed: Editor, out: SelectionFrame): SelectionFrame | null {
  const sel = ed.board.selection;
  if (!sel.length) return null;
  const cam = ed.camera;
  const wc = out.worldCorners;
  let editable = false;
  for (const id of sel) if (ed.board.get(id) && !ed.board.get(id)!.locked) editable = true;
  if (sel.length === 1) {
    const it = ed.board.get(sel[0]!);
    if (!it) return null;
    boxCorners(it, wc);
    out.kind = 'single';
    out.rotation = it.rotation;
    out.wx = it.x;
    out.wy = it.y;
  } else {
    if (!ed.board.bounds(tmpRect, sel)) return null;
    const r = tmpRect;
    wc[0] = r.x;
    wc[1] = r.y;
    wc[2] = r.x + r.width;
    wc[3] = r.y;
    wc[4] = r.x + r.width;
    wc[5] = r.y + r.height;
    wc[6] = r.x;
    wc[7] = r.y + r.height;
    out.kind = 'group';
    out.rotation = 0;
    out.wx = r.x + r.width / 2;
    out.wy = r.y + r.height / 2;
  }
  const c = out.corners;
  for (let i = 0; i < 4; i++) {
    c[i * 2] = (wc[i * 2]! - cam.x) * cam.zoom;
    c[i * 2 + 1] = (wc[i * 2 + 1]! - cam.y) * cam.zoom;
  }
  out.cx = (out.wx - cam.x) * cam.zoom;
  out.cy = (out.wy - cam.y) * cam.zoom;
  const tmx = (c[0]! + c[2]!) / 2;
  const tmy = (c[1]! + c[3]!) / 2;
  out.rx = tmx + Math.sin(out.rotation) * ROTATE_OFFSET_PX;
  out.ry = tmy - Math.cos(out.rotation) * ROTATE_OFFSET_PX;
  out.editable = editable;
  return out;
}

export function createSelectionFrame(): SelectionFrame {
  return {
    kind: 'single',
    corners: new Float64Array(8),
    worldCorners: new Float64Array(8),
    cx: 0,
    cy: 0,
    wx: 0,
    wy: 0,
    rotation: 0,
    rx: 0,
    ry: 0,
    editable: false,
  };
}

/** Which handle (if any) is under screen point (x, y). */
export function hitHandle(f: SelectionFrame, x: number, y: number): HandleId | 'rotate' | null {
  if (!f.editable) return null;
  if (Math.hypot(x - f.rx, y - f.ry) <= HANDLE_HIT_PX + 2) return 'rotate';
  for (let i = 0; i < 4; i++) {
    if (Math.hypot(x - f.corners[i * 2]!, y - f.corners[i * 2 + 1]!) <= HANDLE_HIT_PX) return HANDLE_IDS[i]!;
  }
  return null;
}

export type CropHandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export const CROP_HANDLE_IDS: readonly CropHandleId[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
/** Local unit offsets (±0.5 of width/height) of each crop handle, in CROP_HANDLE_IDS order. */
export const CROP_HANDLE_UV: readonly (readonly [number, number])[] = [
  [-0.5, -0.5],
  [0, -0.5],
  [0.5, -0.5],
  [0.5, 0],
  [0.5, 0.5],
  [0, 0.5],
  [-0.5, 0.5],
  [-0.5, 0],
];

/** Screen positions of the 8 crop handles of item `id` (x0,y0,…,x7,y7), or false. */
export function cropHandles(ed: Editor, id: string, out: Float64Array): boolean {
  const it = ed.board.get(id);
  if (!it) return false;
  const cam = ed.camera;
  const w = it.width * it.scale * cam.zoom;
  const h = it.height * it.scale * cam.zoom;
  const c = Math.cos(it.rotation);
  const s = Math.sin(it.rotation);
  const cx = (it.x - cam.x) * cam.zoom;
  const cy = (it.y - cam.y) * cam.zoom;
  for (let i = 0; i < 8; i++) {
    const lx = CROP_HANDLE_UV[i]![0] * w;
    const ly = CROP_HANDLE_UV[i]![1] * h;
    out[i * 2] = cx + lx * c - ly * s;
    out[i * 2 + 1] = cy + lx * s + ly * c;
  }
  return true;
}
