import type { Page } from '@playwright/test'
import { makeRawHand, rawFrame, type RawHandOptions } from './raw-hand'
import type { AppState, Camera, Handedness, HandSpec, PinchMeterFinger, Pose, RawFrame, SyntheticFrame } from './types'

export interface Pt { x: number; y: number }
export type Easing = 'linear' | 'smooth'

export interface HandDriverOptions {
  /** synthetic frame rate (timestamps advance 1000/fps per frame) */
  fps?: number
  /** first timestamp (ms). Must be > any timestamp already seen by the page. */
  startT?: number
  /** pace pushes in wall-clock time instead of as fast as the event loop allows */
  realtime?: boolean
  /** gaussian-ish positional noise (px) added to every pushed hand, seeded */
  jitterPx?: number
  seed?: number
  /** frames to hold pose transitions (debounce) */
  poseHoldFrames?: number
}

export interface TraceSample {
  t: number
  mode: string
  pinching: boolean[]
  poses: string[]
  cursors: Array<{ x: number; y: number }>
  selection: number
  canUndo: boolean
}

/** One raw frame of rawPinchTrace: thumb–finger gap `ratio` (× palm length), optional whole-hand translation and frame gap. */
export interface PinchStep {
  ratio: number
  /** whole-hand translation this frame, normalised camera units (raw cursor speed ≈ |dx|·1600 px per frame gap at the defaults) */
  dx?: number
  dy?: number
  /** ms since the previous frame (default: the driver's frame time) */
  dt?: number
}
export interface PinchTraceFrame {
  pinching: boolean
  middlePinching: boolean
  index: PinchMeterFinger
  middle: PinchMeterFinger
  cursor: { x: number; y: number }
  rawCursor: { x: number; y: number }
  mode: string
}
/** A non-frame step for playStates(): things that happen between two hand frames (wheel zoom, camera set, manual-clock motion). */
export type StepOp =
  | { op: 'wheel'; at: Pt; deltaY: number; ctrlKey?: boolean }
  | { op: 'camera'; camera: Partial<Camera> }
  | { op: 'advance'; ms: number }
export type Step = SyntheticFrame | StepOp

export interface HandOpts { hand?: Handedness }
export interface MoveOpts extends HandOpts { ms?: number; easing?: Easing; size?: number; rotation?: number }

const lerp = (a: number, b: number, k: number) => a + (b - a) * k
const ease = (k: number, e: Easing) => (e === 'smooth' ? k * k * (3 - 2 * k) : k)

/** mulberry32 */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Scripts hand-gesture timelines through `window.__hands.pushFrame` at a fixed synthetic frame rate with explicit,
 * monotonic timestamps. Every public method builds its frames then plays them in ONE page round-trip, so gesture timing
 * depends only on the timestamps, not on Playwright latency.
 */
export class HandDriver {
  readonly frameMs: number
  private clock: number
  private readonly hands = new Map<Handedness, HandSpec>()
  private rand: () => number
  jitterPx: number
  realtime: boolean
  poseHoldFrames: number
  framesPushed = 0

  constructor(private readonly page: Page, opts: HandDriverOptions = {}) {
    this.frameMs = 1000 / (opts.fps ?? 30)
    this.clock = opts.startT ?? 1000
    this.jitterPx = opts.jitterPx ?? 0
    this.realtime = opts.realtime ?? false
    this.poseHoldFrames = opts.poseHoldFrames ?? 3
    this.rand = rng(opts.seed ?? 1)
  }

  /** current synthetic clock (ms) */
  get t() { return this.clock }
  /** last known spec for a hand, or undefined when absent */
  hand(h: Handedness = 'Right'): Readonly<HandSpec> | undefined { return this.hands.get(h) }
  position(h: Handedness = 'Right'): Pt {
    const s = this.hands.get(h)
    if (!s) throw new Error(`${h} hand is not present; call move()/show() first`)
    return { x: s.x, y: s.y }
  }
  setJitter(px: number, seed?: number) { this.jitterPx = px; if (seed !== undefined) this.rand = rng(seed) }

  // ---------- low level ----------
  private noise() { return this.jitterPx ? (this.rand() + this.rand() + this.rand() - 1.5) * (2 / 1.5) * this.jitterPx : 0 }

