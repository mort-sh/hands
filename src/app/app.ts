import { Editor } from '../engine/editor';
import { actionById } from './actions';
import { isEditable } from './dom';
import { ImageStore } from '../engine/imageStore';
import { Ingest } from '../engine/ingest';
import type { Vec2 } from '../engine/math';
import { PerfStats } from '../engine/perf';
import { type BoardSummary, Persistence } from '../engine/persistence';
import { PointerController } from '../engine/pointer';
import { HandLayer } from '../engine/handLayer';
import { type OverlaySource, Renderer } from '../engine/renderer';
import { HandUi } from './handUi';
import { createRadialHost } from './radialSlices';
import { type BoardRecord, serializeBoard } from '../engine/serialize';
import { Emitter, Store } from '../engine/store';
import type { FrameDriver } from '../tracking/cameraTracker';
import { isSoftwareGL } from '../tracking/gl';
import { HandsController, type InputSource } from '../tracking/hands';
import type { HandSimulator } from '../tracking/simulator';
import type { ActionPose, PoseAction } from '../tracking/tuning';

export interface AppConfig {
  e2e: boolean;
  dev: boolean;
  source: InputSource;
  fresh: boolean;
  /** Start the camera at boot without the consent dialog (e2e camera mode). */
  autostartCamera: boolean;
}

export type ErrorSource = 'tracker' | 'image' | 'persistence' | 'runtime';

export interface AppError {
  source: ErrorSource;
  message: string;
  time: number;
}

export type ToastFn = (
  message: string,
  opts?: {
    kind?: 'info' | 'error' | 'success';
    action?: { label: string; onClick: () => void };
    /** Second (quieter) button. */
    secondary?: { label: string; onClick: () => void };
    id?: string;
  },
) => void;

type UiEvents = {
  'open-file-picker': void;
  'open-import-picker': void;
  'open-url-dialog': void;
  'toggle-help': void;
  /** Opens the help sheet on its Tutorial tab. */
  'open-tutorial': void;
  'request-camera': void;
  'open-settings': void;
  'open-palette': void;
  'start-tutorial': void;
  'context-menu': { x: number; y: number; itemId: string | null };
};

export interface ChromeState {
  dragActive: boolean;
  /** Persistence degraded (in-memory only / quota). */
  storageIssue: string | null;
  boards: BoardSummary[];
  boardId: string;
  boardName: string;
  hud: boolean;
  simulate: boolean;
  previewHidden: boolean;
  /** Test hook: the chrome throws this message while rendering (error-boundary tests). */
  renderError: string | null;
}

const CONSENT_KEY = 'hands.cameraConsent';
const HUD_KEY = 'hands.hud';
const PREVIEW_HIDDEN_KEY = 'hands.previewHidden';
const TOURED_KEY = 'hands.toured';
/** Keys that alone are not "another input" for the regrab window (§12.3.1). */
const MODIFIER_KEYS: Record<string, true> = { Shift: true, Control: true, Alt: true, Meta: true, CapsLock: true, Fn: true };

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}
function writeFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? '1' : '0');
  } catch {
    /* ignore */
  }
}

export function readConfig(): AppConfig {
  const q = new URLSearchParams(location.search);
  const e2e = q.get('e2e') === '1';
  const source: InputSource = q.get('source') === 'synthetic' ? 'synthetic' : 'camera';
  return {
    e2e,
    dev: import.meta.env.DEV,
    source,
    fresh: q.get('fresh') === '1',
    autostartCamera: e2e && source === 'camera',
  };
}

const POSE_LABEL: Record<ActionPose, string> = {
  fist: 'fist',
  point: 'point',
  victory: 'victory',
  thumbsUp: 'thumbs-up',
  rock: 'rock',
};

/**
 * Composition root. Owns the imperative engine (editor, renderer, input controllers, images,
 * persistence, hand tracking). React chrome only reads coarse stores from here.
 */
