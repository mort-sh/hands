import { LANDMARK_FLOATS } from './landmarks';

/**
 * Shared result layout (Float32Array, reused every frame — ping-ponged with the worker):
 *   [0 .. 126)   landmarks of up to 2 hands (21 × xyz each)
 *   [126, 127]   scores
 *   [128, 129]   handedness (0 = Right, 1 = Left)
 *   [130]        hand count
 *   [131]        inference ms
 */
export const RESULT_FLOATS = LANDMARK_FLOATS * 2 + 6;
export const R_SCORE = LANDMARK_FLOATS * 2;
export const R_HAND = R_SCORE + 2;
export const R_COUNT = R_HAND + 2;
export const R_MS = R_COUNT + 1;

/** Copies a tasks-vision result into the shared buffer layout. */
export function packResult(
  r: { landmarks: { x: number; y: number; z: number }[][]; handedness: { categoryName: string; score: number }[][] },
  out: Float32Array,
  ms: number,
): void {
  const n = Math.min(2, r.landmarks.length);
  for (let i = 0; i < n; i++) {
    const src = r.landmarks[i]!;
    const base = i * LANDMARK_FLOATS;
    for (let k = 0; k < 21 && k < src.length; k++) {
      const p = src[k]!;
      out[base + k * 3] = p.x;
      out[base + k * 3 + 1] = p.y;
      out[base + k * 3 + 2] = p.z;
    }
    const cat = r.handedness[i]?.[0];
    out[R_SCORE + i] = cat?.score ?? 1;
    // tasks-vision labels the subject's own hand for an unmirrored image (we never mirror the input).
    out[R_HAND + i] = cat?.categoryName === 'Left' ? 1 : 0;
  }
  out[R_COUNT] = n;
  out[R_MS] = ms;
}
