import { beforeEach, describe, expect, it } from 'vitest';
import { cloneTuning, DEFAULT_TUNING, type Tuning } from '../tracking/tuning';
import { EdgeAutoPan } from './autopan';
import { Editor } from './editor';
import { MotionFit } from './motionFit';
import { clampCentre, RADIAL_RADIUS, RadialMenu, type RadialHost, rotateDetent, type SliceKind, sliceAt } from './radial';

const DEG = Math.PI / 180;

describe('radial geometry (§12.4.2)', () => {
  it('maps directions to slices clockwise from up, nothing inside the dead zone', () => {
    expect(sliceAt(0, -10, 8, -1, 28)).toBe(-1);
    expect(sliceAt(0, -80, 8, -1, 28)).toBe(0);
    expect(sliceAt(80, 0, 8, -1, 28)).toBe(2);
    expect(sliceAt(0, 80, 8, -1, 28)).toBe(4);
    expect(sliceAt(-80, 0, 8, -1, 28)).toBe(6);
    expect(sliceAt(-57, -57, 8, -1, 28)).toBe(7);
  });

  it('keeps the highlighted slice until π/N + 8° from its centre', () => {
    const at = (deg: number, cur: number) => sliceAt(Math.sin(deg * DEG) * 80, -Math.cos(deg * DEG) * 80, 8, cur, 28);
    expect(at(25, -1)).toBe(1); // past the 22.5° border
    expect(at(25, 0)).toBe(0); // hysteresis keeps slice 0
    expect(at(30, 0)).toBe(0);
    expect(at(31, 0)).toBe(1);
    // Level 2 (N = 4): 45° + 8°.
    const at4 = (deg: number, cur: number) => sliceAt(Math.sin(deg * DEG) * 80, -Math.cos(deg * DEG) * 80, 4, cur, 28);
    expect(at4(52, 0)).toBe(0);
    expect(at4(54, 0)).toBe(1);
  });

  it('clamps the drawn centre so radius + 8 px stays inside, and centres on tiny viewports', () => {
    expect(clampCentre(10, 1000)).toBe(RADIAL_RADIUS + 8);
    expect(clampCentre(995, 1000)).toBe(1000 - RADIAL_RADIUS - 8);
    expect(clampCentre(500, 1000)).toBe(500);
    expect(clampCentre(10, 200)).toBe(100);
  });

  it('rotation detents snap within ±3° of a 15° multiple', () => {
    expect(rotateDetent(28 * DEG) / DEG).toBeCloseTo(30, 9);
    expect(rotateDetent(20 * DEG) / DEG).toBeCloseTo(20, 9);
    expect(rotateDetent(-46 * DEG) / DEG).toBeCloseTo(-45, 9);
  });
});

