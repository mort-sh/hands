import {
  CircleHelp,
  ClipboardPaste,
  CopyPlus,
  Hand,
  ImagePlus,
  Link,
  Pause,
  Redo2,
  Scan,
  SendToBack,
  Shapes,
  Trash2,
  Undo2,
  Video,
  VideoOff,
} from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { cn } from '@/lib/utils';
import { DOCK_TARGETS, type DockTarget } from '../engine/dock';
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
            <span ref={ref} data-hand-static="">100%</span>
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

const DOCK_LABEL: Record<DockTarget, { label: string; icon: ReactNode }> = {
  delete: { label: 'Delete', icon: <Trash2 /> },
  duplicate: { label: 'Duplicate', icon: <CopyPlus /> },
  back: { label: 'To back', icon: <SendToBack /> },
};

/**
 * Drag dock (§12.9.1): replaces the toolbar while a move drag has travelled 48 px. Three 64 px drop
 * targets; hit-testing runs in the engine on the rects measured here (once per show / resize).
 * Not interactive itself — the drag owns the pointer / hand — so it is hidden from assistive tech
 * (the same actions are on the keyboard: ⌫, ⌘D, ⇧[).
 */
function DragDock() {
  const app = useApp();
  const dock = useStore(app.editor.dock.store);
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const measure = () =>
      app.editor.dock.setRects(DOCK_TARGETS.map((id) => root.querySelector(`[data-dock="${id}"]`)!.getBoundingClientRect()));
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [app]);
  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-testid="drag-dock"
      className="island pointer-events-none absolute bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-2 p-2"
    >
      {DOCK_TARGETS.map((id) => {
        const hover = dock.hover === id;
        const armed = hover && dock.armed;
        return (
          <div
            key={id}
            data-dock={id}
            data-testid={`dock-${id}`}
            data-hover={hover}
            data-armed={armed}
            className={cn(
              'dock-target flex size-16 flex-col items-center justify-center gap-1 rounded-xl text-[11px] font-medium text-muted-foreground [&_svg]:size-5',
              hover && 'bg-white/10 text-foreground',
              armed && 'bg-primary/20 text-primary ring-2 ring-primary',
            )}
          >
            {DOCK_LABEL[id].icon}
            {DOCK_LABEL[id].label}
          </div>
        );
      })}
    </div>
  );
}

export function Toolbar() {
  const app = useApp();
  const ui = useStore(app.editor.ui);
  const tracker = useStore(app.hands.state);
  const dockVisible = useStore(app.editor.dock.store).visible;
  const run = (id: string) => actionById(id).run(app);
  const cameraOn = tracker.cameraOn;
  const showPause = cameraOn || tracker.source === 'synthetic';

  if (dockVisible) return <DragDock />;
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
