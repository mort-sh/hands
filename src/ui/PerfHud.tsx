import { X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useApp } from './context';

const ROWS = [
  ['tracking', 'Tracking'],
  ['inference', 'Inference (mean)'],
  ['latency', 'Camera → applied'],
  ['drawn', 'Camera → on screen'],
  ['smoothing', 'Frame smoothing'],
  ['pinch', 'Pinch ratio'],
  ['render', 'Board redraws'],
  ['draw', 'Draw cost'],
  ['pipeline', 'Pipeline'],
  ['memory', 'Image memory'],
] as const;

const fmt = (v: number, unit = ' ms', digits = 1) => (Number.isFinite(v) ? `${v.toFixed(digits)}${unit}` : 'N/A');

const SMOOTHING_SHORT: Record<string, string> = {
  'turned off in settings': 'setting',
  'software rendering': 'software GL',
  'display slowed': 'display slowed',
  'camera keeps up with the display': 'not needed',
  'waiting for camera frames': 'waiting',
};

/**
 * Performance HUD. Values are written straight into the DOM four times a second, so the HUD never
 * re-renders React and costs nothing per frame. Latency is p50 over the last ~90 frames.
 */
export default function PerfHud({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const cells = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    const tick = () => {
      const s = app.hands.state.get();
      const cam = app.hands.camera.state.get();
      const p = app.perf;
      const r = app.renderer;
      const mem = app.images.stats();
      const est = p.latencyEstimated ? ' (est.)' : '';
      const camOn = s.cameraOn && s.source === 'camera';
      const set = (k: string, v: string) => {
        const el = cells.current[k];
        if (el && el.textContent !== v) el.textContent = v;
      };
      set('tracking', s.fps ? `${s.fps} fps` : camOn ? '0 fps' : 'N/A (camera off)');
      set('inference', camOn && s.inferenceMs ? `${fmt(s.inferenceMs)} · ${s.delegate ?? ''}` : 'N/A');
      set('latency', camOn ? `${fmt(p.captureToApplied.quantile(0.5))}${est}` : 'N/A');
      set('drawn', camOn ? `${fmt(p.captureToDrawn.quantile(0.5))}${est}` : 'N/A');
      set('render', r ? `${Math.round(r.renderFps)}/s · display ${Math.round(r.rafFps)} Hz` : 'N/A');
      set('draw', fmt(p.drawMs.quantile(0.5, 5000), ' ms', 2));
      set('pipeline', camOn && cam.driver ? `${cam.driver} → ${cam.runtime ?? '?'}` : s.source === 'synthetic' ? 'synthetic' : 'N/A');
      const sm = app.hands.smoothingStatus();
      set('smoothing', !camOn ? 'N/A' : sm.active ? 'On · +1 frame max' : `Off · ${SMOOTHING_SHORT[sm.reason] ?? sm.reason}`);
      const smCell = cells.current.smoothing;
      if (smCell && smCell.title !== sm.reason) smCell.title = sm.reason;
      let pinch = '';
      for (const tr of app.hands.pipeline.tracks) {
        if (!tr.active) continue;
        pinch += `${pinch ? '  ' : ''}${tr.handedness[0]} ${tr.metrics.indexPinch.toFixed(2)} · ${tr.index.engaged ? 'pinched' : 'open'}`;
      }
      set('pinch', pinch || 'N/A');
      set(
        'memory',
        `${(mem.bytes / 1048576).toFixed(0)} of ${(mem.budget / 1048576).toFixed(0)} MB${mem.evictions ? ` · ${mem.evictions} freed` : ''}`,
      );
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [app]);

  return (
    <section
      data-testid="perf-hud"
      aria-label="Performance"
      className="island pointer-events-auto absolute top-16 right-4 w-72 p-3 text-xs animate-in fade-in-0 duration-150"
    >
      <header className="mb-2 flex items-center justify-between">
        <h2 className="font-medium text-foreground/90">Performance</h2>
        <button
          type="button"
          aria-label="Hide performance HUD"
          onClick={onClose}
          className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-muted/60 hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </header>
      <dl className="tabular grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {ROWS.map(([k, label]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd
              ref={(el) => {
                cells.current[k] = el;
              }}
              data-testid={`hud-${k}`}
              data-hand-static=""
              className="truncate text-right text-foreground"
            >
              –
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
