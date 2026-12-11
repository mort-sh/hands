import type { Item } from './board';
import { boxAabb, type Rect } from './math';

/** Smart-guide settings (the same object as `tuning.snap`; thresholds in screen px). */
export interface SnapSettings {
  enabled: boolean;
  thresholdPx: number;
  handThresholdPx: number;
  spacing: boolean;
}

export type SnapSource = 'pointer' | 'hand';

/** Once snapped, a target holds until the raw position is this many thresholds away (no chatter). */
export const SNAP_RELEASE_FACTOR = 1.5;
export const SNAP_MAX_CANDIDATES = 256;
/** Lines closer than this (screen px) count as coinciding when guides are drawn. */
const GUIDE_EPS_PX = 0.5;
const MAX_GUIDES = 16;

export interface SnapGuide {
  kind: 'align' | 'spacing';
  axis: 'x' | 'y';
  /** align: line coordinate on `axis`; spacing: coordinate on the other axis where the gap is drawn. */
  pos: number;
  /** align: extent along the other axis; spacing: gap start / end on `axis`. */
  from: number;
  to: number;
}

/** Guides currently shown (fixed pool, `count` used). */
export class SnapGuides {
  readonly list: SnapGuide[] = [];
  count = 0;
  constructor() {
    for (let i = 0; i < MAX_GUIDES; i++) this.list.push({ kind: 'align', axis: 'x', pos: 0, from: 0, to: 0 });
  }
  push(kind: SnapGuide['kind'], axis: number, pos: number, from: number, to: number): void {
    if (this.count >= MAX_GUIDES) return;
    const g = this.list[this.count++]!;
    g.kind = kind;
    g.axis = axis === 0 ? 'x' : 'y';
    g.pos = pos;
    g.from = from;
    g.to = to;
  }
}

/** Moving box per axis: lo[0..1] / hi[0..1] (x, y). */
export interface AxisBox {
  lo: Float64Array;
  hi: Float64Array;
}

export function createAxisBox(): AxisBox {
  return { lo: new Float64Array(2), hi: new Float64Array(2) };
}

export function rectToAxisBox(r: Rect, out: AxisBox): AxisBox {
  out.lo[0] = r.x;
  out.lo[1] = r.y;
  out.hi[0] = r.x + r.width;
  out.hi[1] = r.y + r.height;
  return out;
}

const SP_NONE = 0;
const SP_BETWEEN = 1;
const SP_AFTER = 2;
const SP_BEFORE = 3;

const tmpRect: Rect = { x: 0, y: 0, width: 0, height: 0 };

/**
 * Where an equal-spacing segment is drawn: 70 % into the overlap of [l1, h1] and [l2, h2] — off the
 * middle, so it never hides under a centre-alignment guide.
 */
function spacingAt(l1: number, h1: number, l2: number, h2: number): number {
  const lo = Math.max(l1, l2);
  return lo + (Math.min(h1, h2) - lo) * 0.7;
}

/**
 * Photoshop-style smart-guide solver. Candidates (other items' AABBs) are gathered once per drag into
 * preallocated arrays; every solve is allocation free. Alignment: the moving box's low / centre /
 * high line on each axis snaps to any candidate's low / centre / high line. Equal spacing: between
 * the nearest neighbours on both sides, or continuing a neighbour pair's gap. Nearest wins per axis
 * (alignment on ties), with sticky hysteresis. See docs/TEST_API.md §11.3.
 */
export class Snapper {
  n = 0;
  private readonly lo = [new Float64Array(SNAP_MAX_CANDIDATES), new Float64Array(SNAP_MAX_CANDIDATES)];
  private readonly hi = [new Float64Array(SNAP_MAX_CANDIDATES), new Float64Array(SNAP_MAX_CANDIDATES)];
  /** Nearest neighbour below / above along each axis that overlaps on the other axis (−1: none). */
  private readonly before = [new Int32Array(SNAP_MAX_CANDIDATES), new Int32Array(SNAP_MAX_CANDIDATES)];
  private readonly after = [new Int32Array(SNAP_MAX_CANDIDATES), new Int32Array(SNAP_MAX_CANDIDATES)];
  /** Sticky translation target (moving box `lo`) per axis; NaN when not snapped. */
  private readonly sticky = new Float64Array([Number.NaN, Number.NaN]);
  /** Spacing relation of the target chosen on each axis (for guides). */
  private readonly spKind = new Int8Array(2);
  private readonly spA = new Int32Array(2);
  private readonly spB = new Int32Array(2);
  private stickyScale = Number.NaN;
  // Gather scratch (grows only when a board has more visible items than ever before).
  private gatherDist = new Float64Array(64);
  private gatherIdx: number[] = [];
  private gatherRects = new Float64Array(64 * 4);

