/**
 * Focus return for overlays that have no Radix trigger of their own — dialogs opened by hotkeys,
 * toolbar buttons wrapped in tooltips, menu items or app actions. Radix restores focus only to its
 * own trigger, so without this focus fell to <body> on close. We remember the last control the
 * user focused or pressed outside any overlay and hand focus back to it (WAI-ARIA dialog pattern).
 */

import { HAND_POINTER_ID, TEXT_ENTRY } from '../app/handUi';
import { OVERLAY_SELECTOR as OVERLAY } from '../app/dom';

const CONTROL = 'button,a[href],input,select,textarea,[tabindex]:not([tabindex="-1"])';
const OPEN_OVERLAY = '[role="dialog"][data-state="open"],[role="alertdialog"][data-state="open"],[role="menu"][data-state="open"]';
const OPEN_MODAL = '[role="dialog"][data-state="open"],[role="alertdialog"][data-state="open"]';

let opener: HTMLElement | null = null;
/** The last press came from the hand UI (synthetic pointer events with the hand's pointer id). */
let handInput = false;
let installed = false;

export function installFocusTracking(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  document.addEventListener(
    'focusin',
    (e) => {
      const t = e.target;
      if (!(t instanceof HTMLElement) || t === document.body || t.closest(OVERLAY)) return;
      opener = t;
      // After a hand press, focus never parks on a chrome control outside the open overlays —
      // Radix hands it back to a menu trigger or dialog opener on close. Parked there it would
      // show its tooltip and let Space / Enter re-trigger it; text fields keep it (§12.2.5).
      if (handInput && !t.matches(TEXT_ENTRY)) t.blur();
    },
    true,
  );
  // Safari does not focus buttons on click, so pressing one must count as "opening from" it too;
  // pressing the canvas or empty chrome forgets the previous opener (focus then belongs to <body>).
  // While a dialog is open, a press outside it (backdrop, canvas) is the dismissal itself: the
  // opener stays, so an outside-click close returns focus exactly like Esc or the close button.
  document.addEventListener(
    'pointerdown',
    (e) => {
      const t = e.target;
      if (!(t instanceof Element) || t.closest(OVERLAY) || document.querySelector(OPEN_MODAL)) return;
      const control = t.closest(CONTROL);
      opener = control instanceof HTMLElement ? control : null;
    },
    true,
  );
  // Input modality for focus rings: browsers keep `:focus-visible` on elements that get focus
  // programmatically after a keyboard interaction (e.g. a menu trigger regaining focus when a
  // tour is closed with the mouse). Rings are shown only while the keyboard was used last
  // (see `html[data-modality]` in index.css).
  const root = document.documentElement;
  root.dataset.modality = 'pointer';
  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Shift' || e.key === 'Control' || e.key === 'Alt' || e.key === 'Meta') return;
      handInput = false;
      if (root.dataset.modality !== 'keyboard') root.dataset.modality = 'keyboard';
    },
    true,
  );
  document.addEventListener(
    'pointerdown',
    (e) => {
      handInput = !e.isTrusted && e instanceof PointerEvent && e.pointerId === HAND_POINTER_ID;
      if (root.dataset.modality !== 'pointer') root.dataset.modality = 'pointer';
    },
    true,
  );
}

/**
 * `onCloseAutoFocus` handler: focus the control that opened the overlay. If another overlay is
 * already open (one dialog replaced another), leave focus to it; with no opener, release focus to
 * <body> so board hotkeys work immediately.
 */
export function returnFocus(e: Event): void {
  e.preventDefault();
  if (document.querySelector(OPEN_OVERLAY)) return;
  const el = opener;
  if (el?.isConnected && !(el as HTMLButtonElement).disabled && !el.closest('[inert],[aria-hidden="true"]')) {
    el.focus({ preventScroll: true });
    return;
  }
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.closest(OVERLAY)) active.blur();
}

/**
 * For panels that are not Radix overlays (the gesture tour): remembers the current opener and
 * returns a function that gives focus back to it if focus was left on <body> (the panel's own
 * controls were removed with it). Pointer modality hides the ring, so a mouse close shows none.
 */
export function captureOpener(): () => void {
  const el = opener;
  return () => {
    const active = document.activeElement;
    if (active && active !== document.body) return;
    if (el?.isConnected && !(el as HTMLButtonElement).disabled && !el.closest('[inert],[aria-hidden="true"]')) el.focus({ preventScroll: true });
  };
}
