import type { Tuning } from '../tracking/tuning';
import { type Editor, ItemTransformSession } from './editor';
import { boxAabb, clamp, type Rect, unionRect, wrapAngle } from './math';
import { Store } from './store';

/**
 * Radial (pie) menu core (docs/TEST_API.md §12.4), DOM free: geometry, highlight hysteresis,
 * marking / click / scrub phases, hand arming, scrubbers. The chrome (ui/RadialMenu.tsx) renders
 * `store`; the hand gesture engine, the pointer controller and the keyboard drive it.
 */

export type RadialContext = 'item' | 'canvas';
export type RadialPhase = 'marking' | 'click' | 'scrubbing' | 'scrub-latched';
export type RadialSource = 'hand' | 'mouse' | 'touch' | 'keyboard';
export type SliceKind = 'command' | 'scrub' | 'submenu' | 'drag';
export type ScrubId = 'opacity' | 'rotate' | 'scale' | 'zoom';
export type ScrubInput = 'horizontal' | 'twist' | 'dial' | 'keys';

export interface SliceSpec {
  id: string;
  label: string;
  kind: SliceKind;
  enabled: boolean;
}

export interface RadialSlice extends SliceSpec {
  /** Centre angle, radians clockwise from up. */
  angle: number;
}

export interface RadialHost {
  /** Slices of a level (in clockwise order from up), enabled for `targets`. */
  slices(context: RadialContext, parent: string | null, targets: readonly string[]): SliceSpec[];
  /** Runs a command / drag slice (the menu is already closed). */
  run(id: string, info: { context: RadialContext; source: RadialSource; targets: readonly string[] }): void;
}

/** What the chrome renders; replaced (never mutated) on every coarse change. */
export interface RadialView {
  context: RadialContext;
  level: 1 | 2;
  parent: string | null;
  phase: RadialPhase;
  source: RadialSource;
  centre: { x: number; y: number };
  origin: { x: number; y: number };
  slices: readonly RadialSlice[];
  highlighted: string | null;
  armed: string | null;
  targets: readonly string[];
  scrub: { id: ScrubId; input: ScrubInput } | null;
}

/** Outcome of a marking-phase cursor update. */
export type PointOutcome = 'none' | 'escape' | 'marquee' | 'scrub' | 'level';
/** Outcome of a release in the marking / scrubbing phase. */
export type ReleaseOutcome = 'ran' | 'click' | 'latched' | 'drop' | 'closed';

/** Visual radius of the menu including labels (centre clamping), px. */
export const RADIAL_RADIUS = 132;
/** Distance of the slice chips from the centre, px. */
export const RADIAL_CHIP_RADIUS = 78;
const EDGE_GAP = 8;
const HYSTERESIS = (8 * Math.PI) / 180;
const DETENT = (15 * Math.PI) / 180;
const DETENT_SNAP = (3 * Math.PI) / 180;
const TAU = Math.PI * 2;

/**
 * Slice under a cursor offset (vx, vy) from the origin: −1 inside `deadZone`; else the slice
 * whose sector contains the angle, keeping `current` until the angle is more than
 * π/N + `hysteresis` from its centre.
 */
export function sliceAt(vx: number, vy: number, n: number, current: number, deadZone: number, hysteresis = HYSTERESIS): number {
  if (n <= 0 || Math.hypot(vx, vy) < deadZone) return -1;
  let a = Math.atan2(vx, -vy);
  if (a < 0) a += TAU;
  const w = TAU / n;
  if (current >= 0 && current < n && Math.abs(wrapAngle(a - current * w)) <= w / 2 + hysteresis) return current;
  return Math.round(a / w) % n;
}

/** Menu centre for an opening point: keeps the whole menu (radius + 8 px) inside the viewport. */
export function clampCentre(x: number, vw: number, r = RADIAL_RADIUS + EDGE_GAP): number {
  if (vw <= r * 2) return vw / 2;
  return clamp(x, r, vw - r);
}