export class App {
  readonly editor = new Editor();
  readonly images = new ImageStore();
  readonly persistence = new Persistence();
  readonly perf = new PerfStats();
  readonly ingest: Ingest;
  readonly overlay: OverlaySource = { marquee: null, pointerHoverId: null, hands: [], paused: false, version: 0 };
  readonly hands: HandsController;
  readonly uiEvents = new Emitter<UiEvents>();
  /** Polite screen-reader announcements. */
  readonly announcer = new Emitter<{ say: string }>();
  readonly chrome = new Store<ChromeState>({
    dragActive: false,
    storageIssue: null,
    boards: [],
    boardId: '',
    boardName: 'Board',
    hud: readFlag(HUD_KEY),
    simulate: false,
    previewHidden: readFlag(PREVIEW_HIDDEN_KEY),
    renderError: null,
  });
  renderer: Renderer | null = null;
  pointer: PointerController | null = null;
  /** Hand cursor → DOM chrome (null until mounted). */
  handUi: HandUi | null = null;
  private simulator: HandSimulator | null = null;
  lastError: AppError | null = null;
  /** Toasts raised before the chrome mounted (boot-time storage problems) wait here. */
  private pendingToasts: Parameters<ToastFn>[] = [];
  toast: ToastFn = (...args) => {
    this.pendingToasts.push(args);
  };
  private readonly readyDeferred = Promise.withResolvers<void>();
  readonly ready = this.readyDeferred.promise;
  private booted = false;
  private restored = false;
  private firstFrame = false;
  private camTimer = 0;
  private lastSavedCam = -1;
  private persistRequested = false;
  private cleanup: (() => void)[] = [];

  constructor(readonly config: AppConfig) {
    this.ingest = new Ingest(this.editor, this.images, this.persistence);
    this.hands = new HandsController(this.editor, this.overlay, config.source, this.perf);
    // The editor reads the persisted snap settings in place (setTuning merges into this object).
    this.editor.snapSettings = this.hands.tuning.snap;
    this.editor.dock.settings = this.hands.tuning.dock;
    if (this.hands.pinchMigration === 'custom') {
      this.toast(
        `Pinch detection is tighter now: it releases as soon as your fingers part. Your custom pinch sensitivity (${this.hands.tuning.pinch.enter.toFixed(2)}) was kept — Settings › Tracking has a live meter to retune it.`,
        { kind: 'info', id: 'pinch-migrated' },
      );
    }
    const q = new URLSearchParams(location.search);
    this.hands.camera.preferCpu = q.get('delegate') === 'cpu';
    let software: boolean | null = null;
    this.hands.softwareRendering = () => (software ??= isSoftwareGL());
    this.hands.camera.allowWorker = q.get('inference') !== 'main';
    const drv = q.get('driver');
    if (drv === 'stream' || drv === 'rvfc' || drv === 'raf') this.hands.camera.forcedDriver = drv as FrameDriver;
    this.images.blobLoader = (key) => this.persistence.getBlob(key);
    this.images.onChange = () => {
      if (this.renderer) this.renderer.imagesVersion++;
    };
    this.ingest.onFailure = (msg) => this.reportError('image', msg);
    this.ingest.pointerWorld = () => {
      const p = this.pointer?.lastPointer;
      return p ? this.screenToWorld(p) : null;
    };
    this.persistence.onError = (msg) => {
      this.chrome.patch({ storageIssue: msg });
      this.reportError('persistence', msg);
    };
    this.persistence.onRecovered = () => {
      this.chrome.patch({ storageIssue: null });
      this.toast('Saving works again.', { kind: 'success' });
    };
    this.persistence.snapshot = () =>
      serializeBoard(
        { id: this.persistence.boardId, name: this.persistence.boardName, createdAt: this.persistence.createdAt },
        this.editor.board.items.values(),
        this.editor.camera,
      );
    this.editor.events.on('data', () => {
      this.persistence.scheduleSave();
      if (!this.persistRequested && this.editor.board.size > 0) {
        this.persistRequested = true;
        // Ask the browser not to evict the board under storage pressure (best effort, silent).
        void navigator.storage?.persist?.().catch(() => undefined);
      }
    });
    this.editor.events.on('history', (e) => this.announcer.emit('say', `${e.kind === 'undo' ? 'Undid' : 'Redid'} ${e.label.toLowerCase()}`));
    this.editor.events.on('dock', (e) => {
      const n = `${e.count} image${e.count === 1 ? '' : 's'}`;
      const label = e.target === 'delete' ? `Deleted ${n}` : e.target === 'duplicate' ? `Duplicated ${n}` : `Sent ${n} to back`;
      this.toast(label, { kind: 'info', id: 'dock-drop', action: { label: 'Undo', onClick: () => this.editor.undo() } });
      this.announce(label);
    });
    this.hands.radial.host = createRadialHost(this);
    // Enabled slices follow the board while the menu is open (undo, a toast's Undo, …).
    this.editor.events.on('data', () => this.hands.radial.refresh());
    this.hands.events.on('gesture', (e) => {
      if (e.type === 'pose') this.runPoseAction(e.pose, e.action);
    });
    // Camera/model failures are shown by the status pill (with Retry); they are also recorded as
    // the last error, once per distinct failure.
    let lastTrackerError: unknown = null;
    this.hands.state.subscribe(() => {
      const err = this.hands.state.get().error;
      if (err && err !== lastTrackerError) this.reportError('tracker', err.message, false);
      lastTrackerError = err;
    });
    const rm = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
    this.editor.motion.reducedMotion = !!rm?.matches;
    rm?.addEventListener('change', (ev) => (this.editor.motion.reducedMotion = ev.matches));
  }