  private snapshot(): SyntheticFrame {
    const t = this.clock
    this.clock += this.frameMs
    return {
      t,
      hands: [...this.hands.values()].map((h) => ({ ...h, x: h.x + this.noise(), y: h.y + this.noise() })),
    }
  }

  /** Push already-built frames (explicit timestamps respected) in one round trip. */
  async play(frames: SyntheticFrame[]): Promise<void> {
    if (!frames.length) return
    this.framesPushed += frames.length
    await this.page.evaluate(async ({ frames, realtime, interval }) => {
      const hook = window.__hands
      const ch = new MessageChannel()
      const tick = () => new Promise<void>((r) => { ch.port1.onmessage = () => r(); ch.port2.postMessage(0) })
      const t0 = performance.now()
      for (let i = 0; i < frames.length; i++) {
        hook.pushFrame(frames[i]!)
        if (realtime) {
          const wait = t0 + (i + 1) * interval - performance.now()
          await new Promise<void>((r) => setTimeout(r, Math.max(0, wait)))
        } else await tick()
      }
    }, { frames, realtime: this.realtime, interval: this.frameMs })
  }

  /** Like play(), but samples a compact app snapshot after every frame (for flicker / mode-sequence assertions). */
  async playRecorded(frames: SyntheticFrame[]): Promise<TraceSample[]> {
    this.framesPushed += frames.length
    return this.page.evaluate(async (frames) => {
      const hook = window.__hands
      const out: TraceSample[] = []
      for (const f of frames) {
        hook.pushFrame(f)
        const s = hook.getState()
        out.push({ t: f.t ?? 0, mode: s.gestureMode, pinching: s.hands.map((h) => h.pinching), poses: s.hands.map((h) => h.pose), cursors: s.hands.map((h) => h.cursor), selection: s.selection.length, canUndo: s.history.canUndo })
      }
      return out
    }, frames)
  }

  /** Build `n` frames of the current hand state (advancing the clock) without pushing them. */
  hold(ms: number): SyntheticFrame[] {
    return Array.from({ length: Math.max(1, Math.round(ms / this.frameMs)) }, () => this.snapshot())
  }
  /** mutate a hand without pushing; combine with hold()/play() for custom timelines */
  set(hand: Handedness, spec: Partial<HandSpec> & { x?: number; y?: number }): void {
    const cur = this.hands.get(hand) ?? { handedness: hand, pose: 'open' as Pose, x: 0, y: 0 }
    this.hands.set(hand, { ...cur, ...spec, handedness: hand })
  }

  /** advance the clock by `ms`, pushing the current state each frame */
  async idle(ms: number): Promise<void> {
    const n = Math.max(1, Math.round(ms / this.frameMs))
    await this.play(Array.from({ length: n }, () => this.snapshot()))
  }

  /** one frame with the given hand state (creates / replaces that hand) */
  async show(hand: Handedness, pose: Pose, at: Pt, extra: { size?: number; rotation?: number } = {}): Promise<void> {
    this.hands.set(hand, { handedness: hand, pose, x: at.x, y: at.y, ...extra })
    await this.play([this.snapshot()])
  }

  /** Push an explicit raw 21-landmark frame (uses the same clock). */
  async pushRaw(...hands: RawFrame['hands']): Promise<void> {
    const f = rawFrame(this.clock, ...hands)
    this.clock += this.frameMs
    this.framesPushed++
    await this.page.evaluate((f) => window.__hands.pushRawFrame(f), f)
  }
  rawHand(o?: RawHandOptions) { return makeRawHand(o) }

  // ---------- gestures ----------
  /** open-hand cursor move (interpolated). If the hand is absent it appears at `to` after a short hold. */
  async move(to: Pt, o: MoveOpts = {}): Promise<void> {
    const h = o.hand ?? 'Right'
    const cur = this.hands.get(h)
    const from: Pt = cur ? { x: cur.x, y: cur.y } : to
    const pose: Pose = cur?.pose ?? 'open'
    const n = Math.max(1, Math.round((o.ms ?? 0) / this.frameMs))
    const frames: SyntheticFrame[] = []
    for (let i = 1; i <= n; i++) {
      const k = ease(i / n, o.easing ?? 'linear')
      this.hands.set(h, {
        handedness: h, pose,
        x: lerp(from.x, to.x, k), y: lerp(from.y, to.y, k),
        ...(o.size !== undefined ? { size: o.size } : cur?.size !== undefined ? { size: cur.size } : {}),
        ...(o.rotation !== undefined ? { rotation: o.rotation } : cur?.rotation !== undefined ? { rotation: cur.rotation } : {}),
      })
      frames.push(this.snapshot())
    }
    if (!cur) for (let i = 0; i < this.poseHoldFrames; i++) frames.push(this.snapshot())
    await this.play(frames)
  }