/** Rotation detent: Δ snaps to the nearest multiple of 15° when within ±3° of it. */
export function rotateDetent(d: number): number {
  const s = Math.round(d / DETENT) * DETENT;
  return Math.abs(d - s) <= DETENT_SNAP ? s : d;
}

type RadialTuning = Tuning['radial'];

export class RadialMenu {
  readonly store = new Store<RadialView | null>(null);
  host: RadialHost | null = null;
  /** A command slice ran (gesture event `radial`). */
  onCommand: ((id: string, context: RadialContext) => void) | null = null;
  /** Scrub readout text listener (the chrome writes it straight into the DOM). */
  private scrubListener: ((text: string) => void) | null = null;

  /** Sets the scrub readout listener; returns its removal. */
  listenScrub(fn: (text: string) => void): () => void {
    this.scrubListener = fn;
    return () => {
      if (this.scrubListener === fn) this.scrubListener = null;
    };
  }

  /** Hand arming listener (index of the highlighted slice or −1, progress 0–1): the chip draws it. */
  private armListener: ((index: number, progress: number) => void) | null = null;
  private armI = -1;
  private armP = 0;

  /** Sets the arming listener; returns its removal. */
  listenArm(fn: (index: number, progress: number) => void): () => void {
    this.armListener = fn;
    return () => {
      if (this.armListener === fn) this.armListener = null;
    };
  }

  private emitArm(): void {
    const i = this.openFlag && this.phase === 'marking' && this.source === 'hand' ? this.highlighted : -1;
    const p = i >= 0 ? this.armProgress : 0;
    if (i === this.armI && p === this.armP) return;
    this.armI = i;
    this.armP = p;
    this.armListener?.(i, p);
  }

  /** Chip rects (viewport px), measured by the chrome after each layout; [l, t, r, b] per slice. */
  private chipR = new Float64Array(64);
  private chipN = 0;

  setChipRects(list: readonly { left: number; top: number; right: number; bottom: number }[]): void {
    if (list.length * 4 > this.chipR.length) this.chipR = new Float64Array(list.length * 4);
    for (let i = 0; i < list.length; i++) {
      const r = list[i]!;
      this.chipR[i * 4] = r.left;
      this.chipR[i * 4 + 1] = r.top;
      this.chipR[i * 4 + 2] = r.right;
      this.chipR[i * 4 + 3] = r.bottom;
    }
    this.chipN = list.length;
  }

  /** Rect of chip `i` into `out`; false when not measured for the current level. */
  chipRect(i: number, out: { l: number; t: number; r: number; b: number }): boolean {
    if (i < 0 || i >= this.chipN) return false;
    out.l = this.chipR[i * 4]!;
    out.t = this.chipR[i * 4 + 1]!;
    out.r = this.chipR[i * 4 + 2]!;
    out.b = this.chipR[i * 4 + 3]!;
    return true;
  }

  // ── open state ──
  private openFlag = false;
  context: RadialContext = 'canvas';
  level: 1 | 2 = 1;
  parent: string | null = null;
  phase: RadialPhase = 'marking';
  source: RadialSource = 'keyboard';
  centreX = 0;
  centreY = 0;
  originX = 0;
  originY = 0;
  slices: RadialSlice[] = [];
  targets: string[] = [];
  highlighted = -1;
  armed = -1;
  /** Hand arming progress of the highlighted slice, 0–1 (drawn by the hand layer). */
  armProgress = 0;
  private armT = 0;
  private armX = 0;
  private armY = 0;
  /** Origin of a `drag` slice engagement (the marquee starts here), screen px. */
  readonly dragOrigin = { x: 0, y: 0 };

