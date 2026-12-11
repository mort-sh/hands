import type { App } from './app';
import { inClosingOverlay, isEditable } from './dom';

export type ActionGroup = 'Board' | 'Edit' | 'Image' | 'Layout' | 'View' | 'Hands' | 'Help';

export interface Action {
  id: string;
  label: string;
  /** Display chips, e.g. ['⌘', 'Z']. */
  keys?: string[];
  group: ActionGroup;
  /** Extra words the command palette matches. */
  keywords?: string;
  run: (app: App) => void;
  /** Hidden from the command palette (e.g. needs a pointer position). */
  paletteHidden?: boolean;
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
export const MOD = isMac ? '⌘' : 'Ctrl';

const sel = (app: App) => app.editor.board.selection;

function openContextMenuForSelection(app: App): void {
  const ed = app.editor;
  const r = { x: 0, y: 0, width: 0, height: 0 };
  const p = ed.board.selection.length && ed.board.bounds(r, ed.board.selection)
    ? app.worldToScreen({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
    : { x: ed.viewport.width / 2, y: ed.viewport.height / 2 };
  app.uiEvents.emit('context-menu', {
    x: Math.min(Math.max(p.x, 16), ed.viewport.width - 16),
    y: Math.min(Math.max(p.y, 16), ed.viewport.height - 16),
    itemId: ed.board.selection[0] ?? null,
  });
}

export const ACTIONS: Action[] = [
  // Board
  { id: 'add-files', label: 'Add images…', keys: [MOD, 'O'], group: 'Board', keywords: 'open upload file', run: (a) => a.uiEvents.emit('open-file-picker', undefined) },
  { id: 'add-url', label: 'Add image from URL…', group: 'Board', keywords: 'link web', run: (a) => a.uiEvents.emit('open-url-dialog', undefined) },
  { id: 'paste', label: 'Paste', keys: [MOD, 'V'], group: 'Board', keywords: 'clipboard', run: (a) => void a.pasteFromClipboard() },
  { id: 'samples', label: 'Add sample images', group: 'Board', keywords: 'demo example', run: (a) => void a.addSamples() },
  { id: 'new-board', label: 'New board', group: 'Board', keywords: 'create', run: (a) => void a.createBoard() },
  { id: 'next-board', label: 'Next board', group: 'Board', keywords: 'switch cycle', run: (a) => void a.cycleBoard(1) },
  { id: 'prev-board', label: 'Previous board', group: 'Board', keywords: 'switch cycle back', run: (a) => void a.cycleBoard(-1) },
  { id: 'export-board', label: 'Export board file…', keys: [MOD, '⇧', 'E'], group: 'Board', keywords: 'save download backup zip', run: (a) => void a.exportBoard() },
  { id: 'import-board', label: 'Import board file…', keys: [MOD, '⇧', 'O'], group: 'Board', keywords: 'load open zip', run: (a) => a.uiEvents.emit('open-import-picker', undefined) },
  { id: 'export-png-view', label: 'Export view as PNG', keys: [MOD, 'E'], group: 'Board', keywords: 'image screenshot save', run: (a) => void a.exportPng('view') },
  { id: 'export-png-selection', label: 'Export selection as PNG', group: 'Board', keywords: 'image save', run: (a) => void a.exportPng('selection') },
  { id: 'export-png-board', label: 'Export whole board as PNG', group: 'Board', keywords: 'image save all', run: (a) => void a.exportPng('board') },
  // Edit
  { id: 'undo', label: 'Undo', keys: [MOD, 'Z'], group: 'Edit', run: (a) => a.editor.undo() },
  { id: 'redo', label: 'Redo', keys: [MOD, '⇧', 'Z'], group: 'Edit', run: (a) => a.editor.redo() },
  { id: 'select-all', label: 'Select all', keys: [MOD, 'A'], group: 'Edit', run: (a) => a.editor.selectAll() },
  { id: 'select-mode', label: 'Select mode', group: 'Edit', keywords: 'multi select several pick toggle', run: (a) => a.editor.setSelectMode(!a.editor.selectMode) },
  { id: 'radial', label: 'Radial menu', keys: ['R'], group: 'Edit', keywords: 'pie wheel quick menu', run: (a) => a.toggleRadial() },
  { id: 'deselect', label: 'Deselect', keys: ['Esc'], group: 'Edit', keywords: 'clear selection', run: (a) => a.editor.clearSelection() },
  { id: 'duplicate', label: 'Duplicate', keys: [MOD, 'D'], group: 'Edit', keywords: 'copy clone', run: (a) => a.editor.duplicate(sel(a)) },
  { id: 'delete', label: 'Delete', keys: ['⌫'], group: 'Edit', keywords: 'remove', run: (a) => a.editor.deleteItems(sel(a)) },
  {
    id: 'remove-broken',
    label: 'Remove images that failed to load',
    group: 'Edit',
    keywords: 'missing broken error',
    run: (a) => {
      const ids = [...a.editor.board.items.values()].filter((it) => a.images.get(it.src)?.status === 'error').map((it) => it.id);
      if (ids.length) a.editor.deleteItems(ids);
      else a.toast('No broken images on this board.', { kind: 'info' });
    },
  },
  { id: 'context-menu', label: 'Open context menu', keys: ['⇧', 'F10'], group: 'Edit', paletteHidden: true, run: (a) => openContextMenuForSelection(a) },
  // Image
  { id: 'flip-h', label: 'Flip horizontal', keys: ['H'], group: 'Image', keywords: 'mirror', run: (a) => a.editor.toggleFlip(sel(a), 'x') },
  { id: 'flip-v', label: 'Flip vertical', keys: ['V'], group: 'Image', keywords: 'mirror', run: (a) => a.editor.toggleFlip(sel(a), 'y') },
  { id: 'grayscale', label: 'Grayscale', keys: ['G'], group: 'Image', keywords: 'black white colour color', run: (a) => a.editor.toggleGrayscale(sel(a)) },
  { id: 'lock', label: 'Lock / unlock', keys: ['L'], group: 'Image', keywords: 'pin freeze', run: (a) => a.editor.toggleLock(sel(a)) },
  {
    id: 'crop',
    label: 'Crop',
    keys: ['⇧', 'C'],
    group: 'Image',
    keywords: 'trim cut',
    run: (a) => {
      const id = a.editor.board.selection.length === 1 ? a.editor.board.selection[0]! : null;
      if (!id || !a.editor.beginCrop(id)) a.toast('Select one unlocked image to crop.', { kind: 'info' });
    },
  },
  {
    id: 'reset-crop',
    label: 'Reset crop',
    group: 'Image',
    keywords: 'uncrop restore',
    run: (a) => {
      for (const id of sel(a)) if (a.editor.board.get(id)?.crop) a.editor.setCrop(id, null);
    },
  },
  { id: 'opacity-100', label: 'Opacity 100%', group: 'Image', keywords: 'transparency', run: (a) => a.editor.setOpacity(sel(a), 1) },
  { id: 'opacity-75', label: 'Opacity 75%', group: 'Image', keywords: 'transparency', run: (a) => a.editor.setOpacity(sel(a), 0.75) },
  { id: 'opacity-50', label: 'Opacity 50%', group: 'Image', keywords: 'transparency', run: (a) => a.editor.setOpacity(sel(a), 0.5) },
  { id: 'opacity-25', label: 'Opacity 25%', group: 'Image', keywords: 'transparency', run: (a) => a.editor.setOpacity(sel(a), 0.25) },
  // Layout
  { id: 'front', label: 'Bring to front', keys: ['⇧', ']'], group: 'Layout', keywords: 'z order raise', run: (a) => a.editor.reorder(sel(a), 'front') },
  { id: 'forward', label: 'Bring forward', keys: [']'], group: 'Layout', keywords: 'z order raise', run: (a) => a.editor.reorder(sel(a), 'forward') },
  { id: 'backward', label: 'Send backward', keys: ['['], group: 'Layout', keywords: 'z order lower', run: (a) => a.editor.reorder(sel(a), 'backward') },
  { id: 'back', label: 'Send to back', keys: ['⇧', '['], group: 'Layout', keywords: 'z order lower', run: (a) => a.editor.reorder(sel(a), 'back') },
  { id: 'arrange', label: 'Arrange (pack tightly)', keys: ['⇧', 'A'], group: 'Layout', keywords: 'optimize pack tidy auto layout', run: (a) => a.editor.arrange(sel(a)) },
  { id: 'arrange-all', label: 'Arrange whole board', group: 'Layout', keywords: 'optimize pack tidy auto layout everything', run: (a) => a.editor.arrange() },
  { id: 'align-left', label: 'Align left edges', group: 'Layout', run: (a) => a.editor.align(sel(a), 'left') },
  { id: 'align-hcenter', label: 'Align horizontal centres', group: 'Layout', keywords: 'center', run: (a) => a.editor.align(sel(a), 'hcenter') },
  { id: 'align-right', label: 'Align right edges', group: 'Layout', run: (a) => a.editor.align(sel(a), 'right') },
  { id: 'align-top', label: 'Align top edges', group: 'Layout', run: (a) => a.editor.align(sel(a), 'top') },
  { id: 'align-vcenter', label: 'Align vertical centres', group: 'Layout', keywords: 'middle center', run: (a) => a.editor.align(sel(a), 'vcenter') },
  { id: 'align-bottom', label: 'Align bottom edges', group: 'Layout', run: (a) => a.editor.align(sel(a), 'bottom') },
  { id: 'distribute-h', label: 'Distribute horizontally', group: 'Layout', keywords: 'space evenly', run: (a) => a.editor.distribute(sel(a), 'h') },
  { id: 'distribute-v', label: 'Distribute vertically', group: 'Layout', keywords: 'space evenly', run: (a) => a.editor.distribute(sel(a), 'v') },
  { id: 'match-height', label: 'Match heights', group: 'Layout', keywords: 'normalize same size', run: (a) => a.editor.normalizeSize(sel(a), 'height') },
  { id: 'match-width', label: 'Match widths', group: 'Layout', keywords: 'normalize same size', run: (a) => a.editor.normalizeSize(sel(a), 'width') },
  { id: 'snap', label: 'Snapping on / off', keys: ['⇧', 'S'], group: 'Layout', keywords: 'smart guides align magnet snap', run: (a) => a.setSnapping(!a.hands.tuning.snap.enabled) },
  // View
  { id: 'fit', label: 'Fit all', keys: ['F'], group: 'View', keywords: 'zoom extents', run: (a) => a.editor.fitAll() },
  { id: 'zoom-selection', label: 'Zoom to selection', keys: ['⇧', 'F'], group: 'View', run: (a) => a.editor.zoomToSelection() },
  { id: 'zoom-100', label: 'Zoom to 100%', keys: ['0'], group: 'View', keywords: 'actual size', run: (a) => a.editor.zoomTo(1) },
  { id: 'zoom-in', label: 'Zoom in', keys: ['+'], group: 'View', run: (a) => a.editor.zoomBy(1.25) },
  { id: 'zoom-out', label: 'Zoom out', keys: ['−'], group: 'View', run: (a) => a.editor.zoomBy(0.8) },
  { id: 'reset-view', label: 'Reset view', group: 'View', keywords: 'origin home', run: (a) => a.editor.resetView() },
  { id: 'hud', label: 'Performance HUD', keys: ['`'], group: 'View', keywords: 'fps latency stats debug', run: (a) => a.setHud(!a.chrome.get().hud) },
  // Hands
  { id: 'pause', label: 'Pause / resume gestures', keys: ['P'], group: 'Hands', run: (a) => a.hands.togglePaused() },
  { id: 'camera', label: 'Camera on / off', keys: ['C'], group: 'Hands', keywords: 'webcam hand tracking', run: (a) => a.toggleCamera() },
  { id: 'settings', label: 'Hand & gesture settings…', keys: [MOD, ','], group: 'Hands', keywords: 'preferences options sensitivity remap', run: (a) => a.uiEvents.emit('open-settings', undefined) },
  { id: 'tutorial', label: 'Interactive gesture tour', group: 'Hands', keywords: 'tutorial coach learn help practise', run: (a) => a.uiEvents.emit('start-tutorial', undefined) },
  { id: 'simulate', label: 'Simulate hand with mouse', group: 'Hands', keywords: 'debug test fake', run: (a) => void a.setSimulate(!a.chrome.get().simulate) },
  { id: 'preview', label: 'Show / hide camera preview', group: 'Hands', keywords: 'pip video', run: (a) => a.setPreviewHidden(!a.chrome.get().previewHidden) },
  // Help
  { id: 'palette', label: 'Command palette', keys: [MOD, 'K'], group: 'Help', paletteHidden: true, run: (a) => a.uiEvents.emit('open-palette', undefined) },
  { id: 'help', label: 'Shortcuts & gestures', keys: ['?'], group: 'Help', keywords: 'keyboard cheat sheet', run: (a) => a.uiEvents.emit('toggle-help', undefined) },
  { id: 'quick-tutorial', label: 'Tutorial — quick start', group: 'Help', keywords: 'learn how it works guide intro onboarding', run: (a) => a.uiEvents.emit('open-tutorial', undefined) },
];

const BY_ID = new Map(ACTIONS.map((a) => [a.id, a]));

export function actionById(id: string): Action {
  const a = BY_ID.get(id);
  if (!a) throw new Error(`unknown action ${id}`);
  return a;
}

/** Global hotkeys. Ignored while typing or while a modal dialog / menu has focus. */
export function installKeyboard(app: App): () => void {
  const ed = app.editor;
  const run = (id: string) => actionById(id).run(app);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key;
    // Holding ⌘ / Ctrl suspends snapping during a drag (hand gestures read it from here).
    if (k === 'Meta' || k === 'Control') {
      ed.snapSuspended = true;
      return;
    }
    // Focus still inside an overlay that is animating closed counts as the board's.
    const closing = inClosingOverlay(e.target);
    const editable = !closing && isEditable(e.target);
    // ⌘K works everywhere except inside text fields of other dialogs.
    if (mod && k.toLowerCase() === 'k' && !editable) {
      e.preventDefault();
      run('palette');
      return;
    }
    if (editable) return;
    // The radial menu takes the keys while open (board hotkeys are inactive meanwhile).
    const radial = app.hands.radial;
    if (radial.isOpen && !closing) {
      if (radial.key(k, e.shiftKey)) e.preventDefault();
      return;
    }
    const inDialog =
      !closing && e.target instanceof Element && !!e.target.closest('[role="dialog"],[role="menu"],[role="alertdialog"],[role="listbox"]');

    if (k === ' ' && !mod) {
      if (inDialog || (e.target instanceof HTMLElement && e.target.closest('button'))) return;
      e.preventDefault();
      if (app.pointer && !app.pointer.spaceHeld) app.pointer.setSpaceHeld(true);
      return;
    }
    if (inDialog) return;

    // Crop mode keys come first.
    if (ed.cropId && (k === 'Enter' || k === 'Escape')) {
      e.preventDefault();
      ed.endCrop();
      return;
    }

    if (mod) {
      const lower = k.toLowerCase();
      let id: string | null = null;
      if (lower === 'z') id = e.shiftKey ? 'redo' : 'undo';
      else if (lower === 'y') id = 'redo';
      else if (lower === 'a') id = 'select-all';
      else if (lower === 'd') id = 'duplicate';
      else if (lower === 'o') id = e.shiftKey ? 'import-board' : 'add-files';
      else if (lower === 'e') id = e.shiftKey ? 'export-board' : 'export-png-view';
      else if (k === ',') id = 'settings';
      else if (k === '0') id = 'zoom-100';
      else if (k === '=' || k === '+') id = 'zoom-in';
      else if (k === '-') id = 'zoom-out';
      if (id) {
        e.preventDefault();
        run(id);
      }
      return;
    }
    if (e.altKey) return;
    if (k === 'F10' && e.shiftKey) {
      e.preventDefault();
      run('context-menu');
      return;
    }
    if (k === 'ContextMenu') {
      e.preventDefault();
      run('context-menu');
      return;
    }

    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const arrow = arrows[k];
    if (arrow) {
      if (!ed.board.selection.length) return;
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      ed.nudge(ed.board.selection, arrow[0] * step, arrow[1] * step);
      return;
    }
    const lower = k.toLowerCase();
    let id: string | null = null;
    switch (k) {
      case 'Delete':
      case 'Backspace':
        id = 'delete';
        break;
      case 'Escape':
        // Select mode ends first (the selection is kept), then Esc deselects.
        if (ed.selectMode) {
          e.preventDefault();
          ed.setSelectMode(false);
          return;
        }
        id = 'deselect';
        break;
      case '0':
        id = 'zoom-100';
        break;
      case ']':
        id = 'forward';
        break;
      case '[':
        id = 'backward';
        break;
      case '}':
        id = 'front';
        break;
      case '{':
        id = 'back';
        break;
      case '?':
        id = 'help';
        break;
      case '`':
        id = 'hud';
        break;
      case '=':
      case '+':
        id = 'zoom-in';
        break;
      case '-':
      case '_':
        id = 'zoom-out';
        break;
      default:
        if (lower === 'f') id = e.shiftKey ? 'zoom-selection' : 'fit';
        else if (lower === 'h') id = 'flip-h';
        else if (lower === 'v') id = 'flip-v';
        else if (lower === 'l') id = 'lock';
        else if (lower === 'g') id = 'grayscale';
        else if (lower === 'p') id = 'pause';
        else if (lower === 'r' && !e.shiftKey) id = 'radial';
        else if (lower === 'c') id = e.shiftKey ? 'crop' : 'camera';
        else if (lower === 'a' && e.shiftKey) id = 'arrange';
        else if (lower === 's' && e.shiftKey) id = 'snap';
        break;
    }
    if (id) {
      e.preventDefault();
      run(id);
    }
  };

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === ' ') app.pointer?.setSpaceHeld(false);
    if (e.key === 'Meta' || e.key === 'Control') ed.snapSuspended = false;
  };
  const onBlur = () => {
    app.pointer?.setSpaceHeld(false);
    ed.snapSuspended = false;
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onBlur);
  return () => {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onBlur);
  };
}