  setToast(fn: ToastFn): void {
    this.toast = fn;
    const pending = this.pendingToasts;
    this.pendingToasts = [];
    // After the current commit, so the <Toaster> (mounted in the same commit) is listening.
    if (pending.length) window.setTimeout(() => pending.forEach((args) => fn(...args)), 0);
  }

  reportError(source: ErrorSource, message: string, toast = true): void {
    this.lastError = { source, message, time: Date.now() };
    if (toast) this.toast(message, { kind: 'error' });
  }

  announce(text: string): void {
    this.announcer.emit('say', text);
  }

  screenToWorld(p: Vec2): Vec2 {
    const c = this.editor.camera;
    return { x: p.x / c.zoom + c.x, y: p.y / c.zoom + c.y };
  }

  worldToScreen(p: Vec2): Vec2 {
    const c = this.editor.camera;
    return { x: (p.x - c.x) * c.zoom, y: (p.y - c.y) * c.zoom };
  }

  // ── boot & boards ─────────────────────────────────────────────────────

  /** Restores the board from storage. Safe to call before mount. */
  async boot(): Promise<void> {
    if (this.booted) return;
    this.booted = true;
    await this.persistence.open();
    const res = await this.persistence.loadCurrent(this.config.fresh);
    if (res.warning) this.reportError('persistence', res.warning);
    this.applyRecord(res.record);
    if (!res.record && this.config.fresh) void this.persistence.saveNow();
    this.restored = true;
    this.maybeReady();
    void this.refreshBoards();
    // Housekeeping off the critical path.
    window.setTimeout(() => void this.collectGarbage(), 8000);
    if (this.config.autostartCamera) void this.hands.startCamera();
    else if (!this.config.e2e && this.config.source === 'camera') void this.maybeResumeCamera();
  }

  private applyRecord(rec: BoardRecord | null): void {
    const ed = this.editor;
    ed.endCrop();
    if (rec) ed.load(rec.items, rec.camera);
    else {
      ed.load([]);
      ed.resetView(false);
    }
    this.lastSavedCam = ed.camera.version;
    this.chrome.patch({ boardId: this.persistence.boardId, boardName: this.persistence.boardName });
    for (const it of ed.board.order()) void this.images.ensure(it.src);
  }

  private async collectGarbage(): Promise<void> {
    const keep = new Set<string>();
    for (const it of this.editor.board.items.values()) keep.add(it.src);
    this.editor.history.referencedSrcs(keep);
    await this.persistence.collectGarbage(keep);
  }

  async refreshBoards(): Promise<void> {
    const boards = await this.persistence.listBoards();
    const cur = boards.find((b) => b.id === this.persistence.boardId);
    if (cur) cur.itemCount = this.editor.board.size;
    this.chrome.patch({ boards, boardId: this.persistence.boardId, boardName: this.persistence.boardName });
  }

  /** Saves the current board, then opens `id` (or a just-imported record). */
  async switchBoard(id: string, preloaded?: BoardRecord): Promise<void> {
    if (id === this.persistence.boardId && !preloaded) return;
    this.pointer?.cancel();
    this.hands.gestures.cancelAll();
    await this.flushPersistence();
    const res = preloaded ? { record: preloaded, warning: null } : await this.persistence.openBoard(id);
    if (preloaded) {
      await this.persistence.openBoard(id);
      this.persistence.boardName = preloaded.name;
      this.persistence.createdAt = preloaded.createdAt;
    }
    if (res.warning) this.reportError('persistence', res.warning);
    this.applyRecord(res.record);
    await this.persistence.saveNow();
    await this.refreshBoards();
    this.announce(`Opened board ${this.persistence.boardName}`);
  }