  // ── scrub ──
  scrubId: ScrubId | null = null;
  scrubInput: ScrubInput = 'horizontal';
  /** Value when the scrub (or the latched phase) started, and now. */
  scrubStart = 0;
  scrubValue = 0;
  private scrubbing = false;
  /** The scrub opened the history step it will commit / cancel. */
  private ownTx = false;
  private sx0 = 0;
  private angPrev = 0;
  private angAcc = 0;
  private base = 0;
  private pivotX = 0;
  private pivotY = 0;
  private sMin = 0;
  private sMax = Number.POSITIVE_INFINITY;
  private zoomWX = 0;
  private zoomWY = 0;
  private lastText = '';
  private textKey = Number.NaN;
  private readonly session: ItemTransformSession;
  private readonly rect: Rect = { x: 0, y: 0, width: 0, height: 0 };
  private readonly tmp: Rect = { x: 0, y: 0, width: 0, height: 0 };
  /** Last frame / wall time with scrub input in the latched phase (hand frames time it out). */
  latchedT = -1;

  constructor(
    private readonly editor: Editor,
    private readonly tuning: { radial: RadialTuning },
  ) {
    this.session = new ItemTransformSession(editor);
  }

  get isOpen(): boolean {
    return this.openFlag;
  }

  get highlightedSlice(): RadialSlice | null {
    return this.highlighted >= 0 ? (this.slices[this.highlighted] ?? null) : null;
  }

  /** Opens level 1 at screen (x, y). Marking phase for hand / mouse / touch; click for keyboard. */
  open(context: RadialContext, targets: readonly string[], source: RadialSource, x: number, y: number): void {
    if (this.openFlag) this.close(false);
    this.openFlag = true;
    this.context = context;
    this.targets = [...targets];
    this.source = source;
    this.phase = source === 'keyboard' ? 'click' : 'marking';
    this.setLevel(1, null, x, y);
  }

  private setLevel(level: 1 | 2, parent: string | null, x: number, y: number): void {
    this.level = level;
    this.parent = parent;
    this.originX = x;
    this.originY = y;
    const vp = this.editor.viewport;
    this.centreX = clampCentre(x, vp.width);
    this.centreY = clampCentre(y, vp.height);
    const specs = this.host?.slices(this.context, parent, this.targets) ?? [];
    const n = specs.length;
    this.slices = specs.map((s, i) => ({ ...s, angle: (i * TAU) / Math.max(1, n) }));
    this.highlighted = -1;
    this.armed = -1;
    this.armProgress = 0;
    this.chipN = 0;
    this.emitArm();
    this.publish();
  }

  /** Re-reads the enabled flags (undo/redo may change them while the menu is open). */
  refresh(): void {
    if (!this.openFlag || !this.host) return;
    const specs = this.host.slices(this.context, this.parent, this.targets);
    let changed = false;
    for (let i = 0; i < this.slices.length && i < specs.length; i++) {
      if (this.slices[i]!.enabled !== specs[i]!.enabled) {
        this.slices[i] = { ...this.slices[i]!, enabled: specs[i]!.enabled };
        changed = true;
      }
    }
    if (changed) {
      this.slices = this.slices.slice();
      this.publish();
    }
  }

  private resetArm(x: number, y: number, t: number): void {
    this.armT = t;
    this.armX = x;
    this.armY = y;
    this.armProgress = 0;
  }

