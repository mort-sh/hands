import { Store } from '../engine/store';
import { createDetector, type Detector, type DetectorKind } from './detector';
import { R_COUNT, R_HAND, R_MS, R_SCORE } from './result';
import type { Delegate } from './landmarker';
import { LANDMARK_FLOATS, type RawHandInput } from './landmarks';

function sleep(ms: number): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, ms);
  return promise;
}

export type TrackerErrorCode =
  | 'permission-denied'
  | 'no-camera'
  | 'camera-in-use'
  | 'camera-disconnected'
  | 'camera-timeout'
  | 'model-load-failed'
  | 'insecure-context'
  | 'unsupported'
  | 'unknown';

export interface TrackerError {
  code: TrackerErrorCode;
  message: string;
}

export type CameraPhase = 'off' | 'loading-model' | 'starting-camera' | 'running' | 'error';

/**
 * How camera frames reach inference:
 *  - `stream`: MediaStreamTrackProcessor frames consumed inside the inference worker (no main-thread hop)
 *  - `rvfc`: requestVideoFrameCallback on a composited <video>, frame sent to the detector
 *  - `raf`: requestAnimationFrame polling of video.currentTime (last resort)
 */
export type FrameDriver = 'stream' | 'rvfc' | 'raf';

export type CameraQuality = 'low' | 'medium' | 'high';
export const QUALITY_SIZES: Record<CameraQuality, { width: number; height: number }> = {
  low: { width: 480, height: 360 },
  medium: { width: 640, height: 480 },
  high: { width: 1280, height: 720 },
};

export interface CameraTrackerState {
  phase: CameraPhase;
  error: TrackerError | null;
  delegate: Delegate | null;
  /** Frames processed per second (rolling 1 s). */
  fps: number;
  /** Mean detect() time over the last second, ms. */
  inferenceMs: number;
  devices: { deviceId: string; label: string }[];
  deviceId: string | null;
  quality: CameraQuality;
  /** Where inference runs. */
  runtime: DetectorKind | null;
  driver: FrameDriver | null;
  videoWidth: number;
  videoHeight: number;
}

/**
 * No result for this long while running → the stream is reopened once (a fresh getUserMedia):
 * capture pipelines can wedge, e.g. Chromium + SwiftShader when the camera opens within ~2 s of
 * browser start delivers 15 frames and stops for good, while a reopened stream works.
 */
export const STALL_REOPEN_MS = 3000;
/** Still nothing this long after (re)starting frames → `camera-timeout`. */
export const NO_FRAMES_TIMEOUT_MS = 5000;
/** At most one automatic reopen per this window, so a dead camera fails instead of looping. */
const REOPEN_WINDOW_MS = 30000;
/** getUserMedia budget when permission is already granted (otherwise a prompt may be showing). */
export const GUM_TIMEOUT_GRANTED_MS = 10000;
export const GUM_TIMEOUT_PROMPT_MS = 45000;
/** A muted track this long → `camera-disconnected`. */
export const MUTE_TIMEOUT_MS = 3000;

const DEVICE_KEY = 'hands.cameraDevice';
const QUALITY_KEY = 'hands.cameraQuality';

function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writePref(key: string, v: string | null): void {
  try {
    if (v === null) localStorage.removeItem(key);
    else localStorage.setItem(key, v);
  } catch {
    /* storage blocked */
  }
}

class CameraTimeoutError extends Error {
  override name = 'CameraTimeoutError';
}

export function mapCameraError(err: unknown): TrackerError {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  const raw = err instanceof Error ? err.message : String(err);
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return {
        code: 'permission-denied',
        message: 'Camera access was blocked. Allow the camera in your browser’s site settings, then retry.',
      };
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return { code: 'no-camera', message: 'No camera was found. Connect one, then retry.' };
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return {
        code: 'camera-in-use',
        message: 'The camera is busy — another app or tab may be using it. Close it, then retry.',
      };
    case 'CameraTimeoutError':
      return { code: 'camera-timeout', message: raw };
    case 'NotSupportedError':
      return {
        code: 'unsupported',
        message: 'This browser can’t open the camera on this page. Try a recent Chrome, Edge, Firefox or Safari.',
      };
    default:
      return { code: 'unknown', message: `The camera could not start (${raw}).` };
  }
}

