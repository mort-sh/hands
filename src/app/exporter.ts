// Lazy-loaded: board file export/import (zip via fflate) and PNG export.
import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { newId } from '../engine/board';
import type { Rect } from '../engine/math';
import { type View, drawItems, THEME } from '../engine/renderer';
import { BOARD_VERSION, type BoardRecord, parseBoard } from '../engine/serialize';
import type { App } from './app';

export const BOARD_FILE_EXT = '.hands';
const FORMAT = 'hands-board';
const KEY_RE = /^[a-z]{3}_[0-9a-zA-Z-]{4,80}$/;
const EXT_OF: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
};
const TYPE_OF_EXT: Record<string, string> = Object.fromEntries(Object.entries(EXT_OF).map(([t, e]) => [e, t]));

interface Manifest {
  format: typeof FORMAT;
  version: 1;
  exportedAt: number;
  board: BoardRecord;
  images: Record<string, { file: string; type: string; size: number }>;
}

export function safeFileName(name: string): string {
  const printable = [...name].filter((ch) => ch.charCodeAt(0) >= 32).join('');
  return (printable.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'board').slice(0, 80);
}

/** Triggers a browser download. */
export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Packs a board record and its blobs into a zip. Pure apart from blob reads. */
export async function packBoard(rec: BoardRecord, getBlob: (key: string) => Promise<Blob | null>): Promise<{ bytes: Uint8Array; missing: number }> {
  const files: Zippable = {};
  const images: Manifest['images'] = {};
  let missing = 0;
  for (const key of new Set(rec.items.map((i) => i.src))) {
    const blob = await getBlob(key);
    if (!blob) {
      missing++;
      continue;
    }
    const file = `images/${key}.${EXT_OF[blob.type] ?? 'bin'}`;
    // Images are already compressed: store them.
    files[file] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
    images[key] = { file, type: blob.type, size: blob.size };
  }
  const manifest: Manifest = { format: FORMAT, version: 1, exportedAt: Date.now(), board: rec, images };
  files['board.json'] = [strToU8(JSON.stringify(manifest)), { level: 6 }];
  return { bytes: zipSync(files), missing };
}

export interface UnpackedBoard {
  board: BoardRecord | null;
  /** Image blobs by key (board files) or by file name (plain zips of images). */
  blobs: Map<string, Blob>;
  dropped: number;
}

/** Reads a board zip (or any zip of images). Throws on unreadable input. */
export function unpackBoard(bytes: Uint8Array): UnpackedBoard {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new Error('That file isn’t a Hands board or a zip of images.');
  }
  const blobs = new Map<string, Blob>();
  const manifestBytes = entries['board.json'];
  if (!manifestBytes) {
    for (const [name, data] of Object.entries(entries)) {
      const ext = name.split('.').pop()?.toLowerCase() ?? '';
      const type = TYPE_OF_EXT[ext === 'jpeg' ? 'jpg' : ext];
      if (type && !name.startsWith('__MACOSX/')) blobs.set(name, new Blob([data.slice()], { type }));
    }
    if (!blobs.size) throw new Error('That zip contains no images.');
    return { board: null, blobs, dropped: 0 };
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(strFromU8(manifestBytes));
  } catch {
    throw new Error('The board file is damaged (unreadable board.json).');
  }
  const m = manifest as Partial<Manifest>;
  if (m.format !== FORMAT) throw new Error('That file isn’t a Hands board.');
  const parsed = parseBoard(m.board);
  if (!parsed.board) throw new Error(`The board file is damaged (${parsed.error}).`);
  for (const [key, info] of Object.entries(m.images ?? {})) {
    if (!KEY_RE.test(key) || !info || typeof info.file !== 'string') continue;
    const data = entries[info.file];
    if (data) blobs.set(key, new Blob([data.slice()], { type: typeof info.type === 'string' ? info.type : '' }));
  }
  // Items whose image is missing from the archive are dropped.
  const items = parsed.board.items.filter((it) => blobs.has(it.src));
  return { board: { ...parsed.board, items }, blobs, dropped: parsed.dropped + (parsed.board.items.length - items.length) };
}