  /**
   * Collects candidate AABBs: items intersecting `view` (world), not `excluded`, at most
   * SNAP_MAX_CANDIDATES nearest to the moving box centre. Resets the sticky state.
   */
  gather(items: readonly Item[], excluded: (it: Item) => boolean, view: Rect, box: AxisBox): void {
    this.reset();
    const cx = (box.lo[0]! + box.hi[0]!) / 2;
    const cy = (box.lo[1]! + box.hi[1]!) / 2;
    if (this.gatherDist.length < items.length) {
      this.gatherDist = new Float64Array(items.length * 2);
      this.gatherRects = new Float64Array(items.length * 8);
    }
    const idx = this.gatherIdx;
    idx.length = 0;
    const dist = this.gatherDist;
    const rects = this.gatherRects;
    let m = 0;
    for (const it of items) {
      if (excluded(it)) continue;
      const r = boxAabb(it, tmpRect);
      if (r.x > view.x + view.width || r.y > view.y + view.height || r.x + r.width < view.x || r.y + r.height < view.y) continue;
      rects[m * 4] = r.x;
      rects[m * 4 + 1] = r.y;
      rects[m * 4 + 2] = r.x + r.width;
      rects[m * 4 + 3] = r.y + r.height;
      dist[m] = Math.hypot(r.x + r.width / 2 - cx, r.y + r.height / 2 - cy);
      idx.push(m);
      m++;
    }
    if (m > SNAP_MAX_CANDIDATES) idx.sort((a, b) => dist[a]! - dist[b]!);
    const n = Math.min(m, SNAP_MAX_CANDIDATES);
    for (let k = 0; k < n; k++) {
      const j = idx[k]!;
      this.lo[0]![k] = rects[j * 4]!;
      this.lo[1]![k] = rects[j * 4 + 1]!;
      this.hi[0]![k] = rects[j * 4 + 2]!;
      this.hi[1]![k] = rects[j * 4 + 3]!;
    }
    this.n = n;
    // Neighbour links for gap continuation.
    for (let a = 0; a < 2; a++) {
      const p = 1 - a;
      const lo = this.lo[a]!;
      const hi = this.hi[a]!;
      const plo = this.lo[p]!;
      const phi = this.hi[p]!;
      for (let i = 0; i < n; i++) {
        let bi = -1;
        let bv = Number.NEGATIVE_INFINITY;
        let ai = -1;
        let av = Number.POSITIVE_INFINITY;
        for (let j = 0; j < n; j++) {
          if (j === i || plo[j]! >= phi[i]! || phi[j]! <= plo[i]!) continue;
          if (hi[j]! <= lo[i]! && hi[j]! > bv) {
            bv = hi[j]!;
            bi = j;
          }
          if (lo[j]! >= hi[i]! && lo[j]! < av) {
            av = lo[j]!;
            ai = j;
          }
        }
        this.before[a]![i] = bi;
        this.after[a]![i] = ai;
      }
    }
  }

  reset(): void {
    this.sticky[0] = Number.NaN;
    this.sticky[1] = Number.NaN;
    this.stickyScale = Number.NaN;
    this.spKind[0] = SP_NONE;
    this.spKind[1] = SP_NONE;
  }