async function permissionState(): Promise<PermissionState | 'unknown'> {
  try {
    const p = await navigator.permissions?.query({ name: 'camera' as PermissionName });
    return p?.state ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

/**
 * Owns the webcam stream, the hand detector and the frame driver. Every camera frame is processed
 * at most once and as soon as it exists; frames that arrive while inference is busy are dropped
 * (newest wins), never queued. Watchdogs turn hangs into errors with retry: getUserMedia that never
 * settles, a stream that stops delivering frames, a track that ends or stays muted.
 */
export class CameraTracker {
  readonly state = new Store<CameraTrackerState>({
    phase: 'off',
    error: null,
    delegate: null,
    fps: 0,
    inferenceMs: 0,
    devices: [],
    deviceId: readPref(DEVICE_KEY),
    quality: (readPref(QUALITY_KEY) as CameraQuality | null) ?? 'medium',
    runtime: null,
    driver: null,
    videoWidth: 0,
    videoHeight: 0,
  });
  readonly video: HTMLVideoElement;
  /** Receives every processed frame (also frames with no hands). `captureAt` 0 = unknown. */
  onFrame: ((t: number, hands: readonly RawHandInput[], aspect: number, captureAt: number) => void) | null = null;
  /** When true, frames are not processed (tab hidden). */
  private suspendedFlag = false;
  /** Force the CPU delegate (`?delegate=cpu`, or after GPU failures). */
  preferCpu = false;
  /** Run inference in a Worker (default) — `?inference=main` turns it off. */
  allowWorker = true;
  /** Restrict the frame driver (`?driver=stream|rvfc|raf`); null = best available. */
  forcedDriver: FrameDriver | null = null;
  /** Called when the latency estimate quality changes (browser-reported vs inferred capture times). */
  onDriverChange: ((driver: FrameDriver | null, estimated: boolean) => void) | null = null;

  private stream: MediaStream | null = null;
  private track: MediaStreamTrack | null = null;
  private detector: Detector | null = null;
  private loading: Promise<void> | null = null;
  private delegate: Delegate | null = null;
  private wanted = false;
  private rvfc = 0;
  private raf = 0;
  private lastVideoTime = -1;
  private lastRvfcAt = -1;
  private loopStartedAt = 0;
  private frameWaiting = false;
  private readonly out: RawHandInput[] = [];
  private readonly pool: RawHandInput[] = [
    { handedness: 'Right', score: 0, landmarks: new Float32Array(LANDMARK_FLOATS) },
    { handedness: 'Left', score: 0, landmarks: new Float32Array(LANDMARK_FLOATS) },
  ];
  private statT0 = 0;
  private statFrames = 0;
  private statInf = 0;
  private gpuFailures = 0;
  private workerFailures = 0;
  private startToken = 0;
  private lastResultAt = 0;
  private watchdog = 0;
  private muteTimer = 0;
  private lastReopenAt = Number.NEGATIVE_INFINITY;

  constructor() {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.autoplay = true;
    v.disablePictureInPicture = true;
    v.setAttribute('playsinline', '');
    v.setAttribute('aria-hidden', 'true');
    this.video = v;
    navigator.mediaDevices?.addEventListener?.('devicechange', this.onDeviceChange);
  }

  get running(): boolean {
    return this.state.get().phase === 'running';
  }

  get wantsCamera(): boolean {
    return this.wanted;
  }

  get suspended(): boolean {
    return this.suspendedFlag;
  }

  set suspended(v: boolean) {
    this.suspendedFlag = v;
    this.detector?.setPaused(v);
    if (!v) this.lastResultAt = performance.now();
  }

  /** Static environment checks (secure context, APIs). */
  static environmentError(): TrackerError | null {
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      return { code: 'insecure-context', message: 'The camera only works on a secure (https or localhost) page.' };
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      return { code: 'unsupported', message: 'This browser can’t access a camera. Try a recent Chrome, Edge, Firefox or Safari.' };
    }
    if (typeof WebAssembly === 'undefined') {
      return { code: 'unsupported', message: 'This browser lacks WebAssembly, which hand tracking needs.' };
    }
    return null;
  }

  async start(): Promise<void> {
    this.wanted = true;
    const token = ++this.startToken;
    const envErr = CameraTracker.environmentError();
    if (envErr) {
      this.fail(envErr);
      return;
    }
    // The model loads in parallel; while getUserMedia (and any permission prompt) is pending the
    // truthful status is "starting camera".
    this.state.patch({ error: null, phase: 'starting-camera' });
    const modelP = this.ensureModel();
    try {
      await this.openStream(token);
    } catch (err) {
      if (token !== this.startToken) return;
      this.fail(mapCameraError(err));
      return;
    }
    if (token !== this.startToken || !this.wanted) return;
    if (!this.detector) this.state.patch({ phase: 'loading-model' });
    try {
      await modelP;
    } catch {
      return; // ensureModel reported the failure
    }
    if (token !== this.startToken || !this.wanted || !this.detector) return;
    this.state.patch({ phase: 'running', error: null, delegate: this.delegate });
    await this.startFrames(token);
  }

  stop(): void {
    this.wanted = false;
    this.startToken++;
    this.stopFrames();
    this.closeStream();
    this.state.patch({ phase: 'off', error: null, fps: 0, inferenceMs: 0, driver: null });
  }

  retry(): Promise<void> {
    this.stopFrames();
    this.closeStream();
    return this.start();
  }

  async setDevice(deviceId: string | null): Promise<void> {
    writePref(DEVICE_KEY, deviceId);
    this.state.patch({ deviceId });
    if (this.wanted) await this.retry();
  }

  async setQuality(q: CameraQuality): Promise<void> {
    writePref(QUALITY_KEY, q);
    this.state.patch({ quality: q });
    if (this.wanted) await this.retry();
  }

  // ── model ──────────────────────────────────────────────────────────────

  private ensureModel(): Promise<void> {
    if (this.detector) return Promise.resolve();
    this.loading ??= (async () => {
      const delays = [0, 1000, 2000, 4000];
      let lastErr: unknown = null;
      for (const d of delays) {
        if (d) await sleep(d);
        if (!this.wanted) throw new Error('cancelled');
        try {
          const det = await createDetector(this.preferCpu || this.gpuFailures > 0, this.allowWorker && this.workerFailures < 2);
          if (!this.wanted) {
            det.close();
            throw new Error('cancelled');
          }
          det.onResult = this.onResult;
          det.onError = this.onDetectError;
          this.detector = det;
          this.delegate = det.delegate;
          this.state.patch({ delegate: det.delegate, runtime: det.kind });
          return;
        } catch (err) {
          lastErr = err;
          if (!this.wanted) throw err;
          console.warn('[hands] model load failed', err);
        }
      }
      this.fail({
        code: 'model-load-failed',
        message: `The hand-tracking model couldn't load (${lastErr instanceof Error ? lastErr.message : String(lastErr)}). Check your connection and retry.`,
      });
      throw lastErr;
    })();
    this.loading.catch(() => undefined).finally(() => (this.loading = null));
    return this.loading;
  }

  // ── stream ─────────────────────────────────────────────────────────────

  private async openStream(token: number): Promise<void> {
    this.closeStream();
    const { deviceId, quality } = this.state.get();
    const size = QUALITY_SIZES[quality];
    const base: MediaTrackConstraints = {
      width: { ideal: size.width },
      height: { ideal: size.height },
      frameRate: { ideal: 60 },
      facingMode: 'user',
    };
    const perm = await permissionState();
    const budget = perm === 'granted' ? GUM_TIMEOUT_GRANTED_MS : GUM_TIMEOUT_PROMPT_MS;
    const gum = (c: MediaStreamConstraints) => this.getUserMediaWithTimeout(c, budget, token);
    let stream: MediaStream;
    try {
      stream = await gum({ video: deviceId ? { ...base, deviceId: { exact: deviceId } } : base, audio: false });
    } catch (err) {
      // A remembered device may be gone: fall back to any camera once.
      const name = err instanceof Error ? err.name : '';
      if (deviceId && (name === 'OverconstrainedError' || name === 'NotFoundError')) {
        writePref(DEVICE_KEY, null);
        this.state.patch({ deviceId: null });
        stream = await gum({ video: base, audio: false });
      } else throw err;
    }
    if (!this.wanted || token !== this.startToken) {
      for (const t of stream.getTracks()) t.stop();
      return;
    }
    this.stream = stream;
    const track = stream.getVideoTracks()[0] ?? null;
    this.track = track;
    track?.addEventListener('ended', this.onTrackEnded);
    track?.addEventListener('mute', this.onTrackMute);
    track?.addEventListener('unmute', this.onTrackUnmute);
    this.video.srcObject = stream;
    // play() only settles once frames arrive. A stream that never delivers any must not hang the
    // start here (3 s budget for play + first data); the frame watchdog then reopens the stream
    // and finally reports `camera-timeout`.
    const v = this.video;
    const deadline = sleep(3000);
    await Promise.race([v.play().catch(() => undefined), deadline]);
    if (v.readyState < 2) {
      const { promise, resolve } = Promise.withResolvers<void>();
      const done = () => {
        v.removeEventListener('loadeddata', done);
        resolve();
      };
      v.addEventListener('loadeddata', done);
      void deadline.then(done);
      await promise;
    }
    const settings = track?.getSettings();
    this.state.patch({
      videoWidth: this.video.videoWidth || settings?.width || 0,
      videoHeight: this.video.videoHeight || settings?.height || 0,
      deviceId: settings?.deviceId ?? this.state.get().deviceId,
    });
    void this.refreshDevices();
  }

  /** getUserMedia that cannot hang forever; a late stream after the timeout is stopped. */
  private getUserMediaWithTimeout(c: MediaStreamConstraints, ms: number, token: number): Promise<MediaStream> {
    const { promise, resolve, reject } = Promise.withResolvers<MediaStream>();
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(
        new CameraTimeoutError(
          ms >= GUM_TIMEOUT_PROMPT_MS
            ? 'The camera permission request was not answered. Retry, then allow the camera.'
            : 'The camera didn’t respond. Close other apps using it, then retry.',
        ),
      );
    }, ms);
    navigator.mediaDevices.getUserMedia(c).then(
      (s) => {
        clearTimeout(timer);
        if (settled || token !== this.startToken) {
          for (const t of s.getTracks()) t.stop();
          return;
        }
        settled = true;
        resolve(s);
      },
      (err: unknown) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        reject(err);
      },
    );
    return promise;
  }

  private closeStream(): void {
    clearTimeout(this.muteTimer);
    if (!this.stream) return;
    for (const t of this.stream.getTracks()) {
      t.removeEventListener('ended', this.onTrackEnded);
      t.removeEventListener('mute', this.onTrackMute);
      t.removeEventListener('unmute', this.onTrackUnmute);
      t.stop();
    }
    this.stream = null;
    this.track = null;
    this.video.srcObject = null;
  }

  async refreshDevices(): Promise<void> {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      const devices = all
        .filter((d) => d.kind === 'videoinput')
        .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }));
      this.state.patch({ devices });
    } catch {
      /* ignore */
    }
  }

  private onTrackEnded = () => {
    if (!this.wanted) return;
    this.stopFrames();
    this.closeStream();
    this.fail({
      code: 'camera-disconnected',
      message: 'The camera was disconnected. Reconnect it — tracking resumes automatically — or pick another camera.',
    });
  };

  private mutedOut = false;

  private onTrackMute = () => {
    clearTimeout(this.muteTimer);
    this.muteTimer = window.setTimeout(() => {
      if (!this.wanted || !this.track?.muted) return;
      this.mutedOut = true;
      this.stopFrames();
      this.fail({
        code: 'camera-disconnected',
        message: 'The camera stopped sending video (the system or another app took it). It resumes when the camera is free, or retry.',
      });
    }, MUTE_TIMEOUT_MS);
  };

  private onTrackUnmute = () => {
    clearTimeout(this.muteTimer);
    if (this.mutedOut && this.wanted) {
      this.mutedOut = false;
      void this.retry();
    }
  };

  private onDeviceChange = () => {
    void this.refreshDevices();
    const s = this.state.get();
    if (this.wanted && s.phase === 'error' && (s.error?.code === 'camera-disconnected' || s.error?.code === 'no-camera')) {
      void this.retry();
    }
  };

  private fail(error: TrackerError): void {
    this.stopFrames();
    this.state.patch({ phase: 'error', error, fps: 0, inferenceMs: 0, driver: null });
  }

  // ── frame drivers ──────────────────────────────────────────────────────

  /** Starts the best available frame driver: worker stream → rVFC → rAF. */
  private async startFrames(token: number): Promise<void> {
    this.stopFrames();
    const det = this.detector;
    const track = this.track;
    if (!det || !track) return;
    this.statT0 = performance.now();
    this.lastResultAt = performance.now();
    this.watchdog = window.setInterval(this.checkWatchdog, 1000);
    const forced = this.forcedDriver;
    if ((!forced || forced === 'stream') && det.kind === 'worker') {
      const ok = await det.attachStream(track);
      if (token !== this.startToken || !this.wanted) return;
      if (ok) {
        det.setPaused(this.suspendedFlag);
        this.setDriver('stream');
        return;
      }
    }
    const v = this.video;
    if (forced !== 'raf' && 'requestVideoFrameCallback' in v) {
      this.rvfc = v.requestVideoFrameCallback(this.onVideoFrame);
      this.setDriver('rvfc');
    } else {
      this.setDriver('raf');
    }
    this.loopStartedAt = performance.now();
    // rAF also runs under rVFC as a watchdog: if rVFC never fires (video not composited) it takes over.
    this.raf = requestAnimationFrame(this.onAnimationFrame);
  }

  private setDriver(d: FrameDriver | null): void {
    this.state.patch({ driver: d });
    this.onDriverChange?.(d, d === 'raf');
  }

  private stopFrames(): void {
    clearInterval(this.watchdog);
    this.watchdog = 0;
    this.detector?.detachStream();
    if (this.rvfc && 'cancelVideoFrameCallback' in this.video) this.video.cancelVideoFrameCallback(this.rvfc);
    cancelAnimationFrame(this.raf);
    this.rvfc = 0;
    this.raf = 0;
    this.lastRvfcAt = -1;
    this.frameWaiting = false;
  }

  private checkWatchdog = () => {
    if (!this.wanted || this.suspendedFlag || this.state.get().phase !== 'running') return;
    const now = performance.now();
    const idle = now - this.lastResultAt;
    if (idle > STALL_REOPEN_MS && now - this.lastReopenAt > REOPEN_WINDOW_MS) {
      this.lastReopenAt = now;
      console.info('[hands] camera stream stalled; reopening it');
      void this.retry();
      return;
    }
    if (idle > NO_FRAMES_TIMEOUT_MS) {
      this.fail({
        code: 'camera-timeout',
        message: 'The camera stopped sending video. Check that it isn’t covered or in use elsewhere, then retry.',
      });
    }
  };

  /**
   * Identity of the frame currently shown by the video. A live stream's currentTime advances with
   * the clock, not per frame, so the decoded-frame counter is used where available.
   */
  private frameId(): number {
    const v = this.video;
    return typeof v.getVideoPlaybackQuality === 'function' ? v.getVideoPlaybackQuality().totalVideoFrames : v.currentTime;
  }

  private onVideoFrame = (now: number, meta: VideoFrameCallbackMetadata) => {
    this.rvfc = this.video.requestVideoFrameCallback(this.onVideoFrame);
    this.lastRvfcAt = now;
    // rVFC fires once per presented frame.
    if (meta.presentedFrames === this.lastVideoTime) return;
    this.lastVideoTime = meta.presentedFrames;
    this.process(meta.captureTime ?? 0);
  };

  private onAnimationFrame = (now: number) => {
    this.raf = requestAnimationFrame(this.onAnimationFrame);
    if (this.state.get().driver === 'rvfc') {
      if (this.lastRvfcAt >= 0 ? now - this.lastRvfcAt < 500 : now - this.loopStartedAt < 1000) return;
      // rVFC went silent while the video plays: fall back to polling for good.
      if (this.video.readyState >= 2 && !this.video.paused) {
        if (this.rvfc && 'cancelVideoFrameCallback' in this.video) this.video.cancelVideoFrameCallback(this.rvfc);
        this.rvfc = 0;
        this.lastVideoTime = -1;
        this.setDriver('raf');
      }
      return;
    }
    const id = this.frameId();
    if (id === this.lastVideoTime) return; // no new frame
    this.lastVideoTime = id;
    this.process(0);
  };

  private process(captureAt: number): void {
    const det = this.detector;
    if (!det || this.suspendedFlag || this.video.readyState < 2) return;
    if (det.busy) {
      // Never queue: remember that a newer frame exists and take the latest one when free.
      this.frameWaiting = true;
      return;
    }
    det.detect(this.video, captureAt);
  }

  private onResult = (r: Float32Array, captureAt: number): void => {
    // The detector already drops results of stopped sessions (generation check); this guards the
    // state machine itself, so nothing can be applied while stopped, restarting or failed.
    if (!this.wanted || this.state.get().phase !== 'running') return;
    const t = performance.now();
    this.lastResultAt = t;
    const out = this.out;
    out.length = 0;
    const n = r[R_COUNT]!;
    for (let i = 0; i < n; i++) {
      const dst = this.pool[i]!;
      const base = i * LANDMARK_FLOATS;
      for (let k = 0; k < LANDMARK_FLOATS; k++) dst.landmarks[k] = r[base + k]!;
      dst.score = r[R_SCORE + i]!;
      dst.handedness = r[R_HAND + i] === 1 ? 'Left' : 'Right';
      out.push(dst);
    }
    const vw = this.video.videoWidth || 4;
    const vh = this.video.videoHeight || 3;
    if (!this.suspendedFlag) this.onFrame?.(t, out, vw / vh, captureAt);
    this.statFrames++;
    this.statInf += r[R_MS]!;
    if (t - this.statT0 >= 1000) {
      const k = Math.max(1, this.statFrames);
      this.state.patch({
        fps: Math.round((this.statFrames * 1000) / (t - this.statT0)),
        inferenceMs: Math.round((this.statInf / k) * 10) / 10,
      });
      this.statT0 = t;
      this.statFrames = 0;
      this.statInf = 0;
    }
    if (this.frameWaiting) {
      // A newer frame arrived while inference ran: process the video's current (newest) frame now.
      // Request-mode detectors skip it themselves if it is the frame just processed.
      this.frameWaiting = false;
      this.process(0);
    }
  };

  private onDetectError = (err: unknown): void => {
    void this.recoverFromRuntimeError(err);
  };

  private async recoverFromRuntimeError(err: unknown): Promise<void> {
    console.warn('[hands] detect failed', err);
    this.stopFrames();
    const det = this.detector;
    this.detector = null;
    if (det?.delegate === 'GPU') this.gpuFailures++;
    if (det?.kind === 'worker') this.workerFailures++;
    det?.close();
    this.state.patch({ phase: 'loading-model', delegate: null, driver: null });
    try {
      await this.ensureModel();
    } catch {
      return;
    }
    if (this.wanted && this.stream) {
      this.state.patch({ phase: 'running', delegate: this.delegate });
      await this.startFrames(this.startToken);
    }
  }

  dispose(): void {
    this.stop();
    navigator.mediaDevices?.removeEventListener?.('devicechange', this.onDeviceChange);
    this.detector?.close();
    this.detector = null;
  }
}