  async createBoard(name?: string): Promise<string> {
    this.pointer?.cancel();
    this.hands.gestures.cancelAll();
    await this.flushPersistence();
    const n = name?.trim() || this.nextBoardName();
    const id = this.persistence.newBoard(n);
    this.applyRecord(null);
    await this.persistence.saveNow();
    await this.refreshBoards();
    this.announce(`Created board ${n}`);
    return id;
  }

  private nextBoardName(): string {
    const names = new Set(this.chrome.get().boards.map((b) => b.name));
    for (let i = 2; ; i++) if (!names.has(`Board ${i}`)) return `Board ${i}`;
  }

  async renameBoard(name: string): Promise<void> {
    const n = name.trim().slice(0, 120);
    if (!n) return;
    this.persistence.boardName = n;
    await this.persistence.saveNow();
    await this.refreshBoards();
  }

  /** Deletes a board (the current one switches to the most recent other board, or a new one). */
  async deleteBoard(id: string): Promise<void> {
    const current = id === this.persistence.boardId;
    await this.persistence.deleteBoard(id);
    if (current) {
      const rest = (await this.persistence.listBoards()).filter((b) => b.id !== id);
      if (rest[0]) {
        const res = await this.persistence.openBoard(rest[0].id);
        this.applyRecord(res.record);
      } else {
        this.persistence.newBoard('Board');
        this.applyRecord(null);
        await this.persistence.saveNow();
      }
    }
    await this.refreshBoards();
  }

  // ── camera ────────────────────────────────────────────────────────────

  /** Re-enables the camera for returning users who opted in and whose permission is still granted. */
  private async maybeResumeCamera(): Promise<void> {
    try {
      if (localStorage.getItem(CONSENT_KEY) !== 'granted') return;
      const perm = await navigator.permissions?.query({ name: 'camera' as PermissionName });
      if (perm?.state === 'granted') await this.hands.startCamera();
    } catch {
      /* permissions API unsupported → wait for an explicit click */
    }
  }

  static hasCameraConsent(): boolean {
    try {
      return localStorage.getItem(CONSENT_KEY) === 'granted';
    } catch {
      return false;
    }
  }

  async enableCamera(): Promise<void> {
    const first = !readFlag(TOURED_KEY);
    try {
      localStorage.setItem(CONSENT_KEY, 'granted');
    } catch {
      /* ignore */
    }
    if (first) {
      writeFlag(TOURED_KEY, true);
      this.toast('Hand control is on. Pinch any button to press it; pinch and hold on the board for the menu. Want a one-minute tour?', {
        kind: 'info',
        id: 'tour-offer',
        action: { label: 'Start tour', onClick: () => this.uiEvents.emit('start-tutorial', undefined) },
        secondary: { label: 'Tutorial', onClick: () => this.uiEvents.emit('open-tutorial', undefined) },
      });
    }
    await this.hands.startCamera();
  }

  /** Toolbar camera button: on → (consent if first time) start; off → stop. */
  toggleCamera(): void {
    if (this.hands.state.get().cameraOn) this.hands.stopCamera();
    else if (App.hasCameraConsent()) void this.enableCamera();
    else this.uiEvents.emit('request-camera', undefined);
  }

  /** Snapping on/off (hotkey ⇧S, palette, settings); persisted with the tuning. */
  setSnapping(on: boolean, announce = true): void {
    this.hands.setTuning({ snap: { enabled: on } });
    this.editor.overlayVersion++;
    if (!announce) return;
    const label = on ? 'Snapping on' : 'Snapping off';
    this.toast(label, { kind: 'info', id: 'snap-toggle' });
    this.announce(label);
  }

  // ── pose actions ──────────────────────────────────────────────────────

  /**
   * Runs the action bound to a confirmed pose synchronously (inside the frame that confirmed it),
   * with a toast — offering Undo when the action changed the board.
   */
  runPoseAction(pose: ActionPose, action: PoseAction): void {
    if (action === 'none' || action === 'grab-pan') return;
    const before = this.editor.history.version;
    const a = actionById(action);
    a.run(this);
    const changed = action !== 'undo' && action !== 'redo' && this.editor.history.version !== before;
    const what = action === 'pause' ? (this.editor.paused ? 'Gestures paused' : 'Gestures resumed') : a.label;
    const label = `${what} — ${POSE_LABEL[pose]} gesture`;
    this.toast(label, {
      kind: 'info',
      id: 'pose-action',
      action: changed ? { label: 'Undo', onClick: () => this.editor.undo() } : undefined,
    });
    this.announce(label);
  }

