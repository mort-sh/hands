# Hands

An infinite reference-image board (in the spirit of PureRef) you can drive with your hands through a webcam — and just as well with a mouse, trackpad, touch or keyboard. Everything runs locally in the browser: video never leaves the device, the hand-tracking model and its runtime are served from this app, and boards are stored in IndexedDB.

## Quick start

```sh
npm install
npm run sync-mediapipe   # copies the MediaPipe wasm runtime + downloads the hand model into public/
npm run dev              # http://localhost:5173
```

Production build: `npm run build && npm run preview` (http://localhost:4173). The camera needs a secure context (`localhost` or HTTPS).

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server on port 5173 |
| `npm run build` | Type-check and build to `dist/` |
| `npm run preview` | Serve `dist/` on port 4173 |
| `npm run typecheck` | `tsc -b --noEmit` |
| `npm run lint` | ESLint |
| `npm run test` | Unit tests (Vitest) |
| `npm run sync-mediapipe` | Refresh the self-hosted MediaPipe files |

## Tutorial

Press **?** (or **How it works** on an empty board) — the help sheet opens on a nine-step quick start, each step with a small looping illustration (a still frame that tells the same story when the system asks for reduced motion):

1. **Add images** — drop files anywhere, paste with `⌘V` / `Ctrl+V`, or use the **+** button.
2. **Turn on the camera** — press `C`. Tracking runs on this device; video never leaves it.
3. **Move the cursor** — hold up an open hand, palm to the camera. The ring cursor follows; nothing changes until you pinch.
4. **Pinch to move or pan** — touch thumb and index tips on an image to drag it, or on empty space to pan. Open your fingers to drop.
5. **Use the buttons** — point at any button and pinch to press it. Menus, lists and sliders work too.
6. **Hold for the menu** — pinch and hold still until a ring of actions opens at your hand; move onto one, rest until it fills, let go.
7. **Two hands** — pinch with both hands and pull apart to zoom; pinch both on an image to scale and twist it.
8. **Hold a pose** — hold still until the ring fills: victory fits all, thumbs-up undoes, a fist grabs the board.
9. **Snapping** — moved and resized images snap to other images' edges, centres and equal gaps, with guide lines.

**Start the interactive tour** (next to the tabs, also in the board menu and `⌘K`) then walks through every gesture and checks each one off when it sees you do it. The second tab, **Gestures & shortcuts**, is the full reference.

## Using Hands without touching the mouse

Everything on screen works with your hand. A first session, start to finish, with the keyboard and mouse out of reach:

1. **Turn the camera on** — press `C` once (or click the camera button). From here on, hands only. The first time, a short note says the two things worth knowing: *pinch any button to press it*, and *pinch and hold on the board for the menu*. Your cursor also says **Pinch to press** over a control until you have pressed one, and **Pinch & hold for menu** once after you rest on the board for a couple of seconds.
2. **Add images** — pinch and hold still on empty board space until the ring of actions opens. Move onto **Add**, rest until it fills, and let go; then pick **Samples**, **Paste** or **From URL…** the same way (the URL dialog's field takes typing — the one step that needs a keyboard; choosing files needs the system file picker, so Hands tells you to drop files instead).
3. **Arrange them** — pinch an image to drag it; open your fingers to drop. Drag to the screen edge and the board scrolls with you. Pinch with both hands to scale and rotate.
4. **Delete, duplicate or send back** — while you drag an image, the toolbar turns into three targets. Rest on **Delete**, **Duplicate** or **To back** until it lights up, then let go; the image is deleted, copied or sent back from where the drag started (a toast offers Undo).
5. **Edit** — pinch and hold *on an image* for its menu: To front, To back, Duplicate, Delete, **Rotate**, **Scale** and **Opacity** you control by moving your hand, and **More** (zoom to, flip, grayscale, lock, arrange…). **More › Crop** enters crop mode: pinch near a handle to drag it, inside the image to slide the crop, outside to finish.
6. **Undo, fit, boards, settings** — the canvas menu has Undo, Redo, Fit all and **More** (snapping, select all, next / previous board, settings, tutorial, pause). Or just pinch the toolbar and board-menu buttons: every menu, tab, switch and slider in the app answers to a pinch, and lists scroll when you pinch-drag them.
7. **Two quick pinches** zoom to the image under your hand, or fit everything on empty space.
8. **When pinching is tiring** — Settings › Tracking › **Dwell to click** lets an open hand that stays still on a button press it after 0.6–1.8 s (off by default).
9. **Pause** — hold the rock pose (index + little finger) to pause and resume gestures.

## Using it

Add images by dropping files (or a `.hands` board file), pasting, the **+** button, or a URL. Turn the camera on from the toolbar; the first time, a short dialog explains what the camera is used for.

**Hand gestures** (hold one hand up, palm toward the camera — a ring cursor follows it):

| Gesture | Does |
| --- | --- |
| Pinch thumb + index on an image and move | Move it (open your fingers to drop — it lets go as soon as the fingertips part) |
| Pinch on empty space and move | Pan |
| Quick pinch | Select (on empty space: clear selection) |
| Pinch thumb + middle finger, move up/down | Zoom in/out |
| Pinch with both hands on empty space | Zoom/pan the board |
| Pinch with both hands on an image or selection | Scale and rotate it |
| Hold a fist | Grab and pan the board while held |
| Hold victory (index + middle finger) still | Fit all |
| Hold thumbs-up still | Undo |
| Hold rock (index + little finger) still | Pause / resume gestures |

Poses fire after you hold them still until the ring around the cursor fills (600 ms by default). Every pose can be remapped, and hold times, pinch sensitivity and release tightness, smoothing (including optional smoothing between camera frames for 30 fps cameras — off by default because it adds up to one display frame of lag), cursor speed, active area, mirroring and a dominant hand are adjustable in **Settings** (`⌘,` / `Ctrl+,`). **Settings › Tracking** has a **live pinch meter**: the gap between your thumb tip and each fingertip (in palm lengths) with the engage and release points, so you can tune pinching to your own hand; the performance HUD shows the same ratio. No webcam? **Simulate hand with mouse** (settings or `⌘K`) drives the same pipeline from the pointer.

**Snapping**: while you move or resize images — with the mouse, touch or your hands — their edges and centres snap to other images' edges and centres, and to equal gaps between neighbours, with thin guide lines. Hold `⌘` / `Ctrl` while dragging to place freely; `⇧S` (or Settings › Display, or `⌘K`) turns snapping off.

**Mouse & keyboard**: drag empty space to select, Space-drag / middle-drag / right-drag to pan, wheel or trackpad pinch to zoom, right-click for a context menu. `⌘K` opens the command palette with every action; `?` opens the tutorial and the full shortcut reference. Highlights: `⇧C` crop, `⇧A` arrange, `⇧S` snapping on/off, `⌘E` export the view as PNG, `⌘⇧E` / `⌘⇧O` export / import a board file, `` ` `` performance HUD.

**Boards**: the board menu (top left) creates, renames, switches and deletes boards, exports/imports `.hands` files (a zip of the board plus the original images) and exports PNGs of the view, the selection or the whole board.

## Project layout

```
src/engine     board model, camera, undo history, renderer, pointer input, images, persistence
src/tracking   camera capture, inference worker, filtering, pose/pinch recognition, gestures
src/app        app wiring, actions (hotkeys / menus / palette), board file + PNG export
src/ui         React chrome (toolbar, menus, dialogs, settings, tour, HUD)
src/testing    window.__hands test API
docs/          TEST_API.md (contract for end-to-end tests), DECISIONS.md (why things are the way they are)
```

The engine is imperative TypeScript with no per-frame React work or allocation in the hot path; React only renders the chrome. See `docs/DECISIONS.md` for the measured choices (frame driver, worker inference, memory policy) and `docs/TEST_API.md` for the automation hooks (`?e2e=1`).

## Browser support

Current Chromium-based browsers get the lowest-latency path (camera frames are consumed directly in the inference worker). Other browsers use automatic fallbacks (`requestVideoFrameCallback`, then polling). The board, menus, dialogs and persistence are exercised by the end-to-end suite in Chromium, Firefox and WebKit; camera hand tracking has only been verified in Chromium (with a fake webcam clip). The board itself works without a camera.
