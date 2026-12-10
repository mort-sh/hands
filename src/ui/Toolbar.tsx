import {
  CircleHelp,
  ClipboardPaste,
  Hand,
  ImagePlus,
  Link,
  Pause,
  Redo2,
  Scan,
  Shapes,
  Undo2,
  Video,
  VideoOff,
} from 'lucide-react';
import { useEffect, useRef } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Separator } from '@/components/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { actionById, MOD } from '../app/actions';
import { IconButton } from './IconButton';
import { useApp, useStore } from './context';
import { MenuKeys } from './Keys';

/** Zoom % rendered imperatively from the camera (never re-renders React per frame). */
function ZoomIndicator() {
  const app = useApp();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    let last = -1;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const pct = Math.round(app.editor.camera.zoom * 100);
      if (pct !== last && ref.current) {
        last = pct;
        ref.current.textContent = `${pct}%`;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [app]);
  const run = (id: string) => actionById(id).run(app);
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger
            data-testid="zoom-indicator"
            className="tabular h-9 min-w-[3.75rem] rounded-md px-2 text-sm text-foreground/85 outline-none hover:bg-muted/60 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {/* The accessible name is the visible percentage plus "zoom" (WCAG 2.5.3 label in name). */}
            <span ref={ref}>100%</span>
            <span className="sr-only"> zoom</span>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={8}>
          Zoom
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent side="top" align="center" sideOffset={10} className="min-w-48">
        <DropdownMenuItem data-testid="menu-zoom-100" onSelect={() => run('zoom-100')}>
          Zoom to 100%<MenuKeys>0</MenuKeys>
        </DropdownMenuItem>
        <DropdownMenuItem data-testid="menu-zoom-fit" onSelect={() => run('fit')}>
          Fit all<MenuKeys>F</MenuKeys>
        </DropdownMenuItem>
        <DropdownMenuItem data-testid="menu-zoom-selection" onSelect={() => run('zoom-selection')}>
          Zoom to selection<MenuKeys>⇧F</MenuKeys>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem data-testid="menu-zoom-reset" onSelect={() => run('reset-view')}>
          Reset view
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function Toolbar() {
  const app = useApp();
  const ui = useStore(app.editor.ui);
  const tracker = useStore(app.hands.state);
  const run = (id: string) => actionById(id).run(app);
  const cameraOn = tracker.cameraOn;
  const showPause = cameraOn || tracker.source === 'synthetic';

  return (
    <div
      role="toolbar"
      aria-label="Board"
      data-testid="toolbar"
      className="island pointer-events-auto absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-0.5 p-1"
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton data-testid="btn-add" label="Add images" keys={[MOD, 'O']} icon={<ImagePlus />} />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" sideOffset={10} className="min-w-56">
          <DropdownMenuItem data-testid="menu-add-files" onSelect={() => run('add-files')}>
            <ImagePlus /> Choose files…<MenuKeys>{MOD}O</MenuKeys>
          </DropdownMenuItem>
          <DropdownMenuItem data-testid="menu-add-url" onSelect={() => run('add-url')}>
            <Link /> From a URL…
          </DropdownMenuItem>
          <DropdownMenuItem data-testid="menu-add-paste" onSelect={() => run('paste')}>
            <ClipboardPaste /> Paste<MenuKeys>{MOD}V</MenuKeys>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem data-testid="menu-add-samples" onSelect={() => run('samples')}>
            <Shapes /> Sample images
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Separator orientation="vertical" className="mx-1 h-5" />
      <IconButton
        data-testid="btn-undo"
        label={ui.undoLabel ? `Undo ${ui.undoLabel.toLowerCase()}` : 'Undo'}
        keys={[MOD, 'Z']}
        icon={<Undo2 />}
        disabled={!ui.canUndo}
        onClick={() => run('undo')}
      />
      <IconButton
        data-testid="btn-redo"
        label={ui.redoLabel ? `Redo ${ui.redoLabel.toLowerCase()}` : 'Redo'}
        keys={[MOD, '⇧', 'Z']}
        icon={<Redo2 />}
        disabled={!ui.canRedo}
        onClick={() => run('redo')}
      />
      <Separator orientation="vertical" className="mx-1 h-5" />
      <ZoomIndicator />
      <IconButton data-testid="btn-fit" label="Fit all" keys={['F']} icon={<Scan />} onClick={() => run('fit')} />
      <Separator orientation="vertical" className="mx-1 h-5" />
      <IconButton
        data-testid="btn-camera"
        label="Hand control (camera)"
        keys={['C']}
        icon={cameraOn ? <Video /> : <VideoOff />}
        aria-pressed={cameraOn}
        active={cameraOn}
        onClick={() => run('camera')}
      />
      {showPause && (
        <IconButton
          data-testid="btn-gestures-pause"
          label="Pause gestures"
          keys={['P']}
          icon={ui.paused ? <Hand /> : <Pause />}
          aria-pressed={ui.paused}
          active={ui.paused}
          onClick={() => run('pause')}
        />
      )}
      <IconButton data-testid="btn-help" label="Shortcuts & gestures" keys={['?']} icon={<CircleHelp />} onClick={() => run('help')} />
    </div>
  );
}
