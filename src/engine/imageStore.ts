import { computeMipSizes, type DecodeRequest, type DecodeResponse, MAX_PIXELS, MAX_SIDE } from './imageDecodeShared';

/** Levels whose longest side is ≤ this stay resident forever (cheap thumbnails for zoomed-out drawing). */
export const BASE_MAX_SIDE = 256;
/** Detail levels used within this window are never evicted (they are on screen). */
const MIN_IDLE_MS = 1500;

export interface ImageEntry {
  key: string;
  status: 'loading' | 'ready' | 'error';
  naturalWidth: number;
  naturalHeight: number;
  /** Mip levels, largest first; detail levels may be `null` (evicted). */
  levels: (ImageBitmap | null)[];
  /** Sizes of every level (also for evicted ones). */
  sizes: [number, number][];
  /** Index of the first resident-forever level; indices below are evictable detail levels. */
  baseFrom: number;
  /** Last time (performance.now) a detail level was drawn or requested. */
  lastUsed: number;
  /** Bytes currently held by detail levels. */
  detailBytes: number;
  detailLoading: boolean;
  error?: string;
}

export interface DecodedImage {
  naturalWidth: number;
  naturalHeight: number;
  levels: ImageBitmap[];
}

export interface MemoryStats {
  /** Bytes of decoded bitmaps currently held (all levels). */
  bytes: number;
  /** Bytes of evictable detail levels. */
  detailBytes: number;
  budget: number;
  entries: number;
  /** Detail sets evicted since start. */
  evictions: number;
  /** Detail sets re-decoded on demand since start. */
  reloads: number;
}

const SVG_DEFAULT = 1024;

/**
 * Chooses which entries' detail levels to evict so `total` drops to `target`: least recently used
 * first, never anything used within `minIdleMs`. Pure for testing.
 */
export function chooseEvictions(
  entries: readonly { key: string; bytes: number; lastUsed: number }[],
  total: number,
  target: number,
  now: number,
  minIdleMs = MIN_IDLE_MS,
): string[] {
  if (total <= target) return [];
  const out: string[] = [];
  const candidates = entries.filter((e) => e.bytes > 0 && now - e.lastUsed >= minIdleMs).sort((a, b) => a.lastUsed - b.lastUsed);
  let t = total;
  for (const e of candidates) {
    if (t <= target) break;
    out.push(e.key);
    t -= e.bytes;
  }
  return out;
}

function defaultBudget(): number {
  const gb = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory : undefined;
  const mb = gb ? Math.min(1024, Math.max(256, gb * 96)) : 512;
  return mb * 1024 * 1024;
}

/**
 * Decoded-bitmap cache keyed by blob key. Decoding runs in a worker (createImageBitmap off the main
 * thread) with a main-thread fallback (SVG needs the DOM image decoder). Small mip levels stay
 * resident; full-resolution "detail" levels are evicted LRU under a memory budget and re-decoded
 * from the stored blob when they are needed again.
 */
export class ImageStore {
  readonly entries = new Map<string, ImageEntry>();
  private readonly blobs = new Map<string, Blob>();
  private readonly pending = new Map<string, Promise<ImageEntry>>();
  private worker: Worker | null = null;
  private workerBroken = false;
  private reqId = 0;
  private readonly waiting = new Map<number, (r: DecodeResponse) => void>();
  private detailQueue: string[] = [];
  private detailActive = 0;
  budget = defaultBudget();
  private evictions = 0;
  private reloads = 0;
  private detailTotal = 0;
  private baseTotal = 0;
  /** Loads a blob that is not in memory (from IndexedDB). */
  blobLoader: ((key: string) => Promise<Blob | null>) | null = null;
  /** Called when an entry becomes ready, fails, or regains detail (to trigger a redraw). */
  onChange: (() => void) | null = null;

  putBlob(key: string, blob: Blob): void {
    this.blobs.set(key, blob);
  }

