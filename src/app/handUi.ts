import type { Editor } from '../engine/editor';
import { rectDist } from '../engine/math';
import type { HandUiPort } from '../tracking/hands';
import type { HandTrack } from '../tracking/pipeline';
import type { DominantHand, Tuning } from '../tracking/tuning';

/**
 * Hand cursor → DOM chrome (docs/TEST_API.md §12.2). The hand that is over the chrome drives a
 * synthetic mouse-type pointer: hover (with magnetism and hysteresis), press, drag (sliders, the
 * PiP, scroll regions) and click — real DOM events, so every Radix control works unchanged.
 *
 * Latency: chrome rects are measured into a cache only when the DOM changed; over the canvas a
 * frame costs a loop over cached rects (no DOM access, no allocation). `elementFromPoint` runs at
 * most once per frame and only inside a chrome surface.
 */

/** Pointer id of the hand pointer. Never reaches the native pointer-capture API (see shim). */
export const HAND_POINTER_ID = 0x48414e44;

const INTERACTIVE =
  'button, a[href], input:not([type="hidden"]):not([type="file"]), select, textarea, [role="button"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="tab"], [role="switch"], [role="checkbox"], [role="slider"], [role="combobox"], [cmdk-item], [data-hand-target]';
const SURFACE =
  '.island, [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper], [data-sonner-toast], [data-hand-surface]';
/** Open modal dialogs (our dialogs are all modal; popovers also use role=dialog but are not). */
const MODAL = '[data-slot="dialog-content"][data-state="open"], [role="alertdialog"][data-state="open"]';
const POPPER = '[data-radix-popper-content-wrapper], [role="menu"], [role="listbox"]';
const OBSERVED = ['class', 'style', 'data-state', 'hidden', 'disabled', 'aria-hidden', 'aria-disabled', 'data-disabled', 'data-placement', 'open', 'inert'];

const LAYER_BASE = 0;
const LAYER_POPPER = 1;
const LAYER_MODAL = 2;
const LAYER_NAMES = ['base', 'popper', 'modal'] as const;

/** A neighbour takes the target over only by being at least this much nearer (px). */
export const MAGNET_SWITCH_PX = 8;
/** The current target is kept up to this multiple of the magnet radius. */
export const MAGNET_HOLD_FACTOR = 1.5;

/** What the ownership rules read of a hand. */
export interface OwnerCandidate {
  id: number;
  handedness: 'Left' | 'Right';
  active: boolean;
  /** uiCursor over the chrome (implies present). */
  overChrome: boolean;
}

/**
 * UI-pointer owner when no press is in progress (pure; §12.2.3). Candidates are the active hands
 * over the chrome. A set dominant hand owns whenever it is a candidate. Otherwise the current
 * owner keeps the pointer while it stays over the chrome — a second hand drifting over the bars
 * never steals it (hand-over is by pinching, `mayTakeOver`) — and a free pointer goes to the
 * candidate with the lower track id.
 */
export function pickOwner<T extends OwnerCandidate>(cur: T | null, tracks: readonly T[], dominant: DominantHand): T | null {
  let first: T | null = null;
  let dom: T | null = null;
  for (const tr of tracks) {
    if (!tr.active || !tr.overChrome) continue;
    if (!first || tr.id < first.id) first = tr;
    if (dominant !== 'either' && tr.handedness === dominant && (!dom || tr === cur || (dom !== cur && tr.id < dom.id))) dom = tr;
  }
  if (dom) return dom;
  if (cur && cur.active && cur.overChrome) return cur;
  return first;
}

/**
 * A new index pinch over the chrome by a hand that does not own the pointer takes it over (and
 * presses), unless a dominant hand is set and the owner is that hand (pure; §12.2.3).
 */
export function mayTakeOver(tr: OwnerCandidate, owner: OwnerCandidate | null, dominant: DominantHand): boolean {
  return tr !== owner && (dominant === 'either' || !owner || owner.handedness !== dominant);
}

/**
 * Magnet hysteresis (pure; unit-tested). `cur` = current target index (−1 none) and its distance;
 * `exact` = index of the control exactly under the cursor (−1 none); `near` = nearest control within
 * reach and its distance. Returns the index to target, or −1.
 */
export function pickTarget(cur: number, curDist: number, exact: number, near: number, nearDist: number, magnet: number): number {
  if (exact >= 0) return exact;
  if (cur >= 0 && curDist <= magnet * MAGNET_HOLD_FACTOR) {
    if (near >= 0 && near !== cur && nearDist <= magnet && nearDist + MAGNET_SWITCH_PX <= curDist) return near;
    return cur;
  }
  return near >= 0 && nearDist <= magnet ? near : -1;
}