  /** change pose in place and hold `holdMs` (default: poseHoldFrames frames) */
  async holdPose(pose: Pose, ms?: number, o: HandOpts = {}): Promise<void> {
    const h = o.hand ?? 'Right'
    const cur = this.hands.get(h)
    if (!cur) throw new Error(`${h} hand absent; move() it into view first`)
    this.hands.set(h, { ...cur, pose })
    const n = ms === undefined ? this.poseHoldFrames : Math.max(1, Math.round(ms / this.frameMs))
    await this.play(Array.from({ length: n }, () => this.snapshot()))
  }

  pinchDown(o: HandOpts & { holdMs?: number } = {}) { return this.holdPose('pinch', o.holdMs ?? 100, o) }
  release(o: HandOpts & { holdMs?: number } = {}) { return this.holdPose('open', o.holdMs ?? 100, o) }

  /** pinched hand moving to `to` (interpolated). Must already be pinching. */
  async dragTo(to: Pt, o: MoveOpts = {}): Promise<void> {
    const h = o.hand ?? 'Right'
    const pose = this.hands.get(h)?.pose
    if (pose !== 'pinch' && pose !== 'middlePinch') throw new Error('dragTo requires an active pinch; call pinchDown() first')
    await this.move(to, { ms: 400, ...o })
  }

  /** move (open) to `at` if given, pinch briefly, release. */
  async tap(at?: Pt, o: HandOpts & { holdMs?: number; approachMs?: number } = {}): Promise<void> {
    if (at) await this.move(at, { hand: o.hand ?? 'Right', ms: o.approachMs ?? 150 })
    await this.pinchDown({ ...o, holdMs: o.holdMs ?? 90 })
    await this.release({ ...o, holdMs: 150 })
  }

  /** move to `from`, pinch, drag to `to`, (optionally) release */
  async pinchDrag(from: Pt, to: Pt, o: MoveOpts & { release?: boolean; approachMs?: number; dwellMs?: number } = {}): Promise<void> {
    const hand = o.hand ?? 'Right'
    await this.move(from, { hand, ms: o.approachMs ?? 150 })
    await this.pinchDown({ hand })
    await this.dragTo(to, { ...o, hand })
    // dwell: stand still while pinching so pan inertia is ~0 when released (TEST_API §5.6)
    if (o.release ?? true) { await this.idle(o.dwellMs ?? 150); await this.release({ hand }) }
  }

  /** Remove a hand (or all hands) from view, e.g. mid-gesture. Pushes `frames` empty frames so the app sees it vanish. */
  async dropHand(hand?: Handedness, frames = 2): Promise<void> {
    if (hand) this.hands.delete(hand); else this.hands.clear()
    await this.play(Array.from({ length: frames }, () => this.snapshot()))
  }

  /** time passing with no hands in view */
  async noHands(ms: number) { this.hands.clear(); await this.idle(ms) }