  /** Marking / scrubbing cursor update (screen px, frame or event time, hand roll). */
  point(x: number, y: number, t: number, twist = 0): PointOutcome {
    if (!this.openFlag) return 'none';
    if (this.phase === 'scrubbing') {
      this.scrubTo(x, y, twist);
      return 'none';
    }
    if (this.phase !== 'marking') return 'none';
    const r = this.tuning.radial;
    const vx = x - this.originX;
    const vy = y - this.originY;
    const d = Math.hypot(vx, vy);
    const next = sliceAt(vx, vy, this.slices.length, this.highlighted, r.deadZonePx);
    if (next !== this.highlighted) {
      this.highlighted = next;
      this.armed = -1;
      this.resetArm(x, y, t);
      this.publish();
    }
    const slice = this.highlightedSlice;
    const hand = this.source === 'hand';
    if (d >= r.escapePx && (hand || !slice || slice.kind === 'command')) {
      this.close(false);
      return 'escape';
    }
    if (!slice || !slice.enabled) {
      this.armProgress = 0;
      this.emitArm();
      return 'none';
    }
    let engage = false;
    if (hand) {
      if (Math.hypot(x - this.armX, y - this.armY) > r.armMovePx) {
        this.resetArm(x, y, t);
        if (this.armed >= 0) {
          this.armed = -1;
          this.publish();
        }
      }
      this.armProgress = r.armMs <= 0 ? 1 : Math.min(1, (t - this.armT) / r.armMs);
      if (this.armProgress >= 1 && this.armed !== this.highlighted) {
        this.armed = this.highlighted;
        this.publish();
        engage = slice.kind !== 'command';
      }
    } else engage = d >= r.pushPx && slice.kind !== 'command';
    this.emitArm();
    if (!engage) return 'none';
    return this.engage(slice, x, y, twist);
  }

  private engage(slice: RadialSlice, x: number, y: number, twist: number): PointOutcome {
    switch (slice.kind) {
      case 'scrub':
        this.beginScrub(slice.id as ScrubId, x, y, twist);
        this.phase = 'scrubbing';
        this.publish();
        return 'scrub';
      case 'submenu':
        this.setLevel(2, slice.id, x, y);
        return 'level';
      case 'drag':
        this.dragOrigin.x = this.originX;
        this.dragOrigin.y = this.originY;
        this.close(false);
        return 'marquee';
      default:
        return 'none';
    }
  }

  /** Release of the marking / scrubbing pinch or button at (x, y). */
  release(x: number, y: number): ReleaseOutcome {
    if (!this.openFlag) return 'closed';
    if (this.phase === 'scrubbing') {
      this.close(true);
      return 'ran';
    }
    if (this.phase !== 'marking') return 'closed';
    const slice = this.highlightedSlice;
    if (this.source === 'hand') {
      if (slice && slice.enabled && slice.kind === 'command' && this.armed === this.highlighted) {
        this.runSlice(slice);
        return 'ran';
      }
      if (Math.hypot(x - this.originX, y - this.originY) < this.tuning.radial.deadZonePx) {
        this.enterClick();
        return 'click';
      }
      this.close(false);
      return 'drop';
    }
    if (!slice) {
      this.enterClick();
      return 'click';
    }
    if (!slice.enabled) {
      this.close(false);
      return 'closed';
    }
    if (slice.kind === 'submenu') {
      // Released on a submenu (not pushed): level 2 centred at the release point, click phase.
      this.phase = 'click';
      this.setLevel(2, slice.id, x, y);
      return 'click';
    }
    return this.activateIndex(this.highlighted);
  }

  private enterClick(): void {
    this.phase = 'click';
    this.highlighted = -1;
    this.armed = -1;
    this.armProgress = 0;
    this.publish();
  }

  /** Click-phase activation (DOM click, hand press on a chip, Enter). */
  activate(id: string): ReleaseOutcome {
    const i = this.slices.findIndex((s) => s.id === id);
    return i < 0 ? 'closed' : this.activateIndex(i);
  }

  private activateIndex(i: number): ReleaseOutcome {
    const slice = this.slices[i];
    if (!slice || !slice.enabled) return 'closed';
    switch (slice.kind) {
      case 'command':
      case 'drag':
        this.runSlice(slice);
        return 'ran';
      case 'scrub':
        this.scrubId = slice.id as ScrubId;
        this.scrubStart = this.scrubValue = this.currentValue(this.scrubId);
        this.scrubInput = this.dragInput(this.scrubId);
        this.phase = 'scrub-latched';
        this.highlighted = i;
        this.latchedT = -1;
        this.emitText(true);
        this.publish();
        return 'latched';
      case 'submenu':
        this.phase = 'click';
        this.setLevel(2, slice.id, this.centreX, this.centreY);
        return 'click';
    }
  }