describe('RadialMenu (mouse / keyboard semantics)', () => {
  let tuning: Tuning;
  let editor: Editor;
  let menu: RadialMenu;
  let ran: string[];
  let id: string;
  const S = (sid: string, kind: SliceKind = 'command') => ({ id: sid, label: sid, kind, enabled: sid !== 'redo' });
  const host: RadialHost = {
    slices: (context, parent) =>
      context === 'item'
        ? [S('more', 'submenu'), S('rotate', 'scrub'), S('front'), S('scale', 'scrub'), S('delete'), S('duplicate'), S('back'), S('opacity', 'scrub')]
        : parent === 'add'
          ? [S('samples'), S('paste'), S('add-files'), S('add-url')]
          : [S('fit'), S('zoom', 'scrub'), S('redo'), S('select-area', 'drag'), S('add', 'submenu'), S('arrange-all'), S('undo'), S('more', 'submenu')],
    run: (sid) => ran.push(sid),
  };

  beforeEach(() => {
    tuning = cloneTuning(DEFAULT_TUNING);
    editor = new Editor();
    editor.setViewport(1000, 800);
    editor.camera.set(0, 0, 1);
    id = editor.addImages([{ src: 'a', width: 100, height: 100 }], { x: 500, y: 400 })[0]!;
    menu = new RadialMenu(editor, tuning);
    menu.host = host;
    ran = [];
  });

  it('mouse release runs the highlighted command; disabled slices never run', () => {
    menu.open('canvas', [], 'mouse', 500, 400);
    menu.point(500, 320, 0); // ↑ fit
    expect(menu.release(500, 320)).toBe('ran');
    expect(ran).toEqual(['fit']);
    menu.open('canvas', [], 'mouse', 500, 400);
    menu.point(580, 400, 0); // → redo (disabled)
    expect(menu.release(580, 400)).toBe('closed');
    expect(ran).toEqual(['fit']);
  });

  it('mouse push engages scrub / submenu / drag; escape only past escapePx on commands', () => {
    menu.open('item', [id], 'mouse', 500, 400);
    expect(menu.point(500 + 70, 400 + 70, 0)).toBe('scrub'); // ↘ scale, |v| ≈ 99 ≥ pushPx
    expect(menu.phase).toBe('scrubbing');
    menu.point(500 + 170, 400 + 70, 0);
    expect(editor.board.get(id)!.scale).toBeCloseTo(Math.exp(100 * 0.004), 6);
    menu.close(false); // Esc: cancelled
    expect(editor.board.get(id)!.scale).toBe(1);
    expect(editor.history.undoLabel).toBe('Add image');

    menu.open('canvas', [], 'mouse', 500, 400);
    expect(menu.point(500, 500, 0)).toBe('level'); // ↓ add, pushed
    expect(menu.level).toBe(2);
    expect(menu.parent).toBe('add');

    menu.open('canvas', [], 'mouse', 500, 400);
    expect(menu.point(570, 470, 0)).toBe('marquee'); // ↘ select-area
    expect(menu.isOpen).toBe(false);
    expect(menu.dragOrigin).toEqual({ x: 500, y: 400 });

    menu.open('canvas', [], 'mouse', 500, 400);
    expect(menu.point(500, 190, 0)).toBe('escape'); // ↑ fit is a command: escape at 210 px
  });

  it('mouse release in the dead zone or on a submenu enters the click phase', () => {
    menu.open('canvas', [], 'mouse', 500, 400);
    expect(menu.release(505, 400)).toBe('click');
    expect(menu.phase).toBe('click');
    menu.open('canvas', [], 'mouse', 500, 400);
    menu.point(500, 460, 0);
    expect(menu.release(500, 460)).toBe('click');
    expect(menu.level).toBe(2);
    expect(menu.originY).toBe(460); // centred at the release point
  });

  it('keyboard: arrows step clockwise / back, digits pick, Enter runs, Backspace goes up a level', () => {
    menu.open('canvas', [], 'keyboard', 500, 400);
    expect(menu.phase).toBe('click');
    menu.key('ArrowRight', false);
    expect(menu.highlightedSlice?.id).toBe('redo'); // nothing highlighted → nearest to →
    menu.key('ArrowRight', false);
    expect(menu.highlightedSlice?.id).toBe('select-area');
    menu.key('ArrowLeft', false);
    menu.key('ArrowLeft', false);
    expect(menu.highlightedSlice?.id).toBe('zoom');
    menu.key('5', false);
    menu.key('Enter', false);
    expect(menu.level).toBe(2);
    menu.key('Backspace', false);
    expect(menu.level).toBe(1);
    menu.key('1', false);
    menu.key('Enter', false);
    expect(ran).toEqual(['fit']);
    expect(menu.isOpen).toBe(false);
  });

  it('a latched scrub adjusts with keys and commits one undo step; Esc restores', () => {
    menu.open('item', [id], 'keyboard', 500, 400);
    expect(menu.activate('opacity')).toBe('latched');
    menu.key('ArrowLeft', false);
    menu.key('ArrowLeft', true);
    expect(editor.board.get(id)!.opacity).toBeCloseTo(0.94, 9);
    menu.key('Enter', false);
    expect(menu.isOpen).toBe(false);
    expect(editor.history.undoLabel).toBe('Opacity');

    menu.open('item', [id], 'keyboard', 500, 400);
    menu.activate('rotate');
    menu.key('ArrowRight', false);
    expect(editor.board.get(id)!.rotation).toBeCloseTo(15 * DEG, 9);
    menu.key('Escape', false);
    expect(editor.board.get(id)!.rotation).toBe(0);
    expect(editor.history.undoLabel).toBe('Opacity');
  });

  it('a latched drag continues from the current value; zoom keeps the world point under the centre', () => {
    menu.open('canvas', [], 'keyboard', 500, 400);
    menu.activate('zoom');
    menu.beginLatchedDrag(300, 300, 0, 'mouse');
    menu.point(400, 300, 0);
    expect(editor.camera.zoom).toBeCloseTo(Math.exp(0.5), 6);
    // The world point under the centre (500, 400) stays put.
    expect(500 / editor.camera.zoom + editor.camera.x).toBeCloseTo(500, 6);
    expect(400 / editor.camera.zoom + editor.camera.y).toBeCloseTo(400, 6);
    expect(menu.release(400, 300)).toBe('ran');
    expect(menu.isOpen).toBe(false);
  });

  it('hand rotate scrub follows the unwrapped twist with detents', () => {
    menu.open('item', [id], 'hand', 500, 400);
    // Arm "rotate" (↗) by dwelling.
    menu.point(557, 343, 0, 3.1);
    menu.point(557, 343, tuning.radial.armMs, 3.1);
    expect(menu.phase).toBe('scrubbing');
    expect(menu.scrubInput).toBe('twist');
    menu.point(557, 343, 400, -3.1); // crossed ±π: +0.083 rad, not −6.2
    expect(editor.board.get(id)!.rotation).toBeCloseTo(2 * Math.PI - 6.2, 6);
    menu.point(557, 343, 500, 3.1 + 29 * DEG);
    expect(editor.board.get(id)!.rotation).toBeCloseTo(30 * DEG, 6);
  });
});

