# Screenshot review notes

Captured with `env -u CI npx playwright test --project=screenshots --project=screenshots-camera` (Chromium, 1440×900 @2x, 1024×640 for `15*`) against snapshot tree hash `df0ab2d27070`. All 23 images re-viewed.

## Round 5 (polish round) — tree hash `464b7490d19f`
Re-viewed `17`, `18`, `19`.
- **17 tutorial tab**: the previously weak illustrations are better: card 3's ring is now drawn on the fingertip, card 6 shows a clearly visible progress ring, card 7 shows a pink guide line beside the two boxes. Layout unchanged (7 cards, 2 columns, tour button top right, no scrolling).
- **18 snap guide**: now clearly visible — a pink (`#ff4fc3`) vertical line with end caps runs past both the yellow and the red item (≈14 px beyond), drawn above the selection outline and handles instead of vanishing behind them. This closes last round's "guide is easy to miss" note.
- **19 equal spacing**: both gap indicators are pink with end ticks and readable on the dark board; the centre-alignment guide is now the same pink and extends past the red and green items. It still crosses the image labels (expected), but the two hues no longer compete.
- Nothing clipped or overlapping in these three.

## Round 4 (snapping, pinch v2, tutorial) — tree hash `6a0079da273d`
Viewed: `17-tutorial-tab`, `18-snap-guides`, `19-snap-equal-spacing`, `20-settings-pinch-meter`, `21-perf-hud-pinch`, `09-help-sheet`, `07-settings-tracking`.
- **17 / 09 tutorial tab**: opens by default, 7 numbered cards in a 2-column grid, "Start the interactive tour" button top right, keycaps render (⌘ V, C, ⇧ S). Fits the 1440×900 sheet without scrolling. Illustrations are small dark tiles; the hand glyphs in cards 3 and 6 are low-contrast (thin grey strokes on near-black) and the pose ring in 6 is barely visible in the static frame.
- **18 snap guides**: after snapping the red item's left edge to the yellow one, the alignment guide is only visible as a thin 1 px line above the red item (and ~6 px past its bottom). Along the shared edge it coincides with the selection outline (same accent colour) and the red image, so the guide is easy to miss — consider drawing guides above the selection outline or in a distinct hue (the spacing indicators already use pink).
- **19 equal spacing**: both gaps show pink segments with end ticks, drawn off-centre (70 %) as documented; they are thin and low-contrast on the dark board but readable. The centre-alignment line (blue) crosses the whole board through the image labels; correct, slightly noisy.
- **20 / 07 pinch meter**: the two sliders and the live meter read clearly. With a pinching hand: `Right · index 0.05 Pinched` with markers at 0.12 (contact 0.05 + release 0.07) and 0.22 (engage); `Right · middle 0.94 Open` — the bar is clipped at the 0.6 scale, which is fine. With no hand (`07`) the placeholder explains how to get a reading. The row labels, values and "Pinched"/"Open" align on a common grid.
- **21 HUD**: `Pinch ratio  R 0.05 · pinched` sits between Frame smoothing and Board redraws; right-aligned, no truncation.
- Nothing overlaps or clips in these seven images; the only cosmetic items are the low-contrast illustrations and guide visibility above.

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
