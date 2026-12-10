import type { Editor } from '../engine/editor';
import type { PerfStats } from '../engine/perf';
import type { OverlaySource } from '../engine/renderer';
import { Emitter, Store } from '../engine/store';
import { CameraTracker, type FrameDriver, type TrackerError } from './cameraTracker';
import type { DetectorKind } from './detector';
import type { Delegate } from './landmarker';
import { LANDMARK_FLOATS, type Handedness, type RawHandInput } from './landmarks';
import { GestureEngine, type GestureEvent } from './gestures';
import { HandPipeline } from './pipeline';
import { generateLandmarks, type MappingContext, type SyntheticHand } from './synthetic';
import { cloneTuning, DEFAULT_TUNING, type DeepPartial, mergeTuning, type Tuning } from './tuning';

export type TrackerStatus =
  | 'idle'
  | 'loading-model'
  | 'starting-camera'
  | 'tracking'
  | 'no-hands'
  | 'paused'
  | 'error';

export type InputSource = 'camera' | 'synthetic';

export interface TrackerState {
  status: TrackerStatus;
  source: InputSource;
  delegate: Delegate | null;
  fps: number;
  inferenceMs: number;
  latencyMs: number;
  error: TrackerError | null;
  cameraOn: boolean;
  paused: boolean;
  hidden: boolean;
  driver: FrameDriver | null;
  runtime: DetectorKind | null;
}

export interface SyntheticFrame {
  t?: number;
  hands: SyntheticHand[];
}

export interface RawFrame {
  t?: number;
  hands: { handedness: Handedness; score?: number; landmarks: [number, number, number][] }[];
  frameAspect?: number;
}

const TUNING_KEY = 'hands.tuning';
/**
 * Set once the user has chosen frame smoothing themselves. Saved tunings hold every field, so a
 * stored `upsample: true` from before smoothing became opt-in may just be the old default; only an
 * explicit choice is kept.
 */
const UPSAMPLE_CHOSEN_KEY = 'hands.upsampleChosen';

/** What loading the saved tuning did with a pinch tuning saved before pinch v2. */
export type PinchMigration = 'none' | 'defaults' | 'custom';

function loadTuning(): { tuning: Tuning; migration: PinchMigration } {
  const t = cloneTuning(DEFAULT_TUNING);
  let migration: PinchMigration = 'none';
  try {
    const raw = localStorage.getItem(TUNING_KEY);
    if (raw) {
      const saved = JSON.parse(raw) as DeepPartial<Tuning>;
      if (!localStorage.getItem(UPSAMPLE_CHOSEN_KEY)) delete saved.upsample;
      const p = saved.pinch;
      if (p && p.release === undefined) {
        // Saved before pinch v2 (adaptive release). Everyone leaves the old loose thresholds: the old
        // defaults become the new ones; a slider choice keeps its sensitivity (enter/exit) only.
        if (p.enter === undefined || (p.enter === 0.32 && p.exit === 0.45)) {
          delete saved.pinch;
          migration = 'defaults';
        } else {
          saved.pinch = { enter: p.enter, ...(p.exit === undefined ? {} : { exit: p.exit }) };
          migration = 'custom';
        }
      }
      mergeTuning(t, saved);
      if (migration !== 'none') localStorage.setItem(TUNING_KEY, JSON.stringify(t));
    }
  } catch {
    /* corrupt or blocked storage → defaults */
  }
  return { tuning: t, migration };
}

/**
 * Hand-input coordinator: routes camera or synthetic frames through the one pipeline
 * (mapping → One-Euro → pose/pinch latches → gesture state machine), owns pause state and
 * publishes the coarse tracker status for the chrome.
 */
export class HandsController {
  readonly tuning: Tuning;
  /** How a pre-v2 saved pinch tuning was migrated at load ('custom' → the app tells the user). */
  readonly pinchMigration: PinchMigration;
  readonly ctx: MappingContext & { tuning: Tuning };
  readonly pipeline: HandPipeline;
  readonly gestures: GestureEngine;
  readonly camera: CameraTracker;
  readonly state: Store<TrackerState>;
  source: InputSource;
  /** Gesture lifecycle events (start/end/tap/pose) for the coach, announcer and pose actions. */
  readonly events = new Emitter<{ gesture: GestureEvent }>();
  private lastHandCount = 0;
  private framesSinceStat = 0;
  private statT0 = performance.now();
  private readonly rawPool: RawHandInput[] = [];
  /** EMA of the camera-result interval and of the display frame interval, ms (upsampling). */
  private detectionMs = 0;
  private lastDetectionT = -1;
  private displayMs = 1000 / 60;
  private lastDisplayT = -1;
  /** Fastest display frame interval seen (the display's real rate), ms. */
  private bestDisplayMs = Number.POSITIVE_INFINITY;
  /** Since when the display has run well below its rate while upsampling (performance.now). */
  private slowSince = -1;
  /**
   * Upsampling is off for this camera session: software rendering (SwiftShader & co.) or a display
   * that slowed down once every frame had to be drawn. Measured under SwiftShader: drawing every
   * frame halved the display rate (60→30 Hz) and starved inference (20→10 fps).
   */
  private upsampleBlocked: 'software rendering' | 'display slowed' | null = null;
  /** Software WebGL check (set by the app; no GL context is created in here). */
  softwareRendering: () => boolean = () => false;

