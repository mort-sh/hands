import {
  AlignHorizontalJustifyCenter,
  BringToFront,
  Contrast,
  Copy,
  Crop,
  Droplet,
  Ellipsis,
  CaretsToAxisDashedVertical,
  CaretsToAxisDashedHorizontal,
  Lock,
  LockOpen,
  SendToBack,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { Slider } from '@/components/ui/slider';
import { actionById, MOD } from '../app/actions';
import { createSelectionFrame, selectionFrame } from '../engine/handles';
import { boxAabb } from '../engine/math';
import { IconButton } from './IconButton';
import { useApp, useStore } from './context';
import { MenuKeys } from './Keys';

const BAR_TOP = 16;
const PAD = 14;
const HANDLE_GRAB = 8;
/** The bottom placement sits this far above the viewport edge (clear of the toolbar). */
const BAR_BOTTOM = 76;
const aabb = { x: 0, y: 0, width: 0, height: 0 };
/** Menus opened from the bar treat the bottom toolbar's strip as an edge, so they flip above it. */
const TOOLBAR_CLEARANCE = { top: 8, right: 8, bottom: 72, left: 8 };

/**
 * Places the bar at the top or bottom (above the toolbar): never over a selection handle, and on
 * the side that covers less of the board. Runs imperatively on board/camera changes only — no
 * React re-render.
 */
function useDodge(ref: React.RefObject<HTMLDivElement | null>, enabled: boolean): void {
  const app = useApp();
  useEffect(() => {
    if (!enabled) return;
    const ed = app.editor;
    const frame = createSelectionFrame();
    let raf = 0;
    let lastKey = '';
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const el = ref.current;
      if (!el) return;
      const key = `${ed.board.version}|${ed.camera.version}|${ed.viewport.width}|${ed.viewport.height}`;
      if (key === lastKey) return;
      lastKey = key;
      const f = selectionFrame(ed, frame);
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const vw = ed.viewport.width;
      const vh = ed.viewport.height;
      const x0 = (vw - w) / 2 - PAD;
      const x1 = x0 + w + PAD * 2;
      const top = BAR_TOP;
      const bottom = vh - BAR_BOTTOM - h;
      // A handle is covered when its grab radius (8 px) reaches under the bar.
      const handleHits = (barY: number) => {
        if (!f) return false;
        const hit = (px: number, py: number) => px >= x0 && px <= x1 && py + HANDLE_GRAB >= barY && py - HANDLE_GRAB <= barY + h;
        for (let i = 0; i < 4; i++) if (hit(f.corners[i * 2]!, f.corners[i * 2 + 1]!)) return true;
        return f.editable && hit(f.rx, f.ry);
      };
      // Board content under the bar (screen px²), so the bar takes the free side.
      const cam = ed.camera;
      const contentUnder = (barY: number) => {
        let area = 0;
        for (const it of ed.board.items.values()) {
          boxAabb(it, aabb);
          const ix0 = Math.max(x0, (aabb.x - cam.x) * cam.zoom);
          const ix1 = Math.min(x1, (aabb.x + aabb.width - cam.x) * cam.zoom);
          const iy0 = Math.max(barY, (aabb.y - cam.y) * cam.zoom);
          const iy1 = Math.min(barY + h, (aabb.y + aabb.height - cam.y) * cam.zoom);
          if (ix1 > ix0 && iy1 > iy0) area += (ix1 - ix0) * (iy1 - iy0);
        }
        return area;
      };
      // Covering a handle is never acceptable; covering images is avoided when the other side is
      // clearly better (hysteresis, so panning doesn't make the bar flip back and forth). With
      // both sides clear the bar sits at the top.
      const cost = (barY: number) => (handleHits(barY) ? 1e12 : 0) + contentUnder(barY);
      const ct = cost(top);
      const cb = cost(bottom);
      const margin = (c: number) => Math.max(2000, c * 0.2);
      let placement = el.dataset.placement === 'bottom' ? 'bottom' : 'top';
      if (placement === 'top' && ct - cb > margin(ct)) placement = 'bottom';
      else if (placement === 'bottom' && (ct === 0 || cb - ct > margin(cb))) placement = 'top';
      if (el.dataset.placement !== placement) el.dataset.placement = placement;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [app, ref, enabled]);
}

function OpacityControl({ disabled }: { disabled: boolean }) {
  const app = useApp();
  const ui = useStore(app.editor.ui);
  const first = ui.selection[0] ? app.editor.board.get(ui.selection[0]) : undefined;
  const [value, setValue] = useState(Math.round((first?.opacity ?? 1) * 100));
  const committed = useRef(false);
  return (
    <Popover
      onOpenChange={(o) => {
        if (o) setValue(Math.round((first?.opacity ?? 1) * 100));
        committed.current = false;
      }}
    >
      <PopoverTrigger asChild>
        <IconButton side="bottom" data-testid="btn-opacity" label="Opacity" icon={<Droplet />} disabled={disabled} />
      </PopoverTrigger>
      <PopoverContent side="bottom" sideOffset={10} collisionPadding={TOOLBAR_CLEARANCE} className="w-60">
        <div className="flex items-center justify-between pb-3 text-sm">
          <span className="font-medium">Opacity</span>
          <span className="tabular text-muted-foreground">{value}%</span>
        </div>
        <Slider
          data-testid="opacity-slider"
          aria-label="Opacity"
          min={5}
          max={100}
          step={5}
          value={[value]}
          onValueChange={(v) => setValue(v[0]!)}
          // One undo step per drag: apply on release (and on keyboard steps).
          onValueCommit={(v) => app.editor.setOpacity(app.editor.board.selection, v[0]! / 100)}
        />
      </PopoverContent>
    </Popover>
  );
}

/** Contextual island shown only while something is selected. */
export function SelectionBar() {
  const app = useApp();
  const ui = useStore(app.editor.ui);
  const ref = useRef<HTMLDivElement>(null);
  const visible = ui.selection.length > 0 && !ui.cropId && ui.gestureMode !== 'move' && ui.gestureMode !== 'twoHandItems';
  useDodge(ref, visible);
  if (!visible) return null;
  const run = (id: string) => actionById(id).run(app);
  const n = ui.selection.length;
  const locked = ui.selectionLocked;
  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label="Selection"
      data-testid="selection-bar"
      data-placement="top"
      className="island pointer-events-auto absolute top-4 left-1/2 flex max-w-[calc(100vw-1rem)] -translate-x-1/2 items-center gap-0.5 p-1 animate-in fade-in-0 duration-150 data-[placement=bottom]:top-auto data-[placement=bottom]:bottom-[4.75rem]"
    >
      <span className="tabular hidden px-2 text-xs text-muted-foreground sm:inline" aria-live="polite">
        {n === 1 ? '1 image' : `${n} images`}
      </span>
      <Separator orientation="vertical" className="mx-1 hidden h-5 sm:block" />
      <IconButton side="bottom" data-testid="btn-duplicate" label="Duplicate" keys={[MOD, 'D']} icon={<Copy />} onClick={() => run('duplicate')} />
      {n === 1 ? (
        <IconButton side="bottom" data-testid="btn-crop" label="Crop" keys={['⇧', 'C']} icon={<Crop />} disabled={locked} onClick={() => run('crop')} />
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton side="bottom" data-testid="btn-arrange" label="Align & arrange" icon={<AlignHorizontalJustifyCenter />} />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="bottom" sideOffset={10} collisionPadding={TOOLBAR_CLEARANCE} className="w-56">
            <DropdownMenuItem data-testid="menu-arrange" onSelect={() => run('arrange')}>
              Arrange (pack tightly)<MenuKeys>⇧A</MenuKeys>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem data-testid="menu-align-left" onSelect={() => run('align-left')}>Align left</DropdownMenuItem>
            <DropdownMenuItem data-testid="menu-align-hcenter" onSelect={() => run('align-hcenter')}>Align centres</DropdownMenuItem>
            <DropdownMenuItem data-testid="menu-align-right" onSelect={() => run('align-right')}>Align right</DropdownMenuItem>
            <DropdownMenuItem data-testid="menu-align-top" onSelect={() => run('align-top')}>Align top</DropdownMenuItem>
            <DropdownMenuItem data-testid="menu-align-vcenter" onSelect={() => run('align-vcenter')}>Align middles</DropdownMenuItem>
            <DropdownMenuItem data-testid="menu-align-bottom" onSelect={() => run('align-bottom')}>Align bottom</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem data-testid="menu-distribute-h" disabled={n < 3} onSelect={() => run('distribute-h')}>
              Distribute horizontally
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="menu-distribute-v" disabled={n < 3} onSelect={() => run('distribute-v')}>
              Distribute vertically
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem data-testid="menu-match-height" onSelect={() => run('match-height')}>Match heights</DropdownMenuItem>
            <DropdownMenuItem data-testid="menu-match-width" onSelect={() => run('match-width')}>Match widths</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <IconButton side="bottom" data-testid="btn-flip-h" label="Flip horizontal" keys={['H']} icon={<CaretsToAxisDashedVertical />} onClick={() => run('flip-h')} />
      <IconButton
        side="bottom"
        data-testid="btn-flip-v"
        label="Flip vertical"
        keys={['V']}
        icon={<CaretsToAxisDashedHorizontal />}
        className="hidden sm:inline-flex"
        onClick={() => run('flip-v')}
      />
      <IconButton
        side="bottom"
        data-testid="btn-bring-front"
        label="Bring to front"
        keys={['⇧', ']']}
        icon={<BringToFront />}
        className="hidden sm:inline-flex"
        onClick={() => run('front')}
      />
      <IconButton
        side="bottom"
        data-testid="btn-send-back"
        label="Send to back"
        keys={['⇧', '[']}
        icon={<SendToBack />}
        className="hidden sm:inline-flex"
        onClick={() => run('back')}
      />
      <OpacityControl disabled={locked} />
      <IconButton
        side="bottom"
        data-testid="btn-grayscale"
        label="Grayscale"
        keys={['G']}
        icon={<Contrast />}
        aria-pressed={ui.selectionGrayscale}
        active={ui.selectionGrayscale}
        className="hidden sm:inline-flex"
        onClick={() => run('grayscale')}
      />
      <IconButton
        side="bottom"
        data-testid="btn-lock"
        label="Lock"
        keys={['L']}
        icon={locked ? <Lock /> : <LockOpen />}
        aria-pressed={locked}
        active={locked}
        onClick={() => run('lock')}
      />
      {/* Narrow screens: the rarer tools move into an overflow menu. */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton side="bottom" data-testid="btn-selection-more" label="More" icon={<Ellipsis />} className="sm:hidden" />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="bottom" sideOffset={10} collisionPadding={TOOLBAR_CLEARANCE}>
          <DropdownMenuItem onSelect={() => run('flip-v')}>Flip vertical</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run('front')}>Bring to front</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run('back')}>Send to back</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => run('grayscale')}>{ui.selectionGrayscale ? 'Show colour' : 'Grayscale'}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Separator orientation="vertical" className="mx-1 h-5" />
      <IconButton
        side="bottom"
        data-testid="btn-delete"
        label="Delete"
        keys={['⌫']}
        icon={<Trash2 />}
        disabled={locked}
        className="hover:bg-destructive/15 hover:text-destructive"
        onClick={() => run('delete')}
      />
    </div>
  );
}

/** Shown while an image is in crop mode. */
export function CropBar() {
  const app = useApp();
  const ui = useStore(app.editor.ui);
  if (!ui.cropId) return null;
  const it = app.editor.board.get(ui.cropId);
  return (
    <div
      role="toolbar"
      aria-label="Crop"
      data-testid="crop-bar"
      className="island pointer-events-auto absolute top-4 left-1/2 flex -translate-x-1/2 items-center gap-1 py-1 pr-1 pl-3 text-sm animate-in fade-in-0 duration-150"
    >
      <Crop className="size-4 text-primary" aria-hidden />
      <span className="px-1 text-foreground/90">Drag the edges or the image</span>
      <Separator orientation="vertical" className="mx-1 h-5" />
      <button
        type="button"
        data-testid="crop-reset"
        disabled={!it?.crop}
        onClick={() => app.editor.setCrop(ui.cropId!, null)}
        className="h-8 rounded-md px-2.5 text-muted-foreground hover:bg-muted/60 hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
      >
        Reset
      </button>
      <button
        type="button"
        data-testid="crop-done"
        onClick={() => app.editor.endCrop()}
        className="h-8 rounded-md bg-primary px-3 font-medium text-primary-foreground hover:bg-primary/85"
      >
        Done
      </button>
    </div>
  );
}