// ── pointer-capture shim (installed once) ──────────────────────────────
let captureEl: Element | null = null;
let shimInstalled = false;
function installCaptureShim(): void {
  if (shimInstalled || typeof Element === 'undefined') return;
  shimInstalled = true;
  const proto = Element.prototype;
  const set = proto.setPointerCapture;
  const release = proto.releasePointerCapture;
  const has = proto.hasPointerCapture;
  proto.setPointerCapture = function (this: Element, id: number) {
    // The capturing element IS `this` (it called setPointerCapture on itself).
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    if (id === HAND_POINTER_ID) captureEl = this;
    else set.call(this, id);
  };
  proto.releasePointerCapture = function (this: Element, id: number) {
    if (id === HAND_POINTER_ID) {
      if (captureEl === this) captureEl = null;
    } else release.call(this, id);
  };
  proto.hasPointerCapture = function (this: Element, id: number) {
    return id === HAND_POINTER_ID ? captureEl === this : has.call(this, id);
  };
}

export interface ChromeTarget {
  testid: string | null;
  role: string;
  name: string;
  layer: 'base' | 'popper' | 'modal';
  rect: { x: number; y: number; width: number; height: number };
}

function roleOf(el: Element): string {
  const r = el.getAttribute('role');
  if (r) return r;
  const tag = el.tagName;
  if (tag === 'BUTTON') return 'button';
  if (tag === 'A') return 'link';
  if (tag === 'INPUT') return (el as HTMLInputElement).type === 'checkbox' ? 'checkbox' : 'textbox';
  if (tag === 'TEXTAREA') return 'textbox';
  if (tag === 'SELECT') return 'combobox';
  return el.hasAttribute('cmdk-item') ? 'option' : 'generic';
}

function nameOf(el: Element): string {
  const label = el.getAttribute('aria-label');
  if (label) return label;
  const by = el.getAttribute('aria-labelledby');
  if (by) {
    const t = document.getElementById(by)?.textContent?.trim();
    if (t) return t;
  }
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

/** Controls that need keyboard focus to work after a press (typing goes there). */
export const TEXT_ENTRY =
  'input:not([type=button]):not([type=submit]):not([type=reset]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=color]), textarea, select, [contenteditable="true"], [role=textbox], [role=searchbox], [role=spinbutton]';

/**
 * Keyboard focus after a hand press (§12.2.5): only text-entry controls take it, so typing follows
 * the hand. A hand press on a button, switch, tab, menu item or slider leaves focus where it was
 * (like a mouse click in Safari): no focus ring on it, Space / Enter cannot re-trigger it, and its
 * tooltip cannot reopen on focus. Focus that Radix hands back to a chrome button after a
 * hand-driven menu or dialog closes is released too (ui/focusReturn.ts).
 */
function focusOnPress(el: Element): void {
  const f = el.closest(TEXT_ENTRY);
  if (f instanceof HTMLElement && !(f as HTMLInputElement).disabled) f.focus({ preventScroll: true });
}

/** Dwell may click it: not sliders / drag grips (`data-hand-target`) and not text fields. */
function dwellable(el: Element): boolean {
  if (el.hasAttribute('data-hand-target') || el.getAttribute('role') === 'slider' || el.getAttribute('role') === 'textbox') return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || (el as HTMLElement).isContentEditable) return false;
  return tag !== 'INPUT' || (el as HTMLInputElement).type === 'checkbox' || (el as HTMLInputElement).type === 'radio';
}

function testidOf(el: Element): string | null {
  return el.getAttribute('data-testid') ?? el.closest('[data-testid]')?.getAttribute('data-testid') ?? null;
}

function layerOf(el: Element): number {
  if (el.closest(MODAL)) return LAYER_MODAL;
  if (el.closest(POPPER)) return LAYER_POPPER;
  return LAYER_BASE;
}