  /**
   * Two-hand pinch → spread/rotate → release.
   * Left hand sits at centre − v/2, right at centre + v/2, where v = spread·(cos angle, sin angle).
   */
  async twoHand(o: {
    center: Pt | [Pt, Pt]
    spread: [number, number]
    angleDeg?: [number, number]
    ms?: number
    easing?: Easing
    approachMs?: number
    release?: boolean
    holdMs?: number
  }): Promise<void> {
    const a = o.angleDeg ?? [0, 0]
    const c = (k: number): Pt => Array.isArray(o.center) ? { x: lerp(o.center[0].x, o.center[1].x, k), y: lerp(o.center[0].y, o.center[1].y, k) } : o.center
    const place = (k: number, pose: Pose) => {
      const d = lerp(o.spread[0], o.spread[1], k)
      const ang = (lerp(a[0], a[1], k) * Math.PI) / 180
      const ctr = c(k)
      const vx = (d / 2) * Math.cos(ang), vy = (d / 2) * Math.sin(ang)
      this.hands.set('Left', { handedness: 'Left', pose, x: ctr.x - vx, y: ctr.y - vy })
      this.hands.set('Right', { handedness: 'Right', pose, x: ctr.x + vx, y: ctr.y + vy })
    }
    const frames: SyntheticFrame[] = []
    place(0, 'open')
    for (let i = 0; i < (o.approachMs ? Math.round(o.approachMs / this.frameMs) : 4); i++) frames.push(this.snapshot())
    place(0, 'pinch')
    for (let i = 0; i < Math.max(1, Math.round((o.holdMs ?? 150) / this.frameMs)); i++) frames.push(this.snapshot())
    const n = Math.max(1, Math.round((o.ms ?? 500) / this.frameMs))
    for (let i = 1; i <= n; i++) { place(ease(i / n, o.easing ?? 'linear'), 'pinch'); frames.push(this.snapshot()) }
    if (o.release ?? true) {
      place(1, 'open')
      for (let i = 0; i < Math.max(1, Math.round((o.holdMs ?? 150) / this.frameMs)); i++) frames.push(this.snapshot())
    }
    await this.play(frames)
  }

  /** Frames with all hands dropped, then reset internal state (use between independent scenarios). */
  async reset(): Promise<void> { await this.dropHand(undefined, 3) }

  /**
   * Feed raw frames of an app-generated open hand whose thumb tip is moved to `ratio` × palm length from the index tip
   * (ratio is the quantity the pinch hysteresis works on). Returns `hands[0].pinching` after each frame.
   */
  async rawPinchRatioSequence(ratios: number[], o: { handedness?: Handedness; frameAspect?: number } = {}): Promise<boolean[]> {
    const t0 = this.clock
    this.clock += ratios.length * this.frameMs
    this.framesPushed += ratios.length
    return this.page.evaluate(({ ratios, t0, step, handedness, aspect }) => {
      const hook = window.__hands
      const base = hook.generateLandmarks({ handedness, pose: 'open', x: 640, y: 400 })
      const L = (i: number) => base[i]!
      const palm = Math.hypot((L(9)[0] - L(0)[0]) * aspect, L(9)[1] - L(0)[1])
      const out: boolean[] = []
      ratios.forEach((r, i) => {
        const lm = base.map((p) => [...p] as [number, number, number])
        lm[4] = [L(8)[0] + (r * palm) / aspect, L(8)[1], L(8)[2]]
        hook.pushRawFrame({ t: t0 + i * step, frameAspect: aspect, hands: [{ handedness, score: 0.95, landmarks: lm }] })
        out.push(hook.getState().hands[0]?.pinching ?? false)
      })
      return out
    }, { ratios, t0, step: this.frameMs, handedness: o.handedness ?? 'Right', aspect: o.frameAspect ?? 4 / 3 })
  }

  /**
   * Like rawPinchRatioSequence, but the whole hand also translates `dx` (normalised camera x) per frame, so the raw cursor moves at
   * |dx|·1600 px per frame-gap at the default mapping (1280 px viewport, 0.8 active area). Returns `hands[0].pinching` per frame.
   */
  async rawPinchMotion(steps: Array<{ ratio: number; dx: number }>, o: { startX?: number } = {}): Promise<boolean[]> {
    const t0 = this.clock
    this.clock += steps.length * this.frameMs
    this.framesPushed += steps.length
    return this.page.evaluate(({ steps, t0, step, startX }) => {
      const hook = window.__hands
      const base = hook.generateLandmarks({ handedness: 'Right', pose: 'open', x: startX, y: 400 })
      const L = (i: number) => base[i]!
      const aspect = 4 / 3
      const palm = Math.hypot((L(9)[0] - L(0)[0]) * aspect, L(9)[1] - L(0)[1])
      const out: boolean[] = []
      let shift = 0
      steps.forEach((s, i) => {
        shift += s.dx
        const lm = base.map((p) => [p[0] + shift, p[1], p[2]] as [number, number, number])
        lm[4] = [lm[8]![0] + (s.ratio * palm) / aspect, lm[8]![1], lm[8]![2]]
        hook.pushRawFrame({ t: t0 + i * step, frameAspect: aspect, hands: [{ handedness: 'Right', score: 0.95, landmarks: lm }] })
        out.push(hook.getState().hands[0]?.pinching ?? false)
      })
      return out
    }, { steps, t0, step: this.frameMs, startX: o.startX ?? 1000 })
  }

