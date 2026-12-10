/** True for elements where typing must not trigger board hotkeys or paste-to-board. */
export function isEditable(el: EventTarget | Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'file', 'color'].includes(type);
  }
  return false;
}

/** Floating layers: dialogs, sheets, menus, listboxes and Radix popper content. */
export const OVERLAY_SELECTOR =
  '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper]';

/**
 * True while `el` sits inside an overlay that is closing (its exit animation keeps it mounted and
 * focused for ~150 ms). Keys pressed then belong to the board, not to the vanishing overlay.
 */
export function inClosingOverlay(el: EventTarget | null): boolean {
  if (!(el instanceof Element)) return false;
  const o = el.closest(OVERLAY_SELECTOR);
  if (!o) return false;
  const state = o.getAttribute('data-state') ?? o.firstElementChild?.getAttribute('data-state');
  return state === 'closed';
}
