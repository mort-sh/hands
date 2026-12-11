import { ACTIONS, actionById } from '../app/actions';
import type { App } from '../app/app';
import { radialSlices } from '../app/radialSlices';
import { boxAabb, type Rect } from '../engine/math';
import { CROP_HANDLE_IDS, cropHandles, createSelectionFrame, HANDLE_IDS, selectionFrame } from '../engine/handles';
import type { RadialContext } from '../engine/radial';
import type { RawFrame, SyntheticFrame } from '../tracking/hands';
import type { PinchLatch } from '../tracking/pipeline';
import type { SyntheticHand } from '../tracking/synthetic';
import { cloneTuning, type DeepPartial, type Tuning } from '../tracking/tuning';

/** Contract: docs/TEST_API.md. Keep both in sync. */
export function installTestApi(app: App): void {
  const ed = app.editor;
  const hands = app.hands;
  const frame = createSelectionFrame();

  /** `getState().drag` (docs/TEST_API.md §12.3, §12.6). */
  const dragState = () => {
    const s = ed.drag;
    if (!s) {
      // Marquees (hand or pointer) report as drags of no items.
      const hm = ed.handMarqueeOn ? ed.handMarquee : null;
      const m = hm ?? app.pointer?.marqueeWorld ?? null;
      if (!m) return null;
      return {
        source: hm ? 'hand' : 'pointer',
        kind: 'marquee',
        ids: [],
        resumed: 0,
        grabCursorWorld: { x: m.x0, y: m.y0 },
        cursorWorld: { x: m.x1, y: m.y1 },
        unsnapped: { dx: m.x1 - m.x0, dy: m.y1 - m.y0, scale: 1, rotation: 0 },
        snapOffset: { x: 0, y: 0 },
        snapOffsetPx: { x: 0, y: 0 },
      };
    }
    const z = ed.camera.zoom;
    const resize = s.kind === 'resize';
    const ox = resize ? s.resizeOx : s.snapOx;
    const oy = resize ? s.resizeOy : s.snapOy;
    return {
      source: s.source,
      kind: s.kind,
      ids: [...s.ids],
      resumed: s.resumed,
      grabCursorWorld: { x: s.grabWX, y: s.grabWY },
      cursorWorld: { x: s.curWX, y: s.curWY },
      unsnapped: { dx: s.udx, dy: s.udy, scale: s.us, rotation: s.ur },
      snapOffset: { x: ox, y: oy },
      snapOffsetPx: { x: ox * z, y: oy * z },
    };
  };

  /** `getState().radial` (§12.4). */
  const radialState = () => {
    const r = hands.radial;
    const v = r.store.get();
    if (!r.isOpen || !v) return null;
    return {
      context: v.context,
      level: v.level,
      parent: v.parent,
      phase: v.phase,
      source: v.source,
      centre: { ...v.centre },
      origin: { ...v.origin },
      slices: v.slices.map((s) => ({ id: s.id, label: s.label, kind: s.kind, enabled: s.enabled, angle: s.angle })),
      highlighted: v.highlighted,
      armed: v.armed,
      targets: [...v.targets],
      scrub: r.scrubId ? { id: r.scrubId, input: r.scrubInput, start: r.scrubStart, value: r.scrubValue } : null,
    };
  };

  const cropPts = new Float64Array(16);
  /** `getState().cropHandles` (§12.9.4): screen positions of the crop-mode handles. */
  const cropHandleState = () => {
    const id = ed.cropId;
    if (!id || !cropHandles(ed, id, cropPts)) return null;
    return CROP_HANDLE_IDS.map((h, i) => ({ id: h, x: cropPts[i * 2]!, y: cropPts[i * 2 + 1]! }));
  };

  const api = {
    whenReady: () => app.ready,

    getState() {
      const cam = ed.camera;
      const ord = ed.board.order();
      const items = ord.map((it, rank) => {
        const aabb: Rect = boxAabb(it, { x: 0, y: 0, width: 0, height: 0 });
        const entry = app.images.get(it.src);
        return {
          id: it.id,
          kind: it.kind,
          x: it.x,
          y: it.y,
          width: it.width,
          height: it.height,
          scale: it.scale,
          rotation: it.rotation,
          z: rank,
          flipX: it.flipX,
          flipY: it.flipY,
          locked: it.locked,
          opacity: it.opacity,
          grayscale: it.grayscale,
          selected: ed.board.isSelected(it.id),
          loaded: entry?.status === 'ready',
          crop: it.crop ? { x: it.crop.x, y: it.crop.y, width: it.crop.width, height: it.crop.height } : null,
          sourceWidth: it.crop ? it.crop.srcWidth : it.width,
          sourceHeight: it.crop ? it.crop.srcHeight : it.height,
          aabb,
          screenAabb: {
            x: (aabb.x - cam.x) * cam.zoom,
            y: (aabb.y - cam.y) * cam.zoom,
            width: aabb.width * cam.zoom,
            height: aabb.height * cam.zoom,
          },
        };
      });
      const ts = hands.state.get();
      return {
        camera: { x: cam.x, y: cam.y, zoom: cam.zoom },
        viewport: { width: ed.viewport.width, height: ed.viewport.height },
        items,
        selection: [...ed.board.selection],
        hands: hands.pipeline.tracks
          .filter((t) => t.active)
          .map((t) => ({
            id: t.id,
            handedness: t.handedness,
            pose: t.pose,
            pinching: t.index.engaged,
            middlePinching: t.middle.engaged,
            cursor: { x: t.x, y: t.y },
            rawCursor: { x: t.rawX, y: t.rawY },
            hoverItemId: t.hoverItemId,
            score: t.score,
            poseHold: t.posePending && !t.poseFired && t.poseProgress > 0 ? { pose: t.posePending, progress: t.poseProgress } : null,
            pinchMeter: {
              index: meter(t.metrics.indexPinch, t.index),
              middle: meter(t.metrics.middlePinch, t.middle),
            },
            uiCursor: { x: t.uiX, y: t.uiY },
            cursorState: t.cursorState,
            aim: t.index.engaged ? { x: t.aimX, y: t.aimY } : null,
            uiCaptured: t.uiCaptured,
            twist: t.twist,
            radialHold: t.radialHold >= 0 ? t.radialHold : null,
            hint: t.hint,
          })),
        gestureMode: ed.gestureMode,
        tracker: {
          status: ts.status,
          source: ts.source,
          delegate: ts.delegate,
          fps: ts.fps,
          inferenceMs: ts.inferenceMs,
          error: ts.error ? { code: ts.error.code, message: ts.error.message } : null,
          cameraOn: ts.cameraOn,
          driver: ts.driver,
          runtime: ts.runtime,
          latencyMs: ts.latencyMs,
        },
        history: {
          canUndo: ed.history.canUndo,
          canRedo: ed.history.canRedo,
          undoLabel: ed.history.undoLabel,
          redoLabel: ed.history.redoLabel,
        },
        paused: ed.paused,
        boardId: app.persistence.boardId,
        boardName: app.persistence.boardName,
        cropId: ed.cropId,
        snap: ed.snapGuides.list.slice(0, ed.snapGuides.count).map((g) => ({ kind: g.kind, axis: g.axis, pos: g.pos, from: g.from, to: g.to })),
        drag: dragState(),
        regrab: hands.gestures.regrabInfo,
        handUi: app.handUi
          ? { ...app.handUi.state, target: app.handUi.state.target ? { ...app.handUi.state.target } : null }
          : { handId: null, over: false, target: null, pressed: false, captured: false, scrolling: false, modal: false, dwell: null },
        radial: radialState(),
        selectMode: ed.selectMode,
        // Camera direction, screen px/s (like autoPan): camera.x changes by vx / zoom per second.
        motion: { kind: ed.motion.kind, vx: -ed.motion.velocityX * 1000, vy: -ed.motion.velocityY * 1000 },
        autoPan: { x: ed.autoPan.vx, y: ed.autoPan.vy },
        cropHandles: cropHandleState(),
        dock: { ...ed.dock.store.get() },
      };
    },

    setInputSource: (s: 'camera' | 'synthetic') => hands.setInputSource(s),
    pushFrame: (f: SyntheticFrame) => hands.pushFrame(f),
    pushRawFrame: (f: RawFrame) => hands.pushRawFrame(f),
    generateLandmarks: (h: SyntheticHand) => hands.generate(h),

    async addImage(url: string, opts: { x?: number; y?: number; width?: number } = {}): Promise<string> {
      const res = await app.ingest.addUrl(url, null, opts);
      if (!res.ids.length) throw new Error(res.failures[0]?.message ?? 'Image could not be added');
      return res.ids[0]!;
    },
    clearBoard: () => ed.clearBoard(),
    select: (ids: string[]) => ed.select(ids),
    undo: () => ed.undo(),
    redo: () => ed.redo(),
    setCamera(c: { x?: number; y?: number; zoom?: number }) {
      ed.motion.stop();
      ed.camera.set(c.x ?? ed.camera.x, c.y ?? ed.camera.y, c.zoom ?? ed.camera.zoom);
    },
    setPaused: (p: boolean) => hands.setPaused(p),
    getTuning: (): Tuning => cloneTuning(hands.tuning),
    setTuning: (p: DeepPartial<Tuning>) => hands.setTuning(p),
    worldToScreen: (p: { x: number; y: number }) => app.worldToScreen(p),
    screenToWorld: (p: { x: number; y: number }) => app.screenToWorld(p),
    flushPersistence: () => app.flushPersistence(),
    getLastError: () => (app.lastError ? { ...app.lastError } : null),
    getHandles() {
      const f = selectionFrame(ed, frame);
      if (!f || !f.editable) return { resize: [], rotate: null };
      return {
        resize: HANDLE_IDS.map((id, i) => ({ id, x: f.corners[i * 2]!, y: f.corners[i * 2 + 1]! })),
        rotate: { x: f.rx, y: f.ry },
      };
    },

    // ── M2 additions ─────────────────────────────────────────────────────
    runAction(id: string) {
      actionById(id).run(app);
    },
    listActions: () => ACTIONS.map((a) => ({ id: a.id, label: a.label, keys: a.keys ?? null, group: a.group })),
    async listBoards() {
      await app.refreshBoards();
      return app.chrome.get().boards.map((b) => ({ ...b }));
    },
    createBoard: (name?: string) => app.createBoard(name),
    switchBoard: (id: string) => app.switchBoard(id),
    renameBoard: (name: string) => app.renameBoard(name),
    deleteBoard: (id: string) => app.deleteBoard(id),
    async exportBoardFile() {
      const { packBoard } = await import('../app/exporter');
      await app.flushPersistence();
      const { bytes, missing } = await packBoard(app.persistence.snapshot!(), (k) => app.images.loadBlob(k));
      return { size: bytes.byteLength, missing, base64: toBase64(bytes) };
    },
    async importBoardFile(base64: string, name = 'import.hands') {
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      return app.importBoard(new File([bytes], name, { type: 'application/zip' }));
    },
    async exportPng(scope: 'view' | 'selection' | 'board') {
      const { renderPng } = await import('../app/exporter');
      const r = await renderPng(app, scope);
      return { width: r.width, height: r.height, size: r.blob.size, type: r.blob.type };
    },
    setCrop(id: string, rect: { x: number; y: number; width: number; height: number } | null) {
      ed.setCrop(id, rect);
    },
    beginCrop: (id: string) => ed.beginCrop(id),
    endCrop: () => ed.endCrop(),
    getPerf() {
      const p = app.perf;
      const q = (v: number) => (Number.isFinite(v) ? v : null);
      const s = hands.state.get();
      return {
        trackingFps: s.fps,
        inferenceMs: s.inferenceMs,
        captureToAppliedMs: q(p.captureToApplied.quantile(0.5)),
        captureToDrawnMs: q(p.captureToDrawn.quantile(0.5)),
        appliedToDrawnMs: q(p.appliedToDrawn.quantile(0.5)),
        drawMs: q(p.drawMs.quantile(0.5, 5000)),
        renderFps: app.renderer?.renderFps ?? 0,
        rafFps: app.renderer?.rafFps ?? 0,
        latencyEstimated: p.latencyEstimated,
        driver: s.driver,
        runtime: s.runtime,
        smoothing: hands.smoothingStatus(),
      };
    },
    getImageMemory: () => app.images.stats(),
    setImageMemoryBudget(mb: number) {
      app.images.budget = Math.max(1, mb) * 1024 * 1024;
      app.images.enforceBudget(performance.now());
    },
    setSimulateHand: (on: boolean) => app.setSimulate(on),
    setHud: (on: boolean) => app.setHud(on),
    /** Makes the chrome throw while rendering, to exercise the error boundary (e2e/dev only). */
    triggerRenderError(message = 'Test render error') {
      app.chrome.patch({ renderError: message });
    },

    // ── §12 additions ────────────────────────────────────────────────────
    getChromeTargets: () => app.handUi?.targets() ?? [],
    listRadial: (context: RadialContext, parent?: string) => {
      const targets = context === 'item' ? ed.board.selection : [];
      const specs = radialSlices(app, context, parent ?? null, targets);
      return specs.map((s, i) => ({ ...s, angle: (i * Math.PI * 2) / specs.length }));
    },
    openRadial: (opts?: { x?: number; y?: number; context?: RadialContext }) => app.openRadial(opts),
    setMotionClock(mode: 'real' | 'manual') {
      const m = ed.motion;
      if (mode === 'manual' && !m.manual) m.manualNow = performance.now();
      m.manual = mode === 'manual';
    },
    advanceMotion(ms: number) {
      if (!ed.motion.manual) throw new Error("advanceMotion requires setMotionClock('manual')");
      ed.motion.advance(ms);
    },
  };
  Object.assign(window, { __hands: api });
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function meter(ratio: number, l: PinchLatch) {
  return { ratio, engageAt: l.engageAt, releaseAt: l.releaseAt, contact: l.engaged ? l.contact : null, engaged: l.engaged };
}