export class HandUi implements HandUiPort {
  // ── rect cache ─────────────────────────────────────────────────────────
  private dirty = true;
  private lastBuild = -1e9;
  private ctl: Element[] = [];
  private ctlR = new Float64Array(4 * 64);
  private ctlL = new Uint8Array(64);
  private surfR = new Float64Array(4 * 64);
  private nSurf = 0;
  private popperOpen = false;
  /** A modal dialog is open (the whole viewport is chrome; presses outside it are swallowed). */
  modal = false;
  /** An open layer blocks outside pointer events (e.g. a select list): whole viewport is chrome. */
  private blocking = false;
  // ── UI pointer ─────────────────────────────────────────────────────────
  private owner: HandTrack | null = null;
  private target = -1;
  private targetEl: Element | null = null;
  private targetSince = 0;
  private prevTargetEl: Element | null = null;
  // ── dwell to click (§12.9.2) ──
  private dwellEl: Element | null = null;
  private dwellT0 = 0;
  private dwellX = 0;
  private dwellY = 0;
  private dwellP = -1;
  /** Just dwell-clicked: no new dwell until the cursor leaves it or moves 24 px. */
  private dwellBlock: Element | null = null;
  private dwellBlockX = 0;
  private dwellBlockY = 0;
  /** Element the pointer is "over" for over/out events. */
  private overEl: Element | null = null;
  /**
   * Hand frames left on which a "pointer moved away" `pointermove` is repeated after a leave: a
   * Radix tooltip arms its grace-area check in an effect after the leave, so the immediate move can
   * come too early; the repeats on the next frames (≈ 100 ms at 30 fps) close it for certain.
   */
  private trail = 0;
  private trailX = -1;
  private trailY = -1;
  private lastX = -1;
  private lastY = -1;
  // ── press ──────────────────────────────────────────────────────────────
  private pressTrack: HandTrack | null = null;
  private pressEl: Element | null = null;
  private pressPrevented = false;
  /** uiCursor at the press (viewport px): origin of the scroll / click-slop travel — NOT the dispatch
   * point, which is clamped into the target's (cached) rect and would count a magnet offset or a
   * moving container as travel. */
  private pressX = 0;
  private pressY = 0;
  private scrollEl: HTMLElement | null = null;
  private scrollAxis: 0 | 1 = 1;
  private scroll0 = 0;
  private scrolling = false;
  private cancelled = false;
  // ── exposed state ──────────────────────────────────────────────────────
  private targetInfo: { testid: string | null; role: string; name: string } | null = null;
  private readonly ring: HTMLDivElement;
  private observer: MutationObserver;
  private readonly offs: (() => void)[] = [];
  /** A hand click happened (coach). */
  onClick: ((testid: string | null) => void) | null = null;