  /** Drops the in-memory copy of a blob once it is safely persisted (it is re-read on demand). */
  forgetBlob(key: string): void {
    this.blobs.delete(key);
  }

  getBlob(key: string): Blob | undefined {
    return this.blobs.get(key);
  }

  /** Blob from memory or storage. */
  async loadBlob(key: string): Promise<Blob | null> {
    const mem = this.blobs.get(key);
    if (mem) return mem;
    return this.blobLoader ? this.blobLoader(key) : null;
  }

  get(key: string): ImageEntry | undefined {
    return this.entries.get(key);
  }

  stats(): MemoryStats {
    return {
      bytes: this.detailTotal + this.baseTotal,
      detailBytes: this.detailTotal,
      budget: this.budget,
      entries: this.entries.size,
      evictions: this.evictions,
      reloads: this.reloads,
    };
  }

  private install(entry: ImageEntry, img: DecodedImage): void {
    this.dropBytes(entry);
    const sizes = img.levels.map((b) => [b.width, b.height] as [number, number]);
    let baseFrom = sizes.findIndex(([w, h]) => Math.max(w, h) <= BASE_MAX_SIDE);
    if (baseFrom < 0) baseFrom = sizes.length - 1; // tiny image: smallest level is the base
    entry.status = 'ready';
    entry.naturalWidth = img.naturalWidth;
    entry.naturalHeight = img.naturalHeight;
    entry.levels = img.levels;
    entry.sizes = sizes;
    entry.baseFrom = baseFrom;
    entry.lastUsed = performance.now();
    entry.detailBytes = 0;
    for (let i = 0; i < sizes.length; i++) {
      const b = sizes[i]![0] * sizes[i]![1] * 4;
      if (i < baseFrom) entry.detailBytes += b;
      else this.baseTotal += b;
    }
    this.detailTotal += entry.detailBytes;
    delete entry.error;
  }

  private dropBytes(entry: ImageEntry): void {
    if (entry.status !== 'ready') return;
    this.detailTotal -= entry.detailBytes;
    for (let i = entry.baseFrom; i < entry.sizes.length; i++) this.baseTotal -= entry.sizes[i]![0] * entry.sizes[i]![1] * 4;
    for (const b of entry.levels) b?.close();
  }

  private static empty(key: string): ImageEntry {
    return {
      key,
      status: 'loading',
      naturalWidth: 0,
      naturalHeight: 0,
      levels: [],
      sizes: [],
      baseFrom: 0,
      lastUsed: 0,
      detailBytes: 0,
      detailLoading: false,
    };
  }

  /** Registers an already-decoded image (ingest path). */
  setDecoded(key: string, img: DecodedImage): ImageEntry {
    const prev = this.entries.get(key);
    if (prev?.status === 'ready') {
      for (const b of img.levels) b.close();
      return prev;
    }
    const e = prev ?? ImageStore.empty(key);
    this.install(e, img);
    this.entries.set(key, e);
    this.enforceBudget(performance.now());
    this.onChange?.();
    return e;
  }

  /** Ensures `key` is decoded (loading its blob if needed). Never rejects; check entry.status. */
  ensure(key: string): Promise<ImageEntry> {
    const existing = this.entries.get(key);
    if (existing && existing.status !== 'loading') return Promise.resolve(existing);
    const p = this.pending.get(key);
    if (p) return p;
    const entry = existing ?? ImageStore.empty(key);
    this.entries.set(key, entry);
    const run = (async () => {
      try {
        const blob = await this.loadBlob(key);
        if (!blob) throw new Error('Image data is missing');
        this.install(entry, await this.decode(blob));
        this.enforceBudget(performance.now());
      } catch (err) {
        entry.status = 'error';
        entry.error = err instanceof Error ? err.message : String(err);
      } finally {
        this.pending.delete(key);
        this.onChange?.();
      }
      return entry;
    })();
    this.pending.set(key, run);
    return run;
  }

