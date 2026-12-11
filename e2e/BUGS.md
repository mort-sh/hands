# E2E findings

**Round 9 (release): tree hash `7d80bf7c153b`** — no open bugs; every project passes (see `RESULTS.md`). Round 8 was `2774caab432f` — every project passes (see `RESULTS.md`). Round 7 was `e4476d7bc409`.

**Round 7 (closing, M1–M3 all live): tree hash `e4476d7bc409`** — every project passes (see `RESULTS.md`); bugs 14 and 15 verified fixed on chromium, firefox and webkit. Round 6 was `3656e908805f` (found 14 and 15).

**Round 4 (snapping, pinch v2, tutorial): tree hash `6a0079da273d`** (same hash method, stored in `.snapshot/HASH`; the intermediate `f7f314a1e588` was replaced after the doc clarifications). No app bugs found; numbering for new bugs continues at 13.

Previous closing run against the app snapshot `e2e/.snapshot/app`, **tree hash `df0ab2d27070`** (`bash scripts/snapshot.sh build`, 2026-12-10T09:04:59Z; the script does not print a hash, so it is the sha1 of the sorted per-file sha1s of `src`, `docs`, `index.html`, `package.json`, `vite.config.*`; stored in `.snapshot/HASH`; the earlier `6a1ac4cab62d` was computed by a different method, so the two are not comparable). Earlier rounds ran on `6a1ac4cab62d`, `c59574fae785`, `8538f048c8f7`. Numbers are in `RESULTS.md`.
Traces: `e2e/failure-traces/<dir>/trace.zip` (`npx playwright show-trace …`). Reproduce any entry with
`env -u CI npx playwright test --project=<project> <spec file> -g "<title fragment>"` (the shell may export `CI=true`, which switches to software GL).

Severity: **high** = broken contract behaviour users hit · **medium** = contract deviation · **low** = polish / environment-specific.

## Open bugs

**None** (rounds 7–9, tree hashes `e4476d7bc409`, `2774caab432f`, `7d80bf7c153b`). Bugs 14 and 15 are fixed (below); the doc contradiction of round 6 (SPEC_GAPS 72) was ruled on and the unedited test passes. The only things left are polish observations in `screenshots/NOTES.md` (round 7) and SPEC_GAPS 84–86.

### Test mistakes found in round 6 (kept so they are not mistaken for app bugs)

Radial hand tests pushed instead of dwelling; `listRadial('item')` targets = the *selection*; `historyDepth()` walks undo/redo and re-selects; a still hold ≥ 500 ms within 10 px opens the radial; the coach card is chrome; controls in a scrolling dialog must settle before a press; regrab needs a release speed ≥ 30 px/s; latched-scrub key races; reduced-motion clamps to 0.01 ms; float32 smoothing tolerance.

## Fixed (verified on `df0ab2d27070`)

Every regression spec below passes on every engine it runs on (full runs: chromium 277 / firefox 270 (+1 skip) / webkit 271 passing, 0 failures).

