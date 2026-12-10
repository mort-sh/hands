export interface DecodeRequest {
  id: number;
  blob: Blob;
  maxSide: number;
  maxPixels: number;
}

export type DecodeResponse =
  | { id: number; ok: true; naturalWidth: number; naturalHeight: number; levels: ImageBitmap[] }
  | { id: number; ok: false; error: string };

export const MAX_SIDE = 4096;
export const MAX_PIXELS = 16_777_216;
export const MIN_MIP = 64;

/** Level sizes: level 0 capped to maxSide/maxPixels, then halving until the longest side < 2×MIN_MIP. */
export function computeMipSizes(w: number, h: number, maxSide = MAX_SIDE, maxPixels = MAX_PIXELS): [number, number][] {
  const k = Math.min(1, maxSide / Math.max(w, h), Math.sqrt(maxPixels / Math.max(1, w * h)));
  let cw = Math.max(1, Math.round(w * k));
  let ch = Math.max(1, Math.round(h * k));
  const out: [number, number][] = [[cw, ch]];
  while (Math.max(cw, ch) >= MIN_MIP * 2) {
    cw = Math.max(1, Math.round(cw / 2));
    ch = Math.max(1, Math.round(ch / 2));
    out.push([cw, ch]);
  }
  return out;
}
