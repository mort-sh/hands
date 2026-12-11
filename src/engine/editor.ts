import { Board, cropPatch, type Item, type ItemData, newId, visibleSource } from './board';
import { type DockTarget, DragDock } from './dock';
import { Camera, CameraMotion, type CameraState, fitCamera, type Insets } from './camera';
import { History, type HistoryEntry } from './history';
import { findFreeSpot, packShelf, type Size } from './layout';
import { boxAabb, clamp, type Rect, unionRect, type Vec2 } from './math';
import { type AxisBox, createAxisBox, rectToAxisBox, SnapGuides, type SnapSettings, Snapper, type SnapSource } from './snap';
import { Emitter, Store } from './store';

/** Assigns a patch to an item, deleting keys whose patch value is `undefined` (e.g. `crop`). */
function applyItemPatch(it: Item, patch: Partial<ItemData>): void {
  for (const k of Object.keys(patch) as (keyof ItemData)[]) {
    if (patch[k] === undefined) delete it[k];
    else Object.assign(it, { [k]: patch[k] });
  }
}

export type GestureMode =
  | 'idle'
  | 'hover'
  | 'pan'
  | 'move'
  | 'oneHandZoom'
  | 'twoHandCanvas'
  | 'twoHandItems'
  | 'radial'
  | 'scrub'
  | 'marquee'
  | 'crop';

export interface UiState {
  itemCount: number;
  selection: readonly string[];
  /** True when every selected item is locked. */
  selectionLocked: boolean;
  selectionGrayscale: boolean;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
  paused: boolean;
  gestureMode: GestureMode;
  /** Board restored from storage and first frame drawn. */
  ready: boolean;
  /** Item in crop mode, or null. */
  cropId: string | null;
  /** Select mode (§12.6): taps toggle items, drags on empty canvas draw an additive marquee. */
  selectMode: boolean;
}

export interface NewImage {
  src: string;
  width: number;
  height: number;
  name?: string;
}

export interface PlaceOptions {
  /** World centre for a single item (skips auto placement). */
  x?: number;
  y?: number;
  /** Displayed world width for a single item. */
  width?: number;
  /** World point to place near (defaults to the viewport centre). */
  near?: Vec2;
}

type EditorEvents = {
  /** Item data changed (persist). */
  data: void;
  /** History applied (undo/redo) with its label. */
  history: { kind: 'undo' | 'redo'; label: string };
  /** A move was released on an armed dock target (§12.9.1). */
  dock: { target: DockTarget; count: number };
  /** Another input took over (§12.3.1): the hand's regrab window closes. */
  interrupt: undefined;
};

/**
 * Pure (DOM-free) editing core: board + camera + history + coarse UI store. Input controllers
 * (pointer, keyboard, hand gestures, test API) all drive the board through this class.
 */
export class Editor {
  readonly board = new Board();
  readonly camera = new Camera();
  readonly history = new History(this.board);
  readonly motion = new CameraMotion(this.camera);
  readonly events = new Emitter<EditorEvents>();
  readonly viewport = { width: 1, height: 1 };
  readonly ui = new Store<UiState>({
    itemCount: 0,
    selection: [],
    selectionLocked: false,
    selectionGrayscale: false,
    canUndo: false,
    canRedo: false,
    undoLabel: null,
    redoLabel: null,
    paused: false,
    gestureMode: 'idle',
    ready: false,
    cropId: null,
    selectMode: false,
  });

  private pointerOn = false;
  /** A pointer (mouse/touch/pen) drag is in progress: hand gestures must not start. */
  get pointerActive(): boolean {
    return this.pointerOn;
  }
  /** Starting a pointer drag of any kind is another input taking over (§12.3.1). */
  set pointerActive(on: boolean) {
    if (on && !this.pointerOn) this.interruptHands();
    this.pointerOn = on;
  }
  /** Item currently in crop mode (pointer edits its crop), or null. */
  cropId: string | null = null;
  /** A hand gesture is in progress: pointer drags must not start. */
  gestureActive = false;
  paused = false;
  gestureMode: GestureMode = 'idle';
  /** Bumped on overlay-only changes (hover, marquee, handles) to trigger a redraw. */
  overlayVersion = 0;
  /** Bumped when only hand cursors changed (redraws the hand layer, not the board). */
  handsVersion = 0;
  /** A modal dialog is open: no canvas hand gesture may start (written by the hand UI). */
  chromeModal = false;
  /** The running item drag (move / resize / two-hand), for `getState().drag`; null when none. */
  drag: ItemTransformSession | null = null;
  /** Select mode (§12.6); change it with `setSelectMode`. */
  selectMode = false;
  /**
   * Hand marquee (§12.6): world-space corners, drawn by the renderer while `handMarqueeOn`. Mutated
   * in place (no per-frame allocation).
   */
  readonly handMarquee = { x0: 0, y0: 0, x1: 0, y1: 0 };
  handMarqueeOn = false;
  /** Edge auto-pan velocity of the running drag, screen px/s (camera direction); 0 when none. */
  readonly autoPan = { vx: 0, vy: 0 };
  /** Drag dock (§12.9.1) shared by hand and pointer moves. */
  readonly dock = new DragDock();
  /**
   * Another input took over: a real pointer press / wheel / key, a board load, a hand press on
   * the chrome. Closes the hand's regrab window (§12.3.1) synchronously.
   */
  interruptHands(): void {
    this.events.emit('interrupt', undefined);
  }

