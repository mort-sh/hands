# Screenshot review notes

Captured with `env -u CI npx playwright test --project=screenshots --project=screenshots-camera` (Chromium, 1440×900 @2x, 1024×640 for `15*`) against snapshot tree hash `df0ab2d27070`. All 23 images re-viewed.

## Fixed since the previous gallery
- Everything listed fixed last round still holds (single Retry and no empty PiP in `17`, help sheet fits with "Move the cursor", per-tab settings titles, selection bar above the selection and clear of handles in `02/03b/15/15b`).
- **Consent (`06`)**: new copy ("…by pressing ⎵C⎵ or with the camera button in the toolbar."); the stray gap before the full stop is gone.
- **Backtick keycap (`09`, `13`, `15c`)**: now drawn as a stroke (still a tiny glyph, but clearly a key).
- **Settings → Camera (`07-settings-camera`)**: "Camera on" now has a reason hint ("Off: synthetic test input drives the hands in this session.") and the footer explains the model ("it loads when the camera turns on").
- **Settings → Tracking (`07-settings-tracking`)**: "Smooth between camera frames" is OFF by default and says so; the tab body now scrolls (the last row, "Active area", is cut by the edge fade at 1440×900 — it is a scroll region, not clipping).
- **Focus rings**: ring on "Board" in `14`, on the close button in `09` and on "Turn on camera" in `06` are keyboard-modality rings (the script reaches those states with Esc / `?` / `C`).

## Still slightly off (cosmetic)
- The "Active area" row at the bottom of the Tracking tab is half hidden under the fade until scrolled; with the added height of the smoothing hint the tab no longer fits at 1440×900.
- The two sample sets in the gallery boards are laid out at different scales (artefact of adding samples twice).

## Fine
Empty state, selection handles/bar (also 12 images at 1024×640), two-hand cursors, pose ring, palette with keycaps, tour card, HUD with the "Frame smoothing" row, context menu, crop bar, board menu, camera preview with skeleton and "Tracking 30 fps" pill. No contrast problems seen.
