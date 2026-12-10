/**
 * One-Euro filter (Casiez et al. 2012): an adaptive low-pass whose cutoff rises with speed —
 * low jitter at rest, low lag in motion. Time in ms; parameters in Hz. Allocation free.
 */
export class OneEuroFilter {
  private x = 0;
  private dx = 0;
  private lastT = -1;

  constructor(
    public minCutoff = 1.2,
    public beta = 0.02,
    public dCutoff = 1,
  ) {}

  get initialized(): boolean {
    return this.lastT >= 0;
  }

  /** Filtered derivative, units per second. */
  get velocity(): number {
    return this.dx;
  }

  get value(): number {
    return this.x;
  }

  reset(): void {
    this.lastT = -1;
    this.dx = 0;
  }

  filter(value: number, tMs: number): number {
    if (this.lastT < 0) {
      this.x = value;
      this.dx = 0;
      this.lastT = tMs;
      return value;
    }
    const dt = (tMs - this.lastT) / 1000;
    if (dt <= 0) {
      // Same timestamp: keep the estimate (duplicate frame).
      return this.x;
    }
    this.lastT = tMs;
    const rawDx = (value - this.x) / dt;
    this.dx += alpha(this.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
}

function alpha(cutoff: number, dt: number): number {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}
