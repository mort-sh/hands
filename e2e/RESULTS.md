# E2E results

## Round 9 — RELEASE snapshot — tree hash `7d80bf7c153b`

One drawing-only app change since round 8 (first-use hint pill drawn beside the targeted control). No spec depended on the hint's position, so no spec was changed; one gallery shot added (`22d-hand-topbar-hover`, screenshots projects only). Every project ran in full, `env -u CI`, tsc clean, disk 38 GB free throughout, no environment failures.

| project | tests | pass | fail | skip |
|---|---:|---:|---:|---:|
| chromium-synthetic | 760 | 760 | 0 | 0 |
| firefox-synthetic | 753 | 749 | 0 | 4 |
| webkit-synthetic | 753 | 750 | 0 | 3 |
| chromium-camera | 36 | 36 | 0 | 0 |
| chromium-camera-moving / -empty / chromium-no-camera | 1 / 1 / 1 | all | 0 | 0 |
| screenshots + screenshots-camera | 31 | 31 | 0 | 0 |

Flake: `m5-hand-ui` + `m5-settings-help` on chromium, `--repeat-each=3`: **297 / 297**, 0 flaky (round 8: the wider m5/gestures/fuzz/m3-contract flake run was 1317 / 1317). **Open bugs: none.** Gallery: hint no longer touches the tooltip (`22a`) but now covers the neighbouring toolbar buttons — see `screenshots/NOTES.md` round 9. Forced-off policy, measurements and the A/B verdict are unchanged from rounds 7–8 below.

## Round 8 (history) — polish round — tree hash `2774caab432f`

Snapshot taken once (`bash scripts/snapshot.sh build`; hash = sha1 of the sorted per-file sha1s of `src`, `docs`, `index.html`, `package.json`, `vite.config.*`, in `.snapshot/HASH`); `e2e/.snapshot/baseline` (the A/B copy of `34a8b51`) deleted. Every project ran in full with `env -u CI` on :4174 **after the last test edit, including firefox and webkit**; `tsc --noEmit` clean. Disk 38 GB free at start and end, no ENOSPC / environment failures.

| project | tests | pass | fail | skip |
|---|---:|---:|---:|---:|
| chromium-synthetic | 760 | 760 | 0 | 0 |
| firefox-synthetic | 753 | 749 | 0 | 4 |
| webkit-synthetic | 753 | 750 | 0 | 3 |
| chromium-camera | 36 | 36 | 0 | 0 |
| chromium-camera-moving / -empty / chromium-no-camera | 1 / 1 / 1 | all | 0 | 0 |
| screenshots + screenshots-camera | 30 | 30 | 0 | 0 |

Skips are engine capability only (touch long-press and CPU throttling need CDP; touch tap on Firefox; pixel-colour check is chromium-specified). The A/B harness specs (`ab-camera`, `ab-synthetic`) define tests only with `AB_RUN=1`, so they are **not** in any count above.

**Flake run:** `m5-*` + `gestures` + `m2-fuzz` + `m3-contract` on chromium, `--repeat-each=3`: **1317 / 1317 passed**, 0 flaky.

**Open bugs: none.** First run on this snapshot had one failure, `m5-hand-ui` "a hand click … focuses it": that was the old contract (§12.2.5 step 1 changed — a hand press focuses only text-entry controls); the test was rewritten (focus stays on `<body>`).

Changed this round (contract reconciliation): focus rule (+ tests: Space/Enter after a hand click do not re-press; a text field pressed by hand IS focused; menu closed by hand returns focus to `<body>`; keyboard/mouse focus return unchanged); tooltips (3 regression tests: hand leaves to canvas / vanishes / clicks then leaves → no tooltip, no focus ring); toast tests switched to `toast-<id>` testids (`snap-toggle`, `pose-action`, `pinch-migrated`, `dock-drop`); gallery +2 shots (`30c`, `30d`: radial chips over a yellow image). Arming-on-chip (`--arm`), cursor offset and hint pill are canvas/CSS and verified by eye (`screenshots/NOTES.md` round 8: all five issues of round 7 fixed; one new overlap, hint pill over the tooltip in `22a`).

### Forced-off policy (`app.open({ hand })`, `lib/fixtures.ts`) — unchanged
Default `hand: 'legacy'` = `HAND_LEGACY`: `handUi.enabled`, `radial.enabled/mouse`, `kinetic.enabled`, `autoPan.enabled`, `doublePinch.enabled`, `dock.enabled`, `regrab.enabled` all **false**, `pinch.minTrackMs` 0, `twoHand.joinMs/minTrackMs` 0, `pinchLostGraceMs` = `lostGraceMs` (`kinetic.enabled=false` = no hand glide). Applies to every pre-§12 spec; `hand: 'default'` (product defaults) for all `m5-*`, `m2-fuzz`, the `gestures` fuzz, tours, `m4-pinch` defaults/migration, hint/fine-tuning tests.

Measurements and the same-session A/B (verdict: capture→drawn regression **not confirmed**, phase-locked metric) are unchanged from round 7 below; no latency re-measurement was requested this round.

## Round 7 (history) — M1–M3 live — tree hash `e4476d7bc409`

Snapshot taken once (`bash scripts/snapshot.sh build`, hash = sha1 of the sorted per-file sha1s of `src`, `docs`, `index.html`, `package.json`, `vite.config.*`, in `.snapshot/HASH`); `docs/TEST_API.md` of the snapshot is 1176 lines, §12 fully live (§12.15 answers SPEC_GAPS 72–83). Every project ran in full with `env -u CI` on :4174 after the last test edit; `npx tsc --noEmit` clean. Disk: **38 GB free at the start and at the end** (no ENOSPC, no environment failures; traces on failure only).

| project | tests | pass | fail | skip |
|---|---:|---:|---:|---:|
| chromium-synthetic | 753 | 753 | 0 | 0 |
| firefox-synthetic | 746 | 742 | 0 | 4 |
| webkit-synthetic | 746 | 743 | 0 | 3 |
| chromium-camera | 36 | 36 | 0 | 0 |
| chromium-camera-moving | 1 | 1 | 0 | 0 |
| chromium-camera-empty | 1 | 1 | 0 | 0 |
| chromium-no-camera | 1 | 1 | 0 | 0 |
| screenshots + screenshots-camera | 29 | 29 | 0 | 0 |

Skips are engine capability only: touch long-press (raw touch events need CDP), touch tap (Firefox), CPU throttling (CDP), pixel colour (chromium-specified). All 30 `M3:` tests of round 6 pass **unedited**; bugs 14 and 15 and the 36 px hysteresis test pass on all three engines.

**Flake run:** all `m5-*` + `gestures` + `m2-fuzz` on chromium, `--repeat-each=3`: **1170 / 1170 passed**, 0 flaky.