  /**
   * Raw frames of an app-generated hand (`pose`, default open) whose thumb tip sits exactly `ratio` × palm length (aspect-corrected,
   * as TEST_API §11.1) from the tip of `finger` (index = landmark 8, middle = 12). Frame k is pushed at the running clock + its `dt`.
   * Samples the hand's state after every frame.
   */
  async rawPinchTrace(steps: PinchStep[], o: { finger?: 'index' | 'middle'; handedness?: Handedness; pose?: Pose; at?: Pt; frameAspect?: number } = {}): Promise<PinchTraceFrame[]> {
    const ts: number[] = []
    for (const s of steps) { this.clock += s.dt ?? this.frameMs; ts.push(this.clock) }
    this.framesPushed += steps.length
    const at = o.at ?? { x: 1000, y: 400 }
    return this.page.evaluate(({ steps, ts, finger, handedness, pose, at, aspect }) => {
      const hook = window.__hands
      const base = hook.generateLandmarks({ handedness, pose, x: at.x, y: at.y })
      const tip = finger === 'middle' ? 12 : 8
      const L = (i: number) => base[i]!
      const palm = Math.hypot((L(9)[0] - L(0)[0]) * aspect, L(9)[1] - L(0)[1])
      const out: PinchTraceFrame[] = []
      let sx = 0, sy = 0
      steps.forEach((s, i) => {
        sx += s.dx ?? 0; sy += s.dy ?? 0
        const lm = base.map((p) => [p[0] + sx, p[1] + sy, p[2]] as [number, number, number])
        // index: thumb offset sideways; middle: offset straight up (a sideways offset would pass over the index tip and engage the index latch)
        lm[4] = tip === 12 ? [lm[tip]![0], lm[tip]![1] - s.ratio * palm, lm[tip]![2]] : [lm[tip]![0] + (s.ratio * palm) / aspect, lm[tip]![1], lm[tip]![2]]
        hook.pushRawFrame({ t: ts[i]!, frameAspect: aspect, hands: [{ handedness, score: 0.95, landmarks: lm }] })
        const st = hook.getState(), h = st.hands[0]
        out.push({
          pinching: h?.pinching ?? false, middlePinching: h?.middlePinching ?? false,
          index: h?.pinchMeter.index as PinchTraceFrame['index'], middle: h?.pinchMeter.middle as PinchTraceFrame['middle'],
          cursor: h?.cursor as PinchTraceFrame['cursor'], rawCursor: h?.rawCursor as PinchTraceFrame['rawCursor'], mode: st.gestureMode,
        })
      })
      return out
    }, { steps, ts, finger: o.finger ?? 'index', handedness: o.handedness ?? 'Right', pose: o.pose ?? ('open' as Pose), at, aspect: o.frameAspect ?? 4 / 3 })
  }

  /**
   * Like rawPinchTrace (index finger, one hand) but returns the whole `getState()` after every frame. For §12 tests that need items /
   * handUi / aim next to the pinch meter (steady pinch, aim point, jump compensation).
   */
  async rawPinchStates(steps: PinchStep[], o: { handedness?: Handedness; at?: Pt; frameAspect?: number } = {}): Promise<AppState[]> {
    const ts: number[] = []
    for (const s of steps) { this.clock += s.dt ?? this.frameMs; ts.push(this.clock) }
    this.framesPushed += steps.length
    const at = o.at ?? { x: 1000, y: 400 }
    return this.page.evaluate(({ steps, ts, handedness, at, aspect }) => {
      const hook = window.__hands
      const base = hook.generateLandmarks({ handedness, pose: 'open', x: at.x, y: at.y })
      const L = (i: number) => base[i]!
      const palm = Math.hypot((L(9)[0] - L(0)[0]) * aspect, L(9)[1] - L(0)[1])
      const out: AppState[] = []
      let sx = 0, sy = 0
      steps.forEach((s, i) => {
        sx += s.dx ?? 0; sy += s.dy ?? 0
        const lm = base.map((p) => [p[0] + sx, p[1] + sy, p[2]] as [number, number, number])
        lm[4] = [lm[8]![0] + (s.ratio * palm) / aspect, lm[8]![1], lm[8]![2]]
        hook.pushRawFrame({ t: ts[i]!, frameAspect: aspect, hands: [{ handedness, score: 0.95, landmarks: lm }] })
        out.push(hook.getState())
      })
      return out
    }, { steps, ts, handedness: o.handedness ?? 'Right', at, aspect: o.frameAspect ?? 4 / 3 })
  }

