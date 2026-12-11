import { describe, expect, it } from 'vitest';
import { rectDist } from '../engine/math';
import { MAGNET_HOLD_FACTOR, MAGNET_SWITCH_PX, mayTakeOver, type OwnerCandidate, pickOwner, pickTarget } from './handUi';

describe('UI-pointer ownership (§12.2.3, bug 15)', () => {
  const hand = (id: number, handedness: 'Left' | 'Right', overChrome = true): OwnerCandidate => ({ id, handedness, active: true, overChrome });

  it('arrival: a free pointer goes to the lower track id (either), or to the dominant hand', () => {
    const r = hand(1, 'Right');
    const l = hand(2, 'Left');
    expect(pickOwner(null, [l, r], 'either')).toBe(r);
    expect(pickOwner(null, [r, l], 'Left')).toBe(l);
    expect(pickOwner(null, [hand(1, 'Right', false), l], 'Right')).toBe(l); // the dominant hand is not over chrome
  });

  it('either: the owner keeps the pointer while it stays over the chrome; a second hand drifting in never steals it', () => {
    const r = hand(1, 'Right');
    const l = hand(2, 'Left');
    expect(pickOwner(l, [r, l], 'either')).toBe(l);
  });

  it('a set dominant hand takes over as soon as it is over the chrome, also after the setting changes', () => {
    const r = hand(1, 'Right');
    const l = hand(2, 'Left');
    expect(pickOwner(l, [r, l], 'Right')).toBe(r);
    expect(pickOwner(r, [r, l], 'Left')).toBe(l);
    expect(pickOwner(r, [r, l], 'either')).toBe(r); // back to either: no flip
  });

  it('the owner leaving the chrome (or lost, or gone) frees the pointer for the other hand', () => {
    const r = hand(1, 'Right', false);
    const l = hand(2, 'Left');
    expect(pickOwner(r, [r, l], 'either')).toBe(l);
    expect(pickOwner({ ...hand(1, 'Right'), active: false }, [l], 'either')).toBe(l);
    const off = hand(2, 'Left', false);
    expect(pickOwner(off, [hand(1, 'Right', false), off], 'either')).toBeNull();
  });

  it('hand-over by pinching: the other hand takes the pointer unless the owner is the set dominant hand', () => {
    const r = hand(1, 'Right');
    const l = hand(2, 'Left');
    expect(mayTakeOver(r, l, 'either')).toBe(true);
    expect(mayTakeOver(r, l, 'Right')).toBe(true);
    expect(mayTakeOver(l, r, 'Right')).toBe(false);
    expect(mayTakeOver(l, l, 'either')).toBe(false); // already the owner
  });
});

describe('hand UI magnet (§12.2.3)', () => {
  const M = 24;

  it('an exact hit always wins', () => {
    expect(pickTarget(-1, Infinity, 3, 5, 2, M)).toBe(3);
    expect(pickTarget(5, 10, 3, 5, 10, M)).toBe(3);
  });

  it('acquires the nearest control within the magnet radius only', () => {
    expect(pickTarget(-1, Infinity, -1, 2, M, M)).toBe(2);
    expect(pickTarget(-1, Infinity, -1, 2, M + 0.1, M)).toBe(-1);
  });

  it('keeps the current target up to 1.5 × the radius (no flicker between neighbours)', () => {
    expect(pickTarget(1, M * MAGNET_HOLD_FACTOR, -1, 2, M + 1, M)).toBe(1);
    expect(pickTarget(1, M * MAGNET_HOLD_FACTOR + 0.1, -1, -1, Infinity, M)).toBe(-1);
    // A neighbour must be within the radius AND clearly nearer to take over.
    expect(pickTarget(1, 20, -1, 2, 20 - MAGNET_SWITCH_PX + 0.5, M)).toBe(1);
    expect(pickTarget(1, 20, -1, 2, 20 - MAGNET_SWITCH_PX, M)).toBe(2);
  });

  it('jitter around the midline between two buttons does not alternate the target', () => {
    // Two 32 px buttons 8 px apart; the cursor wobbles ±3 px around the gap's middle.
    const a = [0, 0, 32, 32];
    const b = [40, 0, 72, 32];
    let cur = -1;
    let curD = Infinity;
    const seen = new Set<number>();
    for (let i = 0; i < 40; i++) {
      const x = 36 + (i % 2 ? 3 : -3);
      const da = rectDist(x, 16, a[0]!, a[1]!, a[2]!, a[3]!);
      const db = rectDist(x, 16, b[0]!, b[1]!, b[2]!, b[3]!);
      const near = da <= db ? 0 : 1;
      const curDist = cur === 0 ? da : cur === 1 ? db : Infinity;
      cur = pickTarget(cur, curDist, -1, near, Math.min(da, db), M);
      curD = curDist;
      if (i > 0) seen.add(cur);
    }
    expect(seen.size).toBe(1);
    expect(curD).toBeLessThan(M);
  });

  it('point-to-rect distance', () => {
    expect(rectDist(5, 5, 0, 0, 10, 10)).toBe(0);
    expect(rectDist(13, 5, 0, 0, 10, 10)).toBe(3);
    expect(rectDist(13, 14, 0, 0, 10, 10)).toBe(5);
  });
});