  constructor(
    private readonly editor: Editor,
    private readonly tuning: Tuning,
  ) {
    installCaptureShim();
    const ring = document.createElement('div');
    ring.className = 'hand-target-ring';
    ring.dataset.testid = 'hand-target-ring';
    ring.dataset.handStatic = '';
    ring.setAttribute('aria-hidden', 'true');
    ring.hidden = true;
    document.body.appendChild(ring);
    this.ring = ring;
    this.observer = new MutationObserver((records) => {
      if (this.dirty) return;
      for (const r of records) {
        const n = r.target instanceof Element ? r.target : r.target.parentElement;
        if (n && n.closest('[data-hand-static]')) continue;
        this.dirty = true;
        return;
      }
    });
    this.observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: OBSERVED });
    const mark = () => {
      this.dirty = true;
    };
    const opts = { capture: true, passive: true } as const;
    window.addEventListener('resize', mark);
    document.addEventListener('scroll', mark, opts);
    document.addEventListener('animationend', mark, opts);
    document.addEventListener('transitionend', mark, opts);
    this.offs.push(() => {
      window.removeEventListener('resize', mark);
      document.removeEventListener('scroll', mark, opts);
      document.removeEventListener('animationend', mark, opts);
      document.removeEventListener('transitionend', mark, opts);
    });
  }

  dispose(): void {
    this.reset();
    this.observer.disconnect();
    for (const off of this.offs.splice(0)) off();
    this.ring.remove();
  }

  // ── cache ──────────────────────────────────────────────────────────────

  private ensureCache(force = false): void {
    if (!this.dirty && !force) return;
    const now = performance.now();
    if (!force && now - this.lastBuild < 8) return;
    this.lastBuild = now;
    this.dirty = false;
    const els = document.querySelectorAll(INTERACTIVE);
    const ctl = this.ctl;
    ctl.length = 0;
    let n = 0;
    for (const el of els) {
      if (!this.eligible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      if (n >= this.ctlL.length) this.growCtl();
      this.ctlR[n * 4] = r.left;
      this.ctlR[n * 4 + 1] = r.top;
      this.ctlR[n * 4 + 2] = r.right;
      this.ctlR[n * 4 + 3] = r.bottom;
      this.ctlL[n] = layerOf(el);
      ctl.push(el);
      n++;
    }
    let s = 0;
    const m = this.tuning.handUi.magnetPx;
    this.popperOpen = false;
    for (const el of document.querySelectorAll(SURFACE)) {
      if (el.closest('[inert],[aria-hidden="true"]')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      if (el.closest(POPPER)) this.popperOpen = true;
      s = this.pushSurf(s, r.left, r.top, r.right, r.bottom);
    }
    for (let i = 0; i < n; i++) {
      s = this.pushSurf(s, this.ctlR[i * 4]! - m, this.ctlR[i * 4 + 1]! - m, this.ctlR[i * 4 + 2]! + m, this.ctlR[i * 4 + 3]! + m);
    }
    this.nSurf = s;
    this.modal = !!document.querySelector(MODAL);
    this.blocking = !this.modal && document.body.style.pointerEvents === 'none';
    // The cached target index moved with the rebuild.
    this.target = this.targetEl ? ctl.indexOf(this.targetEl) : -1;
    if (this.target < 0 && this.targetEl) this.setTarget(-1, 0);
    else if (this.targetEl) this.placeRing();
  }

  private eligible(el: Element): boolean {
    if (el instanceof HTMLCanvasElement) return false;
    if ((el as HTMLButtonElement).disabled) return false;
    if (el.getAttribute('aria-disabled') === 'true' || el.hasAttribute('data-disabled')) return false;
    return !el.closest('[inert],[aria-hidden="true"],[hidden],[data-hand-static]');
  }

  private growCtl(): void {
    const r = new Float64Array(this.ctlR.length * 2);
    r.set(this.ctlR);
    this.ctlR = r;
    const l = new Uint8Array(this.ctlL.length * 2);
    l.set(this.ctlL);
    this.ctlL = l;
  }

  private pushSurf(s: number, l: number, t: number, r: number, b: number): number {
    if ((s + 1) * 4 > this.surfR.length) {
      const g = new Float64Array(this.surfR.length * 2);
      g.set(this.surfR);
      this.surfR = g;
    }
    this.surfR[s * 4] = l;
    this.surfR[s * 4 + 1] = t;
    this.surfR[s * 4 + 2] = r;
    this.surfR[s * 4 + 3] = b;
    return s + 1;
  }

  /** Is (x, y) over the chrome? Cached rects only. */
  private overChrome(x: number, y: number): boolean {
    if (this.modal || this.blocking) return true;
    const s = this.surfR;
    for (let i = 0; i < this.nSurf; i++) {
      const k = i * 4;
      if (x >= s[k]! && y >= s[k + 1]! && x <= s[k + 2]! && y <= s[k + 3]!) return true;
    }
    return false;
  }

  /** For the test API: the cached controls (rebuilt first if stale). */
  targets(): ChromeTarget[] {
    this.ensureCache(this.dirty);
    return this.ctl.map((el, i) => ({
      testid: testidOf(el),
      role: roleOf(el),
      name: nameOf(el),
      layer: LAYER_NAMES[this.ctlL[i]!]!,
      rect: { x: this.ctlR[i * 4]!, y: this.ctlR[i * 4 + 1]!, width: this.ctlR[i * 4 + 2]! - this.ctlR[i * 4]!, height: this.ctlR[i * 4 + 3]! - this.ctlR[i * 4 + 1]! },
    }));
  }

  /** For `getState().handUi`. */
  get state() {
    return {
      handId: this.owner ? this.owner.id : null,
      over: !!this.owner?.overChrome,
      target: this.targetInfo,
      pressed: this.pressTrack !== null,
      captured: this.pressTrack !== null && captureEl !== null,
      scrolling: this.scrolling,
      modal: this.modal,
      dwell: this.dwellP >= 0 ? this.dwellP : null,
    };
  }

  // ── frame ──────────────────────────────────────────────────────────────

  update(t: number, tracks: readonly HandTrack[]): void {
    const ed = this.editor;
    if (this.trail > 0) {
      this.trail--;
      this.fire(document.documentElement, 'pointermove', this.trailX, this.trailY, 0);
    }
    if (!this.tuning.handUi.enabled || ed.paused || ed.pointerActive) {
      if (this.owner || this.pressTrack || this.targetEl) this.reset();
      for (const tr of tracks) {
        tr.overChrome = false;
        tr.uiTarget = false;
        tr.snapOn = false;
        if (!tr.index.engaged) tr.uiCaptured = false;
        if (!tr.middle.engaged) tr.middleSwallowed = false;
      }
      ed.chromeModal = false;
      return;
    }
    let any = false;
    for (const tr of tracks) if (tr.active) any = true;
    if (!any) {
      if (this.owner || this.pressTrack || this.targetEl) this.reset();
      return;
    }
    this.ensureCache();
    ed.chromeModal = this.modal || this.blocking;

    // Over-chrome per hand. A hand dragging on the canvas is not "over" the chrome until it lets go.
    for (const tr of tracks) {
      if (!tr.active) continue;
      if (tr.uiCaptured && !tr.index.engaged && tr !== this.pressTrack) tr.uiCaptured = false;
      if (tr.middleSwallowed && !tr.middle.engaged) tr.middleSwallowed = false;
      const inCanvasGesture = (tr.index.engaged && !tr.index.down && !tr.uiCaptured) || (tr.middle.engaged && !tr.middle.down && !tr.middleSwallowed);
      // The owner's current target keeps it "over" the chrome out to the hysteresis radius
      // (1.5 × magnet), so keeping a target never needs a cursor that is outside every surface.
      tr.overChrome =
        tr.present && !inCanvasGesture && (this.overChrome(tr.uiX, tr.uiY) || (tr === this.owner && this.target >= 0 && this.withinKeep(this.target, tr.uiX, tr.uiY)));
      tr.uiTarget = false;
      tr.snapOn = false;
    }

    // A press in progress.
    const p = this.pressTrack;
    if (p) {
      if (!p.active) this.cancelPress();
      else if (p.index.up || !p.index.engaged) this.release(p);
      else this.pressMove(p);
    }

    // Owner (§12.2.3): the pressing hand; else see pickOwner.
    if (!this.pressTrack) this.setOwner(pickOwner(this.owner, tracks, this.tuning.dominantHand));

    // New pinches: over the chrome they belong to it (pressed by the owner, swallowed otherwise).
    for (const tr of tracks) {
      if (!tr.active || !tr.present) continue;
      if (tr.middle.down && tr.overChrome) tr.middleSwallowed = true;
      if (!tr.index.down) continue;
      if (tr.overChrome) {
        tr.uiCaptured = true;
        if (this.pressTrack) continue;
        // Hand-over: a pinch by the other hand over the chrome takes the pointer and presses,
        // unless a dominant hand is set and the owner is that hand.
        if (mayTakeOver(tr, this.owner, this.tuning.dominantHand)) {
          this.setOwner(tr);
          this.hover(tr, t);
        }
        if (tr === this.owner) this.press(tr, t);
      } else if (this.popperOpen) {
        // Like a mouse press outside an open menu: it closes, and the pinch also reaches the board.
        this.fire(document.body, 'pointerdown', tr.uiX, tr.uiY, 1);
        this.fire(document.body, 'pointerup', tr.uiX, tr.uiY, 0);
      }
    }

    // Hover targeting for the owner.
    const o = this.owner;
    if (o && !this.pressTrack) {
      if (o.overChrome) this.hover(o, t);
      else this.leave(o.uiX, o.uiY);
    }
    this.updateDwell(t, tracks);
    if (this.owner && this.targetEl) this.owner.uiTarget = true;
    if (this.pressTrack) this.pressTrack.uiTarget = true;
    // The targeted control's rect: the hand layer keeps the cursor off its glyph (§12.8).
    const st = this.pressTrack ?? (this.targetEl ? this.owner : null);
    const i = this.target;
    if (st && i >= 0 && i < this.ctl.length) st.setSnap(this.ctlR[i * 4]!, this.ctlR[i * 4 + 1]!, this.ctlR[i * 4 + 2]!, this.ctlR[i * 4 + 3]!);
  }

  /** Changes the owner; the old owner's hover target is left (out events, ring hidden). */
  private setOwner(o: HandTrack | null): void {
    if (o === this.owner) return;
    const old = this.owner;
    if (old) this.leave(old.present ? old.uiX : -1, old.present ? old.uiY : -1);
    this.owner = o;
  }

  reset(): void {
    if (this.pressTrack) this.cancelPress();
    this.leave();
    this.owner = null;
    this.ring.hidden = true;
  }

  // ── hover ──────────────────────────────────────────────────────────────

  private hover(o: HandTrack, t: number): void {
    const x = o.uiX;
    const y = o.uiY;
    const hit = document.elementFromPoint(x, y);
    let exact = -1;
    if (hit) {
      const c = hit.closest(INTERACTIVE);
      if (c) exact = this.ctl.indexOf(c);
    }
    // Magnet: nearest control in the layer under the cursor.
    const layer = hit ? layerOf(hit) : LAYER_BASE;
    let near = -1;
    let nearD = Number.POSITIVE_INFINITY;
    let curD = Number.POSITIVE_INFINITY;
    const R = this.ctlR;
    for (let i = 0; i < this.ctl.length; i++) {
      const k = i * 4;
      const d = rectDist(x, y, R[k]!, R[k + 1]!, R[k + 2]!, R[k + 3]!);
      if (i === this.target) curD = d;
      if (this.ctlL[i] !== layer) continue;
      if (d < nearD) {
        nearD = d;
        near = i;
      }
    }
    const next = pickTarget(this.target, curD, exact, near, nearD, this.tuning.handUi.magnetPx);
    if (next !== this.target) this.setTarget(next, t);
    // Hover events: over/out on change, one move per frame when the cursor moved.
    const el = this.targetEl ?? (hit && !(hit instanceof HTMLCanvasElement) ? hit : null);
    const px = this.dispatchX(x);
    const py = this.dispatchY(y);
    if (el !== this.overEl) {
      if (this.overEl) {
        this.fire(this.overEl, 'pointerout', px, py, 0, el);
        this.fire(this.overEl, 'pointerleave', px, py, 0, el, false);
        this.mouse(this.overEl, 'mouseout', px, py, 0, el);
      }
      if (el) {
        this.fire(el, 'pointerover', px, py, 0, this.overEl);
        this.fire(el, 'pointerenter', px, py, 0, this.overEl, false);
        this.mouse(el, 'mouseover', px, py, 0, this.overEl);
      }
      this.overEl = el;
    }
    if (el && (Math.abs(px - this.lastX) >= 1 || Math.abs(py - this.lastY) >= 1)) {
      this.lastX = px;
      this.lastY = py;
      this.fire(el, 'pointermove', px, py, 0);
      this.mouse(el, 'mousemove', px, py, 0);
    }
  }

  private setTarget(i: number, t: number): void {
    const el = i >= 0 ? this.ctl[i]! : null;
    if (this.targetEl) this.targetEl.removeAttribute('data-hand-hover');
    this.prevTargetEl = this.targetEl;
    this.target = i;
    this.targetEl = el;
    this.targetSince = t;
    if (el) {
      el.setAttribute('data-hand-hover', 'true');
      this.targetInfo = { testid: testidOf(el), role: roleOf(el), name: nameOf(el) };
      this.ring.dataset.targetTestid = this.targetInfo.testid ?? '';
      const radius = getComputedStyle(el).borderRadius;
      this.ring.style.borderRadius = radius;
      this.placeRing();
      this.ring.hidden = false;
    } else {
      this.targetInfo = null;
      this.ring.hidden = true;
      this.ring.dataset.targetTestid = '';
    }
  }

  private placeRing(): void {
    const i = this.target;
    if (i < 0) return;
    const R = this.ctlR;
    const s = this.ring.style;
    s.transform = `translate(${R[i * 4]!}px, ${R[i * 4 + 1]!}px)`;
    s.width = `${R[i * 4 + 2]! - R[i * 4]!}px`;
    s.height = `${R[i * 4 + 3]! - R[i * 4 + 1]!}px`;
  }

  /**
   * The hand left the hovered element: out / leave events there, then one `pointermove` at the
   * hand's current position (−1, −1 when it is gone) on the document element — what a real mouse
   * produces when it moves on. Document-level hover tracking (Radix tooltip / submenu grace areas)
   * only closes on such a move; without it a tooltip opened by the hand stayed open forever once
   * the hand moved over the canvas, where the hand UI dispatches nothing (§12.2.3).
   */
  private leave(x = -1, y = -1): void {
    if (this.overEl) {
      this.fire(this.overEl, 'pointerout', this.lastX, this.lastY, 0, null);
      this.fire(this.overEl, 'pointerleave', this.lastX, this.lastY, 0, null, false);
      this.mouse(this.overEl, 'mouseout', this.lastX, this.lastY, 0, null);
      this.overEl = null;
      this.fire(document.documentElement, 'pointermove', x, y, 0);
      this.trail = 3;
      this.trailX = x;
      this.trailY = y;
    }
    if (this.targetEl) this.setTarget(-1, 0);
    this.lastX = this.lastY = -1;
  }

  /** The dispatch point: the cursor if inside the target, else the nearest point inside it (2 px in). */
  private dispatchX(x: number): number {
    const i = this.target;
    if (i < 0) return x;
    const l = this.ctlR[i * 4]! + 2;
    const r = this.ctlR[i * 4 + 2]! - 2;
    return x < l ? Math.min(l, r) : x > r ? Math.max(l, r) : x;
  }
  private dispatchY(y: number): number {
    const i = this.target;
    if (i < 0) return y;
    const t = this.ctlR[i * 4 + 1]! + 2;
    const b = this.ctlR[i * 4 + 3]! - 2;
    return y < t ? Math.min(t, b) : y > b ? Math.max(t, b) : y;
  }

  // ── dwell to click ─────────────────────────────────────────────────────

  /**
   * An open hand (no pinch) that keeps its uiCursor within 12 px on the same target for
   * `handUi.dwellMs` of frame time clicks it (accessibility, §12.9.2). Never on sliders / grips
   * (`data-hand-target`), text fields, or while pressing. Refractory until the cursor leaves the
   * clicked control or moves 24 px.
   */
  private updateDwell(t: number, tracks: readonly HandTrack[]): void {
    for (const tr of tracks) if (tr.dwell >= 0) tr.dwell = -1;
    const ms = this.tuning.handUi.dwellMs;
    const o = this.owner;
    const el = this.targetEl;
    if (ms <= 0 || !o || !el || this.pressTrack || !o.present || o.index.engaged || o.middle.engaged || !dwellable(el)) {
      this.dwellEl = null;
      this.dwellP = -1;
      if (!el || el !== this.dwellBlock) this.dwellBlock = null;
      return;
    }
    const x = o.uiX;
    const y = o.uiY;
    if (this.dwellBlock) {
      if (el === this.dwellBlock && Math.hypot(x - this.dwellBlockX, y - this.dwellBlockY) <= 24) {
        this.dwellP = -1;
        return;
      }
      this.dwellBlock = null;
    }
    if (el !== this.dwellEl || Math.hypot(x - this.dwellX, y - this.dwellY) > 12) {
      this.dwellEl = el;
      this.dwellT0 = t;
      this.dwellX = x;
      this.dwellY = y;
    }
    const p = Math.min(1, (t - this.dwellT0) / ms);
    this.dwellP = p;
    o.dwell = p;
    if (p < 1) return;
    // Click at the cursor: the full press / release sequence of a hand click, without a drag.
    this.editor.interruptHands();
    const px = this.dispatchX(x);
    const py = this.dispatchY(y);
    if (this.fire(el, 'pointerdown', px, py, 1) && this.mouse(el, 'mousedown', px, py, 1)) {
      focusOnPress(el);
    }
    this.fire(el, 'pointerup', px, py, 0);
    this.mouse(el, 'mouseup', px, py, 0);
    this.mouse(el, 'click', px, py, 0);
    this.onClick?.(testidOf(el));
    this.dwellBlock = el;
    this.dwellBlockX = x;
    this.dwellBlockY = y;
    this.dwellEl = null;
    this.dwellP = -1;
    o.dwell = -1;
  }

  // ── press ──────────────────────────────────────────────────────────────

  private press(tr: HandTrack, t: number): void {
    // A hand press on the chrome is a new action: the suspended canvas drag is over (§12.3.1).
    this.editor.interruptHands();
    // The target hovered when the user aimed (before the closing fingers moved the cursor).
    let el = this.targetEl;
    if (this.targetSince > tr.aimT && this.prevTargetEl?.isConnected && this.eligible(this.prevTargetEl)) {
      el = this.prevTargetEl;
      this.setTarget(this.ctl.indexOf(el), t);
    }
    const x = this.dispatchX(tr.uiX);
    const y = this.dispatchY(tr.uiY);
    if (!el) {
      // No control: a press on a surface body (it may still scroll); on a modal backdrop nothing.
      const hit = document.elementFromPoint(tr.uiX, tr.uiY);
      if (!hit || hit instanceof HTMLCanvasElement || hit.matches('[data-slot="dialog-overlay"]') || !hit.closest(SURFACE)) {
        this.pressTrack = tr;
        this.pressEl = null;
        this.pressX = tr.uiX;
        this.pressY = tr.uiY;
        this.scrollEl = null;
        this.scrolling = false;
        this.cancelled = true;
        return;
      }
      el = hit;
    }
    this.pressTrack = tr;
    this.pressEl = el;
    this.pressX = tr.uiX;
    this.pressY = tr.uiY;
    this.scrolling = false;
    this.cancelled = false;
    captureEl = null;
    el.setAttribute('data-hand-active', 'true');
    this.ring.classList.add('hand-target-ring--pressed');
    this.pressPrevented = !this.fire(el, 'pointerdown', x, y, 1);
    if (!this.pressPrevented && this.mouse(el, 'mousedown', x, y, 1)) {
      focusOnPress(el);
    }
    this.scrollEl = captureEl ? null : this.findScroller(el);
    this.lastX = x;
    this.lastY = y;
  }

  private findScroller(el: Element): HTMLElement | null {
    for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
      if (!(n instanceof HTMLElement)) continue;
      const cs = getComputedStyle(n);
      if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && n.scrollHeight > n.clientHeight + 1) {
        this.scrollAxis = 1;
        return n;
      }
      if ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && n.scrollWidth > n.clientWidth + 1) {
        this.scrollAxis = 0;
        return n;
      }
    }
    return null;
  }

  private pressMove(tr: HandTrack): void {
    const x = tr.uiX;
    const y = tr.uiY;
    if (this.cancelled && !this.scrolling) return;
    const sc = this.scrollEl;
    if (sc) {
      const slop = this.tuning.handUi.scrollSlopPx;
      const d = this.scrollAxis === 1 ? y - this.pressY : x - this.pressX;
      if (!this.scrolling && Math.abs(d) > slop) {
        this.scrolling = true;
        this.scroll0 = this.scrollAxis === 1 ? sc.scrollTop : sc.scrollLeft;
        if (this.pressEl && !this.cancelled) {
          this.fire(this.pressEl, 'pointercancel', x, y, 0);
          this.pressEl.removeAttribute('data-hand-active');
        }
        this.cancelled = true;
      }
      if (this.scrolling) {
        const v = this.scroll0 - (d - Math.sign(d) * slop);
        if (this.scrollAxis === 1) sc.scrollTop = v;
        else sc.scrollLeft = v;
        return;
      }
    }
    const el = captureEl ?? this.pressEl;
    if (!el) return;
    if (Math.abs(x - this.lastX) < 1 && Math.abs(y - this.lastY) < 1) return;
    this.lastX = x;
    this.lastY = y;
    this.fire(el, 'pointermove', x, y, 1);
    if (!this.pressPrevented) this.mouse(el, 'mousemove', x, y, 1);
  }

  private release(tr: HandTrack): void {
    const el = this.pressEl;
    // The drop point is the last closed frame (no smear while the fingers open).
    const vw = this.editor.viewport.width;
    const vh = this.editor.viewport.height;
    const x = Math.min(vw - 1, Math.max(0, tr.index.holdX));
    const y = Math.min(vh - 1, Math.max(0, tr.index.holdY));
    const cap = captureEl;
    if (el && !this.cancelled) {
      const upEl = cap ?? el;
      this.fire(upEl, 'pointerup', x, y, 0);
      if (!this.pressPrevented) this.mouse(upEl, 'mouseup', x, y, 0);
      const travel = Math.hypot(x - this.pressX, y - this.pressY);
      const stillOn = this.overChrome(x, y) && this.hitsPressed(el, x, y);
      if ((!cap || cap === el) && el.matches(INTERACTIVE) && (travel <= this.tuning.handUi.clickSlopPx || stillOn)) {
        this.mouse(el, 'click', x, y, 0);
        this.onClick?.(testidOf(el));
      }
    }
    this.endPress(tr);
  }

  /** The pressed control is still the one under (or magnet-near) the release point. */
  private hitsPressed(el: Element, x: number, y: number): boolean {
    const i = this.ctl.indexOf(el);
    if (i < 0) return false;
    return this.withinKeep(i, x, y);
  }

  /** (x, y) is within the hysteresis radius (1.5 × magnet) of cached control `i`. */
  private withinKeep(i: number, x: number, y: number): boolean {
    if (i >= this.ctl.length) return false;
    const R = this.ctlR;
    return rectDist(x, y, R[i * 4]!, R[i * 4 + 1]!, R[i * 4 + 2]!, R[i * 4 + 3]!) <= this.tuning.handUi.magnetPx * MAGNET_HOLD_FACTOR;
  }

  private cancelPress(): void {
    const tr = this.pressTrack;
    if (this.pressEl && !this.cancelled) this.fire(captureEl ?? this.pressEl, 'pointercancel', this.lastX, this.lastY, 0);
    if (tr) this.endPress(tr);
  }

  private endPress(tr: HandTrack): void {
    this.pressEl?.removeAttribute('data-hand-active');
    this.ring.classList.remove('hand-target-ring--pressed');
    this.pressEl = null;
    this.pressTrack = null;
    this.scrollEl = null;
    this.scrolling = false;
    this.cancelled = false;
    captureEl = null;
    tr.uiCaptured = false;
  }

  // ── events ─────────────────────────────────────────────────────────────

  /** Dispatches a hand PointerEvent; returns false when a handler called preventDefault. */
  private fire(el: Element, type: string, x: number, y: number, buttons: number, related: Element | null = null, bubbles = true): boolean {
    return el.dispatchEvent(
      new PointerEvent(type, {
        bubbles,
        cancelable: true,
        composed: true,
        clientX: x,
        clientY: y,
        screenX: x,
        screenY: y,
        button: type === 'pointermove' || type === 'pointerover' || type === 'pointerout' ? -1 : 0,
        buttons,
        pointerId: HAND_POINTER_ID,
        pointerType: 'mouse',
        isPrimary: true,
        width: 1,
        height: 1,
        pressure: buttons ? 0.5 : 0,
        relatedTarget: related,
        view: window,
      }),
    );
  }

  private mouse(el: Element, type: string, x: number, y: number, buttons: number, related: Element | null = null): boolean {
    return el.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        composed: true,
        clientX: x,
        clientY: y,
        screenX: x,
        screenY: y,
        button: 0,
        buttons,
        detail: type === 'click' || type === 'mousedown' || type === 'mouseup' ? 1 : 0,
        relatedTarget: related,
        view: window,
      }),
    );
  }
}