  /** Bumped whenever persisted item data changes. */
  dataVersion = 0;
  /** Current time source for camera motion; overridable for tests. */
  now: () => number = () => (this.motion.manual ? this.motion.manualNow : performance.now());
  /** Smart-guide settings; the app replaces this with the persisted `tuning.snap` object. */
  snapSettings: SnapSettings = { enabled: true, thresholdPx: 6, handThresholdPx: 10, spacing: true };
  /** ⌘ / Ctrl held: snapping is suspended while it is (pointer events and the keyboard write this). */
  snapSuspended = false;
  /** Snap guides currently drawn (written by the active transform session). */
  readonly snapGuides = new SnapGuides();

  private uiQueued = false;
  private uiKey = '';
  private readonly tmpRect: Rect = { x: 0, y: 0, width: 0, height: 0 };

  /**
   * Resizes the viewport. The first real size applies a pending reset (board centred on the origin);
   * later resizes keep the world point at the viewport centre fixed.
   */
  setViewport(w: number, h: number): void {
    const nw = Math.max(1, w);
    const nh = Math.max(1, h);
    const cam = this.camera;
    if (this.viewportKnown && (nw !== this.viewport.width || nh !== this.viewport.height)) {
      const cx = cam.x + this.viewport.width / 2 / cam.zoom;
      const cy = cam.y + this.viewport.height / 2 / cam.zoom;
      cam.set(cx - nw / 2 / cam.zoom, cy - nh / 2 / cam.zoom, cam.zoom);
    }
    this.viewport.width = nw;
    this.viewport.height = nh;
    this.motion.viewport.width = nw;
    this.motion.viewport.height = nh;
    if (!this.viewportKnown && w > 1 && h > 1) {
      this.viewportKnown = true;
      if (this.pendingReset) {
        this.pendingReset = false;
        this.resetView(false);
      }
    }
    this.board.touch();
  }

  private viewportKnown = false;
  private pendingReset = false;

  // ── notification ───────────────────────────────────────────────────────

  /** Schedules a coarse UI-state refresh (coalesced per microtask). */
  notify(): void {
    if (this.uiQueued) return;
    this.uiQueued = true;
    queueMicrotask(() => {
      this.uiQueued = false;
      this.flushUi();
    });
  }

  flushUi(): void {
    const b = this.board;
    const h = this.history;
    const key = `${b.structureVersion}|${h.version}|${this.paused}|${this.gestureMode}|${this.dataVersion}|${this.cropId}|${this.selectMode}`;
    if (key === this.uiKey) return;
    this.uiKey = key;
    let locked = b.selection.length > 0;
    let gray = b.selection.length > 0;
    for (const id of b.selection) {
      const it = b.get(id);
      if (!it?.locked) locked = false;
      if (!it?.grayscale) gray = false;
    }
    this.ui.patch({
      itemCount: b.size,
      selection: sameList(this.ui.get().selection, b.selection) ? this.ui.get().selection : [...b.selection],
      selectionLocked: locked,
      selectionGrayscale: gray,
      canUndo: h.canUndo,
      canRedo: h.canRedo,
      undoLabel: h.undoLabel,
      redoLabel: h.redoLabel,
      paused: this.paused,
      gestureMode: this.gestureMode,
      cropId: this.cropId,
      selectMode: this.selectMode,
    });
  }

  private dataChanged(): void {
    this.dataVersion++;
    this.board.touch();
    this.events.emit('data', undefined);
    this.notify();
  }

  setGestureMode(mode: GestureMode): void {
    if (mode === this.gestureMode) return;
    this.gestureMode = mode;
    this.notify();
  }

  /**
   * A move released on an armed dock target: the move is cancelled (the pre-drag layout, whatever
   * the open step recorded) and the target's action runs as its own undo step.
   */
  dockDrop(target: DockTarget, ids: readonly string[]): void {
    if (this.history.inTransaction) this.cancelTransaction();
    if (target === 'delete') this.deleteItems(ids);
    else if (target === 'duplicate') this.duplicate(ids);
    else this.reorder(ids, 'back');
    this.events.emit('dock', { target, count: ids.length });
  }

  /** Enters / leaves select mode (§12.6). Leaving keeps the selection. */
  setSelectMode(on: boolean): void {
    if (on === this.selectMode) return;
    this.selectMode = on;
    if (!on) this.handMarqueeOn = false;
    this.overlayVersion++;
    this.notify();
  }

  /** Ids of the items whose world AABB lies fully inside the world rect (x0,y0)–(x1,y1). */
  itemsInRect(x0: number, y0: number, x1: number, y1: number): string[] {
    const lx = Math.min(x0, x1);
    const hx = Math.max(x0, x1);
    const ly = Math.min(y0, y1);
    const hy = Math.max(y0, y1);
    const out: string[] = [];
    for (const it of this.board.order()) {
      const r = boxAabb(it, this.tmpRect);
      if (r.x >= lx && r.y >= ly && r.x + r.width <= hx && r.y + r.height <= hy) out.push(it.id);
    }
    return out;
  }

