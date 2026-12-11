# Hands — E2E Test API (`window.__hands`)

This is the contract between the app and the Playwright suite in `e2e/`. The app keeps it in sync with the implementation (`src/testing/testApi.ts`). Anything not listed here is not part of the contract.

## 1. Enabling

| URL | Behaviour |
| --- | --- |
| `/?e2e=1` | `window.__hands` installed. The **real camera pipeline auto-starts at boot** (no consent dialog), i.e. `getUserMedia` → MediaPipe HandLandmarker. `tracker.status` reports truthfully. Initial input source: `'camera'`. |
| `/?e2e=1&source=synthetic` | `window.__hands` installed. Input source `'synthetic'`. The app **never calls `getUserMedia`** at boot and never loads the model. Only an explicit user action (`btn-camera` → `camera-consent-accept`, or `C` then accept) can start the camera, and even then the source stays `'synthetic'` (camera results are ignored). |
| dev server (`npm run dev`) | `window.__hands` is always installed (no autostart; camera only after the user opts in). |
| any other build URL | `window.__hands` is `undefined`. |

Other query params: `?fresh=1` — ignore the persisted board on boot (starts empty; the empty board is then autosaved). `?delegate=cpu` — force the CPU delegate. `?inference=main` — run inference on the main thread instead of the worker.

`camera-consent` appears whenever the camera is turned on via `btn-camera`/`C` and the user has not accepted it before (acceptance is remembered in `localStorage`). The `?e2e=1` boot autostart skips it and does not record acceptance.

The app uses its normal IndexedDB database (`hands`), so `page.reload()` exercises real persistence. Playwright browser contexts are isolated per test by default.

## 2. Coordinate conventions

- **Screen / viewport**: CSS pixels relative to the top-left of the browser viewport. The board canvas (`data-testid="board-canvas"`) is `position: fixed; inset: 0`, so canvas px == viewport px == `page.mouse` coordinates.
- **World**: unbounded plane, units are CSS px at zoom 1.
- **Camera**: `{ x, y, zoom }` where `(x, y)` is the world point shown at the viewport's top-left corner and `zoom` is screen px per world unit.
  `screen = (world − camera) × zoom`, `world = screen / zoom + camera`. Zoom is clamped to `[0.02, 32]`.
  On a fresh/empty board the camera is `{ x: −viewport.width/2, y: −viewport.height/2, zoom: 1 }` (world origin at the viewport centre). When the viewport is resized, the world point at the viewport centre stays fixed (so `x`/`y` change by half the size delta ÷ zoom).
- **Angles**: radians. Positive = clockwise on screen (y axis points down).
- **Hand camera space** (raw landmarks only): normalized `[0,1]` coordinates of the *unmirrored* camera frame, exactly as MediaPipe returns them.

## 3. Types

```ts
type Handedness = 'Left' | 'Right';        // the user's actual hand
type Pose =
  | 'open'        // all fingers extended, no pinch
  | 'pinch'       // thumb tip touching index tip (others relaxed/extended)
  | 'middlePinch' // thumb tip touching middle tip, index extended
  | 'fist'        // all fingers curled
  | 'point'       // index extended, others curled
  | 'victory'     // index + middle extended, others curled
  | 'thumbsUp'    // fingers curled, thumb extended upward
  | 'unknown';    // (classifier output only; not accepted by pushFrame)

interface SyntheticHand {
  handedness: Handedness;
  pose: Exclude<Pose, 'unknown'>;
  x: number;          // viewport CSS px where this hand's cursor lands
  y: number;
  size?: number;      // palm length (wrist → middle-finger knuckle) as a fraction of camera-frame height. Default 0.16
  rotation?: number;  // hand roll in radians, 0 = fingers pointing up. Default 0
  score?: number;     // detection confidence 0..1. Default 0.95. Hands below tuning.minConfidence (0.5) are ignored
}

interface SyntheticFrame {
  t?: number;         // ms, monotonic non-decreasing. Drives ALL gesture timing. Use it on every frame or on none (then performance.now() is used)
  hands: SyntheticHand[]; // 0..2 hands
}

interface RawHand {
  handedness: Handedness;                  // user's actual hand (already corrected for mirroring)
  score?: number;                          // default 0.95
  landmarks: Array<[number, number, number]>; // 21 MediaPipe landmarks, normalized, unmirrored camera frame
}
interface RawFrame { t?: number; hands: RawHand[]; frameAspect?: number /* width/height, default 4/3 */ }

interface Rect { x: number; y: number; width: number; height: number }

interface ItemState {
  id: string;
  kind: 'image';
  x: number; y: number;            // world coords of the item's centre
  width: number; height: number;   // unscaled base size in world units (= the source image's natural px size)
  scale: number;                   // uniform scale. Displayed world size = width*scale × height*scale
  rotation: number;                // radians, clockwise
  z: number;                       // stacking order, contiguous 0..n-1, higher = in front
  flipX: boolean; flipY: boolean;
  locked: boolean;                 // locked items cannot be moved/scaled/rotated/deleted by input
  opacity: number;                 // 0..1
  grayscale: boolean;
  selected: boolean;
  loaded: boolean;                 // bitmap decoded and drawable
  aabb: Rect;                      // world-space axis-aligned bounding box (accounts for rotation/scale)
  screenAabb: Rect;                // same, in viewport px for the current camera
}

type GestureMode =
  | 'idle'           // no tracked hands
  | 'hover'          // hand(s) present, clutch released (cursor only)
  | 'pan'            // one-hand pinch dragging empty canvas
  | 'move'           // one-hand pinch dragging item(s)
  | 'oneHandZoom'    // thumb+middle pinch, vertical motion zooms about the pinch-start point
  | 'twoHandCanvas'  // two pinches → canvas zoom + pan about the midpoint
  | 'twoHandItems';  // two pinches → scale + rotate + move the target item(s)

type TrackerStatus =
  | 'idle'            // camera not enabled
  | 'loading-model'   // camera is open, model still loading
  | 'starting-camera' // getUserMedia / permission prompt pending (the model loads in parallel)
  | 'tracking'        // running, ≥1 hand in the latest frame
  | 'no-hands'        // running, no hand in the latest frame
  | 'paused'          // gesture input paused by the user, or tab hidden
  | 'error';

type TrackerErrorCode =
  | 'permission-denied' | 'no-camera' | 'camera-in-use' | 'camera-disconnected'
  | 'model-load-failed' | 'insecure-context' | 'unsupported' | 'unknown';

interface HandState {
  id: number;                 // stable track id while the hand stays tracked
  handedness: Handedness;
  pose: Pose;
  pinching: boolean;          // thumb+index pinch engaged (after hysteresis + debounce)
  middlePinching: boolean;    // thumb+middle pinch engaged
  cursor: { x: number; y: number };     // filtered cursor, viewport px
  rawCursor: { x: number; y: number };  // unfiltered cursor, viewport px
  hoverItemId: string | null; // top-most item under the cursor
  score: number;
}

interface AppState {
  camera: { x: number; y: number; zoom: number };
  viewport: { width: number; height: number };
  items: ItemState[];         // sorted by z ascending
  selection: string[];        // selected ids, in selection order
  hands: HandState[];
  gestureMode: GestureMode;
  tracker: {
    status: TrackerStatus;
    source: 'camera' | 'synthetic';
    delegate: 'GPU' | 'CPU' | null;   // null until the model is loaded, and in synthetic source
    fps: number;                       // hand frames processed per second (rolling 1 s)
    inferenceMs: number;               // mean detect() time over the last second (0 in synthetic)
    error: { code: TrackerErrorCode; message: string } | null;
    cameraOn: boolean;
  };
  history: { canUndo: boolean; canRedo: boolean; undoLabel: string | null; redoLabel: string | null };
  paused: boolean;                     // gesture input paused by the user
  boardId: string;
}
```

## 4. `window.__hands`

```ts
interface HandsTestApi {
  whenReady(): Promise<void>;              // app booted, board restored from IndexedDB, first frame rendered
  getState(): AppState;                    // JSON-serialisable snapshot (safe to return from page.evaluate)

  setInputSource(source: 'camera' | 'synthetic'): void; // switching to 'synthetic' ends any gesture and ignores camera results; does not start the camera
  pushFrame(frame: SyntheticFrame): void;  // synchronous: generates 21 landmarks per hand and runs the exact camera pipeline (mapping → filter → pose/pinch → gesture → board). Throws if source !== 'synthetic'
  pushRawFrame(frame: RawFrame): void;     // same, with caller-supplied landmarks
  generateLandmarks(hand: SyntheticHand): Array<[number, number, number]>; // the generator used by pushFrame (normalized, unmirrored)

  addImage(urlOrDataUrl: string, opts?: { x?: number; y?: number; width?: number }): Promise<string>;
    // x,y = world centre; width = displayed world width (scale = width / naturalWidth).
    // Without x/y the item is placed like a user add (near viewport centre, non-overlapping, ~sensible size).
    // Resolves with the new id once decoded and recorded as one undo step. Rejects (Error) if the image cannot be loaded.
  clearBoard(): void;                      // removes all items (one undo step), clears selection; camera unchanged
  select(ids: string[]): void;             // replaces the selection
  undo(): void; redo(): void;
  setCamera(camera: { x?: number; y?: number; zoom?: number }): void; // immediate, no animation
  setPaused(paused: boolean): void;        // gesture pause (same as the toolbar button / `P` hotkey)
  getTuning(): Tuning; setTuning(patch: DeepPartial<Tuning>): void;

  worldToScreen(p: { x: number; y: number }): { x: number; y: number };
  screenToWorld(p: { x: number; y: number }): { x: number; y: number };
  flushPersistence(): Promise<void>;       // resolves after all pending board/blob writes hit IndexedDB
  getLastError(): { source: 'tracker' | 'image' | 'persistence' | 'runtime'; message: string; time: number } | null;
  getHandles(): {
    // Viewport px of the transform handles drawn for the current selection (empty / null when nothing
    // is selected or every selected item is locked). Single item: corners of its rotated box. Several items:
    // corners of the selection's world AABB (unrotated group box). Press within 8 px of a point to grab it.
    resize: Array<{ id: 'nw' | 'ne' | 'se' | 'sw'; x: number; y: number }>;
    rotate: { x: number; y: number } | null; // 28 px outside the top edge midpoint, along the box's "up" axis
  };
}
```

### Tuning (defaults)

```ts
interface Tuning {
  smoothing: { enabled: boolean /* true */; minCutoff: number /* 1.2 Hz */; beta: number /* 0.02 */; dCutoff: number /* 1 Hz */ };
  predictionMs: number;          // 0 — short-horizon velocity prediction applied to the cursor
  upsample: boolean;             // false — opt-in: spread camera samples over display frames (camera input only, §10.7)
  pinch: { enter: number /* 0.22 */; exit: number /* 0.32 */; release: number /* 0.07 */; releaseMs: number /* 15 */ }; // **changed** in §11.1 (pinch v2)
  snap: { enabled: boolean /* true */; thresholdPx: number /* 6 */; handThresholdPx: number /* 10 */; spacing: boolean /* true */ }; // §11.3
  tap: { maxMs: number /* 300 */; maxMovePx: number /* 16 */ };
  lostGraceMs: number;           // 150 — a hand missing longer than this is dropped and its gesture ends (committed)
  minConfidence: number;         // 0.5
  oneHandZoomPerPx: number;      // 0.006 — zoom factor = exp(−dy × k), dy in viewport px (up = zoom in)
  activeArea: { x0: number; y0: number; x1: number; y1: number }; // { 0.1, 0.1, 0.9, 0.9 } of the (mirrored) camera frame maps to the full viewport
  mirror: boolean;               // true (selfie view)
  cursorSpeed: number;           // 1 — gain about the viewport centre
}
```

## 5. Pipeline semantics tests can rely on

1. **Cursor landing.** `pushFrame` builds landmarks so the *raw* cursor is exactly `(x, y)`. The reported `cursor` is One-Euro-filtered (+ `predictionMs` extrapolation, off by default):
   - the first frame of a newly tracked hand lands exactly;
   - after a jump the filtered cursor converges toward the new position while it is held (exponentially; a few hundred ms of 60 Hz frames for a large jump);
   - for exact deterministic geometry call `setTuning({ smoothing: { enabled: false } })`.
   The synthetic generator and classifier round-trip: for every pose in `SyntheticHand['pose']`, `getState().hands[i].pose` equals the pushed pose (unit-tested in `src/tracking/classify.test.ts`).
2. **Timing** comes only from frame `t`. Nothing advances between pushes (no wall-clock timers in the gesture path). Render-rate upsampling (`tuning.upsample`, §10.7) applies to camera input only; synthetic and raw frames are applied exactly as pushed.
3. **Pinch engage / release** — *superseded by §11.1 (pinch v2): new thresholds, adaptive release, 15 ms debounce, fast-motion allowance capped at `exit`.* The rest of this item still holds: engage is immediate; while a release is pending the drag is frozen and the gesture commits at the last pinched position.
4. **Tap** = pinch engaged then released with duration ≤ `tap.maxMs` and cursor travel ≤ `tap.maxMovePx`. Duration is measured from the engage frame to the first non-pinching frame. Tap on an item selects only it; tap on empty canvas clears the selection. A tap restores any micro-movement it caused and records no history.
5. **One-hand pinch drag**: started on an unlocked item → `move` (item becomes selected; if it was already part of a multi-selection the whole selection moves). Started on empty canvas or a locked item → `pan`. Motion applies from the engage frame onward (no dead-zone). Each completed `move` is exactly one undo step. Camera moves (pan/zoom) are never in the undo history.
6. **Pan release inertia**: after a `pan` ends, the camera may keep gliding for ≤ ~350 ms if the release velocity was high. Tests that check exact camera positions should release after holding still (≥ 100 ms at the same cursor), or call `setCamera`.
7. **Two hands**: when the second hand engages a pinch while the first is pinching, the mode becomes:
   - `twoHandItems` if either pinch started on an unlocked item (targets: that item, or the whole selection if the item is selected), else if the selection is non-empty (targets: selection);
   - otherwise `twoHandCanvas` (zoom about the midpoint, pan with the midpoint; no rotation).
   In `twoHandItems` the targets follow the similarity transform defined by the two cursors: scale × (d / d0), rotate by Δangle, translate by Δmidpoint. The whole two-hand session is one undo step.
   When one hand of a two-hand session ends (release confirmed after `pinch.releaseMs`, or dropped after `lostGraceMs`) while the other is still pinching, on that same frame `gestureMode` becomes `move` (from `twoHandItems`) or `pan` (from `twoHandCanvas`), rebased on the remaining hand's current cursor. If both end on the same frame, it becomes `hover` (or `idle` if no hand remains tracked).
8. **One-hand zoom**: `middlePinch` engages `oneHandZoom`; moving the cursor up (dy < 0) zooms in about the screen point where the pinch started: `zoom = zoom0 × exp(−dy × oneHandZoomPerPx)`.
9. **Hand loss**: hands absent from a frame are kept for `lostGraceMs`; past that the track is dropped and its gesture commits. Re-appearing within the grace continues the gesture.
10. **Paused** (`setPaused(true)` / `P` / `btn-gestures-pause`, all toggling the same flag): cursors still tracked and reported, no board changes. An in-flight gesture is committed **synchronously inside `setPaused(true)`**, and `gestureMode` is then exactly `hover` if any hand is tracked, else `idle`; it stays so while paused.
11. Mouse/touch input and hand gestures never fight: while a pointer drag is active, hand gestures are ignored (cursors still update), and vice-versa.
12. After a single-hand gesture ends (release confirmed), `gestureMode` is `hover` on that frame (or `idle` once no hand is tracked).

### Cursor mapping (camera and raw frames)

Given 21 landmarks `L[i] = (x, y, z)` normalized to the unmirrored camera frame:

```
anchor = 0.325·L[4] + 0.325·L[8] + 0.35·L[5]          // thumb tip, index tip, index MCP (x and y only)
u      = mirror ? 1 − anchor.x : anchor.x             // mirror defaults to true: moving your hand to YOUR right moves the cursor right
gx     = (u − activeArea.x0) / (activeArea.x1 − activeArea.x0) × viewport.width
gy     = (anchor.y − activeArea.y0) / (activeArea.y1 − activeArea.y0) × viewport.height
rawCursor = (cx + (gx − cx)·cursorSpeed, cy + (gy − cy)·cursorSpeed)   // (cx, cy) = viewport centre
```

So with defaults, a hand moving toward the camera frame's **left** edge (decreasing raw `x`) moves the cursor **right**; the cursor is not clamped to the viewport. Pinch ratios use aspect-corrected distances: `dx·aspect, dy, dz·aspect` divided by palm length `|L[0] − L[9]|` (same metric). A pinch additionally requires the pinching finger to reach out (tip↔own MCP > 0.3 palm), so fists never pinch.

## 6. Stable `data-testid`s

| testid | Element / notes |
| --- | --- |
| `app-root` | Root element; `data-ready="true"` after `whenReady()` resolves. |
| `board-canvas` | The board `<canvas>` (items, selection, hand cursors are drawn here). |
| `toolbar` | Bottom floating toolbar. |
| `btn-add` | Opens the add menu. Menu items: `menu-add-files`, `menu-add-url`, `menu-add-paste`, `menu-add-samples`. |
| `file-input` | Hidden `<input type="file" multiple accept="image/*">` (use `setInputFiles`). |
| `url-dialog`, `url-input`, `url-submit` | "Add image by URL" dialog. |
| `btn-undo`, `btn-redo` | Disabled when not possible (`disabled` attribute). |
| `btn-fit` | Fit all items. |
| `zoom-indicator` | Button whose text is the zoom percentage, e.g. `100%`; click → menu with `menu-zoom-100`, `menu-zoom-fit`, `menu-zoom-selection`, `menu-zoom-reset`. |
| `btn-camera` | Toggle camera / hand tracking (opens `camera-consent` the first time). `aria-pressed` reflects camera on. |
| `btn-gestures-pause` | Pause/resume gesture input. `aria-pressed="true"` while paused. Hotkey `P`. |
| `btn-help` | Opens the shortcuts & gestures sheet (`help-sheet`). Hotkey `?`. |
| `camera-consent`, `camera-consent-accept`, `camera-consent-cancel` | Camera opt-in dialog (privacy explanation). |
| `tracker-status` | Status pill; `data-status` = `TrackerStatus`, `data-error-code` when in error. |
| `tracker-retry` | The one Retry control, next to the pill (present only in `error`). The pill's popover then shows the error message and "Turn camera off" — no second Retry. |
| `camera-preview` | Draggable PiP with the skeleton overlay; `camera-preview-collapse` collapses it, `camera-preview-hide` hides it. Not rendered while `tracker.status === 'error'` (no video to show; the pill explains). Before the first frames it reads "Starting camera…" / "Loading hand model…". |
| `empty-state`, `btn-sample-images`, `empty-add-files` | First-run empty state (shown when the board has no items). |
| `selection-bar` | Contextual bar shown while items are selected: `btn-duplicate`, `btn-flip-h`, `btn-flip-v`, `btn-bring-front`, `btn-send-back`, `btn-lock`, `btn-grayscale`, `btn-delete`. |
| `error-fallback`, `error-reload` | React error boundary fallback (board data is preserved). |

Toasts use sonner: `section[aria-label^="Notifications"] li[data-sonner-toast]`. A toast raised with an id carries `data-testid="toast-<id>"` on that `li` (SPEC_GAPS 86): `toast-dock-drop` (dock delete / duplicate / back, 12.9.1), `toast-radial-action`, `toast-pose-action`, `toast-snap-toggle`, `toast-tour-offer`, `toast-pinch-migrated`. Toasts without an id have no testid.

## 7. Keyboard (subset relevant to tests; ignored while typing in inputs)

