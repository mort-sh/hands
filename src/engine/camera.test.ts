import { describe, expect, it } from 'vitest';
import { Camera, CameraMotion, fitCamera, MAX_ZOOM, MIN_ZOOM, VelocityTracker } from './camera';
import type { Vec2 } from './math';

const v = (): Vec2 => ({ x: 0, y: 0 });

describe('Camera', () => {
  it('worldToScreen follows screen = (world − camera) × zoom', () => {
    const cam = new Camera();
    cam.set(100, -50, 2);
    expect(cam.worldToScreen(110, -40, v())).toEqual({ x: 20, y: 20 });
  });

  it('world ↔ screen round-trips', () => {
    const cam = new Camera();
    cam.set(-321.5, 77.25, 0.37);
    const s = v();
    const w = v();
    for (const [wx, wy] of [[0, 0], [123.4, -987.6], [-5000, 42]] as const) {
      cam.worldToScreen(wx, wy, s);
      cam.screenToWorld(s.x, s.y, w);
      expect(w.x).toBeCloseTo(wx, 9);
      expect(w.y).toBeCloseTo(wy, 9);
    }
  });

  it('clamps zoom to [MIN_ZOOM, MAX_ZOOM]', () => {
    const cam = new Camera();
    cam.set(0, 0, 1000);
    expect(cam.zoom).toBe(MAX_ZOOM);
    cam.set(0, 0, 0);
    expect(cam.zoom).toBe(MIN_ZOOM);
    cam.zoomAbout(10, 10, -5);
    expect(cam.zoom).toBe(MIN_ZOOM);
  });

  it('bumps version only on actual changes', () => {
    const cam = new Camera();
    const v0 = cam.version;
    cam.set(0, 0, 1);
    expect(cam.version).toBe(v0);
    cam.set(1, 0, 1);
    expect(cam.version).toBe(v0 + 1);
  });

  it('zoomAbout keeps the world point under the cursor fixed', () => {
    const cam = new Camera();
    cam.set(40, 60, 1.5);
    const before = cam.screenToWorld(300, 200, v());
    cam.zoomAbout(300, 200, 4);
    expect(cam.zoom).toBe(4);
    const after = cam.screenToWorld(300, 200, v());
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });

  it('zoomAbout keeps the point fixed even when the zoom is clamped', () => {
    const cam = new Camera();
    cam.set(0, 0, 10);
    const before = cam.screenToWorld(500, 400, v());
    cam.zoomAbout(500, 400, 999);
    expect(cam.zoom).toBe(MAX_ZOOM);
    const after = cam.screenToWorld(500, 400, v());
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });

  it('panByScreen moves content with the pointer', () => {
    const cam = new Camera();
    cam.set(0, 0, 2);
    const s0 = cam.worldToScreen(50, 50, v());
    cam.panByScreen(30, -10);
    const s1 = cam.worldToScreen(50, 50, v());
    expect(s1.x - s0.x).toBeCloseTo(30, 10);
    expect(s1.y - s0.y).toBeCloseTo(-10, 10);
  });

  it('anchor places a world point at a screen point', () => {
    const cam = new Camera();
    cam.anchor(10, 20, 400, 300, 2);
    const s = cam.worldToScreen(10, 20, v());
    expect(s.x).toBeCloseTo(400, 10);
    expect(s.y).toBeCloseTo(300, 10);
    expect(cam.zoom).toBe(2);
  });
});

describe('fitCamera', () => {
  it('centres the rect and fits it inside the padded viewport', () => {
    const rect = { x: 100, y: 100, width: 400, height: 200 };
    const c = fitCamera(rect, 1000, 800, 50, 10);
    // limited by width: (1000 − 100) / 400 = 2.25
    expect(c.zoom).toBeCloseTo(2.25, 12);
    const cam = new Camera();
    cam.set(c.x, c.y, c.zoom);
    const centre = cam.worldToScreen(300, 200, v());
    expect(centre.x).toBeCloseTo(500, 9);
    expect(centre.y).toBeCloseTo(400, 9);
    const tl = cam.worldToScreen(100, 100, v());
    const br = cam.worldToScreen(500, 300, v());
    expect(tl.x).toBeGreaterThanOrEqual(50 - 1e-9);
    expect(br.x).toBeLessThanOrEqual(950 + 1e-9);
    expect(tl.y).toBeGreaterThanOrEqual(50 - 1e-9);
    expect(br.y).toBeLessThanOrEqual(750 + 1e-9);
  });

  it('respects maxZoom for tiny rects and clamps for huge rects', () => {
    expect(fitCamera({ x: 0, y: 0, width: 10, height: 10 }, 1000, 800, 0, 1).zoom).toBe(1);
    expect(fitCamera({ x: 0, y: 0, width: 1e9, height: 1e9 }, 1000, 800, 0, 1).zoom).toBe(MIN_ZOOM);
  });
});