  // ── transactions ───────────────────────────────────────────────────────

  /** Runs `fn` inside one undoable step. Nested calls join the outer step. */
  transact<T>(label: string, fn: () => T): T {
    this.history.begin(label);
    try {
      return fn();
    } finally {
      if (this.history.commit()) this.dataChanged();
      else this.notify();
    }
  }

  beginTransaction(label: string): void {
    this.history.begin(label);
  }

  commitTransaction(): void {
    if (this.history.commit()) this.dataChanged();
    else {
      this.board.touch();
      this.notify();
    }
  }

  /**
   * Re-opens the step `entry` recorded (still on top of the undo stack) so the next commit merges
   * into it — a drag resumed after a short release stays one undo step.
   */
  reopenTransaction(entry: HistoryEntry): boolean {
    if (!this.history.reopen(entry)) return false;
    this.notify();
    return true;
  }

  cancelTransaction(): void {
    this.history.cancel();
    this.board.touch();
    this.notify();
  }

  /** Marks `id` as about to change within the open transaction. */
  touchItem(id: string): void {
    this.history.touch(id);
  }

  undo(): void {
    const e = this.history.undo();
    if (e) {
      this.dataChanged();
      this.events.emit('history', { kind: 'undo', label: e.label });
    }
  }

  redo(): void {
    const e = this.history.redo();
    if (e) {
      this.dataChanged();
      this.events.emit('history', { kind: 'redo', label: e.label });
    }
  }

  // ── loading ────────────────────────────────────────────────────────────

  /** Replaces the board contents (no history). */
  load(items: readonly ItemData[], camera?: CameraState): void {
    this.history.clear();
    this.interruptHands();
    this.board.clearAll();
    for (const it of items) this.board.put(it);
    if (camera) this.camera.set(camera.x, camera.y, camera.zoom);
    this.board.normalizeZ();
    this.dataVersion++;
    this.notify();
  }

  // ── items ──────────────────────────────────────────────────────────────

  /** Screen-px size an image should get when first added (fits ~45% of the viewport). */
  defaultWorldSize(w: number, h: number): Size {
    const vw = this.viewport.width;
    const vh = this.viewport.height;
    const maxScreen = Math.max(120, Math.min(vw, vh) * 0.45);
    const longest = Math.max(w, h);
    const screen = Math.min(longest, maxScreen);
    const k = screen / longest / this.camera.zoom;
    return { width: w * k, height: h * k };
  }

  viewportCenterWorld(): Vec2 {
    return {
      x: this.camera.x + this.viewport.width / 2 / this.camera.zoom,
      y: this.camera.y + this.viewport.height / 2 / this.camera.zoom,
    };
  }

  /** Adds image items as one undo step, placed non-overlapping near `opts.near`. Returns ids. */
  addImages(images: readonly NewImage[], opts: PlaceOptions = {}): string[] {
    if (images.length === 0) return [];
    const ids: string[] = [];
    this.transact(images.length === 1 ? 'Add image' : `Add ${images.length} images`, () => {
      let z = this.board.maxZ() + 1;
      const sizes = images.map((im, i) => {
        if (i === 0 && images.length === 1 && opts.width !== undefined && opts.width > 0) {
          const k = opts.width / im.width;
          return { width: im.width * k, height: im.height * k };
        }
        return this.defaultWorldSize(im.width, im.height);
      });
      let centres: Vec2[];
      if (images.length === 1 && opts.x !== undefined && opts.y !== undefined) {
        centres = [{ x: opts.x, y: opts.y }];
      } else {
        const gap = 16 / this.camera.zoom;
        const pack = packShelf(sizes, gap);
        const obstacles: Rect[] = [];
        for (const it of this.board.items.values()) obstacles.push(boxAabb(it, { x: 0, y: 0, width: 0, height: 0 }));
        const near = opts.near ?? this.viewportCenterWorld();
        const origin = findFreeSpot(pack.width, pack.height, near, obstacles, gap);
        centres = pack.positions.map((p, i) => ({
          x: origin.x + p.x + sizes[i]!.width / 2,
          y: origin.y + p.y + sizes[i]!.height / 2,
        }));
      }
      images.forEach((im, i) => {
        const id = newId();
        this.history.touch(id);
        const data: ItemData = {
          id,
          kind: 'image',
          src: im.src,
          x: centres[i]!.x,
          y: centres[i]!.y,
          width: im.width,
          height: im.height,
          scale: sizes[i]!.width / im.width,
          rotation: 0,
          z: z++,
          flipX: false,
          flipY: false,
          locked: false,
          opacity: 1,
          grayscale: false,
        };
        if (im.name) data.name = im.name;
        this.board.put(data);
        ids.push(id);
      });
      this.board.setSelection(ids);
    });
    return ids;
  }

  deleteItems(ids: readonly string[]): number {
    const targets = ids.filter((id) => {
      const it = this.board.get(id);
      return it && !it.locked;
    });
    if (!targets.length) return 0;
    this.transact(targets.length === 1 ? 'Delete' : `Delete ${targets.length} items`, () => {
      for (const id of targets) {
        this.history.touch(id);
        this.board.remove(id);
      }
    });
    return targets.length;
  }

