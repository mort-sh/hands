import { rectDist } from './math';
import { Store } from './store';

/**
 * Drag dock (docs/TEST_API.md §12.9.1): while a move drag (hand or pointer) has travelled 48 px, the
 * toolbar turns into three drop targets. The chrome measures the target rects once when it appears
 * (`setRects`); hit-testing and arming run here on cached rects (no layout per frame).
 */
export type DockTarget = 'delete' | 'duplicate' | 'back';
export const DOCK_TARGETS: readonly DockTarget[] = ['delete', 'duplicate', 'back'];
/** A move must travel this far (screen px) before the dock appears. */
export const DOCK_MIN_TRAVEL = 48;

export interface DockState {
  visible: boolean;
  hover: DockTarget | null;
  armed: boolean;
}

export class DragDock {
  readonly store = new Store<DockState>({ visible: false, hover: null, armed: false });
  /** Settings (the app replaces this with the persisted `tuning.dock`). */
  settings = { enabled: true, armMs: 250 };
  /** Target rects, viewport px: [l, t, r, b] × 3 in DOCK_TARGETS order (valid when `rectsValid`). */
  private readonly rects = new Float64Array(12);
  private rectsValid = false;
  private active = false;
  private sx = 0;
  private sy = 0;
  private travel = 0;
  private visible = false;
  private hover = -1;
  private hoverT = 0;
  private armed = false;

  /** The drag cursor is over a target (snapping and auto-pan are off meanwhile). */
  get over(): boolean {
    return this.hover >= 0;
  }

  get isVisible(): boolean {
    return this.visible;
  }

  /** Viewport rect of the hovered target into `out`; false when none is hovered. */
  hoverRect(out: { l: number; t: number; r: number; b: number }): boolean {
    if (this.hover < 0 || !this.rectsValid) return false;
    const k = this.hover * 4;
    out.l = this.rects[k]!;
    out.t = this.rects[k + 1]!;
    out.r = this.rects[k + 2]!;
    out.b = this.rects[k + 3]!;
    return true;
  }

  /** Written by the chrome when the dock is laid out (and on resize). */
  setRects(list: readonly { left: number; top: number; right: number; bottom: number }[]): void {
    for (let i = 0; i < 3; i++) {
      const r = list[i];
      if (!r) return;
      this.rects[i * 4] = r.left;
      this.rects[i * 4 + 1] = r.top;
      this.rects[i * 4 + 2] = r.right;
      this.rects[i * 4 + 3] = r.bottom;
    }
    this.rectsValid = true;
  }

  /** A move drag starts with the cursor at (x, y). */
  begin(x: number, y: number): void {
    this.active = true;
    this.sx = x;
    this.sy = y;
    this.travel = 0;
  }

  /**
   * Drag cursor at (x, y), time `t` (hand: frame time; pointer: event time). `magnet`: how far
   * outside a target still counts (hand 24 px, pointer 0).
   */
  update(x: number, y: number, t: number, magnet: number): void {
    if (!this.active) return;
    const d = Math.hypot(x - this.sx, y - this.sy);
    if (d > this.travel) this.travel = d;
    if (!this.visible) {
      if (!this.settings.enabled || this.travel < DOCK_MIN_TRAVEL) return;
      this.visible = true;
      this.rectsValid = false;
      this.publish();
      return;
    }
    let h = -1;
    if (this.rectsValid) {
      let best = magnet;
      for (let i = 0; i < 3; i++) {
        const k = i * 4;
        const dist = rectDist(x, y, this.rects[k]!, this.rects[k + 1]!, this.rects[k + 2]!, this.rects[k + 3]!);
        if (dist <= best) {
          best = dist;
          h = i;
        }
      }
    }
    if (h !== this.hover) {
      this.hover = h;
      this.hoverT = t;
      this.armed = false;
      this.publish();
    }
    if (h >= 0 && !this.armed && t - this.hoverT >= this.settings.armMs) {
      this.armed = true;
      this.publish();
    }
  }

  /** The drag ended; returns the armed target it was released on, or null (a normal drop). */
  end(): DockTarget | null {
    const target = this.armed && this.hover >= 0 ? DOCK_TARGETS[this.hover]! : null;
    this.active = false;
    this.visible = false;
    this.hover = -1;
    this.armed = false;
    this.travel = 0;
    this.publish();
    return target;
  }

  private publish(): void {
    const s = this.store.get();
    const hover = this.hover >= 0 ? DOCK_TARGETS[this.hover]! : null;
    if (s.visible === this.visible && s.hover === hover && s.armed === this.armed) return;
    this.store.set({ visible: this.visible, hover, armed: this.armed });
  }
}