  constructor(
    private readonly editor: Editor,
    readonly overlay: OverlaySource,
    source: InputSource,
    private readonly perf: PerfStats,
  ) {
    const loaded = loadTuning();
    this.tuning = loaded.tuning;
    this.pinchMigration = loaded.migration;
    this.ctx = { viewportWidth: 1, viewportHeight: 1, aspect: 4 / 3, tuning: this.tuning };
    this.pipeline = new HandPipeline(this.ctx);
    this.gestures = new GestureEngine(editor, this.tuning);
    this.gestures.onEvent = (e) => this.events.emit('gesture', e);
    this.camera = new CameraTracker();
    this.source = source;
    this.overlay.hands = this.pipeline.tracks;
    this.state = new Store<TrackerState>({
      status: source === 'synthetic' ? 'no-hands' : 'idle',
      source,
      delegate: null,
      fps: 0,
      inferenceMs: 0,
      latencyMs: 0,
      error: null,
      cameraOn: false,
      paused: false,
      hidden: typeof document !== 'undefined' && document.visibilityState === 'hidden',
      driver: null,
      runtime: null,
    });
    this.camera.onFrame = (t, hands, aspect, captureAt) => this.onCameraFrame(t, hands, aspect, captureAt);
    this.camera.onDriverChange = (_d, estimated) => {
      this.perf.latencyEstimated = estimated;
      this.perf.captureToApplied.reset();
      this.perf.captureToDrawn.reset();
    };
    this.camera.state.subscribe(() => this.refresh());
    for (let i = 0; i < 4; i++) {
      this.rawPool.push({ handedness: 'Right', score: 1, landmarks: new Float32Array(LANDMARK_FLOATS) });
    }
  }

  // ── frames ───────────────────────────────────────────────────────────

  /**
   * Camera results enter here. Only frames of the live camera session are applied: once the
   * camera is off (or the source is synthetic, or the tab hidden) a late result would recreate a
   * hand that no later frame could ever expire — a ghost cursor.
   */
  onCameraFrame(t: number, hands: readonly RawHandInput[], aspect: number, captureAt: number): void {
    const s = this.state.get();
    if (this.source !== 'camera' || !s.cameraOn || s.hidden) return;
    if (this.lastDetectionT >= 0) {
      const d = t - this.lastDetectionT;
      if (d > 0 && d < 250) this.detectionMs = this.detectionMs ? this.detectionMs + (d - this.detectionMs) * 0.15 : d;
    }
    this.lastDetectionT = t;
    this.pipeline.upsampleSteps = this.upsampleSteps();
    this.process(t, hands, aspect, captureAt);
    this.pipeline.upsampleSteps = 1;
  }

  /**
   * Display frames to spread one camera sample over: 2 when the display draws at least 1.5× as
   * often as the camera delivers (e.g. 30 fps on 60 Hz), else 1 — no smoothing, no added latency.
   * Never more than 2: the final position then lands exactly one display frame later than without
   * smoothing (measured +11 ms cursor lag at 30 fps / 60 Hz), the most this feature may cost.
   */
  private upsampleSteps(): number {
    if (!this.tuning.upsample || this.upsampleBlocked || !this.detectionMs || !Number.isFinite(this.bestDisplayMs)) return 1;
    return this.detectionMs / this.bestDisplayMs >= 1.5 ? 2 : 1;
  }

  /** Smoothing between camera frames as shown in the perf HUD / `getPerf()`. */
  smoothingStatus(): { active: boolean; steps: number; reason: string } {
    const steps = this.upsampleSteps();
    let reason: string;
    if (this.source !== 'camera' || !this.state.get().cameraOn) reason = 'camera off';
    else if (!this.tuning.upsample) reason = 'turned off in settings';
    else if (this.upsampleBlocked) reason = this.upsampleBlocked;
    else if (!this.detectionMs) reason = 'waiting for camera frames';
    else if (steps === 1) reason = 'camera keeps up with the display';
    else reason = `${steps} display frames per camera frame`;
    return { active: steps > 1 && this.source === 'camera' && this.state.get().cameraOn, steps, reason };
  }