| # | Was | Verified by |
|---|---|---|
| 1 | `zoom-indicator` named "Zoom level" while showing "100%" (axe `label-content-name-mismatch`) | `a11y.spec.ts` › axe: empty state / board with items, 3 viewports × 3 engines; `m3-contract` › accessible names (`/^\d+% zoom$/`) |
| 2 | Help sheet did not return focus to `btn-help` | `a11y.spec.ts` › help sheet: Enter opens it, Escape closes it and returns focus; `m3-contract` › focus return (Escape) for help, settings, palette, board menu, URL dialog, consent |
| 3 | Corrupt `meta` record silently started an empty board, no toast, `getLastError` null | `boot.spec.ts` › corrupt storage recovery (wrong-shape / strings, all stores); `m3-contract` › damaged storage pointers (object → most recent readable board reopened + toast + `getLastError().source==='persistence'`; unknown board id → silent reopen) |
| 4 | IndexedDB unavailable showed only `storage-warning`, no toast | `boot.spec.ts` › IndexedDB unavailable… |
| 5 | Empty-state card swallowed wheel / pan / marquee | `mouse.spec.ts` › empty-state card pan; `m3-contract` › empty state is pointer-transparent (hit test reaches the canvas, wheel zooms, right-drag pans, card buttons still clickable) |
| 6 | Camera off left a stale tracked hand (≈ 50 %) | `camera.spec.ts` › camera button toggles tracking off and on (now asserts hands `[]` and `gestureMode: 'idle'` *immediately*); `m3-camera` › camera off/on ×10 (immediate + 80 ms / 600 ms later): 66/66 in the `--repeat-each=2` camera run |
| 7 | WebKit ephemeral: unhandled `AbortError` rejection on a failed blob write | `boot.spec.ts` › a failed IndexedDB write is reported… (`persistentContext: false`) — passes on webkit |
| 8 | Tour step `show` never auto-advanced with the hand in view | `m2-ui.spec.ts` tour tests; `m3-contract` › gesture tour with the hand continuously in view (all 8 steps, real-time driver) |
| 9 | Over-budget detail not evicted once idle | `m2-resilience.spec.ts` › over-budget detail … evicted once it becomes idle (no further trigger needed) |
| 10 | Help sheet's scroll region not keyboard-focusable (axe `scrollable-region-focusable`, 1280×800 / 1024×640) | `a11y.spec.ts` › axe: help sheet and URL dialog (all viewports, 3 engines); `m3-contract` › scrollable dialog bodies (named `role=region`, `tabindex=0` only while overflowing, PageDown scrolls) |
| 11 | Outside click on the help sheet left focus on `<body>` | `m3-contract` › help sheet: an outside click returns focus to the opener (3 engines) |
| 12 | Closing the tour with the mouse left focus on `<body>` | `m3-contract` › tour focus (3 engines) |
| 13 | `camera consent: Escape returns focus to the opener` flaked (seen 3×): Escape right after a dialog opens was swallowed by a stale tooltip layer of the opener; the spec had a wait-for-focus workaround | `m3-contract` › Escape right after the consent dialog opens, 20× at 6× CPU throttling (chromium); › Escape in a settings dropdown closes only the dropdown; the workaround was removed from the generic focus-return test (verified on `464b7490d19f`, `--repeat-each=3`: 516/516) |
| 14 | `getState().regrab` stayed open through a pointer drag (and through every other "another input" event) and the re-pinch resumed the old drag (§12.3.1) | `m5-grab-invariant` › "regrab window closes at once on …" ×11 (bare press, wheel, key, arrow key, pointer drag, right press, selection change, undo, pause, board switch, `regrab.enabled = false`), › bare modifiers keep it, › hand press on chrome closes it — 3 engines, verified on `e4476d7bc409` |
| 15 | UI-pointer owner was sticky and ignored `dominantHand` / lower id | `m5-hand-ui` › "UI pointer ownership" rules 1–5, one test each (press keeps it; dominant owns incl. after the setting changes; `'either'` keeps the owner; pinching takes it over / swallowed under a dominant owner; owner leaving hands it over on that frame) + lower id on simultaneous arrival — 3 engines |

Also verified from the final contract (all passing): error boundary (`triggerRenderError` → `error-fallback`, `getLastError` `{source:'runtime'}`, `error-reload` restores the board), hotkeys right after closing an overlay (`Escape` then `⌘,` / `?` / `h` / `g`), non-modal menus (outside press reaches the board), input-modality rings, toasts above the toolbar, per-tab settings titles, "Move the cursor" help wording, keycaps, selection bar never over a handle / never over an image after fit-all (3 viewports), tracker errors (single `tracker-retry`, no `camera-preview`, `getLastError` `{source:'tracker'}`), motion-aware pinch release (§5.3), frame smoothing (`getPerf().smoothing`, `hud-smoothing`, `setting-upsample`).

## Observed once, not reproduced (no app defect established)