  /** Ensures every level (incl. evicted detail) of `key` is resident; resolves when done. */
  async ensureFull(key: string): Promise<ImageEntry | undefined> {
    const e = await this.ensure(key);
    if (e.status !== 'ready') return e;
    if (e.levels.every((l) => l)) return e;
    e.lastUsed = performance.now();
    this.requestDetail(key);
    while (e.detailLoading || this.detailQueue.includes(key)) await new Promise((r) => setTimeout(r, 30));
    return e;
  }

  /**
   * Picks the smallest level at least `px` device pixels wide. If that level was evicted, the
   * largest resident level is returned meanwhile and the detail is re-decoded in the background.
   */
  pickLevel(e: ImageEntry, px: number, now: number): ImageBitmap | null {
    const lv = e.levels;
    if (!lv.length) return null;
    let want = 0;
    for (let i = lv.length - 1; i >= 0; i--) {
      if (e.sizes[i]![0] >= px) {
        want = i;
        break;
      }
    }
    if (want < e.baseFrom) e.lastUsed = now;
    const bmp = lv[want];
    if (bmp) return bmp;
    // Evicted: fall back to the best resident level and fetch the detail again.
    if (!e.detailLoading) this.requestDetail(e.key);
    for (let i = want + 1; i < lv.length; i++) if (lv[i]) return lv[i]!;
    return null;
  }

  private requestDetail(key: string): void {
    const e = this.entries.get(key);
    if (!e || e.detailLoading || this.detailQueue.includes(key)) return;
    this.detailQueue.push(key);
    this.pumpDetail();
  }

  private pumpDetail(): void {
    while (this.detailActive < 2 && this.detailQueue.length) {
      const key = this.detailQueue.shift()!;
      const e = this.entries.get(key);
      if (!e || e.status !== 'ready' || e.levels.every((l) => l)) continue;
      this.detailActive++;
      e.detailLoading = true;
      void (async () => {
        try {
          const blob = await this.loadBlob(key);
          if (!blob) throw new Error('Image data is missing');
          const img = await this.decode(blob);
          // Swap in the fresh decode (identical sizes); old resident levels are closed.
          this.install(e, img);
          this.reloads++;
          this.enforceBudget(performance.now());
        } catch {
          /* keep the resident levels; try again on a later draw */
        } finally {
          e.detailLoading = false;
          this.detailActive--;
          this.onChange?.();
          this.pumpDetail();
        }
      })();
    }
  }

  /** >0 while an export needs every detail level resident. */
  evictionHold = 0;

  /** Pending re-check while detail over budget is still in use. */
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Evicts least-recently-used detail levels while over budget. Cheap when under budget. Detail
   * drawn within the last `MIN_IDLE_MS` (or held for an export) cannot go yet, so a re-check is
   * scheduled for when the oldest of it turns idle: the cache converges to the budget on its own,
   * without waiting for another draw or image to trigger enforcement.
   */
  enforceBudget(now: number): void {
    if (this.detailTotal <= this.budget) return;
    if (this.evictionHold > 0) {
      this.scheduleRetry(MIN_IDLE_MS);
      return;
    }
    const list: { key: string; bytes: number; lastUsed: number }[] = [];
    for (const [key, e] of this.entries) if (e.detailBytes > 0) list.push({ key, bytes: e.detailBytes, lastUsed: e.lastUsed });
    for (const key of chooseEvictions(list, this.detailTotal, this.budget * 0.85, now)) {
      const e = this.entries.get(key)!;
      for (let i = 0; i < e.baseFrom; i++) {
        e.levels[i]?.close();
        e.levels[i] = null;
      }
      this.detailTotal -= e.detailBytes;
      e.detailBytes = 0;
      this.evictions++;
    }
    if (this.detailTotal > this.budget) {
      let soonest = Number.POSITIVE_INFINITY;
      for (const e of this.entries.values()) if (e.detailBytes > 0) soonest = Math.min(soonest, e.lastUsed + MIN_IDLE_MS - now);
      if (Number.isFinite(soonest)) this.scheduleRetry(Math.max(16, soonest + 1));
    }
  }

