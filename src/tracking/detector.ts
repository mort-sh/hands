import type { HandLandmarker } from '@mediapipe/tasks-vision';
import { createLandmarker, type Delegate, MODEL_PATH, WASM_PATH } from './landmarker';
import { packResult, RESULT_FLOATS } from './result';

export type DetectorKind = 'worker' | 'main';

/** `captureAt`: camera capture time on the main thread's performance clock, or 0 if unknown. */
export type ResultHandler = (r: Float32Array, captureAt: number) => void;

export interface Detector {
  readonly kind: DetectorKind;
  readonly delegate: Delegate;
  /** A request-mode detection is in flight; new frames must be skipped, never queued. */
  readonly busy: boolean;
  onResult: ResultHandler | null;
  onError: ((err: unknown) => void) | null;
  /** Request mode: detect on the video's current frame. */
  detect(video: HTMLVideoElement, captureAt: number): void;
  /** Stream mode: the detector consumes the track's frames itself. Resolves false if unsupported. */
  attachStream(track: MediaStreamTrack): Promise<boolean>;
  detachStream(): void;
  /**
   * Starts a new session: any result still in flight from before is dropped instead of reaching
   * `onResult` (camera stop/restart/device switch must never apply a stale hand).
   */
  invalidate(): void;
  /** Stream mode: drain frames without inference (tab hidden). */
  setPaused(paused: boolean): void;
  close(): void;
}


class MainThreadDetector implements Detector {
  readonly kind = 'main' as const;
  readonly busy = false;
  onResult: ResultHandler | null = null;
  onError: ((err: unknown) => void) | null = null;
  private readonly out = new Float32Array(RESULT_FLOATS);
  private lastTs = 0;

  constructor(
    private readonly lm: HandLandmarker,
    readonly delegate: Delegate,
  ) {}

  detect(video: HTMLVideoElement, captureAt: number): void {
    const t0 = performance.now();
    this.lastTs = Math.max(t0, this.lastTs + 0.01);
    let res;
    try {
      res = this.lm.detectForVideo(video, this.lastTs);
    } catch (err) {
      this.onError?.(err);
      return;
    }
    packResult(res, this.out, performance.now() - t0);
    this.onResult?.(this.out, captureAt);
  }

  attachStream(): Promise<boolean> {
    return Promise.resolve(false);
  }
  detachStream(): void {}
  /** Detection is synchronous here, so nothing can be in flight. */
  invalidate(): void {}
  setPaused(): void {}

  close(): void {
    try {
      this.lm.close();
    } catch {
      /* ignore */
    }
  }
}

type WorkerMsg =
  | { type: 'ready'; delegate: Delegate; timeOrigin: number }
  | { type: 'error'; message: string; fatal: boolean; buf?: Float32Array; gen?: number; pooled?: boolean }
  | { type: 'result'; buf: Float32Array; capture: number; gen: number; pooled: boolean }
  | { type: 'streaming'; gen: number }
  | { type: 'stream-error'; message: string; gen: number }
  | { type: 'stream-ended'; gen: number };

class WorkerDetector implements Detector {
  readonly kind = 'worker' as const;
  busy = false;
  onResult: ResultHandler | null = null;
  onError: ((err: unknown) => void) | null = null;
  /** Request-mode buffer (ping-pongs with the worker). */
  private buf: Float32Array | null = new Float32Array(RESULT_FLOATS);
  private streamTrack: MediaStreamTrack | null = null;
  private streamWaiter: ((ok: boolean) => void) | null = null;
  private streaming = false;
  /** Capture-time estimate for request mode: browser-clock offset from VideoFrame timestamps. */
  private tsOffset = Number.NEGATIVE_INFINITY;
  private lastFrameTs = -1;
  /** Session number sent with every stream/frame and echoed in results; stale ones are dropped. */
  private gen = 0;

  private constructor(
    private readonly worker: Worker,
    readonly delegate: Delegate,
  ) {
    worker.onmessage = this.onMessage;
    worker.onerror = (e) => {
      this.busy = false;
      this.onError?.(new Error(e.message || 'hand-tracking worker crashed'));
    };
  }

  /** Returns a result buffer to where it came from: the worker's pool or our request slot. */
  private reclaim(buf: Float32Array, pooled: boolean): void {
    if (pooled) this.worker.postMessage({ type: 'release', buf }, [buf.buffer]);
    else {
      this.buf = buf;
      this.busy = false;
    }
  }

  private onMessage = (e: MessageEvent<WorkerMsg>): void => {
    const m = e.data;
    switch (m.type) {
      case 'result': {
        // Results arrive as soon as inference ends and are applied right here, synchronously —
        // unless they belong to a session that has since been stopped or restarted.
        const current = m.gen === this.gen && (!m.pooled || this.streaming);
        const captureAt = m.capture > 0 ? m.capture - performance.timeOrigin : 0;
        if (m.pooled) {
          // Read first, then hand the pool buffer back.
          if (current) this.onResult?.(m.buf, captureAt);
          this.reclaim(m.buf, true);
        } else {
          // Free the request slot first: the handler may request the next frame right away (it
          // copies the landmarks out before doing so).
          this.reclaim(m.buf, false);
          if (current) this.onResult?.(m.buf, captureAt);
        }
        return;
      }
      case 'error':
        if (m.buf) this.reclaim(m.buf, !!m.pooled);
        else this.busy = false;
        if (m.gen === undefined || m.gen === this.gen) this.onError?.(new Error(m.message));
        return;
      case 'streaming':
        if (m.gen !== this.gen) return;
        this.streamWaiter?.(true);
        this.streamWaiter = null;
        return;
      case 'stream-error':
      case 'stream-ended':
        if (m.gen !== this.gen) return;
        if (this.streamWaiter) {
          this.streamWaiter(false);
          this.streamWaiter = null;
        } else if (this.streaming && m.type === 'stream-error') {
          this.onError?.(new Error(m.message));
        }
        return;
      default:
        return;
    }
  };