### What changed this round
- Contract reconciliation: ownership split into the five documented rules (one test each); regrab closer list (14 tests); `scrub.input`; 36 px keep zone (test unchanged); press travel from the cursor (new "press through the magnet" test); dock details (arms only while pinching, toast with Undo, `aria-hidden`, travel = furthest distance); first-use hints (text, `hands.learned.*` persistence, hints switch); 10 fine-tuning sliders (arrow key writes tuning, Reset restores). +34 chromium tests vs round 6.
- Test fixes (mistakes, not app bugs): help-sheet tab stop now follows the overflow (the reference grew); dwell progress checked as a rate (not an absolute); `advanceMotion` after a dwell/manual-clock fit; `dwellMs: 0` now part of the product-defaults equalities.
- `perf.spec`: new hand-UI latency test. Gallery: 8 new shots (`27d/e`, `29a/b`, `30a/b` …) — see `screenshots/NOTES.md`.
- Forced-off policy unchanged (below).

### Measurements (chromium, real GPU, `env -u CI`; 3 repeats each, same method as earlier rounds)

| Measure | Round 7 (3 runs) | Earlier (M2 / round 5) |
|---|---|---|
| synthetic `pushFrame` → state applied p50 / p95 / max | 0.1 / 0.2–0.3 / 1.3 ms | 0.0 / 0.1 / 1.0 ms |
| `pushFrame` → next paint p50 / p95 | 16.7 / 17.4–17.5 ms | 16.7 / 17.5 ms |
| 100 images: camera pan / hand pan / wheel zoom | 60.0 fps each, 0 frames > 33 ms; app draw 0.5 / 0.2–0.3 / 0.2 ms | 60.0 each; 0.3 / 0.1 / 0.1 ms |
| navigation → interactive (median of 3) | 74 / 79 / 75 ms (nav→ready 69–80) | 93 ms |
| initial JS | 5 scripts, 222.6 kB transferred (221.1 kB encoded), 716 kB decoded | 3 scripts, 188.7 kB, 613 kB decoded |
| real camera, default (GPU, worker, stream): capture → applied / → drawn | 13.4 / 13.6 / 13.9 ms · 24.6 / 24.9 / 25.1 ms | 13.3 · 19.8 (M2); 10.2 · 14.6 (round 5) |
| real camera, `?delegate=cpu` | 29.1 / 28.8 / 29.0 ms · 44.3 / 42.2 / 42.1 ms | 30.1 · 36.7 (M2) |
| real camera, `?inference=main` | 27.5 / 21.2 / 16.4 ms · same drawn | 25.3 · 25.4 (M2) |
| tracker fps / inference (default) | 30 / 13.2–13.6 ms | 29.5–29.8 / 16.6–17.2 ms |
| static hand cursor error | 0.83 px (spread 0.12–0.17) | 0.74–0.83 px |
| **radial open**: push of the hold-complete frame → menu in the DOM | p50 14.8 / 14.9 / 15.1 ms, p95 15.1–16.0 ms (≈ one 60 Hz frame; the state is set inside the push) | new |
| radial open → next paint | p50 31.4–31.7 ms, p95 32.2–32.8 ms | new |
| **hand click**: engage frame → `pointerdown` handler | p50 0.0–0.1 ms, p95 ≤ 0.2 ms, on the first pinch frame after the engage rule (1 frame) | new |
| hand click: release frame → `click` handler | p50 ≤ 0.1 ms, p95 ≈ 0 ms (2 frames after the first open frame: release debounce) | new |

Reading: everything synchronous is unchanged. **Correction:** the real-camera rows compare numbers from different sessions; the same-session A/B below shows that the capture → drawn difference is session phase, not a regression. Initial JS grew by 34 kB (the radial menu, dock, hand UI). The radial appears one frame after the hold completes (React render).

### Same-session A/B of capture→drawn (answers "regression of 5–10 ms?") — **regression NOT confirmed; the metric is dominated by per-page-load phase, not by the build**

Method: baseline = `git archive 34a8b51` extracted read-only into `e2e/.snapshot/baseline` (no worktree / checkout), root `node_modules` symlinked, `vite build` there (same dependencies, builds cleanly); B = the existing `e4476d7bc409` build. Served on :4174 via `E2E_SNAP_DIR=… scripts/snapshot.sh serve`, alternating A, B, B′ ×3 in one session (≈ 4 min total, `env -u CI`, real GPU / Metal, same fake clip `hand.mjpeg`, chromium-camera and chromium-synthetic, 1 worker, nothing else of mine running; other processes on the machine were not under my control — load average at start of each run is listed). The current `e2e/` harness (`tests/ab-camera.spec.ts`, `tests/ab-synthetic.spec.ts`, only run with `AB_RUN=1`) ran against both builds and uses only `getPerf()` / `getState().tracker` / `pushFrame` (the baseline has no `getChromeTargets`; the probe confirmed A is the baseline and B the new build). Camera: 4 s warm-up, then 48 samples of `getPerf()` over 12 s; synthetic: 480 frames. "B′" = B with the app's product defaults (hand UI, radial, regrab … on) instead of the suite's forced-off patch; the camera spec of round 7 ran forced-off, so BL is the like-for-like B.