  clearBoard(): void {
    const ids = [...this.board.items.keys()];
    if (!ids.length) return;
    this.transact('Clear board', () => {
      for (const id of ids) {
        this.history.touch(id);
        this.board.remove(id);
      }
    });
  }

  duplicate(ids: readonly string[]): string[] {
    const src = this.sortedByZ(ids);
    if (!src.length) return [];
    const out: string[] = [];
    const off = 24 / this.camera.zoom;
    this.transact('Duplicate', () => {
      let z = this.board.maxZ() + 1;
      for (const it of src) {
        const id = newId();
        this.history.touch(id);
        this.board.put({ ...it, id, x: it.x + off, y: it.y + off, z: z++, locked: false });
        out.push(id);
      }
      this.board.setSelection(out);
    });
    return out;
  }

  /** Applies a property patch to items (one undo step). Locked items only accept `locked`. */
  setProps(
    ids: readonly string[],
    label: string,
    fn: (it: Item) => Partial<Pick<ItemData, 'flipX' | 'flipY' | 'locked' | 'opacity' | 'grayscale' | 'rotation' | 'scale'>>,
  ): void {
    if (!ids.length) return;
    this.transact(label, () => {
      for (const id of ids) {
        const it = this.board.get(id);
        if (!it) continue;
        const patch = fn(it);
        if (it.locked && !('locked' in patch)) continue;
        this.history.touch(id);
        Object.assign(it, patch);
      }
      this.board.touch();
    });
  }

  toggleFlip(ids: readonly string[], axis: 'x' | 'y'): void {
    this.setProps(ids, axis === 'x' ? 'Flip horizontal' : 'Flip vertical', (it) =>
      axis === 'x' ? { flipX: !it.flipX } : { flipY: !it.flipY },
    );
  }

  toggleLock(ids: readonly string[]): void {
    const lock = ids.some((id) => !this.board.get(id)?.locked);
    this.setProps(ids, lock ? 'Lock' : 'Unlock', () => ({ locked: lock }));
  }

  toggleGrayscale(ids: readonly string[]): void {
    const on = ids.some((id) => !this.board.get(id)?.grayscale);
    this.setProps(ids, on ? 'Grayscale' : 'Colour', () => ({ grayscale: on }));
  }

  setOpacity(ids: readonly string[], opacity: number): void {
    this.setProps(ids, 'Opacity', () => ({ opacity: clamp(opacity, 0.05, 1) }));
  }

  /** Z-order: 'front' | 'back' | 'forward' | 'backward'. */
  reorder(ids: readonly string[], where: 'front' | 'back' | 'forward' | 'backward'): void {
    const set = new Set(ids.filter((id) => this.board.get(id)));
    if (!set.size) return;
    const label = { front: 'Bring to front', back: 'Send to back', forward: 'Bring forward', backward: 'Send backward' }[where];
    this.transact(label, () => {
      const ord = [...this.board.order()];
      let next: Item[];
      if (where === 'front') next = [...ord.filter((i) => !set.has(i.id)), ...ord.filter((i) => set.has(i.id))];
      else if (where === 'back') next = [...ord.filter((i) => set.has(i.id)), ...ord.filter((i) => !set.has(i.id))];
      else {
        next = ord.slice();
        if (where === 'forward') {
          for (let i = next.length - 2; i >= 0; i--)
            if (set.has(next[i]!.id) && !set.has(next[i + 1]!.id)) [next[i], next[i + 1]] = [next[i + 1]!, next[i]!];
        } else {
          for (let i = 1; i < next.length; i++)
            if (set.has(next[i]!.id) && !set.has(next[i - 1]!.id)) [next[i], next[i - 1]] = [next[i - 1]!, next[i]!];
        }
      }
      next.forEach((it, i) => {
        if (it.z !== i) {
          this.history.touch(it.id);
          it.z = i;
        }
      });
      this.board.markOrderDirty();
    });
  }

  nudge(ids: readonly string[], dxScreen: number, dyScreen: number): void {
    const movable = ids.filter((id) => this.board.get(id) && !this.board.get(id)!.locked);
    if (!movable.length) return;
    this.transact('Nudge', () => {
      for (const id of movable) {
        const it = this.board.get(id)!;
        this.history.touch(id);
        it.x += dxScreen / this.camera.zoom;
        it.y += dyScreen / this.camera.zoom;
      }
      this.board.touch();
    });
  }

  select(ids: Iterable<string>): void {
    this.board.setSelection(ids);
    this.notify();
  }

  selectAll(): void {
    this.select(this.board.order().map((i) => i.id));
  }

  clearSelection(): void {
    this.select([]);
  }

  /** Top-most item at a screen point. */
  hitTestScreen(sx: number, sy: number, padPx = 0): Item | null {
    const z = this.camera.zoom;
    return this.board.hitTest(sx / z + this.camera.x, sy / z + this.camera.y, padPx / z);
  }

  /** Items of `ids` sorted by z. */
  sortedByZ(ids: readonly string[]): Item[] {
    const out: Item[] = [];
    for (const id of ids) {
      const it = this.board.get(id);
      if (it) out.push(it);
    }
    return out.sort((a, b) => a.z - b.z);
  }