  static async create(preferCpu: boolean): Promise<WorkerDetector> {
    const worker = new Worker(new URL('./landmarker.worker.ts', import.meta.url), { type: 'module', name: 'hand-landmarker' });
    const { promise, resolve, reject } = Promise.withResolvers<Delegate>();
    const timer = setTimeout(() => reject(new Error('worker init timed out')), 30000);
    worker.onmessage = (e: MessageEvent<WorkerMsg>) => {
      if (e.data.type === 'ready') resolve(e.data.delegate);
      else if (e.data.type === 'error') reject(new Error(e.data.message));
    };
    worker.onerror = (e) => reject(new Error(e.message || 'worker failed to start'));
    worker.postMessage({
      type: 'init',
      wasmPath: new URL(WASM_PATH, location.href).href,
      modelPath: new URL(MODEL_PATH, location.href).href,
      preferCpu,
    });
    try {
      const delegate = await promise;
      return new WorkerDetector(worker, delegate);
    } catch (err) {
      worker.terminate();
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Hands the camera frames to the worker: a MediaStreamTrackProcessor readable created here and
   * transferred (Chromium — the transferred stream is serviced off the main thread), or the track
   * itself where the processor only exists in workers (WebKit). Resolves once frames flow.
   */
  async attachStream(track: MediaStreamTrack): Promise<boolean> {
    this.detachStream();
    const clone = track.clone();
    const { promise, resolve } = Promise.withResolvers<boolean>();
    this.streamWaiter = resolve;
    const gen = this.gen;
    try {
      if (typeof MediaStreamTrackProcessor !== 'undefined') {
        const proc = new MediaStreamTrackProcessor({ track: clone, maxBufferSize: 1 });
        this.worker.postMessage({ type: 'stream', readable: proc.readable, gen }, [proc.readable]);
      } else {
        this.worker.postMessage({ type: 'stream', track: clone, gen }, [clone as unknown as Transferable]);
      }
    } catch {
      this.streamWaiter = null;
      clone.stop();
      return false;
    }
    this.streamTrack = clone;
    const timer = setTimeout(() => {
      if (this.streamWaiter === resolve) {
        this.streamWaiter = null;
        resolve(false);
      }
    }, 4000);
    const ok = await promise;
    clearTimeout(timer);
    // A detach (or a newer attach) while waiting already cleaned up; leave its state alone.
    if (this.streamTrack !== clone) return false;
    if (ok) this.streaming = true;
    else this.detachStream();
    return ok;
  }

  detachStream(): void {
    this.invalidate();
    // Settle a pending attach so its caller never waits forever.
    const waiter = this.streamWaiter;
    this.streamWaiter = null;
    if (!this.streamTrack && !this.streaming) {
      waiter?.(false);
      return;
    }
    this.worker.postMessage({ type: 'stop-stream' });
    this.streamTrack?.stop();
    this.streamTrack = null;
    this.streaming = false;
    waiter?.(false);
  }

  invalidate(): void {
    this.gen++;
  }

  setPaused(paused: boolean): void {
    this.worker.postMessage({ type: 'pause', paused });
  }

  detect(video: HTMLVideoElement, captureAt: number): void {
    const buf = this.buf;
    if (this.busy || !buf) return;
    this.busy = true;
    let frame: VideoFrame | null = null;
    if (typeof VideoFrame !== 'undefined') {
      try {
        frame = new VideoFrame(video);
      } catch {
        frame = null;
      }
    }
    if (frame && frame.timestamp === this.lastFrameTs) {
      // Same camera frame as last time (the media clock advanced, the frame did not): skip it.
      frame.close();
      this.busy = false;
      return;
    }
    if (frame) this.lastFrameTs = frame.timestamp;
    let capture = captureAt;
    if (frame && !capture && frame.timestamp > 0) {
      // No browser-reported capture time (rAF path): estimate it from the frame's capture timestamp
      // (running max of timestamp − now = clock offset minus the smallest polling delay).
      const now = performance.now();
      const tsMs = frame.timestamp / 1000;
      if (tsMs - now > this.tsOffset) this.tsOffset = tsMs - now;
      capture = tsMs - this.tsOffset;
    }
    const absCapture = capture > 0 ? capture + performance.timeOrigin : 0;
    const gen = this.gen;
    if (frame) {
      this.buf = null;
      this.worker.postMessage({ type: 'frame', frame, buf, capture: absCapture, gen }, [frame, buf.buffer]);
      return;
    }
    createImageBitmap(video).then(
      (bmp) => {
        this.buf = null;
        this.worker.postMessage({ type: 'frame', frame: bmp, buf, capture: absCapture, gen }, [bmp, buf.buffer]);
      },
      (err: unknown) => {
        this.busy = false;
        this.onError?.(err);
      },
    );
  }

  close(): void {
    this.detachStream();
    this.worker.terminate();
  }
}

/**
 * Creates the hand detector. Inference runs in a dedicated Worker by default (keeps the render
 * thread free) and falls back to the main thread if the worker can't start. `?inference=main`
 * forces the main thread.
 */
export async function createDetector(preferCpu: boolean, allowWorker: boolean): Promise<Detector> {
  if (allowWorker && typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined') {
    try {
      return await WorkerDetector.create(preferCpu);
    } catch (err) {
      console.warn('[hands] worker inference unavailable, using the main thread', err);
    }
  }
  const { landmarker, delegate } = await createLandmarker(preferCpu ? 'CPU' : 'GPU');
  return new MainThreadDetector(landmarker, delegate);
}
