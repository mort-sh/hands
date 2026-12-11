/**
 * Release velocity of a hand drag (docs/TEST_API.md §12.5): the least-squares slope of the drag
 * position over the closed frames of the last `windowMs`, robust to the per-frame landmark jitter
 * that an EMA of frame-to-frame deltas amplifies. Fixed ring buffer, allocation free.
 */
const N = 16;

export class MotionFit {
  private readonly t = new Float64Array(N);
  private readonly x = new Float64Array(N);
  private readonly y = new Float64Array(N);
  private head = 0;
  private n = 0;

  reset(): void {
    this.n = 0;
    this.head = 0;
  }

  add(t: number, x: number, y: number): void {
    if (this.n > 0) {
      const last = (this.head - 1 + N) % N;
      if (t <= this.t[last]!) return;
    }
    this.t[this.head] = t;
    this.x[this.head] = x;
    this.y[this.head] = y;
    this.head = (this.head + 1) % N;
    if (this.n < N) this.n++;
  }

  /**
   * Velocity (px/ms) at `endT` from the samples in [endT − windowMs, endT]. Zero with fewer than
   * 3 samples or a span under `minSpanMs`, or when the position moved less than `stillPx` over the
   * last `stillMs` (the hand had stopped before letting go).
   */
  velocity(endT: number, out: { x: number; y: number }, windowMs = 100, minSpanMs = 30, stillMs = 80, stillPx = 2): { x: number; y: number } {
    out.x = 0;
    out.y = 0;
    let k = 0;
    let st = 0;
    let sx = 0;
    let sy = 0;
    let t0 = Number.POSITIVE_INFINITY;
    let t1 = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < this.n; i++) {
      const j = (this.head - 1 - i + N * 2) % N;
      const t = this.t[j]!;
      if (t > endT) continue;
      if (endT - t > windowMs) break;
      k++;
      st += t;
      sx += this.x[j]!;
      sy += this.y[j]!;
      if (t < t0) t0 = t;
      if (t > t1) t1 = t;
    }
    if (k < 3 || t1 - t0 < minSpanMs) return out;
    // Stopped before release: net displacement over the last `stillMs` under `stillPx`.
    let lastX = Number.NaN;
    let lastY = Number.NaN;
    let oldX = 0;
    let oldY = 0;
    for (let i = 0; i < this.n; i++) {
      const j = (this.head - 1 - i + N * 2) % N;
      const t = this.t[j]!;
      if (t > endT) continue;
      if (endT - t > stillMs) break;
      if (Number.isNaN(lastX)) {
        lastX = this.x[j]!;
        lastY = this.y[j]!;
      }
      oldX = this.x[j]!;
      oldY = this.y[j]!;
    }
    if (Number.isNaN(lastX) || Math.hypot(lastX - oldX, lastY - oldY) < stillPx) return out;
    const mt = st / k;
    const mx = sx / k;
    const my = sy / k;
    let stt = 0;
    let stx = 0;
    let sty = 0;
    for (let i = 0; i < this.n; i++) {
      const j = (this.head - 1 - i + N * 2) % N;
      const t = this.t[j]!;
      if (t > endT) continue;
      if (endT - t > windowMs) break;
      const dt = t - mt;
      stt += dt * dt;
      stx += dt * (this.x[j]! - mx);
      sty += dt * (this.y[j]! - my);
    }
    if (stt <= 0) return out;
    out.x = stx / stt;
    out.y = sty / stt;
    return out;
  }
}
