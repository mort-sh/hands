import type { HandLandmarker } from '@mediapipe/tasks-vision';
import { isSoftwareGL } from './gl';

export type Delegate = 'GPU' | 'CPU';

export interface LoadedLandmarker {
  landmarker: HandLandmarker;
  delegate: Delegate;
}

const base = import.meta.env.BASE_URL;
export const WASM_PATH = `${base}mediapipe/wasm`;
export const MODEL_PATH = `${base}models/hand_landmarker.task`;

let modelBuffer: Promise<Uint8Array> | null = null;

/** Fetches the self-hosted model once (cached across delegate retries). */
function loadModel(): Promise<Uint8Array> {
  modelBuffer ??= fetch(MODEL_PATH).then(async (r) => {
    if (!r.ok) throw new Error(`Model download failed (HTTP ${r.status})`);
    return new Uint8Array(await r.arrayBuffer());
  });
  modelBuffer.catch(() => {
    modelBuffer = null;
  });
  return modelBuffer;
}

/**
 * Creates a HandLandmarker from the self-hosted wasm + model. Tries the GPU delegate first and
 * falls back to CPU automatically. Throws only if both fail.
 */
export async function createLandmarker(prefer: Delegate = 'GPU'): Promise<LoadedLandmarker> {
  // Dynamic import on purpose: the tasks-vision bundle is large and only needed once the user
  // enables the camera; keeping it out of the boot chunk keeps first paint fast.
  const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
  const [fileset, model] = await Promise.all([FilesetResolver.forVisionTasks(WASM_PATH), loadModel()]);
  const make = (delegate: Delegate) =>
    HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: model, delegate },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.55,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  if (prefer === 'GPU' && !isSoftwareGL()) {
    try {
      return { landmarker: await make('GPU'), delegate: 'GPU' };
    } catch (err) {
      console.warn('[hands] GPU delegate unavailable, falling back to CPU', err);
    }
  }
  return { landmarker: await make('CPU'), delegate: 'CPU' };
}