  private scheduleRetry(ms: number): void {
    if (this.retryTimer !== null) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.enforceBudget(performance.now());
    }, ms);
  }

  /** Decodes a blob into mip levels (worker first, main thread fallback). */
  async decode(blob: Blob): Promise<DecodedImage> {
    const isSvg = blob.type === 'image/svg+xml';
    if (!isSvg && !this.workerBroken && typeof Worker !== 'undefined') {
      try {
        return await this.decodeInWorker(blob);
      } catch {
        // fall through to the main-thread decoder (e.g. formats the worker can't decode)
      }
    }
    return decodeOnMainThread(blob);
  }

  private decodeInWorker(blob: Blob): Promise<DecodedImage> {
    if (!this.worker) {
      try {
        this.worker = new Worker(new URL('./imageDecode.worker.ts', import.meta.url), { type: 'module' });
        this.worker.onmessage = (e: MessageEvent<DecodeResponse>) => {
          const cb = this.waiting.get(e.data.id);
          if (cb) {
            this.waiting.delete(e.data.id);
            cb(e.data);
          }
        };
        this.worker.onerror = () => {
          this.workerBroken = true;
          for (const [id, cb] of this.waiting) cb({ id, ok: false, error: 'decoder worker crashed' });
          this.waiting.clear();
          this.worker?.terminate();
          this.worker = null;
        };
      } catch {
        this.workerBroken = true;
        return Promise.reject(new Error('worker unavailable'));
      }
    }
    const id = ++this.reqId;
    const worker = this.worker;
    const { promise, resolve, reject } = Promise.withResolvers<DecodedImage>();
    this.waiting.set(id, (r) => {
      if (r.ok) resolve({ naturalWidth: r.naturalWidth, naturalHeight: r.naturalHeight, levels: r.levels });
      else reject(new Error(r.error));
    });
    const req: DecodeRequest = { id, blob, maxSide: MAX_SIDE, maxPixels: MAX_PIXELS };
    worker.postMessage(req);
    return promise;
  }

  /** Drops decoded bitmaps no longer referenced (keeps blobs for undo). */
  release(keys: Iterable<string>): void {
    for (const k of keys) {
      const e = this.entries.get(k);
      if (!e) continue;
      this.dropBytes(e);
      this.entries.delete(k);
    }
  }
}

async function decodeOnMainThread(blob: Blob): Promise<DecodedImage> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    let w = img.naturalWidth;
    let h = img.naturalHeight;
    if (!w || !h) {
      // SVG without intrinsic size.
      w = SVG_DEFAULT;
      h = SVG_DEFAULT;
    }
    // Geometry stays the declared size; a small vector is rasterised larger so it stays crisp when zoomed.
    let rw = w;
    let rh = h;
    if (blob.type === 'image/svg+xml' && Math.max(w, h) < SVG_DEFAULT * 2) {
      const k = (SVG_DEFAULT * 2) / Math.max(w, h);
      rw = Math.round(w * k);
      rh = Math.round(h * k);
    }
    const sizes = computeMipSizes(rw, rh);
    const levels: ImageBitmap[] = [];
    const [w0, h0] = sizes[0]!;
    let prev = await createImageBitmap(img, { resizeWidth: w0, resizeHeight: h0, resizeQuality: 'high' });
    levels.push(prev);
    for (let i = 1; i < sizes.length; i++) {
      const [sw, sh] = sizes[i]!;
      prev = await createImageBitmap(prev, { resizeWidth: sw, resizeHeight: sh, resizeQuality: 'high' });
      levels.push(prev);
    }
    return { naturalWidth: w, naturalHeight: h, levels };
  } catch {
    throw new Error('This file could not be decoded as an image');
  } finally {
    URL.revokeObjectURL(url);
  }
}