  // ---------- §12 primitives ----------
  /**
   * Frames (not pushed) of the hand moving along `pts`, one frame per point, in `pose` (default: the hand's current pose).
   * `rotation` may be a function of the point index (hand roll, radians). The hand must exist unless `pose` is given.
   */
  track(pts: Pt[], o: { hand?: Handedness; pose?: Pose; rotation?: number | ((i: number) => number); size?: number } = {}): SyntheticFrame[] {
    const h = o.hand ?? 'Right'
    const cur = this.hands.get(h)
    const out: SyntheticFrame[] = []
    pts.forEach((p, i) => {
      const rot = typeof o.rotation === 'function' ? o.rotation(i) : o.rotation ?? cur?.rotation
      this.hands.set(h, {
        handedness: h, pose: o.pose ?? cur?.pose ?? 'open', x: p.x, y: p.y,
        ...(o.size !== undefined ? { size: o.size } : cur?.size !== undefined ? { size: cur.size } : {}),
        ...(rot !== undefined ? { rotation: rot } : {}),
      })
      out.push(this.snapshot())
    })
    return out
  }

  /** Frames (not pushed) of the hand staying where it is for `ms`, optionally switching pose first. */
  stay(ms: number, o: { hand?: Handedness; pose?: Pose; rotation?: number } = {}): SyntheticFrame[] {
    const h = o.hand ?? 'Right'
    const cur = this.hands.get(h)
    if (!cur) throw new Error(`${h} hand absent`)
    this.hands.set(h, { ...cur, ...(o.pose ? { pose: o.pose } : {}), ...(o.rotation !== undefined ? { rotation: o.rotation } : {}) })
    return this.hold(ms)
  }

  /** Forget a hand without pushing anything (it is simply absent from the next frames). */
  forget(hand: Handedness) { this.hands.delete(hand) }

