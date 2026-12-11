# Hands — end-to-end suite

Playwright specs for the Hands webapp. The contract they assert is `docs/TEST_API.md` (`window.__hands`, `data-testid`s, gesture/snapping/pinch semantics).

## Running

The suite never builds from the live working tree. It builds and serves a frozen snapshot of the repo:

```sh
cd e2e
bash scripts/snapshot.sh build      # rsync the repo into e2e/.snapshot/app and build it
npx playwright test                 # serves the snapshot on :4174 (scripts/snapshot.sh serve) and runs every project
npx playwright test --project=chromium-synthetic tests/m4-snap.spec.ts
npx playwright test --project=screenshots      # design-review gallery → e2e/screenshots/
npx tsc --noEmit                    # typecheck the suite
```

- Use port 4174 only (4173/5173 belong to the app / dev server). Set `E2E_PORT` to change it, `E2E_REUSE=1` to reuse a running snapshot server.
- Run with `env -u CI` locally: `CI=true` switches Chromium to software GL (SwiftShader), which stalls the fake camera.
- §12 hand features (hand-operates-chrome, radial menu, kinetic pan, edge auto-pan, double pinch, drag dock, regrab, 100 ms new-track rule, two-hand join debounce) are forced OFF by `app.open()` for specs whose subject is something else (`hand: 'legacy'`, the default; see `HAND_LEGACY` in `lib/fixtures.ts`). Use `open({ hand: 'default' })` for product defaults (all `m5-*` specs, fuzz). If a test opens twice and needs defaults the second time, clear `localStorage` first (the legacy patch is persisted).
- `SPEC_GAPS.md` = contract sentences the specs had to interpret (goes back to the app engineer).
- Retries are off on purpose; a flaky test is a bug to diagnose. App defects found by the suite go to `BUGS.md` (never "fixed" by loosening an assertion).
- Snapping is on by default in the app. `app.open()` therefore turns it off right after boot (`setTuning({ snap: { enabled: false } })`) so geometry tests measure raw positions; pass `open({ snap: true })` to enable it explicitly or `open({ snap: 'default' })` to leave the app default.

## Assets

`assets/images/*` are committed. `assets/source-hand.jpg`, `assets/*.mjpeg` (fake-camera clips) and `screenshots/16-camera-preview-skeleton.png` are generated and gitignored; regenerate them with:

```sh
node scripts/make-assets.mjs [--force]             # images, source-hand.jpg (downloaded once, needs network) and the .mjpeg clips (needs ffmpeg + Playwright Chromium)
npx playwright test --project=screenshots           # re-creates the screenshots, including 16-camera-preview-skeleton.png
node scripts/verify-clips.mjs                       # optional: sanity-check the generated clips
```
- Tests titled `M3: …` encode §12.9.1 (drag dock), §12.9.2 (dwell), §12.9.4 (crop by hand) and the Help / Tutorial / Coach rows of §12.13; they fail on an M2 build by design (`-g "M3:"` runs only them, `--grep-invert "M3:"` excludes them) and are not edited to pass.
- Disk-friendly runs: videos are off unless `E2E_VIDEO=1`; for a broad run use `--trace=off --reporter=json,line`, then re-run a single failing test with `--trace=on` (≈ 0.3 MB) and copy `trace.zip` into `failure-traces/<name>/`. A failure showing `ENOSPC` / "no space left" / a browser that failed to launch is an environment failure: re-run it, never log it as an app bug.
- `tests/ab-camera.spec.ts` / `ab-synthetic.spec.ts` are the same-session A/B latency harness (only run with `AB_RUN=1`; `E2E_SNAP_DIR=<dir>` makes `scripts/snapshot.sh serve` serve another build, e.g. `.snapshot/baseline` = read-only `git archive 34a8b51`). See RESULTS.md "Same-session A/B".