  private displayFrames = 0;

  /**
   * Called once per display frame before drawing. Advances upsampled cursors one step and re-applies
   * the running gesture with them, so pans and drags move on every display frame.
   */
  renderTick(): void {
    const now = performance.now();
    if (this.lastDisplayT >= 0) {
      const d = now - this.lastDisplayT;
      if (d > 2 && d < 100) {
        this.displayMs += (d - this.displayMs) * 0.1;
        // The display's own rate, learned before the camera starts (the board loop runs from boot).
        if (++this.displayFrames === 30) this.bestDisplayMs = this.displayMs;
        else if (this.displayFrames > 30) this.bestDisplayMs = Math.min(this.bestDisplayMs, this.displayMs);
      }
    }
    this.lastDisplayT = now;
    if (this.source !== 'camera') return;
    if (!this.pipeline.advance()) {
      this.slowSince = -1;
      return;
    }
    // Drawing every frame must not slow the display down (a CPU-bound compositor): if it runs
    // 40 % below its rate for over a second while upsampling, stop upsampling for this session.
    if (this.displayMs > this.bestDisplayMs * 1.4) {
      if (this.slowSince < 0) this.slowSince = now;
      else if (now - this.slowSince > 1000) {
        this.upsampleBlocked = 'display slowed';
        console.info('[hands] display slowed down while smoothing between camera frames; smoothing turned off');
      }
    } else this.slowSince = -1;
    this.gestures.update(Math.max(now, this.pipeline.lastT), this.pipeline.tracks);
    this.overlay.version++;
  }

  /**
   * The single entry point for every hand frame (camera, synthetic, raw). The result is applied to
   * the board synchronously; the renderer draws it on the next animation frame.
   */
  process(t: number, hands: readonly RawHandInput[], aspect: number, captureAt = 0): void {
    const vp = this.editor.viewport;
    this.ctx.viewportWidth = vp.width;
    this.ctx.viewportHeight = vp.height;
    this.pipeline.process(t, hands, aspect);
    this.gestures.update(t, this.pipeline.tracks);
    this.overlay.version++;
    this.perf.applied(captureAt);
    let n = 0;
    for (const tr of this.pipeline.tracks) if (tr.active && tr.present) n++;
    this.framesSinceStat++;
    if (n !== this.lastHandCount) {
      this.lastHandCount = n;
      this.refresh();
    }
    const now = performance.now();
    if (this.source === 'synthetic' && now - this.statT0 >= 1000) {
      this.state.patch({ fps: Math.round((this.framesSinceStat * 1000) / (now - this.statT0)) });
      this.statT0 = now;
      this.framesSinceStat = 0;
    }
  }

  private lastSynthT = -1;

  private frameTime(t: number | undefined): number {
    const tt = t ?? performance.now();
    if (tt < this.lastSynthT) throw new Error(`frame t must be non-decreasing (got ${tt} after ${this.lastSynthT})`);
    this.lastSynthT = tt;
    return tt;
  }

  pushFrame(frame: SyntheticFrame): void {
    if (this.source !== 'synthetic') throw new Error("pushFrame requires setInputSource('synthetic')");
    const t = this.frameTime(frame.t);
    const vp = this.editor.viewport;
    this.ctx.viewportWidth = vp.width;
    this.ctx.viewportHeight = vp.height;
    this.ctx.aspect = 4 / 3;
    const hands = frame.hands.slice(0, 4).map((h, i) => {
      const dst = this.rawPool[i]!;
      generateLandmarks(h, this.ctx, dst.landmarks);
      dst.handedness = h.handedness;
      dst.score = h.score ?? 0.95;
      return dst;
    });
    this.process(t, hands, 4 / 3);
  }

  pushRawFrame(frame: RawFrame): void {
    if (this.source !== 'synthetic') throw new Error("pushRawFrame requires setInputSource('synthetic')");
    const t = this.frameTime(frame.t);
    const hands = frame.hands.slice(0, 4).map((h, i) => {
      const dst = this.rawPool[i]!;
      if (h.landmarks.length !== 21) throw new Error('landmarks must have 21 points');
      h.landmarks.forEach((p, k) => {
        dst.landmarks[k * 3] = p[0];
        dst.landmarks[k * 3 + 1] = p[1];
        dst.landmarks[k * 3 + 2] = p[2] ?? 0;
      });
      dst.handedness = h.handedness;
      dst.score = h.score ?? 0.95;
      return dst;
    });
    this.process(t, hands, frame.frameAspect ?? 4 / 3);
  }