  /**
   * Translation snap on one axis (0 = x, 1 = y) for the moving box (raw position). Returns the world
   * offset to add on that axis (0 when nothing snaps).
   */
  solveAxis(a: number, box: AxisBox, zoom: number, thresholdPx: number, spacing: boolean): number {
    const lo0 = box.lo[a]!;
    const w = box.hi[a]! - lo0;
    const lo = this.lo[a]!;
    const hi = this.hi[a]!;
    const sticky = this.sticky[a]!;
    const stickyOn = !Number.isNaN(sticky);
    const tol = 1e-9 * (1 + Math.abs(sticky));
    let best = Number.POSITIVE_INFINITY;
    let target = Number.NaN;
    let kind = SP_NONE;
    let ka = -1;
    let kb = -1;
    let stickyValid = false;
    let stickyKind = SP_NONE;
    let sa = -1;
    let sb = -1;
    const half = w / 2;
    for (let i = 0; i < this.n; i++) {
      const l = lo[i]!;
      const h = hi[i]!;
      const c = (l + h) / 2;
      for (let li = 0; li < 3; li++) {
        const v = li === 0 ? l : li === 1 ? c : h;
        for (let k = 0; k < 3; k++) {
          const t = v - (k === 0 ? 0 : k === 1 ? half : w);
          const d = Math.abs(t - lo0);
          if (d < best) {
            best = d;
            target = t;
          }
          if (stickyOn && !stickyValid && Math.abs(t - sticky) <= tol) {
            stickyValid = true;
            stickyKind = SP_NONE;
          }
        }
      }
    }
    if (spacing && this.n > 0) {
      const tolW = (thresholdPx * SNAP_RELEASE_FACTOR) / zoom;
      const p = 1 - a;
      const plo = this.lo[p]!;
      const phi = this.hi[p]!;
      const mplo = box.lo[p]!;
      const mphi = box.hi[p]!;
      const hi0 = lo0 + w;
      let A = -1;
      let av = Number.NEGATIVE_INFINITY;
      let B = -1;
      let bv = Number.POSITIVE_INFINITY;
      for (let j = 0; j < this.n; j++) {
        if (plo[j]! >= mphi || phi[j]! <= mplo) continue;
        if (hi[j]! <= lo0 + tolW && hi[j]! > av) {
          av = hi[j]!;
          A = j;
        }
        if (lo[j]! >= hi0 - tolW && lo[j]! < bv) {
          bv = lo[j]!;
          B = j;
        }
      }
      // Three spacing relations; each yields a target for the box's low edge.
      for (let r = SP_BETWEEN; r <= SP_BEFORE; r++) {
        let t: number;
        let ra: number;
        let rb: number;
        if (r === SP_BETWEEN) {
          if (A < 0 || B < 0 || lo[B]! - hi[A]! - w < 0) continue;
          t = (hi[A]! + lo[B]! - w) / 2;
          ra = A;
          rb = B;
        } else if (r === SP_AFTER) {
          if (A < 0) continue;
          const AA = this.before[a]![A]!;
          if (AA < 0) continue;
          t = hi[A]! + (lo[A]! - hi[AA]!);
          ra = A;
          rb = AA;
        } else {
          if (B < 0) continue;
          const BB = this.after[a]![B]!;
          if (BB < 0) continue;
          t = lo[B]! - (lo[BB]! - hi[B]!) - w;
          ra = B;
          rb = BB;
        }
        const d = Math.abs(t - lo0);
        // Strictly nearer: an alignment at the same distance wins.
        if (d < best) {
          best = d;
          target = t;
          kind = r;
          ka = ra;
          kb = rb;
        }
        if (stickyOn && !stickyValid && Math.abs(t - sticky) <= tol) {
          stickyValid = true;
          stickyKind = r;
          sa = ra;
          sb = rb;
        }
      }
    }
    if (best * zoom <= thresholdPx) {
      this.sticky[a] = target;
      this.spKind[a] = kind;
      this.spA[a] = ka;
      this.spB[a] = kb;
      return target - lo0;
    }
    if (stickyValid && Math.abs(sticky - lo0) * zoom <= thresholdPx * SNAP_RELEASE_FACTOR) {
      this.spKind[a] = stickyKind;
      this.spA[a] = sa;
      this.spB[a] = sb;
      return sticky - lo0;
    }
    this.sticky[a] = Number.NaN;
    this.spKind[a] = SP_NONE;
    return 0;
  }

