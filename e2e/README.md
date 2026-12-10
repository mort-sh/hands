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
- Retries are off on purpose; a flaky test is a bug to diagnose. App defects found by the suite go to `BUGS.md` (never "fixed" by loosening an assertion).
- Snapping is on by default in the app. `app.open()` therefore turns it off right after boot (`setTuning({ snap: { enabled: false } })`) so geometry tests measure raw positions; pass `open({ snap: true })` to enable it explicitly or `open({ snap: 'default' })` to leave the app default.

## Assets

`assets/images/*` are committed. `assets/source-hand.jpg`, `assets/*.mjpeg` (fake-camera clips) and `screenshots/16-camera-preview-skeleton.png` are generated and gitignored; regenerate them with:

```sh
node scripts/make-assets.mjs [--force]             # images, source-hand.jpg (downloaded once, needs network) and the .mjpeg clips (needs ffmpeg + Playwright Chromium)
npx playwright test --project=screenshots           # re-creates the screenshots, including 16-camera-preview-skeleton.png
node scripts/verify-clips.mjs                       # optional: sanity-check the generated clips
```