  private runSlice(slice: RadialSlice): void {
    const info = { context: this.context, source: this.source, targets: this.targets };
    this.close(false);
    this.host?.run(slice.id, info);
    this.onCommand?.(slice.id, info.context);
  }

  /** Click-phase highlight (mouse hover over a chip, keyboard). */
  highlight(i: number): void {
    if (!this.openFlag || this.phase !== 'click' || i === this.highlighted) return;
    this.highlighted = i >= 0 && i < this.slices.length ? i : -1;
    this.publish();
  }

  /** Back to level 1 (Backspace in a submenu). */
  back(): void {
    if (!this.openFlag || this.level !== 2) return;
    this.phase = 'click';
    this.setLevel(1, null, this.centreX, this.centreY);
  }

  /**
   * Keyboard handling while open; returns true when the key was consumed. ←/→ adjust a latched
   * scrub (Shift = fine), Enter commits it, Esc cancels.
   */
  key(key: string, shift: boolean): boolean {
    if (!this.openFlag) return false;
    if (this.phase === 'scrub-latched' || this.phase === 'scrubbing') {
      if (key === 'ArrowLeft' || key === 'ArrowRight') {
        this.nudge(key === 'ArrowRight' ? 1 : -1, shift);
        return true;
      }
      if (key === 'Enter' || key === ' ') {
        this.close(true);
        return true;
      }
      if (key === 'Escape') {
        this.close(false);
        return true;
      }
      return key === 'ArrowUp' || key === 'ArrowDown';
    }
    const n = this.slices.length;
    switch (key) {
      case 'Escape':
      case 'r':
      case 'R':
        this.close(false);
        return true;
      case 'Backspace':
        if (this.level === 2) this.back();
        else this.close(false);
        return true;
      case 'Enter':
      case ' ':
        if (this.phase !== 'click') this.enterClick();
        else if (this.highlighted >= 0) this.activateIndex(this.highlighted);
        return true;
      case 'ArrowUp':
      case 'ArrowRight':
      case 'ArrowDown':
      case 'ArrowLeft': {
        if (!n) return true;
        if (this.phase !== 'click') this.enterClick();
        const step = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1;
        if (this.highlighted < 0) {
          const dir = { ArrowUp: 0, ArrowRight: 0.25, ArrowDown: 0.5, ArrowLeft: 0.75 }[key] * n;
          this.highlight(Math.round(dir) % n);
        } else this.highlight((this.highlighted + step + n) % n);
        return true;
      }
      default: {
        const k = key.charCodeAt(0) - 48;
        if (key.length === 1 && k >= 1 && k <= n) {
          if (this.phase !== 'click') this.enterClick();
          this.highlight(k - 1);
          return true;
        }
        return false;
      }
    }
  }

  /** Closes the menu; a running scrub commits (`commit`) or is cancelled. */
  close(commit: boolean): void {
    if (!this.openFlag) return;
    if (this.scrubbing) {
      if (commit) this.commitScrub();
      else this.cancelScrub();
    }
    this.openFlag = false;
    this.scrubId = null;
    this.highlighted = -1;
    this.armed = -1;
    this.armProgress = 0;
    this.chipN = 0;
    this.emitArm();
    this.latchedT = -1;
    this.slices = [];
    this.targets = [];
    this.store.set(null);
  }

  // ── scrubs (§12.4.5) ──────────────────────────────────────────────────

  /** Starts the latched scrub's drag (next canvas pinch / left drag) from the current value. */
  beginLatchedDrag(x: number, y: number, twist: number, source: RadialSource): void {
    if (!this.openFlag || this.phase !== 'scrub-latched' || !this.scrubId) return;
    this.source = source;
    this.beginScrub(this.scrubId, x, y, twist);
    this.phase = 'scrubbing';
    this.publish();
  }

