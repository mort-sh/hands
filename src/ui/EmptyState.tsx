import { CircleHelp, Hand, ImagePlus, Shapes } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { MOD } from '../app/actions';
import { useApp, useStore } from './context';

const LINK =
  'flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50';

/**
 * First-run / empty-board guidance. Teaches the three ways in and never blocks the canvas: the
 * card ignores the pointer (pan, wheel and marquee work right through it); only its buttons take it.
 */
export function EmptyState() {
  const app = useApp();
  const ui = useStore(app.editor.ui);
  const tracker = useStore(app.hands.state);
  if (!ui.ready || ui.itemCount > 0) return null;
  return (
    <div className="pointer-events-none absolute inset-0 grid place-items-center p-6">
      <div
        data-testid="empty-state"
        className="pointer-events-none flex max-w-md flex-col items-center gap-5 text-center animate-in fade-in-0 duration-300 [&_button]:pointer-events-auto"
      >
        <div className="flex flex-col gap-2">
          <h1 className="text-xl font-medium tracking-[-0.02em] text-balance">Start a reference board</h1>
          <p className="text-sm leading-relaxed text-pretty text-muted-foreground">
            Drop images anywhere, paste with <Kbd>{MOD}</Kbd>
            <Kbd>V</Kbd>, or pick files. Everything stays in this browser.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Button data-testid="empty-add-files" onClick={() => app.uiEvents.emit('open-file-picker', undefined)}>
            <ImagePlus /> Choose images
          </Button>
          <Button data-testid="btn-sample-images" variant="secondary" onClick={() => void app.addSamples()}>
            <Shapes /> Try sample images
          </Button>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
          {!tracker.cameraOn && tracker.source === 'camera' ? (
            <button type="button" onClick={() => app.toggleCamera()} className={LINK}>
              <Hand className="size-4" /> Or steer it with your hands
            </button>
          ) : null}
          <button type="button" data-testid="empty-how-it-works" onClick={() => app.uiEvents.emit('open-tutorial', undefined)} className={LINK}>
            <CircleHelp className="size-4" /> How it works
          </button>
        </div>
      </div>
    </div>
  );
}
