import { useEffect, useRef, useState } from 'react';
import type { PinchLatch } from '../tracking/pipeline';
import { useApp } from './context';

/** Ratios drawn on a 0 … SCALE track (palm lengths). */
const SCALE = 0.6;
const FINGERS = ['index', 'middle'] as const;
const pct = (v: number) => `${(Math.min(1, Math.max(0, v / SCALE)) * 100).toFixed(1)}%`;

interface RowEls {
  row: HTMLElement | null;
  fill: HTMLElement | null;
  engage: HTMLElement | null;
  release: HTMLElement | null;
  value: HTMLElement | null;
  state: HTMLElement | null;
}

/**
 * Live pinch meter (Settings › Tracking): per tracked hand and finger, the thumb↔fingertip gap as a
 * ratio of palm length, with the engage and (adaptive) release thresholds, so users can tune the
 * sliders against their own hand. Values are written to the DOM ~15×/s; React only re-renders when
 * the set of tracked hands changes.
 */
export function PinchMeter() {
  const app = useApp();
  const [hands, setHands] = useState<string>('');
  const rows = useRef<Record<string, RowEls>>({});

  useEffect(() => {
    let last = '';
    const tick = () => {
      const tracks = app.hands.pipeline.tracks;
      let key = '';
      for (const tr of tracks) if (tr.active) key += (key ? ',' : '') + tr.handedness;
      if (key !== last) {
        last = key;
        setHands(key);
      }
      for (const tr of tracks) {
        if (!tr.active) continue;
        for (const f of FINGERS) {
          const els = rows.current[`${tr.handedness}-${f}`];
          if (!els?.row) continue;
          const latch: PinchLatch = f === 'index' ? tr.index : tr.middle;
          const ratio = f === 'index' ? tr.metrics.indexPinch : tr.metrics.middlePinch;
          const on = latch.engaged;
          els.row.dataset.ratio = ratio.toFixed(2);
          els.row.dataset.engaged = on ? 'true' : 'false';
          els.fill!.style.width = pct(ratio);
          els.fill!.dataset.on = on ? 'true' : 'false';
          els.engage!.style.left = pct(latch.engageAt);
          els.release!.style.left = pct(latch.releaseAt);
          els.value!.textContent = ratio.toFixed(2);
          els.state!.textContent = on ? 'Pinched' : 'Open';
        }
      }
    };
    tick();
    const id = window.setInterval(tick, 66);
    return () => window.clearInterval(id);
  }, [app]);

  const list = hands ? hands.split(',') : [];
  return (
    <div data-testid="pinch-meter" data-hand-static="" role="group" aria-label="Live pinch meter" className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium">Live pinch meter</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Gap between the thumb tip and each fingertip, in palm lengths.</p>
        </div>
        <p className="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden>
          <span className="flex items-center gap-1">
            <span className="inline-block h-2.5 w-0.5 rounded-full bg-primary" /> engage
          </span>
          <span className="flex items-center gap-1">
            <span className="inline-block h-2.5 w-0.5 rounded-full bg-foreground/60" /> release
          </span>
        </p>
      </div>
      {list.length === 0 ? (
        <p data-testid="pinch-meter-empty" className="text-xs leading-relaxed text-muted-foreground">
          Show a hand to the camera (or turn on “Simulate hand with mouse”) to see the gap between your fingertips. Touch and
          part them to check where the pinch engages and lets go.
        </p>
      ) : (
        list.map((hand) =>
          FINGERS.map((f) => {
            const k = `${hand}-${f}`;
            const els = (rows.current[k] ??= { row: null, fill: null, engage: null, release: null, value: null, state: null });
            return (
              <div
                key={k}
                ref={(el) => {
                  els.row = el;
                }}
                data-testid="pinch-meter-row"
                data-hand={hand}
                data-finger={f}
                className="grid grid-cols-[6.5rem_minmax(0,1fr)_2.5rem_3.5rem] items-center gap-3 text-xs"
              >
                <span className="text-muted-foreground">
                  {hand} · {f}
                </span>
                <span className="relative h-1.5 rounded-full bg-muted" aria-hidden>
                  <span
                    ref={(el) => {
                      els.fill = el;
                    }}
                    className="absolute inset-y-0 left-0 rounded-full bg-foreground/35 data-[on=true]:bg-primary"
                  />
                  <span
                    ref={(el) => {
                      els.engage = el;
                    }}
                    className="absolute -top-1 h-3.5 w-0.5 -translate-x-1/2 rounded-full bg-primary"
                  />
                  <span
                    ref={(el) => {
                      els.release = el;
                    }}
                    className="absolute -top-1 h-3.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground/60"
                  />
                </span>
                <span
                  ref={(el) => {
                    els.value = el;
                  }}
                  className="tabular text-right"
                />
                <span
                  ref={(el) => {
                    els.state = el;
                  }}
                  className="text-muted-foreground"
                />
              </div>
            );
          }),
        )
      )}
    </div>
  );
}