  private currentValue(id: ScrubId): number {
    if (id === 'opacity') {
      for (const tid of this.targets) {
        const it = this.editor.board.get(tid);
        if (it && !it.locked) return it.opacity;
      }
      return 1;
    }
    if (id === 'zoom') return this.editor.camera.zoom;
    return id === 'scale' ? 1 : 0;
  }

  /** The input a drag scrub of `id` uses: rotate follows the menu's source (hand: `rotateInput`). */
  private dragInput(id: ScrubId): ScrubInput {
    return id === 'rotate' ? (this.source === 'hand' ? this.tuning.radial.rotateInput : 'dial') : 'horizontal';
  }

  private beginScrub(id: ScrubId, x: number, y: number, twist: number): void {
    const ed = this.editor;
    this.scrubId = id;
    this.scrubbing = true;
    this.sx0 = x;
    this.scrubInput = this.dragInput(id);
    const ang = this.scrubInput === 'twist' ? twist : Math.atan2(y - this.centreY, x - this.centreX);
    this.angPrev = ang;
    this.angAcc = 0;
    if (this.phase !== 'scrub-latched') this.scrubStart = this.currentValue(id);
    // A latched drag continues from the current value (cumulative).
    this.base = this.phase === 'scrub-latched' ? this.scrubValue : this.scrubStart;
    if (id === 'zoom') {
      const cam = ed.camera;
      this.zoomWX = this.centreX / cam.zoom + cam.x;
      this.zoomWY = this.centreY / cam.zoom + cam.y;
      ed.motion.stop();
    } else if (!this.ownTx) {
      this.ownTx = true;
      ed.beginTransaction(id === 'opacity' ? 'Opacity' : id === 'scale' ? 'Scale' : 'Rotate');
      if (id === 'opacity') {
        for (const tid of this.targets) {
          const it = ed.board.get(tid);
          if (it && !it.locked) ed.touchItem(tid);
        }
      } else {
        this.session.start(this.targets, null, null);
        this.pivot();
      }
    }
    this.scrubValue = this.base;
    this.emitText(true);
  }

  /** Pivot = centre of the targets' AABB at scrub start; scale limits keep every item in range. */
  private pivot(): void {
    const b = this.editor.board;
    let first = true;
    this.sMin = 0;
    this.sMax = Number.POSITIVE_INFINITY;
    for (const id of this.session.ids) {
      const it = b.get(id);
      if (!it) continue;
      unionRect(this.rect, boxAabb(it, this.tmp), first);
      first = false;
      this.sMin = Math.max(this.sMin, 0.005 / it.scale);
      this.sMax = Math.min(this.sMax, 400 / it.scale);
    }
    this.pivotX = this.rect.x + this.rect.width / 2;
    this.pivotY = this.rect.y + this.rect.height / 2;
  }

  private scrubTo(x: number, y: number, twist: number): void {
    const id = this.scrubId;
    if (!id || !this.scrubbing) return;
    if (id === 'rotate') {
      const ang = this.scrubInput === 'twist' ? twist : Math.atan2(y - this.centreY, x - this.centreX);
      this.angAcc += wrapAngle(ang - this.angPrev);
      this.angPrev = ang;
      this.applyValue(this.base + this.angAcc);
    } else {
      const dx = x - this.sx0;
      this.applyValue(
        id === 'opacity' ? this.base + dx * 0.004 : this.base * Math.exp(dx * (id === 'zoom' ? 0.005 : 0.004)),
      );
    }
  }

