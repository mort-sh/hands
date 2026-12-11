import type { RadialContext, RadialHost, RadialSource, SliceKind, SliceSpec } from '../engine/radial';
import { actionById } from './actions';
import type { App } from './app';

/** Slice catalog (docs/TEST_API.md §12.4.4): id, chip label, kind — clockwise from up. */
type Entry = readonly [id: string, label: string, kind: SliceKind];

const ITEM: readonly Entry[] = [
  ['more', 'More', 'submenu'],
  ['rotate', 'Rotate', 'scrub'],
  ['front', 'To front', 'command'],
  ['scale', 'Scale', 'scrub'],
  ['delete', 'Delete', 'command'],
  ['duplicate', 'Duplicate', 'command'],
  ['back', 'To back', 'command'],
  ['opacity', 'Opacity', 'scrub'],
];
const ITEM_MORE: readonly Entry[] = [
  ['zoom-selection', 'Zoom to', 'command'],
  ['flip-h', 'Flip H', 'command'],
  ['flip-v', 'Flip V', 'command'],
  ['grayscale', 'Grayscale', 'command'],
  ['crop', 'Crop', 'command'],
  ['lock', 'Lock', 'command'],
  ['select-more', 'Select more', 'command'],
  ['arrange', 'Arrange', 'command'],
];
const CANVAS: readonly Entry[] = [
  ['fit', 'Fit all', 'command'],
  ['zoom', 'Zoom', 'scrub'],
  ['redo', 'Redo', 'command'],
  ['select-area', 'Select', 'drag'],
  ['add', 'Add', 'submenu'],
  ['arrange-all', 'Arrange all', 'command'],
  ['undo', 'Undo', 'command'],
  ['more', 'More', 'submenu'],
];
const CANVAS_ADD: readonly Entry[] = [
  ['samples', 'Samples', 'command'],
  ['paste', 'Paste', 'command'],
  ['add-files', 'Files…', 'command'],
  ['add-url', 'From URL…', 'command'],
];
const CANVAS_MORE: readonly Entry[] = [
  ['snap', 'Snapping', 'command'],
  ['select-all', 'Select all', 'command'],
  ['next-board', 'Next board', 'command'],
  ['settings', 'Settings', 'command'],
  ['quick-tutorial', 'Tutorial', 'command'],
  ['pause', 'Pause', 'command'],
  ['prev-board', 'Prev board', 'command'],
  ['reset-view', 'Reset view', 'command'],
];

/** Slice id → action id run for it (when they differ). */
const ACTION_OF: Record<string, string> = { 'select-more': 'select-mode', 'select-area': 'select-mode' };
/** Commands that open their own UI: no confirmation toast. */
const NO_TOAST: Record<string, true> = {
  settings: true,
  'quick-tutorial': true,
  'add-url': true,
  'add-files': true,
  'select-more': true,
  'select-area': true,
  snap: true,
};

function entries(context: RadialContext, parent: string | null): readonly Entry[] {
  if (context === 'item') return parent === 'more' ? ITEM_MORE : ITEM;
  if (parent === 'add') return CANVAS_ADD;
  if (parent === 'more') return CANVAS_MORE;
  return CANVAS;
}

/**
 * Whether `id` would change something now (§12.4.4). Item slices act on `targets`: locked items are
 * not moved, transformed, deleted or restyled; `crop` needs exactly one unlocked target, `arrange`
 * two; `front` / `back` only when the order would change. `lock` and submenus are always enabled.
 */
function enabled(app: App, context: RadialContext, id: string, targets: readonly string[]): boolean {
  const ed = app.editor;
  const b = ed.board;
  if (context === 'item') {
    let present = 0;
    let unlocked = 0;
    for (const t of targets) {
      const it = b.get(t);
      if (!it) continue;
      present++;
      if (!it.locked) unlocked++;
    }
    switch (id) {
      case 'rotate':
      case 'scale':
      case 'opacity':
      case 'delete':
      case 'flip-h':
      case 'flip-v':
      case 'grayscale':
        return unlocked > 0;
      case 'crop':
        return present === 1 && unlocked === 1;
      case 'arrange':
        return unlocked >= 2;
      case 'duplicate':
      case 'zoom-selection':
        return present > 0;
      case 'front':
      case 'back': {
        const set = new Set(targets.filter((t) => b.get(t)));
        if (!set.size) return false;
        const ord = b.order();
        const n = set.size;
        for (let i = 0; i < n; i++) {
          const it = id === 'front' ? ord[ord.length - 1 - i] : ord[i];
          if (!it || !set.has(it.id)) return true;
        }
        return false;
      }
      default:
        return true;
    }
  }
  switch (id) {
    case 'undo':
      return ed.history.canUndo;
    case 'redo':
      return ed.history.canRedo;
    case 'arrange-all': {
      let n = 0;
      for (const it of b.order()) if (!it.locked) n++;
      return n >= 2;
    }
    case 'next-board':
    case 'prev-board':
      return app.chrome.get().boards.length > 1;
    default:
      return true;
  }
}

function label(app: App, id: string, base: string, targets: readonly string[]): string {
  if (id === 'lock') return targets.some((t) => !app.editor.board.get(t)?.locked) ? 'Lock' : 'Unlock';
  if (id === 'snap') return app.hands.tuning.snap.enabled ? 'Snap off' : 'Snap on';
  if (id === 'pause') return app.editor.paused ? 'Resume' : 'Pause';
  return base;
}

/** Slices of one menu level with `enabled` evaluated now (also `listRadial`). */
export function radialSlices(app: App, context: RadialContext, parent: string | null, targets: readonly string[]): SliceSpec[] {
  return entries(context, parent).map(([id, l, kind]) => ({
    id,
    label: label(app, id, l, targets),
    kind,
    enabled: kind === 'submenu' || enabled(app, context, id, targets),
  }));
}

/** Runs a command / drag slice: the same code path as the action, with a toast (+ Undo). */
function run(app: App, id: string, info: { context: RadialContext; source: RadialSource; targets: readonly string[] }): void {
  const ed = app.editor;
  if (info.context === 'item') {
    const sel = ed.board.selection;
    if (sel.length !== info.targets.length || info.targets.some((t, i) => sel[i] !== t)) ed.select(info.targets);
  }
  if (id === 'select-more') {
    ed.select(info.targets);
    ed.setSelectMode(true);
    app.announce('Select mode');
    return;
  }
  if (id === 'select-area') {
    ed.setSelectMode(true);
    app.announce('Select mode');
    return;
  }
  if (id === 'add-files' && info.source === 'hand') {
    // A file picker needs a real user activation (browser rule).
    app.toast('Choosing files needs a click or a key press — or drop files on the board.', {
      kind: 'info',
      id: 'radial-action',
      action: { label: 'Choose files', onClick: () => app.uiEvents.emit('open-file-picker', undefined) },
    });
    return;
  }
  const action = actionById(ACTION_OF[id] ?? id);
  const before = ed.history.version;
  action.run(app);
  if (NO_TOAST[id]) return;
  const changed = id !== 'undo' && id !== 'redo' && ed.history.version !== before;
  const what = id === 'pause' ? (ed.paused ? 'Gestures paused' : 'Gestures resumed') : action.label;
  app.toast(what, {
    kind: 'info',
    id: 'radial-action',
    action: changed ? { label: 'Undo', onClick: () => ed.undo() } : undefined,
  });
  app.announce(what);
}

export function createRadialHost(app: App): RadialHost {
  return {
    slices: (context, parent, targets) => radialSlices(app, context, parent, targets),
    run: (id, info) => run(app, id, info),
  };
}
