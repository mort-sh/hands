// Mirrors /docs/TEST_API.md (authoritative). Reconcile here when that file changes.

export type Handedness = 'Left' | 'Right'
export type Pose = 'open' | 'pinch' | 'middlePinch' | 'fist' | 'point' | 'victory' | 'thumbsUp' | 'rock'
export type ReportedPose = Pose | 'unknown'

export interface HandSpec {
  handedness: Handedness
  pose: Pose
  /** viewport CSS px where the hand cursor lands */
  x: number
  y: number
  /** palm length as fraction of camera-frame height (default 0.16) */
  size?: number
  /** hand roll, radians, 0 = fingers up */
  rotation?: number
  /** detection confidence 0..1 (default 0.95; < tuning.minConfidence is ignored) */
  score?: number
}

export interface SyntheticFrame {
  /** ms, monotonic non-decreasing; drives all gesture timing */
  t?: number
  hands: HandSpec[]
}

export type RawLandmark = [number, number, number]
export interface RawHand {
  handedness: Handedness
  score?: number
  /** 21 MediaPipe landmarks, normalised, UNMIRRORED camera frame */
  landmarks: RawLandmark[]
}
export interface RawFrame {
  t?: number
  hands: RawHand[]
  /** width/height, default 4/3 */
  frameAspect?: number
}

export interface Camera { x: number; y: number; zoom: number }
export interface Rect { x: number; y: number; width: number; height: number }

export interface ItemState {
  id: string
  kind: 'image'
  /** world coords of the item's centre */
  x: number
  y: number
  /** unscaled base size (= natural px size) */
  width: number
  height: number
  scale: number
  /** radians, clockwise */
  rotation: number
  /** contiguous 0..n-1, higher = in front */
  z: number
  flipX: boolean
  flipY: boolean
  locked: boolean
  opacity: number
  grayscale: boolean
  selected: boolean
  loaded: boolean
  aabb: Rect
  screenAabb: Rect
  crop?: { x: number; y: number; width: number; height: number } | null
  sourceWidth?: number
  sourceHeight?: number
}

export type GestureMode =
  | 'idle' | 'hover' | 'pan' | 'move' | 'oneHandZoom' | 'twoHandCanvas' | 'twoHandItems'
  /** TEST_API §12.1 */
  | 'radial' | 'scrub' | 'marquee' | 'crop'

/** TEST_API §12.1 */
export type CursorState =
  | 'idle' | 'item' | 'chrome' | 'target' | 'pressed' | 'hold' | 'move' | 'pan' | 'zoom' | 'two'
  | 'radial' | 'scrub' | 'marquee' | 'crop' | 'lost' | 'paused'

export interface DragState {
  source: 'hand' | 'pointer'
  kind: 'move' | 'resize' | 'twoHand' | 'marquee'
  ids: string[]
  grabCursorWorld: { x: number; y: number }
  cursorWorld: { x: number; y: number }
  unsnapped: { dx: number; dy: number; scale: number; rotation: number }
  snapOffset: { x: number; y: number }
  snapOffsetPx: { x: number; y: number }
  /** times this drag was resumed after a short release (§12.3.1) */
  resumed: number
}

export interface RadialSlice { id: string; label: string; kind: 'command' | 'scrub' | 'submenu' | 'drag'; enabled: boolean; angle: number }
export type ScrubId = 'opacity' | 'rotate' | 'scale' | 'zoom'
export interface RadialState {
  context: 'item' | 'canvas'
  level: 1 | 2
  parent: string | null
  phase: 'marking' | 'click' | 'scrubbing' | 'scrub-latched'
  source: 'hand' | 'mouse' | 'touch' | 'keyboard'
  centre: { x: number; y: number }
  origin: { x: number; y: number }
  slices: RadialSlice[]
  highlighted: string | null
  /** hand marking only: the highlighted slice once it has dwelt armMs (§12.4.3) */
  armed: string | null
  targets: string[]
  scrub: null | { id: ScrubId; input: 'horizontal' | 'twist' | 'dial' | 'keys'; start: number; value: number }
}

export interface HandUiState {
  handId: number | null
  over: boolean
  target: { testid: string | null; role: string; name: string } | null
  pressed: boolean
  captured: boolean
  scrolling: boolean
  modal: boolean
  dwell: number | null
}

