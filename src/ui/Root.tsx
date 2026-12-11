import { ImagePlus } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { installKeyboard } from '../app/actions';
import type { App } from '../app/app';
import { BoardContextMenu } from './BoardContextMenu';
import { BoardMenu } from './BoardMenu';
import { CameraPreview, VIDEO_HOST_ID } from './CameraPreview';
import { CameraConsentDialog } from './ConsentDialog';
import { AppContext, useApp, useStore } from './context';
import { EmptyState } from './EmptyState';
import { ErrorBoundary } from './ErrorBoundary';
import { installFocusTracking } from './focusReturn';
import { CropBar, SelectionBar } from './SelectionBar';
import { RadialMenu } from './RadialMenu';
import { SelectModeChip } from './SelectModeChip';
import { StatusPill } from './StatusPill';
import { Toolbar } from './Toolbar';
import type { HelpTab } from './dialogs';

// Rarely-needed surfaces load on first use so the boot chunk stays small.
const SettingsDialog = lazy(() => import('./SettingsDialog'));
const CommandPalette = lazy(() => import('./CommandPalette'));
const Coach = lazy(() => import('./Coach'));
const PerfHud = lazy(() => import('./PerfHud'));
const HelpSheet = lazy(() => import('./dialogs').then((m) => ({ default: m.HelpSheet })));
const UrlDialog = lazy(() => import('./dialogs').then((m) => ({ default: m.UrlDialog })));

const HELP_TAB_KEY = 'hands.helpTab';
/** The help sheet opens on the tab last used; the Tutorial until the user picks another. */
function readHelpTab(): HelpTab {
  try {
    return localStorage.getItem(HELP_TAB_KEY) === 'reference' ? 'reference' : 'tutorial';
  } catch {
    return 'tutorial';
  }
}

function BoardCanvas() {
  const app = useApp();
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const unmount = app.mount(canvas);
    const unkeys = installKeyboard(app);
    installFocusTracking();
    return () => {
      unkeys();
      unmount();
    };
  }, [app]);
  return (
    <canvas
      ref={ref}
      data-testid="board-canvas"
      aria-label="Reference board. Use the toolbar or keyboard shortcuts; press question mark for help, Command K for all commands."
      aria-describedby="board-status"
      role="application"
      tabIndex={0}
      className="fixed inset-0 block h-full w-full touch-none outline-none select-none focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]"
    />
  );
}

/**
 * Keeps the tracker's <video> in the document and composited (a 2 px, near-transparent element above
 * the board) while the preview is hidden, so requestVideoFrameCallback keeps firing on the fallback
 * frame path. The preview borrows the element while it is open.
 */
function VideoHost() {
  const app = useApp();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    if (!app.hands.camera.video.isConnected) host.appendChild(app.hands.camera.video);
  }, [app]);
  return (
    <div
      ref={ref}
      id={VIDEO_HOST_ID}
      aria-hidden
      className="pointer-events-none fixed right-0 bottom-0 z-[1] size-[2px] overflow-hidden opacity-[0.02] [&>video]:size-full"
    />
  );
}

function DropOverlay() {
  const app = useApp();
  const { dragActive } = useStore(app.chrome);
  if (!dragActive) return null;
  return (
    <div className="pointer-events-none fixed inset-3 z-40 grid place-items-center rounded-xl border-2 border-dashed border-primary/60 bg-primary/5">
      <div className="island flex items-center gap-2 px-4 py-2 text-sm">
        <ImagePlus className="size-4 text-primary" /> Drop to add to the board
      </div>
    </div>
  );
}

/** Polite live region for actions that have no visible text change (gesture actions, undo, boards). */
function Announcer() {
  const app = useApp();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const offSay = app.announcer.on('say', (text) => {
      const el = ref.current;
      if (!el) return;
      // Clear first so a repeated message is announced again.
      el.textContent = '';
      requestAnimationFrame(() => {
        el.textContent = text;
      });
    });
    let lastSel = -1;
    const offSel = app.editor.ui.subscribe(() => {
      const n = app.editor.ui.get().selection.length;
      if (n === lastSel) return;
      lastSel = n;
      if (ref.current) ref.current.textContent = n ? `${n} image${n === 1 ? '' : 's'} selected` : 'Selection cleared';
    });
    return () => {
      offSay();
      offSel();
    };
  }, [app]);
  return <div ref={ref} id="board-status" role="status" aria-live="polite" className="sr-only" />;
}

/** Throws while rendering when the test API asks for it (`triggerRenderError`). */
function RenderErrorProbe() {
  const { renderError } = useStore(useApp().chrome);
  if (renderError) throw new Error(renderError);
  return null;
}