  /**
   * Resize snap: uniform scale `s` about pivot (px, py) applied to the start box `box0`. Per axis the
   * edge farther from the pivot moves; returns the scale that puts one of them on a candidate line
   * (or `s` unchanged). With the aspect locked, changing the scale moves BOTH far edges, so a
   * candidate is scored by the larger of the two displacements it causes — the box never moves more
   * than the threshold away from the pointer on either axis (an elongated image used to slide up to
   * aspect × threshold along its long axis).
   */
  solveScale(px: number, py: number, box0: AxisBox, s: number, minScale: number, zoom: number, thresholdPx: number): number {
    let best = Number.POSITIVE_INFINITY;
    let bestS = s;
    const sticky = this.stickyScale;
    const stickyOn = !Number.isNaN(sticky);
    const tol = 1e-9 * (1 + Math.abs(sticky));
    let stickyDist = Number.POSITIVE_INFINITY;
    const maxArm = Math.max(farArm(box0, 0, px), farArm(box0, 1, py));
    for (let a = 0; a < 2; a++) {
      const P = a === 0 ? px : py;
      const l0 = box0.lo[a]!;
      const h0 = box0.hi[a]!;
      const e0 = Math.abs(l0 - P) >= Math.abs(h0 - P) ? l0 : h0;
      const arm = e0 - P;
      if (Math.abs(arm) < 1e-9) continue;
      const lo = this.lo[a]!;
      const hi = this.hi[a]!;
      for (let i = 0; i < this.n; i++) {
        for (let li = 0; li < 3; li++) {
          const v = li === 0 ? lo[i]! : li === 1 ? (lo[i]! + hi[i]!) / 2 : hi[i]!;
          const st = (v - P) / arm;
          if (st < minScale) continue;
          const d = Math.abs(st - s) * maxArm;
          if (d < best) {
            best = d;
            bestS = st;
          }
          if (stickyOn && Math.abs(st - sticky) <= tol && d < stickyDist) stickyDist = d;
        }
      }
    }
    if (best * zoom <= thresholdPx) {
      this.stickyScale = bestS;
      return bestS;
    }
    if (stickyDist * zoom <= thresholdPx * SNAP_RELEASE_FACTOR) return sticky;
    this.stickyScale = Number.NaN;
    return s;
  }

  /**
   * Writes the guides for the final moving box: alignment lines that coincide with a candidate line,
   * plus the equal-spacing segments of the spacing target chosen on each axis (if `spacingOn[a]`).
   */
  buildGuides(box: AxisBox, zoom: number, out: SnapGuides, withSpacing: boolean): void {
    out.count = 0;
    const eps = GUIDE_EPS_PX / zoom;
    for (let a = 0; a < 2; a++) {
      const p = 1 - a;
      const lo = this.lo[a]!;
      const hi = this.hi[a]!;
      const plo = this.lo[p]!;
      const phi = this.hi[p]!;
      const blo = box.lo[a]!;
      const bhi = box.hi[a]!;
      for (let k = 0; k < 3; k++) {
        const e = k === 0 ? blo : k === 1 ? (blo + bhi) / 2 : bhi;
        let from = box.lo[p]!;
        let to = box.hi[p]!;
        let hit = false;
        for (let i = 0; i < this.n; i++) {
          const l = lo[i]!;
          const h = hi[i]!;
          if (Math.abs(l - e) <= eps || Math.abs((l + h) / 2 - e) <= eps || Math.abs(h - e) <= eps) {
            hit = true;
            if (plo[i]! < from) from = plo[i]!;
            if (phi[i]! > to) to = phi[i]!;
          }
        }
        if (hit) out.push('align', a, e, from, to);
      }
      if (!withSpacing) continue;
      const kind = this.spKind[a]!;
      if (kind === SP_NONE) continue;
      const A = this.spA[a]!;
      const B = this.spB[a]!;
      const mplo = box.lo[p]!;
      const mphi = box.hi[p]!;
      if (kind === SP_BETWEEN) {
        out.push('spacing', a, spacingAt(plo[A]!, phi[A]!, mplo, mphi), hi[A]!, blo);
        out.push('spacing', a, spacingAt(plo[B]!, phi[B]!, mplo, mphi), bhi, lo[B]!);
      } else if (kind === SP_AFTER) {
        out.push('spacing', a, spacingAt(plo[B]!, phi[B]!, plo[A]!, phi[A]!), hi[B]!, lo[A]!);
        out.push('spacing', a, spacingAt(plo[A]!, phi[A]!, mplo, mphi), hi[A]!, blo);
      } else {
        out.push('spacing', a, spacingAt(plo[A]!, phi[A]!, mplo, mphi), bhi, lo[A]!);
        out.push('spacing', a, spacingAt(plo[A]!, phi[A]!, plo[B]!, phi[B]!), hi[A]!, lo[B]!);
      }
    }
  }
}

/** Distance from the pivot coordinate `p` to the box edge farther from it on axis `a` (world). */
export function farArm(box: AxisBox, a: number, p: number): number {
  return Math.max(Math.abs(box.lo[a]! - p), Math.abs(box.hi[a]! - p));
}