export interface ChromeTarget { testid: string | null; role: string; name: string; layer: 'base' | 'popper' | 'modal'; rect: { x: number; y: number; width: number; height: number } }
export type TrackerStatus = 'idle' | 'loading-model' | 'starting-camera' | 'tracking' | 'no-hands' | 'paused' | 'error'
export type TrackerErrorCode =
  | 'permission-denied' | 'no-camera' | 'camera-in-use' | 'camera-disconnected'
  | 'model-load-failed' | 'insecure-context' | 'unsupported' | 'unknown'

export interface PinchMeterFinger { ratio: number; engageAt: number; releaseAt: number; contact: number | null; engaged: boolean }

export interface SnapGuide { kind: 'align' | 'spacing'; axis: 'x' | 'y'; pos: number; from: number; to: number }

export interface HandState {
  id: number
  handedness: Handedness
  pose: ReportedPose
  poseHold?: { pose: Pose; progress: number } | null
  pinching: boolean
  middlePinching: boolean
  pinchMeter: { index: PinchMeterFinger; middle: PinchMeterFinger }
  cursor: { x: number; y: number }
  rawCursor: { x: number; y: number }
  hoverItemId: string | null
  score: number
  /** TEST_API §12.1 */
  uiCursor: { x: number; y: number }
  cursorState: CursorState
  aim: { x: number; y: number } | null
  radialHold: number | null
  uiCaptured: boolean
  twist: number
  /** text drawn under the cursor (§12.8) */
  hint: string | null
}

export interface AppState {
  boardName?: string
  cropId?: string | null
  camera: Camera
  viewport: { width: number; height: number }
  items: ItemState[]
  selection: string[]
  hands: HandState[]
  gestureMode: GestureMode
  tracker: {
    status: TrackerStatus
    source: 'camera' | 'synthetic'
    delegate: 'GPU' | 'CPU' | null
    fps: number
    inferenceMs: number
    error: { code: TrackerErrorCode; message: string } | null
    cameraOn: boolean
    /** M2 (TEST_API §10): present when the build exposes them */
    driver?: 'stream' | 'rvfc' | 'raf' | null
    runtime?: 'worker' | 'main' | null
    latencyMs?: number
  }
  history: { canUndo: boolean; canRedo: boolean; undoLabel: string | null; redoLabel: string | null }
  paused: boolean
  boardId: string
  /** guides currently shown (TEST_API §11.3); [] when none */
  snap: SnapGuide[]
  /** TEST_API §12.1 */
  drag: DragState | null
  /** open regrab window (§12.3.1): which hand may resume the drag, until frame time (ms) */
  regrab: { handId: number; until: number } | null
  radial: RadialState | null
  handUi: HandUiState
  selectMode: boolean
  motion: { kind: 'none' | 'inertia' | 'flight'; vx: number; vy: number }
  autoPan: { x: number; y: number }
  cropHandles: Array<{ id: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'; x: number; y: number }> | null
  dock: { visible: boolean; hover: 'delete' | 'duplicate' | 'back' | null; armed: boolean }
}

export interface Tuning {
  smoothing: { enabled: boolean; minCutoff: number; beta: number; dCutoff: number }
  predictionMs: number
  /** pinch v2 (TEST_API §11.1) */
  pinch: { enter: number; release: number; exit: number; releaseMs: number; minTrackMs: number }
  tap: { maxMs: number; maxMovePx: number }
  lostGraceMs: number
  minConfidence: number
  oneHandZoomPerPx: number
  activeArea: { x0: number; y0: number; x1: number; y1: number }
  mirror: boolean
  cursorSpeed: number
  upsample: boolean
  poseActions: Record<'fist' | 'point' | 'victory' | 'thumbsUp' | 'rock', string>
  poseHoldMs: number
  grabHoldMs: number
  poseMaxMovePx: number
  dominantHand: 'either' | 'Left' | 'Right'
  /** TEST_API §11.3 */
  snap: { enabled: boolean; thresholdPx: number; handThresholdPx: number; spacing: boolean }
  /** TEST_API §12 */
  handUi: { enabled: boolean; magnetPx: number; clickSlopPx: number; scrollSlopPx: number; steadyPinch: boolean; dwellMs: number; hints: boolean }
  radial: {
    enabled: boolean; mouse: boolean; holdMs: number; holdMovePx: number; ringDelayMs: number; deadZonePx: number; pushPx: number
    escapePx: number; armMs: number; armMovePx: number; rotateInput: 'twist' | 'dial'
  }
  kinetic: { enabled: boolean; decayMs: number; minSpeed: number }
  autoPan: { enabled: boolean; edgePx: number; pointerEdgePx: number; maxSpeed: number; delayMs: number }
  doublePinch: { enabled: boolean; maxGapMs: number; maxDistPx: number }
  twoHand: { joinMs: number; minTrackMs: number }
  dock: { enabled: boolean; armMs: number }
  regrab: { enabled: boolean; windowMs: number; radiusPx: number; minSpeed: number }
  pinchLostGraceMs: number
}
export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] }