  /** Selected, unlocked ids. */
  movableSelection(): string[] {
    return this.board.selection.filter((id) => !this.board.get(id)?.locked);
  }

  // ── crop & layout ──────────────────────────────────────────────────────

  /** Enters crop mode for one unlocked item (pointer edits the crop; Enter/Esc/click outside ends). */
  beginCrop(id: string): boolean {
    const it = this.board.get(id);
    if (!it || it.locked) return false;
    this.cropId = id;
    this.board.setSelection([id]);
    this.overlayVersion++;
    this.notify();
    return true;
  }

  endCrop(): void {
    if (!this.cropId) return;
    this.cropId = null;
    this.overlayVersion++;
    this.notify();
  }

  /** Sets the visible source rect (source px) of an item; null resets to the whole image. One undo step. */
  setCrop(id: string, rect: { x: number; y: number; width: number; height: number } | null): void {
    const it = this.board.get(id);
    if (!it || it.locked) return;
    const src = visibleSource(it);
    const next = rect ?? { x: 0, y: 0, width: src.srcWidth, height: src.srcHeight };
    this.transact(rect ? 'Crop' : 'Reset crop', () => {
      this.history.touch(id);
      applyItemPatch(it, cropPatch(it, next));
      this.board.touch();
    });
  }

  private aabbs(ids: readonly string[]): { it: Item; r: Rect }[] {
    const out: { it: Item; r: Rect }[] = [];
    for (const id of ids) {
      const it = this.board.get(id);
      if (it && !it.locked) out.push({ it, r: boxAabb(it, { x: 0, y: 0, width: 0, height: 0 }) });
    }
    return out;
  }

  /** Aligns item bounding boxes to the selection bounds. Locked items stay put. */
  align(ids: readonly string[], edge: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'): void {
    const list = this.aabbs(ids);
    if (list.length < 2 || !this.board.bounds(this.tmpRect, list.map((l) => l.it.id))) return;
    const b = { ...this.tmpRect };
    this.transact('Align', () => {
      for (const { it, r } of list) {
        let dx = 0;
        let dy = 0;
        if (edge === 'left') dx = b.x - r.x;
        else if (edge === 'right') dx = b.x + b.width - (r.x + r.width);
        else if (edge === 'hcenter') dx = b.x + b.width / 2 - (r.x + r.width / 2);
        else if (edge === 'top') dy = b.y - r.y;
        else if (edge === 'bottom') dy = b.y + b.height - (r.y + r.height);
        else dy = b.y + b.height / 2 - (r.y + r.height / 2);
        if (!dx && !dy) continue;
        this.history.touch(it.id);
        it.x += dx;
        it.y += dy;
      }
      this.board.touch();
    });
  }

  /** Equal gaps between bounding boxes along an axis (first and last stay put). */
  distribute(ids: readonly string[], axis: 'h' | 'v'): void {
    const list = this.aabbs(ids);
    if (list.length < 3) return;
    const h = axis === 'h';
    list.sort((a, b) => (h ? a.r.x - b.r.x : a.r.y - b.r.y));
    const first = list[0]!.r;
    const last = list[list.length - 1]!.r;
    const start = h ? first.x : first.y;
    const end = h ? last.x + last.width : last.y + last.height;
    let total = 0;
    for (const l of list) total += h ? l.r.width : l.r.height;
    const gap = (end - start - total) / (list.length - 1);
    this.transact('Distribute', () => {
      let pos = start;
      for (const { it, r } of list) {
        const d = pos - (h ? r.x : r.y);
        if (d) {
          this.history.touch(it.id);
          if (h) it.x += d;
          else it.y += d;
        }
        pos += (h ? r.width : r.height) + gap;
      }
      this.board.touch();
    });
  }

  /**
   * PureRef-style "optimize": packs items (selection, or everything) into a tight block of rows,
   * keeping the block centred where the items were. One undo step.
   */
  arrange(ids?: readonly string[]): void {
    const target = ids && ids.length > 1 ? ids : this.board.order().map((i) => i.id);
    const list = this.aabbs(target);
    if (list.length < 2 || !this.board.bounds(this.tmpRect, list.map((l) => l.it.id))) return;
    const cx = this.tmpRect.x + this.tmpRect.width / 2;
    const cy = this.tmpRect.y + this.tmpRect.height / 2;
    // Keep reading order: sort by row then column of the current layout.
    list.sort((a, b) => a.r.y - b.r.y || a.r.x - b.r.x);
    const gap = Math.max(8, 16 / this.camera.zoom);
    const pack = packShelf(
      list.map((l) => ({ width: l.r.width, height: l.r.height })),
      gap,
      Math.max(0.5, this.viewport.width / this.viewport.height),
    );
    const ox = cx - pack.width / 2;
    const oy = cy - pack.height / 2;
    this.transact('Arrange', () => {
      list.forEach(({ it, r }, i) => {
        const p = pack.positions[i]!;
        const dx = ox + p.x - r.x;
        const dy = oy + p.y - r.y;
        if (!dx && !dy) return;
        this.history.touch(it.id);
        it.x += dx;
        it.y += dy;
      });
      this.board.touch();
    });
  }