- **A Firefox run lost the pan glide once** (`mouse.spec.ts` › a fast pan glides after release…). By design the release velocity is zeroed if the pointer was idle > 80 ms before the button went up (`VelocityTracker.releaseVelocity`); a harness stall between the last move and the release does exactly that. The spec now measures the move→up gap in-page and redoes a drag that violates "released within 60 ms of the last move" (the glide assertions are unchanged); 30/30 afterwards.
- A bare modifier press (Shift, Ctrl, Alt, Meta) does not switch `data-modality` to `keyboard`; any other key does (probe, chromium). §10.7 says "any key press"; modifiers are plausibly excluded on purpose, so no spec depends on it.
- In Firefox a control focused by the mouse does not match `:focus-visible` after a plain key press (it does after Tab / Shift+Tab); the modality spec therefore returns to the control with Tab / Shift+Tab.
- Headless-shell + forced SwiftShader ends in `camera-timeout` (low, environment-specific). With Playwright's old headless shell and `--use-gl=angle --use-angle=swiftshader` the default frame driver (`stream`) never starts, the app falls back to `rvfc`, which delivers nothing. Chromium is run as `channel: 'chromium'` (new headless) everywhere, where software GL works (CI mode: 19 fps / 52 ms inference).

## Test-side limitations (not app bugs)

- Playwright's WebKit context is ephemeral and cannot store Blobs in IndexedDB; `webkit-synthetic` therefore runs in a persistent context (`persistentContext: true`). The bug-7 regression spec opts out.
- Firefox hides the data of script-constructed `ClipboardEvent`s, so paste tests use the real clipboard (`navigator.clipboard.write` + Ctrl/Cmd+V) in every engine.
- WebKit on macOS Tab-focuses controls only with Option held (`tabKey()` in `lib/input.ts`); WebKit also raises a `pageerror` for any cross-origin `fetch()` rejection, even a caught one, which the CORS test allows explicitly.
- `page.route()` fulfilments bypass CORS enforcement, so the CORS-failure test serves the image from a real second origin.
- `press('Shift+]')` sends key `]` with the shift flag; US keyboards produce `}` — the z-order tests press `}` / `{`.
- Firefox skips the touch-tap test (`touchscreen.tap` unsupported).
- The `.scroll-fade` edge masks are scroll-driven animations whose `finished` promise never resolves; a11y/screenshot "settle" helpers wait only for wall-clock (`document.timeline`) animations.
- Simulated-hand mouse drags: the cursor filter settles on the raw position within ~150 ms (WebKit up to ~200 ms) and release freezes the item where it is, so the spec waits for convergence before releasing.
- Handle glyphs are ~10 px; the selection-bar-vs-handle spec inflates each reported handle point by 5 px.

## Gaps / ambiguities still in `docs/TEST_API.md`

1. (Resolved) the tour now returns focus to the board-menu trigger.
2. "Any key press restores rings" vs modifier-only presses (above).
3. `tracker.cameraOn` while in `error` after a failed `getUserMedia` is `true` (the user asked for the camera); the contract does not say, so no spec asserts it.
4. Frame-to-frame cursor lag of the One-Euro filter is not specified numerically; the moving-hand camera test bounds it empirically (rms 49 px measured, 60 px allowed).
5. `getPerf().smoothing.reason` strings are not enumerated; specs match `/software/i` and `/setting/i` only.
6. (Resolved: §11.6 now states the one-frame trail) §11.2 `pinchMeter.releaseAt` while engaged is the threshold *used to evaluate the frame just pushed*: on the engage frame it uses contact 0.22 (→ 0.29) and on the 2nd closed frame it still shows 0.29 although `contact` already reads 0.10 (→ 0.17 from the 3rd frame). §11.6 says the meter reflects "`contact` of that frame"; the two fields are one frame apart. Specs assert the settled value (3rd closed frame).
7. (Round 4) Pointer coordinates are integer CSS px on Firefox/WebKit under Playwright (fractional `mouse.move` is rounded); snap specs use integer offsets, so thresholds are probed at 8/10 px for the 9 px hold, not 8.5/9.5.
