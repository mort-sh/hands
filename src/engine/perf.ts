/** Fixed-size ring buffer of samples; recording never allocates. Summaries are for the HUD only. */
export class RollingStat {
  private readonly buf: Float64Array;
  private n = 0;
  private i = 0;
  /** performance.now() of the last sample. */
  lastAt = 0;

  constructor(size = 90) {
    this.buf = new Float64Array(size);
  }

  add(v: number, at = performance.now()): void {
    if (!Number.isFinite(v)) return;
    this.buf[this.i] = v;
    this.i = (this.i + 1) % this.buf.length;
    if (this.n < this.buf.length) this.n++;
    this.lastAt = at;
  }

  reset(): void {
    this.n = 0;
    this.i = 0;
  }

  get count(): number {
    return this.n;
  }

  /** Quantile (0..1) of the window, or NaN when empty / stale (no sample for `staleMs`). */
  quantile(q: number, staleMs = 2000): number {
    if (!this.n || performance.now() - this.lastAt > staleMs) return Number.NaN;
    const a = Array.from(this.buf.subarray(0, this.n)).sort((x, y) => x - y);
    return a[Math.min(a.length - 1, Math.floor(q * a.length))]!;
  }
}

/** Live performance counters shared by the tracker, renderer and HUD. */
export class PerfStats {
  /** Camera capture → result applied to the board (main thread), ms. */
  readonly captureToApplied = new RollingStat();
  /** Camera capture → first board draw showing that result, ms. */
  readonly captureToDrawn = new RollingStat();
  /** Result applied → drawn, ms. */
  readonly appliedToDrawn = new RollingStat();
  /** Canvas draw cost, ms. */
  readonly drawMs = new RollingStat();
  /** Latency figures are estimates (capture time inferred rather than reported by the browser). */
  latencyEstimated = false;
  /** Pending (applied but not yet drawn) frame. */
  pendingAppliedAt = 0;
  pendingCaptureAt = 0;

  /** Called when a hand frame has been applied to the board. `captureAt` 0 = unknown. */
  applied(captureAt: number): void {
    const now = performance.now();
    if (captureAt > 0 && captureAt <= now) this.captureToApplied.add(now - captureAt, now);
    this.pendingAppliedAt = now;
    this.pendingCaptureAt = captureAt;
  }

  /** Called by the renderer after a draw. */
  drawn(now: number, cost: number): void {
    this.drawMs.add(cost, now);
    if (!this.pendingAppliedAt) return;
    this.appliedToDrawn.add(now - this.pendingAppliedAt, now);
    if (this.pendingCaptureAt > 0) this.captureToDrawn.add(now - this.pendingCaptureAt, now);
    this.pendingAppliedAt = 0;
    this.pendingCaptureAt = 0;
  }
}