  /** Scales items so their displayed heights (or widths) match the first selected item. */
  normalizeSize(ids: readonly string[], dim: 'height' | 'width'): void {
    const list = ids.map((id) => this.board.get(id)).filter((it): it is Item => !!it && !it.locked);
    if (list.length < 2) return;
    const ref = list[0]!;
    const target = (dim === 'height' ? ref.height : ref.width) * ref.scale;
    this.transact(dim === 'height' ? 'Match heights' : 'Match widths', () => {
      for (const it of list.slice(1)) {
        const s = target / (dim === 'height' ? it.height : it.width);
        if (Math.abs(s - it.scale) < 1e-9) continue;
        this.history.touch(it.id);
        it.scale = s;
      }
      this.board.touch();
    });
  }

  // ── view ───────────────────────────────────────────────────────────────

  /** Screen px covered by floating chrome on each side; fits keep content (and handles) clear of it. */
  chromeInsets: Insets = { top: 104, right: 64, bottom: 96, left: 64 };

  private flyOrSet(target: CameraState, animate: boolean): void {
    if (animate) this.motion.flyTo(target, this.now());
    else {
      this.motion.stop();
      this.camera.set(target.x, target.y, target.zoom);
    }
  }

  /** Insets shrunk proportionally on small viewports so the free area never collapses. */
  private fitInsets(): Insets {
    const i = this.chromeInsets;
    const kx = Math.min(1, (this.viewport.width * 0.4) / Math.max(1, i.left + i.right));
    const ky = Math.min(1, (this.viewport.height * 0.4) / Math.max(1, i.top + i.bottom));
    return { top: i.top * ky, bottom: i.bottom * ky, left: i.left * kx, right: i.right * kx };
  }

  fitAll(animate = true): void {
    if (!this.board.bounds(this.tmpRect)) {
      this.resetView(animate);
      return;
    }
    this.flyOrSet(fitCamera(this.tmpRect, this.viewport.width, this.viewport.height, this.fitInsets(), 4), animate);
  }

  zoomToSelection(animate = true): void {
    if (!this.board.selection.length || !this.board.bounds(this.tmpRect, this.board.selection)) {
      this.fitAll(animate);
      return;
    }
    this.flyOrSet(fitCamera(this.tmpRect, this.viewport.width, this.viewport.height, this.fitInsets(), 8), animate);
  }

  /** Zoom to an absolute level about the viewport centre. */
  zoomTo(zoom: number, animate = true): void {
    const c = this.viewportCenterWorld();
    const z = clamp(zoom, 0.02, 32);
    this.flyOrSet(
      { x: c.x - this.viewport.width / 2 / z, y: c.y - this.viewport.height / 2 / z, zoom: z },
      animate,
    );
  }

  zoomBy(factor: number, animate = true): void {
    this.zoomTo(this.camera.zoom * factor, animate);
  }

  resetView(animate = true): void {
    if (!this.viewportKnown) {
      this.pendingReset = true;
      return;
    }
    this.flyOrSet({ x: -this.viewport.width / 2, y: -this.viewport.height / 2, zoom: 1 }, animate);
  }
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export type DragKind = 'move' | 'resize' | 'twoHand';

/**
 * Captures start transforms of a set of items so a continuous gesture can apply absolute
 * translate / similarity transforms relative to the start without accumulating error.
 *
 * Grab invariant (docs/TEST_API.md §12.3): the session keeps the UNSNAPPED transform; snapping is
 * applied on top (a translation `snapOx/snapOy`, or a snapped scale for resize). Re-basing for a
 * mode switch uses the unsnapped transform, never the rendered one, so snap offsets cannot
 * accumulate across mode switches or resumed drags.
 */
export class ItemTransformSession {
  ids: string[] = [];
  private x0 = new Float64Array(8);
  private y0 = new Float64Array(8);
  private s0 = new Float64Array(8);
  private r0 = new Float64Array(8);
  private items: Item[] = [];
  private readonly snapper = new Snapper();
  private snapSource: SnapSource | null = null;
  /** Unsnapped union AABB of the items at the last (re)base, and the live one (snap). */
  private readonly box0: AxisBox = createAxisBox();
  private readonly box: AxisBox = createAxisBox();
  private readonly rect: Rect = { x: 0, y: 0, width: 0, height: 0 };
  private readonly tmp: Rect = { x: 0, y: 0, width: 0, height: 0 };
  private readonly view: Rect = { x: 0, y: 0, width: 0, height: 0 };

  // ── drag report (getState().drag) ──
  source: SnapSource = 'pointer';
  kind: DragKind = 'move';
  /** World point under the drag cursor when the drag (re)started, and now (set by the controller). */
  grabWX = 0;
  grabWY = 0;
  curWX = 0;
  curWY = 0;
  /** Unsnapped transform since the grab: translation (world), scale factor, rotation. */
  udx = 0;
  udy = 0;
  us = 1;
  ur = 0;
  /** Rendered − unsnapped translation (world); 0 on an axis without an active snap. */
  snapOx = 0;
  snapOy = 0;
  /** Resize: displacement of the far edges caused by the snapped scale, per axis (world). */
  resizeOx = 0;
  resizeOy = 0;
  /** Times this drag was resumed after a short release (regrab). */
  resumed = 0;
  /** Kept alive across a short release (regrab window): base and snap state are retained. */
  suspended = false;

