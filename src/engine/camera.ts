import { clamp, type Rect, type Vec2 } from './math';

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 32;

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

/**
 * View transform. (x, y) is the world point at the viewport's top-left; zoom = screen px per
 * world unit. screen = (world − camera) × zoom.
 */
export class Camera implements CameraState {
  x = 0;
  y = 0;
  zoom = 1;
  /** Bumped on every change; consumers compare to detect dirtiness without events. */
  version = 0;

  set(x: number, y: number, zoom: number): void {
    const z = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    if (x === this.x && y === this.y && z === this.zoom) return;
    this.x = x;
    this.y = y;
    this.zoom = z;
    this.version++;
  }

  worldToScreen(wx: number, wy: number, out: Vec2): Vec2 {
    out.x = (wx - this.x) * this.zoom;
    out.y = (wy - this.y) * this.zoom;
    return out;
  }

  screenToWorld(sx: number, sy: number, out: Vec2): Vec2 {
    out.x = sx / this.zoom + this.x;
    out.y = sy / this.zoom + this.y;
    return out;
  }

  /** Pans by a screen-space delta (content follows the pointer). */
  panByScreen(dx: number, dy: number): void {
    this.set(this.x - dx / this.zoom, this.y - dy / this.zoom, this.zoom);
  }

  /** Sets zoom keeping the world point under screen (sx, sy) fixed. */
  zoomAbout(sx: number, sy: number, zoom: number): void {
    const z = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    const wx = sx / this.zoom + this.x;
    const wy = sy / this.zoom + this.y;
    this.set(wx - sx / z, wy - sy / z, z);
  }

  /** Places world point (wx, wy) at screen (sx, sy) with the given zoom. */
  anchor(wx: number, wy: number, sx: number, sy: number, zoom: number): void {
    const z = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    this.set(wx - sx / z, wy - sy / z, z);
  }
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * Camera that frames `rect` inside the viewport minus `padding` (screen px; a number applies to
 * every side, or per-side insets so floating chrome never covers the framed content).
 */
export function fitCamera(
  rect: Rect,
  vw: number,
  vh: number,
  padding: number | Insets,
  maxZoom = 1,
): CameraState {
  const p = typeof padding === 'number' ? { top: padding, right: padding, bottom: padding, left: padding } : padding;
  const aw = Math.max(1, vw - p.left - p.right);
  const ah = Math.max(1, vh - p.top - p.bottom);
  const zoom = clamp(
    Math.min(aw / Math.max(rect.width, 1e-6), ah / Math.max(rect.height, 1e-6), maxZoom),
    MIN_ZOOM,
    MAX_ZOOM,
  );
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  // Centre of the free area (between the insets) on screen.
  const sx = p.left + aw / 2;
  const sy = p.top + ah / 2;
  return { x: cx - sx / zoom, y: cy - sy / zoom, zoom };
}

/**
 * Wall-clock camera motion: release inertia (exponential velocity decay) and eased flights to a
 * target (fit / zoom to 100% …). Ticked by the render loop; any direct manipulation cancels it.
 */
export class CameraMotion {
  private mode: 'none' | 'inertia' | 'flight' = 'none';
  private vx = 0; // screen px / ms
  private vy = 0;
  private tau = 90;
  private lastT = 0;
  private from: CameraState = { x: 0, y: 0, zoom: 1 };
  private to: CameraState = { x: 0, y: 0, zoom: 1 };
  private t0 = 0;
  private duration = 0;
  reducedMotion = false;
  /**
   * Test clock (`setMotionClock('manual')`): the render loop no longer advances the motion; only
   * `advance()` does, on `manualNow`.
   */
  manual = false;
  manualNow = 0;

  constructor(private readonly camera: Camera) {}

  get active(): boolean {
    return this.mode !== 'none';
  }

  /** 'none' | 'inertia' | 'flight' (`getState().motion.kind`). */
  get kind(): 'none' | 'inertia' | 'flight' {
    return this.mode;
  }

  /** Current glide velocity, screen px/ms (0 unless gliding). */
  get velocityX(): number {
    return this.mode === 'inertia' ? this.vx : 0;
  }
  get velocityY(): number {
    return this.mode === 'inertia' ? this.vy : 0;
  }

  stop(): void {
    this.mode = 'none';
  }