  // ── radial menu ───────────────────────────────────────────────────────

  /** `R` / palette: opens the radial in its click phase, or closes it. */
  toggleRadial(): void {
    if (this.hands.radial.isOpen) this.hands.radial.close(false);
    else this.openRadial();
  }

  /**
   * Opens the radial menu like `R` (§12.4.1): at (x, y), else the last pointer position over the
   * canvas, else the selection's centre, else the viewport centre; item context when the selection
   * is non-empty. Ignored while a pointer drag or hand gesture runs.
   */
  openRadial(opts: { x?: number; y?: number; context?: 'item' | 'canvas' } = {}): void {
    const ed = this.editor;
    if (ed.pointerActive || ed.gestureActive) return;
    let x = opts.x;
    let y = opts.y;
    if (x === undefined || y === undefined) {
      const p = this.pointer?.lastPointer;
      const r = { x: 0, y: 0, width: 0, height: 0 };
      if (p) ({ x, y } = p);
      else if (ed.board.selection.length && ed.board.bounds(r, ed.board.selection)) {
        ({ x, y } = this.worldToScreen({ x: r.x + r.width / 2, y: r.y + r.height / 2 }));
      } else {
        x = ed.viewport.width / 2;
        y = ed.viewport.height / 2;
      }
    }
    const context = opts.context ?? (ed.board.selection.length ? 'item' : 'canvas');
    this.hands.radial.open(context, context === 'item' ? ed.board.selection : [], 'keyboard', x, y);
  }

  /** Next / previous board in `listBoards()` order (newest first), wrapping. */
  async cycleBoard(dir: 1 | -1): Promise<void> {
    const boards = await this.persistence.listBoards();
    if (boards.length < 2) return;
    const i = boards.findIndex((b) => b.id === this.persistence.boardId);
    const next = boards[(i + dir + boards.length) % boards.length]!;
    await this.switchBoard(next.id);
  }

  // ── view helpers ──────────────────────────────────────────────────────

  setHud(on: boolean): void {
    writeFlag(HUD_KEY, on);
    this.chrome.patch({ hud: on });
  }

  setPreviewHidden(hidden: boolean): void {
    writeFlag(PREVIEW_HIDDEN_KEY, hidden);
    this.chrome.patch({ previewHidden: hidden });
  }

  /** Toggles "simulate hand with mouse" (the pointer drives a synthetic hand). */
  async setSimulate(on: boolean): Promise<void> {
    const canvas = this.renderer?.canvasElement;
    if (!canvas) return;
    if (on) {
      if (!this.simulator) {
        const { HandSimulator } = await import('../tracking/simulator');
        this.simulator = new HandSimulator(this.hands, canvas, (enabled) => {
          if (this.pointer) this.pointer.enabled = enabled;
        });
      }
      this.simulator.enable();
    } else this.simulator?.disable();
    this.chrome.patch({ simulate: on });
  }

  // ── export / import (lazy) ────────────────────────────────────────────