describe('CameraMotion', () => {
  it('fling glides in the velocity direction, decays, and stops', () => {
    const cam = new Camera();
    const m = new CameraMotion(cam);
    m.fling(2, 0, 0); // 2 px/ms to the right → content moves right → camera.x decreases
    expect(m.active).toBe(true);
    let t = 0;
    let prevStep = Number.POSITIVE_INFINITY;
    let prevX = cam.x;
    let frames = 0;
    while (m.tick((t += 16)) && frames < 1000) {
      const step = prevX - cam.x;
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThan(prevStep);
      prevStep = step;
      prevX = cam.x;
      frames++;
    }
    expect(m.active).toBe(false);
    // Settles in well under a second.
    expect(t).toBeLessThan(1000);
    expect(cam.y).toBe(0);
    // Total glide ≈ Σ v·dt ≈ 2 px/ms × 16 ms / (1 − e^(−16/90)) ≈ 196 px.
    expect(-cam.x).toBeGreaterThan(150);
    expect(-cam.x).toBeLessThan(210);
    const x = cam.x;
    expect(m.tick(t + 16)).toBe(false);
    expect(cam.x).toBe(x);
  });

  it('ignores slow flings and reduced motion', () => {
    const cam = new Camera();
    const m = new CameraMotion(cam);
    m.fling(0.1, 0.1, 0);
    expect(m.active).toBe(false);
    m.reducedMotion = true;
    m.fling(5, 0, 0);
    expect(m.active).toBe(false);
  });

  it('caps fling speed', () => {
    const cam = new Camera();
    const m = new CameraMotion(cam);
    m.fling(100, 0, 0);
    m.tick(10);
    expect(cam.x).toBeCloseTo(-60, 9); // 6 px/ms × 10 ms
  });

  it('stop() cancels motion', () => {
    const cam = new Camera();
    const m = new CameraMotion(cam);
    m.fling(3, 3, 0);
    m.stop();
    expect(m.tick(16)).toBe(false);
    expect(cam.x).toBe(0);
  });

  it('flyTo reaches the target exactly at the end of the duration', () => {
    const cam = new Camera();
    const m = new CameraMotion(cam);
    m.viewport = { width: 1000, height: 800 };
    const target = { x: 500, y: -200, zoom: 4 };
    m.flyTo(target, 1000, 280);
    expect(m.tick(1100)).toBe(true);
    expect(cam.zoom).toBeGreaterThan(1);
    expect(cam.zoom).toBeLessThan(4);
    expect(m.tick(1280)).toBe(false);
    expect(cam.x).toBe(500);
    expect(cam.y).toBe(-200);
    expect(cam.zoom).toBe(4);
    expect(m.active).toBe(false);
  });

  it('flyTo progresses monotonically in zoom', () => {
    const cam = new Camera();
    const m = new CameraMotion(cam);
    m.viewport = { width: 800, height: 600 };
    m.flyTo({ x: 0, y: 0, zoom: 8 }, 0, 200);
    let prev = cam.zoom;
    for (let t = 16; t <= 208; t += 16) {
      m.tick(t);
      expect(cam.zoom).toBeGreaterThanOrEqual(prev);
      prev = cam.zoom;
    }
    expect(cam.zoom).toBe(8);
  });

  it('flyTo with reduced motion jumps immediately', () => {
    const cam = new Camera();
    const m = new CameraMotion(cam);
    m.reducedMotion = true;
    m.flyTo({ x: 1, y: 2, zoom: 3 }, 0);
    expect(m.active).toBe(false);
    expect([cam.x, cam.y, cam.zoom]).toEqual([1, 2, 3]);
  });
});

describe('VelocityTracker', () => {
  it('converges to a constant velocity', () => {
    const vt = new VelocityTracker();
    for (let i = 0; i <= 30; i++) vt.add(i * 16 * 0.5, i * 16 * -0.25, i * 16);
    expect(vt.vx).toBeCloseTo(0.5, 6);
    expect(vt.vy).toBeCloseTo(-0.25, 6);
    const out = vt.releaseVelocity(30 * 16, v());
    expect(out.x).toBeCloseTo(0.5, 6);
    expect(out.y).toBeCloseTo(-0.25, 6);
  });

  it('release velocity fades to zero after the pointer was held still', () => {
    const vt = new VelocityTracker();
    for (let i = 0; i <= 10; i++) vt.add(i * 16, 0, i * 16);
    const last = 160;
    expect(vt.releaseVelocity(last + 40, v()).x).toBeCloseTo(vt.vx * 0.5, 9);
    expect(vt.releaseVelocity(last + 100, v()).x).toBe(0);
  });

  it('ignores non-advancing timestamps', () => {
    const vt = new VelocityTracker();
    vt.reset(0, 0, 0);
    vt.add(10, 0, 16);
    const vx = vt.vx;
    vt.add(1000, 0, 16);
    expect(vt.vx).toBe(vx);
  });
});