  /**
   * Start inertia from a screen-space release velocity (px/ms) decaying with time constant `tauMs`.
   * Ignored below `minSpeed` (px/ms) or with reduced motion; capped at 6 px/ms.
   */
  fling(vx: number, vy: number, now: number, tauMs = 90, minSpeed = 0.25): void {
    const speed = Math.hypot(vx, vy);
    if (this.reducedMotion || speed < minSpeed) {
      this.mode = 'none';
      return;
    }
    const max = 6;
    const k = speed > max ? max / speed : 1;
    this.vx = vx * k;
    this.vy = vy * k;
    this.tau = tauMs;
    this.lastT = now;
    this.mode = 'inertia';
  }

  /** Manual clock: advances `manualNow` by `ms` in display-frame steps (deterministic tests). */
  advance(ms: number): void {
    let left = Math.max(0, ms);
    while (left > 0) {
      const step = Math.min(16, left);
      left -= step;
      this.manualNow += step;
      this.tick(this.manualNow);
    }
  }

  flyTo(target: CameraState, now: number, duration = 280): void {
    if (this.reducedMotion || duration <= 0) {
      this.mode = 'none';
      this.camera.set(target.x, target.y, target.zoom);
      return;
    }
    this.from.x = this.camera.x;
    this.from.y = this.camera.y;
    this.from.zoom = this.camera.zoom;
    this.to.x = target.x;
    this.to.y = target.y;
    this.to.zoom = clamp(target.zoom, MIN_ZOOM, MAX_ZOOM);
    this.t0 = now;
    this.duration = duration;
    this.mode = 'flight';
  }

  /** Advances motion to `now` (ms). Returns true while still animating. */
  tick(now: number): boolean {
    if (this.mode === 'inertia') {
      const dt = Math.min(now - this.lastT, 50);
      this.lastT = now;
      if (dt <= 0) return true;
      this.camera.panByScreen(this.vx * dt, this.vy * dt);
      // τ = 90 ms (pointer: a brisk glide settling in ~350 ms) or `kinetic.decayMs` (hand pans).
      const decay = Math.exp(-dt / this.tau);
      this.vx *= decay;
      this.vy *= decay;
      if (Math.hypot(this.vx, this.vy) < 0.02) this.mode = 'none';
      return this.mode !== 'none';
    }
    if (this.mode === 'flight') {
      const u = clamp((now - this.t0) / this.duration, 0, 1);
      const e = 1 - Math.pow(1 - u, 4); // ease-out quart
      // Interpolate zoom geometrically and the view centre linearly in world space.
      const z = this.from.zoom * Math.pow(this.to.zoom / this.from.zoom, e);
      const vw = this.viewport.width;
      const vh = this.viewport.height;
      const fcx = this.from.x + vw / 2 / this.from.zoom;
      const fcy = this.from.y + vh / 2 / this.from.zoom;
      const tcx = this.to.x + vw / 2 / this.to.zoom;
      const tcy = this.to.y + vh / 2 / this.to.zoom;
      const cx = fcx + (tcx - fcx) * e;
      const cy = fcy + (tcy - fcy) * e;
      this.camera.set(cx - vw / 2 / z, cy - vh / 2 / z, z);
      if (u >= 1) {
        this.camera.set(this.to.x, this.to.y, this.to.zoom);
        this.mode = 'none';
      }
      return this.mode !== 'none';
    }
    return false;
  }

  viewport = { width: 1, height: 1 };
}

/** Tracks pointer velocity (px/ms) with an exponential moving average, allocation free. */
export class VelocityTracker {
  vx = 0;
  vy = 0;
  private lx = 0;
  private ly = 0;
  private lt = -1;

  reset(x: number, y: number, t: number): void {
    this.vx = 0;
    this.vy = 0;
    this.lx = x;
    this.ly = y;
    this.lt = t;
  }

  add(x: number, y: number, t: number): void {
    if (this.lt < 0) {
      this.reset(x, y, t);
      return;
    }
    const dt = t - this.lt;
    if (dt <= 0) return;
    const ivx = (x - this.lx) / dt;
    const ivy = (y - this.ly) / dt;
    const a = Math.min(1, dt / 40);
    this.vx += (ivx - this.vx) * a;
    this.vy += (ivy - this.vy) * a;
    this.lx = x;
    this.ly = y;
    this.lt = t;
  }

  /** Velocity at release; decays to 0 if the pointer was held still before release. */
  releaseVelocity(t: number, out: Vec2): Vec2 {
    const idle = t - this.lt;
    const k = idle > 80 ? 0 : 1 - idle / 80;
    out.x = this.vx * k;
    out.y = this.vy * k;
    return out;
  }
}