export interface Perf {
  trackingFps: number; inferenceMs: number; captureToAppliedMs: number | null; captureToDrawnMs: number | null
  appliedToDrawnMs: number | null; drawMs: number | null; renderFps: number; rafFps: number
  latencyEstimated: boolean; driver: 'stream' | 'rvfc' | 'raf' | null; runtime: 'worker' | 'main' | null
  smoothing: { active: boolean; steps: 1 | 2; reason: string }
}

export interface Handles {
  resize: Array<{ id: 'nw' | 'ne' | 'se' | 'sw'; x: number; y: number }>
  rotate: { x: number; y: number } | null
}

export interface LastError { source: 'tracker' | 'image' | 'persistence' | 'runtime'; message: string; time: number }

export interface HandsHook {
  whenReady(): Promise<void>
  getState(): AppState
  setInputSource(source: 'camera' | 'synthetic'): void
  pushFrame(frame: SyntheticFrame): void
  pushRawFrame(frame: RawFrame): void
  generateLandmarks(hand: HandSpec): RawLandmark[]
  addImage(src: string, opts?: { x?: number; y?: number; width?: number }): Promise<string>
  clearBoard(): void
  select(ids: string[]): void
  undo(): void
  redo(): void
  setCamera(camera: Partial<Camera>): void
  setPaused(paused: boolean): void
  getTuning(): Tuning
  setTuning(patch: DeepPartial<Tuning>): void
  worldToScreen(p: { x: number; y: number }): { x: number; y: number }
  screenToWorld(p: { x: number; y: number }): { x: number; y: number }
  flushPersistence(): Promise<void>
  getLastError(): LastError | null
  getHandles(): Handles
  /** M2 (TEST_API §10.2); absent on M1-only builds */
  getPerf?(): Perf
  runAction(id: string): void
  listActions(): Array<{ id: string; label: string; keys: string[] | null; group: string }>
  listBoards(): Promise<Array<{ id: string; name: string; updatedAt: number; itemCount: number }>>
  createBoard(name?: string): Promise<string>
  switchBoard(id: string): Promise<void>
  renameBoard(name: string): Promise<void>
  deleteBoard(id: string): Promise<void>
  exportBoardFile(): Promise<{ size: number; missing: number; base64: string }>
  importBoardFile(base64: string, name?: string): Promise<boolean>
  exportPng(scope: 'view' | 'selection' | 'board'): Promise<{ width: number; height: number; size: number; type: 'image/png' }>
  setCrop(id: string, rect: { x: number; y: number; width: number; height: number } | null): void
  beginCrop(id: string): boolean
  endCrop(): void
  getImageMemory(): { bytes: number; detailBytes: number; budget: number; entries: number; evictions: number; reloads: number }
  setImageMemoryBudget(mb: number): void
  setSimulateHand(on: boolean): Promise<void>
  setHud(on: boolean): void
  triggerRenderError(message?: string): void
  /** TEST_API §12.11 */
  getChromeTargets(): ChromeTarget[]
  listRadial(context: 'item' | 'canvas', parent?: string): RadialSlice[]
  openRadial(opts?: { x?: number; y?: number; context?: 'item' | 'canvas' }): void
  setMotionClock(mode: 'real' | 'manual'): void
  advanceMotion(ms: number): void
}

declare global {
  interface Window {
    __hands: HandsHook
  }
}