Per run (ms; "window min–max" = spread of the app's rolling p50 over the 12 s):

| run | load₁ | capture→applied p50 (window min–max) | capture→drawn p50 (window min–max) | applied→drawn | inference | camera fps | frame→state p95 | frame→paint p95 |
|---|---:|---|---|---:|---:|---:|---:|---:|
| A1 | 2.48 | 12.7 (12.2–13.1) | 23.6 (23.5–24.0) | 11.3 | 12.3 | 30.0 | 0.20 | 17.5 |
| BL1 | 3.17 | 9.8 (9.7–9.9) | 13.7 (13.5–13.9) | 4.0 | 9.7 | 30.0 | 0.20 | 17.3 |
| BD1 | 3.01 | 9.8 (9.7–10.0) | 11.9 (11.5–12.6) | 2.0 | 9.5 | 30.0 | 0.10 | 17.2 |
| A2 | 2.94 | 9.6 (9.5–10.6) | 21.5 (21.2–22.9) | 11.8 | 9.4 | 30.0 | 0.20 | 17.4 |
| BL2 | 2.73 | 13.8 (13.4–14.3) | 16.2 (16.0–16.8) | 3.0 | 13.5 | 30.0 | 0.20 | 17.4 |
| BD2 | 3.07 | 10.3 (10.3–10.4) | 18.4 (18.2–18.5) | 8.0 | 10.0 | 30.0 | 0.10 | 17.4 |
| A3 | 3.09 | 9.6 (9.6–10.0) | 15.1 (14.9–15.3) | 5.5 | 9.5 | 30.0 | 0.10 | 17.0 |
| BL3 | 3.07 | 10.0 (9.9–10.2) | 21.6 (21.3–21.7) | 11.4 | 9.6 | 30.0 | 0.10 | 17.7 |
| BD3 | 8.05 | 14.1 (13.9–14.5) | 25.9 (25.7–26.7) | 11.8 | 13.8 | 30.0 | 0.20 | 17.9 |

Medians of the three runs:

| build | capture→applied (3 runs → median) | capture→drawn (3 runs → median) | applied→drawn median | inference median | frame→state p95 median | frame→paint p95 median |
|---|---|---|---:|---:|---:|---:|
| A baseline `34a8b51` | 12.7 / 9.6 / 9.6 → **9.6** | 23.6 / 21.5 / 15.1 → **21.5** | 11.3 | 9.5 | 0.20 | 17.4 |
| B `e4476d7bc409`, suite's forced-off patch (as in the round-7 table) | 9.8 / 13.8 / 10.0 → **10.0** | 13.7 / 16.2 / 21.6 → **16.2** | 4.0 | 9.7 | 0.20 | 17.4 |
| B `e4476d7bc409`, product defaults (hand UI on) | 9.8 / 10.3 / 14.1 → **10.3** | 11.9 / 18.4 / 25.9 → **18.4** | 8.0 | 10.0 | 0.10 | 17.4 |

**What the numbers say.** Across the three sessions the same build gives capture→drawn from 13.7 to 21.6 (BL), 11.9 to 25.9 (BD) and 15.1 to 23.6 (A): the **run-to-run spread (≈ 10–14 ms) is larger than any A/B difference**, and the medians are *lower* for B (16.2 / 18.4) than for A (21.5). Within a single run the rolling value barely moves (window min–max ≤ 1.5 ms), so the number is fixed by the page load, not by frame-to-frame work. It is the **applied→drawn** part that carries the variance: 2.0–11.8 ms in both builds (the camera frame's arrival is phase-locked to the 60 Hz rAF of that page load, so the wait for the next draw is a constant between ≈ 2 and ≈ 12 ms for the whole run). capture→applied (≈ inference time) is 9.6–14.1 ms in both builds and co-varies with inference ms and machine load (BD3 started at load 8.05 and has the slowest inference, 13.8 ms). Synthetic frame→state p95 (0.1–0.2 ms) and frame→next-paint p95 (17.0–17.9 ms) are identical in A, BL and BD. drawMs is 0.0–0.1 ms in all runs.

**Verdict: regression not confirmed.** With 3 runs per build the data cannot show a difference, and it shows B at least not slower than A (medians 16.2 / 18.4 vs 21.5). The earlier "≈ +5 ms vs M2 / +10 ms vs round 5" in the round-7 table compared different sessions and is withdrawn; the per-run phase (2–12 ms) alone explains it. To detect a real few-ms change the metric would need ≥ 10 page loads per build (or a measurement that is not phase-locked, e.g. a per-frame distribution — neither build exposes one; `getPerf()` only returns the p50 of the last ~90 frames, so no true per-frame p95 exists; the "p95" I can offer is the p95 of the rolling window values, listed as the window max above).

**Does "drawn" mean the same in A and B? Yes, with two small caveats — the numbers are comparable.** `src/engine/perf.ts` is byte-identical in both builds. In both, `captureToApplied` = `performance.now()` at the end of `HandsController.process()` (camera result applied on the main thread, from the capture timestamp the frame driver reports) minus the capture time; `captureToDrawn` = `performance.now()` at the end of the **first `Renderer.tick()` (requestAnimationFrame callback) after that apply** that draws anything, minus the capture time: `this.perf.drawn(t1, …)` is called at the end of the tick, i.e. after the CPU work of the draw, **not** at compositor present (no GPU / vsync wait is included in either build). What a "draw" is differs: in A the cursors are drawn on `board-canvas` inside `Renderer.draw()` (a hand-only change re-draws the board); in B the board canvas is drawn only when board/camera/overlay versions changed and the cursors are drawn by `HandLayer.tick(now)` on the separate `hand-layer` canvas right after it in the same tick, and the stamp is taken **after** `handLayer.tick`, so B's drawn includes the hand-layer cost (measured `drawMs` ≈ 0.0 ms, i.e. negligible; `drawMs` itself excludes the hand layer in B). Also in B `applied` is stamped after `ui.update()` + `updateCursors()` (also negligible here). Neither changes the meaning.

Raw per-run data: `metrics` rows were written by the harness to a scratch file; the table above is the record. The baseline build stays in `e2e/.snapshot/baseline` (read-only copy of `34a8b51`; re-run with `AB_RUN=1 E2E_SNAP_DIR=…`).

## Round 6 (history, M1 + M2) — tree hash `3656e908805f`

Snapshot of the live tree taken once (`bash scripts/snapshot.sh build`, 2026-12-10T20:45Z; `.snapshot/HASH` = sha1 of the sorted per-file sha1s of `src`, `docs`, `index.html`, `package.json`, `vite.config.*`) and **not** re-taken; `docs/TEST_API.md` of that snapshot is 1143 lines (§12 "Status: M1 + M2 implemented", §12.15 clarifications). Every project was run in full after the last test edit, with `env -u CI`, on :4174 only (no JSON of a pre-fix run is counted). `npx tsc --noEmit` is clean.

| project | tests | pass | fail | skip | notes |
|---|---:|---:|---:|---:|---|
| chromium-synthetic | 719 | 685 | 34 | 0 | 30 awaiting M3 · 2 app bugs (3 tests) · 1 doc contradiction |
| firefox-synthetic | 713 | 675 | 34 | 4 | same 34 as chromium · skips: touch long-press (new, CDP-only), touch tap, CPU throttling, pixel colour |
| webkit-synthetic | 713 | 676 | 34 | 3 | same 34 · skips: touch long-press (new), CPU throttling, pixel colour |
| chromium-camera | 36 | 36 | 0 | 0 | real fake-webcam MediaPipe pipeline |
| chromium-camera-moving | 1 | 1 | 0 | 0 | |
| chromium-camera-empty | 1 | 1 | 0 | 0 | |
| chromium-no-camera | 1 | 1 | 0 | 0 | |

(Round-5 baseline on `34a8b51`: chromium 411/411, firefox 402 + 3 skip, webkit 403 + 2 skip, camera 36/36. +308 chromium tests: 304 new `m5-*` + 2 axe + splits.) Screenshots (`screenshots*` projects) were not requested and not run; 8 new gallery shots are appended to `screenshots.spec.ts`.

**The 34 failures (identical on the three engines):**
- **30 awaiting M3** (all titled `M3: …`; kept as written, not edited, not counted as bugs): drag dock §12.9.1 (`m5-extras` 9, `a11y` axe 1, `m5-settings-help` `setting-dock` ×2, `m5-pipeline` dock defaults / clamp ×2 incl. `dwellMs`), dwell §12.9.2 (`m5-extras` 5, `setting-dwell` ×2, reset of `dock`/`dwellMs` 1), crop by hand §12.9.4 `gestureMode 'crop'` (`m5-extras` 3), Help / Tutorial / Coach rows §12.13 (`m4-tutorial` 9 cards, `m5-settings-help` tutorial / reference / coach ×3, `m2-ui` tour step order with `ui` + `radial`). Run: `npx playwright test --project=chromium-synthetic -g "M3:"`.
- **2 app bugs, 3 tests** (`BUGS.md` #14 regrab window survives a pointer drag; #15 UI-pointer owner is sticky, ignores `dominantHand` / lower track id once owned) — traces in `failure-traces/bug14-*`, `bug15-*`.
- **1 doc contradiction** (SPEC_GAPS 72: hysteresis 36 px vs surfaces inflated by 24 px) — `failure-traces/docgap-hysteresis-36px`.
- No test was retried, skipped or loosened to get here. The only conditional skip added is engine capability (raw touch events need CDP).

### Disk pressure (environment)
The Mac's disk was nearly full during this round: **143 MB free at the start of the triage**, 100–250 MB for the next hour (readings of 107 MB and 117 MB during runs). Two full-project chromium runs **aborted** (Playwright's reporter hit `ENOSPC`, 73 MB of traces + videos written in a minute) — those runs are discarded, nothing from them is counted. Mitigations: videos are now opt-in (`E2E_VIDEO=1`), broad runs use `--trace=off` and traces are taken per bug test, `test-results/` is cleared between chunks, and every project ran file-by-file (small chunks, an `ENOSPC`/launch/closed-browser failure is re-run up to 3×, never counted). The runs counted above show **no ENOSPC and no environment failures**; free space during them was 200–350 MB (chromium) and then 40.9 GB (firefox, webkit, camera, final chromium re-run — another process freed space). Freed by me: ≈ 23 MB of my own `/tmp` scratch (earlier-round run logs / JSON of the e2e role, this round's `r2.json`, `bad*.json`, …; two 4 KB scripts of other agents were deleted by mistake and restored from their transcripts) and ≈ 80 MB of `e2e/test-results` / `playwright-report` / old `failure-traces`. `.snapshot/app` (81 MB) is the version under test and was kept.

### Forced-off policy (`app.open({ hand })`, `lib/fixtures.ts`)
Default `hand: 'legacy'` = `HAND_LEGACY`: `handUi.enabled`, `radial.enabled/mouse`, `kinetic.enabled`, `autoPan.enabled`, `doublePinch.enabled`, `dock.enabled`, `regrab.enabled` all **false**, `pinch.minTrackMs` 0, `twoHand.joinMs/minTrackMs` 0, `pinchLostGraceMs` = `lostGraceMs`. Applies to every pre-§12 spec (`boot`, `ingest`, `gestures` except its fuzz, `mouse`, `m2-boards/camera/edit/poses/resilience/ui`, `m3-*`, `m4-*`, `a11y`, `perf`, `camera`, screenshots 01–21); `kinetic.enabled = false` means no hand glide at all (§12.15 #71). `hand: 'default'` (product defaults) is used by all `m5-*`, `m2-fuzz`, the seeded fuzz in `gestures` (`HAND_PRODUCT`), the tour tests, the pinch defaults / migration tests in `m4-pinch`. A test that opens twice after a legacy `open()` clears `localStorage` first (the legacy patch is persisted).

### Changed since the "written, not run" round
- Contract updates found in the snapshot doc: `regrab.minSpeed` (a still release is a real drop), radial marking by **dwell** (`armMs` 300 / `armMovePx` 12 / `radial.armed`, no hand push, no Delete confirm toast), dead-zone release stays in the click phase, unarmed release completes the interrupted drag as one "Move", hand-frame-time timeouts (latched scrub 6 s, select mode 20 s), `hands[i].hint`, `getState().cropHandles`, `kinetic.enabled=false` = no glide, `arrange-all`, `select-more` = action `select-mode`. `lib/types.ts` and the specs follow it; `lib/radial.ts` (`aim`, `arm`) and `lib/tour.ts` (`walkTour`) are new.
- Tests fixed after triage (all test mistakes, listed in `BUGS.md`): arming instead of pushing, item-menu targets = selection, `historyDepth()` side effect on selection, still-press durations < 500 ms, tour helpers hover images not under the coach card and walk whatever steps exist, `stableBox` (wait for a scrolling control to settle before pressing), regrab geometry / speed, join travel 22 px, latched-scrub key races, reduced-motion = no animation > 1 ms, board-switch fingerprints, `gestures` smoothing tolerance 1e-4 px (float32 noise under the new active-area gain), M3 expectations split out of M2 tests (`M3:` titles), hand-UI ownership split into four tests, magnet / hysteresis rewritten for any control with a free side.
- `playwright.config.ts`: videos opt-in (`E2E_VIDEO=1`).

### Old specs changed (this and the previous round)
- `lib/cursor.ts` / `camera.spec.ts`: `DEFAULT_MAPPING` removed; the mapping is read from `getTuning()` (`getMapping`, `app.mapping()`); `cursorToAnchor` added.
- `lib/fixtures.ts`: `hand` option, `HAND_LEGACY`, `HAND_PRODUCT`; `lib/hand-driver.ts`: `track`, `stay`, `forget`, `playStates`, `hoverAt`, `pinchClick`, `pinchHold`, `microReleaseTrack`, `rawPinchStates`; `lib/ui.ts` (`stableBox`), `invariant.ts`, `paths.ts`; `scene.ts`: `seedGrid`, `ThreeIds`.
- `m4-pinch`: `minTrackMs: 100`; defaults / migration on product defaults. `m4-tutorial`: 9 cards (M3). `m2-ui` / `m3-contract`: tour walked by `walkTour` (works with and without `ui` / `radial`), step-order test is M3. `gestures`: two hands on empty space with a selection → `twoHandCanvas`; fuzz on `HAND_PRODUCT`; smoothing tolerance. `a11y`: drag-dock axe split out (M3). `m2-fuzz`: product defaults.

### New specs (chromium-synthetic counts)
`m5-grab-invariant` 25, `m5-hand-ui` 61, `m5-radial` 65, `m5-kinetic-autopan` 26, `m5-select-double` 20, `m5-pipeline` 45, `m5-extras` 22, `m5-settings-help` 29, `m5-conflicts` 11 = **304** (the written-not-run count was 290; M3 and ownership splits added tests). Touch long-press is chromium-only (engine capability).

## Closing run (round 5) — tree hash `464b7490d19f` (snapshot 2026-12-10T16:29Z; method in `BUGS.md`)

Apple M4 Pro, macOS, Playwright 1.65.2, `env -u CI`, frozen snapshot on `:4174`. Every project was run in full, once, after the last test edit (no partial re-runs).

| Project | Tests | Pass | Fail | Skip |
| --- | ---: | ---: | ---: | ---: |
| `chromium-synthetic` | 411 | 411 | 0 | 0 |
| `firefox-synthetic` | 405 | 402 | 0 | 3 (touch tap; pixel test and CPU-throttle test are chromium-only) |
| `webkit-synthetic` | 405 | 403 | 0 | 2 (pixel and CPU-throttle tests, chromium-only) |
| `chromium-camera` | 36 | 36 | 0 | 0 |
| `chromium-camera-moving` / `-empty` / `chromium-no-camera` | 3 | 3 | 0 | 0 |
| `screenshots` + `screenshots-camera` | 18 | 18 | 0 | 0 |

Flake run: `m3-contract` + `m4-pinch` + `m4-snap` + `m4-tutorial`, chromium, `--repeat-each=3` → 516/516 pass, 0 flaky.
Open bugs: none. Fixed this round and verified: bug 13 (Escape right after a dialog opens; consent flake).
New tests: consent Escape ×20 under 6× CPU throttling (focus returns to `btn-camera`), Escape inside a settings dropdown closes only the dropdown, `m4-snap` pixel test (guide colour `#ff4fc3` ≈ 10 px past the aligned items, chromium). The wait-for-focus workaround in the generic focus-return test was removed.
Tracker numbers were not re-measured this round (see the previous section).

## Round 4 run — snapping, pinch v2, tutorial — tree hash `6a0079da273d` (snapshot 2026-12-10T16:2xZ; method in `BUGS.md`)

Apple M4 Pro, macOS, Playwright 1.65.2, `env -u CI` (real GPU), frozen snapshot on `:4174`. The first snapshot of this round (`f7f314a1e588`) was replaced by `6a0079da273d` after the app agent's doc clarifications (§11.6) landed; every number below is on `6a0079da273d`.

| Project | Tests | Pass | Fail | Skip |
| --- | ---: | ---: | ---: | ---: |
| `chromium-synthetic` | 408 | 408 | 0 | 0 |
| `firefox-synthetic` | 402 | 401 | 0 | 1 (touch tap unsupported) |
| `webkit-synthetic` | 402 | 402 | 0 | 0 |
| `chromium-camera` | 36 | 36 | 0 | 0 |
| `chromium-camera-moving` / `-empty` / `chromium-no-camera` | 3 | 3 | 0 | 0 |
| `screenshots` + `screenshots-camera` | 18 | 18 | 0 | 0 |

How these were obtained (honest accounting): chromium, firefox and webkit were each run in full once and then had their failures fixed (all test-side, below). After the fixes I re-ran the full chromium project (407/408; the one failure fixed and re-run alone), and re-ran only `m4-snap.spec.ts` on firefox and webkit (68/68 each) — firefox/webkit were not re-run in full after those two test fixes. Camera projects and screenshots were run once, in full, after all fixes. No app bugs were found (BUGS.md has no new entries).

Flake run: `m4-pinch` + `m4-snap` + `m4-tutorial`, chromium, `--repeat-each=2` → 258/258 pass, 0 flaky. One earlier flake in the full chromium run: `m3-contract › focus return … camera consent: Escape returns focus to the opener` failed once under 7-worker load and passed in every later run (the test already notes the race; not an app finding).

New specs: `m4-pinch` (45 tests), `m4-snap` (68 incl. loops), `m4-tutorial` (16), plus the camera-on toast "Tutorial" button test in `camera.spec.ts` and 5 screenshots (17–21).

Snapping policy: the app default is ON (covered by `m4-snap › fresh boot with NO fixture intervention`, which bypasses the fixture and drags). `app.open()` forces snapping OFF (`setTuning({ snap: { enabled: false } })`) for every spec except those below, which pass `snap: true` / `'default'`, set it ON themselves, or are about it:
- Snapping ON: `m4-snap.spec.ts` (all), `m2-fuzz.spec.ts` (`open({ snap: true })`), the seeded gesture fuzz in `gestures.spec.ts` (`setTuning({ snap: { enabled: true } })`), `m4-pinch` / `m4-tutorial` (no geometry; fixture default OFF is irrelevant).
- Snapping forced OFF (fixture default): `boot`, `ingest`, `gestures` (except its fuzz), `mouse`, `m2-boards`, `m2-camera`, `m2-edit`, `m2-poses`, `m2-resilience`, `m2-ui`, `m3-camera`, `m3-contract`, `a11y`, `perf`, `camera` and the screenshots (the two snap screenshots enable it explicitly).

### Re-measured tracker numbers (`chromium-camera`, real GPU, fake 30 fps camera, 8 runs each, 1 worker, mean)

| | smoothing OFF (default) | smoothing ON |
| --- | --- | --- |
| tracking fps | 30.0 | 30.0 |
| inference | 10.1 ms | 9.9 ms |
| capture → applied | 10.2 ms | 10.0 ms |
| capture → drawn | 18.5 ms | 16.0 ms |

Compared with the previous round (28.8 fps, 20.1 ms inference, 13.9 applied, 26.3 drawn) everything is lower: inference time halved. Not attributed to a cause (machine load differs between runs); the OFF/ON difference is again within noise, so capture→drawn still cannot confirm the contract's "+1 display frame" for smoothing.

### Test-side fixes this round (no app change)
- `m4-pinch`: wrong frame arithmetic in two expected arrays; the `releaseAt` meter assertions now read the value after a settled closed frame (on the engage and the 2nd closed frame `releaseAt` is still the threshold used when that frame was evaluated — contact was 0.22 then — which matches the literal "T_eff of step 2" but is worth stating in §11.2); middle-finger traces place the thumb straight above the middle tip (a sideways offset runs over the index tip and engages the index latch — test geometry); the jitter test needs three open frames after an engaged sequence (the 2nd open frame confirms the release and sets re-arm; the 3rd resets it); HUD text `R 0.05 · pinched` per §11.6.
- `m4-snap`: hysteresis tests use integer pointer coordinates (Firefox/WebKit round fractional mouse coordinates); "no guide" probe moved beyond the 9 px hold; rotated-item scene moved down so the rotate handle is clear of the top chrome; guide `from/to` and spacing `pos` asserted to the exact §11.6 wording.

## Closing run — tree hash `df0ab2d27070` (snapshot 2026-12-10T09:04:59Z; hash method in `BUGS.md`)

Apple M4 Pro, macOS, Playwright 1.65.2, `env -u CI` (real GPU). Frozen snapshot served on `:4174`.

| Project | Tests | Pass | Fail | Skip |
| --- | ---: | ---: | ---: | ---: |
| `chromium-synthetic` | 277 | 277 | 0 | 0 |
| `firefox-synthetic` | 271 | 270 | 0 | 1 (touch tap unsupported) |
| `webkit-synthetic` | 271 | 271 | 0 | 0 |
| `chromium-camera` | 33 | 33 | 0 | 0 |
| `chromium-camera-moving` / `-empty` / `chromium-no-camera` | 3 | 3 | 0 | 0 |
| `screenshots` + `screenshots-camera` | 13 | 13 | 0 | 0 |

Flake run: `chromium-synthetic --repeat-each=2` → 554/554 pass, 0 flaky. All open bugs closed (10–12 verified fixed on all three engines).
The two new camera tests `latency with frame smoothing OFF / ON` were added after the camera-project full run (which had 33 tests); they ran separately, 8 repeats each, 16/16 pass.
Changes this round: smoothing default-off tests (default OFF + HUD "Off · setting", then turning it ON via `setting-upsample`, `hands.upsampleChosen` persists across reload, active on GPU / reason "software" in CI mode), scroll-region test, latency A/B.

### Tracker latency, frame smoothing OFF (default) vs ON (`chromium-camera`, real GPU, fake 30 fps camera, 8 runs each, 1 worker; mean [min–max])

| | smoothing OFF | smoothing ON (`getPerf().smoothing.active` true in all 8) |
| --- | --- | --- |
| tracking fps | 28.8 | 28.6 |
| inference | 20.1 ms | 21.0 ms |
| capture → applied | 13.9 ms | 15.9 ms |
| capture → drawn | 26.3 ms [23.8–28.0] | 24.2 ms [17.1–39.5] |

Reading: capture→applied is ≈ 2 ms higher with smoothing on; capture→drawn did **not** come out higher (the app's own metric stops at the first draw after the sample is applied, and the 8-run spread with smoothing on is wide, 17–40 ms), so this metric cannot confirm the contract's "+1 display frame / ≈ +11 ms cursor lag". I did not measure the cursor lag directly. This also corrects last round's note that capture→drawn rose 19.8 → 27.6 ms because of smoothing: with smoothing OFF it is 26.3 ms now, so that increase was run-to-run noise (single samples ranged 20.5–27.2 ms with smoothing off).

### Other numbers (previous round, snapshot `6a1ac4cab62d`; not re-measured this round except where noted)

pushFrame → state applied 0.0 / 0.1 / 0.9 ms; → paint 16.8 / 17.7 / 18.2 ms · 100-image render 60 fps ×3 scenarios, 0 frames > 33 ms · TTI 99 ms, initial JS 4 scripts 192 kB transferred · tracker default 27.9 fps / 25.0 ms inference / 13.9 applied / 27.6 drawn (single run); `?delegate=cpu` 30.0 / 30.1 / 30.2 / 43.8; `?inference=main` 29.3 / 19.1 / 23.1 / 23.2 · CI mode (software GL): default 19.1 fps, 52.0 ms inference, 69.0 applied, 77.6 drawn; main-thread 16.5 fps / 59.7 / 76.3 / 76.5 · cursor 0.73 px static, 49.0 px rms moving.

---

## Previous run — tree hash `6a1ac4cab62d`

App under test: frozen snapshot `e2e/.snapshot/app` (`scripts/snapshot.sh serve`, `:4174`). Apple M4 Pro, macOS, Playwright 1.65.2 (Chromium new headless on the real GPU via ANGLE/Metal, Firefox 159, WebKit 27.2). Everything ran with `env -u CI` (real GPU) unless marked "CI mode".

| Project | Tests | Pass | Fail | Skip | Failures |
| --- | ---: | ---: | ---: | ---: | --- |
| `chromium-synthetic` | 276 | 272 | 4 | 0 | bug 10 (2 axe tests), bug 11, bug 12 |
| `firefox-synthetic` | 270 | 265 | 4 | 1 | same 4 (1 skip: touch tap unsupported in Firefox) |
| `webkit-synthetic` | 270 | 266 | 4 | 0 | same 4 |
| `chromium-camera` | 33 | 33 | 0 | 0 | |
| `chromium-camera-moving` / `-empty` / `chromium-no-camera` | 1 + 1 + 1 | 3 | 0 | 0 | |
| `screenshots` / `screenshots-camera` | 11 + 2 | 13 | 0 | 0 | gallery in `e2e/screenshots/` (23 images) |

Every failure is one of three open findings in `BUGS.md` (10: help-sheet scroll region not keyboard-focusable, 11: outside click on the help sheet loses focus, 12: closing the tour loses focus). Bugs 1–9 from earlier runs are fixed on this snapshot (regression specs pass on every engine they run on).
The numbers above are from the last full run of each group on the final test code (synthetic: one command, 5 workers; camera: `--workers=1`, run before the last test-side edits to `mouse.spec.ts`/`a11y.spec.ts`/`screenshots.spec.ts`, which the camera projects do not run).

### Repeat runs (flake hunting; retries are disabled)

| Run | Result |
| --- | --- |
| `chromium-synthetic --repeat-each=3` (run 1) | 815 pass / 13 fail: the 4 known failures ×3 (12) + **1 flake**: `camera consent: Escape returns focus to the opener` (see `BUGS.md` "Observed once"; not reproduced in 40 isolated, 6 loaded, 15 perf-loaded and 40 CPU-throttled repeats) |
| `chromium-synthetic --repeat-each=3` (run 2, `--output=failure-traces`) | 816 pass / 12 fail: the 4 known failures ×3, no flakes |
| camera projects `--repeat-each=2` | 72 pass / 0 fail / 0 flaky (66 `chromium-camera`, 2 each of the three others); includes camera off/on ×10 (bug 6) twice |
| targeted: `mouse.spec` fast-pan glide, 10 runs × 3 engines | 30/30 pass after the in-page release-gap precondition was added (1 Firefox failure in an earlier full run; 30/30 Firefox before the change, so it did not reproduce in isolation) |
| targeted: simulated-hand mouse drag, 30 runs (3 engines) | 30/30 pass after waiting for cursor-filter convergence before release (WebKit ended 0.5–1 px short on 8/8 earlier runs when released after a fixed 100 ms) |

### New coverage this round (`m3-contract.spec.ts`, `m3-camera.spec.ts`, edits to older specs)

Error boundary (fallback, `getLastError` runtime, reload restores the board, default message) · focus returns to the opener after Escape for help / settings / palette / board menu / URL dialog / consent, hotkey-opened overlays return to `<body>`, close button and outside click on the help sheet · Escape then a hotkey immediately (settings, help, palette → `h`, URL dialog → `g`) · menus are non-modal · input-modality rings · tour focus · empty-state card is pointer-transparent (hit-test, wheel, right-drag) · full tour with the hand continuously in view (8 steps, real-time driver) · selection bar placement (4 single-item positions × handles; fit-all multi-selection × 3 viewports: no image / no handle covered) · toasts above the toolbar · status-pill wording · accessible names / `aria-pressed` · help wording + keycaps · per-tab settings titles · damaged `meta.currentBoard` (object / unknown id) · motion-aware pinch release (3 specs, raw landmark frames with translation) · camera off/on ×10 with immediate `hands: []` / `gestureMode: idle` (also asserted in the existing toggle test) · mid-gesture camera toggle · tracker error state (one `tracker-retry`, no `camera-preview`, `getLastError` tracker with the same message, no toast) · "Starting camera…" → "Loading hand model…" preview text · pill fps with a real camera · frame smoothing (`getPerf().smoothing`, `hud-smoothing`, `setting-upsample` persistence; `upsample:false` → `setting`; CI mode expects the software-GL reason) · bug-9 idle eviction (unchanged spec, now passing).

### Numbers (final snapshot, `env -u CI`, real GPU, 1 worker; metrics in `metrics/metrics.jsonl`)

| Measure | Value | Previous (`c59574fae785`) |
| --- | --- | --- |
| `pushFrame` → state applied (p50 / p95 / max) | 0.0 / 0.1 / 0.9 ms | 0.0 / 0.1 / 1.0 |
| `pushFrame` → next paint (p50 / p95 / max) | 16.8 / 17.7 / 18.2 ms | 16.7 / 17.5 / 19.6 |
| Render, 100 images: camera pan / hand pan / wheel zoom | 60.0 / 60.0 / 60.0 fps, 0 frames > 33 ms; app draw cost 0.3 / 0.1 / 0.1 ms | same |
| Time-to-interactive (cold cache, median) | 99 ms (navigation → ready 91 ms) | 93 ms |
| Initial JavaScript | 4 scripts, 192.4 kB transferred (191.2 kB encoded), 622 kB decoded | 3 scripts, 188.7 kB, 613 kB |
| Tracker, default (GPU, worker, `stream` driver) | 27.9 fps, 25.0 ms inference, capture → applied 13.9 ms, → drawn 27.6 ms | 29.5 fps, 17.2, 13.3, 19.8 |
| Tracker, `?delegate=cpu` | 30.0 fps, 30.1 ms, 30.2 ms, 43.8 ms | 30.0, 29.7, 30.1, 43.0 |
| Tracker, `?inference=main` (GPU, `rvfc`) | 29.3 fps, 19.1 ms, 23.1 ms, 23.2 ms | 30.4, 14.8, 25.3, 25.4 |
| Tracker default, **CI mode** (software GL, CPU delegate) | 19.1 fps, 52.0 ms inference, capture → applied 69.0 ms, → drawn 77.6 ms | 19.9 fps, 50.2, 66.7 (M1 snapshot) |
| Tracker `?inference=main`, **CI mode** | 16.5 fps, 59.7 ms, 76.3 ms, 76.5 ms | 16.6 fps (M1 snapshot) |
| Cursor vs contract formula, static hand / sweeping hand | 0.73 px error (spread 0.18 / 0.10 px) / 49.0 px rms (un-mirrored 575 px) | 0.74 / 46.8 (578) |

Reading the tracker rows: the GPU numbers are single runs of one 30 fps clip and moved by a few ms in both directions (inference 17.2 → 25.0 ms on the default path, 14.8 → 19.1 ms on the main thread, CPU delegate unchanged), so I do not call it a regression; `capture → drawn` on the default path went 19.8 → 27.6 ms, which is the expected cost of the new frame smoothing (`upsample`, "+1 frame max" ≈ 16.7 ms at 60 Hz) — it is on in this run and off in CI mode (software GL). I did not run a smoothing-off comparison, so the 8 ms split between smoothing and inference noise is not measured.

---

## Previous run — Milestone 2 — tree hash `c59574fae785` (snapshot taken 2026-12-10T07:17Z)

| Project | Tests | Pass | Fail | Skip | Failures |
| --- | ---: | ---: | ---: | ---: | --- |
| `chromium-synthetic` | 239 | 226 | 13 | 0 | bugs 1–5 (11 tests) + 8 (tour) + 9 (eviction) |
| `firefox-synthetic` | 233 | 219 | 13 | 1 | same 13 (a menu test that raced on Firefox was fixed test-side) |
| `webkit-synthetic` | 233 | 220 | 13 | 0 | same 13; the bug-7 regression test **passes** on this snapshot |
| `chromium-camera` | 25 | 24 | 1 | 0 | bug 6 (stale hand after camera off, intermittent) |
| `chromium-camera-moving` / `-empty` / `chromium-no-camera` | 1 + 1 + 1 | 3 | 0 | 0 | |
| `screenshots` / `screenshots-camera` | 11 + 2 | 13 | 0 | 0 | gallery in `e2e/screenshots/` |

New M2 coverage (spec files `m2-poses`, `m2-ui`, `m2-edit`, `m2-boards`, `m2-resilience`, `m2-fuzz`, `m2-camera`; 60 new tests on Chromium (59 on Firefox/WebKit; the load test is Chromium-only), 8 in the camera project): pose gestures (all default mappings, hold boundaries
567 ms/633 ms, stillness cancel, toast + Undo, remap via UI and `setTuning`, disabled pose, `dominantHand`), settings (every tab, persistence, reset, mirror/active-area/cursor-speed checked against the contract formula, pinch sensitivity),
tour, command palette, HUD, context/board menus, crop (non-destructive, undo, persistence, crop mode), align/distribute/match/arrange/opacity/lock, boards (create/rename/switch/delete/isolation/persistence), `.hands` export→import round trip
(items, crop, z-order, flags, image-byte hashes), PNG export (view/selection/board download + decode + non-blank), simulate-hand-with-mouse, quota-exceeded writes, bitmap eviction/re-decode, three 150-step mixed fuzz seeds
(mouse + keyboard + gestures + poses + board switches + undo/redo; invariants after every step; undo returns to the checkpoint layout), and in the camera project: `camera-timeout` (hung `getUserMedia`; stream with no frames),
muted → `camera-disconnected` → unmute recovery, tab hidden → paused → resumes, wasm fetch failure → `model-load-failed` → retry, device list, HUD numbers with the camera, consent flow.
Not testable through the contract: the error-boundary fallback has no trigger (the test only checks it never appears), and track `ended`/`muted` are simulated by dispatching events on the real track.
`--repeat-each=3` over all `m2-*` specs on Chromium: 171 pass / 6 fail (bugs 8 and 9 ×3), zero flakes.

### Numbers (M2 snapshot, `env -u CI`, real GPU, 1 worker)

| Measure | Value |
| --- | --- |
| `pushFrame` → state applied (p50 / p95 / max) | 0.0 / 0.1 / 1.0 ms |
| `pushFrame` → next paint (p50 / p95 / max) | 16.7 / 17.5 / 19.6 ms |
| Render, 100 images: camera pan / hand pan / wheel zoom | 60.0 / 60.0 / 60.0 fps, 0 frames > 33 ms; app draw cost 0.3 / 0.1 / 0.1 ms |
| Time-to-interactive (navigation commit → `whenReady`, cold cache, median of 3) | 93 ms (87 ms in-page) |
| Initial JavaScript | 3 scripts, 188.7 kB transferred (187.8 kB encoded), 613 kB decoded |
| Tracker, default (GPU, worker, `stream` driver) | 29.5 fps, 17.2 ms inference, capture → applied 13.3 ms, → drawn 19.8 ms |
| Tracker, `?delegate=cpu` | 30.0 fps, 29.7 ms, 30.1 ms, 43.0 ms |
| Tracker, `?inference=main` (GPU, `rvfc`) | 30.4 fps, 14.8 ms, 25.3 ms, 25.4 ms |
| Cursor vs contract formula, static hand / sweeping hand | 0.74 px error / 46.8 px rms (un-mirrored 578 px) |

Compared with the M1 snapshot nothing regressed: latency, fps and tracker numbers are within the run-to-run spread listed below.

---

M2 run (below, "Milestone 2") — frozen snapshot tree hash `c59574fae785`, 2026-12-10T07:17Z. The M1 sections further down were measured on `8538f048c8f7` (2026-12-10T06:43Z), which is the snapshot referred to next:

App under test: frozen snapshot `e2e/.snapshot/app` served by `scripts/snapshot.sh serve` on `:4174`.
Machine: Apple M4 Pro, macOS, Playwright 1.65.2 (Chromium new headless on the real GPU via ANGLE/Metal, Firefox 159, WebKit 27.2). The shell exports
`CI=true`, which selects software GL — every number below was run with `env -u CI` unless marked "CI mode".

## Pass / fail

| Project | Tests | Pass | Fail | Skip | Notes |
| --- | ---: | ---: | ---: | ---: | --- |
| `chromium-synthetic` | 179 | 168 | 11 | 0 | bugs 1–5 (6 axe, help focus, 2 corrupt-meta, IDB-unavailable toast, empty-state card) |
| `firefox-synthetic` | 174 | 162 | 11 | 1 | same 11; skip = touch tap (unsupported in Firefox) |
| `webkit-synthetic` | 174 | 162 | 12 | 0 | same 11 + bug 7 (unhandled IDB rejection, ephemeral context) |
| `chromium-camera` | 17 | 16 | 1 | 0 | bug 6 (stale hand after camera off; intermittent) |
| `chromium-camera-moving` | 1 | 1 | 0 | 0 | |
| `chromium-camera-empty` | 1 | 1 | 0 | 0 | |
| `chromium-no-camera` | 1 | 1 | 0 | 0 | |

Stability: `chromium-synthetic --repeat-each=3` gave 501 pass / 33 fail (the same 11 failures each time, zero flakes). Camera projects `--repeat-each=2`: all pass except the
camera-toggle test (bug 6, intermittent). Retries are disabled (`retries: 0`).

## Latency (chromium-synthetic, `perf.spec.ts`, 1 worker, 240 frames)

| Measure | p50 | p95 | max |
| --- | ---: | ---: | ---: |
| `pushFrame` → state applied (same call; `performance.now()` resolution 0.1 ms) | 0.0 ms | 0.1 ms | 0.9 ms |
| `pushFrame` → next painted frame (rAF + message after paint) | 16.7 ms | 17.4 ms | 17.8 ms |

Every pushed frame was reflected in `getState()` immediately (0 misses), and a pinch-driven item move was visible in the very next paint. Paint latency is one 60 Hz frame.

## Render performance, 100 images (chromium-synthetic, real GPU, 1 worker)

| Scenario | fps | frame p95 | frames > 33 ms | app `drawMs` (p50, own measurement) |
| --- | ---: | ---: | ---: | ---: |
| scripted camera pan, 3 s | 60.0 | 16.8 ms | 0 | 0.2 ms |
| hand-driven pan (pipeline + render, 60 Hz frames, real time) | 60.0 | 16.7 ms | 0 | 0.1 ms |
| mouse-wheel zoom (40 notches) | 60.0 | 16.8 ms | 0 | 0.1 ms |

rAF is vsync-capped at 60 Hz here, so the fps rows show "no dropped frames", and `drawMs` is the headroom number (≈ 0.1–0.2 ms of the 16.7 ms budget).
Budget (`E2E_MIN_FPS`, default 50 locally / 30 with `CI`) is met by a wide margin.

## Real camera pipeline (fake webcam, 640×480 @ 30 fps MJPEG; `tracker.*` from `getState()`, `captureToAppliedMs` from `getPerf()`)

| Configuration | `tracker.fps` | `inferenceMs` | runtime / driver | capture → applied | capture → drawn |
| --- | ---: | ---: | --- | ---: | ---: |
| default, GPU delegate (Metal) | 29.8 | 16.6 | worker / stream | 12.8 ms | 22.6 ms |
| `?delegate=cpu` | 30.0 | 29.8 | worker / stream | 30.1 ms | 36.7 ms |
| `?inference=main` (GPU) | 28.6 | 20.7 | main / rvfc | 25.5 ms | 25.6 ms |
| CI mode (software GL / SwiftShader, CPU delegate, new headless) | 19.9 | 50.2 | worker / stream | 66.7 ms | 75.4 ms |
| CI mode `?delegate=cpu` | 19.8 | 50.8 | worker / stream | 67.5 ms | 81.4 ms |
| CI mode `?inference=main` | 16.6 | 58.4 | main / rvfc | 77.3 ms | 77.5 ms |

Run-to-run spread of the GPU numbers across the four local sweeps: `inferenceMs` 11.5–16.6 (default), 10.5–21.7 (main thread), capture → applied 11.9–13.4 ms (default); the machine was shared with the
app agent's builds, so treat them as ±30 %. `latencyEstimated` was `false` in every row (the `stream`/`rvfc` drivers give true capture timestamps).
Camera-frame → cursor latency = the "capture → applied" column (the app's own p50 over its last ~90 frames).

### Cursor correctness with real frames

- Static hand (`hand.mjpeg`): measured cursor (254.8, 394.9) px vs contract formula applied to offline MediaPipe landmarks (254.2, 394.5): error 0.74 px, jitter 0.14 px; handedness equals MediaPipe's label.
- Sweeping hand (`hand-moving.mjpeg`, 6 s period): rms error vs formula 46.6 px (≈ One-Euro lag + sampling); the un-mirrored mapping fits 578 px rms, so direction (mirror) is verified; cursor x range 476 px.

## Reproducing

```sh
cd e2e
bash scripts/snapshot.sh build            # take/refresh the snapshot (serve never re-syncs)
env -u CI npx playwright test --project=chromium-synthetic
env -u CI npx playwright test --project=firefox-synthetic --project=webkit-synthetic
env -u CI npx playwright test --project=chromium-camera --project=chromium-camera-moving --project=chromium-camera-empty --project=chromium-no-camera --workers=1
node scripts/summarize.mjs                # counts + failure list from test-results/results.json
```
Metrics are appended to `e2e/metrics/metrics.jsonl` (gitignored). `node scripts/clip-truth.mjs` regenerates `assets/clip-truth.json`.