describe('MotionFit (§12.5 release velocity)', () => {
  it('fits the slope over the last 100 ms and reports 0 for a hand that stopped', () => {
    const f = new MotionFit();
    const v = { x: 0, y: 0 };
    for (let i = 0; i <= 10; i++) f.add(i * 33, i * 50 + (i % 2 ? 3 : -3), 0); // 1.5 px/ms with jitter
    f.velocity(330, v);
    expect(v.x).toBeGreaterThan(1.3);
    expect(v.x).toBeLessThan(1.7);
    for (let i = 11; i <= 14; i++) f.add(i * 33, 500.5, 0);
    f.velocity(14 * 33, v);
    expect(v.x).toBe(0);
  });

  it('needs three samples spanning 30 ms', () => {
    const f = new MotionFit();
    const v = { x: 0, y: 0 };
    f.add(0, 0, 0);
    f.add(33, 50, 0);
    f.velocity(33, v);
    expect(v.x).toBe(0);
  });
});

describe('EdgeAutoPan (§12.7.3)', () => {
  it('arms after 24 px of travel and delayMs in the zone; speed = max · ((Z − d) / Z)²', () => {
    const a = new EdgeAutoPan();
    a.reset(500, 400, 1000, 800, 64);
    expect(a.update(990, 400, 0, 1000, 800, 64, 1500, 120)).toBe(false); // just entered
    expect(a.update(990, 400, 100, 1000, 800, 64, 1500, 120)).toBe(false);
    expect(a.update(990, 400, 130, 1000, 800, 64, 1500, 120)).toBe(true);
    const d = 1000 - 1 - 990;
    expect(a.vx).toBeCloseTo(1500 * ((64 - d) / 64) ** 2, 9);
    expect(a.vy).toBe(0);
    a.update(10, 400, 200, 1000, 800, 64, 1500, 120); // left zone: re-arms with its own delay
    expect(a.vx).toBe(0);
  });

  it('a drag that starts inside a zone must travel 24 px toward the edge first', () => {
    const a = new EdgeAutoPan();
    a.reset(990, 400, 1000, 800, 64);
    a.update(990, 400, 0, 1000, 800, 64, 1500, 0);
    expect(a.update(990, 430, 500, 1000, 800, 64, 1500, 0)).toBe(false); // travelled, but not toward the edge
    expect(a.update(998, 430, 600, 1000, 800, 64, 1500, 0)).toBe(false); // 8 px toward it
    a.reset(970, 400, 1000, 800, 64);
    expect(a.update(996, 400, 0, 1000, 800, 64, 1500, 0)).toBe(true); // 26 px toward it
  });
});
