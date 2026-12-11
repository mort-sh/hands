import { describe, expect, it } from 'vitest';
import { Editor } from '../engine/editor';
import { Store } from '../engine/store';
import type { App } from './app';
import { radialSlices } from './radialSlices';

/** The slice catalog and its enabled rules (docs/TEST_API.md §12.4.4). */
function fakeApp(boards = 1): { app: App; editor: Editor } {
  const editor = new Editor();
  editor.setViewport(1000, 800);
  const app = {
    editor,
    chrome: new Store({ boards: Array.from({ length: boards }, (_, i) => ({ id: `b${i}` })) }),
    hands: { tuning: { snap: { enabled: true } } },
  } as unknown as App;
  return { app, editor };
}
const enabled = (app: App, ctx: 'item' | 'canvas', parent: string | null, targets: readonly string[]) =>
  Object.fromEntries(radialSlices(app, ctx, parent, targets).map((s) => [s.id, s.enabled]));

describe('radial slices (§12.4.4)', () => {
  it('lists the catalog in clockwise order with kinds', () => {
    const { app } = fakeApp();
    expect(radialSlices(app, 'item', null, []).map((s) => `${s.id}:${s.kind}`)).toEqual([
      'more:submenu',
      'rotate:scrub',
      'front:command',
      'scale:scrub',
      'delete:command',
      'duplicate:command',
      'back:command',
      'opacity:scrub',
    ]);
    expect(radialSlices(app, 'canvas', null, []).map((s) => s.id)).toEqual(['fit', 'zoom', 'redo', 'select-area', 'add', 'arrange-all', 'undo', 'more']);
    expect(radialSlices(app, 'canvas', 'add', []).map((s) => s.id)).toEqual(['samples', 'paste', 'add-files', 'add-url']);
  });

  it('a locked single target disables what would move, transform, restyle or delete it', () => {
    const { app, editor } = fakeApp();
    const [a] = editor.addImages(
      [
        { src: 'a', width: 100, height: 100 },
        { src: 'b', width: 100, height: 100 },
      ],
      { x: 0, y: 0 },
    );
    editor.toggleLock([a!]);
    const e = { ...enabled(app, 'item', null, [a!]), ...enabled(app, 'item', 'more', [a!]) };
    for (const id of ['rotate', 'scale', 'opacity', 'delete', 'crop', 'arrange', 'flip-h', 'flip-v', 'grayscale']) expect(e[id], id).toBe(false);
    // Z-order is not a move: a locked image can still be brought to front (it is at the bottom).
    for (const id of ['more', 'duplicate', 'lock', 'zoom-selection', 'select-more', 'front']) expect(e[id], id).toBe(true);
    expect(e.back).toBe(false);
  });

  it('front / back only when the order would change; arrange needs two unlocked targets', () => {
    const { app, editor } = fakeApp();
    const ids = editor.addImages(
      [
        { src: 'a', width: 100, height: 100 },
        { src: 'b', width: 100, height: 100 },
        { src: 'c', width: 100, height: 100 },
      ],
      { x: 0, y: 0 },
    );
    const top = editor.board.order().at(-1)!.id;
    const bottom = editor.board.order()[0]!.id;
    expect(enabled(app, 'item', null, [top]).front).toBe(false);
    expect(enabled(app, 'item', null, [top]).back).toBe(true);
    expect(enabled(app, 'item', null, [bottom]).back).toBe(false);
    expect(enabled(app, 'item', 'more', [top]).arrange).toBe(false);
    expect(enabled(app, 'item', 'more', ids).arrange).toBe(true);
    expect(enabled(app, 'item', null, ids).front).toBe(false); // all of them are already the top
  });

  it('canvas: undo / redo / arrange-all / board cycling follow what is possible', () => {
    const { app, editor } = fakeApp(1);
    let e = enabled(app, 'canvas', null, []);
    expect(e.undo).toBe(false);
    expect(e.redo).toBe(false);
    expect(e['arrange-all']).toBe(false);
    editor.addImages(
      [
        { src: 'a', width: 100, height: 100 },
        { src: 'b', width: 100, height: 100 },
      ],
      { x: 0, y: 0 },
    );
    e = enabled(app, 'canvas', null, []);
    expect(e.undo).toBe(true);
    expect(e['arrange-all']).toBe(true);
    expect(enabled(app, 'canvas', 'more', [])['next-board']).toBe(false);
    expect(enabled(fakeApp(2).app, 'canvas', 'more', [])['next-board']).toBe(true);
  });
});