  constructor(private readonly editor: Editor) {}

  get active(): boolean {
    return this.items.length > 0;
  }

  /**
   * Captures the current transforms of `ids` (unlocked ones only). Touches them in the open
   * transaction. With `snap`, other visible items are gathered as smart-guide candidates.
   * `kind` makes it the editor's reported drag (`getState().drag`); null for the rotate handle.
   */
  start(ids: readonly string[], snap: SnapSource | null = null, kind: DragKind | null = 'move', source: SnapSource = snap ?? 'pointer'): void {
    const ed = this.editor;
    this.items.length = 0;
    this.ids = [];
    for (const id of ids) {
      const it = ed.board.get(id);
      if (!it || it.locked) continue;
      this.items.push(it);
      this.ids.push(id);
      ed.touchItem(id);
    }
    const n = this.items.length;
    if (this.x0.length < n) {
      const cap = Math.max(n, this.x0.length * 2);
      this.x0 = new Float64Array(cap);
      this.y0 = new Float64Array(cap);
      this.s0 = new Float64Array(cap);
      this.r0 = new Float64Array(cap);
    }
    this.snapSource = snap;
    this.source = source;
    this.kind = kind ?? 'move';
    this.resumed = 0;
    this.suspended = false;
    this.snapOx = this.snapOy = 0;
    this.resizeOx = this.resizeOy = 0;
    this.rebase();
    if (snap && n) {
      const cam = ed.camera;
      const v = this.view;
      v.x = cam.x;
      v.y = cam.y;
      v.width = ed.viewport.width / cam.zoom;
      v.height = ed.viewport.height / cam.zoom;
      const moving = new Set(this.items);
      this.snapper.gather(ed.board.order(), (it) => moving.has(it) || ed.board.isSelected(it.id), v, this.box0);
    }
    if (kind && n) ed.drag = this;
    else if (ed.drag === this) ed.drag = null;
  }