export async function exportBoardFile(app: App): Promise<{ name: string; size: number; missing: number }> {
  await app.flushPersistence();
  const rec = app.persistence.snapshot!();
  const { bytes, missing } = await packBoard(rec, (k) => app.images.loadBlob(k));
  const name = `${safeFileName(rec.name)}${BOARD_FILE_EXT}`;
  download(new Blob([bytes.slice()], { type: 'application/zip' }), name);
  return { name, size: bytes.byteLength, missing };
}

/** Imports a board file as a new board (and switches to it), or a zip of images into the current board. */
export async function importBoardFile(app: App, file: File): Promise<{ boardId: string | null; items: number; dropped: number }> {
  const un = unpackBoard(new Uint8Array(await file.arrayBuffer()));
  if (!un.board) {
    const res = await app.ingest.addSources([...un.blobs].map(([name, blob]) => ({ kind: 'blob' as const, blob, name })));
    return { boardId: null, items: res.ids.length, dropped: res.failures.length };
  }
  for (const [key, blob] of un.blobs) {
    app.images.putBlob(key, blob);
    void app.persistence.putBlob(key, blob);
  }
  const base = file.name.replace(/\.(hands|zip)$/i, '') || un.board.name;
  const rec: BoardRecord = {
    ...un.board,
    version: BOARD_VERSION,
    id: newId('board'),
    name: base.slice(0, 120),
    updatedAt: Date.now(),
  };
  await app.persistence.putBoard(rec);
  await app.switchBoard(rec.id, rec);
  return { boardId: rec.id, items: rec.items.length, dropped: un.dropped };
}

export type PngScope = 'view' | 'selection' | 'board';

const MAX_SIDE = 8192;
const MAX_PIXELS = 40_000_000;

/** Renders the view / selection / whole board to a PNG at (up to) native image resolution. */
export async function renderPng(app: App, scope: PngScope): Promise<{ blob: Blob; width: number; height: number }> {
  const ed = app.editor;
  const items = scope === 'selection' ? ed.sortedByZ(ed.board.selection) : [...ed.board.order()];
  if (!items.length && scope !== 'view') throw new Error(scope === 'selection' ? 'Nothing is selected.' : 'The board is empty.');
  let rect: Rect;
  let scale: number;
  if (scope === 'view') {
    const k = Math.min(2, window.devicePixelRatio || 1);
    rect = { x: ed.camera.x, y: ed.camera.y, width: ed.viewport.width / ed.camera.zoom, height: ed.viewport.height / ed.camera.zoom };
    scale = ed.camera.zoom * k;
  } else {
    const r = { x: 0, y: 0, width: 0, height: 0 };
    ed.board.bounds(r, items.map((i) => i.id));
    const pad = Math.max(r.width, r.height) * 0.02;
    rect = { x: r.x - pad, y: r.y - pad, width: r.width + pad * 2, height: r.height + pad * 2 };
    // Native resolution: undo the typical display downscale so pixels match the sources.
    const scales = items.map((i) => i.scale).sort((a, b) => a - b);
    scale = Math.min(4, Math.max(1, 1 / scales[scales.length >> 1]!));
  }
  scale = Math.min(scale, MAX_SIDE / Math.max(rect.width, rect.height), Math.sqrt(MAX_PIXELS / Math.max(1, rect.width * rect.height)));
  const w = Math.max(1, Math.round(rect.width * scale));
  const h = Math.max(1, Math.round(rect.height * scale));
  app.images.evictionHold++;
  try {
    await Promise.all(items.map((it) => app.images.ensureFull(it.src)));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is unavailable.');
    ctx.fillStyle = THEME.bg;
    ctx.fillRect(0, 0, w, h);
    const view: View = { x: rect.x, y: rect.y, zoom: scale, width: w, height: h };
    drawItems(ctx, items, app.images, view, 1, performance.now(), 'filter' in ctx);
    const { promise, resolve, reject } = Promise.withResolvers<Blob>();
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed (image too large?).'))), 'image/png');
    return { blob: await promise, width: w, height: h };
  } finally {
    app.images.evictionHold--;
  }
}

export async function exportPng(app: App, scope: PngScope): Promise<{ name: string; width: number; height: number; size: number }> {
  const { blob, width, height } = await renderPng(app, scope);
  const name = `${safeFileName(app.persistence.boardName)}-${scope}.png`;
  download(blob, name);
  return { name, width, height, size: blob.size };
}