function Chrome() {
  const app = useApp();
  const tracker = useStore(app.hands.state);
  const chrome = useStore(app.chrome);
  const fileRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  // Lazy surfaces mount on first open, then stay mounted (keeps their close animations).
  const [urlOpen, setUrlOpen] = useState<boolean | null>(null);
  const [helpOpen, setHelpOpen] = useState<boolean | null>(null);
  const [helpTab, setHelpTab] = useState<HelpTab>(readHelpTab);
  const [settingsOpen, setSettingsOpen] = useState<boolean | null>(null);
  const [paletteOpen, setPaletteOpen] = useState<boolean | null>(null);
  const [coach, setCoach] = useState(false);
  const changeHelpTab = (tab: HelpTab) => {
    setHelpTab(tab);
    try {
      localStorage.setItem(HELP_TAB_KEY, tab);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    app.setToast((message, opts) => {
      const o = {
        ...(opts?.action ? { action: opts.action } : {}),
        ...(opts?.secondary ? { cancel: opts.secondary } : {}),
        // Toasts with an id are addressable in the DOM: data-testid="toast-<id>" (§12.14).
        ...(opts?.id ? { id: opts.id, testId: `toast-${opts.id}` } : {}),
      };
      if (opts?.kind === 'error') toast.error(message, o);
      else if (opts?.kind === 'success') toast.success(message, o);
      else toast(message, o);
    });
    const offs = [
      app.uiEvents.on('open-file-picker', () => fileRef.current?.click()),
      app.uiEvents.on('open-import-picker', () => importRef.current?.click()),
      app.uiEvents.on('open-url-dialog', () => setUrlOpen(true)),
      app.uiEvents.on('toggle-help', () => setHelpOpen((o) => !o)),
      app.uiEvents.on('open-tutorial', () => {
        setHelpTab('tutorial');
        setHelpOpen(true);
      }),
      app.uiEvents.on('request-camera', () => setConsentOpen(true)),
      app.uiEvents.on('open-settings', () => setSettingsOpen(true)),
      app.uiEvents.on('open-palette', () => setPaletteOpen((o) => !o)),
      app.uiEvents.on('start-tutorial', () => {
        setHelpOpen((o) => (o ? false : o));
        setCoach(true);
      }),
    ];
    return () => offs.forEach((off) => off());
  }, [app]);

  return (
    <div className="pointer-events-none fixed inset-0 z-10">
      <div className="absolute top-4 left-4">
        <BoardMenu />
      </div>
      <div className="absolute top-4 right-4">
        <StatusPill onShowPreview={() => app.setPreviewHidden(false)} />
      </div>
      <SelectionBar />
      <CropBar />
      <EmptyState />
      <Toolbar />
      <BoardContextMenu />
      <SelectModeChip />
      <RadialMenu />
      {/* In an error there is no video: the status pill explains it and offers Retry. */}
      {tracker.cameraOn && tracker.status !== 'error' && !chrome.previewHidden ? <CameraPreview onHide={() => app.setPreviewHidden(true)} /> : null}
      <Suspense fallback={null}>
        {chrome.hud ? <PerfHud onClose={() => app.setHud(false)} /> : null}
        {coach ? <Coach onClose={() => setCoach(false)} /> : null}
        {urlOpen !== null ? <UrlDialog open={urlOpen} onOpenChange={setUrlOpen} /> : null}
        {helpOpen !== null ? (
          <HelpSheet open={helpOpen} onOpenChange={setHelpOpen} tab={helpTab} onTabChange={changeHelpTab} />
        ) : null}
        {settingsOpen !== null ? <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} /> : null}
        {paletteOpen !== null ? <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} /> : null}
      </Suspense>
      <input
        ref={fileRef}
        data-testid="file-input"
        type="file"
        multiple
        accept="image/*,.svg,.avif,.webp"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const files = e.target.files ? [...e.target.files] : [];
          e.target.value = '';
          if (files.length) void app.ingest.addFiles(files);
        }}
      />
      <input
        ref={importRef}
        data-testid="import-input"
        type="file"
        accept=".hands,.zip,application/zip"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void app.importBoard(file);
        }}
      />
      <CameraConsentDialog open={consentOpen} onOpenChange={setConsentOpen} />
    </div>
  );
}

export function Root({ app }: { app: App }) {
  const rootRef = useRef<HTMLDivElement>(null);
  // data-ready is set imperatively so the root never re-renders on coarse UI changes.
  useEffect(() => {
    const sync = () => rootRef.current?.setAttribute('data-ready', app.editor.ui.get().ready ? 'true' : 'false');
    sync();
    return app.editor.ui.subscribe(sync);
  }, [app]);
  return (
    <AppContext.Provider value={app}>
      <div ref={rootRef} data-testid="app-root" data-ready="false" className="fixed inset-0">
        <BoardCanvas />
        <VideoHost />
        <ErrorBoundary app={app}>
          <TooltipProvider delayDuration={500} skipDelayDuration={200}>
            <RenderErrorProbe />
            <Chrome />
            <DropOverlay />
          </TooltipProvider>
        </ErrorBoundary>
        <Announcer />
        {/* Lifted above the bottom toolbar row so a toast never covers it, on any width. */}
        <Toaster position="bottom-left" closeButton offset={{ bottom: 76, left: 16 }} mobileOffset={{ bottom: 76, left: 8, right: 8 }} />
      </div>
    </AppContext.Provider>
  );
}