  async exportBoard(): Promise<{ name: string; size: number } | null> {
    try {
      const { exportBoardFile } = await import('./exporter');
      const r = await exportBoardFile(this);
      if (r.missing) this.toast(`${r.missing} image${r.missing === 1 ? ' was' : 's were'} missing and not exported.`, { kind: 'info' });
      else this.toast(`Exported “${r.name}”`, { kind: 'success' });
      return r;
    } catch (err) {
      this.reportError('persistence', `Export failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  async importBoard(file: File): Promise<boolean> {
    try {
      const { importBoardFile } = await import('./exporter');
      const r = await importBoardFile(this, file);
      const note = r.dropped ? ` (${r.dropped} damaged item${r.dropped === 1 ? '' : 's'} skipped)` : '';
      this.toast(r.boardId ? `Imported board with ${r.items} image${r.items === 1 ? '' : 's'}${note}` : `Added ${r.items} image${r.items === 1 ? '' : 's'}${note}`, {
        kind: 'success',
      });
      return true;
    } catch (err) {
      this.reportError('persistence', `Import failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  async exportPng(scope: 'view' | 'selection' | 'board'): Promise<{ name: string; width: number; height: number; size: number } | null> {
    try {
      const { exportPng } = await import('./exporter');
      const r = await exportPng(this, scope);
      this.toast(`Saved ${r.width}×${r.height} PNG`, { kind: 'success' });
      return r;
    } catch (err) {
      this.reportError('image', `PNG export failed: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  // ── lifecycle ─────────────────────────────────────────────────────────

  private maybeReady(): void {
    if (!this.restored || !this.firstFrame || this.editor.ui.get().ready) return;
    this.editor.ui.patch({ ready: true });
    this.readyDeferred.resolve();
  }

  /** Attaches the canvas: renderer, input, resize, DnD/paste, lifecycle listeners. */
  mount(canvas: HTMLCanvasElement): () => void {
    const ed = this.editor;
    const renderer = new Renderer(canvas, ed, this.images, this.overlay, this.perf);
    this.renderer = renderer;
    // Hand cursors live on their own canvas above every layer of chrome (dialogs, toasts).
    const handCanvas = document.createElement('canvas');
    handCanvas.className = 'hand-layer';
    handCanvas.dataset.testid = 'hand-layer';
    handCanvas.dataset.handStatic = '';
    handCanvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(handCanvas);
    const handLayer = new HandLayer(handCanvas, ed, this.overlay);
    handLayer.radial = this.hands.radial;
    renderer.handLayer = handLayer;
    const handUi = new HandUi(ed, this.hands.tuning);
    handUi.onClick = (testid) => this.hands.events.emit('gesture', { type: 'ui-click', testid });
    this.handUi = handUi;
    this.hands.ui = handUi;
    // Any real (trusted) press, wheel or key from another input closes the hand's regrab window
    // (§12.3.1), wherever it lands — canvas or chrome. Hand-UI events are synthetic (untrusted),
    // bare modifier keys (⌘ to place freely, …) do not count, and while "simulate hand with
    // mouse" is on the mouse *is* the hand.
    const foreign = (e: Event) => {
      if (e.isTrusted && !this.chrome.get().simulate) ed.interruptHands();
    };
    window.addEventListener('pointerdown', foreign, true);
    window.addEventListener('wheel', foreign, { capture: true, passive: true });
    window.addEventListener('keydown', (e) => !MODIFIER_KEYS[e.key] && foreign(e), true);
    this.hands.actionLabel = (a) => actionById(a).label;
    const pointer = new PointerController(canvas, ed, this.overlay);
    pointer.onContextMenu = (x, y, itemId) => this.uiEvents.emit('context-menu', { x, y, itemId });
    pointer.radial = this.hands.radial;
    pointer.tuning = this.hands.tuning;
    this.pointer = pointer;
    renderer.beforeFrame = (now) => {
      this.hands.renderTick();
      pointer.tick(now);
    };
    renderer.onFrame = () => {
      if (!this.firstFrame && this.restored) {
        this.firstFrame = true;
        this.maybeReady();
      }
      // An item deleted (or undone away) while cropping ends crop mode.
      if (ed.cropId && !ed.board.get(ed.cropId)) ed.endCrop();
    };
    const resize = () => {
      const r = canvas.getBoundingClientRect();
      renderer.resize(r.width, r.height, Math.min(window.devicePixelRatio || 1, 3));
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    const mq = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    mq.addEventListener('change', resize);
    renderer.start();

    // Camera autosave (~1 s), without touching the hot path.
    this.camTimer = window.setInterval(() => {
      if (ed.camera.version !== this.lastSavedCam && !ed.motion.active) {
        this.lastSavedCam = ed.camera.version;
        this.persistence.scheduleSave(0);
      }
    }, 1000);

    const onVisibility = () => {
      const hidden = document.visibilityState === 'hidden';
      this.hands.setHidden(hidden);
      if (hidden) void this.flushPersistence();
    };
    const onPageHide = () => void this.flushPersistence();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);

    // Drag & drop anywhere on the page.
    let dragDepth = 0;
    const hasPayload = (e: DragEvent) => {
      const types = e.dataTransfer?.types;
      if (!types) return false;
      return Array.from(types).some((t) => t === 'Files' || t === 'text/uri-list' || t === 'text/html' || t === 'text/plain');
    };
    const onDragEnter = (e: DragEvent) => {
      if (!hasPayload(e)) return;
      e.preventDefault();
      dragDepth++;
      this.chrome.patch({ dragActive: true });
    };
    const onDragOver = (e: DragEvent) => {
      if (!hasPayload(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onDragLeave = () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) this.chrome.patch({ dragActive: false });
    };
    const onDrop = (e: DragEvent) => {
      dragDepth = 0;
      this.chrome.patch({ dragActive: false });
      if (!e.dataTransfer) return;
      e.preventDefault();
      // A dropped board file is imported rather than added as an image.
      const files = Array.from(e.dataTransfer.files ?? []);
      const boardFile = files.find((f) => /\.(hands|zip)$/i.test(f.name));
      if (boardFile) {
        void this.importBoard(boardFile);
        return;
      }
      const r = canvas.getBoundingClientRect();
      const near = this.screenToWorld({ x: e.clientX - r.left, y: e.clientY - r.top });
      void this.ingest.addDataTransfer(e.dataTransfer, near).then((res) => {
        if (res === null) this.reportError('image', 'Nothing to add — drop image files or an image from another tab.');
        else if (res.ids.length) this.announce(`Added ${res.ids.length} image${res.ids.length === 1 ? '' : 's'}`);
      });
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);

    const onPaste = (e: ClipboardEvent) => {
      if (isEditable(e.target) || isEditable(document.activeElement)) return;
      if (!e.clipboardData) return;
      e.preventDefault();
      void this.ingest.addDataTransfer(e.clipboardData).then((res) => {
        if (res === null) this.toast('The clipboard has no image to paste.', { kind: 'info' });
        else if (res.ids.length) this.announce(`Pasted ${res.ids.length} image${res.ids.length === 1 ? '' : 's'}`);
      });
    };
    document.addEventListener('paste', onPaste);

    const onError = (e: ErrorEvent) => {
      // ResizeObserver loop notices are benign.
      if (String(e.message).includes('ResizeObserver')) return;
      this.reportError('runtime', 'Something went wrong, but your board is safe.', true);
      void this.flushPersistence();
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      this.reportError('runtime', `Unexpected error: ${e.reason instanceof Error ? e.reason.message : String(e.reason)}`, false);
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);

    const dispose = () => {
      ro.disconnect();
      mq.removeEventListener('change', resize);
      clearInterval(this.camTimer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
      document.removeEventListener('paste', onPaste);
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      this.simulator?.disable();
      this.simulator = null;
      pointer.dispose();
      renderer.dispose();
      this.hands.ui = null;
      handUi.dispose();
      handCanvas.remove();
      this.renderer = null;
      this.pointer = null;
      this.handUi = null;
    };
    this.cleanup.push(dispose);
    return dispose;
  }

  async flushPersistence(): Promise<void> {
    this.lastSavedCam = this.editor.camera.version;
    await this.persistence.flush();
  }

  async addSamples(): Promise<void> {
    try {
      const { generateSampleImages } = await import('./samples');
      const samples = await generateSampleImages();
      const res = await this.ingest.addSources(samples.map((s) => ({ kind: 'blob' as const, blob: s.blob, name: s.name })));
      if (res.ids.length) {
        this.editor.fitAll();
        this.announce(`Added ${res.ids.length} sample images`);
      }
    } catch (err) {
      this.reportError('image', `Couldn't create the sample images (${err instanceof Error ? err.message : String(err)}).`);
    }
  }

  /** Reads images from the async clipboard API (menu "Paste"). */
  async pasteFromClipboard(): Promise<void> {
    try {
      const items = await navigator.clipboard.read();
      const blobs: { kind: 'blob'; blob: Blob; name?: string }[] = [];
      const urls: string[] = [];
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) blobs.push({ kind: 'blob', blob: await item.getType(imgType) });
        else if (item.types.includes('text/plain')) {
          const text = (await (await item.getType('text/plain')).text()).trim();
          if (/^(https?:\/\/|data:image\/)\S+$/i.test(text)) urls.push(text);
        }
      }
      if (!blobs.length && !urls.length) {
        this.toast('The clipboard has no image to paste.', { kind: 'info' });
        return;
      }
      await this.ingest.addSources([...blobs, ...urls.map((url) => ({ kind: 'url' as const, url }))]);
    } catch {
      this.toast('Clipboard access was blocked — press ⌘V / Ctrl+V on the board instead.', { kind: 'info' });
    }
  }

  dispose(): void {
    for (const c of this.cleanup.splice(0)) c();
    this.hands.dispose();
  }
}
