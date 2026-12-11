import type { Tuning } from './tuning';

/**
 * Test helper: turns off the real-hand debounces of docs/TEST_API.md §12 (new tracks may pinch at
 * once, a second pinch joins on its engage frame, one grace for all hands, no regrab) and the
 * hold / double-pinch / edge gestures (radial hold, double pinch, auto-pan), so unit tests written
 * against the pre-§12 timings keep exercising exactly what they were written for. Tests of the new
 * behaviour use the defaults.
 */
export function legacyTiming(t: Tuning): Tuning {
  t.pinch.minTrackMs = 0;
  t.twoHand.joinMs = 0;
  t.twoHand.minTrackMs = 0;
  t.pinchLostGraceMs = t.lostGraceMs;
  t.regrab.enabled = false;
  t.radial.enabled = false;
  t.doublePinch.enabled = false;
  t.autoPan.enabled = false;
  return t;
}
