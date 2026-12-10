import { HardDrive, Loader2, RefreshCw, Settings2, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { TrackerStatus } from '../tracking/hands';
import { useApp, useStore } from './context';

const LABEL: Record<TrackerStatus, string> = {
  idle: 'Camera off',
  'loading-model': 'Loading hand model',
  'starting-camera': 'Starting camera',
  tracking: 'Tracking',
  'no-hands': 'No hands in view',
  paused: 'Gestures paused',
  error: 'Camera problem',
};

const DRIVER_LABEL = { stream: 'worker stream', rvfc: 'video frame callback', raf: 'animation-frame polling' } as const;

export function StatusPill({ onShowPreview }: { onShowPreview: () => void }) {
  const app = useApp();
  const s = useStore(app.hands.state);
  const cam = useStore(app.hands.camera.state);
  const chrome = useStore(app.chrome);
  const busy = s.status === 'loading-model' || s.status === 'starting-camera';
  const synthetic = s.source === 'synthetic';
  // Synthetic input has no camera and no detection rate; say what is actually driving the hands.
  const label =
    s.status === 'paused' && s.hidden && !s.paused
      ? 'Paused (tab hidden)'
      : synthetic && s.status !== 'paused'
        ? chrome.simulate
          ? 'Simulated hand'
          : 'Synthetic input'
        : LABEL[s.status];
  const dot =
    s.status === 'tracking'
      ? 'bg-success'
      : s.status === 'no-hands'
        ? 'bg-muted-foreground'
        : s.status === 'paused'
          ? 'bg-warning'
          : 'bg-muted-foreground/60';

  return (
    <div className="pointer-events-auto flex items-center gap-2">
      {chrome.storageIssue ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span
              data-testid="storage-warning"
              tabIndex={0}
              className="island flex h-9 items-center gap-1.5 px-3 text-sm text-warning outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <HardDrive className="size-3.5" aria-hidden /> Not saving
            </span>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={8} className="max-w-xs">
            {chrome.storageIssue}
          </TooltipContent>
        </Tooltip>
      ) : null}
      {s.status === 'error' ? (
        <Button data-testid="tracker-retry" size="sm" variant="secondary" className="island h-9 px-3" onClick={() => void app.hands.camera.retry()}>
          <RefreshCw /> Retry
        </Button>
      ) : null}
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-testid="tracker-status"
            data-status={s.status}
            data-error-code={s.error?.code}
            aria-live="polite"
            className="island flex h-9 items-center gap-2 px-3 text-sm text-foreground/90 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {busy ? (
              <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden />
            ) : s.status === 'error' ? (
              <TriangleAlert className="size-3.5 text-destructive" aria-hidden />
            ) : (
              <span className={cn('size-2 rounded-full', dot)} aria-hidden />
            )}
            <span>{label}</span>
            {!synthetic && (s.status === 'tracking' || s.status === 'no-hands') ? (
              <span className="tabular text-xs text-muted-foreground">{s.fps} fps</span>
            ) : null}
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" sideOffset={8} className="w-80 text-sm">
          {s.status === 'error' && s.error ? (
            <div className="flex flex-col gap-3">
              <p className="leading-relaxed">{s.error.message}</p>
              {/* Retry lives next to the pill (one control, `tracker-retry`); this offers the way out. */}
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => app.hands.stopCamera()}>
                  Turn camera off
                </Button>
              </div>
            </div>
          ) : s.cameraOn || s.source === 'synthetic' ? (
            <div className="flex flex-col gap-3">
              <dl className="tabular grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-muted-foreground">
                <dt>Source</dt>
                <dd className="text-foreground">
                  {synthetic ? (chrome.simulate ? 'Mouse-driven simulated hand' : 'Synthetic frames (no camera)') : 'Camera'}
                </dd>
                {synthetic ? null : (
                  <>
                    <dt>Model</dt>
                    <dd className="text-foreground">
                      {s.delegate ? `${s.delegate} delegate${s.runtime ? `, ${s.runtime === 'worker' ? 'worker' : 'main thread'}` : ''}` : 'N/A'}
                    </dd>
                    <dt>Frames</dt>
                    <dd className="text-foreground">{s.driver ? DRIVER_LABEL[s.driver] : 'N/A'}</dd>
                    <dt>Tracking</dt>
                    <dd className="text-foreground">{s.fps} fps</dd>
                    <dt>Inference</dt>
                    <dd className="text-foreground">{s.inferenceMs ? `${s.inferenceMs} ms` : 'N/A'}</dd>
                    <dt>Latency</dt>
                    <dd className="text-foreground">{s.latencyMs ? `${s.latencyMs} ms camera → board` : 'N/A'}</dd>
                  </>
                )}
                {cam.videoWidth && s.cameraOn ? (
                  <>
                    <dt>Video</dt>
                    <dd className="text-foreground">
                      {cam.videoWidth}×{cam.videoHeight}
                    </dd>
                  </>
                ) : null}
              </dl>
              <div className="flex flex-wrap gap-2">
                {s.cameraOn && chrome.previewHidden ? (
                  <Button size="sm" variant="secondary" onClick={onShowPreview}>
                    Show camera preview
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" onClick={() => app.uiEvents.emit('open-settings', undefined)}>
                  <Settings2 /> Settings
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="leading-relaxed text-muted-foreground">
                Turn on the camera to move, zoom and arrange with your hands. Video stays on this device.
              </p>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => app.toggleCamera()}>
                  Enable hand control
                </Button>
                <Button size="sm" variant="ghost" onClick={() => app.uiEvents.emit('open-settings', undefined)}>
                  <Settings2 /> Settings
                </Button>
              </div>
            </div>
          )}
        </PopoverContent>
      </Popover>
    </div>
  );
}
