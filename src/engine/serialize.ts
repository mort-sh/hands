import type { ItemData } from './board';
import type { CameraState } from './camera';
import { MAX_ZOOM, MIN_ZOOM } from './camera';

export const BOARD_VERSION = 1;

export interface BoardRecord {
  version: typeof BOARD_VERSION;
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  camera: CameraState;
  items: ItemData[];
}

export function serializeBoard(
  meta: { id: string; name: string; createdAt: number },
  items: Iterable<ItemData>,
  camera: CameraState,
  now = Date.now(),
): BoardRecord {
  const out: ItemData[] = [];
  for (const it of items) {
    const d: ItemData = {
      id: it.id,
      kind: 'image',
      src: it.src,
      x: it.x,
      y: it.y,
      width: it.width,
      height: it.height,
      scale: it.scale,
      rotation: it.rotation,
      z: it.z,
      flipX: it.flipX,
      flipY: it.flipY,
      locked: it.locked,
      opacity: it.opacity,
      grayscale: it.grayscale,
    };
    if (it.name !== undefined) d.name = it.name;
    if (it.crop) d.crop = { ...it.crop };
    out.push(d);
  }
  out.sort((a, b) => a.z - b.z);
  return {
    version: BOARD_VERSION,
    id: meta.id,
    name: meta.name,
    createdAt: meta.createdAt,
    updatedAt: now,
    camera: { x: camera.x, y: camera.y, zoom: camera.zoom },
    items: out,
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length < 512;

/** Validates one persisted item; returns a clean copy or null if unusable. Tolerates missing optional flags. */
export function parseItem(raw: unknown): ItemData | null {
  if (!isObj(raw)) return null;
  const { id, src, x, y, width, height } = raw;
  if (!str(id) || !str(src) || !num(x) || !num(y) || !num(width) || !num(height)) return null;
  if (width <= 0 || height <= 0) return null;
  const scale = num(raw.scale) && raw.scale > 0 ? raw.scale : 1;
  const it: ItemData = {
    id,
    kind: 'image',
    src,
    x,
    y,
    width,
    height,
    scale,
    rotation: num(raw.rotation) ? raw.rotation : 0,
    z: num(raw.z) ? raw.z : 0,
    flipX: raw.flipX === true,
    flipY: raw.flipY === true,
    locked: raw.locked === true,
    opacity: num(raw.opacity) ? Math.min(1, Math.max(0.05, raw.opacity)) : 1,
    grayscale: raw.grayscale === true,
  };
  if (typeof raw.name === 'string') it.name = raw.name.slice(0, 256);
  const c = isObj(raw.crop) ? raw.crop : null;
  if (
    c &&
    num(c.x) &&
    num(c.y) &&
    num(c.width) &&
    num(c.height) &&
    num(c.srcWidth) &&
    num(c.srcHeight) &&
    c.width > 0 &&
    c.height > 0 &&
    c.x >= 0 &&
    c.y >= 0 &&
    c.x + c.width <= c.srcWidth + 1e-6 &&
    c.y + c.height <= c.srcHeight + 1e-6
  ) {
    it.crop = { x: c.x, y: c.y, width: c.width, height: c.height, srcWidth: c.srcWidth, srcHeight: c.srcHeight };
    it.width = c.width;
    it.height = c.height;
  }
  return it;
}

export interface ParseResult {
  board: BoardRecord | null;
  /** Number of items dropped because they were invalid. */
  dropped: number;
  error: string | null;
}

/** Parses a persisted board defensively: invalid items are dropped individually; a broken record yields null. */
export function parseBoard(raw: unknown): ParseResult {
  if (!isObj(raw)) return { board: null, dropped: 0, error: 'Board record is not an object' };
  if (raw.version !== BOARD_VERSION) return { board: null, dropped: 0, error: `Unsupported board version ${String(raw.version)}` };
  if (!str(raw.id)) return { board: null, dropped: 0, error: 'Board id missing' };
  const cam = isObj(raw.camera) ? raw.camera : {};
  const camera: CameraState = {
    x: num(cam.x) ? cam.x : 0,
    y: num(cam.y) ? cam.y : 0,
    zoom: num(cam.zoom) && cam.zoom >= MIN_ZOOM && cam.zoom <= MAX_ZOOM ? cam.zoom : 1,
  };
  const itemsRaw = Array.isArray(raw.items) ? raw.items : [];
  const items: ItemData[] = [];
  const seen = new Set<string>();
  let dropped = Array.isArray(raw.items) ? 0 : 1;
  for (const r of itemsRaw) {
    const it = parseItem(r);
    if (!it || seen.has(it.id)) {
      dropped++;
      continue;
    }
    seen.add(it.id);
    items.push(it);
  }
  items.sort((a, b) => a.z - b.z);
  items.forEach((it, i) => (it.z = i));
  return {
    board: {
      version: BOARD_VERSION,
      id: raw.id,
      name: typeof raw.name === 'string' ? raw.name.slice(0, 128) : 'Board',
      createdAt: num(raw.createdAt) ? raw.createdAt : Date.now(),
      updatedAt: num(raw.updatedAt) ? raw.updatedAt : Date.now(),
      camera,
      items,
    },
    dropped,
    error: null,
  };
}