`⌘/Ctrl+Z` undo · `⇧⌘Z` / `Ctrl+Y` redo · `Delete`/`Backspace` delete selection · `⌘/Ctrl+A` select all · `⌘/Ctrl+D` duplicate · `Esc` clear selection · arrows nudge the selection 1 screen px (`Shift` 10 screen px; i.e. 1/zoom world units) · `F` fit all · `⇧F` zoom to selection · `⌘/Ctrl+0` or `0` 100% · `H` flip horizontal · `V` flip vertical · `]`/`[` forward/backward · `⇧]`/`⇧[` front/back · `L` lock toggle · `G` grayscale toggle · `P` pause gestures (toggle) · `C` camera toggle · `?` help · `⌘/Ctrl+V` paste.

## 8. Pointer and ingest semantics

**Wheel** (on `board-canvas`): zooms about the pointer when `ctrlKey`/`metaKey` is held (trackpad pinch) or when the event looks like a mouse wheel notch (`deltaMode ≠ 0`, or `deltaX === 0 && |deltaY| ≥ 40`). Factor `exp(−deltaY × 0.0025)` (notch) / `exp(−deltaY × 0.01)` (ctrl/pinch). Applied immediately (no animation). Other wheel events (trackpad two-finger scroll, `Shift`+wheel) pan by `(deltaX, deltaY)` screen px.
**Pan**: `Space`+left-drag, middle-drag, and right-drag pan by the drag delta ÷ zoom, regardless of what is under the pointer. One-finger touch drag on empty canvas pans; two-finger touch pinch zooms/pans about the midpoint. Releasing a fast pan glides (≤ ~350 ms, none with reduced motion).
**Click / drag** (left button or pen): top-most item wins. Click on an item selects only it (`Shift`/`⌘`/`Ctrl` toggles it); a drag (> 3 px) moves the item, or the whole selection if it was selected; locked items are selectable but not moved. A click without a drag records no undo step; each drag is exactly one undo step. Click on empty canvas clears the selection.
**Marquee**: left-drag on empty canvas draws a marquee; on release it selects items **fully enclosed** by it (world AABB inside the marquee). `Shift` (or `⌘`/`Ctrl`) adds to the existing selection; otherwise replaces it.
**Handles** (see `getHandles()`): corner drag scales aspect-locked about the opposite corner (single item) / the opposite AABB corner (group); rotate handle rotates about the box centre, `Shift` snaps to 15°. Each handle drag is one undo step. Double-click an item zooms to it.

**Ingest**
- Drop: `dragover`/`drop` listeners are on `window`, so a drop anywhere on the page is handled. Files → items; with no files, `text/uri-list`, then `<img src>` in `text/html`, then a URL in `text/plain` are fetched.
- Paste: `paste` listener on `document` (ignored while an input/textarea is focused). Image files/blobs in `clipboardData` first, else an image URL / `<img src>` from text.
- Placement: dropped items are packed (shelf layout, 16 screen-px gaps) into one block centred on the drop point, shifted to the nearest spot that overlaps no existing item. Pasted/picked/URL/sample items use the last pointer position if the pointer is over the canvas, else the viewport centre. Each item's initial displayed size is its natural size capped to 45% of the smaller viewport dimension (min 120 px), in screen px at the current zoom.
- Undo granularity: one add action = one undo step, whatever the number of files (failed files are skipped; the rest are added together).
- Accepted types: `image/png`, `image/jpeg`, `image/webp`, `image/gif` (first frame), `image/avif`, `image/svg+xml`, `image/bmp`, `image/x-icon`. Files with an empty MIME type are sniffed by extension. Anything else is rejected.
- Huge images: item geometry (`width`/`height`) is always the natural size; the decoded bitmap is capped at 4096 px on the longest side and 16.7 MP, with ½-scale mip levels down to 64 px for zoomed-out drawing. SVGs keep their declared size as geometry (1024×1024 if they declare none) and are rasterised at ≥ 2048 px for crispness.
- Failures (network, CORS, decode, unsupported type): a sonner toast naming the problem, and `getLastError()` returns `{ source: 'image', … }`. Nothing is added for that file; the board is unaffected.
- Sample images (`btn-sample-images`, `menu-add-samples`) are generated procedurally in the browser — no network.

## 9. Persistence

