# E2E results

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
