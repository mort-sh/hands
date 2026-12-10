import { ChevronDown, GripHorizontal, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { HAND_EDGES } from '../tracking/landmarks';
import { useApp, useStore } from './context';

const POS_KEY = 'hands.previewPos';
const COLLAPSED_KEY = 'hands.previewCollapsed';
export const VIDEO_HOST_ID = 'camera-video-host';
const W = 232;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key: string, v: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* ignore */
  }
}

/**
 * Draggable picture-in-picture: the real (composited) <video> with the tracked skeletons drawn on
 * a canvas above it, only when a new hand frame arrived. The video element is moved here while the
 * preview is open and back to the hidden host otherwise; a synchronous re-parent never pauses it.
 */
export function CameraPreview({ onHide }: { onHide: () => void }) {
  const app = useApp();
  const cam = useStore(app.hands.camera.state);
  const videoBox = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [collapsed, setCollapsed] = useState(() => readJson(COLLAPSED_KEY, false));
  const [pos, setPos] = useState(() => readJson(POS_KEY, { right: 16, bottom: 80 }));
  const aspect = cam.videoWidth && cam.videoHeight ? cam.videoWidth / cam.videoHeight : 4 / 3;
  const h = Math.round(W / aspect);
  const mirror = app.hands.tuning.mirror;

  useEffect(() => writeJson(COLLAPSED_KEY, collapsed), [collapsed]);

  // Host the live video while expanded.
  useEffect(() => {
    const box = videoBox.current;
    const video = app.hands.camera.video;
    if (collapsed || !box) return;
    box.prepend(video);
    return () => {
      document.getElementById(VIDEO_HOST_ID)?.appendChild(video);
    };
  }, [app, collapsed]);

  // Skeleton overlay: redraw only when a new hand frame has been applied.
  useEffect(() => {
    if (collapsed) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(h * dpr);
    const tracks = app.hands.pipeline.tracks;
    const overlay = app.overlay;
    let raf = 0;
    let lastV = -1;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      if (overlay.version === lastV) return;
      lastV = overlay.version;
      const cw = canvas.width;
      const ch = canvas.height;
      const m = app.hands.tuning.mirror;
      ctx.clearRect(0, 0, cw, ch);
      const a = app.hands.tuning.activeArea;
      ctx.strokeStyle = 'rgba(141, 180, 255, 0.45)';
      ctx.setLineDash([3 * dpr, 4 * dpr]);
      ctx.lineWidth = dpr;
      ctx.strokeRect(a.x0 * cw, a.y0 * ch, (a.x1 - a.x0) * cw, (a.y1 - a.y0) * ch);
      ctx.setLineDash([]);
      for (const tr of tracks) {
        if (!tr.active || !tr.present) continue;
        const lm = tr.landmarks;
        const pinch = tr.index.engaged || tr.middle.engaged;
        ctx.strokeStyle = pinch ? '#8db4ff' : 'rgba(240, 244, 252, 0.9)';
        ctx.lineWidth = 2 * dpr;
        ctx.beginPath();
        for (let e = 0; e < HAND_EDGES.length; e++) {
          const i = HAND_EDGES[e]![0];
          const j = HAND_EDGES[e]![1];
          ctx.moveTo(m ? (1 - lm[i * 3]!) * cw : lm[i * 3]! * cw, lm[i * 3 + 1]! * ch);
          ctx.lineTo(m ? (1 - lm[j * 3]!) * cw : lm[j * 3]! * cw, lm[j * 3 + 1]! * ch);
        }
        ctx.stroke();
        ctx.fillStyle = pinch ? '#8db4ff' : '#f0f4fc';
        for (let i = 0; i < 21; i++) {
          const x = m ? (1 - lm[i * 3]!) * cw : lm[i * 3]! * cw;
          ctx.fillRect(x - 1.5 * dpr, lm[i * 3 + 1]! * ch - 1.5 * dpr, 3 * dpr, 3 * dpr);
        }
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [app, collapsed, h]);

  // Drag by the grip; clamp to the viewport; remember the position.
  const drag = useRef<{ x: number; y: number; right: number; bottom: number } | null>(null);
  const onGripDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, right: pos.right, bottom: pos.bottom };
  };
  const onGripMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const right = Math.min(Math.max(8, d.right - (e.clientX - d.x)), window.innerWidth - W - 8);
    const bottom = Math.min(Math.max(8, d.bottom - (e.clientY - d.y)), window.innerHeight - 48);
    setPos({ right, bottom });
  };
  const onGripUp = () => {
    if (drag.current) writeJson(POS_KEY, pos);
    drag.current = null;
  };
  const onGripKey = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 40 : 10;
    const d = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (!d) return;
    e.preventDefault();
    const next = {
      right: Math.min(Math.max(8, pos.right + d[0]!), window.innerWidth - W - 8),
      bottom: Math.min(Math.max(8, pos.bottom + d[1]!), window.innerHeight - 48),
    };
    setPos(next);
    writeJson(POS_KEY, next);
  };

  return (
    <section
      data-testid="camera-preview"
      aria-label="Camera preview"
      className="island pointer-events-auto absolute overflow-hidden"
      style={{ right: pos.right, bottom: pos.bottom, width: W }}
    >
      <div className="flex h-8 items-center gap-1 pr-1 pl-2 text-xs text-muted-foreground">
        <div
          role="button"
          tabIndex={0}
          aria-label="Move camera preview (arrow keys)"
          className="flex flex-1 cursor-grab touch-none items-center gap-1.5 self-stretch rounded outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
          onPointerDown={onGripDown}
          onPointerMove={onGripMove}
          onPointerUp={onGripUp}
          onPointerCancel={onGripUp}
          onKeyDown={onGripKey}
        >
          <GripHorizontal className="size-3.5" aria-hidden />
          <span>Camera</span>
          <span className="tabular ml-auto" aria-hidden>
            {cam.phase === 'running' ? `${cam.fps} fps` : ''}
          </span>
        </div>
        <button
          type="button"
          data-testid="camera-preview-collapse"
          aria-label={collapsed ? 'Expand preview' : 'Collapse preview'}
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((c: boolean) => !c)}
          className="grid size-6 place-items-center rounded hover:bg-muted/60 hover:text-foreground"
        >
          <ChevronDown className={cn('size-3.5 transition-transform', collapsed && 'rotate-180')} />
        </button>
        <button
          type="button"
          data-testid="camera-preview-hide"
          aria-label="Hide preview"
          onClick={onHide}
          className="grid size-6 place-items-center rounded hover:bg-muted/60 hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      {!collapsed && (
        <div
          ref={videoBox}
          className={cn(
            'relative bg-[#0b0d11] [&>video]:absolute [&>video]:inset-0 [&>video]:size-full [&>video]:object-fill [&>video]:opacity-90',
            mirror && '[&>video]:-scale-x-100',
          )}
          style={{ width: W, height: h }}
        >
          <canvas ref={canvasRef} className="absolute inset-0 block size-full" aria-hidden />
          {cam.phase !== 'running' ? (
            <p className="absolute inset-0 grid place-items-center text-xs text-muted-foreground">
              {cam.phase === 'loading-model' ? 'Loading hand model…' : 'Starting camera…'}
            </p>
          ) : null}
        </div>
      )}
    </section>
  );
}
