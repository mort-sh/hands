/**
 * Edge auto-pan for drags (docs/TEST_API.md §12.7.3): when the drag cursor sits within `edge` px of
 * a viewport edge, the camera scrolls toward it at `maxSpeed · ((edge − d) / edge)²`. An edge arms
 * only after the drag travelled 24 px and the cursor stayed in its zone for `delayMs`; a drag that
 * started inside a zone must first leave it or travel 24 px toward that edge. Allocation free.
 */
export const AUTOPAN_MIN_TRAVEL = 24;

export class EdgeAutoPan {
  /** Current camera velocity, screen px/s (positive = camera moving right / down). */
  vx = 0;
  vy = 0;
  private sx = 0;
  private sy = 0;
  private travel = 0;
  /** Per edge (left, right, top, bottom): frame time it entered the zone (−1: outside), may pan. */
  private readonly since = new Float64Array(4);
  private readonly free = [false, false, false, false];

  reset(x: number, y: number, vw: number, vh: number, edge: number): void {
    this.sx = x;
    this.sy = y;
    this.travel = 0;
    this.vx = this.vy = 0;
    const d = [x, vw - 1 - x, y, vh - 1 - y];
    for (let i = 0; i < 4; i++) {
      this.since[i] = -1;
      this.free[i] = d[i]! >= edge;
    }
  }

  /** Updates for the drag cursor at (x, y), time `t` (ms); returns true while panning. */
  update(x: number, y: number, t: number, vw: number, vh: number, edge: number, maxSpeed: number, delayMs: number): boolean {
    const tr = Math.hypot(x - this.sx, y - this.sy);
    if (tr > this.travel) this.travel = tr;
    let vx = 0;
    let vy = 0;
    for (let i = 0; i < 4; i++) {
      const d = i === 0 ? x : i === 1 ? vw - 1 - x : i === 2 ? y : vh - 1 - y;
      if (d >= edge) {
        this.free[i] = true;
        this.since[i] = -1;
        continue;
      }
      // Started in the zone: free once it travelled 24 px toward this edge.
      if (!this.free[i]) {
        const toward = i === 0 ? this.sx - x : i === 1 ? x - this.sx : i === 2 ? this.sy - y : y - this.sy;
        if (toward >= AUTOPAN_MIN_TRAVEL) this.free[i] = true;
        else continue;
      }
      if (this.since[i]! < 0) this.since[i] = t;
      if (this.travel < AUTOPAN_MIN_TRAVEL || t - this.since[i]! < delayMs) continue;
      const k = (edge - Math.max(0, d)) / edge;
      const s = maxSpeed * k * k;
      if (i === 0) vx -= s;
      else if (i === 1) vx += s;
      else if (i === 2) vy -= s;
      else vy += s;
    }
    this.vx = vx;
    this.vy = vy;
    return vx !== 0 || vy !== 0;
  }

  stop(): void {
    this.vx = this.vy = 0;
  }
}