  /**
   * Play steps (hand frames and between-frame ops) and return `getState()` after EVERY step, so tests can assert a per-frame
   * invariant (e.g. the grab invariant of TEST_API §12.3) instead of sampling the end state.
   */
  async playStates(steps: Step[]): Promise<AppState[]> {
    this.framesPushed += steps.filter((s) => !('op' in s)).length
    return this.page.evaluate(async ({ steps, realtime, interval }) => {
      const hook = window.__hands
      const ch = new MessageChannel()
      const tick = () => new Promise<void>((r) => { ch.port1.onmessage = () => r(); ch.port2.postMessage(0) })
      const out: AppState[] = []
      const t0 = performance.now()
      for (let i = 0; i < steps.length; i++) {
        const st = steps[i]! as { op?: string } & Record<string, any>
        if (st.op === 'wheel') {
          const el = document.querySelector('[data-testid="board-canvas"]') ?? document.body
          el.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, composed: true, clientX: st.at.x, clientY: st.at.y, deltaY: st.deltaY, ctrlKey: !!st.ctrlKey }))
        } else if (st.op === 'camera') hook.setCamera(st.camera)
        else if (st.op === 'advance') hook.advanceMotion(st.ms)
        else hook.pushFrame(st as never)
        out.push(hook.getState())
        if (realtime) { const wait = t0 + (i + 1) * interval - performance.now(); await new Promise<void>((r) => setTimeout(r, Math.max(0, wait))) } else await tick()
      }
      return out
    }, { steps, realtime: this.realtime, interval: this.frameMs })
  }

  /** open hand to `at`, then keep still for `settleMs` (so the cursor filter converges and the chrome target settles) */
  async hoverAt(at: Pt, o: MoveOpts & { settleMs?: number } = {}): Promise<void> {
    await this.move(at, { ms: 150, ...o })
    await this.idle(o.settleMs ?? 200)
  }

  /**
   * Pinch-click at `at`: approach with an open hand, settle, pinch for `holdMs` (default 90 ms = a tap by the 300 ms rule), open.
   * `releaseMs` is how long the open hand is held afterwards.
   */
  async pinchClick(at: Pt, o: MoveOpts & { settleMs?: number; holdMs?: number; releaseMs?: number } = {}): Promise<void> {
    await this.hoverAt(at, o)
    await this.pinchDown({ hand: o.hand ?? 'Right', holdMs: o.holdMs ?? 90 })
    await this.release({ hand: o.hand ?? 'Right', holdMs: o.releaseMs ?? 150 })
  }

  /** pinch where the hand is and stay still for `ms` (radial hold, still press, …); does not release */
  pinchHold(ms: number, o: HandOpts = {}) { return this.holdPose('pinch', ms, o) }

  /**
   * A drag with micro-releases: the pinch is dropped for `openFrames` frames every `everyFrames` frames while the hand keeps moving
   * along `pts` (the "regrab" case of TEST_API §12.3). Returns the frames; the hand must already be pinching at pts[0].
   */
  microReleaseTrack(pts: Pt[], o: { hand?: Handedness; everyFrames: number; openFrames: number }): SyntheticFrame[] {
    const h = o.hand ?? 'Right'
    const out: SyntheticFrame[] = []
    let i = 0
    while (i < pts.length) {
      const closed = pts.slice(i, i + o.everyFrames)
      out.push(...this.track(closed, { hand: h, pose: 'pinch' }))
      i += closed.length
      if (i >= pts.length) break
      const open = pts.slice(i, i + o.openFrames)
      out.push(...this.track(open, { hand: h, pose: 'open' }))
      i += open.length
    }
    return out
  }

  // ---------- randomized fuzz ----------
  /** Seeded random sequence of gesture primitives. Never throws on app state; returns a log of what ran. */
  async fuzz(o: { steps: number; seed: number; bounds: { w: number; h: number }; onStep?: (i: number, what: string) => Promise<void> }): Promise<string[]> {
    const r = rng(o.seed)
    const log: string[] = []
    const pt = (): Pt => ({ x: 20 + r() * (o.bounds.w - 40), y: 20 + r() * (o.bounds.h - 40) })
    const hands: Handedness[] = ['Left', 'Right']
    const poses: Pose[] = ['open', 'pinch', 'middlePinch', 'fist', 'point', 'victory', 'thumbsUp']
    for (let i = 0; i < o.steps; i++) {
      const k = r()
      const h = hands[Math.floor(r() * 2)]!
      let what: string
      if (k < 0.25) { const p = pt(); what = `move ${h} ${Math.round(p.x)},${Math.round(p.y)}`; await this.move(p, { hand: h, ms: r() * 300 }) }
      else if (k < 0.45 && this.hands.has(h)) { const p = poses[Math.floor(r() * poses.length)]!; what = `pose ${h} ${p}`; await this.holdPose(p, r() * 200, { hand: h }) }
      else if (k < 0.6) { const a = pt(), b = pt(); what = `pinchDrag ${h}`; await this.pinchDrag(a, b, { hand: h, ms: r() * 500, release: r() < 0.7 }) }
      else if (k < 0.7) { what = `tap ${h}`; await this.tap(pt(), { hand: h }) }
      else if (k < 0.8) { what = `drop ${h}`; await this.dropHand(h, 1 + Math.floor(r() * 4)) }
      else if (k < 0.9) {
        const c = pt()
        what = 'twoHand'
        await this.twoHand({ center: c, spread: [60 + r() * 200, 60 + r() * 400], angleDeg: [0, (r() - 0.5) * 180], ms: r() * 500, release: r() < 0.7 })
      } else if (k < 0.95) { what = 'idle'; await this.idle(r() * 600) }
      else { what = 'drop all'; await this.dropHand(undefined, 2) }
      log.push(what)
      await o.onStep?.(i, what)
    }
    return log
  }
}
