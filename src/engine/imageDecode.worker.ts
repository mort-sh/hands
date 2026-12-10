/// <reference lib="webworker" />
// Off-main-thread image decode + mip generation. Receives a Blob, returns ImageBitmaps (transferred).
import { computeMipSizes, type DecodeRequest, type DecodeResponse } from './imageDecodeShared';

declare const self: DedicatedWorkerGlobalScope;

self.onmessage = async (e: MessageEvent<DecodeRequest>) => {
  const { id, blob, maxSide, maxPixels } = e.data;
  try {
    const full = await createImageBitmap(blob);
    const naturalWidth = full.width;
    const naturalHeight = full.height;
    const sizes = computeMipSizes(naturalWidth, naturalHeight, maxSide, maxPixels);
    const levels: ImageBitmap[] = [];
    let prev: ImageBitmap = full;
    for (let i = 0; i < sizes.length; i++) {
      const [w, h] = sizes[i]!;
      if (i === 0 && w === full.width && h === full.height) {
        levels.push(full);
        continue;
      }
      const next = await createImageBitmap(prev, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
      levels.push(next);
      prev = next;
    }
    if (levels[0] !== full) full.close();
    const res: DecodeResponse = { id, ok: true, naturalWidth, naturalHeight, levels };
    self.postMessage(res, levels);
  } catch (err) {
    const res: DecodeResponse = { id, ok: false, error: err instanceof Error ? err.message : String(err) };
    self.postMessage(res);
  }
};