  /** Keyboard step: opacity 5 % (1 %), rotate 15° (1°), scale / zoom ×1.1 (×1.01). */
  nudge(dir: number, fine: boolean): void {
    const id = this.scrubId;
    if (!id || !this.openFlag) return;
    if (!this.scrubbing) {
      this.beginScrub(id, this.centreX, this.centreY, 0);
      this.base = this.scrubValue;
    }
    this.scrubInput = 'keys';
    this.latchedT = -1;
    const v = this.scrubValue;
    let next: number;
    if (id === 'opacity') next = v + dir * (fine ? 0.01 : 0.05);
    else if (id === 'rotate') next = v + dir * (fine ? Math.PI / 180 : DETENT);
    else if (id === 'zoom') next = v * Math.pow(1.25, dir);
    else next = v * Math.pow(fine ? 1.01 : 1.1, dir);
    this.base = next;
    this.sx0 = this.centreX;
    this.angAcc = 0;
    this.applyValue(next);
    this.publish();
  }

  private applyValue(raw: number): void {
    const ed = this.editor;
    const id = this.scrubId!;
    switch (id) {
      case 'opacity': {
        const v = clamp(raw, 0.05, 1);
        this.scrubValue = v;
        for (const tid of this.targets) {
          const it = ed.board.get(tid);
          if (it && !it.locked) it.opacity = v;
        }
        ed.board.touch();
        break;
      }
      case 'scale': {
        const s = clamp(raw, this.sMin, this.sMax);
        this.scrubValue = s;
        this.session.similarity(this.pivotX, this.pivotY, this.pivotX, this.pivotY, s, 0);
        break;
      }
      case 'rotate': {
        const r = this.scrubInput === 'keys' ? raw : rotateDetent(raw);
        this.scrubValue = r;
        this.session.similarity(this.pivotX, this.pivotY, this.pivotX, this.pivotY, 1, r);
        break;
      }
      case 'zoom': {
        const z = clamp(raw, 0.02, 32);
        this.scrubValue = z;
        ed.camera.anchor(this.zoomWX, this.zoomWY, this.centreX, this.centreY, z);
        break;
      }
    }
    this.emitText(false);
  }

  private commitScrub(): void {
    this.scrubbing = false;
    if (this.ownTx) {
      this.ownTx = false;
      this.editor.commitTransaction();
    }
    this.session.end();
  }

  private cancelScrub(): void {
    const ed = this.editor;
    this.scrubbing = false;
    if (this.scrubId === 'zoom') ed.camera.anchor(this.zoomWX, this.zoomWY, this.centreX, this.centreY, this.scrubStart);
    else if (this.ownTx) {
      this.ownTx = false;
      ed.cancelTransaction();
    }
    this.session.end();
  }

  /** Commits the running scrub of a latched drag and closes (Done / release). */
  commit(): void {
    this.close(true);
  }

  /** Readout for the scrub value; recomputed only when the displayed number changes. */
  private emitText(force: boolean): void {
    const id = this.scrubId;
    if (!id) return;
    const v = this.scrubValue;
    const key = id === 'rotate' ? Math.round((v * 180) / Math.PI) : Math.round(v * 100);
    if (!force && key === this.textKey) return;
    this.textKey = key;
    const name = id === 'opacity' ? 'Opacity' : id === 'scale' ? 'Scale' : id === 'rotate' ? 'Rotate' : 'Zoom';
    this.lastText = id === 'rotate' ? `${name} ${key > 0 ? '+' : ''}${key}°` : `${name} ${key} %`;
    this.scrubListener?.(this.lastText);
  }

  get scrubText(): string {
    return this.scrubId ? this.lastText : '';
  }

  private publish(): void {
    if (!this.openFlag) return;
    this.emitArm();
    const h = this.highlightedSlice;
    const a = this.armed >= 0 ? this.slices[this.armed] : null;
    this.store.set({
      context: this.context,
      level: this.level,
      parent: this.parent,
      phase: this.phase,
      source: this.source,
      centre: { x: this.centreX, y: this.centreY },
      origin: { x: this.originX, y: this.originY },
      slices: this.slices,
      highlighted: h ? h.id : null,
      armed: a ? a.id : null,
      targets: this.targets,
      scrub: this.scrubId ? { id: this.scrubId, input: this.scrubInput } : null,
    });
  }
}