  /**
   * Re-captures the UNSNAPPED current transforms as the new start (mode switch mid-gesture). The
   * snap offset is kept, so the next solve finds the same sticky target: rendered positions are
   * continuous and nothing is baked in.
   */
  rebase(): void {
    const ox = this.snapOx;
    const oy = this.snapOy;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i]!;
      this.x0[i] = it.x - ox;
      this.y0[i] = it.y - oy;
      this.s0[i] = it.scale;
      this.r0[i] = it.rotation;
    }
    if (this.items.length) {
      rectToAxisBox(this.liveBounds(), this.box0);
      this.box0.lo[0] -= ox;
      this.box0.hi[0] -= ox;
      this.box0.lo[1] -= oy;
      this.box0.hi[1] -= oy;
    }
    this.udx = this.udy = 0;
    this.us = 1;
    this.ur = 0;
  }

  /** Puts every item back to its transform at the last (re)base (taps, still presses). */
  restore(): void {
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i]!;
      it.x = this.x0[i]!;
      it.y = this.y0[i]!;
      it.scale = this.s0[i]!;
      it.rotation = this.r0[i]!;
    }
    this.snapOx = this.snapOy = 0;
    this.clearGuides();
    this.editor.board.touch();
  }

  translate(dx: number, dy: number): void {
    this.udx = dx;
    this.udy = dy;
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i]!;
      it.x = this.x0[i]! + dx;
      it.y = this.y0[i]! + dy;
    }
    const thr = this.snapThreshold();
    if (thr > 0) {
      const b = this.box;
      b.lo[0] = this.box0.lo[0]! + dx;
      b.hi[0] = this.box0.hi[0]! + dx;
      b.lo[1] = this.box0.lo[1]! + dy;
      b.hi[1] = this.box0.hi[1]! + dy;
      this.snapTranslation(thr);
    } else this.noSnap();
    this.editor.board.touch();
  }

  /**
   * Similarity about a moving pivot: a point at world `p0` maps to `p1`, everything scales by `s`
   * and rotates by `r` around it. With snapping, the result is then translated so the moving box
   * meets the nearest guide (rotation and scale are never changed by snapping).
   */
  similarity(p0x: number, p0y: number, p1x: number, p1y: number, s: number, r: number): void {
    this.applySimilarity(p0x, p0y, p1x, p1y, s, r);
    this.udx = p1x - p0x;
    this.udy = p1y - p0y;
    this.us = s;
    this.ur = r;
    const thr = this.snapThreshold();
    if (thr > 0) {
      rectToAxisBox(this.liveBounds(), this.box);
      this.snapTranslation(thr);
    } else this.noSnap();
    this.editor.board.touch();
  }

  /** Rotates about a fixed world pivot (rotate handle). Never snaps. */
  rotateAbout(px: number, py: number, r: number): void {
    this.applySimilarity(px, py, px, py, 1, r);
    this.ur = r;
    this.noSnap();
    this.editor.board.touch();
  }

  /**
   * Scales about a fixed world pivot (corner-handle drag). With snapping, the box edge farther from
   * the pivot snaps to the nearest candidate line on either axis (aspect stays locked); the snap
   * never moves either far edge more than the release distance (Snapper.solveScale).
   */
  scaleAbout(px: number, py: number, s: number, minScale = 0): void {
    const thr = this.snapThreshold();
    const z = this.editor.camera.zoom;
    const k = thr > 0 ? this.snapper.solveScale(px, py, this.box0, s, minScale, z, thr) : s;
    this.applySimilarity(px, py, px, py, k, 0);
    this.us = s;
    this.resizeOx = (k - s) * signedFarArm(this.box0, 0, px);
    this.resizeOy = (k - s) * signedFarArm(this.box0, 1, py);
    if (thr > 0) {
      const b = this.box;
      for (let a = 0; a < 2; a++) {
        const P = a === 0 ? px : py;
        b.lo[a] = P + (this.box0.lo[a]! - P) * k;
        b.hi[a] = P + (this.box0.hi[a]! - P) * k;
      }
      this.snapper.buildGuides(b, z, this.editor.snapGuides, false);
      this.editor.overlayVersion++;
    } else this.clearGuides();
    this.editor.board.touch();
  }

  /**
   * Short release in the middle of a drag: the step is committed by the caller, but base, grab and
   * snap state stay so `resume()` continues the SAME drag (docs/TEST_API.md §12.3 regrab).
   */
  suspend(): void {
    this.suspended = true;
    this.clearGuides();
    if (this.editor.drag === this) this.editor.drag = null;
  }

  /**
   * Continues a suspended drag. Touches the items again in the (re-opened) transaction; false if an
   * item disappeared or got locked meanwhile.
   */
  resume(): boolean {
    const ed = this.editor;
    for (const it of this.items) if (ed.board.get(it.id) !== it || it.locked) return false;
    for (const id of this.ids) ed.touchItem(id);
    this.suspended = false;
    this.resumed++;
    ed.drag = this;
    return true;
  }

  end(): void {
    this.items.length = 0;
    this.ids = [];
    this.snapSource = null;
    this.suspended = false;
    this.snapper.reset();
    this.snapOx = this.snapOy = 0;
    this.resizeOx = this.resizeOy = 0;
    this.clearGuides();
    if (this.editor.drag === this) this.editor.drag = null;
  }

  private applySimilarity(p0x: number, p0y: number, p1x: number, p1y: number, s: number, r: number): void {
    const c = Math.cos(r);
    const sn = Math.sin(r);
    for (let i = 0; i < this.items.length; i++) {
      const it = this.items[i]!;
      const dx = (this.x0[i]! - p0x) * s;
      const dy = (this.y0[i]! - p0y) * s;
      it.x = p1x + dx * c - dy * sn;
      it.y = p1y + dx * sn + dy * c;
      it.scale = clamp(this.s0[i]! * s, 0.005, 400);
      it.rotation = this.r0[i]! + r;
    }
  }

  /** Active snap threshold in screen px; 0 when snapping is off, suspended or not requested. */
  private snapThreshold(): number {
    const src = this.snapSource;
    if (!src || !this.items.length) return 0;
    const st = this.editor.snapSettings;
    if (!st.enabled || this.editor.snapSuspended || this.editor.dock.over) {
      this.snapper.reset();
      return 0;
    }
    return src === 'hand' ? st.handThresholdPx : st.thresholdPx;
  }

  /** Snaps `this.box` (raw) per axis, moves the items by the offset and writes the guides. */
  private snapTranslation(thr: number): void {
    const ed = this.editor;
    const z = ed.camera.zoom;
    const sp = ed.snapSettings.spacing;
    const b = this.box;
    const ox = this.snapper.solveAxis(0, b, z, thr, sp);
    const oy = this.snapper.solveAxis(1, b, z, thr, sp);
    this.snapOx = ox;
    this.snapOy = oy;
    if (ox !== 0 || oy !== 0) {
      for (let i = 0; i < this.items.length; i++) {
        const it = this.items[i]!;
        it.x += ox;
        it.y += oy;
      }
      b.lo[0] += ox;
      b.hi[0] += ox;
      b.lo[1] += oy;
      b.hi[1] += oy;
    }
    this.snapper.buildGuides(b, z, ed.snapGuides, true);
    ed.overlayVersion++;
  }

  private noSnap(): void {
    this.snapOx = this.snapOy = 0;
    this.clearGuides();
  }

  private clearGuides(): void {
    const g = this.editor.snapGuides;
    if (g.count === 0) return;
    g.count = 0;
    this.editor.overlayVersion++;
  }

  /** Union world AABB of the session's items (current transforms). */
  private liveBounds(): Rect {
    for (let i = 0; i < this.items.length; i++) unionRect(this.rect, boxAabb(this.items[i]!, this.tmp), i === 0);
    return this.rect;
  }
}

/** Signed distance from pivot coordinate `p` to the far edge of `box` on axis `a` (world). */
function signedFarArm(box: AxisBox, a: number, p: number): number {
  const lo = box.lo[a]! - p;
  const hi = box.hi[a]! - p;
  return Math.abs(lo) >= Math.abs(hi) ? lo : hi;
}