  generate(hand: SyntheticHand): [number, number, number][] {
    const vp = this.editor.viewport;
    const ctx = { ...this.ctx, viewportWidth: vp.width, viewportHeight: vp.height, aspect: 4 / 3 };
    const lm = generateLandmarks(hand, ctx);
    const out: [number, number, number][] = [];
    for (let i = 0; i < 21; i++) out.push([lm[i * 3]!, lm[i * 3 + 1]!, lm[i * 3 + 2]!]);
    return out;
  }

  // ── control ──────────────────────────────────────────────────────────

  setInputSource(source: InputSource): void {
    if (source === this.source) return;
    this.gestures.cancelAll();
    this.pipeline.clear();
    this.gestures.update(this.pipeline.lastT < 0 ? 0 : this.pipeline.lastT, this.pipeline.tracks);
    this.source = source;
    this.lastSynthT = -1;
    this.lastHandCount = 0;
    this.overlay.version++;
    this.refresh();
  }

  setPaused(paused: boolean): void {
    if (paused === this.editor.paused) return;
    this.editor.paused = paused;
    this.overlay.paused = paused;
    if (paused) {
      this.gestures.cancelAll();
      this.editor.setGestureMode(this.pipeline.activeCount() ? 'hover' : 'idle');
      this.gestures.mode = this.editor.gestureMode;
    }
    this.overlay.version++;
    this.editor.notify();
    this.refresh();
  }

  togglePaused(): void {
    this.setPaused(!this.editor.paused);
  }

  async startCamera(): Promise<void> {
    this.upsampleBlocked = this.softwareRendering() ? 'software rendering' : null;
    this.slowSince = -1;
    this.state.patch({ cameraOn: true });
    await this.camera.start();
  }

  stopCamera(): void {
    this.camera.stop();
    this.gestures.cancelAll();
    this.pipeline.clear();
    this.gestures.update(this.pipeline.lastT < 0 ? 0 : this.pipeline.lastT, this.pipeline.tracks);
    this.lastHandCount = 0;
    this.overlay.version++;
    this.state.patch({ cameraOn: false });
    this.refresh();
  }

  setHidden(hidden: boolean): void {
    this.camera.suspended = hidden;
    if (hidden) {
      this.gestures.cancelAll();
      this.pipeline.clear();
      this.gestures.update(this.pipeline.lastT < 0 ? 0 : this.pipeline.lastT, this.pipeline.tracks);
      this.lastHandCount = 0;
      this.overlay.version++;
    }
    this.state.patch({ hidden });
    this.refresh();
  }

  setTuning(patch: DeepPartial<Tuning>): void {
    mergeTuning(this.tuning, patch);
    try {
      if (patch.upsample !== undefined) localStorage.setItem(UPSAMPLE_CHOSEN_KEY, '1');
      localStorage.setItem(TUNING_KEY, JSON.stringify(this.tuning));
    } catch {
      /* ignore */
    }
  }

  /** Recomputes the public tracker status. */
  refresh(): void {
    const cam = this.camera.state.get();
    const s = this.state.get();
    let status: TrackerStatus;
    let error: TrackerError | null = null;
    if (this.source === 'synthetic') {
      status = this.editor.paused ? 'paused' : this.lastHandCount ? 'tracking' : 'no-hands';
    } else if (!s.cameraOn) {
      status = 'idle';
    } else if (cam.phase === 'error') {
      status = 'error';
      error = cam.error;
    } else if (this.editor.paused || s.hidden) {
      status = 'paused';
    } else if (cam.phase === 'loading-model') status = 'loading-model';
    else if (cam.phase === 'starting-camera') status = 'starting-camera';
    else if (cam.phase === 'running') status = this.lastHandCount ? 'tracking' : 'no-hands';
    else status = 'idle';
    const lat = this.perf.captureToApplied.quantile(0.5);
    this.state.patch({
      status,
      error,
      source: this.source,
      delegate: this.source === 'camera' ? cam.delegate : null,
      fps: this.source === 'camera' ? cam.fps : s.fps,
      inferenceMs: this.source === 'camera' ? cam.inferenceMs : 0,
      latencyMs: this.source === 'camera' && Number.isFinite(lat) ? Math.round(lat * 10) / 10 : 0,
      paused: this.editor.paused,
      driver: this.source === 'camera' ? cam.driver : null,
      runtime: this.source === 'camera' ? cam.runtime : null,
    });
  }

  dispose(): void {
    this.camera.dispose();
  }
}
