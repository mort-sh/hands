import type { HandsController, InputSource } from './hands';
import type { SyntheticHand, SyntheticPose } from './synthetic';

const KEY_POSES: Record<string, SyntheticPose> = {
  '1': 'fist',
  '2': 'point',
  '3': 'victory',
  '4': 'thumbsUp',
  '5': 'rock',
};

/**
 * "Simulate hand with mouse": the pointer becomes a hand cursor driven through the exact synthetic
 * pipeline. Left button = index pinch, right button = middle pinch, keys 1–5 hold a pose
 * (fist, point, victory, thumbs up, rock), Alt adds a second hand mirrored about the viewport centre
 * (two-hand gestures). Frames are pushed every animation frame so hold timers run.
 */
export class HandSimulator {
  private pos: { x: number; y: number } | null = null;
  private buttons = 0;
  private keyPose: SyntheticPose | null = null;
  private alt = false;
  private raf = 0;
  private prevSource: InputSource = 'camera';
  private emptyFrames = 0;
  active = false;

  constructor(
    private readonly hands: HandsController,
    private readonly canvas: HTMLCanvasElement,
    private readonly setPointerEnabled: (on: boolean) => void,
  ) {}

  enable(): void {
    if (this.active) return;
    this.active = true;
    this.prevSource = this.hands.source;
    this.hands.setInputSource('synthetic');
    this.setPointerEnabled(false);
    const c = this.canvas;
    c.addEventListener('pointermove', this.onMove);
    c.addEventListener('pointerdown', this.onDown);
    c.addEventListener('pointerup', this.onUp);
    c.addEventListener('pointerleave', this.onLeave);
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    window.addEventListener('blur', this.onBlur);
    c.style.cursor = 'none';
    this.raf = requestAnimationFrame(this.tick);
  }

  disable(): void {
    if (!this.active) return;
    this.active = false;
    cancelAnimationFrame(this.raf);
    const c = this.canvas;
    c.removeEventListener('pointermove', this.onMove);
    c.removeEventListener('pointerdown', this.onDown);
    c.removeEventListener('pointerup', this.onUp);
    c.removeEventListener('pointerleave', this.onLeave);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('keyup', this.onKey);
    window.removeEventListener('blur', this.onBlur);
    c.style.cursor = '';
    this.hands.setInputSource(this.prevSource);
    this.setPointerEnabled(true);
  }

  private local(e: PointerEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private onMove = (e: PointerEvent) => {
    this.pos = this.local(e);
    this.alt = e.altKey;
  };
  private onDown = (e: PointerEvent) => {
    this.pos = this.local(e);
    this.buttons = e.buttons;
    this.canvas.setPointerCapture(e.pointerId);
  };
  private onUp = (e: PointerEvent) => {
    this.buttons = e.buttons;
  };
  private onLeave = () => {
    if (!this.buttons) this.pos = null;
  };
  private onBlur = () => {
    this.buttons = 0;
    this.keyPose = null;
    this.alt = false;
  };
  private onKey = (e: KeyboardEvent) => {
    this.alt = e.altKey;
    const pose = KEY_POSES[e.key];
    if (!pose) return;
    if (e.type === 'keydown') this.keyPose = pose;
    else if (this.keyPose === pose) this.keyPose = null;
  };

  private tick = (now: number) => {
    this.raf = requestAnimationFrame(this.tick);
    if (this.hands.source !== 'synthetic') return;
    const p = this.pos;
    if (!p) {
      // Let tracks expire through the normal hand-loss path, then stop pushing.
      if (this.emptyFrames < 30) {
        this.emptyFrames++;
        this.hands.pushFrame({ t: now, hands: [] });
      }
      return;
    }
    this.emptyFrames = 0;
    const pose: SyntheticPose = this.keyPose ?? (this.buttons & 1 ? 'pinch' : this.buttons & 2 ? 'middlePinch' : 'open');
    const list: SyntheticHand[] = [{ handedness: 'Right', pose, x: p.x, y: p.y }];
    if (this.alt) {
      const r = this.canvas.getBoundingClientRect();
      list.push({ handedness: 'Left', pose, x: r.width - p.x, y: r.height - p.y });
    }
    this.hands.pushFrame({ t: now, hands: list });
  };
}
