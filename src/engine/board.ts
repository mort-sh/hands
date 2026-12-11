import { boxAabb, boxContains, type Rect, unionRect } from './math';

/** Visible region of the source image, in source pixels. Absent = whole image. */
export interface Crop {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Natural size of the full source image. */
  srcWidth: number;
  srcHeight: number;
}

/** Persisted, plain-data shape of a board item. */
export interface ItemData {
  id: string;
  kind: 'image';
  /** Content key of the image blob (sha-256 hex or random id). */
  src: string;
  x: number; // world centre of the visible (cropped) region
  y: number;
  /** Unscaled size of the visible region in source px (= natural size when uncropped). */
  width: number;
  height: number;
  scale: number;
  rotation: number; // radians, clockwise
  z: number;
  flipX: boolean;
  flipY: boolean;
  locked: boolean;
  opacity: number;
  grayscale: boolean;
  name?: string;
  crop?: Crop;
}

export type Item = ItemData;

export const ITEM_KEYS = [
  'id',
  'kind',
  'src',
  'x',
  'y',
  'width',
  'height',
  'scale',
  'rotation',
  'z',
  'flipX',
  'flipY',
  'locked',
  'opacity',
  'grayscale',
  'name',
] as const satisfies readonly (keyof ItemData)[];

export function cloneItem(it: ItemData): ItemData {
  const out: ItemData = {
    id: it.id,
    kind: it.kind,
    src: it.src,
    x: it.x,
    y: it.y,
    width: it.width,
    height: it.height,
    scale: it.scale,
    rotation: it.rotation,
    z: it.z,
    flipX: it.flipX,
    flipY: it.flipY,
    locked: it.locked,
    opacity: it.opacity,
    grayscale: it.grayscale,
  };
  if (it.name !== undefined) out.name = it.name;
  if (it.crop) out.crop = { ...it.crop };
  return out;
}

function cropsEqual(a: Crop | undefined, b: Crop | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height &&
    a.srcWidth === b.srcWidth &&
    a.srcHeight === b.srcHeight
  );
}

export function itemsEqual(a: ItemData, b: ItemData): boolean {
  for (const k of ITEM_KEYS) if (a[k] !== b[k]) return false;
  return cropsEqual(a.crop, b.crop);
}

/** Source-pixel rect currently shown by an item. */
export function visibleSource(it: ItemData): Crop {
  return (
    it.crop ?? { x: 0, y: 0, width: it.width, height: it.height, srcWidth: it.width, srcHeight: it.height }
  );
}

/**
 * Returns the item fields for showing `next` (source px) instead of the current crop, keeping the
 * image content where it is on the board (centre moves with the crop through scale/flip/rotation).
 */
export function cropPatch(
  it: ItemData,
  next: { x: number; y: number; width: number; height: number },
): Pick<ItemData, 'x' | 'y' | 'width' | 'height' | 'crop'> {
  const cur = visibleSource(it);
  const sw = cur.srcWidth;
  const sh = cur.srcHeight;
  const w = Math.max(1, Math.min(next.width, sw));
  const h = Math.max(1, Math.min(next.height, sh));
  const x = Math.max(0, Math.min(next.x, sw - w));
  const y = Math.max(0, Math.min(next.y, sh - h));
  const dx = (x + w / 2 - (cur.x + cur.width / 2)) * (it.flipX ? -1 : 1) * it.scale;
  const dy = (y + h / 2 - (cur.y + cur.height / 2)) * (it.flipY ? -1 : 1) * it.scale;
  const c = Math.cos(it.rotation);
  const s = Math.sin(it.rotation);
  const full = x === 0 && y === 0 && w === sw && h === sh;
  return {
    x: it.x + dx * c - dy * s,
    y: it.y + dx * s + dy * c,
    width: w,
    height: h,
    crop: full ? undefined : { x, y, width: w, height: h, srcWidth: sw, srcHeight: sh },
  };
}

