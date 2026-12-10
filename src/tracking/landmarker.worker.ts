/// <reference lib="webworker" />
// Hand-landmark inference off the main thread. Two input modes:
//  - stream: the worker owns the camera frame stream (MediaStreamTrackProcessor readable, created on
//    the main thread and transferred, or created here from a transferred track). Frames never touch
//    the main thread; the processor's maxBufferSize of 1 drops stale frames, so each read returns
//    the newest frame.
//  - frame: the main thread sends one VideoFrame/ImageBitmap at a time (rVFC / rAF fallback).
// Results are written into ping-pong Float32Array buffers (see detector.ts for the layout).
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import { isSoftwareGL } from './gl';
import { packResult, RESULT_FLOATS } from './result';

declare const self: DedicatedWorkerGlobalScope;

let lm: HandLandmarker | null = null;
let delegate: 'GPU' | 'CPU' = 'GPU';
let lastTs = 0;
const pool: Float32Array[] = [];

let reader: ReadableStreamDefaultReader<VideoFrame> | null = null;
let streamToken = 0;
let paused = false;

async function init(wasmPath: string, modelPath: string, preferCpu: boolean): Promise<void> {
  const fileset = await FilesetResolver.forVisionTasks(wasmPath, true);
  const res = await fetch(modelPath);
  if (!res.ok) throw new Error(`Model download failed (HTTP ${res.status})`);
  const model = new Uint8Array(await res.arrayBuffer());
  const make = (d: 'GPU' | 'CPU') =>
    HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: model, delegate: d },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.55,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  if (!preferCpu && !isSoftwareGL()) {
    try {
      lm = await make('GPU');
      delegate = 'GPU';
      return;
    } catch (err) {
      console.warn('[hands worker] GPU delegate unavailable, falling back to CPU', err);
    }
  }
  lm = await make('CPU');
  delegate = 'CPU';
}

function nextTs(): number {
  lastTs = Math.max(performance.now(), lastTs + 0.01);
  return lastTs;
}

/**
 * Runs detection and posts the result. `capture` is an absolute (timeOrigin-based) ms or 0. `gen`
 * is the main thread's session number, echoed back so results of a stopped session are dropped.
 * `pooled` results use a worker-pool buffer the main thread must hand back.
 */
function detectAndPost(frame: VideoFrame | ImageBitmap, capture: number, buf: Float32Array | null, gen: number): void {
  const pooled = buf === null;
  const out = buf ?? pool.pop() ?? new Float32Array(RESULT_FLOATS);
  try {
    if (!lm) throw new Error('not initialised');
    const t0 = performance.now();
    const res = lm.detectForVideo(frame, nextTs());
    packResult(res, out, performance.now() - t0);
    self.postMessage({ type: 'result', buf: out, capture, gen, pooled }, [out.buffer]);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({ type: 'error', message, fatal: false, buf: out, gen, pooled }, [out.buffer]);
  } finally {
    frame.close();
  }
}

async function streamLoop(readable: ReadableStream<VideoFrame>, token: number, gen: number): Promise<void> {
  const r = readable.getReader();
  reader = r;
  // VideoFrame.timestamp is the capture time on the browser's monotonic clock (µs); its offset K to
  // performance.now() is constant. (timestamp − receipt) = K − delivery delay, so its running MAXIMUM
  // is K minus the smallest delay seen (< 1 ms, measured), which recovers capture times on our clock.
  // Frames that waited in the processor's buffer while inference ran have larger delays and are
  // correctly reported as older.
  let offset = Number.NEGATIVE_INFINITY;
  let announced = false;
  try {
    for (;;) {
      const { value: frame, done } = await r.read();
      if (done || token !== streamToken) {
        frame?.close();
        break;
      }
      const recv = performance.now();
      const tsMs = frame.timestamp / 1000;
      if (tsMs - recv > offset) offset = tsMs - recv;
      if (!announced) {
        announced = true;
        self.postMessage({ type: 'streaming', gen });
      }
      if (paused || !lm) {
        frame.close();
        continue;
      }
      const capture = Number.isFinite(offset) && tsMs > 0 ? tsMs - offset + performance.timeOrigin : 0;
      detectAndPost(frame, capture, null, gen);
    }
  } catch (err) {
    if (token === streamToken) {
      self.postMessage({ type: 'stream-error', message: err instanceof Error ? err.message : String(err), gen });
    }
  } finally {
    if (reader === r) reader = null;
  }
  if (token === streamToken) self.postMessage({ type: 'stream-ended', gen });
}

type InMsg =
  | { type: 'init'; wasmPath: string; modelPath: string; preferCpu: boolean }
  | { type: 'stream'; readable?: ReadableStream<VideoFrame>; track?: MediaStreamTrack; gen: number }
  | { type: 'stop-stream' }
  | { type: 'pause'; paused: boolean }
  | { type: 'release'; buf: Float32Array }
  | { type: 'frame'; frame: VideoFrame | ImageBitmap; buf: Float32Array; capture: number; gen: number };

self.onmessage = async (e: MessageEvent<InMsg>) => {
  const m = e.data;
  switch (m.type) {
    case 'init':
      try {
        await init(m.wasmPath, m.modelPath, m.preferCpu);
        self.postMessage({ type: 'ready', delegate, timeOrigin: performance.timeOrigin });
      } catch (err) {
        self.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err), fatal: true });
      }
      return;
    case 'stream': {
      const token = ++streamToken;
      void reader?.cancel().catch(() => undefined);
      let readable = m.readable ?? null;
      if (!readable && m.track) {
        if (typeof MediaStreamTrackProcessor === 'undefined') {
          self.postMessage({ type: 'stream-error', message: 'MediaStreamTrackProcessor unavailable in worker', gen: m.gen });
          return;
        }
        readable = new MediaStreamTrackProcessor({ track: m.track, maxBufferSize: 1 }).readable;
      }
      if (!readable) {
        self.postMessage({ type: 'stream-error', message: 'no stream', gen: m.gen });
        return;
      }
      void streamLoop(readable, token, m.gen);
      return;
    }
    case 'stop-stream':
      streamToken++;
      void reader?.cancel().catch(() => undefined);
      reader = null;
      return;
    case 'pause':
      paused = m.paused;
      return;
    case 'release':
      if (pool.length < 4) pool.push(m.buf);
      return;
    case 'frame':
      detectAndPost(m.frame, m.capture, m.buf, m.gen);
      return;
  }
};