- IndexedDB database `hands` (stores `boards`, `blobs`, `meta`). Item data and the camera are autosaved (debounced ~400 ms for items, ~1 s for the camera); image blobs are written when added. `flushPersistence()` writes everything pending, **including the current camera**, and resolves when the transaction completes.
- Restored on boot before `whenReady()` resolves: items (z-order, transforms, flags) and camera. Selection is not restored. Undo history is **not** persisted (fresh after reload).
- Missing/blocked IndexedDB, quota errors, or corrupt records never crash the app: it boots (empty board, or the valid subset of items — invalid items are dropped individually), and never shows `error-fallback`. Without IndexedDB it keeps working in memory (boards included, for the tab's lifetime).
- **Every** such problem raises a toast naming it and sets `getLastError().source === 'persistence'` — including problems found during boot (toasts raised before the UI mounts are shown once it has). *(Clarified after the M2 E2E run.)* Additionally, while the board **cannot be saved** (IndexedDB missing/blocked/unresponsive, quota exceeded, a failed write), the persistent `storage-warning` indicator ("Not saving", §10.5) is shown; it disappears with a "Saving works again." toast once a later save succeeds (never for missing IndexedDB). Problems that were recovered on load (corrupt records, dropped items, a damaged board pointer) raise only the toast + `getLastError`, not the indicator.
- A damaged `meta.currentBoard` pointer (not a non-empty string, e.g. an object) is kept under `meta/corrupt:<time>` and the most recently updated readable board is reopened (toast: "The saved board index was damaged. Reopened your most recent board, “…”."); if no board is readable a new board starts (toast "… Starting a new board."). A pointer naming a board that does not exist reopens the most recent readable board silently, or reports "The saved board(s) could not be read. Starting a new board." when every stored board is unreadable.
- No IndexedDB operation can raise an unhandled promise rejection: every transaction's completion is observed. Engines that refuse `Blob` values in IndexedDB (WebKit ephemeral contexts / Safari private windows) store image bytes instead, transparently.


---

## 10. M2 additions

Everything above still holds; this section adds to it (and lists the few places where M1 wording changed — marked **changed**).

### 10.1 Types

```ts
type Pose = /* M1 values */ | 'rock';            // index + little finger out, middle + ring curled (pushFrame accepts it too)
type TrackerErrorCode = /* M1 values */ | 'camera-timeout';
// camera-timeout: getUserMedia did not settle in time (10 s when camera permission is already
// "granted", 45 s otherwise — a prompt may be open), or the stream delivers no frames: with no
// result for 3 s while running the stream is reopened once (at most once per 30 s; status passes
// through 'starting-camera' again), and 5 s without a result after that → camera-timeout.
// A stream that never delivers a first frame reaches 'running' after a 3 s play budget, then follows
// the same path (≈ 14 s to camera-timeout in total).
// A track that is muted for 3 s, or ends, reports 'camera-disconnected' (auto-retries on unmute / devicechange).

interface ItemState {               // M1 fields plus:
  crop: { x: number; y: number; width: number; height: number } | null; // visible source rect, source px; null = uncropped
  sourceWidth: number; sourceHeight: number;                            // natural size of the full source image
  // **changed**: width/height are the size of the VISIBLE (cropped) region in source px — equal to the
  // natural size when uncropped. x/y remain the centre of the visible region.
}

interface HandState {               // M1 fields plus:
  poseHold: { pose: Pose; progress: number /* 0..1 */ } | null; // hold-to-confirm in progress
}

interface AppState {                // M1 fields plus:
  tracker: { /* M1 fields */ driver: 'stream' | 'rvfc' | 'raf' | null; runtime: 'worker' | 'main' | null; latencyMs: number };
  boardName: string;
  cropId: string | null;           // item in crop mode
}
```

### 10.2 New `window.__hands` methods

```ts
runAction(id: string): void;                 // any id from listActions(); same code path as hotkeys/menus
listActions(): { id: string; label: string; keys: string[] | null; group: string }[];
listBoards(): Promise<{ id: string; name: string; updatedAt: number; itemCount: number }[]>; // newest first
createBoard(name?: string): Promise<string>;  // saves the current board, switches to a new empty one, returns its id
switchBoard(id: string): Promise<void>;       // saves the current board first; undo history is cleared
renameBoard(name: string): Promise<void>;
deleteBoard(id: string): Promise<void>;       // deleting the current board opens the most recent other one (or a new one)
exportBoardFile(): Promise<{ size: number; missing: number; base64: string }>; // the exact bytes the UI downloads
importBoardFile(base64: string, name?: string): Promise<boolean>;             // = dropping/choosing a .hands file
exportPng(scope: 'view' | 'selection' | 'board'): Promise<{ width: number; height: number; size: number; type: 'image/png' }>;
setCrop(id: string, rect: { x: number; y: number; width: number; height: number } | null): void; // source px; one undo step
beginCrop(id: string): boolean; endCrop(): void;
getPerf(): { trackingFps: number; inferenceMs: number; captureToAppliedMs: number | null; captureToDrawnMs: number | null;
             appliedToDrawnMs: number | null; drawMs: number | null; renderFps: number; rafFps: number;
             latencyEstimated: boolean; driver: 'stream' | 'rvfc' | 'raf' | null; runtime: 'worker' | 'main' | null;
             smoothing: { active: boolean; steps: 1 | 2; reason: string } };   // frame smoothing (§10.7), same as `hud-smoothing`
getImageMemory(): { bytes: number; detailBytes: number; budget: number; entries: number; evictions: number; reloads: number };
setImageMemoryBudget(mb: number): void;       // evicts detail unused for ≥ 1.5 s at once; detail still in use is evicted as soon as
                                              // it has been idle 1.5 s, with no further trigger (the cache converges to the budget)
setSimulateHand(on: boolean): Promise<void>;  // "simulate hand with mouse"
setHud(on: boolean): void;
triggerRenderError(message?: string): void;   // e2e/dev only: the chrome throws `message` (default 'Test render error') while
                                              // rendering → `error-fallback` (role=alert) replaces the chrome on the next render,
                                              // getLastError() = { source: 'runtime', message }, pending board/blob writes are
                                              // flushed; the board canvas stays. `error-reload` reloads and restores the board.
```

### 10.3 Pose gestures (hold-to-confirm)

| Pose (`pushFrame` pose) | Default action | Hold |
| --- | --- | --- |
| `fist` | `grab-pan` — after `grabHoldMs` the board pans with the fist until it opens (`gestureMode: 'pan'`; ends `GRAB_RELEASE` 120 ms after the fist is last seen; never a tap, no history) | `grabHoldMs` 250 ms |
| `victory` | `fit` (fit all) | `poseHoldMs` 600 ms |
| `thumbsUp` | `undo` | 600 ms |
| `rock` | `pause` (toggle gesture pause — **works while paused**, so it also resumes) | 600 ms |
| `point` | `none` | — |

- Timing uses frame `t`. A hold accumulates while the same pose is held, the hand is present, not pinching, not part of an active gesture, and the cursor stays within `poseMaxMovePx` (48 px) of where the hold (re)started — moving further restarts the hold. Progress is reported in `hands[i].poseHold`.
- The action fires synchronously inside the `pushFrame` call whose `t − holdStart ≥ hold`. It fires once; the pose must change (e.g. to `open`) before it can fire again.
- While paused, only a pose bound to `pause` is recognised.
- On fire: a toast `"<Action label> — <pose> gesture"` (with an **Undo** button when the action changed the board) and a screen-reader announcement.
- Tuning keys (all via `setTuning`, persisted in `localStorage['hands.tuning']`): `poseActions: Record<'fist'|'point'|'victory'|'thumbsUp'|'rock', PoseAction>`, `poseHoldMs` (150–3000), `grabHoldMs` (0–2000), `poseMaxMovePx`, `dominantHand: 'either'|'Left'|'Right'`.
- `PoseAction` = `'none' | 'grab-pan' | 'fit' | 'undo' | 'redo' | 'pause' | 'deselect' | 'select-all' | 'zoom-selection' | 'zoom-100' | 'reset-view' | 'arrange' | 'duplicate'`.
- `dominantHand` ≠ `'either'`: one-hand pinch / middle-pinch gestures only start from that hand; the other hand can still join as the second hand of a two-hand gesture.
- Lifecycle events now include a `start` event per gesture (internal; visible via the coach).

### 10.4 Frame driver & latency

- Camera frames reach inference through the best available driver: `stream` (MediaStreamTrackProcessor frames consumed inside the inference worker) → `rvfc` (requestVideoFrameCallback on a composited `<video>`) → `raf` (polling; latency figures are then estimates, `latencyEstimated: true`). `?driver=stream|rvfc|raf` restricts it; `?inference=main` runs inference on the main thread (then `stream` is unavailable).
- `captureToAppliedMs` = camera capture → result applied to the board on the main thread (p50 of the last ~90 frames; `null` with no recent camera frames). `captureToDrawnMs` adds the wait for the next board draw.

### 10.5 New testids

| testid | Element / notes |
| --- | --- |
| `board-menu`, `board-name` | Top-left board switcher; menu items: `menu-board-item` (one per board, `data-board-id`), `menu-board-new`, `menu-board-rename`, `menu-board-delete`, `menu-board-export`, `menu-board-import`, `menu-export-png` (submenu: `menu-export-png-view`, `menu-export-png-selection`, `menu-export-png-board`), `menu-settings`, `menu-tutorial`, `menu-palette`, `menu-hud`. |
| `rename-dialog`, `rename-input`, `rename-submit` | Rename board. |
| `delete-board-dialog`, `delete-board-confirm` | Delete confirmation. |
| `import-input` | Hidden `<input type="file" accept=".hands,.zip">` (import a board file; a zip without `board.json` adds its images to the current board). |
| `command-palette`, `command-input`, `cmd-<actionId>` | ⌘K / Ctrl+K palette (also lists other boards). |
| `settings-dialog` | ⌘, settings. The dialog title names the active tab ("Gesture settings", "Tracking settings", "Camera settings", "Display settings"); the tab body scrolls inside the dialog. Tabs: `settings-tab-gestures`, `settings-tab-tracking`, `settings-tab-camera`, `settings-tab-display`. Controls: `pose-action-<pose>` (select), `setting-hold-ms`, `setting-grab-hold-ms`, `setting-dominant-hand`, `setting-pinch`, `setting-smoothing`, `setting-responsiveness`, `setting-prediction`, `setting-upsample` (switch, §10.7), `setting-cursor-speed`, `setting-area-x`, `setting-area-y`, `setting-mirror`, `setting-simulate`, `settings-reset`, `setting-device`, `setting-quality`, `setting-camera`, `setting-preview`, `setting-hud`. |
| `coach`, `coach-step` (`data-step`, `data-done`), `coach-next`, `coach-back`, `coach-close` | Interactive gesture tour. Steps in order: `show`, `hover`, `move`, `pan`, `tap`, `zoom1`, `zoom2`, `pose`, then `finished`. Each completes when the gesture is detected (`move`/`pan`/`zoom1`/`zoom2` on gesture end, `tap` on a tap, `pose` on any pose action) and auto-advances after 650 ms. |
| `perf-hud`, `hud-tracking`, `hud-inference`, `hud-latency`, `hud-drawn`, `hud-smoothing`, `hud-render`, `hud-draw`, `hud-pipeline`, `hud-memory` | Performance HUD (toggle: `` ` `` key, board menu, settings). Values update 4×/s; "N/A" when not applicable. `hud-smoothing`: "On · +1 frame max" while frame smoothing is active, else "Off · <reason>" (`setting`, `not needed`, `software GL`, `display slowed`, `waiting`), "N/A" with the camera off; the full reason is its `title`. |
| `context-menu` | Right-click (no drag) or Shift+F10 / ContextMenu key. Item items: `ctx-duplicate`, `ctx-crop`, `ctx-flip-h`, `ctx-flip-v`, `ctx-grayscale`, `ctx-opacity` (submenu `ctx-opacity-100/75/50/25`), `ctx-front`, `ctx-back`, `ctx-arrange` (≥2 selected), `ctx-lock`, `ctx-zoom-selection`, `ctx-export-selection`, `ctx-delete`. Canvas items: `ctx-paste`, `ctx-add`, `ctx-select-all`, `ctx-arrange-all`, `ctx-fit`, `ctx-export-view`. |
| `btn-crop` (single selection), `btn-arrange` (multi: menu `menu-arrange`, `menu-align-left/hcenter/right/top/vcenter/bottom`, `menu-distribute-h/v`, `menu-match-height/width`), `btn-opacity` → `opacity-slider` (applies on release, one undo step), `btn-selection-more` (narrow screens) | Selection bar additions. Placement (`data-placement="top"` / `"bottom"`, the latter just above the toolbar): never over a selection handle, and otherwise on the side that covers less board content (with hysteresis); `top` when both sides are clear. After fit-all / zoom-to-selection on viewports ≥ 500 px tall the top side is clear (fit insets), so the bar is at the top and covers no image. |
| `crop-bar`, `crop-reset`, `crop-done` | Shown in crop mode. |
| `storage-warning` | Shown while the board cannot be saved (IndexedDB unavailable / quota / write errors); see §9 for how it relates to the toast. |

### 10.6 Interactions

- **Crop**: `⇧C`, `btn-crop` or `ctx-crop` enters crop mode for one unlocked selected item. Drag the 8 handles to move edges (min 16 source px), drag inside to slide the crop window; each drag is one undo step (`'Crop'`); image content never moves on the board. Enter / Esc / click outside / `crop-done` exits. `crop-reset` / action `reset-crop` restores the full image. Board files and persistence keep crops.
- **Align / distribute / arrange**: operate on unlocked selected items' AABBs; align needs ≥2, distribute ≥3 (outer items fixed, equal gaps), arrange (`⇧A`) packs the selection (or the whole board when <2 selected) into rows centred where they were. Each is one undo step.
- **Opacity**: selection-bar slider (5–100 %) or context-menu presets; one undo step per change.
- **Boards**: the current board id is stored in IndexedDB `meta/currentBoard`; switching saves first. Without IndexedDB, boards live in memory for the tab.
- **Export/import**: `.hands` = zip with `board.json` (`{ format: 'hands-board', version: 1, board, images }`) and `images/<key>.<ext>`. Import creates a new board named after the file and switches to it; items whose image is missing are skipped (toast). Dropping a `.hands`/`.zip` file imports it. `⌘⇧E` export board, `⌘⇧O` import, `⌘E` export view PNG. PNG exports render at up to native resolution (≤ 8192 px side, ≤ 40 MP) on the board background colour.
- **Simulate hand with mouse** (settings, palette): the pointer drives a synthetic hand through the same pipeline (source switches to `synthetic`; restored when turned off). Left button = pinch, right button = middle pinch, keys `1`–`5` = fist / point / victory / thumbsUp / rock, Alt = second hand mirrored about the viewport centre. Mouse board editing is disabled meanwhile (wheel still zooms).
- **Fit**: fit-all / zoom-to-selection leave room for the floating chrome (insets ≈ top 104, bottom 96, sides 64 px, scaled down on small viewports).
- **Image memory**: full-resolution mip levels are evicted LRU when decoded detail exceeds the budget (default `deviceMemory × 96 MB`, 256–1024 MB; 512 MB if unknown) and re-decoded from the stored blob when needed again; ≤ 256 px levels always stay resident. Detail drawn within the last 1.5 s is kept for now and re-checked when it turns idle, so an over-budget cache converges to the budget on its own (no draw or new image needed).
- **New hotkeys**: `⌘K` palette, `⌘,` settings, `` ` `` HUD, `⇧C` crop, `⇧A` arrange, `⇧F10` context menu, `⌘E` / `⌘⇧E` / `⌘⇧O` export/import.

### 10.7 Changes after the M2 E2E run

- **Camera stop / restart / device or source switch** is session-guarded: no detection result from an earlier session is ever applied. After `btn-camera` turns the camera off, `getState().hands` is `[]` and `gestureMode` is `idle` immediately (no `lostGraceMs` wait); a gesture in flight is committed. Camera results are also ignored while the source is `synthetic` or the tab is hidden.
- **`getLastError()` with `source: 'tracker'`** is set whenever the tracker enters `error` (once per distinct failure: permission denied, no camera, camera in use/timeout/disconnected, model load failure…), with the same message as `tracker.error.message`. No toast — the status pill shows the problem and Retry.
- **Status pill** (`tracker-status`) text is truthful per source: camera → status label + detection fps; `source: 'synthetic'` → "Synthetic input" (test API frames) or "Simulated hand" (simulate-with-mouse), no fps. `data-status` / `data-error-code` are unchanged.
- **Empty-state card** is pointer-transparent: wheel, pan drags and marquee starting over it reach `board-canvas`; only its buttons (`empty-add-files`, `btn-sample-images`, the hand-control link) take the pointer.
- **Focus return**: closing any dialog, sheet, palette, popover or menu (Escape, close button or outside click) returns focus to the control that opened it (e.g. `btn-help` for the help sheet, even though it opens through the shared action). Opened by a hotkey with nothing focused → focus goes back to `<body>`. The gesture tour (`coach`, not an overlay) does the same: closing it by `coach-close`, its Done button or Esc returns focus to its opener (the `board-menu` trigger when started from the board menu); after a pointer close no ring is drawn (`data-modality="pointer"`). Hotkeys pressed while an overlay is still animating closed (~150 ms) are handled by the board, so `Escape` then `⌘,` opens settings at once.
- **Menus are non-modal**: dropdown and context menus no longer aria-hide the page; a pointer press outside closes the menu and also reaches whatever is under it.
- **Accessible names**: `zoom-indicator`'s name is its visible text plus " zoom" (e.g. "100% zoom"); toggle buttons (`btn-camera`, `btn-gestures-pause`, `btn-grayscale`, `btn-lock`) keep a constant name and report their state with `aria-pressed`; every slider thumb carries the slider's name (ranges: "…, start" / "…, end").
- **Tuning `upsample`** (boolean, **default `false`** — opt-in for the lowest-latency default; `setting-upsample`): when enabled and the display draws at least 1.5× as often as camera results arrive (e.g. 30 fps on 60 Hz), each new hand position is reached in **two** equal steps on the next two display frames, and the running gesture is re-applied every frame. Never more than two steps, so it adds at most one display frame of latency (measured +11 ms cursor lag at 30 fps / 60 Hz; the tester measured capture→drawn 19.8 → 27.6 ms). A value saved before the default changed is ignored unless the user toggled the switch (or called `setTuning({ upsample })`) themselves; that explicit choice persists (`localStorage["hands.upsampleChosen"]`). Camera input only (never synthetic/raw frames). Not used when the camera keeps up with the display, under software WebGL (SwiftShader/llvmpipe), or after the display slowed by > 40 % for a second while it was active. Current state: `getPerf().smoothing`, `hud-smoothing`.
- **Toasts** sit above the bottom toolbar row (bottom-left, 76 px up) and never cover the toolbar.
- **Focus rings follow input modality**: `<html data-modality="keyboard|pointer">` is set from the last keydown / pointerdown. With `pointer`, focused controls (other than text fields) draw no focus ring even when `:focus-visible` matches — e.g. the board-menu trigger regaining focus after a menu, tour or crop was closed with the mouse. Any key press restores rings.
- **Tooltips open on hover, or on focus only with keyboard modality** (**changed**, polish round): a control that receives focus programmatically while `data-modality` is `pointer` (focus returned by a closing menu or dialog, a hand press) never opens its tooltip; Tab focus still does.
- **Help sheet**: the first hand gesture is "Move the cursor" (it was "Point", which collided with the `point` pose). The sheet body scrolls when the viewport is short, with a fade at the clipped edge.
- **Scrollable dialog bodies** (help sheet, settings tab body) are `role="region"` with an accessible name ("Shortcuts and gestures"; the settings tab title, e.g. "Tracking settings"). While their content overflows they have `tabindex="0"` (Tab reaches them; arrows / PageUp / PageDown / Home / End scroll them; a keyboard focus ring replaces the edge fade while focused); when everything fits they are not a tab stop. Class `scroll-fade`, `data-more-above` / `data-more-below` = `"true"|"false"`.
- **Outside-click close** of a dialog (help sheet, settings, palette, consent…) returns focus to its opener exactly like Esc / the close button: a press outside an open dialog never replaces the remembered opener.
- **Shortcut hints** in menus (board menu, context menu, add/zoom/arrange menus), tooltips, the palette's rows and the help sheet render as keycaps (`<kbd>`), one per key; single punctuation keys (`,`, `[`, `]`) use a monospace glyph and the backtick is drawn as a stroke (its text stays in the DOM for assistive tech).

---

## 11. Additions: snapping, pinch v2, tutorial

Everything in §1–§10 still holds except where this section says **changed**. Defaults below are `DEFAULT_TUNING` (`src/tracking/tuning.ts`).

### 11.1 Pinch v2 (**changed**: replaces the thresholds of §4 Tuning, §5.3 and the fast-motion rule of §5.3)

**Ratio** (unchanged definition): `ratio = |L[4] − L[tip]| / |L[0] − L[9]|` with `tip = 8` (thumb + index) or `12` (thumb + middle), distances aspect-corrected as in §5 "Cursor mapping" (`dx·aspect, dy, dz·aspect`). The reach gate is unchanged (finger tip ↔ own MCP > 0.3 palm, so fists never pinch); a failing gate counts as an open frame. The middle latch is fed `+∞` while the index latch is engaged (index wins). Both latches use the same parameters.

**Tuning** (**changed** defaults; `release` is new):

```ts
pinch: {
  enter: number;     // 0.22 — engage when ratio < engage threshold (see re-arm below)
  release: number;   // 0.07 — release this far above the pinch's own contact level (the "release tightness")
  exit: number;      // 0.32 — absolute ceiling: the release threshold is never above this, at any speed
  releaseMs: number; // 15   — debounce: an open frame confirms the release once ≥ releaseMs after the first open frame
}
```

`setTuning` clamps: `enter` 0.05–0.6, `release` 0.02–0.3, `releaseMs` 0–200, and `exit ≥ enter + 0.02`.

**Algorithm** (per latch, per frame of that hand, frame time `t` ms, `r` = ratio, `r₋₁` = that latch's ratio on the previous frame of the hand, `+∞` after a reset):

1. *Not engaged.* First, if the gate fails or `r > enter`, `rearm = +∞`. Engage threshold `E = min(enter, rearm)`. If the gate passes and `r < E` → engaged on this frame (`down`), `contact = min(enter, max(r, r₋₁))`.
2. *Engaged — threshold.* `T = min(exit, contact + release)`; fast-motion allowance `T_eff = min(exit, T + 0.08·k)`, `k = clamp((speed − 400) / (1600 − 400), 0, 1)`, `speed` = raw-cursor distance between this and the previous frame of the hand ÷ their frame-time gap (px/s). Below 400 px/s, `T_eff = T`. `T_eff` never exceeds `exit`, so a visibly open hand (ratio > `exit`) is never held at any speed. `contact` is the value before this frame's update.
3. *Engaged — closed frame* (`gate ok && r ≤ T_eff`): `contact = min(contact, max(r, r₋₁))` (the lowest two-frame maximum seen during this pinch: a single jittery dip never lowers it), a pending release is cancelled, the hold position (`holdX/holdY`, last closed cursor) is updated.
4. *Engaged — open frame* (`!gate || r > T_eff`): the first open frame starts a pending release (`firstOpenT = t`; drag frozen at the last closed cursor, as before). The release is **confirmed** (`up`, engaged → false) on the first open frame with `t − firstOpenT ≥ releaseMs` — with the default 15 ms that is the **second consecutive open frame** at ≤ 66 fps — or **immediately on the first open frame** when the ratio was already rising through the band and the hand is not moving fast: `gate ok && k = 0 && r₋₁ > contact + release/2 && r > r₋₁` (opening-velocity cue; two frames of evidence, so a single-frame landmark glitch can never drop a grab; off during fast motion, where blur makes the ratio noisy). On release `rearm = T_eff − 0.03` (and `engageAt` shows it from that frame on): re-pinching right after a release must close below that (even when it is below `enter`) until a later frame has `r > enter`.
5. Tap duration is still measured from the engage frame to the first open frame; the drag is frozen at the last closed cursor while pending, and a one-hand `move`/`pan` is applied once more at that position before it commits (no smear when the hand opens, also when the cue releases without a pending frame).

Consequences tests can rely on (synthetic `pinch`/`middlePinch` poses have ratio ≈ 0.05–0.07; `open`, `point`, `victory`, `rock`, `thumbsUp` ≥ 0.7 or fail the reach gate; `fist` fails the reach gate):
- From open, ratio 0.30 / 0.25 never engage at defaults; 0.21 engages.
- After engaging at 0.10 (two frames, so `contact = 0.10`): ratios ≤ 0.17 hold the pinch; after a frame ≤ 0.135, two consecutive frames at 0.18–0.32 release on the second one; a single frame above `T` followed by a closed frame does not release.
- Rising cue: 0.10, 0.10, 0.15 (> contact + 0.035, still closed), 0.20 (> T = 0.17 and rising) → released on the 0.20 frame. Measured in the browser with raw frames 33 ms apart: `[1, 0.30, 0.25, 0.21, 0.12, 0.12, 0.15, 0.17, 0.20, 0.25]` → `pinching` `[F, F, F, T, T, T, T, T, F, F]`.
- Synthetic `pinch` → `open` at 60 fps: `pinching` is `false` on the **second** open frame (it was the 4th with the old 60 ms); `gestureMode` goes `hover` on that frame.
- Fast motion (≥ 1600 px/s): contact 0.10 → `T_eff = min(0.32, 0.17 + 0.08) = 0.25`; ratio 0.24 holds, two frames at 0.26 release on the second; ratios > 0.32 release on the second open frame at any speed.

**Saved tuning migration.** Tunings saved before pinch v2 (no `pinch.release` key in `localStorage['hands.tuning']`): if `pinch` holds the old defaults (`enter 0.32, exit 0.45`), it is replaced by the new defaults silently. Otherwise (the user had moved the sensitivity slider) `enter`/`exit` are kept, `releaseMs`/`release` get the new defaults, and a one-time info toast says so ("Pinch detection is tighter now…"). The migrated tuning is saved at once (the migration happens once).

**State** (`getState().hands[i]`, new field):

```ts
pinchMeter: {
  index:  { ratio: number; engageAt: number; releaseAt: number; contact: number | null; engaged: boolean };
  middle: { ratio: number; engageAt: number; releaseAt: number; contact: number | null; engaged: boolean };
};
// ratio     — this frame's measured ratio for that finger (the raw measurement, even while the other latch wins)
// engageAt  — E of step 1 (the current engage threshold)
// releaseAt — T_eff of step 2 while engaged; while not engaged: min(exit, engageAt + release) (where it would release at most)
// contact   — the adaptive contact level while engaged, else null
```

### 11.2 Live pinch meter and HUD

| testid | Element / notes |
| --- | --- |
| `setting-pinch` | (**changed**) Settings → Tracking, "Pinch sensitivity" slider = `pinch.enter`, range 0.12–0.40, step 0.01. Setting it also sets `exit = enter + 0.10`. |
| `setting-pinch-release` | Settings → Tracking, "Release tightness" slider = `pinch.release`, range 0.03–0.15, step 0.01 (lower = releases sooner after the fingers part). |
| `pinch-meter` | Live meter under those sliders (updates ~15×/s while visible). With no tracked hand it contains `pinch-meter-empty`. Otherwise one `pinch-meter-row` per tracked hand and finger (`data-hand="Left|Right"`, `data-finger="index|middle"`, `data-ratio` = ratio with 2 decimals, `data-engaged="true|false"`), each drawing the ratio on a 0–0.6 scale with markers at `engageAt` and `releaseAt`, and the word "Pinched" / "Open". |
| `hud-pinch` | Perf HUD row "Pinch ratio" (updates 4×/s): per tracked hand `<L|R> <thumb↔index ratio, 2 decimals> · pinched` or `· open` — `R`/`L` = the hand's handedness (first letter) — hands in internal track order joined by two spaces, e.g. `R 0.05 · pinched` or `R 0.05 · pinched  L 1.15 · open`; `N/A` with no hand. (No `●`/`○` glyphs.) |

`pinchMeter.<finger>.releaseAt` (and the meter's release marker) is the threshold **used when that frame was evaluated**: on an engaged frame it is computed from `contact` *before* that frame updated it, so after a closed frame that lowered `contact`, `releaseAt` still reflects the previous `contact` (it trails `contact` by one frame: `releaseAt = min(exit, contact₋₁ + release)`, plus the fast-motion allowance, still capped at `exit`). On the engage frame it is `min(exit, contact + release)` with that frame's `contact`; on the release frame and while not engaged it is `min(exit, engageAt + release)`.

"Reset gestures & tracking to defaults" (`settings-reset`) resets the pinch values too, but leaves `snap` (a Display setting) as it is.

### 11.3 Snapping (smart guides)

**Tuning** (new, persisted with the rest; `getTuning().snap`, `setTuning({ snap: {...} })`):

```ts
snap: {
  enabled: boolean;        // true
  thresholdPx: number;     // 6  — mouse / touch / pen, screen px (clamped 2–24)
  handThresholdPx: number; // 10 — hand gestures, screen px (clamped 2–32)
  spacing: boolean;        // true — equal-spacing snapping
}
```

Toggle: Settings → Display `setting-snap` (switch), command palette `cmd-snap` (action id `snap`, "Snapping on / off"), hotkey **`⇧S`**. Each toggle via hotkey/palette shows an info toast ("Snapping on" / "Snapping off"). **With `snap.enabled === false` every drag, resize and gesture behaves exactly as before this section** (no guide, no position change).

**Where it applies.** Pointer drag-move (mouse, touch, pen), pointer corner-handle resize (single item or group), hand `move` (one-hand pinch on items), hand `twoHandItems`. Never: rotate handle, crop, nudge (arrows), align/arrange actions, pan/zoom, taps (a tap restores its micro-movement as before).

**Suspend.** Holding **⌘ (Mac) / Ctrl** while dragging suspends snapping for as long as it is held (pointer: the move event's `metaKey || ctrlKey`; hand gestures: the key held on the keyboard). Releasing it snaps again on the next move/frame.

**Candidates** are gathered once when the drag starts: every item whose world AABB intersects the viewport at that moment, excluding the moving items and anything selected (locked items are candidates), at most the 256 nearest to the moving box. Each candidate contributes, per axis, three lines from its world AABB (rotated items use their AABB): x: left, centre, right; y: top, centre, bottom.

**Moving box** = world AABB of the moving item(s) (union for several; rotated items by AABB), after the raw transform of this frame.

**Translation snap** (move, two-hand): solved **independently per axis**. For each moving line (`x`: left, centre, right of the moving box) and each candidate line, the distance in **screen px** is `|line − movingLine| × zoom`. The nearest candidate within the threshold (`thresholdPx` for pointer, `handThresholdPx` for hands) wins; on a tie an alignment beats an equal-spacing target. **Hysteresis:** once snapped, that target is kept while the raw distance stays within `1.5 × threshold` (9 px pointer / 15 px hands by default) even if no target is within the engage threshold — another target only takes over by being within the engage threshold and nearer. The snapped offset is added to every moving item. Rotation and scale are never changed by snapping.

**Equal spacing** (`snap.spacing`, translation only): along x, using candidates whose y-range overlaps the moving box (and along y, x-overlap):
- *between*: nearest overlapping neighbour A on the left and B on the right → the moving box is centred so the gaps A↔box and box↔B are equal (only if they would be ≥ 0);
- *continue a gap*: nearest neighbour A on the left whose own nearest left neighbour (overlapping A) is A′ → the box goes `gap(A′, A)` to the right of A; symmetrically to the left of a right neighbour B using `gap(B, B′)`.
These compete with alignment lines in the same nearest-wins rule. A neighbour counts while its near edge is at most `1.5 × threshold` screen px inside the moving box's edge (so a box that already sits at the equal gap keeps finding it).

**Resize snap** (pointer corner handles): the opposite corner stays fixed (pivot `P`), aspect stays locked. Per axis, the moving edge is the box edge farther from `P`; for each candidate line `v`, the scale that puts that edge on `v` is a candidate; the one whose edge is nearest in screen px (within `thresholdPx`, same hysteresis) wins and sets the uniform scale for both axes. Never smaller than the existing minimum scale.

**Commit.** The snapped transform is what is committed; still exactly one undo step per drag / gesture (labels unchanged).

**Guides.** While a snap is active the canvas draws the guides **above the selection outline and handles**, all in one guide colour (magenta-pink `#ff4fc3`, CSS `--guide`) over a dark halo (3 CSS px, 60 % black) so they read on light and dark images: one CSS px wide, rounded to whole device px and pixel-aligned. Alignment guide: for every moving line that coincides (within 0.5 screen px) with a candidate line, spanning the moving box and all items on that line, **extended 14 screen px past both ends** with short end caps (±3 px). Equal-spacing indicator: a segment across every equal gap with ±5 px end ticks, drawn 70 % of the way into the two boxes' overlap on the other axis (off-centre, so a centre-alignment guide never hides it). They disappear when the drag ends or snapping is suspended or turned off. The extension, caps, halo and colour are drawing only: `getState().snap` values are not affected.

**State** (`getState().snap`, new): the guides currently shown, `[]` when none.

```ts
snap: Array<{
  kind: 'align' | 'spacing';
  axis: 'x' | 'y';
  pos: number;   // world. align: the line's coordinate on `axis` (axis 'x' → vertical line x = pos)
                 //        spacing: the coordinate on the OTHER axis where the gap segment is drawn (70 % into the overlap)
  from: number;  // world. align: extent along the other axis; spacing: gap start on `axis`
  to: number;    //        align: extent end;                  spacing: gap end on `axis`
}>;
```

Example: dragging an item so its left edge meets another item's left edge at world x = 120 → `snap` contains `{ kind: 'align', axis: 'x', pos: 120, from: <min top>, to: <max bottom> }` and the item's `aabb.x === 120` (to float precision).

### 11.4 Tutorial

The help sheet (`help-sheet`, `?` / `btn-help`) now has two tabs: **`help-tab-tutorial`** ("Tutorial", first) and **`help-tab-reference`** ("Gestures & shortcuts" — the previous content; the Layout group gains "Snapping on / off ⇧S" and "Place freely (hold while dragging) ⌘/Ctrl"). **Changed:** the sheet opens on the tab last used (remembered in `localStorage['hands.helpTab']`, written when the user clicks a tab), **`tutorial` by default** — tests that read the reference content must click `help-tab-reference` first (or set that key to `"reference"` before load). **Changed:** the dialog title follows the tab ("Tutorial" / "Shortcuts & gestures"), and the scroll region's accessible name is "Tutorial" on the Tutorial tab (still "Shortcuts and gestures" on the reference tab).

| testid | Element / notes |
| --- | --- |
| `tutorial` | The list (`<ol>`) of tutorial cards inside the Tutorial tab. |
| `tutorial-card` | 9 cards in order, `data-card` = `add-images`, `camera`, `cursor`, `pinch`, `buttons`, `radial`, `two-hands`, `poses`, `snapping`. Each has a heading (step number + title), one line of copy and an inline-SVG looping illustration (`aria-hidden`; a static frame under `prefers-reduced-motion: reduce`). |
| `tutorial-start-tour` | Button "Start the interactive tour", next to the tabs (shown only on the Tutorial tab, so it is visible without scrolling): closes the sheet and opens the gesture tour (`coach`). Focus goes back to the sheet's opener when the tour closes. |
| `empty-how-it-works` | Empty-state link "How it works" → opens the help sheet on the Tutorial tab (not remembered as the last tab). |

Other entry points: command palette `cmd-quick-tutorial` (action `quick-tutorial`, "Tutorial — quick start", opens the sheet on the Tutorial tab); the first camera-on toast ("Hand control is on…", only shown once per browser when the camera is turned on through the UI) has a second button **"Tutorial"** (sonner cancel-style button) next to "Start tour". **Changed:** the existing action `tutorial` (board menu `menu-tutorial`, `cmd-tutorial`) is relabelled "Interactive gesture tour" (same behaviour); typing "tutorial" in the palette now lists both.

### 11.5 Other changes

- `listActions()` gains `snap` (keys `['⇧','S']`, group `Layout`) and `quick-tutorial` (group `Help`).
- Keyboard: `⇧S` toggles snapping. ⌘/Ctrl held during a drag suspends snapping (they still toggle selection on press, as before).
- Settings "Display settings" description now reads "Snapping, performance readout and motion." The Display tab's first row is `setting-snap`.
- The perf HUD gains the `hud-pinch` row between `hud-smoothing` and `hud-render`.
- **Escape closes any dialog even right after it opened** (`camera-consent`, `help-sheet`, settings, palette, URL, rename, delete): an Escape pressed with focus inside a dialog that the dialog's own Radix layer did not handle (its listener attaches one non-urgent render after opening, and a stale tooltip layer of the opener could take the key meanwhile) is handled by `DialogContent` itself — same close path, same focus return. Escape inside a nested select / menu still closes only that select / menu.

### 11.6 Clarifications (exact behaviour)

- **Guide extents.** `getState().snap[].from/to` are pure world coordinates: for `align`, the min/max of the moving box and of every candidate box having a line on `pos` (within 0.5 screen px), along the other axis. The 14 screen-px extension (and the end caps) are **drawing only** — not in `from/to`.
- **Spacing guides.** `pos` = `lo + 0.7 × (hi − lo)` of the overlap, on the other axis, of the two boxes bounding that gap (`lo = max` of their low edges, `hi = min` of their high edges). Every spacing snap emits exactly **2** `spacing` entries for its axis: *between* → [A.hi, box.lo] and [box.hi, B.lo]; *continue a gap* → the reference gap [A′.hi, A.lo] (or [B.hi, B′.lo]) and the new gap [A.hi, box.lo] (or [box.hi, B.lo]). `align` entries for coinciding lines (≤ 3 per axis) are listed too; order: per axis x then y, aligns (low, centre, high) before that axis's spacing entries; at most 16 entries total.
- **`hud-pinch`.** The leading letter is the first letter of the track's handedness (`R` = Right, `L` = Left); hands appear in internal track-slot order (not sorted), joined by two spaces, e.g. `R 0.05 · pinched  L 1.15 · open`. Ratio = thumb↔index ratio with 2 decimals.
- **`pinchMeter` timing.** It is read live from the pipeline, which `pushFrame` / `pushRawFrame` update synchronously, so `getState()` right after a push reflects that frame (including `engageAt`/`releaseAt`/`contact` of that frame). On the frame a release is confirmed, `engageAt` already shows the re-arm value.
- **ARIA.** Help tabs: Radix Tabs — `role="tablist"` container, `help-tab-*` are `role="tab"` buttons with `aria-selected="true|false"`, `data-state="active|inactive"`, `aria-controls` → `role="tabpanel"`. Sliders (`setting-pinch`, `setting-pinch-release`): the testid is on the slider root (a span); the focusable `role="slider"` is its thumb (`getByTestId(id).getByRole('slider')`) with `aria-valuenow`, `aria-valuemin`, `aria-valuemax` (0.12/0.40 and 0.03/0.15), `aria-orientation="horizontal"` and `aria-label` = the row label ("Pinch sensitivity" / "Release tightness"). `setting-snap`: the testid is on the `button` with `role="switch"` and `aria-checked="true|false"` (also `data-state="checked|unchecked"`), labelled "Snapping" via `<label for="setting-snap">`.


---

## 12. Additions: hand UI, radial menu, hand features

*Status: M1 + M2 + M3 implemented — all of §12 is live. Everything in §1–§11 still holds except where this section says **changed**. Every new behaviour is drivable through `pushFrame` / `pushRawFrame` (the production pipeline) and observable through `getState()` and the testids below. Defaults are `DEFAULT_TUNING`. Thresholds marked ⚙ are tuned for real hands and cannot be verified with synthetic input — each is reachable in Settings or listed with the reason it is test-API only in DECISIONS.md ("⚙ thresholds"). Exact answers to ambiguities found while writing the E2E specs: §12.15.*

### 12.0 Frame order and one new term

Per hand frame (`pushFrame`, `pushRawFrame`, camera result) the pipeline runs, in this order, synchronously: mapping → filter → pinch/pose latches → **hand UI** (§12.2; decides which hands are over / captured by the chrome) → **gesture engine** (canvas gestures, radial, poses) → board. **Synchronous inside the push** (readable right after it returns): every DOM event of §12.2.3 / §12.2.5, all of `getState()` (including `handUi`, `radial`, `drag`), the `data-hand-hover` / `data-hand-active` attributes and the `hand-target-ring` element (both written directly, not by React). **React re-renders land after the push returns** (≤ 1 task — use locator assertions / `expect.poll`): `radial-menu` and its children, `select-mode`, toasts, and whatever the dispatched events open (menus, dialogs).

**`uiCursor`** = `cursor` clamped to the viewport: `x ∈ [0, viewport.width − 1]`, `y ∈ [0, viewport.height − 1]`. `cursor` itself stays unclamped (§5 unchanged). The uiCursor is used for: chrome targeting and presses, the drawn cursor when no canvas gesture runs, the drag position of single-hand `move` / `marquee` / `crop` / radial / scrub, edge auto-pan, the drag dock and double-pinch distance. `pan`, `oneHandZoom` and both two-hand modes keep using the unclamped `cursor`.

### 12.1 Types (additions)

```ts
type GestureMode = /* §3 values */
  | 'radial'   // a radial menu opened by this hand's held pinch is open (marking phase)
  | 'scrub'    // a radial scrub slice is being dragged (value follows the hand)
  | 'marquee'  // hand marquee (select area / select mode) is being dragged
  | 'crop';    // (M3) a hand drag on crop handles / crop window (crop mode)

type CursorState =
  | 'idle'      // open hand over empty canvas
  | 'item'      // open hand over an image (a pinch would grab it)
  | 'chrome'    // over chrome, no control targeted
  | 'target'    // a chrome control is targeted (hover)
  | 'pressed'   // pinch pressed on a chrome control (captured until release)
  | 'hold'      // radial hold ring visible (hold running ≥ radial.ringDelayMs), or a pose hold in progress
  | 'move' | 'pan' | 'zoom'          // canvas gestures (zoom = oneHandZoom)
  | 'two'       // this hand is part of a two-hand gesture
  | 'radial' | 'scrub' | 'marquee' | 'crop'
  | 'lost'      // track kept through its grace period but not seen in the latest frame
  | 'paused';   // gestures paused

interface HandState {                 // §3 / §10 / §11 fields plus:
  uiCursor: { x: number; y: number };  // §12.0
  cursorState: CursorState;
  aim: { x: number; y: number } | null;     // §12.2.4 aim point of the current/last index pinch (null when not pinching)
  radialHold: number | null;                // 0..1 progress of the radial hold (§12.4.1) from the engage frame, null when no hold runs
  hint: string | null;                      // text drawn under the cursor (12.8: "Menu", "Move", "Pan", "Zoom", "Select", a pose action label), null when none
  uiCaptured: boolean;                      // this hand's current pinch belongs to the chrome (§12.2.5)
  twist: number;                            // hand roll, radians, wrist → middle-finger knuckle, 0 = fingers up, clockwise +
}

interface DragState {                 // §12.3 — present while any move / resize / two-hand-items / marquee drag runs (null for pan, zoom, twoHandCanvas, radial, scrub)
  source: 'hand' | 'pointer';
  kind: 'move' | 'resize' | 'twoHand' | 'marquee';
  ids: string[];                             // moving items (empty for marquee)
  grabCursorWorld: { x: number; y: number }; // world point under the drag cursor when the drag (re)started from rest
  cursorWorld: { x: number; y: number };     // world point under the drag cursor now (hold position while a release is pending)
  unsnapped: { dx: number; dy: number; scale: number; rotation: number }; // raw transform since the grab (world units, factor, radians)
  snapOffset: { x: number; y: number };      // rendered − unsnapped translation, world units (0 on an axis without an active snap)
  snapOffsetPx: { x: number; y: number };    // the same in screen px (resize: per axis, the far edges' displacement caused by the snapped factor, 12.3 (5))
  resumed: number;                           // times this drag was resumed after a short release (12.3.1)
}

interface RadialSlice { id: string; label: string; kind: 'command' | 'scrub' | 'submenu' | 'drag'; enabled: boolean; angle: number /* radians, 0 = up, clockwise */ }

interface RadialState {
  context: 'item' | 'canvas';
  level: 1 | 2;
  parent: string | null;                    // submenu slice id when level === 2
  phase: 'marking' | 'click' | 'scrubbing' | 'scrub-latched';
  source: 'hand' | 'mouse' | 'touch' | 'keyboard';
  centre: { x: number; y: number };         // viewport px where it is drawn (after edge clamping)
  origin: { x: number; y: number };         // viewport px the direction is measured from (cursor at open / at submenu push)
  slices: RadialSlice[];
  highlighted: string | null;
  armed: string | null;                     // hand marking only: the highlighted slice once it has dwelt armMs (12.4.3), else null
  targets: string[];                        // items an item-context command acts on
  scrub: null | { id: 'opacity' | 'rotate' | 'scale' | 'zoom'; input: 'horizontal' | 'twist' | 'dial' | 'keys'; start: number; value: number };
}

interface AppState {                  // §3 / §10 / §11 fields plus:
  drag: DragState | null;
  regrab: { handId: number; until: number } | null; // open regrab window (12.3.1): which hand may resume, until frame time
  radial: RadialState | null;
  handUi: {                                 // as of the latest hand frame (the cache and flags update on frames)
    handId: number | null;                  // hand that owns the UI pointer (§12.2.3), null if none
    over: boolean;                          // that hand's uiCursor is over chrome
    target: { testid: string | null; role: string; name: string } | null; // targeted control (accessible role + name)
    pressed: boolean;                       // a hand press on chrome is in progress
    captured: boolean;                      // the pressed control called setPointerCapture (sliders, PiP)
    scrolling: boolean;                     // the press turned into a scroll drag
    modal: boolean;                         // a modal dialog is open (the whole viewport is chrome)
    dwell: number | null;                   // (M3) 0..1 dwell-to-click progress (§12.9.2) — not present before M3
  };
  selectMode: boolean;                      // hand multi-select mode (§12.6)
  motion: { kind: 'none' | 'inertia' | 'flight'; vx: number; vy: number }; // camera animation; v = camera velocity in screen px/s (camera.x changes by vx / zoom per s; inertia only, else 0)
  autoPan: { x: number; y: number };        // current edge auto-pan velocity, screen px/s, camera direction (0, 0 when none)
  cropHandles: Array<{ id: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'; x: number; y: number }> | null; // crop mode: viewport px of the 8 crop handles (corners + edge midpoints of the cropped item), else null
  dock: { visible: boolean; hover: 'delete' | 'duplicate' | 'back' | null; armed: boolean }; // (M3)
}
```

### 12.2 Hand cursor operates the chrome (A)

#### 12.2.1 Reach (**changed** defaults)

`activeArea` default **changed** from `{0.1, 0.1, 0.9, 0.9}` to **`{ x0: 0.12, y0: 0.15, x1: 0.88, y1: 0.78 }`** ⚙. Reason: the cursor anchor sits ≈ 1.16 palm lengths above the wrist and ≈ 0.8 below the fingertips; with the old area, reaching the bottom toolbar put the wrist outside the camera frame at a typical palm size of 0.16 frame heights (tracking drops). New gains are ≈ isotropic (≈ 3× at 640×480 → 1440×900). Saved tunings whose `activeArea` equals the old default exactly are migrated to the new default silently on load (same rule as the pinch migration in §11.1); any other saved area is kept. `setting-area-x` / `setting-area-y` are unchanged range sliders. The mapping formula (§5 "Cursor mapping") is unchanged; `pushFrame` still lands the raw cursor exactly on `(x, y)`.

Edges are deep targets: because the uiCursor is clamped, overshooting past an edge leaves the cursor on the edge, and the magnet radius (24 px ≥ the 16 px island inset) then targets the island's nearest control. Every island control at the viewport edges and corners is reachable this way.

#### 12.2.2 What counts as chrome (cached, no per-frame layout)

- **Interactive controls**: `button`, `a[href]`, `input` (not `hidden`/`file`), `select`, `textarea`, `[role=button|menuitem|menuitemcheckbox|menuitemradio|option|tab|switch|checkbox|slider|combobox]`, `[cmdk-item]`, `[data-hand-target]` (slider roots, the PiP grip, radial slices in click phase) — excluding disabled (`disabled`, `aria-disabled="true"`, `data-disabled`), `inert` / `aria-hidden` subtrees, elements smaller than 4×4 px, and the board canvas.
- **Surfaces**: `.island`, `[role=dialog]`, `[role=alertdialog]`, `[role=menu]`, `[role=listbox]`, `[data-radix-popper-content-wrapper]`, `[data-sonner-toast]`, `[data-hand-surface]`, plus every control rect inflated by `handUi.magnetPx`. **Plus** (**changed**, SPEC_GAPS 72) for the hand that owns the UI pointer: its *current target's* rect inflated by 1.5 × `magnetPx` (36 px), so the hysteresis of 12.2.3 (3) really holds for an isolated control — acquisition at 24 px, release beyond 36 px.
- **Modal**: an open Radix dialog (`[data-slot="dialog-content"][data-state="open"]` — settings, help sheet, command palette, consent, URL, rename and delete-board dialogs) or an open `[role=alertdialog]` → `handUi.modal = true` and the **whole viewport is chrome** (no canvas gesture can start; see 12.2.7).
- **Layers**: each control belongs to the top-most layer containing it: `modal` (inside the open modal or a popper opened from it), `popper` (menus, selects, popovers), `base` (islands, toasts, empty-state buttons). Magnetism never crosses layers; with a modal open only `modal` controls are eligible.
- The rect cache is rebuilt lazily — at most once per 8 ms, only while a hand is tracked — after: DOM mutations (childList / attributes, excluding subtrees marked `data-hand-static`, i.e. self-updating readouts), window resize, any scroll (capture phase), `animationend` / `transitionend`. Over the canvas the per-frame cost is a loop over the cached surface rects (no DOM access, no allocation). `document.elementFromPoint` is called at most once per frame and only while the uiCursor is inside a surface rect.
- `getChromeTargets()` (12.11) returns the cache (rebuilding it first if dirty).

#### 12.2.3 The UI pointer and targeting

One hand at a time owns the **UI pointer**; `handUi.handId` reports it. **Candidates** are the active, present hands whose uiCursor is over chrome (12.2.2, incl. the owner's 36 px keep zone). Rules, evaluated on every hand frame (**changed** — was "both: the `dominantHand` one, else the lower track id" re-evaluated every frame; bug 15):
1. **During a press** (12.2.5) the pressing hand owns it until the press ends (release, cancel, scroll end, or the hand is lost past its pinch grace); nothing transfers mid-press.
2. **Dominant hand set** (`dominantHand` `'Left'` / `'Right'`): whenever that hand is a candidate it owns the pointer (on arrival, and the frame after the setting changes); the other hand owns it only while the dominant hand is not a candidate.
3. **`dominantHand: 'either'`**: the owner keeps the pointer while it stays a candidate — a second hand that merely drifts over the bars never steals it (no flicker). A free pointer goes to the candidate with the lower track id (simultaneous arrival included).
4. **Hand-over by pinching**: a new index pinch over chrome by a candidate that does not own the pointer takes it over on that frame and presses its own target (it is aimed and targeted on that frame) — unless rule 2 makes the owner the dominant hand, in which case the pinch is swallowed (12.2.7 as before). With `'either'`, whichever hand pinches a button presses it.
5. **Owner leaves chrome, is lost (not present) or disappears**: it loses the pointer on that frame (leave events, `data-hand-hover` and ring cleared); the other candidate, if any, gets it by rules 2–3 on the same frame.

While paused (`P`), or with `handUi.enabled = false`, there is no UI pointer (cursors still draw; `cursorState` `paused` / per canvas).

Target selection, every frame the owning hand is over chrome and not pressing:
1. **Exact hit**: the interactive ancestor of `elementFromPoint(uiCursor)` → target (distance 0).
2. Else **magnet**: the cached control of the same layer whose rect is nearest to the uiCursor (point-to-rect distance), if ≤ `handUi.magnetPx` (24 ⚙).
3. **Hysteresis**: the current target is kept while it is still an exact hit, or (with no exact hit on another control) while its distance ≤ 1.5 × `magnetPx` (36 px) — a neighbour only takes over by an exact hit or by being within `magnetPx` *and* ≥ 8 px nearer.
4. The targeted element gets `data-hand-hover="true"` (removed when it loses the target); CSS treats it exactly like `:hover` (Tailwind `hover:` variant covers both). A `hand-target-ring` element outlines it (2 px accent over a 2 px dark halo, follows its rect and border radius; `data-target-testid` = its testid or empty). The ring element is created once and **never removed**: with no target it is `hidden` (`data-target-testid=""`, its last transform is stale — test it with `toBeHidden()`, not absence; SPEC_GAPS 74). Not colour-only: the cursor also changes shape (12.8).

Event dispatch (synthetic `PointerEvent` / `MouseEvent`, `bubbles: true`, `composed: true`, `pointerType: 'mouse'`, `pointerId: 0x48414E44`, `isPrimary: true`, client/page/screen coordinates = the dispatch point):
- Target change: `pointerout` + `pointerleave` + `mouseout` on the old element, then `pointerover` + `pointerenter` + `mouseover` on the new one (no `mouseleave` / `mouseenter`). On that frame a `pointermove` follows if the uiCursor moved ≥ 1 px since the last dispatched move.
- While over chrome: one `pointermove` (+ `mousemove`) per frame in which the uiCursor moved ≥ 1 px, to the target (else to the element under the cursor). Radix menu / select items highlight from it; tooltips open after their normal delay.
- Dispatch point = the uiCursor if it lies inside the target's rect, else the nearest point inside the rect inset by 2 px.
- When the owning hand leaves chrome (or is lost / disappears): leave events, `data-hand-hover` and the ring are cleared on that frame, followed by a `pointermove` on `document.documentElement` at the hand's last position (−1, −1 when it vanished), repeated on the next 3 hand frames (**changed**, polish round). Radix hoverable tooltips close only on a document `pointermove` outside their grace area — without it a tooltip opened by the hand stayed up after the hand left or vanished (`screenshots/29b`).

#### 12.2.4 Steady pinch: aim point and jump compensation

Closing the fingers moves the anchor (≈ 0.05 palm by construction, more with real hands ⚙). Each track keeps the last 8 frames (time, uiCursor, index ratio).
- **Aim point** (`hands[i].aim`) on the engage frame = the uiCursor of the most recent frame within 120 ms before engage whose index ratio was ≥ `pinch.enter + 0.06` (fingers clearly apart); if none, the oldest frame in that window whose ratio was still above `pinch.enter` (a slow close); if none (e.g. a hand that arrived pinched) or if that point is more than 24 px from the engage-frame uiCursor (the hand really moved, not a closing jump), the engage-frame uiCursor. The aim is used for: the chrome press target (the target that was hovered at the aim frame — if the target changed after it, the earlier one), the canvas hit-test that decides item vs empty (`move` vs `pan`, tap target, radial context), the double-pinch distance. It is **not** the drag origin: drags start from the engage-frame cursor (no jump).
- **Jump compensation** (`handUi.steadyPinch`, default `true` ⚙): on engage, `j = aim − uiCursor(engage)` (|j| ≤ 24 px by the aim rule). While engaged, the reported `cursor`, `uiCursor` and drag position are offset by `j` (**changed**: §5.1 — while a pinch is engaged `cursor` may differ from the filtered landing point by `j`; `rawCursor` never does); `j` shrinks only with motion: each frame `j ← j · max(0, 1 − |Δ| / 40)` where `|Δ|` is that frame's raw cursor displacement in px. The release frame still reports the offset position (it is the drop position); from the next frame `j = 0`. Synthetic hands get `j ≠ 0` exactly when a test moves the hand (by ≤ 24 px) on the frame the pinch closes — e.g. open at (500, 400), then pinch at (510, 400): the cursor reports (500, 400) and moving on by 20 px absorbs half of the offset. Pinching in place (the usual helper sequence) gives `j = 0`.

#### 12.2.5 Press, drag, release on chrome (capture until release)

A hand **press** starts on the frame its index pinch engages (`down`) when that hand owns the UI pointer and is over chrome (target or surface, or `modal`). From then until that pinch's release (`up`) or the track is dropped, **the pinch belongs to the chrome** (`hands[i].uiCaptured = true`): the gesture engine ignores it (no `move`/`pan`/tap/radial/double-pinch, no two-hand join, and that hand's poses are not evaluated). Conversely a pinch that started a canvas gesture never produces chrome events until it is released — even when the cursor crosses chrome (the drag dock, 12.9.1, is the only chrome that reacts during a canvas drag). A middle pinch (thumb + middle) that engages over chrome is swallowed (no zoom, no chrome event). Any index or middle pinch engage stops camera inertia (12.5).

On press, with press target `P` (12.2.4):
1. `pointerdown`; if not `defaultPrevented`: `mousedown`; if that is not `defaultPrevented` **and** `P` is (inside) a **text-entry control** (`input` other than button / submit / reset / checkbox / radio / range / file / color, `textarea`, `select`, `contenteditable`, `role` `textbox` / `searchbox` / `spinbutton`), that control is focused (`preventScroll`) so typing follows. **Any other control is not focused** (**changed**, polish round — like a click in Safari): a hand click leaves focus where it was (normally `<body>`), draws no focus ring, opens no tooltip, and `Space` / `Enter` afterwards cannot re-trigger the control. Focus that Radix hands back to a non-text control after a hand interaction (closing a menu / select / dialog opened by hand) is blurred to `<body>` as well, until the next key press. Dwell clicks (12.9.2) follow the same rule. `<html data-modality>` becomes `pointer` (via the existing capture listener). `P` gets `data-hand-active="true"`.
2. If a handler calls `setPointerCapture(0x48414E44)` on an element (Radix sliders, the camera PiP), that element captures: every later move/up for this press goes to it (`handUi.captured = true`). The hand pointer id never reaches the native API (an id-scoped shim on `Element.prototype.set/release/hasPointerCapture`).
3. Each frame while pressed and the uiCursor moved ≥ 1 px: `pointermove` (+ `mousemove`) to the capture element, else to `P`.
4. **Scroll**: if `P` is inside a scrollable container (nearest ancestor with `overflow-y: auto|scroll` and `scrollHeight > clientHeight`, determined once at press) and nothing captured, once the vertical travel exceeds `handUi.scrollSlopPx` (12 ⚙) the press becomes a scroll: `pointercancel` to `P`, `data-hand-active` removed, `handUi.scrolling = true`, and `scrollTop = scrollTop₀ − (y − y₀ − sign·scrollSlopPx)` follows the hand 1:1 (no glide). Horizontal scrollers behave the same on x.
5. **Release** at the latch's hold position (the last closed frame, §11.1): `pointerup` (+ `mouseup`) to the capture element or `P`; then a `click` (`MouseEvent`, `detail: 1`) on `P` if the press did not scroll, was not cancelled, and either the total travel from the press point ≤ `handUi.clickSlopPx` (24 ⚙) or the release point is over chrome and within 1.5 × `magnetPx` (36 px, point-to-rect distance to `P`'s cached rect) of `P` — no competition with neighbouring controls. With a capture element, the click is sent only when it is `P` itself.
6. Hand dropped during a press (its pinch grace `pinchLostGraceMs` expired, frame time): `pointercancel`, no click.
7. Every hand click emits gesture event `{ type: 'ui-click', testid }` (coach) — testid of `P` or `null`.

So, for example: pinch on `btn-fit` → fit all; pinch on `zoom-indicator` → its menu opens (Radix opens on mouse `pointerdown`), move onto `menu-zoom-100` (it highlights), pinch → 100 %; pinch-drag a slider thumb or track → the value follows and commits on release (`opacity-slider`: one undo step); pinch on a settings tab → that tab (Radix Tabs activate on `mousedown`); pinch on `setting-snap` → toggles; pinch a select trigger → its list opens under the cursor; pinch an option → selected; pinch-drag inside the help sheet body → scrolls; pinch a toast's action button → runs it; pinch `coach-next` → next step.

#### 12.2.6 Hover outline and canvas while over chrome

While a hand's uiCursor is over chrome, its `hoverItemId` is `null` (no image outline under islands/dialogs) and its `cursorState` is `chrome` / `target` / `pressed`.

#### 12.2.7 Modal dialogs and outside presses (**changed**)

- While a modal dialog is open, **no canvas hand gesture starts** (previously pinches moved the board behind dialogs). A pinch on a control inside the dialog presses it; a pinch elsewhere (including the dialog's backdrop) is **swallowed** — a hand never dismisses a dialog by an outside press (use its close button, a hand click on `Cancel`, or `Esc`). This keeps the pinch meter usable: pinch over an empty part of Settings to watch the meter. Pose actions still fire (they are not positional); grab-pan does not start.
- While a non-modal menu / popover is open, a hand pinch outside it behaves like a mouse press outside: a `pointerdown` is dispatched to `document.body` (Radix closes the layer) and the pinch then proceeds on the canvas as usual.

#### 12.2.8 Tuning

```ts
handUi: {
  enabled: boolean;      // true  — the hand cursor operates the chrome (`setting-hand-ui`)
  magnetPx: number;      // 24 ⚙  (clamped 0–48)  `setting-magnet`
  clickSlopPx: number;   // 24 ⚙  (clamped 4–64)  `setting-click-slop`
  scrollSlopPx: number;  // 12 ⚙  (clamped 4–48)
  steadyPinch: boolean;  // true ⚙                `setting-steady-pinch`
  dwellMs: number;       // (M3) 0 = off; else clamped 500–2500 (12.9.2)  `setting-dwell`
  hints: boolean;        // true — text hints under the cursor (12.8)  `setting-hints`
}
```

### 12.3 Grab invariant and snapping during drags (B) (**changed** internals, contract below)

**Invariant**, for every drag (pointer move, hand move, two-hand items, corner resize) at every frame/event, with `Z` = current zoom, `T` = active snap threshold (§11.3: 6 pointer / 10 hand) and `R = 1.5 · T` (the release distance):

1. *Unsnapped transform follows the cursor in world space.* Move: `unsnapped.dx/dy = cursorWorld − grabCursorWorld` exactly (world units; `cursorWorld` = `screenToWorld(drag cursor)` with the **current** camera). Camera pan or zoom during the drag (edge auto-pan, wheel, kinetic) therefore keeps the grabbed point under the cursor. (**changed**: the pointer and hand move paths used screen delta ÷ current zoom, which was only correct with a static camera.)
2. *Rendered = snap(unsnapped)*: for every moving item `item.x = x₀ + unsnapped.dx + snapOffset.x` (same for y), with `x₀` its position at the grab.
3. *Bounded*: `|snapOffsetPx.x| ≤ R` and `|snapOffsetPx.y| ≤ R` (+1e-6), and `snapOffset.x === 0` whenever `getState().snap` has no entry with `axis: 'x'` (same for y). Snapping off / suspended (⌘/Ctrl) → both exactly 0.
4. *No accumulation*: (1)–(3) hold through any number of snap engage/release cycles and through **mode switches inside one gesture** (move → two-hand → move, two-hand → move with the other hand, radial hold aborted, dock hover). (**changed**: mode switches used to re-base on the *rendered* (snapped) transform and the current cursor, baking the snap offset — and the two-hand phase's motion — into the drag. Root cause in `docs/DECISIONS.md`.) On a mode switch `grabCursorWorld` is re-based by the *unsnapped* transform: the new grab point is the unsnapped position of the old grab point, so `snapOffset` is continuous across the switch.
5. *Resize* (pointer corner handles; aspect locked, pivot = opposite corner): `unsnapped.scale` is the raw scale **factor relative to the start** from the pointer (unchanged formula); a resize snap candidate is accepted only if **both** axes of the dragged corner move by ≤ `T` (engage) / ≤ `R` (hold) in screen px: candidate distance = `max(|armX|, |armY|) · |s_candidate − s_raw| · Z` (arms = far edges − pivot, world, at the start). `snapOffsetPx` = per axis, the displacement of the box's far edges caused by the snapped factor, `arm · (s_snapped − s_raw) · Z` — i.e. the dragged corner's per-axis screen displacement — so (3) holds for resize too. (**changed**: the distance was measured only on the snapping axis, so on elongated images the other axis's corner moved up to aspect × 9 px away from the pointer.)
6. *Two-hand items*: the unsnapped transform is the similarity of §5.7; snapping only translates, `snapOffset` as above.

`getState().drag` reports the live values (12.1); it is `null` when no drag runs (and during a regrab window, below). A tap / still press (12.7.2) ends with `drag = null` and the items restored. The rotate handle is not reported as a drag, nor are `twoHandCanvas`, pans and zooms. For two-hand items, `grabCursorWorld` is the world point of the two-hand pivot at the start (the midpoint of both cursors) and `cursorWorld` the current midpoint; `unsnapped.dx/dy = cursorWorld − grabCursorWorld` (the pivot's world displacement) and `scale` / `rotation` the similarity. On a mode switch (move ↔ two-hand) the base (`x₀`, `grabCursorWorld`) is re-based (4), so `unsnapped` restarts at identity there. A marquee (hand or pointer) reports `kind: 'marquee'`, `ids: []`, `grabCursorWorld` = its world origin, `cursorWorld` = its current corner, `unsnapped = { dx, dy, scale: 1, rotation: 0 }` and zero snap offsets.

#### 12.3.1 Regrab: a drag survives short real releases

Pinch v2 releases after ≈ 6 mm of finger opening, so a real hand produces short *real* releases (2–6 frames) in the middle of a drag. Before this section each one committed the snapped drop and the re-pinch started a new drag from the current cursor — the hand's motion during the gap and up to `R` of snap offset per cycle were lost, and after a few cycles the cursor was off the image (measured with synthetic hands, 12 candidates, a 3-frame release every 15 frames over 700 px: cursor ↔ grab-point separation peaked at 201 px and ended at 201 px, and the drag turned into a pan on the empty canvas; 187 px with snapping off). With regrab: 23 px peak (snap offset + the motion of the open frames, recovered on the next closed frame), 4.6 px at the end (the active snap offset), no pan.

**Rule.** When a one-hand `move` ends by a normal release (`up`, not a lost hand) after the drag travelled more than `tap.maxMovePx` (this drag, across resumes) **while the hand was still moving** — release speed `v` (the least-squares slope over the closed frames of the last 100 ms, §12.5; 0 if the hand moved < 2 px over the last 80 ms) ≥ `regrab.minSpeed` (30 px/s ⚙) — the step is committed **immediately** (the drop is instant, `history.undoLabel` = "Move") and a **regrab window** opens for that hand track: `getState().regrab = { handId, until }` (`until` = time of the frame that confirms the release — `up`, the frame on which `gestureMode` first reads `hover` — + `regrab.windowMs`). A release with the hand at rest is a **real drop**: committed, no window, and the next pinch is a fresh gesture (so its radial hold works, §12.4.1). If **the same track** engages an index pinch at frame time `t ≤ until`, with its uiCursor within `regrab.radiusPx + v·(t − tUp)` of the release hold point (`v` in px/ms capped at 3 px/ms, `tUp` = that confirming frame's time), nothing else touched the history meanwhile (no undo/redo/other edit), and the aim point is **not** on another unlocked image unless it is also on one of the dragged images (a locked image under the aim does not count), then **the same drag resumes**:
- same items, same `grabCursorWorld` and unsnapped base, same snap sticky state → the grab invariant (1)–(3) holds across the gap and the grabbed point returns under the cursor on the re-engage frame (up to the steady-pinch offset `j`, 12.2.4, which is absorbed by motion);
- `gestureMode` = `move` on the re-engage frame, `drag.resumed` counts the resumes, gesture event `{ type: 'start', mode: 'move' }` (and `end` at the final release);
- the re-opened step merges with the committed one: after the final release there is **one** undo step "Move" whose before-state is the state before the first grab;
- a resumed drag is never a tap, never a still press, never half of a double pinch, and does not start a radial hold (§12.4, M2);
- an aim that slipped off the image onto empty canvas still resumes (that is the point); an aim on a different image (and none of the dragged ones) grabs that image instead (a new drag; the window closes).

The window closes (and the suspended drag ends for good) — `getState().regrab` reads `null` from that moment, with no hand frame needed — on the first of (**changed**: exact list, bug 14 / SPEC_GAPS 82):
- **expiry**: frame time > `until`;
- **another hand gesture** starting (any hand: pan, move, zoom, two-hand, grab, crop, a new pinch that is not the resume);
- **another input**: any **trusted** `pointerdown` anywhere in the document (mouse, touch or pen, any button, canvas or chrome — a bare press counts, so every pointer drag kind counts: marquee, item move, resize, rotate, pan, right-hold radial), any trusted `wheel` / trackpad pinch, any trusted `keydown` other than a bare modifier (Shift, Control, Alt, Meta, CapsLock, Fn — so ⌘ held to place freely does not close it), any pointer drag entering an active mode (`pointerActive` becoming true); hand-UI events are synthetic (untrusted) and do not count, and while "simulate hand with mouse" is on the mouse is the hand and does not count;
- **a hand press on the chrome** (a pinch press or a dwell click, 12.2.5 / 12.9.2);
- **any history change** (undo, redo, a new step from any source) and **any selection change** from any source (incl. the test API);
- **gestures paused**, a **modal dialog** open (`handUi.modal`), a **board load / switch** (`load`), the camera stopped or the input source switched (all gestures are cancelled), `regrab.enabled = false`.

Outside the window, beyond the radius, or for another hand: an ordinary new gesture.

Not resumed: `pan` (nothing is held under the cursor — a jump to catch up would be worse than the gap; kinetic glide still stops instantly on the re-pinch), a two-hand gesture whose both hands released (one hand of a two-hand gesture letting go already continues as `move`, and re-pinching rejoins through the normal join debounce), a drag ended by a lost hand, a drop on an armed dock target (M3), a release with the hand at rest (**changed** in M2: a deliberate still drop followed by an immediate still re-grab used to resume; it is now a new drag — the image still does not move on the re-grab, the two drags are two undo steps, and holding that second pinch still opens the radial). A release while still moving followed by an immediate still re-grab resumes as before (same base, same sticky snap, one undo step).

```ts
regrab: { enabled: boolean /* true */; windowMs: number /* 250 ⚙, clamped 0–600; 0 disables */; radiusPx: number /* 48 ⚙, clamped 8–160 */; minSpeed: number /* 30 px/s ⚙, clamped 0–1000; 0 = the M1 rule (every release opens the window) */ }
```
Settings › Gestures: `setting-regrab` (switch "Keep dragging after a brief release"), `setting-regrab-ms` (slider 100–600 ms, step 25, "Brief release").

### 12.4 Radial menu (C)

#### 12.4.1 Opening

| Input | Trigger | Context |
| --- | --- | --- |
| Hand | Index pinch on the canvas (not chrome, no modal, not paused, not crop mode, no other hand's index pinch engaged; not a resumed drag, 12.3.1), held with the drag position (uiCursor) within `radial.holdMovePx` (10 ⚙, inclusive) of the engage-frame position for `radial.holdMs` (500 ⚙) of frame time (opens on the first frame with `t − engageT ≥ holdMs`; frames with a pending release do not count against the radius). The normal `move` / `pan` / select-mode `marquee` runs during the hold (no added latency); on open it is reverted (items restored / camera restored / marquee removed, no history). Once the cursor leaves the radius, no radial can open for that pinch. A second hand's index pinch engaging, edge auto-pan starting, or the pinch releasing cancels the hold. `hands[i].radialHold` = `(t − engageT) / holdMs` from the engage frame (0 there) while the hold runs; the ring is drawn (`cursorState: 'hold'`, hint "Menu") only once `t − engageT ≥ radial.ringDelayMs` (150). | Item if the aim point hit an item (it becomes selected like a tap; `targets` = the selection if that item was already selected — in select mode the selection including it — else `[item]`), else canvas. |
| Mouse | Right button held still (≤ 4 px) for `radial.holdMs` on the canvas. A right click released earlier still opens the context menu; a right drag before that still pans. | Item under the pointer / canvas. |
| Touch | One finger held still (≤ 8 px) for `radial.holdMs` on the canvas. | Same. |
| Keyboard | **`R`** (action `radial`, palette `cmd-radial`; `R` again or `Esc` closes) — opens in the `click` phase at the last pointer position over the canvas, else the selection's centre, else the viewport centre (`origin` = that point; `centre` = it clamped, 12.4.2). Ignored while a pointer drag or hand gesture runs. | Item if the selection is non-empty (`targets` = the selection), else canvas — the pointer position does not change the context. |

`radial.mouse = false` disables the mouse/touch holds (keyboard/palette still work). `radial.enabled = false` disables the hand trigger.

On open: `getState().radial` is set on that same frame/event, `gestureMode` = `radial` (hand only), `radial-menu` renders (after the push, 12.0), gesture event `{ type: 'start', mode: 'radial' }`.

#### 12.4.2 Geometry and highlighting

- `N` slices (4–8) at angles `θᵢ = i · 2π/N`, `i = 0` straight up, clockwise.
- Direction vector `v = cursor − origin` (hand: uiCursor; mouse/touch: pointer). `origin` = the cursor at open — **not** the drawn centre: the menu is drawn at `centre = origin` clamped so its visual radius (132 px) + 8 px stays inside the viewport; selection uses `v` either way, so a clamped menu never pre-highlights a slice.
- `|v| < radial.deadZonePx` (28) → nothing highlighted. Else the slice whose sector contains `atan2` of `v` (measured clockwise from up) is highlighted, with 8° hysteresis: the highlighted slice stays until the angle is more than `π/N + 8°` from its centre.
- Disabled slices can be highlighted (shown disabled) but never run.
- Highlight is shown by outline + raised chip + bold label + a wedge from the centre toward the slice + the slice's label in the centre disc (`radial-centre`) — never colour alone.

#### 12.4.3 Committing (marking phase: pinch / button / finger still held)

Mouse / touch (classic marking): the highlighted slice acts on release; pushing far enough engages it early.

| What happens (mouse / touch) | Result |
| --- | --- |
| Release with an enabled `command` slice highlighted | Runs it (same code path as `runAction`), menu closes, gesture event `{ type: 'radial', id, context }`, toast `"<action label>"` (with **Undo** when the board changed; no toast for slices that open their own UI: `settings`, `quick-tutorial`, `add-url`, `add-files`, `select-more`, `select-area`, and `snap`, which shows its own). |
| Release with a disabled slice highlighted | Nothing runs; the menu closes. |
| Release in the dead zone | The menu stays open in the `click` phase. |
| `|v| ≥ radial.pushPx` (96) with a `scrub` slice highlighted | Scrub starts (`phase: 'scrubbing'`), 12.4.5. |
| `|v| ≥ radial.pushPx` with a `submenu` slice highlighted | Level 2 opens with `origin` = the current cursor (`level: 2`, `parent` set), still marking. |
| `|v| ≥ radial.pushPx` with a `drag` slice highlighted (`select-area`) | Marquee starts from the radial origin (additive, 12.6). |
| Release with a `scrub` slice highlighted (not pushed) | `phase: 'scrub-latched'` (12.4.5). |
| Release with a `submenu` slice highlighted (not pushed) | Level 2 opens centred at the release point in the `click` phase. |
| Release with `select-area` highlighted (not pushed) | Select mode on (12.6); menu closes. |
| `|v| ≥ radial.escapePx` (200) with a `command` slice or nothing highlighted | **Drag-through**: the menu closes and the interrupted gesture resumes from the press — mouse right button: `pan`; touch on an image: `move` of the selection (grab invariant, the items jump to under the finger); touch on empty canvas: `pan`. |

Hand (**changed** in M2 — dwell to arm, replaces push and `confirmMs`): a hand cannot "push" reliably and a moving hand must never run a command by accident, so a slice acts only after it was **armed**. A highlighted, enabled slice arms once the uiCursor has stayed within `radial.armMovePx` (12 ⚙) of where it was when the arming (re)started for `radial.armMs` (300 ⚙) of frame time; moving farther restarts the arming; changing the highlight disarms. `radial.armed` reports it; the chip gets `data-armed="true"`. The arming progress is shown **on the chip** (**changed**, polish round): its outline fills clockwise from the top (CSS custom property `--arm`, 0…1, on the highlighted `radial-item`; 0 on the others), so its label stays readable the whole 300 ms; nothing is drawn around the cursor.

| What happens (hand) | Result |
| --- | --- |
| A `command` slice arms | Nothing yet; releasing while it is armed runs it (as for mouse: event, toast + Undo). |
| A `scrub` slice arms | Scrubbing starts on that frame (`phase: 'scrubbing'`, `gestureMode: 'scrub'`, `Δx` measured from that frame's uiCursor), 12.4.5. |
| A `submenu` slice arms | Level 2 opens with `origin` = the current uiCursor, still marking (arm again there). |
| `select-area` arms | Hand marquee from the radial origin (`gestureMode: 'marquee'`, additive), 12.6. |
| Release in the dead zone (`|v| < deadZonePx`) | The menu stays open in the `click` phase (its chips are hand / mouse / keyboard buttons). |
| Release outside the dead zone with nothing armed (moving, or on a disabled slice) | **No command.** The menu closes and the interrupted gesture completes as if the menu had never opened: the `move` of the targets is applied from its original grab to the release hold point and committed (one undo step "Move"; no regrab window), a `pan` ends at the release point (no glide), a select-mode marquee selects. |
| `|v| ≥ radial.escapePx` (200) before anything is armed | **Drag-through**: the menu closes and the interrupted `move` / `pan` / marquee resumes live from its original grab (grab invariant: the items jump to under the hand) and ends normally on release. Never a tap. |

Both: `Esc` closes in any phase (a running scrub is cancelled, values restored, no history). Hand dropped (pinch grace `pinchLostGraceMs` expired, frame time): marking closes, nothing runs; scrubbing commits (like any drag, §5.9). Pointer cancel: marking closes; scrubbing commits.

`click` phase (keyboard-opened, released in the dead zone, submenu released): slices are real buttons (`radial-item`); a mouse click or a hand click (12.2) runs them (scrub → `scrub-latched`, submenu → level 2 at the same centre, `select-area` → select mode); hovering highlights; arrows / `1`–`8` / `Enter` / `Space` work (12.4.6); a press outside the menu (mouse, touch or hand), `Esc`, or `R` closes it — the outside press is consumed (does not reach the board). `Backspace` at level 2 returns to level 1. In the click phase `radial-menu` covers the viewport (its backdrop consumes the outside press), so for hands the whole viewport is chrome (`cursorState` `chrome` / `target`).

#### 12.4.4 Slices

Item context, level 1 (index: id — kind):

| 0 ↑ | 1 ↗ | 2 → | 3 ↘ | 4 ↓ | 5 ↙ | 6 ← | 7 ↖ |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `more` — submenu | `rotate` — scrub | `front` — command | `scale` — scrub | `delete` — command | `duplicate` — command | `back` — command | `opacity` — scrub |

Item `more` (level 2): `0 zoom-selection`, `1 flip-h`, `2 flip-v`, `3 grayscale`, `4 crop`, `5 lock`, `6 select-more` (runs action `select-mode` with the targets selected — select mode on, 12.6), `7 arrange`. Every other item slice runs the action with the same id in `listActions()` on `targets` (the selection is set to `targets` first). **Enabled** (evaluated against `targets`; *unlocked* = targets that exist and are not locked): `rotate`, `scale`, `opacity`, `delete`, `flip-h`, `flip-v`, `grayscale` — ≥ 1 unlocked; `crop` — exactly one target and it is unlocked; `arrange` — ≥ 2 unlocked; `front` / `back` — the stacking order would change (not already the top / bottom `n` items; z-order is not a move, so locked targets count); `duplicate`, `zoom-selection` — ≥ 1 target; `lock`, `select-more`, `more` — always.

Canvas context, level 1:

| 0 ↑ | 1 ↗ | 2 → | 3 ↘ | 4 ↓ | 5 ↙ | 6 ← | 7 ↖ |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `fit` | `zoom` — scrub | `redo` | `select-area` — drag | `add` — submenu | `arrange-all` | `undo` | `more` — submenu |

Canvas slice `arrange-all` runs the new action `arrange-all` (Layout, "Arrange whole board": Arrange on every unlocked item, like `ctx-arrange-all`); `zoom` is a scrub; `select-area` is a `drag` slice (12.6) whose click / release runs action `select-mode` (on).

Canvas `add` (level 2, N = 4): `0 samples`, `1 paste`, `2 add-files`, `3 add-url`. `add-files` opens the file picker only when the menu was opened by a real mouse/touch/keyboard event (browsers require user activation); opened by hand it shows the toast "Choosing files needs a click or a key press — or drop files on the board." `paste` reads the clipboard (works by hand where the browser grants clipboard read without a fresh user gesture; otherwise a toast explains).
Canvas `more` (level 2): `0 snap` (toggle), `1 select-all`, `2 next-board`, `3 settings`, `4 quick-tutorial`, `5 pause`, `6 prev-board`, `7 reset-view`. `next-board` / `prev-board` switch through the `listBoards()` order read at the moment of switching (newest first), wrapping; disabled with one board.

`undo` / `redo` are disabled when the history has nothing to undo / redo, `arrange-all` with fewer than 2 unlocked items, `next-board` / `prev-board` with one board; every other canvas slice is always enabled. Chip labels are short (`front` "To front", `lock` "Lock" / "Unlock", `snap` "Snap on" / "Snap off", `pause` "Pause" / "Resume", …); `listRadial()` (12.11) returns these lists with `label`, `kind` and `enabled` evaluated now and `angle = i · 2π/N`. New action ids (also in `listActions()`, group shown): `radial` (Edit, keys `['R']`), `select-mode` (Edit), `next-board`, `prev-board` (Board), `arrange-all` (Layout).

#### 12.4.5 Scrub slices

| id | value | input while scrubbing (hand / mouse / touch) | keys (latched) | commit |
| --- | --- | --- | --- | --- |
| `opacity` | targets' opacity, 0.05–1 (all unlocked targets set to the same value; `start` = the first unlocked target's opacity) | horizontal: `v₀ + Δx · 0.004` (250 px = full range) | ←/→ ∓0.05 (⇧ 0.01) | one undo step "Opacity" |
| `scale` | factor about the targets' AABB centre, clamped so item scales stay in [0.005, 400] | horizontal: `exp(Δx · 0.004)` | ←/→ ÷/× 1.1 (⇧ 1.01) | one undo step "Scale" |
| `rotate` | Δ angle about the targets' AABB centre | hand: `radial.rotateInput` — `'twist'` (default ⚙): Δ = hand roll − roll at scrub start (`hands[i].twist`, unwrapped); `'dial'`: angle of the uiCursor around the menu `centre` − its angle at scrub start. Mouse/touch: dial. Detents on Δ: Δ snaps to the nearest multiple of 15° when within ±3° of it (28° → 30°, 20° stays 20°); key steps are exact (no detents). | ←/→ ∓15° (⇧ 1°) | one undo step "Rotate" |
| `zoom` | camera zoom about the menu `centre` (world point under it fixed), clamped [0.02, 32] | horizontal: `z₀ · exp(Δx · 0.005)` | ←/→ ÷/× 1.25 | camera only (no history) |

`Δx` = drag-position x − its x on the frame/event the scrub started (hand: the arming frame's uiCursor; mouse/touch: the push event's pointer; latched: the press of the latched drag). `radial.scrub.value` = current opacity (0–1) / scale factor (relative, 1 = start) / rotation Δ (radians) / zoom; `start` = the value when the scrub (or the latched phase) started. `radial-scrub` (`data-kind` = scrub id) shows the readout; `radial-scrub-value` holds the whole text — "Opacity 65 %", "Scale 120 %", "Rotate +30°", "Zoom 150 %" (integers) — updated without React renders. While scrubbing `radial-menu` stays (empty, `data-phase="scrubbing"`) and `radial-scrub` is a separate element at the menu centre.
- `scrubbing` (held): release commits (one step), `Esc` cancels.
- `scrub-latched` (released on the slice, clicked, or `Enter` on it): `radial-scrub` stays with `radial-scrub-done` (commits) and `radial-scrub-cancel` (restores) buttons and "drag to adjust"; the chips are hidden. The next canvas pinch (hand) / left button or touch press (pointer) scrubs **from the current value** (cumulative with any key steps) with `Δx` from its own press point; its release commits and closes. A tap without drag (hand travel ≤ `tap.maxMovePx`; pointer < 3 px) closes without change; `Esc` or `radial-scrub-cancel` closes and restores; arrows adjust and `Enter` / `Space` commit. `radial.scrub.input` on entering the latched phase (any of the three paths) is the input the next drag will use — `'horizontal'` for opacity / scale / zoom; for rotate, a menu opened by hand → `radial.rotateInput`, else `'dial'` (the input follows the menu's `source`, not the hand or pointer that later drags); a key step makes it `'keys'`; a latched drag sets it again by the same rule (SPEC_GAPS 75). Time-out: closes (committing any key-step change) on the first **hand frame** whose time is ≥ 6000 ms after the latched phase began or after the last scrub input, measured in hand frame time — deterministic under `pushFrame`; without hand frames it stays open. When the latch happened with no hand frame since (keyboard / mouse latch), the baseline is the **first hand frame after the latch** (or after the last key step) — it closes on the first hand frame ≥ 6000 ms after that one (SPEC_GAPS 76).

#### 12.4.6 Keyboard inside the menu

Keys go to the menu while it is open (wherever focus is). With nothing highlighted, an arrow highlights the slice nearest to its direction (↑ 0°, → 90°, ↓ 180°, ← 270°: ↑ = slice 0, → = slice `N/4`); once something is highlighted, `ArrowRight` / `ArrowDown` step clockwise to the next slice and `ArrowLeft` / `ArrowUp` counter-clockwise. `1`–`8` highlight slice `index = key − 1`; `Enter` / `Space` run it (scrub → `scrub-latched`, submenu → level 2); `Esc` or `R` closes; `Backspace` returns to level 1 (at level 1 it closes). A key pressed during the hand/mouse marking phase switches the menu to the `click` phase first. The menu takes focus when it enters the `click` phase (role `menu`, slices `menuitem`) and returns it on close like every overlay (§10.7). Board hotkeys (including ⌘-shortcuts other than ⌘K) are inactive while it is open.

#### 12.4.7 Presentation

Centred chips on a ring (chip radius 78 px, centre disc 36 px, visual radius 132 px incl. labels). Opens with a 120 ms scale/fade; with `prefers-reduced-motion: reduce` it appears instantly (no running animation in the subtree) and highlight uses no scale (outline/fill/weight only). Armed chip: filled accent. Outside the `click` phase the menu is `inert` (not focusable, not a hand-UI surface). The ring's backdrop (radius 116 px) and every chip are near-opaque (≈ 90 % / 97 %) and blur what is behind them, so image content never shows through; a disabled chip dims its label and icon, not its background (polish round). The hand cursor stays drawn above it (`hand-layer`) as a 4 px dot, with a rubber-band line from the centre disc's edge toward the cursor in the marking phase; while the cursor is on the highlighted chip it is drawn just outside that chip, on the ray from the menu centre (12.8).

#### 12.4.8 Tuning

```ts
radial: {
  enabled: boolean;      // true   `setting-radial`
  mouse: boolean;        // true   right-button / long-press hold opens it
  holdMs: number;        // 500 ⚙ (clamped 250–1500)  `setting-radial-hold-ms`
  holdMovePx: number;    // 10 ⚙  (4–32)
  ringDelayMs: number;   // 150   (0–holdMs)        hand: the hold ring appears after this
  deadZonePx: number;    // 28    (12–80)           all inputs: no highlight inside it
  pushPx: number;        // 96    (deadZonePx + 24 … 240)  mouse / touch only: dragging this far on a scrub / submenu / drag slice engages it (the hand arms by dwell instead)
  escapePx: number;      // 200   (pushPx + 40 … 480)       all inputs: marking this far from the origin closes the menu (hand: on any slice; mouse / touch: on a command slice or nothing highlighted) and the original drag resumes
  armMs: number;         // 300 ⚙ (0–1500) hand: dwell on a highlighted slice before it arms (replaces confirmMs)
  armMovePx: number;     // 12 ⚙  (2–48)   hand: stillness radius while arming
  rotateInput: 'twist' | 'dial'; // 'twist'  `setting-rotate-input`
}
```

### 12.5 Kinetic pan (D) (**changed**: §5.6 glide length for hand pans)

- Applies to hand `pan` (index pinch) and fist grab-pan. Release velocity = least-squares slope of the drag cursor (unclamped `cursor`) over the closed frames in the last 100 ms up to the latch's hold frame (fist: up to the last fist frame; the frame of the release itself and pending frames are excluded); needs ≥ 3 samples spanning ≥ 30 ms, else 0; 0 if the cursor moved < 2 px in total over the last 80 ms (the hand had stopped). Capped at 6000 px/s.
- Glide starts if speed ≥ `kinetic.minSpeed` (300 px/s ⚙); velocity decays as `exp(−dt / kinetic.decayMs)` (325 ms ⚙) per motion-clock ms (dt per tick capped at 50 ms), stopping below 20 px/s (a 3000 px/s release glides ≈ 1.6 s and ≈ 968 px = v₀·τ minus the tail below 20 px/s). `getState().motion` = `{ kind: 'inertia', vx, vy }` meanwhile (camera direction, px/s: a hand pan to the right moves the camera left, `vx < 0`).
- **Stops instantly** (on that frame / event): any index or middle pinch engage by any hand (canvas or chrome), a fist grab-pan start, any pointer down or wheel on the canvas, `setCamera`, a fit/zoom action.
- Off with `kinetic.enabled = false` (`setting-kinetic`: **no hand glide at all** — not the pre-§12 90 ms glide) or `prefers-reduced-motion: reduce` (then `motion.kind` stays `none`). Mouse / touch pan glide is unchanged (§8, τ = 90 ms).
- `setMotionClock('manual')` + `advanceMotion(ms)` (12.11) make glides, fly-to animations (fit, zoom to selection, double pinch, `zoomTo`) and the mouse glide deterministic: in manual mode the render loop no longer advances camera motion and new motions are timed on the manual clock. The clock mode is page state (a reload is `'real'` again).

```ts
kinetic: { enabled: boolean /* true */; decayMs: number /* 325, clamped 100–1200 */; minSpeed: number /* 300 px/s, 50–2000 */ }
```

### 12.6 Multi-select by hand (F)

- **Hand marquee**: canvas radial → arm (hand) or push (mouse/touch) `select-area` (↘), or a pinch-drag on empty space in select mode: a marquee rubber-bands from the radial `origin` (select mode: the engage point) to the uiCursor (`gestureMode: 'marquee'`, `drag.kind: 'marquee'`, drawn like the mouse marquee, dashed); release selects items **fully enclosed** (as §8), **added** to the selection at its start (hands have no Shift); to replace, quick-pinch empty space first. Edge auto-pan applies (12.7.3).
- **Select mode** (`getState().selectMode`): entered by clicking / releasing on `select-area` (not pushed / armed), item radial `more › select-more`, or action `select-mode` (toggles). Chip `select-mode` 72 px from the top, centred ("Selecting — pinch images to add or remove; pinch empty space to finish", the selection count) with `select-mode-done`. While on: a pinch on an item that does not move past `tap.maxMovePx` (quick or slow) **toggles** it; such a pinch on empty space **ends** the mode (selection kept); pinch-drag on empty space draws an additive marquee; pinch-drag on a selected item moves the selection; pinch-drag on an unselected item adds it and moves the whole selection; the radial still opens (on an item: `targets` = the selection including it). Ends also with `Esc` (keeps the selection; a second `Esc` deselects), `select-mode-done`, the action again, or on the first **hand frame** ≥ 20 000 ms (hand frame time) after the mode began or after the last frame with an index or middle pinch engaged — deterministic under `pushFrame`; without hand frames it does not time out.
- **Deselect by hand**: a quick pinch on empty space clears the selection (unchanged) outside select mode; in select mode a quick pinch on a selected image removes it, and the first quick pinch on empty space only ends the mode (a second one clears).
- Mouse unchanged (Shift/⌘ marquee and click).

### 12.7 Double pinch, still press, edge auto-pan (G, K, E)

#### 12.7.1 Double pinch (G)

Two taps (§5.4) by the same hand with the second's **engage frame** ≤ `doublePinch.maxGapMs` (350) after the first's **release** (the frame that confirms it, `up`), and aim points ≤ `doublePinch.maxDistPx` (32) apart → on the second tap's release: if the first tap's aim hit an item (still on the board) → that item is selected (`select([item])`) and `zoom-selection` runs; on empty canvas → `fit`. The first tap acts immediately as before (select / clear) — no added latency. Gesture event `{ type: 'double', itemId }` right after the second `tap` event. A third tap starts a new pair. Any non-tap gesture in between cancels the pair. In select mode the taps still toggle, then the double selects the item alone and zooms. Off with `doublePinch.enabled = false` (`setting-double-pinch`).
**changed**: mouse double-click on **empty canvas** fits all (on an item: unchanged, zoom to it).

```ts
doublePinch: { enabled: boolean /* true */; maxGapMs: number /* 350, 150–800 */; maxDistPx: number /* 32, 8–96 */ }
```

#### 12.7.2 Still press (**changed**, §5.4/§5.5 refinement)

A one-hand pinch on the canvas whose travel never exceeded `tap.maxMovePx` and that is not a tap (it lasted longer than `tap.maxMs`) and did not open the radial is a **still press**: on release its micro-motion is restored (items / camera) and **no history** is recorded; the selection is as the press left it — a press on an unselected item selected it (only it), a press on an item of a multi-selection leaves the selection unchanged; in select mode a still press toggles like a tap (12.6). No `tap` event. (Previously a slow, still pinch on an image could commit a "Move" of a few px.)

#### 12.7.3 Edge auto-pan (E)

During a drag that moves content with the cursor — hand `move`, `marquee`, `crop` (M3); pointer `move`, `marquee`, corner resize — when the drag cursor (hand: uiCursor; pointer: pointer) is within `Z` of a viewport edge, the camera pans toward that edge: per axis `speed = autoPan.maxSpeed · ((Z − d) / Z)²`, `d` = distance to that edge with the last pixel as the edge (`x`, `w − 1 − x`, `y`, `h − 1 − y`: a uiCursor clamped to `w − 1` has `d = 0`), `Z = autoPan.edgePx` (64 ⚙) for hands, `autoPan.pointerEdgePx` (32) for pointers. Rotate handle drags, pans and two-hand gestures never auto-pan.
- Armed per edge only after the drag's travel (max distance from its start) ≥ 24 px and once the cursor has been inside that edge's zone for `autoPan.delayMs` (120) of frame time (pointer: wall time); a drag that starts inside a zone does not pan toward that edge until it has left the zone or its **net** displacement toward that edge reaches 24 px (12 px ⇒ not armed, 30 px ⇒ armed).
- Hands: applied once per hand frame with `dt` = frame-time gap since the previous hand frame of the drag (capped 50 ms) — deterministic under `pushFrame`: `Δcamera = autoPan · dt / zoom` per frame. Pointer: applied every display frame while the pointer is held (no move events needed).
- The drag is re-applied after each pan step, so the grab invariant (12.3) holds: the grabbed point stays under the cursor while the world scrolls.
- While the hand is lost (grace) or a release is pending, auto-pan stops. A radial hold is cancelled once auto-pan starts. Not inside the drag dock's rect (M3, 12.9.1). `getState().autoPan` = current velocity (screen px/s, camera direction: positive = camera moving right/down, so content scrolls left/up).

```ts
autoPan: { enabled: boolean /* true */; edgePx: number /* 64, 16–160 */; pointerEdgePx: number /* 32, 8–96 */; maxSpeed: number /* 1500 px/s, 200–5000 */; delayMs: number /* 120, 0–1000 */ }
```

### 12.8 Cursor states and hints (H)

Hand cursors are drawn on **`hand-layer`** — a `pointer-events: none`, `aria-hidden` canvas above all chrome and dialogs (**changed**: they were drawn on `board-canvas`, under the chrome). `board-canvas` keeps the image hover outline, marquee, guides and selection. Only `hand-layer` redraws when only cursors move.

| `cursorState` | Drawn |
| --- | --- |
| `idle` | 14 px ring + 2 px dot (as before) |
| `item` | 14 px ring with four short outward ticks (grab affordance); the image gets the hover outline |
| `chrome` | 7 px ring |
| `target` | 4 px dot, drawn just outside the control (12.8 occlusion rule); `hand-target-ring` outlines the control |
| `pressed` | 4 px filled dot, just outside the control; target ring 3 px; control `data-hand-active` |
| `hold` | ring track + filling arc at 22 px (pose hold solid, radial hold dashed track; the radial hold draws a filled accent dot inside) |
| `move` | filled 7 px dot + 11 px ring (as before) |
| `pan` | 11 px ring + four outward chevrons |
| `zoom` | ring + up/down arrows (as before) |
| `two` | as `move`/`pan` + the dashed link between hands (as before) |
| `radial` | 4 px dot + rubber band from the centre disc's edge; on the highlighted chip: the dot just outside the chip, no rubber band (arming shows on the chip, 12.4.3) |
| `scrub` | ring + horizontal double arrow (rotate: curved arrow); readout `radial-scrub` |
| `marquee` | small dashed corner bracket |
| `crop` | 4 px dot + two opposite corner brackets (crop by hand, 12.9.4) |
| `lost` | dashed 14 px ring at 45 % opacity |
| `paused` | dim ring (as before) |

**Legibility and occlusion** (**changed**, polish round):
- Every stroke and dot has a dark outline (`rgba(8,10,14,0.8)`, stroke + 3 px) under it, so cursors read on white, yellow, mid-grey and black images alike.
- **A cursor never covers what it targets.** While the cursor point is inside its target's rect + 7 px, the marker is drawn on that padded border instead: on the nearer of the top / bottom edges (following x) for a wide or square control, the nearer of left / right for a tall one; on a radial chip, just outside it on the ray from the menu centre. Targets: the hand-UI target (`cursorState` `target` / `pressed`, dwell included), the dock target under a `move` drag (12.9.1), the highlighted radial chip in the marking phase. Only the drawing moves — `cursor`, `uiCursor`, hit-testing and dispatch points are unchanged.

Hints (`handUi.hints`; also `hands[i].hint`): a short text in a dark pill (13 px medium, 24 px tall, ≈ 90 % opaque, hairline border) under the cursor — above it near the bottom edge; when the cursor is snapped to a target (above) the pill sits outside that target instead: **beside a chrome control** (`cursorState` `target` / `pressed`; vertically centred on it, 17 px right of it, or left of it when there is no room on the right), so it never overlaps the control's tooltip, which opens above or below it (**changed**, final round); above a dock target or radial chip in the lower half of the viewport, below it in the upper half — while a hold fills (`"Menu"` for the radial hold once the ring shows, the action label for a pose hold — "Grab" for grab-pan), for the first 800 ms of a canvas gesture (`"Move"`, `"Pan"`, `"Zoom"`, `"Scale & rotate"`, `"Select"` for a marquee, `"Crop"`), and `"Select"` on an idle cursor while select mode is on. **Over the drag dock** (`dock.hover` set) a move shows no gesture hint, only the action of an **armed** target: `"Delete"`, `"Duplicate"`, `"To back"` (`null` until armed) (**changed**, polish round). Not shown over chrome (tooltips do that) — **except** (M3, **changed**) the two first-use hints: `"Pinch to press"` while the hand targets a control (`cursorState: 'target'`) until the first hand ui-click ever, and `"Pinch & hold for menu"` on an idle / item cursor once every present hand has been on the board for 2 s of frame time with no gesture (cursor `idle` / `item`, no pinch engaged, not over chrome, menu closed — moving the open hand does not reset it; a gesture, chrome, the menu or losing all hands does), shown for 4 s once per page session (any gesture ends it early) until the radial has been opened by hand once. "Learned" is remembered in `localStorage` (`hands.learned.press`, `hands.learned.menu`; `?fresh=1` does not clear it — a new browser context starts unlearned). A dwell in progress (12.9.2) draws a filling arc on the cursor (18 px; 9 px while the cursor is snapped beside its target). Reduced motion: the confirm flash fades in place (as before), hints appear without fade. The cursor shapes themselves are canvas pixels (no DOM / state hook besides `cursorState`, `radialHold`, `hint`).

### 12.9 More hand abilities (I)

#### 12.9.1 Drag dock

While a canvas move drag (hand or pointer) has travelled ≥ 48 px, the bottom toolbar island turns into **`drag-dock`** (toolbar controls hidden; `dock.visible`) with three 64 px targets: `dock-delete`, `dock-duplicate`, `dock-back`. The drag cursor over a target (hand: magnet 24 px; pointer: inside) highlights it (`data-hover="true"`, `dock.hover`) and arms it after `dock.armMs` (250 ⚙) (`data-armed="true"`, `dock.armed`). Releasing over an **armed** target: `delete` → the dragged items are deleted; `duplicate` → they return to where the drag started and copies are added offset like ⌘D; `back` → they return and are sent to back. One undo step each ("Delete" / "Duplicate" / "Send to back"); undo restores the pre-drag layout. Releasing over an unarmed target is a normal drop. Snapping and auto-pan are off while over the dock. `dock.enabled = false` (`setting-dock`) disables it. Details (M3): the travel is the furthest the drag cursor got from where the move started (coming back keeps the dock); a hand arms only while its pinch is held (frames of a pending release or a lost hand do not count toward `armMs`); a pointer held still over a target still arms (checked per display frame); a drop shows a toast ("Deleted 1 image" / "Duplicated …" / "Sent … to back", `id: 'dock-drop'`, with Undo) and is announced; no regrab window follows a dock drop. The dock is a drop zone, not a control: `aria-hidden`, no hand targeting, no pointer events (the same actions are ⌫, ⌘D, ⇧[).

```ts
dock: { enabled: boolean /* true */; armMs: number /* 250, 0–1000 */ }
```

#### 12.9.2 Dwell to click (accessibility, off by default)

`handUi.dwellMs > 0`: an **open** hand (no pinch) whose uiCursor stays within 12 px on the same chrome target for `dwellMs` clicks it (full sequence of 12.2.5 at the cursor, no drag); `handUi.dwell` reports progress (arc on the cursor). To dwell again the cursor must leave the target or move > 24 px. Never on the canvas, sliders, scroll regions or text fields. Exactly (M3): the target is the hand-UI target of the owner hand (magnet included); no dwell while that hand pinches (index or middle), presses, or is lost; excluded targets are `role="slider"`, any `[data-hand-target]` element (slider roots, the preview grip), `role="textbox"`, `textarea`, contenteditable and `input` other than checkbox / radio; the sequence is `pointerdown`, `mousedown` (+ focus, unless prevented), `pointerup`, `mouseup`, `click` (`detail: 1`) and a `ui-click` gesture event. `handUi.dwell` is `null` whenever no dwell runs (off, no target, excluded target, pinching, refractory).

#### 12.9.3 Hands-free add

Canvas radial → `add` (12.4.4): samples, paste, URL dialog by hand; files with a real click/key (browser rule).

#### 12.9.4 Crop by hand

(M3.) In crop mode (§10.6; enter by radial `more › crop`, `⇧C`, `btn-crop`): a hand pinch within 24 px (magnet) of a crop handle drags that handle; a pinch inside the item slides the crop window; each drag is one undo step "Crop" (`gestureMode: 'crop'`). A pinch outside the item ends crop mode (like a mouse click outside) and starts nothing else. The handles' viewport positions are `getState().cropHandles` (live since M2). Details (M3): the nearest handle within the magnet wins (pointer: within 10 px, as before); the pinch's engage point picks it; only the dominant hand (§12.12) crops; edge auto-pan applies (12.7.3); a lost hand commits the drag. **Changed** (pointer too): crop drags move in whole source pixels, so a crop rect from a drag is integral.

#### 12.9.5 Not shipped (justification in DECISIONS)

Open-palm swipe to switch boards (indistinguishable from fast cursor motion), throw-to-dismiss (fast drags would throw), two-hand "frame" region zoom (needs thumbs/indices in exact relative poses; unreliable at webcam resolution). Boards are switched with the canvas radial `more › next-board / prev-board`.

### 12.10 Gesture conflicts

| Gesture | Trigger | Disambiguated from neighbours by | False-trigger guard |
| --- | --- | --- | --- |
| Hover | open hand present | nothing engaged | — |
| Chrome press / click | index pinch engages with the UI hand over chrome | position at the aim point (chrome vs canvas, cached rects + one `elementFromPoint`); capture until release | aim point + steady pinch (no closing-jump mis-target); magnet hysteresis; click slop 24 px; backdrop pinches swallowed |
| Chrome slider drag / scroll | chrome press + motion | captured element (slider) vs scroll container + 12 px slop | click cancelled once scrolling; no glide |
| Tap (select / clear) | pinch < 300 ms, travel ≤ 16 px | duration vs still press / radial hold; travel vs move/pan | aim-point hit-test; first 100 ms of a new track cannot pinch |
| Double pinch | 2nd tap engages ≤ 350 ms after 1st release, ≤ 32 px | both must be taps; distance | acts on the 2nd release; 1st tap already did its normal job |
| Still press | pinch > 300 ms, travel ≤ 16 px, no radial | not a tap, not a drag | restores, no history |
| Move / pan | pinch on item / empty, travel > 16 px | aim-point hit-test | drag starts at the engage cursor (no jump); world-space grab |
| Radial hold | pinch still ≤ 10 px for 500 ms on canvas | any motion > 10 px cancels it for that pinch; a second hand's pinch or edge auto-pan cancels it; never on a resumed drag | ring only from 150 ms; hand: a slice must dwell 300 ms (≤ 12 px) to arm, so a moving release never runs a command (it completes the interrupted drag instead); drag-through at 200 px; toast + Undo |
| Radial scrub | hand: arm a scrub slice; mouse/touch: push ≥ 96 px | arming dwell / push distance vs release | Esc cancels; one undo step |
| Hand marquee | arm / push `select-area`, or drag on empty space in select mode | only reachable through the radial / select mode | additive only (never loses a selection) |
| One-hand zoom | thumb + middle pinch | middle latch is blocked while index is engaged (index wins, §11.1) | swallowed over chrome |
| Two-hand canvas / items | second index pinch while the first drags | items only if a pinch started on an item (**changed**: a selection alone no longer suffices) | second track ≥ 200 ms old and its pinch held ≥ 60 ms before joining (phantom / relaxed-hand pinches never join); joining is retroactive to the second pinch's engage frame, so no geometry is lost |
| Fist grab-pan | fist held 250 ms | pose (fails pinch reach gate) | not over chrome; not with a modal |
| Victory / thumbs-up / rock | pose held still 600 ms (48 px) | pose shape | hold-to-confirm; not while pinching |
| Kinetic pan | pan release ≥ 300 px/s | least-squares velocity from closed frames only; 0 when the hand stopped | any pinch / pointer down stops it |
| Edge auto-pan | drag cursor in the 64 px edge zone | only during drags | armed after 24 px travel + 120 ms in zone; not over the dock |
| Drag dock | release over an armed dock target | only during move drags ≥ 48 px | arms after 250 ms over the target; undoable |
| Twist rotate | hand roll while the `rotate` scrub runs | only inside the radial scrub | 15° detents; Esc cancels |
| Dwell click | open hand still on a chrome target | off by default; chrome only | 12 px stillness; refractory until the cursor leaves |

### 12.11 Test API additions

```ts
getChromeTargets(): Array<{ testid: string | null; role: string; name: string; layer: 'base' | 'popper' | 'modal'; rect: Rect }>;
listRadial(context: 'item' | 'canvas', parent?: string): RadialSlice[];     // slices with `label` / `enabled` evaluated now; item targets = the current selection; angle = i·2π/N
openRadial(opts?: { x?: number; y?: number; context?: 'item' | 'canvas' }): void; // = `R` at (x, y) (click phase, source 'keyboard'); no-op while a pointer drag or hand gesture runs
setMotionClock(mode: 'real' | 'manual'): void;   // manual: camera glides / fly-to only advance through advanceMotion (page state, reset by a reload)
advanceMotion(ms: number): void;                 // advances camera motion by ms in 16 ms steps (manual clock), synchronously; throws in 'real' mode
```

`setTuning` accepts the new groups `handUi`, `regrab`, `radial`, `kinetic`, `autoPan`, `doublePinch`, `twoHand`, `pinchLostGraceMs`, `pinch.minTrackMs` (and `dock` from M3) with the clamps given; `rotateInput` accepts only `'twist' | 'dial'`. `getTuning()` returns all of them.

### 12.12 Pipeline changes (K) — **changed**

1. **New tracks cannot pinch for `pinch.minTrackMs` (100 ⚙)**: an index/middle pinch closed during a track's first 100 ms of frame time engages on the first frame at or after that age (start position = that frame's cursor). Blocks "arrived pinched" grabs and 1–3-frame phantom detections. Tests that pinch on a hand's first frame see the gesture start ≥ 100 ms later.
2. **Pinch grace**: a hand whose index or middle pinch is engaged (any gesture, or a chrome press) is kept for `pinchLostGraceMs` (400 ⚙, clamped `lostGraceMs`–1500) when it disappears (blur in fast drags); a drag stays frozen at its hold position and continues if the hand reappears still pinched. Hovering hands keep `lostGraceMs` (150). §5.9 / §10.7 camera-off still clear at once. Settings › Tracking `setting-pinch-grace` (150–800 ms, step 50).
3. **Two-hand join** (`twoHand.joinMs` 60, `twoHand.minTrackMs` 200, both ⚙; tuning only): the second pinch must have been held **closed** (a pending release does not count) for `joinMs` since it engaged — i.e. its latest closed frame is ≥ `joinMs` after its engage frame — and its track must be ≥ `minTrackMs` old. `gestureMode` stays `move`/`pan` until then, then becomes `twoHand*` with the transform computed as if it had started on the second pinch's engage frame (both cursors of that frame; the primary's move/pan is rolled back to that frame, which is exact because both are absolute). §5.7 values at the end of a gesture are unchanged; the mode on the engage frame is. A second pinch released before confirmation never affects the first. A hand that was already pinching when the primary started joins from the current positions through the same debounce.
4. **Two-hand target** (§5.7 **changed**): `twoHandItems` only if the primary gesture is `move`, or the second pinch's aim hit an unlocked item; otherwise `twoHandCanvas` even with a selection.
5. **Late single start**: when a non-dominant pinch starts a gesture for an already-pinching dominant hand (§10.3), the drag origin is the dominant hand's *current* cursor (it was its old engage point: the board jumped).
6. Still press (12.7.2); uiCursor clamp for single-hand drags (12.0) — dragging an image to the viewport edge keeps it under the cursor and auto-pans.

```ts
twoHand: { joinMs: number /* 60, 0–300 */; minTrackMs: number /* 200, 0–1000 */ }
pinchLostGraceMs: number;  // 400
pinch: { /* §11.1 */ minTrackMs: number /* 100, 0–500 */ }
```

### 12.13 Settings, help, tour, palette

- **Settings › Gestures** adds (in order, after the four pose rows, `setting-hold-ms` and `setting-grab-hold-ms`): `setting-regrab` (switch "Keep dragging after a brief release"), `setting-regrab-ms` (slider 100–600 ms, step 25), `setting-radial` (switch "Radial menu"), `setting-radial-hold-ms` (slider 250–1200 ms, step 50, "Menu hold"), `setting-rotate-input` (select "Twist your hand" / "Circle around the menu", label "Rotate with"), `setting-double-pinch` (switch "Double pinch"), `setting-kinetic` (switch "Glide after panning"), `setting-autopan` (switch "Scroll at the edges while dragging"), then (M3) `setting-dock` (switch "Drop on the toolbar to delete or duplicate").
- **Settings › Tracking** adds, after "Dominant hand": `setting-hand-ui` (switch "Use buttons with your hand"), `setting-magnet` (slider 0–48 px, step 2, "Button magnet"), `setting-click-slop` (slider 4–64 px, step 2, "Click tolerance"), `setting-steady-pinch` (switch "Steady pinch"), (M3) `setting-dwell` (select "Off" / "600 ms" / "900 ms" / "1200 ms" / "1800 ms", "Dwell to click"), `setting-hints` (switch "Cursor hints"), and after "Active area": `setting-pinch-grace` (slider 150–800 ms, step 50, "Keep a pinch through tracking gaps"). Slider / switch ARIA as in §11.6. "Reset gestures & tracking" resets all of these (still not `snap`).
- **Settings › Gestures** also adds (M3), after `setting-dock`, a quiet "Fine-tuning" group: `setting-hold-move` ("Menu hold steadiness", `radial.holdMovePx` 4–32 px, step 2), `setting-radial-arm-ms` ("Menu choice rest", `radial.armMs` 0–1000 ms, step 50), `setting-regrab-radius` ("Re-pinch distance", `regrab.radiusPx` 16–160 px, step 8), `setting-double-pinch-gap` ("Double pinch speed", `doublePinch.maxGapMs` 150–800 ms, step 25), `setting-kinetic-decay` ("Glide length", `kinetic.decayMs` 100–1200 ms, step 25), `setting-autopan-edge` ("Edge scroll zone", `autoPan.edgePx` 16–160 px, step 8), `setting-dock-arm-ms` ("Drop target delay", `dock.armMs` 0–1000 ms, step 50). **Settings › Tracking** ends (before the reset button) with "Fine-tuning": `setting-new-hand-delay` ("New hand delay", `pinch.minTrackMs` 0–500 ms, step 25), `setting-join-delay` ("Second hand delay", `twoHand.joinMs` 0–300 ms, step 10), `setting-scroll-slop` ("Scroll start distance", `handUi.scrollSlopPx` 4–48 px, step 2). All reset with "Reset gestures & tracking".
- **Help › Tutorial** (**changed**: 9 cards): `add-images`, `camera`, `cursor`, `pinch`, **`buttons`** ("Use the buttons": point at any button, pinch to press; overshoot the screen edge to reach the bars), **`radial`** ("Hold for the menu": pinch and hold still until the ring fills, move toward an option, let go), `two-hands`, `poses`, `snapping`. The help description reads "Nine steps …". Every illustration's un-animated state is a still frame that tells the step's story (reduced motion shows it).
- **Help › Gestures & shortcuts**: the Hand group adds "Pinch a button — press it", "Pinch-drag a slider or list — drag / scroll it", "Pinch and hold still — radial menu", "Double pinch — zoom to image / fit all", "Drag to the screen edge — scroll the board", "Drop on the toolbar — delete, duplicate, send back"; Keyboard adds `R` radial menu; Mouse adds "Hold right button — radial menu", "Double-click empty space — fit all" (in a "Mouse & touch" group, with "Long-press (touch) — radial menu").
- **Coach** (**changed** step list): `show`, `hover`, `move`, `pan`, `tap`, **`ui`** ("Press a button: point at Fit in the toolbar and pinch" — completes on any `ui-click`), **`radial`** ("Pinch and hold still on empty space, move toward Fit, let go" — completes on any radial command), `zoom1`, `zoom2`, `pose`, then `finished`.
- **First camera-on toast** (`tour-offer`, **changed** text): "Hand control is on. Pinch any button to press it; pinch and hold on the board for the menu. Want a one-minute tour?" (still starts with "Hand control is on").
- **Palette**: `cmd-radial`, `cmd-select-mode`, `cmd-next-board`, `cmd-prev-board`, `cmd-arrange-all`.

### 12.14 New testids (summary)

| testid | Notes |
| --- | --- |
| `hand-layer` | Cursor canvas above all chrome (`aria-hidden`, no pointer events). |
| `hand-target-ring` | Present while a hand targets a control; `data-target-testid`. Targeted control: `data-hand-hover="true"`; pressed: `data-hand-active="true"`. |
| `radial-menu` | `data-context`, `data-level`, `data-phase`, `data-source`, `data-state="open"`, role `menu`; `inert` outside the `click` phase. Children `radial-item` (`data-slice`, `data-index`, `data-kind`, `data-highlighted="true|false"`, `data-armed="true"` while armed, `aria-disabled="true"` when disabled, role `menuitem`; hidden while a scrub runs or is latched), `radial-centre` (the highlighted slice's label, else "Image" / "Board" / "Add" / "More"). |
| `radial-scrub`, `radial-scrub-value`, `radial-scrub-done`, `radial-scrub-cancel` | Scrub readout / latched controls (`data-kind` = scrub id). |
| `select-mode`, `select-mode-done` | Select-mode chip. |
| `drag-dock`, `dock-delete`, `dock-duplicate`, `dock-back` | Dock (`data-hover`, `data-armed`). |
| `setting-hand-ui`, `setting-magnet`, `setting-click-slop`, `setting-steady-pinch`, `setting-dwell`, `setting-hints`, `setting-pinch-grace`, `setting-regrab`, `setting-regrab-ms`, `setting-radial`, `setting-radial-hold-ms`, `setting-rotate-input`, `setting-double-pinch`, `setting-kinetic`, `setting-autopan`, `setting-dock`, `setting-hold-move`, `setting-radial-arm-ms`, `setting-regrab-radius`, `setting-double-pinch-gap`, `setting-kinetic-decay`, `setting-autopan-edge`, `setting-dock-arm-ms`, `setting-new-hand-delay`, `setting-join-delay`, `setting-scroll-slop` | Settings (12.13). |
| `cmd-radial`, `cmd-select-mode`, `cmd-next-board`, `cmd-prev-board`, `cmd-arrange-all` | Palette rows. |

### 12.15 Clarifications (answers to `e2e/SPEC_GAPS.md`, keyed by item number)

Where the answer changed a sentence above, the sentence was fixed too. "OK" = the assumption in SPEC_GAPS is right.

1. All synchronous inside the push: hand-UI pointer/mouse events, `getState()` (incl. `handUi`), `data-hand-hover` / `data-hand-active`, and `hand-target-ring` (presence, rect, class, `data-target-testid`) — written directly by the hand UI. Only React chrome lags (≤ 1 task). §12.0 fixed. The stricter assumption (attribute / ring may lag) is still safe.
2. `name` = `aria-label`, else the text of the `aria-labelledby` element, else `textContent` (whitespace collapsed, trimmed, ≤ 80 chars); `role` = the `role` attribute, else implicit (`button`, `link`, `checkbox` / `textbox` for inputs, `textbox`, `combobox` for `select`, `option` for `[cmdk-item]`). `btn-fit` → `{ role: 'button', name: 'Fit all' }`. OK.
3. OK: `hold` once `t − engageT ≥ ringDelayMs` (150), `move` / `pan` / `marquee` before it; a running canvas gesture (move, pan, zoom, two, radial, scrub, marquee) always wins over `chrome` / `target` (only `pressed` — a chrome press — and `lost` / `paused` win over it).
4. `drag` is `null` for `twoHandCanvas` (also for pan, zoom, radial, scrub); 12.1 / 12.3 fixed.
5. OK: `handUi.*` flags (incl. `modal`) update on hand frames only; `getChromeTargets()` rebuilds a dirty cache before returning. Push one frame after a DOM change before reading `handUi`.
6. OK.
7. The layer of the top-most element under the uiCursor (`elementFromPoint`): `modal` inside the open modal (or a popper opened from it), `popper` inside a menu / listbox / popper, else `base`; nothing hit → `base`. OK.
8. OK, and it is a user-facing rule: within `magnetPx` (24 px) of any control the hand is over the chrome — a pinch there presses the nearest control (or, on no control, is swallowed by the surface), never the canvas.
9. OK.
10. Yes: on the frame the target changes, out/leave → over/enter, then one `pointermove` if the uiCursor moved ≥ 1 px since the last dispatched move (12.2.3 fixed).
11. "None" means no history frame inside the 120 ms window (a track's very first frames, or the first frame after a gap). With `minTrackMs` 100 a ≥ 130 ms-old 30 fps track always has one. OK.
12. OK: `cursor` = filtered (if smoothing is on) + `j`; `rawCursor` is never offset. Smoothing off is the right way to test geometry.
13. OK (per frame: a 34 px frame leaves 15 % of `j`).
14. "Over chrome" is evaluated on the engage frame at that frame's uiCursor (which, with `j`, equals the aim point); the press target is the control hovered at the aim frame (the earlier target if it changed after the aim frame). OK.
15. OK: with no control, `P` = the element under the cursor (the surface body); the scrollable ancestor is searched from it. `sign` = sign of `(y − y₀)` once past the slop; a −160 px drag ⇒ `scrollTop₀ + 148`. Cursor = uiCursor (with `j`; 0 for in-place synthetic pinches).
16. Exact rule (12.2.5 (5) fixed): click if travel ≤ `clickSlopPx`, **or** the release point is over chrome and within 1.5 × `magnetPx` (36 px) of `P`'s rect. Neighbours do not compete. The listed test cases hold.
17. `pinchLostGraceMs` (the hand is pinching), frame time (12.2.5 (6) fixed).
18. Modal = every open Radix dialog (settings, help sheet, command palette, consent, URL, rename / delete board) or alertdialog (12.2.2 fixed). Pose actions behind a modal are intended.
19. M3. When implemented: `setTuning({ handUi: { dwellMs: 100 } })` ⇒ 500, 99999 ⇒ 2500, 0 ⇒ off. OK.
20. Yes, `x₀` and `grabCursorWorld` are re-based at every mode switch (to the unsnapped transform at the switch). The checker's (a) and (b) are exactly right.
21. Same quantity (12.3 (5) and 12.1 aligned); `unsnapped.scale` is the factor relative to the start.
22. Two-hand items: `unsnapped.dx/dy = cursorWorld − grabCursorWorld` (the pivot's displacement), `scale` / `rotation` = the similarity (12.3 fixed).
23. The confirming frame (`up`, first `hover` frame) — as assumed (12.3.1 fixed).
24. OK; `v` is now the least-squares release speed (12.5) and must be ≥ `regrab.minSpeed` (30 px/s) for the window to open at all (**contract change**, 12.3.1). A test that drags at 45 px/frame and releases mid-motion opens the window; one that stops ≥ 80 ms before releasing does not.
25. `windowMs = 0` disables regrab; `regrab` (incl. new `minSpeed`) is accepted by `setTuning` (12.11 fixed).
26. OK.
27. A locked image under the aim does not count: the drag resumes (12.3.1 fixed).
28. From the engage frame: `radialHold === 0` on it.
29. Right — not reachable; the middle-pinch clause is removed (12.4.1). A middle pinch never opens the radial.
30. Inclusive (≤ 10 keeps the hold). 8 px opens, 14 px cancels. OK.
31. OK: pointer position first; `origin` = that point, `centre` = it clamped; context comes from the selection only (item context at the pointer when the selection is non-empty).
32. Yes, also at level 2 (N = 4: 45° + 8° = 53°).
33. Both axes: `centre.x ∈ [140, width − 140]`, `centre.y ∈ [140, height − 140]` (an axis ≤ 280 px is centred).
34. Mouse / touch: a release over a disabled slice closes the menu, nothing runs. Hand: a disabled slice never arms, so releasing there (outside the dead zone) closes the menu and completes the interrupted drag (12.4.3).
35. **Contract change**: `confirmMs` and the Delete confirmation are gone. Hand: every slice (incl. `delete`) must be armed (dwell `armMs` 300 within 12 px) before a release runs it; mouse / touch: `delete` runs on release like any command. A test that highlights `delete` for 100 ms then releases (hand) now sees the interrupted drag complete instead of a toast; 400 ms still → Delete runs.
36. **Contract change**: hands no longer push into a scrub. The scrub starts on the frame the scrub slice **arms** (dwell 300 ms within 12 px); `Δx` = uiCursor x − its x on that arming frame. Mouse / touch: the push event (`|v| ≥ 96`) as before.
37. OK with one precision: the resumed move uses the original grab (the engage-frame drag position), so `item − item₀ = (drag position − engage-frame drag position) / Z` — equal to `cursor − origin` when the hold was in place (the hold may drift ≤ 10 px). Pan: `camera − camera₀ = −(cursor − engage cursor) / Z`.
38. `pinchLostGraceMs` (400), frame time. 700 ms is fine.
39. Exact rules now in 12.4.4. For a locked single target: `rotate`, `scale`, `opacity`, `delete`, `crop`, `arrange`, `flip-h`, `flip-v`, `grayscale` disabled; `front` / `back` (if the order would change), `duplicate`, `zoom-selection`, `lock`, `select-more`, `more` enabled.
40. `select-more` (and `select-area` click/release) run action `select-mode` with the targets selected. Every other command slice id is an action id; `arrange-all` is a new action (Layout). Non-command ids (`rotate`, `scale`, `opacity`, `zoom`, `more`, `add`, `select-area`) are not actions.
41. The `listBoards()` order read at the moment of switching. OK for two boards.
42. `start` = the first unlocked target's opacity (targets order = selection order); all unlocked targets get the same value. Detents act on Δ: 28° ⇒ 30°, 20° stays 20°. OK.
43. OK; synthetic `rotation: r` gives `twist ≈ r − 0.05` (Right) / `r + 0.05` (Left) — compare differences, not absolutes.
44. `radial.centre` (the clamped, drawn centre). OK.
45. From the current value (cumulative). **Timeout is hand-frame time, not wall clock** (12.4.5 fixed): it closes on the first hand frame ≥ 6000 ms after the latched phase began / the last scrub input; without hand frames (keyboard only) it stays open. Push hand frames spanning 6 s of frame time to test it.
46. Neither ambiguity remains: with nothing highlighted → highlights slice `N/4` (slice 2, →); with slice 0 highlighted, `ArrowRight` → slice 1 (↗). 12.4.6 fixed.
47. OK (`prefers-reduced-motion: reduce`: no animation classes apply).
48. ±10 % fine (≈ 968 px). `motion.vx/vy` = **camera** velocity (camera.x changes by vx / zoom per second; a rightward hand pan gives `vx < 0`). 12.1 / 12.5 fixed.
49. OK: unclamped `cursor`. Fist grab-pan: the fist frames up to the last fist frame.
50. OK: manual mode freezes all camera motion (flights, hand and mouse glides) until `advanceMotion`; a reload returns to `'real'` (set it after every `open()`).
51. `d = w − 1 − x` (a uiCursor clamped to `w − 1` gets full speed). 12.7.3 fixed.
52. Net displacement toward the edge from the drag start (not cumulative path). 12 px ⇒ not armed, 30 px ⇒ armed: OK.
53. OK: `Δcamera.x (screen px) = autoPan.x · min(50, gap) / 1000` per hand frame.
54. **Hand-frame time, not wall clock** (12.6 fixed): ends on the first hand frame ≥ 20 000 ms after the mode began / the last frame with a pinch engaged; with no frames it never times out. Push ≥ 20 s of frame time (e.g. 610 frames of 33 ms, or fewer frames with larger `t` steps — gaps do not matter).
55. Pinch-drag on an unselected item in select mode adds it and moves the whole selection. Chip: `top: 72px`, horizontally centred. OK.
56. Final selection is exactly `[item]` (the double selects it alone) and the camera zooms to it.
57. Release = the confirming frame (`up`); engage = the second pinch's engage frame. 100 ms / 450 ms OK.
58. Unchanged (the multi-selection stays).
59. M3 — the dock will follow 12.9.1; `duplicate` copies are offset by 24 screen px (like ⌘D) and the copies are selected. Rects from the DOM: OK.
60. Frame time (M3). Scroll region = an element with `overflow: auto|scroll` and scrollable content (12.2.5 (4)).
61. Added `getState().cropHandles`: `[{ id: 'nw'|'n'|'ne'|'e'|'se'|'s'|'sw'|'w', x, y }]` in viewport px while crop mode is on (live now; crop by hand is M3).
62. Yes: a young track that keeps pinching joins as soon as it is `minTrackMs` old and its pinch has been held `joinMs`, with the geometry of its engage frame (retroactive).
63. The grace covers every engaged index / middle pinch: chrome press, canvas drags, radial marking, scrub, marquee. A kept hand that is not present has `cursorState: 'lost'` whatever its role.
64. OK.
65. Constructible: `dominantHand: 'Right'`; the Right hand pinches while gestures are paused (or during a pointer drag), stays pinched when they resume (its engage frame has passed, so it started nothing); then the Left hand pinches → the gesture starts for Right from Right's current cursor.
66. OK: after the four pose rows, `setting-hold-ms`, `setting-grab-hold-ms`, in the listed order. Labels: "Steady pinch", "Cursor hints", "Double pinch". Dwell options (M3): "Off", "600 ms", "900 ms", "1200 ms", "1800 ms".
67. M3; matching fragments separately (`/Press a button/i`, `/Fit/i`, `/hold still/i`) will work.
68. One ring in total (only the hand that owns the UI pointer targets).
69. Added `hands[i].hint` (the text, or null). Shapes stay canvas-only; `cursorState`, `radialHold` and `hint` are the hooks.
70. `hand-layer` z-index 2147483647, `hand-target-ring` 2147483646 — above every island, dialog and toast.
71. The switches restore the pre-§12 behaviour of their feature: `handUi.enabled = false` (no UI pointer, no over-chrome, no modal swallowing: canvas gestures start over chrome and behind dialogs again), `regrab.enabled = false` (exactly pre-12.3.1), `radial.enabled = false` / `radial.mouse = false`, `doublePinch.enabled = false`, `autoPan.enabled = false`. **Except** `kinetic.enabled = false`: no hand glide at all (the pre-§12 τ = 90 ms hand glide is gone). Pre-§12 timings: `pinch.minTrackMs = 0`, `twoHand.joinMs = 0`, `twoHand.minTrackMs = 0`, `pinchLostGraceMs = 150`. **No switch**: the aim point deciding item vs empty / press target (`steadyPinch = false` only removes `j`), the still press, the uiCursor clamp of single-hand drags, world-space drag math (identical with a static camera), the two-hand target rule, the resize snap metric, cursors on `hand-layer`, any pinch stopping camera motion, `Esc` ending select mode before deselecting, board hotkeys inactive while the radial is open, mouse double-click on empty canvas → fit, `R`.

**Round 2 (SPEC_GAPS 72–83, BUGS 14–15).**

72. Ruled: the 36 px sentence is right and the surfaces sentence was incomplete. The owning hand's current target now keeps that hand over chrome out to its rect + 1.5 × `magnetPx` (12.2.2 fixed), so an isolated control acquired at ≤ 24 px is kept until > 36 px; `handUi.target` and `cursorState: 'target'` hold at 30 px. Acquisition stays at 24 px (a hand 30 px from a control it did not target is not over chrome).
73. Ruled: sticky with explicit hand-over, not "re-evaluated every frame" — 12.2.3 rules 1–5 replace the sentence (bug 15). In short: no transfer mid-press; a set dominant hand owns whenever it is over chrome (also right after the setting changes); with `'either'` the owner keeps the pointer while over chrome and a free pointer goes to the lower track id; the other hand takes the pointer by **pinching** over chrome (it presses its own target that frame) unless the owner is the set dominant hand; an owner that leaves chrome or is lost hands the pointer to the other candidate on that frame. Testable: Left over `btn-fit`, Right then over `btn-camera` with `'either'` → `handUi.handId` stays Left's; Right pinches → Right owns and `btn-camera` is pressed; `setTuning({ dominantHand: 'Right' })` with both over chrome → Right owns on the next frame.
74. The ring is never removed: with no target it is `hidden`, `data-target-testid=""`, stale transform (12.2.3 (4) fixed). `toBeHidden()` is the right check.
75. Answered in 12.4.5: on entering `scrub-latched` the input is the one the next drag will use (`'horizontal'`, or for rotate `rotateInput` / `'dial'` by the menu's source); a key step → `'keys'`.
76. OK as observed: the baseline is the first hand frame after the latch (or after the last key step); without hand frames it stays open (12.4.5 fixed).
77. No dead keys remain (`confirmMs` is gone since M2). `pushPx` is mouse / touch only; `escapePx` applies to every input; `ringDelayMs` is hand only; `deadZonePx` all inputs (12.4.8 comments fixed). Every `radial.*` key is read by the app.
78. Yes: outside the `click` phase the menu subtree is `inert`, so its chips are not interactive controls for the hand UI (12.2.2 excludes `inert` subtrees) and the menu is not a surface — a hand in the hover / marking phase is never "over chrome" because of the menu, and never targets a chip; marking is the gesture engine's (12.4.3).
79. All M3 fields exist now: `getTuning().dock = { enabled: true, armMs: 250 }`, `handUi.dwellMs = 0`, `getState().handUi.dwell = null` (when idle), `getState().dock = { visible: false, hover: null, armed: false }`, `GestureMode 'crop'`. The "M3:" tests apply unchanged.
80. Travel is measured in **viewport coordinates of the uiCursor**, from the uiCursor at the press frame — never from the dispatch point. **Fixed** in the app: the press origin was the dispatch point (clamped into the target's cached rect), so a press made through the magnet (cursor up to 24 px outside the control) or on a control whose container was still scrolling (stale cached rect) counted that offset as travel and could convert to a scroll at once. The click-slop travel at release uses the same origin.
81. By design: the coach card is chrome (it has buttons the hand presses), so a hand over it does not hover images under it. The `hover` step completes on any image; the card covers only the top-left corner. No change.
82. Answered in 12.3.1: every trusted `pointerdown` (any button, canvas or chrome — a bare press counts), trusted wheel, trusted non-modifier key, and any pointer drag entering an active mode close the window (bug 14).
83. OK. With the radial on, a still press is a pinch held `tap.maxMs` (300) … `radial.holdMs` (500) ms within 10 px; longer opens the menu. With `radial.enabled = false` any still pinch longer than `tap.maxMs` is a still press.
84. Fixed: the `tutorial-card` testid row (§11.4) says 9 cards and lists `buttons` and `radial`.
85. Hints are now drawn in a dark backing pill at 13 px with outlined cursor strokes (12.8 "Legibility and occlusion"); legibility stays a screenshot check — the text remains `hands[i].hint`.
86. Fixed: toasts raised with an id carry `data-testid="toast-<id>"` (§6, after the testid table) — the dock toast is `toast-dock-drop`.