let idCounter = 0;
export function newId(prefix = 'it'): string {
  idCounter = (idCounter + 1) % 1e6;
  const rnd =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${rnd}`;
}

/**
 * Item container with cached z-order and selection. Mutations go through Editor so they are
 * recorded in history; Board itself only keeps the data consistent and bumps `version`.
 */
export class Board {
  readonly items = new Map<string, Item>();
  /** Selected ids in selection order. */
  readonly selection: string[] = [];
  private selected = new Set<string>();
  private ordered: Item[] = [];
  private orderDirty = false;
  /** Bumped on any visual change (positions, order, selection). */
  version = 0;
  /** Bumped when the set of items, their order or the selection changes (coarse UI state). */
  structureVersion = 0;
  /** Bumped when the selection changes. */
  selectionVersion = 0;

  get size(): number {
    return this.items.size;
  }

  /** Items sorted by z ascending. The returned array is reused; do not keep it. */
  order(): readonly Item[] {
    if (this.orderDirty) {
      this.ordered.length = 0;
      for (const it of this.items.values()) this.ordered.push(it);
      this.ordered.sort((a, b) => a.z - b.z);
      this.orderDirty = false;
    }
    return this.ordered;
  }

  get(id: string): Item | undefined {
    return this.items.get(id);
  }

  touch(): void {
    this.version++;
  }

  markOrderDirty(): void {
    this.orderDirty = true;
    this.version++;
    this.structureVersion++;
  }

  /** Inserts or replaces an item from data (copied). */
  put(data: ItemData): Item {
    const existing = this.items.get(data.id);
    if (existing) {
      Object.assign(existing, cloneItem(data));
      if (data.name === undefined) delete existing.name;
      if (data.crop === undefined) delete existing.crop;
      this.markOrderDirty();
      return existing;
    }
    const it = cloneItem(data);
    this.items.set(it.id, it);
    this.markOrderDirty();
    return it;
  }

  remove(id: string): boolean {
    if (!this.items.delete(id)) return false;
    if (this.selected.delete(id)) {
      const i = this.selection.indexOf(id);
      if (i >= 0) this.selection.splice(i, 1);
    }
    this.markOrderDirty();
    return true;
  }

  clearAll(): void {
    this.items.clear();
    this.selected.clear();
    this.selection.length = 0;
    this.markOrderDirty();
  }

  /** Re-assigns contiguous z values 0..n-1 preserving current order. */
  normalizeZ(): void {
    const ord = this.order();
    for (let i = 0; i < ord.length; i++) ord[i]!.z = i;
    this.version++;
  }

  maxZ(): number {
    const ord = this.order();
    return ord.length ? ord[ord.length - 1]!.z : -1;
  }

  // ── selection ────────────────────────────────────────────────────────────

  isSelected(id: string): boolean {
    return this.selected.has(id);
  }

  setSelection(ids: Iterable<string>): void {
    const next: string[] = [];
    for (const id of ids) if (this.items.has(id) && !next.includes(id)) next.push(id);
    if (next.length === this.selection.length && next.every((id, i) => this.selection[i] === id)) return;
    this.selection.length = 0;
    this.selected.clear();
    for (const id of next) {
      this.selection.push(id);
      this.selected.add(id);
    }
    this.version++;
    this.structureVersion++;
    this.selectionVersion++;
  }

  toggleSelected(id: string): void {
    if (this.selected.has(id)) this.setSelection(this.selection.filter((s) => s !== id));
    else this.setSelection([...this.selection, id]);
  }

  // ── queries ──────────────────────────────────────────────────────────────

  /** Top-most item containing world point (wx, wy), or null. */
  hitTest(wx: number, wy: number, pad = 0): Item | null {
    const ord = this.order();
    for (let i = ord.length - 1; i >= 0; i--) {
      const it = ord[i]!;
      if (boxContains(it, wx, wy, pad)) return it;
    }
    return null;
  }

  /** World AABB of the given items (or all), written into `out`; returns false if empty. */
  bounds(out: Rect, ids?: readonly string[]): boolean {
    const tmp: Rect = { x: 0, y: 0, width: 0, height: 0 };
    let first = true;
    const visit = (it: Item) => {
      unionRect(out, boxAabb(it, tmp), first);
      first = false;
    };
    if (ids) {
      for (const id of ids) {
        const it = this.items.get(id);
        if (it) visit(it);
      }
    } else {
      for (const it of this.items.values()) visit(it);
    }
    return !first;
  }
}
