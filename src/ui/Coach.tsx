import { Check, ChevronLeft, ChevronRight, Hand, Shapes, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { GestureEvent } from '../tracking/gestures';
import { useApp, useStore } from './context';
import { captureOpener } from './focusReturn';

interface Step {
  id: string;
  title: string;
  body: string;
  /** Completion test against a gesture event. */
  onEvent?: (e: GestureEvent) => boolean;
  /** Completion test polled from live hand state. */
  poll?: 'hand' | 'hover';
}

const STEPS: Step[] = [
  { id: 'show', title: 'Show your hand', body: 'Hold one hand up, palm toward the camera. A ring cursor follows it.', poll: 'hand' },
  {
    id: 'hover',
    title: 'Point at an image',
    body: 'Move your open hand over an image until it gets an outline. An open hand never changes anything.',
    poll: 'hover',
  },
  {
    id: 'move',
    title: 'Pinch to grab',
    body: 'Over an image, touch thumb and index finger together, drag, then open your fingers to drop it.',
    onEvent: (e) => e.type === 'end' && e.mode === 'move',
  },
  {
    id: 'pan',
    title: 'Pinch empty space to pan',
    body: 'Pinch where there is no image and drag — the whole board slides with your hand.',
    onEvent: (e) => e.type === 'end' && e.mode === 'pan',
  },
  {
    id: 'tap',
    title: 'Quick pinch to select',
    body: 'A short pinch-and-release on an image selects it. On empty space it clears the selection.',
    onEvent: (e) => e.type === 'tap',
  },
  {
    id: 'ui',
    title: 'Press a button',
    body: 'Point at the Fit button in the toolbar at the bottom and pinch: buttons, menus and sliders all work with your hand.',
    onEvent: (e) => e.type === 'ui-click',
  },
  {
    id: 'radial',
    title: 'Hold for the menu',
    body: 'Pinch on the board and hold still until a ring of actions opens. Move up onto Fit, hold still until it fills, then let go.',
    onEvent: (e) => e.type === 'radial',
  },
  {
    id: 'zoom1',
    title: 'Zoom with one hand',
    body: 'Pinch thumb and middle finger, then move up to zoom in or down to zoom out.',
    onEvent: (e) => e.type === 'end' && e.mode === 'oneHandZoom',
  },
  {
    id: 'zoom2',
    title: 'Use both hands',
    body: 'Pinch with both hands and pull apart to zoom. Pinch both on an image to scale and rotate it.',
    onEvent: (e) => e.type === 'end' && (e.mode === 'twoHandCanvas' || e.mode === 'twoHandItems'),
  },
  {
    id: 'pose',
    title: 'Hold a pose',
    body: 'Make a victory sign (index and middle finger) and hold it still until the ring fills: the board fits the screen.',
    onEvent: (e) => e.type === 'pose',
  },
];

/** Interactive gesture tour: each step completes when the gesture is actually detected. Lazy-loaded. */
export default function Coach({ onClose }: { onClose: () => void }) {
  const app = useApp();
  const tracker = useStore(app.hands.state);
  const ui = useStore(app.editor.ui);
  const [index, setIndex] = useState(0);
  const [done, setDone] = useState<Set<string>>(() => new Set());
  // Closing the tour (button, Done, Esc) hands focus back to whatever opened it.
  useEffect(() => captureOpener(), []);
  const step = STEPS[index];
  const finished = index >= STEPS.length;
  const advanceTimer = useRef(0);

  // Re-subscribes per step: the listener only ever checks the step on screen.
  useEffect(() => {
    if (!step) return;
    // Completes once: the poll keeps seeing the condition, and re-arming the advance timer on every
    // tick (200 ms < 650 ms) would hold the tour on a step that is already done.
    let completed = false;
    const complete = () => {
      if (completed) return;
      completed = true;
      setDone((d) => {
        if (d.has(step.id)) return d;
        const n = new Set(d);
        n.add(step.id);
        return n;
      });
      window.clearTimeout(advanceTimer.current);
      advanceTimer.current = window.setTimeout(() => setIndex((i) => (STEPS[i]?.id === step.id ? i + 1 : i)), 650);
    };
    const off = app.hands.events.on('gesture', (e) => {
      if (step.onEvent?.(e)) complete();
    });
    const timer = step.poll
      ? window.setInterval(() => {
          const tracks = app.hands.pipeline.tracks;
          if (step.poll === 'hand' && tracks.some((t) => t.active && t.present)) complete();
          if (step.poll === 'hover' && tracks.some((t) => t.active && t.hoverItemId)) complete();
        }, 200)
      : 0;
    return () => {
      off();
      window.clearInterval(timer);
    };
  }, [app, step]);

  useEffect(() => () => window.clearTimeout(advanceTimer.current), []);

  const needsInput = !tracker.cameraOn && tracker.source !== 'synthetic';
  const needsImages = ui.itemCount === 0;

  return (
    <section
      data-testid="coach"
      aria-label="Gesture tour"
      aria-live="polite"
      className="island pointer-events-auto absolute top-16 left-4 w-[min(22rem,calc(100vw-2rem))] p-4 animate-in fade-in-0 slide-in-from-top-1 duration-200"
    >
      <header className="mb-3 flex items-center gap-2">
        <Hand className="size-4 text-primary" aria-hidden />
        <h2 className="text-sm font-medium">Gesture tour</h2>
        <span className="tabular ml-auto text-xs text-muted-foreground">
          {finished ? 'Done' : `${index + 1} of ${STEPS.length}`}
        </span>
        <button
          type="button"
          data-testid="coach-close"
          aria-label="Close tour"
          onClick={onClose}
          className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted/60 hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </header>

      {finished ? (
        <div data-testid="coach-step" data-step="finished" className="flex flex-col gap-3">
          <p className="text-sm leading-relaxed">
            That’s every gesture. The cheat sheet is always one <kbd className="rounded bg-muted px-1 text-xs">?</kbd> away, and
            poses can be remapped in settings.
          </p>
          <Button size="sm" className="self-start" onClick={onClose}>
            Finish
          </Button>
        </div>
      ) : (
        <div data-testid="coach-step" data-step={step!.id} data-done={done.has(step!.id) ? 'true' : 'false'} className="flex flex-col gap-3">
          <div className="flex items-start gap-3">
            <span
              className={cn(
                'mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border transition-colors duration-200',
                done.has(step!.id) ? 'border-primary bg-primary text-primary-foreground' : 'border-border',
              )}
              aria-hidden
            >
              {done.has(step!.id) ? <Check className="size-3" /> : null}
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-medium">{step!.title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{step!.body}</p>
            </div>
          </div>
          {needsInput ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => app.toggleCamera()}>
                Turn on camera
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void app.setSimulate(true)}>
                Practise with the mouse
              </Button>
            </div>
          ) : needsImages && index > 0 ? (
            <Button size="sm" variant="secondary" className="self-start" onClick={() => void app.addSamples()}>
              <Shapes /> Add sample images to practise on
            </Button>
          ) : null}
          <div className="flex items-center gap-1.5" aria-hidden>
            {STEPS.map((s, i) => (
              <span
                key={s.id}
                className={cn(
                  'h-1 flex-1 rounded-full transition-colors duration-200',
                  done.has(s.id) ? 'bg-primary' : i === index ? 'bg-foreground/40' : 'bg-muted',
                )}
              />
            ))}
          </div>
          <div className="flex items-center justify-between">
            <Button data-testid="coach-back" size="sm" variant="ghost" disabled={index === 0} onClick={() => setIndex((i) => Math.max(0, i - 1))}>
              <ChevronLeft /> Back
            </Button>
            <Button data-testid="coach-next" size="sm" variant="ghost" onClick={() => setIndex((i) => i + 1)}>
              {done.has(step!.id) ? 'Next' : 'Skip'} <ChevronRight />
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
