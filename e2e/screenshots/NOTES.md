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

## Round 7 (M1–M3 closing) — tree hash `e4476d7bc409`
Captured at 1440×900 @2x (`--project=screenshots --project=screenshots-camera`, 29 passed). Every image below was opened and looked at. Honest findings, most important first:

- **`22b-hand-toolbar-pressed.png`** — the pressed state replaces the Fit icon with a solid blue disc (the cursor dot sits exactly on the icon) and the focus ring is noticeably thicker than the hover ring. You can no longer tell *which* button is pressed, only that one is. Consider a smaller cursor dot while pressing, or draw it off-centre.
- **`22a-hand-toolbar-hover.png`** — two things stack under the toolbar: the Radix tooltip ("Fit all  F") above and the first-use hint "Pinch to press" **below** the toolbar, whose baseline is ~7 px from the bottom edge of the viewport (not clipped at 1440×900, would be on a shorter window). The hint text is small (~11 px) and white on the dark canvas: legible here, but it is a canvas glyph with no pill behind it.
- **`25b-drag-dock-armed.png`** — the cursor ring + dot sit on the Delete trash icon and the "Move" cursor hint is drawn on top of the "Delete" label ("Move" over "Delete"). The armed state is clear (blue outline) but the label the user needs is obscured by their own cursor. The dock is translucent over the dragged green image: label contrast holds.
- **`23b-radial-canvas.png`** and **`23a-radial-item.png`** — the arm-progress arc and cursor dot are drawn over the highlighted chip: in 23b the label "Fit all" is partly covered by the cursor arc. The menu disc is semi-transparent: over the green image the big "GREEN" word shows through next to the centre label (a little noisy, text stays readable). The disabled chip ("Redo") is legible but very faint.
- **`23c-radial-scrub-opacity.png`** and **`30a-radial-over-light-image.png`** (scrub over a **yellow** image) — while scrubbing, the chips disappear and only the cursor + "‹ ›" arrows + a dark "Opacity 100 %" pill remain. The pill is fine on light and dark images. The cursor (grey ring, pale-blue dot) and the pale-blue "‹ ›" arrows are **low contrast on yellow** — easy to lose.
- **`30b-move-hint-over-light-image.png`** — the "Move" hint (white with a dark halo, ~10 px) is readable on yellow but tiny; the grey-blue cursor ring is again weak on a light image. Dark-background shots are all fine.
- **`29b-hint-pinch-and-hold-for-menu.png`** — the hint itself is clear (ring + one line under it) but the screenshot also shows a **stale "Fit all F" tooltip** above the toolbar left over from the earlier hover (the hand was dropped and re-appeared elsewhere). Not reproduced with a DOM probe (the probe could not find the tooltip node at all), so no bug is logged; worth checking by eye in the live app.
- **`24-select-mode-chip.png`** — the chip sits at `top: 72px`, under the selection bar with ~10 px gap; "Selecting — pinch images to add or remove; pinch empty space to finish   2 selected  [Done]" is long but not clipped. Hierarchy is fine; "2 selected" duplicates the bar's "2 images".
- **`26a/b/c-tutorial-*.png`** — "Nine steps" copy and cards 5 ("Use the buttons") and 6 ("Hold for the menu") fit the grid; illustrations match the existing style. The Tutorial tab shows a thick white focus ring on first open (keyboard-modality ring on a mouse-less open) — heavy compared with the rest.
- **`27d/27e-settings-*-fine-tuning.png`** — the quiet "FINE-TUNING" group is well separated (small caps label, one-line intro, hairline rows); sliders and value labels align with the rest of the dialog. The first line of the previous row is cut by the scroll fade under the tabs (expected).
- **`28a/28b-coach-*.png`, `22c`, `27a-c`, `29a`** — no clipping or overlap found.

## Round 8 (final polish round) — tree hash `2774caab432f`
Regenerated at 1440×900 @2x (30 passed). Verdicts on the five issues of round 7, from the new images at full size:

1. **Cursor hiding the pressed icon (`22b`) — FIXED.** The cursor is now drawn ~7 px outside the control (a dot just under the toolbar); the Fit icon is fully visible inside the thick pressed ring.
2. **Hint / cursor covering the dock label (`25b`) — FIXED.** The armed dock shows "Delete" in a dark pill *above* the cursor; the dock's own "Delete" label is unobstructed and the cursor dot sits above the island edge.
3. **Arming arc covering the chip label (`23b`, `23c`, `30d`) — FIXED.** Nothing is drawn at the cursor; the arming outline fills around the chip itself and "Fit all" / "Duplicate" stay readable the whole time. Cursor dot is small and dark-outlined at the chip edge.
4. **Stale tooltip (`29b`) — FIXED.** The screenshot after the hand left the toolbar has no "Fit all F" tooltip (and `m5-hand-ui` now has regression tests: hand leaves to canvas, hand vanishes, hand clicks then leaves).
5. **Low contrast on yellow (`30a`, `30b`, `30c`, `30d`) — FIXED for the cursor and hints, one nit.** The cursor ring/dot has a dark outline and reads clearly on yellow; the "Move" and "Opacity 100 %" pills are dark with white 13 px text; the scrub arrows are outlined and legible. Nit: disabled chips ("To back", "To front" in `30d`) are very faint on the dark menu disc over yellow — they are readable only if you know they are there.

New observations:
- **`22a-hand-toolbar-hover.png` — NEW overlap (not fixed):** the first-use hint pill "Pinch to press" is drawn directly over the Radix tooltip ("Fit all  F"); only a sliver of the white tooltip shows above the pill. Both sit centred over the button. Pick one (tooltip is redundant for a hand that has not learned the press yet) or offset the hint.
- `30c-radial-chips-over-light-image.png` (new, chips only, nothing highlighted) and `30d` (arming Duplicate, outline ~half-filled) are the radial-over-light-image shots asked for: the dark translucent disc keeps label contrast on yellow; the disc's edge against the light image is clean.
- `29b`: the hint is a proper backed pill now; legible.

## Round 9 (release snapshot) — tree hash `7d80bf7c153b`
- **`22a-hand-toolbar-hover.png` — hint vs tooltip FIXED, new trade-off.** The "Pinch to press" pill is now beside the Fit button (right, vertically centred) and no longer touches the "Fit all F" tooltip (clear gap above). **But it covers the neighbouring buttons**: the pill spans roughly x 862–978 (1568-wide view), i.e. it sits on top of the camera, pause and help buttons of the bottom toolbar, hiding them while the hint is up. A user aiming at the camera/pause/help buttons next to Fit will see them hidden behind the hint. The hint is first-use only, but placing it *left* when the right side has neighbours (or above/below clear of the tooltip) would avoid this.
- **`22d-hand-topbar-hover.png` (new)** — hand over the Board menu: ring on the control, dot below it, hint pill to the right with a clear gap; it overlaps nothing (the selection bar starts further right). This is the placement working as intended.
