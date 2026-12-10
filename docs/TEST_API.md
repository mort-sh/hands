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

Toasts use sonner: `section[aria-label^="Notifications"] li[data-sonner-toast]`.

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
| `tutorial-card` | 7 cards in order, `data-card` = `add-images`, `camera`, `cursor`, `pinch`, `two-hands`, `poses`, `snapping`. Each has a heading (step number + title), one line of copy and an inline-SVG looping illustration (`aria-hidden`; a static frame under `prefers-reduced-motion: reduce`). |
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
