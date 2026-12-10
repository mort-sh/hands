import type { Editor, NewImage, PlaceOptions } from './editor';
import type { ImageStore } from './imageStore';
import type { Vec2 } from './math';
import type { Persistence } from './persistence';

export const ACCEPTED_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/svg+xml',
  'image/bmp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
] as const;

const EXT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jfif: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};

export class IngestError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = 'IngestError';
  }
}

/** Resolves the effective MIME type (sniffing by extension when the browser gives none). */
export function effectiveType(blob: Blob, name?: string): string | null {
  const t = blob.type.toLowerCase().split(';')[0]!.trim();
  if ((ACCEPTED_TYPES as readonly string[]).includes(t)) return t === 'image/vnd.microsoft.icon' ? 'image/x-icon' : t;
  if (t && t !== 'application/octet-stream') return null;
  const ext = name?.split('.').pop()?.toLowerCase();
  return ext ? (EXT_TYPES[ext] ?? null) : null;
}

async function hashBlob(blob: Blob): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    const bytes = new Uint8Array(buf);
    let hex = '';
    for (let i = 0; i < 16; i++) hex += bytes[i]!.toString(16).padStart(2, '0');
    return `sha_${hex}`;
  }
  return `rnd_${crypto.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;
}

/** Extracts candidate image URLs from HTML (e.g. an <img> dragged from another tab). */
export function urlsFromHtml(html: string): string[] {
  const out: string[] = [];
  const re = /<img[^>]+src\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) out.push(m[1]!.replace(/&amp;/g, '&'));
  return out;
}

export function looksLikeUrl(text: string): boolean {
  const s = text.trim();
  return /^(https?:\/\/|data:image\/)\S+$/i.test(s);
}

export interface IngestResult {
  ids: string[];
  failures: { name: string; message: string }[];
}

/**
 * Turns files / blobs / URLs into board items: validate → content-hash → persist blob → decode
 * (off-main-thread) → add as ONE undo step per user action.
 */
export class Ingest {
  /** Called once per failed source with a user-facing message. */
  onFailure: ((message: string) => void) | null = null;
  /** World point to place pasted / picked items near, if any. */
  pointerWorld: () => Vec2 | null = () => null;

  constructor(
    private readonly editor: Editor,
    private readonly images: ImageStore,
    private readonly persistence: Persistence,
  ) {}

  /** Prepares one blob; throws IngestError on failure. */
  async prepare(blob: Blob, name?: string): Promise<NewImage> {
    const type = effectiveType(blob, name);
    if (!type) {
      throw new IngestError(
        `${name ? `“${name}”` : 'That file'} isn't a supported image (use PNG, JPEG, WebP, GIF, AVIF or SVG).`,
      );
    }
    const typed = blob.type === type ? blob : new Blob([blob], { type });
    const key = await hashBlob(typed);
    let entry = this.images.get(key);
    if (!entry || entry.status !== 'ready') {
      let decoded;
      try {
        decoded = await this.images.decode(typed);
      } catch {
        throw new IngestError(`${name ? `“${name}”` : 'That image'} couldn't be decoded — the file may be damaged.`);
      }
      entry = this.images.setDecoded(key, decoded);
    }
    this.images.putBlob(key, typed);
    // Once stored, the in-memory copy is dropped; re-decodes and exports read it back from storage.
    void this.persistence.putBlob(key, typed).then((stored) => {
      if (stored) this.images.forgetBlob(key);
    });
    const img: NewImage = { src: key, width: entry.naturalWidth, height: entry.naturalHeight };
    if (name) img.name = name.slice(0, 200);
    return img;
  }

  /** Fetches an image URL (CORS) into a blob. */
  async fetchUrl(url: string): Promise<{ blob: Blob; name: string }> {
    let res: Response;
    try {
      res = await fetch(url, { mode: 'cors', credentials: 'omit' });
    } catch {
      throw new IngestError(
        url.startsWith('data:')
          ? 'That image data is invalid.'
          : "That site doesn't allow its images to be copied directly (CORS), or it's offline. Save the image and drop the file instead.",
      );
    }
    if (!res.ok) throw new IngestError(`The image couldn't be downloaded (HTTP ${res.status}).`);
    const blob = await res.blob();
    let name = 'image';
    try {
      if (!url.startsWith('data:')) name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'image');
    } catch {
      /* keep default */
    }
    return { blob, name };
  }

  private placement(near?: Vec2 | null): PlaceOptions {
    const p = near ?? this.pointerWorld();
    return p ? { near: p } : {};
  }

  /** Adds all sources as one undo step; failures are reported individually and skipped. */
  async addSources(
    sources: readonly ({ kind: 'blob'; blob: Blob; name?: string } | { kind: 'url'; url: string })[],
    near?: Vec2 | null,
    extra?: PlaceOptions,
  ): Promise<IngestResult> {
    const settled = await Promise.allSettled(
      sources.map(async (s) => {
        if (s.kind === 'blob') return this.prepare(s.blob, s.name);
        const { blob, name } = await this.fetchUrl(s.url);
        return this.prepare(blob, name);
      }),
    );
    const ok: NewImage[] = [];
    const failures: IngestResult['failures'] = [];
    settled.forEach((r, i) => {
      if (r.status === 'fulfilled') ok.push(r.value);
      else {
        const s = sources[i]!;
        const message = r.reason instanceof IngestError ? r.reason.message : `Couldn't add the image (${String(r.reason)}).`;
        failures.push({ name: s.kind === 'blob' ? (s.name ?? 'image') : s.url, message });
        this.onFailure?.(message);
      }
    });
    const ids = ok.length ? this.editor.addImages(ok, { ...this.placement(near), ...extra }) : [];
    return { ids, failures };
  }

  addFiles(files: Iterable<File>, near?: Vec2 | null): Promise<IngestResult> {
    return this.addSources(
      [...files].map((f) => ({ kind: 'blob' as const, blob: f, name: f.name })),
      near,
    );
  }

  addUrl(url: string, near?: Vec2 | null, extra?: PlaceOptions): Promise<IngestResult> {
    return this.addSources([{ kind: 'url', url: url.trim() }], near, extra);
  }

  /** Handles a DataTransfer from drop or paste. Returns null if it contained nothing usable. */
  async addDataTransfer(dt: DataTransfer, near?: Vec2 | null): Promise<IngestResult | null> {
    const files: File[] = [];
    for (const f of Array.from(dt.files ?? [])) files.push(f);
    if (!files.length && dt.items) {
      for (const item of Array.from(dt.items)) {
        if (item.kind === 'file') {
          const f = item.getAsFile();
          if (f) files.push(f);
        }
      }
    }
    if (files.length) return this.addFiles(files, near);
    const urls: string[] = [];
    const uriList = dt.getData('text/uri-list');
    if (uriList) for (const line of uriList.split(/\r?\n/)) if (line && !line.startsWith('#') && looksLikeUrl(line)) urls.push(line.trim());
    if (!urls.length) {
      const html = dt.getData('text/html');
      if (html) urls.push(...urlsFromHtml(html).filter(looksLikeUrl));
    }
    if (!urls.length) {
      const text = dt.getData('text/plain');
      if (text && looksLikeUrl(text)) urls.push(text.trim());
    }
    if (!urls.length) return null;
    return this.addSources(
      [...new Set(urls)].map((url) => ({ kind: 'url' as const, url })),
      near,
    );
  }
}
