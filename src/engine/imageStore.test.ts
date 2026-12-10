import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type DecodedImage, ImageStore } from './imageStore';

/** A decoded image with halving mip levels (fake bitmaps: only width/height/close are used). */
function decoded(side: number): DecodedImage {
  const levels = [];
  for (let s = side; s >= 64; s = Math.floor(s / 2)) levels.push({ width: s, height: s, close() {} } as unknown as ImageBitmap);
  return { naturalWidth: side, naturalHeight: side, levels } as DecodedImage;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('image memory budget', () => {
  it('detail that was in use when the budget dropped is evicted once idle, with no further trigger', () => {
    const store = new ImageStore();
    store.setDecoded('big', decoded(4096));
    const before = store.stats().detailBytes;
    expect(before).toBeGreaterThan(50 * 1024 * 1024);

    store.budget = 1024 * 1024;
    store.enforceBudget(performance.now()); // just used: must stay for now
    expect(store.stats()).toMatchObject({ detailBytes: before, evictions: 0 });

    vi.advanceTimersByTime(1600); // nothing else happens: no draw, no new image
    expect(store.stats()).toMatchObject({ detailBytes: 0, evictions: 1 });
  });

  it('keeps re-checking while detail stays in use, and stops once within budget', () => {
    const store = new ImageStore();
    store.setDecoded('a', decoded(2048));
    store.budget = 1024 * 1024;
    store.enforceBudget(performance.now());
    // Drawn again just before it would turn idle (the renderer refreshes lastUsed).
    vi.advanceTimersByTime(1000);
    store.get('a')!.lastUsed = performance.now();
    vi.advanceTimersByTime(1000);
    expect(store.stats().evictions).toBe(0);
    vi.advanceTimersByTime(1000);
    expect(store.stats().evictions).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});
